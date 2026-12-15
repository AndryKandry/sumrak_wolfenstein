/**
 * Фасад движка: один вызов render() — один кадр (ADR-0001).
 *
 * Движок не хранит состояние мира: мир, камера и спрайты передаются на каждом
 * кадре, внутри — только переиспользуемые буферы (без аллокаций в цикле).
 * Порядок: пол и потолок (и глубина строк базовой плоскости) → стены (грани и
 * сегменты высот, по-пиксельная глубина, z-буфер) → спрайты (ADR-0008).
 * ВЫСОТЫ (ADR-0008, SUMWOLF-247): мир отвечает пол и потолок клетки
 * (EngineWorld.floorAt / ceilAt), камера — высоту глаз (Camera.z: пол клетки
 * камеры / 16 + 8 / 16 — задаёт сборщик), спрайты — низ над базовым полом
 * (EngineSprite.z). Плоская карта (все клетки 0 / 16, z = 0,5) даёт кадр и
 * z-буфер побитно прежние: колонки не дописывают ничего.
 *
 * Движок пишет только внутри вьюпорта 3D-вида (viewport, ADR-0005) — окна в
 * кадре; остальная площадь кадра — владение оверлея (статусбар).
 *
 * Зоны заражения (SUMWOLF-116, ADR-0004 п. 22): пару «пол / потолок» клетки
 * называет мир (EngineWorld.zoneAt) по таблице сборщика (zoneStyles) — пол и
 * потолок рисуются по клетке, а не по положению оперативника; мир и камера
 * уходят в PlaneRenderer.draw вместе со стенами и спрайтами.
 *
 * ВРЕМЯ КАДРА (SUMWOLF-116): шестой аргумент render() — номер тика снапшота.
 * Он нужен стенам с пульсацией обрастания (setWallPulse, wall-pulse.ts): кадр
 * материала — функция клетки и тика. Не задан — кадр статичен, как без
 * времени. Мир и камера по-прежнему приходят на каждом кадре: время — такое
 * же данное кадра, как позиция оперативника, состояния движок не копит.
 *
 * ОБЩИЙ ЭКРАН (SUMWOLF-153, ADR-0007 п. 4): камера — глаза Ведущего
 * (players[leadPlayerId]), остальные оперативники Отряда — спрайты в общем
 * списке с сущностями. Движок о Ведущем не знает: для него камера — третий
 * аргумент render(), спрайты — четвёртый; кого из оперативников ставить спрайтом,
 * решает адаптер (SnapshotWorld.sprites). Силуэты видимых текселов спрайтов
 * (silhouettes) — данные того же кадра для бейджа места (seat-badges.ts).
 *
 * Стиль и заглушка-ошибка приходят извне (style.ts, ADR-0004): движок не знает
 * палитры. Недостающее заменяется нейтральными значениями — без цвета.
 */
import { projectionFocal, type Camera } from './camera';
import type { FrameBuffer, Viewport } from './frame';
import type { FieldFlashStyle } from './field-flash';
import type { HitFlashStyle } from './hit-flash';
import { PlaneRenderer } from './planes';
import { createTexture, TEX_SIZE, type Texture } from './texture';
import { SpriteRenderer, type EngineSprite } from './sprites';
import { DistanceShading } from './shading';
import { NEUTRAL_STYLE, sameStyle, type RenderStyle, type ZonePlaneStyle } from './style';
import { NO_FRAME_TICK, type WallPulse } from './wall-pulse';
import { WallRenderer } from './walls';
import type { EngineWorld } from './world';

const NO_SPRITES: readonly EngineSprite[] = [];

