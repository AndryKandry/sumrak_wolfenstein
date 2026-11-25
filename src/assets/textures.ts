/**
 * PROVISIONAL-текстуры (SUMWOLF-2): простые процедурные текстуры стен и двери
 * плюс прямоугольные заглушки спрайтов — ровно то, что нужно рейкастеру для
 * проверки. Нормальные генераторы по палитре дизайн-системы sumwolf — SUMWOLF-3;
 * этот модуль будет заменён, движку достаточно интерфейса Texture (ADR-0003).
 *
 * Цвета — только токены palette.ts и РАЗРЕШЁННЫЕ преобразования дизайн-системы
 * (docs/design/DESIGN.md §2.4): затемнение токена и дизеринг двух соседних
 * токенов по матрице Байера. Никаких новых hex и никакого смешения «в третий».
 * Генерация детерминирована: шум — чистая функция координат, без Math.random().
 */
import { darkenRgb, ditherRgb } from '../render/engine/pixel';
import { PALETTE } from '../render/palette';
import { createTexture, TEX_SIZE, type Texture, type TexturePainter } from '../render/engine/texture';

/** id текстур стен и двери (значение ячейки карты = id). */
export const WALL_STONE = 1;
export const WALL_METAL = 2;
export const DOOR_TEXTURE = 3;

/** id текстур спрайтов (EngineSprite.texture). */
export const SPRITE_ENEMY = 1;
export const SPRITE_ITEM = 2;
/** Однотонный маркер — для проверок и отладки глубины. */
export const SPRITE_MARKER = 3;

/** Оттенки — токены палитры и их затемнение. */
const T = {
  /** Швы, тени, провалы: пол, затемнённый на четверть. */
  seam: darkenRgb(PALETTE.floor, 0.75),
  /** Базовый тон поверхности. */
  base: PALETTE.wall,
  /** Светлая грань, кромки, заклёпки. */
  light: PALETTE.grid,
  /** Отметка МИСП: полоса на двери, предметы. */
  tint: PALETTE.player,
} as const;

