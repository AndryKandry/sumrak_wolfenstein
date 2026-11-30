/**
 * Деградация (GLOSSARY «Деградация»; DESIGN.md §5.3): давление Пелены на кадр
 * при малом остатке Таймера необратимости. Чистая косметика: эффект получает
 * только остаток Таймера и номер тика, до состояния sim не доходит и на него
 * не влияет — урон наносит одно истечение.
 *
 * Что делает: полоса дизера Пелены от краёв КАДРА — точками-кластерами 2×2 px.
 * Ширина полосы и плотность точек растут по шкале стадий (Шёпот → Давление →
 * Необратимость; числа задаёт сборщик); плотность спадает к центру и
 * модулируется вдоль края — выходят «языки» до +tonguePx.
 *
 * Правила (§5.3), которые держит движок:
 *  - пишет только внутри вьюпорта 3D-вида (ADR-0005): статусбар — владение
 *    оверлея, Пелена его не трогает. Прямоугольники keepOut стиля тоже
 *    неприкосновенны (центр вида с прицелом), как и неприкосновенные
 *    прямоугольники КАДРА — пятый аргумент draw (§5.3 «Неприкосновенно»:
 *    цифровые бейджи мест, §2.10; SUMWOLF-153): они есть лишь в кадре, где
 *    нарисованы, поэтому в стиль не входят. Полоса при этом считается от
 *    краёв кадра, не вида: нижняя уходит под статусбар и показывается над ним
 *    только на поздних стадиях;
 *  - источник шума — чистая функция hash(тик шума, кластер); тик шума — номер
 *    тика sim / noiseTick (--noise-tick 100 мс = 6 тиков). Ни Math.random, ни
 *    состояния между кадрами: кэш шума и «языков» — производная тика и
 *    остатка, пересчитывается, только когда они меняются;
 *  - материал — только токены стиля, и доли материала точные в каждом блоке
 *    16×16 px при любой плотности (см. MATERIAL_BLOCK);
 *  - при reduced motion полоса статична: тик шума зафиксирован.
 *
 * Порядок кадра (§2.8, «Слои в 3D-виде»): 3D-вид (вспышка попадания — внутри
 * спрайта) → оверлей HUD → эффекты боя (кайма попадания по оперативнику —
 * «Урон» или «Щит Сил принимает удар», поверх неё вспышка выстрела;
 * SUMWOLF-79/87) → Деградация → putImageData. Пелена ложится поверх HUD и всех
 * эффектов боя внутри 3D-вида (§5.3). Когда эффект включён — решение сборщика
 * (canvas-renderer.ts): вне Рейда его нет.
 *
 * Без аллокаций в цикле (SUMWOLF-28). Геометрия кластеров (расстояние до края
 * кадра, порог Байера, материал) считается один раз при создании; на кадр
 * обходится только кольцо кластеров в досягаемости полосы, по типизированным
 * таблицам. Порог плотности — целочисленным умножением: деления на кластер нет.
 */
import type { FrameBuffer, Viewport } from './frame';
import { bayer4, toPixel, type Rgb } from './pixel';
import { checkFrameSize, checkRect } from './rect';

/** Имя эффекта в сообщениях об ошибках опций. */
const EFFECT = 'Деградация';

/** Кластер шума, px: 2×2 (DESIGN.md §5.3 «Кластеры 2×2 px») — минимальная точка Деградации. */
const CLUSTER_PX = 2;

/** Край кадра — источник полосы: 0 верх, 1 низ, 2 лево, 3 право. */
const EDGE_COUNT = 4;

/** Статические seed: поворот матрицы Байера и перемешивание материала — от тика не зависят. */
const BAYER_ROTATION_SEED = 0x243f6a88 | 0;
const MATERIAL_SEED = 0x51ed270b | 0;

/**
 * Блок материала — 8×8 кластеров (16×16 px): в нём ровно 64 точки, и доли
 * материала в каждом блоке точные (35 / 21 / 8 для 55 / 33 / 12 %) при любой
 * плотности. Позиции блока один раз перемешаны статическим хешем, материал
 * назначается по рангу — независимо от решётки.
 *
 * Почему не хеш на кластер: уровень Байера — функция решётки (cx mod 4,
 * cy mod 4), а хеш с индексом cy·cols + cx оказался с ней связан: доли
 * материала среди покрытых сбивались до 6 п.п. на уровне (условный тест
 * «уровень × материал» по кластерам кадра 320×200: хи² 54 при 30 степенях
 * свободы, p ≈ 0.004). Перемешивание внутри блока от решётки не зависит:
 * материал и уровень разведены по построению (тот же тест — хи² 31, p ≈ 0.40).
 */
