/**
 * Детерминированная симуляция (ADR-0002): fixed timestep 60 Гц, независимая
 * от rAF. В src/sim ЗАПРЕЩЕНЫ Math.random(), Date.now(), обращение к DOM —
 * случайность только через makeRng(сид) из ./rng: сид Рейда задаёт сдвиги фаз
 * анимаций и маршруты врагов (ai.ts); позже через него же пойдут ИИ и разброс
 * урона.
 *
 * Команды входят через интерфейс CommandSink (контракт net): Sim — терминальное
 * звено, apply() кладёт команду в очередь, применение — на границе тика в
 * порядке прибытия. Это гранулярность детерминизма: в коопе время прихода
 * команды по сети не влияет на результат — важен только тик.
 *
 * Порядок тика фиксирован, от него зависит детерминизм:
 *  1. команды → намерения и разовые действия оперативника;
 *  2. оперативник: поворот, шаг;
 *  3. сущности по возрастанию id: решение ИИ, шаг, анимация.
 *
 * Наружу — только getSnapshot(): свежие объекты без ссылок на состояние sim.
 * Модули: collision.ts (геометрия), entities.ts (состояние и анимация),
 * ai.ts (заглушка поведения), world.ts (карта-заглушка).
 */
import type { Command, IntentDir } from './commands';
import type { CommandSink } from '../net/sink';
import type { EntitySnapshot, Snapshot } from './types';
import { TICK_HZ } from './tick';
import { makeRng, type Rng } from './rng';
import { PLAYER_SPAWN, STUB_MAP, STUB_SPAWNS } from './world';
import { BODY_RADIUS, MOVED_NONE, MOVED_XY, isFree, slide, type Body } from './collision';
import {
  isSolidBody,
  spawnEntities,
  startAnim,
  toEntitySnapshot,
  type EntityState,
} from './entities';
import { wanderBlocked, wanderSlid, wanderStep } from './ai';

/** Частота тиков симуляции — из листового модуля tick.ts (A-7); здесь только переэкспорт. */
export { TICK_HZ } from './tick';
/** Длительность тика, мс (float — аккумулятор компенсирует дробную часть). */
export const TICK_MS = 1000 / TICK_HZ;
/** Длительность тика, сек — единица для скоростей «в секунду». */
const TICK_SEC = 1 / TICK_HZ;

/**
 * Скорость и поворот оперативника — ЗАГЛУШКИ [К] с SUMWOLF-1: скорость класса
 * и чувствительность задаёт game-designer (data/stats.ts), SUMWOLF-6.
 */
const MOVE_SPEED = 3; // клетки/сек
const TURN_SPEED = Math.PI * 1.5; // рад/сек

/**
 * Таймер необратимости Рейда. ЗАГЛУШКА [К]: ~12 игровых минут по SPEC до спеки
 * game-designer (data/stats.ts). Таймер принадлежит Рейду, а не оперативнику:
 * отсчёт идёт тиками от старта sim. Истечение = провал Рейда и Деградация —
 * SUMWOLF-11; пока остаток просто замирает на нуле.
 *
 * Обе величины — целые миллисекунды из номера тика по формуле контракта
 * снапшота (types.ts, Snapshot.timerRemainMs): Math.round(тики * 1000 / 60).
 * Дробные миллисекунды не копятся: остаток — чистая функция тика.
 */
const TIMER_TOTAL_TICKS = 12 * 60 * TICK_HZ;
const TIMER_TOTAL_MS = Math.round(TIMER_TOTAL_TICKS * 1000 / TICK_HZ);

/** Остаток Таймера необратимости на тике: целые мс, не меньше нуля. */
function remainMsAt(tick: number): number {
  return Math.round(Math.max(0, TIMER_TOTAL_TICKS - tick) * 1000 / TICK_HZ);
}

/**
 * Старт оперативника — ЗАГЛУШКИ, а не баланс [К]. Классов и арсенала как систем
 * ещё нет (бой и оружие — SUMWOLF-5, классы — SUMWOLF-6): словари заведёт
 * content (src/sim/data), числа — game-designer (data/stats.ts). Сим выдаёт
 * эти значения честно и целиком, чтобы снапшот был полным; системы их заменят.
 */
