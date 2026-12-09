/**
 * Оперативник МИСП: состояние, шаг, двери, подборы и Точка эвакуации
 * (SUMWOLF-10 — движение по карте Рейда; арсенал, огонь и подборы груза —
 * SUMWOLF-5; классы — скорость, ресурс и способности — SUMWOLF-6; Отряд —
 * ADR-0007, SUMWOLF-148).
 *
 * ОТРЯД (ADR-0007 п. 2–3). Оперативников в Рейде от одного до SQUAD_MAX — по
 * одному на место (место 0 — клавиатура и мышь Игрока 1, места 1–4 — геймпады).
 * Здесь — ОДИН оперативник: каждая функция получает его аргументом (`p`);
 * обход Отряда по возрастанию номера — в sim.ts. Сингл — Отряд из одного, и
 * все его правила одиночному Рейду дают прежнее (ОТ-0).
 *
 * Оперативник ходит по той же геометрии, что и враги (collision.ts): скользит
 * вдоль стен и не проходит сквозь живых врагов и закрытые двери. Силовому полю
 * Инженера он не мешает: оперативник проходит сквозь поле (fields.ts).
 * Оперативники друг для друга НЕ тела (SQUAD.operativesBlockEachOther):
 * проходят друг сквозь друга — общий экран не запирает Отряд в горловинах
 * (В-16: в проём проходит один). Для врагов каждый живой оперативник — тело
 * (SimState.solids), труп — нет. Здоровье, Броня, скорость и ресурс — класса
 * (CLASSES, data/stats.ts); без класса — база: 100 HP, без Брони, скорость
 * PLAYER.moveSpeedPerSec, 0 / 0. Поворот — общий (PLAYER.turnSpeedRadPerSec).
 * На всплеске Адреналина Штурмовик быстрее в COMBAT.adrenalineRateNum / Den
 * раз (abilities.ts).
 *
 * КРОМКА ПАДЕНИЯ (FALL, SUMWOLF-315, [К] §3А.1): шаг оперативника разрешает
 * сход с кромки (slide с allowFall — спуск больше Ступени не стена), и
 * приземление ниже порога [К] ПАД-1 бьёт по шкале ПАД-2 — прямой HP-съём с
 * armor-шагом (combat.ts damagePlayerByWorld; architect-развилка 2026-12-06:
 * среда — не враг, ×СЛ-1 не действует, Щит Сил не расходуется — конвейер
 * атаки, не среды). Падение — скачок пола клетки под телом: в sim мгновенный,
 * плавность докатывает интерполяция глаза рендера (волна 311). Кромкой служит
 * и конец рампы над нижним полом: боковая кромка рампы — падение по общему
 * правилу высот; торец рампы — стык ≤ Ступени ([К] РАМП-2, компилятор
 * отвергает больший — ADR-0011 §А.3). Исход при гибели — штатный 'death' (killOperative, combat.ts),
 * особой причины нет; событие playerHit несёт код причины 'fall'
 * (SUMWOLF-320).
 *
 * КЛАСС входит в sim один раз — при создании Рейда (ADR-0006): classId
 * приходит в createPlayer, сеттера нет. Неизвестный id — ошибка данных Рейда,
 * старт падает исключением. '' — Рейд без класса (фикстуры смоуков).
 *
 * ПОДБОРЫ — проходом, без USE (PLAYER.pickupRadius, центр — центр), в
 * порядке id сущностей. Полезная нагрузка предмета — ItemSpawn.itemId, а не
 * вид (spriteKey): ствол на полу и пропуск видом не отличаются. Подбирается
 * только то, что даёт эффект: аптечка на полном HP и ящик без конечных
 * патронов остаются на полу. Ствол идёт в свой слот и в руки (Э-10b), а если
 * слот занят — меняется со стоявшим в нём местами (Э-10c, dropSwappedWeapon).
 * В Отряде предмет достаётся первому прошедшему по номеру (ADR-0007 п. 3:
 * спорящих решает меньший номер): обход оперативников — по возрастанию.
 *
 * ТОЧКА ЭВАКУАЦИИ — сущность Рейда, одна на Рейд (SimState.evacPoint; ставит
 * sim при сборке — state.ts). Её ключ спрайта называет Этап Рейда
 * (evacPointSpriteKey): закрытая не светится, открытая — светится знаком.
 * Подбора у неё нет: полезной нагрузки (itemId) сцена не несёт. Исход
 * 'evacuation' — любой живой оперативник в радиусе (SQUAD.evacuation
 * 'anyLiving', ОТ-5).
 *
 * РЕСУРС КЛАССА (resource / resourceMax в снапшоте) — одно число на класс, и у
 * каждого класса оно своё: Щит Сил, Заряды Адреналина, Устройства, Перегрев,
 * Аура, Инъекторы. Отдельных полей «щит» или «заряды» в контракте нет (types.ts
 * — architect): подпись и форму (шкала, пипсы) задаёт classId. Здесь и в
 * abilities.ts решено, ЧТО хранит это число; пишут его abilities.ts, fields.ts
 * и perseus.ts, а Щит снимает combat.ts.
 *
 * КАДР ОПЕРАТИВА (PlayerSnapshot.anim / animPhase, контракт types.ts) — для
 * тех, кто смотрит на него со стороны (общий экран: спрайты союзников).
 * Правило выставляет шаг (walk ⇔ сдвинулся, иначе idle), выстрел (attack, тот
 * же тик, что playerShot — weapons.ts) и гибель (death, combat.ts).
 *
 * ЧТО ЗДЕСЬ ЕЩЁ НЕ ПОСТРОЕНО (заглушки, не выдумывать): секреты (SUMWOLF-9).
 */
