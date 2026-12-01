/**
 * Концентратор хоста (ADR-0007 п. 7; SUMWOLF-158): host-authoritative lockstep
 * по командам. Хост — авторитет комнаты: нумерует тики, собирает ввод мест по
 * тикам, ОДИН решает про опоздавших и отсутствующих и хранит журнал. Relay
 * (SUMWOLF-160) — труба: тик-пакетов не разбирает, решений не принимает.
 *
 * Реализует Transport (transport.ts) для клиента lockstep самого хоста:
 * sendCommands — ввод ЛОКАЛЬНЫХ мест хоста (hostSeats, по умолчанию [0]);
 * onTickPacket — выпущенные пакеты (драйвер хоста; Relay комнаты — local-room.ts).
 * Гости попадают сюда через onInput(conn, …) по номеру подключения, который
 * комната выдаёт при входе (local-room.ts); место привязано к подключению
 * один раз — connect(conn, seats).
 *
 * МОДЕЛЬ ВРЕМЕНИ — «ЖДАТЬ ВСЕХ ДО ДЕДЛАЙНА», а не жёсткие 60 Гц (дизайн §1.2).
 * Пакет N+1 выпускается в poll(), когда
 *   (все неотключённые места прислали ввод N+1  и  now ≥ lastEmit + TICK_MS)
 *   или  now ≥ lastEmit + TICK_MS + lateGraceMs (50 мс).
 * Запаздывающее место получает нейтрализацию ТОЛЬКО по дедлайну — Рейд плавно
 * замедляется вместе со всеми, без однотиковых рывков. Расписание два вида
 * выпуска, и переякорка на «сейчас» — свойство ТОЛЬКО дедлайна:
 *   - «все готовы и время пришло»: lastEmit += TICK_MS, каденция 60 Гц держится;
 *     после короткой заморозки poll наверстывает несколько тиков за вызов, но
 *     только пока now < lastEmit + TICK_MS + grace — при grace 50 мс это не
 *     больше 3 пакетов (дальше вступает дедлайн);
 *   - по дедлайну (кто-то не успел): lastEmit = now — у опоздавшего места
 *     полное окно grace на следующий тик; fast-forward нет: за вызов один пакет.
 *
 * ПРАВИЛА onInput — вход недоверенный (ADR-0007 п. 7), отбрасывается без
 * исключения и без остановки контура:
 *  - незарегистрированное подключение → всё отброшено;
 *  - playerId ∉ мест подключения → команда отброшена (droppedForeignSeat);
 *  - команда не кодируется (dir вне −1..1, NaN, чужой вид) → отброшена
 *    (droppedInvalid) — хост не выпускает пакет, который сам же отверг бы;
 *  - tick ≤ emittedTick → опоздал, целиком (lateInputs, по сообщению);
 *  - tick > emittedTick + maxAheadTicks → сообщение отброшено (droppedOverflow);
 *    ИНВАРИАНТ ТОЧКИ СБОРКИ (SUMWOLF-155): maxAheadTicks ≥ inputDelayTicks
 *    драйверов — гость шлёт ввод тика emitted + D, при D > maxAheadTicks каждое
 *    его сообщение отбрасывается и место навсегда lagging (гейт SUMWOLF-158);
 *  - больше COMMANDS_PER_SEAT_MAX команд места за тик → хвост отброшен
 *    (droppedOverflow, по команде).
 *
 * СБОРКА ТИКА N+1: команды по возрастанию места, внутри места — порядок
 * прихода (ADR-0007 п. 3 — тот же порядок, что и в sim). Месту без ввода —
 * NEUTRALIZATION + 'lagging' (событие onSeatState — на смену состояния);
 * тишина дольше disconnectMs → 'disconnected': место перестают ждать, ввод
 * от него в допустимом окне возвращает 'active'. Журнал — закодированные байты
 * пакетов по тику (реплей и re-join, ADR-0007 п. 7). ПАКЕТ АТОМАРЕН: слушатели
 * вызываются после записи в журнал, ровно один раз.
 *
 * ПАУЗА ХОСТА (SUMWOLF-160, ADR-0007 п. 8): pause() останавливает выпуск пакетов
 * (poll() возвращает 0), ввод по-прежнему принимается и копится по тикам;
 * resume() переякоривает расписание на «сейчас» И перезапускает отсчёт тишины
 * мест — иначе после паузы дольше disconnectMs (5 с) poll() первым же делом
 * объявил бы все места «отключёнными». Пауза гость не ставит (pauseReq —
 * комната решает), sim о паузе не знает: тики просто не выпускаются.
 *
 * Время — только через Clock (clock.ts): performance.now() здесь запрещён
 * гвардом; смоук ведёт ManualClock.
 */
