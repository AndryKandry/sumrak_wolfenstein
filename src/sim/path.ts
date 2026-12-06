/**
 * Поля пути врагов (SUMWOLF-10): «из какой клетки куда шагнуть к цели».
 *
 * Враг не видит оперативника за стеной, но обязан дойти до последней известной
 * позиции — через коридоры и мимо простенков, а не упираться в стену. Для этого
 * от клетки цели по карте делается обход в ширину (BFS): каждой достижимой
 * клетке ставится направление шага к соседней клетке, которая ближе к цели.
 * Одно поле служит всем врагам с той же целью — считается один раз на смену
 * клетки цели, а не на каждого врага и не на каждый тик.
 *
 * НЕПРОХОДИМО для пути: стена, закрытая дверь (world.ts, CellBlocks) — и, с
 * Секторами высот (ADR-0008 п. 6), клетка, в которую тело с клетки пути не
 * ступит: подъём пола больше [К] ВЫ-1 или просвет меньше [К] ВЫ-3
 * (world.ts, isPassableCell). РЕБРО — правило Ступени, БЕЗ кромки падения
 * (SUMWOLF-315, FALL): спуск больше Ступени — тоже не ребро, поэтому граф
 * остаётся НЕНАПРАВЛЕННЫМ и НЕ ведёт вниз через кромки — враг обходит по
 * лестнице/рампе, а спрыгивает к цели отдельным решением (ai.ts, [К] ПАД-4).
 * РАМПА (ADR-0011 §Б.2) проходима «без порога ступени» самой геометрией:
 * ребро сравнивает НИЗШИЕ края клеток (floorLowAt) — вдоль рампы с подъёмом на
 * клетку ≤ Ступени соседние клетки всегда в пределах порога. Клетка цели, в
 * которую нельзя встать (окно, парапет), — как стена: путь ведёт в ближайшую
 * достижимую соседнюю.
 *
 * ТЕЛА СОЮЗНИКОВ (SUMWOLF-47). Обычное поле тел не знает: вёл кратчайшим
 * маршрутом — и четверо преследователей вставали за лежащей куклой, затыкающей
 * проход в клетку, хотя рядом был обход. Поэтому есть ВТОРОЕ поле — в обход
 * клеток, где стоит тело союзника (`nextStepAroundAllies`): им враг пользуется,
 * когда следующий шаг обычного поля ведёт в занятую клетку. Занятость меняется
 * каждый тик, поэтому поле обхода живёт один «такт занятия» (pass): сменился —
 * кэш обхода сброшен и считается заново. Обхода нет (проход единственный) —
 * STEP_NONE, и враг ждёт за союзником (ai.ts, onBodyBlock), а не лезет в него.
 *
 * Детерминизм (ADR-0002): обход — целочисленные массивы, порядок соседей
 * фиксирован (+x, +y, −x, −y), никакой случайности и floated-ключей.
 */
import type { MapSnapshot } from './types';
import { floorLowAt, isPassableCell, type CellBlocks } from './world';

/**
 * Направление шага — целое 0..3: 0 — +x (восток), 1 — +y (юг), 2 — −x, 3 — −y.
 * Именных констант направлений нет: потребитель не сравнивает их, а сразу
 * берёт смещение (stepDx/stepDy). STEP_NONE — пути нет.
 */
export const STEP_NONE = -1;

const STEP_DX: readonly number[] = [1, 0, -1, 0];
const STEP_DY: readonly number[] = [0, 1, 0, -1];

/** Смещение клетки за шаг по направлению 0..3: по x и по y (без аллокаций — горячий путь ИИ). */
export function stepDx(dir: number): number {
  return STEP_DX[dir] ?? 0;
}

export function stepDy(dir: number): number {
  return STEP_DY[dir] ?? 0;
}

/** Сколько разных целей держать в кэше: игрок, пара последних известных позиций. */
const CACHE_LIMIT = 8;

/** Недостижимая клетка в поле расстояний. */
const DIST_NONE = -1;

/** Закрытые двери с версией проходимости (doors.ts): поле живёт, пока версия та же. */
export interface VersionedBlocks extends CellBlocks {
  readonly version: number;
}

/**
 * Занятость клеток телами (SUMWOLF-47): 1 — в клетке стоит тело живого врага.
 * Индекс — та же формула, что у MapSnapshot.cells. Собирает состояние Рейда
 * один раз в тик (sim.ts, syncSolids): все враги тика видят одну карту занятия.
 */
export type Occupancy = Uint8Array;

/** Поле обхода: направление шага и расстояние до цели по клеткам. */
interface AroundField {
  /** Клетка цели, к которой посчитано, на текущем такте занятия; -1 — слот свободен. */
  key: number;
  readonly field: Int8Array;
  readonly dist: Int16Array;
}

