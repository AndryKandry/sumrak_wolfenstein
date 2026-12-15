/**
 * Сущности Рейда — враги, предметы и Силовое поле Инженера: состояние, спавн,
 * анимация, снимок.
 *
 * Сущность — данные плюс то, что sim меняет на тике: позиция (через
 * collision.ts), угол, здоровье и анимация. Решения «куда идти» принимает
 * ai.ts; урон, боль и смерть — combat.ts; куклы и Кукловод — boss.ts. Наружу
 * уходит только снимок: каждое getSnapshot() строит новые объекты, ссылок на
 * внутреннее состояние нет.
 *
 * Анимация считается в тиках sim, а не по времени кадра (ADR-0002) — anim.ts.
 */
import { isBossKind as isBossKindOf, type EnemyKind, type EntityKind, type EntitySnapshot, type MapSnapshot } from './types';
import type { Rng } from './rng';
import type { Body } from './collision';
import { BODY_RADIUS, isFree } from './collision';
import { floorUnder, type CellBlocks } from './world';
import { createAiState, type AiState } from './ai';
import { isSparkKind } from './fire';
import { animPhaseAt as animPhaseAtInternal, type AnimState } from './anim';
import { ENGINEER_DEVICE, ENEMIES, ENEMY_BODY_RADIUS, FIRE, PICKUPS, PUPPET_WAVES, WEAPONS, type EnemyBalance, type PuppetWave } from './data/stats';

/** Анимация сущностей — leaf-модуль anim.ts; здесь переэкспорт для потребителей сущностей. */
export { startAnim, animPhaseAt, IDLE_PERIOD_TICKS, WALK_PERIOD_TICKS } from './anim';

/**
 * Спавн врага: вид — это поведение (контракт EntityKind), canonical-ключ
 * спрайта — имя вида, отдельного поля не нужно.
 *
 * kind — только враг (EnemyKind, types.ts): Силовое поле врагом не спавнится,
 * его ставит Инженер командой special (A-5).
 */
export interface EnemySpawn {
  readonly kind: EnemyKind;
  readonly x: number;
  readonly y: number;
  /** Куда смотрит, радианы; конвенция PlayerSnapshot.angle. По умолчанию — 0. */
  readonly angle?: number;
  /**
   * Тег волны куклы (A-6, SUMWOLF-36): id волны из PUPPET_WAVES (data/stats.ts
   * — 'ante-room', 'wave-1', …). Кукла волны поднимается, когда её волна
   * активирована (спека §6.3), и входит в Щит рабов Кукловода.
   *
   * SUMWOLF-302: тот же тег — маркер группы Искры-охранницы босса R1
   * (Проповедника): «Галерея» = ante-room, залы логова = wave-1/2/3. У Искр
   * волн-приказов нет (охрана активна с первого кадра Рейда), тег держит счёт
   * Ауры жара, журнал и приёмку. Разрешён raider/soldier со `spark: true`
   * ([К] FIRE.affects) — проверка в spawnEntities.
   */
  readonly wave?: string;
  /**
   * «Страхующая» кукла (A-6): стоит вдали от Кукловода и боя (канон, ст. 1703),
   * в Щит рабов не входит, поднимается при подходе оперативника, а не по волне,
   * но держит Кукловода живым, пока её не нашли (PUPPET_INSURANCE_COUNT).
   *
   * Имеет смысл только для kind 'puppet' (SUMWOLF-302: на R1 «страхующих» нет —
   * их смысл умер вместе с альт-киллом кукол). У спавна куклы задаётся РОВНО
   * ОДНО из двух — wave или insurance; иное — ошибка данных Рейда: sim не
   * стартует (проверка в spawnEntities — SUMWOLF-10).
   */
  readonly insurance?: boolean;
  /**
   * Искра (SUMWOLF-267; спека баланса §7Б.4, канон ст. 1833/1618): рейдер
   * племени Искр — рядом с огнём быстрее, сильнее и быстрее реагирует (правило
   * — fire.ts, [К] FIRE). Флаг ставят данные Рейда: в пузыре нет обычных
   * рейдеров — все Искры (R1); на карте без огня флаг ничего не меняет (Ауры
   * нет — показатели прежние).
   *
   * Имеет смысл только для kind 'raider' и 'soldier' (FIRE.affects): куклы —
   * Искры лишь внешне (профиль `puppet`, спека §7Б.6), Кукловод — вне правила.
   * Флаг на другом виде или на предмете — ошибка данных Рейда (spawnEntities).
   */
  readonly spark?: true;
  /**
   * СТРАЖ-УЗЕЛ (SUMWOLF-341, [К]-спека Ф4 §6.5; GLOSSARY «Страж-узел»): тег
   * группы стражей логова босса, чья защита держится на живых стражах
   * («щит короны» Короля Скар’ло Дей R4, «Аура трофеев» Долгожителя-
   * коллекционера R3; правило — GUARD_SHIELD, stats.ts). Каждый живой страж-узел
   * снимает 10 % входящего урона боссу, до 50 % (boss.ts guardShieldPct).
   *
   * МАРКЕР ГРУППЫ, НЕ ПРИКАЗ — прецедент тегов волн Искр-охранниц Проповедника
   * R1 (SUMWOLF-302: `wave` у Искр — счёт Ауры жара, журнал, приёмка): стражи
   * активны с первого кадра как обычные рядовые (патруль, зрение, крик),
   * ничего не «встаёт» и не приказывается; тег читает ТОЛЬКО счёт щита, журнал
   * и приёмку. Радиуса у счёта нет: страж-узел считается, где бы ни стоял —
   * «страхующих»-узлов content не ставит вдали от логова (иначе дальняя охрана
   * кормила бы босса). Новых состояний ИИ нет (тип А).
   *
   * Разрешён любому врагу, КРОМЕ босс-вида (босс сам себе не страж — ошибка
   * данных, spawnEntities) и предмета. У Проповедника R1 роль стражей несут
   * Искры-охранницы с тегом `wave` — их данные не меняются, `guard` на R1 не
   * ставится. В снапшот НЕ идёт и в хеш не входит (как `spark` и `wave`): для
   * кадра страж-узел — свой вид; счёт щита — внутреннее дело sim. Понадобится
   * HUD-строка «Стражи: N/M» — поле объявляется здесь через architect (хеш —
   * по правилам ADR-0008 п. 10).
   */
  readonly guard?: true;
  /**
   * ПОСТ (SUMWOLF-360, [К]-спека Ф4 порции 2 §6.4, правила ПСТ-1…5; GLOSSARY
   * «Пост»): враг ДЕРЖИТ клетку спавна. В патруле не бродит — стоит, смотря
   * по углу спавна; в погоне и поиске цель шага ограничена поводком
   * POST.leashRadiusCells вокруг поста; потеряв цель — возвращается на пост
   * шагом, не телепортом. Решение владельца (SUMWOLF-352): «стражи у мачт
   * стоят — дефолт поведения на порции».
   *
   * ПОВЕДЕНИЕ, в отличие от `guard`: guard — только МАРКЕР группы (счёт
   * щита), post — ПРАВИЛО ИИ. Здесь — данные и проверка; поведение читает
   * ai.ts (SUMWOLF-363): патруль постового — стоять / вернуться
   * (standPost), в погоне и поиске цель шага ограничена кругом поводка
   * (clampToLeash — то же правило, что поводок босса) и шаг за круг не
   * уходит (стена поводка в tryStep). Врагу без `post` все эти ветки
   * недоступны — его Рейд побитно прежний.
   *
   * Разрешён только РЯДОВОМУ виду (не босс — у босса поводок уже есть,
   * PUPPETEER.leashRadiusCells; не кукла — её ведёт Кукловод) и не предмету;
   * иное — ошибка данных Рейда (spawnEntities). С `guard` сочетается: стражи
   * логова R8/R9 несут оба флага (маркер группы + пост). Точка поста —
   * позиция спавна (EntityState.post). В снапшот НЕ идёт и в хеш не входит
   * (как `guard`, `spark`, `wave`): для кадра постовой — свой вид; где ему
   * стоять — внутреннее дело sim. Понадобится кадру маркер поста — поле
   * объявляется в EntitySnapshot через architect.
   */
  readonly post?: true;
}