const MATERIAL_BLOCK = 8;
const MATERIAL_SLOTS = MATERIAL_BLOCK * MATERIAL_BLOCK;

/**
 * Расстояние «кластер недоступен»: вне вьюпорта или в неприкосновенном
 * прямоугольнике. Больше любой полосы — кластер не попадает в кольцо.
 */
const BLOCKED_DIST = 0x7fff;

/** Масштаб порога плотности: 16 ступеней Байера × 256 значений дрожания. */
const THRESHOLD_SCALE = 4096;

/** Точка шкалы Деградации: стадия или конец шкалы (остаток 0). */
export interface DegradationStage {
  /**
   * Остаток Таймера необратимости, доля 0..1, с которой точка действует:
   * полоса и плотность растут ОТ этой точки К следующей (с меньшим остатком).
   */
  readonly remain: number;
  /** Полоса от края кадра в этой точке, px. */
  readonly bandPx: number;
  /** Плотность точек у края в этой точке, 0..1 (к центру спадает до нуля). */
  readonly density: number;
}

/**
 * Стиль Деградации — канонические числа DESIGN.md §5.3 и токены материала,
 * которые движок получает ИЗВНЕ (ADR-0004 п. 1): движок не знает палитры.
 * Сборщик собирает стиль один раз и замораживает; на кадр ничего не передаётся.
 */
export interface DegradationStyle {
  /**
   * Материал Пелены, 0xRRGGBB, от предела затемнения к самому светлому
   * (канон: `g0`, `pelena1`, `pelena2`).
   */
  readonly material: readonly Rgb[];
  /**
   * Доли точек каждого материала, 0..1, в сумме 1; позиция — та же, что в
   * `material` (канон: 55 / 33 / 12 %). Доля меньше 1/64 в блоке не представлена.
   */
  readonly materialShare: readonly number[];
  /**
   * Шкала стадий по убыванию остатка; последняя точка — остаток 0 (Таймер
   * истёк). Между соседними точками полоса и плотность меняются линейно.
   */
  readonly stages: readonly DegradationStage[];
  /** «Языки»: насколько полоса может уходить от края дальше своей ширины, px. */
  readonly tonguePx: number;
  /**
   * Неприкосновенные прямоугольники кадра (та же запись, что вьюпорт):
   * Пелена их не пишет. Канон: центр вида с прицелом.
   */
  readonly keepOut: readonly Viewport[];
  /** Шаг шума в тиках sim (--noise-tick 100 мс = 6 тиков). */
  readonly noiseTick: number;
}

export interface DegradationOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /**
   * 3D-вид — окно, вне которого эффект не пишет ни пикселя: статусбар и
   * прочее — владение оверлея (ADR-0005). Полоса считается от краёв кадра.
   */
  readonly viewport: Viewport;
  /** Стиль Деградации. Не задан — эффект выключен (кадр не меняется). */
  readonly style?: DegradationStyle;
}

/** Проверенная шкала: три параллельные таблицы по точкам, в порядке убывания остатка. */
interface DegradationScale {
  readonly remain: Float64Array;
  readonly bandPx: Float64Array;
  readonly density: Float64Array;
}

/** Проверенный стиль: числа, которым горячий цикл верит без повторных проверок. */
interface ResolvedStyle {
  /** Материал по рангу позиции в блоке: пиксель кадра в int32-виде. */
  readonly materialPixel: Int32Array;
  readonly stages: DegradationScale;
  readonly tonguePx: number;
  readonly noiseTick: number;
  /** Неприкосновенные прямоугольники, четвёрками: левый, верхний, правый, нижний (включительно). */
  readonly keepOut: Int32Array;
}

/**
 * Хеш шума: чистая функция (seed, index) → 32 бита, равномерная (lowbias32).
 * seed — тик шума (или статический seed), index — кластер, блок или позиция
 * вдоль края. Младшие биты перемешаны слабее старших, поэтому пороги берутся
 * от старших байт, а остаток от деления — от всего значения.
 */
