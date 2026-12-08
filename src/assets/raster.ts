/**
 * Растровые примитивы генераторов src/assets: детерминированный шум (белый и
 * гладкий), зерно по Байеру, seeded-генератор, легенда знаков шаблонов и разбор
 * шаблонов (ASCII-арт → маска).
 *
 * Правила (ADR-0003, DESIGN.md §2.4):
 *  - детерминированность: шум — чистая функция координат, без Math.random и
 *    состояния; одинаковые (x, y, salt) — всегда одно число. Где рисунку нужен
 *    ПОРЯДОК случайных чисел (геометрия разряда, pelena.ts), берётся seeded():
 *    тот же seed — та же последовательность, состояние живёт внутри замыкания;
 *  - никаких новых цветов: примитивы только ВЫБИРАЮТ между уже заданными
 *    токенами палитры, не смешивая их.
 */
import { ditherRgb, type Rgb } from '../render/engine/pixel';
import { P } from '../render/palette';

/**
 * Легенда шаблонов: знак → токен «П-32». Единая для всех шаблонов src/assets
 * (спрайты — sprites.ts, бюсты — busts.ts), чтобы одна буква не значила
 * разные токены в двух генераторах. Точка — прозрачный тексель (её разбирает
 * генератор, не легенда). Серая шкала — цифра (индекс токена); в остальных
 * семьях строчная буква — тёмная или базовая ступень, прописная — светлая.
 * Ржавчина u/r/R и земля d/e/D — три ступени; у остальных семей две.
 * Светящиеся знаки сюда не входят: свечение — свойство тексела спрайта,
 * его подписывает sprites.ts (GLOW).
 */
export const SIGN_TOKENS: Readonly<Record<string, number>> = {
  '0': P.G0,
  '1': P.G1,
  '2': P.G2,
  '3': P.G3,
  '4': P.G4,
  '5': P.G5,
  '6': P.G6,
  '7': P.G7,
  '8': P.G8,
  d: P.EARTH1,
  e: P.EARTH2,
  D: P.EARTH3,
  u: P.RUST1,
  r: P.RUST2,
  R: P.RUST3,
  i: P.SKIN1,
  s: P.SKIN2,
  S: P.SKIN3,
  o: P.OLIVE1,
  O: P.OLIVE2,
  a: P.AMBER,
  A: P.AMBER_HI,
  x: P.SIGNAL,
  y: P.PELENA1,
  z: P.PELENA2,
  Z: P.PELENA3,
  m: P.MISP1,
  M: P.MISP2,
  p: P.PLASMA1,
  q: P.PLASMA2,
};

