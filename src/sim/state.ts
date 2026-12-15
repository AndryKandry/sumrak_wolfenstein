/**
 * Состояние Рейда — всё, чем владеет sim, и его сборка из данных (SUMWOLF-10).
 *
 * Ядро симуляции — функциональное: состояние (SimState) — один изменяемый
 * объект, системы (ai.ts, boss.ts, combat.ts, player.ts, weapons.ts,
 * arsenal.ts, perseus.ts, abilities.ts, fields.ts) — функции над ним.
 * Класс Sim (sim.ts) — тонкая оболочка: очередь команд, аккумулятор времени,
 * снапшот. Поэтому смоуки работают с ядром напрямую и без команд-читов:
 * создали состояние (createSimState), шагают (stepSim) и зовут те же системы,
 * что и сам sim, — например, урон врагу (combat.ts) для сценария альт-килла.
 *
 * Карта Рейда — ОБЯЗАТЕЛЬНЫЙ аргумент сборки (ADR-0009 п. Б: единственный её
 * источник — реестр data/raids.ts, точка сборки передаёт её из createRaidMap();
 * сама форма данных — data/raid-map.ts). Та же форма данных у фикстуры
 * world.ts (STUB_RAID) — для смоуков без авторской карты.
 *
 * ОТРЯД (ADR-0007 п. 2–3; SUMWOLF-148). В Рейде от одного до SQUAD_MAX
 * оперативников — по местам (SimState.players). Сингл — Отряд из одного.
 * Состав входит ОДИН раз, при создании Рейда: класс места 0 — третий аргумент
 * createSimState, классы мест 1..N−1 — четвёртый (состав отряда из лобби);
 * спавны — RaidMapData.playerSpawns[i]. Внутри Рейда состав не меняется:
 * сеттера нет, как у класса (ADR-0006 п. 4). Вызовы с двумя-тремя аргументами
 * — сингл и фикстуры смоуков — не меняются. Оперативники друг для друга не
 * тела и не преграда (SQUAD.operativesBlockEachOther): для врагов каждый
 * живой — тело (solids) и цель (targets), труп — нет (с тика после гибели:
 * тела и цели — состояние тика, sim.ts).
 *
 * Детерминизм (ADR-0002): состояние — плоские данные и сид Рейда; ни времени,
 * ни DOM, ни Math.random. Порядок сборки фиксирован: Отряд (rng не читает),
 * затем сущности по записям данных — id с единицы, rng отдаёт одно число на
 * сущность, — затем Точка эвакуации (ставит sim, rng не читает). Силовые поля
 * Инженера — единственные сущности, появляющиеся в бою: их id продолжает ряд
 * (nextEntityId).
 *
 * СЛОЖНОСТЬ РЕЙДА (SUMWOLF-260; types.ts, DifficultyId): входит здесь и один
 * раз — пятый аргумент createSimState, по умолчанию 'depth' (все множители
 * 100 %: Рейд побайтно прежний). Хранится ключом (SimState.difficulty); числа
 * пресета по нему читают системы — DIFFICULTY[s.difficulty], как CLASSES по
 * classId. Применение пресета (SUMWOLF-301): сборка здесь ставит запас
 * босса ([К] СЛ-2 — Кукловод raid-1 и Проповедник R1, SUMWOLF-302) и per-raid
 * длительность Таймера в снапшоте ([К] СЛ-3);
 * урон врагов ([К] СЛ-1) — combat.ts, damagePlayer; пороги Деградации
 * ([К] СЛ-4), пауза пугала (СЛ-6) и база порчи портрета (СЛ-7) — потребители
 * кадра (render/ui) читают DIFFICULTY[d] сами по ключу из снапшота: sim их не
 * знает. Сборка rng не читает и порядок сущностей не меняется ни при какой
 * сложности: случайность одна и та же, сложность меняет показатели, а не
 * порядок бросков (канон ст. 1788 — «оператор меняет показатели переменных»).
 * Неизвестный ключ роняет старт исключением — как неизвестный classId
 * (createPlayer), а не подменяется дефолтом.
 *
 * ДВА СПИСКА ПРЕГРАД. Оперативник и его оружие читают doors (двери) и живых
 * врагов (enemies); враги — blockers (те же двери + Силовые поля Инженера,
 * fields.ts). Поле непроходимо и непрозрачно врагам и прозрачно своим (контракт
 * вида, types.ts, A-5) — один список на всех этого не выражает.
 */
import { animPhaseCore } from './anim';
import type { AiContext } from './ai';
import { gainAdrenalineOnKill, inAura } from './abilities';
import { arsenalSnapshot, PERSEUS_ACTIVE } from './arsenal';
import {
  guardShieldPct,
  heatAuraPct,
  nudgePuppet as puppetNudged,
  onEnemyDamaged as puppetOnDamaged,
  onEnemyKilled as puppetOnKilled,
  onEnemyKilledByWorld as enemyKilledByWorld,
  preacherFx,
  preacherSpriteKey,
  slaveShieldPct,
} from './boss';
import type { Body } from './collision';
import { BODY_RADIUS, isFree } from './collision';
import { raiseAlarm, damageEnemyByWorld, damagePlayer, type BossDeathCause } from './combat';
import type { RaidMapData, RaidPlayerSpawn } from './data/raid-map';
import { AURA, DIFFICULTY, SQUAD } from './data/stats';
import { RaidDoors } from './doors';
import { EnemyBlocks, absorbFieldAt, fieldBetween } from './fields';
import { withFireAura } from './fire';
import { createEvacPoint, isBossKind, isSolidBody, spawnEntities, toEntitySnapshot, type EntityState, type PuppetWaveId } from './entities';
import { EventLog } from './events';
import { PathFields, type Occupancy } from './path';
import {
  createPlayer,
  evacPointSpriteKey,
  EVAC_POINT_CLOSED_KEY,
  type PlayerState,
} from './player';
import { perseusSnapshotFields, toProjectileSnapshots, type ProjectileState } from './perseus';
import { lineClear } from './rays';
import { makeRng, type Rng } from './rng';
import { TICK_HZ } from './tick';
import { eyeAt, floorUnder } from './world';
import {
  DIFFICULTY_DEFAULT,
  DIFFICULTY_ORDER,
  isDifficultyId,
  isPassKind,
  SQUAD_MAX,
  type DifficultyId,
  type EntitySnapshot,
  type MapSnapshot,
  type PassKind,
  type PlayerId,
  type PlayerSnapshot,
  type RaidOutcome,
  type Snapshot,
} from './types';

/**
 * Состояние Рейда. Расширяет AiContext: враги спрашивают мир через те же
 * функции (луч, путь, урон, тревога), что перечислены в ai.ts.
 */
