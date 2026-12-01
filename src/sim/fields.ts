/**
 * Силовое поле Инженера (SUMWOLF-6): установка, преграда для врагов,
 * поглощение атак и распад.
 *
 * Канон — ст. 1489 «Силовое поле» (MCP `sumrak`): поле имеет Заряд и Степень
 * убывания; при атаке по владельцу успешный тест Заряда отбивает атаку, за
 * отражённую атаку Заряд уменьшается. Здесь: поле — барьер в клетке, Заряд —
 * запас поглощённых атак (ENGINEER_DEVICE.absorbMax). Перезарядки поля в бою
 * нет — устройство одноразовое, их три за Рейд (CLASSES.engineer.resource).
 *
 * Контракт вида — у EntityKind (types.ts, A-5). Что обязано выполнять sim:
 *  - ставится в клетку перед оперативником (ENGINEER_DEVICE.placeCells), живёт
 *    ENGINEER_DEVICE.durationTicks и поглощает до absorbMax атак врагов;
 *  - НЕПРОХОДИМО врагам: движение, взгляд и лучи врагов обрываются о поле —
 *    для них его клетка читается как стена (EnemyBlocks). Кукловод без
 *    зрительного контакта не бьёт (ст. 1699);
 *  - ПРОЗРАЧНО своим: оперативник проходит сквозь поле, его выстрелы, клинки
 *    и снаряды — тоже: их геометрия читает SimState.doors, а не EnemyBlocks;
 *  - исчерпанное или истёкшее поле УБИРАЕТСЯ с карты (removed): поля с
 *    dead = true не бывает.
 *
 * СОБЫТИЯ КАНАЛА (SUMWOLF-81; DESIGN §2.8 «Силовое поле принимает удар»):
 *  - fieldHit — одна поглощённая атака, одно событие: по нему кадр вспыхивает
 *    спрайт поля (misp2 → g8, misp1 → g6, 1–2 кадра) — игрок видит, что поле
 *    держит; до события поле молча «съедало» атаки, не выдав их ничем, кроме
 *    убывания запаса, которого в снапшоте нет;
 *  - fieldDecay — поле снято с карты (исчерпано или истекло): убранного поля в
 *    снапшоте нет, и событие с позицией — единственное, по чему кадр рисует
 *    распад ступенями вместо мгновенного исчезновения.
 * Порядок в тике детерминирован: поглощение, исчерпавшее поле, даёт fieldHit,
 * за ним fieldDecay; истёкшее — только fieldDecay (abilities.ts stepAbilities,
 * до шага оперативника). Из полей снапшота события не выводятся (types.ts).
 *
 * ДВА ПРАВИЛА, КОТОРЫЕ КОНТРАКТ ОСТАВИЛ SIM (почему так — здесь, а не в коде):
 *  - ВЗГЛЯД врага закрывает только поле МЕЖДУ врагом и оперативником. Клетка,
 *    в которой стоит сам оперативник, взгляд не закрывает. Иначе оперативник,
 *    войдя в поле, стал бы невидим для всех врагов сразу: любой луч к нему
 *    кончается в этой клетке. Враги теряли бы цель, не подходя на удар, а
 *    оперативник расстреливал бы их в упор все 20 с — трижды за Рейд, в том
 *    числе Кукловода. Поле обязано защищать, а не делать бессмертным.
 *  - АТАКУ поглощает любое поле на её пути, включая клетку под оперативником.
 *    Враг видит оперативника в поле, бьёт — и поле принимает удар на себя,
 *    пока не иссячет. Так «Заряд» поля и есть его уязвимость: стая из четырёх
 *    кукол разбирает поле за считанные секунды.
 *
 * ПОРЯДОК ПРОВЕРОК врага (ai.ts): взгляд — state.ts lineOfSightToTarget (стены
 * и двери лучом, поля — отрезком); дальняя атака — луч обрывается о клетку
 * поля, как о стену, и тогда поле поглощает её здесь (absorbFieldAt); ближний
 * бой и удар без зрительного контакта — отрезком в combat.ts damagePlayer.
 *
 * Числа — [К] ENGINEER_DEVICE (data/stats.ts). Детерминизм (ADR-0002): поле
 * ставит команда, rng не читается; id выдаёт состояние Рейда по порядку;
 * события журнала идут в том же порядке на каждой машине (журнал — состояние).
 */
