/**
 * Мир с точки зрения движка: ДАННЫЕ, а не логика.
 *
 * sim владеет миром — картой, состояниями дверей, зонами заражения, высотами
 * клеток — и отдаёт его движку; движок только читает. Двигателю достаточно
 * пяти вопросов к миру: «что лежит в ячейке?», «есть ли в ячейке дверь?»,
 * «каков индекс плоскостей клетки?» (zoneAt), «каков пол клетки?» и «каков её
 * потолок?» (floorAt / ceilAt, ADR-0008). Высота стены — 1.0 (клетка).
 *
 * GridMap — эталонная реализация: сетка W×H из id текстур (0 — пусто,
 * > 0 — id текстуры стены) и двери как тонкие плоскости внутри ячейки.
 * Слоя высот у GridMap нет: любая её клетка — плоская (floorAt 0, ceilAt 16).
 */

/** Высота стены, клетки. В v1 все стены одной высоты (ADR-0001). */
export const WALL_HEIGHT = 1;

/**
 * Единиц высоты в клетке — 16 (ADR-0008 п. 1; GLOSSARY «Единица высоты»):
 * floorAt / ceilAt отвечают в этих единицах, 16 = клетка. ЛИСТОВАЯ константа
 * движка: engine импортирует из sim только типы, поэтому это ДУБЛЬ
 * HEIGHT_UNITS_PER_CELL (src/sim/types.ts); равенство двух листов проверяет
 * смоук — прецедент TICK_HZ / TICKS_PER_SEC. Перевод в клетки — деление на
 * эту константу, точное в binary64 (степень двойки).
 */
export const HEIGHT_UNITS_PER_CELL = 16;

/**
 * Единиц Наклона взгляда на клетку дистанции — 256 (ADR-0010 §А.1, §Е;
 * GLOSSARY «Наклон взгляда»): p̂ = pitch / 256 — наклон взгляда, клетки высоты
 * на клетку дистанции; сдвиг горизонта y-shearing — focal · pitch / 256 px
 * (§Е.1, canvas-renderer). ЛИСТОВАЯ константа движка: engine импортирует из sim
 * только типы, поэтому это ДУБЛЬ PITCH_UNITS_PER_SLOPE (src/sim/types.ts) —
 * равенство двух листов проверяет смоук (heights-smoke H16), прецедент
 * HEIGHT_UNITS_PER_CELL выше. Степень двойки: перевод точен в binary64.
 */
export const PITCH_UNITS_PER_SLOPE = 256;

/** Ось, перпендикулярная плоскости двери. */
export type DoorAxis = 'x' | 'y';

/** Состояние двери — данные sim; движок читает только `openness`. */
export type DoorState = 'closed' | 'opening' | 'open';

export interface Door {
  /** Ячейка, в которой стоит дверь. */
  readonly x: number;
  readonly y: number;
  /**
   * Ось плоскости: 'x' — дверь в коридоре вдоль x, плоскость x = x + 0.5;
   * 'y' — дверь в коридоре вдоль y, плоскость y = y + 0.5.
   */
  readonly axis: DoorAxis;
  /** id текстуры двери в таблице текстур. */
  readonly texture: number;
  state: DoorState;
  /** Прогресс открытия 0..1: 0 — закрыта, 1 — открыта (сдвиг вбок в ячейке). */
  openness: number;
}

