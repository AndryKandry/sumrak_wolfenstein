/**
 * Арсенал оперативника (SUMWOLF-5): что он несёт и правила обращения — слоты,
 * боеприпасы, смена ствола, перезарядка, подбор ствола с пола и ящик патронов.
 *
 * Огонь (курок, лучи, ближний бой) — weapons.ts; «Персей» Оператора — perseus.ts.
 * Числа — [К] из data/stats.ts: WEAPONS (стволы), AMMO (капы и ящик), COMBAT
 * (смена ствола), CLASS_LOADOUT (стартовая экипировка класса).
 *
 * СЛОТЫ [game] (GLOSSARY «Арсенал»): 1 клинок, 2 пистолет, 3 пистолет-пулемёт,
 * 4 дробовик, 5 винтовка, 6 тяжёлое. В слоте стоит не больше одного ствола:
 * категорию делят разные стволы («Персиваль» и «Птица Рух»), а ячейка HUD
 * показывает один глиф на слот (DESIGN §4.9.5).
 *
 * НУМЕРАЦИЯ. data/stats.ts хранит номер слота 1..6 (SlotId); контракт снапшота
 * и SelectCmd — индекс с нуля 0..5 (types.ts, commands.ts). Перевод — только
 * здесь (slotIndexOf): единая нумерация — вопрос SUMWOLF-41 (architect),
 * решится — правится одна функция.
 *
 * БОЕПРИПАСЫ. Запас — общий пул ТИПА боеприпаса (AMMO), а не ствола: смена
 * ствола не сжигает патроны (спека §4.1). Обойма — у ствола. null-кап
 * («Судья», «Персей») — запас бесконечен: в состоянии не хранится и не тратится.
 *
 * ПЕРЕЗАРЯДКА — автоматическая: пустая обойма и попытка огня (weapons.ts).
 * Ручной перезарядки нет: команда не решена game-designer (commands.ts).
 *
 * «Персей» вне слотов: активен — ArsenalState.active === PERSEUS_ACTIVE, в
 * список PlayerSnapshot.weapons не входит (контракт types.ts).
 */
import { AMMO, CLASS_LOADOUT, COMBAT, WEAPONS, type AmmoId, type ClassLoadout, type WeaponBalance, type WeaponId } from './data/stats';
import type { PlayerSnapshot, WeaponSnapshot } from './types';
import { createPerseus, type PerseusState } from './perseus';

/** Слотов в Арсенале [game] (GLOSSARY): индексы 0..WEAPON_SLOTS-1. */
export const WEAPON_SLOTS = 6;

/** Активен «Персей» — вне слотов Арсенала, индекса не имеет. */
export const PERSEUS_ACTIVE = -1;

/** Id «Персея» в PlayerSnapshot.weaponId: он активен, когда active === PERSEUS_ACTIVE. */
export const PERSEUS_WEAPON_ID = 'perseus';

/**
 * Индекс слота, под которым «Персей» виден в PlayerSnapshot.weaponSlot и
 * SelectCmd: категория 6 «Тяжёлое/экспериментальное оружие» (GLOSSARY
 * «Арсенал»; канон: «Персей» — экспериментальное). Оператор чужие стволы не
 * подбирает (GLOSSARY «Персей»), поэтому слот у него всегда свободен.
 *
 * ПРОМЕЖУТОЧНОЕ правило (SUMWOLF-5): как обозначить активный «Персей» в
 * снапшоте, контракт не говорит — закрепить за architect.
 */
export const PERSEUS_SLOT_INDEX = WEAPON_SLOTS - 1;

/** Словарь стволов для поиска по строковому id (itemId предмета приходит строкой). */
const WEAPONS_BY_ID: Readonly<Record<string, WeaponBalance | undefined>> = WEAPONS;

/** Типы боеприпасов — порядок словаря AMMO, стабильный от запуска к запуску. */
const AMMO_IDS: readonly AmmoId[] = Object.keys(AMMO) as AmmoId[];

/** Стартовая экипировка Рейда без класса (classId ''): кинжал и «Судья» — как у большинства классов (спека §5.2). */
const NO_CLASS_LOADOUT: ClassLoadout = { weapons: ['knife', 'judge'], perseus: false, reserve: {} };

/** Словарь экипировки по строковому id класса; неизвестный класс отбракован в createPlayer. */
const LOADOUT_BY_ID: Readonly<Record<string, ClassLoadout | undefined>> = CLASS_LOADOUT;

