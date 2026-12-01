/**
 * Лимиты relay (SUMWOLF-160; security-аудит 158, п. 3–4): чистые счётчики без
 * времени внутри — «сейчас» передаёт rooms.ts (fake-часы смоука).
 *
 *  - TokenBucket — ведро: ёмкость и равномерное пополнение. Два употребления:
 *    join/rejoin/host-claim на IP (10 в минуту: перебор кода комнаты 2³⁰ по
 *    сети закрыт темпом, не знаками) и кадры гостя (600 в залпе, 120/с
 *    постоянно: легитимный гость шлёт ≤ 60 вводов/с + ping/hash, а залп
 *    нужен на догон после возобновления; хост НЕ ограничен — его залп реплея
 *    после rejoin это тысячи пакетов за один вызов, и хост — авторитет своей
 *    комнаты, гости в неё вошли добровольно).
 *  - KeyedBuckets — ведра по ключу (IP) с вытеснением простоявших: память не
 *    растёт с числом адресов.
 *  - KeyedCounts — текущие значения по ключу (соединения на IP, комнаты на IP):
 *    inc при входе, dec при выходе — лимит проверяется ДО входа.
 *
 * Ключи (IP) в логах не появляются: rooms.ts считает по ним, пишет bucket.
 */
export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  /** @param refillPerSecond — равномерное пополнение, токенов в секунду. */
  constructor(
    readonly capacity: number,
    private readonly refillPerSecond: number,
    now = 0,
  ) {
    this.tokens = capacity;
    this.updatedAt = now;
  }

  /** Снять n токенов, если есть; иначе false без изменения. */
  take(now: number, n = 1): boolean {
    this.refill(now);
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }

  /** Вернуть токен (отмена снятия — например, join, который relay не пропустил по иной причине). */
  give(n = 1): void {
    if (this.tokens + n <= this.capacity) this.tokens += n;
  }

  /** Токенов сейчас (после пополнения) — для смоука. */
  current(now: number): number {
    this.refill(now);
    return this.tokens;
  }

  private refill(now: number): void {
    if (now <= this.updatedAt) return;
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.updatedAt) / 1000) * this.refillPerSecond);
    this.updatedAt = now;
  }
}

/** Вёдра по ключу; ведро без обращений дольше idleMs удаляется в evict(). */
export class KeyedBuckets {
  private readonly buckets = new Map<string, { bucket: TokenBucket; touched: number }>();

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    private readonly idleMs: number,
  ) {}

  /** Снять n токенов ключа; false — исчерпаны. */
  take(key: string, now: number, n = 1): boolean {
    let entry = this.buckets.get(key);
    if (entry === undefined) {
      entry = { bucket: new TokenBucket(this.capacity, this.perSecond), touched: now };
      this.buckets.set(key, entry);
    }
    entry.touched = now;
    return entry.bucket.take(now, n);
  }

  /** Токенов ключа сейчас (смоук). */
  current(key: string, now: number): number {
    return this.buckets.get(key)?.bucket.current(now) ?? this.capacity;
  }

  /** Удалить простоявшие — вызывается из tick. Возвращает число удалённых. */
  evict(now: number): number {
    let evicted = 0;
    for (const [key, entry] of this.buckets) {
      if (now - entry.touched >= this.idleMs) {
        this.buckets.delete(key);
        evicted++;
      }
    }
    return evicted;
  }

  get size(): number {
    return this.buckets.size;
  }
}

/** Текущие счётчики по ключу: соединения или комнаты на IP. */
export class KeyedCounts {
  private readonly counts = new Map<string, number>();

  inc(key: string): number {
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return next;
  }

  dec(key: string): number {
    const next = Math.max(0, (this.counts.get(key) ?? 0) - 1);
    if (next === 0) this.counts.delete(key);
    else this.counts.set(key, next);
    return next;
  }

  get(key: string): number {
    return this.counts.get(key) ?? 0;
  }

  get size(): number {
    return this.counts.size;
  }
}
