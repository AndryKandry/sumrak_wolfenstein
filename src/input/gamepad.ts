/**
 * Ввод: геймпады мест 1–4 (SUMWOLF-150; ADR-0007 п. 5–6, баланс §7А.5).
 *
 * СОСТОЯНИЕ ПОСЛЕ SUMWOLF-257 (канон §4.4, решение владельца 2026-12-01):
 * локальное лобби общего экрана выведено из UI — привязка пада к месту жила
 * только в 'lobby' (pollLobby), и точка сборки теперь подаёт inLobby всегда
 * false. Пад никогда не привяжется: seats остаются пустыми, pollRaid/syncLost/
 * onBlur идут по boundSeats() — ни команд, ни исключений; ввод мест 1–4 мёртв
 * (в Сетевом Рейде место у каждого Игрока одно и своё, привязку решает хост).
 * Контроллер СОХРАНЁН В КОДЕ: возврат локального коопа — решение владельца
 * (ADR-0007 п. 9), тогда и только тогда этот файл снова заработает целиком.
 *
 * ГРАНИЦА ДЕТЕРМИНИЗМА — та же, что у клавиатуры и мыши (ADR-0007 п. 5):
 * Gamepad API не детерминирован и не выравнивается по тику — и не обязан.
 * Контроллер опрашивается раз в кадр (`poll`, точка сборки зовёт из игрового
 * цикла до шага sim), переводит состояние пада в те же команды (уровни и
 * фронты), они встают в очередь и применяются на границе тика. Sim пада не
 * видит: команда с пада на транспорте не отличается от команды с клавиатуры.
 * Каждое место шлёт через свой приёмник места — `seatSinkOf` (net/sink.ts)
 * ставит `playerId` на каждую команду.
 *
 * МАППИНГ (Standard Gamepad; ратификация — SUMWOLF-157 §7А.5 + SUMWOLF-150;
 * SUMWOLF-312 — левый стик X и D-крест ←/→ ведут движение в стороны, как A/D
 * клавиатуры — стандарт двойного стика: левый стик движение, правый камера):
 *
 *   Левый стик Y / D-крест ↑/↓   move ±1        уровень (цифровой, после зоны)
 *   Левый стик X / D-крест ←/→   strafe ±1      уровень (−1 влево, +1 вправо)
 *   Правый стик X                angleDelta     фронт (ось × темп [К] × dt кадра)
 *   Правый стик Y                pitchDelta     фронт (ось × темп [К] × dt кадра,
 *                                               остаток — в аккумуляторе канала;
 *                                               SUMWOLF-300, ADR-0010 §Ж.3)
 *   RT (7)                       trigger        уровень (курок)
 *   LT (6)                       pitchSet 0     фронт (сброс Наклона в нейтраль;
 *                                               ADR-0010 §Ж.3 — LT свободен
 *                                               был, назначен решением 300)
 *   A (0)                        use            фронт
 *   B (1)                        switch         фронт
 *   X (2)                        scheme         фронт
 *   LB (4)                       special        фронт
 *   RB (5)                       select slot 2 («Судья») — фронт
 *   Start (9)                    пауза — НЕ команда: колбэк точки сборки (ui)
 *
 *  - A — «использовать» и в бою, и привязка пада в лобби (ниже): строка
 *    §7А.5 «RT или A → trigger» не действует — A занят привязкой и
 *    использованием, курок один на RT. Правка строки §7А.5 — game-designer,
 *    не здесь (SUMWOLF-150).
 *  - Y (3) свободна: команды перезарядки в контракте нет (sim/commands.ts —
 *    решает game-designer). LT (6) занят Наклоном с SUMWOLF-300: строка
 *    «LT свободен» §7А.5 не действует — правка строки §7А.5 — game-designer,
 *    не здесь (прецедент A).
 *
 * ПРИВЯЗКА ПАДА К МЕСТУ — по нажатию A в лобби: первый свободный пад → первое
 * незанятое место 1..4. Привязка по `gamepad.id` + `index` (ADR-0007 п. 5):
 * браузер не гарантирует индекс после переподключения, поэтому каждый опрос
 * место ищет свой пад по id. `gamepad.id` — поверхность фингерпринтинга: не
 * пишется в хранилище, не уходит в сеть, не логируется. Место 0 (клавиатура
 * и мышь Игрока 1) падом не занимается (§7А.6: пад-соло — вопрос лобби).
 *
 * НЕЙТРАЛИЗАЦИЯ (`move 0`, `turn 0`, `trigger false`) — commands.ts: ввод
 * обязан отпустить курки там же, где сбрасывает намерения:
 *  - уход из активности Рейда — уровни всех мест сбрасываются; возврат в
 *    активность переэмиссирует текущие уровни (пад могли отпустить под
 *    паузой — иначе оперативник шёл бы с чужим «зажатым» стиком);
 *  - `blur` окна — то же, немедленно;
 *  - пад пропал из `getGamepads()` — в Рейде место нейтрализуется, привязка
 *    остаётся (тот же пад — тот же оперативник, ADR-0007 п. 8); в лобби
 *    место освобождается — занятым призрачным падом оно быть не должно.
 *
 * Потоки UI (лобби) — узкий набор методов (seatPad/onSeatsChanged/
 * onLobbyInput): после SUMWOLF-257 ui-потребителя нет (лобби выведено, тип
 * LobbyPadSource из ui/types.ts снят), методы остаются в составе сохранённого
 * контроллера — input и ui не импортируют друг друга и без структурного
 * контракта.
 */
