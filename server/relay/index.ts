/**
 * Точка входа relay (SUMWOLF-160, ADR-0007 п. 7): HTTP-сервер + WebSocketServer
 * (ws 8.23) и ядро комнат (rooms.ts). Сборка vite lib → server/relay/dist/relay.mjs,
 * запуск `node server/relay/dist/relay.mjs` (ENV — config.ts; деплой — server/deploy/).
 *
 * ЧТО ЗДЕСЬ РЕШЕНО:
 *  - Origin — ДО upgrade: без Origin, чужой или вне списка → 403, сокет
 *    закрывается без рукопожатия (браузер всегда шлёт Origin; не-браузерный
 *    клиент — смоук — ставит заголовок явно). Путь не RELAY_PATH → 404. Отказы
 *    логируются не чаще раза в минуту на ключ (log.ts ThrottledWarn).
 *  - АДРЕС КЛИЕНТА (security-аудит 160, HIGH-2): remoteAddress, а за
 *    доверенным прокси (RELAY_TRUSTED_PROXY) — последняя запись X-Forwarded-For
 *    (ip.ts); ключ лимитов — clientKey (IPv6 до /64, MEDIUM-5).
 *  - BACKPRESSURE (HIGH-1): в transport.send кадр не уходит, если неотправленного
 *    в сокет уже больше maxBufferedBytes (1 МиБ), и сокет закрывается 4001 'slow';
 *    то же в tick (rooms.ts) — медленный читатель не копит поток хоста в памяти.
 *    GET /healthz → 200 + снимок счётчиков (деплой-проверка), прочее → 404.
 *  - createRelayServer(config) — фабрика БЕЗ среды: точка входа main() читает
 *    ENV и ставит интервал tick; смоук вызывает фабрику с явным конфигом
 *    (port 0, origins, логгер-массив, фейковые часы) и гоняет tick(now) сам.
 *  - Сообщения сокета → core.frame; текстовые кадры (не бинарные) — сразу
 *    4002: протокол несёт только бинарные кадры (ws-protocol.ts), и клиент,
 *    который шлёт текст, — не наш клиент. maxPayload — в WebSocketServer:
 *    кадр длиннее FRAME_MAX закрывается ws-кадром 1009 до всякого разбора.
 *  - Сокет и core разделены интерфейсом ConnTransport (send/close/ping):
 *    смоук поднимает настоящий сервер, деплой — тот же код.
 *
 * Отключение: SIGTERM/SIGINT → close(): всем сокетам terminate, сервер
 * закрыть. systemd/Caddy — server/deploy/ (SUMWOLF-160, коммит 7).
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, TOKEN_LENGTH } from '../../src/net/protocol';
import { CLOSE } from '../../src/net/ws-protocol';
import { isOriginAllowed, loadConfig } from './config';
import { clientIp, clientKey } from './ip';
import type { RelayConfig } from './config';
import { TokenBucket } from './limits';
import { RelayRooms, type Conn, type ConnTransport, type RelayDeps } from './rooms';

export { RelayRooms, type Conn, type RelayDeps, type RelayStats, type ConnTransport } from './rooms';
export { loadConfig, DEFAULT_LIMITS, isOriginAllowed, type RelayConfig, type RelayLimits } from './config';
export { createLogger, type Logger, type LogLevel } from './log';
export { KeyedBuckets, KeyedCounts, TokenBucket } from './limits';
export { CLOSE, RELAY_PROTOCOL, classifyFrame, type ConnRole, type DropReason, type Incoming } from './protocol';
export { clientIp, clientKey, isIpAddress } from './ip';
export { RelayCounters, ThrottledWarn } from './log';

/** Запущенный relay — для точки входа и смоука. */
export interface RelayServer {
  /** Фактический порт (после listening; 0 в конфиге → эфемерный). */
  readonly port: number;
  /** ws://127.0.0.1:<port><path> — для смоука. */
  readonly url: string;
  /** Ядро комнат: tick(now), stats(), диагностика. */
  readonly core: RelayRooms;
  /** Резолвится, когда сервер слушает. */
  readonly listening: Promise<void>;
  /** Таймауты и статистика — точка входа зовёт по интервалу, смоук — фейковыми часами. */
  tick(now: number): void;
  /** Снимок состояния и счётчиков (healthz, смоук). */
  stats(): ReturnType<RelayRooms['stats']>;
  close(): Promise<void>;
}

