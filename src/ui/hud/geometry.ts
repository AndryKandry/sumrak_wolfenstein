/**
 * Геометрия статусбара HUD и пиксельные примитивы кадра (SUMWOLF-8,
 * DESIGN v1.3 §4.9, §4.9.1 — сетка ячеек v1.1).
 *
 * Статусбар — нижние 40 px кадра (y 160–199); 3D-вид — над ним. Верх бара
 * берётся из VIEW_3D (ADR-0005: числа 160/80 в src/ui пишутся один раз —
 * здесь), пиксели за пределами бара оверлей не трогает, кроме собственных
 * оверлеев вида (view.ts).
 *
 * Примитив «залить прямоугольник» в публичной поверхности движка пока не
 * заведён (комментарий к SUMWOLF-8: слот engine-dev) — локальный fillRect
 * пишет в FrameBuffer.pixels напрямую. Когда примитив появится в движке,
 * вызовы переезжают на него без правки логики HUD.
 *
 * Аллокации на кадре (SUMWOLF-84, правило то же, что у движка — SUMWOLF-28):
 * ячейки посчитаны один раз при загрузке модуля — cell() отдаёт готовую
 * запись; fillRect переводит токен в int32-вид пикселя (0xFFxxxxxx не влезает
 * в Smi и боксится в HeapNumber на каждой границе вызова, int32 того же
 * пикселя — Smi; биты в буфере одни и те же).
 */
import { VIEW_3D } from '../../render/renderer';
import { FrameBuffer } from '../../render/engine/frame';
import { toPixel, type Rgb } from '../../render/engine/pixel';

/** Верх статусбара — нижняя строка 3D-вида + 1. */
export const BAR_Y = VIEW_3D.y + VIEW_3D.height;
/** Высота статусбара, px (DESIGN §4.1). */
export const BAR_H = 40;

/** Индекс ячейки статусбара (§4.9.1: 1..7 в таблице, в коде 0..6). */
export type CellIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Сетка ячеек v1.1: ширины 68/56/68/42/30/28/28 сходятся к 320 (§4.9.1). */
const CELL_W = [68, 56, 68, 42, 30, 28, 28] as const;

/** Ряды ячейки — от верха бара (§4.9.1): углубление 3–36, лицо 4–35. */
export const CELL_TOP = 3;
export const CELL_BOTTOM = 36;
export const FACE_TOP = 4;
export const FACE_BOTTOM = 35;

/** Ряды текста — от верха бара (§4.9.1): подписи 1× на ряду 8, значения 2× на 18. */
export const LABEL_ROW = 8;
export const VALUE_ROW = 18;

/** Прямоугольник ячейки: x — левый край углубления, лицо — x+1..x+w-2. */
export interface CellRect {
  readonly index: CellIndex;
  readonly x: number;
  readonly width: number;
  readonly faceL: number;
  readonly faceR: number;
}

/**
 * Геометрия всех ячеек, посчитанная один раз (SUMWOLF-84): cell() на кадре
 * возвращает готовую запись вместо литерала-объекта. Записи разделяемые —
 * потребители их не меняют.
 */
const CELLS: readonly CellRect[] = CELL_W.map((width, i) => {
  const index = i as CellIndex;
  let x = 0;
  for (let j = 0; j < index; j++) x += CELL_W[j]!;
  return Object.freeze({ index, x, width, faceL: x + 1, faceR: x + width - 2 });
});

/** Геометрия ячейки по индексу (§4.9.1): углубление во всю ширину, лицо на 2 px уже. */
export function cell(index: CellIndex): CellRect {
  return CELLS[index]!;
}

/**
 * Залить прямоугольник кадра цветом-токеном (см. шапку: слот engine-dev).
 * Отрицательные ширина/высота допустимы — прямоугольник зеркалится (прицел
 * рисует руки в обе стороны одной операцией).
 */
export function fillRect(frame: FrameBuffer, color: Rgb, x: number, y: number, w: number, h: number): void {
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  if (w <= 0 || h <= 0) return;
  const x0 = Math.max(x, 0);
  const y0 = Math.max(y, 0);
  const x1 = Math.min(x + w, frame.width);
  const y1 = Math.min(y + h, frame.height);
  if (x0 >= x1 || y0 >= y1) return;
  // int32-вид пикселя (SUMWOLF-84): Uint32 непрозрачного пикселя боксится в
  // HeapNumber, int32 тех же битов — Smi. Uint32Array.fill пишет биты как есть.
  const pixel = toPixel(color) | 0;
  const buf = frame.pixels;
  for (let row = y0; row < y1; row++) buf.fill(pixel, row * frame.width + x0, row * frame.width + x1);
}
