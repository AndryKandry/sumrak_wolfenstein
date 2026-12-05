/**
 * Ввод: клавиатура → команды (Command-паттерн, ADR-0002). Контракт input↔sim:
 * ввод НИКОГДА не трогает симуляцию напрямую — только отправляет команды в
 * CommandSink (v1 — LoopbackSink, будущий кооп — сетевой транспорт).
 *
 * Непрерывные действия (движение/движение в стороны/поворот) эмитятся как
 * намерения: нажатие — dir ±1, отпускание — dir 0; состояние клавиш
 * агрегируется, поэтому зажатые W+S дают 0, а отпускание одной из двух не
 * «залипает». Одноразовые (использовать/смена ствола/выбор слота) — на keydown.
 *
 * СТРЕЙФ (SUMWOLF-312, решение владельца): A/D — ДВИЖЕНИЕ В СТОРОНЫ
 * (StrafeCmd, уровень), поворот клавишами не нужен — с ним справляется мышь.
 * Doom-традиция сохранена на стрелках: ←/→ — поворот (TurnCmd), ↑/↓ —
 * вперёд/назад. Диагональ W+A/W+D нормализует сим (player.ts): по диагонали
 * не быстрее.
 *
 * ТРИГГЕР — УРОВЕНЬ (SUMWOLF-8, commands.ts TriggerCmd): клавиши огня шлют
 * пару «зажат на keydown / отпущен на keyup». Темп автоматического огня
 * задаёт sim тиками; FireCmd вводом не эмитится (это эквивалент пары
 * «зажат → отпущен» в одном тике, инструмент смоуков и коопа). Автоповтор
 * клавиши ОС игнорируется: намерение уже активно.
 *
 * Способность класса (SpecialCmd) — G (клавиатурный fallback; ПКМ — в
 * mouse.ts), Схема Персея (SchemeCmd) — R. Слоты Арсенала: клавиши 1–6 (и
 * продублированный нумпад) → SelectCmd { slot: N } без пересчёта — клавиша «1»
 * выбирает слот 1 (ADR-0004 п. 16).
 *
 * НАКЛОН ВЗГЛЯДА (SUMWOLF-300, ADR-0010 §Ж.2) — клавиши-шаги, ФРОНТ: одно
 * нажатие — один шаг [К] PITCH.keyStepUnits (16 ед = 1/16 наклона ≈ 3,6°,
 * stats.ts — владелец game-designer). Биндинг Doom-традиции (look
 * up/down/center): PageUp — шаг вверх, PageDown — вниз, Home — сброс в
 * нейтраль (PitchSetCmd 0). Автоповтор ОС не нужен и запрещён правилами
 * команд (шапка файла) — как у прочих фронтов; клавиатурный канал
 * вторичный (мышь — основной), шаг даёт воспроизводимость смоук-сценариев.
 *
 * Курок — АГРЕГАТ (trigger.ts, ревью SUMWOLF-8): клавиатура сообщает в него
 * уровень своего множества зажатых клавиш (F, Ctrl — курок отпущен, когда
 * отпущены все), мышь — уровень ЛКМ; TriggerCmd уходит один, на фронте суммы
 * «клавиатура ИЛИ мышь». Иначе отпускание F при зажатой ЛКМ снимало курок.
 *
 * Поведение браузера глушится на ВСЕХ игровых клавишах, не только на скролле:
 * курок на Ctrl без preventDefault пропускает Ctrl+R (перезагрузка — потеря
 * Рейда) и Ctrl+G. Набор выводится из биндингов — новая клавиша не может
 * «забыться» в отдельном списке.
 *
 * Потеря фокуса окна сбрасывает ВСЁ: намерения движения/поворота и курок —
 * иначе движение и огонь «залипают» до конца Рейда.
 */
import type { CommandSink } from '../net/sink';
import type { ArsenalSlot } from '../sim/types';
import type { Command, IntentDir } from '../sim/commands';
import { PITCH } from '../sim/data/stats';
import { triggerAggregateOf, type TriggerAggregate } from './trigger';

type ContinuousAction = 'forward' | 'back' | 'strafeLeft' | 'strafeRight' | 'turnLeft' | 'turnRight';
type EdgeAction = 'use' | 'switch' | 'trigger' | 'special' | 'scheme';
/** Шаг Наклона взгляда (ADR-0010 §Ж.2): литерал не совпадает с видом команды —
 *  команда параметризована, маппинг литерала в неё — ниже (PITCH_STEP_CMD). */
