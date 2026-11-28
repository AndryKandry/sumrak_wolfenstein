/**
 * Разряд Пелены в материале стены — геометрия молнии и обрастание (SUMWOLF-103),
 * сплошное обрастание стен логова (SUMWOLF-3).
 *
 * Что здесь живёт: ФОРМА. Токены — в textures.ts (paintPelenaSpark,
 * paintPelenaGrowth): этот модуль палитры не знает, только числа — знак
 * расстояния до канала и плотность обрастания. Так рисунок проверяется числами
 * (ствол начинается у верхней кромки, ветви не выходят за текстуру), а цвет —
 * глазами по дампу.
 *
 * Рисунок — «застывший» разряд: молния бьёт из-за потолка, зигзагом идёт вниз
 * и рассыпается на ветви, не доходя до пола. Вокруг — обрастание: сгустки там,
 * где разряд угас. Каждая клетка стены — один законченный рисунок: верхняя
 * кромка текстуры стены — линия потолка, нижняя — пола, поэтому соседние клетки
 * молнию друг друга не продолжают. Стены не анимируются (ADR-0004): «живой»
 * мерцающий разряд — событие эффекта движка, не текстура.
 *
 * Сплошное обрастание (overgrowthField) — та же Пелена массой: стена логова,
 * затянутая целиком, без канала. Это не след разряда и не единичный сигнал —
 * признак глубины (DESIGN §2.5): «глубину показывает масса — обрастание стен и
 * пола целиком».
 *
 * Детерминизм: геометрия — чистая функция seed (raster.seeded), поля — чистые
 * функции координат (raster.noise, raster.smoothNoise). Один seed — один рисунок
 * при каждом запуске. Порядок вызовов генератора — часть данных: два seed,
 * подобранных по дампам (textures.ts), дают эти рисунки только при том же порядке.
 *
 * Координаты — тексели текстуры стены TEX_SIZE × TEX_SIZE (engine/texture).
 */
import { TEX_SIZE } from '../render/engine/texture';
import { noise, seeded, smoothNoise } from './raster';

/**
 * Отрезок канала разряда. `w` — полуширина ядра в текселях (ядро — самая
 * горячая часть канала); `order` — 0 ствол, 1 ветвь, 2 подветвь или шип.
 */
export interface BoltSegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly w: number;
  readonly order: number;
}

/** Точка излома пути; `sign` — знак звена, которым в неё пришли (−1 влево, +1 вправо). */
interface Turn {
  readonly x: number;
  readonly y: number;
  readonly sign: number;
}

/** Параметры зигзага: звенья по 45° (изредка вертикальные), знак меняется в изломе. */
interface Zigzag {
  readonly x: number;
  readonly y: number;
  readonly sign: number;
  /** Конец пути по вертикали: звено, перешедшее её, — последнее. */
  readonly yEnd: number;
  /** Длина звена, тексели: [минимум, максимум]. */
  readonly leg: readonly [number, number];
  /** Доля вертикальных звеньев. */
  readonly verticalP: number;
  /** Вероятность смены знака в изломе. */
  readonly flipP: number;
  /** Знак, к которому путь возвращается: у ветви — наружу от ствола. */
  readonly bias?: number;
  /** Границы рисунка по горизонтали: звено за границей зеркалится. */
  readonly xMin: number;
  readonly xMax: number;
}

/** Зигзаг молнии вниз от точки (x, y) до `yEnd`. */
function zigzag(rnd: () => number, path: Zigzag): Turn[] {
  const turns: Turn[] = [{ x: path.x, y: path.y, sign: path.sign }];
  let sign = path.sign;
  // Звено — не короче двух текселей, поэтому до yEnd меньше ста шагов.
  for (let step = 0; turns[turns.length - 1]!.y < path.yEnd && step < 64; step++) {
    const last = turns[turns.length - 1]!;
    const vertical = rnd() < path.verticalP;
    const leg = path.leg[0] + Math.floor(rnd() * (path.leg[1] - path.leg[0] + 1));
    let x = last.x + (vertical ? 0 : sign * leg);
    if (x < path.xMin || x > path.xMax) {
      sign = -sign;
      x = last.x + sign * leg;
    }
    turns.push({ x, y: last.y + leg, sign });
    if (vertical) continue;
    if (rnd() < path.flipP) sign = -sign;
    if (path.bias !== undefined && sign !== path.bias && rnd() < 0.6) sign = path.bias;
  }
  return turns;
}

/**
 * Геометрия разряда: ствол, 3–5 ветвей, подветви и шипы. Ствол входит у верхней
 * кромки (из-за потолка) и идёт через стену наискось; ветви отходят в изломах
 * ствола, продолжая звено, которым в излом пришли, — развилка. Ядро сужается
 * вдоль каждого пути: ствол 3,6 → 2,2 текселя, ветвь 2,2 → 1,2, подветвь
 * 1,4 → 0,8.
 */
