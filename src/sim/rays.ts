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
 * ЛУЧИ С ВЫСОТОЙ (ADR-0008 п. 7). Луч идёт от (x0, y0, z0) к (x1, y1, z1) —
 * z в клетках (float). Тот же 2D DDA; на каждом входе в клетку z интерполируется
 * линейно по пройденной дистанции (z = z0 + наклон · t, t — дистанция вдоль
 * луча). Клетка прозрачна ⇔ min(z входа, z выхода) > пола И max(...) < потолка
 * — СТРОГО: касание пола или потолка — блок. Отсюда: окно — луч сквозь проём,
 * балкон — видит вниз (в высоком зале), подступёнок выше глаз — закрывает.
 * Правило то же, что рисует столбец движка (ADR-0008 п. 14), поэтому «видит» и
 * «нарисовано» не расходятся.
 *
 * ВЫСОТА ПО УМОЛЧАНИЮ — глаз тела в точке (world.ts, eyeAt: пол клетки + [К]
 * ВЫ-2). Луч без z-параметров — «от глаза к глазу»: взгляд, крик, шум, ближний
 * бой и цепочка «Дуги» узнают высоты, не меняя вызовов. На плоской карте глаз
 * везде 0,5 клетки, интервал любой пустой клетки (0, 1) его содержит — все
 * результаты лучей прежние бит в бит.
 *
 * ВЕРТИКАЛЬНАЯ АВТОНАВОДКА (ADR-0008 п. 8, [К] ВЫ-4 aimSlopeMax) — в
 * rayHitsCircle: хитскан попадает в цель, если 2D-круг задет, |z цели − z0| ≤
 * aimSlopeMax · дистанция и отрезок до цели прозрачен по правилу выше.
 *
 * Первое препятствие луча — клетка (rayHitCell): тому, кому препятствия нужно
 * различать. Для врага стена, закрытая дверь и Силовое поле Инженера обрывают
 * луч одинаково (CellBlocks — SimState.blockers, fields.ts), но поле ещё и
 * поглощает атаку (ai.ts). rayDistance — только дистанция до препятствия.
 * Снаряд «Шара» ищет ими грань, о которую взрывается (perseus.ts): клетка
 * непрозрачна для снаряда, если его z ≤ пола или ≥ потолка (ADR-0008 п. 9) —
 * то же строгое правило, точкой z на входе.
 *
 * Детерминизм (ADR-0002, ADR-0008 п. 19): только арифметика IEEE-754 и
 * Math.floor; никакой случайности. Сравнение высот — в целых единицах (z × 16
 * точно: степень двойки), интерполяция z и aimSlopeMax · дистанция — умножения.
 * Луч по диагонали точно через угол решётки (sideX === sideY) читается строго:
 * если хотя бы одна из двух боковых клеток закрыта, луч считается упавшим —
 * «видно сквозь щель в углу» не бывает; z в угле — точка, z обеих боковых
 * клеток проверяется в ней.
 */
import { HEIGHTS } from './data/stats';
import { HEIGHT_UNITS_PER_CELL, type MapSnapshot } from './types';
import { ceilHAt, eyeAt, floorHeightAt, floorHAt, isBlockedCell, type CellBlocks } from './world';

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
 * Непрозрачна ли клетка (cx, cy) для отрезка луча, проходящего её от высоты
 * zLo до zHi (клетки; порядок любой): стена или закрытая дверь — всегда;
 * иначе — СТРОГОЕ правило п. 7: прозрачна, только если нижняя точка выше пола
 * и верхняя ниже потолка. Касание — блок. Высоты клетки — целые единицы, z
 * переводится в единицы умножением на 16 (точно), сравнение — целое с float.
 *
 * РАМПА (ADR-0011 §Б.3): пол рамповой клетки линеен вдоль оси наклона, z луча
 * линеен вдоль отрезка — разность линейна, поэтому отрезок выше пола всюду
 * ⇔ КОНЦЫ отрезка выше своих точек пола. Концы считаются из луча
 * (rx, ry) + направление (ux, uy) · t на входе/выходе клетки и ТОЛЬКО для
 * рамповой клетки: плоский путь — прежняя формула min/max без вычисления
 * точек, Рейд без рамп побайтно прежний и без надбавки.
 */