function hash32(seed: number, index: number): number {
  let x = (seed ^ Math.imul(index + 1, 0x9e3779b1)) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

function resolveScale(stages: readonly DegradationStage[]): DegradationScale {
  if (stages.length < 2) {
    throw new Error(`${EFFECT}: в шкале должно быть не меньше двух точек`);
  }
  const remain = new Float64Array(stages.length);
  const bandPx = new Float64Array(stages.length);
  const density = new Float64Array(stages.length);
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]!;
    remain[i] = stage.remain;
    bandPx[i] = stage.bandPx;
    density[i] = stage.density;
    if (!(stage.remain >= 0 && stage.remain <= 1)) {
      throw new Error(`${EFFECT}: остаток точки шкалы должен быть долей 0..1, получено ${stage.remain}`);
    }
    if (i > 0 && !(remain[i - 1]! > stage.remain)) {
      throw new Error(
        `${EFFECT}: остаток точек шкалы должен строго убывать, получено ${remain[i - 1]} → ${stage.remain}`,
      );
    }
    if (!(stage.bandPx >= 0)) {
      throw new Error(`${EFFECT}: полоса точки шкалы должна быть не меньше 0, получено ${stage.bandPx}`);
    }
    if (!(stage.density >= 0 && stage.density <= 1)) {
      throw new Error(`${EFFECT}: плотность точки шкалы должна быть 0..1, получено ${stage.density}`);
    }
  }
  if (remain[stages.length - 1] !== 0) {
    throw new Error(`${EFFECT}: последняя точка шкалы — остаток 0 (Таймер истёк)`);
  }
  return { remain, bandPx, density };
}

/**
 * Число позиций каждого материала в блоке — метод наибольших остатков: floor
 * от доли × 64, свободные позиции — материалам с наибольшей дробной частью.
 * Доли в сумме дают 1, поэтому свободных позиций меньше, чем материалов.
 */
function materialCounts(share: readonly number[]): Int32Array {
  const counts = new Int32Array(share.length);
  const fraction = new Float64Array(share.length);
  let used = 0;
  for (let i = 0; i < share.length; i++) {
    const exact = share[i]! * MATERIAL_SLOTS;
    counts[i] = Math.floor(exact);
    fraction[i] = exact - counts[i]!;
    used += counts[i]!;
  }
  for (let left = MATERIAL_SLOTS - used; left > 0; left--) {
    let best = 0;
    for (let i = 1; i < share.length; i++) {
      if (fraction[i]! > fraction[best]!) best = i;
    }
    counts[best]!++;
    fraction[best] = 0;
  }
  return counts;
}

function resolveStyle(style: DegradationStyle, width: number, height: number): ResolvedStyle {
  const count = style.material.length;
  if (count < 1 || style.materialShare.length !== count) {
    throw new Error(
      `${EFFECT}: материалов ${count}, долей ${style.materialShare.length} — у каждого материала своя доля`,
    );
  }
  let shareSum = 0;
  for (let i = 0; i < count; i++) {
    const share = style.materialShare[i]!;
    if (!(share >= 0)) {
      throw new Error(`${EFFECT}: доля материала должна быть не меньше 0, получено ${share}`);
    }
    shareSum += share;
  }
  if (Math.abs(shareSum - 1) > 1e-6) {
    throw new Error(`${EFFECT}: доли материалов должны в сумме давать 1, получено ${shareSum}`);
  }
  // Материал по рангу позиции в блоке: первые n₀ позиций — первый материал и т. д.
  const counts = materialCounts(style.materialShare);
  const materialPixel = new Int32Array(MATERIAL_SLOTS);
  let cursor = 0;
  for (let i = 0; i < counts.length; i++) {
    materialPixel.fill(toPixel(style.material[i]!) | 0, cursor, cursor + counts[i]!);
    cursor += counts[i]!;
  }
  const tonguePx = style.tonguePx;
  if (!(Number.isInteger(tonguePx) && tonguePx >= 0)) {
    throw new Error(`${EFFECT}: «языки» — целое число пикселей, не меньше 0, получено ${tonguePx}`);
  }
  const noiseTick = style.noiseTick;
  if (!(Number.isInteger(noiseTick) && noiseTick >= 1)) {
    throw new Error(`${EFFECT}: шаг шума — целое число тиков, не меньше 1, получено ${noiseTick}`);
  }
  const keepOut = new Int32Array(style.keepOut.length * 4);
  for (let i = 0; i < style.keepOut.length; i++) {
    const rect = style.keepOut[i]!;
    checkRect(rect, width, height, `${EFFECT}: неприкосновенный прямоугольник`);
    keepOut[i * 4] = rect.x;
    keepOut[i * 4 + 1] = rect.y;
    keepOut[i * 4 + 2] = rect.x + rect.width - 1;
    keepOut[i * 4 + 3] = rect.y + rect.height - 1;
  }
  return { materialPixel, stages: resolveScale(style.stages), tonguePx, noiseTick, keepOut };
}

