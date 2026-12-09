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
 *  - ПРОПОВЕДНИК (SUMWOLF-302) — тот же босс-каркас: поводок от поста, стоит
 *    и бьёт Огненной струёй на 18 кл при зрительном контакте
 *    (PREACHER.beamNeedsLineOfSight), без контакта надвигается.
 *
 * ОТРЯД (ADR-0007 п. 3): целей несколько. Враг замечает ЛЮБОГО живого
 * оперативника в поле зрения; его цель (AiState.targetId) — ближайшая
 * видимая, при равенстве — меньший номер. Дальностью обнаружения владеет
 * ЦЕЛЬ, а не враг: Разведчика замечают с половины (И-10). Известная позиция,
 * крик и шум — про цель, которую видели; удар врага приходится на его цель.
 * Кукловод: поводок и психический удар — по любой цели при зрительном
 * контакте, глазами кукол (boss.ts) он видит любого. Потолок стрелков
 * (maxShooters) остаётся общим на вид — масштаб под отряд это вопрос
 * баланса (SQUAD.fireCeilingPerTarget — SUMWOLF-164), не контракта.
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
 * взгляд подаёт state.ts (lineOfSightToTarget). Удар в поле не пропадает
 * бесследно: поле его поглощает (absorbByFieldCell, combat.ts damagePlayer).
 *
 * АУРА ХРАМОВНИКА (ctx.enemySpeedPct / enemyWindupPct, abilities.ts): в её
 * радиусе враги медленнее, и замах у них длиннее. Множитель спрашивается на
 * каждом тике по клетке врага: вошёл в Ауру — телеграф тянется, вышел —
 * сокращается. Кадр атаки следует за длинным замахом.
 *
 * АУРА ОГНЯ (fire.ts, [К] FIRE; SUMWOLF-267). Искра — рейдер или солдат с
 * флагом спавна `spark` — в клетке Ауры (не дальше 2 кл от клетки огня, слой
 * fireAura) быстрее (скорость × 125 %), сильнее в ближнем бою (урон × 130 %,
 * floor) и быстрее реагирует (reactionTicks × 50 %, round). Дальний урон не
 * растёт; куклы и Кукловод — вне правила; обычный рейдер у огня — обычный.
 * Множитель читается на каждом тике по клетке тела, как Аура Храмовника
 * («остыл — мгновенно обычный рейдер», ст. 1618). Обе Ауры перемножаются:
 * шаг — Аура Храмовника, затем Аура огня.
 *
 * ПОВОДОК КУКЛОВОДА (PUPPETEER.leashRadiusCells): цель шага — известная
 * позиция, ограниченная кругом поводка вокруг поста (точка спавна), и в
 * погоне, и в поиске. Когда удар достаёт, Кукловод стоит и бьёт.
 *
 * ПОСТ РЯДОВОГО (SUMWOLF-360, [К] POST; правила ПСТ-1…5, GLOSSARY «Пост»):
 * враг с флагом спавна `post` (EntityState.post — точка спавна) держит
 * клетку спавна. Ноль новых состояний ИИ — постовой рядовой своего вида,
 * который стоит, защищает или возвращается:
 *  - ПАТРУЛЬ (ПСТ-2): не бродит — фазы ENEMY_PATROL не разыгрываются, rng
 *    не читается; стоит в клетке поста и смотрит по углу спавна
 *    (AiState.postAngle). Не на посту — идёт к точке поста шагом по общему
 *    правилу пути, не телепортом (ПСТ-4: возврат после поиска).
 *  - ПОВОДОК (ПСТ-3): в погоне и поиске цель шага — известная позиция,
 *    ограниченная кругом POST.leashRadiusCells вокруг ТОЧКИ ПОСТА — то же
 *    обобщение, что поводок босса (clampToLeash: босс — ctx.puppeteerPost,
 *    постовой — своя точка). Удар идёт по настоящей цели: стоя на границе
 *    поводка, постовой бьёт и стреляет, как рядовой его вида.
 *  - СТЕНА ПОВОДКА (ПСТ-5, «не дальше поводка плюс шаг»): в погоне и поиске
 *    шаг, который уводит тело постового дальше POST.leashRadiusCells + шаг
 *    от поста, не проходит (leash-порог в tryStep) — как стена. Клетки пути
 *    и дуги обхода союзников дискретны и могут лежать за кругом; порог
 *    удерживает и их. Ближе к посту шаг проходит всегда: оказавшись за
 *    кругом (спрыгнув с кромки ≤ ПАД-4), постовый возвращается.
 *  - КРОМКА (ПСТ-5): перепад больше ПАД-4 и так стена для ИИ (FALL); меньший
 *    постовой тоже не покидает — спрыгивание ему запрещено (mayDescendByFall;
 *    поведенческий фикс SUMWOLF-363: спрыгнувший на пост не возвращается).
 *    Спуск СТУПЕНЯМИ в пределах поводка остаётся — по ним он и возвращается.
 *  - ГРАНИЦА БЕЗ ДРОЖИ: цель шага клампится в круг (а не переключает
 *    «погоня / возврат» на границе), поэтому у окружности нет режима,
 *    который входил бы и выходил бы тик в тик; стоящий не сдвигается —
 *    порог «стоять» тот же, что у approach (GAZE_FREEZE_CELLS), и зазора
 *    между «решаю идти» и «шаг нулевой» нет.
 *  - «ЧУЯНИЕ БОЛИ СВОИХ» у рядовых нет (не вводится — [К]-спека Ф4 порции 2
 *    §6.4): постовый узнаёт позицию оперативника глазами, криком, шумом и
 *    собственным ранением — как всякий рядовой; повода это не отменяет.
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
 *    ближних рядовых своего вида; начатую атаку очередь не прерывает. Место
 *    в очереди держит только тот, кто вправе начать выстрел (rangedAble):
 *    стоящий в боли (флинч) и бьющий в радиусе удара его не держат — иначе
 *    рейдер вблизи держал очередь вида, пока сам бил в ближнем бою, и дальний
 *    с чистой линией не стрелял (SUMWOLF-95).
 * Иначе 7 рейдеров у двери казарм стреляли сквозь друг друга залпом.
 * Ближний бой и психический удар Кукловода — вне правил: стая кукол остаётся
 * стаей (В-2), куклы не закрывают Кукловода от удара по разуму. Огня по своим
 * нет: снаряд в союзника не попадает — враг просто не стреляет.
 *
 * ПУТЬ. Прямая проходима для тела — враг идёт напрямую; иначе шагает по полю
 * пути (path.ts).
 *
 * КРОМКА (FALL, SUMWOLF-315, [К] ПАД-4). Кромка перепада больше Ступени — не
 * барьер для оперативника, но враг САМ с неё не сходит: движение врага строгое
 * (спуск больше Ступени — стена), и граф пути вниз не ведёт. Спрыгивание —
 * отдельное решение (mayDescendByFall, ниже): в погоне, когда маршрута нет
 * вовсе, цель ниже и в прямой видимости, а перепад в пределах ПАД-4 (24 ед).
 * Рампа или лестница предпочтительны: пока они дают ребро графа, «пути нет»
 * не бывает — падение остаётся последним шагом, не маршрутом. Боссам
 * спрыгивание запрещено всегда ([К] FALL.bossDescendForbidden).
 *
 * ТЕЛА СОЮЗНИКОВ (SUMWOLF-47). С 0,3 у тел врага ([К] В-16) в проём проходит
 * один, и толпа у цели запирала саму себя: не занявшие дистанцию топтались на
 * месте с кадром ходьбы (боковые шажки advance), преследователи вставали за
 * лежащей куклой в проходе шириной в клетку. Шаг, запертый телом (не стеной),
 * решает onBodyBlock:
 *  - ОБХОД. Враг идёт в обход союзников — клетками (второе поле пути с
 *    помеченными занятыми клетками, AiContext.nextStepAroundAllies) или по дуге
 *    вокруг союзника в своей клетке (stepAroundBody), глядя на цель.
 *    Патрульному без цели дуга — только вокруг СВОЕЙ стороны и в свободную
 *    для тела точку (SUMWOLF-132): иначе у стены и меж двух союзников он
 *    шагал туда-сюда кадром ходьбы; теперь, как у стены, стоит и передумывает.
 *  - КЛИН (SUMWOLF-106). Союзник сам запер шаг врага, идущего к цели, а дуги
 *    не выходит, хотя телу пройти можно (точка касания — в стене; либо
 *    промежуточная клетка пути — у него под телом, а до цели врага ему далеко):
 *    шаг БОКОМ вдоль стены в ту же сторону, пока прямой шаг не освободится. За
 *    союзником, уже бьющим по цели врага, это по-прежнему очередь — ждут.
 *  - УСТУПКА. Союзник с правом первого хода (ближе к своей цели; при равенстве
 *    — меньший id) запер врага взаимно или прижат стеной вплотную к нему —
 *    враг отступает на шаг прочь и стоит выдержку: двое в «карманах» по бокам
 *    проёма иначе не расходятся, каждому нужна одна ось.
 *  - ОЖИДАНИЕ. Обхода нет (проход в клетку, стены) — враг ЖДЁТ кадром простоя:
 *    в очереди за идущим союзником отступать некуда.
 *  - ЛЕЖАЩАЯ КУКЛА. Идущий к цели союзник, подпирающий куклу в ожидании
 *    суммарно PUPPETEER.wakeByNudgeTicks тиков, поднимает её
 *    (AiContext.nudgePuppet, boss.ts) — той идти к цели первой и освободить
 *    проход.
 * Оперативник телом не уступает никому: в него упёршийся ждёт. В Отряде
 * каждый живой оперативник — такое же тело (ctx.solids), труп — нет.
 *
 * ПУТИ НЕТ (STEP_NONE): враг идёт напрямую, пока не упрётся в стену — и стоит:
 * скольжение вбок превращало это в дрожь на углу (цель поводка в стене).
 *
 * ПОРЯДОК ВНУТРИ ТИКА фиксирован: боль → отложенная тревога → восприятие →
 * смена состояния → фазы атаки → новый замах (начав, враг стоит) → шаг →
 * анимация. Число обращений к rng зависит только от состояния врага.
 */
import type { MapSnapshot, PlayerId } from './types';
import type { Body } from './collision';
import { BODY_RADIUS, bodiesOverlapZ, isFree, isWalkableLine, slide } from './collision';
import type { Rng } from './rng';
import { eyeAt, floorUnder, hasHeights, type CellBlocks } from './world';
import { circleAlongRay, lineClear, rayHitCell, rayHitsCircle, withinAimSlope } from './rays';
import { startAnim } from './anim';
import { acos, atan2, cos, sin } from './math';
import { TICK_SEC } from './tick';
import { ALARM, COMBAT, ENEMY_FIRE, ENEMY_PATROL, FALL, FIRE, HEIGHTS, PLAYER, POST, PREACHER, PUPPETEER, SOLDIER, type AttackBalance, type EnemyBalance } from './data/stats';
import { STEP_NONE, stepDx, stepDy } from './path';
import type { EntityState } from './entities';
import { isBossKind, isRankAndFile, JET_BEAM_LIFE_TICKS } from './entities';
import { fireAttackDamage, sparkInFireAura } from './fire';

/** Градус в радиан. */
const DEG_TO_RAD = Math.PI / 180;

/** Полный круг зрения, градусы. */
const FULL_FOV_DEG = 360;

const TWO_PI = Math.PI * 2;

/**
 * Сколько тиков стоит враг, уступивший дорогу союзнику (onBodyBlock): 0,2 с.
 * Порог представления, не баланс [К]: без выдержки уступивший возвращался бы
 * в тот же тик и пара дрожала «шаг назад — шаг вперёд».
 */
