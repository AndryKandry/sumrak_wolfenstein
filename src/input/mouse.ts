/**
 * Ввод: мышь (SUMWOLF-8/5) → команды. Mouse-look — приращение угла
 * (AngleDeltaCmd, фронт: несколько команд за тик складываются в sim), ЛКМ —
 * курок уровня (TriggerCmd, пара mousedown/mouseup).
 *
 * SENS — [К] чувствительность мыши, ПРОСТАЯ: фиксированный множитель
 * «радиан на пиксель», без настроек. Чувствительность — дело ввода: команда
 * несёт готовое приращение в радианах, sim не знает ни пикселей, ни настроек
 * (контракт AngleDeltaCmd).
 *
 * НАКЛОН ВЗГЛЯДА по Y (SUMWOLF-300, ADR-0010 §Ж.1): движение по вертикали —
 * PitchDeltaCmd ЦЕЛЫМИ единицами 1/256. Темп — [К] PITCH.mouseSlopePerPx
 * (stats.ts, владелец game-designer; тот же численный коэффициент, что
 * SENS_RAD_PER_PX, но домены rad/px и slope/px разные — отдельное поле).
 * Знак — дефолт Doom: мышь вверх = наклон вверх (ось Y страницы против:
 * движение вверх даёт movementY < 0, поэтому знак переворачивается, как ось
 * Y стика в gamepad.ts). Отклонение от float-прецедента AngleDeltaCmd —
 * сознательное (ADR-0010 §Б): приращение копится в АККУМУЛЯТОРЕ КАНАЛА —
 * остаток меньше единицы ждёт следующего события (локальное состояние
 * клиента, ADR-0002 разрешает презентацию ввода), в sim уходят целые
 * единицы — одинаковый поток значений у всех клиентов и i16-хеш без f64-
 * битов. Сброс аккумулятора — release() (потеря фокуса/активности), как у
 * lastX/lastY.
 *
 * Кнопки: ЛКМ — курок, ПКМ — особая способность класса (SpecialCmd, фронт;
 * клавиатурный fallback — G, keyboard.ts). Уровень ЛКМ сообщает в общий с
 * клавиатурой агрегат (trigger.ts, ревью SUMWOLF-8): TriggerCmd уходит один,
 * на фронте суммы «клавиатура ИЛИ мышь» — иначе отпускание F при зажатой ЛКМ
 * снимало курок. Контекстное меню браузера на ПКМ глушится, пока Рейд идёт.
 *
 * ЗАХВАТ КУРСОРА (SUMWOLF-65; ADR-0006, «Дополнение — захват курсора»).
 * Пока Рейд идёт, курсор захвачен кадром: его не видно, приращение —
 * e.movementX, край окна не предел, обратный ход мыши к краю не крутит взгляд
 * назад. Захват — локальное состояние клиента: команда та же (AngleDeltaCmd),
 * по сети не ходит, детерминизм и кооп не затронуты (ADR-0002).
 *  - Кадр передаёт точка сборки (main.ts): сам input элементы страницы не
 *    ищет (ADR-0006 п. 1–2). Она же решает, когда захватывать, — это её
 *    политика: requestLock() из жеста пользователя при входе в 'game',
 *    releaseLock() вне 'game'.
 *  - Захват запрашивается с unadjustedMovement (сырой ввод без ускорения ОС);
 *    опция не поддерживается — повтор без неё, и дальше на этой странице
 *    сразу без неё. Захват отказан либо API нет в среде (automation, мини-DOM
 *    смоуков) — Рейд идёт БЕЗ захвата, прежней схемой: отказ — состояние
 *    среды, а не ошибка игры.
 *  - Потеря захвата в 'game' не по воле игры — Esc (браузер снимает захват
 *    сам, keydown до страницы может не дойти), Alt-Tab, потеря фокуса окна —
 *    onLockLost(): точка сборки ставит Рейд на паузу (DESIGN §4.10).
 *  - Первое событие после захвата и после потери фокуса команду не даёт:
 *    на входе в захват браузер может прислать выброс приращения.
 *
 * Потеря фокуса окна — курок отпускается, приращения сбрасываются.
 */
import type { CommandSink } from '../net/sink';
import { PITCH } from '../sim/data/stats';
import { triggerAggregateOf, type TriggerAggregate } from './trigger';

