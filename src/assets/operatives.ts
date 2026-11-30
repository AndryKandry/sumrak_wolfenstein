/**
 * Оперативники Отряда в мире (SUMWOLF-152, ADR-0007 п. 4): спрайты семи классов
 * с вариацией по месту — ключи, кадры и генератор для src/assets/sprites.ts.
 *
 * Зачем отдельным модулем: sprites.ts держит общий словарь и таблицу, здесь —
 * только рисунок оперативников и его контракт для адаптера движка.
 *
 * КОНТРАКТ ДЛЯ ДВИЖКА (engine-dev, SUMWOLF-153):
 *  - ключ вида: operativeKey(classId, seat) → `operative:<classId>#<место>`,
 *    место — PlayerId 0..4 (GLOSSARY «Место»). Ключа нет в таблице (чужой
 *    classId, '' у фикстур, место вне отряда) — заглушка-ошибка, подмены нет
 *    (SUMWOLF-25): ключа без места в словаре нет;
 *  - кадры — по PlayerSnapshot.anim / animPhase / dead (типы — sim/types.ts):
 *      dead          → frames.death[deathStage(animPhase, 3)] — то же правило,
 *                       что у убитого врага (sprites.ts): падение, падение, труп;
 *      'walk'        → walk[⌊animPhase · walk.length⌋ mod walk.length];
 *      'attack'      → attack (один кадр — тот же тик, что событие playerShot);
 *      'idle'        → idle[⌊animPhase · idle.length⌋ mod idle.length] — цикл
 *                       покоя: базовый кадр записи и кадр дыхания idle1.
 *    'pain' оперативнику не выдаётся (types.ts) — рисуется базовым кадром покоя.
 *    Адаптеру и смоукам — operativeFrame (кадр по состоянию, без строк и
 *    аллокаций), createOperativeTable (ключ вида → запись с кадрами) и
 *    operativeFrameKey (эталон — имя кадра по состоянию) в sprites.ts;
 *  - Ведущего (из чьих глаз кадр) адаптер спрайтом не ставит.
 *
 * СХЕМА ВАРИАЦИЙ — 35 запечённых ключей против перекраски по маске. Движок без
 * палитры (ADR-0004): перекраска «по маске» означала бы подборку цвета в
 * горячем цикле спрайтов и новое поле контракта. Запечённые варианты движок не
 * замечают: 7 классов × 5 мест × 8 кадров = 280 обычных текстур 32×32 (1,1 МБ);
 * мест в рисунке меняет только нашивка.
 *
 * ХУДОЖЕСТВЕННЫЕ ПРАВИЛА (docs/design/DESIGN.md):
 *  - «Класс = силуэт» (§1.3, §2.6 «Визуальные идентичности классов»): класс
 *    узнаётся по головному убору и снаряжению — глухой шлем с наносником, меч
 *    за плечом и плащ; лёгкая каска и инжекторы; платок-капюшон с оптикой и
 *    длинная винтовка; поднятая сварочная маска и инструмент; очки, катушки и
 *    массивный «Персей»; светлый капюшон, книга и ряса; шлем с крестом и сумка.
 *    Токены живых кадров — из графы «Токены портрета» §2.6 соседними ступенями
 *    тех же семейств (как в busts.ts); новых токенов нет;
 *  - «Цвет игрока — нашивка, не перекраска спрайта» (ADR-0007 п. 4, баланс
 *    §10.3): знак % в шаблоне — тексел нашивки, при сборке он получает токен
 *    места из SEAT_ACCENTS. Нашивка — пара прямоугольников на плечах (по 4×3
 *    тексела, с тёмным швом): плечи — самое свободное от знаков класса место,
 *    обе нашивки видны при любом повороте билборда;
 *  - светящихся текселов нет (§2.7: fullbright — только ядра; оперативник —
 *    не маяк), поэтому у всех кадров оперативника предела свечения нет;
 *  - затемнение по дистанции накладывает движок: шаблоны хранят чистые токены;
 *  - детерминировано по построению (ADR-0003): шаблоны — статические данные,
 *    без шума и состояния.
 *
 * СБОРКА РИСУНКА. Кадр живого оперативника — три блока на холсте 32×32:
 * голова (строки 1–8), корпус с руками и оружием (9–19), ноги (20–31; нижняя
 * строка — пол). Ноги — общие по покрою (стиль одежды), шаг — зеркальная пара.
 * Смерть — общая для классов последовательность поз (человек падает одинаково),
 * расписанная знаками-ролями: роль → знак класса задаёт словарь Paint, так
 * класс узнаётся и в падении, и трупом (палитра и знак класса).
 */
import { onFloor } from '../render/engine/sprites';
import { SQUAD_MAX } from '../sim/types';
import { P, type Color } from '../render/palette';

/** Canonical-ключи классов — те же, что ClassId (src/sim/data/stats.ts) и BustClassId (busts.ts). */
export type OperativeClassId = 'warrior' | 'assault' | 'scout' | 'engineer' | 'operator' | 'templar' | 'medic';

