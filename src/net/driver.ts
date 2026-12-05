/**
 * Драйвер тик-пакетов — клиент lockstep (ADR-0007 п. 7; SUMWOLF-158):
 * CommandSink для локального ввода и слушатель Transport. Связывает контроллеры
 * мест, комнату и sim, не зная ни того, ни другого подробнее интерфейсов:
 *
 *   контроллер места k → вентиль → seatSinkOf(driver, k) → driver.apply(cmd)
 *       → levels/pending → Transport.sendCommands(N + D, [levels…, pending…])
 *   Transport.onTickPacket(пакет N) → sim.apply(…) по командам пакета и ровно
 *       один sim.update(1000 / TICK_HZ) → отправка ввода для тика N + D
 *
 * УРОВНИ УХОДЯТ КАЖДЫМ ТИКОМ (дизайн §1.1). Сообщение ввода места k самодостаточно:
 * [move m, strafe s, turn t, trigger h] — текущие уровни — ВПЕРЕДИ всех команд места,
 * пришедших после предыдущей отправки, в порядке прихода (фронты и границы
 * уровней). В loopback уровень идёт фронтом («нажал — держится»), поэтому
 * «место молчит» для хоста неотличимо от «место отключилось»; с самодостаточным
 * сообщением правило хоста «нет сообщения → нейтрализация» — частный случай, а
 * восстановление после нейтрализованного тика автоматическое. Sim повтора
 * уровня не замечает: move/strafe/turn — присваивание, applyTrigger — состояние
 * (weapons.ts); пара «зажат, отпущен» в очереди тика — то же нажатие (commands.ts),
 * поэтому клик курка за тик доходит двумя границами.
 *
 * ПАКЕТ АТОМАРЕН И ОДНОРАЗОВ (transport.ts): N ≤ appliedTick — повтор, выброшен;
 * N === appliedTick + 1 — применить (команды по порядку + ровно один тик), затем
 * отправить ввод для N + D; N > appliedTick + 1 — stalled, пакет ждёт в одном
 * слоте; недостающий пришёл — оба по порядку. Дедупликация — по номеру тика:
 * команды не идемпотентны (fire, select).
 *
 * Лимит commandsPerSeatMax (64) на место в сообщении: уровни (3) всегда целы,
 * хвост команд обрезается и считается (droppedLocal). Чужое место (playerId ∉
 * seats этого клиента) — ошибка проводки: команда отброшена и посчитана, а не
 * ушла бы вести чужого оперативника (sink.ts).
 *
 * СООБЩЕНИЕ ВСЕГДА КОДИРУЕТСЯ. Кодировщик строгий: одна некодируемая команда —
 * и всё сообщение null (codec.ts), а с ним уровни и фронты тика: место молчит,
 * хост ждёт дедлайн — рывок у всех (гейт SUMWOLF-158). Поэтому очередь проходит
 * isEncodableCommand ДО сборки: некодируемая команда (delta NaN/±Inf, slot вне
 * 1..6, чужой вид) отброшена и посчитана (droppedLocal), остальное уходит.
 * Уровни проверяет ещё apply() — до очереди.
 *
 * ПЕРЕСБОРКА (SUMWOLF-160): reset(sim) — новый Sim с тем же сидом и составом,
 * applied −1, уровни и очередь сброшены, подписка на транспорт жива. Дальше
 * пакеты придут с 0 (реплей хоста после rejoin по журналу или desync — хеш
 * состояния разошёлся, checkpoint.ts) и применятся заново; повторов не бывает:
 * applied = −1. Ввод тика N + D, который драйвер шлёт на каждом применённом
 * пакете, в реплее опоздал бы — транспорт гостя подавляет его на время реплея
 * (ws-room.ts). Сим не сериализуется (ADR-0007 п. 7, «Журнал») — тот же сид, тот
 * же состав и журнал команд дают тот же Рейд.
 *
 * Проводка для точки сборки (SUMWOLF-155): `gate.open(driver)`,
 * `seatSinkOf(driver, k)`; кадр только читает `getSnapshot()`. Жизненный цикл
 * транспорта — здесь: dispose() отсоединяет и транспорт.
 */
import type { PlayerCommand } from '../sim/commands';
import { TICK_HZ } from '../sim/tick';
import { SQUAD_MAX, type PlayerId } from '../sim/types';
import { isEncodableCommand } from './codec';
import type { CommandSink } from './sink';
import type { TickPacket, Transport } from './transport';
import { COMMANDS_PER_SEAT_MAX, INPUT_DELAY_TICKS, INPUT_DELAY_TICKS_MAX } from './protocol';

/** Длительность тика, мс — та же единица, что TICK_MS в sim.ts (из листового tick.ts). */
const TICK_MS = 1000 / TICK_HZ;
/** Уровней на место в каждом сообщении: move, strafe, turn, trigger (SUMWOLF-312 — +strafe). */
const LEVELS_PER_SEAT = 4;

