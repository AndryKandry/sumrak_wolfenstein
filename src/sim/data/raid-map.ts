/**
 * Карта Рейда вертикального среза — «Узел МИСП 7-Б» [game] (SUMWOLF-9).
 *
 * Авторская сетка 32×32 (SPEC «Карта среза»). Композиция (буквы зон пола —
 * см. «Зоны пола» ниже):
 *  - периметр-«рубеж» — бетонная кладка МИСП (WALL_STONE): кольцевой коридор
 *    дозора вокруг всей карты и Тамбур входа (зона A);
 *  - крыло 1 «Казармы рейдеров» (северо-запад, бетон) — пропуск яруса 1
 *    (зона B);
 *  - крыло 2 «Склад фракционного оружия» (северо-восток, металлические
 *    панели WALL_METAL) — пропуск яруса 2 и складская камера (секрет 2)
 *    (зона B);
 *  - крыло 3 «Логово Кукловода» (юго-восток, бетон) — цель Рейда: Кукловод
 *    с куклами; камера в логове — секрет 1 (медкит + патроны, за ярусом 2)
 *    (зона C);
 *  - «Техническая зона» (юго-запад, бетон с металлической камерой) — запасы
 *    (зона B);
 *  - Точки входа отряда (playerSpawns, SUMWOLF-149: пять мест оперативников,
 *    [0] — прежняя Точка входа) и Точка эвакуации (поле evacPos) — в Тамбуре,
 *    у входа (GLOSSARY); спавн сцены item:entry стоит на клетке Точки входа.
 *
 * Маршрут: вход → казармы (пропуск 1) → склад (дверь яруса 1) → логово
 * (дверь яруса 2) → назад в Тамбур к эвакуации. Кольцевой коридор и
 * перекрёсток коридоров дают обходные пути — Рейд не проходится «по прямой».
 *
 * Секреты (SUMWOLF-9): стены-обманки не моделируются — движок не умеет
 * push-walls, поэтому секрет — запертая ветка с грузом за ней:
 *  - секрет 2 «Складская камера»: за дверью яруса 1 — ствол «Сулейман» на
 *    месте зарезервированного ящика (26,5; 4,5) и патроны (SUMWOLF-67/5);
 *  - секрет 1 «Камера в логове»: за дверью яруса 2 — медкит + патроны; камера
 *    замкнута стеной и с севера (SUMWOLF-42) — вход только через дверь (20,27).
 *
 * Состав Рейда — 30 по [К]-балансу (docs/balance-slice-v1.md §2.1/§7.2,
 * SUMWOLF-11): 10 рейдеров (казармы + техзона), 6 солдат (склад), 13 кукол
 * (11 в логове волнами §6.3 + 2 Страхующие куклы), Кукловод. Волны кукол —
 * тегами `wave` в спавнах (ante-room/wave-1/wave-2/wave-3), Страхующие куклы —
 * `insurance: true`. Страхующие куклы — вне логова, в металлической камере
 * техзоны: истребление всех кукол требует выхода за пределы логова
 * (канон ст. 1703, решение О-1).
 *
 * Лор-декор Пелены (SUMWOLF-103): 8 новых клеток стен со следом разряда
 * (WALL_PELENA_SPARK / WALL_PELENA_SPARK2, знаки S/s легенды, чередуются) —
 * у входа (Тамбур, 2) и в глубине логова (Северная комната и камера в
 * логове, 6);
 * только на бывших пустых клетках — новая стена не должна открывать проходы
 * в моделях, где знак не распознан как стена (balance-smoke читает «#M»).
 * Декоративные, в стороне от дверей и магистралей. Плюс 9 записей декора в
 * SPAWNS без itemId: 4 фантом-тени (item:phantom-shadow) и 5 аномальных узлов
 * (item:anomaly-node) — не подбираются, текстура пола и проёмов не меняют
 * проходимость (BFS tmp/s103-bfs.mjs: 622 свободных клетки, 0 карманов).
 *
 * Зонные стены крыльев (SUMWOLF-3 хвост; раскладка по разметке зон SUMWOLF-116):
 * стена заменяется стеной — сетка свободных клеток, BFS-проходимость и замки не
 * меняются. Знак → id — в LEGEND; раскладка (включительно, клетки):
 *  - казармы (x=3..13, y=6..13) — только 4 внутренних каменных блока «##»
 *    (5,7), (6,7), (5,11), (6,11): WALL_BARRACKS на трёх и табличка с полкой
 *    WALL_BARRACKS_ROOM на (6,7) — одна на вид, декор в соседних клетках
 *    удваивается. Обсаживающие казармы стены (x=2, x=14, ряды y=5 и y=14)
 *    выходят на кольцевой коридор дозора, Тамбур и горловину — остаются
 *    WALL_STONE (Рубеж, A);
 *  - склад (x=17..28, y=3..13) и техзона (x=3..13, y=17..28) — WALL_METAL
 *    остаётся основной стеной («лента уже сношена»), WALL_TECH — редкий
 *    акцент, 7 клеток: камера секрета 2 (23,4), острова склада (19,7), (26,11),
 *    металлическая камера техзоны (8,19), (5,21), (10,22), (7,23). Косяки
 *    двери (25,6) — (24,6) и (26,6) — не тронуты;
 *  - логово (x=17..29, y=17..28) — 19 из 32 каменных клеток крыла (59 %)
 *    покрыты обрастанием WALL_PELENA_GROWTH/GROWTH2, рисунки G/g чередуются:
 *    у соседних клеток обрастания рисунок всегда разный, сплошного поля нет.
 *    Косяки двери камеры (20,27) — (20,26) и (20,28) — и бывший след разряда
 *    (SUMWOLF-103) не тронуты.
 *
 * Зоны пола (SUMWOLF-116, контракт architect — MapSnapshot.zones, типы
 * ZoneId/CellRect/ZoneRegion): регионы зон в клетках, поле выдаёт
 * createRaidMap. Зона — только КЛЮЧ: какой у неё вид (пол и потолок), решает
 * сборщик render по таблице стилей §6.1 (A «Рубеж» g2/g1 — порядок МИСП,
 * B казармы/склад/техзона earth1/g1 — люди, C логово pelena1/g0). Sim поле
 * НЕ читает. Регионы (x=…, y=…, включительно; стены внутри блока — той же
 * зоны; буквы — таблица §2.5):
 *  - A: кольцевой коридор дозора — строки y=1, y=15, y=30 (x=1..30) и
 *    столбцы x=1, x=30 (y=1..30); Тамбур входа x=9..13, y=2..4;
 *    горловина-связка x=15 (y=2..14 и y=16..28) — МИСП-коридор от Тамбура
 *    до двери логова, стены вокруг WALL_STONE;
 *  - B: казармы x=3..13, y=6..13; склад со складской камерой (секрет 2)
 *    x=17..28, y=3..13; техзона с металлической камерой x=3..13, y=17..28;
 *  - C: крыло 3 за дверью (16,22) — x=17..29, y=17..28 одним прямоугольником:
 *    Северная комната (y=17..19), проём (22..23; 20), зал (y=21..28)
 *    с камерой в логове.
 * Вне регионов ровно 4 стыковые двери — (9,5), (16,8), (5,16), (16,22):
 * под открытой дверью виден пол зоны A (базовый стиль Рейда), поэтому клетку
 * стыка крылья не включают — подтверждение art-director (ревью 111 §6.1).
 * Двери камер (25,6) и (20,27) лежат ВНУТРИ регионов B/C — их пол — пол крыла.
 * Проверка разметки (tmp/s116-zones-check.mjs): 622 свободных клетки, каждая
 * ровно в одной зоне, пересечений регионов нет. Если game-designer захочет
 * «углубления» — горловину y=16..28 можно перевести в B/C: сетка карты от
 * этого не меняется.
 *
 * ДАННЫЕ, БЕЗ ЛОГИКИ (правила src/sim/data): только структуры и ссылки.
 * Проверки геометрии (замки, косяки, свободные спавны) — валидация данных
 * при сборке карты, без побочных эффектов. Состояние дверей (state/openness)
 * даёт sim; здесь — статичная часть DoorSnapshot.
 *
 * Контракт EnemySpawn (entities.ts) заполнен фактами (SUMWOLF-42): у каждой
 * куклы — РОВНО ОДНО из двух: тег волны `wave` (id из PUPPET_WAVES,
 * data/stats.ts) или `insurance: true`. Предметы подбора несут `itemId`/
 * `passTier` — литералы из PICKUPS ([К], stats.ts, без импорта: владелец
 * game-designer). Ключи item:entry/pass/pass-2 есть в словаре спрайтов
 * (SUMWOLF-26/34); Точка эвакуации в спавнах не записана — позиция задаётся
 * полем evacPos, сущность Точки ставит sim (ADR-0004 п. 14, SUMWOLF-69).
 */
