/**
 * Бюсты классов оперативников — один ассет класса на все поверхности
 * (SUMWOLF-114, UI-04/HUD-01 ревью SUMWOLF-111; DESIGN.md §2.6 «Визуальные
 * идентичности классов», §4.5, §4.9.1).
 *
 * Поверхности и размеры:
 *  - рейл выбора класса — 24×24 (§4.5: масштаб 2×, компакт-вёрстка — 1×);
 *  - панель деталей и ячейка «Портрет» HUD — 24×30 (§4.5: масштаб 4×;
 *    §4.9.1: по центру лица ячейки 26×32).
 * Рейловый бюст — верхние 24 ряда расширенного: одна картинка, второй версии
 * класса нет. Поэтому знак класса — снаряжение у плеч и за спиной (стрелок,
 * рукоять, катушки видны уже в рейле), а не масштабированный знак 8×8.
 *
 * Художественные правила (docs/design/DESIGN.md):
 *  - «Цвет = семантика, класс = силуэт» (§1.3): класс узнаётся по головному
 *    убору и снаряжению — глухой шлем с наносником, лёгкая каска с
 *    инжекторами, платок-капюшон с оптикой, поднятая сварочная маска, очки с
 *    катушками «Персея», светлый капюшон с книгой, шлем с крестом. Цветные
 *    токены — из графы «Токены портрета» §2.6, знак класса (§4.11) узнаётся в
 *    снаряжении: щит на нагруднике, катушка за плечом, книга, крест;
 *  - броня — тёмная сталь: свет тёплый сверху-слева (§2.7) — верхняя и левая
 *    кромки g4, база g3, правая кромка g2, швы и глаза g0. Основа плеч у семи
 *    классов одна (BODY_SPANS), класс поверх кладёт свою ткань, разгрузку и
 *    снаряжение. Графа §2.6 перечисляет не все ступени: тень кожи (skin1;
 *    Разведчик — skin2), тени и света стали (g2, g4–g7) и g0 взяты соседними
 *    ступенями тех же семейств — новых токенов нет;
 *  - света мало, и у каждого класса он свой (§2.6): линза misp2 Разведчика,
 *    фильтр amber Инженера, плазма «Персея» Оператора, обложка amber
 *    Храмовника, крест pelena3 Медика. Лимиты держит checkLight — аналог
 *    checkGlow спрайтов (§2.7): amber-hi, pelena4 и signal в портрете
 *    запрещены, у Оператора ровно одно ядро plasma3 2×2 (как ядро «Шара»);
 *  - светящихся текселов нет: бюст живёт в HUD и DOM, где нет затемнения по
 *    дистанции, — маски fullbright у бюста не бывает;
 *  - «Пелена — это чернота» (§1.2): порча — слой того же материала, что полоса
 *    Деградации (§5.3: только g0, pelena1, pelena2, кластеры 2×2) — см. блок
 *    «Пелена» ниже;
 *  - ступень сложности на портрете — отдельный статичный слой морока
 *    (§2.11/§4.9.1 v1.5.10: g0/morok1–morok3, без фаз и без «пропусков») —
 *    см. блок «Морок» ниже;
 *  - детерминировано: шаблоны — статические данные, порча — чистая функция
 *    seed класса и номера фазы (raster.noise), без Math.random и состояния.
 *
 * Контракт потребления (ui):
 *   const busts = createBusts();                     // один раз, при сборке
 *   busts.rail(classId)                              // Texture 24×24, спокойное лицо
 *   busts.tall(classId, face)                        // Texture 24×30
 *   busts.pelena(classId, stage, phase)              // Texture 24×30 | null
 *   busts.morok(classId, stage)                      // Texture 24×30 | null
 *   blitBust(frame, x, y, texture)                   // прозрачные тексели не пишет
 * Гримаса — по состоянию здоровья §4.9.2 (норма → calm, внимание → hurt,
 * критично/тревога/пусто → critical). Стадия порчи — по остатку Таймера
 * необратимости, те же пороги, что у полосы Деградации (0 — порчи нет).
 * Фаза — шум Деградации: tick / noiseTick по модулю PELENA_PHASES; при
 * reduced-motion — фаза 0 (статичная стадия, §5.5). Ячейка HUD: сначала
 * tall, поверх — pelena; прозрачный тексель (0) слоя не пишется.
 * Незнакомый класс — заглушка-ошибка (шахматка pelena4/g8, §2.8): подмены нет;
 * classId '' (Рейд без класса в фикстурах) ui не рисует, как и прежде.
 * Для DOM: ImageData из pixels напрямую (нативный формат, 0 — прозрачный).
 */
import { createTexture, type Texture } from '../render/engine/texture';
import { P } from '../render/palette';
import { noise, parseTemplate, seeded, SIGN_TOKENS } from './raster';

/** Canonical-ключи классов — те же, что ClassId (src/sim/data/stats.ts) и `icon:class:*` (§4.11). */
export type BustClassId = 'warrior' | 'assault' | 'scout' | 'engineer' | 'operator' | 'templar' | 'medic';

/** Ростер глоссария — порядок бюстов в листах и дампов. */
export const BUST_CLASSES: readonly BustClassId[] = ['warrior', 'assault', 'scout', 'engineer', 'operator', 'templar', 'medic'];

/** Ширина бюста, текселов. */
export const BUST_W = 24;
/** Высота рейлового бюста, текселов. */
export const BUST_RAIL_H = 24;
/** Высота расширенного бюста (панель деталей, HUD), текселов. */
export const BUST_TALL_H = 30;

/**
 * Гримаса — по доле здоровья (§4.9.2): calm — норма, hurt — внимание,
 * critical — критично, тревога и пусто. Меняется форма (брови, глаза, рот),
 * не цвет: состояние читается и рядом с порчей Пеленой.
 */
export type BustFace = 'calm' | 'hurt' | 'critical';

/**
 * Стадия порчи Пеленой — стадии Деградации §5.3 по остатку Таймера
 * необратимости: 0 — порчи нет, 1 — «Шёпот», 2 — «Давление», 3 —
 * «Необратимость».
 */
export type PelenaStage = 0 | 1 | 2 | 3;

/** Число фаз шума порчи: слои одной стадии различаются только кромкой роста. */
export const PELENA_PHASES = 4;

