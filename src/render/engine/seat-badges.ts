/**
 * Бейдж места (DESIGN.md §2.10 «Места Отряда», §4.9.6 «Номер оперативника»;
 * ADR-0007 п. 4; SUMWOLF-153): цифра Игрока 1…5 над видимым спрайтом другого
 * оперативника на Общем экране.
 *
 * Зачем: нашивка места на плечах спрайта уверенно читается примерно до 8 клеток
 * (§2.10), дальше — цветная точка; признак места на дальней дистанции даёт
 * НОМЕР, он же — признак места кроме цвета (§2.2). У Ведущего (из чьих глаз
 * кадр) спрайта нет — в его кадре нет и собственного бейджа.
 *
 * Что рисует: плашку SEAT_BADGE_WIDTH × SEAT_BADGE_HEIGHT px (8×10) — рамка
 * 1 px токеном рамки стиля (канон `g3`), лицо токеном лица (`g0`), внутри цифра
 * «М-8» 1× токеном места (тот же токен, что нашивка спрайта этого места —
 * SEAT_ACCENTS в src/assets). Номер места 0 в знак не попадает: в кадре, как и
 * в UI, Игрок 1…5 — место на единицу больше.
 *
 * Правила (§2.10), которые держит движок:
 *  - над ВИДИМЫМ силуэтом: центр — середина размаха текселов спрайта,
 *    попавших в кадр, низ плашки — на gapPx (2) выше верхнего видимого тексела.
 *    Силуэт считает SpriteRenderer (sprites.ts, silhouettes) — обрезка о стены
 *    та же, что у спрайта: спрайт закрыт стеной целиком — бейджа нет, сквозь
 *    стену плашка не рисуется; погибли оперативник или жив — бейдж один и тот
 *    же (труп номер держит, §2.10);
 *  - постоянный экранный размер: от дистанции не зависит;
 *  - целиком внутри 3D-вида: у края сдвигается внутрь минимально — в том
 *    числе в полосу индикатора направления урона (§4.9.6);
 *  - блок HUD этого кадра (§2.8): прямоугольники бейджей отдаются сборщику —
 *    каймы «Урон» / «Щит Сил принимает удар» и Деградация их не пишут (§5.3);
 *  - слой HUD, не текстура спрайта: по дистанции не затемняется и fullbright-
 *    текселом не является (§2.7). Порядок §4.9.6 — номера позже прицела и раньше
 *    «Цели», полосы Кукловода и сообщений; место в кадре выбирает сборщик
 *    (canvas-renderer.ts): плашка рисует после оверлея, поэтому пиксели блоков
 *    HUD, которые оверлей уже нарисовал (отчёт HudBlocksSource — параметр
 *    avoid), плашка не пишет — блоки стоят поверх номера, как в каноне.
 *
 * Без аллокаций в цикле (SUMWOLF-28): плашки по местам собираются один раз при
 * создании (рамка, лицо и цифра — готовые строки Uint32), на кадр остаются
 * выборка силуэта, сдвиг и перенос строк типизированной копией; блоки — пул
 * записей, как у оверлея HUD.
 */
import type { FrameBuffer, Viewport } from './frame';
import { toPixel, type Rgb } from './pixel';
import { checkFrameSize, checkRect } from './rect';
import { SILHOUETTE_HIDDEN, SILHOUETTE_STRIDE, type EngineSprite } from './sprites';
import type { GlyphAtlas } from './text';

/** Имя слоя в сообщениях об ошибках опций. */
const EFFECT = 'Бейдж места';

/** Ширина плашки, px (§2.10: 8×10). */
export const SEAT_BADGE_WIDTH = 8;
/** Высота плашки, px (§2.10: 8×10). */
export const SEAT_BADGE_HEIGHT = 10;
/** Рамка плашки, px (§2.10: рамка 1 px). */
const BORDER_PX = 1;

/** Блоков HUD нет (оверлей не задан или без способности HudBlocksSource). */
const NO_BLOCKS: readonly Viewport[] = Object.freeze([]);

/** Первая цифра Игрока в кодовой точке: место 0 — «1». */
const DIGIT_FIRST = 0x31;

/**
 * Стиль бейджа — токены и числа, которые движок не знает (ADR-0004 п. 1);
 * сборщик замораживает запись.
 */
export interface SeatBadgeStyle {
  /** Токен лица плашки (канон §2.10: `g0`). */
  readonly face: Rgb;
  /** Токен рамки 1 px (канон §2.10: `g3`). */
  readonly frame: Rgb;
  /** Зазор между верхним видимым текселом спрайта и низом плашки, px (§2.10: 2). */
  readonly gapPx: number;
  /**
   * Токен места по месту (индекс = PlayerId 0..4): им рисуется цифра — тот же
   * токен, что нашивка на плечах спрайта этого места (SEAT_ACCENTS, src/assets).
   * Места сверх списка плашки не получают.
   */
  readonly seatColors: readonly Rgb[];
}

