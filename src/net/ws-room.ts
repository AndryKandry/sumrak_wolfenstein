/**
 * Комната по WebSocket (SUMWOLF-160, ADR-0007 п. 7–8): WsRoomHost у хоста
 * (авторитет комнаты) и WsRoomGuest — Transport гостя. Сокет — только через
 * WsLink (ws-link.ts); relay между ними — труба (server/relay): identity
 * отправителя — сокет (`from` управляющих переписан relay, route-байт ввода
 * гостя = место отправителя), хост узнаётся по ownership-токену.
 *
 * ХОСТ (WsRoomHost) — правила комнаты поверх концентратора (hub.ts):
 *  - ЖИЗНЕННЫЙ ЦИКЛ: open() → link → `create{seats}` → `created{room, token}`
 *    (код и токен — точке сборки: показать код, сохранить токен в sessionStorage)
 *    → гости join → welcome{seat, seats, token места} (адресно) + hub.connect →
 *    лобби (pick) → startRaid(seed, raidId, squad, D): `start` всем, hub.start().
 *  - REJOIN ГОСТЯ: `rejoin{token, applied}` → место по токену → hub.connect
 *    новым подключением → welcome (relay закроет прежний сокет места 4006) →
 *    welcome + start + replay(applied + 1..emitted) + пакеты ОДНИМ синхронным
 *    залпом (одно соединение — порядок сохранён). applied вне 0..emitted (−1 —
 *    Sim нет, перезагрузка вкладки) → реплей с 0. Токен неизвестен → reject.
 *    Пауза хоста стоит — вслед за реплеем уходит `pause`: вернувшийся гость
 *    узнаёт, что кадр стоит по воле хоста.
 *  - ОБРЫВ ХОСТА: сокет упал не по нашей воле → hub.pause() (без сокета пакеты
 *    не выпускаются), onNetState('reconnecting'); link переподключается по
 *    ступеням → `host-claim{room, token}` → created → каждому месту start и
 *    replay последних CATCH_UP_TICKS пакетов (потерянные в полёте; драйверы
 *    гостей отбросят повторы) → resume. 4006 (другая вкладка заняла хост),
 *    4002 и host-claim → reject noRoom (комната умерла за hostless-окно) —
 *    терминальные: переподключения нет, onNetState говорит почему.
 *  - ПАУЗА — ТОЛЬКО ХОСТ (ADR-0007 п. 8): pause() → hub.pause + `pause` всем;
 *    resume() → hub.resume + `resume` всем. pauseReq гостя — событие
 *    onPauseRequest, решает UI хоста (debounce: не чаще раза в 5 с на место —
 *    MEDIUM-6). Пауза гостя — локальный оверлей.
 *  - ХЕШ: на тиках чекпоинта (checkpoint.ts) хост пишет СВОЙ хеш в журнал в
 *    момент выпуска пакета — hostHash() зовётся ПОСЛЕ драйвера хоста, поэтому
 *    драйвер хоста подписывается на hub.onTickPacket РАНЬШЕ комнаты (создайте
 *    комнату после драйвера). `hash` гостя → ledger.compare → mismatch →
 *    `desync{to}` + replay с 0 + пакеты: гость пересобирает Sim по журналу
 *    (хост — эталон). unknown — без последствий. Три расхождения подряд на
 *    место — авто-kick (DESYNC_KICK_STREAK): клиент стабильно расходится.
 *  - KICK: kick{seat} адресу + hub.disconnect + запись удалена; relay закроет
 *    сокет 4005.
 *  - leave (relay по закрытию сокета гостя): hub.disconnect; до start — запись
 *    удалена (место свободно), после — остаётся за токеном (rejoin).
 *
 * ГОСТЬ (WsRoomGuest, Transport) — автомат: idle → connecting → joined → inRaid
 * (↔ replaying) → reconnecting → …; kicked/superseded/rejected — терминальные.
 * join() → link → `join{room}` или, с токеном (sessionStorage точки сборки),
 * `rejoin{room, token, applied}`. Лобби: pick(classId) — класс своего места
 * (после welcome); в Рейде requestPause() — просьба о паузе (решает хост).
 * start → onStart(start, D): точка сборки
 * собирает Sim(seed, Рейд, squad[0], squad.slice(1)) и драйвер места; D =
 * max(start.inputDelayTicks, inputDelayForRtt(link.rttMs)) — гость знает свой
 * RTT, хосту он не нужен (инвариант maxAheadTicks ≥ D держит граница 4 < 8).
 * Повторный start после обрыва сокета игнорируется: Sim гостя цел, состав тот
 * же. desync → onRebuild(start) — точка сборки делает driver.reset с новым
 * Sim, дальше идёт replay с 0. replay{first,last} → replaying: sendCommands
 * подавлен (драйвер шлёт ввод тика N + D на каждом применённом пакете — в
 * реплее это опоздавший ввод), по пакету `last` → inRaid. Чекпоинт: после
 * применения пакета тика чекпоинта — `hash{tick, stateHash()}` хосту.
 * reject noHost/rate — временный: повтор по ступеням BACKOFF_MS из poll()
 * (relay не держит сокет), noRoom/full/started/protocol — терминальный.
 *
 * ВХОД НЕДОВЕРЕННЫЙ: кадры — через строгие декодеры (ws-protocol, codec);
 * чужие `to`, пакеты до места, ввод не с того места (route) или от
 * отключённого гостя, rejoin неизвестного токена — игнор или reject, без
 * исключения. Тик-пакет гостю — только с route 0 или его места.
 */
import type { PlayerCommand } from '../sim/commands';
import { DIFFICULTY_DEFAULT, SQUAD_MAX, type DifficultyId, type PlayerId } from '../sim/types';
import { HashLedger, isCheckpointTick } from './checkpoint';
import { decodeInput, decodeTickPacket, encodeInput, encodeTickPacket } from './codec';
import type { Clock } from './clock';
import type { HostHub } from './hub';
import {
  INPUT_DELAY_TICKS,
  INPUT_DELAY_TICKS_MAX,
  PROTOCOL_VERSION,
  inputDelayForRtt,
  type ControlMsg,
  type NodeId,
  type RoomCode,
  type SeatNetState,
  type StartMsg,
  type Token,
} from './protocol';
import { createToken } from './token';
import type { TickPacket, Transport } from './transport';
import { CLOSE, ROUTE_ALL, ROUTE_CONN, decodeFrameMessage, isSeatRoute, payloadKind, type RelayMsg, type WireMsg } from './ws-protocol';
import { BACKOFF_MS, type WsLink, type WsLinkEvents } from './ws-link';

