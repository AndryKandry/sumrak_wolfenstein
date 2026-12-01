/**
 * События боя на кадре — адаптер журнала снапшота для эффектов (ADR-0004 п. 12,
 * п. 19): возраст самого свежего события каждого вида, в тиках.
 *
 * Эффекты боя — вспышка выстрела (muzzle-flash.ts), кайма попадания по
 * оперативнику (damage-flash.ts: «Урон» либо «Щит Сил принимает удар») и
 * вспышка попадания (hit-flash.ts) — живут 3, 9 и 4 тика, анимация оружия от
 * первого лица (weapon-view.ts: отдача 5 тиков, взмах 16): короче окна журнала
 * (60 тиков). Поэтому они читают окно напрямую, как направление урона HUD, и НЕ
 * держат курсора seq: кадр остаётся чистой функцией снапшота — тот же
 * снапшот даёт тот же кадр у любого экземпляра рендера, без истории за кадром.
 * Курсор здесь был бы и ошибкой: seq начинается заново в каждом Рейде, а
 * экземпляр рендера живёт всю игру, и контрактом Renderer (draw / setOverlay /
 * dispose) крючка «новый Рейд» нет — после первого Рейда курсор заглушил бы
 * эффекты следующего.
 *
 * Условие «короче окна» проверяется при создании каждого эффекта
 * (checkWithinEventWindow): эффект, живущий не меньше окна, обрывался бы сам
 * собой — событие покинуло журнал, а эффект ещё не погас.
 *
 * Какая кайма зажигается — решает потеря HP свежего удара (hpLost, ADR-0004
 * п. 19): 0 — удар целиком принял Щит Сил, здоровья не убавилось («Щит Сил
 * принимает удар», стиль HitRimStyles.shield); 1 и больше — здоровье
 * пострадало (кайма «Урона», стиль HitRimStyles.damage). Два удара одного
 * тика — «Урон» сильнее. Сторона, откуда пришли, — не здесь: её по любому
 * попаданию показывает индикатор направления урона HUD (§4.9.6).
 *
 * ЧЬИ события (SUMWOLF-153, ADR-0007 п. 4): отклики боя на Общем экране —
 * только оперативника кадра, Ведущего (players[leadPlayerId]). Задан
 * `leadPlayerId` — выстрел (playerShot) и попадание (playerHit) чужого места
 * адаптер пропускает: оружие в руках, вспышка у дула и кайма «Урона» /
 * «Щит Сил» показывают Ведущего, а не того, кто стрелял рядом. Попадания по
 * врагам (enemyHit) — событие мира: вспышка на враге видна всем, кто бы ни
 * стрелял. Не задан — фильтра нет (смоуки, сингл-вызовы).
 *
 * Единственное исключение — предел 2,5 Гц вспышки попадания (EnemyHitIndex):
 * канон считает его от начала предыдущей вспышки на этом враге, а цепочку
 * включений из окна в 60 тиков не восстановить (под автоматическим огнём она
 * «заякоривалась» бы на первом событии окна — и вспышка гасла бы через секунду).
 * Поэтому тик включения помнится между кадрами. Это презентационное состояние
 * эффекта, как очередь плашек HUD (контракт Renderer): игрового состояния здесь
 * нет, до sim оно не доходит. Новый Рейд опознаётся по тику снапшота: тот пошёл
 * назад — цепочка забыта.
 *
 * Возраст — snap.tick − event.tick (время эффектов в тиках, ADR-0002): под
 * паузой эффект замирает вместе с симуляцией. Событий без читателя касаться
 * не нужно: адаптер выбирает только playerShot, playerHit, enemyHit и — для
 * спрайта Силового поля (SUMWOLF-81) — fieldHit и fieldDecay.
 *
 * СИЛОВОЕ ПОЛЕ (SUMWOLF-81; DESIGN §2.8): удары по полю (fieldHit) — тот же
 * индекс, что у врагов, с тем же пределом 2,5 Гц на поле: под частым огнём
 * вспышка не стробирует, как и вспышка попадания. Распады (fieldDecay) —
 * список призраков (FieldDecayList): само поле в снапшоте уже нет (убранное
 * поле не выдаётся), и спрайт распада адаптер ставит по позиции события;
 * жизнь призрака решает SpriteRenderer по возрасту (стиль field-flash.ts) —
 * список держит все распады окна журнала, отсеянные рисованием не рисуются.
 * Тик события из будущего (ошибка данных) не показывается, как и прочие.
 *
 * Без аллокаций: результат пишется в переиспользуемую запись, журнал
 * обходится индексным циклом; попадания по врагам — в индекс на типизированных
 * массивах (EnemyHitIndex), который растёт только вместе с числом врагов,
 * задетых за Рейд; распады — в пуле записей, растущем только вместе с числом
 * распадов в окне.
 */
