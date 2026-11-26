/**
 * «Персей» — модульная плазменная винтовка Оператора (SUMWOLF-5).
 *
 * Канон (MCP `sumrak`): ст. 28 «Оператор экспериментального оружия МИСП» —
 * модульная конструкция Персея: пересборка под задачу, два Действия в бою;
 * ст. 1096 — плазменная винтовка «Персей»: 4 действия, 6d10+10, 15 пробитий,
 * обойма на 3 выстрела («Болт» — базовая конфигурация); ст. 590 «Перегрев» —
 * очки перегрева, урон стрелку и потеря действий. Игровая трактовка —
 * GLOSSARY («Персей», «Схема Персея», «Перегрев») и спека баланса §4.4–4.5;
 * числа — [К] PERSEUS и PERSEUS_SCHEMES (data/stats.ts).
 *
 * ЧТО ЗДЕСЬ:
 *  - ЧЕТЫРЕ СХЕМЫ, переключение одной клавишей (SchemeCmd принимает weapons.ts):
 *    «Поток», «Дуга», «Болт», «Шар». Пересборка — PERSEUS.schemeSwitchTicks,
 *    огонь заблокирован; во время пересборки schemeId уже тот, что будет
 *    стрелять по готовности (контракт types.ts).
 *  - ПЕРЕГРЕВ — PlayerState.resource в единицах шкалы (0..heatMaxUnits):
 *    начисляется за каждый выстрел, и в молоко тоже (канон: «кубы на урон
 *    кидаются и при промахе»). На достигшем максимума выстреле — ОТКАЗ:
 *    «Персей» опущен, урон стрелку; огонь возвращается, когда шкала остынет
 *    ниже heatReleaseUnits.
 *  - ПАДАЕТ В ПОКОЕ: охлаждение идёт только после coolDelayTicks тиков без
 *    выстрела и без перезарядки «Персея», затем coolUnits за coolIntervalTicks.
 *    Другой ствол в руках — тоже покой: «Персей» за спиной остывает.
 *  - СНАРЯД «Шара»: медленный (канон — взрывающийся снаряд), летит в sim по
 *    тикам до стены или цели и взрывается радиусом splashCells.
 *
 * События (perseusFailed, schemeSwitched) эмитит weapons.ts — он же принимает
 * команды; этот модуль о журнале не знает, как combat.ts не знает о boss.ts.
 *
 * ЧЕГО ЗДЕСЬ НЕТ — ждёт контрактов (architect):
 *  - снаряд «Шара» в снапшоте: виду сущности или полю рендера взяться неоткуда,
 *    пока их нет, полёт «Шара» в кадре не виден;
 *  - события выстрела и попадания — звук (SUMWOLF-12) и отдача (DESIGN §4.9.5).
 */
import { damageEnemy, firstTargetAlongRay, isEnemyTarget, makeNoise, targetsAlongRay, type HitOptions } from './combat';
import type { EntityState } from './entities';
import { lineClear, rayDistance } from './rays';
import type { SimState } from './state';
import { TICK_SEC } from './tick';
import { COMBAT, PERSEUS, PERSEUS_SCHEMES, PUPPETEER, WEAPONS, type SchemeBalance, type SchemeId } from './data/stats';

/** Градус в радиан. */
const DEG_TO_RAD = Math.PI / 180;

/** Схемы — порядок словаря PERSEUS_SCHEMES: по нему идёт пересборка «по кругу». */
const SCHEME_IDS: readonly SchemeId[] = Object.keys(PERSEUS_SCHEMES) as SchemeId[];

/** Стартовая Схема — «Болт», базовая конфигурация канона (ст. 1096). */
const START_SCHEME: SchemeId = 'bolt';

/** Попадание «Персея»: пробитие 15 (канон) и Щит рабов Кукловода ему не помеха (В-3). */
const PERSEUS_HIT: HitOptions = {
  piercing: PERSEUS.piercing,
  piercesSlaveShield: PUPPETEER.shieldPiercedByPerseus,
  painBonusPct: 0,
};

/** «Персей» — внутреннее состояние Оператора. Мутирует только sim. */
export interface PerseusState {
  /** Активная Схема (GLOSSARY «Схема Персея»). */
  scheme: SchemeId;
  /** Тик готовности пересборки; -1 — «Персей» собран. */
  reassembleUntilTick: number;
  /** Обоймы по Схемам — сохраняются при пересборке. */
  readonly magazine: Record<SchemeId, number>;
  /** Тик, с которого «Персей» снова готов к выстрелу (PERSEUS_SCHEMES.cooldownTicks). */
  cooldownUntil: number;
  /** Тик окончания перезарядки; -1 — перезарядки нет. */
  reloadEndTick: number;
  /** Отказ (GLOSSARY «Перегрев»): держится, пока Перегрев не упадёт ниже PERSEUS.heatReleaseUnits. */
  jammed: boolean;
  /** Тиков подряд без выстрела и без перезарядки «Персея» — покой, с которого идёт охлаждение. */
  idleTicks: number;
}

