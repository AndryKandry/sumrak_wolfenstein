/**
 * Пиксель движка: форматы цвета и разрешённые преобразования.
 *
 * Два представления цвета:
 *  - Rgb 0xRRGGBB — канон палитры (render/palette.ts) и генераторов текстур;
 *  - Pixel — нативный Uint32-вид буфера ImageData, в нём живёт кадр.
 * Преобразование выполняется один раз при создании текстуры/стиля, поэтому
 * горячий цикл рендера не распаковывает каналы и не зависит от порядка байт.
 *
 * Преобразования цвета — только из дизайн-системы sumwolf (DESIGN.md §2.4):
 * затемнение умножением на k ∈ [0; 1] и дизеринг двух соседних токенов по
 * матрице Байера 4×4. Смешение двух токенов «в третий» запрещено — поэтому
 * здесь нет mix.
 */

/** Цвет 0xRRGGBB — тот же формат, что `Color` в palette.ts. */
export type Rgb = number;

/** Нативный пиксель кадра/текстуры (Uint32-вид ImageData). */
export type Pixel = number;

/** Прозрачный пиксель текстуры в нативном формате — всегда 0. */
export const TRANSPARENT_PIXEL: Pixel = 0;

/**
 * Порядок байт платформы определяется один раз: во всех браузерах ImageData
 * читается Uint32-видом как little-endian (0xAABBGGRR), но движок не
 * полагается на допущение — формат вычислен, а не зашит.
 */
const IS_LITTLE_ENDIAN: boolean = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x01020304;
  return new Uint8Array(buf)[0] === 0x04;
})();

/** Непрозрачный пиксель кадра из цвета 0xRRGGBB. */
export function toPixel(rgb: Rgb): Pixel {
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  return IS_LITTLE_ENDIAN
    ? ((0xff000000 | (b << 16) | (g << 8) | r) >>> 0)
    : ((0xff000000 | (r << 16) | (g << 8) | b) >>> 0);
}

/** Обратно к toPixel: цвет 0xRRGGBB непрозрачного пикселя (отладка, проверки). */
export function pixelToRgb(pixel: Pixel): Rgb {
  const lo = pixel & 0xff;
  const mid = (pixel >> 8) & 0xff;
  const hi = (pixel >> 16) & 0xff;
  // little-endian: 0xAABBGGRR (младший — R); big-endian: 0xAARRGGBB (младший — B).
  const r = IS_LITTLE_ENDIAN ? lo : hi;
  const b = IS_LITTLE_ENDIAN ? hi : lo;
  return (r << 16) | (mid << 8) | b;
}

/**
 * Затемнить непрозрачный пиксель: factor 0..256, где 256 — исходная яркость,
 * 0 — чёрный. Каналы умножаются «на месте» в упакованном виде — горячий цикл.
 */
export function shadePixel(pixel: Pixel, factor: number): Pixel {
  return (
    0xff000000 |
    (((pixel & 0xff) * factor) >> 8) |
    ((((pixel & 0xff00) * factor) >> 8) & 0xff00) |
    ((((pixel & 0xff0000) * factor) >> 8) & 0xff0000)
  ) >>> 0;
}

/** Затемнение цвета 0xRRGGBB на k ∈ [0; 1] (1 — исходный токен). Не горячий цикл. */
export function darkenRgb(rgb: Rgb, k: number): Rgb {
  const f = Math.min(1, Math.max(0, k)) * 256;
  const channel = (shift: number): number => (((rgb >> shift) & 0xff) * f) >> 8;
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Матрица Байера 4×4: порог = значение / 16 (DESIGN.md §2.4). */
const BAYER4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/**
 * Дизеринг двух соседних токенов: возвращает `b` с долей `t` пикселей
 * (порог по матрице Байера), иначе `a`. t = 0 — всегда a, t = 1 — всегда b.
 */
export function ditherRgb(a: Rgb, b: Rgb, x: number, y: number, t: number): Rgb {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const threshold = ((BAYER4[y & 3]?.[x & 3] ?? 0) + 0.5) / 16;
  return threshold < t ? b : a;
}
