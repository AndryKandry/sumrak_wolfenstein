/**
 * Однобитный глиф и текст в кадре — контракт шрифта «М-8» (SUMWOLF-20,
 * DESIGN.md §3.1 «Шрифт кадра», §4.11 «Глифы»).
 *
 * Разделение сторон:
 *  - ФОРМА данных и отрисовка — здесь, в движке. Движок знает, как поставить
 *    бит-пиксель в кадр, и не знает, как выглядят знаки.
 *  - НАБОР знаков — генератор в src/assets/font.ts (visuals): тот же шрифт
 *    «М-8», что описан в дизайн-системе: клетка 6×8, шаг 6, 7 px знак + 1 px
 *    промежуток, кириллица, латиница, цифры, знаки. Иконки HUD 8×8
 *    (стрелки, оружие, пропуска, знаки классов) — однобитные глифы того же
 *    формата из src/assets, рисуются drawGlyph.
 *  - Цвет задаёт состояние (DESIGN §4.11): в глифе хранится только форма,
 *    цвет передаётся при отрисовке токеном палитры.
 *
 * Правила отрисовки:
 *  - без сглаживания, без затемнения по дистанции (HUD не участвует в свете);
 *  - масштаб только целый; координаты только целые — дробные отвергаются
 *    (исключение), иначе пиксели кадра получают разную ширину;
 *  - всё, что вышло за границы кадра, не рисуется (ошибкой не считается).
 *
 * Отказ — исключением, а не молчанием: нецелый масштаб или координата, атлас
 * с дробным шагом, глиф, у которого число рядов не равно высоте.
 *
 * Аллокаций в стационаре нет (смоук считает GC за большой прогон): знак ищется по
 * кодовой точке через кэш атласа, а не итератором строки — тот создаёт
 * односимвольную строку на каждый знак кириллицы.
 */
import type { FrameBuffer } from './frame';
import { toPixel, type Rgb } from './pixel';

/** Пробел: пустая клетка полного шага; всё с меньшим кодом — служебный знак. */
const SPACE = 0x20;

/** Последняя кодовая точка BMP: дальше знак занимает два UTF-16-юнита (суррогатная пара). */
const BMP_MAX = 0xffff;

/**
 * Кэш знаков атласа по кодовой точке: сама запись для знака, null — знака нет
 * (и замены нет). Атлас считается неизменным после создания: знаки —
 * статические данные генератора, читатель их не дополняет.
 */
const glyphCache = new WeakMap<GlyphAtlas, Map<number, Glyph | null>>();

/** Таблица знаков атласа; создаётся при первом обращении и живёт, пока атлас. */
function glyphLookup(atlas: GlyphAtlas): Map<number, Glyph | null> {
  let lookup = glyphCache.get(atlas);
  if (lookup === undefined) {
    lookup = new Map<number, Glyph | null>();
    glyphCache.set(atlas, lookup);
  }
  return lookup;
}

/** Знак атласа по кодовой точке; отсутствующий — знак замены, нет и его — null. */
function resolveGlyph(atlas: GlyphAtlas, code: number): Glyph | null {
  // Одиночный суррогат — тоже кодовая точка: fromCharCode принимает его, fromCodePoint — нет.
  const sign = code <= BMP_MAX ? String.fromCharCode(code) : String.fromCodePoint(code);
  return atlas.glyphs.get(sign) ?? atlas.glyphs.get(atlas.fallback) ?? null;
}

/** Однобитный глиф: маска на каждый ряд; бит 0 — левый столбец, 1 — пиксель знака. */
export interface Glyph {
  /** Ширина в пикселях; для шрифта равна GlyphAtlas.glyphW. */
  readonly width: number;
  /** Высота в пикселях = число масок в rows; для шрифта равна GlyphAtlas.glyphH. */
  readonly height: number;
  readonly rows: readonly number[];
}

