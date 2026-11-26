/**
 * Рендер игры на Canvas 2D (ADR-0001): рейкастер из render/engine рисует
 * внутренний кадр 320×200 в ImageData, апскейл до экрана — nearest-neighbor
 * средствами CSS (image-rendering: pixelated в index.html).
 *
 * Контракт sim↔render (SPEC.md): draw(snap) — чистая функция от снапшота.
 * Камера — позиция и угол оперативника, мир — карта, двери и сущности из
 * снапшота. Никакого доступа к состоянию sim и ничего создающегося в кадре:
 * горячий цикл движка не аллоцирует ни в каком тире V8 (SUMWOLF-28).
 *
 * Порядок кадра (ADR-0001): 3D-вид → оверлей (Renderer.setOverlay — HUD и
 * прочее поверх вида) → putImageData. Между оверлеем и putImageData место
 * эффектам кадра — колормапам и Деградации (DESIGN.md §2.8, §5.3): они
 * действуют на весь кадр, HUD включительно.
 *
 * Геометрия кадра (DESIGN.md §4.1, ADR-0005): 3D-вид занимает в кадре
 * прямоугольник VIEW_3D — здесь он единственный раз уходит движку (опция
 * viewport); нижняя полоса кадра — статусбар, её заливает оверлей. Движок
 * проекцию ведёт от ширины кадра — один фокус на обеих осях (DESIGN.md §11.5),
 * вид для него — окно: горизонт — середина вида.
 *
 * Точка сборки движка (ADR-0004): движок не знает палитры, текстур и шрифта —
 * всё это собирается здесь, в единственном модуле, что соединяет движок с
 * src/assets и src/render/palette.ts:
 *  - стиль кадра — из токенов «П-32» (DESIGN.md §2.5, §2.7);
 *  - заглушка-ошибка — для ячеек и спрайтов с незаданным id текстуры;
 *  - текстуры стен и дверей, текстуры и таблица спрайтов — генераторы src/assets;
 *  - шрифт «М-8» и иконки HUD — генератор src/assets/font.ts.
 */
import { VIEW_3D, type FrameOverlay, type Renderer } from './renderer';
import {
  Camera,
  FrameBuffer,
  Raycaster,
  SnapshotWorld,
  TEX_SIZE,
  VIEW_H,
  VIEW_W,
  createTexture,
  drawGlyph,
  drawText,
  measureText,
  type DrawTextOptions,
  type Glyph,
  type GlyphAtlas,
  type RenderStyle,
  type TextScaleOptions,
  type Texture,
} from './engine';
import { createSpriteTextures, createWallTextures } from '../assets/textures';
import { createSpriteTable } from '../assets/sprites';
import { createFontM8, createHudIcons } from '../assets/font';
import { P } from './palette';
import type { Snapshot } from '../sim/types';

/**
 * Стиль кадра — зона A «Рубеж» (DESIGN.md §2.5, §2.7): пол `g2`, потолок `g1`;
 * dark-near 1.0 клетки, dark-far 18, dark-levels 16, side-shade 0.72.
 *
 * Объект стабильный и замороженный: движок сравнивает стиль с прошлым кадром
 * по значениям и пересчитывает производные только при реальном изменении, а
 * сборщик не аллоцирует на кадр (ADR-0004). Другая зона Рейда или класс
 * оперативника — ещё один такой же объект, передаваемый пятым аргументом
 * Raycaster.render(); в v1 стиль один на Рейд.
 */
const ZONE_RUBEZH_STYLE: RenderStyle = Object.freeze({
  floor: P.G2,
  ceiling: P.G1,
  darkNear: 1,
  darkFar: 18,
  darkLevels: 16,
  darkSideFactor: 0.72,
});

/**
 * Заглушка-ошибка (DESIGN.md §2.8, ADR-0004 п. 11): шахматка `pelena4` / `g8`,
 * клетка 16×16 текселов, — для стен, дверей и спрайтов с незаданным id.
 *
 * Незаданный id обязан быть виден сразу и не имеет права замаскироваться под
 * игру. Шахматка, а не сплошная заливка: узор — признак кроме цвета, и он
 * переживает колормапы кадра. Пара токенов — та, которой нет на стенах ни в
 * одной зоне: `pelena4` на стене — исключение именно для заглушки (§2.5).
 * Сплошной `pelena3` не годится: в зоне C «Логово» это легальная стена, и
 * ошибка растворится в логове, а в зонах A и B сымитирует «игрок глубоко».
 *
 * Для движка это обычная текстура без маски: она затемняется по дистанции
 * вместе со всем кадром (ADR-0004 п. 11).
 */
