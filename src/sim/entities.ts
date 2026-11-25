/**
 * Сущности Рейда — враги и предметы: состояние, спавн, анимация, снимок.
 *
 * Сущность — данные плюс то, что sim меняет на тике: позиция (через
 * collision.ts), угол и анимация. Решения «куда идти» принимает ai.ts; урон,
 * боль и смерть — SUMWOLF-5. Наружу уходит только снимок: каждое
 * getSnapshot() строит новые объекты, ссылок на внутреннее состояние нет.
 *
 * Анимация считается в тиках sim, а не по времени кадра (ADR-0002): одна и та
 * же история тиков даёт те же фазы при любой частоте кадров. Какие кадры
 * соответствуют ключу и фазе, решает рендер по данным src/assets (ADR-0004).
 */
import type { EnemyKind, EntityAnim, EntityKind, EntitySnapshot, MapSnapshot } from './types';
import type { Rng } from './rng';
import { BODY_RADIUS, isFree, type Body } from './collision';
import { createWander, type WanderState } from './ai';

/**
 * Спавн врага: вид — это поведение (контракт EntityKind), canonical-ключ
 * спрайта — имя вида, отдельного поля не нужно.
 *
 * kind — только враг (EnemyKind, types.ts): Силовое поле врагом не спавнится,
 * его ставит Инженер командой special (A-5).
 */
export interface EnemySpawn {
  readonly kind: EnemyKind;
  readonly x: number;
  readonly y: number;
  /** Куда смотрит, радианы; конвенция PlayerSnapshot.angle. По умолчанию — 0. */
  readonly angle?: number;
  /**
   * Тег волны куклы (A-6, SUMWOLF-36): id волны из PUPPET_WAVES (data/stats.ts
   * — 'ante-room', 'wave-1', …). Кукла волны поднимается, когда её волна
   * активирована (спека §6.3), и входит в Щит рабов Кукловода.
   *
   * Имеет смысл только для kind 'puppet'.
   */
  readonly wave?: string;
  /**
   * «Страхующая» кукла (A-6): стоит вдали от хозяина и боя (канон, ст. 1703),
   * в Щит рабов не входит, поднимается при подходе оперативника, а не по волне,
   * но держит хозяина живым, пока её не нашли (PUPPET_INSURANCE_COUNT).
   *
   * Имеет смысл только для kind 'puppet'. У спавна куклы задаётся РОВНО ОДНО
   * из двух — wave или insurance; иное — ошибка данных Рейда: sim не стартует
   * (проверка в spawnEntities — SUMWOLF-10).
   */
  readonly insurance?: boolean;
}

/**
 * Спавн предмета: поведения у предмета нет, поэтому вид один — `item`. ЧТО это,
 * называет canonical-ключ спрайта из словаря src/assets (`item:medkit`,
 * `item:ammo`, `item:key`): голого `item` в словаре нет (контракт EntityKind).
 * Поле обязательное: без него сущность уйдёт в кадр заглушкой-ошибкой.
 *
 * Два ключа независимы (A-2, SUMWOLF-36): spriteKey — как предмет ВЫГЛЯДИТ,
 * itemId — что он ДЕЛАЕТ при подборе. Выводить эффект из вида нельзя: ствол на
 * полу и пропуск яруса 2 видом от прочих не отличаются.
 */
