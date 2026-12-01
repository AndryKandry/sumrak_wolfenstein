/**
 * Чекпоинты хеша состояния (SUMWOLF-160, ADR-0007 п. 7 «Детерминизм между
 * машинами»): чистое расписание и сверка, без WS и времени. Хеш считает sim
 * (`Sim.stateHash()`, hash.ts), транспорт только решает КОГДА и С ЧЕМ сравнивать.
 *
 * РАСПИСАНИЕ: тик кратен HASH_EVERY_TICKS (120 = дважды в секунду при 60 Гц),
 * начиная с первого кратного (тик 0 — стартовое состояние, его сверять не с чем:
 * клиент, пересобирающий Sim, получает его заново в реплее). Гость, применив
 * пакет тика чекпоинта, шлёт `hash{tick, h}` хосту (ws-room.ts); хост записывает
 * СВОЙ хеш того же тика в момент выпуска пакета (HashLedger.record) и сверяет.
 *
 * ХОСТ — ЭТАЛОН (решение владельца, design gate 160): при расхождении хост
 * шлёт `desync{to}` и реплей с нуля, гость пересобирает Sim по журналу
 * (driver.reset). Хеш — ЗАПАЗДЫВАЮЩИЙ детектор (hash.ts): равный хеш означает
 * «снапшоты этого тика равны», а не «внутренние состояния синхронны»; лечится
 * любое расхождение одинаково.
 *
 * ВХОД НЕДОВЕРЕННЫЙ: `h` гостя уже проверена декодером (8 hex); тик — u32.
 * Вердикт 'unknown' — тик не чекпоинтный или хеш хоста на него не записан
 * (гость спешит или хост перезапустился): без последствий, следующий чекпоинт
 * скажет.
 */
import { HASH_EVERY_TICKS } from './protocol';

/** Тик чекпоинта: положительный и кратный HASH_EVERY_TICKS. */
export function isCheckpointTick(tick: number): boolean {
  return Number.isInteger(tick) && tick > 0 && tick % HASH_EVERY_TICKS === 0;
}

export type HashVerdict = 'match' | 'mismatch' | 'unknown';

/** Журнал хешей хоста: tick → h, только чекпоинтные тики; глубина не ограничена (≤ 360 на Рейд). */
export class HashLedger {
  private readonly hashes = new Map<number, string>();

  /** Записать хеш хоста на тике (не чекпоинтный тик игнорируется). */
  record(tick: number, hash: string): void {
    if (isCheckpointTick(tick)) this.hashes.set(tick, hash);
  }

  /** Хеш хоста на тике или undefined. */
  at(tick: number): string | undefined {
    return this.hashes.get(tick);
  }

  /** Сверить хеш гостя: match/mismatch — записан; unknown — нечего сверять. */
  compare(tick: number, hash: string): HashVerdict {
    const own = this.hashes.get(tick);
    if (own === undefined) return 'unknown';
    return own === hash ? 'match' : 'mismatch';
  }

  /** Журнал целиком (смоук сверяет хеши хоста с гостями); только чтение. */
  entries(): ReadonlyMap<number, string> {
    return this.hashes;
  }

  get size(): number {
    return this.hashes.size;
  }
}