/** Таблицу зон не передали: зон нет, каждая клетка рисуется базовой парой стиля. */
const NO_ZONE_STYLES: readonly ZonePlaneStyle[] = Object.freeze([]);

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
   * Таблица пар плоскостей (пол и потолок) по зонам заражения (ADR-0004 п. 22):
   * запись n − 1 отвечает индексу n, который мир возвращает из
   * EngineWorld.zoneAt(x, y); индекс 0 — базовая пара style. Не передана — зон
   * нет: каждая клетка рисуется базовой парой. Задаётся при создании и не
   * меняется: вид зоны — токены дизайн-системы, а не состояние Рейда.
   */
  readonly zoneStyles?: readonly ZonePlaneStyle[];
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
   * Стиль вспышки попадания по врагам (hit-flash.ts, DESIGN.md §2.8): токены и
   * жизнь. Не передан — вспышки нет. Спрайты попадают под неё полем flashAge,
   * которое выставляет адаптер снапшота (SnapshotWorld.sprites) по событиям
   * enemyHit из окна журнала.
   */
  readonly hitFlash?: HitFlashStyle;
  /**
   * Стиль вспышки удара и распада Силового поля Инженера (field-flash.ts,
   * DESIGN.md §2.8, SUMWOLF-81): подмена токенов misp2 → g8 / misp1 → g6,
   * жизнь вспышки и ступени распада. Не передан — эффекта нет, а призрак
   * распада (снятого поля) не рисуется. Возрасты выставляет адаптер снапшота
   * (SnapshotWorld.sprites) по событиям fieldHit / fieldDecay из окна журнала.
   */
  readonly fieldFlash?: FieldFlashStyle;
  /**
   * Прямоугольник кадра, в котором рисуется 3D-вид, px (ADR-0005). Не задан —
   * весь кадр. Горизонт — середина вида: viewport.y + viewport.height / 2.
   * Проекция от прямоугольника не зависит: угол обзора и масштаб обеих осей
   * заданы шириной КАДРА (width → фокус, projectionFocal), высота кадра в
   * проекции не участвует — вид это окно в той же проекции, а не вторая
   * камера. Вне прямоугольника движок не пишет ни пикселя: это место
   * оверлея (статусбар). Движок копирует прямоугольник: менять объект после
   * создания бесполезно, другой прямоугольник — другой экземпляр.
   */
  readonly viewport?: Viewport;
}

/**
 * Эффективный прямоугольник вида: весь кадр, если опция не задана; иначе —
 * проверенная копия. Ошибка в опции не подменяется: дробные, нулевые размеры и
 * прямоугольник вне кадра — исключение при создании движка.
 */
function resolveViewport(viewport: Viewport | undefined, width: number, height: number): Viewport {
  if (viewport === undefined) return Object.freeze({ x: 0, y: 0, width, height });
  const { x, y, width: w, height: h } = viewport;
  const valid =
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    Number.isInteger(w) &&
    Number.isInteger(h) &&
    w >= 1 &&
    h >= 1 &&
    x >= 0 &&
    y >= 0 &&
    x + w <= width &&
    y + h <= height;
  if (!valid) throw new Error(`Viewport ${w}×${h} в (${x}, ${y}) не лежит внутри кадра ${width}×${height}`);
  return Object.freeze({ x, y, width: w, height: h });
}

/** Нейтральная заглушка-ошибка: сплошной чёрный, без токенов палитры. */
function createNeutralMissingTexture(): Texture {
  return createTexture(TEX_SIZE, TEX_SIZE, () => 0x000000);
}

