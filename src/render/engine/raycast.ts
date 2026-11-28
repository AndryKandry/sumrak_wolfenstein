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
 * и выходит из ячейки позже плоскости. Стартовая ячейка луча — не исключение:
 * оперативник может стоять в ячейке двери, пока полотно не закрылось. Через
 * открытую часть двери (u < openness) луч проходит дальше.
 *
 * Без аллокаций в цикле (SUMWOLF-28). V8 боксит число в HeapNumber, когда оно
 * пересекает границу НЕинлайненного вызова и не влезает в Smi: дробный double
 * и Uint32 старше 2^30. Инлайнинг — решение V8 (Maglev не инлайнит функции
 * больше лимита байткодов), поэтому горячий путь от него не зависит: начало и
 * направление луча лежат в записи Ray, обход — одна функция без вспомогательных
 * вызовов с числовыми аргументами. Спрос с мира — только cellAt(x, y) и
 * doorAt(x, y) с целыми аргументами (зону клетки спрашивает не луч, а пол и
 * потолок — planes.ts: EngineWorld.zoneAt). Вторая ловушка Maglev — двойная перемычка
 * цикла (tExit): см. у двери, «выход из ячейки».
 */
import type { EngineWorld } from './world';

/** Лимит шагов DDA: карта вне стен (незамкнутая) не должна зациклить луч. */
const MAX_DDA_STEPS = 512;

