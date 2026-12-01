/**
 * Кадр провода и сообщения relay-комнаты (SUMWOLF-160, ADR-0007 п. 7–8): чистые
 * функции байты ↔ объекты, без DOM, времени и состояния — общий источник для
 * клиента (ws-link.ts, ws-room.ts) и relay (server/relay/protocol.ts импортирует
 * этот файл и protocol.ts через общую сборку; дрейф констант ловит смоук
 * tests/net/protocol-v2-smoke.mjs, раздел D).
 *
 * КАДР — один формат для всего, что идёт по WebSocket, и только бинарные кадры
 * (текстовые relay и клиент отбрасывают):
 *      u8 route · payload
 *  - route = ROUTE_ALL (0) — всем ОСТАЛЬНЫМ в комнате; хост → гости (тик-пакеты,
 *    start, seat, pause, resume). От гостя маршрут не читается: всё от гостя
 *    идёт хосту.
 *  - route = 1..SQUAD_MAX — месту k: соединению, которое relay видел посаженным
 *    на место k (welcome хоста несёт seat — relay запоминает seat → conn, это
 *    состояние маршрутизации, не игры). Адресат в самом сообщении — connId.
 *    Для ВВОДА (гость → хост, бинарный кадр без from) route-байт ставит relay
 *    по сокету отправителя и означает «от места k»: хост знает, какое
 *    подключение концентратора подаёт ввод (hub.ts сверяет адресата с местом);
 *    гость без места вводом не говорит — relay такой кадр роняет.
 *  - route = ROUTE_CONN (255) — соединению, названному в `to`: handshake до
 *    места (welcome, reject), ответ на rejoin нового соединения.
 *  - payload: MSG_INPUT/MSG_TICK (codec.ts) либо UTF-8 JSON управляющего
 *    или relay-сообщения. Лимит кадра целиком — FRAME_MAX (4096, с route-байтом):
 *   maxPayload у relay тот же, лишнее закрывается ws-кадром 1009 ещё до нас.
 *
 * ДВА СЛОВАРЯ, один JSON-поток — различаются по `t`, наборы не пересекаются:
 *  - RELAY-СООБЩЕНИЯ (RelayMsg) — клиент ↔ relay, до хоста не доходят
 *    (server/relay/rooms.ts переведёт join/rejoin/leave в терминальные формы):
 *      hello{to}            relay → клиент сразу после connect: твой connId
 *      create{seats}        хост → relay: комната на seats мест
 *      created{to,room,token}  relay → хост: код и ownership-токен (ответ и на
 *                           create, и на host-claim — одна форма)
 *      host-claim{room,token}  хост → relay после обрыва: вернуться хостом
 *      join{room}          гость → relay: войти
 *      rejoin{room,token,applied}  гость → relay: вернуться на место
 *      ping{nonce}/pong{nonce}    клиент → relay → клиент: RTT (WsLink.rttMs)
 *      leave{}             клиент → relay: выхожу (relay закрывает сокет 1000)
 *  - УПРАВЛЯЮЩИЕ (ControlMsg, protocol.ts) — хост ↔ гости; relay их переносит,
 *    переписывая `from` номером сокета отправителя, и роняет чужие роли:
 *    welcome/reject/start/seat/pause/resume/replay/desync/kick — только от
 *    хоста; pick/pauseReq/hash — только от гостя; join/rejoin/leave в
 *    терминальной форме — только от relay к хосту (сока гостя недостаточно:
 *    поле from у сообщения гостя relay подменяет).
 *
 * ВХОД НЕДОВЕРЕННЫЙ: decodeFrame/decodeRelay/decodeFrameMessage — null без
 * исключения на неверный тип, длину, route вне {0, 1..SQUAD_MAX, 255}, битый
 * UTF-8, чужой набор полей, границы (room — isRoomCode, token — isToken,
 * nonce — 0..2³¹−1, applied — −1 или u32). Кодировщик столь же строгий: кадр
 * длиннее FRAME_MAX или с неверным route не собирается (null), а не уходит.
 *
 * КОДЫ ЗАКРЫТИЯ (CLOSE) — relay закрывает, клиент разбирает (ws-link.ts →
 * ws-room.ts): 4001 handshake/join-wait/dead, 4002 версия или ошибка
 * протокола, 4003 лимит, 4004 хост пропал (hostLost), 4005 kick, 4006 место
 * занял вернувшийся клиент (supersede — прежний сокет этого места).
 */