export class Degradation {
  private readonly width: number;
  private readonly height: number;
  /** Кластеров по горизонтали и по вертикали: кадр, округлённый вверх до кластера. */
  private readonly cols: number;
  private readonly rows: number;
  /** Позиций вдоль края: большая из сторон кластерной сетки. */
  private readonly alongMax: number;
  /** Стиль; null — не задан, эффект выключен. */
  private readonly style: ResolvedStyle | null;
  /** Reduced motion (DESIGN.md §5.5): полоса статична — тик шума зафиксирован. */
  private reducedMotion = false;

  /** Расстояние до ближайшего края кадра, px; BLOCKED_DIST — кластер неприкосновенен. */
  private readonly dist: Int16Array;
  /** Индекс в таблице полосы: край × alongMax + позиция вдоль края. */
  private readonly reachAt: Int32Array;
  /** Порог матрицы Байера 4×4 кластера, 0..15. */
  private readonly bayer: Uint8Array;
  /** Материал кластера — пиксель кадра в int32-виде. */
  private readonly material: Int32Array;
  /** Дрожание кластера на текущем тике шума: старшие 8 бит hash(тик, кластер). */
  private readonly noise: Uint8Array;
  /** Полоса по (край, позиция вдоль края), px: ширина полосы плюс «язык». */
  private readonly reach: Int16Array;
  /** 65536 / reach: порог плотности считается умножением, без деления на кластер. */
  private readonly invReach: Uint32Array;
  /** «Языки» до сглаживания — значения хеша по (край, позиция вдоль края). */
  private readonly tongueRaw: Uint8Array;
  /** Кольцо — кластеры в досягаемости полосы и смещения их пикселей. */
  private readonly ring: Int32Array;
  private readonly ringOffset: Int32Array;
  private ringCount = 0;
  /** Досягаемость, на которую собрано кольцо: ширина полосы + «языки», px. */
  private ringReachPx = -1;
  /** Тик шума и ширина полосы, на которые посчитаны полоса и дрожание; -1 — ещё не считались. */
  private noiseSeen = -1;
  private bandSeen = -1;

  constructor(options: DegradationOptions) {
    const { width, height } = options;
    // Кадр и вьюпорт — общие проверки эффектов (rect.ts): ошибка в опции не
    // подменяется — исключение при создании, как у вьюпорта рейкастера
    // (ADR-0005 п. 1).
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.style = options.style === undefined ? null : resolveStyle(options.style, width, height);
    this.cols = Math.ceil(width / CLUSTER_PX);
    this.rows = Math.ceil(height / CLUSTER_PX);
    this.alongMax = Math.max(this.cols, this.rows);
    const count = this.cols * this.rows;
    this.dist = new Int16Array(count);
    this.reachAt = new Int32Array(count);
    this.bayer = new Uint8Array(count);
    this.material = new Int32Array(count);
    this.noise = new Uint8Array(count);
    this.reach = new Int16Array(EDGE_COUNT * this.alongMax);
    this.tongueRaw = new Uint8Array(EDGE_COUNT * this.alongMax);
    // Самая дальняя точка полосы: наибольшая ширина по шкале плюс «языки».
    let farReach = 1;
    const style = this.style;
    if (style !== null) {
      const band = style.stages.bandPx;
      for (let i = 0; i < band.length; i++) farReach = Math.max(farReach, Math.ceil(band[i]!));
      farReach += style.tonguePx;
      this.buildClusters(options.viewport, style);
    }
    this.invReach = new Uint32Array(farReach + 1);
    this.ring = new Int32Array(count);
    this.ringOffset = new Int32Array(count);
  }

