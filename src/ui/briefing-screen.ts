/**
 * Брифинг Рейда (DESIGN §4.6): строки «Рейд» (дискриминатор старта, SUMWOLF-272:
 * имя выбранного Рейда справочным тегом — паттерн плашки «МИСП» §4.3),
 * «Класс», «Цель», «Маршрут Рейда», «Таймер необратимости», «Точка эвакуации»
 * (подпись mono 14 капс g5 — значение sans 16 g7; значение per-raid,
 * SUMWOLF-310: «Открыта после гибели …» + имя босса из RAID_META.goal),
 * таблица управления
 * клавишами (keycap + действие — controls.ts), кнопки. «Вход в пузырь» активен,
 * когда точка сборки подтвердила старт (setRaidAvailable); «К выбору» —
 * возврат к выбору класса, Esc — то же самое.
 *
 * Маршрут — компактная схема трёх узлов линией (SUMWOLF-115, ревью UI-08):
 * Точка входа → Кукловод → Точка эвакуации. Это не карта Рейда: секреты и
 * планировка не раскрываются. Таймер пресета Сложности (СЛ-3, SUMWOLF-301:
 * 14:00…10:30) поднят крупным кеглем и amber — тем же «светом», что тревога
 * Таймера в HUD (§2.2).
 *
 * Канон-инвариант (GLOSSARY «Кукловод»): смерть Кукловода не освобождает
 * кукол; альтернативный путь — истребить всех кукол логова.
 *
 * Сборка карты Рейда — Promise (ADR-0009 п. В/Е): после «Входа в пузырь»
 * строка состояния в подвале — «Сборка Рейда…» (amber), отказ сборки — текст
 * точки сборки pelena4 с role="alert"; show('game') при ошибке не происходит.
 */
import type { ClassCard } from './class-cards';
import { controlsList } from './controls';
import { el } from './dom';
import { attachHoverSounds, denyOnBlockedPointer, type UiSounds } from './sounds';

export interface BriefingScreen {
  readonly root: HTMLElement;
  onShow(): void;
  setRaidAvailable(available: boolean): void;
  /**
   * Сборка Рейда в полёте (ADR-0009 п. Е.3): «Вход в пузырь» блокируется,
   * строка состояния — «Сборка Рейда…» (текст, без спиннера и мигания —
   * DESIGN §5). Снимает себя, но НЕ строку ошибки: отказ сборки переживает
   * разблокировку, пока его не заменят.
   */
  setBusy(busy: boolean): void;
  /** Отказ сборки Рейда текстом точки сборки (pelena4, role="alert"); null — убрать. */
  setError(text: string | null): void;
}

