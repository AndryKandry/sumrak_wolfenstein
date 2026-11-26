/**
 * Состояние Рейда — всё, чем владеет sim, и его сборка из данных (SUMWOLF-10).
 *
 * Ядро симуляции — функциональное: состояние (SimState) — один изменяемый
 * объект, системы (ai.ts, boss.ts, combat.ts, player.ts, weapons.ts,
 * arsenal.ts, perseus.ts, abilities.ts, fields.ts) — функции над ним.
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
 * записям данных — id с единицы, rng отдаёт одно число на сущность, — затем
 * Точка эвакуации (ставит sim, rng не читает). Силовые поля Инженера —
 * единственные сущности, появляющиеся в бою: их id продолжает ряд (nextEntityId).
 *
 * ДВА СПИСКА ПРЕГРАД. Оперативник и его оружие читают doors (двери); враги —
 * blockers (те же двери + Силовые поля Инженера, fields.ts). Поле непроходимо
 * и непрозрачно врагам и прозрачно своим (контракт вида, types.ts, A-5) —
 * один список на всех этого не выражает.
 */
import type { EntitySnapshot, MapSnapshot, PlayerSnapshot, RaidOutcome, Snapshot } from './types';
import type { Body } from './collision';
import { BODY_RADIUS, isFree } from './collision';
import { makeRng, type Rng } from './rng';
import { RaidDoors } from './doors';
import { EventLog } from './events';
import { PathFields } from './path';
import { lineClear } from './rays';
import {
  createEvacPoint,
  spawnEntities,
  toEntitySnapshot,
  type EntityState,
  type EntitySpawn,
  type ItemSpawn,
  type PuppetWaveId,
} from './entities';
import { AURA, TIMER } from './data/stats';
import { createRaidMap } from './data/raid-map';
import { gainAdrenalineOnKill, inAura } from './abilities';
import { EnemyBlocks, absorbFieldAt, fieldBetween } from './fields';
import { TICK_HZ } from './tick';
import type { AiContext } from './ai';
import { raiseAlarm, damagePlayer, type PuppeteerDeathCause } from './combat';
import {
  onEnemyDamaged as puppetOnDamaged,
  onEnemyKilled as puppetOnKilled,
  slaveShieldPct,
} from './boss';
import { arsenalSnapshot, PERSEUS_ACTIVE } from './arsenal';
import { perseusSnapshotFields, toProjectileSnapshots, type ProjectileState } from './perseus';
import {
  classDetectionPct,
  createPlayer,
  evacPointSpriteKey,
  EVAC_POINT_CLOSED_KEY,
  EVAC_POINT_OPEN_KEY,
  type PlayerState,
} from './player';
import type { RaidDataWithEvacPos } from './world';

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
  /**
   * Мир глазами врага (AiContext.blockers): закрытые двери и Силовые поля
   * Инженера. Оперативнику и его оружию поля прозрачны — они читают doors.
   * Поля пути (path.ts) считаются по версии этого списка.
   */
  readonly blockers: EnemyBlocks;
  readonly player: PlayerState;
  /**
   * Все сущности Рейда по возрастанию id; порядок не меняется за Рейд.
   * Силовое поле Инженера ставится в бой (fields.ts) — в конец списка.
   */
  readonly entities: EntityState[];
  /**
   * Следующий id сущности: вслед за последней сущностью данных (Точка
   * эвакуации — последняя). Растёт на единицу с каждым Силовым полем; rng не
   * читает — тот же сид и те же команды дают те же id (ADR-0002).
   */
  nextEntityId: number;
  /**
   * Снаряды в полёте («Шар» Персея, perseus.ts). В снапшот попадают списком
   * Snapshot.projectiles (контракт types.ts, ADR-0004 п. 18): id, позиция и
   * ключ спрайта (toProjectileSnapshots); скорость и урон — внутреннее
   * состояние sim. Порядок — по возрастанию id.
   */
  readonly projectiles: ProjectileState[];
  /**
   * Следующий id снаряда (контракт ProjectileSnapshot.id: уникальный за Рейд,
   * растёт). Счётчик — состояние Рейда: тот же сид и те же команды дают те же
   * id на тех же тиках (ADR-0002); rng он не читает. С id сущностей не
   * сравнивается.
   */
  nextProjectileId: number;
  /** Твёрдые тела текущего тика: оперативник и живые враги. Массив переиспользуется. */
  readonly solids: Body[];
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  readonly rng: Rng;
  /** Журнал событий sim → ui / audio / render. */
  readonly events: EventLog;
  /**
   * Сущность Точки эвакуации — одна на Рейд (ADR-0004 п. 14). Позиция Точки —
   * позиция сущности (она не двигается); ключ спрайта в снимке называет Этап
   * Рейда (player.ts, evacPointSpriteKey). Ставит sim при сборке
   * (placeEvacPoint); без неё Рейд не стартует.
   */
  readonly evacPoint: EntityState;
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
  /**
   * Хук combat.ts: враг погиб; cause — путь гибели Кукловода. Последствия —
   * логово (boss.ts) и Заряд Адреналина Штурмовика за килл вблизи (abilities.ts).
   */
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
 *  - Точка эвакуации есть, и её позиция проходима (placeEvacPoint).
 *
 * Класс оперативника — третий аргумент (ADR-0006): входит один раз, при
 * создании Рейда; '' — Рейд без класса. Неизвестный id роняет старт
 * (createPlayer), а не подменяется.
 */
