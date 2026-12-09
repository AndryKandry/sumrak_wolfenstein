/**
 * Смоук Секторов высот в sim — Ф2+Ф3 ADR-0008 (SUMWOLF-247). Запуск:
 *   node tests/sim/heights-smoke.mjs
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-f2/heights-smoke), проверки — в node.
 * Мир — фикстура, собранная руками (MapSnapshot с floorH / ceilH); секция K —
 * компилятор авторской формы HeightSector из данных (createRaidMap,
 * data/raid-map.ts, Ф3). Плоские смоуки (детерминизм 264, ИИ 578, отряд 88,
 * баланс 60) от этой сцены не зависят и не правятся: их побитный регресс —
 * отдельное требование Ф2/Ф3 (сверено в отчёте).
 *
 * Блоки:
 *  A. Геометрия ступени ([К] ВЫ-1 = 3 SUMWOLF-313, ВЫ-3): 3 — все тела проходят
 *     без потери скорости, 6 и 7 — никто (подъём и спуск симметричны; кромка
 *     больше Ступени — падение, FALL stats.ts SUMWOLF-315), низкий потолок и
 *     окно — непроходимы; глаз = пол + ВЫ-2.
 *  B. Тела на разных полах не сталкиваются; на ступени — сталкиваются
 *     (отклонение от буквы ADR п. 6, см. отчёт: буква даёт взаимное
 *     проникновение на границе ступени).
 *  C. Лучи с z (ADR п. 7, [К] ВЫ-3): окно (7, 14) прозрачно с базового пола,
 *     пол окна в 8 — касание и блок; низкий потолок прозрачен глазу; балкон
 *     над высоким залом видит вниз, над низким — нет; снарядная грань по z.
 *  D. Граф пути: ребро со Ступенью, ненаправленный.
 *  E. Автонаводка ([К] ВЫ-4): балкон → цель на полу с ≥ 2 кл да, с 1 нет;
 *     враг — симметрично (Кукловод), ближний бой — по интервалам высоты тел.
 *  F. Снаряд: z в снапшоте, грань по z, тело цели по интервалу высоты, наклон
 *     к цели проносит «Шар» над гранью; окно — насквозь.
 *  G. Хеш: правило стабильности (плоские байты за отсутствие, z = 0,5 за
 *     отсутствие), высотная карта меняет хеш, тег в записи — state/3
 *     (SUMWOLF-308: канал fx; слои высот вошли под state/2 без бампа).
 *  H. Детерминизм на высотной сцене: два прогона + minify-бандл, другой сид.
 *  I. Пол в логике 2D-областей: предметы и Точка эвакуации — правило одного
 *     интервала (пересечение [пол, пол + рост]): с балкона нет, с первой
 *     ступени — да.
 *  J. E2E высот: рейдер из зала поднимается по лестнице к оперативнику на
 *     балконе (пол 16 за ≤ 400 тиков, ступени по порядку); активная кукла у
 *     подножия не дрожит (≤ 5 смен знака dx за 600 тиков), поднимается и бьёт.
 *  K. Компилятор Секторов высот (Ф3, data/raid-map.ts): развёртка heightSectors
 *     → floorH / ceilH (клетка вне секторов (0, 16), стена всегда (0, 16),
 *     спор секторов за клетку — ошибка с координатами, диапазон 0..255),
 *     валидация карт (дверь равна соседям, просвет спавнов ≥ 16, BFS со
 *     Ступенью от Точки входа) и плоская регресс raid-1: карта с
 *     компилированными слоями и карта без слоёв — одинаковые хеши и снапшоты.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter, sha } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-f2', 'heights-smoke');
const OUT_MIN = resolve(ROOT, 'tmp', 'sim-f2', 'heights-smoke-min');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  collision: 'src/sim/collision.ts',
  rays: 'src/sim/rays.ts',
  path: 'src/sim/path.ts',
  world: 'src/sim/world.ts',
  perseus: 'src/sim/perseus.ts',
  combat: 'src/sim/combat.ts',
  hash: 'src/sim/hash.ts',
  player: 'src/sim/player.ts',
  ai: 'src/sim/ai.ts',
  entities: 'src/sim/entities.ts',
  stats: 'src/sim/data/stats.ts',
  raidMap: 'src/sim/data/raid-map.ts',
  krakowMap: 'src/sim/data/krakow-map.ts',
  highlandMap: 'src/sim/data/highland-map.ts',
  uralMap: 'src/sim/data/ural-map.ts',
  // SUMWOLF-360: карты R8/R9 в реестре — тождества фабрик пинит блок «реестр».
  corsairMap: 'src/sim/data/corsair-ship-map.ts',
  hiroshimaMap: 'src/sim/data/hiroshima-map.ts',
  raids: 'src/sim/data/raids.ts',
  types: 'src/sim/types.ts',
};

async function bundle(out, minify, entries) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      minify,
      lib: { entry: entries, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(entries)) mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  return mod;
}

const R = makeReporter('СМОУК СЕКТОРОВ ВЫСОТ SUMWOLF-247 (Ф2+Ф3 ADR-0008)');
const m = await bundle(OUT, false, ENTRIES);
const {
  stepSim,
  TICK_MS,
} = m.sim;
const { createSimState, snapshotOf } = m.state;
const { slide, isFree, isWalkableLine, BODY_RADIUS, BODY_HEIGHT_UNITS, bodiesOverlapZ, MOVED_NONE } = m.collision;
const { lineClear, rayHitCell, rayHitsCircle, cellOpaqueAt, withinAimSlope } = m.rays;
const { PathFields, STEP_NONE } = m.path;
const { floorHAt, ceilHAt, floorUnder, eyeAt, floorHeightAt, floorLowAt, floorHighAt, isPassableCell } = m.world;
const { stepProjectiles, toProjectileSnapshots } = m.perseus;
const { firstTargetAlongRay } = m.combat;
const { snapshotHash, stateHashOf } = m.hash;
const { alertByPain } = m.ai;
const { HEIGHTS, PLAYER, PERSEUS_SCHEMES } = m.stats;
const { STUB_RAID } = m.world;
const { HEIGHT_UNITS_PER_CELL } = m.types;

// ---------- фикстура карты с высотами ----------
/**
 * 20×13. Слева (x = 1..8) четыре комнаты-полосы, разделённые стенами; справа
 * (x = 10..18, y = 1..11) — высокий зал (потолок 32) с балконом (пол 16) в
 * северо-западном углу и лестницей к нему; x = 9 — стенa-разделитель.
 *
 *   y=1..2  S  лестница: пол 0 / 3 / 6 / 9 / 12 / 15 / 16 по колонкам (потолок 32)
 *   y=4..5  T  перепад 6: x=1,2 пол 0; x=3,4 пол 6 (потолок 32)   | x=5 стена | L  низкий потолок: x=7 (0, 12)
 *   y=7..8  W  окно: x=4 (7, 14), остальное (0, 16)
 *   y=10..11 P  полка: x=5,6 пол 16 (потолок 32), остальное пол 0
 */
const W = 20;
const H = 13;
const ROWS = [
  '####################',
  '#........#.........#',
  '#........#.........#',
  '##########.........#',
  '#....#...#.........#',
  '#....#...#.........#',
  '##########.........#',
  '#........#.........#',
  '#........#.........#',
  '##########.........#',
  '#........#.........#',
  '#........#.........#',
  '####################',
];
if (ROWS.length !== H || ROWS.some((r) => r.length !== W)) throw new Error('фикстура: размеры строк');

function buildMap() {
  const cells = new Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells[y * W + x] = ROWS[y][x] === '#' ? 1 : 0;
  const floorH = new Uint8Array(W * H);
  const ceilH = new Uint8Array(W * H).fill(16);
  const rect = (f, c, x, y, w, h) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      if (cells[yy * W + xx] !== 0) throw new Error(`фикстура: сектор накрывает стену (${xx}, ${yy})`);
      floorH[yy * W + xx] = f;
      ceilH[yy * W + xx] = c;
    }
  };
  // S — лестница (ВЫ-1 = 3): шесть клеток-ступеней 3 → 6 → 9 → 12 → 15 → 16.
  rect(0, 32, 1, 1, 2, 2);
  rect(3, 32, 3, 1, 1, 2);
  rect(6, 32, 4, 1, 1, 2);
  rect(9, 32, 5, 1, 1, 2);
  rect(12, 32, 6, 1, 1, 2);
  rect(15, 32, 7, 1, 1, 2);
  rect(16, 32, 8, 1, 1, 2);
  // T — перепад 6 (две Ступени: «6 → 3+3» — стена) и спуск 6.
  rect(0, 32, 1, 4, 2, 2);
  rect(6, 32, 3, 4, 2, 2);
  // L — низкий потолок (просвет 12 < 16).
  rect(0, 16, 6, 4, 1, 2);
  rect(0, 12, 7, 4, 1, 2);
  rect(0, 16, 8, 4, 1, 2);
  // W — окно (ADR-0008 п. 18).
  rect(7, 14, 4, 7, 1, 2);
  // P — полка высотой в клетку.
  rect(0, 32, 1, 10, 8, 2);
  rect(16, 32, 5, 10, 2, 2);
  // Зал: высокий, с балконом и лестницей (11,4) → (11,8) — пять ступеней по 3.
  rect(0, 32, 10, 1, 9, 11);
  rect(16, 32, 10, 1, 3, 3);
  rect(3, 32, 11, 8, 1, 1);
  rect(6, 32, 11, 7, 1, 1);
  rect(9, 32, 11, 6, 1, 1);
  rect(12, 32, 11, 5, 1, 1);
  rect(15, 32, 11, 4, 1, 1);
  return { width: W, height: H, cells, zones: [], floorH, ceilH };
}

const MAP = buildMap();
/** Та же карта без слоёв высот — плоская (0 / 16): контраст для тех же позиций. */
const FLAT_MAP = { width: MAP.width, height: MAP.height, cells: MAP.cells, zones: [] };
const NO_DOORS = { version: 0, blocks: () => false };

const raid = (spawns, playerSpawn = { x: 11.5, y: 6.5, angle: 0 }, map = MAP) => ({
  map,
  doors: [],
  spawns,
  playerSpawns: [playerSpawn],
  evacPos: { x: 1.5, y: 1.5 },
  passTiers: {},
  secrets: [],
});

const body = (x, y, radius = BODY_RADIUS) => ({ x, y, radius });
const near = (label, actual, expected, eps = 1e-9) => R.near(label, actual, expected, eps);

