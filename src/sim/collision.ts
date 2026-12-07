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
 *
 * СЕКТОРА ВЫСОТ (ADR-0008 п. 6). Стеной для тела служит и любая клетка, в
 * которую тело не может ступить: подъём пола больше [К] ВЫ-1 stepHeightUnits
 * или просвет меньше [К] ВЫ-3 minClearanceUnits (парапет, окно-амбразура,
 * низкий потолок) — world.ts, isPassableCell. СПУСК больше Ступени — КРОМКА
 * ПАДЕНИЯ (FALL, SUMWOLF-315): телу, которому падение разрешено
 * (`allowFall` — slide оперативника; враг — спрыгиванием к цели, ai.ts), такая
 * клетка не стена, и тело сходит с высоты; прочим вызовам (по умолчанию) —
 * по-прежнему стена. Клетка тела знает своё положение, поэтому
 * геометрия получает «пол тела» (floorBody, Единицы высоты) параметром:
 * slide берёт его у тела до шага, прямые вызовы isFree / isWalkableLine — по
 * умолчанию пол клетки точки проверки (для проверок спавна и точек-кандидатов
 * тела, которое там ещё не стоит, вызывающий передаёт пол тела сам). На
 * плоской карте пол везде 0 и все условия высоты истинны — геометрия та же.
 * НА РАМПЕ (ADR-0011 §Б.3) пол тела непрерывен (floorUnder): ступенька выборки
 * даёт перепад меньше Ступени — рампа проходима «без порога ступени».
 *
 * Тела на разных полах не сталкиваются (одно над другим, ADR-0008 п. 6): в
 * переборе тел пропускаются те, чей интервал высоты не пересекается с
 * интервалом тела (bodiesOverlapZ). Плоская карта — интервалы совпадают, все
 * тела сталкиваются, как прежде.
 */
import type { MapSnapshot } from './types';
import { floorLowAt, floorUnder, isPassableCell, type CellBlocks } from './world';

/**
 * Радиус коллизии тела ОПЕРАТИВНИКА, клетки; он же — формальный радиус предмета
 * (предмет не тело). Радиус врага — ENEMY_BODY_RADIUS (data/stats.ts, [К] В-16:
 * 0,3, в проём проходит один): геометрия спрашивает радиус у самого тела
 * (`Body.radius`), поэтому для врагов и оперативника она одна и та же.
 */
export const BODY_RADIUS = 0.2;

/**
 * Высота ТЕЛА, Единицы высоты: 12 = 0,75 клетки — рост человека (DESIGN §11.5;
 * data/stats.ts, шапка: «человек 0,75 клетки ≈ 1,75 м»). Геометрия
 * представления, как BODY_RADIUS, — не [К] баланса: интервал [пол, пол + BODY]
 * решает, пересекаются ли два тела по высоте и догоняет ли снаряд тело цели
 * (ADR-0008 п. 9). Двое на ступени (перепад ≤ STEP) стоят в пересекающихся
 * интервалах — сталкиваются; балкон над полом (перепад 16) — нет.
 */
export const BODY_HEIGHT_UNITS = 12;

/**
 * Пересекаются ли по высоте два тела, стоящие на полах `floorA` и `floorB`
 * (Единицы высоты): интервалы [пол, пол + высота тела] имеют общую точку
 * строгим образом. Пересечение — тела сталкиваются и заслоняют друг друга;
 * нет — одно над другим, друг друга не замечают (ADR-0008 п. 6).
 */
export function bodiesOverlapZ(floorA: number, floorB: number): boolean {
  return Math.abs(floorA - floorB) < BODY_HEIGHT_UNITS;
}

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
 * Пересекает ли круг (x, y, r) какую-либо стену карты — для тела на полу
 * `floorBody` (Единицы высоты): стеной считается и клетка, в которую это тело
 * не может ступить (правило Ступени, world.ts).
 *
 * `allowFall` — кромка падения (FALL, SUMWOLF-315): спуск больше Ступени для
 * такого тела не стена (world.ts, isPassableCell) — тело сходит с высоты.
 *
 * Перебираются 3×3 клеток вокруг клетки центра — при r < 1 круг дальше не
 * достаёт. Перебор не зависит от округления: диапазон `floor(x − r)` мог
 * потерять клетку за границей, когда круг заходил за неё меньше чем на ulp.
 */