import { applyAmmoCrate, createArsenal, pickWeapon, type ArsenalState, type WeaponState } from './arsenal';
import { adrenalineBurstActive, classResource, createAbilities, type AbilityState } from './abilities';
import { startAnim, type AnimCore } from './anim';
import type { IntentDir } from './commands';
import type { Body } from './collision';
import { BODY_RADIUS, MOVED_NONE, bodiesOverlapZ, slide } from './collision';
import { damagePlayerByWorld, healPlayer } from './combat';
import { CLASSES, COMBAT, FALL, INJECTORS, PICKUPS, PITCH, PLAYER, SCOUT, type ClassBalance, type ResourceKind } from './data/stats';
import type { RaidPlayerSpawn } from './data/raid-map';
import { ITEM_KEY_PREFIX, type EntityState } from './entities';
import { cos, sin } from './math';
import { TICK_SEC } from './tick';
import { SQUAD_MAX, type PlayerId, type SimEvent } from './types';
import { floorUnder, hasHeights } from './world';
import type { SimState } from './state';

/**
 * Canonical-ключи спрайта Точки эвакуации (объявляет src/assets/sprites.ts;
 * конвенция — у EntityKind, types.ts). Ключ называет и вид, и состояние;
 * выставляет его ТОЛЬКО sim — по Этапу Рейда (evacPointSpriteKey), в тот же
 * тик, что Snapshot.stage. Здесь — литералы: словарь src/assets sim
 * импортировать не может (ADR-0004 п. 3), совпадение с ним — за visuals.
 */
export const EVAC_POINT_CLOSED_KEY = 'item:evac-closed';
export const EVAC_POINT_OPEN_KEY = 'item:evac';

/**
 * Ключ сущности Точки эвакуации по Этапу Рейда (ADR-0004 п. 14): Кукловод
 * погиб — Точка открыта, знак светится; иначе закрыта и не светится. Та же
 * производная от флага гибели Кукловода, что и Snapshot.stage (state.ts), —
 * расходиться в одном снапшоте они не могут. Второго хранимого поля нет.
 */
export function evacPointSpriteKey(bossDead: boolean): string {
  return bossDead ? EVAC_POINT_OPEN_KEY : EVAC_POINT_CLOSED_KEY;
}

/** Словарь классов для поиска по строковому id (classId приходит строкой). */
const CLASSES_BY_ID: Readonly<Record<string, ClassBalance | undefined>> = CLASSES;

/** Здоровье без класса (''): база 100 HP — фикстуры смоуков, не игровой класс. */
const NO_CLASS_MAX_HP = 100;