/**
 * Спавн предмета: поведения у предмета нет, поэтому вид один — `item`. ЧТО это,
 * называет canonical-ключ спрайта из словаря src/assets (`item:medkit`,
 * `item:ammo`, `item:key`): голого `item` в словаре нет (контракт EntityKind).
 * Поле обязательное: без него сущность уйдёт в кадр заглушкой-ошибкой.
 *
 * Два ключа независимы (A-2, SUMWOLF-36): spriteKey — как предмет ВЫГЛЯДИТ,
 * itemId — что он ДЕЛАЕТ при подборе. Выводить эффект из вида нельзя: ствол на
 * полу и пропуск яруса 2 видом от прочих не отличаются.
 */
export interface ItemSpawn {
  readonly kind: 'item';
  readonly x: number;
  readonly y: number;
  /**
   * Canonical-ключ спрайта — вид предмета; для сцены (Точка входа) — и
   * состояние.
   *
   * Точка эвакуации записью спавна не задаётся: её сущность ставит sim в поле
   * данных evacPos (createEvacPoint, ADR-0004 п. 14), а этот ключ sim не
   * читает — по ключу он цель не ищет.
   */
  readonly spriteKey: string;
  /**
   * Полезная нагрузка — ключ словаря данных Рейда (data/stats.ts): PICKUPS
   * ('medkit', 'ammoCrate', 'pass') либо WEAPONS — ствол на полу ('shkval',
   * 'persival', …).
   *
   * `?` — только у сцены: у Точки входа полезной нагрузки нет, её itemId не
   * заводится. У предмета ПОДБОРА поле обязательное: эффект sim читает лишь
   * из itemId, по spriteKey — никогда (A-2); запись без itemId подбором не
   * обрабатывается (player.ts, collectItems).
   */
  readonly itemId?: string;
  /**
   * Ярус КЛЮЧА — только вместе с itemId 'pass', той же единицей, что
   * DoorSnapshot.lockTier и PlayerSnapshot.passTiers. 'pass' без passTier и
   * passTier без 'pass' — ошибка данных Рейда: sim не стартует (проверка в
   * spawnEntities — SUMWOLF-9).
   *
   * ЧТО ЗА КЛЮЧ — решает пара (spriteKey, имя в `RaidMapData.passNames`):
   * «пропуск МИСП» (объекты Инициативы) или «Ключ-трофей» (логова рейдеров
   * R3/R4 — трофейный знак, шифр-таблица, корона; SUMWOLF-341, GLOSSARY
   * «Ключ-трофей»). Род для плашки называет словарь Рейда `passKinds`
   * (PassKind, types.ts; SUMWOLF-360). Механика одна. АНТИ-ПАТТЕРН R1 «ключ
   * без подбора»: запись
   * ключа БЕЗ itemId/passTier — декор, не подбирается; замок без подбираемого
   * ключа своего яруса отвергает validateRaidData (data/raid-map.ts), а не
   * делает Рейд непроходимым.
   */
  readonly passTier?: number;
}

/** Запись о спавне в данных Рейда: центр в клетках и кто это. */
export type EntitySpawn = EnemySpawn | ItemSpawn;

