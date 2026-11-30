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
 * НУМЕРАЦИЯ. Одна нумерация по всему контракту — 1..6 (ADR-0004 п. 16): то же
 * число несут WEAPONS[].slot (SlotId, data/stats.ts), WeaponSnapshot.slot,
 * PlayerSnapshot.weaponSlot и SelectCmd.slot. Пересчёта «минус один» нет ни
 * на одной границе слоёв, перевода индексов в sim нет.
 *
 * БОЕПРИПАСЫ. Запас — общий пул ТИПА боеприпаса (AMMO), а не ствола: смена
 * ствола не сжигает патроны (спека §4.1). Обойма — у ствола. null-кап
 * («Судья», «Персей») — запас бесконечен: в состоянии не хранится и не тратится.
 *
 * ПЕРЕЗАРЯДКА — автоматическая (О-19; ручной нет — команда не решена
 * game-designer, commands.ts). Старт — выстрелом, опустошившим обойму (weapons.ts
 * tryFire), либо без курка в тик смены, если ставший активным ствол с пустой
 * обоймой (activate, О-19b), либо в тик ящика патронов, давшего запас такому
 * стволу в руках (applyAmmoCrate): «пусто» без хода перезарядки — только при
 * исчерпанном конечном запасе. Ход перезарядки ствола в руках — поле
 * PlayerSnapshot.reloadProgress (arsenalSnapshot).
 *
 * СМЕНА СТВОЛА не мгновенна (О-8): с тика применения смены (SelectCmd,
 * SwitchCmd, ствол с полом в руки) и до readyTick огня нет — weapons.ts и
 * perseus.ts спрашивают readyTick. Ход смены ствола в руках — поле
 * PlayerSnapshot.weaponSwitchProgress (SUMWOLF-66): считается от тика начала
 * смены (switchStartTick) по номеру тика, без накопления; поля нет — ствол
 * поднят и готов. Повторная смена до готовности начинает ход заново.
 *
 * «Персей» вне списка стволов: активен — ArsenalState.active === PERSEUS_ACTIVE,
 * в PlayerSnapshot.weapons не входит (контракт types.ts). Номер его слота —
 * PERSEUS_SLOT: им определяется клавиша выбора и weaponSlot, и больше ничего.
 */
import {
  AMMO,
  CLASS_LOADOUT,
  COMBAT,
  WEAPON_PICKUP,
  WEAPONS,
  type AmmoId,
  type ClassLoadout,
  type WeaponBalance,
  type WeaponId,
} from './data/stats';
import type { ArsenalSlot, PlayerSnapshot, WeaponSnapshot } from './types';
import { createPerseus, type PerseusState } from './perseus';

/** Слотов в Арсенале [game] (GLOSSARY): номера 1..WEAPON_SLOTS. */
export const WEAPON_SLOTS = 6;

/** Активен «Персей» — вне списка стволов Арсенала, индекса в weapons не имеет. */
export const PERSEUS_ACTIVE = -1;

/** Id «Персея» в PlayerSnapshot.weaponId: он активен, когда active === PERSEUS_ACTIVE. */
export const PERSEUS_WEAPON_ID = 'perseus';

/**
 * Слот «Персея» — категория 6 «Тяжёлое/экспериментальное оружие» (GLOSSARY
 * «Арсенал»; канон: «Персей» — экспериментальное). «Персей» — не ствол
 * Арсенала и места в списке стволов не занимает: номер задаёт клавишу выбора
 * (SelectCmd { slot: 6 }) и значение weaponSlot, и больше ничего (ADR-0004
 * п. 17). Оператор чужие стволы не подбирает (GLOSSARY «Персей»), поэтому
 * слот 6 у него всегда означает «Персей».
 */
export const PERSEUS_SLOT: ArsenalSlot = 6;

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
  /**
   * Тик, с которого активный ствол готов к огню: смена ствола не мгновенна
   * (О-8). Равен switchStartTick + длительность смены (switchTicks) — до
   * готовности считается ход weaponSwitchProgress.
   */
  readyTick: number;
  /**
   * Тик применения последней смены ствола — начало её хода (SUMWOLF-66;
   * ADR-0004 п. 21). Ставят activate() и обмен в активном слоте (pickWeapon,
   * ветка replacedActive): повторная смена до готовности начинает ход заново.
   * -1 — смены не было: ствол в руках с начала Рейда уже поднят.
   */
  switchStartTick: number;
}

