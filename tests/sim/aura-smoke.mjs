/**
 * Смоук АУРЫ ОГНЯ (SUMWOLF-267; спека баланса §7Б.4, [К] FIRE). Запуск:
 *   node tests/sim/aura-smoke.mjs
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-aura/aura-smoke), проверки — в node,
 * тот же приём, что heights-smoke. Мир — фикстуры, собранные руками: MapSnapshot
 * со слоем fire (карта 20×9: арена x=4..18, «карман» оперативника за простенком
 * x=3 — чтобы враг шёл к ИЗВЕСТНОЙ позиции, не видя цели; очаг x=7..9, y=3).
 *
 * Блоки:
 *  A. [К] FIRE и слои: числа спеки; производный fireAura (очаг 1×1 → 13 клеток,
 *     ромб r = 2); withFireAura — без огня та же карта, с огнём новый объект;
 *     fireAura без fire — ошибка данных; createSimState строит слой сам;
 *     спавн с spark не на том виде — ошибка; fireAttackDamage — порядок урона.
 *  B. Клетка огня: непроходима для тел (isPassableCell, isFree, slide,
 *     isWalkableLine, граф пути в обход, шаг оперативника), прозрачна для лучей
 *     (lineClear, rayHitCell, cellOpaqueAt, взгляд врага); спавны на огне —
 *     ошибка старта.
 *  C. Правило ИИ: Искра в Ауре — скорость ×1,25, ближний урон ×1,30 (13),
 *     реакция ×0,5 (15 / 18 тиков); Искра вне Ауры, обычный рейдер у огня,
 *     кукла и Кукловод — обычные показатели; дальний урон не растёт;
 *     композиция с Аурой Храмовника.
 *  D. Хеш: отсутствие слоя ≡ слой без огня (ноль байт), огонь и fireAura меняют
 *     хеш — ПЛОСКАЯ РЕГРЕСС: 15 эталонов (хеш + sha256 снапшота); слои огня
 *     вошли под state/2 без бампа (SUMWOLF-267, эталоны develop 86db5b7),
 *     канал fx — под state/3 с бампом (SUMWOLF-308: поток байт хеша прежний,
 *     изменила только строка тега; в JSON снапшота — постоянный пустой
 *     fx:[], sha256 пересняты); Наклон взгляда — под тем же state/3 без бампа
 *     (SUMWOLF-300, ADR-0010 §Г: pitch 0 — ноль байт, хеши 308 бит в бит,
 *     sha256 снапшота пересняты — обязательное pitch:0); пересъём — `--golden`.
 *  E. Детерминизм на огненной сцене: два прогона + minify-бандл — одинаковые
 *     хеши; другой сид — другой хеш; тело никого не входит в клетку огня.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter, sha } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-aura', 'aura-smoke');
const OUT_MIN = resolve(ROOT, 'tmp', 'sim-aura', 'aura-smoke-min');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  collision: 'src/sim/collision.ts',
  rays: 'src/sim/rays.ts',
  path: 'src/sim/path.ts',
  world: 'src/sim/world.ts',
  combat: 'src/sim/combat.ts',
  hash: 'src/sim/hash.ts',
  player: 'src/sim/player.ts',
  ai: 'src/sim/ai.ts',
  abilities: 'src/sim/abilities.ts',
  entities: 'src/sim/entities.ts',
  fire: 'src/sim/fire.ts',
  stats: 'src/sim/data/stats.ts',
  raidMap: 'src/sim/data/raid-map.ts',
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

const R = makeReporter('СМОУК АУРЫ ОГНЯ SUMWOLF-267 (спека §7Б.4, [К] FIRE)');
const m = await bundle(OUT, false, ENTRIES);
const { stepSim, Sim, TICK_MS } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { isFree, isWalkableLine, slide, MOVED_NONE, BODY_RADIUS } = m.collision;
const { lineClear, rayHitCell, rayDistance, cellOpaqueAt } = m.rays;
const { PathFields, STEP_NONE, stepDx, stepDy } = m.path;
const { isFireCell, isPassableCell, STUB_RAID } = m.world;
const { snapshotHash } = m.hash;
const { alertByPain } = m.ai;
const { applySpecial } = m.abilities;
const { spawnEntities } = m.entities;
const { buildFireAura, withFireAura, fireAuraCell, inFireAura, sparkInFireAura, fireAttackDamage, isSparkKind } = m.fire;
// FIRE — числа [К] из data/stats.ts (SUMWOLF-271: прежде дубль в fire.ts).
const { ENEMIES, FIRE } = m.stats;
const { createRaidMap } = m.raidMap;

// ---------- фикстуры ----------
/**
 * 20×9. Слева «карман» оперативника (x=1..2, y=1..7) за простенком x=3: цели
 * нет на виду, враг идёт к известной позиции (alertByPain). Арена x=4..18:
 * очаг F — x=7..9, y=3; Аура (r = 2) в ряду y=4 — x=6..10, в ряду y=3 — сам огонь.
 */
const W = 20;
const H = 9;
const ROWS = [
  '####################',
  '#..#...............#',
  '#..#...............#',
  '#..#...FFF.........#',
  '#..#...............#',
  '#..#...............#',
  '#..#...............#',
  '#..#...............#',
  '####################',
];
if (ROWS.length !== H || ROWS.some((r) => r.length !== W)) throw new Error('фикстура: размеры строк');

function buildMap(fireCells) {
  const cells = new Array(W * H);
  const fire = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells[y * W + x] = ROWS[y][x] === '#' ? 1 : 0;
  for (const [x, y] of fireCells) fire[y * W + x] = 1;
  return { width: W, height: H, cells, zones: [], fire };
}
const HEARTH = [[7, 3], [8, 3], [9, 3]];
const FIRE_MAP = withFireAura(buildMap(HEARTH));
const ONE_FIRE_MAP = buildMap([[8, 3]]);
/** Та же арена без слоя огня — контраст для тех же позиций. */
const FLAT_MAP = { width: W, height: H, cells: FIRE_MAP.cells, zones: [] };
const NO_DOORS = { version: 0, blocks: () => false };