import type { SimEvent } from '../../sim/types';

/** События в окне нет: возраст больше жизни любого эффекта. */
export const NO_EVENT_AGE = 0x7fffffff;

/**
 * Стиль вспышки не задан: у ствола вспышки нет (ближний бой, незнакомый ствол);
 * у попадания по оперативнику — каймы нет (стили сборщика не переданы).
 */
export const NO_FLASH_STYLE = -1;

/**
 * Минимум окна журнала по контракту, тиков: «Окно — не меньше 60 тиков»
 * (SimEvent, src/sim/types.ts).
 *
 * Не само окно sim (EVENT_WINDOW_TICKS, src/sim/events.ts): движок модули sim
 * не импортирует — ему хватает нижней границы окна, которую даёт контракт.
 * Эффект короче неё виден целиком при любом окне. Изменится минимум в
 * контракте — меняется и это число.
 */
const EVENT_WINDOW_MIN_TICKS = 60;

/**
 * Эффект, читающий окно журнала напрямую (без курсора seq), обязан жить меньше
 * окна: событие покидает окно через EVENT_WINDOW_MIN_TICKS тиков, и эффект,
 * живущий не меньше окна, оборвался бы на возрасте окна — сам собой, без ошибки
 * в кадре. Поэтому жизнь проверяется при создании эффекта, как остальные числа
 * стиля: ошибка в опции — исключение, а не молчаливая подмена.
 *
 * @param ticks жизнь эффекта, тиков
 * @param effect имя эффекта для сообщения
 */
export function checkWithinEventWindow(ticks: number, effect: string): void {
  if (!(ticks < EVENT_WINDOW_MIN_TICKS)) {
    throw new Error(
      `${effect}: жизнь ${ticks} тиков — не меньше окна журнала (${EVENT_WINDOW_MIN_TICKS} тиков): ` +
        'событие покинет окно раньше, чем эффект погаснет',
    );
  }
}

/**
 * Возраст вспышки попадания — то, что адаптер спрайтов читает из событий
 * enemyHit ради вспышки попадания (hit-flash.ts): не каждого попадания, а
 * того, которое вспышку включило (предел 2,5 Гц, DESIGN.md §2.8).
 */
export interface EnemyHitAges {
  /**
   * Возраст вспышки попадания по врагу, тиков; NO_EVENT_AGE — в окне журнала
   * нет попаданий по нему. Идентичность врага — id сущности (src/sim/types.ts).
   *
   * @param lethalHit удар по врагу смертельный (сущность в снапшоте dead):
   *   смертельный удар вспыхивает всегда, предел на него не действует —
   *   возвращается возраст свежего попадания, включило ли оно вспышку
   */
  ageOf(entityId: number, lethalHit?: boolean): number;
}

/**
 * Призрак распада Силового поля — то, что адаптер спрайтов читает из события
 * fieldDecay окна журнала (SUMWOLF-81): само поле снапшот уже покинуло, спрайт
 * распада ставится по этой записи. Поля — данные события: центр клетки, каким
 * поле стояло, и возраст события в тиках.
 */
