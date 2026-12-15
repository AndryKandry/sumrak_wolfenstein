/**
 * Статусбар HUD — нижние 40 px кадра (SUMWOLF-8, DESIGN v1.3 §4.9, §4.9.1–4.9.3).
 *
 * Панель g2, лицевая часть — шахматка g1/g2; сверху линия g4 и под ней g3,
 * снизу — g0. Ячейка — углубление 34 px (ряды 3–36 бара): тёмные верхняя и
 * левая грани g0, светлые нижняя и правая g4; лицо ячейки — ряды 4–35 (32 px).
 * Подписи — «М-8» 1× g5 от (x + 4, ряд 8), значения — 2× цветом состояния от
 * (x + 4, ряд 18); масштаб и координаты ЦЕЛЫЕ (контракт текста кадра).
 *
 * Ячейки (сетка v1.1): 1 Таймер, 2 Здоровье, 3 Ресурс класса, 4 Патроны,
 * 5 Пропуска, 6 Оружие / Схемы, 7 Портрет. Таймер — первая ячейка и самое
 * широкое число: читается первым (§4.9.1).
 *
 * Портрет (ячейка 7): бюст класса 24×30 (SUMWOLF-114, HUD-01; §2.6, §4.9.1 —
 * допуск 1 px у бюста 24 px в лице 26 px) — tall() в (294, ряд 5 бара) через
 * blitBust, поверх — слой порчи Пеленой pelena() в ту же точку (§1.2: Пелена —
 * та же чернота, что полоса Деградации). Гримаса — по состоянию здоровья
 * ячейки (§4.9.2: норма → calm, внимание → hurt, критично/тревога/пусто →
 * critical); стадия порчи — по остатку Таймера необратимости, те же пороги
 * [К] Т-4 (TIMER.degrade*Pct), что включают Деградацию кадра (§5.3). Фаза
 * шума порчи — tick / noise-tick (§5.1: 100 мс = 6 тиков) по модулю 4; при
 * reduced motion фаза зафиксирована — стадия статична, кромка не дрожит
 * (§5.5). Класс не задан (фикстуры) — ячейка пустая, как прежде: заглушку-
 * ошибку атласа в HUD не рисуем.
 *
 * ПОДЛОЖКА ПАНЕЛИ — offscreen-буфер (SUMWOLF-84): линии, шахматка лица
 * (~5800 fillRect) и углубления семи ячеек не зависят от снапшота, поэтому
 * рисуются в буфер бара один раз на ширину кадра и дальше каждый кадр
 * переписываются в кадр одной строкой set (бар — сплошной диапазон кадра).
 * На кадре панель не аллоцирует и не перерисовывается: динамика (числа,
 * шкалы, пипсы, глифы) рисуется поверх подложки в том же порядке, что прежде
 * поверх свежей панели, — кадр совпадает пиксель-в-пиксель (проверено дампами).
 *
 * Аллокации на кадре (SUMWOLF-84, правило движка — SUMWOLF-28): опции текста —
 * разделяемые (options.ts), строки значений — кэшированные по значению
 * (values.ts), ячейки — предвычисленные (geometry.ts).
 */
import { FrameBuffer } from '../../render/engine/frame';
import { P } from '../../render/palette';
import { leadOf, type Snapshot } from '../../sim/types';
import { TICKS_PER_SEC, TIMER } from '../../sim/data/stats';
import type { DrawTextOptions } from '../../render/engine';
import type { FrameText } from '../../render/canvas-renderer';
import { BUST_TALL_H, BUST_W, PELENA_PHASES, blitBust, type BustFace, type PelenaStage } from '../../assets/busts';
import { busts } from '../busts';
import {
  BAR_H,
  BAR_Y,
  CELL_BOTTOM,
  CELL_TOP,
  FACE_BOTTOM,
  FACE_TOP,
  LABEL_ROW,
  VALUE_ROW,
  cell,
  fillRect,
  type CellIndex,
} from './geometry';
import { drawAmmoCell, drawWarnMark, drawWeaponCell, warnSlotX } from './weapons';
import { drawResourceCell } from './resource';
import {
  HP_ALARM_RATIO,
  TIMER_ALARM_MS,
  blink,
  numberText,
  stateColor,
  timerText,
  valueState,
} from './values';
import { hudOpts } from './options';

