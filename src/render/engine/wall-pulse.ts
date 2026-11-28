/**
 * Пульсация обрастания (SUMWOLF-116; ревью 111 §6.4): стены со следом разряда
 * Пелены (зона C «Логово») показывают не один застывший кадр текстуры, а три
 * заранее собранных — покой, рост и спад, — и клетка меняет кадр медленно, по
 * своему фазовому сдвигу. Мир «дышит» без фильтра по кадру и без новых цветов.
 *
 * ЧТО МЕНЯЕТСЯ, А ЧТО НЕТ (ревью §6.4):
 *  - только распределение двух соседних токенов обрастания (dark → light):
 *    рисунок — где растёт Пелена, где канал разряда — остаётся рисовкой
 *    src/assets (paintPelenaSpark), движок лишь перераспределяет токены внутри
 *    уже нарисованного. Это дизеринг двух соседних токенов (DESIGN.md §2.4
 *    п. 2), только порог — пятна хеша, а не матрица Байера: обрастание
 *    «наплывает» участками, а не сыплется пиксельным шумом;
 *  - кадр «рост»: часть тёмных текселей (dark) становится светлыми (light);
 *    у края канала — ядра (core) — часть светлых становится ядровой ступенью:
 *    редко и локально, только вплотную к ядру;
 *  - кадр «спад»: часть светлых текселей становится тёмными; ядро не трогается;
 *  - токен, которого нет в правиле, не появляется никогда: кадры собираются
 *    только из dark, light и core, в кадре не бывает ни одного нового токена.
 *    Токены называет сборщик (ADR-0004 п. 1): на стенах зоны C это
 *    pelena1 / pelena2 / pelena3 и никогда не pelena4 (§2.5, §6).
 *
 * КАДРЫ — производные базовой текстуры, собираются один раз при создании
 * (WallPulse.bake): покой — сама текстура, рост и спад — её копии. В hot-цикле
 * стен нет ничего, кроме выбора кадра: WallPulse.frame.
 *
 * ВРЕМЯ. Кадры идут «туда-обратно»: покой → рост → покой → спад → покой … —
 * каждый шаг ровно на одну ступень, без скачка рост ↔ спад. Шаг — stepTicks
 * тиков (сборщик: цикл 2–4 с по ревью §6.4). Фаза клетки — её собственный
 * сдвиг (хеш от координат клетки и id текстуры): соседние клетки живут не
 * синхронно, коридор не мигает целиком.
 *
 * Чистая функция (клетка, тик) → кадр: без Math.random и без состояния между
 * кадрами, тот же снапшот даёт тот же кадр у любого экземпляра рендера.
 *
 * REDUCED MOTION (DESIGN.md §5.5): пульсации нет — каждая клетка показывает
 * кадр покоя, кадр байт-в-байт такой же, как без эффекта. То же — пока время
 * кадра не задано (tick < 0): у Raycaster.render его нет по умолчанию, и
 * статичные сборки (смоуки движка, дампы) рисуются прежним кадром.
 */
import { hash32, hashMod } from './hash';
import { toPixel, type Rgb } from './pixel';
import type { Texture } from './texture';

/** Имя эффекта в сообщениях об ошибках опций. */
const EFFECT = 'Пульсация обрастания';

/**
 * Время кадра не задано: показывается кадр покоя. Отрицательный тик в снапшоте
 * не бывает (тик — число шагов sim от нуля), поэтому знак несёт смысл «нет
 * времени», а не «тик ноль».
 */
export const NO_FRAME_TICK = -1;

/** Шаг узлов поля пятен, тексели: пятна перераспределения в 8–16 текселей. */
const PATCH_PX = 8;

/** Seed поля кадра «рост». */
const SEED_RISE = 0x165667b1 | 0;
/** Seed поля кадра «спад». */
const SEED_EBB = 0xd3a2646c | 0;
/** Seed фазового сдвига клеток. */
const SEED_PHASE = 0x1b873593 | 0;

/**
 * Правило пульсации — токены и числа, которые движок получает ИЗВНЕ
 * (ADR-0004 п. 1). Сборщик собирает правило один раз и замораживает.
 */
export interface WallPulseRule {
  /** Тёмная ступень обрастания (канон §2.5: `pelena1`). */
  readonly dark: Rgb;
  /** Светлая ступень обрастания — соседняя к тёмной (канон: `pelena2`). */
  readonly light: Rgb;
  /** Токен ядра застывшего разряда (канон: `pelena3`) — «редко и локально». */
  readonly core: Rgb;
  /** Доля тёмных текселей, становящихся светлыми в кадре «рост», 0..1. */
  readonly riseShare: number;
  /** Доля светлых текселей, становящихся тёмными в кадре «спад», 0..1. */
  readonly ebbShare: number;
  /** Доля светлых текселей ВПЛОТНУЮ к ядру, становящихся ядром в кадре «рост», 0..1. */
  readonly coreShare: number;
  /** Шаг пульсации, тиков (целое, не меньше 1): столько стоит каждый кадр цикла. */
  readonly stepTicks: number;
}

