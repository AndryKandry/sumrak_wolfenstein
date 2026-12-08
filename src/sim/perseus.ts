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
 *  - ПЕРЕЗАРЯДКА автоматическая, по Схеме (О-19b, спека §4.7): активная Схема с
 *    пустой обоймой всегда в перезарядке — выстрел, опустошивший обойму, начинает
 *    её тем же тиком, и выстрел-Отказ тоже (снаряжение идёт во время Отказа,
 *    покой — после перезарядки); Схема, ставшая активной с пустой обоймой без
 *    перезарядки (пересборка сняла, Отказ снят), заряжается без курка.
 *  - СНАРЯД «Шара»: медленный (канон — взрывающийся снаряд), летит в sim по
 *    тикам до стены или цели и взрывается радиусом splashCells. Выходит из дула —
 *    на PROJECTILE_SPAWN_OFFSET_CELLS вперёд по лучу, а не из центра стрелка.
 *    Взрыв о стену — у ближней грани, со стороны стрелка: точка на грани для
 *    лучей rays.ts — клетка стены, и без допуска FACE_EPS взрыв ранил сквозь
 *    стену, а снаряд на грани летел сквозь (SUMWOLF-58, stepProjectiles).
 *    С ВЫСОТОЙ (ADR-0008 п. 8–9): снаряд выходит на высоте глаз стрелка и
 *    получает наклон к глазу первой цели по лучу (та же геометрия, что у
 *    хитскана, — вертикальная автонаводка [К] ВЫ-4 вокруг Наклона взгляда,
 *    ADR-0010 §В); без цели летит ПО ВЗГЛЯДУ — slope = p̂ (прежде —
 *    горизонтально; pitch 0 даёт прежнее). Высота — состояние снаряда
 *    (ProjectileState.z, в снапшот
 *    единственным новым полем — ProjectileSnapshot.z). Грань — клетка,
 *    непрозрачная для его z (z ≤ пола или ≥ потолка, rays.ts): взрыв у грани.
 *    Тело цели — интервал [пол цели, пол цели + высота тела] (collision.ts).
 *
 * События (playerShot, perseusFailed, schemeSwitched) эмитит weapons.ts — он же
 * принимает команды; этот модуль о журнале не знает, как combat.ts не знает о
 * boss.ts. Свой выстрел weapons.ts узнаёт через onShot — до попаданий этого
 * выстрела (порядок возникновения, контракт SimEvent).
 *
 * ОТРЯД (ADR-0007): каждая функция получает оперативника аргументом (`p`) —
 * чей «Персей», чей Перегрев, чей выстрел. Снаряд помнит стрелка (shooterId):
 * взрыв через несколько тиков списывает врага тому, кто выстрелил, даже если
 * тот уже погиб. Огонь по своим выключен построением (SQUAD.friendlyFire):
 * лучи, цепочка «Дуги» и взрыв идут только по врагам.
 *
 * СНАРЯД «Шара» В СНАПШОТЕ (ADR-0004 п. 18): Snapshot.projectiles собирает
 * toProjectileSnapshots — id, позиция на тике, высота z (ADR-0008 п. 9) и ключ спрайта; направление,
 * скорость и урон — внутреннее состояние sim. Id снаряда выдаёт состояние
 * Рейда (state.ts, nextProjectileId): растёт на единицу, rng не читает.
 */
import { BODY_HEIGHT_UNITS } from './collision';
import { damageEnemy, firstTargetAlongRay, isEnemyTarget, makeNoise, targetsAlongRay, type HitOptions } from './combat';
import type { EntityState } from './entities';
import { atan2, cos, sin } from './math';
import type { PlayerState } from './player';
import { cellExit, cellOpaqueAt, cellOpaqueSpan, circleAlongRay, lineClear, rayHitCell, withinAimSlope } from './rays';
import type { SimState } from './state';
import { TICK_SEC } from './tick';
import { eyeAt, floorHeightAt, isBlockedCell } from './world';
import { HEIGHT_UNITS_PER_CELL, PITCH_UNITS_PER_SLOPE, type PlayerId, type ProjectileSnapshot } from './types';
import { COMBAT, PERSEUS, PERSEUS_SCHEMES, type SchemeBalance, type SchemeId } from './data/stats';

