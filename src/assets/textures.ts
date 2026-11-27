/**
 * Текстуры стен и двери — генераторы по палитре «П-32» (SUMWOLF-18).
 *
 * Заглушки уровня «читаемая фактура»: ровно то, что нужно рейкастеру, чтобы
 * кадр отвечал дизайн-системе. Полный набор по зонам Рейда, лампы и декор —
 * SUMWOLF-3; движку достаточно интерфейса Texture (ADR-0003).
 *
 * Правила цвета (docs/design/DESIGN.md):
 *  - только токены palette.ts (P) и РАЗРЕШЁННЫЕ преобразования §2.4 — здесь
 *    только дизеринг двух соседних токенов по Байеру; никакого смешения
 *    «в третий цвет»;
 *  - свет тёплый сверху (§2.7): светлые грани — верхние и левые, тени —
 *    нижние и правые;
 *  - зоны (§2.5): бетон и сталь — словарь зоны A «Рубеж», поэтому в них нет
 *    ни ржавчины, ни багрового; единственное цветное — янтарь разметки и знак
 *    МИСП на двери. Багровое появляется только со следом разряда Пелены
 *    (WALL_PELENA_SPARK, WALL_PELENA_SPARK2): это материал зоны C «Логово» —
 *    «багровое на стене = игрок глубоко». Токены — pelena1–pelena3 и не выше:
 *    `pelena4` на стенах запрещён (§2.5, §6 — он есть только у заглушки-ошибки),
 *    светящихся текселов нет (§2.7: разряд застывший, не лампа и не маяк);
 *  - затемнение по дистанции кадр НЕ запекает: его накладывает движок (§2.7).
 * Генерация детерминирована: шум — чистая функция координат (raster.ts),
 * рисунок разряда — чистая функция seed (pelena.ts).
 */
import { createTexture, TEX_SIZE, type Texture, type TexturePainter } from '../render/engine/texture';
import { P } from '../render/palette';
import { coreField, discharge, growthField } from './pelena';
import { grain, noise, speck } from './raster';

/*
 * Спрайты (враги, предметы) живут в sprites.ts — там же их словарь по
 * canonical-ключам. Отсюда они только перепубликуются: точка сборки и смоук
 * движка берут спрайтовые текстуры по пути assets/textures.
 */
export { createSpriteTextures, SPRITE_ENEMY, SPRITE_ITEM, SPRITE_MARKER } from './sprites';

/**
 * id текстур стен и двери (значение ячейки карты = id). Словарь зоны A «Рубеж»
 * (1–3) и материал зоны C «Логово» (4–5). Числа — те же, что в texture-ids.ts.
 */
export const WALL_STONE = 1;
export const WALL_METAL = 2;
export const DOOR_TEXTURE = 3;
/** Бетон кладки МИСП со следом разряда Пелены: обрастание и застывшая молния. */
export const WALL_PELENA_SPARK = 4;
/** Второй след разряда — иной рисунок молнии; чередуется с первым против повторов. */
export const WALL_PELENA_SPARK2 = 5;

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

/** Лента-разметка «внимание» (приём DESIGN §4.4): диагональ amber / g0 шагом 12 px. */
function hazard(x: number, y: number): number {
  return (((x + y) / 6) | 0) & 1 ? P.AMBER : P.G0;
}

/**
 * Дверь: стальная рама, полотно из вертикальных панелей, полоса разметки и
 * знак МИСП (misp1 — заливка, misp2 — линия).
 */
const paintDoor: TexturePainter = (x, y) => {
  if (x < 3 || x > 60 || y < 3 || y > 60) return P.G1; // рама
  if (y >= 28 && y < 36) return hazard(x, y); // полоса «внимание»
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

/**
 * Текстуры стен и двери по id (индекс = id). Слот 0 не используется:
 * ячейка со значением 0 — пусто.
 */
export function createWallTextures(): Texture[] {
  const unused = createTexture(TEX_SIZE, TEX_SIZE, () => null);
  return [
    unused,
    createTexture(TEX_SIZE, TEX_SIZE, paintConcrete),
    createTexture(TEX_SIZE, TEX_SIZE, paintMetal),
    createTexture(TEX_SIZE, TEX_SIZE, paintDoor),
    paintPelenaSpark(PELENA_SPARK_SEED),
    paintPelenaSpark(PELENA_SPARK2_SEED),
  ];
}