/** Детерминированный шум без состояния: те же (x, y, salt) — то же число [0, 1). */
function noise(x: number, y: number, salt: number): number {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77) ^ Math.imul(salt + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Зерно поверхности: тон с шумовой долей затемнённых пикселей по Байеру. */
function textured(tone: number, depth: number, x: number, y: number, salt: number): number {
  return ditherRgb(
    darkenRgb(T.base, tone * depth),
    darkenRgb(T.base, tone),
    x,
    y,
    0.15 + noise(x, y, salt) * 0.5,
  );
}

/** Бетонная кладка МИСП: блоки 32×16 в перевязке, швы, кромка света, сколы. */
const paintStone: TexturePainter = (x, y) => {
  const row = y >> 4; // ряд кладки
  const shifted = x + (row & 1) * 16; // перевязка швов
  const lx = shifted & 31;
  const ly = y & 15;
  if (ly >= 14 || lx >= 30) return T.seam; // шов
  const tone = 0.68 + noise(shifted >> 5, row, 11) * 0.32; // тон блока
  let color = textured(tone, 0.72, x, y, 23);
  if (ly === 0 || lx === 0) color = darkenRgb(T.light, tone); // свет сверху-слева
  if (ly === 13 || lx === 29) color = darkenRgb(T.base, tone * 0.5); // тень кромки
  if (noise(x, y, 37) > 0.965) color = T.seam; // скол
  return color;
};

/** Металлические панели 32×32: швы, горизонтальная фактура, заклёпки, царапина. */
const paintMetal: TexturePainter = (x, y) => {
  const px = x & 31;
  const py = y & 31;
  if (px < 2 || py < 2) return T.seam; // шов панели
  // Заклёпка: блик слева-сверху, тень справа-снизу.
  for (const cx of [6, 25]) {
    for (const cy of [6, 25]) {
      const ox = px - cx;
      const oy = py - cy;
      if (Math.abs(ox) <= 1 && Math.abs(oy) <= 1) return ox > 0 || oy > 0 ? T.seam : T.light;
    }
  }
  const panel = 0.78 + noise(x >> 5, y >> 5, 5) * 0.22;
  const brushed = 0.82 + noise(0, y, 7) * 0.18; // горизонтальные полосы
  let color = textured(panel * brushed, 0.72, x, y, 9);
  if (py === 2 || px === 2) color = darkenRgb(T.light, panel); // кромка панели
  // Царапина: диагональ.
  if (py - 4 === ((px * 3) & 31) && px > 8 && px < 20) color = darkenRgb(T.light, 0.85);
  return color;
};

/** Дверь: рама, вертикальные доски и полоса «внимание» с отметкой МИСП. */
const paintDoor: TexturePainter = (x, y) => {
  if (x < 3 || x > 60 || y < 3 || y > 60) return PALETTE.floor; // рама
  if (y >= 26 && y < 38) {
    return ((x + y) >> 2) & 1 ? T.tint : darkenRgb(T.base, 0.45); // диагональная полоса
  }
  const lx = x & 7;
  if (lx === 0) return T.seam; // стык досок
  const tone = 0.78 + noise(x >> 3, 0, 3) * 0.22;
  let color = textured(tone, 0.7, x, y, 13);
  if (lx === 1) color = darkenRgb(T.light, tone);
  // Заклёпки по верхней и нижней кромке полотна.
  if ((y === 6 || y === 57) && (x & 7) === 4) color = T.light;
  return color;
};

/** Заглушка врага (рейдер): корпус и голова прямоугольниками. */
const paintEnemy: TexturePainter = (x, y) => {
  if (x >= 20 && x < 44 && y >= 16 && y < 64) {
    return y < 22 || y >= 48 ? darkenRgb(PALETTE.danger, 0.55) : PALETTE.danger; // корпус
  }
  if (x >= 26 && x < 38 && y >= 4 && y < 16) {
    const eye = y === 9 && (x === 29 || x === 34);
    return eye ? PALETTE.gaze : T.tint; // голова
  }
  return null;
};

/** Заглушка предмета (аптечка/патроны/пропуск): коробка с крышкой и крестом. */
const paintItem: TexturePainter = (x, y) => {
  if (x < 16 || x >= 48 || y < 36 || y >= 56) return null;
  if (y < 40) return darkenRgb(PALETTE.gaze, 0.7); // крышка
  const cross =
    y >= 44 && y < 52 && x >= 29 && x < 35 && (y === 47 || y === 48 || x === 31 || x === 32);
  return cross ? PALETTE.danger : T.tint;
};

/** Сплошной маркер: весь квадрат непрозрачный. */
const paintMarker: TexturePainter = () => PALETTE.gaze;

/**
 * Текстуры стен и двери по id (индекс = id). Слот 0 не используется:
 * ячейка со значением 0 — пусто.
 */
export function createWallTextures(): Texture[] {
  const unused = createTexture(TEX_SIZE, TEX_SIZE, () => null);
  return [
    unused,
    createTexture(TEX_SIZE, TEX_SIZE, paintStone),
    createTexture(TEX_SIZE, TEX_SIZE, paintMetal),
    createTexture(TEX_SIZE, TEX_SIZE, paintDoor),
  ];
}

/** Текстуры спрайтов по id (индекс = id). Слот 0 не используется. */
export function createSpriteTextures(): Texture[] {
  const unused = createTexture(TEX_SIZE, TEX_SIZE, () => null);
  return [
    unused,
    createTexture(TEX_SIZE, TEX_SIZE, paintEnemy),
    createTexture(TEX_SIZE, TEX_SIZE, paintItem),
    createTexture(TEX_SIZE, TEX_SIZE, paintMarker),
  ];
}
