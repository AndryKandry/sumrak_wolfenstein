/**
 * Конфигурация relay (SUMWOLF-160): среда читается ЗДЕСЬ и только здесь —
 * createRelayServer(config) (index.ts) среду не читает, поэтому тестируется
 * с явным конфигом и фейковыми часами.
 *
 * ENV (деплой — server/deploy/: systemd unit, env-пример, Caddyfile, README;
 * значения по умолчанию в скобках):
 *  - PORT (по умолчанию 8099 — порт ЛВС, тот же, что ждёт клиент в
 *    src/net/relay-url.ts; 0 — эфемерный порт для смоука), HOST (0.0.0.0;
 *    на VPS за Caddy ставят 127.0.0.1 — релей наружу не светится)
 *  - RELAY_PATH — путь upgrade, по умолчанию /relay (тот же, что у клиента);
 *    иное → 404 до разбора
 *  - ORIGINS — список origins через запятую (scheme://host[:port]); без Origin
 *    (не-браузерный клиент) и с чужим Origin → 403 ДО upgrade. Пустой ORIGINS —
 *    НЕ «разрешить всё»: без флага ЛВС ни один браузер не пройдёт, с флагом —
 *    только приватные адреса. Разрешить любой Origin нельзя: тогда чужая
 *    страница могла бы молча открывать сокеты к релею (CSWSH). Для интернета
 *    ORIGINS обязателен (см. server/deploy/relay.env.example)
 *  - RELAY_ALLOW_PRIVATE_LAN=1 — дополнительно пускать Origin с приватным
 *    адресом (10/8, 172.16/12, 192.168/16, 127/8, ::1, localhost, *.local):
 *    игра по локальной сети без домена
 *  - LOG_LEVEL — debug|info|warn|error (info); LOG_SECRET — hex-секрет
 *    bucket'ов IP в логах (иначе случайный на процесс)
 *  - RELAY_TRUSTED_PROXY — адрес обратного прокси (за Caddy на VPS —
 *    127.0.0.1): только с него читается X-Forwarded-For (последняя запись) —
 *    иначе лимиты «на IP» за прокси общие на всех (security-аудит 160, HIGH-2).
 *    Пусто (ЛВС, релей напрямую) — всегда remoteAddress. Подробности — ip.ts
 *  - Лимиты (числа с суффиксами, единицы в названиях) — см. RelayLimits; в проде
 *    их менять не нужно, переопределяются для смоука.
 *
 * IP клиента — req.socket.remoteAddress, а за доверенным прокси
 * (RELAY_TRUSTED_PROXY) — последняя запись X-Forwarded-For (ip.ts). Ключ
 * keyed-лимитов — clientKey(ip): IPv6 свёрнут до /64 (ротация адреса внутри
 * /64 не обходит лимиты), IPv4-mapped — до IPv4. Отказы по лимитам и Origin
 * логируются не строкой на событие, а не чаще раза в минуту на ключ +
 * счётчиком в минутной статистике (security-аудит 160, MEDIUM-4: 1490 warn
 * за 0.6 с глушат journald целиком, вплоть до security-событий).
 */
import { FRAME_MAX } from '../../src/net/ws-protocol';
import { isIpAddress } from './ip';
import { createLogger, newLogSecret, type Logger, type LogLevel } from './log';