export interface SeatBadgeOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): плашки целиком внутри него. */
  readonly viewport: Viewport;
  /** Атлас «М-8»: цифры 1…5 по местам; отсутствие знака — знак замены атласа. */
  readonly atlas: GlyphAtlas;
  readonly style: SeatBadgeStyle;
}

/** Запись блока — изменяемая: пул перезаписывает её на каждом кадре. */
interface BlockRecord {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Плашка одного места: строки по рядам (готовые к переносу типизированной
 * копией), число строк — высота плашки.
 */
type BadgeRows = readonly Uint32Array[];

export class SeatBadges {
  private readonly width: number;
  private readonly height: number;
  private readonly viewport: Viewport;
  private readonly gapPx: number;
  /** Плашки по месту: место сверх списка — null (бейджа нет). */
  private readonly plates: readonly (BadgeRows | null)[];
  /** Пул блоков текущего кадра; не сокращается. */
  private readonly pool: BlockRecord[] = [];
  /** Список блоков для сборщика: те же записи, длиной в число бейджей кадра. */
  private readonly list: Viewport[] = [];
  /** Число бейджей, нарисованных последним draw. */
  private size = 0;
  /**
   * Столбцы плашки, закрытые блоками HUD текущей плашки — бит столбца по ряду;
   * тот же массив на все кадры. Плашка 8×10: бит на столбец, ряд — индекс.
   */
  private readonly hidden = new Uint32Array(SEAT_BADGE_HEIGHT);

  constructor(options: SeatBadgeOptions) {
    const { width, height, viewport, style } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(viewport, width, height, `${EFFECT}: вьюпорт`);
    if (viewport.width < SEAT_BADGE_WIDTH || viewport.height < SEAT_BADGE_HEIGHT) {
      throw new Error(
        `${EFFECT}: вьюпорт ${viewport.width}×${viewport.height} меньше плашки ${SEAT_BADGE_WIDTH}×${SEAT_BADGE_HEIGHT}`,
      );
    }
    if (!(Number.isInteger(style.gapPx) && style.gapPx >= 0)) {
      throw new Error(`${EFFECT}: зазор — целое число пикселей, не меньше 0, получено ${style.gapPx}`);
    }
    this.width = width;
    this.height = height;
    this.viewport = viewport;
    this.gapPx = style.gapPx;
    this.plates = style.seatColors.map((color, seat) => bakePlate(style, options.atlas, seat, color));
  }

  /**
   * Блоки HUD текущего кадра — прямоугольники нарисованных бейджей, px кадра
   * (та же запись, что вьюпорт): каймы попадания и Деградация их не пишут.
   * Читать сразу, до следующего draw(): пул перезаписывается.
   */
  get drawn(): readonly Viewport[] {
    if (this.list.length !== this.size) this.list.length = this.size;
    return this.list;
  }

  /** Число бейджей в последнем кадре — диагностика и тесты. */
  get count(): number {
    return this.size;
  }

