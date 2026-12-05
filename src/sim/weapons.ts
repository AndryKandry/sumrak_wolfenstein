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
 * ПЕРЕЗАРЯДКА автоматическая (О-19; ручной нет — команда не решена
 * game-designer). Инвариант О-19b (SUMWOLF-180, спека §4.7): активный ствол с
 * пустой обоймой при наличии запаса ВСЕГДА в перезарядке. Старт — тем же тиком,
 * что выстрел, опустошивший обойму (tryFire), без курка и без кулдауна; ствол,
 * ставший активным с пустой обоймой (смена сняла перезарядку брошенного),
 * заряжается сам в тик смены (arsenal.ts activate); он же — в тик ящика
 * патронов, давшего запас пустому стволу в руках (applyAmmoCrate). «Пусто»
 * без хода перезарядки — только честное: конечный запас исчерпан, курок
 * щёлкает вхолостую. Ветка «попытка огня при ammo === 0 → startReload» в
 * tryFire — страховка, достижимая лишь при пустом запасе. Завершается
 * перезарядка к следующему тику, после попытки огня текущего: ствол готов с тика
 * reloadEndTick, ход — PlayerSnapshot.reloadProgress.
 *
 * СМЕНА СТВОЛА — arsenal.ts (SwitchCmd, SelectCmd, задержка COMBAT, О-8).
 * «Персей» Оператора — perseus.ts; здесь только его команды и порядок тика.
 *
 * ОТРЯД (ADR-0007). Каждая функция получает оперативника аргументом (`p`):
 * чей курок, чей ствол, чей выстрел. Оружие шагает у каждого живого по
 * возрастанию номера (sim.ts: stepWeapons на оперативника, затем stepProjectiles
 * один раз на тик — снаряды летят из общего списка). Огонь по своим выключен
 * построением (SQUAD.friendlyFire): лучи, дробь, клинок и взрыв идут только по
 * врагам — цели-оперативники в их списках нет.
 *
 * КАДР 'attack' (контракт PlayerSnapshot.anim): тот же тик, что событие
 * playerShot, на один тик — дальше шаг выставляет walk/idle заново
 * (player.ts). Идущий не дёргается: у сдвинувшегося на этом тике кадр
 * остаётся 'walk' (в контракте 'walk' — «сдвинулся на этом тике» — идёт
 * первым).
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
import { startAnim } from './anim';
import { bodiesOverlapZ } from './collision';
import { damageEnemy, firstTargetAlongRay, isEnemyTarget, makeNoise, type HitOptions } from './combat';
import { ADRENALINE, COMBAT, type WeaponBalance, type WeaponId } from './data/stats';
import { atan2, cos, sin } from './math';
import type { PlayerState } from './player';
import { lineClear } from './rays';
import { coolPerseus, nextScheme, stepPerseus } from './perseus';
import type { SimState } from './state';
import { PITCH_UNITS_PER_SLOPE } from './types';
import { floorUnder } from './world';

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
export function applyTrigger(s: SimState, p: PlayerState, held: boolean): void {
  const a = p.arsenal;
  if (!held) {
    a.triggerHeld = false;
    return;
  }
  if (!a.triggerHeld) a.triggerPressTick = s.tick;
  a.triggerHeld = true;
}

/** FireCmd — одно нажатие: пара «trigger зажат → отпущен» в одном тике (commands.ts). */
export function applyFire(s: SimState, p: PlayerState): void {
  applyTrigger(s, p, true);
  applyTrigger(s, p, false);
}

/** SwitchCmd: следующий имеющийся ствол по кругу (arsenal.ts). */
export function applySwitch(s: SimState, p: PlayerState): void {
  cycleWeapon(p.arsenal, s.tick);
}

/** SelectCmd: прямой выбор слота Арсенала 1..6; слот вне 1..6 и пустой ничего не меняют (arsenal.ts). */
export function applySelect(s: SimState, p: PlayerState, slot: number): void {
  selectSlot(p.arsenal, slot, s.tick);
}

/**
 * SchemeCmd: следующая Схема Персея — по кругу, в порядке словаря. «Не к
 * месту» (Персея нет, пересборка идёт) sim просто не применяет. Событие — в
 * тик пересборки: schemeId в снапшоте с этого же тика новый (контракт types.ts).
 */
export function applyScheme(s: SimState, p: PlayerState): void {
  const ps = p.arsenal.perseus;
  if (ps === null) return;
  const scheme = nextScheme(ps, s.tick);
  if (scheme !== null) s.events.emit(s.tick + 1, { kind: 'schemeSwitched', playerId: p.id, schemeId: scheme });
}