/** Id волны кукол — из словаря PUPPET_WAVES (data/stats.ts). */
export type PuppetWaveId = PuppetWave['id'];

/**
 * Самый быстрый враг Рейда, клеток/сек — верхняя граница шага любой сущности
 * (смоуки проверяют по ней скорость). Было ЗАГЛУШКОЙ [К] «3 для всех»; теперь
 * скорость каждого вида — ENEMIES[kind].speedPerSec (data/stats.ts), а это
 * максимум по словарю: Кукла, 3,3 (И-3).
 */
export const ENEMY_WALK_SPEED: number = Math.max(
  ...Object.values(ENEMIES).map((enemy) => enemy.speedPerSec),
);

/** Известные id волн: тег спавна куклы обязан быть из словаря PUPPET_WAVES. */
const WAVE_IDS: ReadonlySet<string> = new Set(PUPPET_WAVES.map((wave) => wave.id));

/** Известные id полезной нагрузки: PICKUPS и WEAPONS (data/stats.ts). */
const ITEM_IDS: ReadonlySet<string> = new Set([...Object.keys(PICKUPS), ...Object.keys(WEAPONS)]);

/** Известные виды врагов: ключи ENEMIES (data/stats.ts). */
const ENEMY_IDS: ReadonlySet<string> = new Set(Object.keys(ENEMIES));

/**
 * Силовое поле Инженера (вид `field`; контракт — у EntityKind, types.ts, A-5):
 * то, что sim знает о поле сверх общих полей сущности. Логика — fields.ts:
 * установка перед оперативником, поглощение атак врагов и распад.
 */
export interface FieldState {
  /** Осталось поглощённых атак врагов (ENGINEER_DEVICE.absorbMax); 0 — поле распалось. */
  absorbLeft: number;
  /** Тик распада: время жизни ENGINEER_DEVICE.durationTicks с момента установки. */
  expireTick: number;
}

/**
 * Сколько тиков Огненная струя видна в канале fx после выстрела, ВКЛЮЧИТЕЛЬНО
 * тик выстрела (SUMWOLF-308): 8 тиков ≈ 0,13 с на 60 Гц. Струя — хитскан:
 * урон мгновенный, и без этого окна кадр показывал бы пламя один кадр —
 * замах телеграфом (preacher:heat1..3) читается, а выстрел — нет. Число
 * выбирает sim по читаемости, НЕ [К]: балансовых следствий нет (урон и цикл
 * атаки от окна не зависят), game-designer его не ведёт.
 */
export const JET_BEAM_LIFE_TICKS = 8;

/**
 * Геометрия Огненной струи на тике выстрела (SUMWOLF-308): то, из чего boss.ts
 * строит сегменты канала fx (Snapshot.fx, контракт — FxSnapshot, types.ts).
 * Внутреннее состояние sim, в снапшот само не идёт. Луч — хитскан: урон
 * приходится в тик выстрела, а пламя должно жить несколько тиков (окно выше) —
 * поэтому геометрия записывается на тике выстрела и не пересчитывается: босс
 * в восстановлении уже ходит, и луч, привязанный к нему на ходу, тянулся бы
 * за ним, оторвавшись от точки удара.
 *
 * Пишет ТОЛЬКО ai.ts (fireShot), и только Проповеднику; читает boss.ts
 * (preacherFx, preacherSpriteKey не читает). Начало координат — центр босса на
 * тике выстрела; «рот» (отступ первого сегмента) — константа boss.ts.
 */
export interface JetBeamState {
  /** Центр босса на тике выстрела, клетки. */
  readonly x: number;
  readonly y: number;
  /** Высота глаза босса над базовым полом в точке (x, y), клетки (world.ts eyeAt). */
  readonly z: number;
  /** Уклон луча: Δz на клетку пути, к глазу цели (ВЫ-4); 0 — горизонтальный луч. */
  readonly dz: number;
  /** Направление луча, радианы (конвенция angle; у струи разброса нет). */
  readonly angle: number;
  /** Длина луча, клетки: до центра цели (попал), до стены/поля (упёрся) или вся дальность. */
  readonly len: number;
  /**
   * Последний ТИК СНИМКА, когда луч ещё виден в канале fx: снимок выстрела
   * плюс ещё JET_BEAM_LIFE_TICKS − 1. Метка снимка на единицу больше шага мира
   * (stepSim шагает мир и в конце шага инкрементирует счётчик), поэтому
   * записывает её ai.ts — ctx.tick выстрела + JET_BEAM_LIFE_TICKS.
   *
   * Уходит в снапшот ТЕМ ЖЕ ЧИСЛОМ (FxSnapshot.untilTick, SUMWOLF-374): сегмент
   * канала несёт своё окно жизни кадру — замороженный на исходе 'death' снимок
   * стоит на тике гибели Отряда, и струя гаснет в переходе смерти по нему.
   * Запись целиком по-прежнему внутренняя; поле в хеш не входит (hash.ts).
   */
  readonly untilTick: number;
}

/** Точка поста — позиция спавна постового врага, клетки (SUMWOLF-360; EntityState.post). */
export interface PostPoint {
  readonly x: number;
  readonly y: number;
}

