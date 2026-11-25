/**
 * Кадр движка — Uint32-вид буфера ImageData (ADR-0001). Внутреннее разрешение
 * 320×200, апскейл до экрана — nearest-neighbor средствами CSS (index.html).
 *
 * Движок пишет пиксели только сюда и не знает про Canvas: в node кадр живёт
 * в обычном Uint32Array, что позволяет проверять рендер без браузера.
 */
import type { Pixel } from './pixel';

/**
 * Внутреннее разрешение КАДРА (ADR-0001). «VIEW» в имени — кадровое окно, а не
 * 3D-вид: 3D-вид занимает в кадре вьюпорт (Viewport, ADR-0005).
 */
export const VIEW_W = 320;
export const VIEW_H = 200;

/**
 * Прямоугольник кадра, в котором движок рисует 3D-вид (ADR-0005): целые px
 * кадра, целиком внутри кадра. Горизонт — середина прямоугольника.
 */
export interface Viewport {
  /** Левый край, px кадра. */
  readonly x: number;
  /** Верхний край, px кадра. */
  readonly y: number;
  /** Ширина, px, не меньше 1. */
  readonly width: number;
  /** Высота, px, не меньше 1. */
  readonly height: number;
}

export class FrameBuffer {
  readonly width: number;
  readonly height: number;
  /** Пиксели построчно, нативный формат. */
  readonly pixels: Uint32Array;

  constructor(width: number, height: number, pixels?: Uint32Array) {
    if (pixels && pixels.length < width * height) {
      throw new Error('Буфер кадра меньше, чем width × height');
    }
    this.width = width;
    this.height = height;
    this.pixels = pixels ?? new Uint32Array(width * height);
  }

  /** Кадр поверх уже созданного ImageData: копий нет, пишем прямо в буфер. */
  static fromImageData(image: ImageData): FrameBuffer {
    return new FrameBuffer(
      image.width,
      image.height,
      new Uint32Array(image.data.buffer, image.data.byteOffset, image.width * image.height),
    );
  }

  /** Залить кадр одним пикселем. */
  fill(pixel: Pixel): void {
    this.pixels.fill(pixel);
  }
}