import { SQUAD_MAX } from '../sim/types';
import {
  CONTROL_TEXT_MAX,
  MSG_INPUT,
  MSG_TICK,
  decodeControl,
  encodeControl,
  isNodeId,
  isRoomCode,
  isSquadSize,
  isToken,
  parseBoundedJson,
  type ControlMsg,
  type NodeId,
  type RoomCode,
  type Token,
} from './protocol';

/** Route: всем остальным в комнате. */
export const ROUTE_ALL = 0;
/** Route: соединению, названному в `to` (handshake до места). */
export const ROUTE_CONN = 255;
/** Лимит кадра целиком, с route-байтом; maxPayload relay тот же. */
export const FRAME_MAX = 4096;
/** Нонс ping/pong — u31, чтобы не зависеть от битого JSON-числа. */
const NONCE_MAX = 0x7fff_ffff;
const U32_MAX = 0xffff_ffff;
/** Первый байт JSON-payload — «{»: иначе это потоковое сообщение. */
const JSON_OPEN = 0x7b;

/** Коды закрытия сокета relay ↔ клиент. */
export const CLOSE = Object.freeze({
  /** Handshake не завершён за отведённое время, join-wait, мёртвый сокет. */
  HANDSHAKE: 4001,
  /** Чужая версия протокола или сообщение не по протоколу. */
  PROTOCOL: 4002,
  /** Лимит relay: соединений, комнат, темпа. */
  LIMIT: 4003,
  /** Хост комнаты пропал и не вернулся (hostLost). */
  HOST_LOST: 4004,
  /** Хост исключил место (kick). */
  KICKED: 4005,
  /** Место занял вернувшийся клиент (supersede). */
  SUPERSEDED: 4006,
});
export type CloseCode = (typeof CLOSE)[keyof typeof CLOSE];

/** Relay-сообщения: клиент ↔ relay (шапка модуля). */
export type RelayMsg =
  | { readonly t: 'hello'; readonly v: number; readonly to: NodeId }
  | { readonly t: 'create'; readonly v: number; readonly seats: number }
  | { readonly t: 'created'; readonly v: number; readonly to: NodeId; readonly room: RoomCode; readonly token: Token }
  | { readonly t: 'host-claim'; readonly v: number; readonly room: RoomCode; readonly token: Token }
  | { readonly t: 'join'; readonly v: number; readonly room: RoomCode }
  | { readonly t: 'rejoin'; readonly v: number; readonly room: RoomCode; readonly token: Token; readonly applied: number }
  | { readonly t: 'ping'; readonly v: number; readonly nonce: number }
  | { readonly t: 'pong'; readonly v: number; readonly nonce: number }
  | { readonly t: 'leave'; readonly v: number };

/** Всё, что может нести текстовый payload кадра. */
export type WireMsg = ControlMsg | RelayMsg;

/** Типы relay-сообщений, которые клиент шлёт relay (перехватываются, не перенаправляются). */
export const RELAY_CLIENT_TYPES: ReadonlySet<string> = new Set(['create', 'host-claim', 'join', 'rejoin', 'ping', 'leave']);
/** Управляющие типы, легитимные ТОЛЬКО от хоста. */
export const HOST_ONLY_TYPES: ReadonlySet<string> = new Set(['welcome', 'reject', 'start', 'seat', 'pause', 'resume', 'replay', 'desync', 'kick']);
/** Управляющие типы, легитимные ТОЛЬКО от гостя. */
export const GUEST_ONLY_TYPES: ReadonlySet<string> = new Set(['pick', 'pauseReq', 'hash']);
/** Управляющие типы, которые relay сам создаёт для хоста (from — сокет). */
export const RELAY_TO_HOST_TYPES: ReadonlySet<string> = new Set(['join', 'rejoin', 'leave']);