/** Сущность Рейда — внутреннее состояние. Мутирует только sim. */
export interface EntityState extends Body, AnimState {
  /** Уникальный в Рейде id: выдаётся по порядку спавна и больше не меняется. */
  readonly id: number;
  readonly kind: EntityKind;
  /**
   * Canonical-ключ спрайта: имя вида у врага, ключ предмета — из записи спавна.
   * Меняет его на месте только обмен в занятом слоте (Э-10c, player.ts
   * dropSwappedWeapon): предмет на полу становится вытесненным стволом — тот же
   * id и место, другой вид.
   *
   * Точка эвакуации — исключение в снимке: её ключ каждый кадр называет Этап
   * Рейда (state.ts), поле для неё sim не читает.
   */
  spriteKey: string;
  /** Куда смотрит и идёт, радианы; конвенция PlayerSnapshot.angle. */
  angle: number;
  /** Скорость шага, клеток/сек: ENEMIES[kind].speedPerSec; у предмета 0. */
  readonly speed: number;
  /**
   * Радиус ПОПАДАНИЯ, клеток (ENEMIES[kind].hitRadius): полширины фигуры, его
   * спрашивают лучи урона (rays.ts). Радиус коллизии — Body.radius, он другой:
   * у врага ENEMY_BODY_RADIUS (0,3 — в проём проходит один), у предмета —
   * BODY_RADIUS (предмет не тело).
   */
  readonly hitRadius: number;
  /** Живой враг — твёрдое тело и блокирует движение; предмет и убитый — нет. */
  readonly solid: boolean;
  /**
   * Убит (контракт EntitySnapshot.dead). С тика гибели сущность — труп: стоит
   * в entities до конца Рейда (кадр рисует её из снимка), но для sim её нет —
   * не тело (isSolidBody), не цель, не слышит и не идёт. Анимация — 'death' от
   * тика гибели (combat.ts, killEnemy); в снимок уходит её прогресс 0..1,
   * ровно 1 — труп (toEntitySnapshot).
   */
  dead: boolean;
  /** Убрано с карты (подобрано): в снапшот не попадает, порядок остальных не меняется. */
  removed: boolean;
  /** Баланс вида врага (data/stats.ts); null — предмет. */
  readonly enemy: EnemyBalance | null;
  /** Здоровье врага и его максимум (A-3): выдаются парой только живому. */
  hp: number;
  /**
   * Максимум мутабелен с одним писателем — сборкой Рейда (state.ts): Сложность
   * Рейда ставит запас Кукловода при создании ([К] СЛ-2, DIFFICULTY[d].bossHpPct,
   * SUMWOLF-301), поверх видовых HP из ENEMIES; в бою не меняется. Рядовых и
   * кукол пресет не касается (дизайн 260 §3.4 — «НЕ масштабируется»).
   */
  maxHp: number;
  /**
   * Насторожен (A-3): видит оперативника или ищет его по тревоге, а не
   * патрулирует и не ждёт. Держит ai.ts (для Кукловода — boss.ts: он видит
   * глазами кукол).
   */
  alerted: boolean;
  /** Тег волны куклы; null — не кукла волны (не кукла или «страхующая»). */
  readonly wave: PuppetWaveId | null;
  /** «Страхующая» кукла (GLOSSARY): в Щит рабов не входит, но держит Кукловода. */
  readonly insurance: boolean;
  /**
   * Искра (EnemySpawn.spark, SUMWOLF-267): правило Ауры огня (fire.ts) читает
   * флаг вместе с видом и клеткой тела на каждом тике. false — обычный рейдер;
   * у предмета, поля и Точки эвакуации всегда false. В снапшот не идёт: для
   * кадра Искра — тот же вид, что её kind (ключ спрайта — имя вида).
   */
  readonly spark: boolean;
  /**
   * Страж-узел (EnemySpawn.guard, SUMWOLF-341): живой носитель тега входит в
   * счёт щита босса по стражам (boss.ts guardShieldPct) — пока не погиб
   * (dead проверяет счёт, removed у врагов не бывает). false — прочий враг;
   * у предмета, поля и Точки эвакуации всегда false. В снапшот не идёт:
   * для кадра страж-узел — тот же вид, что его kind.
   */
  readonly guard: boolean;
  /**
   * Пост (EnemySpawn.post, SUMWOLF-360; GLOSSARY «Пост»): точка поста —
   * позиция СПАВНА врага с флагом `post`; null — враг не постовой (у предмета,
   * поля, Точки эвакуации, куклы и босса всегда null: у босса свой пост —
   * AiContext.puppeteerPost). Данные за Рейд не меняются и за телом не
   * следуют: враг уходит с поста по поводку и возвращается сюда (ПСТ-3/4).
   * Клетка поста — Math.floor(x), Math.floor(y) (ПСТ-2: «в клетке поста»).
   * Читает ИИ (ai.ts — патруль, поводок, возврат и запрет спрыгивания с
   * кромки, SUMWOLF-363). В снапшот не идёт и в хеш не входит (hash.ts обходит
   * снимок EntitySnapshot — здесь этого поля нет).
   */
  readonly post: PostPoint | null;
  /**
   * Полезная нагрузка предмета (ItemSpawn.itemId); null — нет (сцена, враг).
   * Меняется на месте вместе с видом — только при обмене в занятом слоте
   * (Э-10c, player.ts dropSwappedWeapon).
   */
  itemId: string | null;
  /**
   * Патроны в обойме ствола НА ПОЛУ (Э-10c): столько осталось в стволе,
   * вытесненном на пол при обмене. null — обойма полная: у предмета из данных
   * Рейда (Э-10: находка с полной обоймой) и у всего, что не ствол с
   * боеприпасом. Имеет смысл только у kind 'item' со itemId — стволом.
   * Пишет dropSwappedWeapon, читает подбор (arsenal.ts, pickWeapon).
   */
  itemAmmo: number | null;
  /**
   * Подбор закрыт (Э-10c): вытесненный при обмене ствол нельзя взять, пока
   * оперативник не вышел из PLAYER.pickupRadius — иначе обмен шёл бы по кругу
   * каждый тик. Ставит dropSwappedWeapon, снимает unlockDroppedItems (обе —
   * player.ts). В снапшот не попадает: для кадра это обычный предмет.
   */
  pickupLocked: boolean;
  /** Ярус пропуска; null — не пропуск. */
  readonly passTier: number | null;
  /** Состояние ИИ врага; null — предмет (не ходит и не воюет). Перезаписывается новой записью при сбросе. */
  ai: AiState | null;
  /**
   * Силовое поле Инженера: запас поглощённых атак и тик распада; null — не
   * поле. Имеет смысл только для kind 'field' (ставит fields.ts по SpecialCmd).
   */
  readonly field: FieldState | null;
  /**
   * Геометрия Огненной струи на тике выстрела (SUMWOLF-308); null — струи в
   * ходу нет. Имеет смысл только для kind 'preacher' (пишет ai.ts, fireShot):
   * из неё boss.ts строит сегменты канала fx, пока тик не прошёл untilTick.
   * Психоудар Кукловода и прочие дальние атаки канал не пишут.
   */
  jetBeam: JetBeamState | null;
}

