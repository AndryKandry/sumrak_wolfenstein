/**
 * Оперативник МИСП: состояние, шаг, двери, подборы и Точка эвакуации
 * (SUMWOLF-10 — движение по карте Рейда; арсенал, огонь и подборы груза —
 * SUMWOLF-5, способности классов — SUMWOLF-6).
 *
 * Оперативник ходит по той же геометрии, что и враги (collision.ts): скользит
 * вдоль стен и не проходит сквозь живых врагов и закрытые двери. Скорость и
 * поворот — [К] PLAYER (data/stats.ts): пока классы не построены, они базовые
 * для всех. Здоровье и Броня — класса (CLASSES); без класса — заглушка.
 *
 * КЛАСС входит в sim один раз — при создании Рейда (ADR-0006): classId
 * приходит в createPlayer, сеттера нет. Неизвестный id — ошибка данных Рейда,
 * старт падает исключением. '' — Рейд без класса (фикстуры смоуков).
 *
 * ПОДБОРЫ — проходом, без USE (PLAYER.pickupRadius, центр — центр), в
 * порядке id сущностей. Полезная нагрузка предмета — ItemSpawn.itemId, а не
 * вид (spriteKey): ствол на полу и пропуск видом не отличаются. Подбирается
 * только то, что даёт эффект: аптечка на полном HP и ящик без конечных
 * патронов остаются на полу.
 *
 * ТОЧКА ЭВАКУАЦИИ — сущность Рейда, одна на Рейд (SimState.evacPoint; ставит
 * sim при сборке — state.ts). Её ключ спрайта называет Этап Рейда
 * (evacPointSpriteKey): закрытая не светится, открытая — светится знаком.
 * Подбора у неё нет: полезной нагрузки (itemId) сцена не несёт.
 *
 * ЧТО ЗДЕСЬ ЕЩЁ НЕ ПОСТРОЕНО (заглушки, не выдумывать): скорость и ресурс
 * класса, способности (SUMWOLF-6), секреты (SUMWOLF-9).
 */
import { applyAmmoCrate, createArsenal, pickWeapon, type ArsenalState } from './arsenal';
import type { IntentDir } from './commands';
import type { Body } from './collision';
import { BODY_RADIUS, slide } from './collision';
import { PLAYER_ID, healPlayer } from './combat';
import { CLASSES, PERSEUS, PICKUPS, PLAYER, SCOUT, type ClassBalance } from './data/stats';
import type { RaidPlayerSpawn } from './data/raid-map';
import type { EntityState } from './entities';
import { TICK_SEC } from './tick';
import type { SimState } from './state';

/**
 * Canonical-ключи спрайта Точки эвакуации (объявляет src/assets/sprites.ts;
 * конвенция — у EntityKind, types.ts). Ключ называет и вид, и состояние;
 * выставляет его ТОЛЬКО sim — по Этапу Рейда (evacPointSpriteKey), в тот же
 * тик, что Snapshot.stage. Здесь — литералы: словарь src/assets sim
 * импортировать не может (ADR-0004 п. 3), совпадение с ним — за visuals.
 */
export const EVAC_POINT_CLOSED_KEY = 'item:evac-closed';
export const EVAC_POINT_OPEN_KEY = 'item:evac';

/**
 * Ключ сущности Точки эвакуации по Этапу Рейда (ADR-0004 п. 14): Кукловод
 * погиб — Точка открыта, знак светится; иначе закрыта и не светится. Та же
 * производная от флага гибели Кукловода, что и Snapshot.stage (state.ts), —
 * расходиться в одном снапшоте они не могут. Второго хранимого поля нет.
 */
export function evacPointSpriteKey(bossDead: boolean): string {
  return bossDead ? EVAC_POINT_OPEN_KEY : EVAC_POINT_CLOSED_KEY;
}

/** Словарь классов для поиска по строковому id (classId приходит строкой). */
const CLASSES_BY_ID: Readonly<Record<string, ClassBalance | undefined>> = CLASSES;

/** Здоровье без класса: заглушка до системы классов (SUMWOLF-6). */
const NO_CLASS_MAX_HP = 100;