export interface SimState extends AiContext {
  /** Сид Рейда: он же задаёт сдвиги фаз, патруль и разброс врагов. */
  readonly seed: number;
  /**
   * Сложность Рейда (SUMWOLF-260) — ключ пресета, на котором собран Рейд:
   * 'edge' «Окраина» · 'depth' «Глубина» (дефолт, баланс 1:1) · 'deep'
   * «Глубокая Пелена» · 'eclipse' «Затмение» (types.ts, DifficultyId). Входит
   * один раз, при создании, и не меняется — как сид. Читают системы —
   * DIFFICULTY[s.difficulty] (data/stats.ts): урон врагов, запас босса,
   * длительность Таймера и пороги Деградации; в снапшот уходит ключом
   * (Snapshot.difficulty). rng от него не зависит.
   */
  readonly difficulty: DifficultyId;
  /** Номер тика: 0 до первого шага. */
  tick: number;
  readonly map: MapSnapshot;
  readonly doors: RaidDoors;
  /**
   * Мир глазами врага (AiContext.blockers): закрытые двери и Силовые поля
   * Инженера. Оперативнику и его оружию поля прозрачны — они читают doors.
   * Поля пути (path.ts) считаются по версии этого списка.
   */
  readonly blockers: EnemyBlocks;
  /**
   * ОТРЯД — все оперативники Рейда по местам: players[i].id === i (место 0 —
   * клавиатура и мышь Игрока 1, места 1–4 — геймпады). От одного до SQUAD_MAX;
   * состав входит один раз при создании Рейда и не меняется. Погибший остаётся
   * на своём месте (dead = true) до конца Рейда. Один оперативник — сингл.
   */
  readonly players: readonly PlayerState[];
  /**
   * Живые оперативники тика — ЦЕЛИ врагов (AiContext.targets), те же объекты,
   * что players, по возрастанию номера. Погибший покидает список следующей
   * сборкой (sim.ts, syncSolids): труп не цель, но враги, шагающие позже
   * в тике гибели, дострагивают начатое — как в сингле (ОТ-0; combat.ts,
   * killOperative). Читает ИИ и подборы.
   *
   * Массив переиспользуется: собирается раз в тик. Читать только синхронно.
   */
  readonly targets: PlayerState[];
  /**
   * Все сущности Рейда по возрастанию id; порядок не меняется за Рейд.
   * Силовое поле Инженера ставится в бой (fields.ts) — в конец списка.
   */
  readonly entities: EntityState[];
  /**
   * Следующий id сущности: вслед за последней сущностью данных (Точка
   * эвакуации — последняя). Растёт на единицу с каждым Силовым полем; rng не
   * читает — тот же сид и те же команды дают те же id (ADR-0002).
   */
  nextEntityId: number;
  /**
   * Снаряды в полёте («Шар» Персея, perseus.ts). В снапшот попадают списком
   * Snapshot.projectiles (контракт types.ts, ADR-0004 п. 18): id, позиция и
   * ключ спрайта (toProjectileSnapshots); скорость, урон и стрелок — внутреннее
   * состояние sim. Порядок — по возрастанию id.
   */
  readonly projectiles: ProjectileState[];
  /**
   * Следующий id снаряда (контракт ProjectileSnapshot.id: уникальный за Рейд,
   * растёт). Счётчик — состояние Рейда: тот же сид и те же команды дают те же
   * id на тех же тиках (ADR-0002); rng он не читает. С id сущностей не
   * сравнивается.
   */
  nextProjectileId: number;
  /**
   * Твёрдые тела текущего тика ГЛАЗАМИ ВРАГА: живые оперативники (по местам),
   * затем живые враги. Массив переиспользуется (sim.ts, syncSolids).
   * Оперативник друг для друга здесь не тело: его шаг читает enemies.
   */
  readonly solids: Body[];
  /**
   * Живые враги — те же тела, что в solids, без оперативников, по возрастанию
   * id. Читает ИИ (ai.ts: союзник на линии огня, очередь стрелков, тела
   * союзников) и шаг оперативника (player.ts: препятствия).
   *
   * Массив переиспользуется — без аллокации на каждый вопрос ИИ: собирается раз
   * в тик вместе с твёрдыми телами (sim.ts, syncSolids). Но, в отличие от solids
   * (тела тика), список всегда равен живой выборке entities (isSolidBody):
   * погибший покидает его сразу (combat.ts, killEnemy), а не со следующим
   * тиком. Иначе враг, убитый оружием оперативника на этом тике, ещё тик
   * закрывал бы союзникам линию огня и держал место в очереди стрелков.
   *
   * Читать только синхронно: хранить ссылку и менять список нельзя — сборка и
   * гибель врага его меняют.
   */
  readonly enemies: EntityState[];
  /**
   * Клетки, занятые телами живых врагов на этом тике (SUMWOLF-47): 1 — в клетке
   * стоит тело. Индекс — как у MapSnapshot.cells. Собирается раз в тик до шага
   * врагов (sim.ts, syncSolids): все враги тика видят одну карту занятия,
   * каким бы id они ни шагали. Читает поле обхода (AiContext.nextStepAroundAllies).
   */
  readonly occupied: Occupancy;
  /**
   * Такт занятия: растёт на каждом обновлении occupied. По нему живут поля
   * обхода (path.ts): сменился такт — поле обхода пересчитано.
   */
  occupancyPass: number;
  /** ЕДИНСТВЕННЫЙ источник случайности Рейда (ADR-0002). */
  readonly rng: Rng;
  /** Журнал событий sim → ui / audio / render. */
  readonly events: EventLog;
  /**
   * Сущность Точки эвакуации — одна на Рейд (ADR-0004 п. 14). Позиция Точки —
   * позиция сущности (она не двигается); ключ спрайта в снимке называет Этап
   * Рейда (player.ts, evacPointSpriteKey). Ставит sim при сборке
   * (placeEvacPoint); без неё Рейд не стартует.
   */
  readonly evacPoint: EntityState;
  /**
   * Исход Рейда (A-4): появляется, когда Рейд закончен, и держится до конца
   * снапшотов. undefined — Рейд идёт. С этого тика мир замерает: команды не
   * принимаются, время не идёт — финальный снимок стабилен. Один на Отряд.
   */
  outcome: RaidOutcome | undefined;
  /**
   * Босс Рейда; null — в данных его нет (фикстуры смоуков: «тихий» Рейд
   * без врагов). Вид — из BOSS_KINDS (types.ts): Кукловод (raid-1),
   * Проповедник (R1, SUMWOLF-302), Долгожитель-коллекционер (R3), Король
   * Скар’ло Дей (R4, SUMWOLF-341), Капитан Кровавых Корсаров (R8) и Главный
   * палач (R9, SUMWOLF-360) — isBossKind. Больше одного — ошибка старта
   * (createSimState): цель одна, а гибель «лишнего» этап Рейда не открывает.
   */
  readonly boss: EntityState | null;
  /**
   * Пост босса — точка его спавна (центр в клетках): от неё считается поводок
   * PUPPETEER.leashRadiusCells (ai.ts). Имя поля со времён, когда босс был
   * только Кукловодом; на R1 это пост Проповедника (SUMWOLF-302), на R8/R9 —
   * Капитана и Главного палача. Хранится состоянием и не следует за боссом.
   * null — босса в Рейде нет. Пост РЯДОВОГО — другое поле: EntityState.post
   * (флаг спавна `post`, SUMWOLF-360), поводок постового — POST.leashRadiusCells.
   */
  readonly puppeteerPost: { x: number; y: number } | null;
  /** Волны, получившие приказ (GLOSSARY «Волна кукол»); после гибели Кукловода не растёт. */
  readonly wavesOrdered: Set<PuppetWaveId>;
  /** Был ли урон боссу — триггер волны 1 у Кукловода (спека §6.3). */
  bossDamaged: boolean;
  /** Босс погиб: Точка эвакуации открыта, волны больше не активируются. */
  bossDead: boolean;
  /**
   * Имена ключей по ярусам — из данных Рейда (`RaidMapData.passNames`,
   * SUMWOLF-341): «трофейный знак дозорного», «шифр-таблица дозора», «пропуск
   * МИСП». Читают только события passPicked / doorLocked (player.ts useDoor,
   * collectPass — поле `name` для плашки). Пусто — имён в данных нет, события
   * уходят без `name`, потребитель показывает свой прежний текст. В снапшот
   * не идёт и в хеш не входит: имя — данные Рейда, общие у всех клиентов
   * (ADR-0002), не состояние.
   */
  readonly passNames: Readonly<Record<number, string>>;
  /**
   * Роды ключей по ярусам — из данных Рейда (`RaidMapData.passKinds`,
   * SUMWOLF-360; PassKind — types.ts): 'misp' — Пропуск МИСП, 'trophy' —
   * Ключ-трофей. Читают только события passPicked / doorLocked (player.ts
   * useDoor, collectPass — поле `passKind`): у двух родов разные слова
   * плашки (GLOSSARY Avoid). Пусто — роды в данных не заданы, события уходят
   * без `passKind`, потребитель показывает текст по умолчанию (346). В
   * снапшот не идёт и в хеш не входит — данные Рейда, общие у всех клиентов
   * (ADR-0002), как passNames.
   */
  readonly passKinds: Readonly<Record<number, PassKind>>;
  /** Щит рабов, % (boss.ts) — читает combat.ts при уроне Кукловоду. */
  slaveShieldPct(): number;
  /** Аура жара, % (boss.ts, SUMWOLF-302) — читает combat.ts при уроне Проповеднику. */
  heatAuraPct(): number;
  /**
   * Щит по стражам босса, % (boss.ts guardShieldPct, SUMWOLF-341) — читает
   * combat.ts при уроне боссу, кроме Кукловода (Щит рабов): Проповеднику
   * возвращает Ауру жара (та же heatAuraPct), коллекционеру и королю — счёт
   * по стражам-узлам (GUARD_SHIELD), прочим — 0.
   */
  guardShieldPct(): number;
  /** Хук combat.ts: враг получил урон от `attacker` и выжил. */
  onEnemyDamaged(target: EntityState, attacker: PlayerState): void;
  /**
   * Хук combat.ts: враг погиб от руки `killer`; cause — путь гибели босса
   * ('allPuppetsDead' — только Кукловод). Последствия — логово (boss.ts) и
   * Заряд Адреналина Штурмовика за килл вблизи (abilities.ts).
   */
  onEnemyKilled(target: EntityState, cause: BossDeathCause, killer: PlayerState): void;
  /**
   * Хук combat.ts (killEnemyByWorld): враг погиб ОТ СРЕДЫ — FALL-падение
   * (SUMWOLF-315, [К] §3Б.1). Стрелка нет: счёт «Убито» не растёт, Проповедник
   * «чувствует боль своих» только от бьющего (позиции нет — молчит), гибель
   * куклы будит Кукловода по правилу страхующих без приказа волн (boss.ts,
   * onEnemyKilledByWorld).
   */
  onEnemyKilledByWorld(target: EntityState): void;
}