// ---------- A. Геометрия ступени ----------
R.section('A. Ступень и просвет ([К] ВЫ-1, ВЫ-3; collision.ts, world.ts)');
{
  const step = HEIGHTS.stepHeightUnits;
  const clear = HEIGHTS.minClearanceUnits;
  R.ok('[К] прочитаны из stats.ts: step 3, eye 8, clearance 16, aimSlopeMax 0,5', step === 3 && HEIGHTS.eyeHeightUnits === 8 && clear === 16 && HEIGHTS.aimSlopeMax === 0.5, `${step} / ${HEIGHTS.eyeHeightUnits} / ${clear} / ${HEIGHTS.aimSlopeMax}`);

  // Ступень 3 проходят все тела — без потери скорости: пройденный путь ровно speed × шаги.
  for (const [name, radius] of [['оперативник 0,2', 0.2], ['враг 0,3', 0.3], ['Кукловод 0,45', 0.45]]) {
    const b = body(1.5, 1.5, radius);
    let blocked = 0;
    for (let i = 0; i < 140; i++) if (slide(b, 0.05, 0, MAP, [], null) === MOVED_NONE) blocked++;
    R.ok(`ступень 3: тело ${name} проходит лестницу 0 → 3 → 6 → 9 → 12 → 15 → 16 без единого блокированного шага (x = 8,5, пол 16)`, blocked === 0 && Math.abs(b.x - 8.5) < 1e-9 && floorUnder(MAP, b.x, b.y) === 16, `x = ${b.x.toFixed(6)}, блокировок ${blocked}, пол ${floorUnder(MAP, b.x, b.y)}`);
  }
  // Плоская карта — тот же путь: геометрия тел не изменилась.
  {
    const b = body(1.5, 1.5);
    for (let i = 0; i < 140; i++) slide(b, 0.05, 0, FLAT_MAP, [], null);
    near('плоская карта (слои отсутствуют): тот же путь 7 клеток — пол 0 везде', b.x, 8.5);
    R.ok('плоская карта: отсутствие слоя читается как пол 0 / потолок 16 (floorHAt / ceilHAt)', floorUnder(FLAT_MAP, 8.5, 1.5) === 0 && ceilHAt(FLAT_MAP, 8, 1) === 16);
  }

  // Перепад 6 — nobody (SUMWOLF-313 «6 → 3+3»): подъём и спуск симметричны.
  for (const [name, radius] of [['оперативник 0,2', 0.2], ['враг 0,3', 0.3], ['Кукловод 0,45', 0.45]]) {
    const up = body(2.5, 4.5, radius);
    for (let i = 0; i < 60; i++) slide(up, 0.05, 0, MAP, [], null);
    const upStop = up.x;
    const down = body(3.5, 4.5, radius);
    for (let i = 0; i < 60; i++) slide(down, -0.05, 0, MAP, [], null);
    R.ok(`перепад 6 (> Ступени 3): тело ${name} не поднимается (останавливается у грани x = 3) и не спускается (у грани с другой стороны)`, upStop < 3 && upStop > 3 - radius - 1e-9 && down.x > 3 && down.x < 3 + radius + 1e-9 && floorUnder(MAP, down.x, down.y) === 6, `подъём: x = ${upStop.toFixed(6)}; спуск: x = ${down.x.toFixed(6)}, пол ${floorUnder(MAP, down.x, down.y)}`);
  }
  // Перепад 7 — тоже стена (симметрия): локальный патч пола полосы.
  {
    const at = 4 * W + 3;
    MAP.floorH[at] = 7;
    const up7 = body(2.5, 4.5);
    for (let i = 0; i < 20; i++) slide(up7, 0.05, 0, MAP, [], null);
    const stop7 = up7.x;
    const down7 = body(3.5, 4.5);
    for (let i = 0; i < 20; i++) slide(down7, -0.05, 0, MAP, [], null);
    const downStop7 = down7.x;
    const downFloor7 = floorUnder(MAP, down7.x, down7.y);
    MAP.floorH[at] = 6;
    R.ok('перепад 7 — та же стена, что и 6: любое значение выше Ступени непроходимо в обе стороны', stop7 < 3 && downStop7 > 3 && downFloor7 === 7, `подъём: x = ${stop7.toFixed(6)}; спуск: x = ${downStop7.toFixed(6)}, пол ${downFloor7}`);
  }
  // Контраст: на плоской карте те же тела проходят.
  {
    const up = body(2.5, 4.5);
    for (let i = 0; i < 60; i++) slide(up, 0.05, 0, FLAT_MAP, [], null);
    near('плоская карта: то же тело проходит клетку x = 3 насквозь до стены x = 5 (4,8)', up.x, 5 - 0.2);
  }

  // Низкий потолок (просвет 12) и окно (7, 14) — непроходимы.
  {
    const low = body(6.5, 4.5);
    for (let i = 0; i < 20; i++) slide(low, 0.05, 0, MAP, [], null);
    const win = body(2.5, 7.5);
    for (let i = 0; i < 40; i++) slide(win, 0.05, 0, MAP, [], null);
    R.ok('низкий потолок (просвет 12 < 16): тело останавливается у грани клетки, не входя в неё', low.x < 7 && low.x > 7 - 0.2 - 1e-9, `x = ${low.x.toFixed(6)}`);
    R.ok('окно (7, 14): перепад 7 > STEP и просвет 7 < 16 — тело не входит (останавливается у грани)', win.x < 4 && win.x > 4 - 0.2 - 1e-9, `x = ${win.x.toFixed(6)}`);
    R.ok(
      'isPassableCell: окно с базового пола — нет; ступень 3 с пола — да; спуск 16 → 0 — нет (симметрия); своя клетка балкона — да; зал с балкона — нет',
      !isPassableCell(MAP, 4, 7, 0, null) && isPassableCell(MAP, 3, 1, 0, null) && !isPassableCell(MAP, 1, 1, 16, null) && isPassableCell(MAP, 12, 2, 16, null) && !isPassableCell(MAP, 13, 2, 16, null),
    );
  }
  // isWalkableLine: лестница напрямую, ступень 7 / низкий потолок / окно — нет.
  R.ok('isWalkableLine: лестница 0 → 16 проходится напрямую (пол ведётся вдоль выборки)', isWalkableLine(MAP, 1.5, 1.5, 8.5, 1.5, 0.2, null) === true);
  R.ok('isWalkableLine: ступень 7, низкий потолок и окно — непроходимы', isWalkableLine(MAP, 2.5, 4.5, 4.5, 4.5, 0.2, null) === false && isWalkableLine(MAP, 6.5, 4.5, 8.5, 4.5, 0.2, null) === false && isWalkableLine(MAP, 2.5, 7.5, 6.5, 7.5, 0.2, null) === false);
  // Глаз = пол + ВЫ-2.
  near('глаз: пол 16 → 1,5 клетки; пол 0 → 0,5; окно (пол 7) — глаз 0,9375 (eyeAt)', eyeAt(MAP, 12.5, 2.5), 1.5);
  near('глаз на базовом полу — 0,5 (высота глаз на плоской карте)', eyeAt(MAP, 14.5, 2.5), 0.5);
  near('глаз в клетке окна (пол 7): (7 + 8) / 16', eyeAt(MAP, 4.5, 7.5), 0.9375);
  near('вне карты — плоско: пол 0, потолок 16', floorHAt(MAP, -1, 0) + ceilHAt(MAP, 99, 99) / 16, 1);
}

// ---------- B. Тела на разных полах ----------
R.section('B. Тела на разных полах (ADR-0008 п. 6; collision.ts bodiesOverlapZ)');
{
  R.ok('высота тела — 12 единиц = 0,75 клетки (DESIGN §11.5); BODY_HEIGHT_UNITS экспортирован', BODY_HEIGHT_UNITS === 12);
  R.ok('интервалы высоты: 0 и 3 (Ступень) пересекаются, 0 и 16 (балкон) — нет, 0 и 12 — нет (строго)', bodiesOverlapZ(0, 3) && bodiesOverlapZ(0, 6) && !bodiesOverlapZ(0, 16) && !bodiesOverlapZ(0, 12) && bodiesOverlapZ(16, 22));
  // Балкон над залом: в модели «один пол на колонку» тела на разных полах не могут
  // пересечься по 2D — граница перепада > STEP сама стена для обоих: тело на балконе
  // останавливается у кромки (x ≤ 12,8 при r 0,2), тело в зале — у её подножия
  // (x ≥ 13,3 при r 0,3): дистанция 0,5 = сумма радиусов, не ближе.
  const b = body(12.5, 2.5);
  for (let i = 0; i < 20; i++) slide(b, 0.05, 0, MAP, [], null);
  const h = body(14.0, 2.5, 0.3);
  for (let i = 0; i < 20; i++) slide(h, -0.05, 0, MAP, [], null);
  R.ok('спуск 16 → 0 — стена: тело с балкона остаётся на балконе (x ≈ 12,8), тело из зала — в зале (x ≈ 13,3)', b.x > 12.7 && b.x <= 12.8 + 1e-9 && floorUnder(MAP, b.x, b.y) === 16 && h.x < 13.4 && h.x >= 13.3 - 1e-9 && floorUnder(MAP, h.x, h.y) === 0, `балкон x = ${b.x.toFixed(6)}, зал x = ${h.x.toFixed(6)}`);
  R.ok('у кромки тела на разных полах не ближе суммы радиусов (0,6 ≥ 0,5): место свободно для обоих, фильтр тел по высоте не нужен — граница уже стена', isFree(MAP, b.x, b.y, 0.2, [h]) === true && isFree(MAP, h.x, h.y, 0.3, [b]) === true, `дистанция ${(h.x - b.x).toFixed(6)}`);
  // (в модели одного пола «одно над другим» для тел недостижимо: колонка имеет один пол.)
  R.ok('та же пара на плоской карте (без слоёв): тела сближаются до пересечения (0,2 < 0,5) — сталкиваются', isFree(FLAT_MAP, 12.9, 2.5, 0.2, [body(13.1, 2.5, 0.3)]) === false);
  // Отклонение от буквы «с другим floorH»: на ступени тела сталкиваются.
  const low = body(2.95, 1.5, 0.2);
  const high = body(3.15, 1.5, 0.3);
  R.ok('граница ступени (пол 0 и 3): тела вплотную по 2D — сталкиваются (интервалы пересекаются)', isFree(MAP, high.x, high.y, 0.3, [low]) === false && isFree(MAP, low.x, low.y, 0.2, [high]) === false);
  const mv = slide(high, -0.1, 0, MAP, [low], null);
  R.ok('репро отклонения: тело на ступени не входит в тело под ней (иначе — взаимное проникновение и оба зажаты)', mv === MOVED_NONE && high.x === 3.15, `x = ${high.x}`);
}

// ---------- C. Лучи с z ----------
R.section('C. Лучи с высотой (ADR-0008 п. 7, [К] ВЫ-3; rays.ts)');
{
  // Окно (7, 14) с базового пола: глаз 8 — прозрачен; пол окна в 8 — касание, блок.
  R.ok('окно (7, 14): горизонтальный луч глаз → глаз (0,5) с базового пола проходит', lineClear(MAP, null, 2.5, 7.5, 6.5, 7.5) === true);
  R.ok('то же на плоской карте — проходит (контроль)', lineClear(FLAT_MAP, null, 2.5, 7.5, 6.5, 7.5) === true);
  R.ok('окно: луч ниже пола окна (z 0,3 = 4,8 ≤ 7) — блок', lineClear(MAP, null, 2.5, 7.5, 6.5, 7.5, 0.3, 0.3) === false);
  R.ok('окно: луч выше потолка окна (z 0,9 = 14,4 ≥ 14) — блок', lineClear(MAP, null, 2.5, 7.5, 6.5, 7.5, 0.9, 0.9) === false);
  {
    const at = 7 * W + 4;
    MAP.floorH[at] = 8;
    const blocked = lineClear(MAP, null, 2.5, 7.5, 6.5, 7.5) === false;
    MAP.floorH[at] = 7;
    R.ok('канон п. 7: пол окна в 8 — глаз 8 касается (8 > 8 ложно), окно для стрелка закрыто', blocked);
  }
  R.ok('rayHitCell с z: горизонтальный луч 0,5 из (2,5; 7,5) — до стены x = 9 сквозь окно (дистанция 6,5)', JSON.stringify(rayHitCell(MAP, null, 2.5, 7.5, 1, 0, 10, 0.5, 0)) === JSON.stringify({ dist: 6.5, cx: 9, cy: 7 }), JSON.stringify(rayHitCell(MAP, null, 2.5, 7.5, 1, 0, 10, 0.5, 0)));
  R.ok('rayHitCell с z: тот же луч на 0,3 — падает в грань окна (вход в клетку x = 4)', JSON.stringify(rayHitCell(MAP, null, 2.5, 7.5, 1, 0, 10, 0.3, 0)) === JSON.stringify({ dist: 1.5, cx: 4, cy: 7 }), JSON.stringify(rayHitCell(MAP, null, 2.5, 7.5, 1, 0, 10, 0.3, 0)));

  // Низкий потолок: глаз проходит, высоко — нет.
  R.ok('низкий потолок (0, 12): луч глаз → глаз (0,5) проходит — 8 < 12', lineClear(MAP, null, 6.5, 4.5, 8.5, 4.5) === true);
  R.ok('низкий потолок: луч на 0,8 (12,8 ≥ 12) — блок', lineClear(MAP, null, 6.5, 4.5, 8.5, 4.5, 0.8, 0.8) === false);

  // Балкон над высоким залом (потолок 32): видит вниз и обратно.
  R.ok('балкон (глаз 1,5) → зал (глаз 0,5): луч прозрачен — балкон видит вниз', lineClear(MAP, null, 12.5, 2.5, 14.5, 2.5) === true && lineClear(MAP, null, 12.5, 2.5, 13.5, 2.5) === true);
  R.ok('зал → балкон: обратный луч прозрачен (симметрия)', lineClear(MAP, null, 14.5, 2.5, 12.5, 2.5) === true);
  R.ok('луч горизонтальный на 0,5 с балкона — упирается в подступёнок? нет: зал ниже открыт сверху (клетка 13 прозрачна для 0,5)', lineClear(MAP, null, 12.5, 2.5, 14.5, 2.5, 0.5, 0.5) === true);
  R.ok('луч горизонтальный на 1,5 из зала (0,5) — потолок зала 2,0: прозрачен', lineClear(MAP, null, 14.5, 2.5, 16.5, 2.5, 1.5, 1.5) === true);
  R.ok('луч на 2,0 — касается потолка зала (2,0 < 2,0 ложно) — блок', lineClear(MAP, null, 14.5, 2.5, 16.5, 2.5, 2.0, 2.0) === false);
  {
    // Тот же балкон над НИЗКИМ залом (потолок 16): луч входит в клетку зала выше её потолка — закрыт.
    const at = 2 * W + 13;
    const savedCeil = MAP.ceilH[at];
    MAP.ceilH[at] = 16;
    const blocked = lineClear(MAP, null, 12.5, 2.5, 14.5, 2.5) === false;
    MAP.ceilH[at] = savedCeil;
    R.ok('балкон над низким залом (потолок 16): луч с высоты глаз 1,5 входит в клетку зала на 1,25 ≥ 1,0 — закрыт перемычкой', blocked && MAP.ceilH[at] === 32);
  }
  // Полка (пол 16) для снаряда: грань по z, наклон проносит над гранью.
  R.ok('cellOpaqueAt: клетка полки (пол 16, потолок 32) непрозрачна на 0,5 и прозрачна на 1,25; клетка пола (0, 32) прозрачна на 1,0 и 1,999, непрозрачна на 0 и 2,0 (касание — блок)', cellOpaqueAt(MAP, null, 5, 10, 0.5) === true && cellOpaqueAt(MAP, null, 5, 10, 1.25) === false && cellOpaqueAt(MAP, null, 4, 10, 1.0) === false && cellOpaqueAt(MAP, null, 4, 10, 1.999) === false && cellOpaqueAt(MAP, null, 4, 10, 0) === true && cellOpaqueAt(MAP, null, 4, 10, 2.0) === true);
  const flat = rayHitCell(MAP, null, 1.5, 10.5, 1, 0, 10, 0.5, 0);
  const tilted = rayHitCell(MAP, null, 1.5, 10.5, 1, 0, 10, 0.5, 0.25);
  R.ok('снарядная грань: горизонтальный «Шар» (0,5) из (1,5; 10,5) встречает грань полки на x = 5 (дистанция 3,5)', JSON.stringify(flat) === JSON.stringify({ dist: 3.5, cx: 5, cy: 10 }), JSON.stringify(flat));
  R.ok('наклон 0,25 к цели на полке: на x = 5 снаряд на 1,375 > 1,0 — грань не встречена, летит дальше', tilted === null || tilted.dist > 3.5, JSON.stringify(tilted));
  // Плоский вызов без z — «от глаза к глазу», на плоской карте глаз 0,5: прежние результаты.
  R.ok('дефолты: lineClear без z на плоской карте — глаз 0,5 → те же результаты, что и с явными 0,5', lineClear(FLAT_MAP, null, 2.5, 7.5, 6.5, 7.5) === lineClear(FLAT_MAP, null, 2.5, 7.5, 6.5, 7.5, 0.5, 0.5) && lineClear(FLAT_MAP, null, 2.5, 7.5, 6.5, 7.5) === true);
}