/** Ростер глоссария — порядок классов в листах и дампов (как BUST_CLASSES). */
export const OPERATIVE_CLASSES: readonly OperativeClassId[] = ['warrior', 'assault', 'scout', 'engineer', 'operator', 'templar', 'medic'];

/** Сторона холста оперативника, текселов — как у врагов. */
const SIZE = 32;

/**
 * ТОКЕНЫ МЕСТ Отряда — ПРЕДЛОЖЕНИЕ visuals, ЖДЁТ ГЕЙТА art-director.
 *
 * DESIGN.md (канон 1.5.3) цветов Игроков не задаёт: ADR-0007 п. 9 — «цвета
 * игроков — токены DESIGN до exec (art-director)», WORKFLOW — «новый
 * визуальный образ, палитра: art-director → токены в DESIGN.md, потом exec».
 * Гейт не пройден: набору нужна ревизия дизайн-системы (семантика «место»
 * поверх ролей токенов) и запись в §2. Таблица лежит здесь одной константой —
 * ратификация или замена набора есть правка одного места.
 *
 * Почему эти пять (замеры tmp/visuals/seat-dE.txt — ΔE00 CIEDE2000 после
 * настоящего затемнения движка; кадры — tmp/visuals/players-matrix-*.png):
 *  - 0 misp2 — знак МИСП (§2.5): Ведущий, клавиатура и мышь; синего нет в массе
 *    стен ни одной зоны (ΔE00 к стенам ≥ 11 даже на 11 кл);
 *  - 1 amber, 2 plasma2 — тёплое и холодное семейства, далеко разнесены;
 *  - 3 g8 — белый: в П-32 нет пятого «безопасного» оттенка. pelena4 — живая
 *    опасность (§1.2), signal — нарукавный знак солдата (§2.6): тот же токен,
 *    оливковый Штурмовик с зелёной нашивкой читается как Солдат (кадр движка,
 *    tmp/visuals/players-matrix-signal.png), earth3 — тряпьё рейдера и масса
 *    стен зоны B (к её стенам ΔE00 0 — нашивка исчезает);
 *  - 4 rust3 — оранжево-коричневый: от янтаря отличается светлотой (L* 50 против
 *    74), поэтому набор держится при красно-зелёной дальтонии.
 *
 * Минимальная парная разность набора — слабейшая из 10 пар мест, по строкам
 * зрения и дистанциям 2 / 6 / 11 кл (фактор затемнения 239 / 188 / 102):
 *   норма          23,2 / 19,6 / 9,8    amber–rust3
 *   дейтеранопия   15,8 / 14,2 / 9,2    misp2–plasma2, на 11 кл amber–rust3
 *   протанопия     14,4 / 13,3 / 8,9    plasma2–g8
 * Набор «misp2, amber, plasma2, earth3, signal» на тех же строках:
 *   норма          15,0 / 15,0 / 11,1   amber–earth3
 *   дейтеранопия    6,6 / 5,9 / 4,2     earth3–signal
 *   протанопия      2,4 / 2,4 / 2,0     amber–signal — места не различаются
 * Замер по кадру движка (tmp/visuals/players-matrix.mjs) совпал с таблицей
 * нормального зрения: выборка ближайшим соседом без смешивания, нашивка в
 * кадре — токен × фактор; строки дальтонии считаются по тем же цветам. Слабее
 * всего нашивка читается в зоне B (земля и ржавчина стен): к массе зоны на
 * 2 / 6 / 11 кл amber — ΔE00 15 / 15 / 11, rust3 — 16 / 12 / 7.
 *
 * Остаточный риск для гейта: все пять токенов мест — ещё и детали классов
 * (amber — визор Инженера и обложка Храмовника, plasma2 — очки и окно
 * Оператора, misp2 — линза Разведчика, g8 — шлем Медика и мантия Храмовника,
 * rust3 — инжекторы Штурмовика). Свободного яркого токена в П-32 нет:
 * остальные — подписи врагов (signal, earth3, skin3, g7, pelena4) или ядра
 * fullbright (amber-hi, plasma3). Место отличает только положение (плечи) и
 * шов, не сам цвет.
 *
 * НАШИВКА ИЛИ ОБВОДКА — тоже решение гейта. Здесь нашивка: пара 4×3 на плечах
 * со швом. Её площадь в кадре (замер рендером, обе нашивки): 198 px на 2 кл,
 * 24 px на 6, 4 px на 11 — уверенно до ~8 кл; на пределе видимости врагов
 * (≈ 11 кл, §2.7) остаётся цветной точкой, дальше (18 кл из §10.3 спеки
 * баланса) весь кадр чёрный по §2.7 — там не читается ничто. Обводка видна
 * дальше (прототип tmp/visuals/outline-vs-patch.png), но выглядит трассировкой
 * выделения и заливает просвет между ног; в ассетах её нет.
 */
export const SEAT_ACCENTS: readonly Color[] = Object.freeze([P.MISP2, P.AMBER, P.PLASMA2, P.G8, P.RUST3]);

