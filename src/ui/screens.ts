/**
 * Экранная машина UI (SUMWOLF-7): главное меню → Лобби отряда (SUMWOLF-151:
 * места и классы) → брифинг, 'game' — оверлей скрыт. Экраны — DOM-оверлеи
 * точно поверх кадра (DESIGN §4.1): доступны клавиатуре, скринридеру и
 * playwright.
 *
 * Границы модуля: UI не знает о сим — только о данных карточек (stats.ts)
 * и колбэках интеграции. Ввод: пока оверлей виден, игровые клавиши
 * (WASD/стрелки/E/F/Q/Tab/Ctrl/Space) не доходят до KeyboardController —
 * глушились на оверлее и в window-capture, если фокус вне оверлея.
 *
 * Контракт для main.ts (architect, SUMWOLF-10/интеграция, SUMWOLF-8/12):
 *   const screens = mountScreens(document.querySelector('#game'), audio);
 *   // audio?: UiAudio — звук кнопок с первого клика (SUMWOLF-12); без аргумента
 *   // экраны молчат (no-op) и без кнопки «Звук: вкл/выкл» в меню и паузе.
 *   // Кнопка mute читает/переключает состояние движка (isMuted/toggleMuted);
 *   // громкость (слайдер) — отдельный шаг после среза.
 *   screens.onStartRaid((classId) => { ...поднять Рейд с классом classId... });
 *   screens.setRaidAvailable(true);   // после того как старт Рейда готов
 *   screens.show('menu');             // или сразу 'game', если Рейд идёт
 *   // Исход Рейда (по snap.outcome в кадре); players — строки по игрокам
 *   // (SUMWOLF-221, кооп: Отряд из двух и больше):
 *   screens.showOutcome({ outcome: snap.outcome, classId, elapsedMs, kills,
 *     secretsFound, secretsTotal, passTiers, players });
 *   screens.onOutcomeAction((action) => { ...'retry' — новый Рейд, 'menu' — в меню... });
 *   screens.setOutcomeActionsReady(true); // разблокировать кнопки исхода (обе)
 *   // Пауза (SUMWOLF-7/8, DESIGN §4.10): Esc в Рейде ведёт в паузу (уровень ui,
 *   // capture — контракт «Esc → меню» заменён). «Продолжить» ОБЯЗАТЕЛЬНО
 *   // переоткрывает вентиль, иначе ввод в Рейде мёртв:
 *   screens.onResume(() => { if (raid !== null) gate.open(new LoopbackSink(raid.sim)); });
 *   // Полноэкранный режим (SUMWOLF-120/101, ADR-0006 п. 2): кнопки меню и паузы
 *   // зовут слушателя синхронно в клике — запрос режима и Keyboard Lock требуют
 *   // жест игрока. Состояние обратно — по fullscreenchange (и сразу при маунте):
 *   screens.onFullscreenToggle(() => { void setFullscreen(document.fullscreenElement === null); });
 *   const syncFullscreen = () => screens.setFullscreen({
 *     supported: document.fullscreenEnabled, active: document.fullscreenElement !== null });
 *   document.addEventListener('fullscreenchange', syncFullscreen); syncFullscreen();
 *   // Сетевой Рейд (SUMWOLF-160, волна 5 — каркас; экран — SUMWOLF-246):
 *   screens.netLobby.setRelayUrl('ws://host:8099/relay');  // дефолт поля — точка сборки
 *   screens.showNetLobby();                                // из меню: «Сетевой Рейд»
 *   screens.onNetCreate((relayUrl, seats, classId) => { ...WsRoomHost... });
 *   screens.onNetJoin((relayUrl, code, classId) => { ...WsRoomGuest... });
 *   screens.onNetStart(() => { ...startRaid у хоста... });
 *   screens.onNetBack(() => { ...выйти из комнаты... });   // «Назад» и Esc
 *   screens.netLobby.setRoom({ code, seats }) / setStatus(text) / setBusy(b) / setStartEnabled(b);
 *   // Пауза гостя (ADR-0007 п. 8): «Продолжить» ждёт resume хоста.
 *   screens.setResumeEnabled(false); screens.setPauseNote('Хост поставил паузу');
 */
