/**
 * Экраны исхода Рейда (DESIGN v1.4 §4.10; драматургия исходов — SUMWOLF-115,
 * эталон провала: dev-report/sumwolf111-hero/fail.html): смерть, провал, итоги.
 * DOM-оверлеи точно поверх кадра — доступны клавиатуре, скринридеру и playwright.
 *
 *  - «Смерть» (здоровье = 0): последний кадр Рейда под затемнением 70 % — тот
 *    же разрешённый приём color-mix, что у паузы (§2.4 п. 4; ревью UI-05:
 *    экран смерти показывает Рейд, а не глухое чёрное поле). H1 «Оперативник
 *    погиб» pelena4, строка причины (deathCause — КОД события playerHit,
 *    SUMWOLF-320: deathCauseText переводит его в строку исхода; без кода —
 *    общая строка «Огонь противника»), строки «Класс / Время / Убито»
 *    (числа 32/36, UI-06), кнопки «Повторить Рейд» (основная), «В меню».
 *  - «Провал» (Таймер необратимости истёк — канон-инвариант): чёрный экран со
 *    статичным дизером Пелены по краям (§4.10 — этим провал отличается от
 *    смерти) и отчёт МИСП о последнем пакете: причина «00:00» — главная
 *    ячейка в углублении, строки итогов и signature-момент — обрыв телеметрии
 *    «Сигнал оперативника» четырьмя жёсткими ступенями за 1200 мс (= --t-
 *    consume, §5.1); при prefers-reduced-motion — сразу «сигнала нет» (§5.5).
 *    Никаких лорных простыней.
 *  - «Итоги» (Точка эвакуации достигнута): панель «Отчёт о Рейде» с H1 в
 *    полосе g3, строки «Класс» (16) и «Время / Убито / Секреты / Пропуска»
 *    (32/36 — кульминация отчёта, UI-06), штамп «Рейд выполнен», кнопки
 *    «Новый Рейд» (основная), «В меню».
 *
 * Кнопки исхода — через слушатель actions (см. screens.ts): ui исход Рейда не
 * перезапускает и из Рейда не выходит сам — это точка сборки. Без слушателя
 * кнопки заблокированы («призрак», §4.7); setActionsReady включает ОБЕ
 * (SUMWOLF-89). Esc ведёт «назад» — в меню, тем же слушателем (§4.11).
 *
 * Отряд (SUMWOLF-221, ADR-0007 п. 9): данные с players (кооп — признак тот же,
 * что у HUD-ряда §4.12: players ≥ 2) показывают строки по игрокам — «Игрок N —
 * класс — Убито — статус» по каждому месту; общие на Отряд числа («Время»,
 * «Секреты», «Пропуска») остаются общими строками и не дублируются, а личные
 * «Класс»/«Убито» скрываются. Сингл (players нет) — прежний вид без строк
 * игроков: сингл-путь не меняется (ADR-0007 п. 9).
 */
import { SQUAD_MAX } from '../sim/types';
import type { ClassCard } from './class-cards';
import { el } from './dom';
import { attachHoverSounds, denyOnBlockedPointer, type UiSounds } from './sounds';
import type { OutcomeAction, OutcomeData, OutcomePlayer } from './types';

/**
 * Общая строка причины смерти, пока кода нет (запрос architect): события
 * playerHit без `cause` (путь ещё не проводит коды — волна 320) и коды вне
 * таблицы показывают её же — прежний вид Рейда бит в бит.
 */
const DEATH_CAUSE_FALLBACK = 'Огонь противника';

/**
 * Коды причины смерти → строки исхода (SUMWOLF-320, контракт architect):
 * `cause` — строка-enum события playerHit (src/sim/types.ts), текст — дело ui
 * (GLOSSARY без синонимов). Вид врага в кодах `shot:<kind>`/`melee:<kind>` —
 * данные сим, в строку исхода он не раскрывается: «Огонь противника» и
 * «Ближний бой противника». Термины: «Аура огня» — правило карты `FIRE`
 * (GLOSSARY «Аура жара»: не путать с щитом босса), «Психический удар
 * Кукловода» (ст. 1467; «психоудар» — Avoid), «Отказ «Персея»» (GLOSSARY
 * «Отказ»), «Падение с высоты» ([К] §3Б.1, FALL).
 */