const raid = (spawns, map = FIRE_MAP, playerSpawn = { x: 1.5, y: 1.5, angle: 0 }, evac = { x: 1.5, y: 2.5 }) => ({
  map,
  doors: [],
  spawns,
  playerSpawns: [playerSpawn],
  evacPos: evac,
  passTiers: {},
  secrets: [],
});
const SEED = 20261202;
const make = (spawns, map = FIRE_MAP, playerSpawn = { x: 1.5, y: 1.5, angle: 0 }, classId = '') =>
  createSimState(SEED, raid(spawns, map, playerSpawn), classId);
const near = (label, actual, expected, eps = 1e-9) => R.near(label, actual, expected, eps);
/** Шаг тела за тик — та же арифметика, что ai.ts stepLength: база = speed × TICK_SEC, затем × pct / 100. */
const stepOf = (speed, pct = 100) => {
  const base = speed * (1 / 60);
  return pct === 100 ? base : (base * pct) / 100;
};
/** Пройти n тиков, собрав на каждом: шаг врага `e` и была ли его клетка в Ауре ДО шага. */
function walk(s, e, n) {
  const steps = [];
  for (let i = 0; i < n; i++) {
    const x0 = e.x;
    const y0 = e.y;
    const inAura = inFireAura(s.map, x0, y0);
    stepSim(s, []);
    steps.push({ dx: e.x - x0, dy: e.y - y0, inAura });
  }
  return steps;
}
/** Тик начала первой атаки врага и все события playerHit за n тиков. */
function firstAttackAndHits(s, e, n) {
  let firstAttack = null;
  const hits = [];
  for (let i = 0; i < n; i++) {
    stepSim(s, []);
    if (firstAttack === null && e.ai !== null && e.ai.attack !== null) firstAttack = s.tick - 1;
    for (const ev of s.events.inWindow(s.tick)) {
      // Окно событий — 60 тиков: одно событие видно много тиков, узнаём по seq.
      if (ev.kind === 'playerHit' && !hits.some((h) => h.seq === ev.seq)) hits.push({ seq: ev.seq, tick: ev.tick, damage: ev.damage, hpLost: ev.hpLost });
    }
  }
  return { firstAttack, hits: hits.map(({ seq: _seq, ...rest }) => rest) };
}
const teleport = (s, x, y, angle = 0) => {
  s.players[0].x = x;
  s.players[0].y = y;
  s.players[0].angle = angle;
};
/** Каждый шаг идущего тела — ровно `expected` по x и 0 по y (прямая вдоль ряда). */
const allSteps = (steps, expected) => {
  const moved = steps.filter((q) => q.dx > 0);
  return moved.length > 0 && moved.every((q) => Math.abs(q.dx - expected) <= 1e-12 && q.dy === 0);
};