/** Броня класса оперативника, % (CLASSES.armorPct): 0 без класса. */
export function classArmorPct(classId: string): number {
  return CLASSES_BY_ID[classId]?.armorPct ?? 0;
}

/** Скорость класса, клеток/с (CLASSES.speedPerSec — 2,7–3,6): без класса — база PLAYER.moveSpeedPerSec. */
export function classSpeedPerSec(classId: string): number {
  return CLASSES_BY_ID[classId]?.speedPerSec ?? PLAYER.moveSpeedPerSec;
}

/**
 * Дальность обнаружения оперативника врагами, % от их дальности зрения:
 * Разведчика замечают с половины (И-10: SCOUT.detectionPct), остальных — 100.
 * Особенность Разведчика пассивна: действует на взгляды всех врагов, включая
 * кукол — «вход в зону волны» читается глазами куклы волны (boss.ts), поэтому
 * волны включаются для Разведчика позже. В Отряде дальность — свойство ЦЕЛИ
 * (ADR-0007 п. 3): Разведчика замечают с половины, стоящего рядом Воина
 * Ордена — с полной.
 */
export function classDetectionPct(classId: string): number {
  return classId === 'scout' ? SCOUT.detectionPct : 100;
}

/** Число — номер оперативника в Отряде (PlayerId, types.ts): целое 0..SQUAD_MAX−1. Границу sim проверяет сам. */
function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SQUAD_MAX;
}

/**
 * Оперативник МИСП — внутреннее состояние. Мутирует только sim.
 *
 * Структурно содержит всё, что врагу нужно знать о цели (AiTarget, ai.ts):
 * номер, позицию и дальность обнаружения — поэтому живые оперативники и есть
 * список целей ИИ (SimState.targets), без копий.
 */
export interface PlayerState extends Body, AnimCore {
  /** Номер в Отряде (ADR-0007): место 0..SQUAD_MAX−1, он же playerId событий. */
  readonly id: PlayerId;
  angle: number;
  /**
   * Наклон взгляда (GLOSSARY; ADR-0010 §А), целые единицы 1/256
   * (PITCH_UNITS_PER_SLOPE): старт 0 — нейтраль, предел ±192 зажимает
   * stepPlayer ([К] ПР-2). Автовозврата нет; читают бой (weapons.ts,
   * perseus.ts) и кадр (снапшот, PlayerSnapshot.pitch).
   */
  pitch: number;
  moveIntent: IntentDir;
  /**
   * Движение в стороны (SUMWOLF-312, StrafeCmd): −1 влево, 0 — нет, 1 вправо —
   * уровень, как moveIntent. Скорость та же [К] speedPerSec; диагональ
   * «вперёд + в стороны» нормализуется в stepPlayer — по диагонали не быстрее.
   */
  strafeIntent: IntentDir;
  turnIntent: IntentDir;
  /** Сумма приращений AngleDeltaCmd за тик (mouse-look): входит в угол шагом и обнуляется. */
  angleDelta: number;
  /** Сумма приращений PitchDeltaCmd за тик: входит в Наклон шагом и обнуляется тем же шагом. */
  pitchDelta: number;
  readonly classId: string;
  hp: number;
  readonly maxHp: number;
  /** Броня класса, % (CLASSES.armorPct): шаг входящего урона (combat.ts). */
  readonly armorPct: number;
  /** Скорость класса, клеток/с (CLASSES.speedPerSec); без класса — PLAYER.moveSpeedPerSec. */
  readonly speedPerSec: number;
  /**
   * Дальность обнаружения этого оперативника врагами, % от их дальности
   * зрения (classDetectionPct): свойство ЦЕЛИ — Разведчика замечают с половины.
   */
  readonly detectionPct: number;
  /** Ресурс класса и его максимум: Щит Сил, Заряды Адреналина, Устройства, Перегрев, Аура, Инъекторы (шапка). */
  resource: number;
  readonly resourceMax: number;
  /** Какой это ресурс (CLASSES.resource) — форма ячейки HUD и то, что делает способность. */
  readonly resourceKind: ResourceKind;
  /** Способности класса (SUMWOLF-6): состояние всплеска, Ауры, инъектора и регенерации Щита (abilities.ts). */
  readonly abilities: AbilityState;
  /** Арсенал: стволы, боеприпасы, курок и «Персей» Оператора (arsenal.ts). */
  readonly arsenal: ArsenalState;
  /** Собранные ключи-пропуска МИСП, id ярусов (SUMWOLF-9). */
  readonly passIds: string[];
  /**
   * Собранные ключи-пропуска МИСП — ЯРУСЫ (SUMWOLF-36). passIds — устаревшее
   * поле, навсегда пустое.
   */
  readonly passTiers: number[];
  kills: number;
  /**
   * Погиб (ADR-0007; контракт PlayerSnapshot.dead): с тика, когда здоровье
   * дошло до нуля, до конца Рейда; назад не возвращается — лечения мёртвого
   * нет, hp при этом 0. Для sim погибшего уже нет: не принимает команды, не
   * цель, не тело; его способности и оружие не шагают. Ставит combat.ts
   * (killOperative) — единственная точка гибели.
   */
  dead: boolean;
  /** Тик гибели; -1, пока жив. */
  deathTick: number;
}

