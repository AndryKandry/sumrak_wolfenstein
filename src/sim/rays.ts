/**
 * Лучи в сетке карты: взгляд врага, психический удар Кукловода, попадания
 * дальних атак (SUMWOLF-10). Геометрия — та же, что у движка (DDA по клеткам,
 * ADR-0001), но своя: sim не импортирует рендер (ADR-0002), а движок читает
 * открытость двери с точностью до полотна — для решений ИИ хватает правила
 * «ячейка закрытой двери непрозрачна». Попадание без укрытия (стены не важны)
 * считает чистая геометрия круга и луча — circleAlongRay.
 *
 * НЕПРОЗРАЧНО и НЕПРОХОДИМО для луча одно и то же: стена или закрытая дверь
 * (world.ts, CellBlocks). Другие тела луч не останавливают: кто стоит на линии,
 * решает вызывающий код (для взгляда врага союзники прозрачны, для попаданий
 * цель выбирается из списка).
 *
 * Первое препятствие луча — клетка (rayHitCell): тому, кому препятствия нужно
 * различать. Для врага стена, закрытая дверь и Силовое поле Инженера обрывают
 * луч одинаково (CellBlocks — SimState.blockers, fields.ts), но поле ещё и
 * поглощает атаку (ai.ts). rayDistance — только дистанция до препятствия.
 *
 * Детерминизм (ADR-0002): только арифметика IEEE-754 и Math.floor; никакой
 * случайности. Луч по диагонали точно через угол решётки (sideX === sideY)
 * читается строго: если хотя бы одна из двух боковых клеток закрыта, луч
 * считается упавшим — «видно сквозь щель в углу» не бывает.
 */
import type { MapSnapshot } from './types';
import { isBlockedCell, type CellBlocks } from './world';

/** Лимит шагов DDA: карта замкнута стенами, луч дальше не уходит. */
const MAX_DDA_STEPS = 512;

/** Допуск сравнения дистанций до границ клеток: угол решётки. */
const CORNER_EPS = 1e-9;

/**
 * Дистанция вдоль оси до первой границы клетки по эту сторону от точки p.
 * Луч, параллельный оси (inv = Infinity), границу не пересекает никогда — и в
 * том числе когда точка лежит ровно на границе: там 0 × Infinity дал бы NaN.
 */
function initSide(p: number, cell: number, inv: number, negative: boolean): number {
  const d = negative ? p - cell : cell + 1 - p;
  if (d === 0) return inv === Infinity ? Infinity : 0;
  return d * inv;
}

/**
 * Прозрачен ли отрезок (x0, y0) → (x1, y1): нигде не пересекает непрозрачную
 * клетку. Стартовая клетка не проверяется — луч начинается внутри неё.
 */
export function lineClear(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(len)) return false;
  if (len === 0) return true;
  // Дистанции — в КЛЕТКАХ: шаг границы = 1 / |единичная проекция луча|.
  // Смещение на весь отрезок здесь единицей длины не является.
  const invX = len / Math.abs(dx);
  const invY = len / Math.abs(dy);
  let mapX = Math.floor(x0);
  let mapY = Math.floor(y0);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  let sideX = initSide(x0, mapX, invX, dx < 0);
  let sideY = initSide(y0, mapY, invY, dy < 0);
  for (let steps = 0; steps < MAX_DDA_STEPS; steps++) {
    if (steps > 0 && isBlockedCell(map, mapX, mapY, doors)) return false;
    // Ближайшая из следующих границ: дальше неё отрезок не уходит.
    const exit = sideX < sideY ? sideX : sideY;
    if (exit >= len) return true;
    if (sideX < sideY - CORNER_EPS) {
      mapX += stepX;
      sideX += invX;
    } else if (sideY < sideX - CORNER_EPS) {
      mapY += stepY;
      sideY += invY;
    } else {
      // Точно в угол: обе смежные по стороне клетки закрыты для луча — строго.
      if (isBlockedCell(map, mapX + stepX, mapY, doors)) return false;
      if (isBlockedCell(map, mapX, mapY + stepY, doors)) return false;
      mapX += stepX;
      mapY += stepY;
      sideX += invX;
      sideY += invY;
    }
  }
  return false;
}

/** Первое препятствие луча: клетка и дистанция до входа в неё. */
export interface RayHitCell {
  /** Дистанция вдоль луча до входа в клетку. */
  readonly dist: number;
  readonly cx: number;
  readonly cy: number;
}

