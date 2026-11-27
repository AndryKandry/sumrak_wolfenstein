/**
 * Колормап «Урон» (DESIGN.md §2.8, ADR-0004 п. 19): отклик на попадание по
 * оперативнику — багровая кайма от краёв 3D-вида, ступенями гаснет за несколько
 * тиков. Сторона, откуда пришёл удар, — не здесь: её показывает индикатор
 * направления урона (§4.9.6, оверлей HUD); кайма общая, по всем краям. Чистая
 * косметика: эффект получает только возраст события playerHit, до состояния
 * sim не доходит и на него не влияет.
 *
 * Что делает: полоса дизера от края вида — сплошная у внешней границы, реже к
 * центру (плотность спадает линейно). Затухание — ступенями: с каждой ступенью
 * доля зажжённых точек падает, после последней кайма гаснет. Без плавного
 * затухания и без альфы (DESIGN.md §2.4, §5).
 *
 * Правила, которые держит движок:
 *  - пишет только внутри вьюпорта 3D-вида (ADR-0005): статусбар — владение
 *    оверлея. Прямоугольники keepOut стиля неприкосновенны (центр вида с
 *    прицелом, §5.3). Кайма начинается на insetPx от края вида: кромку оставляют
 *    индикатору направления урона (§4.9.6) — он читается и под каймой;
 *  - рисуется до оверлея HUD (SUMWOLF-85, §2.8): блоки HUD — «Цель», подпись
 *    «Кукловод» с полосой, плашки сообщений — закрывают кайму собой, и кольцо
 *    остаётся целым. Списка блоков эффект не знает; постоянные прямоугольники
 *    в keepOut вместо этого рвали бы кольцо там, где блока в кадре нет;
 *  - время — возраст события в тиках (snap.tick − event.tick): под паузой кадр
 *    замирает вместе с эффектом, у всех клиентов lockstep одинаков (ADR-0002);
 *  - материал — только токены стиля, доли — по матрице Байера 4×4 (§2.4 п. 2):
 *    смешения двух токенов «в третий» нет, новых цветов нет.
 *
 * Без аллокаций в цикле (SUMWOLF-28): точки каймы с их порогом зажигания
 * собираются один раз при создании и сортируются по порогу; на кадре пишутся
 * только зажжённые на текущей ступени — по типизированным таблицам.
 */
import type { FrameBuffer, Viewport } from './frame';
import { bayer4, toPixel, type Rgb } from './pixel';
import { checkFrameSize, checkRect } from './rect';

/** Стиль колормапа «Урон»: канонические числа DESIGN.md §2.8 и токены материала. */
export interface DamageFlashStyle {
  /**
   * Материал каймы, 0xRRGGBB. Канон §2.8: семейство «Урон» — `g0`,
   * `pelena1`–`pelena4`.
   */
  readonly material: readonly Rgb[];
  /** Доли каждого материала, 0..1, в сумме 1; позиция — та же, что в `material`. */
  readonly materialShare: readonly number[];
  /**
   * Отступ каймы от края вида, px: кромку оставляют индикатору направления
   * урона (§4.9.6: дизер ≤ 12 px у края).
   */
  readonly insetPx: number;
  /** Ширина каймы в первый тик, px: сплошная у внешней границы, реже к центру. */
  readonly bandPx: number;
  /** Жизнь эффекта, тиков, от события playerHit. */
  readonly ticks: number;
  /** Число ступеней затухания, 1..ticks: 1 — без затухания, кайма гаснет сразу. */
  readonly steps: number;
  /** Неприкосновенные прямоугольники кадра: кайма их не пишет (центр вида с прицелом). */
  readonly keepOut: readonly Viewport[];
}

export interface DamageFlashOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): кайма идёт от его краёв, вне его не пишет. */
  readonly viewport: Viewport;
  /** Стиль. Не задан — эффект выключен (кадр не меняется). */
  readonly style?: DamageFlashStyle;
}

/** Порог зажигания точки — целое 1..RANK_MAX: точка горит, пока уровень ступени не ниже порога. */
const RANK_MAX = 4096;

