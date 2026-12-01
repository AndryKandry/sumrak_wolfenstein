/**
 * Серверная сторона протокола комнаты (SUMWOLF-160, ADR-0007 п. 7–8): relay
 * разбирает кадр провода РОВНО теми же функциями и константами, что и клиент —
 * src/net/ws-protocol.ts и src/net/protocol.ts импортируются напрямую, без
 * копий (сборка — vite lib, build.mjs; дрейф констант между бандлом relay и
 * бандлом net ловит tests/net/protocol-v2-smoke.mjs, раздел D).
 *
 * ЧТО ЗДЕСЬ РЕШЕНО — классификация кадра по РОЛИ соединения. Relay игровой
 * логики не знает: тик-пакеты не разбирает (только первый байт типа), но
 * решает, кому кадр разрешён (security-аудит 158, C2/C4):
 *  - роль `new` — сокет без комнаты: только relay-сообщения create/host-claim/
 *    join/rejoin (и ping/leave); всё остальное — drop;
 *  - роль `host` — хост комнаты: бинарный MSG_TICK, управляющие из
 *    HOST_ONLY_TYPES, ping/leave; ввод, pick/pauseReq/hash, терминальные
 *    join/rejoin/leave — drop (их пишет только relay по сокету гостя);
 *  - роль `guest` — гость комнаты: бинарный MSG_INPUT, управляющие из
 *    GUEST_ONLY_TYPES, ping/leave; welcome/start/… — drop + счётчик.
 * Текстовый payload, который не разобрался ни одним декодером, — drop
 * (badText): до клиента не доходит ничего, что он сам не смог бы разобрать.
 *
 * ВХОД НЕДОВЕРЕННЫЙ: classifyFrame никогда не бросает; причина отбраковки —
 * ключ счётчика лога (log.ts), не текст из кадра.
 */
import { SQUAD_MAX } from '../../src/sim/types';
import {
  CONTROL_KEYS_MAX,
  CONTROL_TEXT_MAX,
  HASH_EVERY_TICKS,
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ControlMsg,
  type RejectReason,
} from '../../src/net/protocol';
import {
  CLOSE,
  FRAME_MAX,
  RELAY_CLIENT_TYPES,
  RELAY_TO_HOST_TYPES,
  ROUTE_ALL,
  ROUTE_CONN,
  decodeFrame,
  decodeFrameMessage,
  encodeMsgFrame,
  isGuestMsg,
  isHostMsg,
  isRelayClientMsg,
  isSeatRoute,
  payloadKind,
  type CloseCode,
  type Frame,
  type RelayMsg,
} from '../../src/net/ws-protocol';

/**
 * Константы, по которым бандл relay сверяется с бандлом net (смоук D): один
 * источник — src/net, здесь только реэкспорт. Новая константа в src/net, от
 * которой зависит relay, попадает сюда И в смоук.
 */
export const RELAY_PROTOCOL = Object.freeze({
  PROTOCOL_VERSION,
  CONTROL_TEXT_MAX,
  CONTROL_KEYS_MAX,
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
  HASH_EVERY_TICKS,
  SQUAD_MAX,
  FRAME_MAX,
  ROUTE_ALL,
  ROUTE_CONN,
  CLOSE,
});

/** Роль соединения: без комнаты, хост комнаты, гость комнаты. */
export type ConnRole = 'new' | 'host' | 'guest';

/** Разобранный вход: relay-сообщение (обрабатывает rooms.ts), управляющее (переносится), потоковое (переносится). */
export type Incoming =
  | { readonly kind: 'relay'; readonly msg: RelayMsg }
  | { readonly kind: 'control'; readonly msg: ControlMsg }
  | { readonly kind: 'tick' }
  | { readonly kind: 'input' };

/**
 * Причина отбраковки кадра — ключ счётчика лога. Первые шесть — классификация
 * по роли; rate — гостевой темп (limits.ts); noHost — некому переслать (комната
 * без хоста); noTarget — адресат не в комнате (устаревший welcome/replay хоста).
 */
export type DropReason = 'badFrame' | 'badType' | 'badText' | 'hostOnly' | 'guestOnly' | 'relayOnly' | 'rate' | 'noHost' | 'noTarget';