/** Броня класса оперативника, %: 0, пока класс не выбран (SUMWOLF-6/7). */
export function classArmorPct(classId: string): number {
  return CLASSES_BY_ID[classId]?.armorPct ?? 0;
}

/**
 * Дальность обнаружения оперативника врагами, % от их дальности зрения:
 * Разведчика замечают с половины (И-10: SCOUT.detectionPct), остальных — 100.
 */
export function classDetectionPct(classId: string): number {
  return classId === 'scout' ? SCOUT.detectionPct : 100;
}

/** Оперативник МИСП — внутреннее состояние. Мутирует только sim. */
export interface PlayerState extends Body {
  angle: number;
  moveIntent: IntentDir;
  turnIntent: IntentDir;
  /** Сумма приращений AngleDeltaCmd за тик (mouse-look): входит в угол шагом и обнуляется. */
  angleDelta: number;
  readonly classId: string;
  hp: number;
  readonly maxHp: number;
  /** Броня класса, % (CLASSES.armorPct): шаг входящего урона (combat.ts). */
  readonly armorPct: number;
  /** Ресурс класса (SUMWOLF-6): у Оператора — Перегрев в единицах шкалы (perseus.ts). */
  resource: number;
  readonly resourceMax: number;
  /** Арсенал: стволы, боеприпасы, курок и «Персей» Оператора (arsenal.ts). */
  readonly arsenal: ArsenalState;
  /** Собранные ключи-пропуска МИСП, id ярусов (SUMWOLF-9). */
  readonly passIds: string[];
  /**
   * Собранные ключи-пропуска МИСП — ЯРУСЫ (SUMWOLF-36). passIds — устаревшее
   * поле, навсегда пустое.
   */
  readonly passTiers: number[];
  kills: number;
}

/**
 * Оперативник в Точке входа: позицию и направление взгляда задаёт playerSpawn
 * из данных Рейда, класс — третий аргумент конструктора Рейда (ADR-0006).
 * Активен «Судья» (стартовый пистолет), у Оператора — «Персей» (arsenal.ts).
 */
export function createPlayer(spawn: RaidPlayerSpawn, classId: string = ''): PlayerState {
  const balance = classId === '' ? undefined : CLASSES_BY_ID[classId];
  if (balance === undefined && classId !== '') {
    throw new Error(`Неизвестный класс оперативника «${classId}»: его нет в CLASSES (data/stats.ts)`);
  }
  const maxHp = balance?.maxHp ?? NO_CLASS_MAX_HP;
  const arsenal = createArsenal(classId);
  return {
    x: spawn.x,
    y: spawn.y,
    radius: BODY_RADIUS,
    angle: spawn.angle,
    moveIntent: 0,
    turnIntent: 0,
    angleDelta: 0,
    classId,
    hp: maxHp,
    maxHp,
    armorPct: classArmorPct(classId),
    // У Оператора ресурс — Перегрев: шкала PERSEUS.heatMaxUnits, на старте холодный.
    resource: 0,
    resourceMax: arsenal.perseus !== null ? PERSEUS.heatMaxUnits : 0,
    arsenal,
    passIds: [],
    passTiers: [],
    kills: 0,
  };
}

/**
 * Тик оперативника: поворот (клавиши и mouse-look одним шагом), движение,
 * подборы, Точка эвакуации. Скорость шага за тик меньше радиуса тела (И-3b),
 * поэтому slide() проверяет только цель шага.
 */
export function stepPlayer(s: SimState): void {
  const p = s.player;
  p.angle += p.turnIntent * PLAYER.turnSpeedRadPerSec * TICK_SEC + p.angleDelta;
  p.angleDelta = 0;
  if (p.moveIntent !== 0) {
    const dist = p.moveIntent * PLAYER.moveSpeedPerSec * TICK_SEC;
    slide(p, Math.cos(p.angle) * dist, Math.sin(p.angle) * dist, s.map, s.solids, s.doors);
  }
  collectItems(s);
  checkEvacuation(s);
}

/**
 * USE: ближайшая дверь в радиусе PLAYER.useRangeCells. Заперта и пропуска нет —
 * событие doorLocked (плашка «Заперто — нужен пропуск»); иначе — открытие.
 */