/** Порядок пропуска по ярусу — цвета замка двери (§2.8: misp2 / amber / pelena4). */
const PASS_TIER_COLOR: Readonly<Record<number, number>> = {
  1: P.MISP2,
  2: P.AMBER,
  3: P.PELENA4,
};

/** Классы ростера: отличие «класса не задан» (фикстуры) от заглушки-ошибки атласа. */
const KNOWN_CLASSES: ReadonlySet<string> = new Set([
  'warrior',
  'assault',
  'scout',
  'engineer',
  'operator',
  'templar',
  'medic',
]);

/** Шаг шума порчи портрета, тиков: --noise-tick 100 мс (§5.1) — тот же, что у полосы Деградации. */
const PELENA_NOISE_TICK_MS = 100;
const PELENA_NOISE_TICK = Math.round((PELENA_NOISE_TICK_MS * TICKS_PER_SEC) / 1000);

/**
 * Точка бюста в ячейке 7, px от (0, 0) кадра: лицо 26×32, бюст 24×30 — по
 * центру с зазором 1 px (§4.9.1). Посчитано один раз (SUMWOLF-84).
 */
const PORTRAIT_X = cell(6).faceL + Math.floor((cell(6).faceR - cell(6).faceL + 1 - BUST_W) / 2);
const PORTRAIT_Y = BAR_Y + FACE_TOP + Math.floor((FACE_BOTTOM - FACE_TOP + 1 - BUST_TALL_H) / 2);

/** Опции строк значений — 2× по состоянию (§4.9.2); цвет — токен состояния. */
const valueOpts = (state: ReturnType<typeof valueState>): DrawTextOptions =>
  hudOpts(stateColor(state), 2);

/** Кэш строк значений: строится только при смене числа (SUMWOLF-84). */
const timerStr = timerText();
const hpStr = numberText();

/**
 * Буфер подложки бара и его размер: панель статична, ключ — ширина кадра и
 * видимая высота бара. Один буфер на процесс (как кэш знаков атласа в движке).
 */
let panelBuffer: FrameBuffer | null = null;
let panelWidth = -1;
let panelHeight = -1;

/**
 * Панель бара в буфере: ряды буфера — ряды бара (сумма с BAR_Y — ряд кадра).
 * Тот же порядок и цвета, что у прежней drawPanel; шахматка
 * ((x >> 1) + (y >> 1)) & 1 даёт тот же узор: BAR_Y чётный, чётность
 * (BAR_Y + y) >> 1 равна чётности y >> 1.
 */
function paintPanel(buf: FrameBuffer): void {
  // Сверху: линия g4 (1 px) и под ней g3 (1 px); снизу — g0.
  fillRect(buf, P.G4, 0, 0, buf.width, 1);
  fillRect(buf, P.G3, 0, 1, buf.width, 1);
  // Лицевая часть — шахматка 2×2 из g1 и g2 (§4.2, §4.9).
  for (let y = 2; y < BAR_H - 2; y++) {
    for (let x = 0; x < buf.width; x += 2) {
      fillRect(buf, ((x >> 1) + (y >> 1)) & 1 ? P.G2 : P.G1, x, y, 2, 1);
    }
  }
  fillRect(buf, P.G0, 0, BAR_H - 2, buf.width, 2);
  // Ячейки: углубление g1 с гранями — тёмные сверху и слева (g0), светлые
  // снизу и справа (g4); между ячейками два пикселя — g4 левой, g0 правой.
  const rows = CELL_BOTTOM - CELL_TOP + 1;
  for (let i = 0; i < 7; i++) {
    const c = cell(i as CellIndex);
    fillRect(buf, P.G0, c.x, CELL_TOP, c.width, 1); // верхняя грань
    fillRect(buf, P.G0, c.x, CELL_TOP, 1, rows); // левая грань
    fillRect(buf, P.G4, c.x, CELL_BOTTOM, c.width, 1); // нижняя грань
    fillRect(buf, P.G4, c.x + c.width - 1, CELL_TOP, 1, rows); // правая грань
    fillRect(buf, P.G1, c.faceL, FACE_TOP, c.faceR - c.faceL + 1, FACE_BOTTOM - FACE_TOP + 1);
  }
}