/** Знак шаблона — тексел нашивки места (токен подставляется при сборке). */
const ACCENT_SIGN = '%';

/**
 * Имена кадров покоя по фазе цикла idle (IDLE_PERIOD_TICKS, sim/anim.ts — фаза
 * идёт по кругу 0..1): первый — базовый кадр записи (имя пустое), второй —
 * кадр дыхания `idle1`: та же стойка, голова ниже на тексел (BREATH_DROP).
 * Нашивка и корпус неподвижны — цвет места не «ходит» по кадру.
 */
export const OPERATIVE_IDLE_FRAMES = ['', 'idle1'] as const;
/** Имена кадров живого оперативника: шаг — два зеркальных, атака — один. */
export const OPERATIVE_WALK_FRAMES = ['walk0', 'walk1'] as const;
export const OPERATIVE_ATTACK_FRAME = 'attack';
/** Кадры смерти — те же имена и правило выбора, что у врагов (DEATH_FRAMES). */
export const OPERATIVE_DEATH_FRAMES = ['death0', 'death1', 'corpse'] as const;

/** Canonical-ключ вида оперативника класса на месте. */
export function operativeKey(classId: string, seat: number): string {
  return `operative:${classId}#${seat}`;
}

/** Canonical-ключ кадра оперативника: ключ вида, двоеточие, имя кадра (`operative:medic#3:corpse`). */
export function operativeFrameName(classId: string, seat: number, frame: string): string {
  return `${operativeKey(classId, seat)}:${frame}`;
}

// ─────────────────────────────────────────────────────────────── сборка холста

/** Холст 32×32 знаков; точка — прозрачный тексель. */
type Grid = string[];

function blank(): Grid {
  return new Array<string>(SIZE).fill('.'.repeat(SIZE));
}

/**
 * Прямоугольный блок шаблона строго `width` знаков в строке: длина — ошибка
 * авторства, её место здесь (блок встал бы со сдвигом столбцов), а не в кадре.
 */
function block(width: number, art: string): string {
  const rows = art.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  for (const row of rows) {
    if (row.length !== width) throw new Error(`блок ${width} знаков: строка «${row}» — ${row.length}`);
  }
  return rows.join('\n');
}

/** Наложить блок на холст в (x, y): точка блока оставляет холст как есть. */
function put(grid: Grid, x: number, y: number, art: string): void {
  art.split('\n').forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) {
      const sign = row[dx]!;
      if (sign === '.') continue;
      const at = y + dy;
      if (at < 0 || at >= SIZE || x + dx < 0 || x + dx >= SIZE) throw new Error(`блок выходит за холст: (${x + dx}, ${at})`);
      grid[at] = grid[at]!.slice(0, x + dx) + sign + grid[at]!.slice(x + dx + 1);
    }
  });
}

/** Зеркально слева направо — шаг другой ногой. */
function mirror(art: string): string {
  return art
    .split('\n')
    .map((row) => row.trim())
    .filter((row) => row !== '')
    .map((row) => [...row].reverse().join(''))
    .join('\n');
}

/** Сменить знаки по словарю (роль → знак); прочие знаки остаются. */
function relabel(art: string, map: Readonly<Record<string, string>>): string {
  return [...art].map((sign) => map[sign] ?? sign).join('');
}

/** Холст (или блок) целиком в одну строку шаблона — строка холста = строка пикселей. */
const lines = (grid: readonly string[]): string => grid.join('\n');

// ─────────────────────────────────────────────────────────────────────── ноги

/*
 * Ноги по покрою одежды, строки 20–31 (12 строк, 16 знаков, x = 8): бёдра,
 * две штанины, ботинки. Стиль — класс; шаг — зеркальная пара (mirror). Плащ
 * Воина Ордена и ряса Храмовника уходят в слой `back`/свой покрой.
 * Свет сверху-слева (§2.7): левая штанина светлее, правая — тень.
 */
const LEG_X = 8;
const LEG_Y = 20;

/** Сталь: поножи g4/g3, ботинки g2 (Воин Ордена, Оператор). */
const LEGS_STEEL = block(16, `
...3333333333...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
..22222..22222..
..22222..22222..
`);
const STEP_STEEL = block(16, `
...3333333333...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433..4433...
...4433...4433..
...4433...4433..
...4433....2222.
...4433.........
..22222.........
..22222.........
`);

/** Олива: штаны olive2/olive1, ботинки g3 (Штурмовик, Инженер, Медик). */
const LEGS_OLIVE = block(16, `
...oooooooooo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
..33333..33333..
..33333..33333..
`);
const STEP_OLIVE = block(16, `
...oooooooooo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo..OOoo...
...OOoo...OOoo..
...OOoo...OOoo..
...OOoo....3333.
...OOoo.........
..33333.........
..33333.........
`);

