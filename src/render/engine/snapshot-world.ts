/**
 * Адаптер снапшота sim → движок: карта и двери (EngineWorld), спрайты сущностей,
 * снарядов (ADR-0004), оперативников Отряда (SUMWOLF-153, ADR-0007 п. 4) и
 * сегменты канала fx (Snapshot.fx, SUMWOLF-308).
 *
 * Контракт sim↔render (SPEC.md): рендер читает только снапшот и ничего в нём
 * не меняет. Здесь нет состояния игры — только производные от частей снапшота
 * (индекс дверей, список спрайтов), пересчитываемые на каждый кадр.
 *
 * Стабильность ссылок — по частям (src/sim/types.ts, шапка файла):
 *  - карта: ссылка стабильна весь Рейд, кэш по ней разрешён. setMap с той же
 *    ссылкой не делает ничего. По карте один раз строится индекс «клетка →
 *    зона заражения» (map.zones, SUMWOLF-116): регионам карты даётся номер
 *    записи таблицы пар сборщика, прямоугольники разворачиваются в клетки;
 *  - двери: у записей нет идентичности по ссылке — это новые объекты на каждый
 *    снапшот, дверь узнают по ячейке. Поэтому индекс «ячейка → дверь» строится
 *    заново на каждый setDoors, за O(числа дверей). Записи не копируются:
 *    DoorSnapshot — надмножество Door движка, и doorAt отдаёт запись снапшота
 *    как есть (ADR-0004 п. 6);
 *  - сущности: идентичность — id, а не индекс в списке (подобранное пропадает,
 *    индексы сдвигаются). Адаптер не хранит по сущности ничего между кадрами:
 *    каждая запись EngineSprite перезаписывается целиком из записи снапшота,
 *    поэтому сдвиг индексов ничего не ломает. Кадр состояния врага (SUMWOLF-139)
 *    — не исключение: выводится из полей записи снапшота (dead, animPhase,
 *    hp/maxHp) на каждом кадре заново, а не помнится от прошлого. Сами записи и
 *    список переиспользуются;
 *  - снаряды (ADR-0004 п. 18): то же правило — адаптер ничего не хранит по
 *    снаряду между кадрами, запись перезаписывается целиком. Снаряд живёт
 *    секунды и покидает список взрывом, поэтому число спрайтов в кадре меняется
 *    чаще, чем от сущностей: пока оно не меняется, аллокаций нет;
 *  - подмена вида по ключу (SpriteOverride, фантом-пугало SUMWOLF-116) —
 *    четвёртый аргумент sprites(): записи одного ключа скрыты, кроме одной, и
 *    та рисуется названным кадром. Запись заводит эффект (phantom-startle.ts),
 *    адаптер её читает и не хранит;
 *  - оперативники Отряда (SUMWOLF-153, ADR-0007 п. 4) — пятый и шестой
 *    аргументы sprites(): Snapshot.players и leadPlayerId. Весь Отряд,
 *    КРОМЕ Ведущего (из чьих глаз кадр), встаёт в тот же список спрайтов —
 *    общие сортировка по глубине и обрезка о стены. Вида по ключу из снапшота
 *    у них нет: запись выбирается по классу и месту (OperativeTable, класс →
 *    по местам), кадр — по dead / anim / animPhase (правила — у
 *    operativeFrameOf). Запись получает поле seat (место): по нему сборщик
 *    ставит бейдж (seat-badges.ts). Адаптер по оперативнику между кадрами
 *    не хранит ничего.
 *
 * КОНТРАКТ ОПОЗНАНИЯ «СПРАЙТ ЭТОЙ СУЩНОСТИ» (SUMWOLF-345; канон — у
 * EntitySnapshot.id, src/sim/types.ts). id сущности в запись спрайта не
 * пишется, а эффект, которому нужен спрайт узла (node-discharge.ts findLift:
 * низ спрайта узла задаёт разряду место в кадре), ищет его в списке кадра по
 * позиции, габаритам вида и текстуре. Поэтому три свойства записей сущностей —
 * КОНТРАКТ адаптера, а не случайность реализации:
 *  - позиция записи — те же double, что в записи снапшота (place:
 *    `record.x = item.x`, без пересчёта и округления) — строгое равенство
 *    корректно;
 *  - width / height — габариты вида (asset.width / asset.height — та же запись
 *    таблицы, из которой сборщик берёт вид узла для эффекта), texture —
 *    asset.texture (тот же объект Texture, что в таблице спрайтов по id);
 *    запись ПОДМЕНЫ вида (override.texture, фантом-пугало) контракт не несёт —
 *    узла подмена не касается, иначе эффект его не опознает (подъём 0);
 *  - одна запись на живую сущность: призрак распада — запись УБРАННОГО с карты
 *    поля (живого поля в списке нет).
 * Менять любое из них — значит пересматривать и поиск в findLift, и контроль
 * R9b/R9c (tests/render/living-world.mjs). Снимается контракт введением
 * EngineSprite.id (architect) — поводы перечислены у EntitySnapshot.id.
 *
 * Аллокаций в стационаре нет (смоук считает GC за большой прогон). Для этого
 * индекс дверей живёт в типизированных массивах, а length JS-массива спрайтов
 * меняется только при реальном изменении числа спрайтов: установка length
 * заставляет V8 выбросить или подрезать backing store, и следующая запись в
 * массив выделяет его заново — по разу на кадр.
 *
 * ЗОНЫ ЗАРАЖЕНИЯ (SUMWOLF-116; ADR-0004 п. 22). MapSnapshot.zones — регионы
 * «зона + прямоугольники в клетках»; адаптер разворачивает их в индекс
 * «клетка → номер пары плоскостей» один раз на карту и отвечает EngineWorld.zoneAt
 * без аллокаций: 0 — клетка вне зон (базовая пара стиля), n ≥ 1 — запись
 * n − 1 таблицы ZonePlaneStyle, переданной сборщиком. Буква зоны карты
 * (ZoneId) — ключ записи таблицы: у повторившегося ключа действует первая по
 * порядку запись; зоне карты без записи номера нет — её клетки вне зон.
 * Правила разметки — у поля в src/sim/types.ts: клетка принадлежит ПЕРВОЙ по
 * порядку записи, чей прямоугольник её накрывает (пересечение зон разных букв
 * — ошибка данных, сборку карты обязана отвергнуть validateRaidData); клетка
 * вне прямоугольников — вне зон, это не ошибка. Край карты обрезает
 * прямоугольник; прямоугольник с негодными числами — ошибка данных снапшота,
 * не разворачивается, как дверь вне карты. Стены в прямоугольнике получают ту
 * же зону: для кадра это безразлично — стену рисует стена, а полу под ней
 * неоткуда взяться.
 *
 * sim двери пока не выдаёт (USE и карта с дверями — SUMWOLF-9): пустой список
 * означает «дверей нет».
 *
 * ВЫСОТЫ (ADR-0008, SUMWOLF-247). Пол и потолок клетки — MapSnapshot.floorH /
 * ceilH (развернутые массивы по стабильной ссылке карты): адаптер читает их
 * напрямую в floorAt / ceilAt — без индекса, как cellAt. Отсутствие полей —
 * переходное (`?` снимает architect в Ф3): читается как «плоско» (0 / 16),
 * кадр любой плоской карты — побитно прежний. НИЗ СПРАЙТА (EngineSprite.z,
 * клетки над базовым полом): тело стоит на полу своей клетки (п. 6: z —
 * производная (x, y) и карты, в снапшот не идёт), поэтому сущность, призрак
 * распада и оперативник Отряда получают z = floorAt(клетки) / 16 — на плоской
 * карте это 0, и спрайт рисуется прежней формулой. Снаряд — ProjectileSnapshot.z
 * (п. 9, переходно необязательное: отсутствие = высота глаз, 0,5 клетки), и
 * это ТОЧКА (высота полёта), не низ: адаптер сдвигает низ спрайта на
 * (точка − 0,5) — непрерывно на плоском значении, ассетный сдвиг vMove
 * сохраняется; на плоской карте (z = 0,5) запись получает z = 0 и кадр «Шара»
 * прежний (его вертикальное положение задаёт ассет).
 *
 * КРИВАЯ ВЫСОТЫ ТЕЛ (SUMWOLF-311, height-curve.ts): z тела — производная
 * пола КЛЕТКИ, пересечение кромки меняет его СКАЧКОМ, и на плавном докате
 * глаза (SUMWOLF-299) телепорт спрайта на ступень стал заметен («противник
 * висел в воздухе, потом визуально спустился»). Тот же ратифицированный
 * механизм, что у глаза: низ спрайта докатывает к полу своей клетки шагами
 * approachHeight по тикам снапшота. Тик кадра приходит от сборщика —
 * setTick() (сосед setMap / setDoors); не задан — сглаживания нет, z = пол
 * клетки сразу (смоуки адаптера и эталонные сцены прежние до байта). Снаряду
 * кривая не нужна: его z непрерывен от sim (п. 9), не производная клетки.
 * ИДЕНТИЧНОСТЬ ЗАПИСЕЙ — КЛЮЧ id В НЕЙМСПЕЙСЕ ВЛАДЕЛЬЦА (HIGH ревью 311):
 * у sim ТРИ непересекающихся счётчика — сущности и поля (1..N, общий:
 * призрак распада продолжает запись своего поля), оперативники (0..4,
 * players[i].id === i), снаряды (1..M, nextProjectileId, «с id сущностей не
 * сравнивается»). Голый числовой id снаряда совпадал с тёзкой-врагом и сбивал
 * его докат, поэтому снаряды в zGlide не пишутся вовсе, а оперативники
 * получают ключ со сдвигом PLAYER_GLIDE_KEY_BASE. Индексы списка спрайтов
 * сдвигаются от кадра к кадру — по слоту помнить нельзя.
 */