// ---------- D. Граф пути ----------
R.section('D. Граф пути: ребро со Ступенью (path.ts)');
{
  const paths = new PathFields(MAP, NO_DOORS);
  R.ok('лестница: путь (1,1) → (8,1) ведёт на восток (0), обратный — на запад (2): граф ненаправленный', paths.nextStep(1, 1, 8, 1) === 0 && paths.nextStep(8, 1, 1, 1) === 2);
  R.ok('ступень 7: пути (1,4) → (4,4) нет и обратно нет — STEP_NONE', paths.nextStep(1, 4, 4, 4) === STEP_NONE && paths.nextStep(4, 4, 1, 4) === STEP_NONE);
  R.ok('низкий потолок: пути (6,4) → (8,4) нет', paths.nextStep(6, 4, 8, 4) === STEP_NONE);
  R.ok('окно: пути (2,7) → (6,7) нет', paths.nextStep(2, 7, 6, 7) === STEP_NONE);
  R.ok('зал → балкон по лестнице: путь (11,6) → (11,1) на север (3), обратный — на юг (1)', paths.nextStep(11, 6, 11, 1) === 3 && paths.nextStep(11, 1, 11, 6) === 1);
  {
    // Идём по полю от балкона (12,2) до цели (14,2): путь идёт через лестницу, не с кромки в зал.
    let x = 12;
    let y = 2;
    let steps = 0;
    let first = paths.nextStep(x, y, 14, 2);
    let cliffStep = false;
    while (steps < 60) {
      const d = paths.nextStep(x, y, 14, 2);
      if (d === STEP_NONE) break;
      const nx = x + [1, 0, -1, 0][d];
      const ny = y + [0, 1, 0, -1][d];
      if (Math.abs(floorHAt(MAP, nx, ny) - floorHAt(MAP, x, y)) > HEIGHTS.stepHeightUnits) cliffStep = true;
      x = nx;
      y = ny;
      steps++;
    }
    R.ok('с балкона в зал не ведёт (спуск — стена): (12,2) → (14,2) путь идёт по лестнице (через клетки 12/6), ни один шаг — не перепад > STEP', first !== STEP_NONE && first !== 0 && x === 14 && y === 2 && !cliffStep, `первый шаг ${first}, шагов ${steps}, пришёл в (${x}, ${y}), шаг с кромки ${cliffStep}`);
  }
  const flatPaths = new PathFields(FLAT_MAP, NO_DOORS);
  R.ok('плоская карта: (1,4) → (4,4) идёт насквозь (0) — контраст', flatPaths.nextStep(1, 4, 4, 4) === 0);
  R.ok('клетка цели в окне — как стена: путь (2,7) → (4,7) ведёт в соседнюю достижимую (3,7), шаг — на восток', paths.nextStep(2, 7, 4, 7) === 0 && paths.nextStep(3, 7, 4, 7) === STEP_NONE);
}

// ---------- E. Автонаводка ----------
R.section('E. Вертикальная автонаводка ([К] ВЫ-4; rays.ts rayHitsCircle, combat.ts, ai.ts)');
{
  R.ok('withinAimSlope: |Δz| ≤ 0,5 · дистанция — включительно (1,0 на 2,0 — да; 1,0 на 1,0 — нет)', withinAimSlope(1.0, 2.0) && !withinAimSlope(1.0, 1.0) && withinAimSlope(0, 0.5));
  // Чистая геометрия: стрелок на балконе (12,5; 2,5), глаз 1,5.
  near('с 1 клетки (13,5): цели нет (наклон 1,0 > 0,5 · 1,0)', rayHitsCircle(MAP, null, 12.5, 2.5, 1, 0, 20, 13.5, 2.5, 0.3), -1);
  near('с 2 клеток (14,5): попадание, along 2,0 (наклон 1,0 ≤ 0,5 · 2,0)', rayHitsCircle(MAP, null, 12.5, 2.5, 1, 0, 20, 14.5, 2.5, 0.3), 2.0);
  near('с 3 клеток (15,5): попадание, along 3,0', rayHitsCircle(MAP, null, 12.5, 2.5, 1, 0, 20, 15.5, 2.5, 0.3), 3.0);
  near('обратно: стрелок в зале (14,5) → цель на балконе (12,5): along 2,0', rayHitsCircle(MAP, null, 14.5, 2.5, -1, 0, 20, 12.5, 2.5, 0.3), 2.0);
  near('с 1 клетки обратно: нет', rayHitsCircle(MAP, null, 13.5, 2.5, -1, 0, 20, 12.5, 2.5, 0.3), -1);
  near('плоская карта, те же точки: с 1 клетки — попадание (наклона нет)', rayHitsCircle(FLAT_MAP, null, 12.5, 2.5, 1, 0, 20, 13.5, 2.5, 0.3), 1.0);
  near('цель на ступени (пол 3, глаз 0,6875) с пола (0,5) с 1 клетки: 0,1875 ≤ 0,5 — попадание', rayHitsCircle(MAP, null, 2.5, 1.5, 1, 0, 20, 3.5, 1.5, 0.3), 1.0);
  near('цель за окном (6,5; 7,5) с (2,5; 7,5): along 4,0 — прозрачен сквозь проём', rayHitsCircle(MAP, null, 2.5, 7.5, 1, 0, 20, 6.5, 7.5, 0.3), 4.0);
  near('цель за полкой (6,5; 10,5) с (1,5; 10,5): наклон 0,2 ведёт луч над гранью полки (на x = 5 он на 1,2 > 1,0) — попадание, along 5,0', rayHitsCircle(MAP, null, 1.5, 10.5, 1, 0, 20, 6.5, 10.5, 0.3), 5.0);
  near('цель на полке слишком близко к грани: с 2 клеток (4,5 → 6,5) наклон 1,0 = 0,5 · 2,0 допустим, но луч на входе в полку (0,5 кл.) на 0,75 ≤ 1,0 — грань закрывает, нет', rayHitsCircle(MAP, null, 4.5, 10.5, 1, 0, 20, 6.5, 10.5, 0.3), -1);
  near('цель на полке (5,5; 10,5) с (1,5; 10,5): наклон 1,0 ≤ 0,5 · 4, и луч на входе в полку (3,5) на 1,375 > 1,0 — попадание', rayHitsCircle(MAP, null, 1.5, 10.5, 1, 0, 20, 5.5, 10.5, 0.3), 4.0);

  // Через список врагов: первая цель по лучу — ближняя недосягаемая пропускается.
  {
    const s = createSimState(1, raid([{ kind: 'raider', x: 13.5, y: 2.5 }, { kind: 'raider', x: 14.5, y: 2.5 }, { kind: 'raider', x: 15.5, y: 2.5 }]));
    const [near1, mid, far] = s.entities;
    const hit = firstTargetAlongRay(s, 12.5, 2.5, 1, 0, 20);
    R.ok('firstTargetAlongRay с балкона: ближняя (1 кл) пропущена, взята средняя (2 кл)', hit === mid && hit !== near1 && hit !== far, `id ${hit && hit.id}`);
    const order = m.combat.targetsAlongRay(s, 12.5, 2.5, 1, 0, 20).map((e) => e.id);
    R.ok('targetsAlongRay («Болт»): прошивает среднюю и дальнюю, ближнюю — нет', order.length === 2 && order[0] === mid.id && order[1] === far.id, `id ${order.join(',')}`);
    const sFlat = createSimState(1, raid([{ kind: 'raider', x: 13.5, y: 2.5 }, { kind: 'raider', x: 14.5, y: 2.5 }, { kind: 'raider', x: 15.5, y: 2.5 }], { x: 11.5, y: 6.5, angle: 0 }, FLAT_MAP));
    R.ok('плоская карта: первая цель — ближняя (1 кл)', firstTargetAlongRay(sFlat, 12.5, 2.5, 1, 0, 20) === sFlat.entities[0]);
  }
  // Враг — симметрично: Кукловод в зале бьёт оперативника на балконе (пол 16) с 2 кл, с 1 — нет.
  // Сцена — ЗАМКНУТАЯ мини-карта 7×5 без лестницы: у Кукловода нет пути на балкон,
  // он не уходит из зала, и проверяется чистая геометрия конуса ВЫ-4 (в общей сцене
  // с лестницей Кукловод уходит путём на юг и бьёт с дистанции ≥ 2 — легально, но
  // это уже не проверка «с 1 клетки»).
  const MINI = (() => {
    const w = 7;
    const h = 5;
    const rows = ['#######', '#.....#', '#.....#', '#.....#', '#######'];
    const cells = new Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells[y * w + x] = rows[y][x] === '#' ? 1 : 0;
    const floorH = new Uint8Array(w * h).fill(0);
    const ceilH = new Uint8Array(w * h).fill(32);
    floorH[1 * w + 1] = 16; // балкон (1,1), глаз 1,5 — без лестницы
    return { width: w, height: h, cells, zones: [], floorH, ceilH };
  })();
  const miniRaid = (spawns) => ({ map: MINI, doors: [], spawns, playerSpawns: [{ x: 1.5, y: 1.5, angle: 0 }], evacPos: { x: 5.5, y: 3.5 }, passTiers: {}, secrets: [] });
  for (const [by, label, expectHit] of [[2.5, '1 клетка (у кромки)', false], [3.5, '2 клетки', true]]) {
    const s = createSimState(7, miniRaid([{ kind: 'puppeteer', x: 1.5, y: by }]));
    const p = s.players[0];
    const boss = s.boss;
    boss.angle = -Math.PI / 2; // на север, к балкону
    alertByPain(boss, boss.ai, s.tick, p.id, p.x, p.y);
    const hp0 = p.hp;
    let attacked = 0;
    for (let t = 0; t < 200; t++) {
      stepSim(s, []);
      if (boss.ai.attack !== null) attacked++;
    }
    R.ok(`Кукловод в зале (глаз 0,5) → оперативник на балконе (глаз 1,5), ${label}: ${expectHit ? 'психический удар доходит (HP упал)' : 'наклон 1,0 > 0,5 · дистанции — удара нет'}`, expectHit ? p.hp < hp0 : p.hp === hp0, `HP ${hp0} → ${p.hp}, тиков в замахе ${attacked}, босс (${boss.x.toFixed(3)}, ${boss.y.toFixed(3)})`);
  }
  // Ближний бой по интервалам высоты: кукла в зале у кромки не достаёт оперативника на балконе.
  {
    const s = createSimState(7, raid([{ kind: 'puppet', x: 13.5, y: 2.5, insurance: true }]));
    const p = s.players[0];
    p.x = 12.5;
    p.y = 2.5;
    const puppet = s.entities[0];
    puppet.puppetState = 'active';
    puppet.x = 13.2;
    puppet.y = 2.5;
    alertByPain(puppet, puppet.ai, s.tick, p.id, p.x, p.y);
    const hp0 = p.hp;
    for (let t = 0; t < 60; t++) stepSim(s, []);
    R.ok('кукла в зале (пол 0) вплотную к кромке балкона (2D 0,7 ≤ 1,2): удар по оперативнику на балконе (пол 16) не проходит — HP прежний', p.hp === hp0 && floorUnder(s.map, puppet.x, puppet.y) === 0, `HP ${p.hp}, кукла x = ${puppet.x.toFixed(3)}`);
    const control = createSimState(7, raid([{ kind: 'puppet', x: 13.5, y: 2.5, insurance: true }], { x: 11.5, y: 6.5, angle: 0 }, FLAT_MAP));
    const cp = control.players[0];
    cp.x = 12.5;
    cp.y = 2.5;
    const cpuppet = control.entities[0];
    cpuppet.puppetState = 'active';
    cpuppet.x = 13.2;
    alertByPain(cpuppet, cpuppet.ai, control.tick, cp.id, cp.x, cp.y);
    for (let t = 0; t < 60; t++) stepSim(control, []);
    R.ok('контроль, плоская карта: та же кукла с 0,7 клетки бьёт (HP упал)', cp.hp < 100, `HP ${cp.hp}`);
  }
  // Клинок оперативника (слот 1): враг на другом полу не задет, на ступени — задет. Цели — лежащие куклы (не двигаются).
  const blade = (px, py, spawn) => {
    const s = createSimState(7, raid([spawn], { x: 11.5, y: 6.5, angle: 0 }));
    const p = s.players[0];
    p.x = px;
    p.y = py;
    p.angle = 0;
    stepSim(s, [{ kind: 'select', slot: 1 }]);
    for (let t = 0; t < 45; t++) stepSim(s, []);
    for (let t = 0; t < 2; t++) stepSim(s, [{ kind: 'fire' }]);
    return { p, target: s.entities[0] };
  };
  {
    // Оперативник на кромке балкона (12,8; пол 16), кукла у подножия (13,3; пол 0) — 2D 0,5 ≤ 1,1.
    const { target } = blade(12.8, 2.5, { kind: 'puppet', x: 13.3, y: 2.5, insurance: true });
    R.ok('клинок: кукла в зале под балконом (2D 0,5, пол 0) не задета — интервалы высоты не пересекаются', target.hp === target.maxHp, `HP ${target.hp}/${target.maxHp}`);
    const { target: onStep } = blade(2.6, 1.5, { kind: 'puppet', x: 3.4, y: 1.5, insurance: true });
    R.ok('клинок: кукла на ступени 6 вплотную (2D 0,8, пол 6) — задета', onStep.hp < onStep.maxHp, `HP ${onStep.hp}/${onStep.maxHp}`);
  }
}

