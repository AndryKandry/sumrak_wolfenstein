/**
 * Текстура — данные, которые движок только потребляет (ADR-0003: ассеты —
 * генераторы за интерфейсом Texture). Генераторы лежат в assets/, движок не
 * знает, как получены пиксели. Пиксели уже в нативном формате кадра (pixel.ts).
 */
import { toPixel, TRANSPARENT_PIXEL, type Rgb } from './pixel';

/** Сторона текстуры стены и двери, текселей. */
export const TEX_SIZE = 64;

export interface Texture {
  readonly width: number;
  readonly height: number;
  /** Пиксели построчно, нативный формат; 0 — прозрачный (у спрайтов). */
  readonly pixels: Uint32Array;
}

/** Художник текстуры: цвет текселя 0xRRGGBB или null — прозрачный тексель. */
export type TexturePainter = (x: number, y: number) => Rgb | null;

/** Собрать текстуру из художника: единственное место преобразования цвета. */
export function createTexture(width: number, height: number, painter: TexturePainter): Texture {
  const pixels = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const rgb = painter(x, y);
      pixels[row + x] = rgb === null ? TRANSPARENT_PIXEL : toPixel(rgb);
    }
  }
  return { width, height, pixels };
}
