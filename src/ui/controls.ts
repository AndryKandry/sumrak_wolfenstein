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
  /**
   * Ключник строки шире стандартных 112 px двухколоночной таблицы (брифинг):
   * «PgUp PgDn Home» в 112 px сжимается флексом — глифы вылезают за кромки
   * кейкапов (замер Ф4 300). 176 px канонической таблицы паузы помещают
   * этот набор, компакт — 136 px (styles.ts, .sw-keys--wide).
   */
  readonly wideKeys?: boolean;
  /**
   * Ключник строки уже стандартных 112 px в КОМПАКТЕ (72 px): строка
   * «Esc V — пауза, назад; во весь экран» при 96 px компакт-ключника
   * переносит подпись на вторую строку и роняет панель брифинга за кадр
   * (замер Ф4 300); 72 px держат подпись одной строкой. В канонической
   * таблице ключник стандартный — модификатор правит только компакт.
   */
  readonly tightKeys?: boolean;
}

/**
 * Bindings ввода (SUMWOLF-8; стрейф — SUMWOLF-312): клавиатура + мышь.
 * Порядок = раскладка двухколоночной таблицы брифинга (SUMWOLF-120): строки
 * 1–5 — левая колонка (движение, поворот, Наклон, огонь, действие), строки
 * 6–10 — правая (пауза/экран, ствол, способность, Схема, слоты Арсенала).
 * См. styles.ts (.sw-controls--cols): колонки держит якорь :nth-child(n + 6).
 *
 * A/D — движение в стороны (стрейф, SUMWOLF-312: термин в GLOSSARY нет —
 * формулировка нейтральная «в стороны»); поворот — мышь и стрелки ←/→,
 * как в Doom-традиции. Строка движения называет и стрелки ↑/↓ — они тоже
 * движение, в отличие от ←/→ второй строки.
 *
 * Наклон взгляда (SUMWOLF-300, ADR-0010 §Ж.4) — строка шагов клавиатуры:
 * термин — GLOSSARY «Наклон взгляда» («тангаж»/«pitch» в UI запрещены);
 * легенды кейкапов — PgUp/PgDn, как на клавиатуре (полные «PageUp/PageDown»
 * не помещаются в ключник без сжатия). Проводка мыши по Y и правый стик Y
 * пада идут без клавиш — отдельной строки о них нет (мышь в таблице уже
 * есть, биндинги пада — gamepad.ts). Чтобы Рейд-таблица осталась 10 строк
 * 5 + 5 (§4.6, SUMWOLF-99: 11-я строка отрезает кнопки брифинга от панели),
 * «во весь экран» переехала в строку Esc — обе клавиши системные.
 */
export const CONTROL_ROWS: readonly ControlRow[] = [
  { keys: [['W'], ['A'], ['S'], ['D']], action: '— движение; ↑ ↓ — тоже' },
  { keys: [['Мышь'], ['←'], ['→']], action: '— поворот взгляда', wideKeys: true },
  { keys: [['PgUp'], ['PgDn'], ['Home']], action: '— наклон взгляда', wideKeys: true },
  { keys: [['ЛКМ'], ['F'], ['Ctrl']], action: '— огонь (курок)' },
  { keys: [['E'], ['Space']], action: '— использовать' },
  { keys: [['Esc'], ['V']], action: '— пауза, назад; во весь экран', tightKeys: true },
  { keys: [['Q'], ['Tab']], action: '— сменить ствол' },
  { keys: [['G'], ['ПКМ']], action: '— способность класса' },
  { keys: [['R']], action: '— Схема Персея' },
  { keys: [['1'], ['…'], ['6']], action: '— слот Арсенала' },
];

/** Одна строка: keycap'ы слева, подпись справа (§4.6). */
export function controlRow(row: ControlRow): HTMLElement {
  const element = el('div', 'sw-controls-row');
  const keycaps = el('span', keysClass(row));
  for (const group of row.keys) {
    for (const key of group) keycaps.append(el('kbd', 'sw-key', key));
  }
  element.append(keycaps, el('span', 'sw-help', row.action));
  return element;
}

/** Класс ключника строки: стандартный, широкий (Наклон) или тесный (Esc+V). */
function keysClass(row: ControlRow): string {
  if (row.wideKeys === true) return 'sw-keys sw-keys--wide';
  if (row.tightKeys === true) return 'sw-keys sw-keys--tight';
  return 'sw-keys';
}

/** Готовый блок таблицы управления — .sw-controls. */
export function controlsList(): HTMLElement {
  const controls = el('div', 'sw-controls');
  for (const row of CONTROL_ROWS) controls.append(controlRow(row));
  return controls;
}
