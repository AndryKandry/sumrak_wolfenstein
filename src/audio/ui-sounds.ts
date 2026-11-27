/**
 * Звуки интерфейса (SUMWOLF-12): короткие ступенчатые твипы, моушн DESIGN §5
 * — без пружин, 30–90 мс. Спецификации-данные: чистые, детерминизм — смоук.
 * Панорамы нет — ui звучит «в голове» оперативника.
 */

import type { SoundSpec, SoundLayer } from './synth';

/** Слой с короче записью: тон с ходом частоты. */
const tone = (
  f0: number,
  f1: number,
  dur: number,
  gain: number,
  wave: OscillatorType = 'square',
  delay = 0,
): SoundLayer => ({ kind: 'tone', f0, f1, dur, gain, wave, delay });

export const UI_CLICK: SoundSpec = [
  tone(660, 520, 0.05, 0.24),
  tone(1320, 1040, 0.03, 0.08, 'sine'),
];

export const UI_HOVER: SoundSpec = [tone(480, 500, 0.03, 0.1)];

export const UI_CONFIRM: SoundSpec = [
  tone(520, 520, 0.05, 0.2),
  tone(780, 780, 0.09, 0.2, 'square', 0.06),
  tone(1560, 1560, 0.05, 0.07, 'sine', 0.06),
];

export const UI_DENY: SoundSpec = [
  tone(180, 120, 0.14, 0.24, 'sawtooth'),
  tone(90, 70, 0.16, 0.14, 'square', 0.05),
];