/**
 * [К] Чувствительность мыши, радиан на пиксель: 0,0017 ≈ 0,097°/px — поворот
 * на 90° за 924 px проводки (180° — 1848 px). Значение и полоса — спека
 * баланса §3.4 (docs/balance-slice-v1.md), владелец — game-designer
 * (SUMWOLF-102). Полоса 0,00169…0,0025 рад/px: низ — досягаемость по критерию
 * У-1 (90° проводкой от края до края кадра с запасом ≥ 3°; ниже 0,00169 запаса
 * нет), верх — точность (1 px ≤ 1/7 полуширины самого точного разброса).
 * 0,0017 — у низа полосы: без захвата курсора снижать некуда — возврат курсора
 * к краю окна крутит взгляд обратно. С захватом (SUMWOLF-65) этот предел снят —
 * пересмотр значения за game-designer.
 */
const SENS_RAD_PER_PX = 0.0017;

/** Кнопка огня — ЛКМ. */
const FIRE_BUTTON = 0;
/** Кнопка особой способности класса — ПКМ (SpecialCmd; клавиатурный fallback — G). */
const SPECIAL_BUTTON = 2;

/** Настройки контроллера от точки сборки. */
export interface MouseControllerOptions {
  /**
   * Захват курсора снят не по воле игры, пока Рейд идёт: браузер — по Esc,
   * система — при потере фокуса окна (Alt-Tab, смена рабочего стола). Точка
   * сборки ставит Рейд на паузу (DESIGN §4.10). Не вызывается при отказе
   * захвата (его и не было) и при выходе из 'game' через releaseLock().
   */
  readonly onLockLost?: () => void;
}

export class MouseController {
  /** Позиция последнего события без захвата: приращение — разница с предыдущим. */
  private lastX: number | null = null;
  private lastY: number | null = null;
  /**
   * Аккумулятор остатка Наклона (ADR-0010 §Ж.1) в единицах 1/256: дробь,
   * набранная проводкой по Y, но не дотянувшая до целой единицы, ждёт
   * следующего события; в sim уходят только целые. < 1 по модулю — знака
   * «перелив» нет: Math.trunc снимает целую часть, остаток снова в (−1, 1).
   */
  private pitchAcc = 0;
  private triggerHeld = false;
  /** Общий с клавиатурой агрегат курка (trigger.ts) — канал ввода точки сборки. */
  private readonly trigger: TriggerAggregate;
  /** Кадр Рейда — элемент, которому отдаётся курсор. */
  private readonly canvas: HTMLCanvasElement;
  private readonly options: MouseControllerOptions;
  /**
   * Захват доступен в этой среде: API есть у кадра и у документа. Без него
   * (мини-DOM смоуков, встраиваемый браузер) контроллер работает прежней
   * схемой — по clientX, а requestLock/releaseLock ничего не делают.
   */
  private readonly canLock: boolean;
  /** Курсор захвачен — по последнему событию pointerlockchange. */
  private locked = false;
  /**
   * Счётчик попыток захвата: номер каждой уникален и только растёт — сброс
   * в ноль возвращал бы повтору номер отказавшей попытки, и поздний отказ
   * засчитывался бы повтору.
   */
  private attemptSeq = 0;
  /**
   * Попытка, ответ на которую ещё засчитывается; 0 — попытки нет (ответ
   * получен либо попытка отменена). Отклонённый промис относится к своей
   * попытке: поздний отказ не сбивает новый запрос и не даёт второго повтора.
   */
  private pendingAttempt = 0;
  /**
   * Ожидаемая попытка вернула промис: её отказ приходит им, а событие
   * pointerlockerror лишь дублирует его. Которой попытке принадлежит событие,
   * не известно — прочесть его после повтора значило бы принять отказ
   * прошлой попытки за отказ повтора. Поэтому событие читается только у
   * попытки без промиса (так отвечает браузер со старым API).
   */
  private attemptPromised = false;
  /** Попытка, ответ на которую ожидается, — с unadjustedMovement. */
  private lockRaw = false;
  /**
   * Ожидаемая попытка — повтор без опции после отказа попытки с ней. Её
   * успех подтверждает, что опцию браузер не поддерживает (rawDenied).
   */
  private rawRetry = false;
  /**
   * Браузер отказал в unadjustedMovement, а без опции захват дал: дальше на
   * этой странице просим сразу без неё. Иначе каждый захват заканчивался бы
   * отказом (Firefox пишет об отказе предупреждение в консоль).
   */
  private rawDenied = false;
  /** Захват снят игрой (releaseLock), событие ещё не пришло: это не потеря. */
  private exitPending = false;
  /** Захват снова просят, пока снятие в полёте: запросить по событию снятия. */
  private relockAfterExit = false;
  /** Сколько ближайших событий mousemove не дают команду (после захвата и потери фокуса). */
  private skipMoves = 0;

