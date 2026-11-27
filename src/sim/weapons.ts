/**
 * Оружие оперативника (SUMWOLF-5): курок, выстрел, ближний бой.
 *
 * Модель — спека баланса §3.3, числа — [К] из data/stats.ts (WEAPONS, COMBAT,
 * ADRENALINE):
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
 * АДРЕНАЛИН (Штурмовик, abilities.ts): на всплеске интервал ствола короче —
 * max(ADRENALINE.minCooldownTicks, round(cd · 3 / 4)), спека §3.3, п. 6
 * (+1 Действие из 3, канон ст. 14). Интервал задаётся выстрелу в момент
 * выстрела: начатая пауза не пересчитывается. Перезарядка и смена ствола от
 * Адреналина не зависят.
 *
 * КУРОК (commands.ts): TriggerCmd — уровень, FireCmd — пара «зажат → отпущен»
 * в одном тике, то есть нажатие. Держать курок — стрелять темпом cooldownTicks,
 * и так работает ЛЮБОЙ ствол: автоматический, полуавтомат («Судья») и клинок
 * (SUMWOLF-93, DOOM-пистолет). Фронт курка («отпущен → зажат») даёт первый
 * выстрел; дальше темп задаёт тик, а не ввод. До этого полуавтомат и ближний
 * бой били один раз на нажатие: темп «Судьи» 2,5/с требовал ≥ 2,5 нажатий/с, а
 * клавиатура без автоповтора и агент E2E дают 1–2. Максимум темпа не изменился
 * ни у одного ствола — кулдаун и был потолком; изменилось только то, что
 * потолок достижим удержанием.
 *
 * [К] WEAPONS.*.automatic (О-8b) sim с тех пор НЕ читает — все стволы стреляют
 * под зажатым курком одинаково. Флаг остаётся в данных за game-designer
 * (спека баланса §4.2 и §10.4: формулировка О-8b ждёт его подтверждения).
 * «Персей» и так стрелял под зажатым курком (perseus.ts).
 *
 * ПЕРЕЗАРЯДКА автоматическая (DOOM-стиль): пустая обойма и попытка огня.
 * Ручная перезарядка не решена game-designer — команды нет.
 *
 * СМЕНА СТВОЛА — arsenal.ts (SwitchCmd, SelectCmd, задержка COMBAT, О-8).
 * «Персей» Оператора — perseus.ts; здесь только его команды и порядок тика.
 *
 * ПЕРЕЗАРЯДКА автоматическая (DOOM-стиль): пустая обойма и попытка огня.
 * Ручная перезарядка не решена game-designer — команды нет. Завершается
 * перезарядка к следующему тику, после попытки огня текущего: ствол готов
 * с тика reloadEndTick, ход — PlayerSnapshot.reloadProgress.
 *
 * ПОРЯДОК ТИКА фиксирован: охлаждение «Персея» → попытка огня активного
 * ствола (она же начинает перезарядку) → завершение перезарядки к следующему
 * тику → снаряды «Шара».
 *
 * СОБЫТИЯ (ADR-0004 п. 19): выстрел оперативника — playerShot — записывает
 * этот модуль: для стволов Арсенала в tryFire, для «Персея» в stepWeapons (до
 * perseusFailed того же тика). Событие идёт ПРЕЖДЕ попаданий своего выстрела
 * — порядок возникновения (контракт SimEvent); попадания записывает combat.ts
 * (enemyHit, playerHit). Выстрела не было (кулдаун, перезарядка, смена ствола,
 * Отказ, пустая обойма) — события нет. Потребители: звук (SUMWOLF-12), вспышка
 * (DESIGN §2.8), отдача (DESIGN §4.9.5).
 */
import { adrenalineBurstActive } from './abilities';
import {
  PERSEUS_ACTIVE,
  PERSEUS_WEAPON_ID,
  cycleWeapon,
  finishReload,
  selectSlot,
  startReload,
  type ArsenalState,
  type WeaponState,
} from './arsenal';
import { PLAYER_ID, damageEnemy, firstTargetAlongRay, isEnemyTarget, makeNoise, type HitOptions } from './combat';
import { ADRENALINE, COMBAT, type WeaponBalance, type WeaponId } from './data/stats';
import { lineClear } from './rays';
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

