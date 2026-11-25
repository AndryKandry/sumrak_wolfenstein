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
 *  - масштаб только целый; координаты только целые — дробные отвергаются,
 *    иначе пиксели кадра получают разную ширину;
 *  - всё, что вышло за границы кадра, не рисуется (ошибкой не считается).
 */
import type { FrameBuffer } from './frame';
import type { Rgb } from './pixel';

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

export interface DrawTextOptions {
  /** Цвет пикселей знака, 0xRRGGBB — токен палитры. */
  readonly color: Rgb;
  /** Целый масштаб, ≥ 1: 1× — подписи HUD, 2× — значения и цифры таймера. */
  readonly scale?: number;
}

/**
 * Ширина строки в пикселях кадра: число знаков × шаг × масштаб.
 * Считается по кодовым точкам; пробел и отсутствующий знак занимают полный шаг.
 */
export function measureText(_atlas: GlyphAtlas, _text: string, _scale = 1): number {
  throw new Error('measureText: не реализовано — SUMWOLF-20 (engine-dev)');
}

/**
 * Нарисовать один глиф (знак или иконку HUD) левым верхним углом в (x, y)
 * кадра. Размер берётся из самого глифа, поэтому годится и для иконок 8×8.
 * drawText пользуется этой же операцией.
 *
 * @returns true — рисовал (хотя бы один пиксель попал в кадр).
 */
export function drawGlyph(
  _frame: FrameBuffer,
  _glyph: Glyph,
  _x: number,
  _y: number,
  _options: DrawTextOptions,
): boolean {
  throw new Error('drawGlyph: не реализовано — SUMWOLF-20 (engine-dev)');
}

/**
 * Нарисовать одну строку левым верхним углом в (x, y) кадра.
 *
 *  - Отсутствующий в атласе знак рисуется знаком fallback; нет и его — пустая
 *    клетка. Пробел (U+0020) всегда даёт пустую клетку полного шага.
 *  - Перенос строки не поддерживается: '\n' — обычный отсутствующий знак.
 *
 * @returns ширина строки в px кадра (measureText) — и когда текст обрезан краем.
 */
export function drawText(
  _frame: FrameBuffer,
  _atlas: GlyphAtlas,
  _text: string,
  _x: number,
  _y: number,
  _options: DrawTextOptions,
): number {
  throw new Error('drawText: не реализовано — SUMWOLF-20 (engine-dev)');
}
