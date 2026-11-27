/**
 * ИИ врагов Рейда (SUMWOLF-10): рейдер, солдат, кукла, Кукловод.
 *
 * Заменяет заглушку-блуждание: теперь у врага есть восприятие, тревога и
 * атака. Числа — [К] из data/stats.ts (ENEMIES, COMBAT, PUPPETEER, PLAYER),
 * поведение — словами спеки баланса §6.1:
 *  - РЕЙДЕР сближается; при прямой видимости до 11 кл стреляет с остановкой
 *    на замах; в радиусе 1,2 кл бьёт в ближнем бою.
 *  - СОЛДАТ держит 6–12 кл, стреляет очередями, после очереди смещается вбок.
 *  - КУКЛА в ожидании лежит, поднимается по приказу волны или когда оперативник
 *    подходит на 3 кл (boss.ts), затем бежит и бьёт в ближнем бою.
 *  - КУКЛОВОД бьёт на расстоянии психическим ударом только при зрительном
 *    контакте (укрытие защищает), пока [К] PUPPETEER.psychicNeedsLineOfSight;
 *    без контакта надвигается.
 *
 * СОСТОЯНИЯ (AiMode): patrol — патруль/ожидание, не насторожен; chase —
 * насторожен и знает, где оперативник; search — потерял из виду и ищет
 * COMBAT.enemySearchTicks у последней известной позиции, затем патруль.
 * «Насторожен» в снапшоте (alerted) — chase и search.
 *
 * ТРЕВОГА (ALARM, спека баланса §6.5). Заметить — своими глазами: дальность
 * и поле зрения из ENEMIES, прямая видимость (rays.ts; стены и закрытые
 * двери закрывают). Поле зрения — по состоянию: патруль fovDeg (первое
 * обнаружение), погоня и поиск alertFovDeg (сзади остаётся слепой сектор).
 * Услышать — крик того, кто видит своими глазами, и шум выстрела (combat.ts):
 * оба приходят с задержкой COMBAT.hearingDelayTicks и дают «известную
 * позицию». Реакция: от обнаружения до первого замаха — ENEMIES.reactionTicks.
 *
 * ИЗВЕСТНАЯ ПОЗИЦИЯ. Пока враг не видит оперативника, он не читает его
 * истинную позицию: идёт и смотрит на ту точку, где оперативника видели
 * в последний раз (knownX, knownY). Иначе услышавший разворачивался бы к
 * невидимому оперативнику за спиной — и сектор alertFovDeg не работал бы.
 *
 * МИР ГЛАЗАМИ ВРАГА (ctx.blockers — SimState.blockers, fields.ts): закрытые
 * двери и Силовые поля Инженера. Для движения, взгляда и лучей врага поле —
 * стена: он его не обходит телом, не видит сквозь него и бьёт в него. Сам
 * взгляд подаёт state.ts (lineOfSightToPlayer). Удар в поле не пропадает
 * бесследно: поле его поглощает (absorbByFieldCell, combat.ts damagePlayer).
 *
 * АУРА ХРАМОВНИКА (ctx.enemySpeedPct / enemyWindupPct, abilities.ts): в её
 * радиусе враги медленнее, и замах у них длиннее. Множитель спрашивается на
 * каждом тике по клетке врага: вошёл в Ауру — телеграф тянется, вышел —
 * сокращается. Кадр атаки следует за длинным замахом.
 *
 * ПОВОДОК КУКЛОВОДА (PUPPETEER.leashRadiusCells): цель шага — известная
 * позиция, ограниченная кругом поводка вокруг поста (точка спавна), и в
 * погоне, и в поиске. Когда удар достаёт, Кукловод стоит и бьёт.
 *
 * АТАКА — [game]-ПЛЕЙСХОЛДЕР дальней боя (SUMWOLF-5 заменит полноценной
 * боевой системой): замах (телеграф, враг стоит) → снаряд(ы) мгновенным лучом
 * с разбросом atk.spreadDeg → восстановление. Попадание — модель спеки §3.3:
 * перпендикуляр от центра оперативника до луча не больше PLAYER.hitRadius,
 * луч обрывается о стену. Один вызов rng на снаряд (детерминизм, ADR-0002).
 * Замах, прерванный укрытием, впустую уходит в восстановление.
 * Дошедший удар ИИ передаёт combat.ts вместе со своей позицией (hitPlayer):
 * событие playerHit называет точку, откуда пришла атака (ADR-0004 п. 19).
 *
 * ОГНЕВАЯ ДИСЦИПЛИНА РЯДОВЫХ ([К] ENEMY_FIRE и ENEMIES[kind].maxShooters;
 * спека баланса §6.5, п. 9–10; SUMWOLF-90). Дальняя атака — не толпа:
 *  - СОЮЗНИК НА ЛИНИИ ОГНЯ: враг не начинает замах и срывает начатый, если между
 *    ним и оперативником стоит живой союзник (силуэт hitRadius) — тело союзника
 *    для выстрела то же, что укрытие;
 *  - ОЧЕРЕДЬ СТРЕЛКОВ: одновременно ведут дальний бой не более maxShooters
 *    ближних рядовых своего вида; начатую атаку очередь не прерывает.
 * Иначе 7 рейдеров у двери казарм стреляли сквозь друг друга залпом.
 * Ближний бой и психический удар Кукловода — вне правил: стая кукол остаётся
 * стаей (В-2), рабы не закрывают хозяина от удара по разуму. Огня по своим
 * нет: снаряд в союзника не попадает — враг просто не стреляет.
 *
 * ПУТЬ. Прямая проходима для тела — враг идёт напрямую; иначе шагает по полю
 * пути (path.ts). Тела союзников поле не учитывает — их обходит скольжение и
 * шаг вбок (advance).
 *
 * ПОРЯДОК ВНУТРИ ТИКА фиксирован: боль → отложенная тревога → восприятие →
 * смена состояния → фазы атаки → новый замах (начав, враг стоит) → шаг →
 * анимация. Число обращений к rng зависит только от состояния врага.
 */
