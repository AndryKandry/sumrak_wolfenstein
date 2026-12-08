/**
 * Разряды аномальных узлов (SUMWOLF-116; ревью 111 §6.2): редкое локальное
 * событие мира — угловатая молния 1–2 px из ядра узла. Только показ: sim не
 * знает о разрядах, до неё ничего не доходит, узлы стоят в Рейде как записи
 * вида `item` с ключом `item:anomaly-node` (данные карты и src/assets).
 *
 * ЧТО РИСУЕТСЯ. Узел на тике `tick` либо разряжается, либо нет: расписание —
 * чистая функция номера тика и id сущности (hash32, hash.ts), без Math.random
 * и без состояния между кадрами. Один и тот же снапшот даёт один и тот же кадр
 * у любого экземпляра рендера, под паузой разряд замирает вместе с тиком.
 *  - ПАУЗА. Узел разряжается раз в gapTicks [минимум..максимум] (ревью §6.2:
 *    раз в 3–7 с); период и фазовый сдвиг — свои у каждого узла (хеш по id),
 *    поэтому узлы не бьют хором.
 *  - СТУПЕНИ. Разряд живёт steps.length × stepTicks тиков; каждый шаг —
 *    жёсткая ступень: молния выходит целиком в первый тик и умирает ОТ
 *    КОНЧИКОВ К СВОЕМУ НАЧАЛУ (на ступени s показано (steps.length − s) /
 *    steps.length длины каждой дуги), токен канала — steps[s]. Без плавного
 *    затухания и без строба: событие редкое, темп его — раз в несколько секунд.
 *  - ФОРМА. Ствол — зигзаг из ядра вверх: звенья наискось попеременно вправо
 *    и влево (45°), изредка отвесно или вбок, — как застывший разряд на стене
 *    (src/assets/pelena.ts); на конце — развилка, из изломов — ветви, через
 *    вариант — короткая дуга в пол. Варианты собраны один раз при создании;
 *    событие выбирает вариант и его зеркальность хешем (тик начала, id).
 *    Ствол — пиксель канала со вторым пикселем ветвей (2 px), ветви — 1 px.
 *    Ни ореола, ни засветки кадра: площадь события — сотые доли вида.
 *  - МАСШТАБ. Дальность — reach высот узла на экране (узел ближе — разряд
 *    крупнее) в пределах reachPx: вблизи разряд не заливает вид, вдали линии
 *    не рвутся и остаются 1 px.
 *  - БЮДЖЕТ ПОЛЯ ЗРЕНИЯ (ревью §6.2): одновременно виден ОДИН заметный разряд.
 *    Расписание идёт у всех узлов, рисуется ближайний из тех, чьё ядро в виду
 *    и не за стеной; прочие в этом кадре молчат.
 *
 * ЧТО ДЕРЖИТ ДВИЖОК. Токенов он не знает (ADR-0004 п. 1) — их сборщик ждёт в
 * стиле, а правила кадра соблюдает сам:
 *  - разряд — не светящееся ядро (§2.7: fullbright — только ядро узла): линии
 *    затемняются по дистанции со всем кадром, вдали гаснут вместе с узлом;
 *  - пиксель за стеной не пишется: столбец закрыт — его держит z-буфер стен
 *    (Raycaster.zBuffer), как у спрайтов;
 *  - пиксель за преградой высоты не пишется (SUMWOLF-339): на рейде с Секторами
 *    высоты столбец закрывают только первая стена и дверь — подступёнок, кромка
 *    и перемычка его НЕ закрывают, — поэтому разряд, как и спрайты, режется о
 *    ПЕР-ПИКСЕЛЬНУЮ глубину кадра (Raycaster.pixelDepth, ADR-0008 п. 16):
 *    пиксель пишется ⇔ глубина узла < глубина его строки. Ею же решено, за
 *    преградой ли ядро (узел «за стеной» — не выбирается). Плоский рейд кадр
 *    побитно прежний: там колонки глубину не пишут, столбцового теста довольно;
 *  - разряд стоит на месте УЗЛА в кадре, а не на базовой плоскости: спрайт
 *    узла поднят на пол своей клетки (EngineSprite.z, ADR-0008 п. 16), и ядро
 *    разряда уходит на тот же подъём — иначе на поднятом полу разряд бил из
 *    пустоты ниже узла. Низ узла берётся из спрайта узла в списке кадра;
 *  - пиксель не пишется поверх ближнего спрайта: список спрайтов кадра даёт
 *    «кроющие» спрайты — ближе узла по глубине. Кроет непрозрачный ТЕКСЕЛ
 *    кадра спрайта — тот же, что рисует SpriteRenderer в этом пикселе (таблица
 *    текстур спрайтов по id — её передаёт сборщик); прозрачный тексел не кроет:
 *    вуаль фантома и прозрачный холст над трупом разряд пропускают. Таблицы
 *    нет — кроет прямоугольник холста целиком (оценка с запасом). Кроет
 *    тексел, а не холст, — из-за кадров смерти (SUMWOLF-139): труп лежит в
 *    нижней трети холста живого, и холст прятал бы разряд за трупом в
 *    невидимом коробе;
 *  - ядро не трогается: квадрат светящихся текселов текстуры узла — тоже
 *    кроющий прямоугольник, разряд выходит из-под ядра, а не поверх него;
 *  - пишет только внутри вьюпорта 3D-вида (ADR-0005).
 *
 * REDUCED MOTION (DESIGN.md §5.5; ревью §6.2: «неподвижное ядро»): разрядов
 * нет вовсе — кадр без эффекта, узел показан спрайтом.
 *
 * ПОРЯДОК КАДРА: после 3D-вида (стены и спрайты, z-буфер готов), до оружия
 * от первого лица и оверлея — событие мира, как вспышка попадания (§2.8).
 *
 * Без аллокаций в цикле (SUMWOLF-28): формы — таблицы Int16 по вариантам и
 * ступеням, кроющие прямоугольники — типизированные массивы, растущие только
 * вместе с числом спрайтов ближе узла; на кадре — выбор узла, несколько
 * умножений и записи в буфер. Дробные величины (глубина, проекция узла)
 * лежат в полях, а не идут аргументами в отрисовку отрезка: не-Smi на границе
 * вызова V8 боксит, если вызов не инлайнен (правило walls.ts, sprites.ts).
 */