import { ENGINEER_DEVICE } from './data/stats';
import { createFieldEntity, type EntityState } from './entities';
import { cos, sin } from './math';
import type { AiTarget } from './ai';
import type { PlayerState } from './player';
import type { VersionedBlocks } from './path';
import type { FieldDecayCause, MapSnapshot } from './types';
import { isWallCell } from './world';
import type { SimState } from './state';

/**
 * Мир глазами врага: закрытые двери и Силовые поля. Реализует CellBlocks, поэтому
 * вся геометрия врага (collision.ts, rays.ts, path.ts) читает поле так же, как
 * закрытую дверь. Оперативнику и его оружию этот список не показывают: для них
 * поле прозрачно, они читают SimState.doors.
 *
 * Версия проходимости — как у RaidDoors: поля пути (path.ts) живут, пока она
 * та же. Растёт и когда дверь перестала быть стеной, и когда поле поставлено
 * или убрано: враг обходит поле, если есть обход, а не упирается в него.
 */
export class EnemyBlocks implements VersionedBlocks {
  /** 1 — в клетке стоит Силовое поле. Индекс — та же формула, что у MapSnapshot.cells. */
  private readonly grid: Uint8Array;
  private readonly width: number;
  private readonly height: number;
  private passVersion = 0;
  private doorsVersion: number;
  /** Сколько полей на карте — чтобы взгляд и атаки без полей не перебирали сущности. */
  private fieldCount = 0;

  constructor(
    map: MapSnapshot,
    private readonly doors: VersionedBlocks,
  ) {
    this.width = map.width;
    this.height = map.height;
    this.grid = new Uint8Array(map.width * map.height);
    this.doorsVersion = doors.version;
  }

  /** Версия проходимости: двери + поля. Её читают поля пути. */
  get version(): number {
    if (this.doorsVersion !== this.doors.version) {
      this.doorsVersion = this.doors.version;
      this.passVersion++;
    }
    return this.passVersion;
  }

  /** Силовых полей на карте. */
  get count(): number {
    return this.fieldCount;
  }

  /** Ячейка закрыта для врага: дверью или Силовым полем. Стены не спрашиваются. */
  blocks(cx: number, cy: number): boolean {
    return this.doors.blocks(cx, cy) || this.hasField(cx, cy);
  }

  /** Стоит ли поле в клетке (cx, cy)? Вне карты — нет. */
  hasField(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.width || cy >= this.height) return false;
    return this.grid[cy * this.width + cx] === 1;
  }

  /** Поле поставлено в клетку: с этого тика она — стена для врагов. */
  addField(cx: number, cy: number): void {
    this.grid[cy * this.width + cx] = 1;
    this.fieldCount++;
    this.passVersion++;
  }

  /** Поле убрано: клетка снова проходима для врагов. */
  removeField(cx: number, cy: number): void {
    this.grid[cy * this.width + cx] = 0;
    this.fieldCount--;
    this.passVersion++;
  }
}

/** Клетка карты. */
export interface Cell {
  readonly cx: number;
  readonly cy: number;
}

/**
 * Сдвиг за кромку своей клетки, клеток: порог представления, не баланс [К].
 * Точка «в одном месте перед оперативником» при взгляде наискось падает в его
 * собственную клетку; первый шаг за кромку выбирает соседнюю однозначно.
 */
const CELL_EDGE_EPS = 1e-6;

/** Запас до выхода из клетки (x, y) вдоль единичного направления (dirX, dirY). */
function exitDistance(x: number, y: number, dirX: number, dirY: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const tx = dirX > 0 ? (fx + 1 - x) / dirX : dirX < 0 ? (x - fx) / -dirX : Infinity;
  const ty = dirY > 0 ? (fy + 1 - y) / dirY : dirY < 0 ? (y - fy) / -dirY : Infinity;
  return Math.min(tx, ty);
}

/**
 * Клетка «перед оперативником» — на расстоянии ENGINEER_DEVICE.placeCells по
 * взгляду. При взгляде наискось та точка лежит в клетке под ногами: тогда
 * берётся первая клетка луча за кромкой своей. null — взгляда нет (не конечный
 * угол): команда «не к месту».
 */
export function fieldCellAhead(x: number, y: number, angle: number): Cell | null {
  if (!Number.isFinite(angle)) return null;
  const dirX = cos(angle);
  const dirY = sin(angle);
  if (dirX === 0 && dirY === 0) return null;
  let px = x + dirX * ENGINEER_DEVICE.placeCells;
  let py = y + dirY * ENGINEER_DEVICE.placeCells;
  if (Math.floor(px) === Math.floor(x) && Math.floor(py) === Math.floor(y)) {
    const t = exitDistance(x, y, dirX, dirY) + CELL_EDGE_EPS;
    px = x + dirX * t;
    py = y + dirY * t;
  }
  return { cx: Math.floor(px), cy: Math.floor(py) };
}