const YIELD_TICKS = 12;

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
  /**
   * Цель врага — номер оперативника в Отряде (ADR-0007): ближайшая видимая,
   * при равенстве — меньший номер; от ранения и от глаз кукол (boss.ts) — тот,
   * кто ударил или кого видели. null — цели нет: патруль, либо цель была, но
   * поиск её позиции истёк. Погибшая цель номера не снимает: враг идёт к её
   * последней позиции, пока не увидит другую. Читает очередь стрелков
   * (fireTurn): дистанция мерится до цели врага.
   */
  targetId: PlayerId | null;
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
  /**
   * Цель шага на этом тике — куда враг идёт: известная позиция, цель поводка
   * Кукловода. Имеет смысл при goalSet: false — цели нет (патруль, ожидание),
   * и по праву первого хода (hasPriority) такой враг уступает всякому идущему.
   */
  goalX: number;
  goalY: number;
  goalSet: boolean;
  /**
   * Тик, в который шаг последним упирался в ТЕЛО (не в стену), и кто его запер:
   * id союзников по возрастанию (пусто — запер один оперативник). Читает
   * взаимоуступ (onBodyBlock) у соседа — по этому или прошлому тику. -1 /
   * пусто — последним шагом тела не запирали.
   */
  blockedTick: number;
  readonly blockedBy: number[];
  /**
   * Тик, в который шаг последним запирала СТЕНА (не тело). Читает взаимоуступ:
   * союзник, прижатый стеной вплотную к врагу, не пройдёт, пока враг не отойдёт.
   * -1 — последним шагом стены на пути не было.
   */
  wallTick: number;
  /** До этого тика враг, уступивший дорогу союзнику, стоит и не идёт к цели (onBodyBlock). */
  yieldUntilTick: number;
  /** Сколько тиков суммарно шаг упирался в лежащую куклу: PUPPETEER.wakeByNudgeTicks — кукла поднята, счёт обнулён. */
  pushTicks: number;
  /**
   * Враг в обходе союзников (approach). Держится, пока впереди по прямой есть
   * союзник (с запасом радиуса) либо поле обхода не совпало с путём. true —
   * прямой шаг к цели не пробуется: враг идёт полем обхода или дугой.
   */
  detour: boolean;
  /**
   * Угол спавна, радианы (Пост, ПСТ-2; SUMWOLF-360): куда смотрит постовой,
   * стоя на посту (EntityState.post). Данные, не режим: за Рейд не меняется
   * и ни на что, кроме взгляда стоящего постового, не влияет; враг без поста
   * его не читает. Хранится здесь, а не в EntityState.post: угол тела
   * мутирует каждым шагом, а точка поста — координаты спавна (контракт
   * PostPoint, entities.ts).
   */
  postAngle: number;
}

/**
 * Новое состояние: не насторожен, патруль решает с первого тика. `facing` —
 * угол спавна врага (EnemySpawn.angle): постовой, вернувшись на пост,
 * смотрит по нему (AiState.postAngle); прочим врагам аргумент безразличен.
 */
export function createAiState(facing = 0): AiState {
  return {
    mode: 'patrol',
    wander: { mode: 'stand', heading: 0, ticksLeft: 0 },
    seesPlayer: false,
    linkedSight: false,
    knowsPlayer: false,
    knownX: 0,
    knownY: 0,
    targetId: null,
    alertTick: 0,
    searchUntilTick: 0,
    wakeTick: -1,
    wakeX: 0,
    wakeY: 0,
    attack: null,
    painUntilTick: 0,
    strafe: null,
    goalX: 0,
    goalY: 0,
    goalSet: false,
    blockedTick: -1,
    blockedBy: [],
    wallTick: -1,
    yieldUntilTick: -1,
    pushTicks: 0,
    detour: false,
    postAngle: facing,
  };
}

/**
 * Живая цель врага — оперативник Отряда, каким его видит ИИ (ADR-0007 п. 3).
 * Структурно это сам PlayerState (player.ts): список целей — живые
 * оперативники, без копий; ai.ts об оперативнике не знает ничего сверх этого.
 */
export interface AiTarget {
  /** Номер в Отряде — тот же, что SimEvent.playerId и AiState.targetId. */
  readonly id: PlayerId;
  readonly x: number;
  readonly y: number;
  /** Дальность обнаружения этой цели, % от дальности зрения врага (И-10: Разведчик — 50). */
  readonly detectionPct: number;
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
   * Живые враги — все, кроме оперативника (те же тела, что в solids), по
   * возрастанию id. Читают правила огневой дисциплины (союзник на линии огня,
   * очередь стрелков) и тела союзников (кто запер шаг, кто впереди).
   *
   * Массив общий и переиспользуется (SimState.enemies): читать только синхронно,
   * ссылки не хранить, список не менять. В цикле по нему врагов не убивают:
   * гибель убирает врага из списка (combat.ts, killEnemy) — итератор пропустил
   * бы соседа.
   */
  readonly enemies: readonly EntityState[];
  /**
   * ЖИВЫЕ оперативники — цели врагов, по возрастанию номера (ADR-0007 п. 3).
   * Погибший выпадает следующей сборкой (sim.ts, syncSolids): труп не цель;
   * враги, шагающие позже в тике гибели, его ещё видят, но удар по трупу
   * ничего не делает (combat.ts).
   *
   * Массив общий и переиспользуется (SimState.targets): читать только синхронно,
   * ссылки не хранить, список не менять.
   */
  readonly targets: readonly AiTarget[];
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  readonly rng: Rng;
  /**
   * Пост Кукловода — точка его спавна: от неё считается поводок
   * (PUPPETEER.leashRadiusCells). null — Кукловода в Рейде нет.
   */
  readonly puppeteerPost: { readonly x: number; readonly y: number } | null;
  /**
   * Луч от (x, y) до цели `target` свободен: ни стены, ни закрытой двери;
   * Силовое поле МЕЖДУ врагом и этой целью закрывает взгляд (fields.ts).
   */
  lineOfSightToTarget(target: AiTarget, x: number, y: number): boolean;
  /** Направление шага из клетки (cx, cy) к клетке цели (tx, ty): 0..3 из path.ts; STEP_NONE — пути нет. */
  nextStep(cx: number, cy: number, tx: number, ty: number): number;
  /**
   * Занята ли клетка (cx, cy) телом живого врага на этом тике (SUMWOLF-47).
   * Карта занятия одна на тик для всех врагов — собирается до их шага (sim.ts).
   */
  cellOccupied(cx: number, cy: number): boolean;
  /**
   * Направление шага из клетки (cx, cy) к клетке цели (tx, ty) В ОБХОД занятых
   * союзниками клеток: 0..3; STEP_NONE — обхода нет (проход один, и в нём
   * стоит союзник) либо пути нет вовсе. Тогда враг ждёт за союзником.
   */
  nextStepAroundAllies(cx: number, cy: number, tx: number, ty: number): number;
  /**
   * Союзник подпирал лежащую куклу суммарно PUPPETEER.wakeByNudgeTicks тиков — поднять её
   * (boss.ts): вне очереди волн и потолка активных кукол. Кукла пойдёт к
   * (knownX, knownY) — цели подпиравшего — и примет её номер (targetId).
   * Зовёт ai.ts (onBodyBlock).
   */
  nudgePuppet(puppet: EntityState, knownX: number, knownY: number, targetId: PlayerId | null): void;
  /**
   * Атака врага достала оперативника `target` — урон (combat.ts): удар
   * приходится на цель врага, в союзника не переходит. (fromX, fromY) —
   * центр атакующего на тике удара: событие playerHit несёт точку мира,
   * откуда пришла атака (ADR-0004 п. 19). `bossAttack` — атака босса
   * (психический удар Кукловода, Огненная струя Проповедника — SUMWOLF-302):
   * его Аура Храмовника принимает иначе, чем удар клинка или пули.
   */
  hitPlayer(target: AiTarget, damage: number, ignoresArmor: boolean, fromX: number, fromY: number, bossAttack: boolean): void;
  /**
   * Враг сошёл с кромки и приземлился с перепадом `drop` Единиц высоты
   * (FALL, SUMWOLF-315; [К] §3Б.1 — симметрия с оперативником): урон по шкале
   * ПАД-2 и конвейер смерти «источник = среда» (combat.ts, damageEnemyByWorld).
   * Порог и формулу знает combat — ИИ передаёт только перепад.
   */
  hitEnemyByFall(target: EntityState, drop: number): void;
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
 * ранения и от гибели куклы: alertLairOnPuppetHit) — всегда с оперативником,
 * чей это урон и чья позиция (targetId, x, y).
 */
export function alertByPain(e: EntityState, ai: AiState, tick: number, targetId: PlayerId, x: number, y: number): void {
  ai.wakeTick = -1;
  ai.knownX = x;
  ai.knownY = y;
  ai.knowsPlayer = true;
  // Раненый знает, ОТКОЛЬ ударили: цель — тот, кто бил.
  ai.targetId = targetId;
  if (ai.mode === 'patrol') ai.alertTick = tick;
  ai.mode = 'chase';
  e.alerted = true;
}

/**
 * Видит ли враг цель СВОИМИ глазами: дальность (по классу ЦЕЛИ), свободный
 * луч и поле зрения. Чужие глаза (linkedSight) здесь не учитываются — их
 * прибавляет восприятие в stepEnemy и boss.ts.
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
export function seesTargetHimself(e: EntityState, ctx: AiContext, target: AiTarget, alerted = false): boolean {
  if (e.enemy === null) return false;
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  // И-10: Разведчика замечают с половины дальности (SCOUT.detectionPct) — свойство ЦЕЛИ.
  const range = (e.enemy.sightRangeCells * target.detectionPct) / 100;
  if (dx * dx + dy * dy > range * range) return false;
  const fovDeg = alerted ? e.enemy.alertFovDeg : e.enemy.fovDeg;
  if (fovDeg < FULL_FOV_DEG) {
    const diff = atan2(dy, dx) - e.angle;
    const half = (fovDeg * DEG_TO_RAD) / 2;
    const turned = atan2(sin(diff), cos(diff));
    if (turned > half || turned < -half) return false;
  }
  return ctx.lineOfSightToTarget(target, e.x, e.y);
}

/**
 * Цель врага из живых — по номеру в его состоянии ИИ (AiState.targetId).
 * null — цели нет либо она уже погибла.
 */
function targetOf(ai: AiState, ctx: AiContext): AiTarget | null {
  const id = ai.targetId;
  if (id === null) return null;
  for (const target of ctx.targets) {
    if (target.id === id) return target;
  }
  return null;
}

/**
 * Ближайшая видимая врагом цель (ADR-0007 п. 3) — живой оперативник в поле
 * зрения с наименьшей дистанцией; при равенстве — меньший номер (обход идёт
 * по номеру, равная дистанция прежнюю цель не вытесняет). null — враг не
 * видит никого. В Отряде враг замечает любого живого; в сингле цель одна.
 * Единственный источник «вижу своими глазами» для stepEnemy и boss.ts.
 */
export function nearestVisibleTarget(e: EntityState, ctx: AiContext, alerted = false): AiTarget | null {
  let best: AiTarget | null = null;
  let bestDist = Infinity;
  for (const target of ctx.targets) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = dx * dx + dy * dy;
    if (dist >= bestDist) continue;
    if (!seesTargetHimself(e, ctx, target, alerted)) continue;
    best = target;
    bestDist = dist;
  }
  return best;
}

/**
 * Первая по номеру живая цель, до которой врагу открыт взгляд, — когда
 * собственной цели у врага нет (узнал позицию шумом или криком, но никого не
 * видел): «по любой цели при зрительном контакте». null — контакта нет.
 */
function anyTargetInSight(e: EntityState, ctx: AiContext): AiTarget | null {
  for (const target of ctx.targets) {
    if (ctx.lineOfSightToTarget(target, e.x, e.y)) return target;
  }
  return null;
}

/** Восприятие тика: свои глаза или чужие (Кукловод видит глазами кукол). */
function perceive(ai: AiState, seesHimself: AiTarget | null): void {
  ai.seesPlayer = ai.linkedSight || seesHimself !== null;
}

/**
 * Дальней атаке этого врага нужна прямая видимость оперативника: пуля рейдера
 * и солдата обрывается о стену. Психическому удару Кукловода — только пока
 * [К] PUPPETEER.psychicNeedsLineOfSight (В-1: укрытие защищает); Огненной
 * струе Проповедника — пока [К] PREACHER.beamNeedsLineOfSight (SUMWOLF-302,
 * перенос §2.1); прочие виды — включая боссов R3/R4 (коллекционер, король:
 * укрытие защищает и от них — [К]-спека Ф4 §6.5, новых флагов нет) — true;
 * с флагом false удар достаёт и из-за укрытия. ВСЕ проверки
 * видимости дальней атаки (замах, срыв, выстрел, «стоять и бить») идут через
 * эти две функции — иначе флаг читался бы в одном месте и был зашит в
 * остальных. Союзники здесь не учтены: для рядовых их прибавляет
 * rangedLaneClear.
 */