import type { MapSnapshot } from './types';
import type { Body } from './collision';
import { isWalkableLine, slide } from './collision';
import type { Rng } from './rng';
import type { CellBlocks } from './world';
import { circleAlongRay, lineClear, rayHitCell, rayHitsCircle } from './rays';
import { startAnim } from './anim';
import { TICK_SEC } from './tick';
import { ALARM, COMBAT, ENEMY_FIRE, ENEMY_PATROL, PLAYER, PUPPETEER, SOLDIER, type AttackBalance } from './data/stats';
import { STEP_NONE, stepDx, stepDy } from './path';
import type { EntityState } from './entities';

/** Градус в радиан. */
const DEG_TO_RAD = Math.PI / 180;

/** Полный круг зрения, градусы. */
const FULL_FOV_DEG = 360;

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;

export type AiMode = 'patrol' | 'chase' | 'search';

type WanderMode = 'stand' | 'walk';

/** Патруль-блуждание: попеременно стоит и идёт в случайном направлении. */
export interface WanderState {
  mode: WanderMode;
  /** Направление шага, радианы; имеет смысл только в режиме walk. */
  heading: number;
  /** Тиков до следующего решения. */
  ticksLeft: number;
}

/** Атака врага в ходу: замах (телеграф) и восстановление. */
export interface AttackState {
  kind: 'melee' | 'ranged';
  /** Баланс атаки (урон, замах, восстановление, очередь, разброс, дальность). */
  readonly atk: AttackBalance;
  phase: 'windup' | 'recover';
  /**
   * Тик начала замаха. Длительность замаха — [К] врага с множителем Ауры, и
   * множитель читается каждый тик: конец замаха считается от начала, а не
   * копится.
   */
  readonly startTick: number;
  /** Тик конца текущей фазы. */
  untilTick: number;
  /** Осталось снарядов очереди и тик следующего. */
  shotsLeft: number;
  nextShotTick: number;
}

/** Смещение солдата вбок после очереди. */
export interface StrafeState {
  /** Куда идти: единичный вектор, перпендикуляр к направлению на оперативника. */
  readonly dirX: number;
  readonly dirY: number;
  /** Осталось клеток. */
  left: number;
}

/** Состояние ИИ одного врага; живёт, пока жив враг. */
export interface AiState {
  mode: AiMode;
  /** Патруль: блуждание. */
  wander: WanderState;
  /** Видит оперативника на этом тике — своими глазами или чужими (linkedSight). */
  seesPlayer: boolean;
  /** Видит чужими глазами: Кукловод — глазами кукол (boss.ts). */
  linkedSight: boolean;
  /** Есть известная позиция оперативника. */
  knowsPlayer: boolean;
  knownX: number;
  knownY: number;
  /** Тик настороженности: с него отсчитывается реакция (до первого замаха). */
  alertTick: number;
  /** Поиск: до этого тика, затем патруль. */
  searchUntilTick: number;
  /** Отложенная тревога: тик срабатывания; < 0 — тревоги нет. */
  wakeTick: number;
  /** Позиция, к которой ведёт отложенная тревога. */
  wakeX: number;
  wakeY: number;
  /** Атака в ходу; null — враг не атакует. */
  attack: AttackState | null;
  /** Боль (флинч): до этого тика враг стоит, замах сброшен. */
  painUntilTick: number;
  /** Смещение солдата вбок; null — не смещается. */
  strafe: StrafeState | null;
}

/** Новое состояние: не насторожен, патруль решает с первого тика. */
export function createAiState(): AiState {
  return {
    mode: 'patrol',
    wander: { mode: 'stand', heading: 0, ticksLeft: 0 },
    seesPlayer: false,
    linkedSight: false,
    knowsPlayer: false,
    knownX: 0,
    knownY: 0,
    alertTick: 0,
    searchUntilTick: 0,
    wakeTick: -1,
    wakeX: 0,
    wakeY: 0,
    attack: null,
    painUntilTick: 0,
    strafe: null,
  };
}

/**
 * Мир, в котором враг принимает решения, — минимальный интерфейс, который
 * ему даёт sim (state.ts). ai.ts ничего не знает об оперативнике, уроне и
 * списке врагов: всё нужное — вопросы к контексту.
 *
 * Это мир ГЛАЗАМИ ВРАГА: преграды здесь — закрытые двери и Силовые поля
 * Инженера. Оперативнику те же поля прозрачны, поэтому он и его оружие читают
 * другой список (SimState.doors).
 */
