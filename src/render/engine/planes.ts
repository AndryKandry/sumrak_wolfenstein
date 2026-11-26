/**
 * Пол и потолок: сплошной цвет с затемнением по дистанции (floor-casting в v1
 * не нужен — ADR-0001/SPEC). Дистанция строки экрана известна из геометрии:
 * глаз на середине высоты стены, строка дальше от горизонта — ближе к ногам.
 * Цвета строк считаются один раз, готовыми цветами заливается 3D-вид —
 * прямоугольник кадра (ADR-0005): горизонт — середина вида, высота глаз — от
 * фокуса проекции (половина высоты стены); вне вида движок не пишет.
 *
 * Без аллокаций в цикле (SUMWOLF-28): цвета строк хранятся в int32-виде.
 * Непрозрачный пиксель как Uint32 (0xFFxxxxxx) не влезает в Smi, и на вызове
 * fill V8 боксит его в HeapNumber — по аллокации на каждый отрезок строк. Тот
 * же пиксель как int32 — Smi; Uint32Array.fill принимает его теми же битами.
 */
import { toPixel, shadeInt32 } from './pixel';
import type { FrameBuffer, Viewport } from './frame';
import type { DistanceShading } from './shading';
import type { RenderStyle } from './style';
import { WALL_HEIGHT } from './world';


export class PlaneRenderer {
  /**
   * Готовый пиксель каждой строки в int32-виде (те же биты, что у пикселя кадра):
   * верхняя половина — потолок, нижняя — пол.
   */
  private readonly rowColor: Int32Array;
  /** Прямоугольник кадра, в котором рисуются пол и потолок (ADR-0005). */
  private readonly viewport: Viewport;

  constructor(height: number, focal: number, viewport: Viewport, style: RenderStyle, shading: DistanceShading) {
    this.viewport = viewport;
    this.rowColor = new Int32Array(height);
    const floor = toPixel(style.floor);
    const ceiling = toPixel(style.ceiling);
    // Горизонт — середина ВИДА (ADR-0005).
    const horizon = viewport.y + viewport.height / 2;
    // Пиксельный сдвиг строки от горизонта ↔ дистанция: d = (высота глаз в пикселях) / сдвиг.
    // Глаз — на середине высоты стены: WALL_HEIGHT × focal / 2 px над полом (тот же
    // фокус, что по горизонтали — ADR-0005 п. 4; на кадре 320 это ≈ 123 px).
    const eye = (WALL_HEIGHT * focal) / 2;
    for (let y = viewport.y; y < viewport.y + viewport.height; y++) {
      const isCeiling = y + 0.5 < horizon;
      const shift = isCeiling ? horizon - (y + 0.5) : y + 0.5 - horizon;
      const dist = eye / shift;
      this.rowColor[y] = shadeInt32(isCeiling ? ceiling : floor, shading.factor(dist));
    }
  }

  /** Залить 3D-вид полом и потолком (фон для стен и спрайтов); вне вида — не писать. */
  draw(frame: FrameBuffer): void {
    const buf = frame.pixels;
    const width = frame.width;
    const colors = this.rowColor;
    const x = this.viewport.x;
    const yEnd = this.viewport.y + this.viewport.height;
    // Вид во всю ширину кадра — одинаковые соседние строки (у горизонта — чёрные)
    // заливаем одной операцией.
    const full = x === 0 && this.viewport.width === width;
    let y = this.viewport.y;
    while (y < yEnd) {
      const color = colors[y] ?? 0;
      let end = y + 1;
      while (end < yEnd && colors[end] === color) end++;
      if (full) {
        buf.fill(color, y * width, end * width);
      } else {
        for (let row = y; row < end; row++) buf.fill(color, row * width + x, row * width + x + this.viewport.width);
      }
      y = end;
    }
  }
}