// ---------- A. [К] FIRE и слои ----------
R.section('A. [К] FIRE и слои карты (fire.ts, types.ts, entities.ts)');
{
  R.ok(
    '[К] §7Б.4: auraRadiusCells 2, speedPct 125, meleeDamagePct 130, rangedDamagePct 100, reactionPct 50, affects raider + soldier',
    FIRE.auraRadiusCells === 2 && FIRE.speedPct === 125 && FIRE.meleeDamagePct === 130 && FIRE.rangedDamagePct === 100 && FIRE.reactionPct === 50 && FIRE.affects.join(',') === 'raider,soldier',
    `${FIRE.auraRadiusCells} / ${FIRE.speedPct} / ${FIRE.meleeDamagePct} / ${FIRE.rangedDamagePct} / ${FIRE.reactionPct} / ${FIRE.affects.join(',')}`,
  );
  R.ok('isSparkKind: рейдер и солдат — да; кукла, Кукловод, предмет — нет', isSparkKind('raider') && isSparkKind('soldier') && !isSparkKind('puppet') && !isSparkKind('puppeteer') && !isSparkKind('item'));

  // Очаг 1×1 → 13 клеток (ромб r = 2: dx² + dy² ≤ 4).
  const one = buildFireAura(ONE_FIRE_MAP);
  const lit = [];
  for (let i = 0; i < one.length; i++) if (one[i] === 1) lit.push(`${i % W},${(i - (i % W)) / W}`);
  const diamond = ['8,3', '7,3', '9,3', '8,2', '8,4', '6,3', '10,3', '8,1', '8,5', '7,2', '9,2', '7,4', '9,4'];
  R.ok('[К] auraRadiusCells 2: очаг 1×1 → ровно 13 клеток, ромб dx² + dy² ≤ 4 (спека: «аура 1×1 очага — 13 клеток»)', lit.length === 13 && diamond.every((c) => lit.includes(c)), `${lit.length} кл: ${lit.join(' ')}`);
  const oneMap = { ...ONE_FIRE_MAP, fireAura: one };
  R.ok('углы квадрата 5×5 (dx² + dy² = 8) в Ауру не входят; диагональ (7,2) и край ромба (6,3) — входят', !fireAuraCell(oneMap, 6, 1) && !fireAuraCell(oneMap, 10, 5) && fireAuraCell(oneMap, 7, 2) && fireAuraCell(oneMap, 6, 3));
  const zero = buildFireAura(FLAT_MAP);
  R.ok('карта без fire: buildFireAura — все нули (слой ничему не мешает)', zero.every((b) => b === 0));

  // Очаг 3 клетки: объединение ромбов.
  const row = (map, y) => {
    const xs = [];
    for (let x = 0; x < W; x++) if (fireAuraCell(map, x, y)) xs.push(x);
    return xs.join(',');
  };
  R.ok('очаг x=7..9, y=3: Аура — объединение ромбов; ряд y=4: x=6..10 (диагонали); ряды y=1 и y=5: x=7..9 (только по вертикали)', row(FIRE_MAP, 4) === '6,7,8,9,10' && row(FIRE_MAP, 1) === '7,8,9' && row(FIRE_MAP, 5) === '7,8,9', `y4 ${row(FIRE_MAP, 4)} | y1 ${row(FIRE_MAP, 1)} | y5 ${row(FIRE_MAP, 5)}`);
  R.ok('сам очаг — в Ауре (расстояние 0); (5,4) и (11,4) — вне', fireAuraCell(FIRE_MAP, 8, 3) && !fireAuraCell(FIRE_MAP, 5, 4) && !fireAuraCell(FIRE_MAP, 11, 4));
  R.ok('inFireAura по клетке точки: (6,0;4.9) — да, (5,99;4.0) — нет; NaN — нет', inFireAura(FIRE_MAP, 6.0, 4.9) && !inFireAura(FIRE_MAP, 5.99, 4.0) && !inFireAura(FIRE_MAP, NaN, 4.5));

  // withFireAura: без огня — та же ссылка; с огнём — новый объект, прочие слои те же.
  const flat = { width: W, height: H, cells: FIRE_MAP.cells, zones: [] };
  R.ok('withFireAura без fire возвращает ТУ ЖЕ карту (стабильность ссылок: Рейд без огня — прежний объект)', withFireAura(flat) === flat);
  const raw = buildMap(HEARTH);
  const derived = withFireAura(raw);
  R.ok('withFireAura с fire — новый объект: fire/cells/zones — те же ссылки, fireAura построен, исходная карта не изменена', derived !== raw && derived.fire === raw.fire && derived.cells === raw.cells && derived.zones === raw.zones && derived.fireAura instanceof Uint8Array && raw.fireAura === undefined);
  R.throws('fireAura без fire — ошибка данных (слой производный, пишет его только sim)', () => withFireAura({ ...flat, fireAura: new Uint8Array(W * H) }), 'fireAura без fire');
  const rebuilt = withFireAura({ ...raw, fireAura: new Uint8Array(W * H).fill(1) });
  let ones = 0;
  for (const b of rebuilt.fireAura) ones += b;
  R.ok('fireAura в данных при имеющемся fire пересобирается sim (слой из одних единиц не прошёл)', ones > 0 && ones < W * H, `${ones} кл`);

  // createSimState строит слой сам; спавны.
  const sFire = make([{ kind: 'raider', x: 12.5, y: 6.5 }]);
  const sFlat = make([{ kind: 'raider', x: 12.5, y: 6.5 }], FLAT_MAP);
  R.ok('createSimState: карта с fire получает fireAura (побайтно buildFireAura); карта без fire — ТОТ ЖЕ объект, что в данных, без fireAura', sFire.map.fireAura instanceof Uint8Array && sFire.map.fireAura.length === W * H && sFire.map.fireAura.every((b, i) => b === FIRE_MAP.fireAura[i]) && sFlat.map === FLAT_MAP && sFlat.map.fireAura === undefined);
  R.ok('STUB_RAID и raid-1 (createRaidMap) — без слоя огня', STUB_RAID.map.fire === undefined && createRaidMap().map.fire === undefined);
  R.ok('spawnEntities: spark по умолчанию false; у Точки эвакуации — false', sFire.entities[0].spark === false && sFire.evacPoint.spark === false);
  R.throws('спавн куклы с spark — ошибка данных (куклы — Искры лишь внешне, FIRE.affects)', () => make([{ kind: 'puppet', x: 12.5, y: 6.5, wave: 'wave-1', spark: true }]), 'несёт spark');
  R.throws('спавн Кукловода с spark — ошибка данных', () => make([{ kind: 'puppeteer', x: 12.5, y: 6.5, spark: true }]), 'несёт spark');
  R.throws('спавн предмета с spark — ошибка данных (поле врага)', () => make([{ kind: 'item', x: 12.5, y: 6.5, spriteKey: 'item:medkit', spark: true }]), 'несёт spark');
  const sSpark = make([{ kind: 'raider', x: 12.5, y: 6.5, spark: true }, { kind: 'soldier', x: 14.5, y: 6.5, spark: true }]);
  R.ok('спавн Искры: spark true у рейдера и солдата; вид и профиль те же (kind, speed, hp)', sSpark.entities[0].spark === true && sSpark.entities[1].spark === true && sSpark.entities[0].kind === 'raider' && sSpark.entities[0].speed === ENEMIES.raider.speedPerSec && sSpark.entities[1].hp === ENEMIES.soldier.hp);

  // fireAttackDamage — чистая функция порядка урона.
  const who = (kind, spark, x, y) => ({ kind, spark, x, y });
  R.ok('fireAttackDamage: Искра-рейдер в Ауре, ближний 10 → 13 (floor(10 × 130 %))', fireAttackDamage(who('raider', true, 8.5, 4.5), FIRE_MAP, 'melee', 10) === 13);
  R.ok('fireAttackDamage: дальний 9 → 9 (rangedDamagePct 100) даже для Искры в Ауре', fireAttackDamage(who('soldier', true, 8.5, 4.5), FIRE_MAP, 'ranged', 9) === 9);
  R.ok('fireAttackDamage: Искра вне Ауры → 10; обычный рейдер в Ауре → 10; кукла в Ауре → 8', fireAttackDamage(who('raider', true, 14.5, 4.5), FIRE_MAP, 'melee', 10) === 10 && fireAttackDamage(who('raider', false, 8.5, 4.5), FIRE_MAP, 'melee', 10) === 10 && fireAttackDamage(who('puppet', false, 8.5, 4.5), FIRE_MAP, 'melee', 8) === 8);
  R.ok('sparkInFireAura: вид вне affects — false даже с флагом (двойная проверка вида)', !sparkInFireAura(who('puppet', true, 8.5, 4.5), FIRE_MAP) && sparkInFireAura(who('raider', true, 8.5, 4.5), FIRE_MAP));
  R.ok('fireAttackDamage на карте без огня: Искра-рейдер — то же число 10', fireAttackDamage(who('raider', true, 8.5, 4.5), FLAT_MAP, 'melee', 10) === 10);
}