export interface FieldDecayGhost {
  /** id распавшегося поля — тот, под которым оно было в Snapshot.entities. */
  readonly entityId: number;
  /** Центр клетки поля, клетки. */
  readonly x: number;
  readonly y: number;
  /** Возраст события fieldDecay, тиков: snap.tick − event.tick. */
  readonly age: number;
}

/** Изменяемая запись пула — та же форма, что FieldDecayGhost. */
interface FieldDecayRecord {
  entityId: number;
  x: number;
  y: number;
  age: number;
}

/**
 * Распады Силовых полей окна журнала — пул записей, перезаписываемый на каждый
 * scanCombatAges (begin). Растёт только вместе с числом распадов в окне
 * (полей за Рейд — единицы), обратно не сжимается; на кадр — чтение по индексу,
 * без итератора и аллокаций.
 */
export class FieldDecayList {
  private readonly records: FieldDecayRecord[] = [];
  private size = 0;

  /** Начать кадр: прежние распады не читаются (запись — состояния кадра). */
  begin(): void {
    this.size = 0;
  }

  /**
   * Занести распад. Негодный id (не целое int32) или позиция (не конечные
   * числа) — ошибка данных снапшота: не заносится, спрайт по ней не ставится.
   */
  add(entityId: number, x: number, y: number, age: number): void {
    if ((entityId | 0) !== entityId || !Number.isFinite(x) || !Number.isFinite(y)) return;
    let record = this.records[this.size];
    if (record === undefined) {
      record = { entityId: 0, x: 0, y: 0, age: 0 };
      this.records[this.size] = record;
    }
    record.entityId = entityId;
    record.x = x;
    record.y = y;
    record.age = age;
    this.size++;
  }

  /** Число распадов окна в этом кадре. */
  get length(): number {
    return this.size;
  }

  /** Запись по индексу 0..length − 1; читать до следующего begin. */
  at(index: number): FieldDecayGhost {
    return this.records[index]!;
  }
}

/**
 * Возрасты Силового поля — то, что адаптер спрайтов читает из событий fieldHit
 * и fieldDecay ради вспышки удара и распада (field-flash.ts, SUMWOLF-81).
 */
export interface FieldEventAges {
  /**
   * Возраст включённой вспышки удара по полю, тиков (предел 2,5 Гц на поле —
   * тот же, что у врага); NO_EVENT_AGE — в окне журнала ударов по нему нет.
   */
  fieldHitAgeOf(entityId: number): number;
  /** Распады полей окна журнала — спрайты распада; пусто — распадов нет. */
  readonly fieldDecays: FieldDecayList;
}

/** Начальная ёмкость индекса, ячеек (степень двойки): до 16 разных врагов за Рейд — без роста. */
const INITIAL_CAPACITY = 32;

/**
 * Свободная ячейка. Контракт даёт id сущности целым числом, а sim выдаёт их по
 * порядку спавна, начиная с 1; INT_MIN как id не встречается и не индексируется.
 */
const EMPTY_KEY = -0x80000000;

/** Тика снапшота ещё не было: меньше любого тика. */
const NO_TICK = -0x80000000;

/**
 * Множитель хеша целого ключа (Knuth). Номер ячейки — старшие разряды
 * произведения: id идут подряд, их младшие разряды легли бы в одну строку
 * таблицы.
 */
const HASH_MULTIPLIER = 2654435761;

