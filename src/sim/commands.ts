/**
 * Команды ввода (Command-паттерн, ADR-0002).
 *
 * Контракт input↔sim (SPEC.md): ввод превращается в команды; sim применяет
 * их детерминированно. Команды — сериализуемые plain-объекты (будущий кооп
 * передаёт по сети только их).
 */

/** Направление непрерывного намерения: -1 назад, 0 — нет, 1 вперёд. */
export type IntentDir = -1 | 0 | 1;

/** Движение вперёд/назад. Эмится на нажатие И отпускание клавиши (dir → 0). */
export interface MoveCmd {
  readonly kind: 'move';
  readonly dir: IntentDir;
}

/** Поворот. Аналогично MoveCmd: нажатие задаёт dir, отпускание — 0. */
export interface TurnCmd {
  readonly kind: 'turn';
  readonly dir: IntentDir;
}

/** Использовать (двери, подбор — SUMWOLF-3+). Одноразовая, на keydown. */
export interface UseCmd {
  readonly kind: 'use';
}

/** Выстрел активным стволом. Одноразовая, на keydown. */
export interface FireCmd {
  readonly kind: 'fire';
}

/** Переключить ствол арсенала (циклом по слотам). Одноразовая, на keydown. */
export interface SwitchCmd {
  readonly kind: 'switch';
}

export type Command = MoveCmd | TurnCmd | UseCmd | FireCmd | SwitchCmd;