import type { PlayerCommand } from '../sim/commands';
import { TICK_HZ } from '../sim/tick';
import { SQUAD_MAX, type PlayerId } from '../sim/types';
import type { Clock } from './clock';
import { encodeTickPacket, isEncodableCommand } from './codec';
import { COMMANDS_PER_SEAT_MAX, NEUTRALIZATION, isSquadSize, type SeatNetState } from './protocol';
import type { TickPacket, Transport } from './transport';

/** Длительность тика, мс — та же единица, что TICK_MS в sim.ts (из листового tick.ts). */
const TICK_MS = 1000 / TICK_HZ;
/** Номер подключения локальных мест хоста; гостям выдаются номера больше. */
const HOST_CONN = 0;
/** Верхняя граница поля тика (u32). */
const U32_MAX = 0xffff_ffff;

export interface HostHubOptions {
  /** Размер Отряда, 1..SQUAD_MAX. */
  readonly seats: number;
  /** Часы: время приходит инъекцией, смоук ведёт ручные. */
  readonly clock: Clock;
  /** Места, которые вводит сам хост (клавиатура и мышь, геймпады общего экрана). */
  readonly hostSeats?: readonly PlayerId[];
  /** Отсрочка выпуска пакета, пока не все места прислали ввод, мс. */
  readonly lateGraceMs?: number;
  /** Тишина места дольше этого — «отключён», мс. */
  readonly disconnectMs?: number;
  /**
   * Анти-флуд: ввод дальше этого числа тиков от последнего выпущенного отбрасывается.
   * ИНВАРИАНТ точки сборки: maxAheadTicks ≥ inputDelayTicks драйверов (гость шлёт
   * ввод тика emitted + D; при D > maxAheadTicks каждое сообщение гостя — в брак,
   * место навсегда lagging). У концентратора нет D — связать в коде нечему, проверяет
   * сборка (SUMWOLF-155): по умолчанию 8 хватает для D ≤ 8; D выше — поднять и это.
   */
  readonly maxAheadTicks?: number;
  /** Глубина журнала в пакетах (по умолчанию без лимита: нужен реплей Рейда с нуля). */
  readonly journalDepth?: number;
}

/** Счётчики отбраковки и опозданий — диагностика комнаты, не gameplay. */
export interface HostHubStats {
  /** Сообщения ввода с тиком ≤ выпущенного. */
  readonly lateInputs: number;
  /** Отброшенные команды: сверх 64 на место или сообщение сверх maxAheadTicks. */
  readonly droppedOverflow: number;
  /** Команды с адресатом вне мест подключения. */
  readonly droppedForeignSeat: number;
  /** Команды, которые не кодируются (грязный локальный ввод). */
  readonly droppedInvalid: number;
}

interface Connection {
  readonly seats: readonly PlayerId[];
}

function isSeat(value: unknown, seats: number): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < seats && value < SQUAD_MAX;
}

export class HostHub implements Transport {
  private readonly seats: number;
  private readonly clock: Clock;
  private readonly lateGraceMs: number;
  private readonly disconnectMs: number;
  private readonly maxAheadTicks: number;
  private readonly journalDepth: number;

  /** Подключения по номеру; место → подключение — владельца (одно). */
  private readonly conns = new Map<number, Connection>();
  private readonly seatOwner: number[] = [];

  private readonly packetListeners: ((packet: TickPacket) => void)[] = [];
  private readonly stateListeners: ((seat: PlayerId, state: SeatNetState) => void)[] = [];

  private started = false;
  private pausedFlag = false;
  private disposed = false;
  private emitted = -1;
  private lastEmitMs = 0;
  /** Ввод по тикам: tick → список команд каждого места (в порядке прихода). */
  private readonly inbound = new Map<number, PlayerCommand[][]>();
  private readonly lastInputMs: number[] = [];
  private readonly states: SeatNetState[] = [];
  /** Журнал: journalBytes[tick − journalStart] — байты пакета тика. */
  private readonly journalBytes: Uint8Array[] = [];
  private journalStart = 0;
  private readonly counters = { lateInputs: 0, droppedOverflow: 0, droppedForeignSeat: 0, droppedInvalid: 0 };

