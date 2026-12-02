/**
 * Текстуры стен и двери — генераторы по палитре «П-32» (SUMWOLF-18, SUMWOLF-3).
 *
 * Набор по зонам Рейда: смена семейства стен должна ощущаться до появления
 * врага — «порядок → люди → логово» (DESIGN §2.5). Пол и потолок зон — таблица
 * сборщика, здесь — стены:
 *  - A «Рубеж» — порядок МИСП: бетонная кладка, стальные панели, дверь;
 *  - B «Рейдеры» — казармы (шлакоблок под штукатуркой, бытовой декор) и
 *    техническая зона (сталь, ржавчина, полоса «внимание»); складу хватает
 *    панелей WALL_METAL;
 *  - C «Логово» — обрастание Пелены на той же кладке: масса (GROWTH) и следы
 *    разряда (SPARK);
 *  - сожжённый город Краков, зоны D «Пепелище» / E «База Искр» / F «Огненный
 *    разлом» (§2.5.1, SUMWOLF-270) — свой словарь ash1–ash6 + g0–g6 + rust1–rust3:
 *    обгоревший кирпич, закопчённый бетон, оплавленный металл, обугленный брус
 *    и усиленная дверь базы. Глубину внутри города показывает доля обгоревшей
 *    кладки и стали, не цвет.
 * Лампы и прочий декор — после среза; движку достаточно интерфейса Texture
 * (ADR-0003).
 *
 * Правила цвета (docs/design/DESIGN.md):
 *  - только токены palette.ts (P) и РАЗРЕШЁННЫЕ преобразования §2.4 — здесь
 *    только дизеринг двух соседних токенов по Байеру; никакого смешения
 *    «в третий цвет». Дизер разных семейств — только на границе двух
 *    материалов (край обрастания, сносенная краска), одним-двумя текселями;
 *  - свет тёплый сверху (§2.7): светлые грани — верхние и левые, тени —
 *    нижние и правые;
 *  - зоны (§2.5): бетон и сталь — словарь зоны A «Рубеж», поэтому в них нет
 *    ни ржавчины, ни багрового; единственное цветное — янтарь разметки и знак
 *    МИСП на двери. Ржавчина и земля появляются в зоне B. Багровое — материал
 *    зоны C «Логово»: след разряда (WALL_PELENA_SPARK, WALL_PELENA_SPARK2) и
 *    сплошное обрастание (WALL_PELENA_GROWTH, WALL_PELENA_GROWTH2) — «багровое
 *    на стене = игрок глубоко». Токены — pelena1–pelena3 и не выше: `pelena4`
 *    на стенах запрещён (§2.5, §6 — он есть только у заглушки-ошибки),
 *    светящихся текселов нет (§2.7: разряд застывший, не лампа и не маяк);
 *  - подписи врагов (§2.6) стены их зоны не отбирают: в казармах нет earth3
 *    (светлое тряпьё рейдера), на стенах нет оливы и signal (форма и знак
 *    солдата), в логове нет кости g7 — Кукловода держит она. Подпись
 *    считается против стен зоны, где стоит враг;
 *  - затемнение по дистанции кадр НЕ запекает: его накладывает движок (§2.7).
 * Эти правила стен держит проверка при сборке таблицы (checkWall): словарь
 * зоны, подписи врагов, свет и прозрачность — ошибка падает при сборке.
 * Генерация детерминирована: шум — чистая функция координат (raster.ts),
 * рисунок разряда — чистая функция seed (pelena.ts).
 */
import { TRANSPARENT_PIXEL, pixelToRgb } from '../render/engine/pixel';
import { createTexture, TEX_SIZE, type Texture, type TexturePainter } from '../render/engine/texture';
import { P } from '../render/palette';
import { coreField, discharge, growthField, overgrowthField } from './pelena';
import { grain, noise, seeded, smoothNoise, speck } from './raster';
import { createFontM8 } from './font';
import {
  DOOR_BASE,
  DOOR_TEXTURE,
  WALL_BARRACKS,
  WALL_BARRACKS_ROOM,
  WALL_KRAKOW_BRICK,
  WALL_KRAKOW_CONCRETE,
  WALL_KRAKOW_METAL,
  WALL_KRAKOW_TIMBER,
  WALL_METAL,
  WALL_PELENA_GROWTH,
  WALL_PELENA_GROWTH2,
  WALL_PELENA_SPARK,
  WALL_PELENA_SPARK2,
  WALL_STONE,
  WALL_TECH,
} from './texture-ids';
import * as WALL_IDS from './texture-ids';

/*
 * Спрайты (враги, предметы) живут в sprites.ts — там же их словарь по
 * canonical-ключам. Отсюда они только перепубликуются: точка сборки и смоук
 * движка берут спрайтовые текстуры по пути assets/textures.
 */
export { createSpriteTextures, SPRITE_ENEMY, SPRITE_ITEM, SPRITE_MARKER } from './sprites';

/**
 * Id стен и двери — словарь один, листовой модуль texture-ids.ts (его же читают
 * данные карты). Отсюда константы берут движок и смоуки; переэкспорт держит
 * их одним числом на оба модуля.
 */
export {
  DOOR_BASE,
  DOOR_TEXTURE,
  WALL_BARRACKS,
  WALL_BARRACKS_ROOM,
  WALL_KRAKOW_BRICK,
  WALL_KRAKOW_CONCRETE,
  WALL_KRAKOW_METAL,
  WALL_KRAKOW_TIMBER,
  WALL_METAL,
  WALL_PELENA_GROWTH,
  WALL_PELENA_GROWTH2,
  WALL_PELENA_SPARK,
  WALL_PELENA_SPARK2,
  WALL_STONE,
  WALL_TECH,
} from './texture-ids';

/**
 * Seed рисунков разряда (pelena.ts): по одному на текстуру, подобраны по дампу
 * из 24 кандидатов — разные силуэты (наискось через стену и отвесный с крюком),
 * чтобы чередование двух следов на соседних клетках не читалось как узор обоев.
 */
const PELENA_SPARK_SEED = 10305;
const PELENA_SPARK2_SEED = 10320;

/** Столбец внутри блока (0..31) с учётом перевязки швов: нечётные ряды сдвинуты на 16. */
function blockColumn(x: number, y: number): number {
  return (x + ((y >> 4) & 1) * 16) & 31;
}

/** Шов кладки: два нижних ряда каждого ряда блоков или стык блоков по вертикали. */
function concreteJoint(x: number, y: number): boolean {
  return (y & 15) >= 14 || blockColumn(x, y) >= 30;
}

/**
 * Бетонная кладка МИСП: блоки 32×16 в перевязке, швы, светлая кромка
 * сверху-слева, тень снизу-справа, сколы. Тон блока меняется от блока к блоку.
 *
 * Функция, а не художник: след разряда Пелены (paintPelenaSpark) кладёт свои
 * слои на тот же бетон и берёт базу отсюда — текстура стены непрозрачна.
 */
function concrete(x: number, y: number): number {
  const course = y >> 4; // ряд кладки
  const shifted = x + (course & 1) * 16; // перевязка швов
  const lx = shifted & 31;
  const ly = y & 15;
  if (ly >= 14 || lx >= 30) return grain(P.G1, P.G2, x, y, 31, 0.25); // шов
  const tone = noise(shifted >> 5, course, 11); // тон блока
  let color =
    tone < 0.5
      ? grain(P.G3, P.G4, x, y, 23, 0.3 + tone, 0.6)
      : grain(P.G4, P.G5, x, y, 23, (tone - 0.5) * 0.8, 0.6);
  if (noise(x, y, 41) > 0.93) color = P.G5; // светлые вкрапления заполнителя
  if (ly === 0 || lx === 0) color = P.G5; // свет сверху-слева
  if (ly === 1) color = grain(P.G4, P.G5, x, y, 47, 0.3);
  if (ly === 13 || lx === 29) color = P.G2; // тень кромки
  if (speck(x, y, 37, 0.015)) color = P.G2; // скол
  return color;
}

const paintConcrete: TexturePainter = concrete;

/**
 * Металлические панели 32×32: швы, горизонтальная фактура, заклёпки со
 * бликом, царапина. Темнее бетона — «сталь-тёмная», gunmetal.
 */
const paintMetal: TexturePainter = (x, y) => {
  const px = x & 31;
  const py = y & 31;
  if (px < 2 || py < 2) return grain(P.G1, P.G2, x, y, 51, 0.2); // шов панели
  // Заклёпка: блик слева-сверху, тень справа-снизу.
  for (const cx of [6, 25]) {
    for (const cy of [6, 25]) {
      const ox = px - cx;
      const oy = py - cy;
      if (Math.abs(ox) <= 1 && Math.abs(oy) <= 1) return ox > 0 || oy > 0 ? P.G1 : P.G6;
    }
  }
  const panel = noise(x >> 5, y >> 5, 5); // тон панели
  const brushed = noise(0, y, 7); // горизонтальные полосы
  let color = grain(
    P.G2,
    P.G3,
    x,
    y,
    9,
    0.4 + panel * 0.2 + (brushed - 0.5) * 0.3,
    0.3,
  );
  if (py === 2 || px === 2) color = P.G4; // кромка панели: свет сверху-слева
  if (py === 31 || px === 31) color = P.G1; // тень у шва
  // Царапина: диагональ.
  if (py - 4 === ((px * 3) & 31) && px > 8 && px < 20) color = P.G5;
  return color;
};

/**
 * Полоса пояса двери, px: шаг ленты 12. Дверь — одна клетка шириной, стыков
 * с соседней лентой у неё нет, поэтому шаг — как в приёме §4.4.
 */
const DOOR_HAZARD_BAND = 6;
/**
 * Полоса ленты на стене техзоны, px. Период ленты — две полосы, и он обязан
 * делить сторону клетки (64): стена идёт клетками встык, каждая — вся текстура,
 * и при шаге 12 (период 12 не делит 64) диагональ рвётся на каждой границе
 * клеток. Шаг 8 — период 16: лента соседних клеток одна, без шва.
 */
