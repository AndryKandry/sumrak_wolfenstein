/**
 * Выбор Рейда (ADR-0009 п. Е, SUMWOLF-272): экран между меню и выбором класса —
 * маршрут сингла «Одиночная игра» (SUMWOLF-257) стал menu → raidSelect →
 * classSelect → briefing. Каркас §4.1 на существующих панелях (netlobby-стиль
 * §4.13, никакого второго kit): H1 «Выбор Рейда» с лентой-разметкой, панель со
 * списком Рейдов и подвалом действий (§4.3). Список — строки из RAID_META
 * (имя + подзаголовок brief, порядок по order), `listbox` с roving tabindex:
 * ↑/↓ и W/S — выбор (SUMWOLF-134), Enter — подтверждение (§4.11), Esc — назад
 * (уровень screens.ts).
 * hover/focus/выбранная — §4.5/§4.7: лицо g3, планка 4 px amber слева, рамка
 * amber — те же токены, что у карточки класса.
 *
 * Данных карт здесь нет: ui читает ТОЛЬКО метаданные (ADR-0009 п. А.4 —
 * статический импорт фабрик перечёркивает код-сплит). Выбор хранит экранная
 * машина (screens.ts → selectedRaidId), точка сборки собирает карту по нему.
 *
 * Арт-гейт 272 (MED-1/2): внешний каркас §4.1 — общие поля 24 px и растяжка
 * панели до низа кадра даёт базовое правило .sw-raids в styles.ts (тот же
 * каркас, что .sw-class); hover строки разделен с selected — рамка 1 px g5 и
 * имя g8 только на невыбранной, amber держится строго за aria-selected,
 * фокус курсором не двигается (roving tabindex — клавиатура и клик).
 */
import { el } from './dom';
import type { RaidMeta } from '../sim/data/raids';
import { attachHoverSounds, type UiSounds } from './sounds';

export interface RaidSelectScreen {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface RaidSelectDeps {
  /** Список Рейдов по возрастанию order (RAID_META) — ui Рейды не добавляет. */
  readonly raids: readonly RaidMeta[];
  /** Индекс выбранной строки (источник — экранная машина). */
  selected(): number;
  select(index: number): void;
  /** «Подтвердить» → выбор класса. */
  confirm(): void;
  /** «Назад» → главное меню (и Esc — screens.ts). */
  back(): void;
  /** Звук выбора строки и подтверждения (SUMWOLF-12). */
  readonly sounds: UiSounds;
}

/** «N Рейд/Рейда/Рейдов» — тег-счётчик полосы панели (§4.3), русское множественное. */
function raidCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'Рейда'
      : mod10 === 1 && mod100 !== 11
        ? 'Рейд'
        : 'Рейдов';
  return `${count} ${word}`;
}

export function buildRaidSelectScreen(deps: RaidSelectDeps): RaidSelectScreen {
  const root = el('section', 'sw-screen sw-raids');
  root.setAttribute('aria-label', 'Выбор Рейда');
  attachHoverSounds(root, deps.sounds);

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Выбор Рейда'), el('div', 'sw-ribbon'));
  root.append(head);

  // Панель списка (§4.3) — тот же каркас, что панель деталей выбора класса:
  // полоса-заголовок с тегом справа (как «Защита» у класса, «МИСП» у
  // брифинга), тело, разделитель, подвал действий.
  const panel = el('section', 'sw-detail sw-bevel-out');
  const panelHead = el('div', 'sw-detail-head');
  const panelTitle = el('h2', 'sw-h2 sw-detail-title', 'Рейды');
  const panelChip = el('span', 'sw-chip sw-chip-on-head', raidCountLabel(deps.raids.length));
  panelHead.append(panelTitle, panelChip);
  panel.append(panelHead);

  // ── Список Рейдов: listbox с roving tabindex (§4.5) ──────────────────────
  const list = el('div', 'sw-raids-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Рейды этой сборки');

  deps.raids.forEach((raid, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'sw-raid-row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.setAttribute('aria-label', `${raid.name}. ${raid.brief}`);
    // Имя и подзаголовок — одна строка данных реестра; порядок даёт order.
    row.append(el('span', 'sw-raid-name', raid.name), el('span', 'sw-raid-brief', raid.brief));
    row.addEventListener('click', () => {
      deps.sounds.click(); // выбор строки — навигация, не подтверждение
      deps.select(index);
      sync();
    });
    list.append(row);
  });

  // ↑/↓ (и W/S — те же физические клавиши, SUMWOLF-134) — выбор, Enter —
  // подтверждение, Esc — назад (уровень screens.ts).
  list.addEventListener('keydown', (event) => {
    const down = event.key === 'ArrowDown' || event.code === 'KeyS';
    const up = event.key === 'ArrowUp' || event.code === 'KeyW';
    if (down || up) {
      event.preventDefault();
      const delta = down ? 1 : -1;
      const next = Math.min(Math.max(deps.selected() + delta, 0), deps.raids.length - 1);
      deps.select(next);
      sync();
      rowAt(next)?.focus({ preventScroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      confirm();
    }
  });

  function rowAt(index: number): HTMLElement | null {
    return list.children[index] as HTMLElement | null;
  }

  /** roving tabindex + aria-selected по текущему выбору. */
  function sync(): void {
    const selected = deps.selected();
    for (let index = 0; index < list.children.length; index += 1) {
      const row = rowAt(index);
      if (row === null) continue;
      row.tabIndex = index === selected ? 0 : -1;
      row.setAttribute('aria-selected', index === selected ? 'true' : 'false');
    }
  }

  const confirmButton = el('button', 'sw-btn sw-btn-primary', 'Подтвердить');
  confirmButton.type = 'button';
  confirmButton.addEventListener('click', () => confirm());
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  const foot = el('div', 'sw-detail-foot');
  foot.append(confirmButton, backButton);

  panel.append(list, el('div', 'sw-sep'), foot);

  // Раскладка §4.5: панель во всю ширину тела экрана (список один — рейла
  // с деталями, как у выбора класса, здесь нет).
  const body = el('div', 'sw-class-body');
  body.append(panel);
  root.append(body);
  sync(); // roving tabindex + aria-selected по начальному выбору

  function confirm(): void {
    deps.sounds.confirm();
    deps.confirm();
  }

  return {
    root,
    onShow(): void {
      sync();
      // Фокус при входе — выбранная строка (ADR-0009 п. Е.2).
      rowAt(deps.selected())?.focus({ preventScroll: true });
    },
  };
}
