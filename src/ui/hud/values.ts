/**
 * Состояния значений HUD (DESIGN v1.2 §4.9.2) и формат числа Таймера.
 *
 * Таймер и здоровье — общая шкала состояний: норма — внимание — критично —
 * тревога — пусто. У патронов — отдельная 4-значная ammoState
 * (norm/attention/reloading/empty, DESIGN v1.5.5). Цвет никогда не бывает
 * единственным признаком: внимание и критично дают знак ▲ (критично —
 * мигающий), тревога — мигание значения, пусто — мигание и подпись цветом
 * опасности.
 *
 * Состав: valueState/stateColor — шкала по доле остатка; blink — полупериод
 * --t-alarm (200 мс = 12 тиков); TIMER_ALARM_MS и HP_ALARM_RATIO — [К]
 * абсолютные пороги тревоги; formatTimer — «М:СС», пять знаков, минуты не
 * шире 99 (§4.9.1); numberText/timerText — кэши строк значений (SUMWOLF-84).
 *
 * Время HUD — номер тика из снапшота (60 Гц), не performance.now(): под паузой
 * HUD замирает вместе с симуляцией (ADR-0002, контракт Renderer.setOverlay).
 */
import { P } from '../../render/palette';
import type { Rgb } from '../../render/engine/pixel';

/** Состояние значения по доле остатка (§4.9.2). */
export type ValueState = 'norm' | 'attention' | 'critical' | 'alarm' | 'empty';

/**
 * Состояние по доле: > 50 % норма, 25–50 % внимание, < 25 % критично,
 * 0 — пусто. Тревога (≤ 10 % здоровья, ≤ 60 с таймера) — поверх критично,
 * задаётся отдельной проверкой абсолютного порога.
 */
export function valueState(ratio: number): ValueState {
  if (ratio <= 0) return 'empty';
  if (ratio > 0.5) return 'norm';
  if (ratio >= 0.25) return 'attention';
  return 'critical';
}

/** Цвет значения по состоянию (§4.9.2): g8 — amber — pelena4. */
export function stateColor(state: ValueState): Rgb {
  switch (state) {
    case 'norm':
      return P.G8;
    case 'attention':
      return P.AMBER;
    case 'empty':
    case 'critical':
    case 'alarm':
      return P.PELENA4;
  }
}

/** Полупериод тревожного мигания --t-alarm = 200 мс = 12 тиков (§5.1). */
const ALARM_TICKS = 12;

/** Мигание (тревога, пусто, мигающий ▲): чётная фаза — значение видно. */
export function blink(tick: number): boolean {
  return Math.floor(tick / ALARM_TICKS) % 2 === 0;
}

/** [К] Тревога Таймера: остаток ≤ 60 с (§4.9.2). */
export const TIMER_ALARM_MS = 60_000;
/** [К] Тревога здоровья: остаток ≤ 10 % (§4.9.2). */
export const HP_ALARM_RATIO = 0.1;

/** Таймер «М:СС» — пять знаков (§4.9.1): целые минуты и секунды из миллисекунд. */
export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(Math.min(mm, 99)).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * Строка числа с кэшем по значению (SUMWOLF-84). Строки значений HUD
 * («Здоровье», обойма, «Убито») меняются редко, а String() на каждом кадре —
 * аллокация: замыкание держит прошлое число и его строку, новая строится
 * только когда число изменилось. Один экземпляр на место вызова — заводи
 * его на уровне модуля, не на кадре.
 */
export function numberText(): (value: number) => string {
  let value = Number.NaN;
  let text = '';
  return (next) => {
    if (next !== value) {
      value = next;
      text = String(next);
    }
    return text;
  };
}

/** Строка «М:СС» Таймера с кэшем по миллисекундам — тот же приём, что numberText. */
export function timerText(): (ms: number) => string {
  let ms = Number.NaN;
  let text = '';
  return (next) => {
    if (next !== ms) {
      ms = next;
      text = formatTimer(next);
    }
    return text;
  };
}
