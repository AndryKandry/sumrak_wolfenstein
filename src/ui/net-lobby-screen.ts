/**
 * Сетевое лобби (SUMWOLF-246, DESIGN §4.13): DOM-экран по каркасу §4.1 на
 * существующих панелях — рейл классов §4.5 (выбор класса своего места до
 * создания или входа, дубликаты разрешены) и панель «Комната» §4.3.
 *
 * КОМПОЗИЦИЯ (§4.13.1): слева рейл 304 px, справа панель. У панели — полоса
 * с H2 «Комната» и тегом режима «Создание»/«Вход», после комнаты — «Хост»/
 * «Гость». Режимы переключают средние вторичные кнопки «Создать»/«Войти»
 * (aria-pressed; активная — лицо g3 и планка 4 px amber, НЕ вторая основная
 * кнопка). Видимая форма одна, в подвале не больше одной основной кнопки:
 * «Создать комнату» / «Войти по коду» / «Начать Рейд» (хост по составу) /
 * тег «Ожидание хоста» (гость) и всегда доступный «Назад».
 *
 * ПОЛЯ (§4.13.1): «Адрес релея» — общий блок, вводится только в development
 * (import.meta.env.DEV); в production поле скрыто целиком, значение хранит
 * модель, а на его месте — справочная строка «Релей: задан сборкой» /
 * «Релей: по адресу игры». «Код комнаты» — «ABC-DEF»: верхний регистр, только
 * алфавит без 0/O/1/I, дефис после третьего знака восстанавливается сам.
 * В комнате код виден в углублении (mono 32/36, капс, разрядка) с малой
 * кнопкой «Копировать код»: Clipboard API — «Скопировано» на --t-msg; API
 * недоступен или отклонён — код выделяется и «Скопируйте код вручную»
 * (ложного успеха нет).
 *
 * РЕЙД (ADR-0009 п. Е.5, SUMWOLF-272): селектор — только у Хоста, рядом с
 * «Местами в Отряде» (компактный набор кнопок-строк по RAID_META, без фабрик
 * карт); умолчание RAID1_ID, выбор живёт до старта, после create/join
 * заблокирован, как класс. Гость видит справку «Рейд выбирает хост» —
 * неизвестное не выдаётся за известное (§4.13.2).
 *
 * СЛОЖНОСТЬ (SUMWOLF-300 Ф4, протокол v4 StartMsg.difficulty; дизайн 268 —
 * «выбор Хоста в лобби»): селектор — ТОЛЬКО У ХОСТА, сразу под селектором
 * Рейда, тот же сегментированный вид §4.13.1 (строки-кнопки с aria-pressed).
 * Данные — DIFFICULTY_ORDER (sim/types) и имена пресетов (ui/types.ts,
 * SUMWOLF-260: «в UI — только ими»), порядок — sync данных, экран порядок не
 * пересобирает; умолчание DIFFICULTY_DEFAULT («Глубина», инвариант 1:1).
 * localStorage НЕ читается: сетевую сложность хост решает явно, его выбор
 * «Одиночной игры» (screens.selectedDifficulty) — отдельная история и в лобби
 * не переносится (как Рейд, ADR-0009 п. Е.6). После create/join заблокирован
 * «как класс», у гостя селектора нет — справка «Сложность выбирает хост».
 * Выбор уходит точке сборки геттером difficultyId() в момент «Начать Рейд»
 * (StartMsg.difficulty v4) — гость собирает тот же пресет.
 *
 * СОСТОЯНИЯ (§4.13.2): idle — форма редактируется; connecting/reconnecting —
 * режим, класс, параметры и основное действие заблокированы, «Назад» доступен,
 * состав и код не очищаются; комната хоста — строки мест и «Начать Рейд»
 * по составу; гость — своя строка и «Ожидание хоста»; терминальный отказ —
 * причина в строке состояния (role="alert"), ввод снова редактируется.
 * Строка состояния — sans 13/18, максимум две строки, role="status" и
 * aria-live="polite"; текст важнее цвета: обычное g5, ожидание amber, отказ
 * pelena4. Многоточие статично: спиннеров и мигания нет.
 *
 * КОНТРАКТ (NetLobbyScreen) стабильный с волны 5 (SUMWOLF-160) — точка сборки
 * (main.ts) зовёт setRelayUrl/setRoom/setStatus/setBusy/setStartEnabled и
 * читает relayUrl/seats/classId/roomCode, старт Рейда — raidId (ADR-0009 п.
 * Е.5, SUMWOLF-272) и difficultyId (SUMWOLF-300 Ф4, v4 StartMsg.difficulty).
 * Добавлены ДОБАВИТЕЛЬНЫЕ сеттеры
 * канона: setRole (хост/гость), setOwnSeat (место гостя из welcome) и
 * setPhase (состояние §4.13.2). Без них экран работает: комната setRoom
 * показывается как комната хоста (роль по умолчанию), тон статуса — по busy.
 * Сеть здесь не упоминается: экран знает только данные, что ему подали.
 */