/** Луч: начало (x, y) и направление (dx, dy), единичный или нет. Переиспользуемая запись. */
export interface Ray {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Свежий луч; переиспользуется рендером без аллокаций. Без аргументов луч не
 * задан: NaN во всех полях, а не нули — (0, 0) это вполне легальная точка карты.
 * NaN ещё и делает поля double с рождения: запись с целыми полями при первой
 * записи дроби меняет карту, а V8 за этим следит дезоптимизациями.
 */
export function createRay(x = Number.NaN, y = Number.NaN, dx = Number.NaN, dy = Number.NaN): Ray {
  return { x, y, dx, dy };
}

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
   * Координата вдоль грани — готовая для выборки текстуры. У стены отсчитывается
   * от края ячейки, у двери — от переднего края полотна (0..1 − openness):
   * текстура приклеена к материалу и не «едет» при открытии. С обратной стороны
   * и стена, и дверь видны зеркально.
   */
  along: number;
  /** Число шагов DDA — диагностика и тесты (0 — дверь в стартовой ячейке). */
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
 *
 * Удобная запись для тестов и редких вызовов. Горячий цикл рендера пользуется
 * traceRay со своей записью Ray: четыре числа-аргумента этой формы на каждом
 * столбце V8 боксит в HeapNumber, если вызов не инлайнен (см. шапку файла).
 */
export function castRay(
  world: EngineWorld,
  px: number,
  py: number,
  dx: number,
  dy: number,
  out: RayHit,
): boolean {
  // Луч-заготовка модуля: числа складываются сюда, чтобы не идти аргументами.
  // Вызов не вкладывается сам в себя (мир лучей не бросает), поток один.
  SCRATCH_RAY.x = px;
  SCRATCH_RAY.y = py;
  SCRATCH_RAY.dx = dx;
  SCRATCH_RAY.dy = dy;
  return traceRay(world, SCRATCH_RAY, out);
}

const SCRATCH_RAY: Ray = createRay();

/**
 * Бросить луч из записи `ray`; результат — в `out`. Возвращает out.hit.
 *
 * Обход идёт по ячейкам, начиная со стартовой. В каждой: сначала стена (луч
 * входит в ячейку через её грань — это ближе любой плоскости внутри), затем
 * плоскость двери. Стартовая ячейка — первая итерация: стены в ней нет (луч
 * начинается внутри), плоскость двери — есть.
 */
export function traceRay(world: EngineWorld, ray: Ray, out: RayHit): boolean {
  const px = ray.x;
  const py = ray.y;
  const dx = ray.dx;
  const dy = ray.dy;

  // Стартовая ячейка. Начало — не число (луч не задан: createRay() без
  // аргументов) — ни одна ячейка ему не отвечает: попадания нет сразу, а не
  // после лимита шагов (NaN | 0 дал бы 0, поэтому проверка до приведения).
  const cellX0 = Math.floor(px);
  const cellY0 = Math.floor(py);
  if (cellX0 !== cellX0 || cellY0 !== cellY0) {
    out.hit = false;
    out.steps = MAX_DDA_STEPS;
    return false;
  }
  // Координаты ячеек — целые и держатся как int32: на границе вызова cellAt /
  // doorAt это гарантированный Smi.
  let mapX = cellX0 | 0;
  let mapY = cellY0 | 0;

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

  // Текущая ячейка: луч входит в неё на дистанции tEnter (стартовая — в точке
  // камеры, tEnter = 0). Выход из ячейки до двери не нужен: он считается на месте,
  // из sideX / sideY (см. ниже, «выход из ячейки»).
  let tEnter = 0;
  // Сторона грани, через которую луч вошёл в текущую ячейку.
  let side: 0 | 1 = 0;

  for (let steps = 0; ; steps++) {
    if (steps > 0) {
      // Стена: луч вошёл в ячейку через её грань — это ближе любой плоскости внутри.
      const texture = world.cellAt(mapX, mapY);
      // Стена — любая непустая ячейка. Id текстуры может быть и негодным
      // (нецелое, отрицательное, строка): стена от этого не исчезает, а в кадр
      // она попадает заглушкой-ошибкой — таблица текстур ищется по целому id.
      if (texture !== 0) {
        // Координата вдоль грани — точка, где луч вошёл в ячейку.
        const w = side === 0 ? py + tEnter * dy : px + tEnter * dx;
        const u = w - Math.floor(w);
        // С обратной стороны стена видна зеркально.
        const flip = side === 0 ? dx < 0 : dy > 0;
        out.hit = true;
        out.dist = tEnter;
        out.side = side;
        out.cellX = mapX;
        out.cellY = mapY;
        out.texture = texture;
        out.isDoor = false;
        out.along = flip ? 1 - u : u;
        out.steps = steps;
        return true;
      }
    }
    const door = world.doorAt(mapX, mapY);
    if (door !== null) {
      // Плоскость двери в середине ячейки: в половине шага до следующей границы её оси.
      const alongX = door.axis === 'x';
      const tPlane = alongX ? sideX - deltaX * 0.5 : sideY - deltaY * 0.5;
      // Выход из ячейки — ближайшая из следующих границ. Считается здесь, а не
      // носится через итерации: double-перемычка цикла, чьё единственное
      // употребление — сравнение после вызова doorAt, остаётся у V8 в тегированном
      // виде, и каждая итерация боксила бы её в HeapNumber (SUMWOLF-28).
      const tExit = sideX < sideY ? sideX : sideY;
      // Пересечение засчитывается, только если плоскость лежит внутри отрезка луча
      // в этой ячейке: позже входа и раньше выхода. Выход — ближайшая граница:
      // до границы СВОЕЙ оси плоскость всегда ближе (половина шага), поэтому
      // проверка по минимуму равносильна проверке по чужой оси.
      // NaN (луч параллелен плоскости) сравнением отсекается сам собой.
      if (tPlane > tEnter && tPlane < tExit) {
        const w = alongX ? py + tPlane * dy : px + tPlane * dx;
        const u = w - Math.floor(w); // 0..1 вдоль оси ячейки; полотно занимает [openness, 1]
        if (u >= door.openness) {
          // С обратной стороны полотно видно зеркально. Текстура приклеена к материалу:
          // точка полотна (u − openness) держит свой тексель при любом прогрессе открытия.
          const flip = alongX ? dx < 0 : dy > 0;
          out.hit = true;
          out.dist = tPlane;
          out.side = alongX ? 0 : 1;
          out.cellX = mapX;
          out.cellY = mapY;
          out.texture = door.texture;
          out.isDoor = true;
          out.along = flip ? 1 + door.openness - u : u - door.openness;
          out.steps = steps;
          return true;
        }
      }
    }
    if (steps >= MAX_DDA_STEPS) break;
    // Шаг к ближайшей границе сетки.
    if (sideX < sideY) {
      mapX += stepX;
      sideX += deltaX;
      side = 0;
    } else {
      mapY += stepY;
      sideY += deltaY;
      side = 1;
    }
    // Здесь sideX/sideY — дистанция до СЛЕДУЮЩЕЙ границы; вход в ячейку, где
    // луч теперь, — на шаг раньше (tEnter), выход — ближайшая из них (tExit).
    tEnter = side === 0 ? sideX - deltaX : sideY - deltaY;
  }

  out.hit = false;
  out.steps = MAX_DDA_STEPS;
  return false;
}
