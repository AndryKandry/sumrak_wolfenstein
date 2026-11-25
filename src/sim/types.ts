/**
 * Снапшот состояния симуляции — контракт sim ↔ render / audio / ui
 * (SPEC.md, ADR-0002, ADR-0004).
 *
 * Правила контракта:
 *  - sim владеет состоянием и отдаёт только снимок. render, audio и ui ЧИТАЮТ
 *    снапшот и ничего в нём не мутируют. getSnapshot() не отдаёт живых ссылок
 *    на внутренние структуры sim.
 *  - В снапшоте только ДАННЫЕ для отображения: позиции, углы, фазы, счётчики.
 *    Никакой логики — как ходит враг и сколько урона снимает ствол, решает sim.
 *    То, что принадлежит ассетам (размер спрайта, кадры анимации), в снапшот
 *    не живёт: снапшот называет ассет ключом, вид определяет src/assets.
 *  - Снапшот — плоские сериализуемые данные (числа, строки, массивы). По сети
 *    в коопе ходят только команды; снапшот — данные локального кадра (ADR-0002).
 *  - Необязательное поле (`?`) означает: система sim, которая его выдаёт, ещё
 *    не реализована; задача-владелец указана у поля. Потребитель обязан
 *    переносить отсутствие значения (не рисовать, показывать «—»). Когда sim
 *    начинает выдавать поле, `?` снимается — правка этого файла, только architect.
 *  - Термины — по docs/GLOSSARY.md, без синонимов. Идентификаторы в коде
 *    английские, канонический термин — в комментарии.
 */

/**
 * Карта Рейда — сетка ячеек.
 *
 * КОНТРАКТ ЯЧЕЙКИ (SUMWOLF-23, ADR-0004): значение ячейки — id текстуры стены
 * в таблице текстур движка (индекс = id, как в EngineWorld.cellAt и GridMap);
 * 0 — пусто. sim не хранит «материал стены» и не делает маппинг словаря:
 * отрисовка значения идёт в таблицу текстур напрямую. Автор карты (src/sim/data)
 * берёт id у владельца текстур (src/assets) и обязан задать fallbackTex.
 *
 * Id — только визуальный словарь. Игровая семантика ячейки (секретная или
 * разрушаемая стена, зона Рейда) в id НЕ кодируется — для этого добавляется
 * отдельный слой карты (через architect). Незнакомый движку id рисуется
 * заглушкой-ошибкой, а не стеной по умолчанию.
 */
export interface MapSnapshot {
  readonly width: number;
  readonly height: number;
  /** Значения ячеек построчно (y * width + x): id текстуры стены, 0 — пусто. */
  readonly cells: readonly number[];
}

/** Ось, перпендикулярная плоскости двери: 'x' — плоскость x = x + 0.5, 'y' — y = y + 0.5. */
export type DoorAxis = 'x' | 'y';

/** Состояние двери по данным sim. Движок читает только `openness`. */
export type DoorState = 'closed' | 'opening' | 'open';

/**
 * Дверь Рейда. Поля совпадают с Door движка (src/render/engine/world.ts), чтобы
 * адаптер снапшота передавал запись как есть, без копирования.
 */
export interface DoorSnapshot {
  /** Ячейка, в которой стоит дверь; в `cells` эта ячейка — 0. */
  readonly x: number;
  readonly y: number;
  readonly axis: DoorAxis;
  /** id текстуры полотна в таблице текстур стен и дверей (тот же словарь, что у ячеек). */
  readonly texture: number;
  readonly state: DoorState;
  /** Прогресс открытия 0..1: 0 — закрыта, 1 — открыта. */
  readonly openness: number;
  /** Ярус ключа-пропуска МИСП, которым заперто: 0 — не заперто, 1..3 — ярус. */
  readonly lockTier: number;
}