/** Твёрдое ли тело: живой враг блокирует движение, предмет и убитый — нет. */
export function isSolidBody(e: EntityState): boolean {
  return e.solid && !e.dead && !e.removed;
}

/**
 * Босс Рейда — вид из BOSS_KINDS (types.ts; SUMWOLF-341): Кукловод (raid-1,
 * механика §6.2–6.3), Проповедник (R1, SUMWOLF-302), Долгожитель-коллекционер
 * (R3), Король Скар’ло Дей (R4), Капитан Кровавых Корсаров (R8) и Главный
 * палач (R9; оба — SUMWOLF-360). Один на Рейд (createSimState): все ветки
 * босс-каркаса ai.ts/boss.ts/combat.ts/state.ts читают вид через этот
 * предикат, видоспецифичные числа — PUPPETEER, PREACHER и GUARD_SHIELD
 * (data/stats.ts).
 *
 * Реализация — в types.ts (лист): предикат нужен и вне sim (audio, ui), а
 * entities.ts им не импортировать. Отсюда — re-export: sim-код по-прежнему
 * берёт его здесь, одна функция на проект (прежде каждая сторона держала свою
 * копию `'puppeteer' || 'preacher'`). boss.ts импортирует combat.ts
 * (killEnemy) — поэтому предикат и живёт не в boss.ts.
 */
export const isBossKind: (kind: EntityKind) => boolean = isBossKindOf;

/**
 * Рядовой — враг вне правил босса и куклы: обычный солдат логова и крыльев
 * (рейдер, солдат, пять рядовых видов R3/R4 — SUMWOLF-341; четыре рядовых
 * вида R8/R9 — корсар, гарпунщик, охотник, палач — SUMWOLF-360). Рядовые
 * бродят в патруле (ai.ts moveByMode), кричат и слышат крик (combat.ts),
 * встают в очередь
 * стрелков (ai.ts isGunner / fireTurn). Кукла — не рядовая: её ведёт
 * Кукловод, она глуха и не бродит; босс — не рядовой: поводок и пост.
 *
 * ЧТО ЗДЕСЬ РЕШЕНО. Прежде «рядовой» в трёх местах значил буквальный список
 * `'raider' || 'soldier'` — новые виды R3/R4 мимо списков были бы телами без
 * патруля и крика. Список заменён классом: «есть баланс, не босс, не кукла».
 * Для пяти прежних видов класс даёт ровно прежнее множество {raider, soldier}
 * — поведение raid-1 и R1 бит в бит. Новый рядовой вид получает общий ИИ без
 * правок ai.ts/combat.ts (тип А, [К]-спека Ф4 §6.5). Видоспецифичные правила
 * (солдат держит дистанцию, струя Проповедника) остаются ветками по `kind`.
 */
export function isRankAndFileKind(kind: EntityKind): boolean {
  return kind !== 'item' && kind !== 'field' && kind !== 'puppet' && !isBossKindOf(kind);
}

/** Рядовой — живое тело рядового вида с балансом (предметы и поля отсекает). */
export function isRankAndFile(e: EntityState): boolean {
  return e.enemy !== null && isRankAndFileKind(e.kind);
}

/**
 * Приставка canonical-ключа предмета (контракт EntityKind). По ней sim
 * собирает ключ ствола, вытесненного на пол при обмене (Э-10c, конвенция A-12:
 * `item:` + weaponId — тот же ключ, что у находки в данных Рейда).
 */
export const ITEM_KEY_PREFIX = 'item:';

/** Ключ предмета по контракту: `item:` и непустое имя. */
function isItemKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > ITEM_KEY_PREFIX.length && key.startsWith(ITEM_KEY_PREFIX);
}

/** Снимок с черновика: те же поля, но записываемые — sim заполняет их по частям. */
type SnapshotDraft = { -readonly [K in keyof EntitySnapshot]: EntitySnapshot[K] };