function rangedNeedsLineOfSight(e: EntityState): boolean {
  if (e.kind === 'puppeteer') return PUPPETEER.psychicNeedsLineOfSight;
  if (e.kind === 'preacher') return PREACHER.beamNeedsLineOfSight;
  return true;
}

/** Путь дальней атаки до цели `target` свободен от МИРА: видимость есть либо удару не нужна. */
function rangedSightClear(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  return !rangedNeedsLineOfSight(e) || ctx.lineOfSightToTarget(target, e.x, e.y);
}

// ─────────────────────────────────────────────────────────────────────────────
// Огневая дисциплина рядовых (спека баланса §6.5, п. 9–10; [К] ENEMY_FIRE и
// ENEMIES[kind].maxShooters — SUMWOLF-90)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Рядовой с дальней атакой: рейдер, солдат и стрелки R3/R4 (горец,
 * пулемётчик, стрелок и «рельса» Скар’ло Дей — SUMWOLF-341). Кукла и ближник
 * бьют только в ближнем бою (ranged === null), боссы — не рядовые: их удар
 * вне очереди. Класс, а не список видов (entities.ts isRankAndFile): новый
 * стрелковый вид встаёт в очередь своего maxShooters без правки здесь; для
 * пяти прежних видов множество то же.
 */
function isGunner(e: EntityState): boolean {
  return e.enemy !== null && e.enemy.ranged !== null && isRankAndFile(e);
}

/**
 * Союзник на линии огня: отрезок от врага до центра оперативника задевает
 * силуэт живого союзника раньше цели. Силуэт — hitRadius союзника, тот же круг,
 * что ловят пули оперативника: выстрели навстречу — попал бы в своего. Лежащая
 * кукла (ожидание) луч не перехватывает. Союзник на другом полу (интервалы
 * высоты тел не пересекаются, ADR-0008 п. 6) на линии огня не стоит — балкон
 * над стрелком очередь не держит.
 */
