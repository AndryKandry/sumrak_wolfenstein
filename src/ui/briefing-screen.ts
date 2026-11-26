/**
 * Брифинг Рейда (DESIGN §4.6): строки «Класс», «Цель», «Таймер
 * необратимости», «Точка эвакуации» (подпись mono 14 капс g5 — значение sans
 * 16 g7), таблица управления клавишами (keycap + действие), кнопки.
 *
 * Вертикальный срез: «Вход в пузырь» заблокирован до интеграции
 * (SUMWOLF-10), включается через setRaidAvailable(); вместо кнопки «Назад» —
 * «К выбору» (возврат к выбору класса), Esc — то же самое.
 *
 * Канон-инвариант (GLOSSARY «Кукловод»): смерть Кукловода не освобождает
 * кукол; альтернативный путь — истребить всех кукол логова.
 */
import { TICKS_PER_SEC, TIMER } from '../sim/data/stats';
import type { ClassCard } from './class-cards';
import { el } from './dom';

export interface BriefingScreen {
  readonly root: HTMLElement;
  onShow(): void;
  setRaidAvailable(available: boolean): void;
}

export interface BriefingDeps {
  readonly cards: readonly ClassCard[];
  /** Индекс выбранного класса (синхронен с рейлом выбора). */
  selected(): number;
  /** Обратно к выбору класса. */
  back(): void;
  /** «Вход в пузырь»: игрок подтвердил — интеграция стартует Рейд. */
  raid(): void;
}

/** Длительность Рейда из баланса [К] (Т-1): «12:00». */
function raidTimerText(): string {
  const totalSec = Math.round(TIMER.totalTicks / TICKS_PER_SEC);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function buildBriefingScreen(deps: BriefingDeps): BriefingScreen {
  const root = el('section', 'sw-screen sw-briefing');
  root.setAttribute('aria-label', 'Брифинг Рейда');

  const panel = el('div', 'sw-briefing-panel sw-panel sw-bevel-out');
  const headRow = el('div', 'sw-panel-head');
  headRow.append(el('h2', 'sw-h2', 'Брифинг'), el('span', 'sw-chip sw-chip-on-head', 'МИСП'));
  panel.append(headRow);

  const body = el('div', 'sw-brief-body');

  /** Строка брифинга: подпись слева, значение справа (§4.6). */
  function rowValue(label: string): HTMLElement {
    const row = el('div', 'sw-row');
    row.append(el('span', 'sw-tag sw-row-label', label));
    const value = el('span', 'sw-row-value');
    row.append(value);
    body.append(row);
    return value;
  }

  const classValue = rowValue('Класс');
  const goalValue = rowValue('Цель');
  goalValue.append(
    el('span', 'sw-row-main', 'Уничтожить Кукловода'),
    el('span', 'sw-row-note',
      'Куклы не освобождаются. Альтернативный путь — истребить всех кукол логова: Кукловод погибает вместе с последней.'),
  );
  rowValue('Таймер необратимости').append(el('span', 'sw-row-main sw-nums', raidTimerText()));
  rowValue('Точка эвакуации').append(el('span', 'sw-row-main', 'Открыта после гибели Кукловода'));

  const controls = el('div', 'sw-controls');
  controls.append(
    controlRow([['W'], ['A'], ['S'], ['D']], 'или стрелки — движение и поворот'),
    controlRow([['E'], ['Space']], '— использовать'),
    controlRow([['F'], ['Ctrl']], '— огонь'),
    controlRow([['Q'], ['Tab']], '— сменить ствол'),
  );

  // Плашка-заглушка вертикального среза (§4.8): маркер формой, не цветом.
  const notice = el(
    'p',
    'sw-notice',
    'Рейд начнётся после интеграции игрового цикла (SUMWOLF-10).',
  );

  body.append(controls, notice);

  const enterButton = el('button', 'sw-btn sw-btn-primary', 'Вход в пузырь');
  enterButton.type = 'button';
  enterButton.disabled = true;
  enterButton.addEventListener('click', () => deps.raid());
  const chooseButton = el('button', 'sw-btn sw-btn-secondary', 'К выбору');
  chooseButton.type = 'button';
  chooseButton.addEventListener('click', () => deps.back());

  const foot = el('div', 'sw-brief-foot');
  foot.append(enterButton, chooseButton);

  panel.append(body, el('div', 'sw-sep'), foot);
  root.append(panel);

  return { root, onShow, setRaidAvailable };

  function controlRow(keys: readonly (readonly string[])[], action: string): HTMLElement {
    const element = el('div', 'sw-controls-row');
    const keycaps = el('span', 'sw-keys');
    for (const group of keys) {
      for (const key of group) keycaps.append(el('kbd', 'sw-key', key));
    }
    element.append(keycaps, el('span', 'sw-help', action));
    return element;
  }

  function onShow(): void {
    const card = deps.cards[deps.selected()] as ClassCard;
    classValue.replaceChildren(el('span', 'sw-row-main', card.fullName));
    // Центр не бывает пуст: фокус на доступном действии.
    (enterButton.disabled ? chooseButton : enterButton).focus({ preventScroll: true });
  }

  function setRaidAvailable(available: boolean): void {
    enterButton.disabled = !available;
  }
}
