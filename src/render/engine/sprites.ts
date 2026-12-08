/**
 * Спрайты — враги, предметы и снаряды: проекция через обратную матрицу камеры,
 * сортировка по ГЛУБИНЕ (расстоянию до плоскости камеры; дальние раньше —
 * ближние рисуются поверх), обрезка о z-буфер стен по столбцам, затемнение
 * по дистанции.
 *
 * Сортировка именно по глубине, а не по прямой дистанции до камеры: спрайт,
 * смещённый вбок, может быть дальше по прямой, но ближе по глубине — тогда
 * именно он закрывает перекрытие на экране.
 *
 * Прозрачные тексели текстуры (пиксель 0) не рисуются.
 *
 * Светящийся тексел (fullbright, DESIGN.md §2.7, ADR-0004 п. 10) рисуется
 * своим токеном — без затемнения по глубине. Флаг приходит маской
 * Texture.fullbright; у текстуры без маски цикл прежний. Обрезка о стены по
 * z-буферу действует и на светящийся тексел: глаз не светится сквозь стену.
 *
 * Вспышка попадания (hit-flash.ts, DESIGN.md §2.8): спрайту, у которого задан
 * flashAge моложе жизни вспышки, вместо текселов текстуры читается кадр
 * вспышки — той же маски прозрачности и того же формата, поэтому цикл тот же.
 * Геометрия, сортировка, обрезка о стены и затемнение общие: вспышка остаётся
 * за стеной и под ближним спрайтом, вдали темнеет вместе со спрайтом.
 * Отдельного прохода по спрайту нет. При reduced motion (DESIGN.md §5.5)
 * вспышка не остывает: любой возраст показан кадром возраста 1.
 *
 * Силовое поле Инженера (field-flash.ts, SUMWOLF-81): тот же приём для спрайта
 * поля — fieldFlashAge (событие fieldHit) подменяет токены текселов, а спрайт
 * с fieldDecayAge — ПРИЗРАК РАСПАДА (событие fieldDecay; самого поля в снапшоте
 * уже нет) — рисуется только кадром редения по возрасту и не рисуется вовсе,
 * когда распад кончился или стиля нет: живым кадром поле, снятое с карты,
 * не подменяется. Приоритет в одном спрайте: вспышка удара > распад >
 * вспышка попадания > тексели текстуры. Маска светящихся текселов на кадры
 * эффектов не действует — как у вспышки попадания.
 *
 * ВЫСОТЫ (ADR-0008 п. 16, SUMWOLF-247): низ спрайта — EngineSprite.z (пол
 * клетки сущности / 16, адаптер); обрезка — ДВЕ: столбец о z-буфер (первая
 * стена/дверь, как прежде) и, по текселу, о ПИКСЕЛЬНУЮ глубину кадра, которую
 * пишут колонки (walls.ts: грани высоты, небазовые полы и — с SUMWOLF-326 —
 * стены и двери; строки базовой плоскости — дистанция строки, за концом
 * плоскости — +Infinity, а когда она возобновляется за перепадом — снова
 * дистанция строки, SUMWOLF-327). Отсюда правильная окклюзия «спрайт за
 * подступёнком» (низ скрыт гранью, верх виден), «спрайт в яме ниже кромки», «спрайт в окне»
 * и «спрайт за стеной за проёмом» (SUMWOLF-326: столбцовый тест видит лишь
 * первую стену столбца — за открытой дверью она дальняя, и только запись
 * глубины самой стены останавливает текселы спрайта за ней).
 * На плоской карте по-пиксельная обрезка не скрывает ничего сверх столбцовой:
 * кадр побитно прежний.
 *
 * Без аллокаций в цикле (SUMWOLF-28). Правило: через границу вызова не проходит
 * ни одно число вне Smi — V8 боксит такое в HeapNumber, если вызов не инлайнен
 * (Maglev не инлайнит большие функции). Поэтому drawSprite получает номер
 * спрайта, а его глубину и обратный определитель камеры читает сам из полей
 * рендера; дистанция уходит в затемнение записью (factorAt), а не аргументом;
 * тексел затемняется как int32 (shadeInt32) и так же пишется в буфер:
 * непрозрачный пиксель в int32 — отрицательное число, это Smi.
 *
 * СИЛУЭТ ВИДИМЫХ ТЕКСЕЛОВ (SUMWOLF-153): для каждого спрайта рендер помнит
 * верх и горизонтальный размах текселов, реально попавших в кадр после обрезки
 * о стены (silhouettes, тройка на спрайт). Нужен бейджу места союзника
 * (seat-badges.ts, DESIGN.md §2.10): он стоит над ВИДИМЫМ силуэтом с зазором,
 * а спрайт, закрытый стеной целиком, силуэта не оставляет — нет и бейджа.
 * Учёт — одна проверка на записанный тексел (первый в столбце) и одна на
 * столбец, без отдельных проходов.
 */
