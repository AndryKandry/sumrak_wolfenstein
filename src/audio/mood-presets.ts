/**
 * Данные эмбиент-настроения per-Рейд (SUMWOLF-377, ADR-0003): чистые таблицы
 * синтеза — WebAudio и среды здесь нет, тот же вход даёт тот же пресет (пин
 * смоука). Исполняет их RaidAmbient (ambient.ts).
 *
 * КАК АУДИО УЗНАЁТ РЕЙД: точка сборки (main.ts) подаёт ключ RAID_MAPS
 * (data/raids.ts, тот же, что хост называет в `start`) в
 * `AudioHandle.beginRaid(raidId)` — прямое имя Рейда, без косвенности по
 * сущностям. Незнакомый ключ (новый Рейд) и неподанный — DEFAULT_MOOD_ID, как
 * незнакомый id текстуры рисуется заглушкой (sim/types.ts). Покрытие всех
 * шести Рейдов держит пин смоука — ключи берёт из data/raids.ts.
 *
 * НАСТРОЕНИЕ (владелец, 2026-12-09): «тревожно-аркадный, wolfenstein-doom, но
 * с пониманием Пелены и подстройкой под местоположение и врага». РЕВИЗИЯ
 * ЗВУКА (SUMWOLF-380, 2026-12-10: «больше аркадности»), её REOPEN (владелец,
 * 2026-12-14: «хочу аркадный fatboy slim», щётка-непрерывность убита) и РОК-
 * РЕВИЗИЯ (SUMWOLF-382, владелец после плейтеста 380: «музыка более энергичная
 * и качественная, ближе к РОКУ» — драйв, плотность секции, качество атак/микс/
 * спектр). Слои (собирает ambient.ts):
 *  - «Рейд» — дрон (lowpass шума с медленным «дыханием») и поверхность
 *    (узкий bandpass: свист скалы, скрип металла) — MoodPreset, свой на
 *    каждый Рейд; подложка под битом (меньше в миксе);
 *  - «Ритм» и «Гитара» — ФРАЗЫ (ADR-0012 §Г, Ф3): ударные/бас/гитара — ноты
 *    из вендоренных CC0-MIDI (phrase-таблицы src/audio/phrases/, 17 шт,
 *    квантованные — решение владельца), исполнение — процедурный WebAudio
 *    (плеер phrases-player.ts, события с упреждением 0,5 с из onSnapshot,
 *    velocity → громкость/тембр); сеточные параметры прежних партий удалены —
 *    двух правд «сетка или Фраза» не держим;
 *  - «Зона» — глубина местоположения: DEPTH_SETUP по индексу зоны в
 *    MapSnapshot.zones (первая — Рубеж, последняя — Логово, DESIGN §2.5
 *    «багровое = глубина»); глубже — темнее и гуще;
 *  - «Пелена» — биение расстроенной пары и тьма: PELENA, растут с
 *    Деградацией Таймера (§4.9.6) и отступают на этапе эвакуации; сохранена
 *    как была — тревожность под битом не убирать;
 *  - «Враг» — накал боя: COMBAT, интенсивность задаёт движок по аггро рядом;
 *    темп бита за ним.
 *
 * Все переходы слоёв — кроссфейд setTargetAtTime: ни один слой не рестартует,
 * в том числе при ходьбе (SUMWOLF-376).
 */

import type { MapSnapshot, RaidStage } from '../sim/types';

/** Настроение Рейда — ключ MOODS. */
export type RaidMoodId = 'misp' | 'krakow' | 'highland' | 'ural' | 'ship' | 'hiroshima';

/** Пресет настроения: параметры синтеза слоя «Рейд». */
export interface MoodPreset {
  readonly id: RaidMoodId;
  /** Название Рейда — для логов смоука и отчёта. */
  readonly title: string;
  /** Дрон — луп шума через lowpass: «воздух» локации. */
  readonly droneHz: number;
  readonly droneQ: number;
  readonly droneGain: number;
  /** «Дыхание» дрона: LFO на частоте фильтра. */
  readonly droneLfoHz: number;
  readonly droneLfoDepthHz: number;
  /** Поверхность — узкий bandpass: свист скалы, скрип металла, шорох бетона. */
  readonly airHz: number;
  readonly airQ: number;
  readonly airGain: number;
  /** Медленный ход поверхности: LFO на частоте фильтра. */
  readonly airLfoHz: number;
  readonly airLfoDepthHz: number;
  /**
   * Темп Фраз в Гц (ударов/с = BPM/60; пресеты 70–129 BPM — ревизия 382):
   * пресет задаёт темп (боевой ×1.5 через BEAT.combatTempo); позиция в петле
   * — интеграл темпа по кадрам (плеер phrases-player.ts). Плеер получает
   * beatRateHz × 60 (BPM).
   */
  readonly beatRateHz: number;
  /** Центр рок-середины гитары (Гц) — тембр патча гитары плеера. */
  readonly guitarBandHz: number;
  /** Кроссфейд гитарной партии: guitarIdle при накале 0 → guitarGain при 1. */
  readonly guitarGain: number;
  readonly guitarIdle: number;
  /** Фразы партий (id из реестра src/audio/phrases, ADR-0012 §Г): бас
   * обязателен; гитара — нет (hiroshima v1 без гитарной Фразы). */
  readonly phrases: { readonly drums: string; readonly bass: string; readonly guitar?: string };
}

