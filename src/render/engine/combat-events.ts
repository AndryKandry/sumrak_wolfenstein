/**
 * События боя на кадре — адаптер журнала снапшота для эффектов (ADR-0004 п. 12,
 * п. 19): возраст самого свежего события каждого вида, в тиках.
 *
 * Эффекты боя — вспышка выстрела (muzzle-flash.ts), колормап «Урон»
 * (damage-flash.ts) и вспышка попадания (hit-flash.ts) — живут 3, 9 и 4 тика:
 * короче окна журнала (60 тиков). Поэтому они читают окно напрямую, как отдача и
 * направление урона HUD, и НЕ держат курсора seq: кадр остаётся чистой функцией
 * снапшота — тот же снапшот даёт тот же кадр у любого экземпляра рендера, без
 * истории за кадром. Курсор здесь был бы и ошибкой: seq начинается заново в
 * каждом Рейде, а экземпляр рендера живёт всю игру, и контрактом Renderer (draw /
 * setOverlay / dispose) крючка «новый Рейд» нет — после первого Рейда курсор
 * заглушил бы эффекты следующего.
 *
 * Возраст — snap.tick − event.tick (время эффектов в тиках, ADR-0002): под
 * паузой эффект замирает вместе с симуляцией. Событий без читателя касаться
 * не нужно: адаптер выбирает только playerShot, playerHit и enemyHit.
 *
 * Без аллокаций: результат пишется в переиспользуемую запись, журнал
 * обходится индексным циклом; попадания по врагам — в индекс на типизированных
 * массивах (EnemyHitIndex), который очищается записью и растёт только вместе с
 * числом врагов, задетых за окно.
 */
import type { SimEvent } from '../../sim/types';

/** События в окне нет: возраст больше жизни любого эффекта. */
export const NO_EVENT_AGE = 0x7fffffff;

/** Стиль вспышки не задан: у ствола вспышки нет (ближний бой, незнакомый ствол). */
export const NO_FLASH_STYLE = -1;

/**
 * Возраст свежего попадания по врагу — то, что адаптер спрайтов читает из
 * событий enemyHit ради вспышки попадания (hit-flash.ts).
 */
export interface EnemyHitAges {
  /**
   * Возраст свежего попадания по врагу, тиков; NO_EVENT_AGE — в окне журнала
   * попаданий по нему нет. Идентичность врага — id сущности (src/sim/types.ts).
   */
  ageOf(entityId: number): number;
}

/** Начальная ёмкость индекса, ячеек (степень двойки): до 16 разных врагов за окно — без роста. */
const INITIAL_CAPACITY = 32;

/**
 * Свободная ячейка. Контракт даёт id сущности целым числом, а sim выдаёт их по
 * порядку спавна, начиная с 1; INT_MIN как id не встречается и не индексируется.
 */
const EMPTY_KEY = -0x80000000;

/**
 * Множитель хеша целого ключа (Knuth). Номер ячейки — старшие разряды
 * произведения: id идут подряд, их младшие разряды легли бы в одну строку
 * таблицы.
 */
const HASH_MULTIPLIER = 2654435761;

/**
 * Индекс «id врага → возраст свежего попадания» текущего кадра: таблица с
 * открытым адресацией на типизированных массивах. Строится заново на каждый
 * scanCombatAges из окна журнала — производная часть снапшота, как индекс
 * дверей адаптера (snapshot-world.ts), а не состояние между кадрами.
 *
 * Спрайтов в кадре много (враги, предметы, Точки), попаданий в окне — единицы;
 * линейный поиск по каждому спрайту стоил бы O(спрайтов × попаданий) на кадр,
 * здесь — O(спрайтов + попаданий).
 *
 * Без аллокаций: очистка — та же таблица ключей заполняется EMPTY_KEY, рост —
 * только когда число разных врагов за окно перевалило за половину таблицы;
 * обратно индекс не сжимается.
 *
 * Инвариант: таблица заполнена не больше чем наполовину, поэтому линия поиска
 * всегда упирается в свободную ячейку и не зацикливается.
 */
export class EnemyHitIndex implements EnemyHitAges {
  /** id врага по ячейке; EMPTY_KEY — ячейка свободна. */
  private keys = new Int32Array(INITIAL_CAPACITY).fill(EMPTY_KEY);
  /** Возраст свежего попадания по той же ячейке. */
  private ages = new Int32Array(INITIAL_CAPACITY);
  /** Маска младших битов номера ячейки: длина таблицы минус один. */
  private mask = INITIAL_CAPACITY - 1;
  /** Сдвиг хеша: старшие разряды произведения становятся номером ячейки. */
  private shift = 32 - Math.log2(INITIAL_CAPACITY);
  /** Число занятых ячеек текущего кадра. */
  private used = 0;

