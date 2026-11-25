/**
 * Стены и двери: по одному DDA-лучу на столбец 3D-вида, текстурная колонка
 * 64×64 в буфер кадра, затемнение по дистанции (к чёрному) и «затемнение
 * коробки» — грани N/S темнее граней E/W.
 *
 * Побочный продукт — z-буфер: перпендикулярная дистанция до стены в каждом
 * столбце кадра. По нему спрайты обрезаются о стены.
 *
 * Вид — прямоугольник кадра (ADR-0005): лучи и колонки — только в его
 * столбцах и строках, тексель считается от необрезанного верха колонки.
 * Горизонт — середина вида, высота стены — от фокуса проекции (тот же фокус,
 * что размечает лучи столбцов): клетка на экране квадратная. Столбцы вне вида
 * лучей не получают: в z-буфере там +Infinity, как у луча без попадания.
 */
import { castRay, createRayHit, type RayHit } from './raycast';
import { shadePixel } from './pixel';
import { TEX_SIZE, type Texture } from './texture';
import type { FrameBuffer, Viewport } from './frame';
import type { Camera } from './camera';
import type { DistanceShading } from './shading';
import { WALL_HEIGHT, type EngineWorld } from './world';

/** Нижний предел дистанции в проекции: камера ровно на границе ячеек даёт dist = 0. */
const MIN_WALL_DIST = 1e-6;

export class WallRenderer {
  private readonly width: number;
  /** Фокус проекции, px на клетку (DESIGN.md §11.5): высота стены с дистанции d — focal / d. */
  private readonly focal: number;
  /** Прямоугольник кадра, в котором рисуются стены (ADR-0005). */
  private readonly viewport: Viewport;
  /** Строка уровня глаз, px кадра: середина вида (ADR-0005). */
  private readonly horizon: number;
  /** Перпендикулярная дистанция до стены по столбцам. */
  private readonly depth: Float32Array;
  /** cameraX столбца: -1 — левый край, +1 — правый. Считается один раз. */
  private readonly cameraX: Float64Array;
  /** Переиспользуемая запись попадания — без аллокаций в цикле. */
  private readonly hit: RayHit = createRayHit();
  /** Пиксели текстур по id. */
  private textures: Uint32Array[] = [];
  private readonly missing: Texture;

  constructor(width: number, focal: number, viewport: Viewport, missing: Texture) {
    this.width = width;
    this.focal = focal;
    this.viewport = viewport;
    this.horizon = viewport.y + viewport.height / 2;
    this.missing = missing;
    this.depth = new Float32Array(width);
    // Столбцы вне вида лучей не получают: «стены нет», как у луча без попадания.
    this.depth.fill(Number.POSITIVE_INFINITY);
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
    const depth = this.depth;
    const cameraX = this.cameraX;
    const hit = this.hit;
    const px = camera.x;
    const py = camera.y;
    const dirX = camera.dirX;
    const dirY = camera.dirY;
    const planeX = camera.planeX;
    const planeY = camera.planeY;
    // Глаз — на середине высоты стены: горизонт в середине ВИДА, а не кадра.
    const horizon = this.horizon;
    // Высота стены с дистанции 1 — focal px: тот же масштаб, что по горизонтали
    // (изотропия, ADR-0005 п. 4). Высота кадра и вьюпорт в масштабе не участвуют:
    // вид — окно в проекции, не вторая камера.
    const wallPx = this.focal * WALL_HEIGHT;
    const lastTexel = TEX_SIZE - 1;
    // Границы вида в кадре: столбцы и строки ограничены ими, как прежде краями
    // кадра 0 и width / height (ADR-0005).
    const colStart = this.viewport.x;
    const colEnd = colStart + this.viewport.width;
    const rowStart = this.viewport.y;
    const rowEnd = rowStart + this.viewport.height;

    for (let col = colStart; col < colEnd; col++) {
      const cx = cameraX[col] ?? 0;
      if (!castRay(world, px, py, dirX + planeX * cx, dirY + planeY * cx, hit)) {
        depth[col] = Number.POSITIVE_INFINITY; // стена не найдена — фон остаётся
        continue;
      }
      const dist = hit.dist;
      depth[col] = dist;

      // Проекция: стена высотой 1 с дистанции d занимает focal / d пикселей.
      // dist = 0 возможен, когда камера стоит ровно на границе ячеек: без
      // ограничителя высота колонки — Infinity, конец — NaN, столбец остаётся
      // фоном. В z-буфер идёт исходная дистанция.
      const lineHeight = wallPx / Math.max(dist, MIN_WALL_DIST);
      const top = horizon - lineHeight / 2;
      const y0 = Math.max(rowStart, Math.floor(top));
      const y1 = Math.min(rowEnd, Math.ceil(top + lineHeight));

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
