/**
 * Лобби отряда (SUMWOLF-151; ADR-0007 п. 9, DESIGN §4.5): слева — рейл классов
 * места 0 (клавиатура и мышь Игрока 1, как на выборе класса), справа — панель
 * «Отряд» со строками мест.
 *
 *   Место 0 — клавиатура и мышь: класс — ↑/↓ по рейлу, Enter — подтвердить.
 *   Места 1–4 — геймпады: «Нажми A на геймпаде» — пад занимает первое
 *   свободное место; D-крест ↑/↓ шагает по классам своей строки, A —
 *   подтверждает, B — освобождает место (привязка — input/gamepad.ts).
 *
 * «Начать Рейд» — решение хоста (место 0): активна, когда место 0 и каждое
 * занятое место подтвердили класс. Дубликаты классов разрешены (GLOSSARY
 * «Отряд», §7А.1) — каждая строка выбирает независимо. «Назад» — в меню.
 * Термины: «место» и «Игрок N» — по GLOSSARY; в UI место N — «Игрок N + 1».
 */
import { SQUAD_MAX } from '../sim/types';
import type { ClassCard } from './class-cards';
import { bustCanvas, busts } from './busts';
import { el } from './dom';
import { attachHoverSounds, type UiSounds } from './sounds';
import type { LobbyPadAction, LobbyPadSource, SquadEntry } from './types';

export interface LobbyScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Подать источник падов точки сборки (GamepadController); null — пада нет. */
  setPadSource(source: LobbyPadSource | null): void;
  /** Ввод пада места (из источника падов): D-крест и A. */
  padInput(seat: number, action: LobbyPadAction): void;
  /** Пересчитать привязку мест: пад занял или освободил место. */
  syncSeats(): void;
  /** Подтверждённый состав отряда: места по возрастанию, каждое со своим классом. */
  squad(): readonly SquadEntry[];
  /** Готовность к старту: место 0 и каждое занятое место подтвердили класс. */
  ready(): boolean;
}

export interface LobbyDeps {
  readonly cards: readonly ClassCard[];
  /** Звук кнопок и карточек (SUMWOLF-12). */
  readonly sounds: UiSounds;
  /** «Начать Рейд»: хост подтвердил состав — экранная машина идёт в брифинг. */
  readonly start: () => void;
  /** «Назад» — в главное меню. */
  readonly back: () => void;
}

type SeatState = 'free' | 'pending' | 'ready';

