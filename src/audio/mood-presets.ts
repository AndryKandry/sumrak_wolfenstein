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
 * ЗВУКА (владелец, 2026-12-10, SUMWOLF-380): «аудио больше на эмбиент похоже —
 * нужно больше аркадности и энергии». Слои (собирает ambient.ts):
 *  - «Рейд» — дрон (lowpass шума с медленным «дыханием») и поверхность
 *    (узкий bandpass: свист скалы, скрип металла) — MoodPreset, свой на
 *    каждый Рейд; в ревизии оба подвинуты под ритм-секцию (меньше в миксе);
 *  - «Тук» — аркадный низкий пульс: осциллятор с почти полным гейтом
 *    (pulseDepth ≈ pulseGain) — дискретные удары, а не медленное качание;
 *    громче и чаще дрона, чтобы не тонул в постели;
 *  - «Ритм» — бит: «ток» на слабую долю (BEAT) и «тик» восьмыми; сетка —
 *    темп тука, в бою ускоряется и громче (накал ведёт движок) — аркадный
 *    драйв wolfenstein-doom, чистый синтез;
 *  - «Зона» — глубина местоположения: DEPTH_SETUP по индексу зоны в
 *    MapSnapshot.zones (первая — Рубеж, последняя — Логово, DESIGN §2.5
 *    «багровое = глубина»); глубже — темнее и гуще;
 *  - «Пелена» — биение расстроенной пары и тьма: PELENA, растут с
 *    Деградацией Таймера (§4.9.6) и отступают на этапе эвакуации; в ревизии
 *    сохранена как была — тревожность не убирать;
 *  - «Враг» — накал боя: COMBAT, интенсивность задаёт движок по аггро рядом;
 *    в ревизии громче и ярче.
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
  /** Аркадный пульс — низкий осциллятор через lowpass, «тук» качает LFO. */
  readonly pulseWave: OscillatorType;
  readonly pulseHz: number;
  readonly pulseLpHz: number;
  readonly pulseGain: number;
  /** Темп тука: он же сетка ритм-слоя. Глубина гейта — pulseDepth. */
  readonly pulseRateHz: number;
  readonly pulseDepth: number;
  /** Ритм-слой (SUMWOLF-380): «ток» слабой доли — среднечастотный стук. */
  readonly beatKnockHz: number;
  readonly beatKnockGain: number;
  /** «Тик» восьмыми: центр bandpass по шуму и его громкость. */
  readonly beatTickHz: number;
  readonly beatTickGain: number;
}

/**
 * Общие константы ритм-слоя (SUMWOLF-380): сетка бита = темп тука, «ток» —
 * слабая доля (минус-глубина LFO переворачивает фазу огибающей — удар звучит
 * между тука), «тик» — восьмые. Накал боя (движок, setCombat) ускоряет сетку
 * и поднимает громкости — бит ведёт энергию боя, без внешних файлов.
 */
export const BEAT = {
  /** «Тик» звучит вдвое чаще тука: восьмые при туке на сильную долю. */
  tickRateMul: 2,
  /** Глубина гейта «тика» от его громкости: почти полный гейт — щёлк, не свел. */
  tickDepthShare: 0.85,
  /** Минус-глубина «тока»: огибающая молчит на туке, пик — на слабой доле. */
  knockDepthShare: 0.85,
  /** Насколько бит ускоряется к накалу 1: сетка ×(1 + combat·combatTempo). */
  combatTempo: 0.5,
  /** Насколько тук, «ток» и «тик» громче к накалу 1: ×(1 + combat·combatGain).
   * Умеренно (0.1): драйв боя — прежде темп (combatTempo), а не децибелы.
   * Замер (пробник tmp/audio-380, SUMWOLF-380): при громкости 1.0 бой подводит
   * эмбиент к порогу предохранителя −3 дБFS до ~1.8 % времени (гейн-редукция
   * порядка 1 дБ), при громкости 0.8 (умолчание) — до 0.1 % (≤ 0.1 дБ);
   * клиппинга нет — предохранитель жмёт всё выше −3 дБFS к −2.7 дБFS. */
  combatGain: 0.1,
  /** Lowpass «тока»: дерево/металл без верхнего шелеста. */
  knockLpHz: 800,
  /** Скорость чтения общего буфера шума «тиком»: спектр светлее дрона. */
  tickRate: 1.6,
  /** Добротность bandpass «тика»: широкая полоса (ревизия ревью 380 — при
   * Q 2.5 тик читался на ~20 дБ ниже тука, слой не слышался). */
  tickQ: 1.1,
} as const;

/**
 * Шесть настроений — raid-1 и пять Рейдов владельца (2026-12-09), ключи —
 * RAID_MAPS из data/raids.ts. Ревизия звука (SUMWOLF-380, владелец
 * 2026-12-10): тук плотнее — громче дрона, почти полный гейт (глубина
 * ≈ 0.9 громкости), сетка 0.95–1.8 Гц (57–108 ударов/мин); ритм-слой —
 * «ток» слабой доли и «тик» восьмыми; дрон и поверхность подвинуты вниз
 * (постель под ритмом, а не поверх). Пелена не тронута — тревожность
 * сохранена.
 */