/**
 * Индекс «id врага → включение вспышки попадания»: таблица с открытым
 * адресацией на типизированных массивах.
 *
 * Предел 2,5 Гц (DESIGN.md §2.8): под автоматическим огнём вспышка не
 * стробирует — включиться она может не раньше чем через repeatTicks после
 * начала предыдущей на этом враге; попадание раньше вспышку не начинает (в
 * упор силуэт рейдера — 19 % кадра, и весь он прыгал бы в `pelena4` с темпом
 * автомата). Смертельный удар вспыхивает всегда — возраст берётся от свежего
 * попадания (ageOf с lethalHit): убитому больше не прилетает, так что свежее
 * попадание в окне и есть смертельный удар. repeatTicks = 0 — предела нет,
 * вспышку перезапускает каждое попадание.
 *
 * Что помнится между кадрами, а что нет:
 *  - тик включения вспышки (startTicks) и тик свежего попадания (hitTicks) —
 *    помнятся: цепочку включений окно не восстанавливает (см. шапку);
 *  - сам возраст отдаётся только в том кадре, где событие этого врага есть в
 *    окне (seenFrames): без события в окне вспышки нет, как и раньше, —
 *    прошлый кадр не «протекает».
 *
 * Спрайтов в кадре много (враги, предметы, Точки), попаданий в окне — единицы;
 * линейный поиск по каждому спрайту стоил бы O(спрайтов × попаданий) на кадр,
 * здесь — O(спрайтов + попаданий).
 *
 * Без аллокаций в цикле: таблица растёт только когда число разных врагов за
 * Рейд перевалило за половину таблицы; обратно не сжимается. Очистка — одна, в
 * начале Рейда (begin с тиком назад).
 *
 * Инвариант: таблица заполнена не больше чем наполовину, поэтому линия поиска
 * всегда упирается в свободную ячейку и не зацикливается.
 */
export class EnemyHitIndex implements EnemyHitAges {
  /** Минимальный интервал между включениями вспышки на одном враге, тиков; 0 — предела нет. */
  private readonly repeatTicks: number;
  /** id врага по ячейке; EMPTY_KEY — ячейка свободна. */
  private keys = new Int32Array(INITIAL_CAPACITY).fill(EMPTY_KEY);
  /** Тик включения вспышки по той же ячейке — цепочка включений с пределом. */
  private startTicks = new Int32Array(INITIAL_CAPACITY);
  /** Тик свежего попадания по той же ячейке — включило оно вспышку или нет. */
  private hitTicks = new Int32Array(INITIAL_CAPACITY);
  /** Номер кадра, в котором ячейка видела попадание: возраст отдаётся лишь в том кадре. */
  private seenFrames = new Int32Array(INITIAL_CAPACITY);
  /** Маска младших битов номера ячейки: длина таблицы минус один. */
  private mask = INITIAL_CAPACITY - 1;
  /** Сдвиг хеша: старшие разряды произведения становятся номером ячейки. */
  private shift = 32 - Math.log2(INITIAL_CAPACITY);
  /** Число занятых ячеек. */
  private used = 0;
  /** Тик снапшота текущего кадра; NO_TICK — индекс ещё не начинал кадра. */
  private frameTick: number = NO_TICK;
  /** Счётчик кадров — метка «попадание видено в этом кадре». */
  private frame = 0;

  /**
   * @param repeatTicks минимальный интервал между включениями вспышки на одном
   *        враге, тиков (канон §2.8 — 24: не больше 2,5 раза в секунду);
   *        0 или не задан — предела нет
   */
  constructor(repeatTicks = 0) {
    this.repeatTicks = repeatTicks > 0 ? repeatTicks : 0;
  }

  /**
   * Начать кадр с тиком снапшота. Тик пошёл назад — перед нами новый Рейд: id
   * врагов начинаются заново, а тики включений прошлого Рейда — десятки тысяч,
   * и новая вспышка не дождалась бы своего срока. Цепочка включений
   * забывается. Тот же тик (пауза, повторный кадр) ничего не меняет.
   */
  begin(tick: number): void {
    if (tick < this.frameTick) this.clear();
    this.frameTick = tick;
    this.frame++;
  }

  /** Забыть всё, включая цепочку включений: новый Рейд. */
  clear(): void {
    this.keys.fill(EMPTY_KEY);
    this.used = 0;
    this.frameTick = NO_TICK;
  }

