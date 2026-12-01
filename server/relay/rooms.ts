/**
 * Комнаты relay (SUMWOLF-160, ADR-0007 п. 7–8): состояние — ТОЛЬКО
 * маршрутизация. Relay не знает ни тиков, ни пакетов, ни состояния Рейда: он
 * знает, какой сокет — хост комнаты, какие сокеты в комнате и какой сокет
 * сидит на каком месте (посадку сообщает welcome хоста, проходя через relay).
 * Игровая логика — у хоста в браузере (ADR-0007 п. 7, «Почему» 2).
 *
 * СОЕДИНЕНИЕ (Conn) — роль + комната + место + метки времени:
 *  - `new`: сокет без комнаты. Первый relay-кадр (create/host-claim/join/
 *    rejoin) — за handshakeMs, иначе 4001. ping/leave разрешены всегда.
 *  - `host`: создал комнату или вернулся по ownership-токену (host-claim).
 *    Единственный, кому разрешены welcome/reject/start/seat/pause/resume/
 *    replay/desync/kick и тик-пакеты (protocol.ts). Пишет гостям адресно
 *    (route 1..SQUAD_MAX — месту, 255 — соединению из `to`) или всем (0).
 *  - `guest`: вошёл (join) или вернулся (rejoin). Место −1, пока хост не
 *    прислал welcome с местом; ждёт его joinWaitMs, иначе 4001 + leave хосту.
 *    Всё от гостя идёт только хосту; `from` relay ПЕРЕЗАПИСЫВАЕТ номером
 *    сокета (identity = сокет, security-аудит 158, C2) — поле гостя не читается.
 *
 * КОМНАТА (Room) — код (6 знаков), ownership-токен, размер Отряда (из create),
 * хост, сокеты, место → сокет. Хост отвалился — комната живёт hostlessMs и
 * ждёт host-claim; не дождалась — все гости 4004 (hostLost), комната удалена.
 * Пустая комната удаляется сразу.
 *
 * МЁРТВОЕ МЕСТО (ревью 160, HIGH; ре-ревью — двухфазно): сеть гостя умерла
 * «молча» — close-кадр до relay не дошёл, сокет держится до deadAfterMs (45 с),
 * а клиент сдаётся за 10 с (DEAD_AFTER_MS) и возвращается rejoin. В полную
 * комнату rejoin не влезал → reject{full} — гость изгнан, место занято призраком.
 * Теперь до проверки вместимости места с тишиной дольше staleSeatMs (8 с)
 * становятся кандидатами: им уходит probe-ping (транспортный WS-ping — браузер
 * отвечает pong и в скрытой вкладке, где rAF-кадра и клиентского ping нет), и
 * только если pong не пришёл за staleProbeMs (2 с) место выселяется при
 * следующем входе (4001 'stale', хосту leave). Пока кандидат под наблюдением,
 * лимит вместимости для входящего не применяется: вход ограничен join-wait 10 с,
 * ведром 10/мин/IP и maxConnsPerIp, а место всё равно решает хост (welcome или
 * reject{full}). Посаженным сокетам в тишине relay шлёт WS-ping каждые
 * seatedPingEveryMs (5 с), а не 15 — живое место не выглядит молчащим.
 *
 * ТАЙМАУТЫ (tick(now), время — фейковые часы смоука или Date.now процесса):
 * handshake 5 с; join-wait 10 с; тишина сокета 15 с → ws.ping(), 45 с → 4001;
 * hostless 15 с; статистика раз в минуту; вёдра join по IP вытесняются.
 *
 * ТЕМП КАДРОВ — ДЛЯ ВСЕХ РОЛЕЙ (security-аудит 160, MEDIUM-3): сокет без
 * комнаты 30/с (залп 30 — handshake-кадров мало), хост 600/с с залпом 50 000
 * (реплей Рейда с нуля — до 43 200 пакетов одним залпом), гость 120/с с залпом
 * 600. Подряд отброшенных по темпу кадров ≥ frameAbuseStreak → 4002: это
 * флудер, а не игрок с рывком. BACKPRESSURE (HIGH-1): неотправленного в сокет
 * (ws.bufferedAmount) больше maxBufferedBytes → 4001 'slow' — гость, который
 * не читает, иначе копит поток хоста в памяти релея.
 *
 * ЛИМИТЫ (limits.ts): ≤ 10 соединений с IP (Отряд за одним NAT + переподключения), ≤ 200 всего, ≤ 4 комнаты с IP,
 * ≤ 50 всего, гостей ≤ seats − 1 (место 0 — хост), join/rejoin/host-claim —
 * 10 в минуту с IP (одно ведро: перебор кода и флуд входами), кадр
 * ≤ FRAME_MAX — ws закрывает 1009 сам (maxPayload). «С IP» — по ключу
 * клиента (ip.ts clientKey: IPv6 свёрнут до /64); за доверенным прокси адрес
 * клиента — X-Forwarded-For (index.ts). Отказы под лимитом — через
 * ThrottledWarn (warn ≤ 1/мин на ключ) + счётчик ev_<событие> в минутной
 * строке: построчный warn под флудом глушит journald целиком (MEDIUM-4).
 *
 * SUPERSEDE (security-аудит 158, H1/H2, C4): welcome хоста сажает сокет на
 * место; если место занято другим живым сокетом, тот закрывается 4006 —
 * вернувшийся клиент (rejoin по токену) занимает место, прежнее соединение
 * (та же вкладка после обрыва, вторая вкладка) уходит. Один хост на комнату:
 * host-claim с верным токеном закрывает прежний сокет хоста тем же кодом.
 *
 * KICK: kick{seat} хоста доставляется месту, затем relay отвязывает сокет и
 * закрывает его 4005 — место свободно, сокет не задерживается, даже если
 * гость не закрылся сам. Хосту leave от исключённого не шлётся: он это место
 * уже забыл.
 *
 * ВХОД НЕДОВЕРЕННЫЙ: frame() ничего не бросает; всё, что не прошло
 * классификацию по роли, — drop + счётчик (log.ts), кадр до клиентов не доходит.
 */
