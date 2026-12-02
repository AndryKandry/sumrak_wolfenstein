/**
 * АУРА ОГНЯ (SUMWOLF-267; спека баланса §7Б.4, [К] FIRE; Рейд R1 «Краковский
 * пузырь — база Искр») — правило ИИ Искр возле огня и слои огня карты.
 *
 * Канон — ст. 1833 «Рождение пламени»: «Повышение температуры рядом с
 * рейдерами значительно усиливало их способности к быстроте реакции,
 * передвижении, и даже прибавляло физическую силу»; ст. 1618: остыл — мгновенно
 * обычный рейдер, в пузыре нет обычных рейдеров — все Искры; ст. 1742: в огне
 * «сильнее, быстрее»; ст. 1772: пожары потушены — боевой потенциал падает.
 *
 * ПРАВИЛО. Искра — рейдер (`raider`) или солдат (`soldier`) с флагом спавна
 * `spark` (EnemySpawn, данные Рейда). Пока КЛЕТКА тела Искры лежит в Ауре огня —
 * не дальше [К] FIRE.auraRadiusCells от какой-либо клетки огня (слой
 * MapSnapshot.fireAura) — на ней действуют множители [К]: скорость × speedPct,
 * ближний урон × meleeDamagePct, реакция × reactionPct. Дальний урон не растёт
 * (rangedDamagePct = 100). Куклы и Кукловод — вне правила (FIRE.affects): В-2 /
 * В-4 и §6.3 завязаны на 3,3 кл/с, куклы — Искры лишь внешне (спека §7Б.6).
 *
 * «Остыл — мгновенно обычный рейдер» (ст. 1618): множитель читается НА КАЖДОМ
 * тике по клетке тела — вошёл в Ауру, стал быстрее; вышел — прежний, без
 * накопления и задержки. Того же приёма держится Аура Храмовника (abilities.ts
 * inAura; ai.ts stepLength / windupTicksOf).
 *
 * СЛОИ. `fire` — статичный слой карты: очаги задают данные Рейда (content),
 * клетка огня непроходима для тел (world.ts isPassableCell) и прозрачна для
 * лучей (rays.ts без изменений). `fireAura` — производный радиуса: строит sim
 * при создании Рейда (buildFireAura / withFireAura, state.ts), а не content —
 * одному радиусу одна развёртка. Рост огня от гибели Искр, тушение и взрывы —
 * v2 (спека §7Б.4).
 *
 * ДЕТЕРМИНИЗМ (ADR-0002): слои — целые байты, множители — целые проценты,
 * результат — целые тики и целый урон: урон — floor (порядок урона спеки
 * «(база × melee%) floor»), реакция в тиках — round, как у замаха Ауры
 * Храмовника (ai.ts windupTicksOf). Скорость — единственное дробное произведение
 * (клеток за тик), обычная арифметика IEEE-754, как шаг тела. Случайности нет.
 *
 * [К] FIRE — ВРЕМЕННЫЙ ДУБЛЬ спеки (владелец чисел — game-designer): журнал
 * спеки 2026-12-02 — «В stats.ts НЕ внесены — план до решения по вопросам
 * спеки». sim-dev в data/stats.ts не пишет; после внесения FIRE в stats.ts этот
 * блок заменяется импортом — числа те же, сверку со спекой держит aura-smoke.
 */
import type { EntityKind, MapSnapshot } from './types';

/**
 * [К] FIRE — спека баланса §7Б.4 «Аура огня» (дубль до внесения в
 * data/stats.ts — см. шапку модуля).
 */
export const FIRE = {
  /** [К] Радиус Ауры, клеток (4 м): очаг 1×1 греет 13 клеток; 3 кл грели бы весь дом 6×6. */
  auraRadiusCells: 2,
  /** [К] Скорость в Ауре, %: рейдер 2,2 → 2,75 кл/с — быстрее только Воина Ордена (2,7), медленнее Оператора (2,85). */
  speedPct: 125,
  /** [К] Ближний урон в Ауре, %: 10 → 13. */
  meleeDamagePct: 130,
  /** [К] Дальний урон в Ауре, %: 100 — сила — ближний бой; солдат ×1,2 убивал бы стоящего Разведчика за 5,1 с < В-1. */
  rangedDamagePct: 100,
  /** [К] Реакция в Ауре, %: 30 → 15, 36 → 18 тиков. */
  reactionPct: 50,
  /** [К] Виды, к которым применимо правило (ст. 1618 — все рейдеры пузыря Искры); куклы и Кукловод — вне правила. */
  affects: ['raider', 'soldier'],
} as const;

