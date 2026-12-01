/**
 * Локальный транспорт двух вкладок (SUMWOLF-158, ADR-0007 п. 7): комната на
 * BroadcastChannel с кодом комнаты, без relay (SUMWOLF-160). Хост — вкладка с
 * концентратором (hub.ts); гость — вкладка с драйвером (driver.ts). Контракт
 * Transport (transport.ts) у гостя; хост получает ввод через hub.onInput.
 *
 * КАНАЛЫ. Имя канала — адрес ПОЛУЧАТЕЛЯ: хост подписан на down (все вкладки
 * комнаты) и на up:<nodeId> каждого вошедшего гостя; всё, что приходит на
 * up-канал узла, комната относит к месту этого узла — КТО БЫ НИ ПУБЛИКОВАЛ.
 * BroadcastChannel отправителя не аутентифицирует: любая вкладка того же
 * происхождения может открыть чужое имя (смоук L делает это вкладкой «evil»).
 * Защита здесь — строгий декодер (битое отбрасывается до концентратора) и
 * проверка мест в hub (чужое место — отброшено); аутентификация отправителя —
 * вне рамок v0.4, вопрос relay (SUMWOLF-160), WS-сокет которого займёт то же
 * место 1:1 — отсюда имена каналов, а не рассылка «всем».
 *  - `sumwolf:room:<code>` (down): хост → все — тик-пакеты (Uint8Array) и
 *    управляющие JSON (welcome/reject/start/seat). Он же — вход гостей: гость
 *    публикует сюда join/leave, хост слушает (свои сообщения отправитель не
 *    получает — поэтому down годится и туда, и сюда).
 *  - `sumwolf:room:<code>:up:<nodeId>` (up): гость → хост — сообщения ввода
 *    (Uint8Array). Хост подписывается при join.
 *
 * Правила комнаты: `join.v ≠ PROTOCOL_VERSION` → reject{protocol} (в отказе —
 * версия ХОСТА; гость разбирает reject до сверки версии, иначе старый клиент
 * не увидит отказ — гейт SUMWOLF-158); места гостям 1..seats−1 по порядку
 * входа, нет мест → reject{full}; после start → reject{started}. Повторный
 * join известного узла — welcome с тем же местом и токеном. leave (или
 * disconnect узла) → место свободно, hub.disconnect(conn). pick и pauseReq
 * гостя — слушателям (onGuestPick, onPauseRequest); hash и rejoin здесь не
 * нужны — переподключение по журналу и сверка хешей у WS-комнаты (ws-room.ts).
 *
 * АВТОМАТ ГОСТЯ: welcome действует, пока место не назначено; start — один раз
 * за жизнь гостя; повторные до слушателей не доходят (security-аудит 158,
 * C3/C4). Код комнаты и nodeId — только алфавит/charset (isRoomCode, isNodeId):
 * оба входят в имена каналов с разделителем «:», иные знаки давали бы
 * коллизию каналов (C5/F5).
 *
 * Вход недоверенный: `string` → decodeControl (null — игнор), `Uint8Array` →
 * декод пакетов/ввода (null — игнор, битый ввод не роняет комнату), прочее
 * игнорируется. Свои сообщения вкладка не получает — это свойство
 * BroadcastChannel (проверено в node v26).
 *
 * BroadcastChannel и crypto — среда доставки и код комнаты, не время и не
 * случайность sim: eslint-гвард src/net их не запрещает, а performance.now
 * и таймеры здесь не нужны — тики назначает концентратор по Clock.
 */
import type { PlayerCommand } from '../sim/commands';
import { SQUAD_MAX, type PlayerId } from '../sim/types';
import { decodeInput, decodeTickPacket, encodeInput, encodeTickPacket } from './codec';
import type { HostHub } from './hub';
import { PROTOCOL_VERSION, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, decodeControl, encodeControl, isNodeId, isRoomCode, type ControlMsg, type NodeId } from './protocol';
import { createToken } from './token';
import type { TickPacket, Transport } from './transport';