/** Атлас шрифта: метрики и знаки по одному символу (кодовой точке). */
export interface GlyphAtlas {
  /** Ширина знака, px («М-8»: 6). */
  readonly glyphW: number;
  /** Высота знака, px («М-8»: 7 — без промежутка между строками). */
  readonly glyphH: number;
  /** Шаг между знаками, px («М-8»: 6; моноширинный). */
  readonly advance: number;
  /** Шаг строк, px («М-8»: 8 = знак 7 + промежуток 1). */
  readonly lineHeight: number;
  readonly glyphs: ReadonlyMap<string, Glyph>;
  /** Знак вместо отсутствующего в наборе; сам обязан быть в наборе. */
  readonly fallback: string;
}

/**
 * Масштаб — общая часть опций: её принимают и measureText, и drawGlyph, и
 * drawText, поэтому объект DrawTextOptions годится для всех трёх без пересборки.
 */
export interface TextScaleOptions {
  /** Целый масштаб, ≥ 1: 1× — подписи HUD, 2× — значения и цифры таймера. Не задан — 1×. */
  readonly scale?: number;
}

export interface DrawTextOptions extends TextScaleOptions {
  /** Цвет пикселей знака, 0xRRGGBB — токен палитры. */
  readonly color: Rgb;
}

/** Опции по умолчанию для measureText: масштаб 1×. Общий объект — без аллокаций на вызов. */
const SCALE_1: TextScaleOptions = Object.freeze({});

/** Масштаб из опций: целый и не меньше 1, иначе исключение. */
function scaleOf(options: TextScaleOptions): number {
  const scale = options.scale;
  if (scale === undefined) return 1;
  if (!Number.isInteger(scale) || scale < 1) {
    throw new Error(`Текст: масштаб должен быть целым и не меньше 1, получено ${scale}`);
  }
  return scale;
}

/** Шаг знаков атласа: целый и не меньше 1, иначе перо уходит на дробные координаты. */
function advanceOf(atlas: GlyphAtlas): number {
  const advance = atlas.advance;
  if (!Number.isInteger(advance) || advance < 1) {
    throw new Error(`Атлас шрифта: шаг знака должен быть целым и не меньше 1, получено ${advance}`);
  }
  return advance;
}

/** Координата в кадре — целое число пикселей, иначе исключение. */
function checkCoordinate(name: string, value: number): void {
  if (!Number.isInteger(value)) {
    throw new Error(`Текст: координата ${name} должна быть целой (пиксели кадра), получено ${value}`);
  }
}

/** Число кодовых точек: суррогатная пара — одна, одиночный суррогат — тоже одна. */
function codePointCount(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    // Младший суррогат пары — вторая половина знака, отдельным знаком не считается.
    if (unit >= 0xdc00 && unit <= 0xdfff && i > 0) {
      const lead = text.charCodeAt(i - 1);
      if (lead >= 0xd800 && lead <= 0xdbff) continue;
    }
    count++;
  }
  return count;
}

/**
 * Длина знака в UTF-16-юнитах: 2 — суррогатная пара (код больше BMP), иначе 1.
 * Одиночный суррогат — 1: пары он не образует.
 */
function codePointLength(code: number): number {
  return code > BMP_MAX ? 2 : 1;
}

/**
 * Ширина строки в пикселях кадра: число знаков × шаг × масштаб.
 * Считается по кодовым точкам; пробел и отсутствующий знак занимают полный шаг.
 */
export function measureText(atlas: GlyphAtlas, text: string, options: TextScaleOptions = SCALE_1): number {
  return codePointCount(text) * advanceOf(atlas) * scaleOf(options);
}

/**
 * Нарисовать один глиф (знак или иконку HUD) левым верхним углом в (x, y)
 * кадра. Размер берётся из самого глифа, поэтому годится и для иконок 8×8.
 * drawText пользуется этой же операцией.
 *
 * @returns true — рисовал (хотя бы один пиксель попал в кадр).
 */
