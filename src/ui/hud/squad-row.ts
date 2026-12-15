/**
 * HUD-ряд Отряда (DESIGN v1.5.7.1 §4.12.1, SUMWOLF-220): стальная панель `g2`
 * 320×28 px непосредственно над статусбаром — y 132–159 кадра (арифметика канона
 * 132 + 28 + 40 = 200). Вне 3D-вида и вне его оверлея: рисуется оверлеем HUD
 * каждый кадр, как статусбар (ADR-0005 — пиксели вне вьюпорта владеет оверлей).
 *
 * Сингл (Отряд из одного) — ряд скрыт ЦЕЛИКОМ: 3D-вид остаётся 320×160
 * (§4.12). Признак коопа — players.length ≥ 2; состав фиксирован на Рейд
 * (ADR-0007 п. 11), поэтому высота вида в рамках Рейда не меняется.
 *
 * Пять ячеек 64×28 px: место s занимает x = 64·s…64·s+63 независимо от числа
 * занятых мест — при смене Ведущего ряд не перестраивается. Ячейка —
 * углубление 2 px (лицо `g1`, верх/лево `g0`, низ/право `g4`); у Ведущего
 * внутренняя рамка 1 px `g8` — двойная рамка, признак кроме цвета. Состав
 * ячейки: бюст класса (`rail`, §4.9.1 — та же картинка, без второй версии),
 * HP число + полоса (пороги §4.9.2), цифровой бейдж Игрока N (§2.10; у места 3
 * в ряду — инверсия), компактный ресурс класса (те же токены и доли, что у
 * ячейки 3 статусбара, но 4 px высотой). Погибший не покидает ряд: HP 0,
 * полоса и ресурс пусты, поверх — диагональное зачёркивание 1 px `pelena4`.
 * Потеря пада — крест `icon:cross-off` 8×8 `amber` на бюсте живого
 * (состояние — input-домен, §4.12.2: список мест прокидывает точка сборки);
 * гибель старше отключения — крест снимается, остаётся зачёркивание.
 *
 * Аллокации на кадре (SUMWOLF-84): строки HP — таблица 0..100, «Убито» — кэши
 * по месту, опции текста — разделяемые (options.ts), геометрия — константы.
 */