/**
 * Код комнаты, алфавит и длина — protocol.ts (SUMWOLF-160: один формат кода
 * для обеих комнат, 6 знаков). Валидация — isRoomCode: код входит в имена
 * каналов с разделителями «:» и «:up:», и любой другой знак («:», NUL, LF,
 * TAB) склеил бы down-канал одной комнаты с up-каналом гостя другой
 * (security-аудит SUMWOLF-158, C5/F5: код «ABCD:up:victim»). nodeId —
 * isNodeId, по той же причине.
 */
const CHANNEL_PREFIX = 'sumwolf:room:';

/** Код комнаты: ROOM_CODE_LENGTH знаков, crypto.getRandomValues — без Math.random (гвард src/net). */
export function createRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[(bytes[i] ?? 0) & 31];
  return code;
}

/** Идентификатор узла (вкладки): 16 hex-знаков (проходит isNodeId); часть имени up-канала. */
function createNodeId(): NodeId {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b ?? 0).toString(16).padStart(2, '0')).join('');
}

const downName = (code: string): string => `${CHANNEL_PREFIX}${code}`;
const upName = (code: string, node: NodeId): string => `${CHANNEL_PREFIX}${code}:up:${node}`;

/** Идентификатор узла из опций — иначе случайный; неверный — ошибка сборки, исключение. */
function nodeIdOf(value: NodeId | undefined): NodeId {
  const nodeId = value ?? createNodeId();
  if (!isNodeId(nodeId)) throw new Error('LocalRoom: nodeId — 1..64 знака [A-Za-z0-9_-] (часть имени канала)');
  return nodeId;
}

