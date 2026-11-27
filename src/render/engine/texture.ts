/**
 * Текстура — данные, которые движок только потребляет (ADR-0003: ассеты —
 * генераторы за интерфейсом Texture). Генераторы лежат в assets/, движок не
 * знает, как получены пиксели. Пиксели уже в нативном формате кадра (pixel.ts).
 *
 * Fullbright (DESIGN.md §2.7, ADR-0004 п. 10): светящийся тексел — флаг в
 * ДАННЫХ текстуры, отдельной маской. Не цвет и не поле стиля кадра: один и
 * тот же токен в одном месте светится, в другом темнеет (`signal` на рукаве
 * солдата и в маяке), поэтому таблицы «ярких цветов» нет — помечает художник.
 */
import { toPixel, TRANSPARENT_PIXEL, type Rgb } from './pixel';

/** Сторона текстуры стены и двери, текселей. */
export const TEX_SIZE = 64;

export interface Texture {
  readonly width: number;
  readonly height: number;
  /** Пиксели построчно, нативный формат; 0 — прозрачный (у спрайтов). */
  readonly pixels: Uint32Array;
  /**
   * Маска светящихся текселов (fullbright), построчно, тот же индекс, что у
   * `pixels`; длина — width × height. 1 — тексель рисуется своим токеном: без
   * затемнения по дистанции и без боковой тени; 0 — обычный.
   *
   * Поля нет ⇔ светящихся текселов нет: для такой текстуры горячий цикл
   * рендера остаётся прежним. Прозрачность сильнее флага: на прозрачном текселе
   * (пиксель 0) флага не бывает — createTexture это отвергает.
   */
  readonly fullbright?: Uint8Array;
}

/** Художник текстуры: цвет текселя 0xRRGGBB или null — прозрачный тексель. */
export type TexturePainter = (x: number, y: number) => Rgb | null;

/**
 * Маска светящихся текселов художника: true — тексель (x, y) светится
 * (fullbright). Решение — по данным художника (знак шаблона, форма ядра
 * лампы), не по цвету: цвет выдаёт painter, и тот же токен может темнеть.
 */
export type FullbrightMask = (x: number, y: number) => boolean;

/**
 * Собрать текстуру из художника: единственное место преобразования цвета.
 * Маска `fullbright` необязательна: без неё светящихся текселов нет и поле
 * `Texture.fullbright` не создаётся.
 *
 * Отказ — исключением, а не молчанием: светящимся объявлен прозрачный тексель
 * (painter вернул null) — противоречие в данных художника, оно должно упасть
 * при создании текстуры, а не дать маску, которая ничего не светит.
 */
export function createTexture(
  width: number,
  height: number,
  painter: TexturePainter,
  fullbright?: FullbrightMask,
): Texture {
  const pixels = new Uint32Array(width * height);
  // Маска аллоцируется только когда встретился первый светящийся тексел.
  let mask: Uint8Array | undefined;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const rgb = painter(x, y);
      pixels[row + x] = rgb === null ? TRANSPARENT_PIXEL : toPixel(rgb);
      if (!fullbright?.(x, y)) continue;
      if (rgb === null) {
        throw new Error(
          `Текстура ${width}×${height}: светящийся тексель прозрачен в (${x}, ${y})`,
        );
      }
      mask ??= new Uint8Array(width * height);
      mask[row + x] = 1;
    }
  }
  return mask === undefined ? { width, height, pixels } : { width, height, pixels, fullbright: mask };
}