/** Земля: штаны earth2/earth1, обмотки earth1 (Разведчик — маскировочный костюм). */
const LEGS_EARTH = block(16, `
...dddddddddd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
..ddddd..ddddd..
..ddddd..ddddd..
`);
const STEP_EARTH = block(16, `
...dddddddddd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd..eedd...
...eedd...eedd..
...eedd...eedd..
...eedd....dddd.
...eedd.........
..ddddd.........
..ddddd.........
`);

/** Ряса: полотнище g7/g6 до полу, ног не видно; шаг — подол качнётся (Храмовник). */
const LEGS_ROBE = block(16, `
...7777777777...
...7777777777...
...7777777777...
..777777777777..
..777777777777..
..777777777777..
..777777777777..
.77777777777777.
.77777777777766.
.77777777777666.
.77777777776666.
.66666666666666.
`);
const STEP_ROBE = block(16, `
...7777777777...
...7777777777...
...7777777777...
..777777777777..
..777777777777..
..777777777777..
..777777777777..
..7777777777777.
.77777777777776.
.77777777777666.
.77777777776666.
.66666666666666.
`);

type LegStyle = 'steel' | 'olive' | 'earth' | 'robe';

const LEGS: Readonly<Record<LegStyle, readonly [string, string]>> = {
  steel: [LEGS_STEEL, STEP_STEEL],
  olive: [LEGS_OLIVE, STEP_OLIVE],
  earth: [LEGS_EARTH, STEP_EARTH],
  robe: [LEGS_ROBE, STEP_ROBE],
};

// ──────────────────────────────────────────────────────────────── классы

/** Заливка прямоугольника холста знаком (плащ, полотнище). */
function fill(grid: Grid, x0: number, x1: number, y0: number, y1: number, sign: string): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) grid[y] = grid[y]!.slice(0, x) + sign + grid[y]!.slice(x + 1);
  }
}

/** Отрезок в тексел (ремень, лямка) от (x0, y0) до (x1, y1). */
function line(grid: Grid, x0: number, y0: number, x1: number, y1: number, sign: string): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    grid[y] = grid[y]!.slice(0, x) + sign + grid[y]!.slice(x + 1);
  }
}

/** Знаки-роли поз смерти → знаки «П-32» класса. */
type Paint = Readonly<Record<'A' | 'B' | 'C' | 'H' | 'J' | 'F' | 'G' | 'K' | 'E', string>>;

/** Рисунок класса: голова, корпус, ствол атаки, покрой ног, слои и роспись смерти. */
interface ClassArt {
  /**
   * Голова с убором (глухой шлем, каска, капюшон, маска, очки) — штамп на холст,
   * строки 0–8. `drop` — сдвиг вниз, текселов: 0 — стойка, 1 — кадр дыхания.
   */
  readonly head: (grid: Grid, drop: number) => void;
  /** Корпус с руками и снаряжением покоя: 16 знаков, строки 9–19 (x = 8). */
  readonly torso: string;
  /** Атака: ствол наведён на зрителя — [верх, дуло, низ] по 4 знака и кисть подпоры (5). */
  readonly gun: readonly [string, string, string, string];
  readonly legs: LegStyle;
  /** Слой за телом (плащ, меч). */
  readonly back?: (grid: Grid) => void;
  /** Снаряжение поверх корпуса (ствол в руках, сумка). */
  readonly front?: (grid: Grid) => void;
  readonly paint: Paint;
}

const TORSO_X = 8;
const TORSO_Y = 9;

/*
 * АТАКА — оружие наведено на зрителя (тот же тик, что playerShot): правая рука
 * поднята к глазу, левая подпирает. Ствол укорочен перспективой до дула — три
 * строки по 4 знака, `support` — кисть подпирающей руки (5 знаков), `base` —
 * пять нижних строк корпуса покоя того же класса (пояс, кисти). Нашивки те же,
 * что в покое: меняются руки и ствол, не фигура.
 */
function GUN_TORSO(gun: readonly [string, string, string, string], torso: string): string {
  const base = torso.split('\n').slice(-5).join('\n');
  return block(16, `
......3333......
4%%%%444444%%%%3
4%%%%444444%%%%3
4%%%%${gun[0]}44%%%%3
4%%%%${gun[1]}44%%%%3
44444${gun[2]}${gun[3]}43
${base}
`);
}

const PISTOL: readonly [string, string, string, string] = ['4444', '4004', '4444', '33333'];

/** Плащ Воина Ордена — полотнище misp1 за телом, от плеч до икр (строки 10–29). */
const CLOAK: readonly (readonly [number, number])[] = [
  [10, 21], [8, 23], [7, 24], [7, 24], [6, 25], [6, 25], [5, 26], [5, 26], [5, 26], [5, 26],
  [5, 26], [5, 26], [4, 27], [4, 27], [4, 27], [4, 27], [4, 27], [4, 27], [4, 27], [3, 28],
];

