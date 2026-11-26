/**
 * Состояние Рейда — всё, чем владеет sim, и его сборка из данных (SUMWOLF-10).
 *
 * Ядро симуляции — функциональное: состояние (SimState) — один изменяемый
 * объект, системы (ai.ts, boss.ts, combat.ts, player.ts, weapons.ts,
 * arsenal.ts, perseus.ts) — функции над ним.
 * Класс Sim (sim.ts) — тонкая оболочка: очередь команд, аккумулятор времени,
 * снапшот. Поэтому смоуки работают с ядром напрямую и без команд-читов:
 * создали состояние (createSimState), шагают (stepSim) и зовут те же системы,
 * что и сам sim, — например, урон врагу (combat.ts) для сценария альт-килла.
 *
 * ИГРА собирает Рейд из createRaidMap() (data/raid-map.ts). Та же форма данных
 * у фикстуры world.ts (STUB_RAID) — для смоуков без авторской карты.
 *
 * Детерминизм (ADR-0002): состояние — плоские данные и сид Рейда; ни времени,
 * ни DOM, ни Math.random. Порядок сборки фиксирован: игрок, затем сущности по
 * записям данных — id с единицы, rng отдаёт одно число на сущность.
 */
import type { EntitySnapshot, MapSnapshot, PlayerSnapshot, RaidOutcome, Snapshot } from './types';
import type { Body } from './collision';
import { isFree } from './collision';
import { makeRng, type Rng } from './rng';
import { RaidDoors } from './doors';
import { EventLog } from './events';
import { PathFields } from './path';
import { lineClear } from './rays';
import { spawnEntities, toEntitySnapshot, type EntityState, type PuppetWaveId } from './entities';
import { createRaidMap } from './data/raid-map';
import { TIMER } from './data/stats';
import { TICK_HZ } from './tick';
import type { AiContext } from './ai';
import { raiseAlarm, damagePlayer, type PuppeteerDeathCause } from './combat';
import {
  onEnemyDamaged as puppetOnDamaged,
  onEnemyKilled as puppetOnKilled,
  slaveShieldPct,
} from './boss';
import { arsenalSnapshot } from './arsenal';
import { perseusSnapshotFields, type ProjectileState } from './perseus';
import { classDetectionPct, createPlayer, findEvacPoint, type PlayerState } from './player';
import { EVAC_SPRITE_KEY, isBlockedCell, type EvacPos, type RaidDataWithEvacPos } from './world';

/**
 * Состояние Рейда. Расширяет AiContext: враги спрашивают мир через те же
 * функции (луч, путь, урон, тревога), что перечислены в ai.ts.
 */
export interface SimState extends AiContext {
  /** Сид Рейда: он же задаёт сдвиги фаз, патруль и разброс врагов. */
  readonly seed: number;
  /** Номер тика: 0 до первого шага. */
  tick: number;
  readonly map: MapSnapshot;
  readonly doors: RaidDoors;
  readonly player: PlayerState;
  /** Все сущности Рейда по возрастанию id; порядок не меняется за Рейд. */
  readonly entities: EntityState[];
  /**
   * Снаряды в полёте («Шар» Персея, perseus.ts). В снапшот попадают списком
   * Snapshot.projectiles (контракт types.ts, ADR-0004 п. 18): id, позиция и
   * ключ спрайта; скорость и урон — внутреннее состояние sim.
   */
  readonly projectiles: ProjectileState[];
  /** Твёрдые тела текущего тика: оперативник и живые враги. Массив переиспользуется. */
  readonly solids: Body[];
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  readonly rng: Rng;
  /** Журнал событий sim → ui / audio / render. */
  readonly events: EventLog;
  /** Позиция Точки эвакуации, центр в клетках. Без неё Рейд не стартует (createSimState). */
  readonly evac: EvacPos;
  /**
   * Исход Рейда (A-4): появляется, когда Рейд закончен, и держится до конца
   * снапшотов. undefined — Рейд идёт. С этого тика мир замерает: команды не
   * принимаются, время не идёт — финальный снимок стабилен.
   */
  outcome: RaidOutcome | undefined;
  /**
   * Кукловод Рейда; null — в данных его нет (фикстуры смоуков: «тихий» Рейд
   * без врагов). Больше одного — ошибка старта (createSimState): цель одна,
   * а гибель «лишнего» этап Рейда не открывает.
   */
  readonly boss: EntityState | null;
  /**
   * Пост Кукловода — точка его спавна (центр в клетках): от неё считается
   * поводок PUPPETEER.leashRadiusCells (ai.ts). Хранится состоянием и не
   * следует за Кукловодом. null — Кукловода в Рейде нет.
   */
  readonly puppeteerPost: { x: number; y: number } | null;
  /** Волны, получившие приказ (GLOSSARY «Волна кукол»); после гибели Кукловода не растёт. */
  readonly wavesOrdered: Set<PuppetWaveId>;
  /** Был ли урон Кукловоду — триггер волны 1 (спека §6.3). */
  bossDamaged: boolean;
  /** Кукловод погиб: Точка эвакуации открыта, волны больше не активируются. */
  bossDead: boolean;
  /** Щит рабов, % (boss.ts) — читает combat.ts при уроне Кукловоду. */
  slaveShieldPct(): number;
  /** Хук combat.ts: враг получил урон и выжил. */
  onEnemyDamaged(target: EntityState): void;
  /** Хук combat.ts: враг погиб; cause — путь гибели Кукловода. */
  onEnemyKilled(target: EntityState, cause: PuppeteerDeathCause): void;
}

