/**
 * Проверка прямоугольников кадра в опциях эффектов (Viewport, frame.ts).
 *
 * Ошибка в опции не подменяется — исключение при создании, как у вьюпорта
 * рейкастера (ADR-0005 п. 1): целые px, размер не меньше 1, целиком внутри
 * кадра. Эффект, собранный под чужую геометрию, писал бы мимо кадра.
 */
import type { Viewport } from './frame';

/**
 * Размер кадра — целые px, не меньше 1. `what` — имя эффекта для сообщения.
 */
export function checkFrameSize(width: number, height: number, what: string): void {
  if (!(Number.isInteger(width) && width >= 1 && Number.isInteger(height) && height >= 1)) {
    throw new Error(`${what}: кадр — целое число пикселей, получено ${width}×${height}`);
  }
}

/**
 * Прямоугольник целиком внутри кадра width×height. `what` — начало сообщения:
 * имя эффекта и назначение прямоугольника («вьюпорт», «неприкосновенный
 * прямоугольник»).
 */
export function checkRect(rect: Viewport, width: number, height: number, what: string): void {
  const { x, y, width: w, height: h } = rect;
  const valid =
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    Number.isInteger(w) &&
    Number.isInteger(h) &&
    w >= 1 &&
    h >= 1 &&
    x >= 0 &&
    y >= 0 &&
    x + w <= width &&
    y + h <= height;
  if (!valid) {
    throw new Error(`${what} ${w}×${h} в (${x}, ${y}) не лежит внутри кадра ${width}×${height}`);
  }
}