/**
 * Число — номер слота Арсенала 1..6 (контракт SelectCmd.slot): целое в
 * пределах WEAPON_SLOTS. Границы проверяются здесь и только здесь: 0, 7
 * и дробное sim отбрасывает без исключения (commands.ts).
 */
function isArsenalSlot(slot: number): slot is ArsenalSlot {
  return Number.isInteger(slot) && slot >= 1 && slot <= WEAPON_SLOTS;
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
    if (weapons.some((w) => WEAPONS[w.weaponId].slot === balance.slot)) {
      throw new Error(`Экипировка класса «${classId}»: два ствола в слоте ${balance.slot} («${weaponId}»)`);
    }
    weapons.push(newWeapon(weaponId));
  }
  weapons.sort((x, y) => WEAPONS[x.weaponId].slot - WEAPONS[y.weaponId].slot);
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
    switchStartTick: -1,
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

/**
 * Сделать активным ствол `target` (индекс в weapons либо PERSEUS_ACTIVE). false —
 * ничего не менялось.
 *
 * О-19b: перезарядка брошенного ствола снимается, а вернувшийся ствол с пустой
 * обоймой заряжается без курка — тем же тиком, что смена (спека §4.7, §10.5
 * п. 2, предпочтительное размещение): перезарядка идёт параллельно задержке
 * смены, готовность к огню — max(readyTick, reloadEndTick), HUD с тика смены
 * показывает «перезарядку», а не «пусто». Через startReload: запаса нет —
 * остаётся честное «пусто» (присвоение reloadEndTick напрямую начало бы
 * «перезарядку из ничего»). «Персей» — свой порядок (perseus.ts stepPerseus).
 */
