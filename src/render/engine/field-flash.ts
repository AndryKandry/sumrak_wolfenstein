/**
 * Силовое поле Инженера: вспышка удара и распад ступенями (DESIGN.md §2.8,
 * SUMWOLF-81) — способ рисовать спрайт поля, как hit-flash.ts для врага.
 *
 * Канон §2.8, строка «Силовое поле принимает удар»: `misp2` → `g8`,
 * `misp1` → `g6`, «1–2 кадра, только по спрайту поля — игрок видит, что поле
 * держит». Время — возраст события fieldHit в тиках (snap.tick − event.tick;
 * combat-events.ts). Распад поля — «ступенями, не мгновенно»: поле, снятое sim,
 * ещё несколько тиков редеет на месте. Поле в снапшоте этого тика уже нет
 * (контракт EntityKind: убранное поле не выдаётся), поэтому рисует распад
 * ПРИЗРАК — спрайт, который адаптер ставит по событию fieldDecay (позиция — в
 * событии), а ступень выбирает возраст. Оба эффекта короче окна журнала
 * (checkWithinEventWindow): событие покидает окно через 60 тиков, и более
 * долгий распад обрывался бы сам собой.
 *
 * ВСПЫШКА — НЕ КОЛОРМАП. hit-flash.ts заменяет тексел ближайшим по L* токеном
 * семейства (§2.4 п. 3); канон поля задаёт замену по токену: синий `misp2`
 * становится белым `g8` — по светлоте ближайшим к нему был бы `g6`. Поэтому
 * здесь подмена «токен → токен» (FieldFlashStyle.remap): непрозрачный тексел
 * токена `from` рисуется токеном `to`, прочие токены и прозрачные тексели —
 * как есть. Кадры вспышки одного возраста не различаются: эффект — включение
 * и выключение, «остывания» нет.
 *
 * РАСПАД — РЕДЕНИЕ ДИЗЕРОМ, тот же приём, что у каймы «Урона» (§2.8: «три
 * ступени по 3 тика — 100 → 67 → 33 %; точки поздней ступени — подмножество
 * ранних: кайма редеет, не мерцает») и у вспышки попадания (hit-flash.ts).
 * Числа распада канон не задаёт — их назначает сборщик стилем: decaySteps
 * ступеней по decayTicksPerStep тиков; доля текселов ступени i из n —
 * (n − i) / (n + 1): при двух ступенях 2/3 → 1/3 — те же доли, что у каймы
 * «Урона» ПОСЛЕ её сплошного шага. Сплошной ступени у распада нет: сплошным
 * поле было до события, и призрак, неотличимый от живого поля, лгал бы о
 * состоянии (клетка уже проходима для врагов). Порог — матрица Байера 4×4 в
 * ТЕКСЕЛАХ текстуры (§2.4 п. 2): узор держится за спрайт и не ползёт по кадру.
 * Альфа-смешения нет (§2.4): прореженные тексели прозрачны, сквозь них виден кадр.
 *
 * Reduced motion (DESIGN.md §5.5): вспышка и так один кадр всю жизнь — меняется
 * только включением; распад стоит на первой ступени всю жизнь и гаснет целиком,
 * без редения.
 *
 * Чистая косметика: эффект получает только возрасты событий и не доходит ни до
 * состояния sim, ни до урона. Тот же снапшот — тот же кадр, без Math.random.
 *
 * Токены движок не знает (ADR-0004 п. 1) — их собирает точка сборки стилем
 * FieldFlashStyle. Здесь только данные: кадры собираются один раз на таблицу
 * текстур и стиль (bakeFieldFlash). Кадр — текстура того же размера и того же
 * нативного формата, с той же прозрачностью; рисует его SpriteRenderer в цикле
 * спрайта вместо текселов — та же обрезка о стены и то же затемнение по
 * дистанции (§2.7: поле — не маяк, вдали темнеет вместе с кадром). Второго
 * прохода по спрайту нет (SUMWOLF-28).
 */
