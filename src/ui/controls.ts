/**
 * Таблица управления (DESIGN §4.6, §4.10) — один источник для брифинга и
 * паузы: bindings KeyboardController/MouseController дублируются в UI ровно
 * один раз (DESIGN §4.11: тексты HUD дублируются в брифинге и на итогах).
 * keycap по §3.2, подпись sans 13 g5.
 */
import { el } from './dom';

/** Строка управления: группы клавиш + действие. */
export interface ControlRow {
  /** Группы клавиш: каждая группа — один keycap (или перечисление). */
  readonly keys: readonly (readonly string[])[];
  readonly action: string;
}

/**
 * Bindings ввода (SUMWOLF-8): клавиатура + мышь. Порядок = раскладка
 * двухколоночной таблицы брифинга (SUMWOLF-120): строки 1–5 — левая колонка
 * (движение, поворот, огонь, действие, выход), строки 6–10 — правая
 * (ствол, способность, Схема, слоты Арсенала, экран). См. styles.ts
 * (.sw-controls--cols): колонки держит якорь :nth-child(n + 6).
 */
export const CONTROL_ROWS: readonly ControlRow[] = [
  { keys: [['W'], ['A'], ['S'], ['D']], action: 'или стрелки — движение' },
  { keys: [['Мышь']], action: '— поворот взгляда' },
  { keys: [['ЛКМ'], ['F'], ['Ctrl']], action: '— огонь (курок)' },
  { keys: [['E'], ['Space']], action: '— использовать' },
  { keys: [['Esc']], action: '— пауза, назад' },
  { keys: [['Q'], ['Tab']], action: '— сменить ствол' },
  { keys: [['G'], ['ПКМ']], action: '— способность класса' },
  { keys: [['R']], action: '— Схема Персея' },
  { keys: [['1'], ['…'], ['6']], action: '— слот Арсенала' },
  { keys: [['V']], action: '— во весь экран' },
];

/** Одна строка: keycap'ы слева, подпись справа (§4.6). */
export function controlRow(row: ControlRow): HTMLElement {
  const element = el('div', 'sw-controls-row');
  const keycaps = el('span', 'sw-keys');
  for (const group of row.keys) {
    for (const key of group) keycaps.append(el('kbd', 'sw-key', key));
  }
  element.append(keycaps, el('span', 'sw-help', row.action));
  return element;
}

/** Готовый блок таблицы управления — .sw-controls. */
export function controlsList(): HTMLElement {
  const controls = el('div', 'sw-controls');
  for (const row of CONTROL_ROWS) controls.append(controlRow(row));
  return controls;
}
