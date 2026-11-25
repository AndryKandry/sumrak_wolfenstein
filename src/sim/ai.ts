/**
 * ЗАГЛУШКА поведения врагов — блуждание. Настоящий ИИ (патруль, тревога,
 * преследование, атаки; куклы при Кукловоде) — задача SUMWOLF-10, он заменит
 * этот модуль целиком.
 *
 * Что делает заглушка: враг попеременно стоит и идёт в случайном направлении;
 * упёршись в стену или тело — останавливается и через паузу выбирает новое
 * направление; скользя вдоль стены — поворачивает вдоль свободной оси.
 *
 * Детерминизм (ADR-0002): случайность — только через сид Рейда (rng.ts), тот
 * же сид даёт те же маршруты. Решения принимаются на тиках sim, не по времени.
 * Модуль ничего не знает о сущностях: только своё состояние и маску осей.
 */
import type { Rng } from './rng';
import { MOVED_X, MOVED_Y, type MoveResult } from './collision';

type WanderMode = 'stand' | 'walk';

/** Состояние блуждания одного врага; живёт, пока жив враг. */
export interface WanderState {
  mode: WanderMode;
  /** Направление шага, радианы; имеет смысл только в режиме walk. */
  heading: number;
  /** Тиков до следующего решения. */
  ticksLeft: number;
}

/** Длительности фаз, тиков. ЗАГЛУШКА поведения, не баланс [К]. */
const WALK_TICKS_MIN = 30;
const WALK_TICKS_MAX = 150;
const STAND_TICKS_MIN = 30;
const STAND_TICKS_MAX = 120;
/** Пауза после того, как упёрся. */
const BLOCKED_TICKS_MIN = 10;
const BLOCKED_TICKS_MAX = 30;

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;

/** Равновероятное целое в [min, max]. */
function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Новое состояние: решение принимается на первом же тике. */
export function createWander(): WanderState {
  return { mode: 'stand', heading: 0, ticksLeft: 0 };
}

/** Сменить фазу: после ходьбы — постоять, после стояния — идти в новую сторону. */
function decide(w: WanderState, rng: Rng): void {
  if (w.mode === 'walk') {
    w.mode = 'stand';
    w.ticksLeft = randInt(rng, STAND_TICKS_MIN, STAND_TICKS_MAX);
    return;
  }
  w.mode = 'walk';
  w.heading = rng() * TWO_PI;
  w.ticksLeft = randInt(rng, WALK_TICKS_MIN, WALK_TICKS_MAX);
}

/**
 * Тик решения. true — враг идёт в этом тике по `w.heading`. Число обращений
 * к rng на тик зависит только от состояния, поэтому поток сида детерминирован.
 */
export function wanderStep(w: WanderState, rng: Rng): boolean {
  if (w.ticksLeft <= 0) decide(w, rng);
  w.ticksLeft--;
  return w.mode === 'walk';
}

/** Не смог сдвинуться (стена или тело): стоит и через паузу передумывает. */
export function wanderBlocked(w: WanderState, rng: Rng): void {
  w.mode = 'stand';
  w.ticksLeft = randInt(rng, BLOCKED_TICKS_MIN, BLOCKED_TICKS_MAX);
}

/** Сдвинулся только по одной оси: идти и смотреть вдоль неё, а не в стену. */
export function wanderSlid(w: WanderState, axis: MoveResult): void {
  if (axis === MOVED_X) w.heading = Math.cos(w.heading) >= 0 ? 0 : Math.PI;
  else if (axis === MOVED_Y) w.heading = Math.sin(w.heading) >= 0 ? HALF_PI : -HALF_PI;
}