const DEATH_CAUSES: Readonly<Record<string, string>> = {
  fall: 'Падение с высоты',
  'fire-aura': 'Аура огня',
  puppeteer: 'Психический удар Кукловода',
  'perseus-refusal': 'Отказ «Персея»',
};

/**
 * Строка причины по коду события playerHit: префиксные виды боя врага
 * (`shot:`/`melee:`) — до таблицы, вид врага срезается; нет кода или код
 * неизвестен — общая строка «Огонь противника» (та же, что до SUMWOLF-320).
 */
export function deathCauseText(code: string | undefined): string {
  if (code !== undefined) {
    if (code.startsWith('shot:')) return DEATH_CAUSE_FALLBACK;
    if (code.startsWith('melee:')) return 'Ближний бой противника';
    return DEATH_CAUSES[code] ?? DEATH_CAUSE_FALLBACK;
  }
  return DEATH_CAUSE_FALLBACK;
}

/** Обрыв телеметрии: 24 ячейки данных, 4 ступени по 300 мс = 1200 мс (--t-consume). */
const BIT_COUNT = 24;
const BIT_STEPS = 4;
const BIT_STEP_MS = 300;

export interface OutcomeScreen {
  readonly root: HTMLElement;
  onShow(): void;
  /** Подставить данные последнего тика Рейда (до показа). */
  setData(data: OutcomeData): void;
  /** Включить кнопки исхода — обе (SUMWOLF-89), когда точка сборки готова их обрабатывать. */
  setActionsReady(ready: boolean): void;
  /** Esc — «В меню» тем же путём, что кнопка; false — кнопки ещё заблокированы. */
  escape(): boolean;
}

export interface OutcomeHandlers {
  onAction(action: OutcomeAction): void;
  /** Звук кнопок и отказа на неподключённой основной (SUMWOLF-12). */
  sounds: UiSounds;
}

export function buildDeathScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  const root = el('section', 'sw-screen sw-outcome sw-death');
  root.setAttribute('aria-label', 'Оперативник погиб');
  attachHoverSounds(root, handlers.sounds);

  const col = el('div', 'sw-outcome-col');
  col.append(el('h1', 'sw-h1 sw-outcome-title', 'Оперативник погиб'));

  // Причина гибели — второй акцент экрана (ревью UI-05): код события playerHit
  // в строку исхода переводит deathCauseText — не лорная простыня.
  const causeValue = el('span', 'sw-death-cause-value', DEATH_CAUSE_FALLBACK);
  const cause = el('p', 'sw-death-cause');
  cause.append(el('span', 'sw-tag', 'Причина'), causeValue);
  col.append(cause);

  const rows = el('dl', 'sw-report-rows sw-outcome-rows');
  const slots = {
    cls: reportRow(rows, 'Класс'),
    time: reportRow(rows, 'Время', true),
    kills: reportRow(rows, 'Убито', true),
  };
  // Строки по игрокам (SUMWOLF-221) — в тот же dl: сетка подписей и пунктир
  // общие с «Время»; в коопе «Класс»/«Убито» скрываются (они в строках игроков).
  const squad = buildSquadRows();
  rows.append(squad.root);
  col.append(rows);

  const actions = outcomeActions(handlers, 'Повторить Рейд', 'sw-outcome-foot');
  col.append(actions.foot);
  root.append(col);

  let focusTarget: HTMLElement = actions.primary;
  return {
    root,
    onShow(): void {
      focusTarget.focus({ preventScroll: true });
    },
    setData(data): void {
      const squadMode = squad.set(data.players, data.outcome, (classId) => classLabelOf(cards, classId));
      // Значения общих строк заполняются всегда (гигиена данных), видимость
      // переключает кооп: класс и «Убито» личные — в строках игроков (221).
      slots.cls.set(classLabelOf(cards, data.classId));
      slots.cls.row.hidden = squadMode;
      slots.time.set(formatElapsed(data.elapsedMs));
      slots.kills.set(String(data.kills));
      slots.kills.row.hidden = squadMode;
      rows.classList.toggle('sw-rows--squad', squadMode);
      causeValue.textContent = deathCauseText(data.deathCause);
      focusTarget = actions.primary;
    },
    setActionsReady(ready): void {
      actions.setReady(ready);
    },
    escape(): boolean {
      return actions.escape();
    },
  };
}

