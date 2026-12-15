/**
 * Стены и двери: по одному DDA-лучу на столбец 3D-вида, текстурная колонка
 * 64×64 в буфер кадра, затемнение по дистанции (к чёрному) и «затемнение
 * коробки» — грани N/S темнее граней E/W.
 *
 * Светящийся тексел (fullbright, DESIGN.md §2.7, ADR-0004 п. 10) рисуется
 * своим токеном — без дистанционного затемнения и без боковой тени. Флаг
 * приходит маской в данных текстуры; «маски нет» проверяется один раз на
 * текстуру, а не на каждом текселе: для текстур без светящихся текселов
 * цикл прежний.
 *
 * Побочный продукт — z-буфер: перпендикулярная дистанция до стены в каждом
 * столбце кадра. По нему спрайты обрезаются о стены.
 *
 * Вид — прямоугольник кадра (ADR-0005): лучи и колонки — только в его
 * столбцах и строках, тексель считается от необрезанного верха колонки.
 * Горизонт — середина вида, высота стены — от фокуса проекции (тот же фокус,
 * что размечает лучи столбцов): клетка на экране квадратная. Столбцы вне вида
 * лучей не получают: в z-буфере там +Infinity, как у луча без попадания.
 *
 * ПУЛЬСАЦИЯ ОБРАСТАНИЯ (SUMWOLF-116, wall-pulse.ts): материал клетки может
 * показывать не свою текстуру, а один из заранее собранных кадров — покой,
 * рост, спад, — по клетке и тику кадра. Время приходит с кадром (tick): не
 * задано — стены статичны, как прежде. В горячем цикле это один вопрос к
 * WallPulse.frame на столбец; материал вне пульсации рисуется своей текстурой.
 *
 * ВЫСОТЫ (ADR-0008 п. 11–14, п. 16). Столбец — пошаговый обход RayWalk от
 * камеры к дальним клеткам с двумя границами открытого вида: ceilClip (верх)
 * и floorClip (низ) — аналог ceilingclip / floorclip из Doom. В каждой клетке:
 *  - подступёнок: пол клетки выше пола предыдущей — вертикальная грань от её
 *    края до края предыдущего пола (текстура riser зоны клетки с верхним полом
 *    или цвет её пола с затенением стены); спуск — грань не рисуется (задник);
 *  - пол и потолок клетки, если они не базовые (базовая высота — пол и потолок
 *    клетки камеры, их рисует фон planes.ts построчно): сегмент от края
 *    клетки до дальней границы, цветом зоны построчно;
 *  - низ перемычки: потолок клетки ниже потолка предыдущей — грань (текстура
 *    soffit зоны клетки с низким потолком или цвет её потолка);
 *  - стена: грань от пола до потолка клетки ВХОДА (не 0..16 — иначе с балкона
 *    стена закрывала бы низ); дверь — пол и потолок своей клетки на tPlane;
 *  - floorClip ≤ ceilClip — столбец закрыт, стоп. На плоской карте первая
 *    стена закрывает столбец там же, где раньше: ни одной грани и ни одного
 *    сегмента сверх прежних, кадр и z-буфер побитно прежние.
 * Проекция (п. 13): yScreen(z, d) = horizon + focal · (eyeZ − z/16) / d, глаз
 * eyeZ = пол клетки камеры / 16 + 0,5 — на плоской карте это в точности
 * прежние формулы (верх = horizon − lineHeight / 2 и т. д.), те же операции
 * в том же порядке: побитный регресс держится на совпадении double, а не на
 * «примерно равных» значениях. Границы открытого вида — целые строки по
 * правилу «строка r принадлежит отрезку [a, b), если a ≤ r < b» (ceil(a)…ceil(b) − 1):
 * смежные грань и сегмент считаются от одного и того же yScreen на одной
 * дистанции (вход клетки = выход предыдущей, одно и то же double), поэтому
 * швов и двойных записей между ними нет. Стена сохраняет прежние границы
 * строк floor(top)…ceil(bottom) — частичная верхняя строка колонки, как до
 * высот (сенсор швов — смоук heights-smoke).
 * Глубина — по пикселям (п. 16): шестой аргумент draw, Float32Array кадра;
 * на каждом кадре вид заполняет фон (planes.ts: плоская карта — +Infinity,
 * карта с высотами — дистанция строки базовой плоскости), грань ВЫСОТЫ (подступёнок, низ перемычки)
 * пишет свою дистанцию в свои строки, сегмент — гиперболой строки (k / сдвиг
 * от горизонта, k — высота поверхности над глазом в px; дальний край пикселя —
 * частичная строка ног спрайта остаётся нарисованной, как до высот).
 * За концом базовой плоскости (первая клетка с другим полом/потолком) фоновая
 * глубина строк СРЕЗАЕТСЯ в +Infinity — и ВОЗВРАЩАЕТСЯ, когда она
 * возобновляется за перепадом (SUMWOLF-327: необратимый срез оставлял пол
 * настила за ямой без глубины до конца столбца — спрайт сквозь пол). Оба
 * прохода — до граней и сегментов: срез стирает только ещё-фон (SUMWOLF-325),
 * возврат пишет только ещё-срезанное.
 * КОМПЛЕКТНОСТЬ БУФЕРА (SUMWOLF-326, «вижу сквозь преграду» с прода): на
 * картах с высотами свою дистанцию пишут и СТЕНА с ДВЕРЬЮ. Столбцовый
 * z-буфер закрывает спрайт только ПЕРВОЙ стеной столбца; за проёмом (открытая
 * дверь, окно, низкая структура) первый окклюдер столбца — дальний, и спрайт
 * за ближней стеной проходил столбцовый тест, а в строках стены читал фон —
 * рисовал поверх преграды. Стена и дверь пишут глубину, как грани высоты;
 * на плоской карте записи нет (кадр и обрезка спрайтов побитно прежние —
 * там точен один столбцовый тест). z-буфер столбца (zBuffer) — прежняя
 * семантика: первая СТЕНА или ДВЕРЬ (грань во всю высоту клетки входа);
 * подступёнок и низ перемычки закрывают только свои строки — через
 * по-пиксельную глубину, столбец они не закрывают.
 *
 * НАКЛОН ВЗГЛЯДА (ADR-0010 §Е, SUMWOLF-300 Ф3): y-shearing — сборщик кадра
 * считает сдвиг горизонта horizonShiftPx = focal · pitch / 256 и подаёт его
 * setHorizonShift; здесь он одной координатой входит в поле horizon (все
 * проекции читают его — yScreen(z, d) = (горизонт + сдвиг) + …), никакая
 * строка отдельно не сдвигается. Тождество «крест = луч» (§Е.2) держится
 * по построению: центр вида отвечает z = eyeZ + p̂ · d. Сдвиг 0 — бит в бит
 * прежний кадр: setHorizonShift(0) при нулевом сдвиге не перестраивает
 * ничего (таблицы строк пересобираются, а кеш цветов сегментов стареет эпохой
 * и пересчитывается на месте — только при реальном изменении, SUMWOLF-373).
 *
 * Без аллокаций в цикле (SUMWOLF-28). Правило: через границу вызова не проходит
 * ни одно число вне Smi — V8 боксит такое в HeapNumber, если вызов не инлайнен
 * (Maglev не инлайнит большие функции; Uint32 пикселя и double этому правилу
 * не удовлетворяют). Поэтому начало и направление луча лежат в записи Ray
 * (traceRay), дистанция уходит в затемнение записью попадания (wallFactorAt),
 * а тексел затемняется как int32 (shadeInt32) и так же пишется в буфер:
 * непрозрачный пиксель в int32 — отрицательное число, это Smi. Чтение тексела
 * не выходит за пределы текстуры: чтение «вне границ» помечает узел нагрузки
 * в V8, и после него каждый тексел боксится (см. texY в цикле).
 *
 * НА РАМПОВОЙ КАРТЕ (SUMWOLF-373) тот же закон держали не все вызовы: столбцы
 * спрашивали непрерывную высоту пола прежним double-вопросом floorHeightAt(x, y)
 * — снят с контракта, SUMWOLF-383 — на каждой клетке, пол камеры и дистанция
 * среза шли double через границу вызова — ~100 КБ мусора на кадр на Кракове.
 * Теперь эти числа — в полях, а высота в точке — целыми вопросами миру и
 * записью (floor-height.ts, askFloorHeight: плоской клетке отвечает floorAt,
 * рамповой — контракт EngineWorld.floorHeightAtPoint, SUMWOLF-383).
 */
import { createRay, createRayHit, createRayWalk, type Ray, type RayHit, type RayWalk } from './raycast';
import { shadeInt32, toPixel } from './pixel';
import { TEX_SIZE, type Texture } from './texture';
import type { FrameBuffer, Viewport } from './frame';
import type { Camera } from './camera';
import type { DistanceSample, DistanceShading } from './shading';
import { askFloorHeight, createFloorPoint, type FloorPoint } from './floor-height';
import { NO_FRAME_TICK, type WallPulse } from './wall-pulse';
import { HEIGHT_UNITS_PER_CELL, type EngineWorld } from './world';
import type { RenderStyle, ZonePlaneStyle } from './style';

/**
 * Нижний предел дистанции в проекции: камера ровно на границе ячеек даёт
 * dist = 0. Применять через Math.max(dist, MIN_WALL_DIST), не тернарником:
 * модульная константа для V8 — контекстный слот (Tagged), и «? :» сливает её
 * с double дистанции в Tagged-фи, боксируя дистанцию в HeapNumber на каждом
 * шаге столбца (замер Ф1, SUMWOLF-28); Math.max разворачивается в Float64.
 */
const MIN_WALL_DIST = 1e-6;

/**
 * Отступ выборки пола внутрь КЛЕТКИ (SUMWOLF-323, «вижу всё сквозь текстуры»
 * с прода): непрерывная высота (askFloorHeight → контракт floorHeightAtPoint,
 * SUMWOLF-383) спрашивается в точке входа/выхода луча, которая при
 * пересечении границы по −оси лежит РОВНО на сетке, где floor() читает
 * ОСТАВЛЕННУЮ клетку — выборка зависела от направления луча: подъём с юга
 * (−y) давал floor входа = пол оставленной клетки. Итог: честные
 * подступёнки на проходимых перепадах (≤ Ступени) не рисовались, плоские
 * клетки рендерились фальшивыми спанами-склонами, в окне падения низкая
 * клетка рисовала наклонный лист («провалился за текстуры»). Отступ 1e-4
 * клетки (0,1 мм сетки) смещает выборку внутрь вошедшей/покидаемой клетки,
 * не меняя её значения ни в одной другой точке.
 *
 * УЗКИЙ СПАН (SUMWOLF-325): eps = min(RAY_SAMPLE_EPS, span/2) ⇒ 2·eps ≤ спана,
 * обе выборки всегда внутри своей клетки (спаны ≥ 2·eps — бит в бит прежние).
 * Вырожденный спан 0/ulp (камера ровно на линии сетки, луч ровно через угол):
 * выборки — одна точка (floorH == hOut, ложного спана рампы нет); читается либо
 * точка камеры = camFloor (стартовая клетка не рисует), либо диагональный сосед,
 * в который луч входит на ulp позже. Пробник 328 (RayWalk, ~953 млн сегментов):
 * при спане > 0 нарушений нет — «спан < 2eps» закрыт (fa87eb5), не переоткрывать.
 */
const RAY_SAMPLE_EPS = 1e-4;

/** Материал грани высоты не задан (ZonePlaneStyle.riser / soffit): грань цветом плоскости зоны. */
const NO_FACE_TEXTURE = -1;

/** Пиксели пар плоскостей по индексу пары (0 — базовая пара стиля): цвета и материалы граней. */
interface ZonePlanes {
  floor: Int32Array;
  ceiling: Int32Array;
  /** id текстуры подступёнка по паре; NO_FACE_TEXTURE — цветом пола зоны. */
  riser: Int32Array;
  /** id текстуры низа перемычки по паре; NO_FACE_TEXTURE — цветом потолка зоны. */
  soffit: Int32Array;
  /**
   * Лист пола зоны (DESIGN v1.5.18 §2.5.3, SUMWOLF-316/313), подготовленный к
   * горячему циклу; null — зоны нет листа (плоскость сплошным токеном, торец
   * ступени — стеной riser выше).
   */
  floorSheet: (WallTexture | null)[];
  /** Лист потолка зоны — пара для сегментов потолка (§2.5.3); null — сплошной токен. */
  ceilingSheet: (WallTexture | null)[];
}