/**
 * Поставить сущности на карту в порядке записей: id с единицы, по возрастанию.
 *
 * Спавн обязан быть свободным для радиуса тела вида (враг — ENEMY_BODY_RADIUS,
 * [К] В-16) — стена, закрытая дверь или другое тело на месте
 * спавна значит ошибку данных Рейда, и sim не стартует: тихо подвинуть
 * сущность нельзя, это ломало бы повторяемость. Твёрдые сущности добавляются
 * в `solids` по ходу, поэтому следующие спавны проверяются уже и против них.
 *
 * Ключ предмета проверяется по форме (`item:имя`), а не по словарю: словарь
 * спрайтов — в src/assets, и sim его не импортирует (контракт MapSnapshot).
 *
 * КОНТРАКТ СПАВНА (SUMWOLF-10; проверяется здесь — ошибка роняет старт):
 *  - кукла: РОВНО ОДНО из `wave` / `insurance`; тег волны — из PUPPET_WAVES;
 *  - вид врага — ключ ENEMIES: неизвестный `kind` (данные пришли JSON-ом) не
 *    превращается в тело без баланса — бессмертное, твёрдое и с ИИ;
 *  - `insurance` — только кукла; `wave` — кукла либо Искра-охранница босса R1
 *    (SUMWOLF-302: raider/soldier со `spark: true`, тег из PUPPET_WAVES);
 *  - Искра (`spark`): только рейдер и солдат ([К] FIRE.affects, SUMWOLF-267);
 *    у куклы, Кукловода, Проповедника и предмета флага быть не может;
 *  - страж-узел (`guard`, SUMWOLF-341): любой враг, кроме босс-вида (босс сам
 *    себе не страж) и предмета; у Проповедника R1 стражи считаются по тегу
 *    `wave`, `guard` там не нужен;
 *  - пост (`post`, SUMWOLF-360): только рядовой вид (не босс — у босса
 *    поводок уже есть; не кукла — её ведёт Кукловод) и не предмет; с `guard`
 *    сочетается (стражи логова R8/R9 несут оба флага);
 *  - предмет: itemId 'pass' ⇔ passTier (целое ≥ 1); itemId — из PICKUPS или
 *    WEAPONS;
 *  - у врага не бывает itemId/passTier (карта может прийти JSON-ом — типы
 *    не спасают, поэтому поле проверяется и там, где его нет в типе).
 *
 * Из rng на сущность берётся одно число — сдвиг фазы анимации.
 */
