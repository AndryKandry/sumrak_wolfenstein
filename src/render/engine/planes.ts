/**
 * Пол и потолок: сплошной цвет с затемнением по дистанции (floor-casting в v1
 * не нужен — ADR-0001/SPEC). Дистанция строки экрана известна из геометрии:
 * глаз на середине высоты стены, строка дальше от горизонта — ближе к ногам.
 * Цвета строк считаются один раз, кадр заполняется готовыми цветами.
 */
import { toPixel, shadePixel } from './pixel';
import type { FrameBuffer } from './frame';
import type { DistanceShading } from './shading';
import type { RenderStyle } from './style';
import { WALL_HEIGHT } from './world';


export class PlaneRenderer {
  /** Готовый пиксель каждой строки: верхняя половина — потолок, нижняя — пол. */
  private readonly rowColor: Uint32Array;
  private readonly height: number;

  constructor(height: number, style: RenderStyle, shading: DistanceShading) {
    this.height = height;
    this.rowColor = new Uint32Array(height);
    const floor = toPixel(style.floor);
    const ceiling = toPixel(style.ceiling);
    const horizon = height / 2;
    // Пиксельный сдвиг строки от горизонта ↔ дистанция: d = (высота глаз в пикселях) / сдвиг.
    const eye = (WALL_HEIGHT * height) / 2;
    for (let y = 0; y < height; y++) {
      const isCeiling = y < horizon;
      const shift = isCeiling ? horizon - (y + 0.5) : y + 0.5 - horizon;
      const dist = eye / shift;
      this.rowColor[y] = shadePixel(isCeiling ? ceiling : floor, shading.factor(dist));
    }
  }

  /** Залить кадр полом и потолком (фон для стен и спрайтов). */
  draw(frame: FrameBuffer): void {
    const buf = frame.pixels;
    const width = frame.width;
    const colors = this.rowColor;
    let y = 0;
    while (y < this.height) {
      const color = colors[y] ?? 0;
      // Одинаковые соседние строки (у горизонта — чёрные) заливаем одной операцией.
      let end = y + 1;
      while (end < this.height && colors[end] === color) end++;
      buf.fill(color, y * width, end * width);
      y = end;
    }
  }
}
