/**
 * Ячейка 3 «Ресурс класса» статусбара (SUMWOLF-8, DESIGN v1.5.5 §4.9.3, §4.9.4).
 *
 * Три формы — шкала (10 сегментов 5×8 px с шагом 6), пипсы (знаки атласа ● и ▪
 * в слотах 8×8 с шагом 9 px, §4.11: тот же глиф, сдвиг +1 по x) и число
 * «Убито». Подпись — краткая каноническая форма термина (§4.9.1): «Щит Сил»,
 * «Адреналин», «Устройства», «Перегрев» (на время Отказа — «Остывает»,
 * §4.9.4 v1.5.5), «Аура», «Убито».
 *
 * Медик: ресурс в сим — Инъекторы (stats.ts: resource 'injectors', событие
 * injectorUsed). Пипсы ▪ заполнено g8 (§4.9.3 v1.3): pelena3 отклонён — в
 * статусбаре это заливка опасности («Пусто» здоровья) и по светлоте он равен
 * пустому пипсу (pelena3 L* 30, g3 L* 28). «Убито» остаётся Разведчику
 * (SUMWOLF-73).
 *
 * Пипсы Устройств: «активное устройство amber» (§4.9.3) — активных полей на
 * карте считаются по сущностям kind 'field' (контракт EntitySnapshot) и
 * помечаются отдельным пипсом правее заполненных.
 */
