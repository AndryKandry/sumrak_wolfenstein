/**
 * Оружие оперативника (SUMWOLF-5): курок, выстрел, ближний бой.
 *
 * Модель — спека баланса §3.3, числа — [К] WEAPONS и COMBAT (data/stats.ts):
 *  - ЛУЧ. Направление = угол взгляда + θ, θ равномерно в [−σ; +σ], σ = spreadDeg.
 *    Один вызов rng на снаряд: u = rng(); θ = (u − 0,5) · 2σ. Число обращений к
 *    rng на выстрел фиксировано (у «Марсельезы» всегда 5 дробин) — детерминизм
 *    (ADR-0002). Крит «Судьи» — центральные judgeCritPct % броска: крит
 *    совпадает с точным выстрелом.
 *  - ПОПАДАНИЕ. Снаряд поражает ближайшую по лучу цель до первой стены или
 *    rangeCells, если перпендикуляр от центра цели не больше её hitRadius
 *    (combat.ts, rays.ts). Урон — damageEnemy: броня, Щит рабов, боль, смерть.
 *  - БЛИЖНИЙ БОЙ. Удар — сектор meleeArcDeg вокруг взгляда до meleeRangeCells;
 *    бьёт всех в секторе, стена закрывает. Боеприпаса и шума нет («Скрытное»).
 *  - ШУМ. Каждый выстрел слышен в радиусе noiseRadiusCells (combat.ts, makeNoise).
 *
 * КУРОК (commands.ts): TriggerCmd — уровень, FireCmd — пара «зажат → отпущен»
 * в одном тике, то есть нажатие. Автоматические стволы стреляют, пока курок
 * зажат, темпом cooldownTicks; полуавтомат и ближний бой — один раз на нажатие
 * (переход «отпущен → зажат»). Какой ствол автоматический — arsenal.ts.
 *
 * ПЕРЕЗАРЯДКА автоматическая (DOOM-стиль): пустая обойма и попытка огня.
 * Ручная перезарядка не решена game-designer — команды нет.
 *
 * СМЕНА СТВОЛА — arsenal.ts (SwitchCmd, SelectCmd, задержка COMBAT, О-8).
 * «Персей» Оператора — perseus.ts; здесь только его команды и порядок тика.
 *
 * ПОРЯДОК ТИКА фиксирован: охлаждение «Персея» → перезарядка активного ствола
 * → попытка огня → снаряды «Шара».
 *
 * ЕЩЁ НЕ ЗАВЕДЕНО — ждёт контракта architect (ADR-0004 п. 15: вид события идёт
 * вместе с потребителем): события выстрела и попадания. Потребители названы:
 * звук выстрела и попадания — SUMWOLF-12 (audio), отдача оружия — DESIGN
 * §4.9.5 (render). Из полей снапшота выстрел не выводится: кадр покрывает
 * несколько тиков, а у клинка состояния нет.
 */
import {
  PERSEUS_ACTIVE,
  cycleWeapon,
  finishReload,
  isAutomatic,
  selectSlot,
  startReload,
  type ArsenalState,
  type WeaponState,
} from './arsenal';
import { damageEnemy, firstTargetAlongRay, isEnemyTarget, makeNoise, type HitOptions } from './combat';
import { COMBAT, type WeaponBalance, type WeaponId } from './data/stats';
import { lineClear } from './rays';
import { PLAYER_ID } from './player';
import { coolPerseus, nextScheme, stepPerseus, stepProjectiles } from './perseus';
import type { SimState } from './state';

/** Градус в радиан. */
const DEG_TO_RAD = Math.PI / 180;

/** Что попадание знает о своём снаряде (combat.ts): ствол Арсенала Щит рабов не пробивает. */
function hitOf(w: WeaponBalance): HitOptions {
  return { piercing: w.piercing, piercesSlaveShield: false, painBonusPct: w.painBonusPct };
}

/**
 * TriggerCmd: курок зажат или отпущен. Переход «отпущен → зажат» — нажатие
 * этого тика; повтор «зажат» ничего не меняет (уровень, а не событие).
 */
export function applyTrigger(s: SimState, held: boolean): void {
  const a = s.player.arsenal;
  if (!held) {
    a.triggerHeld = false;
    return;
  }
  if (!a.triggerHeld) a.triggerPressTick = s.tick;
  a.triggerHeld = true;
}

/** FireCmd — одно нажатие: пара «trigger зажат → отпущен» в одном тике (commands.ts). */
export function applyFire(s: SimState): void {
  applyTrigger(s, true);
  applyTrigger(s, false);
}

/** SwitchCmd: следующий имеющийся ствол по кругу (arsenal.ts). */
export function applySwitch(s: SimState): void {
  cycleWeapon(s.player.arsenal, s.tick);
}