/**
 * Общие константы ритм-секции (ADR-0012 §Г, Ф3 — Фразы): темп — пресет
 * настроения (beatRateHz, 70–129 BPM; в бою ×(1 + combat·combatTempo)),
 * громкости партий — из таблиц velocity; сеточные и сатурационные константы
 * прежних партий удалены вместе с ними (двух правд «сетка или Фраза» нет).
 */
export const BEAT = {
  /** Насколько темп ускоряется к накалу 1: ×(1 + combat·combatTempo):
   * пресеты 70–129 BPM, в бою до 193 BPM — «боевой ×1.5» (владелец,
   * решение reopen) сохранён. */
  combatTempo: 0.5,
} as const;

/**
 * Шесть настроений — raid-1 и пять Рейдов владельца (2026-12-09), ключи —
 * RAID_MAPS из data/raids.ts. РОК-ревизия (SUMWOLF-382, владелец после
 * плейтеста 380: «более энергично и качественно, ближе к РОКУ»): темп
 * 70–129 BPM (боевой ×1.5), кик с сатурацией, бас saw с драйвом и открытым
 * lowpass, октавный ход в басу, гитара-слой с риффом per-Рейд; постель
 * (дрон/поверхность) под битом, её громкости срезаны вниз микс-дисциплиной
 * «пик < −2 дБFS при громкости 0.8». Слои «Пелена» и «Враг» на месте
 * (структура та же), но их громкости ужаты тем же пином: Деградация Таймера
 * тище на ~2.7 дБ (spanGain 0.1 → 0.06), пульс тревоги 0.2 → 0.13 и без
 * резонанса lowpass — слышимость Деградации под рок-секцией — пункт
 * плейтеста владельца.
 */
export const MOODS: Readonly<Record<RaidMoodId, MoodPreset>> = {
  /** raid-1 «Узел МИСП 7-Б»: сталь и тревога узла, стальной марш-рок (102 BPM,
   * прямой чаг восьмыми, бас B). */
  misp: {
    id: 'misp',
    title: 'Узел МИСП 7-Б',
    droneHz: 130, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.06, droneLfoDepthHz: 45,
    airHz: 620, airQ: 5, airGain: 0.04, airLfoHz: 0.045, airLfoDepthHz: 180,
    beatRateHz: 1.7,
    guitarBandHz: 1200, guitarGain: 0.12, guitarIdle: 0.05,
    phrases: { drums: 'misp.drums', bass: 'misp.bass', guitar: 'misp.guitar' },
  },
  /** R1 Краков: тревожный-рок городского пузыря (90 BPM, синкопа риффа,
   * бас на 1 и 3 с октавным ходом; тримы пика — худший worst-case микса). */
  krakow: {
    id: 'krakow',
    title: 'Краковский пузырь',
    droneHz: 150, droneQ: 0.8, droneGain: 0.08, droneLfoHz: 0.07, droneLfoDepthHz: 50,
    airHz: 760, airQ: 4, airGain: 0.045, airLfoHz: 0.05, airLfoDepthHz: 220,
    beatRateHz: 1.5,
    guitarBandHz: 1100, guitarGain: 0.1, guitarIdle: 0.03,
    phrases: { drums: 'krakow.drums', bass: 'krakow.bass', guitar: 'krakow.guitar' },
  },
  /** R3 Горная стоянка: открытая скала — самый разреженный рок (75 BPM,
   * гитара молчит в покое, входит только боем). */
  highland: {
    id: 'highland',
    title: 'Горная стоянка',
    droneHz: 110, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.05, droneLfoDepthHz: 60,
    airHz: 980, airQ: 7, airGain: 0.05, airLfoHz: 0.03, airLfoDepthHz: 380,
    beatRateHz: 1.25,
    guitarBandHz: 900, guitarGain: 0.08, guitarIdle: 0,
    phrases: { drums: 'highland.drums', bass: 'highland.bass', guitar: 'highland.guitar' },
  },
  /** R4 Уральский бункер: бетон глухой — мрачный слоуди-рок, самый медленный
   * (70 BPM, протяжный низкий аккорд). */
  ural: {
    id: 'ural',
    title: 'Уральский бункер',
    droneHz: 85, droneQ: 1, droneGain: 0.12, droneLfoHz: 0.04, droneLfoDepthHz: 30,
    airHz: 420, airQ: 3, airGain: 0.032, airLfoHz: 0.03, airLfoDepthHz: 140,
    beatRateHz: 1.17,
    guitarBandHz: 800, guitarGain: 0.1, guitarIdle: 0.03,
    phrases: { drums: 'ural.drums', bass: 'ural.bass', guitar: 'ural.guitar' },
  },
  /** R8 Корабль Кровавых Корсаров: морской драйв (111 BPM, прямой чаг
   * шестнадцатыми, памп баса на слабую долю). */
  ship: {
    id: 'ship',
    title: 'Корабль Кровавых Корсаров',
    droneHz: 120, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.08, droneLfoDepthHz: 70,
    airHz: 520, airQ: 9, airGain: 0.045, airLfoHz: 0.025, airLfoDepthHz: 240,
    beatRateHz: 1.85,
    guitarBandHz: 1400, guitarGain: 0.15, guitarIdle: 0.05,
    phrases: { drums: 'ship.drums', bass: 'ship.bass', guitar: 'ship.guitar' },
  },
  /** R9 Подземелья Хиросимы: самый тревожный и плотный — паника шестнадцатыми
   * (129 BPM, бас E2, самая яркая рок-середина). */
  hiroshima: {
    id: 'hiroshima',
    title: 'Подземелья Хиросимы',
    droneHz: 95, droneQ: 1, droneGain: 0.13, droneLfoHz: 0.09, droneLfoDepthHz: 80,
    airHz: 340, airQ: 6, airGain: 0.04, airLfoHz: 0.06, airLfoDepthHz: 200,
    beatRateHz: 2.15,
    guitarBandHz: 1600, guitarGain: 0.14, guitarIdle: 0.06,
    phrases: { drums: 'hiroshima.drums', bass: 'hiroshima.bass' },
  },
};

