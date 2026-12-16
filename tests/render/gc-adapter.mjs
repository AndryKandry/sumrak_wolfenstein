/**
 * GC-проба адаптера спрайтов (SUMWOLF-384) — изолированный детерминированный
 * замер аллокаций. Запускается смоуком движка (tests/render/engine-smoke.mjs,
 * пины GCA) как ДОЧЕРНИЙ ПРОЦЕСС (execFileSync) на том же собранном бандле
 * (tmp/engine-smoke) с --max-semi-space-size=1 и --no-concurrent-recompilation
 * (задаёт родитель); метод — tests/render/gc-a5.mjs и A-секция смоука wiring
 * (SUMWOLF-379): прогрев тем же замыканием, ТРИ окна, пин берёт МИНИМУМ;
 * калибровка — эталон обязан ловиться в каждом окне.
 *
 * ДВА ЗАПУСКА — два дочерних процесса (SUMWOLF-390): без флага — эталон, FLAT,
 * RAMP; с `--tick-only` — эталон, RAMP_TICK. Аргумент сценария идёт ПОСЛЕ пути
 * скрипта (`node … tests/render/gc-adapter.mjs --tick-only`): раньше пути
 * node разбирает его как неизвестный флаг V8 и падает с кодом 9.
 * Почему сценарий с идущим тиком нельзя мерить третьим окном того же
 * процесса: инлайнер TurboFan решает, встроить ли вызов, по частоте места
 * вызова — вызовы callee / вызовы caller
 * (--min-inlining-frequency, 0.15). В общем процессе FLAT и RAMP (тик не
 * задан) зовут glideZ ~35 млн раз без единого вызова approachHeight — тот
 * начинает зваться только в RAMP_TICK. Перекомпиляция glideZ после деопта
 * («field type constness changed» — первое setTick) застаёт эту частоту то
 * выше порога, то ниже — смотря когда успела фоновая компиляция; ниже —
 * approachHeight остаётся настоящим вызовом с double-аргументами, V8 боксит
 * их в HeapNumber: ~48 GC в КАЖДОМ из трёх окон, минимум по окнам не спасает.
 * Тот же шум тайминга двигает и бюджет инлайнинга цепочки floorZ →
 * heightAtPoint (~10 GC). Обе меры — к методике замера, не к движку и не к
 * порогу: сценарий с тиком — свой процесс (частота approachHeight ≈ 1 с
 * первого кадра), компиляция — синхронная (момент и решения инлайнера не
 * зависят от загрузки машины). Калибровка режимов (замеры на копиях пробы):
 * --min-inlining-frequency=0.9 в общем процессе → 48/48/47;
 * --max-inlined-bytecode-size-cumulative=500 в процессе одного тика →
 * 10/9/9. После разделения и синхронной компиляции: прямые запуски детей —
 * сценарий с тиком 12/12, без тика 12/12; полный смоук движка — 16/16
 * прогонов (6 под загрузкой CPU, время кадра ×2,4), все окна 0/0/0.
 *
 * Что меряет: SnapshotWorld.sprites() — место placeEntity (кадр состояния и
 * вспышка попадания по врагам), placeShot («Шары» с высотой полёта и без),
 * placeFx (сегменты струи), placeDecay (призрак распада Силового поля) — на
 * 87 сущностях трёх карт записи (живой враг с hp/maxHp/alerted, кукла с
 * puppetState, труп, предмет, Силовое поле). До правки высота тела шла
 * аргументами place → glideZ → floorZ и возвратом обратно: вызов floorZ двумя
 * double-аргументами из встроенной glideZ оставался неинлайненым, и V8 боксил
 * оба в HeapNumber на каждом теле каждого кадра — ВЕСЬ остаток GC кадра.
 *  FLAT       — плоская карта, замороженный снапшот (тик не задан).
 *  RAMP       — карта с Рампой и Сектором высоты, замороженный снапшот:
 *               непрерывная высота полями (heightAtPoint).
 *  RAMP_TICK  — та же карта, тик идёт (+1 на вызов): каждое тело каждым кадром
 *               проходит шаг кривой доката (approachHeight). Отдельный процесс
 *               `--tick-only` (SUMWOLF-390, ниже).
 * Эталон HEAD (та же проба, движок до правки): FLAT 165 / RAMP 218 /
 * RAMP_TICK 170 GC за окно 60 000 вызовов sprites() — устойчивая аллокация
 * ≈ 2,9 КБ на вызов (пины GCA2–GCA4 engine-smoke, «HEAD: …»).
 *
 * Вывод: `GCA_FLAT=<минимум по 3 окнам>`, `GCA_RAMP=…` (процесс без флага),
 * `GCA_RAMP_TICK=…` (процесс `--tick-only`), справочно окна каждого и
 * `GCA_ETALON_WINDOWS=…` (в каждом процессе свой); без флага ещё
 * `GCA_SPRITES=<число спрайтов>`, `GCA_RAMP_LIFTED=<спрайтов на непрерывной
 * высоте>`. Код возврата 1, если минимум сценария процесса не ноль (или путь
 * выродился — тогда «неизвестно» в поле первого пина сценария).
 * Окно n = 60 000: при semi-space 1 МБ одна аллокация на вызов (~16 Б ×
 * 60 000 ≈ 1 МБ) будит Scavenge в каждом окне.
 */
