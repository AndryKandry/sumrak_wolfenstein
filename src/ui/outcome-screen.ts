/**
 * Экраны исхода Рейда (SUMWOLF-8, DESIGN v1.2 §4.10): смерть, провал, итоги.
 * DOM-оверлеи точно поверх кадра — доступны клавиатуре, скринридеру и playwright.
 *
 *  - «Смерть» (здоровье = 0): чёрный экран, H1 «Оперативник погиб» pelena4,
 *    строки «Класс / Время / Убито», кнопки «Повторить Рейд» (основная),
 *    «В меню».
 *  - «Провал» (Таймер необратимости истёк — канон-инвариант): H1
 *    «Необратимость», текст «Таймер необратимости истёк. Оперативник
 *    потерян.», те же строки и кнопки; статичный дизер Пелены по краям —
 *    этим провал отличается от смерти.
 *  - «Итоги» (Точка эвакуации достигнута): панель «Отчёт о Рейде» с H1 в
 *    полосе g3, строки «Класс / Время / Убито / Секреты / Пропуска» с
 *    пунктиром, штамп «Рейд выполнен», кнопки «Новый Рейд» (основная),
 *    «В меню».
 *
 * Кнопки исхода — через слушатель actions (см. screens.ts): ui исход Рейда не
 * перезапускает и из Рейда не выходит сам — это точка сборки. Без слушателя
 * основная кнопка заблокирована («призрак», §4.7).
 */
import type { ClassCard } from './class-cards';
import { el } from './dom';
import { attachHoverSounds, denyOnBlockedPointer, type UiSounds } from './sounds';
import type { OutcomeAction, OutcomeData } from './types';

export interface OutcomeScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Подставить данные последнего тика Рейда (до показа). */
  setData(data: OutcomeData): void;
  /** Включить основную кнопку, когда точка сборка готова её обрабатывать. */
  setActionsReady(ready: boolean): void;
}

export interface OutcomeHandlers {
  onAction(action: OutcomeAction): void;
  /** Звук кнопок и отказа на неподключённой основной (SUMWOLF-12). */
  sounds: UiSounds;
}

export function buildDeathScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  return buildFailureLike(cards, handlers, {
    rootClass: 'sw-screen sw-outcome sw-death',
    title: 'Оперативник погиб',
    body: null,
    primaryLabel: 'Повторить Рейд',
  });
}

export function buildFailScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  return buildFailureLike(cards, handlers, {
    rootClass: 'sw-screen sw-outcome sw-fail',
    title: 'Необратимость',
    body: 'Таймер необратимости истёк. Оперативник потерян.',
    primaryLabel: 'Повторить Рейд',
    dither: true, // статичный дизер Пелены по краям (§4.10: отличие провала)
  });
}

export function buildSummaryScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  const root = el('section', 'sw-screen sw-outcome sw-summary');
  root.setAttribute('aria-label', 'Отчёт о Рейде');
  attachHoverSounds(root, handlers.sounds);

  const panel = el('div', 'sw-panel sw-bevel-out sw-report');
  const head = el('div', 'sw-panel-head');
  head.append(el('h1', 'sw-h1', 'Отчёт о Рейде'));

  const body = el('div', 'sw-panel-body sw-report-body');
  const rows = el('dl', 'sw-report-rows');
  const slots = {
    cls: reportRow(rows, 'Класс'),
    time: reportRow(rows, 'Время'),
    kills: reportRow(rows, 'Убито'),
    secrets: reportRow(rows, 'Секреты'),
    passes: reportRow(rows, 'Пропуска'),
  };
  body.append(rows);

  const stamp = el('p', 'sw-stamp', 'Рейд выполнен');
  body.append(stamp);

  const primary = outcomeButton('Новый Рейд', 'sw-btn-primary', handlers, 'retry', 'confirm');
  const menu = outcomeButton('В меню', 'sw-btn-secondary', handlers, 'menu', 'click');
  const foot = el('div', 'sw-panel-foot');
  foot.append(primary, menu);
  denyOnBlockedPointer(foot, () => primary, handlers.sounds);
  panel.append(head, body, foot);
  root.append(panel);

  let focusTarget: HTMLElement = primary;
  return {
    root,
    onShow(): void {
      focusTarget.focus({ preventScroll: true });
    },
    setData(data): void {
      slots.cls(classLabelOf(cards, data.classId));
      slots.time(formatElapsed(data.elapsedMs));
      slots.kills(String(data.kills));
      slots.secrets(`${data.secretsFound}/${data.secretsTotal}`);
      slots.passes(data.passTiers.length > 0 ? data.passTiers.map(String).join(', ') : '—');
      focusTarget = primary;
    },
    setActionsReady(ready): void {
      primary.disabled = !ready;
    },
  };
}

