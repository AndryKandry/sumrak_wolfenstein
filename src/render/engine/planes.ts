/**
 * Пол и потолок: сплошной цвет ИЛИ ЛИСТ зоны с затемнением по дистанции
 * (floor/ceiling casting — DESIGN v1.5.18 §2.5.3, SUMWOLF-316; до текстурных
 * горизонталей — сплошной цвет, ADR-0001/SPEC). Дистанция строки экрана известна
 * из геометрии: глаз на середине высоты стены, строка дальше от горизонта —
 * ближе к ногам. Цвета строк считаются один раз, готовыми цветами заливается
 * 3D-вид — прямоугольник кадра (ADR-0005): горизонт — середина вида, высота
 * глаз — от фокуса проекции (половина высоты стены); вне вида движок не пишет.
 * Пары с листом (ZonePlaneStyle.floorSheet / ceilingSheet — словарь D/E/F,
 * §2.5.3) рисуются по-пиксельно: world-lock UV mod 64, затемнение прежнее.
 * Зоны без листа (A/B/C) — прежняя сплошная плоскость: плоскость есть язык зоны.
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
 * По-пиксельная глубина (ADR-0008 п. 16) — Float32Array кадра (width × height).
 * ПЛОСКАЯ КАРТА: буфер стоит в +Infinity (сбрасывает Raycaster.render), фон его
 * не трогает, колонки не пишут — кадр и обрезка спрайтов побитно прежние,
 * спрайты режет один столбцовый z-буфер (первая стена/дверь). КАРТА С
 * ВЫСОТАМИ: ФОН заполняет строки базовой плоскости дистанцией строки —
 * дальним краем пикселя (rowDepthFloor / rowDepthCeil; частичная строка ног
 * остаётся нарисованной, как до высот; у горизонта — +Infinity): спрайт ниже
 * кромки пола камеры скрыт этим полом. Затем колонки (walls.ts) пишут свою
 * дистанцию граням высоты, небазовым сегментам, стенам и дверям (SUMWOLF-326:
 * столбцовый тест видит лишь первую стену столбца — за проёмом она дальняя), а
 * за концом базовой плоскости СРЕЗАЮТ её строки в +Infinity и ВОЗВРАЩАЮТ
 * глубину, когда плоскость возобновляется (SUMWOLF-325/327; срез — только
 * ещё-фон, по записям backgroundDepth этого рендера). Спрайты рисуют тексел
 * ⇔ глубина спрайта < глубина его строки (sprites.ts): «за подступёнком»,
 * «в яме ниже кромки», «в окне», «за стеной за проёмом».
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
import { TEX_SIZE } from './texture';
import { askFloorHeight, createFloorPoint, type FloorPoint } from './floor-height';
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
  /**
   * Фактор затемнения строки 0..256 (тот же, что shades rowColor): для строк с
   * листом тексел затемняется им же — затемнение по дистанции прежнее
   * (§2.5.3), дистанция строки постоянна.
   */
  private readonly rowFactor: Int32Array;
  /** 1 — строка всех пар одного цвета (чёрная у горизонта): заливается целиком, мир не спрашивается. */
  private readonly uniformRow: Uint8Array;
  /** Дистанция строки потолка — отдельно от пола: зависит от просвета клетки камеры. */
  private readonly rowDistCeil: Float64Array;
  /** Глаз до потолка клетки камеры, клетки, для которых посчитаны строки: 0,5 — плоская карта. */
  private eyeToCeil = 0.5;
  /** Глаз до ПОЛА клетки камеры, клетки (ВЫ-2: 0,5 = пол + 8 единиц; из camera.z, не литерал). */
  private eyeToFloor = 0.5;
  /**
   * Глубина строки базовой плоскости для по-пиксельного буфера (ADR-0008 п. 16):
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
  /** Точка камеры для вопроса непрерывной высоты пола — запись с double-полями (SUMWOLF-373). */
  private readonly camPoint: FloorPoint = createFloorPoint();
  private readonly shading: DistanceShading;
  private readonly floorPixels: Int32Array;
  private readonly ceilingPixels: Int32Array;
  /** cameraX столбца кадра: −1 — левый край, +1 — правый (тот же, что у стен). */
  private readonly cameraX: Float64Array;
  /** Приращение cameraX на столбец: луч соседних столбцов отличается на plane · columnStep. */
  private readonly columnStep: number;
  /** Число пар плоскостей с базовой: 1 — зон нет. */
  private readonly pairs: number;
  /**
   * ЛИСТЫ ГОРИЗОНТАЛЕЙ по парам (DESIGN v1.5.18 §2.5.3, SUMWOLF-316): пиксели
   * листа пола и потолка зоны; null — пара без листа (сплошной токен — «плоскость
   * есть язык зоны», §2.5.3: зоны A/B/C остаются сплошными). Лист выбирает
   * сборщик записью ZonePlaneStyle.floorSheet / ceilingSheet.
   *
   * КАСТИНГ (§2.5.3): пара с листом рисуется по-пиксельно — точка мира пикселя
   * строки (та же линейность, что у зон выше), тексел = floor(мировая × 64) mod 64
   * (world-lock: рисунок стоит в мире и не плывёт с поворотом; период 64 по обеим
   * осям, соседние клетки — непрерывный рисунок через край), затемнение — фактор
   * строки, тот же shadeInt32. Выборка nearest 1:1, без фильтрации (§4.1).
   *
   * НЕБО ПУЗЫРЯ (§2.5.3): открытая клетка (улица/двор без перекрытия) — заливка
   * к чистому g0. ФЛАГА ОТКРЫТОСТИ В ДАННЫХ КАРТЫ ПОКА НЕТ (content-хвост:
   * MapSnapshot не несёт поле), поэтому v1 «всё перекрыто» — потолок рендерится
   * под ceilH каждой клетки, прежнее поведение; заливка неба добавится флагом
   * данных без правки контракта движка.
   */
  private readonly floorSheets: (Uint32Array | null)[];
  private readonly ceilSheets: (Uint32Array | null)[];
  /** Есть ли хоть один лист у любой пары: без него castRow прежний (плоские сцены — побитно). */
  private readonly anySheet: boolean;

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
    this.rowFactor = new Int32Array(height);
    this.uniformRow = new Uint8Array(height);
    // Пиксели пар: базовая — из стиля кадра, остальные — из таблицы сборщика.
    const floors = new Int32Array(this.pairs);
    const ceilings = new Int32Array(this.pairs);
    floors[0] = toPixel(style.floor);
    ceilings[0] = toPixel(style.ceiling);
    // Листы пар: базовая пара листов не имеет (токены стиля — язык «вне зон»).
    const floorSheets: (Uint32Array | null)[] = new Array(this.pairs).fill(null);
    const ceilSheets: (Uint32Array | null)[] = new Array(this.pairs).fill(null);
    let anySheet = false;
    for (let i = 0; i < zoneStyles.length; i++) {
      const zone = zoneStyles[i]!;
      checkZoneStyle(zone, i);
      floors[i + 1] = toPixel(zone.floor);
      ceilings[i + 1] = toPixel(zone.ceiling);
      if (zone.floorSheet) {
        floorSheets[i + 1] = zone.floorSheet.pixels;
        anySheet = true;
      }
      if (zone.ceilingSheet) {
        ceilSheets[i + 1] = zone.ceilingSheet.pixels;
        anySheet = true;
      }
    }
    this.floorSheets = floorSheets;
    this.ceilSheets = ceilSheets;
    this.anySheet = anySheet;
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
    this.buildRows();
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
  private buildRows(): void {
    // Всё — из полей: горизонт, фокус и высоты глаза — double, через границу
    // вызова они боксились бы на каждом кадре с Наклоном (SUMWOLF-373);
    // глаз, изменившийся на draw, записан в поля ДО вызова.
    const height = this.height;
    const pairs = this.pairs;
    const horizon = this.horizon;
    const focal = this.focal;
    const shading = this.shading;
    const floors = this.floorPixels;
    const ceilings = this.ceilingPixels;
    const eyeToCeil = this.eyeToCeil;
    const eyeToFloor = this.eyeToFloor;
    const eye = eyeToFloor * focal;
    const eyeCeil = eyeToCeil * focal;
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
      this.rowFactor[y] = factor;
      this.uniformRow[y] = 1;
      // Примечание (SUMWOLF-316): uniformRow — однотонность ПЛОСКИХ пар, как
      // прежде. Строки с листами отсекаются от быстрой заливки на draw(), где
      // мир отвечает, есть ли листовые пары на ЭТОЙ карте (zonePairsOnMap):
      // таблица зон несёт листы всех Рейдов сразу, и обнулять uniformRow по
      // таблице значило бы лишить построчного пути Рейды без листовых зон.
      for (let pair = 0; pair < pairs; pair++) {
        const color = shadeInt32(isCeiling ? (ceilings[pair] ?? 0) : (floors[pair] ?? 0), factor);
        this.rowColor[pair * height + y] = color;
        // Не совпал с базовой парой — по строке нужна клетка каждого пикселя.
        if (color !== this.rowColor[y]) this.uniformRow[y] = 0;
      }
    }
  }

  /**
   * Фоновая глубина строк базовой плоскости (ADR-0008 п. 16) — те же массивы,
   * что planes.draw пишет в буфер по-пиксельной глубины на картах с высотами.
   * Читатель — срез базовых строк колонок (walls.ts cutBaseDepth): срезать
   * можно только строку, чья глубина ещё фоновая; грань или спан, написанные
   * БЛИЖЕ по этому столбцу, — настоящая геометрия, их глубина срезу не
   * подлежит (SUMWOLF-325: срез на дальней клетке с другим потолком стирал
   * глубину ближних граней над горизонтом — спрайты рисовали поверх
   * структур, «враг висит в воздухе»). Той же записью возврат на базовую
   * плоскость (SUMWOLF-327) наполняет ещё-срезанные строки, когда пол и
   * потолок камеры возобновляются за перепадом. Обе ссылки стабильные
   * (строятся один раз в конструкторе): вызов на кадр без аллокаций, запись —
   * тем же числом, что у фона (сравнение во walls точное в Float32).
   */
  get backgroundDepth(): { floor: Float64Array; ceiling: Float64Array } {
    return { floor: this.rowDepthFloor, ceiling: this.rowDepthCeil };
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
   *              `heights` — строки базовой плоскости заполняются дистанцией
   *              строки (дальний край пикселя), чтобы спрайт ниже кромки
   *              пола камеры скрывался этим полом; иначе фон глубину не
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
      // Пол под камерой — НЕПРЕРЫВНО на рампах (ADR-0011 §В.2): строки базовой
      // плоскости считаются от пола ПОД ТОЧКОЙ камеры (глаз стоит на нём), не от
      // «от»-высоты клетки. Без рамп непрерывная высота (floorHeightAtPoint)
      // отвечает тем же числом, что floorAt клетки, — бит в бит прежнее значение.
      // Точка камеры — записью: double через границу вызова боксит (SUMWOLF-373);
      // ответ — тот же, что формула sim (floorHeightAt в src/sim/world.ts), бит
      // в бит; плоской клетке отвечает floorAt без записи, рамповой — контракт
      // floorHeightAtPoint (SUMWOLF-383).
      this.camPoint.x = camera.x;
      this.camPoint.y = camera.y;
      askFloorHeight(world, this.camPoint);
      const floorUnderCam = this.camPoint.height;
      const eyeToFloor = camera.z - floorUnderCam / HEIGHT_UNITS_PER_CELL;
      // Строки пересобираются при реальном изменении: просвет клетки камеры
      // (ADR-0008) или горизонт (Наклон взгляда, ADR-0010 §Е — setHorizonShift).
      if (eyeToCeil !== this.eyeToCeil || eyeToFloor !== this.eyeToFloor || this.horizon !== this.builtHorizon) {
        this.eyeToCeil = eyeToCeil;
        this.eyeToFloor = eyeToFloor;
        this.buildRows();
      }
    } else if (this.horizon !== this.builtHorizon) {
      // Сдвиг горизонта без мира и камеры (фон без высот): строки — от нового
      // горизонта, глаза прежние (0,5 / 0,5).
      this.buildRows();
    }
    // Глубина строк базовой плоскости — только на картах с высотами: поэлементная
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
    // ЛИСТЫ НА ЭТОЙ КАРТЕ (SUMWOLF-316): таблица зон сборщика несёт листы для
    // всех Рейдов сразу; построчный быстрый путь строк с фактором > 0 нужен
    // только Рейдам БЕЗ листовых зон (raid-1, A/B/C). Мир отвечает, какие пары
    // есть на карте (zonePairsOnMap); мир без метода — консервативно «есть».
    let sheetsActive = this.anySheet;
    if (sheetsActive && world !== undefined) {
      const present = typeof world.zonePairsOnMap === 'function' ? world.zonePairsOnMap() : undefined;
      if (present !== undefined) {
        sheetsActive = false;
        for (let pair = 0; pair < this.pairs; pair++) {
          if ((this.floorSheets[pair] !== null || this.ceilSheets[pair] !== null) && (present[pair] ?? 0) === 1) {
            sheetsActive = true;
            break;
          }
        }
      }
    }
    const rowFactor = this.rowFactor;
    // Вид во всю ширину кадра — одинаковые соседние строки (у горизонта — чёрные)
    // заливаем одной операцией.
    const full = x === 0 && vw === width;
    let y = this.viewport.y;
    while (y < yEnd) {
      // Строка требует поклеточного прохода: пары разного цвета (таблица зон) —
      // как прежде, или на карте есть листовые пары и затемнение ещё не утопило
      // строку в чёрном (фактор 0 — и лист, и токен дают чистый чёрный: заливка).
      if (uniform[y] === 0 || (sheetsActive && (rowFactor[y] ?? 0) !== 0)) {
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
      while (end < yEnd && uniform[end] !== 0 && !(sheetsActive && (rowFactor[end] ?? 0) !== 0) && colors[end] === color) end++;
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
   * в одной клетке — заливается одним цветом её пары; отрезок пары С ЛИСТОМ
   * (§2.5.3) — по-пиксельно: world-lock UV, тексел = floor(мировая × 64) mod 64,
   * затемнение — фактор строки (дистанция строки постоянна — per-row аффинный
   * путь, шаг на пиксель — одно сложение точки мира; аллокаций нет).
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
    const factor = this.rowFactor[y] ?? 0;
    // Лист этой строки: верхняя половина — потолок, нижняя — пол.
    const sheets = y + 0.5 < this.horizon ? this.ceilSheets : this.floorSheets;
    const texLast = TEX_SIZE - 1;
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
      const sheet = sheets[pair] ?? null;
      if (sheet === null) {
        buf.fill(colors[pair * height + y] ?? 0, base + col, base + end);
        col = end;
        continue;
      }
      // Пиксели листа: точка мира столбца — та же прямая формула, что у начала
      // отрезка (rowX + stepX·i, без накопления шага): последний бит double
      // накопления на границе тексела уводил бы выборку в соседний тексел.
      // Клетки отрезка внутри карты, поэтому мировая координата ≥ 0 и floor
      // совпадает с усечением: texel = floor(мировая × 64) mod 64 — world-lock
      // по обеим осям (§2.5.3).
      let off = base + col;
      for (let i = col; i < end; i++) {
        const texU = (((rowX + stepX * i) * TEX_SIZE) | 0) & texLast;
        const texV = (((rowY + stepY * i) * TEX_SIZE) | 0) & texLast;
        buf[off] = shadeInt32((sheet[(texV * TEX_SIZE + texU) | 0] ?? 0) | 0, factor);
        off++;
      }
      col = end;
    }
  }
}