export interface AiContext {
  readonly tick: number;
  readonly map: MapSnapshot;
  /**
   * Ячейки, закрытые для врага: двери (пока не открыты) и Силовые поля. null —
   * преград нет (юнит-проверки без дверей). Движение, путь, взгляд и лучи
   * врага читают только его.
   */
  readonly blockers: CellBlocks | null;
  readonly solids: readonly Body[];
  /**
   * Живые враги тика — все, кроме оперативника (те же тела, что в solids).
   * Читают правила огневой дисциплины: союзник на линии огня и очередь стрелков.
   */
  readonly enemies: readonly EntityState[];
  readonly playerX: number;
  readonly playerY: number;
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  readonly rng: Rng;
  /** Дальность обнаружения оперативника, % от дальности зрения врага (И-10: Разведчик — 50). */
  readonly playerDetectionPct: number;
  /**
   * Пост Кукловода — точка его спавна: от неё считается поводок
   * (PUPPETEER.leashRadiusCells). null — Кукловода в Рейде нет.
   */
  readonly puppeteerPost: { readonly x: number; readonly y: number } | null;
  /** Луч от (x, y) до оперативника свободен: ни стены, ни закрытой двери. */
  lineOfSightToPlayer(x: number, y: number): boolean;
  /** Направление шага из клетки (cx, cy) к клетке цели (tx, ty): 0..3 из path.ts; STEP_NONE — пути нет. */
  nextStep(cx: number, cy: number, tx: number, ty: number): number;
  /**
   * Атака врага достала оперативника — урон (combat.ts). (fromX, fromY) —
   * центр атакующего на тике удара: событие playerHit несёт точку мира,
   * откуда пришла атака (ADR-0004 п. 19). `psychic` — психический удар
   * Кукловода: его Аура Храмовника принимает иначе, чем удар клинка или пули.
   */
  hitPlayer(damage: number, ignoresArmor: boolean, fromX: number, fromY: number, psychic: boolean): void;
  /**
   * Луч атаки упёрся в препятствие в клетке (cx, cy). Если там Силовое поле —
   * оно поглощает атаку (true); стена атаку не считает (false).
   */
  absorbByFieldCell(cx: number, cy: number): boolean;
  /** Скорость врага в точке (x, y), % от его скорости вида: 100, в Ауре Храмовника — меньше. */
  enemySpeedPct(x: number, y: number): number;
  /** Длительность замаха врага в точке (x, y), % от [К] его атаки: 100, в Ауре Храмовника — больше. */
  enemyWindupPct(x: number, y: number): number;
  /** Враг насторожился и окликает союзников (combat.ts: физика крика). Зовёт ai.ts — только зрящий. */
  raiseAlarm(source: EntityState): void;
}

