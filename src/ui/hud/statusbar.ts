/**
 * Статусбар HUD — нижние 40 px кадра (SUMWOLF-8, DESIGN v1.2 §4.9, §4.9.1–4.9.3).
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
 * Портрет (ячейка 7): бюст класса 24×28 — ассетов портретов ещё нет
 * (процедурные портреты — слот visuals), поэтому в срезе рисуется ЗНАК класса
 * 8×8 в масштабе 2× по центру лица (§4.11 допускает знак для портретов).
 */
import type { FrameBuffer } from '../../render/engine/frame';
import { P } from '../../render/palette';
import type { Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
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
import { HP_ALARM_RATIO, TIMER_ALARM_MS, blink, formatTimer, stateColor, valueState } from './values';

/** Порядок пропуска по ярусу — цвета замка двери (§2.8: misp2 / amber / pelena4). */
const PASS_TIER_COLOR: Readonly<Record<number, number>> = {
  1: P.MISP2,
  2: P.AMBER,
  3: P.PELENA4,
};

/** Значок класса → ключ иконки (§4.11). */
const CLASS_ICON: Readonly<Record<string, string>> = {
  warrior: 'icon:class:warrior',
  assault: 'icon:class:assault',
  scout: 'icon:class:scout',
  engineer: 'icon:class:engineer',
  operator: 'icon:class:operator',
  templar: 'icon:class:templar',
  medic: 'icon:class:medic',
};

/**
 * Рисует весь статусбар по снапшоту. Чистая функция от (frame, snap) плюс
 * флаги презентации: recoil — отдача в ячейке «Патроны» (playerShot, 80 мс),
 * regen — ресурс класса на доборе (мигающий сегмент шкалы, §4.9.3).
 */
export function drawStatusBar(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  recoil: boolean,
  regen: boolean,
): void {
  drawPanel(frame);
  drawTimerCell(frame, ft, snap);
  drawHealthCell(frame, ft, snap);
  drawResourceCell(frame, ft, snap, regen);
  drawAmmoCell(frame, ft, snap, recoil);
  drawPassCell(frame, ft, snap);
  drawWeaponCell(frame, ft, snap);
  drawPortraitCell(frame, ft, snap);
}

/** Панель: линии сверху/снизу, шахматка лица, углубления семи ячеек. */
function drawPanel(frame: FrameBuffer): void {
  // Сверху: линия g4 (1 px) и под ней g3 (1 px); снизу — g0.
  fillRect(frame, P.G4, 0, BAR_Y, frame.width, 1);
  fillRect(frame, P.G3, 0, BAR_Y + 1, frame.width, 1);
  // Лицевая часть — шахматка 2×2 из g1 и g2 (§4.2, §4.9).
  for (let y = BAR_Y + 2; y < BAR_Y + BAR_H - 2; y++) {
    for (let x = 0; x < frame.width; x += 2) {
      fillRect(frame, ((x >> 1) + (y >> 1)) & 1 ? P.G2 : P.G1, x, y, 2, 1);
    }
  }
  fillRect(frame, P.G0, 0, BAR_Y + BAR_H - 2, frame.width, 2);
  // Ячейки: углубление g1 с гранями — тёмные сверху и слева (g0), светлые
  // снизу и справа (g4); между ячейками два пикселя — g4 левой, g0 правой.
  for (let i = 0; i < 7; i++) {
    const c = cell(i as CellIndex);
    const rows = CELL_BOTTOM - CELL_TOP + 1;
    fillRect(frame, P.G0, c.x, BAR_Y + CELL_TOP, c.width, 1); // верхняя грань
    fillRect(frame, P.G0, c.x, BAR_Y + CELL_TOP, 1, rows); // левая грань
    fillRect(frame, P.G4, c.x, BAR_Y + CELL_BOTTOM, c.width, 1); // нижняя грань
    fillRect(frame, P.G4, c.x + c.width - 1, BAR_Y + CELL_TOP, 1, rows); // правая грань
    fillRect(frame, P.G1, c.faceL, BAR_Y + FACE_TOP, c.faceR - c.faceL + 1, FACE_BOTTOM - FACE_TOP + 1);
  }
}

/** Ячейка 1 «Таймер»: М:СС 2×, состояния §4.9.2, тревога ≤ 60 с — мигание. */
function drawTimerCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const c = cell(0);
  const total = snap.timerTotalMs > 0 ? snap.timerRemainMs / snap.timerTotalMs : 1;
  const state = valueState(total);
  const alarm = snap.timerRemainMs <= TIMER_ALARM_MS;
  ft.draw(frame, 'Таймер', c.x + 4, BAR_Y + LABEL_ROW, { color: P.G5 });

  if (!blink(snap.tick) && (alarm || state === 'empty')) return; // мигание значения
  ft.draw(frame, formatTimer(snap.timerRemainMs), c.x + 4, BAR_Y + VALUE_ROW, {
    color: stateColor(state),
    scale: 2,
  });

  // ▲: внимание — amber, критично/тревога — мигающий pelena4. Строка подписи:
  // «Таймер» занимает 36 px лица 66 — место есть (§4.9.1).
  drawWarnCell(frame, ft, snap.tick, c.faceR, BAR_Y + LABEL_ROW, state, alarm);
}

