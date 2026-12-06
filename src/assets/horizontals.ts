/**
 * Листы-материалы горизонталей (пол/потолок) сожжённого города — SUMWOLF-316,
 * контракт floor-casting DESIGN §2.5.3 (v1.5.18), листы §2.5.1.
 *
 * Разделение сторон (§2.5.3 «Распределение»):
 *  - этот модуль — СЛОВАРИ ЛИСТОВ как материалы: ключ → текстура 64×64;
 *  - движок (engine-dev, отдельный ADR-след) — casting: world-lock UV, выборка
 *    nearest 1:1, строки z, рампы (ADR-0011 §В.4). До его работ листы инертны:
 *    потребителей в рендере у них нет, эталоны кадра не задеты.
 *
 * Ключи — художественные имена §2.5.1 (`floor:*`/`ceiling:*`), НЕ числовые id
 * клеток: числовой словарь texture-ids.ts остаётся про стены и двери. Лист
 * выбирает сборщик по зоне и месту тем же правилом, что `riser`/`soffit`
 * (ADR-0008 п. 17). Назначение по зонам держит запись словаря (zones) и
 * checkHorizontal.
 *
 * Тайл и UV (§2.5.3): лист 64×64 — как стены; 64 тексела = сторона клетки.
 * World-lock: UV — мировые координаты клетки по модулю 64, поэтому лист ДОЛЖЕН
 * быть периодичен 64 по обеим осям — рисунком, не рамкой: трещины проходят
 * через край (crackField заворачивает обе оси — у стен маска заворачивала
 * только горизонталь), волокна и панели считаются от координат по модулю их
 * периода, крупные пятна (выбоины, камни, сучки) лежат внутри листа. Белый
 * шум зерна (grain) за краем листа не продолжается — это фактура тексела, а не
 * форма; шва на стыке клеток она не даёт.
 *
 * Затемнение (§2.5.3): движок темнит тексел листа по дистанции тем же
 * shadeInt32, что сплошной токен; в текстуру дистанция не запекается.
 * fullbright на горизонталях запрещён — checkHorizontal падает при сборке.
 * «Тёмный потолок лечится рисунком в ближней трети, не яркостью»: светлее
 * словаря D/E/F листы не становятся.
 *
 * НЕБО ПУЗЫРЯ — НЕ ЛИСТ: открытая клетка (улицы и дворы без перекрытия; флаг
 * «открытости» даст content позже) рендерится заливкой к чистому `g0` общим
 * затемнением — чистая энергия Пелены чёрная (§2.11), без рисунка, звёзд,
 * дизера и fullbright; кромка неба — верхние кромки стен. Это движок-логика по
 * флагу данных карты: в этом словаре для неба записи нет и не появятся.
 *
 * Словарь окружения D/E/F (§2.5.1) — общий для стен и горизонталей:
 * `g0`–`g6`, `ash1`–`ash6`, `rust1`–`rust3`; `ash7` — редкая кромка (§2.1),
 * в листах разрешён ТОЛЬКО почве (`floor:krakow-soil`, не больше 8 %),
 * `ash8` — угли декора, в материалах запрещён. Токены A/B/C (янтарь, знаки
 * МИСП, земля, багровое) и подписи врагов (§2.6) не проходят — пол и потолок
 * не могут кричать цветом. Avoid (§2.5.3): без alpha и просветов, без
 * градиентов-фейк (смягчение — только дизер соседних токенов §2.4), без шума
 * без структуры (рисунок — smoothNoise с заданными узлами, штрихи с шагом,
 * ломаные с seed), без параллакс-слоёв, без янтарных разметок.
 *
 * Рампы (ADR-0011 §В.4): отдельных «листов уклона» нет — на наклонной
 * горизонтали тот же лист с тем же world-lock'ом, шов наклон/горизонталь
 * одного материала — продолжение рисунка. Словарь и затемнение на уклоне
 * не меняются.
 *
 * Генерация детерминирована (ADR-0003): шум — чистая функция координат
 * (raster.ts), маски трещин — seeded с фиксированным seed, считаются при
 * загрузке модуля. Salt-ы и seed — в диапазоне 19xx/153xx, вне линеек стен
 * (textures.ts).
 */
import { TRANSPARENT_PIXEL, pixelToRgb, type Rgb } from '../render/engine/pixel';
import { createTexture, TEX_SIZE, type Texture } from '../render/engine/texture';
import { P } from '../render/palette';
import { grain, noise, seeded, smoothNoise, speck } from './raster';

// ───────────────────────────────── ключи словаря ─────────────────────────────────

/** Асфальт улиц и дворов: зерно заполнителя, ломаные трещины через край, выбоины. Зоны D «Пепелище», E «База Искр». */
export const FLOOR_KRAKOW_ASPHALT = 'floor:krakow-asphalt';

/** Выжженная почва: пятна ash1/ash2/ash4 выбором, острова сухой корки, камни. Зоны D «Пепелище», F «Огненный разлом». */
export const FLOOR_KRAKOW_SOIL = 'floor:krakow-soil';

/** Обугленный настил из досок: волокна вдоль, стыки, сучки, гвозди. Зоны D «Пепелище», E «База Искр». */
export const FLOOR_KRAKOW_WOOD = 'floor:krakow-wood';