import url from 'node:url';
import nodePath from 'node:path';

const OUT = nodePath.resolve(nodePath.dirname(url.fileURLToPath(import.meta.url)), '../../tmp/engine-smoke');
const load = (name) => import(url.pathToFileURL(nodePath.resolve(OUT, `${name}.mjs`)).href);

/** Сценарий процесса: `--tick-only` — только эталон и RAMP_TICK (SUMWOLF-390, шапка). */
const TICK_ONLY = process.argv.includes('--tick-only');
/** Поле, которое роняет «неизвестно», — первый пин сценария этого процесса. */
const LEAD = TICK_ONLY ? 'GCA_RAMP_TICK' : 'GCA_FLAT';

let gcEvents = 0;
const { PerformanceObserver } = await import('node:perf_hooks');
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const engine = await load('engine');
const spriteAssets = await load('sprites');
const { SnapshotWorld, createCombatAges } = engine;
const table = spriteAssets.createSpriteTable();

/** Карта-комната с рампой; сектора высот — по флагу. */
const makeMap = (heights) => {
  const W = 26;
  const H = 12;
  const cells = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.push(y === 0 || y === H - 1 || x === 0 || x === W - 1 ? 1 : 0);
  const zones = [{ zone: 'A', rects: [{ x: 0, y: 0, w: W, h: H }] }];
  if (!heights) return { width: W, height: H, cells, zones };
  const floorH = new Uint8Array(W * H);
  const ceilH = new Uint8Array(W * H).fill(16);
  for (let y = 1; y < H - 1; y++) for (let x = 10; x < 18; x++) floorH[y * W + x] = 6;
  for (let y = 1; y < H - 1; y++) for (let x = 18; x < W - 1; x++) floorH[y * W + x] = 3;
  const RAMP = { axis: 'x', from: 0, to: 6, x: 8, y: 1, w: 2, h: H - 2 };
  const rampId = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 8; x < 10; x++) rampId[y * W + x] = 1;
  return { width: W, height: H, cells, zones, floorH, ceilH, rampId, ramps: [RAMP] };
};

/**
 * Сущности — три карты записи, как у sim (toEntitySnapshot): базовая (предмет,
 * поле, труп), живой враг (+hp/maxHp/alerted), кукла (+puppetState).
 */
const makeEntities = () => {
  const living = ['raider', 'soldier', 'puppet', 'raider', 'highlander'];
  const plain = ['item:medkit', 'item:pass', 'field', 'item:evac', 'item:ammo'];
  const out = [];
  for (let i = 0; i < 87; i++) {
    const kind = i % 4;
    const x = 2.37 + ((i * 0.317) % 21);
    const y = 1.63 + ((i * 0.731) % 9);
    if (kind === 3) {
      // Труп: базовая карта записи, падение дошло до конца.
      out.push({ id: i + 1, kind: 'enemy', x, y, angle: 0.3, spriteKey: 'raider', anim: 'death', animPhase: 1, dead: true });
    } else if (kind === 2) {
      const e = { id: i + 1, kind: 'item', x, y, angle: 0, spriteKey: plain[i % plain.length], anim: 'idle', animPhase: 0, dead: false };
      if (e.spriteKey === 'field') e.kind = 'field';
      out.push(e);
    } else {
      const e = { id: i + 1, kind: 'enemy', x, y, angle: 1.1, spriteKey: living[i % living.length], anim: 'walk', animPhase: (i % 7) / 7, dead: false };
      e.hp = 20 + (i % 60);
      e.maxHp = 100;
      e.alerted = (i & 1) === 0;
      if (e.spriteKey === 'puppet') e.puppetState = 'chase';
      out.push(e);
    }
  }
  return out;
};
const FIELD_ID = 900001;
const entities = makeEntities();
const shots = [
  { id: 700001, x: 6.5, y: 5.5, z: 0.5, spriteKey: 'projectile:ball' },
  { id: 700002, x: 9.2, y: 4.1, z: 0.9, spriteKey: 'projectile:ball' },
];
const fx = [0.5, 0.8, 1.1].map((z, i) => ({ x: 12.5 + i * 0.4, y: 6.5, z, angle: 0, spriteKey: 'fx:preacher-jet' }));
const ZONES = [{ zone: 'A', floor: 0x3a4a3a, ceiling: 0x202830 }];