  /**
   * Reduced motion (DESIGN.md §5.5): полоса статична — дрожание и «языки» не
   * меняются от тика к тику. Ширина и плотность по-прежнему следуют Таймеру.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Статическая геометрия кластеров — один раз при создании: расстояние до
   * края кадра, индекс полосы, порог Байера и материал.
   */
  private buildClusters(viewport: Viewport, style: ResolvedStyle): void {
    const { cols, rows, width, height, alongMax } = this;
    const dist = this.dist;
    const reachAt = this.reachAt;
    const bayer = this.bayer;
    const material = this.material;
    const materialPixel = style.materialPixel;
    const keepOut = style.keepOut;
    const viewLeft = viewport.x;
    const viewTop = viewport.y;
    const viewRight = viewport.x + viewport.width - 1;
    const viewBottom = viewport.y + viewport.height - 1;
    // Кластер целиком в кадре: оба его пикселя по каждой оси.
    const frameRight = width - CLUSTER_PX;
    const frameBottom = height - CLUSTER_PX;
    // Блоки материала идут по кластерной сетке; у края кадра блок неполный, но
    // перемешиваются всё те же 64 позиции.
    const blocksX = Math.ceil(cols / MATERIAL_BLOCK);
    const order = new Uint8Array(MATERIAL_SLOTS);
    for (let by = 0; by * MATERIAL_BLOCK < rows; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        // Позиции блока перемешаны статическим хешем (Фишер–Йетс): ранг позиции
        // не зависит ни от решётки, ни от тика.
        for (let i = 0; i < MATERIAL_SLOTS; i++) order[i] = i;
        const block = by * blocksX + bx;
        for (let j = MATERIAL_SLOTS - 1; j > 0; j--) {
          const other = hash32(MATERIAL_SEED, block * MATERIAL_SLOTS + j) % (j + 1);
          const swapped = order[j] ?? 0;
          order[j] = order[other] ?? 0;
          order[other] = swapped;
        }
        const cx0 = bx * MATERIAL_BLOCK;
        const cy0 = by * MATERIAL_BLOCK;
        const cx1 = Math.min(cols, cx0 + MATERIAL_BLOCK);
        const cy1 = Math.min(rows, cy0 + MATERIAL_BLOCK);
        for (let cy = cy0; cy < cy1; cy++) {
          const y = cy * CLUSTER_PX;
          for (let cx = cx0; cx < cx1; cx++) {
            const c = cy * cols + cx;
            const x = cx * CLUSTER_PX;
            // Порог Байера — по кластерам (клетка матрицы 4×4 кластера = 8×8 px), и в
            // каждом блоке матрица повёрнута на свой сдвиг: точки ложатся равномерно,
            // но без видимой решётки. Сдвиг — старшие биты хеша блока.
            const rotation = hash32(BAYER_ROTATION_SEED, (cx >> 2) + (cy >> 2) * cols);
            bayer[c] = bayer4(cx + ((rotation >>> 24) & 3), cy + ((rotation >>> 26) & 3));
            material[c] = materialPixel[order[(cy - cy0) * MATERIAL_BLOCK + (cx - cx0)] ?? 0] ?? 0;

            // Неприкосновенно: вне вьюпорта (статусбар — владение оверлея), вне кадра
            // (нечётный размер) и внутри прямоугольников keepOut стиля.
            let blocked =
              x > frameRight ||
              y > frameBottom ||
              x < viewLeft ||
              y < viewTop ||
              x + 1 > viewRight ||
              y + 1 > viewBottom;
            for (let r = 0; !blocked && r < keepOut.length; r += 4) {
              blocked =
                x + 1 >= keepOut[r]! && x <= keepOut[r + 2]! && y + 1 >= keepOut[r + 1]! && y <= keepOut[r + 3]!;
            }
            if (blocked) {
              dist[c] = BLOCKED_DIST;
              continue;
            }
            // Расстояние до краёв кадра — от ближних пикселей кластера.
            const toBottom = height - 1 - (y + CLUSTER_PX - 1);
            const toRight = width - 1 - (x + CLUSTER_PX - 1);
            // Ближайший край решает, чьим «языком» кластер достаётся: верх, затем низ,
            // лево, право (при равенстве — раньше по списку).
            let edge = 0;
            let d = y;
            let along = cx;
            if (toBottom < d) {
              edge = 1;
              d = toBottom;
            }
            if (x < d) {
              edge = 2;
              d = x;
              along = cy;
            }
            if (toRight < d) {
              edge = 3;
              d = toRight;
              along = cy;
            }
            dist[c] = d;
            reachAt[c] = edge * alongMax + along;
          }
        }
      }
    }
  }

  /**
   * Пересобрать кольцо: кластеры, до которых может дотянуться полоса. Строки
   * внутри верхней и нижней полос обходятся целиком, прочие — только по краям.
   * Вызывается при смене ширины полосы (редко: пиксель за много секунд).
   */
  private rebuildRing(reachPx: number): void {
    const { cols, rows, width, height } = this;
    const dist = this.dist;
    const ring = this.ring;
    const ringOffset = this.ringOffset;
    // Полоса у левого и правого краёв, кластеров; если полосы сомкнулись — строка целиком.
    const reachCols = Math.min(cols >> 1, Math.ceil(reachPx / CLUSTER_PX));
    const bottomEdge = height - CLUSTER_PX; // расстояние до нижнего края кадра у верхней строки кластера
    let count = 0;
    for (let cy = 0; cy < rows; cy++) {
      const y = cy * CLUSTER_PX;
      const full = Math.min(y, bottomEdge - y) < reachPx;
      const rightStart = cols - reachCols;
      // Отрезок 0 — левая полоса (или вся строка), отрезок 1 — правая.
      for (let segment = 0; segment < 2; segment++) {
        const from = segment === 0 ? 0 : rightStart;
        const to = segment === 0 ? (full ? cols : reachCols) : cols;
        for (let cx = from; cx < to; cx++) {
          const c = cy * cols + cx;
          if ((dist[c] ?? BLOCKED_DIST) >= reachPx) continue;
          ring[count] = c;
          ringOffset[count] = y * width + cx * CLUSTER_PX;
          count++;
        }
        if (full) break;
      }
    }
    this.ringCount = count;
  }

  /**
   * Полоса и «языки» по (край, позиция), обратные значения для порога и
   * дрожание кластеров кольца — на новом тике шума или при новой ширине полосы.
   */
  private rebuildNoise(bandPx: number, noiseTick: number): void {
    const style = this.style;
    if (style === null) return;
    const alongMax = this.alongMax;
    const reach = this.reach;
    const raw = this.tongueRaw;
    const noise = this.noise;
    const seed = Math.imul(noiseTick, 0x9e3779b1) | 0;
    // «Языки»: значение хеша вдоль края, сглаженное [1 4 6 4 1]/16 — язык шире
    // одного кластера, край полосы рваный, а не «гребёнка».
    const rawLength = raw.length; // EDGE_COUNT × alongMax
    for (let i = 0; i < rawLength; i++) raw[i] = hash32(seed ^ 0x5bd1e995, i) >>> 24;
    const tonguePx = style.tonguePx;
    for (let edge = 0; edge < EDGE_COUNT; edge++) {
      const base = edge * alongMax;
      const last = alongMax - 1;
      for (let a = 0; a < alongMax; a++) {
        const l2 = raw[base + Math.max(0, a - 2)] ?? 0;
        const l1 = raw[base + Math.max(0, a - 1)] ?? 0;
        const mid = raw[base + a] ?? 0;
        const r1 = raw[base + Math.min(last, a + 1)] ?? 0;
        const r2 = raw[base + Math.min(last, a + 2)] ?? 0;
        const smooth = (l2 + 4 * l1 + 6 * mid + 4 * r1 + r2) >> 4; // 0..255
        reach[base + a] = bandPx + ((tonguePx * (smooth + 1)) >> 8);
      }
    }
    const invReach = this.invReach;
    for (let r = 1; r <= bandPx + tonguePx; r++) invReach[r] = Math.round(65536 / r);
    // Дрожание кластеров — только у кольца: вне полосы оно не читается.
    const ring = this.ring;
    const count = this.ringCount;
    for (let k = 0; k < count; k++) {
      const c = ring[k] ?? 0;
      noise[c] = hash32(seed, c) >>> 24;
    }
  }

  /**
   * Наложить Деградацию на кадр — после оверлея, до вывода на canvas.
   *
   * @param frame кадр; меняется только внутри вьюпорта и вне keepOut
   * @param remainMs остаток Таймера необратимости, мс (Snapshot.timerRemainMs)
   * @param totalMs длительность Таймера, мс (Snapshot.timerTotalMs)
   * @param tick номер тика sim — источник шума; тот же тик даёт тот же узор
   * @param frameKeepOut неприкосновенные прямоугольники ЭТОГО кадра, px
   *        (§5.3: цифровые бейджи мест, §2.10; SUMWOLF-153) — их Пелена не
   *        пишет. Постоянные (центр вида) — в стиле; здесь — то, что есть
   *        лишь в кадре, где нарисовано. Не заданы или пусто — кольцо цело.
   *        Читаются только в этом вызове
   */
  draw(frame: FrameBuffer, remainMs: number, totalMs: number, tick: number, frameKeepOut?: readonly Viewport[]): void {
    const style = this.style;
    if (style === null) return;
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, Деградация собрана под ${this.width}×${this.height}`);
    }
    // Доли нет (длительность не задана или нуль) — эффекта нет. Остаток без
    // длительности и NaN не проходят сравнение с первой точкой шкалы.
    if (!(totalMs > 0)) return;
    const scale = style.stages;
    const remain = remainMs / totalMs;
    if (!(remain < scale.remain[0]!)) return;

    // Стадия — отрезок шкалы, в который попал остаток; полоса и плотность
    // линейны от начала отрезка к концу.
    const last = scale.remain.length - 1;
    let i = 0;
    while (i < last && remain < scale.remain[i + 1]!) i++;
    const span = scale.remain[i]! - scale.remain[i + 1]!;
    // k = 0 в начале стадии, 1 в конце; остаток вне шкалы не экстраполирует.
    const k = Math.min(1, Math.max(0, (scale.remain[i]! - remain) / span));
    const bandPx = Math.round(scale.bandPx[i]! + (scale.bandPx[i + 1]! - scale.bandPx[i]!) * k);
    const density = scale.density[i]! + (scale.density[i + 1]! - scale.density[i]!) * k;
    // Порог в масштабе 4096 = 16 ступеней Байера × 256 дрожаний.
    const threshold = Math.round(THRESHOLD_SCALE * density);
    if (threshold <= 0) return;

    const noiseTick = this.reducedMotion ? 0 : Math.floor(tick / style.noiseTick);
    const reachPx = bandPx + style.tonguePx;
    if (reachPx !== this.ringReachPx) {
      this.rebuildRing(reachPx);
      this.ringReachPx = reachPx;
    }
    if (noiseTick !== this.noiseSeen || bandPx !== this.bandSeen) {
      this.rebuildNoise(bandPx, noiseTick);
      this.noiseSeen = noiseTick;
      this.bandSeen = bandPx;
    }

    const buf = frame.pixels;
    const width = frame.width;
    const count = this.ringCount;
    const ring = this.ring;
    const ringOffset = this.ringOffset;
    const dist = this.dist;
    const reachAt = this.reachAt;
    const reach = this.reach;
    const invReach = this.invReach;
    const bayer = this.bayer;
    const noise = this.noise;
    const material = this.material;
    const keepOutCount = frameKeepOut?.length ?? 0;
    for (let n = 0; n < count; n++) {
      const c = ring[n] ?? 0;
      // q — на сколько кластер глубже границы полосы (px); вне полосы — пропуск.
      const r = reach[reachAt[c] ?? 0] ?? 0;
      const q = r - (dist[c] ?? BLOCKED_DIST);
      if (q <= 0) continue;
      // Порог: плотность у края × (q / r) — к центру спадает линейно до нуля.
      const limit = Math.imul(threshold * q, invReach[r] ?? 0) >>> 16;
      if ((bayer[c] ?? 0) * 256 + (noise[c] ?? 0) >= limit) continue;
      const pixel = material[c] ?? 0;
      const offset = ringOffset[n] ?? 0;
      if (keepOutCount > 0 && this.blocked(offset, width, frameKeepOut!)) continue;
      // Кластер 2×2 пишется четырьмя пикселями одного материала.
      buf[offset] = pixel;
      buf[offset + 1] = pixel;
      buf[offset + width] = pixel;
      buf[offset + width + 1] = pixel;
    }
  }

  /**
   * Кластер 2×2 с левым верхним пикселем `offset` пересекает один из
   * прямоугольников кадра (перекрытие по обеим осям, края включительно).
   */
  private blocked(offset: number, width: number, rects: readonly Viewport[]): boolean {
    const x = offset % width;
    const y = (offset - x) / width;
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i]!;
      if (x + 1 >= rect.x && x <= rect.x + rect.width - 1 && y + 1 >= rect.y && y <= rect.y + rect.height - 1) return true;
    }
    return false;
  }
}