export interface ItemSpawn {
  readonly kind: 'item';
  readonly x: number;
  readonly y: number;
  /** Canonical-ключ спрайта — вид предмета; для сцены (Точка входа, Точка эвакуации) — и состояние. */
  readonly spriteKey: string;
  /**
   * Полезная нагрузка — ключ словаря данных Рейда (data/stats.ts): PICKUPS
   * ('medkit', 'ammoCrate', 'pass') либо WEAPONS — ствол на полу ('shkval',
   * 'persival', …).
   *
   * ПРЕХОДНОЕ `?`: пока content не проставил itemId во всех записях, запись
   * без него sim разбирает по spriteKey — прежнее правило. Снимается, когда
   * itemId стоит у каждого предмета подбора; с этого момента spriteKey
   * источником эффекта перестаёт быть. У Точки входа и Точки эвакуации
   * полезной нагрузки нет — их itemId не заводится.
   */
  readonly itemId?: string;
  /**
   * Ярус ключа-пропуска МИСП — только вместе с itemId 'pass', той же единицей,
   * что DoorSnapshot.lockTier и PlayerSnapshot.passTiers. 'pass' без passTier
   * и passTier без 'pass' — ошибка данных Рейда: sim не стартует (проверка в
   * spawnEntities — SUMWOLF-9).
   */
  readonly passTier?: number;
}

/** Запись о спавне в данных Рейда: центр в клетках и кто это. */
export type EntitySpawn = EnemySpawn | ItemSpawn;

/**
 * ЗАГЛУШКА [К]: скорость врагов равна скорости оперативника, пока нет таблицы
 * врагов (content) и stats.ts (game-designer) — SUMWOLF-10.
 */
export const ENEMY_WALK_SPEED = 3; // клеток/сек

/**
 * Период циклической анимации, тики. ЗАГЛУШКА таймингов: число кадров зададут
 * src/assets (SUMWOLF-10); период остаётся в тиках sim.
 */
export const IDLE_PERIOD_TICKS = 90;
export const WALK_PERIOD_TICKS = 20;

/** Сущность Рейда — внутреннее состояние. Мутирует только sim. */
export interface EntityState extends Body {
  /** Уникальный в Рейде id: выдаётся по порядку спавна и больше не меняется. */
  readonly id: number;
  readonly kind: EntityKind;
  /** Canonical-ключ спрайта: имя вида у врага, ключ предмета — из записи спавна. */
  readonly spriteKey: string;
  /** Куда смотрит и идёт, радианы; конвенция PlayerSnapshot.angle. */
  angle: number;
  /** Скорость шага, клеток/сек. */
  readonly speed: number;
  /** Живой враг — твёрдое тело и блокирует движение; предмет и убитый — нет. */
  readonly solid: boolean;
  anim: EntityAnim;
  /** Тик входа в текущую анимацию. */
  animTick: number;
  /** Длительность разовой анимации (attack/pain/death), тиков. */
  animTicks: number;
  /** Сдвиг циклической анимации 0..1 из сида Рейда: сущности не двигаются в ногу. */
  readonly phaseOffset: number;
  dead: boolean;
  /** Убрано с карты (подобрано): в снапшот не попадает, порядок остальных не меняется. */
  removed: boolean;
  /** Состояние заглушки-ИИ; null — сущность не ходит (предмет). */
  readonly wander: WanderState | null;
}

/** Твёрдое ли тело: живой враг блокирует движение, предмет и убитый — нет. */
export function isSolidBody(e: EntityState): boolean {
  return e.solid && !e.dead && !e.removed;
}

/** Приставка canonical-ключа предмета (контракт EntityKind). */
const ITEM_KEY_PREFIX = 'item:';

/** Ключ предмета по контракту: `item:` и непустое имя. */
function isItemKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > ITEM_KEY_PREFIX.length && key.startsWith(ITEM_KEY_PREFIX);
}

/**
 * Поставить сущности на карту в порядке записей: id с единицы, по возрастанию.
 *
 * Спавн обязан быть свободным — стена или другое тело на месте спавна значит
 * ошибку данных Рейда, и sim не стартует: тихо подвинуть сущность нельзя,
 * это ломало бы повторяемость. Твёрдые сущности добавляются в `solids` по ходу,
 * поэтому следующие спавны проверяются уже и против них.
 *
 * Ключ предмета проверяется по форме (`item:имя`), а не по словарю: словарь
 * спрайтов — в src/assets, и sim его не импортирует (контракт MapSnapshot).
 * Карта может прийти не из TypeScript (JSON), поэтому типы не спасают.
 *
 * Из rng на сущность берётся одно число — сдвиг фазы анимации.
 */