/**
 * Собрать Рейд: мир из данных, оперативник в Точке входа, сущности по записям.
 * Ошибка данных роняет старт исключением (spawnEntities, RaidDoors), а не
 * подменяется: повторяемость важнее «тихо починить».
 *
 * Валидации Рейда целиком (SUMWOLF-48), кроме записей спавна (spawnEntities):
 *  - Кукловод не больше одного; ни одного — Рейд без цели, допустим для
 *    фикстур смоуков (boss = null, этап 'evacuate' недостижим);
 *  - Точка эвакуации есть, и её позиция проходима (evacPosition).
 *
 * Класс оперативника — третий аргумент (ADR-0006): входит один раз, при
 * создании Рейда; '' — Рейд без класса. Неизвестный id роняет старт
 * (createPlayer), а не подменяется.
 */
export function createSimState(seed: number, raid: RaidDataWithEvacPos = createRaidMap(), classId: string = ''): SimState {
  const map = raid.map;
  const doors = new RaidDoors(raid.doors, map);
  const rng = makeRng(seed);
  const paths = new PathFields(map, doors);
  const player = createPlayer(raid.playerSpawn, classId);
  if (!isFree(map, player.x, player.y, player.radius, [], null, doors)) {
    throw new Error(`Точка входа оперативника занята стеной или дверью: (${player.x}, ${player.y})`);
  }
  const solids: Body[] = [player];
  const entities = spawnEntities(raid.spawns, map, solids, rng, doors);
  const puppeteers = entities.filter((e) => e.kind === 'puppeteer');
  if (puppeteers.length > 1) {
    throw new Error(`Кукловодов в данных Рейда ${puppeteers.length} — допустим только один`);
  }
  const evac = evacPosition(raid, map, doors);

  const state: SimState = {
    seed,
    tick: 0,
    map,
    doors,
    player,
    entities,
    projectiles: [],
    solids,
    rng,
    events: new EventLog(),
    evac,
    outcome: undefined,
    boss: puppeteers[0] ?? null,
    puppeteerPost: puppeteers[0] !== undefined ? { x: puppeteers[0].x, y: puppeteers[0].y } : null,
    wavesOrdered: new Set<PuppetWaveId>(),
    bossDamaged: false,
    bossDead: false,
    get playerX(): number {
      return player.x;
    },
    get playerY(): number {
      return player.y;
    },
    playerDetectionPct: classDetectionPct(player.classId),
    lineOfSightToPlayer: (x, y) => lineClear(map, doors, x, y, player.x, player.y),
    nextStep: (cx, cy, tx, ty) => paths.nextStep(cx, cy, tx, ty),
    hitPlayer: (damage, ignoresArmor) => {
      damagePlayer(state, damage, ignoresArmor);
    },
    raiseAlarm: (source) => {
      raiseAlarm(state, source);
    },
    slaveShieldPct: () => slaveShieldPct(state),
    onEnemyDamaged: (target) => {
      puppetOnDamaged(state, target);
    },
    onEnemyKilled: (target, cause) => {
      puppetOnKilled(state, target, cause);
    },
  };
  return state;
}

/**
 * Позиция Точки эвакуации — центр в клетках.
 *
 * ПЕРЕХОДНО (ADR-0004 п. 14, world.ts RaidDataWithEvacPos): позиция — поле
 * данных evacPos; пока его нет у всех данных, берётся запись сцены с ключом
 * EVAC_SPRITE_KEY (прежнее правило).
 *
 * Ошибка данных роняет старт: Точки нет вовсе; evacPos вне карты, в стене или
 * в ячейке двери; evacPos и запись сцены называют разные точки (знак в кадре
 * обязан стоять там, куда идёт оперативник).
 */