/**
 * Предел длины имени ключа, знаков — по роду (SUMWOLF-359). Канон форм плашки
 * с именем — art v1.5.22 §4.9.6: канал сообщений — 50 знаков (М-8 1×, 6 px
 * знак; плашка 4 + иконка 8 + 2 + текст + 4 ≤ 320), зачины — у ui (view.ts,
 * MSG_CHANNEL_CHARS): зачин + имя ≤ 50, длиннее — текст выходит за вид
 * (x + width > 320). Это ошибка данных: sim не «чинит» слово, старт роняется.
 *  - 'trophy' — 25: замок Отряда «Игрок N: заперто — ключ: {имя}» (зачин
 *    25 зн) — имя влезает в замок всегда: безымянная форма («нужен
 *    ключ-трофей») называет только род и теряет, КАКОЙ трофей.
 *  - 'misp' — 31: подбор Отряда «Игрок N подобрал «{имя}»» (зачин 19 зн) —
 *    запасной формы у подбора нет (32 зн → 51 зн = 324 px > 320). Предел трофея пропуску
 *    не годится: каноническое имя R9 — «пропуск МИСП погибшей группы», 28 зн,
 *    и замок Отряда при 26+ зн уходит в безымянную форму — это канон (§4.9.6,
 *    «имя в Отряде не входит»), и она ничего не теряет: имя пропуска и есть
 *    род (namesMispKind).
 * Род яруса не задан (R3, R4, R8) — формы трофея (346): предел трофея.
 * Число — не [К]: границы канала и зачины принадлежат ui.
 */
const PASS_NAME_MAX_CHARS: Readonly<Record<PassKind, number>> = { misp: 31, trophy: 25 };

/** Предел имени яруса: род не задан — как у трофея (его формами печатается имя). */
function passNameMaxChars(kind: PassKind | undefined): number {
  return kind === 'misp' ? PASS_NAME_MAX_CHARS.misp : PASS_NAME_MAX_CHARS.trophy;
}