export function spawnEntities(
  spawns: readonly EntitySpawn[],
  map: MapSnapshot,
  solids: Body[],
  rng: Rng,
): EntityState[] {
  const entities: EntityState[] = [];
  for (const spawn of spawns) {
    const id = entities.length + 1;
    const enemy = spawn.kind !== 'item';
    if (spawn.kind === 'item' && !isItemKey(spawn.spriteKey)) {
      throw new Error(
        `Спавн предмета #${id} без ключа вида (${spawn.x}, ${spawn.y}): spriteKey должен быть «item:имя»`,
      );
    }
    if (!isFree(map, spawn.x, spawn.y, BODY_RADIUS, solids)) {
      throw new Error(
        `Спавн «${spawn.kind}» #${id} в занятом месте (${spawn.x}, ${spawn.y}): стена или другое тело`,
      );
    }
    const e: EntityState = {
      id,
      kind: spawn.kind,
      spriteKey: spawn.kind === 'item' ? spawn.spriteKey : spawn.kind,
      x: spawn.x,
      y: spawn.y,
      radius: BODY_RADIUS,
      // Предмет никуда не смотрит: у его записи спавна нет угла.
      angle: spawn.kind === 'item' ? 0 : (spawn.angle ?? 0),
      speed: enemy ? ENEMY_WALK_SPEED : 0,
      solid: enemy,
      anim: 'idle',
      animTick: 0,
      animTicks: 0,
      phaseOffset: rng(),
      dead: false,
      removed: false,
      wander: enemy ? createWander() : null,
    };
    entities.push(e);
    if (isSolidBody(e)) solids.push(e);
  }
  return entities;
}

/**
 * Войти в анимацию. Циклическая (idle/walk) не перезапускается, пока идёт, —
 * фаза непрерывна от тика к тику. Разовая (attack/pain/death) начинается
 * заново с каждым вызовом: повторный удар перезапускает боль.
 *
 * `durationTicks` — длительность разовой анимации; задаёт система, которая её
 * запускает (SUMWOLF-5).
 */
export function startAnim(e: EntityState, anim: EntityAnim, tick: number, durationTicks = 0): void {
  const looping = anim === 'idle' || anim === 'walk';
  if (looping && e.anim === anim) return;
  e.anim = anim;
  e.animTick = tick;
  e.animTicks = durationTicks;
}

/** Фаза циклической анимации 0..1: прошло `ticks` с её начала. */
function loopPhase(ticks: number, period: number, offset: number): number {
  return (ticks / period + offset) % 1;
}

/**
 * Прогресс анимации 0..1 на тике sim. Циклические идут по кругу с периодом;
 * разовая доходит до 1 и замирает, пока сущность не выйдет из состояния.
 */
export function animPhaseAt(e: EntityState, tick: number): number {
  const t = tick - e.animTick;
  if (e.anim === 'idle') return loopPhase(t, IDLE_PERIOD_TICKS, e.phaseOffset);
  if (e.anim === 'walk') return loopPhase(t, WALK_PERIOD_TICKS, e.phaseOffset);
  return e.animTicks > 0 ? Math.min(1, t / e.animTicks) : 1;
}

/**
 * Снимок сущности для кадра: новый объект, только данные.
 *
 * Убитый рисуется последним кадром смерти и не анимируется (контракт
 * EntitySnapshot.dead), поэтому для него фаза — ровно 1.
 */
export function toEntitySnapshot(e: EntityState, tick: number): EntitySnapshot {
  return {
    id: e.id,
    kind: e.kind,
    x: e.x,
    y: e.y,
    angle: e.angle,
    spriteKey: e.spriteKey,
    anim: e.dead ? 'death' : e.anim,
    animPhase: e.dead ? 1 : animPhaseAt(e, tick),
    dead: e.dead,
  };
}