import type { EntitySnapshot } from '../../sim/types';
import type { Camera } from './camera';
import type { FrameBuffer, Viewport } from './frame';
import { hash32, hashMod } from './hash';
import { shadeInt32, toPixel, type Rgb } from './pixel';
import { checkFrameSize, checkRect } from './rect';
import type { DistanceSample, DistanceShading } from './shading';
import type { EngineSprite } from './sprites';
import type { Texture } from './texture';

/** Имя эффекта в сообщениях об ошибках опций. */
const EFFECT = 'Разряд узла';

/** Узел ближе к камере не рисуется — как у спрайтов (sprites.ts, MIN_DEPTH). */
const MIN_DEPTH = 0.01;

/** Число форм разряда: событие выбирает одну хешем (тик начала, id узла). */
const VARIANTS = 12;

/** Единица таблицы отрезков: 1/64 дальности — координаты в Int16 с запасом. */
const UNIT = 64;

/** Предел шагов алгоритма Брезенхэма на отрезок: дальность не больше reachPx, предел — страховка от бесконечного цикла. */
const MAX_LINE_STEPS = 4096;

/** Seed расписания: пауза между разрядами узла. */
const SEED_GAP = 0x6c8e9cf5 | 0;
/** Seed расписания: фазовый сдвиг узла. */
const SEED_PHASE = 0x2b1b3c6d | 0;
/** Seed события: вариант формы, зеркальность, сторона второго пикселя. */
const SEED_VARIANT = 0x2545f491 | 0;
/** Seed форм: генерация вариантов при создании. */
const SEED_SHAPE = 0x94d049bb | 0;

/** Румбы звена (кратно 45°), y вверх: 0 — вправо, 2 — вверх, 4 — влево, 6 — вниз. */
const DIR_X: readonly number[] = [1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2, 0, Math.SQRT1_2];
const DIR_Y: readonly number[] = [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2];

/** Ветви — от правого горизонта до левого через верх: вниз не заворачивают. */
const BRANCH_MIN_DIR = 0;
const BRANCH_MAX_DIR = 4;
/** Дуга в пол: короткая, вниз-вбок от узла (румбы 5 и 7). */
const FLOOR_MIN_DIR = 5;
const FLOOR_MAX_DIR = 7;

/**
 * Стиль разряда — токены и числа, которые движок получает ИЗВНЕ (ADR-0004
 * п. 1): узел — лор-декор зоны C «Логово» (DESIGN.md §2.5), разряд — токены
 * обрастания вокруг него. Сборщик собирает стиль один раз и замораживает.
 */
export interface NodeDischargeStyle {
  /**
   * Токен канала по ступеням, от первой к последней: разряд остывает
   * ступенями, не плавно. Число ступеней — длина списка (ревью §6.2: три).
   */
  readonly steps: readonly Rgb[];
  /** Токен ветвей и второго пикселя ствола — холоднее канала. */
  readonly branch: Rgb;
  /** Длительность одной ступени, тиков (целое, не меньше 1). */
  readonly stepTicks: number;
  /**
   * Пауза между разрядами одного узла — [минимум, максимум], тиков (целые,
   * не меньше 1, минимум ≤ максимум): период узла — хеш по id в этих пределах.
   */
  readonly gapTicks: readonly [number, number];
  /** Дальность разряда в высотах узла на экране (больше нуля). */
  readonly reach: number;
  /** Пределы дальности, px кадра — [минимум, максимум]: целые, не меньше 1, минимум ≤ максимум. */
  readonly reachPx: readonly [number, number];
}

/**
 * Вид узла — те же ключ, размер и сдвиг, что у записи таблицы спрайтов
 * (SpriteAsset), плюс его текстура: ядро узла — центр её светящихся текселов.
 */
export interface NodeDischargeNode {
  /** Canonical-ключ узла — тот же, что EntitySnapshot.spriteKey записи узла (объявляет src/assets). */
  readonly key: string;
  /** Ширина узла в клетках (высота стены = 1). */
  readonly width: number;
  /** Высота узла в клетках. */
  readonly height: number;
  /** Вертикальный сдвиг центра, клетки (> 0 — вниз), как у спрайта. */
  readonly vMove: number;
  /** Текстура узла: маска fullbright (DESIGN.md §2.7) называет ядро — откуда бьёт разряд. */
  readonly texture: Texture;
}

export interface NodeDischargeOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): вне его разряд не пишет. */
  readonly viewport: Viewport;
  /** Фокус проекции, px на клетку, — тот же, что у рейкастера (изотропия, ADR-0005 п. 4). */
  readonly focal: number;
  /** Вид узла. Не задан — эффект выключен (кадр не меняется). */
  readonly node?: NodeDischargeNode;
  /** Стиль разряда. Не задан — эффект выключен (кадр не меняется). */
  readonly style?: NodeDischargeStyle;
  /**
   * Текстуры спрайтов по id (индекс = id) — та же таблица, что у рейкастера
   * (RaycasterOptions.spriteTextures). По ней ближний спрайт закрывает разряд
   * только непрозрачным текселом своего кадра. Не задана — спрайт закрывает
   * прямоугольник холста целиком (оценка с запасом).
   */
  readonly spriteTextures?: readonly Texture[];
}

