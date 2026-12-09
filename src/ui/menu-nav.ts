/**
 * Навигация клавиатурой по пунктам меню и паузы (SUMWOLF-134, DESIGN §4.4,
 * §4.11): ↑/↓ и W/S — предыдущий/следующий пункт; Enter/Space активируют
 * (нативное поведение кнопки, отдельного кода не нужно), Esc — назад
 * (уровень screens.ts). Курсор ▶ у пункта в фокусе даёт CSS
 * (.sw-menu-item:focus-visible, §4.4 «выбран (фокус)»).
 *
 * Tab / Shift+Tab остаются нативными (канон §4.4 «нативный порядок фокуса»):
 * tabindex пунктов модуль не трогает — roving tabindex канон §4.11 держит для
 * рейлов-`listbox` (выбор Рейда/класса/«Сложность»), у пунктов меню роли
 * listbox нет.
 *
 * W/S — по `event.code` (KeyW/KeyS): те же физические клавиши, что и движение
 * в Рейде, раскладка не важна (bindings KeyboardController — по code).
 * Заблокированный пункт («призрак» §4.7, например «Во весь экран» без
 * поддержки среды или «Продолжить» гостя) пропускается: фокус на нём
 * невозможен и стрелками он не достигается. Край списка — остаёмся на текущем
 * пункте (заворота нет — как у рейлов §4.5).
 */

/** Пункты контейнера — прямые дети-кнопки (как рейлы читают свои строки). */
function itemsOf(container: HTMLElement): HTMLButtonElement[] {
  const items: HTMLButtonElement[] = [];
  for (let index = 0; index < container.children.length; index += 1) {
    const node = container.children[index] as HTMLElement;
    // Не `instanceof HTMLButtonElement`: глобала в node-рантайме смоуков нет
    // (ReferenceError — прецедент Node в screens.ts guard), тег честнее.
    if (node !== null && node.tagName === 'BUTTON') items.push(node as HTMLButtonElement);
  }
  return items;
}

/**
 * Навесить навигацию ↑/↓/W/S на контейнер пунктов (`.sw-menu-items`,
 * `.sw-pause-items`). Пункты — кнопки `.sw-menu-item` внутри контейнера;
 * модалка «Об игре» живёт вне контейнера, её фокус стрелки не трогают.
 */
export function attachItemNavigation(container: HTMLElement): void {
  container.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.repeat) return; // автоповтор — не навигация (как у Esc в screens.ts)
    const down = event.key === 'ArrowDown' || event.code === 'KeyS';
    const up = event.key === 'ArrowUp' || event.code === 'KeyW';
    if (!down && !up) return;
    const items = itemsOf(container);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return; // фокус вне пунктов (модалка «Об игре») — не двигаем
    let next = current + (down ? 1 : -1);
    // «Призраки» непроходимы: следующий НЕ заблокированный пункт по ходу.
    while (next >= 0 && next < items.length && items[next]!.disabled) next += down ? 1 : -1;
    if (next < 0 || next >= items.length) return; // край списка — пункт не меняется
    event.preventDefault(); // стрелки скроллят страницу — в меню движения нет
    items[next]!.focus({ preventScroll: true });
  });
}