  /**
   * @param sink     приёмник команд (loopback, будущий кооп — транспорт);
   * @param isActive готовность к вводу: Рейд идёт, оверлеи UI скрыты
   *                 (в main.ts — `() => screens.state === 'game'`). Пока
   *                 false, мышь не шлёт команд; при снятии активности курок
   *                 отпускается сам. Потеря захвата при true — onLockLost.
   * @param canvas   кадр Рейда — ему отдаётся курсор; передаётся точкой сборки;
   * @param options  обратные вызовы точки сборки.
   */
  constructor(
    private readonly sink: CommandSink,
    private readonly isActive: () => boolean,
    canvas: HTMLCanvasElement,
    options: MouseControllerOptions = {},
  ) {
    this.trigger = triggerAggregateOf(sink);
    this.canvas = canvas;
    this.options = options;
    this.canLock =
      typeof canvas.requestPointerLock === 'function' &&
      typeof document !== 'undefined' &&
      typeof document.exitPointerLock === 'function';
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);
    if (this.canLock) {
      // События захвата приходят на документ — слушатели живут со страницей.
      document.addEventListener('pointerlockchange', this.onPointerLockChange);
      document.addEventListener('pointerlockerror', this.onPointerLockError);
    }
  }

  dispose(): void {
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onBlur);
    if (this.canLock) {
      document.removeEventListener('pointerlockchange', this.onPointerLockChange);
      document.removeEventListener('pointerlockerror', this.onPointerLockError);
    }
  }

  /**
   * Захватить курсор кадром — только из жеста пользователя («Вход в пузырь»,
   * «Продолжить»): иначе браузер откажет, и Рейд пойдёт без захвата. Под
   * захватом вызов ничего не меняет; вызов вместо неоконченной попытки —
   * новая попытка, ответ на прошлую не засчитывается. Вызов, пока снятие
   * захвата ещё в полёте (вышли из 'game' и вернулись одним кадром),
   * откладывается до события снятия.
   */
  requestLock(): void {
    if (!this.canLock) return;
    if (this.exitPending) {
      this.relockAfterExit = true;
      return;
    }
    if (this.locked) return;
    this.rawRetry = false; // новый запрос — не повтор прошлого отказа
    this.beginLockAttempt(!this.rawDenied);
  }

  /**
   * Отпустить курсор, если захвачен, — вне 'game' (пауза, исход, меню): игроку
   * он нужен для кнопок. Идемпотентно; ответ на неоконченную попытку захвата
   * больше не считается.
   */
  releaseLock(): void {
    this.pendingAttempt = 0;
    this.rawRetry = false;
    this.relockAfterExit = false;
    if (!this.canLock || document.pointerLockElement !== this.canvas) return;
    this.exitPending = true;
    document.exitPointerLock();
  }

  /** Запросить захват; raw — с unadjustedMovement (сырой ввод без ускорения ОС). */
  private beginLockAttempt(raw: boolean): void {
    const attempt = this.pendingAttempt = ++this.attemptSeq;
    this.lockRaw = raw;
    let answer: unknown;
    try {
      answer = raw ? this.canvas.requestPointerLock({ unadjustedMovement: true }) : this.canvas.requestPointerLock();
    } catch {
      // Синхронный отказ (так отвечает браузер без промиса) — та же ветка.
      this.attemptPromised = false;
      this.lockRefused(attempt);
      return;
    }
    // Не везде запрос возвращает промис: где его нет, отказ приходит только
    // событием pointerlockerror.
    const promise = answer as Promise<void> | undefined;
    this.attemptPromised = typeof promise?.then === 'function';
    if (this.attemptPromised) promise?.then(undefined, () => this.lockRefused(attempt));
  }

  /**
   * Захват отказан (attempt — попытка, к которой относится ответ). Попытка с
   * опцией — один повтор без неё: событие отказа причину не называет, а отказ
   * самой опции браузеры дают как раз на попытке с ней. Иначе — Рейд идёт без
   * захвата: не ошибка игры.
   */
  private lockRefused(attempt: number): void {
    if (attempt === 0 || attempt !== this.pendingAttempt) return; // ответ на прошлую попытку: отказ уже учтён
    this.pendingAttempt = 0;
    this.rawRetry = false;
    if (this.lockRaw) {
      this.rawRetry = true;
      this.beginLockAttempt(false);
    }
  }

  /** Захват получен или снят — единственный источник состояния `locked`. */
  private onPointerLockChange = (): void => {
    if (document.pointerLockElement === this.canvas) {
      this.locked = true;
      this.pendingAttempt = 0;
      this.exitPending = false;
      if (this.rawRetry) this.rawDenied = true;
      this.rawRetry = false;
      if (!this.isActive()) {
        // Захват пришёл, когда Рейд уже не идёт (ушли в паузу или на исход,
        // пока запрос был в полёте): курсор вернуть.
        this.releaseLock();
        return;
      }
      this.skipMoves = 1; // первое событие после захвата команды не даёт
      return;
    }
    const wasLocked = this.locked;
    this.locked = false;
    this.lastX = null;
    this.lastY = null;
    const ownExit = this.exitPending;
    this.exitPending = false;
    if (this.relockAfterExit) {
      // В 'game' вернулись до события снятия: захват — теперь, когда браузер
      // завершил выход.
      this.relockAfterExit = false;
      this.requestLock();
      return;
    }
    if (wasLocked && !ownExit && this.isActive()) this.options.onLockLost?.();
  };

  /** Отказ захвата событием (путь без промиса): отказ ожидаемой попытки. */
  private onPointerLockError = (): void => {
    if (this.attemptPromised) return; // отказ этой попытки приходит промисом
    this.lockRefused(this.pendingAttempt);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isActive()) {
      this.lastX = null; // вне Рейда накапливать проводку нельзя
      this.lastY = null;
      this.pitchAcc = 0;
      return;
    }
    let dx: number;
    let dy: number;
    if (this.locked) {
      if (this.skipMoves > 0) {
        this.skipMoves--;
        return;
      }
      dx = e.movementX; // приращение события: курсора нет, lastX/lastY не участвуют
      dy = e.movementY;
    } else {
      // Без захвата — разница clientX/clientY с прошлым событием; первое
      // событие проводки (после паузы, потери фокуса) команды не даёт.
      if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) {
        this.lastX = null;
        this.lastY = null;
        return;
      }
      if (this.lastX === null || this.lastY === null) {
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        return;
      }
      dx = e.clientX - this.lastX;
      dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
    const delta = dx * SENS_RAD_PER_PX;
    // Нулевое приращение — команды нет: sim хранит только конечные значения.
    if (delta !== 0 && Number.isFinite(delta)) this.sink.apply({ kind: 'angleDelta', delta });
    // Наклон взгляда (ADR-0010 §Ж.1): темп [К] slope/px → единицы 1/256
    // (×PITCH.unitsPerSlope); знак — дефолт Doom (мышь вверх = наклон вверх,
    // ось Y страницы против — переворачивается, как ось Y стика). Остаток <
    // 1 единицы ждёт в аккумуляторе, sim уходит целое.
    this.pitchAcc += -dy * PITCH.mouseSlopePerPx * PITCH.unitsPerSlope;
    const pitchUnits = Math.trunc(this.pitchAcc);
    if (pitchUnits !== 0) {
      this.pitchAcc -= pitchUnits;
      this.sink.apply({ kind: 'pitchDelta', delta: pitchUnits });
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.isActive()) return;
    if (e.button === FIRE_BUTTON) {
      // Уровень мыши — в общий агрегат (trigger.ts): TriggerCmd уйдёт, только
      // если курок был отпущен целиком (и клавиатура, и мышь).
      if (!this.triggerHeld) {
        this.triggerHeld = true;
        this.trigger.set('mouse', true);
      }
      return;
    }
    if (e.button === SPECIAL_BUTTON) {
      this.sink.apply({ kind: 'special' }); // одноразовая (фронт), без удержания
    }
  };

  /** Контекстное меню браузера глушится, пока Рейд идёт: ПКМ — способность. */
  private onContextMenu = (e: MouseEvent): void => {
    if (this.isActive()) e.preventDefault();
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button !== FIRE_BUTTON || !this.triggerHeld) return;
    this.triggerHeld = false;
    this.trigger.set('mouse', false); // агрегат шлёт команду, только если это фронт
  };

  /** Фокус потерян: курок отпущен (inactivity-сброс делает то же при возврате). */
  private onBlur = (): void => {
    this.release();
  };

  /** Отпустить курок, если зажат (blur и снятие активности). */
  release(): void {
    this.lastX = null;
    this.lastY = null;
    this.pitchAcc = 0; // остаток Наклона — тоже проводка: на потере фокуса сбрасывается
    this.skipMoves = 1; // первое событие после потери фокуса команды не даёт
    if (this.triggerHeld) {
      this.triggerHeld = false;
      this.trigger.set('mouse', false);
    }
  }
}