/** Сообщение — управляющее типа, легитимного только от хоста (наборы `t` словарей не пересекаются). */
export function isHostMsg(msg: WireMsg): msg is ControlMsg {
  return HOST_ONLY_TYPES.has(msg.t);
}
/** Сообщение — управляющее типа, легитимного только от гостя. */
export function isGuestMsg(msg: WireMsg): msg is ControlMsg {
  return GUEST_ONLY_TYPES.has(msg.t);
}
/** Сообщение — relay-форма клиента (create/host-claim/join/rejoin без from). */
export function isRelayClientMsg(msg: WireMsg): msg is RelayMsg {
  return RELAY_CLIENT_TYPES.has(msg.t) && !('from' in msg);
}

/** Место в route: 1..SQUAD_MAX. */
export function isSeatRoute(route: number): boolean {
  return Number.isInteger(route) && route >= 1 && route <= SQUAD_MAX;
}

function isRoute(route: unknown): boolean {
  return route === ROUTE_ALL || route === ROUTE_CONN || isSeatRoute(route as number);
}

function isNonce(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= NONCE_MAX;
}

function isApplied(value: unknown): value is number {
  return value === -1 || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= U32_MAX);
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8', { fatal: true });

/** Relay-сообщение → JSON-текст (отправитель доверяет своим данным). */
export function encodeRelay(msg: RelayMsg): string {
  return JSON.stringify(msg);
}

/**
 * JSON-текст → relay-сообщение или null. Лимиты общие с управляющими
 * (parseBoundedJson: ≤ CONTROL_TEXT_MAX знаков, ≤ CONTROL_KEYS_MAX ключей —
 * создано/rejoin по 5 полей); ровно поля своего типа; `room` — isRoomCode,
 * `token` — isToken, `to` — isNodeId, `seats` — 2..SQUAD_MAX (комната из
 * одного — не комната), `nonce` — u31, `applied` — −1 или u32. То, что не
 * прошло здесь, может оказаться управляющим — различает decodeFrameMessage.
 */
export function decodeRelay(text: string): RelayMsg | null {
  const parsed = parseBoundedJson(text);
  if (parsed === null) return null;
  const { rec, shape, v } = parsed;
  switch (rec['t']) {
    case 'hello':
      return shape === 't,to,v' && isNodeId(rec['to']) ? { t: 'hello', v, to: rec['to'] } : null;
    case 'create': {
      const seats = rec['seats'];
      return shape === 'seats,t,v' && isSquadSize(seats) && seats >= 2 ? { t: 'create', v, seats } : null;
    }
    case 'created': {
      const room = rec['room'];
      const token = rec['token'];
      return shape === 'room,t,to,token,v' && isNodeId(rec['to']) && isRoomCode(room) && isToken(token)
        ? { t: 'created', v, to: rec['to'], room, token }
        : null;
    }
    case 'host-claim': {
      const room = rec['room'];
      const token = rec['token'];
      return shape === 'room,t,token,v' && isRoomCode(room) && isToken(token) ? { t: 'host-claim', v, room, token } : null;
    }
    case 'join': {
      const room = rec['room'];
      return shape === 'room,t,v' && isRoomCode(room) ? { t: 'join', v, room } : null;
    }
    case 'rejoin': {
      const room = rec['room'];
      const token = rec['token'];
      const applied = rec['applied'];
      return shape === 'applied,room,t,token,v' && isRoomCode(room) && isToken(token) && isApplied(applied)
        ? { t: 'rejoin', v, room, token, applied }
        : null;
    }
    case 'ping':
      return shape === 'nonce,t,v' && isNonce(rec['nonce']) ? { t: 'ping', v, nonce: rec['nonce'] } : null;
    case 'pong':
      return shape === 'nonce,t,v' && isNonce(rec['nonce']) ? { t: 'pong', v, nonce: rec['nonce'] } : null;
    case 'leave':
      return shape === 't,v' ? { t: 'leave', v } : null;
    default:
      return null;
  }
}