// ---------- B. Клетка огня: тело и луч ----------
R.section('B. Клетка огня: непроходима для тел, прозрачна для лучей (world.ts, collision.ts, path.ts, rays.ts)');
{
  R.ok('isFireCell: (7..9, 3) — огонь; (8,4), вне карты и на плоской карте — нет', isFireCell(FIRE_MAP, 7, 3) && isFireCell(FIRE_MAP, 9, 3) && !isFireCell(FIRE_MAP, 8, 4) && !isFireCell(FIRE_MAP, -1, 0) && !isFireCell(FLAT_MAP, 8, 3));
  R.ok('isPassableCell: клетка огня непроходима (пол 0); сосед (8,4) и та же клетка (8,3) на плоской карте — проходимы', !isPassableCell(FIRE_MAP, 8, 3, 0, null) && isPassableCell(FIRE_MAP, 8, 4, 0, null) && isPassableCell(FLAT_MAP, 8, 3, 0, null));
  R.ok('isFree: центр клетки огня занят для радиусов 0,2 (оперативник), 0,3 (враг), 0,45 (Кукловод); на плоской карте — свободен', !isFree(FIRE_MAP, 8.5, 3.5, 0.2, []) && !isFree(FIRE_MAP, 8.5, 3.5, 0.3, []) && !isFree(FIRE_MAP, 8.5, 3.5, 0.45, []) && isFree(FLAT_MAP, 8.5, 3.5, 0.45, []));
  const b = { x: 7.5, y: 3.5, radius: BODY_RADIUS };
  R.ok('slide: шаг тела 0,2 в клетку огня (7.5 → 7.85, край 8.0) — MOVED_NONE, тело на месте', slide(b, 0.05, 0, FIRE_MAP, []) === MOVED_NONE && b.x === 7.5);
  const b2 = { x: 7.5, y: 3.5, radius: BODY_RADIUS };
  const moved = slide(b2, 0.05, 0, FLAT_MAP, []);
  R.ok('...та же slide на плоской карте проходит (x = 7.55)', moved === 1 && Math.abs(b2.x - 7.55) < 1e-12);
  R.ok('isWalkableLine через огонь (7.5;3.5)→(9.5;3.5) — false; в обход по ряду y=4 — true; через огонь на плоской карте — true', !isWalkableLine(FIRE_MAP, 7.5, 3.5, 9.5, 3.5, BODY_RADIUS) && isWalkableLine(FIRE_MAP, 7.5, 4.5, 9.5, 4.5, BODY_RADIUS) && isWalkableLine(FLAT_MAP, 7.5, 3.5, 9.5, 3.5, BODY_RADIUS));

  // Граф пути: один очаг (8,3) на прямой (6,3)→(10,3) — поле ведёт в обход.
  const paths = new PathFields(ONE_FIRE_MAP, NO_DOORS);
  let cx = 6;
  let cy = 3;
  const trail = [];
  for (let i = 0; i < 12; i++) {
    const dir = paths.nextStep(cx, cy, 10, 3);
    if (dir === STEP_NONE) break;
    cx += stepDx(dir);
    cy += stepDy(dir);
    trail.push(`${cx},${cy}`);
  }
  R.ok('граф пути: из (6,3) к (10,3) вокруг очага (8,3) — след не входит в клетку огня и приходит к цели', !trail.includes('8,3') && trail[trail.length - 1] === '10,3', trail.join(' → '));
  R.ok('граф пути: шаг в сам очаг не выдаётся — nextStep(7,3 → 8,3) = STEP_NONE (цель-стена: путь ведёт к соседу)', paths.nextStep(7, 3, 8, 3) === STEP_NONE);

  // Лучи: прозрачны.
  R.ok('lineClear (6.5;3.5)→(10.5;3.5) через очаг — true', lineClear(FIRE_MAP, null, 6.5, 3.5, 10.5, 3.5));
  const hit = rayHitCell(FIRE_MAP, null, 6.5, 3.5, 1, 0, 20);
  R.ok('rayHitCell вдоль ряда y=3 — первая непрозрачная клетка: стена x=19, не очаг', hit !== null && hit.cx === 19 && hit.cy === 3, JSON.stringify(hit));
  near('rayDistance вдоль ряда огня = до стены (12,5), а не до очага (1,5)', rayDistance(FIRE_MAP, null, 6.5, 3.5, 1, 0, 20), 12.5);
  R.ok('cellOpaqueAt (грань снаряда) в клетке огня — прозрачна на любой высоте', !cellOpaqueAt(FIRE_MAP, null, 8, 3, 0.5) && !cellOpaqueAt(FIRE_MAP, null, 8, 3, 0.1));
  const s = make([{ kind: 'raider', x: 12.5, y: 6.5 }]);
  R.ok('взгляд врага (SimState.lineOfSightToTarget) через очаг — есть', s.lineOfSightToTarget({ id: 0, x: 10.5, y: 3.5, detectionPct: 100 }, 6.5, 3.5));

  // Шаг оперативника: команда move в клетку огня — стоит у края (очаг (7,3): край 7.0 минус радиус 0.2 = 6.8;
  // скорость 3 кл/с = 0,05 за тик — с 4.5 до 6.8 ровно 46 тиков).
  const sp = createSimState(SEED, raid([], FIRE_MAP, { x: 4.5, y: 3.5, angle: 0 }));
  let xAt30 = null;
  let xAt60 = null;
  for (let t = 0; t < 90; t++) {
    stepSim(sp, [{ kind: 'move', dir: 1 }]);
    if (t === 29) xAt30 = sp.players[0].x;
    if (t === 59) xAt60 = sp.players[0].x;
  }
  R.ok('оперативник идёт в клетку огня по ряду y=3 (с 4.5): тик 30 — ещё идёт (6.0), тик 60 = тик 90 — стоит у края 6.8', Math.abs(xAt30 - 6.0) < 1e-9 && Math.abs(xAt60 - xAt30) > 0.5 && Math.abs(sp.players[0].x - xAt60) < 1e-12 && sp.players[0].x > 6.7 && sp.players[0].x <= 6.8 + 1e-9, `x@30 = ${xAt30.toFixed(4)}, x@60 = ${xAt60.toFixed(4)}, x@90 = ${sp.players[0].x.toFixed(4)}`);

  // Спавны на огне — ошибка старта.
  R.throws('спавн врага в клетке огня — ошибка данных (spawnEntities: занятое место)', () => make([{ kind: 'raider', x: 8.5, y: 3.5 }]), 'в занятом месте');
  R.throws('спавн предмета в клетке огня — ошибка данных (предмет проверяется тем же isFree)', () => make([{ kind: 'item', x: 8.5, y: 3.5, spriteKey: 'item:medkit' }]), 'в занятом месте');
  R.throws('Точка эвакуации в клетке огня — ошибка данных', () => createSimState(SEED, raid([], FIRE_MAP, { x: 1.5, y: 1.5, angle: 0 }, { x: 8.5, y: 3.5 })), 'в занятом месте');
  R.throws('Точка входа в клетке огня — ошибка данных', () => make([], FIRE_MAP, { x: 8.5, y: 3.5, angle: 0 }), 'занята стеной');
  R.ok('spawnEntities доступен и на карте без fire (радиус предмета, слои отсутствуют) — предметов нет, массив пуст', spawnEntities([], FLAT_MAP, [], () => 0.5, null).length === 0);
}