const PLAYER_START = {
  /** Класс не выбран: экран выбора класса — SUMWOLF-7, словарь классов — data. */
  classId: '',
  hp: 100,
  maxHp: 100,
  /** Ресурс класса (Щит Сил, Заряды Адреналина, …): без класса — ноль. */
  resource: 0,
  resourceMax: 0,
  /** Id ствола в словаре арсенала; пока ствол известен только по слоту. */
  weaponId: '',
  /** Стартовый пистолет «Судья»: обойма на 5 выстрелов (канон, гл. 3 «Арсенал»). */
  ammo: 5,
  /** null — бесконечный боезапас стартового пистолета (GLOSSARY «Арсенал»). */
  ammoReserve: null,
} as const;

/** Оперативник МИСП — внутреннее состояние. Мутирует только sim. */
interface PlayerState extends Body {
  angle: number;
  moveIntent: IntentDir;
  turnIntent: IntentDir;
  weaponSlot: number;
  readonly classId: string;
  hp: number;
  readonly maxHp: number;
  resource: number;
  readonly resourceMax: number;
  readonly weaponId: string;
  ammo: number;
  ammoReserve: number | null;
  /** Собранные ключи-пропуска МИСП, id ярусов (SUMWOLF-9). */
  readonly passIds: string[];
  /**
   * Собранные ключи-пропуска МИСП — ЯРУСЫ (SUMWOLF-36; выдача с системой
   * пропусков SUMWOLF-9). passIds — устаревшее поле, навсегда пустое.
   */
  readonly passTiers: number[];
  kills: number;
}

function createPlayer(): PlayerState {
  return {
    x: PLAYER_SPAWN.x,
    y: PLAYER_SPAWN.y,
    radius: BODY_RADIUS,
    angle: PLAYER_SPAWN.angle,
    moveIntent: 0,
    turnIntent: 0,
    weaponSlot: 1, // стартовый пистолет (слот 2 арсенала [game])
    classId: PLAYER_START.classId,
    hp: PLAYER_START.hp,
    maxHp: PLAYER_START.maxHp,
    resource: PLAYER_START.resource,
    resourceMax: PLAYER_START.resourceMax,
    weaponId: PLAYER_START.weaponId,
    ammo: PLAYER_START.ammo,
    ammoReserve: PLAYER_START.ammoReserve,
    passIds: [],
    passTiers: [],
    kills: 0,
  };
}

export class Sim implements CommandSink {
  /** Сид Рейда (ADR-0002: фиксирован для повторяемости). */
  readonly seed: number;

  private tick = 0;
  private accMs = 0;
  private readonly pending: Command[] = [];
  private readonly map = STUB_MAP;
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  private readonly rng: Rng;
  private readonly player: PlayerState;
  /** Все сущности Рейда по возрастанию id; порядок не меняется за Рейд. */
  private readonly entities: EntityState[];
  /** Твёрдые тела текущего тика: оперативник и живые враги. Массив переиспользуется. */
  private readonly solids: Body[] = [];

  constructor(seed: number) {
    this.seed = seed;
    this.rng = makeRng(seed);
    this.player = createPlayer();
    const p = this.player;
    if (!isFree(this.map, p.x, p.y, p.radius, [])) {
      throw new Error(`Точка входа оперативника занята стеной: (${p.x}, ${p.y})`);
    }
    this.solids.push(p);
    this.entities = spawnEntities(STUB_SPAWNS, this.map, this.solids, this.rng);
  }

  /** CommandSink: точка входа команд. Немедленный приём, применение — на тике. */
  apply(cmd: Command): void {
    this.pending.push(cmd);
  }

  /**
   * Продвижение времени: накапливает реальный dt и выполняет целое число
   * тиков по 1/60 с. Детерминизм: одно и то же число тиков + одна и та же
   * очередь команд → одно и то же состояние. Дробный остаток живёт в
   * аккумуляторе, а не выбрасывается и на состояние не влияет.
   */
  update(dtMs: number): void {
    this.accMs += dtMs;
    while (this.accMs >= TICK_MS) {
      this.accMs -= TICK_MS;
      this.step();
    }
  }