import { PROTOCOL_VERSION, encodeControl, type ControlMsg } from '../../src/net/protocol';
import { ROUTE_ALL, ROUTE_CONN, decodeFrame, encodeFrame, isSeatRoute, type RelayMsg } from '../../src/net/ws-protocol';
import type { RelayConfig } from './config';
import { clientKey } from './ip';
import { RelayCounters, Redactor, ThrottledWarn, type Logger } from './log';
import { KeyedBuckets, KeyedCounts, TokenBucket } from './limits';
import { CLOSE, classifyFrame, connFrame, relayFrame, rejectFrame, type ConnRole } from './protocol';

/** Доставка сокету: index.ts оборачивает ws, смоук — настоящий сокет. */
export interface ConnTransport {
  /** Отправить; relay проверяет backpressure ДО вызова (bufferedBytes), не внутри. */
  send(data: Uint8Array): void;
  close(code: number, reason: string): void;
  ping(): void;
  /** Байт, ещё не отправленных в сокет (ws.bufferedAmount) — backpressure в tick. */
  bufferedBytes(): number;
}

/** Состояние соединения — только маршрутизация. */
export interface Conn {
  readonly id: string;
  /** Адрес сокета (или X-Forwarded-For за доверенным прокси) — только для лога (bucket). */
  readonly ip: string;
  /** Ключ клиента для keyed-лимитов (ip.ts clientKey) — соединения, комнаты, ведро join. */
  readonly key: string;
  readonly transport: ConnTransport;
  readonly openedMs: number;
  /** Кадры сокета: залп/темп по РОЛИ (new/host/guest) — ставит ядро в open() и при смене роли. */
  frameBucket: TokenBucket;
  /** Подряд отброшенных по темпу кадров; ≥ frameAbuseStreak → 4002. */
  abuseStreak: number;
  /** Момент probe-ping кандидату на выселение (мс); −1 — кандидат не под наблюдением. */
  staleProbeAtMs: number;
  role: ConnRole;
  room: Room | null;
  /** Место сокета по welcome хоста; NO_SEAT — не посажен (хост — 0). */
  seat: number;
  /** Первый relay-кадр пришёл — handshake завершён. */
  handshaken: boolean;
  lastSeenMs: number;
  lastPingMs: number;
  /** Ждёт welcome хоста до этого момента; −1 — не ждёт. */
  joinWaitUntilMs: number;
  closed: boolean;
}

export interface Room {
  readonly code: string;
  /** Для логов: r1, r2… — код в лог не пишется. */
  readonly alias: string;
  readonly seats: number;
  /** Ownership-токен хоста (в лог не пишется). */
  readonly ownerToken: string;
  /** Ключ клиента создателя — лимит комнат (ip.ts clientKey). */
  readonly ownerKey: string;
  readonly createdMs: number;
  host: Conn | null;
  /** С какого момента без хоста; −1 — хост есть. */
  hostlessSinceMs: number;
  readonly conns: Map<string, Conn>;
  /** Место → connId (посадка — из welcome хоста). */
  readonly seatOf: Map<number, string>;
}

/** Источники случайности — инъекция: прод и смоуки получают cryptoDeps (index.ts, node:crypto). */
export interface RelayDeps {
  readonly newConnId: () => string;
  readonly newRoomCode: () => string;
  readonly newToken: () => string;
}

/** Снимок состояния для точки входа и смоука — без побочных эффектов. */
export interface RelayStats {
  readonly conns: number;
  readonly rooms: number;
  /** Комнаты без хоста (ждут host-claim). */
  readonly hostless: number;
  /** Посаженных мест во всех комнатах (включая хостов). */
  readonly seated: number;
  /** Счётчики (log.ts RelayCounters.peek): отбраковки по причинам, закрытия по кодам, входы, пересылки. */
  readonly counters: Readonly<Record<string, string | number | boolean>>;
}