  /**
   * Занести попадание по врагу — события окна идут по времени. Несколько
   * попаданий (дробь — до пяти событий за тик, автомат — очередь) дают одну
   * цепочку: первое попадание по врагу вспышку включает, дальше — лишь то, что
   * пришло не раньше repeatTicks после предыдущего включения (предел 2,5 Гц,
   * §2.8). Событие старше уже учтённого включения (окно собрано не по порядку —
   * ошибка данных снапшота) цепочку не меняет. Негодный id (не целое int32) —
   * ошибка данных снапшота: не индексируется.
   */
  set(entityId: number, age: number): void {
    if ((entityId | 0) !== entityId || entityId === EMPTY_KEY) return;
    const tick = this.frameTick === NO_TICK ? 0 : this.frameTick;
    const eventTick = tick - age;
    const slot = this.slotOf(entityId);
    const keys = this.keys;
    if (keys[slot] === entityId) {
      this.seenFrames[slot] = this.frame;
      if (eventTick > (this.hitTicks[slot] ?? eventTick)) this.hitTicks[slot] = eventTick;
      const started = this.startTicks[slot] ?? eventTick;
      const restarts = this.repeatTicks > 0 ? eventTick - started >= this.repeatTicks : eventTick > started;
      if (restarts) this.startTicks[slot] = eventTick;
      return;
    }
    if ((this.used + 1) * 2 > keys.length) this.grow();
    this.insert(entityId, eventTick, eventTick, this.frame); // первое попадание по врагу в Рейде — вспышка включается
  }

  /**
   * Возраст вспышки попадания по врагу; NO_EVENT_AGE — в окне журнала в этом
   * кадре попаданий по нему нет. lethalHit — удар смертельный: вспышка всегда,
   * возраст свежего попадания.
   */
  ageOf(entityId: number, lethalHit = false): number {
    if ((entityId | 0) !== entityId || entityId === EMPTY_KEY) return NO_EVENT_AGE;
    const slot = this.slotOf(entityId);
    if (this.keys[slot] !== entityId || this.seenFrames[slot] !== this.frame) return NO_EVENT_AGE;
    const tick = this.frameTick === NO_TICK ? 0 : this.frameTick;
    return tick - (lethalHit ? (this.hitTicks[slot] ?? 0) : (this.startTicks[slot] ?? 0));
  }

  /** Ячейка ключа — занятая им или первая свободная на его линии поиска. */
  private slotOf(entityId: number): number {
    const keys = this.keys;
    let slot = Math.imul(entityId, HASH_MULTIPLIER) >>> this.shift;
    for (;;) {
      const key = keys[slot]!;
      if (key === entityId || key === EMPTY_KEY) return slot;
      slot = (slot + 1) & this.mask;
    }
  }

  /** Записать ключ в свободную ячейку — только когда место заведомо есть. */
  private insert(entityId: number, startTick: number, hitTick: number, seenFrame: number): void {
    const slot = this.slotOf(entityId);
    this.keys[slot] = entityId;
    this.startTicks[slot] = startTick;
    this.hitTicks[slot] = hitTick;
    this.seenFrames[slot] = seenFrame;
    this.used++;
  }

  /** Удвоить таблицу и перенести её содержимое. */
  private grow(): void {
    const keys = this.keys;
    const startTicks = this.startTicks;
    const hitTicks = this.hitTicks;
    const seenFrames = this.seenFrames;
    const capacity = keys.length * 2;
    this.keys = new Int32Array(capacity).fill(EMPTY_KEY);
    this.startTicks = new Int32Array(capacity);
    this.hitTicks = new Int32Array(capacity);
    this.seenFrames = new Int32Array(capacity);
    this.mask = capacity - 1;
    this.shift -= 1;
    this.used = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (key !== EMPTY_KEY) this.insert(key, startTicks[i]!, hitTicks[i]!, seenFrames[i]!);
    }
  }
}

/**
 * Стили каймы попадания по оперативнику — индексы в списках сборщика, по потере
 * HP события playerHit (ADR-0004 п. 19; DESIGN.md §2.8): какую кайму зажечь.
 * Токены и числа движок не знает (ADR-0004 п. 1) — он выбирает ветку по числу
 * контракта. Сборщик замораживает запись; на кадр — только чтение.
 */
export interface HitRimStyles {
  /** hpLost 1 и больше — здоровье пострадало: кайма «Урона». */
  readonly damage: number;
  /**
   * hpLost 0 — потери нет, удар целиком принял Щит Сил: «Щит Сил принимает
   * удар».
   */
  readonly shield: number;
}