const TECH_HAZARD_BAND = 8;

/**
 * Лента-разметка «внимание» (приём DESIGN §4.4): диагональ amber / g0, полоса
 * шириной `band` px.
 */
function hazard(x: number, y: number, band: number): number {
  return (((x + y) / band) | 0) & 1 ? P.AMBER : P.G0;
}

/**
 * Дверь: стальная рама, полотно из вертикальных панелей, полоса разметки и
 * знак МИСП (misp1 — заливка, misp2 — линия).
 */
const paintDoor: TexturePainter = (x, y) => {
  if (x < 3 || x > 60 || y < 3 || y > 60) return P.G1; // рама
  if (y >= 28 && y < 36) return hazard(x, y, DOOR_HAZARD_BAND); // полоса «внимание»
  // Знак МИСП: полоса misp1 с линией misp2 — разорванной, как трафарет.
  if (y >= 9 && y <= 11 && x >= 12 && x <= 51) {
    return y !== 10 ? P.MISP1 : ((x >> 3) & 1) ? P.MISP2 : P.MISP1;
  }
  const lx = x & 7;
  if (lx === 0) return P.G2; // стык панелей
  let color = grain(P.G3, P.G4, x, y, 13, 0.3, 0.3);
  if (lx === 1) color = P.G4; // светлая грань панели
  // Заклёпки по верхней и нижней кромке полотна.
  if ((y === 6 || y === 57) && (x & 7) === 4) color = P.G5;
  return color;
};

/** Серая шкала «П-32» по возрастанию света: копоть сдвигает токен на ступень вниз. */
const GREY_RAMP: readonly number[] = [P.G0, P.G1, P.G2, P.G3, P.G4, P.G5, P.G6, P.G7, P.G8];

/** На ступень темнее в серой шкале; токен другого семейства — как есть. */
function darkerStep(color: number): number {
  const index = GREY_RAMP.indexOf(color);
  return index > 0 ? GREY_RAMP[index - 1]! : color;
}

/**
 * Пояса следа разряда — пороги полей pelena.ts, тексели. Ядро (channel > 0)
 * сужается вдоль канала; всё остальное отсчитывается от его края.
 */
const SPARK_CORE_SOFT = 0.6; // край ядра: дизер pelena2 → pelena3
const SPARK_HALO = 0.8; // тёмно-багровое гало вокруг ядра
const SPARK_CHAR = 0.9; // обугленная кайма: чистый g0
const SPARK_CHAR_FADE = 0.7; // дизер каймы в бетон и копоть
const SPARK_SOOT = 5; // радиус копоти вокруг канала
/** Плотность обрастания (growthField): масса — выше, нет — ниже. */
const GROWTH_MASS = 0.45;
const GROWTH_FRINGE = 0.15;
/** Дальность жилы по шву от массы обрастания, тексели. */
const VEIN_REACH = 10;

/**
 * Жила обрастания по шву кладки: Пелена растекается от массы по стыкам блоков.
 * Штрих `pelena2` гаснет с удалением от массы и рвётся шумом на отрезки —
 * сплошная линия по всему шву читалась бы красной затиркой.
 */
function jointVein(x: number, y: number, base: number, mass: readonly number[]): number {
  let reach = Infinity;
  for (let k = 0; k < mass.length; k += 2) {
    const distance = Math.hypot(mass[k]! - x, mass[k + 1]! - y);
    if (distance < reach) reach = distance;
  }
  const strength = 1 - reach / VEIN_REACH;
  return strength > 0 && noise(x >> 1, y >> 1, 331) < strength * 1.3 ? P.PELENA2 : base;
}

/**
 * След разряда Пелены на бетоне кладки (SUMWOLF-103). База — та же кладка, что
 * у WALL_STONE (concrete): ряды совпадают с соседними клетками тексель в
 * тексель, поэтому след читается как «удар в эту стену», а не другая стена.
 *
 * Слои, снизу вверх:
 *  - копоть: бетон вокруг канала темнеет на ступень серой шкалы, у канала —
 *    на две. Дизером, без новых токенов (§2.4 п. 2);
 *  - обрастание (growthField): масса `pelena1` с зерном `pelena2`, край — дизер
 *    в бетон; от массы по швам кладки расходятся жилы `pelena2` — Пелена
 *    течёт в стыках;
 *  - канал (coreField): обугленная кайма `g0` → гало `pelena2` → ядро `pelena3`
 *    с дизерным краем. Чёрная кайма держит яркость ядра: `pelena4` на стене
 *    запрещён, и без неё ядро — самый светлый токен зоны C.
 *
 * Светящихся текселов нет — маски fullbright у текстуры нет: след затемняется
 * по дистанции со всей стеной. Яркость здесь даёт только контраст ядра с
 * каймой и бетоном.
 */
function paintPelenaSpark(seed: number): Texture {
  const segments = discharge(seed);
  const core = coreField(segments);
  const growth = growthField(seed, segments);
  // Точки массы обрастания — от них расходятся жилы по швам.
  const mass: number[] = [];
  for (let i = 0; i < growth.length; i++) {
    if (growth[i]! > GROWTH_MASS) mass.push(i % TEX_SIZE, Math.floor(i / TEX_SIZE));
  }
  const charEdge = -(SPARK_HALO + SPARK_CHAR);
  return createTexture(TEX_SIZE, TEX_SIZE, (x, y) => {
    const channel = core[y * TEX_SIZE + x]!;
    const field = growth[y * TEX_SIZE + x]!;
    let color = concrete(x, y);
    if (channel > -SPARK_SOOT) {
      color = grain(color, darkerStep(color), x, y, 303, (1 + channel / SPARK_SOOT) * 0.9);
    }
    if (channel > -SPARK_SOOT / 2) {
      const near = 1 + channel / (SPARK_SOOT / 2);
      color = grain(color, darkerStep(darkerStep(color)), x, y, 307, near * 0.9);
    }
    if (field > GROWTH_FRINGE) {
      // Край обрастания — дизер бетона в pelena1; масса — pelena1 с зерном pelena2.
      const intoMass = (field - GROWTH_FRINGE) / (GROWTH_MASS - GROWTH_FRINGE);
      color =
        field > GROWTH_MASS
          ? grain(P.PELENA1, P.PELENA2, x, y, 313, 0.1)
          : grain(color, P.PELENA1, x, y, 317, intoMass);
    } else if (concreteJoint(x, y) && mass.length > 0) {
      color = jointVein(x, y, color, mass);
    }
    const charFadeEdge = charEdge - SPARK_CHAR_FADE;
    if (channel > charFadeEdge) {
      color = grain(color, P.G0, x, y, 337, (channel - charFadeEdge) / SPARK_CHAR_FADE);
    }
    if (channel > charEdge) color = P.G0;
    if (channel > -SPARK_HALO) color = P.PELENA2;
    if (channel > 0) {
      // Ядро с дизерным краем: у края (0..SPARK_CORE_SOFT) pelena3 чередуется с гало.
      color =
        channel > SPARK_CORE_SOFT
          ? P.PELENA3
          : grain(P.PELENA2, P.PELENA3, x, y, 347, channel / SPARK_CORE_SOFT);
    }
    return color;
  });
}

// ────────────────────────── Зона B «Рейдеры»: казармы ──────────────────────────

/**
 * Голый шлакоблок: тёмно-серый с порами и светлыми зёрнами заполнителя. Виден
 * там, где штукатурка сбита.
 */
function cinder(x: number, y: number, tone: number): number {
  let color = grain(P.G3, P.G4, x, y, 521, 0.3 + tone * 0.3, 0.5);
  if (speck(x, y, 523, 0.07)) color = P.G2; // пора
  if (speck(x, y, 541, 0.03)) color = P.G5; // светлое зерно
  return color;
}

/** Тень по краю скола, тексели: край уходит в глубину, к блоку. */
const PEEL_RING = 1.3;
/** Деформация края скола, тексели. */
const PEEL_WARP = 7;

/**
 * Сколы штукатурки — центры и радиусы, тексели. Три на стену, не по швам и не
 * в один ряд: соседние клетки показывают ту же текстуру, и сколы, собранные в
 * линию, читались бы фризом.
 */
const PEELS: readonly (readonly [number, number, number])[] = [
  [18, 30, 7.5],
  [50, 53, 5],
  [45, 9, 3.5],
];

/** Ржавые потёки из-под потолка: [столбец, длина], тексели — сырой верх стены. */
const RUST_DRIPS: readonly (readonly [number, number])[] = [
  [30, 19],
  [57, 13],
];

/** Ржавый потёк по штукатурке: колонна в два текселя, конец дизерится в стену. */
function rustDrip(x: number, y: number, base: number): number {
  for (const [column, length] of RUST_DRIPS) {
    if (y >= length) continue;
    const offset = x - (column + Math.round((noise(column, y >> 2, 547) - 0.5) * 3));
    if (offset < 0 || offset > 1) continue;
    const rust = grain(P.RUST1, P.RUST2, x, y, 557, 0.25);
    return grain(base, rust, x, y, 563, (length - y) / 4); // граница двух материалов
  }
  return base;
}

/**
 * Штукатурка казарм (SUMWOLF-3): шлакоблок 16×8 в перевязке под тонким земляным
 * слоем — дешевле и мельче кладки МИСП, «люди, а не порядок». Блок меньше
 * блока МИСП вдвое, поэтому с дистанции стена читается более частой сеткой.
 *
 * Земля — в двух ступенях: earth2 — штукатурка (свет сверху-слева), earth1 —
 * швы, сырость и грязь у пола. earth3 здесь НЕТ, и это правило, а не вкус:
 * светлое тряпьё рейдера — earth3, с кожей это его подпись (§2.6), не меньше
 * трети силуэта. На стене с earth3 она бы пропала — врага держит разница с
 * землёй стены по светлоте. Олива и signal — форма и знак солдата — сюда не
 * входят так же.
 */