import type { Camera } from './camera';
import { bakeFieldFlash, type FieldFlash, type FieldFlashStyle } from './field-flash';
import { bakeHitFlash, type HitFlash, type HitFlashStyle } from './hit-flash';
import { shadeInt32 } from './pixel';
import type { Texture } from './texture';
import type { FrameBuffer, Viewport } from './frame';
import type { DistanceSample, DistanceShading } from './shading';

/** Спрайт в мире: враг, предмет, снаряд, декор, оперативник Отряда. */
export interface EngineSprite {
  /** Позиция центра в мире, клетки. */
  readonly x: number;
  readonly y: number;
  /** id текстуры в таблице спрайтов. */
  readonly texture: number;
  /** Ширина в клетках (высота стены = 1). */
  readonly width: number;
  /** Высота в клетках. */
  readonly height: number;
  /** Вертикальный сдвиг центра, клетки: > 0 — вниз, 0 — центр на высоте глаз. */
  readonly vMove: number;
  /**
   * Возраст вспышки попадания по спрайту, тиков — от попадания, которое её
   * включило (hit-flash.ts). Не задан, отрицателен или не меньше жизни
   * вспышки — спрайт рисуется обычно. Выставляет адаптер снапшота по событиям
   * enemyHit.
   */
  readonly flashAge?: number;
  /**
   * Возраст вспышки удара по Силовому полю, тиков — от события fieldHit
   * (field-flash.ts, SUMWOLF-81). Не задан, отрицателен или не меньше жизни
   * вспышки — спрайт рисуется обычно. Выставляет адаптер снапшота по событиям
   * fieldHit из окна журнала: сильнее распада (поле, исчерпанное ударом,
   * вспыхивает и затем редеет).
   */
  readonly fieldFlashAge?: number;
  /**
   * Возраст распада Силового поля, тиков — от события fieldDecay: спрайт с этим
   * полем — ПРИЗРАК РАСПАДА, его ставит адаптер по событию (сама сущность поля
   * покинула снапшот). Рисуется ТОЛЬКО кадром редения (field-flash.ts): без
   * стиля, с негодным id текстуры или когда возраст не меньше жизни распада —
   * не рисуется вовсе. Не задан — спрайт обычный.
   */
  readonly fieldDecayAge?: number;
  /**
   * Место Отряда (PlayerId 0..4) — спрайт оперативника-союзника (ADR-0007
   * п. 4); не задан или отрицателен — враг, предмет, снаряд или декор. По нему
   * сборщик ставит бейдж места над видимым силуэтом (seat-badges.ts).
   * Выставляет адаптер снапшота по PlayerSnapshot.id; у Ведущего спрайта нет.
   */
  readonly seat?: number;
  /**
   * НИЗ спрайта над базовым полом, клетки (ADR-0008 п. 16): 0 — спрайт стоит
   * на базовом полу, как раньше (vMove отсчитывается от него). Адаптер ставит
   * z = floorAt(cell) / 16 для сущности и оперативника (тело стоит на полу
   * своей клетки); для снаряда — по ProjectileSnapshot.z, а это ТОЧКА (высота
   * снаряда), не низ: переход «точка → низ» — дело адаптера, и на плоской
   * карте он обязан дать прежний кадр. Не задан или 0 — прежний кадр: плоская
   * карта рисуется бит в бит как до высот.
   *
   * Контракт объявлен в Ф0 (SUMWOLF-247); читает SpriteRenderer и адаптер
   * снапшота с Ф1 (engine-dev). Вместе с по-пиксельной глубиной (п. 16) даёт
   * правильную окклюзацию «спрайт за подступёнком», «спрайт в яме ниже кромки»,
   * «спрайт в окне»; до Ф1 глубина — по столбцу, как прежде.
   */
  readonly z?: number;
}

/** Число значений силуэта на спрайт: верх, лево, право видимых текселов. */
export const SILHOUETTE_STRIDE = 3;
/** Верх силуэта спрайта, у которого в кадр не попал ни один тексел. */
export const SILHOUETTE_HIDDEN = -1;