/**
 * Называет ли имя род пропуска — словами «пропуск» и «МИСП» (регистр слова
 * «пропуск» не важен: соло-плашка поднимает первую букву заголовком;
 * «МИСП» — аббревиатура прописными, §3.2). Соседство слов не требуется:
 * «пропуск узла МИСП 7-Б» — род назван.
 */
function namesMispKind(name: string): boolean {
  return name.toLowerCase().includes('пропуск') && name.includes('МИСП');
}

/**
 * Имена ключей Рейда (RaidMapData.passNames, SUMWOLF-341): ярус — из словаря
 * ключей `passTiers` (у яруса без ключа имени нет), имя — непустая строка
 * (пустая плашка «Заперто — нужен …» осталась бы без слова). Проверяется ЗДЕСЬ,
 * по самому объекту данных, при сборке Рейда — не в validateRaidData: там
 * словарь пришлось бы копировать в env вручную, и забытая копия пускала бы
 * ошибку до плашки (ревью Ф4-2). Поля нет — имён нет, проверять нечего
 * (raid-1, R1, синтетика смоуков). Данные могли прийти JSON-ом — типы не
 * спасают, поэтому проверяется и typeof.
 *
 * СВЯЗЬ С РОДОМ яруса (SUMWOLF-371/359): `passKinds` — третий аргумент (поля
 * в данных может не быть). Плашки печатают имя как есть, поэтому его форму
 * держат данные, а не ui (art v1.5.22 §4.9.6):
 *  - длина — не выше предела рода (PASS_NAME_MAX_CHARS): длиннее — плашка
 *    выходит за вид; знак = кодовая точка, как их считает мера шрифта;
 *  - род 'misp' — имя называет род (namesMispKind): соло-плашка подбора
 *    пропуска печатает ОДНО имя заголовком, род перед ним не повторяется
 *    («Пропуск МИСП погибшей группы»). Имя без этих слов оставило бы соло
 *    без рода, а «пропуск» без «МИСП» — Avoid глоссария (ст. «Пропуск
 *    МИСП»). В Отряде род опущен при любом имени (его несёт цвет misp2) —
 *    правило только о соло-форме. Имени нет — канон (raid-1, R1): проверять
 *    нечего.
 * Обратное правило (имя трофея не называется пропуском) здесь НЕ выводится:
 * род задаёт запись passKinds, из имени он не читается (types.ts, PassKind).
 */
export function validatePassNames(
  passNames: Readonly<Record<number, string>> | undefined,
  passTiers: Readonly<Record<number, string>>,
  passKinds: Readonly<Record<number, PassKind>> | undefined,
): void {
  if (passNames === undefined) return;
  for (const [tierText, name] of Object.entries(passNames)) {
    const tier = Number(tierText);
    if (passTiers[tier] === undefined) {
      throw new Error(`Словарь имён ключей: ярус ${tierText} («${String(name)}») вне словаря ключей passTiers — у яруса без ключа имени нет`);
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new Error(`Словарь имён ключей: ярус ${tierText} с пустым именем — плашка «Заперто — нужен …» останется без слова`);
    }
    const kind = passKinds === undefined ? undefined : passKinds[tier];
    const maxChars = passNameMaxChars(kind);
    const chars = [...name].length;
    if (chars > maxChars) {
      // Форма, которую предел и держит (PASS_NAME_MAX_CHARS выше).
      const [kindLabel, plaque] =
        kind === 'misp'
          ? ["'misp'", 'подбора Отряда «Игрок N подобрал «{имя}»» (зачин 19 зн)']
          : [kind === undefined ? 'не задан — формы трофея' : "'trophy'", 'замка Отряда «Игрок N: заперто — ключ: {имя}» (зачин 25 зн)'];
      throw new Error(
        `Словарь имён ключей: ярус ${tierText} — имя «${name}» длиннее предела: ${chars} зн > ${maxChars} (род ${kindLabel}; art v1.5.22 §4.9.6 — канал 50 зн): плашка ${plaque} выходит за вид`,
      );
    }
    if (kind === 'misp' && !namesMispKind(name)) {
      throw new Error(
        `Словарь имён ключей: ярус ${tierText} — род 'misp' (Пропуск МИСП), а имя «${name}» род не называет (нужны слова «пропуск» и «МИСП»): соло-плашка подбора печатает одно имя заголовком и остаётся без рода (art v1.5.22 §4.9.6)`,
      );
    }
  }
}

/**
 * Роды ключей Рейда (RaidMapData.passKinds, SUMWOLF-360): ярус — из словаря
 * ключей `passTiers` (у яруса без ключа рода нет), значение — из реестра
 * PASS_KINDS (types.ts). Проверяется ЗДЕСЬ, по самому объекту данных, при
 * сборке Рейда — тот же приём и по той же причине, что validatePassNames: в
 * validateRaidData словарь пришлось бы копировать в env вручную. Поля нет —
 * роды не заданы (raid-1, R1, R3, R4, синтетика смоуков), проверять нечего.
 * Данные могли прийти JSON-ом — типы не спасают: незнакомый род роняет старт,
 * а не уходит в плашку молчаливым «трофеем» (иначе «misp» с опечаткой
 * напечатал бы «Ключ-трофей «пропуск МИСП…»» — то, чего поле и заведено
 * избежать).
 *
 * СВЯЗЬ С ИМЕНЕМ яруса (SUMWOLF-371): `passNames` — третий аргумент (поля в
 * данных может не быть — тогда имён нет ни у какого яруса). ЯРУС РОДА
 * 'trophy' БЕЗ ИМЕНИ — ошибка данных: канон форм для трофея без имени не
 * задаёт («Имени нет» бывает только у пропуска — raid-1, R1; art v1.5.22
 * §4.9.6), а плашка без имени напечатала бы трофей пропуском МИСП (GLOSSARY
 * Avoid, обе статьи). Род 'misp' — имя допустимо, но не обязательно: плашка
 * с именем и без — обе канонны (§4.9.6, строки «Подбор»). Рода нет — правила
 * нет: R3/R4/R8 печатаются формами трофея и с именами, а raid-1/R1 — без.
 */