/** После возврата хоста местам уходит реплей последних N пакетов — покрыть потерянные в полёте. */
export const CATCH_UP_TICKS = 16;
/** Класс места, если гость не выбрал (pick) до старта. */
export const DEFAULT_CLASS_ID = 'assault';
/**
 * pauseReq гостя — не чаще раза в этот интервал на место (security-аудит 160,
 * MEDIUM-6: вошедший гость штормил просьбами — экран паузы хоста 120 раз/с).
 */
export const PAUSE_REQ_MIN_INTERVAL_MS = 5000;
/**
 * Подряд пришедших расхождений хеша на место → авто-kick (MEDIUM-6: ложные
 * hash заставляли хост пересылать реплей с 0 каждый чекпоинт — аплинк и CPU).
 * Одно расхождение лечится реплеем; три подряд — клиент стабильно расходится.
 */
export const DESYNC_KICK_STREAK = 3;

/** Задержка ввода гостя: не меньше стартовой хоста и по своему RTT (граница драйвера). */
export function guestInputDelay(start: StartMsg, rttMs: number): number {
  return Math.min(INPUT_DELAY_TICKS_MAX, Math.max(start.inputDelayTicks, inputDelayForRtt(rttMs)));
}

function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SQUAD_MAX;
}

/** Relay-сообщение (hello/created/ping/pong/leave без from) — не для комнаты; исключение — created у хоста. */
function isRelayMsg(msg: WireMsg): msg is RelayMsg {
  const t = msg.t;
  return t === 'hello' || t === 'created' || t === 'ping' || t === 'pong' || (t === 'leave' && !('from' in msg));
}

// ============================================================================ ХОСТ

/** Запись о госте хоста: подключение концентратора, место, токен rejoin, класс. */
interface HostGuest {
  /** connId — адрес сокета (relay). */
  connId: NodeId;
  /** Номер подключения hub (connId → hub conn): > 0, уникален на жизнь записи. */
  readonly conn: number;
  seat: PlayerId;
  readonly token: Token;
  classId: string;
  /** Живой сокет (false после leave до старта — запись удалена; после старта — ждёт rejoin). */
  connected: boolean;
}

export interface WsRoomHostOptions {
  readonly link: WsLink;
  readonly hub: HostHub;
  /** Часы — debounce pauseReq по местам (время инъекцией, как у концентратора). */
  readonly clock: Clock;
  readonly seats: number;
  /** Код и ownership-токен прежней комнаты (sessionStorage): open() шлёт host-claim, а не create. */
  readonly roomCode?: RoomCode;
  readonly ownerToken?: Token;
  /**
   * Хеш состояния хоста для чекпоинтов — sim.stateHash(). Зовётся в момент
   * выпуска пакета ПОСЛЕ драйвера хоста (подпишите драйвер на hub.onTickPacket
   * раньше комнаты). Нет — чекпоинты не сверяются, хеши гостей игнорируются.
   */
  readonly hostHash?: () => string;
  /**
   * Принадлежность classId данным сборки (CLASSES): pick с чужим id — drop +
   * reject{protocol} гостю (security-аудит 160, LOW-8: сырой текст в лобби
   * хоста). Нет — декодер держит только charset [a-z0-9_-].
   */
  readonly isKnownClass?: (classId: string) => boolean;
}

export type HostNetState = 'connecting' | 'connected' | 'reconnecting' | 'roomLost' | 'superseded' | 'refused';

export interface WsRoomHostStats {
  /** Хеши гостей: совпало / разошлось / нечего сверять. */
  readonly hashMatched: number;
  readonly hashMismatched: number;
  readonly hashUnknown: number;
  /** Реплей-залпы: rejoin, desync, catch-up после возврата хоста. */
  readonly replaysSent: number;
  /** Отбраковки: join/rejoin/pick/hash/ввод от неизвестных или отключённых, токен не найден. */
  readonly droppedForeign: number;
  /** pauseReq, отброшенные debounce (чаще раза в PAUSE_REQ_MIN_INTERVAL_MS на место). */
  readonly pauseReqDropped: number;
  /** Места, исключённые за DESYNC_KICK_STREAK расхождений подряд. */
  readonly desyncKicks: number;
}

/** Комната хоста: relay-сокет + концентратор; правила — в шапке модуля. */
export class WsRoomHost {
  private readonly link: WsLink;
  private readonly hub: HostHub;
  private readonly clock: Clock;
  private readonly seats: number;
  private readonly hostHash: (() => string) | undefined;
  private readonly isKnownClass: ((classId: string) => boolean) | undefined;
  private readonly guests = new Map<NodeId, HostGuest>();
  private readonly byToken = new Map<Token, HostGuest>();
  private readonly ledger = new HashLedger();
  private readonly joinListeners: ((seat: PlayerId) => void)[] = [];
  private readonly leaveListeners: ((seat: PlayerId) => void)[] = [];
  private readonly pickListeners: ((seat: PlayerId, classId: string) => void)[] = [];
  private readonly pauseReqListeners: ((seat: PlayerId) => void)[] = [];
  private readonly roomListeners: ((room: RoomCode, token: Token) => void)[] = [];
  private readonly stateListeners: ((state: HostNetState) => void)[] = [];
  private readonly desyncListeners: ((seat: PlayerId, tick: number) => void)[] = [];
  private readonly counters = { hashMatched: 0, hashMismatched: 0, hashUnknown: 0, replaysSent: 0, droppedForeign: 0, pauseReqDropped: 0, desyncKicks: 0 };
  /** Последняя пропущенная pauseReq по месту, мс Clock. */
  private readonly pauseReqAt = new Map<PlayerId, number>();
  /** Подряд расхождений хеша по месту. */
  private readonly desyncStreak = new Map<PlayerId, number>();
  private roomCode: RoomCode | null;
  private ownerToken: Token | null;
  private raid: Omit<StartMsg, 't' | 'v'> | null = null;
  private started = false;
  /** Пауза из-за обрыва сокета хоста — после возврата снять. */
  private pausedByLoss = false;
  private deliberate = false;
  /** Терминальное состояние (roomLost/refused/superseded): close-событие закрытого нами сокета не перезапишет причину (ре-ревью 160). */
  private terminal = false;
  private connSeq = 0;