import { seatSinkOf, type CommandSink } from '../net/sink';
import type { IntentDir } from '../sim/commands';
import { PITCH, PLAYER } from '../sim/data/stats';
import { SQUAD_MAX, type PlayerId } from '../sim/types';

/**
 * Числа [К] ввода пада — живут здесь (§7А.5), как SENS_RAD_PER_PX у мыши;
 * исключение — Наклон (SUMWOLF-300): темп правого стика Y и единица — блок
 * PITCH stats.ts (ADR-0010 §Ж.3: [К] — единый источник, input импортирует).
 */
export const GAMEPAD = {
  /**
   * [К] Мёртвая зона обоих стиков: браузер отдаёт оси сырыми, без зоны —
   * дрейф стика в покое вёл бы оперативника. 0,2 — допуск с запасом над
   * дрейфом исправного пада (§7А.5, У-2).
   */
  deadZone: 0.2,
  /**
   * [К] Скорость взгляда правым стиком при полном отклонении — паритет с
   * клавишами (§7А.5, У-3): читается от PLAYER.turnSpeedRadPerSec (stats.ts,
   * владелец game-designer), чтобы темп поворота жил в одном месте.
   */
  lookSpeedRadPerSec: PLAYER.turnSpeedRadPerSec,
  /** Порог аналогового курка RT: меньше хода — курок отпущен. */
  triggerThreshold: 0.5,
} as const;

/** Standard Gamepad: индексы осей. */
const AXIS_LEFT_X = 0;
const AXIS_LEFT_Y = 1;
const AXIS_RIGHT_X = 2;
const AXIS_RIGHT_Y = 3;

/** Standard Gamepad: индексы кнопок. */
const BTN_A = 0;
const BTN_B = 1;
const BTN_X = 2;
const BTN_LB = 4;
const BTN_RB = 5;
const BTN_LT = 6;
const BTN_RT = 7;
const BTN_START = 9;
const BTN_PAD_UP = 12;
const BTN_PAD_DOWN = 13;
const BTN_PAD_LEFT = 14;
const BTN_PAD_RIGHT = 15;

/** Действие пада в лобби: тот же набор литералов, что `LobbyPadAction` (ui). */
export type LobbyPadAction = 'up' | 'down' | 'confirm';