/**
 * Тик оружия ОДНОГО оперативника: идёт после его шага — луч уходит из позиции
 * и под углом этого тика. Снаряды «Шара» летят потом, один раз на тик по общему
 * списку Отряда (sim.ts зовёт stepProjectiles).
 */
export function stepWeapons(s: SimState, p: PlayerState): void {
  const a = p.arsenal;
  const perseus = a.perseus;
  const tick = s.tick;
  if (perseus !== null) coolPerseus(p, perseus);
  const activePerseus = a.active === PERSEUS_ACTIVE;
  if (activePerseus) {
    if (perseus !== null) {
      // Событие выстрела записывается изнутри шага «Персея» — до fireScheme,
      // то есть прежде попаданий этого выстрела.
      const shot = stepPerseus(s, p, perseus, true, (scheme) => {
        noteShot(p, tick);
        s.events.emit(tick + 1, { kind: 'playerShot', playerId: p.id, weaponId: PERSEUS_WEAPON_ID, schemeId: scheme });
      });
      // Выстрел, которым «Персей» довёл Перегрев до Отказа, — тоже playerShot:
      // снаряд ушёл; в том же тике за ним идёт perseusFailed (контракт types.ts).
      if (shot === 'failed') s.events.emit(tick + 1, { kind: 'perseusFailed', playerId: p.id });
    }
  } else {
    // «Персей» опущен: покой идёт, шкала остывает.
    if (perseus !== null) stepPerseus(s, p, perseus, false);
    const weapon = a.weapons[a.active];
    if (weapon !== undefined) {
      // Фронт курка или удержание: стреляет любой ствол, темпом cooldownTicks
      // (SUMWOLF-93). FireCmd зажимает и отпускает курок в одном тике — он
      // узнаётся по тику нажатия, а не по уровню.
      const pressed = a.triggerPressTick === tick;
      if (pressed || a.triggerHeld) tryFire(s, p, a, weapon);
      // Перезарядка завершается к СЛЕДУЮЩЕМУ тику и после попытки огня этого:
      // ствол готов с тика reloadEndTick, как и прежде, а на границе тика
      // состояние согласовано — перезарядки нет и обойма уже полная. Иначе
      // снапшот тика reloadEndTick показал бы ход 1 при пустой обойме, а HUD
      // в тике завершения — «Пусто» (контракт reloadProgress, ADR-0004 п. 20).
      finishReload(a, weapon, tick + 1);
    }
  }
}

/**
 * Кадр 'attack' выстрела (контракт PlayerSnapshot.anim): один тик — тот же,
 * что событие playerShot. Идущему кадр не ставится: у сдвинувшегося на этом
 * тике уже 'walk' (шаг был раньше оружия), и он остаётся.
 */
function noteShot(p: PlayerState, tick: number): void {
  if (p.anim !== 'walk') startAnim(p, 'attack', tick, 1);
}

/**
 * Интервал ствола для выстрела на этом тике: WEAPONS.cooldownTicks, на всплеске
 * Адреналина — темп ×4/3 (COMBAT.adrenalineRateNum / Den), но не ниже
 * ADRENALINE.minCooldownTicks.
 */
function cooldownTicks(s: SimState, p: PlayerState, balance: WeaponBalance): number {
  if (!adrenalineBurstActive(p, s.tick)) return balance.cooldownTicks;
  const burst = Math.round((balance.cooldownTicks * COMBAT.adrenalineRateDen) / COMBAT.adrenalineRateNum);
  return Math.max(ADRENALINE.minCooldownTicks, burst);
}

/**
 * Попытка огня стволом Арсенала. Не готов (смена ствола, кулдаун, перезарядка)
 * — выстрела нет. Пустая обойма — автоматическая перезарядка; когда и запас
 * кончился, курок щёлкает вхолостую.
 *
 * О-19b: выстрел, опустошивший обойму, начинает перезарядку ТЕМ ЖЕ ТИКОМ — курок,
 * кулдаун и смена ствола для этого не нужны; под зажатым курком ячейка обоймы
 * идёт «1 → перезарядка» без кадра «пусто» (спека §4.7). startReload сам
 * проверяет запас: конечный ствол без патронов остаётся «пусто». Ветка
 * «ammo === 0 → startReload» до выстрела — страховка (пустой запас она
 * оставляет «пусто»; иначе перезарядка уже идёт и до неё дело не доходит).
 *
 * Выстрел — событие playerShot (ADR-0004 п. 19), одно на выстрел; для ближнего
 * боя это взмах клинка. Записывается до огня: прежде попаданий этого выстрела.
 */