/** Вид подпадает под правило огня (FIRE.affects): рейдер и солдат. */
export function isSparkKind(kind: EntityKind): boolean {
  return (FIRE.affects as readonly EntityKind[]).includes(kind);
}

/**
 * Тело, к которому применяется правило: вид, флаг Искры и точка, где оно стоит.
 * Структурно это EntityState (entities.ts): ai.ts передаёт сущность без
 * копирования, а fire.ts о сущности не знает — зависимости нет.
 */
export interface FireSubject {
  readonly kind: EntityKind;
  readonly spark: boolean;
  readonly x: number;
  readonly y: number;
}

/**
 * Производный слой Ауры огня: 1 в клетках не дальше FIRE.auraRadiusCells от
 * какой-либо клетки огня — по клеткам, dx² + dy² ≤ r² (очаг 1×1 при r = 2 даёт
 * 13 клеток — ромб). Целые операции, без аллокаций кроме самого слоя. Без слоя
 * fire — все нули (вызывающий такой слой карте не приписывает).
 */
export function buildFireAura(map: MapSnapshot): Uint8Array {
  const width = map.width;
  const height = map.height;
  const aura = new Uint8Array(width * height);
  const fire = map.fire;
  if (fire === undefined) return aura;
  const r = FIRE.auraRadiusCells;
  const r2 = r * r;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((fire[y * width + x] ?? 0) !== 1) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          if (dx * dx + dy * dy > r2) continue;
          aura[yy * width + xx] = 1;
        }
      }
    }
  }
  return aura;
}

/**
 * Карта Рейда с производным слоем Ауры — собирает sim при создании Рейда
 * (state.ts createSimState). Без слоя огня возвращает ТУ ЖЕ карту: ссылка
 * стабильна, Рейд без огня получает прежний объект (плоская регресс). С огнём —
 * новый объект MapSnapshot с fireAura (править выданную карту на месте
 * запрещено — types.ts, «стабильность ссылок»); прочие слои и массивы — те же
 * ссылки, копии только слой Ауры.
 *
 * Ошибки данных (роняют старт, а не подменяются): fireAura без fire — Ауры без
 * огня не бывает, слой производный; fireAura в данных при имеющемся fire
 * пересобирается sim — у производного слоя один писатель.
 */
export function withFireAura(map: MapSnapshot): MapSnapshot {
  if (map.fire === undefined) {
    if (map.fireAura !== undefined) {
      throw new Error('Карта Рейда несёт слой fireAura без fire: Аура огня — производный слой, его строит sim из fire (MapSnapshot, SUMWOLF-267)');
    }
    return map;
  }
  return { ...map, fireAura: buildFireAura(map) };
}

/** Клетка (cx, cy) в Ауре огня? Без слоя и вне карты — нет. */
export function fireAuraCell(map: MapSnapshot, cx: number, cy: number): boolean {
  const aura = map.fireAura;
  if (aura === undefined || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return false;
  return aura[cy * map.width + cx] === 1;
}

/** Точка (x, y) в Ауре огня — по её клетке: множители читаются по клетке тела. */
export function inFireAura(map: MapSnapshot, x: number, y: number): boolean {
  return fireAuraCell(map, Math.floor(x), Math.floor(y));
}

/**
 * Правило огня действует на это тело: Искра (флаг спавна) вида из FIRE.affects,
 * и клетка тела — в Ауре. Всё остальное — обычные показатели: обычный рейдер у
 * огня, кукла и Кукловод (в Ауре или нет), Искра вне Ауры («остыл»).
 */
export function sparkInFireAura(e: FireSubject, map: MapSnapshot): boolean {
  return e.spark && isSparkKind(e.kind) && inFireAura(map, e.x, e.y);
}

/**
 * Урон атаки Искры по [К]: в Ауре — база × meleeDamagePct для ближнего боя,
 * округление вниз (порядок урона спеки: «(база × melee%) floor»; множитель
 * Сложности Рейда, когда появится в sim, идёт после — тем же floor). Дальняя
 * атака — rangedDamagePct = 100: урон не растёт. Не Искра, вне Ауры или pct 100 —
 * то же число бит в бит (плоская регресс: дальний урон функция не касается).
 */
export function fireAttackDamage(e: FireSubject, map: MapSnapshot, kind: 'melee' | 'ranged', damage: number): number {
  const pct = kind === 'melee' ? FIRE.meleeDamagePct : FIRE.rangedDamagePct;
  if (pct === 100 || !sparkInFireAura(e, map)) return damage;
  return Math.floor((damage * pct) / 100);
}
