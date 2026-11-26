/**
 * Рендер игры на Canvas 2D (ADR-0001): рейкастер из render/engine рисует
 * внутренний кадр 320×200 в ImageData, апскейл до экрана — nearest-neighbor
 * средствами CSS (image-rendering: pixelated в index.html).
 *
 * Контракт sim↔render (SPEC.md): draw(snap) — чистая функция от снапшота.
 * Камера — позиция и угол оперативника, мир — карта, двери, сущности и снаряды
 * из снапшота. Никакого доступа к состоянию sim и ничего создающегося в кадре:
 * горячий цикл движка не аллоцирует ни в каком тире V8 (SUMWOLF-28).
 *
 * Порядок кадра (ADR-0001): 3D-вид → оверлей (Renderer.setOverlay — HUD и
 * прочее поверх вида) → эффекты кадра → putImageData. Эффекты идут после
 * оверлея и действуют на кадр поверх HUD (DESIGN.md §2.8, §5.3). Пока эффект
 * один — Деградация (полоса Пелены по остатку Таймера необратимости):
 *  - считается от краёв всего кадра и ложится поверх HUD внутри 3D-вида;
 *  - не пишет вне вьюпорта (статусбар — владение оверлея, ADR-0005) и внутри
 *    неприкосновенного прямоугольника §5.3 — центр вида с прицелом;
 *  - включается и выключается здесь, в draw(): только пока Рейд идёт — с
 *    исходом (snap.outcome) игра уходит на экран вне Рейда, где Деградации
 *    нет (§5.3 «Выключено»). Отдельного слота в Renderer эффекту не нужно:
 *    от снапшота зависит всё, что ему надо.
 *
 * Геометрия кадра (DESIGN.md §4.1, ADR-0005): 3D-вид занимает в кадре
 * прямоугольник VIEW_3D — здесь он единственный раз уходит движку (опция
 * viewport); нижняя полоса кадра — статусбар, её заливает оверлей. Движок
 * проекцию ведёт от ширины кадра — один фокус на обеих осях (DESIGN.md §11.5),
 * вид для него — окно: горизонт — середина вида.
 *
 * Точка сборки движка (ADR-0004): движок не знает палитры, текстур и шрифта —
 * всё это собирается здесь, в единственном модуле, что соединяет движок с
 * src/assets и src/render/palette.ts (а пороги Деградации — справочные [К]
 * из src/sim/data/stats.ts: читать их сборщику разрешено, ADR-0004 п. 13):
 *  - стиль кадра — из токенов «П-32» (DESIGN.md §2.5, §2.7);
 *  - заглушка-ошибка — для ячеек и спрайтов с незаданным id текстуры;
 *  - текстуры стен и дверей, текстуры и таблица спрайтов — генераторы src/assets;
 *  - шрифт «М-8» и иконки HUD — генератор src/assets/font.ts;
 *  - стиль Деградации — токены материала и канонические числа §5.3; пороги
 *    стадий — [К] из данных баланса (TIMER, src/sim/data/stats.ts).
 */