// ---------- C. Правило ИИ ----------
R.section('C. Правило ИИ: Искра в Ауре огня ([К] FIRE; ai.ts stepLength / reactionTicksOf / fireAttackDamage)');
{
  // Скорость: враги идут к ИЗВЕСТНОЙ позиции по ряду y=4 (цель в кармане, не видна; атак нет).
  const KNOWN = { x: 17.5, y: 4.5 };
  const chase = (spawn, map = FIRE_MAP) => {
    const st = make([spawn], map);
    const e = st.entities[0];
    alertByPain(e, e.ai, 0, 0, KNOWN.x, KNOWN.y);
    return { s: st, e };
  };

  const spark = chase({ kind: 'raider', x: 5.5, y: 4.5, spark: true });
  const sparkSteps = walk(spark.s, spark.e, 200);
  const inSteps = sparkSteps.filter((q) => q.inAura);
  const outSteps = sparkSteps.filter((q) => !q.inAura);
  near('[К] speedPct 125: шаг Искры в Ауре = 2,2 × 125 % / 60 = 0,0458333… кл', inSteps.find((q) => q.dx > 0).dx, stepOf(2.2, 125), 1e-12);
  R.ok('Искра в Ауре: каждый тик в Ауре — шаг ровно ×1,25', allSteps(inSteps, stepOf(2.2, 125)), `${inSteps.length} тиков в Ауре`);
  R.ok('та же Искра вне Ауры (до входа и после выхода) — обычный шаг 2,2 / 60', allSteps(outSteps, stepOf(2.2)), `${outSteps.length} тиков вне Ауры`);
  const exitIdx = sparkSteps.findIndex((q, i) => q.inAura && sparkSteps[i + 1] !== undefined && !sparkSteps[i + 1].inAura);
  R.ok('«остыл — мгновенно обычный рейдер»: тик выхода из Ауры ещё ×1,25, следующий — уже обычный', exitIdx > 0 && Math.abs(sparkSteps[exitIdx].dx - stepOf(2.2, 125)) < 1e-12 && Math.abs(sparkSteps[exitIdx + 1].dx - stepOf(2.2)) < 1e-12, `выход на тике ${exitIdx}`);
  near('[К] средняя скорость Искры в Ауре ≈ 2,75 кл/с (сумма шагов / время)', inSteps.reduce((a, q) => a + q.dx, 0) / (inSteps.length / 60), 2.75, 1e-9);

  const plain = chase({ kind: 'raider', x: 5.5, y: 4.5 });
  const plainSteps = walk(plain.s, plain.e, 200);
  R.ok('обычный рейдер у огня (в Ауре) — обычный шаг 2,2 / 60 все 200 тиков', allSteps(plainSteps, stepOf(2.2)) && plainSteps.some((q) => q.inAura), `${plainSteps.filter((q) => q.inAura).length} тиков в Ауре`);
  const flatSpark = chase({ kind: 'raider', x: 5.5, y: 4.5, spark: true }, FLAT_MAP);
  R.ok('Искра на карте без огня — обычный шаг 2,2 / 60 (флаг без Ауры ничего не меняет)', allSteps(walk(flatSpark.s, flatSpark.e, 200), stepOf(2.2)));
  const sparkSoldier = chase({ kind: 'soldier', x: 5.5, y: 4.5, spark: true });
  const soldierSteps = walk(sparkSoldier.s, sparkSoldier.e, 200);
  R.ok('Искра-солдат в Ауре — шаг 1,8 × 125 % / 60 (2,25 кл/с); вне Ауры — 1,8', allSteps(soldierSteps.filter((q) => q.inAura), stepOf(1.8, 125)) && allSteps(soldierSteps.filter((q) => !q.inAura), stepOf(1.8)));

  const puppet = chase({ kind: 'puppet', x: 5.5, y: 4.5, wave: 'wave-1' });
  puppet.e.puppetState = 'active';
  const puppetSteps = walk(puppet.s, puppet.e, 200);
  R.ok('кукла у огня (в Ауре) — обычный шаг 3,3 / 60 (вне правила)', allSteps(puppetSteps.filter((q) => q.inAura), stepOf(3.3)), `${puppetSteps.filter((q) => q.inAura).length} тиков в Ауре`);
  const boss = chase({ kind: 'puppeteer', x: 5.5, y: 4.5 });
  const bossSteps = walk(boss.s, boss.e, 200);
  R.ok('Кукловод у огня (в Ауре) — обычный шаг 1,2 / 60 (вне правила)', allSteps(bossSteps.filter((q) => q.inAura), stepOf(1.2)), `${bossSteps.filter((q) => q.inAura).length} тиков в Ауре`);

  // Композиция с Аурой Храмовника: шаг = (2,2 × 60 %) × 125 % / 60 — порядок: Храмовник, затем огонь.
  // Храмовник — в кармане (2.5; 4.5), за простенком: Искра его не видит, но его Аура (r = 4) достаёт до x ≤ 6.5.
  const templar = make([{ kind: 'raider', x: 5.5, y: 4.5, spark: true }], FIRE_MAP, { x: 2.5, y: 4.5, angle: 0 }, 'templar');
  const te = templar.entities[0];
  const tp = templar.players[0];
  alertByPain(te, te.ai, 0, 0, KNOWN.x, KNOWN.y);
  const off = tp.abilities.auraActive === false;
  applySpecial(templar, tp);
  const templarStep = ((2.2 * 60) / 100) * (1 / 60);
  const bothSteps = [];
  const onlyFire = [];
  for (let i = 0; i < 200; i++) {
    const x0 = te.x;
    const y0 = te.y;
    const inFire = inFireAura(templar.map, x0, y0);
    const ddx = x0 - tp.x;
    const ddy = y0 - tp.y;
    const inTemplar = tp.abilities.auraActive && ddx * ddx + ddy * ddy <= 16;
    stepSim(templar, []);
    const dx = te.x - x0;
    if (dx <= 0) continue;
    if (inFire && inTemplar) bothSteps.push(dx);
    else if (inFire && !inTemplar) onlyFire.push(dx);
  }
  R.ok('Храмовник: Аура выключена по умолчанию, special — включает', off && tp.abilities.auraActive === true);
  R.ok('Искра в обеих Аурах: шаг = ((2,2 × 60 %) × 125 %) / 60 — Храмовник, затем огонь', bothSteps.length > 0 && bothSteps.every((dx) => Math.abs(dx - (templarStep * 125) / 100) <= 1e-12), `${bothSteps.length} тиков; шаг ${bothSteps[0]}`);
  R.ok('вышла из Ауры Храмовника, но в Ауре огня — шаг только ×1,25', onlyFire.length > 0 && onlyFire.every((dx) => Math.abs(dx - stepOf(2.2, 125)) <= 1e-12), `${onlyFire.length} тиков; шаг ${onlyFire[0]}`);

  // Урон и реакция при прямой видимости: цель в 1 кл, оба в Ауре.
  const meleeScene = (spawn, playerX) => {
    const st = make([spawn], FIRE_MAP, { x: 1.5, y: 1.5, angle: 0 });
    teleport(st, playerX, 4.5);
    return { s: st, e: st.entities[0] };
  };
  const hit13 = meleeScene({ kind: 'raider', x: 8.5, y: 4.5, angle: 0, spark: true }, 9.5);
  R.ok('постановка: рейдер и оперативник в Ауре, дистанция 1,0 ≤ 1,2 — ближний бой', inFireAura(hit13.s.map, hit13.e.x, hit13.e.y) && inFireAura(hit13.s.map, 9.5, 4.5));
  const h13 = firstAttackAndHits(hit13.s, hit13.e, 80);
  R.ok('[К] meleeDamagePct 130: удар Искры в Ауре — 13 (10 × 130 %, floor); все удары — 13', h13.hits.length > 0 && h13.hits.every((q) => q.damage === 13 && q.hpLost === 13), JSON.stringify(h13.hits));
  R.ok('[К] reactionPct 50: первая атака через 15 тиков (30 × 50 %, round), удар на тике 15 + 18 замах = 33 (событие видно в 34)', h13.firstAttack === 15 && h13.hits[0].tick === 34, `${h13.firstAttack} / ${h13.hits[0]?.tick}`);

  const hit10 = meleeScene({ kind: 'raider', x: 14.5, y: 4.5, angle: 0, spark: true }, 15.5);
  R.ok('постановка: та же Искра вне Ауры', !inFireAura(hit10.s.map, hit10.e.x, hit10.e.y));
  const h10 = firstAttackAndHits(hit10.s, hit10.e, 80);
  R.ok('Искра вне Ауры: удар 10, реакция 30, удар на тике 48', h10.hits.length > 0 && h10.hits.every((q) => q.damage === 10) && h10.firstAttack === 30 && h10.hits[0].tick === 49, `${JSON.stringify(h10.hits)} @${h10.firstAttack}`);

  const hitPlain = meleeScene({ kind: 'raider', x: 8.5, y: 4.5, angle: 0 }, 9.5);
  const hp = firstAttackAndHits(hitPlain.s, hitPlain.e, 80);
  R.ok('обычный рейдер в Ауре: удар 10, реакция 30, удар на тике 48', hp.hits.length > 0 && hp.hits.every((q) => q.damage === 10) && hp.firstAttack === 30 && hp.hits[0].tick === 49, `${JSON.stringify(hp.hits)} @${hp.firstAttack}`);

  // Солдат: дальний урон не растёт, реакция 36 → 18. Цель в 1,5 кл: разброс 3,5° даёт ≤ 0,092 < 0,2 — каждая пуля доходит.
  const soldierScene = (spawn, playerX) => {
    const st = make([spawn], FIRE_MAP, { x: 1.5, y: 1.5, angle: 0 });
    teleport(st, playerX, 4.5);
    return { s: st, e: st.entities[0] };
  };
  const soldAura = soldierScene({ kind: 'soldier', x: 8.5, y: 4.5, angle: 0, spark: true }, 10.0);
  const sa = firstAttackAndHits(soldAura.s, soldAura.e, 80);
  R.ok('Искра-солдат в Ауре: реакция 18 (36 × 50 %) — первая атака на тике 18; очередь попадает с тика 49 (18 + 30 замах)', sa.firstAttack === 18 && sa.hits.length >= 3 && sa.hits[0].tick === 49, `${sa.firstAttack} / ${sa.hits.map((q) => q.tick).join(',')}`);
  R.ok('[К] rangedDamagePct 100: пули Искры-солдата в Ауре — 9, как обычно (дальний урон не растёт)', sa.hits.length >= 3 && sa.hits.every((q) => q.damage === 9), sa.hits.map((q) => q.damage).join(','));
  const soldOut = soldierScene({ kind: 'soldier', x: 14.5, y: 4.5, angle: 0, spark: true }, 16.0);
  const so = firstAttackAndHits(soldOut.s, soldOut.e, 80);
  R.ok('Искра-солдат вне Ауры: реакция 36 — первая атака на тике 36, пули с тика 67, урон 9', so.firstAttack === 36 && so.hits.length >= 3 && so.hits[0].tick === 67 && so.hits.every((q) => q.damage === 9), `${so.firstAttack} / ${so.hits.map((q) => q.tick).join(',')}`);

  // Кукла у огня: подъём по близости (3 кл), реакция 18, шаг 3,3, удар 8.
  const pup = make([{ kind: 'puppet', x: 8.5, y: 4.5, wave: 'wave-1' }], FIRE_MAP, { x: 1.5, y: 1.5, angle: 0 });
  teleport(pup, 10.0, 4.5);
  const pe = pup.entities[0];
  const pupSteps = [];
  let pupFirst = null;
  const pupHits = [];
  for (let i = 0; i < 120; i++) {
    const x0 = pe.x;
    const y0 = pe.y;
    const auraBefore = inFireAura(pup.map, x0, y0);
    stepSim(pup, []);
    if (pe.puppetState === 'active' && (pe.x !== x0 || pe.y !== y0)) pupSteps.push({ d: Math.hypot(pe.x - x0, pe.y - y0), auraBefore });
    if (pupFirst === null && pe.ai !== null && pe.ai.attack !== null) pupFirst = pup.tick - 1;
    for (const ev of pup.events.inWindow(pup.tick)) if (ev.kind === 'playerHit' && !pupHits.some((h) => h.seq === ev.seq)) pupHits.push(ev);
  }
  R.ok('кукла в Ауре: подъём по близости с тика 0, активна с 30-го, реакция 18 → атака на тике 48', pe.puppetState === 'active' && pupFirst === 48, `${pupFirst}`);
  R.ok('кукла в Ауре: шаг 3,3 / 60 и удар 8 — обычные (вне правила)', pupSteps.length > 0 && pupSteps.every((q) => q.auraBefore && Math.abs(q.d - stepOf(3.3)) < 1e-12) && pupHits.length > 0 && pupHits.every((h) => h.damage === 8), `${pupSteps.length} шагов, удары ${pupHits.map((h) => h.damage).join(',')}`);

  // Кукловод у огня: психический удар 18 при зрительном контакте, реакция 0.
  const bossS = make([{ kind: 'puppeteer', x: 8.5, y: 4.5, angle: 0 }], FIRE_MAP, { x: 1.5, y: 1.5, angle: 0 });
  teleport(bossS, 11.5, 4.5);
  const be = bossS.entities[0];
  const bh = firstAttackAndHits(bossS, be, 100);
  R.ok('Кукловод в Ауре (3 кл, зрительный контакт): атака с тика 0 (реакция 0), удар на тике 48, урон 18 — обычные', bh.firstAttack === 0 && bh.hits.length > 0 && bh.hits[0].tick === 49 && bh.hits.every((h) => h.damage === 18 && h.hpLost === 18), `${bh.firstAttack} / ${JSON.stringify(bh.hits)}`);
}