/**
 * Первая непрозрачная клетка вдоль луча из (x, y) в направлении (dx, dy) —
 * единичный вектор; не дальше `maxDist`. null — в пределах дальности луч
 * препятствия не встретил.
 *
 * Клетка нужна тому, кто различает препятствия: для врага стена и Силовое
 * поле Инженера одинаково обрывают луч, но поле ещё и поглощает атаку
 * (ai.ts, fields.ts). Сама геометрия — та же, что у rayDistance: одна
 * последовательность шагов DDA, без второй реализации обхода.
 */
export function rayHitCell(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x: number,
  y: number,
  dx: number,
  dy: number,
  maxDist: number,
): RayHitCell | null {
  const invX = Math.abs(1 / dx);
  const invY = Math.abs(1 / dy);
  let mapX = Math.floor(x);
  let mapY = Math.floor(y);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  let sideX = initSide(x, mapX, invX, dx < 0);
  let sideY = initSide(y, mapY, invY, dy < 0);
  let enter = 0;
  for (let steps = 0; steps < MAX_DDA_STEPS; steps++) {
    if (steps > 0 && isBlockedCell(map, mapX, mapY, doors)) return { dist: enter, cx: mapX, cy: mapY };
    if (sideX < sideY - CORNER_EPS) {
      mapX += stepX;
      enter = sideX;
      sideX += invX;
    } else if (sideY < sideX - CORNER_EPS) {
      mapY += stepY;
      enter = sideY;
      sideY += invY;
    } else {
      // Угол решётки: боковая клетка закрыта — луч падает в угол. Иначе обе
      // боковые клетки прозрачны, и луч идёт в диагональную.
      if (isBlockedCell(map, mapX + stepX, mapY, doors)) return { dist: sideX, cx: mapX + stepX, cy: mapY };
      if (isBlockedCell(map, mapX, mapY + stepY, doors)) return { dist: sideY, cx: mapX, cy: mapY + stepY };
      mapX += stepX;
      mapY += stepY;
      enter = sideX;
      sideX += invX;
      sideY += invY;
    }
    if (enter >= maxDist) return null;
  }
  return null;
}

/**
 * Дистанция до входа в первую непрозрачную клетку вдоль луча из (x, y) в
 * направлении (dx, dy) — единичный вектор; не дальше `maxDist`. Нет препятствия
 * — maxDist.
 */
export function rayDistance(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x: number,
  y: number,
  dx: number,
  dy: number,
  maxDist: number,
): number {
  return rayHitCell(map, doors, x, y, dx, dy, maxDist)?.dist ?? maxDist;
}

/**
 * Геометрия попадания по лучу (спека §3.3, п. 2) — БЕЗ стен и дверей: снаряд
 * задевает круг цели, если перпендикуляр от её центра до луча не больше
 * радиуса, цель — не за спиной и в пределах дальности. Возвращает дистанцию до
 * центра цели по лучу или -1, если луч круг не задевает.
 *
 * Для атаки, которой укрытие не помеха (психический удар Кукловода без
 * зрительного контакта — ai.ts, PUPPETEER.psychicNeedsLineOfSight). Луч,
 * обрываемый стеной, — rayHitsCircle.
 *
 * Направление луча — единичный вектор (разброс уже применён вызывающим кодом).
 */
export function circleAlongRay(
  x: number,
  y: number,
  dx: number,
  dy: number,
  range: number,
  tx: number,
  ty: number,
  hitRadius: number,
): number {
  const vx = tx - x;
  const vy = ty - y;
  const along = vx * dx + vy * dy;
  if (along <= 0 || along > range) return -1;
  const perp2 = vx * vx + vy * vy - along * along;
  return perp2 > hitRadius * hitRadius ? -1 : along;
}

/**
 * Попадёт ли круг цели по лучу (спека §3.3, п. 2): снаряд поражает цель, если
 * перпендикуляр от центра цели до луча не больше её радиуса, а цель — до
 * первой стены и в пределах дальности. Возвращает дистанцию до центра цели по
 * лучу или -1, если попадания нет.
 *
 * Направление луча — единичный вектор (разброс уже применён вызывающим кодом).
 */
export function rayHitsCircle(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x: number,
  y: number,
  dx: number,
  dy: number,
  range: number,
  tx: number,
  ty: number,
  hitRadius: number,
): number {
  const along = circleAlongRay(x, y, dx, dy, range, tx, ty, hitRadius);
  if (along < 0) return -1;
  const wall = rayDistance(map, doors, x, y, dx, dy, range);
  // Ближняя точка круга цели должна быть ближе стены.
  const vx = tx - x;
  const vy = ty - y;
  const reach = Math.sqrt(hitRadius * hitRadius - (vx * vx + vy * vy - along * along));
  return along - reach <= wall ? along : -1;
}