// ---------- F. Снаряд ----------
R.section('F. Снаряд «Шара» с высотой (ADR-0008 п. 8–9; perseus.ts)');
{
  /** Цели — лежащие куклы (insurance, без Кукловода не поднимаются): не двигаются, не видят. */
  const lying = (x, y) => ({ kind: 'puppet', x, y, insurance: true });
  const ballState = (x, y, z, slope, speed = 0.2) => ({
    id: 1,
    shooterId: 0,
    x,
    y,
    z,
    slope,
    dirX: 1,
    dirY: 0,
    speed,
    travel: speed,
    damage: 110,
    splashCells: 2.5,
    splashEdgePct: 40,
  });
  const run = (s, max = 200) => {
    let ticks = 0;
    while (s.projectiles.length > 0 && ticks < max) {
      stepProjectiles(s);
      ticks++;
    }
    return ticks;
  };
  // (а) Горизонтальный «Шар»: прямое попадание в цель на пути (z 8 ∈ [0, 12]).
  {
    const s = createSimState(1, raid([lying(4.65, 10.5), lying(5.5, 10.5)]));
    const [onPath, onLedge] = s.entities;
    s.projectiles.push(ballState(1.5, 10.5, 0.5, 0));
    const ticks = run(s);
    R.ok('горизонтальный «Шар» (z 0,5): прямое попадание в куклу на пути (z 8 ∈ [0, 12]) — убита (110 ≥ 24); вход в круг на 2,85 кл. → 15-й тик', onPath.dead && ticks === 15 && !onLedge.dead, `тиков ${ticks}, HP ${onPath.hp}/${onLedge.hp}`);
  }
  {
    const s = createSimState(1, raid([lying(5.5, 10.5)]));
    const onLedge = s.entities[0];
    s.projectiles.push(ballState(1.5, 10.5, 0.5, 0));
    const ticks = run(s);
    R.ok('горизонтальный «Шар» без целей на пути: взрыв у грани полки (x = 5, 3,5 → 18 тиков по 0,2), список пуст', ticks === 18 && s.projectiles.length === 0, `тиков ${ticks}`);
    R.ok('взрыв у грани полки (эпицентр 0,5): кукла на полке (пол 16) не ранена — луч взрыва к её глазу (1,5) закрыт гранью', onLedge.hp === onLedge.maxHp, `HP ${onLedge.hp}`);
  }
  // (б) Над головой: «Шар» на 0,9 (14,4 > 12) проходит сквозь круг цели на полу.
  {
    const s = createSimState(1, raid([lying(2.3, 11.5)]));
    const target = s.entities[0];
    s.projectiles.push(ballState(1.5, 11.5, 0.9, 0));
    run(s);
    R.ok('«Шар» на 0,9 (14,4 единицы) проходит НАД куклой на полу (тело [0, 12]), взрывается о грань полки в 2,7 кл. — вне радиуса 2,5: HP прежний', target.hp === target.maxHp && !target.dead, `HP ${target.hp}`);
    const c = createSimState(1, raid([lying(2.3, 11.5)]));
    const ct = c.entities[0];
    c.projectiles.push(ballState(1.5, 11.5, 0.5, 0));
    run(c);
    R.ok('контроль: тот же «Шар» на 0,5 — прямое попадание (круг задет: вход на 0,5 кл.)', ct.dead, `HP ${ct.hp}`);
  }
  // (в) Наклон к цели: «Шар» с наклоном 0,25 проносится над гранью полки и бьёт цель на полке.
  {
    const s = createSimState(1, raid([lying(5.5, 10.5)]));
    const onLedge = s.entities[0];
    s.projectiles.push(ballState(1.5, 10.5, 0.5, 0.25));
    run(s);
    R.ok('«Шар» с наклоном 0,25 к цели на полке: на грани x = 5 он на 1,375 > 1,0 — прошёл; вход в круг на 1,425 (22,8 ∈ [16, 28]) — прямое попадание', onLedge.dead, `HP ${onLedge.hp}`);
  }
  // (г) Окно: «Шар» на 0,5 летит сквозь проём (8 > 7, 8 < 14).
  {
    const s = createSimState(1, raid([lying(6.5, 7.5)]));
    const target = s.entities[0];
    s.projectiles.push(ballState(2.5, 7.5, 0.5, 0));
    run(s);
    R.ok('«Шар» сквозь окно (7, 14) на высоте глаз: пролетает проём, прямое попадание в куклу за окном', target.dead, `HP ${target.hp}`);
  }
  // (д) Настоящий выстрел Оператора: z и наклон задаёт fireScheme; снапшот несёт z.
  const operatorShot = (map, px, py, target) => {
    const s = createSimState(3, raid(target === null ? [] : [target], { x: 11.5, y: 6.5, angle: 0 }, map), 'operator');
    // Цель неподвижна всё время пересборки: рейдер «в боли» — stepEnemy стоит, целью остаётся
    // (кукла не годится: подъём по близости создаёт ей новое состояние ИИ, боль стирается).
    for (const e of s.entities) if (e.ai !== null) e.ai.painUntilTick = Infinity;
    const p = s.players[0];
    p.x = px;
    p.y = py;
    p.angle = 0;
    stepSim(s, [{ kind: 'scheme' }]); // «Болт» → «Шар» (порядок словаря: stream, arc, bolt, ball)
    for (let t = 0; t < 70; t++) stepSim(s, []); // пересборка PERSEUS.schemeSwitchTicks = 60
    stepSim(s, [{ kind: 'fire' }]);
    return s;
  };
  {
    const s = operatorShot(MAP, 13.5, 6.5, { kind: 'raider', x: 15.5, y: 6.5 });
    const shots = toProjectileSnapshots(s.projectiles);
    R.ok('Оператор с пола зала (13,5; 6,5 — глаз 0,5) → цель на том же полу (15,5; 6,5): «Шар» в полёте с z = 0,5, наклон 0', shots.length === 1 && shots[0].z === 0.5 && s.projectiles[0].slope === 0, JSON.stringify(shots));
    const snap = snapshotOf(s);
    R.ok('Snapshot.projectiles несёт z = 0,5 на плоском полу (ProjectileSnapshot.z)', snap.projectiles.length === 1 && snap.projectiles[0].z === 0.5);
    const shot = snap.projectiles[0];
    const withZ = { ...snap, projectiles: [{ ...shot, z: 0.5 }] };
    const noZ = { ...snap, projectiles: [{ id: shot.id, x: shot.x, y: shot.y, spriteKey: shot.spriteKey }] };
    R.ok('хеш: z = 0,5 и отсутствие z — одно число (правило стабильности)', snapshotHash(withZ, s.seed) === snapshotHash(noZ, s.seed));
  }
  {
    const s = operatorShot(MAP, 12.5, 2.5, { kind: 'raider', x: 14.5, y: 2.5 });
    const proj = s.projectiles[0];
    R.ok('Оператор на балконе → цель в зале (2 кл): «Шар» стартует на 1,5 (глаз на полу 16) с наклоном −0,5 (к глазу 0,5)', proj !== undefined && proj.slope === -0.5, JSON.stringify(proj && { z: proj.z, slope: proj.slope, x: proj.x }));
    const snap = snapshotOf(s);
    R.ok('снапшот: z снаряда после первого шага (0,7 кл. пути) = 1,5 − 0,5 · 0,7 = 1,15', snap.projectiles[0] !== undefined && Math.abs(snap.projectiles[0].z - 1.15) < 1e-9, `z = ${snap.projectiles[0] && snap.projectiles[0].z}`);
  }
  {
    // Без цели по лучу — горизонтально, даже с балкона.
    const s = operatorShot(MAP, 12.5, 2.5, null);
    R.ok('Оператор на балконе, цели по лучу нет: «Шар» горизонтален (наклон 0) на 1,5', s.projectiles[0] !== undefined && s.projectiles[0].slope === 0 && s.projectiles[0].z === 1.5, JSON.stringify(s.projectiles[0] && { z: s.projectiles[0].z, slope: s.projectiles[0].slope }));
  }
}

// ---------- G. Хеш ----------
R.section('G. Хеш состояния: правило стабильности (ADR-0008 п. 10; hash.ts)');
{
  const seed = 20261125;
  // Плоская фикстура: снапшот без слоёв и тот же с плоскими массивами — один хеш.
  const sFlat = createSimState(seed, STUB_RAID, 'assault');
  for (let t = 0; t < 60; t++) stepSim(sFlat, [{ kind: 'move', dir: 1 }]);
  const snap = snapshotOf(sFlat);
  const n = snap.map.width * snap.map.height;
  const withFlat = { ...snap, map: { ...snap.map, floorH: new Uint8Array(n), ceilH: new Uint8Array(n).fill(16) } };
  const h0 = snapshotHash(snap, seed);
  R.ok('плоская карта (слоёв нет): хеш тот же, что у того же снапшота с развёрнутыми плоскими массивами 0 / 16', snapshotHash(withFlat, seed) === h0 && snap.map.floorH === undefined, `${h0} / ${snapshotHash(withFlat, seed)}`);
  const withFloor1 = { ...snap, map: { ...snap.map, floorH: new Uint8Array(n).fill(0).map((v, i) => (i === 0 ? 1 : v)), ceilH: new Uint8Array(n).fill(16) } };
  const withCeil15 = { ...snap, map: { ...snap.map, floorH: new Uint8Array(n), ceilH: new Uint8Array(n).fill(16).map((v, i) => (i === n - 1 ? 15 : v)) } };
  R.ok('плоские массивы с одним изменённым байтом (floorH[0] = 1, ceilH[last] = 15) — каждый меняет хеш', snapshotHash(withFloor1, seed) !== h0 && snapshotHash(withCeil15, seed) !== h0 && snapshotHash(withFloor1, seed) !== snapshotHash(withCeil15, seed));
  // Высотная карта: хеш зависит от реальных массивов; sim с массивами совпадает с вручную подставленными.
  const sH = createSimState(seed, raid([{ kind: 'raider', x: 15.5, y: 6.5 }]));
  const snapH = snapshotOf(sH);
  const hH = snapshotHash(snapH, seed);
  R.ok('высотная карта: stateHashOf (sim) = snapshotHash(snap) и хеш отличен от плоской раскладки той же cells', stateHashOf(sH) === hH && hH !== snapshotHash({ ...snapH, map: { ...snapH.map, floorH: undefined, ceilH: undefined } }, seed) && snapH.map.floorH instanceof Uint8Array);
  const mutated = MAP.floorH.slice();
  mutated[7 * W + 4] = 8;
  R.ok('высотная карта: байт floorH (пол окна 7 → 8) меняет хеш', snapshotHash({ ...snapH, map: { ...snapH.map, floorH: mutated } }, seed) !== hH);
  const mutatedC = MAP.ceilH.slice();
  mutatedC[2 * W + 13] = 16;
  R.ok('высотная карта: байт ceilH (потолок зала 32 → 16) меняет хеш', snapshotHash({ ...snapH, map: { ...snapH.map, ceilH: mutatedC } }, seed) !== hH);
  // Снаряд: z ≠ 0,5 меняет хеш; z = 0,5 и отсутствие — одно.
  const base = { ...snapH, projectiles: [{ id: 999, x: 1.5, y: 1.5, spriteKey: 'projectile:ball' }] };
  const hb = snapshotHash(base, seed);
  R.ok('снаряд без z ≡ снаряд с z = 0,5 (высота глаз на плоской карте)', snapshotHash({ ...snapH, projectiles: [{ id: 999, x: 1.5, y: 1.5, z: 0.5, spriteKey: 'projectile:ball' }] }, seed) === hb);
  R.ok('снаряд с z = 0,75 — другой хеш; z = −0,5 (другой знак) — другой', snapshotHash({ ...snapH, projectiles: [{ id: 999, x: 1.5, y: 1.5, z: 0.75, spriteKey: 'projectile:ball' }] }, seed) !== hb && snapshotHash({ ...snapH, projectiles: [{ id: 999, x: 1.5, y: 1.5, z: -0.5, spriteKey: 'projectile:ball' }] }, seed) !== snapshotHash({ ...snapH, projectiles: [{ id: 999, x: 1.5, y: 1.5, z: 0.5, spriteKey: 'projectile:ball' }] }, seed));
  R.ok('тег домена в записи — sumwolf/state/3, бамп SUMWOLF-308 (канал fx в хеше; тег и PROTOCOL_VERSION 4 — одним коммитом, санкция architect пост-фактум)', m.hash.snapshotHash.toString().includes('sumwolf/state/3') && !m.hash.snapshotHash.toString().includes('sumwolf/state/4'), m.hash.snapshotHash.toString().match(/sumwolf\/state\/\d+/)?.[0] ?? 'тег не найден в бандле');
}