/** Настройки контроллера от точки сборки. */
export interface GamepadControllerDeps {
  /** Канал ввода (вентиль InputGate): команды мест уходят в него. */
  readonly sink: CommandSink;
  /** «Рейд идёт»: команды и нейтрализация — только при true. */
  readonly isActive: () => boolean;
  /**
   * «Открыт экран „Лобби“»: только там пад привязывается к месту. После
   * SUMWOLF-257 лобби выведено из UI — точка сборки подаёт всегда false
   * (см. заголовок файла).
   */
  readonly inLobby: () => boolean;
  /** Start (9): пауза — не команда, зовёт ui (ADR-0007 п. 5). */
  readonly onPause?: () => void;
  /**
   * Место потеряло пад в Рейде (DESIGN.md §4.12.2, SUMWOLF-220): номер места —
   * на ПЕРЕХОДЕ состояния, не на каждом опросе без пада. В лобби колбэка нет:
   * там место освобождается (unbind), потерянных мест Рейда из него не
   * следует. Точка сборки ведёт по этим переходам пул lostSeats для HUD-ряда
   * (крест icon:cross-off, §4.12.1) и плашки «Игрок N отключился».
   */
  readonly onSeatLost?: (seat: number) => void;
  /** Пад места вернулся — тот же пад, то же место (ADR-0007 п. 8). */
  readonly onSeatBack?: (seat: number) => void;
}

/** Канал одного места: уровни движения (вперёд/в стороны)/поворота/курка и фронты изменений. */
class SeatChannel {
  move: IntentDir = 0;
  strafe: IntentDir = 0;
  turn: IntentDir = 0;
  trigger = false;
  /**
   * Аккумулятор остатка Наклона (ADR-0010 §Ж.3), единицы 1/256: ось × темп
   * [К] × dt кадра редко даёт целое (1,25·256/60 ≈ 5,33 ед/тик) — дробь
   * меньше единицы ждёт следующего опроса, в sim уходят целые. Как мышиный
   * аккумулятор (mouse.ts), но на канал: у каждого места свой стик.
   */
  pitchAcc = 0;

  constructor(readonly sink: CommandSink) {}

  setMove(dir: IntentDir): void {
    if (dir === this.move) return;
    this.move = dir;
    this.sink.apply({ kind: 'move', dir });
  }

  /** Движение в стороны (SUMWOLF-312): −1 влево, +1 вправо — уровень. */
  setStrafe(dir: IntentDir): void {
    if (dir === this.strafe) return;
    this.strafe = dir;
    this.sink.apply({ kind: 'strafe', dir });
  }

  setTurn(dir: IntentDir): void {
    if (dir === this.turn) return;
    this.turn = dir;
    this.sink.apply({ kind: 'turn', dir });
  }

  setTrigger(held: boolean): void {
    if (held === this.trigger) return;
    this.trigger = held;
    this.sink.apply({ kind: 'trigger', held });
  }

  /**
   * Наклон за кадр от правого стика Y (ADR-0010 §Ж.3): темп [К]
   * PITCH.padSlopePerSec (наклонов/с) × PITCH.unitsPerSlope → единицы/с,
   * × dt кадра → приращение; целая часть — команда, остаток — здесь.
   */
  addPitch(axis: number, dtSec: number): void {
    const acc = this.pitchAcc + axis * PITCH.padSlopePerSec * PITCH.unitsPerSlope * dtSec;
    const units = Math.trunc(acc);
    this.pitchAcc = acc - units;
    if (units !== 0) this.sink.apply({ kind: 'pitchDelta', delta: units });
  }

  /** Сброс всех уровней места (нейтрализация ADR-0007 п. 5). */
  neutralize(): void {
    this.setMove(0);
    this.setStrafe(0);
    this.setTurn(0);
    this.setTrigger(false);
    this.pitchAcc = 0; // остаток Наклона — тоже проводка: на нейтрализации сбрасывается
  }

  /**
   * Переэмиссия текущих уровней: после возврата в активность sim обязан
   * увидеть уровень, совпадающий с физическим состоянием пада (стик могли
   * отпустить под паузой — тогда уйдёт 0, и оперативник не «залипнет»).
   */
  reemit(): void {
    this.sink.apply({ kind: 'move', dir: this.move });
    this.sink.apply({ kind: 'strafe', dir: this.strafe });
    this.sink.apply({ kind: 'turn', dir: this.turn });
    this.sink.apply({ kind: 'trigger', held: this.trigger });
  }
}

/** Привязка места: пад опознаётся по id, индекс — подсказка поиска. */
interface PadBinding {
  readonly id: string;
  index: number;
}

/** Кнопки пада на прошлом опросе — источник фронтов. */
type PadRead = readonly boolean[];

