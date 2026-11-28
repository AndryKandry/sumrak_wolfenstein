/**
 * Фантом-пугало (SUMWOLF-116, остаток §6.3 ревью 111; DESIGN.md §2.9 «Живой
 * мир»): короткое появление фантом-тени на ПЕРИФЕРИИ поля зрения оперативника.
 * Событие мира, только показ: sim о нём не знает, до неё ничего не доходит.
 *
 * ЗАЧЕМ. Постоянная фантом-тень — декор, к которому глаз привыкает: «постоянный
 * фантом перестает пугать» (ревью §6.3). Поэтому записи `item:phantom-shadow`
 * в данных карты — не декорация, а ТОЧКИ ПОЯВЛЕНИЯ: декор скрыт, и на его месте
 * изредка на несколько тиков проявляется тень — в углу глаза; стоит повернуться
 * и посмотреть прямо — её уже нет.
 *
 * ЧТО НЕ ДЕЛАЕТ НИКОГДА (ревью §6.3):
 *  - не подбирается, не наносит урон, не заслоняет проход — это спрайт в кадре
 *    и только: ни предмета, ни сущности, ни события в sim;
 *  - не выдаёт позицию настоящего врага: появляется только в точке появления
 *    фантом-тени (запись декора в снапшоте), позиции врагов не читает;
 *  - это не кукла и не Кукловод: тень Фантома (GLOSSARY «Фантом-тень») — без
 *    глаз, без свечения; с освобождением кукол не связана.
 *
 * ЧТО РИСУЕТСЯ. Точка появления на тике `tick` либо проявляется, либо нет:
 * расписание — чистая функция номера тика и КЛЕТКИ точки (hash32, hash.ts),
 * без Math.random и без состояния между кадрами. Тот же снапшот даёт тот же
 * кадр у любого экземпляра рендера, под паузой событие замирает с тиком.
 *  - ТИШИНА. Пауза между появлениями одной точки — gapTicks, свои у каждой
 *    точки (период и сдвиг — хеш клетки). Пауза длиннее жизни: событие редкое.
 *  - ЖИЗНЬ и СТУПЕНИ. Появление живёт lifeTicks тиков (свои у каждого события:
 *    хеш клетки и номера события) и идёт тремя фазами жёсткими ступенями, без
 *    промежуточных кадров:
 *      проявление — столько тиков, сколько ступеней в appear: доля текселей
 *        силуэта растёт;
 *      стойка — тень целым силуэтом (кадр вида), не меньше одного тика;
 *      растворение — столько тиков, сколько ступеней в dissolve: доля текселей
 *        падает — «исчезновение тексельным дизером» (ревью §6.3); после
 *        последней ступени тень исчезает целиком.
 *    Дизер — в ТЕКСЕЛЯХ текстуры (порог Байера 4×4 в текселе): узор держится за
 *    спрайт и не ползёт по экрану. Решётка та же, что у вуали фантом-тени
 *    (DESIGN.md §2.4 п. 5), поэтому тень тает, а не рассыпается зерном.
 *  - ПЕРИФЕРИЯ. Тень показывается, только пока её центр лежит в периферии
 *    поля зрения: угол от направления взгляда не меньше peripheryDeg и не
 *    больше половины обзора (центр в пределах вида по горизонтали), а
 *    дистанция не меньше minDist. В центре взгляда и вплотную тень не
 *    появляется — «увидел краем глаза».
 *  - ГЛУБИНА. Точка за стеной или закрытым полотном двери не показывается:
 *    луч взгляда до центра тени (traceRay, raycast.ts). Рисует её обычный
 *    цикл спрайтов — с сортировкой по глубине и обрезкой о z-буфер столбцов:
 *    ближний враг закрывает тень, тень закрывает дальнее.
 *  - БЮДЖЕТ ПОЛЯ ЗРЕНИЯ. Одновременно видна ОДНА тень: из точек, чьё событие
 *    идёт и которые в периферии и не за стеной, показывается ближайшая.
 *
 * КАК РИСУЕТСЯ. Не отдельным проходом, а списком спрайтов кадра: адаптер
 * снапшота получает подмену вида (SpriteOverride, snapshot-world.ts) — записи
 * с ключом фантом-тени скрыты, кроме одной, и та рисуется кадром растворения.
 * Кадры — производные текстуры фантом-тени, собираются один раз (bake) и
 * дописываются в таблицу текстур спрайтов сборщиком; на кадре — только выбор
 * id по возрасту. Геометрия, сортировка, обрезка и затемнение по дистанции —
 * общие для всех спрайтов: тень не светящееся ядро (DESIGN.md §2.7), вдали
 * темнеет вместе с кадром.
 *
 * Движок токенов не знает (ADR-0004 п. 1): кадры собираются из той текстуры,
 * что объявил src/assets, а числа (пауза, жизнь, периферия) приходят стилем
 * из точки сборки.
 *
 * REDUCED MOTION (DESIGN.md §5.5): появлений нет вовсе — декор скрыт, в кадре
 * ни одного текселя фантом-тени при любом тике. То же, пока времени кадра не
 * задано (tick < 0): статичные сборки и дампы рисуют кадр без тени.
 *
 * Без аллокаций в цикле (SUMWOLF-28): запись подмены, луч и попадание — поля
 * экземпляра, на кадре — несколько хешей и умножений; через границу вызова
 * уходят только объекты (traceRay) и целые (hash32).
 */