/** Доступ движка к миру. Реализации: GridMap (данные движка), адаптер снапшота. */
export interface EngineWorld {
  /** id текстуры стены в ячейке, 0 — пусто. Вне карты — 0. */
  cellAt(x: number, y: number): number;
  /** Дверь в ячейке или null. */
  doorAt(x: number, y: number): Door | null;
  /**
   * Индекс пары плоскостей (пол и потолок) клетки — по зоне заражения клетки
   * (ADR-0004 п. 22): 0 — клетка вне зон, рисуется базовой парой RenderStyle;
   * n ≥ 1 — запись RaycasterOptions.zoneStyles[n − 1]. Вне карты — 0.
   *
   * Зону узнаёт КЛЕТКА, на которую пришёлся пиксель пола или потолка, а не
   * положение оперативника: граница зон лежит на ребре клетки, соседняя зона
   * видна в проёме. Отвечает на кадр из горячего цикла, поэтому адаптер держит
   * готовый индекс «клетка → зона» (один раз на карту) и отвечает без
   * аллокаций; аргументы — целые координаты клетки, как у cellAt.
   *
   * Адаптер снапшота берёт индекс из MapSnapshot.zones — поле обязательное
   * (`?` снят): читается напрямую, без `?? []`. Отсутствие поля — не значение
   * контракта, подменой «пустой список» его не маскировать: карта без поля —
   * ошибка того, кто её собрал, а не «карта без зон». Карта без зон — пустой
   * список: все клетки — 0.
   */
  zoneAt(x: number, y: number): number;
  /**
   * Высота ПОЛА клетки в Единицах высоты (HEIGHT_UNITS_PER_CELL = клетка);
   * `ceilAt` — высота ПОТОЛОКА, те же единицы (ADR-0008 п. 2, п. 13–14).
   *
   * ЗНАЧЕНИЯ: 0 — базовый пол, клетка высотой в клетку — потолок 16; ниже нуля
   * пола нет. Клетка стены — всегда (0, 16): стену рисует cellAt, высоты ей
   * не нужны. Вне карты — (0, 16), как cellAt вне карты отвечает 0. Плоская
   * карта — все клетки (0, 16): столбцы ничего не дописывают, кадр и z-буфер
   * побитно прежние.
   *
   * КТО ОТВЕЧАЕТ. Адаптер снапшота читает MapSnapshot.floorH / ceilH
   * (построчные Uint8-массивы, стабильная ссылка карты); поля — переходно
   * необязательные, отсутствие читается как «плоско» (0 / 16), подмены на
   * кадре нет: адаптер держит ответ по ссылке карты. GridMap высот не имеет —
   * отвечает плоскими значениями.
   *
   * Спрашивают столбец на ВХОДЕ в каждую клетку обхода (RayWalk, raycast.ts)
   * и спрайты (низ спрайта = пол клетки сущности); аргументы — целые
   * координаты клетки, как у cellAt; аллокаций нет. Sim эти функции не зовёт:
   * sim читает массивы карты сам (ступень, просвет, лучи — ADR-0008 п. 6–9),
   * правило прозрачности клетки у sim и движка одно (п. 7 = п. 14).
   *
   * Контракт объявлен в Ф0 (SUMWOLF-247); реализация адаптера — Ф1 (engine-dev).
   * До неё адаптер отвечает плоско: кадр любой карты — прежний.
   */
  floorAt(x: number, y: number): number;
  /** Высота ПОТОЛОКА клетки в Единицах высоты — пара к floorAt, те же правила. */
  ceilAt(x: number, y: number): number;
  /**
   * Есть ли на карте хоть одна пустая клетка с высотами ≠ (0, 16) (Сектор
   * высоты). Адаптер снапшота считает флаг один раз на карту (setMap,стабильная
   * ссылка), GridMap отвечает false. Читает фон (planes.ts): на карте с
   * высотами строки базового уровня получают глубину rowDist — иначе спрайт
   * ниже кромки уровня камеры рисуется поверх пола уровня (ADR-0008 п. 16);
   * плоская карта флаг не поднимает и кадр остаётся побитно прежним.
   * Необязательный (аддитивно, Ф1): мир без метода — плоская карта.
   */
  hasHeightSectors?(): boolean;
}

export class GridMap implements EngineWorld {
  readonly width: number;
  readonly height: number;
  /** id текстуры стены построчно (y * width + x); 0 — пусто. */
  readonly cells: Uint16Array;
  /** Индекс двери в doorList по ячейке, -1 — двери нет. */
  private readonly doorSlot: Int32Array;
  private readonly doorList: Door[] = [];

  constructor(width: number, height: number, cells?: ArrayLike<number>) {
    this.width = width;
    this.height = height;
    this.cells = new Uint16Array(width * height);
    this.doorSlot = new Int32Array(width * height).fill(-1);
    if (cells) {
      const count = Math.min(width * height, cells.length);
      for (let i = 0; i < count; i++) this.cells[i] = cells[i] ?? 0;
    }
  }

  /** Задать id текстуры стены в ячейке (0 — пусто). */
  setCell(x: number, y: number, texture: number): void {
    if (!this.inside(x, y)) return;
    this.cells[y * this.width + x] = texture;
  }

  /** Поставить дверь в пустую ячейку. Возвращает запись — состояние меняет sim. */
  addDoor(x: number, y: number, axis: DoorAxis, texture: number): Door {
    const door: Door = { x, y, axis, texture, state: 'closed', openness: 0 };
    this.doorList.push(door);
    if (this.inside(x, y)) this.doorSlot[y * this.width + x] = this.doorList.length - 1;
    return door;
  }

  cellAt(x: number, y: number): number {
    if (!this.inside(x, y)) return 0;
    return this.cells[y * this.width + x] ?? 0;
  }

  doorAt(x: number, y: number): Door | null {
    if (!this.inside(x, y)) return null;
    const slot = this.doorSlot[y * this.width + x] ?? -1;
    return slot >= 0 ? (this.doorList[slot] ?? null) : null;
  }

  /** Слоя зон у GridMap нет: любая клетка — вне зон (базовая пара RenderStyle). */
  zoneAt(): number {
    return 0;
  }

  /** Слоя высот у GridMap нет: пол любой клетки — базовый (0 единиц). */
  floorAt(): number {
    return 0;
  }

  /** Слоя высот у GridMap нет: потолок любой клетки — на высоте стены (16 единиц). */
  ceilAt(): number {
    return HEIGHT_UNITS_PER_CELL;
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
}