/** Вид сущности. Термины глоссария: рейдер, солдат, кукла, Кукловод, предмет. */
export type EntityKind = 'raider' | 'soldier' | 'puppet' | 'puppeteer' | 'item';

/** Анимация сущности; кадр из набора выбирает рендер по `animPhase`. */
export type EntityAnim = 'idle' | 'walk' | 'attack' | 'pain' | 'death';

/**
 * Сущность Рейда — враг или предмет. Только данные для кадра.
 *
 * Сущности, которые рисовать не нужно (ещё не заспавнены, убраны с карты), в
 * списке отсутствуют — отдельного флага «видимость» нет.
 */
export interface EntitySnapshot {
  /** Уникальный в Рейде id (целое): по нему сопоставляются кадры, эффекты и звук. */
  readonly id: number;
  readonly kind: EntityKind;
  /** Позиция центра в клетках (float). */
  readonly x: number;
  readonly y: number;
  /** Угол в радианах; конвенция та же, что у PlayerSnapshot.angle. */
  readonly angle: number;
  /** Canonical-ключ спрайта (объявляет src/assets): вид, размер и кадры — там. */
  readonly spriteKey: string;
  readonly anim: EntityAnim;
  /** Прогресс текущей анимации 0..1. */
  readonly animPhase: number;
  /** Убит: рисуется последним кадром смерти, не анимируется. */
  readonly dead: boolean;
}

export interface PlayerSnapshot {
  /** Позиция в клетках (float; центр клетки — целое + 0.5). */
  readonly x: number;
  readonly y: number;
  /** Угол взгляда, радианы. 0 — вдоль +x (на восток), рост угла — по часовой. */
  readonly angle: number;
  /** Индекс активного слота арсенала [game] (см. GLOSSARY «Арсенал»). */
  readonly weaponSlot: number;
  /** Id класса оперативника — ключ словаря классов в данных Рейда (SUMWOLF-6). */
  readonly classId?: string;
  /** Здоровье и его максимум (SUMWOLF-5). */
  readonly hp?: number;
  readonly maxHp?: number;
  /**
   * Ресурс класса и его максимум (SUMWOLF-6): Щит Сил, Заряды Адреналина,
   * Устройства, Перегрев, Аура. Подпись и форму (шкала, пипсы) задаёт classId.
   */
  readonly resource?: number;
  readonly resourceMax?: number;
  /** Id ствола в активном слоте — ключ словаря арсенала (SUMWOLF-5). */
  readonly weaponId?: string;
  /** Патроны в обойме активного ствола (SUMWOLF-5). */
  readonly ammo?: number;
  /** Патроны в запасе; null — бесконечный боезапас (стартовый пистолет). */
  readonly ammoReserve?: number | null;
  /** Собранные ключи-пропуска МИСП — id ярусов (SUMWOLF-9). */
  readonly passIds?: readonly string[];
  /** «Убито» — число уничтоженных врагов (GLOSSARY; в коде — kills). */
  readonly kills?: number;
}

/**
 * Полный снимок состояния на границе тика. Иммутабелен для потребителя:
 * каждое `getSnapshot()` возвращает свежий объект без живых ссылок на sim.
 */
export interface Snapshot {
  /** Номер прошедшего тика симуляции (60 Гц). */
  readonly tick: number;
  readonly map: MapSnapshot;
  /** Двери Рейда, все (SUMWOLF-9). Отсутствует или пусто — дверей нет. */
  readonly doors?: readonly DoorSnapshot[];
  /** Сущности Рейда, все, включая убитых (SUMWOLF-4). Отсутствует или пусто — рисовать нечего. */
  readonly entities?: readonly EntitySnapshot[];
  readonly player: PlayerSnapshot;
  /** Остаток Таймера необратимости, мс; 0 — рейд провален (SUMWOLF-11). */
  readonly timerRemainMs?: number;
  /** Полная длительность Таймера необратимости, мс — для доли остатка (Деградация, HUD). */
  readonly timerTotalMs?: number;
}