function barracks(x: number, y: number): number {
  const course = y >> 3; // ряд кладки
  const shifted = x + (course & 1) * 8; // перевязка швов
  const lx = shifted & 15;
  const ly = y & 7;
  const tone = noise((shifted >> 4) & 3, course, 443); // тон блока — сквозь штукатурку
  let color = grain(P.EARTH1, P.EARTH2, x, y, 449, 0.8 + tone * 0.18, 0.3);
  if (lx === 0 || ly === 0) color = P.EARTH2; // свет сверху-слева
  // Сырость: тёмные потёки сверху, к полу слабеют.
  const damp = smoothNoise(x, 0, 467, 8, TEX_SIZE);
  if (damp > 0.62) color = grain(P.EARTH1, color, x, y, 479, ((damp - 0.62) / 0.38) * (1 - y / TEX_SIZE) * 1.1);
  color = rustDrip(x, y, color);
  // Сбита штукатурка: голый блок, край скола уходит в тень.
  const wx = x + (smoothNoise(x, y, 487, 8, TEX_SIZE) - 0.5) * PEEL_WARP;
  const wy = y + (smoothNoise(x, y, 491, 8, TEX_SIZE) - 0.5) * PEEL_WARP;
  for (const [cx, cy, radius] of PEELS) {
    const dx = Math.abs(wx - cx);
    // Стык клеток: скол у края текстуры не рвётся — расстояние через край.
    const distance = Math.hypot(Math.min(dx, TEX_SIZE - dx), wy - cy);
    if (distance < radius) color = distance < radius - PEEL_RING ? cinder(x, y, tone) : P.G2;
  }
  if (smoothNoise(x, y, 499, 8, TEX_SIZE) > 0.86) color = P.G3; // мелкие сколы
  if (y > 52) color = grain(P.EARTH1, color, x, y, 503, ((y - 52) / 12) * 0.7); // грязь у пола
  if (ly === 7 || lx === 15) color = P.EARTH1; // шов глубже штукатурки
  if (speck(x, y, 509, 0.012)) color = P.EARTH1;
  return color;
}

const paintBarracks: TexturePainter = barracks;

/** Прямоугольник в текселях стены: декор казарм задан такими, а не полем. */
interface WallRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const inRect = (rect: WallRect, x: number, y: number): boolean =>
  x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;

/** Номерная табличка: эмалированная, четыре винта, тёмные цифры. */
const PLATE: WallRect = Object.freeze({ x: 5, y: 14, width: 22, height: 12 });
/** Номер на табличке — «07»: цифра Узла МИСП 7-Б, где идёт Рейд. */
const PLATE_NUMBER = '07';
/** Отступ цифр от левого верхнего угла таблички, тексели. */
const PLATE_TEXT_AT: readonly [number, number] = [5, 3];
/** Столбец ржавого потёка из-под таблички: отступ от её левого края. */
const PLATE_DRIP_AT = 3;

/** Полка: стальная доска на двух кронштейнах; ряд под доской — её тень на стене. */
const SHELF: WallRect = Object.freeze({ x: 33, y: 39, width: 29, height: 3 });
const SHELF_BRACKET_HEIGHT = 5;
/** Груз на полке — стоит на доске: нижний ряд каждой вещи — ряд над доской. */
const CRATE: WallRect = Object.freeze({ x: 34, y: 27, width: 10, height: 12 });
/** Стыки досок ящика — через столько рядов от его верха. */
const CRATE_PLANK = 4;
const CAN: WallRect = Object.freeze({ x: 46, y: 31, width: 5, height: 8 });
const RUSTY_CAN: WallRect = Object.freeze({ x: 52, y: 29, width: 5, height: 10 });
/** Бутыль: 3×10 текселей — около 9×31 см при клетке 2 м. */
const BOTTLE: WallRect = Object.freeze({ x: 59, y: 29, width: 3, height: 10 });
/** Ряды горлышка бутыли от её верха; следующий ряд — плечики. */
const BOTTLE_NECK = 3;

/**
 * Трафарет «М-8»: маска строки знаков (клетка 6×7, шаг 6). Цифры таблички
 * набираются шрифтом кадра (§3.1): нарисованные от руки цифры на стене разошлись
 * бы с ним. Знак вне набора — ошибка данных, падает при сборке текстуры.
 */
function stencil(text: string): { width: number; height: number; at: (x: number, y: number) => boolean } {
  const atlas = createFontM8();
  const width = text.length * atlas.advance;
  const height = atlas.glyphH;
  const ink = new Uint8Array(width * height);
  [...text].forEach((sign, index) => {
    const glyph = atlas.glyphs.get(sign);
    if (glyph === undefined) throw new Error(`Трафарет стены: знак «${sign}» вне набора «М-8»`);
    for (let row = 0; row < glyph.height; row++) {
      const bits = glyph.rows[row]!;
      for (let column = 0; column < glyph.width; column++) {
        if (((bits >> column) & 1) !== 0) ink[row * width + index * atlas.advance + column] = 1;
      }
    }
  });
  return { width, height, at: (x, y) => x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x] === 1 };
}

/**
 * Трафарет номера — один на модуль, считается при загрузке. Внутри сборки
 * таблицы ему делать нечего: таблица собирается на каждом рендере, а исполняемый
 * там трафарет ронял оптимизированный код движка — drawGlyph уходил в цикл
 * деоптимизаций, и текст HUD начинал аллоцировать (wiring-smoke, A4–A8).
 * Данные трафарета статичны: атлас «М-8» — чистые шаблоны, seed нет.
 */
const ROOM_NUMBER = stencil(PLATE_NUMBER);

/**
 * Стена казармы с номерной табличкой и полкой (SUMWOLF-3) — бытовой декор:
 * здесь живут люди. Табличка слева сверху, на уровне глаз; полка справа снизу,
 * с ящиком, двумя банками и бутылью. Всё поверх штукатурки (barracks);
 * свет и тени общие: сверху и слева свет, снизу и справа тень. Стена непрозрачна
 * — там, где декора нет, художник возвращает штукатурку, а не прозрачный тексель.
 */
function barracksRoomPainter(): TexturePainter {
  const number = ROOM_NUMBER;
  const plateBottom = PLATE.y + PLATE.height; // ряд под табличкой
  const shelfBottom = SHELF.y + SHELF.height; // ряд под доской
  return (x, y) => {
    const wall = barracks(x, y);
    if (inRect(PLATE, x, y)) {
      const px = x - PLATE.x;
      const py = y - PLATE.y;
      if (py === 0 || px === 0) return P.G6; // светлая грань эмали
      if (py === PLATE.height - 1 || px === PLATE.width - 1) return P.G3; // тёмная грань
      const screwX = px === 2 || px === PLATE.width - 3;
      const screwY = py === 2 || py === PLATE.height - 3;
      if (screwX && screwY) return P.G2;
      if (number.at(px - PLATE_TEXT_AT[0], py - PLATE_TEXT_AT[1])) return P.G1;
      return grain(P.G5, P.G6, x, y, 601, 0.12);
    }
    if (y === plateBottom && x > PLATE.x && x < PLATE.x + PLATE.width) return P.EARTH1; // тень на стене
    const below = y - plateBottom;
    if (below > 1 && below <= 5 && x === PLATE.x + PLATE_DRIP_AT) {
      // Ржавый потёк из-под нижнего края; конец дизерится в штукатурку.
      return grain(wall, grain(P.RUST1, P.RUST2, x, y, 607, 0.3), x, y, 611, 1 - (below - 2) / 3);
    }
    if (inRect(SHELF, x, y)) {
      const row = y - SHELF.y;
      return row === 0 ? P.G5 : row === 1 ? P.G3 : P.G1; // доска: свет сверху, тень снизу
    }
    const sx = x - SHELF.x;
    if (y === shelfBottom && sx >= 0 && sx < SHELF.width) return P.EARTH1; // тень доски
    const under = y - shelfBottom;
    if (under >= 1 && under <= SHELF_BRACKET_HEIGHT) {
      if (sx === 2 || sx === SHELF.width - 4) return P.G4; // кронштейн: светлая стойка
      if (sx === 3 || sx === SHELF.width - 3) return P.G2; // и её тень
    }
    if (y < SHELF.y) {
      if (inRect(CRATE, x, y)) {
        // Ящик — тёмное дерево: земляной штукатурки в нём нет, силуэт на ней
        // держит светлота (earth1 против earth2), а не зерно стены.
        if (y === CRATE.y || x === CRATE.x) return P.EARTH2; // светлые грани: свет сверху-слева
        if (x === CRATE.x + 3 || x === CRATE.x + 7) return P.RUST2; // стальные обручи
        if (x === CRATE.x + 4 || x === CRATE.x + 8) return P.RUST1; // тень обруча справа
        if ((y - CRATE.y) % CRATE_PLANK === CRATE_PLANK - 1) return P.RUST1; // стык досок
        return P.EARTH1;
      }
      if (inRect(CAN, x, y)) return can(x, y, CAN, 3, P.RUST2);
      if (inRect(RUSTY_CAN, x, y)) return can(x, y, RUSTY_CAN, 4, P.RUST3);
      if (inRect(BOTTLE, x, y)) {
        const bx = x - BOTTLE.x;
        const by = y - BOTTLE.y;
        if (by < BOTTLE_NECK) return bx === 1 ? P.G4 : wall; // горлышко
        if (by === BOTTLE_NECK) return P.G5; // плечики
        if (bx === 0) return P.G5; // блик
        if (bx === 2) return P.G1;
        return P.G2;
      }
    }
    return wall;
  };
}

/** Банка на полке: корпус, светлая крышка, этикетка в `labelAt` рядов от крышки. */
function can(x: number, y: number, rect: WallRect, labelAt: number, label: number): number {
  const row = y - rect.y;
  if (row === 0) return P.G5;
  if (row === rect.height - 1) return P.G2;
  if (row === labelAt || row === labelAt + 1) return label;
  return rect === CAN ? P.G4 : grain(P.RUST1, P.RUST2, x, y, 617, 0.5);
}

