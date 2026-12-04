/**
 * Пол и потолок: сплошной цвет с затемнением по дистанции (floor-casting в v1
 * не нужен — ADR-0001/SPEC). Дистанция строки экрана известна из геометрии:
 * глаз на середине высоты стены, строка дальше от горизонта — ближе к ногам.
 * Цвета строк считаются один раз, готовыми цветами заливается 3D-вид —
 * прямоугольник кадра (ADR-0005): горизонт — середина вида, высота глаз — от
 * фокуса проекции (половина высоты стены); вне вида движок не пишет.
 *
 * ЗОНЫ ЗАРАЖЕНИЯ (SUMWOLF-116; ADR-0004 п. 22, DESIGN.md §2.5). Пару «пол /
 * потолок» называет КЛЕТКА, на которую пришёлся пиксель, — не положение
 * оперативника: соседняя зона видна в проёме, граница зон лежит на ребре
 * клетки. Стиль по позиции перекрашивал бы весь кадр на шаге через границу —
 * другой приём, не принят.
 *
 * Как считается. Дистанция строки — выше; точка мира пикселя — позиция плюс
 * дистанция × луч столбца (тот же dir + plane · cameraX, что у стен: низ
 * стены и пол под ним сходятся на одной дистанции). Строка в мире — прямая,
 * поэтому она идёт ОТРЕЗКАМИ ПО КЛЕТКАМ: пока точка не пересекла грань сетки,
 * клетка (и её зона) та же, и весь отрезок заливается одним цветом. Вопросов
 * к миру (zoneAt) — по числу клеток строки, а не по числу пикселей. Строки,
 * где все пары одного цвета (чёрные у горизонта, за dark-far), заливаются
 * целиком — без вопроса к миру.
 *
 * Откуда что (движок зон не знает, ADR-0004 п. 22): таблицу пар ему передаёт
 * сборщик (ZonePlaneStyle[]), индекс пары клетки — мир (EngineWorld.zoneAt:
 * 0 — базовая пара стиля, n ≥ 1 — запись n − 1). Индекс мимо таблицы — базовая
 * пара: кадр из-за него не бросает. Таблицы нет — зон нет, каждая строка
 * заливается базовой парой и мир не спрашивается. Затемнение по дистанции —
 * общее для зон (стиль кадра); Деградация и эффекты боя лежат поверх кадра и
 * от зоны не зависят.
 *
 * ГЛУБИНА ПО ПИКСЕЛЯМ (ADR-0008 п. 15–16). Фон остаётся построчным: базовая
 * высота — пол и потолок клетки камеры, строки, где все клетки базовые,
 * заливаются `fill`-ами как раньше; колонки (walls.ts) дописывают только
 * отличия от базовой высоты. Плоская карта → колонки ничего не дописывают,
 * кадр побитно прежний. ВЫСОТА ГЛАЗ (ADR-0008 «Последствия»): глаз = пол
 * клетки камеры + 8 единиц = 0,5 клетки над НИМ при любом полу, поэтому
 * дистанции строк пола от пола камеры не зависят; до потолка клетки камеры —
 * ceilAt/16 − eyeZ, для клетки с просветом 16 это те же 0,5 клетки (прочие
 * просветы — пересчёт строк потолка по значению, тем же циклом).
 *
 * По-пиксельная глубина (ADR-0008 п. 16) — Float32Array кадра (width × height),
 * её пишут только колонки (walls.ts: грани и небазовые сегменты — своя
 * дистанция); фон её НЕ трогает: строки базового уровня стоят в +Infinity.
 * Отклонение от буквального «инициализация строки = rowDist[y]» (п. 16):
 * глубина базового пола/потолка резала бы спрайты, пересекающие базовую
 * плоскость (низ квадрата ниже пола — тестовые фикстуры с vMove ≠ onFloor) и
 * частичные строки ног, — кадр плоской карты перестал бы быть побитно
 * прежним. Окклюзию спрайтов стенами по-прежнему выполняет столбцовый
 * z-буфер (первая стена/дверь), а граней высоты и небазовых полов —
 * по-пиксельная глубина: «за подступёнком», «в яме ниже кромки», «в окне».
 *
 * Без аллокаций в цикле (SUMWOLF-28): цвета строк хранятся в int32-виде.
 * Непрозрачный пиксель как Uint32 (0xFFxxxxxx) не влезает в Smi, и на вызове
 * fill V8 боксит его в HeapNumber — по аллокации на каждый отрезок строк. Тот
 * же пиксель как int32 — Smi; Uint32Array.fill принимает его теми же битами.
 * В обходе строки дробные величины (точка мира, шаг, дистанция до грани) не
 * покидают функцию, а zoneAt уходит с целыми координатами клетки.
 *
 * НАКЛОН ВЗГЛЯДА (ADR-0010 §Е, SUMWOLF-300 Ф3): сдвиг горизонта y-shearing —
 * та же одна координата, что и для стен: setHorizonShift двигает поле horizon
 * (середина вида + focal · pitch / 256), строки пересчитываются от нового
 * горизонта той же buildRows, что и от высоты глаз. Сдвиг 0 — бит в бит
 * прежний кадр: таблица строк, посчитанная от горизонта без сдвига, не
 * пересобирается (проверка на draw — реальное изменение горизонта или глаза).
 */
