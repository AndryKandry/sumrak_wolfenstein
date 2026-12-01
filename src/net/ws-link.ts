/**
 * Соединение с relay (SUMWOLF-160, ADR-0007 п. 7): ЕДИНСТВЕННЫЙ файл src/net,
 * где есть WebSocket (eslint-гвард: WebSocket/fetch/XHR/EventSource в слое —
 * только здесь, BroadcastChannel — только local-room.ts). Комната (ws-room.ts)
 * знает отсюда только кадры и события сокета — какой у сокета класс, она не
 * знает, и в node её смоуки поднимают на настоящем relay.
 *
 * ЧТО ЗДЕСЬ РЕШЕНО:
 *  - КАДРЫ, НЕ СООБЩЕНИЯ: onFrame(route, payload) отдаёт разобранный
 *    decodeFrame (ws-protocol.ts) вид — JSON и бинарные payload разбирает
 *    комната. Единственное, что ссылка читает сама, — pong: префикс
 *    `{"t":"pong` байтами (кодировщик всегда ставит t первым), без второго
 *    JSON-разбора.
 *  - ВРЕМЯ — ТОЛЬКО Clock (clock.ts), НИКАКИХ ТАЙМЕРОВ: переподключение,
 *    keepalive и мёртвый сокет решает poll(), который зовёт точка сборки
 *    каждый кадр (и смоук — фейковыми часами). performance.now здесь
 *    запрещён гвардом, как и везде в слое кроме clock.ts.
 *  - ПЕРЕПОДКЛЮЧЕНИЕ: обрыв не по нашей воле → 'reconnecting' и попытки по
 *    ступеням 0.5 / 1 / 2 / 4 / 8 с (BACKOFF_MS, по Clock); после открытого
 *    сокета ступень сбрасывается. close() — по нашей воле: без попыток.
 *    Комната может закрыть ссылку ВНУТРИ onClose (kick 4005, supersede 4006,
 *    hostLost 4004, reject) — тогда переподключения не будет.
 *  - KEEPALIVE: тишина 5 с → ping{nonce} (relay-словарь), тишина 10 с — сокет
 *    мёртв: закрыть и идти в 'reconnecting'. rttMs — по pong с тем же nonce
 *    (−1 — пока не измерен); комната берёт его для inputDelayForRtt. Попытка
 *    соединения, не открывшаяся за те же 10 с (сервер «чёрная дыра» — браузер
 *    держал бы её минутами), закрывается и уходит в ту же лестницу (ревью 160).
 *  - ЛИМИТ: кадр длиннее FRAME_MAX не уходит (send → false), текстовые кадры
 *    сервера игнорируются (протокол бинарный), битый кадр (route вне набора,
 *    короче 2 байтов) — мимо комнаты.
 *
 * Вход недоверенный: всё, что пришло с сокета, — байты; decodeFrame строгий.
 */
import type { Clock } from './clock';
import { PROTOCOL_VERSION } from './protocol';
import { ROUTE_ALL, decodeFrame, encodeFrame, encodeMsgFrame, type WireMsg } from './ws-protocol';

/** Ступени переподключения, мс. */
export const BACKOFF_MS: readonly number[] = Object.freeze([500, 1000, 2000, 4000, 8000]);
/** Тишина сокета дольше этого — ping, мс. */
export const PING_EVERY_MS = 5000;
/** Тишина сокета дольше этого — сокет мёртв, мс. */
export const DEAD_AFTER_MS = 10000;
/** Префикс pong: кодировщик ставит t первым, пробелов нет. */
const PONG_PREFIX = '{"t":"pong';
const PONG_PREFIX_BYTES = new TextEncoder().encode(PONG_PREFIX);
const PONG_NONCE = /"nonce":(\d+)/;

export type WsLinkState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

/** События сокета — слушает комната (ws-room.ts). */
export interface WsLinkEvents {
  onOpen(): void;
  /** Код CLOSE (ws-protocol.ts) либо 1006/1000 от сокета. */
  onClose(code: number, reason: string): void;
  /** Кадр: route и payload (вид поверх полученных байтов). */
  onFrame(route: number, payload: Uint8Array): void;
}

export interface WsLinkOptions {
  /** ws://host:port/path — relay. */
  readonly url: string;
  readonly clock: Clock;
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.byteLength < prefix.byteLength) return false;
  for (let i = 0; i < prefix.byteLength; i++) if (bytes[i] !== prefix[i]) return false;
  return true;
}

export class WsLink {
  private readonly url: string;
  private readonly clock: Clock;
  /** Комната — единственный слушатель (attach); null — события некому получать. */
  private events: WsLinkEvents | null;
  private ws: WebSocket | null = null;
  private state: WsLinkState = 'idle';
  private attempt = 0;
  private reconnectAt = 0;
  /** Момент начала текущей попытки соединения (connecting) — потолок DEAD_AFTER_MS. */
  private connectAtMs = 0;
  private lastRxMs = 0;
  private lastPingMs = 0;
  private pingNonce = 0;
  private pingSentMs = 0;
  private rtt = -1;
  private deliberate = false;
  /** Число попыток соединения за жизнь ссылки — диагностика смоука. */
  attempts = 0;

