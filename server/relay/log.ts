/**
 * Лог и счётчики relay (SUMWOLF-160): одна строка JSON на событие, без
 * персональных данных и секретов.
 *
 * ЧТО НЕ ЛОГИРУЕТСЯ — инвариант (смоук relay-smoke раздел G читает строки
 * лога и ищет их): IP целиком, код комнаты, токены (ownership и rejoin),
 * содержимое кадров. Вместо них:
 *  - IP → bucket: HMAC-SHA256(secret, ip) обрезанный до 8 hex — один IP даёт
 *    один bucket в пределах процесса (или дольше, если LOG_SECRET задан),
 *    перебор по bucket невозможен без секрета; секрет — в памяти процесса;
 *  - комната → алиас r<N> по порядку создания; код знает только хост;
 *  - соединение → connId (случайный, relay его сам выдаёт — не идентифицирует
 *    машину);
 *  - причины отбраковки — ключами-счётчиками, не текстом кадра.
 *
 * Счётчики отбраковок, закрытий и отказов копятся и уходят ОДНОЙ строкой раз в
 * минуту (rooms.ts → tick), затем обнуляются: при флуде лог не растёт с числом
 * кадров (security-аудит 160, MEDIUM-4). Уровень — LOG_LEVEL (debug|info|warn|
 * error); debug-строки — жизненный цикл соединений (open/close с кодом), info —
 * комнаты и статы, warn — аномалии (хост пропал, лимиты; отказы под лимитом —
 * через ThrottledWarn: не чаще раза в минуту на ключ), error — только ошибки
 * сокетов.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { DropReason } from './protocol';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Поля строки лога: только примитивы — никаких объектов из кадров. */
export type Fields = Readonly<Record<string, string | number | boolean>>;

export interface Logger {
  debug(message: string, fields?: Fields): void;
  info(message: string, fields?: Fields): void;
  warn(message: string, fields?: Fields): void;
  error(message: string, fields?: Fields): void;
}

const LEVEL_ORDER: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** Логгер с приёмником строк: прод — console.log, смоук — массив. */
export function createLogger(level: LogLevel, sink: (line: string) => void = (line) => console.log(line)): Logger {
  const threshold = LEVEL_ORDER.indexOf(level);
  const write = (at: number, tag: LogLevel, message: string, fields?: Fields): void => {
    if (at < threshold) return;
    const record: Record<string, string | number | boolean> = { lvl: tag, msg: message, ...(fields ?? {}) };
    sink(JSON.stringify(record));
  };
  return {
    debug: (message, fields) => write(0, 'debug', message, fields),
    info: (message, fields) => write(1, 'info', message, fields),
    warn: (message, fields) => write(2, 'warn', message, fields),
    error: (message, fields) => write(3, 'error', message, fields),
  };
}

/** Логгер, который молчит (по умолчанию в конфиге, если сборка не передала свой). */
export const silentLogger: Logger = createLogger('error', () => undefined);

/**
 * Обезличиватель IP: bucket = первые 8 hex HMAC-SHA256(secret, ip). Секрет —
 * из конфига (LOG_SECRET или случайный на процесс); в лог не попадает никогда.
 */
export class Redactor {
  private readonly secret: Uint8Array;

  constructor(secret: Uint8Array) {
    this.secret = secret;
  }

  /** 8 hex-знаков; пустой ip (нет remoteAddress) — «unknown». */
  ip(ip: string): string {
    if (ip.length === 0) return 'unknown';
    return createHmac('sha256', this.secret).update(ip).digest('hex').slice(0, 8);
  }
}

/** Случайный секрет на процесс — когда LOG_SECRET не задан. */
export const newLogSecret = (): Uint8Array => new Uint8Array(randomBytes(32));

/** Счётчики relay: отбраковки по причинам, закрытия по кодам, входы/выходы, события отказов. */
export class RelayCounters {
  private readonly drops: Record<DropReason, number> = {
    badFrame: 0,
    badType: 0,
    badText: 0,
    hostOnly: 0,
    guestOnly: 0,
    relayOnly: 0,
    rate: 0,
    noHost: 0,
    noTarget: 0,
  };
  private readonly closed: Record<string, number> = {};
  /** Отказы и аномалии по ключам (conn_limit, origin, path, join_rate, abuse…) — в минутную строку. */
  private readonly events: Record<string, number> = {};
  opened = 0;
  joins = 0;
  rejoins = 0;
  /** Пересылаемые кадры: тик-пакеты, ввод, управляющие. */
  relayed = 0;

  drop(reason: DropReason): void {
    this.drops[reason]++;
  }

  /** Событие отказа/аномалии по имени (ключ строки статистики ev_<name>). */
  event(name: string): void {
    this.events[name] = (this.events[name] ?? 0) + 1;
  }

  close(code: number): void {
    const key = String(code);
    this.closed[key] = (this.closed[key] ?? 0) + 1;
  }

  /** Снимок целиком (смоук, /healthz) — без сброса. */
  peek(): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = { opened: this.opened, joins: this.joins, rejoins: this.rejoins, relayed: this.relayed };
    for (const [reason, count] of Object.entries(this.drops)) if (count > 0) out[reason] = count;
    for (const [name, count] of Object.entries(this.events)) if (count > 0) out[`ev_${name}`] = count;
    for (const [code, count] of Object.entries(this.closed)) if (count > 0) out[code] = count;
    return out;
  }

  /** Снимок для строки статистики (drop_<причина>, ev_<событие>, closed_<код>); затем — сброс (строка раз в минуту). */
  take(): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = { opened: this.opened, joins: this.joins, rejoins: this.rejoins, relayed: this.relayed };
    for (const [reason, count] of Object.entries(this.drops)) {
      if (count > 0) out[`drop_${reason}`] = count;
      this.drops[reason as DropReason] = 0;
    }
    for (const [name, count] of Object.entries(this.events)) {
      if (count > 0) out[`ev_${name}`] = count;
      this.events[name] = 0;
    }
    for (const [code, count] of Object.entries(this.closed)) {
      if (count > 0) out[`closed_${code}`] = count;
      this.closed[code] = 0;
    }
    this.opened = 0;
    this.joins = 0;
    this.rejoins = 0;
    this.relayed = 0;
    return out;
  }
}

/**
 * Предупреждения «не чаще раза в период на ключ» (security-аудит 160, MEDIUM-4):
 * отказ по лимиту соединений с одного адреса, rate-limit join, чужой Origin —
 * события, которые атакующий вызывает тысячами в секунду; построчный warn
 * глушит journald RateLimit'ом весь лог сервиса. Каждое событие считается
 * (RelayCounters.event), а в warn уходит первое за период на ключ —
 * оператор видит событие сразу, журнал не захлёбывается.
 */
export class ThrottledWarn {
  private readonly lastAt = new Map<string, number>();

  constructor(
    private readonly logger: Logger,
    private readonly periodMs: number,
  ) {}

  warn(key: string, message: string, now: number, fields?: Fields): boolean {
    const last = this.lastAt.get(key);
    if (last !== undefined && now - last < this.periodMs) return false;
    if (this.lastAt.size > 10_000) this.lastAt.clear(); // ключей мало (bucket + вид), но память — не бесконечная
    this.lastAt.set(key, now);
    this.logger.warn(message, fields);
    return true;
  }
}