/** Байты из structured clone: Uint8Array как есть, ArrayBuffer — view поверх. */
function bytesOf(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

export interface LocalRoomOptions {
  /** Код комнаты — тот же у хоста и гостей; создаёт хост (createRoomCode). */
  readonly roomCode: string;
  /** Идентификатор этой вкладки; по умолчанию случайный. Должен проходить isNodeId (1..64 знака [A-Za-z0-9_-]) — иначе исключение. */
  readonly nodeId?: NodeId;
}

interface Guest {
  readonly channel: BroadcastChannel;
  readonly conn: number;
  readonly seat: PlayerId;
  /** Токен rejoin места — в welcome; здесь только выдаётся (переподключение по журналу — WS-комната, ws-room.ts). */
  readonly token: string;
  /** Класс, выбранный гостем в лобби (pick); '' — ещё не выбран. */
  classId: string;
}

export class LocalRoomHost {
  private readonly code: string;
  private readonly nodeId: NodeId;
  private readonly hub: HostHub;
  private readonly seats: number;
  private readonly guests = new Map<NodeId, Guest>();
  private readonly takenSeats = new Set<PlayerId>();
  private readonly joinListeners: ((seat: PlayerId) => void)[] = [];
  private readonly leaveListeners: ((seat: PlayerId) => void)[] = [];
  private readonly pickListeners: ((seat: PlayerId, classId: string) => void)[] = [];
  private readonly pauseReqListeners: ((seat: PlayerId) => void)[] = [];
  private down: BroadcastChannel | null = null;
  private started = false;
  private nextConn = 1;

  constructor(opts: LocalRoomOptions & { readonly hub: HostHub; readonly seats: number }) {
    if (!isRoomCode(opts.roomCode)) throw new Error(`LocalRoomHost: код комнаты — ${ROOM_CODE_LENGTH} знаков алфавита ${ROOM_CODE_ALPHABET}`);
    if (opts.seats < 2 || opts.seats > SQUAD_MAX) throw new Error('LocalRoomHost: комната двух вкладок — Отряд из 2..SQUAD_MAX мест');
    this.code = opts.roomCode;
    this.nodeId = nodeIdOf(opts.nodeId);
    this.hub = opts.hub;
    this.seats = opts.seats;
    // Ретрансляция пакетов: слушатель один на всю жизнь комнаты, действует пока open().
    this.hub.onTickPacket((packet) => this.relay(packet));
  }

  /** Открыть комнату: слушать down (join/leave) и ретранслировать пакеты. */
  open(): void {
    if (this.down !== null) return;
    this.down = new BroadcastChannel(downName(this.code));
    this.down.onmessage = (event) => this.onDown(event.data);
  }

  /** Закрыть комнату: гостей отсоединить, каналы закрыть. Hub не dispose'ится — им владеет драйвер хоста. */
  close(): void {
    for (const node of [...this.guests.keys()]) this.removeGuest(node);
    this.down?.close();
    this.down = null;
    this.started = false;
  }

  /** Гость занял место (после welcome). */
  onGuestJoin(listener: (seat: PlayerId) => void): void {
    this.joinListeners.push(listener);
  }

  /** Гость ушёл (leave или отсоединён close()). */
  onGuestLeave(listener: (seat: PlayerId) => void): void {
    this.leaveListeners.push(listener);
  }

  /** Гость выбрал класс в лобби (pick) — до start. */
  onGuestPick(listener: (seat: PlayerId, classId: string) => void): void {
    this.pickListeners.push(listener);
  }

  /** Гость просит паузу (pauseReq) — решает хост (ADR-0007 п. 8). */
  onPauseRequest(listener: (seat: PlayerId) => void): void {
    this.pauseReqListeners.push(listener);
  }

  /** Класс места по выбору гостя (pick); '' — не выбран. Место 0 — класс хоста, не здесь. */
  classOf(seat: PlayerId): string {
    for (const guest of this.guests.values()) if (guest.seat === seat) return guest.classId;
    return '';
  }

  /** Управляющее сообщение всем (start — переводит комнату в «Рейд идёт»: новых гостей отвергаем). */
  sendControl(msg: ControlMsg): void {
    if (this.down === null) return;
    this.down.postMessage(encodeControl(msg));
    if (msg.t === 'start') this.started = true;
  }

  /** Пакет хоста → все: байты из журнала концентратора (тот же код, что в журнале). */
  private relay(packet: TickPacket): void {
    if (this.down === null) return;
    const bytes = this.hub.packetBytesAt(packet.tick) ?? encodeTickPacket(packet, this.seats);
    if (bytes !== null) this.down.postMessage(bytes);
  }

  private onDown(data: unknown): void {
    if (typeof data !== 'string') return; // бинарного на down гости не публикуют
    const msg = decodeControl(data);
    if (msg === null) return;
    switch (msg.t) {
      case 'join':
        this.onJoin(msg.from, msg.v);
        return;
      case 'leave': {
        const seat = this.removeGuest(msg.from);
        if (seat !== null) for (const listener of [...this.leaveListeners]) listener(seat);
        return;
      }
      case 'pick': {
        if (this.started) return; // состав входит в Sim один раз — при создании Рейда
        const guest = this.guests.get(msg.from);
        if (guest === undefined) return;
        guest.classId = msg.classId;
        for (const listener of [...this.pickListeners]) listener(guest.seat, msg.classId);
        return;
      }
      case 'pauseReq': {
        const seat = this.seatOf(msg.from);
        if (seat !== null) for (const listener of [...this.pauseReqListeners]) listener(seat);
        return;
      }
      default:
        return; // welcome/reject/start/seat/hash/rejoin — не для этой комнаты (hash и rejoin — WS-комната)
    }
  }

  private onJoin(node: NodeId, version: number): void {
    const down = this.down;
    if (down === null || node === this.nodeId) return;
    if (version !== PROTOCOL_VERSION) {
      down.postMessage(encodeControl({ t: 'reject', v: PROTOCOL_VERSION, to: node, reason: 'protocol' }));
      return;
    }
    const known = this.guests.get(node);
    if (known !== undefined) {
      down.postMessage(encodeControl({ t: 'welcome', v: PROTOCOL_VERSION, to: node, seat: known.seat, seats: this.seats, token: known.token }));
      return;
    }
    if (this.started) {
      down.postMessage(encodeControl({ t: 'reject', v: PROTOCOL_VERSION, to: node, reason: 'started' }));
      return;
    }
    const seat = this.freeSeat();
    if (seat === null) {
      down.postMessage(encodeControl({ t: 'reject', v: PROTOCOL_VERSION, to: node, reason: 'full' }));
      return;
    }
    const conn = this.nextConn++;
    const channel = new BroadcastChannel(upName(this.code, node));
    const guest: Guest = { channel, conn, seat, token: createToken(), classId: '' };
    channel.onmessage = (event) => {
      const bytes = bytesOf(event.data);
      if (bytes === null) return;
      const input = decodeInput(bytes, this.seats);
      if (input === null) return; // битый ввод игнорируется
      this.hub.onInput(conn, input.tick, input.commands);
    };
    this.guests.set(node, guest);
    this.takenSeats.add(seat);
    this.hub.connect(conn, [seat]);
    down.postMessage(encodeControl({ t: 'welcome', v: PROTOCOL_VERSION, to: node, seat, seats: this.seats, token: guest.token }));
    for (const listener of [...this.joinListeners]) listener(seat);
  }

  /** Место гостя по узлу; null — узла нет в комнате. */
  private seatOf(node: NodeId): PlayerId | null {
    return this.guests.get(node)?.seat ?? null;
  }

  /** Место 1..seats−1 по порядку входа; null — свободных нет. */
  private freeSeat(): PlayerId | null {
    for (let seat = 1; seat < this.seats; seat++) {
      if (!this.takenSeats.has(seat as PlayerId)) return seat as PlayerId;
    }
    return null;
  }

  /** Убрать гостя: hub.disconnect, закрыть up-канал, освободить место. Возвращает место или null. */
  private removeGuest(node: NodeId): PlayerId | null {
    const guest = this.guests.get(node);
    if (guest === undefined) return null;
    this.guests.delete(node);
    this.takenSeats.delete(guest.seat);
    this.hub.disconnect(guest.conn);
    guest.channel.close();
    return guest.seat;
  }
}

/** Счётчики транспорта гостя — диагностика проводки, не gameplay. */
export interface LocalRoomGuestStats {
  /**
   * Сообщения ввода, которые не закодировались (некодируемая команда, место вне
   * Отряда): в канал не ушли. Драйвер такое отсеивает до отправки (driver.ts),
   * рост счётчика — ошибка сборки, а не ввод.
   */
  readonly undecodableInputs: number;
}

export class LocalRoomGuest implements Transport {
  private readonly code: string;
  private readonly nodeId: NodeId;
  private readonly packetListeners: ((packet: TickPacket) => void)[] = [];
  private readonly controlListeners: ((msg: ControlMsg) => void)[] = [];
  private down: BroadcastChannel | null = null;
  private up: BroadcastChannel | null = null;
  private joinedSeat: PlayerId | null = null;
  private squadSize = 0;
  private rejoinToken: string | null = null;
  /** start обработан — один раз за жизнь гостя; повтор до слушателей не доходит. */
  private started = false;
  private disposed = false;
  private undecodableInputs = 0;

  constructor(opts: LocalRoomOptions) {
    if (!isRoomCode(opts.roomCode)) throw new Error(`LocalRoomGuest: код комнаты — ${ROOM_CODE_LENGTH} знаков алфавита ${ROOM_CODE_ALPHABET}`);
    this.code = opts.roomCode;
    this.nodeId = nodeIdOf(opts.nodeId);
  }

  /** Идентификатор вкладки — адрес up-канала. */
  get id(): NodeId {
    return this.nodeId;
  }

  /** Место, выданное хостом (welcome); null — пока не в комнате. */
  get seat(): PlayerId | null {
    return this.joinedSeat;
  }

  /** Размер Отряда из welcome; 0 — пока не в комнате. */
  get seats(): number {
    return this.squadSize;
  }

  /** Токен rejoin места из welcome; null — пока не в комнате. */
  get token(): string | null {
    return this.rejoinToken;
  }

  /** Войти: слушать down, опубликовать join. Welcome/reject придут в onControl. */
  join(): void {
    if (this.down !== null || this.disposed) return;
    this.down = new BroadcastChannel(downName(this.code));
    this.down.onmessage = (event) => this.onDown(event.data);
    this.up = new BroadcastChannel(upName(this.code, this.nodeId));
    this.down.postMessage(encodeControl({ t: 'join', v: PROTOCOL_VERSION, from: this.nodeId }));
  }

  /**
   * Transport: ввод места → хосту (up-канал). До welcome — некуда: молча.
   * Не закодировалось — тоже не уходит, но НЕ молча: посчитано в stats
   * (гейт SUMWOLF-158: молчаливая потеря сообщения = место без уровней тика,
   * хост ждёт дедлайн — рывок у всех).
   */
  sendCommands(tick: number, commands: readonly PlayerCommand[]): void {
    if (this.up === null || this.joinedSeat === null) return;
    const bytes = encodeInput(tick, commands, this.squadSize);
    if (bytes === null) {
      this.undecodableInputs++;
      return;
    }
    this.up.postMessage(bytes);
  }

  /** Счётчики транспорта — снимок. */
  get stats(): LocalRoomGuestStats {
    return { undecodableInputs: this.undecodableInputs };
  }

  onTickPacket(listener: (packet: TickPacket) => void): void {
    this.packetListeners.push(listener);
  }

  /** Управляющие сообщения хоста, адресованные этой вкладке (или всем: start, seat). */
  onControl(listener: (msg: ControlMsg) => void): void {
    this.controlListeners.push(listener);
  }

  /** Выйти: leave хосту, каналы закрыть. Идемпотентно. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.down !== null && this.joinedSeat !== null) this.down.postMessage(encodeControl({ t: 'leave', v: PROTOCOL_VERSION, from: this.nodeId }));
    this.down?.close();
    this.up?.close();
    this.down = null;
    this.up = null;
    this.joinedSeat = null; // вне комнаты: места нет
    this.squadSize = 0;
    this.rejoinToken = null;
    this.packetListeners.length = 0;
    this.controlListeners.length = 0;
  }

  private onDown(data: unknown): void {
    if (this.disposed) return;
    if (typeof data === 'string') {
      const msg = decodeControl(data);
      if (msg === null) return;
      // reject — ДО сверки версии: хост другой версии кладёт в отказ СВОЮ версию,
      // и это единственное сообщение, которое старый клиент обязан увидеть; всё
      // прочее с чужой версией — не для этого протокола (гейт SUMWOLF-158).
      if (msg.t !== 'reject' && msg.v !== PROTOCOL_VERSION) return;
      // АВТОМАТ ГОСТЯ (security-аудит SUMWOLF-158, C3/C4). Кто пишет на down — тот
      // «хост» (bearer-модель BroadcastChannel), подменить welcome/start локально
      // нельзя; но окно сужено дёшево: место назначается ОДИН раз, start — один
      // раз за жизнь гостя. Повторные и «после назначения» welcome/start до
      // слушателей не доходят — иначе поддельный welcome{seat:0, seats:5} менял
      // состав, настоящие пакеты отвергались, а двойной start подписывал драйвер
      // дважды. Аутентификация хоста — требование к relay (SUMWOLF-160).
      switch (msg.t) {
        case 'welcome':
          if (msg.to !== this.nodeId || this.joinedSeat !== null) return;
          this.joinedSeat = msg.seat;
          this.squadSize = msg.seats;
          this.rejoinToken = msg.token;
          break;
        case 'reject':
          if (msg.to !== this.nodeId) return;
          break;
        case 'start':
          if (this.joinedSeat === null || this.started) return;
          this.started = true;
          break;
        case 'seat':
          if (this.joinedSeat === null) return;
          break;
        default:
          return; // чужие join/leave
      }
      for (const listener of [...this.controlListeners]) listener(msg);
      return;
    }
    if (this.joinedSeat === null) return;
    const bytes = bytesOf(data);
    if (bytes === null) return;
    const packet = decodeTickPacket(bytes, this.squadSize);
    if (packet === null) return; // битый пакет игнорируется
    for (const listener of [...this.packetListeners]) listener(packet);
  }
}