/** Пресет по умолчанию: Рейд без ключа в MOOD_BY_RAID (фикстуры, новый Рейд). */
export const DEFAULT_MOOD_ID: RaidMoodId = 'krakow';

/**
 * Ключ RAID_MAPS → настроение Рейда. Ключи — константы data/raids.ts (те же,
 * что хост называет в `start` и что берёт «Одиночная игра»); полноту покрытия
 * держит пин смоука — он итерирует RAID_META и сверяет с этой таблицей.
 */
const MOOD_BY_RAID: Readonly<Record<string, RaidMoodId>> = {
  'sumwolf-raid-1': 'misp', // RAID1_ID — raid-1 «Узел МИСП 7-Б»
  'krakow-bubble': 'krakow', // KRAKOW_RAID_ID — R1 «Краковский пузырь»
  'sumwolf-raid-3': 'highland', // RAID3_ID — R3 «Горная стоянка»
  'sumwolf-raid-4': 'ural', // RAID4_ID — R4 «Уральский бункер»
  'sumwolf-raid-8': 'ship', // RAID8_ID — R8 «Корабль Кровавых Корсаров»
  'sumwolf-raid-9': 'hiroshima', // RAID9_ID — R9 «Подземелья Хиросимы»
};

/**
 * Настроение Рейда по ключу RAID_MAPS (AudioHandle.beginRaid). null — ключ не
 * подан или незнаком: движок живёт на DEFAULT_MOOD_ID. Свои свойства объекта —
 * только через Object.hasOwn: 'constructor'/'toString' не должны попадать в
 * унаследованные члены прототипа.
 */
export function raidMoodOf(raidId: string | null | undefined): RaidMoodId | null {
  if (raidId === null || raidId === undefined) return null;
  return Object.hasOwn(MOOD_BY_RAID, raidId) ? MOOD_BY_RAID[raidId]! : null;
}

/** Подстройка слоя «Рейд» по этапу (Snapshot.stage): эвакуация — светлее и тише. */
export interface StageTrim {
  /** Множитель громкостей слоя. */
  readonly gainMul: number;
  /** Множитель частот фильтров и биения: эвакуация — вверх (светлее). */
  readonly freqMul: number;
  /** Множитель слоя «Враг»: гибель босса кукол не освобождает (GLOSSARY) —
   * накал остаётся, враги опасны и на этапе эвакуации. */
  readonly combatMul: number;
  /** Множитель слоя «Пелена»: Пелена отступает. */
  readonly pelenaMul: number;
}

/** 'hunt' — норма; 'evacuate' — светлее и тише, враги не слабее (DESIGN §4.9.6). */
export const STAGE_TRIM: Readonly<Record<RaidStage, StageTrim>> = {
  hunt: { gainMul: 1, freqMul: 1, combatMul: 1, pelenaMul: 1 },
  evacuate: { gainMul: 0.7, freqMul: 1.3, combatMul: 1, pelenaMul: 0.4 },
};