export function drawGlyph(
  frame: FrameBuffer,
  glyph: Glyph,
  x: number,
  y: number,
  options: DrawTextOptions,
): boolean {
  const scale = scaleOf(options);
  checkCoordinate('x', x);
  checkCoordinate('y', y);
  const rows = glyph.rows;
  if (rows.length !== glyph.height) {
    throw new Error(
      `Глиф: рядов ${rows.length}, а высота ${glyph.height} — форма глифа противоречит метрике`,
    );
  }
  const width = glyph.width;
  const height = glyph.height;
  const frameW = frame.width;
  const frameH = frame.height;
  // Глиф целиком за краем кадра — рисовать нечего (ошибкой не считается).
  if (
    width <= 0 ||
    height <= 0 ||
    x >= frameW ||
    y >= frameH ||
    x + width * scale <= 0 ||
    y + height * scale <= 0
  ) {
    return false;
  }

  const buf = frame.pixels;
  // Цвет преобразуется один раз на глиф, а не на пиксель. | 0 — те же биты
  // в знаковом int32: toPixel отдаёт uint32 (>>> 0), значения выше 2³¹−1 не
  // влезают в Smi и боксятся в HeapNumber на КАЖДЫЙ глиф (кадр HUD рисует
  // десятки знаков); buf[offset] = pixel приводит int32 к uint32 без
  // изменения рисунка (SUMWOLF-84 — та же арифметика, что в ui geometry).
  const pixel = toPixel(options.color) | 0;
  let drawn = false;
  for (let gy = 0; gy < height; gy++) {
    const row = rows[gy] ?? 0;
    if (row === 0) continue; // пустой ряд
    const top = y + gy * scale;
    // Видимые строки квадрата scale×scale: работа ограничена кадром, а не масштабом.
    const dy0 = top < 0 ? -top : 0;
    const dy1 = Math.min(scale, frameH - top);
    if (dy0 >= dy1) continue; // ряд за краем
    for (let gx = 0; gx < width; gx++) {
      // >>> gx, а не 1 << gx: ряд — 32-битная маска, старший бит не теряется.
      if (((row >>> gx) & 1) === 0) continue;
      const left = x + gx * scale;
      const dx0 = left < 0 ? -left : 0;
      const dx1 = Math.min(scale, frameW - left);
      if (dx0 >= dx1) continue; // столбец за краем
      for (let dy = dy0; dy < dy1; dy++) {
        const offset = (top + dy) * frameW + left;
        for (let dx = dx0; dx < dx1; dx++) buf[offset + dx] = pixel;
      }
      drawn = true;
    }
  }
  return drawn;
}

/**
 * Нарисовать одну строку левым верхним углом в (x, y) кадра.
 *
 *  - Пробел (U+0020) и служебные знаки (код меньше: табуляция, перевод строки,
 *    возврат каретки) всегда дают пустую клетку полного шага — без fallback.
 *  - Отсутствующий в атласе знак рисуется знаком fallback; нет и его — пустая
 *    клетка.
 *  - Перенос строки не поддерживается: '\n' — та же пустая клетка, остальное —
 *    тот же текст.
 *
 * @returns ширина строки в px кадра (measureText) — и когда текст обрезан краем.
 */
export function drawText(
  frame: FrameBuffer,
  atlas: GlyphAtlas,
  text: string,
  x: number,
  y: number,
  options: DrawTextOptions,
): number {
  const scale = scaleOf(options);
  const step = advanceOf(atlas);
  checkCoordinate('x', x);
  checkCoordinate('y', y);
  const width = codePointCount(text) * step * scale;

  const lookup = glyphLookup(atlas);
  const frameW = frame.width;
  let penX = x;
  // Идём по кодовым точкам (суррогатная пара — один знак) без итератора строки.
  for (let i = 0; i < text.length; ) {
    // Перо правее кадра — знаков больше нет.
    if (penX >= frameW) break;
    const code = text.codePointAt(i) ?? 0;
    i += codePointLength(code);
    if (code > SPACE) {
      let glyph = lookup.get(code);
      if (glyph === undefined) {
        glyph = resolveGlyph(atlas, code);
        lookup.set(code, glyph);
      }
      if (glyph !== null) drawGlyph(frame, glyph, penX, y, options);
    }
    penX += step * scale;
  }
  return width;
}
