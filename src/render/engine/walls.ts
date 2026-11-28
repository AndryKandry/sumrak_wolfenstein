/**
 * Стены и двери: по одному DDA-лучу на столбец 3D-вида, текстурная колонка
 * 64×64 в буфер кадра, затемнение по дистанции (к чёрному) и «затемнение
 * коробки» — грани N/S темнее граней E/W.
 *
 * Светящийся тексел (fullbright, DESIGN.md §2.7, ADR-0004 п. 10) рисуется
 * своим токеном — без дистанционного затемнения и без боковой тени. Флаг
 * приходит маской в данных текстуры; «маски нет» проверяется один раз на
 * текстуру, а не на каждом текселе: для текстур без светящихся текселов
 * цикл прежний.
 *
 * Побочный продукт — z-буфер: перпендикулярная дистанция до стены в каждом
 * столбце кадра. По нему спрайты обрезаются о стены.
 *
 * Вид — прямоугольник кадра (ADR-0005): лучи и колонки — только в его
 * столбцах и строках, тексель считается от необрезанного верха колонки.
 * Горизонт — середина вида, высота стены — от фокуса проекции (тот же фокус,
 * что размечает лучи столбцов): клетка на экране квадратная. Столбцы вне вида
 * лучей не получают: в z-буфере там +Infinity, как у луча без попадания.
 *
 * ПУЛЬСАЦИЯ ОБРАСТАНИЯ (SUMWOLF-116, wall-pulse.ts): материал клетки может
 * показывать не свою текстуру, а один из заранее собранных кадров — покой,
 * рост, спад, — по клетке и тику кадра. Время приходит с кадром (tick): не
 * задано — стены статичны, как прежде. В горячем цикле это один вопрос к
 * WallPulse.frame на столбец; материал вне пульсации рисуется своей текстурой.
 *
 * Без аллокаций в цикле (SUMWOLF-28). Правило: через границу вызова не проходит
 * ни одно число вне Smi — V8 боксит такое в HeapNumber, если вызов не инлайнен
 * (Maglev не инлайнит большие функции; Uint32 пикселя и double этому правилу
 * не удовлетворяют). Поэтому начало и направление луча лежат в записи Ray
 * (traceRay), дистанция уходит в затемнение записью попадания (wallFactorAt),
 * а тексел затемняется как int32 (shadeInt32) и так же пишется в буфер:
 * непрозрачный пиксель в int32 — отрицательное число, это Smi. Чтение тексела
 * не выходит за пределы текстуры: чтение «вне границ» помечает узел нагрузки
 * в V8, и после него каждый тексел боксится (см. texY в цикле).
 */
import { createRay, createRayHit, traceRay, type Ray, type RayHit } from './raycast';
import { shadeInt32 } from './pixel';
import { TEX_SIZE, type Texture } from './texture';
import type { FrameBuffer, Viewport } from './frame';
import type { Camera } from './camera';
import type { DistanceShading } from './shading';
import { NO_FRAME_TICK, type WallPulse } from './wall-pulse';
import { WALL_HEIGHT, type EngineWorld } from './world';

/** Нижний предел дистанции в проекции: камера ровно на границе ячеек даёт dist = 0. */
const MIN_WALL_DIST = 1e-6;

/**
 * Текстура стены в горячем цикле: пиксели и маска светящихся текселов
 * (тот же индекс, что у пикселей). bright === null — маски нет: у текстуры нет
 * светящихся текселов, и проверка флага в цикле не нужна.
 */
interface WallTexture {
  readonly pixels: Uint32Array;
  readonly bright: Uint8Array | null;
}