import type { DoorSnapshot, EntitySnapshot, FxSnapshot, MapSnapshot, PlayerSnapshot, ProjectileSnapshot, ZoneRegion } from '../../sim/types';
import { NO_EVENT_AGE, type EnemyHitAges, type FieldDecayGhost, type FieldEventAges } from './combat-events';
import { HEIGHT_WARP_TICKS, approachHeight } from './height-curve';
import type { ZonePlaneStyle } from './style';
import { HEIGHT_UNITS_PER_CELL, type Door, type EngineWorld, type FloorPoint } from './world';
import type { EngineSprite } from './sprites';
import type { OperativeAssetSource, OperativeTable, SpriteAsset, SpriteFrameAsset, SpriteTable } from './sprite-table';

/** Незаданный id текстуры: слота с таким номером в таблице спрайтов нет → заглушка-ошибка. */
const MISSING_TEXTURE_ID = -1;

/**
 * Вид сущности, ключа которой нет в таблице: целая клетка на высоте глаз.
 * Ошибка видна сразу, а сущность не пропадает тихо (sprite-table.ts).
 */
const MISSING_ASSET: SpriteAsset = Object.freeze({
  texture: MISSING_TEXTURE_ID,
  width: 1,
  height: 1,
  vMove: 0,
});

/** Таблица без ключей: сборщик не передал таблицу — любая сущность попадает в кадр заглушкой. */
const NO_TABLE: SpriteTable = new Map<string, SpriteAsset>();
/** Таблицы оперативников нет: союзник — заглушка-ошибка, как всякий незнакомый вид. */
const NO_OPERATIVES: OperativeTable = new Map<string, readonly OperativeAssetSource[]>();
/** Таблицы пар нет: у зон карты номера нет — все клетки вне зон (базовая пара). */
const NO_ZONE_STYLES: readonly ZonePlaneStyle[] = Object.freeze([]);
const NO_ENTITIES: readonly EntitySnapshot[] = Object.freeze([]);
const NO_PROJECTILES: readonly ProjectileSnapshot[] = Object.freeze([]);
/** Канала fx в аргументах sprites() нет — сегментов нет (смоуки собирают снапшоты вручную). */
const NO_FX: readonly FxSnapshot[] = Object.freeze([]);
/** Отряда в аргументах sprites() нет — спрайтов союзников нет (смоуки, сингл-фикстуры). */
const NO_PLAYERS: readonly PlayerSnapshot[] = Object.freeze([]);
/** Место не задано: спрайт — не оперативник, поля seat не получает. */
const NO_SEAT = -1;
/**
 * Высота снаряда на плоской карте — высота глаз, клетки (ADR-0008 п. 9:
 * eyeHeightUnits / HEIGHT_UNITS_PER_CELL = 0,5; то же число хеш подставляет
 * за отсутствие, п. 10). Снаряд с такой высотой рисуется как до высот.
 */
const PROJECTILE_EYE_Z = 0.5;
/**
 * Canonical-ключ спрайта Силового поля — имя вида (контракт EntityKind,
 * src/sim/types.ts: «ключ спрайта — имя вида `field`, как у врагов»).
 * Нужен призраку распада: событие fieldDecay называет id и позицию, а вида у
 * события нет — распад рисуется тем же спрайтом, каким поле стояло.
 */
const FIELD_SPRITE_KEY = 'field';

/**
 * Сдвиг ключа zGlide для оперативников Отряда (HIGH ревью 311): место —
 * players[i].id === i, 0..4 (ADR-0007), а сущности нумеруются с 1 — голый id
 * оперативника 1 совпадал с врагом 1 и делил с ним запись доката. Ключ
 * оперативника = эта база + место: вне обоих счётчиков sim (сущности и
 * снаряды растут от единиц до десятков за Рейд, база — 10⁹, Smi).
 */
const PLAYER_GLIDE_KEY_BASE = 1_000_000_000;

/**
 * Стадия смерти по прогрессу падения 0..1 (PlayerSnapshot.animPhase погибшего;
 * тот же договор sim, что у EntitySnapshot): прогресс меньше 1 — кадр i, пока
 * прогресс < (i + 1) / (n − 1); прогресс 1 и фаза вне падения (NaN,
 * отрицательная) — последний кадр, труп. Стадий меньше двух — последний.
 */
function deathStageOf(progress: number, stages: number): number {
  const last = stages - 1;
  const fall = stages - 1;
  if (!(Number.isFinite(progress) && progress >= 0 && progress < 1) || fall < 1) return last;
  return Math.min(fall - 1, Math.max(0, Math.floor(progress * fall)));
}

/**
 * Номер кадра циклической анимации (шаг, покой) по фазе цикла 0..1 — то же
 * правило, что walkStage в src/assets: ⌊фаза · n⌋ mod n. Фаза вне цикла (NaN,
 * отрицательная) или кадров нет — первый кадр.
 */
function cycleStageOf(phase: number, frames: number): number {
  if (!(Number.isFinite(phase) && phase >= 0) || frames < 1) return 0;
  return Math.floor(phase * frames) % frames;
}

/** Позиция в мире, клетки, с id сущности — всё, что запись спрайта читает из записи сущности или оперативника (снаряд — ProjectileSnapshot целиком: ключ вида, id и высота полёта). */
interface Position {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Подмена вида по ключу (SUMWOLF-116, фантом-пугало): событие мира указывает
 * адаптеру, что записи с ключом `key` в этом кадре не рисуются, кроме одной —
 * `entityId`, и та рисуется текстурой `texture`. Запись — аргумент
 * SnapshotWorld.sprites(): заводит и заполняет эффект (phantom-startle.ts) на
 * каждый кадр, адаптер её только читает и не хранит.
 */
export interface SpriteOverride {
  /** Canonical-ключ спрайта скрытых записей (объявляет src/assets). */
  readonly key: string;
  /** id сущности, которая рисуется кадром подмены; −1 — скрыты все записи ключа. */
  entityId: number;
  /** id текстуры в таблице спрайтов — кадр, которым рисуется показанная запись. */
  texture: number;
}

/** Запись спрайта: те же поля, что EngineSprite, но изменяемые адаптером между кадрами. */
interface SpriteRecord {
  x: number;
  y: number;
  texture: number;
  width: number;
  height: number;
  vMove: number;
  /** Возраст вспышки попадания, тиков; NO_EVENT_AGE — спрайт рисуется обычно. */
  flashAge: number;
  /** Возраст вспышки удара по Силовому полю, тиков; NO_EVENT_AGE — вспышки нет. */
  fieldFlashAge: number;
  /**
   * Возраст распада Силового поля, тиков; undefined — спрайт обычный (не
   * призрак). Задан — запись призрака распада: рисуется только кадром редения
   * (EngineSprite.fieldDecayAge). Поле в записи есть всегда (создаётся с
   * undefined), чтобы форма объекта не менялась между кадрами.
   */
  fieldDecayAge: number | undefined;
  /** Место Отряда оперативника-союзника; NO_SEAT — не оперативник. */
  seat: number;
  /** Низ спрайта над базовым полом, клетки (EngineSprite.z); 0 — как раньше (плоская карта). */
  z: number;
}

export class SnapshotWorld implements EngineWorld {
  private map: MapSnapshot | null = null;