function activate(a: ArsenalState, target: number, tick: number): boolean {
  if (target === a.active) return false;
  const current = a.active === PERSEUS_ACTIVE ? undefined : a.weapons[a.active];
  const next = target === PERSEUS_ACTIVE ? undefined : a.weapons[target];
  if (target !== PERSEUS_ACTIVE && next === undefined) return false;
  // Перезарядка брошенного ствола снимается: вернёшься — начнётся без курка.
  if (current !== undefined) current.reloadEndTick = -1;
  else if (a.perseus !== null) a.perseus.reloadEndTick = -1;
  const from = activeWeaponId(a);
  a.active = target;
  a.switchStartTick = tick;
  a.readyTick = tick + switchTicks(from, next?.weaponId ?? PERSEUS_WEAPON_ID);
  if (next !== undefined && next.ammo === 0 && next.reloadEndTick < 0) startReload(a, next, tick);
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
 * SelectCmd: прямой выбор слота Арсенала 1..6. Слот вне 1..6 и пустой слот
 * ничего не меняют (commands.ts); у Оператора слот PERSEUS_SLOT выбирает
 * «Персей» (ADR-0004 п. 17).
 */
export function selectSlot(a: ArsenalState, slot: number, tick: number): boolean {
  if (!isArsenalSlot(slot)) return false;
  if (a.perseus !== null && slot === PERSEUS_SLOT) return activate(a, PERSEUS_ACTIVE, tick);
  const at = a.weapons.findIndex((w) => WEAPONS[w.weaponId].slot === slot);
  return at >= 0 && activate(a, at, tick);
}

/** Заряжена ли обойма ствола; у ближнего боя боеприпаса нет — он всегда готов. */
function magazineFull(w: WeaponState): boolean {
  return w.ammo === null || (w.balance.magazine !== null && w.ammo >= w.balance.magazine);
}

/**
 * Начать перезарядку ствола. false — перезарядка не начата: ближний бой, обойма
 * не пуста или конечный запас исчерпан.
 *
 * Идемпотентность: вызов на стволе, который УЖЕ перезаряжается
 * (reloadEndTick >= 0) — no-op, false. Ход не перезапускается и не растягивается
 * (перезапись reloadEndTick перенесла бы готовность вперёд) — защита контракта
 * О-19b: перезарядка стартует ближайшим тиком и идёт ровно reloadTicks, ящик
 * патронов, смена ствола и прочие поводы её не сдвигают. Вызывающим не нужно
 * проверять reloadEndTick на месте вызова.
 */
export function startReload(a: ArsenalState, w: WeaponState, tick: number): boolean {
  if (w.reloadEndTick >= 0) return false;
  const { ammo: type, magazine, reloadTicks } = w.balance;
  if (type === null || magazine === null || reloadTicks === null || w.ammo === null) return false;
  if (magazineFull(w)) return false;
  if (reserveOf(a, type) === 0) return false;
  w.reloadEndTick = tick + reloadTicks;
  return true;
}

/**
 * Перезарядка завершилась к тику `byTick`: обойма наполняется из запаса.
 * `byTick` — граница, на которой обойма обязана быть уже полной; weapons.ts
 * зовёт с номером следующего тика, после попытки огня текущего.
 */
export function finishReload(a: ArsenalState, w: WeaponState, byTick: number): boolean {
  if (w.reloadEndTick < 0 || byTick < w.reloadEndTick) return false;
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
 *
 * О-19b: ящик, давший запас стволу в руках с пустой обоймой (до ящика запас
 * был 0 — «пусто» было честным), тем же тиком начинает ему перезарядку — без
 * курка, как смена к пустому стволу (activate; спека §4.7 п. 2: активный ствол
 * с пустой обоймой без перезарядки заряжается ближайшим тиком). Иначе «пусто»
 * без хода держалось бы до первого курка. Только через startReload: начатую
 * перезарядку ящик не перезапускает (startReload идемпотентен — ствол с
 * reloadEndTick >= 0 для него no-op; явное условие на месте вызова — та же
 * страховка), стволы с не-пустой обоймой не трогает. «Персей» в руках — свой
 * порядок (perseus.ts stepPerseus);
 * его ящик и не касается (запас бесконечен).
 */
export function applyAmmoCrate(a: ArsenalState, tick: number): boolean {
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
  if (!applied || a.active === PERSEUS_ACTIVE) return applied;
  const active = a.weapons[a.active];
  if (active !== undefined && active.ammo === 0 && active.reloadEndTick < 0) startReload(a, active, tick);
  return applied;
}

/**
 * Исход подбора ствола с пола (pickWeapon).
 */
export type WeaponPick =
  /** Взяли в свободный слот: предмет уходит с пола. */
  | { readonly kind: 'taken' }
  /**
   * Обмен в занятом слоте (WEAPON_PICKUP.swapOnOccupiedSlot, Э-10c): вошедший
   * ствол занял слот, прежний вытеснен — `dropped` с патронами своей обоймы
   * (ammo). Что с ним делает пол — решает player.ts (dropSwappedWeapon).
   */
  | { readonly kind: 'swapped'; readonly dropped: WeaponState };

/**
 * Подобрать ствол с пола (ItemSpawn.itemId — ключ WEAPONS): встаёт в свой слот,
 * запас — общий пул типа. null — предмет остаётся на полу:
 *  - Оператор не подбирает чужие стволы (GLOSSARY «Персей»; О-10);
 *  - ствол уже в Арсенале (в слоте может стоять только он);
 *  - слот занят другим стволом, а обмена нет (WEAPON_PICKUP.swapOnOccupiedSlot
 *    = false) — тогда тихо терять имеющийся ствол нельзя.
 *
 * ОБМЕН (Э-10c): в занятом слоте вошедший встаёт НА МЕСТО прежнего — слот тот
 * же, порядок стволов по слотам не меняется, индексы прочих и активного не
 * сдвигаются. Прежний возвращается вызвавшему коду (ammo — что осталось).
 *
 * ПАТРОНЫ. `magazine` — обойма предмета на полу (EntityState.itemAmmo): null —
 * полная, подарок находки сверх запаса типа (WEAPON_PICKUP.freeMagazine, Э-10;
 * один раз за ствол за Рейд); число — столько и входит (возвратившийся с пола
 * ствол). Патроны не рождаются и не теряются.
 *
 * В РУКАХ. Вошедший ствол сразу активен — с той же задержкой, что ручная
 * смена (WEAPON_PICKUP.autoSwitch, Э-10b; О-8). Если слот был активного
 * ствола, в руках неизбежно вошедший: прежний Арсенал покинул.
 */
export function pickWeapon(a: ArsenalState, weaponId: string, magazine: number | null, tick: number): WeaponPick | null {
  if (a.perseus !== null || WEAPONS_BY_ID[weaponId] === undefined) return null;
  const id = weaponId as WeaponId;
  const slot = WEAPONS[id].slot;
  const at = a.weapons.findIndex((w) => WEAPONS[w.weaponId].slot === slot);
  if (at >= 0 && a.weapons[at]?.weaponId === id) return null;
  if (at >= 0 && !WEAPON_PICKUP.swapOnOccupiedSlot) return null;
  const previousId = activeWeaponId(a);
  // Слот активного ствола: после обмена a.active указывает на вошедший, и
  // activate не отличит его от «уже активного» — задержку выставляет ветка ниже.
  const replacedActive = at >= 0 && a.active === at;
  const weapon = newWeapon(id);
  weapon.ammo = magazine ?? weapon.ammo;
  let index: number;
  let dropped: WeaponState | null = null;
  if (at >= 0) {
    dropped = a.weapons.splice(at, 1, weapon)[0] ?? null;
    index = at;
  } else {
    index = a.weapons.findIndex((w) => WEAPONS[w.weaponId].slot > slot);
    if (index < 0) {
      index = a.weapons.length;
      a.weapons.push(weapon);
    } else {
      a.weapons.splice(index, 0, weapon);
      // Индекс активного ствола сдвинулся вправо — активен тот же ствол.
      if (a.active >= index && a.active !== PERSEUS_ACTIVE) a.active++;
    }
  }
  if (replacedActive) {
    // В руках прежний слот, ствол в нём — новый: смена та же, что ручная
    // (задержка и ход weaponSwitchProgress), только прежний ушёл на пол.
    a.switchStartTick = tick;
    a.readyTick = tick + switchTicks(previousId, id);
    // …и правило О-19b то же, что в activate: вошедший с пустой обоймой
    // (вернувшийся с пола ствол, выброшенный в ходе перезарядки) заряжается
    // с тика смены — иначе «пусто» держалось бы до первого курка.
    if (weapon.ammo === 0) startReload(a, weapon, tick);
  } else if (WEAPON_PICKUP.autoSwitch) {
    activate(a, index, tick);
  }
  return dropped === null ? { kind: 'taken' } : { kind: 'swapped', dropped };
}

/** Поля снапшота оперативника, которые описывает Арсенал. */
export type ArsenalSnapshot = Pick<
  PlayerSnapshot,
  'weaponId' | 'weaponSlot' | 'ammo' | 'ammoReserve' | 'reloadProgress' | 'weaponSwitchProgress' | 'weapons'
>;

/**
 * Ход перезарядки ствола 0..1 (PlayerSnapshot.reloadProgress; ADR-0004 п. 20).
 * undefined — ствол не перезаряжается. Растёт от 0 и единицы не достигает:
 * к тику reloadEndTick перезарядка уже снята и обойма полная (finishReload),
 * поэтому в снапшотах видны доли 1/N … (N−1)/N. Перезарядка нулевой длительности
 * завершается тем же шагом и в снапшоте не видна; проверка total > 0 ещё
 * и страхует от деления на ноль.
 */
function reloadProgressOf(w: WeaponState, tick: number): number | undefined {
  const total = w.balance.reloadTicks;
  if (w.reloadEndTick < 0 || total === null || total <= 0) return undefined;
  return 1 - (w.reloadEndTick - tick) / total;
}

/**
 * Ход смены ствола в руках 0..1 (PlayerSnapshot.weaponSwitchProgress; SUMWOLF-66;
 * ADR-0004 п. 21). undefined — ствол поднят и готов: смены не было либо время
 * смены вышло; с тика readyTick огонь уже возможен, и единицы в снапшоте не
 * бывает — видны 0 … (N−1)/N. Смена нулевой длительности заканчивается тем же
 * тиком и в снапшоте не видна; проверка total > 0 страхует от деления на ноль.
 *
 * Длительность — readyTick − switchStartTick: та, что применена сменой
 * (COMBAT.weaponSwitchTicks либо weaponSwitchPistolTicks). Считается от
 * номера тика, без накопления; повторная смена ставит switchStartTick заново —
 * ход начинается с нуля. Один на ствол Арсенала и «Персея»: смена — состояние
 * Арсенала, а не ствола.
 */
function switchProgressOf(a: ArsenalState, tick: number): number | undefined {
  if (a.switchStartTick < 0 || tick >= a.readyTick) return undefined;
  const total = a.readyTick - a.switchStartTick;
  if (total <= 0) return undefined;
  return 1 - (a.readyTick - tick) / total;
}

/**
 * Арсенал в снапшоте (контракт types.ts): активный ствол и весь список. Активен
 * элемент списка с тем же weaponId; «Персея» в списке нет. У ближнего боя пары
 * патронов нет: в списке поля опущены, в полях оперативника — обойма 0 и
 * бесконечный запас (null): клинок не расходуется.
 *
 * Слоты — 1..6, как в данных (WEAPONS[].slot), без пересчёта; «Персей» —
 * PERSEUS_SLOT. Перезаряжается только ствол в руках (смена ствола снимает
 * перезарядку), поэтому ход перезарядки читается у активного ствола; перезарядка
 * «Персея» — блок Оператора (perseus.ts, perseusSnapshotFields). Ход смены
 * (weaponSwitchProgress) — у Арсенала, в обеих ветках: и на «Персея», и обратно.
 */
export function arsenalSnapshot(a: ArsenalState, tick: number): ArsenalSnapshot {
  const weapons: WeaponSnapshot[] = a.weapons.map((w) => {
    const snap: { -readonly [K in keyof WeaponSnapshot]: WeaponSnapshot[K] } = {
      weaponId: w.weaponId,
      slot: w.balance.slot,
    };
    const type = w.balance.ammo;
    if (w.ammo !== null && type !== null) {
      snap.ammo = w.ammo;
      snap.ammoReserve = reserveOf(a, type);
    }
    return snap;
  });
  const switchProgress = switchProgressOf(a, tick);
  const perseus = a.perseus;
  if (a.active === PERSEUS_ACTIVE && perseus !== null) {
    const snap: { -readonly [K in keyof ArsenalSnapshot]: ArsenalSnapshot[K] } = {
      weaponId: PERSEUS_WEAPON_ID,
      weaponSlot: PERSEUS_SLOT,
      ammo: perseus.magazine[perseus.scheme],
      ammoReserve: null,
      weapons,
    };
    if (switchProgress !== undefined) snap.weaponSwitchProgress = switchProgress;
    return snap;
  }
  const w = a.weapons[a.active];
  // Арсенал не бывает пуст, а active вне списка — только «Персей» (ветка выше):
  // createArsenal роняет старт Рейда с пустым Арсеналом, стволы из него не
  // выбрасываются, PERSEUS_ACTIVE ставится только при perseus !== null (поле
  // readonly). Заглушки «weaponSlot 0» нет: слота с таким номером нет
  // (ArsenalSlot, types.ts), кадр без ствола в руках — не состояние игры.
  if (w === undefined) throw new Error('Арсенал: активный ствол отсутствует');
  const type = w.balance.ammo;
  // Черновик с теми же полями, но записываемыми: sim заполняет их по частям.
  const snap: { -readonly [K in keyof ArsenalSnapshot]: ArsenalSnapshot[K] } = {
    weaponId: w.weaponId,
    weaponSlot: w.balance.slot,
    ammo: w.ammo ?? 0,
    ammoReserve: type === null ? null : reserveOf(a, type),
    weapons,
  };
  const progress = reloadProgressOf(w, tick);
  if (progress !== undefined) snap.reloadProgress = progress;
  if (switchProgress !== undefined) snap.weaponSwitchProgress = switchProgress;
  return snap;
}