/** Ядро в холсте узла, доли холста 0..1 от левого верхнего угла (та же система, что у спрайта). */
interface CoreAnchor {
  /** Центр ядра — точка, из которой выходят дуги. */
  readonly cu: number;
  readonly cv: number;
  /** Квадрат светящихся текселов: разряд его не пишет. */
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

/** Проверенный вид узла: числа, которым отрисовка верит без повторных проверок. */
interface ResolvedNode {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly vMove: number;
  readonly core: CoreAnchor;
  /** Текстура узла — опознает спрайт узла в списке кадра (тот же объект, что в таблице спрайтов). */
  readonly texture: Texture;
}

/** Проверенный стиль: токены — пиксели кадра в int32-виде (SUMWOLF-28). */
interface ResolvedStyle {
  /** Пиксель канала по ступеням. */
  readonly stepPixels: Int32Array;
  /** Пиксель ветвей и второго пикселя ствола. */
  readonly branchPixel: number;
  readonly stepTicks: number;
  /** Пауза между разрядами узла: период = gapMin + hash % gapSpan. */
  readonly gapMin: number;
  readonly gapSpan: number;
  /** Жизнь разряда, тиков: ступени × stepTicks. */
  readonly life: number;
  readonly reach: number;
  readonly reachMin: number;
  readonly reachMax: number;
}

/** Ступень разряда: отрезки x0, y0, x1, y1 в единицах 1/UNIT дальности; экранные оси (y вниз). */
interface BakedStep {
  /** Ствол: пиксель канала со вторым пикселем ветвей (2 px). */
  readonly trunk: Int16Array;
  /** Ветви: 1 px токеном ветвей. */
  readonly branches: Int16Array;
}

/** Дуга — точки от её начала (ядро либо излом ствола), доли дальности, y вверх. */
interface Arc {
  readonly x: number[];
  readonly y: number[];
  /** Румб звена, выходящего из точки с тем же номером. */
  readonly dirs: number[];
  /** 0 — ствол, 1 — ветвь. */
  readonly order: number;
}

/** Форм не собрано: эффект выключен. */
const NO_VARIANTS: readonly (readonly BakedStep[])[] = Object.freeze([]);
/** Сущности не заданы (снапшот, собранный вручную): узлов нет. */
const NO_ENTITIES: readonly EntitySnapshot[] = Object.freeze([]);

/**
 * Ядро узла — по маске светящихся текселов его текстуры: центр и квадрат.
 * Текстуры без светящихся текселов узлом быть не может: ядро — то, из чего
 * бьёт разряд (§2.7). Ошибка в опции — исключение при создании.
 */
function coreOf(texture: Texture): CoreAnchor {
  const mask = texture.fullbright;
  const width = texture.width;
  const height = texture.height;
  if (mask === undefined) {
    throw new Error(`${EFFECT}: у текстуры узла нет светящегося ядра (маска fullbright, DESIGN.md §2.7)`);
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 0) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (minX > maxX) {
    throw new Error(`${EFFECT}: у текстуры узла нет светящегося ядра (маска fullbright, DESIGN.md §2.7)`);
  }
  return {
    cu: (minX + maxX + 1) / (2 * width),
    cv: (minY + maxY + 1) / (2 * height),
    u0: minX / width,
    v0: minY / height,
    u1: (maxX + 1) / width,
    v1: (maxY + 1) / height,
  };
}

function resolveNode(node: NodeDischargeNode): ResolvedNode {
  const { width, height, vMove } = node;
  if (node.key === '') {
    throw new Error(`${EFFECT}: у узла обязан быть canonical-ключ спрайта`);
  }
  if (!(width > 0 && height > 0 && Number.isFinite(vMove))) {
    throw new Error(`${EFFECT}: узел — ${width}×${height} клеток со сдвигом ${vMove}; размер положителен, сдвиг конечен`);
  }
  return { key: node.key, width, height, vMove, core: coreOf(node.texture), texture: node.texture };
}

function resolveStyle(style: NodeDischargeStyle): ResolvedStyle {
  const count = style.steps.length;
  if (count < 1) {
    throw new Error(`${EFFECT}: у разряда должна быть хотя бы одна ступень`);
  }
  const stepPixels = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const token = style.steps[i]!;
    if (!Number.isFinite(token)) {
      throw new Error(`${EFFECT}: токен ступени №${i} — цвет 0xRRGGBB, получено ${token}`);
    }
    stepPixels[i] = toPixel(token) | 0;
  }
  if (!Number.isFinite(style.branch)) {
    throw new Error(`${EFFECT}: токен ветвей — цвет 0xRRGGBB, получено ${style.branch}`);
  }
  const stepTicks = style.stepTicks;
  if (!(Number.isInteger(stepTicks) && stepTicks >= 1)) {
    throw new Error(`${EFFECT}: длительность ступени — целое число тиков, не меньше 1, получено ${stepTicks}`);
  }
  const gapMin = style.gapTicks[0];
  const gapMax = style.gapTicks[1];
  if (!(Number.isInteger(gapMin) && gapMin >= 1 && Number.isInteger(gapMax) && gapMax >= gapMin)) {
    throw new Error(`${EFFECT}: пауза между разрядами — [минимум, максимум] в целых тиках, минимум ≤ максимум, получено ${gapMin}..${gapMax}`);
  }
  if (!(style.reach > 0)) {
    throw new Error(`${EFFECT}: дальность разряда — положительное число высот узла, получено ${style.reach}`);
  }
  const reachMin = style.reachPx[0];
  const reachMax = style.reachPx[1];
  if (!(Number.isInteger(reachMin) && reachMin >= 1 && Number.isInteger(reachMax) && reachMax >= reachMin)) {
    throw new Error(`${EFFECT}: пределы дальности — [минимум, максимум] в целых пикселях, минимум ≥ 1 и ≤ максимум, получено ${reachMin}..${reachMax}`);
  }
  return {
    stepPixels,
    branchPixel: toPixel(style.branch) | 0,
    stepTicks,
    gapMin,
    gapSpan: gapMax - gapMin + 1,
    life: count * stepTicks,
    reach: style.reach,
    reachMin,
    reachMax,
  };
}

/**
 * Источник случайности форм: число в [min, max) по счётчику вызовов — хеш
 * (seed, номер вызова). Только при создании, не горячий цикл.
 */
function makeRandom(seed: number): (min: number, max: number) => number {
  let calls = 0;
  return (min: number, max: number): number => min + (hash32(seed, calls++) >>> 8) * ((max - min) / 0x1000000);
}

/**
 * Дуга из точки (originX, originY): звенья по 8 румбам, после каждого звена
 * направление меняется на соседний румб (−45°, 0, +45°). Держится пределов
 * [minDir, maxDir]: за пределом поворот идёт в другую сторону.
 */
function makeArc(
  rnd: (min: number, max: number) => number,
  originX: number,
  originY: number,
  firstDir: number,
  minDir: number,
  maxDir: number,
  legs: number,
  legMin: number,
  legMax: number,
  order: number,
): Arc {
  const x = [originX];
  const y = [originY];
  const dirs: number[] = [];
  let dir = firstDir;
  for (let leg = 0; leg < legs; leg++) {
    const length = rnd(legMin, legMax);
    x.push((x[leg] ?? 0) + (DIR_X[dir] ?? 0) * length);
    y.push((y[leg] ?? 0) + (DIR_Y[dir] ?? 0) * length);
    dirs.push(dir);
    if (leg === legs - 1) break;
    let next = dir + Math.floor(rnd(0, 3)) - 1;
    if (next < minDir) next = dir + 1;
    if (next > maxDir) next = dir - 1;
    dir = next;
  }
  return { x, y, dirs, order };
}

/**
 * Дуга, обрезанная от её начала до доли `keep` своей длины: конец дуги
 * гаснет первым, последнее звено — частичное.
 */