/**
 * Текстура стены в горячем цикле: пиксели и маска светящихся текселов
 * (тот же индекс, что у пикселей). bright === null — маски нет: у текстуры нет
 * светящихся текселов, и проверка флага в цикле не нужна.
 */
interface WallTexture {
  readonly pixels: Uint32Array;
  readonly bright: Uint8Array | null;
}

/** Подготовить текстуру к циклу: «маска есть» решается здесь, один раз на текстуру. */
function prepareWallTexture(texture: Texture): WallTexture {
  return { pixels: texture.pixels, bright: texture.fullbright ?? null };
}

/**
 * Строки одного сегмента небазовой плоскости (по ключу — см. segmentColor):
 * цвета и глубины строк (дальний край пикселя) и эпоха, в которую они
 * посчитаны. Массивы записи живут, пока нужен ключ; устаревшая запись
 * пересчитывается НА МЕСТЕ (SUMWOLF-373).
 */
interface SegmentRows {
  readonly colors: Int32Array;
  readonly depths: Float32Array;
  /** Эпоха кеша, в которой заполнены массивы; иная — запись устарела. */
  epoch: number;
}

/** Запись «сегмент ещё не запрашивался»: пустые строки, глубина не читается. */
const NO_SEGMENT: SegmentRows = { colors: new Int32Array(0), depths: new Float32Array(0), epoch: 0 };

export class WallRenderer {
  private readonly width: number;
  /** Фокус проекции, px на клетку (DESIGN.md §11.5): высота стены с дистанции d — focal / d. */
  private readonly focal: number;
  /** Прямоугольник кадра, в котором рисуются стены (ADR-0005). */
  private readonly viewport: Viewport;
  /**
   * Строка высоты глаз (горизонт), px кадра: середина вида (ADR-0005)
   * плюс сдвиг Наклона взгляда (ADR-0010 §Е, setHorizonShift). Мутирует только
   * setHorizonShift: одна координата проекции, не построчный сдвиг.
   */
  private horizon: number;
  /** Последний применённый сдвиг горизонта, px (ADR-0010 §Е.1): 0 — нет Наклона. */
  private horizonShift = 0;
  /** Перпендикулярная дистанция до стены по столбцам. */
  private readonly depth: Float32Array;
  /** cameraX столбца: -1 — левый край, +1 — правый. Считается один раз. */
  private readonly cameraX: Float64Array;
  /** Луч столбца — переиспользуемая запись: начало и направление, без аллокаций в цикле. */
  private readonly ray: Ray = createRay();
  /** Пошаговый обход луча столбца (ADR-0008 п. 12) — один на все столбцы, без аллокаций. */
  private readonly walk: RayWalk = createRayWalk();
  /** Переиспользуемая запись попадания — дистанция грани для затемнения (wallFactorAt читает запись). */
  private readonly hit: RayHit = createRayHit();
  /** Текстуры по id: пиксели и маска светящихся текселов. */
  private textures: WallTexture[] = [];
  /** Заглушка-ошибка — тоже текстура: без маски, если сборщик её не задал. */
  private readonly missing: WallTexture;
  /** Пульсация обрастания (wall-pulse.ts): кадр материала по клетке и тику; null — стены статичны. */
  private pulse: WallPulse | null = null;
  /** Reduced motion (DESIGN.md §5.5): запоминается, чтобы достаться и пульсации, заданной позже. */
  private reducedMotion = false;
  /**
   * Обратные сдвиги строк от горизонта, 1/px (ADR-0008 п. 16): invCenter —
   * центр пикселя (дистанция для ЦВЕТА строки сегмента, та же формула, что у
   * фона planes.ts), invFar — дальний край пикселя (глубина строки, см.
   * planes.ts). Дистанция точки сегмента = k · inv: k — высота поверхности
   * над глазом в px, сдвиг — от горизонта; по столбцам не зависит. Infinity у
   * горизонта.
   */
  private readonly invCenter: Float64Array;
  private readonly invFar: Float64Array;
  /** Пары плоскостей по зонам (ADR-0008 п. 17): цвета пола/потолка и материалы граней. */
  private readonly zones: ZonePlanes;
  /** Число пар с базовой: 1 — зон нет. */
  private zonePairs = 1;
  /** Запись дистанции для затемнения сегмента — не аргумент (SUMWOLF-28). */
  private readonly sample: DistanceSample = { dist: Number.NaN };
  /**
   * Строки небазовых сегментов по ключу (пара зон, высота, глаз, пол/потолок):
   * дистанция точки сегмента зависит только от строки и высоты над глазом
   * (ADR-0008 п. 16), не от столбца — цвет строки один на все столбцы кадра.
   * Запись считается при первом появлении ключа, её массивы — навсегда; ключ —
   * Smi, Map.get без аллокаций.
   *
   * УСТАРЕВАНИЕ ЭПОХОЙ (SUMWOLF-373): строки зависят от горизонта, стиля и
   * таблицы зон. Прежде смена любого из них очищала кеш, и каждая смена сдвига
   * горизонта (Наклон взгляда — каждый кадр) отводила заново все таблицы строк
   * кадра — по 1,3 КБ на ключ. Теперь смена лишь
   * увеличивает эпоху (segmentEpoch): запись прошлой эпохи пересчитывается НА
   * МЕСТЕ, когда ключ снова нужен, — без clear и без новых массивов. Ключей
   * конечное множество (пары зон × высоты плоскостей × высоты глаз), растёт
   * только на новую комбинацию — как и прежде между очистками.
   */
  private readonly segments: Map<number, SegmentRows> = new Map();
  /** Затемнение сегментов — то же, что у граней кадра (задаёт draw до столбцов). */
  private shadingValue!: DistanceShading;
  /** Эпоха кеша сегментов: +1 на каждую смену горизонта, стиля и таблицы зон. */
  private segmentEpoch = 1;
  /** Запись последнего запрошенного сегмента (segmentColor → segmentDepthRows). */
  private segmentLast: SegmentRows = NO_SEGMENT;
  /**
   * k сегмента ( focal·|высота плоскости − глаз|, px·клетки) — дистанция строки
   * сегмента = k · invCenter[y]; double в поле, не в аргументе (SUMWOLF-28).
   */
  private segmentK = Number.NaN;
  /** Глаз кадра в Единицах высоты (Smi): ключ таблиц строк — без double. */
  private eyeUnits = 8;
  /** Параметры грани для blitColumn: double — в полях, не в аргументах (SUMWOLF-28). */
  private faceTop = Number.NaN;
  private faceStep = Number.NaN;
  /**
   * Точка выборки непрерывной высоты пола (floorHeightAtPoint — запись с
   * double-полями, числа идут через поля, не через аргументы) и дистанция
   * среза/возврата базовой плоскости (cutBaseDepth / resumeBaseDepth), клетки
   * (SUMWOLF-28, SUMWOLF-373: на рамповой карте эти числа шли на каждой
   * клетке — бокс на границе вызова стоил ~100 КБ мусора на кадр).
   */
  private readonly point: FloorPoint = createFloorPoint();
  private planeT = Number.NaN;
  /**
   * Пол и потолок камеры на кадр, Единицы высоты (draw → traceColumn → cell →
   * срез/возврат плоскости): на рампе пол — непрерывная высота, double; через
   * аргументы он боксился бы на каждом столбце и клетке (SUMWOLF-373).
   */
  private camFloorUnits = 0;
  private camCeilUnits = HEIGHT_UNITS_PER_CELL;
  /**
   * Базовая строка тексела листа на верхней кромке грани (SUMWOLF-313):
   * world-lock v — (TEX_SIZE − 4·высота пола) mod 64, «продолжение листа
   * вертикально». Для граней с листом faceStep — текселов на пиксель
   * (масштаб мира, TEX_SIZE·dist/focal), не «весь лист на высоту грани».
   */
  private faceTexBase = Number.NaN;
  /** Дистанция грани — глубина её строк (по-пиксельный буфер). */
  private faceDist = Number.NaN;
  /** cameraX столбца для traceColumn и его результат — дистанция первой стены/двери (z-буфер). */
  private columnX = Number.NaN;
  /** Номер столбца кадра (тексты пишут в его пиксели). */
  private columnCol = 0;
  private columnDepth = Number.NaN;
  /** Состояние столбца (traceColumn → cell): z-буфер, края открытого вида, пол/потолок клетки входа. */
  private zmin = Number.NaN;
  private clipTop = Number.NaN;
  private clipBottom = Number.NaN;
  private ceilClip = 0;
  private floorClip = 0;
  private prevFloor = 0;
  private prevCeil = 0;
  private cellFirst = true;
  /**
   * Столбцы, в которых колонки писали по-пиксельную глубину (грань высоты,
   * небазовый сегмент): спрайты проверяют глубину по текселу только в таких
   * столбцах, в остальных — столбцовый z-буфер, как до высот (плоская карта —
   * ни одного лишнего чтения на тексел). Сбрасывается на кадр вместе с глубиной.
   */
  private readonly depthTouched: Uint8Array;
  /**
   * Фоновая глубина строк базовой плоскости в Float32 — та же запись, что в
   * буфере по-пиксельной глубины (double из planes, округлённый записью —
   * SUMWOLF-325): срез базовых строк (cutBaseDepth) стирает строку, только
   * если её глубина ещё фоновая, и не трогает грани/спаны, написанные ближе
   * по этому столбцу; возврат на плоскость (resumeBaseDepth, SUMWOLF-327)
   * записывает её же в ещё-срезанные строки. null — фона не задано (draw без
   * baseDepth): срез безусловный, как до 325, и необратимый. Пересобирается
   * раз в кадр на картах с высотами.
   */
  private bgFloor32: Float32Array | null = null;
  private bgCeil32: Float32Array | null = null;
  /**
   * Столбцы, где грани/спаны писали глубину НАД горизонтом (faceAbove) или
   * ПОД ним (faceBelow), 1 — да (SUMWOLF-325): срез базовых строк compares с
   * фоном только в таких столбцах — в остальных выше/ниже горизонта глубину
   * писали только фон, и срез безусловен (прежний быстрый путь). Флаг
   * консервативный: ставится по всему ряду грани, даже если часть строк
   * спана не писалась (den ≤ 0) — лишняя строка сравнится с фоном и останется
   * фоном. Сбрасывается на кадр вместе с depthTouched.
   */
  private readonly faceAbove: Uint8Array;
  private readonly faceBelow: Uint8Array;
  /** Числа текущего сегмента: вход, выход, плоскость двери (undefined — нет). */
  private cellT = Number.NaN;
  private cellExit = Number.NaN;
  private cellDoorT: number | undefined = undefined;
  /**
   * Номинальные высоты текущей клетки (floorAt / ceilAt, Единицы высоты —
   * Smi): traceColumn спрашивает мир один раз на клетку (карта с высотами) и
   * читает их сам (решение о рисовании, срез/возврат плоскости) и cell — без
   * второго вопроса к миру (SUMWOLF-327). На плоской карте не пишутся: cell
   * их не читает (hasHeights).
   */
  private cellFloor = 0;
  private cellCeil = HEIGHT_UNITS_PER_CELL;

  constructor(width: number, focal: number, viewport: Viewport, missing: Texture) {
    this.width = width;
    this.focal = focal;
    this.viewport = viewport;
    this.horizon = viewport.y + viewport.height / 2;
    if (missing.width !== TEX_SIZE || missing.height !== TEX_SIZE) {
      throw new Error(`Заглушка-ошибка должна быть ${TEX_SIZE}×${TEX_SIZE}`);
    }
    this.missing = prepareWallTexture(missing);
    this.depth = new Float32Array(width);
    // Столбцы вне вида лучей не получают: «стены нет», как у луча без попадания.
    this.depth.fill(Number.POSITIVE_INFINITY);
    this.cameraX = new Float64Array(width);
    // Центр пикселя: столбцы симметричны относительно направления взгляда.
    for (let col = 0; col < width; col++) this.cameraX[col] = (2 * (col + 0.5)) / width - 1;
    const rows = viewport.y + viewport.height;
    this.invCenter = new Float64Array(rows);
    this.invFar = new Float64Array(rows);
    this.rebuildInvRows();
    this.depthTouched = new Uint8Array(width);
    this.faceAbove = new Uint8Array(width);
    this.faceBelow = new Uint8Array(width);
    this.zones = {
      floor: new Int32Array(1),
      ceiling: new Int32Array(1),
      riser: new Int32Array(1).fill(NO_FACE_TEXTURE),
      soffit: new Int32Array(1).fill(NO_FACE_TEXTURE),
      floorSheet: [null],
      ceilingSheet: [null],
    };
  }

