/**
 * Коллизии тел Рейда: круг против стен сетки и круг против других тел.
 *
 * Тело — круг радиуса `radius` (радиус коллизии). Оперативник и сущности ходят
 * по одной геометрии: одинаково скользят вдоль стен и не проходят друг сквозь
 * друга. Стена — непустая ячейка карты (world.ts); вне карты тоже стена, и
 * закрытая дверь — тоже (CellBlocks, SUMWOLF-10); параметр дверей
 * необязательный, чтобы юнит-проверки на фикстуре без дверей остались в силе.
 *
 * Стены — данные для движка (ADR-0004): для коллизий любая непустая ячейка
 * непроходима, материал и id текстуры sim не интересуют.
 */
import type { MapSnapshot } from './types';
import { isBlockedCell, type CellBlocks } from './world';

/**
 * Радиус коллизии тела ОПЕРАТИВНИКА, клетки; он же — формальный радиус предмета
 * (предмет не тело). Радиус врага — ENEMY_BODY_RADIUS (data/stats.ts, [К] В-16:
 * 0,3, в проём проходит один): геометрия спрашивает радиус у самого тела
 * (`Body.radius`), поэтому для врагов и оперативника она одна и та же.
 */
export const BODY_RADIUS = 0.2;

/**
 * Тело: центр и радиус. Позицию меняет только sim, через slide().
 * Радиус обязан быть меньше 1 клетки — от этого зависит перебор стен в hitsWall.
 */
export interface Body {
  x: number;
  y: number;
  readonly radius: number;
}

/** Маска осей, по которым тело сдвинулось за шаг. */
export type MoveResult = 0 | 1 | 2 | 3;
export const MOVED_NONE: MoveResult = 0;
export const MOVED_X: MoveResult = 1;
export const MOVED_Y: MoveResult = 2;
export const MOVED_XY: MoveResult = 3;

/**
 * Пересекает ли круг (x, y, r) какую-либо стену карты.
 *
 * Перебираются 3×3 клеток вокруг клетки центра — при r < 1 круг дальше не
 * достаёт. Перебор не зависит от округления: диапазон `floor(x − r)` мог
 * потерять клетку за границей, когда круг заходил за неё меньше чем на ulp.
 */
function hitsWall(map: MapSnapshot, x: number, y: number, r: number, doors: CellBlocks | null): boolean {
  // Испорченные координаты — «занято»: тело не должно пройти сквозь стену молча.
  if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
  const cx0 = Math.floor(x);
  const cy0 = Math.floor(y);
  for (let cy = cy0 - 1; cy <= cy0 + 1; cy++) {
    for (let cx = cx0 - 1; cx <= cx0 + 1; cx++) {
      if (!isBlockedCell(map, cx, cy, doors)) continue;
      // Ближайшая точка ячейки [cx, cx+1] × [cy, cy+1] к центру круга.
      const px = x < cx ? cx : x > cx + 1 ? cx + 1 : x;
      const py = y < cy ? cy : y > cy + 1 ? cy + 1 : y;
      const dx = x - px;
      const dy = y - py;
      // Строгое сравнение: касание стеной не блокирует.
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}

/**
 * Свободно ли место для тела: без стен и без пересечения с твёрдыми телами
 * (`self` — само тело, если оно уже есть в списке; null — его нет).
 *
 * `doors` — закрытые двери (world.ts, CellBlocks): пока дверь не открыта, её
 * ячейка — стена. null — дверей нет (фикстура, юнит-проверки).
 */
export function isFree(
  map: MapSnapshot,
  x: number,
  y: number,
  r: number,
  solids: readonly Body[],
  self: Body | null = null,
  doors: CellBlocks | null = null,
): boolean {
  if (hitsWall(map, x, y, r, doors)) return false;
  for (const b of solids) {
    if (b === self) continue;
    const dx = x - b.x;
    const dy = y - b.y;
    const rr = r + b.radius;
    if (dx * dx + dy * dy < rr * rr) return false;
  }
  return true;
}

/**
 * Шаг тела со скольжением: оси применяются независимо, сначала x, затем y —
 * цель, занятая по одной оси, не мешает сдвинуться по другой (скольжение
 * вдоль стены).
 *
 * Предусловие: шаг меньше радиуса тела (сейчас 0.05 против 0.2). Проверяется
 * только цель шага, поэтому больший шаг мог бы перескочить препятствие.
 *
 * Мутирует только позицию `body`. Возвращает маску осей, по которым координата
 * тела РЕАЛЬНО изменилась: MOVED_NONE — не сдвинулось (стена или тело). Ось
 * считается пройденной по факту, а не по намерению: курс ровно вдоль оси даёт
 * по другой оси шаг ~1e-18, который координату не меняет, — это не движение.
 */
export function slide(
  body: Body,
  dx: number,
  dy: number,
  map: MapSnapshot,
  solids: readonly Body[],
  doors: CellBlocks | null = null,
): MoveResult {
  // Испорченные координаты — тело не двигается (в том числе «по NaN»).
  if (!Number.isFinite(body.x) || !Number.isFinite(body.y)) return MOVED_NONE;
  const x0 = body.x;
  const y0 = body.y;
  if (dx !== 0 && isFree(map, x0 + dx, y0, body.radius, solids, body, doors)) body.x = x0 + dx;
  if (dy !== 0 && isFree(map, body.x, y0 + dy, body.radius, solids, body, doors)) body.y = y0 + dy;
  const mx = body.x !== x0;
  const my = body.y !== y0;
  if (mx) return my ? MOVED_XY : MOVED_X;
  return my ? MOVED_Y : MOVED_NONE;
}

/** Шаг выборки отрезка: четверть радиуса тела — щель уже радиуса не проскальзывает. */
const LINE_SAMPLE_STEP = BODY_RADIUS / 4;

/**
 * Проходим ли отрезок (x0, y0) → (x1, y1) для тела радиуса `r` по карте (только
 * стены и закрытые двери; другие тела не учитываются). Отрезок выборяется
 * точками с шагом BODY_RADIUS/4: по нему решается, можно ли идти напрямую или
 * нужна клетка пути. Сами тела проверяет slide().
 */
export function isWalkableLine(
  map: MapSnapshot,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  doors: CellBlocks | null = null,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(len)) return false;
  const steps = Math.max(1, Math.ceil(len / LINE_SAMPLE_STEP));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (hitsWall(map, x0 + dx * t, y0 + dy * t, r, doors)) return false;
  }
  return true;
}