export function createSimState(seed: number, raid: RaidDataWithEvacPos = createRaidMap(), classId: string = ''): SimState {
  const map = raid.map;
  const doors = new RaidDoors(raid.doors, map);
  const blockers = new EnemyBlocks(map, doors);
  const rng = makeRng(seed);
  const paths = new PathFields(map, blockers);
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
  // После всех записей спавна: id данных и их сдвиги фаз из rng не сдвигаются.
  const evacPoint = placeEvacPoint(raid, map, doors, entities, solids);

  const state: SimState = {
    seed,
    tick: 0,
    map,
    doors,
    blockers,
    player,
    entities,
    // Точка эвакуации уже в списке: её id — последний из данных.
    nextEntityId: entities.length + 1,
    projectiles: [],
    nextProjectileId: 1,
    solids,
    rng,
    events: new EventLog(),
    evacPoint,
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
    // Стены и закрытые двери — лучом; Силовое поле МЕЖДУ врагом и оперативником
    // закрывает взгляд (fields.ts). Клетка под оперативником взгляд не закрывает.
    lineOfSightToPlayer: (x, y) => lineClear(map, doors, x, y, player.x, player.y) && !fieldBetween(state, x, y, player.x, player.y),
    nextStep: (cx, cy, tx, ty) => paths.nextStep(cx, cy, tx, ty),
    hitPlayer: (damage, ignoresArmor, fromX, fromY, psychic) => {
      damagePlayer(state, damage, ignoresArmor, fromX, fromY, psychic);
    },
    absorbByFieldCell: (cx, cy) => absorbFieldAt(state, cx, cy),
    // Аура Храмовника замедляет врагов в радиусе и тянет их замах (abilities.ts).
    enemySpeedPct: (x, y) => (inAura(state, x, y) ? AURA.enemySpeedPct : 100),
    enemyWindupPct: (x, y) => (inAura(state, x, y) ? AURA.enemyWindupPct : 100),
    raiseAlarm: (source) => {
      raiseAlarm(state, source);
    },
    slaveShieldPct: () => slaveShieldPct(state),
    onEnemyDamaged: (target) => {
      puppetOnDamaged(state, target);
    },
    onEnemyKilled: (target, cause) => {
      puppetOnKilled(state, target, cause);
      gainAdrenalineOnKill(state, target);
    },
  };
  return state;
}

/**
 * Запись сцены Точки эвакуации в данных Рейда — с любым из двух ключей Точки.
 * ПЕРЕХОДНО (SUMWOLF-35, хвост): уходит вместе с legacyEvacPoint — по контракту
 * Точка записью спавна не задаётся (ADR-0004 п. 14).
 */
function isEvacSceneRecord(spawn: EntitySpawn): spawn is ItemSpawn {
  return spawn.kind === 'item' && (spawn.spriteKey === EVAC_POINT_OPEN_KEY || spawn.spriteKey === EVAC_POINT_CLOSED_KEY);
}

/**
 * Сущность Точки эвакуации — одна на Рейд (ADR-0004 п. 14).
 *
 * Вызывается после всех записей спавна и ставит сущность вслед за ними: id
 * данных и их сдвиги фаз из rng не сдвигаются, rng здесь не читается. Позиция —
 * поле данных evacPos, центр в клетках.
 *
 * Ошибка данных роняет старт, как у прочих спавнов: evacPos вне карты, в стене,
 * в ячейке двери или на другом теле; Точка задана дважды — полем и записью
 * сцены (второй Точки в кадре быть не должно).
 *
 * ПЕРЕХОДНО (SUMWOLF-35, хвост; world.ts RaidDataWithEvacPos): пока в данных
 * Рейда нет поля evacPos, Точка — запись сцены (legacyEvacPoint).
 */