/** Экраны смерти и провала: одна композиция, различие — заголовок и дизер. */
function buildFailureLike(
  cards: readonly ClassCard[],
  handlers: OutcomeHandlers,
  spec: { rootClass: string; title: string; body: string | null; primaryLabel: string; dither?: boolean },
): OutcomeScreen {
  const root = el('section', spec.rootClass);
  root.setAttribute('aria-label', spec.title);
  attachHoverSounds(root, handlers.sounds);

  if (spec.dither === true) {
    // Статичный дизер Пелены по краям: тот же приём меню без анимации (§4.10).
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      const zone = el('div', `sw-dither sw-dither-static sw-dither-${edge}`);
      zone.append(el('i'), el('i'));
      root.append(zone);
    }
  }

  const col = el('div', 'sw-outcome-col');
  col.append(el('h1', 'sw-h1 sw-outcome-title', spec.title));
  if (spec.body !== null) col.append(el('p', 'sw-body sw-outcome-note', spec.body));

  const rows = el('dl', 'sw-report-rows sw-outcome-rows');
  const slots = {
    cls: reportRow(rows, 'Класс'),
    time: reportRow(rows, 'Время'),
    kills: reportRow(rows, 'Убито'),
  };
  col.append(rows);

  const primary = outcomeButton(spec.primaryLabel, 'sw-btn-primary', handlers, 'retry', 'confirm');
  const menu = outcomeButton('В меню', 'sw-btn-secondary', handlers, 'menu', 'click');
  const foot = el('div', 'sw-outcome-foot');
  foot.append(primary, menu);
  denyOnBlockedPointer(foot, () => primary, handlers.sounds);
  col.append(foot);
  root.append(col);

  let focusTarget: HTMLElement = primary;
  return {
    root,
    onShow(): void {
      focusTarget.focus({ preventScroll: true });
    },
    setData(data): void {
      slots.cls(classLabelOf(cards, data.classId));
      slots.time(formatElapsed(data.elapsedMs));
      slots.kills(String(data.kills));
    },
    setActionsReady(ready): void {
      primary.disabled = !ready;
    },
  };
}

/** Строка отчёта: подпись слева, пунктир, значение справа (§4.10). */
function reportRow(rows: HTMLElement, label: string): (value: string) => void {
  const row = el('div', 'sw-report-row');
  row.append(el('dt', 'sw-label sw-report-label', label));
  const leader = el('span', 'sw-report-leader');
  const value = el('dd', 'sw-nums sw-report-value', '—');
  row.append(leader, value);
  rows.append(row);
  return (next: string): void => {
    value.textContent = next;
  };
}

/** Кнопка исхода: нажатие уходит в слушатель — ui Рейд не перезапускает. */
function outcomeButton(
  label: string,
  variant: string,
  handlers: OutcomeHandlers,
  action: OutcomeAction,
  sound: 'click' | 'confirm',
): HTMLButtonElement {
  const button = el('button', `sw-btn ${variant}`, label);
  button.type = 'button';
  button.disabled = true; // пока точка сборки не подтвердила обработку
  button.addEventListener('click', () => {
    handlers.sounds[sound]();
    handlers.onAction(action);
  });
  return button;
}

/** Класс последней строки: «—» без класса (контракт OutcomeData). */
function classLabelOf(cards: readonly ClassCard[], classId: string): string {
  if (classId === '') return '—';
  return cards.find((card) => card.id === classId)?.shortName ?? classId;
}

/** Время Рейда — «ММ:СС» из миллисекунд (целые, без накрутки: §5.2). */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