/** Проверенное правило: токены — пиксели в нативном формате, числа — в пределах. */
interface ResolvedRule {
  readonly dark: number;
  readonly light: number;
  readonly core: number;
  readonly riseShare: number;
  readonly ebbShare: number;
  readonly coreShare: number;
  readonly stepTicks: number;
}

function checkToken(value: number, what: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${EFFECT}: токен «${what}» — цвет 0xRRGGBB, получено ${value}`);
  }
  // int32: тексел текстуры сравнивается в том же виде (SUMWOLF-28).
  return toPixel(value) | 0;
}

function checkShare(value: number, what: string): number {
  if (!(value >= 0 && value <= 1)) {
    throw new Error(`${EFFECT}: доля «${what}» — число 0..1, получено ${value}`);
  }
  return value;
}

function resolveRule(rule: WallPulseRule): ResolvedRule {
  const dark = checkToken(rule.dark, 'тень обрастания');
  const light = checkToken(rule.light, 'свет обрастания');
  if (dark === light) {
    throw new Error(`${EFFECT}: тень и свет обрастания — два соседних токена, получено одно значение`);
  }
  const core = checkToken(rule.core, 'ядро разряда');
  if (core === dark || core === light) {
    throw new Error(`${EFFECT}: ядро разряда — третий токен, не тень и не свет обрастания`);
  }
  const stepTicks = rule.stepTicks;
  if (!(Number.isInteger(stepTicks) && stepTicks >= 1)) {
    throw new Error(`${EFFECT}: шаг пульсации — целое число тиков, не меньше 1, получено ${stepTicks}`);
  }
  return {
    dark,
    light,
    core,
    riseShare: checkShare(rule.riseShare, 'рост'),
    ebbShare: checkShare(rule.ebbShare, 'спад'),
    coreShare: checkShare(rule.coreShare, 'ядро'),
    stepTicks,
  };
}

/** Плавная ступень между узлами поля: пятна круглые, без решётки. */
function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Поле пятен, 0..1: в узлах сетки с шагом PATCH_PX — хеш, между узлами —
 * билинейная интерполяция. Значение текселя — его «очередь» в перераспределении:
 * сначала меняются тексели одного пятна, потом соседнего (selectLowest).
 */
function patchField(seed: number, width: number, height: number): Float32Array {
  const cols = Math.ceil(width / PATCH_PX) + 1;
  const rows = Math.ceil(height / PATCH_PX) + 1;
  const nodes = new Float32Array(cols * rows);
  for (let i = 0; i < nodes.length; i++) nodes[i] = hash32(seed, i) >>> 8;
  const field = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const gy = y / PATCH_PX;
    const row = Math.floor(gy);
    const ty = smooth(gy - row);
    for (let x = 0; x < width; x++) {
      const gx = x / PATCH_PX;
      const col = Math.floor(gx);
      const tx = smooth(gx - col);
      const at = row * cols + col;
      const top = (nodes[at] ?? 0) * (1 - tx) + (nodes[at + 1] ?? 0) * tx;
      const bottom = (nodes[at + cols] ?? 0) * (1 - tx) + (nodes[at + cols + 1] ?? 0) * tx;
      field[y * width + x] = (top * (1 - ty) + bottom * ty) / 0x1000000;
    }
  }
  return field;
}

/**
 * Каких кандидатов меняет кадр: `share` кандидатов с наименьшими значениями
 * поля — пятно или несколько пятен, а не россыпь по всей текстуре. Отбор по
 * рангу, поэтому доля точная: порог «доля от максимума» давал бы иное число
 * перевёрнутых текселей — интерполированное поле неравномерно.
 *
 * @returns маска по текселям текстуры: 1 — тексел меняет токен
 */
function selectLowest(field: Float32Array, candidates: number[], share: number, count: number): Uint8Array {
  const mask = new Uint8Array(count);
  const wanted = Math.round(candidates.length * share);
  if (wanted === 0) return mask;
  // Ранг — по значению поля, при равенстве — по номеру текселя: отбор воспроизводим.
  candidates.sort((a, b) => (field[a] ?? 0) - (field[b] ?? 0) || a - b);
  for (let i = 0; i < wanted; i++) mask[candidates[i] ?? 0] = 1;
  return mask;
}

/**
 * Кадры текстуры: [покой, рост, спад]. Кандидаты — тексели двух ступеней
 * обрастания; порог — по их собственным значениям поля. Кадр «рост» меняет
 * тень на свет и — только вплотную к ядру (сосед по стороне) — свет на ядро;
 * кадр «спад» — свет на тень, ядро не трогает.
 */
function bakeFrames(base: Texture, id: number, rule: ResolvedRule): readonly Texture[] {
  const width = base.width;
  const height = base.height;
  const count = width * height;
  const pixels = base.pixels;
  const riseField = patchField(SEED_RISE ^ Math.imul(id + 1, 0x9e3779b1), width, height);
  const ebbField = patchField(SEED_EBB ^ Math.imul(id + 1, 0x9e3779b1), width, height);
  const darks: number[] = [];
  const lights: number[] = [];
  const coreEdges: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const pixel = (pixels[at] ?? 0) | 0;
      if (pixel === rule.dark) darks.push(at);
      else if (pixel === rule.light) {
        lights.push(at);
        // Сосед по стороне — ядро: светлая ступень вплотную к каналу разряда.
        if (
          (x > 0 && ((pixels[at - 1] ?? 0) | 0) === rule.core) ||
          (x + 1 < width && ((pixels[at + 1] ?? 0) | 0) === rule.core) ||
          (y > 0 && ((pixels[at - width] ?? 0) | 0) === rule.core) ||
          (y + 1 < height && ((pixels[at + width] ?? 0) | 0) === rule.core)
        ) {
          coreEdges.push(at);
        }
      }
    }
  }
  if (darks.length === 0 && lights.length === 0) return [base]; // обрастания в текстуре нет: кадр один
  const riseMask = selectLowest(riseField, darks, rule.riseShare, count);
  const coreMask = selectLowest(riseField, coreEdges, rule.coreShare, count);
  const ebbMask = selectLowest(ebbField, lights, rule.ebbShare, count);
  const rise = new Uint32Array(count);
  const ebb = new Uint32Array(count);
  for (let at = 0; at < count; at++) {
    const pixel = (pixels[at] ?? 0) | 0;
    let risen = pixel;
    let ebbed = pixel;
    if (pixel === rule.dark) {
      if (riseMask[at] !== 0) risen = rule.light;
    } else if (pixel === rule.light) {
      if (ebbMask[at] !== 0) ebbed = rule.dark;
      if (coreMask[at] !== 0) risen = rule.core;
    }
    rise[at] = risen >>> 0;
    ebb[at] = ebbed >>> 0;
  }
  const mask = base.fullbright;
  const frames: Texture[] = [base];
  frames.push(mask === undefined ? { width, height, pixels: rise } : { width, height, pixels: rise, fullbright: mask });
  frames.push(mask === undefined ? { width, height, pixels: ebb } : { width, height, pixels: ebb, fullbright: mask });
  return frames;
}

/**
 * Пульсация стен: кадры по id текстуры. `textures` — таблица стен (индекс = id,
 * та же, что уходит в Raycaster.setTextures), `textureIds` — какие материалы
 * пульсируют (остальные кадр не меняют). Текстура без ступеней обрастания
 * остаётся с одним кадром — не анимируется.
 */
export class WallPulse {
  /** Шаг пульсации, тиков: столько стоит каждая фаза цикла. */
  readonly stepTicks: number;
  /** Кадры по id текстуры: [покой, рост, спад]; undefined — материал не пульсирует. */
  private readonly frames: readonly (readonly Texture[] | undefined)[];
  /** Reduced motion (DESIGN.md §5.5): кадр покоя всегда. */
  private reducedMotion = false;

  private constructor(frames: readonly (readonly Texture[] | undefined)[], stepTicks: number) {
    this.frames = frames;
    this.stepTicks = stepTicks;
  }

  /**
   * Собрать пульсацию: кадры по id текстуры. `textures` — таблица стен (индекс =
   * id, та же, что уходит в Raycaster.setTextures), `textureIds` — какие
   * материалы пульсируют (остальные кадр не меняют). Текстура без ступеней
   * обрастания остаётся с одним кадром — не анимируется. Ошибка в правиле или
   * id — исключение при сборке, не молчаливая подмена.
   */
  static bake(textures: readonly Texture[], textureIds: readonly number[], rule: WallPulseRule): WallPulse {
    const resolved = resolveRule(rule);
    const frames: (readonly Texture[] | undefined)[] = [];
    for (const id of textureIds) {
      if (!(Number.isInteger(id) && id >= 0 && id < textures.length)) {
        throw new Error(`${EFFECT}: id текстуры ${id} вне таблицы стен (0..${textures.length - 1})`);
      }
      const base = textures[id];
      if (base === undefined || frames[id] !== undefined) continue;
      frames[id] = bakeFrames(base, id, resolved);
    }
    return new WallPulse(frames, resolved.stepTicks);
  }

  /** Reduced motion (DESIGN.md §5.5): пульсации нет — каждая клетка показывает кадр покоя. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Кадр материала `textureId` в клетке (cellX, cellY) на тике `tick`.
   * undefined — материал не пульсирует, времени нет (tick < 0), при reduced
   * motion или у материала один кадр: стена рисуется своей текстурой.
   * Чистая функция аргументов — горячий цикл стен, без аллокаций.
   */
  frame(textureId: number, cellX: number, cellY: number, tick: number): Texture | undefined {
    const frames = this.frames[textureId];
    if (frames === undefined || frames.length < 2 || this.reducedMotion || !(tick >= 0)) return undefined;
    const count = frames.length;
    const period = 2 * count - 2; // туда-обратно: покой → рост → покой → спад
    const cell = Math.imul(cellX, 0x9e3779b1) ^ Math.imul(cellY, 0x85ebca77) ^ Math.imul(textureId, 0xc2b2ae3d);
    const phase = (Math.floor(tick / this.stepTicks) + hashMod(hash32(SEED_PHASE, cell), period)) % period;
    return frames[phase < count ? phase : period - phase];
  }
}