/**
 * Оперативник на Точке входа своего места: позицию и направление взгляда
 * задаёт spawn из данных Рейда (RaidMapData.playerSpawns[id]), класс — состав
 * Отряда при создании Рейда (state.ts). Активен «Судья» (стартовый пистолет),
 * у Оператора — «Персей» (arsenal.ts). Ресурс на старте —
 * CLASSES.resourceStart: Щит Сил и Аура полны, три Устройства и три Инъектора
 * при себе, Заряды Адреналина и Перегрев — с нуля. rng не читается.
 */
export function createPlayer(id: PlayerId, spawn: RaidPlayerSpawn, classId: string = ''): PlayerState {
  if (!isPlayerId(id)) {
    throw new Error(`Номер оперативника в Отряде ${String(id)}: ожидается целое 0..${SQUAD_MAX - 1} (SQUAD_MAX, types.ts)`);
  }
  const balance = classId === '' ? undefined : CLASSES_BY_ID[classId];
  if (balance === undefined && classId !== '') {
    throw new Error(`Неизвестный класс оперативника «${classId}»: его нет в CLASSES (data/stats.ts)`);
  }
  const maxHp = balance?.maxHp ?? NO_CLASS_MAX_HP;
  const arsenal = createArsenal(classId);
  return {
    id,
    x: spawn.x,
    y: spawn.y,
    radius: BODY_RADIUS,
    angle: spawn.angle,
    pitch: 0,
    moveIntent: 0,
    strafeIntent: 0,
    turnIntent: 0,
    angleDelta: 0,
    pitchDelta: 0,
    classId,
    hp: maxHp,
    maxHp,
    armorPct: classArmorPct(classId),
    speedPerSec: classSpeedPerSec(classId),
    detectionPct: classDetectionPct(classId),
    resource: balance?.resourceStart ?? 0,
    resourceMax: balance?.resourceMax ?? 0,
    resourceKind: classResource(classId),
    abilities: createAbilities(),
    arsenal,
    passIds: [],
    passTiers: [],
    kills: 0,
    dead: false,
    deathTick: -1,
    // Кадр простоя с начала Рейда — как у сущностей (entities.ts).
    anim: 'idle',
    animTick: 0,
    animTicks: 0,
  };
}

/**
 * Предел Наклона взгляда, целых единиц 1/256 — [К] PITCH.maxUnits
 * (data/stats.ts, ПР-2 спеки 300; ADR-0010 §А.2): 192 = ±0,75 наклона
 * (≈ ±36,9°). Геометрия постов R1 закрыта с запасом (кран-балка 24 — с 1,2 кл,
 * вышка 32 — с 1,6 кл — при полном Наклоне плюс конус ВЫ-4). Единственный
 * источник числа — блок баланса; здесь оно читается, не дублируется
 * (прецедент CLASSES/COMBAT). Равенство с лист-константой PITCH_UNITS_PER_
 * SLOPE (types.ts) и её движковым дублем держит смоук (pitch-smoke A),
 * как Т-0 (balance-smoke).
 */