export const MOODS: Readonly<Record<RaidMoodId, MoodPreset>> = {
  /** raid-1 «Узел МИСП 7-Б»: сталь и тревога узла, мерный стальной марш. */
  misp: {
    id: 'misp',
    title: 'Узел МИСП 7-Б',
    droneHz: 130, droneQ: 0.9, droneGain: 0.14, droneLfoHz: 0.06, droneLfoDepthHz: 45,
    airHz: 620, airQ: 5, airGain: 0.04, airLfoHz: 0.045, airLfoDepthHz: 180,
    pulseWave: 'square', pulseHz: 62, pulseLpHz: 420, pulseGain: 0.13, pulseRateHz: 1.5, pulseDepth: 0.115,
    beatKnockHz: 210, beatKnockGain: 0.082, beatTickHz: 2600, beatTickGain: 0.096,
  },
  /** R1 Краков: городской пузырь, чуть светлее, бит мягче. */
  krakow: {
    id: 'krakow',
    title: 'Краковский пузырь',
    droneHz: 150, droneQ: 0.8, droneGain: 0.13, droneLfoHz: 0.07, droneLfoDepthHz: 50,
    airHz: 760, airQ: 4, airGain: 0.045, airLfoHz: 0.05, airLfoDepthHz: 220,
    pulseWave: 'triangle', pulseHz: 66, pulseLpHz: 480, pulseGain: 0.115, pulseRateHz: 1.4, pulseDepth: 0.1,
    beatKnockHz: 190, beatKnockGain: 0.068, beatTickHz: 3000, beatTickGain: 0.088,
  },
  /** R3 Горная стоянка: открытая скала — свист ветра выше и глубже, бит шире. */
  highland: {
    id: 'highland',
    title: 'Горная стоянка',
    droneHz: 110, droneQ: 0.9, droneGain: 0.16, droneLfoHz: 0.05, droneLfoDepthHz: 60,
    airHz: 980, airQ: 7, airGain: 0.06, airLfoHz: 0.03, airLfoDepthHz: 380,
    pulseWave: 'sine', pulseHz: 55, pulseLpHz: 360, pulseGain: 0.13, pulseRateHz: 1.05, pulseDepth: 0.115,
    beatKnockHz: 170, beatKnockGain: 0.075, beatTickHz: 2300, beatTickGain: 0.104,
  },
  /** R4 Уральский бункер: бетон глухой и низкий, бит редкий и жёсткий. */
  ural: {
    id: 'ural',
    title: 'Уральский бункер',
    droneHz: 85, droneQ: 1, droneGain: 0.17, droneLfoHz: 0.04, droneLfoDepthHz: 30,
    airHz: 420, airQ: 3, airGain: 0.032, airLfoHz: 0.03, airLfoDepthHz: 140,
    pulseWave: 'sawtooth', pulseHz: 48, pulseLpHz: 300, pulseGain: 0.135, pulseRateHz: 0.95, pulseDepth: 0.12,
    beatKnockHz: 150, beatKnockGain: 0.09, beatTickHz: 2000, beatTickGain: 0.084,
  },
  /** R8 Корабль Кровавых Корсаров: металл и качка — самый медленный ход поверхности. */
  ship: {
    id: 'ship',
    title: 'Корабль Кровавых Корсаров',
    droneHz: 120, droneQ: 0.9, droneGain: 0.14, droneLfoHz: 0.08, droneLfoDepthHz: 70,
    airHz: 520, airQ: 9, airGain: 0.045, airLfoHz: 0.025, airLfoDepthHz: 240,
    pulseWave: 'square', pulseHz: 58, pulseLpHz: 400, pulseGain: 0.12, pulseRateHz: 1.25, pulseDepth: 0.105,
    beatKnockHz: 240, beatKnockGain: 0.075, beatTickHz: 2800, beatTickGain: 0.096,
  },
  /** R9 Подземелья Хиросимы: самый тревожный — ниже, плотнее, бит чаще и жёстче. */
  hiroshima: {
    id: 'hiroshima',
    title: 'Подземелья Хиросимы',
    droneHz: 95, droneQ: 1, droneGain: 0.18, droneLfoHz: 0.09, droneLfoDepthHz: 80,
    airHz: 340, airQ: 6, airGain: 0.04, airLfoHz: 0.06, airLfoDepthHz: 200,
    pulseWave: 'sawtooth', pulseHz: 52, pulseLpHz: 340, pulseGain: 0.14, pulseRateHz: 1.8, pulseDepth: 0.125,
    beatKnockHz: 260, beatKnockGain: 0.098, beatTickHz: 3200, beatTickGain: 0.116,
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
