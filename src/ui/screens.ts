/**
 * Экранная машина UI (SUMWOLF-7): главное меню → выбор Рейда (ADR-0009 п. Е,
 * SUMWOLF-272) → выбор класса (§4.5) → «Сложность» (SUMWOLF-301, РВ-3) →
 * брифинг → Рейд с Отрядом из одного («Одиночная игра», SUMWOLF-257 — канон
 * §4.4; лобби Отряда общего экрана выведено из UI, кооп — только Сетевой
 * Рейд), 'game' — оверлей скрыт. Экраны — DOM-оверлеи точно поверх кадра
 * (DESIGN §4.1): доступны клавиатуре, скринридеру и playwright.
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
 *   screens.selectedRaidId();         // Рейд, выбранный на raidSelect (ADR-0009 Е)
 *   screens.selectedDifficulty();     // Сложность «Одиночной игры» (301) — пятый
 *                                     // аргумент new Sim; сеть читает свой выбор —
 *                                     // screens.netLobby.difficultyId() (v4, 300)
 *   screens.setBriefingBusy(true);    // сборка карты в полёте: «Сборка Рейда…»
 *   screens.setBriefingError('...');  // ошибка сборки — строка брифинга (pelena4)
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
 *   // Экран лобби — ленивый чанк по входу (SUMWOLF-331): первый показ грузит
 *   // модуль, до сборки видна оболочка со строкой ожидания; сеттеры (включая
 *   // setRelayUrl) встают в очередь и применяются после. Промисов у вызова нет
 *   // — точка сборки ничего не ждёт.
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
import { noteDeathAge } from './hud/death-age';
import { buildFullscreenButton, type FullscreenButton } from './fullscreen-button';
import { buildMenuScreen, type MenuScreen } from './menu-screen';
import { buildRaidSelectScreen, type RaidSelectScreen } from './raid-select-screen';
import { buildClassSelectScreen, type ClassSelectScreen } from './class-select-screen';
import type { DifficultySelectScreen } from './difficulty-screen';
import type { NetLobbyPhase, NetLobbyRole, NetLobbyScreen } from './net-lobby-screen';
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
  NetRoomView,
  OutcomeAction,
  OutcomeData,
  FullscreenState,
  ScreenState,
  SquadEntry,
} from './types';
import type { UiAudio } from '../audio/api';
import { RAID1_ID, RAID_META } from '../sim/data/raids';
import type { ClassId } from '../sim/data/stats';
import { DIFFICULTY } from '../sim/data/stats';
import {
  DIFFICULTY_DEFAULT,
  DIFFICULTY_ORDER,
  isDifficultyId,
  type DifficultyId,
} from '../sim/types';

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

/**
 * Ключ сохранения выбора Сложности Рейда (SUMWOLF-301, дизайн 260 §3.6):
 * переживает страницу, как mute и громкость у аудио. Значение — ключ пресета
 * (DifficultyId); нет значения или мусор → DIFFICULTY_DEFAULT («мусор → depth»
 * — правило сохранения; sim на границе данных свой ключ проверяет сам).
 */
const STORAGE_DIFFICULTY = 'sumwolf:raid:difficulty';

/** Прочитать сохранённый выбор без исключений (приватный режим — как аудио). */
function readStoredDifficulty(): DifficultyId {
  try {
    if (typeof localStorage === 'undefined') return DIFFICULTY_DEFAULT;
    const raw = localStorage.getItem(STORAGE_DIFFICULTY);
    return isDifficultyId(raw) ? raw : DIFFICULTY_DEFAULT;
  } catch {
    return DIFFICULTY_DEFAULT;
  }
}

/** Записать выбор (null — среда без хранилища: выбор живёт до перезагрузки). */
function writeStoredDifficulty(id: DifficultyId): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_DIFFICULTY, id);
  } catch {
    // хранилище недоступно — сохранение не условие игры, не ошибка
  }
}

/** Игровые клавиши (bindings KeyboardController), глушимые вне 'game'. */
const GAME_KEYS: ReadonlySet<string> = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyE', 'Space', 'KeyF', 'ControlLeft', 'ControlRight', 'KeyQ', 'Tab',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
  'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6',
  // Шаги Наклона взгляда (SUMWOLF-300, ADR-0010 §Ж.2): PageUp/PageDown скроллят
  // страницу, Home уводит в начало — за экраном глушатся, как прочие игровые.
  'PageUp', 'PageDown', 'Home',
]);

/** Экраны исхода Рейда: на них Esc — «назад» в меню (SUMWOLF-89). */
const OUTCOME_STATES: ReadonlySet<ScreenState> = new Set(['death', 'fail', 'summary']);