export class Raycaster {
  readonly width: number;
  readonly height: number;
  /** Прямоугольник кадра, в котором рисуется 3D-вид (ADR-0005): проверенная копия опции. */
  readonly viewport: Viewport;
  /**
   * Фокус проекции, px на клетку (DESIGN.md §11.5): один на обеих осях, от
   * ширины кадра. Единственный масштаб движка — стен, пола и спрайтов; высота
   * кадра и вьюпорт в нём не участвуют (ADR-0005 п. 4).
   */
  readonly focal: number;
  /** Стиль последнего применённого кадра: замороженная копия (сборщик может менять свой объект). */
  private styleValue!: Readonly<RenderStyle>;
  /** Затемнение для styleValue. */
  private shadingValue!: DistanceShading;
  /** Цвета строк для styleValue — по парам плоскостей (базовая и зоны); пересоздаётся только при смене стиля. */
  private planes!: PlaneRenderer;
  /** Таблица пар плоскостей по зонам (ADR-0004 п. 22): задаётся при создании и не меняется. */
  private readonly zoneStyles: readonly ZonePlaneStyle[];
  private readonly walls: WallRenderer;
  private readonly sprites: SpriteRenderer;
  /**
   * Последний сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е.1): хранится
   * фасадом, потому что PlaneRenderer пересобирается при смене стиля
   * (applyStyle) — новый экземпляр получает сдвиг заново. 0 — нет Наклона.
   */
  private horizonShift = 0;
  /**
   * Глубина по пикселям кадра (ADR-0008 п. 16), Float32Array width × height.
   * ПЛОСКАЯ КАРТА: весь вид в +Infinity (сбрасывает render), фон и колонки не
   * пишут — кадр побитно прежний, спрайты режет один столбцовый z-буфер.
   * КАРТА С ВЫСОТАМИ: фон (planes.draw) заполняет строки базовой плоскости
   * дистанцией строки (дальний край пикселя); колонки (walls.draw) пишут свою
   * дистанцию граням высоты, небазовым сегментам, стенам и дверям
   * (SUMWOLF-326) и срезают/возвращают базовые строки за концом плоскости
   * (SUMWOLF-325/327). Спрайты рисуют тексел ⇔ глубина спрайта < глубина
   * его строки И столбец не закрыт первой стеной (sprites.draw). Один буфер
   * на все кадры. Наружу — только чтение (геттеры pixelDepth и depthColumns,
   * SUMWOLF-339): их читают разряды узлов (node-discharge.ts) после render.
   * z-буфер по столбцам (zBuffer) — первая стена или дверь: обрезка спрайтов
   * и тот же разряд узлов (точка сборки подаёт его туда вместе с глубиной).
   */
  private readonly pixelDepthBuffer: Float32Array;
  /**
   * Фоновая глубина строк базовой плоскости действующего PlaneRenderer
   * (backgroundDepth) — аргумент среза базовых строк в walls.draw: срезать
   * можно только ещё-фон, не глубину ближних граней (SUMWOLF-325). Запись
   * обновляется при пересборке PlaneRenderer (applyStyle) — на кадр без
   * аллокаций.
   */
  private backgroundDepth!: { floor: Float64Array; ceiling: Float64Array };

  constructor(options: RaycasterOptions) {
    this.width = options.width;
    this.height = options.height;
    this.viewport = resolveViewport(options.viewport, this.width, this.height);
    this.focal = projectionFocal(this.width);
    const missing = options.missingTexture ?? createNeutralMissingTexture();
    // Таблица зон — та же для любого стиля: задана при создании, раньше applyStyle.
    this.zoneStyles = options.zoneStyles ?? NO_ZONE_STYLES;
    // Стены раньше стиля: applyStyle отдаёт им базовую пару (цвет сегментов и
    // граней высоты вне зон), таблица зон — материалы граней по зонам (ADR-0008 п. 17).
    this.walls = new WallRenderer(this.width, this.focal, this.viewport, missing);
    this.walls.setZoneStyles(this.zoneStyles);
    // styleValue, shadingValue и planes назначает applyStyle.
    this.applyStyle(options.style ?? NEUTRAL_STYLE);
    this.sprites = new SpriteRenderer(this.focal, this.viewport, missing);
    this.pixelDepthBuffer = new Float32Array(this.width * this.height).fill(Number.POSITIVE_INFINITY);
    if (options.textures) this.walls.setTextures(options.textures);
    if (options.spriteTextures) this.sprites.setTextures(options.spriteTextures);
    if (options.hitFlash !== undefined) this.sprites.setHitFlash(options.hitFlash);
    if (options.fieldFlash !== undefined) this.sprites.setFieldFlash(options.fieldFlash);
  }

  /** Стиль последнего применённого кадра — замороженная копия: только чтение. */
  get style(): Readonly<RenderStyle> {
    return this.styleValue;
  }

  /** Затемнение последнего применённого кадра. */
  get shading(): DistanceShading {
    return this.shadingValue;
  }

