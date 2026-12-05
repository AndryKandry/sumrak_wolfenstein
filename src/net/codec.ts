/**
 * Кодек потоковых сообщений lockstep (ADR-0007 п. 7 «Формат»; SUMWOLF-158):
 * чистые функции байты ↔ объекты, без DOM, времени и состояния.
 *
 * СХЕМА, little-endian, первый байт — тип (protocol.ts):
 *  - тик-пакет (хост → все), MSG_TICK:
 *      u8 тип · u32le тик · u8 мест · u32le число команд · команды
 *  - сообщение ввода (место → хост), MSG_INPUT:
 *      u8 тип · u32le тик · u32le число команд · команды
 *  - команда: u8 playerId · u8 kind · payload
 *      move/strafe/turn — i8 dir (−1..1); trigger — u8 held (0|1); select — u8 slot (1..6);
 *      angleDelta — f64le delta (конечное, |delta| ≤ ANGLE_DELTA_MAX); use/fire/
 *      switch/special/scheme — 0 байт;
 *      pitchDelta/pitchSet — i16le единицы 1/256 (целое, |v| ≤ PITCH_DELTA_MAX;
 *      нецелое/неконечное — команда отбрасывается, ADR-0010 §Б; за ±192 сим
 *      зажимает — [К] ПР-2).
 *
 * ИНВАРИАНТЫ (смоук C проверяет):
 *  - ВХОД НЕДОВЕРЕННЫЙ: ПАКЕТ ОТВЕРГНУТ ЦЕЛИКОМ, БЕЗ ИСКЛЮЧЕНИЯ. Любое нарушение —
 *    длина, тип, чужое число мест, лимит 64 команды на место, playerId ≥ мест,
 *    dir вне −1..1, held вне 0..1, slot вне 1..6, delta не конечное или вне
 *    ±ANGLE_DELTA_MAX, неизвестный kind, лишний байт в хвосте — даёт null.
 *    Проверка границы — ДО чтения: DataView вне пределов бросил бы RangeError,
 *    а декодер не бросает никогда.
 *  - КОДИРОВЩИК СТОЛЬ ЖЕ СТРОГИЙ: то, что он не закодирует (null), декодер и не
 *    принял бы. Хост не выпускает пакет, который сам же отверг бы. Сим по обеим
 *    сторонам (ввод через hub, пакет через драйвер) видит только то, что прошло
 *    isEncodableCommand — граница delta здесь, а не в sim (ADR-0007 п. 7.1).
 *  - ЧИСЛА ПЕРЕНОСЯТСЯ КАК ЕСТЬ: delta — 8 байт IEEE-754, без квантования и
 *    округления (ADR-0007 п. 7); encode(decode(x)) побайтно равен x.
 *  - Адресат команды при кодировании — `playerId ?? 0` (PlayerCommand без поля
 *    ведёт оперативника 0, commands.ts); на проводе адресат есть у каждой команды.
 *  - View-безопасность: байты читаются через DataView(buffer, byteOffset,
 *    byteLength) — работаем и с подсмотром (subarray), и с целым буфером.
 */
import type { Command, PlayerCommand } from '../sim/commands';
import { SQUAD_MAX, type ArsenalSlot, type PlayerId } from '../sim/types';
import type { TickPacket } from './transport';
import { ANGLE_DELTA_MAX, COMMAND_KIND_BY_CODE, COMMAND_KIND_CODES, COMMANDS_PER_SEAT_MAX, MSG_INPUT, MSG_TICK, PITCH_DELTA_MAX, isSquadSize } from './protocol';

/** Заголовок тик-пакета: тип + тик + мест + число команд. */
const TICK_HEADER = 1 + 4 + 1 + 4;
/** Заголовок сообщения ввода: тип + тик + число команд. */
const INPUT_HEADER = 1 + 4 + 4;
/** Заголовок команды: адресат + вид. */
const COMMAND_HEADER = 1 + 1;
/** Наибольший u32, влезающий в поле тика/счётчика. */
const U32_MAX = 0xffff_ffff;

