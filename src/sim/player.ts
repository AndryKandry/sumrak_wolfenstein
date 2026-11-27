/**
 * Оперативник МИСП: состояние, шаг, двери, подборы и Точка эвакуации
 * (SUMWOLF-10 — движение по карте Рейда; арсенал, огонь и подборы груза —
 * SUMWOLF-5; классы — скорость, ресурс и способности — SUMWOLF-6).
 *
 * Оперативник ходит по той же геометрии, что и враги (collision.ts): скользит
 * вдоль стен и не проходит сквозь живых врагов и закрытые двери. Силовому полю
 * Инженера он не мешает: оперативник проходит сквозь поле (fields.ts).
 * Здоровье, Броня, скорость и ресурс — класса (CLASSES, data/stats.ts); без
 * класса — база: 100 HP, без Брони, скорость PLAYER.moveSpeedPerSec, 0 / 0.
 * Поворот — общий (PLAYER.turnSpeedRadPerSec). На всплеске Адреналина Штурмовик
 * быстрее в COMBAT.adrenalineRateNum / Den раз (abilities.ts).

 * КЛАСС входит в sim один раз — при создании Рейда (ADR-0006): classId
 * приходит в createPlayer, сеттера нет. Неизвестный id — ошибка данных Рейда,
 * старт падает исключением. '' — Рейд без класса (фикстуры смоуков).
 *
 * ПОДБОРЫ — проходом, без USE (PLAYER.pickupRadius, центр — центр), в
 * порядке id сущностей. Полезная нагрузка предмета — ItemSpawn.itemId, а не
 * вид (spriteKey): ствол на полу и пропуск видом не отличаются. Подбирается
 * только то, что даёт эффект: аптечка на полном HP и ящик без конечных
 * патронов остаются на полу. Ствол идёт в свой слот и в руки (Э-10b), а если
 * слот занят — меняется со стоявшим в нём местами (Э-10c, dropSwappedWeapon).
 *
 * ТОЧКА ЭВАКУАЦИИ — сущность Рейда, одна на Рейд (SimState.evacPoint; ставит
 * sim при сборке — state.ts). Её ключ спрайта называет Этап Рейда
 * (evacPointSpriteKey): закрытая не светится, открытая — светится знаком.
 * Подбора у неё нет: полезной нагрузки (itemId) сцена не несёт.
 *
 * РЕСУРС КЛАССА (resource / resourceMax в снапшоте) — одно число на класс, и у
 * каждого класса оно своё: Щит Сил, Заряды Адреналина, Устройства, Перегрев,
 * Аура, Инъекторы. Отдельных полей «щит» или «заряды» в контракте нет (types.ts
 * — architect): подпись и форму (шкала, пипсы) задаёт classId. Здесь и в
 * abilities.ts решено, ЧТО хранит это число; пишут его abilities.ts, fields.ts
 * и perseus.ts, а Щит снимает combat.ts.
 *
 * ЧТО ЗДЕСЬ ЕЩЁ НЕ ПОСТРОЕНО (заглушки, не выдумывать): секреты (SUMWOLF-9).
 */
import { applyAmmoCrate, createArsenal, pickWeapon, type ArsenalState, type WeaponState } from './arsenal';
import { adrenalineBurstActive, classResource, createAbilities, type AbilityState } from './abilities';
import type { IntentDir } from './commands';
import type { Body } from './collision';
import { BODY_RADIUS, slide } from './collision';
import { PLAYER_ID, healPlayer } from './combat';
import { CLASSES, COMBAT, INJECTORS, PICKUPS, PLAYER, SCOUT, type ClassBalance, type ResourceKind } from './data/stats';
import type { RaidPlayerSpawn } from './data/raid-map';
import { ITEM_KEY_PREFIX, type EntityState } from './entities';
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

/** Здоровье без класса (''): база 100 HP — фикстуры смоуков, не игровой класс. */
const NO_CLASS_MAX_HP = 100;

/** Броня класса оперативника, % (CLASSES.armorPct): 0 без класса. */
export function classArmorPct(classId: string): number {
  return CLASSES_BY_ID[classId]?.armorPct ?? 0;
}

/** Скорость класса, клеток/с (CLASSES.speedPerSec — 2,7–3,6): без класса — база PLAYER.moveSpeedPerSec. */
export function classSpeedPerSec(classId: string): number {
  return CLASSES_BY_ID[classId]?.speedPerSec ?? PLAYER.moveSpeedPerSec;
}

/**
 * Дальность обнаружения оперативника врагами, % от их дальности зрения:
 * Разведчика замечают с половины (И-10: SCOUT.detectionPct), остальных — 100.
 * Особенность Разведчика пассивна: действует на взгляды всех врагов, включая
 * кукол — «вход в зону волны» читается глазами куклы волны (boss.ts), поэтому
 * волны включаются для Разведчика позже.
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
  /** Скорость класса, клеток/с (CLASSES.speedPerSec); без класса — PLAYER.moveSpeedPerSec. */
  readonly speedPerSec: number;
  /** Ресурс класса и его максимум: Щит Сил, Заряды Адреналина, Устройства, Перегрев, Аура, Инъекторы (шапка). */
  resource: number;
  readonly resourceMax: number;
  /** Какой это ресурс (CLASSES.resource) — форма ячейки HUD и то, что делает способность. */
  readonly resourceKind: ResourceKind;
  /** Способности класса (SUMWOLF-6): состояние всплеска, Ауры, инъектора и регенерации Щита (abilities.ts). */
  readonly abilities: AbilityState;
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
 * Ресурс на старте — CLASSES.resourceStart: Щит Сил и Аура полны, три Устройства
 * и три Инъектора при себе, Заряды Адреналина и Перегрев — с нуля.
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
    speedPerSec: classSpeedPerSec(classId),
    resource: balance?.resourceStart ?? 0,
    resourceMax: balance?.resourceMax ?? 0,
    resourceKind: classResource(classId),
    abilities: createAbilities(),
    arsenal,
    passIds: [],
    passTiers: [],
    kills: 0,
  };
}

