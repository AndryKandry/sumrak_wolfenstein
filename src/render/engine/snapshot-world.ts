/**
 * Адаптер снапшота sim → движок: карта и двери (EngineWorld), спрайты сущностей
 * и снарядов (ADR-0004).
 *
 * Контракт sim↔render (SPEC.md): рендер читает только снапшот и ничего в нём
 * не меняет. Здесь нет состояния игры — только производные от частей снапшота
 * (индекс дверей, список спрайтов), пересчитываемые на каждый кадр.
 *
 * Стабильность ссылок — по частям (src/sim/types.ts, шапка файла):
 *  - карта: ссылка стабильна весь Рейд, кэш по ней разрешён. setMap с той же
 *    ссылкой не делает ничего;
 *  - двери: у записей нет идентичности по ссылке — это новые объекты на каждый
 *    снапшот, дверь узнают по ячейке. Поэтому индекс «ячейка → дверь» строится
 *    заново на каждый setDoors, за O(числа дверей). Записи не копируются:
 *    DoorSnapshot — надмножество Door движка, и doorAt отдаёт запись снапшота
 *    как есть (ADR-0004 п. 6);
 *  - сущности: идентичность — id, а не индекс в списке (подобранное пропадает,
 *    индексы сдвигаются). Адаптер не хранит по сущности ничего между кадрами:
 *    каждая запись EngineSprite перезаписывается целиком из записи снапшота,
 *    поэтому сдвиг индексов ничего не ломает. Сами записи и список переиспользуются;
 *  - снаряды (ADR-0004 п. 18): то же правило — адаптер ничего не хранит по
 *    снаряду между кадрами, запись перезаписывается целиком. Снаряд живёт
 *    секунды и покидает список взрывом, поэтому число спрайтов в кадре меняется
 *    чаще, чем от сущностей: пока оно не меняется, аллокаций нет.
 *
 * Аллокаций в стационаре нет (смоук считает GC за большой прогон). Для этого
 * индекс дверей живёт в типизированных массивах, а length JS-массива спрайтов
 * меняется только при реальном изменении числа спрайтов: установка length
 * заставляет V8 выбросить или подрезать backing store, и следующая запись в
 * массив выделяет его заново — по разу на кадр.
 *
 * sim двери пока не выдаёт (USE и карта с дверями — SUMWOLF-9): пустой список
 * означает «дверей нет».
 */
import type { DoorSnapshot, EntitySnapshot, MapSnapshot, ProjectileSnapshot } from '../../sim/types';
import { NO_EVENT_AGE, type EnemyHitAges } from './combat-events';
import type { Door, EngineWorld } from './world';
import type { EngineSprite } from './sprites';
import type { SpriteAsset, SpriteTable } from './sprite-table';

/** Незаданный id текстуры: слота с таким номером в таблице спрайтов нет → заглушка-ошибка. */
const MISSING_TEXTURE_ID = -1;

/**
 * Вид сущности, ключа которой нет в таблице: целая клетка на уровне глаз.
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
const NO_ENTITIES: readonly EntitySnapshot[] = Object.freeze([]);
const NO_PROJECTILES: readonly ProjectileSnapshot[] = Object.freeze([]);

/**
 * То общее, что адаптер читает из записи сущности и из записи снаряда:
 * позиция и canonical-ключ спрайта.
 */
interface PositionedSprite {
  readonly x: number;
  readonly y: number;
  readonly spriteKey: string;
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
}

export class SnapshotWorld implements EngineWorld {
  private map: MapSnapshot | null = null;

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

  /** Canonical-ключ → вид сущности; таблицу объявляет src/assets, передаёт точка сборки. */
  private readonly table: SpriteTable;
  /** Все созданные записи спрайтов. Не сокращается: рост списка спрайтов не аллоцирует заново. */
  private readonly spritePool: SpriteRecord[] = [];
  /** Список для Raycaster.render(): та же ссылка на каждом кадре, длина = число нарисованных спрайтов. */
  private readonly spriteList: EngineSprite[] = [];

  constructor(spriteTable: SpriteTable = NO_TABLE) {
    this.table = spriteTable;
  }