/** Равновероятное целое в [min, max]. */
function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Дистанция центр — центр. */
function distance(x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Запланировать тревогу: враг услышит её на тике `wakeTick` и пойдёт к (x, y).
 * Более ранняя тревога не откладывается поздней.
 */
export function scheduleWake(ai: AiState, wakeTick: number, x: number, y: number): void {
  if (ai.wakeTick >= 0 && ai.wakeTick <= wakeTick) return;
  ai.wakeTick = wakeTick;
  ai.wakeX = x;
  ai.wakeY = y;
}

/**
 * Насторожить врага известной позицией оперативника. Первый переход из патруля
 * запускает отсчёт реакции; уже настороженный лишь узнаёт позицию поновее.
 *
 * `bySight` — повод тревоги: true — увидел своими глазами, false — услышал
 * (крик или шум). Кричит союзникам только зрящий, один раз — при первом
 * обнаружении (ALARM.shoutOnlyOnSight): услышавший не передаёт тревогу дальше,
 * иначе один контакт поднимал бы всех рядовых Рейда через стены и замки.
 */
function wakeUp(e: EntityState, ai: AiState, ctx: AiContext, x: number, y: number, bySight: boolean): void {
  ai.knownX = x;
  ai.knownY = y;
  ai.knowsPlayer = true;
  if (ai.mode === 'patrol') {
    ai.alertTick = ctx.tick;
    if (bySight || !ALARM.shoutOnlyOnSight) ctx.raiseAlarm(e);
  }
  ai.mode = 'chase';
}

/**
 * Тревога от урона — без крика: раненый узнаёт позицию оперативника и
 * вступает в бой (ALARM.painAlertsWithoutShout, спека §6.5, п. 3). Реакция
 * отсчитывается с удара, если враг был в патруле. Отложенная тревога
 * снимается: услышанное до удара устарело. Крика нет — крик только по зрению,
 * поэтому бесшумное оружие снимает одиночку, а не группу.
 *
 * Вызывают combat.ts (рядовые) и boss.ts (Кукловод — от своего ранения, от
 * ранения и от гибели куклы: alertLairOnPuppetHit).
 */
export function alertByPain(e: EntityState, ai: AiState, tick: number, x: number, y: number): void {
  ai.wakeTick = -1;
  ai.knownX = x;
  ai.knownY = y;
  ai.knowsPlayer = true;
  if (ai.mode === 'patrol') ai.alertTick = tick;
  ai.mode = 'chase';
  e.alerted = true;
}

/**
 * Видит ли враг оперативника СВОИМИ глазами: дальность (с поправкой класса
 * оперативника), свободный луч и поле зрения. Чужие глаза (linkedSight) здесь
 * не учитываются — их прибавляет восприятие в stepEnemy и boss.ts.
 *
 * Поле зрения зависит от состояния (спека §6.5, п. 4): в патруле — fovDeg
 * (первое обнаружение), в погоне и поиске — alertFovDeg. Настороженный видит
 * вперёд и по бокам, но сзади остаётся слепой сектор: обход после тревоги
 * возможен (канон не обещает врагу всеведения — смена позиции даёт шанс
 * остаться незамеченным, ст. 481, 497). Выход оперативника из сектора — та же
 * потеря видимости, что уход за укрытие.
 *
 * Сектор при alertFovDeg < 360° работает только вместе с правилом «взгляд
 * следует известной позиции» (moveByMode, stepSoldier): читай враг истинную
 * позицию оперативника для поворота — он «видел» бы и за спиной.
 */
export function seesPlayerHimself(e: EntityState, ctx: AiContext, alerted = false): boolean {
  if (e.enemy === null) return false;
  const dx = ctx.playerX - e.x;
  const dy = ctx.playerY - e.y;
  // И-10: Разведчика замечают с половины дальности (SCOUT.detectionPct).
  const range = (e.enemy.sightRangeCells * ctx.playerDetectionPct) / 100;
  if (dx * dx + dy * dy > range * range) return false;
  const fovDeg = alerted ? e.enemy.alertFovDeg : e.enemy.fovDeg;
  if (fovDeg < FULL_FOV_DEG) {
    const diff = Math.atan2(dy, dx) - e.angle;
    const half = (fovDeg * DEG_TO_RAD) / 2;
    const turned = Math.atan2(Math.sin(diff), Math.cos(diff));
    if (turned > half || turned < -half) return false;
  }
  return ctx.lineOfSightToPlayer(e.x, e.y);
}

/** Восприятие тика: свои глаза или чужие (Кукловод видит глазами кукол). */
function perceive(ai: AiState, seesHimself: boolean): void {
  ai.seesPlayer = ai.linkedSight || seesHimself;
}

/**
 * Дальней атаке этого врага нужна прямая видимость оперативника: пуля рейдера
 * и солдата обрывается о стену. Психическому удару Кукловода — только пока
 * [К] PUPPETEER.psychicNeedsLineOfSight (В-1: укрытие защищает); с флагом false
 * удар достаёт и из-за укрытия. ВСЕ проверки видимости дальней атаки (замах,
 * срыв, выстрел, «стоять и бить») идут через эти две функции — иначе флаг
 * читался бы в одном месте и был зашит в остальных. Союзники здесь не учтены:
 * для рядовых их прибавляет rangedLaneClear.
 */
function rangedNeedsLineOfSight(e: EntityState): boolean {
  return e.kind !== 'puppeteer' || PUPPETEER.psychicNeedsLineOfSight;
}

/** Путь дальней атаки до оперативника свободен от МИРА: видимость есть либо удару не нужна. */
function rangedSightClear(e: EntityState, ctx: AiContext): boolean {
  return !rangedNeedsLineOfSight(e) || ctx.lineOfSightToPlayer(e.x, e.y);
}

// ─────────────────────────────────────────────────────────────────────────────
// Огневая дисциплина рядовых (спека баланса §6.5, п. 9–10; [К] ENEMY_FIRE и
// ENEMIES[kind].maxShooters — SUMWOLF-90)
// ─────────────────────────────────────────────────────────────────────────────

/** Рядовой с дальней атакой: рейдер и солдат. Кукла бьёт только в ближнем бою, Кукловод — психическим ударом. */
function isGunner(e: EntityState): boolean {
  return e.kind === 'raider' || e.kind === 'soldier';
}

/**
 * Союзник на линии огня: отрезок от врага до центра оперативника задевает
 * силуэт живого союзника раньше цели. Силуэт — hitRadius союзника, тот же круг,
 * что ловят пули оперативника: выстрели навстречу — попал бы в своего. Лежащая
 * кукла (ожидание) луч не перехватывает.
 */
function allyOnAimLine(e: EntityState, ctx: AiContext): boolean {
  const vx = ctx.playerX - e.x;
  const vy = ctx.playerY - e.y;
  const len = Math.sqrt(vx * vx + vy * vy);
  if (len === 0) return false;
  const dx = vx / len;
  const dy = vy / len;
  for (const other of ctx.enemies) {
    if (other === e || other.puppetState === 'dormant') continue;
    const along = circleAlongRay(e.x, e.y, dx, dy, len, other.x, other.y, other.hitRadius);
    if (along >= 0) return true;
  }
  return false;
}

/**
 * Путь дальней атаки свободен: мир (rangedSightClear) и — для рядовых, пока
 * [К] ENEMY_FIRE.allyBlocksLineOfFire — союзники на линии огня. Все проверки
 * дальней атаки рядовых (начало замаха, срыв, выстрел) идут через неё.
 */
function rangedLaneClear(e: EntityState, ctx: AiContext): boolean {
  if (ENEMY_FIRE.allyBlocksLineOfFire && isGunner(e) && allyOnAimLine(e, ctx)) return false;
  return rangedSightClear(e, ctx);
}

/** Может ли рядовой сейчас начать дальнюю атаку: видит оперативника, тот в дальности, линия огня свободна. */
function rangedAble(e: EntityState, ctx: AiContext): boolean {
  const ai = e.ai;
  const ranged = e.enemy === null ? null : e.enemy.ranged;
  return (
    ranged !== null && ai !== null && ai.seesPlayer &&
    distance(e.x, e.y, ctx.playerX, ctx.playerY) <= ranged.rangeCells && rangedLaneClear(e, ctx)
  );
}

/** Ведёт ли рядовой дальнюю атаку в этом тике — замах, очередь или восстановление после них: место в очереди занято. */
function holdsFireTurn(e: EntityState): boolean {
  const attack = e.ai === null ? null : e.ai.attack;
  return attack !== null && attack.kind === 'ranged';
}

/**
 * Очередь стрелков ([К] ENEMIES[kind].maxShooters): враг вправе НАЧАТЬ дальнюю
 * атаку, если в очереди своего вида есть место — среди прочих рядовых того же
 * вида не больше maxShooters − 1 тех, кто атакует сейчас или может атаковать и
 * стоит к оперативнику ближе (при равенстве — меньший id). Начатую атаку
 * очередь не прерывает. Решение читает состояние тика и не пишет в него;
 * сущности шагают по возрастанию id, так что тот же сид и те же команды дают
 * ту же очередь (ADR-0002).
 */
function fireTurn(e: EntityState, ctx: AiContext): boolean {
  const cap = e.enemy === null ? 0 : e.enemy.maxShooters;
  if (cap <= 0 || !isGunner(e)) return true;
  const mine = distance(e.x, e.y, ctx.playerX, ctx.playerY);
  let ahead = 0;
  for (const other of ctx.enemies) {
    if (other === e || other.kind !== e.kind) continue;
    const firing = holdsFireTurn(other);
    if (!firing && !rangedAble(other, ctx)) continue;
    const d = distance(other.x, other.y, ctx.playerX, ctx.playerY);
    if (firing || d < mine || (d === mine && other.id < e.id)) ahead++;
  }
  return ahead < cap;
}

/**
 * Доля шага, ниже которой сдвиг считается «упёрся», а не «идёт»: прижимаясь к
 * союзнику, враг ползёт вдоль него на доли процента шага. [game]-эвристика
 * представления, не баланс [К].
 */
const WALK_MIN_FRACTION = 0.25;

/** Итог шага тела: идёт, скользит вдоль препятствия по одной оси или упёрся. */
type StepResult = 'moved' | 'slidX' | 'slidY' | 'blocked';

/** Сдвиг по результату slide(): ось, по которой тело реально пошло. */
function classify(e: EntityState, x0: number, y0: number): StepResult {
  const mx = e.x !== x0;
  const my = e.y !== y0;
  if (mx && my) return 'moved';
  return mx ? 'slidX' : 'slidY';
}

/** Пробный шаг: null — тело прошло меньше четверти шага, и позиция возвращена. */
function tryStep(e: EntityState, ctx: AiContext, dirX: number, dirY: number, x0: number, y0: number, step: number): StepResult | null {
  slide(e, dirX * step, dirY * step, ctx.map, ctx.solids, ctx.blockers);
  const travelled = Math.sqrt((e.x - x0) * (e.x - x0) + (e.y - y0) * (e.y - y0));
  if (travelled < step * WALK_MIN_FRACTION) {
    e.x = x0;
    e.y = y0;
    return null;
  }
  return classify(e, x0, y0);
}

/**
 * Шаг тела за тик, клеток: скорость вида × множитель Ауры Храмовника в клетке
 * тела. Без Ауры арифметика прежняя, бит в бит: (speed × 100) / 100 не обязано
 * равняться speed.
 */
function stepLength(e: EntityState, ctx: AiContext): number {
  const pct = ctx.enemySpeedPct(e.x, e.y);
  return pct === 100 ? e.speed * TICK_SEC : ((e.speed * pct) / 100) * TICK_SEC;
}

/**
 * Шаг тела в направлении (единичный вектор dirX, dirY). Упёршемуся скольжение
 * всё равно двигает вдоль препятствия на доли шага — такая поза не ходьба, а
 * стояние: сдвиг меньше четверти шага ВОЗВРАЩАЕТСЯ. Поэтому «walk ⇔ сдвинулся»
 * выполняется точно.
 *
 * Упёршись, тело не застывает, а соскользняет ВДОЛЬ препятствия: шаг боком
 * (сначала слева от направления, потом справа) — так оно огибает простенок,
 * угол и союзника. Без этого идущий напрямую мог навсегда застыть у угла стены:
 * шаг по одной оси заблокирован, по другой — крупицы. В теснине, где боком
 * тоже стена, тело остаётся на месте.
 */
function advance(e: EntityState, ctx: AiContext, dirX: number, dirY: number): StepResult {
  const step = stepLength(e, ctx);
  if (step <= 0) return 'blocked';
  const x0 = e.x;
  const y0 = e.y;
  const head = tryStep(e, ctx, dirX, dirY, x0, y0, step);
  if (head !== null) return head;
  // Боком: поворот направления на +90° (влево), затем на −90° (вправо).
  for (let side = 1; side >= -1; side -= 2) {
    const along = tryStep(e, ctx, -dirY * side, dirX * side, x0, y0, step);
    if (along !== null) {
      e.angle = Math.atan2(dirX * side, -dirY * side);
      return along;
    }
  }
  return 'blocked';
}

/** Шаг врага в направлении (dx, dy); true — идёт. Смотрит туда же и упёршийся. */
function stepToward(e: EntityState, ctx: AiContext, dx: number, dy: number): boolean {
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return false;
  e.angle = Math.atan2(dy, dx);
  return advance(e, ctx, dx / len, dy / len) !== 'blocked';
}

/**
 * Ближе этой дистанции до цели взгляд на неё не поворачивается: направление
 * на почти нулевой вектор — шум округления, и без этого враг дёргал бы
 * взглядом тик в тик, «сканируя» всё вокруг на 360° (спека §6.5, п. 6).
 * Порог представления, не баланс [К].
 */
const GAZE_FREEZE_CELLS = 0.1;

/**
 * Смотреть на цель (dx, dy) — вплотную к ней взгляд замирает. Враг, который
 * не видит оперативника, смотрит на ИЗВЕСТНУЮ позицию: пока цель не в секторе
 * alertFovDeg, она для него невидима, и повернуться к ней раньше он не может.
 */
function faceTarget(e: EntityState, dx: number, dy: number): void {
  if (dx * dx + dy * dy >= GAZE_FREEZE_CELLS * GAZE_FREEZE_CELLS) e.angle = Math.atan2(dy, dx);
}

/**
 * Идти к цели (tx, ty): напрямую, если прямая проходима для тела, иначе по
 * полю пути — к центру следующей клетки. Пути нет — напрямую (скольжение
 * вдоль стены остаётся последним средством).
 *
 * Вплотную к цели (ближе GAZE_FREEZE_CELLS) враг стоит: шаг мельче точности
 * позиции только раскачивал бы его вокруг цели, разворачивая взгляд то вперёд,
 * то назад, — а с ним и слепой сектор alertFovDeg. Иначе поиск у последней
 * известной позиции превращался бы в круговое сканирование.
 */
function approach(e: EntityState, ctx: AiContext, tx: number, ty: number): boolean {
  const toX = tx - e.x;
  const toY = ty - e.y;
  if (toX * toX + toY * toY < GAZE_FREEZE_CELLS * GAZE_FREEZE_CELLS) return false;
  // Тонкий луч дешевле выборки: закрыт он — тело тем более не пройдёт.
  if (
    lineClear(ctx.map, ctx.blockers, e.x, e.y, tx, ty) &&
    isWalkableLine(ctx.map, e.x, e.y, tx, ty, e.radius, ctx.blockers)
  ) {
    return stepToward(e, ctx, toX, toY);
  }
  const cx = Math.floor(e.x);
  const cy = Math.floor(e.y);
  const dir = ctx.nextStep(cx, cy, Math.floor(tx), Math.floor(ty));
  if (dir === STEP_NONE) return stepToward(e, ctx, tx - e.x, ty - e.y);
  const nx = cx + stepDx(dir);
  const ny = cy + stepDy(dir);
  return stepToward(e, ctx, nx + 0.5 - e.x, ny + 0.5 - e.y);
}

/** Патруль-блуждание (заглушка поведения времён SUMWOLF-1, теперь — патруль). */
function stepWander(e: EntityState, ai: AiState, ctx: AiContext): boolean {
  const w = ai.wander;
  const rng = ctx.rng;
  if (w.ticksLeft <= 0) {
    if (w.mode === 'walk') {
      w.mode = 'stand';
      w.ticksLeft = randInt(rng, ENEMY_PATROL.standTicksMin, ENEMY_PATROL.standTicksMax);
    } else {
      w.mode = 'walk';
      w.heading = rng() * TWO_PI;
      w.ticksLeft = randInt(rng, ENEMY_PATROL.walkTicksMin, ENEMY_PATROL.walkTicksMax);
    }
  }
  w.ticksLeft--;
  if (w.mode !== 'walk') return false;
  const moved = advance(e, ctx, Math.cos(w.heading), Math.sin(w.heading));
  if (moved === 'blocked') {
    // Упёрся: стоит и через паузу передумывает.
    w.mode = 'stand';
    w.ticksLeft = randInt(rng, ENEMY_PATROL.blockedTicksMin, ENEMY_PATROL.blockedTicksMax);
    return false;
  }
  if (moved === 'slidX') w.heading = Math.cos(w.heading) >= 0 ? 0 : Math.PI;
  else if (moved === 'slidY') w.heading = Math.sin(w.heading) >= 0 ? HALF_PI : -HALF_PI;
  // Скользит вдоль стены: идти и смотреть вдоль свободной оси, а не в стену.
  e.angle = w.heading;
  return true;
}

/**
 * Солдат: держит дистанцию, отходит лишнего, после очереди смещается вбок.
 * (dx, dy) — от солдата к ИЗВЕСТНОЙ позиции оперативника. На манёвре —
 * смещении вбок и отходе — солдат смотрит на неё, идёт боком: иначе после
 * каждой очереди цель выходила бы из сектора alertFovDeg и он терял бы её
 * (спека §6.5, п. 7). Упёршись — тоже смотрит на цель: отходить некуда, стрелять есть куда.
 */
function stepSoldier(e: EntityState, ai: AiState, ctx: AiContext, dist: number, dx: number, dy: number): boolean {
  const strafe = ai.strafe;
  if (strafe !== null) {
    const moved = stepToward(e, ctx, strafe.dirX, strafe.dirY);
    faceTarget(e, dx, dy);
    if (!moved) {
      ai.strafe = null;
    } else {
      // Пройдено — тем же шагом, что и advance: в Ауре смещение длиннее по времени.
      strafe.left -= stepLength(e, ctx);
      if (strafe.left <= 0) ai.strafe = null;
    }
    return moved;
  }
  if (dist > SOLDIER.keepMaxCells) return approach(e, ctx, ai.knownX, ai.knownY);
  if (dist < SOLDIER.keepMinCells) {
    // Слишком близко: отойти прочь от известной позиции, если там проходимо;
    // иначе стоять и стрелять. Вплотную к позиции — некуда отступать и взгляд замирает.
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < GAZE_FREEZE_CELLS) return false;
    const moved = isWalkableLine(ctx.map, e.x, e.y, e.x - (dx / len) * 0.5, e.y - (dy / len) * 0.5, e.radius, ctx.blockers)
      ? stepToward(e, ctx, -dx, -dy)
      : false;
    faceTarget(e, dx, dy);
    return moved;
  }
  faceTarget(e, dx, dy);
  return false;
}