/**
 * Можно ли поставить поле в клетку: она на карте и не стена; поля там ещё нет;
 * ни один живой враг не задевает её телом — иначе поле появилось бы прямо
 * в теле, а клетка для врага непроходима.
 *
 * Дверь в клетке не помеха: дверь и поле — две независимые преграды, закрытая
 * дверь и так стена, открытую поле запирает. Предметы, Точки и тела убитых
 * помехой не служат: оперативник проходит сквозь поле и подбирает груз.
 *
 * Радиус — ФАКТИЧЕСКИЙ тела врага (`EntityState.radius`: ENEMY_BODY_RADIUS,
 * 0,3 — [К] В-16, SUMWOLF-90), а не BODY_RADIUS оперативника (0,2): с меньшим
 * радиусом поле ставилось поверх врага, чей центр в 0,2–0,3 от клетки, — поле
 * резалось в теле, и враг, для которого клетка непроходима, стоял запертым до
 * распада (SUMWOLF-94). Геометрия та же, что у стен в collision.ts:
 * расстояние от центра врага до ближайшей точки клетки меньше радиуса.
 */
export function fieldPlaceable(s: SimState, cx: number, cy: number): boolean {
  const map = s.map;
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return false;
  if (isWallCell(map, cx, cy)) return false;
  if (s.blockers.hasField(cx, cy)) return false;
  for (const e of s.entities) {
    if (e.enemy === null || e.dead || e.removed) continue;
    // Ближайшая точка клетки к центру врага — та же проверка, что у стен в collision.ts.
    const px = e.x < cx ? cx : e.x > cx + 1 ? cx + 1 : e.x;
    const py = e.y < cy ? cy : e.y > cy + 1 ? cy + 1 : e.y;
    const dx = e.x - px;
    const dy = e.y - py;
    const r = e.radius;
    if (dx * dx + dy * dy < r * r) return false;
  }
  return true;
}

/**
 * Поставить силовое поле перед оперативником (SpecialCmd Инженера): одно
 * устройство списывается с ресурса класса. false — «не к месту»: устройств нет,
 * впереди стена, второе поле в ту же клетку либо клетку задевает телом живой
 * враг (фактическим радиусом, fieldPlaceable). Ресурс при этом не тратится.
 */
export function placeField(s: SimState, p: PlayerState): boolean {
  if (p.resource <= 0) return false;
  const cell = fieldCellAhead(p.x, p.y, p.angle);
  if (cell === null || !fieldPlaceable(s, cell.cx, cell.cy)) return false;
  // В конец списка: id растут, порядок сущностей за Рейд не меняется.
  s.entities.push(createFieldEntity(s.nextEntityId, cell.cx, cell.cy, s.tick));
  s.nextEntityId++;
  s.blockers.addField(cell.cx, cell.cy);
  p.resource -= 1;
  return true;
}

/**
 * Убрать поле с карты и записать распад (событие fieldDecay, SUMWOLF-81):
 * клетка снова проходима для врагов, в снимке поля нет — позиция события
 * (центр клетки, каким поле стояло) единственный след распада для кадра.
 */
function removeField(s: SimState, field: EntityState, cause: FieldDecayCause): void {
  field.removed = true;
  s.blockers.removeField(Math.floor(field.x), Math.floor(field.y));
  s.events.emit(s.tick + 1, { kind: 'fieldDecay', entityId: field.id, x: field.x, y: field.y, cause });
}

/** Тик полей: истёкшие по ENGINEER_DEVICE.durationTicks распадаются (cause 'expired'). */
export function stepFields(s: SimState): void {
  if (s.blockers.count <= 0) return;
  for (const e of s.entities) {
    const state = e.field;
    if (state === null || e.removed) continue;
    if (s.tick >= state.expireTick) removeField(s, e, 'expired');
  }
}

/**
 * Атака поглощена полем (событие fieldHit — вспышка удара, DESIGN §2.8):
 * запас −1; исчерпанное поле распадается в тот же тик — fieldHit, за ним
 * fieldDecay ('exhausted'). Одна атака — одно событие, обе точки поглощения
 * здесь (луч врага о клетку поля и атака на оперативника через поле).
 */
