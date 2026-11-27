/**
 * Вспышка попадания (DESIGN.md §2.8, ADR-0004 п. 19): отклик на попадание по
 * врагу — спрайт того, в кого попали, на несколько тиков рисуется вспышкой.
 * Звук попадания один на всю очередь, кайма «Урона» — об уроне оперативнику;
 * здесь светится сам враг, и видно, что выстрел дошёл.
 *
 * Канон §2.8, строка «Попадание по врагу»: `pelena4` — 1 кадр, затем
 * колормап-вспышка у врага. Время — возраст события enemyHit в тиках
 * (snap.tick − event.tick; combat-events.ts); жизнь стиля обязана быть меньше
 * окна журнала — событие покидает окно, и более долгая вспышка оборвалась бы
 * сама (checkWithinEventWindow):
 *  - возраст 0 — сплошной силуэт токеном `solid`: каждый непрозрачный тексел
 *    рисунка — этот токен, деталь на один кадр уходит;
 *  - возрасты 1..ticks − 1 — колормап-вспышка (§2.4 п. 3): тексел — ближайший
 *    по L* токен семейства `family`; рисунок читается, враг на кадре
 *    монохромный. Спадает дизером Байера 4×4 (§2.4 п. 2): с каждым тиком доля
 *    текселов колормапа линейно падает, между ними проглядывает свой токен
 *    тексела. С возраста ticks спрайт обычный.
 * Семейство из одного токена — тоже законный стиль: тогда после первого тика
 * сплошной силуэт дизером растворяется в рисунок, без монохромного кадра.
 *
 * Чистая косметика: эффект получает только возраст события и не доходит ни до
 * состояния sim, ни до урона. Тот же снапшот — тот же кадр, без Math.random.
 *
 * Токены движок не знает — их собирает точка сборки (ADR-0004 п. 1) стилем
 * HitFlashStyle. Здесь только данные: кадры вспышки собираются один раз на
 * таблицу текстур и стиль (bakeHitFlash). Кадр вспышки — текстура того же
 * размера и того же нативного формата, что у спрайта, с той же прозрачностью;
 * рисует его SpriteRenderer в цикле спрайта вместо текселов — с той же обрезкой
 * о стены и тем же затемнением по дистанции (§2.7: вспышка — не светящееся ядро,
 * вдали темнеет вместе со спрайтом). Второго прохода по спрайту нет: на кадре
 * вспышка стоит не дороже обычного спрайта и не аллоцирует (SUMWOLF-28).
 */
import { checkWithinEventWindow } from './combat-events';
import { bayer4, pixelToRgb, toPixel, type Pixel, type Rgb } from './pixel';
import type { Texture } from './texture';

/** Стиль вспышки попадания — канонические токены DESIGN.md §2.8 и её жизнь. */
export interface HitFlashStyle {
  /** Токен сплошного силуэта в первый тик (§2.8: `pelena4`), 0xRRGGBB. */
  readonly solid: Rgb;
  /**
   * Семейство колормап-вспышки, 0xRRGGBB: тексел заменяется ближайшим по L*
   * токеном отсюда (§2.4 п. 3; семейство «Урон» — `g0`, `pelena1`–`pelena4`).
   */
  readonly family: readonly Rgb[];
  /**
   * Жизнь вспышки, тиков, не меньше 1: тик 0 — сплошной силуэт, остальные —
   * колормап-вспышка, редеющая по Байеру.
   */
  readonly ticks: number;
}

/**
 * Кадры вспышки одной текстуры по возрасту 0..ticks − 1: тот же размер и тот
 * же нативный формат, что `Texture.pixels`; пиксель 0 — прозрачный тексел.
 */
export type HitFlashFrames = readonly Uint32Array[];

/** Вспышка для таблицы текстур спрайтов: собрана один раз, на кадре — только чтение. */
export interface HitFlash {
  /** Жизнь вспышки, тиков. */
  readonly ticks: number;
  /**
   * Кадр вспышки текстуры по id и возрасту; null — вспышки нет: текстуры с
   * таким id нет в таблице (заглушка-ошибка) или возраст вне жизни.
   */
  frame(textureId: number, age: number): Uint32Array | null;
}

/** Имя эффекта в сообщениях об ошибках стиля. */
const EFFECT = 'Вспышка попадания';

/** Проверенный стиль: числа, которым сборка кадров верит без повторных проверок. */
interface ResolvedStyle {
  readonly ticks: number;
  /** Токен силуэта в нативном формате кадра. */
  readonly solidPixel: Pixel;
  readonly family: readonly Rgb[];
  /** Светлота L* токенов семейства — та же позиция, что в `family`. */
  readonly familyLightness: readonly number[];
  /** Доля текселов колормапа по возрасту: 1 — весь рисунок, 0 — ни одного. */
  readonly density: Float64Array;
}