  /**
   * Нарисовать бейджи мест над видимыми спрайтами оперативников.
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида
   * @param sprites список спрайтов кадра — тот же, что ушёл Raycaster.render:
   *        оперативник узнаётся по полю seat (место Отряда)
   * @param silhouettes силуэты видимых текселов того же кадра по индексу
   *        спрайта (Raycaster.silhouettes, sprites.ts)
   * @param avoid блоки HUD, уже нарисованные оверлеем в этом кадре
   *        (HudBlocksSource.getHudBlocks — блоки самого оверлея, без бейджей):
   *        пиксели внутри них плашка не пишет — «Цель», полоса Кукловода и
   *        плашки сообщений стоят поверх номера (§4.9.6). Не задано или пусто —
   *        плашка пишется целиком
   */
  draw(frame: FrameBuffer, sprites: readonly EngineSprite[], silhouettes: Int32Array, avoid?: readonly Viewport[]): void {
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, ${EFFECT.toLowerCase()} собран под ${this.width}×${this.height}`);
    }
    const plates = this.plates;
    const viewport = this.viewport;
    const frameW = frame.width;
    const buf = frame.pixels;
    const maxX = viewport.x + viewport.width - SEAT_BADGE_WIDTH;
    const maxY = viewport.y + viewport.height - SEAT_BADGE_HEIGHT;
    const hidden = this.hidden;
    const blocks = avoid ?? NO_BLOCKS;
    const blockCount = blocks.length;
    let size = 0;
    for (let i = 0; i < sprites.length; i++) {
      const seat = sprites[i]!.seat;
      if (seat === undefined || seat < 0) continue;
      const plate = plates[seat];
      if (plate === undefined || plate === null) continue; // место вне набора мест
      const at = i * SILHOUETTE_STRIDE;
      const top = silhouettes[at] ?? SILHOUETTE_HIDDEN;
      if (top < 0) continue; // спрайт закрыт стеной или вне вида — бейджа нет
      // Над видимым силуэтом; у края вида — внутрь минимально (§2.10).
      const left = silhouettes[at + 1] ?? 0;
      const right = silhouettes[at + 2] ?? left;
      const x = Math.max(viewport.x, Math.min(maxX, Math.floor((left + right) / 2) - (SEAT_BADGE_WIDTH >> 1)));
      const y = Math.max(viewport.y, Math.min(maxY, top - this.gapPx - SEAT_BADGE_HEIGHT));
      // Столбцы под блоками HUD оверлея — по рядам пересечения; маска — биты
      // столбцов плашки, без промежуточных массивов.
      let masked = false;
      for (let b = 0; b < blockCount; b++) {
        const block = blocks[b]!;
        const row0 = Math.max(y, block.y) - y;
        const row1 = Math.min(y + SEAT_BADGE_HEIGHT, block.y + block.height) - y;
        const col0 = Math.max(x, block.x);
        const col1 = Math.min(x + SEAT_BADGE_WIDTH, block.x + block.width);
        if (row0 >= row1 || col0 >= col1) continue;
        let cols = 0;
        for (let col = col0; col < col1; col++) cols |= 1 << (col - x);
        for (let row = row0; row < row1; row++) hidden[row] = (hidden[row] ?? 0) | cols;
        masked = true;
      }
      if (masked) {
        for (let row = 0; row < SEAT_BADGE_HEIGHT; row++) {
          const cols = hidden[row]!;
          const dst = (y + row) * frameW + x;
          if (cols === 0) {
            buf.set(plate[row]!, dst); // ряд вне блоков — строка целиком
          } else {
            const src = plate[row]!;
            for (let col = 0; col < SEAT_BADGE_WIDTH; col++) {
              if (((cols >>> col) & 1) === 0) buf[dst + col] = src[col]!;
            }
          }
          hidden[row] = 0; // маска — на одну плашку
        }
      } else {
        for (let row = 0; row < SEAT_BADGE_HEIGHT; row++) {
          buf.set(plate[row]!, (y + row) * frameW + x);
        }
      }
      this.block(size, x, y);
      size++;
    }
    this.size = size;
  }

  /** Записать блок бейджа №size — запись из пула, без аллокаций. */
  private block(at: number, x: number, y: number): void {
    let record = this.pool[at];
    if (record === undefined) {
      record = { x: 0, y: 0, width: 0, height: 0 };
      this.pool[at] = record;
    }
    record.x = x;
    record.y = y;
    record.width = SEAT_BADGE_WIDTH;
    record.height = SEAT_BADGE_HEIGHT;
    this.list[at] = record;
  }
}

/**
 * Собрать плашку места: лицо, рамка по периметру и цифра «М-8» 1× токеном
 * места, с отступом рамки (лицо — одна строка шрифта: знак 7 рядов в 8 рядах
 * лица, нижний ряд — промежуток, как в строке «М-8»). Знак шире лица обрезается
 * по лицу.
 */
function bakePlate(style: SeatBadgeStyle, atlas: GlyphAtlas, seat: number, color: Rgb): BadgeRows {
  const w = SEAT_BADGE_WIDTH;
  const h = SEAT_BADGE_HEIGHT;
  const facePixel = toPixel(style.face) | 0;
  const framePixel = toPixel(style.frame) | 0;
  const digitPixel = toPixel(color) | 0;
  const pixels = new Int32Array(w * h).fill(facePixel);
  for (let x = 0; x < w; x++) {
    pixels[x] = framePixel;
    pixels[(h - 1) * w + x] = framePixel;
  }
  for (let y = 0; y < h; y++) {
    pixels[y * w] = framePixel;
    pixels[y * w + w - 1] = framePixel;
  }
  const glyph = atlas.glyphs.get(String.fromCharCode(DIGIT_FIRST + seat)) ?? atlas.glyphs.get(atlas.fallback) ?? null;
  if (glyph !== null) {
    const innerW = w - BORDER_PX * 2;
    const innerH = h - BORDER_PX * 2;
    for (let gy = 0; gy < glyph.height && gy < innerH; gy++) {
      const row = glyph.rows[gy] ?? 0;
      if (row === 0) continue;
      for (let gx = 0; gx < glyph.width && gx < innerW; gx++) {
        // >>> gx, а не 1 << gx: ряд — 32-битная маска (text.ts).
        if (((row >>> gx) & 1) === 0) continue;
        pixels[(BORDER_PX + gy) * w + BORDER_PX + gx] = digitPixel;
      }
    }
  }
  const rows: Uint32Array[] = [];
  for (let y = 0; y < h; y++) rows.push(new Uint32Array(pixels.buffer, pixels.byteOffset + y * w * 4, w));
  return rows;
}