export function spawnEntities(
  spawns: readonly EntitySpawn[],
  map: MapSnapshot,
  solids: Body[],
  rng: Rng,
  doors: CellBlocks | null = null,
): EntityState[] {
  const entities: EntityState[] = [];
  for (const spawn of spawns) {
    const id = entities.length + 1;
    const raw = spawn as unknown as Record<string, unknown>;
    let wave: PuppetWaveId | null = null;
    let insurance = false;
    let itemId: string | null = null;
    let passTier: number | null = null;
    let spark = false;
    let guard = false;
    let post: PostPoint | null = null;
    if (spawn.kind === 'item') {
      if (raw['spark'] !== undefined) {
        throw new Error(`Спавн предмета #${id} (${spawn.x}, ${spawn.y}) несёт spark — это поле врага (Искра, SUMWOLF-267)`);
      }
      if (raw['guard'] !== undefined) {
        throw new Error(`Спавн предмета #${id} (${spawn.x}, ${spawn.y}) несёт guard — это поле врага (страж-узел, SUMWOLF-341)`);
      }
      if (raw['post'] !== undefined) {
        throw new Error(`Спавн предмета #${id} (${spawn.x}, ${spawn.y}) несёт post — это поле врага (Пост, SUMWOLF-360)`);
      }
      if (!isItemKey(spawn.spriteKey)) {
        throw new Error(
          `Спавн предмета #${id} без ключа вида (${spawn.x}, ${spawn.y}): spriteKey должен быть «item:имя»`,
        );
      }
      const isPass = spawn.itemId === 'pass';
      if (isPass !== (spawn.passTier !== undefined)) {
        throw new Error(
          `Спавн предмета #${id} (${spawn.x}, ${spawn.y}): itemId 'pass' и passTier задаются только вместе`,
        );
      }
      if (spawn.passTier !== undefined && !(Number.isInteger(spawn.passTier) && spawn.passTier >= 1)) {
        throw new Error(`Спавн предмета #${id} (${spawn.x}, ${spawn.y}): passTier — целое число ≥ 1`);
      }
      if (spawn.itemId !== undefined && !ITEM_IDS.has(spawn.itemId)) {
        throw new Error(
          `Спавн предмета #${id} (${spawn.x}, ${spawn.y}): неизвестный itemId «${spawn.itemId}»`,
        );
      }
      itemId = spawn.itemId ?? null;
      passTier = spawn.passTier ?? null;
    } else {
      if (!ENEMY_IDS.has(spawn.kind)) {
        throw new Error(
          `Спавн врага #${id} «${spawn.kind}»: неизвестный вид — его нет в ENEMIES (data/stats.ts)`,
        );
      }
      if (raw['itemId'] !== undefined || raw['passTier'] !== undefined) {
        throw new Error(`Спавн врага #${id} «${spawn.kind}» несёт itemId/passTier — это поля предмета`);
      }
      const hasWave = spawn.wave !== undefined;
      insurance = spawn.insurance === true;
      // «Страхующая» — только кукла (ст. 1703); SUMWOLF-302: на R1 их нет, у
      // Искр поле бессмысленно — оно держало альт-килл кукол.
      if (insurance && spawn.kind !== 'puppet') {
        throw new Error(`Спавн врага #${id} «${spawn.kind}» несёт insurance — это поле куклы`);
      }
      if (spawn.kind === 'puppet' && hasWave === insurance) {
        throw new Error(
          `Спавн куклы #${id} (${spawn.x}, ${spawn.y}): нужно РОВНО ОДНО из wave или insurance`,
        );
      }
      if (spawn.wave !== undefined && !WAVE_IDS.has(spawn.wave)) {
        throw new Error(
          `Спавн врага #${id} (${spawn.x}, ${spawn.y}): тег волны «${spawn.wave}» не из PUPPET_WAVES`,
        );
      }
      // Искра-охранница босса R1 (SUMWOLF-302, [К]-спека §3.3/§7): `wave`
      // разрешается raider/soldier со `spark` — у прочих видов тега быть не
      // может (у куклы он приказ волны, у боссов и предмета — ничто).
      if (hasWave && spawn.kind !== 'puppet' && !(spawn.spark === true && isSparkKind(spawn.kind))) {
        throw new Error(
          `Спавн врага #${id} «${spawn.kind}» (${spawn.x}, ${spawn.y}) несёт wave — тег волны бывает у куклы или Искры-охранницы (${FIRE.affects.join(', ')} со spark)`,
        );
      }
      if (spawn.wave !== undefined) wave = spawn.wave as PuppetWaveId;
      // Искра (SUMWOLF-267): флаг имеет смысл только у видов, к которым применимо
      // правило огня ([К] FIRE.affects). Кукла — Искра лишь внешне: флаг на ней
      // молча не действовал бы, поэтому — ошибка данных, а не тихое «как есть».
      spark = spawn.spark === true;
      if (spark && !isSparkKind(spawn.kind)) {
        throw new Error(
          `Спавн врага #${id} «${spawn.kind}» (${spawn.x}, ${spawn.y}) несёт spark — Искры только ${FIRE.affects.join(', ')} (FIRE.affects)`,
        );
      }
      // Страж-узел (SUMWOLF-341): босс сам себе не страж — счёт его щита идёт
      // по другим телам (GUARD_SHIELD.kinds — виды боссов, не стражи).
      guard = spawn.guard === true;
      if (guard && isBossKindOf(spawn.kind)) {
        throw new Error(
          `Спавн врага #${id} «${spawn.kind}» (${spawn.x}, ${spawn.y}) несёт guard — страж-узел не босс: босс сам себе не страж (BOSS_KINDS, types.ts)`,
        );
      }
      // Пост (SUMWOLF-360, ПСТ-1): точка поста — позиция спавна. Постовой
      // бывает только рядовой: у босса поводок уже есть (PUPPETEER.leashRadiusCells,
      // пост — ctx.puppeteerPost), куклу ведёт Кукловод — флаг на них молча
      // не действовал бы, поэтому ошибка данных, а не тихо «как есть».
      if (spawn.post === true) {
        if (!isRankAndFileKind(spawn.kind)) {
          throw new Error(
            `Спавн врага #${id} «${spawn.kind}» (${spawn.x}, ${spawn.y}) несёт post — Пост бывает только у рядового вида: у босса поводок (PUPPETEER.leashRadiusCells), куклу ведёт Кукловод (SUMWOLF-360)`,
          );
        }
        post = { x: spawn.x, y: spawn.y };
      }
    }
    const enemy = spawn.kind !== 'item';
    // Радиус тела вида: враг — ENEMY_BODY_RADIUS ([К] В-16: в проём шириной в
    // клетку проходит один), предмет — BODY_RADIUS (предмет не тело, радиус формальный).
    const bodyRadius = enemy ? ENEMY_BODY_RADIUS : BODY_RADIUS;
    // Пол точки спавна — контекст тела (ADR-0008 п. 6): спавн в клетке, куда нельзя
    // ступить (перепад, узкий просвет), — та же ошибка данных, что стена.
    if (!isFree(map, spawn.x, spawn.y, bodyRadius, solids, null, doors, floorUnder(map, spawn.x, spawn.y))) {
      throw new Error(
        `Спавн «${spawn.kind}» #${id} в занятом месте (${spawn.x}, ${spawn.y}): стена, закрытая дверь, перепад или узкий просвет (ADR-0008 п. 6) либо другое тело`,
      );
    }
    const balance: EnemyBalance | null = enemy ? ENEMIES[spawn.kind] : null;
    const isPuppet = spawn.kind === 'puppet';
    // Предмет никуда не смотрит: у его записи спавна нет угла. Угол врага —
    // и угол спавна его ИИ (AiState.postAngle): постовой, вернувшись на пост,
    // смотрит по нему (ПСТ-2, ai.ts standPost); прочим не читается.
    const facing = enemy ? ((spawn as EnemySpawn).angle ?? 0) : 0;
    const e: EntityState = {
      id,
      kind: spawn.kind,
      spriteKey: enemy ? spawn.kind : (spawn as ItemSpawn).spriteKey,
      x: spawn.x,
      y: spawn.y,
      radius: bodyRadius,
      angle: facing,
      speed: balance ? balance.speedPerSec : 0,
      hitRadius: balance ? balance.hitRadius : 0,
      solid: enemy,
      anim: 'idle',
      animTick: 0,
      animTicks: 0,
      phaseOffset: rng(),
      puppetState: isPuppet ? 'dormant' : null,
      dead: false,
      removed: false,
      enemy: balance,
      hp: balance ? balance.hp : 0,
      maxHp: balance ? balance.hp : 0,
      alerted: false,
      wave,
      insurance,
      spark,
      guard,
      post,
      itemId,
      // Предмет из данных Рейда: обойма находки полная (Э-10), подбора не закрывали.
      itemAmmo: null,
      pickupLocked: false,
      passTier,
      ai: enemy ? createAiState(facing) : null,
      field: null,
      jetBeam: null,
    };
    entities.push(e);
    if (isSolidBody(e)) solids.push(e);
  }
  return entities;
}

/**
 * Сущность Точки эвакуации — ставит sim при сборке Рейда (state.ts), а не
 * запись спавна в данных (ADR-0004 п. 14).
 *
 * Предмет сцены, как Точка входа из spawnEntities: не тело (ходу не мешает),
 * не цель (урона по ней нет), без полезной нагрузки, никуда не смотрит.
 *
 * `id` выдаёт вызывающий код — вслед за последней записью спавна, чтобы id
 * данных не сдвигались. Сдвиг фазы — 0: rng не читается, случайная
 * последовательность Рейда остаётся последовательностью данных.
 *
 * `spriteKey` — ключ закрытой Точки. В снимке ключ каждый кадр называет Этап
 * Рейда (player.ts, evacPointSpriteKey; применяет state.ts): открытие Точки
 * гибелью Кукловода состояние сущности не меняет.
 */