  constructor(opts: WsRoomHostOptions) {
    if (!Number.isInteger(opts.seats) || opts.seats < 2 || opts.seats > SQUAD_MAX) throw new Error(`WsRoomHost: комната — Отряд из 2..${SQUAD_MAX} мест`);
    this.link = opts.link;
    this.hub = opts.hub;
    this.clock = opts.clock;
    this.seats = opts.seats;
    this.hostHash = opts.hostHash;
    this.isKnownClass = opts.isKnownClass;
    this.roomCode = opts.roomCode ?? null;
    this.ownerToken = opts.ownerToken ?? null;
    this.hub.onTickPacket((packet) => this.onPacket(packet));
    this.link.attach({ onOpen: () => this.onOpen(), onClose: (code) => this.onClose(code), onFrame: (route, payload) => this.onFrame(route, payload) });
  }

  /** Открыть комнату (или вернуться в прежнюю по host-claim). */
  open(): void {
    this.deliberate = false;
    this.emitState('connecting');
    this.link.connect();
  }

  /** Выйти: сокет закрыть, гостей отвязать от концентратора. Hub не dispose-ится — им владеет драйвер хоста. */
  dispose(): void {
    this.deliberate = true;
    for (const guest of this.guests.values()) if (guest.connected) this.hub.disconnect(guest.conn);
    this.guests.clear();
    this.byToken.clear();
    this.link.attach(null);
    this.link.close();
  }

  /** Код и токен текущей комнаты; null — комната ещё не создана (или умерла). */
  get room(): { readonly code: RoomCode; readonly token: Token } | null {
    return this.roomCode !== null && this.ownerToken !== null ? { code: this.roomCode, token: this.ownerToken } : null;
  }

  /** Рейд начат (start разослан, hub.start() выполнен). */
  get inRaid(): boolean {
    return this.started;
  }

  /** Гость занял место (welcome отправлен — вход или rejoin). */
  onGuestJoin(listener: (seat: PlayerId) => void): void {
    this.joinListeners.push(listener);
  }

  /** Гость ушёл: leave до старта (место свободно), kick, обрыв после старта (запись жива для rejoin). */
  onGuestLeave(listener: (seat: PlayerId) => void): void {
    this.leaveListeners.push(listener);
  }

  /** Гость выбрал класс (pick) — до start. */
  onPick(listener: (seat: PlayerId, classId: string) => void): void {
    this.pickListeners.push(listener);
  }

  /** Гость просит паузу — решает хост (ADR-0007 п. 8). */
  onPauseRequest(listener: (seat: PlayerId) => void): void {
    this.pauseReqListeners.push(listener);
  }

  /** Комната создана или хост вернулся в неё: код и ownership-токен — в sessionStorage точки сборки. */
  onRoom(listener: (room: RoomCode, token: Token) => void): void {
    this.roomListeners.push(listener);
  }

  /**
   * Состояние сокета хоста: roomLost — host-claim отвергнут (комната умерла),
   * superseded — 4006, refused — relay отказал в create (лимит комнат/темп:
   * релей перегружен, повтор — руками хоста).
   */
  onNetState(listener: (state: HostNetState) => void): void {
    this.stateListeners.push(listener);
  }

  /** Хеши разошлись: гостю отправлены desync и реплей с 0. */
  onDesync(listener: (seat: PlayerId, tick: number) => void): void {
    this.desyncListeners.push(listener);
  }

  /** Класс места: pick гостя или DEFAULT_CLASS_ID; после leave до старта — ''. Место 0 — класс хоста, не здесь. */
  classOf(seat: PlayerId): string {
    for (const guest of this.guests.values()) if (guest.connected && guest.seat === seat) return guest.classId;
    return '';
  }

  /** Места с живым гостом, по возрастанию (лобби). */
  seatedGuests(): readonly PlayerId[] {
    const seats: PlayerId[] = [];
    for (const guest of this.guests.values()) if (guest.connected) seats.push(guest.seat);
    return seats.sort((a, b) => a - b);
  }

  /**
   * Начать Рейд: `start` всем местам (сид, Рейд, состав ВСЕХ мест по номеру,
   * D по умолчанию), затем hub.start() — расписание тиков идёт с этого момента.
   * Состав — классы по номерам мест (место 0 — хост), длиной ровно seats.
   */
  startRaid(raid: { readonly seed: number; readonly raidId: string; readonly squad: readonly string[]; readonly inputDelayTicks?: number; readonly difficulty?: DifficultyId }): void {
    if (this.started || this.raid !== null) return;
    if (raid.squad.length !== this.seats) throw new Error(`WsRoomHost: состав — классы всех ${this.seats} мест, получено ${String(raid.squad.length)}`);
    // Сложность — выбор Хоста (SUMWOLF-300/301, ADR-0010 §Д): применяется ВСЕМИ
    // из `start` (Гость своё сохранение не читает). Умолчание при не-передаче —
    // «Глубина» (DIFFICULTY_DEFAULT): инвариант 1:1, Рейд побайтно прежний;
    // Ф4 передаёт селектор Хоста из сетевого лобби.
    this.raid = { seed: raid.seed, raidId: raid.raidId, squad: [...raid.squad], inputDelayTicks: raid.inputDelayTicks ?? INPUT_DELAY_TICKS, difficulty: raid.difficulty ?? DIFFICULTY_DEFAULT };
    this.started = true;
    this.sendAll({ t: 'start', v: PROTOCOL_VERSION, ...this.raid });
    this.hub.start();
  }

  /** Пауза хоста: тики не выпускаются, гостям — pause. */
  pause(): void {
    if (!this.started) return;
    this.hub.pause();
    this.sendAll({ t: 'pause', v: PROTOCOL_VERSION });
  }

  /** Снять паузу хоста: расписание переякорено (hub.resume), гостям — resume. */
  resume(): void {
    if (!this.started) return;
    this.pausedByLoss = false;
    this.hub.resume();
    this.sendAll({ t: 'resume', v: PROTOCOL_VERSION });
  }

  /** Исключить место: kick адресу, hub.disconnect, запись удалена (rejoin по токену больше не пройдёт). */
  kick(seat: PlayerId): void {
    const guest = this.connectedBySeat(seat);
    if (guest === null) return;
    this.link.sendMsg(seat, { t: 'kick', v: PROTOCOL_VERSION, seat });
    this.hub.disconnect(guest.conn);
    this.removeGuest(guest);
    this.pauseReqAt.delete(seat);
    this.desyncStreak.delete(seat);
    for (const listener of [...this.leaveListeners]) listener(seat);
  }