import type { ClassCard } from './class-cards';
import { bustCanvas, busts } from './busts';
import { el } from './dom';
import { attachHoverSounds, type UiSounds } from './sounds';
import { DIFFICULTY_NAMES } from './types';
import type { NetRoomView } from './types';
import { RAID1_ID, RAID_META, type RaidMeta } from '../sim/data/raids';
import { DIFFICULTY_DEFAULT, DIFFICULTY_ORDER, type DifficultyId, SQUAD_MAX } from '../sim/types';

/**
 * Рейды этой сборки по возрастанию order (ADR-0009 п. Е.5): только метаданные
 * — фабрики карт ui не импортирует (иначе код-сплит мёртв, п. А.4). Массив
 * реестра уже отсортирован, но экран держит порядок по полю сам (raids.ts).
 */
const RAIDS: readonly RaidMeta[] = [...RAID_META].sort((a, b) => a.order - b.order);

/** Роль места в комнате (§4.13.1): тег режима «Хост»/«Гость» и вёрстка. */
export type NetLobbyRole = 'host' | 'guest';

/**
 * Состояние лобби по таблице §4.13.2: idle — форма редактируется; connecting
 * и reconnecting — соединение в полёте (блокировки, состав не очищается);
 * room — комната создана или вход подтверждён; terminal — отказ (причина в
 * строке состояния, ввод снова редактируется). inRaid из таблицы — не фаза
 * лобби: экран скрыт точкой сборки (show('game')).
 */
export type NetLobbyPhase = 'idle' | 'connecting' | 'room' | 'reconnecting' | 'terminal';

/** Режим редактируемой формы (§4.13.1): создание комнаты или вход по коду. */
type NetLobbyMode = 'create' | 'join';

/** Тон строки состояния (§4.13.2): обычное g5, ожидание amber, отказ pelena4. */
type StatusTone = 'info' | 'wait' | 'error';

/** Алфавит кода комнаты — без 0/O/1/I (§4.13.1; сверка — net/token.ts). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** «Скопировано» на подписи кнопки копирования — --t-msg (§5.1, §4.13.1). */
const COPIED_MS = 1600;

/**
 * Переменные сборки (§4.13.1): поле «Адрес релея» видно только в development;
 * в production — справочная строка о том, чем задан релей. Читается через
 * суженный тип: у точки сборки свои поля env (vite-env.d.ts), экрану нужны
 * два флага, и читать чужой контракт шире он не должен.
 */
const ENV = import.meta.env as unknown as
  | { readonly DEV?: boolean; readonly VITE_RELAY_URL?: string }
  | undefined;
/** development-сборка (vite dev): поле релея редактируемое. */
const IS_DEV = ENV?.DEV === true;
/** Релей вшит в сборку (VITE_RELAY_URL): текст справочной строки production. */
const RELAY_BUNDLED = typeof ENV?.VITE_RELAY_URL === 'string' && ENV.VITE_RELAY_URL !== '';

/** Введённое приводится к коду: капс, только алфавит, дефис после третьего. */
function formatRoomCode(raw: string): string {
  const chars: string[] = [];
  for (const ch of raw.toUpperCase()) {
    if (CODE_ALPHABET.includes(ch)) chars.push(ch);
    if (chars.length === 6) break;
  }
  const head = chars.slice(0, 3).join('');
  const tail = chars.slice(3).join('');
  return tail === '' ? head : `${head}-${tail}`;
}

/** Код комнаты с экранной группировкой «ABC-DEF» (§4.13.1). */
function displayCode(code: string): string {
  return code.includes('-') ? code : `${code.slice(0, 3)}-${code.slice(3)}`;
}

export interface NetLobbyScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Адрес релея из поля (как ввёл игрок); в production — из модели. */
  relayUrl(): string;
  /** Поле «Адрес релея»: дефолт точки сборки (relay-url). */
  setRelayUrl(url: string): void;
  /** Размер Отряда комнаты, мест (хост): 2..SQUAD_MAX. */
  seats(): number;
  /** Класс своего места (id карточки рейла): место 0 у хоста, pick у гостя. */
  classId(): string;
  /**
   * Рейд, выбранный Хостом в лобби (ADR-0009 п. Е.5): тот же id уходит в
   * `start` (StartMsg.raidId) — гость собирает по нему. Умолчание RAID1_ID
   * (первый по order); выбор живёт до старта и не переносится из сингл-пути
   * (п. Е.6 — Рейд и состав подтверждает одно «Начать Рейд»).
   */
  raidId(): string;
  /**
   * Сложность Хоста (SUMWOLF-300 Ф4, v4 StartMsg.difficulty): id пресета
   * DIFFICULTY_ORDER — уходит точке сборки в момент «Начать Рейд» (пятое
   * поле `start`). Умолчание DIFFICULTY_DEFAULT («Глубина»); выбор живёт до
   * старта и не переносится из сингл-пути — localStorage сетевая сложность
   * не читает (шапка файла).
   */
  difficultyId(): DifficultyId;
  /** Код комнаты из поля (гость), как введено — нормализует точка сборки. */
  roomCode(): string;
  /** Комната: код и классы мест (null — место свободно); null — комнаты нет. */
  setRoom(room: NetRoomView | null): void;
  /** Строка состояния: подключение, отказы, ожидание (текст подаёт сборка). */
  setStatus(text: string): void;
  /** Соединение в полёте: основные действия заблокированы. */
  setBusy(busy: boolean): void;
  /** «Начать Рейд» хоста: все места заняты и Рейд ещё не начат. */
  setStartEnabled(enabled: boolean): void;
  /** Роль места (§4.13.1): тег «Хост»/«Гость», вёрстка комнаты; null — сброс. */
  setRole(role: NetLobbyRole | null): void;
  /** Место гостя из welcome (§4.13.2): своя строка и «Ожидание хоста». */
  setOwnSeat(seat: number | null): void;
  /** Состояние лобби по таблице §4.13.2 (тон статуса и блокировки). */
  setPhase(phase: NetLobbyPhase): void;
}