/** Разобранный кадр: route и payload — вид поверх входных байтов, без копии. */
export interface Frame {
  readonly route: number;
  readonly payload: Uint8Array;
}

/** Байты из WebSocket/structured clone: Uint8Array как есть, ArrayBuffer — view поверх; иное — null. */
export function bytesOf(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

/** Собрать кадр: route + payload; null — неверный route или длиннее FRAME_MAX (не уходит). */
export function encodeFrame(route: number, payload: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (!isRoute(route) || !(payload instanceof Uint8Array) || payload.byteLength + 1 > FRAME_MAX) return null;
  const out = new Uint8Array(payload.byteLength + 1);
  out[0] = route;
  out.set(payload, 1);
  return out;
}

/**
 * JSON любого сообщения провода: relay-сообщение или управляющее. Типы join/
 * rejoin/leave есть в обоих словарях — различает поле (room у relay-формы,
 * from у терминальной), как и в декодере.
 */
function encodeWire(msg: WireMsg): string {
  switch (msg.t) {
    case 'hello':
    case 'create':
    case 'created':
    case 'host-claim':
    case 'ping':
    case 'pong':
      return encodeRelay(msg);
    case 'join':
    case 'rejoin':
      return 'room' in msg ? encodeRelay(msg) : encodeControl(msg);
    case 'leave':
      return 'from' in msg ? encodeControl(msg) : encodeRelay(msg);
    default:
      return encodeControl(msg);
  }
}

/** Собрать кадр с JSON-сообщением (управляющим или relay). */
export function encodeMsgFrame(route: number, msg: WireMsg): Uint8Array<ArrayBuffer> | null {
  return encodeFrame(route, ENCODER.encode(encodeWire(msg)));
}

/**
 * Разобрать кадр: route ∈ {0, 1..SQUAD_MAX, 255}, длиной 2..FRAME_MAX байтов
 * (route и хотя бы тип); иначе null. payload — подсмотр, копии нет.
 */
export function decodeFrame(data: unknown): Frame | null {
  const bytes = bytesOf(data);
  if (bytes === null || bytes.byteLength < 2 || bytes.byteLength > FRAME_MAX) return null;
  const route = bytes[0] ?? -1;
  if (!isRoute(route)) return null;
  return { route, payload: bytes.subarray(1) };
}

/** Вид payload по первому байту: 'control' (JSON), 'input', 'tick'; null — неизвестный тип. */
export function payloadKind(payload: Uint8Array): 'control' | 'input' | 'tick' | null {
  const first = payload[0];
  if (first === JSON_OPEN) return 'control';
  if (first === MSG_INPUT) return 'input';
  if (first === MSG_TICK) return 'tick';
  return null;
}

/**
 * JSON-payload кадра → relay-сообщение либо управляющее, либо null: payload
 * длиннее CONTROL_TEXT_MAX байтов — сразу null (байтов не меньше, чем знаков);
 * битый UTF-8 — null; набор полей — строго одного из словарей.
 */
export function decodeFrameMessage(payload: Uint8Array): WireMsg | null {
  if (!(payload instanceof Uint8Array) || payload.byteLength === 0 || payload.byteLength > CONTROL_TEXT_MAX) return null;
  let text: string;
  try {
    text = DECODER.decode(payload);
  } catch {
    return null;
  }
  return decodeRelay(text) ?? decodeControl(text);
}