/** Градус в радиан. */
const DEG_TO_RAD = Math.PI / 180;

/** Схемы — порядок словаря PERSEUS_SCHEMES: по нему идёт пересборка «по кругу». */
const SCHEME_IDS: readonly SchemeId[] = Object.keys(PERSEUS_SCHEMES) as SchemeId[];

/** Стартовая Схема — «Болт», базовая конфигурация канона (ст. 1096). */
const START_SCHEME: SchemeId = 'bolt';

/** Попадание «Персея»: пробитие 15 (канон) и «Персей» — пробивающий снаряд:
 * щит босса ему не помеха ПО [К]-РЫЧАГУ ВИДА ЦЕЛИ — Щит рабов Кукловода
 * (PUPPETEER.shieldPiercedByPerseus, В-3), Аура жара Проповедника
 * (PREACHER.auraPiercedByPerseus, SUMWOLF-302), щит по стражам
 * коллекционера/короля (GUARD_SHIELD.piercedByPerseus, SUMWOLF-341). Здесь —
 * только намерение снаряда; какой рычаг читать, решает combat.ts
 * (shieldPiercedFor) по виду цели. Прежде здесь стояла дизъюнкция трёх
 * рычагов — при false у любого из них результат оставался true, и рычаг был
 * нерабочим (ревью Ф4-2, SUMWOLF-341). */
const PERSEUS_HIT: HitOptions = {
  piercing: PERSEUS.piercing,
  piercesSlaveShield: true,
  painBonusPct: 0,
};

/**
 * Сдвиг спавна «Шара» вперёд по лучу, клеток: снаряд выходит из дула, а не из
 * центра оперативника. Рождённый в позиции стрелка, он первые кадры закрывал
 * до половины вида (находка visuals, SUMWOLF-5). Геометрия представления,
 * не баланс [К]: скорость и урон «Шара» — PERSEUS_SCHEMES.ball.
 *
 * Сдвиг проходится ПЕРВЫМ тиком тем же отрезком из позиции стрелка: цель
 * или стена между стрелком и «дулом» не пропускаются, и взрыв приходится туда
 * же, куда раньше. На снапшоте снаряд впервые виден не ближе сдвига + шага.
 */
const PROJECTILE_SPAWN_OFFSET_CELLS = 0.5;

/**
 * Допуск грани стены, клеток (SUMWOLF-58). Точка встречи со стеной считается как
 * x + dir·reach, где reach — дистанция до грани (cell + 1 − x тем же
 * вычитанием): для осевого выстрела сумма сходится РОВНО к целой грани. По
 * floor такая точка принадлежит клетке СТЕНЫ, а лучи rays.ts (lineClear,
 * rayDistance) стартовую клетку не проверяют — луч из неё стену не видит.
 * Снаряд, вставший на грань, летел сквозь стену, взрыв на грани ранил врага
 * ЗА стеной. Точка на грани относится к стороне, откуда пришли: взрыв
 * отступает вдоль полёта на допуск, снаряд на грани считается встретившим
 * стену. Допуск много больше round-off (1e-15 при x ~ 30 кл) и много меньше
 * любого тела (радиус попадания ≥ 0,2).
 */
const FACE_EPS = 1e-9;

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