import type { Camera } from './camera';
import type { FrameBuffer, Viewport } from './frame';
import { toPixel, shadeInt32 } from './pixel';
import type { DistanceShading } from './shading';
import type { RenderStyle, ZonePlaneStyle } from './style';
import { HEIGHT_UNITS_PER_CELL, type EngineWorld } from './world';

/** Таблицу пар не передали: зон нет. */
const NO_ZONE_STYLES: readonly ZonePlaneStyle[] = Object.freeze([]);

/** Имя этапа в сообщениях об ошибках опций. */
const EFFECT = 'Пол и потолок';

/** Запись таблицы зон: ключ — непустая строка (буква ZoneId карты), пол и потолок — цвета. Ошибка в опции — исключение. */
function checkZoneStyle(zone: ZonePlaneStyle, index: number): void {
  if (typeof zone.zone !== 'string' || zone.zone === '') {
    throw new Error(`${EFFECT}: запись зон №${index} — ключ зоны (буква ZoneId карты) обязателен`);
  }
  if (!Number.isFinite(zone.floor) || !Number.isFinite(zone.ceiling)) {
    throw new Error(`${EFFECT}: запись зон №${index} (${zone.zone}) — пол и потолок обязаны быть цветом 0xRRGGBB`);
  }
}

export class PlaneRenderer {
  /** Высота кадра, px: шаг таблицы цветов между парами. */
  private readonly height: number;
  /** Прямоугольник кадра, в котором рисуются пол и потолок (ADR-0005). */
  private readonly viewport: Viewport;
  /**
   * Готовый пиксель каждой строки по парам плоскостей, в int32-виде (те же
   * биты, что у пикселя кадра): пара × height + y. Пара 0 — базовая (стиль
   * кадра), n ≥ 1 — запись zoneStyles[n − 1]; верхняя половина строк —
   * потолок, нижняя — пол.
   */
  private readonly rowColor: Int32Array;
  /** Дистанция строки, клетки: одинакова по всей строке; Infinity на самом горизонте. */
  private readonly rowDist: Float64Array;
  /** 1 — строка всех пар одного цвета (чёрная у горизонта): заливается целиком, мир не спрашивается. */
  private readonly uniformRow: Uint8Array;
  /** Дистанция строки потолка — отдельно от пола: зависит от просвета клетки камеры. */
  private readonly rowDistCeil: Float64Array;
  /** Глаз до потолка клетки камеры, клетки, для которых посчитаны строки: 0,5 — плоская карта. */
  private eyeToCeil = 0.5;
  /** Глаз до ПОЛА клетки камеры, клетки (ВЫ-2: 0,5 = пол + 8 единиц; из camera.z, не литерал). */
  private eyeToFloor = 0.5;
  /**
   * Глубина строки базового уровня для по-пиксельного буфера (ADR-0008 п. 16):
   * дистанция ДАЛЬНЕГО края пикселя строки — пол (строки от горизонта вниз,
   * верхняя граница) и потолок (нижняя граница); Infinity у горизонта.
   * Пишется в буфер только на картах с Секторами высоты (hasHeightSectors).
   */
  private readonly rowDepthFloor: Float64Array;
  private readonly rowDepthCeil: Float64Array;
  /** Опоры пересчёта строк (draw, клетка камеры с другим просветом): геометрия вида, затемнение и пиксели пар. */
  private horizon: number;
  private readonly focal: number;
  /**
   * Последний применённый сдвиг горизонта, px (ADR-0010 §Е.1): 0 — нет
   * Наклона. Горизонт — одна координата: setHorizonShift двигает поле horizon,
   * draw пересобирает строки, когда горизонт реально изменился.
   */
  private horizonShift = 0;
  /** Горизонт, от которого посчитаны текущие строки: сравнение на draw — без лишней пересборки. */
  private builtHorizon = Number.NaN;
  private readonly shading: DistanceShading;
  private readonly floorPixels: Int32Array;
  private readonly ceilingPixels: Int32Array;
  /** cameraX столбца кадра: −1 — левый край, +1 — правый (тот же, что у стен). */
  private readonly cameraX: Float64Array;
  /** Приращение cameraX на столбец: луч соседних столбцов отличается на plane · columnStep. */
  private readonly columnStep: number;
  /** Число пар плоскостей с базовой: 1 — зон нет. */
  private readonly pairs: number;

