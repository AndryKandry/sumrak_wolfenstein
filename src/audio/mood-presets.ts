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
 * ЗВУКА (SUMWOLF-380, 2026-12-10: «больше аркадности») и её REOPEN (владелец,
 * 2026-12-14: «хочу аркадный fatboy slim», щётка-непрерывность убита). Слои
 * (собирает ambient.ts):
 *  - «Рейд» — дрон (lowpass шума с медленным «дыханием») и поверхность
 *    (узкий bandpass: свист скалы, скрип металла) — MoodPreset, свой на
 *    каждый Рейд; подложка под битом (меньше в миксе);
 *  - «Ритм» — big beat: КИК на сильную долю (sine с падением частоты 2×kickHz
 *    → kickHz — punch вместо прежней «буханки»-тука), БАС-ГРУВ паттерном
 *    «доля-пауза-доля» (saw/square через lowpass, на слабую долю или на 1 и 3
 *    — по Рейду) и короткий КИК-КЛИК; удары дискретны — между ними
 *    тишина (кривая → ОДПФ → createPeriodicWave, без таймеров и планирования);
 *  - «Зона» — глубина местоположения: DEPTH_SETUP по индексу зоны в
 *    MapSnapshot.zones (первая — Рубеж, последняя — Логово, DESIGN §2.5
 *    «багровое = глубина»); глубже — темнее и гуще;
 *  - «Пелена» — биение расстроенной пары и тьма: PELENA, растут с
 *    Деградацией Таймера (§4.9.6) и отступают на этапе эвакуации; сохранена
 *    как была — тревожность под битом не убирать;
 *  - «Враг» — накал боя: COMBAT, интенсивность задаёт движок по аггро рядом;
 *    в ревизии громче и ярче, темп бита за ним.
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
   * Ритм-секция (reopen SUMWOLF-380, «аркадный fatboy slim», синтез):
   * кривая удара → ОДПФ → createPeriodicWave даёт дискретные удары
   * (атака ~3 мс, спад, тишина до конца цикла — «щётки»-непрерывности нет).
   *  - КИК на сильную долю: sine с падением частоты 2×kickHz → kickHz
   *    (punch — в отличие от прежнего lowpass-тука «буханки»);
   *  - БАС-ГРУВ паттерном «доля-пауза-доля»: saw/square через lowpass,
   *    на слабую долю (offbeat) или на 1 и 3 — по Рейду;
   *  - КИК-КЛИК — короткий (5–15 мс) среднечастотный щелчок вместе с киком:
   *    слышимость на ноутбуках/телефонах (решение reopen — пометить на плейтест).
   */
  readonly beatRateHz: number;
  /** Кик: тон (Гц, падает с 2×kickHz) и громкость. */
  readonly kickHz: number;
  readonly kickGain: number;
  /** Бас: форма волны, тон (Гц), громкость, шаг паттерна (1 — каждую долю,
   *  0.5 — через долю), доля цикла со звуком (< 0.5 — пауза!) и lowpass. */
  readonly bassWave: OscillatorType;
  readonly bassHz: number;
  readonly bassGain: number;
  readonly bassRateMul: number;
  readonly bassOffbeat: boolean;
  readonly bassDuty: number;
  readonly bassLpHz: number;
  /** Кик-клик: тон (150–300 Гц) и громкость короткого щелчка (5–15 мс) —
   * слышимость кика на ноутбуках/телефонах, где суб 40–55 Гц не слышен. */
  readonly clickHz: number;
  readonly clickGain: number;
}

/**
 * Общие константы ритм-секции (reopen SUMWOLF-380, «аркадный fatboy slim»).
 * Удар = кривая огибающей (атака ~3 мс, перкуссионный спад ² степени, тишина
 * до конца цикла), собранная в ПЕРИОДИЧЕСКУЮ ВОЛНУ (ОДПФ кривой →
 * createPeriodicWave с disableNormalization): форма и фаза детерминированы
 * спекой во всех движках — ревью reopen (HIGH-1/2): у встроенной пилы
 * Chromium фаза и полоса свои, WaveShaper поверх неё щёлкал и фазил.
 * Накал боя (движок, setCombat) ускоряет сетку и поднимает громкости — бит
 * ведёт энергию боя, без внешних файлов и без таймеров.
 */