/** Ствол в Арсенале оперативника — внутреннее состояние. Мутирует только sim. */
export interface WeaponState {
  readonly weaponId: WeaponId;
  /** Баланс ствола (data/stats.ts). */
  readonly balance: WeaponBalance;
  /** Патроны в обойме; null — ближний бой без боеприпаса. */
  ammo: number | null;
  /** Тик, с которого ствол снова готов к выстрелу (WEAPONS.cooldownTicks). */
  cooldownUntil: number;
  /** Тик окончания перезарядки; -1 — перезарядки нет. */
  reloadEndTick: number;
}

/** Запас по типам боеприпаса, патронов. У бесконечных типов («Судья», «Персей») не читается. */
export interface Reserve {
  pistol: number;
  light: number;
  shells: number;
  rifle: number;
  heavy: number;
  plasma: number;
}

/** Арсенал оперативника — внутреннее состояние. Мутирует только sim. */
export interface ArsenalState {
  /** Стволы по возрастанию слота. */
  readonly weapons: WeaponState[];
  /** Активный ствол: индекс в weapons либо PERSEUS_ACTIVE («Персей»). */
  active: number;
  readonly reserve: Reserve;
  /** «Персей» — только у Оператора; null — его нет. */
  readonly perseus: PerseusState | null;
  /** Курок зажат (TriggerCmd, уровень). */
  triggerHeld: boolean;
  /** Тик последнего перехода курка «отпущен → зажат»; -1 — курка не было. */
  triggerPressTick: number;
  /** Тик, с которого активный ствол готов к огню: смена ствола не мгновенна (О-8). */
  readyTick: number;
}

/** Индекс слота Арсенала (0..5) по стволу: слот [К] минус один. Единственное место перевода. */
export function slotIndexOf(weaponId: WeaponId): number {
  return WEAPONS[weaponId].slot - 1;
}

/**
 * Автоматический ствол (огонь держится — TriggerCmd) или полуавтомат и ближний
 * бой (один выстрел на нажатие — commands.ts).
 *
 * В WEAPONS флага нет — запрос game-designer (SUMWOLF-5): поле automatic. Пока
 * выводится из категории слота (GLOSSARY «Арсенал»): пистолет («Судья», слот 2)
 * — одиночный (спека §4.2, «режим: одиночный»); пистолет-пулемёт,
 * автоматический дробовик, штурмовые винтовки и тяжёлая штурмовая (слоты 3–6)
 * — автоматические.
 */
export function isAutomatic(weaponId: WeaponId): boolean {
  return WEAPONS[weaponId].fireMode !== 'melee' && WEAPONS[weaponId].slot >= 3;
}

/** Запас ствола с боеприпасом: число патронов либо null — бесконечный (AMMO.maxReserve). */
export function reserveOf(a: ArsenalState, ammo: AmmoId): number | null {
  return AMMO[ammo].maxReserve === null ? null : a.reserve[ammo];
}

function newWeapon(weaponId: WeaponId): WeaponState {
  const balance = WEAPONS[weaponId];
  return { weaponId, balance, ammo: balance.magazine, cooldownUntil: 0, reloadEndTick: -1 };
}

/**
 * Собрать Арсенал по экипировке класса (CLASS_LOADOUT): стволы по слотам с
 * полными обоймами («обойма снаряжается по стволу»), стартовый запас по типам,
 * «Персей» — только у Оператора. Активен «Судья» (стартовый пистолет), у
 * Оператора — «Персей».
 *
 * Ошибка данных роняет старт Рейда: неизвестный ствол или тип боеприпаса в
 * экипировке не подменяется.
 */
export function createArsenal(classId: string): ArsenalState {
  const loadout = classId === '' ? NO_CLASS_LOADOUT : (LOADOUT_BY_ID[classId] ?? NO_CLASS_LOADOUT);
  const reserve = {} as Reserve;
  for (const id of AMMO_IDS) reserve[id] = 0;
  for (const [ammo, count] of Object.entries(loadout.reserve)) {
    const id = ammo as AmmoId;
    if (!AMMO_IDS.includes(id)) throw new Error(`Экипировка класса «${classId}»: неизвестный тип боеприпаса «${ammo}»`);
    const cap = AMMO[id].maxReserve;
    reserve[id] = cap === null ? 0 : Math.min(cap, count);
  }
  const weapons: WeaponState[] = [];
  for (const weaponId of loadout.weapons) {
    const balance = WEAPONS_BY_ID[weaponId];
    if (balance === undefined) throw new Error(`Экипировка класса «${classId}»: неизвестный ствол «${weaponId}»`);
    if (weapons.some((w) => slotIndexOf(w.weaponId) === balance.slot - 1)) {
      throw new Error(`Экипировка класса «${classId}»: два ствола в слоте ${balance.slot} («${weaponId}»)`);
    }
    weapons.push(newWeapon(weaponId));
  }
  weapons.sort((x, y) => slotIndexOf(x.weaponId) - slotIndexOf(y.weaponId));
  const first = weapons[0];
  if (first === undefined) throw new Error(`Экипировка класса «${classId}»: Арсенал пуст`);
  const perseus = loadout.perseus ? createPerseus() : null;
  const judgeAt = weapons.findIndex((w) => w.weaponId === 'judge');
  return {
    weapons,
    active: perseus !== null ? PERSEUS_ACTIVE : (judgeAt >= 0 ? judgeAt : 0),
    reserve,
    perseus,
    triggerHeld: false,
    triggerPressTick: -1,
    readyTick: 0,
  };
}