/**
 * Тик оперативника: поворот (клавиши и mouse-look одним шагом), движение,
 * подборы, Точка эвакуации. Скорость шага за тик меньше радиуса тела (И-3b) —
 * и на Адреналине, — поэтому slide() проверяет только цель шага.
 *
 * Силовое поле Инженера оперативнику прозрачно: его геометрия читает только
 * двери (s.doors), поля врагам показывает иной список (SimState.blockers).
 */
export function stepPlayer(s: SimState): void {
  const p = s.player;
  p.angle += p.turnIntent * PLAYER.turnSpeedRadPerSec * TICK_SEC + p.angleDelta;
  p.angleDelta = 0;
  if (p.moveIntent !== 0) {
    // Всплеск Адреналина: скорость ×4/3 (+1 Действие из 3, спека §3.3).
    const rate = adrenalineBurstActive(p, s.tick) ? COMBAT.adrenalineRateNum / COMBAT.adrenalineRateDen : 1;
    const dist = p.moveIntent * p.speedPerSec * rate * TICK_SEC;
    slide(p, Math.cos(p.angle) * dist, Math.sin(p.angle) * dist, s.map, s.solids, s.doors);
  }
  unlockDroppedItems(s);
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

/**
 * Предметы под ногами (PLAYER.pickupRadius, центр — центр): эффект по itemId, в
 * порядке id сущностей. Предмет с закрытым подбором (pickupLocked — ствол,
 * вытесненный обменом, пока оперативник не отошёл) пропускается.
 */
function collectItems(s: SimState): void {
  const p = s.player;
  const radius = PLAYER.pickupRadius;
  for (const e of s.entities) {
    if (e.removed || e.kind !== 'item' || e.itemId === null || e.pickupLocked) continue;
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
 * подбирается — остаётся на потом. Медика она лечит сильнее — на
 * INJECTORS.medkitBonus («Полевой медик»; событие несёт фактически данных HP).
 */
function collectMedkit(s: SimState, e: EntityState): void {
  const p = s.player;
  if (!PICKUPS.medkit.pickedAtFullHp && p.hp >= p.maxHp) return;
  const bonus = p.resourceKind === 'injectors' ? INJECTORS.medkitBonus : 0;
  const heal = healPlayer(s, PICKUPS.medkit.heal + bonus);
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

/**
 * Ствол с пола (itemId — ключ WEAPONS): в свой слот и в руки, событие
 * weaponPicked (arsenal.ts). null от pickWeapon — предмет остаётся на полу:
 * Оператор, ствол уже в Арсенале, слот занят другим стволом.
 *
 * Занятый слот — обмен (WEAPON_PICKUP.swapOnOccupiedSlot, Э-10c): предмет на
 * полу становится прежним стволом слота (dropSwappedWeapon), а не исчезает.
 */
function collectWeapon(s: SimState, e: EntityState): void {
  const weaponId = e.itemId;
  if (weaponId === null) return;
  const pick = pickWeapon(s.player.arsenal, weaponId, e.itemAmmo, s.tick);
  if (pick === null) return;
  if (pick.kind === 'swapped') dropSwappedWeapon(e, pick.dropped);
  else e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'weaponPicked', playerId: PLAYER_ID, weaponId });
}

/**
 * Обмен в занятом слоте (Э-10c): предмет на полу становится вытесненным
 * стволом — тот же id и место, другой вид и нагрузка. Новых сущностей и id
 * нет, порядок в entities не меняется.
 *
 * Патроны прежнего ствола остаются в его обойме на полу (itemAmmo): что
 * осталось, то и вернётся при обратном подборе — патроны не рождаются и не
 * теряются (у ближнего боя боеприпаса нет — null, как у находки).
 *
 * Вид — по конвенции A-12: ключ предмета-ствола = `item:` + weaponId, тот же,
 * что у находки в данных Рейда. Словарь спрайтов sim не импортирует (ADR-0004
 * п. 3): ключ объявляет src/assets.
 *
 * pickupLocked: обратно ствол берётся только после выхода оперативника из
 * PLAYER.pickupRadius (unlockDroppedItems) — иначе обмен по кругу каждый тик.
 */
function dropSwappedWeapon(e: EntityState, dropped: WeaponState): void {
  e.itemId = dropped.weaponId;
  e.spriteKey = ITEM_KEY_PREFIX + dropped.weaponId;
  e.itemAmmo = dropped.ammo;
  e.pickupLocked = true;
}

/**
 * Открыть подбор вытесненных стволов, от которых оперативник отошёл дальше
 * PLAYER.pickupRadius (Э-10c). Границы не пересекаются: открытие — строго за
 * радиусом, подбор (collectItems) — внутри него, поэтому в одном тике ствол не
 * открывается и не берётся.
 */
function unlockDroppedItems(s: SimState): void {
  const p = s.player;
  const radius = PLAYER.pickupRadius;
  for (const e of s.entities) {
    if (!e.pickupLocked || e.removed) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    if (dx * dx + dy * dy > radius * radius) e.pickupLocked = false;
  }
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