export interface BriefingDeps {
  readonly cards: readonly ClassCard[];
  /** Индекс выбранного класса (синхронен с рейлом выбора). */
  selected(): number;
  /**
   * Имя выбранного Рейда (ADR-0009 п. Е, SUMWOLF-272): дискриминатор старта —
   * игрок видит, какой Рейд входит. Геттер: выбор может смениться между
   * посещениями брифинга (назад → другой Рейд → снова брифинг).
   */
  raidName(): string;
  /**
   * Цель Рейда выбранного Рейда (SUMWOLF-302/306, [game]: RAID_META.goal —
   * raid-1 «Уничтожить Кукловода», R1 «Уничтожить Пламенного проповедника»).
   * Геттер, как raidName: Рейд может смениться между посещениями брифинга.
   */
  goal(): string;
  /**
   * Таймер Рейда выбранного пресета Сложности (SUMWOLF-301, [К] СЛ-3,
   * DIFFICULTY[d].raidSeconds: 14:00/12:00/11:00/10:30; «Глубина» — 12:00).
   * Геттер, как raidName: пресет может смениться между посещениями брифинга
   * (Esc → «Сложность» → другой пресет → снова брифинг). Формат М:СС —
   * как ячейка «Таймер» HUD.
   */
  timerText(): string;
  /** Обратно к выбору класса. */
  back(): void;
  /** «Вход в пузырь»: игрок подтвердил — интеграция стартует Рейд. */
  raid(): void;
  /** Звук кнопок и отказа на заблокированном «Входе в пузырь» (SUMWOLF-12). */
  sounds: UiSounds;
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
 * Значение строки «Точка эвакуации» per-raid (SUMWOLF-310): «Открыта после
 * гибели …» + имя босса в родительном. Формы не храним — берём из
 * RAID_META.goal («Уничтожить Кукловода» / «Уничтожить Пламенного
 * проповедника»): винительный одушевлённого совпадает с родительным, у обоих
 * Рейдов форма в строке цели уже верная («после гибели Кукловода», «после
 * гибели Пламенного проповедника») — отрезаем «Уничтожить ». Цель без этого
 * префикса (пустая или не из реестра) — прежняя строка raid-1: умолчания
 * брифинга стоят на дефолте Рейда, как и у оверлея HUD.
 */
function evacNote(goal: string): string {
  const KILL_PREFIX = 'Уничтожить ';
  return goal.startsWith(KILL_PREFIX)
    ? `Открыта после гибели ${goal.slice(KILL_PREFIX.length)}`
    : 'Открыта после гибели Кукловода';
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

  // Дискриминатор Рейда (SUMWOLF-272): первая строка отчёта — какой Рейд
  // входит; имя — из выбора экрана raidSelect. Значение — справочный тег
  // (паттерн плашки «МИСП» §4.3, sw-chip: mono 14 капс в рамке), не новый
  // визуал. Заполняется в onShow: выбор может смениться между посещениями.
  const raidValue = rowValue('Рейд');
  const classValue = rowValue('Класс');
  // Цель — Рейда (SUMWOLF-302/306): goal в onShow, как raidName. Примечание —
  // механика логова raid-1 (куклы); per-raid примечание — задача content.
  const goalValue = rowValue('Цель');
  const goalMain = el('span', 'sw-row-main');
  goalValue.append(
    goalMain,
    el('span', 'sw-row-note',
      'Куклы не освобождаются. Альтернативный путь — истребить всех кукол логова: Кукловод погибает вместе с последней.'),
  );
  // Схема маршрута сразу под целью: маршрут раскрывает её, а не карту Рейда.
  rowValue('Маршрут Рейда', true).append(buildRoute());
  // Таймер — крупным кеглем и amber: тот же «свет», что тревога Таймера в
  // HUD. Значение — пресета Сложности (СЛ-3), заполняется в onShow.
  const timerValue = rowValue('Таймер необратимости');
  // Точка эвакуации per-raid (SUMWOLF-310): значение — в onShow из deps.goal(),
  // как goal/raidName (Рейд может смениться между посещениями); дефолт —
  // прежняя строка raid-1: сборка экрана без Рейда не врёт.
  const evacValue = rowValue('Точка эвакуации');
  const evacMain = el('span', 'sw-row-main', 'Открыта после гибели Кукловода');
  evacValue.append(evacMain);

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

  // Строка сборки Рейда (ADR-0009 п. Е.3): слева в подвале, как строка
  // состояния лобби (§4.13.2). Текст важнее цвета: ожидание amber, отказ
  // pelena4 и role="alert". Многоточие статично: спиннера и мигания нет.
  const statusNode = el('span', 'sw-help sw-brief-status');
  statusNode.setAttribute('role', 'status');
  statusNode.setAttribute('aria-live', 'polite');
  statusNode.hidden = true;

  const foot = el('div', 'sw-brief-foot');
  foot.append(statusNode, enterButton, chooseButton);
  // Попытка нажать заблокированный «Вход в пузырь» — uiDeny (SUMWOLF-12).
  denyOnBlockedPointer(foot, () => enterButton, deps.sounds);

  panel.append(body, el('div', 'sw-sep'), foot);
  root.append(panel);

  // Доступность «Входа в пузырь» — состояние точки сборки (setRaidAvailable)
  // минус сборка в полёте (setBusy): оба сеттера пишут один атрибут, поэтому
  // хранятся отдельно и сводятся здесь.
  let available = false;
  let busy = false;
  /** Тон строки сейчас: отказ (error) переживает setBusy(false), ожидание (wait) — нет. */
  let tone: 'wait' | 'error' | null = null;

  function syncEnter(): void {
    enterButton.disabled = !available || busy;
  }

  function showStatus(text: string, next: 'wait' | 'error'): void {
    tone = next;
    statusNode.textContent = text;
    statusNode.classList.toggle('sw-brief-status--wait', next === 'wait');
    statusNode.classList.toggle('sw-brief-status--error', next === 'error');
    statusNode.setAttribute('role', next === 'error' ? 'alert' : 'status');
    statusNode.hidden = false;
  }

  return { root, onShow, setRaidAvailable, setBusy, setError };

  function onShow(): void {
    const card = deps.cards[deps.selected()] as ClassCard;
    raidValue.replaceChildren(el('span', 'sw-chip', deps.raidName()));
    classValue.replaceChildren(el('span', 'sw-row-main', card.fullName));
    goalMain.replaceChildren(deps.goal());
    timerValue.replaceChildren(el('span', 'sw-nums sw-nums-lg sw-nums-warn', deps.timerText()));
    evacMain.replaceChildren(evacNote(deps.goal()));
    // Центр не бывает пуст: фокус на доступном действии.
    (enterButton.disabled ? chooseButton : enterButton).focus({ preventScroll: true });
  }

  function setRaidAvailable(next: boolean): void {
    available = next;
    syncEnter();
  }

  function setBusy(next: boolean): void {
    busy = next;
    syncEnter();
    if (next) showStatus('Сборка Рейда…', 'wait');
    else if (tone !== 'error') hideStatus(); // отказ сборки не глотается — строку ошибки оставляем
  }

  function setError(text: string | null): void {
    if (text === null) hideStatus();
    else showStatus(text, 'error');
  }

  function hideStatus(): void {
    tone = null;
    statusNode.textContent = '';
    statusNode.hidden = true;
  }
}