/** Sim с точки зрения драйвера: применить команду, продвинуть время. Настоящий Sim подходит. */
export interface TickableSim {
  apply(cmd: PlayerCommand): void;
  update(dtMs: number): void;
}

export interface LockstepDriverOptions {
  /** Комната: ввод → sendCommands, пакеты → onTickPacket. */
  readonly transport: Transport;
  /** Симуляция этого клиента: команды пакета применяются до тика. */
  readonly sim: TickableSim;
  /** Задержка ввода D: пакет N применён → уходит ввод тика N + D. */
  readonly inputDelayTicks?: number;
  /** Лимит команд на место в сообщении (уровни всегда целы). */
  readonly commandsPerSeatMax?: number;
  /** Места, которые ведёт этот клиент: хост — [0] (и геймпады общего экрана), гость — [своё]. */
  readonly seats?: readonly PlayerId[];
}

/** Счётчики драйвера — диагностика проводки. */
export interface LockstepDriverStats {
  /** Пакеты с тиком ≤ применённого. */
  readonly droppedDuplicates: number;
  /** Локальные отбраковки: сверх лимита на место, чужое место, некодируемая команда, до start, после dispose. */
  readonly droppedLocal: number;
}

/** Уровни места: то, что ввод держит, пока не сменит. */
interface Levels {
  move: -1 | 0 | 1;
  strafe: -1 | 0 | 1;
  turn: -1 | 0 | 1;
  trigger: boolean;
}

function isSeat(value: unknown): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SQUAD_MAX;
}

export class LockstepDriver implements CommandSink {
  private readonly transport: Transport;
  private sim: TickableSim;
  private readonly delay: number;
  private readonly perSeatMax: number;
  private readonly seats: readonly PlayerId[];
  private readonly levels: Levels[] = [];
  /** Команды после предыдущей отправки — фронты и границы уровней, в порядке прихода. */
  private pending: PlayerCommand[] = [];

  private started = false;
  private disposed = false;
  private applied = -1;
  private stalledFlag = false;
  /** Единственный слот пакета, пришедшего раньше недостающего. */
  private held: TickPacket | null = null;
  private readonly counters = { droppedDuplicates: 0, droppedLocal: 0 };

  constructor(opts: LockstepDriverOptions) {
    const delay = opts.inputDelayTicks ?? INPUT_DELAY_TICKS;
    if (!Number.isInteger(delay) || delay < 1 || delay > INPUT_DELAY_TICKS_MAX) {
      throw new Error(`LockstepDriver: inputDelayTicks ${String(opts.inputDelayTicks)} вне 1..${INPUT_DELAY_TICKS_MAX}`);
    }
    const perSeatMax = opts.commandsPerSeatMax ?? COMMANDS_PER_SEAT_MAX;
    if (!Number.isInteger(perSeatMax) || perSeatMax < LEVELS_PER_SEAT || perSeatMax > COMMANDS_PER_SEAT_MAX) {
      throw new Error(`LockstepDriver: commandsPerSeatMax ${String(opts.commandsPerSeatMax)} вне ${LEVELS_PER_SEAT}..${COMMANDS_PER_SEAT_MAX}`);
    }
    const seats = opts.seats ?? [0];
    if (seats.length === 0 || new Set(seats).size !== seats.length || !seats.every((seat) => isSeat(seat))) {
      throw new Error('LockstepDriver: seats — не набор разных мест Отряда');
    }
    this.transport = opts.transport;
    this.sim = opts.sim;
    this.delay = delay;
    this.perSeatMax = perSeatMax;
    this.seats = [...seats];
    for (const seat of this.seats) this.levelsOf(seat);
    this.transport.onTickPacket((packet) => this.onPacket(packet));
  }

  /** CommandSink: локальная команда. Уровни запоминаются, всё — в очередь до следующей отправки. */
  apply(cmd: PlayerCommand): void {
    if (this.disposed || cmd === null || typeof cmd !== 'object') {
      this.counters.droppedLocal++;
      return;
    }
    const seat = cmd.playerId ?? 0;
    if (!this.seats.includes(seat as PlayerId)) {
      this.counters.droppedLocal++; // чужое место: ошибка проводки (seatSinkOf), не ввод
      return;
    }
    switch (cmd.kind) {
      case 'move':
        if (cmd.dir !== -1 && cmd.dir !== 0 && cmd.dir !== 1) {
          this.counters.droppedLocal++;
          return;
        }
        this.levelsOf(seat).move = cmd.dir;
        break;
      case 'strafe':
        // Движение в стороны (SUMWOLF-312) — уровень наравне с move: уходит
        // каждым тиком, нейтрализация и переэмиссия — как у прочих уровней.
        if (cmd.dir !== -1 && cmd.dir !== 0 && cmd.dir !== 1) {
          this.counters.droppedLocal++;
          return;
        }
        this.levelsOf(seat).strafe = cmd.dir;
        break;
      case 'turn':
        if (cmd.dir !== -1 && cmd.dir !== 0 && cmd.dir !== 1) {
          this.counters.droppedLocal++;
          return;
        }
        this.levelsOf(seat).turn = cmd.dir;
        break;
      case 'trigger':
        if (cmd.held !== true && cmd.held !== false) {
          this.counters.droppedLocal++;
          return;
        }
        this.levelsOf(seat).trigger = cmd.held;
        break;
      default:
        break; // фронт (use, fire, switch, select, special, scheme, angleDelta) — только в очередь; кодируемость — в sendInput
    }
    this.pending.push(cmd);
  }