export const BEAT = {
  /** Точек в кривой удара (степень двойки — радикс-2 ОДПФ в спектр волны). */
  curvePoints: 2048,
  /** Атака удара, доля цикла (~3 мс при 1.4 Гц; < 10 мс — пунч, не щелчок). */
  attackShare: 0.004,
  /** Спад кика, доля цикла (пресеты 1.0–1.9 Гц → 116–220 мс; канон 120–200). */
  kickDecayShare: 0.22,
  /** Падение частоты кика 2×kickHz → kickHz за эту долю цикла (~120 мс при 1.5 Гц). */
  kickDropShare: 0.18,
  /** Атака кик-клика, доля цикла (~2 мс): своя — общая атака 0.004 съедала бы
   * треть короткого окна (ревью reopen: клик терял 46 % громкости). */
  clickAttackShare: 0.001,
  /** Спад кик-клика, доля цикла: 15 мс при 1.0 Гц, 8 мс при 1.9 Гц — щелчок
   * не тянется (ревью reopen: короткий 150–300 Гц клик отдельной партией). */
  clickDecayShare: 0.015,
  /** Lowpass кик-клика: дерево/металл без верхнего шелеста. */
  clickLpHz: 800,
  /** Насколько бит ускоряется к накалу 1: сетка ×(1 + combat·combatTempo):
   * пресеты 1.0–1.9 Гц (60–114 BPM), в бою до 2.85 Гц (171 BPM). */
  combatTempo: 0.5,
  /** Насколько кик, бас и клик громче к накалу 1: ×(1 + combat·combatGain).
   * Умеренно (0.1): драйв боя — прежде темп (combatTempo), а не децибелы.
   * Замер (пробник tmp/audio-380): худший пик до предохранителя +2.2 дБFS при
   * громкости 1.0 (1.4 % времени выше порога, редукция на пике ≈ 4.8 дБ), при
   * 0.8 (умолчание) — +0.3 дБFS и 0.4 %; на выходе предохранитель держит
   * ≈ −2.5 дБFS — клиппинга нет. */
  combatGain: 0.1,
} as const;

/**
 * Шесть настроений — raid-1 и пять Рейдов владельца (2026-12-09), ключи —
 * RAID_MAPS из data/raids.ts. Reopen звука (SUMWOLF-380, владелец 2026-12-14:
 * «хочу аркадный fatboy slim», щётка убита): big beat — кик на сильную долю,
 * бас-грув с паузами, кик-клик; постель (дрон/поверхность) под битом.
 * Темп 60–114 BPM: krakow/highland/ural — медленнее и глухо (бас на 1 и 3),
 * ship/hiroshima — плотнее и быстрее (бас на слабую долю — памп).
 * Пелена не тронута — тревожность под битом сохранена.
 */