/** Причины reject, которые хост имеет право отправлять гостю (остальные — прерогатива relay, LOW-10). */
const HOST_REJECT_REASONS: ReadonlySet<string> = new Set(['protocol', 'full', 'started']);
const NO_SEAT = -1;
/** Обычное закрытие по leave клиента. */
const NORMAL_CLOSE = 1000;
const PAYLOAD_ENCODER = new TextEncoder();

export class RelayRooms {
  private readonly conns = new Map<string, Conn>();
  private readonly rooms = new Map<string, Room>();
  private readonly joinBuckets: KeyedBuckets;
  private readonly connsPerIp = new KeyedCounts();
  private readonly roomsPerIp = new KeyedCounts();
  private readonly counters = new RelayCounters();
  private readonly redactor: Redactor;
  private readonly throttle: ThrottledWarn;
  private readonly limits;
  private roomSeq = 0;
  private lastStatsMs: number;

  constructor(
    private readonly config: RelayConfig,
    private readonly deps: RelayDeps,
    private readonly logger: Logger,
    startMs: number,
  ) {
    this.limits = config.limits;
    this.redactor = new Redactor(config.logSecret);
    this.throttle = new ThrottledWarn(logger, this.limits.statsEveryMs);
    this.joinBuckets = new KeyedBuckets(this.limits.joinPerMinute, this.limits.joinPerMinute / 60, this.limits.bucketIdleMs);
    this.lastStatsMs = startMs;
  }

  /** Сокет открыт: лимиты на клиента и всего, hello с connId; лишний сокет закрывается 4003, не регистрируясь. */
  open(conn: Conn, now: number): void {
    const perKey = this.connsPerIp.get(conn.key);
    if (this.conns.size >= this.limits.maxConns || perKey >= this.limits.maxConnsPerIp) {
      this.counters.close(CLOSE.LIMIT);
      this.counters.event('refused_conn_limit');
      this.throttle.warn(`conn-limit:${conn.key}`, 'conn refused: limit', now, { ip: this.redactor.ip(conn.ip), conn: conn.id, conns: this.conns.size, perKey });
      conn.closed = true;
      conn.transport.close(CLOSE.LIMIT, 'limit');
      return;
    }
    conn.frameBucket = new TokenBucket(this.limits.newFrameBurst, this.limits.newFramesPerSec, now);
    conn.abuseStreak = 0;
    this.conns.set(conn.id, conn);
    this.connsPerIp.inc(conn.key);
    this.counters.opened++;
    this.logger.debug('conn open', { ip: this.redactor.ip(conn.ip), conn: conn.id });
    this.send(conn, relayFrame({ t: 'hello', v: PROTOCOL_VERSION, to: conn.id }));
  }

  /** Кадр от сокета: темп по роли → классификация → relay-сообщение или пересылка. Ничего не бросает. */
  frame(conn: Conn, data: unknown, now: number): void {
    if (conn.closed || !this.conns.has(conn.id)) return;
    conn.lastSeenMs = now;
    if (!conn.frameBucket.take(now)) {
      // Темп по роли (MEDIUM-3): одиночный рывок — drop; серия — флудер, сокет закрывается.
      this.counters.drop('rate');
      conn.abuseStreak++;
      if (conn.abuseStreak >= this.limits.frameAbuseStreak) {
        this.counters.event('closed_frame_abuse');
        this.closeByRelay(conn, CLOSE.PROTOCOL, 'frame-rate', now);
      }
      return;
    }
    conn.abuseStreak = 0;
    const classified = classifyFrame(data, conn.role);
    if (!classified.ok) {
      this.counters.drop(classified.reason);
      return;
    }
    const incoming = classified.incoming;
    switch (incoming.kind) {
      case 'relay':
        this.onRelayMsg(conn, incoming.msg, now);
        return;
      case 'tick':
        this.fromHost(conn, classified.route, data, null);
        return;
      case 'input':
        this.fromGuest(conn, data, null);
        return;
      case 'control':
        if (conn.role === 'host') this.fromHost(conn, classified.route, null, incoming.msg);
        else this.fromGuest(conn, null, incoming.msg);
        return;
      default:
        return;
    }
  }

  /** Сокет закрылся (своим кодом или удалённо): отвязать; хост ушёл — таймер hostless. Идемпотентно. */
  closed(conn: Conn, code: number, now: number): void {
    if (!this.conns.delete(conn.id)) return;
    conn.closed = true;
    this.counters.close(code);
    this.connsPerIp.dec(conn.key);
    this.logger.debug('conn closed', { conn: conn.id, code });
    this.detach(conn, code, now, true);
  }