function cellOpaque(
  map: MapSnapshot,
  doors: CellBlocks | null,
  cx: number,
  cy: number,
  zLo: number,
  zHi: number,
  rx: number,
  ry: number,
  ux: number,
  uy: number,
  tA: number,
  tB: number,
): boolean {
  if (isBlockedCell(map, cx, cy, doors)) return true;
  const hi = zLo < zHi ? zHi : zLo;
  const ceil = ceilHAt(map, cx, cy);
  if ((map.rampId?.[cy * map.width + cx] ?? 0) === 0) {
    const lo = zLo < zHi ? zLo : zHi;
    return !(lo * HEIGHT_UNITS_PER_CELL > floorHAt(map, cx, cy) && hi * HEIGHT_UNITS_PER_CELL < ceil);
  }
  // Пол по концам отрезка клетки (пары точка/высота — одинаковые концы).
  // Пол — уже в Единицах высоты (floorHeightAt, дробный законно); z луча —
  // в клетках, перевод в единицы умножением на 16 (точно).
  const floorA = floorHeightAt(map, rx + ux * tA, ry + uy * tA);
  const floorB = floorHeightAt(map, rx + ux * tB, ry + uy * tB);
  return !((zLo * HEIGHT_UNITS_PER_CELL > floorA && zHi * HEIGHT_UNITS_PER_CELL > floorB) && hi * HEIGHT_UNITS_PER_CELL < ceil);
}

/**
 * Непрозрачна ли клетка (cx, cy) для ОТРЕЗКА высот zLo..zHi (клетки) — то же
 * правило, что у луча в DDA (стена/дверь всегда; пол и потолок — строго).
 * `x0/y0 → x1/y1` — концы отрезка ВНУТРИ клетки, те же концы, что zLo/zHi:
 * для рамповой клетки пол сравнивается по концам (cellOpaque выше). Читает
 * perseus.ts: стартовая клетка снаряда, которую луч не проверяет.
 */
export function cellOpaqueSpan(
  map: MapSnapshot,
  doors: CellBlocks | null,
  cx: number,
  cy: number,
  zLo: number,
  zHi: number,
  x0 = cx + 0.5,
  y0 = cy + 0.5,
  x1 = cx + 0.5,
  y1 = cy + 0.5,
): boolean {
  return cellOpaque(map, doors, cx, cy, zLo, zHi, x0, y0, x1 - x0, y1 - y0, 0, 1);
}

/**
 * Непрозрачна ли клетка (cx, cy) В ТОЧКЕ z (клетки) — граница правила п. 7:
 * z ≤ пол или z ≥ потолка (ADR-0008 п. 9 — условие взрыва снаряда о грань).
 * `x/y` — сама точка (для рамповой клетки пол считается в ней; по умолчанию —
 * центр клетки). Стена, дверь и поле — непрозрачны на любой высоте. Читает
 * perseus.ts: эпицентр взрыва, оказавшийся в непрозрачной для снаряда клетке,
 * отступает.
 */
export function cellOpaqueAt(
  map: MapSnapshot,
  doors: CellBlocks | null,
  cx: number,
  cy: number,
  z: number,
  x = cx + 0.5,
  y = cy + 0.5,
): boolean {
  return cellOpaque(map, doors, cx, cy, z, z, x, y, 0, 0, 0, 0);
}

/**
 * Дистанция вдоль единичного направления (dx, dy) от точки (x, y) до границы
 * её клетки — насколько луч идёт по стартовой клетке, которую DDA не
 * проверяет. Читает perseus.ts: снаряд проверяет свою клетку на этом отрезке.
 */
export function cellExit(x: number, y: number, dx: number, dy: number): number {
  const mapX = Math.floor(x);
  const mapY = Math.floor(y);
  return Math.min(initSide(x, mapX, Math.abs(1 / dx), dx < 0), initSide(y, mapY, Math.abs(1 / dy), dy < 0));
}

/**
 * Достаёт ли вертикальная автонаводка (ADR-0008 п. 8, [К] ВЫ-4): перепад высот
 * `dz` (клетки) от ЦЕНТРА конуса не больше aimSlopeMax · дистанция вдоль луча.
 * Одинаково у всех стрелков; новых трансцендентных функций нет — константа и
 * умножение.
 *
 * `centerSlope` — наклон центра вертикального конуса, клеток высоты на клетку
 * дистанции (ADR-0010 §В): 0 — конус от глаза к глазу цели (нынешнее правило,
 * умолчание всех вызовов — путь врагов побитно прежний); у оперативника —
 * Наклон взгляда p̂ = pitch / PITCH_UNITS_PER_SLOPE (weapons.ts, perseus.ts):
 * ассист ВЫ-4 работает вокруг наклонного луча. Формула
 * |dz − centerSlope·along| ≤ aimSlopeMax·along — умножения на binary64,
 * степень двойки в переводе единиц точна (ADR-0010 §А.1).
 */
export function withinAimSlope(dz: number, along: number, centerSlope: number = 0): boolean {
  return Math.abs(dz - centerSlope * along) <= HEIGHTS.aimSlopeMax * along;
}