/**
 * Переход смерти (SUMWOLF-105, DESIGN §4.10/§5.4): экран исхода НЕ закрывает
 * кадр сразу — сначала кайма смертельного удара, затем падение камеры, затем
 * гашение, и только потом экран. ХРОНОЛОГИЯ ОДНА — в точке сборки
 * (deathStartedAt, DEATH_TICK_MS, main.ts): sim на исходе заморожен
 * (ADR-0006 п. 6), возраст приходит в OutcomeData.deathAgeTicks с каждым
 * showOutcome, тем же питается рендер (renderer.setDeathAge) — своих часов и
 * rAF-отсчёта у ui нет.
 *
 * ОКНО КАЙМЫ И ПАДЕНИЯ держит state 'game': цикл точки сборки продолжает
 * рисовать кадр, движок ведёт свою часть перехода в draw() — кайма «Урона»
 * §2.8 по событию playerHit (9 тиков, гаснет ступенями) и горизонт +24 px за
 * --t-drop. Стадии идут подряд по §5.4; длительность гашения канон не задаёт
 * — тот же токен --t-drop (36 тиков).
 */
const DEATH_RIM_TICKS = 9; // кайма смертельного удара — 9 тиков (§2.8)
const DEATH_DROP_TICKS = 36; // --t-drop 600 мс: падение камеры (§5.1 — 60 тик/с)
const DEATH_HOLD_TICKS = DEATH_RIM_TICKS + DEATH_DROP_TICKS; // 45 — гашение с 45
/** Гашение кадра к g0 — три ступени за --t-drop (§5.4 «тремя ступенями»). */
const DEATH_FADE_TICKS = 36; // --t-drop 600 мс (§5.1)
const DEATH_FADE_STEPS = 3;
const DEATH_STEP_TICKS = DEATH_FADE_TICKS / DEATH_FADE_STEPS; // 12 тиков ступень
const DEATH_TOTAL_TICKS = DEATH_HOLD_TICKS + DEATH_FADE_TICKS; // 81 — экран смерти