export function discharge(seed: number): readonly BoltSegment[] {
  const rnd = seeded(seed);
  const segments: BoltSegment[] = [];
  const addPath = (turns: readonly Turn[], order: number, w0: number, w1: number): void => {
    for (let i = 1; i < turns.length; i++) {
      const from = turns[i - 1]!;
      const to = turns[i]!;
      const share = (i - 1) / (turns.length - 1);
      segments.push({
        x0: from.x,
        y0: from.y,
        x1: to.x,
        y1: to.y,
        w: w0 + (w1 - w0) * share,
        order,
      });
    }
  };
  /** Зигзаг от точки развилки, записанный в список отрезков. */
  const fork = (order: number, w: readonly [number, number], path: Zigzag): Turn[] => {
    const turns = zigzag(rnd, path);
    addPath(turns, order, w[0], w[1]);
    return turns;
  };

  const sign0 = rnd() < 0.5 ? -1 : 1;
  const trunk = zigzag(rnd, {
    x: sign0 > 0 ? 12 + rnd() * 16 : 36 + rnd() * 16,
    y: -3,
    sign: sign0,
    yEnd: 42 + rnd() * 10,
    leg: [2, 9],
    verticalP: 0.2,
    flipP: 0.72,
    xMin: 8,
    xMax: 56,
  });
  addPath(trunk, 0, 1.8, 1.1);

  const count = 3 + Math.floor(rnd() * 3);
  for (let k = 0; k < count; k++) {
    const at = 1 + Math.floor(((k + 0.15 + rnd() * 0.7) / count) * (trunk.length - 3));
    const forkAt = trunk[Math.min(at, trunk.length - 1)]!;
    const outward = forkAt.sign;
    const length = 8 + rnd() * 10;
    const branch = fork(1, [1.1, 0.6], {
      x: forkAt.x,
      y: forkAt.y,
      sign: outward,
      bias: outward,
      yEnd: forkAt.y + length,
      leg: [2, 5],
      verticalP: 0.1,
      flipP: 0.55,
      xMin: 3,
      xMax: 61,
    });
    if (branch.length > 4 && rnd() < 0.8) {
      const joint = branch[1 + Math.floor(rnd() * (branch.length - 2))]!;
      fork(2, [0.7, 0.4], {
        x: joint.x,
        y: joint.y,
        sign: joint.sign,
        bias: joint.sign,
        yEnd: joint.y + length * (0.3 + rnd() * 0.3),
        leg: [2, 4],
        verticalP: 0.1,
        flipP: 0.5,
        xMin: 3,
        xMax: 61,
      });
    }
  }
  // Шипы: короткие тонкие отростки в изломах ствола — против направления звена.
  for (let k = 0; k < 3; k++) {
    const at = trunk[2 + Math.floor(rnd() * Math.max(1, trunk.length - 4))];
    if (at === undefined) break;
    fork(2, [0.7, 0.35], {
      x: at.x,
      y: at.y,
      sign: -at.sign,
      bias: -at.sign,
      yEnd: at.y + 3 + rnd() * 4,
      leg: [2, 3],
      verticalP: 0,
      flipP: 0.2,
      xMin: 2,
      xMax: 62,
    });
  }
  return segments;
}

/**
 * Знаковое расстояние текселя до края ядра, тексели: больше нуля — внутри
 * ядра, минус расстояние — вне. Пояса рисунка (ядро, гало, обугленная кайма,
 * копоть) — пороги этого поля; их назначает textures.ts.
 */
export function coreField(segments: readonly BoltSegment[]): Float32Array {
  const field = new Float32Array(TEX_SIZE * TEX_SIZE).fill(-64);
  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      let best = -64;
      for (const segment of segments) {
        const dx = segment.x1 - segment.x0;
        const dy = segment.y1 - segment.y0;
        const lengthSq = dx * dx + dy * dy || 1e-6;
        // Доля отрезка до основания перпендикуляра, зажатая в его пределы.
        const along = Math.min(1, Math.max(0, ((cx - segment.x0) * dx + (cy - segment.y0) * dy) / lengthSq));
        const ex = cx - (segment.x0 + dx * along);
        const ey = cy - (segment.y0 + dy * along);
        const value = segment.w - Math.hypot(ex, ey);
        if (value > best) best = value;
      }
      field[y * TEX_SIZE + x] = best;
    }
  }
  return field;
}