/**
 * Стадия слоя морока (ступень Сложности Рейда на портрете, §4.9.1): 0 — нет,
 * 1–4 — покрытие силуэта 5 / 13 / 30 / 50 % (лестница MOROK_COVER). Превью
 * экрана «Сложность» читает её из DIFFICULTY[d].previewStage (СЛ-7/ЛП-1,
 * data/stats.ts: 0/1/3/4), HUD — из Snapshot.difficulty, когда ступень
 * дойдёт до снапшота (слайс §4.9.1).
 */
export type MorokStage = 0 | 1 | 2 | 3 | 4;

/** Атлас бюстов: данные без состояния, один на процесс. */
export interface BustAtlas {
  /** Рейловый бюст 24×24 — верх расширенного, спокойное лицо. Незнакомый класс — заглушка-ошибка. */
  rail(classId: string): Texture;
  /** Расширенный бюст 24×30 с гримасой. Незнакомый класс — заглушка-ошибка. */
  tall(classId: string, face: BustFace): Texture;
  /** Слой порчи Пеленой 24×30 (прозрачный там, где бюст цел); stage 0 — null. */
  pelena(classId: string, stage: PelenaStage, phase: number): Texture | null;
  /** Статичный слой морока 24×30 (ступень сложности, §4.9.1); stage 0 — null. */
  morok(classId: string, stage: MorokStage): Texture | null;
}

/** Шаблоны бюстов: знак → токен — общая легенда src/assets (raster.ts). */
const TOKENS: Readonly<Record<string, number>> = { ...SIGN_TOKENS, Q: P.PLASMA3 };

/**
 * Лимит светлых токенов класса (аналог Glow спрайтов). Ключ — токен, значение —
 * максимум текселов в любом лице. Токена нет в записи — его быть не должно.
 * У Оператора plasma3 — одно ядро 2×2: checkLight требует ровно такой квадрат.
 */
type LightBudget = Readonly<Partial<Record<number, number>>>;

/** Гримасы: окно лица 14×9 (x5..18, y7..15), общее семи классам. */
const FACE_X = 5;
const FACE_Y = 7;
const FACE_W = 14;
const FACE_H = 9;

/**
 * Тело-основание: диапазон столбцов по рядам y18..29 — плечи и грудь.
 * Одинаковая анатомия у семи классов: бюст одного роста стоит в кадре HUD
 * на одном месте. Верхняя кромка — свет, правая — тень (§2.7).
 */
const BODY_TOP = 18;
const BODY_SPANS: readonly (readonly [number, number])[] = [
  [7, 16],
  [5, 18],
  [3, 20],
  [2, 21],
  [1, 22],
  [1, 22],
  [1, 22],
  [1, 22],
  [1, 22],
  [1, 22],
  [1, 22],
  [1, 22],
];

/** Вид одного класса: шаблоны и правила, по которым собираются его лица. */
interface BustSpec {
  readonly id: BustClassId;
  /** Кожа: [база, тень] — знаки в шаблоне лица. */
  readonly skin: readonly [string, string];
  /** За спиной и телом: плащ, стволы, катушки. */
  readonly back: string;
  /** Голова, шея и всё перед телом, кроме гримасы. */
  readonly front: string;
  /** Снаряжение поверх гримасы: наносник шлема, очки. */
  readonly over: string;
  /** Ткань тела-основания: [свет, база, тень]. */
  readonly cloth: readonly [string, string, string];
  readonly light: LightBudget;
  /** Seed порчи Пеленой: от него — «языки» и пропущенные тексели. */
  readonly seed: number;
}

// ──────────────────────────────────────────────────────────────────────── лицо
/*
 * Гримасы — в окне 14×9. Точка — тексель основы остаётся. Глаза в calm — два
 * квадрата 2×2 (норма §2.7: один тексел не читается). hurt — брови домиком к
 * переносице, глаза сощурены в щель, зубы сжаты. critical — один глаз
 * зажмурен, рот открыт в оскале (зубы g8 в тёмном провале).
 */
const FACE_CALM = `
..............
..............
...00....00...
...00....00...
......i.......
......ii......
....000000....
....iiiiii....
..............
`;

const FACE_HURT = `
..............
..0........0..
...0......0...
...00....00...
......i.......
....000000....
....888888....
....iiiiii....
..............
`;

const FACE_CRITICAL = `
..............
..0........0..
...00.....0...
...00...000...
......i.......
....088880....
....000000....
....iiiiii....
..............
`;

/** Гримасы по состоянию; порядок — от нормы к критичному. */
const FACES: Readonly<Record<BustFace, string>> = {
  calm: FACE_CALM,
  hurt: FACE_HURT,
  critical: FACE_CRITICAL,
};

/** Порядок гримас — в листах дампа. */
const FACE_ORDER: readonly BustFace[] = ['calm', 'hurt', 'critical'];

// ──────────────────────────────────────────────────────────────────── шаблоны
/*
 * Каждый шаблон — холст 24 тексела в строке; нижние ряды можно не
 * дописывать — они пустые (см. layer()). Точка — ничего не менять.
 * Столбцы:        012345678901234567890123
 */

/*
 * ВОИН ОРДЕНА — глухой шлем с наносником, плащ, двуручный меч за плечом.
 * Шлем — холодная сталь g3–g6 с бликом g8, щёчные пластины сужают лицо до
 * прорези, наносник делит её надвое; рот виден под наносником — гримаса
 * читается и у танка. Плащ — misp1 (тень стылая, §2.7), грудь — стальная
 * плаха со щитом-знаком: ядро g8, тело g6. Меч за правым плечом: навершие g8,
 * рукоять g7, кромка g6, ядро клинка g8 — «свет Сил», не янтарь.
 */
const WARRIOR_BACK = `
........................
........................
........................
........................
........................
........................
........................
......................88
......................88
.....................776
.....................776
....................7766
...................67776
...................66666
....................876.
...................7876.
...................786..
..................7876..
..................786...
`;