/** Место 0 — клавиатура и мышь Игрока 1: пад его не занимает. */
const FIRST_PAD_SEAT = 1;

export class GamepadController {
  /**
   * Привязки по НОМЕРУ места: индекс 0 — место клавиатуры (всегда null),
   * 1..SQUAD_MAX−1 — места геймпадов.
   */
  private readonly seats: (PadBinding | null)[];

  /** Каналы мест — по приёмнику на место (seatSinkOf ставит playerId). */
  private readonly channels = new Map<number, SeatChannel>();
  /** Последнее чтение кнопок по месту — источник фронтов. */
  private readonly reads = new Map<number, PadRead>();
  /** Места с потерянным в Рейде падом (§4.12.2): состояние, не каждый опрос. */
  private readonly lost: boolean[] = new Array(SQUAD_MAX).fill(false) as boolean[];
  /** Прошлая активность: фронты переэмиссии/нейтрализации. */
  private active = false;
  private readonly seatListeners: (() => void)[] = [];
  private readonly lobbyListeners: ((seat: number, action: LobbyPadAction) => void)[] = [];

  constructor(private readonly deps: GamepadControllerDeps) {
    this.seats = Array.from({ length: SQUAD_MAX }, () => null);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('blur', this.onBlur);
  }

  // ── Поток к лобби (структурно = LobbyPadSource, ui/types.ts) ────────────

  /** Пад, привязанный к месту (индекс в getGamepads()); null — место свободно. */
  seatPad(seat: number): number | null {
    const binding = this.seats[seat];
    return binding === undefined || binding === null ? null : binding.index;
  }

  onSeatsChanged(listener: () => void): void {
    this.seatListeners.push(listener);
  }

  onLobbyInput(listener: (seat: number, action: LobbyPadAction) => void): void {
    this.lobbyListeners.push(listener);
  }

  /**
   * Места с потерянным в Рейде падом, по возрастанию (§4.12.2). Точка сборки
   * читает список на старте Рейда, чтобы засеять свой пул для HUD-ряда: пад,
   * потерянный в прошлом Рейде и не вернувшийся, — потерян и в новом.
   */
  lostSeats(): number[] {
    const seats: number[] = [];
    for (let seat = FIRST_PAD_SEAT; seat < SQUAD_MAX; seat += 1) {
      if (this.lost[seat] === true) seats.push(seat);
    }
    return seats;
  }

  // ── Опрос ────────────────────────────────────────────────────────────────

  /**
   * Опрос всех падов — раз в кадр, из игрового цикла точки сборки, до шага
   * sim. Без Gamepad API в среде (мини-DOM смоуков) — тихий no-op: пада нет —
   * места 1..4 в лобби просто ждут.
   */
  poll(dtMs: number): void {
    const pads = readPads();
    if (pads === null) return;

    // Привязки ищут свой пад по id: индекс после переподключения не гарантирован.
    this.resolveBindings(pads);

    const active = this.deps.isActive();
    if (active !== this.active) {
      this.active = active;
      // Возврат в Рейд — уровни переэмиссируются; уход — нейтрализация.
      for (const seat of this.boundSeats()) {
        const channel = this.channel(seat);
        if (active) channel.reemit();
        else channel.neutralize();
      }
    }

    if (this.deps.inLobby()) {
      this.pollLobby(pads);
      return; // в лобби боевых команд нет: место только занимает пад
    }
    if (active) this.pollRaid(pads, dtMs);
    else this.syncLost(pads);
  }

  /** Отвал фокуса окна: курки и стики всех мест отпущены (ADR-0007 п. 5). */
  private onBlur = (): void => {
    for (const seat of this.boundSeats()) this.channel(seat).neutralize();
  };

  // ── Лобби: привязка по A, отвязка по B, навигация D-крестом ─────────────