export function createEvacPoint(id: number, x: number, y: number, spriteKey: string): EntityState {
  return {
    id,
    kind: 'item',
    spriteKey,
    x,
    y,
    radius: BODY_RADIUS,
    angle: 0,
    speed: 0,
    hitRadius: 0,
    solid: false,
    anim: 'idle',
    animTick: 0,
    animTicks: 0,
    phaseOffset: 0,
    puppetState: null,
    dead: false,
    removed: false,
    enemy: null,
    hp: 0,
    maxHp: 0,
    alerted: false,
    wave: null,
    insurance: false,
    spark: false,
    guard: false,
    post: null,
    itemId: null,
    itemAmmo: null,
    pickupLocked: false,
    passTier: null,
    ai: null,
    field: null,
    jetBeam: null,
  };
}

/**
 * Силовое поле Инженера — сущность, которую ставит оперативник командой
 * special (fields.ts), а не запись спавна в данных (A-5).
 *
 * НЕ ТЕЛО: оперативник проходит сквозь поле, его выстрелы и взгляд — тоже
 * (solid = false, в solids его нет). Для врагов клетка поля непроходима и
 * непрозрачна — не телом, а списком преград (EnemyBlocks, fields.ts): их
 * движение, взгляд и лучи читают его как стену.
 *
 * Позиция — центр клетки (целое + 0.5); угол смысла не имеет (0); ключ спрайта
 * — имя вида `field`, как у врагов (объявляет src/assets). Анимация циклическая
 * (idle): сдвиг фазы 0, rng НЕ читается — поле ставит игрок, и случайная
 * последовательность Рейда остаётся последовательностью данных. hp/maxHp,
 * alerted и puppetState полю не выдаются (toEntitySnapshot: enemy = null).
 *
 * `id` выдаёт состояние Рейда (nextEntityId): вслед за последней сущностью,
 * по возрастанию. Исчерпанное или истёкшее поле убирается с карты (removed) —
 * поля с dead = true не бывает (контракт EntityKind).
 */
export function createFieldEntity(id: number, cx: number, cy: number, tick: number): EntityState {
  return {
    id,
    kind: 'field',
    spriteKey: 'field',
    x: cx + 0.5,
    y: cy + 0.5,
    radius: BODY_RADIUS,
    angle: 0,
    speed: 0,
    hitRadius: 0,
    solid: false,
    anim: 'idle',
    animTick: tick,
    animTicks: 0,
    phaseOffset: 0,
    puppetState: null,
    dead: false,
    removed: false,
    enemy: null,
    hp: 0,
    maxHp: 0,
    alerted: false,
    wave: null,
    insurance: false,
    spark: false,
    guard: false,
    post: null,
    itemId: null,
    itemAmmo: null,
    pickupLocked: false,
    passTier: null,
    ai: null,
    field: { absorbLeft: ENGINEER_DEVICE.absorbMax, expireTick: tick + ENGINEER_DEVICE.durationTicks },
    jetBeam: null,
  };
}

/**
 * Снимок сущности для кадра: новый объект, только данные.
 *
 * Убитый остаётся в снимке до конца Рейда и проходит анимацию смерти
 * (SUMWOLF-139): anim = 'death', animPhase — прогресс падения 0..1 от тика
 * гибели, тем же счётом, что боль и атака (anim.ts): +1/COMBAT.deathTicks
 * за тик, ровно 1 с тика «гибель + deathTicks» и до конца Рейда. Отсчёт
 * идёт от гибели, а не от глобального тика: иначе кадр не отличит падение
 * от трупа. Позиция и угол с тика гибели не меняются.
 *
 * Правило кадра (render): dead = true — только кадры смерти: animPhase < 1 —
 * падение (номер кадра по фазе), animPhase = 1 — труп; кадры живого ключа
 * убитому не показываются. С исходом Рейда мир замирает: враг, погибший
 * позже чем за deathTicks до исхода, остаётся в фазе < 1 — это тоже кадр
 * смерти, а не живой.
 *
 * Видовые поля — по контракту (types.ts): hp/maxHp и alerted — только живому
 * врагу и парой; puppetState — только живой кукле. У Силового поля (kind
 * 'field') их нет: кадр получает вид, центр клетки и циклическую фазу.
 *
 * `spriteKey` — ключ спрайта в снимке; по умолчанию — ключ самой сущности.
 * Переименовывает только state.ts: Точке эвакуации (ключ называет Этап Рейда,
 * а не запись спавна) и Проповеднику — телеграф замаха струи
 * (preacher:heat1..heat3, boss.ts preacherSpriteKey; SUMWOLF-308).
 */
export function toEntitySnapshot(e: EntityState, tick: number, spriteKey: string = e.spriteKey): EntitySnapshot {
  const snap: SnapshotDraft = {
    id: e.id,
    kind: e.kind,
    x: e.x,
    y: e.y,
    angle: e.angle,
    spriteKey,
    // Убитый — в анимации смерти от тика гибели (killEnemy → startAnim), и фаза
    // считается ей же (anim.ts): подменять её готовой единицей нельзя — кадр
    // не увидел бы падения.
    anim: e.dead ? 'death' : e.anim,
    animPhase: animPhaseAtInternal(e, tick),
    dead: e.dead,
  };
  if (e.enemy !== null && !e.dead) {
    snap.hp = e.hp;
    snap.maxHp = e.maxHp;
    snap.alerted = e.alerted;
    if (e.puppetState !== null) snap.puppetState = e.puppetState;
  }
  return snap;
}