  constructor(opts: HostHubOptions) {
    if (!isSquadSize(opts.seats)) throw new Error(`HostHub: размер Отряда ${String(opts.seats)} вне 1..${SQUAD_MAX}`);
    this.seats = opts.seats;
    this.clock = opts.clock;
    this.lateGraceMs = opts.lateGraceMs ?? 50;
    this.disconnectMs = opts.disconnectMs ?? 5000;
    // ≥ inputDelayTicks драйверов — инвариант точки сборки, см. HostHubOptions.maxAheadTicks.
    this.maxAheadTicks = opts.maxAheadTicks ?? 8;
    this.journalDepth = opts.journalDepth ?? Number.POSITIVE_INFINITY;
    const hostSeats = opts.hostSeats ?? [0];
    if (!isSeatList(hostSeats, this.seats)) throw new Error('HostHub: hostSeats — не места этого Отряда');
    for (let seat = 0; seat < this.seats; seat++) {
      this.seatOwner[seat] = -1;
      this.states[seat] = 'active';
      this.lastInputMs[seat] = 0;
    }
    this.conns.set(HOST_CONN, { seats: [...hostSeats] });
    for (const seat of hostSeats) this.seatOwner[seat] = HOST_CONN;
  }

  /** Transport: ввод локальных мест хоста — тем же путём, что и гостевой. */
  sendCommands(tick: number, commands: readonly PlayerCommand[]): void {
    this.onInput(HOST_CONN, tick, commands);
  }

  onTickPacket(listener: (packet: TickPacket) => void): void {
    this.packetListeners.push(listener);
  }

  /** Смену состояния места слушает комната (плашка «Игрок N подтормаживает»). */
  onSeatState(listener: (seat: PlayerId, state: SeatNetState) => void): void {
    this.stateListeners.push(listener);
  }

  /**
   * Зарегистрировать подключение с местами (места раздаёт комната при входе).
   * Место, занятое другим подключением, переходит новому — это и есть re-join
   * (SUMWOLF-160): вернувшийся клиент входит новым подключением на своё место.
   * Ошибка сборки (зарезервированный номер 0, места вне Отряда, повтор) —
   * исключение: комната собрана неверно, молча «разруливать» нельзя.
   */
  connect(conn: number, seats: readonly PlayerId[]): void {
    if (this.disposed) return;
    if (!Number.isInteger(conn) || conn <= HOST_CONN) throw new Error(`HostHub: номер подключения ${String(conn)} занят или неверен`);
    if (!isSeatList(seats, this.seats)) throw new Error('HostHub: места подключения — не места этого Отряда');
    for (const seat of seats) {
      const previous = this.seatOwner[seat] ?? -1;
      if (previous === conn) continue;
      if (previous !== -1) this.release(previous, seat);
      this.seatOwner[seat] = conn;
      this.lastInputMs[seat] = this.clock.now();
      this.setState(seat, 'active');
    }
    // Повторный connect с уже своим местом дубля не добавляет (disconnect идёт по списку мест).
    const known = this.conns.get(conn);
    const merged: PlayerId[] = known === undefined ? [] : [...known.seats];
    for (const seat of seats) if (!merged.includes(seat)) merged.push(seat);
    this.conns.set(conn, { seats: merged });
  }

  /** Отвязать подключение: его места остаются в Отряде и получают нейтрализацию, пока не «отключён». */
  disconnect(conn: number): void {
    if (conn === HOST_CONN) return; // локальные места хоста не отвязываются
    const connection = this.conns.get(conn);
    if (connection === undefined) return;
    this.conns.delete(conn);
    for (const seat of connection.seats) {
      if (this.seatOwner[seat] === conn) this.seatOwner[seat] = -1;
    }
  }