const makeWorld = (heights) => {
  const world = new SnapshotWorld(table, ZONES);
  world.setMap(makeMap(heights));
  return world;
};
const flat = makeWorld(false);
const ramp = makeWorld(true);

/** Возрасты боя кадра: вспышка удара по полю и призрак распада (placeDecay). */
const agesOf = () => {
  const combat = createCombatAges();
  combat.fieldHits.begin(1000);
  combat.fieldHits.set(FIELD_ID, 2);
  combat.fieldDecays.add(FIELD_ID, 9.5, 5.5, 5);
  return combat;
};
const flatAges = agesOf();
const rampAges = agesOf();
const NO_LEAD = undefined;
const call = (world, combat) => world.sprites(entities, shots, combat.enemyHits, undefined, undefined, NO_LEAD, combat, fx);

// Контроль невырожденности: все пути записи дали спрайты, на рампе тела стоят
// на непрерывной высоте (пол входа рампы — не номинал клетки).
const flatCount = call(flat, flatAges).length;
const rampList = call(ramp, rampAges);
let lifted = 0;
for (let i = 0; i < rampList.length; i++) if (rampList[i].z !== 0 && rampList[i].z !== 0.375 && rampList[i].z !== 0.1875) lifted++;
if (flatCount !== entities.length + shots.length + fx.length + 1 || lifted === 0) {
  console.log(`${LEAD}=неизвестно (спрайтов ${flatCount} из ${entities.length + shots.length + fx.length + 1}; на непрерывной высоте ${lifted})`);
  process.exit(1);
}

let sink = 0; // приёмник — Smi: накопление пикселя или длины в переменную модуля само боксит
let clock = 2000;
const bodies = {
  FLAT: () => {
    sink = (sink ^ call(flat, flatAges).length) & 0xffff;
  },
  RAMP: () => {
    sink = (sink ^ call(ramp, rampAges).length) & 0xffff;
  },
  RAMP_TICK: () => {
    ramp.setTick(clock++); // тик идёт: каждое тело каждым кадром — шаг кривой доката
    sink = (sink ^ call(ramp, rampAges).length) & 0xffff;
  },
};
const N = 60000;
/** Числа GC в каждом из трёх окон по n вызовам body(n); прогрев — тем же body. */
const windows = async (body, n) => {
  for (let i = 0; i < Math.min(n, 20000); i++) body(i);
  const counts = [];
  for (let w = 0; w < 3; w++) {
    await tick();
    await tick();
    const before = gcEvents;
    for (let i = 0; i < n; i++) body(i);
    await tick();
    await tick();
    counts.push(gcEvents - before);
  }
  return counts;
};
const min = (counts) => Math.min(...counts);

// Калибровка — первой (после аллоцирующего цикла young generation растёт):
// эталон обязан ловиться в каждом окне, иначе минимум по окнам ослеп.
const box = { value: null };
const etalon = await windows((i) => {
  box.value = { v: i }; // объект уходит из цикла — скалярной замены нет (эталон A0 смоука wiring)
}, N);
if (min(etalon) < 1) {
  console.log(`${LEAD}=неизвестно (эталон не пойман в каждом окне: ${etalon.join('/')})`);
  process.exit(1);
}
// Сценарий с идущим тиком — только в своём процессе (SUMWOLF-390, шапка): в
// общем его частота места вызова approachHeight дробная — зависит от того,
// сколько нетиковых вызовов glideZ ей предшествовало, и от тайминга компиляции.
if (TICK_ONLY) {
  const rampTickWins = await windows(bodies.RAMP_TICK, N);
  console.log(`GCA_RAMP_TICK=${min(rampTickWins)}`);
  console.log(`GCA_RAMP_TICK_WINDOWS=${rampTickWins.join('/')}`);
  console.log(`GCA_ETALON_WINDOWS=${etalon.join('/')}`);
  process.exit(min(rampTickWins) === 0 ? 0 : 1);
}

const flatWins = await windows(bodies.FLAT, N);
const rampWins = await windows(bodies.RAMP, N);

console.log(`GCA_FLAT=${min(flatWins)}`);
console.log(`GCA_FLAT_WINDOWS=${flatWins.join('/')}`);
console.log(`GCA_RAMP=${min(rampWins)}`);
console.log(`GCA_RAMP_WINDOWS=${rampWins.join('/')}`);
console.log(`GCA_ETALON_WINDOWS=${etalon.join('/')}`);
console.log(`GCA_SPRITES=${flatCount}`);
console.log(`GCA_RAMP_LIFTED=${lifted}`);
process.exit(min(flatWins) === 0 && min(rampWins) === 0 ? 0 : 1);