import {
  DOOR_TEXTURE,
  WALL_BARRACKS,
  WALL_BARRACKS_ROOM,
  WALL_METAL,
  WALL_PELENA_GROWTH,
  WALL_PELENA_GROWTH2,
  WALL_PELENA_SPARK,
  WALL_PELENA_SPARK2,
  WALL_STONE,
  WALL_TECH,
} from '../../assets/texture-ids';
import { SQUAD_MAX, type DoorAxis, type MapSnapshot, type ZoneRegion } from '../types';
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

/** Позиция Точки эвакуации в данных Рейда: центр в клетках (ADR-0004 п. 14). */
export interface EvacPos {
  readonly x: number;
  readonly y: number;
}

/** Карта Рейда целиком: сетка + зоны пола + двери + спавны + пропуска + секреты. */
export interface RaidMapData {
  readonly map: MapSnapshot;
  readonly doors: readonly RaidDoorDef[];
  readonly spawns: readonly EntitySpawn[];
  /**
   * Точки входа отряда (ADR-0007 п. 3, SUMWOLF-149): ровно SQUAD_MAX записей —
   * по одной на оперативника 0..SQUAD_MAX−1. Единственный источник Точек входа
   * (SUMWOLF-148, отдельного поля нет — фолбэка нет): сингл читает [0], отряд —
   * playerSpawns[i]; [0] — прежняя Точка входа, объект не менялся (SUMWOLF-91).
   * Остальные — свободные клетки Тамбура рядом, не вплотную. Число записей —
   * та же единица лимита отряда, что SQUAD_MAX (types.ts) и SQUAD.maxSize
   * (stats.ts): сверка равенства — у balance-smoke (ОТ-1, A-14), здесь —
   * честная ошибка данных при расхождении.
   */
  readonly playerSpawns: readonly RaidPlayerSpawn[];
  /**
   * Позиция Точки эвакуации, центр клетки Тамбура у входа (GLOSSARY).
   * Обязательное поле (ADR-0004 п. 14; контракт — state.ts placeEvacPoint):
   * сущность Точки ставит sim, записи сцены Точки в spawns нет. Ключ сущности
   * (открытая/закрытая Точка) называет Этап Рейда и данным не принадлежит.
   */
  readonly evacPos: EvacPos;
  /**
   * Словарь пропусков Рейда по ярусам: ярус замка → id ключа-пропуска МИСП
   * (он же canonical-ключ спрайта предмета). Ярусы — та же единица, что
   * DoorSnapshot.lockTier и PlayerSnapshot.passTiers.
   */
  readonly passTiers: Readonly<Record<number, string>>;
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
  // След разряда Пелены на бетонной кладке (SUMWOLF-103): декоративные стены
  // «здесь била Пелена», два варианта рисунка молнии — S и s чередуются на
  // соседних клетках, чтобы обрастание не повторялось. Новые стены ставятся
  // только на пустых клетках у входа и в глубине логова: не замковые, не
  // проходные (замковые стены — те, что держат двери и коридоры дверей).
  S: WALL_PELENA_SPARK,
  s: WALL_PELENA_SPARK2,
  // Зонные стены крыльев (SUMWOLF-3 хвост): замена стена → стена, коллизии и
  // замки не меняются — раскладка в шапке («Зонные стены крыльев»).
  // b — казарменная кладка; r — та же с табличкой «07» и полкой (редко: декор
  // в соседних клетках удваивается); t — сталь техзоны с полосой «внимание»;
  // G/g — два рисунка обрастания логова, у соседних клеток обрастания рисунок
  // всегда разный. Кольцо коридора дозора, Тамбур и горловина остаются '#'
  // (Рубеж), склад и техзона в основном 'M' — редкие 't'.
  b: WALL_BARRACKS,
  r: WALL_BARRACKS_ROOM,
  t: WALL_TECH,
  G: WALL_PELENA_GROWTH,
  g: WALL_PELENA_GROWTH2,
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
  '#.#######....S#.##############.#',
  '#.#######.....#.M......M.....M.#',
  '#.#######....s#.M......t.....M.#',
  '#.#######d#####.M......M.....M.#',
  '#.#...........#.M......MMdMMMM.#',
  '#.#..br.......#.M..tM........M.#',
  '#.#...........#.1............M.#',
  '#.#...........#.M............M.#',
  '#.#...........#.M........MM..M.#',
  '#.#..bb.......#.M........Mt..M.#',
  '#.#...........#.M............M.#',
  '#.#...........#.M............M.#',
  '#.#############.MMMMMMMMMMMMMM.#',
  '#..............................#',
  '#.###d#########.##############.#',
  '#.#...........#.#.........SsSG.#',
  '#.#...........#.#............#.#',
  '#.#..MM.MtM...#.#.........s..g.#',
  '#.#..M....M...#.#G#g#G..g#G##G.#',
  '#.#..t....M...#.#............#.#',
  '#.#..M....t...#.2..g.......G.g.#',
  '#.#..MMtMMM...#.#............#.#',
  '#.#...........#.#G#g.........G.#',
  '#.#...........#.#S.sG........#.#',
  '#.#...........#.#..g#......g.g.#',
  '#.#...........#.#...d........#.#',
  '#.#...........#.#...#........G.#',
  '#.############################.#',
  '#..............................#',
  '################################',
];