import type { EntitySnapshot } from '../../sim/types';
import { CAMERA_PLANE, FOV_DEG, type Camera } from './camera';
import { hash32, hashMod } from './hash';
import { bayer4 } from './pixel';
import { createRay, createRayHit, traceRay, type Ray, type RayHit } from './raycast';
import type { SpriteOverride } from './snapshot-world';
import type { Texture } from './texture';
import type { EngineWorld } from './world';

/** Имя эффекта в сообщениях об ошибках стиля. */
const EFFECT = 'Фантом-пугало';

/** Seed расписания: пауза между появлениями точки. */
const SEED_GAP = 0x8f3c5a21 | 0;
/** Seed расписания: сдвиг точки. */
const SEED_PHASE = 0x51d2a7e9 | 0;
/** Seed события: жизнь появления. */
const SEED_LIFE = 0x6a09e667 | 0;

/** Граница периферии задаётся в градусах обзора канона — пересчёт в тангенс. */
const RAD_PER_DEG = Math.PI / 180;

/** В подмене вида «скрыты все записи ключа»: ни одна точка не показывается. */
export const NO_STARTLE_ENTITY = -1;

/** Сущности не заданы (снапшот, собранный вручную): точек появления нет. */
const NO_ENTITIES: readonly EntitySnapshot[] = Object.freeze([]);

/**
 * Стиль фантома-пугала — числа, которые движок получает ИЗВНЕ (ADR-0004
 * п. 1). Сборщик собирает стиль один раз и замораживает.
 */
export interface PhantomStartleStyle {
  /**
   * Ступени проявления — доля текселей силуэта по возрастанию, каждая строго
   * между 0 и 1, по одному тику на ступень. Порог — матрица Байера 4×4 в
   * текселях текстуры: виден тексел, чей порог ниже доли.
   */
  readonly appear: readonly number[];
  /**
   * Ступени растворения — доля текселей по убыванию, каждая строго между 0 и
   * 1, по одному тику на ступень; после последней тень исчезает целиком.
   */
  readonly dissolve: readonly number[];
  /**
   * Пауза между появлениями одной точки — [минимум, максимум], тиков (целые,
   * не меньше 1, минимум ≤ максимум): период точки — хеш её клетки в этих
   * пределах. Минимум больше максимальной жизни — между появлениями есть
   * тишина.
   */
  readonly gapTicks: readonly [number, number];
  /**
   * Жизнь появления — [минимум, максимум], тиков (целые, минимум ≤ максимум).
   * Минимум — не меньше числа всех ступеней плюс один: тень хотя бы тик стоит
   * целым силуэтом.
   */
  readonly lifeTicks: readonly [number, number];
  /**
   * Граница периферии поля зрения — угол от направления взгляда, градусы
   * (больше 0 и меньше половины обзора fov): тень показывается, когда угол
   * до неё не меньше этого.
   */
  readonly peripheryDeg: number;
  /** Ближний предел, клетки (больше 0): ближе тень не «краем глаза» — её нет. */
  readonly minDist: number;
}

/** Проверенный стиль: числа, которым отрисовка верит без повторных проверок. */
interface ResolvedStyle {
  /** Номер кадра растворения по ступени проявления (кадры — от редкого к плотному). */
  readonly appearIndex: readonly number[];
  /** Номер кадра растворения по ступени растворения. */
  readonly dissolveIndex: readonly number[];
  /** Число тиков проявления и растворения — по ступени на тик. */
  readonly appearTicks: number;
  readonly dissolveTicks: number;
  /** Период точки: gapMin + хеш % gapSpan. */
  readonly gapMin: number;
  readonly gapSpan: number;
  /** Жизнь события: lifeMin + хеш % lifeSpan. */
  readonly lifeMin: number;
  readonly lifeSpan: number;
  /** Тангенс границы периферии: |бок| ≥ глубина · тангенс. */
  readonly tanPeriphery: number;
  readonly minDist: number;
}