const ART: Readonly<Record<OperativeClassId, ClassArt>> = {
  /*
   * ВОИН ОРДЕНА — глухой шлем с наносником, плащ misp1, двуручный меч за правым
   * плечом (ядро клинка g8, тело g7, кромка g6 — «свет Сил», §2.6). Грудь —
   * стальная плаха со щитом-знаком (ядро g8, тело g6).
   */
  warrior: {
    head: (grid, drop) => put(grid, 11, 1 + drop, block(10, `
..566665..
.55666643.
5556666443
5000660003
4000660003
.44466643.
..404443..
...4443...
`)),
    torso: block(16, `
......3333......
4%%%%444444%%%%3
4%%%%444444%%%%3
4%%%%888884%%%%3
3444486668444443
3444486668444443
3444448884444443
3444444844444443
3444444444444443
3344444444444433
3332222522222333
`),
    gun: PISTOL,
    legs: 'steel',
    back: (grid) => {
      CLOAK.forEach(([x0, x1], row) => fill(grid, x0, x1, 10 + row, 10 + row, 'm'));
      // Меч: клинок уходит вверх-вправо от плеча, перекрестье и навершие — g8.
      put(grid, 18, 0, block(12, `
..........67
.........876
........876.
.......876..
......876...
.....876....
....876.....
...876......
..876.......
..88888.....
....7.......
....8.......
`));
    },
    paint: { A: '5', B: '4', C: '3', H: '6', J: '5', F: 's', G: 'i', K: '8', E: '0' },
  },

  /*
   * ШТУРМОВИК — лёгкая каска с тёмным рантом, лицо открыто, разгрузка с двумя
   * инжекторами rust3 на груди (Заряды Адреналина), «Марсельеза» у пояса.
   * Токены §2.6: olive1, olive2, g3, skin2, инжекторы rust3.
   */
  assault: {
    head: (grid, drop) => put(grid, 11, 1 + drop, block(10, `
..OOOOOO..
.OOOOOOOo.
OOOOOOOOoo
333333333o
OossssssoO
Oos0ss0soO
.osssssso.
..ssssss..
`)),
    torso: block(16, `

......ssss......
O%%%%3OOOO3%%%%O
O%%%%3OOOO3%%%%O
o%%%%RR33RR%%%%o
o3333RR33RR3333o
o3333rr33rr3333o
o33333333333333o
sss4444444444sss
sss3444444443sss
.ss3333333333ss.
..3oOOOOOOOOo3..
`),
    // Двустволка «Марсельеза»: два дула рядом.
    gun: ['4444', '0220', '4444', 'oooOO'],
    legs: 'olive',
    paint: { A: 'O', B: 'o', C: '3', H: 'O', J: 'o', F: 's', G: 'i', K: 'R', E: '0' },
  },

  /*
   * РАЗВЕДЧИК — платок-капюшон землей (узел и хвосты у шеи), оптика на лбу с
   * линзой misp2, длинная винтовка у пояса — ствол выходит за силуэт слева.
   * Токены §2.6: earth1–earth3, skin3, линза misp2.
   */
  scout: {
    head: (grid, drop) => put(grid, 11, 1 + drop, block(10, `
...DDee...
..DDeeeD..
.DDeeeeeD.
.D0000MMD.
.DdSSSSSD.
.DdS0S0SD.
.DeSSSSed.
..DeSSed..
`)),
    torso: block(16, `

....De..eD......
d%%%%DeeeeD%%%%d
e%%%%DeeeeD%%%%e
d%%%%eeeeee%%%%d
dDDeeeeeeeeeeDdd
dDDeeeeeeeeeeDdd
dDDeeeeeeeeeeDdd
dDDeeeeeeeeeeDdd
DDeeeeeeeeeeeDdd
.deeeeeeeeeeeed.
..dDDDDDDDDDDd..
`),
    // «Персиваль»: оптика сверху — блик g8.
    gun: ['4844', '4004', '4444', 'SSSdd'],
    legs: 'earth',
    front: (grid) => {
      // Ремень g0 через грудь со строчкой earth3.
      line(grid, 13, 12, 19, 18, '0');
      line(grid, 12, 12, 18, 18, 'D');
      put(grid, 3, 15, block(24, `
...........3848.........
444444444444444444444DDD
....ss344444444443ss.dd.
`));
    },
    paint: { A: 'D', B: 'e', C: 'd', H: 'e', J: 'd', F: 'S', G: 's', K: 'M', E: '0' },
  },

  /*
   * ИНЖЕНЕР — поднятая сварочная маска (сталь, смотровое стекло amber), низкий
   * купол, открытое лицо; разгрузка с ремнём g0, подсумки olive2, пряжка-шестерня
   * на поясе, «Шквал» у пояса. Токены §2.6: olive2, g3, g4, визор amber.
   */
  engineer: {
    head: (grid, drop) => {
      put(grid, 12, 0 + drop, block(8, `
44444444
4aaaaaa4
4aaaaaa4
40000004
`));
      put(grid, 11, 4 + drop, block(10, `
.44444443.
4444444433
4ssssssso3
4s0ss0sso3
.sssssso..
`));
    },
    torso: block(16, `

......ssss......
4%%%%344443%%%%3
4%%%%344443%%%%3
4%%%%004400%%%%3
3444400444400443
3444444444444443
34444OO44OO44443
3o444OO44OO444o3
3344444444444433
.33333333333333.
..344444444443..
`),
    gun: ['4444', '4004', '3333', 'sss33'],
    legs: 'olive',
    front: (grid) => {
      // Шестерня-пряжка (знак класса) и «Шквал» с магазином.
      put(grid, 13, 10, block(5, `
4.4.4
.454.
4.4.4
`));
      put(grid, 12, 14, block(12, `
.44444444...
.3444444444.
.33333......
...44.......
`));
    },
    paint: { A: '4', B: '3', C: '2', H: '5', J: '4', F: 's', G: 'i', K: 'a', E: '0' },
  },

  /*
   * ОПЕРАТОР — технические очки (ремешок g0, линзы plasma1 с бликом plasma2),
   * массивная пехотная броня МИСП с наплечниками, нагрудный блок с окном
   * плазмы, «Персей» у пояса — самый широкий силуэт ростера. Ядра plasma3 нет:
   * в покое катушки — plasma1/plasma2 (§2.7: ядра — только у «Персея» от первого
   * лица и снарядов). Токены §2.6: g2–g6, olive2, plasma1–plasma3.
   */
  operator: {
    head: (grid, drop) => put(grid, 10, 1 + drop, block(12, `
...555555...
..555555554.
.55555555443
.55555554443
000000000000
00qpp00qpp00
000000000000
.5444444443.
`)),
    torso: block(16, `

......3333......
5%%%%444444%%%%4
5%%%%444444%%%%4
4%%%%0pqqp0%%%%3
455550pqqp055553
4555555555555543
4555OO5555OO5543
4555OO5555OO5543
4444444444444443
4444444444444443
4433333333333343
`),
    // «Персей»: кольцо плазмы вокруг дула, окно катушки под ним.
    gun: ['4444', '0pp0', 'pqqp', '44444'],
    legs: 'steel',
    front: (grid) => {
      put(grid, 5, 10, block(3, `
555
555
544
44.
33.
`));
      put(grid, 24, 10, block(3, `
555
555
445
.44
.33
`));
      put(grid, 7, 15, block(18, `
44444444444444444.
4pqqp444444444433.
44444443333444433.
...444...ss.......
`));
    },
    paint: { A: '5', B: '4', C: '3', H: '5', J: '4', F: 's', G: 'i', K: 'q', E: '0' },
  },

  /*
   * ХРАМОВНИК — светлый капюшон и мантия g7/g8 (тень g6), кушак rust2, на груди
   * раскрытая книга (страницы g8, корешок g7, обложка amber); ряса до полу.
   * Самый светлый силуэт ростера. Токены §2.6: g7, g8, skin2, кушак rust2.
   */
  templar: {
    head: (grid, drop) => put(grid, 11, 1 + drop, block(10, `
...8888...
..888887..
.88888876.
.88888866.
.87ssss66.
.87s0s076.
..8ssss6..
...8ss7...
`)),
    torso: block(16, `

......ssss......
7%%%%888887%%%%6
7%%%%888887%%%%6
7%%%%a8888a%%%%6
78888a8778a88766
78888a8778a88766
78888aaaaaa88766
7888888888rrrr66
778888888rrrrr66
7788888rrrrrr766
77888rrrrrrr7766
`),
    gun: ['4444', '4004', '4444', 'sssss'],
    legs: 'robe',
    paint: { A: '8', B: '7', C: '6', H: '8', J: '7', F: 's', G: 'i', K: 'a', E: '0' },
  },

  /*
   * МЕДИК — белый шлем g8/g7 с гребнем и крестом pelena3 (крест — не опасность:
   * §2.8 «Аптечка»), форма olive2, сумка g7/g8 с малым крестом на левом плече,
   * автоинъектор g8 с меткой pelena3 в правой руке.
   * Токены §2.6: g7, g8, olive2, skin2, крест pelena3.
   */
  medic: {
    head: (grid, drop) => put(grid, 11, 1 + drop, block(10, `
....88....
..888888..
.888ZZ888.
.88ZZZZ87.
.8888ZZ87.
7766666665
76ssssss65
76s0ss0s65
`)),
    torso: block(16, `

......ssss......
o%%%%OOOOOO%%%%o
o%%%%OOOOOO%%%%o
o%%%%OOOOOO%%%%o
oOOOOOOOOOOOOOOo
oOOOOOOOOOOOOOOo
oOOOOOOOOOOOOOOo
oOOOOOOOOOOOOOOo
oooOOOOOOOOOOooo
.ooOOOOOOOOOOoo.
.oOO33333333OOo.
`),
    gun: ['4444', '4004', '4444', 'sssss'],
    legs: 'olive',
    front: (grid) => {
      // Ремень сумки olive1 через грудь, сумка с крестом, инъектор в руке.
      line(grid, 12, 12, 9, 15, 'o');
      put(grid, 6, 13, block(5, `
.8888
88888
8ZZZ8
8ZZZ8
88888
66666
`));
      put(grid, 22, 13, block(1, `
8
8
Z
8
8
`));
    },
    paint: { A: 'O', B: 'o', C: '3', H: '8', J: '7', F: 's', G: 'i', K: 'Z', E: '0' },
  },
};