export function validatePassKinds(
  passKinds: Readonly<Record<number, PassKind>> | undefined,
  passTiers: Readonly<Record<number, string>>,
  passNames: Readonly<Record<number, string>> | undefined,
): void {
  if (passKinds === undefined) return;
  for (const [tierText, kind] of Object.entries(passKinds)) {
    const tier = Number(tierText);
    if (passTiers[tier] === undefined) {
      throw new Error(`Словарь родов ключей: ярус ${tierText} («${String(kind)}») вне словаря ключей passTiers — у яруса без ключа рода нет`);
    }
    if (!isPassKind(kind)) {
      throw new Error(`Словарь родов ключей: ярус ${tierText} — род «${String(kind)}» неизвестен: допустимы 'misp' (Пропуск МИСП) и 'trophy' (Ключ-трофей) (PASS_KINDS, types.ts)`);
    }
    const name = passNames === undefined ? undefined : passNames[tier];
    if (kind === 'trophy' && !(typeof name === 'string' && name.trim().length > 0)) {
      throw new Error(
        `Словарь родов ключей: ярус ${tierText} — род 'trophy' (Ключ-трофей) без имени в passNames: трофей без имени — ошибка данных (art v1.5.22 §4.9.6), плашка назвала бы его пропуском МИСП (GLOSSARY Avoid)`,
      );
    }
  }
}

/**
 * Собрать Рейд: мир из данных, Отряд на Точках входа, сущности по записям.
 * Ошибка данных роняет старт исключением (spawnEntities, RaidDoors), а не
 * подменяется: повторяемость важнее «тихо починить».
 *
 * Валидации Рейда целиком (SUMWOLF-48), кроме записей спавна (spawnEntities):
 *  - босс (вид из BOSS_KINDS, isBossKind) не больше одного; ни
 *    одного — Рейд без цели, допустим для
 *    фикстур смоуков (boss = null, этап 'evacuate' недостижим);
 *  - роды ключей (passKinds) — ярусы из passTiers, значения из PASS_KINDS,
 *    ярус 'trophy' — с именем (validatePassKinds, SUMWOLF-360/371);
 *  - имена ключей (passNames) — ярусы из passTiers, имена непустые, не
 *    длиннее предела рода, имя пропуска называет род (validatePassNames,
 *    SUMWOLF-341/359/371);
 *  - Точка эвакуации есть, и её позиция проходима (placeEvacPoint);
 *  - слой Ауры огня — производный: строится здесь из fire (fire.ts
 *    withFireAura); fireAura в данных без fire — ошибка (SUMWOLF-267).
 *
 * СОСТАВ ОТРЯДА входит здесь и один раз (ADR-0007 п. 3): `classId` — класс
 * оперативника места 0, `squad` — классы оперативников мест 1..N−1 по
 * возрастанию места. Отряд — места 0..N−1 без пропусков: номер в Отряде и есть
 * позиция (Snapshot.players), пустого места в контракте нет. Дубликаты классов
 * разрешены (SQUAD.allowDuplicateClasses). '' — Рейд без класса (фикстуры
 * смоуков). Неизвестный id роняет старт (createPlayer), а не подменяется;
 * каждому месту нужна его Точка входа — RaidMapData.playerSpawns[место].
 *
 * СЛОЖНОСТЬ РЕЙДА (SUMWOLF-260) входит здесь же и один раз: `difficulty` —
 * ключ пресета (DifficultyId: 'edge' | 'depth' | 'deep' | 'eclipse'), по
 * умолчанию DIFFICULTY_DEFAULT = 'depth' — все множители 100 %, Рейд
 * побайтно прежний (фикстуры смоуков и сетевой путь протокола v3 пятого
 * аргумента не передают). Хранится ключом; числа пресета системы читают по
 * нему из data/stats.ts, и сборка применяет их сама — запас босса (СЛ-2)
 * и per-raid Таймер снапшота (СЛ-3; SUMWOLF-301). Значение приходит без
 * типов (JSON, чужая сборка, сохранённый выбор): незнакомый ключ роняет старт
 * исключением ДО сборки мира — как неизвестный classId, — а не подменяется
 * дефолтом: на границе sim данные свои, «мусор → depth» — правило сохранения
 * в ui, не здесь.
 */
