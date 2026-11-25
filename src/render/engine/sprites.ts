/**
 * Спрайты — враги и предметы: проекция через обратную матрицу камеры,
 * сортировка по ГЛУБИНЕ (расстоянию до плоскости камеры; дальние раньше —
 * ближние рисуются поверх), обрезка о z-буфер стен по столбцам, затемнение
 * по дистанции.
 *
 * Сортировка именно по глубине, а не по прямой дистанции до камеры: спрайт,
 * смещённый вбок, может быть дальше по прямой, но ближе по глубине — тогда
 * именно он закрывает перекрытие на экране.
 *
 * Прозрачные тексели текстуры (пиксель 0) не рисуются.
 */
import { CAMERA_PLANE, type Camera } from './camera';
import { shadePixel, type Pixel } from './pixel';
import type { Texture } from './texture';
import type { FrameBuffer, Viewport } from './frame';
import type { DistanceShading } from './shading';

/** Спрайт в мире: враг, предмет, декор. */
export interface EngineSprite {
  /** Позиция центра в мире, клетки. */
  readonly x: number;
  readonly y: number;
  /** id текстуры в таблице спрайтов. */
  readonly texture: number;
  /** Ширина в клетках (высота стены = 1). */
  readonly width: number;
  /** Высота в клетках. */
  readonly height: number;
  /** Вертикальный сдвиг центра, клетки: > 0 — вниз, 0 — центр на уровне глаз. */
  readonly vMove: number;
}

/** Сдвиг vMove, при котором спрайт высотой height стоит на полу. */
export function onFloor(height: number): number {
  return (1 - height) / 2;
}

/** Спрайт ближе к камере не рисуется: вплотную к глазу кадр закрывает весь экран. */
const MIN_DEPTH = 0.01;

export class SpriteRenderer {
  private readonly aspectX: number;
  /** Прямоугольник кадра, в котором рисуются спрайты (ADR-0005). */
  private readonly viewport: Viewport;
  /** Строка уровня глаз, px кадра: середина вида (ADR-0005). */
  private readonly horizon: number;
  private readonly missing: Texture;
  private order = new Int32Array(0);
  /** Глубина спрайта — расстояние до плоскости камеры, ключ сортировки. */
  private depth = new Float64Array(0);
  private textures: Texture[] = [];

  constructor(width: number, height: number, viewport: Viewport, missing: Texture) {
    // Квадратные пиксели: ширина на экране = высота * W / (2 * длина плоскости * H).
    // Смена масштаба — переход на focal в SUMWOLF-27 (ADR-0005 п. 4): при одном
    // фокусе на обеих осях aspectX ≡ 1; таблица спрайтов тогда отказывается от
    // компенсации 0,8 (DESIGN.md §11.5) — вместе с движком, одним коммитом.
    this.aspectX = width / (2 * CAMERA_PLANE * height);
    this.viewport = viewport;
    this.horizon = viewport.y + viewport.height / 2;
    this.missing = missing;
  }

  /** Текстуры спрайтов по id; вместо отсутствующей — заглушка. */
  setTextures(textures: readonly Texture[]): void {
    this.textures = [...textures];
  }

  draw(
    frame: FrameBuffer,
    camera: Camera,
    sprites: readonly EngineSprite[],
    zBuffer: Float32Array,
    shading: DistanceShading,
  ): void {
    const count = sprites.length;
    this.reserve(count);
    const order = this.order;
    const depth = this.depth;

    // Обратная матрица камеры [[planeX, dirX], [planeY, dirY]]: глубина —
    // расстояние до плоскости камеры, вычисляется тем же произведением,
    // что и при отрисовке.
    const invDet = 1 / (camera.planeX * camera.dirY - camera.dirX * camera.planeY);
    for (let i = 0; i < count; i++) {
      const s = sprites[i]!;
      depth[i] = (-camera.planeY * (s.x - camera.x) + camera.planeX * (s.y - camera.y)) * invDet;
      order[i] = i;
    }
    // Сортировка по убыванию глубины. Спрайтов мало — сортировка вставками
    // на переиспользуемом массиве, без аллокаций.
    for (let i = 1; i < count; i++) {
      const current = order[i]!;
      const currentDepth = depth[current]!;
      let j = i - 1;
      while (j >= 0 && depth[order[j]!]! < currentDepth) {
        order[j + 1] = order[j]!;
        j--;
      }
      order[j + 1] = current;
    }

    for (let k = 0; k < count; k++) {
      const index = order[k]!;
      this.drawSprite(frame, camera, sprites[index]!, depth[index]!, zBuffer, shading, invDet);
    }
  }

  private reserve(count: number): void {
    if (count <= this.order.length) return;
    const capacity = Math.max(count, this.order.length * 2);
    this.order = new Int32Array(capacity);
    this.depth = new Float64Array(capacity);
  }

  private drawSprite(
    frame: FrameBuffer,
    camera: Camera,
    sprite: EngineSprite,
    depth: number,
    zBuffer: Float32Array,
    shading: DistanceShading,
    invDet: number,
  ): void {
    if (!(depth >= MIN_DEPTH)) return; // за спиной, вплотную или NaN
    // Боковое смещение в системе камеры.
    const sx = sprite.x - camera.x;
    const sy = sprite.y - camera.y;
    const lateral = (camera.dirY * sx - camera.dirX * sy) * invDet;

    const buf = frame.pixels;
    const width = frame.width;
    const height = frame.height;
    const texture = this.textures[sprite.texture] ?? this.missing;
    const texW = texture.width;
    const texH = texture.height;
    const texels = texture.pixels;

    // Смена масштаба — переход на focal в SUMWOLF-27 (ADR-0005 п. 4): hpx, wpx и
    // сдвиг vMove считаются от focal (246 px), а не от высоты кадра.
    const hpx = (height * sprite.height) / depth;
    const wpx = (height * this.aspectX * sprite.width) / depth;
    // Центр по горизонтали: lateral / depth = cameraX столбца.
    const left = ((lateral / depth + 1) * width) / 2 - 0.5 - wpx / 2;
    // Уровень глаз — середина ВИДА; масштаб — от высоты КАДРА (ADR-0005).
    const top = this.horizon + (sprite.vMove * height) / depth - hpx / 2;

    // Обрезка краями вида — наравне с краями кадра.
    const x0 = Math.max(this.viewport.x, Math.ceil(left));
    const x1 = Math.min(this.viewport.x + this.viewport.width, Math.ceil(left + wpx));
    const y0 = Math.max(this.viewport.y, Math.ceil(top));
    const y1 = Math.min(this.viewport.y + this.viewport.height, Math.ceil(top + hpx));
    if (x0 >= x1 || y0 >= y1) return;

    const stepX = texW / wpx;
    const stepY = texH / hpx;
    const factor = shading.factor(depth);

    for (let x = x0; x < x1; x++) {
      if (depth >= (zBuffer[x] ?? 0)) continue; // столбец закрыт стеной ближе
      const texX = Math.min(texW - 1, ((x + 0.5 - left) * stepX) | 0);
      let texY = (y0 + 0.5 - top) * stepY;
      let offset = y0 * width + x;
      for (let y = y0; y < y1; y++) {
        const texel: Pixel = texels[Math.min(texH - 1, texY | 0) * texW + texX] ?? 0;
        if (texel !== 0) buf[offset] = shadePixel(texel, factor);
        texY += stepY;
        offset += width;
      }
    }
  }
}