/** Декодированное сообщение ввода: тик и команды мест одного сообщения. */
export interface InputMessage {
  readonly tick: number;
  readonly commands: PlayerCommand[];
}

function isTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= U32_MAX;
}

function isSeat(value: unknown, seats: number): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < seats && value < SQUAD_MAX;
}

function isIntentDir(value: unknown): value is -1 | 0 | 1 {
  return value === -1 || value === 0 || value === 1;
}

/** Слот Арсенала 1..6 — та же граница, что isArsenalSlot в sim/arsenal.ts; здесь своя: net не тянет sim. */
function isArsenalSlot(value: unknown): value is ArsenalSlot {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

function isBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array;
}

/** Приращение угла за тик: конечное и в пределах ±ANGLE_DELTA_MAX (rad) — одна проверка для кодировщика и декодера. */
function isAngleDelta(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= ANGLE_DELTA_MAX;
}

/**
 * Единицы Наклона взгляда (SUMWOLF-300, ADR-0010 §Б): целое в i16-диапазоне —
 * одна проверка для кодировщика и декодера. Нецелое/NaN/±Infinity — false
 * (команда отбрасывается без исключения, шапка commands.ts).
 */
function isPitchUnits(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= PITCH_DELTA_MAX;
}

/** Размер payload команды по её виду; неизвестный вид (из сети без типов) — null. */
function payloadSize(kind: Command['kind']): number | null {
  switch (kind) {
    case 'move':
    case 'strafe':
    case 'turn':
    case 'trigger':
    case 'select':
      return 1;
    case 'angleDelta':
      return 8;
    case 'pitchDelta':
    case 'pitchSet':
      return 2;
    case 'use':
    case 'fire':
    case 'switch':
    case 'special':
    case 'scheme':
      return 0;
    default: {
      // Исчерпывающе: вид без ветки не компилируется (never) — как в sim.ts.
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

/**
 * Команда пригодна к кодированию для Отряда из `seats` мест: адресат в Отряде,
 * данные в границах (dir −1..1, held — boolean, slot 1..6, delta конечное и
 * |delta| ≤ ANGLE_DELTA_MAX), вид — из контракта. Эту же проверку проходит хост
 * (hub.ts) ДО сборки пакета и драйвер (driver.ts) ДО отправки ввода; декодер
 * пакетов применяет те же границы — sim доверяет только прошедшему её.
 */
export function isEncodableCommand(cmd: PlayerCommand, seats: number): boolean {
  if (cmd === null || typeof cmd !== 'object') return false;
  if (!isSeat(cmd.playerId ?? 0, seats)) return false;
  switch (cmd.kind) {
    case 'move':
    case 'strafe':
    case 'turn':
      return isIntentDir(cmd.dir);
    case 'trigger':
      return cmd.held === true || cmd.held === false;
    case 'select':
      return isArsenalSlot(cmd.slot);
    case 'angleDelta':
      return isAngleDelta(cmd.delta);
    case 'pitchDelta':
      return isPitchUnits(cmd.delta);
    case 'pitchSet':
      return isPitchUnits(cmd.pitch);
    case 'use':
    case 'fire':
    case 'switch':
    case 'special':
    case 'scheme':
      return true;
    default:
      // Объект без вида контракта — сбойная команда: не кодируется.
      return false;
  }
}

/**
 * Общий размер закодированных команд или null, если какая-то не кодируется или
 * превышен лимит на место. Счётчики по местам пишутся в `perSeat` (буфер вызывающего).
 */
function measureCommands(commands: readonly PlayerCommand[], seats: number, perSeat: Uint8Array): number | null {
  let total = 0;
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (cmd === undefined || !isEncodableCommand(cmd, seats)) return null;
    const size = payloadSize(cmd.kind);
    if (size === null) return null;
    const seat = cmd.playerId ?? 0;
    const count = (perSeat[seat] ?? 0) + 1;
    if (count > COMMANDS_PER_SEAT_MAX) return null;
    perSeat[seat] = count;
    total += COMMAND_HEADER + size;
  }
  return total;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function writeCommand(view: DataView, bytes: Uint8Array, offset: number, cmd: PlayerCommand): number {
  bytes[offset] = cmd.playerId ?? 0;
  bytes[offset + 1] = COMMAND_KIND_CODES[cmd.kind];
  let o = offset + COMMAND_HEADER;
  switch (cmd.kind) {
    case 'move':
    case 'strafe':
    case 'turn':
      view.setInt8(o, cmd.dir);
      return o + 1;
    case 'trigger':
      bytes[o] = cmd.held ? 1 : 0;
      return o + 1;
    case 'select':
      bytes[o] = cmd.slot;
      return o + 1;
    case 'angleDelta':
      view.setFloat64(o, cmd.delta, true);
      return o + 8;
    case 'pitchDelta':
      view.setInt16(o, cmd.delta, true);
      return o + 2;
    case 'pitchSet':
      view.setInt16(o, cmd.pitch, true);
      return o + 2;
    default:
      return o;
  }
}

/**
 * Прочитать одну команду с offset; null — неверные данные или выход за границы.
 * Адресат уже проверен вызывающим (bumpSeat: в Отряде и в лимите).
 */
function readCommand(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
): { cmd: PlayerCommand; next: number } | null {
  if (offset + COMMAND_HEADER > bytes.byteLength) return null;
  const seat = bytes[offset] ?? 255;
  const kind = COMMAND_KIND_BY_CODE[bytes[offset + 1] ?? -1];
  if (kind === undefined || seat >= SQUAD_MAX) return null;
  const playerId = seat as PlayerId;
  let o = offset + COMMAND_HEADER;
  switch (kind) {
    case 'move':
    case 'strafe':
    case 'turn': {
      if (o + 1 > bytes.byteLength) return null;
      const dir = view.getInt8(o);
      if (!isIntentDir(dir)) return null;
      return { cmd: { kind, dir, playerId }, next: o + 1 };
    }
    case 'trigger': {
      if (o + 1 > bytes.byteLength) return null;
      const held = bytes[o];
      if (held !== 0 && held !== 1) return null;
      return { cmd: { kind, held: held === 1, playerId }, next: o + 1 };
    }
    case 'select': {
      if (o + 1 > bytes.byteLength) return null;
      const slot = bytes[o];
      if (!isArsenalSlot(slot)) return null;
      return { cmd: { kind, slot, playerId }, next: o + 1 };
    }
    case 'angleDelta': {
      if (o + 8 > bytes.byteLength) return null;
      const delta = view.getFloat64(o, true);
      if (!isAngleDelta(delta)) return null; // не конечное или вне ±ANGLE_DELTA_MAX — пакет отвергнут
      return { cmd: { kind, delta, playerId }, next: o + 8 };
    }
    case 'pitchDelta':
    case 'pitchSet': {
      if (o + 2 > bytes.byteLength) return null;
      const units = view.getInt16(o, true);
      if (!isPitchUnits(units)) return null; // i16 не даёт нецелых — граница ±PITCH_DELTA_MAX
      return kind === 'pitchDelta'
        ? { cmd: { kind, delta: units, playerId }, next: o + 2 }
        : { cmd: { kind, pitch: units, playerId }, next: o + 2 };
    }
    default:
      return { cmd: { kind, playerId }, next: o };
  }
}

/** Счётчик команд по местам сообщения; null — лимит превышен или playerId вне Отряда. */
function bumpSeat(perSeat: Uint8Array, seat: number, seats: number): boolean {
  if (seat >= seats) return false;
  const count = (perSeat[seat] ?? 0) + 1;
  if (count > COMMANDS_PER_SEAT_MAX) return false;
  perSeat[seat] = count;
  return true;
}

/** Закодировать тик-пакет Отряда из `seats` мест; null — недопустимые данные (широко: см. шапку). */
export function encodeTickPacket(packet: TickPacket, seats: number): Uint8Array | null {
  if (!isSquadSize(seats) || packet === null || typeof packet !== 'object') return null;
  if (!isTick(packet.tick) || !Array.isArray(packet.commands)) return null;
  const perSeat = new Uint8Array(SQUAD_MAX);
  const body = measureCommands(packet.commands, seats, perSeat);
  if (body === null) return null;
  const out = new Uint8Array(TICK_HEADER + body);
  const view = viewOf(out);
  view.setUint8(0, MSG_TICK);
  view.setUint32(1, packet.tick, true);
  view.setUint8(5, seats);
  view.setUint32(6, packet.commands.length, true);
  let o = TICK_HEADER;
  for (let i = 0; i < packet.commands.length; i++) o = writeCommand(view, out, o, packet.commands[i] as PlayerCommand);
  return out;
}

/** Декодировать тик-пакет для Отряда из `seats` мест; null — любое нарушение, без исключения. */
export function decodeTickPacket(bytes: Uint8Array, seats: number): TickPacket | null {
  if (!isSquadSize(seats) || !isBytes(bytes) || bytes.byteLength < TICK_HEADER) return null;
  const view = viewOf(bytes);
  if (view.getUint8(0) !== MSG_TICK) return null;
  const tick = view.getUint32(1, true);
  if (view.getUint8(5) !== seats) return null;
  const count = view.getUint32(6, true);
  if (count > seats * COMMANDS_PER_SEAT_MAX) return null;
  const perSeat = new Uint8Array(SQUAD_MAX);
  const commands: PlayerCommand[] = [];
  let o = TICK_HEADER;
  for (let i = 0; i < count; i++) {
    if (o + COMMAND_HEADER > bytes.byteLength) return null;
    if (!bumpSeat(perSeat, bytes[o] ?? 255, seats)) return null;
    const read = readCommand(bytes, view, o);
    if (read === null) return null;
    commands.push(read.cmd);
    o = read.next;
  }
  if (o !== bytes.byteLength) return null; // хвост: лишние байты — пакет отвергнут
  return { tick, commands };
}

/** Закодировать сообщение ввода (все команды — одного тика, адресата ставит приёмник места). */
export function encodeInput(tick: number, commands: readonly PlayerCommand[], seats: number): Uint8Array | null {
  if (!isSquadSize(seats) || !isTick(tick) || !Array.isArray(commands)) return null;
  const perSeat = new Uint8Array(SQUAD_MAX);
  const body = measureCommands(commands, seats, perSeat);
  if (body === null) return null;
  const out = new Uint8Array(INPUT_HEADER + body);
  const view = viewOf(out);
  view.setUint8(0, MSG_INPUT);
  view.setUint32(1, tick, true);
  view.setUint32(5, commands.length, true);
  let o = INPUT_HEADER;
  for (let i = 0; i < commands.length; i++) o = writeCommand(view, out, o, commands[i] as PlayerCommand);
  return out;
}

/** Декодировать сообщение ввода; null — любое нарушение, без исключения. */
export function decodeInput(bytes: Uint8Array, seats: number): InputMessage | null {
  if (!isSquadSize(seats) || !isBytes(bytes) || bytes.byteLength < INPUT_HEADER) return null;
  const view = viewOf(bytes);
  if (view.getUint8(0) !== MSG_INPUT) return null;
  const tick = view.getUint32(1, true);
  const count = view.getUint32(5, true);
  if (count > seats * COMMANDS_PER_SEAT_MAX) return null;
  const perSeat = new Uint8Array(SQUAD_MAX);
  const commands: PlayerCommand[] = [];
  let o = INPUT_HEADER;
  for (let i = 0; i < count; i++) {
    if (o + COMMAND_HEADER > bytes.byteLength) return null;
    if (!bumpSeat(perSeat, bytes[o] ?? 255, seats)) return null;
    const read = readCommand(bytes, view, o);
    if (read === null) return null;
    commands.push(read.cmd);
    o = read.next;
  }
  if (o !== bytes.byteLength) return null;
  return { tick, commands };
}