export const PITCH_MAX_UNITS = PITCH.maxUnits;

/** Зажим Наклона в предел ±PITCH_MAX_UNITS: min/max — детерминировано (ADR-0010 §А.4). */
export function clampPitch(units: number): number {
  return units > PITCH_MAX_UNITS ? PITCH_MAX_UNITS : units < -PITCH_MAX_UNITS ? -PITCH_MAX_UNITS : units;
}

/**
 * Тик оперативника: поворот (клавиши и mouse-look одним шагом) и движение.
 * Скорость шага за тик меньше радиуса тела (И-3b) — и на Адреналине, —
 * поэтому slide() проверяет только цель шага. Возвращает, сдвинулся ли.
 *
 * Препятствия шага — живые враги (SimState.enemies) и закрытые двери; стены и
 * Силовое поле Инженера оперативнику прозрачны: его геометрия читает только
 * двери (s.doors), поля врагам показывает иной список (SimState.blockers).
 * Союзники — не тела (SQUAD.operativesBlockEachOther).
 * С высотами (ADR-0008 п. 6) тело стоит на полу своей клетки — z оперативника
 * производная позиции и карты (world.ts, floorUnder), не хранится и в снапшот
 * не идёт; ступень ≤ STEP проходится шагом без команды и без потери скорости,
 * больший ПОДЪЁМ и узкий просвет — стена (collision.ts), больший СПУСК —
 * кромка падения: сход с уроном по [К] FALL при приземлении (ниже).
 *
 * Кадр (PlayerSnapshot.anim): сдвинулся — 'walk', иначе 'idle' — с этого тика;
 * 'attack' выстрела тем же тиком ставит weapons.ts, 'death' — combat.ts.
 */
export function stepPlayer(s: SimState, p: PlayerState): void {
  p.angle += p.turnIntent * PLAYER.turnSpeedRadPerSec * TICK_SEC + p.angleDelta;
  p.angleDelta = 0;
  // Наклон взгляда — тем же шагом, что угол (ADR-0010 §А.4): сумма фронта
  // тика прибавляется и зажимается пределом ±192 ([К] ПР-2, min/max —
  // детерминировано), аккумулятор обнуляется тем же шагом. Сглаживания нет
  // (ретро, ноль состояния); автовозврата нет — нейтраль только командой
  // pitchSet; потеря фокуса окна Наклон НЕ сбрасывает — это взгляд, как angle
  // (сбрасываются намерения и курок, не angle/pitch).
  p.pitch = clampPitch(p.pitch + p.pitchDelta);
  p.pitchDelta = 0;
  let moved = false;
  if (p.moveIntent !== 0 || p.strafeIntent !== 0) {
    // Всплеск Адреналина: скорость ×4/3 (+1 Действие из 3, спека §3.3).
    const rate = adrenalineBurstActive(p, s.tick) ? COMBAT.adrenalineRateNum / COMBAT.adrenalineRateDen : 1;
    const dist = p.speedPerSec * rate * TICK_SEC;
    // Вектор шага — сумма «вперёд» и «в стороны» (SUMWOLF-312, StrafeCmd):
    // вперёд — взгляд (cos, sin), в стороны — перпендикуляр (−sin, cos), как
    // правый вектор камеры (render/engine/camera.ts: поворот на 90° по
    // часовой). Темп один и тот же [К] speedPerSec на обе оси. Диагональ
    // (вперёд + в стороны сразу) — сумма ортогональных единичных векторов
    // длиннее в √2: множитель 1/√2 держит длину шага равной шагу по одной
    // оси — по диагонали не быстрее. Math.SQRT1_2 — константа IEEE,
    // детерминирована; для чистого «вперёд» или «в стороны» множитель 1
    // сохраняет прежний поток байт шага (ADR-0004).
    const diag = p.moveIntent !== 0 && p.strafeIntent !== 0 ? Math.SQRT1_2 : 1;
    const stepX = (cos(p.angle) * p.moveIntent - sin(p.angle) * p.strafeIntent) * dist * diag;
    const stepY = (sin(p.angle) * p.moveIntent + cos(p.angle) * p.strafeIntent) * dist * diag;
    // Кромка падения (FALL, SUMWOLF-315): пол до шага — сход с кромки выше
    // порога [К] ПАД-1 бьёт при приземлении. Порог считается по РАЗНОСТИ пола
    // до и после шага (кромка — скачок пола клетки под центром тела; рампа
    // даёт доли единицы за шаг и порога не достигает). Конвейер — combat.ts,
    // damagePlayerByWorld: шкала [К] ПАД-2 + armor-шаг, прямой HP-съём
    // (architect-развилка 2026-12-06: среда — не враг, ×СЛ-1 не действует).
    // На плоской карте замеров нет (hasHeights): шаг бит в бит прежний.
    const trackFall = hasHeights(s.map);
    const floorBefore = trackFall ? floorUnder(s.map, p.x, p.y) : 0;
    moved = slide(p, stepX, stepY, s.map, s.enemies, s.doors, true) !== MOVED_NONE;
    if (trackFall) {
      const drop = floorBefore - floorUnder(s.map, p.x, p.y);
      if (drop > FALL.damageThresholdUnits) damagePlayerByWorld(s, p, drop);
    }
  }
  startAnim(p, moved ? 'walk' : 'idle', s.tick);
}