const WARRIOR_FRONT = `
........................
.........557655.........
.......5555765555.......
.....55555576555543.....
....555555574554433.....
...555555557444444433...
...556666666666666643...
...44..............32...
...44..............32...
...44..............32...
...44..............32...
...44..............32...
...44..............32...
...44..............32...
....4..............2....
........................
.........iiiiii.........
.......3444444443.......
........44444444........
........48888832........
........48666832........
.......0486668320.......
.......04.888.320.......
.......04..8..320.......
.......0443333320.......
.......0443333320.......
.......0443333320.......
.......0443333320.......
.......0443333320.......
.......0443333320.......
`;

/** Наносник и щёки шлема — поверх гримасы: лицо Воина — прорезь. */
const WARRIOR_OVER = `
........................
........................
........................
........................
........................
........................
........................
........................
.....443...54...332.....
.....443...54...332.....
.....443...54...332.....
.....443...54...332.....
.....443...54...332.....
.....443...54...332.....
.....443...54...332.....
.....443........332.....
......43........32......
`;

/*
 * ШТУРМОВИК — лёгкая каска, разгрузка, автомат, два инжектора на груди.
 * Каска оливковая, с тёмным рантом; лицо открыто. Разгрузка — тёмная сталь с
 * оливковыми лямками, на груди два инжектора rust3 (Заряды Адреналина).
 * Автомат за левым плечом — ствол g3/g4 с мушкой.
 */
const ASSAULT_BACK = `
........................
........................
........................
........................
........................
........................
........................
........................
4.......................
43......................
43......................
443.....................
443.....................
43......................
43......................
43......................
43......................
3443....................
3443....................
34443...................
`;

const ASSAULT_FRONT = `
........................
.........OOOOOO.........
.......OOOOOOOOOO.......
.....OOOOOOOOOOOOOo.....
....OOOOOOOOOOOOOooo....
...OOOOOOOOOOOOOOoooo...
..3333333333333333333o..
..Ooo..............ooo..
..Ooo..............ooo..
..Ooo..............ooo..
........................
........................
........................
........................
........................
........................
.........iiiiii.........
.........iiiiii.........
........................
.......oOOOOOOOOo.......
......0oooooooooo0......
......0oORR33RROo0......
......0oORR33RROo0......
......0oO003300Oo0......
......0oORR33RROo0......
......0oooooooooo0......
......0oOOOOOOOOo0......
......0oooooooooo0......
......0oooooooooo0......
........................
`;

/*
 * РАЗВЕДЧИК — платок-капюшон, оптика на лбу, длинная винтовка.
 * Платок — земля d/e/D (маскировочный костюм), узел с двумя хвостами у шеи;
 * лицо светлое skin3. Оптика — ремешок g0 через лоб платка и линза misp2 2×2
 * (единственный синий тексел — знак прибора). Винтовка за левым плечом —
 * ствол и прицел в земле (обмотка), без чужих токенов. Плащ темнее платка:
 * ворот earth2, через грудь — ремень g0 со строчкой earth3.
 */
const SCOUT_BACK = `
........................
........................
........................
..D.....................
0.......................
De......................
De......................
D0......................
D0......................
De......................
De......................
De......................
De......................
De......................
De......................
De......................
De......................
De......................
De......................
De......................`;

const SCOUT_FRONT = `
........................
.........DDeedd.........
.......DDeeeeeedd.......
.....DDeeeeeeeeeddd.....
....Deeeeeeeeeeeeddd....
...Deeeeeeee0MM0eeddd...
..Deeeee00000MM0edddddd.
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddd..
..Ded..............ddDD.
.........ssssss.....De..
.........ssssss.....ed..
.......deeeeeeeed....De.
.....deeeeeeeeeeeed..d..
...deeeeeeeeeeeeeeeed...
.....0D0................
.......0D0..............
........0D0.............
..........0D0...........
...........0D0..........
.............0D0........
..............0D0.......
................0D0.....
.................0D0....`;

/*
 * ИНЖЕНЕР — поднятая сварочная маска, разгрузка с инструментом.
 * Маска поднята над куполом и отсвечивает фильтром: стальной корпус g4/g5,
 * смотровое стекло amber, петля g0. Купол низкий — силуэт «сварщика», лицо
 * открыто — гримаса читается. По груди ремень g0 с пряжкой-шестернёй g4 (знак
 * класса: сталь на стали тонет, на чёрном ремне — читается), ниже — два
 * подсумка olive2.
 */
const ENGINEER_FRONT = `
.......4444444..........
.......4555554..........
.......4aaaaa4..........
.......4aaaaa4..........
.......0000000..........
....3444444444444432....
..34444444444444444432..
..443..............332..
..443..............332..
..443..............332..
........................
........................
........................
........................
........................
........................
.........iiiiii.........
.........iiiiii.........
........................
..........4.4...........
......00044444000.......
......00040004000.......
......00044444000.......
..........4.4...........
........444..444........
........OOO..OOO........
........OOO..OOO........
........333..333........
........................
........................
`;

/*
 * ОПЕРАТОР — массивный «Персей» с катушками, технические очки, пехотная броня
 * МИСП. Катушка за левым плечом — тот же знак «катушка», что icon:class:operator
 * (кольцо в два тексела, ядро 2×2, просвет): кольцо plasma1 в покое, блик
 * plasma2, ядро plasma3 — единственное в бюсте (checkLight). Справа — корпус
 * с окном катушки. Очки — ремешок g0 вокруг головы и две линзы plasma1 с
 * бликом: глаз не видно, гримасу несёт нижняя часть лица. Кабель g0 от катушки
 * к нагрудному блоку с окном плазмы.
 */
const OPERATOR_BACK = `
........................
........................
........................
........................
........................
........................
........................
........................
........................
..qqpp..................
.qp..pp.................
qp....pp................
q..QQ..p................
p..QQ..p............4443
pp....pp...........34pp2
pp....pp...........34qp2
.pp..pp............34pp2
..pppp.............34443
`;

const OPERATOR_FRONT = `
........................
........55555555........
......555555555443......
....5555555544444433....
...555554444444444333...
..44444444444444333332..
..55444444444444444432..
..443..............332..
..443..............332..
..443..............332..
........................
........................
........................
........................
........................
........................
.........iiiiii.........
.........iiiiii.........
........................
.....0000......O3.......
.......300.....O3.......
......03O000000O30......
......03O0pqqp0O30......
......03O000000O30......
......03O......O30......
......03O......O30......
......03O......O30......
......03O......O30......
......03O......O30......
......03O......O30......
`;

