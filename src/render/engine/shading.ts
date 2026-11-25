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
    this.darkNear = darkNear;
    this.darkFar = darkFar;
    this.darkLevels = darkLevels;
    this.levelFactor = new Uint16Array(darkLevels);
    for (let level = 0; level < darkLevels; level++) {
      this.levelFactor[level] = Math.round((level * 256) / (darkLevels - 1));
    }
    this.darkSide = Math.round(Math.min(1, Math.max(0, darkSideFactor)) * 256);
  }

  /** Фактор яркости 0..256 на дистанции. */
  factor(dist: number): number {
    if (dist <= this.darkNear) return 256;
    if (dist >= this.darkFar) return 0;
    const k = (this.darkFar - dist) / (this.darkFar - this.darkNear);
    const level = Math.round(k * (this.darkLevels - 1));
    return this.levelFactor[level] ?? 0;
  }

  /** Фактор для грани стены: тёмные грани N/S — side = 1. */
  wallFactor(dist: number, side: number): number {
    const factor = this.factor(dist);
    return side === 1 ? (factor * this.darkSide) >> 8 : factor;
  }
}