/** Ячейка 2 «Здоровье»: число 0–100 2×; ≤ 10 % — мигание, 0 — пусто (§4.9.2). */
function drawHealthCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const c = cell(1);
  const p = snap.player;
  const state = valueState(p.maxHp > 0 ? p.hp / p.maxHp : 1);
  const alarm = p.maxHp > 0 && p.hp / p.maxHp <= HP_ALARM_RATIO;
  if (state === 'empty') {
    // Пусто: заливка pelena3, подпись pelena4, мигание (§4.9.2).
    fillRect(frame, P.PELENA3, c.faceL, BAR_Y + FACE_TOP, c.faceR - c.faceL + 1, FACE_BOTTOM - FACE_TOP + 1);
  }
  ft.draw(frame, 'Здоровье', c.x + 4, BAR_Y + LABEL_ROW, {
    color: state === 'empty' ? P.PELENA4 : P.G5,
  });

  if (!blink(snap.tick) && (alarm || state === 'empty')) return;
  ft.draw(frame, String(p.hp), c.x + 4, BAR_Y + VALUE_ROW, { color: stateColor(state), scale: 2 });

  // Подпись «Здоровье» занимает лицо целиком (48 px лица 54) — ▲ в строке значения.
  drawWarnCell(frame, ft, snap.tick, c.faceR, BAR_Y + VALUE_ROW, state, alarm);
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
  const tiers = snap.player.passTiers.slice(0, 3);
  if (glyph === undefined || tiers.length === 0) return;
  const width = tiers.length * 8;
  const x0 = c.faceL + Math.floor((c.faceR - c.faceL + 1 - width) / 2);
  const y = BAR_Y + FACE_TOP + Math.floor((FACE_BOTTOM - FACE_TOP + 1 - 8) / 2);
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i]!;
    ft.drawGlyph(frame, glyph, x0 + i * 8, y, { color: PASS_TIER_COLOR[tier] ?? P.MISP2 });
  }
}

/** Ячейка 7 «Портрет»: знак класса 8×8 в масштабе 2× по центру (см. шапку). */
function drawPortraitCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const c = cell(6);
  const key = CLASS_ICON[snap.player.classId];
  if (key === undefined) return; // класс не задан (фикстуры) — ячейка пустая
  const glyph = ft.icons.get(key);
  if (glyph === undefined) return;
  const x = c.faceL + Math.floor((c.faceR - c.faceL + 1 - 16) / 2);
  const y = BAR_Y + FACE_TOP + Math.floor((FACE_BOTTOM - FACE_TOP + 1 - 16) / 2);
  ft.drawGlyph(frame, glyph, x, y, { color: P.G7, scale: 2 });
}