import { VIEW_3D, type FrameOverlay, type Renderer } from './renderer';
import {
  Camera,
  Degradation,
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
  type DegradationStyle,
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
import { TICKS_PER_SEC, TIMER } from '../sim/data/stats';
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

/** Шаг шума Деградации, мс: --noise-tick (DESIGN.md §5.1). */
const NOISE_TICK_MS = 100;

/** Запрос reduced motion (DESIGN.md §5.5): у Деградации полоса становится статичной. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Стиль Деградации (DESIGN.md §5.3) — канонические числа и токены, которые
 * движок сам не знает (ADR-0004). Заморожен: сборщик не аллоцирует на кадр.
 *
 * Шкала — четыре точки таблицы стадий §5.3; остаток — доля Таймера:
 *  - «Шёпот», остаток < 25 % → 15 %: полоса 8 → 16 px, плотность 0 → 30 %.
 *    На пороге плотность нуль: видимой полосы ещё нет, она нарастает;
 *  - «Давление», 15 % → 7 %: полоса 16 → 28 px, плотность 30 → 60 %;
 *  - «Необратимость», 7 % → 0: полоса 28 → 44 px, плотность 60 → 85 %.
 * Пороги стадий — [К] Т-4 (TIMER): те же числа, что включает «Критично» в
 * ячейке Таймера HUD, — сборщик читает их из данных баланса и сам не
 * придумывает (ADR-0004 п. 13).
 *
 * Материал — только `g0`, `pelena1`, `pelena2`, доля точек 55 / 33 / 12 %;
 * `pelena3` и `pelena4` в Деградации запрещены (§5.3). «Языки» — до +8 px.
 * Неприкосновенный прямоугольник §5.3 — x 48–272, y 24–128 (прицел в центре
 * вида); статусбар неприкосновенен отдельно: Деградация пишет только внутри
 * 3D-вида (VIEW_3D).
 *
 * Сдвиг строки и сбой подписей стадий «Давление» и «Необратимость» в §5.3
 * отмечены «после среза» — здесь их нет.
 */
const DEGRADATION_STYLE: DegradationStyle = Object.freeze({
  material: Object.freeze([P.G0, P.PELENA1, P.PELENA2]),
  materialShare: Object.freeze([0.55, 0.33, 0.12]),
  stages: Object.freeze([
    Object.freeze({ remain: TIMER.degradeStartPct / 100, bandPx: 8, density: 0 }),
    Object.freeze({ remain: TIMER.degradePressurePct / 100, bandPx: 16, density: 0.3 }),
    Object.freeze({ remain: TIMER.degradeIrreversiblePct / 100, bandPx: 28, density: 0.6 }),
    Object.freeze({ remain: 0, bandPx: 44, density: 0.85 }),
  ]),
  tonguePx: 8,
  keepOut: Object.freeze([Object.freeze({ x: 48, y: 24, width: 224, height: 104 })]),
  noiseTick: Math.round((NOISE_TICK_MS * TICKS_PER_SEC) / 1000),
});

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
  /**
   * Деградация (DESIGN.md §5.3): полоса Пелены от краёв кадра — после оверлея.
   * Пишет только внутри 3D-вида: тот же прямоугольник VIEW_3D, что у движка.
   */
  private readonly degradation: Degradation;
  /** Оверлей кадра (Renderer.setOverlay): рисуется поверх 3D-вида до putImageData. */
  private overlay: FrameOverlay | null = null;
  /** Reduced motion — подписка на смену настройки; в node и без matchMedia её нет. */
  private readonly motionQuery: MediaQueryList | null;
  /** Обработчик подписки — одно замыкание на рендер: снять его в dispose(). */
  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    this.degradation.setReducedMotion(event.matches);
  };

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
    this.degradation = new Degradation({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      style: DEGRADATION_STYLE,
    });
    // Среда, не игра: настройка движения пользователя читается один раз и
    // дальше приходит событием — на кадре нет ни запроса, ни аллокации.
    this.motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(REDUCED_MOTION_QUERY)
        : null;
    this.degradation.setReducedMotion(this.motionQuery?.matches ?? false);
    this.motionQuery?.addEventListener('change', this.onMotionChange);
  }

  /** Слот оверлея: null или не задан — кадр только с 3D-видом. */
  setOverlay(overlay?: FrameOverlay | null): void {
    this.overlay = overlay ?? null;
  }

  draw(snap: Snapshot): void {
    this.world.setMap(snap.map);
    this.world.setDoors(snap.doors);
    this.camera.set(snap.player.x, snap.player.y, snap.player.angle);
    // Сущности и снаряды («Шар» Персея) — один список спрайтов: общие сортировка
    // по глубине и обрезка о стены (Snapshot.projectiles, ADR-0004 п. 18).
    this.raycaster.render(this.frame, this.world, this.camera, this.world.sprites(snap.entities, snap.projectiles));
    // 3D-вид → оверлей → эффекты кадра → putImageData. Слот читается один раз:
    // смена оверлея изнутри оверлея действует со следующего кадра.
    this.overlay?.(this.frame, snap);
    // Деградация — только пока Рейд идёт: поле исхода появляется в снапшоте
    // последнего тика Рейда, и тот кадр рисуется уже без неё (DESIGN.md §5.3).
    if (snap.outcome === undefined) {
      this.degradation.draw(this.frame, snap.timerRemainMs, snap.timerTotalMs, snap.tick);
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Слушатель reduced motion снимается; WebGL-контекстов нет. */
  dispose(): void {
    this.motionQuery?.removeEventListener('change', this.onMotionChange);
  }
}