import { buildClassCards } from './class-cards';
import { el } from './dom';
import { buildFullscreenButton, type FullscreenButton } from './fullscreen-button';
import { buildMenuScreen, type MenuScreen } from './menu-screen';
import { buildLobbyScreen, type LobbyScreen } from './lobby-screen';
import { buildNetLobbyScreen, type NetLobbyScreen } from './net-lobby-screen';
import { buildBriefingScreen, type BriefingScreen } from './briefing-screen';
import { buildPauseScreen, type PauseScreen } from './pause-screen';
import {
  buildDeathScreen,
  buildFailScreen,
  buildSummaryScreen,
  type OutcomeScreen,
} from './outcome-screen';
import { buildMuteButton, type MuteButton } from './mute-button';
import { createUiSounds, type UiSounds } from './sounds';
import { mountStyles } from './styles';
import type {
  OutcomeAction,
  OutcomeData,
  FullscreenState,
  ScreenState,
  LobbyPadSource,
  SquadEntry,
} from './types';
import type { UiAudio } from '../audio/api';
import type { ClassId } from '../sim/data/stats';

/** Шаг кадра — 320 px (DESIGN §4.1); k = floor(ширина кадра / 320). */
const FRAME_UNIT = 320;

/**
 * Компакт-вёрстка — k ≤ 2 (640×400 и уже; DS-01, ревью SUMWOLF-111):
 * канонический макет 960×600 (k = 3) в кадр 640×400 не помещается, а
 * масштабировать DOM дробным transform нельзя — кегль 16 px превращается в
 * 10,67 px и ломает минимум §3.2 (13 px). Поэтому оверлей живёт в реальных
 * px кадра, а k ≤ 2 получает компактные размеры через .sumwolf-ui--compact
 * (styles.ts). Переключение — live, на каждом resize кадра.
 */
const COMPACT_MAX_K = 2;

/** Игровые клавиши (bindings KeyboardController), глушимые вне 'game'. */
const GAME_KEYS: ReadonlySet<string> = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyE', 'Space', 'KeyF', 'ControlLeft', 'ControlRight', 'KeyQ', 'Tab',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
  'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6',
]);

/** Экраны исхода Рейда: на них Esc — «назад» в меню (SUMWOLF-89). */
const OUTCOME_STATES: ReadonlySet<ScreenState> = new Set(['death', 'fail', 'summary']);

