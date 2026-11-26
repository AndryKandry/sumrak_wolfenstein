/**
 * Двери Рейда (SUMWOLF-9 — данные, SUMWOLF-10 — состояние в sim).
 *
 * Дверь приходит из данных (RaidDoorDef, data/raid-map.ts): ячейка, ось,
 * текстура, ярус замка. sim владеет состоянием: closed → opening → open.
 * Закрывание в v1 не моделируется (SPEC: двери открываются USE-ом) — значения
 * `closing` в контракте нет (types.ts, DoorState).
 *
 * ПРАВИЛА
 *  - USE у двери: заперта (lockTier > 0, а пропуска этого яруса у оперативника
 *    нет) — событие doorLocked, дверь стоит. Иначе — открытие.
 *  - Открытие — анимация от тика: openness — чистая функция (тик − старт),
 *    без накопления дробного (ADR-0002): один тик — одно значение у всех.
 *  - Пока дверь не открыта ЦЕЛИКОМ, её ячейка — стена для движения, взгляда и
 *    лучей урона (world.ts, CellBlocks). Полотно сдвигается вбок, но bodies в
 *    щель не пролезают: правило простое и одинаковое для всех систем.
 *  - Открывается дверь с любой стороны, без требования смотреть на неё;
 *    дальность — PLAYER.useRangeCells до полотна (nearestWithin).
 */
import type { DoorAxis, DoorSnapshot, DoorState, MapSnapshot } from './types';
import { isWallCell, type CellBlocks } from './world';
import type { RaidDoorDef } from './data/raid-map';
import { TICK_HZ } from './tick';

/**
 * Длительность открытия двери — 1,0 с в тиках. ЗАГЛУШКА [К]: в data/stats.ts
 * и спеке баланса значения нет — запрос game-designer (поле DOORS.openTicks).
 */
export const DOOR_OPEN_TICKS = TICK_HZ;

/** Дверь Рейда — внутреннее состояние. Статичное пришло из данных. */
export interface DoorRecord {
  readonly x: number;
  readonly y: number;
  readonly axis: DoorAxis;
  readonly texture: number;
  readonly lockTier: number;
  state: DoorState;
  /** Тик начала открытия; имеет смысл при state !== 'closed'. */
  openTick: number;
}

/** Прогресс открытия 0..1 на тике — чистая функция тика. */
function opennessAt(door: DoorRecord, tick: number): number {
  if (door.state === 'closed') return 0;
  if (door.state === 'open') return 1;
  return Math.min(1, (tick - door.openTick) / DOOR_OPEN_TICKS);
}

/**
 * Все двери Рейда + индекс «ячейка → дверь». Реализует CellBlocks: collision.ts
 * и rays.ts спрашивают только «закрыта ли ячейка».
 */
export class RaidDoors implements CellBlocks {
  private readonly records: DoorRecord[] = [];
  private readonly width: number;
  private readonly height: number;
  /** Ячейка → индекс записи; -1 — двери нет. */
  private readonly slot: Int32Array;
  /** 1 — ячейка двери непроходима (дверь ещё не открыта целиком). */
  private readonly shut: Int8Array;
  /**
   * Версия проходимости: растёт, когда какая-то дверь перестаёт быть стеной.
   * Поля пути (path.ts) считаются по ней: дверь открылась — пути пересчитаны.
   */
  private passVersion = 0;

  constructor(defs: readonly RaidDoorDef[], map: MapSnapshot) {
    this.width = map.width;
    this.height = map.height;
    this.slot = new Int32Array(map.width * map.height).fill(-1);
    this.shut = new Int8Array(defs.length);
    for (const def of defs) {
      if (def.x < 0 || def.y < 0 || def.x >= map.width || def.y >= map.height) {
        throw new Error(`Дверь (${def.x}, ${def.y}) вне карты ${map.width}×${map.height}`);
      }
      if (isWallCell(map, def.x, def.y)) {
        throw new Error(`Дверь (${def.x}, ${def.y}) стоит в стене: ячейка должна быть пустой`);
      }
      const cell = def.y * map.width + def.x;
      if (this.slot[cell] !== -1) throw new Error(`Две двери в ячейке (${def.x}, ${def.y})`);
      this.records.push({ x: def.x, y: def.y, axis: def.axis, texture: def.texture, lockTier: def.lockTier, state: 'closed', openTick: 0 });
      this.shut[this.records.length - 1] = 1;
      this.slot[cell] = this.records.length - 1;
    }
  }