/** Случайные источники relay: connId 8 байт hex (проходит isNodeId), код — 6 знаков алфавита, токен — 16 hex. */
export const cryptoDeps: RelayDeps = {
  newConnId: () => randomBytes(8).toString('hex'),
  newRoomCode: () => {
    const bytes = randomBytes(ROOM_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[(bytes[i] ?? 0) & 31];
    return code;
  },
  newToken: () => randomBytes(TOKEN_LENGTH / 2).toString('hex'),
};

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${String(status)} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function pathOf(url: string | undefined): string {
  if (url === undefined) return '/';
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

function onHttpRequest(core: RelayRooms, req: IncomingMessage, res: ServerResponse): void {
  if (pathOf(req.url) === '/healthz') {
    const body = JSON.stringify({ ok: true, ...core.stats() });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
    return;
  }
  res.writeHead(404, { 'content-length': '0' });
  res.end();
}

/** Собрать relay из конфига: фабрика без среды; listen — сразу, port — после listening. */
export function createRelayServer(config: RelayConfig): RelayServer {
  const core = new RelayRooms(config, cryptoDeps, config.logger, config.now());
  const server: Server = createServer((req, res) => onHttpRequest(core, req, res));
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.limits.maxPayload });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Адрес клиента: remoteAddress, а за доверенным прокси — X-Forwarded-For (ip.ts, HIGH-2).
    const ip = clientIp(req, config.trustedProxy);
    const now = config.now();
    if (pathOf(req.url) !== config.path) {
      core.refusedUpgrade('path', ip, now);
      refuse(socket, 404, 'Not Found');
      return;
    }
    if (!isOriginAllowed(req.headers.origin, config.origins, config.allowPrivateLan)) {
      core.refusedUpgrade('origin', ip, now);
      refuse(socket, 403, 'Forbidden');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, ip));
  });

  function attach(ws: WebSocket, ip: string): void {
    const now = config.now();
    let connRef: Conn | null = null;
    const transport: ConnTransport = {
      send: (data) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        // Backpressure (HIGH-1): медленный читатель копит поток хоста в памяти
        // релея — вместо этого сокет закрывается 4001 'slow'. Проверка ДО send:
        // после него буфер уже вырос бы ещё на кадр.
        if (ws.bufferedAmount + data.byteLength > config.limits.maxBufferedBytes) {
          if (connRef !== null) core.closeSlow(connRef, config.now());
          return;
        }
        ws.send(data);
      },
      close: (code, reason) => {
        if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
      },
      ping: () => {
        if (ws.readyState === WebSocket.OPEN) ws.ping();
      },
      bufferedBytes: () => ws.bufferedAmount,
    };
    const conn: Conn = {
      id: cryptoDeps.newConnId(),
      ip,
      key: clientKey(ip),
      transport,
      openedMs: now,
      frameBucket: new TokenBucket(config.limits.newFrameBurst, config.limits.newFramesPerSec, now), // роль new — ставит open()
      abuseStreak: 0,
      staleProbeAtMs: -1,
      role: 'new',
      room: null,
      seat: -1,
      handshaken: false,
      lastSeenMs: now,
      lastPingMs: now,
      joinWaitUntilMs: -1,
      closed: false,
    };
    connRef = conn;
    core.open(conn, now);
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        // Только бинарные кадры: текстовый кадр — не наш протокол (4002, сокет закрыт ядром).
        core.closeConn(conn, CLOSE.PROTOCOL, 'text frame', config.now());
        return;
      }
      core.frame(conn, data, config.now());
    });
    ws.on('pong', () => {
      conn.lastSeenMs = config.now();
    });
    ws.on('close', (code) => core.closed(conn, code, config.now()));
    ws.on('error', (error) => config.logger.debug('socket error', { conn: conn.id, error: error.name }));
  }

  const listening = new Promise<void>((resolveListening, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolveListening();
    });
  });

  const address = (): { port: number; host: string } => {
    const addr = server.address();
    if (addr === null || typeof addr === 'string') return { port: 0, host: '127.0.0.1' };
    return { port: addr.port, host: config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host };
  };

  return {
    get port() {
      return address().port;
    },
    get url() {
      const { port, host } = address();
      return `ws://${host}:${String(port)}${config.path}`;
    },
    core,
    listening,
    tick: (now) => core.tick(now),
    stats: () => core.stats(),
    close: () =>
      new Promise<void>((resolveClose, reject) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.close((error) => (error === undefined ? resolveClose() : reject(error)));
        server.closeAllConnections();
      }),
  };
}

/** Точка входа процесса: ENV → конфиг → relay; tick раз в секунду; SIGTERM/SIGINT — закрыть. */
function main(): void {
  const config = loadConfig(process.env);
  // Непойманное исключение в обработчике кадра роняло процесс молча (ре-аудит 160,
  // R3c): причина — в журнал, выход кодом 1 — systemd (Restart=on-failure)
  // перезапускает; комнаты при этом теряются, но релей не остаётся «живым трупом».
  process.on('uncaughtException', (error: Error) => {
    config.logger.error('uncaught exception — relay exits', { error: error.name, message: String(error.message).slice(0, 200) });
    process.exit(1);
  });
  process.on('unhandledRejection', (reason: unknown) => {
    config.logger.error('unhandled rejection — relay exits', { reason: reason instanceof Error ? reason.name : 'unknown' });
    process.exit(1);
  });
  const relay = createRelayServer(config);
  relay.listening.then(
    () => config.logger.info('relay listening', { port: relay.port, path: config.path, origins: config.origins.length, privateLan: config.allowPrivateLan, trustedProxy: config.trustedProxy.length > 0 }),
    (error) => {
      config.logger.error('relay failed to listen', { error: error.name });
      process.exit(1);
    },
  );
  const timer = setInterval(() => relay.tick(config.now()), 1000);
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    relay
      .close()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const entry = process.argv[1];
const isMain = entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url);
if (isMain) main();