/**
 * Шаг смещения в упакованном ключе сортировки: (порог, смещение пикселя) одним
 * числом — порог в старших разрядах. Смещение меньше кадра (≤ 2^17 при 320×200),
 * порог ≤ 4096 < 2^13: ключ < 2^30, это Smi.
 */
const OFFSET_UNIT = 131072;

/** Клеток матрицы Байера 4×4 — в них раскладываются доли материала. */
const BAYER_CELLS = 16;

/** Имя эффекта в сообщениях об ошибках опций. */
const EFFECT = 'Колормап «Урон»';

/** Проверенный стиль: числа, которым горячий цикл верит без повторных проверок. */
interface ResolvedStyle {
  /** Материал по значению матрицы Байера 0..15: пиксель кадра в int32-виде. */
  readonly pixelByBayer: Int32Array;
  readonly insetPx: number;
  readonly bandPx: number;
  readonly ticks: number;
  readonly steps: number;
  /** Неприкосновенные прямоугольники, четвёрками: левый, верхний, правый, нижний (включительно). */
  readonly keepOut: Int32Array;
}

/**
 * Доли материала в клетках матрицы 4×4 — метод наибольших остатков: floor от
 * доли × 16, свободные клетки — материалам с наибольшей дробной частью. Доли
 * в сумме дают 1, поэтому свободных клеток меньше, чем материалов.
 */
function materialCells(share: readonly number[]): Int32Array {
  const cells = new Int32Array(share.length);
  const fraction = new Float64Array(share.length);
  let used = 0;
  for (let i = 0; i < share.length; i++) {
    const exact = share[i]! * BAYER_CELLS;
    cells[i] = Math.floor(exact);
    fraction[i] = exact - cells[i]!;
    used += cells[i]!;
  }
  for (let left = BAYER_CELLS - used; left > 0; left--) {
    let best = 0;
    for (let i = 1; i < share.length; i++) {
      if (fraction[i]! > fraction[best]!) best = i;
    }
    cells[best]!++;
    fraction[best] = 0;
  }
  return cells;
}

function resolveStyle(style: DamageFlashStyle, width: number, height: number): ResolvedStyle {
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
  const cells = materialCells(style.materialShare);
  const pixelByBayer = new Int32Array(BAYER_CELLS);
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    pixelByBayer.fill(toPixel(style.material[i]!) | 0, cursor, cursor + cells[i]!);
    cursor += cells[i]!;
  }
  const { insetPx, bandPx, ticks, steps } = style;
  if (!(Number.isInteger(insetPx) && insetPx >= 0)) {
    throw new Error(`${EFFECT}: отступ каймы — целое число пикселей, не меньше 0, получено ${insetPx}`);
  }
  if (!(Number.isInteger(bandPx) && bandPx >= 1)) {
    throw new Error(`${EFFECT}: ширина каймы — целое число пикселей, не меньше 1, получено ${bandPx}`);
  }
  if (!(Number.isInteger(ticks) && ticks >= 1)) {
    throw new Error(`${EFFECT}: жизнь эффекта — целое число тиков, не меньше 1, получено ${ticks}`);
  }
  if (!(Number.isInteger(steps) && steps >= 1 && steps <= ticks)) {
    throw new Error(`${EFFECT}: ступеней затухания — целое число, 1..${ticks}, получено ${steps}`);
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
  return { pixelByBayer, insetPx, bandPx, ticks, steps, keepOut };
}

/**
 * Ключи точек каймы — (порог, смещение) одним числом, до сортировки. Точка —
 * пиксель вида вне неприкосновенных прямоугольников, в полосе от insetPx до
 * insetPx + bandPx от края вида, зажигающаяся хотя бы в первый тик.
 */
