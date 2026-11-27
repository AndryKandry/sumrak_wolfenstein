/**
 * Звук интерфейса для экранов (SUMWOLF-12, стык с main.ts 6213fde): ui получает
 * `UiAudio` типом (`import type` — связи времени выполнения нет, ADR-0006 п. 1)
 * и оборачивает его в UiSounds: семантика кнопок — в ui, синтез — в audio.
 *
 * СЕМАНТИКА ПО КОНТРАКТУ audio/api.ts (не «клик — всегда confirm»):
 *  - click  → uiClick   «кнопка нажата»: навигация по экранам, «Об игре»,
 *            «Назад», «Управление», выбор карточки;
 *  - confirm → uiConfirm «действие подтверждено»: «Вход в пузырь»,
 *            «Подтвердить» класса, «Продолжить», «Повторить/Новый Рейд»;
 *  - hover  → uiHover   наведение на интерактивный элемент;
 *  - deny   → uiDeny    попытка нажать заблокированную кнопку («призрак» §4.7).
 *
 * АУДИО НЕ ПРИШЛО (аргумент не задан, смоуки, node) — SILENT no-op: вызовы
 * исчезают, разметка не ветвится. AudioContext заводится по первому user
 * gesture в самом движке (audio/api.ts) — ui ничего не «разблокирует».
 */
import type { UiAudio } from '../audio/api';

/** Звуки экранов: что ui зовёт по интеракциям. */
export interface UiSounds {
  click(): void;
  hover(): void;
  confirm(): void;
  deny(): void;
}

/** Заглушка: звук не подключён — все вызовы no-op. */
const SILENT: UiSounds = {
  click() {},
  hover() {},
  confirm() {},
  deny() {},
};

/** Адаптер UiAudio → UiSounds; без аудио — SILENT. */
export function createUiSounds(audio?: UiAudio): UiSounds {
  if (audio === undefined) return SILENT;
  return {
    click: () => audio.uiClick(),
    hover: () => audio.uiHover(),
    confirm: () => audio.uiConfirm(),
    deny: () => audio.uiDeny(),
  };
}

/**
 * Наведение на кнопки внутри root — делегированным mouseover (он всплывает,
 * в отличие от pointerenter): один слушатель на экран, звук один на вход в
 * кнопку, а не на каждый пиксель проводки.
 */
export function attachHoverSounds(root: HTMLElement, sounds: UiSounds): void {
  root.addEventListener('mouseover', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest?.('button') as HTMLButtonElement | null | undefined;
    if (!button || button.disabled || button.dataset.swHovered === '1') return;
    button.dataset.swHovered = '1';
    sounds.hover();
  });
  root.addEventListener('mouseout', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest?.('button') as HTMLButtonElement | null | undefined;
    if (button !== null && button !== undefined) button.dataset.swHovered = '';
  });
}

/**
 * Звук отказа при попытке нажать заблокированную кнопку («призрак» §4.7):
 * disabled-кнопка исключена из hit-testing браузера — pointerdown всплывает от
 * контейнера, а принадлежность точки кнопке проверяется по её rect (он есть и
 * у заблокированной). Клавиатурой заблокированная кнопка не фокусируется
 * вовсе, поэтому pointerdown — единственный канал «попытки».
 */
export function denyOnBlockedPointer(
  container: HTMLElement,
  blocked: () => HTMLButtonElement | null,
  sounds: UiSounds,
): void {
  container.addEventListener('pointerdown', (event) => {
    const button = blocked();
    if (button === null || !button.disabled) return;
    const rect = button.getBoundingClientRect?.();
    if (rect === undefined) return;
    const { clientX, clientY } = event;
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
      sounds.deny();
    }
  });
}