/** Лимиты relay; значения по умолчанию — баланс «комната на 5 мест по интернету». */
export interface RelayLimits {
  /** Handshake: первый relay-кадр (create/join/rejoin/host-claim) должен прийти, мс. */
  readonly handshakeMs: number;
  /** Гость без welcome: хост молчит — гость закрывается 4001, хосту leave, мс. */
  readonly joinWaitMs: number;
  /** Тишина сокета дольше этого — ws.ping(), мс. */
  readonly pingEveryMs: number;
  /** Тишина сокета дольше этого — сокет мёртв, 4001, мс. */
  readonly deadAfterMs: number;
  /** Комната без хоста живёт столько, потом все гости 4004 и комната удаляется, мс. */
  readonly hostlessMs: number;
  /**
   * Место, чей сокет молчит дольше этого, — кандидат на выселение при
   * входе/rejoin в комнату (двухфазно: сначала probe-ping, выселение 4001
   * 'stale' только если pong не пришёл за staleProbeMs): больше keepalive
   * клиента (5 с) и меньше его dead-таймаута (10 с) — живой гость тише не
   * бывает (на WS-ping браузер отвечает и в скрытой вкладке), мёртвый к
   * моменту rejoin молчит 10 с.
   */
  readonly staleSeatMs: number;
  /** Probe-ping кандидату на выселение: без pong дольше этого — место свободно. */
  readonly staleProbeMs: number;
  /**
   * Посаженным сокетам в тишине relay шлёт WS-ping так часто (вместо pingEveryMs):
   * клиент шлёт свои кадры из rAF-кадра (скрытая вкладка, лобби, пауза хоста —
   * кадров нет), а транспортный pong браузер отвечает всегда — живое место не
   * выглядит молчащим дольше staleSeatMs.
   */
  readonly seatedPingEveryMs: number;
  /** Соединений с одного IP. */
  readonly maxConnsPerIp: number;
  /** Всего соединений. */
  readonly maxConns: number;
  /** Комнат с одного IP. */
  readonly maxRoomsPerIp: number;
  /** Всего комнат. */
  readonly maxRooms: number;
  /** join + rejoin + host-claim с одного IP в минуту (одно ведро). */
  readonly joinPerMinute: number;
  /** Кадры гостя: залп. */
  readonly guestFrameBurst: number;
  /** Кадры гостя: постоянно, в секунду. */
  readonly guestFramesPerSec: number;
  /** Кадры сокета без комнаты: залп и в секунду — handshake-кадров мало, флудер закрывается. */
  readonly newFrameBurst: number;
  readonly newFramesPerSec: number;
  /**
   * Кадры хоста: залп вмещает ОДНОВРЕМЕННЫЕ полные реплеи всем гостям — до
   * (SQUAD_MAX − 1) × 43 200 пакетов Рейда за 12 мин (ADR-0007 п. 7.1) = 172 800,
   * плюс управляющие; темп — 10× потока тиков на пятерых. Меньший залп (50 000)
   * закрывал хоста его же релеем после двух реплеев → hostless → цикл (ре-аудит
   * 160, R4). Память на токен не тратится — число только предел ведра.
   */
  readonly hostFrameBurst: number;
  readonly hostFramesPerSec: number;
  /** Подряд отброшенных по темпу кадров → сокет закрывается 4002 (флудер, а не игрок с рывком). */
  readonly frameAbuseStreak: number;
  /**
   * Неотправленного в сокет больше этого (ws.bufferedAmount) — сокет закрывается
   * 4001 'slow': гость, который не читает, иначе копит весь поток хоста в памяти
   * релея (security-аудит 160, HIGH-1: +106 МБ за 0.4 с двумя сокетами).
   */
  readonly maxBufferedBytes: number;
  /** Строка статистики — раз в столько мс. */
  readonly statsEveryMs: number;
  /** Вёдра join по IP простояли столько — удалить (tick). */
  readonly bucketIdleMs: number;
  /** WebSocket maxPayload: кадр больше закрывается ws-кадром 1009 до нас. */
  readonly maxPayload: number;
}

export const DEFAULT_LIMITS: RelayLimits = Object.freeze({
  handshakeMs: 5_000,
  joinWaitMs: 10_000,
  pingEveryMs: 15_000,
  deadAfterMs: 45_000,
  hostlessMs: 15_000,
  staleSeatMs: 8_000,
  staleProbeMs: 2_000,
  seatedPingEveryMs: 5_000,
  maxConnsPerIp: 10,
  maxConns: 200,
  maxRoomsPerIp: 4,
  maxRooms: 50,
  joinPerMinute: 10,
  guestFrameBurst: 600,
  guestFramesPerSec: 120,
  newFrameBurst: 30,
  newFramesPerSec: 30,
  hostFrameBurst: 200_000,
  hostFramesPerSec: 600,
  frameAbuseStreak: 50,
  maxBufferedBytes: 1 << 20,
  statsEveryMs: 60_000,
  bucketIdleMs: 120_000,
  maxPayload: FRAME_MAX,
});