/**
 * Цель шага Кукловода — известная позиция оперативника, ограниченная кругом
 * поводка PUPPETEER.leashRadiusCells вокруг поста (спека §6.5, п. 8): дальше
 * поста не отпускает — точка на окружности поводка в сторону оперативника.
 *
 * Без поводка Кукловод шёл за отступившим оперативником через карман прохода
 * и вставал в дверном проёме логова — в 8 кл от поста, держа под ударом
 * коридор у двери. С поводком он остаётся в зале: образ канона, ст. 1703 —
 * Кукловод бережёт себя, держа часть кукол вдали от боёв.
 */
function leashTarget(ai: AiState, ctx: AiContext): { x: number; y: number } {
  const post = ctx.puppeteerPost;
  if (post === null) return { x: ai.knownX, y: ai.knownY };
  const dx = ai.knownX - post.x;
  const dy = ai.knownY - post.y;
  const radius = PUPPETEER.leashRadiusCells;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len <= radius) return { x: ai.knownX, y: ai.knownY };
  return { x: post.x + (dx / len) * radius, y: post.y + (dy / len) * radius };
}

/**
 * Движение по состоянию; true — враг сдвинулся. Решает, куда идти: патруль,
 * к известной позиции (погоня или поиск) или на дистанцию солдата.
 */