/** Очки Оператора поверх гримасы: ремешок вокруг головы, линзы на месте глаз. */
const OPERATOR_OVER = `
........................
........................
........................
........................
........................
........................
........................
........................
..00000000000000000000..
..00000qppp00qppp00000..
..00000000000000000000..
`;

/*
 * ХРАМОВНИК — светлый капюшон, книга на груди, кушак.
 * Капюшон и мантия — светлая ткань g7/g8 (тень g6/g5): самый светлый бюст
 * ростера, читается издалека. Кушак rust2 поперёк груди, на нём раскрытая
 * книга — знак класса: страницы g8, корешок g7, обложка amber. Светлое на
 * светлом не читается, поэтому книга лежит на тёмном кушаке.
 */
const TEMPLAR_FRONT = `
........................
..........8888..........
........88888887........
......888888888777......
....8888888888777776....
...888888888777777766...
..888887777777777766666.
..876..............665..
..876..............665..
..876..............665..
..876..............665..
..876..............665..
..876..............665..
..876..............665..
..876..............665..
...76...............5...
.........iiiiii.........
........7iiiiii7........
........................
.rrrrrrrrrrrrrrrrrrrrr2.
.rrrrrr8888778888rrrrr2.
.rrrrrr8888778888rrrrr2.
.rrrrrr8888778888rrrrr2.
.rrrrrra88877888arrrrr2.
.rrrrrraa888888aarrrrr2.
..00000000000000000000..
..rrrrrrrrrrrrrrrrrrrr..
..rrrrrrrrrrrrrrrrrrrr..
..00000000000000000000..
........................`;

/*
 * МЕДИК — шлем с крестом, сумка, автоинъектор.
 * Шлем белый g8/g7 с гребнем и крестом pelena3 (крест — не опасность: §2.8
 * «Аптечка», та же пара). На левом плече сумка g7/g8 с малым крестом, через
 * грудь — ремень olive2, по центру — автоинъектор g8 с меткой pelena3.
 */
const MEDIC_FRONT = `
...........88...........
.........888888.........
.......7888ZZ8877.......
.....7888ZZZZZZ8776.....
....78888ZZZZZZ87776....
...78888888ZZ8887766....
..77766666666666666655..
..776..............655..
..776..............655..
..776..............655..
........................
........................
........................
........................
........................
........................
.........iiiiii.........
.........iiiiii.........
........................
.......O3..08...........
........O3..88..........
..88888..O3.88..........
..78Z76...O3ZZ..........
..7ZZZ6....ZZ...........
..78Z76...O388..........
..77776...O3O3..........
..66666....O3.O3........
..............O3........
...............O3.......
................O3......
`;

/** Тёмная сталь брони и разгрузки: [свет, база, тень] тела-основания. */
const STEEL: readonly [string, string, string] = ['4', '3', '2'];

/** Словарь классов: порядок — ростер BUST_CLASSES. */
const SPECS: readonly BustSpec[] = [
  {
    id: 'warrior',
    skin: ['s', 'i'],
    back: WARRIOR_BACK,
    front: WARRIOR_FRONT,
    over: WARRIOR_OVER,
    cloth: ['3', 'm', '2'],
    light: {},
    seed: 11401,
  },
  {
    id: 'assault',
    skin: ['s', 'i'],
    back: ASSAULT_BACK,
    front: ASSAULT_FRONT,
    over: '',
    cloth: STEEL,
    light: {},
    seed: 11402,
  },
  {
    id: 'scout',
    skin: ['S', 's'],
    back: SCOUT_BACK,
    front: SCOUT_FRONT,
    over: '',
    cloth: ['e', 'd', 'd'],
    light: { [P.MISP2]: 4 },
    seed: 11403,
  },
  {
    id: 'engineer',
    skin: ['s', 'i'],
    back: '',
    front: ENGINEER_FRONT,
    over: '',
    cloth: STEEL,
    light: { [P.AMBER]: 10 },
    seed: 11404,
  },
  {
    id: 'operator',
    skin: ['s', 'i'],
    back: OPERATOR_BACK,
    front: OPERATOR_FRONT,
    over: OPERATOR_OVER,
    cloth: STEEL,
    light: { [P.PLASMA2]: 8, [P.PLASMA3]: 4 },
    seed: 11405,
  },
  {
    id: 'templar',
    skin: ['s', 'i'],
    back: '',
    front: TEMPLAR_FRONT,
    over: '',
    cloth: ['8', '7', '6'],
    light: { [P.AMBER]: 6 },
    seed: 11406,
  },
  {
    id: 'medic',
    skin: ['s', 'i'],
    back: '',
    front: MEDIC_FRONT,
    over: '',
    cloth: STEEL,
    light: { [P.PELENA3]: 25 },
    seed: 11407,
  },
];

// ──────────────────────────────────────────────────────────────────── сборка
/** Рабочий холст: знак шаблона по текселам, '.' — прозрачно. */
type Canvas = string[][];

function newCanvas(): Canvas {
  return Array.from({ length: BUST_TALL_H }, () => new Array<string>(BUST_W).fill('.'));
}

/**
 * Слой-шаблон холста 24×30: строка — ровно 24 знака. Нижние ряды можно не
 * дописывать (пустые). Строгий разбор, как у спрайтов: ошибка в статических
 * данных падает при создании атласа, а не кромсает портрет молча.
 */
function layer(art: string, what: string): string[] {
  const rows: string[] = [];
  for (const raw of art.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.length !== BUST_W) {
      throw new Error(`бюст «${what}»: строка ${rows.length} слоя не ${BUST_W} знаков: «${line}»`);
    }
    rows.push(line);
  }
  if (rows.length > BUST_TALL_H) {
    throw new Error(`бюст «${what}»: в слое ${rows.length} рядов, холст ${BUST_TALL_H}`);
  }
  while (rows.length < BUST_TALL_H) rows.push('.'.repeat(BUST_W));
  return rows;
}

/** Наложить слой: его точка оставляет тексель под ним. */
function stamp(canvas: Canvas, rows: readonly string[]): void {
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < BUST_W; x++) {
      const sign = rows[y]![x]!;
      if (sign !== '.') canvas[y]![x] = sign;
    }
  }
}

