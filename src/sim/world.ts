/**
 * Карта-ЗАГЛУШКА 16×16 для скелета (SUMWOLF-1): периметр, комнаты и коридоры —
 * на ней проверяются движение, коллизии и спрайты. Авторская карта Рейда ~32×32
 * (стены/двери/спавны/подборы/секреты) — данные в src/sim/data, задача
 * SUMWOLF-9; эта заглушка уходит вместе с ней.
 *
 * КОНТРАКТ ЯЧЕЙКИ (SUMWOLF-23, ADR-0004): значение ячейки — id текстуры стены
 * в таблице движка, 0 — пусто. Для sim стена — любая непустая ячейка: материала
 * карты sim не знает. Id попадает в ячейки из ДАННЫХ карты — константой из
 * листового словаря src/assets/texture-ids.ts: это единственный модуль
 * src/assets, который sim вправе импортировать (остальные зависят от движка
 * и палитры).
 */
import { WALL_STONE } from '../assets/texture-ids';
import type { MapSnapshot } from './types';
import type { EntitySpawn } from './entities';

export const MAP_W = 16;
export const MAP_H = 16;

/**
 * Легенда шаблона: знак → значение ячейки. Решётка — бетонная кладка МИСП,
 * точка — пусто.
 */
const LEGEND: Readonly<Record<string, number>> = { '#': WALL_STONE, '.': 0 };

/** Послеровая разметка: слева направо — столбцы, сверху вниз — строки. */
const ROWS: readonly string[] = [
  '################',
  '#......#.......#',
  '#......#..#....#',
  '#..#......#..#.#',
  '#..#.........#.#',
  '#......#.......#',
  '#......#....#..#',
  '#.#....#....#..#',
  '#.#.......#....#',
  '#...####..#....#',
  '#...#........#.#',
  '#...#........#.#',
  '#......#######.#',
  '#......#.......#',
  '#......#..#....#',
  '################',
];

/**
 * Шаблон → ячейки, построчно. Ошибка в данных не подменяется (ADR-0004): знак
 * вне легенды или строка не той длины — исключение при загрузке модуля,
 * а не дыра либо лишняя стена.
 */
function decodeTemplate(rows: readonly string[], width: number, height: number): number[] {
  if (rows.length !== height) {
    throw new Error(`Шаблон карты: строк ${rows.length}, ожидалось ${height}`);
  }
  const cells: number[] = [];
  for (const row of rows) {
    if (row.length !== width) {
      throw new Error(`Шаблон карты: в строке «${row}» ячеек ${row.length}, ожидалось ${width}`);
    }
    for (const sign of row) {
      const id = LEGEND[sign];
      if (id === undefined) throw new Error(`Шаблон карты: знак «${sign}» не описан в легенде`);
      cells.push(id);
    }
  }
  return cells;
}

export const STUB_MAP: MapSnapshot = {
  width: MAP_W,
  height: MAP_H,
  cells: decodeTemplate(ROWS, MAP_W, MAP_H),
};

/**
 * Ячейка занята стеной? Вне карты — тоже стена: Рейд не покидает пузырь
 * Пелены. Дыра в данных карты (ячейки нет) считается стеной, а не проходом.
 */
export function isWallCell(map: MapSnapshot, cx: number, cy: number): boolean {
  if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return true;
  return (map.cells[cy * map.width + cx] ?? 1) !== 0;
}

/** Точка входа оперативника МИСП в пузырь Пелены (GLOSSARY «Точка входа»). */
export const PLAYER_SPAWN = {
  x: 1.5,
  y: 1.5,
  angle: 0,
} as const;

/**
 * СПАВНЫ-ЗАГЛУШКИ к карте-заглушке: каждый вид сущности на карте, чтобы
 * движение, коллизии и спрайты проверялись на всём наборе. Куклы стоят при
 * Кукловоде (GLOSSARY). Ключи предметов — canonical из словаря src/assets
 * (`item:medkit`, `item:ammo`). Расстановку для авторской карты задаёт content
 * (src/sim/data), не sim.
 */
export const STUB_SPAWNS: readonly EntitySpawn[] = [
  { kind: 'raider', x: 5.5, y: 1.5 },
  { kind: 'raider', x: 12.5, y: 2.5 },
  { kind: 'soldier', x: 9.5, y: 4.5 },
  { kind: 'soldier', x: 1.5, y: 8.5 },
  { kind: 'puppeteer', x: 3.5, y: 11.5 },
  { kind: 'puppet', x: 1.5, y: 10.5 },
  { kind: 'puppet', x: 5.5, y: 11.5 },
  { kind: 'item', x: 9.5, y: 1.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 6.5, y: 13.5, spriteKey: 'item:ammo' },
];
