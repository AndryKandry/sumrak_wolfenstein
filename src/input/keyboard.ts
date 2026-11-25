/**
 * Ввод: клавиатура → команды (Command-паттерн, ADR-0002). Контракт input↔sim:
 * ввод НИКОГДА не трогает симуляцию напрямую — только отправляет команды в
 * CommandSink (v1 — LoopbackSink, будущий кооп — сетевой транспорт).
 *
 * Непрерывные действия (движение/поворот) эмятся как намерения: нажатие —
 * dir ±1, отпускание — dir 0; состояние клавиш агрегируется, поэтому зажатые
 * W+S дают 0, а отпускание одной из двух не «залипает». Одноразовые
 * (использовать/огонь/смена ствола) — на keydown.
 */
import type { CommandSink } from '../net/sink';
import type { IntentDir } from '../sim/commands';

type ContinuousAction = 'forward' | 'back' | 'turnLeft' | 'turnRight';
type EdgeAction = 'use' | 'fire' | 'switch';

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
  KeyF: { edge: 'fire' },
  ControlLeft: { edge: 'fire' },
  ControlRight: { edge: 'fire' },
  KeyQ: { edge: 'switch' },
  Tab: { edge: 'switch' },
};

/** Клавиши, чьё поведение браузера (скролл, фокус) надо глушить. */
const PREVENT_DEFAULT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab']);

const intent = (v: number): IntentDir => (v > 0 ? 1 : v < 0 ? -1 : 0);

export class KeyboardController {
  private readonly held = new Set<ContinuousAction>();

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
    if (!binding) return;
    if (PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    if (e.repeat) return; // автоповтор браузера не нужен: намерение уже активно

    if (binding.continuous) {
      if (!this.held.has(binding.continuous)) {
        this.held.add(binding.continuous);
        this.emitIntents();
      }
    } else if (binding.edge) {
      this.sink.apply({ kind: binding.edge });
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const binding = KEY_MAP[e.code];
    if (!binding?.continuous) return;
    if (this.held.delete(binding.continuous)) this.emitIntents();
  };

  /** Alt-Tab и т.п.: сброс намерений, иначе движение «залипает». */
  private onBlur = (): void => {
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