function cutArc(arc: Arc, keep: number): Arc {
  if (keep >= 1) return arc;
  let total = 0;
  for (let i = 1; i < arc.x.length; i++) {
    total += Math.hypot((arc.x[i] ?? 0) - (arc.x[i - 1] ?? 0), (arc.y[i] ?? 0) - (arc.y[i - 1] ?? 0));
  }
  const limit = total * keep;
  const x = [arc.x[0] ?? 0];
  const y = [arc.y[0] ?? 0];
  const dirs: number[] = [];
  let walked = 0;
  for (let i = 1; i < arc.x.length; i++) {
    const fromX = arc.x[i - 1] ?? 0;
    const fromY = arc.y[i - 1] ?? 0;
    const toX = arc.x[i] ?? 0;
    const toY = arc.y[i] ?? 0;
    const length = Math.hypot(toX - fromX, toY - fromY);
    if (walked + length >= limit) {
      const share = length > 0 ? (limit - walked) / length : 0;
      x.push(fromX + (toX - fromX) * share);
      y.push(fromY + (toY - fromY) * share);
      dirs.push(arc.dirs[i - 1] ?? 0);
      break;
    }
    walked += length;
    x.push(toX);
    y.push(toY);
    dirs.push(arc.dirs[i - 1] ?? 0);
  }
  return { x, y, dirs, order: arc.order };
}

/** Отрезки дуг одного порядка в таблицу ступени: экранные оси (y вниз), единицы 1/UNIT, от ядра. */
function bakeSegments(arcs: readonly Arc[], order: number): Int16Array {
  let count = 0;
  for (const arc of arcs) if (arc.order === order) count += arc.x.length - 1;
  const table = new Int16Array(count * 4);
  let at = 0;
  for (const arc of arcs) {
    if (arc.order !== order) continue;
    for (let i = 1; i < arc.x.length; i++) {
      table[at++] = Math.round((arc.x[i - 1] ?? 0) * UNIT);
      table[at++] = Math.round(-(arc.y[i - 1] ?? 0) * UNIT);
      table[at++] = Math.round((arc.x[i] ?? 0) * UNIT);
      table[at++] = Math.round(-(arc.y[i] ?? 0) * UNIT);
    }
  }
  return table;
}

/**
 * Форма разряда по ступеням.
 *  - СТВОЛ — зигзаг из ядра вверх: звенья наискось попеременно вправо и
 *    влево (как молния на стене, src/assets/pelena.ts), изредка отвесно или
 *    вбок; 4–6 звеньев.
 *  - РАЗВИЛКА НА КОНЦЕ — 1–2 ветви из последних изломов ствола наружу: ствол
 *    рассыпается на концы, как настоящий разряд.
 *  - ВЕТВИ ПОСЕРЕДИНЕ — 1–2, короче ствола, под 45–90° к звену в изломе.
 *  - ДУГА В ПОЛ — через вариант: короткая, вниз-вбок от узла.
 * Для каждой ступени — своя таблица: дуги обрезаны от концов к своим началам.
 */
function bakeVariant(seed: number, steps: number): BakedStep[] {
  const rnd = makeRandom(seed);
  const arcs: Arc[] = [];
  // Ствол.
  const x = [0];
  const y = [0];
  const dirs: number[] = [];
  let side = rnd(0, 1) < 0.5 ? 1 : -1; // куда идёт звено: вправо (+1) или влево (−1) от вертикали
  const legs = Math.floor(rnd(4, 7));
  for (let leg = 0; leg < legs; leg++) {
    const roll = rnd(0, 1);
    let dir = side > 0 ? 1 : 3; // наискось вверх
    if (leg > 0 && roll < 0.2) dir = 2; // отвесно
    else if (leg > 0 && roll < 0.35) dir = side > 0 ? 0 : 4; // вбок
    const length = dir === 2 ? rnd(0.1, 0.2) : rnd(0.14, 0.28);
    x.push((x[leg] ?? 0) + (DIR_X[dir] ?? 0) * length);
    y.push((y[leg] ?? 0) + (DIR_Y[dir] ?? 0) * length);
    dirs.push(dir);
    if (rnd(0, 1) < 0.7) side = -side; // следующее звено — по большей части в другую сторону: зигзаг
  }
  const trunk: Arc = { x, y, dirs, order: 0 };
  arcs.push(trunk);
  // Развилка на конце: из последних изломов — наружу в сторону последнего звена.
  const outward = (dirs[dirs.length - 1] ?? 2) <= 2 ? 1 : -1;
  const tips = Math.floor(rnd(1, 3));
  for (let k = 0; k < tips; k++) {
    const at = trunk.x.length - 1 - k;
    const roll = rnd(0, 1);
    const dir = roll < 0.5 ? (outward > 0 ? 1 : 3) : roll < 0.8 ? (outward > 0 ? 0 : 4) : 2;
    arcs.push(makeArc(rnd, trunk.x[at] ?? 0, trunk.y[at] ?? 0, dir, BRANCH_MIN_DIR, BRANCH_MAX_DIR, Math.floor(rnd(1, 4)), 0.1, 0.2, 1));
  }
  // Ветви посередине: в изломе ствола, под 45–90° к звену, которым туда пришли.
  const middles = Math.floor(rnd(1, 3));
  for (let k = 0; k < middles; k++) {
    const at = Math.floor(rnd(1, Math.max(2, trunk.x.length - 2)));
    const legDir = trunk.dirs[at - 1] ?? 2;
    const turn = Math.floor(rnd(1, 3)) * (rnd(0, 1) < 0.5 ? -1 : 1);
    const dir = Math.min(BRANCH_MAX_DIR, Math.max(BRANCH_MIN_DIR, legDir + turn));
    arcs.push(makeArc(rnd, trunk.x[at] ?? 0, trunk.y[at] ?? 0, dir, BRANCH_MIN_DIR, BRANCH_MAX_DIR, Math.floor(rnd(2, 4)), 0.07, 0.15, 1));
  }
  if (rnd(0, 1) < 0.5) {
    arcs.push(
      makeArc(rnd, 0, 0, Math.floor(rnd(FLOOR_MIN_DIR, FLOOR_MAX_DIR + 1)), FLOOR_MIN_DIR, FLOOR_MAX_DIR, Math.floor(rnd(1, 3)), 0.06, 0.12, 1),
    );
  }
  const baked: BakedStep[] = [];
  for (let step = 0; step < steps; step++) {
    const keep = (steps - step) / steps;
    const cut = arcs.map((arc) => cutArc(arc, keep));
    baked.push({ trunk: bakeSegments(cut, 0), branches: bakeSegments(cut, 1) });
  }
  return baked;
}