/**
 * Провал — отчёт о последнем пакете телеметрии (эталон hero/fail.html):
 * причина «00:00» в углублении, строки итогов, обрыв «Сигнала оперативника»,
 * затем кнопки. Композиция панели, а не колонка на чёрном поле.
 */
export function buildFailScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  const root = el('section', 'sw-screen sw-outcome sw-fail');
  root.setAttribute('aria-label', 'Необратимость');
  attachHoverSounds(root, handlers.sounds);

  // Статичный дизер Пелены по краям: тот же приём меню без анимации (§4.10).
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    const zone = el('div', `sw-dither sw-dither-static sw-dither-${edge}`);
    zone.append(el('i'), el('i'));
    root.append(zone);
  }

  // Шапка телеметрии над отчётом: МИСП ещё читает пакет, канал уже закрыт.
  const meta = el('div', 'sw-outcome-meta');
  meta.append(
    el('span', 'sw-tag sw-outcome-meta-item', 'МИСП · последний пакет телеметрии'),
    el('span', 'sw-tag sw-outcome-meta-item sw-outcome-meta-closed', 'канал закрыт'),
  );

  const panel = el('section', 'sw-panel sw-bevel-out sw-fail-report');
  const head = el('div', 'sw-panel-head');
  head.append(
    el('h1', 'sw-h1 sw-outcome-title', 'Необратимость'),
    el('span', 'sw-chip sw-chip-on-head', 'телеметрия'),
  );

  const body = el('div', 'sw-fail-body');

  // Причина — главная ячейка экрана: 00:00 крупным моноширинным (§3.2
  // «Цифры итогов») в углублении ячейки (§4.2).
  const cause = el('div', 'sw-fail-cause');
  const well = el('div', 'sw-bevel-in sw-fail-well');
  well.append(
    el('span', 'sw-tag sw-fail-well-label', 'Таймер необратимости'),
    el('span', 'sw-nums sw-nums-lg sw-fail-time', '00:00'),
  );
  const explain = el('div', 'sw-fail-explain');
  explain.append(
    el('span', 'sw-h2', 'Оперативник потерян'),
    el('p', 'sw-body sw-fail-note', 'Таймер необратимости истёк.'),
  );
  cause.append(well, explain);

  const rows = el('dl', 'sw-report-rows sw-fail-rows');
  const slots = {
    cls: reportRow(rows, 'Класс'),
    time: reportRow(rows, 'Время', true),
    kills: reportRow(rows, 'Убито', true),
  };
  // Строки по игрокам (SUMWOLF-221) — в тот же dl, после общих строк.
  const squad = buildSquadRows();
  rows.append(squad.root);

  // Signature-момент провала: обрыв последнего пакета телеметрии ступенями.
  const signal = el('div', 'sw-fail-signal');
  const signalHead = el('div', 'sw-fail-signal-head');
  const signalState = el('span', 'sw-fail-signal-state', 'пакет обрывается');
  signalHead.append(el('span', 'sw-tag', 'Сигнал оперативника'), signalState);
  const bits = el('div', 'sw-fail-bits');
  bits.setAttribute('aria-hidden', 'true'); // рисунок, не данные: состояние — в тексте
  for (let index = 0; index < BIT_COUNT; index += 1) bits.append(el('i'));
  signal.append(
    signalHead,
    bits,
    el('p', 'sw-help sw-fail-signal-note', 'Последнее подтверждение получено.'),
  );

  body.append(cause, rows, signal);

  const actions = outcomeActions(handlers, 'Повторить Рейд', 'sw-panel-foot');
  panel.append(head, body, el('div', 'sw-sep'), actions.foot);
  root.append(meta, panel);

  let focusTarget: HTMLElement = actions.primary;
  let consumeTimer: ReturnType<typeof setInterval> | null = null;

  /** Ступень обрыва: ячейки слева направо уходят в Пелену (§5.4, --t-consume). */
  function consume(step: number): void {
    const cells = bits.children;
    for (let index = 0; index < cells.length; index += 1) {
      (cells[index] as HTMLElement).classList.toggle('lost', index < (step * BIT_COUNT) / BIT_STEPS);
    }
    signalState.textContent = step >= BIT_STEPS ? 'сигнала нет' : 'пакет обрывается';
  }

  function stopTelemetry(): void {
    if (consumeTimer !== null) {
      clearInterval(consumeTimer);
      consumeTimer = null;
    }
  }

  /** Обрыв — на каждом показе экрана; при reduced-motion сразу оборван (§5.5). */
  function startTelemetry(): void {
    stopTelemetry();
    const reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      consume(BIT_STEPS);
      return;
    }
    let step = 0;
    consume(step);
    consumeTimer = setInterval(() => {
      step += 1;
      consume(step);
      if (step >= BIT_STEPS) stopTelemetry();
    }, BIT_STEP_MS);
  }

  return {
    root,
    onShow(): void {
      focusTarget.focus({ preventScroll: true });
      startTelemetry();
    },
    setData(data): void {
      const squadMode = squad.set(data.players, data.outcome, (classId) => classLabelOf(cards, classId));
      slots.cls.set(classLabelOf(cards, data.classId));
      slots.cls.row.hidden = squadMode;
      slots.time.set(formatElapsed(data.elapsedMs));
      slots.kills.set(String(data.kills));
      slots.kills.row.hidden = squadMode;
      rows.classList.toggle('sw-rows--squad', squadMode);
      focusTarget = actions.primary;
    },
    setActionsReady(ready): void {
      actions.setReady(ready);
    },
    escape(): boolean {
      return actions.escape();
    },
  };
}