// ──────────────────────────────────────────────────────────────── смерть

/*
 * Падение — общая для классов последовательность (человек падает одинаково):
 * откинулся → на коленях, голова висит → труп. Рисунок расписан знаками-ролями
 * (Paint класса): A/B/C — одежда свет/база/тень, H/J — убор свет/тень, F/G —
 * лицо/тень, E — глаз, K — знак класса, % — нашивка. Так класс узнаётся и
 * трупом: палитра и знак те же, что у живого. Крови нет: крест Медика —
 * единственное багровое у Отряда (§2.6), раны оперативника в [К] нет.
 */
const ARM_UP = block(6, `
A.....
AA....
BAAB..
.BAAB.
..BAAB
...BAA
`);

function deathArt(pose: 0 | 1 | 2): string {
  const grid = blank();
  if (pose === 0) {
    // Откинулся: руки вскинуты в стороны, голова запрокинута (рот раскрыт),
    // колени подломились внутрь — фигура ниже ростом.
    put(grid, 4, 5, ARM_UP);
    put(grid, SIZE - 4 - 6, 5, mirror(ARM_UP));
    put(grid, 12, 1, block(8, `
.HHHHHH.
HHHHHHHJ
HHHHHHJJ
KFFFFFG.
.EFF.EG.
.FFFFG..
.FCCCFG.
..FFFF..
`));
    put(grid, 10, 9, block(12, `
A%%%0BB0%%%B
A%%%0BB0%%%B
A000BBBB000B
ABBBBBBBBBC.
.BBBBBBBBBC.
.BBBBBBBBBC.
..BBBBBBBC..
..BBCCCCBB..
`));
    put(grid, 8, 17, block(16, `
....CCCCCCCC....
...BBBB..BBBB...
...BBBB..BBBB...
....BBB..BBB....
....BBB..BBB....
...BBB....BBB...
..BBB......BBB..
.CCC........CCC.
`));
  } else if (pose === 1) {
    // На коленях: голова висит — виден верх убора, руки волочатся.
    put(grid, 12, 11, block(8, `
.HHHHHH.
HHHHHHHJ
HHHHHHJJ
JHHHHHJJ
`));
    put(grid, 10, 15, block(12, `
A%%%0BB0%%%B
A%%%0BB0%%%B
A000BBBB000B
.BBBBBBBBBC.
.BBBBBBBBBC.
..BBBBBBBC..
..BBCCCCBB..
`));
    put(grid, 8, 17, block(2, `
AB
AB
BC
BC
CC
CC
`));
    put(grid, 22, 17, mirror(block(2, `
AB
AB
BC
BC
CC
CC
`)));
    put(grid, 8, 22, block(16, `
....CCCCCCCC....
...BBBB..BBBB...
...BBBB..BBBB...
..BBBB....BBBB..
..BBBB....BBBB..
..BBBB....BBBB..
..BBBB....BBBB..
..BBBB....BBBB..
.CCCCC....CCCCC.
.CCCCC....CCCCC.
`));
  } else {
    // Труп: лежит на спине, голова влево, лицо к оперативнику.
    put(grid, 2, 25, block(7, `
.HHHHH.
HHHHHHJ
HHFFGGJ
HFFEGGJ
HHFFGGJ
.JJJJJ.
`));
    put(grid, 9, 24, block(12, `
A%%%0BB0%%%B
A000BBBB000B
.BBBBBBBBBBA
.BBBBBBBBBBC
..BBBBBBBC..
..BBCCCCBB..
`));
    put(grid, 20, 25, block(12, `
.BBBB..BBBB.
.BBBB..BBBB.
.BBBB..BBBB.
.BBBB..BBBB.
CCCCC..CCCCC
`));
  }
  return lines(grid);
}