  private pollLobby(pads: readonly (Gamepad | null)[]): void {
    // Призрачная привязка (пад отключили в лобби): место освобождается.
    for (const seat of this.boundSeats()) {
      if (this.padOfSeat(seat, pads) === null) this.unbind(seat);
    }

    for (let index = 0; index < pads.length; index += 1) {
      const pad = pads[index];
      if (pad === undefined || pad === null) continue;
      const seat = this.seatOfIndex(index, pads);
      if (seat === null) {
        // Свободный пад: A — занять первое незанятое место 1..4. Снимок кнопок
        // сохраняется до фронта: то же нажатие A не подтверждает класс сразу —
        // подтверждение будет следующим нажатием.
        if (held(pad, BTN_A) && this.bindFreeSeat(pad.id, index)) {
          this.reads.set(this.seatOfId(pad.id) as number, readButtons(pad));
          this.notifySeats();
        }
        continue;
      }
      const previous = this.reads.get(seat);
      const current = readButtons(pad);
      this.reads.set(seat, current);
      // B — освободить место (игрок передумал); уровни места уже нулевые.
      if (edge(current, previous, BTN_B)) {
        this.unbind(seat);
        continue;
      }
      if (edge(current, previous, BTN_PAD_UP)) this.emitLobby(seat, 'up');
      if (edge(current, previous, BTN_PAD_DOWN)) this.emitLobby(seat, 'down');
      if (edge(current, previous, BTN_A)) this.emitLobby(seat, 'confirm');
    }
  }

  private emitLobby(seat: number, action: LobbyPadAction): void {
    for (const listener of this.lobbyListeners) listener(seat, action);
  }

  /** Первый незанятый пад → первое незанятое место 1..4 (ратификация 150). */
  private bindFreeSeat(id: string, index: number): boolean {
    for (let seat = FIRST_PAD_SEAT; seat < SQUAD_MAX; seat += 1) {
      if (this.seats[seat] === null) {
        this.seats[seat] = { id, index };
        return true;
      }
    }
    return false;
  }

  private unbind(seat: number): void {
    this.seats[seat] = null;
    this.reads.delete(seat);
    // Место ушло вместе с падом (лобби): отметку потери снимаем без события —
    // потерянных мест Рейда из лобби не следует (§4.12.2).
    this.lost[seat] = false;
    this.notifySeats();
  }

  private notifySeats(): void {
    for (const listener of this.seatListeners) listener();
  }

  // ── Рейд: оси и кнопки → команды места ───────────────────────────────────

  private pollRaid(pads: readonly (Gamepad | null)[], dtMs: number): void {
    const dtSec = Math.max(dtMs, 0) / 1000;
    for (const seat of this.boundSeats()) {
      const pad = this.padOfSeat(seat, pads);
      if (pad === null) {
        // Пад пропал: нейтрализация сейчас (вентиль ещё открыт), привязка —
        // остаётся: тот же пад вернёт то же место (ADR-0007 п. 8). Состояние
        // «пад потерян» — для HUD-ряда и плашки (§4.12.2): на переходе.
        this.channel(seat).neutralize();
        this.markLost(seat, true);
        continue;
      }
      this.markLost(seat, false);
      const channel = this.channel(seat);
      const previous = this.reads.get(seat);
      const current = readButtons(pad);
      this.reads.set(seat, current);
      // Левый стик и D-крест — цифровые уровни после мёртвой зоны [К]:
      // скорость задаёт sim, как клавишам (§7А.5). Ось Y у стика инвертирована
      // (вперёд — −1), поэтому знак оси переворачивается: вперёд — +1.
      channel.setMove(dir(-axisValue(pad, AXIS_LEFT_Y), BTN_PAD_UP, BTN_PAD_DOWN, current));
      // Левый стик X и D-крест ←/→ — движение в стороны (SUMWOLF-312): плюс
      // оси (стик вправо) — вправо, как A/D клавиатуры; поворот — только
      // правый стик. D-крест ←/→ ведёт ту же ось, знаки — по кнопкам.
      channel.setStrafe(dir(axisValue(pad, AXIS_LEFT_X), BTN_PAD_RIGHT, BTN_PAD_LEFT, current));
      // Правый стик — приращение угла: ось × темп [К] × dt кадра (§7А.5).
      // Плюс оси (стик вправо) — по часовой, как рост угла оперативника.
      const look = deadzoned(axisValue(pad, AXIS_RIGHT_X)) * GAMEPAD.lookSpeedRadPerSec * dtSec;
      if (look !== 0) channel.sink.apply({ kind: 'angleDelta', delta: look });
      // Правый стик Y — Наклон взгляда (SUMWOLF-300, ADR-0010 §Ж.3): ось ×
      // темп [К] 1,25 наклонов/с × dt кадра, остаток — в аккумуляторе канала.
      // Ось Y стика инвертирована, как у левого стика (вверх — −1), а «вверх»
      // — наклон вверх (плюс): знак оси переворачивается. Темп вертикали —
      // свой [К] (PITCH.padSlopePerSec), не PLAYER.turnSpeedRadPerSec:
      // вертикальная наводка требует точности, а не скорости.
      channel.addPitch(-deadzoned(axisValue(pad, AXIS_RIGHT_Y)), dtSec);
      channel.setTrigger(held(pad, BTN_RT));
      if (edge(current, previous, BTN_A)) channel.sink.apply({ kind: 'use' });
      if (edge(current, previous, BTN_B)) channel.sink.apply({ kind: 'switch' });
      if (edge(current, previous, BTN_X)) channel.sink.apply({ kind: 'scheme' });
      if (edge(current, previous, BTN_LB)) channel.sink.apply({ kind: 'special' });
      if (edge(current, previous, BTN_RB)) channel.sink.apply({ kind: 'select', slot: 2 });
      // LT — сброс Наклона в нейтраль (SUMWOLF-300, ADR-0010 §Ж.3): фронт,
      // абсолютная команда pitchSet 0 (канал stateless к состоянию sim).
      if (edge(current, previous, BTN_LT)) channel.sink.apply({ kind: 'pitchSet', pitch: 0 });
      if (edge(current, previous, BTN_START)) this.deps.onPause?.();
    }
  }