export interface RelayConfig {
  readonly port: number;
  readonly host: string;
  readonly path: string;
  /** Разрешённые Origin точно (scheme://host[:port]). */
  readonly origins: readonly string[];
  readonly allowPrivateLan: boolean;
  /** Адрес доверенного обратного прокси ('' — нет): только с него читается X-Forwarded-For (ip.ts). */
  readonly trustedProxy: string;
  readonly logLevel: LogLevel;
  /** Секрет bucket'ов IP в логах (log.ts Redactor). */
  readonly logSecret: Uint8Array;
  readonly logger: Logger;
  readonly limits: RelayLimits;
  /** Часы процесса: события ставят метки через now(), tick(now) продвигает таймауты. */
  readonly now: () => number;
}


/** RELAY_TRUSTED_PROXY — адрес (IPv4/IPv6) или пусто; иное — ошибка старта. */
function parseProxy(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (value.length === 0) return '';
  if (!isIpAddress(value)) throw new Error(`relay: RELAY_TRUSTED_PROXY — адрес прокси (например 127.0.0.1), получено «${raw}»`);
  return value;
}

/**
 * Origin разрешён: точное совпадение с ORIGINS либо (флаг) приватный адрес.
 * Парсинг — URL: схема http/https, host — имя или IP в квадратных скобках для IPv6.
 */
export function isOriginAllowed(origin: string | undefined, origins: readonly string[], allowPrivateLan: boolean): boolean {
  if (origin === undefined || origin.length === 0 || origin.length > 256) return false;
  if (origins.includes(origin)) return true;
  if (!allowPrivateLan) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return isPrivateHost(url.hostname);
}

/** Приватный или локальный host: 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, localhost, *.local. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host === '[::1]' || host === '::1' || host.endsWith('.local')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4 === null) return false;
  const octets = v4.slice(1, 5).map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function parseNumber(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.length === 0) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`relay: ${name} — целое неотрицательное, получено «${raw}»`);
  return value;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.length === 0) return fallback;
  return raw === '1' || raw.toLowerCase() === 'true' || raw.toLowerCase() === 'yes';
}

function parseLevel(raw: string | undefined): LogLevel {
  const level = (raw ?? 'info').toLowerCase();
  if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') return level;
  throw new Error(`relay: LOG_LEVEL — debug|info|warn|error, получено «${raw}»`);
}

function parseSecret(raw: string | undefined): Uint8Array {
  if (raw === undefined || raw.length === 0) return newLogSecret();
  if (!/^[0-9a-fA-F]{32,128}$/.test(raw) || raw.length % 2 !== 0) throw new Error('relay: LOG_SECRET — чётное число hex-знаков, 32..128');
  return new Uint8Array(Buffer.from(raw, 'hex'));
}

function parsePath(raw: string | undefined): string {
  const path = raw ?? '/relay';
  if (!/^\/[A-Za-z0-9/_-]{0,32}$/.test(path)) throw new Error(`relay: RELAY_PATH — «/relay» или иной путь из [A-Za-z0-9/_-], получено «${raw}»`);
  return path;
}

/**
 * Конфиг из env (Node) с переопределениями (смоук: port 0, origins, logger,
 * now, лимиты). Ошибки — исключение при старте: неверный конфиг лучше, чем
 * молча неверные лимиты.
 */
export function loadConfig(env: Record<string, string | undefined>, overrides: Partial<RelayConfig> = {}): RelayConfig {
  const originsRaw = env['ORIGINS'] ?? '';
  const origins = originsRaw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const level = parseLevel(env['LOG_LEVEL']);
  const base: RelayConfig = {
    port: parseNumber('PORT', env['PORT'], 8099),
    host: env['HOST'] ?? '0.0.0.0',
    path: parsePath(env['RELAY_PATH']),
    origins,
    allowPrivateLan: parseBoolean(env['RELAY_ALLOW_PRIVATE_LAN'], false),
    trustedProxy: parseProxy(env['RELAY_TRUSTED_PROXY']),
    logLevel: level,
    logSecret: parseSecret(env['LOG_SECRET']),
    logger: createLogger(level),
    limits: DEFAULT_LIMITS,
    now: () => Date.now(),
  };
  // Логгер по умолчанию — stdout (systemd читает journal); переопределение — смоук.
  return { ...base, ...overrides, limits: { ...base.limits, ...(overrides.limits ?? {}) } };
}