  constructor(
    width: number,
    height: number,
    focal: number,
    viewport: Viewport,
    style: RenderStyle,
    shading: DistanceShading,
    zoneStyles: readonly ZonePlaneStyle[] = NO_ZONE_STYLES,
  ) {
    this.height = height;
    this.viewport = viewport;
    this.columnStep = 2 / width;
    this.pairs = zoneStyles.length + 1;
    this.rowDist = new Float64Array(height);
    this.rowColor = new Int32Array(this.pairs * height);
    this.uniformRow = new Uint8Array(height);
    // Пиксели пар: базовая — из стиля кадра, остальные — из таблицы сборщика.
    const floors = new Int32Array(this.pairs);
    const ceilings = new Int32Array(this.pairs);
    floors[0] = toPixel(style.floor);
    ceilings[0] = toPixel(style.ceiling);
    for (let i = 0; i < zoneStyles.length; i++) {
      const zone = zoneStyles[i]!;
      checkZoneStyle(zone, i);
      floors[i + 1] = toPixel(zone.floor);
      ceilings[i + 1] = toPixel(zone.ceiling);
    }
    // Горизонт — середина ВИДА (ADR-0005).
    const horizon = viewport.y + viewport.height / 2;
    this.rowDistCeil = new Float64Array(height);
    this.horizon = horizon;
    this.focal = focal;
    this.shading = shading;
    this.floorPixels = floors;
    this.ceilingPixels = ceilings;
    this.rowDepthFloor = new Float64Array(height);
    this.rowDepthCeil = new Float64Array(height);
    this.buildRows(horizon, focal, shading, floors, ceilings, 0.5, 0.5);
    this.cameraX = new Float64Array(width);
    // Центр пикселя: столбцы симметричны относительно направления взгляда.
    for (let col = 0; col < width; col++) this.cameraX[col] = (2 * (col + 0.5)) / width - 1;
  }

  /**
   * Сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е.1): сборщик кадра считает
   * horizonShiftPx = focal · pitch / 256 (PITCH_UNITS_PER_SLOPE) и подаёт сюда
   * на каждом кадре. Горизонт — одна координата: поле horizon получает
   * середина вида + сдвиг; строки (цвета и дистанции) пересобираются на
   * ближайшем draw() той же buildRows, что и от смены просвета клетки камеры.
   * Сдвиг 0 с нулевым сдвигом ничего не пересобирает — кадр бит в бит прежний.
   */
  setHorizonShift(px: number): void {
    if (px === this.horizonShift) return;
    this.horizonShift = px;
    this.horizon = this.viewport.y + this.viewport.height / 2 + px;
  }