export function createSimState(
  seed: number,
  raid: RaidMapData,
  classId: string = '',
  squad: readonly string[] = [],
  difficulty: DifficultyId = DIFFICULTY_DEFAULT,
): SimState {
  if (!isDifficultyId(difficulty)) {
    throw new Error(
      `Сложность Рейда «${String(difficulty)}» неизвестна: допустимы ${DIFFICULTY_ORDER.join(', ')} (types.ts, SUMWOLF-260)`,
    );
  }
  // Рода ключей (SUMWOLF-360) и имена (SUMWOLF-341): по самому объекту данных,
  // до сборки мира. Рода — первыми: на них стоят правила имён (предел длины и
  // имя пропуска, SUMWOLF-359/371), и незнакомый род падает раньше предела,
  // посчитанного по нему.
  validatePassKinds(raid.passKinds, raid.passTiers, raid.passNames);
  validatePassNames(raid.passNames, raid.passTiers, raid.passKinds);
  // Производный слой Ауры огня (SUMWOLF-267): sim строит его из fire при сборке
  // Рейда. Без огня — та же карта (ссылка стабильна, плоская регресс); с огнём —
  // новый объект с fireAura, прочие слои — те же ссылки (fire.ts withFireAura).
  const map = withFireAura(raid.map);
  const doors = new RaidDoors(raid.doors, map);
  const blockers = new EnemyBlocks(map, doors);
  const rng = makeRng(seed);
  const paths = new PathFields(map, blockers);
  const players = activateSquad(raid, classId, squad, map, doors);
  const solids: Body[] = [...players];
  const entities = spawnEntities(raid.spawns, map, solids, rng, doors);
  // Босс Рейда — один: вид из BOSS_KINDS (Кукловод raid-1, Проповедник R1,
  // Долгожитель-коллекционер R3, Король Скар’ло Дей R4, Капитан Кровавых
  // Корсаров R8, Главный палач R9 — SUMWOLF-302/341/360).
  const bosses = entities.filter((e) => isBossKind(e.kind));
  if (bosses.length > 1) {
    throw new Error(`Боссов в данных Рейда ${bosses.length} (виды BOSS_KINDS: ${bosses.map((b) => b.kind).join(', ')}) — допустим только один`);
  }
  // СЛ-2 (SUMWOLF-301; SUMWOLF-302 — применяется к обоим боссам-видам):
  // Сложность Рейда ставит запас БОССА один раз здесь, при сборке, поверх
  // видовых HP из ENEMIES ([К] DIFFICULTY[d].bossHpPct — имя поля со времён
  // единственного Кукловода, НЕ переименовано: инвариант СЛ-0/301, дефолт
  // побайтно; 1200 / 1200 / 1380 / 1560; round(HP × % / 100) — целые при всех
  // N). В бою не меняется: у пресета нет сеттера, как у класса. Пресет
  // «Глубина» (100 %) шаг пропускает — сборка бит в бит прежняя (инвариант
  // СЛ-0). Стек Отряда ОТ-7 (SQUAD.bossHpPerExtraOperativePct) — отдельный
  // слайс, здесь не собирается. Рядовых, кукол и Искр пресет НЕ касается
  // (дизайн 260 §3.4).
  const boss = bosses[0];
  if (boss !== undefined) {
    const bossHpPct = DIFFICULTY[difficulty].bossHpPct;
    if (bossHpPct !== 100) {
      boss.maxHp = Math.round((boss.maxHp * bossHpPct) / 100);
      boss.hp = boss.maxHp;
    }
  }
  // После всех записей спавна: id данных и их сдвиги фаз из rng не сдвигаются.
  const evacPoint = placeEvacPoint(raid, map, doors, entities, solids);

  const state: SimState = {
    seed,
    difficulty,
    tick: 0,
    map,
    doors,
    blockers,
    players,
    // Живые оперативники на момент сборки — весь Отряд; тот же список соберёт syncSolids.
    targets: [...players],
    entities,
    // Точка эвакуации уже в списке: её id — последний из данных.
    nextEntityId: entities.length + 1,
    projectiles: [],
    nextProjectileId: 1,
    solids,
    // Живые враги на момент сборки — тот же список, что соберёт syncSolids.
    enemies: entities.filter(isSolidBody),
    occupied: new Uint8Array(map.width * map.height),
    occupancyPass: 0,
    rng,
    events: new EventLog(),
    evacPoint,
    outcome: undefined,
    boss: bosses[0] ?? null,
    puppeteerPost: bosses[0] !== undefined ? { x: bosses[0].x, y: bosses[0].y } : null,
    wavesOrdered: new Set<PuppetWaveId>(),
    bossDamaged: false,
    bossDead: false,
    passNames: raid.passNames ?? {},
    passKinds: raid.passKinds ?? {},
    // Стены и закрытые двери — лучом; Силовое поле МЕЖДУ врагом и целью
    // закрывает взгляд (fields.ts). Клетка под целью взгляд не закрывает:
    // иначе любой луч к цели кончался бы в её же клетке. Луч — от глаза врага
    // к глазу цели с прозрачностью клеток по высоте (ADR-0008 п. 7; rays.ts,
    // высоты концов — по умолчанию): балкон в высоком зале видит вниз, пол
    // окна выше глаза стрелка закрывает окно. Поле — клетка целиком, на любой
    // высоте (fields.ts).
    lineOfSightToTarget: (target, x, y) =>
      lineClear(map, doors, x, y, target.x, target.y, eyeAt(map, x, y), eyeAt(map, target.x, target.y)) &&
      !fieldBetween(state, x, y, target.x, target.y),
    nextStep: (cx, cy, tx, ty) => paths.nextStep(cx, cy, tx, ty),
    cellOccupied: (cx, cy) =>
      cx >= 0 && cy >= 0 && cx < map.width && cy < map.height && state.occupied[cy * map.width + cx] === 1,
    nextStepAroundAllies: (cx, cy, tx, ty) => paths.nextStepAroundAllies(cx, cy, tx, ty, state.occupied, state.occupancyPass),
    // Лежащую куклу будит союзник, подпёрший её (ai.ts): без приказа волны и вне потолка активных.
    nudgePuppet: (puppet, knownX, knownY, targetId) => {
      puppetNudged(state, puppet, knownX, knownY, targetId);
    },
    hitPlayer: (target, damage, ignoresArmor, fromX, fromY, bossAttack) => {
      // Цель врага — оперативник того же номера (targets и есть Отряд из живых).
      const p = state.players[target.id];
      if (p !== undefined) damagePlayer(state, p, damage, ignoresArmor, fromX, fromY, bossAttack);
    },
    hitEnemyByFall: (target, drop) => {
      // FALL (SUMWOLF-315): враг приземлился с перепадом — шкала [К] ПАД-2 и
      // конвейер смерти «источник = среда» (combat.ts, damageEnemyByWorld).
      damageEnemyByWorld(state, target, drop);
    },
    absorbByFieldCell: (cx, cy) => absorbFieldAt(state, cx, cy),
    // Аура Храмовника замедляет врагов в радиусе и тянет их замах (abilities.ts).
    enemySpeedPct: (x, y) => (inAura(state, x, y) ? AURA.enemySpeedPct : 100),
    enemyWindupPct: (x, y) => (inAura(state, x, y) ? AURA.enemyWindupPct : 100),
    raiseAlarm: (source) => {
      raiseAlarm(state, source);
    },
    slaveShieldPct: () => slaveShieldPct(state),
    heatAuraPct: () => heatAuraPct(state),
    guardShieldPct: () => guardShieldPct(state),
    onEnemyDamaged: (target, attacker) => {
      puppetOnDamaged(state, target, attacker);
    },
    onEnemyKilled: (target, cause, killer) => {
      puppetOnKilled(state, target, cause, killer);
      gainAdrenalineOnKill(killer, target);
    },
    onEnemyKilledByWorld: (target) => {
      // Смерть врага от среды (FALL, [К] §3Б.1): будить Кукловода гибелью
      // куклы — без приказа волн и без позиции бьющего (boss.ts).
      enemyKilledByWorld(state, target);
    },
  };
  return state;
}

/**
 * Точки входа отряда из данных (RaidMapData.playerSpawns, SUMWOLF-149): по
 * записи на место. Поле обязательное, но данные могут прийти и без типов
 * (JSON, чужая сборка): честная ошибка данных вместо TypeError на undefined —
 * как у evacPos (placeEvacPoint).
 */
function squadSpawnsOf(raid: RaidMapData): readonly RaidPlayerSpawn[] {
  const spawns = raid.playerSpawns;
  if (!Array.isArray(spawns) || spawns.length === 0) {
    throw new Error(
      'В данных Рейда нет Точек входа отряда: поле playerSpawns — записи по местам, хотя бы для места 0 (ADR-0007 п. 3)',
    );
  }
  return spawns;
}

/**
 * Собрать Отряд при создании Рейда: места 0..N−1 без пропусков, каждый — на
 * своей Точке входа. Второй и дальше идут классами из `squad` (по местам).
 * Ошибки данных роняют старт: мест больше SQUAD_MAX, у места нет Точки входа,
 * она занята стеной или дверью, класс неизвестен (createPlayer).
 */