// ---------- H. Детерминизм на высотной сцене ----------
R.section('H. Детерминизм на высотной сцене (ADR-0002)');
{
  const SCENE = raid(
    [{ kind: 'raider', x: 15.5, y: 2.5 }, { kind: 'soldier', x: 16.5, y: 6.5 }, { kind: 'raider', x: 17.5, y: 9.5 }, { kind: 'item', x: 13.5, y: 8.5, spriteKey: 'item:ammo' }],
    { x: 11.5, y: 6.5, angle: 0 },
  );
  const script = (t) => {
    const cmds = [];
    // Оператор с первой ступени лестницы (11,5; 6,5 — клетка (11,6), пол 9) — лицом
    // на север, 70 тиков вверх (на балкон, пол 16),
    // лицом на восток, пересборка на «Шар», затем «Шары» в зал каждые 90 тиков и прогулка по балкону.
    if (t === 0) cmds.push({ kind: 'angleDelta', delta: -Math.PI / 2 });
    if (t < 70) cmds.push({ kind: 'move', dir: 1 });
    // FALL (SUMWOLF-315): кромка больше Ступени — не барьер, а падение. Намерение
    // «вперёд» копится (intent живёт до явного нуля): без остановки на тике 70
    // оперативник проходит балкон насквозь и сходит с восточной кромки (перепад
    // 16, урон 6) ещё до выстрела. Останов — на тике 70, на балконе (11,3).
    if (t === 70) cmds.push({ kind: 'move', dir: 0 });
    if (t === 100) cmds.push({ kind: 'angleDelta', delta: Math.PI / 2 });
    if (t === 120) cmds.push({ kind: 'scheme' });
    if (t >= 200 && (t - 200) % 90 === 0) cmds.push({ kind: 'fire' });
    if (t >= 300 && t < 360) cmds.push({ kind: 'move', dir: 1 });
    // «turn» — уровень, не событие: 6 тиков поворота и стоп.
    if (t >= 400 && (t - 400) % 120 === 0) cmds.push({ kind: 'turn', dir: 1 });
    if (t >= 400 && (t - 400) % 120 === 6) cmds.push({ kind: 'turn', dir: 0 });
    return cmds;
  };
  const run = (seed, mod) => {
    const sim = new mod.sim.Sim(seed, SCENE, 'operator');
    const hashes = [];
    const snaps = [];
    const zs = [];
    let floorAtFire = null;
    for (let t = 0; t < 900; t++) {
      for (const c of script(t)) sim.apply(c);
      sim.update(TICK_MS);
      const snap = sim.getSnapshot();
      for (const p of snap.projectiles) zs.push(p.z);
      if (t === 201) floorAtFire = floorUnder(MAP, snap.players[0].x, snap.players[0].y);
      if ((t + 1) % 30 === 0) {
        hashes.push(sim.stateHash());
        snaps.push(sha(JSON.stringify(snap)));
      }
    }
    return { hashes, snaps, snap: sim.getSnapshot(), zs, floorAtFire };
  };
  const a = run(20261125, m);
  const b = run(20261125, m);
  const mm = await bundle(OUT_MIN, true, { sim: 'src/sim/sim.ts', hash: 'src/sim/hash.ts', state: 'src/sim/state.ts' });
  const c = run(20261125, mm);
  const sameAb = a.hashes.filter((h, i) => h === b.hashes[i] && a.snaps[i] === b.snaps[i]).length;
  const sameAc = a.hashes.filter((h, i) => h === c.hashes[i] && a.snaps[i] === c.snaps[i]).length;
  R.ok('два независимых прогона (900 тиков, Оператор, 3 врага, «Шары» с балкона): хеши и снапшоты равны на всех 30 контрольных тиках', sameAb === 30 && a.snaps.length === 30, `${sameAb}/30`);
  R.ok('minify-бандл (прод-сборка): те же хеши и снапшоты на 30 контрольных тиках', sameAc === 30, `${sameAc}/30`);
  const d = run(20261126, m);
  const firstDiff = d.snaps.findIndex((s, i) => s !== a.snaps[i]);
  R.ok('другой сид — другое состояние (снапшоты разошлись не позднее 900 тиков), хеши разошлись с того же тика', firstDiff >= 0 && d.hashes[firstDiff] !== a.hashes[firstDiff], `первое расхождение: контрольный тик ${(firstDiff + 1) * 30}`);
  R.ok('постановка: Оператор поднялся по лестнице на балкон (пол 16 к тику выстрела) и «Шары» летели с высоты 1,5 (z ≠ 0,5)', a.floorAtFire === 16 && a.zs.length > 0 && a.zs.some((z) => z !== 0.5), `пол в тик выстрела ${a.floorAtFire}, снапшотов снарядов ${a.zs.length}, z: ${[...new Set(a.zs.map((z) => z.toFixed(3)))].slice(0, 6).join(', ')}…`);
  R.ok('minify-бандл: хеш тика 30 совпадает с обычным — тег state/3 один на обеих сборках', c.hashes[0] === a.hashes[0], `${a.hashes[0]} / ${c.hashes[0]}`);
}

// ---------- I. Пол в 2D-областях ----------
R.section('I. Пол в логике 2D-областей: предметы и Точка эвакуации (player.ts)');
{
  const s = createSimState(5, raid([{ kind: 'item', x: 13.3, y: 2.5, spriteKey: 'item:medkit', itemId: 'medkit' }], { x: 11.5, y: 6.5, angle: 0 }));
  const p = s.players[0];
  p.x = 12.8;
  p.y = 2.5;
  p.hp = 50;
  const item = s.entities[0];
  stepSim(s, []);
  R.ok('аптечка у подножия балкона (2D 0,5 < 0,6) не подбирается с балкона (пол 16 против 0): HP 50', p.hp === 50 && !item.removed, `HP ${p.hp}`);
  const f = createSimState(5, raid([{ kind: 'item', x: 13.1, y: 2.5, spriteKey: 'item:medkit', itemId: 'medkit' }], { x: 11.5, y: 6.5, angle: 0 }, FLAT_MAP));
  const fp = f.players[0];
  fp.x = 12.9;
  fp.y = 2.5;
  fp.hp = 50;
  stepSim(f, []);
  R.ok('контроль, плоская карта: та же аптечка подбирается (+25: HP 50 → 75)', fp.hp === 75, `HP ${fp.hp}`);
  // Точка эвакуации — на полу тела.
  const e = createSimState(5, raid([], { x: 11.5, y: 6.5, angle: 0 }));
  const ep = e.players[0];
  ep.x = 12.8;
  ep.y = 2.5;
  e.evacPoint.x = 13.3;
  e.evacPoint.y = 2.5;
  e.bossDead = true;
  m.player.checkEvacuation(e, ep);
  R.ok('Точка эвакуации у подножия балкона (2D 0,5 ≤ 0,6): с балкона не достигается', e.outcome === undefined, `исход ${e.outcome}`);
  ep.x = 13.5;
  ep.y = 2.5;
  m.player.checkEvacuation(e, ep);
  R.ok('в зале на полу Точки — достигается: исход evacuation', e.outcome === 'evacuation', `исход ${e.outcome}`);
  // Правило одного интервала (ADR-0008 п. 6, поправка Ф2): предмет и Точка у подножия
  // лестницы достижимы с первой ступени (Δ = 3 < 12), с балкона (Δ = 16) — нет.
  {
    const s = createSimState(5, raid([{ kind: 'item', x: 2.9, y: 1.5, spriteKey: 'item:medkit', itemId: 'medkit' }]));
    const p = s.players[0];
    p.x = 3.4;
    p.y = 1.5;
    p.hp = 50;
    stepSim(s, []);
    R.ok('аптечка у подножия лестницы (пол 0) берётся с первой ступени (пол 3): 2D 0,5 < 0,6, интервалы пересекаются — HP 75', p.hp === 75 && floorUnder(MAP, p.x, p.y) === 3, `HP ${p.hp}, пол ${floorUnder(MAP, p.x, p.y)}`);
    const e = createSimState(5, raid([]));
    const ep = e.players[0];
    ep.x = 3.4;
    ep.y = 1.5;
    e.evacPoint.x = 2.9;
    e.evacPoint.y = 1.5;
    e.bossDead = true;
    m.player.checkEvacuation(e, ep);
    R.ok('Точка эвакуации у подножия лестницы достигается с первой ступени (интервалы пересекаются)', e.outcome === 'evacuation' && floorUnder(MAP, ep.x, ep.y) === 3, `исход ${e.outcome}`);
  }
}

// ---------- J. E2E на высотах: путь врага по лестнице, устойчивость у кромки ----------
R.section('J. E2E высот (ai.ts + path.ts + collision.ts): враг поднимается к цели на балконе; кукла у кромки не дрожит');
{
  const s = createSimState(11, raid([{ kind: 'raider', x: 16.5, y: 6.5 }]));
  const p = s.players[0];
  p.x = 12.5;
  p.y = 2.5;
  const raider = s.entities[0];
  alertByPain(raider, raider.ai, s.tick, p.id, p.x, p.y);
  const first = new Map();
  let tickAt16 = -1;
  for (let t = 0; t < 600; t++) {
    stepSim(s, []);
    const f = floorUnder(MAP, raider.x, raider.y);
    if (!first.has(f)) first.set(f, s.tick);
    if (f === 16) {
      tickAt16 = s.tick;
      break;
    }
  }
  R.ok('рейдер из зала (16,5; 6,5) к оперативнику на балконе (12,5; 2,5) идёт по лестнице и встаёт на балкон (пол 16) за ≤ 600 тиков (марш длиннее — шесть ступеней по 3)', tickAt16 >= 0 && tickAt16 <= 600, `пол 16 на тике ${tickAt16}; первые выходы на пол: ${[...first.entries()].map(([f, t]) => `${f}@${t}`).join(', ')}`);
  R.ok('подъём по ступеням по порядку: 3 → 6 → 9 → 12 → 15 → 16 (каждая не раньше предыдущей)', first.has(3) && first.has(6) && first.has(9) && first.has(12) && first.has(15) && (first.get(3) ?? Infinity) <= (first.get(6) ?? Infinity) && (first.get(6) ?? Infinity) <= (first.get(9) ?? Infinity) && (first.get(9) ?? Infinity) <= (first.get(12) ?? Infinity) && (first.get(12) ?? Infinity) <= (first.get(15) ?? Infinity) && (first.get(15) ?? Infinity) <= (first.get(16) ?? Infinity));
}
{
  // Активная кукла у подножия балкона (легальная позиция: круг не заходит под перепад):
  // цель на балконе не видна с подножия (подступёнок выше глаз), путь — по лестнице.
  // Прямой шаг у кромки заперт стеной перепада; счёт смен знака dx — мера дрожи.
  const s = createSimState(11, raid([{ kind: 'puppet', x: 13.5, y: 2.5, insurance: true }]));
  const p = s.players[0];
  p.x = 12.5;
  p.y = 2.5;
  const puppet = s.entities[0];
  puppet.x = 13.35;
  puppet.puppetState = 'active';
  alertByPain(puppet, puppet.ai, s.tick, p.id, p.x, p.y);
  let prev = puppet.x;
  let dir = 0;
  let flips = 0;
  let tickOnBalcony = -1;
  for (let t = 0; t < 600; t++) {
    stepSim(s, []);
    const d = puppet.x - prev;
    if (d !== 0) {
      const sign = d > 0 ? 1 : -1;
      if (dir !== 0 && sign !== dir) flips++;
      dir = sign;
    }
    prev = puppet.x;
    if (tickOnBalcony < 0 && floorUnder(MAP, puppet.x, puppet.y) === 16) tickOnBalcony = s.tick;
  }
  R.ok('активная кукла у подножия балкона за 600 тиков: ≤ 5 смен знака dx — не дрожит; по лестнице поднялась и бьёт оперативника на балконе', flips <= 5 && tickOnBalcony > 0 && p.hp < 100, `смен знака ${flips}, на балконе с тика ${tickOnBalcony}, финал (${puppet.x.toFixed(3)}, ${puppet.y.toFixed(3)}), HP оперативника ${p.hp}`);
}