/** Снаряд «Шара» в полёте — внутреннее состояние sim; наружу — только toProjectileSnapshots. */
export interface ProjectileState {
  /**
   * Уникальный среди снарядов за Рейд, растёт (контракт ProjectileSnapshot.id).
   * Выдаёт состояние Рейда при запуске; с id сущностей не сравнивается.
   */
  readonly id: number;
  /** Стрелок — номер оперативника в Отряде: «Убито» за взрыв растёт ему. */
  readonly shooterId: PlayerId;
  x: number;
  y: number;
  /**
   * Высота снаряда над базовым полом, клетки (ADR-0008 п. 9): состояние, не
   * производная позиции — над перепадом снаряд сам решает, где он. Стартует
   * на высоте глаз стрелка, дальше меняется только наклоном (slope) за пройденный
   * путь. Единственное поле состояния, уходящее в снапшот (ProjectileSnapshot.z).
   */
  z: number;
  /**
   * Наклон полёта: клеток высоты на клетку пути. К цели — ведёт к её глазу
   * (z = z0 + slope · путь), без цели — 0, горизонтально (ADR-0008 п. 8).
   */
  readonly slope: number;
  readonly dirX: number;
  readonly dirY: number;
  /** Шаг за тик, клеток. */
  readonly speed: number;
  /**
   * Сколько снаряд проходит в текущем тике, клеток: speed, а в тике запуска —
   * больше на PROJECTILE_SPAWN_OFFSET_CELLS (выход из дула). Присваивается при
   * запуске (fireScheme), после первого шага сбрасывается в speed.
   */
  travel: number;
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
 * сбрасывает готовность и перезарядку Схемы: собранное стреляет по готовности,
 * а Схема с пустой обоймой начинает снаряжаться тиком окончания пересборки —
 * без курка (О-19b, stepPerseus).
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
export function coolPerseus(p: PlayerState, ps: PerseusState): void {
  const rest = ps.idleTicks - PERSEUS.coolDelayTicks;
  if (rest >= 0 && rest % PERSEUS.coolIntervalTicks === 0) {
    p.resource = Math.max(0, p.resource - PERSEUS.coolUnits);
  }
  if (ps.jammed && p.resource < PERSEUS.heatReleaseUnits) ps.jammed = false;
}

/** Что сделал активный «Персей» на тике. */
export type PerseusShot = 'none' | 'reload' | 'fired' | 'failed';

/**
 * Тик «Персея»: закончить перезарядку, выстрелить, если курок требует, и
 * отсчитать покой. «Персей» автоматический: зажатый курок держит огонь темпом
 * Схемы. Перезарядка автоматическая, по Схеме (О-19b, спека §4.7): активная
 * Схема с пустой обоймой всегда в перезарядке — выстрел, опустошивший обойму,
 * начинает её тем же тиком (в том числе выстрел-Отказ: Отказ её не отменяет,
 * снаряжение идёт во время Отказа, покой и охлаждение — после перезарядки;
 * сумма времени до выстрела прежняя); Схема, ставшая активной с пустой
 * обоймой без перезарядки (пересборка её сняла; Отказ снят), заряжается без
 * курка, ближайшим тиком. «0 без перезарядки» — честные состояния: Отказ при
 * неопустошённой обойме, пересборка, покой за спиной (другой ствол в руках).
 *
 * `active` false — Оператор с другим стволом в руках: «Персей» не стреляет
 * (перезарядка за спиной уже снята сменой), но покой идёт и шкала остывает.
 *
 * 'failed' — выстрел довёл Перегрев до максимума: Отказ наступает ПОСЛЕ
 * выстрела, снаряд уходит, как в модели спеки (устойчивый урон, П-4).
 *
 * `onShot` — снаряды уходят: weapons.ts записывает событие playerShot. Вызов
 * идёт до fireScheme, то есть прежде попаданий этого выстрела (enemyHit).
 * Не задаётся тому вызову, который стрелять не может («Персей» опущен).
 */
export function stepPerseus(
  s: SimState,
  p: PlayerState,
  ps: PerseusState,
  active: boolean,
  onShot?: (scheme: SchemeId) => void,
): PerseusShot {
  const a = p.arsenal;
  const tick = s.tick;
  const balance = PERSEUS_SCHEMES[ps.scheme];
  let result: PerseusShot = 'none';
  // Покой рвёт только выстрел и перезарядка «Персея» (PERSEUS.coolDelayTicks).
  let busy = false;

  if (active) {
    const pressed = a.triggerPressTick === tick;
    // О-19b (а): активная Схема с пустой обоймой без перезарядки — снаряжение
    // без курка, ДО попытки огня (иначе клик по такой Схеме «съедается» на тик).
    // Покрывает возврат к Схеме после пересборки и снятие Отказа при пустой
    // обойме: покой рвётся, охлаждение — после перезарядки.
    if (!ps.jammed && tick >= ps.reassembleUntilTick && ps.reloadEndTick < 0 && ps.magazine[ps.scheme] === 0) {
      ps.reloadEndTick = tick + balance.reloadTicks;
      result = 'reload';
    }
    const blocked = ps.jammed || tick < a.readyTick || tick < ps.reassembleUntilTick || ps.reloadEndTick >= 0;
    busy = ps.reloadEndTick >= 0;
    if (!blocked && (pressed || a.triggerHeld) && tick >= ps.cooldownUntil) {
      const left = ps.magazine[ps.scheme];
      if (left <= 0) {
        // Страховка: после (а) недостижимо — до попытки огня пустая обойма уже
        // снаряжается. Оставлена, чтобы обойма не ушла в минус при будущих
        // правках порядка.
        ps.reloadEndTick = tick + balance.reloadTicks;
        busy = true;
        result = 'reload';
      } else {
        ps.magazine[ps.scheme] = left - 1;
        ps.cooldownUntil = tick + balance.cooldownTicks;
        onShot?.(ps.scheme);
        fireScheme(s, p, ps.scheme, balance);
        makeNoise(s, p.x, p.y, PERSEUS.noiseRadiusCells);
        // Перегрев — и за промах (канон, ст. 590).
        p.resource += balance.heatUnits;
        if (p.resource >= PERSEUS.heatMaxUnits) {
          failPerseus(p);
          result = 'failed';
        } else {
          result = 'fired';
        }
        // О-19b (б): выстрел опустошил обойму — перезарядка идёт с этого тика,
        // БЕЗ условия «не в Отказе»: выстрел-Отказ («Поток» — каждый Отказ
        // непрерывного огня) её тоже начинает, снятие Отказа — как прежде
        // (coolPerseus), покой — после перезарядки.
        if (ps.magazine[ps.scheme] === 0) ps.reloadEndTick = tick + balance.reloadTicks;
        busy = true;
      }
    }
    // Перезарядка завершилась к СЛЕДУЮЩЕМУ тику и после попытки огня этого:
    // «Персей» готов с тика reloadEndTick, как и прежде, а на границе тика
    // состояние согласовано — перезарядки нет и обойма уже полная (контракт
    // reloadProgress, ADR-0004 п. 20). Тик завершения — уже не перезарядка.
    if (ps.reloadEndTick >= 0 && tick + 1 >= ps.reloadEndTick) {
      ps.reloadEndTick = -1;
      ps.magazine[ps.scheme] = balance.magazine;
    }
  }
  ps.idleTicks = busy ? 1 : ps.idleTicks + 1;
  return result;
}

/** Отказ: «Персей» опущен до охлаждения; урон стрелку не смертелен — HP не ниже 1 (GLOSSARY «Перегрев»). */
function failPerseus(p: PlayerState): void {
  const ps = p.arsenal.perseus;
  if (ps === null) return;
  ps.jammed = true;
  p.hp = Math.max(1, p.hp - PERSEUS.failSelfDamage);
}

/** Выстрел активной Схемы: лучи — мгновенные (спека §4.4 допускает модель луча с трассером), «Шар» — снаряд. */
function fireScheme(s: SimState, p: PlayerState, scheme: SchemeId, balance: SchemeBalance): void {
  const damage = balance.damage[0] ?? 0;
  if (scheme === 'arc') {
    // «Дуга» захватывает цель конусом (spreadDeg — полуширина конуса), без разброса.
    fireArc(s, p, balance);
    return;
  }
  // Один вызов rng на снаряд (спека §3.3): число обращений зависит только от Схемы.
  const u = s.rng();
  const theta = (u - 0.5) * 2 * balance.spreadDeg * DEG_TO_RAD;
  const dirX = cos(p.angle + theta);
  const dirY = sin(p.angle + theta);
  // Центр вертикального конуса — Наклон взгляда тика выстрела (ADR-0010 §В):
  // ассист ВЫ-4 вокруг наклонного луча; деление на 256 точное, pitch 0 —
  // прежнее правило бит в бит (ПР-7).
  const centerSlope = p.pitch / PITCH_UNITS_PER_SLOPE;
  if (scheme === 'ball') {
    // «Шар» — обязательно снаряд (канон): медленный, взрывается при встрече.
    // Старт — из позиции стрелка: снапшот её не покажет, тот же тик его проводит
    // stepProjectiles через сдвиг дула (travel), не пропуская преграды.
    const speed = balance.projectileSpeedPerSec * TICK_SEC;
    // Высота глаз стрелка и наклон к цели (ADR-0008 п. 8–9): цель — первая по
    // лучу полёта той же геометрией, что у хитскана (до стены, в досягаемости
    // уклона [К] ВЫ-4 вокруг Наклона взгляда); наклон — к её глазу. Цели нет —
    // «Шар» летит ПО ВЗГЛЯДУ: slope = p̂ (ADR-0010 §В; прежде — горизонтально,
    // pitch 0 даёт прежнее).
    const reach = Math.sqrt(s.map.width * s.map.width + s.map.height * s.map.height);
    const z0 = eyeAt(s.map, p.x, p.y);
    const aim = firstTargetAlongRay(s, p.x, p.y, dirX, dirY, reach, centerSlope);
    let slope = centerSlope;
    if (aim !== null) {
      const along = circleAlongRay(p.x, p.y, dirX, dirY, reach, aim.x, aim.y, aim.hitRadius);
      if (along > 0) slope = (eyeAt(s.map, aim.x, aim.y) - z0) / along;
    }
    s.projectiles.push({
      id: s.nextProjectileId++,
      shooterId: p.id,
      x: p.x,
      y: p.y,
      z: z0,
      slope,
      dirX,
      dirY,
      speed,
      travel: speed + PROJECTILE_SPAWN_OFFSET_CELLS,
      damage,
      splashCells: balance.splashCells,
      splashEdgePct: balance.splashEdgePct,
    });
    return;
  }
  // «Поток» бьёт первую цель по лучу, «Болт» прошивает насквозь всех до стены.
  // Дальность «Персея» — до первой стены: канонные 500 м (250 кл) длиннее
  // любой карты среза, отдельного [К] нет.
  const range = Math.sqrt(s.map.width * s.map.width + s.map.height * s.map.height);
  if (scheme === 'bolt') {
    for (const target of targetsAlongRay(s, p.x, p.y, dirX, dirY, range, centerSlope)) {
      damageEnemy(s, p, target, damage, PERSEUS_HIT);
    }
    return;
  }
  const first = firstTargetAlongRay(s, p.x, p.y, dirX, dirY, range, centerSlope);
  if (first !== null) damageEnemy(s, p, first, damage, PERSEUS_HIT);
}

/**
 * «Дуга» — дугомет: цепочка до трёх целей. Первую захватывает конус ±spreadDeg
 * вокруг взгляда (ближайшая в конусе с прямой видимостью), следующую ищет
 * звено chainCells от предыдущей — тоже по прямой видимости: стена рвёт цепочку.
 * Урон звеньев — damage[0..2] по порядку.
 *
 * Высота (ADR-0008 п. 7–8): видимость каждого звена — луч от глаза стрелка
 * (звена) к глазу цели по z. Первое звено — прицельное, как хитскан: цель
 * вне досягаемости вертикальной автонаводки [К] ВЫ-4 не берётся (с балкона
 * не бить вниз в упор); центр конуса первого звена — Наклон взгляда p̂
 * (ADR-0010 §В, «прицельное звено „Дуги“» — в списке хитскана). Звенья
 * цепочки — только видимость: разряд идёт от цели к цели, его не «целят»,
 * и они остаются лучами «от глаза к глазу» (ADR-0010 §В).
 */
function fireArc(s: SimState, p: PlayerState, balance: SchemeBalance): void {
  const half = balance.spreadDeg * DEG_TO_RAD;
  const reach = Math.sqrt(s.map.width * s.map.width + s.map.height * s.map.height);
  // Наклон взгляда тика выстрела — центр конуса ПЕРВОГО (прицельного) звена.
  const centerSlope = p.pitch / PITCH_UNITS_PER_SLOPE;
  const struck: EntityState[] = [];
  let fromX = p.x;
  let fromY = p.y;
  for (const damage of balance.damage) {
    const limit = struck.length === 0 ? reach : balance.chainCells;
    const fromZ = eyeAt(s.map, fromX, fromY);
    const aimed = struck.length === 0;
    let target: EntityState | null = null;
    let best = limit;
    for (const e of s.entities) {
      if (!isEnemyTarget(e) || struck.includes(e)) continue;
      const vx = e.x - fromX;
      const vy = e.y - fromY;
      const dist = Math.sqrt(vx * vx + vy * vy);
      if (dist > best) continue;
      if (aimed) {
        const diff = atan2(vy, vx) - p.angle;
        const turned = atan2(sin(diff), cos(diff));
        if (Math.abs(turned) > half) continue;
        if (!withinAimSlope(eyeAt(s.map, e.x, e.y) - fromZ, dist, centerSlope)) continue;
      }
      if (!lineClear(s.map, s.doors, fromX, fromY, e.x, e.y, fromZ)) continue;
      target = e;
      best = dist;
    }
    if (target === null) break;
    struck.push(target);
    damageEnemy(s, p, target, damage, PERSEUS_HIT);
    fromX = target.x;
    fromY = target.y;
  }
}

/**
 * Тик снарядов: шаг по лучу, встреча с целью или стеной — взрыв. Прямое
 * попадание — взрыв в центре цели: это и есть эпицентр (полный урон), соседям
 * дистанция считается от него.
 *
 * Длина шага — travel: в тике запуска она больше на сдвиг дула
 * (PROJECTILE_SPAWN_OFFSET_CELLS), и отрезок идёт из позиции стрелка, так что
 * цель или стена вплотную к оперативнику снимаются тем же тиком, как и до
 * сдвига. Взорвавшийся в тик запуска снаряд в снапшоте не успевает появиться.
 *
 * ГРАНЬ СТЕНЫ (SUMWOLF-58). Точка ровно на грани по floor принадлежит клетке
 * стены, а лучи rays.ts стартовую клетку не проверяют. Отсюда три правила:
 *  - снаряд, стоящий на грани (клетка под ним закрыта), стену уже встретил:
 *    дистанция 0, а не «стены на длине шага нет» — иначе он летел сквозь;
 *  - стена в пределах шага ищется с допуском FACE_EPS (rayHitCell): стена ровно
 *    в конце шага — встречена, взрыв сейчас, снаряд не встаёт на грань в кадре,
 *    чтобы взорваться следующим тиком; дальше step + FACE_EPS стены нет —
 *    снаряд летит и остаётся в открытой клетке;
 *  - эпицентр взрыва о стену, оказавшийся в клетке стены (ровно на грани —
 *    обычный исход осевого выстрела), отступает вдоль полёта на FACE_EPS:
 *    иначе lineClear из клетки стены не видел бы стену между взрывом и врагом
 *    за ней. Взрыв у ближней грани — со стороны стрелка.
 *
 * С ВЫСОТОЙ (ADR-0008 п. 9) те же три правила — по z снаряда: грань — первая
 * клетка, непрозрачная для его высоты (z ≤ пола или ≥ потолка на входе; наклон
 * к цели учитывается — rays.ts, rayHitCell с z и наклоном); тело цели — если
 * интервал z снаряда на отрезке ВНУТРИ круга цели пересекает [пол цели, пол
 * цели + высота тела]; эпицентр взрыва — на высоте снаряда в точке встречи, и
 * лучи взрыва идут от неё к глазу цели. На плоской карте снаряд на 0,5 клетки —
 * внутри любой цели, все грани — стены и двери, как прежде.
 */
export function stepProjectiles(s: SimState): void {
  const projectiles = s.projectiles;
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const shot = projectiles[i];
    if (shot === undefined) continue;
    const step = shot.travel;
    // Снаряд на грани: клетка под ним закрыта, луч из неё стену не видит —
    // стена уже встречена (дистанция 0). Иначе — первая стена в пределах шага
    // (с допуском: стена ровно в конце шага — тоже встречена, снаряд не встаёт
    // на грань). rayHitCell, а не rayDistance: null — стены нет, дистанция
    // ровно step означала бы и «нет стены», и «стена на шаге».
    // По высоте (ADR-0008 п. 9) стартовая клетка проверяется отдельно — луч её
    // пропускает: отрезок шага по ней (до её границы) в z снаряда уходит в пол
    // или потолок — грань встречена здесь, дистанция 0 (иначе снаряд, вошедший
    // в клетку на допустимой высоте, проскачивал бы пол середине клетки).
    const cellX = Math.floor(shot.x);
    const cellY = Math.floor(shot.y);
    const span = Math.min(step, cellExit(shot.x, shot.y, shot.dirX, shot.dirY));
    const zEnd = shot.z + shot.slope * span;
    const endX = shot.x + shot.dirX * span;
    const endY = shot.y + shot.dirY * span;
    const onFace =
      isBlockedCell(s.map, cellX, cellY, s.doors) ||
      // Концы отрезка клетки — та же пара точка/высота: на рампе пол сравнивается
      // по концам (rays.ts cellOpaqueSpan, ADR-0011 §Б.3).
      cellOpaqueSpan(s.map, s.doors, cellX, cellY, shot.z, zEnd, shot.x, shot.y, endX, endY);
    const hit = onFace ? null : rayHitCell(s.map, s.doors, shot.x, shot.y, shot.dirX, shot.dirY, step + FACE_EPS, shot.z, shot.slope);
    const wallReached = onFace || hit !== null;
    let reach = onFace ? 0 : hit === null ? step : hit.dist;
    let target: EntityState | null = null;
    for (const e of s.entities) {
      if (!isEnemyTarget(e)) continue;
      const enter = segmentHitsCircle(shot.x, shot.y, shot.dirX, shot.dirY, reach, e.x, e.y, e.hitRadius);
      if (enter < 0 || enter >= reach) continue;
      // Тело цели по высоте — ИНТЕРВАЛОМ: z снаряда на отрезке внутри круга цели
      // (от входа до выхода из круга, не дальше грани или конца шага) должен
      // пересечь [пол цели, пол цели + рост]. Пол цели — непрерывный (на рампе
      // ADR-0011 §Б.3); точки входа мало: наклонный снаряд входил в круг над
      // головой и опускался в тело внутри него.
      const floor = floorHeightAt(s.map, e.x, e.y);
      const zA = (shot.z + shot.slope * enter) * HEIGHT_UNITS_PER_CELL;
      const zB = (shot.z + shot.slope * Math.min(circleExit, reach)) * HEIGHT_UNITS_PER_CELL;
      const zLo = zA < zB ? zA : zB;
      const zHi = zA < zB ? zB : zA;
      if (zHi < floor || zLo > floor + BODY_HEIGHT_UNITS) continue;
      reach = enter;
      target = e;
    }
    if (target === null && !wallReached) {
      // Ни цели, ни стены на длине шага: снаряд летит дальше.
      shot.x += shot.dirX * step;
      shot.y += shot.dirY * step;
      shot.z += shot.slope * step;
      shot.travel = shot.speed;
      continue;
    }
    // Стрелок всегда на месте (shooterId = p.id, players[i].id === i, состав не
    // меняется, погибший остаётся — state.ts); guard нужен только tsc
    // (noUncheckedIndexedAccess). Но и здесь снаряд вырезается: иначе он висел
    // бы в полёте вечно — призрак «Шара» в каждом снапшоте. Без взрыва и урона.
    const shooter = s.players[shot.shooterId];
    if (shooter === undefined) {
      projectiles.splice(i, 1);
      continue;
    }
    const zHit = shot.z + shot.slope * reach;
    if (target !== null) {
      explode(s, shooter, target.x, target.y, zHit, shot);
    } else {
      let ex = shot.x + shot.dirX * reach;
      let ey = shot.y + shot.dirY * reach;
      // Клетка непрозрачна для снаряда на его высоте — стена, дверь, пол или
      // потолок: точка на грани относится к стороне, откуда пришли.
      if (cellOpaqueAt(s.map, s.doors, Math.floor(ex), Math.floor(ey), zHit, ex, ey)) {
        ex -= shot.dirX * FACE_EPS;
        ey -= shot.dirY * FACE_EPS;
      }
      explode(s, shooter, ex, ey, zHit, shot);
    }
    projectiles.splice(i, 1);
  }
}