  /** Таймауты и статистика; вызывается извне с «сейчас» (точка входа — интервал, смоук — фейковые часы). */
  tick(now: number): void {
    for (const conn of [...this.conns.values()]) {
      if (conn.closed) continue;
      if (conn.role === 'new' && !conn.handshaken && now - conn.openedMs >= this.limits.handshakeMs) {
        this.closeByRelay(conn, CLOSE.HANDSHAKE, 'handshake-timeout', now);
        continue;
      }
      if (conn.role === 'guest' && conn.seat === NO_SEAT && conn.joinWaitUntilMs >= 0 && now >= conn.joinWaitUntilMs) {
        // Хост не прислал welcome: гость уходит (detach пошлёт хосту leave), место не занято.
        this.closeByRelay(conn, CLOSE.HANDSHAKE, 'join-timeout', now);
        continue;
      }
      if (conn.transport.bufferedBytes() > this.limits.maxBufferedBytes) {
        // Медленный читатель (HIGH-1): неотправленное копится в памяти релея — сокет закрывается.
        this.closeSlow(conn, now);
        continue;
      }
      const silentMs = now - conn.lastSeenMs;
      if (silentMs >= this.limits.deadAfterMs) {
        this.closeByRelay(conn, CLOSE.HANDSHAKE, 'dead', now);
        continue;
      }
      // Посаженным — чаще: их клиентские кадры идут из rAF-кадра (скрытая вкладка,
      // лобби, пауза хоста — кадров нет), а транспортный pong браузер отвечает всегда.
      const pingEvery = conn.seat === NO_SEAT ? this.limits.pingEveryMs : this.limits.seatedPingEveryMs;
      if (silentMs >= pingEvery && now - conn.lastPingMs >= pingEvery) {
        conn.lastPingMs = now;
        conn.transport.ping();
      }
    }
    for (const room of [...this.rooms.values()]) {
      if (room.hostlessSinceMs >= 0 && now - room.hostlessSinceMs >= this.limits.hostlessMs) {
        this.logger.warn('room expired: host lost', { room: room.alias, guests: room.conns.size });
        for (const guest of [...room.conns.values()]) this.closeByRelay(guest, CLOSE.HOST_LOST, 'hostLost', now);
        if (this.rooms.has(room.code)) this.deleteRoom(room); // иначе удалил последний detach
      }
    }
    this.joinBuckets.evict(now);
    if (now - this.lastStatsMs >= this.limits.statsEveryMs) {
      this.lastStatsMs = now;
      this.logger.info('relay stats', { ...this.counters.take(), conns: this.conns.size, rooms: this.rooms.size });
    }
  }

  stats(): RelayStats {
    let hostless = 0;
    let seated = 0;
    for (const room of this.rooms.values()) {
      if (room.hostlessSinceMs >= 0) hostless++;
      seated += room.seatOf.size;
    }
    return { conns: this.conns.size, rooms: this.rooms.size, hostless, seated, counters: this.counters.peek() };
  }

  /** Токенов join-ведра клиента сейчас (смоук); ключ — clientKey(ip). */
  joinTokens(key: string, now: number): number {
    return this.joinBuckets.current(key, now);
  }

  /** Ключ клиента по адресу (ip.ts) — точка входа считает его для Conn.key; смоук — для ведра. */
  clientKey(ip: string): string {
    return clientKey(ip);
  }

  /** Отказ до upgrade (Origin/путь): счётчик + warn не чаще раза в минуту на ключ. */
  refusedUpgrade(kind: 'origin' | 'path', ip: string, now: number): void {
    this.counters.event(`refused_${kind}`);
    this.throttle.warn(`${kind}:${ip}`, `upgrade refused: ${kind}`, now, { ip: this.redactor.ip(ip) });
  }

  /** Сокет по connId (смоук/диагностика). */
  conn(id: string): Conn | undefined {
    return this.conns.get(id);
  }

  /** Bucket IP для логов точки входа (403 по Origin и т. п.). */
  ipBucket(ip: string): string {
    return this.redactor.ip(ip);
  }

  /** Сокет хоста комнаты (смоук/диагностика имитируют обрыв хоста). */
  hostOf(code: string): Conn | undefined {
    const room = this.rooms.get(code);
    return room?.host ?? undefined;
  }

  // ---------------------------------------------------------------- relay-сообщения клиента