type PitchStepAction = 'pitchUp' | 'pitchDown' | 'pitchCenter';

interface Binding {
  continuous?: ContinuousAction;
  edge?: EdgeAction;
  pitch?: PitchStepAction;
}

const KEY_MAP: Record<string, Binding> = {
  KeyW: { continuous: 'forward' },
  ArrowUp: { continuous: 'forward' },
  KeyS: { continuous: 'back' },
  ArrowDown: { continuous: 'back' },
  KeyA: { continuous: 'strafeLeft' },
  ArrowLeft: { continuous: 'turnLeft' },
  KeyD: { continuous: 'strafeRight' },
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
  PageUp: { pitch: 'pitchUp' },
  PageDown: { pitch: 'pitchDown' },
  Home: { pitch: 'pitchCenter' },
};

/**
 * Шаги Наклона → готовые команды (ADR-0010 §Б/Ж.2): темп шага — [К]
 * PITCH.keyStepUnits (stats.ts, владелец game-designer), сброс — абсолютный
 * PitchSetCmd 0 (канал input stateless к состоянию sim, «Альтернативы» п. 6).
 */
const PITCH_STEP_CMD: Readonly<Record<PitchStepAction, Command>> = {
  pitchUp: { kind: 'pitchDelta', delta: PITCH.keyStepUnits },
  pitchDown: { kind: 'pitchDelta', delta: -PITCH.keyStepUnits },
  pitchCenter: { kind: 'pitchSet', pitch: 0 },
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

/**
 * Поведение браузера глушится на всех игровых клавишах (скролл стрелками и
 * Space, фокус Tab, перезагрузка Ctrl+R, поиск Ctrl+G): набор выводится из
 * KEY_MAP и SLOT_KEYS — новый биндинг попадает сюда сам.
 */
const PREVENT_DEFAULT = new Set([...Object.keys(KEY_MAP), ...Object.keys(SLOT_KEYS)]);

const intent = (v: number): IntentDir => (v > 0 ? 1 : v < 0 ? -1 : 0);

export class KeyboardController {
  private readonly held = new Set<ContinuousAction>();
  /** Зажатые клавиши огня: уровень клавиатуры снят, когда отпущены все. */
  private readonly triggerKeys = new Set<string>();
  /** Общий с мышью агрегат курка (trigger.ts) — канал ввода из точки сборки. */
  private readonly trigger: TriggerAggregate;

  constructor(private readonly sink: CommandSink) {
    this.trigger = triggerAggregateOf(sink);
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
      // Уровень клавиатуры — в общий агрегат (trigger.ts): TriggerCmd уйдёт,
      // только если курок был отпущен целиком (и клавиатура, и мышь).
      if (!this.triggerKeys.has(e.code)) {
        this.triggerKeys.add(e.code);
        this.trigger.set('keyboard', true);
      }
    } else if (binding!.edge) {
      this.sink.apply({ kind: binding!.edge });
    } else if (binding!.pitch) {
      // Шаг Наклона (ADR-0010 §Ж.2): фронт, одно нажатие — один шаг [К];
      // автоповтор отсечён выше, как у прочих фронтов.
      this.sink.apply(PITCH_STEP_CMD[binding!.pitch]);
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.triggerKeys.delete(e.code)) {
      // Агрегат сам решит, фронт ли это: пока зажата ЛКМ или вторая клавиша,
      // команды не будет.
      this.trigger.set('keyboard', this.triggerKeys.size > 0);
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
      this.trigger.set('keyboard', false);
    }
    if (this.held.size === 0) return;
    this.held.clear();
    this.emitIntents();
  };

  private emitIntents(): void {
    const move = intent((this.held.has('forward') ? 1 : 0) - (this.held.has('back') ? 1 : 0));
    // Движение в стороны (SUMWOLF-312): −1 влево, +1 вправо — порядок уровня
    // в сообщении: движение (вперёд, в стороны), поворот, курок.
    const strafe = intent((this.held.has('strafeRight') ? 1 : 0) - (this.held.has('strafeLeft') ? 1 : 0));
    const turn = intent((this.held.has('turnRight') ? 1 : 0) - (this.held.has('turnLeft') ? 1 : 0));
    this.sink.apply({ kind: 'move', dir: move });
    this.sink.apply({ kind: 'strafe', dir: strafe });
    this.sink.apply({ kind: 'turn', dir: turn });
  }
}