  // ── Привязки и чтение пада ──────────────────────────────────────────────

  /**
   * Перевести место в состояние «пад потерян/вернулся» и сообщить наружу
   * только на переходе (§4.12.2): отключение/подключение порождает событие
   * один раз, не на каждом опросе Gamepad API.
   */
  private markLost(seat: number, lost: boolean): void {
    if (this.lost[seat] === lost) return;
    this.lost[seat] = lost;
    if (lost) this.deps.onSeatLost?.(seat);
    else this.deps.onSeatBack?.(seat);
  }

  /**
   * Синхронизация отметок потери ВНЕ лобби и Рейда (меню, исходы, брифинг,
   * пауза) — ТОЛЬКО СТИРАНИЕ: вернувшийся там пад снимает отметку молча, без
   * колбэков — иначе на старте следующего Рейда ряд показал бы ложный крест
   * по палу, потерянному в прошлом Рейде (§4.12.2). Ставить отметку здесь
   * нельзя: пад, пропавший под паузой/на экране исхода, — «потерян» без
   * креста в кадре, и молчаливая запись дала бы на возврате плашку
   * «подключился» без видимого «отключился». Пропавший вне Рейда пад
   * остаётся потерянным: флаг true сеется в пул Рейда молча, крест честен.
   */
  private syncLost(pads: readonly (Gamepad | null)[]): void {
    for (const seat of this.boundSeats()) {
      if (this.padOfSeat(seat, pads) !== null) this.lost[seat] = false;
    }
  }

  /** Занятые места (1..4) по возрастанию. */
  private boundSeats(): number[] {
    const seats: number[] = [];
    for (let seat = FIRST_PAD_SEAT; seat < SQUAD_MAX; seat += 1) {
      if (this.seats[seat] !== null) seats.push(seat);
    }
    return seats;
  }

  /** Обновить индексы привязок: место ищет свой пад по id среди свободных. */
  private resolveBindings(pads: readonly (Gamepad | null)[]): void {
    for (const seat of this.boundSeats()) {
      const binding = this.seats[seat];
      if (binding === undefined || binding === null) continue;
      if (pads[binding.index]?.id === binding.id) continue; // на месте
      const found = this.freeIndexOfId(pads, binding.id, seat);
      if (found === null) continue; // пад пропал: разручат pollLobby/pollRaid
      binding.index = found;
    }
  }