  /**
   * Тик кадра — setTick() от сборщика (canvas-renderer.draw), сосед setMap /
   * setDoors в цепочке кадра. Время кривой высоты тел (zGlide): тот же тик
   * дважды тело не двигает, откат тика (новый Рейд) и разрыв больше секунды
   * ставят тела на пол сразу. Не задан (смоуки адаптера зовут sprites()
   * напрямую) — кривой нет, z = пол клетки сразу, кадр прежний до байта.
   */
  private spriteTick: number | undefined = undefined;
  /** Тик последнего sprites() с заданным временем: по нему считаются шаги кривой. */
  private spriteSteppedTick: number | undefined = undefined;
  /**
   * Визуальная высота тел в докате, ключ неймспейса владельца → z, клетки
   * (SUMWOLF-311; неймспейсы — в шапке класса). Пишут ТОЛЬКО тела: сущности и
   * поля (голый id), оперативники (PLAYER_GLIDE_KEY_BASE + место); снаряды не
   * пишут вовсе. Пополняется при первом зрении (сразу на полу клетки) и в
   * докате; в стационаре только читается — аллокаций на кадр нет. Записи
   * умерших сущностей остаются до варпа — число, копейки памяти, рост ограничен
   * числом сущностей за Рейд; варп (откат тика, разрыв) чистит всё. Решение
   * ревью 311 (LOW): чистка недокатившихся не заводим — карта мала, а пометка
   * «виден в этом кадре» стоила бы второй структуры на кадр.
   */
  private readonly zGlide = new Map<number, number>();

  /**
   * Список дверей текущего кадра — тот, что передан в setDoors. Индекс
   * doorSlot хранит позицию записи в нём; сама ссылка идентичностью не
   * является и ни для чего, кроме выборки по индексу, не используется.
   */
  private doorSource: readonly DoorSnapshot[] | null = null;
  /** Позиция записи двери в doorSource по ячейке карты; -1 — двери нет. */
  private doorSlot = new Int32Array(0);
  /** Ячейки, занятые дверями индекса: очищать только их, а не всю сетку карты. */
  private doorCells = new Int32Array(0);
  /** Число занятых ячеек в doorCells. */
  private doorCellCount = 0;
  /** Счётчик построений индекса — диагностика и тесты. */
  private doorIndexBuildCount = 0;
  /**
   * Индекс «клетка → номер пары плоскостей» (SUMWOLF-116), построчно; 0 —
   * клетка вне зон. Строится один раз на карту, в setMap по стабильной ссылке.
   */
  private zoneSlot = new Int32Array(0);
  /**
   * Какие ПАРЫ плоскостей есть на карте (EngineWorld.zonePairsOnMap, SUMWOLF-316):
   * 1 — пара встречается хотя бы на одной клетке. Строится вместе с zoneSlot в
   * setMap; фон (planes.ts) по нему держит построчный быстрый путь на Рейдах без
   * листовых зон (raid-1), даже когда таблица сборщика несет листы D/E/F для
   * других Рейдов.
   */
  private zonePairs = new Uint8Array(1).fill(1);
  /** Счётчик построений индекса зон — диагностика и тесты. */
  private zoneIndexBuildCount = 0;
  /** Карта с Секторами высоты (setMap → scanHeightSectors): фон пишет глубину базовых строк. */
  private heightSectors = false;
  /** Карта с Рампами (setMap, ADR-0011 §А.2): столбцы ведут непрерывную высоту и спаны рамп. */
  private rampsPresent = false;
  /** Ключ зоны карты (буква ZoneId) → номер записи в таблице сборщика (с единицы); первая по порядку запись выигрывает. */
  private readonly zoneIndex: ReadonlyMap<string, number>;

  /** Canonical-ключ → запись вида (с кадрами состояний у врагов); таблицу объявляет src/assets, передаёт точка сборки. */
  private readonly table: SpriteTable;
  /** Оперативники Отряда: класс → записи по местам (OperativeTable); объявляет src/assets, передаёт точка сборки. */
  private readonly operatives: OperativeTable;
  /** Все созданные записи спрайтов. Не сокращается: рост списка спрайтов не аллоцирует заново. */
  private readonly spritePool: SpriteRecord[] = [];
  /** Список для Raycaster.render(): та же ссылка на каждом кадре, длина = число нарисованных спрайтов. */
  private readonly spriteList: EngineSprite[] = [];

  /**
   * @param spriteTable canonical-ключ → запись вида сущности (у врага — с кадрами
   *        состояний, sprite-table.ts); таблицу объявляет src/assets
   * @param zoneStyles таблица пар «пол / потолок» по зонам заражения — та же,
   *        что у Raycaster (zoneStyles): по ней буква зоны карты получает
   *        номер записи. Не задана — зон нет: zoneAt любой клетке отвечает 0
   * @param operatives класс оперативника → записи вида по местам Отряда
   *        (OperativeTable, sprite-table.ts); таблицу объявляет src/assets.
   *        Не задана — оперативник-союзник рисуется заглушкой-ошибкой, как
   *        всякий незнакомый вид (SUMWOLF-153)
   */
  constructor(
    spriteTable: SpriteTable = NO_TABLE,
    zoneStyles: readonly ZonePlaneStyle[] = NO_ZONE_STYLES,
    operatives: OperativeTable = NO_OPERATIVES,
  ) {
    this.table = spriteTable;
    this.operatives = operatives;
    const index = new Map<string, number>();
    for (let i = 0; i < zoneStyles.length; i++) {
      const zone = zoneStyles[i]!.zone;
      // Повторившийся ключ не перезаписывает: действует первая по порядку запись.
      if (!index.has(zone)) index.set(zone, i + 1);
    }
    this.zoneIndex = index;
  }

  /**
   * Подставить карту из снапшота. Карта неизменяема весь Рейд, и адаптер
   * опознаёт её по ссылке — единственной, на которую контракт даёт право
   * опираться. Другая карта сбрасывает индекс дверей: он посчитан в ячейках
   * прежней, — и строит заново индекс зон. Карта без поля zones — ошибка
   * данных: адаптер остаётся при прежней карте.
   */
  setMap(map: MapSnapshot): void {
    if (map === this.map) return;
    this.buildZoneIndex(map);
    this.heightSectors = this.scanHeightSectors(map);
    this.rampsPresent = (map.ramps?.length ?? 0) > 0;
    this.map = map;
    this.clearDoorIndex();
  }

  /**
   * Пары плоскостей, встречающиеся на карте (EngineWorld.zonePairsOnMap):
   * заполняется вместе с индексом зон (buildZoneIndex); клетка вне зон — базовая
   * пара 0, она есть всегда. Длина — максимальный номер пары карты + 1: читатель
   * за пределами массива считает пару отсутствующей.
   */
  zonePairsOnMap(): Uint8Array {
    return this.zonePairs;
  }

  /**
   * Флаг «на карте есть Сектор высоты» (ADR-0008 п. 16): одна проходка по
   * массивам floorH / ceilH при подстановке карты — хотя бы одна клетка с
   * (floor, ceil) ≠ (0, 16); массивов нет — плоская карта. Стены компилятор
   * приводит к (0, 16), для флага они безразличны.
   */
  private scanHeightSectors(map: MapSnapshot): boolean {
    const floors = map.floorH;
    const ceils = map.ceilH;
    if (floors === undefined && ceils === undefined) return false;
    const count = map.width * map.height;
    for (let i = 0; i < count; i++) {
      if ((floors?.[i] ?? 0) !== 0 || (ceils?.[i] ?? HEIGHT_UNITS_PER_CELL) !== HEIGHT_UNITS_PER_CELL) return true;
    }
    return false;
  }

  /** Есть ли на карте Сектор высоты (EngineWorld.hasHeightSectors): флаг считается один раз в setMap. */
  hasHeightSectors(): boolean {
    return this.heightSectors;
  }