/**
 * Выход снаряда из круга цели — параметр вдоль отрезка, к последнему вызову
 * segmentHitsCircle, вернувшему вход ≥ 0. Общий буфер без аллокаций (как
 * `blocking` в ai.ts): читает stepProjectiles тем же проходом, второй
 * величины из геометрии круга без объекта на вызов.
 */
let circleExit = 0;

/**
 * Расстояние вдоль отрезка (x, y) → (x + dx·len, y + dy·len), на котором снаряд
 * впервые касается круга цели; -1 — отрезок круг не задевает. Направление —
 * единичный вектор. Точка касания — вход в круг, а не его центр: снаряд не
 * пролетает сквозь фигуру. Выход из круга — в `circleExit`.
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
  circleExit = along + reach;
  // Цель за спиной либо дальше конца шага.
  if (along + reach < 0 || enter > len) return -1;
  return Math.max(0, enter);
}

/**
 * Взрыв «Шара»: все враги в радиусе, стена закрывает, как от луча. Союзников нет в списке целей — огонь по своим выключен.
 * Луч взрыва идёт от эпицентра на высоте `z` (клетки) к глазу врага: пол и
 * потолок закрывают по правилу луча (ADR-0008 п. 7) — взрыв под балконом не
 * ранит стоящего на нём, взрыв в высоком зале — ранит и снизу, и сверху.
 */
