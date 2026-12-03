/**
 * Экран «Сложность» (SUMWOLF-301, дизайн-документ 260 §3.6, РВ-3): отдельный
 * шаг сингл-маршрута «Одиночная игра» между выбором класса и брифингом —
 * menu → raidSelect → classSelect → difficulty → briefing. Каркас §4.13 на
 * общих панелях (тот же, что .sw-class/.sw-raids, никакого второго kit): H1
 * «Сложность» с лентой-разметкой, слева рейл четырёх строк-пресетов, справа
 * панель деталей §4.5 с превью-лицом. Список — `listbox` с roving tabindex:
 * ↑/↓ — выбор, Enter — подтверждение (§4.11), Esc — назад (уровень screens.ts).
 * hover/focus/выбранная — §4.5/§4.7, те же токены, что у строк Рейда и карточки
 * класса: hover — рамка g5 и имя g8 только на невыбранной, amber держится
 * строго за aria-selected.
 *
 * Данные пресетов — DIFFICULTY (data/stats.ts, [К] СЛ-1…СЛ-7/ЛП-1): экран
 * строит строки из словаря данных, ничего не дублирует (как карточки классов
 * читают stats.ts). Русские имена — строки ui (types.ts, SUMWOLF-260: «в UI —
 * только ими»): «Окраина», «Глубина», «Глубокая Пелена», «Затмение». Строка
 * описания — градациями к дефолту («Глубина» = 1:1, инвариант глоссария), не
 * числа: урон врагов словом, Таймер — форматом М:СС, который игрок увидит в
 * HUD; Деградация — раньше/позже старта.
 *
 * Превью-лицо (ЛП-1) — бюст выбранного класса со статичным слоем морока
 * ступени пресета (busts.morok, §2.11/§4.9.1 v1.5.10: фиолетовый, покрытие
 * 0/5/30/50 % — DIFFICULTY[d].previewStage 0/1/3/4). Слой статичен — фазы
 * шума и «пропуски» Деградации Таймера у ступени нет.
 *
 * Выбор хранит экранная машина (screens.ts → selectedDifficulty), она же —
 * сохранение в localStorage; экран только показывает и подтверждает.
 *
 * ЧАНК (ADR-0009 п. Е.7–Е.11): экран вне boot-набора — динамический импорт из
 * screens.ts; root — не `.sw-screen` (его несёт sync-оболочка точек сборки,
 * иначе состояние машины показывало класс дважды), каркас §4.13 — на оболочке,
 * эта вёрстка встаёт в неё через display: contents. Состояние выбора и
 * localStorage — sync в screens.ts; данные пресетов — здесь (entries, имена,
 * слова градаций), точка сборки экран не собирает.
 */
import { el } from './dom';
import { bustPreview } from './busts';
import { attachHoverSounds, type UiSounds } from './sounds';
import { DIFFICULTY } from '../sim/data/stats';
import { DIFFICULTY_DEFAULT, DIFFICULTY_ORDER, type DifficultyId } from '../sim/types';

/** Имена пресетов — имена собственные (types.ts, SUMWOLF-260; ui — строками). */
const NAMES: Readonly<Record<DifficultyId, string>> = {
  edge: 'Окраина',
  depth: 'Глубина',
  deep: 'Глубокая Пелена',
  eclipse: 'Затмение',
};

/**
 * Канон-фразы панели (дизайн-документ 260 §3.5, канон-опора ст. 1607/1643/1788):
 * что пресет значит, словами канона, не числами.
 */
const DESCRIPTIONS: Readonly<Record<DifficultyId, string>> = {
  edge: 'Окраина пузыря. Пелена редка, отметка держит дольше.',
  depth: 'Рейд в глубину пузыря. Обычная операция.',
  deep: 'Глубокая Пелена. Риски растут многократно.',
  eclipse: 'Пелена выходит из границ. Отметка на пределе.',
};

/** Урон врагов (СЛ-1) — градацией к дефолту: «Глубина» — «обычный». */
function damageWord(pct: number, base: number): string {
  if (pct < base) return 'ниже';
  if (pct === base) return 'обычный';
  return pct <= 125 ? 'выше' : 'сильно выше';
}

