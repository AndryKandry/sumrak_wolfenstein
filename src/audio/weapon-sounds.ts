/**
 * Выстрелы Арсенала и Схем «Персея» — таблица по стволам (SUMWOLF-12, DESIGN
 * §4.9.5). Ключи — weaponId снапшота (WEAPONS, data/stats.ts) и 'perseus' с
 * суффиксом Схемы (schemeId, PERSEUS_SCHEMES); `generic` — фолбэк для
 * неизвестного id: игра не падает из-за звука.
 *
 * Характер по канону: «Судья» — сухой полуавтомат, «Шквал» — очередь ПП,
 * «Марсельеза» — грохот дробовика, «Персиваль»/«Птица Рух» — автоматика
 * винтовки (Рух легче и выше), «Сулейман» — тяжёлый с большой отдачей,
 * клинок — свист; плазма «Персея» различима по Схемам: «Поток» — пульс,
 * «Дуга» — треск цепочки, «Болт» — прошивающий удар, «Шар» — запуск снаряда.
 *
 * Все функции чистые: тот же вход — та же спецификация (детерминизм — смоук).
 */

import type { SoundParams, SoundSpec, SoundLayer } from './synth';

/** Синтезатор выстрела: параметры места (панорама, дистанция, сила). */
export type ShotSynth = (params: SoundParams) => SoundSpec;

/** Ключ таблицы: ствол Арсенала либо 'perseus:<Схема>'. */
export function shotSoundKey(weaponId: string, schemeId?: string): string {
  return weaponId === 'perseus' ? `perseus:${schemeId ?? 'bolt'}` : weaponId;
}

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

/**
 * Таблица выстрелов. Ключи — weaponId снапшота, 'perseus:<Схема>' и 'generic'.
 * Значения — чистые функции (тот же вход — та же спецификация): характер
 * ствола по канону, сила = громкость/плотность (очередь, сумма урона).
 */
export const SHOT_SOUNDS: Readonly<Record<string, ShotSynth>> = {
  /** Кинжал: свист монозаточки. */
  knife: () => [hiss('bandpass', 800, 2600, 0.16, 0.28, 6), tone(1400, 900, 0.12, 0.05)],
  /** Фазовый меч Воина Ордена: гул поля + рвущий свист. */
  'phase-sword': () => [
    tone(90, 55, 0.2, 0.16, 'sawtooth'),
    hiss('bandpass', 2000, 3800, 0.16, 0.3, 5),
    tone(520, 220, 0.18, 0.08),
  ],
  /** «Судья»: сухой полуавтомат — щелчок ударника и низкий удар. */
  judge: () => [
    hiss('highpass', 2500, 3500, 0.05, 0.4, 1),
    hiss('lowpass', 1200, 300, 0.1, 0.5),
    tone(180, 70, 0.09, 0.3, 'square'),
  ],
  /** «Шквал»: очередь ПП — короткий яркий шипящий удар. */
  shkval: () => [
    hiss('bandpass', 1800, 900, 0.07, 0.42, 1.2),
    tone(220, 110, 0.05, 0.2, 'square'),
    hiss('highpass', 4000, 5000, 0.03, 0.2, 1),
  ],
  /** «Марсельеза»: грохот дробовика — низкий удар и широкий шум. */
  marseleza: () => [
    hiss('lowpass', 900, 200, 0.28, 0.7),
    tone(120, 45, 0.3, 0.45),
    hiss('highpass', 2500, 3000, 0.05, 0.3, 1),
  ],
  /** «Персиваль»: автоматика винтовки — средний треск. */
  persival: () => [
    hiss('bandpass', 1400, 500, 0.11, 0.5, 1),
    tone(150, 80, 0.08, 0.25, 'square'),
    hiss('highpass', 3500, 4000, 0.04, 0.22, 1),
  ],
  /** «Птица Рух»: та же винтовка — легче и выше. */
  rukh: () => [
    hiss('bandpass', 2000, 800, 0.09, 0.45, 1.4),
    tone(210, 120, 0.06, 0.2, 'square'),
    hiss('highpass', 4200, 4800, 0.03, 0.2, 1),
  ],
  /** «Сулейман»: тяжёлый ствол — удар с большой отдачей. */
  suleiman: () => [
    hiss('lowpass', 700, 120, 0.4, 0.85),
    tone(90, 32, 0.45, 0.5),
    hiss('highpass', 2000, 2600, 0.06, 0.4, 1),
  ],
  /** «Персей»/«Поток»: плазменный пульс скорострельного плазмемета. */
  'perseus:stream': () => [
    tone(900, 300, 0.1, 0.3),
    hiss('bandpass', 2400, 1200, 0.08, 0.3, 3),
  ],
  /** «Персей»/«Дуга»: треск цепочки — дугомет рвёт воздух. */
  'perseus:arc': () => [
    tone(1600, 200, 0.16, 0.28, 'sawtooth'),
    hiss('bandpass', 3200, 1400, 0.12, 0.35, 8),
    tone(2400, 800, 0.05, 0.12, 'square', 0.03),
    hiss('highpass', 5000, 6000, 0.04, 0.18, 1, 0.06),
  ],
  /** «Персей»/«Болт»: прошивающий удар — резкий низкий рывок. */
  'perseus:bolt': () => [
    tone(220, 60, 0.2, 0.4, 'sawtooth'),
    hiss('highpass', 1500, 2200, 0.07, 0.4, 1),
    tone(1200, 300, 0.09, 0.2),
  ],
  /** «Персей»/«Шар»: запуск снаряда — толчок и вжух разгона. */
  'perseus:ball': () => [
    tone(200, 70, 0.25, 0.35, 'triangle'),
    hiss('lowpass', 600, 200, 0.3, 0.35),
  ],
  /** Фолбэк для неизвестного weaponId: нейтральный сухой выстрел. */
  generic: () => [
    hiss('bandpass', 1500, 600, 0.1, 0.45, 1),
    tone(170, 80, 0.08, 0.25, 'square'),
  ],
};

/**
 * Синтезатор выстрела по стволу и Схеме; неизвестное — фолбэк, не исключение:
 * «Персей» без Схемы звучит «Болтом» (базовая конфигурация канона).
 */
export function shotSound(weaponId: string, schemeId?: string): ShotSynth {
  const table = SHOT_SOUNDS;
  if (weaponId === 'perseus') {
    return table[shotSoundKey(weaponId, schemeId)] ?? table['perseus:bolt']!;
  }
  return table[weaponId] ?? table.generic!;
}