/**
 * USE: ближайшая дверь в радиусе PLAYER.useRangeCells. Заперта и ключа нет
 * — событие doorLocked (плашка «Заперто — нужен пропуск»); иначе — открытие.
 * Ключ проверяется у того, кто нажал USE: в Отряде дверь открывает любой
 * с ярусом в кармане. Имя ключа для плашки (`name`) — из данных Рейда
 * (SimState.passNames, SUMWOLF-341): пропуском МИСП трофей рейдера не называют.
 * Род ключа (`passKind`) — оттуда же (SimState.passKinds, SUMWOLF-360), по
 * ЯРУСУ замка: дверь предмета не знает. Оба поля необязательные и выдаются
 * порознь — имя может быть без рода.
 */
export function useDoor(s: SimState, p: PlayerState): void {
  const door = s.doors.nearestWithin(p.x, p.y, PLAYER.useRangeCells);
  if (door === null || door.state !== 'closed') return;
  if (door.lockTier > 0 && !p.passTiers.includes(door.lockTier)) {
    const event: DoorLockedDraft = { kind: 'doorLocked', playerId: p.id, x: door.x, y: door.y, tier: door.lockTier };
    const name = s.passNames[door.lockTier];
    if (name !== undefined) event.name = name;
    const passKind = s.passKinds[door.lockTier];
    if (passKind !== undefined) event.passKind = passKind;
    s.events.emit(s.tick + 1, event);
    return;
  }
  s.doors.open(door, s.tick);
}

/**
 * Предметы под ногами оперативника (PLAYER.pickupRadius, центр — центр):
 * эффект по itemId, в порядке id сущностей. Предмет с закрытым подбором
 * (pickupLocked — ствол, вытесненный обменом, пока от него не отошли)
 * пропускается. Взятый первым оперативником второму уже не достанется
 * (e.removed): у одного предмета спорящих решает меньший номер.
 * Предмет на другом полу не под ногами (ADR-0008 п. 6, правило одного
 * интервала для 2D-областей): высоты тела и предмета сравниваются
 * интервалами [пол, пол + рост] (bodiesOverlapZ) — с балкона не взять то, что
 * лежит у его подножия полом ниже, а предмет у подножия лестницы берётся и с
 * первой ступени. Равенство полов слишком строгое.
 */
export function collectItems(s: SimState, p: PlayerState): void {
  const radius = PLAYER.pickupRadius;
  const floor = floorUnder(s.map, p.x, p.y);
  for (const e of s.entities) {
    if (e.removed || e.kind !== 'item' || e.itemId === null || e.pickupLocked) continue;
    const dx = e.x - p.x;
    const dy = e.y - p.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (!bodiesOverlapZ(floor, floorUnder(s.map, e.x, e.y))) continue;
    switch (e.itemId) {
      case 'pass':
        collectPass(s, p, e);
        break;
      case 'medkit':
        collectMedkit(s, p, e);
        break;
      case 'ammoCrate':
        collectAmmoCrate(s, p, e);
        break;
      default:
        collectWeapon(s, p, e);
        break;
    }
  }
}