/** SelectCmd: прямой выбор слота Арсенала 1..6; слот вне 1..6 и пустой ничего не меняют (arsenal.ts). */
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
    if (perseus !== null) {
      // Событие выстрела записывается изнутри шага «Персея» — до fireScheme,
      // то есть прежде попаданий этого выстрела.
      const shot = stepPerseus(s, perseus, true, (scheme) => {
        s.events.emit(tick + 1, { kind: 'playerShot', playerId: PLAYER_ID, weaponId: PERSEUS_WEAPON_ID, schemeId: scheme });
      });
      // Выстрел, которым «Персей» довёл Перегрев до Отказа, — тоже playerShot:
      // снаряд ушёл; в том же тике за ним идёт perseusFailed (контракт types.ts).
      if (shot === 'failed') s.events.emit(tick + 1, { kind: 'perseusFailed', playerId: PLAYER_ID });
    }
  } else {
    // «Персей» опущен: покой идёт, шкала остывает.
    if (perseus !== null) stepPerseus(s, perseus, false);
    const weapon = a.weapons[a.active];
    if (weapon !== undefined) {
      // Фронт курка или удержание: стреляет любой ствол, темпом cooldownTicks
      // (SUMWOLF-93). FireCmd зажимает и отпускает курок в одном тике — он
      // узнаётся по тику нажатия, а не по уровню.
      const pressed = a.triggerPressTick === tick;
      if (pressed || a.triggerHeld) tryFire(s, a, weapon);
      // Перезарядка завершается к СЛЕДУЮЩЕМУ тику и после попытки огня этого:
      // ствол готов с тика reloadEndTick, как и прежде, а на границе тика
      // состояние согласовано — перезарядки нет и обойма уже полная. Иначе
      // снапшот тика reloadEndTick показал бы ход 1 при пустой обойме, а HUD
      // в тике завершения — «Пусто» (контракт reloadProgress, ADR-0004 п. 20).
      finishReload(a, weapon, tick + 1);
    }
  }
  stepProjectiles(s);
}

/**
 * Интервал ствола для выстрела на этом тике: WEAPONS.cooldownTicks, на всплеске
 * Адреналина — темп ×4/3 (COMBAT.adrenalineRateNum / Den), но не ниже
 * ADRENALINE.minCooldownTicks.
 */
function cooldownTicks(s: SimState, balance: WeaponBalance): number {
  if (!adrenalineBurstActive(s.player, s.tick)) return balance.cooldownTicks;
  const burst = Math.round((balance.cooldownTicks * COMBAT.adrenalineRateDen) / COMBAT.adrenalineRateNum);
  return Math.max(ADRENALINE.minCooldownTicks, burst);
}

/**
 * Попытка огня стволом Арсенала. Не готов (смена ствола, кулдаун, перезарядка)
 * — выстрела нет. Пустая обойма — автоматическая перезарядка; когда и запас
 * кончился, курок щёлкает вхолостую.
 *
 * Выстрел — событие playerShot (ADR-0004 п. 19), одно на выстрел; для ближнего
 * боя это взмах клинка. Записывается до огня: прежде попаданий этого выстрела.
 */
function tryFire(s: SimState, a: ArsenalState, w: WeaponState): void {
  const tick = s.tick;
  if (tick < a.readyTick || tick < w.cooldownUntil || w.reloadEndTick >= 0) return;
  if (w.ammo === 0) {
    startReload(a, w, tick);
    return;
  }
  w.cooldownUntil = tick + cooldownTicks(s, w.balance);
  if (w.ammo !== null) w.ammo--;
  s.events.emit(tick + 1, { kind: 'playerShot', playerId: PLAYER_ID, weaponId: w.weaponId });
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
