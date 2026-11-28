/**
 * Пауза (DESIGN §4.10): кадр затемнён --bg на 60 % (единственное разрешённое
 * прозрачное затемнение DOM, §2.4 п. 4), по центру панель с H1 «Пауза» и
 * пунктами «Продолжить», «Управление», «В главное меню». Под паузой не
 * анимируется ничего: цикл вне 'game' не шагает и не рисует (точка сборки),
 * в самой панели анимаций нет.
 *
 * Esc: из Рейда — пауза (уровень screens.ts, capture до слушателей окна);
 * в паузе — «Продолжить», а при открытом списке управления — назад к пунктам
 * (escape() возвращает true, если Esc поглощён списком).
 *
 * «Продолжить» — через слушатель resume (точка сборки заново открывает вентиль
 * ввода: он закрывается на каждом кадре вне 'game'). «В главное меню» — в
 * слушатель menu: Рейд при этом теряется, новый начинается с новым Sim.
 */
import { el } from './dom';
import { controlsList } from './controls';
import type { FullscreenButton } from './fullscreen-button';
import type { MuteButton } from './mute-button';
import { attachHoverSounds, type UiSounds } from './sounds';

export interface PauseScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Esc в паузе: true — Esc поглощён (закрыли «Управление»), false — продолжить. */
  escape(): boolean;
}

export interface PauseDeps {
  /** «Продолжить» — возврат в 'game'; точка сборки переоткрывает вентиль. */
  resume(): void;
  /** «В главное меню» — выход из Рейда (Рейд теряется). */
  menu(): void;
  /** Звук кнопок паузы (SUMWOLF-12). */
  sounds: UiSounds;
  /** Кнопка «Звук: вкл/выкл» (SUMWOLF-12); без аудио точки сборки — нет. */
  mute?: MuteButton;
  /** Кнопка «Во весь экран»/«Свернуть» (SUMWOLF-120/101, ADR-0006 п. 2). */
  fullscreen?: FullscreenButton;
}

export function buildPauseScreen(deps: PauseDeps): PauseScreen {
  const root = el('section', 'sw-screen sw-pause');
  root.setAttribute('aria-label', 'Пауза');
  attachHoverSounds(root, deps.sounds);

  const panel = el('div', 'sw-panel sw-bevel-out sw-pause-panel');
  const head = el('div', 'sw-panel-head');
  head.append(el('h1', 'sw-h1', 'Пауза'));

  const items = el('div', 'sw-pause-items');
  const resumeButton = pauseItem('Продолжить', () => {
    deps.sounds.confirm(); // «Продолжить» — подтверждение действия (§ audio/api)
    deps.resume();
  });
  const controlsButton = pauseItem('Управление', () => {
    deps.sounds.click();
    toggleControls();
  });
  const menuButton = pauseItem('В главное меню', () => {
    deps.sounds.click();
    deps.menu();
  });
  // «Звук: вкл/выкл» (SUMWOLF-12) и «Во весь экран» (SUMWOLF-120/101) — после
  // «Управление», перед выходом в меню: настройка не должна стоять последней.
  // Стиль пунктов панели (§4.4/§4.10); режим вызывает точка сборки.
  items.append(resumeButton, controlsButton);
  if (deps.mute !== undefined) items.append(deps.mute.root);
  if (deps.fullscreen !== undefined) items.append(deps.fullscreen.root);
  items.append(menuButton);

  // Список управления — тот же, что в брифинге (controls.ts): скрыт по умолчанию.
  const controls = controlsList();
  controls.classList.add('sw-pause-controls');
  controls.hidden = true;

  const body = el('div', 'sw-pause-body');
  body.append(items, controls);
  panel.append(head, body);
  root.append(panel);

  function toggleControls(): void {
    const opening = controls.hidden;
    controls.hidden = !opening;
    (opening ? controlsButton : resumeButton).focus({ preventScroll: true });
  }

  return {
    root,
    onShow(): void {
      controls.hidden = true;
      deps.mute?.sync(); // состояние mute мог сменить другой экран (меню)
      resumeButton.focus({ preventScroll: true });
    },
    escape(): boolean {
      if (controls.hidden) return false; // Esc не поглощён: продолжить
      controls.hidden = true;
      resumeButton.focus({ preventScroll: true });
      return true;
    },
  };
}

/** Пункт панели паузы — стиль пунктов меню (§4.4), курсор ▶/▷ формой. */
function pauseItem(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sw-menu-item';
  button.append(el('span', 'sw-cursor'), el('span', 'sw-menu-text', label));
  button.addEventListener('click', action);
  return button;
}