  /** Начать Рейд: расписание тиков идёт от этого момента; места считаются активными. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.lastEmitMs = this.clock.now();
    for (let seat = 0; seat < this.seats; seat++) this.lastInputMs[seat] = this.lastEmitMs;
  }

  /**
   * Ввод от подключения (или хоста) на тик. Правила отбраковки — в шапке
   * модуля; счётчики — в stats. Ничего не бросает.
   */
  onInput(conn: number, tick: number, commands: readonly PlayerCommand[]): void {
    if (this.disposed || !Array.isArray(commands)) return;
    const connection = this.conns.get(conn);
    if (connection === undefined) return; // незарегистрированное подключение: всё отброшено
    if (!Number.isInteger(tick) || tick < 0 || tick > U32_MAX) return;
    if (tick <= this.emitted) {
      this.counters.lateInputs++;
      return;
    }
    if (tick > this.emitted + this.maxAheadTicks) {
      this.counters.droppedOverflow += commands.length;
      return;
    }
    let bucket = this.inbound.get(tick);
    if (bucket === undefined) {
      bucket = Array.from({ length: this.seats }, () => [] as PlayerCommand[]);
      this.inbound.set(tick, bucket);
    }
    for (let i = 0; i < commands.length; i++) {
      const cmd: PlayerCommand | undefined = commands[i];
      if (cmd === undefined || cmd === null || typeof cmd !== 'object') {
        this.counters.droppedInvalid++;
        continue;
      }
      const seat = cmd.playerId ?? 0;
      if (!connection.seats.some((own) => own === seat)) {
        this.counters.droppedForeignSeat++;
        continue;
      }
      if (!isEncodableCommand(cmd, this.seats)) {
        this.counters.droppedInvalid++;
        continue;
      }
      const list = bucket[seat];
      if (list === undefined || list.length >= COMMANDS_PER_SEAT_MAX) {
        this.counters.droppedOverflow++;
        continue;
      }
      list.push(cmd);
      this.lastInputMs[seat] = this.clock.now();
      // Ввод от места — оно снова в строю: и после 'lagging', и после 'disconnected'.
      if (this.states[seat] !== 'active') this.setState(seat as PlayerId, 'active');
    }
  }

  /**
   * Выпустить готовые пакеты; возвращает число выпущенных за вызов. Точка
   * сборки зовёт каждый кадр; задержка между poll не влияет на результат —
   * только на число пакетов за вызов. Наверстывание — пока все готовы и
   * now < lastEmitMs + TICK_MS + grace (при grace 50 мс — не больше 3 пакетов);
   * дальше — дедлайн, переякорка на «сейчас» и один пакет за вызов.
   */
  poll(): number {
    if (!this.started || this.disposed || this.pausedFlag) return 0;
    const now = this.clock.now();
    let emitted = 0;
    for (;;) {
      const target = this.emitted + 1;
      if (target > U32_MAX) break;
      this.expireSilentSeats(now);
      const ready = this.allReady(target);
      const due = now >= this.lastEmitMs + TICK_MS;
      const byDeadline = now >= this.lastEmitMs + TICK_MS + this.lateGraceMs;
      if (!(byDeadline || (ready && due))) break;
      this.emit(target, now, byDeadline);
      emitted++;
    }
    return emitted;
  }

  dispose(): void {
    this.disposed = true;
    this.packetListeners.length = 0;
    this.stateListeners.length = 0;
    this.conns.clear();
    this.inbound.clear();
  }

  /** Пауза: пакеты не выпускаются до resume(); ввод и журнал живы. Без start() — нет тиков, паузить нечего. */
  pause(): void {
    if (!this.started || this.disposed) return;
    this.pausedFlag = true;
  }

  /** Снять паузу: расписание и отсчёт тишины мест — с «сейчас» (см. шапку). */
  resume(): void {
    if (!this.started || this.disposed || !this.pausedFlag) return;
    this.pausedFlag = false;
    const now = this.clock.now();
    this.lastEmitMs = now;
    for (let seat = 0; seat < this.seats; seat++) this.lastInputMs[seat] = now;
  }

  /** Пауза хоста стоит. */
  get paused(): boolean {
    return this.pausedFlag;
  }

  /** Последний выпущенный тик; −1 до первого пакета. */
  get emittedTick(): number {
    return this.emitted;
  }

  /** Состояние места по решению хоста. */
  seatState(seat: PlayerId): SeatNetState {
    if (!isSeat(seat, this.seats)) throw new Error(`HostHub: места ${String(seat)} нет в Отряде из ${this.seats}`);
    return this.states[seat] ?? 'disconnected';
  }