// ─────────────────────── Зона B «Рейдеры»: техническая зона ───────────────────────

/** Труба у потолка: ряды 1..6; ряд 7 — её тень на стене. */
const TECH_PIPE_BOTTOM = 7;
/** Стык пластин: тень на этом ряду, светлая грань нижней пластины — на следующем. */
const TECH_PLATE_SEAM = 28;
/** Верх пластин (ряд после тени трубы): ряд 8..27 и 29..48 — верхняя и нижняя пластины. */
const TECH_PLATE_TOP = 8;
const TECH_PLATE_BOTTOM = 49;
/** Полоса «внимание»: ряды 51..56. Стоит у цоколя — ниже пояса двери, с ним не спорит. */
const TECH_HAZARD_TOP = 50;
const TECH_HAZARD_BOTTOM = 57;
/**
 * Износ ленты — порог поля: выше краска снесена до металла с ржавчиной (около
 * 40 % её площади). Целая лента на каждой стене была бы сплошной янтарной
 * нитью вдоль всего коридора — ярче врага (§1.1: янтарь — «смотри сюда»).
 */
const TECH_HAZARD_WEAR = 0.55;
/** Ширина дизера между краской и снесенным местом. */
const TECH_HAZARD_WEAR_EDGE = 0.04;
/** Болты 2×2: колонки 2–3 в каждой половине пластины (32 текселя), ряды 3–4 и 15–16 от её верха. */
const TECH_BOLT_COLUMN = 2;
const TECH_BOLT_ROWS: readonly number[] = [3, 15];
/** Длина ржавого потёка из-под болта, рядов. */
const TECH_RUST_LENGTH = 8;

/**
 * Болт с ржавым кольцом и потёком. `column` — от левого края половины пластины,
 * `row` — от её верха; null — тексель не болта. Болт: блик слева-сверху, тень
 * справа-снизу (как заклёпки WALL_METAL); вокруг кольцо ржавчины; из-под левой
 * колонки вниз идёт потёк — сплошной вверху, внизу рвётся.
 */
function techBolt(x: number, y: number, column: number, row: number): number | null {
  const c = column - TECH_BOLT_COLUMN;
  for (const top of TECH_BOLT_ROWS) {
    const r = row - top;
    if (c >= 0 && c <= 1 && r >= 0 && r <= 1) return c === 1 || r === 1 ? P.G1 : P.G6;
    if (c >= -1 && c <= 2 && r >= -1 && r <= 2) return speck(x, y, 691, 0.3) ? P.RUST2 : P.RUST1;
    if (c !== 0 || r < 3 || r >= 3 + TECH_RUST_LENGTH) continue;
    const fade = 1 - (r - 3) / TECH_RUST_LENGTH;
    if (r <= 5 || noise(x, r, 701) < 0.35 + fade * 0.6) {
      return speck(x, y, 709, 0.25) ? P.RUST2 : P.RUST1;
    }
  }
  return null;
}

/** Цоколь: тёмная сталь с ржавчиной — ею же забирает снесенная краска ленты. */
function plinth(x: number, y: number): number {
  let color: number = grain(P.G1, P.G2, x, y, 647, 0.5);
  if (speck(x, y, 653, 0.1)) color = P.RUST1;
  if (speck(x, y, 659, 0.05)) color = P.RUST2;
  return color;
}

/**
 * Стена технической зоны (SUMWOLF-3): стальные пластины с болтами, труба у
 * потолка, ржавые потёки и полоса «внимание» у цоколя — та же лента, что на
 * двери. Пластины грязнее панелей WALL_METAL (словарь зоны A — без ржавчины).
 * Лента стоит низко, а не по пояс, как у двери, и сношена до металла: дверь
 * обязана оставаться узнаваемой, а целая нить янтаря по каждой стене была бы
 * лентой «смотри сюда» (§1.1) вокруг всей зоны — заметнее врага.
 */
const paintTech: TexturePainter = (x, y) => {
  // Труба у потолка: блик сверху, тень под ней, хомуты каждые 16 текселей.
  if (y <= TECH_PIPE_BOTTOM) {
    if (y === 0 || y === TECH_PIPE_BOTTOM) return P.G1;
    if ((x & 15) >= 13) return y === 1 ? P.G6 : grain(P.G3, P.G4, x, y, 631, 0.5);
    if (y === 1) return P.G5;
    if (y <= 4) return grain(P.G2, P.G3, x, y, 637, 0.55, 0.3);
    return P.G1;
  }
  // Полоса «внимание» в рамке: светлые грани сверху и снизу, сама — тень в стыке.
  if (y >= TECH_HAZARD_TOP) {
    if (y === TECH_HAZARD_TOP || y === TECH_HAZARD_BOTTOM + 1) return P.G4;
    if (y === TECH_HAZARD_BOTTOM) return P.G1;
    if (y < TECH_HAZARD_BOTTOM) {
      if (hazard(x, y, TECH_HAZARD_BAND) === P.G0) return P.G0;
      const worn = smoothNoise(x, y, 641, 8, TEX_SIZE);
      if (worn > TECH_HAZARD_WEAR) return plinth(x, y); // краски нет
      // Край износа — граница двух материалов.
      return worn > TECH_HAZARD_WEAR - TECH_HAZARD_WEAR_EDGE ? grain(P.AMBER, plinth(x, y), x, y, 643, 0.5) : P.AMBER;
    }
    // Цоколь: грязь от пола поверх тёмной стали.
    const color = plinth(x, y);
    return y > 60 && speck(x, y, 661, 0.12) ? P.EARTH1 : color;
  }
  if (y === TECH_PLATE_TOP) return P.G3;
  if (y === TECH_PLATE_SEAM) return P.G1;
  if (y === TECH_PLATE_SEAM + 1) return P.G4;
  if (y === TECH_PLATE_BOTTOM) return P.G1;
  const bolt = techBolt(x, y, x & 31, y < TECH_PLATE_SEAM ? y - TECH_PLATE_TOP : y - TECH_PLATE_SEAM - 1);
  if (bolt !== null) return bolt;
  let color = grain(P.G3, P.G4, x, y, 673, 0.2 + (noise(0, y, 677) - 0.5) * 0.3, 0.35);
  if (speck(x, y, 683, 0.01)) color = P.G4; // царапины
  // Грязь от пола: брызги, выше — реже.
  if (y > 40 && speck(x, y, 719, ((y - 40) / (TECH_PLATE_BOTTOM - 40)) * 0.1)) color = P.EARTH1;
  return color;
};

// ───────────────────────── Зона C «Логово»: обрастание ─────────────────────────

/**
 * Seed рисунков сплошного обрастания (pelena.ts): по одному на текстуру,
 * подобраны по развёртке 600 сидов (tmp/visuals/zones/seed-scan.mjs). В обоих
 * масса занимает около 57 % стены и снизу её больше, чем сверху: 7044 — языки,
 * поднимающиеся с пола (34 / 42 / 68 / 83 % по четвертям сверху вниз), 7454 —
 * пятна по всей стене (48 / 58 / 59 / 68 %). Рисунки разные, чтобы чередование
 * на соседних клетках не читалось узором обоев.
 */
const PELENA_GROWTH_SEED = 7044;
const PELENA_GROWTH2_SEED = 7454;

/** Порог массы: выше — Пелена затянула кладку. */
const OVERGROWTH_MASS_EDGE = 0.5;
/** Откуда кладка темнеет (копоть и сырость под обрастанием). */
const OVERGROWTH_SOOT = 0.28;
/** Край жилы и её ядро: пороги гребня поля. */
const OVERGROWTH_VEIN_EDGE = 0.86;
const OVERGROWTH_VEIN_CORE = 0.982;
/** Светлое пятно массы: рябь выше порога — pelena2, ниже порога на эту ширину — дизер. */
const OVERGROWTH_MOTTLE_LIGHT = 0.58;
const OVERGROWTH_MOTTLE_EDGE = 0.08;
/** Доля светлого зерна в тёмной массе и в светлом пятне: масса остаётся чёрно-багровой. */
const OVERGROWTH_GRAIN = 0.08;
const OVERGROWTH_LIGHT_GRAIN = 0.72;

/**
 * Сплошное обрастание на бетоне кладки (SUMWOLF-3) — стена логова. База — та
 * же кладка, что WALL_STONE (concrete): ряды совпадают с соседними клетками.
 *
 * Слои, снизу вверх:
 *  - кладка вне массы, темнее на ступень к обрастанию — копоть и сырость;
 *  - край: один тексель дизера кладки в pelena1 — силуэт массы резкий, а не
 *    пятно шума (читаемость силуэта прежде детализации);
 *  - масса pelena1 с зерном pelena2 и светлыми пятнами pelena2 (рябь поля);
 *    верхний край массы ловит свет — pelena2;
 *  - жилы pelena2 с ядром pelena3 — разветвления внутри массы.
 *
 * Канала разряда нет: след разряда — другой материал (WALL_PELENA_SPARK).
 * `pelena4` на стене запрещён (§2.5); кости g6/g7 здесь нет — наросты Кукловода
 * остаются его подписью (§2.6). Светящихся текселов нет: стена темнеет по
 * дистанции со всем кадром.
 */
