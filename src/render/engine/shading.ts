/**
 * Дистанционное затемнение: чем дальше поверхность, тем ближе к чёрному.
 *
 * Правила — дизайн-система sumwolf (DESIGN.md §2.7 «Свет и затемнение»):
 *  - ближе dark-near — без затемнения, дальше dark-far — чистый чёрный;
 *  - между ними линейно, с квантованием на dark-levels ступеней: ступени
 *    видны — это канон жанра, не баг;
 *  - грани N/S (side = 1) темнее граней E/W на side-shade — «затемнение
 *    коробки»: без него стены разных осей сливаются.
 *
 * Фактор — целое 0..256 (256 — исходный цвет), чтобы горячий цикл умножал
 * каналы сдвигом, а не делил float.
 *
 * Два входа (SUMWOLF-28): аргументом-числом — factor(dist) / wallFactor(dist,
 * side), для тестов и редких вызовов; записью — factorAt(sample) /
 * wallFactorAt(sample, side), для горячего цикла рендера. Аргумент-double на
 * границе НЕинлайненного вызова V8 боксит в HeapNumber — по аллокации на
 * каждый столбец и спрайт; дистанция полем записи читается внутри, и боксить
 * нечего. Инлайнит ли V8 вызов — не наше решение, поэтому горячий путь от него
 * не зависит.
 */
export class DistanceShading {
  /** Дистанция ближе которой затемнения нет, клетки. */
  readonly darkNear: number;
  /** Дистанция, начиная с которой кадр чёрный, клетки. */
  readonly darkFar: number;
  /** Число ступеней затемнения. */
  readonly darkLevels: number;
  /** Фактор 0..256 для каждой ступени: 0 — чёрный, darkLevels − 1 — исходный цвет. */
  private readonly levelFactor: Uint16Array;
  /** Фактор для тёмных граней, 0..256. */
  private readonly darkSide: number;

  constructor(darkNear: number, darkFar: number, darkLevels: number, darkSideFactor: number) {
    if (!(darkNear >= 0 && darkNear < darkFar)) {
      throw new Error('Затемнение: должно быть 0 ≤ dark-near < dark-far');
    }
    if (!Number.isInteger(darkLevels) || darkLevels < 2) {
      throw new Error('Затемнение: ступеней должно быть не меньше двух');
    }
    // NaN (в т.ч. от нечисла) прошёл бы тихо: факторы тёмных граней стали бы NaN,
    // а (factor × NaN) >> 8 — нулём: грани N/S гасли бы целиком.
    if (!Number.isFinite(darkSideFactor)) {
      throw new Error('Затемнение: side-shade должен быть конечным числом');
    }
    this.darkNear = darkNear;
    this.darkFar = darkFar;
    this.darkLevels = darkLevels;
    this.levelFactor = new Uint16Array(darkLevels);
    for (let level = 0; level < darkLevels; level++) {
      this.levelFactor[level] = Math.round((level * 256) / (darkLevels - 1));
    }
    this.darkSide = Math.round(Math.min(1, Math.max(0, darkSideFactor)) * 256);
  }

  /** Фактор яркости 0..256 на дистанции. Не горячий цикл: дистанция — аргумент. */
  factor(dist: number): number {
    return this.factorAt({ dist });
  }

  /** Фактор яркости 0..256 на дистанции из записи — для горячего цикла. */
  factorAt(sample: DistanceSample): number {
    const dist = sample.dist;
    if (dist <= this.darkNear) return 256;
    if (dist >= this.darkFar) return 0;
    const k = (this.darkFar - dist) / (this.darkFar - this.darkNear);
    const level = Math.round(k * (this.darkLevels - 1));
    return this.levelFactor[level] ?? 0;
  }

  /** Фактор для грани стены: тёмные грани N/S — side = 1. Не горячий цикл. */
  wallFactor(dist: number, side: number): number {
    return this.wallFactorAt({ dist }, side);
  }

  /** Фактор для грани стены с дистанцией из записи — для горячего цикла. */
  wallFactorAt(sample: DistanceSample, side: number): number {
    const factor = this.factorAt(sample);
    return side === 1 ? (factor * this.darkSide) >> 8 : factor;
  }
}

/**
 * Запись с дистанцией — откуда затемнение читает дистанцию в горячем цикле.
 * У стен это сама запись попадания луча (RayHit), у спрайтов — запись рендера.
 */
export interface DistanceSample {
  dist: number;
}