export const MOODS: Readonly<Record<RaidMoodId, MoodPreset>> = {
  /** raid-1 «Узел МИСП 7-Б»: сталь и тревога узла, мерный стальной марш (90 BPM). */
  misp: {
    id: 'misp',
    title: 'Узел МИСП 7-Б',
    droneHz: 130, droneQ: 0.9, droneGain: 0.14, droneLfoHz: 0.06, droneLfoDepthHz: 45,
    airHz: 620, airQ: 5, airGain: 0.04, airLfoHz: 0.045, airLfoDepthHz: 180,
    beatRateHz: 1.5,
    kickHz: 45, kickGain: 0.42,
    bassWave: 'square', bassHz: 62, bassGain: 0.34, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.3, bassLpHz: 320,
    clickHz: 210, clickGain: 0.12,
  },
  /** R1 Краков: городской пузырь — медленнее, бас на 1 и 3 («доля-пауза-доля»). */
  krakow: {
    id: 'krakow',
    title: 'Краковский пузырь',
    droneHz: 150, droneQ: 0.8, droneGain: 0.13, droneLfoHz: 0.07, droneLfoDepthHz: 50,
    airHz: 760, airQ: 4, airGain: 0.045, airLfoHz: 0.05, airLfoDepthHz: 220,
    beatRateHz: 1.3,
    kickHz: 42, kickGain: 0.4,
    bassWave: 'sawtooth', bassHz: 55, bassGain: 0.32, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.4, bassLpHz: 380,
    clickHz: 190, clickGain: 0.1,
  },
  /** R3 Горная стоянка: открытая скала — самый разреженный бит (66 BPM). */
  highland: {
    id: 'highland',
    title: 'Горная стоянка',
    droneHz: 110, droneQ: 0.9, droneGain: 0.16, droneLfoHz: 0.05, droneLfoDepthHz: 60,
    airHz: 980, airQ: 7, airGain: 0.06, airLfoHz: 0.03, airLfoDepthHz: 380,
    beatRateHz: 1.1,
    kickHz: 48, kickGain: 0.4,
    bassWave: 'sawtooth', bassHz: 55, bassGain: 0.34, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.4, bassLpHz: 340,
    clickHz: 170, clickGain: 0.1,
  },
  /** R4 Уральский бункер: бетон глухой и низкий — самый медленный и жёсткий (60 BPM). */
  ural: {
    id: 'ural',
    title: 'Уральский бункер',
    droneHz: 85, droneQ: 1, droneGain: 0.17, droneLfoHz: 0.04, droneLfoDepthHz: 30,
    airHz: 420, airQ: 3, airGain: 0.032, airLfoHz: 0.03, airLfoDepthHz: 140,
    beatRateHz: 1.0,
    kickHz: 40, kickGain: 0.45,
    bassWave: 'square', bassHz: 55, bassGain: 0.36, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.32, bassLpHz: 220,
    clickHz: 150, clickGain: 0.09,
  },
  /** R8 Корабль Кровавых Корсаров: металл и качка — памп на слабую долю (96 BPM). */
  ship: {
    id: 'ship',
    title: 'Корабль Кровавых Корсаров',
    droneHz: 120, droneQ: 0.9, droneGain: 0.14, droneLfoHz: 0.08, droneLfoDepthHz: 70,
    airHz: 520, airQ: 9, airGain: 0.045, airLfoHz: 0.025, airLfoDepthHz: 240,
    beatRateHz: 1.6,
    kickHz: 46, kickGain: 0.42,
    bassWave: 'sawtooth', bassHz: 65, bassGain: 0.34, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.35, bassLpHz: 300,
    clickHz: 240, clickGain: 0.12,
  },
  /** R9 Подземелья Хиросимы: самый тревожный и плотный (114 BPM, бас E2). */
  hiroshima: {
    id: 'hiroshima',
    title: 'Подземелья Хиросимы',
    droneHz: 95, droneQ: 1, droneGain: 0.18, droneLfoHz: 0.09, droneLfoDepthHz: 80,
    airHz: 340, airQ: 6, airGain: 0.04, airLfoHz: 0.06, airLfoDepthHz: 200,
    beatRateHz: 1.9,
    kickHz: 44, kickGain: 0.46,
    bassWave: 'sawtooth', bassHz: 82, bassGain: 0.36, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.42, bassLpHz: 340,
    clickHz: 260, clickGain: 0.14,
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
  /** Громкость биения: base — покой, span добавляет Деградация Таймера. */
  baseGain: 0.05,
  spanGain: 0.1,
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
  lpHz: 460,
  /** Громкость при накале 1 (до множителя этапа). 0.2 — заметнее прежних
   * 0.16, но пики боя не продавливают предохранитель (замер — в BEAT.combatGain). */
  gain: 0.2,
  /** Тревожное дрожание громкости: частота (Гц) и доля от целевой громкости. */
  tremHz: 11,
  tremShare: 0.55,
  /** Радиус аггро, клетки: ближе — горячее. */
  radiusCells: 9,
} as const;