// ---------- K. Компилятор Секторов высот (Ф3) ----------
R.section('K. Компилятор Секторов высот и валидация карт (Ф3 ADR-0008 п. 3–4; data/raid-map.ts)');
{
  const { createRaidMap, compileHeightSectors, validateRaidData } = m.raidMap;
  const throws = (label, fn, needle) => {
    try {
      fn();
      R.ok(label, false, 'ошибки данных не было');
    } catch (e) {
      R.ok(label, needle === undefined || String(e && e.message).includes(needle), String(e && e.message));
    }
  };
  const rect = (x, y, w, h) => ({ x, y, w, h });

  // Плоский Рейд raid-1 (ADR-0008 п. 20): heightSectors = [] → все клетки (0, 16).
  const raidFlat = createRaidMap();
  R.ok(
    'createRaidMap: heightSectors = [] (плоский Рейд) и слои floorH / ceilH длиной width × height',
    Array.isArray(raidFlat.heightSectors) && raidFlat.heightSectors.length === 0 &&
      raidFlat.map.floorH instanceof Uint8Array && raidFlat.map.ceilH instanceof Uint8Array &&
      raidFlat.map.floorH.length === raidFlat.map.width * raidFlat.map.height &&
      raidFlat.map.ceilH.length === raidFlat.map.width * raidFlat.map.height,
    `${raidFlat.map.width}×${raidFlat.map.height}, секторов ${raidFlat.heightSectors.length}`,
  );
  R.ok(
    'raid-1 плоская: компилятор дал ровно (0, 16) в каждой клетке — кадр, z-буфер и хеш прежние (ADR-0008 п. 10, п. 20)',
    raidFlat.map.floorH.every((v) => v === 0) && raidFlat.map.ceilH.every((v) => v === HEIGHT_UNITS_PER_CELL),
  );

  // ── Развёртка: оба пути компилятора, сектора, стена, конфликты, диапазон.
  const cellsOf = (rows) => rows.flatMap((row) => [...row].map((sign) => (sign === '#' ? 1 : 0)));
  const smallCells = cellsOf(['########', '#..#...#', '#..#...#', '#......#', '##.....#', '########']);
  const noSectors = compileHeightSectors(undefined, smallCells, 8, 6);
  const emptySectors = compileHeightSectors([], smallCells, 8, 6);
  R.ok(
    'оба пути компилятора: heightSectors === undefined (переходный `?`) и [] — одна плоская развёртка',
    noSectors.floorH.every((v) => v === 0) && emptySectors.floorH.every((v) => v === 0) &&
      noSectors.ceilH.every((v) => v === HEIGHT_UNITS_PER_CELL) && emptySectors.ceilH.every((v) => v === HEIGHT_UNITS_PER_CELL),
  );
  const staged = compileHeightSectors(
    [
      { floorH: 6, ceilH: 32, rects: [rect(1, 1, 3, 2)] }, // ступень 6, накрывает и стены (3,1), (3,2)
      { floorH: 16, ceilH: 32, rects: [rect(5, 1, 2, 3)] }, // полка высотой в клетку
    ],
    smallCells,
    8,
    6,
  );
  R.ok(
    'развёртка: клетки секторов получили (6, 32) и (16, 32)',
    staged.floorH[1 * 8 + 1] === 6 && staged.ceilH[1 * 8 + 1] === 32 && staged.floorH[2 * 8 + 5] === 16 && staged.ceilH[2 * 8 + 6] === 32,
  );
  R.ok('клетка вне секторов — базовое (0, 16)', staged.floorH[3 * 8 + 4] === 0 && staged.ceilH[3 * 8 + 4] === HEIGHT_UNITS_PER_CELL);
  R.ok(
    'стена внутри сектора — всегда (0, 16): авторский мусор в стенах не влияет на хеш и кадр (ADR-0008 п. 2)',
    staged.floorH[1 * 8 + 3] === 0 && staged.ceilH[1 * 8 + 3] === HEIGHT_UNITS_PER_CELL && staged.floorH[2 * 8 + 3] === 0 && staged.ceilH[2 * 8 + 3] === HEIGHT_UNITS_PER_CELL,
  );
  throws(
    'конфликт: два сектора с разными высотами спорят за клетку (2,1) — ошибка данных с координатами',
    () => compileHeightSectors([{ floorH: 6, ceilH: 32, rects: [rect(1, 1, 2, 1)] }, { floorH: 12, ceilH: 32, rects: [rect(2, 1, 1, 1)] }], smallCells, 8, 6),
    '(2,1)',
  );
  let identicalOk = false;
  try {
    compileHeightSectors([{ floorH: 6, ceilH: 32, rects: [rect(1, 1, 2, 1)] }, { floorH: 6, ceilH: 32, rects: [rect(2, 1, 1, 1)] }], smallCells, 8, 6);
    identicalOk = true;
  } catch {
    identicalOk = false;
  }
  R.ok('одинаковые высоты двух записей на одной клетке — законны (прецедент перекрытия ZoneRegion)', identicalOk);
  throws('перевёрнутая пара (ceilH ≤ floorH) — ошибка данных', () => compileHeightSectors([{ floorH: 16, ceilH: 16, rects: [rect(1, 1, 1, 1)] }], smallCells, 8, 6), '0 ≤ floorH < ceilH');
  throws('ceilH 256 (вне Uint8) — ошибка данных', () => compileHeightSectors([{ floorH: 0, ceilH: 256, rects: [rect(1, 1, 1, 1)] }], smallCells, 8, 6), '≤ 255');
  throws('floorH −1 — ошибка данных', () => compileHeightSectors([{ floorH: -1, ceilH: 16, rects: [rect(1, 1, 1, 1)] }], smallCells, 8, 6), '0 ≤ floorH');
  throws('дробная высота — ошибка данных: Единицы высоты целые', () => compileHeightSectors([{ floorH: 0.5, ceilH: 16, rects: [rect(1, 1, 1, 1)] }], smallCells, 8, 6), 'целые');
  throws('прямоугольник вне карты — ошибка данных с координатами', () => compileHeightSectors([{ floorH: 0, ceilH: 32, rects: [rect(7, 5, 2, 2)] }], smallCells, 8, 6), 'выходит за карту');
  throws('пустой список прямоугольников — ошибка данных', () => compileHeightSectors([{ floorH: 0, ceilH: 32, rects: [] }], smallCells, 8, 6), 'пуст');

  // ── Валидация validateRaidData на синтетике. Размер привязан к Рейду
  // (RAID_MAP_W × RAID_MAP_H): геометрия читается из cells, знаки дверей — из
  // rows. Дубли [К] (STEP_UNITS 6, CLEARANCE_MIN 16) пришиты поведением ниже:
  // полоса пола 6 проходима, 7 — нет, потолок с просветом 12 — нет (иначе
  // проверки «недостижимо»/«ошибки нет» разъехались бы с [К] ВЫ-1/ВЫ-3).
  const GRID = raidFlat.map.width;
  const perimeter = () => {
    const cells = new Array(GRID * GRID).fill(0);
    for (let i = 0; i < GRID; i++) {
      cells[i] = 1;
      cells[(GRID - 1) * GRID + i] = 1;
      cells[i * GRID] = 1;
      cells[i * GRID + GRID - 1] = 1;
    }
    return cells;
  };
  const rowsOf = (doors) =>
    Array.from({ length: GRID }, (_, y) =>
      Array.from({ length: GRID }, (_, x) => (doors.some((d) => d.x === x && d.y === y) ? 'd' : '.')).join(''),
    );
  const squad = (x0, y0) => [
    { x: x0, y: y0, angle: 0 },
    { x: x0 + 1, y: y0, angle: 0 },
    { x: x0, y: y0 + 1, angle: 0 },
    { x: x0 + 1, y: y0 + 1, angle: 0 },
    { x: x0 + 2, y: y0, angle: 0 },
  ];
  const zonesA = [{ zone: 'A', rects: [rect(1, 1, GRID - 2, GRID - 2)] }];
  const run = (cells, { doors = [], spawns = [], evac = { x: 2.5, y: 2.5 }, playerSpawns = squad(1.5, 1.5), zones = zonesA, sectors = [] } = {}, rows) =>
    validateRaidData(rows ?? rowsOf(doors), cells, doors, spawns, evac, playerSpawns, zones, sectors);

  const flatLayer = run(perimeter());
  R.ok(
    'валидация плоской синтетики проходит и возвращает слой высот (стены, двери, просветы, BFS)',
    flatLayer.floorH.length === GRID * GRID && flatLayer.ceilH.every((v) => v === HEIGHT_UNITS_PER_CELL),
  );
  const step3Layer = run(perimeter(), {
    sectors: [{ floorH: 3, ceilH: 32, rects: [rect(3, 1, 2, GRID - 2)] }],
    spawns: [{ kind: 'raider', x: 4.5, y: 1.5 }, { kind: 'soldier', x: 6.5, y: 1.5 }],
  });
  R.ok(
    'ступень 3 ([К] ВЫ-1): BFS ведёт через полосу пола 3 — спавны по обе стороны достижимы, слой выдан',
    step3Layer.floorH[1 * GRID + 3] === 3 && step3Layer.ceilH[1 * GRID + 3] === 32,
  );
  throws(
    'перепад 6 — стена (правило «6 → 3+3», SUMWOLF-313): спавн за полосой пола 6 недостижим (BFS со Ступенью), ошибка с координатами',
    () => run(perimeter(), { sectors: [{ floorH: 6, ceilH: 32, rects: [rect(6, 1, 2, GRID - 2)] }], spawns: [{ kind: 'raider', x: 9.5, y: 1.5 }] }),
    '(9.5, 1.5)',
  );
  throws(
    'перепад 7 — стена: спавн за полосой пола 7 недостижим (BFS со Ступенью), ошибка с координатами',
    () => run(perimeter(), { sectors: [{ floorH: 7, ceilH: 32, rects: [rect(6, 1, 2, GRID - 2)] }], spawns: [{ kind: 'raider', x: 9.5, y: 1.5 }] }),
    '(9.5, 1.5)',
  );
  throws(
    'низкий потолок (просвет 12 < 16) — барьер: предмет за полосой недостижим',
    () => run(perimeter(), { sectors: [{ floorH: 0, ceilH: 12, rects: [rect(10, 1, 2, GRID - 2)] }], spawns: [{ kind: 'item', x: 13.5, y: 1.5, spriteKey: 'item:medkit' }] }),
    'недостижима',
  );
  throws(
    'предмет в клетке с просветом 12 — ошибка данных с координатами (просвет проверяется у клеток, куда тело входит целиком)',
    () => run(perimeter(), { sectors: [{ floorH: 0, ceilH: 12, rects: [rect(10, 1, 2, 1)] }], spawns: [{ kind: 'item', x: 10.5, y: 1.5, spriteKey: 'item:ammo' }] }),
    '12 < 16',
  );
  throws(
    'Точка эвакуации за барьером пола 7 — недостижима',
    () => run(perimeter(), { sectors: [{ floorH: 7, ceilH: 32, rects: [rect(6, 1, 2, GRID - 2)] }], evac: { x: 9.5, y: 2.5 } }),
    'Точка эвакуации',
  );
  throws(
    'Точка входа отряда за барьером — недостижима (отряд не запирается)',
    () =>
      run(perimeter(), {
        sectors: [{ floorH: 7, ceilH: 32, rects: [rect(6, 1, 2, GRID - 2)] }],
        playerSpawns: [...squad(1.5, 1.5).slice(0, 4), { x: 9.5, y: 1.5, angle: 0 }],
      }),
    'Точка входа отряда 4',
  );
  throws(
    'конфликт секторов через validateRaidData — та же ошибка данных с координатами',
    () => run(perimeter(), { sectors: [{ floorH: 0, ceilH: 32, rects: [rect(2, 2, 2, 2)] }, { floorH: 6, ceilH: 32, rects: [rect(3, 3, 1, 1)] }] }),
    '(3,3)',
  );
  let windowOk = false;
  try {
    run(perimeter(), { sectors: [{ floorH: 7, ceilH: 14, rects: [rect(14, 8, 1, 1)] }] });
    windowOk = true;
  } catch {
    windowOk = false;
  }
  R.ok('окно (7, 14) — законные данные: просвет и перепад — условия ПРОХОДИМОСТИ, а не допустимости (ADR-0008 п. 4, п. 18)', windowOk);
  let balconyOk = false;
  try {
    run(perimeter(), { sectors: [{ floorH: 16, ceilH: 32, rects: [rect(20, 20, 4, 4)] }] });
    balconyOk = true;
  } catch {
    balconyOk = false;
  }
  R.ok('балкон (пол 16, потолок 32) без спавнов — законные данные: подъём 16 > STEP делает его стеной', balconyOk);

  // ── Рампы (ADR-0011 §А.3, SUMWOLF-314-Ф2): развёртка HeightSector.ramp →
  // RampDef + rampId; [К] РАМП-1 крутизна, РАМП-2 стыки, одна рампа на клетку,
  // рампа не на стене, вне Ауры огня, BFS через рампу без порога. Дубли [К]
  // RAMPS (RAMP_* в raid-map.ts) держит поведением ниже (прецедент STEP_UNITS):
  // полоса-рампа 3 ед/кл проходима насквозь, 4 ед/кл и стык-разрыв 4 — отказы.
  const rampLayer = run(perimeter(), {
    sectors: [{ floorH: 12, ceilH: 32, ramp: { axis: 'y', to: 0 }, rects: [rect(14, 1, 1, 4)] }],
    spawns: [{ kind: 'raider', x: 14.5, y: 1.5 }],
  });
  R.ok(
    'рампа 3 ед/кл: BFS ведёт через неё насквозь (спавн у её верха достижим от Точки входа), слой несёт ramps + rampId, байты — «от» клетки 12, 9, 6, 3',
    rampLayer.ramps?.length === 1 && rampLayer.rampId instanceof Uint8Array &&
      rampLayer.rampId[1 * GRID + 14] === 1 && rampLayer.rampId[4 * GRID + 14] === 1 && rampLayer.rampId[2 * GRID + 15] === 0 &&
      [12, 9, 6, 3].every((v, k) => rampLayer.floorH[(1 + k) * GRID + 14] === v),
    `рамп ${rampLayer.ramps?.length}, rampId(14,1) = ${rampLayer.rampId?.[1 * GRID + 14]}`,
  );
  throws(
    '[К] РАМП-1: рампа с подъёмом 8 на 2 кл (4 ед/кл) — круче ВЫ-1, ошибка данных',
    () => run(perimeter(), { sectors: [{ floorH: 8, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(14, 1, 2, 1)] }] }),
    'круче [К] РАМП-1',
  );
  throws(
    'пересечение рамп: две рампы спорят за клетку (15,1) — одна рампа на клетку, ошибка данных',
    () =>
      run(perimeter(), {
        sectors: [
          { floorH: 6, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(14, 1, 2, 1)] },
          { floorH: 6, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(15, 1, 2, 1)] },
        ],
      }),
    'одна рампа на клетку',
  );
  throws(
    'рампа на клетке стены (14,0) — ошибка данных: рампа непрерывная поверхность пола',
    () => run(perimeter(), { sectors: [{ floorH: 6, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(14, 0, 2, 1)] }] }),
    'рампа накрывает стену',
  );
  throws(
    '[К] РАМП-2: торец рампы 6 против плоской клетки 0 — разрыв 6 больше Ступени (обрыв, не стык)',
    () => run(perimeter(), { sectors: [{ floorH: 6, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(14, 1, 2, 1)] }] }),
    'РАМП-2',
  );
  throws(
    'рампа в Ауре огня (клетка (14,1) в 2 кл от очага (12,1), радиус 2) — рампы вне Ауры огня (ADR-0011 §Г)',
    () =>
      validateRaidData(
        rowsOf([]),
        perimeter(),
        [],
        [],
        { x: 2.5, y: 2.5 },
        squad(1.5, 1.5),
        zonesA,
        [{ floorH: 6, ceilH: 32, ramp: { axis: 'x', to: 0 }, rects: [rect(14, 1, 2, 1)] }],
        { width: GRID, height: GRID, passTiers: {}, fireRects: [rect(12, 1, 1, 1)] },
      ),
    'Ауре огня',
  );
  throws(
    'предмет на балконе без лестницы — недостижим (подъём 16 > STEP)',
    () => run(perimeter(), { sectors: [{ floorH: 16, ceilH: 32, rects: [rect(20, 20, 4, 4)] }], spawns: [{ kind: 'item', x: 21.5, y: 21.5, spriteKey: 'item:medkit' }] }),
    'Спавн предмета',
  );

  // ── Двери: плоские по валидации Ф3 — пол и потолок клетки двери равны всем
  // открытым соседям; проём не ниже роста тела.
  const door = { x: 18, y: 11, axis: 'x', texture: 1, lockTier: 0 };
  const doorMap = () => {
    const cells = perimeter();
    cells[10 * GRID + 18] = 1; // косяки двери (axis 'x': стены по (x, y ± 1))
    cells[12 * GRID + 18] = 1;
    return cells;
  };
  const splitMap = () => {
    const cells = perimeter();
    for (let y = 1; y < GRID - 1; y++) cells[y * GRID + 18] = 1;
    cells[11 * GRID + 18] = 0; // проём — единственная связь половин
    return cells;
  };
  const flatDoor = run(doorMap(), { doors: [door] });
  R.ok('дверь на плоской карте: клетка (0, 16) равна обоим открытым соседям — валидация проходит', flatDoor.floorH.length === GRID * GRID);
  const platform = run(doorMap(), {
    doors: [door],
    sectors: [{ floorH: 3, ceilH: 32, rects: [rect(17, 11, 5, 1)] }],
    spawns: [{ kind: 'raider', x: 20.5, y: 11.5 }],
  });
  R.ok(
    'дверь на ступенчатой платформе: клетка двери и оба створа с одинаковыми (3, 32) — законна, спавн за ней достижим',
    platform.floorH[11 * GRID + 18] === 3,
  );
  throws(
    'дверь не равна открытому соседу (пол двери 6, створ 0) — ошибка с координатами соседа',
    () => run(doorMap(), { doors: [door], sectors: [{ floorH: 6, ceilH: 32, rects: [rect(18, 11, 4, 1)] }] }),
    '(17,11)',
  );
  throws(
    'дверь в клетке с просветом 12 — проём ниже роста тела',
    () => run(doorMap(), { doors: [door], sectors: [{ floorH: 0, ceilH: 12, rects: [rect(18, 11, 1, 1)] }] }),
    'не пройти',
  );
  const through = run(splitMap(), {
    doors: [door],
    spawns: [{ kind: 'raider', x: 21.5, y: 11.5 }, { kind: 'item', x: 25.5, y: 15.5, spriteKey: 'item:ammo' }],
  });
  R.ok(
    'двери в графе данных ОТКРЫТЫ (USE, ключи-пропуска на карте — Э-5): спавны за запертой дверью достижимы',
    through.floorH.length === GRID * GRID,
  );

  // ── Плоская регресс raid-1 (приёмка Ф3): карта с компилированными слоями и
  // карта без слоёв — одна симуляция, одинаковые хеши и снапшоты.
  const raidNoLayers = { ...raidFlat, map: { width: raidFlat.map.width, height: raidFlat.map.height, cells: raidFlat.map.cells, zones: raidFlat.map.zones } };
  const runRaid = (raidData) => {
    const sim = new m.sim.Sim(20261125, raidData, 'assault');
    const hashes = [];
    let snap = null;
    for (let t = 0; t < 600; t++) {
      sim.apply({ kind: 'move', dir: t % 120 < 60 ? 1 : 3 });
      if (t % 150 === 0) sim.apply({ kind: 'angleDelta', delta: Math.PI / 12 });
      sim.update(TICK_MS);
      if ((t + 1) % 60 === 0) hashes.push(sim.stateHash());
      if (t === 599) snap = sim.getSnapshot();
    }
    return { hashes, snap };
  };
  const withLayers = runRaid(raidFlat);
  const noLayers = runRaid(raidNoLayers);
  const same = withLayers.hashes.filter((h, i) => h === noLayers.hashes[i]).length;
  R.ok(
    'raid-1 плоская регресс: Sim на карте с компилированными слоями и без слоёв — одинаковые хеши на 10 контрольных тиках (600 тиков)',
    same === 10 && withLayers.hashes.length === 10,
    `${same}/10`,
  );
  const strip = (snap) => ({ ...snap, map: { width: snap.map.width, height: snap.map.height, cells: snap.map.cells, zones: snap.map.zones } });
  R.ok(
    'снапшоты raid-1 побайтно равны вне новых слоёв карты: flat-массивы (0, 16) ≡ отсутствие слоёв (ADR-0008 п. 10)',
    JSON.stringify(strip(withLayers.snap)) === JSON.stringify(strip(noLayers.snap)) &&
      withLayers.snap.map.floorH instanceof Uint8Array,
  );

  // ── Карта R1 «Краковский пузырь — база Искр» (content, SUMWOLF-267): первая
  // карта с высотами. Валидация Ф3 на авторских данных (выше — на синтетике)
  // и пины [К] §7Б: R1-ПЛ (сетка и состав), R1-Т-3 (маршрут), R1-ЗМ (замки),
  // R1-ВЫС (высоты пинов). Дубли [К] здесь: STEP 3 (ВЫ-1, SUMWOLF-313),
  // CLEAR 16 (ВЫ-3) — пришиты секцией A этого смоука.
  const r1 = m.krakowMap.createKrakowRaidMap();
  const { RAID_MAPS } = m.raids;
  const RW = r1.map.width, RH = r1.map.height;
  const r1Pair = (x, y) => `${r1.map.floorH[y * RW + x]},${r1.map.ceilH[y * RW + x]}`;
  let r1Free = 0, r1FlatLeft = 0;
  for (let i = 0; i < RW * RH; i++) {
    if (r1.map.cells[i] !== 0) continue;
    r1Free++;
    if (r1.map.floorH[i] === 0 && r1.map.ceilH[i] === HEIGHT_UNITS_PER_CELL) r1FlatLeft++;
  }
  R.ok(
    'R1-ПЛ/R1-ВЫС: createKrakowRaidMap проходит валидацию Ф3 (плоские двери, просветы, BFS со Ступенью по интервалам рамп) — 40×40, 960 свободных, ни одной клетки со старым плоским (0, 16); 25 секторов высот (24 + плечо галереи (20,7), SUMWOLF-313-Ф) и 4 рампы (SUMWOLF-314-Ф2: компилятор разворачивает HeightSector.ramp в ramps + rampId)',
    RW === 40 && RH === 40 && r1.heightSectors.length === 25 && r1.map.ramps?.length === 4 && r1.map.rampId instanceof Uint8Array && r1Free === 960 && r1FlatLeft === 0,
    `${RW}×${RH}, свободных ${r1Free}, плоских остатков ${r1FlatLeft}, секторов ${r1.heightSectors.length}, рамп ${r1.map.ramps?.length}`,
  );
  R.ok(
    'R1-ВЫС (SUMWOLF-313/314, ступени 3 + рампы 3 ед/кл): высоты пинов — балкон (7,5) и галерея штаба (36,24) (16, 32); настил-галерея (25,3) и галерея вышки (19,5) (16, 48); кран-балка (27,17) (24, 48); площадка вышки (19,2) (32, 48), ступень поворота (20,3) (27, 48); первые ступени — балкон (8,9) (3, 32), кран-балка рампа (25,20) «от» 3 (3, 48), рампа площадки (21,5) «от» 21 (21, 48); насыпь (34,16) (6, 48), её кромка (34,14) (3, 48); парапет (32,16) (7, 22) — просвет 15 < 16, непроходим по построению; улица (10,8) (0, 48)',
    r1Pair(7, 5) === '16,32' && r1Pair(36, 24) === '16,32' && r1Pair(25, 3) === '16,48' && r1Pair(19, 5) === '16,48' &&
      r1Pair(27, 17) === '24,48' && r1Pair(19, 2) === '32,48' && r1Pair(20, 3) === '27,48' &&
      r1Pair(8, 9) === '3,32' && r1Pair(25, 20) === '3,48' && r1Pair(21, 5) === '21,48' &&
      r1Pair(34, 16) === '6,48' && r1Pair(34, 14) === '3,48' && r1Pair(32, 16) === '7,22' && r1Pair(10, 8) === '0,48',
    `балкон ${r1Pair(7, 5)}, настил ${r1Pair(25, 3)}, кран-балка ${r1Pair(27, 17)}, площадка ${r1Pair(19, 2)}, ступень ${r1Pair(20, 3)}, насыпь ${r1Pair(34, 16)}/${r1Pair(34, 14)}, парапет ${r1Pair(32, 16)}`,
  );
  // R1-РАМПЫ (SUMWOLF-314-Ф2): компилятор развернул HeightSector.ramp в
  // ramps + rampId; крутизна ровно [К] РАМП-1 (3 = ВЫ-1); пол рампы непрерывен
  // (floorHeightAt — дробные Единицы), интервал клетки рампы — floorLow/High.
  {
    const ramps = r1.map.ramps;
    const rectOf = (x, y, w, h) => ramps.some((r) => r.x === x && r.y === y && r.w === w && r.h === h);
    R.ok(
      'R1-РАМПЫ: 4 рампы — марш площадки (21,2 1×9) 30→3, галерея вышки (19,6 1×5) 16→1, настил ряда (23,2 1×5) 16→1, кран-балка (25,20 5×1) 3→18; все осевые, крутизна ровно 3 ед/кл = ВЫ-1 (РАМП-1)',
      ramps.length === 4 &&
        rectOf(21, 2, 1, 9) && rectOf(19, 6, 1, 5) && rectOf(23, 2, 1, 5) && rectOf(25, 20, 5, 1) &&
        ramps.every((r) => Math.abs(r.to - r.from) === 3 * (r.axis === 'x' ? r.w : r.h)) &&
        ramps.every((r) => r.axis === 'x' || r.axis === 'y'),
      ramps.map((r) => `${r.axis} (${r.x},${r.y} ${r.w}×${r.h}) ${r.from}→${r.to}`).join('; '),
    );
    const r1Id = (x, y) => r1.map.rampId[y * RW + x];
    R.ok(
      'R1-РАМПЫ: пол рампы непрерывен — центр нижней клетки марша площадки (21.5; 10.5) = 4.5 ед (30 − 27·8.5/9); интервал клетки (21,10) — [3, 6]; байт floorH рамповой клетки — «от» (6); настил (25,3) — плоская клетка (rampId 0)',
      Math.abs(floorHeightAt(r1.map, 21.5, 10.5) - 4.5) < 1e-9 &&
        floorLowAt(r1.map, 21, 10) === 3 && floorHighAt(r1.map, 21, 10) === 6 && r1.map.floorH[10 * RW + 21] === 6 &&
        r1Id(21, 5) !== 0 && r1Id(25, 3) === 0,
      `пол ${floorHeightAt(r1.map, 21.5, 10.5)}, интервал [${floorLowAt(r1.map, 21, 10)}, ${floorHighAt(r1.map, 21, 10)}], rampId (21,5) = ${r1Id(21, 5)}`,
    );
  }
  const r1Kind = {};
  let r1Items = 0;
  for (const s of r1.spawns) {
    if (s.kind === 'item') r1Items++;
    else r1Kind[s.kind] = (r1Kind[s.kind] ?? 0) + 1;
  }
  R.ok(
    'R1-ПЛ: 40 рядовых и Проповедник (SUMWOLF-302) — 30 Искр (raider: 18 постов + 10 охраны логова + 2 канцелярии), 10 элитных Искр (soldier, броня Доминиона: 9 постов + «старейшина» зал-2), босс preacher; кукол на R1 нет; плотность 960 / 40 = 24,0 (рамка 20–25)',
    r1Kind.raider === 30 && r1Kind.soldier === 10 && r1Kind.preacher === 1 && r1Kind.puppet === undefined && r1Kind.puppeteer === undefined && Math.abs(r1Free / 40 - 24) < 1e-9,
    `рейдеры ${r1Kind.raider}, солдаты ${r1Kind.soldier}, Проповедник ${r1Kind.preacher}, куклы ${r1Kind.puppet ?? 0}; плотность ${(r1Free / 40).toFixed(1)}`,
  );
  // R1-Т-3: маршрут с обоими секретами (вейпоинты рига game-designer
  // tmp/gd-r1/r1-skeleton.mjs), BFS со Ступенью, двери открыты. [К]: 200 кл =
  // 74,1 с = 10,3 % Таймера «Глубины» ≤ 15 % (SUMWOLF-313: лестницы длиннее —
  // ступени по 3); крюк на кран-балку +32 кл.
  const r1Tier = (x, y) => r1.doors.find((d) => d.x === x && d.y === y)?.lockTier ?? 0;
  // как isPassableCell (world.ts, ADR-0011 §Б.2): стена, клетка огня,
  // просвет < 16 и перепад > Ступени (3) — непроходимы для тела; пол клетки —
  // ИНТЕРВАЛОМ (рампа: подъём от floorLow, строгий спуск до floorHigh), пол
  // тела — floorLow текущей клетки (как build() в path.ts)
  const r1Standable = (x, y) => x >= 0 && y >= 0 && x < RW && y < RH && r1.map.cells[y * RW + x] === 0 &&
    r1.map.fire?.[y * RW + x] !== 1 &&
    r1.map.ceilH[y * RW + x] - floorHighAt(r1.map, x, y) >= 16;
  const r1Bfs = (sx, sy, tier) => {
    const dist = new Int32Array(RW * RH).fill(-1);
    const q = [sy * RW + sx];
    dist[q[0]] = 0;
    while (q.length) {
      const i = q.shift();
      const x = i % RW, y = (i - x) / RW;
      const f = floorLowAt(r1.map, x, y);
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const n = ny * RW + nx;
        if (dist[n] >= 0 || !r1Standable(nx, ny) || r1Tier(nx, ny) > tier) continue;
        if (floorLowAt(r1.map, nx, ny) - f > HEIGHTS.stepHeightUnits || f - floorHighAt(r1.map, nx, ny) > HEIGHTS.stepHeightUnits) continue;
        dist[n] = dist[i] + 1;
        q.push(n);
      }
    }
    return dist;
  };
  const RP = {
    spawn: [5, 35], evac: [5, 37], fortGate: [9, 34], p1: [4, 22], gate1: [18, 12], towerDoor: [20, 11],
    towerTop: [19, 2], hangarDoor: [23, 15], beam: [27, 17], p2: [28, 20], yard: [31, 15], lairDoor: [34, 23],
    lairGal: [36, 24], boss: [36, 31], lairExit: [34, 33], depotExit: [25, 33], office: [28, 31],
  };
  const r1Leg = (a, b) => r1Bfs(a[0], a[1], 2)[b[1] * RW + b[0]];
  const r1Route = ['spawn', 'fortGate', 'p1', 'gate1', 'towerDoor', 'towerTop', 'towerDoor', 'hangarDoor', 'p2', 'hangarDoor', 'yard', 'lairDoor', 'lairGal', 'boss', 'lairExit', 'depotExit', 'office', 'depotExit', 'fortGate', 'evac'];
  let r1Cells = 0;
  for (let i = 0; i < r1Route.length - 1; i++) r1Cells += r1Leg(RP[r1Route[i]], RP[r1Route[i + 1]]);
  const r1Beam = 2 * r1Leg(RP.hangarDoor, RP.beam);
  const r1MoveSec = r1Cells / 2.7; // самый медленный класс — Воин Ордена 2,7 кл/с ([К] И-3)
  R.ok(
    'R1-Т-3: маршрут с обоими секретами — 200 кл = 74,1 с = 10,3 % Таймера «Глубины» (≤ 15 %); крюк на кран-балку +32 кл',
    r1Cells === 200 && r1Beam === 32 && r1MoveSec / 720 <= 0.15,
    `${r1Cells} кл, ${r1MoveSec.toFixed(1)} с = ${((100 * r1MoveSec) / 720).toFixed(1)} %; крюк +${r1Beam} кл`,
  );
  const r1Full = r1Bfs(5, 35, 2), r1D0 = r1Bfs(5, 35, 0), r1D1 = r1Bfs(5, 35, 1);
  const r1Reach = (d, p) => d[p[1] * RW + p[0]] >= 0;
  R.ok(
    'R1-ЗМ: пропуск 1 (дом 5) — без замков; двор и склад топлива — нет без яруса 1, да с ним; штаб (логово) — нет с ярусом 1, да с ярусом 2; каждый выход на дорогу несёт замок своего крыла ((25,33) — 1, (34,33) — 2); Точка эвакуации достижима',
    r1Reach(r1D0, RP.p1) && !r1Reach(r1D0, RP.yard) && r1Reach(r1D1, RP.yard) && !r1Reach(r1D0, RP.depotExit) &&
      !r1Reach(r1D1, RP.boss) && r1Reach(r1Full, RP.boss) && r1Reach(r1Full, RP.evac) &&
      r1.doors.find((d) => d.x === 25 && d.y === 33)?.lockTier === 1 && r1.doors.find((d) => d.x === 34 && d.y === 33)?.lockTier === 2,
    'замки: 2 яруса, 5 запертых дверей из 13',
  );
  const r1ZoneOf = new Int8Array(RW * RH).fill(-1);
  r1.map.zones.forEach((region, zi) => {
    for (const rect of region.rects) {
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) r1ZoneOf[y * RW + x] = zi;
      }
    }
  });
  let r1Unzoned = 0, r1Reachable = 0;
  for (let y = 0; y < RH; y++) {
    for (let x = 0; x < RW; x++) {
      const i = y * RW + x;
      if (r1.map.cells[i] !== 0) continue;
      if (r1Full[i] >= 0) r1Reachable++;
      if (r1ZoneOf[i] < 0 && !r1.doors.some((d) => d.x === x && d.y === y)) r1Unzoned++;
    }
  }
  R.ok(
    'R1-зоны: каждая свободная клетка, кроме 13 клеток дверей, в регионе зоны (буквы D/E/F — словарь сожжённого города, DESIGN §2.5.1, SUMWOLF-269); достижимо 934 из 960 — 7 клеток парапета и 19 клеток огня непроходимы для тел по построению ([К] §7Б.2/§7Б.4)',
    r1Unzoned === 0 && r1Reachable === 934,
    `вне зон ${r1Unzoned}, достижимо ${r1Reachable} из ${r1Free}`,
  );
  // SUMWOLF-269: словари зон разделены по картам реестра — R1 целиком в D/E/F, raid-1 в A/B/C.
  const r1Letters = r1.map.zones.map((region) => region.zone).join('');
  const r1ZoneCells = {};
  for (let i = 0; i < RW * RH; i++) {
    if (r1.map.cells[i] !== 0 || r1ZoneOf[i] < 0) continue;
    const letter = r1.map.zones[r1ZoneOf[i]].zone;
    r1ZoneCells[letter] = (r1ZoneCells[letter] ?? 0) + 1;
  }
  R.ok(
    'R1-зоны-2: регионы R1 — ровно D, E, F (по порядку), свободных клеток D 472 / E 276 / F 202 — букв A/B/C на карте нет; raid-1 — ровно A, B, C',
    r1Letters === 'DEF' && r1ZoneCells.D === 472 && r1ZoneCells.E === 276 && r1ZoneCells.F === 202 && raidFlat.map.zones.map((region) => region.zone).join('') === 'ABC',
    `${r1Letters}: ${JSON.stringify(r1ZoneCells)}; raid-1 ${raidFlat.map.zones.map((region) => region.zone).join('')}`,
  );
  R.ok(
    'R1-Э: все спавны достижимы от Точки входа (валидация Ф3), предметов 45 — аптечек 9, ящиков 28 (план §7Б.3: 13 по крыльям + 1 в секрете 1 = 14, плюс 14 маршрутных дропов SUMWOLF-176), стволов 5, пропусков 2',
    r1Items === 45 &&
      r1.spawns.filter((s) => s.kind === 'item' && s.itemId === 'medkit').length === 9 &&
      r1.spawns.filter((s) => s.kind === 'item' && s.itemId === 'ammoCrate').length === 28 &&
      r1.spawns.filter((s) => s.kind === 'item' && s.itemId === 'ammoCrate' && Math.floor(s.y) === 35).length === 5 &&
      ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => r1.spawns.some((s) => s.itemId === w)) &&
      r1.spawns.filter((s) => s.itemId === 'pass').length === 2,
    `аптечек ${r1.spawns.filter((s) => s.itemId === 'medkit').length}, ящиков ${r1.spawns.filter((s) => s.itemId === 'ammoCrate').length}, стволов 5, пропусков 2`,
  );
  let r1FireOnes = 0;
  for (let i = 0; i < RW * RH; i++) if (r1.map.fire?.[i] === 1) r1FireOnes++;
  R.ok(
    'R1-огонь ([К] §7Б.4): слой fire — 19 клеток в 8 очагах (перечень KRAKOW_FIRE_RECTS), в клетках очагов ни спавна и ни двери (валидация отвергает); fireSectors — авторская форма в данных, fireAura данных НЕ выдаёт (его строит sim); raid-1 — без слоя',
    r1FireOnes === 19 && r1.map.fire?.[10 * RW + 4] === 1 && r1.map.fire?.[17 * RW + 35] === 1 && r1.map.fire?.[6 * RW + 34] === 1 &&
      r1.map.fireAura === undefined && r1.fireSectors?.length === 8 && raidFlat.map.fire === undefined,
    `клеток огня ${r1FireOnes}, очагов ${r1.fireSectors?.length}`,
  );
  // R1-ХЕШ (SUMWOLF-360): тихий прогон Рейда R1 — сид 20261209, класс Разведчик
  // (scout), 3600 тиков = 60 с при 60 Гц, без команд. Пин держит хеш состояния
  // на выходе прогона: 77e74acd (хеш R1 изменён общим фикс-ом коллизии
  // locksOnNewFloor 363 — было 44f1bdb6; данные R1 не менялись; ратифицирует
  // владелец). Менять литерал хеша вправе только задача с прогоном на
  // двух деревьях (прецедент: tmp/arch-360/hash-cmp.mjs).
  const r1Run = (() => {
    const s = createSimState(20261209, m.krakowMap.createKrakowRaidMap(), 'scout');
    for (let t = 0; t < 3600; t++) stepSim(s, []);
    return { hash: stateHashOf(s), tick: s.tick, outcome: s.outcome ?? null };
  })();
  R.ok(
    'R1-ХЕШ: тихий прогон R1 (сид 20261209, Разведчик, 3600 тиков = 60 с) — хеш состояния 77e74acd (хеш R1 изменён общим фикс-ом коллизии locksOnNewFloor 363 — данные R1 не менялись; ратифицирует владелец)',
    r1Run.hash === '77e74acd' && r1Run.tick === 3600 && r1Run.outcome === null,
    `${r1Run.hash}, тик ${r1Run.tick}, исход ${r1Run.outcome}`,
  );
  R.ok(
    'реестр RAID_MAPS (SUMWOLF-160, data-сторона; ADR-0009 п. А — фабрики ленивые; SUMWOLF-342 — R3/R4 в реестре; SUMWOLF-360 — R8/R9 «в конец»): шесть Рейдов — raid-1, «krakow-bubble», R3 «sumwolf-raid-3», R4 «sumwolf-raid-4», R8 «sumwolf-raid-8», R9 «sumwolf-raid-9»; ленивая фабрика каждой записи собирает данные своей фабрики: R1 — createKrakowRaidMap, raid-1 — createRaidMap, R3 — createHighlandRaidMap, R4 — createUralRaidMap, R8 — createCorsairShipRaidMap, R9 — createHiroshimaRaidMap',
    Object.keys(RAID_MAPS).length === 6 &&
      Object.keys(RAID_MAPS).join(',') === 'sumwolf-raid-1,krakow-bubble,sumwolf-raid-3,sumwolf-raid-4,sumwolf-raid-8,sumwolf-raid-9' &&
      JSON.stringify(await RAID_MAPS['krakow-bubble']()) === JSON.stringify(m.krakowMap.createKrakowRaidMap()) &&
      JSON.stringify(await RAID_MAPS['sumwolf-raid-1']()) === JSON.stringify(m.raidMap.createRaidMap()) &&
      JSON.stringify(await RAID_MAPS['sumwolf-raid-3']()) === JSON.stringify(m.highlandMap.createHighlandRaidMap()) &&
      JSON.stringify(await RAID_MAPS['sumwolf-raid-4']()) === JSON.stringify(m.uralMap.createUralRaidMap()) &&
      JSON.stringify(await RAID_MAPS['sumwolf-raid-8']()) === JSON.stringify(m.corsairMap.createCorsairShipRaidMap()) &&
      JSON.stringify(await RAID_MAPS['sumwolf-raid-9']()) === JSON.stringify(m.hiroshimaMap.createHiroshimaRaidMap()),
    Object.keys(RAID_MAPS).join(', '),
  );
}

const ok = R.finish();
process.exit(ok ? 0 : 1);