  /**
   * Подставить двери из снапшота и построить индекс по ячейкам. Отсутствует
   * или пусто — дверей нет. Записи передаются движку как есть: открытость на
   * кадр луч читает прямо из них.
   */
  setDoors(doors: readonly DoorSnapshot[] | undefined): void {
    const map = this.map;
    const width = map?.width ?? 0;
    const height = map?.height ?? 0;
    const count = doors?.length ?? 0;
    this.clearDoorIndex();
    // Другой размер карты — новая сетка слотов (обнулена, поэтому заполняется -1);
    // тот же размер — уже очищена по занятым ячейкам.
    if (this.doorSlot.length !== width * height) {
      this.doorSlot = new Int32Array(width * height).fill(-1);
    }

    const slots = this.doorSlot;
    // Буфер ячеек растёт только вместе со списком дверей и не сокращается.
    const cells = count > this.doorCells.length ? (this.doorCells = new Int32Array(count)) : this.doorCells;
    let used = 0;
    for (let i = 0; i < count; i++) {
      const door = doors![i]!;
      const x = door.x;
      const y = door.y;
      // Ячейка двери — целая и внутри карты (контракт: в cells эта ячейка — 0).
      // Иначе это ошибка данных снапшота: дверь не индексируется — так же
      // недосягаема, как дверь вне карты у GridMap.
      if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height)) {
        continue;
      }
      const cell = y * width + x;
      slots[cell] = i;
      cells[used++] = cell;
    }
    this.doorCellCount = used;
    this.doorSource = doors ?? null;
    this.doorIndexBuildCount++;
  }

  cellAt(x: number, y: number): number {
    const map = this.map;
    if (!map || x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
    return map.cells[y * map.width + x] ?? 0;
  }

  /**
   * Тик снапшота текущего кадра — время кривой высоты тел (SUMWOLF-311,
   * height-curve.ts). Зовёт сборщик на каждом draw() до sprites() (сосед
   * setMap / setDoors). Не задан — сглаживания нет: z тела = пол его клетки
   * сразу, кадр прежний (смоуки адаптера, эталонные сцены движка).
   */
  setTick(tick: number): void {
    this.spriteTick = tick;
  }

  /** Дверь в ячейке — запись снапшота как есть; дверь узнаётся по ячейке, не по ссылке. */
  doorAt(x: number, y: number): Door | null {
    const map = this.map;
    const source = this.doorSource;
    if (!map || !source || x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
    const slot = this.doorSlot[y * map.width + x] ?? -1;
    return slot >= 0 ? (source[slot] ?? null) : null;
  }

  /** Номер пары плоскостей клетки: 0 — вне зон; вне карты — 0 (ADR-0004 п. 22). */
  zoneAt(x: number, y: number): number {
    const map = this.map;
    if (!map || x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
    return this.zoneSlot[y * map.width + x] ?? 0;
  }

  /**
   * Высота ПОЛА клетки в Единицах высоты (ADR-0008 п. 2, п. 13–14): читается
   * прямо из MapSnapshot.floorH — построчный Uint8-массив стабильной ссылки
   * карты, без индекса и без аллокаций (спрашивают столбец на входе в каждую
   * клетку и спрайты). Поле — переходно необязательное: отсутствие читается
   * как «плоско» (0), вне карты — тоже 0, как cellAt вне карты отвечает 0.
   */
  floorAt(x: number, y: number): number {
    const map = this.map;
    const floors = map?.floorH;
    if (!floors || !map || x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
    return floors[y * map.width + x] ?? 0;
  }

  /** Высота ПОТОЛОКА клетки, Единицы высоты — пара к floorAt: MapSnapshot.ceilH, отсутствие — 16 (плоско). */
  ceilAt(x: number, y: number): number {
    const map = this.map;
    const ceils = map?.ceilH;
    if (!ceils || !map || x < 0 || y < 0 || x >= map.width || y >= map.height) return HEIGHT_UNITS_PER_CELL;
    return ceils[y * map.width + x] ?? HEIGHT_UNITS_PER_CELL;
  }

  /**
   * Есть ли на карте Рампы (EngineWorld.hasRamps, ADR-0011 §А.2): слой rampId
   * + записи ramps выданы вместе (контракт MapSnapshot), поэтому флаг — по
   * списку ramps. Флаг считается один раз на карту (setMap) — читатели горячего
   * пути столбцов спрашивают его раз в кадр, не на каждой клетке.
   */
  hasRamps(): boolean {
    return this.rampsPresent;
  }

  /** Ось рампы клетки (EngineWorld.rampAxisAt, ADR-0011 §В.4): 0 — плоская, 1 — ось x, 2 — ось y. */
  rampAxisAt(x: number, y: number): number {
    const map = this.map;
    const ids = map?.rampId;
    if (!ids || !map || x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
    const id = ids[y * map.width + x] ?? 0;
    if (id === 0) return 0;
    return map.ramps?.[id - 1]?.axis === 'y' ? 2 : 1;
  }

  /**
   * Непрерывная высота пола в точке — ЗАПИСЬЮ (EngineWorld.floorHeightAtPoint,
   * SUMWOLF-383; ADR-0011 §В.2, §В.5): точка — поля x/y записи, ответ — её поле
   * height, Единицы высоты; через границу вызова не проходит ни одно число
   * вне Smi. ЕДИНСТВЕННЫЙ способ задать вопрос: прежний double-вопрос
   * floorHeightAt(x, y) снят с контракта (SUMWOLF-383) и удалён — второго
   * способа нет, рендеру физически нечего звать кроме записи. Плоской клетке
   * движок и вовсе не задаёт этот вопрос — отвечает floorAt целыми
   * (floor-height.ts).
   *
   * Значение: рамповая клетка — линейная формула from + (to − from)·t/len, t —
   * осевая координата точки внутри рампы, зажатая в [0, len] (гвард
   * float-края); плоская клетка — floorAt, то же число бит в бит. ФОРМУЛА —
   * ЛИСТОВОЙ ДУБЛЬ sim (floorHeightAt в src/sim/world.ts, ADR-0011 §А.1):
   * движок импортирует из sim только типы; экранная опора тела обязана
   * совпадать с симом до бита (расхождение «тело висит» исключено одним
   * источником — равенство записи с симом проверяют смоуки H18/SEG0).
   *
   * САМА ФОРМУЛА — в heightAtPoint, с точкой и ответом в ПОЛЯХ (SUMWOLF-28,
   * SUMWOLF-384). Вход в неё — этот вопрос записью: столбцы, фон и глаз
   * Ведущего. Телам спрайтов (floorZ) точка и ответ нужны без единого числа
   * через границу вызова — они идут полями.
   */
  floorHeightAtPoint(point: FloorPoint): void {
    this.heightX = point.x;
    this.heightY = point.y;
    this.heightAtPoint();
    point.height = this.heightValue;
  }

  /**
   * Точка вопроса непрерывной высоты пола и ответ (поля double): точку пишут
   * floorHeightAtPoint (столбцы, фон, глаз Ведущего — контракт) и floorZ
   * (тела спрайтов), ответ — heightAtPoint. Поля с рождения double (NaN) —
   * карта записи не меняется.
   */
  private heightX = Number.NaN;
  private heightY = Number.NaN;
  private heightValue = Number.NaN;

  /**
   * Непрерывная высота пола в точке heightX/heightY → heightValue: формула —
   * листовой дубль sim (floorHeightAt в src/sim/world.ts, ADR-0011 §А.1).
   */
  private heightAtPoint(): void {
    const x = this.heightX;
    const y = this.heightY;
    const map = this.map;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const flat = this.floorAt(cx, cy);
    const ids = map?.rampId;
    if (!ids || !map || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) {
      this.heightValue = flat;
      return;
    }
    const id = ids[cy * map.width + cx] ?? 0;
    if (id === 0) {
      this.heightValue = flat;
      return;
    }
    const ramp = map.ramps?.[id - 1];
    if (ramp === undefined) {
      this.heightValue = flat;
      return;
    }
    const axial = ramp.axis === 'x' ? x : y;
    const base = ramp.axis === 'x' ? ramp.x : ramp.y;
    const len = ramp.axis === 'x' ? ramp.w : ramp.h;
    const t = axial - base;
    const span = t < 0 ? 0 : t > len ? len : t;
    this.heightValue = ramp.from + ((ramp.to - ramp.from) * span) / len;
  }

  /** Число построений индекса дверей за жизнь адаптера — диагностика и тесты. */
  get doorIndexBuilds(): number {
    return this.doorIndexBuildCount;
  }

  /** Число построений индекса зон за жизнь адаптера — диагностика и тесты. */
  get zoneIndexBuilds(): number {
    return this.zoneIndexBuildCount;
  }

  /**
   * Сущности и снаряды снапшота → спрайты для Raycaster.render(): ОДИН список,
   * сначала сущности, затем снаряды (Snapshot.projectiles, ADR-0004 п. 18) —
   * сортировка по глубине и обрезка о стены у них общие. Отсутствует или пусто —
   * рисовать нечего. Возвращается тот же массив, что и в прошлом кадре: читать
   * его можно только до следующего вызова.
   *
   *  - Пустой ключ ('' — «не задано», контракт снапшота) — рисовать нечего:
   *    запись в список не попадает.
   *  - Непустого ключа нет в таблице — запись всё равно попадает в кадр, с
   *    незаданным id текстуры и размером в клетку: движок нарисует её
   *    заглушкой-ошибкой (sprite-table.ts). Для снаряда правило то же: ключ
   *    с префиксом `projectile:`, которого нет в src/assets, виден как сбой,
   *    а не пропадает тихо.
   *
   * `hits` — возраст вспышки попадания по врагам окна журнала (события enemyHit;
   * combat-events.ts): врагу он уходит в flashAge записи, и тот рисуется
   * вспышкой попадания (hit-flash.ts). Вспышка включается не чаще 2,5 Гц на
   * врага (§2.8): попадание раньше предела вспышку не начинает. Смертельный
   * удар — исключение и вспыхивает всегда: убитому (dead) адаптер спрашивает
   * возраст у свежего попадания. sim выдаёт смерть в том же тике, что и
   * попадание (dead + anim 'death', падение от animPhase 0), и без вспышки
   * одновыстрельное оружие не давало бы отклика вовсе. Труп без свежего
   * попадания не вспыхивает. Снаряды попаданий не имеют.
   * Не задан — вспышек нет (смоуки собирают снапшоты вручную). Возраст
   * переписывается каждой записью на каждом кадре: прошлого кадра не протекает.
   *
   * КАДР СОСТОЯНИЯ ВРАГА (SUMWOLF-139) — по полям записи снапшота, из кадров
   * записи вида (sprite-table.ts, SpriteFrames): убитый падает и остаётся
   * трупом, живой показывает стадии повреждений. Подробности — у frameOf.
   * Вспышка попадания и кадр состояния независимы: вспышка — способ рисовать
   * спрайт с выбранным кадром (кадры вспышки собраны на каждую текстуру
   * таблицы, hit-flash.ts), поэтому смертельный удар вспыхивает уже кадром
   * смерти.
   *
   * ПОДМЕНА ВИДА ПО КЛЮЧУ (SUMWOLF-116, фантом-пугало) — `override`, четвёртый
   * аргумент: событие мира решает, что записи с одним ключом в этом кадре не
   * рисуются, кроме одной — та рисуется названным кадром (SpriteOverride).
   * Что за событие и какой кадр — решает эффект (phantom-startle.ts), адаптер
   * только исполняет: ключ сравнивается с spriteKey записи, показанная —
   * по id сущности. Не задан — каждая сущность рисуется своим кадром.
   *
   * ОТРЯД (SUMWOLF-153, ADR-0007 п. 4) — `players` и `leadPlayerId`, пятый и
   * шестой аргументы: весь Отряд, кроме Ведущего (чьи глаза кадр), встаёт в тот
   * же список после сущностей и снарядов — общие сортировка по глубине и
   * обрезка о стены. Ведущий узнаётся по id записи (players[i].id === i —
   * контракт снапшота), а не по позиции в списке. Вида по ключу из снапшота у
   * оперативника нет: запись — по классу и месту из OperativeTable, кадр — по
   * состоянию (operativeFrameOf). Класса нет в таблице (чужой classId, ''
   * у фикстур) или место вне неё — заглушка-ошибка: союзник не пропадает
   * тихо. Запись получает место (seat) — по нему сборщик ставит бейдж
   * (seat-badges.ts). Вспышка попадания и подмена вида на оперативников не
   * действуют. Не задан `players` — спрайтов союзников нет (сингл-фикстуры,
   * прежние смоуки); не задан `leadPlayerId` — Ведущий на месте 0.
   *
   * СИЛОВОЕ ПОЛЕ (SUMWOLF-81) — `fields`, седьмой аргумент: возрасты событий
   * fieldHit и fieldDecay (FieldEventAges, combat-events.ts). Удар по полю
   * уходит в fieldFlashAge его записи — спрайт вспыхивает (field-flash.ts).
   * Распад — ПРИЗРАКИ после Отряда: событие fieldDecay называет id и позицию
   * поля, которого в сущностях уже нет; призрак ставится тем же видом (ключ
   * `field`), с возрастом распада, и рисуется только кадром редения — после
   * жизни распада SpriteRenderer его не рисует. Не задан — ни вспышек, ни
   * призраков (смоуки, снапшоты без событий); для прочих сущностей возраст
   * удара NO_EVENT_AGE — вспышки нет.
   *
   * КАНАЛ FX (SUMWOLF-308) — `fx`, восьмой аргумент: сегменты короткоживущих
   * эффектов кадра (Snapshot.fx; первый житель — Огненная струя Проповедника,
   * `fx:preacher-jet`). Встают последними в тот же список — общие сортировка
   * по глубине и обрезка о стены; вид по ключу, без кадров состояний и вспышек,
   * низ — по z записи (конвенция ProjectileSnapshot.z; placeFx). Не задан —
   * сегментов нет (смоуки собирают снапшоты вручную); пустой канал (вне окна
   * жизни луча) — список не растёт, кадр прежний.
   *
   * Почему Отряд — в том же вызове, а не отдельным методом «добавить союзников»
   * вслед: длина списка меняется один раз за кадр. Отдельный вызов каждый кадр
   * укорачивал список (сущности) и отращивал обратно (союзники) — V8 подрезал
   * backing store и выделял его заново, ~30 Б на союзника за кадр (замер
   * tmp/render-153: 25 GC на 200 000 вызовов с Отрядом из пяти против 0).
   *
   * Две находки SUMWOLF-28 из этой же серии замеров (смоуки A1/A11):
   *  - фикстура «оперативника» без id (players[i].id === i — контракт) не
   *    узнаётся как Ведущий и встаёт в список союзником; лишняя карта записи в
   *    месте чтения item.x функции place стоила 953 GC на 400 000 вызовов
   *    sprites() — по две HeapNumber на каждого врага (вероятно, мегаморфный
   *    доступ отдаёт дробную координату запакованной). Поэтому фикстуры
   *    задают id явно;
   *  - общая для врагов и союзников place() аллоцировала при двух callers
   *    (1002 GC на 400 000 вызовов с Отрядом из пяти), при том что каждый путь
   *    по отдельности чист, — союзник записывается своим кодом (placeOperative);
   *  - высота тела шла аргументами place → glideZ → floorZ и возвратом обратно
   *    (SUMWOLF-384): на 87 сущностях кадр терял 16–17 сборок на 6000 кадров —
   *    весь свой остаток; теперь точка тела и ответ — поля (bodyX / bodyY /
   *    bodyZ), через границу идёт только id. Пин — смоук движка, GCA.
   */
  sprites(
    entities?: readonly EntitySnapshot[],
    projectiles?: readonly ProjectileSnapshot[],
    hits?: EnemyHitAges,
    override?: SpriteOverride,
    players?: readonly PlayerSnapshot[],
    leadPlayerId?: number,
    fields?: FieldEventAges,
    fx?: readonly FxSnapshot[],
  ): readonly EngineSprite[] {
    const source = entities ?? NO_ENTITIES;
    const shots = projectiles ?? NO_PROJECTILES;
    const squad = players ?? NO_PLAYERS;
    const effects = fx ?? NO_FX;
    // Не задан — место 0 (сингл-фикстуры без поля: Ведущий — единственный).
    const lead = leadPlayerId ?? 0;
    let count = 0;
    for (let i = 0; i < source.length; i++) count = this.placeEntity(source[i]!, count, hits, override, fields);
    for (let i = 0; i < shots.length; i++) count = this.placeShot(shots[i]!, count);
    for (let i = 0; i < squad.length; i++) count = this.placeOperative(squad[i]!, lead, count);
    // Призраки распада Силовых полей — после Отряда (SUMWOLF-81, см. шапку sprites).
    if (fields !== undefined) {
      const decays = fields.fieldDecays;
      for (let i = 0; i < decays.length; i++) count = this.placeDecay(decays.at(i), count, fields);
    }
    // Сегменты короткоживущих эффектов кадра (Snapshot.fx, SUMWOLF-308) — последними:
    // в рендере порядок списка не виден (SpriteRenderer сортирует по глубине),
    // а канал самый короткоживущий (струя гаснет через 8 тиков).
    for (let i = 0; i < effects.length; i++) count = this.placeFx(effects[i]!, count);
    const list = this.spriteList;
    // Длину меняем только при реальном изменении числа спрайтов: запись length
    // заставляет V8 выбросить backing store, и следующая запись в массив его
    // выделит заново.
    if (list.length !== count) list.length = count;
    // Шаг кривой высот тел — по тикам между вызовами sprites() (SUMWOLF-311):
    // следующий вызов считает шаги от этого тика. Тот же тик — шага нет.
    this.spriteSteppedTick = this.spriteTick;
    return list;
  }

  /**
   * Записать сущность: кадр состояния, спрайт и вспышка попадания по её id —
   * смертельному удару предел не помеха. Пустой ключ список не сдвигает.
   * Запись под ключом подмены (`override`) скрыта, кроме показанной: та
   * рисуется кадром подмены — базовым видом своего ключа (геометрия и
   * постановка на пол те же), вспышки попадания не имеет.
   * Возраст вспышки удара по Силовому полю (fieldHit) — по id сущности, когда
   * заданы `fields` (SUMWOLF-81): id уникальны по видам, поэтому проверка
   * kind не нужна — у прочих сущностей события fieldHit не бывает.
   */
  private placeEntity(
    item: EntitySnapshot,
    slot: number,
    hits: EnemyHitAges | undefined,
    override: SpriteOverride | undefined,
    fields: FieldEventAges | undefined,
  ): number {
    if (override !== undefined && item.spriteKey === override.key) {
      if (item.id !== override.entityId) return slot; // декор скрыт
      const asset = this.assetOf(override.key);
      return asset === null ? slot : this.place(item, slot, NO_EVENT_AGE, asset, override.texture, NO_EVENT_AGE);
    }
    const asset = this.frameOf(item);
    if (asset === null) return slot;
    const flashAge = hits !== undefined ? hits.ageOf(item.id, item.dead) : NO_EVENT_AGE;
    const fieldFlashAge = fields !== undefined ? fields.fieldHitAgeOf(item.id) : NO_EVENT_AGE;
    return this.place(item, slot, flashAge, asset, asset.texture, fieldFlashAge);
  }

  /**
   * Тело кадра и его низ: позиция (x, y — double) и ответы цепочки высоты —
   * ПОЛЯ, не аргументы и не возвраты (SUMWOLF-28, SUMWOLF-384). Тело пишут
   * place / placeDecay / placeFx / placeOperative перед вопросом, читают
   * floorZ и glideZ. До правки цепочка принимала x/y аргументами и отвечала
   * double: на каждом теле каждого кадра вызов floorZ двумя double-аргументами
   * из встроенной glideZ оставался неинлайненым (глубина place → glideZ →
   * floorZ), и V8 боксил оба в HeapNumber — 16–17 сборок на 6000 кадров на
   * 87 сущностях, весь остаток кадра (замер tmp/engine-336: placeEntity — 16
   * GC, весь кадр — 17; place → floorZ напрямую или без строки z — 0).
   */
  private bodyX = Number.NaN;
  private bodyY = Number.NaN;
  /** Низ спрайта тела, клетки — ответ floorZ / glideZ вызывающему. */
  private bodyZ = Number.NaN;

  /**
   * Низ спрайта тела — пол ПОД ТОЧКОЙ bodyX/bodyY, клетки (ADR-0008 п. 6,
   * п. 16; ADR-0011 §В.2): на Рампе — непрерывная высота (та же формула, что у
   * сима и столбцов, — heightAtPoint полями), без рамп — прежний floorAt
   * клетки, бит в бит прежнее число. Ответ — bodyZ.
   * Ветвление по флагу карты обязательно: плоская карта не задаёт точку
   * непрерывной высоты и не платит её double — floorAt (Smi до деления) —
   * смоук A1 (wiring): 400 000 вызовов sprites() без GC.
   */
  private floorZ(): void {
    const x = this.bodyX;
    const y = this.bodyY;
    let floorUnits: number;
    if (this.rampsPresent) {
      this.heightX = x;
      this.heightY = y;
      this.heightAtPoint();
      floorUnits = this.heightValue;
    } else {
      floorUnits = this.floorAt(Math.floor(x) | 0, Math.floor(y) | 0);
    }
    this.bodyZ = floorUnits / HEIGHT_UNITS_PER_CELL;
  }

  /**
   * ВИЗУАЛЬНАЯ высота тела — низ спрайта, клетки (SUMWOLF-311): пол клетки
   * тела, докатывающий к ней по ратифицированной кривой глаза (height-curve.ts,
   * SUMWOLF-299), когда кромка под телом сменилась. Цель — floorZ снапшота
   * (сим стоит на полу мгновенно, ADR-0008 п. 6 — правильно для логики);
   * плавность — презентационная, здесь. Правила времени — как у глаза:
   *  - тик не задан (setTick не звали — смоуки, эталонные сцены): без кривой,
   *    z = цель сразу, кадр прежний до байта;
   *  - первое зрение id: тело встаёт на свой пол сразу (спавн не падает с
   *    неба), высота запоминается — старт следующего перехода;
   *  - тот же тик (экран 120 Гц): запись не двигается;
   *  - откат тика (новый Рейд) или разрыв больше секунды (сворачивание
   *    страницы): варп — всё чистится, тела на полах своих клеток сразу.
   * Смена Ведущего варпа НЕ требует: тела не телепортируются от смены глаза
   * (в отличие от камеры, SUMWOLF-299). Зовут ТОЛЬКО тела (сущности/поля и
   * оперативники со сдвигом ключа); снаряд не пишет запись — его числовой id
   * живёт в своём неймспейсе sim и совпадает с тёзкой-врагом (HIGH ревью 311).
   *
   * Без аллокаций в стационаре: Map.get на тело в кадре; запись — только в
   * докате (редкие переходы кромки, как перестройка индекса дверей на кадр).
   * Записи не удаляются по достижении цели — стационарный кадр не пишет в
   * карту вовсе; чистка — варпом.
   *
   * ЧИСЛА — ПОЛЯМИ (SUMWOLF-28, SUMWOLF-384): точка тела — bodyX/bodyY, ответ —
   * bodyZ; через границу идёт только id (Smi). Значение bodyZ после вызова —
   * ровно то, что прежде возвращалось: цель (без времени, первое зрение, варп),
   * хранимое (тот же тик), шаг кривой.
   */
  private glideZ(id: number): void {
    this.floorZ(); // bodyZ = цель — пол под телом
    const target = this.bodyZ;
    const tick = this.spriteTick;
    if (tick === undefined) return;
    const stored = this.zGlide.get(id);
    if (stored === undefined) {
      this.zGlide.set(id, target);
      return;
    }
    const steps = tick - (this.spriteSteppedTick ?? tick);
    if (steps < 0 || steps > HEIGHT_WARP_TICKS) {
      this.zGlide.clear();
      return;
    }
    if (steps === 0) {
      this.bodyZ = stored;
      return;
    }
    const z = approachHeight(stored, target, steps);
    if (z !== stored) this.zGlide.set(id, z);
    this.bodyZ = z;
  }

  /**
   * Записать снаряд: вида по ключу, без кадров состояний и без вспышек.
   * Высота полёта — ProjectileSnapshot.z (ADR-0008 п. 9: ТОЧКА, отсутствие =
   * высота глаз 0,5 клетки): на плоской карте запись получает z = 0 и спрайт
   * стоит по ассету (vMove), как до высот; иначе низ спрайта переводится из
   * точки: z = точка − 0,5 — сдвиг низа на столько же, насколько точка выше
   * высоты глаз (непрерывно на 0,5; ассетный сдвиг vMove сохраняется).
   * Кривая высоты тел (glideZ, SUMWOLF-311) на снаряд НЕ действует вовсе
   * (glide = false): его z — не производная клетки, а непрерывная высота
   * полёта от sim (п. 9), скачков кромки у неё нет — докат только отстал бы
   * от истинной дуги. И запись под id снаряда не создаётся: числовые id
   * снарядов (nextProjectileId, state.ts) живут в своём неймспейсе и совпадают
   * с тёзками-сущностями — общая запись сбивала докат врага (HIGH ревью 311,
   * репро tmp/review-311).
   */
  private placeShot(item: ProjectileSnapshot, slot: number): number {
    const asset = this.assetOf(item.spriteKey);
    if (asset === null) return slot;
    const next = this.place(item, slot, NO_EVENT_AGE, asset, asset.texture, NO_EVENT_AGE, false);
    const point = item.z ?? PROJECTILE_EYE_Z;
    // Не плоская высота — запись поправляется после place (редко: снаряд с z).
    // Непрерывно на 0,5: сдвиг ассета относительный (центр спрайта уходит на
    // столько же, насколько точка выше высоты глаз), иначе «Шар» прыгал бы на
    // vMove клеток (≈ 49 px) при переходе от горизонтального полёта к наклонному.
    // Знание высоты полёта — у sim, адаптер его не подменяет.
    if (point !== PROJECTILE_EYE_Z) (this.spriteList[slot] as SpriteRecord).z = point - PROJECTILE_EYE_Z;
    return next;
  }

  /**
   * Записать призрак распада Силового поля (SUMWOLF-81) — свой код записи, не
   * общая place() (причина — у place(), SUMWOLF-28): вид — ключ `field`, тот же,
   * каким поле стояло (геометрия и постановка на пол те же); в запись уходит
   * возраст распада события fieldDecay, и рисуется она только кадром редения
   * (EngineSprite.fieldDecayAge, sprites.ts). Возраст вспышки удара — по id
   * поля: удар, исчерпавший поле, приходит в тик распада, и призрак вспыхивает
   * прежде, чем редеть (sprites.ts: вспышка сильнее распада). Ключа `field` нет
   * в таблице — заглушка-ошибка: у неё собранных кадров нет, призрак не рисуется.
   */
  private placeDecay(ghost: FieldDecayGhost, slot: number, fields: FieldEventAges): number {
    const asset = this.assetOf(FIELD_SPRITE_KEY);
    if (asset === null) return slot;
    const record = this.recordAt(slot);
    record.x = ghost.x;
    record.y = ghost.y;
    record.texture = asset.texture;
    record.width = asset.width;
    record.height = asset.height;
    record.vMove = asset.vMove;
    record.flashAge = NO_EVENT_AGE;
    record.fieldFlashAge = fields.fieldHitAgeOf(ghost.entityId);
    record.fieldDecayAge = ghost.age;
    record.seat = NO_SEAT;
    // Тот же низ спрайта, что у тел (glideZ, SUMWOLF-311): поле стояло на этой
    // клетке — её пол и есть цель; докат от z поля, если клетка под призраком
    // сменилась, — как у всякого тела. Точка тела — полями (SUMWOLF-384).
    this.bodyX = ghost.x;
    this.bodyY = ghost.y;
    this.glideZ(ghost.entityId);
    record.z = this.bodyZ;
    this.spriteList[slot] = record;
    return slot + 1;
  }

  /**
   * Записать сегмент короткоживущего эффекта кадра (SUMWOLF-308; канал
   * Snapshot.fx, контракт — FxSnapshot): вид по ключу (`fx:preacher-jet`),
   * без кадров состояний и без вспышек — как у снаряда. Незнакомый ключ —
   * заглушка-ошибка (виден как сбой, а не пропадает тихо), пустой — рисовать
   * нечего (assetOf).
   *
   * Низ спрайта — по z записи, конвенция ProjectileSnapshot.z (ADR-0008 п. 8–9):
   * z — высота ЛИНИИ ЛУЧА над базовым полом. На плоской карте (z = 0,5 — высота
   * глаз) сегмент стоит на полу своей клетки (floorZ = 0) — кадр прежний;
   * z != 0,5 — низ = z − 0,5 (сдвиг низа на столько же, насколько линия луча
   * выше высоты глаз; непрерывен на 0,5, ассетный сдвиг vMove сохраняется).
   * Кривой высоты тел (glideZ, SUMWOLF-311) нет: у записи нет id — идентичность
   * сегмента от кадра к кадру контракту не нужна (луч узнаётся по позиции и
   * окну жизни), и в zGlide писать нечего.
   *
   * Свой код записи, не общая place() — та же находка SUMWOLF-28, что у
   * оперативника и призрака: третий caller с чужой картой объекта (FxSnapshot
   * без id) аллоцировал бы в оптимизированном коде, как Отряд в замере
   * tmp/render-153.
   */
  private placeFx(item: FxSnapshot, slot: number): number {
    const asset = this.assetOf(item.spriteKey);
    if (asset === null) return slot;
    const record = this.recordAt(slot);
    record.x = item.x;
    record.y = item.y;
    record.texture = asset.texture;
    record.width = asset.width;
    record.height = asset.height;
    record.vMove = asset.vMove;
    record.flashAge = NO_EVENT_AGE;
    record.fieldFlashAge = NO_EVENT_AGE;
    record.fieldDecayAge = undefined;
    record.seat = NO_SEAT;
    const line = item.z;
    // Точка тела — полями, ответ — bodyZ (SUMWOLF-384): пол клетки сегмента.
    this.bodyX = item.x;
    this.bodyY = item.y;
    this.floorZ();
    record.z = line === PROJECTILE_EYE_Z ? this.bodyZ : line - PROJECTILE_EYE_Z;
    this.spriteList[slot] = record;
    return slot + 1;
  }

  /**
   * Записать оперативника Отряда — кроме Ведущего (его глаза, спрайта нет):
   * вид по классу и месту, кадр — по состоянию (operativeFrameOf). Запись
   * получает место: по нему сборщик ставит бейдж (seat-badges.ts).
   */
  private placeOperative(item: PlayerSnapshot, leadPlayerId: number, slot: number): number {
    if (item.id === leadPlayerId) return slot;
    const asset = this.operativeFrameOf(item);
    // Свой код записи, не общая place(): причина — у place() (SUMWOLF-28).
    const record = this.recordAt(slot);
    record.x = item.x;
    record.y = item.y;
    record.texture = asset.texture;
    record.width = asset.width;
    record.height = asset.height;
    record.vMove = asset.vMove;
    record.flashAge = NO_EVENT_AGE;
    record.fieldFlashAge = NO_EVENT_AGE;
    record.fieldDecayAge = undefined;
    record.seat = item.id;
    // Тот же низ спрайта, что у врагов (glideZ, SUMWOLF-311): оперативник
    // спускается по маршам так же плавно, как выглядит спуск камеры. Ключ —
    // со сдвигом PLAYER_GLIDE_KEY_BASE: место players[i].id === i совпадало
    // с голым id врага и делило с ним запись доката (HIGH ревью 311).
    // Точка тела — полями, ответ — bodyZ (SUMWOLF-384).
    this.bodyX = item.x;
    this.bodyY = item.y;
    this.glideZ(PLAYER_GLIDE_KEY_BASE + item.id);
    record.z = this.bodyZ;
    this.spriteList[slot] = record;
    return slot + 1;
  }

  /**
   * Кадр оперативника по его состоянию (SUMWOLF-153; правила — контракт
   * src/assets/operatives.ts, эталон для смоуков — operativeFrameKey в
   * sprites.ts). Класса нет в таблице или место вне неё — заглушка-ошибка.
   *
   *  - Погибшему (dead сильнее anim) — стадии смерти по animPhase, прогрессу
   *    падения 0..1: то же правило, что у убитого врага (frameOf), труп —
   *    последний кадр навсегда;
   *  - 'walk' — цикл шага по фазе: кадр ⌊animPhase · n⌋ mod n; фаза вне
   *    цикла (NaN, отрицательная) — первый кадр;
   *  - 'attack' — кадр атаки (один);
   *  - 'idle' — цикл покоя по фазе (то же правило): базовый кадр и дыхание;
   *  - остальное ('pain' оперативнику не выдаётся, 'death' без dead — ошибка
   *    данных) — базовый кадр записи.
   *
   * Без строк и аллокаций: только чтение готовых массивов записи.
   */
  private operativeFrameOf(item: PlayerSnapshot): SpriteAsset {
    const seats = this.operatives.get(item.classId);
    const asset = seats === undefined ? undefined : seats[item.id];
    if (asset === undefined) return MISSING_ASSET;
    if (item.dead) {
      const death = asset.frames.death;
      return death[deathStageOf(item.animPhase, death.length)] ?? MISSING_ASSET;
    }
    const anim = item.anim;
    if (anim === 'walk') return asset.walk[cycleStageOf(item.animPhase, asset.walk.length)] ?? asset;
    if (anim === 'attack') return asset.attack;
    if (anim === 'idle') return asset.idle[cycleStageOf(item.animPhase, asset.idle.length)] ?? asset;
    return asset;
  }

  /**
   * Запись вида по ключу: у незнакомого ключа — заглушка-ошибка; null — ключ
   * пуст, «не задано» (контракт снапшота): рисовать нечего. Пустой ключ в
   * таблице считался бы объявленным видом и рисовался бы. Снаряду этой записи
   * довольно (кадров состояний у него нет), сущность выбирает из неё кадр —
   * frameOf.
   */
  private assetOf(key: string): SpriteFrameAsset | null {
    const known = this.table.get(key);
    if (known !== undefined) return known;
    return key === '' ? null : MISSING_ASSET;
  }

  /**
   * Кадр сущности по её состоянию (SUMWOLF-139; правила — у SpriteFrames в
   * sprite-table.ts, эталон для смоуков — enemyFrameKey в src/assets). null —
   * рисовать нечего (пустой ключ).
   *
   *  - Убитому (dead — сильнее anim и пары hp/maxHp: смерть не перебивается
   *    ничем) — только кадры смерти: стадия по animPhase, прогрессу падения
   *    0..1 от тика гибели. Прогресс p < 1 — кадр падения [i], пока
   *    p < (i + 1) / (n − 1); прогресс 1 и фаза вне [0, 1) (NaN, отрицательная,
   *    не задана) — последний кадр, труп: убитый не может остаться стоять.
   *    Кадров смерти в записи нет — заглушка-ошибка, но не кадр живого.
   *  - Живому — стадия повреждений по паре hp/maxHp: стадия i, когда
   *    hp · (n + 1) < maxHp · (n + 1 − i), рисуется кадр [i − 1]. Пары нет
   *    (не враг, снапшот без поля) и потеря меньше первой стадии — базовый кадр.
   *  - Поля frames у записи вида нет (предмет, Силовое поле, вид без кадров) —
   *    базовый кадр.
   *
   * Без строк и аллокаций: имена кадров (`raider:corpse`) в кадре не собираются
   * — только чтение готовых массивов записи.
   */
  private frameOf(item: EntitySnapshot): SpriteAsset | null {
    const asset = this.assetOf(item.spriteKey);
    const frames = asset?.frames;
    // null (пустой ключ), заглушка-ошибка (у неё кадров нет) и вид без frames.
    if (asset === null || frames === undefined) return asset;
    if (item.dead) {
      const death = frames.death;
      // n − 1: номер трупа и число ступеней падения. Массив пуст (ошибка
      // таблицы) — номера нет, ниже это даёт заглушку-ошибку.
      const last = death.length - 1;
      const progress = item.animPhase;
      const stage =
        last >= 1 && Number.isFinite(progress) && progress >= 0 && progress < 1
          ? Math.min(last - 1, Math.floor(progress * last))
          : last;
      return death[stage] ?? MISSING_ASSET;
    }
    const hp = item.hp;
    const maxHp = item.maxHp;
    // Пара hp/maxHp — только вместе и с положительным максимумом.
    if (hp === undefined || maxHp === undefined || !(maxHp > 0)) return asset;
    const damage = frames.damage;
    const n = damage.length;
    let stage = 0;
    for (let i = 1; i <= n; i++) {
      if (hp * (n + 1) < maxHp * (n + 1 - i)) stage = i;
    }
    return stage === 0 ? asset : (damage[stage - 1] ?? MISSING_ASSET);
  }

  /**
   * Записать спрайт сущности или снаряда в позицию `slot` списка с возрастом
   * попадания `flashAge` и видом `asset`; `texture` — id текстуры вместо
   * базового кадра вида (кадр подмены); `fieldFlashAge` — возраст вспышки
   * удара по Силовому полю (событие fieldHit, SUMWOLF-81; NO_EVENT_AGE —
   * вспышки нет). Низ спрайта — пол клетки тела (z, ADR-0008 п. 16),
   * считается здесь. Обычный спрайт, не призрак распада: fieldDecayAge не задан.
   * Не оперативник: место записи — NO_SEAT. Возвращает позицию следующего.
   *
   * Оперативник Отряда записывается СВОИМ кодом (placeOperative), а не через
   * эту функцию — находка SUMWOLF-28 (замер tmp/render-153, смоук A11): при
   * двух callers с разными картами записи (EntitySnapshot и PlayerSnapshot)
   * и разными картами вида (таблица и записи оперативников) общая place()
   * в оптимизированном коде аллоцировала — 1002 GC на 400 000 вызовов sprites()
   * с Отрядом из пяти против 0, при том что каждый путь по отдельности чист.
   *
   * @param glide вести ли запись доката (glideZ, SUMWOLF-311): true — тела
   *        (сущности, Силовое поле); false — снаряд: под его id запись НЕ
   *        создаётся (числовой id снаряда — чужой неймспейс sim, тёзка врага
   *        сбивался с кривой), z — пол клетки напрямую
   */
  private place(
    item: Position,
    slot: number,
    flashAge: number,
    asset: SpriteAsset,
    texture: number = asset.texture,
    fieldFlashAge: number = NO_EVENT_AGE,
    glide = true,
  ): number {
    const record = this.recordAt(slot);
    record.x = item.x;
    record.y = item.y;
    record.texture = texture;
    record.width = asset.width;
    record.height = asset.height;
    record.vMove = asset.vMove;
    record.flashAge = flashAge;
    record.fieldFlashAge = fieldFlashAge;
    record.fieldDecayAge = undefined;
    record.seat = NO_SEAT;
    // Низ спрайта — визуальная высота тела (SUMWOLF-311): пол клетки тела,
    // в докате кривой — между высотами пола. Снаряд (glide=false) — пол клетки
    // напрямую, без записи в zGlide. Точка тела и ответ — ПОЛЯ (SUMWOLF-28,
    // SUMWOLF-384): double не идёт через границу вызова ни аргументом, ни
    // возвратом — боксил два HeapNumber на запись (весь остаток GC кадра).
    this.bodyX = item.x;
    this.bodyY = item.y;
    if (glide) this.glideZ(item.id);
    else this.floorZ();
    record.z = this.bodyZ;
    this.spriteList[slot] = record;
    return slot + 1;
  }

  /** Запись пула в позиции `slot`: создаётся при первом обращении, дальше перезаписывается. */
  private recordAt(slot: number): SpriteRecord {
    const pool = this.spritePool;
    let record = pool[slot];
    if (record === undefined) {
      record = {
        x: 0,
        y: 0,
        texture: MISSING_TEXTURE_ID,
        width: 1,
        height: 1,
        vMove: 0,
        flashAge: NO_EVENT_AGE,
        fieldFlashAge: NO_EVENT_AGE,
        // Поле есть всегда (со значением undefined): форма записи не меняется между кадрами.
        fieldDecayAge: undefined,
        seat: NO_SEAT,
        z: 0,
      };
      pool[slot] = record;
    }
    return record;
  }

  /**
   * Построить индекс зон по map.zones: регионы по порядку, прямоугольники —
   * в клетки; занятую клетку не перезаписывать — побеждает первая по записи.
   * Поле zones — обязательное (ADR-0004 п. 22): читается напрямую, отсутствия
   * потребитель не переносит — карта без поля отвергается.
   */
  private buildZoneIndex(map: MapSnapshot): void {
    const width = map.width;
    const height = map.height;
    // Другой размер карты — новая сетка (обнулена); тот же размер — обнулить.
    if (this.zoneSlot.length !== width * height) this.zoneSlot = new Int32Array(width * height);
    else this.zoneSlot.fill(0);
    const slots = this.zoneSlot;
    // Пары карты: базовая 0 есть всегда; остальные — по факту развёртки ниже.
    this.zonePairs = new Uint8Array(1).fill(1);
    const index = this.zoneIndex;
    // Карта без поля — ошибка того, кто собрал её руками (фикстура смоука):
    // падает здесь, с именем поля, а не «undefined.length» где-то в кадре.
    const zones = map.zones as readonly ZoneRegion[] | undefined;
    if (zones === undefined) {
      throw new Error('SnapshotWorld.setMap: у карты нет поля zones — оно обязательное (ADR-0004 п. 22); карта без зон — zones: []');
    }
    for (let i = 0; i < zones.length; i++) {
      const region = zones[i];
      if (!region) continue;
      const slot = index.get(region.zone) ?? 0;
      // Зоне карты нет записи в таблице сборщика: её клетки вне зон.
      if (slot === 0) continue;
      const rects = region.rects;
      for (let r = 0; r < rects.length; r++) {
        const rect = rects[r];
        if (!rect) continue;
        const { x, y, w, h } = rect;
        // Целые числа, размер не меньше 1 (контракт CellRect); иначе — ошибка
        // данных снапшота, прямоугольник не разворачивается. Край карты обрезает.
        if (!(Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1)) continue;
        const x0 = Math.max(0, x);
        const y0 = Math.max(0, y);
        const x1 = Math.min(width, x + w);
        const y1 = Math.min(height, y + h);
        for (let cy = y0; cy < y1; cy++) {
          let at = cy * width + x0;
          for (let cx = x0; cx < x1; cx++, at++) {
            if (slots[at] === 0) {
              slots[at] = slot;
              // Пара появилась на карте — отметить для zonePairsOnMap (фон).
              if (this.zonePairs.length <= slot) {
                const grown = new Uint8Array(slot + 1);
                grown.set(this.zonePairs);
                this.zonePairs = grown;
              }
              this.zonePairs[slot] = 1;
            }
          }
        }
      }
    }
    this.zoneIndexBuildCount++;
  }

  /** Очистить индекс дверей: занятые слоты → -1, список дверей текущего кадра сброшен. */
  private clearDoorIndex(): void {
    const slots = this.doorSlot;
    const cells = this.doorCells;
    for (let i = 0; i < this.doorCellCount; i++) slots[cells[i]!] = -1;
    this.doorCellCount = 0;
    this.doorSource = null;
  }
}