export class NodeDischarge {
  private readonly width: number;
  private readonly height: number;
  /** 3D-вид — окно кадра (ADR-0005): вне его разряд не пишет. */
  private readonly viewport: Viewport;
  /**
   * Строка высоты глаз (горизонт), px кадра: середина вида (как у спрайтов)
   * плюс сдвиг Наклона взгляда (ADR-0010 §Е, setHorizonShift). Мутирует только
   * setHorizonShift.
   */
  private horizon: number;
  /** Последний применённый сдвиг горизонта, px (ADR-0010 §Е.1): 0 — нет Наклона. */
  private horizonShift = 0;
  private readonly focal: number;
  /** Узел; null — эффект выключен. */
  private readonly node: ResolvedNode | null;
  /** Стиль; null — эффект выключен. */
  private readonly style: ResolvedStyle | null;
  /** Формы по вариантам: внутри — ступени от первой к последней. */
  private readonly variants: readonly (readonly BakedStep[])[];
  /** Reduced motion (DESIGN.md §5.5): разрядов нет. */
  private reducedMotion = false;
  /** Текстуры спрайтов по id; null — не заданы, спрайт кроет холстом целиком. */
  private readonly spriteTextures: readonly Texture[] | null;
  /** Запись дистанции узла — для затемнения (shading.factorAt). */
  private readonly sample: DistanceSample = { dist: Number.NaN };

  // Состояние одного кадра отрисовки: дробные величины лежат здесь, а не идут
  // аргументами в line / plot (не-Smi боксится на границе вызова).
  private buf: Uint32Array | null = null;
  private frameWidth = 0;
  private depth = 0;
  private zBuffer: Float32Array | null = null;
  /**
   * Пер-пиксельная глубина кадра (ADR-0008 п. 16, Raycaster.pixelDepth), строка
   * за строкой; null — кадр без неё (плоский рейд, ручная сборка): довольно
   * столбцового z-буфера. Обнуляется в конце кадра, как zBuffer.
   */
  private pixelDepth: Float32Array | null = null;
  /** Столбцы кадра, где колонки писали глубину (1 — да); null — нет. */
  private depthColumns: Uint8Array | null = null;
  /** Рейд с Секторами высоты: глубина есть в каждой строке вида (фон пишет строки базовой плоскости). */
  private depthEverywhere = false;
  /** Подъём узла над базовой плоскостью, клетки (findLift): результат — в поле, не в возврате. */
  private lift = 0;
  private minX = 0;
  private maxX = 0;
  private minY = 0;
  private maxY = 0;
  /** Пиксель второго пикселя ствола (токен ветвей, затемнённый). */
  private sidePixel = 0;
  /** Обратный определитель камеры текущего кадра. */
  private inverseDet = 0;
  /**
   * Границы кроющего прямоугольника, px кадра, — аргументы pushCover через
   * поля: это double, а не-Smi на границе вызова боксится (SUMWOLF-28).
   */
  private coverLeft = 0;
  private coverTop = 0;
  private coverRight = 0;
  private coverBottom = 0;
  /**
   * Кроющий спрайт — его текстура и проекция, px кадра: поля-аргументы pushCover
   * (double, на границе вызова боксится). Текстуры нет (квадрат ядра, спрайт
   * без текстуры в таблице) — кроет прямоугольник целиком.
   */
  private coverTexture: Texture | null = null;
  private coverTexLeft = 0;
  private coverTexTop = 0;
  private coverTexStepX = 0;
  private coverTexStepY = 0;
  /** Кроющие прямоугольники — спрайты ближе узла и квадрат ядра: столбцы [x0, x1), строки [y0, y1). */
  private coverX0 = new Int16Array(0);
  private coverY0 = new Int16Array(0);
  private coverX1 = new Int16Array(0);
  private coverY1 = new Int16Array(0);
  /**
   * Текселы кроющего спрайта по тому же номеру: null — кроет прямоугольник
   * целиком. Спрайт с текстурой кроет только непрозрачным текселом (пиксель 0 —
   * прозрачный), тем же, что рисует SpriteRenderer в этом пикселе; проекция —
   * левый и верхний край холста спрайта и размер тексела на экране.
   */
  private coverPixels: (Uint32Array | null)[] = [];
  private coverTexW = new Int16Array(0);
  private coverTexH = new Int16Array(0);
  private coverTexLeftAt = new Float64Array(0);
  private coverTexTopAt = new Float64Array(0);
  private coverTexStepXAt = new Float64Array(0);
  private coverTexStepYAt = new Float64Array(0);
  private coverCount = 0;

  constructor(options: NodeDischargeOptions) {
    const { width, height } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.viewport = options.viewport;
    this.horizon = options.viewport.y + options.viewport.height / 2;
    if (!(Number.isFinite(options.focal) && options.focal > 0)) {
      throw new Error(`${EFFECT}: фокус проекции — положительное число, получено ${options.focal}`);
    }
    this.focal = options.focal;
    this.spriteTextures = options.spriteTextures ?? null;
    const node = options.node;
    const style = options.style;
    if (node === undefined || style === undefined) {
      this.node = null;
      this.style = null;
      this.variants = NO_VARIANTS;
      return;
    }
    this.node = resolveNode(node);
    const resolved = resolveStyle(style);
    this.style = resolved;
    const variants: (readonly BakedStep[])[] = [];
    for (let v = 0; v < VARIANTS; v++) variants.push(bakeVariant(SEED_SHAPE ^ Math.imul(v + 1, 0x9e3779b1), resolved.stepPixels.length));
    this.variants = variants;
  }

  /**
   * Сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е.1): сборщик кадра считает
   * horizonShiftPx = focal · pitch / 256 (PITCH_UNITS_PER_SLOPE) и подаёт сюда
   * на каждом кадре — разряд рисуется в том же сдвинутом мире, что стены и
   * спрайты (событие самого 3D-вида, не слой поверх кадра). Горизонт — одна
   * координата проекции. Сдвиг 0 с нулевым сдвигом ничего не меняет.
   */
  setHorizonShift(px: number): void {
    if (px === this.horizonShift) return;
    this.horizonShift = px;
    this.horizon = this.viewport.y + this.viewport.height / 2 + px;
  }