  /** Состояние места по решению концентратора — всем (плашка «Игрок N подтормаживает»). */
  broadcastSeatState(seat: PlayerId, state: SeatNetState): void {
    this.sendAll({ t: 'seat', v: PROTOCOL_VERSION, seat, state });
  }

  get stats(): WsRoomHostStats {
    return { ...this.counters };
  }

  /** Журнал хешей хоста: тик чекпоинта → хеш (смоук сверяет с гостями). */
  get checkpoints(): ReadonlyMap<number, string> {
    return this.ledger.entries();
  }

  // ---------------------------------------------------------------- события ссылки

  private onOpen(): void {
    if (this.roomCode !== null && this.ownerToken !== null) {
      this.link.sendMsg(ROUTE_ALL, { t: 'host-claim', v: PROTOCOL_VERSION, room: this.roomCode, token: this.ownerToken });
      return;
    }
    this.link.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: this.seats });
  }

  private onClose(code: number): void {
    if (this.deliberate || this.terminal) return;
    if (code === CLOSE.SUPERSEDED) {
      // Другая вкладка заняла хоста (тот же токен из sessionStorage): эта больше не хост.
      this.terminal = true;
      this.link.close();
      this.emitState('superseded');
      return;
    }
    if (code === CLOSE.PROTOCOL) {
      this.terminal = true;
      this.link.close();
      this.emitState('roomLost');
      return;
    }
    if (this.started && !this.hub.paused) {
      this.hub.pause();
      this.pausedByLoss = true;
    }
    this.emitState('reconnecting');
  }

  private onFrame(route: number, payload: Uint8Array): void {
    const kind = payloadKind(payload);
    if (kind === 'input') {
      // route-байт ввода = место отправителя (ставит relay по сокету): место → подключение hub.
      if (!isSeatRoute(route)) return;
      const guest = this.connectedBySeat(route);
      const input = decodeInput(payload, this.seats);
      if (guest === null || input === null) {
        this.counters.droppedForeign++;
        return;
      }
      this.hub.onInput(guest.conn, input.tick, input.commands);
      return;
    }
    if (kind !== 'control') return;
    const msg = decodeFrameMessage(payload);
    if (msg === null || isRelayMsg(msg)) {
      if (msg !== null && msg.t === 'created') this.onCreated(msg.room, msg.token);
      return;
    }
    if (msg.t === 'reject') {
      // host-claim отвергнут: комната умерла (hostless 15 с) — код и токен больше не действуют.
      if (this.roomCode !== null && msg.reason === 'noRoom') {
        this.roomCode = null;
        this.ownerToken = null;
        this.terminal = true;
        this.link.close();
        this.emitState('roomLost');
        return;
      }
      // create отвергнут лимитом relay (комнат с IP/всего, ведро join): релей
      // перегружен — не «переподключение», а отказ, который видит хост (ревью 160).
      if (this.roomCode === null && msg.reason === 'rate') {
        this.terminal = true;
        this.link.close();
        this.emitState('refused');
      }
      return;
    }
    this.onControl(msg);
  }

  private onCreated(room: RoomCode, token: Token): void {
    const reclaimed = this.raid !== null;
    this.roomCode = room;
    this.ownerToken = token;
    this.emitState('connected');
    for (const listener of [...this.roomListeners]) listener(room, token);
    if (reclaimed) this.afterReclaim();
  }

  // ---------------------------------------------------------------- управляющие от гостей (from — сокет)

  private onControl(msg: ControlMsg): void {
    switch (msg.t) {
      case 'join':
        this.onJoin(msg.from);
        return;
      case 'rejoin':
        this.onRejoin(msg.from, msg.token, msg.applied);
        return;
      case 'leave':
        this.onLeave(msg.from);
        return;
      case 'pick': {
        const guest = this.connectedByConn(msg.from);
        if (guest === undefined || this.started) {
          this.counters.droppedForeign++;
          return;
        }
        if (this.isKnownClass !== undefined && !this.isKnownClass(msg.classId)) {
          // LOW-8: сырой текст в лобби хоста — класс обязан быть из данных сборки.
          this.counters.droppedForeign++;
          this.link.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: msg.from, reason: 'protocol' });
          return;
        }
        guest.classId = msg.classId;
        for (const listener of [...this.pickListeners]) listener(guest.seat, msg.classId);
        return;
      }
      case 'pauseReq': {
        const guest = this.connectedByConn(msg.from);
        if (guest === undefined) {
          this.counters.droppedForeign++;
          return;
        }
        const now = this.clock.now();
        const last = this.pauseReqAt.get(guest.seat) ?? Number.NEGATIVE_INFINITY;
        if (now - last < PAUSE_REQ_MIN_INTERVAL_MS) {
          this.counters.pauseReqDropped++; // MEDIUM-6: шторм просьб не доходит до экрана хоста
          return;
        }
        this.pauseReqAt.set(guest.seat, now);
        for (const listener of [...this.pauseReqListeners]) listener(guest.seat);
        return;
      }
      case 'hash': {
        const guest = this.connectedByConn(msg.from);
        if (guest === undefined) {
          this.counters.droppedForeign++;
          return;
        }
        const verdict = this.ledger.compare(msg.tick, msg.h);
        if (verdict === 'match') {
          this.counters.hashMatched++;
          this.desyncStreak.delete(guest.seat);
        } else if (verdict === 'unknown') this.counters.hashUnknown++;
        else {
          this.counters.hashMismatched++;
          const streak = (this.desyncStreak.get(guest.seat) ?? 0) + 1;
          this.desyncStreak.set(guest.seat, streak);
          if (streak >= DESYNC_KICK_STREAK) {
            // MEDIUM-6: клиент стабильно расходится (или шлёт ложные hash) — каждый
            // чекпоинт стоил бы хосту реплея с 0. Место освобождается.
            this.counters.desyncKicks++;
            for (const listener of [...this.desyncListeners]) listener(guest.seat, msg.tick);
            this.kick(guest.seat);
            return;
          }
          this.desyncGuest(guest);
        }
        return;
      }
      default:
        return; // welcome/start/… — не для хоста
    }
  }

  private onJoin(connId: NodeId): void {
    const known = this.guests.get(connId);
    if (known !== undefined && known.connected) {
      // Повторный join с того же сокета — welcome с тем же местом и токеном.
      this.sendWelcome(known);
      return;
    }
    if (this.started) {
      this.link.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: connId, reason: 'started' });
      return;
    }
    const seat = this.freeSeat();
    if (seat === null) {
      this.link.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: connId, reason: 'full' });
      return;
    }
    const guest: HostGuest = { connId, conn: ++this.connSeq, seat, token: createToken(), classId: DEFAULT_CLASS_ID, connected: true };
    this.guests.set(connId, guest);
    this.byToken.set(guest.token, guest);
    this.hub.connect(guest.conn, [seat]);
    this.sendWelcome(guest);
    for (const listener of [...this.joinListeners]) listener(seat);
  }

  private onRejoin(connId: NodeId, token: Token, applied: number): void {
    const previous = this.byToken.get(token);
    if (previous === undefined) {
      if (!this.started) {
        // Лобби: токена больше нет (leave до старта удаляет запись) — клиент
        // возвращается как новый вход, без петли reject/rejoin (ре-ревью 160).
        this.counters.droppedForeign++;
        this.onJoin(connId);
        return;
      }
      this.counters.droppedForeign++;
      this.link.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: connId, reason: 'protocol' });
      return;
    }
    // Прежнее подключение места уступает новому: hub.connect переводит владельца, relay закроет прежний сокет 4006.
    if (previous.connected && previous.connId !== connId) this.hub.disconnect(previous.conn);
    this.guests.delete(previous.connId);
    const seat = this.started ? previous.seat : (this.freeSeat() ?? previous.seat);
    const rejoined: HostGuest = { connId, conn: ++this.connSeq, seat, token, classId: previous.classId, connected: true };
    this.guests.set(connId, rejoined);
    this.byToken.set(token, rejoined);
    this.hub.connect(rejoined.conn, [seat]);
    this.sendWelcome(rejoined);
    for (const listener of [...this.joinListeners]) listener(seat);
    if (this.raid === null) return;
    this.link.sendMsg(ROUTE_CONN, { t: 'start', v: PROTOCOL_VERSION, ...this.raid });
    const emitted = this.hub.emittedTick;
    const first = applied >= 0 && applied <= emitted ? applied + 1 : 0;
    this.replayTo(rejoined, first, emitted);
    // Пауза хоста стоит: вернувшийся гость её не видел (pause ушёл до его
    // обрыва) — без этого он стоит в 'game' на замороженном кадре, не зная
    // почему. Одним сокетом — после реплея: гость догоняет и узнаёт о паузе.
    if (this.hub.paused) this.link.sendMsg(rejoined.seat, { t: 'pause', v: PROTOCOL_VERSION });
  }

  private onLeave(connId: NodeId): void {
    const guest = this.guests.get(connId);
    if (guest === undefined || !guest.connected) return;
    this.hub.disconnect(guest.conn);
    for (const listener of [...this.leaveListeners]) listener(guest.seat);
    if (this.started) {
      // Запись остаётся в byToken (место занято до конца Рейда): вернётся по rejoin.
      guest.connected = false;
      return;
    }
    this.removeGuest(guest); // лобби: место свободно, токен больше не действует
  }

  // ---------------------------------------------------------------- рассылка

  /** Пакет концентратора → всем местам (route 0); хеш чекпоинта — в журнал до отправки. */
  private onPacket(packet: TickPacket): void {
    if (this.hostHash !== undefined && isCheckpointTick(packet.tick)) this.ledger.record(packet.tick, this.hostHash());
    if (this.link.currentState !== 'open') return; // без сокета пакеты теряются — вернувшемуся хосту догоняют replay
    const bytes = this.hub.packetBytesAt(packet.tick) ?? encodeTickPacket(packet, this.seats);
    if (bytes !== null) this.link.send(ROUTE_ALL, bytes);
  }

  /** Реплей гостю: replay{first,last} + пакеты first..last синхронным залпом (порядок одного сокета). */
  private replayTo(guest: HostGuest, first: number, last: number): void {
    if (last < first) return;
    this.link.sendMsg(guest.seat, { t: 'replay', v: PROTOCOL_VERSION, to: guest.connId, first, last });
    for (let tick = first; tick <= last; tick++) {
      const bytes = this.hub.packetBytesAt(tick);
      if (bytes !== undefined) this.link.send(guest.seat, bytes);
    }
    this.counters.replaysSent++;
  }

  /**
   * Хост вернулся: местам — start и хвост (потерянные в полёте пакеты); пауза
   * хоста стоит (не по обрыву — pause() хоста) — вслед `pause`, как в onRejoin:
   * вернувшийся за время обрыва гость догоняет и узнаёт, почему кадр стоит.
   * Пауза из-за обрыва (pausedByLoss) снимается resume().
   */
  private afterReclaim(): void {
    if (this.raid === null) return;
    const emitted = this.hub.emittedTick;
    const paused = this.hub.paused;
    for (const guest of this.guests.values()) {
      if (!guest.connected) continue;
      this.link.sendMsg(guest.seat, { t: 'start', v: PROTOCOL_VERSION, ...this.raid });
      this.replayTo(guest, Math.max(0, emitted - CATCH_UP_TICKS), emitted);
      if (paused && !this.pausedByLoss) this.link.sendMsg(guest.seat, { t: 'pause', v: PROTOCOL_VERSION });
    }
    if (this.pausedByLoss) this.resume();
  }

  private desyncGuest(guest: HostGuest): void {
    const emitted = this.hub.emittedTick;
    this.link.sendMsg(guest.seat, { t: 'desync', v: PROTOCOL_VERSION, to: guest.connId });
    this.replayTo(guest, 0, emitted);
    for (const listener of [...this.desyncListeners]) listener(guest.seat, emitted);
  }

  private sendWelcome(guest: HostGuest): void {
    this.link.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: guest.connId, seat: guest.seat, seats: this.seats, token: guest.token });
  }

  private sendAll(msg: ControlMsg): void {
    this.link.sendMsg(ROUTE_ALL, msg);
  }

  // ---------------------------------------------------------------- таблица мест

  private freeSeat(): PlayerId | null {
    const taken = new Set<number>();
    for (const guest of this.guests.values()) if (guest.connected) taken.add(guest.seat);
    for (let seat = 1; seat < this.seats; seat++) if (!taken.has(seat)) return seat as PlayerId;
    return null;
  }

  private connectedBySeat(seat: number): HostGuest | null {
    if (!isPlayerId(seat)) return null;
    for (const guest of this.guests.values()) if (guest.connected && guest.seat === seat) return guest;
    return null;
  }

  private connectedByConn(connId: NodeId): HostGuest | undefined {
    const guest = this.guests.get(connId);
    return guest !== undefined && guest.connected ? guest : undefined;
  }

  private removeGuest(guest: HostGuest): void {
    guest.connected = false;
    this.guests.delete(guest.connId);
    this.byToken.delete(guest.token);
  }

  private emitState(state: HostNetState): void {
    for (const listener of [...this.stateListeners]) listener(state);
  }
}