/** Детерминированный шум без состояния: те же (x, y, salt) — то же число [0, 1). */
export function noise(x: number, y: number, salt: number): number {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77) ^ Math.imul(salt + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Гладкое поле: те же (x, y, salt) — то же число [0, 1), но соседние точки
 * близки — в отличие от белого шума noise. Решётка узлов с шагом `cells`
 * текселей, между узлами — интерполяция с плавным шагом; `period` — период поля
 * в текселях (узлов на сторону period / cells, целое).
 *
 * Период задают равным стороне текстуры: поле периодично, и на стыке соседних
 * клеток стены (каждая клетка — та же текстура) шва нет. Так получаются пятна
 * и потёки больше одного узора шума — сырость и сколы штукатурки, масса
 * обрастания (textures.ts, pelena.ts). Аргументы — не обязательно целые: поле
 * берут и в сдвинутой точке (доменная деформация).
 */
export function smoothNoise(x: number, y: number, salt: number, cells: number, period: number): number {
  const nodes = period / cells;
  if (!Number.isInteger(nodes) || nodes < 1) {
    throw new Error(`smoothNoise: период ${period} не кратен шагу решётки ${cells}`);
  }
  const fx = (x + 0.5) / cells;
  const fy = (y + 0.5) / cells;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const wrap = (index: number): number => ((index % nodes) + nodes) % nodes;
  const left = wrap(x0);
  const right = wrap(x0 + 1);
  const top = wrap(y0);
  const bottom = wrap(y0 + 1);
  const upper = noise(left, top, salt) + (noise(right, top, salt) - noise(left, top, salt)) * sx;
  const lower = noise(left, bottom, salt) + (noise(right, bottom, salt) - noise(left, bottom, salt)) * sx;
  return upper + (lower - upper) * sy;
}

/**
 * Детерминированный ГПСЧ со состоянием (mulberry32): тот же seed — та же
 * последовательность чисел [0, 1). Math.random под запретом (ADR-0003): seed —
 * часть данных генератора, поэтому картинка одна и та же при каждом запуске.
 */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Зерно поверхности: доля `t` пикселей `light` на фоне `dark` по матрице
 * Байера 4×4, с шумовым разбросом ±jitter — чтобы фактура не выглядела
 * регулярной сеткой. `dark` и `light` — соседние ступени одного семейства.
 */
export function grain(dark: Rgb, light: Rgb, x: number, y: number, salt: number, t: number, jitter = 0): Rgb {
  const share = t + (noise(x, y, salt) - 0.5) * jitter;
  return ditherRgb(dark, light, x, y, share);
}

/** Редкие вкрапления (сколы, потёртости): true примерно в `share` точек. */
export function speck(x: number, y: number, salt: number, share: number): boolean {
  return noise(x, y, salt) < share;
}

/**
 * Разобрать ASCII-шаблон в строки строго `width` × `height`.
 *
 * Шаблон — художник пишет пиксели знаками и видит результат прямо в коде
 * (git diff читаем). Разметка: строка шаблона = строка пикселей; пустые
 * строки и ограждающие символы '|' в начале/конце не учитываются.
 *
 * Строгий разбор: шаблон — статические данные, и ошибка в нём (строка не той
 * длины, лишняя строка) означает искалеченный спрайт или знак. Такая ошибка
 * должна упасть сразу при создании атласа, а не молча обрезать пиксели.
 */
export function parseTemplate(text: string, width: number, height: number, what: string): string[] {
  const rows: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const row = line.startsWith('|') ? line.slice(1, 1 + width) : line;
    const extra = line.startsWith('|') ? line.slice(1 + width).trim() : '';
    if (row.length !== width || (extra !== '' && extra !== '|')) {
      throw new Error(`${what}: строка ${rows.length} шаблона не ${width} знаков: «${line}»`);
    }
    rows.push(row);
  }
  if (rows.length !== height) {
    throw new Error(`${what}: строк в шаблоне ${rows.length}, ожидалось ${height}`);
  }
  return rows;
}

/**
 * Разреженный слой (рана, метка поверх позы): метки [ряд, столбец, знаки] на
 * прозрачном холсте `size`×`size` — обратный ход к parseTemplate: шаблон
 * собирается из нескольких меток, и художник правит рану, не выписывая 32
 * строки точек. По умолчанию — холст кадра врага, 32 тексела (все слои ран
 * enemy-frames.ts и enemy-frames-f4.ts — 32×32). Куда слой лёг, проверяет тот,
 * кто его накладывает (wounded в enemy-frames.ts: только на тело позы).
 * Живёт здесь, а не в enemy-frames.ts: модуль кадров Ф4 собирает свои слои тем
 * же примитивом, а enemy-frames.ts читает его словарь — импорт был бы кольцом.
 */
export function layer(marks: readonly (readonly [number, number, string])[], size = 32): string {
  const lines: string[][] = [];
  for (let y = 0; y < size; y++) lines.push(new Array<string>(size).fill('.'));
  for (const [y, x, signs] of marks) {
    if (y < 0 || y >= size || x < 0 || x + signs.length > size) {
      throw new Error(`слой раны за краем холста: (${x}, ${y}) «${signs}»`);
    }
    for (let i = 0; i < signs.length; i++) lines[y]![x + i] = signs[i]!;
  }
  return lines.map((line) => line.join('')).join('\n');
}