  /**
   * Сдвиг горизонта Наклоном взгляда, px (ADR-0010 §Е.1): сборщик кадра считает
   * horizonShiftPx = focal · pitch / 256 (PITCH_UNITS_PER_SLOPE) и подаёт сюда
   * на каждом кадре. Горизонт — одна координата: поле horizon получает
   * середина вида + сдвиг, все проекции читают его без отдельного слагаемого;
   * построчные таблицы invCenter / invFar (дистанции строк сегментов)
   * пересобираются только при реальном изменении, а кеш строк сегментов
   * стареет эпохой и пересчитывается на месте по запросу (SUMWOLF-373).
   * Сдвиг 0 (нет Наклона) с нулевым сдвигом ничего не перестраивает — кадр
   * бит в бит прежний.
   */
  setHorizonShift(px: number): void {
    if (px === this.horizonShift) return;
    this.horizonShift = px;
    this.horizon = this.viewport.y + this.viewport.height / 2 + px;
    this.rebuildInvRows();
    this.segmentEpoch++; // строки сегментов зависят от горизонта: старые — на месте по запросу
  }

  /** Обратные сдвиги строк от (сдвинутого) горизонта — конструктор и setHorizonShift. */
  private rebuildInvRows(): void {
    const horizon = this.horizon;
    const rows = this.viewport.y + this.viewport.height;
    for (let y = this.viewport.y; y < rows; y++) {
      const isCeiling = y + 0.5 < horizon;
      const center = Math.abs(y + 0.5 - horizon);
      const far = isCeiling ? horizon - (y + 1) : y - horizon;
      this.invCenter[y] = center > 0 ? 1 / center : Number.POSITIVE_INFINITY;
      this.invFar[y] = far > 0 ? 1 / far : Number.POSITIVE_INFINITY;
    }
  }

  /**
   * Базовая пара плоскостей стиля (цвета пола и потолка клетки вне зон) — для
   * сегментов и граней базовой пары. Задаёт сборщик при смене стиля (цвет
   * сегмента небазовой клетки — цвет ЕЁ зоны, затемнение — общее).
   */
  setStyle(style: RenderStyle): void {
    this.zones.floor[0] = toPixel(style.floor);
    this.zones.ceiling[0] = toPixel(style.ceiling);
    this.segmentEpoch++; // цвет базовой пары и затемнение: строки сегментов пересчитать
  }

  /**
   * Таблица пар по зонам заражения (ADR-0004 п. 22, ADR-0008 п. 17): цвета
   * пола/потолка зоны и материалы ВЕРТИКАЛЬНЫХ граней высоты — подступёнок
   * (riser) и низ перемычки (soffit), id текстур стен. Задаётся при создании;
   * негодный id — заглушка-ошибка при рисовании, как у всякой стены.
   */
  setZoneStyles(styles: readonly ZonePlaneStyle[]): void {
    const pairs = styles.length + 1;
    this.zones.floor = new Int32Array(pairs);
    this.zones.ceiling = new Int32Array(pairs);
    this.zones.riser = new Int32Array(pairs).fill(NO_FACE_TEXTURE);
    this.zones.soffit = new Int32Array(pairs).fill(NO_FACE_TEXTURE);
    const sheets: (WallTexture | null)[] = new Array(pairs).fill(null);
    const ceilSheets: (WallTexture | null)[] = new Array(pairs).fill(null);
    for (let i = 0; i < styles.length; i++) {
      const zone = styles[i]!;
      this.zones.floor[i + 1] = toPixel(zone.floor);
      this.zones.ceiling[i + 1] = toPixel(zone.ceiling);
      this.zones.riser[i + 1] = Number.isInteger(zone.riser) ? (zone.riser as number) : NO_FACE_TEXTURE;
      this.zones.soffit[i + 1] = Number.isInteger(zone.soffit) ? (zone.soffit as number) : NO_FACE_TEXTURE;
      sheets[i + 1] = zone.floorSheet ? prepareWallTexture(zone.floorSheet) : null;
      ceilSheets[i + 1] = zone.ceilingSheet ? prepareWallTexture(zone.ceilingSheet) : null;
    }
    this.zones.floorSheet = sheets;
    this.zones.ceilingSheet = ceilSheets;
    this.zonePairs = pairs;
    this.segmentEpoch++; // цвета и пары зон сменились: строки сегментов пересчитать
  }

  /** Текстуры стен и дверей по id; вместо отсутствующей — заглушка. */
  setTextures(textures: readonly Texture[]): void {
    const list: WallTexture[] = [];
    for (const texture of textures) {
      if (!texture) {
        list.push(this.missing);
        continue;
      }
      if (texture.width !== TEX_SIZE || texture.height !== TEX_SIZE) {
        throw new Error(`Текстура стены должна быть ${TEX_SIZE}×${TEX_SIZE}`);
      }
      list.push(prepareWallTexture(texture));
    }
    this.textures = list;
  }

  /**
   * Пульсация обрастания стен (wall-pulse.ts): кадры материалов по клетке и
   * тику кадра. Не задана — стены статичны. Кадры собираются из таблицы
   * текстур тем, кто её передал (WallPulse.bake).
   */
  setPulse(pulse: WallPulse | undefined): void {
    this.pulse = pulse ?? null;
    this.pulse?.setReducedMotion(this.reducedMotion);
  }