/** Старт Деградации «Шёпот» (СЛ-4) — градацией к дефолту: «Глубина» — «по Таймеру». */
function degradeWord(pct: number, base: number): string {
  if (pct < base) return 'позже';
  if (pct === base) return 'по Таймеру';
  return pct <= 30 ? 'раньше' : 'заметно раньше';
}

/** Таймер Рейда (СЛ-3) — формат М:СС ячейки «Таймер» HUD. */
function timerLabel(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Одна строка рейла с деталями панели — собрана из DIFFICULTY один раз. */
export interface DifficultyEntry {
  readonly id: DifficultyId;
  readonly name: string;
  /** Что меняет пресет — словами из данных: урон врагов, Таймер, Деградация. */
  readonly brief: string;
  /** Канон-фраза панели (дизайн 260 §3.5). */
  readonly desc: string;
  /** Таймер Рейда пресета, «М:СС» (СЛ-3). */
  readonly timer: string;
  /** Урон врагов — градацией к дефолту (СЛ-1). */
  readonly damage: string;
  /** Старт Деградации — градацией к дефолту (СЛ-4). */
  readonly degrade: string;
  /** Ступень морока превью-лица (ЛП-1): 0/1/3/4 — покрытие 0/5/30/50 %. */
  readonly previewStage: number;
}

/**
 * Строки четырёх пресетов по порядку DIFFICULTY_ORDER (глубина Пелены, types.ts:
 * «порядок — данные, по нему идёт рейл экрана „Сложность"»). База градаций —
 * дефолт («Глубина», инвариант 1:1): сравнение с ним, не константы 100/25 —
 * смена дефолта не рассинхронит слова.
 */
function buildEntries(): readonly DifficultyEntry[] {
  const base = DIFFICULTY[DIFFICULTY_DEFAULT];
  return DIFFICULTY_ORDER.map((id) => {
    const preset = DIFFICULTY[id]!;
    const damage = damageWord(preset.enemyDamagePct, base.enemyDamagePct);
    const degrade = degradeWord(preset.degradeStartPct, base.degradeStartPct);
    const timer = timerLabel(preset.raidSeconds);
    return {
      id,
      name: NAMES[id]!,
      brief: `Урон врагов ${damage}, Таймер ${timer}, Деградация ${degrade}`,
      desc: DESCRIPTIONS[id]!,
      timer,
      damage,
      degrade,
      previewStage: preset.previewStage,
    };
  });
}

/** Строки пресетов — один на процесс (данные статичны); живут с экраном. */
const DIFFICULTY_ENTRIES: readonly DifficultyEntry[] = buildEntries();

/** «N пресета/пресетов» — тег-счётчик полосы панели (§4.3), русское множественное. */
function presetCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'пресета'
      : mod10 === 1 && mod100 !== 11
        ? 'пресет'
        : 'пресетов';
  return `${count} ${word}`;
}

export interface DifficultySelectScreen {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface DifficultySelectDeps {
  /** Класс места 0 — бюст превью-лица (источник — экранная машина). */
  classId(): string;
  /** Индекс выбранной строки (источник — экранная машина, sync DIFFICULTY_ORDER). */
  selected(): number;
  select(index: number): void;
  /** «Подтвердить» → брифинг. */
  confirm(): void;
  /** «Назад» → выбор класса (и Esc — screens.ts). */
  back(): void;
  /** Звук выбора строки и подтверждения (SUMWOLF-12). */
  readonly sounds: UiSounds;
}

export function buildDifficultyScreen(deps: DifficultySelectDeps): DifficultySelectScreen {
  const root = el('div', 'sw-difficulty-view');
  attachHoverSounds(root, deps.sounds);

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Сложность'), el('div', 'sw-ribbon'));
  root.append(head);

  // ── Рейл пресетов: listbox с roving tabindex (§4.5) ──────────────────────
  const rail = el('div', 'sw-rail');
  rail.setAttribute('role', 'listbox');
  rail.setAttribute('aria-label', 'Сложность Рейда');

  DIFFICULTY_ENTRIES.forEach((entry, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'sw-diff-row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.setAttribute('aria-label', `${entry.name}. ${entry.brief}`);
    // Имя и строка эффекта — одно чтение словаря DIFFICULTY; порядок —
    // DIFFICULTY_ORDER (глубина Пелены), экран порядок не пересобирает.
    row.append(el('span', 'sw-diff-name', entry.name), el('span', 'sw-diff-brief', entry.brief));
    row.addEventListener('click', () => {
      deps.sounds.click(); // выбор строки — навигация, не подтверждение
      deps.select(index);
      sync();
    });
    rail.append(row);
  });

  // ↑/↓ — выбор, Enter — подтверждение, Esc — назад (уровень screens.ts).
  rail.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = Math.min(Math.max(deps.selected() + delta, 0), DIFFICULTY_ENTRIES.length - 1);
      deps.select(next);
      sync();
      rowAt(next)?.focus({ preventScroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      confirm();
    }
  });

