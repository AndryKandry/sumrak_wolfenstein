/**
 * Сетевое лобби — КАРКАС волны 5 (SUMWOLF-160): ровно столько, чтобы точка
 * сборки (main.ts) жила и владелец мог прогнать сетевой Рейд по ЛВС. Полноценный
 * экран — SUMWOLF-246 (гейт art-director): «Создать комнату» / код «ABC-DEF» /
 * состав удалённых мест / «Войти по коду» + класс / «Ожидание хоста», плашки
 * сети, пауза гостя. Контракт (NetLobbyScreen, ScreensHandle.onNet*) — стабилен
 * и для 246: меняется вёрстка, не сигналы.
 *
 * Что здесь есть (и чем 246 заменит каркас): поле «Адрес релея» (дефолт —
 * relay-url точки сборки), класс своего места и размер комнаты (хост) —
 * кнопками-переключателями по рейлу классов, код комнаты для гостя, строки мест
 * («Игрок N» — по GLOSSARY, номер с единицы), строка состояния, «Создать
 * комнату» / «Войти по коду» / «Начать Рейд» (хост, когда все места заняты) /
 * «Назад». Стили — только существующие классы (лобби, панели, кнопки); новые
 * токены и вёрстка полей ввода — за 246, поэтому поля без оформления.
 *
 * Гостю класс выбирается ДО «Войти по коду» и уходит хосту с welcome (pick);
 * смена класса после входа каркасом не поддерживается — 246.
 */
import type { ClassCard } from './class-cards';
import { el } from './dom';
import { attachHoverSounds, type UiSounds } from './sounds';
import type { NetRoomView } from './types';
import { SQUAD_MAX } from '../sim/types';

export interface NetLobbyScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Адрес релея из поля (как ввёл игрок). */
  relayUrl(): string;
  /** Поле «Адрес релея»: дефолт точки сборки (relay-url). */
  setRelayUrl(url: string): void;
  /** Размер Отряда комнаты, мест (хост): 2..SQUAD_MAX. */
  seats(): number;
  /** Класс своего места (id карточки рейла): место 0 у хоста, pick у гостя. */
  classId(): string;
  /** Код комнаты из поля (гость). */
  roomCode(): string;
  /** Комната хоста: код и классы мест (null — место свободно); null — комната не создана. */
  setRoom(room: NetRoomView | null): void;
  /** Строка состояния: подключение, отказы, ожидание. */
  setStatus(text: string): void;
  /** Соединение в полёте: «Создать»/«Войти» заблокированы. */
  setBusy(busy: boolean): void;
  /** «Начать Рейд» хоста: все места заняты и Рейд ещё не начат. */
  setStartEnabled(enabled: boolean): void;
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
  /** «Назад» — в главное меню. */
  readonly back: () => void;
}

