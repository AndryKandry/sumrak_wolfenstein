/**
 * Таблица звука по видам событий sim (SUMWOLF-12; ADR-0004 п. 12): запись на
 * каждый член объединения SimEventKind — новый вид события без обработки не
 * компилируется. Событие — факт одного тика, звук — разовый показ; события
 * одного тика идут в порядке возникновения, двигатель группирует частые
 * (playerShot, enemyHit) по стволу и цели.
 *
 * Все записи чистые: тот же вход — та же спецификация (детерминизм — смоук).
 * Смысловые правила: у «Убито» звука нет (это счётчик, DESIGN §4.9.6); Отказ
 * «Персея» — шипение-отказ; выстрел уходит в таблицу стволов weapon-sounds.
 */

import type { SimEvent, SimEventKind } from '../sim/types';
import type { SoundParams, SoundSpec, SoundLayer } from './synth';
import { shotSound } from './weapon-sounds';

/** Запись таблицы: узкий тип события — поля вида видны внутри функции. */
export type EventSynth<K extends SimEventKind = SimEventKind> = (
  params: SoundParams,
  ev: Extract<SimEvent, { kind: K }>,
) => SoundSpec;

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
 * Таблица: вид события → синтез. Exhaustive по SimEventKind: вид без записи не
 * компилируется (sim/types.ts, «реестр видов событий»).
 */
export const EVENT_SOUNDS: { [K in SimEventKind]: EventSynth<K> } = {
  /** Аптечка: тёплый двойной твип вверх. */
  medkitPicked: (_p, ev) => [
    tone(520, 660, 0.07, 0.28, 'triangle'),
    tone(660, 880, 0.09, 0.22, 'triangle', 0.08),
    tone(880 + ev.heal * 2, 990, 0.06, 0.12, 'sine', 0.16),
  ],
  /** Ящик патронов: металлический пересып. */
  ammoPicked: () => [
    hiss('highpass', 3000, 2200, 0.09, 0.28, 2),
    tone(320, 240, 0.05, 0.16, 'square', 0.02),
    tone(480, 380, 0.05, 0.12, 'square', 0.09),
  ],
  /** Ключ-пропуск МИСП: чип — два ясных тона вверх, отличим от аптечки. */
  passPicked: (_p, ev) => [
    tone(740, 740, 0.06, 0.24, 'square'),
    tone(990, 990, 0.08, 0.2, 'square', 0.07),
    tone(1320 + ev.tier * 60, 1480, 0.1, 0.14, 'sine', 0.15),
  ],
  /** Ствол с пола: лязг и подъём. */
  weaponPicked: () => [
    hiss('bandpass', 1200, 500, 0.1, 0.3, 2),
    tone(180, 90, 0.08, 0.2, 'square'),
    tone(600, 900, 0.08, 0.14, 'triangle', 0.09),
  ],
  /** Секрет: короткое арпеджио — награда. */
  secretFound: () => [
    tone(660, 660, 0.07, 0.2, 'triangle'),
    tone(880, 880, 0.07, 0.2, 'triangle', 0.08),
    tone(1320, 1320, 0.14, 0.18, 'triangle', 0.16),
  ],
  /** Запертая дверь: глухой удар и дребезг замка. */
  doorLocked: (_p, ev) => [
    tone(140, 70, 0.14, 0.4, 'triangle'),
    hiss('bandpass', 1800, 1400, 0.12, 0.2, 4),
    tone(120 + ev.tier * 20, 90, 0.08, 0.16, 'square', 0.14),
  ],
  /** Схема пересобрана: техно-твип с ходом вниз. */
  schemeSwitched: () => [
    tone(880, 440, 0.08, 0.2, 'square'),
    tone(1320, 660, 0.1, 0.14, 'square', 0.06),
    hiss('bandpass', 2600, 1200, 0.1, 0.14, 4, 0.02),
  ],
  /** Отказ «Персея»: шипение пара — ствол «опущен» (GLOSSARY «Перегрев»). */
  perseusFailed: () => [
    hiss('highpass', 2200, 700, 0.5, 0.4, 1),
    tone(220, 70, 0.4, 0.2, 'sawtooth', 0.08),
    tone(440, 330, 0.18, 0.16, 'square', 0.3),
  ],
  /** Инъектор Медика: пшик и тёплый подъём. */
  injectorUsed: () => [
    hiss('bandpass', 3200, 1800, 0.12, 0.3, 3),
    tone(330, 520, 0.16, 0.2, 'triangle', 0.1),
  ],
  /** Выстрел — таблица стволов: характер по weaponId и Схеме. */
  playerShot: (_p, ev) => shotSound(ev.weaponId, ev.schemeId)(_p),
  /** Попадание по врагу: плотность от снятого HP (сумма группы — двигатель). */
  enemyHit: (_p, ev) => {
    const heavy = ev.damage >= 20;
    return [
      hiss('lowpass', heavy ? 700 : 1400, heavy ? 200 : 500, 0.14, heavy ? 0.55 : 0.4),
      tone(heavy ? 120 : 220, heavy ? 50 : 110, 0.12, 0.24, 'triangle'),
      hiss('highpass', 2600, 1800, 0.05, 0.18, 1),
    ];
  },
  /** Урон оперативнику: глухой удар и боль, направление даёт панораму. */
  playerHit: (_p, ev) => [
    hiss('lowpass', 600, 150, 0.18, 0.5),
    tone(110, 55, 0.2, 0.35, 'triangle'),
    tone(300 + ev.damage * 4, 180, 0.1, 0.14, 'sawtooth', 0.03),
  ],
  /** Босс погиб (Кукловод / Проповедник): цель сменена — тёмный удар и спад. */
  bossKilled: () => [
    hiss('lowpass', 500, 80, 0.6, 0.7),
    tone(160, 40, 0.7, 0.45, 'triangle'),
    tone(880, 220, 0.4, 0.16, 'sine', 0.25),
    tone(660, 165, 0.5, 0.12, 'sine', 0.45),
  ],
  /**
   * Силовое поле приняло удар (SUMWOLF-81; DESIGN §2.8): запись МОЛЧИТ до
   * решения audio. Вид заведён вместе с его потребителем — вспышкой спрайта
   * поля (render), — а таблица исчерпывающая: вид без записи не компилируется.
   * Звук удара по полю (и его отличие от попадания по оперативнику — атака до
   * него не дошла, playerHit нет) — отдельная задача audio.
   */
  fieldHit: () => [],
  /** Силовое поле распалось (SUMWOLF-81): молчит — как fieldHit; cause ('exhausted' / 'expired') — в событии. */
  fieldDecay: () => [],
};

/** Список видов — смоуку для проверки полноты таблицы (sim/types.ts, реестр). */
export const EXPECTED_EVENT_KINDS: readonly SimEventKind[] = Object.keys(EVENT_SOUNDS) as SimEventKind[];