function resolveRange(range: readonly [number, number], what: string): readonly [number, number] {
  const min = range[0];
  const max = range[1];
  if (!(Number.isInteger(min) && min >= 1 && Number.isInteger(max) && max >= min)) {
    throw new Error(`${EFFECT}: ${what} — [минимум, максимум] в целых тиках, минимум ≥ 1 и ≤ максимум, получено ${min}..${max}`);
  }
  return [min, max];
}

/** Ступени одной фазы: хотя бы одна, доли строго между 0 и 1, строго по порядку. */
function checkSteps(steps: readonly number[], what: string, ascending: boolean): void {
  if (steps.length < 1) {
    throw new Error(`${EFFECT}: у ${what} должна быть хотя бы одна ступень`);
  }
  let previous = ascending ? 0 : 1;
  for (let i = 0; i < steps.length; i++) {
    const share = steps[i]!;
    if (!(share > 0 && share < 1)) {
      throw new Error(`${EFFECT}: доля текселей ${what}, ступень №${i} — строго между 0 и 1, получено ${share}`);
    }
    if (ascending ? !(share > previous) : !(share < previous)) {
      throw new Error(
        `${EFFECT}: доли ${what} — строго по ${ascending ? 'возрастанию' : 'убыванию'} (тик на ступень), получено ${steps.join(', ')}`,
      );
    }
    previous = share;
  }
}

function resolveStyle(style: PhantomStartleStyle): ResolvedStyle {
  checkSteps(style.appear, 'проявления', true);
  checkSteps(style.dissolve, 'растворения', false);
  const appearTicks = style.appear.length;
  const dissolveTicks = style.dissolve.length;
  const [gapMin, gapMax] = resolveRange(style.gapTicks, 'пауза между появлениями');
  const [lifeMin, lifeMax] = resolveRange(style.lifeTicks, 'жизнь появления');
  const minLife = appearTicks + dissolveTicks + 1;
  if (lifeMin < minLife) {
    throw new Error(`${EFFECT}: жизнь появления — не меньше ${minLife} тиков (все ступени и тик целого силуэта), получено ${lifeMin}`);
  }
  if (gapMin <= lifeMax) {
    throw new Error(`${EFFECT}: минимальная пауза больше максимальной жизни (${lifeMax} тиков) — между появлениями есть тишина, получено ${gapMin}`);
  }
  const halfFov = FOV_DEG / 2;
  if (!(style.peripheryDeg > 0 && style.peripheryDeg < halfFov)) {
    throw new Error(`${EFFECT}: граница периферии — угол больше 0 и меньше половины обзора (${halfFov}°), получено ${style.peripheryDeg}`);
  }
  if (!(style.minDist > 0 && Number.isFinite(style.minDist))) {
    throw new Error(`${EFFECT}: ближний предел — положительное число клеток, получено ${style.minDist}`);
  }
  // Кадры — по различным долям обеих фаз, от редкого к плотному; равные доли
  // проявления и растворения показывают один кадр.
  const shares = [...new Set([...style.appear, ...style.dissolve])].sort((a, b) => a - b);
  return {
    appearIndex: style.appear.map((share) => shares.indexOf(share)),
    dissolveIndex: style.dissolve.map((share) => shares.indexOf(share)),
    appearTicks,
    dissolveTicks,
    gapMin,
    gapSpan: gapMax - gapMin + 1,
    lifeMin,
    lifeSpan: lifeMax - lifeMin + 1,
    tanPeriphery: Math.tan(style.peripheryDeg * RAD_PER_DEG),
    minDist: style.minDist,
  };
}

/**
 * Кадр растворения — тексели базовой текстуры с порогом Байера ниже доли,
 * остальные прозрачны. Тот же размер и тот же нативный формат, что у базы;
 * маска светящихся текселов (если была) — та же: у фантом-тени её нет.
 */
function bakeFrame(base: Texture, share: number): Texture {
  const { width, height, pixels, fullbright } = base;
  const out = new Uint32Array(pixels.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((bayer4(x, y) + 0.5) / 16 < share) out[y * width + x] = pixels[y * width + x]!;
    }
  }
  return fullbright === undefined ? { width, height, pixels: out } : { width, height, pixels: out, fullbright };
}