  /**
   * Reduced motion (DESIGN.md §5.5): разрядов нет — неподвижное ядро узла,
   * кадр без эффекта.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Возраст разряда узла на тике, тиков; −1 — узел в этом тике не разряжается.
   * Чистая функция (id, tick) — расписание без состояния. Диагностика и тесты:
   * отрисовка выбирает узлы по тому же расписанию.
   *
   * @param entityId id сущности узла (EntitySnapshot.id)
   * @param tick номер тика снапшота; отрицательный или дробный — разряда нет
   */
  ageAt(entityId: number, tick: number): number {
    const style = this.style;
    if (style === null || (entityId | 0) !== entityId || !Number.isInteger(tick) || tick < 0) return -1;
    const period = style.gapMin + hashMod(hash32(SEED_GAP, entityId), style.gapSpan);
    const phase = hashMod(hash32(SEED_PHASE, entityId), period);
    const local = (tick - phase) % period;
    return local < style.life ? local : -1;
  }

  /**
   * Нарисовать разряд текущего тика — не больше одного в поле зрения; узел
   * не разряжается, за стеной или вне вида — кадр не меняется.
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида
   * @param entities сущности снапшота: узел опознаётся по ключу (NodeDischargeNode.key).
   *                Не задан (снапшот, собранный вручную) — узлов нет, разряда нет
   * @param camera позиция и луч оперативника — те же, что у спрайтов
   * @param zBuffer z-буфер стен текущего кадра (Raycaster.zBuffer)
   * @param shading затемнение кадра (Raycaster.shading)
   * @param sprites спрайты, нарисованные в этом кадре (тот же список, что ушёл
   *                в Raycaster.render): ближе узла — закрывают разряд; спрайт
   *                самого узла задаёт разряду его место в кадре (низ на полу
   *                клетки, EngineSprite.z)
   * @param tick номер тика снапшота; отрицательный — время не задано, разряда нет
   * @param pixelDepth пер-пиксельная глубина кадра (ADR-0008 п. 16,
   *        Raycaster.pixelDepth) — та же, о которую режутся спрайты. Задана —
   *        пиксель разряда пишется ⇔ глубина узла < глубина его строки (за
   *        подступёнком, кромкой и сегментом высоты разряд не пишется, как
   *        спрайт); не задана — прежняя обрезка о z-буфер по столбцу
   * @param depthColumns столбцы, где колонки писали глубину (Raycaster.
   *        depthColumns): вне их на плоском рейде довольно z-буфера
   * @param heights рейд с Секторами высоты: глубина есть в каждой строке вида
   */
  draw(
    frame: FrameBuffer,
    entities: readonly EntitySnapshot[] | undefined,
    camera: Camera,
    zBuffer: Float32Array,
    shading: DistanceShading,
    sprites: readonly EngineSprite[],
    tick: number,
    pixelDepth?: Float32Array,
    depthColumns?: Uint8Array,
    heights = false,
  ): void {
    const style = this.style;
    const node = this.node;
    if (style === null || node === null || this.reducedMotion || !(tick >= 0)) return;
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, ${EFFECT.toLowerCase()} собран под ${this.width}×${this.height}`);
    }
    const entitiesList = entities ?? NO_ENTITIES;
    const width = this.width;
    const view = this.viewport;
    const viewRight = view.x + view.width;
    const viewBottom = view.y + view.height;
    const focal = this.focal;
    const core = node.core;
    const key = node.key;
    const invDet = 1 / (camera.planeX * camera.dirY - camera.dirX * camera.planeY);
    this.inverseDet = invDet;
    const horizon = this.horizon;
    // Глубина кадра — поля на время отрисовки: выбор узла и пиксель спрашивают
    // её одним методом (covered), без двойной точности в аргументах.
    const useDepth = pixelDepth !== undefined;
    this.frameWidth = width;
    this.depth = Number.POSITIVE_INFINITY;
    this.pixelDepth = useDepth ? pixelDepth : null;
    this.depthColumns = useDepth ? (depthColumns ?? null) : null;
    this.depthEverywhere = useDepth && heights;

    // 1. Узел кадра: разряжается, ядро в виду и не за стеной — ближайший из таких.
    let found = false;
    let bestAge = 0;
    let bestId = 0;
    let bestDepth = Number.POSITIVE_INFINITY;
    let bestLateral = 0;
    let bestLift = 0;
    for (let i = 0; i < entitiesList.length; i++) {
      const entity = entitiesList[i]!;
      if (entity.spriteKey !== key) continue;
      const age = this.ageAt(entity.id, tick);
      if (age < 0) continue;
      const sx = entity.x - camera.x;
      const sy = entity.y - camera.y;
      const depth = (-camera.planeY * sx + camera.planeX * sy) * invDet;
      if (!(depth >= MIN_DEPTH) || (found && !(depth < bestDepth))) continue;
      const lateral = (camera.dirY * sx - camera.dirX * sy) * invDet;
      const size = (focal * node.height) / depth;
      const sizeX = (focal * node.width) / depth;
      // Подъём узла над базовой плоскостью — как у его спрайта (sprites.ts):
      // lift = высота глаз − низ спрайта − 0,5; на плоском рейде ровно 0.
      this.findLift(camera, sprites, entity);
      const lift = this.lift;
      // Столбец ядра — тот же, что рисует шаг 2 (п. 2): центр холста минус
      // полхолста плюс cu·ширина. Без «− sizeX / 2» точка проверок «ядро в виду /
      // за стеной / за преградой» стояла на полхолста узла правее ядра (SUMWOLF-339,
      // ревью): у стены разряд пропадал при открытом ядре.
      const coreX = Math.floor((width * (lateral / depth + 1)) / 2 - 0.5 - sizeX / 2 + core.cu * sizeX);
      const coreY = Math.floor(horizon + ((node.vMove + lift) * focal) / depth + (core.cv - 0.5) * size);
      if (coreX < view.x || coreX >= viewRight || coreY < view.y || coreY >= viewBottom) continue;
      if (depth >= (zBuffer[coreX] ?? 0)) continue; // ядро за стеной
      this.depth = depth;
      if (this.covered(coreX, coreY)) continue; // ядро за преградой высоты
      found = true;
      bestAge = age;
      bestId = entity.id;
      bestDepth = depth;
      bestLateral = lateral;
      bestLift = lift;
    }
    if (!found) {
      this.pixelDepth = null;
      this.depthColumns = null;
      return;
    }

    // 2. Проекция узла и разряда (та же обратная матрица камеры, что у спрайтов).
    // Глубина выбранного узла — в поле: кроющие спрайты сравнивают с ней (последний
    // просмотренный кандидат мог оказаться за преградой и оставить свою).
    const depth = bestDepth;
    this.depth = depth;
    const size = (focal * node.height) / depth;
    const sizeX = (focal * node.width) / depth;
    const left = (width * (bestLateral / depth + 1)) / 2 - 0.5 - sizeX / 2;
    const top = horizon + ((node.vMove + bestLift) * focal) / depth - size / 2;
    const coreX = Math.floor(left + core.cu * sizeX);
    const coreY = Math.floor(top + core.cv * size);
    const reach = Math.min(style.reachMax, Math.max(style.reachMin, size * style.reach));
    const scale = reach / UNIT;
    const step = Math.min(style.stepPixels.length - 1, (bestAge / style.stepTicks) | 0);
    // Событие — хеш (тик начала, id узла): он называет форму и её зеркальность.
    const event = hash32(SEED_VARIANT ^ Math.imul(bestId, 0x9e3779b1), tick - bestAge);
    const shape = this.variants[hashMod(event, this.variants.length)]!;
    const flip = event < 0 ? -1 : 1;

    // 3. Затемнение — как у всего кадра: разряд не светящееся ядро (§2.7).
    this.sample.dist = depth;
    const factor = shading.factorAt(this.sample);
    const channel = shadeInt32(style.stepPixels[step]!, factor);
    const branch = shadeInt32(style.branchPixel, factor);

    // 4. Куда писать: вид, z-буфер стен, пер-пиксельная глубина и кроющие
    //    прямоугольники (глубина узла и ширина кадра уже в полях — п. 1).
    this.buf = frame.pixels;
    this.zBuffer = zBuffer;
    this.minX = view.x;
    this.maxX = viewRight;
    this.minY = view.y;
    this.maxY = viewBottom;
    this.sidePixel = branch;
    this.coverCount = 0;
    // Ядро не трогается: разряд выходит из-под него.
    // Границы — как у спрайта: столбец x показывает тексел по своему центру (x + 0.5).
    this.coverLeft = left + core.u0 * sizeX - 0.5;
    this.coverTop = top + core.v0 * size - 0.5;
    this.coverRight = left + core.u1 * sizeX - 0.5;
    this.coverBottom = top + core.v1 * size - 0.5;
    this.coverTexture = null; // ядро — квадрат, текселов не имеет
    this.pushCover();
    this.collectCovers(camera, sprites);

    // Ветви — раньше ствола: в изломе ствола пиксель ветви ложится под канал.
    const segments = shape[step]!;
    const branches = segments.branches;
    for (let s = 0; s < branches.length; s += 4) {
      this.line(
        coreX + flip * Math.round((branches[s] ?? 0) * scale),
        coreY + Math.round((branches[s + 1] ?? 0) * scale),
        coreX + flip * Math.round((branches[s + 2] ?? 0) * scale),
        coreY + Math.round((branches[s + 3] ?? 0) * scale),
        branch,
        false,
      );
    }
    const trunk = segments.trunk;
    for (let s = 0; s < trunk.length; s += 4) {
      this.line(
        coreX + flip * Math.round((trunk[s] ?? 0) * scale),
        coreY + Math.round((trunk[s + 1] ?? 0) * scale),
        coreX + flip * Math.round((trunk[s + 2] ?? 0) * scale),
        coreY + Math.round((trunk[s + 3] ?? 0) * scale),
        channel,
        true,
      );
    }
    this.buf = null;
    this.zBuffer = null;
    this.pixelDepth = null;
    this.depthColumns = null;
  }

  /**
   * Подъём узла над базовой плоскостью для проекции разряда, клетки (ADR-0008
   * п. 16): тот же lift, что у его спрайта в SpriteRenderer, — разряд стоит
   * на месте узла в кадре. Низ спрайта узла (EngineSprite.z) ставит адаптер
   * снапшота (пол клетки с докатом, рампы); id сущности у EngineSprite нет,
   * поэтому спрайт узла ищется в списке кадра по позиции сущности, габаритам
   * вида и текстуре (тот же объект, что в таблице спрайтов; таблицы нет —
   * по позиции и габаритам). Нет спрайта (список без узла — ручная сборка) —
   * 0: разряд на базовой плоскости, как прежде. Без аллокаций; через границу
   * вызова идут только ссылки, результат — в поле lift (double в аргументе или
   * возврате боксится, SUMWOLF-28), координаты читаются внутри.
   */
  private findLift(camera: Camera, sprites: readonly EngineSprite[], entity: EntitySnapshot): void {
    const node = this.node;
    this.lift = 0;
    if (node === null) return;
    const textures = this.spriteTextures;
    const x = entity.x;
    const y = entity.y;
    for (let i = 0; i < sprites.length; i++) {
      const sprite = sprites[i]!;
      if (sprite.x !== x || sprite.y !== y || sprite.width !== node.width || sprite.height !== node.height) continue;
      if (textures !== null && textures[sprite.texture] !== node.texture) continue;
      this.lift = camera.z - (sprite.z ?? 0) - 0.5;
      return;
    }
  }

  /**
   * Пиксель (x, y) закрыт ближней геометрией по пер-пиксельной глубине кадра
   * (ADR-0008 п. 16): глубина узла ≥ глубины строки. Действует на рейде с
   * Секторами высоты (глубина есть в каждой строке) и в столбцах, где колонки
   * её писали; иначе — на плоском рейде — false: довольно z-буфера столбца.
   */
  private covered(x: number, y: number): boolean {
    const depth = this.pixelDepth;
    if (depth === null) return false;
    const columns = this.depthColumns;
    if (!this.depthEverywhere && (columns === null || (columns[x] ?? 0) === 0)) return false;
    return this.depth >= (depth[x + y * this.frameWidth] ?? 0);
  }

  /** Добавить кроющий прямоугольник кадра (px кадра), обрезанный видом; пустой — пропуск. Растёт только с числом спрайтов ближе узла. */
  private pushCover(): void {
    const left = Math.max(this.minX, Math.ceil(this.coverLeft));
    const top = Math.max(this.minY, Math.ceil(this.coverTop));
    const right = Math.min(this.maxX, Math.ceil(this.coverRight));
    const bottom = Math.min(this.maxY, Math.ceil(this.coverBottom));
    if (left >= right || top >= bottom) return;
    const count = this.coverCount;
    if (count >= this.coverX0.length) {
      const capacity = Math.max(4, count * 2);
      const grow = (from: Int16Array<ArrayBuffer>) => {
        const to = new Int16Array(capacity);
        to.set(from);
        return to;
      };
      const wide = (from: Float64Array) => {
        const to = new Float64Array(capacity);
        to.set(from);
        return to;
      };
      this.coverX0 = grow(this.coverX0);
      this.coverY0 = grow(this.coverY0);
      this.coverX1 = grow(this.coverX1);
      this.coverY1 = grow(this.coverY1);
      this.coverTexW = grow(this.coverTexW);
      this.coverTexH = grow(this.coverTexH);
      this.coverTexLeftAt = wide(this.coverTexLeftAt);
      this.coverTexTopAt = wide(this.coverTexTopAt);
      this.coverTexStepXAt = wide(this.coverTexStepXAt);
      this.coverTexStepYAt = wide(this.coverTexStepYAt);
    }
    this.coverX0[count] = left;
    this.coverY0[count] = top;
    this.coverX1[count] = right;
    this.coverY1[count] = bottom;
    const texture = this.coverTexture;
    if (texture === null) {
      this.coverPixels[count] = null;
    } else {
      this.coverPixels[count] = texture.pixels;
      this.coverTexW[count] = texture.width;
      this.coverTexH[count] = texture.height;
      this.coverTexLeftAt[count] = this.coverTexLeft;
      this.coverTexTopAt[count] = this.coverTexTop;
      this.coverTexStepXAt[count] = this.coverTexStepX;
      this.coverTexStepYAt[count] = this.coverTexStepY;
    }
    this.coverCount = count + 1;
  }

  /**
   * Кроющие спрайты ближе узла (по глубине): с текстурой в таблице спрайт кроет
   * только непрозрачным текселом, без неё (таблицы не задано, id не целое или
   * слота нет — рисуется заглушкой) — прямоугольником холста. Проекция и выбор
   * тексела — те же, что в SpriteRenderer.
   */
  private collectCovers(camera: Camera, sprites: readonly EngineSprite[]): void {
    const invDet = this.inverseDet;
    const focal = this.focal;
    const width = this.width;
    const textures = this.spriteTextures;
    for (let i = 0; i < sprites.length; i++) {
      const sprite = sprites[i]!;
      const sx = sprite.x - camera.x;
      const sy = sprite.y - camera.y;
      const depth = (-camera.planeY * sx + camera.planeX * sy) * invDet;
      if (!(depth >= MIN_DEPTH) || !(depth < this.depth)) continue;
      const lateral = (camera.dirY * sx - camera.dirX * sy) * invDet;
      const hpx = (focal * sprite.height) / depth;
      const wpx = (focal * sprite.width) / depth;
      const left = (width * (lateral / depth + 1)) / 2 - 0.5 - wpx / 2;
      // Кроющий прямоугольник стоит там, где SpriteRenderer рисует спрайт:
      // с подъёмом за низ спрайта (EngineSprite.z, ADR-0008 п. 16); на плоском
      // рейде lift = 0 и формула прежняя.
      const lift = camera.z - (sprite.z ?? 0) - 0.5;
      const top = this.horizon + ((sprite.vMove + lift) * focal) / depth - hpx / 2;
      this.coverLeft = left;
      this.coverTop = top;
      this.coverRight = left + wpx;
      this.coverBottom = top + hpx;
      const id = sprite.texture;
      const texture = textures === null ? null : (Number.isInteger(id) ? (textures[id] ?? null) : null);
      this.coverTexture = texture;
      if (texture !== null) {
        this.coverTexLeft = left;
        this.coverTexTop = top;
        this.coverTexStepX = texture.width / wpx;
        this.coverTexStepY = texture.height / hpx;
      }
      this.pushCover();
    }
  }

  /**
   * Отрезок 1 px (алгоритм Брезенхэма, целые шаги — угловатая линия) от (x0, y0)
   * к (x1, y1). thick — ствол: рядом второй пиксель токеном ветвей — сбоку у
   * вертикального звена, снизу у горизонтального. Аргументы — целые (Smi).
   */
  private line(x0: number, y0: number, x1: number, y1: number, pixel: number, thick: boolean): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const stepX = x0 < x1 ? 1 : -1;
    const stepY = y0 < y1 ? 1 : -1;
    const vertical = dy <= -dx;
    const sideX = thick && vertical ? 1 : 0;
    const sideY = thick && !vertical ? 1 : 0;
    let err = dx + dy;
    for (let guard = 0; guard < MAX_LINE_STEPS; guard++) {
      this.plot(x0, y0, pixel);
      if (thick) this.plot(x0 + sideX, y0 + sideY, this.sidePixel);
      if (x0 === x1 && y0 === y1) return;
      const double = 2 * err;
      if (double >= dy) {
        err += dy;
        x0 += stepX;
      }
      if (double <= dx) {
        err += dx;
        y0 += stepY;
      }
    }
  }

  /**
   * Пиксель разряда: внутри вида, не за стеной (z-буфер столбца), не за
   * преградой высоты (пер-пиксельная глубина строки, ADR-0008 п. 16) и не
   * поверх непрозрачного тексела ближнего спрайта.
   */
  private plot(x: number, y: number, pixel: number): void {
    if (x < this.minX || x >= this.maxX || y < this.minY || y >= this.maxY) return;
    const zBuffer = this.zBuffer;
    if (zBuffer === null || this.depth >= (zBuffer[x] ?? 0)) return;
    if (this.covered(x, y)) return;
    const count = this.coverCount;
    for (let c = 0; c < count; c++) {
      if (x < (this.coverX0[c] ?? 0) || x >= (this.coverX1[c] ?? 0) || y < (this.coverY0[c] ?? 0) || y >= (this.coverY1[c] ?? 0)) continue;
      const texels = this.coverPixels[c];
      // Прямоугольник без текстуры (ядро узла, спрайт без текстуры) кроет целиком.
      if (texels === null || texels === undefined) return;
      // Тексел — тот же, что рисует спрайт в этом пикселе (sprites.ts): столбец
      // и строка показывают тексел по своему центру (x + 0.5, y + 0.5).
      const texW = this.coverTexW[c] ?? 0;
      const texX = Math.min(texW - 1, ((x + 0.5 - (this.coverTexLeftAt[c] ?? 0)) * (this.coverTexStepXAt[c] ?? 0)) | 0);
      const texY = Math.min((this.coverTexH[c] ?? 0) - 1, ((y + 0.5 - (this.coverTexTopAt[c] ?? 0)) * (this.coverTexStepYAt[c] ?? 0)) | 0);
      // Тексел — как int32 (| 0): остаётся Smi и не боксится (правило sprites.ts).
      if (((texels[texY * texW + texX] ?? 0) | 0) !== 0) return;
    }
    const buf = this.buf;
    if (buf !== null) buf[x + y * this.frameWidth] = pixel;
  }
}