import { checkWithinEventWindow } from './combat-events';
import { bayer4, toPixel, type Pixel, type Rgb } from './pixel';
import type { Texture } from './texture';

/**
 * Стиль вспышки удара по Силовому полю и его распада — канонические токены
 * DESIGN.md §2.8 (знает сборщик, не движок) и жизнь эффектов в тиках.
 */
export interface FieldFlashStyle {
  /**
   * Подмена «токен → токен» на время вспышки (§2.8: misp2 → g8, misp1 → g6):
   * пара [from, to], 0xRRGGBB. Непрозрачный тексел токена `from` рисуется
   * токеном `to`; текселы прочих токенов и прозрачные — как есть. Хотя бы одна
   * пара: пустая подмена — стиль без эффекта, ошибка сборщика.
   */
  readonly remap: readonly (readonly [from: Rgb, to: Rgb])[];
  /** Жизнь вспышки удара, тиков, не меньше 1 (канон: «1–2 кадра»). */
  readonly flashTicks: number;
  /**
   * Ступени распада — число прореживаний, не меньше 1: каждая поздняя —
   * подмножество ранней, после последней призрак исчезает.
   */
  readonly decaySteps: number;
  /** Тиков на ступень распада, не меньше 1. */
  readonly decayTicksPerStep: number;
}

/** Собранные кадры вспышки и распада для таблицы текстур — один раз на таблицу и стиль. */
export interface FieldFlash {
  /** Жизнь вспышки удара, тиков. */
  readonly flashTicks: number;
  /** Жизнь распада, тиков: decaySteps × decayTicksPerStep. */
  readonly decayTicks: number;
  /**
   * Кадр вспышки удара текстуры `textureId` (тот же размер и формат, та же
   * прозрачность); null — текстуры с таким id в таблице нет (заглушка-ошибка)
   * или возраст вне жизни.
   */
  flashFrame(textureId: number, age: number): Uint32Array | null;
  /**
   * Кадр распада текстуры `textureId` по возрасту: ступень
   * ⌊возраст / decayTicksPerStep⌋. null — текстуры нет или распад кончился
   * (возраст вне жизни). `reducedMotion` (§5.5) — первая ступень всю жизнь.
   */
  decayFrame(textureId: number, age: number, reducedMotion?: boolean): Uint32Array | null;
}

/** Имя эффекта в сообщениях об ошибках стиля. */
const EFFECT_FLASH = 'Вспышка удара по Силовому полю';
const EFFECT_DECAY = 'Распад Силового поля';

/** Проверенный стиль: числа, которым сборка кадров верит без повторных проверок. */
interface ResolvedStyle {
  readonly flashTicks: number;
  readonly decaySteps: number;
  readonly decayTicksPerStep: number;
  readonly decayTicks: number;
  /** Тексел токена `from` (нативный формат) → тексел токена `to`. */
  readonly remap: ReadonlyMap<Pixel, Pixel>;
  /** Доля текселов ступени распада: (steps − i) / (steps + 1). */
  readonly density: Float64Array;
}

