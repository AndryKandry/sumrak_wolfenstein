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

/* Плоскость вёрстки: макет 960×600 (k = 3), масштаб — transform от mount. */
.sw-frame {
  position: absolute;
  top: 0;
  left: 0;
  width: 960px;
  height: 600px;
  transform-origin: 0 0;
}

.sumwolf-ui * { box-sizing: border-box; margin: 0; padding: 0; }
.sumwolf-ui button {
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
  .sw-menu-item:hover { color: var(--ink-hi); }
  .sw-menu-item:hover .sw-cursor::before { background: var(--ink-soft); }
  .sw-menu-item:hover .sw-cursor::after { display: block; }
}
.sw-menu-item:focus-visible { color: var(--accent); }
.sw-menu-item:focus-visible .sw-cursor::before { background: var(--accent); }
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
.sw-class {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 24px;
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
@media (hover: hover) {
  .sw-card:hover { border-color: var(--ink-soft); }
  .sw-card:hover .sw-card-name { color: var(--ink-hi); }
  .sw-card:hover .sw-sign { color: var(--ink-hi); }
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
.sw-card[aria-selected='true'] .sw-sign { color: var(--ink-hi); }

/* Знаки классов (DESIGN §4.11, DOM-версия — CSS из токенов, 8×8 в масштабе
   2×): форма задаёт clip-path/жёсткие стопы, цвет — currentColor. */
.sw-sign {
  position: relative;
  width: 16px;
  height: 16px;
  color: var(--ink-soft);
}
.sw-sign-shield {
  background: currentColor;
  clip-path: polygon(50% 0, 100% 12%, 100% 50%, 50% 100%, 0 50%, 0 12%);
}
.sw-sign-chevron::before,
.sw-sign-chevron::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 45%;
  background: currentColor;
  clip-path: polygon(0 100%, 0 65%, 50% 0, 100% 65%, 100% 100%, 50% 35%);
}
.sw-sign-chevron::before { top: 0; }
.sw-sign-chevron::after { bottom: 0; }
/* Перекрестие с пустым центром, без кольца (Разведчик). */
.sw-sign-crosshair {
  background:
    linear-gradient(to right, currentColor 0 6px, transparent 6px 10px, currentColor 10px 16px),
    linear-gradient(to bottom, currentColor 0 6px, transparent 6px 10px, currentColor 10px 16px);
}
/* Шестерня: зубцы выступают на тексел, между ними впадина (Инженер). */
.sw-sign-gear {
  background: currentColor;
  clip-path: polygon(6px 0, 10px 0, 10px 3px, 13px 3px, 13px 6px, 16px 6px,
    16px 10px, 13px 10px, 13px 13px, 10px 13px, 10px 16px, 6px 16px,
    6px 13px, 3px 13px, 3px 10px, 0 10px, 0 6px, 3px 6px, 3px 3px, 6px 3px);
}
/* Катушка «Персея»: кольцо в два тексела, ядро 2×2, просвет в тексел. */
.sw-sign-coil {
  background:
    linear-gradient(to right, currentColor 0 4px, transparent 4px 12px, currentColor 12px 16px),
    linear-gradient(to bottom, currentColor 0 4px, transparent 4px 12px, currentColor 12px 16px);
}
.sw-sign-coil::after {
  content: '';
  position: absolute;
  inset: 6px;
  background: currentColor;
}
/* Раскрытая книга (Храмовник). */
.sw-sign-book::before,
.sw-sign-book::after {
  content: '';
  position: absolute;
  top: 2px;
  bottom: 2px;
  width: 7px;
  background: currentColor;
}
.sw-sign-book::before {
  left: 0;
  clip-path: polygon(0 18%, 100% 40%, 100% 100%, 0 78%);
}
.sw-sign-book::after {
  right: 0;
  clip-path: polygon(0 40%, 100% 18%, 100% 78%, 0 100%);
}
/* Крест в круге: кольцо в один тексел, крест в четыре плеча (Медик). */
.sw-sign-cross-ring {
  background:
    linear-gradient(to right, currentColor 0 2px, transparent 2px 14px, currentColor 14px 16px),
    linear-gradient(to bottom, currentColor 0 2px, transparent 2px 14px, currentColor 14px 16px);
}
.sw-sign-cross-ring::after {
  content: '';
  position: absolute;
  inset: 2px;
  background:
    linear-gradient(to right, currentColor 0 4px, transparent 4px 8px, currentColor 8px 12px),
    linear-gradient(to bottom, currentColor 0 4px, transparent 4px 8px, currentColor 8px 12px);
}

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
.sw-portrait {
  display: grid;
  place-items: center;
  width: 96px;
  height: 120px;
  flex: none;
  background: var(--panel-well);
  border: 1px solid var(--line-hi);
}
.sw-portrait .sw-sign { transform: scale(4); }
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
  gap: 8px;
  padding: 24px;
}
.sw-row {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding: 8px 0;
}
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
  margin-top: 16px;
}
.sw-controls-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.sw-controls-row .sw-keys { width: 176px; flex: none; }
/* Компактная таблица брифинга (§4.6): 9 строк в 2 колонки (4+5), чтобы панель
   влезала в кадр 600 px целиком, без скролла (SUMWOLF-99). Колонки заданы
   явно — авто-плейсмент с одним якорем раскладывает 4+4+1. col 1 — движение/
   поворот/огонь/действие (строки 1–4), col 2 — ствол/способность/Схема/слоты/
   Esc (строки 5–9). Пауза использует .sw-controls без модификатора. Самая
   широкая строка 311 px < трека 328 px — подписи в одну строку. */
.sw-controls--cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: repeat(5, auto);
  grid-auto-flow: column;
  column-gap: 16px;
  align-content: start;
}
.sw-controls--cols .sw-controls-row:nth-child(n + 5) { grid-column: 2; }
.sw-controls--cols .sw-controls-row { gap: 8px; }
.sw-controls--cols .sw-controls-row .sw-keys { width: 112px; }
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
.sw-brief-foot {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding: 0 24px 24px;
}

/* ── Пауза (§4.10): кадр затемнён --bg на 60 %, панель по центру ───────── */
/* Прозрачность --bg — единственное разрешённое затемнение DOM (§2.4 п. 4). */
.sw-pause {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--bg) 60%, transparent);
}
.sw-pause-panel { width: 440px; }
.sw-pause-body { padding: 8px 0 16px; }
.sw-pause-items { display: flex; flex-direction: column; }
.sw-pause-items .sw-menu-item { padding-left: 24px; }
/* Список управления в паузе — тот же, что в брифинге (controls.ts). */
.sw-pause-controls {
  margin-top: 8px;
  padding: 16px 24px 8px;
  border-top: 1px solid var(--line);
  box-shadow: inset 0 1px 0 var(--line-hi);
}

/* ── Исходы Рейда (§4.10): смерть, провал, итоги ──────────────────────── */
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
.sw-outcome-note { max-width: 56ch; }
.sw-outcome-rows { width: 360px; margin-top: 8px; }
.sw-outcome-foot { display: flex; gap: 12px; margin-top: 8px; }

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

/* Штамп «Рейд выполнен»: двойная рамка 3 px и 1 px signal, текст 18 капс
   signal; осевой, без поворота (§4.10). */
.sw-stamp {
  align-self: flex-end;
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
