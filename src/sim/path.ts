/**
 * Поля пути врагов (SUMWOLF-10): «из какой клетки куда шагнуть к цели».
 *
 * Враг не видит оперативника за стеной, но обязан дойти до последней известной
 * позиции — через коридоры и мимо простенков, а не упираться в стену. Для этого
 * от клетки цели по карте делается обход в ширину (BFS): каждой достижимой
 * клетке ставится направление шага к соседней клетке, которая ближе к цели.
 * Одно поле служит всем врагам с той же целью — считается один раз на смену
 * клетки цели, а не на каждого врага и не на каждый тик.
 *
 * НЕПРОХОДИМО для пути: стена и закрытая дверь (world.ts, CellBlocks). Другие
 * тела поле не учитывает: их обходят скольжением (collision.ts, slide).
 *
 * Детерминизм (ADR-0002): обход — целочисленные массивы, порядок соседей
 * фиксирован (+x, +y, −x, −y), никакой случайности и floated-ключей.
 */
import type { MapSnapshot } from './types';
import { isBlockedCell, type CellBlocks } from './world';

/**
 * Направление шага — целое 0..3: 0 — +x (восток), 1 — +y (юг), 2 — −x, 3 — −y.
 * Именных констант направлений нет: потребитель не сравнивает их, а сразу
 * берёт смещение (stepDx/stepDy). STEP_NONE — пути нет.
 */
export const STEP_NONE = -1;

const STEP_DX: readonly number[] = [1, 0, -1, 0];
const STEP_DY: readonly number[] = [0, 1, 0, -1];

/** Смещение клетки за шаг по направлению 0..3: по x и по y (без аллокаций — горячий путь ИИ). */
export function stepDx(dir: number): number {
  return STEP_DX[dir] ?? 0;
}

export function stepDy(dir: number): number {
  return STEP_DY[dir] ?? 0;
}

/** Сколько разных целей держать в кэше: игрок, пара последних известных позиций. */
const CACHE_LIMIT = 8;

/** Закрытые двери с версией проходимости (doors.ts): поле живёт, пока версия та же. */
export interface VersionedBlocks extends CellBlocks {
  readonly version: number;
}

export class PathFields {
  private readonly width: number;
  private readonly height: number;
  /** Очередь обхода и метки — переиспользуются, без аллокаций на расчёт. */
  private readonly queue: Int32Array;
  private readonly seen: Uint8Array;
  /** Кэш: клетка цели → поле и версия дверей, на которой оно посчитано. */
  private readonly cache = new Map<number, { version: number; field: Int8Array }>();

  constructor(
    private readonly map: MapSnapshot,
    private readonly doors: VersionedBlocks,
  ) {
    this.width = map.width;
    this.height = map.height;
    this.queue = new Int32Array(map.width * map.height);
    this.seen = new Uint8Array(map.width * map.height);
  }

  /**
   * Направление шага из клетки (cx, cy) к цели в клетке (tx, ty): 0..3,
   * STEP_NONE — пути нет или клетка и есть цель. Клетки вне карты — пути нет.
   */
  nextStep(cx: number, cy: number, tx: number, ty: number): number {
    if (
      cx < 0 || cy < 0 || tx < 0 || ty < 0 ||
      cx >= this.width || cy >= this.height || tx >= this.width || ty >= this.height
    ) {
      return STEP_NONE;
    }
    return this.field(tx, ty)[cy * this.width + cx] ?? STEP_NONE;
  }

  /** Поле пути к клетке цели: из кэша, пока версия дверей та же. */
  private field(tx: number, ty: number): Int8Array {
    const key = ty * this.width + tx;
    const version = this.doors.version;
    const hit = this.cache.get(key);
    if (hit !== undefined && hit.version === version) return hit.field;
    const field = this.build(tx, ty);
    if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
    this.cache.set(key, { version, field });
    return field;
  }

  /** Обход в ширину от клетки цели: направление шага — назад к цели. */
  private build(tx: number, ty: number): Int8Array {
    const width = this.width;
    const field = new Int8Array(width * this.height).fill(STEP_NONE);
    this.seen.fill(0);
    const queue = this.queue;
    const target = ty * width + tx;
    // Цель в стене: встать на неё нельзя, путь ведёт в ближайшую достижимую
    // соседнюю клетку — обход начинается с её соседей.
    let head = 0;
    let tail = 0;
    if (!isBlockedCell(this.map, tx, ty, this.doors)) {
      this.seen[target] = 1;
      queue[tail++] = target;
    } else {
      for (let dir = 0; dir < 4; dir++) {
        const nx = tx + (STEP_DX[dir] ?? 0);
        const ny = ty + (STEP_DY[dir] ?? 0);
        if (nx < 0 || ny < 0 || nx >= width || ny >= this.height) continue;
        const cell = ny * width + nx;
        if (this.seen[cell] === 1 || isBlockedCell(this.map, nx, ny, this.doors)) continue;
        this.seen[cell] = 1;
        // Сосед стены-цели — сам цель: из него шага нет.
        field[cell] = STEP_NONE;
        queue[tail++] = cell;
      }
    }
    while (head < tail) {
      const cell = queue[head++];
      if (cell === undefined) break;
      const cx = cell % width;
      const cy = (cell - cx) / width;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + (STEP_DX[dir] ?? 0);
        const ny = cy + (STEP_DY[dir] ?? 0);
        if (nx < 0 || ny < 0 || nx >= width || ny >= this.height) continue;
        const next = ny * width + nx;
        if (this.seen[next] === 1 || isBlockedCell(this.map, nx, ny, this.doors)) continue;
        this.seen[next] = 1;
        // Шаг из next назад к cell: противоположный к направлению обхода.
        field[next] = (dir + 2) % 4;
        queue[tail++] = next;
      }
    }
    return field;
  }
}