  /** Журнал выпущенных пакетов — закодированные байты по возрастанию тика. */
  journal(): readonly Uint8Array[] {
    return this.journalBytes.slice();
  }

  /** Байты пакета тика или undefined — тик не выпущен или за пределами глубины журнала. */
  packetBytesAt(tick: number): Uint8Array | undefined {
    const index = tick - this.journalStart;
    return index >= 0 && index < this.journalBytes.length ? this.journalBytes[index] : undefined;
  }

  get stats(): HostHubStats {
    return { ...this.counters };
  }

  /** Отвязать место от подключения; подключение без мест удаляется. */
  private release(conn: number, seat: PlayerId): void {
    const connection = this.conns.get(conn);
    if (connection === undefined) return;
    const seats = connection.seats.filter((own) => own !== seat);
    if (seats.length === 0) this.conns.delete(conn);
    else this.conns.set(conn, { seats });
  }

  private setState(seat: PlayerId, state: SeatNetState): void {
    if (this.states[seat] === state) return;
    this.states[seat] = state;
    for (const listener of this.stateListeners) listener(seat, state);
  }

  /** Тишина места дольше disconnectMs — «отключён»; его перестают ждать. */
  private expireSilentSeats(now: number): void {
    for (let seat = 0; seat < this.seats; seat++) {
      if (this.states[seat] !== 'disconnected' && now - (this.lastInputMs[seat] ?? 0) > this.disconnectMs) {
        this.setState(seat as PlayerId, 'disconnected');
      }
    }
  }

  private allReady(target: number): boolean {
    const bucket = this.inbound.get(target);
    for (let seat = 0; seat < this.seats; seat++) {
      if (this.states[seat] === 'disconnected') continue;
      const list = bucket?.[seat];
      if (list === undefined || list.length === 0) return false;
    }
    return true;
  }

  /**
   * Собрать и выпустить пакет тика: журнал → emittedTick → слушатели (один раз).
   * `byDeadline` — выпуск дождался дедлайна (кто-то из мест не успел).
   */
  private emit(target: number, now: number, byDeadline: boolean): void {
    const bucket = this.inbound.get(target);
    const commands: PlayerCommand[] = [];
    for (let seat = 0; seat < this.seats; seat++) {
      const list = bucket?.[seat];
      if (list !== undefined && list.length > 0) {
        for (const cmd of list) commands.push(cmd);
        continue;
      }
      for (const neutral of NEUTRALIZATION) commands.push({ ...neutral, playerId: seat as PlayerId });
      if (this.states[seat] !== 'disconnected') this.setState(seat as PlayerId, 'lagging');
    }
    this.inbound.delete(target);
    const bytes = encodeTickPacket({ tick: target, commands }, this.seats);
    if (bytes === null) {
      // Недостижимо: команды прошли isEncodableCommand и лимит на место. Если
      // это случилось — ошибка контура, и молча остановить Рейд хуже, чем упасть.
      throw new Error(`HostHub: пакет тика ${target} не кодируется`);
    }
    this.journalBytes.push(bytes);
    if (this.journalBytes.length > this.journalDepth) {
      const excess = this.journalBytes.length - this.journalDepth;
      this.journalBytes.splice(0, excess);
      this.journalStart += excess;
    }
    this.emitted = target;
    // Расписание. Выпуск «все готовы и время пришло» держит каденцию 60 Гц:
    // lastEmit += TICK_MS, и после короткой заморозки poll наверстывает тики за
    // вызов — но лишь пока now < lastEmit + TICK_MS + grace (иначе это уже
    // дедлайн). Выпуск по дедлайну переякоривается на «сейчас»: опоздавшему
    // месту достаётся полное окно grace на следующий тик (Рейд плавно
    // замедляется вместе со всеми), fast-forward нет.
    this.lastEmitMs = byDeadline ? now : this.lastEmitMs + TICK_MS;
    const packet: TickPacket = { tick: target, commands };
    for (const listener of [...this.packetListeners]) listener(packet);
  }
}

function isSeatList(seats: readonly PlayerId[], squadSize: number): boolean {
  if (!Array.isArray(seats) || seats.length === 0) return false;
  const seen = new Set<number>();
  for (const seat of seats) {
    if (!isSeat(seat, squadSize) || seen.has(seat)) return false;
    seen.add(seat);
  }
  return true;
}