function moveByMode(e: EntityState, ai: AiState, ctx: AiContext): boolean {
  if (ai.mode === 'patrol') {
    // Бродят только рейдеры и солдаты; активная кукла без цели и Кукловод в
    // ожидании стоят на месте.
    if (e.kind !== 'raider' && e.kind !== 'soldier') return false;
    return stepWander(e, ai, ctx);
  }
  if (!ai.knowsPlayer) return false;
  const balance = e.enemy;
  if (balance === null) return false;
  // Цель шага и взгляда — ИЗВЕСТНАЯ позиция, не истинная: враг, который
  // оперативника не видит, не знает, где тот стоит сейчас (спека §6.5, п. 5).
  const dx = ai.knownX - e.x;
  const dy = ai.knownY - e.y;
  if (e.kind === 'puppeteer') {
    // Поводок читается и в поиске: потеряв оперативника из виду, Кукловод
    // ищет у последней известной позиции — но не дальше поводка от поста.
    const target = leashTarget(ai, ctx);
    if (ai.mode === 'search') return approach(e, ctx, target.x, target.y);
    // В дальности психического удара Кукловод стоит и бьёт; без нужной удару
    // видимости (укрытие при PUPPETEER.psychicNeedsLineOfSight) — надвигается.
    const ranged = balance.ranged;
    const reach = distance(e.x, e.y, ai.knownX, ai.knownY);
    if (ranged !== null && reach <= ranged.rangeCells && rangedSightClear(e, ctx)) return false;
    return approach(e, ctx, target.x, target.y);
  }
  if (ai.mode === 'search') return approach(e, ctx, ai.knownX, ai.knownY);
  const dist = distance(e.x, e.y, ai.knownX, ai.knownY);
  if (e.kind === 'soldier') return stepSoldier(e, ai, ctx, dist, dx, dy);
  const melee = balance.melee;
  // Ближний бой: в радиусе удара враг стоит и бьёт.
  if (melee !== null && dist <= melee.rangeCells) {
    faceTarget(e, dx, dy);
    return false;
  }
  return approach(e, ctx, ai.knownX, ai.knownY);
}