export function useDoor(s: SimState): void {
  const p = s.player;
  const door = s.doors.nearestWithin(p.x, p.y, PLAYER.useRangeCells);
  if (door === null || door.state !== 'closed') return;
  if (door.lockTier > 0 && !p.passTiers.includes(door.lockTier)) {
    s.events.emit(s.tick + 1, { kind: 'doorLocked', playerId: PLAYER_ID, x: door.x, y: door.y, tier: door.lockTier });
    return;
  }
  s.doors.open(door, s.tick);
}

/** Предметы под ногами (PLAYER.pickupRadius, центр — центр): эффект по itemId, в порядке id сущностей. */
function collectItems(s: SimState): void {
  const p = s.player;
  const radius = PLAYER.pickupRadius;
  for (const e of s.entities) {
    if (e.removed || e.kind !== 'item' || e.itemId === null) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    switch (e.itemId) {
      case 'pass':
        collectPass(s, e);
        break;
      case 'medkit':
        collectMedkit(s, e);
        break;
      case 'ammoCrate':
        collectAmmoCrate(s, e);
        break;
      default:
        collectWeapon(s, e);
        break;
    }
  }
}

/** Пропуск МИСП: ярус в карман, событие passPicked. */
function collectPass(s: SimState, e: EntityState): void {
  const p = s.player;
  const tier = e.passTier;
  if (tier === null) return;
  e.removed = true;
  if (p.passTiers.includes(tier)) return;
  // Ярусы — по возрастанию, без повторов (контракт PlayerSnapshot.passTiers).
  let at = 0;
  while (at < p.passTiers.length && (p.passTiers[at] ?? 0) < tier) at++;
  p.passTiers.splice(at, 0, tier);
  s.events.emit(s.tick + 1, { kind: 'passPicked', playerId: PLAYER_ID, tier });
}

/**
 * Аптечка (PICKUPS.medkit): +heal HP, не выше maxHp. На полном HP не
 * подбирается — остаётся на потом. Прибавка Медика (INJECTORS.medkitBonus) —
 * SUMWOLF-6.
 */
function collectMedkit(s: SimState, e: EntityState): void {
  const p = s.player;
  if (!PICKUPS.medkit.pickedAtFullHp && p.hp >= p.maxHp) return;
  const heal = healPlayer(s, PICKUPS.medkit.heal);
  if (heal <= 0) return;
  e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'medkitPicked', playerId: PLAYER_ID, heal });
}

/** Ящик патронов (PICKUPS.ammoCrate): пополняет имеющиеся конечные типы (arsenal.ts). */
function collectAmmoCrate(s: SimState, e: EntityState): void {
  if (!applyAmmoCrate(s.player.arsenal)) return;
  e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'ammoPicked', playerId: PLAYER_ID });
}

/** Ствол с пола (itemId — ключ WEAPONS): в свой слот, событие weaponPicked (arsenal.ts). */
function collectWeapon(s: SimState, e: EntityState): void {
  const weaponId = e.itemId;
  if (weaponId === null || !pickWeapon(s.player.arsenal, weaponId)) return;
  e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'weaponPicked', playerId: PLAYER_ID, weaponId });
}

/**
 * Точка эвакуации открыта гибелью Кукловода (GLOSSARY «Этап Рейда»):
 * оперативник пришёл в неё — исход 'evacuation'. Достижение — [К]
 * PLAYER.evacRadiusCells (Э-9): маркер в центре клетки, как у подбора
 * проходом, но поле отдельное — калибровка подбора не меняет условие победы.
 * Позиция Точки — позиция её сущности (SimState.evacPoint): второй копии
 * координат в состоянии нет.
 */
function checkEvacuation(s: SimState): void {
  const point = s.evacPoint;
  if (!s.bossDead || s.outcome !== undefined) return;
  const dx = point.x - s.player.x;
  const dy = point.y - s.player.y;
  const radius = PLAYER.evacRadiusCells;
  if (dx * dx + dy * dy <= radius * radius) s.outcome = 'evacuation';
}
