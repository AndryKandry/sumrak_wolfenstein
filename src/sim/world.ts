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
 *
 * СЛОИ КАРТЫ помимо cells: высоты (floorH / ceilH, Сектор высоты — ADR-0008)
 * и огонь (fire, Аура огня — SUMWOLF-267). Высоты и огонь — свойства КЛЕТКИ,
 * поэтому для тела они решаются здесь одним запросом isPassableCell (Ступень,
 * просвет, клетка огня), а для луча — только стены и двери (isBlockedCell):
 * непроходимое ≠ непрозрачное.
 */
import { WALL_STONE } from '../assets/texture-ids';
import { HEIGHTS } from './data/stats';
import { HEIGHT_UNITS_PER_CELL, type MapSnapshot, type RampDef } from './types';
import type { EntitySpawn } from './entities';
import type { RaidMapData, RaidPlayerSpawn } from './data/raid-map';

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
  // Зоны заражения (SUMWOLF-116; ADR-0004 п. 22): фикстура их не размечает и
  // выдаёт заглушку — пустой список (правило обязательных полей, types.ts).
  // Вне зон клетка рисуется базовым стилем Рейда — кадр прежний. Sim это поле
  // не читает: игровой логики зон в нём нет, читатель — render.
  zones: [],
};

/**
 * Ячейка занята стеной? Вне карты — тоже стена: Рейд не покидает пузырь
 * Пелены. Дыра в данных карты (ячейки нет) считается стеной, а не проходом.
 */