/** Снаряд «Шара» в полёте — внутреннее состояние sim (в снапшот не входит). */
export interface ProjectileState {
  x: number;
  y: number;
  readonly dirX: number;
  readonly dirY: number;
  /** Шаг за тик, клеток. */
  readonly speed: number;
  /** Урон в эпицентре. */
  readonly damage: number;
  readonly splashCells: number;
  readonly splashEdgePct: number;
}

/** Новый «Персей»: «Болт» собран, все обоймы полные (запас плазмы бесконечен — AMMO.plasma). */
export function createPerseus(): PerseusState {
  const magazine = {} as Record<SchemeId, number>;
  for (const id of SCHEME_IDS) magazine[id] = PERSEUS_SCHEMES[id].magazine;
  return {
    scheme: START_SCHEME,
    reassembleUntilTick: -1,
    magazine,
    cooldownUntil: 0,
    reloadEndTick: -1,
    jammed: false,
    idleTicks: 0,
  };
}

/**
 * SchemeCmd: следующая Схема по кругу, в порядке словаря. null — «не к месту»:
 * пересборка уже идёт (команда не копится). Пересборка блокирует огонь и
 * сбрасывает готовность и перезарядку Схемы: собранное стреляет по готовности.
 */
export function nextScheme(ps: PerseusState, tick: number): SchemeId | null {
  if (tick < ps.reassembleUntilTick) return null;
  const at = SCHEME_IDS.indexOf(ps.scheme);
  const next = SCHEME_IDS[(at + 1) % SCHEME_IDS.length] ?? START_SCHEME;
  ps.scheme = next;
  ps.reassembleUntilTick = tick + PERSEUS.schemeSwitchTicks;
  ps.cooldownUntil = tick;
  ps.reloadEndTick = -1;
  return next;
}

/**
 * Охлаждение в покое и снятие Отказа — ДО попытки огня, как в модели
 * game-designer (balance-smoke, heatSim): остывший ниже порога ствол стреляет
 * в том же тике, не тиком позже.
 */
export function coolPerseus(s: SimState, ps: PerseusState): void {
  const rest = ps.idleTicks - PERSEUS.coolDelayTicks;
  if (rest >= 0 && rest % PERSEUS.coolIntervalTicks === 0) {
    s.player.resource = Math.max(0, s.player.resource - PERSEUS.coolUnits);
  }
  if (ps.jammed && s.player.resource < PERSEUS.heatReleaseUnits) ps.jammed = false;
}

/** Что сделал активный «Персей» на тике. */
export type PerseusShot = 'none' | 'reload' | 'fired' | 'failed';

/**
 * Тик «Персея»: закончить перезарядку, выстрелить, если курок требует, и
 * отсчитать покой. «Персей» автоматический: зажатый курок держит огонь темпом
 * Схемы. Перезарядка автоматическая — по пустой обойме Схемы.
 *
 * `active` false — Оператор с другим стволом в руках: «Персей» не стреляет
 * (перезарядка за спиной уже снята сменой), но покой идёт и шкала остывает.
 *
 * 'failed' — выстрел довёл Перегрев до максимума: Отказ наступает ПОСЛЕ
 * выстрела, снаряд уходит, как в модели спеки (устойчивый урон, П-4).
 */
export function stepPerseus(s: SimState, ps: PerseusState, active: boolean): PerseusShot {
  const a = s.player.arsenal;
  const tick = s.tick;
  const balance = PERSEUS_SCHEMES[ps.scheme];
  let result: PerseusShot = 'none';
  // Покой рвёт только выстрел и перезарядка «Персея» (PERSEUS.coolDelayTicks).
  let busy = false;

  if (active) {
    // Перезарядка завершилась: обойма полная. Тик завершения — уже не перезарядка.
    if (ps.reloadEndTick >= 0 && tick >= ps.reloadEndTick) {
      ps.reloadEndTick = -1;
      ps.magazine[ps.scheme] = balance.magazine;
    }

    const pressed = a.triggerPressTick === tick;
    const blocked = ps.jammed || tick < a.readyTick || tick < ps.reassembleUntilTick || ps.reloadEndTick >= 0;
    busy = ps.reloadEndTick >= 0;
    if (!blocked && (pressed || a.triggerHeld) && tick >= ps.cooldownUntil) {
      const left = ps.magazine[ps.scheme];
      if (left <= 0) {
        ps.reloadEndTick = tick + balance.reloadTicks;
        busy = true;
        result = 'reload';
      } else {
        ps.magazine[ps.scheme] = left - 1;
        ps.cooldownUntil = tick + balance.cooldownTicks;
        fireScheme(s, ps.scheme, balance);
        makeNoise(s, s.player.x, s.player.y, perseusNoiseCells());
        // Перегрев — и за промах (канон, ст. 590).
        s.player.resource += balance.heatUnits;
        if (s.player.resource >= PERSEUS.heatMaxUnits) {
          failPerseus(s);
          result = 'failed';
        } else {
          result = 'fired';
        }
        busy = true;
      }
    }
  }
  ps.idleTicks = busy ? 1 : ps.idleTicks + 1;
  return result;
}