  /**
   * Цвета и дистанции строк для высоты глаз `eyeToCeil` до потолка клетки
   * камеры (клетки; 0,5 — плоская карта и любая клетка с просветом 16).
   * Вызывается конструктором и — когда камера встала в клетку с другим
   * просветом — draw(); пересчёт только при реальном изменении значения.
   *
   * Пиксельный сдвиг строки от горизонта ↔ дистанция: d = (высота глаз в
   * пикселях) / сдвиг. Глаз — на eyeToFloor клетки над полом клетки камеры
   * (ВЫ-2: пол клетки + 8 единиц = 0,5 клетки; на плоской карте это ровно
   * прежние WALL_HEIGHT × focal / 2 px — тот же фокус, что по горизонтали,
   * ADR-0005 п. 4) и на eyeToCeil клетки под потолком клетки камеры
   * (ADR-0008 п. 13). Обе высоты приходят из camera.z — литерала 0,5 нет.
   */
  private buildRows(
    horizon: number,
    focal: number,
    shading: DistanceShading,
    floors: Int32Array,
    ceilings: Int32Array,
    eyeToCeil: number,
    eyeToFloor: number,
  ): void {
    const height = this.height;
    const pairs = this.pairs;
    const eye = eyeToFloor * focal;
    const eyeCeil = eyeToCeil * focal;
    this.eyeToCeil = eyeToCeil;
    this.eyeToFloor = eyeToFloor;
    this.builtHorizon = horizon;
    for (let y = this.viewport.y; y < this.viewport.y + this.viewport.height; y++) {
      const isCeiling = y + 0.5 < horizon;
      const shift = isCeiling ? horizon - (y + 0.5) : y + 0.5 - horizon;
      const dist = isCeiling ? eyeCeil / shift : eye / shift;
      this.rowDist[y] = dist;
      this.rowDistCeil[y] = isCeiling ? dist : this.rowDist[y]!;
      // Глубина строки — дальний край пикселя (пол — верхняя граница строки,
      // потолок — нижняя): частичная строка ног спрайта остаётся нарисованной.
      const farShift = isCeiling ? horizon - (y + 1) : y - horizon;
      const farDist = farShift > 0 ? (isCeiling ? eyeCeil : eye) / farShift : Number.POSITIVE_INFINITY;
      this.rowDepthFloor[y] = isCeiling ? Number.POSITIVE_INFINITY : farDist;
      this.rowDepthCeil[y] = isCeiling ? farDist : Number.POSITIVE_INFINITY;
      const factor = shading.factor(dist);
      this.uniformRow[y] = 1;
      for (let pair = 0; pair < pairs; pair++) {
        const color = shadeInt32(isCeiling ? (ceilings[pair] ?? 0) : (floors[pair] ?? 0), factor);
        this.rowColor[pair * height + y] = color;
        // Не совпал с базовой парой — по строке нужна клетка каждого пикселя.
        if (color !== this.rowColor[y]) this.uniformRow[y] = 0;
      }
    }
  }

  /**
   * Залить 3D-вид полом и потолком (фон для стен и спрайтов); вне вида —
   * не писать.
   *
   * @param frame кадр
   * @param world мир: индекс пары клетки (zoneAt). Обязателен, когда таблица
   *              зон не пуста, — без него зону клетки не узнать; таблицы нет
   *              — не нужен
   * @param camera позиция и луч столбцов — те же, что у стен; обязательна
   *               вместе с миром
   * @param depth по-пиксельная глубина кадра (ADR-0008 п. 16): задан вместе с
   *              `heights` — строки базового уровня заполняются дистанцией
   *              строки (дальний край пикселя), чтобы спрайт ниже кромки
   *              уровня камеры скрывался полом уровня; иначе фон глубину не
   *              трогает (плоская карта — строки остаются в +Infinity, кадр
   *              и обрезка спрайтов побитно прежние)
   * @param heights карта с Секторами высоты (EngineWorld.hasHeightSectors):
   *               только тогда фон пишет глубину строк
   */
  draw(frame: FrameBuffer, world?: EngineWorld, camera?: Camera, depth?: Float32Array, heights = false): void {
    // Клетка камеры с другим просветом (ADR-0008): строки — от её потолка и
    // её пола (глаз = пол клетки + 8 единиц, ВЫ-2). Плоская карта и просвет 16
    // дают те же 0,5 / 0,5 — без пересчёта. Методов высот у мира нет (фикстура
    // смоука с одним zoneAt) — как плоская карта.
    if (world !== undefined && camera !== undefined && typeof world.ceilAt === 'function' && typeof world.floorAt === 'function') {
      const camX = Math.floor(camera.x);
      const camY = Math.floor(camera.y);
      const eyeToCeil = world.ceilAt(camX | 0, camY | 0) / HEIGHT_UNITS_PER_CELL - camera.z;
      const eyeToFloor = camera.z - world.floorAt(camX | 0, camY | 0) / HEIGHT_UNITS_PER_CELL;
      // Строки пересобираются при реальном изменении: просвет клетки камеры
      // (ADR-0008) или горизонт (Наклон взгляда, ADR-0010 §Е — setHorizonShift).
      if (eyeToCeil !== this.eyeToCeil || eyeToFloor !== this.eyeToFloor || this.horizon !== this.builtHorizon) {
        this.buildRows(this.horizon, this.focal, this.shading, this.floorPixels, this.ceilingPixels, eyeToCeil, eyeToFloor);
      }
    } else if (this.horizon !== this.builtHorizon) {
      // Сдвиг горизонта без мира и камеры (фон без высот): строки — от нового
      // горизонта, глаза прежние (0,5 / 0,5).
      this.buildRows(this.horizon, this.focal, this.shading, this.floorPixels, this.ceilingPixels, this.eyeToCeil, this.eyeToFloor);
    }
    // Глубина строк базового уровня — только на картах с высотами: поэлементная
    // запись (fill боксил бы double дистанции в HeapNumber на каждой строке).
    if (depth !== undefined && heights) {
      const depthFloor = this.rowDepthFloor;
      const depthCeil = this.rowDepthCeil;
      const rowX = this.viewport.x;
      const rowW = this.viewport.width;
      const frameWidth = frame.width;
      for (let row = this.viewport.y; row < this.viewport.y + this.viewport.height; row++) {
        let value = depthFloor[row]!;
        if (!Number.isFinite(value)) value = depthCeil[row]!;
        const from = row * frameWidth + rowX;
        const to = from + rowW;
        for (let at = from; at < to; at++) depth[at] = value;
      }
    }
    const buf = frame.pixels;
    const width = frame.width;
    const colors = this.rowColor;
    const uniform = this.uniformRow;
    const x = this.viewport.x;
    const vw = this.viewport.width;
    const yEnd = this.viewport.y + this.viewport.height;
    // Вид во всю ширину кадра — одинаковые соседние строки (у горизонта — чёрные)
    // заливаем одной операцией.
    const full = x === 0 && vw === width;
    let y = this.viewport.y;
    while (y < yEnd) {
      if (uniform[y] === 0) {
        // Такие строки бывают только при непустой таблице зон.
        if (world === undefined || camera === undefined) {
          throw new Error(`${EFFECT}: таблица зон задана — для рисования нужны мир (zoneAt) и камера`);
        }
        this.castRow(buf, width, y, world, camera);
        y++;
        continue;
      }
      const color = colors[y] ?? 0;
      let end = y + 1;
      while (end < yEnd && uniform[end] !== 0 && colors[end] === color) end++;
      if (full) {
        buf.fill(color, y * width, end * width);
      } else {
        for (let row = y; row < end; row++) buf.fill(color, row * width + x, row * width + x + vw);
      }
      y = end;
    }
  }