export function buildLobbyScreen(deps: LobbyDeps): LobbyScreen {
  const root = el('section', 'sw-screen sw-lobby');
  root.setAttribute('aria-label', 'Лобби отряда');
  attachHoverSounds(root, deps.sounds);

  /**
   * Кандидат и подтверждение по местам: место 0 всегда занято клавиатурой;
   * подтверждение сбрасывается, когда место освободилось (syncSeats).
   * Индекс — строка рейла deps.cards.
   */
  const candidate: number[] = new Array(SQUAD_MAX).fill(0) as number[];
  const confirmed: boolean[] = new Array(SQUAD_MAX).fill(false) as boolean[];
  let padSource: LobbyPadSource | null = null;

  /** Кандидат класса места — строка рейла (чтение с запасом на пустой слот). */
  const candidateAt = (seat: number): number => candidate[seat] ?? 0;

  /** Строка рейла в границах ростера. */
  const clampCard = (index: number): number => Math.min(Math.max(index, 0), deps.cards.length - 1);

  // ── Рейл классов места 0 ────────────────────────────────────────────────

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Лобби'), el('div', 'sw-ribbon'));
  root.append(head);

  const rail = el('div', 'sw-rail');
  rail.setAttribute('role', 'listbox');
  rail.setAttribute('aria-label', 'Класс места 0 — клавиатура и мышь');

  deps.cards.forEach((card, index) => {
    const cardButton = document.createElement('button');
    cardButton.type = 'button';
    cardButton.className = 'sw-card';
    cardButton.setAttribute('role', 'option');
    cardButton.setAttribute('aria-selected', 'false');
    cardButton.setAttribute('aria-label', `${card.fullName}. ${card.role}`);
    const face = el('span', 'sw-card-face');
    const railBust = bustCanvas(busts.rail(card.id));
    if (railBust !== null) face.append(railBust); // среда без canvas — карточка без растра
    const text = el('span', 'sw-card-text');
    text.append(
      el('span', 'sw-card-name', card.shortName),
      el('span', 'sw-card-role sw-card-role-full', card.role),
      el('span', 'sw-card-role sw-card-role-short', card.roleShort),
    );
    cardButton.append(face, text);
    cardButton.addEventListener('click', () => {
      deps.sounds.click(); // выбор карточки — навигация, не подтверждение
      candidate[0] = index;
      sync();
    });
    rail.append(cardButton);
  });

  // ↑/↓ — выбор класса места 0, Enter — подтвердить (клавиатура Игрока 1).
  rail.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      candidate[0] = clampCard(candidateAt(0) + delta);
      sync();
      cardAt(candidateAt(0))?.focus({ preventScroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      confirmSeat(0);
    }
  });

  function cardAt(index: number): HTMLElement | null {
    return rail.children[index] as HTMLElement | null;
  }

  /** roving tabindex + aria-selected по кандидату места 0. */
  function syncRail(): void {
    const selected = candidate[0];
    for (let index = 0; index < rail.children.length; index += 1) {
      const button = cardAt(index);
      if (button === null) continue;
      button.tabIndex = index === selected ? 0 : -1;
      button.setAttribute('aria-selected', index === selected ? 'true' : 'false');
    }
  }

  // ── Панель «Отряд»: строки мест ─────────────────────────────────────────

  const squadPanel = el('section', 'sw-squad sw-bevel-out');
  const squadHead = el('div', 'sw-detail-head');
  squadHead.append(el('h2', 'sw-h2', 'Отряд'), el('span', 'sw-chip sw-chip-on-head', 'до 5 мест'));
  const squadBody = el('div', 'sw-squad-body');

  interface SeatRow {
    readonly root: HTMLElement;
    set(state: SeatState, className: string, hint: string): void;
  }

  const rows: SeatRow[] = [];
  for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
    const row = el('div', 'sw-seat sw-bevel-in');
    row.setAttribute('role', 'listitem');
    // Узлы строки — прямыми ссылками, не querySelector: мини-DOM смоуков
    // (tests/integration) методов поиска по элементам не даёт.
    const classNode = el('span', 'sw-seat-class sw-label');
    const hintNode = el('span', 'sw-seat-hint sw-help');
    const main = el('span', 'sw-seat-main');
    main.append(classNode, hintNode);
    row.append(
      el('span', 'sw-seat-id sw-label', `Место ${seat}`),
      el('span', 'sw-seat-player sw-tag', `Игрок ${seat + 1}`),
      main,
    );
    rows.push({
      root: row,
      set(state: SeatState, className: string, hint: string): void {
        row.classList.toggle('sw-seat--free', state === 'free');
        row.classList.toggle('sw-seat--pending', state === 'pending');
        row.classList.toggle('sw-seat--ready', state === 'ready');
        classNode.textContent = className;
        hintNode.textContent = hint;
      },
    });
    squadBody.append(row);
  }

  const squadFoot = el('div', 'sw-detail-foot');
  const seatHint = el('span', 'sw-help sw-squad-hint');
  const startButton = el('button', 'sw-btn sw-btn-primary', 'Начать Рейд');
  startButton.type = 'button';
  startButton.disabled = true; // пока место 0 не подтвердило класс
  startButton.addEventListener('click', () => {
    if (!ready()) return;
    deps.sounds.confirm(); // «Начать Рейд» — подтверждение действия
    deps.start();
  });
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  squadFoot.append(seatHint, startButton, backButton);
  squadPanel.append(squadHead, squadBody, el('div', 'sw-sep'), squadFoot);

  const body = el('div', 'sw-class-body');
  body.append(rail, squadPanel);
  root.append(body);

  // ── Состояние строк и готовность ────────────────────────────────────────

  /** Подсказка строки по месту и состоянию — ввод читается рядом с местом. */
  function hintOf(seat: number, state: SeatState): string {
    if (state === 'ready') return 'Готов';
    if (state === 'free') return 'Нажми A на геймпаде';
    return seat === 0 ? '↑/↓ — класс, Enter — подтвердить' : 'D-крест — класс, A — подтвердить';
  }

  function seatState(seat: number): SeatState {
    if (seat !== 0 && padSource?.seatPad(seat) === null) return 'free';
    return confirmed[seat] === true ? 'ready' : 'pending';
  }

  function syncSeats(): void {
    // Освободившееся место теряет подтверждение: занял другой пад — не тот класс.
    for (let seat = 1; seat < SQUAD_MAX; seat += 1) {
      if (seatState(seat) === 'free') confirmed[seat] = false;
    }
    sync();
  }

  /** Перерисовать рейл, строки и кнопку старта по текущему состоянию. */
  function sync(): void {
    syncRail();
    for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
      const state = seatState(seat);
      const card = deps.cards[candidateAt(seat)] as ClassCard;
      const name = state === 'free' ? '—' : card.shortName;
      rows[seat]!.set(state, name, hintOf(seat, state));
    }
    const waiting = waitingSeat();
    seatHint.textContent =
      waiting !== null
        ? `Место ${waiting}: подтвердите класс`
        : freeSeats()
          ? 'Свободные места ждут геймпад — нажми A'
          : 'Отряд собран';
    startButton.disabled = !ready();
    startButton.setAttribute('aria-disabled', ready() ? 'false' : 'true');
  }

  /** Первое занятое место без подтверждения; null — таких нет. */
  function waitingSeat(): number | null {
    for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
      if (seatState(seat) === 'pending') return seat;
    }
    return null;
  }

  function freeSeats(): boolean {
    for (let seat = 1; seat < SQUAD_MAX; seat += 1) {
      if (seatState(seat) === 'free') return true;
    }
    return false;
  }

  /** Готовность к старту: место 0 и каждое занятое место подтвердили класс. */
  function ready(): boolean {
    for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
      if (seatState(seat) === 'pending') return false;
    }
    return true;
  }

  function confirmSeat(seat: number): void {
    if (seatState(seat) === 'free') return; // свободное место не подтверждает
    confirmed[seat] = true;
    deps.sounds.confirm();
    sync();
  }

  // ── Контракт ─────────────────────────────────────────────────────────────

  function padInput(seat: number, action: LobbyPadAction): void {
    if (seat < 0 || seat >= SQUAD_MAX) return;
    if (action === 'confirm') {
      confirmSeat(seat);
      return;
    }
    const delta = action === 'down' ? 1 : -1;
    candidate[seat] = clampCard(candidateAt(seat) + delta);
    deps.sounds.click();
    sync();
  }

  return {
    root,
    setPadSource(source: LobbyPadSource | null): void {
      padSource = source;
      if (source !== null) {
        source.onSeatsChanged(() => syncSeats());
        source.onLobbyInput((seat, action) => padInput(seat, action));
      }
      syncSeats();
    },
    padInput,
    syncSeats,
    onShow(): void {
      syncSeats();
      cardAt(candidateAt(0))?.focus({ preventScroll: true });
    },
    squad(): readonly SquadEntry[] {
      const squad: SquadEntry[] = [];
      for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
        if (confirmed[seat] !== true) continue;
        const card = deps.cards[candidateAt(seat)] as ClassCard;
        squad.push({ seat, classId: card.id });
      }
      return squad;
    },
    ready,
  };
}