  function rowAt(index: number): HTMLElement | null {
    return rail.children[index] as HTMLElement | null;
  }

  // ── Панель деталей (§4.5): превью-лицо + градации пресета ────────────────
  const panel = el('div', 'sw-detail sw-bevel-out');
  const detailHead = el('div', 'sw-detail-head');
  const detailTitle = el('h2', 'sw-h2 sw-detail-title', 'Сложность Рейда');
  const detailChip = el('span', 'sw-chip sw-chip-on-head', presetCountLabel(DIFFICULTY_ENTRIES.length));
  detailHead.append(detailTitle, detailChip);

  const detailBody = el('div', 'sw-detail-body');
  const portrait = el('div', 'sw-portrait');
  const info = el('div', 'sw-detail-info');
  const desc = el('p', 'sw-desc');
  desc.id = 'sw-diff-desc';
  rail.setAttribute('aria-describedby', 'sw-diff-desc');

  const meta = el('div', 'sw-diff-meta');
  const timerRow = metaRow('Таймер');
  const damageRow = metaRow('Урон врагов');
  const degradeRow = metaRow('Деградация');
  meta.append(timerRow.root, damageRow.root, degradeRow.root);
  info.append(desc, meta);
  detailBody.append(portrait, info);

  const confirmButton = el('button', 'sw-btn sw-btn-primary', 'Подтвердить');
  confirmButton.type = 'button';
  confirmButton.addEventListener('click', () => confirm());
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  const detailFoot = el('div', 'sw-detail-foot');
  detailFoot.append(confirmButton, backButton);

  panel.append(detailHead, detailBody, el('div', 'sw-sep'), detailFoot);

  // Сборка экрана — после инициализации панели: sync→renderDetail читает её
  // узлы (порядок исполнения важен, см. TDZ).
  const body = el('div', 'sw-class-body');
  body.append(rail, panel);
  root.append(body);

  /** roving tabindex + aria-selected по текущему выбору, перерисовка деталей. */
  function sync(): void {
    const selected = deps.selected();
    for (let index = 0; index < rail.children.length; index += 1) {
      const row = rowAt(index);
      if (row === null) continue;
      row.tabIndex = index === selected ? 0 : -1;
      row.setAttribute('aria-selected', index === selected ? 'true' : 'false');
    }
    renderDetail(DIFFICULTY_ENTRIES[selected] as DifficultyEntry);
  }

  /** Строка деталей §4.5: тег-подпись + значение (формой представления). */
  function metaRow(label: string): { root: HTMLElement; set(text: string): void } {
    const row = el('div', 'sw-meta');
    row.append(el('span', 'sw-tag', label));
    const value = el('span', 'sw-diff-value');
    row.append(value);
    return {
      root: row,
      set(text: string): void {
        value.textContent = text;
      },
    };
  }

  /** Детали пресета: канон-фраза, градации и превью-лицо выбранного класса. */
  function renderDetail(entry: DifficultyEntry): void {
    desc.textContent = entry.desc;
    timerRow.set(entry.timer);
    damageRow.set(entry.damage);
    degradeRow.set(entry.degrade);
    portrait.replaceChildren();
    const face = bustPreview(deps.classId(), entry.previewStage);
    if (face !== null) portrait.append(face); // среда без canvas — без растра
  }

  function confirm(): void {
    deps.sounds.confirm();
    deps.confirm();
  }

  return {
    root,
    onShow(): void {
      sync();
      // Фокус при входе — выбранная строка (как у raidSelect, §4.5).
      rowAt(deps.selected())?.focus({ preventScroll: true });
    },
  };
}
