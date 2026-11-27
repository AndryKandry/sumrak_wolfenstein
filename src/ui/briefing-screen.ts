/**
 * Брифинг Рейда (DESIGN §4.6): строки «Класс», «Цель», «Маршрут Рейда»,
 * «Таймер необратимости», «Точка эвакуации» (подпись mono 14 капс g5 —
 * значение sans 16 g7), таблица управления клавишами (keycap + действие —
 * controls.ts), кнопки. «Вход в пузырь» активен, когда точка сборки
 * подтвердила старт (setRaidAvailable); «К выбору» — возврат к выбору класса,
 * Esc — то же самое.
 *
 * Маршрут — компактная схема трёх узлов линией (SUMWOLF-115, ревью UI-08):
 * Точка входа → Кукловод → Точка эвакуации. Это не карта Рейда: секреты и
 * планировка не раскрываются. Таймер «12:00» поднят крупным кеглем и amber —
 * тем же «светом», что тревога Таймера в HUD (§2.2).
 *
 * Канон-инвариант (GLOSSARY «Кукловод»): смерть Кукловода не освобождает
 * кукол; альтернативный путь — истребить всех кукол логова.
 */
import { TICKS_PER_SEC, TIMER } from '../sim/data/stats';
import type { ClassCard } from './class-cards';
import { controlsList } from './controls';
import { el } from './dom';
import { attachHoverSounds, denyOnBlockedPointer, type UiSounds } from './sounds';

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
  /** Звук кнопок и отказа на заблокированном «Входе в пузырь» (SUMWOLF-12). */
  sounds: UiSounds;
}

/** Длительность Рейда из баланса [К] (Т-1): «12:00». */
function raidTimerText(): string {
  const totalSec = Math.round(TIMER.totalTicks / TICKS_PER_SEC);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/** Узел схемы маршрута: знак формы из токенов + подпись каноническим термином. */
function routeNode(label: string, mark: string): HTMLElement {
  const node = el('div', 'sw-route-node');
  const box = el('span', `sw-route-mark ${mark}`);
  box.setAttribute('aria-hidden', 'true'); // рисунок: узел читается по подписи
  node.append(box, el('span', 'sw-tag sw-route-label', label));
  return node;
}

/**
 * Схема маршрута (SUMWOLF-115): три узла линией. Знаки узлов — формы из
 * токенов строки «Точка входа / Точка эвакуации» §2.8 (шевроны входа misp2,
 * глаз Кукловода pelena4 на pelena3, стрела открытой Точки signal); линия —
 * пунктир g4 (§4.2).
 */
function buildRoute(): HTMLElement {
  const route = el('div', 'sw-route');
  route.append(
    routeNode('Точка входа', 'sw-route-entry'),
    el('span', 'sw-route-link'),
    routeNode('Кукловод', 'sw-route-eye'),
    el('span', 'sw-route-link'),
    routeNode('Точка эвакуации', 'sw-route-exit'),
  );
  return route;
}

export function buildBriefingScreen(deps: BriefingDeps): BriefingScreen {
  const root = el('section', 'sw-screen sw-briefing');
  root.setAttribute('aria-label', 'Брифинг Рейда');

  const panel = el('div', 'sw-briefing-panel sw-panel sw-bevel-out');
  const headRow = el('div', 'sw-panel-head');
  headRow.append(el('h2', 'sw-h2', 'Брифинг'), el('span', 'sw-chip sw-chip-on-head', 'МИСП'));
  panel.append(headRow);

  const body = el('div', 'sw-brief-body');
  attachHoverSounds(root, deps.sounds);

  /** Строка брифинга: подпись слева, значение справа (§4.6); centered — по центру вертикали (схема маршрута выше строки текста). */
  function rowValue(label: string, centered = false): HTMLElement {
    const row = el('div', centered ? 'sw-row sw-row-center' : 'sw-row');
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
  // Схема маршрута сразу под целью: маршрут раскрывает её, а не карту Рейда.
  rowValue('Маршрут Рейда', true).append(buildRoute());
  // Таймер — крупным кеглем и amber: тот же «свет», что тревога Таймера в HUD.
  rowValue('Таймер необратимости').append(
    el('span', 'sw-nums sw-nums-lg sw-nums-warn', raidTimerText()),
  );
  rowValue('Точка эвакуации').append(el('span', 'sw-row-main', 'Открыта после гибели Кукловода'));

  // Таблица управления — один источник с паузой (controls.ts, SUMWOLF-8).
  // В брифинге — компактно, 2 колонки (4+5): девять строк в одну колонку
  // делают панель выше кадра 600 px и отрезают кнопки (SUMWOLF-99). Пауза
  // использует .sw-controls без модификатора — там места хватает.
  const controls = controlsList();
  controls.classList.add('sw-controls--cols');

  body.append(controls);

  const enterButton = el('button', 'sw-btn sw-btn-primary', 'Вход в пузырь');
  enterButton.type = 'button';
  enterButton.disabled = true;
  enterButton.addEventListener('click', () => {
    deps.sounds.confirm(); // «Вход в пузырь» — подтверждение действия
    deps.raid();
  });
  const chooseButton = el('button', 'sw-btn sw-btn-secondary', 'К выбору');
  chooseButton.type = 'button';
  chooseButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });

  const foot = el('div', 'sw-brief-foot');
  foot.append(enterButton, chooseButton);
  // Попытка нажать заблокированный «Вход в пузырь» — uiDeny (SUMWOLF-12).
  denyOnBlockedPointer(foot, () => enterButton, deps.sounds);

  panel.append(body, el('div', 'sw-sep'), foot);
  root.append(panel);

  return { root, onShow, setRaidAvailable };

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