function activateSquad(
  raid: RaidMapData,
  classId: string,
  squad: readonly string[],
  map: MapSnapshot,
  doors: RaidDoors,
): PlayerState[] {
  const count = 1 + squad.length;
  if (count > SQUAD_MAX) {
    throw new Error(`В Отряде ${count} оперативников — мест не больше SQUAD_MAX = ${SQUAD_MAX} (types.ts, ADR-0007 п. 2)`);
  }
  const spawns = squadSpawnsOf(raid);
  const players: PlayerState[] = [];
  for (let seat = 0; seat < count; seat++) {
    const spawn = spawns[seat];
    if (spawn === undefined) {
      throw new Error(
        `В данных Рейда нет Точки входа для места ${seat}: playerSpawns содержит ${spawns.length} записей (ADR-0007 п. 3)`,
      );
    }
    const player = createPlayer(seat as PlayerId, spawn, seat === 0 ? classId : (squad[seat - 1] ?? ''));
    // Союзники — не тела: место проверяется против стен и дверей, не против Отряда.
    // Пол Точки входа — контекст тела (ADR-0008 п. 6): клетка с перепадом или узким
    // просветом для тела непроходима — та же ошибка данных, что стена.
    if (!isFree(map, player.x, player.y, player.radius, [], null, doors, floorUnder(map, player.x, player.y))) {
      const whose = seat === 0 ? '' : ` (место ${seat})`;
      throw new Error(`Точка входа оперативника занята стеной, дверью, перепадом или узким просветом (ADR-0008 п. 6)${whose}: (${player.x}, ${player.y})`);
    }
    players.push(player);
  }
  // [К] ОТ-2: дубликаты классов разрешены; запрет — данными (SQUAD), не кодом.
  if (!SQUAD.allowDuplicateClasses) {
    const seen = new Set<string>();
    for (const p of players) {
      if (seen.has(p.classId)) {
        throw new Error(`Класс «${p.classId}» в Отряде повторяется: SQUAD.allowDuplicateClasses = false (data/stats.ts)`);
      }
      seen.add(p.classId);
    }
  }
  return players;
}

/**
 * Карта занятия клеток телами живых врагов (SUMWOLF-47): в occupied — 1 в клетке
 * каждого твёрдого тела врага. Вызывается раз в тик вместе с твёрдыми телами
 * (sim.ts, syncSolids) — до шага врагов, поэтому все враги тика, каким бы id
 * они ни шагали, обходят одну и ту же карту (ADR-0002).
 */
export function syncOccupancy(s: SimState): void {
  const width = s.map.width;
  s.occupied.fill(0);
  for (const e of s.entities) {
    if (isSolidBody(e)) s.occupied[Math.floor(e.y) * width + Math.floor(e.x)] = 1;
  }
  s.occupancyPass++;
}

/**
 * Сущность Точки эвакуации — одна на Рейд (ADR-0004 п. 14).
 *
 * Вызывается после всех записей спавна и ставит сущность вслед за ними: id
 * данных и их сдвиги фаз из rng не сдвигаются, rng здесь не читается. Позиция —
 * ОБЯЗАТЕЛЬНОЕ поле данных evacPos, центр в клетках: по ключу спрайта sim её
 * не ищет — записи сцены Точки в spawns нет, а ключ называет только вид и
 * состояние.
 *
 * Ошибка данных роняет старт, как у прочих спавнов: evacPos отсутствует (данные
 * пришли без поля), вне карты, в стене, в ячейке двери или на другом теле —
 * в том числе на оперативнике Отряда.
 */
function placeEvacPoint(
  raid: RaidMapData,
  map: MapSnapshot,
  doors: RaidDoors,
  entities: EntityState[],
  solids: readonly Body[],
): EntityState {
  const pos = raid.evacPos;
  // Поле обязательное (RaidMapData), но данные могут прийти и без типов
  // (JSON, чужая сборка): честная ошибка данных вместо TypeError на undefined.
  if (pos === undefined) {
    throw new Error('В данных Рейда нет Точки эвакуации: поле evacPos { x, y } обязательно (ADR-0004 п. 14)');
  }
  // Пол Точки — контекст тела (ADR-0008 п. 6): клетка с перепадом или узким просветом
  // для тела непроходима — ошибка данных, как стена.
  if (!isFree(map, pos.x, pos.y, BODY_RADIUS, solids, null, doors, floorUnder(map, pos.x, pos.y))) {
    throw new Error(
      `Точка эвакуации evacPos (${pos.x}, ${pos.y}) в занятом месте: вне карты, в стене, в ячейке двери, перепад или узкий просвет (ADR-0008 п. 6), либо другое тело`,
    );
  }
  const point = createEvacPoint(entities.length + 1, pos.x, pos.y, EVAC_POINT_CLOSED_KEY);
  entities.push(point);
  return point;
}

/**
 * Остаток Таймера необратимости на тике: целые мс, не меньше нуля (контракт
 * types.ts, Snapshot.timerRemainMs). Длительность Рейда — per-raid, по
 * Сложности Рейда ([К] СЛ-3, SUMWOLF-301): DIFFICULTY[d].raidSeconds ×
 * TICK_HZ — 840 / 720 / 660 / 630 с. На «Глубине» (дефолт) 720 × 60 =
 * TIMER.totalTicks — формула и результат бит в бит прежние (инвариант СЛ-0;
 * равенство пресета «Глубина» числам TIMER сверяет смоук — stats.ts §2А).
 */
export function remainMsAt(difficulty: DifficultyId, tick: number): number {
  return Math.round((Math.max(0, DIFFICULTY[difficulty].raidSeconds * TICK_HZ - tick) * 1000) / TICK_HZ);
}

/**
 * Свежий иммутабельный снапшот для render/audio/ui (контракт — types.ts).
 *
 * Всё, что меняется, копируется: сущности, Отряд, двери, события. Единственное
 * общее место — карта: она неизменяема за Рейд, и адаптер движка опознаёт её
 * по ссылочному равенству, чтобы не пересобирать мир на каждом кадре.
 *
 * Сущности идут по возрастанию id, убранные с карты в список не попадают —
 * порядок стабилен от кадра к кадру. Убитые остаются в списке трупом
 * (dead = true, анимация смерти от тика гибели — entities.ts,
 * toEntitySnapshot): для sim их уже нет, для кадра — есть.
 *
 * ОТРЯД (ADR-0007 п. 2, 4): Snapshot.players — все оперативники по номерам,
 * погибший список не покидает; сокращение сингла (поле player в корне
 * снапшота) снято — потребители кадра читают players[leadPlayerId] (leadOf,
 * types.ts; SUMWOLF-163). Snapshot.leadPlayerId — Ведущий, первый ЖИВОЙ по
 * номеру: производное состояния Отряда (leadPlayerOf), второго хранимого
 * поля нет. Отряд не бывает пуст (createSimState всегда ставит оперативника
 * места 0) — гвард тот же, в leadPlayerOf.
 *
 * Этап Рейда и ключ спрайта Точки эвакуации — ОДНА производная от гибели
 * босса (bossDead; ADR-0004 п. 14): в одном снапшоте stage = 'evacuate'
 * ⇔ у Точки ключ открытый. Расходиться они не могут — второго писателя нет.
 *
 * Сложность Рейда (SUMWOLF-260) уходит ключом состояния (Snapshot.difficulty)
 * и в хеш не входит (hash.ts; причина — у DifficultyId в types.ts): хеш Рейда
 * на «Глубине» — тот же, что до появления сложности.
 */