function resolveStyle(style: FieldFlashStyle): ResolvedStyle {
  const { flashTicks, decaySteps, decayTicksPerStep } = style;
  if (!(Number.isInteger(flashTicks) && flashTicks >= 1)) {
    throw new Error(`${EFFECT_FLASH}: жизнь — целое число тиков, не меньше 1, получено ${flashTicks}`);
  }
  checkWithinEventWindow(flashTicks, EFFECT_FLASH);
  if (!(Number.isInteger(decaySteps) && decaySteps >= 1)) {
    throw new Error(`${EFFECT_DECAY}: число ступеней — целое, не меньше 1, получено ${decaySteps}`);
  }
  if (!(Number.isInteger(decayTicksPerStep) && decayTicksPerStep >= 1)) {
    throw new Error(`${EFFECT_DECAY}: тиков на ступень — целое, не меньше 1, получено ${decayTicksPerStep}`);
  }
  const decayTicks = decaySteps * decayTicksPerStep;
  checkWithinEventWindow(decayTicks, EFFECT_DECAY);
  if (style.remap.length < 1) {
    throw new Error(`${EFFECT_FLASH}: подмена токенов пуста — нужна хотя бы одна пара (§2.8: misp2 → g8)`);
  }
  const remap = new Map<Pixel, Pixel>();
  for (const pair of style.remap) remap.set(toPixel(pair[0]), toPixel(pair[1]));
  const density = new Float64Array(decaySteps);
  for (let step = 0; step < decaySteps; step++) density[step] = (decaySteps - step) / (decaySteps + 1);
  return { flashTicks, decaySteps, decayTicksPerStep, decayTicks, remap, density };
}

/** Кадры одной текстуры: вспышка удара и ступени распада. */
interface TextureFrames {
  readonly flash: Uint32Array;
  readonly decay: readonly Uint32Array[];
}

function bakeTexture(texture: Texture, style: ResolvedStyle): TextureFrames {
  const { width, height, pixels } = texture;
  const { remap, density } = style;
  const flash = new Uint32Array(pixels.length);
  const decay: Uint32Array[] = [];
  for (let step = 0; step < density.length; step++) decay.push(new Uint32Array(pixels.length));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const texel = pixels[i]!;
      if (texel === 0) continue; // прозрачный остаётся прозрачным во всех кадрах
      flash[i] = remap.get(texel) ?? texel;
      // Дизер — в текселах текстуры, не в пикселях кадра: узор держится за спрайт.
      const dither = (bayer4(x, y) + 0.5) / 16;
      for (let step = 0; step < decay.length; step++) decay[step]![i] = dither < density[step]! ? texel : 0;
    }
  }
  return { flash, decay };
}

/** Собранный эффект: кадры по id текстуры (индекс = id), вне таблицы — нет. */
class BakedFieldFlash implements FieldFlash {
  readonly flashTicks: number;
  readonly decayTicks: number;
  private readonly steps: number;
  private readonly ticksPerStep: number;
  private readonly frames: readonly TextureFrames[];

  constructor(style: ResolvedStyle, frames: readonly TextureFrames[]) {
    this.flashTicks = style.flashTicks;
    this.decayTicks = style.decayTicks;
    this.steps = style.decaySteps;
    this.ticksPerStep = style.decayTicksPerStep;
    this.frames = frames;
  }

  flashFrame(textureId: number, age: number): Uint32Array | null {
    return age >= 0 && age < this.flashTicks ? (this.frames[textureId]?.flash ?? null) : null;
  }

  decayFrame(textureId: number, age: number, reducedMotion = false): Uint32Array | null {
    if (!(age >= 0 && age < this.decayTicks)) return null;
    const frames = this.frames[textureId];
    if (frames === undefined) return null;
    // Reduced motion (§5.5): первая ступень всю жизнь, без редения.
    const step = reducedMotion ? 0 : Math.min(this.steps - 1, Math.floor(age / this.ticksPerStep));
    return frames.decay[step] ?? null;
  }
}

/**
 * Собрать вспышку и распад для таблицы текстур спрайтов (индекс = id) — один
 * раз при создании и при смене стиля или таблицы. Все текстуры таблицы получают
 * свои кадры: движок не знает, какой ключ — поле, а события расписывает sim.
 * Стиль недопустим (жизнь не целая, не меньше окна журнала, пустая подмена) —
 * исключение при сборке, а не молчаливая подмена.
 */
export function bakeFieldFlash(textures: readonly Texture[], style: FieldFlashStyle): FieldFlash {
  const resolved = resolveStyle(style);
  return new BakedFieldFlash(
    resolved,
    textures.map((texture) => bakeTexture(texture, resolved)),
  );
}