/**
 * ЧЛЕНЫ событий ключа (types.ts SimEvent) без штампа канала и их ЧЕРНОВИКИ —
 * те же поля, записываемые: необязательные `name` и `passKind`
 * (SUMWOLF-341/360) заполняются по одному, поэтому событие собирается на
 * месте, а не выбором из четырёх литералов (есть/нет имени × есть/нет рода).
 * Контракт полей — types.ts; здесь только снятый readonly, как SnapshotDraft
 * в entities.ts.
 */
type PassPickedPayload = Omit<Extract<SimEvent, { kind: 'passPicked' }>, 'tick' | 'seq'>;
type PassPickedDraft = { -readonly [K in keyof PassPickedPayload]: PassPickedPayload[K] };
type DoorLockedPayload = Omit<Extract<SimEvent, { kind: 'doorLocked' }>, 'tick' | 'seq'>;
type DoorLockedDraft = { -readonly [K in keyof DoorLockedPayload]: DoorLockedPayload[K] };

/**
 * Ключ (пропуск МИСП или Ключ-трофей — что именно, знают данные Рейда,
 * SUMWOLF-341): ярус в карман, событие passPicked с именем ключа из
 * SimState.passNames (`name`) и его родом из SimState.passKinds (`passKind`,
 * SUMWOLF-360); полей нет — потребитель показывает свой текст.
 */
function collectPass(s: SimState, p: PlayerState, e: EntityState): void {
  const tier = e.passTier;
  if (tier === null) return;
  e.removed = true;
  if (p.passTiers.includes(tier)) return;
  // Ярусы — по возрастанию, без повторов (контракт PlayerSnapshot.passTiers).
  let at = 0;
  while (at < p.passTiers.length && (p.passTiers[at] ?? 0) < tier) at++;
  p.passTiers.splice(at, 0, tier);
  const event: PassPickedDraft = { kind: 'passPicked', playerId: p.id, tier };
  const name = s.passNames[tier];
  if (name !== undefined) event.name = name;
  const passKind = s.passKinds[tier];
  if (passKind !== undefined) event.passKind = passKind;
  s.events.emit(s.tick + 1, event);
}

/**
 * Аптечка (PICKUPS.medkit): +heal HP, не выше maxHp. На полном HP не
 * подбирается — остаётся на потом. Медика она лечит сильнее — на
 * INJECTORS.medkitBonus («Полевой медик»; событие несёт фактически данных HP).
 */
function collectMedkit(s: SimState, p: PlayerState, e: EntityState): void {
  if (!PICKUPS.medkit.pickedAtFullHp && p.hp >= p.maxHp) return;
  const bonus = p.resourceKind === 'injectors' ? INJECTORS.medkitBonus : 0;
  const heal = healPlayer(s, p, PICKUPS.medkit.heal + bonus);
  if (heal <= 0) return;
  e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'medkitPicked', playerId: p.id, heal });
}

/**
 * Ящик патронов (PICKUPS.ammoCrate): пополняет имеющиеся конечные типы; ствол в
 * руках с пустой обоймой тем же тиком начинает перезарядку без курка (О-19b,
 * arsenal.ts applyAmmoCrate).
 */
function collectAmmoCrate(s: SimState, p: PlayerState, e: EntityState): void {
  if (!applyAmmoCrate(p.arsenal, s.tick)) return;
  e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'ammoPicked', playerId: p.id });
}

/**
 * Ствол с пола (itemId — ключ WEAPONS): в свой слот и в руки, событие
 * weaponPicked (arsenal.ts). null от pickWeapon — предмет остаётся на полу:
 * Оператор, ствол уже в Арсенале, слот занят другим стволом.
 *
 * Занятый слот — обмен (WEAPON_PICKUP.swapOnOccupiedSlot, Э-10c): предмет на
 * полу становится прежним стволом слота (dropSwappedWeapon), а не исчезает.
 */