  /** Версия проходимости (см. поле): её читают поля пути. */
  get version(): number {
    return this.passVersion;
  }

  /** Ячейка закрыта дверью? Стены не спрашиваются — только двери. */
  blocks(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.width || cy >= this.height) return false;
    const index = this.slot[cy * this.width + cx] ?? -1;
    return index >= 0 && this.shut[index] === 1;
  }

  /** Дверь в ячейке или null. */
  at(cx: number, cy: number): DoorRecord | null {
    if (cx < 0 || cy < 0 || cx >= this.width || cy >= this.height) return null;
    const index = this.slot[cy * this.width + cx] ?? -1;
    return index >= 0 ? (this.records[index] ?? null) : null;
  }

  /**
   * Ближайшая дверь не дальше `range` клеток; null — рядом дверей нет.
   *
   * Дальность считается до ПОЛОТНА — отрезка в середине ячейки двери, той же
   * плоскости, что рисует движок. Тогда «дверь открывается с соседней клетки»
   * (PLAYER.useRangeCells, 1,5) верно в любой точке соседней клетки, включая
   * диагональную: от её дальнего угла до полотна не больше ~1,3. Расстояние
   * «центр — центр» роняло бы USE у края соседней клетки (до 1,7). Через две
   * клетки не достаёт: там до полотна не меньше 1,7.
   */
  nearestWithin(x: number, y: number, range: number): DoorRecord | null {
    let best: DoorRecord | null = null;
    let bestDist = range;
    for (const door of this.records) {
      // Полотно: axis 'x' — плоскость x + 0.5 поперёк клетки по y; axis 'y' — наоборот.
      const segX = door.axis === 'x' ? door.x + 0.5 : door.x;
      const segY = door.axis === 'y' ? door.y + 0.5 : door.y;
      const spanX = door.axis === 'x' ? 0 : 1;
      const spanY = door.axis === 'y' ? 0 : 1;
      const cx = Math.min(segX + spanX, Math.max(segX, x));
      const cy = Math.min(segY + spanY, Math.max(segY, y));
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      // Ровно на грани — слишком далеко; из равных берётся первая по данным.
      if (dist > range || (best !== null && dist >= bestDist)) continue;
      best = door;
      bestDist = dist;
    }
    return best;
  }

  /** Начать открытие: закрытая дверь — в состояние opening с этого тика. */
  open(door: DoorRecord, tick: number): void {
    if (door.state !== 'closed') return;
    door.state = 'opening';
    door.openTick = tick;
  }

  /**
   * Тик дверей: открывшаяся целиком перестаёт быть стеной.
   *
   * Анимация занимает DOOR_OPEN_TICKS кадров: кадры 1..N−1 — открытие с
   * прогрессом k/N, кадр N — уже open с openness 1. Поэтому состояние
   * переключается на шаге N−1: иначе один кадр показывал бы openness 1 при
   * state 'opening'. Ячейка проходима с того же шага, что и open в снапшоте.
   */
  step(tick: number): void {
    for (let i = 0; i < this.records.length; i++) {
      const door = this.records[i];
      if (door === undefined || door.state !== 'opening') continue;
      if (tick - door.openTick < DOOR_OPEN_TICKS - 1) continue;
      door.state = 'open';
      this.shut[i] = 0;
      this.passVersion++;
    }
  }

  /** Записи снапшота: новые объекты на каждый кадр (шапка types.ts). */
  toSnapshots(tick: number): DoorSnapshot[] {
    const out: DoorSnapshot[] = [];
    for (const door of this.records) {
      out.push({
        x: door.x,
        y: door.y,
        axis: door.axis,
        texture: door.texture,
        state: door.state,
        openness: opennessAt(door, tick),
        lockTier: door.lockTier,
      });
    }
    return out;
  }
}
