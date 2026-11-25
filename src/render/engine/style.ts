/**
 * Стиль кадра: цвета и параметры затемнения, которые движок получает снаружи.
 *
 * Сам движок не знает палитры — ему передают готовые токены. Значения по
 * умолчанию — PROVISIONAL (palette.ts ждёт палитру дизайн-системы sumwolf,
 * SUMWOLF-15): пол и потолок — токены палитры, параметры затемнения —
 * токены дизайн-системы (DESIGN.md §2.5 «зона A», §2.7).
 */
import { darkenRgb, type Rgb } from './pixel';
import { PALETTE } from '../palette';

export interface RenderStyle {
  /** Токен пола у ног оперативника (0xRRGGBB); к горизонту темнеет до чёрного. */
  floor: Rgb;
  /** Токен потолка — темнее пола (0xRRGGBB). */
  ceiling: Rgb;
  /** dark-near: ближе — без затемнения, клетки. */
  darkNear: number;
  /** dark-far: дальше — чистый чёрный, клетки. */
  darkFar: number;
  /** dark-levels: число ступеней затемнения. */
  darkLevels: number;
  /** side-shade: яркость граней N/S относительно E/W, 0..1. */
  darkSideFactor: number;
}

/** Стиль по умолчанию: только токены palette.ts и их затемнение, без новых цветов. */
export function createDefaultStyle(): RenderStyle {
  return {
    floor: darkenRgb(PALETTE.wall, 0.75),
    ceiling: PALETTE.floor,
    darkNear: 1,
    darkFar: 18,
    darkLevels: 16,
    darkSideFactor: 0.72,
  };
}