interface ScreenView {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface ScreensHandle {
  /** Текущее состояние ('game' — оверлей скрыт). */
  readonly state: ScreenState;
  /** Класс места 0 (хоста), подтверждённый в лобби. */
  readonly selectedClass: ClassId;
  /** Показать экран; 'game' прячет оверлей и возвращает ввод симуляции. */
  show(state: ScreenState): void;
  /** Разблокировать «Вход в пузырь» (интеграция готова стартовать Рейд). */
  setRaidAvailable(available: boolean): void;
  /** Подписка: игрок подтвердил вход в пузырь (SUMWOLF-10). */
  onStartRaid(listener: (classId: ClassId) => void): void;
  /**
   * Подписка: подтверждённый состав отряда (SUMWOLF-151) — места и классы,
   * место 0 первым. Зовётся перед onStartRaid на том же «Входе в пузырь»:
   * Sim строится по составу, classId — класс хоста (squad[0]).
   */
  onStartSquad(listener: (squad: readonly SquadEntry[]) => void): void;
  /**
   * Подать источник падов (GamepadController, input/gamepad.ts) лобби —
   * места 1–4 привязываются по A и выбирают класс D-крестом. null (пада нет
   * в среде) — места 1–4 «ждут»: экран остаётся рабочим на одной клавиатуре.
   */
  setLobbyPadSource(source: LobbyPadSource | null): void;
  /**
   * Показать экран исхода Рейда (SUMWOLF-8, DESIGN §4.10): 'death' | 'fail' |
   * 'evacuation' → «Смерть» / «Провал» / «Итоги». Данные — снапшот последнего
   * тика; вызывает точка сборки по snap.outcome, ui исход не выводит сам.
   */
  showOutcome(data: OutcomeData): void;
  /**
   * Подписка: нажата кнопка исхода или Esc на экране исхода («Повторить
   * Рейд»/«Новый Рейд» → 'retry', «В меню» и Esc → 'menu'). Обе кнопки
   * декоративны, пока слушателя нет: заблокированы («призрак», §4.7);
   * setOutcomeActionsReady(true) включает ОБЕ (SUMWOLF-89).
   */
  onOutcomeAction(listener: (action: OutcomeAction) => void): void;
  /**
   * Подписка: «Продолжить» из паузы (SUMWOLF-7/8, DESIGN §4.10). Обязательна
   * для точки сборки: вентиль ввода закрывается на каждом кадре вне 'game',
   * без переоткрытия ввод в Рейде мёртв (main.ts: gate.open на том же транспорте).
   */
  onResume(listener: () => void): void;
  /** Разблокировать кнопки исходов — обе (точка сборки готова их обрабатывать). */
  setOutcomeActionsReady(ready: boolean): void;
  /**
   * Подписка: нажата кнопка «Во весь экран»/«Свернуть» меню или паузы
   * (SUMWOLF-101, ADR-0006 п. 2). Слушателя зовут синхронно в клике: запрос
   * режима и Keyboard Lock требуют жест игрока (там же, «Keyboard Lock» п. 2).
   * Сам запрос режима — у точки сборки (тот же путь, что у клавиши V).
   */
  onFullscreenToggle(listener: () => void): void;
  /**
   * Состояние режима для подписи кнопок (SUMWOLF-120): supported =
   * document.fullscreenEnabled (false — пункты заблокированы, §4.7), active —
   * по fullscreenchange. Подаёт точка сборки сразу при маунте и на каждое
   * событие; ui состояние не выводит сам.
   */
  setFullscreen(state: FullscreenState): void;
  /**
   * Сетевое лобби (SUMWOLF-160; экран — каркас до SUMWOLF-246): поле «Адрес
   * релея», состав комнаты, состояние, готовность «Начать Рейд». Точка сборки
   * пишет сюда то, что узнала от комнаты; ui сети не знает.
   */
  readonly netLobby: NetLobbyScreen;
  /** Показать сетевое лобби (из меню — «Сетевой Рейд»). */
  showNetLobby(): void;
  /** Подписка: «Создать комнату» — хост (адрес релея, размер Отряда, класс места 0). */
  onNetCreate(listener: (relayUrl: string, seats: number, classId: string) => void): void;
  /** Подписка: «Войти по коду» — гость (адрес релея, код, класс своего места). */
  onNetJoin(listener: (relayUrl: string, code: string, classId: string) => void): void;
  /** Подписка: «Начать Рейд» хоста — все места заняты, состав подтверждён. */
  onNetStart(listener: () => void): void;
  /** Подписка: «Назад» из сетевого лобби или Esc — выйти из комнаты, в меню. */
  onNetBack(listener: () => void): void;
  /**
   * «Продолжить» из паузы доступна (пауза гостя в сети, ADR-0007 п. 8): пока
   * хост не снял паузу, пункт заблокирован и Esc не продолжает. По умолчанию и
   * в локальном Рейде — всегда доступна.
   */
  setResumeEnabled(enabled: boolean): void;
  /** Строка-пояснение на паузе (почему кадр стоит); null — убрать. */
  setPauseNote(text: string | null): void;
  /** Снять всё и вернуть DOM к исходному виду. */
  dispose(): void;
}

export function mountScreens(frame: HTMLElement, audio?: UiAudio): ScreensHandle {
  mountStyles();

  const parent = frame.parentElement;
  if (parent === null) throw new Error('Экранам нужен родительский узел кадра');

  // Обёртка поверх кадра: inset 0 совпадает с CSS-боксом canvas.
  const wrap = el('div', 'sumwolf-frame-wrap');
  parent.insertBefore(wrap, frame);
  wrap.appendChild(frame);

  const root = el('div', 'sumwolf-ui');
  const plane = el('div', 'sw-frame');
  root.appendChild(plane);
  wrap.appendChild(root);

  const cards = buildClassCards();
  let state: ScreenState = 'menu';
  let raidListener: ((classId: ClassId) => void) | null = null;
  /** Состав отряда к старту Рейда — от лобби через брифинг (SUMWOLF-151). */
  let squadListener: ((squad: readonly SquadEntry[]) => void) | null = null;
  let outcomeListener: ((action: OutcomeAction) => void) | null = null;
  /** «Продолжить» из паузы: точка сборки переоткрывает вентиль ввода. */
  let resumeListener: (() => void) | null = null;
  /** Сетевое лобби (SUMWOLF-160): комната — у точки сборки, экран только показывает. */
  let netCreateListener: ((relayUrl: string, seats: number, classId: string) => void) | null = null;
  let netJoinListener: ((relayUrl: string, code: string, classId: string) => void) | null = null;
  let netStartListener: (() => void) | null = null;
  let netBackListener: (() => void) | null = null;
  /** Кнопки полноэкранного режима: слушатель и состояние — от точки сборки. */
  let fullscreenListener: (() => void) | null = null;
  let fullscreenState: FullscreenState = { supported: false, active: false };

  const sounds: UiSounds = createUiSounds(audio);
  // Кнопка mute (SUMWOLF-12) — по экземпляру на меню и паузу: узел DOM не может
  // жить в двух корнях сразу (экраны стоят в plane одновременно, скрытые через
  // hidden). Состояние одно — в движке (UiAudio), подпись каждого экземпляра
  // синхронизируется на show() своего экрана.
  const mute = (): MuteButton | undefined =>
    audio === undefined ? undefined : buildMuteButton(audio, sounds);
  // Кнопки «Во весь экран» (SUMWOLF-120/101) — тоже по экземпляру на экран;
  // в отличие от mute, есть всегда: режим не зависит от аудио, а до первого
  // setFullscreen точка сборки показывается честное «не поддерживается»
  // (§4.7, «призрак»), которое сразу заменит её вызов при маунте.
  const fullscreen = (): FullscreenButton =>
    buildFullscreenButton(() => fullscreenListener?.(), sounds);
  const menuFullscreen = fullscreen();
  const pauseFullscreen = fullscreen();
  const syncFullscreenButtons = (): void => {
    menuFullscreen.sync(fullscreenState);
    pauseFullscreen.sync(fullscreenState);
  };
  const menu: MenuScreen = buildMenuScreen(go, sounds, mute(), menuFullscreen);
  /**
   * Лобби (SUMWOLF-151): места отряда и выбор класса каждым местом. Класс
   * места 0 и состав отряда живут в лобби; хост («Начать Рейд») уводит в
   * брифинг — состав фиксируется на момент подтверждения (ADR-0007 п. 3:
   * состав входит один раз, при создании Рейда).
   */
  let hostClass: ClassId = cards[0]!.id;
  let squad: readonly SquadEntry[] = [];
  const lobby: LobbyScreen = buildLobbyScreen({
    cards,
    sounds,
    start: () => {
      squad = lobby.squad();
      const host = squad.find((entry) => entry.seat === 0);
      if (host !== undefined) {
        const index = cards.findIndex((card) => card.id === host.classId);
        if (index >= 0) hostClass = cards[index]!.id;
      }
      go('briefing');
    },
    back: () => go('menu'),
  });
  const briefing: BriefingScreen = buildBriefingScreen({
    cards,
    selected: () => Math.max(cards.findIndex((card) => card.id === hostClass), 0),
    back: () => go('lobby'),
    raid: () => {
      // Состав отряда — раньше класса: точка сборки строит Sim по обоим.
      squadListener?.(squad);
      raidListener?.(hostClass);
    },
    sounds,
  });
  const pause: PauseScreen = buildPauseScreen({
    resume: () => resume(),
    menu: () => go('menu'),
    sounds,
    mute: mute(),
    fullscreen: pauseFullscreen,
  });
  /**
   * Сетевое лобби (SUMWOLF-160, каркас волны 5): тот же рейл классов, что у
   * лобби; кнопки — в слушатели точки сборки, комнату она же и ведёт.
   */
  const netLobby: NetLobbyScreen = buildNetLobbyScreen({
    cards,
    sounds,
    create: (relayUrl, seats, classId) => netCreateListener?.(relayUrl, seats, classId),
    join: (relayUrl, code, classId) => netJoinListener?.(relayUrl, code, classId),
    start: () => netStartListener?.(),
    back: () => netBack(),
  });

  // Экраны исхода (SUMWOLF-8): показывают showOutcome, кнопки — в слушатель.
  const outcomeHandlers = {
    onAction: (action: OutcomeAction): void => outcomeListener?.(action),
    sounds,
  };
  const death: OutcomeScreen = buildDeathScreen(cards, outcomeHandlers);
  const fail: OutcomeScreen = buildFailScreen(cards, outcomeHandlers);
  const summary: OutcomeScreen = buildSummaryScreen(cards, outcomeHandlers);

  const screens = new Map<ScreenState, ScreenView>([
    ['menu', menu],
    ['lobby', lobby],
    ['netlobby', netLobby],
    ['briefing', briefing],
    ['pause', pause],
    ['death', death],
    ['fail', fail],
    ['summary', summary],
  ]);

  // Корни экранов — в оверлей сразу при маунте (иначе plane пуст и игрок видит
  // чёрный кадр без меню): карта экранов сама DOM не наполняет. Все скрыты до
  // первого show().
  for (const view of screens.values()) {
    view.root.hidden = true;
    plane.appendChild(view.root);
  }

  // Оверлей глушит все клавиши, пока виден: до KeyboardController (window,
  // bubble) они не доходят — игровое движение не «течёт» под меню.
  root.addEventListener('keydown', (event) => {
    if (state !== 'game') event.stopPropagation();
  });

  // Фокус вне оверлея (клик мимо): гасим игровые клавиши на capture-фазе —
  // раньше bubble-слушателей KeyboardController.
  const guard = (event: KeyboardEvent): void => {
    if (state === 'game') return;
    // target бывает не Node: синтетический keydown с target = window —
    // EventTarget, и contains на нём бросает TypeError «parameter 1 is not of
    // type 'Node'» (SUMWOLF-92). Node узнаём по nodeType ДО contains (у window
    // его нет). Не `instanceof Node`: глобала Node в node-рантайме смоука
    // (мини-DOM) нет — ReferenceError, проверено на сетке tests/integration.
    const target = event.target;
    if (
      target !== null &&
      typeof (target as Partial<Node>).nodeType === 'number' &&
      root.contains(target as Node)
    ) {
      return;
    }
    if (!GAME_KEYS.has(event.code)) return;
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener('keydown', guard, true);

  // Esc — пауза/продолжение (§4.10) на capture-фазе: раньше слушателей окна
  // точки сборки (у которых Esc ведёт в меню — этот контракт заменён паузой).
  // На экранах исхода Esc — «назад», то есть в меню (§4.11, SUMWOLF-89): тот же
  // путь, что у кнопки «В меню». В сетевом лобби — «Назад» (выйти из комнаты,
  // SUMWOLF-160). Вне перечисленного Esc не трогается.
  const escapeGuard = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.repeat) return; // автоповтор — не toggle
    if (state === 'game') {
      event.preventDefault();
      event.stopPropagation();
      go('pause');
      return;
    }
    if (state === 'pause') {
      event.preventDefault();
      event.stopPropagation();
      if (!pause.escape()) resume();
      return;
    }
    if (state === 'netlobby') {
      event.preventDefault();
      event.stopPropagation();
      netBack();
      return;
    }
    if (OUTCOME_STATES.has(state)) {
      if ((screens.get(state) as OutcomeScreen).escape()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };
  window.addEventListener('keydown', escapeGuard, true);

  // План вёрстки оверлея — по k кадра (DS-01): canvas квантован до 320·k
  // (index.html), поэтому floor даёт целый k. Transform у плоскости больше
  // нет: CSS px = реальные px кадра, кегль DOM всегда канонический (§3.2).
  const fit = (): void => {
    const width = frame.clientWidth;
    if (width > 0) {
      const k = Math.floor(width / FRAME_UNIT);
      root.classList.toggle('sumwolf-ui--compact', k <= COMPACT_MAX_K);
    }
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

  /**
   * «Продолжить» из паузы: сначала слушатель точки сборки — он заново открывает
   * вентиль ввода (тот закрывается на каждом кадре вне 'game'), затем 'game'.
   * Пока «Продолжить» заблокирована (гость ждёт хоста) — ничего не происходит.
   */
  function resume(): void {
    if (!pause.resumeEnabled()) return; // гость: паузу снял не хост (SUMWOLF-160)
    resumeListener?.();
    go('game');
  }

  /** «Назад» из сетевого лобби: слушатель точки сборки выходит из комнаты, затем меню. */
  function netBack(): void {
    netBackListener?.();
    go('menu');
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
      return hostClass;
    },
    show,
    setRaidAvailable(available: boolean): void {
      briefing.setRaidAvailable(available);
    },
    onStartRaid(listener: (classId: ClassId) => void): void {
      raidListener = listener;
    },
    onStartSquad(listener: (squad: readonly SquadEntry[]) => void): void {
      squadListener = listener;
    },
    setLobbyPadSource(source: LobbyPadSource | null): void {
      lobby.setPadSource(source);
    },
    showOutcome(data: OutcomeData): void {
      const screen: OutcomeScreen =
        data.outcome === 'death' ? death : data.outcome === 'fail' ? fail : summary;
      screen.setData(data);
      show(data.outcome === 'evacuation' ? 'summary' : (data.outcome as ScreenState));
    },
    onOutcomeAction(listener: (action: OutcomeAction) => void): void {
      outcomeListener = listener;
    },
    /** Подписка: «Продолжить» из паузы — точка сборки заново открывает вентиль. */
    onResume(listener: () => void): void {
      resumeListener = listener;
    },
    setOutcomeActionsReady(ready: boolean): void {
      death.setActionsReady(ready);
      fail.setActionsReady(ready);
      summary.setActionsReady(ready);
    },
    /** Подписка: кнопки «Во весь экран» — тот же запрос режима, что у V, в main.ts. */
    onFullscreenToggle(listener: () => void): void {
      fullscreenListener = listener;
    },
    /** Состояние режима от точки сборки — обоим экземплярам кнопки. */
    setFullscreen(next: FullscreenState): void {
      fullscreenState = next;
      syncFullscreenButtons();
    },
    netLobby,
    showNetLobby(): void {
      show('netlobby');
    },
    onNetCreate(listener: (relayUrl: string, seats: number, classId: string) => void): void {
      netCreateListener = listener;
    },
    onNetJoin(listener: (relayUrl: string, code: string, classId: string) => void): void {
      netJoinListener = listener;
    },
    onNetStart(listener: () => void): void {
      netStartListener = listener;
    },
    onNetBack(listener: () => void): void {
      netBackListener = listener;
    },
    setResumeEnabled(enabled: boolean): void {
      pause.setResumeEnabled(enabled);
    },
    setPauseNote(text: string | null): void {
      pause.setNote(text);
    },
    dispose(): void {
      resizeObserver.disconnect();
      window.removeEventListener('keydown', guard, true);
      window.removeEventListener('keydown', escapeGuard, true);
      parent.insertBefore(frame, wrap);
      wrap.remove();
    },
  };
}
