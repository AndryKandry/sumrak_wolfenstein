/**
 * Вспышка выстрела (DESIGN.md §2.8, ADR-0004 п. 19): засветка у дула оружия от
 * первого лица (SUMWOLF-66). Точку называет сборщик — по кадру оружия
 * (weapon-view.ts): центр тексела дула по горизонтали, его нижняя граница — по
 * вертикали. Не задана — запасная точка, низ по центру 3D-вида (§4.9.5: «пока
 * оружие не рисуется»): оружия в кадре нет, дула у кадра нет, ствол не опознан.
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
 * срезана строкой дула: ниже неё вспышка не пишет. Границы слоёв и внешний край —
 * дизер Байера 4×4 (DESIGN.md §2.4 п. 2): без сглаживания и без новых цветов.
 * Дизер считается в текселах засветки, не в px кадра: узор держится за вспышку,
 * как за спрайт (§2.8), и не ползёт, когда дуло качается при ходьбе.
 * Форма по Схеме «Персея» (§2.8: «схема задаёт форму, не цвет») — после среза.
 *
 * Пишет только внутри вьюпорта 3D-вида и ложится поверх оверлея, кайм
 * попадания и оружия (порядок кадра ADR-0001, §4.9.5): у дула она важнее
 * отклика попадания.
 *
 * Reduced motion (DESIGN.md §5.5): вспышка не остывает — возраст зафиксирован
 * на 1, без ядра (`g8` / `plasma3`); стоит одним кадром весь срок жизни и
 * гаснет целиком. Так она меняется только включением и выключением, и самый
 * яркий токен в ней не мигает с темпом автомата.
 *
 * Без аллокаций в цикле (SUMWOLF-28): для каждого стиля и каждого возраста
 * геометрия собирается один раз при создании — таблицы «смещение пикселя →
 * пиксель» ОТ ТОЧКИ ДУЛА; на кадре остаются только записи в буфер. Точка дула —
 * целая или полуцелая по x (центр тексела либо стык двух), поэтому таблиц две:
 * засветка стоит либо на центре пикселя, либо на его границе.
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
  /** Высота засветки, px кадра: от строки дула до верхнего луча. */
  readonly height: number;
}

export interface MuzzleFlashOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /**
   * 3D-вид — окно кадра (ADR-0005): вне его вспышка не пишет; его низ и центр —
   * запасная точка, когда дуло не задано.
   */
  readonly viewport: Viewport;
  /**
   * Стили по индексу; индекс для ствола выбирает сборщик (по weaponId
   * события playerShot). Не задан — эффект выключен (кадр не меняется).
   */
  readonly styles?: readonly MuzzleFlashStyle[];
}

/** Собранный стиль: таблицы пикселей по возрасту — для одной фазы точки дула по x. */
interface BakedFlash {
  /** Число тиков жизни — число токенов стиля. */
  readonly ticks: number;
  /** Начало возраста в таблицах: возраст a занимает пиксели start[a]..start[a + 1). */
  readonly start: Int32Array;
  /** Смещение пикселя от опорного столбца (целая часть точки дула). */
  readonly localX: Int16Array;
  /** Смещение пикселя от строки дула: отрицательное — выше неё. */
  readonly localY: Int16Array;
  /** Пиксели тех же точек в int32-виде: непрозрачный пиксель — Smi (SUMWOLF-28). */
  readonly pixel: Int32Array;
}

/**
 * Фаза точки дула по x — её дробная часть: 0 — стык пикселей (запасная точка
 * вида: центр вида на кадре чётной ширины), 0.5 — центр тексела дула.
 */
const PHASE_EDGE = 0;
const PHASE_CENTER = 0.5;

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

/**
 * Собрать стиль для фазы точки дула `phase` (дробная часть её x): для каждого
 * возраста — таблицы смещений и пикселей относительно опорного столбца и строки
 * дула. Столбец с локальным x покрывает [x, x + 1), его центр — x + 0.5.
 */