export interface NetLobbyDeps {
  readonly cards: readonly ClassCard[];
  readonly sounds: UiSounds;
  /** «Создать комнату» (хост): адрес релея, размер Отряда, класс места 0. */
  readonly create: (relayUrl: string, seats: number, classId: string) => void;
  /** «Войти по коду» (гость): адрес релея, код, класс своего места. */
  readonly join: (relayUrl: string, code: string, classId: string) => void;
  /** «Начать Рейд» (хост): состав подтверждён — Рейд начинается у всех. */
  readonly start: () => void;
  /** «Назад» — в главное меню (и Esc: экранная машина, screens.ts). */
  readonly back: () => void;
}

export function buildNetLobbyScreen(deps: NetLobbyDeps): NetLobbyScreen {
  // Root — не `.sw-screen` (ADR-0009 п. Е.7–Е.11): класс видимости несёт
  // sync-оболочка точек сборки (ленивый чанк), эта вёрстка встаёт в неё
  // через display: contents; aria-label и каркас §4.13 — на оболочке.
  const root = el('div', 'sw-netlobby-view');
  attachHoverSounds(root, deps.sounds);

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Сетевой Рейд'), el('div', 'sw-ribbon'));
  root.append(head);

  // ── Состояние экрана (§4.13.2); всё остальное — производное от него ──────
  let mode: NetLobbyMode = 'create';
  let seatCount = 2;
  /** Рейд Хоста (ADR-0009 п. Е.5): умолчание RAID1_ID, свой выбор — не из сингл-пути. */
  let raidIndex = Math.max(
    RAIDS.findIndex((meta) => meta.id === RAID1_ID),
    0,
  );
  /**
   * Сложность Хоста (SUMWOLF-300 Ф4): умолчание DIFFICULTY_DEFAULT («Глубина»)
   * — осознанный выбор хоста, localStorage сетевая сложность не читает
   * (шапка файла); порядок — DIFFICULTY_ORDER (sync данных sim/types).
   */
  let diffIndex = Math.max(DIFFICULTY_ORDER.indexOf(DIFFICULTY_DEFAULT), 0);
  let classIndex = 0;
  let room: NetRoomView | null = null;
  let role: NetLobbyRole | null = null;
  let ownSeat: number | null = null;
  let phase: NetLobbyPhase = 'idle';
  let busy = false;
  let startEnabled = false;
  let statusText = '';

  const card = (): ClassCard => deps.cards[classIndex] as ClassCard;
  /** Комната показана вместо формы: у хоста — по setRoom, у гостя — по welcome. */
  const inRoom = (): boolean => room !== null || (role === 'guest' && ownSeat !== null);
  /** Роль на экране: комната без setRole — комната хоста (волна 5, setRoom). */
  const roomRole = (): NetLobbyRole => (role === 'guest' ? 'guest' : 'host');
  /** Соединение в полёте: connecting/reconnecting (§4.13.2). */
  const inFlight = (): boolean => busy || phase === 'connecting' || phase === 'reconnecting';

  // ── Рейл классов (§4.5): список из семи карточек, roving tabindex ────────
  const rail = el('div', 'sw-rail');
  rail.setAttribute('role', 'listbox');
  rail.setAttribute('aria-label', 'Класс вашего места');
  deps.cards.forEach((entry, index) => {
    const cardButton = document.createElement('button');
    cardButton.type = 'button';
    cardButton.className = 'sw-card';
    cardButton.setAttribute('role', 'option');
    cardButton.setAttribute('aria-selected', 'false');
    cardButton.setAttribute('aria-label', `${entry.fullName}. ${entry.role}`);
    const face = el('span', 'sw-card-face');
    const railBust = bustCanvas(busts.rail(entry.id));
    if (railBust !== null) face.append(railBust); // среда без canvas — карточка без растра
    const text = el('span', 'sw-card-text');
    text.append(
      el('span', 'sw-card-name', entry.shortName),
      el('span', 'sw-card-role sw-card-role-full', entry.role),
      el('span', 'sw-card-role sw-card-role-short', entry.roleShort),
    );
    cardButton.append(face, text);
    cardButton.addEventListener('click', () => {
      if (inRoom() || inFlight()) return; // после create/join выбор заблокирован (§4.13.1)
      deps.sounds.click(); // выбор карточки — навигация, не подтверждение
      classIndex = index;
      sync();
    });
    rail.append(cardButton);
  });
  rail.addEventListener('keydown', (event) => {
    // ↑/↓ и W/S — выбор строки (SUMWOLF-134: одна форма списков §4.5.1).
    const down = event.key === 'ArrowDown' || event.code === 'KeyS';
    const up = event.key === 'ArrowUp' || event.code === 'KeyW';
    if (!down && !up) return;
    if (inRoom() || inFlight()) return; // заблокированный рейл не листается
    event.preventDefault();
    const delta = down ? 1 : -1;
    classIndex = Math.min(Math.max(classIndex + delta, 0), deps.cards.length - 1);
    deps.sounds.click();
    sync();
    cardAt(classIndex)?.focus({ preventScroll: true });
  });

  function cardAt(index: number): HTMLElement | null {
    return rail.children[index] as HTMLElement | null;
  }

  // ── Панель «Комната» (§4.3) ───────────────────────────────────────────────
  const panel = el('section', 'sw-squad sw-bevel-out');
  const panelHead = el('div', 'sw-detail-head');
  const roomTitle = el('h2', 'sw-h2', 'Комната');
  const modeTag = el('span', 'sw-chip sw-chip-on-head', 'Создание');
  panelHead.append(roomTitle, modeTag);
  const panelBody = el('div', 'sw-squad-body');

  // Переключатели режима (§4.13.1): средние вторичные, aria-pressed, активная
  // — лицо g3 и планка amber; НЕ вторая основная кнопка подвала.
  const modes = el('div', 'sw-net-modes');
  const createModeButton = el('button', 'sw-btn sw-btn-secondary sw-net-mode', 'Создать');
  const joinModeButton = el('button', 'sw-btn sw-btn-secondary sw-net-mode', 'Войти');
  for (const button of [createModeButton, joinModeButton]) button.type = 'button';
  createModeButton.setAttribute('aria-label', 'Режим: создание комнаты');
  joinModeButton.setAttribute('aria-label', 'Режим: вход по коду');
  const setMode = (next: NetLobbyMode): void => {
    if (mode === next || inRoom() || inFlight()) return;
    mode = next;
    deps.sounds.click();
    sync();
    // Смена режима переводит фокус на первое поле этого режима (§4.13.1):
    // создание — адрес релея (в development) или число мест, вход — код.
    if (next === 'create' && IS_DEV) relayInput.focus({ preventScroll: true });
    else if (next === 'create') seatButtons[0]?.focus({ preventScroll: true });
    else codeInput.focus({ preventScroll: true });
  };
  createModeButton.addEventListener('click', () => setMode('create'));
  joinModeButton.addEventListener('click', () => setMode('join'));
  modes.append(createModeButton, joinModeButton);
  panelBody.append(modes);

  // Адрес релея — общий блок обоих режимов (§4.13.1). В development это поле;
  // в production поле скрыто целиком (модель хранит значение), на его месте —
  // справочная строка: смена production-релея — настройка сборки.
  const formCreate = el('div', 'sw-net-form');
  const formJoin = el('div', 'sw-net-form');
  const relayField = el('div', 'sw-net-field');
  const relayLabel = el('label', 'sw-label', 'Адрес релея');
  relayLabel.setAttribute('for', 'sumwolf-net-relay');
  const relayInput = el('input', 'sw-input');
  relayInput.id = 'sumwolf-net-relay';
  relayInput.type = 'text';
  relayInput.value = ''; // в средах без формы (мини-DOM смоуков) value иначе undefined
  relayInput.setAttribute('autocomplete', 'off');
  relayInput.setAttribute('spellcheck', 'false');
  relayInput.setAttribute('aria-label', 'Адрес релея');
  relayField.append(relayLabel, relayInput);
  const relayNote = el('span', 'sw-help sw-net-relay-note', RELAY_BUNDLED ? 'Релей: задан сборкой' : 'Релей: по адресу игры');
  // Релей — ОБЩИЙ блок обоих режимов (§4.13.1, таблица блоков), поэтому стоит
  // над формами режимов, а не внутри «Создания».
  panelBody.append(relayField, relayNote);

  // Селектор Рейда (ADR-0009 п. Е.5) — только у Хоста, рядом с выбором числа
  // мест (§4.13.1): компактный набор кнопок-строк, как сегмент «Мест в Отряде».
  // Рейд подтверждается тем же «Начать Рейд», поэтому выбор живёт до старта и
  // в комнате остаётся виден (заблокирован после create, как класс — §4.13.2).
  const raidField = el('div', 'sw-net-field');
  const raidLabel = el('span', 'sw-label', 'Рейд');
  const raidGroup = el('div', 'sw-net-raids');
  raidGroup.setAttribute('role', 'group');
  raidGroup.setAttribute('aria-label', 'Рейд');
  const raidButtons: HTMLButtonElement[] = [];
  RAIDS.forEach((raid, index) => {
    const raidButton = el('button', 'sw-btn sw-btn-secondary sw-net-raid', raid.name);
    raidButton.type = 'button';
    raidButton.setAttribute('aria-label', `Рейд: ${raid.name}`);
    raidButton.addEventListener('click', () => {
      if (inRoom() || inFlight()) return; // как класс: после create/join выбор заблокирован
      raidIndex = index;
      deps.sounds.click();
      sync();
    });
    raidButtons.push(raidButton);
    raidGroup.append(raidButton);
  });
  raidField.append(raidLabel, raidGroup);
  panelBody.append(raidField);

  // Селектор Сложности (SUMWOLF-300 Ф4, v4 StartMsg.difficulty) — только у
  // Хоста, под Рейдом, тот же сегментированный вид §4.13.1. Данные —
  // DIFFICULTY_ORDER (sim/types) и DIFFICULTY_NAMES (ui/types.ts): экран
  // порядок и имена не пересобирает. Подтверждается тем же «Начать Рейд»,
  // поэтому выбор живёт до старта; после create/join заблокирован, как класс
  // и Рейд; гость видит справку «Сложность выбирает хост» (§4.13.2).
  const diffField = el('div', 'sw-net-field');
  const diffLabel = el('span', 'sw-label', 'Сложность');
  const diffGroup = el('div', 'sw-net-diffs');
  diffGroup.setAttribute('role', 'group');
  diffGroup.setAttribute('aria-label', 'Сложность Рейда');
  const diffButtons: HTMLButtonElement[] = [];
  DIFFICULTY_ORDER.forEach((id, index) => {
    const diffButton = el('button', 'sw-btn sw-btn-secondary sw-net-diff', DIFFICULTY_NAMES[id]);
    diffButton.type = 'button';
    diffButton.setAttribute('aria-label', `Сложность: ${DIFFICULTY_NAMES[id]}`);
    diffButton.addEventListener('click', () => {
      if (inRoom() || inFlight()) return; // как класс и Рейд: после create/join выбор заблокирован
      diffIndex = index;
      deps.sounds.click();
      sync();
    });
    diffButtons.push(diffButton);
    diffGroup.append(diffButton);
  });
  diffField.append(diffLabel, diffGroup);
  panelBody.append(diffField);

  const seatsField = el('div', 'sw-net-field');
  const seatsLabel = el('span', 'sw-label', 'Мест в Отряде');
  const seatsGroup = el('div', 'sw-net-segs');
  seatsGroup.setAttribute('role', 'group');
  seatsGroup.setAttribute('aria-label', 'Мест в Отряде');
  const seatButtons: HTMLButtonElement[] = [];
  for (let seats = 2; seats <= SQUAD_MAX; seats += 1) {
    const seatButton = el('button', 'sw-btn sw-btn-secondary sw-net-num', String(seats));
    seatButton.type = 'button';
    seatButton.setAttribute('aria-label', `${seats} мест в Отряде`);
    seatButton.addEventListener('click', () => {
      if (inRoom() || inFlight()) return; // размер комнаты нельзя менять после create
      seatCount = seats;
      deps.sounds.click();
      sync();
    });
    seatButtons.push(seatButton);
    seatsGroup.append(seatButton);
  }
  seatsField.append(seatsLabel, seatsGroup);
  formCreate.append(seatsField);

  const codeField = el('div', 'sw-net-field');
  const codeLabel = el('label', 'sw-label', 'Код комнаты');
  codeLabel.setAttribute('for', 'sumwolf-net-code');
  const codeInput = el('input', 'sw-input sw-input--code');
  codeInput.id = 'sumwolf-net-code';
  codeInput.type = 'text';
  codeInput.value = '';
  codeInput.setAttribute('maxlength', '7'); // «ABC-DEF» — 6 знаков и дефис
  codeInput.setAttribute('autocomplete', 'off');
  codeInput.setAttribute('spellcheck', 'false');
  codeInput.setAttribute('aria-label', 'Код комнаты');
  // Группировка «ABC-DEF» — только экранная: капс, алфавит без 0/O/1/I,
  // дефис после третьего знака восстанавливается на вводе (§4.13.1).
  codeInput.addEventListener('input', () => {
    const next = formatRoomCode(codeInput.value);
    if (codeInput.value !== next) codeInput.value = next;
  });
  codeField.append(codeLabel, codeInput);
  formJoin.append(codeField);

  // ── Блок комнаты (§4.13.1–4.13.2): код, строки мест, справка гостя ───────
  const roomBlock = el('div', 'sw-net-room');
  const codeRow = el('div', 'sw-net-code-row');
  const codeWell = el('div', 'sw-net-code-well sw-bevel-in');
  const codeValue = el('span', 'sw-net-code');
  codeValue.setAttribute('aria-label', 'Код комнаты');
  codeWell.append(codeValue);
  const copyButton = el('button', 'sw-btn sw-btn-secondary sw-net-copy', 'Копировать код');
  copyButton.type = 'button';
  copyButton.setAttribute('aria-label', 'Копировать код комнаты');
  codeRow.append(codeWell, copyButton);
  roomBlock.append(codeRow);
  const seatList = el('div', 'sw-net-seats');
  roomBlock.append(seatList);
  const guestNote = el('span', 'sw-help sw-net-guest-note', 'Состав подтверждает хост');
  roomBlock.append(guestNote);
  // Гостю Рейд не показывается: список — привилегия Хоста (ADR-0009 п. Д.3,
  // прецедент §4.13.2 «Состав подтверждает хост» — неизвестное не выдаётся за
  // известное). Свой выбор гость видит по факту start — кадром Рейда.
  const raidGuestNote = el('span', 'sw-help sw-net-raid-note', 'Рейд выбирает хост');
  roomBlock.append(raidGuestNote);
  // Справка гостя о Сложности (SUMWOLF-300 Ф4): тот же нейтральный тон, что у
  // «Рейд выбирает хост» — неизвестное не выдаётся за известное (§4.13.2).
  const diffGuestNote = el('span', 'sw-help sw-net-diff-note', 'Сложность выбирает хост');
  roomBlock.append(diffGuestNote);
  panelBody.append(formCreate, formJoin, roomBlock);

  /** Строка копирования: «Скопировано» на --t-msg, затем подпись возвращается. */
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  copyButton.addEventListener('click', () => {
    const code = displayCode(currentCode());
    if (code.length < 7) return;
    deps.sounds.click();
    const done = (copied: boolean): void => {
      copyButton.textContent = copied ? 'Скопировано' : 'Скопируйте код вручную';
      setStatusNote(
        copied ? 'Код скопирован' : 'Скопируйте код вручную — выделите и скопируйте',
        'info',
      );
      if (copiedTimer !== null) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedTimer = null;
        copyButton.textContent = 'Копировать код';
      }, COPIED_MS);
    };
    const clipboard: { writeText(text: string): Promise<void> } | undefined =
      typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clipboard === undefined) {
      selectCode(code);
      done(false);
      return;
    }
    clipboard.writeText(code).then(
      () => done(true),
      () => {
        selectCode(code); // отклонено: код выделяется, ложного успеха нет (§4.13.1)
        done(false);
      },
    );
  });

  /**
   * Выделить код для ручного копирования (§4.13.1): Clipboard API недоступен
   * или отклонён. Среды без Selection (мини-DOM смоуков) — только подсказка
   * в строке состояния; текст кода и так user-select: text.
   */
  function selectCode(code: string): void {
    if (typeof document.createRange !== 'function') return;
    if (codeValue.textContent !== code) return; // выделяем только показанный код
    const range = document.createRange();
    const selection: { removeAllRanges(): void; addRange(range: Range): void } | null =
      typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (selection === null) return;
    range.selectNodeContents(codeValue);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  panel.append(panelHead, panelBody, el('div', 'sw-sep'));

  // ── Подвал (§4.3): строка состояния слева, действия справа ────────────────
  const foot = el('div', 'sw-detail-foot');
  const statusNode = el('span', 'sw-help sw-squad-hint sw-net-status');
  statusNode.setAttribute('role', 'status');
  statusNode.setAttribute('aria-live', 'polite');
  const waitingTag = el('span', 'sw-chip sw-net-waiting', 'Ожидание хоста');
  const createButton = el('button', 'sw-btn sw-btn-primary', 'Создать комнату');
  createButton.type = 'button';
  const joinButton = el('button', 'sw-btn sw-btn-primary', 'Войти по коду');
  joinButton.type = 'button';
  const startButton = el('button', 'sw-btn sw-btn-primary', 'Начать Рейд');
  startButton.type = 'button';
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  createButton.addEventListener('click', () => {
    if (inFlight()) return;
    deps.sounds.confirm();
    deps.create(relayInput.value.trim(), seatCount, card().id);
  });
  joinButton.addEventListener('click', () => {
    if (inFlight()) return;
    deps.sounds.confirm();
    deps.join(relayInput.value.trim(), codeInput.value.trim(), card().id);
  });
  startButton.addEventListener('click', () => {
    if (!startEnabled) return;
    deps.sounds.confirm();
    deps.start();
  });
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  foot.append(statusNode, waitingTag, createButton, joinButton, startButton, backButton);
  panel.append(foot);

  // Раскладка §4.5: слева рейл 304 px, справа панель «Комната» (§4.13.1).
  const body = el('div', 'sw-class-body');
  body.append(rail, panel);
  root.append(body);

  const cardName = (id: string): string => deps.cards.find((entry) => entry.id === id)?.shortName ?? id;

  /** Текущий код комнаты на экране: из комнаты или введённый (с дефисом). */
  function currentCode(): string {
    if (room !== null) return room.code;
    if (role === 'guest' && ownSeat !== null) return codeInput.value.trim().toUpperCase();
    return '';
  }

  /**
   * Строка состояния (§4.13.2): текст важнее цвета. В комнате хоста экран
   * сам называет причину («Ожидание игроков: занято X из N» — «Отряд собран —
   * можно начинать»); соединение в полёте и отказ — текст точки сборки.
   */
  function setStatusNote(text: string, tone: StatusTone): void {
    statusNode.textContent = text;
    statusNode.classList.toggle('sw-net-status--wait', tone === 'wait');
    statusNode.classList.toggle('sw-net-status--error', tone === 'error');
    statusNode.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  }

  /**
   * Строки мест (§4.13.2): хосту — ровно по размеру комнаты, гостю — своя
   * строка и нейтральная справка. Занятое место — класс и «Готов»; свободное —
   * «Пусто»/«Ждёт» и знак «—» (пустое лицо g1). Бюст — общий растр rail(classId)
   * 24×24 в масштабе 1×, image-rendering: pixelated (§4.13.2).
   */
  interface SeatRow {
    readonly root: HTMLElement;
    set(kind: 'occupied' | 'free', classId: string | null, own: boolean): void;
  }

  const rows: SeatRow[] = [];
  const seatRow = (seat: number): SeatRow => {
    const row = el('div', 'sw-seat sw-net-seat sw-bevel-in');
    row.setAttribute('role', 'listitem');
    const face = el('span', 'sw-net-face');
    const id = el('span', 'sw-seat-id sw-label', `Место ${seat}`);
    // «Игрок N+1» — номер места в UI с единицы (GLOSSARY «Игрок N», §4.13.2);
    // у собственного места рядом тег «Вы».
    const player = el('span', 'sw-seat-player sw-tag', `Игрок ${seat + 1}`);
    const you = el('span', 'sw-chip sw-net-you', 'Вы');
    const main = el('span', 'sw-seat-main');
    const klass = el('span', 'sw-seat-class sw-label');
    const hint = el('span', 'sw-seat-hint sw-help');
    main.append(klass, hint);
    const playerBox = el('span', 'sw-net-player');
    playerBox.append(player, you);
    row.append(face, id, playerBox, main);
    seatList.append(row);
    /** Класс, чей бюст сейчас в лице строки: canvas пересобирается по смене.
     *  undefined — лицо ещё не собрано (первый set собирает всегда). */
    let shownClass: string | null | undefined;
    return {
      root: row,
      set(kind, classId, own): void {
        row.classList.toggle('sw-seat--free', kind === 'free');
        row.classList.toggle('sw-seat--ready', kind === 'occupied');
        you.hidden = !own;
        // Бюст пересобирается только при смене класса: canvas — дорогой узел.
        const want = kind === 'occupied' ? classId : null;
        if (shownClass !== want) {
          shownClass = want;
          if (want !== null) {
            const bust = bustCanvas(busts.rail(want));
            face.replaceChildren(...(bust !== null ? [bust] : []));
          } else face.replaceChildren(el('span', 'sw-net-face-empty', '—'));
        }
        if (kind === 'occupied') {
          klass.textContent = classId === null ? '—' : cardName(classId);
          hint.textContent = 'Готов';
        } else {
          klass.textContent = 'Пусто';
          hint.textContent = 'Ждёт';
        }
      },
    };
  };

  /** Перерисовать всё производное: канон §4.13.1–4.13.2 одним проходом. */
  function sync(): void {
    const flight = inFlight();
    const shownRoom = inRoom();
    const asGuest = shownRoom && roomRole() === 'guest';

    // Рейл: выбранная карточка сохраняет обычный вид, остальные — «призрак»;
    // у рейла aria-disabled (§4.13.1). Фокус не двигается — сеть не перехватывает.
    rail.setAttribute('aria-disabled', shownRoom || flight ? 'true' : 'false');
    for (let index = 0; index < rail.children.length; index += 1) {
      const button = cardAt(index);
      if (button === null) continue;
      button.tabIndex = index === classIndex ? 0 : -1;
      button.setAttribute('aria-selected', index === classIndex ? 'true' : 'false');
      button.classList.toggle('sw-card--ghost', (shownRoom || flight) && index !== classIndex);
    }

    // Форма или блок комнаты (§4.13.1: после create/welcome форма заменяется
    // целиком — вместе с общим блоком релея, адрес уже в модели).
    modes.hidden = shownRoom;
    formCreate.hidden = shownRoom || mode !== 'create';
    formJoin.hidden = shownRoom || mode !== 'join';
    roomBlock.hidden = !shownRoom;
    guestNote.hidden = !asGuest;
    relayField.hidden = shownRoom || !IS_DEV; // production: поле скрыто, модель хранит значение
    relayNote.hidden = shownRoom || IS_DEV;
    relayInput.disabled = flight;
    codeInput.disabled = flight;
    // Селектор Рейда — только у Хоста (ADR-0009 п. Е.5): создание (режим
    // «Создать») и комната хоста; в режиме «Войти» и у гостя его нет —
    // справка «Рейд выбирает хост» (§4.13.2). Блокировки — как у числа мест:
    // соединение в полёте и комната после create/join.
    raidField.hidden = asGuest || (!shownRoom && mode === 'join');
    for (let index = 0; index < raidButtons.length; index += 1) {
      const raidButton = raidButtons[index]!;
      raidButton.disabled = flight || (room !== null && roomRole() === 'host');
      raidButton.setAttribute('aria-pressed', index === raidIndex ? 'true' : 'false');
    }
    raidGuestNote.hidden = !asGuest;
    // Селектор Сложности — только у Хоста (SUMWOLF-300 Ф4): блокировки — как у
    // Рейда и числа мест (соединение в полёте, комната после create/join).
    diffField.hidden = asGuest || (!shownRoom && mode === 'join');
    for (let index = 0; index < diffButtons.length; index += 1) {
      const diffButton = diffButtons[index]!;
      diffButton.disabled = flight || (room !== null && roomRole() === 'host');
      diffButton.setAttribute('aria-pressed', index === diffIndex ? 'true' : 'false');
    }
    diffGuestNote.hidden = !asGuest;
    for (const button of seatButtons) {
      const seats = Number(button.textContent);
      button.disabled = flight || (room !== null && roomRole() === 'host');
      button.setAttribute('aria-pressed', seats === seatCount ? 'true' : 'false');
    }
    createModeButton.disabled = flight;
    joinModeButton.disabled = flight;
    createModeButton.setAttribute('aria-pressed', mode === 'create' ? 'true' : 'false');
    joinModeButton.setAttribute('aria-pressed', mode === 'join' ? 'true' : 'false');

    // Полоса-заголовок: H2 «Комната», тег режима «Создание»/«Вход», после
    // назначения комнаты — «Хост»/«Гость» (§4.13.1).
    modeTag.textContent = shownRoom ? (asGuest ? 'Гость' : 'Хост') : mode === 'create' ? 'Создание' : 'Вход';
    const code = displayCode(currentCode());
    codeValue.textContent = code;
    copyButton.disabled = code.length < 7 || flight;

    // Строки мест (§4.13.2): хосту — ровно по размеру комнаты; гость из welcome
    // получает только номер и размер своего Отряда — классы и занятость
    // остальных мест ему не приходят, и «Пусто» за неизвестное не выдаётся:
    // своя строка и нейтральная справка «Состав подтверждает хост».
    const wanted: { seat: number; kind: 'occupied' | 'free'; classId: string | null; own: boolean }[] = [];
    if (!asGuest && room !== null) {
      room.seats.forEach((classId, seat) => {
        wanted.push({
          seat,
          kind: classId === null ? 'free' : 'occupied',
          classId,
          own: seat === ownSeat,
        });
      });
    } else if (asGuest && ownSeat !== null) {
      wanted.push({ seat: ownSeat, kind: 'occupied', classId: card().id, own: true });
    }
    while (rows.length < wanted.length) rows.push(seatRow(wanted[rows.length]!.seat));
    while (rows.length > wanted.length) rows.pop()?.root.remove();
    wanted.forEach((want, index) => rows[index]!.set(want.kind, want.classId, want.own));

    // Подвал: не больше одной основной кнопки (§4.7); у гостя тег ожидания.
    createButton.hidden = shownRoom || mode !== 'create';
    joinButton.hidden = shownRoom || mode !== 'join';
    startButton.hidden = !shownRoom || asGuest;
    waitingTag.hidden = !asGuest;
    createButton.disabled = flight;
    joinButton.disabled = flight;
    startButton.disabled = !startEnabled || flight; // reconnecting: действия заблокированы
    startButton.setAttribute('aria-disabled', startEnabled && !flight ? 'false' : 'true');
    copyButton.classList.toggle('sw-net-copy--done', copyButton.textContent === 'Скопировано');

    // Строка состояния: текст подаёт точка сборки, кроме причин, которые
    // экран знает сам (состав комнаты, ожидание хоста).
    if (phase === 'terminal') {
      setStatusNote(statusText, 'error');
    } else if (flight) {
      setStatusNote(statusText === '' ? 'Подключение к релею…' : statusText, 'wait');
    } else if (shownRoom && !asGuest) {
      const occupied = room?.seats.filter((seat) => seat !== null).length ?? 1;
      const total = room?.seats.length ?? seatCount;
      setStatusNote(
        startEnabled ? 'Отряд собран — можно начинать' : `Ожидание игроков: занято ${occupied} из ${total}`,
        startEnabled ? 'info' : 'wait',
      );
    } else if (asGuest) {
      setStatusNote(
        ownSeat !== null ? `Вы в комнате — Игрок ${ownSeat + 1}. Ожидание хоста` : 'Ожидание хоста',
        'wait',
      );
    } else {
      setStatusNote(statusText === '' ? 'Создайте комнату или войдите по коду' : statusText, 'info');
    }
  }

  sync(); // стартовое состояние: режим «Создание», 2 места, строки мест не нарисованы

  return {
    root,
    onShow(): void {
      // При входе фокус на выбранной карточке класса (§4.13.2).
      cardAt(classIndex)?.focus({ preventScroll: true });
    },
    relayUrl(): string {
      return relayInput.value;
    },
    setRelayUrl(url: string): void {
      relayInput.value = url;
    },
    seats(): number {
      return seatCount;
    },
    classId(): string {
      return card().id;
    },
    raidId(): string {
      return RAIDS[raidIndex]!.id;
    },
    difficultyId(): DifficultyId {
      return DIFFICULTY_ORDER[diffIndex]!;
    },
    roomCode(): string {
      return codeInput.value;
    },
    setRoom(next: NetRoomView | null): void {
      room = next;
      if (next !== null) phase = 'room';
      else if (phase === 'room') phase = 'idle';
      if (next === null && role === 'host') role = null;
      sync();
    },
    setStatus(text: string): void {
      statusText = text;
      sync();
    },
    setBusy(next: boolean): void {
      busy = next;
      sync();
    },
    setStartEnabled(next: boolean): void {
      startEnabled = next;
      sync();
    },
    setRole(next: NetLobbyRole | null): void {
      role = next;
      if (next === null) ownSeat = null;
      sync();
    },
    setOwnSeat(seat: number | null): void {
      ownSeat = seat;
      sync();
    },
    setPhase(next: NetLobbyPhase): void {
      phase = next;
      if (next === 'room') return; // комната ведёт setRoom — не чистить её здесь
      if (next === 'terminal') {
        // Терминальный отказ: ввод снова редактируется, состав не хранится
        // (§4.13.2 — можно исправить и повторить или выйти).
        room = null;
        role = null;
        ownSeat = null;
        busy = false;
        startEnabled = false;
      }
      if (next === 'idle') busy = false;
      sync();
    },
  };
}