function allyOnAimLine(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  const vx = target.x - e.x;
  const vy = target.y - e.y;
  const len = Math.sqrt(vx * vx + vy * vy);
  if (len === 0) return false;
  const dx = vx / len;
  const dy = vy / len;
  const floor = floorUnder(ctx.map, e.x, e.y);
  for (const other of ctx.enemies) {
    if (other === e || other.puppetState === 'dormant') continue;
    if (!bodiesOverlapZ(floor, floorUnder(ctx.map, other.x, other.y))) continue;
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
function rangedLaneClear(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  if (ENEMY_FIRE.allyBlocksLineOfFire && isGunner(e) && allyOnAimLine(e, ctx, target)) return false;
  return rangedSightClear(e, ctx, target);
}

/**
 * Пересекаются ли по высоте тела, стоящие в точках (x0, y0) и (x1, y1)
 * (collision.ts, bodiesOverlapZ; ADR-0008 п. 6): на одном полу или на ступени
 * — да, балкон и пол под ним — нет. Решает, достаёт ли удар и кто для кого тело.
 */
function floorsOverlap(map: MapSnapshot, x0: number, y0: number, x1: number, y1: number): boolean {
  return bodiesOverlapZ(floorUnder(map, x0, y0), floorUnder(map, x1, y1));
}

/**
 * Цель в радиусе удара врага (melee.rangeCells): враг бьёт в ближнем бою, не
 * стреляет. Цель на другом полу не достаётся — интервалы высоты тел не
 * пересекаются (floorsOverlap): удар с балкона вниз сквозь пол не проходит, и
 * «в радиусе удара» такой враг не считается.
 */
function inMeleeReach(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  const melee = e.enemy === null ? null : e.enemy.melee;
  if (melee === null) return false;
  if (distance(e.x, e.y, target.x, target.y) > melee.rangeCells) return false;
  return floorsOverlap(ctx.map, e.x, e.y, target.x, target.y);
}

/**
 * Достаёт ли вертикальная автонаводка врага до цели ([К] ВЫ-4 aimSlopeMax,
 * ADR-0008 п. 8): |глаз цели − глаз врага| ≤ aimSlopeMax · дистанция. Одинаков
 * с оперативником (симметрия): у парапета балкона цель на полу в упор не
 * достаётся, с пары клеток — достаётся. На плоской карте глаза на одной
 * высоте — всегда истинно.
 */
function aimReaches(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  return withinAimSlope(eyeAt(ctx.map, target.x, target.y) - eyeAt(ctx.map, e.x, e.y), distance(e.x, e.y, target.x, target.y));
}

/**
 * Вправе ли рядовой сейчас НАЧАТЬ дальнюю атаку — тот же выбор, что делает
 * tryStartAttack: видит оперативника, тот в дальности, линия огня свободна —
 * и враг стал бы именно стрелять, а не стоять или бить вблизи (SUMWOLF-95):
 *  - БОЛЬ (флинч): до painUntilTick враг стоит (stepEnemy), замах сброшен
 *    (combat.ts inflictPain) — начать атаку он не может;
 *  - РАДИУС УДАРА: цель в нём — tryStartAttack выбирает ближний бой, а
 *    ближний бой вне очереди (спека §6.5, п. 10);
 *  - НАКЛОН: цель вне досягаемости автонаводки (aimReaches) — выстрел не
 *    попадёт, места в очереди такой враг не держит.
 * Читает очередь (fireTurn): кто не вправе начать — места в очереди не держит.
 * Прежде оба считались «могущими атаковать»: рейдер в радиусе удара держал
 * очередь вида, пока сам бил вблизи, и дальний с чистой линией не стрелял.
 */
function rangedAble(e: EntityState, ctx: AiContext, target: AiTarget): boolean {
  const ai = e.ai;
  const ranged = e.enemy === null ? null : e.enemy.ranged;
  if (ranged === null || ai === null || !ai.seesPlayer) return false;
  if (ctx.tick < ai.painUntilTick) return false;
  if (inMeleeReach(e, ctx, target)) return false;
  return distance(e.x, e.y, target.x, target.y) <= ranged.rangeCells && aimReaches(e, ctx, target) && rangedLaneClear(e, ctx, target);
}

/** Ведёт ли рядовой дальнюю атаку в этом тике — замах, очередь или восстановление после них: место в очереди занято. */
function holdsFireTurn(e: EntityState): boolean {
  const attack = e.ai === null ? null : e.ai.attack;
  return attack !== null && attack.kind === 'ranged';
}

/**
 * Очередь стрелков ([К] ENEMIES[kind].maxShooters): враг вправе НАЧАТЬ дальнюю
 * атаку, если в очереди своего вида есть место — среди прочих рядовых того же
 * вида не больше maxShooters − 1 тех, кто атакует сейчас или может атаковать
 * (rangedAble: не в боли, цель вне радиуса удара — SUMWOLF-95) и стоит к
 * оперативнику ближе (при равенстве — меньший id). Начатую атаку очередь не
 * прерывает. Решение читает состояние тика и не пишет в него; сущности шагают
 * по возрастанию id, так что тот же сид и те же команды дают ту же очередь
 * (ADR-0002).
 *
 * Дистанция мерится до ЦЕЛИ каждого стрелка (AiState.targetId), не до
 * «оперативника»: в Отряде цели у стрелков разные. Очередь пока общая на вид
 * (умолчание ADR-0007 п. 3); очередь на цель — SQUAD.fireCeilingPerTarget,
 * SUMWOLF-164. Стрелок без живой цели места в очереди не занимает.
 */
function fireTurn(e: EntityState, ctx: AiContext): boolean {
  const cap = e.enemy === null ? 0 : e.enemy.maxShooters;
  if (cap <= 0 || !isGunner(e)) return true;
  const ai = e.ai;
  const own = ai === null ? null : targetOf(ai, ctx);
  const mine = own === null ? Infinity : distance(e.x, e.y, own.x, own.y);
  let ahead = 0;
  for (const other of ctx.enemies) {
    if (other === e || other.kind !== e.kind) continue;
    const otherAi = other.ai;
    const theirs = otherAi === null ? null : targetOf(otherAi, ctx);
    if (theirs === null) continue;
    const firing = holdsFireTurn(other);
    if (!firing && !rangedAble(other, ctx, theirs)) continue;
    const d = distance(other.x, other.y, theirs.x, theirs.y);
    if (firing || d < mine || (d === mine && other.id < e.id)) ahead++;
  }
  return ahead < cap;
}

/**
 * Запас «вплотную» для взаимоуступа: тела в контакте (сумма радиусов) и чуть
 * ближе. Порог представления, не баланс [К].
 */
const YIELD_CONTACT_EPS = 0.05;

/**
 * Доля шага, ниже которой сдвиг считается «упёрся», а не «идёт»: прижимаясь к
 * союзнику, враг ползёт вдоль него на доли процента шага. [game]-эвристика
 * представления, не баланс [К].
 */
const WALK_MIN_FRACTION = 0.25;

/** Итог шага тела: идёт, скользит вдоль препятствия по одной оси или упёрся. */
type StepResult = 'moved' | 'slidX' | 'slidY' | 'blocked';

/**
 * Тот же итог шага, но «упёрся» разделён по тому, КТО запер: 'body' — тело
 * (союзник, лежащая кукла, оперативник), 'blocked' — стена. Телу — правило
 * союзников (settle), стене — скольжение вдоль неё.
 */
type Advance = StepResult | 'body';

/** Сдвинулся ли враг (кадр ходьбы) по итогу шага. */
function isWalking(result: Advance): boolean {
  return result === 'moved' || result === 'slidX' || result === 'slidY';
}

/** Сдвиг по результату slide(): ось, по которой тело реально пошло. */
function classify(e: EntityState, x0: number, y0: number): StepResult {
  const mx = e.x !== x0;
  const my = e.y !== y0;
  if (mx && my) return 'moved';
  return mx ? 'slidX' : 'slidY';
}

/**
 * СТЕНА ПОВОДКА постового (ПСТ-5, [К] POST.leashRadiusCells): круг вокруг
 * точки поста, дальше которого шаг в погоне и поиске не уводит тело.
 * `leashLimit` ≤ 0 — повода нет (враг без поста, патруль-возврат, босс: его
 * поводок — кламп цели шага, leashTarget). Ставит и снимает stepEnemy вокруг
 * moveByMode одного врага; читает только tryStep — единственный примитив
 * шага тела врага (прямой, боком, дуга, уступка, смещение солдата). Числа, а
 * не объект: без аллокации на тик, как общий буфер `blocking` ниже.
 */
let leashX = 0;
let leashY = 0;
let leashLimit = 0;

/**
 * Последний пробный шаг запер поводок (а не стена, тело или нулевой сдвиг):
 * ставится tryStep вместе с откатом позиции. Читает advance — упёршемуся в
 * поводок боковое скольжение запрещено (иначе враг ходил по дуге круга туда и
 * обратно: голова наружу заперта, оба «бока» идут вдоль окружности в разные
 * стороны — маятник кадром ходьбы; найдено прогоном SUMWOLF-363 на скелете R8).
 */
let leashHit = false;

/**
 * Шаг увёл тело за стену поводка: точка (x, y) дальше `leashLimit` от поста
 * И дальше от поста, чем точка начала шага (x0, y0). Второе условие —
 * возврат: оказавшись за кругом (спрыгнул с кромки), постовый шагает к посту
 * свободно, запереть его снаружи круг нельзя. Точка в круге — всегда свободна.
 */
function beyondLeash(x: number, y: number, x0: number, y0: number): boolean {
  const dx = x - leashX;
  const dy = y - leashY;
  const far = dx * dx + dy * dy;
  if (far <= leashLimit * leashLimit) return false;
  const ox = x0 - leashX;
  const oy = y0 - leashY;
  return far > ox * ox + oy * oy;
}

/** Пробный шаг: null — тело прошло меньше четверти шага, и позиция возвращена.
 * `allowFall` — спрыгивание с кромки (FALL, SUMWOLF-315): только прямой шаг
 * к цели ниже, решение mayDescendByFall.
 * Шаг за стену поводка (Пост, ПСТ-5) возвращает позицию тем же путём, что и
 * нулевой сдвиг: для вызывающих это «не прошло», walk без сдвига не бывает. */
function tryStep(e: EntityState, ctx: AiContext, dirX: number, dirY: number, x0: number, y0: number, step: number, allowFall = false): StepResult | null {
  slide(e, dirX * step, dirY * step, ctx.map, ctx.solids, ctx.blockers, allowFall);
  // Поводок постового (ПСТ-5): шаг, уводящий тело за круг поводка, не проходит.
  if (leashLimit > 0 && beyondLeash(e.x, e.y, x0, y0)) {
    e.x = x0;
    e.y = y0;
    leashHit = true;
    return null;
  }
  leashHit = false;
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
 * тела × [К] FIRE.speedPct для Искры в Ауре огня. Без обеих Аур арифметика
 * прежняя, бит в бит: (speed × 100) / 100 не обязано равняться speed, поэтому
 * множитель огня применяется к уже посчитанному шагу и только Искрой в Ауре.
 */
function stepLength(e: EntityState, ctx: AiContext): number {
  const pct = ctx.enemySpeedPct(e.x, e.y);
  const base = pct === 100 ? e.speed * TICK_SEC : ((e.speed * pct) / 100) * TICK_SEC;
  if (!sparkInFireAura(e, ctx.map)) return base;
  return (base * FIRE.speedPct) / 100;
}

// ─────────────────────────────────────────────────────────────────────────────
// Тела союзников: кто запер шаг, правило ожидания и обхода (SUMWOLF-47)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Кто запер последний шаг тела — общий буфер без аллокаций. Заполняет
 * findBlockingBodies в тот же тик и тому же врагу, чей шаг вернул 'body';
 * читают noteStep (копирует id в состояние ИИ) и onBodyBlock. Между записью и
 * чтением другого шага нет — буфер всегда принадлежит обрабатываемому шагу.
 */
const blocking: EntityState[] = [];
let blockingDormant: EntityState | null = null;

/** Задевает ли точка (qx, qy) круг тела радиуса rb с центром (bx, by)? */
function touchesBody(qx: number, qy: number, bx: number, by: number, rb: number): boolean {
  const dx = qx - bx;
  const dy = qy - by;
  return dx * dx + dy * dy < rb * rb;
}

/**
 * Тела, запиравшие шаг на (dx, dy): проверяются все три точки, которые мог
 * попробовать slide() — только по x, только по y и обе сразу. Результат — в
 * общем буфере: союзники по возрастанию id, первая лежащая кукла среди них,
 * блокировал ли оперативник. false — тел на пути нет: шаг заперла стена.
 * Тела на другом полу slide() не замечает (collision.ts, ADR-0008 п. 6) — здесь
 * они тоже не запирали: иначе шаг у ступени-стены читался как «упёрся в тело».
 */
function findBlockingBodies(e: EntityState, ctx: AiContext, x0: number, y0: number, dx: number, dy: number): boolean {
  blocking.length = 0;
  blockingDormant = null;
  const contact = e.radius + BODY_RADIUS;
  const floor = floorUnder(ctx.map, x0, y0);
  // Каждый живой оперативник — тело (ADR-0007); труп выпадает из целей следующей сборкой.
  let operative = false;
  for (const target of ctx.targets) {
    if (!bodiesOverlapZ(floor, floorUnder(ctx.map, target.x, target.y))) continue;
    if (
      !touchesBody(x0 + dx, y0, target.x, target.y, contact) &&
      !touchesBody(x0, y0 + dy, target.x, target.y, contact) &&
      !touchesBody(x0 + dx, y0 + dy, target.x, target.y, contact)
    ) {
      continue;
    }
    operative = true;
    break;
  }
  for (const other of ctx.enemies) {
    if (other === e) continue;
    if (!bodiesOverlapZ(floor, floorUnder(ctx.map, other.x, other.y))) continue;
    const rr = e.radius + other.radius;
    if (
      !touchesBody(x0 + dx, y0, other.x, other.y, rr) &&
      !touchesBody(x0, y0 + dy, other.x, other.y, rr) &&
      !touchesBody(x0 + dx, y0 + dy, other.x, other.y, rr)
    ) {
      continue;
    }
    blocking.push(other);
    if (blockingDormant === null && other.puppetState === 'dormant') blockingDormant = other;
  }
  return operative || blocking.length > 0;
}

/**
 * Ближайший СОЮЗНИК впереди — в полосе шага к цели (ширина — сумма радиусов
 * тел) и не дальше `reach` от границы своего тела; null — впереди союзников
 * нет. Оперативник не считается: его тело не обходят, в него упёршийся ждёт.
 */
function allyAhead(e: EntityState, ctx: AiContext, dirX: number, dirY: number, reach: number): EntityState | null {
  let best: EntityState | null = null;
  let bestGap = reach;
  const floor = floorUnder(ctx.map, e.x, e.y);
  for (const other of ctx.enemies) {
    if (other === e) continue;
    // Союзник на другом полу — не препятствие на этом пути (ADR-0008 п. 6).
    if (!bodiesOverlapZ(floor, floorUnder(ctx.map, other.x, other.y))) continue;
    const dx = other.x - e.x;
    const dy = other.y - e.y;
    const along = dx * dirX + dy * dirY;
    const rr = e.radius + other.radius;
    const side2 = dx * dx + dy * dy - along * along;
    // Позади врага или вне полосы тела.
    if (along <= 0 || side2 > rr * rr) continue;
    const gap = along - Math.sqrt(rr * rr - side2);
    if (gap < bestGap) {
      bestGap = gap;
      best = other;
    }
  }
  return best;
}

/** Запомнить итог шага: кем он заперт — телом, стеной — или не заперт. */
function noteStep(ai: AiState, ctx: AiContext, result: Advance): void {
  ai.blockedTick = -1;
  ai.wallTick = -1;
  if (result === 'blocked') {
    ai.wallTick = ctx.tick;
    return;
  }
  if (result !== 'body') return;
  ai.blockedTick = ctx.tick;
  ai.blockedBy.length = 0;
  for (const other of blocking) ai.blockedBy.push(other.id);
}

/**
 * Шаг тела в направлении (единичный вектор dirX, dirY). Упёршемуся скольжение
 * всё равно двигает вдоль препятствия на доли шага — такая поза не ходьба, а
 * стояние: сдвиг меньше четверти шага ВОЗВРАЩАЕТСЯ. Поэтому «walk ⇔ сдвинулся»
 * выполняется точно.
 *
 * Упёршись В СТЕНУ, тело не застывает, а соскользняет ВДОЛЬ неё: шаг боком
 * (сначала слева от направления, потом справа) — так оно огибает простенок и
 * угол. Без этого идущий напрямую мог навсегда застыть у угла стены: шаг по
 * одной оси заблокирован, по другой — крупицы. В теснине, где боком тоже стена,
 * тело остаётся на месте.
 *
 * Упёршись В ТЕЛО, боком не шагает: те шажки только топтались на месте в толпе
 * у цели. Шаг возвращает 'body' — что дальше, решает правило тел (settle).
 *
 * `allowFall` — спрыгивание с кромки (FALL, SUMWOLF-315): разрешение доходит
 * только до ПРЯМОГО шага — боковые шаги у кромки строгие, чтобы соскользнувшее
 * вдоль препятствия тело не снесло с соседней кромки.
 *
 * ПОВОДОК (Пост, ПСТ-5): прямой шаг, запертый поводком, боком не обходится —
 * враг стоит, как у стены пути-нет. Стена поводка — окружность: оба боковых
 * шага идут вдоль неё в разные стороны, и враг ходил бы маятником.
 */
function advance(e: EntityState, ctx: AiContext, dirX: number, dirY: number, allowFall = false): Advance {
  const step = stepLength(e, ctx);
  if (step <= 0) return 'blocked';
  const x0 = e.x;
  const y0 = e.y;
  leashHit = false;
  const head = tryStep(e, ctx, dirX, dirY, x0, y0, step, allowFall);
  if (head !== null) return head;
  if (leashHit) return 'blocked';
  if (findBlockingBodies(e, ctx, x0, y0, dirX * step, dirY * step)) return 'body';
  // Боком: поворот направления на +90° (влево), затем на −90° (вправо).
  for (let side = 1; side >= -1; side -= 2) {
    const along = tryStep(e, ctx, -dirY * side, dirX * side, x0, y0, step);
    if (along !== null) {
      e.angle = atan2(dirX * side, -dirY * side);
      return along;
    }
  }
  return 'blocked';
}

/**
 * Шаг врага в направлении (dx, dy); смотрит туда же и упёршийся. Со скольжением
 * вдоль стены (slide) или без него: без — когда пути нет и враг идёт напрямую,
 * пока не упрётся (скольжение вбок превращало это в дрожь на углу).
 *
 * `allowFall` — спрыгивание с кромки (FALL, SUMWOLF-315): прямой шаг к цели
 * ниже с разрешением схода; advance при нём не зовётся — скольжение у кромки
 * не соседствует с прыжком.
 */
function stepDir(e: EntityState, ai: AiState, ctx: AiContext, dx: number, dy: number, slide: boolean, allowFall = false): Advance {
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return 'blocked';
  const dirX = dx / len;
  const dirY = dy / len;
  e.angle = atan2(dy, dx);
  let result: Advance;
  if (slide) {
    result = advance(e, ctx, dirX, dirY);
  } else {
    const step = stepLength(e, ctx);
    const head = step <= 0 ? null : tryStep(e, ctx, dirX, dirY, e.x, e.y, step, allowFall);
    result = head !== null ? head : findBlockingBodies(e, ctx, e.x, e.y, dirX * step, dirY * step) ? 'body' : 'blocked';
  }
  noteStep(ai, ctx, result);
  return result;
}

/**
 * Завершить шаг к точке (aimX, aimY): упёрся в тело — правило тел; иначе идёт
 * или стоит.
 */
function settle(e: EntityState, ai: AiState, ctx: AiContext, result: Advance, aimX: number, aimY: number): boolean {
  return result === 'body' ? onBodyBlock(e, ai, ctx, aimX, aimY) : result !== 'blocked';
}

/** Дистанция врага до своей цели шага; без цели (патруль, ожидание) — бесконечность. */
function goalDistance(e: EntityState): number {
  const ai = e.ai;
  if (ai === null || !ai.goalSet) return Infinity;
  return distance(e.x, e.y, ai.goalX, ai.goalY);
}

/** Право первого хода: у того, чья цель ближе; при равенстве — у меньшего id. */
function hasPriority(e: EntityState, other: EntityState): boolean {
  const mine = goalDistance(e);
  const theirs = goalDistance(other);
  return mine === theirs ? e.id < other.id : mine < theirs;
}

/**
 * Шаг БОКОМ от направления на цель шага (aimX, aimY): перпендикуляр к нему,
 * side +1 — влево, −1 — вправо. Враг смещается вдоль стены или вдоль тела
 * союзника, глядя на цель (взгляд держит arcAround). true — шаг прошёл.
 */
function stepAside(e: EntityState, ctx: AiContext, aimX: number, aimY: number, side: number, step: number): boolean {
  const ax = aimX - e.x;
  const ay = aimY - e.y;
  const len = Math.sqrt(ax * ax + ay * ay);
  if (len === 0) return false;
  return tryStep(e, ctx, (-ay * side) / len, (ax * side) / len, e.x, e.y, step) !== null;
}

/** Шаг боком в клине (stepAroundBody): рядом с союзником на этой стороне есть место для тела — и шаг прошёл. */
function wedgeAside(
  e: EntityState,
  ctx: AiContext,
  other: EntityState,
  aimX: number,
  aimY: number,
  side: number,
  step: number,
): boolean {
  return roomAside(e, ctx, other, aimX, aimY, side) && stepAside(e, ctx, aimX, aimY, side, step);
}

/**
 * Место рядом с союзником на стороне `side` от направления на цель шага:
 * точка, где тело врага стоит ВПЛОТНУЮ к союзнику сбоку (сумма радиусов),
 * свободна от стен. Без такого места боковой шаг бессмыслен — мимо союзника
 * телу не пройти (проход шириной в клетку: рядом с телом 0,6 стены не дальше
 * 0,4), и враг ждёт, как и раньше, не притаптываясь к стене.
 */
function roomAside(e: EntityState, ctx: AiContext, other: EntityState, aimX: number, aimY: number, side: number): boolean {
  const ax = aimX - e.x;
  const ay = aimY - e.y;
  const len = Math.sqrt(ax * ax + ay * ay);
  if (len === 0) return false;
  const contact = e.radius + other.radius;
  const px = other.x + ((-ay * side) / len) * contact;
  const py = other.y + ((ax * side) / len) * contact;
  // Пол тела врага — от него считается Ступень соседних клеток: точка на другом
  // полу телу не подходит, даже если свободна там (ADR-0008 п. 6).
  return isFree(ctx.map, px, py, e.radius, [], null, ctx.blockers, floorUnder(ctx.map, e.x, e.y));
}

/**
 * Союзник уже у ЦЕЛИ врага — стоит от неё не дальше радиуса удара врага: по
 * ней он и бьёт. За таким очередь: враг ждёт (onBodyBlock). Союзник же, до
 * цели врага далеко стоящий, — не очередь, а препятствие на пути (клин).
 */
function allyAtGoal(e: EntityState, other: EntityState): boolean {
  const ai = e.ai;
  const reach = e.enemy === null || e.enemy.melee === null ? 0 : e.enemy.melee.rangeCells;
  return ai !== null && ai.goalSet && distance(other.x, other.y, ai.goalX, ai.goalY) <= reach;
}

/**
 * Обойти союзника по дуге (местный обход). Союзник не взаимно запер врага — он
 * просто стоит между врагом и точкой (aimX, aimY), куда враг идёт сейчас:
 * стреляющий из горловины, бьющая в упор кукла, лежащая кукла на открытом месте.
 * Клеточного обхода мало: оба в одной клетке.
 *
 * Промежуточная точка — за точкой касания круга союзника (сумма радиусов тел):
 * направление «союзник → цель», повёрнутое на угол касания в ту сторону, где
 * уже стоит враг. Шаг к ней скользит по телу союзника (slide) — враг идёт по
 * дуге, глядя на цель. Пройдена точка касания — прямой шаг к цели свободен,
 * обход кончается сам. Сторона — где враг стоит; если там стена — другая.
 *
 * КЛИН (SUMWOLF-106) — `pressed`: союзник сам запер последний шаг врага,
 * идущего к цели, а дуги не выходит, хотя телу пройти можно:
 *  - точка касания на стороне врага — в стене: союзник прижал его к стене, и
 *    между их телами остаётся зазор, в который телу поместиться можно, а
 *    промежуточной точке (она на целый радиус дальше точки касания) — нет.
 *    Шаг к точке другой стороны идёт сквозь союзника и врага не сдвигает.
 *  - цель шага — вплотную к союзнику (промежуточная клетка пути у него под
 *    телом): касания нет, дуги нет. Очередью это будет, только если союзник
 *    уже у цели врага (allyAtGoal) — тогда враг ждёт, как и раньше.
 * Тогда не обход, а шаг БОКОМ (stepAside) — вдоль стены, в ту же сторону, как
 * бок о стену в advance: враг смещается вдоль тела союзника, и прямой шаг к
 * цели освобождается — обход кончается сам. Боком некуда (зазора для тела
 * нет) — шаг не получается, и враг ждёт, как и раньше: очередь в проход
 * шириной в клетку не меняется. Без клина (`pressed` false — обход с целью
 * без упора) — как было.
 *
 * До правила кукла волны, вставшая за Кукловодом у угла стены в нише логова,
 * видела оперативника в 3 кл и стояла кадром простоя 90 с (спека баланса §10.5).
 *
 * ПАТРУЛЬ БЕЗ ЦЕЛИ (SUMWOLF-132) обходит союзника только вокруг СВОЕЙ стороны
 * и только в точку, свободную для тела среди остальных тел — иначе дуги нет:
 *  - другая сторона для него — не обход, а путь сквозь союзника. Точка касания
 *    на своей стороне то в стене (союзник у стены), то свободна, а шаг к ней
 *    запирает угол стены то через тик, то нет — и дуга срывалась на другую
 *    сторону, чтобы через тик-два вернуться: прижатый союзником к стене
 *    патрульный шагал туда-сюда на ±0,015 кл кадром ходьбы, не поворачивая
 *    взгляда (300 сидов — 6 окон до 0,82 с; в постановке — пока союзник стоит);
 *  - зажатый между двумя стоящими союзниками (промежуток уже тела) патрульный
 *    ходил по дуге вокруг одного — до другого, и обратно (0,58 с): точка
 *    обхода вокруг ближайшего всякий раз за вторым.
 * Теперь дуги нет — патрульный, как и у стены, стоит и передумывает (stepWander).
 *
 * true — враг сдвинулся; false — обхода нет (с обеих сторон стена или другие
 * тела; патрульному — своя сторона заперта): стоит.
 */
function stepAroundBody(
  e: EntityState,
  ctx: AiContext,
  other: EntityState,
  aimX: number,
  aimY: number,
  pressed: boolean,
): boolean {
  const contact = e.radius + other.radius;
  const gx = aimX - other.x;
  const gy = aimY - other.y;
  const toAim = Math.sqrt(gx * gx + gy * gy);
  const step = stepLength(e, ctx);
  if (step <= 0) return false;
  // Сторона врага относительно оси «союзник → цель шага»: знак векторного
  // произведения; +1 — слева от направления на цель, −1 — справа.
  const cross = gx * (e.y - other.y) - gy * (e.x - other.x);
  const first = cross >= 0 ? 1 : -1;
  if (toAim <= contact) {
    // Цель шага — вплотную к союзнику (или в нём): касания нет, дуги нет.
    if (!pressed || allyAtGoal(e, other)) return false;
    return wedgeAside(e, ctx, other, aimX, aimY, first, step) || wedgeAside(e, ctx, other, aimX, aimY, -first, step);
  }
  const half = acos(Math.min(1, contact / toAim));
  const base = atan2(gy, gx);
  const reach = contact + e.radius;
  // Без цели шага (патруль; с целью дугу зовут только идущие к ней — onBodyBlock
  // с pressed = goalSet и обход по полю пути) дуга строже: только своя сторона
  // и только в точку, свободную для тела среди остальных тел.
  const wander = e.ai !== null && !e.ai.goalSet;
  const sides = wander ? 1 : 2;
  // Пол тела врага: точку обхода проверяем относительного него (ADR-0008 п. 6).
  const floor = floorUnder(ctx.map, e.x, e.y);
  for (let i = 0; i < sides; i++) {
    const side = i === 0 ? first : -first;
    const wx = other.x + cos(base + side * half) * reach;
    const wy = other.y + sin(base + side * half) * reach;
    if (!isFree(ctx.map, wx, wy, e.radius, wander ? ctx.solids : [], wander ? e : null, ctx.blockers, floor)) {
      // Та сторона занята — стеной (патрульному — и чужим телом). Заперший шаг
      // союзник — клин: шаг боком в ту же сторону, если рядом с ним есть место
      // для тела; не вышло — другая сторона (патрульному второй попытки нет).
      if (pressed && wedgeAside(e, ctx, other, aimX, aimY, side, step)) return true;
      continue;
    }
    const len = Math.sqrt((wx - e.x) * (wx - e.x) + (wy - e.y) * (wy - e.y));
    if (len === 0) continue;
    if (tryStep(e, ctx, (wx - e.x) / len, (wy - e.y) / len, e.x, e.y, step) !== null) return true;
  }
  return false;
}

/**
 * Шаг дуги вокруг союзника, глядя на цель: враг обходит боком, не поворачиваясь
 * к союзнику. `pressed` — союзник сам запер шаг врага, идущего к цели
 * (onBodyBlock): в клине разрешён боковой шаг (stepAroundBody).
 */
function arcAround(
  e: EntityState,
  ctx: AiContext,
  other: EntityState,
  aimX: number,
  aimY: number,
  pressed: boolean = false,
): boolean {
  const facing = e.angle;
  const stepped = stepAroundBody(e, ctx, other, aimX, aimY, pressed);
  e.angle = facing;
  return stepped;
}

/**
 * Шаг к точке (aimX, aimY) упёрся в ТЕЛО — «кто это» уже в общем буфере
 * (noteStep того же шага). Вызывается только сразу после шага, вернувшего 'body'.
 *
 *  - ЛЕЖАЩАЯ КУКЛА на пути у идущего к цели: счётчик упора растёт; на
 *    PUPPETEER.wakeByNudgeTicks кукла поднята (boss.ts) — она идёт к цели
 *    первой и освобождает проход. Счётчик суммарный: подталкивания рвутся, когда
 *    прибывающие союзники расталкивают подпиравшего; без цели (патруль,
 *    ожидание) и после подъёма счётчик обнуляется.
 *  - СОЮЗНИК с правом первого хода, стоящий вплотную, которому враг мешает:
 *    запер ВЗАИМНО (тот тоже упёрся в него — в этом или прошлом тике) либо
 *    прижат стеной и не может скользнуть вплотную. УСТУПИТЬ — шаг прочь от
 *    него, глядя на цель, и постоять YIELD_TICKS. Двое в «карманах» по бокам
 *    проёма иначе кружат друг вокруг друга: каждому нужна одна ось.
 *  - Прочий СОЮЗНИК на пути: обойти по дуге (stepAroundBody), глядя на цель;
 *    дуги не выходит, а телу пройти можно, — шагом боком вдоль стены (клин).
 *    Патрульному без цели дуга — только вокруг своей стороны и в свободную
 *    для тела точку: не вышло — стоит и передумывает (stepWander), как
 *    упёршийся в стену.
 *  - ОПЕРАТИВНИК, обхода нет (стены, другие тела): ЖДАТЬ (кадр простоя).
 *    В очереди за идущим союзником отступать некуда: шаги назад-вперёд были бы
 *    той же дрожью.
 *
 * true — враг сдвинулся (уступил дорогу или обошёл); false — стоит.
 */
function onBodyBlock(e: EntityState, ai: AiState, ctx: AiContext, aimX: number, aimY: number): boolean {
  if (!ai.goalSet) {
    ai.pushTicks = 0;
  } else if (blockingDormant !== null) {
    ai.pushTicks++;
    if (ai.pushTicks >= PUPPETEER.wakeByNudgeTicks) {
      ctx.nudgePuppet(blockingDormant, ai.goalX, ai.goalY, ai.targetId);
      ai.pushTicks = 0;
    }
  }
  let around: EntityState | null = null;
  let aroundDist = Infinity;
  for (const other of blocking) {
    const d = distance(e.x, e.y, other.x, other.y);
    // Лежащая кукла не ходит — уступить ей дорогу нельзя.
    if (other.puppetState !== 'dormant' && !hasPriority(e, other) && d <= e.radius + other.radius + YIELD_CONTACT_EPS) {
      const otherAi = other.ai;
      const mutual = otherAi !== null && otherAi.blockedTick >= ctx.tick - 1 && otherAi.blockedBy.includes(e.id);
      const pressedToWall = otherAi !== null && otherAi.wallTick >= ctx.tick - 1;
      if (mutual || pressedToWall) {
        ai.yieldUntilTick = ctx.tick + YIELD_TICKS;
        const dx = e.x - other.x;
        const dy = e.y - other.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len === 0) return false;
        const facing = e.angle;
        const back = advance(e, ctx, dx / len, dy / len);
        e.angle = facing;
        return isWalking(back);
      }
    }
    if (d < aroundDist) {
      aroundDist = d;
      around = other;
    }
  }
  // Обходят ближайшего запиравшего, глядя на цель. Идущего к цели союзник
  // запер сам — в клине разрешён шаг боком вдоль стены (stepAroundBody,
  // SUMWOLF-106); блуждающему без цели (патруль) клин не нужен — упёршись, он
  // и так передумывает через паузу, а дуга ему — только вокруг своей стороны
  // и в свободную для тела точку (SUMWOLF-132): иначе он топтался на месте —
  // у стены и меж двух союзников.
  if (around === null) return false;
  return arcAround(e, ctx, around, aimX, aimY, ai.goalSet);
}

/**
 * Шаг к цели по прямой заперт телом: идти в ОБХОД занятых клеток — вторым полем
 * пути (path.ts). Обхода нет: `blocked` говорит, был ли прямой шаг уже
 * заперт телом в этом тике (запись о блокировке тогда ещё в силе — правило тел
 * применяется сразу); иначе враг в обходе и `ahead` — союзник впереди: дуга
 * вокруг него; нет и его — прямой шаг со скольжением вдоль стены.
 */
function aroundBody(
  e: EntityState,
  ai: AiState,
  ctx: AiContext,
  tx: number,
  ty: number,
  blocked: boolean,
  ahead: EntityState | null = null,
): boolean {
  const cx = Math.floor(e.x);
  const cy = Math.floor(e.y);
  const around = ctx.nextStepAroundAllies(cx, cy, Math.floor(tx), Math.floor(ty));
  if (around !== STEP_NONE) {
    const wx = cx + stepDx(around) + 0.5;
    const wy = cy + stepDy(around) + 0.5;
    return settle(e, ai, ctx, stepDir(e, ai, ctx, wx - e.x, wy - e.y, true), wx, wy);
  }
  if (blocked) return onBodyBlock(e, ai, ctx, tx, ty);
  // В обходе (ahead — союзник впереди): дуга вокруг него, а не пробный прямой
  // шаг — иначе шаг с дуги на прямую и обратно дёргал бы врага каждый тик.
  // Лежащую куклу не обходят наугад: шаг к цели упрётся в неё — и счётчик
  // упора (подъём толчком) продолжит идти (onBodyBlock).
  if (ahead !== null && ahead.puppetState !== 'dormant') return arcAround(e, ctx, ahead, tx, ty);
  return settle(e, ai, ctx, stepDir(e, ai, ctx, tx - e.x, ty - e.y, true), tx, ty);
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
  if (dx * dx + dy * dy >= GAZE_FREEZE_CELLS * GAZE_FREEZE_CELLS) e.angle = atan2(dy, dx);
}

/**
 * ГОТОВ ЛИ ВРАГ СПРЫГНУТЬ С КРОМКИ К ЦЕЛИ (FALL, SUMWOLF-315, [К] ПАД-4;
 * ADR-0011 §Б). Правило осторожности — [К] stats.ts:
 *  - БОССАМ запрещено всегда ([К] FALL.bossDescendForbidden — канон «вожак
 *    на посту»: осёдланный вожак и Кукловод не рискуют телом);
 *  - только в ПОГОНЕ (chase) — патруль и поиск кромку не покидают;
 *  - цель НИЖЕ и в ПРЯМОЙ ВИДИМОСТИ (луч от глаза к глазу — стены, двери и
 *    Силовое поле закрывают);
 *  - перепад пола в пределах [К] ПАД-4 aiDescendMaxDropUnits (выше враг
 *    «стоит у кромки, как у стены» — теряет цель);
 *  - МАРШРУТА нет: ветка зовётся, только когда поле пути дало STEP_NONE —
 *    лестница или рампа до цели означают ребро графа, и путь предпочтителен
 *    («спуск по ним предпочтителен, падение — последний шаг, не маршрут»,
 *    ADR-0011 §Б): спрыгивание — последнее средство.
 *  - ПОСТОВОМУ запрещено всегда (Пост, ПСТ-5; SUMWOLF-363 — поведенческий
 *    фикс по поручению спеки Ф4 порции 2 §11.5: «если постовый на кромке всё
 *    же сходит — поведенческий фикс»). Спрыгнувший на пост НЕ возвращается:
 *    прыжок возможен, только когда маршрута к цели нет, — цель и пост в разных
 *    частях графа пути, значит, и обратного ребра снизу вверх тоже нет
 *    (подъём больше Ступени — стена). На R3 пулемётчик «в гнезде» (полка 21,
 *    перепад ≤ ПАД-4) при первом же контакте снизу прыгал на пол и навсегда
 *    стоял под своим гнездом (прогон tmp/363/r3-nest.mjs) — против ПСТ-1/4
 *    («враг держит клетку спавна», «возвращается на пост»). Пост на высоте
 *    стоит и бьёт сверху; спуск СТУПЕНЯМИ (≤ ВЫ-1) в пределах поводка остаётся
 *    — по нему постовой возвращается (R3: гнездо → настил 12).
 *
 * Сам спуск — прямой шаг к цели с разрешением падения (stepDir allowFall):
 * пересёк кромку — пол клетки под телом скачет вниз, падение мгновенное в sim
 * (плавность — интерполяция глаза рендера, волна 311).
 */
function mayDescendByFall(e: EntityState, ai: AiState, ctx: AiContext, tx: number, ty: number): boolean {
  if (FALL.bossDescendForbidden && isBossKind(e.kind)) return false;
  // Пост кромку не покидает вовсе (ПСТ-5; держит клетку спавна — ПСТ-1).
  if (e.post !== null) return false;
  if (ai.mode !== 'chase') return false;
  const target = targetOf(ai, ctx);
  if (target === null) return false;
  const drop = floorUnder(ctx.map, e.x, e.y) - floorUnder(ctx.map, tx, ty);
  if (drop <= HEIGHTS.stepHeightUnits || drop > FALL.aiDescendMaxDropUnits) return false;
  return ctx.lineOfSightToTarget(target, e.x, e.y);
}

/**
 * Идти к цели (tx, ty): напрямую, если прямая проходима для тела, иначе по
 * полю пути — к центру следующей клетки.
 *
 * ТЕЛА СОЮЗНИКОВ (SUMWOLF-47). Шаг по прямой заперт телом — враг идёт в обход
 * занятых клеток (aroundBody), а когда обхода нет — ждёт либо уступает
 * (onBodyBlock). Обход двух видов: клетками (поле обхода) и по дуге вокруг
 * союзника в своей клетке (stepAroundBody). В обходе враг держится, пока
 * впереди (с запасом радиуса) есть союзник (ai.detour): выйди он из обхода на
 * первом свободном шаге, следующий шаг тут же упёрлся бы снова, и враг шёл бы
 * рывками «прямой — дуга», дёргая взгляд.
 *
 * По полю пути: следующая клетка (или ещё одна дальше — обход начинается до
 * упора) занята союзником — шаг берётся из поля обхода; обхода нет — враг
 * идёт, как вёл путь, и ждёт за союзником. В обходе враг держится, пока обход
 * не совпадёт с путём: выйди он раньше, путь вёл бы его назад, в ту же
 * занятую клетку.
 *
 * ПУТИ НЕТ: враг идёт напрямую, пока не упрётся в стену, — и стоит.
 * Скольжение вбок здесь было последним средством, но превращало цель в стене
 * (поводок Кукловода) в дрожь на углу.
 *
 * ПОСТОВОЙ В ПОГОНЕ И ПОИСКЕ (Пост, ПСТ-3; SUMWOLF-363) ходит без поля пути —
 * только прямым шагом, а непроходимая прямая для него — та же ветка, что
 * «пути нет» (напрямую до упора). Поле пути вело его прочь от оперативника:
 * цель шага на окружности поводка оказывалась за кромкой на другом полу, и
 * кратчайший маршрут к ней шел назад, к лестнице, — гарпунщик полуюта,
 * увидев оперативника на палубе, разворачивался и шёл на запад к трапу, а
 * стена поводка на границе круга превращала его в маятник (прогон на скелете
 * R8: 60 ходьбы из 60 тиков). Возврат на пост (patrol) путём пользуется, как
 * прежде: вернувшийся по ступеням с настила поднимается тем же маршрутом.
 *
 * Вплотную к цели (ближе GAZE_FREEZE_CELLS) враг стоит: шаг мельче точности
 * позиции только раскачивал бы его вокруг цели, разворачивая взгляд то вперёд,
 * то назад, — а с ним и слепой сектор alertFovDeg. Иначе поиск у последней
 * известной позиции превращался бы в круговое сканирование.
 */
function approach(e: EntityState, ai: AiState, ctx: AiContext, tx: number, ty: number): boolean {
  const toX = tx - e.x;
  const toY = ty - e.y;
  if (toX * toX + toY * toY < GAZE_FREEZE_CELLS * GAZE_FREEZE_CELLS) return false;
  // Тонкий луч дешевле выборки: закрыт он — тело тем более не пройдёт.
  if (
    lineClear(ctx.map, ctx.blockers, e.x, e.y, tx, ty) &&
    isWalkableLine(ctx.map, e.x, e.y, tx, ty, e.radius, ctx.blockers)
  ) {
    const len = Math.sqrt(toX * toX + toY * toY);
    const dirX = toX / len;
    const dirY = toY / len;
    // В обходе враг держится, пока впереди (с запасом радиуса) есть союзник.
    const ahead = ai.detour ? allyAhead(e, ctx, dirX, dirY, stepLength(e, ctx) + e.radius) : null;
    if (ai.detour && ahead === null) ai.detour = false;
    if (!ai.detour) {
      const head = stepDir(e, ai, ctx, toX, toY, true);
      if (head !== 'body') return head !== 'blocked';
      ai.detour = true;
      return aroundBody(e, ai, ctx, tx, ty, true);
    }
    return aroundBody(e, ai, ctx, tx, ty, false, ahead);
  }
  const cx = Math.floor(e.x);
  const cy = Math.floor(e.y);
  const cellX = Math.floor(tx);
  const cellY = Math.floor(ty);
  // Постовой в погоне и поиске — без поля пути (ПСТ-3): напрямую до упора.
  // Спрыгивания здесь нет: постовому оно запрещено всегда (mayDescendByFall).
  if (e.post !== null && ai.mode !== 'patrol') {
    return settle(e, ai, ctx, stepDir(e, ai, ctx, toX, toY, false), tx, ty);
  }
  const dir = ctx.nextStep(cx, cy, cellX, cellY);
  if (dir === STEP_NONE) {
    // Маршрута нет (лестницы/рампы исчезли бы из графа раньше): цель ниже,
    // видна и перепад в пределах [К] ПАД-4 — спрыгнуть с кромки (mayDescendByFall).
    if (mayDescendByFall(e, ai, ctx, tx, ty)) {
      return settle(e, ai, ctx, stepDir(e, ai, ctx, toX, toY, false, true), tx, ty);
    }
    return settle(e, ai, ctx, stepDir(e, ai, ctx, toX, toY, false), tx, ty);
  }
  const nx = cx + stepDx(dir);
  const ny = cy + stepDy(dir);
  // Клетка пути занята союзником — эта или следующая (обход начинается до
  // упора) — либо враг ещё в обходе: шаг берётся из поля обхода. Обход
  // совпал с путём — союзники на маршруте кончились, обход снят.
  const after = ctx.nextStep(nx, ny, cellX, cellY);
  const around =
    ai.detour ||
    ctx.cellOccupied(nx, ny) ||
    (after !== STEP_NONE && ctx.cellOccupied(nx + stepDx(after), ny + stepDy(after)))
      ? ctx.nextStepAroundAllies(cx, cy, cellX, cellY)
      : STEP_NONE;
  if (around !== STEP_NONE) ai.detour = around !== dir;
  const stepX = around === STEP_NONE ? nx : cx + stepDx(around);
  const stepY = around === STEP_NONE ? ny : cy + stepDy(around);
  return settle(e, ai, ctx, stepDir(e, ai, ctx, stepX + 0.5 - e.x, stepY + 0.5 - e.y, true), stepX + 0.5, stepY + 0.5);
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
  // Блуждание поворачивает врага только шагом: стоя (в том числе с нулевой
  // скоростью — так смотрят в спину подходящему), он смотрит, куда смотрел.
  const facing = e.angle;
  const x0 = e.x;
  const y0 = e.y;
  const moved = stepDir(e, ai, ctx, cos(w.heading), sin(w.heading), true);
  if (!isWalking(moved)) {
    e.angle = facing;
    if (moved === 'body' && onBodyBlock(e, ai, ctx, e.x + cos(w.heading), e.y + sin(w.heading))) return true;
    // Упёрся (в стену или в союзника): стоит и через паузу передумывает.
    w.mode = 'stand';
    w.ticksLeft = randInt(rng, ENEMY_PATROL.blockedTicksMin, ENEMY_PATROL.blockedTicksMax);
    return false;
  }
  // Идти и смотреть туда, куда шаг прошёл ФАКТИЧЕСКИ. Прежде замысел ставился
  // по знаку СВОЕЙ компоненты — верно лишь для скольжения прямого шага. Итог
  // шага боком (advance) — тот же slidX/slidY, и в углу замысел разворачивался
  // ПРОТИВ сдвига, в стену: вбок, назад, вбок — по треугольнику одного шага до
  // конца фазы ходьбы (до 2,5 с walk на месте, взгляд дёргался на 90° каждый
  // тик). А пока шаг боком шёл вдоль обеих осей, замысел оставался в стену —
  // качели «влево-вправо» на том же месте. Теперь шаг боком поворачивает
  // патруль вдоль себя: враг обходит угол, а не упирается в него лбом.
  w.heading = atan2(e.y - y0, e.x - x0);
  e.angle = w.heading;
  return true;
}

/**
 * Солдат: держит дистанцию, отходит лишнего, после очереди смещается вбок.
 * (dx, dy) — от солдата к ИЗВЕСТНОЙ позиции оперативника. На манёвре —
 * смещении вбок и отходе — солдат смотрит на неё, идёт боком: иначе после
 * каждой очереди цель выходила бы из сектора alertFovDeg и он терял бы её
 * (спека §6.5, п. 7). Упёршись — тоже смотрит на цель: отходить некуда, стрелять есть куда.
 *
 * (dx, dy) и `dist` — до ЦЕЛИ ШАГА (ai.goalX/Y): у солдата без поста это
 * известная позиция; у постового (ПСТ-3) — точка поводка. Сближение,
 * смещение вбок и отход идут к ней и от неё, а стену поводка (tryStep) не
 * переходит ни один из трёх манёвров: смещение вбок и отход — те же шаги
 * тела, что и сближение.
 */
function stepSoldier(e: EntityState, ai: AiState, ctx: AiContext, dist: number, dx: number, dy: number): boolean {
  const strafe = ai.strafe;
  if (strafe !== null) {
    const moved = settle(e, ai, ctx, stepDir(e, ai, ctx, strafe.dirX, strafe.dirY, true), ai.goalX, ai.goalY);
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
  if (dist > SOLDIER.keepMaxCells) return approach(e, ai, ctx, ai.goalX, ai.goalY);
  if (dist < SOLDIER.keepMinCells) {
    // Слишком близко: отойти прочь от известной позиции, если там проходимо;
    // иначе стоять и стрелять. Вплотную к позиции — некуда отступать и взгляд замирает.
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < GAZE_FREEZE_CELLS) return false;
    const moved = isWalkableLine(ctx.map, e.x, e.y, e.x - (dx / len) * 0.5, e.y - (dy / len) * 0.5, e.radius, ctx.blockers)
      ? settle(e, ai, ctx, stepDir(e, ai, ctx, -dx, -dy, true), e.x - dx, e.y - dy)
      : false;
    faceTarget(e, dx, dy);
    return moved;
  }
  faceTarget(e, dx, dy);
  return false;
}

/**
 * Точка (x, y), ограниченная кругом поводка `radius` вокруг поста `post`:
 * внутри круга — сама точка, дальше поста — точка на окружности поводка в
 * её сторону. Одно правило на два повода (Пост, ПСТ-3 — «обобщение
 * leashTarget»: босс — ctx.puppeteerPost, постовый рядовой — своя точка
 * EntityState.post).
 */
function clampToLeash(x: number, y: number, post: { readonly x: number; readonly y: number }, radius: number): { x: number; y: number } {
  const dx = x - post.x;
  const dy = y - post.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len <= radius) return { x, y };
  return { x: post.x + (dx / len) * radius, y: post.y + (dy / len) * radius };
}

/**
 * Цель шага босса — известная позиция оперативника, ограниченная кругом
 * поводка PUPPETEER.leashRadiusCells вокруг поста (спека §6.5, п. 8; пост —
 * точка спавна босса, у R1 это пост Проповедника — SUMWOLF-302): дальше
 * поста не отпускает — точка на окружности поводка в сторону оперативника.
 *
 * Без поводка Кукловод шёл за отступившим оперативником через карман прохода
 * и вставал в дверном проёме логова — в 8 кл от поста, держа под ударом
 * коридор у двери. С поводком он остаётся в зале: образ канона, ст. 1703 —
 * Кукловод бережёт себя, держа часть кукол вдали от боёв.
 *
 * Постовые рядовые сюда не входят: у босса нет EntityState.post (ПСТ-1),
 * их поводок читает moveByMode из своей точки. Боссу с поводком нужен лишь
 * кламп цели шага: его каркас шагает только approach к ней, обходов союзников
 * в логове нет, стена поводка (tryStep) ему не ставится.
 */
function leashTarget(ai: AiState, ctx: AiContext): { x: number; y: number } {
  const post = ctx.puppeteerPost;
  if (post === null) return { x: ai.knownX, y: ai.knownY };
  return clampToLeash(ai.knownX, ai.knownY, post, PUPPETEER.leashRadiusCells);
}

/**
 * ПАТРУЛЬ ПОСТОВОГО (Пост, ПСТ-2/ПСТ-4; SUMWOLF-360): не бродит — стоит в
 * клетке поста, смотрит по углу спавна. Не на посту (потерял цель, поиск
 * истёк) — идёт к точке поста шагом по общему правилу пути, не телепортом;
 * на посту — стоит. rng не читается: фазы ENEMY_PATROL для постового не
 * разыгрываются, детерминизм Рейда без постовых не меняется.
 *
 * ГРАНИЦА БЕЗ ДРОЖИ: «идти» — не ближе GAZE_FREEZE_CELLS к точке поста, и
 * тем же порогом останавливается approach — нет зазора, где один решает
 * «идти», а другой возвращает нулевой шаг кадром ходьбы; стоящий не
 * сдвигается, значит, и решения не меняются тик в тик. Точка поста — позиция
 * спавна, свободная для тела (spawnEntities), так что враг приходит в неё
 * и оказывается в клетке поста (ПСТ-5: «в клетке поста ≥ 90 % тиков»).
 *
 * Цель шага (ai.goalX/Y) — точка поста: по ней считается право первого хода
 * (hasPriority) — у возвращающегося цель ближе, чем у бродящего без цели.
 */
function standPost(e: EntityState, ai: AiState, ctx: AiContext): boolean {
  const post = e.post;
  if (post === null) return false;
  const dx = post.x - e.x;
  const dy = post.y - e.y;
  if (dx * dx + dy * dy >= GAZE_FREEZE_CELLS * GAZE_FREEZE_CELLS) {
    ai.goalSet = true;
    ai.goalX = post.x;
    ai.goalY = post.y;
    return approach(e, ai, ctx, post.x, post.y);
  }
  // На посту: смотрит по углу спавна (смотрящего шаг не поворачивал).
  e.angle = ai.postAngle;
  return false;
}

/**
 * Шаг постового в погоне и поиске окончен (ПСТ-3): не сдвинулся — стоит на
 * границе поводка или за запертым проходом и смотрит на ИЗВЕСТНУЮ позицию
 * (куда шёл, но не пустил поводок), а не туда, куда смотрел. Сдвинувшемуся
 * взгляд ставит шаг. true — враг сдвинулся.
 */
function stoodAtLeash(e: EntityState, ai: AiState, moved: boolean): boolean {
  if (!moved) faceTarget(e, ai.knownX - e.x, ai.knownY - e.y);
  return moved;
}

/**
 * Движение по состоянию; true — враг сдвинулся. Решает, куда идти: патруль,
 * к известной позиции (погоня или поиск) или на дистанцию солдата. Заодно
 * назначает цель шага (ai.goalX/Y, goalSet) — по ней считается право первого
 * хода между союзниками (hasPriority).
 */
function moveByMode(e: EntityState, ai: AiState, ctx: AiContext): boolean {
  if (ai.mode === 'patrol') {
    // Бродят только рядовые (рейдеры, солдаты, виды R3/R4 — класс
    // isRankAndFile, SUMWOLF-341); активная кукла без цели и босс в ожидании
    // стоят на месте. Кукле без цели цель приносит Кукловод (boss.ts,
    // stepPuppets, В-18): пока он жив и знает позицию оперативника, приказ
    // приходит до шага врагов — и кукла шагает тем же тиком.
    ai.goalSet = false;
    // Постовой не бродит: стоит на посту или возвращается к нему (ПСТ-2/4).
    if (e.post !== null) return standPost(e, ai, ctx);
    if (!isRankAndFile(e)) return false;
    return stepWander(e, ai, ctx);
  }
  const balance = e.enemy;
  if (!ai.knowsPlayer || balance === null) {
    ai.goalSet = false;
    return false;
  }
  // Цель шага и взгляда — ИЗВЕСТНАЯ позиция, не истинная: враг, который
  // оперативника не видит, не знает, где тот стоит сейчас (спека §6.5, п. 5).
  // Постовой (ПСТ-3): цель шага ограничена кругом поводка вокруг ТОЧКИ
  // ПОСТА — та же формула, что поводок босса (clampToLeash). Врагу без поста
  // цель шага — сама известная позиция, бит в бит прежняя.
  const post = e.post;
  const aim = post === null ? null : clampToLeash(ai.knownX, ai.knownY, post, POST.leashRadiusCells);
  const goalX = aim === null ? ai.knownX : aim.x;
  const goalY = aim === null ? ai.knownY : aim.y;
  const dx = goalX - e.x;
  const dy = goalY - e.y;
  ai.goalSet = true;
  ai.goalX = goalX;
  ai.goalY = goalY;
  if (isBossKind(e.kind)) {
    // Поводок читается и в поиске: потеряв оперативника из виду, босс ищет у
    // последней известной позиции — но не дальше поводка от поста (общий
    // каркас: Кукловод §6.2, Проповедник — SUMWOLF-302, пост тот же).
    const target = leashTarget(ai, ctx);
    ai.goalX = target.x;
    ai.goalY = target.y;
    if (ai.mode === 'search') return approach(e, ai, ctx, target.x, target.y);
    // В дальности дальней атаки босс стоит и бьёт; без нужной удару видимости
    // (укрытие — psychicNeedsLineOfSight / beamNeedsLineOfSight) — надвигается.
    const ranged = balance.ranged;
    const reach = distance(e.x, e.y, ai.knownX, ai.knownY);
    // Зрительный контакт — с ЦЕЛЬЮ Кукловода; своей цели нет (узнал позицию
    // шумом) — с любой живой, какой открыт взгляд.
    const sight = targetOf(ai, ctx) ?? anyTargetInSight(e, ctx);
    if (ranged !== null && reach <= ranged.rangeCells && sight !== null && rangedSightClear(e, ctx, sight)) return false;
    return approach(e, ai, ctx, target.x, target.y);
  }
  if (ai.mode === 'search') {
    return post === null ? approach(e, ai, ctx, goalX, goalY) : stoodAtLeash(e, ai, approach(e, ai, ctx, goalX, goalY));
  }
  // Дистанция и направление — до цели шага: у врага без поста это известная
  // позиция (как прежде), у постового — точка поводка: солдат держит
  // дистанцию до того, куда ему дойти разрешено, а ближник «в радиусе удара»
  // стоит, не топча границу поводка.
  const dist = distance(e.x, e.y, goalX, goalY);
  if (e.kind === 'soldier') return stepSoldier(e, ai, ctx, dist, dx, dy);
  const melee = balance.melee;
  // Ближний бой: в радиусе удара враг стоит и бьёт — радиус тот же, что у
  // самого удара (цель на другом полу из радиуса выпадает, floorsOverlap).
  // Смотрит на ИЗВЕСТНУЮ позицию (куда бьёт): у врага без поста это та же
  // точка, что цель шага; у постового на границе поводка они расходятся.
  if (melee !== null && dist <= melee.rangeCells && floorsOverlap(ctx.map, e.x, e.y, goalX, goalY)) {
    faceTarget(e, ai.knownX - e.x, ai.knownY - e.y);
    return false;
  }
  return post === null ? approach(e, ai, ctx, goalX, goalY) : stoodAtLeash(e, ai, approach(e, ai, ctx, goalX, goalY));
}

/**
 * Записать геометрию Огненной струи на тике выстрела (SUMWOLF-308; только
 * Проповедник — зовёт fireShot): из записи (JetBeamState, entities.ts) boss.ts
 * строит сегменты канала fx в течение JET_BEAM_LIFE_TICKS тиков. `dz` — наклон
 * луча урона (Δz на клетку пути к глазу цели, ВЫ-4), `len` — видимая длина:
 * до центра цели (попал), до стены/поля (упёрся) или вся дальность (мимо).
 * Детерминизм: все поля — производные позиций и карты на тике выстрела, rng
 * не читается. Запись живёт до следующего выстрела: истёкшую читать бессмысленно
 * (preacherFx смотрит untilTick), стирать её — лишняя ветка.
 */
function setJetBeam(e: EntityState, ctx: AiContext, angle: number, len: number, dz: number): void {
  e.jetBeam = {
    x: e.x,
    y: e.y,
    z: eyeAt(ctx.map, e.x, e.y),
    dz,
    angle,
    len,
    // untilTick считается по МЕТКАМ снапшота: stepSim шагает мир на ctx.tick
    // и увеличивает счётчик в конце шага — снапшот с меткой T показывает мир
    // шага T − 1. Выстрел виден с метки ctx.tick + 1; последний кадр пламени —
    // метка ctx.tick + JET_BEAM_LIFE_TICKS: всего 8 кадров (выстрел + 7).
    untilTick: ctx.tick + JET_BEAM_LIFE_TICKS,
  };
}

/**
 * Выстрел врага по его цели: луч с разбросом, модель спеки §3.3.
 * С высотами (ADR-0008 п. 7–8) луч выходит из глаза врага и ведётся к глазу
 * цели — та же вертикальная автонаводка [К] ВЫ-4, что у оперативника. Промах
 * по уклону — луч тот же: препятствие для поглощения полем ищется им же.
 */
function fireShot(e: EntityState, atk: AttackBalance, ctx: AiContext, target: AiTarget, dx: number, dy: number): void {
  const base = atan2(dy, dx);
  // Разброса нет — и вызова rng нет: число обращений зависит только от состояния.
  const theta = atk.spreadDeg > 0 ? (ctx.rng() - 0.5) * 2 * atk.spreadDeg * DEG_TO_RAD : 0;
  const dirX = cos(base + theta);
  const dirY = sin(base + theta);
  e.angle = base;
  // Удару, которому зрительный контакт не нужен, укрытие не помеха: та же
  // геометрия попадания, но луч не обрывается о стену.
  const needsSight = rangedNeedsLineOfSight(e);
  const z0 = eyeAt(ctx.map, e.x, e.y);
  const zt = eyeAt(ctx.map, target.x, target.y);
  const along = needsSight
    ? rayHitsCircle(
        ctx.map,
        ctx.blockers,
        e.x,
        e.y,
        dirX,
        dirY,
        atk.rangeCells,
        target.x,
        target.y,
        PLAYER.hitRadius,
        z0,
        zt,
      )
    : circleAlongRay(e.x, e.y, dirX, dirY, atk.rangeCells, target.x, target.y, PLAYER.hitRadius);
  if (along < 0) {
    // Луч не дошёл: промах, стена — или Силовое поле Инженера, которое для врага
    // та же стена. Поле её поглощает (fields.ts). Удар без
    // зрительного контакта никуда не летит — ему поля на пути нет. Наклон луча
    // к цели тот же, что у проверки попадания: на единицу ПУТИ по лучу (проекция
    // цели на луч, как rayHitsCircle), а не на единицу дистанции до неё — при
    // разбросе это расходится на 1/cos θ. Цель в нуле пути — горизонталь.
    const alongAim = (target.x - e.x) * dirX + (target.y - e.y) * dirY;
    const slope = alongAim > 0 ? (zt - z0) / alongAim : 0;
    const obstacle = needsSight ? rayHitCell(ctx.map, ctx.blockers, e.x, e.y, dirX, dirY, atk.rangeCells, z0, slope) : null;
    if (obstacle !== null) ctx.absorbByFieldCell(obstacle.cx, obstacle.cy);
    // Луч струи виден и в промахе: упёрся в стену или Силовое поле — пламя до
    // него, мимо всего — на всю дальность (SUMWOLF-308).
    if (e.kind === 'preacher') {
      setJetBeam(e, ctx, base, obstacle !== null ? obstacle.dist : atk.rangeCells, slope);
    }
    return;
  }
  // Атака босса — Аура Храмовника режет её отдельно (combat.ts, bossAttack):
  // психический удар Кукловода; Огненная струя Проповедника (SUMWOLF-302) —
  // тот же флаг. Броню цели пропускает только психоудар (ст. 1467,
  // psychicIgnoresArmor); струя — физический жар, Броню учитывает
  // (PREACHER.beamIgnoresArmor: false).
  const bossAttack = isBossKind(e.kind);
  const ignoresArmor = e.kind === 'puppeteer' && PUPPETEER.psychicIgnoresArmor;
  // Струя Проповедника: пламя до центра цели тем же тиком, что и урон
  // (наклон — тот же, что у луча урона; SUMWOLF-308). Психоудар Кукловода —
  // не струя: канал fx не пишется.
  if (e.kind === 'preacher') {
    setJetBeam(e, ctx, base, along, along > 0 ? (zt - z0) / along : 0);
  }
  // Аура огня дальний урон не растёт: [К] FIRE.rangedDamagePct = 100 — функция
  // возвращает то же число до всяких проверок (fire.ts); правилу одна точка входа.
  ctx.hitPlayer(target, fireAttackDamage(e, ctx.map, 'ranged', atk.damage), ignoresArmor, e.x, e.y, bossAttack);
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
  const target = targetOf(ai, ctx);
  // Цели нет среди живых — атаковать некого: замах впустую уходит в восстановление.
  if (target === null) {
    beginRecovery(e, ai, ctx, 0, 0);
    return false;
  }
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const dist = distance(e.x, e.y, target.x, target.y);
  if (attack.kind === 'melee') {
    // Телеграф 0,3 с: оперативник успевает отойти — удар мимо. Цель на другом
    // полу — тоже мимо: интервалы высоты не пересекаются (inMeleeReach — радиус
    // удара и высота одним условием).
    if (inMeleeReach(e, ctx, target)) {
      // Урон удара — по клетке тела в тик удара: Искра в Ауре огня бьёт × [К]
      // FIRE.meleeDamagePct, floor (fire.ts); враг в замахе стоит, так что
      // клетка та же, что в начале замаха.
      ctx.hitPlayer(target, fireAttackDamage(e, ctx.map, 'melee', attack.atk.damage), false, e.x, e.y, false);
    }
    beginRecovery(e, ai, ctx, dx, dy);
    return false;
  }
  // Дальняя атака: выход из дальности, укрытие (нужное удару), союзник на
  // линии огня или выход из досягаемости автонаводки ([К] ВЫ-4) срывает замах.
  if (dist > attack.atk.rangeCells || !aimReaches(e, ctx, target) || !rangedLaneClear(e, ctx, target)) {
    beginRecovery(e, ai, ctx, dx, dy);
    return false;
  }
  fireShot(e, attack.atk, ctx, target, dx, dy);
  attack.shotsLeft--;
  if (attack.shotsLeft > 0) {
    attack.nextShotTick += attack.atk.burstIntervalTicks;
    return true;
  }
  beginRecovery(e, ai, ctx, dx, dy);
  return false;
}

/**
 * Реакция на этом тике, тики: [К] ENEMIES[kind].reactionTicks, для Искры в Ауре
 * огня — × [К] FIRE.reactionPct, округление до целого тика, как у замаха Ауры
 * Храмовника (windupTicksOf): 30 → 15, 36 → 18. Вне Ауры — ровно [К].
 */
function reactionTicksOf(e: EntityState, ctx: AiContext, balance: EnemyBalance): number {
  return sparkInFireAura(e, ctx.map) ? Math.round((balance.reactionTicks * FIRE.reactionPct) / 100) : balance.reactionTicks;
}

/** Начать замах, если пришло время реакции и цель в досягаемости. */
function tryStartAttack(e: EntityState, ai: AiState, ctx: AiContext): void {
  if (ai.attack !== null || !ai.seesPlayer) return;
  const balance = e.enemy;
  const target = targetOf(ai, ctx);
  if (balance === null || target === null) return;
  if (ctx.tick - ai.alertTick < reactionTicksOf(e, ctx, balance)) return;
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const melee = balance.melee;
  let kind: 'melee' | 'ranged' = 'melee';
  let atk: AttackBalance | null = null;
  // Радиус удара — с тем же условием высоты, что у самого удара (inMeleeReach).
  if (melee !== null && inMeleeReach(e, ctx, target)) {
    atk = melee;
  } else {
    const ranged = balance.ranged;
    // Дальняя атака рядового: враг вправе начать её (rangedAble — те же условия,
    // что читает очередь; здесь они выполнены: не в боли, цель вне радиуса
    // удара) и очередь подошла (огневая дисциплина). Не подошла — враг не
    // стоит на замахе, а идёт сближаться.
    if (ranged !== null && rangedAble(e, ctx, target) && fireTurn(e, ctx)) {
      atk = ranged;
      kind = 'ranged';
    }
  }
  if (atk === null) return;
  e.angle = atan2(dy, dx);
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

  // Ближайшая видимая цель — своя; при равенстве — меньший номер (ADR-0007 п. 3).
  const seen = nearestVisibleTarget(e, ctx, ai.mode !== 'patrol');
  perceive(ai, seen);
  if (seen !== null) ai.targetId = seen.id;
  // Видит только чужими глазами (Кукловод — глазами кукол): номер и позицию
  // этой цели принёс boss.ts тем же тиком (stepPuppets идёт до шага врагов).
  const target = seen ?? targetOf(ai, ctx);
  if (ai.seesPlayer && target !== null) {
    wakeUp(e, ai, ctx, target.x, target.y, seen !== null);
  } else if (ai.mode === 'chase') {
    // Потерял из виду: поиск у последней известной позиции.
    ai.mode = 'search';
    ai.searchUntilTick = tick + COMBAT.enemySearchTicks;
  }
  if (ai.mode === 'search' && tick >= ai.searchUntilTick) {
    ai.mode = 'patrol';
    ai.knowsPlayer = false;
    ai.targetId = null;
  }
  e.alerted = ai.mode !== 'patrol';

  if (ai.attack !== null && stepAttack(e, ai, ctx)) return;

  // Замах начинается ДО шага: начавши его, враг в этом тике стоит — кадр
  // атаки никогда не совпадает с движением (walk ⇔ сдвинулся, pain/attack — нет).
  tryStartAttack(e, ai, ctx);
  if (ai.attack !== null && ai.attack.phase === 'windup') return;

  // Уступивший дорогу стоит выдержку: союзнику нужно время пройти.
  // FALL (SUMWOLF-315): пол до шага — спрыгивание с кромки (mayDescendByFall)
  // скачет полом клетки под телом вниз; перепад выше порога [К] ПАД-1 — урон
  // по тем же числам, что у оперативника ([К] §3Б.1), конвейер среды
  // (combat.ts: «Убито» не растёт, Кукловода гибель куклы будит без волн).
  // На плоской карте замеров нет (hasHeights): шаг ИИ бит в бит прежний.
  const trackFall = hasHeights(ctx.map);
  const floorBefore = trackFall ? floorUnder(ctx.map, e.x, e.y) : 0;
  // Стена поводка постового (ПСТ-3/5): в погоне и поиске шаг не уводит тело
  // дальше POST.leashRadiusCells + шаг от точки поста. В патруле повода нет:
  // возврат идёт по общему правилу пути (ПСТ-4) — в том числе дальним маршрутом
  // после спрыгивания с кромки. Ставится и снимается в пределах шага одного
  // врага; предел — с запасом в шаг: клетки пути и дуги обхода союзников
  // дискретны и могут лежать за кругом поводка («плюс шаг», ПСТ-5).
  const post = e.post;
  if (post !== null && ai.mode !== 'patrol') {
    leashX = post.x;
    leashY = post.y;
    leashLimit = POST.leashRadiusCells + stepLength(e, ctx);
  }
  const moved = tick < ai.yieldUntilTick ? false : moveByMode(e, ai, ctx);
  leashLimit = 0;
  if (trackFall) {
    const drop = floorBefore - floorUnder(ctx.map, e.x, e.y);
    if (drop > FALL.damageThresholdUnits) ctx.hitEnemyByFall(e, drop);
  }
  startAnim(e, moved ? 'walk' : 'idle', tick);
}
