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
 * Сегмент луча в ОДНОЙ клетке — шаг пошагового обхода RayWalk (ADR-0008 п. 12).
 * Все дистанции — вдоль луча в длинах его направления, как RayHit.dist
 * (перпендикулярная дистанция получается из них той же проекцией, что и у
 * traceRay: для направления столбца это и есть перпендикуляр к плоскости камеры).
 */
export interface RaySegment {
  /** Дистанция ВХОДА в клетку; стартовая клетка луча — 0 (луч начинается в камере). */
  readonly enter: number;
  /**
   * Дистанция ВЫХОДА из клетки — ближайшая из следующих границ сетки по x или
   * y; бит в бит равна `enter` следующего сегмента (последнего — так, как её
   * считал traceRay). На ней колонки считают край сегмента и верх следующей грани.
   */
  readonly exit: number;
  /** Клетка сегмента. */
  readonly cellX: number;
  readonly cellY: number;
  /**
   * Сторона грани, через которую луч вошёл в клетку: 0 — E/W, 1 — N/S (как
   * RayHit.side). У стартовой клетки — 0: луч в неё не входил.
   */
  readonly side: 0 | 1;
  /**
   * Дистанция плоскости двери в этой клетке, если дверь есть И её плоскость
   * лежит строго внутри сегмента (enter < t < exit — то же условие, что в
   * traceRay); иначе undefined. Открытость полотна луч читает сам из
   * EngineWorld.doorAt(cellX, cellY) — здесь только геометрия.
   */
  readonly doorPlane?: number;
}

/**
 * Пошаговый обход луча по клеткам (ADR-0008 п. 12). Столбец с высотами не
 * может остановиться на первом попадании: ему нужны ВСЕ клетки до закрытия
 * столбца (подступёнок, пол клетки выше базового, окно, стена от пола до
 * потолка клетки входа). `traceRay` — обёртка над этим обходом («первое
 * непрозрачное»), третьей реализации DDA нет (фаззинг D11 против эталона
 * держится).
 *
 * ПОРЯДОК И ГАРАНТИИ — те же, что у traceRay (шапка файла): от камеры по
 * возрастанию дистанции, стартовая клетка первая, лимит шагов MAX_DDA_STEPS.
 * Первый вызов next() после start() — стартовая клетка (enter = 0, side = 0):
 * стену в ней луч не проверяет, как и прежний traceRay.
 *
 * БЕЗ АЛЛОКАЦИЙ (SUMWOLF-28): next() возвращает ОДНУ И ТУ ЖЕ переиспользуемую
 * запись сегмента на обход — держать её между вызовами next() нельзя, значения
 * читаются до следующего шага. Записи — double с рождения (прецедент createRay:
 * целые поля при первой записи дроби меняют карту объекта).
 */
export interface RayWalk {
  /**
   * Задать мир и луч, начать обход заново — тот же объект, без аллокаций.
   * Луч не задан (начало — NaN): первый же next() вернёт null.
   */
  start(world: EngineWorld, ray: Ray): void;
  /**
   * Шаг к следующей клетке: сегмент текущей клетки (первый вызов — стартовая
   * клетка луча). `null` — обход закончен: лимит шагов MAX_DDA_STEPS или луч
   * не задан. Первый же null — конец: дальше вызовов не делается.
   */
  next(): RaySegment | null;
}

/** Состояние DDA в полях (не в аргументах): через границу next() не проходит ни одно число. */
class RayWalker implements RayWalk {
  private world!: EngineWorld;
  private mapX = 0;
  private mapY = 0;
  private stepX = 0;
  private stepY = 0;
  private sideX = Number.NaN;
  private sideY = Number.NaN;
  private deltaX = Number.NaN;
  private deltaY = Number.NaN;
  /** Дистанция входа в текущую клетку. */
  private tEnter = Number.NaN;
  private side: 0 | 1 = 0;
  private steps = 0;
  /** Обход закончен (лимит шагов или луч не задан). */
  private done = true;
  /** Переиспользуемая запись сегмента. */
  private readonly segment: RaySegmentRecord = { enter: 0, exit: 0, cellX: 0, cellY: 0, side: 0, doorPlane: undefined };

  start(world: EngineWorld, ray: Ray): void {
    const px = ray.x;
    const py = ray.y;
    const dx = ray.dx;
    const dy = ray.dy;
    this.world = world;
    // Начало — не число (луч не задан: createRay() без аргументов) — ни одна
    // ячейка ему не отвечает: обход закончен сразу (NaN | 0 дал бы 0).
    const cellX0 = Math.floor(px);
    const cellY0 = Math.floor(py);
    if (cellX0 !== cellX0 || cellY0 !== cellY0) {
      this.done = true;
      return;
    }
    this.mapX = cellX0 | 0;
    this.mapY = cellY0 | 0;
    // 1/0 = Infinity: луч, параллельный оси, никогда не пересечёт её границы.
    this.deltaX = Math.abs(1 / dx);
    this.deltaY = Math.abs(1 / dy);
    if (dx < 0) {
      this.stepX = -1;
      this.sideX = (px - this.mapX) * this.deltaX;
    } else {
      this.stepX = 1;
      this.sideX = (this.mapX + 1 - px) * this.deltaX;
    }
    if (dy < 0) {
      this.stepY = -1;
      this.sideY = (py - this.mapY) * this.deltaY;
    } else {
      this.stepY = 1;
      this.sideY = (this.mapY + 1 - py) * this.deltaY;
    }
    this.tEnter = 0;
    this.side = 0;
    this.steps = 0;
    this.done = false;
  }

