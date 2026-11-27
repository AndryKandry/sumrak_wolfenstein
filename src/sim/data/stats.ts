/**
 * Баланс вертикального среза — калибровки [К] (SUMWOLF-5/6/10/11).
 * Владелец — game-designer. Спека с обоснованиями и критериями приёмки —
 * docs/balance-slice-v1.md; здесь — те же числа машинно, по разделам спеки.
 *
 * ПРАВИЛА ФАЙЛА
 *  - Только данные: константы, типы и выражения над константами. Никакой
 *    логики, состояния, rng, импортов sim/рендера/DOM — как в остальных
 *    файлах src/sim/data.
 *  - Каждое число помечено [К] в спеке: там обоснование, канонная опора и
 *    измеримый критерий приёмки. Идентификатор критерия стоит в комментарии
 *    (Т-1, О-3, В-2…). Менять число без записи в журнале [К] спеки запрещено.
 *  - Время — целые тики sim (60 Гц): детерминизм и lockstep (ADR-0002). В
 *    комментарии у тиков — секунды. Скорости — клетки в секунду.
 *  - Доли — целые проценты, урон — целые числа: формулы урона целочисленные
 *    (спека §3.3), без float-накопления в состоянии sim.
 *  - Идентификаторы — ключи, на которые ссылается content (словари классов,
 *    оружия, врагов, предметов): смена ключа — ломающая правка для content.
 *    Ключи классов и Схем совпадают с canonical-ключами глифов DESIGN.md §4.11
 *    (icon:class:*, icon:scheme:*), ключи врагов — EntityKind (types.ts).
 *  - Канон — Книга игрока «Сумрак 2096» через MCP `sumrak`; ссылки — в спеке.
 *    Помечено [game] то, чего в каноне нет или что масштабировано.
 *
 * Кратко о масштабах (спека §1):
 *  - 1 клетка = 2 м: пропорции спрайта (человек 0,75 клетки ≈ 1,75 м, DESIGN
 *    §11.5); канонные дальности ложатся нацело (5 м = 2,5 кл, 30 м = 15 кл).
 *  - Урон [game] = канонное среднее × 1,5; ближний бой — ещё ×2 (премия за
 *    риск сближения). 1 Действие канона = 24 тика; автоматические стволы
 *    [game] быстрее примерно вдвое (DOOM-темп).
 *  - Таймер: канонные 2–4 часа сжаты в 12 минут (×15).
 */

// ─────────────────────────────────────────────────────────────────────────────
// §1. Единицы и масштабы
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Тиков sim в секунду. Обязан совпадать с TICK_HZ в tick.ts (лист-модуль, A-7):
 * файл баланса ничего не импортирует, сверку ведёт balance-smoke (Т-0).
 */
export const TICKS_PER_SEC = 60;