  private onRelayMsg(conn: Conn, msg: RelayMsg, now: number): void {
    // Версия — на handshake-сообщениях (декодер пропускает любую целую, чтобы
    // отказ дошёл): чужая → reject{protocol} + 4002. ping/leave — без версии не бывает.
    if (msg.t !== 'ping' && msg.t !== 'leave' && msg.v !== PROTOCOL_VERSION) {
      this.send(conn, rejectFrame(conn.id, 'protocol'));
      this.closeByRelay(conn, CLOSE.PROTOCOL, 'version', now);
      return;
    }
    switch (msg.t) {
      case 'ping':
        this.send(conn, relayFrame({ t: 'pong', v: PROTOCOL_VERSION, nonce: msg.nonce }));
        return;
      case 'leave':
        this.closeByRelay(conn, NORMAL_CLOSE, 'leave', now);
        return;
      case 'create':
        this.onCreate(conn, msg, now);
        return;
      case 'host-claim':
        this.onHostClaim(conn, msg, now);
        return;
      case 'join':
        this.onJoin(conn, msg, now);
        return;
      case 'rejoin':
        this.onJoin(conn, msg, now);
        return;
      default:
        return;
    }
  }

  private onCreate(conn: Conn, msg: Extract<RelayMsg, { t: 'create' }>, now: number): void {
    if (!this.takeJoinToken(conn.key, now)) {
      this.send(conn, rejectFrame(conn.id, 'rate'));
      return;
    }
    if (this.roomsPerIp.get(conn.key) >= this.limits.maxRoomsPerIp || this.rooms.size >= this.limits.maxRooms) {
      this.counters.drop('rate');
      this.counters.event('refused_room_limit');
      this.throttle.warn(`room-limit:${conn.key}`, 'create refused: limit', now, { ip: this.redactor.ip(conn.ip), conn: conn.id, rooms: this.rooms.size });
      this.send(conn, rejectFrame(conn.id, 'rate'));
      return;
    }
    let code = this.deps.newRoomCode();
    for (let attempt = 0; attempt < 20 && this.rooms.has(code); attempt++) code = this.deps.newRoomCode();
    if (this.rooms.has(code)) {
      this.send(conn, rejectFrame(conn.id, 'rate'));
      return;
    }
    const room: Room = {
      code,
      alias: `r${++this.roomSeq}`,
      seats: msg.seats,
      ownerToken: this.deps.newToken(),
      ownerKey: conn.key,
      createdMs: now,
      host: conn,
      hostlessSinceMs: -1,
      conns: new Map(),
      seatOf: new Map(),
    };
    room.conns.set(conn.id, conn);
    room.seatOf.set(0, conn.id);
    this.rooms.set(code, room);
    this.roomsPerIp.inc(conn.key);
    conn.role = 'host';
    conn.frameBucket = new TokenBucket(this.limits.hostFrameBurst, this.limits.hostFramesPerSec, now);
    conn.room = room;
    conn.seat = 0;
    conn.handshaken = true;
    this.logger.info('room created', { room: room.alias, seats: room.seats, ip: this.redactor.ip(conn.ip) });
    this.send(conn, relayFrame({ t: 'created', v: PROTOCOL_VERSION, to: conn.id, room: room.code, token: room.ownerToken }));
  }

  private onHostClaim(conn: Conn, msg: Extract<RelayMsg, { t: 'host-claim' }>, now: number): void {
    if (!this.takeJoinToken(conn.key, now)) {
      this.send(conn, rejectFrame(conn.id, 'rate'));
      return;
    }
    const room = this.rooms.get(msg.room);
    // Неверный токен и несуществующая комната — один ответ: перебор кодов и
    // токенов не получает оракула «комната есть».
    if (room === undefined || room.ownerToken !== msg.token) {
      this.logger.debug('host-claim refused', { ip: this.redactor.ip(conn.ip), conn: conn.id });
      this.send(conn, rejectFrame(conn.id, 'noRoom'));
      return;
    }
    const previous = room.host;
    if (previous !== null && previous !== conn && !previous.closed) {
      // Один хост на комнату: прежний сокет хоста уходит (second tab, обрыв и возврат).
      this.unlink(previous);
      this.closeByRelay(previous, CLOSE.SUPERSEDED, 'superseded', now);
    }
    conn.role = 'host';
    conn.room = room;
    conn.seat = 0;
    conn.handshaken = true;
    conn.frameBucket = new TokenBucket(this.limits.hostFrameBurst, this.limits.hostFramesPerSec, now);
    room.host = conn;
    room.hostlessSinceMs = -1;
    room.conns.set(conn.id, conn);
    room.seatOf.set(0, conn.id);
    this.logger.info('host claimed', { room: room.alias, guests: room.conns.size - 1, wasHostless: previous === null });
    this.send(conn, relayFrame({ t: 'created', v: PROTOCOL_VERSION, to: conn.id, room: room.code, token: room.ownerToken }));
    // Гости без места — хосту заново: прежний хост мог не успеть их посадить.
    for (const guest of room.conns.values()) {
      if (guest === conn || guest.closed || guest.seat !== NO_SEAT) continue;
      guest.joinWaitUntilMs = now + this.limits.joinWaitMs;
      this.send(room.host, this.controlFrame({ t: 'join', v: PROTOCOL_VERSION, from: guest.id }));
    }
  }