/** Подготовить текстуру к циклу: «маска есть» решается здесь, один раз на текстуру. */
function prepareWallTexture(texture: Texture): WallTexture {
  return { pixels: texture.pixels, bright: texture.fullbright ?? null };
}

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
  /** Луч столбца — переиспользуемая запись: начало и направление, без аллокаций в цикле. */
  private readonly ray: Ray = createRay();
  /** Переиспользуемая запись попадания — без аллокаций в цикле. */
  private readonly hit: RayHit = createRayHit();
  /** Текстуры по id: пиксели и маска светящихся текселов. */
  private textures: WallTexture[] = [];
  /** Заглушка-ошибка — тоже текстура: без маски, если сборщик её не задал. */
  private readonly missing: WallTexture;
  /** Пульсация обрастания (wall-pulse.ts): кадр материала по клетке и тику; null — стены статичны. */
  private pulse: WallPulse | null = null;
  /** Reduced motion (DESIGN.md §5.5): запоминается, чтобы достаться и пульсации, заданной позже. */
  private reducedMotion = false;

  constructor(width: number, focal: number, viewport: Viewport, missing: Texture) {
    this.width = width;
    this.focal = focal;
    this.viewport = viewport;
    this.horizon = viewport.y + viewport.height / 2;
    if (missing.width !== TEX_SIZE || missing.height !== TEX_SIZE) {
      throw new Error(`Заглушка-ошибка должна быть ${TEX_SIZE}×${TEX_SIZE}`);
    }
    this.missing = prepareWallTexture(missing);
    this.depth = new Float32Array(width);
    // Столбцы вне вида лучей не получают: «стены нет», как у луча без попадания.
    this.depth.fill(Number.POSITIVE_INFINITY);
    this.cameraX = new Float64Array(width);
    // Центр пикселя: столбцы симметричны относительно направления взгляда.
    for (let col = 0; col < width; col++) this.cameraX[col] = (2 * (col + 0.5)) / width - 1;
  }

  /** Текстуры стен и дверей по id; вместо отсутствующей — заглушка. */
  setTextures(textures: readonly Texture[]): void {
    const list: WallTexture[] = [];
    for (const texture of textures) {
      if (!texture) {
        list.push(this.missing);
        continue;
      }
      if (texture.width !== TEX_SIZE || texture.height !== TEX_SIZE) {
        throw new Error(`Текстура стены должна быть ${TEX_SIZE}×${TEX_SIZE}`);
      }
      list.push(prepareWallTexture(texture));
    }
    this.textures = list;
  }

  /**
   * Пульсация обрастания стен (wall-pulse.ts): кадры материалов по клетке и
   * тику кадра. Не задана — стены статичны. Кадры собираются из таблицы
   * текстур тем, кто её передал (WallPulse.bake).
   */
  setPulse(pulse: WallPulse | undefined): void {
    this.pulse = pulse ?? null;
    this.pulse?.setReducedMotion(this.reducedMotion);
  }

  /**
   * Reduced motion (DESIGN.md §5.5) для того, что рисуют стены: пульсация
   * обрастания останавливается — каждая клетка показывает кадр покоя.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.pulse?.setReducedMotion(reduced);
  }

  /** z-буфер последнего кадра: дистанция до стены по столбцам. */
  get zBuffer(): Float32Array {
    return this.depth;
  }

  /**
   * @param tick номер тика снапшота — время показа пульсации обрастания; не
   *        задан (NO_FRAME_TICK) — стены статичны: кадр покоя, как без пульсации
   */
  draw(frame: FrameBuffer, world: EngineWorld, camera: Camera, shading: DistanceShading, tick: number = NO_FRAME_TICK): void {
    const buf = frame.pixels;
    // Времени нет — стены статичны: вопрос о кадре не задаётся даже для пульсирующих материалов.
    const pulse = tick >= 0 ? this.pulse : null;
    const width = this.width;
    const depth = this.depth;
    const cameraX = this.cameraX;
    const hit = this.hit;
    const ray = this.ray;
    ray.x = camera.x;
    ray.y = camera.y;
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
      // Луч столбца — в записи: dir + plane · cameraX.
      ray.dx = dirX + planeX * cx;
      ray.dy = dirY + planeY * cx;
      if (!traceRay(world, ray, hit)) {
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

      // Текстура по id; негодный id (нецелое, строка) и отсутствующий слот —
      // заглушка-ошибка: ячейка остаётся стеной, но рисуется «сбоем», не игрой.
      const id = hit.texture;
      const tex = Number.isInteger(id) ? (this.textures[id] ?? this.missing) : this.missing;
      // Кадр материала — по клетке и тику (пульсация обрастания); материал вне
      // пульсации и дверь остаются при своей текстуре.
      const pulseFrame = pulse !== null ? pulse.frame(id, hit.cellX, hit.cellY, tick) : undefined;
      const texels = pulseFrame !== undefined ? pulseFrame.pixels : tex.pixels;
      const brightMask = pulseFrame !== undefined ? (pulseFrame.fullbright ?? null) : tex.bright;
      // Тексель вдоль грани — в пределах текстуры с обеих сторон: along ∈ [0, 1],
      // но чтение вне массива недопустимо ни при каких данных (см. texY ниже).
      const texX = Math.min(lastTexel, Math.max(0, (hit.along * TEX_SIZE) | 0));
      // Затемнение колонки: дистанция и боковая тень (грань N/S темнее).
      const factor = shading.wallFactorAt(hit, hit.side);
      // Шаг по текстуре на пиксель экрана.
      const step = TEX_SIZE / lineHeight;
      if (brightMask === null) {
        // Текстура без светящихся текселов: прежний цикл — выборка и затемнение,
        // без проверки флага (ADR-0004 п. 10: «маски нет» решено на текстуру).
        let texPos = (y0 - top) * step;
        let offset = y0 * width + col;
        for (let y = y0; y < y1; y++) {
          // Нижний предел текселя — не только верхний: первая строка колонки лежит
          // выше верха стены на дробную часть (y0 = floor(top)), и при шаге > 1
          // тексела на пиксель (стена дальше 3,85 клетки) накопление уходит ниже −1.
          // Без ограничителя texY < 0: чтение вне текстуры — чёрная строка по верхнему
          // краю дальних стен и «вне границ» в обратной связи IC, из-за чего V8 боксит
          // каждый следующий тексел (SUMWOLF-28).
          const texY = Math.min(lastTexel, Math.max(0, texPos | 0));
          // Тексел — как int32 (| 0): так он остаётся Smi и на границе вызова
          // не боксится; затемнённый int32 пишется в Uint32 теми же битами.
          buf[offset] = shadeInt32((texels[texY * TEX_SIZE + texX] ?? 0) | 0, factor);
          texPos += step;
          offset += width;
        }
      } else {
        // Текстура с маской: помеченный тексел — своим токеном, без фактора затемнения.
        const bright = brightMask;
        let texPos = (y0 - top) * step;
        let offset = y0 * width + col;
        for (let y = y0; y < y1; y++) {
          // Нижний предел текселя — не только верхний: первая строка колонки лежит
          // выше верха стены на дробную часть (y0 = floor(top)), и при шаге > 1
          // тексела на пиксель (стена дальше 3,85 клетки) накопление уходит ниже −1.
          // Без ограничителя texY < 0: чтение вне текстуры — чёрная строка по верхнему
          // краю дальних стен и «вне границ» в обратной связи IC, из-за чего V8 боксит
          // каждый следующий тексел (SUMWOLF-28).
          const texY = Math.min(lastTexel, Math.max(0, texPos | 0));
          const index = texY * TEX_SIZE + texX;
          const texel = (texels[index] ?? 0) | 0;
          // Прозрачный тексель (пиксель 0) флага не получает: рисуется как прежде —
          // затемнённым чёрным, а не «дырой» в кадре.
          buf[offset] = texel !== 0 && bright[index] !== 0 ? texel : shadeInt32(texel, factor);
          texPos += step;
          offset += width;
        }
      }
    }
  }
}