/** Сдвиг vMove, при котором спрайт высотой height стоит на полу. */
export function onFloor(height: number): number {
  return (1 - height) / 2;
}

/** Спрайт ближе к камере не рисуется: вплотную к глазу кадр закрывает весь экран. */
const MIN_DEPTH = 0.01;

export class SpriteRenderer {
  /** Фокус проекции, px на клетку (DESIGN.md §11.5): обе оси спрайта — от него. */
  private readonly focal: number;
  /** Прямоугольник кадра, в котором рисуются спрайты (ADR-0005). */
  private readonly viewport: Viewport;
  /**
   * Строка высоты глаз (горизонт), px кадра: середина вида (ADR-0005)
   * плюс сдвиг Наклона взгляда (ADR-0010 §Е, setHorizonShift). Мутирует только
   * setHorizonShift: одна координата проекции, спрайт рисуется тем же кодом.
   */
  private horizon: number;
  /** Последний применённый сдвиг горизонта, px (ADR-0010 §Е.1): 0 — нет Наклона. */
  private horizonShift = 0;
  private readonly missing: Texture;
  private order = new Int32Array(0);
  /** Глубина спрайта — расстояние до плоскости камеры, ключ сортировки. */
  private depth = new Float64Array(0);
  /**
   * Силуэт видимых текселов по индексу спрайта в списке, SILHOUETTE_STRIDE
   * значений: верх (строка первого записанного тексела; SILHOUETTE_HIDDEN —
   * не нарисован), левый и правый столбец с записанным текселом. px кадра.
   */
  private silhouette = new Int32Array(0);
  /**
   * Обратный определитель камеры текущего кадра. Лежит в поле, а не идёт
   * аргументом в drawSprite: это double, на границе вызова он боксился бы.
   */
  private inverseDet = 0;
  /** Дистанция текущего спрайта — для затемнения: запись, не аргумент (см. шапку). */
  private readonly sample: DistanceSample = { dist: Number.NaN };
  private textures: Texture[] = [];
  /** Стиль вспышки попадания — тот, для которого собраны кадры; не задан — вспышки нет. */
  private flashStyle: HitFlashStyle | undefined;
  /** Кадры вспышки по id текстуры (hit-flash.ts); null — вспышка выключена. */
  private flash: HitFlash | null = null;
  /** Стиль вспышки удара и распада Силового поля — тот, для которого собраны кадры; не задан — эффекта нет. */
  private fieldStyle: FieldFlashStyle | undefined;
  /** Кадры вспышки удара и распада по id текстуры (field-flash.ts); null — эффект выключен. */
  private field: FieldFlash | null = null;
  /** Reduced motion (DESIGN.md §5.5): вспышка попадания — сразу колормап, без сплошного силуэта; распад поля — без редения. */
  private reducedMotion = false;

  constructor(focal: number, viewport: Viewport, missing: Texture) {
    this.focal = focal;
    this.viewport = viewport;
    this.horizon = viewport.y + viewport.height / 2;
    this.missing = missing;
  }

  /**
   * Сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е.1): сборщик кадра считает
   * horizonShiftPx = focal · pitch / 256 (PITCH_UNITS_PER_SLOPE) и подаёт сюда
   * на каждом кадре. Горизонт — одна координата проекции: низ/верх спрайта и
   * вертикальный масштаб считаются тем же кодом от сдвинутого горизонта.
   * Сдвиг 0 (нет Наклона) с нулевым сдвигом ничего не меняет — кадр бит в бит
   * прежний.
   */
  setHorizonShift(px: number): void {
    if (px === this.horizonShift) return;
    this.horizonShift = px;
    this.horizon = this.viewport.y + this.viewport.height / 2 + px;
  }

  /** Текстуры спрайтов по id; вместо отсутствующей — заглушка. Кадры вспышек пересобираются под новую таблицу. */
  setTextures(textures: readonly Texture[]): void {
    this.textures = [...textures];
    if (this.flashStyle !== undefined) this.flash = bakeHitFlash(this.textures, this.flashStyle);
    if (this.fieldStyle !== undefined) this.field = bakeFieldFlash(this.textures, this.fieldStyle);
  }

