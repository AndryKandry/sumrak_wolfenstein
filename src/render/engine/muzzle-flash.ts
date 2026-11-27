/**
 * Вспышка выстрела (DESIGN.md §2.8, ADR-0004 п. 19): засветка у дула оружия от
 * первого лица — по центру низа 3D-вида, куда прикреплено оружие (§4.9.5).
 *
 * Что задаёт стиль (токены движок не знает — их собирает точка сборки,
 * ADR-0004 п. 1):
 *  - токены от ядра к кромке. Канон §2.8: порох — `g8` → `amber-hi` → `amber`,
 *    «Персей» — `plasma3` → `plasma2` → `plasma1`;
 *  - ширину и высоту засветки, px кадра.
 *
 * Время — возраст события playerShot в тиках (snap.tick − event.tick). Каждый
 * тик вспышка остывает на ступень: токены сдвигаются на один к кромке, внешняя
 * кромка гаснет. Число тиков жизни равно числу токенов. Чистая функция
 * возраста: тот же снапшот даёт тот же кадр, без Math.random и без состояния
 * между кадрами. Жизнь стиля обязана быть меньше окна журнала: событие покидает
 * окно, и более долгая вспышка оборвалась бы сама (checkWithinEventWindow,
 * combat-events.ts).
 *
 * Форма — трёхлучевая звезда (лучи вверх и в стороны, впадины между ними),
 * срезана низом вида: дуло — за нижней кромкой. Границы слоёв и внешний край —
 * дизер Байера 4×4 (DESIGN.md §2.4 п. 2): без сглаживания и без новых цветов.
 * Форма по Схеме «Персея» (§2.8: «схема задаёт форму, не цвет») придёт вместе
 * с оружием от первого лица — сейчас засветка одна на ствол.
 *
 * Пишет только внутри вьюпорта 3D-вида и ложится поверх оверлея (порядок
 * кадра ADR-0001): оружие от первого лица рисует оверлей, вспышка — этап
 * эффектов.
 *
 * Reduced motion (DESIGN.md §5.5): вспышка не остывает — возраст зафиксирован
 * на 1, без ядра (`g8` / `plasma3`); стоит одним кадром весь срок жизни и
 * гаснет целиком. Так она меняется только включением и выключением, и самый
 * яркий токен в ней не мигает с темпом автомата.
 *
 * Без аллокаций в цикле (SUMWOLF-28): для каждого стиля и каждого возраста
 * геометрия собирается один раз при создании — таблицы «смещение пикселя →
 * пиксель»; на кадре остаются только записи в буфер.
 */
import { checkWithinEventWindow } from './combat-events';
import type { FrameBuffer, Viewport } from './frame';
import { bayer4, toPixel, type Rgb } from './pixel';
import { checkFrameSize, checkRect } from './rect';

/** Стиль вспышки — один на семейство стволов (порох, «Персей»). */
export interface MuzzleFlashStyle {
  /**
   * Токены от ядра к кромке, от светлого к тёмному. Число токенов — число
   * тиков жизни вспышки.
   */
  readonly tokens: readonly Rgb[];
  /** Ширина засветки, px кадра: между лучами в стороны. */
  readonly width: number;
  /** Высота засветки, px кадра: от низа вида до верхнего луча. */
  readonly height: number;
}

export interface MuzzleFlashOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): засветка привязана к его низу и центру. */
  readonly viewport: Viewport;
  /**
   * Стили по индексу; индекс для ствола выбирает сборщик (по weaponId
   * события playerShot). Не задан — эффект выключен (кадр не меняется).
   */
  readonly styles?: readonly MuzzleFlashStyle[];
}

/** Собранный стиль: таблицы пикселей по возрасту. */
interface BakedFlash {
  /** Число тиков жизни — число токенов стиля. */
  readonly ticks: number;
  /** Начало возраста в таблицах: возраст a занимает пиксели start[a]..start[a + 1). */
  readonly start: Int32Array;
  /** Смещения пикселей в буфере кадра, по возрастам. */
  readonly offset: Int32Array;
  /** Пиксели тех же точек в int32-виде: непрозрачный пиксель — Smi (SUMWOLF-28). */
  readonly pixel: Int32Array;
}

/** Звезда: радиус от STAR_BASE (впадина) до STAR_BASE + STAR_PETAL (луч). */
const STAR_BASE = 0.7;
const STAR_PETAL = 0.3;

/** Дизер границ слоёв: разброс порога в слоях — плюс-минус половина слоя. */
const DITHER_BANDS = 0.5;

/** Имя эффекта в сообщениях об ошибках опций. */
const EFFECT = 'Вспышка выстрела';

/**
 * Слой пикселя: 0 — ядро, дальше к кромке; −1 — вне вспышки. Порог — радиус в
 * долях досягаемости луча, с дизером Байера на границах слоёв.
 */
function layerAt(u: number, v: number, x: number, y: number, ticks: number): number {
  const reach = STAR_BASE + STAR_PETAL * Math.abs(Math.cos(2 * Math.atan2(v, u)));
  const rho = Math.hypot(u, v) / reach;
  const band = Math.floor(rho * ticks + ((bayer4(x, y) + 0.5) / 16) * DITHER_BANDS);
  return band < ticks ? band : -1;
}