export function buildNetLobbyScreen(deps: NetLobbyDeps): NetLobbyScreen {
  const root = el('section', 'sw-screen sw-netlobby');
  root.setAttribute('aria-label', 'Сетевое лобби');
  attachHoverSounds(root, deps.sounds);

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Сетевой Рейд'), el('div', 'sw-ribbon'));
  root.append(head);

  let seatCount = 2;
  let classIndex = 0;
  let room: NetRoomView | null = null;
  let busy = false;
  let startEnabled = false;
  let statusText = '';

  const card = (): ClassCard => deps.cards[classIndex] as ClassCard;

  // ── Левая колонка: релей, класс, размер комнаты, «Создать комнату» ─────────
  const relayPanel = el('section', 'sw-squad sw-bevel-out');
  const relayHead = el('div', 'sw-detail-head');
  relayHead.append(el('h2', 'sw-h2', 'Релей'), el('span', 'sw-chip sw-chip-on-head', 'ЛВС или сервер'));
  const relayBody = el('div', 'sw-squad-body');

  const relayRow = el('div', 'sw-seat sw-bevel-in');
  relayRow.setAttribute('role', 'listitem');
  const relayLabel = el('label', 'sw-seat-main');
  relayLabel.append(el('span', 'sw-seat-id sw-label', 'Адрес релея'));
  const relayInput = el('input');
  relayInput.type = 'text';
  relayInput.value = ''; // в средах без формы (мини-DOM смоуков) value иначе undefined
  relayInput.setAttribute('autocomplete', 'off');
  relayInput.setAttribute('spellcheck', 'false');
  relayInput.setAttribute('aria-label', 'Адрес релея');
  relayLabel.append(relayInput);
  relayRow.append(relayLabel);
  relayBody.append(relayRow);

  const classButton = el('button', 'sw-btn sw-btn-secondary');
  classButton.type = 'button';
  const classText = el('span', 'sw-menu-text');
  classButton.append(classText);
  classButton.addEventListener('click', () => {
    deps.sounds.click();
    classIndex = (classIndex + 1) % deps.cards.length;
    sync();
  });
  const seatsButton = el('button', 'sw-btn sw-btn-secondary');
  seatsButton.type = 'button';
  const seatsText = el('span', 'sw-menu-text');
  seatsButton.append(seatsText);
  seatsButton.addEventListener('click', () => {
    deps.sounds.click();
    seatCount = seatCount >= SQUAD_MAX ? 2 : seatCount + 1;
    sync();
  });
  relayBody.append(classButton, seatsButton);

  const relayFoot = el('div', 'sw-detail-foot');
  const createButton = el('button', 'sw-btn sw-btn-primary', 'Создать комнату');
  createButton.type = 'button';
  createButton.addEventListener('click', () => {
    if (busy) return;
    deps.sounds.confirm();
    deps.create(relayInput.value.trim(), seatCount, card().id);
  });
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  relayFoot.append(createButton, backButton);
  relayPanel.append(relayHead, relayBody, el('div', 'sw-sep'), relayFoot);

  // ── Правая колонка: код, строки мест, «Войти по коду» / «Начать Рейд» ─────
  const roomPanel = el('section', 'sw-squad sw-bevel-out');
  const roomHead = el('div', 'sw-detail-head');
  const roomTitle = el('h2', 'sw-h2', 'Комната');
  roomHead.append(roomTitle, el('span', 'sw-chip sw-chip-on-head', `до ${SQUAD_MAX} мест`));
  const roomBody = el('div', 'sw-squad-body');

  const codeRow = el('div', 'sw-seat sw-bevel-in');
  codeRow.setAttribute('role', 'listitem');
  const codeLabel = el('label', 'sw-seat-main');
  codeLabel.append(el('span', 'sw-seat-id sw-label', 'Код комнаты'));
  const codeInput = el('input');
  codeInput.type = 'text';
  codeInput.value = '';
  codeInput.setAttribute('maxlength', '7'); // «ABC-DEF» — 6 знаков и дефис
  codeInput.setAttribute('autocomplete', 'off');
  codeInput.setAttribute('spellcheck', 'false');
  codeInput.setAttribute('aria-label', 'Код комнаты');
  codeLabel.append(codeInput);
  codeRow.append(codeLabel);
  roomBody.append(codeRow);

  /** Строки мест — по размеру комнаты (sync добавляет и убирает хвост). */
  const rows: { row: HTMLElement; klass: HTMLElement; hint: HTMLElement }[] = [];
  /** Строка места: «Место N · Игрок N+1 · класс» (null — ждёт игрока). */
  const seatRow = (seat: number): HTMLElement => {
    const row = el('div', 'sw-seat sw-bevel-in');
    row.setAttribute('role', 'listitem');
    const klass = el('span', 'sw-seat-class sw-label');
    const hint = el('span', 'sw-seat-hint sw-help');
    const main = el('span', 'sw-seat-main');
    main.append(klass, hint);
    row.append(el('span', 'sw-seat-id sw-label', `Место ${seat}`), el('span', 'sw-seat-player sw-tag', `Игрок ${seat + 1}`), main);
    rows.push({ row, klass, hint });
    return row;
  };
  roomBody.append(seatRow(0));

  const roomFoot = el('div', 'sw-detail-foot');
  const statusNode = el('span', 'sw-help sw-squad-hint');
  const joinButton = el('button', 'sw-btn sw-btn-primary', 'Войти по коду');
  joinButton.type = 'button';
  joinButton.addEventListener('click', () => {
    if (busy) return;
    deps.sounds.confirm();
    deps.join(relayInput.value.trim(), codeInput.value.trim(), card().id);
  });
  const startButton = el('button', 'sw-btn sw-btn-primary', 'Начать Рейд');
  startButton.type = 'button';
  startButton.addEventListener('click', () => {
    if (!startEnabled) return;
    deps.sounds.confirm();
    deps.start();
  });
  roomFoot.append(statusNode, joinButton, startButton);
  roomPanel.append(roomHead, roomBody, el('div', 'sw-sep'), roomFoot);

  const body = el('div', 'sw-class-body');
  body.append(relayPanel, roomPanel);
  root.append(body);

  const cardName = (id: string): string => deps.cards.find((c) => c.id === id)?.shortName ?? id;

  /** Строки мест — по размеру комнаты; класс — из комнаты хоста или «—». */
  function sync(): void {
    classText.textContent = `Ваш класс: ${card().shortName}`;
    seatsText.textContent = `Мест в Отряде: ${seatCount}`;
    createButton.disabled = busy;
    joinButton.disabled = busy;
    const places = room?.seats.length ?? seatCount;
    while (rows.length < places) roomBody.append(seatRow(rows.length));
    while (rows.length > places) rows.pop()?.row.remove();
    rows.forEach((r, seat) => {
      const classId = room?.seats[seat] ?? null;
      const hasRoom = room !== null;
      r.row.classList.toggle('sw-seat--free', hasRoom && classId === null);
      r.row.classList.toggle('sw-seat--ready', classId !== null);
      r.row.classList.toggle('sw-seat--pending', !hasRoom);
      r.klass.textContent = classId === null ? '—' : cardName(classId);
      r.hint.textContent = !hasRoom ? 'Комната не создана' : classId === null ? 'Ждёт игрока' : 'Готов';
    });
    roomTitle.textContent = room === null ? 'Комната' : `Комната ${room.code}`;
    statusNode.textContent = statusText;
    startButton.disabled = !startEnabled;
    startButton.setAttribute('aria-disabled', startEnabled ? 'false' : 'true');
  }

  sync(); // стартовое состояние: строки мест по размеру комнаты, кнопки заблокированы

  return {
    root,
    onShow(): void {
      relayInput.focus({ preventScroll: true });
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
    roomCode(): string {
      return codeInput.value;
    },
    setRoom(next: NetRoomView | null): void {
      room = next;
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
  };
}