/** Отказ: «Персей» опущен до охлаждения; урон стрелку не смертелен — HP не ниже 1 (GLOSSARY «Перегрев»). */
function failPerseus(s: SimState): void {
  const ps = s.player.arsenal.perseus;
  if (ps === null) return;
  ps.jammed = true;
  s.player.hp = Math.max(1, s.player.hp - PERSEUS.failSelfDamage);
}

/** Выстрел активной Схемы: лучи — мгновенные (спека §4.4 допускает модель луча с трассером), «Шар» — снаряд. */
function fireScheme(s: SimState, scheme: SchemeId, balance: SchemeBalance): void {
  const p = s.player;
  const damage = balance.damage[0] ?? 0;
  if (scheme === 'arc') {
    // «Дуга» захватывает цель конусом (spreadDeg — полуширина конуса), без разброса.
    fireArc(s, balance);
    return;
  }
  // Один вызов rng на снаряд (спека §3.3): число обращений зависит только от Схемы.
  const u = s.rng();
  const theta = (u - 0.5) * 2 * balance.spreadDeg * DEG_TO_RAD;
  const dirX = Math.cos(p.angle + theta);
  const dirY = Math.sin(p.angle + theta);
  if (scheme === 'ball') {
    // «Шар» — обязательно снаряд (канон): медленный, взрывается при встрече.
    s.projectiles.push({
      x: p.x,
      y: p.y,
      dirX,
      dirY,
      speed: balance.projectileSpeedPerSec * TICK_SEC,
      damage,
      splashCells: balance.splashCells,
      splashEdgePct: balance.splashEdgePct,
    });
    return;
  }
  // «Поток» бьёт первую цель по лучу, «Болт» прошивает насквозь всех до стены.
  // Дальность «Персея» — до первой стены: канонные 500 м (250 кл) длиннее
  // любой карты среза, отдельного [К] нет.
  const range = Math.hypot(s.map.width, s.map.height);
  if (scheme === 'bolt') {
    for (const target of targetsAlongRay(s, p.x, p.y, dirX, dirY, range)) {
      damageEnemy(s, target, damage, PERSEUS_HIT);
    }
    return;
  }
  const first = firstTargetAlongRay(s, p.x, p.y, dirX, dirY, range);
  if (first !== null) damageEnemy(s, first, damage, PERSEUS_HIT);
}

/**
 * «Дуга» — дугомет: цепочка до трёх целей. Первую захватывает конус ±spreadDeg
 * вокруг взгляда (ближайшая в конусе с прямой видимостью), следующую ищет
 * звено chainCells от предыдущей — тоже по прямой видимости: стена рвёт цепочку.
 * Урон звеньев — damage[0..2] по порядку.
 */
function fireArc(s: SimState, balance: SchemeBalance): void {
  const p = s.player;
  const half = balance.spreadDeg * DEG_TO_RAD;
  const reach = Math.hypot(s.map.width, s.map.height);
  const struck: EntityState[] = [];
  let fromX = p.x;
  let fromY = p.y;
  for (const damage of balance.damage) {
    const limit = struck.length === 0 ? reach : balance.chainCells;
    let target: EntityState | null = null;
    let best = limit;
    for (const e of s.entities) {
      if (!isEnemyTarget(e) || struck.includes(e)) continue;
      const vx = e.x - fromX;
      const vy = e.y - fromY;
      const dist = Math.sqrt(vx * vx + vy * vy);
      if (dist > best) continue;
      if (struck.length === 0) {
        const diff = Math.atan2(vy, vx) - p.angle;
        const turned = Math.atan2(Math.sin(diff), Math.cos(diff));
        if (Math.abs(turned) > half) continue;
      }
      if (!lineClear(s.map, s.doors, fromX, fromY, e.x, e.y)) continue;
      target = e;
      best = dist;
    }
    if (target === null) break;
    struck.push(target);
    damageEnemy(s, target, damage, PERSEUS_HIT);
    fromX = target.x;
    fromY = target.y;
  }
}