export function snapshotOf(s: SimState): Snapshot {
  const tick = s.tick;
  const bossDead = s.bossDead;
  const evacPoint = s.evacPoint;
  const players: PlayerSnapshot[] = [];
  for (const p of s.players) players.push(playerSnapshotOf(p, tick));
  const entities: EntitySnapshot[] = [];
  for (const e of s.entities) {
    if (e.removed) continue;
    // Ключ спрайта в снимке переименовывают два производных состояния (оба —
    // «механизм Точки эвакуации»: поле сущности не меняется, ключ выводит
    // снимок): Точка — Этап Рейда (player.ts), Проповедник — телеграф замаха
    // струи preacher:heat1..heat3 (boss.ts preacherSpriteKey; SUMWOLF-308).
    let key = e.spriteKey;
    if (e === evacPoint) key = evacPointSpriteKey(bossDead);
    else if (e.kind === 'preacher') key = preacherSpriteKey(e, tick);
    entities.push(toEntitySnapshot(e, tick, key));
  }
  const snap: {
    -readonly [K in keyof Snapshot]: Snapshot[K];
  } = {
    tick,
    map: s.map,
    doors: s.doors.toSnapshots(tick),
    entities,
    projectiles: toProjectileSnapshots(s.projectiles),
    // Канал эффектов (SUMWOLF-308): сегменты струи Проповедника. Список, как
    // события и снаряды — новый массив на каждый снапшот, пустой вне окна
    // жизни луча; в хеш пустой канал не входит (hash.ts) — Рейд без струи
    // даёт прежний поток байт.
    fx: s.boss !== null && !s.boss.dead ? preacherFx(s.boss, tick) : [],
    players,
    leadPlayerId: leadPlayerOf(s),
    events: s.events.inWindow(tick),
    secretsFound: 0, // секреты — SUMWOLF-9
    secretsTotal: 0,
    difficulty: s.difficulty, // Сложность Рейда (SUMWOLF-260): ключ, в хеш не входит
    stage: bossDead ? 'evacuate' : 'hunt', // Этап Рейда (контракт 9e96107)
    // Таймер — per-raid по Сложности Рейда ([К] СЛ-3, SUMWOLF-301): остаток и
    // полная длительность от DIFFICULTY[s.difficulty].raidSeconds; на «Глубине»
    // бит в бит прежние значения (СЛ-0). Формула округления — types.ts: полная
    // длительность raidSeconds × TICK_HZ × 1000 / TICK_HZ = raidSeconds × 1000,
    // целое без накопления. Потребитель (HUD, портрет, рендер Деградации) считает
    // долю остатка и пороги пресета по этой паре и ключу difficulty.
    timerRemainMs: remainMsAt(s.difficulty, tick),
    timerTotalMs: DIFFICULTY[s.difficulty].raidSeconds * 1000,
  };
  if (s.outcome !== undefined) snap.outcome = s.outcome;
  return snap;
}

/**
 * ВЕДУЩИЙ [game] (ADR-0007 п. 4; SQUAD.leadRule 'firstAlive'): первый ЖИВОЙ по
 * номеру — тот, чьими глазами рисуется кадр общего экрана. Ведущий погиб —
 * кадр переходит следующему живому тем же тиком (никакого переключения нет:
 * каждый тик поле выводится заново).
 *
 * Погибли все — остаётся последний Ведущий: погибший последним (в тот же тик
 * или раньше наступает исход 'death'). Погибшие одним тиком — младший номер:
 * общее правило Отряда «при равенстве — меньший номер».
 */
function leadPlayerOf(s: SimState): PlayerId {
  let latest = s.players[0];
  if (latest === undefined) throw new Error('Отряд пуст: в Рейде нет ни одного оперативника');
  for (const p of s.players) {
    if (!p.dead) return p.id;
    if (p.deathTick > latest.deathTick) latest = p;
  }
  return latest.id;
}

/**
 * Оперативник в снапшоте. Активный ствол, патроны, весь Арсенал, ход
 * перезарядки ствола в руках и ход его смены (SUMWOLF-66) — из arsenal.ts
 * (weaponId первичен, слот — производное). Блок Оператора (Схема, Отказ, ход
 * пересборки) выдаётся ТОЛЬКО у Оператора и всегда вместе — контракт types.ts;
 * у остальных класса-полей в снимке нет. Ход перезарядки «Персея» — тот же ход,
 * что у стволов, и виден, только когда «Персей» в руках (ADR-0004 п. 20).
 *
 * Поля Отряда (контракт): id — место в Отряде; dead — с тика гибели до конца
 * Рейда; anim / animPhase — кадр для смотрящих со стороны (anim.ts): 'walk',
 * если сдвинулся на этом тике, 'attack' в тик выстрела, 'death' с тика гибели,
 * иначе 'idle'. Погибшему — все поля, как живому: hp при этом 0.
 */
function playerSnapshotOf(p: PlayerState, tick: number): PlayerSnapshot {
  const player: { -readonly [K in keyof PlayerSnapshot]: PlayerSnapshot[K] } = {
    id: p.id,
    x: p.x,
    y: p.y,
    angle: p.angle,
    pitch: p.pitch, // Наклон взгляда (ADR-0010 §А): обязательное поле, старт 0
    classId: p.classId,
    hp: p.hp,
    maxHp: p.maxHp,
    dead: p.dead,
    anim: p.anim,
    animPhase: animPhaseCore(p, tick),
    resource: p.resource,
    resourceMax: p.resourceMax,
    ...arsenalSnapshot(p.arsenal, tick),
    passTiers: [...p.passTiers], // пропуска — SUMWOLF-9
    passIds: [...p.passIds], // устаревшее: всегда пусто
    kills: p.kills,
  };
  const perseus = p.arsenal.perseus;
  if (perseus !== null) {
    const fields = perseusSnapshotFields(perseus, tick);
    player.schemeId = fields.schemeId;
    player.perseusJammed = fields.perseusJammed;
    if (fields.schemeProgress !== undefined) player.schemeProgress = fields.schemeProgress;
    if (p.arsenal.active === PERSEUS_ACTIVE && fields.reloadProgress !== undefined) {
      player.reloadProgress = fields.reloadProgress;
    }
  }
  return player;
}
