/**
 * Стили DOM-оверлеев (DESIGN v1.2 §3.2, §4.1–4.8, §5.1).
 *
 * ПРАВИЛА ФАЙЛА
 *  - Ни одного hex: палитра «П-32» живёт в index.html (:root); здесь — только
 *    ссылки на семантические токены (--bg, --panel, --accent, --plasma…).
 *  - Шрифты DOM (§3.2) и токены моушна (§5.1) объявлены в скоупе .sumwolf-ui,
 *    чтобы не трогать index.html (владелец — architect).
 *  - border-radius: 0; тени без размытия; градиенты — только жёсткие стопы.
 */

const CSS = `
/* ── Скоуп: шрифты DOM (§3.2) и моушн (§5.1) ──────────────────────────── */
.sumwolf-ui {
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono",
    "DejaVu Sans Mono", monospace;
  --font-sans: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans",
    "Helvetica Neue", Arial, sans-serif;

  --t-press: 60ms; --t-fast: 120ms; --t-base: 180ms; --t-screen: 400ms;
  --t-blink: 530ms; --t-alarm: 200ms;
  --ease-step: steps(3, end);

  position: absolute;
  inset: 0;
  overflow: hidden;
  /* Родитель прозрачен (SUMWOLF-112, UI-01): непрозрачный фон задаёт каждый
     экран (.sw-screen), пауза — color-mix 60 %. Фон здесь затемнял бы не кадр,
     а чёрную подложку DOM — замороженный кадр Рейда под паузой пропадал
     (§4.10). */
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 16px;
  line-height: 26px;
  user-select: none;
}
.sumwolf-ui[hidden] { display: none; }
/* Атрибут hidden сильнее любого авторского display: экраны (.sw-menu,
   .sw-class, .sw-briefing, .sw-pause, .sw-outcome) и внутренние скрытые узлы
   (.sw-meta, .sw-controls) задают display классом и без !important перекрывают
   UA-правило [hidden] — экраны ложились стопкой (ревью SUMWOLF-8, CRITICAL). */
.sumwolf-ui [hidden] { display: none !important; }
.sumwolf-frame-wrap { position: relative; }

/* Плоскость вёрстки: точно бокс кадра (DS-01). Transform у оверлея нет —
   DOM живёт в реальных px кадра 320·k × 200·k, кегль §3.2 не искажается;
   компакт-вёрстка k ≤ 2 — блоком .sumwolf-ui--compact ниже. */
.sw-frame {
  position: absolute;
  inset: 0;
}

.sumwolf-ui * { box-sizing: border-box; margin: 0; padding: 0; }
/* Сброс кнопки — в :where() (нулевая специфичность): иначе (0,1,1) перебивает
   одиночные классы строк/кнопок (0,1,0) — .sw-diff-row/.sw-raid-row/.sw-card/
   .sw-btn-primary оставались без лица и рамки, hover невидим (арт-гейт 301). */
.sumwolf-ui :where(button) {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 0;
  cursor: pointer;
}

/* Кольцо фокуса — одно на всё (§4.11): g8 на тёмной подложке, 18.61:1. */
.sumwolf-ui :focus-visible {
  outline: 2px solid var(--ink-hi);
  outline-offset: 2px;
}

/* ── Типографика (§3.2) ────────────────────────────────────────────────── */
.sw-title,
.sw-h1,
.sw-h2,
.sw-label,
.sw-tag,
.sw-key,
.sw-nums {
  font-family: var(--font-mono);
  font-weight: 700;
  font-variant-numeric: tabular-nums lining-nums;
}
.sw-title {
  font-size: 48px;
  line-height: 52px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-hi);
  text-shadow: 4px 4px 0 var(--line);
}
.sw-h1 {
  font-size: 24px;
  line-height: 28px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-hi);
}
.sw-h2 {
  font-size: 18px;
  line-height: 24px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-hi);
}
.sw-label {
  font-size: 16px;
  line-height: 20px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.sw-tag {
  font-size: 14px;
  line-height: 18px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
.sw-body { font-size: 16px; line-height: 26px; color: var(--ink); }
.sw-help { font-size: 13px; line-height: 18px; color: var(--ink-soft); }
.sw-nums { font-size: 16px; line-height: 26px; color: var(--ink); }
/* Цифры итогов (§3.2): mono 32/36, 700, табличные, g8 — кульминация отчёта
   о Рейде (§4.10); строка «Класс» остаётся .sw-nums, чтобы имя помещалось. */
.sw-nums-lg {
  font-size: 32px;
  line-height: 36px;
  color: var(--ink-hi);
}
/* Крупное число-предупреждение (Таймер в брифинге, «00:00» провала): amber —
   тот же «свет», что тревога Таймера в HUD (§2.2). */
.sw-nums-warn {
  color: var(--warn);
}

/* ── Фаски (§4.2) ──────────────────────────────────────────────────────── */
.sw-bevel-out {
  background: var(--panel);
  border: 2px solid var(--bg);
  box-shadow: inset 2px 2px 0 var(--line-hi), inset -2px -2px 0 var(--line-lo);
}
.sw-bevel-in {
  background: var(--panel-well);
  border: 2px solid var(--bg);
  box-shadow: inset 2px 2px 0 var(--line-lo), inset -2px -2px 0 var(--line-hi);
}

/* Разделитель: 1 px g3 со светлой линией g4 под ней (§4.3). */
.sw-sep {
  height: 2px;
  background: linear-gradient(to bottom, var(--line) 0 1px, var(--line-hi) 1px 2px);
}

/* Лента-разметка (§4.4): 8 px, диагональные полосы amber/g0 шагом 12. */
.sw-ribbon {
  height: 8px;
  background: repeating-linear-gradient(135deg, var(--accent) 0 6px, var(--bg) 6px 12px);
}

/* Вход панели (§5.2): translateY 4px→0 и прозрачность за --t-base. */
@keyframes sw-enter {
  from { transform: translateY(4px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
.sw-enter { animation: sw-enter var(--t-base) var(--ease-step) both; }

/* ── Кнопки (§4.7): средняя 40 px, мин. ширина 96, поля 0 20 ──────────── */
.sw-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 96px;
  height: 40px;
  padding: 0 20px;
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  transition: background-color var(--t-fast) var(--ease-step),
    color var(--t-fast) var(--ease-step),
    box-shadow var(--t-fast) var(--ease-step);
}
.sw-btn:active { transform: translate(2px, 2px); }
.sw-btn-primary {
  background: var(--accent);
  color: var(--bg);
  box-shadow: inset 2px 2px 0 var(--amber-hi), inset -2px -2px 0 var(--rust3);
}
.sw-btn-secondary {
  background: var(--panel);
  color: var(--ink);
  box-shadow: inset 2px 2px 0 var(--line-hi), inset -2px -2px 0 var(--line-lo);
}
@media (hover: hover) {
  .sw-btn-primary:hover {
    background: var(--amber-hi);
    color: var(--bg);
    box-shadow: inset 2px 2px 0 var(--ink-hi), inset -2px -2px 0 var(--accent);
  }
  .sw-btn-secondary:hover {
    background: var(--panel-head);
    color: var(--ink-hi);
    box-shadow: inset 2px 2px 0 var(--ink-soft), inset -2px -2px 0 var(--line-lo);
  }
}
.sw-btn-primary:active {
  box-shadow: inset -2px -2px 0 var(--amber-hi), inset 2px 2px 0 var(--rust3);
}
.sw-btn-secondary:active {
  background: var(--panel-well);
  box-shadow: inset -2px -2px 0 var(--line-hi), inset 2px 2px 0 var(--line-lo);
}
/* Заблокированная — «призрак»: лицо без граней, текст g4 (§4.7). */
.sw-btn[disabled] {
  cursor: default;
  background: var(--panel);
  color: var(--ink-faint);
  box-shadow: none;
}

/* ── Тег роли (§4.8) и клавиша (§3.2) ─────────────────────────────────── */
.sw-chip {
  display: inline-block;
  padding: 2px 8px;
  border: 1px solid var(--line-hi);
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 18px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
.sw-chip-on-head { color: var(--g6); }
.sw-key {
  display: inline-block;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  background: var(--panel-well);
  border: 1px solid var(--line);
  box-shadow: inset 0 -2px 0 var(--line-lo);
  font-size: 13px;
  color: var(--ink-hi);
  text-align: center;
}
.sw-keys { display: inline-flex; align-items: center; gap: 4px; }

/* ── Экраны (§4.1): DOM-оверлей точно поверх кадра ────────────────────── */
.sw-screen {
  position: absolute;
  inset: 0;
  background: var(--bg);
}

/* ── Главное меню (§4.4) ───────────────────────────────────────────────── */
.sw-menu { display: flex; flex-direction: column; }

/* Спокойный дизер Пелены по краям: g0/pelena1/pelena2, ≤ 15 %, шаг 100 мс.
   Анимация — transform steps (§5.2), не background. */
.sw-dither {
  position: absolute;
  pointer-events: none;
}
.sw-dither i { position: absolute; display: block; }
.sw-dither-top,
.sw-dither-bottom { left: 0; right: 0; height: 16px; }
.sw-dither-left,
.sw-dither-right { top: 0; bottom: 0; width: 16px; }
.sw-dither-top { top: 0; animation: sw-shift-x 4s steps(40, end) infinite; }
.sw-dither-bottom { bottom: 0; animation: sw-shift-x 4s steps(40, end) infinite; }
.sw-dither-left { left: 0; animation: sw-shift-y 4s steps(40, end) infinite; }
.sw-dither-right { right: 0; animation: sw-shift-y 4s steps(40, end) infinite; }
.sw-dither-top i,
.sw-dither-bottom i { left: -80px; right: -80px; }
.sw-dither-top i:first-child {
  top: 0; height: 8px;
  background: repeating-linear-gradient(90deg, var(--pelena2) 0 2px, var(--bg) 2px 16px);
}
.sw-dither-top i:last-child {
  top: 8px; height: 8px;
  background: repeating-linear-gradient(90deg, var(--pelena1) 0 2px, var(--bg) 2px 20px);
}
.sw-dither-bottom i:first-child {
  bottom: 0; height: 8px;
  background: repeating-linear-gradient(90deg, var(--pelena2) 0 2px, var(--bg) 2px 16px);
}
.sw-dither-bottom i:last-child {
  bottom: 8px; height: 8px;
  background: repeating-linear-gradient(90deg, var(--pelena1) 0 2px, var(--bg) 2px 20px);
}
.sw-dither-left i,
.sw-dither-right i { top: -80px; bottom: -80px; }
.sw-dither-left i:first-child {
  left: 0; width: 8px;
  background: repeating-linear-gradient(180deg, var(--pelena2) 0 2px, var(--bg) 2px 16px);
}
.sw-dither-left i:last-child {
  left: 8px; width: 8px;
  background: repeating-linear-gradient(180deg, var(--pelena1) 0 2px, var(--bg) 2px 20px);
}
.sw-dither-right i:first-child {
  right: 0; width: 8px;
  background: repeating-linear-gradient(180deg, var(--pelena2) 0 2px, var(--bg) 2px 16px);
}
.sw-dither-right i:last-child {
  right: 8px; width: 8px;
  background: repeating-linear-gradient(180deg, var(--pelena1) 0 2px, var(--bg) 2px 20px);
}
@keyframes sw-shift-x {
  from { transform: translateX(0); }
  to { transform: translateX(80px); }
}
@keyframes sw-shift-y {
  from { transform: translateY(0); }
  to { transform: translateY(80px); }
}

.sw-menu-col {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  height: 100%;
  padding: 64px 0 0 64px;
}
.sw-menu-ribbon { width: 384px; margin-top: 24px; }
.sw-menu-tagline {
  margin-top: 16px;
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 18px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
.sw-menu-items {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 48px;
}
.sw-menu-item {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 56px;
  padding: 0 16px;
  font-family: var(--font-mono);
  font-size: 24px;
  line-height: 28px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  text-align: left;
  color: var(--ink);
  transition: color var(--t-fast) var(--ease-step);
}
.sw-cursor {
  position: relative;
  flex: none;
  width: 16px;
  height: 16px;
}
.sw-cursor::before,
.sw-cursor::after {
  content: '';
  position: absolute;
  clip-path: polygon(0 0, 100% 50%, 0 100%);
}
.sw-cursor::before { inset: 0; }
/* Контурный ▷: внутренний треугольник цвета фона пробивает заливку. */
.sw-cursor::after { inset: 4px 4px 4px 7px; background: var(--bg); display: none; }
@media (hover: hover) {
  .sw-menu-item:not(:disabled):hover { color: var(--ink-hi); }
  .sw-menu-item:not(:disabled):hover .sw-cursor::before { background: var(--ink-soft); }
  .sw-menu-item:not(:disabled):hover .sw-cursor::after { display: block; }
}
.sw-menu-item:focus-visible { color: var(--accent); }
.sw-menu-item:focus-visible .sw-cursor::before { background: var(--accent); }
/* Заблокированный пункт (нет поддержки полноэкранного режима, §4.7): «призрак»
   — текст g4, глифа нет; hover/focus недоступны вместе с кликом. Слот глифа
   остаётся (visibility, не display): без него подпись уезжает влево на 28 px. */
.sw-menu-item:disabled { color: var(--ink-faint); }
.sw-menu-item:disabled .sw-cursor { visibility: hidden; }
.sw-menu-version {
  margin-top: auto;
  padding: 24px 16px;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-soft);
}

/* Модалка «Об игре»: панель §4.3 на чёрном фоне. */
.sw-modal {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
}
.sw-modal[hidden] { display: none; }
.sw-panel { position: relative; }
.sw-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 40px;
  padding: 0 16px;
  background: var(--panel-head);
}
.sw-panel-body { padding: 24px; }
.sw-panel-foot {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 0 24px 24px;
}
.sw-about { width: 560px; }
.sw-about-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ── Выбор класса (§4.5): рейл 304 + панель деталей 592 при k = 3 ─────── */
/* .sw-lobby (SUMWOLF-151), .sw-netlobby (SUMWOLF-246, §4.13) и .sw-raids
   (ADR-0009 п. Е, SUMWOLF-272) делят раскладку рейла с выбором класса —
   один DOM-каркас §4.1: внешние поля 24 px (арт-гейт 272, MED-1: без общих
   полей панель ползёт в full-bleed, H1 прижимается к раме), тело тянется
   до низа кадра. */
.sw-class,
.sw-lobby,
.sw-netlobby,
.sw-raids,
.sw-difficulty {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 24px;
}
/* Вёрстка ленивых экранов (ADR-0009 п. Е.7–Е.11): класс видимости и каркас
   §4.13 несёт sync-оболочка (.sw-difficulty/.sw-netlobby), вёрстка экрана
   растворяется в ней — padding и поля не удваиваются. */
.sw-difficulty-view,
.sw-netlobby-view {
  display: contents;
}
.sw-class-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-class-body {
  display: flex;
  gap: 16px;
  flex: 1;
  min-height: 0;
}

/* ── Лобби отряда (SUMWOLF-151): рейл места 0 + панель «Отряд» ────────── */
/* Панель «Отряд»: полоса-заголовок g3, строки мест в углублениях (§4.3). */
.sw-squad {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.sw-squad-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow: hidden;
}
/* Строка места: место и игрок — слева, класс с подсказкой ввода — стеком
   справа от них. Признак состояния кроме цвета — планка готовости (§1.3). */
.sw-seat {
  position: relative;
  display: grid;
  grid-template-columns: 104px 80px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 6px 12px;
}
.sw-seat-id {
  color: var(--ink-hi);
  white-space: nowrap;
}
.sw-seat-player { white-space: nowrap; }
.sw-seat-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.sw-seat-class {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink);
}
/* Свободное место: класс-заглушка «—» тусклый, подсказка зовёт нажать A. */
.sw-seat--free .sw-seat-class { color: var(--ink-faint); }
/* Готов: планка 4 px amber слева, класс янтарём — как выбранная карточка. */
.sw-seat--ready::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--accent);
}
.sw-seat--ready .sw-seat-class { color: var(--accent); }
/* Подсказка статуса и кнопки: подсказка слева, действия справа (§4.3).
   Подсказка занимает остаток ширины и не отжимает кнопки. */
.sw-squad-hint {
  flex: 1 1 auto;
  min-width: 0;
  align-self: center;
  text-align: left;
}

/* ── Сетевое лобби (SUMWOLF-246, §4.13): поля, код, строки мест ─────────── */
/* Сетевые модификаторы задают только раскладку полей, кода и строк мест;
   второй kit кнопок, новые цвета и «сетевые» свечения запрещены (§4.13).
   Код и адрес набираются системным --font-mono, растровый «М-8» не имитируется. */

/* Переключатели режима (§4.13.1): средние вторичные, активная — лицо g3 и
   планка 4 px amber слева; НЕ вторая основная кнопка подвала. Состояние —
   aria-pressed, как у тегов настроек (§4.4). */
.sw-net-modes {
  display: flex;
  gap: 8px;
}
.sw-net-mode[aria-pressed='true'] {
  background: var(--panel-head);
  color: var(--accent);
  box-shadow: inset 4px 0 0 var(--accent);
}
@media (hover: hover) {
  .sw-net-mode[aria-pressed='true']:hover {
    background: var(--panel-head);
    color: var(--accent);
    box-shadow: inset 4px 0 0 var(--accent);
  }
}

/* Поля формы: подпись над контролем, шаг 4 (§4.3 — тело панели 16 px). */
.sw-net-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-net-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* Текстовое поле (§4.13.1): 40 px, bevel-in, mono 13/18 g7, поля 0 12,
   user-select: text. hover — рамка g5; focus-visible — общее кольцо §4.11;
   заблокированное — лицо g2, текст g4, без граней. */
.sw-input {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  background: var(--panel-well);
  border: 2px solid var(--bg);
  box-shadow: inset 2px 2px 0 var(--line-lo), inset -2px -2px 0 var(--line-hi);
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 18px;
  font-weight: 700;
  color: var(--ink);
  user-select: text;
  transition: border-color var(--t-fast) var(--ease-step),
    background-color var(--t-fast) var(--ease-step);
}
@media (hover: hover) {
  .sw-input:not(:disabled):hover { border-color: var(--ink-soft); }
}
.sw-input:disabled {
  background: var(--panel);
  color: var(--ink-faint);
  box-shadow: none;
}
/* Код комнаты: mono 24/28, 700, капс, g8, табличные цифры (§4.13.1). */
.sw-input--code {
  font-size: 24px;
  line-height: 28px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-hi);
  font-variant-numeric: tabular-nums lining-nums;
}
/* Справочная строка вместо поля в production (§4.13.1): смена релея —
   настройка сборки, не скрытый dev-контрол в DOM. */
.sw-net-relay-note { padding: 8px 0; }

/* Число мест (§4.13.1): компактный сегментированный набор — исключение из
   минимальной ширины 96: четыре ячейки 40×40 с шагом 8, mono 16, табличные.
   Выбранное — лицо g3, планка 4 px amber слева и текст amber (§4.13.1). */
.sw-net-segs {
  display: flex;
  gap: 8px;
}
.sw-net-num {
  min-width: 0;
  width: 40px;
  flex: none;
  padding: 0;
  font-variant-numeric: tabular-nums lining-nums;
}
.sw-net-num[aria-pressed='true'],
.sw-net-num[aria-pressed='true']:hover {
  background: var(--panel-head);
  color: var(--accent);
  box-shadow: inset 4px 0 0 var(--accent);
}
/* Селектор Рейда (ADR-0009 п. Е.5, SUMWOLF-272): тот же сегментированный
   вид, что у числа мест, но кнопки-строки с именами Рейдов — ширина по
   содержимому, длинные имена переносят набор на новую строку. Вид выбранной —
   как у числа мест: лицо g3, планка 4 px amber слева, текст amber. */
.sw-net-raids {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.sw-net-raid { min-width: 0; }
.sw-net-raid[aria-pressed='true'],
.sw-net-raid[aria-pressed='true']:hover {
  background: var(--panel-head);
  color: var(--accent);
  box-shadow: inset 4px 0 0 var(--accent);
}
/* Селектор Сложности Хоста (SUMWOLF-300 Ф4, v4 StartMsg.difficulty): тот же
   сегментированный вид §4.13.1, что у Рейда и числа мест, — кнопки-строки с
   именами пресетов, перенос набора по ширине; выбранная — лицо g3, планка
   4 px amber слева, текст amber. Токены те же, новых нет. */
.sw-net-diffs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.sw-net-diff { min-width: 0; }
.sw-net-diff[aria-pressed='true'],
.sw-net-diff[aria-pressed='true']:hover {
  background: var(--panel-head);
  color: var(--accent);
  box-shadow: inset 4px 0 0 var(--accent);
}

/* Код в комнате (§4.13.1): углубление, mono 32/36 700 капс g8, разрядка
   +0.08em, user-select: text; рядом — малая вторичная кнопка 32 px. */
.sw-net-code-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
}
.sw-net-code-well {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  padding: 4px 16px;
}
.sw-net-code {
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 32px;
  line-height: 36px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-hi);
  font-variant-numeric: tabular-nums lining-nums;
  user-select: text;
}
.sw-net-copy {
  height: 32px;
  min-width: 0;
  padding: 0 12px;
  font-size: 13px;
  line-height: 18px;
}
.sw-net-copy--done { color: var(--success); }

/* Строки мест комнаты (§4.13.2): лицо бюста 32×32, «Место N», «Игрок N+1»,
   класс и статус. Бюст — общий растр rail(classId) 24×24 в масштабе 1×,
   image-rendering: pixelated; вторая миниатюра не создаётся. */
.sw-net-seats {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-net-seat {
  grid-template-columns: 32px 96px 104px minmax(0, 1fr);
  min-height: 48px;
}
.sw-net-face {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  background: var(--panel-well);
  border: 1px solid var(--line);
}
.sw-net-face .sw-bust { width: 24px; height: 24px; }
.sw-net-face-empty {
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  color: var(--ink-faint);
}
.sw-net-player {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.sw-net-you { color: var(--accent); }
.sw-net-guest-note { padding: 0 2px; }
/* Справка гостя о Рейде (ADR-0009 п. Д.3): «Рейд выбирает хост» — тот же
   нейтральный тон, что у «Состав подтверждает хост» (§4.13.2). */
.sw-net-raid-note { padding: 0 2px; }
/* Справка гостя о Сложности (SUMWOLF-300 Ф4): «Сложность выбирает хост» —
   тот же нейтральный тон, что у двух справок выше (§4.13.2). */
.sw-net-diff-note { padding: 0 2px; }

/* Строка состояния лобби (§4.13.2): sans 13/18, максимум две строки; текст
   важнее цвета — обычное g5, ожидание amber, терминальный отказ pelena4
   и role="alert". Многоточие статично: спиннера и мигания нет. */
.sw-net-status {
  max-height: 36px;
  overflow: hidden;
}
.sw-net-status--wait { color: var(--accent); }
.sw-net-status--error { color: var(--danger); }
.sw-net-waiting { flex: none; color: var(--accent); }

/* Рейл заблокирован после create/join (§4.13.1): выбранная карточка — обычный
   вид, остальные — «призрак» §4.7 (текст g4); портрет остаётся силуэтом. */
.sw-card--ghost .sw-card-name,
.sw-card--ghost .sw-card-role { color: var(--ink-faint); }
@media (hover: hover) {
  .sw-card--ghost:hover { border-color: var(--line); }
  .sw-card--ghost:hover .sw-card-name { color: var(--ink-faint); }
}

/* Нота паузы (§4.10, сеть): sans 13/18 g5, поля 0 24 8, до двух строк,
   aria-live="polite" (атрибут в pause-screen.ts). */
.sw-pause-note {
  max-height: 36px;
  overflow: hidden;
  padding: 0 24px 8px;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-soft);
}

.sw-rail {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 304px;
  flex: none;
}
/* Карточка — строка рейла 304×64 (§4.5). */
.sw-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 64px;
  flex: none;
  padding: 0 12px 0 8px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-top-color: var(--line-hi);
  text-align: left;
  transition: border-color var(--t-fast) var(--ease-step),
    background-color var(--t-fast) var(--ease-step),
    box-shadow var(--t-fast) var(--ease-step);
}
.sw-card-face {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: none;
  background: var(--panel-well);
  border: 1px solid var(--line);
}
.sw-card-text {
  display: block;
  min-width: 0;
}
.sw-card-name {
  display: block;
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink);
  transition: color var(--t-fast) var(--ease-step);
}
.sw-card-role {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-soft);
  transition: color var(--t-fast) var(--ease-step);
}
/* Роль карточки в двух формах (UI-07): полная — обычная вёрстка, краткая —
   компакт (DS-01). aria-label карточки всегда читает полную роль. */
.sw-card-role-short { display: none; }
.sumwolf-ui--compact .sw-card-role-full { display: none; }
.sumwolf-ui--compact .sw-card-role-short { display: block; }
@media (hover: hover) {
  .sw-card:hover { border-color: var(--ink-soft); }
  .sw-card:hover .sw-card-name { color: var(--ink-hi); }
}
/* Выбранная: лицо g3, планка 4 px amber слева, рамка 2 px amber. */
.sw-card[aria-selected='true'] {
  background: var(--panel-head);
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.sw-card[aria-selected='true']::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--accent);
}
.sw-card[aria-selected='true'] .sw-card-name { color: var(--accent); }
.sw-card[aria-selected='true'] .sw-card-role { color: var(--ink); }

/* Бюст класса — растер атласа (src/assets/busts.ts) в canvas (SUMWOLF-114,
   UI-04/HUD-01; §2.6): атрибуты canvas — тексели (24×24 рейл, 24×30 детали),
   размер на экране задаёт поверхность ЦЕЛЫМ масштабом — рейл 2× (§4.5),
   панель деталей 4×; image-rendering: pixelated держит честный пиксель.
   Выбранная карточка бюст не перекрашивает: класс = силуэт, не цвет (§1.3). */
.sw-bust {
  display: block;
  image-rendering: pixelated;
}
.sw-card-face .sw-bust { width: 48px; height: 48px; }
.sw-portrait .sw-bust { width: 96px; height: 120px; }

/* Панель деталей (§4.5): bevel-out, полоса-заголовок g3 40 px, тело 24 px. */
.sw-detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.sw-detail-head {
  display: flex;
  align-items: center;
  gap: 16px;
  height: 40px;
  flex: none;
  padding: 0 16px;
  background: var(--panel-head);
}
.sw-detail-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sw-detail-body {
  display: flex;
  gap: 24px;
  flex: 1;
  min-height: 0;
  padding: 24px;
}
/* Портрет деталей (§4.5): бюст 24×30 в масштабе 4× = 96×120, рамка 1 px g4
   поверх — 98×122 (box-sizing: border-box). */
.sw-portrait {
  display: grid;
  place-items: center;
  width: 98px;
  height: 122px;
  flex: none;
  background: var(--panel-well);
  border: 1px solid var(--line-hi);
}
.sw-detail-info {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
  min-width: 0;
}
.sw-desc {
  max-width: 56ch;
  font-size: 16px;
  line-height: 26px;
  color: var(--ink);
}
.sw-meters {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-meter {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sw-meter .sw-tag { flex: none; }
.sw-segs {
  display: flex;
  gap: 8px;
}
.sw-seg {
  width: 40px;
  height: 12px;
  background: var(--panel-well);
  border: 1px solid var(--line);
}
.sw-seg.on { background: var(--accent); }
.sw-meter-word {
  font-size: 14px;
  line-height: 18px;
  color: var(--ink);
}
.sw-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sw-schemes {
  display: flex;
  gap: 8px;
}
.sw-scheme {
  display: grid;
  place-items: center;
  width: 96px;
  height: 28px;
  border: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 18px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-soft);
}
/* Активная Схема: рамка 2 px plasma2, текст plasma2 — только у Оператора. */
.sw-scheme.on {
  border: 2px solid var(--plasma);
  color: var(--plasma);
}
.sw-detail-foot {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 16px 24px;
  flex: none;
}

/* ── Брифинг (§4.6) ────────────────────────────────────────────────────── */
.sw-briefing {
  display: grid;
  place-items: center;
}
.sw-briefing-panel { width: 720px; }
.sw-brief-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  /* 16 px (§4.1): строка «Рейд» (SUMWOLF-272) сделала шесть строк — с полями
     24 панель перерастала кадр 600 px на 23 px (замер SUMWOLF-300, бисекция —
     6a7fb3a); 16 держит панель в кадре 962×602 целиком. */
  padding: 16px;
}
.sw-row {
  display: flex;
  align-items: baseline;
  gap: 16px;
  /* 2px: шесть строк брифинга + таблица управления + кнопки в кадре 600 px
     целиком (SUMWOLF-99/115; шестая строка «Рейд» — SUMWOLF-272, пересжатие —
     SUMWOLF-300). */
  padding: 2px 0;
}
.sw-row-center { align-items: center; }
.sw-row + .sw-row {
  border-top: 1px solid var(--line);
  box-shadow: inset 0 1px 0 var(--line-hi);
}
.sw-row-label { width: 224px; flex: none; }
.sw-row-value {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  line-height: 26px;
  color: var(--ink);
  font-variant-numeric: tabular-nums lining-nums;
}
.sw-row-note {
  display: block;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-soft);
}
.sw-row-main {
  display: block;
  font-size: 16px;
  line-height: 26px;
  color: var(--ink);
}
.sw-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}

/* Схема маршрута (SUMWOLF-115, ревью UI-08): Точка входа → Кукловод → Точка
   эвакуации. Три узла линией, токены §2.8: шевроны входа misp2, глаз
   Кукловода pelena4 на pelena3, стрела открытой Точки signal. Линия —
   пунктир g4 (§4.2). Это не карта Рейда: маршрут читается тремя узлами,
   планировка и секреты не раскрываются. */
.sw-route {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.sw-route-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.sw-route-mark {
  position: relative;
  width: 28px;
  height: 28px;
  flex: none;
  background: var(--panel-well);
  border: 1px solid var(--line);
}
.sw-route-label { white-space: nowrap; }
.sw-route-link {
  flex: 1;
  min-width: 24px;
  height: 2px;
  margin-top: 13px; /* центр знака 28 px */
  background: repeating-linear-gradient(90deg, var(--line-hi) 0 2px, transparent 2px 6px);
}
/* Точка входа: два шеврона остриём вниз, misp2 (§2.8). */
.sw-route-entry::before,
.sw-route-entry::after {
  content: '';
  position: absolute;
  left: 6px;
  width: 14px;
  height: 6px;
  background: var(--info);
  clip-path: polygon(0 0, 50% 60%, 100% 0, 100% 40%, 50% 100%, 0 40%);
}
.sw-route-entry::before { top: 6px; }
.sw-route-entry::after { top: 16px; }
/* Кукловод: глаз — живое ядро pelena4 на обрастании pelena3 (§2.6). */
.sw-route-eye::before {
  content: '';
  position: absolute;
  inset: 4px;
  background: var(--danger-fill);
}
.sw-route-eye::after {
  content: '';
  position: absolute;
  left: 8px;
  top: 10px;
  width: 12px;
  height: 8px;
  background: var(--danger);
}
/* Точка эвакуации: стрела вверх, signal — «путь свободен» (§2.1, §2.8). */
.sw-route-exit::before {
  content: '';
  position: absolute;
  left: 7px;
  top: 6px;
  width: 14px;
  height: 16px;
  background: var(--success);
  clip-path: polygon(50% 0, 100% 42%, 72% 42%, 72% 100%, 28% 100%, 28% 42%, 0 42%);
}
.sw-controls-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.sw-controls-row .sw-keys { width: 176px; flex: none; }
/* Компактная таблица брифинга (§4.6): 10 строк в 2 колонки (5+5), чтобы панель
   влезала в кадр 600 px целиком, без скролла (SUMWOLF-99, V — SUMWOLF-120).
   Колонки заданы явно — авто-плейсмент с одним якорем не справится. col 1 —
   движение/поворот/Наклон/огонь/действие (строки 1–5), col 2 — пауза и
   экран/ствол/способность/Схема/слоты (строки 6–10; Наклон взгляда —
   SUMWOLF-300, «во весь экран» переехала в строку Esc — controls.ts).
   Пауза использует .sw-controls без модификатора.
   Самая широкая строка 311 px < трека 328 px — подписи в одну строку. */
.sw-controls--cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: repeat(5, auto);
  grid-auto-flow: column;
  column-gap: 16px;
  align-content: start;
}
.sw-controls--cols .sw-controls-row:nth-child(n + 6) { grid-column: 2; }
.sw-controls--cols .sw-controls-row { gap: 8px; }
.sw-controls--cols .sw-controls-row .sw-keys { width: 112px; }
/* Строка Наклона взгляда (SUMWOLF-300): «PgUp PgDn Home» шире стандарта —
   ключник 176 px (как в полноширинной таблице паузы; без него флекс сжимает
   кейкапы, глифы вылезают за кромки). Подпись остаётся в треке:
   176 + 8 + «— наклон взгляда» ≈ 291 px < 328 px. */
.sw-controls--cols .sw-controls-row .sw-keys--wide { width: 176px; }
/* Плашка-заглушка: полоса g1, маркер ▪ формой, не цветом (§4.8). */
.sw-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--panel-well);
  border: 1px solid var(--line);
  font-size: 13px;
  line-height: 18px;
  color: var(--info);
}
.sw-notice::before {
  content: '';
  flex: none;
  width: 4px;
  height: 4px;
  background: var(--warn);
}
/* Отказ сборки ленивого экрана в оболочке (SUMWOLF-334): тон строки состояния
   §4.13.2 — danger/pelena4, role="alert". Цвет — единственное отличие: маркер ▪
   остаётся формой, не цветом (§4.8). */
.sw-notice--error { color: var(--danger); }
/* Подсказка выхода под строкой отказа оболочки (SUMWOLF-334): Esc ведёт назад,
   повтор — механикой промиса при новом показе. Стиля у класса нет — кегль и
   цвет даёт .sw-help; отступ 8 px несёт зазор оболочки (gap: 8px у
   .sw-netlobby/.sw-difficulty, §4.13.2 v1.5.26): прежний margin-top давал
   фактические 16 px между строкой отказа и подсказкой. */
.sw-brief-foot {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  /* Нижнее поле 16 (было 24): строка «Рейд» (SUMWOLF-272) перелила панель за
     кадр 600 px — кнопки уезжали за кромку (замер SUMWOLF-300). */
  padding: 0 24px 16px;
}
/* Строка сборки Рейда на брифинге (ADR-0009 п. Е.3, SUMWOLF-272): слева в
   подвале (остаток ширины), тон — как строка состояния лобби §4.13.2:
   ожидание amber, отказ pelena4 и role="alert". Спиннера и мигания нет. */
.sw-brief-status {
  flex: 1 1 auto;
  min-width: 0;
  align-self: center;
  text-align: left;
  max-height: 36px;
  overflow: hidden;
}
.sw-brief-status--wait { color: var(--accent); }
.sw-brief-status--error { color: var(--danger); }

/* ── Выбор Рейда (ADR-0009 п. Е, SUMWOLF-272): список Рейдов ───────────── */
/* Панель и подвал — каркас выбора класса (.sw-detail/.sw-detail-foot); свои
   только строки списка: имя mono 16 капс + подзаголовок sans 13/18 (brief из
   RAID_META). Состояния — §4.5/§4.7, те же токены, что у карточки класса:
   hover — рамка g5; выбранная — лицо g3, планка 4 px amber слева, рамка amber. */
.sw-raids-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow: hidden;
}
/* Строки списков Рейда и «Сложности» (SUMWOLF-301, РВ-3) — одна форма. */
.sw-raid-row,
.sw-diff-row {
  position: relative;
  display: block;
  width: 100%;
  padding: 6px 12px 6px 16px;
  text-align: left;
  background: var(--panel);
  border: 1px solid var(--line);
  border-top-color: var(--line-hi);
  transition: border-color var(--t-fast) var(--ease-step),
    background-color var(--t-fast) var(--ease-step),
    box-shadow var(--t-fast) var(--ease-step);
}
.sw-raid-name,
.sw-diff-name {
  display: block;
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink);
  transition: color var(--t-fast) var(--ease-step);
}
.sw-raid-brief,
.sw-diff-brief {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-soft);
  transition: color var(--t-fast) var(--ease-step);
}
/* Hover и selected раздельны (§4.5; арт-гейт 272, MED-2): наведение — только
   рамка 1 px g5 и имя g8, лицо и планку не трогает; на выбранной строке hover
   не действует вовсе — amber держится строго за aria-selected. Фокус курсором
   не двигается: roving tabindex следует только клавиатуре и клику. */
@media (hover: hover) {
  .sw-raid-row:not([aria-selected='true']):hover,
  .sw-diff-row:not([aria-selected='true']):hover { border-color: var(--ink-soft); }
  .sw-raid-row:not([aria-selected='true']):hover .sw-raid-name,
  .sw-diff-row:not([aria-selected='true']):hover .sw-diff-name { color: var(--ink-hi); }
}
.sw-raid-row[aria-selected='true'],
.sw-diff-row[aria-selected='true'] {
  background: var(--panel-head);
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.sw-raid-row[aria-selected='true']::before,
.sw-diff-row[aria-selected='true']::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--accent);
}
.sw-raid-row[aria-selected='true'] .sw-raid-name,
.sw-diff-row[aria-selected='true'] .sw-diff-name { color: var(--accent); }
.sw-raid-row[aria-selected='true'] .sw-raid-brief,
.sw-diff-row[aria-selected='true'] .sw-diff-brief { color: var(--ink); }
.sumwolf-ui--compact .sw-raids-list { padding: 8px 16px; gap: 4px; }
.sumwolf-ui--compact .sw-raid-row,
.sumwolf-ui--compact .sw-diff-row { padding: 4px 8px 4px 12px; }

/* ── «Сложность» (SUMWOLF-301): детали пресета — строки градаций (Таймер,
   урон врагов, Деградация) в форме строки метра §4.5; каркас, рейл и панель —
   общие с .sw-class/.sw-raids; превью-лицо — .sw-portrait деталей класса. */
.sw-diff-meta {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-diff-meta .sw-meta { align-items: center; gap: 8px; }
.sw-diff-meta .sw-tag { flex: none; }
.sw-diff-value { font-size: 16px; line-height: 26px; color: var(--ink); }

/* ── Пауза (§4.10): кадр затемнён --bg на 60 %, панель по центру ───────── */
/* Прозрачность --bg — единственное разрешённое затемнение DOM (§2.4 п. 4). */
.sw-pause {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
}
.sw-pause-panel { width: 440px; }
/* Нижние 8 (было 16): панель с открытым списком управления (10 строк,
   SUMWOLF-120) должна умещаться в кадр 600 px целиком, без скролла. */
.sw-pause-body { padding: 8px 0 8px; }
.sw-pause-items { display: flex; flex-direction: column; }
/* Пункты паузы 48 (§4.7 «большая», не 56 из §4.4): пять пунктов —
   «Продолжить», «Управление», «Звук: вкл/выкл», «Во весь экран», «В главное
   меню» (SUMWOLF-120) — с открытым списком управления дают панель 601 px;
   48 px возвращает её в кадр 600 (ревью v0.1.1, фикс переполнения). */
.sw-pause-items .sw-menu-item { height: 48px; padding-left: 24px; }
/* Список управления в паузе — тот же, что в брифинге (controls.ts), в одну
   колонку (панель 440 px, двух колонок не хватает по ширине). Шаг строк 3 px
   (было 4): 10 строк с шагом 8 не влезают в кадр вовсе, с шагом 4 панель
   601 px — 3 px доводит её до 592 (SUMWOLF-120, ревью v0.1.1). */
.sw-pause-controls {
  margin-top: 8px;
  padding: 8px 24px 8px;
  gap: 3px;
  border-top: 1px solid var(--line);
  box-shadow: inset 0 1px 0 var(--line-hi);
}

/* ── Исходы Рейда (§4.10): смерть, провал, итоги; драматургия — SUMWOLF-115 ─ */
.sw-outcome { display: grid; place-items: center; }
.sw-outcome-col {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
  padding: 32px;
}
/* H1 экранов смерти и провала — pelena4 (§4.10). */
.sw-outcome-title { color: var(--danger); }
.sw-outcome-rows { width: 360px; margin-top: 8px; }
.sw-outcome-foot { display: flex; gap: 12px; margin-top: 8px; }

/* Смерть: последний кадр Рейда под затемнением 70 % — тот же разрешённый
   приём color-mix, что у паузы (§2.4 п. 4); ревью UI-05: экран смерти должен
   показывать Рейд, а не глухое чёрное поле. */
.sw-death { background: color-mix(in srgb, var(--bg) 70%, transparent); }
/* Вуаль перехода смерти (SUMWOLF-105, §5.4): лицо — то же затемнение 70 %,
   что у экрана смерти (§2.4 п. 4), ступени гашения поднимают её opacity
   1/3 → 2/3 → 1 — stepDeathVeil в screens.ts, по тикам точки сборки
   (OutcomeData.deathAgeTicks; своих часов у ui нет). В конце вуаль сменяется
   экраном смерти: цвет и кадр под ними совпадают бит в бит — скачка нет.
   Живёт в frame-wrap между кадром и оверлеем экранов, сам экраны не
   перекрывает. */
.sw-death-veil {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--bg) 70%, transparent);
  opacity: 0;
  pointer-events: none;
}
.sw-death-cause { display: flex; align-items: baseline; gap: 12px; }
.sw-death-cause-value {
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-hi);
}

/* Провал — отчёт МИСП о последнем пакете телеметрии (эталон
   dev-report/sumwolf111-hero/fail.html): шапка МИСП над панелью, причина
   «00:00» — главная ячейка в углублении, строки итогов, обрыв «Сигнала
   оперативника» ступенями (signature-момент), кнопки. */
.sw-outcome-meta {
  position: absolute;
  left: 40px;
  right: 40px;
  top: 24px;
  display: flex;
  justify-content: space-between;
}
.sw-outcome-meta-item { color: var(--info); }
.sw-outcome-meta-closed { color: var(--danger); }
.sw-fail-report { width: 720px; }
.sw-fail-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px 24px;
}
.sw-fail-cause {
  display: grid;
  grid-template-columns: 216px 1fr;
  gap: 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
  box-shadow: 0 1px 0 var(--line-hi);
}
.sw-fail-well {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 16px;
}
.sw-fail-well-label {
  font-size: 13px;
  line-height: 18px;
  color: var(--danger);
}
.sw-fail-time {
  letter-spacing: 0.06em;
  color: var(--danger);
}
.sw-fail-explain {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-self: center;
}
.sw-fail-rows { width: 100%; }
.sw-fail-signal {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px;
  background: var(--panel-well);
  border-left: 4px solid var(--danger-fill);
}
.sw-fail-signal-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
}
.sw-fail-signal-state {
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 18px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--danger);
}
/* Пакет данных: 24 ячейки, каждая третья светлее (g8); обрыв — ступенями в
   чёрно-багровое Пеленой (pelena1/pelena2), темп ведёт outcome-screen. */
.sw-fail-bits {
  display: grid;
  grid-template-columns: repeat(24, 1fr);
  gap: 4px;
  height: 12px;
}
.sw-fail-bits i { display: block; background: var(--info); }
.sw-fail-bits i:nth-child(3n) { background: var(--ink-hi); }
.sw-fail-bits i.lost { background: var(--pelena1); }
.sw-fail-bits i.lost:nth-child(3n) { background: var(--pelena2); }

/* Статичный дизер Пелены по краям — признак провала (§4.10). */
.sw-dither-static,
.sw-dither-static i { animation: none; }

/* «Отчёт о Рейде»: панель с H1 в полосе g3, строки с пунктиром (§4.10). */
.sw-report { width: 560px; }
.sw-report-body {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.sw-report-rows { display: flex; flex-direction: column; }
.sw-report-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 0;
}
.sw-report-row + .sw-report-row {
  border-top: 1px solid var(--line);
  box-shadow: inset 0 1px 0 var(--line-hi);
}
.sw-report-label { width: 160px; flex: none; color: var(--ink-soft); }
/* Пунктир g4 между подписью и значением: жёсткие стопы, без размытия (§4.2). */
.sw-report-leader {
  flex: 1;
  height: 1px;
  align-self: center;
  background: repeating-linear-gradient(90deg, var(--line-hi) 0 2px, transparent 2px 6px);
}
.sw-report-value { flex: none; color: var(--ink-hi); }

/* Строки исхода по игрокам (SUMWOLF-221, ADR-0007 п. 9): та же сетка строк
   отчёта (§4.10) в том же dl, что общие строки Отряда, — подпись «Игрок N»
   слева, пунктир, составное значение «класс · Убито N · статус» справа.
   Статус читается из текста, цвет — токен по смыслу (§1.3): погиб — danger,
   эвакуирован — success, потерян при провале — warn. */
.sw-squad-value {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
  white-space: nowrap;
}
.sw-squad-status--dead { color: var(--danger); }
.sw-squad-status--evacuated { color: var(--success); }
.sw-squad-status--lost { color: var(--warn); }
/* Кооп: строки игроков шире канонических 360 экрана смерти — класс, счёт и
   статус («Штурмовик · Убито 47 · Эвакуирован») в 360 не помещаются. Правило
   точечное: у провала и итогов dl тянется на ширину панели. */
.sw-outcome-rows.sw-rows--squad { width: 520px; }
/* Компакт (k = 2, кадр 640): то же 520 — поля колонки 16 × 2 + 520 = 552 < 640.
   Сингл остаётся 320 (правило выше). */
.sumwolf-ui--compact .sw-outcome-rows.sw-rows--squad { width: 520px; }

/* Штамп «Рейд выполнен»: двойная рамка 3 px и 1 px signal, текст 18 капс
   signal; осевой, без поворота (§4.10). По центру тела отчёта — вердикт
   завершает чтение цифр (кульминация, ревью UI-05). */
.sw-stamp {
  align-self: center;
  padding: 8px 20px;
  border: 3px solid var(--success);
  box-shadow: 0 0 0 3px var(--bg), 0 0 0 4px var(--success);
  font-family: var(--font-mono);
  font-size: 18px;
  line-height: 24px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--success);
}

/* ── Компакт-вёрстка k ≤ 2 (DS-01, ревью SUMWOLF-111 §2.2) ────────────── */
/*
   Кадр 640×400 (k = 2) — минимум канона §4.1 (k ∈ [2; 5]). Макет 960×600
   (k = 3) в него не помещается, а масштабировать DOM дробным transform
   запрещено: кегль 16 px даёт 10,67 px и ломает минимум §3.2 (13 px), целый
   scale не переводит 960 в 640. Поэтому компакт — те же компоненты в
   собственных размерах: тело 13 px, карточки 40 px, отступы кратны 4,
   краткие роли, кегль нигде не ниже 13 px. Включение класса — screens.ts
   (fit, live по ResizeObserver кадра).
*/
.sumwolf-ui--compact .sw-body { font-size: 13px; line-height: 18px; }
.sumwolf-ui--compact .sw-desc {
  max-width: none;
  font-size: 13px;
  line-height: 18px;
}

/* Меню: пункты — надпись 16/20 (§3.2), высота строки 40; отступы 32/16. */
.sumwolf-ui--compact .sw-menu-col { padding: 32px 0 0 32px; }
.sumwolf-ui--compact .sw-menu-ribbon { width: 240px; margin-top: 16px; }
.sumwolf-ui--compact .sw-menu-tagline { margin-top: 12px; }
.sumwolf-ui--compact .sw-menu-items { margin-top: 32px; gap: 4px; }
.sumwolf-ui--compact .sw-menu-item {
  height: 40px;
  padding: 0 12px;
  font-size: 16px;
  line-height: 20px;
}
.sumwolf-ui--compact .sw-menu-version { padding: 16px; }

/* Панели и модалка «Об игре». */
.sumwolf-ui--compact .sw-panel-body { padding: 16px; }
.sumwolf-ui--compact .sw-panel-foot { padding: 0 16px 16px; }
.sumwolf-ui--compact .sw-about { width: 520px; }

/* Выбор класса: рейл 232 (краткая роль — одной строкой), карточки 40;
   лента в шапке снята — 12 px высоты решают перезаполнение панели деталей;
   портрет не влезает по ширине панели и снят. Бюст рейла — масштаб 1×
   (§4.5), лицо карточки 26×26 + рамка 1 px = 28: бюст 24 по центру с
   зазором 1 px (DS-01, SUMWOLF-114). */
.sumwolf-ui--compact .sw-class { padding: 16px; gap: 4px; }
.sumwolf-ui--compact .sw-raids { padding: 16px; gap: 4px; }
.sumwolf-ui--compact .sw-difficulty { padding: 16px; gap: 4px; }
.sumwolf-ui--compact .sw-class-head { gap: 4px; }
.sumwolf-ui--compact .sw-class-head .sw-ribbon { display: none; }
.sumwolf-ui--compact .sw-class-body { gap: 8px; }
.sumwolf-ui--compact .sw-rail { width: 232px; gap: 4px; }
.sumwolf-ui--compact .sw-card { height: 40px; gap: 8px; padding: 0 8px; }
.sumwolf-ui--compact .sw-card-face { width: 26px; height: 26px; }
.sumwolf-ui--compact .sw-card-face .sw-bust { width: 24px; height: 24px; }
.sumwolf-ui--compact .sw-card-name { font-size: 13px; line-height: 16px; }
.sumwolf-ui--compact .sw-card-role { margin-top: 0; line-height: 16px; }
.sumwolf-ui--compact .sw-portrait { display: none; }
/* Лобби компакт (SUMWOLF-151): строка места 40, шапка панели 32. */
.sumwolf-ui--compact .sw-lobby { padding: 16px; gap: 4px; }
.sumwolf-ui--compact .sw-squad-body { padding: 8px; gap: 4px; }
.sumwolf-ui--compact .sw-seat {
  grid-template-columns: 72px 72px minmax(0, 1fr);
  gap: 8px;
  min-height: 36px;
  padding: 2px 8px;
}
.sumwolf-ui--compact .sw-seat-id,
.sumwolf-ui--compact .sw-seat-player,
.sumwolf-ui--compact .sw-seat-hint {
  font-size: 13px;
  line-height: 16px;
  white-space: nowrap;
}
/* Подсказка статуса не переносится: не влезает — обрезается (кегль §3.2). */
.sumwolf-ui--compact .sw-squad-hint { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sumwolf-ui--compact .sw-seat-hint {
  overflow: hidden;
  text-overflow: ellipsis;
}
.sumwolf-ui--compact .sw-detail-head { height: 32px; padding: 0 12px; gap: 8px; }
.sumwolf-ui--compact .sw-detail-body { padding: 12px 16px; gap: 16px; }
.sumwolf-ui--compact .sw-detail-info { gap: 8px; }
.sumwolf-ui--compact .sw-meter { gap: 4px; }
.sumwolf-ui--compact .sw-segs { gap: 4px; }
.sumwolf-ui--compact .sw-seg { width: 16px; }
.sumwolf-ui--compact .sw-meta { flex-direction: row; align-items: baseline; gap: 8px; }
.sumwolf-ui--compact .sw-meta .sw-tag { flex: none; }
.sumwolf-ui--compact .sw-schemes { gap: 4px; }
.sumwolf-ui--compact .sw-scheme {
  width: auto;
  height: 20px;
  padding: 0 4px;
  font-size: 13px;
  line-height: 16px;
}
.sumwolf-ui--compact .sw-detail-foot { padding: 8px 16px; }

/* Сетевое лобби компакт (SUMWOLF-246, §4.13.2): код 24/28 (канон 32/36 — по
   месту k = 3), строки мест 32, лицо 26 + бюст 24 в 1×, подвал 4/16 — панель
   с пятью местами и кодом помещается в кадр 400 px (проверено раскладкой). */
.sumwolf-ui--compact .sw-net-modes { gap: 4px; }
.sumwolf-ui--compact .sw-net-mode { height: 32px; padding: 0 12px; font-size: 13px; line-height: 16px; }
.sumwolf-ui--compact .sw-net-form { gap: 4px; }
.sumwolf-ui--compact .sw-net-field { gap: 2px; }
.sumwolf-ui--compact .sw-net-relay-note { padding: 4px 0; }
.sumwolf-ui--compact .sw-input--code { font-size: 24px; line-height: 28px; }
.sumwolf-ui--compact .sw-net-code-row { gap: 8px; }
.sumwolf-ui--compact .sw-net-code-well { padding: 2px 12px; }
.sumwolf-ui--compact .sw-net-code { font-size: 24px; line-height: 28px; }
.sumwolf-ui--compact .sw-net-copy { height: 28px; padding: 0 8px; font-size: 13px; line-height: 16px; }
.sumwolf-ui--compact .sw-net-seats { gap: 4px; }
.sumwolf-ui--compact .sw-net-seat {
  grid-template-columns: 26px 64px 64px minmax(0, 1fr);
  gap: 8px;
  min-height: 32px;
  padding: 2px 8px;
}
.sumwolf-ui--compact .sw-net-face { width: 26px; height: 26px; }
.sumwolf-ui--compact .sw-net-face .sw-bust { width: 24px; height: 24px; }
.sumwolf-ui--compact .sw-net-guest-note { padding: 0; line-height: 16px; }
.sumwolf-ui--compact .sw-net-seat .sw-seat-id,
.sumwolf-ui--compact .sw-net-seat .sw-seat-player,
.sumwolf-ui--compact .sw-net-seat .sw-seat-class,
.sumwolf-ui--compact .sw-net-seat .sw-seat-hint {
  font-size: 13px;
  line-height: 16px;
}
.sumwolf-ui--compact .sw-netlobby .sw-detail-foot { padding: 4px 16px; }

/* Брифинг: панель 608 (поля 16 ≥ 16, §4.1), тело 13/18, таблица 5×2.
   Лейбл 192 — «Таймер необратимости» в одну строку; тексты действий —
   одной строкой (controls.ts), иначе панель выше кадра 400. Со схемой
   маршрута (SUMWOLF-115) плотнее: 5 строк + схема + 5×2 управления должны
   помещаться в 400 px — панель 442 px без ужатия. */
.sumwolf-ui--compact .sw-briefing-panel { width: 608px; }
/* Компакт-брифинг: поля 2, шаг строк 1, строки без вертикальных полей —
   шесть строк (строка «Рейд», SUMWOLF-272) + схема + таблица 5×2 в кадре
   400 px (замер SUMWOLF-300: с прежними 4/2/1 панель переливала на 20 px). */
.sumwolf-ui--compact .sw-brief-body { padding: 2px 16px; gap: 1px; }
.sumwolf-ui--compact .sw-row { gap: 12px; padding: 0; }
.sumwolf-ui--compact .sw-row-label { width: 192px; }
.sumwolf-ui--compact .sw-row-value,
.sumwolf-ui--compact .sw-row-main { font-size: 13px; line-height: 18px; }
.sumwolf-ui--compact .sw-controls { gap: 2px; margin-top: 2px; }
.sumwolf-ui--compact .sw-controls-row { gap: 8px; }
.sumwolf-ui--compact .sw-key { height: 18px; min-width: 18px; padding: 0 4px; }
.sumwolf-ui--compact .sw-controls--cols { column-gap: 8px; }
.sumwolf-ui--compact .sw-controls--cols .sw-controls-row .sw-keys { width: 96px; }
/* Строка Наклона (SUMWOLF-300) в компакт: ключник 136 px — «PgUp PgDn Home»
   кейкапов 18 px (41 px × 3 + шаг 8 ≈ 132); подпись остаётся одной строкой:
   136 + 8 + 107 ≈ 251 px < трека 284 px. */
.sumwolf-ui--compact .sw-controls--cols .sw-controls-row .sw-keys--wide { width: 136px; }
/* Строка Esc+V (SUMWOLF-300: «во весь экран» переехала в строку паузы) в
   компакт: ключник 72 px — иначе подпись «— пауза, назад; во весь экран»
   (190 px) переносится и роняет панель за кадр 400 px; 72 + 8 + 190 = 270
   < 284 px — одна строка. Кейкапы «Esc V» — 41 + 18 + шаг 4 = 63 ≤ 72. */
.sumwolf-ui--compact .sw-controls--cols .sw-controls-row .sw-keys--tight { width: 72px; }
.sumwolf-ui--compact .sw-brief-foot { padding: 0 16px 2px; }
.sumwolf-ui--compact .sw-notice { padding: 4px 8px; font-size: 13px; line-height: 18px; }
/* Схема маршрута компакт: знаки 18 px, подписи 13/16 (§3.2 минимум), линия
   по центру знака. */
.sumwolf-ui--compact .sw-route { gap: 6px; }
.sumwolf-ui--compact .sw-route-node { gap: 1px; }
.sumwolf-ui--compact .sw-route-mark { width: 18px; height: 18px; }
.sumwolf-ui--compact .sw-route-label { font-size: 13px; line-height: 16px; letter-spacing: 0.04em; }
.sumwolf-ui--compact .sw-route-link { margin-top: 8px; min-width: 16px; }
.sumwolf-ui--compact .sw-route-entry::before,
.sumwolf-ui--compact .sw-route-entry::after { left: 3px; width: 8px; height: 3px; }
.sumwolf-ui--compact .sw-route-entry::before { top: 4px; }
.sumwolf-ui--compact .sw-route-entry::after { top: 11px; }
.sumwolf-ui--compact .sw-route-eye::before { inset: 3px; }
.sumwolf-ui--compact .sw-route-eye::after { left: 5px; top: 7px; width: 8px; height: 4px; }
.sumwolf-ui--compact .sw-route-exit::before { left: 4px; top: 4px; width: 10px; height: 10px; }

/* Пауза: панель 608, управление — 5×2 (9 строк в колонку не влезают в 400).
   Шаг строк 4 (было 8): пять пунктов SUMWOLF-120 при шаге 8 дают панель
   407 px — кадр 400 обрезан; 4 px держат 391 (ревью v0.1.1). */
.sumwolf-ui--compact .sw-pause-panel { width: 608px; }
.sumwolf-ui--compact .sw-pause-body { padding: 8px 0; }
.sumwolf-ui--compact .sw-pause-items .sw-menu-item { padding-left: 16px; }
.sumwolf-ui--compact .sw-pause-controls {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: repeat(5, auto);
  grid-auto-flow: column;
  row-gap: 4px;
  column-gap: 8px;
  align-content: start;
  margin-top: 8px;
  padding: 8px 16px;
}
.sumwolf-ui--compact .sw-pause-controls .sw-controls-row { gap: 8px; }
.sumwolf-ui--compact .sw-pause-controls .sw-controls-row .sw-keys { width: 96px; }
/* Строка Наклона (SUMWOLF-300) в компакт-паузе — тот же ключник 136 px, что
   в компакт-брифинге: «PgUp PgDn Home» в 96 px сжимается флексом. Строка
   Esc+V — тесный 72 px по той же причине, что в компакт-брифинге. */
.sumwolf-ui--compact .sw-pause-controls .sw-controls-row .sw-keys--wide { width: 136px; }
.sumwolf-ui--compact .sw-pause-controls .sw-controls-row .sw-keys--tight { width: 72px; }

/* Исходы: колонка 16, цифры итогов 24/28 (канон 32/36 — по месту k = 3).
   Провал: причина и объяснение — колонкой, телеметрия без подписи и без
   строки-пояснения, иначе панель выше кадра 400 px. */
.sumwolf-ui--compact .sw-outcome-col { padding: 16px; gap: 8px; }
.sumwolf-ui--compact .sw-outcome-rows { width: 320px; }
.sumwolf-ui--compact .sw-death-cause-value { font-size: 13px; line-height: 18px; }
/* Шапка телеметрии — только при k ≥ 3: на кадре 400 px панель провала
   начинается у самой кромки, и строка ложилась бы под неё. */
.sumwolf-ui--compact .sw-outcome-meta { display: none; }
.sumwolf-ui--compact .sw-fail-report { width: 520px; }
.sumwolf-ui--compact .sw-fail-body { gap: 8px; padding: 12px 16px; }
.sumwolf-ui--compact .sw-fail-cause {
  grid-template-columns: 1fr;
  gap: 8px;
  padding-bottom: 8px;
}
.sumwolf-ui--compact .sw-fail-well {
  flex-direction: row;
  justify-content: space-between;
  padding: 6px 12px;
}
.sumwolf-ui--compact .sw-fail-time { font-size: 24px; line-height: 28px; }
.sumwolf-ui--compact .sw-fail-note { display: none; }
.sumwolf-ui--compact .sw-fail-signal { gap: 6px; padding: 8px 12px; }
.sumwolf-ui--compact .sw-fail-signal-note { display: none; }
.sumwolf-ui--compact .sw-fail-bits { gap: 2px; height: 8px; }
.sumwolf-ui--compact .sw-report { width: 520px; }
.sumwolf-ui--compact .sw-report-body { gap: 16px; }
.sumwolf-ui--compact .sw-report-row { gap: 8px; padding: 4px 0; }
.sumwolf-ui--compact .sw-report-label { width: 128px; }
.sumwolf-ui--compact .sw-nums-lg { font-size: 24px; line-height: 28px; }

/* ── reduced-motion (§5.5): анимации выключены ─────────────────────────── */
@media (prefers-reduced-motion: reduce) {
  .sumwolf-ui {
    --t-press: 0ms;
    --t-fast: 0ms;
    --t-base: 0ms;
    --t-screen: 0ms;
  }
  .sw-enter,
  .sw-dither-top,
  .sw-dither-bottom,
  .sw-dither-left,
  .sw-dither-right {
    animation: none;
  }
}
`;

/** Однократная инъекция стилей в <head> (идемпотентно). */
export function mountStyles(): void {
  if (document.getElementById('sumwolf-ui-styles') !== null) return;
  const style = document.createElement('style');
  style.id = 'sumwolf-ui-styles';
  style.textContent = CSS;
  document.head.appendChild(style);
}