// ---------- D. Хеш ----------
R.section('D. Хеш: слои огня и ПЛОСКАЯ РЕГРЕСС (hash.ts, ADR-0008 п. 10)');
{
  const s = make([{ kind: 'raider', x: 12.5, y: 6.5, spark: true }]);
  const snap = snapshotOf(s);
  const base = snapshotHash(snap, SEED);
  const flatSnap = { ...snap, map: FLAT_MAP };
  const zeroSnap = { ...snap, map: { ...FLAT_MAP, fire: new Uint8Array(W * H), fireAura: new Uint8Array(W * H) } };
  R.ok('отсутствие fire/fireAura ≡ слои из одних нулей: хеш один (тег «нет» — ноль байт)', snapshotHash(flatSnap, SEED) === snapshotHash(zeroSnap, SEED));
  R.ok('огонь меняет хеш (слой fire входит как общие данные карты)', base !== snapshotHash(flatSnap, SEED));
  const noAura = { ...snap, map: { ...FIRE_MAP, fireAura: undefined } };
  R.ok('fireAura входит в хеш: карта с fire, но без fireAura — другой хеш', snapshotHash(noAura, SEED) !== base);
  const other = buildMap([[7, 3], [8, 3], [9, 4]]);
  R.ok('другая раскладка очагов — другой хеш', snapshotHash({ ...snap, map: withFireAura(other) }, SEED) !== base);
  R.ok('stateHashOf (метод Sim.stateHash) = snapshotHash(snapshotOf): сцена с огнём — то же значение', m.hash.stateHashOf(s) === base);

  // ПЛОСКАЯ РЕГРЕСС. Эталоны сняты на develop 86db5b7 ДО правок sim (SUMWOLF-267)
  // и пересняты на теге state/3 (SUMWOLF-308: канал fx в хеше). Поток байт хеша
  // плоского Рейда прежний (пустой канал — ноль байт), поэтому хеши изменились
  // только от смены строки тега; в JSON снапшота появился постоянный пустой
  // ключ fx:[] — sha256 снапшота пересняты. СUMWOLF-300 (ADR-0010 §Г): хеши
  // НЕ изменились и от Наклона взгляда (условная запись — pitch 0 пишет ноль
  // байт, прогон 300 сверил все 15 с эталонами 308 бит в бит); в JSON снапшота
  // появилось обязательное pitch:0 — sha256 снапшота пересняты. Контрольные
  // тики — теми же сценарием и скриптами команд, что ниже; переснять —
  // `node tests/sim/aura-smoke.mjs --golden`.
  const script = (t) => {
    const c = [{ kind: 'move', dir: 1 }];
    if (t === 0) c.push({ kind: 'trigger', held: true });
    if (t === 240) c.push({ kind: 'trigger', held: false });
    if (t >= 400 && t < 430) c.push({ kind: 'turn', dir: -1 });
    if (t === 300) c.push({ kind: 'use' });
    if (t === 100) c.push({ kind: 'angleDelta', delta: 0.3 });
    return c;
  };
  const squadScript = (t) => {
    const c = [{ kind: 'move', dir: 1 }, { kind: 'move', dir: 1, playerId: 1 }, { kind: 'special', playerId: 2 }];
    if (t === 50) c.push({ kind: 'trigger', held: true, playerId: 1 });
    if (t === 150) c.push({ kind: 'trigger', held: false, playerId: 1 });
    return c;
  };
  const GOLDEN = [
    { id: 'stub-quiet', label: 'STUB_RAID, сид 7, без класса, 600 тиков без команд', make: () => createSimState(7, STUB_RAID), script: null, ticks: 600,
      expect: { 0: ['5b1905c3', '2128e0dd99d3c3af'], 60: ['77ece4dd', '97c8976793041b7a'], 300: ['963d6dcb', '6e43ac3f4117c957'], 600: ['6263aa84', '3b323a7c6d27bf3e'] } },
    { id: 'stub-warrior', label: 'STUB_RAID, сид 20261125, Воин Ордена, 900 тиков с командами', make: () => createSimState(20261125, STUB_RAID, 'warrior'), script, ticks: 900,
      expect: { 0: ['5e9a9c20', '9eff03047086d9d3'], 300: ['e521be82', '2a48a62358787f68'], 600: ['166e1d13', '265d3bc80daf6d67'], 900: ['66cba293', 'a5a1f14cb7dfbc5a'] } },
    { id: 'raid1-scout', label: 'raid-1 (createRaidMap), сид 42, Разведчик, 900 тиков с командами', make: () => createSimState(42, createRaidMap(), 'scout'), script, ticks: 900,
      expect: { 0: ['b1170efd', 'd5e42d9815015684'], 300: ['96240a55', '29d7f857e2541411'], 600: ['4b4b0d04', 'a3d2a50b9c223025'], 900: ['6103d1d6', '296d2d9bb241fc3f'] } },
    { id: 'squad', label: 'STUB_RAID, отряд 3 (Штурмовик, Медик, Инженер), сид 3, 400 тиков', make: () => createSimState(3, STUB_RAID, 'assault', ['medic', 'engineer']), script: squadScript, ticks: 400,
      expect: { 0: ['988bc022', '6f35f7e125a1ff96'], 200: ['efba4cc2', '6a63db3a1a4d0400'], 400: ['af94519d', '57e0185365480874'] } },
  ];
  let checked = 0;
  let mismatches = 0;
  const goldenLines = [];
  for (const g of GOLDEN) {
    const st = g.make();
    for (let t = 0; t <= g.ticks; t++) {
      const exp = g.expect[t];
      if (exp !== undefined) {
        const sn = snapshotOf(st);
        const h = snapshotHash(sn, st.seed);
        const digest = sha(JSON.stringify(sn)).slice(0, 16);
        goldenLines.push(`${g.id} @${t}: hash=${h} snap=${digest}`);
        checked++;
        if (h !== exp[0] || digest !== exp[1]) {
          mismatches++;
          R.info(`РАСХОЖДЕНИЕ плоской регресс: ${g.label} @${t}: hash ${h} (эталон ${exp[0]}), snap ${digest} (эталон ${exp[1]})`, '');
        }
      }
      if (t === g.ticks) break;
      stepSim(st, g.script ? g.script(t) : []);
    }
  }
  // Пересъём эталонов (легальная смена хеша плоского Рейда — тег/PROTOCOL_VERSION
  // одним коммитом, architect): node tests/sim/aura-smoke.mjs --golden
  if (process.argv.includes('--golden')) {
    console.log('\n-- ЭТАЛОНЫ плоской регресс (перенести в GOLDEN.expect) --');
    for (const line of goldenLines) console.log(line);
  }
  R.ok(`ПЛОСКАЯ РЕГРЕСС: Рейд без огня — эталоны state/3 (SUMWOLF-308) на всех точках: хеш отличается от develop только строкой тега, в снапшоте — постоянный пустой канал fx:[], ${checked} контрольных точек`, checked === 15 && mismatches === 0, `${checked - mismatches}/${checked}`);
}

