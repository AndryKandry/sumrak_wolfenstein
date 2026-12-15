/**
 * Непрерывная высота пола в точке — целыми вопросами миру и записью (SUMWOLF-373,
 * SUMWOLF-383; ADR-0011 §В.2, §В.5).
 *
 * ПОЧЕМУ. Прежний вопрос EngineWorld.floorHeightAt(x, y) нёс два double
 * аргументами и один возвращал: на рамповой карте столбцы спрашивали его на
 * каждой клетке, а фон и стены — на каждом кадре, и double через границу
 * неинлайненного вызова V8 боксит в HeapNumber (правило SUMWOLF-28) — ~100 КБ
 * мусора на кадр на Кракове. Метод СНЯТ с контракта (2026-12-15, architect):
 * после миграции рендера на запись его не задаёт никто, ветки отката к нему
 * здесь больше нет.
 *
 * КАК. По контракту плоской клетке отвечает floorAt её клетки, а «рампа ли
 * клетка» говорит rampAxisAt — оба вопроса целые. Поэтому:
 *  - плоская клетка — БЕЗ записи вовсе: floorAt клетки точки (Smi-вопросы),
 *    быстрый путь SUMWOLF-373;
 *  - рамповая клетка — вопрос ЗАПИСЬЮ, контракт EngineWorld.floorHeightAtPoint
 *    (SUMWOLF-383): точка — поля x/y записи, ответ — её поле height; через
 *    границу идут только объекты;
 *  - мира без записи (GridMap, плоская фикстура) — floorAt клетки точки:
 *    непрерывной высоты в плоском мире нет.
 *
 * Запись точки — своя у каждого спрашивающего (столбцы, фон, глаз Ведущего),
 * с рождения double-поля: спрашивающий пишет точку ДО вопроса и читает height
 * ПОСЛЕ. Эта функция возвращает void и берёт только объекты: сами числа через
 * границу вызова не идут ни туда, ни обратно.
 */
import type { EngineWorld, FloorPoint } from './world';

export type { FloorPoint };

/** Своя запись точки для рендера: поля с первого дня double (NaN), без смены представления. */
export function createFloorPoint(): FloorPoint {
  return { x: Number.NaN, y: Number.NaN, height: Number.NaN };
}

/**
 * Спросить непрерывную высоту пола в точке point — ответ в point.height,
 * Единицы высоты. Плоская клетка — floorAt без записи; рамповая — контрактный
 * вопрос записью; мира без записи — floorAt клетки точки (плоский мир).
 */
export function askFloorHeight(world: EngineWorld, point: FloorPoint): void {
  const cx = Math.floor(point.x);
  const cy = Math.floor(point.y);
  // rampAxisAt: 0 — клетка не рамповая. Метода нет — быстрый путь не срабатывает,
  // вопрос уходит миру целиком (обе функции необязательные, контракт аддитивный).
  const axisAt = world.rampAxisAt;
  if (axisAt !== undefined && axisAt.call(world, cx, cy) === 0) {
    point.height = world.floorAt(cx, cy);
    return;
  }
  const askPoint = world.floorHeightAtPoint;
  if (askPoint !== undefined) {
    askPoint.call(world, point);
    return;
  }
  point.height = world.floorAt(cx, cy);
}