const DEATH_ART: readonly string[] = [deathArt(0), deathArt(1), deathArt(2)];

// ──────────────────────────────────────────────────────────── сборка кадров

/** Размер в клетках — как у врагов: текстура 32×32 на 0,75 × 0,75 (DESIGN §11.5). */
const CELLS = 0.75;
/**
 * Тот же размер наружу — потребителю проекции спрайта (указатель союзника вне
 * кадра, src/ui/hud/squad-pointers.ts §4.12.3; SUMWOLF-220). ДОКУМЕНТИРОВАННОЕ
 * ОТКЛОНЕНИЕ: файл — зона visuals; экспорт константы без правки ассета — чтобы
 * ui считал проекцию по тем же клеткам, что движок, а не по своей копии числа.
 */
export const OPERATIVE_CELLS: number = CELLS;

/**
 * Кадр дыхания (idle1): голова ниже на столько текселов. Один тексел холста —
 * с 4 клеток это ~1,4 px кадра: стоящий союзник «дышит», не меняя стойки.
 * Корпус и нашивка неподвижны — цвет места не ходит по кадру.
 */
const BREATH_DROP = 1;

/** Кадры класса: изданный набор (по порядку словаря) и кадр дыхания — он дописывается в конец словаря. */
interface ClassFrames {
  readonly frames: readonly string[];
  readonly breath: string;
}