/** Выстрел врага по оперативнику: луч с разбросом, модель спеки §3.3. */
function fireShot(e: EntityState, atk: AttackBalance, ctx: AiContext, dx: number, dy: number): void {
  const base = Math.atan2(dy, dx);
  // Разброса нет — и вызова rng нет: число обращений зависит только от состояния.
  const theta = atk.spreadDeg > 0 ? (ctx.rng() - 0.5) * 2 * atk.spreadDeg * DEG_TO_RAD : 0;
  const dirX = Math.cos(base + theta);
  const dirY = Math.sin(base + theta);
  e.angle = base;
  // Удару, которому зрительный контакт не нужен, укрытие не помеха: та же
  // геометрия попадания, но луч не обрывается о стену.
  const needsSight = rangedNeedsLineOfSight(e);
  const along = needsSight
    ? rayHitsCircle(
        ctx.map,
        ctx.blockers,
        e.x,
        e.y,
        dirX,
        dirY,
        atk.rangeCells,
        ctx.playerX,
        ctx.playerY,
        PLAYER.hitRadius,
      )
    : circleAlongRay(e.x, e.y, dirX, dirY, atk.rangeCells, ctx.playerX, ctx.playerY, PLAYER.hitRadius);
  if (along < 0) {
    // Луч не дошёл: промах, стена — или Силовое поле Инженера, которое для врага
    // та же стена. Поле её поглощает (fields.ts). Удар без
    // зрительного контакта никуда не летит — ему поля на пути нет.
    const obstacle = needsSight ? rayHitCell(ctx.map, ctx.blockers, e.x, e.y, dirX, dirY, atk.rangeCells) : null;
    if (obstacle !== null) ctx.absorbByFieldCell(obstacle.cx, obstacle.cy);
    return;
  }
  // Психический удар Кукловода Броню пропускает (ст. 1467), Щит Сил и Ауру — нет.
  const psychic = e.kind === 'puppeteer';
  ctx.hitPlayer(atk.damage, psychic && PUPPETEER.psychicIgnoresArmor, e.x, e.y, psychic);
}

/** Конец атаки: восстановление, солдату — смещение вбок после очереди. */
function beginRecovery(e: EntityState, ai: AiState, ctx: AiContext, dx: number, dy: number): void {
  const attack = ai.attack;
  if (attack === null) return;
  attack.phase = 'recover';
  attack.untilTick = ctx.tick + attack.atk.recoveryTicks;
  if (e.kind === 'soldier' && attack.kind === 'ranged') {
    // Сторона и дальность — из сида: два обращения к rng на очередь.
    const side = ctx.rng() < 0.5 ? -1 : 1;
    const left = SOLDIER.strafeMinCells + Math.floor(ctx.rng() * (SOLDIER.strafeMaxCells - SOLDIER.strafeMinCells + 1));
    const len = Math.sqrt(dx * dx + dy * dy);
    const ux = len > 0 ? dx / len : 1;
    const uy = len > 0 ? dy / len : 0;
    ai.strafe = { dirX: -uy * side, dirY: ux * side, left };
  }
}

/**
 * Длительность замаха на этом тике: [К] атаки врага × множитель Ауры Храмовника
 * в его клетке (целые тики). Без Ауры — ровно [К].
 */
function windupTicksOf(e: EntityState, ctx: AiContext, atk: AttackBalance): number {
  const pct = ctx.enemyWindupPct(e.x, e.y);
  return pct === 100 ? atk.windupTicks : Math.round((atk.windupTicks * pct) / 100);
}

/**
 * Фазы атаки в ходу. true — атака в замахе или между снарядами очереди: враг
 * стоит и кадр атаки держится.
 *
 * Замах длиннее [К], пока враг в Ауре: конец замаха пересчитывается от начала
 * атаки каждый тик, и кадр атаки тянется вместе с ним — телеграф не
 * обгоняет выстрел.
 */