/** Целевые параметры слоя «Зона» — по глубине местоположения. */
interface ZoneDepth {
  /** Частота под-тона «дна» и его громкость: глубже — ниже и гуще. */
  readonly subHz: number;
  readonly subGain: number;
  /** Частота «шороха» зоны и его громкость: глубже — глуше. */
  readonly airHz: number;
  readonly airGain: number;
}

/**
 * Глубина зоны — индекс записи в MapSnapshot.zones (types.ts: клетка
 * принадлежит первой по порядку записи; данные пишут от Рубежа вглубь —
 * A/B/C у raid-1, D/E/F у Кракова, DESIGN §2.5.4). Клетка вне всех
 * прямоугольников — вне зон: DEPTH_OUTSIDE, как «базовый стиль» у render.
 */
export const DEPTH_OUTSIDE: ZoneDepth = { subHz: 55, subGain: 0.025, airHz: 500, airGain: 0.018 };

export const DEPTH_SETUP: readonly ZoneDepth[] = [
  DEPTH_OUTSIDE, // рубеж (0): нейтрально
  { subHz: 48, subGain: 0.07, airHz: 350, airGain: 0.036 }, // средняя зона (1)
  { subHz: 41, subGain: 0.09, airHz: 250, airGain: 0.042 }, // логово (2): темнее и гуще
];

/**
 * Зона клетки мира: индекс первой зоны, чей прямоугольник накрывает её, или
 * −1 — вне зон. Чистая функция от карты (ссылка стабильна весь Рейд — кэш
 * ведёт вызывающий), без аллокаций: движок зовёт только на смене клетки.
 */
export function zoneDepthAt(map: MapSnapshot, x: number, y: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const zones = map.zones;
  for (let i = 0; i < zones.length; i++) {
    const rects = zones[i]!.rects;
    for (let j = 0; j < rects.length; j++) {
      const r = rects[j]!;
      if (cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return i;
    }
  }
  return -1;
}

/** Параметры слоя «Пелена» (DESIGN §2.5, §4.9.6): биение и тьма. */
export const PELENA = {
  /** Пара расстроенных тонов: минорная секунда — «фиолетовое» гнетущее биение. */
  beatHz: 78,
  beatDiffHz: 6.5,
  /** Тьма: луп шума через lowpass. */
  darkHz: 220,
  darkGain: 0.04,
  /** Громкость биения: base — покой, span добавляет Деградация Таймера.
   * Биение в полный рост (0.05 + 0.06 = 0.11 на осциллятор) громче покоя
   * на +6.8 дБ; надбавка 380 (0.1) ужата микс-дисциплиной 382 — worst-case
   * складывается в бою с полной Деградацией (пробник tmp/audio-382);
   * слышимость Деградации под рок-секцией — пункт плейтеста владельца. */
  baseGain: 0.05,
  spanGain: 0.06,
  /**
   * Насколько биение ускоряется к полному истечению. Начало роста Пелены —
   * канонный порог Деградации пресета сложности (DIFFICULTY[d].degradeStartPct,
   * data/stats.ts: 20/25/30/40 %), читает движок (engine.ts).
   */
  beatWidening: 1.5,
} as const;

/**
 * Параметры слоя «Враг» — накал боя задаёт движок по аггро рядом. Ревизия
 * SUMWOLF-380: громче (0.16 → 0.2), ярче (lowpass 320 → 460 Гц), дрожание
 * чаще и глубже — накал слышен сразу, а не на фоне. Темп бита при этом
 * ускоряет BEAT (ambient.ts) — бой слышен и пульсом, и тревогой.
 */
export const COMBAT = {
  /** Пульс тревоги: осциллятор через lowpass. */
  hz: 82,
  /** Lowpass пульса: срез ниже (460 → 380 ревизии 380) и добротность 0.8 —
   * резонансный lowpass на квадрате звенел на срезе каждым краем волны
   * (пин-пик worst-case боя: слой «Враг» давал ~2/3 пика микса, пробник
   * tmp/audio-382 diag7); 380 Гц без звона — пульс читается тремором. */
  lpHz: 380,
  lpQ: 0.8,
  /** Громкость при накале 1 (до множителя этапа). 0.13 — заметный накал
   * (380 поднимала до 0.2; микс-дисциплина 382 держит worst-case боя
   * «< −2 дБFS при громкости 0.8» — пробник tmp/audio-382), пульс с тремором
   * слышен и без надбавки. */
  gain: 0.13,
  /** Тревожное дрожание громкости: частота (Гц) и доля от целевой громкости. */
  tremHz: 11,
  tremShare: 0.55,
  /** Радиус аггро, клетки: ближе — горячее. */
  radiusCells: 9,
} as const;
