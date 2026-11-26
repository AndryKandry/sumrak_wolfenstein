/**
 * Ввод: клавиатура → команды (Command-паттерн, ADR-0002). Контракт input↔sim:
 * ввод НИКОГДА не трогает симуляцию напрямую — только отправляет команды в
 * CommandSink (v1 — LoopbackSink, будущий кооп — сетевой транспорт).
 *
 * Непрерывные действия (движение/поворот) эмитятся как намерения: нажатие —
 * dir ±1, отпускание — dir 0; состояние клавиш агрегируется, поэтому зажатые
 * W+S дают 0, а отпускание одной из двух не «залипает». Одноразовые
 * (использовать/смена ствола/выбор слота) — на keydown.
 *
 * ТРИГГЕР — УРОВЕНЬ (SUMWOLF-8, commands.ts TriggerCmd): клавиши огня шлют
 * пару «зажат на keydown / отпущен на keyup». Темп автоматического огня
 * задаёт sim тиками; FireCmd вводом не эмитится (это эквивалент пары
 * «зажат → отпущен» в одном тике, инструмент смоуков и коопа). Автоповтор
 * клавиши ОС игнорируется: намерение уже активно.
 *
 * Способность класса (SpecialCmd) — G (клавиатурный fallback; ПКМ — в
 * mouse.ts), Схема «Персея» (SchemeCmd) — R. Слоты Арсенала: клавиши 1–6 (и
 * продублированный нумпад) → SelectCmd { slot: N } без пересчёта — клавиша «1»
 * выбирает слот 1 (ADR-0004 п. 16).
 *
 * Курок клавиатуры — МНОЖЕСТВО зажатых клавиш (F, Ctrl): курок отпущен, когда
 * отпущены все — иначе отпускание одной из двух снимало курок при зажатой
 * второй (ревью SUMWOLF-8).
 *
 * Потеря фокуса окна сбрасывает ВСЁ: намерения движения/поворота и курок —
 * иначе движение и огонь «залипают» до конца Рейда.
 */
import type { CommandSink } from '../net/sink';
import type { ArsenalSlot } from '../sim/types';
import type { IntentDir } from '../sim/commands';

type ContinuousAction = 'forward' | 'back' | 'turnLeft' | 'turnRight';
type EdgeAction = 'use' | 'switch' | 'trigger' | 'special' | 'scheme';

interface Binding {
  continuous?: ContinuousAction;
  edge?: EdgeAction;
}

const KEY_MAP: Record<string, Binding> = {
  KeyW: { continuous: 'forward' },
  ArrowUp: { continuous: 'forward' },
  KeyS: { continuous: 'back' },
  ArrowDown: { continuous: 'back' },
  KeyA: { continuous: 'turnLeft' },
  ArrowLeft: { continuous: 'turnLeft' },
  KeyD: { continuous: 'turnRight' },
  ArrowRight: { continuous: 'turnRight' },
  KeyE: { edge: 'use' },
  Space: { edge: 'use' },
  KeyF: { edge: 'trigger' },
  ControlLeft: { edge: 'trigger' },
  ControlRight: { edge: 'trigger' },
  KeyQ: { edge: 'switch' },
  Tab: { edge: 'switch' },
  KeyG: { edge: 'special' },
  KeyR: { edge: 'scheme' },
};

/** Прямой выбор слота Арсенала: клавиши 1–6 (§ «Арсенал», ADR-0004 п. 16). */
const SLOT_KEYS: Readonly<Record<string, ArsenalSlot>> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  Digit5: 5,
  Digit6: 6,
  Numpad1: 1,
  Numpad2: 2,
  Numpad3: 3,
  Numpad4: 4,
  Numpad5: 5,
  Numpad6: 6,
};

/** Клавиши, чьё поведение браузера (скролл, фокус) надо глушить. */
const PREVENT_DEFAULT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab']);

const intent = (v: number): IntentDir => (v > 0 ? 1 : v < 0 ? -1 : 0);

export class KeyboardController {
  private readonly held = new Set<ContinuousAction>();
  /** Зажатые клавиши огня: курок отпущен только когда отпущены все. */
  private readonly triggerKeys = new Set<string>();

  constructor(private readonly sink: CommandSink) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const binding = KEY_MAP[e.code];
    const isSlot = SLOT_KEYS[e.code] !== undefined;
    if (!binding && !isSlot) return;
    if (PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    if (e.repeat) return; // автоповтор браузера не нужен: SelectCmd повторять тем более нельзя

    if (isSlot) {
      // Границы слота (1..6) проверяет sim (commands.ts): тип — гарантия компиляции.
      this.sink.apply({ kind: 'select', slot: SLOT_KEYS[e.code]! });
      return;
    }
    if (binding!.continuous) {
      if (!this.held.has(binding!.continuous)) {
        this.held.add(binding!.continuous);
        this.emitIntents();
      }
    } else if (binding!.edge === 'trigger') {
      // Курок — по множеству клавиш: отпускание F при зажатом Ctrl его не снимает.
      if (!this.triggerKeys.has(e.code)) {
        this.triggerKeys.add(e.code);
        if (this.triggerKeys.size === 1) this.sink.apply({ kind: 'trigger', held: true });
      }
    } else if (binding!.edge) {
      this.sink.apply({ kind: binding!.edge });
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.triggerKeys.delete(e.code)) {
      if (this.triggerKeys.size === 0) this.sink.apply({ kind: 'trigger', held: false });
      return;
    }
    const binding = KEY_MAP[e.code];
    if (!binding?.continuous) return;
    if (this.held.delete(binding.continuous)) this.emitIntents();
  };

  /** Alt-Tab и т.п.: сброс намерений И курка — иначе движение и огонь «залипают». */
  private onBlur = (): void => {
    if (this.triggerKeys.size > 0) {
      this.triggerKeys.clear();
      this.sink.apply({ kind: 'trigger', held: false });
    }
    if (this.held.size === 0) return;
    this.held.clear();
    this.emitIntents();
  };

  private emitIntents(): void {
    const move = intent((this.held.has('forward') ? 1 : 0) - (this.held.has('back') ? 1 : 0));
    const turn = intent((this.held.has('turnRight') ? 1 : 0) - (this.held.has('turnLeft') ? 1 : 0));
    this.sink.apply({ kind: 'move', dir: move });
    this.sink.apply({ kind: 'turn', dir: turn });
  }
}