export function buildSummaryScreen(cards: readonly ClassCard[], handlers: OutcomeHandlers): OutcomeScreen {
  const root = el('section', 'sw-screen sw-outcome sw-summary');
  root.setAttribute('aria-label', 'Отчёт о Рейде');
  attachHoverSounds(root, handlers.sounds);

  const panel = el('div', 'sw-panel sw-bevel-out sw-report');
  const head = el('div', 'sw-panel-head');
  head.append(el('h1', 'sw-h1', 'Отчёт о Рейде'));

  const body = el('div', 'sw-panel-body sw-report-body');
  const rows = el('dl', 'sw-report-rows');
  const slots = {
    cls: reportRow(rows, 'Класс'),
    time: reportRow(rows, 'Время', true),
    kills: reportRow(rows, 'Убито', true),
    secrets: reportRow(rows, 'Секреты', true),
    passes: reportRow(rows, 'Пропуска', true),
  };
  // Строки по игрокам (SUMWOLF-221) — в тот же dl, до штампа: живые
  // «Эвакуирован», погибшие «Погиб» (SUMWOLF-157).
  const squad = buildSquadRows();
  rows.append(squad.root);
  body.append(rows);

  const stamp = el('p', 'sw-stamp', 'Рейд выполнен');
  body.append(stamp);

  const actions = outcomeActions(handlers, 'Новый Рейд', 'sw-panel-foot');
  panel.append(head, body, el('div', 'sw-sep'), actions.foot);
  root.append(panel);

  let focusTarget: HTMLElement = actions.primary;
  return {
    root,
    onShow(): void {
      focusTarget.focus({ preventScroll: true });
    },
    setData(data): void {
      const squadMode = squad.set(data.players, data.outcome, (classId) => classLabelOf(cards, classId));
      slots.cls.set(classLabelOf(cards, data.classId));
      slots.cls.row.hidden = squadMode;
      slots.time.set(formatElapsed(data.elapsedMs));
      slots.kills.set(String(data.kills));
      slots.kills.row.hidden = squadMode;
      rows.classList.toggle('sw-rows--squad', squadMode);
      slots.secrets.set(`${data.secretsFound}/${data.secretsTotal}`);
      slots.passes.set(data.passTiers.length > 0 ? data.passTiers.map(String).join(', ') : '—');
      focusTarget = actions.primary;
    },
    setActionsReady(ready): void {
      actions.setReady(ready);
    },
    escape(): boolean {
      return actions.escape();
    },
  };
}