/** Подложка бара в кадр: один blit сплошным диапазоном (SUMWOLF-84). */
function blitPanel(frame: FrameBuffer): void {
  const visible = frame.height - BAR_Y;
  if (visible <= 0) return;
  const height = Math.min(BAR_H, visible);
  if (panelBuffer === null || panelWidth !== frame.width || panelHeight !== height) {
    panelBuffer = new FrameBuffer(frame.width, height);
    panelWidth = frame.width;
    panelHeight = height;
    paintPanel(panelBuffer);
  }
  // Бар — сплошной диапазон кадра (ширина буфера = ширине кадра): одна строка.
  frame.pixels.set(panelBuffer.pixels, BAR_Y * frame.width);
}

/**
 * Рисует весь статусбар по снапшоту. Чистая функция от (frame, snap) плюс
 * флаги презентации: regen — ресурс класса на доборе (мигающий сегмент шкалы,
 * §4.9.3), reducedMotion — настройка §5.5 (фаза шума порчи портрета
 * зафиксирована, стадия статична). Ячейки стабильны: отдача только у оружия
 * от первого лица (§4.9.5 v1.3).
 *
 * tick (SUMWOLF-375) — тик HUD-откликов кадра: мигания тревоги/пусто §4.9.2
 * стареют по нему — в переходе смерти это виртуальный «тик снапшота + возраст»
 * (hudTickOf, overlay.ts), без перехода — тик снапшота; не задан — snap.tick.
 * Шум порчи портрета — по тику снапшота: порча ведётся Таймером снапшота, мир
 * в переходе заморожен вместе с Деградацией (§5.3), отклик не боевой.
 */
export function drawStatusBar(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  regen: boolean,
  reducedMotion = false,
  tick?: number,
): void {
  const blinkTick = tick ?? snap.tick;
  blitPanel(frame);
  drawTimerCell(frame, ft, snap, blinkTick);
  drawHealthCell(frame, ft, snap, blinkTick);
  drawResourceCell(frame, ft, snap, regen, blinkTick);
  drawAmmoCell(frame, ft, snap, blinkTick);
  drawPassCell(frame, ft, snap);
  drawWeaponCell(frame, ft, snap);
  drawPortraitCell(frame, snap, reducedMotion);
}

/** Ячейка 1 «Таймер»: М:СС 2×, состояния §4.9.2, тревога ≤ 60 с — мигание. */
function drawTimerCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot, tick: number): void {
  const c = cell(0);
  const total = snap.timerTotalMs > 0 ? snap.timerRemainMs / snap.timerTotalMs : 1;
  const state = valueState(total);
  const alarm = snap.timerRemainMs <= TIMER_ALARM_MS;
  ft.draw(frame, 'Таймер', c.x + 4, BAR_Y + LABEL_ROW, hudOpts(P.G5));

  if (!blink(tick) && (alarm || state === 'empty')) return; // мигание значения
  ft.draw(frame, timerStr(snap.timerRemainMs), c.x + 4, BAR_Y + VALUE_ROW, valueOpts(state));

  // ▲: внимание — amber, критично/тревога — мигающий pelena4. Строка подписи:
  // «Таймер» занимает 36 px лица 66 — место есть (§4.9.1).
  drawWarnCell(frame, ft, tick, c.faceR, BAR_Y + LABEL_ROW, state, alarm);
}

/** Ячейка 2 «Здоровье»: число 0–100 2×; ≤ 10 % — мигание, 0 — пусто (§4.9.2). */
function drawHealthCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot, tick: number): void {
  const c = cell(1);
  const p = leadOf(snap);
  const state = valueState(p.maxHp > 0 ? p.hp / p.maxHp : 1);
  const alarm = p.maxHp > 0 && p.hp / p.maxHp <= HP_ALARM_RATIO;
  if (state === 'empty') {
    // Пусто: заливка pelena3, подпись pelena4, мигание (§4.9.2).
    fillRect(frame, P.PELENA3, c.faceL, BAR_Y + FACE_TOP, c.faceR - c.faceL + 1, FACE_BOTTOM - FACE_TOP + 1);
  }
  ft.draw(frame, 'Здоровье', c.x + 4, BAR_Y + LABEL_ROW, hudOpts(state === 'empty' ? P.PELENA4 : P.G5));

  if (!blink(tick) && (alarm || state === 'empty')) return;
  ft.draw(frame, hpStr(p.hp), c.x + 4, BAR_Y + VALUE_ROW, valueOpts(state));

  // Подпись «Здоровье» занимает лицо целиком (48 px лица 54) — ▲ в строке значения.
  drawWarnCell(frame, ft, tick, c.faceR, BAR_Y + VALUE_ROW, state, alarm);
}