/** Стальной настил: плиты 16×16, швы, заклёпки, рифление, окисел. Зоны E «База Искр», F «Огненный разлом». */
export const FLOOR_KRAKOW_DECK = 'floor:krakow-deck';

/** Бетон под перекрытием: блоки и копоть id 12, потёки шире — от трещин. Потолок зон D «Пепелище», E «База Искр». */
export const CEILING_KRAKOW_CONCRETE = 'ceiling:krakow-concrete';

/** Брус под перекрытием: поперечные балки через 16, между ними обугленные доски. Потолок зоны D «Пепелище». */
export const CEILING_KRAKOW_TIMBER = 'ceiling:krakow-timber';

/** Металл под перекрытием: панели и швы id 13, балка 8 текселов через 32. Потолок зон E «База Искр», F «Огненный разлом». */
export const CEILING_KRAKOW_METAL = 'ceiling:krakow-metal';

/** Зона сожжённого города (§2.5.1): D «Пепелище», E «База Искр», F «Огненный разлом». */
type CityZone = 'D' | 'E' | 'F';

/** Плоскость листа: пол или потолок (потолок рендерится только под перекрытием, §2.5.3). */
type HorizontalPlane = 'floor' | 'ceiling';

/** Материал горизонтали: плоскость, зоны назначения и генератор текстуры. */
interface HorizontalMaterial {
  readonly plane: HorizontalPlane;
  readonly zones: readonly CityZone[];
  readonly paint: () => Texture;
  /** Доля `ash7`, разрешённая листу: 0 — редкая кромка листом не предусмотрена. */
  readonly maxRare: number;
}

// ───────────────────────────── общие примитивы листов ─────────────────────────────

/**
 * Маска ломаных трещин 64×64, периодичная по ОБЕИМ осям — отличие от стеновой
 * crackMask (textures.ts), которая по вертикали обрывается: у стены под краем
 * листа ничего нет, у пола/потолка клетка продолжается соседней. 1 — ядро,
 * 2 — второй тексель ширины; ход из случайной точки по румбам из `dirs`,
 * поворот на ±45°, одно ветвление; вышедший за край ход продолжается с другой
 * стороны — трещина асфальта проходит через край с периодом 64 (§2.5.1).
 */