function explode(s: SimState, shooter: PlayerState, x: number, y: number, z: number, shot: ProjectileState): void {
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > shot.splashCells) continue;
    if (!lineClear(s.map, s.doors, x, y, e.x, e.y, z, eyeAt(s.map, e.x, e.y))) continue;
    damageEnemy(s, shooter, e, splashDamage(shot.damage, shot.splashCells, shot.splashEdgePct, distance), PERSEUS_HIT);
  }
}

/** Урон «Шара» по дистанции: в эпицентре — весь, к краю радиуса спадает до splashEdgePct (спека §4.4). */
function splashDamage(damage: number, splashCells: number, edgePct: number, distance: number): number {
  const lost = Math.floor(((100 - edgePct) * distance) / splashCells);
  return Math.max(COMBAT.minDamage, Math.floor((damage * (100 - lost)) / 100));
}

/** Поля блока Оператора в снапшоте (контракт types.ts): выдаются только у Оператора и вместе. */
export interface PerseusSnapshotFields {
  readonly schemeId: SchemeId;
  readonly perseusJammed: boolean;
  readonly schemeProgress?: number;
  /** Ход перезарядки «Персея» 0..1 (PlayerSnapshot.reloadProgress); поля нет — он не перезаряжается. */
  readonly reloadProgress?: number;
}

