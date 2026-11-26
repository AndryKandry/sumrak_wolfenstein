/**
 * Ввод: мышь (SUMWOLF-8/5) → команды. Mouse-look — приращение угла
 * (AngleDeltaCmd, фронт: несколько команд за тик складываются в sim), ЛКМ —
 * курок уровня (TriggerCmd, пара mousedown/mouseup).
 *
 * SENS — [К] чувствительность мыши, ПРОСТАЯ: фиксированный множитель
 * «радиан на пиксель», без настроек и без pointer lock (срез). Чувствительность
 * — дело ввода: команда несёт готовое приращение в радианах, sim не знает ни
 * пикселей, ни настроек (контракт AngleDeltaCmd).
 *
 * Кнопки: ЛКМ — курок (TriggerCmd, пара mousedown/mouseup), ПКМ — особая
 * способность класса (SpecialCmd, фронт; клавиатурный fallback — G, keyboard.ts).
 * Контекстное меню браузера на ПКМ глушится, пока Рейд идёт.
 *
 * БЕЗ POINTER LOCK — осознанное ограничение среза: курсор виден, при упоре в
 * край окна приращений больше нет. Для pointer lock нужен requestPointerLock
 * на канвасе и учёт movementX — точка сборки (main.ts) передаст канвас, когда
 * решит architect; интерфейс контроллера к этому готов (listen на window).
 *
 * Потеря фокуса окна — курок отпускается, приращения сбрасываются.
 */
import type { CommandSink } from '../net/sink';

/**
 * [К] Чувствительность мыши, радиан на пиксель: 0,0025 ≈ 0,143°/px — поворот
 * на 90° за ~700 px проводки. Значение подлежит выносу в [К]-спеку баланса
 * (владелец — game-designer); здесь — рабочая константа ввода.
 */
const SENS_RAD_PER_PX = 0.0025;

/** Кнопка огня — ЛКМ. */
const FIRE_BUTTON = 0;
/** Кнопка особой способности класса — ПКМ (SpecialCmd; клавиатурный fallback — G). */
const SPECIAL_BUTTON = 2;

export class MouseController {
  /** Позиция последнего события: приращение — разница с предыдущим. */
  private lastX: number | null = null;
  private triggerHeld = false;

  /**
   * @param sink     приёмник команд (loopback, будущий кооп — транспорт);
   * @param isActive готовность к вводу: Рейд идёт, оверлеи UI скрыты
   *                 (в main.ts — `() => screens.state === 'game'`). Пока
   *                 false, мышь не шлёт команд; при снятии активности курок
   *                 отпускается сам.
   */
  constructor(
    private readonly sink: CommandSink,
    private readonly isActive: () => boolean,
  ) {
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onBlur);
  }

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isActive()) {
      this.lastX = null; // вне Рейда накапливать проводку нельзя
      return;
    }
    if (this.lastX !== null) {
      const delta = (e.clientX - this.lastX) * SENS_RAD_PER_PX;
      // Нулевое приращение — команды нет: sim хранит только конечные значения.
      if (delta !== 0 && Number.isFinite(delta)) this.sink.apply({ kind: 'angleDelta', delta });
    }
    this.lastX = e.clientX;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.isActive()) return;
    if (e.button === FIRE_BUTTON) {
      if (!this.triggerHeld) {
        this.triggerHeld = true;
        this.sink.apply({ kind: 'trigger', held: true });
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
    this.sink.apply({ kind: 'trigger', held: false });
  };

  /** Фокус потерян: курок отпущен (inactivity-сброс делает то же при возврате). */
  private onBlur = (): void => {
    this.release();
  };

  /** Отпустить курок, если зажат (blur и снятие активности). */
  release(): void {
    this.lastX = null;
    if (this.triggerHeld) {
      this.triggerHeld = false;
      this.sink.apply({ kind: 'trigger', held: false });
    }
  }
}