function createMissingTexture(): Texture {
  return createTexture(TEX_SIZE, TEX_SIZE, (x, y) => (((x >> 4) + (y >> 4)) & 1) === 0 ? P.PELENA4 : P.G8);
}

/** Текст и глифы кадра — собранный шрифт «М-8», иконки HUD и операции движка. */
export interface FrameText {
  /** Атлас шрифта «М-8»: знаки по одному символу, метрики клетки 6×8. */
  readonly atlas: GlyphAtlas;
  /** Иконки HUD 8×8 по ключам `icon:<имя>` (src/assets/font.ts). */
  readonly icons: ReadonlyMap<string, Glyph>;
  /** Ширина строки в px кадра (measureText движка). */
  measure(text: string, options?: TextScaleOptions): number;
  /** Строка шрифтом «М-8»; возвращает ширину строки в px кадра. */
  draw(frame: FrameBuffer, text: string, x: number, y: number, options: DrawTextOptions): number;
  /** Один глиф — знак атласа или иконка HUD; true — хотя бы один пиксель попал в кадр. */
  drawGlyph(frame: FrameBuffer, glyph: Glyph, x: number, y: number, options: DrawTextOptions): boolean;
}

function assembleFrameText(): FrameText {
  const atlas = createFontM8();
  const icons = createHudIcons();
  return Object.freeze({
    atlas,
    icons,
    measure: (text: string, options?: TextScaleOptions): number => measureText(atlas, text, options),
    draw: (frame: FrameBuffer, text: string, x: number, y: number, options: DrawTextOptions): number =>
      drawText(frame, atlas, text, x, y, options),
    drawGlyph,
  });
}

/**
 * Текст кадра для сборщика HUD (SUMWOLF-8).
 *
 * Доступ к тексту — отдельно от интерфейса Renderer: тот знает только слот
 * оверлея (FrameOverlay) и не знает ни шрифта, ни HUD. Сборщик HUD получает
 * кадр движка (FrameBuffer) от рендера — в вызове оверлея — и рисует в него
 * этими операциями; сам объект состояния не держит. Цвет — токен палитры, его
 * задаёт вызывающий: у текста кадра нет ни своих токенов, ни затемнения по
 * дистанции.
 */
export const frameText: FrameText = assembleFrameText();

export class CanvasRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly frame: FrameBuffer;
  private readonly camera = new Camera();
  private readonly world = new SnapshotWorld(createSpriteTable());
  private readonly raycaster: Raycaster;
  /** Оверлей кадра (Renderer.setOverlay): рисуется поверх 3D-вида до putImageData. */
  private overlay: FrameOverlay | null = null;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D-контекст недоступен');
    this.ctx = ctx;
    this.image = ctx.createImageData(VIEW_W, VIEW_H);
    this.frame = FrameBuffer.fromImageData(this.image);
    this.raycaster = new Raycaster({
      width: VIEW_W,
      height: VIEW_H,
      // 3D-вид — окно в кадре (ADR-0005): проекция остаётся от кадра, горизонт —
      // середина вида; полосу статусбара под видом заливает оверлей.
      viewport: VIEW_3D,
      style: ZONE_RUBEZH_STYLE,
      missingTexture: createMissingTexture(),
      textures: createWallTextures(),
      spriteTextures: createSpriteTextures(),
    });
  }

  /** Слот оверлея: null или не задан — кадр только с 3D-видом. */
  setOverlay(overlay?: FrameOverlay | null): void {
    this.overlay = overlay ?? null;
  }

  draw(snap: Snapshot): void {
    this.world.setMap(snap.map);
    this.world.setDoors(snap.doors);
    this.camera.set(snap.player.x, snap.player.y, snap.player.angle);
    this.raycaster.render(this.frame, this.world, this.camera, this.world.sprites(snap.entities));
    // 3D-вид → оверлей → putImageData. Слот читается один раз: смена оверлея
    // изнутри оверлея действует со следующего кадра.
    this.overlay?.(this.frame, snap);
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Слушателей и WebGL-контекстов нет; интерфейс единый для будущих рендеров. */
  dispose(): void {}
}