  next(): RaySegment | null {
    if (this.done) return null;
    const seg = this.segment;
    const tEnter = this.tEnter;
    const sideX = this.sideX;
    const sideY = this.sideY;
    seg.enter = tEnter;
    // Выход из ячейки — ближайшая из следующих границ (для плоскости двери).
    const tExit = sideX < sideY ? sideX : sideY;
    seg.cellX = this.mapX;
    seg.cellY = this.mapY;
    seg.side = this.side;
    // Плоскость двери — только если лежит строго внутри сегмента (то же
    // условие, что было в traceRay: до границы СВОЕЙ оси плоскость всегда
    // ближе половины шага, поэтому проверка по минимуму равносильна проверке
    // по чужой оси; NaN сравнением отсекается сам). Открытость читает потребитель.
    const door = this.world.doorAt(seg.cellX, seg.cellY);
    if (door !== null) {
      const alongX = door.axis === 'x';
      const tPlane = alongX ? sideX - this.deltaX * 0.5 : sideY - this.deltaY * 0.5;
      seg.doorPlane = tPlane > tEnter && tPlane < tExit ? tPlane : undefined;
    } else {
      seg.doorPlane = undefined;
    }
    // Шаг к ближайшей границе сетки — сразу: ВЫХОД из этой клетки равен ВХОДУ
    // в следующую бит в бит (одно и то же double) — на нём колонки считают
    // край сегмента и верх следующей грани (walls.ts), и два «почти равных»
    // числа давали бы щель или потерянную частичную строку.
    if (this.steps >= MAX_DDA_STEPS) {
      seg.exit = tExit;
      this.done = true;
      return seg;
    }
    this.steps++;
    if (sideX < sideY) {
      this.mapX += this.stepX;
      this.sideX = sideX + this.deltaX;
      this.side = 0;
      // Вход в новую клетку — та же запись дистанции, что в прежнем traceRay
      // («шаг назад» от следующей границы, а не запомненная граница): операции
      // те же и в том же порядке, double совпадает бит в бит — на нём считаются
      // верх колонки и граница текселя, иное округление сдвинуло бы тексель на
      // границе (регресс плоской карты — побитный, ADR-0008 п. 15).
      this.tEnter = this.sideX - this.deltaX;
    } else {
      this.mapY += this.stepY;
      this.sideY = sideY + this.deltaY;
      this.side = 1;
      this.tEnter = this.sideY - this.deltaY;
    }
    seg.exit = this.tEnter;
    return seg;
  }
}

/** Изменяемая запись сегмента; наружу отдаётся как RaySegment (только чтение). */
interface RaySegmentRecord {
  enter: number;
  exit: number;
  cellX: number;
  cellY: number;
  side: 0 | 1;
  doorPlane: number | undefined;
}

/**
 * Свежий обход; переиспользуется рендером без аллокаций (один на столбец
 * цикла — один объект, переиспользуемый по столбцам).
 */
export function createRayWalk(): RayWalk {
  return new RayWalker();
}

/** Модульный обход для обёртки traceRay: поток один, вызов не вкладывается сам в себя. */
const SCRATCH_WALK: RayWalk = createRayWalk();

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
 * Обёртка над RayWalk (ADR-0008 п. 12): первое непрозрачное — стена ячейки
 * (любая непустая, кроме стартовой: луч в ней начинается) или плоскость двери,
 * пересечённая внутри своей ячейки через закрытую часть (u ≥ openness).
 * Порядок в клетке прежний: сначала стена (вход через грань ближе любой
 * плоскости внутри), затем дверь; стартовая клетка — без стены.
 */
export function traceRay(world: EngineWorld, ray: Ray, out: RayHit): boolean {
  const walk = SCRATCH_WALK;
  walk.start(world, ray);
  let first = true;
  for (let steps = 0; ; steps++) {
    const seg = walk.next();
    if (seg === null) break;
    const mapX = seg.cellX;
    const mapY = seg.cellY;
    const tEnter = seg.enter;
    const side = seg.side;
    if (!first) {
      // Стена — любая непустая ячейка. Id текстуры может быть и негодным
      // (нецелое, отрицательное, строка): стена от этого не исчезает, а в кадр
      // она попадает заглушкой-ошибкой — таблица текстур ищется по целому id.
      const texture = world.cellAt(mapX, mapY);
      if (texture !== 0) {
        // Координата вдоль грани — точка, где луч вошёл в ячейку.
        const w = side === 0 ? ray.y + tEnter * ray.dy : ray.x + tEnter * ray.dx;
        const u = w - Math.floor(w);
        // С обратной стороны стена видна зеркально.
        const flip = side === 0 ? ray.dx < 0 : ray.dy > 0;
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
    first = false;
    const tPlane = seg.doorPlane;
    if (tPlane !== undefined) {
      const door = world.doorAt(mapX, mapY);
      if (door !== null) {
        const alongX = door.axis === 'x';
        const w = alongX ? ray.y + tPlane * ray.dy : ray.x + tPlane * ray.dx;
        const u = w - Math.floor(w); // 0..1 вдоль оси ячейки; полотно занимает [openness, 1]
        if (u >= door.openness) {
          // С обратной стороны полотно видно зеркально. Текстура приклеена к материалу:
          // точка полотна (u − openness) держит свой тексель при любом прогрессе открытия.
          const flip = alongX ? ray.dx < 0 : ray.dy > 0;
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
  }

  out.hit = false;
  out.steps = MAX_DDA_STEPS;
  return false;
}