/**
 * Светлота CIE L* цвета 0xRRGGBB: sRGB → линейный канал → яркость Y
 * (Rec. 709) → L*. Канон §2.8: колормап заменяет токен «ближайшим по L*».
 */
function lightness(rgb: Rgb): number {
  const linear = (shift: number): number => {
    const v = ((rgb >> shift) & 0xff) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const y = 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0);
  return y <= 216 / 24389 ? (24389 / 27) * y : 116 * Math.cbrt(y) - 16;
}

/** Ближайший по L* токен семейства; при равенстве — первый в списке. */
function nearest(family: readonly Rgb[], lightnesses: readonly number[], l: number): Rgb {
  let best = 0;
  let bestDistance = Math.abs(lightnesses[0]! - l);
  for (let i = 1; i < family.length; i++) {
    const distance = Math.abs(lightnesses[i]! - l);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return family[best]!;
}

function resolveStyle(style: HitFlashStyle): ResolvedStyle {
  const { ticks } = style;
  if (!(Number.isInteger(ticks) && ticks >= 1)) {
    throw new Error(`${EFFECT}: жизнь вспышки — целое число тиков, не меньше 1, получено ${ticks}`);
  }
  checkWithinEventWindow(ticks, EFFECT);
  const { family } = style;
  if (family.length < 1) {
    throw new Error(`${EFFECT}: у семейства колормап-вспышки должен быть хотя бы один токен`);
  }
  const familyLightness = family.map(lightness);
  // Возраст 0 — сплошной силуэт (доля не читается); далее доля линейно падает
  // с 1 до 1 / (ticks − 1): после последнего тика — нуль, спрайт обычный.
  const density = new Float64Array(ticks);
  for (let age = 1; age < ticks; age++) density[age] = (ticks - age) / (ticks - 1);
  return { ticks, solidPixel: toPixel(style.solid), family, familyLightness, density };
}

/** Собрать кадры вспышки одной текстуры — по возрастам, в порядке возрастания. */
function bakeTexture(texture: Texture, style: ResolvedStyle): HitFlashFrames {
  const { width, height, pixels } = texture;
  const { ticks, solidPixel, family, familyLightness, density } = style;
  // Колормап-вспышка (§2.4 п. 3): непрозрачный тексел — ближайший по L* токен
  // семейства; прозрачный и остаётся прозрачным.
  const mapped = new Uint32Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) {
    const texel = pixels[i]!;
    if (texel !== 0) mapped[i] = toPixel(nearest(family, familyLightness, lightness(pixelToRgb(texel))));
  }
  const frames: Uint32Array[] = [];
  for (let age = 0; age < ticks; age++) frames.push(new Uint32Array(pixels.length));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const flash = mapped[i]!;
      if (flash === 0) continue;
      // Дизер — в текселах текстуры, не в пикселях кадра: узор держится за
      // спрайт и не ползёт, когда тот двигается по экрану.
      const dither = (bayer4(x, y) + 0.5) / 16;
      for (let age = 1; age < ticks; age++) {
        frames[age]![i] = dither < (density[age] ?? 0) ? flash : pixels[i]!;
      }
      frames[0]![i] = solidPixel;
    }
  }
  return frames;
}

/** Собранная вспышка: кадры по id текстуры (индекс = id), вне таблицы — нет. */
class BakedHitFlash implements HitFlash {
  readonly ticks: number;
  private readonly frames: readonly HitFlashFrames[];

  constructor(ticks: number, frames: readonly HitFlashFrames[]) {
    this.ticks = ticks;
    this.frames = frames;
  }

  frame(textureId: number, age: number): Uint32Array | null {
    return age >= 0 && age < this.ticks ? (this.frames[textureId]?.[age] ?? null) : null;
  }
}

/**
 * Собрать вспышку для таблицы текстур спрайтов (индекс = id) — один раз при
 * создании и при смене стиля или таблицы. Все текстуры таблицы получают свои
 * кадры: движок не знает, какие ключи — враги, а попадание расписывает sim.
 * Стиль недопустим (жизнь не целая или не меньше окна журнала, пустое
 * семейство) — исключение при сборке, а не молчаливая подмена.
 */
export function bakeHitFlash(textures: readonly Texture[], style: HitFlashStyle): HitFlash {
  const resolved = resolveStyle(style);
  return new BakedHitFlash(
    resolved.ticks,
    textures.map((texture) => bakeTexture(texture, resolved)),
  );
}