/** Id активного ствола — тот же ключ, что PlayerSnapshot.weaponId. */
export function activeWeaponId(a: ArsenalState): string {
  if (a.active === PERSEUS_ACTIVE) return PERSEUS_WEAPON_ID;
  return a.weapons[a.active]?.weaponId ?? '';
}

/** Смена ствола не мгновенна (О-8): к «Судье» и обратно — свободно (канон: «Пистолет: свап свободным»). */
function switchTicks(from: string, to: string): number {
  return from === 'judge' || to === 'judge' ? COMBAT.weaponSwitchPistolTicks : COMBAT.weaponSwitchTicks;
}

/** Сделать активным ствол `target` (индекс в weapons либо PERSEUS_ACTIVE). false — ничего не менялось. */
function activate(a: ArsenalState, target: number, tick: number): boolean {
  if (target === a.active) return false;
  const current = a.active === PERSEUS_ACTIVE ? undefined : a.weapons[a.active];
  const next = target === PERSEUS_ACTIVE ? undefined : a.weapons[target];
  if (target !== PERSEUS_ACTIVE && next === undefined) return false;
  // Перезарядка брошенного ствола снимается: вернёшься — начнётся заново.
  if (current !== undefined) current.reloadEndTick = -1;
  else if (a.perseus !== null) a.perseus.reloadEndTick = -1;
  const from = activeWeaponId(a);
  a.active = target;
  a.readyTick = tick + switchTicks(from, next?.weaponId ?? PERSEUS_WEAPON_ID);
  return true;
}

/** SwitchCmd: следующий по кругу из имеющихся — слоты Арсенала по порядку, у Оператора затем «Персей». */
export function cycleWeapon(a: ArsenalState, tick: number): boolean {
  const order: number[] = a.weapons.map((_w, index) => index);
  if (a.perseus !== null) order.push(PERSEUS_ACTIVE);
  if (order.length < 2) return false;
  const at = order.indexOf(a.active);
  return activate(a, order[(at + 1) % order.length] ?? a.active, tick);
}

/**
 * SelectCmd: прямой выбор слота Арсенала. Индекс вне 0..5 и пустой слот ничего
 * не меняют (commands.ts); у Оператора индекс PERSEUS_SLOT_INDEX выбирает «Персей».
 */
export function selectSlot(a: ArsenalState, slot: number, tick: number): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot >= WEAPON_SLOTS) return false;
  if (a.perseus !== null && slot === PERSEUS_SLOT_INDEX) return activate(a, PERSEUS_ACTIVE, tick);
  const at = a.weapons.findIndex((w) => slotIndexOf(w.weaponId) === slot);
  return at >= 0 && activate(a, at, tick);
}

/** Заряжена ли обойма ствола; у ближнего боя боеприпаса нет — он всегда готов. */
function magazineFull(w: WeaponState): boolean {
  return w.ammo === null || (w.balance.magazine !== null && w.ammo >= w.balance.magazine);
}

/**
 * Начать перезарядку ствола. false — перезаряжать нечего: ближний бой, обойма
 * не пуста или конечный запас исчерпан.
 */
export function startReload(a: ArsenalState, w: WeaponState, tick: number): boolean {
  const { ammo: type, magazine, reloadTicks } = w.balance;
  if (type === null || magazine === null || reloadTicks === null || w.ammo === null) return false;
  if (magazineFull(w)) return false;
  if (reserveOf(a, type) === 0) return false;
  w.reloadEndTick = tick + reloadTicks;
  return true;
}

