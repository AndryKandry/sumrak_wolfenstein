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
 * с пониманием Пелены и подстройкой под местоположение и врага». Четыре слоя
 * (собирает ambient.ts):
 *  - «Рейд» — дрон (lowpass шума с медленным «дыханием»), поверхность
 *    (узкий bandpass: свист скалы, скрип металла) и аркадный пульс (низкий
 *    осциллятор с качающимся тука) — MoodPreset, свой на каждый Рейд;
 *  - «Зона» — глубина местоположения: DEPTH_SETUP по индексу зоны в
 *    MapSnapshot.zones (первая — Рубеж, последняя — Логово, DESIGN §2.5
 *    «багровое = глубина»); глубже — темнее и гуще;
 *  - «Пелена» — биение расстроенной пары и тьма: PELENA, растут с
 *    Деградацией Таймера (§4.9.6) и отступают на этапе эвакуации;
 *  - «Враг» — накал боя: COMBAT, интенсивность задаёт движок по аггро рядом.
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
  /** Темп тука и глубина качания громкости. */
  readonly pulseRateHz: number;
  readonly pulseDepth: number;
}

/**
 * Шесть настроений — raid-1 и пять Рейдов владельца (2026-12-09), ключи —
 * RAID_MAPS из data/raids.ts. Общий уровень постели ≈ 0.32–0.42 амплитуды
 * (−8…−10 дБFS) — дрон под действием, а не поверх него (SUMWOLF-376: лимитер
 * больше не держит эмбиент под собой, уровень задан сразу честным).
 */
export const MOODS: Readonly<Record<RaidMoodId, MoodPreset>> = {
  /** raid-1 «Узел МИСП 7-Б»: сталь и тревога узла, пульс мерный. */
  misp: {
    id: 'misp',
    title: 'Узел МИСП 7-Б',
    droneHz: 130, droneQ: 0.9, droneGain: 0.2, droneLfoHz: 0.06, droneLfoDepthHz: 45,
    airHz: 620, airQ: 5, airGain: 0.05, airLfoHz: 0.045, airLfoDepthHz: 180,
    pulseWave: 'triangle', pulseHz: 62, pulseLpHz: 240, pulseGain: 0.1, pulseRateHz: 0.9, pulseDepth: 0.06,
  },
  /** R1 Краков: городской пузырь, чуть светлее, пульс мягче. */
  krakow: {
    id: 'krakow',
    title: 'Краковский пузырь',
    droneHz: 150, droneQ: 0.8, droneGain: 0.18, droneLfoHz: 0.07, droneLfoDepthHz: 50,
    airHz: 760, airQ: 4, airGain: 0.06, airLfoHz: 0.05, airLfoDepthHz: 220,
    pulseWave: 'triangle', pulseHz: 66, pulseLpHz: 300, pulseGain: 0.08, pulseRateHz: 0.8, pulseDepth: 0.05,
  },
  /** R3 Горная стоянка: открытая скала — свист ветра выше и глубже, тук реже. */
  highland: {
    id: 'highland',
    title: 'Горная стоянка',
    droneHz: 110, droneQ: 0.9, droneGain: 0.22, droneLfoHz: 0.05, droneLfoDepthHz: 60,
    airHz: 980, airQ: 7, airGain: 0.08, airLfoHz: 0.03, airLfoDepthHz: 380,
    pulseWave: 'sine', pulseHz: 55, pulseLpHz: 220, pulseGain: 0.09, pulseRateHz: 0.55, pulseDepth: 0.07,
  },
  /** R4 Уральский бункер: бетон глухой и низкий, тук редкий и жёсткий. */
  ural: {
    id: 'ural',
    title: 'Уральский бункер',
    droneHz: 85, droneQ: 1, droneGain: 0.24, droneLfoHz: 0.04, droneLfoDepthHz: 30,
    airHz: 420, airQ: 3, airGain: 0.04, airLfoHz: 0.03, airLfoDepthHz: 140,
    pulseWave: 'square', pulseHz: 48, pulseLpHz: 180, pulseGain: 0.1, pulseRateHz: 0.5, pulseDepth: 0.09,
  },
  /** R8 Корабль Кровавых Корсаров: металл и качка — самый медленный ход поверхности. */
  ship: {
    id: 'ship',
    title: 'Корабль Кровавых Корсаров',
    droneHz: 120, droneQ: 0.9, droneGain: 0.2, droneLfoHz: 0.08, droneLfoDepthHz: 70,
    airHz: 520, airQ: 9, airGain: 0.06, airLfoHz: 0.025, airLfoDepthHz: 240,
    pulseWave: 'triangle', pulseHz: 58, pulseLpHz: 260, pulseGain: 0.09, pulseRateHz: 0.7, pulseDepth: 0.08,
  },
  /** R9 Подземелья Хиросимы: самый тревожный — ниже, плотнее, тук чаще и жёстче. */
  hiroshima: {
    id: 'hiroshima',
    title: 'Подземелья Хиросимы',
    droneHz: 95, droneQ: 1, droneGain: 0.26, droneLfoHz: 0.09, droneLfoDepthHz: 80,
    airHz: 340, airQ: 6, airGain: 0.05, airLfoHz: 0.06, airLfoDepthHz: 200,
    pulseWave: 'sawtooth', pulseHz: 52, pulseLpHz: 200, pulseGain: 0.11, pulseRateHz: 1.2, pulseDepth: 0.1,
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

/** Параметры слоя «Враг» — накал боя задаёт движок по аггро рядом. */
export const COMBAT = {
  /** Пульс тревоги: осциллятор через lowpass. */
  hz: 82,
  lpHz: 320,
  /** Громкость при накале 1 (до множителя этапа). */
  gain: 0.16,
  /** Тревожное дрожание громкости: частота (Гц) и доля от целевой громкости. */
  tremHz: 9,
  tremShare: 0.5,
  /** Радиус аггро, клетки: ближе — горячее. */
  radiusCells: 9,
} as const;