  /**
   * Подставить карту из снапшота. Карта неизменяема весь Рейд, и адаптер
   * опознаёт её по ссылке — единственной, на которую контракт даёт право
   * опираться. Другая карта сбрасывает индекс дверей: он посчитан в ячейках
   * прежней.
   */
  setMap(map: MapSnapshot): void {
    if (map === this.map) return;
    this.map = map;
    this.clearDoorIndex();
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

  /** Дверь в ячейке — запись снапшота как есть; дверь узнаётся по ячейке, не по ссылке. */
  doorAt(x: number, y: number): Door | null {
    const map = this.map;
    const source = this.doorSource;
    if (!map || !source || x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
    const slot = this.doorSlot[y * map.width + x] ?? -1;
    return slot >= 0 ? (source[slot] ?? null) : null;
  }

  /**
   * ЗАГЛУШКА контракта зон (SUMWOLF-116, ADR-0004 п. 22): сигнатура объявлена,
   * индекс «клетка → зона» по map.zones ещё не строится — любая клетка вне
   * зон, кадр прежний. Реализация — engine-dev.
   */
  zoneAt(): number {
    return 0;
  }

  /** Число построений индекса дверей за жизнь адаптера — диагностика и тесты. */
  get doorIndexBuilds(): number {
    return this.doorIndexBuildCount;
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
   * возраст у свежего попадания. sim выдаёт смерть тройкой dead + anim 'death' +
   * animPhase 1 в том же тике, что и попадание, и без вспышки
   * одновыстрельное оружие не давало бы отклика вовсе. Труп без свежего
   * попадания не вспыхивает. Снаряды попаданий не имеют.
   * Не задан — вспышек нет (смоуки собирают снапшоты вручную). Возраст
   * переписывается каждой записью на каждом кадре: прошлого кадра не протекает.
   */
  sprites(
    entities?: readonly EntitySnapshot[],
    projectiles?: readonly ProjectileSnapshot[],
    hits?: EnemyHitAges,
  ): readonly EngineSprite[] {
    const source = entities ?? NO_ENTITIES;
    const shots = projectiles ?? NO_PROJECTILES;
    let count = 0;
    for (let i = 0; i < source.length; i++) count = this.placeEntity(source[i]!, count, hits);
    for (let i = 0; i < shots.length; i++) count = this.place(shots[i]!, count, NO_EVENT_AGE);
    const list = this.spriteList;
    // Длину меняем только при реальном изменении числа спрайтов: запись length
    // заставляет V8 выбросить backing store, и следующая запись в массив его
    // выделит заново.
    if (list.length !== count) list.length = count;
    return list;
  }

  /** Записать сущность: спрайт и вспышка попадания по её id — смертельному удару предел не помеха. */
  private placeEntity(item: EntitySnapshot, slot: number, hits: EnemyHitAges | undefined): number {
    return this.place(item, slot, hits !== undefined ? hits.ageOf(item.id, item.dead) : NO_EVENT_AGE);
  }

  /**
   * Записать спрайт записи снапшота в позицию `slot` списка с возрастом
   * попадания `flashAge`; возвращает позицию следующего. Пустой ключ список
   * не сдвигает.
   */
  private place(item: PositionedSprite, slot: number, flashAge: number): number {
    const key = item.spriteKey;
    const known = this.table.get(key);
    // Пустой ключ — «не задано» (контракт снапшота): рисовать нечего. Пустой ключ
    // в таблице считался бы объявленным видом и рисовался бы.
    if (known === undefined && key === '') return slot;
    const asset: SpriteAsset = known ?? MISSING_ASSET;
    const pool = this.spritePool;
    let record = pool[slot];
    if (record === undefined) {
      record = { x: 0, y: 0, texture: MISSING_TEXTURE_ID, width: 1, height: 1, vMove: 0, flashAge: NO_EVENT_AGE };
      pool[slot] = record;
    }
    record.x = item.x;
    record.y = item.y;
    record.texture = asset.texture;
    record.width = asset.width;
    record.height = asset.height;
    record.vMove = asset.vMove;
    record.flashAge = flashAge;
    this.spriteList[slot] = record;
    return slot + 1;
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