/**
 * Тик снарядов: шаг по лучу, встреча с целью или стеной — взрыв. Прямое
 * попадание — взрыв в центре цели: это и есть эпицентр (полный урон), соседям
 * дистанция считается от него.
 */
export function stepProjectiles(s: SimState): void {
  const projectiles = s.projectiles;
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const shot = projectiles[i];
    if (shot === undefined) continue;
    const wall = rayDistance(s.map, s.doors, shot.x, shot.y, shot.dirX, shot.dirY, shot.speed);
    let reach = wall;
    let target: EntityState | null = null;
    for (const e of s.entities) {
      if (!isEnemyTarget(e)) continue;
      const enter = segmentHitsCircle(shot.x, shot.y, shot.dirX, shot.dirY, reach, e.x, e.y, e.hitRadius);
      if (enter >= 0 && enter < reach) {
        reach = enter;
        target = e;
      }
    }
    if (target === null && reach >= shot.speed) {
      // Ни цели, ни стены на длине шага: снаряд летит дальше.
      shot.x += shot.dirX * shot.speed;
      shot.y += shot.dirY * shot.speed;
      continue;
    }
    if (target !== null) explode(s, target.x, target.y, shot);
    else explode(s, shot.x + shot.dirX * reach, shot.y + shot.dirY * reach, shot);
    projectiles.splice(i, 1);
  }
}

/**
 * Расстояние вдоль отрезка (x, y) → (x + dx·len, y + dy·len), на котором снаряд
 * впервые касается круга цели; -1 — отрезок круг не задевает. Направление —
 * единичный вектор. Точка касания — вход в круг, а не его центр: снаряд не
 * пролетает сквозь фигуру.
 */
function segmentHitsCircle(x: number, y: number, dx: number, dy: number, len: number, tx: number, ty: number, hitRadius: number): number {
  const vx = tx - x;
  const vy = ty - y;
  const along = vx * dx + vy * dy;
  const r2 = hitRadius * hitRadius;
  const perp2 = vx * vx + vy * vy - along * along;
  if (perp2 > r2) return -1;
  const reach = Math.sqrt(r2 - perp2);
  const enter = along - reach;
  // Цель за спиной либо дальше конца шага.
  if (along + reach < 0 || enter > len) return -1;
  return Math.max(0, enter);
}

/** Взрыв «Шара»: все враги в радиусе, стена закрывает, как от луча. */
function explode(s: SimState, x: number, y: number, shot: ProjectileState): void {
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > shot.splashCells) continue;
    if (!lineClear(s.map, s.doors, x, y, e.x, e.y)) continue;
    damageEnemy(s, e, splashDamage(shot.damage, shot.splashCells, shot.splashEdgePct, distance), PERSEUS_HIT);
  }
}

/** Урон «Шара» по дистанции: в эпицентре — весь, к краю радиуса спадает до splashEdgePct (спека §4.4). */
function splashDamage(damage: number, splashCells: number, edgePct: number, distance: number): number {
  const lost = Math.floor(((100 - edgePct) * distance) / splashCells);
  return Math.max(COMBAT.minDamage, Math.floor((damage * (100 - lost)) / 100));
}

/**
 * Радиус шума выстрела «Персея». [К] нет — запрос game-designer
 * (PERSEUS.noiseRadiusCells). По критерию О-7c выстрел слышен, бесшумным
 * бывает только ближний бой; бесшумная основная винтовка Оператора снимала бы
 * крыло без тревоги. Пока — как у винтовки (WEAPONS.persival.noiseRadiusCells).
 */
function perseusNoiseCells(): number {
  return WEAPONS.persival.noiseRadiusCells;
}

/** Поля блока Оператора в снапшоте (контракт types.ts): выдаются только у Оператора и вместе. */
export interface PerseusSnapshotFields {
  readonly schemeId: SchemeId;
  readonly perseusJammed: boolean;
  readonly schemeProgress?: number;
}

/** schemeProgress — ход пересборки 0..1, только пока она идёт: поля нет — «Персей» собран. */
export function perseusSnapshotFields(ps: PerseusState, tick: number): PerseusSnapshotFields {
  const left = ps.reassembleUntilTick - tick;
  if (left <= 0) return { schemeId: ps.scheme, perseusJammed: ps.jammed };
  return { schemeId: ps.scheme, perseusJammed: ps.jammed, schemeProgress: 1 - left / PERSEUS.schemeSwitchTicks };
}