/**
 * Двери Рейда: 6 штук, 2 запертые. Замки на магистрали вход → логово:
 * склад закрывается пропуском яруса 1 (лежит в казармах), логово — ярусом 2
 * (лежит на складе). Секретные ветки — за теми же замками. Техническая зона
 * и её металлическая камера с двумя Страхующими куклами — без замков.
 */
const DOORS: readonly RaidDoorDef[] = [
  // Тамбур входа → казармы рейдеров.
  { x: 9, y: 5, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Коридор дозора → складская камера (секрет 2, за замком яруса 1 всего крыла).
  { x: 25, y: 6, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Техническая зона, из перекрёстка коридоров.
  { x: 5, y: 16, axis: 'y', texture: DOOR_TEXTURE, lockTier: 0 },
  // Камера в логове (секрет 1): единственный вход — с востока, с севера
  // камера замкнута стеной (SUMWOLF-42); сама ветка — за замком яруса 2.
  { x: 20, y: 27, axis: 'x', texture: DOOR_TEXTURE, lockTier: 0 },
  // Перекрёсток → склад фракционного оружия. Замок яруса 1.
  { x: 16, y: 8, axis: 'x', texture: DOOR_TEXTURE, lockTier: 1 },
  // Перекрёсток → логово Кукловода. Замок яруса 2.
  { x: 16, y: 22, axis: 'x', texture: DOOR_TEXTURE, lockTier: 2 },
];

/**
 * Словарь пропусков по ярусам: ярус замка → id ключа-пропуска МИСП
 * (canonical-ключ спрайта, оба ключа есть в словаре src/assets/sprites.ts).
 */
const PASS_TIERS: Readonly<Record<number, string>> = {
  1: 'item:pass',
  2: 'item:pass-2',
};

/**
 * Точки входа отряда — пять мест в Тамбуре (SUMWOLF-149, ADR-0007 п. 3).
 * Оперативник 0 — прежняя Точка входа БЕЗ ИЗМЕНЕНИЙ: первый кадр сингла не
 * сдвигается (SUMWOLF-91). Остальные — свободные клетки рядом, не вплотную:
 * центры не ближе соседней клетки (1.0 кл) — телу 0.2 кл хватает зазора
 * 0.6 кл при норме 0.5. Никто не стоит на пути двери (9,5)
 * — клетки (9,4), (9,5), (9,6) свободны, — на клетке сцены Точки входа (10,3)
 * и на Точке эвакуации (12,3). Раскладка не запирает отряд: любые четверо
 * стоящих не отрезают пятого от свободных клеток Тамбура и створа двери
 * (BFS tmp/s149-squad-spawns.mjs — связка плотнее к центру, (11,3), (12,2),
 * (12,4), (10,4), отрезала восточный карман).
 *
 * Ракурсы — критерий SUMWOLF-91/8ad2001: впереди ≥ 2 кл и в кадре FOV 66°
 * нет стен ближе 2 кл, есть глубина (проверка лучей tmp/s149-squad-spawns.mjs,
 * DDA как в rays). По Тамбуру смотрят в коридор, не в стену:
 *  - 0 (11.5, 3.5) −135° — северо-запад, раскрытый угол кольцевого коридора
 *    дозора: вперёд 3.54 кл, ближе 2.14 кл стен нет (SUMWOLF-91); прежний
 *    angle π/2 «лицом на юг» давал стену (11,5) в 1.5 кл во всём кадре
 *    (E2E SUMWOLF-13) — не повторять;
 *  - 1 (9.5, 2.5) 0° — на восток по северному ряду Тамбура: след разряда
 *    (13,2) в 3.5 кл, у кромки кадра — кольцевой коридор дозора (север и
 *    северо-запад отсюда — стены столбца x=8 и ряда 0 ближе 1.6 кл);
 *  - 2 (11.5, 2.5) 180° — на запад по северному ряду, в раскрытый угол
 *    коридора дозора: стена столбца x=8 в 2.5 кл (север отсюда — стена
 *    ряда 0 в 1.8 кл, потому не «на север»);
 *  - 3 (13.5, 3.5) 180° — на запад по средней полосе: до стены 4.5 кл
 *    (северо-запад упирался в след разряда (13,2) в 0.5 кл);
 *  - 4 (10.5, 4.5) −90° — на север, в кольцевой коридор дозора, вперёд 4.5 кл
 *    (северо-запад упирался в стену (8,4) в 1.5 кл).
 * Дверь Тамбура (9,5) в казармы — за спиной: разворот в камере 5×3 без
 * препятствий.
 */
/** Радиус тела оперативника, кл: дубликат BODY_RADIUS (sim/collision.ts) —
 * данные не импортируют логику sim; расхождение ловят проверки данных. */
const OPERATIVE_BODY_RADIUS = 0.2;
/** Минимальный зазор между телами Точек входа, кл — норма расстановки отряда. */
const PLAYER_GAP_MIN = 0.5;
const SPAWN_LEAD: RaidPlayerSpawn = { x: 11.5, y: 3.5, angle: (-3 * Math.PI) / 4 };
const PLAYER_SPAWNS: readonly RaidPlayerSpawn[] = [
  SPAWN_LEAD, // оперативник 0 — прежняя Точка входа (её читает сингл: [0])
  { x: 9.5, y: 2.5, angle: 0 },
  { x: 11.5, y: 2.5, angle: Math.PI },
  { x: 13.5, y: 3.5, angle: Math.PI },
  { x: 10.5, y: 4.5, angle: -Math.PI / 2 },
];

/**
 * Точка эвакуации — клетка Тамбура (12,3), где раньше стояла запись сцены
 * item:evac (SUMWOLF-69, контракт ADR-0004 п. 14). Проход: та же полоса коридора,
 * что у Точки входа (10,5; 3,5) и спавна оперативника (11,5; 3,5), замков и дверей
 * рядом нет — эвакуация достижима от входа одной клеткой (BFS: 1 кл).
 */
const EVAC_POS: EvacPos = { x: 12.5, y: 3.5 };

/**
 * Спавны сущностей: 30 врагов по [К]-балансу (§7.2) — 10 рейдеров (казармы 7,
 * техзона 3), 6 солдат (склад), 13 кукол (11 в логове волнами §6.3 тегами
 * `wave`, 2 Страхующие куклы `insurance: true` — вне логова, О-1) и Кукловод;
 * Точка входа, пропуска и груз (8 аптечек, 22 ящика патронов: 10 в крыльях +
 * 12 на маршрутах, 5 стволов), плюс 9 записей лор-декора Пелены без itemId
 * (SUMWOLF-103) — см. блок в конце списка. Точка
 * эвакуации записью спавна НЕ задаётся — только полем evacPos (см. EVAC_POS).
 * Позиции — центры клеток (целое + 0.5); ячейка обязана быть пустой,
 * это проверяет createRaidMap, а в sim — spawnEntities.
 *
 * У каждой куклы — РОВНО ОДНО из двух: `wave` (id из PUPPET_WAVES,
 * data/stats.ts) или `insurance: true` (контракт EnemySpawn); иное sim
 * не принимает. Тег волны — не просто группировка: sim валидирует id по
 * PUPPET_WAVES (entities.ts) и активирует волны по ним (boss.ts) — свои
 * имена в данных заводить нельзя.
 *
 * itemId/passTier предметов — литеральные ключи PICKUPS ([К], data/stats.ts:
 * medkit +25 HP, ammoCrate пополняет имеющиеся типы патронов в пределах капа,
 * pass — ключ замка DOORS соответствующего яруса). Значения сверены с [К];
 * импортировать stats.ts в data нельзя — владелец game-designer. У Точки
 * входа полезной нагрузки нет — itemId не заводится.
 *
 * Стволы на полу (SUMWOLF-67/5, раскладка [К] §7.2): itemId = id ствола из
 * WEAPONS (data/stats.ts, владелец game-designer — литерал, без импорта),
 * spriteKey — canonical-ключ из createSpriteTable (src/assets/sprites.ts).
 * Места: «Шквал» (3,5; 8,5) казармы; «Персиваль» (17,5; 9,5) вход склада;
 * «Марсельеза» (22,5; 11,5) склад; «Птица Рух» (7,5; 21,5) камера техзоны;
 * «Сулейман» (26,5; 4,5) складская камера (секрет 2) — ствол ЗАМЕНИЛ
 * зарезервированный там ящик (требование Э-8: item на этой клетке сохранён).
 */
const SPAWNS: readonly EntitySpawn[] = [
  // Казармы рейдеров: 7 рейдеров (крыло на 2 минуты, 1 враг на 17 с).
  { kind: 'raider', x: 4.5, y: 7.5, angle: -Math.PI / 2 },
  { kind: 'raider', x: 11.5, y: 9.5 },
  { kind: 'raider', x: 6.5, y: 12.5, angle: Math.PI },
  { kind: 'raider', x: 8.5, y: 13.5, angle: -Math.PI / 2 },
  { kind: 'raider', x: 12.5, y: 7.5, angle: Math.PI },
  { kind: 'raider', x: 3.5, y: 10.5 },
  { kind: 'raider', x: 10.5, y: 12.5, angle: -Math.PI / 2 },

  // Склад фракционного оружия: 6 солдат фракций.
  { kind: 'soldier', x: 19.5, y: 4.5 },
  { kind: 'soldier', x: 26.5, y: 8.5, angle: Math.PI },
  { kind: 'soldier', x: 21.5, y: 11.5, angle: Math.PI },
  { kind: 'soldier', x: 24.5, y: 10.5, angle: Math.PI },
  { kind: 'soldier', x: 25.5, y: 12.5, angle: Math.PI },
  { kind: 'soldier', x: 25.5, y: 3.5, angle: Math.PI / 2 }, // в складской камере (секрет 2)

  // Логово Кукловода: волна ante-room — 3 куклы в Северной комнате, к СЕВЕРУ
  // от зала (GLOSSARY; активация — кукла волны видит оперативника, boss.ts /
  // §6.3). Историческое имя волны («предбанник» = комната ДО зала) с
  // планировкой расходилось: от двери логова (16,22) до зала 9 кл, а до этой
  // комнаты 11 кл — через единственный проход (22,20)–(23,20), то есть по
  // маршруту она ЗА залом (SUMWOLF-68). Тег волны — контракт PUPPET_WAVES
  // (sim валидирует и активирует по нему); в текстах — «Северная комната»
  // (О-22, SUMWOLF-125), ключ не переименовывался.
  { kind: 'puppet', x: 20.5, y: 18.5, wave: 'ante-room' },
  { kind: 'puppet', x: 25.5, y: 18.5, wave: 'ante-room' },
  { kind: 'puppet', x: 19.5, y: 17.5, wave: 'ante-room' },
  // Зал: волна wave-1 — 3 куклы (вход в зал или первый урон Кукловоду).
  { kind: 'puppet', x: 26.5, y: 23.5, wave: 'wave-1' },
  { kind: 'puppet', x: 25.5, y: 21.5, wave: 'wave-1' },
  { kind: 'puppet', x: 27.5, y: 25.5, wave: 'wave-1' },
  // Зал: волна wave-2 — 3 куклы (в волне wave-1 не более 1 живой).
  { kind: 'puppet', x: 21.5, y: 25.5, wave: 'wave-2' },
  { kind: 'puppet', x: 27.5, y: 21.5, wave: 'wave-2' },
  { kind: 'puppet', x: 24.5, y: 27.5, wave: 'wave-2' },
  // Зал: волна wave-3 — 2 куклы (HP Кукловода не выше 50 %).
  { kind: 'puppet', x: 19.5, y: 23.5, wave: 'wave-3' },
  { kind: 'puppet', x: 27.5, y: 27.5, wave: 'wave-3' },
  // Пост Кукловода — за простенком (19,24)/(20,25), южная полоса зала: из
  // коридора, двери (16,22) и кармана не виден (О-17, SUMWOLF-52).
  { kind: 'puppeteer', x: 23.5, y: 27.5, angle: -Math.PI / 2 },

  // Техническая зона: 3 рейдера на запасах и 2 Страхующие куклы (О-1):
  // вне логова, за пределами боя — держат Кукловода живым, пока не найдены.
  { kind: 'raider', x: 4.5, y: 18.5 },
  { kind: 'raider', x: 11.5, y: 26.5, angle: Math.PI },
  { kind: 'raider', x: 9.5, y: 24.5 },
  { kind: 'puppet', x: 6.5, y: 22.5, insurance: true }, // Страхующая кукла, металлическая камера
  { kind: 'puppet', x: 8.5, y: 22.5, insurance: true }, // Страхующая кукла, металлическая камера

  // Точка входа — Тамбур, у входа (сцена, без itemId). Точка эвакуации в
  // спавнах не записана: позиция — полем evacPos, сущность ставит sim
  // (state.ts placeEvacPoint), ключ сущности называет Этап Рейда.
  { kind: 'item', x: 10.5, y: 3.5, spriteKey: 'item:entry' },
  // Ключи-пропуска МИСП: itemId 'pass' + passTier яруса замков DOORS.
  { kind: 'item', x: 12.5, y: 12.5, spriteKey: 'item:pass', itemId: 'pass', passTier: 1 },
  { kind: 'item', x: 27.5, y: 12.5, spriteKey: 'item:pass-2', itemId: 'pass', passTier: 2 },

  // Стволы на полу (SUMWOLF-67/5): itemId = id из WEAPONS, места по [К] §7.2.
  { kind: 'item', x: 3.5, y: 8.5, spriteKey: 'item:shkval', itemId: 'shkval' }, // «Шквал», казармы
  { kind: 'item', x: 17.5, y: 9.5, spriteKey: 'item:persival', itemId: 'persival' }, // «Персиваль», вход склада
  { kind: 'item', x: 22.5, y: 11.5, spriteKey: 'item:marseleza', itemId: 'marseleza' }, // «Марсельеза», склад
  { kind: 'item', x: 7.5, y: 21.5, spriteKey: 'item:rukh', itemId: 'rukh' }, // «Птица Рух», камера техзоны
  { kind: 'item', x: 26.5, y: 4.5, spriteKey: 'item:suleiman', itemId: 'suleiman' }, // «Сулейман», секрет 2 — место ящика (Э-8)

  // Казармы: аптечка 1, ящики 2.
  { kind: 'item', x: 3.5, y: 6.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 4.5, y: 12.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 5.5, y: 13.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  // Склад: аптечки 3, ящики 4.
  { kind: 'item', x: 21.5, y: 4.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 24.5, y: 12.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 27.5, y: 11.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 17.5, y: 5.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 18.5, y: 12.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 22.5, y: 9.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  // Складская камера (секрет 2): ящик (ствол «Сулейман» выше — на месте
  // прежнего ящика, баланс §7.2).
  { kind: 'item', x: 24.5, y: 4.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  // Техническая зона: аптечки 2, ящики 2.
  { kind: 'item', x: 11.5, y: 19.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 4.5, y: 26.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 6.5, y: 21.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 9.5, y: 20.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  // Логово: аптечки 2, ящики 2 (Северная комната и камера в логове — секрет 1).
  { kind: 'item', x: 26.5, y: 18.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
  { kind: 'item', x: 27.5, y: 18.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  { kind: 'item', x: 18.5, y: 26.5, spriteKey: 'item:medkit', itemId: 'medkit' },
  // ряд 28 у двери: с поста (23,5; 27,5) через открытую дверь (20,27) виден
  // ряд 27 — ящик с оси двери убран (гейт SUMWOLF-52, §7.2)
  { kind: 'item', x: 19.5, y: 28.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },

  // Дропы патронов НА МАРШРУТЕ (SUMWOLF-176, фидбек владельца v0.2: «патроны
  // кончились, нигде не было новых на карте») — 12 ящиков вдоль магистралей,
  // по порядку прохода Рейда; раскладка и BFS — tmp/s201-ammo-drops-bfs.mjs.
  // Все клетки свободны (не спавны врагов/декора, не Точки входа), не карманы
  // (≥ 2 свободных соседа), равномерно по крыльям: Тамбур и коридоры 5,
  // казармы 2, склад 2, техзона 1, логово 2. Балансовых чисел [К] здесь нет —
  // ПОПОВНЕНИЕ ящика задаёт PICKUPS.ammoCrate (stats.ts, game-designer); в
  // RAID_PLAN.ammoCrates (итог 11) маршрутные дропы пока не учтены — счётчик
  // [К] ведёт game-designer. «Судья» — бесконечный запас (GLOSSARY, stats.ts
  // WEAPONS.judge): ящики пополняют только имеющиеся конечные стволы
  // («Шквал», «Марсельеза», «Персиваль», «Птица Рух», «Сулейман»).
  { kind: 'item', x: 11.5, y: 4.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // Тамбур, у выхода в кольцо дозора (2 кл от входа)
  { kind: 'item', x: 15.5, y: 4.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // горловина-связка, путь к складу
  { kind: 'item', x: 9.5, y: 6.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // казармы, вход у двери (9,5)
  { kind: 'item', x: 12.5, y: 10.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // казармы, центр крыла
  { kind: 'item', x: 17.5, y: 8.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // склад, вход у замка яруса 1 (16,8)
  { kind: 'item', x: 21.5, y: 13.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // склад, южная кромка у выхода
  { kind: 'item', x: 3.5, y: 15.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // кольцо дозора, запад — путь к техзоне
  { kind: 'item', x: 28.5, y: 15.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // кольцо дозора, восток — обход
  { kind: 'item', x: 5.5, y: 17.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // техзона, вход у двери (5,16)
  { kind: 'item', x: 15.5, y: 24.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // горловина, путь к двери логова (16,22)
  { kind: 'item', x: 18.5, y: 22.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // логово, вход у замка яруса 2 (16,22)
  { kind: 'item', x: 22.5, y: 19.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }, // Северная комната логова

  // Лор-декор Пелены (SUMWOLF-103): записи БЕЗ itemId — декор не подбирается
  // (подбор читает только itemId, A-2; у сцены и декора его нет). Фантом-тень —
  // полупрозрачная вуаль в проёмах и углах; аномальный узел — светящийся узел
  // на полу. Клетки — в стороне от дверей и от клеток спавнов (свободны и не
  // на магистралях: BFS от входа не меняет дистанции до дверей).
  { kind: 'item', x: 13.5, y: 6.5, spriteKey: 'item:phantom-shadow' }, // казармы, угол у восточной стены
  { kind: 'item', x: 21.5, y: 21.5, spriteKey: 'item:phantom-shadow' }, // логово, у горловины в зал (запад)
  { kind: 'item', x: 24.5, y: 21.5, spriteKey: 'item:phantom-shadow' }, // логово, у горловины в зал (восток)
  { kind: 'item', x: 13.5, y: 17.5, spriteKey: 'item:phantom-shadow' }, // техзона, у стены
  { kind: 'item', x: 3.5, y: 13.5, spriteKey: 'item:anomaly-node' }, // казармы, юго-западный угол
  { kind: 'item', x: 28.5, y: 13.5, spriteKey: 'item:anomaly-node' }, // склад, юго-восточный угол
  { kind: 'item', x: 3.5, y: 28.5, spriteKey: 'item:anomaly-node' }, // техзона, юго-западный угол
  { kind: 'item', x: 15.5, y: 23.5, spriteKey: 'item:anomaly-node' }, // у двери логова, коридор
  { kind: 'item', x: 22.5, y: 17.5, spriteKey: 'item:anomaly-node' }, // Северная комната, у северной стены
];

/** Секреты Рейда: зона + название. Всего — 2 (SPEC). */
const SECRETS: readonly RaidSecret[] = [
  { id: 'depot-cache', name: 'Складская камера', area: { x: 24, y: 3, w: 5, h: 3 } },
  { id: 'lair-cache', name: 'Камера в логове', area: { x: 17, y: 25, w: 3, h: 4 } },
];

/**
 * Зоны пола (SUMWOLF-116): регионы зон заражения в клетках — слой карты
 * MapSnapshot.zones (контракт и правила разметки — ZoneRegion в types.ts,
 * таблица зон — DESIGN.md §2.5). Каждая клетка карты — ровно в одном
 * прямоугольнике (кроме 4 стыковых дверей, см. шапку «Зоны пола»);
 * validateRaidData отвергает пересечения регионов разных зон и выход за
 * карту. Прямоугольники
 * формы CellRect — той же формы, что area у секретов.
 *
 * A «Рубеж» — периметр МИСП: кольцо коридора дозора (три строки и два
 * столбца), Тамбур входа, горловина-связка x=15 (разорвана строкой y=15
 * кольца, чтобы регионы не пересекались).
 * B «Рейдеры» — три крыла людей: казармы, склад с камерой (секрет 2),
 * техзона с металлической камерой (Страхующие куклы).
 * C «Логово» — крыло Кукловода за дверью (16,22) одним прямоугольником:
 * Северная комната, проём (22..23; 20), зал с камерой в логове.
 */
const ZONE_REGIONS: readonly ZoneRegion[] = [
  {
    zone: 'A',
    rects: [
      { x: 1, y: 1, w: 30, h: 1 }, // кольцо коридора дозора: строки y=1, 15, 30
      { x: 1, y: 15, w: 30, h: 1 },
      { x: 1, y: 30, w: 30, h: 1 },
      { x: 1, y: 1, w: 1, h: 30 }, // и столбцы x=1, x=30
      { x: 30, y: 1, w: 1, h: 30 },
      { x: 9, y: 2, w: 5, h: 3 }, // Тамбур входа
      { x: 15, y: 2, w: 1, h: 13 }, // горловина-связка: y=2..14 и y=16..28
      { x: 15, y: 16, w: 1, h: 13 },
    ],
  },
  {
    zone: 'B',
    rects: [
      { x: 3, y: 6, w: 11, h: 8 }, // казармы рейдеров
      { x: 17, y: 3, w: 12, h: 11 }, // склад оружия + складская камера (секрет 2)
      { x: 3, y: 17, w: 11, h: 12 }, // техническая зона + металлическая камера
    ],
  },
  {
    zone: 'C',
    rects: [{ x: 17, y: 17, w: 13, h: 12 }], // логово: Северная комната, проём, зал
  },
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
 * клетках, Точки входа отряда (SUMWOLF-149) — ровно SQUAD_MAX на свободных
 * не-дверных клетках без повторов и зазором между телами, Точка эвакуации —
 * на пустой не-дверной клетке, регионы зон (SUMWOLF-116) — в карте и без
 * пересечений разных зон. Тихо «починить» данные нельзя: ошибка планировки
 * Рейда роняет сборку карты, а не ломает прохождение.
 */
function validateRaidData(
  rows: readonly string[],
  cells: readonly number[],
  doors: readonly RaidDoorDef[],
  spawns: readonly EntitySpawn[],
  evac: EvacPos,
  playerSpawns: readonly RaidPlayerSpawn[],
  zones: readonly ZoneRegion[],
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
    if (door.lockTier !== 0 && PASS_TIERS[door.lockTier] === undefined) {
      throw new Error(`Дверь (${key}): замок яруса ${door.lockTier} без пропуска в словаре PASS_TIERS`);
    }
    doorCells.add(key);
  }
  for (const key of signCells) {
    if (!doorCells.has(key)) throw new Error(`Знак двери (${key}) в шаблоне не описан в DOORS`);
  }
  for (const key of doorCells) {
    if (!signCells.has(key)) throw new Error(`Дверь (${key}) из DOORS не помечена в шаблоне`);
  }
  const entityCells = new Set<string>();
  for (const spawn of spawns) {
    const cx = Math.floor(spawn.x);
    const cy = Math.floor(spawn.y);
    if (cellAt(cells, RAID_MAP_W, RAID_MAP_H, cx, cy) !== 0) {
      throw new Error(`Спавн «${spawn.kind}» в стене (${spawn.x}, ${spawn.y})`);
    }
    entityCells.add(`${cx},${cy}`);
  }
  // Точки входа отряда (SUMWOLF-149, ADR-0007 п. 3): лимит отряда закреплён
  // и числом мест — ровно SQUAD_MAX записей (равенство с SQUAD.maxSize сверяет
  // balance-smoke, ОТ-1). Каждая — на свободной не-дверной клетке, клетки не
  // повторяются и не заняты записями спавна сущностей: отряд не «слипается»
  // в одну клетку и не роняет старт на занятом теле или предмете. Зазор между
  // телами: центры не ближе 0.9 кл (тело 0.2 + зазор 0.5, норма данных).
  // Обзор лучами и достижимость — проверки данных tmp/ (s149-squad-spawns).
  if (playerSpawns.length !== SQUAD_MAX) {
    throw new Error(
      `Точек входа отряда ${playerSpawns.length}, ожидалось ${SQUAD_MAX} (SQUAD_MAX, ADR-0007 п. 3)`,
    );
  }
  const playerCells = new Set<string>();
  for (const spawn of playerSpawns) {
    const cx = Math.floor(spawn.x);
    const cy = Math.floor(spawn.y);
    const key = `${cx},${cy}`;
    if (cellAt(cells, RAID_MAP_W, RAID_MAP_H, cx, cy) !== 0) {
      throw new Error(`Точка входа отряда (${spawn.x}, ${spawn.y}) в стене: ячейка должна быть пустой`);
    }
    if (doorCells.has(key)) {
      throw new Error(`Точка входа отряда (${spawn.x}, ${spawn.y}) в ячейке двери (${cx},${cy})`);
    }
    if (entityCells.has(key)) {
      throw new Error(`Точка входа отряда (${spawn.x}, ${spawn.y}) на клетке записи спавна (${cx},${cy})`);
    }
    if (playerCells.has(key)) {
      throw new Error(`Точка входа отряда (${spawn.x}, ${spawn.y}) повторяет клетку другой Точки (${cx},${cy})`);
    }
    for (const other of playerSpawns) {
      if (other === spawn) continue;
      const gapX = other.x - spawn.x;
      const gapY = other.y - spawn.y;
      // Длина через Math.sqrt (IEEE 754 точно), не Math.hypot — гвард sim (SUMWOLF-159).
      const gap = Math.sqrt(gapX * gapX + gapY * gapY) - 2 * OPERATIVE_BODY_RADIUS;
      if (gap < PLAYER_GAP_MIN) {
        throw new Error(
          `Точки входа (${spawn.x}, ${spawn.y}) и (${other.x}, ${other.y}) вплотную: зазор тел ${gap.toFixed(2)} кл, минимум ${PLAYER_GAP_MIN}`,
        );
      }
    }
    playerCells.add(key);
  }
  // Точка эвакуации: клетка — проход, не ячейка двери (полную проверку тел sim
  // делает в placeEvacPoint; здесь — статичная геометрия данных).
  const ex = Math.floor(evac.x);
  const ey = Math.floor(evac.y);
  if (cellAt(cells, RAID_MAP_W, RAID_MAP_H, ex, ey) !== 0) {
    throw new Error(`Точка эвакуации evacPos (${evac.x}, ${evac.y}) в стене: ячейка должна быть пустой`);
  }
  if (doorCells.has(`${ex},${ey}`)) {
    throw new Error(`Точка эвакуации evacPos (${evac.x}, ${evac.y}) в ячейке двери (${ex},${ey})`);
  }
  // Зоны пола (SUMWOLF-116): правила разметки — контракт ZoneRegion (types.ts).
  // Регион без клеток и пустой/выходящий за карту прямоугольник — ошибка данных.
  // Пересечение регионов РАЗНЫХ зон — ошибка разметки: клетка двух зон не
  // имеет смысла (стены внутри блока — той же зоны, пол — один). Перекрытие
  // прямоугольников одной зоны контрактом разрешено (клетка — первый по
  // порядку записи прямоугольник), в данных таких нет.
  const checked: ZoneRegion[] = [];
  for (const region of zones) {
    if (region.rects.length === 0) {
      throw new Error(`Зона «${region.zone}» не накрывает ни одной клетки: список прямоугольников пуст`);
    }
    for (const rect of region.rects) {
      if (rect.w < 1 || rect.h < 1) {
        throw new Error(`Зона «${region.zone}»: прямоугольник (${rect.x},${rect.y}) размера ${rect.w}×${rect.h} пуст`);
      }
      if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > RAID_MAP_W || rect.y + rect.h > RAID_MAP_H) {
        throw new Error(
          `Зона «${region.zone}»: прямоугольник (${rect.x},${rect.y}, ${rect.w}×${rect.h}) выходит за карту ${RAID_MAP_W}×${RAID_MAP_H}`,
        );
      }
      for (const other of checked) {
        for (const q of other.rects) {
          if (rect.x < q.x + q.w && q.x < rect.x + rect.w && rect.y < q.y + q.h && q.y < rect.y + rect.h) {
            throw new Error(
              `Зоны «${region.zone}» и «${other.zone}» пересекаются: прямоугольники (${rect.x},${rect.y}) и (${q.x},${q.y})`,
            );
          }
        }
      }
    }
    checked.push(region);
  }
}

/**
 * Собрать карту Рейда среза: сетка, зоны пола, двери, спавны, пропуска,
 * секреты, Точки входа отряда (playerSpawns) и Точка эвакуации (evacPos).
 * Чистая функция без состояния — sim вызывает один раз при старте Рейда.
 */
export function createRaidMap(): RaidMapData {
  const cells = decodeTemplate(ROWS, RAID_MAP_W, RAID_MAP_H);
  validateRaidData(ROWS, cells, DOORS, SPAWNS, EVAC_POS, PLAYER_SPAWNS, ZONE_REGIONS);
  return {
    map: { width: RAID_MAP_W, height: RAID_MAP_H, cells, zones: ZONE_REGIONS },
    doors: DOORS,
    spawns: SPAWNS,
    playerSpawns: PLAYER_SPAWNS,
    evacPos: EVAC_POS,
    passTiers: PASS_TIERS,
    secrets: SECRETS,
  };
}
