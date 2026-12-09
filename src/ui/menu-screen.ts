/**
 * Главное меню (DESIGN §4.4): титул, лента-разметка, пункты, «Об игре».
 * Фон — чёрный, по краям спокойный дизер Пелены (g0/pelena1/pelena2, ≤ 15 %).
 */
import { el } from './dom';
import type { FullscreenButton } from './fullscreen-button';
import { attachItemNavigation } from './menu-nav';
import type { MuteButton } from './mute-button';
import { attachHoverSounds, type UiSounds } from './sounds';
import type { ScreenState } from './types';

export interface MenuScreen {
  readonly root: HTMLElement;
  onShow(): void;
}

const ABOUT_LINES: readonly string[] = [
  'Планету накрыла Пелена — аномалия, искажающая разум и материю. Люди внутри её пузыря перестают быть собой.',
  'МИСП — Международная Инициатива Сдерживания Пелены. Её оперативники входят в пузырь, пока отметка держит разум.',
];
/** Лор-хвост «Об игре» после цели: инвариант Кукловода (GLOSSARY). */
const ABOUT_GOAL_TAIL = 'Смерть Кукловода не освобождает кукол.';

const VERSION_LINE = 'Сумрак: Рейд · вертикальный срез v0.1.0';

export function buildMenuScreen(
  go: (state: ScreenState) => void,
  sounds: UiSounds,
  mute?: MuteButton,
  fullscreen?: FullscreenButton,
  /** Цели Рейдов реестра (SUMWOLF-302/306, RAID_META.goal) — «Об игре». */
  goals?: readonly string[],
): MenuScreen {
  const root = el('section', 'sw-screen sw-menu');
  root.setAttribute('aria-label', 'Главное меню');
  attachHoverSounds(root, sounds);

  // Дизер Пелены по краям (§4.4): по две полосы на кромку, шаг 100 мс.
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    const zone = el('div', `sw-dither sw-dither-${edge}`);
    zone.append(el('i'), el('i'));
    root.append(zone);
  }

  const col = el('div', 'sw-menu-col');
  col.append(
    el('h1', 'sw-title', 'Сумрак: Рейд'),
    el('div', 'sw-ribbon sw-menu-ribbon'),
    el('p', 'sw-menu-tagline', 'МИСП · отчёт о Рейде · пузырь Пелены'),
  );

  const items = el('div', 'sw-menu-items');
  // «Одиночная игра» (SUMWOLF-257, §4.4 — вместо «Начать Рейд»): выбор Рейда
  // (ADR-0009 п. Е.1, SUMWOLF-272), затем выбор класса (§4.5), брифинг (§4.6)
  // и Рейд с Отрядом из одного. Лобби Отряда в этом пути не участвует.
  const startButton = menuItem('Одиночная игра', () => {
    sounds.click();
    go('raidSelect');
  });
  // Сетевой Рейд (SUMWOLF-160): комната по коду через релей — отдельное лобби.
  // Единственный вход в кооп (§4.4, SUMWOLF-257); порядок пунктов фиксирован:
  // «Одиночная игра» → «Сетевой Рейд» → «Об игре».
  const netButton = menuItem('Сетевой Рейд', () => {
    sounds.click();
    go('netlobby');
  });
  const aboutButton = menuItem('Об игре', () => {
    sounds.click();
    openAbout();
  });
  items.append(startButton, netButton, aboutButton);
  // «Звук: вкл/выкл» (SUMWOLF-12) — после навигационных пунктов, стиль тот же
  // (§4.4). Без аудио точки сборки кнопки нет: тумблер без состояния врал бы.
  if (mute !== undefined) items.append(mute.root);
  // «Во весь экран» (SUMWOLF-120/101, ADR-0006 п. 2) — рядом с mute, среди
  // настроек; режим вызывает точка сборки (жест игрока), подпись — по active.
  if (fullscreen !== undefined) items.append(fullscreen.root);
  // ↑/↓/W/S по пунктам (SUMWOLF-134, §4.4): Tab остаётся нативным, Enter/Space
  // активируют сами кнопки.
  attachItemNavigation(items);
  col.append(items);

  // Модалка «Об игре»: панель §4.3, три строки о мире. Цель — из реестра
  // (SUMWOLF-302/306): Рейды сборки перечислены с их целями, инвариант
  // Кукловода — хвостом (GLOSSARY; куклы — raid-1).
  const modal = el('div', 'sw-modal');
  modal.hidden = true;
  const aboutBody = el('div', 'sw-about-body');
  for (const line of ABOUT_LINES) aboutBody.append(el('p', 'sw-body', line));
  const goalLines = goals ?? [];
  if (goalLines.length > 0) {
    aboutBody.append(el('p', 'sw-body', `Цели Рейдов: ${goalLines.join('; ')}. ${ABOUT_GOAL_TAIL}`));
  }
  const closeButton = el('button', 'sw-btn sw-btn-secondary', 'Закрыть');
  closeButton.type = 'button';
  closeButton.addEventListener('click', () => {
    sounds.click();
    closeAbout();
  });
  const aboutPanel = el('div', 'sw-panel sw-bevel-out sw-about');
  const aboutHead = el('div', 'sw-panel-head');
  aboutHead.append(el('h2', 'sw-h2', 'Об игре'));
  const aboutBodyWrap = el('div', 'sw-panel-body');
  aboutBodyWrap.append(aboutBody);
  const aboutFoot = el('div', 'sw-panel-foot');
  aboutFoot.append(closeButton);
  aboutPanel.append(aboutHead, aboutBodyWrap, aboutFoot);
  modal.append(aboutPanel);
  col.append(modal);

  col.append(el('p', 'sw-menu-version', VERSION_LINE));
  root.append(col);

  function openAbout(): void {
    modal.hidden = false;
    closeButton.focus({ preventScroll: true });
  }
  function closeAbout(): void {
    modal.hidden = true;
    aboutButton.focus({ preventScroll: true });
  }

  // Esc закрывает модалку; остальное — уровень экранной машины (screens.ts).
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.hidden) {
      event.preventDefault();
      closeAbout();
    }
  });

  return {
    root,
    onShow(): void {
      modal.hidden = true;
      mute?.sync(); // состояние mute мог сменить другой экран (пауза)
      startButton.focus({ preventScroll: true });
    },
  };
}

/** Пункт меню: курсор ▶/▷ формой (clip-path), состояние — цветом текста. */
function menuItem(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sw-menu-item';
  button.append(el('span', 'sw-cursor'), el('span', 'sw-menu-text', label));
  button.addEventListener('click', action);
  return button;
}