  private onJoin(conn: Conn, msg: Extract<RelayMsg, { t: 'join' | 'rejoin' }>, now: number): void {
    if (!this.takeJoinToken(conn.key, now)) {
      this.send(conn, rejectFrame(conn.id, 'rate'));
      return;
    }
    const room = this.rooms.get(msg.room);
    if (room === undefined) {
      this.send(conn, rejectFrame(conn.id, 'noRoom'));
      return;
    }
    if (room.host === null || room.host.closed) {
      this.send(conn, rejectFrame(conn.id, 'noHost'));
      return;
    }
    // Мёртвые места — до проверки вместимости (ревью 160, HIGH, двухфазно): молчащему
    // дольше staleSeatMs сокету — probe-ping; выселяется без pong за staleProbeMs.
    // Пока кандидат под наблюдением (probed > 0), вместимость не блокирует вход:
    // живой кандидат ответит pong и останется, мёртвый будет выселен следующим же
    // входом, а место всё равно решает хост.
    const probed = this.evictStaleSeats(room, now);
    // Выселение могло закрыть и хоста (его буфер переполнился leave'ом — closeSlow):
    // комната удалена, room.host === null. Перепроверяем — иначе send(null) в
    // обработчике кадра уронил бы процесс релея (ре-аудит 160, R3c).
    if (room.host === null || room.host.closed || !this.rooms.has(room.code)) {
      this.counters.drop('noHost');
      this.send(conn, rejectFrame(conn.id, 'noHost'));
      return;
    }
    if (room.conns.size >= room.seats && probed === 0) {
      this.send(conn, rejectFrame(conn.id, 'full'));
      return;
    }
    conn.role = 'guest';
    conn.room = room;
    conn.seat = NO_SEAT;
    conn.handshaken = true;
    conn.joinWaitUntilMs = now + this.limits.joinWaitMs;
    conn.frameBucket = new TokenBucket(this.limits.guestFrameBurst, this.limits.guestFramesPerSec, now);
    room.conns.set(conn.id, conn);
    if (msg.t === 'rejoin') {
      this.counters.rejoins++;
      this.logger.debug('rejoin', { room: room.alias, conn: conn.id });
      this.send(room.host, this.controlFrame({ t: 'rejoin', v: PROTOCOL_VERSION, from: conn.id, token: msg.token, applied: msg.applied }));
    } else {
      this.counters.joins++;
      this.logger.debug('join', { room: room.alias, conn: conn.id });
      this.send(room.host, this.controlFrame({ t: 'join', v: PROTOCOL_VERSION, from: conn.id }));
    }
    this.counters.relayed++;
  }

  /** Ведро join на клиента (create/host-claim/join/rejoin — одно): перебор кода закрыт темпом. */
  private takeJoinToken(key: string, now: number): boolean {
    if (this.joinBuckets.take(key, now)) return true;
    this.counters.drop('rate');
    this.counters.event('join_rate_limited');
    this.throttle.warn(`join-rate:${key}`, 'join rate limited', now, { ip: this.redactor.ip(key) });
    return false;
  }

  // ---------------------------------------------------------------- пересылка

  /** От хоста: тик-пакет (байты как есть) либо управляющее (перекодируется под route). */
  private fromHost(conn: Conn, route: number, data: unknown, msg: ControlMsg | null): void {
    const room = conn.room;
    if (room === null || room.host !== conn) {
      this.counters.drop('noHost');
      return;
    }
    if (msg === null) {
      // Тик-пакет: route-байт поставил хост, payload relay не читает; адресно по `to` нельзя — to нет.
      if (route === ROUTE_ALL) this.broadcast(room, data as Uint8Array);
      else if (isSeatRoute(route)) this.toSeat(room, route, data as Uint8Array);
      else this.counters.drop('badText');
      return;
    }
    if (msg.t === 'welcome') {
      this.deliverWelcome(room, msg);
      return;
    }
    if (msg.t === 'kick') {
      this.deliverKick(room, msg);
      return;
    }
    if (msg.t === 'reject' && !HOST_REJECT_REASONS.has(msg.reason)) {
      // LOW-10: причины relay (noRoom/noHost/rate) хосту не принадлежат — иначе он
      // прикидывается relay перед гостем. Хост отказывает только по-своему.
      this.counters.drop('badText');
      return;
    }
    if (route === ROUTE_ALL) {
      this.broadcast(room, this.controlFrame(msg));
      return;
    }
    if (isSeatRoute(route)) {
      this.toSeat(room, route, this.controlFrame(msg, route));
      return;
    }
    if (route === ROUTE_CONN && 'to' in msg) {
      this.toConn(room.conns.get(msg.to) ?? null, connFrame(msg));
      return;
    }
    this.counters.drop('badText');
  }

