/**
 * Кнопка «Во весь экран» / «Свернуть» (SUMWOLF-120, ADR-0006 п. 2
 * дополнения о полноэкранном режиме): пункт главного меню и паузы в стиле
 * §4.4 — тот же .sw-menu-item с курсором ▶/▷ и его состояниями
 * (default/hover/focus), клавиатуре доступна наравне с пунктами.
 *
 * Режим вызывает точка сборки (ScreensHandle.onFullscreenToggle): ui
 * Fullscreen API не трогает — запрос режима и Keyboard Lock требуют жест
 * игрока, поэтому слушателя зовут СИНХРОННО в клике, до всякого await
 * (ADR-0006, «Дополнение — Keyboard Lock» п. 2). Состояние приходит обратно
 * через ScreensHandle.setFullscreen: подпись текстом по active («Свернуть» —
 * режим включён), признак состояния кроме цвета — сама подпись + aria-pressed
 * (§4.11: глифа полноэкранного режима в закрытом наборе нет, новый глиф —
 * ревизия дизайн-системы, не «временный» рисунок).
 *
 * supported = document.fullscreenEnabled (режим запрещён встроившей страницей):
 * false — пункт заблокирован «призраком» (§4.7): обещания, которое среда не
 * выполнит, кнопка не даёт. Отказ браузера при поддержке (нет жеста) — не
 * ошибка игры: она остаётся в окне (ADR-0006 п. 2).
 */
import { el } from './dom';
import type { FullscreenState } from './types';
import type { UiSounds } from './sounds';

/** Кнопка полноэкранного режима: root для списка пунктов, sync — состояние. */
export interface FullscreenButton {
  readonly root: HTMLButtonElement;
  /** Перечитать состояние точки сборки (подпись, aria-pressed, блокировка). */
  sync(state: FullscreenState): void;
}

/** Подпись по состоянию: активен режим — «Свернуть», иначе «Во весь экран». */
function label(active: boolean): string {
  return active ? 'Свернуть' : 'Во весь экран';
}

export function buildFullscreenButton(
  toggle: () => void,
  sounds: UiSounds,
): FullscreenButton {
  const text = el('span', 'sw-menu-text', label(false));
  const root = document.createElement('button');
  root.type = 'button';
  root.className = 'sw-menu-item sw-fullscreen';
  root.setAttribute('aria-pressed', 'false');
  root.append(el('span', 'sw-cursor'), text);

  root.addEventListener('click', () => {
    sounds.click();
    // Синхронно, пока жест игрока в силе: requestFullscreen() и
    // keyboard.lock() требуют transient user activation (ADR-0006).
    toggle();
  });

  return {
    root,
    sync(state: FullscreenState): void {
      text.textContent = label(state.active);
      root.setAttribute('aria-pressed', String(state.active));
      root.disabled = !state.supported;
    },
  };
}