/**
 * Строки исхода по игрокам (SUMWOLF-221, ADR-0007 п. 9): пять заранее
 * собранных строк отчёта — по одной на место Отряда, лишние скрыты hidden.
 * Значение составное: класс · «Убито N» · статус (SUMWOLF-157: погибшие —
 * «Погиб», живые — по исходу: на «Итогах» «Эвакуирован», при «Смерти» и
 * «Провале» — «Потерян», §4.10). Общие на Отряд числа в блок не входят —
 * «Время», «Секреты» и «Пропуска» остаются общими строками и не дублируются.
 *
 * Блок добавляется в тот же dl, что общие строки: сетка подписей и пунктир
 * общие (§4.10). Скрытие — атрибутом hidden (экранная машина ту же механику).
 */
interface SquadRows {
  readonly root: HTMLElement;
  /**
   * Заполнить строки по данным Отряда. Возвращает признак коопа (players ≥ 2 —
   * тот же, что у HUD-ряда §4.12): true — общие «Класс»/«Убито» экран скрывает,
   * класс и счёт показаны в строках игроков; false — блок скрыт, сингл-вид.
   */
  set(
    players: readonly OutcomePlayer[] | undefined,
    outcome: OutcomeData['outcome'],
    classLabel: (classId: string) => string,
  ): boolean;
}

function buildSquadRows(): SquadRows {
  const root = el('dl', 'sw-squad-rows');
  interface Row {
    readonly row: HTMLElement;
    readonly cls: HTMLElement;
    readonly kills: HTMLElement;
    readonly status: HTMLElement;
  }
  const rows: Row[] = [];
  for (let seat = 0; seat < SQUAD_MAX; seat += 1) {
    const row = el('div', 'sw-report-row sw-squad-row');
    row.append(el('dt', 'sw-label sw-report-label', `Игрок ${seat + 1}`));
    const cls = el('span', 'sw-squad-class');
    const kills = el('span', 'sw-squad-kills');
    const status = el('span', 'sw-tag sw-squad-status');
    const value = el('dd', 'sw-nums sw-report-value sw-squad-value');
    value.append(cls, '·', kills, '·', status);
    row.append(el('span', 'sw-report-leader'), value);
    row.hidden = true; // строки появятся в setData — по фактическому составу Отряда
    root.append(row);
    rows.push({ row, cls, kills, status });
  }
  return {
    root,
    set(players, outcome, classLabel): boolean {
      const squad = players !== undefined && players.length >= 2;
      root.hidden = !squad;
      for (let seat = 0; seat < rows.length; seat += 1) {
        const cells = rows[seat]!;
        const mate = squad ? players[seat] : undefined;
        cells.row.hidden = mate === undefined;
        if (mate === undefined) continue;
        cells.cls.textContent = classLabel(mate.classId);
        cells.kills.textContent = `Убито ${mate.kills}`;
        const state = statusOf(mate.dead, outcome);
        cells.status.textContent = state.text;
        cells.status.className = `sw-tag sw-squad-status ${state.mod}`;
      }
      return squad;
    },
  };
}