/** Стили каймы не переданы: попадание по оперативнику каймы не зажигает. */
const NO_HIT_RIM_STYLES: HitRimStyles = Object.freeze({ damage: NO_FLASH_STYLE, shield: NO_FLASH_STYLE });

/**
 * События боя текущего кадра — перезаписывается на каждый scanCombatAges.
 * Силовому полю (FieldEventAges) соответствуют fieldHits и fieldDecays.
 */
export interface CombatAges extends FieldEventAges {
  /**
   * Возраст самого свежего выстрела оперативника кадра (playerShot места
   * Ведущего, SUMWOLF-153), тиков; NO_EVENT_AGE — выстрела нет.
   */
  shotAge: number;
  /** Стиль вспышки по стволу свежего выстрела — индекс в списке стилей сборщика; NO_FLASH_STYLE — вспышки нет. */
  shotStyle: number;
  /**
   * Чем выстреляно — weaponId свежего выстрела: тот же ключ, что
   * PlayerSnapshot.weaponId (ключ WEAPONS либо 'perseus'). Оружию от первого
   * лица (weapon-view.ts) он сверяется со стволом в руках: анимируется только
   * выстрел того, что в руках, — после смены чужой выстрел его не касается.
   * '' — выстрела в окне нет или событие без weaponId (ошибка данных снапшота).
   */
  shotWeapon: string;
  /**
   * Возраст самого свежего попадания по оперативнику кадра (playerHit места
   * Ведущего, SUMWOLF-153), тиков; NO_EVENT_AGE — попадания нет.
   */
  hitAge: number;
  /**
   * Стиль каймы свежего попадания по оперативнику — индекс в списках сборщика
   * (HitRimStyles), по потере HP этого удара: hpLost 0 — «Щит Сил принимает
   * удар», 1 и больше — кайма «Урона». NO_FLASH_STYLE — стили не переданы,
   * каймы нет. Назначается вместе с hitAge.
   */
  hitStyle: number;
  /**
   * Включения вспышки попадания по врагам (enemyHit) с пределом 2,5 Гц (§2.8) —
   * вспышка попадания (hit-flash.ts). Цепочка включений живёт между кадрами;
   * возраст отдаётся только за тот кадр, где событие в окне.
   */
  readonly enemyHits: EnemyHitIndex;
  /**
   * Включения вспышки удара по Силовому полю (fieldHit, SUMWOLF-81) — тот же
   * индекс и тот же предел, что у врагов; вспышка — field-flash.ts.
   */
  readonly fieldHits: EnemyHitIndex;
}

/**
 * Новая запись: событий нет. Одна на рендер — переиспользуется между кадрами.
 * Поля Силового поля (FieldEventAges): индекс ударов с тем же пределом и
 * список распадов.
 *
 * @param hitRepeatTicks минимальный интервал между включениями вспышки
 *        попадания на одном враге, тиков (канон §2.8 — 24, не больше 2,5 раза
 *        в секунду); не задан или 0 — предела нет. Действует и на вспышку удара
 *        по Силовому полю
 */
export function createCombatAges(hitRepeatTicks = 0): CombatAges {
  const fieldHits = new EnemyHitIndex(hitRepeatTicks);
  return {
    shotAge: NO_EVENT_AGE,
    shotStyle: NO_FLASH_STYLE,
    shotWeapon: '',
    hitAge: NO_EVENT_AGE,
    hitStyle: NO_FLASH_STYLE,
    enemyHits: new EnemyHitIndex(hitRepeatTicks),
    fieldHits,
    fieldDecays: new FieldDecayList(),
    fieldHitAgeOf: (entityId: number): number => fieldHits.ageOf(entityId),
  };
}