function paintPelenaGrowth(seed: number): Texture {
  const { mass, vein, mottle } = overgrowthField(seed);
  const mottleEdge = OVERGROWTH_MOTTLE_LIGHT - OVERGROWTH_MOTTLE_EDGE;
  /**
   * Тексель в массе? Сосед по горизонтали берётся через край: клетка стены —
   * вся текстура, и на стыке клеток край без шва. По вертикали края нет — стена
   * одна клетка в высоту: ряд за верхней или нижней кромкой — не масса.
   */
  const solid = (x: number, y: number): boolean =>
    y >= 0 && y < TEX_SIZE && mass[y * TEX_SIZE + (x & (TEX_SIZE - 1))]! > OVERGROWTH_MASS_EDGE;
  return createTexture(TEX_SIZE, TEX_SIZE, (x, y) => {
    const index = y * TEX_SIZE + x;
    const density = mass[index]!;
    if (density > OVERGROWTH_MASS_EDGE) {
      const light = mottle[index]!;
      let color = grain(
        P.PELENA1,
        P.PELENA2,
        x,
        y,
        751,
        light > OVERGROWTH_MOTTLE_LIGHT
          ? OVERGROWTH_LIGHT_GRAIN
          : light > mottleEdge
            ? ((light - mottleEdge) / OVERGROWTH_MOTTLE_EDGE) * OVERGROWTH_LIGHT_GRAIN
            : OVERGROWTH_GRAIN,
      );
      if (!solid(x, y - 1)) color = P.PELENA2; // верхний край ловит свет
      const ridge = vein[index]!;
      if (ridge > OVERGROWTH_VEIN_CORE) return P.PELENA3;
      if (ridge > OVERGROWTH_VEIN_EDGE) {
        color = grain(color, P.PELENA2, x, y, 757, (ridge - OVERGROWTH_VEIN_EDGE) / (1 - OVERGROWTH_VEIN_EDGE));
      }
      return color;
    }
    let color = concrete(x, y);
    if (density > OVERGROWTH_SOOT) {
      color = grain(color, darkerStep(color), x, y, 733, (density - OVERGROWTH_SOOT) / (OVERGROWTH_MASS_EDGE - OVERGROWTH_SOOT));
    }
    if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) {
      color = grain(color, P.PELENA1, x, y, 743, 0.5); // граница двух материалов
    }
    return color;
  });
}

// ─────────────────── Сожжённый город: зоны D/E/F (DESIGN §2.5.1, SUMWOLF-270) ───────────────────
//
// Словарь D/E/F не продолжает цепочку A → B → C: общий для трёх зон набор
// g0–g6, ash1–ash6, rust1–rust3. ash7 — только редкая кромка (не больше 10 %
// материала), ash8 — угли декора, в стенах запрещён. Ни янтаря (лампы —
// спрайты), ни знаков МИСП (база Искр их не получает). Правило держит checkWall.
//
// Общие приёмы листов: 64×64, непрозрачны, период по горизонтали 64 — шва между
// клетками нет; свет сверху-слева, тень снизу-справа; дистанционное затемнение
// в текстуру не запекается. Тёмные ступени ash не несут информацию одним
// контрастом: материал различим рисунком — кладка, швы, волокна.

/**
 * Маска ломаных трещин (64×64): 1 — ядро, 2 — край второго текселя. `count`
 * ходов из случайных точек по румбам из `dirs`, поворот на ±45° и одно
 * ветвление на ход; ширина 1–2 текселя. По горизонтали период 64: вышедший за
 * край ход продолжается с другой стороны; по вертикали обрывается (стена одна
 * клетка в высоту). Seed фиксирован — маска одна при каждом запуске (ADR-0003);
 * считается при загрузке модуля, не при сборке таблицы.
 */
function crackMask(seed: number, count: number, reach: number, dirs: readonly number[]): Uint8Array {
  const rnd = seeded(seed);
  const mask = new Uint8Array(TEX_SIZE * TEX_SIZE);
  const DX = [1, 1, 0, -1, -1, -1, 0, 1];
  const DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const pick = (): number => dirs[Math.floor(rnd() * dirs.length)]!;
  const put = (index: number, value: number): void => {
    if (mask[index] === 0) mask[index] = value;
  };
  const walk = (x0: number, y0: number, steps: number, wide: boolean): void => {
    let x = x0;
    let y = y0;
    let dir = pick();
    for (let i = 0; i < steps; i++) {
      x += DX[dir]!;
      y += DY[dir]!;
      if (y < 0 || y >= TEX_SIZE) return;
      const wx = x & (TEX_SIZE - 1);
      put(y * TEX_SIZE + wx, 1);
      if (wide) {
        // Второй тексель — поперёк хода: справа у вертикального, снизу у горизонтального.
        const ex = (wx + (DY[dir] !== 0 ? 1 : 0)) & (TEX_SIZE - 1);
        const ey = y + (DY[dir] === 0 ? 1 : 0);
        if (ey < TEX_SIZE) put(ey * TEX_SIZE + ex, 2);
      }
      if (rnd() < 0.3) dir = pick();
      if (i === steps >> 1 && rnd() < 0.6) walk(x, y, steps >> 1, wide);
    }
  };
  for (let n = 0; n < count; n++) {
    walk(Math.floor(rnd() * TEX_SIZE), Math.floor(rnd() * TEX_SIZE), reach + Math.floor(rnd() * reach), rnd() < 0.6);
  }
  return mask;
}

/** Все восемь румбов — трещины бетона. */
const ALL_DIRS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

/** Сторона кирпича и ряда кладки «Пепелища», тексели. */
const BRICK_W = 16;
const BRICK_H = 8;
/** Шов кладки, тексели. */
const BRICK_JOINT = 2;
/**
 * Порог поля копоти: выше — кирпич темнеет к ash1 (поле берётся в центре
 * кирпича, темнеют целые кирпичи). Одно поле масштаба 8: столбец кирпичей
 * получает свою пару узлов, так что копоть ложится на ОТДЕЛЬНЫЕ кирпичи
 * (§2.5.1) — около четверти кладки; соседние ряды делят узел, поэтому изредка
 * темнеет пара кирпичей сверху вниз. Максимум двух полей (16/8) при любом
 * пороге давал либо большинство (0,52 → 27/32), либо едва видную копоть
 * (0,74 → 10/32 при интенсивности 0,40) — SUMWOLF-270.
 */
const BRICK_SOOT_EDGE = 0.64;
/** Выцветшие пятна: порог поля, выше — зерно ash6. */
const BRICK_FADE_EDGE = 0.66;
/**
 * Сколы 2–5 текселей — [x, y, радиус, кромка ash7]: обнажают ash6; у трёх из
 * восьми верхне-левый тексель — редкая крупная кромка ash7 (§2.1).
 */
const BRICK_CHIPS: readonly (readonly [number, number, number, number])[] = [
  [13, 11, 2.2, 1],
  [47, 3, 1.4, 0],
  [28, 27, 2.6, 0],
  [58, 20, 1.3, 1],
  [6, 45, 2, 0],
  [38, 53, 1.6, 0],
  [52, 41, 2.4, 1],
  [21, 60, 1.2, 0],
];

/**
 * Обгоревший кирпич «Пепелища» (id 11): кирпичи 16×8 в перевязке через
 * полкирпича, шов 2 тексела ash1. Тон кирпича — шум между ash3 и ash5, с
 * перевесом тёмного ash3: стена обгоревшая, а не новая кладка. Верхняя и левая
 * кромка на ступень светлее (ash5, у светлых — ash6), низ и право — ash3.
 * Копоть — поле масштаба 8 в центре кирпича: темнеют целые кирпичи, а не
 * пятна поперёк кладки; копоть гасит и кромку. Выцветшие пятна — поле 16
 * с зерном ash6. Сколы обнажают ash6, единичные крупные кромки — ash7.
 * Правильной сетки трещин и светящихся швов нет.
 */
function krakowBrick(x: number, y: number): number {
  const course = y >> 3;
  const shifted = x + (course & 1) * (BRICK_W >> 1);
  const lx = shifted & (BRICK_W - 1);
  const ly = y & (BRICK_H - 1);
  if (ly >= BRICK_H - BRICK_JOINT || lx >= BRICK_W - BRICK_JOINT) return P.ASH1;
  // Индекс кирпича — по модулю четырёх: кирпич через край листа один (период 64).
  const index = (shifted >> 4) & 3;
  const tone = noise(index, course, 801) ** 2; // перевес тёмного: обгоревшая кладка, не новая
  let color = grain(P.ASH3, P.ASH5, x, y, 809, tone * 0.6, 0.25);
  const center = (index << 4) + (BRICK_W >> 1);
  const middle = (course << 3) + (BRICK_H >> 1);
  const soot = smoothNoise(center, middle, 821, 8, TEX_SIZE);
  const charred = soot > BRICK_SOOT_EDGE ? ((soot - BRICK_SOOT_EDGE) / (1 - BRICK_SOOT_EDGE)) * 1.4 : 0;
  if (ly === 0 || lx === 0) color = tone < 0.5 ? P.ASH5 : P.ASH6; // свет сверху-слева
  if (ly === BRICK_H - BRICK_JOINT - 1 || lx === BRICK_W - BRICK_JOINT - 1) color = P.ASH3; // тень снизу-справа
  if (speck(x, y, 839, 0.02)) color = P.ASH1; // выкрашенные ямки
  const fade = smoothNoise(x, y, 827, 16, TEX_SIZE);
  if (fade > BRICK_FADE_EDGE) color = grain(color, P.ASH6, x, y, 829, ((fade - BRICK_FADE_EDGE) / (1 - BRICK_FADE_EDGE)) * 0.5);
  if (charred > 0) color = grain(color, P.ASH1, x, y, 823, charred);
  for (const [chipX, chipY, radius, rim] of BRICK_CHIPS) {
    const distance = Math.hypot(x - chipX, y - chipY);
    if (distance >= radius) continue;
    color = rim === 1 && distance > radius - 1 && x <= chipX && y <= chipY ? P.ASH7 : P.ASH6;
  }
  return color;
}

/** Порог поля потёка: выше — копоть течёт с верхней кромки вниз (масштаб 16 — широкие, 8 — узкие длинные). */
const CONCRETE_DRIP_EDGE = 0.46;
const CONCRETE_DRIP_EDGE_NARROW = 0.66;
/** Длина потёка при поле 1, тексели. */
const CONCRETE_DRIP_REACH = 44;
const CONCRETE_DRIP_REACH_NARROW = 60;
/** Деформация края скола, тексели: скол не круг, а выщерблина. */
const CONCRETE_CHIP_WARP = 4;
/** Сколы бетона — [x, y, радиус]: внутри заполнитель g3/g4, кольцо — ash1. */
const CONCRETE_CHIPS: readonly (readonly [number, number, number])[] = [
  [20, 22, 5],
  [50, 50, 4],
  [9, 57, 3],
];
/** Трещины бетона: три ломаные по восьми румбам — не по блокам. */
const CONCRETE_CRACKS = crackMask(12901, 3, 22, ALL_DIRS);