export class PathFields {
  private readonly width: number;
  private readonly height: number;
  /** Очередь обхода и метки — переиспользуются, без аллокаций на расчёт. */
  private readonly queue: Int32Array;
  private readonly seen: Uint8Array;
  /** Расстояния обхода текущего расчёта (копируются в поле, которому они нужны). */
  private readonly dist: Int16Array;
  /** Кэш: клетка цели → поле и версия дверей, на которой оно посчитано. */
  private readonly cache = new Map<number, { version: number; field: Int8Array }>();
  /**
   * Кэш полей обхода — слоты с готовыми массивами: занятость меняется каждый
   * тик, и на новый массив на каждое поле симуляция не аллоцирует.
   */
  private readonly around: AroundField[] = [];
  private aroundPass = -1;
  private aroundNext = 0;

  constructor(
    private readonly map: MapSnapshot,
    private readonly doors: VersionedBlocks,
  ) {
    this.width = map.width;
    this.height = map.height;
    this.queue = new Int32Array(map.width * map.height);
    this.seen = new Uint8Array(map.width * map.height);
    this.dist = new Int16Array(map.width * map.height);
    for (let i = 0; i < CACHE_LIMIT; i++) {
      this.around.push({
        key: -1,
        field: new Int8Array(map.width * map.height),
        dist: new Int16Array(map.width * map.height),
      });
    }
  }

  /**
   * Направление шага из клетки (cx, cy) к цели в клетке (tx, ty): 0..3,
   * STEP_NONE — пути нет или клетка и есть цель. Клетки вне карты — пути нет.
   * Тела союзников поле не учитывает — для этого есть nextStepAroundAllies.
   */
  nextStep(cx: number, cy: number, tx: number, ty: number): number {
    if (
      cx < 0 || cy < 0 || tx < 0 || ty < 0 ||
      cx >= this.width || cy >= this.height || tx >= this.width || ty >= this.height
    ) {
      return STEP_NONE;
    }
    return this.field(tx, ty)[cy * this.width + cx] ?? STEP_NONE;
  }

  /** Поле пути к клетке цели: из кэша, пока версия дверей та же. */
  private field(tx: number, ty: number): Int8Array {
    const key = ty * this.width + tx;
    const version = this.doors.version;
    const hit = this.cache.get(key);
    if (hit !== undefined && hit.version === version) return hit.field;
    const field = new Int8Array(this.width * this.height);
    this.build(tx, ty, null, field);
    if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
    this.cache.set(key, { version, field });
    return field;
  }

  /**
   * Направление шага из клетки (cx, cy) к цели в клетке (tx, ty) В ОБХОД клеток,
   * занятых телами союзников (`occupied`, 1 — занята): 0..3; STEP_NONE —
   * обхода нет: остаётся только путь через занятую клетку, либо пути нет вовсе.
   * Тогда враг идёт по обычному полю и ждёт за союзником (ai.ts).
   *
   * `pass` — такт занятия (смена карты занятия): на другом такте кэш обхода
   * недействителен и считается заново. Клетка цели занятой быть не мешает —
   * враг идёт к стоящему там союзнику вплотную; не даёт только пройти сквозь
   * чужую. Враг, сам стоящий в занятой клетке (втроём в одной) и не достигший
   * цели, шагает к соседней свободной клетке, ближайшей к цели по расстоянию
   * обхода.
   *
   * Клетки вне карты — пути нет.
   */
  nextStepAroundAllies(
    cx: number,
    cy: number,
    tx: number,
    ty: number,
    occupied: Occupancy,
    pass: number,
  ): number {
    if (
      cx < 0 || cy < 0 || tx < 0 || ty < 0 ||
      cx >= this.width || cy >= this.height || tx >= this.width || ty >= this.height
    ) {
      return STEP_NONE;
    }
    const slot = this.aroundField(tx, ty, occupied, pass);
    const from = cy * this.width + cx;
    const dir = slot.field[from] ?? STEP_NONE;
    if (dir !== STEP_NONE) return dir;
    // Обход достиг клетки — цель достигнута (клетка цели либо сосед клетки-стены).
    if ((slot.dist[from] ?? DIST_NONE) >= 0) return STEP_NONE;
    if ((occupied[from] ?? 0) !== 1) return STEP_NONE;
    // Своя клетка занята союзником — обхода в неё не было: выбрать свободного
    // соседа с наименьшим расстоянием до цели (при равенстве — первый по порядку
    // направлений). Сосед-цель занятостью не считается.
    let best = STEP_NONE;
    let bestDist = DIST_NONE;
    const floor = floorLowAt(this.map, cx, cy);
    for (let d = 0; d < 4; d++) {
      const nx = cx + (STEP_DX[d] ?? 0);
      const ny = cy + (STEP_DY[d] ?? 0);
      if (nx < 0 || ny < 0 || nx >= this.width || ny >= this.height) continue;
      // Сосед достижим по полю, но с этой клетки в него не ступить (перепад,
      // ADR-0008 п. 6) — не вариант: тело стояло бы у ступени-стены.
      if (!isPassableCell(this.map, nx, ny, floor, this.doors)) continue;
      const cell = ny * this.width + nx;
      if (cell !== ty * this.width + tx && (occupied[cell] ?? 0) === 1) continue;
      const reach = slot.dist[cell] ?? DIST_NONE;
      if (reach === DIST_NONE || (bestDist !== DIST_NONE && reach >= bestDist)) continue;
      best = d;
      bestDist = reach;
    }
    return best;
  }