// ============================================================================ ГОСТЬ

/** Состояние гостя для UI (плашки «переподключение», «реплей», «хост пропал»). */
export type GuestNetState = 'idle' | 'connecting' | 'joined' | 'inRaid' | 'replaying' | 'reconnecting' | 'kicked' | 'superseded' | 'rejected' | 'left';

export interface WsRoomGuestOptions {
  readonly link: WsLink;
  readonly clock: Clock;
  readonly roomCode: RoomCode;
  /** Токен rejoin места (sessionStorage точки сборки): есть — гость возвращается на место. */
  readonly token?: Token;
  /** Хеш состояния гостя (sim.stateHash) — после применения пакета слушателями. */
  readonly stateHash?: () => string;
}

export interface WsRoomGuestStats {
  /** Сообщения ввода, которые не закодировались (как в local-room.ts): не ушли молча. */
  readonly undecodableInputs: number;
  /** Ввод, подавленный на время реплея (драйвер шлёт опоздавший ввод). */
  readonly suppressedInputs: number;
  /** Хеши чекпоинтов, отправленные хосту. */
  readonly hashesSent: number;
  /** Пакеты, доставленные слушателям в реплее (повторы драйвер отбрасывает сам). */
  readonly replayedPackets: number;
  /** desync от хоста — пересборки Sim. */
  readonly desyncs: number;
  /** Повторы join/rejoin после временного reject (noHost/rate). */
  readonly retries: number;
  /** Пакеты окна пересборки, отброшенные сверх потолка REBUILD_QUEUE_MAX. */
  readonly rebuildDropped: number;
}