function checkStyle(style: MuzzleFlashStyle): void {
  if (style.tokens.length < 1) {
    throw new Error(`${EFFECT}: у стиля должен быть хотя бы один токен`);
  }
  checkWithinEventWindow(style.tokens.length, EFFECT);
  if (!(Number.isInteger(style.width) && style.width >= 2 && Number.isInteger(style.height) && style.height >= 1)) {
    throw new Error(
      `${EFFECT}: засветка — целое число пикселей, ширина не меньше 2 и высота не меньше 1, получено ${style.width}×${style.height}`,
    );
  }
}

/** Собрать стиль: для каждого возраста — таблицы смещений и пикселей. */
function bakeStyle(style: MuzzleFlashStyle, frameWidth: number, viewport: Viewport): BakedFlash {
  const tokens = style.tokens;
  const ticks = tokens.length;
  const centerX = viewport.x + viewport.width / 2;
  const bottom = viewport.y + viewport.height; // низ вида: строк ниже вспышка не пишет
  const halfWidth = style.width / 2;
  const x0 = Math.max(viewport.x, Math.floor(centerX - halfWidth));
  const x1 = Math.min(viewport.x + viewport.width, Math.ceil(centerX + halfWidth));
  const y0 = Math.max(viewport.y, bottom - style.height);
  const columns = x1 - x0;
  const layer = new Int32Array(columns * (bottom - y0));
  // Слои по гистограмме: пиксель слоя ℓ виден при возрасте a ≤ ticks − 1 − ℓ.
  const layers = new Int32Array(ticks);
  let index = 0;
  for (let y = y0; y < bottom; y++) {
    for (let x = x0; x < x1; x++, index++) {
      const u = (x + 0.5 - centerX) / halfWidth; // −1..1: в стороны
      const v = (bottom - (y + 0.5)) / style.height; // 0..1: вверх от низа вида
      const band = layerAt(u, v, x, y, ticks);
      layer[index] = band;
      if (band >= 0) layers[band] = (layers[band] ?? 0) + 1;
    }
  }
  const start = new Int32Array(ticks + 1);
  for (let a = 0; a < ticks; a++) {
    let visible = 0;
    for (let band = 0; band <= ticks - 1 - a; band++) visible += layers[band] ?? 0;
    start[a + 1] = (start[a] ?? 0) + visible;
  }
  const offset = new Int32Array(start[ticks] ?? 0);
  const pixel = new Int32Array(offset.length);
  const fill = start.slice(0, ticks);
  index = 0;
  for (let y = y0; y < bottom; y++) {
    for (let x = x0; x < x1; x++, index++) {
      const band = layer[index] ?? -1;
      if (band < 0) continue;
      const at = y * frameWidth + x;
      for (let age = 0; age <= ticks - 1 - band; age++) {
        const position = fill[age] ?? 0;
        fill[age] = position + 1;
        offset[position] = at;
        // Остывание: с возрастом слой рисуется токеном на age ступеней ближе к кромке.
        pixel[position] = toPixel(tokens[band + age] ?? tokens[ticks - 1]!) | 0;
      }
    }
  }
  return { ticks, start, offset, pixel };
}

export class MuzzleFlash {
  private readonly width: number;
  private readonly height: number;
  /** Стили по индексу; пусто — эффект выключен. */
  private readonly baked: readonly BakedFlash[];
  /** Reduced motion (DESIGN.md §5.5): вспышка без ядра, весь срок жизни одним кадром. */
  private reducedMotion = false;

  constructor(options: MuzzleFlashOptions) {
    const { width, height } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.baked = (options.styles ?? []).map((style) => {
      checkStyle(style);
      return bakeStyle(style, width, options.viewport);
    });
  }

  /**
   * Reduced motion (DESIGN.md §5.5): вспышка не остывает — возраст зафиксирован
   * на 1: ядро (`g8` у пороха, `plasma3` у «Персея») не зажигается, остаются
   * тело и кромка; этот кадр стоит весь срок жизни, затем вспышка гаснет целиком.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Наложить вспышку на кадр — после оверлея, до вывода на canvas.
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида
   * @param style индекс стиля (его выбирает сборщик по стволу); стиль не задан
   *             или отрицателен — вспышки нет (ближний бой, незнакомый ствол)
   * @param age возраст события playerShot в тиках; вне жизни вспышки — ничего
   */
  draw(frame: FrameBuffer, style: number, age: number): void {
    if (style < 0 || age < 0) return;
    const baked = this.baked[style];
    if (baked === undefined || age >= baked.ticks) return;
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, вспышка выстрела собрана под ${this.width}×${this.height}`);
    }
    // Reduced motion (§5.5): возраст зафиксирован на 1 — без ядра, весь срок жизни один кадр.
    const shown = this.reducedMotion ? Math.min(1, baked.ticks - 1) : age;
    const buf = frame.pixels;
    const offsets = baked.offset;
    const pixels = baked.pixel;
    const end = baked.start[shown + 1] ?? 0;
    for (let i = baked.start[shown] ?? 0; i < end; i++) buf[offsets[i] ?? 0] = pixels[i] ?? 0;
  }
}