/**
 * Закопчённый бетон (id 12): блоки 32×16 в перевязке, шов 2 текселя; база ash4
 * с долей ash2 (блоки тёмные, «закопчённые») и зерном ash2 (поры) и ash6
 * (зола). Свет сверху-слева — ash6, тень — ash2. Потёки копоти от верхней
 * кромки — два масштаба smoothNoise: поле 16 даёт широкие потёки, поле 8 —
 * узкие и длинные; поле 8 по длине рвёт поток. Трещины — маска crackMask (ядро
 * ash1, край ash2). Сколы — выщерблины с заполнителем g3/g4 в кольце ash1, не
 * чистый светлый бетон.
 */
function krakowConcrete(x: number, y: number): number {
  const course = y >> 4;
  const shifted = x + (course & 1) * 16;
  const lx = shifted & 31;
  const ly = y & 15;
  if (ly >= 14 || lx >= 30) return grain(P.ASH1, P.ASH2, x, y, 851, 0.3); // шов
  const tone = noise((shifted >> 5) & 1, course, 853); // тон блока — блок через край листа один
  // Доля ash2 мала и не проходит через половину: дизер 50/50 на растянутой грани читался бы шахматкой.
  let color = grain(P.ASH4, P.ASH2, x, y, 857, 0.1 + tone * 0.2, 0.2);
  if (speck(x, y, 859, 0.07)) color = P.ASH6; // зерно золы
  if (ly === 0 || lx === 0) color = P.ASH6;
  if (ly === 13 || lx === 29) color = P.ASH2;
  const along = smoothNoise(0, y, 877, 8, TEX_SIZE);
  const wide = (smoothNoise(x, 0, 869, 16, TEX_SIZE) - CONCRETE_DRIP_EDGE) * 2 * CONCRETE_DRIP_REACH;
  const narrow = (smoothNoise(x, 0, 887, 8, TEX_SIZE) - CONCRETE_DRIP_EDGE_NARROW) * 3 * CONCRETE_DRIP_REACH_NARROW;
  const drip = Math.max(wide, narrow);
  if (drip > 0 && y < drip) color = grain(color, P.ASH1, x, y, 881, (1 - y / drip) * (0.4 + along * 0.6));
  const crack = CONCRETE_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return P.ASH1;
  if (crack === 2) color = P.ASH2;
  const wx = x + (smoothNoise(x, y, 889, 8, TEX_SIZE) - 0.5) * CONCRETE_CHIP_WARP;
  const wy = y + (smoothNoise(x, y, 893, 8, TEX_SIZE) - 0.5) * CONCRETE_CHIP_WARP;
  for (const [chipX, chipY, radius] of CONCRETE_CHIPS) {
    const distance = Math.hypot(wx - chipX, wy - chipY);
    if (distance >= radius) continue;
    color = distance < radius - 1 ? grain(P.G3, P.G4, x, y, 883, 0.35 + noise(x >> 1, y >> 1, 895) * 0.4, 0.4) : P.ASH1;
  }
  return color;
}

/** Порог пятна окисла и потёка копоти на металле. */
const METAL_OXIDE_EDGE = 0.64;
const METAL_DRIP_EDGE = 0.6;
const METAL_DRIP_REACH = 28;
/** Порог поля сварного валика: выше — по шву идёт неровная цепочка ash6. */
const METAL_WELD_EDGE = 0.58;
/** Заклёпки 2×2 по четырём углам панели 32×32, тексели от её края. */
const METAL_RIVETS: readonly (readonly [number, number])[] = [
  [6, 6],
  [25, 6],
  [6, 25],
  [25, 25],
];
/** Доля сорванных заклёпок. */
const METAL_RIVET_TORN = 0.35;

/**
 * Оплавленный металл (id 13): панели 32×32 с неровным швом 2–3 текселя — линия
 * стыка ступенчато (по 8 текселей) отклоняется на 0–2 текселя, край части
 * панелей «проседает» вниз. База g2/ash4 с полосами вальцовки по горизонтали;
 * светлая грань панели g3 у шва сверху-слева, тень g1 снизу-справа. Сварной
 * валик — редкая неровная цепочка ash6 по шву, не белый specular. Пятна окисла
 * rust1/rust2, потёки копоти ash2, заклёпки 2×2, часть сорвана (ржавое гнездо).
 * Ни хрома, ни зеркальных бликов: шкала — g1–g4.
 */
function krakowMetal(x: number, y: number): number {
  const px = x & 31;
  const py = y & 31;
  const row = y >> 3;
  const column = x >> 3;
  // Сдвиг и ширина шва: ступенчато, независимо для вертикального и горизонтального стыка.
  const shiftV = Math.floor(noise(row, 0, 901) * 3);
  const widthV = 2 + Math.floor(noise(row, 1, 907) * 2);
  const shiftH = Math.floor(noise(0, column, 911) * 3);
  const widthH = 2 + Math.floor(noise(1, column, 919) * 2);
  const atV = (px - shiftV) & 31;
  const atH = (py - shiftH) & 31;
  if (atV < widthV || atH < widthH) {
    // Шов: тёмная щель; местами по нему — сварной валик ash6.
    if (noise(x >> 1, y >> 1, 929) < 0.12 && smoothNoise(x, y, 931, 16, TEX_SIZE) > METAL_WELD_EDGE) return P.ASH6;
    return grain(P.G1, P.G2, x, y, 937, 0.2);
  }
  const tone = noise(x >> 5, y >> 5, 941); // тон панели: тёмная (g2 с тёплыми крапинами) или окисленная (ash4 с серыми)
  const rolled = noise(0, y, 947); // полосы вальцовки
  const base = tone < 0.5 ? 0.1 + tone * 0.3 : 0.7 + (tone - 0.5) * 0.3;
  let color = grain(P.G2, P.ASH4, x, y, 953, base + (rolled - 0.5) * 0.16, 0.2);
  if (atV === widthV || atH === widthH) color = P.G3; // свет сверху-слева
  if (atV === 31 || atH === 31) color = P.G1; // тень снизу-справа
  for (const [rx, ry] of METAL_RIVETS) {
    const dx = px - rx;
    const dy = py - ry;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
    if (noise((x >> 5) * 4 + rx, (y >> 5) * 4 + ry, 957) < METAL_RIVET_TORN) {
      return dx > 0 && dy > 0 ? P.G1 : grain(P.RUST1, P.RUST2, x, y, 961, 0.3); // сорвано: ржавое гнездо
    }
    return dx > 0 || dy > 0 ? P.G1 : P.G4; // блик слева-сверху, тень справа-снизу
  }
  const oxide = smoothNoise(x, y, 967, 16, TEX_SIZE);
  if (oxide > METAL_OXIDE_EDGE) {
    // Край пятна — rust1, ядро — rust2: без «кольца» дизера вокруг пятна.
    const spread = (oxide - METAL_OXIDE_EDGE) / (1 - METAL_OXIDE_EDGE);
    color = grain(color, P.RUST1, x, y, 977, spread * 1.2);
    if (spread > 0.55) color = grain(color, P.RUST2, x, y, 971, (spread - 0.55) / 0.45);
  }
  const drip = (smoothNoise(x, 0, 983, 16, TEX_SIZE) - METAL_DRIP_EDGE) * 2 * METAL_DRIP_REACH;
  if (drip > 0 && y < drip) color = grain(color, P.ASH2, x, y, 991, (1 - y / drip) * 0.7);
  return color;
}

/** Вертикальные румбы — трещины бруса идут вдоль волокон. */
const VERTICAL_DIRS: readonly number[] = [1, 2, 3, 5, 6, 7];
/**
 * Левая кромка каждой доски, тексели: доски 16 / 8 / 16 / 8 / 16 — сумма 64,
 * период листа; кромка 0 — она же правая кромка последней доски.
 */
const PLANK_X: readonly number[] = [0, 16, 24, 40, 48];
/** Ряд торца каждой доски: поперечный стык, концы доски темнее. */
const PLANK_END: readonly number[] = [21, 45, 9, 53, 33];
/** Гвозди 2×2 g3 — по одному на доску у торца: [x, y]. */
const PLANK_NAILS: readonly (readonly [number, number])[] = [
  [8, 24],
  [20, 42],
  [32, 12],
  [44, 50],
  [56, 36],
];
/** Доски, проваленные в ash1 (обуглены насквозь), — по номеру: две из пяти. */
const PLANK_CHARRED: ReadonlySet<number> = new Set([0, 3]);
/** Трещины бруса: четыре ломаные вдоль волокон. */
const TIMBER_CRACKS = crackMask(13711, 4, 16, VERTICAL_DIRS);

/** Сдвиг стыка доски `index` на ступени `step` (8 рядов), 0–1 тексель. */
const plankShift = (index: number, step: number): number => Math.floor(noise(index, step, 1003) * 2);

/**
 * Обугленный брус (id 14): вертикальные доски 16/8 с неровными стыками g0
 * (кромка стыка ступенчато уходит на тексель). Длинные волокна ash4/ash6 — по
 * столбцу, рвутся по длине и трещинами ash1 (маска вдоль волокон). Свет сверху-
 * слева — левая кромка доски ash6, тень — правая ash2. Торцы — стык g0 и тёмные
 * концы; редкие гвозди 2×2 g3. Отдельные доски провалены в ash1 — прозрачных
 * текселов нет; углей и оранжевых трещин нет.
 */