/** Ключ клетки точки появления — координаты клетки в одно int32 (как фаза пульсации, wall-pulse.ts). */
function cellKey(cellX: number, cellY: number): number {
  return (Math.imul(cellX, 0x9e3779b1) ^ Math.imul(cellY, 0x85ebca77)) | 0;
}

export class PhantomStartle {
  /** Стиль — проверенные числа события. */
  private readonly style: ResolvedStyle;
  /**
   * Кадры растворения, от редкого к плотному: сборщик дописывает их в
   * таблицу текстур спрайтов за текстурой фантом-тени и называет id (attach).
   */
  readonly frames: readonly Texture[];
  /**
   * Подмена вида текущего кадра: запись одна, поля перезаписываются каждым
   * select(). Читать можно до следующего select().
   */
  private readonly show: SpriteOverride;
  /** id текстуры фантом-тени в таблице спрайтов — кадр целого силуэта. */
  private fullId = NO_STARTLE_ENTITY;
  /** id первого кадра растворения (frames[0]) в таблице спрайтов. */
  private firstFrameId = NO_STARTLE_ENTITY;
  /** Reduced motion (DESIGN.md §5.5): появлений нет. */
  private reducedMotion = false;
  /** Жизнь события, чей возраст посчитал ageInCell — второй возврат той же функции. */
  private eventLife = 0;
  /** Луч взгляда до центра тени и его попадание — переиспользуются, без аллокаций в цикле. */
  private readonly ray: Ray = createRay();
  private readonly hit: RayHit = createRayHit();

  private constructor(style: ResolvedStyle, base: Texture, shares: readonly number[], key: string) {
    this.style = style;
    this.frames = shares.map((share) => bakeFrame(base, share));
    this.show = { key, entityId: NO_STARTLE_ENTITY, texture: -1 };
  }

  /**
   * Собрать эффект для текстуры фантом-тени: кадры растворения — производные
   * базовой текстуры, один раз. Ошибка в стиле — исключение при сборке, а не
   * молчаливая подмена.
   *
   * @param texture текстура фантом-тени по её записи в словаре спрайтов
   * @param style числа события
   * @param key canonical-ключ фантом-тени (объявляет src/assets): записи
   *        сущностей с ним — точки появления
   */
  static bake(texture: Texture, style: PhantomStartleStyle, key: string): PhantomStartle {
    if (key === '') {
      throw new Error(`${EFFECT}: у фантом-тени обязан быть canonical-ключ спрайта`);
    }
    const resolved = resolveStyle(style);
    const shares = [...new Set([...style.appear, ...style.dissolve])].sort((a, b) => a - b);
    return new PhantomStartle(resolved, texture, shares, key);
  }

  /**
   * Назвать id в таблице текстур спрайтов: `fullId` — текстура фантом-тени
   * (кадр целого силуэта), `firstFrameId` — первый из frames, дописанных за
   * ней подряд. Пока id не названы, появления не показываются.
   */
  attach(fullId: number, firstFrameId: number): void {
    if (!(Number.isInteger(fullId) && fullId >= 0 && Number.isInteger(firstFrameId) && firstFrameId >= 0)) {
      throw new Error(`${EFFECT}: id текстур — целые неотрицательные (таблица спрайтов), получено ${fullId}, ${firstFrameId}`);
    }
    this.fullId = fullId;
    this.firstFrameId = firstFrameId;
  }

  /** Подмена вида текущего кадра — её сборщик передаёт адаптеру снапшота (SnapshotWorld.sprites). */
  get override(): SpriteOverride {
    return this.show;
  }

  /** Reduced motion (DESIGN.md §5.5): появлений нет — декор скрыт, тень в кадре не появляется. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Возраст появления в точке на тике, тиков; −1 — появления нет (вне
   * события, время не задано). Чистая функция (клетка, тик) — расписание без
   * состояния; от reduced motion не зависит (расписание идёт, показа нет).
   * Диагностика и тесты: показ выбирает точки по тому же расписанию.
   *
   * @param cellX клетка точки появления по x (Math.floor позиции записи)
   * @param cellY клетка точки появления по y
   * @param tick номер тика снапшота; отрицательный или дробный — появления нет
   */
  ageAt(cellX: number, cellY: number, tick: number): number {
    if (!Number.isInteger(cellX) || !Number.isInteger(cellY)) return -1;
    return this.ageInCell(cellKey(cellX, cellY), tick);
  }