/** Сгусток обрастания: центр и радиус, тексели. */
interface Blob {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** Число сгустков обрастания на один след разряда. */
const GROWTH_BLOBS = 18;

/**
 * Отрезок, у которого прорастает сгусток: треть — где-либо вдоль ствола,
 * остальные — на ветвях (Пелена прорастает там, где разряд угас). Без ветвей
 * сгусток уходит на первый отрезок списка — ствол.
 */
function anchorSegment(
  rnd: () => number,
  trunk: readonly BoltSegment[],
  branches: readonly BoltSegment[],
  first: BoltSegment,
): BoltSegment {
  if (rnd() < 0.35 && trunk.length > 0) return trunk[Math.floor(rnd() * trunk.length)]!;
  return branches.length > 0 ? branches[Math.floor(rnd() * branches.length)]! : first;
}

/**
 * Обрастание вокруг разряда: плотность 0..1. GROWTH_BLOBS сгустков радиусом
 * 3–9 текселей стоят у отрезков разряда. Край сгустков деформирован шумом
 * (±3 текселя), чтобы не читались кругами.
 */
export function growthField(seed: number, segments: readonly BoltSegment[]): Float32Array {
  const rnd = seeded((seed ^ 0x9e37) >>> 0);
  const trunk = segments.filter((segment) => segment.order === 0);
  const branches = segments.filter((segment) => segment.order === 1);
  const blobs: Blob[] = [];
  for (let i = 0; i < GROWTH_BLOBS; i++) {
    const anchor = anchorSegment(rnd, trunk, branches, segments[0]!);
    blobs.push({
      x: anchor.x1 + (rnd() - 0.5) * 5,
      y: anchor.y1 + (rnd() - 0.5) * 5,
      r: 3 + rnd() * 6,
    });
  }
  const field = new Float32Array(TEX_SIZE * TEX_SIZE);
  for (let y = 0; y < TEX_SIZE; y++) {
    for (let x = 0; x < TEX_SIZE; x++) {
      const wx = x + (noise(x, y, 211) - 0.5) * 6;
      const wy = y + (noise(x, y, 223) - 0.5) * 6;
      let value = 0;
      for (const blob of blobs) {
        const distance = Math.hypot(wx - blob.x, wy - blob.y) / blob.r;
        if (distance < 1) value = Math.max(value, 1 - distance);
      }
      field[y * TEX_SIZE + x] = value;
    }
  }
  return field;
}

/** Поля сплошного обрастания: масса, жилы и рябь — по текселю стены. */
export interface OvergrowthField {
  /**
   * Плотность массы, 0..1: где Пелена затянула кладку. Сверху вниз растёт —
   * Пелена ползёт с пола. Порог массы назначает textures.ts.
   */
  readonly mass: Float32Array;
  /** Жилы: 1 на оси жилы, к краю спадает; вне жилы — около нуля. */
  readonly vein: Float32Array;
  /** Рябь массы, 0..1: где масса светлее, где темнее — пятна, а не зерно. */
  readonly mottle: Float32Array;
}

/** Доменная деформация массы и жил, тексели: поле «дышит», узор не читается решёткой. */
const OVERGROWTH_WARP = 16;
/** Сжатие массы по вертикали: пятна вытянуты — Пелена стекает вниз. */
const OVERGROWTH_STRETCH = 0.62;
/**
 * Прибавка массы у пола: у пола Пелены больше, у потолка меньше. Ряд 0
 * текстуры — верх стены (линия потолка), ряд TEX_SIZE − 1 — низ (пол): так
 * текстуру кладёт колонна стены (engine/walls), поэтому рост — от y.
 */
const OVERGROWTH_RISE = 0.2;
/** Сдвиг массы: при пороге 0,5 (textures.ts) Пелена занимает около половины стены. */
const OVERGROWTH_SHIFT = -0.07;

/**
 * Сплошное обрастание стены (SUMWOLF-3). Три гладких поля (raster.smoothNoise)
 * с периодом в сторону текстуры: соседние клетки стены показывают ту же
 * текстуру встык, и по горизонтали поля периодичны — шва между клетками нет.
 *  - масса — три октавы (узлы 32, 16 и 8 текселей) в сдвинутой точке: крупные
 *    языки с рваным краем, вытянутые сверху вниз и с прибавкой у пола;
 *  - жилы — гребень поля с узлами 8 текселей: разветвления внутри массы, их
 *    держат светлые ступени обрастания (цвет — textures.ts);
 *  - рябь — отдельное поле с узлами 8 текселей: где масса светлее, где темнее.
 */
export function overgrowthField(seed: number): OvergrowthField {
  const size = TEX_SIZE;
  const mass = new Float32Array(size * size);
  const vein = new Float32Array(size * size);
  const mottle = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      const wx = x + (smoothNoise(x, y, seed + 11, 16, size) - 0.5) * OVERGROWTH_WARP;
      const wy = y + (smoothNoise(x, y, seed + 17, 16, size) - 0.5) * OVERGROWTH_WARP;
      const flow = wy * OVERGROWTH_STRETCH;
      mass[index] =
        0.4 * smoothNoise(wx, flow, seed, 32, size) +
        0.35 * smoothNoise(wx, flow, seed + 1, 16, size) +
        0.25 * smoothNoise(wx, flow, seed + 2, 8, size) +
        (y / size) * OVERGROWTH_RISE +
        OVERGROWTH_SHIFT;
      const vx = x + (smoothNoise(x, y, seed + 23, 16, size) - 0.5) * 12;
      const vy = y + (smoothNoise(x, y, seed + 29, 16, size) - 0.5) * 12;
      const ridge = smoothNoise(vx, vy * 0.8, seed + 5, 8, size);
      vein[index] = 1 - Math.abs(2 * ridge - 1);
      mottle[index] = smoothNoise(wx, wy, seed + 31, 8, size);
    }
  }
  return { mass, vein, mottle };
}