interface ScreenView {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface ScreensHandle {
  /** Текущее состояние ('game' — оверлей скрыт). */
  readonly state: ScreenState;
  /** Класс места 0 (хоста), выбранный на экране выбора класса. */
  readonly selectedClass: ClassId;
  /**
   * Экран выбора Рейда (ADR-0009 п. Е.4): список RAID_META, выбор хранит
   * экранная машина — main.ts читает его selectedRaidId() в момент старта.
   */
  readonly raidSelect: RaidSelectScreen;
  /**
   * id Рейда, выбранного на raidSelect (ADR-0009 п. Е.4): умолчание RAID1_ID
   * до первого выбора (первый по order реестра); точка сборки собирает карту
   * по нему. Выбор живёт в screens до выхода в меню — локальный «Повторить
   * Рейд» ведёт тот же Рейд (ADR-0009 п. Д.6).
   */
  selectedRaidId(): string;
  /**
   * Сложность Рейда, выбранная на экране «Сложность» (SUMWOLF-301): читается
   * точкой сборки в момент локального старта — пятый аргумент new Sim. Дефолт
   * DIFFICULTY_DEFAULT; сохранённый в localStorage выбор переживает страницу
   * («мусор → дефолт» — readStoredDifficulty). СЕТЕВОЙ ПУТЬ ЗНАЧЕНИЕ НЕ ЧИТАЕТ:
   * сетевая сложность — выбор Хоста в лобби (netLobby.difficultyId, SUMWOLF-300
   * Ф4, протокол v4 StartMsg.difficulty), свой localStorage у неё другой.
   */
  selectedDifficulty(): DifficultyId;
  /**
   * Сборка Рейда в полёте (ADR-0009 п. Е.3): «Вход в пузырь» на брифинге
   * блокируется, строка состояния — «Сборка Рейда…» (текст, без спиннера —
   * DESIGN §5). Прецедент — setBusy сетевого лобби.
   */
  setBriefingBusy(busy: boolean): void;
  /**
   * Ошибка сборки Рейда — строка состояния брифинга текстом точки сборки
   * (ADR-0009 п. Е.3, тон pelena4, role="alert"); null — убрать. Молчаливого
   * проглатывания нет: show('game') при ошибке не происходит.
   */
  setBriefingError(text: string | null): void;
  /** Показать экран; 'game' прячет оверлей и возвращает ввод симуляции. */
  show(state: ScreenState): void;
  /** Разблокировать «Вход в пузырь» (интеграция готова стартовать Рейд). */
  setRaidAvailable(available: boolean): void;
  /** Подписка: игрок подтвердил вход в пузырь (SUMWOLF-10). */
  onStartRaid(listener: (classId: ClassId) => void): void;
  /**
   * Подписка: состав отряда к старту Рейда (SUMWOLF-151) — места и классы,
   * место 0 первым. Зовётся перед onStartRaid на том же «Входе в пузырь»:
   * Sim строится по составу, classId — класс хоста (squad[0]). Сингл-путь
   * (SUMWOLF-257) всегда даёт один элемент — место 0; места 1–4 даёт только
   * Сетевой Рейд, у точки сборки через комнату, не через этот колбэк.
   */
  onStartSquad(listener: (squad: readonly SquadEntry[]) => void): void;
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
  /**
   * Метаданные Рейдов — до меню (цели «Об игре», SUMWOLF-302/306) и raidSelect
   * (ADR-0009 п. Е): порядок по order держит экран (raids.ts).
   */
  const raids = [...RAID_META].sort((a, b) => a.order - b.order);
  const menu: MenuScreen = buildMenuScreen(go, sounds, mute(), menuFullscreen, raids.map((meta) => meta.goal));
  /**
   * Выбор Рейда (ADR-0009 п. Е, SUMWOLF-272): список — метаданные RAID_META
   * по возрастанию order (фабрик карт ui не импортирует — иначе код-сплит
   * мёртв). Массив реестра уже отсортирован, но экран держит порядок по полю
   * сам (raids.ts). Выбор — до первого подтверждения RAID1_ID (умолчание
   * ADR-0009 п. Е.4; он же первый по order).
   */
  let selectedRaid = RAID1_ID;
  const raidSelect: RaidSelectScreen = buildRaidSelectScreen({
    raids,
    selected: () => Math.max(raids.findIndex((meta) => meta.id === selectedRaid), 0),
    select: (index) => {
      selectedRaid = raids[index]!.id;
    },
    confirm: () => go('classSelect'),
    back: () => go('menu'),
    sounds,
  });
  /**
   * Выбор класса (§4.5) — сингл-путь «Одиночная игра» (SUMWOLF-257): состав
   * Отряда всегда одно место 0 (клавиатура и мышь), строк мест нет. Класс
   * фиксируется «Подтвердить»-ом и уводит на экран «Сложность» (SUMWOLF-301,
   * РВ-3) — состав входит в Рейд один раз, при создании (ADR-0007 п. 3).
   */
  let hostClass: ClassId = cards[0]!.id;
  const classSelect: ClassSelectScreen = buildClassSelectScreen({
    cards,
    sounds,
    selected: () => Math.max(cards.findIndex((card) => card.id === hostClass), 0),
    select: (index) => {
      hostClass = cards[index]!.id;
    },
    confirm: () => go('difficulty'),
    // Назад — по сингл-маршруту к выбору Рейда (ADR-0009 п. Е.1): выбор класса
    // открывается только из raidSelect, шаг назад у него один.
    back: () => go('raidSelect'),
  });
  /**
   * Экран «Сложность» (SUMWOLF-301, дизайн 260 §3.6 РВ-3): четыре пресета
   * DIFFICULTY, превью-лицо — бюст выбранного класса со ступенью морока.
   * Выбор живёт здесь и переживает страницу (localStorage, «мусор → depth»);
   * пишется на каждом выборе, читается точкой сборки в момент старта.
   * Индекс — по sync DIFFICULTY_ORDER (sim/types); строки пресетов — данные
   * модуля экрана (чанк, ADR-0009 п. Е.7–Е.11).
   */
  let selectedDifficulty = readStoredDifficulty();
  const briefing: BriefingScreen = buildBriefingScreen({
    cards,
    selected: () => Math.max(cards.findIndex((card) => card.id === hostClass), 0),
    // Дискриминатор старта (SUMWOLF-272): имя Рейда, выбранного на raidSelect.
    raidName: () => raids.find((meta) => meta.id === selectedRaid)?.name ?? selectedRaid,
    // Цель Рейда (SUMWOLF-302/306, RAID_META.goal) — геттер, как raidName.
    goal: () => raids.find((meta) => meta.id === selectedRaid)?.goal ?? '',
    // Таймер пресета (SUMWOLF-301, СЛ-3): DIFFICULTY[d].raidSeconds выбранной
    // Сложности, формат М:СС ячейки «Таймер» HUD; «Глубина» (дефолт) — 12:00.
    // DIFFICULTY — data/stats, он и так в boot-наборе (карточки классов):
    // ленивый чанк difficulty-screen трогать не нужно (ADR-0009 п. Е.7).
    timerText: () => {
      const totalSec = DIFFICULTY[selectedDifficulty]!.raidSeconds;
      const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const ss = String(totalSec % 60).padStart(2, '0');
      return `${mm}:${ss}`;
    },
    back: () => go('difficulty'),
    raid: () => {
      // Состав отряда — раньше класса: точка сборки строит Sim по обоим.
      // Сингл (SUMWOLF-257): Отряд из одного — место 0, класс рейла.
      squadListener?.([{ seat: 0, classId: hostClass }]);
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
  // ── Ленивые экраны (ADR-0009 п. Е.7–Е.11) ────────────────────────────────
  /**
   * Экраны вне boot-набора (difficulty, netlobby) — динамические чанки: до
   * сборки экраны видит sync-оболочка. Момент загрузки у них разный
   * (SUMWOLF-331, ADR-0009 п. Е.14): difficulty прогревается idle-колбэком
   * после меню (warmLazyScreens ниже) — шаг сингл-маршрута, его видит каждый;
   * netlobby НЕ прогревается — грузится первым показом (netLobbyView.onShow),
   * стартовое окно (boot до меню) чанка не запрашивает. Машина состояний и
   * Esc-гвард промисов не ждут:
   * оболочка — полноценный ScreenView, класс видимости и каркас §4.13 на ней
   * (root экрана — не `.sw-screen`, иначе state показывал класс дважды), при
   * показе до сборки — статичная строка ожидания (§5, без спиннеров), после —
   * replaceChildren корнем экрана (view — display: contents, каркас один).
   *
   * ОТКАЗ ЗАГРУЗКИ ЧАНКА (SUMWOLF-334): без сообщения оболочка висела бы на
   * «Сборка…» до ухода/возврата — игрок не знал бы, что показ не соберётся.
   * fail() сменяет ожидание строкой отказа (тон строки состояния §4.13.2:
   * danger/pelena4, role="alert") и подсказкой выхода; повтор остаётся
   * механикой промиса (catch сбрасывает его) — следующий показ сначала
   * reset() (снова строка ожидания, §5), затем новая загрузка.
   */
  const lazyShell = (
    stateClass: string,
    label: string,
    wait: string,
  ): {
    root: HTMLElement;
    mount(viewRoot: HTMLElement): void;
    /** Вернуть строку ожидания: новый показ повторяет загрузку (SUMWOLF-334). */
    reset(): void;
    /** Отказ загрузки: строка отказа с подсказкой выхода вместо ожидания. */
    fail(text: string): void;
  } => {
    const root = el('section', stateClass);
    root.setAttribute('aria-label', label);
    const waitNode = el('p', 'sw-notice', wait);
    root.append(waitNode);
    return {
      root,
      mount(viewRoot: HTMLElement): void {
        root.replaceChildren(viewRoot);
      },
      reset(): void {
        root.replaceChildren(waitNode);
      },
      fail(text: string): void {
        const notice = el('p', 'sw-notice sw-notice--error', text);
        notice.setAttribute('role', 'alert');
        root.replaceChildren(notice, el('p', 'sw-help sw-shell-hint', 'Esc — назад; повтор — при новом входе'));
      },
    };
  };

  /** Строка отказа оболочки; {what} — что не собралось, вин. падеж («лобби», «экран «Сложность»» — канон-имя шага §4.5.1). */
  const CHUNK_FAIL_TEXT = (what: string): string =>
    `Не удалось собрать ${what}. Проверь соединение и попробуй снова`;

  /**
   * once-промис сборки чанка «Сложности»: deps — sync-состояние экранной
   * машины (выбор и localStorage выше), данные пресетов — с модулем экрана.
   * Отказ (сеть офлайн) сбрасывает промис — следующий перевод повторит
   * загрузку; оболочка сообщает об отказе (SUMWOLF-334, та же ленивая
   * механика, что у лобби), warn в консоль — не молча (прецедент preloadRaids).
   */
  let difficultyScreen: DifficultySelectScreen | null = null;
  let difficultyChunk: Promise<void> | null = null;
  const difficultyShell = lazyShell('sw-screen sw-difficulty', 'Сложность', 'Сборка экрана…');
  const ensureDifficultyScreen = (): Promise<void> => {
    if (difficultyScreen !== null) return Promise.resolve();
    difficultyChunk ??= import('./difficulty-screen')
      .then(({ buildDifficultyScreen }) => {
        difficultyScreen = buildDifficultyScreen({
          classId: () => hostClass,
          selected: () => Math.max(DIFFICULTY_ORDER.indexOf(selectedDifficulty), 0),
          select: (index) => {
            selectedDifficulty = DIFFICULTY_ORDER[index]!;
            writeStoredDifficulty(selectedDifficulty);
          },
          confirm: () => go('briefing'),
          // Назад — шаг сингл-маршрута к выбору класса (РВ-3: экран между
          // классом и брифингом; маршрут classSelect → difficulty → briefing).
          back: () => go('classSelect'),
          sounds,
        });
        difficultyShell.mount(difficultyScreen.root);
        if (state === 'difficulty') {
          // Изоляция от общего .catch (SUMWOLF-334/303): бросок onShow УЖЕ
          // собранного экрана — не отказ чанка. Без него catch показал бы
          // отказ поверх смонтированного экрана, а screen остался бы non-null
          // — повтор сборки невозможен, onShow ходил бы в откреплённый корень.
          try {
            difficultyScreen.onShow(); // открыт до сборки — фокус строке
          } catch (error) {
            console.warn('Экран «Сложность» не открылся после сборки', error);
          }
        }
      })
      .catch((error: unknown) => {
        difficultyChunk = null;
        // Канон-имя шага §4.5.1 в строке отказа (арт-находка): «Сложность» —
        // именем собственным, как экран лобби называет себя в заголовке.
        difficultyShell.fail(CHUNK_FAIL_TEXT('экран «Сложность»'));
        console.warn('Экран «Сложность» не собран', error);
        throw error;
      });
    return difficultyChunk;
  };
  const difficultyView: ScreenView = {
    root: difficultyShell.root,
    onShow(): void {
      if (difficultyScreen !== null) difficultyScreen.onShow();
      else {
        difficultyShell.reset(); // отказ прошлого показа не переживает новый (повтор идёт)
        void ensureDifficultyScreen().catch(() => {}); // warn и сообщение — внутри ensure
      }
    },
  };

  /**
   * Сетевое лобби (SUMWOLF-160, каркас волны 5): sync-обёртка ленивого чанка
   * с тем же NetLobbyScreen-контрактом — точка сборки зовёт сеттеры и читает
   * геттеры без промисов. Пришедшие до сборки сеттеры (setRelayUrl при маунте,
   * статусы) стоят в очереди и применяются один раз после сборки; геттеры до
   * сборки отвечают дефолтами экрана (по путям main.ts до сборки не читаются:
   * геттеры живут на кнопках собранного экрана). Единственный вход в кооп
   * (SUMWOLF-257, §4.4).
   *
   * Момент загрузки (SUMWOLF-331, ADR-0009 п. Е.14): чанк грузит первый
   * показ экрана — «Сетевой Рейд» в меню (go('netlobby')) или showNetLobby()
   * точки сборки; пока идёт загрузка, игрок видит строку ожидания оболочки.
   * Once-гвардия одна на страницу (netLobbyChunk): повторные показы, в том
   * числе двойной клик по пункту меню, ждут тот же промис — второй загрузки
   * нет; отказ сбрасывает промис — следующий показ повторяет, и оболочка
   * сообщает об отказе строкой (SUMWOLF-334: без неё показ висел бы на
   * «Сборка лобби…» до ухода/возврата).
   *
   * ОЧЕРЕДЬ СТАТУСОВ (SUMWOLF-303): до сборки чанка сеттеры стоят в
   * pendingNetLobby. Отказ чанка её чистит — статусы прошлого показа
   * (комната, «Начать Рейд», строка состояния) устарели и на повторной
   * сборке не всплывут. Конфигурация релея в очереди не теряется: она живёт
   * в модели обёртки (storedRelayUrl) и применяется при каждой сборке
   * следом (drainNetLobbyQueue). Каждый apply изолирован try/catch: бросающий
   * сеттер не обрывает очередь и не выдаёт себя за отказ чанка — иначе catch
   * показал бы ошибку оболочки на УЖЕ собранном экране (SUMWOLF-303).
   */
  let netLobbyScreen: NetLobbyScreen | null = null;
  let netLobbyChunk: Promise<void> | null = null;
  let storedRelayUrl = '';
  const netLobbyShell = lazyShell('sw-screen sw-netlobby', 'Сетевой Рейд', 'Сборка лобби…');
  const pendingNetLobby: Array<() => void> = [];
  const applyOrQueue = (apply: () => void): void => {
    if (netLobbyScreen === null) pendingNetLobby.push(apply);
    else apply();
  };
  const ensureNetLobbyScreen = (): Promise<void> => {
    if (netLobbyScreen !== null) return Promise.resolve();
    netLobbyChunk ??= import('./net-lobby-screen')
      .then(({ buildNetLobbyScreen }) => {
        netLobbyScreen = buildNetLobbyScreen({
          cards,
          sounds,
          create: (relayUrl, seats, classId) => netCreateListener?.(relayUrl, seats, classId),
          join: (relayUrl, code, classId) => netJoinListener?.(relayUrl, code, classId),
          start: () => netStartListener?.(),
          back: () => netBack(),
        });
        netLobbyShell.mount(netLobbyScreen.root);
        drainNetLobbyQueue();
        if (state === 'netlobby') {
          // Изоляция от общего .catch — как у «Сложности» выше: бросок onShow
          // собранного экрана не есть отказ чанка (иначе shell.fail подменил
          // бы смонтированный экран, а повтор стал бы невозможен).
          try {
            netLobbyScreen.onShow(); // открыт до сборки — фокус рейлу
          } catch (error) {
            console.warn('Сетевое лобби не открылось после сборки', error);
          }
        }
      })
      .catch((error: unknown) => {
        netLobbyChunk = null;
        pendingNetLobby.length = 0; // статусы прошлого показа устарели (SUMWOLF-303)
        netLobbyShell.fail(CHUNK_FAIL_TEXT('лобби'));
        console.warn('Сетевое лобби не собрано', error);
        throw error;
      });
    return netLobbyChunk;
  };
  /**
   * Применить очередь статусов собранному экрану (SUMWOLF-303): каждый
   * стоящий сеттер — своим try/catch, чтобы один бросок не обрывал остальные;
   * конфигурация релея — СЛЕДОМ из модели обёртки (последнее значение точки
   * сборки, она же источник до сборки): она не статус, чистка очереди в
   * .catch её не теряет, а бросок стоящего в очереди setRelayUrl — не срывает.
   */
  const drainNetLobbyQueue = (): void => {
    const screen = netLobbyScreen;
    if (screen === null) return;
    for (const apply of pendingNetLobby.splice(0)) {
      try {
        apply();
      } catch (error) {
        console.warn('Статус лобби не применён', error);
      }
    }
    try {
      screen.setRelayUrl(storedRelayUrl);
    } catch (error) {
      console.warn('Адрес релея лобби не применён', error);
    }
  };
  const netLobbyView: ScreenView = {
    root: netLobbyShell.root,
    onShow(): void {
      if (netLobbyScreen !== null) netLobbyScreen.onShow();
      else {
        netLobbyShell.reset(); // отказ прошлого показа не переживает новый: снова «Сборка лобби…»
        void ensureNetLobbyScreen().catch(() => {}); // warn и сообщение — внутри ensure
      }
    },
  };
  const netLobby: NetLobbyScreen = {
    get root(): HTMLElement {
      return netLobbyScreen === null ? netLobbyShell.root : netLobbyScreen.root;
    },
    onShow(): void {
      netLobbyView.onShow();
    },
    relayUrl(): string {
      return netLobbyScreen === null ? storedRelayUrl : netLobbyScreen.relayUrl();
    },
    setRelayUrl(url: string): void {
      storedRelayUrl = url;
      // Модель — всегда (она же источник при сборке, SUMWOLF-303); применение
      // собранному экрану — сразу, не собранному — в drainNetLobbyQueue
      // следом за очередью статусов: обёртка в очереди давала ВТОРОЕ
      // применение тем же значением при сборке (пин NL8).
      if (netLobbyScreen === null) return;
      try {
        netLobbyScreen.setRelayUrl(url);
      } catch (error) {
        console.warn('Адрес релея лобби не применён', error);
      }
    },
    seats(): number {
      return netLobbyScreen === null ? 2 : netLobbyScreen.seats();
    },
    classId(): string {
      return netLobbyScreen === null ? cards[0]!.id : netLobbyScreen.classId();
    },
    raidId(): string {
      return netLobbyScreen === null ? RAID1_ID : netLobbyScreen.raidId();
    },
    /**
     * Сложность Хоста (SUMWOLF-300, протокол v4 StartMsg.difficulty): геттер
     * экрана до сборки чанка отвечает дефолтом DIFFICULTY_DEFAULT («Глубина»)
     * — по путям main.ts геттер читается на кнопке собранного экрана, дефолт
     * нужен как ответ sync-обёртки. localStorage сетевая сложность НЕ читает:
     * хост решает явно, его локальный выбор «Одиночной игры» — отдельная
     * история (экран difficulty, STORAGE_DIFFICULTY).
     */
    difficultyId(): DifficultyId {
      return netLobbyScreen === null ? DIFFICULTY_DEFAULT : netLobbyScreen.difficultyId();
    },
    roomCode(): string {
      return netLobbyScreen === null ? '' : netLobbyScreen.roomCode();
    },
    setRoom(room: NetRoomView | null): void {
      applyOrQueue(() => netLobbyScreen!.setRoom(room));
    },
    setStatus(text: string): void {
      applyOrQueue(() => netLobbyScreen!.setStatus(text));
    },
    setBusy(busy: boolean): void {
      applyOrQueue(() => netLobbyScreen!.setBusy(busy));
    },
    setStartEnabled(enabled: boolean): void {
      applyOrQueue(() => netLobbyScreen!.setStartEnabled(enabled));
    },
    setRole(role: NetLobbyRole | null): void {
      applyOrQueue(() => netLobbyScreen!.setRole(role));
    },
    setOwnSeat(seat: number | null): void {
      applyOrQueue(() => netLobbyScreen!.setOwnSeat(seat));
    },
    setPhase(phase: NetLobbyPhase): void {
      applyOrQueue(() => netLobbyScreen!.setPhase(phase));
    },
  };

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
    ['raidSelect', raidSelect],
    ['classSelect', classSelect],
    ['difficulty', difficultyView],
    ['netlobby', netLobbyView],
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

  // ── Переход смерти (SUMWOLF-105, §4.10/§5.4) ──────────────────────────────
  // Кайма и падение камеры — движок (draw() по возрасту из часов точки сборки,
  // окно держит state 'game'); гашение — вуаль ui над кадром под экранами,
  // лицо — то же затемнение, что у экрана смерти (§2.4 п. 4: --bg 70 %):
  // ступени поднимают её opacity, в конце вуаль сменяется экраном без скачка
  // цвета. Вуаль существует ⇔ переход идёт: ступени и показ экрана — функции
  // OutcomeData.deathAgeTicks (липкие вызовы showOutcome каждый кадр), своих
  // часов у ui нет.
  let deathVeil: HTMLElement | null = null;

  /**
   * Ступень гашения и показ экрана по возрасту перехода. Возраст >= 81 (или
   * не пришёл) — вуаль снята, экран смерти: его затемнение даёт тот же цвет,
   * что вуаль в последней ступени, — скачка нет.
   */
  const stepDeathVeil = (age: number | undefined): void => {
    if (deathVeil === null) return;
    if (age === undefined || age >= DEATH_TOTAL_TICKS) {
      deathVeil.remove();
      deathVeil = null;
      show('death');
      return;
    }
    // Ступени гашения: значение i/3 держится целый свой отрезок (steps(3, end))
    // — пороги 57 и 69 тиков, полная ступень на 81.
    const step =
      age < DEATH_HOLD_TICKS
        ? 0
        : Math.min(DEATH_FADE_STEPS, Math.floor((age - DEATH_HOLD_TICKS) / DEATH_STEP_TICKS));
    deathVeil.style.opacity = String(step / DEATH_FADE_STEPS);
  };

  /** reduced-motion (§5.5): переход смерти без анимации — экран появляется сразу. */
  const reducedMotion = (): boolean =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Esc — пауза/продолжение (§4.10) на capture-фазе: раньше слушателей окна
  // точки сборки (у которых Esc ведёт в меню — этот контракт заменён паузой).
  // На экранах исхода Esc — «назад», то есть в меню (§4.11, SUMWOLF-89): тот же
  // путь, что у кнопки «В меню». В сетевом лобби — «Назад» (выйти из комнаты,
  // SUMWOLF-160). На выборе класса и брифинге — назад по сингл-маршруту
  // (SUMWOLF-257: §4.4 «Esc — назад», §4.6 «Esc — то же» для «К выбору»).
  // Вне перечисленного Esc не трогается.
  const escapeGuard = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.repeat) return; // автоповтор — не toggle
    if (state === 'game') {
      event.preventDefault();
      event.stopPropagation();
      // Переход смерти (SUMWOLF-105): Рейд уже проигран — пауза не открывается.
      // Инвариант трёх сторон: ui глотает Esc здесь, точка сборки держит
      // pauseAllowed (потеря захвата, Start пада), сеть не ставит паузу на
      // исходе; часам стопориться на паузе не нужно — состояния нет.
      if (deathVeil === null) go('pause');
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
    // Сингл-путь (SUMWOLF-257, §4.4/§4.6; маршрут ADR-0009 п. Е.1, SUMWOLF-301):
    // Esc — назад. На выборе Рейда — в меню, на выборе класса — к выбору Рейда
    // (он единственный вход), на «Сложности» — к выбору класса (шаг РВ-3),
    // на брифинге — «К выбору» (та же кнопка → «Сложность»).
    if (state === 'raidSelect') {
      event.preventDefault();
      event.stopPropagation();
      go('menu');
      return;
    }
    if (state === 'classSelect') {
      event.preventDefault();
      event.stopPropagation();
      go('raidSelect');
      return;
    }
    if (state === 'difficulty') {
      event.preventDefault();
      event.stopPropagation();
      go('classSelect');
      return;
    }
    if (state === 'briefing') {
      event.preventDefault();
      event.stopPropagation();
      go('difficulty');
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

  /**
   * Прогрев ленивых чанков (ADR-0009 п. Е.9): idle-колбэк после меню; среда
   * без idle (мини-DOM смоуков) — таймер простоя, как у preloadRaids
   * (main.ts scheduleRaidWarmup). Отказ прогрева — не ошибка страницы:
   * перевод экрана повторит загрузку (warn — внутри ensure).
   *
   * Прогревается только «Сложность»: экран «Сложности» — шаг сингл-маршрута,
   * его открывает каждый игрок. Сетевое лобби из прогрева выведено
   * (SUMWOLF-331, ADR-0009 п. Е.14): в кооп идёт не каждый, а чанк грузит
   * первый показ экрана — стартовое окно его не запрашивает.
   */
  const warmLazyScreens = (): void => {
    const warm = (): void => {
      void ensureDifficultyScreen().catch(() => {});
    };
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback;
    if (typeof idle === 'function') {
      idle(warm);
      return;
    }
    setTimeout(warm, 0);
  };
  warmLazyScreens();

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
    // Возраст перехода — с нового Рейда (SUMWOLF-375): 'game' — новый Рейд или
    // продолжение из паузы, возраст не течёт из прошлого Рейда (тот же сброс,
    // что deathStartedAt = -1 у точки сборки). Переход смерти паузу не
    // открывает (escapeGuard), прервать его show('game') не может.
    if (next === 'game') noteDeathAge(undefined);
    // Вуаль перехода смерти живёт только в 'game' (и паузе поверх неё, если
    // гвард обошли): любой другой экран — вуаль снять, переход не переживает
    // уход из Рейда. show('death') вуаль снимает сам (stepDeathVeil).
    if (deathVeil !== null && next !== 'game' && next !== 'pause') {
      deathVeil.remove();
      deathVeil = null;
    }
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
    raidSelect,
    selectedRaidId(): string {
      return selectedRaid;
    },
    selectedDifficulty(): DifficultyId {
      return selectedDifficulty;
    },
    setBriefingBusy(busy: boolean): void {
      briefing.setBusy(busy);
    },
    setBriefingError(text: string | null): void {
      briefing.setError(text);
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
    showOutcome(data: OutcomeData): void {
      // Возраст перехода — HUD-откликам (SUMWOLF-375): липкие вызовы showOutcome
      // несут deathAgeTicks из часов точки сборки; хранитель — hud/death-age,
      // оверлей HUD старит по нему индикатор направления урона, мигания и
      // плашки. У 'fail'/'evacuation' поля нет — публикация undefined снимает
      // возраст прошлого Рейда.
      noteDeathAge(data.deathAgeTicks);
      const screen: OutcomeScreen =
        data.outcome === 'death' ? death : data.outcome === 'fail' ? fail : summary;
      // Смерть (SUMWOLF-105, §5.4): сначала переход кайма → падение → гашение,
      // экран — последним; ступени и показ — функции OutcomeData.deathAgeTicks
      // из часов точки сборки. Исход липкий: showOutcome приходит каждый кадр,
      // пока машина в 'game', — каждый вызов ведёт возраст перехода.
      if (data.outcome === 'death' && deathVeil !== null) {
        stepDeathVeil(data.deathAgeTicks);
        return;
      }
      screen.setData(data);
      if (data.outcome === 'death' && !reducedMotion() && data.deathAgeTicks !== undefined) {
        deathVeil = el('div', 'sw-death-veil');
        wrap.insertBefore(deathVeil, root);
        stepDeathVeil(data.deathAgeTicks);
        return;
      }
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
      // Вуаль перехода смерти переживать dispose не должна.
      if (deathVeil !== null) {
        deathVeil.remove();
        deathVeil = null;
      }
      resizeObserver.disconnect();
      window.removeEventListener('keydown', guard, true);
      window.removeEventListener('keydown', escapeGuard, true);
      parent.insertBefore(frame, wrap);
      wrap.remove();
    },
  };
}