/** Причина терминального состояния — для текста плашки. */
export type GuestReject = 'noRoom' | 'full' | 'started' | 'protocol' | 'hostLost';

/**
 * Потолок очереди окна пересборки в тик-пакетах (ADR-0009 п. В.5, дополнение
 * SUMWOLF-272). При коалесцированном залпе (node-ws: «desync + replay + пакеты»
 * одной макрозадачей) окно вмещает ВЕСЬ реплей 0..emitted, поэтому потолок
 * обязан покрывать полный журнал Рейда: Таймер необратимости [К] — 12:00 =
 * 43 200 тиков, запас 600. Меньший потолок ломал бы восстановление desync
 * в середине Рейда (обрезанный реплей = дыра = повторный desync до kick).
 * Сверх потолка пакеты отбрасываются со счётчиком `rebuildDropped` — это
 * возможно, только если точка сборки заморожена минутами (страница умерла):
 * комнату в этом случае закрывают hostless/pagehide, очередь роняет dispose.
 */
export const REBUILD_QUEUE_MAX = 43_800;

export class WsRoomGuest implements Transport {
  private readonly link: WsLink;
  private readonly clock: Clock;
  private readonly roomCode: RoomCode;
  private readonly stateHash: (() => string) | undefined;
  private readonly packetListeners: ((packet: TickPacket) => void)[] = [];
  private readonly controlListeners: ((msg: ControlMsg) => void)[] = [];
  private readonly startListeners: ((start: StartMsg, inputDelayTicks: number) => void)[] = [];
  private readonly rebuildListeners: ((start: StartMsg) => void)[] = [];
  private readonly stateListeners: ((state: GuestNetState, detail?: GuestReject | 'retry') => void)[] = [];
  private readonly tokenListeners: ((token: Token) => void)[] = [];
  private readonly counters = { undecodableInputs: 0, suppressedInputs: 0, hashesSent: 0, replayedPackets: 0, desyncs: 0, retries: 0, rebuildDropped: 0 };
  private connId: NodeId | null = null;
  private seatNo: PlayerId | null = null;
  private squadSize = 0;
  private rejoinToken: Token | null;
  private start: StartMsg | null = null;
  private state: GuestNetState = 'idle';
  /** Последний пакет, доставленный слушателям по порядку; −1 — ничего. Уходит в rejoin как applied. */
  private lastDelivered = -1;
  /** Тик, которым кончается реплей; −1 — реплея нет. */
  private replayUntil = -1;
  /**
   * ОКНО ПЕРЕСБОРКИ (ADR-0009 п. В.5, дополнение SUMWOLF-272): от кадра
   * `desync` до `rebuildApplied()` точки сборки. Залп хоста «desync + replay +
   * пакеты» — один синхронный send: транспорт, складывающий несколько кадров
   * одной сети в одну макрозадачу (node-ws), иначе доставил бы пакеты реплея
   * ДО await'нутого reset — их применил бы старый Sim, а reset сбросил applied
   * в −1, и гость ждал бы тик 0, которого не будет. Пока окно открыто,
   * тик-пакеты ставятся в очередь (сверх REBUILD_QUEUE_MAX — отброс со
   * счётчиком); flush — синхронный, по порядку прихода, обычным deliver().
   * Корректность не держится на планировщике задач.
   */
  private rebuildPending = false;
  private readonly rebuildQueue: TickPacket[] = [];
  private deliberate = false;
  /**
   * Терминальное состояние (rejected/kicked/superseded): закрытый нами сокет
   * даст close-событие (1000) — оно не должно перезаписать причину на
   * «переподключение» (ревью 160, MEDIUM). Отдельно от deliberate (dispose).
   */
  private terminal = false;
  private retryAt = -1;
  private retryAttempt = 0;

  constructor(opts: WsRoomGuestOptions) {
    this.link = opts.link;
    this.clock = opts.clock;
    this.roomCode = opts.roomCode;
    this.rejoinToken = opts.token ?? null;
    this.stateHash = opts.stateHash;
    const hooks: WsLinkEvents = { onOpen: () => this.onOpen(), onClose: (code) => this.onClose(code), onFrame: (route, payload) => this.onFrame(route, payload) };
    this.link.attach(hooks);
  }

  /** connId, назначенный relay (hello); null — пока не подключён. */
  get id(): NodeId | null {
    return this.connId;
  }

  /** Место, выданное хостом (welcome); null — пока не в комнате. */
  get seat(): PlayerId | null {
    return this.seatNo;
  }

  /** Размер Отряда из welcome; 0 — пока не в комнате. */
  get seats(): number {
    return this.squadSize;
  }