  /** Начать: подписка уже стоит (конструктор), ввод тиков 0..D−1 уходит сразу. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    for (let tick = 0; tick < this.delay; tick++) this.sendInput(tick);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pending = [];
    this.held = null;
    this.transport.dispose();
  }

  /** Последний применённый тик; −1 до первого пакета и после reset(). */
  get appliedTick(): number {
    return this.applied;
  }

  /**
   * Пересобрать Sim: новый объект (та же seed/Рейд/состав — собирает точка
   * сборки по start), applied −1, ячейка ожидания и очередь чисты, уровни
   * мест — в нейтраль. Подписка на транспорт не трогается: пакеты реплея
   * применятся как первые. После dispose() — noop.
   */
  reset(sim: TickableSim): void {
    if (this.disposed || sim === null || typeof sim !== 'object') return;
    this.sim = sim;
    this.applied = -1;
    this.held = null;
    this.stalledFlag = false;
    this.pending = [];
    this.levels.length = 0;
  }

  /** Пришёл пакет с пропуском: клиент стоит, пока недостающий не придёт. */
  get stalled(): boolean {
    return this.stalledFlag;
  }

  get stats(): LockstepDriverStats {
    return { ...this.counters };
  }

  /** Пакет от комнаты: дедупликация по номеру, ровно один тик на пакет. */
  private onPacket(packet: TickPacket): void {
    if (this.disposed || packet === null || typeof packet !== 'object') return;
    if (!this.started) {
      // Пакет раньше start(): ошибка порядка сборки — видна в счётчике, не в зависании.
      this.counters.droppedLocal++;
      return;
    }
    const tick = packet.tick;
    if (tick <= this.applied) {
      this.counters.droppedDuplicates++;
      return;
    }
    if (tick === this.applied + 1) {
      this.applyPacket(packet);
      while (this.held !== null && this.held.tick === this.applied + 1) {
        const next = this.held;
        this.held = null;
        this.applyPacket(next);
      }
      this.stalledFlag = this.held !== null;
      return;
    }
    // Пропуск: ждём недостающего. Слот один — остаётся ближайший тик.
    this.stalledFlag = true;
    if (this.held === null || tick < this.held.tick) this.held = packet;
  }

  /** Применить пакет: команды по порядку → ровно один тик → ввод тика N + D. */
  private applyPacket(packet: TickPacket): void {
    const commands = packet.commands;
    if (Array.isArray(commands)) for (const cmd of commands) this.sim.apply(cmd);
    this.sim.update(TICK_MS);
    this.applied = packet.tick;
    this.sendInput(packet.tick + this.delay);
  }

  /** Уровни места (старт: движение и поворот в нейтрали, курок отпущен); массив — по номеру места. */
  private levelsOf(seat: number): Levels {
    let level = this.levels[seat];
    if (level === undefined) {
      level = { move: 0, strafe: 0, turn: 0, trigger: false };
      this.levels[seat] = level;
    }
    return level;
  }

  /**
   * Собрать сообщение ввода тика: уровни мест ВПЕРЕДИ, затем очередь в порядке
   * прихода; лимит на место. Некодируемая команда очереди отбрасывается и
   * считается ДО сборки — иначе кодировщик отвергнул бы сообщение целиком, и
   * место потеряло бы уровни тика (гейт SUMWOLF-158). Граница мест — SQUAD_MAX:
   * свои места драйвер проверил в apply(), размер Отряда знает транспорт.
   */
  private sendInput(tick: number): void {
    const counts = new Uint8Array(SQUAD_MAX);
    const message: PlayerCommand[] = [];
    for (const seat of this.seats) {
      const level = this.levelsOf(seat);
      message.push({ kind: 'move', dir: level.move, playerId: seat });
      message.push({ kind: 'strafe', dir: level.strafe, playerId: seat });
      message.push({ kind: 'turn', dir: level.turn, playerId: seat });
      message.push({ kind: 'trigger', held: level.trigger, playerId: seat });
      counts[seat] = LEVELS_PER_SEAT;
    }
    for (const cmd of this.pending) {
      if (!isEncodableCommand(cmd, SQUAD_MAX)) {
        this.counters.droppedLocal++;
        continue;
      }
      const seat = cmd.playerId ?? 0;
      if ((counts[seat] ?? this.perSeatMax) >= this.perSeatMax) {
        this.counters.droppedLocal++;
        continue;
      }
      counts[seat] = (counts[seat] ?? 0) + 1;
      message.push(cmd);
    }
    this.pending = [];
    this.transport.sendCommands(tick, message);
  }
}