/** SelectCmd: прямой выбор слота; индекс вне 0..5 и пустой слот ничего не меняют. */
export function applySelect(s: SimState, slot: number): void {
  selectSlot(s.player.arsenal, slot, s.tick);
}

/**
 * SchemeCmd: следующая Схема Персея — по кругу, в порядке словаря. «Не к
 * месту» (Персея нет, пересборка идёт) sim просто не применяет. Событие — в
 * тик пересборки: schemeId в снапшоте с этого же тика новый (контракт types.ts).
 */
export function applyScheme(s: SimState): void {
  const ps = s.player.arsenal.perseus;
  if (ps === null) return;
  const scheme = nextScheme(ps, s.tick);
  if (scheme !== null) s.events.emit(s.tick + 1, { kind: 'schemeSwitched', playerId: PLAYER_ID, schemeId: scheme });
}

/** Тик оружия: идёт после шага оперативника — луч уходит из позиции и под углом этого тика. */
export function stepWeapons(s: SimState): void {
  const a = s.player.arsenal;
  const perseus = a.perseus;
  const tick = s.tick;
  if (perseus !== null) coolPerseus(s, perseus);
  const activePerseus = a.active === PERSEUS_ACTIVE;
  if (activePerseus) {
    if (perseus !== null && stepPerseus(s, perseus, true) === 'failed') {
      s.events.emit(tick + 1, { kind: 'perseusFailed', playerId: PLAYER_ID });
    }
  } else {
    // «Персей» опущен: покой идёт, шкала остывает.
    if (perseus !== null) stepPerseus(s, perseus, false);
    const weapon = a.weapons[a.active];
    if (weapon !== undefined) {
      finishReload(a, weapon, tick);
      const pressed = a.triggerPressTick === tick;
      if (pressed || (a.triggerHeld && isAutomatic(weapon.weaponId))) tryFire(s, a, weapon);
    }
  }
  stepProjectiles(s);
}

/**
 * Попытка огня стволом Арсенала. Не готов (смена ствола, кулдаун, перезарядка)
 * — выстрела нет. Пустая обойма — автоматическая перезарядка; когда и запас
 * кончился, курок щёлкает вхолостую.
 */
function tryFire(s: SimState, a: ArsenalState, w: WeaponState): void {
  const tick = s.tick;
  if (tick < a.readyTick || tick < w.cooldownUntil || w.reloadEndTick >= 0) return;
  if (w.ammo === 0) {
    startReload(a, w, tick);
    return;
  }
  w.cooldownUntil = tick + w.balance.cooldownTicks;
  if (w.ammo !== null) w.ammo--;
  if (w.balance.fireMode === 'melee') swingMelee(s, w.balance);
  else fireHitscan(s, w.weaponId, w.balance);
  makeNoise(s, s.player.x, s.player.y, w.balance.noiseRadiusCells);
}

/** Выстрел дальнего ствола: по снаряду — свой бросок разброса и своя первая цель по лучу. */
function fireHitscan(s: SimState, weaponId: WeaponId, w: WeaponBalance): void {
  const p = s.player;
  // Дальность — [К] rangeCells; «до стены» (null) бывает только у ближнего боя.
  const range = w.rangeCells ?? Math.hypot(s.map.width, s.map.height);
  for (let pellet = 0; pellet < w.pellets; pellet++) {
    const u = s.rng();
    const theta = (u - 0.5) * 2 * w.spreadDeg * DEG_TO_RAD;
    const dirX = Math.cos(p.angle + theta);
    const dirY = Math.sin(p.angle + theta);
    const crit = weaponId === 'judge' && Math.abs(u - 0.5) * 200 <= COMBAT.judgeCritPct;
    const target = firstTargetAlongRay(s, p.x, p.y, dirX, dirY, range);
    if (target !== null) damageEnemy(s, target, crit ? w.damage * COMBAT.critMult : w.damage, hitOf(w));
  }
}

/** Удар ближнего боя: все враги в секторе meleeArcDeg до meleeRangeCells, стена закрывает. */
function swingMelee(s: SimState, w: WeaponBalance): void {
  const p = s.player;
  const range = w.meleeRangeCells;
  if (range === null) return;
  const half = ((w.meleeArcDeg ?? 0) * DEG_TO_RAD) / 2;
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const vx = e.x - p.x;
    const vy = e.y - p.y;
    if (vx * vx + vy * vy > range * range) continue;
    const diff = Math.atan2(vy, vx) - p.angle;
    const turned = Math.atan2(Math.sin(diff), Math.cos(diff));
    if (Math.abs(turned) > half) continue;
    if (!lineClear(s.map, s.doors, p.x, p.y, e.x, e.y)) continue;
    damageEnemy(s, e, w.damage, hitOf(w));
  }
}
