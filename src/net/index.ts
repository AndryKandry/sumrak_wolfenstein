/**
 * Barrel net-слоя (SUMWOLF-158): контур lockstep v0.4. Контракты сингл-пути
 * (sink.ts, gate.ts) и транспортный контракт (transport.ts) импортируются
 * напрямую — они объявлены раньше и в barrel не входят.
 */
export {
  ANGLE_DELTA_MAX,
  COMMAND_KINDS,
  COMMAND_KIND_BY_CODE,
  COMMAND_KIND_CODES,
  COMMANDS_PER_SEAT_MAX,
  CONTROL_KEYS_MAX,
  CONTROL_TEXT_MAX,
  INPUT_DELAY_TICKS,
  INPUT_DELAY_TICKS_MAX,
  MSG_INPUT,
  MSG_TICK,
  NEUTRALIZATION,
  NODE_ID_MAX,
  PROTOCOL_VERSION,
  RAID_ID_MAX,
  SEED_MAX,
  decodeControl,
  encodeControl,
  isNodeId,
  isSquadSize,
  type ControlMsg,
  type NodeId,
  type SeatNetState,
} from './protocol';
export { decodeInput, decodeTickPacket, encodeInput, encodeTickPacket, isEncodableCommand, type InputMessage } from './codec';
export { wallClock, type Clock } from './clock';
export { HostHub, type HostHubOptions, type HostHubStats } from './hub';
export { LockstepDriver, type LockstepDriverOptions, type LockstepDriverStats, type TickableSim } from './driver';
export { LocalRoomGuest, LocalRoomHost, createRoomCode, type LocalRoomGuestStats, type LocalRoomOptions } from './local-room';