// ---------- E. Детерминизм на огненной сцене ----------
R.section('E. Детерминизм на огненной сцене (ADR-0002)');
{
  const FIRE_RAID = raid(
    [
      { kind: 'raider', x: 5.5, y: 2.5, spark: true },
      { kind: 'soldier', x: 12.5, y: 6.5, spark: true },
      { kind: 'raider', x: 15.5, y: 2.5 },
      { kind: 'puppet', x: 16.5, y: 6.5, wave: 'wave-1' },
    ],
    FIRE_MAP,
    { x: 4.5, y: 6.5, angle: 0 },
    { x: 1.5, y: 2.5 },
  );
  const runRaid = (mod, seed = 7) => {
    const sim = new mod.sim.Sim(seed, FIRE_RAID, 'assault');
    const hashes = [];
    const inFire = [];
    const seen = new Set();
    for (let t = 0; t < 600; t++) {
      sim.apply({ kind: 'move', dir: t % 100 < 60 ? 1 : 0 });
      if (t % 90 === 0) sim.apply({ kind: 'angleDelta', delta: Math.PI / 5 });
      if (t >= 200 && t % 20 === 0) sim.apply({ kind: 'trigger', held: t % 40 === 0 });
      sim.update(TICK_MS);
      if ((t + 1) % 60 === 0) hashes.push(sim.stateHash());
      const sn = sim.getSnapshot();
      for (const p of sn.players) if (mod.world.isFireCell(sn.map, Math.floor(p.x), Math.floor(p.y))) seen.add(`player@${t}`);
      for (const e of sn.entities) if (!e.dead && e.kind !== 'item' && mod.world.isFireCell(sn.map, Math.floor(e.x), Math.floor(e.y))) seen.add(`${e.kind}#${e.id}@${t}`);
    }
    return { hashes, inFire: [...seen], outcome: sim.getSnapshot().outcome };
  };
  const a = runRaid(m);
  const b = runRaid(m);
  const same = a.hashes.filter((h, i) => h === b.hashes[i]).length;
  R.ok('два прогона огненной сцены (2 Искры, рейдер, кукла, Штурмовик с командами, 600 тиков): хеши одинаковы на 10 контрольных тиках', same === 10 && a.hashes.length === 10, `${same}/10: ${a.hashes.join(' ')}`);
  const mm = await bundle(OUT_MIN, true, { sim: 'src/sim/sim.ts', world: 'src/sim/world.ts' });
  const c = runRaid(mm);
  R.ok('minify-бандл того же кода — те же 10 хешей', c.hashes.every((h, i) => h === a.hashes[i]), c.hashes.join(' '));
  const d = runRaid(m, 8);
  R.ok('другой сид — другие хеши (сцена живая: огонь не съедает случайность)', d.hashes.every((h, i) => h !== a.hashes[i]), d.hashes.slice(0, 3).join(' '));
  R.ok('никто из тел (оперативник, враги) за 600 тиков не входит в клетку огня', a.inFire.length === 0 && c.inFire.length === 0, a.inFire.join(' '));
  R.info('исход Рейда сцены за 600 тиков (undefined — идёт)', String(a.outcome));
  R.info('хеши огненной сцены (сид 7): ', a.hashes.join(' '));
}

const ok = R.finish();
process.exit(ok ? 0 : 1);