  /**
   * От гостя: ввод (payload как есть, route-байт = МЕСТО ОТПРАВИТЕЛЯ по сокету —
   * хосту некому иначе доверять адресата: у бинарного кадра нет from; гость без
   * места вводом не говорит — drop) или pick/pauseReq/hash — с from = сокет.
   * Только хосту.
   */
  private fromGuest(conn: Conn, data: unknown, msg: ControlMsg | null): void {
    const host = conn.room?.host ?? null;
    if (host === null || host.closed) {
      this.counters.drop('noHost');
      return;
    }
    if (msg === null) {
      const frame = decodeFrame(data);
      if (frame === null || conn.seat === NO_SEAT) {
        this.counters.drop(frame === null ? 'badFrame' : 'noTarget');
        return;
      }
      const seated = encodeFrame(conn.seat, frame.payload);
      if (seated !== null) this.send(host, seated);
    } else {
      const out: ControlMsg = { ...msg, from: conn.id } as ControlMsg;
      this.send(host, this.controlFrame(out));
    }
    this.counters.relayed++;
  }

  private deliverWelcome(room: Room, msg: Extract<ControlMsg, { t: 'welcome' }>): void {
    const target = room.conns.get(msg.to) ?? null;
    // LOW-9: место — из Отряда комнаты (1..seats−1), адресат — гость, не сам хост
    // (иначе kick{seat} закрывал хоста).
    if (target === null || target.closed || target === room.host || !isSeatRoute(msg.seat) || msg.seat >= room.seats) {
      this.counters.drop('noTarget');
      return;
    }
    const now = this.config.now();
    const previousId = room.seatOf.get(msg.seat);
    const previous = previousId === undefined ? null : (room.conns.get(previousId) ?? null);
    if (previous !== null && previous !== target && !previous.closed) {
      // Supersede: место занял вернувшийся клиент — прежний сокет места уходит (4006).
      this.unlink(previous);
      this.closeByRelay(previous, CLOSE.SUPERSEDED, 'superseded', now);
    }
    this.send(target, connFrame(msg));
    if (target.closed) return; // send мог закрыть медленного читателя — мёртвой записи seatOf не оставляем
    target.seat = msg.seat;
    target.joinWaitUntilMs = -1;
    room.seatOf.set(msg.seat, target.id);
    this.counters.relayed++;
  }

  private deliverKick(room: Room, msg: Extract<ControlMsg, { t: 'kick' }>): void {
    const targetId = room.seatOf.get(msg.seat);
    const target = targetId === undefined ? null : (room.conns.get(targetId) ?? null);
    // Место 0 — сам хост: kick по нему закрывал бы сокет хоста, не запуская
    // hostless-таймер (unlink обнулял room) — комната висела (ревью 160, MEDIUM).
    if (msg.seat === 0 || target === null || target === room.host || target.closed) {
      this.counters.drop('noTarget');
      return;
    }
    const now = this.config.now();
    this.send(target, this.controlFrame(msg, msg.seat));
    this.logger.info('kick', { room: room.alias, seat: msg.seat });
    // Место свободно сейчас; хосту leave не шлём — он место уже забыл.
    this.unlink(target);
    this.closeByRelay(target, CLOSE.KICKED, 'kicked', now);
  }

  /** Всем местам комнаты, кроме хоста; гости без welcome (место −1) не получают. */
  private broadcast(room: Room, data: Uint8Array | null): void {
    if (data === null) {
      this.counters.drop('badText'); // кодировщик строгий: сообщение, которое не собралось, не уходит
      return;
    }
    for (const guest of [...room.conns.values()]) {
      // Копия: send может закрыть медленного читателя и удалить его из карты (HIGH-1).
      if (guest === room.host || guest.closed || guest.seat === NO_SEAT) continue;
      this.send(guest, data);
    }
    this.counters.relayed++;
  }

  private toSeat(room: Room, seat: number, data: Uint8Array | null): void {
    const id = room.seatOf.get(seat);
    this.toConn(id === undefined ? null : (room.conns.get(id) ?? null), data);
  }

  private toConn(target: Conn | null, data: Uint8Array | null): void {
    if (target === null || target.closed) {
      this.counters.drop('noTarget');
      return;
    }
    if (data !== null) this.send(target, data);
    this.counters.relayed++;
  }

  /** Управляющее → кадр (UTF-8 JSON, route). */
  private controlFrame(msg: ControlMsg, route: number = ROUTE_ALL): Uint8Array | null {
    return encodeFrame(route, PAYLOAD_ENCODER.encode(encodeControl(msg)));
  }

  // ---------------------------------------------------------------- жизненный цикл сокета

  /** Закрыть сокет по решению relay (точка входа — текстовый кадр): код клиенту, место и комната освобождаются сразу. */
  closeConn(conn: Conn, code: number, reason: string, now: number): void {
    this.closeByRelay(conn, code, reason, now);
  }