  /** Токен rejoin места из welcome; null — пока не в комнате. */
  get token(): Token | null {
    return this.rejoinToken;
  }

  /** Стартовое сообщение Рейда (сид, состав, D) — точка сборки хранит для пересборок; null — Рейда нет. */
  get raid(): StartMsg | null {
    return this.start;
  }

  get netState(): GuestNetState {
    return this.state;
  }

  /** Войти в комнату (или вернуться по токену). Повторно — только из терминального 'left'. */
  join(): void {
    if (this.state !== 'idle' && this.state !== 'left') return;
    this.deliberate = false;
    this.retryAt = -1;
    this.retryAttempt = 0;
    this.setState('connecting');
    this.link.connect();
  }

  /** Выйти: leave relay, сокет закрыть, слушателей отпустить. Идемпотентно. */
  dispose(): void {
    if (this.deliberate) return;
    this.deliberate = true;
    if (this.link.currentState === 'open') this.link.sendMsg(ROUTE_ALL, { t: 'leave', v: PROTOCOL_VERSION });
    this.link.attach(null);
    this.link.close();
    this.setState('left');
    this.rebuildPending = false; // окно пересборки умерло вместе с комнатой — очередь роняется
    this.rebuildQueue.length = 0;
    this.packetListeners.length = 0;
    this.controlListeners.length = 0;
    this.seatNo = null;
    this.squadSize = 0;
    this.rejoinToken = null;
  }

  /** Первый start Рейда: точка сборки собирает Sim(seed, Рейд, squad[0], squad.slice(1)) и драйвер места с D. */
  onStart(listener: (start: StartMsg, inputDelayTicks: number) => void): void {
    this.startListeners.push(listener);
  }

  /** Хеши разошлись (desync): точка сборки делает driver.reset(new Sim по start) — дальше реплей с 0. */
  onRebuild(listener: (start: StartMsg) => void): void {
    this.rebuildListeners.push(listener);
  }

  /**
   * Точка сборки применила пересборку (driver.reset с новым Sim) — закрыть
   * окно: очередь отдаётся слушателям синхронно, в порядке прихода, обычным
   * deliver() (счётчик реплея, конец реплея, хеш чекпоинта — как прежде).
   * Вне окна — no-op: повторный вызов и desync без пересборки безопасны.
   * Вызывается РОВНО ОДИН раз на desync, сразу после reset; все иные пути
   * точки сборки (ошибка сборки, конец Рейда) завершают комнату — dispose
   * роняет очередь, терминальные состояния не затронуты.
   */
  rebuildApplied(): void {
    if (!this.rebuildPending) return;
    this.rebuildPending = false;
    const queue = this.rebuildQueue;
    for (const packet of queue) this.deliver(packet);
    queue.length = 0;
  }

  /** Управляющие хоста, дошедшие до этого гостя: welcome, reject, pause, resume, seat, replay, desync, kick. */
  onControl(listener: (msg: ControlMsg) => void): void {
    this.controlListeners.push(listener);
  }

  /** Смена сетевого состояния (плашки UI). */
  onNetState(listener: (state: GuestNetState, detail?: GuestReject | 'retry') => void): void {
    this.stateListeners.push(listener);
  }

  /** Токен rejoin места — точка сборки хранит его в sessionStorage. */
  onToken(listener: (token: Token) => void): void {
    this.tokenListeners.push(listener);
  }

  /**
   * Лобби: класс своего места (pick) — до start; действует, когда место
   * назначено (welcome). `from` relay перепишет сокетом (identity = сокет);
   * поле нужно декодеру хоста (isNodeId) — как у `hash`, заглушка до hello.
   */
  pick(classId: string): void {
    if (this.seatNo === null || this.start !== null) return;
    this.link.sendMsg(ROUTE_ALL, { t: 'pick', v: PROTOCOL_VERSION, from: this.connId ?? 'self', classId });
  }

  /** Попросить хоста о паузе (ADR-0007 п. 8): паузу ставит только хост, гость — просьбой (pauseReq). */
  requestPause(): void {
    if (this.seatNo === null || this.start === null) return;
    this.link.sendMsg(ROUTE_ALL, { t: 'pauseReq', v: PROTOCOL_VERSION, from: this.connId ?? 'self' });
  }

  /**
   * Transport: ввод места → хосту (route 0; relay подставит место). До start и
   * во время реплея ввод подавлен и посчитан: в реплее драйвер шлёт ввод тика
   * N + D для давно выпущенных тиков. Не закодировалось — тоже посчитано, не
   * молча (гейт SUMWOLF-158).
   */
  sendCommands(tick: number, commands: readonly PlayerCommand[]): void {
    if (this.start === null || this.replayUntil >= 0) {
      this.counters.suppressedInputs++;
      return;
    }
    const bytes = encodeInput(tick, commands, this.squadSize);
    if (bytes === null) {
      this.counters.undecodableInputs++;
      return;
    }
    this.link.send(ROUTE_ALL, bytes);
  }

  onTickPacket(listener: (packet: TickPacket) => void): void {
    this.packetListeners.push(listener);
  }

  /** Каждый кадр точки сборки: ссылка (переподключение, keepalive) и повтор после временного reject. */
  poll(): void {
    this.link.poll();
    if (this.state === 'reconnecting' && this.link.currentState === 'closed' && this.retryAt >= 0 && this.clock.now() >= this.retryAt) {
      this.retryAt = -1;
      this.link.connect();
    }
  }

  get stats(): WsRoomGuestStats {
    return { ...this.counters };
  }

  // ---------------------------------------------------------------- события ссылки

