/**
 * Оперативник МИСП: состояние, шаг, двери и пропуска, Точка эвакуации
 * (SUMWOLF-10 — движение по карте Рейда; бой и арсенал — SUMWOLF-5, классы —
 * SUMWOLF-6).
 *
 * Оперативник ходит по той же геометрии, что и враги (collision.ts): скользит
 * вдоль стен и не проходит сквозь живых врагов и закрытые двери. Скорость и
 * поворот — [К] PLAYER (data/stats.ts); пока класс не выбран, они базовые.
 *
 * ЧТО ЗДЕСЬ ЕЩЁ НЕ ПОСТРОЕНО (заглушки, не выдумывать): стрельба, арсенал,
 * способности класса, подбор аптечек/патронов/стволов (SUMWOLF-5) и секреты
 * (SUMWOLF-9). Пропуска МИСП подняты, потому что без них замки дверей —
 * мёртвая механика: пропуски и двери — одно крыло (SUMWOLF-9).
 */
import type { IntentDir } from './commands';
import type { Body } from './collision';
import { BODY_RADIUS, slide } from './collision';
import { PLAYER, CLASSES, SCOUT, type ClassBalance } from './data/stats';
import type { RaidPlayerSpawn } from './data/raid-map';
import { EVAC_SPRITE_KEY, type EvacPos } from './world';
import { TICK_SEC } from './tick';
import type { SimState } from './state';

/** Номер оперативника в событиях и командах: в одиночном Рейде всегда 0. */
export const PLAYER_ID = 0;

/** Словарь классов для поиска по строковому id (classId приходит строкой). */
const CLASSES_BY_ID: Readonly<Record<string, ClassBalance>> = CLASSES;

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
export interface PlayerState extends Body {
  angle: number;
  moveIntent: IntentDir;
  turnIntent: IntentDir;
  weaponSlot: number;
  readonly classId: string;
  hp: number;
  readonly maxHp: number;
  /** Броня класса, % (CLASSES.armorPct): шаг входящего урона (combat.ts). */
  readonly armorPct: number;
  resource: number;
  readonly resourceMax: number;
  readonly weaponId: string;
  ammo: number;
  ammoReserve: number | null;
  /** Собранные ключи-пропуска МИСП, id ярусов (SUMWOLF-9). */
  readonly passIds: string[];
  /**
   * Собранные ключи-пропуска МИСП — ЯРУСЫ (SUMWOLF-36). passIds — устаревшее
   * поле, навсегда пустое.
   */
  readonly passTiers: number[];
  kills: number;
}

/** Оперативник в Точке входа: позицию и направление взгляда задаёт playerSpawn из данных Рейда. */
export function createPlayer(spawn: RaidPlayerSpawn): PlayerState {
  return {
    x: spawn.x,
    y: spawn.y,
    radius: BODY_RADIUS,
    angle: spawn.angle,
    moveIntent: 0,
    turnIntent: 0,
    weaponSlot: 1, // стартовый пистолет (слот 2 арсенала [game])
    classId: PLAYER_START.classId,
    hp: PLAYER_START.hp,
    maxHp: PLAYER_START.maxHp,
    armorPct: classArmorPct(PLAYER_START.classId),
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

/**
 * Тик оперативника: поворот, шаг, подбор пропусков, Точка эвакуации.
 * Скорость шага за тик меньше радиуса тела (И-3b), поэтому slide() проверяет
 * только цель шага.
 */
export function stepPlayer(s: SimState): void {
  const p = s.player;
  p.angle += p.turnIntent * PLAYER.turnSpeedRadPerSec * TICK_SEC;
  if (p.moveIntent !== 0) {
    const dist = p.moveIntent * PLAYER.moveSpeedPerSec * TICK_SEC;
    slide(p, Math.cos(p.angle) * dist, Math.sin(p.angle) * dist, s.map, s.solids, s.doors);
  }
  collectPasses(s);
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

/** Пропуск МИСП под ногами (PLAYER.pickupRadius, центр — центр): ярус в карман. */
function collectPasses(s: SimState): void {
  const p = s.player;
  const radius = PLAYER.pickupRadius;
  for (const e of s.entities) {
    if (e.removed || e.kind !== 'item' || e.itemId !== 'pass' || e.passTier === null) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    const tier = e.passTier;
    e.removed = true;
    if (p.passTiers.includes(tier)) continue;
    // Ярусы — по возрастанию, без повторов (контракт PlayerSnapshot.passTiers).
    let at = 0;
    while (at < p.passTiers.length && (p.passTiers[at] ?? 0) < tier) at++;
    p.passTiers.splice(at, 0, tier);
    s.events.emit(s.tick + 1, { kind: 'passPicked', playerId: PLAYER_ID, tier });
  }
}

/**
 * Точка эвакуации открыта гибелью Кукловода (GLOSSARY «Этап Рейда»):
 * оперативник пришёл в неё — исход 'evacuation'. Достижение — [К]
 * PLAYER.evacRadiusCells (Э-9): маркер в центре клетки, как у подбора
 * проходом, но поле отдельное — калибровка подбора не меняет условие победы.
 */
function checkEvacuation(s: SimState): void {
  const evac = s.evac;
  if (!s.bossDead || s.outcome !== undefined) return;
  const dx = evac.x - s.player.x;
  const dy = evac.y - s.player.y;
  const radius = PLAYER.evacRadiusCells;
  if (dx * dx + dy * dy <= radius * radius) s.outcome = 'evacuation';
}

/**
 * Позиция Точки эвакуации по записи сцены в спавнах Рейда; null — записи нет.
 * ПЕРЕХОДНОЕ правило, пока у данных нет поля evacPos (RaidDataWithEvacPos,
 * world.ts): вызывает только сборка состояния (state.ts).
 */
export function findEvacPoint(spawns: readonly { readonly kind: string; readonly spriteKey?: string; readonly x: number; readonly y: number }[]): EvacPos | null {
  for (const spawn of spawns) {
    if (spawn.kind === 'item' && spawn.spriteKey === EVAC_SPRITE_KEY) return { x: spawn.x, y: spawn.y };
  }
  return null;
}