/** Canonical-ключ спрайта «Шара» (объявляет src/assets/sprites.ts; префикс `projectile:` — контракт ProjectileSnapshot). */
export const BALL_SPRITE_KEY = 'projectile:ball';

/**
 * Снаряды в снапшот (Snapshot.projectiles, контракт types.ts): новые объекты
 * на каждый кадр, только данные для кадра — id, позиция на тике, высота и ключ
 * спрайта. Порядок — как в полёте, по возрастанию id. В воздухе пусто — пустой
 * список. z — высота снаряда над базовым полом, клетки (ADR-0008 п. 9): на
 * плоской карте ровно eyeHeightUnits / 16 = 0,5 — то же число, что хеш
 * подставляет за отсутствие (hash.ts, правило стабильности).
 */
export function toProjectileSnapshots(shots: readonly ProjectileState[]): ProjectileSnapshot[] {
  return shots.map((shot) => ({ id: shot.id, x: shot.x, y: shot.y, z: shot.z, spriteKey: BALL_SPRITE_KEY }));
}

/**
 * schemeProgress — ход пересборки 0..1, только пока она идёт: поля нет —
 * «Персей» собран. reloadProgress — ход перезарядки 0..1 (ADR-0004 п. 20), по
 * тому же правилу, что у стволов Арсенала (arsenal.ts): растёт от 0 и единицы
 * не достигает — тик завершения уже не перезарядка (stepPerseus).
 */
export function perseusSnapshotFields(ps: PerseusState, tick: number): PerseusSnapshotFields {
  // Черновик с теми же полями, но записываемыми: необязательные поля sim
  // выставляет по условию.
  const fields: { -readonly [K in keyof PerseusSnapshotFields]: PerseusSnapshotFields[K] } = {
    schemeId: ps.scheme,
    perseusJammed: ps.jammed,
  };
  const left = ps.reassembleUntilTick - tick;
  if (left > 0) fields.schemeProgress = 1 - left / PERSEUS.schemeSwitchTicks;
  // Пересборка снимает перезарядку (nextScheme), так что идёт она всегда на одной Схеме.
  const reloadTicks = PERSEUS_SCHEMES[ps.scheme].reloadTicks;
  if (ps.reloadEndTick >= 0 && reloadTicks > 0) {
    fields.reloadProgress = 1 - (ps.reloadEndTick - tick) / reloadTicks;
  }
  return fields;
}