function krakowTimber(x: number, y: number): number {
  const step = y >> 3;
  const shift0 = plankShift(0, step);
  // Стык: два текселя g0 на каждой кромке (кромка 0 — она же правая кромка последней доски).
  for (let k = 0; k < PLANK_X.length; k++) {
    const edge = PLANK_X[k]! + plankShift(k, step);
    if (x === edge || x === edge + 1) return P.G0;
  }
  // Номер доски: последняя кромка левее x; x левее кромки 0 — хвост последней доски.
  let plank = x < shift0 ? PLANK_X.length - 1 : 0;
  for (let k = 1; k < PLANK_X.length; k++) {
    if (x >= PLANK_X[k]! + plankShift(k, step)) plank = k;
  }
  const charred = PLANK_CHARRED.has(plank);
  const fiber = noise(x, 0, 1013); // доля волокна — по столбцу
  const segment = noise(x, y >> 4, 1021) > 0.35; // волокна рвутся по длине
  // Целая доска — ash4 с тёмной долей ash2 и волокнами ash6; проваленная — ash1 с зерном ash2.
  let color = charred
    ? grain(P.ASH1, P.ASH2, x, y, 1033, fiber * 0.5, 0.2)
    : grain(grain(P.ASH4, P.ASH2, x, y, 1041, 0.35), P.ASH6, x, y, 1031, segment ? fiber * 0.55 : fiber * 0.1, 0.2);
  if (speck(x, y, 1039, 0.04)) color = P.ASH2; // пора
  const left = PLANK_X[plank]! + plankShift(plank, step);
  const next = plank === PLANK_X.length - 1 ? shift0 : PLANK_X[plank + 1]! + plankShift(plank + 1, step);
  if (x === left + 2) color = charred ? P.ASH2 : P.ASH6; // свет сверху-слева
  if (((x + 1) & 63) === next) color = P.ASH2; // тень снизу-справа
  const crack = TIMBER_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return P.ASH1;
  if (crack === 2) color = P.ASH2;
  const end = PLANK_END[plank]!;
  if (y === end) return P.G0; // торец
  if (Math.abs(y - end) <= 2) color = grain(color, P.ASH1, x, y, 1049, 1 - Math.abs(y - end) / 3); // тёмные концы
  for (const [nx, ny] of PLANK_NAILS) {
    if (x >= nx && x < nx + 2 && y >= ny && y < ny + 2) return P.G3;
  }
  return color;
}

/** Рама двери базы, тексели; внешнее кольцо — g0. */
const BASE_DOOR_FRAME = 3;
/** Горизонтальные рёбра полотна: первый ряд 6, шаг 12, высота 4 (верх — свет, низ — тень). */
const BASE_DOOR_RIB_TOP = 6;
const BASE_DOOR_RIB_STEP = 12;
const BASE_DOOR_RIB_HEIGHT = 4;
/** Замковый механизм: корпус справа по центру, щель 2×8, ригель 2 текселя до рамы. */
const BASE_LOCK: WallRect = Object.freeze({ x: 36, y: 30, width: 14, height: 14 });
const BASE_LOCK_SLOT: WallRect = Object.freeze({ x: 42, y: 34, width: 2, height: 8 });
const BASE_LOCK_BOLT_TOP = 36;
/** Петли слева: накладки 6×3 между рёбрами, ряд верхней грани. */
const BASE_HINGE_ROWS: readonly number[] = [12, 36, 48];
const BASE_HINGE_WIDTH = 6;
/** Заклёпки 2×2 на рёбрах, столбцы левого текселя. */
const BASE_DOOR_RIVETS: readonly number[] = [10, 22, 56];
/** Доля сорванных заклёпок. */
const BASE_DOOR_RIVET_TORN = 0.3;
/** Порог пятна окисла на двери. */
const BASE_DOOR_OXIDE_EDGE = 0.68;
/**
 * Порог поля копоти сверху двери (масштаб 16, как потёки бетона 12): выше —
 * копоть ash2 течёт с верхней кромки вниз. Поле соли 1171 по верхнему ряду
 * лежит в 0,28–0,67: порог 0,55 оставлял 1 тексел ash2 на весь лист
 * (SUMWOLF-270, LOW) — 0,40 даёт два языка: маленький слева и широкий справа.
 */
const BASE_DOOR_SOOT_EDGE = 0.4;
/** Размах потёка, текселей: высота = (поле − порог) × reach. */
const BASE_DOOR_SOOT_REACH = 88;
/** Доля ash2 в зерне копоти у верхней кромки (к концу потёка спадает к нулю). */
const BASE_DOOR_SOOT_DENSITY = 0.7;

/**
 * Усиленная дверь базы Искр (id 15) — замки ярусов R1. Та же сталь, что
 * оплавленный металл (g2/ash4, вальцовка), но полотно читается горизонтальными
 * рёбрами — против вертикальных панелей двери МИСП и квадратных панелей стены
 * 13: дверь отличается от стены ритмом, не цветом. Рама g0/g1, петли слева,
 * замковый механизм справа — корпус g3/g4 с щелью g0 и ригелем до рамы.
 * Ни знаков МИСП, ни янтарной ленты, ни эмблемы Искр (§2.5.1, §11 п. 8): цвет
 * яруса замка — HUD (§2.8), не полотно. Износ — окисел rust1/rust2 и копоть
 * ash2 сверху. Свет сверху-слева, тень снизу-справа.
 */
const paintDoorLeaf: TexturePainter = (x, y) => {
  if (x < BASE_DOOR_FRAME || x > TEX_SIZE - 1 - BASE_DOOR_FRAME || y < BASE_DOOR_FRAME || y > TEX_SIZE - 1 - BASE_DOOR_FRAME) {
    return x === 0 || x === TEX_SIZE - 1 || y === 0 || y === TEX_SIZE - 1 ? P.G0 : grain(P.G1, P.G2, x, y, 1103, 0.3); // рама
  }
  const hx = x - BASE_DOOR_FRAME;
  for (const row of BASE_HINGE_ROWS) {
    if (hx >= 0 && hx < BASE_HINGE_WIDTH && y >= row && y < row + 3) {
      return y === row ? P.G4 : y === row + 1 ? P.G3 : P.G1; // петля: свет сверху, тень снизу
    }
  }
  if (inRect(BASE_LOCK, x, y)) {
    const lx = x - BASE_LOCK.x;
    const ly = y - BASE_LOCK.y;
    if (inRect(BASE_LOCK_SLOT, x, y)) return lx === BASE_LOCK_SLOT.x - BASE_LOCK.x ? P.G0 : P.G1; // щель: глубина и тень
    if (ly === 0 || lx === 0) return P.G4;
    if (ly === BASE_LOCK.height - 1 || lx === BASE_LOCK.width - 1) return P.G1;
    return grain(P.G3, P.G4, x, y, 1109, 0.25);
  }
  if (y >= BASE_LOCK_BOLT_TOP && y < BASE_LOCK_BOLT_TOP + 2 && x >= BASE_LOCK.x + BASE_LOCK.width && x < TEX_SIZE - BASE_DOOR_FRAME) {
    return y === BASE_LOCK_BOLT_TOP ? P.G4 : P.G3; // ригель: блик сверху
  }
  // Рёбра: ряды 6..9, 18..21, 30..33, 42..45, 54..57 — последнее ребро кончается до рамы (61).
  const rib = y - BASE_DOOR_RIB_TOP;
  if (rib >= 0 && rib % BASE_DOOR_RIB_STEP < BASE_DOOR_RIB_HEIGHT) {
    const row = rib % BASE_DOOR_RIB_STEP;
    for (const rx of BASE_DOOR_RIVETS) {
      const dx = x - rx;
      if ((row === 1 || row === 2) && (dx === 0 || dx === 1)) {
        if (noise(rx, y - row, 1117) < BASE_DOOR_RIVET_TORN) return grain(P.RUST1, P.RUST2, x, y, 1123, 0.3); // сорвано
        return dx === 1 || row === 2 ? P.G1 : P.G4;
      }
    }
    return row === 0 ? P.G4 : row === BASE_DOOR_RIB_HEIGHT - 1 ? P.G1 : P.G3; // ребро: свет сверху, тень снизу
  }
  const rolled = noise(0, y, 1129); // вальцовка по горизонтали
  let color = grain(P.G2, P.ASH4, x, y, 1151, 0.22 + (rolled - 0.5) * 0.16, 0.2);
  if (speck(x, y, 1153, 0.012)) color = P.G4; // задиры
  const oxide = smoothNoise(x, y, 1157, 16, TEX_SIZE);
  if (oxide > BASE_DOOR_OXIDE_EDGE) {
    color = grain(color, grain(P.RUST1, P.RUST2, x, y, 1163, 0.4), x, y, 1169, (oxide - BASE_DOOR_OXIDE_EDGE) / (1 - BASE_DOOR_OXIDE_EDGE));
  }
  return color;
};

/**
 * Копоть сверху — поверх всего полотна внутри рамы, рёбер и заклёпок тоже:
 * дым с верхней кромки оседает на стали целиком, а не только на гладких
 * панелях между рёбрами (иначе копоть читалась как грязь в углах панелей).
 */
const paintDoorBase: TexturePainter = (x, y) => {
  const color = paintDoorLeaf(x, y);
  const inside = x >= BASE_DOOR_FRAME && x <= TEX_SIZE - 1 - BASE_DOOR_FRAME && y >= BASE_DOOR_FRAME && y <= TEX_SIZE - 1 - BASE_DOOR_FRAME;
  if (color === null || !inside) return color; // лист непрозрачный, но тип живописца допускает null — копоть его не трогает
  const drip = (smoothNoise(x, 0, 1171, 16, TEX_SIZE) - BASE_DOOR_SOOT_EDGE) * BASE_DOOR_SOOT_REACH;
  return drip > 0 && y < drip ? grain(color, P.ASH2, x, y, 1177, (1 - y / drip) * BASE_DOOR_SOOT_DENSITY) : color;
};

// ───────────────────────────────── проверка таблицы ─────────────────────────────────

/** Зона стены (DESIGN §2.5): какой словарь окружения она обязана держать. */
type WallZone = RaidZone | CityZone;
/** Зоны базового Рейда — накопительная шкала «порядок → люди → логово». */
type RaidZone = 'A' | 'B' | 'C';
/** Зоны сожжённого города (§2.5.1) — один общий словарь, не цепочка. */
type CityZone = 'D' | 'E' | 'F';

