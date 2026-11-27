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
 *  - зоны (§2.5): бетон и сталь — словарь зоны A «Рубеж», поэтому здесь нет
 *    ни ржавчины, ни багрового; единственное цветное — янтарь разметки и знак
 *    МИСП на двери;
 *  - затемнение по дистанции кадр НЕ запекает: его накладывает движок (§2.7).
 * Генерация детерминирована: шум — чистая функция координат (raster.ts).
 */
import { createTexture, TEX_SIZE, type Texture, type TexturePainter } from '../render/engine/texture';
import { P } from '../render/palette';
import { grain, noise, speck } from './raster';

/*
 * Спрайты (враги, предметы) живут в sprites.ts — там же их словарь по
 * canonical-ключам. Отсюда они только перепубликуются: точка сборки и смоук
 * движка берут спрайтовые текстуры по пути assets/textures.
 */
export { createSpriteTextures, SPRITE_ENEMY, SPRITE_ITEM, SPRITE_MARKER } from './sprites';

/** id текстур стен и двери (значение ячейки карты = id). Словарь зоны A «Рубеж». */
export const WALL_STONE = 1;
export const WALL_METAL = 2;
export const DOOR_TEXTURE = 3;

/**
 * Бетонная кладка МИСП: блоки 32×16 в перевязке, швы, светлая кромка
 * сверху-слева, тень снизу-справа, сколы. Тон блока меняется от блока к блоку.
 */
const paintConcrete: TexturePainter = (x, y) => {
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
};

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
  ];
}