function collectWeapon(s: SimState, p: PlayerState, e: EntityState): void {
  const weaponId = e.itemId;
  if (weaponId === null) return;
  const pick = pickWeapon(p.arsenal, weaponId, e.itemAmmo, s.tick);
  if (pick === null) return;
  if (pick.kind === 'swapped') dropSwappedWeapon(e, pick.dropped);
  else e.removed = true;
  s.events.emit(s.tick + 1, { kind: 'weaponPicked', playerId: p.id, weaponId });
}

/**
 * Обмен в занятом слоте (Э-10c): предмет на полу становится вытесненным
 * стволом — тот же id и место, другой вид и нагрузка. Новых сущностей и id
 * нет, порядок в entities не меняется.
 *
 * Патроны прежнего ствола остаются в его обойме на полу (itemAmmo): что
 * осталось, то и вернётся при обратном подборе — патроны не рождаются и не
 * теряются (у ближнего боя боеприпаса нет — null, как у находки).
 *
 * Вид — по конвенции A-12: ключ предмета-ствола = `item:` + weaponId, тот же,
 * что у находки в данных Рейда. Словарь спрайтов sim не импортирует (ADR-0004
 * п. 3): ключ объявляет src/assets.
 *
 * pickupLocked: обратно ствол берётся только после выхода оперативника из
 * PLAYER.pickupRadius (unlockDroppedItems) — иначе обмен по кругу каждый тик.
 */
function dropSwappedWeapon(e: EntityState, dropped: WeaponState): void {
  e.itemId = dropped.weaponId;
  e.spriteKey = ITEM_KEY_PREFIX + dropped.weaponId;
  e.itemAmmo = dropped.ammo;
  e.pickupLocked = true;
}

/**
 * Открыть подбор вытесненных стволов, от которых Отряд отошёл дальше
 * PLAYER.pickupRadius (Э-10c). Границы не пересекаются: открытие — строго за
 * радиусом, подбор (collectItems) — внутри него, поэтому в одном тике ствол не
 * открывается и не берётся.
 *
 * В Отряде предмет открывается, когда из радиуса вышли ВСЕ живые: пока рядом
 * стоит кто-то хоть один, обмена по кругу между оперативниками не будет
 * (ствол — общий, SQUAD.pickups.weapon 'common').
 */
export function unlockDroppedItems(s: SimState): void {
  const radius = PLAYER.pickupRadius;
  for (const e of s.entities) {
    if (!e.pickupLocked || e.removed) continue;
    if (s.targets.every((p) => (e.x - p.x) * (e.x - p.x) + (e.y - p.y) * (e.y - p.y) > radius * radius)) {
      e.pickupLocked = false;
    }
  }
}

/**
 * Точка эвакуации открыта гибелью Кукловода (GLOSSARY «Этап Рейда»):
 * оперативник пришёл в неё — исход 'evacuation'. Достижение — [К]
 * PLAYER.evacRadiusCells (Э-9): маркер в центре клетки, как у подбора
 * проходом, но поле отдельное — калибровка подбора не меняет условие победы.
 * Позиция Точки — позиция её сущности (SimState.evacPoint): второй копии
 * координат в состоянии нет.
 *
 * В Отряде (SQUAD.evacuation 'anyLiving', ОТ-5): Рейд заканчивается, когда в
 * радиус дошёл ЛЮБОЙ живой — вышедший один заканчивает Рейд для всех.
 * Пришёл — с пересечением высот с Точкой (ADR-0008 п. 6, правило одного
 * интервала для 2D-областей, как подбор): балкон над её подножием — не
 * достижение, ступень у Точки — достижение.
 */
export function checkEvacuation(s: SimState, p: PlayerState): void {
  const point = s.evacPoint;
  if (!s.bossDead || s.outcome !== undefined) return;
  if (!bodiesOverlapZ(floorUnder(s.map, p.x, p.y), floorUnder(s.map, point.x, point.y))) return;
  const dx = point.x - p.x;
  const dy = point.y - p.y;
  const radius = PLAYER.evacRadiusCells;
  if (dx * dx + dy * dy <= radius * radius) s.outcome = 'evacuation';
}
