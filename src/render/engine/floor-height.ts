/**
 * Непрерывная высота пола в точке — целыми вопросами миру (SUMWOLF-373).
 *
 * EngineWorld.floorHeightAt принимает координаты точки (double), и на рамповой
 * карте столбцы спрашивали его на каждой клетке, а фон и стены — на каждом
 * кадре: double через границу вызова V8 боксит в HeapNumber, если вызов не
 * инлайнен (SUMWOLF-28), — ~100 КБ мусора на кадр на Кракове. По контракту
 * (ADR-0011 §В.2) плоской клетке floorHeightAt отвечает floorAt её клетки, а
 * «рампа ли клетка» говорит rampAxisAt — оба вопроса целые. Поэтому: клетка
 * точки и её ось — целыми аргументами, сам double-вопрос — только рамповым
 * клеткам (для них бокс на границе вызова остаётся; снять его можно лишь
 * контрактом — точка записью).
 *
 * Ответ — бит в бит world.floorHeightAt. Точка — записью с полями double:
 * владелец (стены, фон) держит свою запись и пишет координаты в поля перед
 * вопросом; через границу вызова идут только объекты и Smi.
 */
import type { EngineWorld } from './world';

/** Точка вопроса непрерывной высоты пола, клетки. Поля — double, их пишет владелец записи. */
export interface FloorPoint {
  x: number;
  y: number;
}

/** Своя запись точки для рендера: поля с первого дня double (NaN), без смены представления. */
export function createFloorPoint(): FloorPoint {
  return { x: Number.NaN, y: Number.NaN };
}

/**
 * Непрерывная высота пола в точке point, Единицы высоты. Метода floorHeightAt
 * у мира нет (плоский мир) — fallback вызывающего.
 */
export function floorHeightAtPoint(world: EngineWorld, point: FloorPoint, fallback: number): number {
  const heightAt = world.floorHeightAt;
  if (heightAt === undefined) return fallback;
  const cx = Math.floor(point.x);
  const cy = Math.floor(point.y);
  // rampAxisAt: 0 — клетка не рамповая. Метода нет — вопрос остаётся
  // floorHeightAt целиком (обе функции необязательны, контракт аддитивный).
  const axisAt = world.rampAxisAt;
  if (axisAt !== undefined && axisAt.call(world, cx, cy) === 0) return world.floorAt(cx, cy);
  return heightAt.call(world, point.x, point.y);
}