/**
 * Найти в окне журнала самые свежие выстрел оперативника, попадание по нему и
 * попадания по врагам и записать их возраст в `out`. Несколько событий одного
 * вида (автомат даёт несколько выстрелов за кадр) — берётся свежее: эффект
 * перезапускается. Попадания по врагу — с пределом включения вспышки
 * (EnemyHitIndex): событие в индекс заносится каждое, включает вспышку не каждое.
 * Силовое поле (SUMWOLF-81): удары (fieldHit) — в индекс с тем же пределом,
 * распады (fieldDecay) — в список призраков по порядку журнала.
 *
 * @param events окно журнала снапшота; отсутствует (снапшот, собранный вручную)
 *               — событий нет
 * @param tick номер тика снапшота
 * @param shotStyles стиль вспышки по weaponId события playerShot; не задан —
 *                   у любого ствола вспышки нет
 * @param out запись результата; перезаписывается целиком, кроме индексов
 *            попаданий — те помнят цепочку включений (EnemyHitIndex.begin)
 * @param hitRimStyles стили каймы попадания по оперативнику, по потере HP
 *                     события playerHit (hpLost); не заданы — каймы нет
 * @param leadPlayerId место Ведущего (Snapshot.leadPlayerId): выстрел и
 *                     попадание другого места не показываются (SUMWOLF-153);
 *                     не задан — показываются все
 */
export function scanCombatAges(
  events: readonly SimEvent[] | undefined,
  tick: number,
  shotStyles: ReadonlyMap<string, number> | undefined,
  out: CombatAges,
  hitRimStyles?: HitRimStyles,
  leadPlayerId?: number,
): void {
  let shotAge = NO_EVENT_AGE;
  let shotStyle = NO_FLASH_STYLE;
  let shotWeapon = '';
  let hitAge = NO_EVENT_AGE;
  let hitStyle = NO_FLASH_STYLE;
  const hitRim = hitRimStyles ?? NO_HIT_RIM_STYLES;
  const enemyHits = out.enemyHits;
  const fieldHits = out.fieldHits;
  const fieldDecays = out.fieldDecays;
  enemyHits.begin(tick);
  fieldHits.begin(tick);
  fieldDecays.begin();
  if (events !== undefined) {
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      const age = tick - event.tick;
      // Событие из будущего снапшота — ошибка данных снапшота: не показывается.
      if (age < 0) continue;
      const kind = event.kind;
      if (kind === 'playerShot') {
        if (leadPlayerId !== undefined && event.playerId !== leadPlayerId) continue; // чужой выстрел
        if (age >= shotAge) continue;
        shotAge = age;
        shotStyle = shotStyles?.get(event.weaponId) ?? NO_FLASH_STYLE;
        shotWeapon = typeof event.weaponId === 'string' ? event.weaponId : '';
      } else if (kind === 'playerHit') {
        if (leadPlayerId !== undefined && event.playerId !== leadPlayerId) continue; // удар по союзнику, не по Ведущему
        // Стиль каймы — по потере HP этого удара (ADR-0004 п. 19): 0 — удар
        // целиком принял Щит Сил, здоровье не пострадало. Поле обязательное,
        // ветки «поля нет» у потребителя нет: 0 — единственный признак Щита.
        const style = event.hpLost === 0 ? hitRim.shield : hitRim.damage;
        // Решает свежий удар. Два удара одного тика — «Урон» сильнее: здоровье
        // в этом тике пострадало, и белый отклик Щита не должен его скрыть;
        // порядок событий в журнале здесь ни при чём.
        if (age < hitAge || (age === hitAge && style === hitRim.damage)) {
          hitAge = age;
          hitStyle = style;
        }
      } else if (kind === 'enemyHit') {
        enemyHits.set(event.entityId, age);
      } else if (kind === 'fieldHit') {
        // Событие мира (playerId нет): поле бережёт любого — вспышка видна всем.
        fieldHits.set(event.entityId, age);
      } else if (kind === 'fieldDecay') {
        fieldDecays.add(event.entityId, event.x, event.y, age);
      }
    }
  }
  out.shotAge = shotAge;
  out.shotStyle = shotStyle;
  out.shotWeapon = shotWeapon;
  out.hitAge = hitAge;
  out.hitStyle = hitStyle;
}