/** Тело-основание: верхняя кромка — свет, правая — тень (§2.7). */
function stampBody(canvas: Canvas, cloth: readonly [string, string, string]): void {
  for (let row = 0; row < BODY_SPANS.length; row++) {
    const y = BODY_TOP + row;
    const [x0, x1] = BODY_SPANS[row]!;
    const above = BODY_SPANS[row - 1];
    for (let x = x0; x <= x1; x++) {
      const covered = above !== undefined && x >= above[0] && x <= above[1];
      canvas[y]![x] = !covered ? cloth[0] : x === x1 ? cloth[2] : cloth[1];
    }
  }
}

/** Гримаса: 's' и 'i' — кожа класса, остальное (глаза, зубы) — как в шаблоне. */
function stampFace(canvas: Canvas, patch: readonly string[], skin: readonly [string, string]): void {
  for (let y = 0; y < FACE_H; y++) {
    for (let x = 0; x < FACE_W; x++) {
      const sign = patch[y]![x]!;
      if (sign === '.') continue;
      canvas[FACE_Y + y]![FACE_X + x] = sign === 's' ? skin[0] : sign === 'i' ? skin[1] : sign;
    }
  }
}

/**
 * Лицо без выражения: брови и подбородок в тени, правый край — тень. Пишется
 * поверх вида: окно лица принадлежит гримасе, что бы ни стояло в шаблоне вида.
 */
function stampBlankFace(canvas: Canvas, skin: readonly [string, string]): void {
  for (let y = 0; y < FACE_H; y++) {
    for (let x = 0; x < FACE_W; x++) {
      const edge = y === 0 || y === FACE_H - 1 || x === FACE_W - 1;
      canvas[FACE_Y + y]![FACE_X + x] = edge ? skin[1] : skin[0];
    }
  }
}

/**
 * Бюст класса с гримасой — знаки шаблона. Слои снизу вверх: за спиной →
 * тело-основание → вид (убор, шея, снаряжение) → лицо → поверх лица.
 */
function compose(spec: BustSpec, face: BustFace, parts: BustParts, faces: FacePatches): Canvas {
  const canvas = newCanvas();
  stamp(canvas, parts.back);
  stampBody(canvas, spec.cloth);
  stamp(canvas, parts.front);
  stampBlankFace(canvas, spec.skin);
  stampFace(canvas, faces[face], spec.skin);
  stamp(canvas, parts.over);
  return canvas;
}

/** Разобранные шаблоны класса — по ним собирается каждое лицо. */
interface BustParts {
  readonly back: string[];
  readonly front: string[];
  readonly over: string[];
}

function parseParts(spec: BustSpec): BustParts {
  return {
    back: layer(spec.back, `${spec.id}: за спиной`),
    front: layer(spec.front, `${spec.id}: вид`),
    over: layer(spec.over, `${spec.id}: поверх лица`),
  };
}

/** Гримасы в окне лица — разобранные, одни на семь классов. */
type FacePatches = Readonly<Record<BustFace, readonly string[]>>;

function parseFaces(): FacePatches {
  const parse = (face: BustFace): string[] => parseTemplate(FACES[face], FACE_W, FACE_H, `гримаса ${face}`);
  return { calm: parse('calm'), hurt: parse('hurt'), critical: parse('critical') };
}

/** Тексель бюста: токен «П-32» или прозрачно; неизвестный знак — исключение. */
function texel(canvas: Canvas, x: number, y: number, what: string): number | null {
  const sign = canvas[y]![x]!;
  if (sign === '.') return null;
  const token = TOKENS[sign];
  if (token === undefined) {
    throw new Error(`бюст «${what}»: знак «${sign}» вне легенды бюстов — светящиеся знаки спрайтов здесь запрещены`);
  }
  return token;
}

// ───────────────────────────────────────────────────────────────────── свет
/** Токены, чьё число в бюсте ограничено: свет и «живой» цвет. */
const LIGHT_TOKENS: readonly number[] = [
  P.AMBER,
  P.AMBER_HI,
  P.MISP2,
  P.PLASMA2,
  P.PLASMA3,
  P.PELENA3,
  P.PELENA4,
  P.SIGNAL,
];