  /**
   * Стиль вспышки попадания (hit-flash.ts). Кадры вспышки собираются здесь же,
   * один раз на таблицу и стиль; не задан — вспышки нет, кадр как без неё.
   */
  setHitFlash(style: HitFlashStyle | undefined): void {
    // Собранные кадры и стиль меняются вместе: негодный стиль бросает при сборке,
    // и рендер остаётся с прежней вспышкой, а не со стилем, у которого нет кадров.
    const flash = style === undefined ? null : bakeHitFlash(this.textures, style);
    this.flashStyle = style;
    this.flash = flash;
  }

  /**
   * Стиль вспышки удара и распада Силового поля (field-flash.ts, SUMWOLF-81).
   * Кадры собираются здесь же, один раз на таблицу и стиль; не задан — эффекта
   * нет, а призрак распада (снятого поля) не рисуется: живым кадром поле,
   * которого в снапшоте нет, не подменяется.
   */
  setFieldFlash(style: FieldFlashStyle | undefined): void {
    const field = style === undefined ? null : bakeFieldFlash(this.textures, style);
    this.fieldStyle = style;
    this.field = field;
  }

  /**
   * Reduced motion (DESIGN.md §5.5): вспышка попадания не остывает — возраст
   * зафиксирован на 1 (у вспышки в один тик — 0), весь срок жизни показан одним
   * кадром (колормап, без сплошного силуэта `solid`), затем спрайт обычный.
   * Распад Силового поля стоит на первой ступени всю жизнь и гаснет целиком.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * Силуэты видимых текселов спрайтов последнего draw(), по индексу в списке
   * переданных спрайтов, SILHOUETTE_STRIDE значений на спрайт: [верх, лево,
   * право], px кадра; верх SILHOUETTE_HIDDEN — спрайт в кадр не попал (за
   * спиной, закрыт стеной, вне вида). Читать до следующего draw().
   */
  get silhouettes(): Int32Array {
    return this.silhouette;
  }

  draw(
    frame: FrameBuffer,
    camera: Camera,
    sprites: readonly EngineSprite[],
    zBuffer: Float32Array,
    shading: DistanceShading,
    pixelDepth?: Float32Array,
    depthColumns?: Uint8Array,
    heights = false,
  ): void {
    const count = sprites.length;
    this.reserve(count);
    const order = this.order;
    const depth = this.depth;
    // Силуэт — только этого кадра: спрайт, которого не нарисовали, скрытым и
    // остаётся (в прошлом кадре мог быть виден).
    const silhouette = this.silhouette;
    for (let i = 0; i < count; i++) silhouette[i * SILHOUETTE_STRIDE] = SILHOUETTE_HIDDEN;

    // Обратная матрица камеры [[planeX, dirX], [planeY, dirY]]: глубина —
    // расстояние до плоскости камеры, вычисляется тем же произведением,
    // что и при отрисовке.
    const invDet = 1 / (camera.planeX * camera.dirY - camera.dirX * camera.planeY);
    this.inverseDet = invDet;
    for (let i = 0; i < count; i++) {
      const s = sprites[i]!;
      depth[i] = (-camera.planeY * (s.x - camera.x) + camera.planeX * (s.y - camera.y)) * invDet;
      order[i] = i;
    }
    // Сортировка по убыванию глубины. Спрайтов мало — сортировка вставками
    // на переиспользуемом массиве, без аллокаций.
    for (let i = 1; i < count; i++) {
      const current = order[i]!;
      const currentDepth = depth[current]!;
      let j = i - 1;
      while (j >= 0 && depth[order[j]!]! < currentDepth) {
        order[j + 1] = order[j]!;
        j--;
      }
      order[j + 1] = current;
    }

    for (let k = 0; k < count; k++) {
      const index = order[k]!;
      this.drawSprite(frame, camera, sprites[index]!, index, zBuffer, shading, pixelDepth ?? null, depthColumns ?? null, heights);
    }
  }

  private reserve(count: number): void {
    if (count <= this.order.length) return;
    const capacity = Math.max(count, this.order.length * 2);
    this.order = new Int32Array(capacity);
    this.depth = new Float64Array(capacity);
    this.silhouette = new Int32Array(capacity * SILHOUETTE_STRIDE);
  }