  /** Индекс пада с этим id, не приходящегося другому месту; null — нет. */
  private freeIndexOfId(pads: readonly (Gamepad | null)[], id: string, seat: number): number | null {
    for (let index = 0; index < pads.length; index += 1) {
      const pad = pads[index];
      if (pad === undefined || pad === null || pad.id !== id) continue;
      const owner = this.seatOfId(id);
      if (owner === null || owner === seat) return index;
    }
    return null;
  }

  /** Место пада с этим id; null — пад не привязан. */
  private seatOfId(id: string): number | null {
    for (let seat = FIRST_PAD_SEAT; seat < SQUAD_MAX; seat += 1) {
      if (this.seats[seat]?.id === id) return seat;
    }
    return null;
  }

  /** Место пада, стоящего сейчас на этом индексе; null — пад не привязан. */
  private seatOfIndex(index: number, pads: readonly (Gamepad | null)[]): number | null {
    const id = pads[index]?.id;
    return id === undefined ? null : this.seatOfId(id);
  }

  /** Живой пад места: по актуальному индексу привязки. */
  private padOfSeat(seat: number, pads: readonly (Gamepad | null)[]): Gamepad | null {
    const binding = this.seats[seat];
    if (binding === undefined || binding === null) return null;
    const pad = pads[binding.index];
    return pad !== undefined && pad !== null && pad.id === binding.id ? pad : null;
  }

  /** Канал места — лениво: приёмник места (seatSinkOf) помнит playerId. */
  private channel(seat: number): SeatChannel {
    const id = seat as PlayerId;
    let channel = this.channels.get(id);
    if (channel === undefined) {
      channel = new SeatChannel(seatSinkOf(this.deps.sink, id));
      this.channels.set(id, channel);
    }
    return channel;
  }
}

// ── Чтение Gamepad API (без него — тихий отказ, состояние среды) ────────────

/**
 * Список падов среды; null — API нет или оно не зовётся (мини-DOM смоуков,
 * встраиваемая страница): пада нет — места 1..4 ждут, ввод не падает.
 */
function readPads(): readonly (Gamepad | null)[] | null {
  if (typeof navigator === 'undefined') return null;
  const source = (navigator as Navigator & { getGamepads?: unknown }).getGamepads;
  if (typeof source !== 'function') return null;
  try {
    return navigator.getGamepads();
  } catch {
    return null;
  }
}

/** Ось по индексу: не число (дрейф/сбой) — 0. */
function axisValue(pad: Gamepad, axis: number): number {
  const value = pad.axes[axis];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Уровень кнопки: pressed или аналоговый ход за порогом курка. */
function held(pad: Gamepad, button: number): boolean {
  const state = pad.buttons[button];
  if (state === undefined) return false;
  if (state.pressed) return true;
  // Аналоговый ход за порогом курка — оба триггера: RT — курок огня (уровень),
  // LT — сброс Наклона (фронт по edge() — снимок кнопок его же читает):
  // полуход обоих считается зажатием, как у цифровых кнопок pressed.
  return (
    (button === BTN_RT || button === BTN_LT) &&
    typeof state.value === 'number' &&
    state.value >= GAMEPAD.triggerThreshold
  );
}

/** Снимок всех кнопок пада: true — зажата (уровень, фронты — по двум опросам). */
function readButtons(pad: Gamepad): PadRead {
  const buttons: boolean[] = [];
  for (let index = 0; index < pad.buttons.length; index += 1) buttons.push(held(pad, index));
  return buttons;
}

/** Фронт кнопки: зажата сейчас и не была зажата на прошлом опросе. */
function edge(current: PadRead, previous: PadRead | undefined, button: number): boolean {
  return current[button] === true && previous?.[button] !== true;
}

/** Ось после мёртвой зоны [К]: −1/0/1. */
function deadzoned(value: number): number {
  if (Math.abs(value) <= GAMEPAD.deadZone) return 0;
  return value > 0 ? 1 : -1;
}

/** Цифровой уровень оси + D-крест: сумма обрезается до −1/0/1. */
function dir(
  axis: number,
  positive: number,
  negative: number,
  buttons: PadRead,
): IntentDir {
  const sum = deadzoned(axis) + (buttons[positive] === true ? 1 : 0) - (buttons[negative] === true ? 1 : 0);
  return sum > 0 ? 1 : sum < 0 ? -1 : 0;
}