function stepAttack(e: EntityState, ai: AiState, ctx: AiContext): boolean {
  const attack = ai.attack;
  if (attack === null) return false;
  if (attack.phase === 'recover') {
    if (ctx.tick >= attack.untilTick) ai.attack = null;
    return false;
  }
  // Пока очередь не началась, конец замаха следует за Аурой; интервалы очереди
  // заданы [К] и от Ауры не зависят.
  if (attack.shotsLeft === attack.atk.burst) {
    const windup = windupTicksOf(e, ctx, attack.atk);
    attack.untilTick = attack.startTick + windup;
    attack.nextShotTick = attack.untilTick;
    if (e.anim === 'attack') e.animTicks = windup + attack.atk.burstIntervalTicks * (attack.atk.burst - 1);
  }
  if (ctx.tick < attack.nextShotTick) return true;
  const dx = ctx.playerX - e.x;
  const dy = ctx.playerY - e.y;
  const dist = distance(e.x, e.y, ctx.playerX, ctx.playerY);
  if (attack.kind === 'melee') {
    // Телеграф 0,3 с: оперативник успевает отойти — удар мимо.
    if (dist <= attack.atk.rangeCells) ctx.hitPlayer(attack.atk.damage, false, e.x, e.y, false);
    beginRecovery(e, ai, ctx, dx, dy);
    return false;
  }
  // Дальняя атака: выход из дальности, укрытие (нужное удару) или союзник на
  // линии огня срывает замах.
  if (dist > attack.atk.rangeCells || !rangedLaneClear(e, ctx)) {
    beginRecovery(e, ai, ctx, dx, dy);
    return false;
  }
  fireShot(e, attack.atk, ctx, dx, dy);
  attack.shotsLeft--;
  if (attack.shotsLeft > 0) {
    attack.nextShotTick += attack.atk.burstIntervalTicks;
    return true;
  }
  beginRecovery(e, ai, ctx, dx, dy);
  return false;
}

/** Начать замах, если пришло время реакции и цель в досягаемости. */
function tryStartAttack(e: EntityState, ai: AiState, ctx: AiContext): void {
  if (ai.attack !== null || !ai.seesPlayer) return;
  const balance = e.enemy;
  if (balance === null) return;
  if (ctx.tick - ai.alertTick < balance.reactionTicks) return;
  const dx = ctx.playerX - e.x;
  const dy = ctx.playerY - e.y;
  const dist = distance(e.x, e.y, ctx.playerX, ctx.playerY);
  const melee = balance.melee;
  let kind: 'melee' | 'ranged' = 'melee';
  let atk: AttackBalance | null = null;
  if (melee !== null && dist <= melee.rangeCells) {
    atk = melee;
  } else {
    const ranged = balance.ranged;
    // Дальняя атака рядового: линия огня свободна и очередь подошла (огневая
    // дисциплина). Не подошла — враг не стоит на замахе, а идёт сближаться.
    if (ranged !== null && dist <= ranged.rangeCells && rangedLaneClear(e, ctx) && fireTurn(e, ctx)) {
      atk = ranged;
      kind = 'ranged';
    }
  }
  if (atk === null) return;
  e.angle = Math.atan2(dy, dx);
  const windup = windupTicksOf(e, ctx, atk);
  ai.attack = {
    kind,
    atk,
    phase: 'windup',
    startTick: ctx.tick,
    untilTick: ctx.tick + windup,
    shotsLeft: atk.burst,
    nextShotTick: ctx.tick + windup,
  };
  // Кадр атаки держится весь замах и очередь.
  startAnim(e, 'attack', ctx.tick, windup + atk.burstIntervalTicks * (atk.burst - 1));
}

/**
 * Тик врага: восприятие, решения, шаг, атака, анимация. Вызывается только для
 * живых врагов, которые действуют: кукла в ожидании и подъёме стоит (boss.ts).
 */
export function stepEnemy(e: EntityState, ctx: AiContext): void {
  const ai = e.ai;
  if (ai === null || e.dead || e.removed) return;
  const tick = ctx.tick;

  // Боль: стоит до конца; замах уже сброшен тем, кто её нанёс (combat.ts).
  if (tick < ai.painUntilTick) return;

  // Отложенная тревога сработала: враг услышал крик или шум — насторожен и
  // знает, куда идти. Сам он не кричит.
  if (ai.wakeTick >= 0 && tick >= ai.wakeTick) {
    ai.wakeTick = -1;
    wakeUp(e, ai, ctx, ai.wakeX, ai.wakeY, false);
  }

  const seesHimself = seesPlayerHimself(e, ctx, ai.mode !== 'patrol');
  perceive(ai, seesHimself);
  if (ai.seesPlayer) {
    wakeUp(e, ai, ctx, ctx.playerX, ctx.playerY, seesHimself);
  } else if (ai.mode === 'chase') {
    // Потерял из виду: поиск у последней известной позиции.
    ai.mode = 'search';
    ai.searchUntilTick = tick + COMBAT.enemySearchTicks;
  }
  if (ai.mode === 'search' && tick >= ai.searchUntilTick) {
    ai.mode = 'patrol';
    ai.knowsPlayer = false;
  }
  e.alerted = ai.mode !== 'patrol';

  if (ai.attack !== null && stepAttack(e, ai, ctx)) return;

  // Замах начинается ДО шага: начавши его, враг в этом тике стоит — кадр
  // атаки никогда не совпадает с движением (walk ⇔ сдвинулся, pain/attack — нет).
  tryStartAttack(e, ai, ctx);
  if (ai.attack !== null && ai.attack.phase === 'windup') return;

  const moved = moveByMode(e, ai, ctx);
  startAnim(e, moved ? 'walk' : 'idle', tick);
}