function bakeStyle(style: MuzzleFlashStyle, phase: number): BakedFlash {
  const tokens = style.tokens;
  const ticks = tokens.length;
  const halfWidth = style.width / 2;
  // Засветка достаёт до |u| < 1, то есть до halfWidth px в стороны: сетка с запасом
  // в пиксель. Строки — от дула вверх: строка с локальным y < 0 покрывает [y, y + 1).
  const reachX = Math.ceil(halfWidth) + 1;
  const x0 = -reachX;
  const x1 = reachX + 1;
  const rows = style.height + 1;
  const columns = x1 - x0;
  const layer = new Int32Array(columns * rows);
  // Слои по гистограмме: пиксель слоя ℓ виден при возрасте a ≤ ticks − 1 − ℓ.
  const layers = new Int32Array(ticks);
  let index = 0;
  for (let ly = -rows; ly < 0; ly++) {
    const v = (-ly - 0.5) / style.height; // 0..1: вверх от строки дула
    for (let lx = x0; lx < x1; lx++, index++) {
      const u = (lx + 0.5 - phase) / halfWidth; // −1..1: в стороны
      const band = layerAt(u, v, lx, ly, ticks);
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
  const count = start[ticks] ?? 0;
  const localX = new Int16Array(count);
  const localY = new Int16Array(count);
  const pixel = new Int32Array(count);
  const fill = start.slice(0, ticks);
  index = 0;
  for (let ly = -rows; ly < 0; ly++) {
    for (let lx = x0; lx < x1; lx++, index++) {
      const band = layer[index] ?? -1;
      if (band < 0) continue;
      for (let age = 0; age <= ticks - 1 - band; age++) {
        const position = fill[age] ?? 0;
        fill[age] = position + 1;
        localX[position] = lx;
        localY[position] = ly;
        // Остывание: с возрастом слой рисуется токеном на age ступеней ближе к кромке.
        pixel[position] = toPixel(tokens[band + age] ?? tokens[ticks - 1]!) | 0;
      }
    }
  }
  return { ticks, start, localX, localY, pixel };
}

export class MuzzleFlash {
  private readonly width: number;
  private readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): вне его вспышка не пишет. */
  private readonly viewport: Viewport;
  /** Стили по индексу; пусто — эффект выключен. Внутри — две фазы точки дула по x (PHASE_EDGE, PHASE_CENTER). */
  private readonly baked: readonly (readonly [BakedFlash, BakedFlash])[];
  /** Запасная точка: центр вида по x, его низ по y (§4.9.5). */
  private readonly centerX: number;
  private readonly bottom: number;
  /** Reduced motion (DESIGN.md §5.5): вспышка без ядра, весь срок жизни одним кадром. */
  private reducedMotion = false;

  constructor(options: MuzzleFlashOptions) {
    const { width, height } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.viewport = options.viewport;
    this.centerX = options.viewport.x + options.viewport.width / 2;
    this.bottom = options.viewport.y + options.viewport.height;
    this.baked = (options.styles ?? []).map((style) => {
      checkStyle(style);
      return [bakeStyle(style, PHASE_EDGE), bakeStyle(style, PHASE_CENTER)] as const;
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
   * Наложить вспышку на кадр — после оверлея, кайм попадания и оружия, до
   * вывода на canvas.
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида
   * @param style индекс стиля (его выбирает сборщик по стволу); стиль не задан
   *             или отрицателен — вспышки нет (ближний бой, незнакомый ствол)
   * @param age возраст события playerShot в тиках; вне жизни вспышки — ничего
   * @param x точка дула по горизонтали, px кадра: целая (стык пикселей) или
   *          полуцелая (центр тексела дула); не задана — центр вида
   * @param y строка дула, px кадра: целая; вспышка занимает строки выше неё.
   *          Не задана — низ вида
   */
  draw(frame: FrameBuffer, style: number, age: number, x?: number, y?: number): void {
    if (style < 0 || age < 0) return;
    const pair = this.baked[style];
    if (pair === undefined || age >= pair[0].ticks) return;
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, вспышка выстрела собрана под ${this.width}×${this.height}`);
    }
    // Точка дула: опорный столбец — целая часть x, фаза — его дробная часть.
    const cx = x ?? this.centerX;
    const cy = y ?? this.bottom;
    const base = Math.floor(cx);
    const phase = cx - base;
    if ((phase !== PHASE_EDGE && phase !== PHASE_CENTER) || cy !== Math.floor(cy)) {
      throw new Error(
        `${EFFECT}: точка дула — целая или полуцелая по x и целая по y, px кадра; получено (${cx}, ${cy})`,
      );
    }
    const baked = phase === PHASE_EDGE ? pair[0] : pair[1];
    // Reduced motion (§5.5): возраст зафиксирован на 1 — без ядра, весь срок жизни один кадр.
    const shown = this.reducedMotion ? Math.min(1, baked.ticks - 1) : age;
    const buf = frame.pixels;
    const width = frame.width;
    const localX = baked.localX;
    const localY = baked.localY;
    const pixels = baked.pixel;
    // Границы вида в локальных координатах: столбец [base + lx, base + lx + 1)
    // и строка [cy + ly, cy + ly + 1) должны лежать в вьюпорте.
    const minX = this.viewport.x - base;
    const maxX = this.viewport.x + this.viewport.width - base;
    const minY = this.viewport.y - cy;
    const maxY = this.bottom - cy;
    const end = baked.start[shown + 1] ?? 0;
    for (let i = baked.start[shown] ?? 0; i < end; i++) {
      const lx = localX[i] ?? 0;
      const ly = localY[i] ?? 0;
      if (lx < minX || lx >= maxX || ly < minY || ly >= maxY) continue;
      buf[base + lx + (cy + ly) * width] = pixels[i] ?? 0;
    }
  }
}