import type { FrameBuffer } from '../../render/engine/frame';
import type { Rgb } from '../../render/engine/pixel';
import { P } from '../../render/palette';
import { CLASSES } from '../../sim/data/stats';
import { leadOf, type PlayerSnapshot, type Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { BAR_Y, LABEL_ROW, VALUE_ROW, cell, fillRect, type CellIndex } from './geometry';
import { blink, numberText } from './values';
import { drawWarnMark, warnSlotX } from './weapons';
import { hudOpts } from './options';

/** Ячейка 3 (§4.9.1 таблица, №3). */
const RESOURCE_CELL: CellIndex = 2;

/** Строка «Убито» Разведчика — кэш по значению (SUMWOLF-84). */
const killsStr = numberText();

/** Сегментов в шкале и их размер (§4.9.3). */
const SCALE_SEGS = 10;
const SEG_W = 5;
const SEG_STEP = 6;
const SEG_H = 8;

/** Пипсы: слот 8×8, шаг 9 px (§4.9.3). */
const PIP_STEP = 9;
/** Максимум пипсов в лице ячейки (§11.2: до шести). */
const PIP_MAX = 6;

/** Порядок Схем не нужен здесь — Схемы рисует weapons.ts; тут только классы. */

/**
 * Ячейка «Ресурс класса». regen — ресурс растёт: сегмент добора мигает.
 * tick (SUMWOLF-375) — тик HUD-откликов кадра: мигания шкалы и «Перегрева»
 * стареют по нему (в переходе смерти — виртуальный тик hudTickOf, overlay.ts);
 * не задан — snap.tick (прежний вид вызова).
 */
export function drawResourceCell(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  regen: boolean,
  tick?: number,
): void {
  const p = leadOf(snap);
  const balance = p.classId in CLASSES ? CLASSES[p.classId as keyof typeof CLASSES] : undefined;
  const c = cell(RESOURCE_CELL);
  const labelX = c.x + 4;
  const labelY = BAR_Y + LABEL_ROW;
  const valueY = BAR_Y + VALUE_ROW;
  const blinkTick = tick ?? snap.tick;

  switch (balance?.resource) {
    case 'shield':
      scaleCell(frame, ft, c, labelX, labelY, valueY, 'Щит Сил', p.resource, p.resourceMax, P.G8, regen, blinkTick);
      return;
    case 'aura':
      scaleCell(frame, ft, c, labelX, labelY, valueY, 'Аура', p.resource, p.resourceMax, P.G7, false, blinkTick);
      return;
    case 'heat':
      heatCell(frame, ft, c, labelX, labelY, valueY, p, blinkTick);
      return;
    case 'adrenaline':
      pipsCell(frame, ft, c, labelX, labelY, valueY, 'Адреналин', '●', p.resource, p.resourceMax, P.RUST3, 0, 0);
      return;
    case 'devices': {
      const fields = countFields(snap);
      pipsCell(frame, ft, c, labelX, labelY, valueY, 'Устройства', '▪', p.resource, p.resourceMax, P.G8, fields, P.AMBER);
      return;
    }
    case 'injectors':
      // Инъекторы: заполнено g8, пусто g3 (§4.9.3 v1.3) — не pelena3.
      pipsCell(frame, ft, c, labelX, labelY, valueY, 'Инъекторы', '▪', p.resource, p.resourceMax, P.G8, 0, 0);
      return;
    default:
      // Разведчик, класс не задан (фикстуры): ресурса нет — счётчик «Убито».
      ft.draw(frame, 'Убито', labelX, labelY, hudOpts(P.G5));
      ft.draw(frame, killsStr(p.kills), labelX, valueY, hudOpts(P.G8, 2));
  }
}

/** Шкала из 10 сегментов (Воин Ордена, Храмовник): fill — цвет зажжённого. */
function scaleCell(
  frame: FrameBuffer,
  ft: FrameText,
  rect: ReturnType<typeof cell>,
  labelX: number,
  labelY: number,
  valueY: number,
  label: string,
  value: number,
  max: number,
  fill: Rgb,
  regen: boolean,
  tick: number,
): void {
  ft.draw(frame, label, labelX, labelY, hudOpts(P.G5));
  const filled = max > 0 ? Math.min(SCALE_SEGS, Math.ceil((value / max) * SCALE_SEGS)) : 0;
  for (let i = 0; i < SCALE_SEGS; i++) {
    const x = rect.faceL + 3 + i * SEG_STEP;
    if (i >= filled) {
      fillRect(frame, P.G3, x, valueY, SEG_W, SEG_H); // трек
      continue;
    }
    // Воин Ордена: регенерирующий сегмент мигает g5/g8 (§4.9.3) — последний добора.
    const regenSeg = regen && i === filled - 1;
    const color = regenSeg && !blink(tick) ? P.G5 : fill;
    fillRect(frame, color, x, valueY, SEG_W, SEG_H);
  }
}

/** Зональная шкала Перегрева Оператора (§4.9.4): термометр циан → янтарь → багровый. */
function heatCell(
  frame: FrameBuffer,
  ft: FrameText,
  rect: ReturnType<typeof cell>,
  labelX: number,
  labelY: number,
  valueY: number,
  p: PlayerSnapshot,
  tick: number,
): void {
  const max = p.resourceMax;
  const ratio = max > 0 ? p.resource / max : 0;
  const jammed = p.perseusJammed === true;
  // ≥ 80 % — подпись «Перегрев» pelena4 с миганием 200 мс (§4.9.4). Отказ —
  // состояние, а не событие: подпись «Остывает» pelena4 на весь Отказ БЕЗ
  // мигания (v1.5.5) — оружие вернётся само, ручного действия не требуется;
  // слово «Отказ» живёт в плашке события (view.ts), здесь — что происходит.
  // Вся шкала — pelena4, ▲ нет.
  const hot = ratio >= 0.8 || jammed;
  const blinkLabel = !jammed && ratio >= 0.8;
  const label = jammed ? 'Остывает' : 'Перегрев';
  const labelColor = hot ? P.PELENA4 : P.G5;
  if (!blinkLabel || blink(tick)) ft.draw(frame, label, labelX, labelY, hudOpts(labelColor));
  if (ratio >= 0.5 && !jammed) {
    // ▲ amber у правого края строки подписи — ПОСТОЯННЫЙ, пока Перегрев ≥ 50 %
    // (§4.9.4): мигал вместе с подписью и читался как срыв, а не состояние.
    drawWarnMark(frame, ft, warnSlotX(rect.faceR), labelY, P.AMBER);
  }

  const filled = max > 0 ? Math.min(SCALE_SEGS, Math.ceil(ratio * SCALE_SEGS)) : 0;
  for (let i = 0; i < SCALE_SEGS; i++) {
    const x = rect.faceL + 3 + i * SEG_STEP;
    // Отказ: все сегменты pelena4 (§4.9.4); норма — зональный цвет зажжённых.
    const color = jammed ? P.PELENA4 : i < filled ? zoneColor(i) : P.G3;
    fillRect(frame, color, x, valueY, SEG_W, SEG_H);
    if (i === 7) fillRect(frame, P.G8, x + SEG_W, valueY, 1, SEG_H); // метка 1 px g8 между 8-м и 9-м
  }
}

/** Цвет зажжённого сегмента по зоне (§4.9.4): 1–5 циан, 6–8 янтарь, 9–10 багровый. */
function zoneColor(index: number): Rgb {
  return index < 5 ? P.PLASMA2 : index < 8 ? P.AMBER : P.PELENA4;
}

/** Пипсы ● / ▪ (Штурмовик, Инженер, Медик). active — развёрнутые поля Инженера. */
function pipsCell(
  frame: FrameBuffer,
  ft: FrameText,
  rect: ReturnType<typeof cell>,
  labelX: number,
  labelY: number,
  valueY: number,
  label: string,
  sign: string,
  value: number,
  max: number,
  fill: Rgb,
  active: number,
  activeColor: Rgb,
): void {
  ft.draw(frame, label, labelX, labelY, hudOpts(P.G5));
  const glyph = ft.atlas.glyphs.get(sign);
  if (glyph === undefined) return;
  // Ряд пипсов — по максимуму ресурса (§11.2: до шести); пусто — g3.
  const track = max > 0 ? Math.min(PIP_MAX, max) : Math.min(PIP_MAX, value);
  // Активные устройства — правее заполненных пипсов, в пределах ряда.
  const deployed = Math.min(active, Math.max(0, PIP_MAX - Math.max(value, track)));
  const rows = Math.min(PIP_MAX, Math.max(track, value + deployed));
  const filledOpts = hudOpts(fill);
  const activeOpts = hudOpts(activeColor);
  const emptyOpts = hudOpts(P.G3);
  for (let i = 0; i < rows; i++) {
    const x = rect.faceL + 4 + i * PIP_STEP;
    if (i < value) {
      ft.drawGlyph(frame, glyph, x + 1, valueY, filledOpts); // заполнено
    } else if (i < value + deployed) {
      ft.drawGlyph(frame, glyph, x + 1, valueY, activeOpts); // активное устройство
    } else {
      ft.drawGlyph(frame, glyph, x + 1, valueY, emptyOpts); // пусто
    }
  }
}

/** Число Силовых полей Инженера на карте (сущности kind 'field'). */
function countFields(snap: Snapshot): number {
  let count = 0;
  const entities = snap.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
    if (e.kind === 'field' && !e.dead) count++;
  }
  return count;
}
