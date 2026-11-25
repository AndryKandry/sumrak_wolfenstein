/**
 * Рендер игры на Canvas 2D (ADR-0001): рейкастер из render/engine рисует
 * внутренний кадр 320×200 в ImageData, апскейл до экрана — nearest-neighbor
 * средствами CSS (image-rendering: pixelated в index.html).
 *
 * Контракт sim↔render (SPEC.md): draw(snap) — чистая функция от снапшота.
 * Камера — позиция и угол оперативника, мир — карта из снапшота. Никакого
 * доступа к состоянию sim и ничего создающегося в кадре.
 */
import type { Renderer } from './renderer';
import { Camera, FrameBuffer, Raycaster, SnapshotWorld, VIEW_H, VIEW_W, type EngineSprite } from './engine';
import { createSpriteTextures, createWallTextures } from '../assets/textures';
import type { Snapshot } from '../sim/types';

/** Спрайтов в снапшоте пока нет (сущности — SUMWOLF-4): движку передаётся пустой список. */
const NO_SPRITES: readonly EngineSprite[] = [];

export class CanvasRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly frame: FrameBuffer;
  private readonly camera = new Camera();
  private readonly world = new SnapshotWorld();
  private readonly raycaster: Raycaster;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D-контекст недоступен');
    this.ctx = ctx;
    this.image = ctx.createImageData(VIEW_W, VIEW_H);
    this.frame = FrameBuffer.fromImageData(this.image);
    // Текстуры пока PROVISIONAL (assets/textures.ts) — заменит SUMWOLF-3.
    this.raycaster = new Raycaster({
      width: VIEW_W,
      height: VIEW_H,
      textures: createWallTextures(),
      spriteTextures: createSpriteTextures(),
    });
  }

  draw(snap: Snapshot): void {
    this.world.setMap(snap.map);
    this.camera.set(snap.player.x, snap.player.y, snap.player.angle);
    this.raycaster.render(this.frame, this.world, this.camera, NO_SPRITES);
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Слушателей и WebGL-контекстов нет; интерфейс единый для будущих рендеров. */
  dispose(): void {}
}