  /** Начать кадр: индекс пуст. */
  clear(): void {
    this.keys.fill(EMPTY_KEY);
    this.used = 0;
  }

  /**
   * Занести попадание по врагу. Несколько попаданий в окне (дробь — до пяти
   * событий за тик, автомат — очередь) — одно на свежий тик: вспышка
   * перезапускается, а не копится. Негодный id (не целое int32) — ошибка данных
   * снапшота: не индексируется.
   */
  set(entityId: number, age: number): void {
    if ((entityId | 0) !== entityId || entityId === EMPTY_KEY) return;
    const slot = this.slotOf(entityId);
    const keys = this.keys;
    if (keys[slot] === entityId) {
      if (age < (this.ages[slot] ?? age)) this.ages[slot] = age;
      return;
    }
    if ((this.used + 1) * 2 > keys.length) this.grow();
    this.insert(entityId, age);
  }

  /** Возраст свежего попадания по врагу; NO_EVENT_AGE — в окне его нет. */
  ageOf(entityId: number): number {
    if ((entityId | 0) !== entityId || entityId === EMPTY_KEY) return NO_EVENT_AGE;
    const slot = this.slotOf(entityId);
    return this.keys[slot] === entityId ? (this.ages[slot] ?? NO_EVENT_AGE) : NO_EVENT_AGE;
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
  private insert(entityId: number, age: number): void {
    const slot = this.slotOf(entityId);
    this.keys[slot] = entityId;
    this.ages[slot] = age;
    this.used++;
  }

  /** Удвоить таблицу и перенести её содержимое. */
  private grow(): void {
    const keys = this.keys;
    const ages = this.ages;
    const capacity = keys.length * 2;
    this.keys = new Int32Array(capacity).fill(EMPTY_KEY);
    this.ages = new Int32Array(capacity);
    this.mask = capacity - 1;
    this.shift -= 1;
    this.used = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (key !== EMPTY_KEY) this.insert(key, ages[i]!);
    }
  }
}

/** События боя текущего кадра — перезаписывается на каждый scanCombatAges. */
export interface CombatAges {
  /** Возраст самого свежего выстрела оперативника (playerShot), тиков; NO_EVENT_AGE — выстрела нет. */
  shotAge: number;
  /** Стиль вспышки по стволу свежего выстрела — индекс в списке стилей сборщика; NO_FLASH_STYLE — вспышки нет. */
  shotStyle: number;
  /** Возраст самого свежего попадания по оперативнику (playerHit), тиков; NO_EVENT_AGE — попадания нет. */
  hitAge: number;
  /**
   * Возраст свежего попадания по каждому врагу окна (enemyHit) — вспышка
   * попадания (hit-flash.ts). Очищается на каждом scanCombatAges.
   */
  readonly enemyHits: EnemyHitIndex;
}

/** Новая запись: событий нет. Одна на рендер — переиспользуется между кадрами. */
export function createCombatAges(): CombatAges {
  return { shotAge: NO_EVENT_AGE, shotStyle: NO_FLASH_STYLE, hitAge: NO_EVENT_AGE, enemyHits: new EnemyHitIndex() };
}

/**
 * Найти в окне журнала самые свежие выстрел оперативника, попадание по нему и
 * попадания по врагам и записать их возраст в `out`. Несколько событий одного
 * вида (автомат даёт несколько выстрелов за кадр) — берётся свежее: эффект
 * перезапускается.
 *
 * @param events окно журнала снапшота; отсутствует (снапшот, собранный вручную)
 *               — событий нет
 * @param tick номер тика снапшота
 * @param shotStyles стиль вспышки по weaponId события playerShot; не задан —
 *                   у любого ствола вспышки нет
 * @param out запись результата; перезаписывается целиком
 */
export function scanCombatAges(
  events: readonly SimEvent[] | undefined,
  tick: number,
  shotStyles: ReadonlyMap<string, number> | undefined,
  out: CombatAges,
): void {
  let shotAge = NO_EVENT_AGE;
  let shotStyle = NO_FLASH_STYLE;
  let hitAge = NO_EVENT_AGE;
  const enemyHits = out.enemyHits;
  enemyHits.clear();
  if (events !== undefined) {
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      const age = tick - event.tick;
      // Событие из будущего снапшота — ошибка данных снапшота: не показывается.
      if (age < 0) continue;
      const kind = event.kind;
      if (kind === 'playerShot') {
        if (age >= shotAge) continue;
        shotAge = age;
        shotStyle = shotStyles?.get(event.weaponId) ?? NO_FLASH_STYLE;
      } else if (kind === 'playerHit') {
        if (age < hitAge) hitAge = age;
      } else if (kind === 'enemyHit') {
        enemyHits.set(event.entityId, age);
      }
    }
  }
  out.shotAge = shotAge;
  out.shotStyle = shotStyle;
  out.hitAge = hitAge;
}