  /**
   * Строка по клеткам: точка мира столбца — позиция + дистанция × луч столбца,
   * вдоль строки она меняется линейно. Отрезок до ближайшей грани сетки лежит
   * в одной клетке — заливается одним цветом её пары.
   */
  private castRow(buf: Uint32Array, frameWidth: number, y: number, world: EngineWorld, camera: Camera): void {
    const dist = (this.rowDistCeil[y] ?? this.rowDist[y] ?? Number.POSITIVE_INFINITY);
    const vx = this.viewport.x;
    const columns = this.viewport.width;
    const planeX = camera.planeX;
    const planeY = camera.planeY;
    // Точка мира на левом столбце вида и шаг на столбец.
    const cx0 = this.cameraX[vx] ?? 0;
    const rowX = camera.x + dist * (camera.dirX + planeX * cx0);
    const rowY = camera.y + dist * (camera.dirY + planeY * cx0);
    const stepX = dist * planeX * this.columnStep;
    const stepY = dist * planeY * this.columnStep;
    const colors = this.rowColor;
    const height = this.height;
    const pairs = this.pairs;
    const base = y * frameWidth + vx;
    let col = 0;
    while (col < columns) {
      const wx = rowX + stepX * col;
      const wy = rowY + stepY * col;
      const cellX = Math.floor(wx);
      const cellY = Math.floor(wy);
      // Столбцов до ближайшей грани сетки: где wx или wy впервые достигает
      // целого. Точка на грани (дробная часть 0) меняет клетку через целый шаг.
      const fracX = wx - cellX;
      const fracY = wy - cellY;
      const toX = stepX > 0 ? (1 - fracX) / stepX : stepX < 0 ? fracX / -stepX : Number.POSITIVE_INFINITY;
      const toY = stepY > 0 ? (1 - fracY) / stepY : stepY < 0 ? fracY / -stepY : Number.POSITIVE_INFINITY;
      const to = toX < toY ? toX : toY;
      // Столбцы отрезка — все до грани: их ceil(to), но не меньше текущего.
      let run = to >= columns ? columns : Math.ceil(to);
      if (run < 1) run = 1;
      let end = col + run;
      if (end > columns) end = columns;
      // Индекс мимо таблицы (отрицательный, дробный, больше её длины) — базовая пара.
      const zone = world.zoneAt(cellX | 0, cellY | 0);
      const pair = zone >= 0 && zone < pairs ? zone | 0 : 0;
      buf.fill(colors[pair * height + y] ?? 0, base + col, base + end);
      col = end;
    }
  }
}
