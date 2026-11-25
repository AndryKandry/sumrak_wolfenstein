/**
 * Карта Рейда вертикального среза — «Узел МИСП 7-Б» [game] (SUMWOLF-9).
 *
 * Авторская сетка 32×32 (SPEC «Карта среза»). Композиция:
 *  - периметр-«рубеж» — бетонная кладка МИСП (WALL_STONE): кольцевой коридор
 *    дозора вокруг всей карты и Тамбур входа;
 *  - крыло 1 «Казармы рейдеров» (северо-запад, бетон) — пропуск яруса 1;
 *  - крыло 2 «Склад фракционного оружия» (северо-восток, металлические
 *    панели WALL_METAL) — пропуск яруса 2 и складская камера (секрет 2);
 *  - крыло 3 «Логово Кукловода» (юго-восток, бетон) — цель Рейда: Кукловод
 *    с куклами; камера в логове — секрет 1 (медкит + патроны, за ярусом 2);
 *  - «Техническая зона» (юго-запад, бетон с металлической камерой) — запасы;
 *  - Точка входа и Точка эвакуации — в Тамбуре, у входа (GLOSSARY).
 *
 * Маршрут: вход → казармы (пропуск 1) → склад (дверь яруса 1) → логово
 * (дверь яруса 2) → назад в Тамбур к эвакуации. Кольцевой коридор и
 * перекрёсток коридоров дают обходные пути — Рейд не проходится «по прямой».
 *
 * Секреты (SUMWOLF-9): стены-обманки не моделируются — движок не умеет
 * push-walls, поэтому секрет — запертая ветка с грузом за ней:
 *  - секрет 2 «Складская камера»: за дверью яруса 1, супер-оружие из SPEC
 *    встанет сюда, когда появятся данные Арсенала (SUMWOLF-5); пока —
 *    патроны;
 *  - секрет 1 «Камера в логове»: за дверью яруса 2 — медкит + патроны.
 *
 * ДАННЫЕ, БЕЗ ЛОГИКИ (правила src/sim/data): только структуры и ссылки.
 * Проверки геометрии (замки, косяки, свободные спавны) — валидация данных
 * при сборке карты, без побочных эффектов. Состояние дверей (state/openness)
 * даёт sim; здесь — статичная часть DoorSnapshot.
 *
 * ЗАПРОС К visuals (SUMWOLF-26-фоллоуап): canonical-ключей для Точки входа,
 * Точки эвакуации и пропуска яруса 2 в словаре спрайтов ещё нет — в данных
 * использованы 'item:entry', 'item:evac', 'item:pass-2'. До добавления в
 * src/assets/sprites.ts эти сущности рисуются заглушкой-ошибкой (подмены
 * нет, ADR-0004).
 */
import { DOOR_TEXTURE, WALL_METAL, WALL_STONE } from '../../assets/texture-ids';
import type { DoorAxis, MapSnapshot } from '../types';
import type { EntitySpawn } from '../entities';

/** Размер сетки Рейда, клеток. */
export const RAID_MAP_W = 32;
export const RAID_MAP_H = 32;

/** Статичная часть двери в данных Рейда: состояние и openness даёт sim. */
export interface RaidDoorDef {
  /** Ячейка двери; в cells она — 0, идентичность двери — эта ячейка. */
  readonly x: number;
  readonly y: number;
  readonly axis: DoorAxis;
  /** id текстуры полотна из src/assets/texture-ids.ts. */
  readonly texture: number;
  /** Ярус ключа-пропуска МИСП: 0 — не заперта, n ≥ 1 — нужен пропуск яруса n. */
  readonly lockTier: number;
}