/** Связные области знака (4-связность): [x, y, ширина, высота, число текселов]. */
function components(canvas: Canvas, sign: string): [number, number, number, number, number][] {
  const seen = new Uint8Array(BUST_W * BUST_TALL_H);
  const out: [number, number, number, number, number][] = [];
  for (let y0 = 0; y0 < BUST_TALL_H; y0++) {
    for (let x0 = 0; x0 < BUST_W; x0++) {
      if (canvas[y0]![x0] !== sign || seen[y0 * BUST_W + x0]) continue;
      const stack = [[x0, y0]];
      seen[y0 * BUST_W + x0] = 1;
      const box = { x0, y0, x1: x0, y1: y0, n: 0 };
      while (stack.length > 0) {
        const [x, y] = stack.pop() as [number, number];
        box.n++;
        box.x1 = Math.max(box.x1, x);
        box.y1 = Math.max(box.y1, y);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= BUST_W || ny >= BUST_TALL_H) continue;
          if (canvas[ny]![nx] !== sign || seen[ny * BUST_W + nx]) continue;
          seen[ny * BUST_W + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      out.push([box.x0, box.y0, box.x1 - box.x0 + 1, box.y1 - box.y0 + 1, box.n]);
    }
  }
  return out;
}

/**
 * Лимит света бюста — аналог checkGlow спрайтов (DESIGN §2.7): токенов
 * LIGHT_TOKENS не больше, чем в бюджете класса (токена в бюджете нет — его
 * быть не должно); plasma3 — ровно один квадрат 2×2, как ядро «Шара».
 * Ошибка в шаблоне (третий блик, полоса плазмы вместо ядра) падает здесь.
 */
function checkLight(canvas: Canvas, budget: LightBudget, what: string): void {
  const counts = new Map<number, number>();
  for (const row of canvas) {
    for (const sign of row) {
      const token = TOKENS[sign];
      if (token === undefined) continue; // неизвестный знак отвергнет texel()
      if (LIGHT_TOKENS.includes(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  for (const token of LIGHT_TOKENS) {
    const limit = budget[token] ?? 0;
    const actual = counts.get(token) ?? 0;
    if (actual > limit) {
      throw new Error(
        `бюст «${what}»: токен 0x${token.toString(16)} — ${actual} текселов, лимит ${limit} (§2.7)`,
      );
    }
  }
  if (budget[P.PLASMA3] === undefined) return;
  const cores = components(canvas, 'Q');
  const [core] = cores;
  if (cores.length !== 1 || core![2] !== 2 || core![3] !== 2 || core![4] !== 4) {
    throw new Error(`бюст «${what}»: ядро plasma3 — ровно один квадрат 2×2, найдено областей ${cores.length}`);
  }
}

// ─────────────────────────────────────────────────── Пелена и морок (слои)
/**
 * Коррупция бюста — отдельные слои-текстуры поверх него; ui кладёт их в
 * порядке §4.9.1: статичный морок ступени сложности, поверх — динамическая
 * порча Пеленой (Таймер). Механика полей общая (corruptionLayers): материал
 * ест не кадр от краёв, а портрет от края силуэта:
 *  - поле роста: «языки» поднимаются от плеч вверх по краю силуэта (высота
 *    языка — функция seed класса, поэтому семь классов портятся по-разному),
 *    плюс медленный подъём от нижней кромки. Пороги стадий — квантили поля:
 *    доля силуэта под порчей одна у всех классов (PELENA_COVER);
 *  - материал — g0, pelena1, pelena2, точками-кластерами 2×2 и в тех же долях
 *    55 / 33 / 12 %, что полоса: узор тот же, только ест он портрет, а не
 *    кадр. pelena3 и pelena4 запрещены, как в полосе;
 *  - фазы шума (4): меняется только кромка — тексели у порога стадии
 *    (кластеры 2×2, как точки полосы) да отдельные «пропущенные» кластеры на
 *    светлом. Поздняя стадия содержит раннюю: порча растёт, не мерцает;
 *  - неприкосновенно выражение лица: глаза, брови и рот гримасы Пелена не
 *    пишет — здоровье читается на любой стадии.
 */
/** Доля силуэта под порчей по стадиям (Шёпот, Давление, Необратимость). */
const PELENA_COVER: readonly number[] = [0.05, 0.13, 0.3];
/** Число стадий порчи — длина PELENA_COVER и PELENA_SKIP. */
const PELENA_STAGES = PELENA_COVER.length;
/** Доля «пропущенных» кластеров на светлых текселах по стадиям (0 — их нет). */
const PELENA_SKIP: readonly number[] = [0, 0.012, 0.03];

/** Доля силуэта под мороком по ступеням сложности (§4.9.1: 5/13/30/50 %). */
const MOROK_COVER: readonly number[] = [0.05, 0.13, 0.3, 0.5];
/** Число ступеней морока — длина MOROK_COVER (0 — «ступени нет» у атласа). */
export const MOROK_STAGES = MOROK_COVER.length;
/** Дрожание жребия кластера от фазы: переключаются только точки у порога стадии. */
const PELENA_JITTER = 0.1;
/** Разнос равных значений поля: кластеры одного «ряда» поля получают свой такт. */
const PELENA_TIE = 0.08;
/** Доли материала в кластере — как в полосе Деградации (§5.3): g0 55 %, pelena1 33 %, pelena2 12 %. */
const PELENA_SHARE_G0 = 0.55;
const PELENA_SHARE_PELENA1 = 0.33;
/** Первый ряд подъёма от нижней кромки (под подбородком) и вес подъёма. */
const PELENA_RAMP_TOP = 16;
const PELENA_RAMP_WEIGHT = 0.5;
/** Языки: от этого ряда вниз поле языка в полную силу. */
const TONGUE_FULL_ROW = 22;

/** Светлые токены — на них ищут место «пропущенные» тексели. */
const LIT_TOKENS: ReadonlySet<number> = new Set([
  P.G4, P.G5, P.G6, P.G7, P.G8,
  P.EARTH2, P.EARTH3,
  P.SKIN2, P.SKIN3,
  P.RUST3,
  P.OLIVE2,
  P.AMBER, P.AMBER_HI,
  P.PELENA3,
  P.MISP2,
  P.PLASMA2, P.PLASMA3,
]);

/** Знаки выражения в шаблоне гримасы: глаза, брови, зубы и рот — любая гримаса. */
const FACE_MARKS: ReadonlySet<string> = new Set(['0', '8']);

/** Маска неприкосновенного: 1 — тексель выражения или его сосед (8-связность), по всем гримасам. */
function faceKeepOut(faces: FacePatches): Uint8Array {
  const mask = new Uint8Array(BUST_W * BUST_TALL_H);
  for (const patch of Object.values(faces)) {
    for (let y = 0; y < FACE_H; y++) {
      for (let x = 0; x < FACE_W; x++) {
        if (!FACE_MARKS.has(patch[y]![x]!)) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const tx = FACE_X + x + dx;
            const ty = FACE_Y + y + dy;
            if (tx >= 0 && ty >= 0 && tx < BUST_W && ty < BUST_TALL_H) mask[ty * BUST_W + tx] = 1;
          }
        }
      }
    }
  }
  return mask;
}

/**
 * Вид одного слоя коррупции бюста (Деградация §5.3 или ступень сложности
 * §4.9.1): механика поля давления общая, различие — лестница покрытия,
 * материал и живость кромки.
 */
interface CorruptionSkin {
  /** Доля силуэта под слоем по стадиям (квантиль поля давления). */
  readonly cover: readonly number[];
  /** Разнарядка материала массы: индекс 1..n — токен (0-й индекс не читается). */
  readonly deep: readonly number[];
  /** Токен точки-кромки, живущей только шумом поля. */
  readonly edge: number;
  /** Доля «пропущенных» кластеров на светлых текселах по стадиям. */
  readonly skip: readonly number[];
  /** Число фаз шума кромки: 4 у Деградации; 1 — слой статичен (морок). */
  readonly phases: number;
}

/** Деградация Таймера: багровая масса g0/pelena1/pelena2, точка — pelena2. */
const PELENA_SKIN: CorruptionSkin = {
  cover: PELENA_COVER,
  deep: [0, P.G0, P.PELENA1, P.PELENA2],
  edge: P.PELENA2,
  skip: PELENA_SKIP,
  phases: PELENA_PHASES,
};

/**
 * Ступень сложности: фиолетовый морок g0/morok1/morok2 (§2.11), точка у
 * порога — morok3 (морок-свет, кромка — «грани», не масса). Слой статичен:
 * фазы и «пропуски» Деградации — динамика Таймера, у ступени сложности их
 * нет (§4.9.1).
 */
const MOROK_SKIN: CorruptionSkin = {
  cover: MOROK_COVER,
  deep: [0, P.G0, P.MOROK1, P.MOROK2],
  edge: P.MOROK3,
  skip: [0, 0, 0, 0],
  phases: 1,
};

/**
 * Слои коррупции класса: [стадия 1..skin.cover.length][фаза 0..skin.phases−1].
 * `canvas` — спокойный расширенный бюст (силуэт), `keepOut` — неприкосновенное
 * выражение.
 *
 * Порог стадии — квантиль поля давления по силуэту: под слоем оказывается
 * ~skin.cover доли силуэта, какой бы формы ни был бюст. Внутри порога
 * решение принимает кластер 2×2: жребий кластера дрожит по фазам, поэтому
 * кромка распадается на точки, а ядро стоит.
 */
function corruptionLayers(spec: BustSpec, canvas: Canvas, keepOut: Uint8Array, skin: CorruptionSkin): Texture[][] {
  const W = BUST_W;
  const H = BUST_TALL_H;
  const CW = W >> 1;
  const solid = new Uint8Array(W * H);
  const left = new Int16Array(H).fill(-1);
  const right = new Int16Array(H).fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (canvas[y]![x] === '.') continue;
      solid[y * W + x] = 1;
      if (left[y]! < 0) left[y] = x;
      right[y] = x;
    }
  }

  // Языки: высота и ширина — от seed класса.
  const rnd = seeded(spec.seed);
  const tongueTopL = 9 + Math.floor(rnd() * 4);
  const tongueTopR = 11 + Math.floor(rnd() * 5);
  const tongueWL = 3 + rnd() * 2;
  const tongueWR = 3 + rnd() * 2;

  /** Давление текселя: подъём от нижней кромки либо язык от края силуэта. */
  const pressure = (x: number, y: number): number => {
    const ramp = y >= PELENA_RAMP_TOP ? PELENA_RAMP_WEIGHT * ((y - (PELENA_RAMP_TOP - 1)) / (H - PELENA_RAMP_TOP)) ** 1.6 : 0;
    const tongue = (top: number, width: number, inward: number): number => {
      if (y < top) return 0;
      return Math.max(0, 1 - inward / width) * Math.min(1, (y - top) / (TONGUE_FULL_ROW - top));
    };
    return Math.max(
      ramp,
      left[y]! >= 0 ? tongue(tongueTopL, tongueWL, x - left[y]!) : 0,
      right[y]! >= 0 ? tongue(tongueTopR, tongueWR, right[y]! - x) : 0,
    );
  };

  // Жребии кластера — каждый от своей соли, все от seed класса:
  //   tie      — разнос равных значений поля (иначе порог ложится на целый ряд);
  //   fringe   — кромка: жребий кластера дрожит от фазы к фазе;
  //   material — место кластера в разнарядке материала.
  const saltOf = (mix: number): number => (spec.seed ^ mix) >>> 0;
  const tieSalt = saltOf(0x7f4a7c15);
  const materialSalt = saltOf(0x2545f491);
  const roll = (cx: number, cy: number, salt: number): number => noise(cx, cy, salt);

  // Поле давления: нуль вне силуэта и в неприкосновенном выражении.
  const growth = new Float32Array(W * H);
  const values: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = y * W + x;
      if (!solid[at]) continue;
      const base = pressure(x, y);
      const value = keepOut[at] || base <= 0 ? 0 : Math.max(0, base + (roll(x >> 1, y >> 1, tieSalt) - 0.5) * PELENA_TIE);
      growth[at] = value;
      values.push(value);
    }
  }

  // Пороги стадий — квантили поля всего силуэта (по убыванию).
  values.sort((a, b) => b - a);
  const thresholds = skin.cover.map(
    (cover) => values[Math.min(values.length - 1, Math.floor(values.length * cover))] ?? 0,
  );
  const lastThreshold = thresholds[skin.cover.length - 1]!;

  // Материал — по рангу жребия среди кластеров последней стадии: доли точные,
  // как в блоке полосы; кластер вне разнарядки (кромка фазы) — последний токен.
  const material = new Uint8Array(CW * (H >> 1)).fill(skin.deep.length - 1);
  const deep: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (growth[y * W + x]! < lastThreshold) continue;
      const c = (y >> 1) * CW + (x >> 1);
      if (!deep.includes(c)) deep.push(c);
    }
  }
  deep.sort(
    (a, b) => roll(a % CW, (a / CW) | 0, materialSalt) - roll(b % CW, (b / CW) | 0, materialSalt),
  );
  deep.forEach((c, rank) => {
    const share = rank / Math.max(1, deep.length);
    material[c] = share < PELENA_SHARE_G0 ? 1 : share < PELENA_SHARE_G0 + PELENA_SHARE_PELENA1 ? 2 : 3;
  });
  const MATERIAL = skin.deep;

  // Пропущенные кластеры: целиком в силуэте, вне выражения, со светлым текселом.
  const skips: number[] = [];
  for (let cy = 0; cy < H >> 1; cy++) {
    for (let cx = 0; cx < CW; cx++) {
      let lit = false;
      let whole = true;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const at = (cy * 2 + dy) * W + cx * 2 + dx;
          if (!solid[at] || keepOut[at]) whole = false;
          if (LIT_TOKENS.has(TOKENS[canvas[cy * 2 + dy]![cx * 2 + dx]!] ?? P.G0)) lit = true;
        }
      }
      if (whole && lit) skips.push(cx, cy);
    }
  }

  const layers: Texture[][] = [];
  for (let stage = 1; stage <= skin.cover.length; stage++) {
    const threshold = thresholds[stage - 1]!;
    const phases: Texture[] = [];
    for (let phase = 0; phase < skin.phases; phase++) {
      const fringeSalt = saltOf(0x632be5ab + phase * 0x9e3779b1);
      const skipSalt = saltOf(0x51ed ^ (phase * 7919));
      const skip = new Set<number>();
      for (let i = 0; i < skips.length; i += 2) {
        const cx = skips[i]!;
        const cy = skips[i + 1]!;
        if (roll(cx, cy, skipSalt) < skin.skip[stage - 1]!) skip.add(cy * CW + cx);
      }
      phases.push(
        createTexture(W, H, (x, y) => {
          const at = y * W + x;
          const value = growth[at]!;
          if (value <= 0) return null; // вне силуэта либо неприкосновенное выражение
          const cx = x >> 1;
          const cy = y >> 1;
          const c = cy * CW + cx;
          if (skip.has(c)) return P.G0;
          // Кромка живёт шумом: жребий кластера дрожит на фазе, ядро — нет.
          const jitter = (roll(cx, cy, fringeSalt) - 0.5) * PELENA_JITTER;
          if (value + jitter < threshold) return null;
          if (value < threshold) return skin.edge; // точка, живущая только шумом
          return MATERIAL[material[c]!] ?? skin.edge;
        }),
      );
    }
    layers.push(phases);
  }
  return layers;
}