  /** Поле обхода к клетке цели на этом такте занятия: из слотов, иначе пересчёт. */
  private aroundField(tx: number, ty: number, occupied: Occupancy, pass: number): AroundField {
    const key = ty * this.width + tx;
    if (pass !== this.aroundPass) {
      this.aroundPass = pass;
      for (const slot of this.around) slot.key = -1;
      this.aroundNext = 0;
    }
    for (const slot of this.around) {
      if (slot.key === key) return slot;
    }
    // Свободный слот, иначе старейший по кругу: массивы переиспользуются.
    let target: AroundField | null = null;
    for (const slot of this.around) {
      if (slot.key === -1) {
        target = slot;
        break;
      }
    }
    if (target === null) {
      target = this.around[this.aroundNext] ?? null;
      this.aroundNext = (this.aroundNext + 1) % this.around.length;
    }
    if (target === null) throw new Error('PathFields: нет слота для поля обхода');
    target.key = key;
    this.build(tx, ty, occupied, target.field);
    target.dist.set(this.dist);
    return target;
  }

  /**
   * Обход в ширину от клетки цели (по `this.dist` — расстояния): направление
   * шага — назад к цели. `occupied` — занятые союзниками клетки (обход
   * невозможен), null — тел нет.
   *
   * Ребро — правило Ступени (ADR-0008 п. 6) без кромки падения (SUMWOLF-315):
   * сосед достигается из клетки, если он проходим для тела на полу этой клетки
   * (isPassableCell, строгий спуск — world.ts). Пол клетки-кандидата — её
   * НИЗШИЙ край (floorLowAt; плоская клетка — floorHAt бит в бит): вдоль рампы
   * с подъёмом на клетку ≤ Ступени соседние края всегда в пороге — рампа
   * проходима геометрией (ADR-0011 §Б.2). Правило симметрично, обход из цели
   * даёт то же поле, что и в цель.
   *
   * Цель в стене — и в любой клетке, куда нельзя встать (окно, парапет, узкий
   * просвет): встать на неё нельзя, путь ведёт в ближайшую достижимую
   * соседнюю клетку — обход начинается с её соседей.
   */
  private build(tx: number, ty: number, occupied: Occupancy | null, field: Int8Array): void {
    const width = this.width;
    field.fill(STEP_NONE);
    this.dist.fill(DIST_NONE);
    this.seen.fill(0);
    const queue = this.queue;
    const dist = this.dist;
    const target = ty * width + tx;
    let head = 0;
    let tail = 0;
    if (isPassableCell(this.map, tx, ty, floorLowAt(this.map, tx, ty), this.doors)) {
      this.seen[target] = 1;
      dist[target] = 0;
      queue[tail++] = target;
    } else {
      for (let dir = 0; dir < 4; dir++) {
        const nx = tx + (STEP_DX[dir] ?? 0);
        const ny = ty + (STEP_DY[dir] ?? 0);
        if (nx < 0 || ny < 0 || nx >= width || ny >= this.height) continue;
        const cell = ny * width + nx;
        if (this.seen[cell] === 1 || !isPassableCell(this.map, nx, ny, floorLowAt(this.map, nx, ny), this.doors)) continue;
        this.seen[cell] = 1;
        // Сосед стены-цели — сам цель: из него шага нет.
        field[cell] = STEP_NONE;
        dist[cell] = 0;
        queue[tail++] = cell;
      }
    }
    while (head < tail) {
      const cell = queue[head++];
      if (cell === undefined) break;
      const cx = cell % width;
      const cy = (cell - cx) / width;
      const reach = (dist[cell] ?? 0) + 1;
      const floor = floorLowAt(this.map, cx, cy);
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + (STEP_DX[dir] ?? 0);
        const ny = cy + (STEP_DY[dir] ?? 0);
        if (nx < 0 || ny < 0 || nx >= width || ny >= this.height) continue;
        const next = ny * width + nx;
        if (this.seen[next] === 1 || !isPassableCell(this.map, nx, ny, floor, this.doors)) continue;
        if (occupied !== null && (occupied[next] ?? 0) === 1) {
          // Занято союзником: помечена просмотренной — обход в неё не зайдёт,
          // даже более длинный.
          this.seen[next] = 1;
          continue;
        }
        this.seen[next] = 1;
        dist[next] = reach;
        // Шаг из next назад к cell: противоположный к направлению обхода.
        field[next] = (dir + 2) % 4;
        queue[tail++] = next;
      }
    }
  }
}
