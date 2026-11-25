/**
 * Заглушка рендера для скелета (SUMWOLF-1): 2D top-down вид карты и
 * оперативника. ЭТО НЕ РЕЙКАСТЕР — рейкастер (ADR-0001) приходит в
 * SUMWOLF-2 и реализует тот же интерфейс Renderer. Заглушка сознательно
 * идёт через тот же конвейер, что и будущий рейкастер — заполнение
 * ImageData 320×200 → putImageData → upscale nearest-neighbor средствами
 * CSS (image-rendering: pixelated в index.html).
 */
import type { Renderer } from './renderer';
import { PALETTE, type Color } from './palette';
import type { Snapshot } from '../sim/types';

/** Внутреннее разрешение кадра (ADR-0001). */
const VIEW_W = 320;
const VIEW_H = 200;

/** Размер клетки на экране: 16 клеток × 12 px = 192, центрируем в 320×200. */
const CELL_PX = 12;

export class CanvasRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly buf: Uint8ClampedArray;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D-контекст недоступен');
    this.ctx = ctx;
    this.image = ctx.createImageData(VIEW_W, VIEW_H);
    this.buf = this.image.data;
  }

  draw(snap: Snapshot): void {
    this.fillRect(0, 0, VIEW_W, VIEW_H, PALETTE.floor);

    const map = snap.map;
    const offX = Math.trunc((VIEW_W - map.width * CELL_PX) / 2);
    const offY = Math.trunc((VIEW_H - map.height * CELL_PX) / 2);

    for (let cy = 0; cy < map.height; cy++) {
      for (let cx = 0; cx < map.width; cx++) {
        const px = offX + cx * CELL_PX;
        const py = offY + cy * CELL_PX;
        const cell = map.cells[cy * map.width + cx] ?? 0;
        this.fillRect(px, py, CELL_PX, CELL_PX, cell !== 0 ? PALETTE.wall : PALETTE.floor);
        this.fillRect(px, py, CELL_PX, 1, PALETTE.grid); // верхняя кромка клетки
        this.fillRect(px, py, 1, CELL_PX, PALETTE.grid); // левая кромка клетки
      }
    }

    this.drawPlayer(offX, offY, snap);
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Оперативник: квадрат-корпус + указатель взгляда. */
  private drawPlayer(offX: number, offY: number, snap: Snapshot): void {
    const p = snap.player;
    const cx = offX + p.x * CELL_PX;
    const cy = offY + p.y * CELL_PX;
    this.fillRect(Math.round(cx) - 2, Math.round(cy) - 2, 5, 5, PALETTE.player);

    const len = CELL_PX * 0.75;
    for (let t = 3; t <= len; t += 0.5) {
      const gx = Math.round(cx + Math.cos(p.angle) * t);
      const gy = Math.round(cy + Math.sin(p.angle) * t);
      this.fillRect(gx, gy, 1, 1, PALETTE.gaze);
    }
  }

  /** Прямоугольник в буфер кадра (без вызовов Canvas API — только пиксели). */
  private fillRect(x: number, y: number, w: number, h: number, color: Color): void {
    const r = (color >> 16) & 0xff;
    const g = (color >> 8) & 0xff;
    const b = color & 0xff;
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(VIEW_W, x + w);
    const y1 = Math.min(VIEW_H, y + h);
    for (let py = y0; py < y1; py++) {
      let i = (py * VIEW_W + x0) * 4;
      for (let px = x0; px < x1; px++) {
        this.buf[i] = r;
        this.buf[i + 1] = g;
        this.buf[i + 2] = b;
        this.buf[i + 3] = 255;
        i += 4;
      }
    }
  }

  /** В Resources freeing нет нужды; интерфейс единый для будущих рендеров. */
  dispose(): void {}
}