/**
 * Статус оперативника в строке исхода: состояние читается из текста, цвет —
 * токен по смыслу (§1.3 «признак кроме цвета»; §2.2 — success/warn/danger).
 */
function statusOf(dead: boolean, outcome: OutcomeData['outcome']): { text: string; mod: string } {
  if (dead) return { text: 'Погиб', mod: 'sw-squad-status--dead' };
  return outcome === 'evacuation'
    ? { text: 'Эвакуирован', mod: 'sw-squad-status--evacuated' }
    : { text: 'Потерян', mod: 'sw-squad-status--lost' };
}

/**
 * Строка отчёта: подпись слева, пунктир, значение справа (§4.10). Числовые
 * итоги (время, Убито, Секреты, Пропуска) — крупные 32/36 (§3.2 «Цифры
 * итогов», UI-06); «Класс» — 16, чтобы длинное имя помещалось в строку.
 * Возвращает и саму строку: в коопе общие «Класс»/«Убито» скрываются —
 * класс и счёт в строках игроков (SUMWOLF-221).
 */
function reportRow(rows: HTMLElement, label: string, big = false): { row: HTMLElement; set(value: string): void } {
  const row = el('div', 'sw-report-row');
  row.append(el('dt', 'sw-label sw-report-label', label));
  const leader = el('span', 'sw-report-leader');
  const value = el('dd', big ? 'sw-nums sw-nums-lg sw-report-value' : 'sw-nums sw-report-value', '—');
  row.append(leader, value);
  rows.append(row);
  return {
    row,
    set(next: string): void {
      value.textContent = next;
    },
  };
}

/**
 * Кнопки исхода и их готовность (SUMWOLF-89): primary и «В меню» ведут в один
 * слушатель, поэтому и готовность у них общая — setActionsReady включает ОБЕ.
 * Раньше включалась только primary: «В меню» оставалась навсегда заблокированной
 * — с исхода нельзя было выйти ни кликом, ни Esc.
 */
function outcomeActions(
  handlers: OutcomeHandlers,
  primaryLabel: string,
  footClass: string,
): {
  readonly foot: HTMLElement;
  readonly primary: HTMLButtonElement;
  setReady(ready: boolean): void;
  escape(): boolean;
} {
  const primary = outcomeButton(primaryLabel, 'sw-btn-primary', handlers, 'retry', 'confirm');
  const menu = outcomeButton('В меню', 'sw-btn-secondary', handlers, 'menu', 'click');
  const foot = el('div', footClass);
  foot.append(primary, menu);
  denyOnBlockedPointer(foot, () => primary, handlers.sounds);
  return {
    foot,
    primary,
    setReady(ready: boolean): void {
      primary.disabled = !ready;
      menu.disabled = !ready;
    },
    /** Esc — «назад», то есть в меню (§4.11): тот же слушатель, что у кнопки. */
    escape(): boolean {
      if (primary.disabled) return false; // слушателя нет: обе кнопки — «призраки»
      handlers.sounds.click();
      handlers.onAction('menu');
      return true;
    },
  };
}

/** Кнопка исхода: нажатие уходит в слушатель — ui Рейд не перезапускает. */
function outcomeButton(
  label: string,
  variant: string,
  handlers: OutcomeHandlers,
  action: OutcomeAction,
  sound: 'click' | 'confirm',
): HTMLButtonElement {
  const button = el('button', `sw-btn ${variant}`, label);
  button.type = 'button';
  button.disabled = true; // пока точка сборки не подтвердила обработку
  button.addEventListener('click', () => {
    handlers.sounds[sound]();
    handlers.onAction(action);
  });
  return button;
}

/** Класс последней строки: «—» без класса (контракт OutcomeData). */
function classLabelOf(cards: readonly ClassCard[], classId: string): string {
  if (classId === '') return '—';
  return cards.find((card) => card.id === classId)?.shortName ?? classId;
}

/** Время Рейда — «ММ:СС» из миллисекунд (целые, без накрутки: §5.2). */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