function placeEvacPoint(
  raid: RaidDataWithEvacPos,
  map: MapSnapshot,
  doors: RaidDoors,
  entities: EntityState[],
  solids: readonly Body[],
): EntityState {
  const pos = raid.evacPos;
  if (pos === undefined) return legacyEvacPoint(raid.spawns, entities);
  const record = raid.spawns.find(isEvacSceneRecord);
  if (record !== undefined) {
    throw new Error(
      `Точка эвакуации задана дважды: полем evacPos (${pos.x}, ${pos.y}) и записью сцены ${record.spriteKey} в spawns — оставьте только evacPos`,
    );
  }
  if (!isFree(map, pos.x, pos.y, BODY_RADIUS, solids, null, doors)) {
    throw new Error(
      `Точка эвакуации evacPos (${pos.x}, ${pos.y}) в занятом месте: вне карты, в стене, в ячейке двери или на другом теле`,
    );
  }
  const point = createEvacPoint(entities.length + 1, pos.x, pos.y, EVAC_POINT_CLOSED_KEY);
  entities.push(point);
  return point;
}

/**
 * ПЕРЕХОДНО (SUMWOLF-35, хвост): Точка эвакуации — запись сцены в данных
 * Рейда, пока у них нет поля evacPos. Запись спавна уже стала сущностью
 * (spawnEntities, по порядку записей): sim берёт её как Точку — та же позиция
 * и тот же id, rng уже отдан при спавне, — а ключ в снимке называет Этап Рейда,
 * как у поставленной sim Точки (snapshotOf).
 *
 * Запись одна и с ключом открытой Точки: прочие ключи Точки и вторая запись
 * дали бы в кадре вторую Точку. Нет ни записи, ни поля — ошибка данных: без
 * Точки исход 'evacuation' недостижим.
 *
 * Уходит вместе с RaidDataWithEvacPos, isEvacSceneRecord и веткой «нет поля»
 * в placeEvacPoint: тогда evacPos — обязательное поле RaidMapData.
 */
function legacyEvacPoint(spawns: readonly EntitySpawn[], entities: readonly EntityState[]): EntityState {
  const records = spawns.filter(isEvacSceneRecord);
  const at = spawns.findIndex(isEvacSceneRecord);
  const point = at < 0 ? undefined : entities[at];
  if (records.length !== 1 || records[0]?.spriteKey !== EVAC_POINT_OPEN_KEY || point === undefined) {
    throw new Error(
      `В данных Рейда нет Точки эвакуации: нужно поле evacPos { x, y } либо одна запись сцены ${EVAC_POINT_OPEN_KEY}`,
    );
  }
  return point;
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
 *
 * Этап Рейда и ключ спрайта Точки эвакуации — ОДНА производная от гибели
 * Кукловода (bossDead; ADR-0004 п. 14): в одном снапшоте stage = 'evacuate'
 * ⇔ у Точки ключ открытый. Расходиться они не могут — второго писателя нет.
 */
export function snapshotOf(s: SimState): Snapshot {
  const tick = s.tick;
  const bossDead = s.bossDead;
  const evacPoint = s.evacPoint;
  const entities: EntitySnapshot[] = [];
  for (const e of s.entities) {
    if (e.removed) continue;
    entities.push(toEntitySnapshot(e, tick, e === evacPoint ? evacPointSpriteKey(bossDead) : e.spriteKey));
  }
  const snap: {
    -readonly [K in keyof Snapshot]: Snapshot[K];
  } = {
    tick,
    map: s.map,
    doors: s.doors.toSnapshots(tick),
    entities,
    projectiles: toProjectileSnapshots(s.projectiles),
    player: playerSnapshotOf(s, tick),
    events: s.events.inWindow(tick),
    secretsFound: 0, // секреты — SUMWOLF-9
    secretsTotal: 0,
    stage: bossDead ? 'evacuate' : 'hunt', // Этап Рейда (контракт 9e96107)
    timerRemainMs: remainMsAt(tick),
    timerTotalMs: TIMER.totalMs,
  };
  if (s.outcome !== undefined) snap.outcome = s.outcome;
  return snap;
}

/**
 * Оперативник в снапшоте. Активный ствол, патроны, весь Арсенал и ход
 * перезарядки ствола в руках — из arsenal.ts (weaponId первичен, слот —
 * производное). Блок Оператора (Схема, Отказ, ход пересборки) выдаётся ТОЛЬКО
 * у Оператора и всегда вместе — контракт types.ts; у остальных класса-поля в
 * снимке нет. Ход перезарядки «Персея» — тот же ход, что у стволов, и виден,
 * только когда «Персей» в руках (ADR-0004 п. 20).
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
    ...arsenalSnapshot(p.arsenal, tick),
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
    if (p.arsenal.active === PERSEUS_ACTIVE && fields.reloadProgress !== undefined) {
      player.reloadProgress = fields.reloadProgress;
    }
  }
  return player;
}

