/**
 * Звуки из ПОЛЕЙ снапшота (SUMWOLF-12; sim/types.ts): то, что событием не
 * заводится, потому что выводится из состояния — фронт полей и края списков.
 *  - шаги — смена ячейки оперативника;
 *  - перезарядка — фронты reloadProgress: «началось» — на появлении поля,
 *    «кончилось» — только завершившись: END даёт движок по стволу/Схеме и
 *    выросшей обойме (engine.ts, SUMWOLF-206), снятая сменой/пересборкой
 *    молчит;
 *  - кукла поднимается — puppetState 'dormant' → 'rising' (телеграф);
 *  - крик-тревога — alerted false → true;
 *  - появление босса — первая живая сущность боссового вида ('puppeteer' |
 *    'preacher', SUMWOLF-302); sting один на оба вида;
 *  - дверь — state 'closed' → 'opening' (закрывания в v1 нет);
 *  - оперативник погиб — фронт players[].dead: чужое относительно слушателя
 *    место — звук у его тела (SUMWOLF-154). Ведущий погиб — слушатель в том
 *    же кадре переходит следующему живому (ADR-0007 п. 4), и гибель звучит
 *    уже от новой позиции; последний ведущий — только исход 'death';
 *  - «Шар» — новый id в Snapshot.projectiles;
 *  - Таймер — доля timerRemainMs < 25 %: тик и тревожный тон на переходе;
 *  - исход Рейда — фронт outcome.
 *
 * Все спецификации чистые: тот же вход — та же спецификация (смоук).
 */

import type { RaidOutcome } from '../sim/types';
import type { SoundSpec, SoundLayer } from './synth';

/** Слой с короче записью: тон с ходом частоты. */
const tone = (
  f0: number,
  f1: number,
  dur: number,
  gain: number,
  wave: OscillatorType = 'sine',
  delay = 0,
): SoundLayer => ({ kind: 'tone', f0, f1, dur, gain, wave, delay });

/** Слой шума с ходом частоты фильтра. */
const hiss = (
  filterType: BiquadFilterType,
  f0: number,
  f1: number,
  dur: number,
  gain: number,
  q = 1,
  delay = 0,
): SoundLayer => ({ kind: 'noise', f0, dur, gain, filterType, filterF0: f0, filterF1: f1, filterQ: q, delay });

/** Шаг: глухой шлеп по бетону. */
export const STEP: SoundSpec = [
  hiss('lowpass', 400, 120, 0.09, 0.3),
  tone(95, 60, 0.08, 0.18, 'triangle'),
];

/** Перезарядка началась: магазин вышёл и встал. */
export const RELOAD_START: SoundSpec = [
  hiss('bandpass', 1600, 900, 0.08, 0.3, 3),
  tone(260, 180, 0.06, 0.18, 'square', 0.09),
];

/** Перезарядка кончилась: затвор дослал. */
export const RELOAD_END: SoundSpec = [
  tone(420, 300, 0.05, 0.2, 'square'),
  hiss('highpass', 2800, 2000, 0.05, 0.22, 2, 0.04),
];

/** Кукла поднимается — телеграф: тревожный тон (GLOSSARY «Кукла»). */
export const PUPPET_RISING: SoundSpec = [
  tone(320, 640, 0.5, 0.22, 'sawtooth'),
  tone(630, 1260, 0.5, 0.1, 'sine'),
  hiss('bandpass', 900, 2000, 0.45, 0.14, 5),
];

/** Крик-тревога врага: рупор с хрипом (alerted false → true). */
export const ENEMY_ALERT: SoundSpec = [
  tone(520, 780, 0.16, 0.26, 'sawtooth'),
  tone(780, 620, 0.14, 0.18, 'sawtooth', 0.16),
  hiss('bandpass', 1800, 1200, 0.28, 0.16, 3),
];

/** Появление босса (Кукловод | Проповедник, SUMWOLF-302): низкий зловещий вал и подъём. */
export const PUPPETEER_SEEN: SoundSpec = [
  tone(70, 45, 1.1, 0.5, 'triangle'),
  tone(210, 140, 0.9, 0.16, 'sawtooth', 0.15),
  hiss('lowpass', 300, 900, 1.0, 0.2, 1, 0.2),
];

/** Дверь пошла: скрип полотна и гул механизма. */
export const DOOR_OPENING: SoundSpec = [
  hiss('bandpass', 700, 1500, 0.5, 0.2, 6),
  tone(90, 130, 0.5, 0.14, 'triangle'),
  hiss('lowpass', 500, 800, 0.45, 0.12, 1, 0.05),
];

/** «Шар» ушёл в полёт. */
export const PROJECTILE_LAUNCH: SoundSpec = [
  tone(300, 120, 0.2, 0.2, 'triangle'),
  hiss('bandpass', 1400, 500, 0.22, 0.18, 2),
];

/**
 * Оперативник погиб (чужое место, SUMWOLF-154): глухой удар тела и спад.
 * Длиннее «Урона оперативнику» (playerHit) и короче исхода 'death' — тот же
 * род, но своя длительность и ход, чтобы различить рядом звучащие.
 */
export const OPERATIVE_DOWN: SoundSpec = [
  tone(150, 55, 0.45, 0.42, 'triangle'),
  hiss('lowpass', 500, 120, 0.35, 0.3),
  tone(300, 110, 0.3, 0.14, 'sawtooth', 0.08),
];

/** Тик Таймера необратимости: быстрый — меньше 10 %. */
export const timerTick = (fast: boolean): SoundSpec => [
  tone(fast ? 1320 : 990, fast ? 1180 : 900, 0.04, 0.22, 'square'),
  tone(fast ? 660 : 495, fast ? 600 : 470, 0.05, 0.1, 'sine'),
];

/** Порог 25 % пройден: тревожный тон (Деградация включается, DESIGN §4.9.6). */
export const TIMER_WARN: SoundSpec = [
  tone(220, 220, 0.22, 0.3, 'square'),
  tone(220, 260, 0.3, 0.22, 'square', 0.26),
  tone(180, 150, 0.4, 0.14, 'sawtooth', 0.55),
];

/** Исход Рейда: три финала — три настроения (DESIGN §4.10). */
export const OUTCOME_SOUNDS: Record<RaidOutcome, SoundSpec> = {
  /** Точка эвакуации достигнута: подъём и отдых. */
  evacuation: [
    tone(440, 660, 0.3, 0.24, 'triangle'),
    tone(660, 880, 0.4, 0.2, 'triangle', 0.25),
    tone(880, 1320, 0.6, 0.14, 'sine', 0.5),
  ],
  /** Таймер истёк: спад в тишину. */
  fail: [
    tone(220, 55, 1.2, 0.4, 'sawtooth'),
    tone(330, 82, 1.0, 0.2, 'square', 0.1),
    hiss('lowpass', 800, 120, 1.2, 0.24, 1, 0.2),
  ],
  /** Оперативник погиб: низкий удар и гул. */
  death: [
    tone(140, 35, 1.0, 0.5, 'triangle'),
    hiss('lowpass', 500, 80, 1.0, 0.35),
    tone(70, 40, 1.4, 0.2, 'sine', 0.2),
  ],
};
