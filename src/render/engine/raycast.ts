/**
 * DDA-луч по сетке карты: от камеры до первого пересечения со стеной или
 * плоскостью двери (Digital Differential Analysis).
 *
 * Результат — перпендикулярная дистанция до плоскости камеры (perpWallDist):
 * у параллельных лучей одной стены она одинакова независимо от столбца,
 * поэтому «рыбьего глаза» нет.
 *
 * Дверь — тонкая плоскость в середине ячейки (world.ts). Луч попадает в неё
 * только если пересекает внутри этой ячейки: вошёл в ячейку раньше плоскости
 * и выходит из ячейки позже плоскости. Через открытую часть двери
 * (along < openness) луч проходит дальше.
 */
import type { EngineWorld } from './world';

/** Лимит шагов DDA: карта вне стен (незамкнутая) не должна зациклить луч. */
const MAX_DDA_STEPS = 512;

export interface RayHit {
  /** Есть ли пересечение (false — луч ушёл за лимит шагов). */
  hit: boolean;
  /** Перпендикулярная дистанция до плоскости камеры, клетки. */
  dist: number;
  /** Сторона грани: 0 — грань E/W (пересечена граница по x), 1 — грань N/S (по y). */
  side: 0 | 1;
  /** Ячейка попадания. */
  cellX: number;
  cellY: number;
  /** id текстуры (стены или двери). */
  texture: number;
  /** Попадание в плоскость двери. */
  isDoor: boolean;
  /**
   * Координата вдоль грани 0..1 — уже готовая для выборки текстуры: учтены
   * сторона обзора (текстура не зеркалится относительно мира) и сдвиг двери.
   */
  along: number;
  /** Число шагов DDA — диагностика и тесты. */
  steps: number;
}

/** Свежая запись попадания; переиспользуется вызывающим кодом без аллокаций. */
export function createRayHit(): RayHit {
  return {
    hit: false,
    dist: 0,
    side: 0,
    cellX: 0,
    cellY: 0,
    texture: 0,
    isDoor: false,
    along: 0,
    steps: 0,
  };
}

/**
 * Бросить луч из (px, py) в направлении (dx, dy) (единичный или нет — не важно:
 * дистанция считается в длинах луча). Результат пишется в `out`.
 * Возвращает out.hit.
 */
export function castRay(
  world: EngineWorld,
  px: number,
  py: number,
  dx: number,
  dy: number,
  out: RayHit,
): boolean {
  let mapX = Math.floor(px);
  let mapY = Math.floor(py);

  // Дистанция вдоль луча от одной границы сетки до следующей по каждой оси.
  // 1/0 = Infinity: луч, параллельный оси, никогда не пересечёт её границы.
  const deltaX = Math.abs(1 / dx);
  const deltaY = Math.abs(1 / dy);

  let stepX: number;
  let stepY: number;
  // Дистанция вдоль луча до первой границы по каждой оси.
  let sideX: number;
  let sideY: number;
  if (dx < 0) {
    stepX = -1;
    sideX = (px - mapX) * deltaX;
  } else {
    stepX = 1;
    sideX = (mapX + 1 - px) * deltaX;
  }
  if (dy < 0) {
    stepY = -1;
    sideY = (py - mapY) * deltaY;
  } else {
    stepY = 1;
    sideY = (mapY + 1 - py) * deltaY;
  }

  for (let steps = 1; steps <= MAX_DDA_STEPS; steps++) {
    // Шаг к ближайшей границе сетки.
    let side: 0 | 1;
    if (sideX < sideY) {
      mapX += stepX;
      sideX += deltaX;
      side = 0;
    } else {
      mapY += stepY;
      sideY += deltaY;
      side = 1;
    }
    // Здесь sideX/sideY — дистанция до СЛЕДУЮЩИЙ границы; до предыдущей
    // границы (вход в ячейку) — минус один шаг.

    const texture = world.cellAt(mapX, mapY);
    if (texture > 0) {
      const dist = side === 0 ? sideX - deltaX : sideY - deltaY;
      return finish(out, true, dist, side, mapX, mapY, texture, false, wallAlong(px, py, dx, dy, dist, side), steps);
    }

    const door = world.doorAt(mapX, mapY);
    if (door !== null) {
      const alongX = door.axis === 'x';
      const tEnter = side === 0 ? sideX - deltaX : sideY - deltaY; // вход в ячейку
      const tPlane = alongX ? sideX - deltaX * 0.5 : sideY - deltaY * 0.5; // плоскость в середине
      const tExit = alongX ? sideY : sideX; // выход из ячейки через боковую грань
      if (tPlane > tEnter && tPlane < tExit) {
        const w = alongX ? py + tPlane * dy : px + tPlane * dx;
        const u = w - Math.floor(w);
        // Открытая часть двери: [0, openness) — луч проходит насквозь.
        if (u >= door.openness) {
          // Текстура приклеена к полотну двери: 0 — передний край полотна.
          const flip = alongX ? dx < 0 : dy > 0;
          const along = flip ? 1 - u : u - door.openness;
          return finish(out, true, tPlane, alongX ? 0 : 1, mapX, mapY, door.texture, true, along, steps);
        }
      }
    }
  }

  out.hit = false;
  out.steps = MAX_DDA_STEPS;
  return false;
}

/** Координата вдоль стены с учётом стороны обзора. */
function wallAlong(px: number, py: number, dx: number, dy: number, dist: number, side: 0 | 1): number {
  const w = side === 0 ? py + dist * dy : px + dist * dx;
  const u = w - Math.floor(w);
  const flip = side === 0 ? dx < 0 : dy > 0;
  return flip ? 1 - u : u;
}

function finish(
  out: RayHit,
  hit: boolean,
  dist: number,
  side: 0 | 1,
  cellX: number,
  cellY: number,
  texture: number,
  isDoor: boolean,
  along: number,
  steps: number,
): boolean {
  out.hit = hit;
  out.dist = dist;
  out.side = side;
  out.cellX = cellX;
  out.cellY = cellY;
  out.texture = texture;
  out.isDoor = isDoor;
  out.along = along;
  out.steps = steps;
  return hit;
}