/** Знак ▲ по состоянию: внимание — amber, критично/тревога — мигающий pelena4. */
function drawWarnCell(
  frame: FrameBuffer,
  ft: FrameText,
  tick: number,
  faceR: number,
  y: number,
  state: 'norm' | 'attention' | 'critical' | 'alarm' | 'empty',
  alarm: boolean,
): void {
  if (state !== 'attention' && state !== 'critical' && !alarm) return;
  if (state !== 'attention' && !blink(tick)) return; // ▲ мигает в критичном состоянии
  drawWarnMark(frame, ft, warnSlotX(faceR), y, state === 'attention' ? P.AMBER : P.PELENA4);
}

/** Ячейка 5 «Пропуска»: значки 8×8 до трёх вплотную, по центру (§4.9.1). */
function drawPassCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const c = cell(4);
  const glyph = ft.icons.get('icon:pass');
  const tiers = leadOf(snap).passTiers;
  const count = Math.min(3, tiers.length);
  if (glyph === undefined || count === 0) return;
  const width = count * 8;
  const x0 = c.faceL + Math.floor((c.faceR - c.faceL + 1 - width) / 2);
  const y = BAR_Y + FACE_TOP + Math.floor((FACE_BOTTOM - FACE_TOP + 1 - 8) / 2);
  for (let i = 0; i < count; i++) {
    const tier = tiers[i]!;
    ft.drawGlyph(frame, glyph, x0 + i * 8, y, hudOpts(PASS_TIER_COLOR[tier] ?? P.MISP2));
  }
}

/**
 * Ячейка 7 «Портрет» (см. шапку): бюст класса со слоем порчи Пеленой поверх.
 * Обе текстуры — в одну точку: прозрачные тексели слоя бюст не трогают, порча
 * ест силуэт от краёв, оставляя выражение лица (§4.9.2).
 */
function drawPortraitCell(frame: FrameBuffer, snap: Snapshot, reducedMotion: boolean): void {
  const classId = leadOf(snap).classId;
  if (!KNOWN_CLASSES.has(classId)) return; // класс не задан (фикстуры) — ячейка пустая
  blitBust(frame, PORTRAIT_X, PORTRAIT_Y, busts.tall(classId, portraitFace(snap)));
  const stage = pelenaStage(snap);
  const phase = reducedMotion ? 0 : Math.floor(snap.tick / PELENA_NOISE_TICK) % PELENA_PHASES;
  const layer = busts.pelena(classId, stage, phase);
  if (layer !== null) blitBust(frame, PORTRAIT_X, PORTRAIT_Y, layer);
}

/** Гримаса по состоянию здоровья (§4.9.2): тревога и пусто — как критичное. */
function portraitFace(snap: Snapshot): BustFace {
  const p = leadOf(snap);
  const state = valueState(p.maxHp > 0 ? p.hp / p.maxHp : 1);
  if (state === 'norm') return 'calm';
  return state === 'attention' ? 'hurt' : 'critical';
}

/**
 * Стадия порчи по остатку Таймера необратимости — пороги [К] Т-4, те же, что
 * включают Деградацию кадра (§5.3): < 25 % «Шёпот», < 15 % «Давление», < 7 %
 * «Необратимость». Таймер не задан (фикстуры) — порчи нет.
 */
function pelenaStage(snap: Snapshot): PelenaStage {
  const ratio = snap.timerTotalMs > 0 ? snap.timerRemainMs / snap.timerTotalMs : 1;
  if (ratio > TIMER.degradeStartPct / 100) return 0;
  if (ratio > TIMER.degradePressurePct / 100) return 1;
  if (ratio > TIMER.degradeIrreversiblePct / 100) return 2;
  return 3;
}