  /**
   * Reduced motion (DESIGN.md §5.5) для того, что рисуют стены: пульсация
   * обрастания останавливается — каждая клетка показывает кадр покоя.
   */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.pulse?.setReducedMotion(reduced);
  }

  /** z-буфер последнего кадра: дистанция до стены по столбцам. */
  get zBuffer(): Float32Array {
    return this.depth;
  }

  /** Столбцы последнего кадра, где колонки писали по-пиксельную глубину (1 — да). */
  get depthColumns(): Uint8Array {
    return this.depthTouched;
  }

  /**
   * @param tick номер тика снапшота — время показа пульсации обрастания; не
   *        задан (NO_FRAME_TICK) — стены статичны: кадр покоя, как без пульсации
   * @param pixelDepth по-пиксельная глубина кадра (ADR-0008 п. 16, Float32Array
   *        width × height, фон заполняет planes.ts): задан — грани и сегменты
   *        пишут свою дистанцию в свои строки; не задан — глубина не пишется
   *        (z-буфер столбца — по-прежнему)
   * @param baseDepth фоновая глубина строк базовой плоскости (planes.ts
   *        backgroundDepth — те же массивы, что фон пишет в pixelDepth на
   *        картах с высотами): срез базовых строк (cutBaseDepth) стирает
   *        только строки, где глубина ещё фоновая (SUMWOLF-325), возврат на
   *        плоскость (resumeBaseDepth) пишет её же в ещё-срезанные строки
   *        (SUMWOLF-327). Не задан — срез ведёт себя по-прежнему
   *        (безусловно и необратимо), как у вызовов без по-пиксельной глубины
   */
  draw(
    frame: FrameBuffer,
    world: EngineWorld,
    camera: Camera,
    shading: DistanceShading,
    tick: number = NO_FRAME_TICK,
    pixelDepth?: Float32Array,
    baseDepth?: { floor: Float64Array; ceiling: Float64Array },
  ): void {
    // Времени нет — стены статичны: вопрос о кадре не задаётся даже для пульсирующих материалов.
    const pulse = tick >= 0 ? this.pulse : null;
    const depth = this.depth;
    const cameraX = this.cameraX;
    // Границы вида в кадре: столбцы ограничены ими, как прежде краями кадра
    // (ADR-0005). Горизонт — середина вида; проекция — от фокуса (focal),
    // оба читает traceColumn из полей.
    const colStart = this.viewport.x;
    const colEnd = colStart + this.viewport.width;
    // Высоты (ADR-0008 п. 13): базовая пара — клетка камеры. Мир без методов
    // высот (фикстура смоуков до ADR-0008: только cellAt / doorAt) — плоская
    // карта: пол 0, потолок 16, клетка вне зон; на кадр — одна проверка.
    const camCellX = Math.floor(camera.x) | 0;
    const camCellY = Math.floor(camera.y) | 0;
    const hasHeights = typeof world.floorAt === 'function' && typeof world.ceilAt === 'function';
    const hasZones = typeof world.zoneAt === 'function';
    // РАМПЫ (ADR-0011 §В, SUMWOLF-314-Ф3): флаг один раз на кадр — карта без
    // рамп идёт прежним горячим путём побайтно (каждая клетка не платит вопрос
    // непрерывной высоты). Базовая плоскость вида — пол ПОД КАМЕРОЙ (глаз стоит
    // на непрерывном поле, сборщик), не «от»-высота клетки: на рампе это разные
    // числа, и строки фона считаются от непрерывного пола.
    const hasRamps = hasHeights && typeof world.hasRamps === 'function' && world.hasRamps() === true;
    let camFloor = hasHeights ? world.floorAt(camCellX, camCellY) : 0;
    if (hasRamps) {
      // Пол ПОД КАМЕРОЙ — непрерывный: точка камеры — записью, без double в аргументах.
      this.point.x = camera.x;
      this.point.y = camera.y;
      askFloorHeight(world, this.point);
      camFloor = this.point.height;
    }
    const camCeil = hasHeights ? world.ceilAt(camCellX, camCellY) : HEIGHT_UNITS_PER_CELL;
    const pdepth = pixelDepth ?? null;
    this.shadingValue = shading;
    this.eyeUnits = Math.round(camera.z * HEIGHT_UNITS_PER_CELL);
    // На кадр — в полях: столбцы, клетки и срез плоскости читают их без бокса.
    this.camFloorUnits = camFloor;
    this.camCeilUnits = camCeil;
    // Кеш фоновой глубины строк (SUMWOLF-325): срез базовых строк стирает
    // только строки, где глубина ещё фоновая; та же запись, что в буфере
    // (Float32Array сам округляет double из planes до Float32 — сравнение на
    // срезе точное). Пересборка — раз в кадр и только на картах с высотами
    // (строк вида — десятки, сравнение — без fround на каждой строке среза).
    if (pdepth !== null && baseDepth !== undefined && hasHeights) {
      const rows = this.viewport.y + this.viewport.height;
      let bgFloor = this.bgFloor32;
      let bgCeil = this.bgCeil32;
      if (bgFloor === null || bgCeil === null) {
        bgFloor = this.bgFloor32 = new Float32Array(rows);
        bgCeil = this.bgCeil32 = new Float32Array(rows);
      }
      const srcFloor = baseDepth.floor;
      const srcCeil = baseDepth.ceiling;
      for (let y = this.viewport.y; y < rows; y++) {
        bgFloor[y] = srcFloor[y] ?? Number.POSITIVE_INFINITY;
        bgCeil[y] = srcCeil[y] ?? Number.POSITIVE_INFINITY;
      }
    }
    // Начало луча — один раз на кадр: запись поля камеры в поле луча ПО
    // СТОЛБЦУ стоила V8 HeapNumber на столбец (замер Ф1, SUMWOLF-28).
    this.ray.x = camera.x;
    this.ray.y = camera.y;
    // Глубина вида ведёт ФОН (planes.draw): плоская карта — сброс в +Infinity
    // (делает Raycaster.render), карта с высотами — строки базовой плоскости
    // дистанцией строки; колонки только перезаписывают грани и сегменты.
    if (pdepth !== null) {
      this.depthTouched.fill(0, colStart, colEnd);
      this.faceAbove.fill(0, colStart, colEnd);
      this.faceBelow.fill(0, colStart, colEnd);
    }

    for (let col = colStart; col < colEnd; col++) {
      // cameraX столбца — в поле: double через границу вызова не идёт (SUMWOLF-28).
      // Чтение без «?? 0»: слияние double таблицы с Smi 0 давало бы Tagged-фи и
      // боксирование на каждом столбце (SUMWOLF-28); столбец всегда внутри вида.
      this.columnX = cameraX[col]!;
      this.columnCol = col;
      this.traceColumn(world, frame, camera, shading, pulse, tick, pdepth, hasHeights, hasZones, hasRamps);
      depth[col] = this.columnDepth;
    }
  }

  /**
   * Один столбец (ADR-0008 п. 11–14): пошаговый обход RayWalk от камеры до
   * закрытия столбца с границами открытого вида. Сам цикл мал (walk.next →
   * cell), работа клетки — метод cell: большое тело цикла в методе с другим
   * циклом V8 компилирует через OSR и выходит из него деоптимизацией («exit
   * from OSR'd inner loop», «prepare for OSR») — по материализации кадра с
   * HeapNumber на каждый double, тысячи аллокаций на кадр (замер Ф1, SUMWOLF-28).
   *
   * Аргументы — только Smi и объекты; cameraX столбца — поле columnX, результат
   * (дистанция первой стены/двери для z-буфера) — поле columnDepth.
   */
  private traceColumn(
    world: EngineWorld,
    frame: FrameBuffer,
    camera: Camera,
    shading: DistanceShading,
    pulse: WallPulse | null,
    tick: number,
    pdepth: Float32Array | null,
    hasHeights: boolean,
    hasZones: boolean,
    hasRamps: boolean,
  ): void {
    const ray = this.ray;
    const walk = this.walk;
    // Пол и потолок камеры — поля кадра (без double в аргументах, SUMWOLF-373).
    const camFloor = this.camFloorUnits;
    const camCeil = this.camCeilUnits;
    const rowStart = this.viewport.y;
    const rowEnd = rowStart + this.viewport.height;
    // Направление луча столбца — в записи: dir + plane · cameraX (начало —
    // из кадра, draw).
    ray.dx = camera.dirX + camera.planeX * this.columnX;
    ray.dy = camera.dirY + camera.planeY * this.columnX;
    walk.start(world, ray);
    // Состояние столбца — в полях (см. cell): границы открытого вида ЛЕНИВЫЕ
    // (ADR-0008 п. 14): числа-края clipTop (верх, max) и clipBottom (низ, min),
    // px, помнят только ГРАНИ (подступёнок, низ перемычки) и старт; край пола и
    // потолка предыдущей клетки на дистанции входа считается по требованию — на
    // грани или сегменте, где он равен дальней границе предыдущей клетки бит в
    // бит (выход = вход следующей), поэтому шаг пустой базовой клетки не считает
    // ни одного double, а целые границы ceilClip / floorClip (строки
    // [ceilClip, floorClip) открыты) обновляются только гранями. На плоской
    // карте — ни грани, ни сегмента: столбец тот же, что до высот.
    this.zmin = Infinity;
    this.clipTop = -Infinity;
    this.clipBottom = Infinity;
    this.ceilClip = rowStart;
    this.floorClip = rowEnd;
    let prevFloor = camFloor;
    let prevCeil = camCeil;
    let first = true;
    // Луч ЗА пределами базовой плоскости (SUMWOLF-327): пол/потолок текущей
    // рисующей клетки отличается от базового — глубина базовых строк за этой
    // клеткой срезана. Ложится у первой клетки с другой высотой и СНИМАЕТСЯ,
    // когда высота возобновляется (клетка за перепадом снова на высоте камеры):
    // срез обратим, иначе возобновившийся пол терял фоновую глубину до конца
    // столбца (Краков: настил за рампой — спрайт сквозь пол).
    let floorAway = false;
    let ceilAway = false;

    // Шаг пустой базовой клетки — здесь, без вызова: луч, стена, высота и
    // полотно двери; клетка, которая рисует (стена, дверь, грань, небазовая
    // плоскость), уходит в cell с состоянием столбца в полях. Плоская карта
    // не зовёт cell ни разу — тот же путь, что до высот (SUMWOLF-28).
    for (;;) {
      const seg = walk.next();
      if (seg === null) break;
      const cellX = seg.cellX;
      const cellY = seg.cellY;
      const texture = first ? 0 : world.cellAt(cellX, cellY);
      // Номинальные высоты клетки (floorAt / ceilAt) — один вопрос к миру на
      // клетку: их читают решение о рисовании, срез/возврат плоскости (ниже) и
      // cell (поля cellFloor / cellCeil — Smi, без бокса, SUMWOLF-28) вместо
      // второго вопроса к миру внутри cell.
      let cellFloor = 0;
      let cellCeil = HEIGHT_UNITS_PER_CELL;
      if (hasHeights) {
        cellFloor = world.floorAt(cellX, cellY);
        cellCeil = world.ceilAt(cellX, cellY);
        this.cellFloor = cellFloor;
        this.cellCeil = cellCeil;
      }
      // РЕШЕНИЕ О РИСОВАНИИ клетки (draws) — одно, до среза/возврата плоскости
      // и до развилки «пустая — дальше, рисующая — в cell». Стена и полотно
      // двери рисуют всегда; пустая клетка с высотами — если её пол или потолок
      // не базовые, пол меняется внутри клетки (рампа) или к предыдущей есть
      // грань перепада. Пол клетки: с рампами — непрерывная высота на ВХОДЕ и
      // ВЫХОДЕ сегмента (рамповая клетка с hOut ≠ floorH рисует спан, даже если
      // оба конца на базовой высоте); без рамп — прежнее чтение floorAt, бит в
      // бит.
      let floorH = cellFloor;
      let hOut = floorH;
      let draws = texture !== 0 || seg.doorPlane !== undefined;
      if (!draws && hasHeights) {
        if (hasRamps) {
          // Выборка внутрь клетки (RAY_SAMPLE_EPS, SUMWOLF-323): точка входа
          // на границе по −оси читала оставленную клетку — фальшивые спаны и
          // пропавшие подступёнки (см. константу). УЗКИЙ СЕГМЕНТ (SUMWOLF-325,
          // хвост 323): при спане короче 2·eps ОБЕ выборки выпадают из клетки
          // (вход — в следующую, выход — в предыдущую) и портят prevFloor
          // следующей клетки; кламм к половине спана держит обе в середине
          // своей клетки. Спаны ≥ 2·eps — те же выборки бит в бит.
          const eps = Math.min(RAY_SAMPLE_EPS, (seg.exit - seg.enter) / 2);
          this.point.x = ray.x + (seg.enter + eps) * ray.dx;
          this.point.y = ray.y + (seg.enter + eps) * ray.dy;
          askFloorHeight(world, this.point);
          floorH = this.point.height;
          this.point.x = ray.x + (seg.exit - eps) * ray.dx;
          this.point.y = ray.y + (seg.exit - eps) * ray.dy;
          askFloorHeight(world, this.point);
          hOut = this.point.height;
        }
        draws = floorH !== camFloor || cellCeil !== camCeil || hOut !== floorH || (!first && (floorH > prevFloor || cellCeil < prevCeil));
      }
      // СРЕЗ / ВОЗВРАТ БАЗОВОЙ ПЛОСКОСТИ — один блок на пустую и рисующую
      // клетку, сразу после решения draws (SUMWOLF-336: до — две копии, пустая
      // судила по непрерывному полу входа, рисующая — по номиналу клетки).
      // Базовые строки глубины за концом базовой плоскости — в +Infinity: фон
      // заполнил их дистанцией своей строки, но за первой клеткой с другой
      // высотой этой плоскости нет (яма, зал под балконом), и спрайт на нижнем
      // полу не должен ею закрываться. Уход с плоскости — РИСУЮЩАЯ клетка с
      // номиналом (floorAt / ceilAt) не базовым; срез бежит до граней и
      // сегментов этой клетки: они впишут свою глубину. Только на картах с
      // высотами.
      // ОБРАТИМОСТЬ (SUMWOLF-327): возврат — клетка на базовой высоте при луче,
      // который был за перепадом; он возвращает ещё-срезанные строки (до граней
      // и сегментов: написанное ближе не трогается), и срез ложится снова у
      // следующего перепада. ПУСТАЯ клетка — всегда возврат, и без сравнения с
      // номиналом: её непрерывный пол на входе равен базовому по самому
      // решению draws, потолок — тоже, даже когда спуск не рисует грани
      // (задник). Номинал клетки на рампе может отличаться от базового (камера
      // стоит на рампе, луч поперёк её оси) — срез по номиналу резал бы базовый
      // пол, который реально под лучом. Флаг снимается только при ФАКТИЧЕСКОМ
      // возврате (ответ resumeBaseDepth): без данных фона возврат невозможен,
      // и второй уход тогда не режет — срез остаётся одним на столбец, как до
      // 327. Условие «draws или флаг» — пустая клетка без среза не пишет поле.
      if (hasHeights && pdepth !== null && (draws || floorAway || ceilAway)) {
        this.planeT = seg.enter;
        if (draws && cellFloor !== camFloor) {
          if (!floorAway) {
            floorAway = true;
            this.cutBaseDepth(true, pdepth);
          }
        } else if (floorAway && this.resumeBaseDepth(true, pdepth)) floorAway = false;
        if (draws && cellCeil !== camCeil) {
          if (!ceilAway) {
            ceilAway = true;
            this.cutBaseDepth(false, pdepth);
          }
        } else if (ceilAway && this.resumeBaseDepth(false, pdepth)) ceilAway = false;
      }
      // Пустая клетка — без вызова cell; пол на выходе — вход следующей (у рампы
      // это непрерывная высота дальнего края, у плоской — та же floorH бит в
      // бит).
      if (!draws) {
        prevFloor = floorH;
        prevCeil = cellCeil;
        first = false;
        continue;
      }
      // Числа сегмента и состояние столбца — в полях: double через границу
      // вызова не идёт (SUMWOLF-28).
      this.cellT = seg.enter;
      this.cellExit = seg.exit;
      this.cellDoorT = seg.doorPlane;
      this.prevFloor = prevFloor;
      this.prevCeil = prevCeil;
      this.cellFirst = first;
      if (this.cell(cellX, cellY, seg.side, world, frame, camera, shading, pulse, tick, pdepth, hasHeights, hasZones, hasRamps)) break;
      prevFloor = this.prevFloor;
      prevCeil = this.prevCeil;
      first = this.cellFirst;
    }
    this.columnDepth = this.zmin;
  }

  /**
   * Срезать глубину базовых строк столбца за концом базовой плоскости:
   * пол камеры заканчивается на дистанции t (первая клетка с другим полом),
   * значит строки между горизонтом и yScreen(пол, t) этой плоскости не
   * принадлежат — +Infinity (потолок — симметрично: строки от yScreen(потолок,
   * t) до горизонта). Пишет только строки вида текущего столбца.
   *
   * СТИРАЕТСЯ ТОЛЬКО ЕЩЁ-ФОН (SUMWOLF-325, «структуры насквозь, враг висит в
   * воздухе» с прода): срез бежит по столбцу у ПЕРВОЙ клетки с другой
   * высотой — ПОЗАЖЕ ближних граней и спанов той же высоты (подступёнок у
   * кромки, подъём рампы). Их глубина в строках среза — настоящая геометрия:
   * спрайт за кромкой обязан скрываться гранью, и безусловная запись +Infinity
   * открывала его поверх структуры. Строка стирается, только если её глубина
   * совпадает с фоновой записью этой строки (bgFloor32/bgCeil32 — та же
   * запись, что planes.put в буфер); фон (planes.draw) уже написал кадр, и
   * колонки этого столбца шли до среза — совпадение бит в бит.
   *
   * ОБРАТИМ (SUMWOLF-327): срез ложится на каждом уходе с плоскости, а
   * возврат на неё (resumeBaseDepth) возвращает строкам их фоновую глубину —
   * срез одного столбца не «один раз навсегда».
   */
  private cutBaseDepth(floor: boolean, pdepth: Float32Array): void {
    const t = this.planeT; // дистанция среза — в поле: double не идёт через границу вызова (SUMWOLF-373)
    const baseUnits = floor ? this.camFloorUnits : this.camCeilUnits;
    const horizon = this.horizon | 0;
    const y =
      Math.ceil(this.horizon + (this.focal * (this.eyeUnits / HEIGHT_UNITS_PER_CELL - baseUnits / HEIGHT_UNITS_PER_CELL)) / Math.max(t, MIN_WALL_DIST)) | 0;
    const rowStart = this.viewport.y;
    const rowEnd = rowStart + this.viewport.height;
    const width = this.width;
    const col = this.columnCol;
    const bg = floor ? this.bgFloor32 : this.bgCeil32;
    // Точный путь — по двум условиям (SUMWOLF-28): в столбце без граней
    // над/под горизонтом глубину в диапазоне среза писал только фон — прежний
    // безусловный быстрый путь; столбец с гранями, но без данных фона
    // (draw без baseDepth) — тоже безусловный, как до 325. Осталось —
    // построчное сравнение с фоном.
    const careful = (floor ? this.faceBelow[col] : this.faceAbove[col]) !== 0 && bg !== null;
    if (floor) {
      const from = Math.max(rowStart, horizon);
      const end = Math.min(rowEnd, y);
      if (!careful) {
        for (let r = from; r < end; r++) pdepth[r * width + col] = Number.POSITIVE_INFINITY;
      } else {
        const bgRows = bg as Float32Array;
        for (let r = from; r < end; r++) {
          const at = r * width + col;
          if (pdepth[at] === bgRows[r]) pdepth[at] = Number.POSITIVE_INFINITY;
        }
      }
    } else {
      const from = Math.max(rowStart, y);
      const end = Math.min(rowEnd, horizon);
      if (!careful) {
        for (let r = from; r < end; r++) pdepth[r * width + col] = Number.POSITIVE_INFINITY;
      } else {
        const bgRows = bg as Float32Array;
        for (let r = from; r < end; r++) {
          const at = r * width + col;
          if (pdepth[at] === bgRows[r]) pdepth[at] = Number.POSITIVE_INFINITY;
        }
      }
    }
  }

  /**
   * Вернуть глубину базовых строк столбца, когда базовая плоскость
   * ВОЗОБНОВЛЯЕТСЯ на дистанции t (клетка за перепадом снова на высоте
   * камеры — SUMWOLF-327, «срез необратим»): строки, которые срез оставил
   * в +Infinity (пол — от горизонта до yScreen(пол, t), потолок — симметрично),
   * снова видят базовую плоскость — их владелец она, и глубина строки — её
   * фоновая запись (bgFloor32/bgCeil32), та же, что писал фон.
   *
   * ВОЗВРАЩАЮТСЯ ТОЛЬКО ЕЩЁ-СРЕЗАННЫЕ СТРОКИ — до граней и сегментов: строка
   * с конечной глубиной принадлежит написавшей её ближней геометрии (подступёнок
   * кромки, сегмент, стена — SUMWOLF-325/326), возврат её не трогает. Кадр
   * фон уже нарисовал: меняется только глубина.
   *
   * Отвечает true — возврат состоялся (данные фона есть); false — данных фона
   * нет (draw без baseDepth): возврат невозможен, срез остаётся прежним,
   * необратимым, и вызывающий флаг «за пределами плоскости» НЕ снимает — иначе
   * второй уход резал бы безусловно поверх граней первого перепада.
   */
  private resumeBaseDepth(floor: boolean, pdepth: Float32Array): boolean {
    const t = this.planeT; // дистанция возврата — в поле, как у среза (SUMWOLF-373)
    const baseUnits = floor ? this.camFloorUnits : this.camCeilUnits; // на рампе пол — double
    const bg = floor ? this.bgFloor32 : this.bgCeil32;
    if (bg === null) return false;
    const horizon = this.horizon | 0;
    const y =
      Math.ceil(this.horizon + (this.focal * (this.eyeUnits / HEIGHT_UNITS_PER_CELL - baseUnits / HEIGHT_UNITS_PER_CELL)) / Math.max(t, MIN_WALL_DIST)) | 0;
    const rowStart = this.viewport.y;
    const rowEnd = rowStart + this.viewport.height;
    const width = this.width;
    const col = this.columnCol;
    // Диапазон — тот же, что у среза (cutBaseDepth) на той же дистанции:
    // возврат в точности отменяет срез, строка в строку.
    const from = floor ? Math.max(rowStart, horizon) : Math.max(rowStart, y);
    const end = floor ? Math.min(rowEnd, y) : Math.min(rowEnd, horizon);
    const inf = Number.POSITIVE_INFINITY;
    for (let r = from; r < end; r++) {
      const at = r * width + col;
      if (pdepth[at] === inf) pdepth[at] = bg[r] ?? inf;
    }
    return true;
  }

  /**
   * Одна клетка обхода столбца (ADR-0008 п. 14) — отдельный метод: тело цикла
   * обхода мало (walk.next → cell), поэтому V8 не входит в цикл через OSR и не
   * выходит из него деоптимизацией («prepare for OSR» / «exit from OSR'd inner
   * loop» — по материализации кадра с HeapNumber на каждый double, тысячи
   * аллокаций на кадр; замер Ф1, SUMWOLF-28). Состояние столбца — в полях
   * (zmin, clipTop, clipBottom, ceilClip, floorClip, prevFloor, prevCeil,
   * cellFirst); аргументы — Smi и объекты.
   *
   * Возвращает true — столбец закрыт (стена, дверь, сходение границ).
   */
  private cell(
    cellX: number,
    cellY: number,
    side: 0 | 1,
    world: EngineWorld,
    frame: FrameBuffer,
    camera: Camera,
    shading: DistanceShading,
    pulse: WallPulse | null,
    tick: number,
    pdepth: Float32Array | null,
    hasHeights: boolean,
    hasZones: boolean,
    hasRamps: boolean,
  ): boolean {
    // Только то, что нужно пустой базовой клетке (плоская карта — тот же путь,
    // что до высот); таблицы сегментов читаются в самих сегментах.
    const buf = frame.pixels;
    const width = this.width;
    const hit = this.hit;
    const ray = this.ray;
    const horizon = this.horizon;
    const focal = this.focal;
    const rowStart = this.viewport.y;
    const rowEnd = rowStart + this.viewport.height;
    const eyeZ = camera.z;
    const textures = this.textures;
    const missing = this.missing;
    const tIn = this.cellT;
    const tPlane = this.cellDoorT;
    // Пол и потолок камеры — поля кадра (как в traceColumn, SUMWOLF-373).
    const camFloor = this.camFloorUnits;
    const camCeil = this.camCeilUnits;
    const dist = Math.max(tIn, MIN_WALL_DIST);
    // Высоты клетки (стена — всегда 0/16; у стартовой клетки луч начинается
    // внутри, стену в ней не проверяем — как прежний traceRay).
    // РАМПА (ADR-0011 §В.1, SUMWOLF-314-Ф3): пол клетки — непрерывная высота
    // НА ВХОДЕ (askFloorHeight в точке входа луча; без рамп — то же floorAt бит
    // в бит); hOut — высота на ВЫХОДЕ: рамповая клетка (hOut ≠ floorH) рисует
    // пер-колоночный СПАН поверхности вместо плоского сегмента. Все решения
    // клетки (подступёнок, «не базовый», открытый вид) — от высоты ВХОДА:
    // перепад внутри клетки несёт сам спан.
    let floorH = hasHeights ? this.cellFloor : 0;
    let hOut = floorH;
    let rampAxis = 0;
    if (hasRamps) {
      // Выборка внутрь клетки (RAY_SAMPLE_EPS, SUMWOLF-323): точка входа на
      // границе по −оси читала оставленную клетку (см. константу). Узкий
      // сегмент — кламм к половине спана, как в traceColumn (SUMWOLF-325).
      const eps = Math.min(RAY_SAMPLE_EPS, (this.cellExit - tIn) / 2);
      this.point.x = ray.x + (tIn + eps) * ray.dx;
      this.point.y = ray.y + (tIn + eps) * ray.dy;
      askFloorHeight(world, this.point);
      floorH = this.point.height;
      this.point.x = ray.x + (this.cellExit - eps) * ray.dx;
      this.point.y = ray.y + (this.cellExit - eps) * ray.dy;
      askFloorHeight(world, this.point);
      hOut = this.point.height;
    }
    if (hasRamps) rampAxis = world.rampAxisAt?.(cellX, cellY) ?? 0;
    const ceilH = hasHeights ? this.cellCeil : HEIGHT_UNITS_PER_CELL;
    // Стена: любая непустая ячейка — луч вошёл в неё через грань (стартовую
    // не проверяем). Id текстуры может быть негодным: стена от этого не
    // исчезает, в кадр она попадает заглушкой-ошибкой.
    const texture = this.cellFirst ? 0 : world.cellAt(cellX, cellY);
    // Края открытого вида на ДИСТАНЦИИ ВХОДА (пол и потолок предыдущей
    // клетки на dist — та же точка, что её дальняя граница): считаются
    // только когда шаг рисует — стена, грань, небазовый сегмент или полотно
    // двери. Пустая базовая клетка не считает ни одного double (SUMWOLF-28).
    let topEdge = 0;
    let bottomEdge = 0;
    if (texture !== 0 || tPlane !== undefined || floorH !== camFloor || ceilH !== camCeil || hOut !== floorH || (!this.cellFirst && (floorH > this.prevFloor || ceilH < this.prevCeil))) {
      topEdge = horizon + (focal * (eyeZ - this.prevCeil / HEIGHT_UNITS_PER_CELL)) / dist;
      bottomEdge = horizon + (focal * (eyeZ - this.prevFloor / HEIGHT_UNITS_PER_CELL)) / dist;
      // Края открытого вида монотонны: граница клетки входа — тоже грань,
      // даже когда клетка «пустая» (ленивая схема не заменяет, а дополняет):
      // иначе при подъёме потолка clipTop брал край ВЫСОКОГО потолка и дальние
      // сегменты рисовали поверх низкого потолка камеры над проёмом; симметрично
      // при спуске пола кромка приподнятого пола терялась (SUMWOLF-247, гейт Ф1).
      if (topEdge > this.clipTop) this.clipTop = topEdge;
      if (bottomEdge < this.clipBottom) this.clipBottom = bottomEdge;
    }

    if (!this.cellFirst) {
      if (texture !== 0) {
        // Грань от пола до потолка клетки ВХОДА (ADR-0008 п. 14) на дистанции входа.
        const w = side === 0 ? ray.y + tIn * ray.dy : ray.x + tIn * ray.dx;
        const u = w - Math.floor(w);
        const flip = side === 0 ? ray.dx < 0 : ray.dy > 0;
        hit.dist = tIn;
        hit.side = side;
        hit.cellX = cellX;
        hit.cellY = cellY;
        hit.texture = texture;
        hit.isDoor = false;
        hit.along = flip ? 1 - u : u;
        // Проекция: верх — потолок клетки входа, низ — её пол (на плоской
        // карте это прежние horizon − lineHeight / 2 и top + lineHeight).
        const top = horizon + (focal * (eyeZ - this.prevCeil / HEIGHT_UNITS_PER_CELL)) / dist;
        const lineHeight = (focal * ((this.prevCeil - this.prevFloor) / HEIGHT_UNITS_PER_CELL)) / dist;
        // Текстура по id; негодный id (нецелое, строка) и отсутствующий слот —
        // заглушка-ошибка: ячейка остаётся стеной, но рисуется «сбоем», не игрой.
        const tex = Number.isInteger(texture) ? (textures[texture] ?? missing) : missing;
        // Кадр материала — по клетке и тику (пульсация обрастания); материал вне
        // пульсации и дверь остаются при своей текстуре.
        const pulseFrame = pulse !== null ? pulse.frame(texture, cellX, cellY, tick) : undefined;
        const texels = pulseFrame !== undefined ? pulseFrame.pixels : tex.pixels;
        const brightMask = pulseFrame !== undefined ? (pulseFrame.fullbright ?? null) : tex.bright;
        // Тексел вдоль грани — в пределах текстуры с обеих сторон: along ∈ [0, 1],
        // но чтение вне массива недопустимо ни при каких данных (см. texY ниже).
        const texX = Math.min(TEX_SIZE - 1, Math.max(0, (hit.along * TEX_SIZE) | 0));
        // Затемнение колонки: дистанция и боковая тень (грань N/S темнее). «| 0» —
        // фактор идёт аргументом в blitFace: как Number он боксился бы в HeapNumber
        // на каждой грани (замер Ф1, SUMWOLF-28); Smi — без аллокации.
        const factor = shading.wallFactorAt(hit, side) | 0;
        // Открытый вид на дистанции входа: верх — не выше края потолка
        // предыдущей клетки и более ранних граней, низ — не ниже края пола.
        const openTop = this.clipTop > top ? this.clipTop : top;
        const openBottom = this.clipBottom < bottomEdge ? this.clipBottom : bottomEdge;
        let ceilNow = Math.ceil(openTop) | 0;
        let floorNow = Math.ceil(openBottom) | 0;
        if (ceilNow < this.ceilClip) ceilNow = this.ceilClip;
        if (floorNow > this.floorClip) floorNow = this.floorClip;
        if (ceilNow >= floorNow)  // столбец уже закрыт ближней геометрией
        return true;
        // Строки колонки: как до высот — floor(top)…ceil(top + lineHeight)
        // (частичная верхняя строка остаётся за стеной), но не выше открытого
        // вида, когда его край ниже верха грани, и не ниже открытого низа.
        let y0 = Math.floor(top) | 0;
        if (openTop > top) y0 = ceilNow;
        if (y0 < rowStart) y0 = rowStart;
        let y1 = Math.ceil(top + lineHeight);
        if (y1 > floorNow) y1 = floorNow;
        if (y1 > rowEnd) y1 = rowEnd;
        this.faceTop = top;
        this.faceStep = TEX_SIZE / lineHeight;
        this.faceDist = tIn;
        // ГЛУБИНА СТЕНЫ В БУФЕРЕ (SUMWOLF-326, «вижу сквозь преграду» с прода):
        // по-пиксельная глубина обязана быть КОМПЛЕКТНОЙ. Столбцовый тест спрайта
        // сравнивает его глубину с ПЕРВОЙ стеной столбца, и за проёмом (открытая
        // дверь, окно, низкая структура) первая стена — дальняя: спрайт ЗА ближней
        // стеной за таким проёмом тест столбца проходит, и без записи глубины
        // здесь он читал в строках стены ФОН (дистанцию строки базовой плоскости,
        // часто дальше спрайта) — рисовал текселы поверх стены. Стена — такой же
        // окклюдер, как грани высоты: пишет свою дистанцию в свои строки. На
        // плоской карте — как прежде, без записи: там один столбцовый тест точен
        // (первая стена закрывает всё за ней), кадр побитно прежний.
        this.blitFace(buf, hasHeights ? pdepth : null, width, this.columnCol, y0, y1 | 0, texX, texels, brightMask, factor);
        this.zmin = tIn;
        return true;

      }

      // Клетка с гранью или небазовой плоскостью — только тогда считает
      // открытый вид на входе (общий для грани и сегментов клетки); пустая
      // базовая клетка ничего не рисует и ничего не спрашивает. Рамповая клетка
      // (hOut ≠ floorH) рисует спан даже между концами базовой высоты.
      const draws = floorH > this.prevFloor || ceilH < this.prevCeil || floorH !== camFloor || ceilH !== camCeil || hOut !== floorH;
      let pair = 0;
      let ceilNow = rowStart;
      let floorNow = rowEnd;
      if (draws) {
        const pairRaw = hasZones ? world.zoneAt(cellX, cellY) : 0;
        pair = pairRaw > 0 && pairRaw < this.zonePairs ? pairRaw | 0 : 0;
        const openTop = this.clipTop > topEdge ? this.clipTop : topEdge;
        const openBottom = this.clipBottom < bottomEdge ? this.clipBottom : bottomEdge;
        ceilNow = Math.ceil(openTop) | 0;
        floorNow = Math.ceil(openBottom) | 0;
        if (ceilNow < this.ceilClip) ceilNow = this.ceilClip;
        if (floorNow > this.floorClip) floorNow = this.floorClip;
        // floorClip ≤ ceilClip — столбец закрыт, стоп (ADR-0008 п. 14).
        if (ceilNow >= floorNow) return true;
      }

      if (floorH > this.prevFloor) {
        // Подступёнок: пол клетки выше пола предыдущей. Грань [yF, край
        // предыдущего пола) материалом подступёнка ЭТОЙ клетки (пол выше —
        // зона её), глубина входа. Спуск — грань не рисуется (задник).
        const yF = horizon + (focal * (eyeZ - floorH / HEIGHT_UNITS_PER_CELL)) / dist;
        const facePx = (focal * ((floorH - this.prevFloor) / HEIGHT_UNITS_PER_CELL)) / dist;
        const yTop = Math.ceil(yF) | 0;
        const y0 = yTop > ceilNow ? yTop : ceilNow;
        if (y0 < floorNow) {
          const w = side === 0 ? ray.y + tIn * ray.dy : ray.x + tIn * ray.dx;
          const u = w - Math.floor(w);
          hit.dist = tIn;
          hit.side = side;
          hit.along = (side === 0 ? ray.dx < 0 : ray.dy > 0) ? 1 - u : u;
          const factor = shading.wallFactorAt(hit, side) | 0;
          const riserId = this.zones.riser[pair] ?? NO_FACE_TEXTURE;
          const sheet = this.zones.floorSheet[pair] ?? null;
          this.faceDist = tIn;
          this.depthTouched[this.columnCol] = 1;
          if (sheet !== null) {
            // ТОРЦЕ = ПРОДОЛЖЕНИЕ ЛИСТА ПОЛА ВЕРТИКАЛЬНО (SUMWOLF-313, DESIGN
            // v1.5.18 §2.5.3): материал — лист пола ВЕРХНЕЙ клетки (зона пары),
            // затенение — стены (дистанция и боковая тень, «грань N/S темнее»).
            // v по высоте мира: texY = (TEX_SIZE − 4·z) mod 64 — тексел = 1/4
            // Единицы, масштаб не зависит от высоты грани (лист не растягивается,
            // ступени одной высоты показывают одни и те же строки листа); u —
            // мировая координата вдоль грани, как у стен (hit.along).
            this.faceTop = yF;
            this.faceStep = (TEX_SIZE * dist) / focal;
            this.faceTexBase = TEX_SIZE - ((floorH * 4) & (TEX_SIZE - 1));
            this.blitSheetFace(buf, pdepth, width, this.columnCol, y0, floorNow, Math.min(TEX_SIZE - 1, Math.max(0, (hit.along * TEX_SIZE) | 0)), sheet.pixels, factor);
          } else if (riserId !== NO_FACE_TEXTURE) {
            const tex = textures[riserId] ?? missing;
            this.faceTop = yF;
            this.faceStep = TEX_SIZE / facePx;
            this.blitFace(buf, pdepth, width, this.columnCol, y0, floorNow, Math.min(TEX_SIZE - 1, Math.max(0, (hit.along * TEX_SIZE) | 0)), tex.pixels, tex.bright, factor);
          } else {
            this.solidFace(buf, pdepth, width, this.columnCol, y0, floorNow, this.zones.floor[pair] ?? 0, factor);
          }
        }
        // Открытый вид ниже верха подступёнка закрыт. ЗАКРЫТИЕ МОНОТОННО
        // (SUMWOLF-326): подступёнок закрывает строки, которые НАРИСОВАЛ, —
        // [y0, floorNow); строки ниже floorNow уже закрыты БЛИЖНЕЙ геометрией
        // (столбец у дальнего подступёнка может быть закрыт ещё до него —
        // ceilNow/floorNow отрицательны), и пустой диапазон рисования не вправе
        // их открыть: без min() дальний подступёнок ставил floorClip ВЫШЕ
        // ближнего закрытия, дальняя стена дорисовывала строки поверх ближней
        // грани и затирала её по-пиксельную глубину (спрайты сквозь балкон).
        this.clipBottom = Math.min(this.clipBottom, yF);
        const riserClip = yTop > ceilNow ? yTop : ceilNow;
        this.floorClip = riserClip < this.floorClip ? riserClip : this.floorClip;
        // Полная монотонность (SUMWOLF-326): floorClip хранит только ЯВНЫЕ
        // закрытия (грани и края сегментов), а ЛЕНИВЫЙ кандидат — кромка
        // предыдущей клетки на входе (clipBottom → floorNow; базовые клетки
        // её в клипы не пишут) — в нём не сохранён. Присваивание отбрасывало
        // его: пустой подступёнок (его верх ниже ленивого края — столбец уже
        // закрыт) поднимал floorNow, и сегмент пола той же клетки рисовал
        // поверх ближнего пола — в кадр и в глубину (Краков, пол вышки 32:
        // строки за кромкой несли 4,47 вместо 1,49). Берём минимум — окно
        // только сужается.
        floorNow = Math.min(floorNow, this.floorClip);
      }

      if (ceilH < this.prevCeil) {
        // Низ перемычки: потолок клетки ниже потолка предыдущей. Грань от
        // края предыдущего потолка до yC материалом soffit ЭТОЙ клетки
        // (потолок ниже — зона её), глубина входа; спуск — не рисуется.
        const yC = horizon + (focal * (eyeZ - ceilH / HEIGHT_UNITS_PER_CELL)) / dist;
        const facePx = (focal * ((this.prevCeil - ceilH) / HEIGHT_UNITS_PER_CELL)) / dist;
        const yBottom = Math.ceil(yC) | 0;
        const y1 = yBottom < floorNow ? yBottom : floorNow;
        if (ceilNow < y1) {
          const w = side === 0 ? ray.y + tIn * ray.dy : ray.x + tIn * ray.dx;
          const u = w - Math.floor(w);
          hit.dist = tIn;
          hit.side = side;
          hit.along = (side === 0 ? ray.dx < 0 : ray.dy > 0) ? 1 - u : u;
          const factor = shading.wallFactorAt(hit, side) | 0;
          const soffitId = this.zones.soffit[pair] ?? NO_FACE_TEXTURE;
          this.faceDist = tIn;
          this.depthTouched[this.columnCol] = 1;
          if (soffitId !== NO_FACE_TEXTURE) {
            const tex = textures[soffitId] ?? missing;
            this.faceTop = yC;
            this.faceStep = TEX_SIZE / facePx;
            this.blitFace(buf, pdepth, width, this.columnCol, ceilNow, y1, Math.min(TEX_SIZE - 1, Math.max(0, (hit.along * TEX_SIZE) | 0)), tex.pixels, tex.bright, factor);
          } else {
            this.solidFace(buf, pdepth, width, this.columnCol, ceilNow, y1, this.zones.ceiling[pair] ?? 0, factor);
          }
        }
        // Открытый вид выше низа перемычки закрыт (монотонно — см. подступёнок,
        // SUMWOLF-326): перемычка владеет нарисованными строками, пустой
        // диапазон рисования не открывает закрытое выше.
        this.clipTop = Math.max(this.clipTop, yC);
        const soffitClip = yBottom < floorNow ? yBottom : floorNow;
        this.ceilClip = soffitClip > this.ceilClip ? soffitClip : this.ceilClip;
        // Полная монотонность — зеркально подступёнку: ленивый край сверху
        // (clipTop → ceilNow) сохраняется, пустой низ перемычки окно не
        // расширяет.
        ceilNow = Math.max(ceilNow, this.ceilClip);
        if (this.ceilClip >= this.floorClip) return true;
      }

      if (floorH !== camFloor || ceilH !== camCeil || hOut !== floorH) {
        // Пол и потолок клетки, если они не базовые: сегмент от края
        // предыдущей плоскости до дальней границы клетки, цветом зоны
        // построчно (ADR-0008 п. 14). Края дальней границы — общие: на них
        // решается, закрылся ли столбец (пол сошёлся с потолком открытого вида).
        // Дальняя граница пола — hOut: у рампы это высота на выходе (спан
        // ниже), у плоской клетки — та же floorH бит в бит.
        const tOut = this.cellExit;
        const yFFar = horizon + (focal * (eyeZ - hOut / HEIGHT_UNITS_PER_CELL)) / tOut;
        const yCFar = horizon + (focal * (eyeZ - ceilH / HEIGHT_UNITS_PER_CELL)) / tOut;
        const floorTop = Math.ceil(yFFar) | 0;
        const ceilBottom = Math.ceil(yCFar) | 0;
        if (hOut !== floorH) {
          // РАМПА: пер-колоночный СПАН поверхности (ADR-0011 §В.1) — проекция
          // входа/выхода клетки через yScreen, поверхность между ними листом
          // зоны (uv §В.4: u вдоль оси рампы, v по высоте) или цветом зоны.
          // Плоский путь не тронут; столбец спан не закрывает (как сегмент).
          const hInC = floorH / HEIGHT_UNITS_PER_CELL;
          const hOutC = hOut / HEIGHT_UNITS_PER_CELL;
          const slope = (hOutC - hInC) / (tOut - tIn);
          const yNear = horizon + (focal * (eyeZ - hInC)) / dist;
          const yTop = Math.ceil(Math.min(yNear, yFFar)) | 0;
          const yBottom = Math.ceil(Math.max(yNear, yFFar)) | 0;
          const y0 = yTop > ceilNow ? yTop : ceilNow;
          const y1 = yBottom < floorNow ? yBottom : floorNow;
          if (y0 < y1) {
            const sheet = this.zones.floorSheet[pair] ?? null;
            const flatColor = this.zones.floor[pair] ?? 0;
            const denom = focal * slope;
            const numer = focal * (eyeZ - hInC + slope * tIn);
            if (pdepth !== null) {
              // Флаги среза базовых строк (SUMWOLF-325) — консервативно по
              // всему ряду спана: строки с den ≤ 0 не писались, но лишний
              // флаг лишь переводит строки среза на сравнение с фоном.
              const hRow = this.horizon | 0;
              if (y0 < hRow) this.faceAbove[this.columnCol] = 1;
              if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
            }
            const sample = this.sample;
            this.depthTouched[this.columnCol] = 1;
            let offset = y0 * width + this.columnCol;
            for (let y = y0; y < y1; y++) {
              // Параметр точки поверхности в строке: z(t) = hInC + slope·(t − tIn)
              // и y = horizon + focal·(eyeZ − z(t))/t ⇒ t линеен по строке.
              const shift = y + 0.5 - horizon;
              const den = shift + denom;
              // ВИДИМАЯ СТОРОНА (SUMWOLF-313-Ф, «провалился сквозь текстуру»
              // с прода): строка показывает поверхность, только если луч
              // столбца встречает наклон с ВИДИМОЙ (верхней) стороны —
              // den = focal·slope + shift > 0. Иначе (спуск от глаза, вид на
              // высокий край снизу) строка решается проекцией в точку,
              // до которой луч не дотягивается без пересечения грунта, — её
              // оставляют фону и геометрии ЗА клеткой. Подъём от глаза при
              // этом виден целиком (den > 0 даже над горизонтом — взгляд
              // вверх по склону не срезается).
              if (den <= 0) {
                offset += width;
                continue;
              }
              let t = den !== 0 ? numer / den : Number.POSITIVE_INFINITY;
              if (t < tIn) t = tIn;
              else if (t > tOut) t = tOut;
              sample.dist = t;
              const factor = shading.factorAt(sample) | 0;
              if (sheet !== null) {
                // uv §В.4: u — осевая координата рампы (мировая вдоль оси),
                // v — высота мира (тексел = 1/4 Единицы, как у торца 313).
                const wx = ray.x + t * ray.dx;
                const wy = ray.y + t * ray.dy;
                const axial = rampAxis === 2 ? wy : wx;
                const zUnits = (hInC + slope * (t - tIn)) * HEIGHT_UNITS_PER_CELL;
                const texU = ((axial * TEX_SIZE) | 0) & (TEX_SIZE - 1);
                const texV = (TEX_SIZE - (Math.floor(zUnits * 4) & (TEX_SIZE - 1))) & (TEX_SIZE - 1);
                buf[offset] = shadeInt32((sheet.pixels[texV * TEX_SIZE + texU] ?? 0) | 0, factor);
              } else {
                buf[offset] = shadeInt32(flatColor, factor);
              }
              if (pdepth !== null) pdepth[offset] = t;
              offset += width;
            }
          }
        } else if (floorH !== camFloor && floorH / HEIGHT_UNITS_PER_CELL < eyeZ) {
          // Плоский сегмент пола — только НИЖЕ глаз (SUMWOLF-313-Ф): пол на
          // высоте глаз и выше — верхняя сторона листа, от глаза снизу не
          // видна (окно падения/вид на полку снизу — «провал сквозь
          // текстуру» с прода); строки остаются фону и геометрии за клеткой.
          const y0 = floorTop > ceilNow ? floorTop : ceilNow;
          if (y0 < floorNow) {
            const colors = this.segmentColor(pair, floorH, false);
            const depths = pdepth !== null ? this.segmentDepthRows() : null;
            const sheet = this.zones.floorSheet[pair] ?? null;
            this.depthTouched[this.columnCol] = 1;
            if (sheet !== null) {
              // Сегмент ЛИСТОМ зоны (§2.5.3): по-пиксельный casting той же
              // геометрии строк, что у плоских цветов выше.
              this.segmentK = focal * Math.abs(floorH / HEIGHT_UNITS_PER_CELL - eyeZ);
              this.blitSheetSegment(buf, pdepth, depths, width, this.columnCol, y0, floorNow, sheet.pixels, shading);
            } else {
              // Плоский пол ниже глаз — строки только под горизонтом
              // (SUMWOLF-313-Ф): флаг среза — faceBelow (SUMWOLF-325).
              if (depths !== null) this.faceBelow[this.columnCol] = 1;
              let offset = y0 * width + this.columnCol;
              if (depths !== null) {
                for (let y = y0; y < floorNow; y++) {
                  buf[offset] = colors[y] ?? 0;
                  pdepth![offset] = depths[y] ?? 0;
                  offset += width;
                }
              } else {
                for (let y = y0; y < floorNow; y++) {
                  buf[offset] = colors[y] ?? 0;
                  offset += width;
                }
              }
            }
          }
        }
        if (ceilH !== camCeil) {
          const y1 = ceilBottom < floorNow ? ceilBottom : floorNow;
          if (ceilNow < y1) {
            const colors = this.segmentColor(pair, ceilH, true);
            const depths = pdepth !== null ? this.segmentDepthRows() : null;
            const sheet = this.zones.ceilingSheet[pair] ?? null;
            this.depthTouched[this.columnCol] = 1;
            if (sheet !== null) {
              this.segmentK = focal * Math.abs(ceilH / HEIGHT_UNITS_PER_CELL - eyeZ);
              this.blitSheetSegment(buf, pdepth, depths, width, this.columnCol, ceilNow, y1, sheet.pixels, shading);
            } else {
              if (depths !== null) {
                // Флаги среза базовых строк (SUMWOLF-325): сегмент потолка
                // может начинаться над горизонтом.
                const hRow = this.horizon | 0;
                if (ceilNow < hRow) this.faceAbove[this.columnCol] = 1;
                if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
              }
              let offset = ceilNow * width + this.columnCol;
              if (depths !== null) {
                for (let y = ceilNow; y < y1; y++) {
                  buf[offset] = colors[y] ?? 0;
                  pdepth![offset] = depths[y] ?? 0;
                  offset += width;
                }
              } else {
                for (let y = ceilNow; y < y1; y++) {
                  buf[offset] = colors[y] ?? 0;
                  offset += width;
                }
              }
            }
          }
        }
        // Края небазовых сегментов — ГРАНИЦЫ открытого вида и дальше: пол клетки
        // выше базового закрывает всё, что ниже его дальнего края (за ним
        // нижние полы уже не видны — окно: подоконник срезает низ стены),
        // потолок ниже базового — всё, что выше его края. Базовые клетки края
        // не пишут: для них работает ленивый кандидат (край предыдущей клетки).
        // Рампа закрывает тем же дальним краем (hOut), что и плоский сегмент.
        // ЗАКРЫВАЕТ ТОЛЬКО ВИДИМЫЙ СЕГМЕНТ (SUMWOLF-313-Ф): невидимый (плоский
        // пол не ниже глаз; спан, чей дальний край луч столбца огибает с
        // невидимой стороны — den на yFFar ≤ 0) строк не рисует и вида не
        // закрывает — за ним дальняя стена видна до своего края.
        const spanClosesFar = hOut !== floorH && yFFar + 0.5 - horizon + focal * ((hOut / HEIGHT_UNITS_PER_CELL - floorH / HEIGHT_UNITS_PER_CELL) / Math.max(tOut - tIn, MIN_WALL_DIST)) > 0;
        const floorCloses = hOut !== floorH ? spanClosesFar : floorH / HEIGHT_UNITS_PER_CELL < eyeZ;
        if ((floorH !== camFloor || hOut !== floorH) && floorCloses) {
          if (yFFar < this.clipBottom) this.clipBottom = yFFar;
          const clip = floorTop > ceilNow ? floorTop : ceilNow;
          // Монотонно (SUMWOLF-326): дальний край сегмента закрывает только
          // ещё-открытые строки, закрытое ближней геометрией не открывает.
          this.floorClip = clip < this.floorClip ? clip : this.floorClip;
          // Ленивый край входа держится и здесь (полная монотонность — см.
          // подступёнок): окно только сужается.
          floorNow = Math.min(floorNow, this.floorClip);
        }
        if (ceilH !== camCeil) {
          if (yCFar > this.clipTop) this.clipTop = yCFar;
          const clip = ceilBottom < floorNow ? ceilBottom : floorNow;
          // Монотонно (SUMWOLF-326): как у пола выше.
          this.ceilClip = clip > this.ceilClip ? clip : this.ceilClip;
          ceilNow = Math.max(ceilNow, this.ceilClip);
        }
        // Открытый вид на дальней границе клетки: верх — не выше края потолка
        // (он идёт к горизонту), низ — не ниже края пола; пустой — столбец закрыт.
        const openTopFar = ceilBottom > ceilNow ? ceilBottom : ceilNow;
        const openBottomFar = floorTop < floorNow ? floorTop : floorNow;
        if (openTopFar >= openBottomFar) return true;
      }
    }

    // Дверь: пол и потолок своей клетки на tPlane (ADR-0008 п. 14); через
    // открытую часть (u < openness) луч идёт дальше. Границы полотна —
    // открытый вид на входе (полотно внутри клетки) после граней входа.
    if (tPlane !== undefined) {
      const door = world.doorAt(cellX, cellY);
      if (door !== null) {
        const alongX = door.axis === 'x';
        const w = alongX ? ray.y + tPlane * ray.dy : ray.x + tPlane * ray.dx;
        const u = w - Math.floor(w);
        if (u >= door.openness) {
          // С обратной стороны полотно видно зеркально. Текстура приклеена к материалу:
          // точка полотна (u − openness) держит свой тексель при любом прогрессе открытия.
          const flip = alongX ? ray.dx < 0 : ray.dy > 0;
          const dDist = Math.max(tPlane, MIN_WALL_DIST);
          hit.dist = tPlane;
          hit.side = alongX ? 0 : 1;
          hit.cellX = cellX;
          hit.cellY = cellY;
          hit.texture = door.texture;
          hit.isDoor = true;
          hit.along = flip ? 1 + door.openness - u : u - door.openness;
          const top = horizon + (focal * (eyeZ - ceilH / HEIGHT_UNITS_PER_CELL)) / dDist;
          const lineHeight = (focal * ((ceilH - floorH) / HEIGHT_UNITS_PER_CELL)) / dDist;
          // Текстура по id; негодный id (нецелое, строка) и отсутствующий слот —
          // заглушка-ошибка: ячейка остаётся стеной, но рисуется «сбоем», не игрой.
          const tex = Number.isInteger(door.texture) ? (textures[door.texture] ?? missing) : missing;
          const texX = Math.min(TEX_SIZE - 1, Math.max(0, (hit.along * TEX_SIZE) | 0));
          const factor = shading.wallFactorAt(hit, hit.side) | 0;
          const openTop = this.clipTop > topEdge ? this.clipTop : topEdge;
          const openBottom = this.clipBottom < bottomEdge ? this.clipBottom : bottomEdge;
          let ceilNow = Math.ceil(openTop) | 0;
          let floorNow = Math.ceil(openBottom) | 0;
          if (ceilNow < this.ceilClip) ceilNow = this.ceilClip;
          if (floorNow > this.floorClip) floorNow = this.floorClip;
          let y0 = Math.floor(top) | 0;
          if (openTop > top) y0 = ceilNow;
          if (y0 < rowStart) y0 = rowStart;
          let y1 = Math.ceil(top + lineHeight);
          if (y1 > floorNow) y1 = floorNow;
          if (y1 > rowEnd) y1 = rowEnd;
          this.faceTop = top;
          this.faceStep = TEX_SIZE / lineHeight;
          this.faceDist = tPlane;
          // Глубина полотна в буфере (SUMWOLF-326) — как у стен выше: спрайт за
          // полотном ЗА проёмом столбец не закрывает (первый окклюдер столбца —
          // чужой), без записи здесь текселы читали фон и рисовали поверх двери.
          // Плоская карта — без записи, побитно прежний кадр.
          this.blitFace(buf, hasHeights ? pdepth : null, width, this.columnCol, y0, y1 | 0, texX, tex.pixels, tex.bright, factor);
          this.zmin = tPlane;
          return true;

        }
      }
    }
    // Пол на выходе клетки — вход следующей: у рампы это непрерывная высота
    // дальнего края (подступёнок следующей клетки считается от неё), у плоской
    // клетки — та же floorH бит в бит.
    this.prevFloor = hOut;
    this.prevCeil = ceilH;
    this.cellFirst = false;
    return false;
  }

  /**
   * Цвета строк сегмента небазовой плоскости (ADR-0008 п. 14, «цветом её зоны
   * построчно»): по паре зон, высоте плоскости, глазу (Единицы высоты, Smi) и
   * стороне (пол / потолок); дистанция точки — k / сдвиг строки от горизонта
   * (центр пикселя), затемнение — общее (factorAt). Считается один раз на
   * ключ и эпоху; глубина строк (дальний край пикселя) — в той же записи
   * (segmentLast → segmentDepthRows): один Map.get на сегмент. Запись прошлой
   * эпохи заполняется заново в свои же массивы (SUMWOLF-373).
   */
  private segmentColor(pair: number, heightUnits: number, ceiling: boolean): Int32Array {
    const key = this.segmentKey(pair, heightUnits, ceiling);
    let rows = this.segments.get(key);
    if (rows === undefined) {
      const count = this.viewport.y + this.viewport.height;
      rows = { colors: new Int32Array(count), depths: new Float32Array(count), epoch: this.segmentEpoch };
      this.segments.set(key, rows);
    } else if (rows.epoch === this.segmentEpoch) {
      this.segmentLast = rows;
      return rows.colors;
    }
    rows.epoch = this.segmentEpoch;
    this.segmentLast = rows;
    const count = rows.colors.length;
    const eyeZ = this.eyeUnits / HEIGHT_UNITS_PER_CELL;
    const k = this.focal * Math.abs((ceiling ? heightUnits / HEIGHT_UNITS_PER_CELL - eyeZ : eyeZ - heightUnits / HEIGHT_UNITS_PER_CELL));
    const colors = rows.colors;
    const color = (ceiling ? this.zones.ceiling[pair] : this.zones.floor[pair]) ?? 0;
    const sample = this.sample;
    const invCenter = this.invCenter;
    const shading = this.shadingValue;
    for (let y = this.viewport.y; y < count; y++) {
      sample.dist = k * (invCenter[y] ?? Number.POSITIVE_INFINITY);
      colors[y] = shadeInt32(color, shading.factorAt(sample));
    }
    const depths = rows.depths;
    const invFar = this.invFar;
    for (let y = this.viewport.y; y < count; y++) depths[y] = k * (invFar[y] ?? Number.POSITIVE_INFINITY);
    return colors;
  }

  /** Ключ таблицы строк сегмента: пара зон, высота плоскости, глаз (Единицы высоты), пол/потолок — Smi. */
  private segmentKey(pair: number, heightUnits: number, ceiling: boolean): number {
    return ((pair * 256 + heightUnits) * 512 + this.eyeUnits) * 2 + (ceiling ? 1 : 0);
  }

  /**
   * Сегмент небазовой плоскости ЛИСТОМ зоны (DESIGN v1.5.18 §2.5.3, SUMWOLF-316):
   * строки [y0, y1) столбца col — по-пиксельный casting той же геометрии, что у
   * плоских цветов segmentColor: дистанция строки = segmentK · invCenter[y]
   * (плоскость постоянной высоты — строка ↔ дистанция), точка мира = начало луча
   * + дистанция × луч столбца, тексел = floor(мировая × 64) mod 64 (world-lock),
   * затемнение — фактор дистанции строки. Глубина строки — та же depths
   * (дальний край пикселя), что у плоского сегмента. Аргументы — объекты и Smi,
   * double — в полях (segmentK, ray) (SUMWOLF-28).
   */
  private blitSheetSegment(
    buf: Uint32Array,
    pdepth: Float32Array | null,
    depthRows: Float32Array | null,
    width: number,
    col: number,
    y0: number,
    y1: number,
    texels: Uint32Array,
    shading: DistanceShading,
  ): void {
    const k = this.segmentK;
    const ray = this.ray;
    const ox = ray.x;
    const oy = ray.y;
    const dx = ray.dx;
    const dy = ray.dy;
    const invCenter = this.invCenter;
    const sample = this.sample;
    const texLast = TEX_SIZE - 1;
    if (pdepth !== null) {
      // Флаги среза базовых строк (SUMWOLF-325) — см. blitFace.
      const hRow = this.horizon | 0;
      if (y0 < hRow) this.faceAbove[this.columnCol] = 1;
      if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
    }
    let offset = y0 * width + col;
    for (let y = y0; y < y1; y++) {
      const t = k * (invCenter[y] ?? Number.POSITIVE_INFINITY);
      sample.dist = t;
      const factor = shading.factorAt(sample) | 0;
      // Точка мира — внутри клетки сегмента (строки сегмента — между краями
      // клетки на этой плоскости): мировая координата ≥ 0, floor = усечение.
      const wx = ox + t * dx;
      const wy = oy + t * dy;
      const texU = ((wx * TEX_SIZE) | 0) & texLast;
      const texV = ((wy * TEX_SIZE) | 0) & texLast;
      buf[offset] = shadeInt32((texels[(texV * TEX_SIZE + texU) | 0] ?? 0) | 0, factor);
      if (pdepth !== null) pdepth[offset] = depthRows !== null ? (depthRows[y] ?? 0) : k * (this.invFar[y] ?? Number.POSITIVE_INFINITY);
      offset += width;
    }
  }

  /** Глубина строк последнего segmentColor (та же запись — тот же ключ и эпоха). */
  private segmentDepthRows(): Float32Array {
    return this.segmentLast.depths;
  }

  /**
   * Текстурная колонка грани, строки [y0, y1): от верха faceTop (px кадра)
   * с шагом faceStep текселов на пиксель, тексель столбца texX; глубина строк
   * — faceDist. Аргументы — только Smi и объекты: double верхней границы,
   * шага и дистанции лежат в полях (SUMWOLF-28).
   */
  private blitFace(
    buf: Uint32Array,
    pdepth: Float32Array | null,
    width: number,
    col: number,
    y0: number,
    y1: number,
    texX: number,
    texels: Uint32Array,
    bright: Uint8Array | null,
    factor: number,
  ): void {
    const top = this.faceTop;
    const step = this.faceStep;
    const dist = this.faceDist;
    const depth = pdepth;
    const lastTexel = TEX_SIZE - 1;
    if (depth !== null) {
      // Флаги среза базовых строк (SUMWOLF-325): колонка писала глубину над/под горизонтом.
      const hRow = this.horizon | 0;
      if (y0 < hRow) this.faceAbove[this.columnCol] = 1;
      if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
    }
    if (bright === null) {
      // Текстура без светящихся текселов: прежний цикл — выборка и затемнение,
      // без проверки флага (ADR-0004 п. 10: «маски нет» решено на текстуру);
      // глубина строки — та же запись в том же проходе.
      let texPos = (y0 - top) * step;
      let offset = y0 * width + col;
      for (let y = y0; y < y1; y++) {
        // Нижний предел текселя — не только верхний: первая строка колонки лежит
        // выше верха стены на дробную часть (y0 = floor(top)), и при шаге > 1
        // тексела на пиксель (стена дальше 3,85 клетки) накопление уходит ниже −1.
        // Без ограничителя texY < 0: чтение вне текстуры — чёрная строка по верхнему
        // краю дальних стен и «вне границ» в обратной связи IC, из-за чего V8 боксит
        // каждый следующий тексел (SUMWOLF-28).
        const texY = Math.min(lastTexel, Math.max(0, texPos | 0));
        // Тексел — как int32 (| 0): так он остаётся Smi и на границе вызова
        // не боксится; затемнённый int32 пишется в Uint32 теми же битами.
        buf[offset] = shadeInt32((texels[texY * TEX_SIZE + texX] ?? 0) | 0, factor);
        if (depth !== null) depth[offset] = dist;
        texPos += step;
        offset += width;
      }
    } else {
      // Текстура с маской: помеченный тексел — своим токеном, без фактора затемнения.
      let texPos = (y0 - top) * step;
      let offset = y0 * width + col;
      for (let y = y0; y < y1; y++) {
        const texY = Math.min(lastTexel, Math.max(0, texPos | 0));
        const index = texY * TEX_SIZE + texX;
        const texel = (texels[index] ?? 0) | 0;
        // Прозрачный тексел (пиксель 0) флага не получает: рисуется как прежде —
        // затемнённым чёрным, а не «дырой» в кадре.
        buf[offset] = texel !== 0 && bright[index] !== 0 ? texel : shadeInt32(texel, factor);
        if (depth !== null) depth[offset] = dist;
        texPos += step;
        offset += width;
      }
    }
  }

  /**
   * Грань-торец листом пола (SUMWOLF-313): строки [y0, y1) от верхней кромки
   * faceTop с шагом faceStep ТЕКСЕЛОВ НА ПИКСЕЛЬ (масштаб мира — лист не
   * растягивается на высоту грани) от базовой строки faceTexBase; строка тексела
   * берётся mod 64 — высокие грани заворачивают лист, как пол соседней клетки.
   * Столбец texX, глубина строк — faceDist; затенение — стены (factor).
   * Аргументы — Smi и объекты, double — в полях (SUMWOLF-28).
   */
  private blitSheetFace(
    buf: Uint32Array,
    pdepth: Float32Array | null,
    width: number,
    col: number,
    y0: number,
    y1: number,
    texX: number,
    texels: Uint32Array,
    factor: number,
  ): void {
    const top = this.faceTop;
    const step = this.faceStep;
    const base = this.faceTexBase;
    const dist = this.faceDist;
    const depth = pdepth;
    const last = TEX_SIZE - 1;
    if (depth !== null) {
      // Флаги среза базовых строк (SUMWOLF-325) — см. blitFace.
      const hRow = this.horizon | 0;
      if (y0 < hRow) this.faceAbove[this.columnCol] = 1;
      if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
    }
    let texPos = base + (y0 - top) * step;
    let offset = y0 * width + col;
    for (let y = y0; y < y1; y++) {
      // texPos ≥ 0 (base ≥ 0, y0 ≥ faceTop), mod 64 — world-lock v по высоте.
      const texY = (texPos | 0) & last;
      buf[offset] = shadeInt32((texels[texY * TEX_SIZE + texX] ?? 0) | 0, factor);
      if (depth !== null) depth[offset] = dist;
      texPos += step;
      offset += width;
    }
  }

  /** Грань цветом плоскости зоны (материал не задан): затенение стены, глубина dist. */
  private solidFace(
    buf: Uint32Array,
    pdepth: Float32Array | null,
    width: number,
    col: number,
    y0: number,
    y1: number,
    color: number,
    factor: number,
  ): void {
    const pixel = shadeInt32(color, factor);
    const dist = this.faceDist;
    if (pdepth !== null) {
      // Флаги среза базовых строк (SUMWOLF-325) — см. blitFace.
      const hRow = this.horizon | 0;
      if (y0 < hRow) this.faceAbove[this.columnCol] = 1;
      if (y1 > hRow) this.faceBelow[this.columnCol] = 1;
    }
    let offset = y0 * width + col;
    for (let y = y0; y < y1; y++) {
      buf[offset] = pixel;
      if (pdepth !== null) pdepth[offset] = dist;
      offset += width;
    }
  }
}