  /**
   * Один спрайт. Кроме объектов приходит только номер в списке: глубина
   * берётся из depth по нему, определитель камеры — из поля (см. шапку).
   * pixelDepth — по-пиксельная глубина кадра (ADR-0008 п. 16): задана — тексел
   * рисуется ⇔ глубина спрайта < глубина его строки (правильная окклюзия
   * «за подступёнком», «в яме выше кромки», «в окне»); null — прежняя обрезка
   * о z-буфер по столбцу.
   */
  private drawSprite(
    frame: FrameBuffer,
    camera: Camera,
    sprite: EngineSprite,
    index: number,
    zBuffer: Float32Array,
    shading: DistanceShading,
    pixelDepth: Float32Array | null,
    depthColumns: Uint8Array | null,
    heights: boolean,
  ): void {
    const depth = this.depth[index]!;
    const invDet = this.inverseDet;
    if (!(depth >= MIN_DEPTH)) return; // за спиной, вплотную или NaN
    // Боковое смещение в системе камеры.
    const sx = sprite.x - camera.x;
    const sy = sprite.y - camera.y;
    const lateral = (camera.dirY * sx - camera.dirX * sy) * invDet;

    const buf = frame.pixels;
    const width = frame.width;
    // Текстура по id; негодный id (нецелое, строка) и отсутствующий слот — заглушка-ошибка.
    const id = sprite.texture;
    const knownId = Number.isInteger(id);
    const texture = knownId ? (this.textures[id] ?? this.missing) : this.missing;
    const texW = texture.width;
    const texH = texture.height;

    // Вспышка попадания (hit-flash.ts): возраст задан и моложе жизни — вместо
    // текселов текстуры читается кадр вспышки: тот же размер, тот же формат и
    // та же прозрачность, поэтому цикл спрайта один и прежний. Заглушка-ошибка
    // вспышки не получает: собранного кадра у неё нет, и шахматка (§2.8)
    // переживает эффект. Reduced motion (§5.5): любой возраст показан кадром
    // возраста 1 — без сплошного силуэта, вся жизнь одним кадром.
    const flash = this.flash;
    const flashAge = sprite.flashAge;
    let flashPixels: Uint32Array | null = null;
    if (flash !== null && knownId && flashAge !== undefined && flashAge >= 0 && flashAge < flash.ticks) {
      // Reduced motion (§5.5): возраст зафиксирован на 1 — без сплошного силуэта,
      // вся жизнь одним кадром (у вспышки в один тик другого кадра нет).
      flashPixels = flash.frame(id, this.reducedMotion ? Math.min(1, flash.ticks - 1) : flashAge);
    }

    // Силовое поле (field-flash.ts): призрак распада — спрайт с fieldDecayAge —
    // рисуется ТОЛЬКО кадром редения по возрасту: без стиля, с негодным id или
    // после жизни распада он не рисуется вовсе (поле снято с карты, и живой
    // кадр на его месте лгал бы о состоянии). Вспышка удара (fieldFlashAge,
    // событие fieldHit) сильнее распада: исчерпанное ударом поле вспыхивает,
    // затем редеет.
    const field = this.field;
    const fieldDecayAge = sprite.fieldDecayAge;
    let fieldPixels: Uint32Array | null = null;
    if (fieldDecayAge !== undefined) {
      fieldPixels = field !== null && knownId ? field.decayFrame(id, fieldDecayAge, this.reducedMotion) : null;
      if (fieldPixels === null) return;
    }
    const fieldFlashAge = sprite.fieldFlashAge;
    if (field !== null && knownId && fieldFlashAge !== undefined && fieldFlashAge >= 0 && fieldFlashAge < field.flashTicks) {
      fieldPixels = field.flashFrame(id, fieldFlashAge) ?? fieldPixels;
    }
    const texels = fieldPixels ?? flashPixels ?? texture.pixels;

    // Обе оси — от одного фокуса (изотропия, ADR-0005 п. 4): спрайт width × height
    // клеток занимает на экране width × height квадратов клетки, без поправки на
    // пропорции кадра.
    const hpx = (this.focal * sprite.height) / depth;
    const wpx = (this.focal * sprite.width) / depth;
    // Центр по горизонтали: lateral / depth = cameraX столбца.
    const left = ((lateral / depth + 1) * width) / 2 - 0.5 - wpx / 2;
    // Высота глаз — середина ВИДА; сдвиг vMove — в тех же клетках, что и высота спрайта.
    // Низ спрайта над базовым полом (ADR-0008 п. 16, EngineSprite.z): центр
    // спрайта на z + 0,5 − vMove над базовым полом (пол клетки + сдвиг ассета
    // над полом, для стоящего вида vMove = onFloor — низ ровно на z); не задан
    // — 0 (базовый пол). Плоская карта: lift = 0, формула прежняя бит в бит.
    // Подъём над полом спрайта до глаза: на плоской карте (глаз 0,5, низ 0)
    // ровно 0, и формула — прежняя бит в бит (vMove + 0 = vMove); камера на
    // raised-полу или спрайт ниже базового — центр уходит вниз/вверх на lift.
    const lift = camera.z - (sprite.z ?? 0) - 0.5;
    const top = this.horizon + ((sprite.vMove + lift) * this.focal) / depth - hpx / 2;

    // Обрезка краями вида — наравне с краями кадра.
    const x0 = Math.max(this.viewport.x, Math.ceil(left));
    const x1 = Math.min(this.viewport.x + this.viewport.width, Math.ceil(left + wpx));
    const y0 = Math.max(this.viewport.y, Math.ceil(top));
    const y1 = Math.min(this.viewport.y + this.viewport.height, Math.ceil(top + hpx));
    if (x0 >= x1 || y0 >= y1) return;

    const stepX = texW / wpx;
    const stepY = texH / hpx;
    this.sample.dist = depth;
    const factor = shading.factorAt(this.sample);
    // Маска светящихся текселов есть только у текстур, где их пометил художник
    // (глаза кукол); «маски нет» решено на текстуру, в цикле проверки нет.
    // На кадр вспышки маска не действует: его текселы — обычные, затемняются все.
    const bright = flashPixels === null && fieldPixels === null ? texture.fullbright : undefined;

    // Силуэт видимых текселов (см. шапку): первый записанный тексел столбца
    // даёт верх, столбцы с записью — размах. Спрайт, закрытый стеной целиком,
    // остаётся скрытым (верх SILHOUETTE_HIDDEN) — бейджа над ним нет.
    const silhouette = this.silhouette;
    let silTop = SILHOUETTE_HIDDEN;
    let silLeft = 0;
    let silRight = SILHOUETTE_HIDDEN;
    for (let x = x0; x < x1; x++) {
      // Столбец закрыт стеной или дверью ближе — как прежде (z-буфер — первая
      // стена/дверь); по-пиксельная глубина (грани высоты, небазовые полы)
      // решает по текселу ниже.
      if (depth >= (zBuffer[x] ?? 0)) continue;
      // По-пиксельная глубина — на карте с высотами (фон пишет строки базовой
      // плоскости: спрайт ниже кромки пола камеры скрыт этим полом) и в
      // столбцах, где колонки писали грань высоты или небазовый сегмент; на
      // плоской карте в остальных столбцах довольно теста z-буфера выше.
      const deep = pixelDepth !== null && (heights || (depthColumns !== null && depthColumns[x] !== 0));
      const texX = Math.min(texW - 1, ((x + 0.5 - left) * stepX) | 0);
      let texY = (y0 + 0.5 - top) * stepY;
      let offset = y0 * width + x;
      let firstY = -1; // строка первого записанного тексела столбца
      if (bright === undefined) {
        for (let y = y0; y < y1; y++) {
          // Тексел — как int32 (| 0): остаётся Smi, на границе вызова не боксится;
          // 0 — прозрачный и в этом виде.
          const texel = (texels[Math.min(texH - 1, texY | 0) * texW + texX] ?? 0) | 0;
          if (texel !== 0 && (!deep || depth < (pixelDepth![offset] ?? 0))) {
            buf[offset] = shadeInt32(texel, factor);
            if (firstY < 0) firstY = y;
          }
          texY += stepY;
          offset += width;
        }
      } else {
        for (let y = y0; y < y1; y++) {
          const texelIndex = Math.min(texH - 1, texY | 0) * texW + texX;
          const texel = (texels[texelIndex] ?? 0) | 0;
          // Прозрачность — первой и сильнее флага; светящийся тексел — своим
          // токеном, без затемнения по глубине; прочие — как прежде.
          if (texel !== 0 && (!deep || depth < (pixelDepth![offset] ?? 0))) {
            buf[offset] = bright[texelIndex] !== 0 ? texel : shadeInt32(texel, factor);
            if (firstY < 0) firstY = y;
          }
          texY += stepY;
          offset += width;
        }
      }
      if (firstY < 0) continue; // столбец без текселов (прозрачный, за краем вида)
      if (silTop < 0) {
        silTop = firstY;
        silLeft = x;
      } else if (firstY < silTop) {
        silTop = firstY;
      }
      silRight = x;
    }
    const at = index * SILHOUETTE_STRIDE;
    silhouette[at] = silTop;
    silhouette[at + 1] = silLeft;
    silhouette[at + 2] = silRight;
  }
}