/** Масштабы [game] — справочные: sim их не читает, они объясняют вывод чисел. */
export const SCALE = {
  /** Метров в клетке карты. */
  cellMeters: 2,
  /** Множитель канонного среднего урона → урон [game]. */
  damagePerCanon: 1.5,
  /** Тиков в одном «Действии» канона. */
  canonActionTicks: 24,
  /** Сжатие времени: 180 канонных минут (середина «2–4 часов») → 12 игровых минут. */
  timeCompression: 15,
  /** Множитель урона ближнего боя к масштабу (премия за риск сближения). */
  meleePremium: 2,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §2. Таймер необратимости (SUMWOLF-11)
// ─────────────────────────────────────────────────────────────────────────────

/** [К] Т-1: длительность Рейда, секунд. */
const RAID_SEC = 12 * 60;

/**
 * Таймер необратимости принадлежит Рейду (GLOSSARY). Канон: человек без
 * отметки Пелены держится 2–4 часа до необратимых процессов (ст. «Кукловоды»).
 * Остаток — чистая функция тика: round(остатокТиков × 1000 / 60) (types.ts).
 */
export const TIMER = {
  /** [К] Т-1: длительность Рейда, тиков: 43 200 = 12:00 (заглушка sim.ts подтверждена). */
  totalTicks: RAID_SEC * TICKS_PER_SEC,
  /** [К] Т-1: длительность Рейда, мс — по формуле контракта (Snapshot.timerTotalMs). */
  totalMs: Math.round((RAID_SEC * TICKS_PER_SEC) * 1000 / TICKS_PER_SEC),
  /** [К] Т-2: пар-время прохождения, тиков: 540 с = 75 % Таймера. */
  parTicks: 9 * 60 * TICKS_PER_SEC,

  /** [К] Т-4: остаток, с которого начинается Деградация «Шёпот»: < 25 % (DESIGN §5.3). */
  degradeStartPct: 25,
  /** [К] Т-4: стадия «Давление» — с 15 % остатка (DESIGN §5.3). */
  degradePressurePct: 15,
  /** [К] Т-4: стадия «Необратимость» — с 7 % остатка (DESIGN §5.3). */
  degradeIrreversiblePct: 7,
  /** [К] Т-4: порог HUD «Внимание» для таймера: ≤ 50 % (DESIGN §4.9.2). */
  warnPct: 50,
  /** [К] Т-4: порог HUD «Тревога» для таймера, тиков остатка: ≤ 60 с (DESIGN §4.9.2). */
  alarmTicks: 60 * TICKS_PER_SEC,

  /** Остаток в тиках в момент начала Деградации: 180 с. Производное от totalTicks и degradeStartPct. */
  degradeStartRemainTicks: (RAID_SEC * 25 * TICKS_PER_SEC) / 100,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §3. Игрок: база и общие тайминги боя (SUMWOLF-5)
// ─────────────────────────────────────────────────────────────────────────────

/** База оперативника — одна для всех классов; класс задаёт свои значения в CLASSES. */
export const PLAYER = {
  /** [К] Базовая скорость, клеток/с. Заглушка sim.ts MOVE_SPEED = 3 подтверждена. */
  moveSpeedPerSec: 3,
  /** [К] Поворот клавишами, рад/с: 270°/с (90° за 0,33 с). Заглушка sim.ts TURN_SPEED подтверждена. */
  turnSpeedRadPerSec: Math.PI * 1.5,
  /** Радиус попадания по оперативнику, клеток: равен BODY_RADIUS (collision.ts). */
  hitRadius: 0.2,
  /** [К] Радиус подбора предмета (центр — центр), клеток. */
  pickupRadius: 0.6,
  /**
   * [К] Э-9: радиус достижения Точки эвакуации (центр — центр), клеток. Равен
   * pickupRadius — то же правило «маркер в центре клетки: событие, когда центр
   * оперативника в клетке», но поле отдельное: подбор и завершение Рейда
   * калибруются независимо (спека §6.4).
   */
  evacRadiusCells: 0.6,
  /** [К] Дальность USE (двери), клеток. */
  useRangeCells: 1.5,
} as const;

/** Общие тайминги и правила боя — для всех стволов, врагов и классов. */
export const COMBAT = {
  /** [К] О-8: смена ствола, тиков: 0,3 с. */
  weaponSwitchTicks: 18,
  /** [К] О-8: смена на «Судью» и обратно, тиков: 0,15 с (канон: «Пистолет: свап свободным»). */
  weaponSwitchPistolTicks: 9,
  /** [К] Длительность «боли» (флинч) врага, тиков: 0,33 с. Прерывает замах. */
  painTicks: 20,
  /** [К] Длительность анимации смерти, тиков: 0,5 с. */
  deathTicks: 30,
  /** [К] «Судья»: крит в центральных 20 % броска разброса (канон «Крит на 9/10»). */
  judgeCritPct: 20,
  /** [К] Множитель крита. */
  critMult: 2,
  /** [К] Минимальный урон после брони: броня не даёт иммунитета. */
  minDamage: 1,
  /** [К] В-8: от слышимого выстрела до тревоги врага, тиков: 0,5 с. */
  hearingDelayTicks: 30,
  /** [К] В-8: враг ищет оперативника после потери видимости, тиков: 5 с, затем возвращается к патрулированию. */
  enemySearchTicks: 300,
  /** [К] И-5: темп при Адреналине = ×4/3 (+1 Действие из 3, канон). Числитель. */
  adrenalineRateNum: 4,
  /** [К] И-5: знаменатель того же множителя. */
  adrenalineRateDen: 3,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §4. Арсенал (SUMWOLF-5)
// ─────────────────────────────────────────────────────────────────────────────

/** Тип боеприпаса [game]: 'pistol' и 'plasma' — бесконечный запас (GLOSSARY «Арсенал»; спека §4.5). */
export type AmmoId = 'pistol' | 'light' | 'shells' | 'rifle' | 'heavy' | 'plasma';

export interface AmmoBalance {
  /** [К] Кап запаса (без обоймы), патронов; null — запас бесконечен. */
  readonly maxReserve: number | null;
  /** [К] Пополнение от одного ящика (PICKUPS.ammoCrate); null — не пополняется. */
  readonly crate: number | null;
}

/** [К] Э-4: капы запаса — 3 обоймы канонной ёмкости (у «Сулеймана» — 2). */
export const AMMO = {
  /** «Судья»: бесконечный запас (GLOSSARY). */
  pistol: { maxReserve: null, crate: null },
  /** «Шквал»: 3 × 50. */
  light: { maxReserve: 150, crate: 25 },
  /** «Марсельеза»: 3 × 10. */
  shells: { maxReserve: 30, crate: 5 },
  /** «Персиваль» / «Птица Рух»: 3 × 36, общий пул слота 5. */
  rifle: { maxReserve: 108, crate: 36 },
  /** «Сулейман»: 2 × 30. */
  heavy: { maxReserve: 60, crate: 10 },
  /** «Персей»: запас бесконечен, лимитирует Перегрев. */
  plasma: { maxReserve: null, crate: null },
} as const satisfies Readonly<Record<AmmoId, AmmoBalance>>;

/** Слот Арсенала [game] (GLOSSARY): 1 клинок, 2 пистолет, 3 ПП, 4 дробовик, 5 винтовка, 6 тяжёлое. */
export type SlotId = 1 | 2 | 3 | 4 | 5 | 6;

/** Модель выстрела: ближний бой, мгновенный луч, снаряд. */
export type FireMode = 'melee' | 'hitscan' | 'projectile';

export type WeaponId =
  | 'knife'
  | 'phase-sword'
  | 'judge'
  | 'shkval'
  | 'marseleza'
  | 'persival'
  | 'rukh'
  | 'suleiman';

export interface WeaponBalance {
  /** Слот Арсенала [game]. */
  readonly slot: SlotId;
  readonly fireMode: FireMode;
  /**
   * [К] О-8b: автоматический ствол — зажатый курок держит огонь темпом
   * cooldownTicks. false — один выстрел (взмах) на нажатие: полуавтомат и
   * ближний бой (commands.ts). Канон даёт стволам режимы стрельбы — «1/3»,
   * «1/5», «½»; у «Судьи» режима нет — одиночный (ст. 1021). Непрерывный огонь
   * под зажатым курком — [game] DOOM-темпа.
   */
  readonly automatic: boolean;
  /** [К] Урон одного снаряда (пули, дробины, удара), [game]. */
  readonly damage: number;
  /** [К] Снарядов за выстрел. */
  readonly pellets: number;
  /** Пробитие — канон: снимает показатель брони цели (спека §3.3). */
  readonly piercing: number;
  /** [К] Тиков между выстрелами. */
  readonly cooldownTicks: number;
  /** Обойма — канон (гл. 3 «Арсенал»); null — не перезаряжается. */
  readonly magazine: number | null;
  /** [К] Перезарядка, тиков; null — не перезаряжается. */
  readonly reloadTicks: number | null;
  /** Тип боеприпаса; null — ближний бой. */
  readonly ammo: AmmoId | null;
  /** [К] Разброс: полуширина равномерного отклонения луча, градусы (спека §3.3). */
  readonly spreadDeg: number;
  /** [К] Дальность обрезки луча, клеток; null — до стены. */
  readonly rangeCells: number | null;
  /** [К] Досягаемость ближнего боя (центр — центр), клеток; null — не ближний. */
  readonly meleeRangeCells: number | null;
  /** [К] Сектор удара ближнего боя, градусы (полная ширина); null — не ближний. */
  readonly meleeArcDeg: number | null;
  /** [К] Прибавка к шансу боли цели, процентные пункты. */
  readonly painBonusPct: number;
  /** [К] Радиус слышимости выстрела, клеток: будит рядовых сквозь стены (правила — ALARM); 0 — бесшумно. */
  readonly noiseRadiusCells: number;
}

/**
 * Стволы Арсенала. Категория, обойма и пробитие — канон (гл. 3 «Арсенал»):
 * 1021 «Судья», 1038 «Шквал», 1069 «Марсельеза», 1047 «Персиваль»,
 * 1051 «Птица Рух», 1059 «Сулейман», 1111 кинжал, 1129 фазовый меч.
 * Урон — канонное среднее × 1,5 (ближний бой ×2), кроме «Сулеймана» (спека §4.2).
 */
export const WEAPONS = {
  /** Кинжал с монозаточкой (канон: 1 действие, 1d5+БС, 2 пробития, Скрытное). О-4, О-8b. */
  knife: {
    slot: 1, fireMode: 'melee', ammo: null, automatic: false,
    damage: 18, pellets: 1, piercing: 2, cooldownTicks: 36, magazine: null, reloadTicks: null,
    spreadDeg: 0, rangeCells: null, meleeRangeCells: 1.1, meleeArcDeg: 60,
    painBonusPct: 0, noiseRadiusCells: 0,
  },
  /** Фазовый меч Воина Ордена (канон: 3 действия, двуручное, 3d10+БС, 3 пробития). О-4, О-8b. */
  'phase-sword': {
    slot: 1, fireMode: 'melee', ammo: null, automatic: false,
    damage: 55, pellets: 1, piercing: 3, cooldownTicks: 72, magazine: null, reloadTicks: null,
    spreadDeg: 0, rangeCells: null, meleeRangeCells: 1.3, meleeArcDeg: 90,
    painBonusPct: 0, noiseRadiusCells: 0,
  },
  /** «Судья» (канон: 1 действие, 1d10+3, 2 пробития, обойма 5, крит 9/10, 50 м). Одиночный — полуавтомат. О-1, О-3, О-6, О-8b. */
  judge: {
    slot: 2, fireMode: 'hitscan', ammo: 'pistol', automatic: false,
    damage: 13, pellets: 1, piercing: 2, cooldownTicks: 24, magazine: 5, reloadTicks: 48,
    spreadDeg: 0.5, rangeCells: 25, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 0, noiseRadiusCells: 10,
  },
  /** «Шквал» (канон: 2 действия, 1d5+2, 0 пробития, обойма 50, режим 1/5, 50 м). О-2, О-5, О-8b. */
  shkval: {
    slot: 3, fireMode: 'hitscan', ammo: 'light', automatic: true,
    damage: 6, pellets: 1, piercing: 0, cooldownTicks: 6, magazine: 50, reloadTicks: 90,
    spreadDeg: 4, rangeCells: 25, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 0, noiseRadiusCells: 12,
  },
  /** «Марсельеза» (канон: 2 действия, 1d10+5, 0 пробития, обойма 10, режим 1/3, 30 м, Кучное). О-2, О-5, О-8b. */
  marseleza: {
    slot: 4, fireMode: 'hitscan', ammo: 'shells', automatic: true,
    damage: 8, pellets: 5, piercing: 0, cooldownTicks: 16, magazine: 10, reloadTicks: 120,
    spreadDeg: 4.5, rangeCells: 15, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 0, noiseRadiusCells: 14,
  },
  /** «Персиваль» (канон: 2 действия, 1d10+5, 1 пробитие, обойма 36, режим 1/3, 100 м). О-1, О-3, О-5, О-8b. */
  persival: {
    slot: 5, fireMode: 'hitscan', ammo: 'rifle', automatic: true,
    damage: 16, pellets: 1, piercing: 1, cooldownTicks: 8, magazine: 36, reloadTicks: 108,
    spreadDeg: 1.5, rangeCells: 50, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 0, noiseRadiusCells: 12,
  },
  /** «Птица Рух» (канон: 1 действие, 1d10+3, 1 пробитие, обойма 33, режим 1/3, 100 м). О-3, О-4, О-8b. */
  rukh: {
    slot: 5, fireMode: 'hitscan', ammo: 'rifle', automatic: true,
    damage: 13, pellets: 1, piercing: 1, cooldownTicks: 5, magazine: 33, reloadTicks: 90,
    spreadDeg: 3, rangeCells: 50, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 0, noiseRadiusCells: 12,
  },
  /** «Сулейман» (канон: 1 действие, 1d10+6, 2 пробития, обойма 30, большая отдача, 120 м). О-3, О-4, О-8b. */
  suleiman: {
    slot: 6, fireMode: 'hitscan', ammo: 'heavy', automatic: true,
    damage: 30, pellets: 1, piercing: 2, cooldownTicks: 16, magazine: 30, reloadTicks: 96,
    spreadDeg: 1, rangeCells: 60, meleeRangeCells: null, meleeArcDeg: null,
    painBonusPct: 40, noiseRadiusCells: 14,
  },
} as const satisfies Readonly<Record<WeaponId, WeaponBalance>>;

// ─────────────────────────────────────────────────────────────────────────────
// §4.4–4.5. «Персей»: Схемы и Перегрев (Оператор, SUMWOLF-6)
// ─────────────────────────────────────────────────────────────────────────────

/** Схема Персея [game] — canonical-ключи глифов DESIGN.md §4.11 (icon:scheme:*). */
export type SchemeId = 'stream' | 'arc' | 'bolt' | 'ball';

export interface SchemeBalance {
  /** [К] Урон [game]: один элемент — одиночная цель; у «Дуги» — звенья цепочки; у «Шара» — эпицентр. */
  readonly damage: readonly number[];
  /** [К] Тиков между выстрелами. */
  readonly cooldownTicks: number;
  /** [К] Обойма, выстрелов. */
  readonly magazine: number;
  /** [К] Перезарядка, тиков. */
  readonly reloadTicks: number;
  /** [К] Перегрев за выстрел, единицы шкалы (1 единица = 0,5 %). Начисляется и при промахе (канон). */
  readonly heatUnits: number;
  /** [К] Разброс (у «Дуги» — полуширина конуса захвата цели), градусы. */
  readonly spreadDeg: number;
  /** [К] «Дуга»: длина звена цепочки, клеток; 0 — цепочки нет. */
  readonly chainCells: number;
  /** [К] «Шар»: радиус взрыва, клеток; 0 — взрыва нет. */
  readonly splashCells: number;
  /** [К] «Шар»: доля урона на краю радиуса, %. */
  readonly splashEdgePct: number;
  /** [К] «Шар»: скорость снаряда, клеток/с; 0 — не снаряд. */
  readonly projectileSpeedPerSec: number;
}

/**
 * Схемы «Персея». Канон (ст. 27/28 «Оператор экспериментального оружия»):
 * пересборка модулей — «скорострельный плазмомет, дугомет, прошивание
 * насквозь, взрывающийся шар». «Болт» — базовая конфигурация канона:
 * 4 действия, 6d10+10 (среднее 43,5 = 5,1 выстрела «Судьи»), обойма 3 (ст. 1096).
 */
export const PERSEUS_SCHEMES = {
  /** «Поток»: скорострельный плазмомет — работа по одиночной цели. П-2, П-4. */
  stream: {
    damage: [15], cooldownTicks: 8, magazine: 20, reloadTicks: 90, heatUnits: 5,
    spreadDeg: 2, chainCells: 0, splashCells: 0, splashEdgePct: 100, projectileSpeedPerSec: 0,
  },
  /** «Дуга»: дугомет — цепочка до трёх целей. П-2, П-4. */
  arc: {
    damage: [36, 26, 16], cooldownTicks: 30, magazine: 8, reloadTicks: 90, heatUnits: 24,
    spreadDeg: 10, chainCells: 4, splashCells: 0, splashEdgePct: 100, projectileSpeedPerSec: 0,
  },
  /** «Болт»: прошивает насквозь всех врагов по лучу. Обойма 3 — канон. П-1, П-2, П-4. */
  bolt: {
    damage: [65], cooldownTicks: 48, magazine: 3, reloadTicks: 72, heatUnits: 40,
    spreadDeg: 0.5, chainCells: 0, splashCells: 0, splashEdgePct: 100, projectileSpeedPerSec: 0,
  },
  /** «Шар»: медленный взрывающийся снаряд. П-2, П-4. */
  ball: {
    damage: [110], cooldownTicks: 90, magazine: 2, reloadTicks: 90, heatUnits: 110,
    spreadDeg: 0, chainCells: 0, splashCells: 2.5, splashEdgePct: 40, projectileSpeedPerSec: 12,
  },
} as const satisfies Readonly<Record<SchemeId, SchemeBalance>>;

/**
 * Перегрев и пересборка «Персея». Канон — ст. «Перегрев» (590): 1 очко за 10
 * урона; при 10 очках Перегрев на любом дубле, при 20 — на 1–3 из d6; урон
 * стрелку 2d10+7 и потеря действий. [game]: вероятности заменены детерминированной
 * шкалой, урон не смертелен (глоссарий «Перегрев»). Шкала — целые единицы:
 * 1 единица = 0,5 % = 0,1 очка канона; 200 единиц = 20 очков = 100 %.
 */
export const PERSEUS = {
  /** Пробитие «Персея» — канон (15): игнорирует любую броню и Щит рабов Кукловода. */
  piercing: 15,
  /**
   * [К] П-8: радиус слышимости выстрела «Персея», клеток — 14 (28 м), как у
   * «Сулеймана», его категории (слот 6 «Тяжёлое/экспериментальное», GLOSSARY
   * «Арсенал»): шум — свойство категории, 10 / 12 / 14 (WEAPONS.*.noiseRadiusCells).
   * Канон шума плазмы не задаёт — [game]. Один на все Схемы: «Шар» взрывается,
   * но не громче тяжёлого ствола.
   */
  noiseRadiusCells: 14,
  /** [К] П-2: максимум шкалы Перегрева, единиц (100 %). Отказ — на выстреле, достигающем максимума. */
  heatMaxUnits: 200,
  /**
   * [К] П-3: снятие Отказа — оружие доступно строго ниже этого остатка, единиц
   * (DESIGN §4.9.4: < 15 %). Отказ = 60 тиков покоя + шаги охлаждения по 5
   * единиц раз в 3 тика (первый шаг — на 60-м тике покоя), шагов
   * ⌈(H + 1 − 30) / 5⌉, где H — Перегрев выстрела-Отказа: 162 тика (2,70 с) при
   * H = 200; при переходе за максимум длиннее — до 192 тиков (3,20 с).
   */
  heatReleaseUnits: 30,
  /** [К] П-3: охлаждение в покое — столько единиц… */
  coolUnits: 5,
  /** [К] П-3: …за столько тиков (100 единиц в секунду = 50 %/с). */
  coolIntervalTicks: 3,
  /** [К] П-3: покой — столько тиков подряд без выстрела и без перезарядки до начала охлаждения (1,0 с). Перезарядка — не покой. При Отказе перезарядка не идёт: сначала снятие Отказа, затем снаряжение обоймы. */
  coolDelayTicks: 60,
  /** [К] П-6: урон Оператору при Отказе. Не смертелен: HP не ниже 1 (глоссарий «Перегрев»). */
  failSelfDamage: 25,
  /** [К] П-5: пересборка Схемы, тиков: 1,0 с (глоссарий: ~1 сек вместо 2 Действий канона). Огонь заблокирован. */
  schemeSwitchTicks: 60,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §4.6. Ствол с пола (SUMWOLF-5)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [К] Правила подбора ствола с пола (спека §4.6) — для arsenal.ts (pickWeapon)
 * и player.ts (collectWeapon). Подбор — проходом, как у прочих предметов.
 * «Персей» с пола не подбирается: личное оружие Оператора (GLOSSARY «Персей»).
 */
export const WEAPON_PICKUP = {
  /**
   * [К] Э-10: ствол, впервые взятый в этом Рейде, входит в Арсенал с полной
   * обоймой, и её патроны не списываются из запаса типа — подарок находки
   * (как в DOOM). Не больше одного раза за ствол за Рейд: всего до 159
   * патронов на пять стволов Рейда, сверх капов запаса.
   */
  freeMagazine: true,
  /**
   * [К] Э-10b: вошедший ствол сразу становится активным — с той же задержкой,
   * что ручная смена (COMBAT.weaponSwitchTicks; 9 тиков, если прежний или
   * новый — «Судья»). Иначе найденный ствол не замечают до первого SwitchCmd.
   */
  autoSwitch: true,
  /**
   * [К] Э-10c: занятый слот — обмен: новый ствол занимает слот, прежний падает
   * на пол на место нового, с патронами в своей обойме; обратный подбор — после
   * выхода из радиуса подбора (иначе обмен по кругу каждый тик). Патроны не
   * рождаются и не теряются. Читают arsenal.ts (pickWeapon) и player.ts
   * (dropSwappedWeapon) — реализовано (SUMWOLF-56).
   */
  swapOnOccupiedSlot: true,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §5. Классы оперативников (SUMWOLF-6)
// ─────────────────────────────────────────────────────────────────────────────

/** Классы — canonical-ключи глифов DESIGN.md §4.11 (icon:class:*). */
export type ClassId = 'warrior' | 'assault' | 'scout' | 'engineer' | 'operator' | 'templar' | 'medic';

/** Ресурс класса — форма ячейки HUD (DESIGN §4.9.3): шкала, пипсы или ничего. */
export type ResourceKind = 'shield' | 'adrenaline' | 'devices' | 'heat' | 'aura' | 'injectors' | 'none';

/** Метр карточки класса (DESIGN §4.5): 1–5 сегментов. */
export type Meter = 1 | 2 | 3 | 4 | 5;

export interface ClassBalance {
  /** [К] И-1: максимум HP. Диапазон 0–100 (DESIGN §4.9.1). */
  readonly maxHp: number;
  /** [К] Броня: снижение входящего урона, %. Психический удар Кукловода не учитывает. */
  readonly armorPct: number;
  /** [К] И-3: скорость, клеток/с. */
  readonly speedPerSec: number;
  /** [К] Метры карточки класса: Броня / Скорость / Здоровье. */
  readonly meters: { readonly armor: Meter; readonly speed: Meter; readonly health: Meter };
  readonly resource: ResourceKind;
  /** [К] Максимум ресурса за Рейд. */
  readonly resourceMax: number;
  /** [К] Ресурс на старте Рейда. */
  readonly resourceStart: number;
}

/**
 * Классы. Канон стартовой брони (гл. 3 §3.4 «Броня»: показатель / прочность):
 * Тяжелая броня Ордена 3(12) → 30 % + Щит Сил (ст. 7); Стандартная пехотная
 * броня МИСП 1(5) → 20 % (ст. 12, 14, 26, 28); маскировочный костюм Скаута и
 * обычная одежда Проповедника → 0 % (ст. 21, 33). Скорость: канонные +1 к
 * Ловкости у Штурмовика и Скаута; «громадное и неудобное» оружие Оператора (ст. 27).
 */
export const CLASSES = {
  /** Воин Ордена — канон: Сумрачный Защитник, Щит Сил (7), Тяжелая броня ордена, фазовый меч (ст. 7). */
  warrior: {
    maxHp: 100, armorPct: 30, speedPerSec: 2.7,
    meters: { armor: 5, speed: 2, health: 4 },
    resource: 'shield', resourceMax: 50, resourceStart: 50,
  },
  /** Штурмовик — канон: Адреналиновые инжекторы, Стандартная пехотная броня (ст. 14). */
  assault: {
    maxHp: 85, armorPct: 20, speedPerSec: 3.3,
    meters: { armor: 3, speed: 4, health: 3 },
    resource: 'adrenaline', resourceMax: 6, resourceStart: 0,
  },
  /** Разведчик — канон: Скаут, маскировочный костюм, не бывает целью Внезапной атаки (ст. 21). */
  scout: {
    maxHp: 70, armorPct: 0, speedPerSec: 3.6,
    meters: { armor: 1, speed: 5, health: 2 },
    resource: 'none', resourceMax: 0, resourceStart: 0,
  },
  /** Инженер — канон: Стандартная пехотная броня, 3 технических устройства (ст. 26). */
  engineer: {
    maxHp: 85, armorPct: 20, speedPerSec: 3,
    meters: { armor: 3, speed: 3, health: 3 },
    resource: 'devices', resourceMax: 3, resourceStart: 3,
  },
  /** Оператор — канон: Стандартная пехотная броня, «Персей» (ст. 28). */
  operator: {
    maxHp: 85, armorPct: 20, speedPerSec: 2.85,
    meters: { armor: 3, speed: 2, health: 3 },
    resource: 'heat', resourceMax: 200, resourceStart: 0,
  },
  /** Храмовник — канон: Проповедник, обычная одежда, «Сплочённость отряда» (ст. 33). */
  templar: {
    maxHp: 100, armorPct: 0, speedPerSec: 3,
    meters: { armor: 1, speed: 3, health: 4 },
    resource: 'aura', resourceMax: 100, resourceStart: 100,
  },
  /** Медик — канон: Научный отдел, талант «Полевой медик» (371); шлем с крестом — DESIGN §2.6. */
  medic: {
    maxHp: 90, armorPct: 10, speedPerSec: 3,
    meters: { armor: 2, speed: 3, health: 3 },
    resource: 'injectors', resourceMax: 3, resourceStart: 3,
  },
} as const satisfies Readonly<Record<ClassId, ClassBalance>>;

/** Стартовая экипировка класса: стволы по слотам, «Персей» и запас патронов (обойма снаряжается по стволу). */
export interface ClassLoadout {
  readonly weapons: readonly WeaponId[];
  /** «Персей» — личное оружие Оператора, вне слотов Арсенала (GLOSSARY «Персей»). */
  readonly perseus: boolean;
  /** [К] Стартовый запас по типу боеприпаса; отсутствующий ключ — 0. */
  readonly reserve: Readonly<Partial<Record<AmmoId, number>>>;
}

/**
 * [К] Стартовая экипировка [game]. Канон стартового снаряжения классов: Защитник —
 * фазовый меч (ст. 7); Штурмовик — дробовик или «Персиваль» (ст. 14) → в срезе
 * «Марсельеза», единственный дробовик слота 4; Скаут и Инженер — «Шквал» (21, 26);
 * Оператор — «Персей» (28); Проповедник — только пистолет (33); «Судья» — у всех.
 */
export const CLASS_LOADOUT = {
  warrior: { weapons: ['phase-sword', 'judge'], perseus: false, reserve: {} },
  assault: { weapons: ['knife', 'judge', 'marseleza'], perseus: false, reserve: { shells: 10 } },
  scout: { weapons: ['knife', 'judge', 'shkval'], perseus: false, reserve: { light: 50 } },
  engineer: { weapons: ['knife', 'judge', 'shkval'], perseus: false, reserve: { light: 50 } },
  operator: { weapons: ['knife', 'judge'], perseus: true, reserve: {} },
  templar: { weapons: ['knife', 'judge'], perseus: false, reserve: {} },
  medic: { weapons: ['knife', 'judge'], perseus: false, reserve: {} },
} as const satisfies Readonly<Record<ClassId, ClassLoadout>>;

/** [К] И-4: Щит Сил Воина Ордена (GLOSSARY). Канонный аналог — «Силовое поле» (1489): перезаряжается само. */
export const SHIELD_OF_POWER = {
  /** Задержка после последнего урона до регенерации, тиков: 2,0 с — меньше цикла удара Кукловода (3,2 с). */
  regenDelayTicks: 120,
  /** Регенерация: 1 единица за столько тиков (10 в секунду): полный Щит (50) за 5 с. */
  regenIntervalTicks: 6,
} as const;

/**
 * [К] И-5: Заряд Адреналина (GLOSSARY). Канон (ст. 14 «Штурмовик МИСП»): килл
 * на 5 м или ближе → 1 Заряд; 3 Заряда → 1 дополнительное Действие; не более 9.
 */
export const ADRENALINE = {
  /** Радиус килла: канонные 5 м = 2,5 клетки. */
  killRadiusCells: 2.5,
  /** Цена всплеска — канон: 3 Заряда. */
  cost: 3,
  /** Длительность всплеска, тиков: 4 с. */
  durationTicks: 240,
  /**
   * [К] И-5c: нижняя граница интервала ствола на всплеске, тиков — низ формулы
   * спеки §3.3, п. 6: max(minCooldownTicks, round(cd · 3 / 4)). Пол темпа
   * кадра: 1 тик — выстрел каждый тик (60 в секунду), событие, вспышка и звук
   * сливаются; 2 тика (30 в секунду) — вдвое выше самого быстрого ствола среза
   * на всплеске («Птица Рух»: 5 → 4). Ни один ствол среза до низа не
   * опускается (минимум 4): при cd 2 и 3 round(cd · 3 / 4) уже даёт 2, низ
   * срабатывает только при cd 1.
   */
  minCooldownTicks: 2,
} as const;

/** [К] И-8: Устройство Инженера — «Силовое поле» (канон: ст. 1489 — Заряд и степень убывания). */
export const ENGINEER_DEVICE = {
  /** Поле живёт, тиков: 20 с. */
  durationTicks: 1200,
  /** Поглощает атак врагов (в каноне — Заряд 12 при степени 1; здесь 6). */
  absorbMax: 6,
  /** Расстояние установки перед оперативником, клеток. */
  placeCells: 1,
} as const;

/** [К] И-6: Аура Храмовника [game] (GLOSSARY; опора — «Сплочённость отряда» Проповедника, ст. 33). */
export const AURA = {
  /** Радиус, клеток. */
  radiusCells: 4,
  /** Расход в активном состоянии: 1 единица за столько тиков (5 в секунду): 100 за 20 с. */
  drainIntervalTicks: 12,
  /** Восстановление в покое: 1 единица за столько тиков (4 в секунду): 100 за 25 с. */
  regenIntervalTicks: 15,
  /** Входящий урон при активной Ауре, %. */
  damageTakenPct: 70,
  /** Урон Кукловода при активной Ауре, %. */
  puppeteerDamageTakenPct: 50,
  /** Скорость врагов в радиусе, %. */
  enemySpeedPct: 60,
  /** Длительность замаха врагов в радиусе, %. */
  enemyWindupPct: 150,
} as const;

/** [К] И-7: Инъекторы Медика [game] (канон: талант «Полевой медик», 371; автоинъектор — DESIGN §2.6). */
export const INJECTORS = {
  /** Лечение одним инъектором. */
  heal: 30,
  /** Ввод: 1 HP за столько тиков — 30 HP за 1 с. */
  healIntervalTicks: 2,
  /** Кулдаун между инъекторами, тиков: 20 с. */
  cooldownTicks: 1200,
  /** Прибавка Медика к лечению аптечкой (PICKUPS.medkit). */
  medkitBonus: 15,
} as const;

/** [К] И-10: особенность Разведчика (канон: Скаут — не цель Внезапной атаки, маскировочный костюм; ст. 21). */
export const SCOUT = {
  /** Дальность обнаружения Разведчика врагами, % от их дальности. */
  detectionPct: 50,
  /** Дальняя граница затемнения вида, клеток (норма dark-far = 18, DESIGN §2.7). Нужна поддержка render — вопрос architect. */
  darkFarCells: 24,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §6. Враги и Кукловод (SUMWOLF-10)
// ─────────────────────────────────────────────────────────────────────────────

/** Враги — ключи EntityKind (types.ts). */
export type EnemyId = 'raider' | 'soldier' | 'puppet' | 'puppeteer';

export interface AttackBalance {
  /** [К] Урон за снаряд (пулю, удар). */
  readonly damage: number;
  /** [К] Замах — телеграф атаки, тиков. */
  readonly windupTicks: number;
  /** [К] Восстановление после атаки, тиков. */
  readonly recoveryTicks: number;
  /** [К] Снарядов за атаку. */
  readonly burst: number;
  /** [К] Интервал между снарядами очереди, тиков. */
  readonly burstIntervalTicks: number;
  /** [К] Разброс, градусы (полуширина). */
  readonly spreadDeg: number;
  /** [К] Дальность атаки, клеток. */
  readonly rangeCells: number;
}

export interface EnemyBalance {
  /** [К] HP. */
  readonly hp: number;
  /** [К] Показатель брони: плоское снижение за попадание (канон §3.4), снимается пробитием. */
  readonly armor: number;
  /** [К] В-4: скорость, клеток/с. */
  readonly speedPerSec: number;
  /** [К] Радиус попадания: полширины фигуры — около 0,6 клетки в холсте спрайта 0,75 (DESIGN §11.5). */
  readonly hitRadius: number;
  /** [К] Шанс боли от попадания, % (0 — не флинчит). */
  readonly painChancePct: number;
  /** [К] Дальность зрения, клеток. */
  readonly sightRangeCells: number;
  /** [К] Поле зрения в патруле — при первом обнаружении, градусы. */
  readonly fovDeg: number;
  /** [К] В-13: поле зрения настороженного (погоня и поиск), градусы. Меньше 360: за спиной остаётся слепой сектор — обход после тревоги возможен (спека §6.5). */
  readonly alertFovDeg: number;
  /** [К] Реакция: от обнаружения до первого замаха, тиков. */
  readonly reactionTicks: number;
  /**
   * [К] В-15b: очередь стрелков — сколько рядовых этого вида одновременно ведут
   * по оперативнику дальний бой (спека §6.5, п. 10; читает ai.ts shootTurn).
   * Право выстрела — у ближних. Ближний бой и психический удар — вне очереди.
   * 0 — вида не касается: дальней атаки нет или удару зрительный контакт не нужен.
   */
  readonly maxShooters: number;
  /** Атака ближнего боя; null — нет. */
  readonly melee: AttackBalance | null;
  /** Атака дальнего боя; null — нет. */
  readonly ranged: AttackBalance | null;
}

/**
 * [К] В-16: радиус тела врага, клеток — как его силуэт попадания (`hitRadius`
 * 0,3 у рядовых и куклы). В проём шириной в клетку (двери и коридоры Рейда)
 * проходит ОДИН: центрам двух тел нужно 0,6, а полоса свободных центров —
 * 1,0 − 2 × 0,3 = 0,4. Жанровый канон: Wolfenstein 3D — актёр на клетку, DOOM —
 * по одному в проёме 64 юнита. У оперативника остаётся `BODY_RADIUS` 0,2
 * (collision.ts). Читает entities.ts (spawnEntities); 0,25 < 0,3 < 0,5 —
 * иначе либо двое проходят рядом, либо не проходит никто.
 */
export const ENEMY_BODY_RADIUS = 0.3;

/**
 * Враги. Канон: рейдеры — старое оружие и самоделки (ст. «Племена рейдеров»);
 * куклы «боеспособны и без активных приказов» (GLOSSARY); Кукловод — тварь
 * Пелены (ст. «Кукловоды»). HP, урон и скорость — [game] под DOOM-темп (спека §6).
 */
export const ENEMIES = {
  /** Рейдер: ближний бой и старая винтовка. */
  raider: {
    /** [К] В-1, В-4, В-13. */
    hp: 30, armor: 0, speedPerSec: 2.2, hitRadius: 0.3, painChancePct: 60,
    sightRangeCells: 12, fovDeg: 110, alertFovDeg: 220, reactionTicks: 30,
    /** [К] В-15b: один стрелок — старая винтовка (ст. 1843), орда лезет в ближний бой. */
    maxShooters: 1,
    melee: { damage: 10, windupTicks: 18, recoveryTicks: 42, burst: 1, burstIntervalTicks: 0, spreadDeg: 0, rangeCells: 1.2 },
    ranged: { damage: 7, windupTicks: 36, recoveryTicks: 84, burst: 1, burstIntervalTicks: 0, spreadDeg: 5, rangeCells: 11 },
  },
  /** Солдат фракции: очередь из автоматической винтовки, держит дистанцию. */
  soldier: {
    /** [К] В-1, В-4, В-13; броня 2 — канон «Стандартная пехотная броня 1(5)» × масштаб 1,5. */
    hp: 55, armor: 2, speedPerSec: 1.8, hitRadius: 0.3, painChancePct: 35,
    sightRangeCells: 14, fovDeg: 110, alertFovDeg: 220, reactionTicks: 36,
    /** [К] В-15b: пара стрелков — автоматическая винтовка очередями; склад остаётся самым дорогим по дальнему урону крылом (стоящий без выстрела: 8,9 с против 14,2 при одном). */
    maxShooters: 2,
    melee: null,
    ranged: { damage: 9, windupTicks: 30, recoveryTicks: 90, burst: 3, burstIntervalTicks: 6, spreadDeg: 3.5, rangeCells: 14 },
  },
  /** Кукла: ближний бой, стаей, быстрее большинства классов. */
  puppet: {
    /** [К] В-1, В-2, В-4. Поле зрения всегда полное: куклу ведёт разум Кукловода. */
    hp: 24, armor: 0, speedPerSec: 3.3, hitRadius: 0.3, painChancePct: 50,
    sightRangeCells: 8, fovDeg: 360, alertFovDeg: 360, reactionTicks: 18,
    maxShooters: 0,
    melee: { damage: 8, windupTicks: 18, recoveryTicks: 48, burst: 1, burstIntervalTicks: 0, spreadDeg: 0, rangeCells: 1.2 },
    ranged: null,
  },
  /** Кукловод. Особые правила — PUPPETEER; ranged здесь — психический удар. */
  puppeteer: {
    /** [К] В-1, В-3; броня 4 — канон «Тяжелая броня Ордена 3(12)» × масштаб 1,5. Поле зрения всегда полное: видит глазами кукол. */
    hp: 1200, armor: 4, speedPerSec: 1.2, hitRadius: 0.45, painChancePct: 0,
    sightRangeCells: 18, fovDeg: 360, alertFovDeg: 360, reactionTicks: 0,
    maxShooters: 0,
    melee: null,
    ranged: { damage: 18, windupTicks: 48, recoveryTicks: 144, burst: 1, burstIntervalTicks: 0, spreadDeg: 0, rangeCells: 18 },
  },
} as const satisfies Readonly<Record<EnemyId, EnemyBalance>>;

/**
 * Кукловод. Канон — ст. «Кукловоды» (1697–1703): для порабощения нужен
 * зрительный контакт; хозяин видит глазами каждой куклы; сила зависит от числа
 * рабов; с гибелью хозяина рабы остаются в состоянии ожидания; если истребить
 * всех кукол — хозяин умирает в ту же секунду; хозяин держит 1–2 рабов вдали
 * от боевых действий.
 */
export const PUPPETEER = {
  /** [К] В-1: психический удар требует прямой видимости (канон: зрительный контакт). */
  psychicNeedsLineOfSight: true,
  /** [К] В-1: психический удар игнорирует Броню (Щит Сил поглощает) — «без учёта стойкости и брони» (канон, ст. 1467). */
  psychicIgnoresArmor: true,
  /** [К] В-3: Щит рабов — снижение урона за каждую живую куклу логова, %. */
  shieldPerPuppetPct: 10,
  /** [К] В-3: потолок Щита рабов, %. */
  shieldMaxPct: 50,
  /** [К] «Персей» пробивает Щит рабов (15 пробитий — канон). */
  shieldPiercedByPerseus: true,
  /** [К] В-6: все куклы мертвы → Кукловод погибает в тот же тик (канон, ст. 1703; решение О-1 принято — SPEC «Цель Рейда»). */
  diesWhenAllPuppetsDead: true,
  /** [К] В-5: приказов волн после гибели Кукловода — ноль: куклы остаются в состоянии ожидания (канон, ст. 1702). Активные куклы при его гибели ложатся. */
  wavesAfterDeath: 0,
  /** [К] В-5: кукла опасна и без приказов: после гибели Кукловода её по-прежнему поднимают близость (puppetRiseRadiusCells) и попадание — но только её, без волны (глоссарий «Кукла»; ст. 1700). */
  riseWithoutOrders: true,
  /**
   * [К] В-5b: урон любой кукле — и «страхующей» — настораживает хозяина: он
   * узнаёт позицию оперативника (ст. 1700: видит глазами каждой куклы, без
   * ограничения расстояния). Ранение и гибель — одна реакция тем же вызовом.
   * «Страхующие» волн не имеют — их урон будит только хозяина (подтверждено:
   * сила хозяина — от числа рабов, ст. 1703). Читает boss.ts
   * (alertLairOnPuppetHit) — реализовано (SUMWOLF-64).
   */
  alertOnAnyPuppetHit: true,
  /**
   * [К] В-5c: гибель куклы от оперативника — для хозяина то же, что ранение:
   * приказ её волне и тревога хозяина. Сила Кукловода — от числа рабов (ст.
   * 1703): потеря раба ощутима не меньше раны. Иначе однозалповые стволы
   * («Марсельеза», «Сулейман», «Болт», «Шар») снимали лежащие волны без
   * приказа. Читает boss.ts (onEnemyKilled, до проверки «последняя кукла») —
   * реализовано (SUMWOLF-64).
   */
  orderWaveOnPuppetDeath: true,
  /**
   * [К] В-10: радиус связи с куклами, клеток: кукла не дальше служит глазами
   * хозяина (ст. 1700). Канон дальности связи не задаёт — [game]: 40 кл
   * покрывают карту среза с запасом (самая дальняя кукла — 17,3 кл). НЕ радиус
   * крика: Кукловод рядовых не тревожит (combat.ts).
   */
  linkRadiusCells: 40,
  /**
   * [К] В-14: поводок, клеток — Кукловод не отходит от поста (точки спавна)
   * дальше, и в погоне, и в поиске: цель шага — известная позиция оперативника,
   * ограниченная кругом вокруг поста. Без поводка он шёл за отступившим
   * оперативником через карман прохода и вставал в дверном проёме логова.
   * Меньше 4,30 кл (пост → горловина прохода) и больше 2,3 кл (наибольшее
   * смещение в бою внутри зала).
   */
  leashRadiusCells: 3,
  /** [К] Радиус подъёма куклы из ожидания, клеток (DESIGN §8.4). */
  puppetRiseRadiusCells: 3,
  /** [К] Подъём куклы из ожидания — телеграф, тиков: 0,5 с. */
  puppetRiseTicks: 30,
  /** [К] В-2: одновременно активных кукол не больше. */
  maxActivePuppets: 4,
  /** [К] Порог HP Кукловода для последней волны, %. */
  lastWaveHpPct: 50,
} as const;

/** Волна агра кукол — активация заранее расставленных кукол (новые в бою не появляются — канон). */
export interface PuppetWave {
  readonly id: 'ante-room' | 'wave-1' | 'wave-2' | 'wave-3';
  /** [К] Число кукол волны. */
  readonly count: number;
  /** Условие активации — словами для SUMWOLF-10. */
  readonly trigger: string;
}

/** [К] Волны логова: 3 + 3 + 3 + 2 = 11 кукол. */
export const PUPPET_WAVES: readonly PuppetWave[] = [
  { id: 'ante-room', count: 3, trigger: 'вход оперативника в предбанник логова' },
  { id: 'wave-1', count: 3, trigger: 'вход оперативника в зал или первый урон Кукловоду' },
  { id: 'wave-2', count: 3, trigger: 'в волне 1 осталось не более 1 живой куклы' },
  { id: 'wave-3', count: 2, trigger: 'HP Кукловода не выше 50 %' },
];

/** [К] «Страхующие» куклы — далеко от хозяина и боя (канон, ст. 1703): в Щит рабов не входят. */
export const PUPPET_INSURANCE_COUNT = 2;

// ─────────────────────────────────────────────────────────────────────────────
// §6.4. Правила ИИ и мира: солдат, патруль, двери (SUMWOLF-10)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [К] В-9: солдат — держит дистанцию и смещается после очереди (спека §6.1, §6.4).
 * Видоспецифичное правило живёт отдельным словарём, как PUPPETEER и SCOUT, а не
 * необязательными полями EnemyBalance: у трёх видов из четырёх их нет.
 */
export const SOLDIER = {
  /** [К] В-9: держит дистанцию до оперативника, клеток: ближе — отходит (если есть куда), дальше — сближается. */
  keepMinCells: 6,
  keepMaxCells: 12,
  /** [К] В-9: смещение вбок после каждой очереди, клеток — равномерно от min до max. Умещается в восстановление: 2 кл / 1,8 кл/с = 67 т < 90 т. */
  strafeMinCells: 1,
  strafeMaxCells: 2,
} as const;

/**
 * [К] В-11: патруль-блуждание рядовых (рейдер, солдат) — длительности фаз, тики.
 * Определяет, ГДЕ стоит враг к моменту контакта: с этими значениями за 30 с
 * блуждания медиана смещения от авторской позиции 5,2 кл (p90 10,4) — враг
 * гуляет по всему крылу. Привязка к постам — вопрос О-15 (спека §10.1).
 */
export const ENEMY_PATROL = {
  /** [К] В-11: фаза ходьбы в случайном направлении, тики — от… */
  walkTicksMin: 30,
  /** …до. */
  walkTicksMax: 150,
  /** [К] В-11: фаза стояния, тики — от… */
  standTicksMin: 30,
  /** …до. */
  standTicksMax: 120,
  /** [К] В-11: пауза после того, как упёрся, тики — от… */
  blockedTicksMin: 10,
  /** …до. */
  blockedTicksMax: 30,
} as const;

/** [К] Д-1: двери Рейда (doors.ts). */
export const DOORS = {
  /** [К] Д-1: открытие USE-ом, тиков: 1,0 с. Пока не открыта целиком — ячейка непроходима и непрозрачна для всех. */
  openTicks: TICKS_PER_SEC,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §6.5. Тревога рядовых (SUMWOLF-44)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [К] В-12: кто и как передаёт тревогу. Радиус шума выстрела — в своём месте:
 * WEAPONS[ствол].noiseRadiusCells и PERSEUS.noiseRadiusCells; задержка слуха
 * и поиск — COMBAT.
 * Канон дальности слуха не задаёт — [game]. Крик — только рядовых (рейдер,
 * солдат), и слышат его только рядовые; куклы глухи. Кукловод не кричит,
 * но слышит шум выстрела.
 */
export const ALARM = {
  /**
   * [К] В-12: радиус крика, клеток (8 м): окрик слышат соседи кричащего.
   * Первый зрительный контакт поднимает группу, а не крыло. Два канала
   * разведены: крик — 4 кл по прямой, выстрел — 10–14 кл сквозь стены
   * (WEAPONS[ствол].noiseRadiusCells, PERSEUS.noiseRadiusCells).
   */
  shoutRadiusCells: 4,
  /** [К] В-12: кричит только тот, кто видит оперативника своими глазами, — один раз, при первом обнаружении. Услышавший крик или выстрел не передаёт их дальше: каскада нет. */
  shoutOnlyOnSight: true,
  /** [К] В-12: крик слышен только по прямой видимости от кричащего — стены и закрытые двери глушат. Крик поднимает соседнюю группу, а не крыло за замком. */
  shoutNeedsLineOfSight: true,
  /** [К] В-12: шум выстрела проходит сквозь стены и закрытые двери (в радиусе шума ствола): выстрел поднимает крыло и часть соседнего. */
  noisePassesWalls: true,
  /**
   * [К] В-12: урон настораживает раненого — он узнаёт позицию оперативника и
   * вступает в бой, но не кричит (крик — только по зрению). Иначе любое
   * бесшумное оружие бьёт патрульного в спину безответно. Найдено при
   * калибровке тревоги (О-16); читает combat.ts damageEnemy → painAlert
   * (SUMWOLF-51).
   */
  painAlertsWithoutShout: true,
} as const;

/**
 * [К] В-15: огневая дисциплина рядовых (SUMWOLF-90). Дальняя атака — не толпа:
 * у двери казарм 7 рейдеров стреляли сквозь друг друга залпом (пик 27 урона
 * за секунду, до 41; Штурмовик с «Судьёй» у проёма погибал в 60 % сидов).
 * Канон правил не задаёт — [game] по канону жанра (Wolfenstein 3D: актёр на
 * линии огня закрывает выстрел) и по образу врага (ст. 1843: старые винтовки,
 * «анархия» — не залп, а свалка). Очередь стрелков — по видам:
 * `ENEMIES[kind].maxShooters` (В-15b). Куклы и Кукловод — вне правил: стая
 * ближнего боя (В-2) и психический удар.
 */
export const ENEMY_FIRE = {
  /**
   * [К] В-15a: союзник на линии огня. Враг не начинает дальнюю атаку и срывает
   * начатую (в восстановление, как за укрытием), если отрезок от него до центра
   * оперативника задевает силуэт живого союзника (`hitRadius` — тот же круг,
   * что ловят пули оперативника). Лежащая кукла луч не перехватывает. Читает
   * ai.ts (rangedLaneClear).
   */
  allyBlocksLineOfFire: true,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// §7. Экономика подборов и состав Рейда (SUMWOLF-5/9)
// ─────────────────────────────────────────────────────────────────────────────

export const PICKUPS = {
  /** [К] Э-1: аптечка. +25 HP — плашка «Аптечка +25» (DESIGN §4.9.6). */
  medkit: {
    heal: 25,
    /** На полном HP не подбирается: остаётся на потом. */
    pickedAtFullHp: false,
  },
  /** [К] Э-2: ящик патронов пополняет каждый имеющийся конечный тип (AMMO.crate) в пределах капа. */
  ammoCrate: {
    appliesToOwned: true,
  },
  /** [К] Э-5: ключи-пропуска МИСП: число ярусов замков Рейда. Ярус 1 — склад, ярус 2 — логово. */
  pass: {
    tiers: 2,
  },
} as const;

export interface WingPlan {
  readonly id: 'entry' | 'barracks' | 'depot' | 'lair' | 'boss' | 'return' | 'tech' | 'slack';
  /** Место по SPEC «Карта среза». */
  readonly name: string;
  /** Обязательное крыло маршрута (иначе — опциональное или резерв). */
  readonly mandatory: boolean;
  /** [К] Т-2: пар-время, секунд. */
  readonly parSec: number;
  /** [К] Рейдеры крыла. */
  readonly raiders: number;
  /** [К] Солдаты крыла. */
  readonly soldiers: number;
  /** [К] Куклы крыла (без «страхующих» — они в PUPPET_INSURANCE_COUNT). */
  readonly puppets: number;
  /** [К] Аптечки крыла. */
  readonly medkits: number;
  /** [К] Ящики патронов крыла. */
  readonly ammoCrates: number;
}

/** [К] Состав Рейда (Э-7): 29 рядовых и Кукловод; сумма пар-времени — 540 с (Т-2). Цели для content. */
export const RAID_PLAN: readonly WingPlan[] = [
  { id: 'entry', name: 'Тамбур: Точка входа', mandatory: true, parSec: 20, raiders: 0, soldiers: 0, puppets: 0, medkits: 0, ammoCrates: 0 },
  { id: 'barracks', name: 'Крыло 1 «Казармы рейдеров»', mandatory: true, parSec: 120, raiders: 7, soldiers: 0, puppets: 0, medkits: 1, ammoCrates: 2 },
  { id: 'depot', name: 'Крыло 2 «Склад фракционного оружия»', mandatory: true, parSec: 120, raiders: 0, soldiers: 6, puppets: 0, medkits: 3, ammoCrates: 5 },
  { id: 'lair', name: 'Крыло 3 «Логово Кукловода»: предбанник', mandatory: true, parSec: 40, raiders: 0, soldiers: 0, puppets: 3, medkits: 2, ammoCrates: 2 },
  { id: 'boss', name: 'Зал Кукловода: волны кукол', mandatory: true, parSec: 80, raiders: 0, soldiers: 0, puppets: 8, medkits: 0, ammoCrates: 0 },
  { id: 'return', name: 'Обратный путь к Точке эвакуации', mandatory: true, parSec: 60, raiders: 0, soldiers: 0, puppets: 0, medkits: 0, ammoCrates: 0 },
  { id: 'tech', name: '«Техническая зона» (опционально) и «страхующие» куклы', mandatory: false, parSec: 60, raiders: 3, soldiers: 0, puppets: 2, medkits: 2, ammoCrates: 2 },
  { id: 'slack', name: 'Резерв на блуждание и поиск (секреты)', mandatory: false, parSec: 40, raiders: 0, soldiers: 0, puppets: 0, medkits: 0, ammoCrates: 0 },
];

/** [К] Э-6: число секретов Рейда (SPEC). */
export const RAID_SECRETS = 2;