  /**
   * Свежий иммутабельный снапшот для render/audio/ui.
   *
   * Всё, что меняется, копируется: сущности, игрок, пропуска, двери. Единственное
   * общее место — карта: она неизменяема за Рейд, и адаптер движка опознаёт её
   * по ссылочному равенству, чтобы не пересобирать мир на каждом кадре.
   *
   * Сущности идут по возрастанию id, убранные с карты в список не попадают —
   * порядок стабилен от кадра к кадру. Дверей в Рейде пока нет (SUMWOLF-9).
   */
  getSnapshot(): Snapshot {
    const tick = this.tick;
    const p = this.player;
    const entities: EntitySnapshot[] = [];
    for (const e of this.entities) {
      if (!e.removed) entities.push(toEntitySnapshot(e, tick));
    }
    return {
      tick,
      map: this.map,
      doors: [],
      entities,
      player: {
        x: p.x,
        y: p.y,
        angle: p.angle,
        weaponSlot: p.weaponSlot,
        classId: p.classId,
        hp: p.hp,
        maxHp: p.maxHp,
        resource: p.resource,
        resourceMax: p.resourceMax,
        weaponId: p.weaponId,
        ammo: p.ammo,
        ammoReserve: p.ammoReserve,
        // ЗАГЛУШКИ обязательных полей (контракты SUMWOLF-36): системы, которые
        // их наполнят, ещё не построены. Значения названы у полей в types.ts.
        weapons: [], // арсенал — SUMWOLF-5
        passTiers: [...p.passTiers], // пропуска — SUMWOLF-9
        passIds: [...p.passIds], // устаревшее: всегда пусто
        kills: p.kills,
      },
      events: [], // журнал событий — с первой системой, которая их создаёт
      secretsFound: 0, // секреты — SUMWOLF-9
      secretsTotal: 0,
      timerRemainMs: remainMsAt(tick),
      timerTotalMs: TIMER_TOTAL_MS,
      // ЗАГЛУШКА этапа Рейда (Snapshot.stage, ADR-0004 п. 14): цель Рейда ещё
      // не построена — всегда 'hunt'.
      stage: 'hunt',
    };
  }

  private step(): void {
    for (const cmd of this.pending) this.handleCommand(cmd);
    this.pending.length = 0;

    this.syncSolids();

    const p = this.player;
    p.angle += p.turnIntent * TURN_SPEED * TICK_SEC;
    if (p.moveIntent !== 0) {
      const dist = p.moveIntent * MOVE_SPEED * TICK_SEC;
      slide(p, Math.cos(p.angle) * dist, Math.sin(p.angle) * dist, this.map, this.solids);
    }

    // Порядок фиксирован: от него зависит, кто кому мешает и кто что берёт из rng.
    for (const e of this.entities) this.stepEntity(e);

    this.tick++;
  }

  /** Твёрдые тела тика: оперативник и живые враги. Предметы и убитые не мешают. */
  private syncSolids(): void {
    const solids = this.solids;
    solids.length = 0;
    solids.push(this.player);
    for (const e of this.entities) {
      if (isSolidBody(e)) solids.push(e);
    }
  }

  /** Тик сущности: решение, шаг, анимация. Убитый не ходит, убранный не существует. */
  private stepEntity(e: EntityState): void {
    if (e.dead || e.removed) return;
    const w = e.wander;
    if (!w || !wanderStep(w, this.rng)) {
      startAnim(e, 'idle', this.tick);
      return;
    }
    e.angle = w.heading;
    const dist = e.speed * TICK_SEC;
    const moved = slide(e, Math.cos(e.angle) * dist, Math.sin(e.angle) * dist, this.map, this.solids);
    if (moved === MOVED_NONE) {
      wanderBlocked(w, this.rng);
      startAnim(e, 'idle', this.tick);
      return;
    }
    if (moved !== MOVED_XY) {
      wanderSlid(w, moved);
      e.angle = w.heading;
    }
    startAnim(e, 'walk', this.tick);
  }

  private handleCommand(cmd: Command): void {
    switch (cmd.kind) {
      case 'move':
        this.player.moveIntent = cmd.dir;
        break;
      case 'turn':
        this.player.turnIntent = cmd.dir;
        break;
      case 'use':
        this.use();
        break;
      case 'fire':
        this.fire();
        break;
      case 'switch':
        this.switchWeapon();
        break;
    }
  }

  /** Заглушки SUMWOLF-5 (бой) и SUMWOLF-9 (двери, подбор) — фиксируют точки роста. */
  private use(): void {}

  private fire(): void {}

  private switchWeapon(): void {
    const slots = 6; // арсенал [game]: 6+ слотов (GLOSSARY)
    this.player.weaponSlot = (this.player.weaponSlot + 1) % slots;
  }
}
