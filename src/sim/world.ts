/**
 * Мир Рейда: запрос к сетке карты и ФИКСТУРА-ЗАГЛУШКА 16×16 для смоуков.
 *
 * ИГРА работает на карте Рейда из данных (createRaidMap(), data/raid-map.ts):
 * Sim собирает мир из неё — сетка, двери, спавны, Точка входа (SUMWOLF-10).
 * Заглушка здесь — НЕ игровой мир, а фикстура: на ней юнит-проверки смоков
 * гоняют геометрию (collision.ts) и анимацию (entities.ts) без авторской карты.
 * Переносить её в tests/ нельзя, не правя tests/, поэтому она осталась в этом
 * модуле с прежними именами экспортов (решение SUMWOLF-10).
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
import type { RaidMapData } from './data/raid-map';

/**
 * Ячейки, закрытые дверями (doors.ts): дверь, пока не открыта, для всего —
 * стена. Запрос один и тот же для движения, взгляда и лучей урона, поэтому
 * записан интерфейсом здесь, в корне зависимостей, а не в doors.ts.
 */
export interface CellBlocks {
  /** Ячейка (cx, cy) закрыта дверью? Стены сюда не входят — только двери. */
  blocks(cx: number, cy: number): boolean;
}

/** Ячейка занята стеной или закрытой дверью. */
export function isBlockedCell(map: MapSnapshot, cx: number, cy: number, doors: CellBlocks | null): boolean {
  return isWallCell(map, cx, cy) || (doors !== null && doors.blocks(cx, cy));
}

/** Размеры фикстуры, клеток. */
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

/** Точка входа оперативника МИСП в пузырь Пелены (GLOSSARY «Точка входа») — фикстуры. */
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
 *
 * У куклы — РОВНО ОДНО из `wave` / `insurance` (контракт EnemySpawn): иначе
 * sim не стартует. Кукла у Кукловода — волны wave-1; вторая, вдали от него, —
 * «страхующая».
 */
export const STUB_SPAWNS: readonly EntitySpawn[] = [
  { kind: 'raider', x: 5.5, y: 1.5 },
  { kind: 'raider', x: 12.5, y: 2.5 },
  { kind: 'soldier', x: 9.5, y: 4.5 },
  { kind: 'soldier', x: 1.5, y: 8.5 },
  { kind: 'puppeteer', x: 3.5, y: 11.5 },
  { kind: 'puppet', x: 1.5, y: 10.5, wave: 'wave-1' },
  { kind: 'puppet', x: 5.5, y: 11.5, insurance: true },
  { kind: 'item', x: 9.5, y: 1.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 6.5, y: 13.5, spriteKey: 'item:ammo' },
];

/**
 * Рейд-ЗАГЛУШКА целиком: та же форма данных, что у createRaidMap(). Смоуки
 * собирают на ней Sim для сценариев без авторской карты:
 *   new Sim(seed, STUB_RAID).
 * Дверей, пропусков и секретов нет — соответствующие системы не срабатывают.
 * Точка эвакуации задана полем evacPos, без записи в spawns: сущности Точки в
 * кадре фикстуры нет (смоук фикстуры пересчитывает её предметы — ровно
 * item:medkit и item:ammo).
 */
export const STUB_RAID: RaidDataWithEvacPos = {
  map: STUB_MAP,
  doors: [],
  spawns: STUB_SPAWNS,
  playerSpawn: PLAYER_SPAWN,
  // У Точки входа, клеткой восточнее: дальше радиуса достижения 0,6 — стоящий
  // на спавне оперативник не эвакуируется.
  evacPos: { x: 2.5, y: 1.5 },
  passTiers: {},
  secrets: [],
};

/** Позиция Точки эвакуации в данных Рейда: центр в клетках (ADR-0004 п. 14). */
export interface EvacPos {
  readonly x: number;
  readonly y: number;
}

/**
 * ПЕРЕХОДНЫЙ вид данных Рейда для sim (ADR-0004 п. 14; SUMWOLF-48).
 *
 * По контракту позиция Точки эвакуации — ОБЯЗАТЕЛЬНОЕ поле RaidMapData.evacPos,
 * записи сцены Точки в spawns больше нет, сущность Точки в evacPos ставит sim.
 * Поле объявляет RaidMapData (src/sim/data/raid-map.ts, владелец — content);
 * пока его там нет и сборка без него зелёная, sim принимает данные Рейда
 * с НЕобязательным evacPos:
 *  - evacPos есть — позиция из него (state.ts, evacPosition);
 *  - evacPos нет — прежнее правило: запись сцены с ключом EVAC_SPRITE_KEY.
 *
 * Когда поле стоит в RaidMapData у всех данных, этот тип, fallback по ключу и
 * EVAC_SPRITE_KEY уходят.
 */
export type RaidDataWithEvacPos = RaidMapData & { readonly evacPos?: EvacPos };

/**
 * Canonical-ключ спрайта Точки эвакуации. Пока у данных Рейда нет evacPos
 * (RaidDataWithEvacPos), по нему sim находит позицию Точки в спавнах: у сцены
 * полезной нагрузки нет (ItemSpawn.itemId), а «ЧТО это» для сцены называет
 * именно canonical-ключ (контракт EntityKind, types.ts).
 * Ключ объявляет src/assets/sprites.ts; sim его только читает.
 */
export const EVAC_SPRITE_KEY = 'item:evac';