/** Перезарядка завершилась к тику `tick`: обойма наполняется из запаса. */
export function finishReload(a: ArsenalState, w: WeaponState, tick: number): boolean {
  if (w.reloadEndTick < 0 || tick < w.reloadEndTick) return false;
  w.reloadEndTick = -1;
  const { ammo: type, magazine } = w.balance;
  if (type === null || magazine === null || w.ammo === null) return true;
  const have = a.reserve[type];
  const take = AMMO[type].maxReserve === null ? magazine - w.ammo : Math.min(magazine - w.ammo, have);
  w.ammo += take;
  if (AMMO[type].maxReserve !== null) a.reserve[type] = have - take;
  return true;
}

/**
 * Ящик патронов (PICKUPS.ammoCrate): пополняет каждый ИМЕЮЩИЙСЯ конечный тип
 * на AMMO.crate в пределах капа. false — пополнять нечего: конечных типов нет
 * или все на капе — ящик остаётся на полу, как аптечка на полном HP.
 */
export function applyAmmoCrate(a: ArsenalState): boolean {
  let applied = false;
  const seen = new Set<AmmoId>();
  for (const w of a.weapons) {
    const type = w.balance.ammo;
    if (type === null || seen.has(type)) continue;
    seen.add(type);
    const { maxReserve: cap, crate } = AMMO[type];
    if (cap === null || crate === null) continue;
    if (a.reserve[type] >= cap) continue;
    a.reserve[type] = Math.min(cap, a.reserve[type] + crate);
    applied = true;
  }
  return applied;
}

/**
 * Подобрать ствол с пола (ItemSpawn.itemId — ключ WEAPONS): встаёт в свой слот
 * с полной обоймой, запас — общий пул типа. false — предмет остаётся на полу:
 *  - Оператор не подбирает чужие стволы (GLOSSARY «Персей»; О-10);
 *  - ствол уже в Арсенале;
 *  - слот занят другим стволом: обмен не решён (вопрос game-designer, О-18), а
 *    тихо терять имеющийся ствол нельзя.
 */
export function pickWeapon(a: ArsenalState, weaponId: string): boolean {
  if (a.perseus !== null || WEAPONS_BY_ID[weaponId] === undefined) return false;
  const id = weaponId as WeaponId;
  const slot = slotIndexOf(id);
  if (a.weapons.some((w) => w.weaponId === id || slotIndexOf(w.weaponId) === slot)) return false;
  const weapon = newWeapon(id);
  const at = a.weapons.findIndex((w) => slotIndexOf(w.weaponId) > slot);
  if (at < 0) a.weapons.push(weapon);
  else {
    a.weapons.splice(at, 0, weapon);
    // Индекс активного ствола сдвинулся вправо — активен тот же ствол.
    if (a.active >= at && a.active !== PERSEUS_ACTIVE) a.active++;
  }
  return true;
}

/** Поля снапшота оперативника, которые описывает Арсенал. */
export type ArsenalSnapshot = Pick<PlayerSnapshot, 'weaponId' | 'weaponSlot' | 'ammo' | 'ammoReserve' | 'weapons'>;

/**
 * Арсенал в снапшоте (контракт types.ts): активный ствол и весь список. Активен
 * элемент списка с тем же weaponId; «Персея» в списке нет. У ближнего боя пары
 * патронов нет: в списке поля опущены, в полях оперативника — обойма 0 и
 * бесконечный запас (null): клинок не расходуется.
 */
export function arsenalSnapshot(a: ArsenalState): ArsenalSnapshot {
  const weapons: WeaponSnapshot[] = a.weapons.map((w) => {
    const snap: { -readonly [K in keyof WeaponSnapshot]: WeaponSnapshot[K] } = {
      weaponId: w.weaponId,
      slot: slotIndexOf(w.weaponId),
    };
    const type = w.balance.ammo;
    if (w.ammo !== null && type !== null) {
      snap.ammo = w.ammo;
      snap.ammoReserve = reserveOf(a, type);
    }
    return snap;
  });
  const perseus = a.perseus;
  if (a.active === PERSEUS_ACTIVE && perseus !== null) {
    return {
      weaponId: PERSEUS_WEAPON_ID,
      weaponSlot: PERSEUS_SLOT_INDEX,
      ammo: perseus.magazine[perseus.scheme],
      ammoReserve: null,
      weapons,
    };
  }
  const w = a.weapons[a.active];
  if (w === undefined) return { weaponId: '', weaponSlot: 0, ammo: 0, ammoReserve: null, weapons };
  const type = w.balance.ammo;
  return {
    weaponId: w.weaponId,
    weaponSlot: slotIndexOf(w.weaponId),
    ammo: w.ammo ?? 0,
    ammoReserve: type === null ? null : reserveOf(a, type),
    weapons,
  };
}
