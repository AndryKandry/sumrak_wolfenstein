/**
 * Фасад движка: один вызов render() — один кадр (ADR-0001).
 *
 * Движок не хранит состояние мира: мир, камера и спрайты передаются на каждом
 * кадре, внутри — только переиспользуемые буферы (без аллокаций в цикле).
 * Порядок: пол и потолок → стены (заполняют z-буфер) → спрайты.
 */
import { PALETTE } from '../palette';
import type { Camera } from './camera';
import type { FrameBuffer } from './frame';
import { PlaneRenderer } from './planes';
import { createTexture, TEX_SIZE, type Texture } from './texture';
import { SpriteRenderer, type EngineSprite } from './sprites';
import { DistanceShading } from './shading';
import { createDefaultStyle, type RenderStyle } from './style';
import { WallRenderer } from './walls';
import type { EngineWorld } from './world';

const NO_SPRITES: readonly EngineSprite[] = [];

export interface RaycasterOptions {
  /** Размер кадра в пикселях. */
  readonly width: number;
  readonly height: number;
  /** Переопределения стиля; недостающее — createDefaultStyle(). */
  readonly style?: Partial<RenderStyle>;
  /** Текстуры стен и дверей по id (индекс = id). */
  readonly textures?: readonly Texture[];
  /** Текстуры спрайтов по id (индекс = id). */
  readonly spriteTextures?: readonly Texture[];
}

export class Raycaster {
  readonly width: number;
  readonly height: number;
  readonly style: RenderStyle;
  readonly shading: DistanceShading;

  private readonly planes: PlaneRenderer;
  private readonly walls: WallRenderer;
  private readonly sprites: SpriteRenderer;

  constructor(options: RaycasterOptions) {
    this.width = options.width;
    this.height = options.height;
    this.style = { ...createDefaultStyle(), ...options.style };
    this.shading = new DistanceShading(
      this.style.darkNear,
      this.style.darkFar,
      this.style.darkLevels,
      this.style.darkSideFactor,
    );
    // Текстура-ошибка: подсвечивает ячейку/спрайт с незаданным id.
    const missing = createTexture(TEX_SIZE, TEX_SIZE, () => PALETTE.danger);
    this.planes = new PlaneRenderer(this.height, this.style, this.shading);
    this.walls = new WallRenderer(this.width, this.height, missing);
    this.sprites = new SpriteRenderer(this.width, this.height, missing);
    if (options.textures) this.walls.setTextures(options.textures);
    if (options.spriteTextures) this.sprites.setTextures(options.spriteTextures);
  }

  /** Текстуры стен и дверей по id (индекс = id). */
  setTextures(textures: readonly Texture[]): void {
    this.walls.setTextures(textures);
  }

  /** Текстуры спрайтов по id (индекс = id). */
  setSpriteTextures(textures: readonly Texture[]): void {
    this.sprites.setTextures(textures);
  }

  /** z-буфер последнего кадра: перпендикулярная дистанция до стены по столбцам. */
  get zBuffer(): Float32Array {
    return this.walls.zBuffer;
  }

  /** Нарисовать кадр. */
  render(
    frame: FrameBuffer,
    world: EngineWorld,
    camera: Camera,
    sprites: readonly EngineSprite[] = NO_SPRITES,
  ): void {
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, движок ${this.width}×${this.height}`);
    }
    this.planes.draw(frame);
    this.walls.draw(frame, world, camera, this.shading);
    this.sprites.draw(frame, camera, sprites, this.walls.zBuffer, this.shading);
  }
}