/** Кадры одного класса (знак % ещё не расписан — место подставляется при сборке). */
function classFrames(art: ClassArt): ClassFrames {
  const [stand, step] = LEGS[art.legs];
  const body = (torso: string, drop = 0): Grid => {
    const grid = blank();
    art.back?.(grid);
    put(grid, TORSO_X, TORSO_Y, torso);
    art.head(grid, drop);
    return grid;
  };
  const idle = body(art.torso);
  const breath = body(art.torso, BREATH_DROP);
  const walk0 = body(art.torso);
  const walk1 = body(art.torso);
  const attack = body(GUN_TORSO(art.gun, art.torso));
  for (const grid of [idle, breath, walk0, walk1]) art.front?.(grid);
  // Швы нашивки — поверх корпуса и снаряжения, до ног.
  for (const grid of [idle, breath, walk0, walk1, attack]) put(grid, TORSO_X, 10, PATCH_SEAMS);
  put(idle, LEG_X, LEG_Y, stand);
  put(breath, LEG_X, LEG_Y, stand);
  put(walk0, LEG_X, LEG_Y, step);
  put(walk1, LEG_X, LEG_Y, mirror(step));
  put(attack, LEG_X, LEG_Y, stand);
  return {
    frames: [
      ...[idle, walk0, walk1, attack].map(lines),
      ...DEATH_ART.map((pose) => relabel(pose, art.paint)),
    ],
    breath: lines(breath),
  };
}

/*
 * ШВЫ НАШИВКИ — тёмная строка под нашивкой и тёмная грань к груди (g0, «шов»):
 * на светлом теле (мантия Храмовника) белая нашивка места 3 без шва сливается
 * с тканью. Сверху нашивку ограничивает просвет над плечом.
 */
const PATCH_SEAMS = block(16, `
.....0....0.....
.....0....0.....
.....0....0.....
.0000......0000.
`);

/**
 * Изданный набор кадр → имя, по порядку словаря: покой (базовый ключ — тот же
 * кадр, что OPERATIVE_IDLE_FRAMES[0]), шаг, атака, смерть.
 */
const FRAME_NAMES: readonly string[] = [
  OPERATIVE_IDLE_FRAMES[0],
  ...OPERATIVE_WALK_FRAMES,
  OPERATIVE_ATTACK_FRAME,
  ...OPERATIVE_DEATH_FRAMES,
];

/** Запись словаря спрайтов для оперативника: ключ, холст и токен нашивки места. */
export interface OperativeSpec {
  readonly key: string;
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly vMove: number;
  /** Токен нашивки — знак % шаблона. */
  readonly accent: Color;
  readonly art: string;
}

/**
 * Все записи оперативников: класс × место × кадр. Порядок устойчив (ростер,
 * места 0..4, кадры изданного набора), новые текстуры дописываются в конец
 * словаря спрайтов: id уже изданных не сдвигаются (sprites.ts). Кадры дыхания
 * (idle1) идут после всего изданного набора — все классы, все места.
 */
export function operativeSpecs(): OperativeSpec[] {
  if (SEAT_ACCENTS.length !== SQUAD_MAX) {
    throw new Error(`цветов мест ${SEAT_ACCENTS.length}, а мест в отряде ${SQUAD_MAX} (types.ts SQUAD_MAX)`);
  }
  const specs: OperativeSpec[] = [];
  const bake = (classId: OperativeClassId, frame: string, art: string): void => {
    if (!art.includes(ACCENT_SIGN)) {
      throw new Error(`оперативник «${classId}»: в кадре «${frame === '' ? 'покой' : frame}» нет нашивки места`);
    }
    SEAT_ACCENTS.forEach((accent, seat) => {
      specs.push({
        key: frame === '' ? operativeKey(classId, seat) : operativeFrameName(classId, seat, frame),
        size: SIZE,
        width: CELLS,
        height: CELLS,
        vMove: onFloor(CELLS),
        accent,
        art,
      });
    });
  };
  const painted = OPERATIVE_CLASSES.map((classId) => classFrames(ART[classId]));
  painted.forEach(({ frames }, index) => {
    frames.forEach((art, frame) => bake(OPERATIVE_CLASSES[index]!, FRAME_NAMES[frame]!, art));
  });
  painted.forEach(({ breath }, index) => bake(OPERATIVE_CLASSES[index]!, OPERATIVE_IDLE_FRAMES[1], breath));
  return specs;
}

/** Знак шаблона — тексел нашивки. */
export function isAccentSign(sign: string): boolean {
  return sign === ACCENT_SIGN;
}