  constructor(opts: WsLinkOptions, events?: WsLinkEvents) {
    this.url = opts.url;
    this.clock = opts.clock;
    this.events = events ?? null;
  }

  /** Подписать комнату (одну на ссылку); null — отписать (кадры и события дальше некому). */
  attach(events: WsLinkEvents | null): void {
    this.events = events;
  }

  get currentState(): WsLinkState {
    return this.state;
  }

  /** Последний измеренный RTT, мс; −1 — ещё не измерен. */
  get rttMs(): number {
    return this.rtt;
  }

  /** Открыть соединение (из idle/closed) — вручную; из reconnecting — poll() по ступени. */
  connect(): void {
    if (this.state === 'connecting' || this.state === 'open') return;
    this.open();
  }

  /**
   * Закрыть по нашей воле: без переподключения. Идемпотентно. Сокет не
   * отбрасывается сразу — его close-событие дойдёт до onClose (комната
   * отпускает ресурсы один раз); до события send/poll уже ничего не делают:
   * состояние closed.
   */
  close(code = 1000, reason = 'leave'): void {
    this.deliberate = true;
    this.state = 'closed';
    const ws = this.ws;
    if (ws !== null && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) ws.close(code, reason);
  }

  /** Отправить кадр; false — сокет не открыт или кадр длиннее FRAME_MAX (не ушёл). */
  send(route: number, payload: Uint8Array): boolean {
    const bytes = encodeFrame(route, payload);
    return bytes !== null && this.sendBytes(bytes);
  }

  /** Отправить relay- или управляющее сообщение; false — как у send(). */
  sendMsg(route: number, msg: WireMsg): boolean {
    const bytes = encodeMsgFrame(route, msg);
    return bytes !== null && this.sendBytes(bytes);
  }

  private sendBytes(bytes: Uint8Array<ArrayBuffer>): boolean {
    const ws = this.ws;
    if (ws === null || this.state !== 'open' || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(bytes);
    return true;
  }

  /**
   * Каждый кадр точки сборки: переподключение по ступени (Clock), keepalive,
   * мёртвый сокет. Между poll ничего не происходит — таймеров нет.
   */
  poll(): void {
    const now = this.clock.now();
    if (this.state === 'reconnecting') {
      if (now >= this.reconnectAt) this.open();
      return;
    }
    if (this.state === 'connecting') {
      // Попытка не открылась за DEAD_AFTER_MS: закрыть и идти по лестнице.
      if (now - this.connectAtMs >= DEAD_AFTER_MS) {
        this.deliberate = false;
        this.ws?.close();
        this.handleClose(4000, 'connect-timeout');
      }
      return;
    }
    if (this.state !== 'open' || this.ws === null) return;
    const silentMs = now - this.lastRxMs;
    if (silentMs >= DEAD_AFTER_MS) {
      // Мёртвый сокет: закрыть и идти в переподключение (handleClose увидит не-по-нашей-воле).
      this.deliberate = false;
      this.ws.close(4000, 'dead');
      this.handleClose(4000, 'dead');
      return;
    }
    if (silentMs >= PING_EVERY_MS && now - this.lastPingMs >= PING_EVERY_MS) {
      this.lastPingMs = now;
      this.pingNonce = (this.pingNonce + 1) & 0x7fff_ffff;
      this.pingSentMs = now;
      this.sendMsg(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: this.pingNonce });
    }
  }

  private open(): void {
    this.state = 'connecting';
    this.attempts++;
    this.deliberate = false;
    this.connectAtMs = this.clock.now();
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      // Невалидный URL или среда без WebSocket: попытка засчитана, дальше — по ступени.
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.state = 'open';
      this.attempt = 0;
      this.lastRxMs = this.clock.now();
      this.lastPingMs = this.clock.now();
      this.events?.onOpen();
    };
    ws.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
      if (this.ws !== ws || typeof event.data === 'string') return;
      const frame = decodeFrame(event.data);
      if (frame === null) return;
      const now = this.clock.now();
      this.lastRxMs = now;
      if (startsWith(frame.payload, PONG_PREFIX_BYTES)) this.onPong(frame.payload, now);
      this.events?.onFrame(frame.route, frame.payload);
    };
    ws.onclose = (event: CloseEvent) => {
      if (this.ws !== ws) return;
      this.handleClose(event.code, event.reason);
    };
    ws.onerror = () => undefined; // за error всегда следует close — обрабатываем там
  }

  /** pong{nonce} — тот же nonce, что у последнего ping: RTT = сейчас − отправка. */
  private onPong(payload: Uint8Array, now: number): void {
    const match = PONG_NONCE.exec(new TextDecoder().decode(payload));
    if (match === null || Number(match[1]) !== this.pingNonce) return;
    this.rtt = Math.max(0, now - this.pingSentMs);
  }

  private handleClose(code: number, reason: string): void {
    this.ws = null;
    const deliberate = this.deliberate;
    this.deliberate = false;
    this.events?.onClose(code, reason);
    if (deliberate || this.deliberate || this.state === 'closed') {
      // По нашей воле — здесь или комната закрыла ссылку внутри onClose.
      this.state = 'closed';
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.state = 'reconnecting';
    const step = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)] ?? 500;
    this.reconnectAt = this.clock.now() + step;
    this.attempt++;
  }
}