function collectKeys(style: ResolvedStyle, frameWidth: number, viewport: Viewport): Int32Array {
  const left = viewport.x;
  const top = viewport.y;
  const right = viewport.x + viewport.width - 1;
  const bottom = viewport.y + viewport.height - 1;
  const { insetPx, bandPx, keepOut } = style;
  const keys: number[] = [];
  for (let y = top; y <= bottom; y++) {
    const row = y * frameWidth;
    for (let x = left; x <= right; x++) {
      // Расстояние до ближайшего края вида, px; кайма начинается отступом от него.
      const depth = Math.min(x - left, right - x, y - top, bottom - y) - insetPx;
      if (depth < 0 || depth >= bandPx) continue;
      let blocked = false;
      for (let r = 0; r < keepOut.length; r += 4) {
        if (x >= keepOut[r]! && x <= keepOut[r + 2]! && y >= keepOut[r + 1]! && y <= keepOut[r + 3]!) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // Плотность у внешней границы — 1, к центру — 0. Порог точки — во сколько раз
      // ниже уровня она гаснет: порог матрицы Байера, делённый на плотность.
      const density = 1 - depth / bandPx;
      const onset = (bayer4(x, y) + 0.5) / 16 / density;
      if (onset > 1) continue; // не зажигается даже в первый тик
      keys.push(Math.ceil(onset * RANK_MAX) * OFFSET_UNIT + row + x);
    }
  }
  return Int32Array.from(keys);
}

export class DamageFlash {
  private readonly width: number;
  private readonly height: number;
  /** Стиль; null — не задан, эффект выключен. */
  private readonly style: ResolvedStyle | null;
  /** Число тиков жизни; 0 — эффект выключен. */
  readonly ticks: number;
  /** Смещения точек каймы в буфере кадра, по возрастанию порога зажигания. */
  private readonly offset: Int32Array;
  /** Пиксели тех же точек в int32-виде: непрозрачный пиксель — Smi (SUMWOLF-28). */
  private readonly pixel: Int32Array;
  /** Число горящих точек по ступеням затухания: горят первые litAtStep[step]. */
  private readonly litAtStep: Int32Array;

  constructor(options: DamageFlashOptions) {
    const { width, height } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.style = options.style === undefined ? null : resolveStyle(options.style, width, height);
    this.ticks = this.style?.ticks ?? 0;
    const keys = this.style === null ? new Int32Array(0) : collectKeys(this.style, width, options.viewport);
    keys.sort(); // числовая сортировка без компаратора: по порогу, затем по смещению
    const count = keys.length;
    this.offset = new Int32Array(count);
    this.pixel = new Int32Array(count);
    const pixelByBayer = this.style?.pixelByBayer;
    for (let i = 0; i < count; i++) {
      const at = keys[i]! % OFFSET_UNIT;
      this.offset[i] = at;
      this.pixel[i] = pixelByBayer?.[bayer4(at % width, Math.floor(at / width)) ?? 0] ?? 0;
    }
    const steps = this.style?.steps ?? 0;
    this.litAtStep = new Int32Array(steps);
    for (let step = 0; step < steps; step++) {
      // Уровень ступени — доля начальной плотности: (steps − step) / steps. Горят
      // точки с порогом не выше уровня; таблица упорядочена по порогу, поэтому
      // счёт идёт от её начала — для каждой ступени заново. Ключ — порог в
      // старших разрядах: «порог ≤ уровня» — это ключ меньше (уровень + 1)·OFFSET_UNIT.
      const level = Math.floor((RANK_MAX * (steps - step)) / steps);
      const limit = (level + 1) * OFFSET_UNIT;
      let lit = 0;
      while (lit < count && keys[lit]! < limit) lit++;
      this.litAtStep[step] = lit;
    }
  }

  /**
   * Наложить кайму на кадр — после 3D-вида, до оверлея HUD (SUMWOLF-85).
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида и вне keepOut
   * @param age возраст события playerHit в тиках; вне жизни эффекта — ничего
   */
  draw(frame: FrameBuffer, age: number): void {
    if (age < 0 || age >= this.ticks) return;
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, колормап «Урон» собран под ${this.width}×${this.height}`);
    }
    const steps = this.style?.steps ?? 1;
    const step = Math.min(steps - 1, Math.floor((age * steps) / this.ticks));
    const buf = frame.pixels;
    const offsets = this.offset;
    const pixels = this.pixel;
    const end = this.litAtStep[step] ?? 0;
    for (let i = 0; i < end; i++) buf[offsets[i] ?? 0] = pixels[i] ?? 0;
  }
}