  /**
   * Медленный читатель (HIGH-1): сокет закрывается 4001 'slow' — и из send
     * (bufferedAmount + кадр > maxBufferedBytes), и из tick (буфер стоит без
     * новых кадров). Событие считается один раз здесь.
   */
  closeSlow(conn: Conn, now: number): void {
    this.counters.event('closed_slow');
    this.closeByRelay(conn, CLOSE.HANDSHAKE, 'slow', now);
  }

  /** Закрыть сокет по решению relay: код клиенту, место и комната освобождаются сразу. */
  private closeByRelay(conn: Conn, code: number, reason: string, now: number): void {
    if (conn.closed) return;
    conn.closed = true;
    conn.transport.close(code, reason);
    // Не ждём close-события сокета (оно придёт позже и будет проигнорировано).
    this.conns.delete(conn.id);
    this.counters.close(code);
    this.connsPerIp.dec(conn.key);
    this.logger.debug('conn closed by relay', { conn: conn.id, code, reason });
    this.detach(conn, code, now, true);
  }

  /** Только отвязать от комнаты, без последствий (supersede/kick вызывают закрытие сами). */
  private unlink(conn: Conn): void {
    const room = conn.room;
    if (room === null) return;
    conn.room = null;
    room.conns.delete(conn.id);
    if (conn.seat !== NO_SEAT && room.seatOf.get(conn.seat) === conn.id) room.seatOf.delete(conn.seat);
    conn.seat = NO_SEAT;
  }

  /**
   * Отвязать закрывшийся сокет и разобраться с комнатой: хост ушёл — таймер
   * hostless (гостям ничего: 4004 придёт по таймауту, host-claim может успеть);
   * гость ушёл — хосту leave; комната пуста — удалить.
   */
  private detach(conn: Conn, code: number, now: number, notifyHost: boolean): void {
    const room = conn.room;
    if (room === null) return;
    const host = room.host;
    this.unlink(conn);
    if (host === conn) {
      room.host = null;
      if (room.conns.size === 0) {
        this.deleteRoom(room);
        return;
      }
      room.hostlessSinceMs = now;
      this.logger.warn('host lost', { room: room.alias, guests: room.conns.size, code });
      return;
    }
    if (notifyHost && host !== null && !host.closed) {
      this.send(host, this.controlFrame({ t: 'leave', v: PROTOCOL_VERSION, from: conn.id }));
    }
    if (room.conns.size === 0) this.deleteRoom(room);
  }

  /**
   * Мёртвые места, двухфазно: молчащему дольше staleSeatMs сокету — probe-ping
   * (если в полёте уже есть WS-ping моложе staleProbeMs — он и есть probe), и
   * только если pong не пришёл за staleProbeMs — выселение при следующем входе
   * (4001 'stale', хосту leave — как при обрыве). Pong живого сокета обновляет
   * lastSeenMs и снимает наблюдение. Хост не трогается — его молчание ведёт к
   * hostless, не к выселению. Возвращает число кандидатов под наблюдением.
   */
  private evictStaleSeats(room: Room, now: number): number {
    let probed = 0;
    for (const conn of [...room.conns.values()]) {
      if (conn === room.host || conn.closed || conn.seat === NO_SEAT) continue;
      if (now - conn.lastSeenMs <= this.limits.staleSeatMs) {
        conn.staleProbeAtMs = -1; // ожил (pong/кадр) — наблюдение снято
        continue;
      }
      if (conn.staleProbeAtMs < 0) {
        conn.staleProbeAtMs = now - conn.lastPingMs < this.limits.staleProbeMs ? conn.lastPingMs : now;
        if (conn.staleProbeAtMs === now) conn.transport.ping();
        conn.lastPingMs = conn.staleProbeAtMs;
        this.counters.event('stale_probe');
        probed++;
        continue;
      }
      if (now - conn.staleProbeAtMs < this.limits.staleProbeMs) {
        probed++; // probe в полёте — ждём pong до staleProbeMs
        continue;
      }
      this.counters.event('evicted_stale');
      this.logger.info('stale seat evicted', { room: room.alias, seat: conn.seat, silentMs: now - conn.lastSeenMs });
      this.closeByRelay(conn, CLOSE.HANDSHAKE, 'stale', now);
    }
    return probed;
  }

  private deleteRoom(room: Room): void {
    // Идемпотентно (ре-аудит 160, R3b): вложенный detach (хост закрылся внутри
    // detach гостя) вызывал deleteRoom дважды — roomsPerIp декрементировался
    // дважды, лимит комнат обходился. Второй вызов — noop.
    if (!this.rooms.delete(room.code)) return;
    this.roomsPerIp.dec(room.ownerKey);
    this.logger.info('room deleted', { room: room.alias, ageMs: this.config.now() - room.createdMs });
  }

  private send(conn: Conn | null, data: Uint8Array | null): void {
    if (conn === null || data === null || conn.closed) return;
    conn.transport.send(data);
  }
}