// ──────────────────────────────────────────────────────────────────── атлас
/** Заглушка-ошибка: шахматка pelena4/g8 клеткой 16 текселов (§2.8) — незнакомый класс. */
function errorStub(height: number): Texture {
  return createTexture(BUST_W, height, (x, y) => (((x >> 4) + (y >> 4)) & 1) === 0 ? P.PELENA4 : P.G8);
}

/** Имена гримас — аргумент tall(): чужое имя — ошибка в коде, не в данных. */
const FACE_NAMES: ReadonlySet<string> = new Set(FACE_ORDER);

/** Аргумент атласа — целое и не меньше нуля, иначе исключение (ошибка в коде, не в данных). */
function checkIndex(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Бюсты: ${name} — целое и не меньше 0, получено ${value}`);
  }
}

/**
 * Атлас бюстов: собирается один раз при сборке. Все текстуры уже готовы —
 * обращение на кадр — это выборка из таблицы, без аллокаций. Шаблоны
 * разбираются здесь, а не при импорте: ошибка в статических данных падает
 * при создании атласа, как у спрайтов и шрифта.
 */
export function createBusts(): BustAtlas {
  const faces = parseFaces();
  const keepOut = faceKeepOut(faces);
  const tall = new Map<string, Texture>();
  const rail = new Map<string, Texture>();
  const pelena = new Map<string, Texture>();
  const morok = new Map<string, Texture>();
  for (const spec of SPECS) {
    const parts = parseParts(spec);
    const calm = compose(spec, 'calm', parts, faces);
    for (const face of FACE_ORDER) {
      const canvas = face === 'calm' ? calm : compose(spec, face, parts, faces);
      checkLight(canvas, spec.light, `${spec.id}/${face}`);
      tall.set(`${spec.id}|${face}`, paint(canvas, BUST_TALL_H, `${spec.id}/${face}`));
    }
    rail.set(spec.id, paint(calm, BUST_RAIL_H, `${spec.id}/rail`));
    corruptionLayers(spec, calm, keepOut, PELENA_SKIN).forEach((phases, stage) => {
      phases.forEach((texture, phase) => pelena.set(`${spec.id}|${stage + 1}|${phase}`, texture));
    });
    // Ступень сложности — по тому же спокойному бюсту: поздняя ступень содержит
    // раннюю (порог — квантиль того же поля), выражение лица неприкосновенно.
    corruptionLayers(spec, calm, keepOut, MOROK_SKIN).forEach((phases, stage) => {
      morok.set(`${spec.id}|${stage + 1}`, phases[0]!); // одна фаза — слой статичен
    });
  }
  const stubRail = errorStub(BUST_RAIL_H);
  const stubTall = errorStub(BUST_TALL_H);
  return {
    rail(classId) {
      return rail.get(classId) ?? stubRail;
    },
    tall(classId, face) {
      if (!FACE_NAMES.has(face)) throw new Error(`Бюсты: неизвестная гримаса «${face}»`);
      return tall.get(`${classId}|${face}`) ?? stubTall;
    },
    pelena(classId, stage, phase) {
      checkIndex('стадия порчи', stage);
      checkIndex('фаза порчи', phase);
      if (stage > PELENA_STAGES) throw new Error(`Бюсты: стадия порчи 0..${PELENA_STAGES}, получено ${stage}`);
      if (stage === 0) return null;
      return pelena.get(`${classId}|${stage}|${phase % PELENA_PHASES}`) ?? null;
    },
    morok(classId, stage) {
      checkIndex('ступень сложности', stage);
      if (stage > MOROK_STAGES) throw new Error(`Бюсты: ступень сложности 0..${MOROK_STAGES}, получено ${stage}`);
      if (stage === 0) return null;
      return morok.get(`${classId}|${stage}`) ?? null;
    },
  };
}

/** Текстура бюста из холста: верхние `height` рядов (рейл — верх расширенного). */
function paint(canvas: Canvas, height: number, what: string): Texture {
  return createTexture(BUST_W, height, (x, y) => texel(canvas, x, y, what));
}

/**
 * Наложить растр на буфер кадра (нативный формат): прозрачные тексели (0) не
 * пишутся, выход за пределы буфера отбрасывается. Для ячейки «Портрет» HUD —
 * сначала busts.tall(...), затем, при стадии порчи, busts.pelena(...).
 */
export function blitBust(
  target: { readonly pixels: Uint32Array; readonly width: number; readonly height: number },
  x: number,
  y: number,
  bust: Texture,
): void {
  for (let row = 0; row < bust.height; row++) {
    const ty = y + row;
    if (ty < 0 || ty >= target.height) continue;
    for (let col = 0; col < bust.width; col++) {
      const tx = x + col;
      if (tx < 0 || tx >= target.width) continue;
      const pixel = bust.pixels[row * bust.width + col]!;
      if (pixel !== 0) target.pixels[ty * target.width + tx] = pixel;
    }
  }
}
