/**
 * Фасад движка: один вызов render() — один кадр (ADR-0001).
 *
 * Движок не хранит состояние мира: мир, камера и спрайты передаются на каждом
 * кадре, внутри — только переиспользуемые буферы (без аллокаций в цикле).
 * Порядок: пол и потолок → стены (заполняют z-буфер) → спрайты.
 *
 * Стиль и заглушка-ошибка приходят извне (style.ts, ADR-0004): движок не знает
 * палитры. Недостающее заменяется нейтральными значениями — без цвета.
 */
import type { Camera } from './camera';
import type { FrameBuffer, Viewport } from './frame';
import { PlaneRenderer } from './planes';
import { createTexture, TEX_SIZE, type Texture } from './texture';
import { SpriteRenderer, type EngineSprite } from './sprites';
import { DistanceShading } from './shading';
import { NEUTRAL_STYLE, sameStyle, type RenderStyle } from './style';
import { WallRenderer } from './walls';
import type { EngineWorld } from './world';

const NO_SPRITES: readonly EngineSprite[] = [];

export interface RaycasterOptions {
  /** Размер кадра в пикселях. */
  readonly width: number;
  readonly height: number;
  /**
   * Базовый стиль кадра. Не передан — нейтральный (NEUTRAL_STYLE, без цвета):
   * сборщик игры обязан передать стиль из палитры дизайн-системы.
   */
  readonly style?: RenderStyle;
  /**
   * Заглушка-ошибка: подсвечивает ячейку/спрайт с незаданным id. Не передана —
   * нейтральная чёрная. Цвет заглушки — токен палитры, выбирает сборщик.
   */
  readonly missingTexture?: Texture;
  /** Текстуры стен и дверей по id (индекс = id). */
  readonly textures?: readonly Texture[];
  /** Текстуры спрайтов по id (индекс = id). */
  readonly spriteTextures?: readonly Texture[];
  /**
   * Прямоугольник кадра, в котором рисуется 3D-вид, px (ADR-0005). Не задан —
   * весь кадр. Горизонт — середина вида: viewport.y + viewport.height / 2.
   * Проекция от прямоугольника не зависит: высота стены и угол обзора заданы
   * размером КАДРА (width, height) — вид это окно в той же проекции, а не
   * вторая камера. Вне прямоугольника движок не пишет ни пикселя: это место
   * оверлея (статусбар). Движок копирует прямоугольник: менять объект после
   * создания бесполезно, другой прямоугольник — другой экземпляр.
   */
  readonly viewport?: Viewport;
}

/** Нейтральная заглушка-ошибка: сплошной чёрный, без токенов палитры. */
function createNeutralMissingTexture(): Texture {
  return createTexture(TEX_SIZE, TEX_SIZE, () => 0x000000);
}

export class Raycaster {
  readonly width: number;
  readonly height: number;
  /** Стиль последнего применённого кадра (копия: сборщик может менять свой объект). */
  private styleValue!: RenderStyle;
  /** Затемнение для styleValue. */
  private shadingValue!: DistanceShading;
  /** Цвета строк для styleValue; пересоздаётся только при смене стиля. */
  private planes!: PlaneRenderer;
  private readonly walls: WallRenderer;
  private readonly sprites: SpriteRenderer;

  constructor(options: RaycasterOptions) {
    this.width = options.width;
    this.height = options.height;
    const missing = options.missingTexture ?? createNeutralMissingTexture();
    // styleValue, shadingValue и planes назначает applyStyle.
    this.applyStyle(options.style ?? NEUTRAL_STYLE);
    this.walls = new WallRenderer(this.width, this.height, missing);
    this.sprites = new SpriteRenderer(this.width, this.height, missing);
    if (options.textures) this.walls.setTextures(options.textures);
    if (options.spriteTextures) this.sprites.setTextures(options.spriteTextures);
  }

  /** Стиль последнего применённого кадра. */
  get style(): RenderStyle {
    return this.styleValue;
  }

  /** Затемнение последнего применённого кадра. */
  get shading(): DistanceShading {
    return this.shadingValue;
  }

  /**
   * Применить стиль: пересчитать производные (таблицу ступеней, цвета строк).
   * Аллокации — только при смене стиля; пока стиль тот же, кадр их не создаёт.
   * Недопустимые параметры отбрасывает конструктор DistanceShading.
   */
  private applyStyle(style: RenderStyle): void {
    const shading = new DistanceShading(
      style.darkNear,
      style.darkFar,
      style.darkLevels,
      style.darkSideFactor,
    );
    this.styleValue = { ...style };
    this.shadingValue = shading;
    this.planes = new PlaneRenderer(this.height, this.styleValue, shading);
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

  /**
   * Нарисовать кадр. Стиль можно передать на кадр (зона Рейда, класс
   * оперативника): при отличии от прошлого кадра производные пересчитываются.
   */
  render(
    frame: FrameBuffer,
    world: EngineWorld,
    camera: Camera,
    sprites: readonly EngineSprite[] = NO_SPRITES,
    style: RenderStyle = this.styleValue,
  ): void {
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, движок ${this.width}×${this.height}`);
    }
    if (!sameStyle(style, this.styleValue)) this.applyStyle(style);
    this.planes.draw(frame);
    this.walls.draw(frame, world, camera, this.shadingValue);
    this.sprites.draw(frame, camera, sprites, this.walls.zBuffer, this.shadingValue);
  }
}