function absorbField(s: SimState, field: EntityState): void {
  const state = field.field;
  if (state === null || field.removed) return;
  state.absorbLeft -= 1;
  s.events.emit(s.tick + 1, { kind: 'fieldHit', entityId: field.id, x: field.x, y: field.y });
  if (state.absorbLeft <= 0) removeField(s, field, 'exhausted');
}

/** Поглотить атаку полем из клетки (cx, cy). false — поля там нет. */
export function absorbFieldAt(s: SimState, cx: number, cy: number): boolean {
  for (const e of s.entities) {
    if (e.field === null || e.removed || Math.floor(e.x) !== cx || Math.floor(e.y) !== cy) continue;
    absorbField(s, e);
    return true;
  }
  return false;
}

/**
 * Параметр входа отрезка [P0, P1] в квадрат клетки [cx, cx+1] × [cy, cy+1]:
 * 0..1 либо -1, если отрезок квадрат не задевает (метод отсечения Лианга —
 * Барски, по осям). Касание считается входом: отрезок, упёршийся в грань
 * клетки или идущий вдоль неё, поле встречает.
 */
function segmentEnterCell(x0: number, y0: number, x1: number, y1: number, cx: number, cy: number): number {
  let near = 0;
  let far = 1;
  // Ось x, затем ось y — без массивов: взгляд врага спрашивает это каждый тик.
  {
    const d = x1 - x0;
    if (d === 0) {
      if (x0 < cx || x0 > cx + 1) return -1;
    } else {
      const a = (cx - x0) / d;
      const b = (cx + 1 - x0) / d;
      if (a < b) {
        if (a > near) near = a;
        if (b < far) far = b;
      } else {
        if (b > near) near = b;
        if (a < far) far = a;
      }
      if (near > far) return -1;
    }
  }
  {
    const d = y1 - y0;
    if (d === 0) {
      if (y0 < cy || y0 > cy + 1) return -1;
    } else {
      const a = (cy - y0) / d;
      const b = (cy + 1 - y0) / d;
      if (a < b) {
        if (a > near) near = a;
        if (b < far) far = b;
      } else {
        if (b > near) near = b;
        if (a < far) far = a;
      }
      if (near > far) return -1;
    }
  }
  return near;
}

/**
 * Первое поле на отрезке (x0, y0) → (x1, y1) — с наименьшим параметром входа.
 * `spareEndCell` — не считать поле в клетке конца отрезка.
 * null — отрезок полей не пересекает.
 */
function firstFieldOnSegment(
  s: SimState,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  spareEndCell: boolean,
): EntityState | null {
  if (s.blockers.count <= 0) return null;
  const endCx = Math.floor(x1);
  const endCy = Math.floor(y1);
  let best: EntityState | null = null;
  let bestEnter = Infinity;
  for (const e of s.entities) {
    if (e.field === null || e.removed) continue;
    const cx = Math.floor(e.x);
    const cy = Math.floor(e.y);
    if (spareEndCell && cx === endCx && cy === endCy) continue;
    const enter = segmentEnterCell(x0, y0, x1, y1, cx, cy);
    if (enter < 0 || enter >= bestEnter) continue;
    best = e;
    bestEnter = enter;
  }
  return best;
}

/**
 * Поле МЕЖДУ врагом в (x0, y0) и оперативником в (x1, y1): закрывает врагу
 * взгляд. Клетка под оперативником не считается (шапка модуля).
 */
export function fieldBetween(s: SimState, x0: number, y0: number, x1: number, y1: number): boolean {
  return firstFieldOnSegment(s, x0, y0, x1, y1, true) !== null;
}

/**
 * Первое поле на пути атаки от (fromX, fromY) до оперативника `target` — поле
 * её поглощает. null — путь свободен. В Отряде поле бережёт любого: атака на
 * цель за полем любого Инженера поглощается им (SQUAD.abilitiesSelfOnly — про
 * способности на союзников; поле прозрачно оперативникам и непрозрачно атакам).
 */
export function fieldAlongAttack(s: SimState, target: AiTarget, fromX: number, fromY: number): EntityState | null {
  return firstFieldOnSegment(s, fromX, fromY, target.x, target.y, false);
}

/** Поглотить атаку первым полем на её пути. true — атака до оперативника не дошла. */
export function absorbAttack(s: SimState, target: AiTarget, fromX: number, fromY: number): boolean {
  const field = fieldAlongAttack(s, target, fromX, fromY);
  if (field === null) return false;
  absorbField(s, field);
  return true;
}
