/**
 * Экранная машина UI (SUMWOLF-7): главное меню → выбор класса → брифинг,
 * 'game' — оверлей скрыт. Экраны — DOM-оверлеи точно поверх кадра (DESIGN
 * §4.1): доступны клавиатуре, скринридеру и playwright.
 *
 * Границы модуля: UI не знает о сим — только о данных карточек (stats.ts)
 * и колбэках интеграции. Ввод: пока оверлей виден, игровые клавиши
 * (WASD/стрелки/E/F/Q/Tab/Ctrl/Space) не доходят до KeyboardController —
 * глушились на оверлее и в window-capture, если фокус вне оверлея.
 *
 * Контракт для main.ts (architect, SUMWOLF-10/интеграция):
 *   const screens = mountScreens(document.querySelector('#game'));
 *   screens.onStartRaid((classId) => { ...поднять Рейд с классом classId... });
 *   screens.setRaidAvailable(true);   // после того как старт Рейда готов
 *   screens.show('menu');             // или сразу 'game', если Рейд идёт
 */
import { buildClassCards } from './class-cards';
import { el } from './dom';
import { buildMenuScreen, type MenuScreen } from './menu-screen';
import { buildClassSelectScreen, type ClassSelectScreen } from './class-select-screen';
import { buildBriefingScreen, type BriefingScreen } from './briefing-screen';
import { mountStyles } from './styles';
import type { ScreenState } from './types';
import type { ClassId } from '../sim/data/stats';

/** Базовый макет оверлея — 960×600 (k = 3, DESIGN §4.1); масштаб = кадр/960. */
const DESIGN_WIDTH = 960;

/** Игровые клавиши (bindings KeyboardController), глушимые в меню. */
const GAME_KEYS: ReadonlySet<string> = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyE', 'Space', 'KeyF', 'ControlLeft', 'ControlRight', 'KeyQ', 'Tab',
]);

interface ScreenView {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface ScreensHandle {
  /** Текущее состояние ('game' — оверлей скрыт). */
  readonly state: ScreenState;
  /** Выбранный в рейле класс. */
  readonly selectedClass: ClassId;
  /** Показать экран; 'game' прячет оверлей и возвращает ввод симуляции. */
  show(state: ScreenState): void;
  /** Разблокировать «Вход в пузырь» (интеграция готова стартовать Рейд). */
  setRaidAvailable(available: boolean): void;
  /** Подписка: игрок подтвердил вход в пузырь (SUMWOLF-10). */
  onStartRaid(listener: (classId: ClassId) => void): void;
  /** Снять всё и вернуть DOM к исходному виду. */
  dispose(): void;
}

export function mountScreens(frame: HTMLElement): ScreensHandle {
  mountStyles();

  const parent = frame.parentElement;
  if (parent === null) throw new Error('Экранам нужен родительский узел кадра');

  // Обёртка поверх кадра: inset 0 совпадает с CSS-боксом canvas.
  const wrap = el('div', 'sumwolf-frame-wrap');
  parent.insertBefore(wrap, frame);
  frame.style.display = 'block';
  wrap.appendChild(frame);

  const root = el('div', 'sumwolf-ui');
  const plane = el('div', 'sw-frame');
  root.appendChild(plane);
  wrap.appendChild(root);

  const cards = buildClassCards();
  let selected = 0;
  let state: ScreenState = 'menu';
  let raidListener: ((classId: ClassId) => void) | null = null;

  const menu: MenuScreen = buildMenuScreen(go);
  const classSelect: ClassSelectScreen = buildClassSelectScreen({
    cards,
    selected: () => selected,
    select: (index) => {
      selected = index;
    },
    confirm: () => go('briefing'),
    back: () => go('menu'),
  });
  const briefing: BriefingScreen = buildBriefingScreen({
    cards,
    selected: () => selected,
    back: () => go('classSelect'),
    raid: () => raidListener?.(cards[selected]!.id),
  });

  const screens = new Map<ScreenState, ScreenView>([
    ['menu', menu],
    ['classSelect', classSelect],
    ['briefing', briefing],
  ]);

  // Оверлей глушит все клавиши, пока виден: до KeyboardController (window,
  // bubble) они не доходят — игровое движение не «течёт» под меню.
  root.addEventListener('keydown', (event) => {
    if (state !== 'game') event.stopPropagation();
  });

  // Фокус вне оверлея (клик мимо): гасим игровые клавиши на capture-фазе —
  // раньше bubble-слушателей KeyboardController.
  const guard = (event: KeyboardEvent): void => {
    if (state === 'game') return;
    if (root.contains(event.target as Node)) return;
    if (!GAME_KEYS.has(event.code)) return;
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener('keydown', guard, true);

  // Масштаб плоскости вёрстки = ширина кадра / 960 (целый k даёт 1:1 пиксель).
  const fit = (): void => {
    const width = frame.clientWidth;
    if (width > 0) plane.style.transform = `scale(${width / DESIGN_WIDTH})`;
  };
  const resizeObserver = new ResizeObserver(fit);
  resizeObserver.observe(frame);
  fit();

  // Стартовое состояние — меню: маунт сразу даёт coherent-оверлей; интеграция
  // может сразу перевести в 'game'.
  show('menu');

  function go(next: ScreenState): void {
    show(next);
  }

  function show(next: ScreenState): void {
    state = next;
    if (next === 'game') {
      root.hidden = true;
      (document.activeElement as HTMLElement | null)?.blur?.();
      return;
    }
    root.hidden = false;
    for (const [key, view] of screens) view.root.hidden = key !== next;
    const view = screens.get(next)!;
    view.root.classList.remove('sw-enter'); // перезапуск входа панели (§5.2)
    void view.root.offsetWidth;
    view.root.classList.add('sw-enter');
    view.onShow();
  }

  return {
    get state(): ScreenState {
      return state;
    },
    get selectedClass(): ClassId {
      return cards[selected]!.id;
    },
    show,
    setRaidAvailable(available: boolean): void {
      briefing.setRaidAvailable(available);
    },
    onStartRaid(listener: (classId: ClassId) => void): void {
      raidListener = listener;
    },
    dispose(): void {
      resizeObserver.disconnect();
      window.removeEventListener('keydown', guard, true);
      parent.insertBefore(frame, wrap);
      frame.style.display = '';
      wrap.remove();
    },
  };
}
