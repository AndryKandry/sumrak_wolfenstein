/**
 * Стены и двери: по одному DDA-лучу на столбец кадра, текстурная колонка
 * 64×64 в буфер кадра, затемнение по дистанции (к чёрному) и «затемнение
 * коробки» — грани N/S темнее граней E/W.
 *
 * Побочный продукт — z-буфер: перпендикулярная дистанция до стены в каждом
 * столбце. По нему спрайты обрезаются о стены.
 */
import { castRay, createRayHit, type RayHit } from './raycast';
import { shadePixel } from './pixel';
import { TEX_SIZE, type Texture } from './texture';
import type { FrameBuffer } from './frame';
import type { Camera } from './camera';
import type { DistanceShading } from './shading';
import { WALL_HEIGHT, type EngineWorld } from './world';

/** Нижний предел дистанции в проекции: камера ровно на границе ячеек даёт dist = 0. */
const MIN_WALL_DIST = 1e-6;

export class WallRenderer {
  private readonly width: number;
  private readonly height: number;
  /** Перпендикулярная дистанция до стены по столбцам. */
  private readonly depth: Float32Array;
  /** cameraX столбца: -1 — левый край, +1 — правый. Считается один раз. */
  private readonly cameraX: Float64Array;
  /** Переиспользуемая запись попадания — без аллокаций в цикле. */
  private readonly hit: RayHit = createRayHit();
  /** Пиксели текстур по id. */
  private textures: Uint32Array[] = [];
  private readonly missing: Texture;

  constructor(width: number, height: number, missing: Texture) {
    this.width = width;
    this.height = height;
    this.missing = missing;
    this.depth = new Float32Array(width);
    this.cameraX = new Float64Array(width);
    // Центр пикселя: столбцы симметричны относительно направления взгляда.
    for (let col = 0; col < width; col++) this.cameraX[col] = (2 * (col + 0.5)) / width - 1;
  }

  /** Текстуры стен и дверей по id; вместо отсутствующей — заглушка. */
  setTextures(textures: readonly Texture[]): void {
    const list: Uint32Array[] = [];
    for (const texture of textures) {
      if (!texture) {
        list.push(this.missing.pixels);
        continue;
      }
      if (texture.width !== TEX_SIZE || texture.height !== TEX_SIZE) {
        throw new Error(`Текстура стены должна быть ${TEX_SIZE}×${TEX_SIZE}`);
      }
      list.push(texture.pixels);
    }
    this.textures = list;
  }

  /** z-буфер последнего кадра: дистанция до стены по столбцам. */
  get zBuffer(): Float32Array {
    return this.depth;
  }

  draw(frame: FrameBuffer, world: EngineWorld, camera: Camera, shading: DistanceShading): void {
    const buf = frame.pixels;
    const width = this.width;
    const height = this.height;
    const depth = this.depth;
    const cameraX = this.cameraX;
    const hit = this.hit;
    const px = camera.x;
    const py = camera.y;
    const dirX = camera.dirX;
    const dirY = camera.dirY;
    const planeX = camera.planeX;
    const planeY = camera.planeY;
    const horizon = height / 2; // глаз на середине высоты стены
    const wallPx = height * WALL_HEIGHT; // высота стены в пикселях с дистанции 1
    const lastTexel = TEX_SIZE - 1;

    for (let col = 0; col < width; col++) {
      const cx = cameraX[col] ?? 0;
      if (!castRay(world, px, py, dirX + planeX * cx, dirY + planeY * cx, hit)) {
        depth[col] = Number.POSITIVE_INFINITY; // стена не найдена — фон остаётся
        continue;
      }
      const dist = hit.dist;
      depth[col] = dist;

      // Проекция: стена высотой 1 с дистанции d занимает H / d пикселей.
      // dist = 0 возможен, когда камера стоит ровно на границе ячеек: без
      // ограничителя высота колонки — Infinity, конец — NaN, столбец остаётся
      // фоном. В z-буфер идёт исходная дистанция.
      const lineHeight = wallPx / Math.max(dist, MIN_WALL_DIST);
      const top = horizon - lineHeight / 2;
      const y0 = Math.max(0, Math.floor(top));
      const y1 = Math.min(height, Math.ceil(top + lineHeight));

      const tex = this.textures[hit.texture] ?? this.missing.pixels;
      const texX = Math.min(lastTexel, (hit.along * TEX_SIZE) | 0);
      const factor = shading.wallFactor(dist, hit.side);
      // Шаг по текстуре на пиксель экрана.
      const step = TEX_SIZE / lineHeight;
      let texPos = (y0 - top) * step;
      let offset = y0 * width + col;
      for (let y = y0; y < y1; y++) {
        const texY = Math.min(lastTexel, texPos | 0);
        buf[offset] = shadePixel(tex[texY * TEX_SIZE + texX] ?? 0, factor);
        texPos += step;
        offset += width;
      }
    }
  }
}