function tryFire(s: SimState, p: PlayerState, a: ArsenalState, w: WeaponState): void {
  const tick = s.tick;
  if (tick < a.readyTick || tick < w.cooldownUntil || w.reloadEndTick >= 0) return;
  if (w.ammo === 0) {
    startReload(a, w, tick);
    return;
  }
  w.cooldownUntil = tick + cooldownTicks(s, p, w.balance);
  if (w.ammo !== null) w.ammo--;
  noteShot(p, tick);
  s.events.emit(tick + 1, { kind: 'playerShot', playerId: p.id, weaponId: w.weaponId });
  if (w.balance.fireMode === 'melee') swingMelee(s, p, w.balance);
  else fireHitscan(s, p, w.weaponId, w.balance);
  makeNoise(s, p.x, p.y, w.balance.noiseRadiusCells);
  // О-19b: обойма опустошена этим выстрелом — перезарядка идёт с этого тика.
  if (w.ammo === 0) startReload(a, w, tick);
}

/**
 * Выстрел дальнего ствола: по снаряду — свой бросок разброса и своя первая цель по лучу.
 * Луч — от глаза оперативника к глазу цели с вертикальной автонаводкой [К] ВЫ-4
 * (ADR-0008 п. 7–8; rays.ts): балкон поражает пол с дистанции, у парапета — нет.
 * Автонаводка — ассист вокруг НАКЛОННОГО луча (ADR-0010 §В): центр конуса —
 * Наклон взгляда p̂ = pitch / PITCH_UNITS_PER_SLOPE того же тика (шаг
 * оперативника шёл раньше оружия — sim.ts), при pitch 0 — прежнее правило
 * бит в бит (ПР-7).
 */
function fireHitscan(s: SimState, p: PlayerState, weaponId: WeaponId, w: WeaponBalance): void {
  // Дальность — [К] rangeCells; «до стены» (null) бывает только у ближнего боя.
  const range = w.rangeCells ?? Math.sqrt(s.map.width * s.map.width + s.map.height * s.map.height);
  // Центр вертикального конуса — Наклон взгляда тика выстрела. Деление на 256
  // (степень двойки) точное; одно на выстрел, на дробину не пересчитывается.
  const centerSlope = p.pitch / PITCH_UNITS_PER_SLOPE;
  for (let pellet = 0; pellet < w.pellets; pellet++) {
    const u = s.rng();
    const theta = (u - 0.5) * 2 * w.spreadDeg * DEG_TO_RAD;
    const dirX = cos(p.angle + theta);
    const dirY = sin(p.angle + theta);
    const crit = weaponId === 'judge' && Math.abs(u - 0.5) * 200 <= COMBAT.judgeCritPct;
    const target = firstTargetAlongRay(s, p.x, p.y, dirX, dirY, range, centerSlope);
    if (target !== null) damageEnemy(s, p, target, crit ? w.damage * COMBAT.critMult : w.damage, hitOf(w));
  }
}

/**
 * Удар ближнего боя: все враги в секторе meleeArcDeg до meleeRangeCells, стена закрывает.
 * Враг на другом полу — не достаётся: интервалы высоты тел не пересекаются
 * (collision.ts, bodiesOverlapZ; ADR-0008 п. 6) — клинок с балкона не бьёт
 * вниз сквозь пол. Враг на ступени — достаётся, как и прежде.
 */
function swingMelee(s: SimState, p: PlayerState, w: WeaponBalance): void {
  const range = w.meleeRangeCells;
  if (range === null) return;
  const half = ((w.meleeArcDeg ?? 0) * DEG_TO_RAD) / 2;
  const floor = floorUnder(s.map, p.x, p.y);
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const vx = e.x - p.x;
    const vy = e.y - p.y;
    if (vx * vx + vy * vy > range * range) continue;
    const diff = atan2(vy, vx) - p.angle;
    const turned = atan2(sin(diff), cos(diff));
    if (Math.abs(turned) > half) continue;
    if (!bodiesOverlapZ(floor, floorUnder(s.map, e.x, e.y))) continue;
    if (!lineClear(s.map, s.doors, p.x, p.y, e.x, e.y)) continue;
    damageEnemy(s, p, e, w.damage, hitOf(w));
  }
}