  private onOpen(): void {
    // В лобби (start ещё не пришёл) — join, не rejoin (ре-ревью 160, HIGH): запись
    // гостя в лобби живёт до leave (обрыв → relay шлёт leave → хост её удаляет с
    // токеном), rejoin по мёртвому токену получал бы reject{protocol}, а за ним
    // join-wait и новый rejoin — петля, жрущая ведро join 10/мин/IP всей ЛВС.
    // В Рейде — rejoin: запись после старта не удаляется, токен действует.
    if (this.rejoinToken !== null && this.start !== null) {
      this.link.sendMsg(ROUTE_ALL, { t: 'rejoin', v: PROTOCOL_VERSION, room: this.roomCode, token: this.rejoinToken, applied: this.lastDelivered });
      return;
    }
    this.link.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: this.roomCode });
  }

  private onClose(code: number): void {
    if (this.deliberate || this.terminal) return;
    switch (code) {
      case CLOSE.KICKED:
        this.terminal = true;
        this.link.close();
        this.setState('kicked');
        return;
      case CLOSE.SUPERSEDED:
        this.terminal = true;
        this.link.close();
        this.setState('superseded');
        return;
      case CLOSE.HOST_LOST:
        // Комната удалена relay: хост не вернулся за hostless-окно, по токену вернуться некуда.
        this.terminal = true;
        this.link.close();
        this.setState('rejected', 'hostLost');
        return;
      case CLOSE.PROTOCOL:
        this.terminal = true;
        this.link.close();
        this.setState('rejected', 'protocol');
        return;
      default:
        // 4001 (dead/handshake), 4003 (лимит), 1006, 4000: ссылка переподключается сама, дальше — rejoin.
        this.setState('reconnecting');
    }
  }

  private onFrame(route: number, payload: Uint8Array): void {
    const kind = payloadKind(payload);
    if (kind === 'tick') {
      if (this.seatNo === null || (route !== ROUTE_ALL && route !== this.seatNo)) return;
      const packet = decodeTickPacket(payload, this.squadSize);
      if (packet === null) return; // битый пакет игнорируется
      if (this.rebuildPending) {
        // Окно пересборки: пакет ждёт новый Sim (см. поле rebuildPending).
        // lastDelivered в окне не двигается: rejoin после обрыва в окне
        // перезапросит реплей от прежнего applied.
        if (this.rebuildQueue.length >= REBUILD_QUEUE_MAX) this.counters.rebuildDropped++;
        else this.rebuildQueue.push(packet);
        return;
      }
      this.deliver(packet);
      return;
    }
    if (kind !== 'control') return;
    const msg = decodeFrameMessage(payload);
    if (msg === null) return;
    if (msg.t === 'hello') {
      this.connId = msg.to;
      return;
    }
    if (isRelayMsg(msg)) return; // created/pong/… — не гостю
    this.onControlMsg(route, msg);
  }

  private onControlMsg(route: number, msg: ControlMsg): void {
    const toMe = 'to' in msg && msg.to === this.connId;
    switch (msg.t) {
      case 'reject': {
        if (!toMe) return;
        if (msg.reason === 'noHost' || msg.reason === 'rate') {
          // Временно: комната без хоста или лимит relay — повтор по ступени из poll().
          this.counters.retries++;
          this.retryAt = this.clock.now() + (BACKOFF_MS[Math.min(this.retryAttempt, BACKOFF_MS.length - 1)] ?? 500);
          this.retryAttempt++;
          this.link.close(4000, 'retry');
          this.setState('reconnecting', 'retry');
          return;
        }
        if (this.state === 'joined' && this.start === null && msg.reason === 'protocol') {
          // Ответ на pick с чужим классом (LOW-8) в лобби: адресный отказ, соединение
          // живо. В остальных состояниях protocol — отказ во входе (rejoin по токену,
          // которого хост не знает): терминален, иначе петля rejoin (ре-ревью 160).
          for (const listener of [...this.controlListeners]) listener(msg);
          return;
        }
        this.terminal = true;
        this.link.close();
        this.setState('rejected', msg.reason);
        for (const listener of [...this.controlListeners]) listener(msg);
        return;
      }
      case 'welcome': {
        if (!toMe || route !== ROUTE_CONN) return;
        this.seatNo = msg.seat;
        this.squadSize = msg.seats;
        this.rejoinToken = msg.token;
        this.retryAttempt = 0;
        for (const listener of [...this.tokenListeners]) listener(msg.token);
        this.setState(this.replayUntil >= 0 ? 'replaying' : this.start !== null ? 'inRaid' : 'joined');
        break;
      }
      case 'start': {
        if (this.seatNo === null || this.start !== null) return; // повтор после обрыва сокета: Sim гостя цел
        this.start = msg;
        const delay = guestInputDelay(msg, this.link.rttMs);
        this.setState('inRaid');
        for (const listener of [...this.startListeners]) listener(msg, delay);
        break;
      }
      case 'replay': {
        if (!toMe || this.start === null) return;
        this.replayUntil = msg.last;
        this.setState('replaying');
        break;
      }
      case 'desync': {
        if (!toMe || this.start === null) return;
        this.counters.desyncs++;
        this.setState('replaying'); // дальше идёт replay с 0
        // Окно открывается ДО слушателей: залп «desync + replay + пакеты»
        // (desyncGuest — один синхронный send) доходит в порядке кадров, и
        // пакеты реплея обязаны застать окно открытыми, что бы ни вернули
        // await'нутые слушатели (ADR-0009 п. В.5).
        this.rebuildPending = true;
        for (const listener of [...this.rebuildListeners]) listener(this.start);
        break;
      }
      case 'kick': {
        if (msg.seat !== this.seatNo) return;
        this.terminal = true;
        this.link.close();
        this.setState('kicked');
        break;
      }
      case 'pause':
      case 'resume':
      case 'seat':
        break; // слушателям — UI решает
      default:
        return; // чужие join/leave/pick/…
    }
    for (const listener of [...this.controlListeners]) listener(msg);
  }

  /** Пакет слушателям (драйвер применяет синхронно), затем чекпоинт и конец реплея. */
  private deliver(packet: TickPacket): void {
    const replaying = this.replayUntil >= 0;
    for (const listener of [...this.packetListeners]) listener(packet);
    this.lastDelivered = packet.tick;
    if (replaying) this.counters.replayedPackets++;
    const hashFn = this.stateHash;
    // В реплее хеши не шлём: тики чекпоинта уже сверены в первом прогоне, а
    // пересборка по журналу (desync) вернула гостя в строй — следующий живой
    // чекпоинт подтвердит.
    if (!replaying && hashFn !== undefined && isCheckpointTick(packet.tick)) {
      // from relay перепишет сокетом; поле нужно декодеру (isNodeId) — заглушка до hello не встречается.
      this.link.sendMsg(ROUTE_ALL, { t: 'hash', v: PROTOCOL_VERSION, from: this.connId ?? 'self', tick: packet.tick, h: hashFn() });
      this.counters.hashesSent++;
    }
    if (replaying && packet.tick >= this.replayUntil) {
      this.replayUntil = -1;
      this.setState('inRaid');
    }
  }

  private setState(state: GuestNetState, detail?: GuestReject | 'retry'): void {
    this.state = state;
    for (const listener of [...this.stateListeners]) listener(state, detail);
  }
}