function hitsWall(
  map: MapSnapshot,
  x: number,
  y: number,
  r: number,
  doors: CellBlocks | null,
  floorBody: number,
  allowFall = false,
  floorBodyLow: number = floorBody,
): boolean {
  // Испорченные координаты — «занято»: тело не должно пройти сквозь стену молча.
  if (!Number.isFinite(x) || !Number.isFinite(y)) return true;
  const cx0 = Math.floor(x);
  const cy0 = Math.floor(y);
  for (let cy = cy0 - 1; cy <= cy0 + 1; cy++) {
    for (let cx = cx0 - 1; cx <= cx0 + 1; cx++) {
      // Проходимая для тела клетка — не стена; непроходимая (стена, дверь,
      // перепад, узкий просвет) — препятствие, с ним сравнивается круг.
      if (isPassableCell(map, cx, cy, floorBody, doors, allowFall, floorBodyLow)) continue;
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
 *
 * `floorBody` — пол тела, Единицы высоты (ADR-0008 п. 6): от него считаются
 * Ступень и просвет соседних клеток, с ним сравниваются тела по высоте —
 * тело на другом полу (bodiesOverlapZ) места не занимает. В sim каждый вызов
 * передает его ЯВНО: slide — пол тела до шага, проверки спавна — пол точки
 * спавна, точки-кандидаты ИИ — пол врага, которому ищут место. Значение по
 * умолчанию (пол проверяемой точки — «тело стояло бы здесь») остаётся для
 * позиционных вызовов смоуков без седьмого аргумента (tests/sim); новый код
 * его не использует: тело, стоящее НЕ в проверяемой точке, обязано назвать
 * свой пол — иначе Ступень посчитается от чужого.
 *
 * `allowFall` — кромка падения (FALL, SUMWOLF-315): спуск больше Ступени не
 * стена (world.ts, isPassableCell). По умолчанию false — все прежние вызовы
 * (путь, спавны, точки-кандидаты ИИ) строги и побайтно прежние.
 */
export function isFree(
  map: MapSnapshot,
  x: number,
  y: number,
  r: number,
  solids: readonly Body[],
  self: Body | null = null,
  doors: CellBlocks | null = null,
  floorBody: number = floorUnder(map, x, y),
  allowFall = false,
  floorBodyLow: number = floorBody,
): boolean {
  if (hitsWall(map, x, y, r, doors, floorBody, allowFall, floorBodyLow)) return false;
  for (const b of solids) {
    if (b === self) continue;
    // Тело на другом полу — над или под: не тело для этого (ADR-0008 п. 6).
    if (!bodiesOverlapZ(floorBody, floorUnder(map, b.x, b.y))) continue;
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
 * Пол тела берётся ДО шага, из клетки тела (ADR-0008 п. 6): ступень вверх
 * проверяется относительно пола, на котором тело стоит, а не пола клетки-
 * кандидата. Перешагнувшее тело с этого тика стоит на полу новой клетки.
 *
 * Мутирует только позицию `body`. Возвращает маску осей, по которым координата
 * тела РЕАЛЬНО изменилась: MOVED_NONE — не сдвинулось (стена или тело). Ось
 * считается пройденной по факту, а не по намерению: курс ровно вдоль оси даёт
 * по другой оси шаг ~1e-18, который координату не меняет, — это не движение.
 *
 * `allowFall` — кромка падения (FALL, SUMWOLF-315): спуск больше Ступени не
 * стена — тело сходит с высоты (оперативник проходит шагом с падением всегда;
 * враг — только спрыгиванием к цели, ai.ts). Само падение — скачок пола клетки
 * под центром тела: z в sim мгновенный, плавность докатывает интерполяция глаза
 * рендера (волна 311); урон приземления считает вызывающий шаг (player.ts —
 * разность пола до и после шага). По умолчанию false — прежние вызовы строги.
 */
export function slide(
  body: Body,
  dx: number,
  dy: number,
  map: MapSnapshot,
  solids: readonly Body[],
  doors: CellBlocks | null = null,
  allowFall = false,
): MoveResult {
  // Испорченные координаты — тело не двигается (в том числе «по NaN»).
  if (!Number.isFinite(body.x) || !Number.isFinite(body.y)) return MOVED_NONE;
  const x0 = body.x;
  const y0 = body.y;
  const floorBody = floorUnder(map, x0, y0);
  // Низ КЛЕТКИ ТЕЛА (world.ts, isPassableCell): на рампе — её низший край.
  // Спуск с рампы сравнивается с ним — тело, дошедшее по склону до края,
  // сходит шагом ≤ Ступени; граф пути строит ребро по тому же floorLowAt
  // (path.ts), поэтому разрешение пути и разрешение slide совпадают.
  // На плоской клетке floorLowAt ≡ floorHAt ≡ floorUnder — бит в бит прежнее.
  const floorBodyLow = floorLowAt(map, Math.floor(x0), Math.floor(y0));
  if (dx !== 0 && isFree(map, x0 + dx, y0, body.radius, solids, body, doors, floorBody, allowFall, floorBodyLow)) body.x = x0 + dx;
  if (dy !== 0 && isFree(map, body.x, y0 + dy, body.radius, solids, body, doors, floorBody, allowFall, floorBodyLow)) body.y = y0 + dy;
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
 *
 * `floorBody` — пол тела в начале отрезка (по умолчанию — клетка старта). Пол
 * ведётся вдоль выборки: точка, прошедшая проверку, встаёт на пол своей клетки,
 * и следующая проверяется уже с него — лестница ступенями ≤ STEP проходится
 * напрямую, а перепад больше STEP от пола, где тело стоит сейчас, — стена.
 * РАМПА: спуск вдоль выборки сравнивается и с низким краем клетки тела
 * (world.ts, isPassableCell `floorBodyLow`) — сход со склона у его низкого
 * края не считается стеной, как и в slide; иначе прямая «говорила» стопор там,
 * где шаг разрешён.
 *
 * БЕЗ КРОМКИ ПАДЕНИЯ (FALL, SUMWOLF-315): правило строгое — спуск больше
 * Ступени непроходим, как и подъём. Читают только решения ИИ (ai.ts): прямая
 * линия и отступ солдата не должны вести через кромку — спуск ИИ разрешён
 * лишь спрыгиванием к цели ([К] ПАД-4). Шаг оперативника (slide) строгой
 * выборки не делает.
 */
export function isWalkableLine(
  map: MapSnapshot,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  doors: CellBlocks | null = null,
  floorBody: number = floorUnder(map, x0, y0),
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(len)) return false;
  const steps = Math.max(1, Math.ceil(len / LINE_SAMPLE_STEP));
  let floor = floorBody;
  let floorLow = floorLowAt(map, Math.floor(x0), Math.floor(y0));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = x0 + dx * t;
    const py = y0 + dy * t;
    if (hitsWall(map, px, py, r, doors, floor, false, floorLow)) return false;
    floor = floorUnder(map, px, py);
    floorLow = floorLowAt(map, Math.floor(px), Math.floor(py));
  }
  return true;
}