  /**
   * Применить стиль: пересчитать производные (таблицу ступеней, цвета строк —
   * базовой пары и всех зон). Аллокации — только при смене стиля; пока стиль
   * тот же, кадр их не создаёт. Недопустимые параметры отбрасывает конструктор
   * DistanceShading; негодная запись таблицы зон — конструктор PlaneRenderer.
   */
  private applyStyle(style: RenderStyle): void {
    const shading = new DistanceShading(
      style.darkNear,
      style.darkFar,
      style.darkLevels,
      style.darkSideFactor,
    );
    // Копия заморожена: геттер style отдаёт её наружу, и мутация извне разошла бы
    // стиль с производными (таблица ступеней, цвета строк), которые пересчитываются
    // только при смене стиля через render().
    this.styleValue = Object.freeze({ ...style });
    this.shadingValue = shading;
    this.planes = new PlaneRenderer(this.width, this.height, this.focal, this.viewport, this.styleValue, shading, this.zoneStyles);
    // Свежий PlaneRenderer считает строки от середины вида: действующий сдвиг
    // Наклона (setHorizonShift) переносится на него (ADR-0010 §Е).
    this.planes.setHorizonShift(this.horizonShift);
    // Фоновая глубина строк — у нового экземпляра свои массивы: запись для
    // среза базовых строк в walls.draw обновляется вместе с ним (SUMWOLF-325).
    this.backgroundDepth = this.planes.backgroundDepth;
    this.walls.setStyle(this.styleValue);
  }

  /**
   * Сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е, y-shearing): сборщик
   * кадра считает horizonShiftPx = focal · pitch / 256 (PITCH_UNITS_PER_SLOPE)
   * и подаёт сюда на каждом кадре — стены, пол/потолок и спрайты рисуются от
   * сдвинутого горизонта, одной координатой проекции. Тождество «крест в
   * центре = луч с наклоном p̂» (§Е.2) держится по построению. Сдвиг 0 (нет
   * Наклона) ничего не перестраивает: кадр бит в бит прежний. Разряды узлов
   * (NodeDischarge) фасаду не подчинены — сборщик подаёт сдвиг им напрямую.
   */
  setHorizonShift(px: number): void {
    this.horizonShift = px;
    this.walls.setHorizonShift(px);
    this.planes.setHorizonShift(px);
    this.sprites.setHorizonShift(px);
  }

  /**
   * Текстуры стен и дверей по id (индекс = id). Пульсация обрастания при этом
   * снимается: её кадры собраны из прежней таблицы. Другая таблица — сборщик
   * собирает пульсацию заново и передаёт снова (setWallPulse).
   */
  setTextures(textures: readonly Texture[]): void {
    this.walls.setTextures(textures);
    this.walls.setPulse(undefined);
  }

  /**
   * Пульсация обрастания стен (SUMWOLF-116, wall-pulse.ts): кадры материалов по
   * клетке и тику. Собирается из таблицы текстур (WallPulse.bake) и показывается,
   * только когда кадру задано время (render, шестой аргумент). Не задана —
   * стены статичны.
   */
  setWallPulse(pulse: WallPulse | undefined): void {
    this.walls.setPulse(pulse);
  }

  /** Текстуры спрайтов по id (индекс = id). */
  setSpriteTextures(textures: readonly Texture[]): void {
    this.sprites.setTextures(textures);
  }

  /**
   * Стиль вспышки попадания (hit-flash.ts); не задан — вспышки нет. Кадры
   * вспышки пересобираются под текущие текстуры спрайтов — аллокации только
   * здесь, при смене стиля, не на кадре.
   */
  setHitFlash(style: HitFlashStyle | undefined): void {
    this.sprites.setHitFlash(style);
  }

  /**
   * Стиль вспышки удара и распада Силового поля (field-flash.ts, SUMWOLF-81);
   * не задан — эффекта нет, призрак распада не рисуется. Кадры пересобираются
   * под текущие текстуры спрайтов — аллокации только здесь, не на кадре.
   */
  setFieldFlash(style: FieldFlashStyle | undefined): void {
    this.sprites.setFieldFlash(style);
  }