function evacPosition(raid: RaidDataWithEvacPos, map: MapSnapshot, doors: RaidDoors): EvacPos {
  const byKey = findEvacPoint(raid.spawns);
  const pos = raid.evacPos;
  if (pos === undefined) {
    if (byKey === null) {
      throw new Error(
        `В данных Рейда нет Точки эвакуации: нужно поле evacPos { x, y } либо запись сцены ${EVAC_SPRITE_KEY}`,
      );
    }
    return byKey;
  }
  if (isBlockedCell(map, Math.floor(pos.x), Math.floor(pos.y), doors)) {
    throw new Error(`Точка эвакуации evacPos (${pos.x}, ${pos.y}) вне карты, в стене или в ячейке двери`);
  }
  if (byKey !== null && (byKey.x !== pos.x || byKey.y !== pos.y)) {
    throw new Error(
      `Точка эвакуации: evacPos (${pos.x}, ${pos.y}) и запись сцены ${EVAC_SPRITE_KEY} (${byKey.x}, ${byKey.y}) называют разные точки`,
    );
  }
  return { x: pos.x, y: pos.y };
}

/** Остаток Таймера необратимости на тике: целые мс, не меньше нуля (контракт). */
export function remainMsAt(tick: number): number {
  return Math.round((Math.max(0, TIMER.totalTicks - tick) * 1000) / TICK_HZ);
}

/**
 * Свежий иммутабельный снапшот для render/audio/ui (контракт — types.ts).
 *
 * Всё, что меняется, копируется: сущности, игрок, двери, события. Единственное
 * общее место — карта: она неизменяема за Рейд, и адаптер движка опознаёт её
 * по ссылочному равенству, чтобы не пересобирать мир на каждом кадре.
 *
 * Сущности идут по возрастанию id, убранные с карты в список не попадают —
 * порядок стабилен от кадра к кадру.
 */
export function snapshotOf(s: SimState): Snapshot {
  const tick = s.tick;
  const entities: EntitySnapshot[] = [];
  for (const e of s.entities) {
    if (!e.removed) entities.push(toEntitySnapshot(e, tick));
  }
  const snap: {
    -readonly [K in keyof Snapshot]: Snapshot[K];
  } = {
    tick,
    map: s.map,
    doors: s.doors.toSnapshots(tick),
    entities,
    projectiles: [], // снаряды в полёте — заглушка до выдачи (SUMWOLF-5)
    player: playerSnapshotOf(s, tick),
    events: s.events.inWindow(tick),
    secretsFound: 0, // секреты — SUMWOLF-9
    secretsTotal: 0,
    stage: s.bossDead ? 'evacuate' : 'hunt', // Этап Рейда (контракт 9e96107)
    timerRemainMs: remainMsAt(tick),
    timerTotalMs: TIMER.totalMs,
  };
  if (s.outcome !== undefined) snap.outcome = s.outcome;
  return snap;
}

/**
 * Оперативник в снапшоте. Активный ствол, патроны и весь Арсенал — из
 * arsenal.ts (weaponId первичен, слот — производное). Блок Оператора (Схема,
 * Отказ, ход пересборки) выдаётся ТОЛЬКО у Оператора и всегда вместе —
 * контракт types.ts; у остальных класса-поля в снимке нет.
 */
function playerSnapshotOf(s: SimState, tick: number): PlayerSnapshot {
  const p = s.player;
  const player: { -readonly [K in keyof PlayerSnapshot]: PlayerSnapshot[K] } = {
    x: p.x,
    y: p.y,
    angle: p.angle,
    classId: p.classId,
    hp: p.hp,
    maxHp: p.maxHp,
    resource: p.resource,
    resourceMax: p.resourceMax,
    ...arsenalSnapshot(p.arsenal),
    passTiers: [...p.passTiers], // пропуска — SUMWOLF-9
    passIds: [...p.passIds], // устаревшее: всегда пусто
    kills: p.kills,
  };
  const perseus = p.arsenal.perseus;
  if (perseus !== null) {
    const fields = perseusSnapshotFields(perseus, tick);
    player.schemeId = fields.schemeId;
    player.perseusJammed = fields.perseusJammed;
    if (fields.schemeProgress !== undefined) player.schemeProgress = fields.schemeProgress;
  }
  return player;
}