export type Classified =
  | { readonly ok: true; readonly incoming: Incoming; readonly route: number; readonly frame: Frame }
  | { readonly ok: false; readonly reason: DropReason };

/** Коды закрытия — те же, что у клиента (ws-protocol.ts). */
export { CLOSE };
export type { CloseCode };

const drop = (reason: DropReason): Classified => ({ ok: false, reason });

/**
 * Кадр провода → вход по роли. Любое нарушение — { ok: false, reason }, без
 * исключения. `frame` возвращается вместе с разобранным входом: потоковые
 * payload rooms.ts пересылает как есть (route-байт заменяет).
 */
export function classifyFrame(data: unknown, role: ConnRole): Classified {
  const frame = decodeFrame(data);
  if (frame === null) return drop('badFrame');
  const kind = payloadKind(frame.payload);
  if (kind === 'tick') {
    return role === 'host' ? { ok: true, incoming: { kind: 'tick' }, route: frame.route, frame } : drop('hostOnly');
  }
  if (kind === 'input') {
    return role === 'guest' ? { ok: true, incoming: { kind: 'input' }, route: frame.route, frame } : drop('guestOnly');
  }
  if (kind !== 'control') return drop('badType');
  const msg = decodeFrameMessage(frame.payload);
  if (msg === null) return drop('badText');
  const t = msg.t;
  // Формы, которые пишет только relay: клиенту их отправлять неоткуда.
  if (t === 'hello' || t === 'created' || t === 'pong') return drop('relayOnly');
  if (t === 'ping') return { ok: true, incoming: { kind: 'relay', msg }, route: frame.route, frame };
  if (t === 'leave') {
    // leave без from — «выхожу» (любая роль); с from — терминальная форма relay → хост.
    return 'from' in msg ? drop('relayOnly') : { ok: true, incoming: { kind: 'relay', msg }, route: frame.route, frame };
  }
  if (RELAY_CLIENT_TYPES.has(t) || RELAY_TO_HOST_TYPES.has(t)) {
    // create/host-claim/join/rejoin — только сокет без комнаты, и только
    // relay-форма: join/rejoin/leave с from — терминальные формы, клиент их не
    // пишет (это писал бы самозванец от имени другого сокета).
    if (!isRelayClientMsg(msg) || role !== 'new') return drop('relayOnly');
    return { ok: true, incoming: { kind: 'relay', msg }, route: frame.route, frame };
  }
  if (isHostMsg(msg)) {
    if (role !== 'host') return drop('hostOnly');
    if (frame.route === ROUTE_CONN && !('to' in msg)) return drop('badText');
    return { ok: true, incoming: { kind: 'control', msg }, route: frame.route, frame };
  }
  if (isGuestMsg(msg)) {
    if (role !== 'guest') return drop('guestOnly');
    return { ok: true, incoming: { kind: 'control', msg }, route: frame.route, frame };
  }
  return drop('badText');
}

/** Кадр всем (route 0) — relay → клиенты и хост → гости. */
export const broadcastFrame = (msg: ControlMsg): Uint8Array | null => encodeMsgFrame(ROUTE_ALL, msg);

/** Кадр адресно месту k. */
export const seatFrame = (seat: number, msg: ControlMsg): Uint8Array | null => (isSeatRoute(seat) ? encodeMsgFrame(seat, msg) : null);

/** Кадр адресно соединению `to` — handshake до места (welcome, reject, ответ на rejoin). */
export const connFrame = (msg: ControlMsg): Uint8Array | null => encodeMsgFrame(ROUTE_CONN, msg);

/** Кадр relay-сообщения в конкретный сокет (адресует сам rooms.ts; route формальный). */
export const relayFrame = (msg: RelayMsg): Uint8Array | null => encodeMsgFrame(ROUTE_ALL, msg);

/** reject{reason} соединению `to` от relay — форма хоста, версию кладёт relay. */
export const rejectFrame = (to: string, reason: RejectReason): Uint8Array | null =>
  connFrame({ t: 'reject', v: PROTOCOL_VERSION, to, reason });