/**
 * Семейства токенов по зонам (таблица §2.5): зона добавляет свои к словарю
 * предыдущей. Кость `g7` и белый `g8` — не окружение (текст, цифры, наросты
 * Кукловода): шкала окружения — `g0`–`g6`.
 */
const ZONE_FAMILIES: Readonly<Record<RaidZone, readonly number[]>> = Object.freeze({
  A: [P.G0, P.G1, P.G2, P.G3, P.G4, P.G5, P.G6, P.MISP1, P.MISP2, P.AMBER, P.AMBER_HI, P.SIGNAL],
  B: [P.RUST1, P.RUST2, P.RUST3, P.EARTH1, P.EARTH2, P.EARTH3, P.SKIN1, P.SKIN2, P.SKIN3, P.OLIVE1, P.OLIVE2],
  C: [P.PELENA1, P.PELENA2, P.PELENA3],
});
const ZONE_ORDER: readonly RaidZone[] = ['A', 'B', 'C'];

/**
 * Общий словарь окружения сожжённого города (§2.5.1): `g0`–`g6`, `ash1`–`ash6`,
 * `rust1`–`rust3`. Токены A/B/C (янтарь, знаки МИСП, земля, багровое) в него
 * не входят — цепочку зоны D/E/F не продолжают. Единственное пополнение —
 * `ash7` как редкая кромка (§2.1): не больше `CITY_RARE_SHARE` одного материала.
 * `ash8` — угли декора, в стенах запрещён.
 */
const CITY_ZONES: ReadonlySet<CityZone> = new Set<CityZone>(['D', 'E', 'F']);
const CITY_TOKENS: ReadonlySet<number> = new Set<number>([
  P.G0, P.G1, P.G2, P.G3, P.G4, P.G5, P.G6,
  P.ASH1, P.ASH2, P.ASH3, P.ASH4, P.ASH5, P.ASH6,
  P.RUST1, P.RUST2, P.RUST3,
]);
const CITY_RARE_TOKEN = P.ASH7;
const CITY_RARE_SHARE = 0.1;

/** Словарь окружения зоны: своё семейство плюс все предыдущие зон; город — общий набор. */
function zoneTokens(zone: WallZone): ReadonlySet<number> {
  if (CITY_ZONES.has(zone as CityZone)) return CITY_TOKENS;
  const tokens = new Set<number>();
  for (const step of ZONE_ORDER) {
    for (const token of ZONE_FAMILIES[step]) tokens.add(token);
    if (step === zone) break;
  }
  return tokens;
}

/**
 * Подписи врагов (§2.6) — то, чем враг отличается от стен своей зоны на той же
 * светлоте: светлое тряпьё и приклад рейдера `earth3`, кожа `skin1`–`skin3`,
 * форма солдата `olive1`–`olive2` и его знак `signal`. Их зоны разрешают, стены
 * — нет: в казармах штукатурка держится на `earth1`–`earth2`. Живой багровый
 * `pelena4` в словари зон не входит вовсе — на стенах его не бывает никогда.
 */
const ENEMY_SIGNATURE: ReadonlySet<number> = new Set([P.EARTH3, P.SKIN1, P.SKIN2, P.SKIN3, P.OLIVE1, P.OLIVE2, P.SIGNAL]);

/** Палитра «П-44» и имена её токенов — для проверки и сообщений (значения уникальны). */
const PALETTE: ReadonlySet<number> = new Set(Object.values(P));
const TOKEN_NAMES: ReadonlyMap<number, string> = new Map(Object.entries(P).map(([name, token]) => [token, name]));

/**
 * Проверка стены — аналог checkGlow спрайтов и checkLight бюстов. Держит то,
 * что канон запрещает стенам, на уровне данных, а не взгляда:
 *  - холст — TEX_SIZE × TEX_SIZE, без прозрачных текселов: стена непрозрачна;
 *  - светящихся текселов нет (§2.7: свет — лампы, глаза, плазма и маяки);
 *  - каждый тексел — токен словаря своей зоны (§2.5, §2.5.1) и не подпись врага
 *    (§2.6): ни `rust` в зоне A, ни `pelena4` нигде, ни `earth3` на штукатурке
 *    казарм, ни янтаря и знаков МИСП в городе;
 *  - в городе `ash7` — редкая кромка: не больше 10 % материала (§2.1), `ash8`
 *    не проходит по словарю.
 * Ошибка художника или нового материала падает здесь, при сборке таблицы.
 */
function checkWall(name: string, zone: WallZone, texture: Texture): Texture {
  const what = `стена ${name} (зона ${zone})`;
  if (texture.width !== TEX_SIZE || texture.height !== TEX_SIZE) {
    throw new Error(`${what}: холст ${texture.width}×${texture.height}, ожидалось ${TEX_SIZE}×${TEX_SIZE}`);
  }
  if (texture.fullbright !== undefined) {
    throw new Error(`${what}: светящийся тексел — на стенах света нет (§2.7)`);
  }
  const city = CITY_ZONES.has(zone as CityZone);
  const allowed = zoneTokens(zone);
  /** Токен вне словаря → почему; один раз на токен, чтобы сообщение читалось. */
  const offenders = new Map<number, string>();
  let rare = 0; // тексели ash7 — редкая кромка города
  for (let i = 0; i < texture.pixels.length; i++) {
    const pixel = texture.pixels[i]!;
    if (pixel === TRANSPARENT_PIXEL) {
      throw new Error(`${what}: прозрачный тексел №${i} — стена непрозрачна`);
    }
    const token = pixelToRgb(pixel);
    if (city && token === CITY_RARE_TOKEN) {
      rare++;
      continue;
    }
    if (offenders.has(token)) continue;
    // Словарь зоны разрешает подпись врага (earth3 — земля зоны B), стена — нет.
    if (allowed.has(token) && !ENEMY_SIGNATURE.has(token)) continue;
    offenders.set(
      token,
      ENEMY_SIGNATURE.has(token)
        ? 'подпись врага'
        : PALETTE.has(token)
          ? 'не словарь зоны'
          : 'вне палитры «П-44»',
    );
  }
  if (city && rare > texture.pixels.length * CITY_RARE_SHARE) {
    throw new Error(
      `${what}: ash7 — редкая кромка, не больше ${CITY_RARE_SHARE * 100} % материала (§2.1, §2.5.1), здесь ${((rare / texture.pixels.length) * 100).toFixed(1)} %`,
    );
  }
  if (offenders.size > 0) {
    const list = [...offenders]
      .map(([token, why]) => `${TOKEN_NAMES.get(token) ?? `0x${token.toString(16)}`} (${why})`)
      .join(', ');
    throw new Error(`${what}: токены вне словаря стены (§2.5, §2.6) — ${list}`);
  }
  return texture;
}

/** Материал стены: словарь зоны — для проверки — и генератор текстуры. */
interface WallMaterial {
  readonly zone: WallZone;
  readonly paint: () => Texture;
}

/** Материалы по id: каждой записи texture-ids.ts — своя текстура. */
const WALL_MATERIALS: Readonly<Record<number, WallMaterial>> = Object.freeze({
  [WALL_STONE]: { zone: 'A', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintConcrete) },
  [WALL_METAL]: { zone: 'A', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintMetal) },
  [DOOR_TEXTURE]: { zone: 'A', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintDoor) },
  [WALL_PELENA_SPARK]: { zone: 'C', paint: () => paintPelenaSpark(PELENA_SPARK_SEED) },
  [WALL_PELENA_SPARK2]: { zone: 'C', paint: () => paintPelenaSpark(PELENA_SPARK2_SEED) },
  [WALL_BARRACKS]: { zone: 'B', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintBarracks) },
  [WALL_BARRACKS_ROOM]: { zone: 'B', paint: () => createTexture(TEX_SIZE, TEX_SIZE, barracksRoomPainter()) },
  [WALL_TECH]: { zone: 'B', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintTech) },
  [WALL_PELENA_GROWTH]: { zone: 'C', paint: () => paintPelenaGrowth(PELENA_GROWTH_SEED) },
  [WALL_PELENA_GROWTH2]: { zone: 'C', paint: () => paintPelenaGrowth(PELENA_GROWTH2_SEED) },
  [WALL_KRAKOW_BRICK]: { zone: 'D', paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowBrick) },
  [WALL_KRAKOW_CONCRETE]: { zone: 'E', paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowConcrete) },
  [WALL_KRAKOW_METAL]: { zone: 'F', paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowMetal) },
  [WALL_KRAKOW_TIMBER]: { zone: 'D', paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowTimber) },
  [DOOR_BASE]: { zone: 'E', paint: () => createTexture(TEX_SIZE, TEX_SIZE, paintDoorBase) },
});

/**
 * Текстуры стен и двери по id (индекс = id): таблица строится ПО СЛОВАРЮ, а не
 * по порядку перечисления. Каждая запись texture-ids.ts получает материал, и
 * наоборот: запись без материала или id, занятый дважды, падает здесь, при
 * сборке, — иначе ячейка карты молча получила бы чужую текстуру. Каждая
 * текстура проходит checkWall. Слот 0 и прочие свободные id — пустые (ячейка со
 * значением 0 — пусто).
 */
export function createWallTextures(): Texture[] {
  const table: (Texture | undefined)[] = [];
  for (const [name, id] of Object.entries(WALL_IDS)) {
    const material = WALL_MATERIALS[id];
    if (material === undefined) {
      throw new Error(`Таблица стен: у записи ${name} (id ${String(id)}) нет материала в textures.ts`);
    }
    if (table[id] !== undefined) {
      throw new Error(`Таблица стен: id ${id} занят дважды (${name})`);
    }
    table[id] = checkWall(name, material.zone, material.paint());
  }
  const unused = createTexture(TEX_SIZE, TEX_SIZE, () => null);
  for (let id = 0; id < table.length; id++) table[id] ??= unused;
  return table as Texture[];
}