  /**
   * Жизнь события, чей возраст вернул ageAt (тиков): время от первого тика
   * появления до исчезновения. Читается сразу после ageAt.
   */
  get lastLife(): number {
    return this.eventLife;
  }

  /**
   * Возраст появления в клетке на тике, тиков; −1 — нет. Период и сдвиг — хеш
   * клетки, жизнь — хеш клетки и номера события; жизнь уходит в поле eventLife
   * (возраст и жизнь считаются вместе, второго возврата у функции нет).
   */
  private ageInCell(cell: number, tick: number): number {
    const style = this.style;
    if (!Number.isInteger(tick) || tick < 0) return -1;
    const period = style.gapMin + hashMod(hash32(SEED_GAP, cell), style.gapSpan);
    const local = tick - hashMod(hash32(SEED_PHASE, cell), period);
    if (local < 0) return -1; // до первого появления точки
    const event = (local / period) | 0;
    const age = local - event * period;
    const life = style.lifeMin + hashMod(hash32(SEED_LIFE, cell ^ Math.imul(event, 0xc2b2ae3d)), style.lifeSpan);
    this.eventLife = life;
    return age < life ? age : -1;
  }

  /**
   * Решить показ текущего кадра и записать подмену вида (override): одна
   * точка появления — ближайшая из тех, чьё событие идёт, что в периферии
   * поля зрения и не за стеной, — с кадром по возрасту; остальные записи
   * фантом-тени скрыты. Времени нет, reduced motion или события нет — скрыты
   * все. Периферию определяет центр тени; рисует её обычный цикл спрайтов.
   *
   * @param entities сущности снапшота: точки появления опознаются по ключу
   *                (SpriteOverride.key). Не задан — точек нет
   * @param camera позиция и направление взгляда оперативника
   * @param world карта и двери — луч взгляда до центра тени (traceRay)
   * @param tick номер тика снапшота; отрицательный — время не задано
   */
  select(entities: readonly EntitySnapshot[] | undefined, camera: Camera, world: EngineWorld, tick: number): void {
    const show = this.show;
    show.entityId = NO_STARTLE_ENTITY;
    const list = entities ?? NO_ENTITIES;
    if (this.firstFrameId < 0 || this.reducedMotion || list.length === 0) return;
    const style = this.style;
    const key = show.key;
    const dirX = camera.dirX;
    const dirY = camera.dirY;
    const tanPeriphery = style.tanPeriphery;
    const minDist = style.minDist;
    const ray = this.ray;
    const hit = this.hit;
    let found = false;
    let bestDepth = 0;
    let bestAge = 0;
    let bestLife = 0;
    let bestId = 0;
    for (let i = 0; i < list.length; i++) {
      const entity = list[i]!;
      if (entity.spriteKey !== key) continue;
      const age = this.ageInCell(cellKey(Math.floor(entity.x), Math.floor(entity.y)), tick);
      if (age < 0) continue;
      const sx = entity.x - camera.x;
      const sy = entity.y - camera.y;
      // Система камеры: глубина — вдоль взгляда, бок — вправо от него.
      const depth = sx * dirX + sy * dirY;
      if (!(depth >= minDist) || (found && !(depth < bestDepth))) continue;
      const away = Math.abs(sy * dirX - sx * dirY);
      // Периферия: дальше от оси взгляда, чем граница, и центр — в пределах вида.
      if (!(away >= depth * tanPeriphery) || !(away <= depth * CAMERA_PLANE)) continue;
      // Прямая видимость: раньше центра тени — стена или закрытое полотно двери.
      const dist = Math.sqrt(sx * sx + sy * sy);
      ray.x = camera.x;
      ray.y = camera.y;
      ray.dx = sx / dist;
      ray.dy = sy / dist;
      if (traceRay(world, ray, hit) && hit.dist < dist) continue;
      found = true;
      bestDepth = depth;
      bestAge = age;
      bestLife = this.eventLife;
      bestId = entity.id;
    }
    if (!found) return;
    // Кадр по возрасту — жёсткие ступени: проявление → целый силуэт → растворение.
    const dissolveFrom = bestLife - style.dissolveTicks;
    const frame = bestAge < style.appearTicks ? style.appearIndex[bestAge] : bestAge < dissolveFrom ? -1 : style.dissolveIndex[bestAge - dissolveFrom];
    if (frame === undefined) return;
    show.entityId = bestId;
    show.texture = frame < 0 ? this.fullId : this.firstFrameId + frame;
  }
}
