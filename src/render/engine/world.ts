/**
 * Мир с точки зрения движка: ДАННЫЕ, а не логика.
 *
 * sim владеет миром — картой, состояниями дверей, зонами заражения — и отдаёт
 * его движку; движок только читает. Двигателю достаточно трёх вопросов к миру:
 * «что лежит в ячейке?», «есть ли в ячейке дверь?» и «каков индекс плоскостей
 * клетки?» (zoneAt). Высота стены — 1.0 (клетка).
 *
 * GridMap — эталонная реализация: сетка W×H из id текстур (0 — пусто,
 * > 0 — id текстуры стены) и двери как тонкие плоскости внутри ячейки.
 */

/** Высота стены, клетки. В v1 все стены одной высоты (ADR-0001). */
export const WALL_HEIGHT = 1;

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

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
}