/**
 * Прозрачен ли отрезок (x0, y0, z0) → (x1, y1, z1): нигде не пересекает
 * непрозрачную клетку. Стартовая клетка не проверяется — луч начинается внутри
 * неё. Высоты концов — по умолчанию глаза тел в этих точках (world.ts, eyeAt):
 * луч «от глаза к глазу».
 */
export function lineClear(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z0: number = eyeAt(map, x0, y0),
  z1: number = eyeAt(map, x1, y1),
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(len)) return false;
  if (len === 0) return true;
  // Наклон луча: клеток высоты на клетку пути — z интерполируется по дистанции.
  const slope = (z1 - z0) / len;
  // Дистанции — в КЛЕТКАХ: шаг границы = 1 / |единичная проекция луча|.
  // Смещение на весь отрезок здесь единицей длины не является.
  const invX = len / Math.abs(dx);
  const invY = len / Math.abs(dy);
  // Единичный луч — концы отрезков клеток для рампового пола (ADR-0011 §Б.3):
  // точка на дистанции t = старт + направление · t.
  const ux = dx / len;
  const uy = dy / len;
  let mapX = Math.floor(x0);
  let mapY = Math.floor(y0);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  let sideX = initSide(x0, mapX, invX, dx < 0);
  let sideY = initSide(y0, mapY, invY, dy < 0);
  // Дистанция входа в текущую клетку — z на входе считается от неё.
  let enter = 0;
  for (let steps = 0; steps < MAX_DDA_STEPS; steps++) {
    // Ближайшая из следующих границ: дальше неё отрезок не уходит. Клетка
    // проверяется на ПРОЙДЕННОМ по ней участке: выход обрезан концом отрезка —
    // экстраполированный за цель z не должен закрывать клетку, где цель стоит.
    const exit = sideX < sideY ? sideX : sideY;
    const exitCut = exit < len ? exit : len;
    if (steps > 0 && cellOpaque(map, doors, mapX, mapY, z0 + slope * enter, z0 + slope * exitCut, x0, y0, ux, uy, enter, exitCut)) {
      return false;
    }
    if (exit >= len) return true;
    if (sideX < sideY - CORNER_EPS) {
      mapX += stepX;
      enter = sideX;
      sideX += invX;
    } else if (sideY < sideX - CORNER_EPS) {
      mapY += stepY;
      enter = sideY;
      sideY += invY;
    } else {
      // Точно в угол: обе смежные по стороне клетки закрыты для луча — строго.
      // z в угле — точка: обе проверяются в ней.
      const zCorner = z0 + slope * sideX;
      if (cellOpaque(map, doors, mapX + stepX, mapY, zCorner, zCorner, x0, y0, ux, uy, sideX, sideX)) return false;
      if (cellOpaque(map, doors, mapX, mapY + stepY, zCorner, zCorner, x0, y0, ux, uy, sideX, sideX)) return false;
      mapX += stepX;
      mapY += stepY;
      enter = sideX;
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
 * Первая непрозрачная клетка вдоль луча из (x, y, z0) в направлении (dx, dy) —
 * единичный вектор; не дальше `maxDist`. null — в пределах дальности луч
 * препятствия не встретил.
 *
 * Высота луча — z = z0 + zSlope · t (клетки; t — дистанция вдоль луча): у
 * взгляда и пули наклон ведёт к глазу цели, у снаряда — к точке цели при
 * запуске. По умолчанию луч горизонтален на высоте глаза в точке старта.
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
  z0: number = eyeAt(map, x, y),
  zSlope: number = 0,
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
    // Клетка проверяется на пройденном по ней участке до maxDist (выход
    // обрезан дальностью луча): z за пределами дальности луча не касается.
    const exit = sideX < sideY ? sideX : sideY;
    const exitCut = exit < maxDist ? exit : maxDist;
    if (steps > 0 && cellOpaque(map, doors, mapX, mapY, z0 + zSlope * enter, z0 + zSlope * exitCut, x, y, dx, dy, enter, exitCut)) {
      return { dist: enter, cx: mapX, cy: mapY };
    }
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
      // боковые клетки прозрачны, и луч идёт в диагональную. z в угле — точка.
      const zCorner = z0 + zSlope * sideX;
      if (cellOpaque(map, doors, mapX + stepX, mapY, zCorner, zCorner, x, y, dx, dy, sideX, sideX)) {
        return { dist: sideX, cx: mapX + stepX, cy: mapY };
      }
      if (cellOpaque(map, doors, mapX, mapY + stepY, zCorner, zCorner, x, y, dx, dy, sideX, sideX)) {
        return { dist: sideY, cx: mapX, cy: mapY + stepY };
      }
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
 * Дистанция до входа в первую непрозрачную клетку вдоль луча из (x, y, z0) в
 * направлении (dx, dy) — единичный вектор; не дальше `maxDist`. Нет препятствия
 * — maxDist. Наклон высоты — zSlope (клетки высоты на клетку пути), по
 * умолчанию луч горизонтален.
 */
export function rayDistance(
  map: MapSnapshot,
  doors: CellBlocks | null,
  x: number,
  y: number,
  dx: number,
  dy: number,
  maxDist: number,
  z0: number = eyeAt(map, x, y),
  zSlope: number = 0,
): number {
  return rayHitCell(map, doors, x, y, dx, dy, maxDist, z0, zSlope)?.dist ?? maxDist;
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
 * С ВЫСОТОЙ (ADR-0008 п. 7–8): луч выходит из глаза стрелка z0 и ведётся к
 * глазу цели zt (по умолчанию — глаза тел в этих точках, world.ts). Попадание
 * есть, только если 2D-круг задет, наклон до глаза цели от ЦЕНТРА конуса не
 * больше [К] ВЫ-4 (withinAimSlope) и отрезок до цели прозрачен по правилу
 * луча: первая непрозрачная клетка ищется тем же наклоном, ближняя точка круга
 * цели должна быть ближе её. На плоской карте z0 = zt = 0,5 — условия высоты
 * всегда истинны, результат прежний.
 *
 * ЦЕНТР КОНУСА (ADR-0010 §В): centerSlope — Наклон взгляда стрелка p̂
 * (единицы 1/256 → клетки высоты на клетку пути, weapons.ts/perseus.ts).
 * Умолчание 0 — конус от глаза к глазу цели (нынешнее правило): все
 * существующие вызовы и весь путь врагов побитно прежние без правок вызовов
 * (ПР-7 спеки 300). У оперативника конус центрируется Наклоном:
 * |(zt − z0) − p̂·along| ≤ aimSlopeMax·along — ассист ВЫ-4 вокруг наклонного
 * луча; прозрачность — по лучу «прицельная плоскость → глаз цели» (старт
 * z0 + p̂·along, наклон ((zt − z0) − p̂·along)/along): луч проходит через глаз
 * цели, крест на цели — попадание (§Е.2; детали и численное обоснование —
 * у wall-вызова ниже).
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
  z0: number = eyeAt(map, x, y),
  zt: number = eyeAt(map, tx, ty),
  centerSlope: number = 0,
): number {
  const along = circleAlongRay(x, y, dx, dy, range, tx, ty, hitRadius);
  if (along < 0) return -1;
  // Вертикальная автонаводка: глаз цели в досягаемости уклона от центра
  // конуса (при centerSlope 0 — от глаза стрелка, как прежде).
  if (!withinAimSlope(zt - z0, along, centerSlope)) return -1;
  // Стена — по лучу «прицельная плоскость → глаз цели» (ADR-0010 §В):
  // наклон — формула ((zt − z0) − centerSlope·along)/along, старт — точка
  // центра конуса над дулом z0 + centerSlope·along. При centerSlope 0 это
  // луч «глаз → глаз» (наклон (zt − z0)/along от z0), прежний бит в бит (ПР-7); при
  // centerSlope ≠ 0 луч проходит ЧЕРЕЗ ГЛАЗ ЦЕЛИ — тождество «видно =
  // попадает» (ADR-0010 §Е.2, spec §6) держится: крест на цели — попадание.
  //
  // ОТКЛОНЕНИЕ от буквы псевдокода ADR (вызов rayDistance(...) элидировал
  // аргументы, выписан только slope) — внесено sim-dev по поручению
  // оркестратора 300, РЕВЬЮ ARCHITECT ОБЯЗАТЕЛЬНО. Аргумент z0 = глаз
  // стрелка (буквальное чтение) проверен численно (tmp-проба 300): линия
  // приходит в точку zt − p̂·along — НИЖЕ пола цели при любом расстоянии,
  // «крест точно на глазу цели» (p̂ = dz/along) даёт горизонтальную линию на
  // высоте стрелка — балконный пол блокирует, выстрел вверх промахивается
  // ВСЕГДА: нарушены §Е.2 («видно = попадает»), ПР-9 спеки (кран-балка с
  // 1,2 кл при полном Наклоне недостижима ни в какой раскладке) и цель
  // фичи §А.2 («достать высокий пост»). Чтение со стартом на прицельной
  // плоскости удовлетворяет всем четырём инвариантам: p̂ = 0 бит-в-бит,
  // крест на цели — попадание, ПР-9 достижим, наклон — центр конуса.
  const wall = rayDistance(map, doors, x, y, dx, dy, range, z0 + centerSlope * along, (zt - z0 - centerSlope * along) / along);
  // Ближняя точка круга цели должна быть ближе стены.
  const vx = tx - x;
  const vy = ty - y;
  const reach = Math.sqrt(hitRadius * hitRadius - (vx * vx + vy * vy - along * along));
  return along - reach <= wall ? along : -1;
}
