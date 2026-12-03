/**
 * Barrel net-слоя (SUMWOLF-158 → SUMWOLF-160): контур lockstep v0.4 и комната
 * по WebSocket. Контракты сингл-пути (sink.ts, gate.ts) и транспортный контракт
 * (transport.ts) импортируются напрямую — они объявлены раньше и в barrel
 * не входят. Среда слоя (WebSocket — ws-link.ts, BroadcastChannel —
 * local-room.ts, часы — clock.ts) в barrel есть: точка сборки и смоуки
 * передают её инъекцией; сами модули среды не читают.
 */
export {
  ANGLE_DELTA_MAX,
  COMMAND_KINDS,
  COMMAND_KIND_BY_CODE,
  COMMAND_KIND_CODES,
  COMMANDS_PER_SEAT_MAX,
  CONTROL_KEYS_MAX,
  CONTROL_TEXT_MAX,
  HASH_EVERY_TICKS,
  INPUT_DELAY_TICKS,
  INPUT_DELAY_TICKS_MAX,
  MSG_INPUT,
  MSG_TICK,
  NEUTRALIZATION,
  NODE_ID_MAX,
  PROTOCOL_VERSION,
  RAID_ID_MAX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SEED_MAX,
  TOKEN_LENGTH,
  decodeControl,
  encodeControl,
  inputDelayForRtt,
  isNodeId,
  isClassId,
  isRoomCode,
  isStateHash,
  isSquadSize,
  isToken,
  parseBoundedJson,
  type ControlMsg,
  type NodeId,
  type RejectReason,
  type RoomCode,
  type SeatNetState,
  type StartMsg,
  type Token,
} from './protocol';
export { decodeInput, decodeTickPacket, encodeInput, encodeTickPacket, isEncodableCommand, type InputMessage } from './codec';
export {
  CLOSE,
  FRAME_MAX,
  GUEST_ONLY_TYPES,
  HOST_ONLY_TYPES,
  RELAY_CLIENT_TYPES,
  RELAY_TO_HOST_TYPES,
  ROUTE_ALL,
  ROUTE_CONN,
  bytesOf,
  decodeFrame,
  decodeFrameMessage,
  decodeRelay,
  encodeFrame,
  encodeMsgFrame,
  encodeRelay,
  isSeatRoute,
  payloadKind,
  type CloseCode,
  type Frame,
  type RelayMsg,
  type WireMsg,
} from './ws-protocol';
export { createToken } from './token';
export { wallClock, type Clock } from './clock';
export { RELAY_FALLBACK_URL, RELAY_PATH, RELAY_PORT_LAN, defaultRelayUrl, isRelayUrl } from './relay-url';
export { BACKOFF_MS, DEAD_AFTER_MS, PING_EVERY_MS, WsLink, type WsLinkEvents, type WsLinkOptions, type WsLinkState } from './ws-link';
export { HashLedger, isCheckpointTick, type HashVerdict } from './checkpoint';
export {
  CATCH_UP_TICKS,
  DEFAULT_CLASS_ID,
  REBUILD_QUEUE_MAX,
  WsRoomGuest,
  WsRoomHost,
  guestInputDelay,
  type GuestNetState,
  type GuestReject,
  type HostNetState,
  type WsRoomGuestOptions,
  type WsRoomGuestStats,
  type WsRoomHostOptions,
  type WsRoomHostStats,
} from './ws-room';
export { HostHub, type HostHubOptions, type HostHubStats } from './hub';
export { LockstepDriver, type LockstepDriverOptions, type LockstepDriverStats, type TickableSim } from './driver';
export { LocalRoomGuest, LocalRoomHost, createRoomCode, type LocalRoomGuestStats, type LocalRoomOptions } from './local-room';