/** Прямоугольная зона Рейда в клетках. */
export interface RaidArea {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Секрет Рейда — зона, попадание в которую засчитывается. Слой данных для
 * «секреты: найдено и всего» (Snapshot — через architect, SUMWOLF-9).
 */
export interface RaidSecret {
  readonly id: string;
  /** Название для сообщений UI [game]. */
  readonly name: string;
  readonly area: RaidArea;
}

/** Точка входа оперативника МИСП: позиция и направление взгляда. */
export interface RaidPlayerSpawn {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

/** Карта Рейда целиком: сетка + двери + спавны + пропуска + секреты. */
export interface RaidMapData {
  readonly map: MapSnapshot;
  readonly doors: readonly RaidDoorDef[];
  readonly spawns: readonly EntitySpawn[];
  readonly playerSpawn: RaidPlayerSpawn;
  /**
   * Словарь пропусков Рейда: ярус замка → id ключа-пропуска МИСП (он же
   * canonical-ключ спрайта предмета). Id попадает в PlayerSnapshot.passIds.
   */
  readonly passes: Readonly<Record<number, string>>;
  readonly secrets: readonly RaidSecret[];
}

/**
 * Легенда шаблона: знак → значение ячейки (id текстуры из texture-ids, 0 —
 * пусто). Знаки дверей 'd' (открытая), '1' и '2' (замки ярусов 1 и 2) стоят
 * в пустых ячейках и сверяются со списком DOORS — расхождение данных
 * не замалчивается.
 */
const LEGEND: Readonly<Record<string, number>> = {
  '#': WALL_STONE,
  M: WALL_METAL,
  '.': 0,
  d: 0,
  '1': 0,
  '2': 0,
};

/** Знаки дверей в шаблоне: ячейка пустая, дверь описана в DOORS. */
const DOOR_SIGNS = 'd12';

/**
 * Послеровая разметка 32×32: слева направо — столбцы (x), сверху вниз —
 * строки (y). Каждая строка — ровно 32 знака; ошибки данных роняют загрузку
 * модуля (ADR-0004), а не подменяются.
 */
const ROWS: readonly string[] = [
  '################################',
  '#..............................#',
  '#.#######.....#.##############.#',
  '#.#######.....#.M......M.....M.#',
  '#.#######.....#.M......M.....M.#',
  '#.#######d#####.M......M.....M.#',
  '#.#...........#.M......MMdMMMM.#',
  '#.#..##.......#.M..MM........M.#',
  '#.#...........#.1............M.#',
  '#.#...........#.M............M.#',
  '#.#...........#.M........MM..M.#',
  '#.#..##.......#.M........MM..M.#',
  '#.#...........#.M............M.#',
  '#.#...........#.M............M.#',
  '#.#############.MMMMMMMMMMMMMM.#',
  '#..............................#',
  '#.###d#########.##############.#',
  '#.#...........#.#............#.#',
  '#.#...........#.#............#.#',
  '#.#..MM.MMM...#.#............#.#',
  '#.#..M....M...#.######..######.#',
  '#.#..M....M...#.#............#.#',
  '#.#..M....M...#.2..#.......#.#.#',
  '#.#..MMMMMM...#.#............#.#',
  '#.#...........#.#............#.#',
  '#.#...........#.#...#........#.#',
  '#.#...........#.#..##......#.#.#',
  '#.#...........#.#...d........#.#',
  '#.#...........#.#...#........#.#',
  '#.############################.#',
  '#..............................#',
  '################################',
];

/**
 * Двери Рейда: 6 штук, 2 запертые. Замки на магистрали вход → логово:
 * склад закрывается пропуском яруса 1 (лежит в казармах), логово — ярусом 2
 * (лежит на складе). Секретные ветки — за теми же замками.
 */
const DOORS: readonly RaidDoorDef[] = [
  // Тамбур входа → казармы рейдеров.
  { x: 9, y: 5, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Коридор дозора → складская камера (секрет 2, за замком яруса 1 всего крыла).
  { x: 25, y: 6, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Техническая зона, из перекрёстка коридоров.
  { x: 5, y: 16, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Камера в логове (секрет 1; сама ветка — за замком яруса 2).
  { x: 20, y: 27, axis: 'x', texture: DOOR_TEXTURE, lockTier: 0 },
  // Перекрёсток → склад фракционного оружия. Замок яруса 1.
  { x: 16, y: 8, axis: 'x', texture: DOOR_TEXTURE, lockTier: 1 },
  // Перекрёсток → логово Кукловода. Замок яруса 2.
  { x: 16, y: 22, axis: 'x', texture: DOOR_TEXTURE, lockTier: 2 },
];

/**
 * Словарь пропусков: ярус → id ключа-пропуска МИСП (canonical-ключ спрайта).
 * 'item:pass' есть в словаре спрайтов; 'item:pass-2' — запрос к visuals
 * (см. шапку файла).
 */
const PASSES: Readonly<Record<number, string>> = {
  1: 'item:pass',
  2: 'item:pass-2',
};

/** Точка входа оперативника МИСП — Тамбур, лицом на юг, в глубину Рейда. */
const PLAYER_SPAWN: RaidPlayerSpawn = { x: 11.5, y: 3.5, angle: Math.PI / 2 };

/**
 * Спавны сущностей: 12 врагов по крыльям (5 рейдеров, 3 фракционных солдата,
 * 3 куклы при Кукловоде, Кукловод), Точки входа/эвакуации, пропуска и груз.
 * Позиции — центры клеток (целое + 0.5); ячейка обязана быть пустой,
 * это проверяет createRaidMap, а в sim — spawnEntities.
 */
const SPAWNS: readonly EntitySpawn[] = [
  // Казармы рейдеров.
  { kind: 'raider', x: 4.5, y: 7.5, angle: -Math.PI / 2 },
  { kind: 'raider', x: 11.5, y: 9.5 },
  { kind: 'raider', x: 6.5, y: 12.5, angle: Math.PI },
  // Склад фракционного оружия (солдаты фракций).
  { kind: 'soldier', x: 19.5, y: 4.5 },
  { kind: 'soldier', x: 26.5, y: 8.5, angle: Math.PI },
  { kind: 'soldier', x: 21.5, y: 11.5, angle: Math.PI },
  // Логово Кукловода: куклы при хозяине, предбанник и зал.
  { kind: 'puppet', x: 20.5, y: 18.5 },
  { kind: 'puppet', x: 26.5, y: 23.5 },
  { kind: 'puppet', x: 21.5, y: 25.5 },
  { kind: 'puppeteer', x: 23.5, y: 25.5, angle: -Math.PI / 2 },
  // Техническая зона: рейдеры на запасах.
  { kind: 'raider', x: 4.5, y: 18.5 },
  { kind: 'raider', x: 11.5, y: 26.5, angle: Math.PI },

  // Точка входа и Точка эвакуации — Тамбур, у входа. Ключи — запрос к visuals.
  { kind: 'item', x: 10.5, y: 3.5, spriteKey: 'item:entry' },
  { kind: 'item', x: 12.5, y: 3.5, spriteKey: 'item:evac' },
  // Ключи-пропуска МИСП.
  { kind: 'item', x: 12.5, y: 12.5, spriteKey: 'item:pass' },
  { kind: 'item', x: 27.5, y: 12.5, spriteKey: 'item:pass-2' },

  // Казармы: подсумки рейдеров, аптечка.
  { kind: 'item', x: 3.5, y: 6.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 4.5, y: 12.5, spriteKey: 'item:ammo' },
  // Склад: арсенал фракции.
  { kind: 'item', x: 18.5, y: 12.5, spriteKey: 'item:ammo' },
  { kind: 'item', x: 21.5, y: 4.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 22.5, y: 9.5, spriteKey: 'item:ammo' },
  // Складская камера (секрет 2): сюда встанет супер-оружие из SPEC (SUMWOLF-5).
  { kind: 'item', x: 24.5, y: 4.5, spriteKey: 'item:ammo' },
  { kind: 'item', x: 26.5, y: 4.5, spriteKey: 'item:ammo' },
  // Техническая зона и её металлическая камера.
  { kind: 'item', x: 11.5, y: 19.5, spriteKey: 'item:ammo' },
  { kind: 'item', x: 4.5, y: 26.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 6.5, y: 21.5, spriteKey: 'item:ammo' },
  { kind: 'item', x: 9.5, y: 20.5, spriteKey: 'item:medkit' },
  // Логово и камера в логове (секрет 1): медкит + патроны за замком яруса 2.
  { kind: 'item', x: 27.5, y: 18.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 18.5, y: 26.5, spriteKey: 'item:medkit' },
  { kind: 'item', x: 18.5, y: 27.5, spriteKey: 'item:ammo' },
];

/** Секреты Рейда: зона + название. Всего — 2 (SPEC). */
const SECRETS: readonly RaidSecret[] = [
  { id: 'depot-cache', name: 'Складская камера', area: { x: 24, y: 3, w: 5, h: 3 } },
  { id: 'lair-cache', name: 'Камера в логове', area: { x: 17, y: 25, w: 3, h: 4 } },
];

/**
 * Шаблон → ячейки, построчно. Ошибка в данных не подменяется (ADR-0004): знак
 * вне легенды или строка не той длины — исключение при сборке карты.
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

function cellAt(cells: readonly number[], width: number, height: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= width || y >= height) return 1;
  return cells[y * width + x] ?? 1;
}

/**
 * Валидация данных карты: список DOORS обязан совпадать со знаками дверей в
 * шаблоне, косяки двери — стены, створы — пустые проходы, спавны — на пустых
 * клетках. Тихо «починить» данные нельзя: ошибка планировки Рейда роняет
 * сборку карты, а не ломает прохождение.
 */
function validateRaidData(
  rows: readonly string[],
  cells: readonly number[],
  doors: readonly RaidDoorDef[],
  spawns: readonly EntitySpawn[],
): void {
  const doorCells = new Set<string>();
  const signCells = new Set<string>();
  let y = 0;
  for (const row of rows) {
    for (let x = 0; x < row.length; x++) {
      const sign = row[x];
      if (sign !== undefined && DOOR_SIGNS.includes(sign)) signCells.add(`${x},${y}`);
    }
    y++;
  }
  for (const door of doors) {
    const key = `${door.x},${door.y}`;
    if (cellAt(cells, RAID_MAP_W, RAID_MAP_H, door.x, door.y) !== 0) {
      throw new Error(`Дверь (${key}) стоит в стене: ячейка должна быть пустой`);
    }
    // Косяки — стены вдоль линии двери, створы — пустые проходы по оси хода.
    const [dx, dy] = door.axis === 'x' ? [0, 1] : [1, 0];
    const jambA = cellAt(cells, RAID_MAP_W, RAID_MAP_H, door.x - dx, door.y - dy);
    const jambB = cellAt(cells, RAID_MAP_W, RAID_MAP_H, door.x + dx, door.y + dy);
    if (jambA === 0 || jambB === 0) {
      throw new Error(`Дверь (${key}): косяк должен быть стеной, найдено пусто`);
    }
    const flankA = cellAt(cells, RAID_MAP_W, RAID_MAP_H, door.x - dy, door.y - dx);
    const flankB = cellAt(cells, RAID_MAP_W, RAID_MAP_H, door.x + dy, door.y + dx);
    if (flankA !== 0 || flankB !== 0) {
      throw new Error(`Дверь (${key}): створ должен быть проходом, найдена стена`);
    }
    if (door.lockTier !== 0 && PASSES[door.lockTier] === undefined) {
      throw new Error(`Дверь (${key}): замок яруса ${door.lockTier} без пропуска в словаре PASSES`);
    }
    doorCells.add(key);
  }
  for (const key of signCells) {
    if (!doorCells.has(key)) throw new Error(`Знак двери (${key}) в шаблоне не описан в DOORS`);
  }
  for (const key of doorCells) {
    if (!signCells.has(key)) throw new Error(`Дверь (${key}) из DOORS не помечена в шаблоне`);
  }
  for (const spawn of spawns) {
    const cx = Math.floor(spawn.x);
    const cy = Math.floor(spawn.y);
    if (cellAt(cells, RAID_MAP_W, RAID_MAP_H, cx, cy) !== 0) {
      throw new Error(`Спавн «${spawn.kind}» в стене (${spawn.x}, ${spawn.y})`);
    }
  }
}

/**
 * Собрать карту Рейда среза: сетка, двери, спавны, пропуска, секреты.
 * Чистая функция без состояния — sim вызывает один раз при старте Рейда.
 */
export function createRaidMap(): RaidMapData {
  const cells = decodeTemplate(ROWS, RAID_MAP_W, RAID_MAP_H);
  validateRaidData(ROWS, cells, DOORS, SPAWNS);
  return {
    map: { width: RAID_MAP_W, height: RAID_MAP_H, cells },
    doors: DOORS,
    spawns: SPAWNS,
    playerSpawn: PLAYER_SPAWN,
    passes: PASSES,
    secrets: SECRETS,
  };
}