import { FrameBuffer } from '../../render/engine/frame';
import { P } from '../../render/palette';
import { CLASSES } from '../../sim/data/stats';
import { SEAT_ACCENTS } from '../../assets/operatives';
import { blitBust } from '../../assets/busts';
import { busts } from '../busts';
import type { PlayerId, PlayerSnapshot, Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { BAR_H, fillRect } from './geometry';
import { hudOpts } from './options';
import { HP_ALARM_RATIO, blink, stateColor, valueState } from './values';

/** Высота ряда, px (§4.12.1). */
export const SQUAD_ROW_H = 28;
/** Ширина ячейки места, px (§4.12.1: пять ячеек 64×28 на всю ширину кадра). */
export const SQUAD_CELL_W = 64;

/** Верх ряда: низ упирается в статусбар, низ статусбара — в низ кадра (§4.12.1). */
export function squadRowY(frame: { readonly height: number }): number {
  return frame.height - BAR_H - SQUAD_ROW_H;
}

/** Ряд показан? Кооп — Отряд из двух и больше; сингл — ряд скрыт целиком (§4.12). */
export function squadRowVisible(snap: Snapshot): boolean {
  return snap.players.length >= 2;
}

/**
 * Высота 3D-вида по составу (§4.12.1: 132 в коопе, 160 в сингле). Вид
 * фиксируется на Рейд при входе по составу (§4.1, ADR-0007 п. 11); геометрия
 * оверлеев вида (кромки указателей §4.12.3) читает её отсюда, а не из
 * VIEW_3D: тот задаёт точка сборки движку и в коопе сжимается отдельной
 * задачей точки сборки/движка (ADR-0005), ряду же нужен канон 132.
 */
export function squadViewHeight(frame: { readonly height: number }, snap: Snapshot): number {
  return squadRowVisible(snap) ? squadRowY(frame) : frame.height - BAR_H;
}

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

/** Цифры мест «М-8»: строки 1..5 один раз — String(seat+1) на кадре аллоцирует (SUMWOLF-84). */
export const SEAT_DIGITS: readonly string[] = ['1', '2', '3', '4', '5'];
/** Строки HP 0..100 — таблица один раз (SUMWOLF-84): число в ячейке — до трёх цифр. */
const HP_TEXT: readonly string[] = Array.from({ length: 101 }, (_, hp) => String(hp));
/** Строки «Убито» по месту — кэш по значению (значение растёт, строка одна). */
const KILLS_TEXT = Array.from({ length: SEAT_ACCENTS.length }, () => {
  let value = Number.NaN;
  let text = '';
  return (next: number): string => {
    if (next !== value) {
      value = next;
      text = String(next);
    }
    return text;
  };
});

/** Длина зачёркивания по осям: из (1,1) в (62,26) локально (§4.12.1). */
const STRIKE_DX = 61;
const STRIKE_DY = 25;

/**
 * Ряд Отряда целиком: панель `g2` + ячейки занятых мест 0…N−1. Читает
 * снапшот, ничего в нём не меняет; lost — места с потерянным падом
 * (input-домен, §4.12.2): крест связи ставится только живому.
 */
export function drawSquadRow(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  lost: readonly PlayerId[] | undefined,
  tick?: number,
): void {
  if (!squadRowVisible(snap)) return;
  const y0 = squadRowY(frame);
  fillRect(frame, P.G2, 0, y0, frame.width, SQUAD_ROW_H); // панель ряда (§4.12.1)
  const players = snap.players;
  const leadId = snap.leadPlayerId;
  const blinkTick = tick ?? snap.tick; // мигание тревоги — по тику HUD-откликов (SUMWOLF-375)
  for (let seat = 0; seat < players.length && seat < SEAT_ACCENTS.length; seat++) {
    drawCell(frame, ft, snap, players[seat]!, seat as PlayerId, seat * SQUAD_CELL_W, y0, seat === leadId, isLost(lost, seat), blinkTick);
  }
}

/** Место в списке потерянных (маленький список, без множества на кадр). */
function isLost(lost: readonly PlayerId[] | undefined, seat: number): boolean {
  if (lost === undefined) return false;
  for (let i = 0; i < lost.length; i++) if (lost[i] === seat) return true;
  return false;
}

/** Ячейка места: углубление, бюст, HP, бейдж, ресурс, крест связи, зачёркивание (§4.12.1). */
function drawCell(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  mate: PlayerSnapshot,
  seat: PlayerId,
  x0: number,
  y0: number,
  lead: boolean,
  lost: boolean,
  tick: number,
): void {
  // Углубление 2 px: верхняя и левая грани g0, нижняя и правая g4, лицо g1.
  fillRect(frame, P.G0, x0, y0, SQUAD_CELL_W, 2);
  fillRect(frame, P.G0, x0, y0, 2, SQUAD_ROW_H);
  fillRect(frame, P.G4, x0, y0 + 26, SQUAD_CELL_W, 2);
  fillRect(frame, P.G4, x0 + 62, y0, 2, SQUAD_ROW_H);
  fillRect(frame, P.G1, x0 + 2, y0 + 2, 60, 24);
  if (lead) {
    // Ведущий — внутренняя рамка 1 px g8 x1..62, y1..26 (двойная рамка — признак).
    fillRect(frame, P.G8, x0 + 1, y0 + 1, 62, 1);
    fillRect(frame, P.G8, x0 + 1, y0 + 26, 62, 1);
    fillRect(frame, P.G8, x0 + 1, y0 + 1, 1, 26);
    fillRect(frame, P.G8, x0 + 62, y0 + 1, 1, 26);
  }

  const dead = mate.dead;
  if (KNOWN_CLASSES.has(mate.classId)) blitBust(frame, x0 + 2, y0 + 2, busts.rail(mate.classId));

  const ratio = mate.maxHp > 0 ? mate.hp / mate.maxHp : 1;
  const state = valueState(ratio);
  const alarm = !dead && mate.maxHp > 0 && ratio <= HP_ALARM_RATIO;
  // HP число: от x 30 до правого края x 47, М-8 1× (§4.12.1). Погибший — 0.
  const hpText = HP_TEXT[Math.max(0, Math.min(100, Math.round(dead ? 0 : mate.hp)))]!;
  if (dead || !alarm || blink(tick)) {
    ft.draw(frame, hpText, x0 + 48 - ft.measure(hpText), y0 + 3, hudOpts(stateColor(state)));
  }
  // HP полоса 32×3: трек g3, заполнение слева направо; у живого с HP > 0 —
  // минимум 1 px; погибший — полоса пуста (§4.12.1).
  fillRect(frame, P.G3, x0 + 30, y0 + 14, 32, 3);
  if (!dead && mate.hp > 0) {
    const fill = Math.max(1, Math.min(32, Math.round((mate.hp / (mate.maxHp || 1)) * 32)));
    fillRect(frame, stateColor(state), x0 + 30, y0 + 14, fill, 3);
  }

  drawCompactResource(frame, ft, snap, mate, seat, x0, y0, dead);
  drawSeatBadge(frame, ft, seat, x0 + 54, y0 + 2);
  // Крест связи — живому с потерянным падом; гибель старше отключения (§4.12.1).
  if (!dead && lost) {
    const glyph = ft.icons.get('icon:cross-off');
    if (glyph !== undefined) ft.drawGlyph(frame, glyph, x0 + 2, y0 + 18, hudOpts(P.AMBER));
  }
  if (dead) drawStrike(frame, x0, y0);
}

/** Диагональное зачёркивание 1 px pelena4 из (1,1) в (62,26) поверх ячейки (§4.12.1). */
function drawStrike(frame: FrameBuffer, x0: number, y0: number): void {
  for (let col = 0; col <= STRIKE_DX; col++) {
    const row = 1 + Math.round((col * STRIKE_DY) / STRIKE_DX);
    fillRect(frame, P.PELENA4, x0 + 1 + col, y0 + row, 1, 1);
  }
}

/**
 * Цифровой бейдж Игрока N 8×10 по §2.10; у места 3 в ряду инверсия — лицо и
 * рамка `g8`, цифра `g0` (§4.12.1). Цифра «М-8» 1× с полем 1 px внутри плашки.
 */
function drawSeatBadge(frame: FrameBuffer, ft: FrameText, seat: PlayerId, x: number, y: number): void {
  const inverted = seat === 3;
  const face = inverted ? P.G8 : P.G0;
  const border = inverted ? P.G8 : P.G3;
  fillRect(frame, face, x, y, 8, 10);
  fillRect(frame, border, x, y, 8, 1);
  fillRect(frame, border, x, y + 9, 8, 1);
  fillRect(frame, border, x, y, 1, 10);
  fillRect(frame, border, x + 7, y, 1, 10);
  ft.draw(frame, SEAT_DIGITS[seat]!, x + 1, y + 1, hudOpts(inverted ? P.G0 : SEAT_ACCENTS[seat]!));
}

/**
 * Компактный ресурс (§4.12.1, высота 4): те же токены и доли, что у большой
 * ячейки 3 статусбара (resource.ts), но 10 сегментов 2×4 px с шагом 3 либо до
 * шести микропипсов 4×4 px с шагом 5; Разведчик — счёт «Убито» без полосы.
 * Регенерация Воина в ряду не мигает; Отказ Оператора — вся шкала pelena4.
 */
function drawCompactResource(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  mate: PlayerSnapshot,
  seat: PlayerId,
  x0: number,
  y0: number,
  dead: boolean,
): void {
  const balance = mate.classId in CLASSES ? CLASSES[mate.classId as keyof typeof CLASSES] : undefined;
  const x = x0 + 30;
  const y = y0 + 20;
  const value = dead ? 0 : mate.resource;
  const max = dead ? 0 : mate.resourceMax;
  switch (balance?.resource) {
    case 'shield':
    case 'aura': {
      // 10 сегментов 2×4 px с шагом 3: Воин Ордена — g8, Храмовник — g7.
      const fill = balance.resource === 'shield' ? P.G8 : P.G7;
      const lit = max > 0 ? Math.min(10, Math.ceil((value / max) * 10)) : 0;
      for (let i = 0; i < 10; i++) fillRect(frame, i < lit ? fill : P.G3, x + i * 3, y, 2, 4);
      return;
    }
    case 'heat': {
      // Зоны 1–5 plasma2, 6–8 amber, 9–10 pelena4; Отказ — ВСЯ шкала pelena4
      // (§4.12.1): иначе горящие зоны читались бы как полная шкала.
      const jammed = !dead && mate.perseusJammed === true;
      const lit = max > 0 ? Math.min(10, Math.ceil((value / max) * 10)) : 0;
      for (let i = 0; i < 10; i++) {
        const color = jammed ? P.PELENA4 : i < lit ? heatZone(i) : P.G3;
        fillRect(frame, color, x + i * 3, y, 2, 4);
      }
      return;
    }
    case 'adrenaline':
    case 'devices':
    case 'injectors': {
      // До 6 микропипсов 4×4 px с шагом 5: Адреналин rust3, Устройства и
      // Инъекторы g8, активное Устройство amber, пусто g3 (§4.12.1).
      const fill = balance.resource === 'adrenaline' ? P.RUST3 : P.G8;
      const active = balance.resource === 'devices' && !dead ? Math.min(6, countFields(snap)) : 0;
      const track = max > 0 ? Math.min(6, max) : Math.min(6, value);
      const rows = Math.min(6, Math.max(track, value + Math.min(active, Math.max(0, 6 - Math.max(value, track)))));
      for (let i = 0; i < rows; i++) {
        const color = i < value ? fill : i < value + active ? P.AMBER : P.G3;
        fillRect(frame, color, x + i * 5, y, 4, 4);
      }
      return;
    }
    default: {
      // Разведчик и класс не задан (фикстуры): счёт «Убито» М-8 1× g8, по
      // правому краю x 61; полосы нет (§4.12.1).
      const text = KILLS_TEXT[seat]!(dead ? 0 : mate.kills);
      ft.draw(frame, text, x0 + 62 - ft.measure(text), y0 + 19, hudOpts(P.G8));
    }
  }
}

/** Цвет зажжённого сегмента Перегрева по зоне (§4.9.4: 1–5 циан, 6–8 янтарь, 9–10 багровый). */
function heatZone(index: number): number {
  return index < 5 ? P.PLASMA2 : index < 8 ? P.AMBER : P.PELENA4;
}

/** Число Силовых полей Инженера на карте (сущности kind 'field'), как в ресурсе статусбара. */
function countFields(snap: Snapshot): number {
  let count = 0;
  const entities = snap.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
    if (e.kind === 'field' && !e.dead) count++;
  }
  return count;
}