function crackField(seed: number, count: number, reach: number, dirs: readonly number[]): Uint8Array {
  const rnd = seeded(seed);
  const mask = new Uint8Array(TEX_SIZE * TEX_SIZE);
  const DX = [1, 1, 0, -1, -1, -1, 0, 1];
  const DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const put = (x: number, y: number, value: number): void => {
    const index = (((y % TEX_SIZE) + TEX_SIZE) % TEX_SIZE) * TEX_SIZE + (((x % TEX_SIZE) + TEX_SIZE) % TEX_SIZE);
    if (mask[index] === 0) mask[index] = value;
  };
  const pick = (): number => dirs[Math.floor(rnd() * dirs.length)]!;
  const walk = (x0: number, y0: number, steps: number, wide: boolean): void => {
    let x = x0;
    let y = y0;
    let dir = pick();
    for (let i = 0; i < steps; i++) {
      x += DX[dir]!;
      y += DY[dir]!;
      put(x, y, 1);
      if (wide) {
        // Второй тексель — поперёк хода: справа у вертикального, снизу у горизонтального.
        put(x + (DY[dir] !== 0 ? 1 : 0), y + (DY[dir] === 0 ? 1 : 0), 2);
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

/** Все восемь румбов — трещины асфальта и бетона перекрытия. */
const ALL_DIRS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];
/** Вдоль волокон настила (горизонталь ± излом). */
const FIBER_DIRS: readonly number[] = [0, 1, 7];
/** Вдоль волокон балки (вертикаль ± излом). */
const BEAM_DIRS: readonly number[] = [2, 3, 5, 6];

// ───────────────────────────── floor:krakow-asphalt ─────────────────────────────

/** Трещины асфальта: три ломаные, обе оси периодичны (проходят через край листа). */
const ASPHALT_CRACKS = crackField(15301, 3, 26, ALL_DIRS);
/** Доля «пропавших» текселей ядра — провал в глубину g0, остальное кромка ash1. */
const ASPHALT_CRACK_DEEP = 0.22;
/** Порог поля заполнителя (узлы 4): выше — зерно g3/ash6 пятнами 2–4 тексела. */
const ASPHALT_AGGREGATE_EDGE = 0.78;
/** Выбоины [x, y, радиус]: диаметр 6–14 текселов. */
const ASPHALT_POTHOLES: readonly (readonly [number, number, number])[] = [
  [16, 44, 6],
  [47, 15, 4],
  [58, 52, 3],
];
/** Смещение края выбоины: выщерблина, не круг, тексели. */
const ASPHALT_POTHOLE_WARP = 3;

/**
 * Асфальт улиц и дворов (D, E): база ash2/ash4, зерно заполнителя g3/ash6
 * пятнами 2–4 тексела (поле с узлами 4 — пятно читается, не россыпь одиночных
 * точек). Ломаные трещины ash1/g0 шириной 1–2 тексела проходят через край с
 * периодом 64: глубина трещины идёт отрезками по ходу — провал g0 читается
 * пятном вдоль трещины, а не россыпью. Выбоины 6–14 текселов — тёмный низ
 * (дизер к ash1 книзу) и кромка ash6. Разметок и янтаря нет (§2.5.1).
 */
function krakowAsphalt(x: number, y: number): number {
  let color = grain(P.ASH2, P.ASH4, x, y, 1903, 0.42, 0.3);
  if (smoothNoise(x, y, 1901, 4, TEX_SIZE) > ASPHALT_AGGREGATE_EDGE) {
    color = noise(x >> 1, y >> 1, 1905) < 0.5 ? P.G3 : P.ASH6; // заполнитель пятнами
  }
  const wx = x + (smoothNoise(x, y, 1909, 8, TEX_SIZE) - 0.5) * ASPHALT_POTHOLE_WARP;
  const wy = y + (smoothNoise(x, y, 1911, 8, TEX_SIZE) - 0.5) * ASPHALT_POTHOLE_WARP;
  for (const [cx, cy, radius] of ASPHALT_POTHOLES) {
    const distance = Math.hypot(wx - cx, wy - cy);
    if (distance >= radius) continue;
    if (distance >= radius - 1) return P.ASH6; // кромка выбоины
    color = grain(P.ASH2, P.ASH1, x, y, 1913, (wy - cy) / radius * 0.5 + 0.5); // тёмный низ
  }
  const crack = ASPHALT_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return noise(x >> 1, y >> 1, 1907) < ASPHALT_CRACK_DEEP ? P.G0 : P.ASH1;
  if (crack === 2) return P.ASH1;
  return color;
}

// ───────────────────────────── floor:krakow-soil ─────────────────────────────

/** Порог островов сухой корки (узлы 8): выше — корка ash6. */
const SOIL_CRUST_EDGE = 0.74;
/** Ядро корки — ash7: редкая кромка (§2.1), не больше 8 % материала — держит checkHorizontal. */
const SOIL_ASH7_EDGE = 0.88;
/** Камни-валуны [x, y, радиус]: редкие, читаются силуэтом с тенью снизу-справа. */
const SOIL_STONES: readonly (readonly [number, number, number])[] = [
  [12, 20, 2],
  [40, 8, 1],
  [55, 38, 2],
  [24, 51, 1],
  [48, 60, 1],
];

/**
 * Выжженная почва (D, F): два smoothNoise с узлами 16 и 8 смешивают ВЫБОРОМ,
 * не цветом, ash1/ash2/ash4 — пятна почвы с чёткими токенами, без «третьего
 * цвета». Сухая корка ash6 и не больше 8 % ash7 собирается островами 4–12
 * текселов (поле с узлами 8, два порога: ядро острова — светлее). Камни g3 с
 * тенью снизу-справа. Корней и травы нет (§2.5.1).
 */
function krakowSoil(x: number, y: number): number {
  const wide = smoothNoise(x, y, 1921, 16, TEX_SIZE);
  const fine = smoothNoise(x, y, 1923, 8, TEX_SIZE);
  const value = wide * 0.55 + fine * 0.45;
  let color: Rgb = value < 0.42 ? P.ASH1 : value < 0.64 ? P.ASH2 : P.ASH4;
  const crust = smoothNoise(x, y, 1931, 8, TEX_SIZE);
  if (crust > SOIL_CRUST_EDGE) color = crust > SOIL_ASH7_EDGE ? P.ASH7 : P.ASH6; // острова корки
  for (const [cx, cy, radius] of SOIL_STONES) {
    const distance = Math.hypot(x - cx, y - cy);
    if (distance > radius) continue;
    color = distance > radius - 0.7 && (x > cx || y > cy) ? P.ASH1 : P.G3; // тень снизу-справа
  }
  return color;
}

// ───────────────────────────── floor:krakow-wood ─────────────────────────────

/** Полоса настила — доска 8 текселов; стык — два верхних ряда полосы. */
const WOOD_PLANK_H = 8;
const WOOD_JOINT_H = 2;
/** Проваленные в обугливание полосы — по номеру: две из восьми. */
const WOOD_CHARRED_ROWS: ReadonlySet<number> = new Set([2, 6]);
/** Сучки [x, y]: вложенные ломаные кольца 3–7 текселов, на поле доски. */
const WOOD_KNOTS: readonly (readonly [number, number])[] = [
  [22, 11],
  [45, 43],
  [9, 59],
];
/** Радиусы колец сучка: внешнее и внутреннее (вложенные), тексели. */
const WOOD_KNOT_RADII: readonly [number, number] = [3.4, 1.9];
/** Гвозди 2×2 g3 — по одному на часть полос, у края листа полосы. */
const WOOD_NAILS: readonly (readonly [number, number])[] = [
  [5, 27],
  [12, 19],
  [30, 51],
  [38, 11],
  [53, 35],
];
/** Трещины настила — две ломаные вдоль волокон. */
const WOOD_CRACKS = crackField(15347, 2, 20, FIBER_DIRS);

/**
 * Обугленный настил из досок (D, E): продольные доски 8 текселов (волокна
 * вдоль x, направление едино внутри настила), стыки g0/ash1 — провалы в
 * глубину по длине стыка. Волокна ash4/ash6 рвутся по длине; обугленные
 * провалы — полосы, целиком ушедшие в ash1/ash2 (рисуются токеном, НЕ
 * прозрачностью). Сучки — вложенные ломаные кольца 3–7 текселов (внешнее
 * ash2, внутреннее ash1). Гвозди 2×2 g3. Трещины ash1 вдоль волокон.
 */
function krakowWood(x: number, y: number): number {
  const row = y >> 3;
  const ly = y & (WOOD_PLANK_H - 1);
  if (ly < WOOD_JOINT_H) return noise(x >> 2, row, 1951) < 0.3 ? P.G0 : P.ASH1; // стык
  const charred = WOOD_CHARRED_ROWS.has(row);
  const fiber = noise(0, y, 1953); // доля волокна — по ряду: волокна вдоль x
  const segment = noise(x >> 4, row, 1961) > 0.35; // волокна рвутся по длине
  let color = charred
    ? grain(P.ASH1, P.ASH2, x, y, 1957, fiber * 0.45, 0.2)
    : grain(P.ASH4, P.ASH6, x, y, 1957, segment ? fiber * 0.6 : fiber * 0.15, 0.2);
  if (speck(x, y, 1959, 0.03)) color = charred ? P.ASH1 : P.ASH2; // пора
  if (ly === WOOD_JOINT_H) color = charred ? P.ASH2 : P.ASH6; // свет сверху-слева
  if (ly === WOOD_PLANK_H - 1) color = charred ? P.ASH1 : P.ASH2; // тень снизу-справа
  for (const [kx, ky] of WOOD_KNOTS) {
    const distance = Math.hypot(x - kx, y - ky);
    const [outer, inner] = WOOD_KNOT_RADII;
    if (distance < inner) return P.ASH1; // сердцевина
    if (distance < inner + 0.9 && noise(x, y, 1971) > 0.3) return P.ASH1; // внутреннее кольцо
    if (distance < outer && noise(x, y, 1973) > 0.3) return P.ASH2; // внешнее кольцо
  }
  for (const [nx, ny] of WOOD_NAILS) {
    if (x >= nx && x < nx + 2 && y >= ny && y < ny + 2) return P.G3;
  }
  const crack = WOOD_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return P.ASH1;
  if (crack === 2) color = P.ASH2;
  return color;
}

// ───────────────────────────── floor:krakow-deck ─────────────────────────────

/** Сторона стальной плиты настила, тексели. */
const DECK_PLATE = 16;
/** Шов между плитами, тексели. */
const DECK_SEAM = 2;
/** Заклёпки 2×2 по углам плиты: столбец/строка левого тексела. */
const DECK_RIVETS: readonly (readonly [number, number])[] = [
  [3, 3],
  [11, 3],
  [3, 11],
  [11, 11],
];
/** Порог пятна окисла и износа (узлы 16). */
const DECK_OXIDE_EDGE = 0.72;
/** Рифление: диагональный штрих каждые 8 текселов, длина 3. */
const DECK_TREAD_STEP = 8;
const DECK_TREAD_LEN = 3;

/**
 * Стальной настил (E, F): плиты 16×16, шов 2 тексела g0, заклёпки 2×2 g4 по
 * углам плиты. Поле плиты — g2/g3 (сталь) или g2/ash4 (закопчённая плита) с
 * полосами вальцовки; кромка у шва светлее, у края — тень. Рифление —
 * короткие диагональные штрихи ash6 с шагом 8. Износ и оксид rust1/rust2
 * пятнами лежат поверх поля и штрихов. Просветов нет (лист непрозрачен),
 * янтарной полосы по каждой плите нет (§2.5.1).
 */
function krakowDeck(x: number, y: number): number {
  const px = x & (DECK_PLATE - 1);
  const py = y & (DECK_PLATE - 1);
  if (px < DECK_SEAM || py < DECK_SEAM) return P.G0; // шов
  for (const [rx, ry] of DECK_RIVETS) {
    if ((px === rx || px === rx + 1) && (py === ry || py === ry + 1)) return P.G4;
  }
  const plate = noise(x >> 4, y >> 4, 1981); // тон плиты
  const rolled = noise(0, y, 1983); // полосы вальцовки
  // Доли дизера — вне полосы 0,4–0,6: дизер 50/50 читался бы шахматкой
  // (та же оговорка, что у бетона id 12 в textures.ts).
  let color =
    plate < 0.33
      ? grain(P.G2, P.G3, x, y, 1985, 0.3 + (rolled - 0.5) * 0.16, 0.2)
      : grain(P.G2, P.ASH4, x, y, 1985, plate < 0.66 ? 0.22 : 0.72 + (rolled - 0.5) * 0.12, 0.2);
  if (px === DECK_SEAM || py === DECK_SEAM) color = P.G3; // свет сверху-слева
  if (px === DECK_PLATE - 1 || py === DECK_PLATE - 1) color = P.G1; // тень снизу-справа
  if ((x + y) % DECK_TREAD_STEP === 0 && ((x - y) & (DECK_TREAD_STEP * 2 - 1)) < DECK_TREAD_LEN) color = P.ASH6; // рифление
  const oxide = smoothNoise(x, y, 1991, 16, TEX_SIZE);
  if (oxide > DECK_OXIDE_EDGE) {
    const spread = (oxide - DECK_OXIDE_EDGE) / (1 - DECK_OXIDE_EDGE);
    color = grain(color, P.RUST1, x, y, 1993, spread * 1.4);
    if (spread > 0.6) color = grain(color, P.RUST2, x, y, 1997, (spread - 0.6) / 0.4);
  }
  return color;
}

// ─────────────────────────── ceiling:krakow-concrete ───────────────────────────

/** Трещины бетона перекрытия: три ломаные, период по обеим осям. */
const CEIL_CONCRETE_CRACKS = crackField(15361, 3, 20, ALL_DIRS);
/** Длина копоти, стекающей от трещины вниз, текселей: шире стеновых потёков id 12. */
const CEIL_SOOT_REACH = 6;
/** Сколы бетона [x, y, радиус]: внутри заполнитель g3/g4, кольцо — ash1. */
const CEIL_CONCRETE_CHIPS: readonly (readonly [number, number, number])[] = [
  [14, 30, 5],
  [44, 12, 4],
  [52, 54, 3],
];
/** Смещение края скола, тексели. */
const CEIL_CONCRETE_CHIP_WARP = 4;

/**
 * Копоть от трещины: дым идёт ВНИЗ от линии трещины (потолок виден снизу —
 * языки висят под трещиной), ширина — три текселя (сама трещина и по текселю
 * в стороны). Возвращает силу 0..1: у трещины — максимальная, к концу — ноль.
 */
function ceilSoot(cracks: Uint8Array, x: number, y: number, reach: number): number {
  let soot = 0;
  for (let k = 1; k <= reach; k++) {
    const row = (((y - k) % TEX_SIZE + TEX_SIZE) % TEX_SIZE) * TEX_SIZE;
    const smoky =
      cracks[row + x]! > 0 ||
      cracks[row + (((x + 1) % TEX_SIZE + TEX_SIZE) % TEX_SIZE)]! > 0 ||
      cracks[row + (((x - 1) % TEX_SIZE + TEX_SIZE) % TEX_SIZE)]! > 0;
    if (smoky) soot = Math.max(soot, 1 - k / (reach + 1));
  }
  return soot;
}

/**
 * Бетон под перекрытием (D, E): те же блоки 32×16 в перевязке и та же копоть,
 * что закопчённый бетон id 12, но без трафаретов и с более широкими потёками —
 * копоть течёт ОТ ТРЕЩИН вниз (у стены потёки шли от верхней кромки листа:
 * у потолка кромка — произвольный шов мира, и поток от неё читался бы узором).
 * Свет/тень кромок блока — как у id 12 (та же семья); сколы с заполнителем
 * g3/g4. Для вертикального `soffit` используется непосредственно id 12 (§2.5.1).
 */
function krakowCeilingConcrete(x: number, y: number): number {
  const course = y >> 4;
  const shifted = x + (course & 1) * 16;
  const lx = shifted & 31;
  const ly = y & 15;
  if (ly >= 14 || lx >= 30) return grain(P.ASH1, P.ASH2, x, y, 2003, 0.3); // шов
  const tone = noise((shifted >> 5) & 1, course, 2005); // тон блока — блок через край листа один
  let color = grain(P.ASH4, P.ASH2, x, y, 2007, 0.1 + tone * 0.2, 0.2);
  if (speck(x, y, 2009, 0.07)) color = P.ASH6; // зерно золы
  if (ly === 0 || lx === 0) color = P.ASH6;
  if (ly === 13 || lx === 29) color = P.ASH2;
  const wx = x + (smoothNoise(x, y, 2011, 8, TEX_SIZE) - 0.5) * CEIL_CONCRETE_CHIP_WARP;
  const wy = y + (smoothNoise(x, y, 2013, 8, TEX_SIZE) - 0.5) * CEIL_CONCRETE_CHIP_WARP;
  for (const [chipX, chipY, radius] of CEIL_CONCRETE_CHIPS) {
    const distance = Math.hypot(wx - chipX, wy - chipY);
    if (distance >= radius) continue;
    color = distance < radius - 1 ? grain(P.G3, P.G4, x, y, 2015, 0.35 + noise(x >> 1, y >> 1, 2017) * 0.4, 0.4) : P.ASH1;
  }
  const crack = CEIL_CONCRETE_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return P.ASH1;
  if (crack === 2) color = P.ASH2;
  const soot = ceilSoot(CEIL_CONCRETE_CRACKS, x, y, CEIL_SOOT_REACH);
  if (soot > 0) color = grain(color, P.ASH2, x, y, 2019, soot * 0.85);
  return color;
}

// ─────────────────────────── ceiling:krakow-timber ───────────────────────────

/** Поперечный брус: ширина 8 текселов, шаг 16 (доски — остальные 8). */
const CEIL_TIMBER_BEAM_W = 8;
const CEIL_TIMBER_BEAM_PERIOD = 16;
/** Гвозди 2×2 g3 на брусе [x, y] и на досках [x, y]. */
const CEIL_TIMBER_BEAM_NAILS: readonly (readonly [number, number])[] = [
  [2, 12],
  [5, 34],
  [18, 26],
  [21, 58],
];
const CEIL_TIMBER_NAILS: readonly (readonly [number, number])[] = [
  [28, 51],
  [44, 19],
];
/** Трещины бруса (вдоль балки) и досок (вдоль волокон). */
const CEIL_TIMBER_BEAM_CRACKS = crackField(15377, 1, 18, BEAM_DIRS);
const CEIL_TIMBER_CRACKS = crackField(15391, 1, 16, FIBER_DIRS);
/** Сучки на досках перекрытия [x, y]. */
const CEIL_TIMBER_KNOTS: readonly (readonly [number, number])[] = [
  [28, 19],
  [49, 37],
  [11, 61],
];

/**
 * Брус под перекрытием (D): поперечный брус через каждые 16 текселов (ширина
 * 8, волокна вдоль балки, кромки g0), между ним обугленные доски — волокна
 * вдоль x, стыки g0/ash1, токены и волокна id 14 (ash4/ash2 база, ash4/ash6
 * волокна). Для вертикального `soffit` допустим id 14 только в зоне D (§2.5.1).
 */
function krakowCeilingTimber(x: number, y: number): number {
  const bx = x & (CEIL_TIMBER_BEAM_PERIOD - 1);
  if (bx < CEIL_TIMBER_BEAM_W) {
    // Брус: волокна вдоль y — доля по столбцу, рвётся по длине.
    if (bx === 0 || bx === CEIL_TIMBER_BEAM_W - 1) return P.G0; // кромка балки
    const fiber = noise(bx, 0, 2021); // периодично: bx живёт по модулю шага
    const segment = noise(bx, y >> 4, 2023) > 0.35;
    let color = grain(grain(P.ASH4, P.ASH2, x, y, 2025, 0.35), P.ASH6, x, y, 2027, segment ? fiber * 0.55 : fiber * 0.1, 0.2);
    if (speck(x, y, 2029, 0.04)) color = P.ASH2; // пора
    if (bx === 1) color = P.ASH6; // свет сверху-слева
    if (bx === CEIL_TIMBER_BEAM_W - 2) color = P.ASH2; // тень снизу-справа
    for (const [nx, ny] of CEIL_TIMBER_BEAM_NAILS) {
      if (x >= nx && x < nx + 2 && y >= ny && y < ny + 2) return P.G3;
    }
    const crack = CEIL_TIMBER_BEAM_CRACKS[y * TEX_SIZE + x]!;
    if (crack === 1) return P.ASH1;
    if (crack === 2) color = P.ASH2;
    return color;
  }
  // Между брусьями — обугленные доски: полоса 8 текселов, стык — два ряда
  // (щель g0 читается на обугленном поле, ash1 — уцелевшие отрезки стыка).
  const ly = y & 7;
  const row = y >> 3;
  if (ly < 2) return noise(y >> 2, row, 2031) < 0.5 ? P.G0 : P.ASH1; // стык
  const fiber = noise(0, y, 2033);
  const segment = noise(x >> 3, row, 2035) > 0.35; // разрывы кратно полосе
  let color = grain(P.ASH1, P.ASH2, x, y, 2037, fiber * 0.5, 0.2);
  if (segment && fiber > 0.75) color = grain(color, P.ASH4, x, y, 2039, (fiber - 0.75) * 2); // уцелевшие волокна
  if (speck(x, y, 2041, 0.02)) color = P.ASH6;
  if (ly === 2) color = P.ASH2;
  if (ly === 7) color = P.ASH1;
  for (const [nx, ny] of CEIL_TIMBER_NAILS) {
    if (x >= nx && x < nx + 2 && y >= ny && y < ny + 2) return P.G3;
  }
  for (const [kx, ky] of CEIL_TIMBER_KNOTS) {
    const distance = Math.hypot(x - kx, y - ky);
    if (distance < 1.9 && noise(x, y, 2043) > 0.3) return P.ASH1; // внутреннее кольцо
    if (distance < 3.4 && noise(x, y, 2045) > 0.3) return P.ASH2; // внешнее кольцо
  }
  const crack = CEIL_TIMBER_CRACKS[y * TEX_SIZE + x]!;
  if (crack === 1) return P.ASH1;
  if (crack === 2) color = P.ASH2;
  return color;
}

// ─────────────────────────── ceiling:krakow-metal ───────────────────────────

/** Балка перекрытия: ширина 8 текселов, шаг 32 (панели — остальные 24). */
const CEIL_METAL_BEAM_W = 8;
const CEIL_METAL_BEAM_PERIOD = 32;
/** Заклёпки 2×2 на панелях: столбец и строка левого тексела внутри полосы панелей. */
const CEIL_METAL_RIVETS: readonly (readonly [number, number])[] = [
  [6, 14],
  [25, 14],
  [6, 26],
  [25, 26],
];
/** Доля сорванных заклёпок. */
const CEIL_METAL_RIVET_TORN = 0.35;
/** Порог поля сварного валика на шве и под кромкой балки. */
const CEIL_METAL_WELD_EDGE = 0.58;
/** Порог пятна окисла и потёка копоти под балкой. */
const CEIL_METAL_OXIDE_EDGE = 0.64;
const CEIL_METAL_DRIP_EDGE = 0.6;
const CEIL_METAL_DRIP_REACH = 16;

/**
 * Металл под перекрытием (E, F): панели и сварные швы оплавленного металла
 * id 13 (вертикальный шов с неровным сдвигом, вальцовка, окисел rust1/rust2),
 * усиленные балкой 8 текселов через каждые 32: поле балки g1/g2, свет сверху
 * g3, тень снизу g0, болты 2×2 g3 через 16, сварной валик по нижней кромке.
 * Копоть ash2 свисает от балки вниз (под ней, не от кромки листа — шов мира
 * не может быть источником рисунка). Для вертикального `soffit` используется
 * id 13 (§2.5.1).
 */
function krakowCeilingMetal(x: number, y: number): number {
  const by = y & (CEIL_METAL_BEAM_PERIOD - 1);
  const px = x & 31;
  if (by < CEIL_METAL_BEAM_W) {
    // Балка: свет сверху, тень к панелям, болты через 16, сварка по кромке.
    if (by === 0) return P.G3;
    if (by === CEIL_METAL_BEAM_W - 1) return P.G0;
    const boltX = x & 15;
    if (boltX < 2 && (by === 3 || by === 4)) return by === 3 && boltX === 0 ? P.G3 : P.G1; // болт 2×2
    let color = grain(P.G1, P.G2, x, y, 2047, 0.3 + (noise(0, y, 2049) - 0.5) * 0.2);
    if (by === 1) color = P.G3; // свет сверху-слева
    if (by === CEIL_METAL_BEAM_W - 2) color = P.G1;
    if (by === CEIL_METAL_BEAM_W - 2 && noise(x >> 1, y, 2051) < 0.2 && smoothNoise(x, y, 2053, 16, TEX_SIZE) > CEIL_METAL_WELD_EDGE) {
      color = P.ASH6; // сварной валик по нижней кромке балки
    }
    return color;
  }
  // Панели в полосе под балкой: вертикальный шов 32, неровный сдвиг — как id 13.
  const band = y >> 5;
  const shiftV = Math.floor(noise(band, 0, 2055) * 3);
  const widthV = 2 + Math.floor(noise(band, 1, 2057) * 2);
  const atV = (px - shiftV) & 31;
  if (atV < widthV) {
    if (noise(x >> 1, y >> 1, 2059) < 0.12 && smoothNoise(x, y, 2061, 16, TEX_SIZE) > CEIL_METAL_WELD_EDGE) return P.ASH6;
    return grain(P.G1, P.G2, x, y, 2063, 0.2);
  }
  for (const [rx, ry] of CEIL_METAL_RIVETS) {
    const dx = px - rx;
    const dy = by - ry;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
    if (noise((x >> 5) * 4 + rx, (y >> 5) * 4 + ry, 2065) < CEIL_METAL_RIVET_TORN) {
      return dx > 0 && dy > 0 ? P.G1 : grain(P.RUST1, P.RUST2, x, y, 2067, 0.3); // сорвано: ржавое гнездо
    }
    return dx > 0 || dy > 0 ? P.G1 : P.G4; // блик слева-сверху, тень справа-снизу
  }
  const tone = noise(x >> 5, y >> 5, 2069); // тон панели
  const rolled = noise(0, y, 2071); // вальцовка
  const base = tone < 0.5 ? 0.1 + tone * 0.3 : 0.7 + (tone - 0.5) * 0.3;
  let color = grain(P.G2, P.ASH4, x, y, 2073, base + (rolled - 0.5) * 0.16, 0.2);
  if (atV === widthV) color = P.G3; // свет у шва
  if (by === CEIL_METAL_BEAM_W) color = P.G1; // тень балки на панели
  if (by === CEIL_METAL_BEAM_W + 1) color = P.G3; // кромка панели ловит свет
  const drip = (smoothNoise(x, 0, 2075, 16, TEX_SIZE) - CEIL_METAL_DRIP_EDGE) * 2 * CEIL_METAL_DRIP_REACH;
  const under = by - CEIL_METAL_BEAM_W;
  if (drip > 0 && under < drip) color = grain(color, P.ASH2, x, y, 2077, (1 - under / drip) * 0.7); // копоть под балкой
  const oxide = smoothNoise(x, y, 2079, 16, TEX_SIZE);
  if (oxide > CEIL_METAL_OXIDE_EDGE) {
    const spread = (oxide - CEIL_METAL_OXIDE_EDGE) / (1 - CEIL_METAL_OXIDE_EDGE);
    color = grain(color, P.RUST1, x, y, 2081, spread * 1.2);
    if (spread > 0.55) color = grain(color, P.RUST2, x, y, 2083, (spread - 0.55) / 0.45);
  }
  return color;
}

// ───────────────────────────── словарь и проверка ─────────────────────────────

/**
 * Словарь окружения сожжённого города (§2.5.1) — общий для стен и горизонталей:
 * `g0`–`g6`, `ash1`–`ash6`, `rust1`–`rust3`. Янтаря, знаков МИСП, земли,
 * багрового и подписей врагов в нём нет; `ash8` — угли декора, не материал.
 */
const CITY_TOKENS: ReadonlySet<number> = new Set<number>([
  P.G0, P.G1, P.G2, P.G3, P.G4, P.G5, P.G6,
  P.ASH1, P.ASH2, P.ASH3, P.ASH4, P.ASH5, P.ASH6,
  P.RUST1, P.RUST2, P.RUST3,
]);

/** Редкая кромка города (§2.1): разрешена не во всех листах и не больше доли. */
const CITY_RARE_TOKEN = P.ASH7;

/** Словарь листов: каждой записи §2.5.1 — своя текстура и зоны назначения. */
const HORIZONTAL_MATERIALS: Readonly<Record<string, HorizontalMaterial>> = Object.freeze({
  [FLOOR_KRAKOW_ASPHALT]: { plane: 'floor', zones: ['D', 'E'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowAsphalt) },
  [FLOOR_KRAKOW_SOIL]: { plane: 'floor', zones: ['D', 'F'], maxRare: 0.08, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowSoil) },
  [FLOOR_KRAKOW_WOOD]: { plane: 'floor', zones: ['D', 'E'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowWood) },
  [FLOOR_KRAKOW_DECK]: { plane: 'floor', zones: ['E', 'F'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowDeck) },
  [CEILING_KRAKOW_CONCRETE]: { plane: 'ceiling', zones: ['D', 'E'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowCeilingConcrete) },
  [CEILING_KRAKOW_TIMBER]: { plane: 'ceiling', zones: ['D'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowCeilingTimber) },
  [CEILING_KRAKOW_METAL]: { plane: 'ceiling', zones: ['E', 'F'], maxRare: 0, paint: () => createTexture(TEX_SIZE, TEX_SIZE, krakowCeilingMetal) },
});

/** Палитра «П-44» и имена её токенов — для сообщений проверки (значения уникальны). */
const PALETTE: ReadonlySet<number> = new Set(Object.values(P));
const TOKEN_NAMES: ReadonlyMap<number, string> = new Map(Object.entries(P).map(([name, token]) => [token, name]));

/**
 * Проверка листа — аналог checkWall стен (textures.ts): держит то, что контракт
 * §2.5.3 запрещает горизонталям, на уровне данных, а не взгляда:
 *  - холст — TEX_SIZE × TEX_SIZE (лист — как стена; 64 тексела = клетка);
 *  - светящихся текселов нет (fullbright на горизонталях запрещён §2.5.3);
 *  - прозрачных текселов нет: alpha и просветы в листах запрещены;
 *  - каждый тексел — словарь D/E/F (§2.5.1): `ash8`, янтарь, знаки МИСП,
 *    земля, багровое и подписи врагов не проходят;
 *  - `ash7` — редкая кромка (§2.1): доля листа не больше `maxRare`
 *    (почве — 8 % по §2.5.1, остальным листам ash7 не предусмотрен вовсе).
 * Ошибка художника падает здесь, при сборке словаря, — не в кадре.
 */
function checkHorizontal(name: string, material: HorizontalMaterial, texture: Texture): Texture {
  const what = `лист ${name} (${material.plane}, зоны ${material.zones.join('/')})`;
  if (texture.width !== TEX_SIZE || texture.height !== TEX_SIZE) {
    throw new Error(`${what}: холст ${texture.width}×${texture.height}, ожидалось ${TEX_SIZE}×${TEX_SIZE}`);
  }
  if (texture.fullbright !== undefined) {
    throw new Error(`${what}: светящийся тексел — fullbright на горизонталях запрещён (§2.5.3)`);
  }
  const offenders = new Map<number, string>();
  let rare = 0;
  for (let i = 0; i < texture.pixels.length; i++) {
    const pixel = texture.pixels[i]!;
    if (pixel === TRANSPARENT_PIXEL) {
      throw new Error(`${what}: прозрачный тексел №${i} — alpha и просветы в листах запрещены (§2.5.3)`);
    }
    const token = pixelToRgb(pixel);
    if (token === CITY_RARE_TOKEN) {
      rare++;
      continue;
    }
    if (offenders.has(token) || CITY_TOKENS.has(token)) continue;
    offenders.set(token, PALETTE.has(token) ? 'не словарь зоны D/E/F' : 'вне палитры «П-44»');
  }
  if (rare > 0 && material.maxRare === 0) {
    throw new Error(`${what}: ash7 в этом листе не предусмотрен (§2.5.1)`);
  }
  if (rare > texture.pixels.length * material.maxRare) {
    throw new Error(
      `${what}: ash7 — редкая кромка, не больше ${material.maxRare * 100} % материала (§2.1, §2.5.1), здесь ${((rare / texture.pixels.length) * 100).toFixed(1)} %`,
    );
  }
  if (offenders.size > 0) {
    const list = [...offenders]
      .map(([token, why]) => `${TOKEN_NAMES.get(token) ?? `0x${token.toString(16)}`} (${why})`)
      .join(', ');
    throw new Error(`${what}: токены вне словаря листа (§2.5.1, §2.5.3) — ${list}`);
  }
  return texture;
}

/**
 * Листы по ключам §2.5.1: таблица строится ПО СЛОВАРЮ, каждый лист проходит
 * checkHorizontal. Ключа нет в таблице — потребителю (casting движка) видна
 * заглушка-ошибка, подмены нет: то же правило, что у незнакомого id стен.
 * Движок горизонталей в v1 ещё не потребляет словарь (следующий этап — casting,
 * engine-dev) — до тех пор листы инертны и эталоны кадра не задевают.
 */
export function createHorizontalTextures(): Readonly<Record<string, Texture>> {
  const table: Record<string, Texture> = {};
  for (const [name, material] of Object.entries(HORIZONTAL_MATERIALS)) {
    table[name] = checkHorizontal(name, material, material.paint());
  }
  return Object.freeze(table);
}
