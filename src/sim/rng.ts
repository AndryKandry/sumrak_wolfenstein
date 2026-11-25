/**
 * Детерминированный seeded RNG — ЕДИНСТВЕННЫЙ источник случайности в src/sim.
 *
 * ADR-0002: Math.random() в симуляции запрещён — любой «случайный» выбор
 * (ИИ, разброс урона, спавны) идёт только через makeRng(сид рейда), иначе
 * lockstep-кооп невозможен. Date.now()/DOM в sim тоже запрещены.
 */

/** Функция-генератор: очередное число [0, 1). */
export type Rng = () => number;

/** mulberry32 — компактный, быстрый, детерминированный при одинаковом seed. */
export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