export function isWallCell(map: MapSnapshot, cx: number, cy: number): boolean {
  if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return true;
  return (map.cells[cy * map.width + cx] ?? 1) !== 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Сектора высот (ADR-0008 п. 2, 6–7; GLOSSARY «Сектор высоты», «Ступень»,
// «Единица высоты») — читатели слоя высот карты. Единицы — целые 1/16 клетки.
//
// Потребитель читает отсутствие слоя (переходный `?` у MapSnapshot.floorH /
// ceilH, types.ts) как «плоско»: пол 0, потолок 16 — до Ф3, когда компилятор
// content начнёт выдавать массивы. Вне карты — то же плоское (ADR-0008 п. 2),
// а не бросок: луч и тело у края карты не должны падать об ошибку данных.
// Нецелые / NaN-координаты клетки дают индекс NaN → undefined → плоское.
// ─────────────────────────────────────────────────────────────────────────────

/** Высота ПОЛА клетки (cx, cy), Единицы высоты: без слоя и вне карты — базовый пол 0. */
export function floorHAt(map: MapSnapshot, cx: number, cy: number): number {
  const floors = map.floorH;
  if (floors === undefined || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return 0;
  return floors[cy * map.width + cx] ?? 0;
}

/** Высота ПОТОЛКА клетки (cx, cy), Единицы высоты: без слоя и вне карты — 16 (клетка). */
export function ceilHAt(map: MapSnapshot, cx: number, cy: number): number {
  const ceils = map.ceilH;
  if (ceils === undefined || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return HEIGHT_UNITS_PER_CELL;
  return ceils[cy * map.width + cx] ?? HEIGHT_UNITS_PER_CELL;
}

// ─────────────────────────────────────────────────────────────────────────────
// Рампы (GLOSSARY «Рампа»; ADR-0011 §А, SUMWOLF-314-Ф1) — читатели слоя
// наклонных полов. Пол рампы линеен по оси и НЕПРЕРЫВЕН: значения — binary64,
// дробные Единицы высоты законны (IEEE-754 — результат бит в бит на всех
// машинах, ADR-0007 п. 7). Без слоя рамп (rampId отсутствует) все функции
// возвращают то же, что читатели плоских клеток, — Рейды без рамп побайтно
// прежние.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Id рампы клетки (cx, cy): 0 — плоская клетка (пол из floorH), иначе
 * 1 + индекс в MapSnapshot.ramps. Без слоя и вне карты — 0.
 */
function rampIdAt(map: MapSnapshot, cx: number, cy: number): number {
  const ids = map.rampId;
  if (ids === undefined || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return 0;
  return ids[cy * map.width + cx] ?? 0;
}

/** Запись рампы по id слоя rampId (1+); null — плоская клетка или дыра в данных. */
function rampOf(map: MapSnapshot, id: number): RampDef | null {
  return map.ramps?.[id - 1] ?? null;
}

/**
 * НЕПРЕРЫВНАЯ высота пола в точке (x, y), Единицы высоты (binary64, может быть
 * дробной) — ADR-0011 §А.1. Рамповая клетка: линейная формула
 * from + (to − from)·t/len, t — осевая координата точки внутри рампы, зажатая
 * в [0, len] (гвард float-края; внутри прямоугольника зажим не срабатывает).
 * Плоская клетка — то же, что floorHAt: целые Единицы, бит в бит прежнее.
 *
 * ГОРЯЧИЙ ПУТЬ: карта без слоя рамп отвечает прежним чтением floorHAt (один
 * лишний «слой есть?» — остальная форма вызова прежняя).
 */
export function floorHeightAt(map: MapSnapshot, x: number, y: number): number {
  const ids = map.rampId;
  if (ids === undefined) return floorHAt(map, Math.floor(x), Math.floor(y));
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const id = ids[cy * map.width + cx] ?? 0;
  if (id === 0) return floorHAt(map, cx, cy);
  const ramp = map.ramps?.[id - 1];
  if (ramp === undefined) return floorHAt(map, cx, cy);
  const axial = ramp.axis === 'x' ? x : y;
  const base = ramp.axis === 'x' ? ramp.x : ramp.y;
  const len = ramp.axis === 'x' ? ramp.w : ramp.h;
  const t = axial - base;
  const span = t < 0 ? 0 : t > len ? len : t;
  return ramp.from + ((ramp.to - ramp.from) * span) / len;
}

/**
 * Низший пол клетки (cx, cy), Единицы высоты — для рампы высота на её низшем
 * осевом крае (конец отрезка клетки вдоль оси наклона, ниже из двух концов);
 * для плоской клетки — floorHAt. Вместе с floorHighAt даёт ИНТЕРВАЛ пола клетки:
 * правило Ступени для рампы сравнивает тело с краем клетки, а не со серединой
 * (тело вступает на низкий край и едет по рампе, а не перепрыгивает её центр).
 */
export function floorLowAt(map: MapSnapshot, cx: number, cy: number): number {
  const id = rampIdAt(map, cx, cy);
  if (id === 0) return floorHAt(map, cx, cy);
  const ramp = rampOf(map, id);
  if (ramp === null) return floorHAt(map, cx, cy);
  const tLo = Math.max((ramp.axis === 'x' ? cx : cy) - (ramp.axis === 'x' ? ramp.x : ramp.y), 0);
  const tHi = Math.min((ramp.axis === 'x' ? cx : cy) + 1 - (ramp.axis === 'x' ? ramp.x : ramp.y), ramp.axis === 'x' ? ramp.w : ramp.h);
  const fLo = ramp.from + ((ramp.to - ramp.from) * tLo) / (ramp.axis === 'x' ? ramp.w : ramp.h);
  const fHi = ramp.from + ((ramp.to - ramp.from) * tHi) / (ramp.axis === 'x' ? ramp.w : ramp.h);
  return fLo < fHi ? fLo : fHi;
}

/** Высший пол клетки (cx, cy), Единицы высоты — пара к floorLowAt (верх рампового края клетки). */
export function floorHighAt(map: MapSnapshot, cx: number, cy: number): number {
  const id = rampIdAt(map, cx, cy);
  if (id === 0) return floorHAt(map, cx, cy);
  const ramp = rampOf(map, id);
  if (ramp === null) return floorHAt(map, cx, cy);
  const tLo = Math.max((ramp.axis === 'x' ? cx : cy) - (ramp.axis === 'x' ? ramp.x : ramp.y), 0);
  const tHi = Math.min((ramp.axis === 'x' ? cx : cy) + 1 - (ramp.axis === 'x' ? ramp.x : ramp.y), ramp.axis === 'x' ? ramp.w : ramp.h);
  const fLo = ramp.from + ((ramp.to - ramp.from) * tLo) / (ramp.axis === 'x' ? ramp.w : ramp.h);
  const fHi = ramp.from + ((ramp.to - ramp.from) * tHi) / (ramp.axis === 'x' ? ramp.w : ramp.h);
  return fLo < fHi ? fHi : fLo;
}

/**
 * Есть ли на карте слои высот (floorH) или рамп (rampId) — гвард FALL-учёта:
 * на ПЛОСКОЙ карте пол всюду 0, перепад при шаге невозможен, и вызывающий шаг
 * (player.ts, ai.ts) пропускает оба замера пола до и после — стоимость шага
 * бит в бит прежняя (горячий путь raid-1 и смоуков). Карта с высотами — учёт
 * включён (кромки и рампы решает сам замер).
 */
export function hasHeights(map: MapSnapshot): boolean {
  return map.floorH !== undefined || map.rampId !== undefined;
}

/**
 * Пол под точкой (x, y), Единицы высоты — НЕПРЕРЫВНО (floorHeightAt): на рампе
 * z-ноги тела едут по наклонной без скачков (ADR-0011 §Б.1/§Б.3). Для тела это
 * его z: тело стоит на полу карты в его позиции, z — производная позиции и
 * карты и в снапшот не идёт (ADR-0008 п. 6). Единственный способ узнать высоту
 * тела — спросить карту в его позиции; второго источника нет. Без рамп — пол
 * клетки точки, бит в бит прежнее.
 */
export function floorUnder(map: MapSnapshot, x: number, y: number): number {
  return floorHeightAt(map, x, y);
}

/**
 * Глаз тела в точке (x, y), КЛЕТКИ (float): непрерывный пол под точкой
 * (floorUnder — на рампе глаз «едет» по наклонной без скачков, ADR-0011 §Б.1)
 * + [К] ВЫ-2 eyeHeightUnits. Высота, на которой тело видит и стреляет
 * (ADR-0008 п. 7–8). В клетках, а не в единицах: так её интерполирует луч
 * (z = z0 + Δz · t) и так она выходит в ProjectileSnapshot.z — одного перевода
 * на луч, а не на клетку.
 */
export function eyeAt(map: MapSnapshot, x: number, y: number): number {
  return (floorUnder(map, x, y) + HEIGHTS.eyeHeightUnits) / HEIGHT_UNITS_PER_CELL;
}

/**
 * Клетка огня (MapSnapshot.fire, Аура огня SUMWOLF-267; [К] FIRE): 1 — очаг.
 * Без слоя и вне карты — нет. Для ТЕЛА такая клетка — стена (isPassableCell:
 * коллизии, граф пути, спавны), для ЛУЧА — прозрачна: лучи читают только
 * isBlockedCell, огонь в него не входит («непроходимое ≠ непрозрачное»).
 */
export function isFireCell(map: MapSnapshot, cx: number, cy: number): boolean {
  const fire = map.fire;
  if (fire === undefined || cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return false;
  return fire[cy * map.width + cx] === 1;
}

/**
 * Проходима ли клетка (cx, cy) для тела, стоящего на полу `floorBody` (Единицы
 * высоты) — правило Ступени (ADR-0008 п. 6, [К] ВЫ-1, ВЫ-3; SUMWOLF-315 FALL):
 * не стена и не закрытая дверь; пол клетки в пределах Ступени от пола тела;
 * просвет клетки (потолок − пол) ≥ minClearanceUnits.
 *
 * ПОЛ КЛЕТКИ — ИНТЕРВАЛОМ (ADR-0011 §Б.2: рампа проходима геометрией, а не
 * исключением): у рамповой клетки пол занимает отрезок [floorLow, floorHigh]
 * вдоль оси наклона, поэтому подъём сравнивается с НИЗШИМ краем клетки
 * (floorLow − floorBody ≤ Ступени — тело вступает на низкий край и едет по
 * рампе), спуск — с ВЫСШИМ (floorBody − floorHigh ≤ Ступени). Плоская клетка —
 * оба края равны floorHAt: правило бит в бит прежнее. Подъём больше Ступени —
 * стена для всех (Восхождение без изменений).
 *
 * СПУСК БОЛЬШЕ СТУПЕНИ — КРОМКА ПАДЕНИЯ (FALL, SUMWOLF-315): не барьер, а
 * сход с высоты — но только телу, которому падение разрешено
 * (`allowFall` — оперативник всегда; враг — спрыгиванием к цели, ai.ts, [К]
 * ПАД-4). По умолчанию (false) спуск больше Ступени — стена: граф пути
 * (path.ts), выборка прямых ИИ и проверки спавнов ведут себя по-прежнему, и
 * «парапет»/«окно» непроходимы, как стены. Отсюда же — правило симметричное
 * для графа пути: ребро вниз больше Ступени не существует (ADR-0011 §Б.2).
 *
 * НИЗ КЛЕТКИ ТЕЛА (`floorBodyLow`, SUMWOLF-313-Ф: диагностика с прода — враг
 * на рампе упирался в спуск: ребро графа считался от floorLow клетки рампы,
 * а slide — от непрерывного пола под телом, который выше края): спуск с
 * рамповой клетки сравнивается и с НИЗШИМ краём КЛЕТКИ ТЕЛА — тело, дошедшее
 * по склону до его низкого края, сходит со склона шагом ≤ Ступени (тот же
 * пол, от которого граф пути строит ребро вниз, path.ts floorLowAt). Плоская
 * клетка тела даёт floorLowAt ≡ floorHAt ≡ floorUnder — значение равно
 * `floorBody` бит в бит, правило прежнее (перепад 6 на плоском — по-прежнему
 * стена, [К] ВЫ-1). Читателю без клетки тела (проверка точки «тело стояло бы
 * здесь») передавать не нужно — по умолчанию `floorBody`.
 *
 * КЛЕТКА ОГНЯ (SUMWOLF-267) непроходима для всех тел тем же правилом — «огонь
 * жжёт всех» (спека §7Б.4): без системы периодического урона честнее стена для
 * тела. Читают её отсюда коллизии (collision.ts), граф пути (path.ts) и
 * проверки спавнов; лучи (rays.ts) — нет. Рейд без слоя огня — прежние
 * результаты бит в бит.
 */
export function isPassableCell(
  map: MapSnapshot,
  cx: number,
  cy: number,
  floorBody: number,
  doors: CellBlocks | null,
  allowFall = false,
  floorBodyLow: number = floorBody,
): boolean {
  if (isBlockedCell(map, cx, cy, doors)) return false;
  if (isFireCell(map, cx, cy)) return false;
  const step = HEIGHTS.stepHeightUnits;
  if ((map.rampId?.[cy * map.width + cx] ?? 0) === 0) {
    // Плоская клетка — прежняя формула бит в бит (горячий путь коллизий);
    // floorBodyLow отличается от floorBody только на рампе (см. шапку).
    const floor = floorHAt(map, cx, cy);
    const diff = floor - floorBody;
    if (diff > step || (!allowFall && diff < -step && floor - floorBodyLow < -step)) return false;
    return ceilHAt(map, cx, cy) - floor >= HEIGHTS.minClearanceUnits;
  }
  // Рамповая клетка — правило интервала пола (края клетки выше).
  if (floorLowAt(map, cx, cy) - floorBody > step) return false;
  const high = floorHighAt(map, cx, cy);
  if (!allowFall && floorBody - high > step) return false;
  return ceilHAt(map, cx, cy) - high >= HEIGHTS.minClearanceUnits;
}

/** Точка входа оперативника МИСП в пузырь Пелены (GLOSSARY «Точка входа») — фикстуры. */
export const PLAYER_SPAWN = {
  x: 1.5,
  y: 1.5,
  angle: 0,
} as const;

/**
 * Точки входа Отряда — фикстура на все места (ADR-0007 п. 3; SUMWOLF-148):
 * место 0 — прежняя PLAYER_SPAWN без изменения (сингл не сдвигается, ОТ-0),
 * места 1–4 — соседние свободные клетки Тамбура фикстуры, по клетке друг от
 * друга и не на Точке эвакуации (2.5; 1.5). Все смотрят на восток, как
 * место 0. Смок отряда собирается прямо на STUB_RAID:
 *   createSimState(seed, STUB_RAID, класс0, [класс1, класс2]).
 */
export const STUB_PLAYER_SPAWNS: readonly RaidPlayerSpawn[] = [
  PLAYER_SPAWN,
  { x: 1.5, y: 2.5, angle: 0 },
  { x: 2.5, y: 2.5, angle: 0 },
  { x: 1.5, y: 3.5, angle: 0 },
  { x: 3.5, y: 2.5, angle: 0 },
];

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
 * Рейд-ЗАГЛУШКА целиком: та же форма данных (RaidMapData), что у
 * createRaidMap(). Смоуки собирают на ней Sim для сценариев без авторской
 * карты:
 *   new Sim(seed, STUB_RAID).
 * Дверей, пропусков и секретов нет — соответствующие системы не срабатывают.
 * Зон заражения в карте фикстуры нет: STUB_MAP выдаёт zones = [] — пол и
 * потолок базовым стилем Рейда.
 * Точка эвакуации задана полем evacPos — обязательным, как у авторской карты
 * (ADR-0004 п. 14), без записи в spawns: сущность Точки ставит sim (state.ts)
 * — десятая и последняя в entities, id 10. Предметов фикстуры в кадре три:
 * item:medkit, item:ammo и Точка (item:evac-closed, пока Этап Рейда — 'hunt').
 */
export const STUB_RAID: RaidMapData = {
  map: STUB_MAP,
  doors: [],
  spawns: STUB_SPAWNS,
  // Точки входа Отряда — все места (STUB_PLAYER_SPAWNS): сингл берёт [0] и есть
  // прежняя PLAYER_SPAWN (ОТ-0); смок отряда ставит 2–5 оперативников тем же
  // фикстуром. Авторская карта выдаёт ровно SQUAD_MAX записей (SUMWOLF-149).
  playerSpawns: STUB_PLAYER_SPAWNS,
  // У Точки входа, клеткой восточнее: дальше радиуса достижения 0,6 — стоящий
  // на спавне оперативник не эвакуируется.
  evacPos: { x: 2.5, y: 1.5 },
  passTiers: {},
  secrets: [],
};