  /**
   * Reduced motion (DESIGN.md §5.5) для того, что рисует движок: вспышка
   * попадания не остывает — возраст зафиксирован на 1, без сплошного силуэта;
   * распад Силового поля стоит на первой ступени и гаснет целиком;
   * пульсация обрастания стен останавливается — кадр покоя. Эффекты кадра
   * поверх оверлея (кайма «Урона», вспышка выстрела, Деградация) и разряды
   * аномальных узлов переключает сборщик — у каждого свой setReducedMotion.
   */
  setReducedMotion(reduced: boolean): void {
    this.sprites.setReducedMotion(reduced);
    this.walls.setReducedMotion(reduced);
  }

  /** z-буфер последнего кадра: перпендикулярная дистанция до стены по столбцам. */
  get zBuffer(): Float32Array {
    return this.walls.zBuffer;
  }

  /**
   * Глубина по пикселям последнего кадра (ADR-0008 п. 16), Float32Array
   * width × height, строка за строкой: та же поверхность, о которую режутся
   * текселы спрайтов. Читают эффекты самого 3D-вида после render — разряды
   * узлов (node-discharge.ts, SUMWOLF-339): пиксель пишется ⇔ глубина
   * источника < глубина его строки. Действительна до следующего render.
   */
  get pixelDepth(): Float32Array {
    return this.pixelDepthBuffer;
  }

  /**
   * Столбцы последнего кадра, где колонки писали по-пиксельную глубину
   * (1 — да; walls.depthColumns): на плоском рейде пер-пиксельный тест
   * действует только в них, в остальных столбцах довольно z-буфера. Читают
   * разряды узлов вместе с pixelDepth — тот же контракт, что у спрайтов.
   */
  get depthColumns(): Uint8Array {
    return this.walls.depthColumns;
  }

  /**
   * Силуэты видимых текселов спрайтов последнего кадра (sprites.ts), по
   * индексу в списке четвёртого аргумента render(): [верх, лево, право] на
   * спрайт, верх SILHOUETTE_HIDDEN — не нарисован. Читает бейдж места
   * союзника (seat-badges.ts, SUMWOLF-153) — после render, до следующего.
   */
  get silhouettes(): Int32Array {
    return this.sprites.silhouettes;
  }

  /**
   * Нарисовать кадр. Стиль можно передать на кадр (класс оперативника): при
   * отличии от прошлого кадра производные пересчитываются. Пара плоскостей
   * клетки не в стиле — её называет мир: EngineWorld.zoneAt и zoneStyles.
   *
   * @param tick номер тика снапшота — время показа: пульсация обрастания стен
   *        (setWallPulse) выбирает кадр материала по клетке и тику. Не задан —
   *        кадр статичен; снапшот с тем же тиком даёт тот же кадр
   */
  render(
    frame: FrameBuffer,
    world: EngineWorld,
    camera: Camera,
    sprites: readonly EngineSprite[] = NO_SPRITES,
    style: RenderStyle = this.styleValue,
    tick: number = NO_FRAME_TICK,
  ): void {
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, движок ${this.width}×${this.height}`);
    }
    if (!sameStyle(style, this.styleValue)) this.applyStyle(style);
    // Фон (и глубина строк базовой плоскости) → колонки (грани, сегменты, глубина,
    // z-буфер) → спрайты (тексел ⇔ глубина < глубина строки): порядок прежний.
    const heights = typeof world.hasHeightSectors === 'function' && world.hasHeightSectors();
    // Глубина вида на кадр: плоская карта — +Infinity (колонки её не пишут,
    // спрайты режутся столбцовым z-буфером, как до высот); карта с высотами —
    // фон заполняет строки базовой плоскости дистанцией строки (planes.draw).
    if (!heights) this.pixelDepthBuffer.fill(Number.POSITIVE_INFINITY);
    this.planes.draw(frame, world, camera, this.pixelDepthBuffer, heights);
    this.walls.draw(frame, world, camera, this.shadingValue, tick, this.pixelDepthBuffer, this.backgroundDepth);
    this.sprites.draw(frame, camera, sprites, this.walls.zBuffer, this.shadingValue, this.pixelDepthBuffer, this.walls.depthColumns, heights);
  }
}
