/**
 * Смоук КРОМКИ ПАДЕНИЯ (FALL, SUMWOLF-315, [К] §3А.1) и РАМП-СИМ (ADR-0011
 * §А/§Б, SUMWOLF-314-Ф1). Запуск:
 *   node tests/sim/fall-smoke.mjs
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-f1/fall-smoke), проверки — в node.
 * Мир — фикстуры, собранные руками (MapSnapshot с floorH / ceilH; рампы —
 * ramps + rampId руками, компилятор content — Ф2). Плоские и высотные смоуки
 * (детерминизм 264, высоты 153, ИИ 579) от этой сцены не зависят и не правятся:
 * их побайтный регресс — отдельное требование (сверено в отчёте).
 *
 * Блоки:
 *  A. Кромка-падение ([К] ПАД-1/ПАД-2/ПАД-3): спуск больше Ступени — не барьер
 *     для того, кому падение разрешено (оперативник: slide allowFall), а сход
 *     с высоты; по умолчанию геометрия строга (путь, спавны, ИИ — прежние);
 *     Восхождение больше Ступени — стена для всех. Шкала урона: 16 → 6,
 *     24 → 18, 32 → 30, 48 → 54 (репер ПАД-3), порог 12 включительно — 0,
 *     6 и 11 — без урона; урон через общий конвейер damagePlayer С Бронёй
 *     (Воин Ордена: floor(54 × 0,70) = 37, [К] вердикт), смерть — штатный
 *     исход 'death' (killOperative), событие playerHit от точки приземления.
 *  B. ИИ-осторожность ([К] ПАД-4/ПАД-4b): патруль с кромки не сходит; в погоне
 *     спрыгивает к цели ниже только при прямой видимости и перепаде ≤ 24;
 *     выше — «стоит у кромки, как у стены»; без прямой видимости — стоит;
 *     боссам запрещено всегда (bossDescendForbidden); лестница/рампа
 *     предпочтительны — по ступеням, без прыжка (ADR-0011 §Б).
 *  C. Рампы-сим (ADR-0011 §А/§Б, 314-Ф1): floorHeightAt — непрерывный пол
 *     (binary64, дробные Единицы), floorLowAt/floorHighAt — интервал пола
 *     клетки, правило Ступени по краям клетки (рампа проходима геометрией),
 *     глаз и тела на рампе без скачков, граф пути ведёт по рампе и НЕ ведёт
 *     с кромки, LOS по концам отрезка клетки (§Б.3 — точное правило, не
 *     консервативное), снаряд над рампой и о её грань, хеш — условная секция
 *     («нет рамп ≡ нет байт», тег state/3 не двигается), детерминизм на
 *     рамповой сцене.
 *  D. Данные: raid-1 — плоский регресс (floorHeightAt ≡ floorHAt, рамп нет);
 *     R1 «Краков» — рампы content Ф2 (SUMWOLF-314): формула рампы в границах
 *     клетки, достижимость строгим ребром sim — 960 свободных / 953 достижимых
 *     (риг r1-skeleton: 7 клеток парапета; кромки рёбра не дают).
 *  Е6/Е7. Посадка после падения (SUMWOLF-324/378): выталкивание из следа
 *     кромки — тело в законном положении и не в клине: угол двух стен, центр
 *     ровно на грани, одиночная стена; класс — на настоящих картах
 *     R1/R3/R4/R8/R9, телом оперативника и спрыгивающего врага.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter, sha } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-f1', 'fall-smoke');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  world: 'src/sim/world.ts',
  collision: 'src/sim/collision.ts',
  rays: 'src/sim/rays.ts',
  path: 'src/sim/path.ts',
  perseus: 'src/sim/perseus.ts',
  combat: 'src/sim/combat.ts',
  hash: 'src/sim/hash.ts',
  ai: 'src/sim/ai.ts',
  stats: 'src/sim/data/stats.ts',
  raidMap: 'src/sim/data/raid-map.ts',
  krakowMap: 'src/sim/data/krakow-map.ts',
  corsairMap: 'src/sim/data/corsair-ship-map.ts',
  hiroshimaMap: 'src/sim/data/hiroshima-map.ts',
  // SUMWOLF-378: R3/R4 — систематические углы клина (Е7).
  highlandMap: 'src/sim/data/highland-map.ts',
  uralMap: 'src/sim/data/ural-map.ts',
  types: 'src/sim/types.ts',
};

async function bundle(out, entries) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      lib: { entry: entries, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(entries)) mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  return mod;
}

const R = makeReporter('СМОУК КРОМКИ ПАДЕНИЯ И РАМП SUMWOLF-315/314-Ф1');
const m = await bundle(OUT, ENTRIES);
const { stepSim, TICK_MS } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { floorHeightAt, floorLowAt, floorHighAt, floorHAt, floorUnder, eyeAt, isPassableCell } = m.world;
const { slide, isFree, BODY_RADIUS, MOVED_NONE } = m.collision;
const { lineClear, rayHitCell } = m.rays;
const { PathFields, STEP_NONE } = m.path;
const { stepProjectiles } = m.perseus;
const { damageEnemyByWorld, killEnemyByWorld } = m.combat;
const { snapshotHash } = m.hash;
const { alertByPain } = m.ai;
const { FALL, HEIGHTS, PLAYER, ENEMIES } = m.stats;
const { createRaidMap } = m.raidMap;
const { createKrakowRaidMap } = m.krakowMap;
const { createCorsairShipRaidMap } = m.corsairMap;
const { createHiroshimaRaidMap } = m.hiroshimaMap;
const { createHighlandRaidMap } = m.highlandMap;
const { createUralRaidMap } = m.uralMap;
const { HEIGHT_UNITS_PER_CELL } = m.types;

// ---------- фабрики фикстур ----------

/** Сетка стен по строкам-легенде: '#' — стена, остальное — пол. */
function grid(rows, w, h) {
  if (rows.length !== h || rows.some((r) => r.length !== w)) throw new Error('фикстура: размеры строк');
  const cells = new Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells[y * w + x] = rows[y][x] === '#' ? 1 : 0;
  return cells;
}

/**
 * Плато с кромкой: 12×8; плато x=1..4, y=1..3 на высоте `drop`, всё остальное —
 * пол 0. Потолки высокие (плато 96, зал 48): лучи глаз и ХОД по верхнему ярусу
 * не должны упираться в потолок — блок проверяет только перепад.
 */
function plateauMap(drop) {
  const rows = [
    '############',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '############',
  ];
  const w = 12;
  const h = 8;
  const cells = grid(rows, w, h);
  const floorH = new Uint8Array(w * h);
  const ceilH = new Uint8Array(w * h).fill(48);
  const ceilTop = drop + 48 <= 255 ? drop + 48 : 255;
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 4; x++) {
      if (cells[y * w + x] !== 0) throw new Error('фикстура: плато накрывает стену');
      floorH[y * w + x] = drop;
      ceilH[y * w + x] = ceilTop; // просвет ≥ 16 на любом перепаде
    }
  }
  return { width: w, height: h, cells, zones: [], floorH, ceilH };
}

/** Рейд из карты и спавнов — та же форма, что у данных Рейда. */
function raid(map, spawns, playerSpawn) {
  return {
    map,
    doors: [],
    spawns,
    playerSpawns: [playerSpawn ?? { x: 2.5, y: 2.5, angle: 0 }],
    evacPos: { x: 8.5, y: 5.5 },
    passTiers: {},
    secrets: [],
  };
}

/**
 * РАМПОВАЯ СЦЕНА (ADR-0011 §А): 16×10. Рампа вдоль x: клетки x=1..6, y=1..3,
 * пол 0 → 9 (подъём 1,5 ед/клетку ≤ Ступени 3); верхний пол 9 — x=7..9, y=1..3
 * (стык непрерывен: to = 9); кромка с верхнего пола вниз (перепад 9) — x=10.
 * Потолок 48 всюду. rampId: 1 на клетках рампы; floorH рамповых клеток — «от»
 * (дубль для хеша; sim читает рамповые клетки только функцией).
 */
function rampMap() {
  const rows = [
    '################',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '################',
  ];
  const w = 16;
  const h = 10;
  const cells = grid(rows, w, h);
  const floorH = new Uint8Array(w * h);
  const ceilH = new Uint8Array(w * h).fill(48);
  const rampId = new Uint8Array(w * h);
  for (let y = 1; y <= 3; y++) {
    for (let x = 7; x <= 9; x++) floorH[y * w + x] = 9; // верхний пол, стык с рампой непрерывен
    for (let x = 1; x <= 6; x++) {
      floorH[y * w + x] = 0; // «от» рампы
      rampId[y * w + x] = 1;
    }
  }
  return {
    width: w,
    height: h,
    cells,
    zones: [],
    floorH,
    ceilH,
    ramps: [{ axis: 'x', from: 0, to: 9, x: 1, y: 1, w: 6, h: 3 }],
    rampId,
  };
}

/** Шаг сценария: команды тика → шаг → снапшот. */
function play(state, script, ticks, onTick) {
  const snaps = [];
  for (let t = 0; t < ticks; t++) {
    stepSim(state, script(t));
    const snap = snapshotOf(state);
    snaps.push(snap);
    onTick?.(t, state, snap);
  }
  return snaps;
}

/** Прогон падения оперативника с плато `drop`: тик схода, событие playerHit (урон, код), HP, Щит, исход. */
function runFall(drop, cls = '', difficulty = undefined) {
  const map = plateauMap(drop);
  const s = createSimState(7, raid(map, [], { x: 2.5, y: 2.5, angle: 0 }), cls, [], difficulty);
  let dropTick = -1;
  let eventDamage = null;
  let eventLost = null;
  let eventCause = null;
  play(s, (t) => (t < 80 ? [{ kind: 'move', dir: 1 }] : []), 80, (t, st, snap) => {
    if (dropTick < 0 && floorUnder(map, st.players[0].x, st.players[0].y) === 0) dropTick = t;
    const hit = snap.events.find((e) => e.kind === 'playerHit');
    if (hit !== undefined && eventDamage === null) {
      eventDamage = hit.damage;
      eventLost = hit.hpLost;
      eventCause = hit.cause;
    }
  });
  const p = s.players[0];
  return { dropTick, eventDamage, eventLost, eventCause, hp: p.hp, x: p.x, outcome: s.outcome, shield: p.resource };
}

// ---------- A. Кромка-падение ----------
R.section('A. Кромка-падение ([К] ПАД-1/2/3; world.ts, collision.ts, player.ts)');
{
  const MAP16 = plateauMap(16);
  // 1. Геометрия по умолчанию строга: спуск больше Ступени — стена (прежнее
  //    поведение пути/спавнов/ИИ; slide без allowFall — бит в бит прежний).
  const b = { x: 4.8, y: 2.5, radius: BODY_RADIUS };
  const blocked = slide(b, 0.05, 0, MAP16, [], null);
  R.ok('по умолчанию (allowFall нет) кромка 16 — стена: тело не сходит (slide, прежний вызов)', blocked === MOVED_NONE && b.x === 4.8);
  R.ok('isFree без allowFall у кромки — занято; с allowFall — свободно (кромка легальна для падающего тела)', isFree(MAP16, 5.05, 2.5, 0.2, [], null, null, 16) === false && isFree(MAP16, 5.05, 2.5, 0.2, [], null, null, 16, true) === true);
  // 2. Восхождение больше Ступени — стена и с разрешением падения (правило
  //    подъёма не тронуто: FALL открывает только ВНИЗ).
  const up = { x: 5.8, y: 2.5, radius: BODY_RADIUS };
  let upSteps = 0;
  for (let i = 0; i < 40; i++) if (slide(up, -0.05, 0, MAP16, [], null, true) !== MOVED_NONE) upSteps++;
  R.ok(`подъём 16 > Ступени — стена даже с allowFall: тело остановлено у грани (x ≈ 5,2), пол 0 — Восхождение без изменений (SUMWOLF-315 п. 4)`, upSteps > 0 && up.x <= 5.2 + 1e-9 && up.x > 5.1 && floorUnder(MAP16, up.x, up.y) === 0, `шагов ${upSteps}, x = ${up.x.toFixed(3)}`);
  R.ok('перепад 3 — ступень проходится в обе стороны, как прежде (контроль ВЫ-1)', (() => {
    const m3 = plateauMap(3);
    const t = { x: 5.3, y: 2.5, radius: BODY_RADIUS };
    let moved = 0;
    for (let i = 0; i < 20; i++) if (slide(t, -0.05, 0, m3, [], null, true) !== MOVED_NONE) moved++;
    return moved === 20 && floorUnder(m3, t.x, t.y) === 3;
  })());

  // 3. Оперативник сходит с кромки 16: пол скачет 16 → 0, урон 6 по ПАД-2.
  //    Скрипт: лицом на восток, вперёд до схода и после; интент живёт до нуля.
  const f16 = runFall(16);
  R.ok(`перепад 16: оперативник сошёл с кромки (пол 16 → 0 на тике ${f16.dropTick}) и получил 6 HP по ПАД-2 (floor((16−12)×3/2))`, f16.dropTick > 0 && f16.hp === 94 && f16.eventDamage === 6 && f16.eventLost === 6, `тик ${f16.dropTick}, событие ${f16.eventDamage}, HP ${f16.hp}, исход ${f16.outcome}`);
  R.ok('событие playerHit — от точки приземления (from = позиция тела), код причины fall (SUMWOLF-320)', (() => {
    const map = plateauMap(16);
    const s = createSimState(7, raid(map, [], { x: 2.5, y: 2.5, angle: 0 }));
    let hit0 = null;
    play(s, (t) => (t < 80 ? [{ kind: 'move', dir: 1 }] : []), 80, (t, st, snap) => {
      const hit = snap.events.find((e) => e.kind === 'playerHit');
      if (hit !== undefined && hit0 === null) hit0 = { hit, px: st.players[0].x, py: st.players[0].y };
    });
    return hit0 !== null && hit0.hit.fromX === hit0.px && hit0.hit.fromY === hit0.py && hit0.hit.cause === 'fall';
  })());
  // 4. Шкала ПАД-2 по [К]: 24 → 18, 32 → 30, 48 → 54 (репер ПАД-3).
  const scale = [[24, 18], [32, 30], [48, 54]];
  for (const [drop, dmg] of scale) {
    const r = runFall(drop);
    R.ok(`шкала ПАД-2: перепад ${drop} → ${dmg} HP (репер ${drop === 48 ? 'ПАД-3: 48 = 54' : `[К] ${drop}`})`, r.hp === 100 - dmg && r.eventDamage === dmg, `HP ${r.hp}, событие ${r.eventDamage}`);
  }
  // 5. Порог ПАД-1: 12 включительно — 0 (не > порога), 6 и 11 — без урона,
  //    13 — первый ранящий (floor(1×1,5) = 1).
  for (const drop of [6, 11, 12]) {
    const r = runFall(drop);
    R.ok(`порог ПАД-1: перепад ${drop} ≤ порога 12 — сход без урона (шаг вниз с табуретки)`, r.hp === 100 && r.eventDamage === null, `HP ${r.hp}, тик ${r.dropTick}`);
  }
  const f13 = runFall(13);
  R.ok('первый ранящий перепад — 13: floor((13−12)×3/2) = 1 HP', f13.hp === 99 && f13.eventDamage === 1, `HP ${f13.hp}, событие ${f13.eventDamage}`);
  // 6. Броня — armor-шаг конвейера ([К] ПАД-3; architect-развилка 2026-12-06):
  //    Воин Ордена (armorPct 30, Щит ПОЛОН — среда не тратит Щит, конвейер
  //    атаки не среды), перепад 48 → floor(54 × 0,70) = 37 — HP 63, пример [К]
  //    дословно; Щит Сил остаётся полным.
  const w = runFall(48, 'warrior');
  R.ok('Броня: Воин Ордена (Броня 30), перепад 48 → floor(54 × 0,70) = 37 — HP 63, Щит Сил не тронут ([К] ПАД-3)', w.hp === 63 && w.eventDamage === 37 && w.shield === 50, `HP ${w.hp}, событие ${w.eventDamage}, Щит ${w.shield}`);
  // 7. Смерть от падения — штатный исход: перепад 96 → 126 HP → HP 0 → 'death'.
  const dead = runFall(96);
  R.ok('смерть от падения — штатный исход death (killOperative, не «минуя HP»)', dead.outcome === 'death' && dead.hp === 0, `HP ${dead.hp}, исход ${dead.outcome}`);
}

// ---------- B. ИИ-осторожность ----------
R.section('B. ИИ-осторожность ([К] ПАД-4/ПАД-4b; ai.ts)');
{
  // Плато 16: кукла-страхующая на плато, оперативник внизу восточнее. Куклу
  // активирует смок напрямую (подход ≤ 3 кл в фикстуре не достигается).
  const jumpScene = (drop, wall = false) => {
    const rows = [
      '################',
      '#..............#',
      '#..............#',
      '#..............#',
      '#..............#',
      '#..............#',
      '#..............#',
      '################',
    ];
    const w = 16;
    const h = 8;
    const cells = grid(rows, w, h);
    if (wall) cells[2 * w + 5] = 1; // стена в (5,2) — закрывает луч глаз
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(48);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) {
      floorH[y * w + x] = drop;
      ceilH[y * w + x] = 96;
    }
    return { width: w, height: h, cells, zones: [], floorH, ceilH };
  };
  const puppetOn = (map, x, y, player = { x: 8.5, y: 2.5, angle: Math.PI }) => {
    const s = createSimState(11, raid(map, [{ kind: 'puppet', x, y, insurance: true }], player));
    const puppet = s.entities.find((e) => e.kind === 'puppet');
    puppet.puppetState = 'active'; // смок активирует куклу напрямую (подхода в фикстуре нет)
    return { s, puppet };
  };
  // 1. Погоня, перепад 16 ≤ ПАД-4 (24), цель ниже и в прямой видимости — СПРЫГНУЛА.
  {
    const map = jumpScene(16);
    const { s, puppet } = puppetOn(map, 2.5, 2.5);
    let landed = -1;
    play(s, () => [], 240, (t) => {
      if (landed < 0 && floorUnder(map, puppet.x, puppet.y) === 0) landed = t;
    });
    R.ok(`ПАД-4, перепад 16 ≤ 24, цель ниже видна: кукла спрыгнула к цели (пол 0 на тике ${landed})`, landed > 0 && puppet.x > 4.99, `тик ${landed}, x = ${puppet.x.toFixed(3)}, HP цели ${s.players[0].hp}`);
  }
  // 2. Погоня, перепад 32 > ПАД-4 — «стоит у кромки, как у стены».
  {
    const map = jumpScene(32);
    const { s, puppet } = puppetOn(map, 2.5, 2.5);
    let crossed = 0;
    play(s, () => [], 300, () => {
      if (floorUnder(map, puppet.x, puppet.y) !== 32 || puppet.x > 4.99) crossed++;
    });
    R.ok('ПАД-4, перепад 32 > 24: кукла стоит у кромки (пол 32, за границу не сошла ни разу)', crossed === 0, `нарушений ${crossed}, x = ${puppet.x.toFixed(3)}`);
  }
  // 3. Погоня (тревога от боли — позиция известна), но прямой видимости нет
  //    (стена в (5,2)): не спрыгивает.
  {
    const map = jumpScene(16, true);
    const { s, puppet } = puppetOn(map, 2.5, 2.5);
    alertByPain(puppet, puppet.ai, 0, 0, 8.5, 2.5);
    let crossed = 0;
    play(s, () => [], 300, () => {
      if (floorUnder(map, puppet.x, puppet.y) !== 16 || puppet.x > 4.99) crossed++;
    });
    R.ok('ПАД-4: цель известна (тревога), но прямой видимости нет — кукла не спрыгивает', crossed === 0 && (puppet.ai.mode === 'chase' || puppet.ai.mode === 'search'), `нарушений ${crossed}, режим ${puppet.ai.mode}`);
  }
  // 4. Боссам запрещено всегда ([К] ПАД-4b bossDescendForbidden): Кукловод на
  //    кромке с идеальными условиями (цель ниже, видна, перепад 16 ≤ 24) стоит.
  {
    const map = jumpScene(16);
    const s = createSimState(11, raid(map, [{ kind: 'puppeteer', x: 2.5, y: 2.5 }], { x: 8.5, y: 2.5, angle: Math.PI }));
    const boss = s.entities.find((e) => e.kind === 'puppeteer');
    let crossed = 0;
    play(s, () => [], 300, () => {
      if (floorUnder(map, boss.x, boss.y) !== 16 || boss.x > 4.99) crossed++;
    });
    R.ok('ПАД-4b: Кукловод у кромки не спрыгивает (bossDescendForbidden) — стоит и бьёт с поста', crossed === 0 && boss.ai.mode === 'chase', `нарушений ${crossed}, режим ${boss.ai.mode}, HP цели ${s.players[0].hp}`);
  }
  // 5. Патруль с кромки не сходит: рейдер-бродяга один на плато (оперативник
  //    замурован — тревоги нет), 600 тиков блуждания по сиду.
  {
    const rows = [
      '############',
      '#....#.....#',
      '#....#.....#',
      '#....#.....#',
      '#....#.q...#',
      '#....#.....#',
      '############',
    ];
    const w = 12;
    const h = 7;
    const cells = grid(rows, w, h);
    cells[4 * w + 8] = 0; // «q» — метка комнаты оперативника: клетка (8,4)
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(48);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) {
      floorH[y * w + x] = 16;
      ceilH[y * w + x] = 96;
    }
    const map = { width: w, height: h, cells, zones: [], floorH, ceilH };
    const s = createSimState(11, raid(map, [{ kind: 'raider', x: 2.5, y: 2.5 }], { x: 8.5, y: 4.5, angle: Math.PI }));
    const raider = s.entities.find((e) => e.kind === 'raider');
    let crossed = 0;
    play(s, () => [], 600, () => {
      const f = floorUnder(map, raider.x, raider.y);
      if (f !== 16 || raider.x < 1.19 || raider.x > 4.81 || raider.y < 1.19 || raider.y > 3.81) crossed++;
    });
    R.ok('патруль: рейдер-бродяга 600 тиков на плато — кромку не покинул (движение ИИ строго)', crossed === 0 && raider.ai.mode === 'patrol', `нарушений ${crossed}, пол ${floorUnder(map, raider.x, raider.y)}`);
  }
  // 6. Лестница предпочтительна (ADR-0011 §Б): маршрут по ступеням существует —
  //    кукла идёт ПО нему (12 → 9 → 6 → 3 → 0), а не прыгает с кромки 12.
  {
    const rows = [
      '####################',
      '#......sss.........#',
      '#......s...........#',
      '#..................#',
      '#..................#',
      '#..................#',
      '#..................#',
      '#..................#',
      '#..................#',
      '####################',
    ];
    const w = 20;
    const h = 10;
    const cells = grid(rows, w, h);
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(48);
    for (let y = 1; y <= 2; y++) for (let x = 1; x <= 6; x++) { floorH[y * w + x] = 12; ceilH[y * w + x] = 96; }
    floorH[1 * w + 7] = 9;
    floorH[1 * w + 8] = 6;
    floorH[1 * w + 9] = 3;
    const map = { width: w, height: h, cells, zones: [], floorH, ceilH };
    const s = createSimState(11, raid(map, [{ kind: 'puppet', x: 2.5, y: 1.5, insurance: true }], { x: 4.5, y: 5.5, angle: Math.PI }));
    const puppet = s.entities.find((e) => e.kind === 'puppet');
    puppet.puppetState = 'active';
    const floors = [];
    let cliffJump = 0;
    let last = floorUnder(map, puppet.x, puppet.y);
    let landed = -1;
    play(s, () => [], 700, (t) => {
      const f = floorUnder(map, puppet.x, puppet.y);
      if (f !== last) {
        if (Math.abs(f - last) > HEIGHTS.stepHeightUnits) cliffJump++;
        floors.push(f);
        last = f;
      }
      if (landed < 0 && f === 0) landed = t;
    });
    const byStairs = [9, 6, 3].every((f) => floors.includes(f));
    R.ok(`лестница предпочтительна: кукла спустилась по ступеням 12 → 9 → 6 → 3 → 0 (тик ${landed}), ни одного перепада > Ступени`, landed > 0 && byStairs && cliffJump === 0, `полы: ${floors.join(' → ')}, перескоков ${cliffJump}`);
  }
}

// ---------- C. Рампы-сим ----------
R.section('C. Рампы-сим (ADR-0011 §А/§Б, SUMWOLF-314-Ф1)');
{
  const MAP = rampMap();
  const ramp = MAP.ramps[0];
  // 1. floorHeightAt — непрерывный пол (binary64): линейная формула и зажим.
  R.near('floorHeightAt: рампа 0 → 9 на 6 клетках — в точке x = 1,5 пол 0,75 (9·0,5/6)', floorHeightAt(MAP, 1.5, 2.5), 0.75);
  R.near('floorHeightAt: x = 4,25 → 4,875 (9·3,25/6); дробные Единицы законны (§А.1)', floorHeightAt(MAP, 4.25, 2.5), 4.875);
  R.near('floorHeightAt: x = 6,5 → 8,25 (9·5,5/6)', floorHeightAt(MAP, 6.5, 2.5), 8.25);
  R.near('floorHeightAt: край рампы x = 1 → «от» 0 (зажим t = 0)', floorHeightAt(MAP, 1, 2.5), 0);
  R.near('floorHeightAt: плоская клетка — floorHAt бит в бит (целые)', floorHeightAt(MAP, 7.5, 2.5), floorHAt(MAP, 7, 2));
  // 2. Интервал пола клетки: низший/высший край рампы в клетке.
  R.near('floorLowAt: клетка (2,2) рампы — низкий край t = 1 → 1,5', floorLowAt(MAP, 2, 2), 1.5);
  R.near('floorHighAt: клетка (2,2) рампы — высокий край t = 2 → 3', floorHighAt(MAP, 2, 2), 3);
  R.ok('floorLowAt/HighAt плоской клетки ≡ floorHAt (интервал вырожден)', floorLowAt(MAP, 7, 2) === 9 && floorHighAt(MAP, 7, 2) === 9 && floorLowAt(MAP, 3, 5) === 0 && floorHighAt(MAP, 3, 5) === 0);
  R.near('floorUnder/eyeAt непрерывны на рампе: глаз в x = 4,25 = (4,875 + 8)/16', eyeAt(MAP, 4.25, 2.5), (4.875 + HEIGHTS.eyeHeightUnits) / HEIGHT_UNITS_PER_CELL);
  // 3. Правило Ступени по краям клетки (§Б.2): вход на низкий край — да,
  //    боковой вход на высокий край — стена, спуск с высокого — да.
  R.ok('isPassableCell: клетка (1,2) рампы (интервал [0, 1,5]) проходима с пола 0 (низкий край в пороге)', isPassableCell(MAP, 1, 2, 0, null));
  R.ok('isPassableCell: клетка (6,2) рампы ([7,5; 9]) с пола 0 — стена (боковой вход на высокий край)', !isPassableCell(MAP, 6, 2, 0, null));
  R.ok('isPassableCell: клетка (6,2) с пола 9 (верх) — проходима (стык непрерывен)', isPassableCell(MAP, 6, 2, 9, null));
  R.ok('isPassableCell: кромка с верхнего пола (9 → 0) строга по умолчанию, легальна с allowFall', !isPassableCell(MAP, 10, 2, 9, null) && isPassableCell(MAP, 10, 2, 9, null, true));
  // 4. Тело ходит по рампе: без блокировок, пол растёт постепенно (без порога
  //    ступени — геометрией, §Б.2), спуск — без урона (градиент ≤ ПАД-1).
  {
    const up = { x: 1.5, y: 2.5, radius: BODY_RADIUS };
    let blockedSteps = 0;
    let maxRise = 0;
    let prev = floorUnder(MAP, up.x, up.y);
    for (let i = 0; i < 120; i++) {
      if (slide(up, 0.05, 0, MAP, [], null) === MOVED_NONE) blockedSteps++;
      const f = floorUnder(MAP, up.x, up.y);
      if (f - prev > maxRise) maxRise = f - prev;
      prev = f;
    }
    R.ok(`подъём по рампе: 120 шагов без блокировок, макс. скачок пола за шаг ${maxRise.toFixed(3)} ед (< Ступени 3), пришёл на верхний пол 9`, blockedSteps === 0 && maxRise < HEIGHTS.stepHeightUnits && Math.abs(floorUnder(MAP, up.x, up.y) - 9) < 1e-9, `блокировок ${blockedSteps}, пол ${floorUnder(MAP, up.x, up.y).toFixed(3)}`);
    const down = { x: 7.5, y: 2.5, radius: BODY_RADIUS };
    let downBlocked = 0;
    for (let i = 0; i < 120; i++) if (slide(down, -0.05, 0, MAP, [], null) === MOVED_NONE) downBlocked++;
    R.ok('спуск по рампе: без блокировок и без кромки (градиент ≤ Ступени — правило выполняется геометрией)', downBlocked === 0 && floorUnder(MAP, down.x, down.y) < 1.5, `блокировок ${downBlocked}, пол ${floorUnder(MAP, down.x, down.y).toFixed(3)}`);
  }
  // 5. Граф пути: рампа — ребро; кромка с рампы вниз — не ребро (строгий спуск).
  {
    const paths = new PathFields(MAP, { version: 0, blocks: () => false });
    let firstDir = -1;
    R.ok('граф пути: (1,2) → (7,2) через рампу — путь есть (рампа проходима насквозь)', paths.nextStep(1, 2, 7, 2) === 0);
    // Маршрут вниз с верхнего пола существует — обходом ПО РАМПЕ: пройдем поле
    // от (9,2) до (10,2) и проверим, что ни один шаг поля не роняет тело с
    // кромки (перепад пола на шаге ≤ Ступени), а первый шаг — не на восток.
    let cx = 9;
    let cy = 2;
    let cliffStep = 0;
    let arrived = false;
    for (let i = 0; i < 100; i++) {
      const d = paths.nextStep(cx, cy, 10, 2);
      if (d === STEP_NONE) break;
      if (i === 0) firstDir = d;
      const nx = cx + (d === 0 ? 1 : d === 2 ? -1 : 0);
      const ny = cy + (d === 1 ? 1 : d === 3 ? -1 : 0);
      if (Math.abs(floorLowAt(MAP, nx, ny) - floorLowAt(MAP, cx, cy)) > HEIGHTS.stepHeightUnits) cliffStep++;
      cx = nx;
      cy = ny;
      if (cx === 10 && cy === 2) { arrived = true; break; }
    }
    R.ok(`граф пути: спуск с верхнего пола (9,2) → (10,2) ведётся полем БЕЗ кромочных шагов (${cliffStep} перепадов > Ступени), первый шаг — не на восток`, arrived && cliffStep === 0 && firstDir !== 0, `пришёл в (${cx},${cy}), первый шаг ${firstDir}`);
    R.ok('граф пути: обратное ребро рампы симметрично ((7,2) → (1,2) — на запад)', paths.nextStep(7, 2, 1, 2) === 2);
  }
  // 6. LOS по концам отрезка клетки (§Б.3): луч, восходящий ВМЕСТЕ с рампой,
  //    прозрачен (точное правило: конец отрезка выше СВОЕЙ точки пола), хотя
  //    консервативное сравнение с максимумом клетки блокировало бы.
  {
    const z0 = 0.2;
    const z1 = 0.7;
    const clear = lineClear(MAP, null, 1.5, 2.5, 6.5, 2.5, z0, z1);
    const conservative = z0 * HEIGHT_UNITS_PER_CELL > 9; // min z против max пола рампы
    R.ok('LOS на рампе — правило концов (§Б.3): луч 0,2 → 0,7 вдоль рампы 0 → 9 прозрачен', clear === true && !conservative, `lineClear ${clear}, консервативное сравнение дало бы блок`);
    const hit = rayHitCell(MAP, null, 0.5, 2.5, 1, 0, 10, 0.3, 0);
    R.ok('LOS: горизонтальный луч 0,3 сквозь толщу рампы падает в клетку (4,2) — пол на выходе отрезка 6 выше луча 4,8', hit !== null && hit.cx === 4 && hit.cy === 2, JSON.stringify(hit));
    R.ok('LOS: луч глаз → глаз вдоль рампы прозрачен (глаз = пол + ВЫ-2 всегда выше пола)', lineClear(MAP, null, 1.5, 2.5, 6.5, 2.5));
  }
  // 7. Снаряд: горизонтальный «Шар» взрывается о грань рампы; снаряд с наклоном
  //    по рампе летит поверх и достаёт цель за ней.
  {
    const shot = (slope, z) => {
      // Кукла — на ВЕРХНЕМ поле за рампой: снаряд, летящий поверх рампы,
      // проходит её интервал высоты [пол, пол + рост]; наземную цель за рампой
      // такой снаряд пролетает над головой (наклон — по поверхности рампы).
      const s = createSimState(3, raid(MAP, [{ kind: 'puppet', x: 8.5, y: 2.5, insurance: true }], { x: 7.5, y: 2.5, angle: 0 }));
      const target = s.entities.find((e) => e.kind === 'puppet');
      // Старт — в первой клетке рампы (1,5): клетка (0,y) — рамка карты (стена),
      // из неё onFace взорвал бы снаряд мгновенно, до всякой рампы.
      s.projectiles.push({
        id: 1, shooterId: 0, x: 1.5, y: 2.5, z, slope, dirX: 1, dirY: 0,
        speed: 0.2, travel: 0.2, damage: 40, splashCells: 1, splashEdgePct: 0,
      });
      for (let t = 0; t < 200 && s.projectiles.length > 0; t++) stepProjectiles(s);
      return target.hp;
    };
    R.ok('снаряд: горизонтальный «Шар» (z 0,5) взрывается о толщу рампы (выход отрезка клетки ниже пола) — кукла за рампой цела', shot(0, 0.5) === 24, `HP куклы ${shot(0, 0.5)}`);
    const slope = 9 / 6 / HEIGHT_UNITS_PER_CELL; // наклон поверхности рампы
    R.ok('снаряд: «Шар» с наклоном по рампе летит поверх и ранит цель за рампой', shot(slope, eyeAt(MAP, 1.5, 2.5)) < 24, `HP куклы ${shot(slope, eyeAt(MAP, 1.5, 2.5))}`);
  }
  // 8. Хеш: «нет рамп ≡ нет байт» (§А.4), карта с рампами — другой поток.
  {
    const flat = { width: MAP.width, height: MAP.height, cells: MAP.cells, zones: [], floorH: MAP.floorH, ceilH: MAP.ceilH };
    const flatNoRamps = { ...flat, ramps: undefined, rampId: undefined };
    const flatEmpty = { ...flatNoRamps, ramps: [] };
    const a = snapshotHash(snapshotOf(createSimState(5, raid(flatNoRamps, []))), 5);
    const b = snapshotHash(snapshotOf(createSimState(5, raid(flatEmpty, []))), 5);
    const c = snapshotHash(snapshotOf(createSimState(5, raid(MAP, []))), 5);
    R.ok('хеш: рамп нет ≡ ramps: [] — один поток байт (условная секция, прецедент fire/fx/pitch)', a === b);
    R.ok('хеш: карта с рампой — другой поток (параметры рамп хешируются, не значения)', c !== a);
    R.ok('тег домена — sumwolf/state/3, бампа нет (ADR-0011 §А.4)', m.hash.snapshotHash.toString().includes('sumwolf/state/3') && !m.hash.snapshotHash.toString().includes('sumwolf/state/4'));
  }
  // 9. Детерминизм на рамповой сцене: два прогона ≡, другой сид ≠.
  {
    const script = (t) => (t < 150 ? [{ kind: 'move', dir: 1 }] : t === 150 ? [{ kind: 'move', dir: 0 }, { kind: 'turn', dir: 1 }] : t < 152 ? [{ kind: 'turn', dir: 1 }] : t === 152 ? [{ kind: 'turn', dir: 0 }] : t < 300 ? [{ kind: 'move', dir: 1 }] : []);
    const run = (seed) => {
      const s = createSimState(seed, raid(MAP, [{ kind: 'puppet', x: 12.5, y: 6.5, insurance: true }], { x: 1.5, y: 6.5, angle: 0 }));
      const marks = [];
      for (let t = 0; t < 400; t++) {
        stepSim(s, script(t));
        if ((t + 1) % 40 === 0) marks.push(sha(JSON.stringify(snapshotOf(s))));
      }
      return marks;
    };
    const a = run(20261205);
    const b = run(20261205);
    const d = run(20261206);
    const same = a.filter((x, i) => x === b[i]).length;
    const diff = a.findIndex((x, i) => x !== d[i]);
    R.ok('детерминизм на рамповой сцене: два прогона — все 10 контрольных точек равны', same === 10, `${same}/10`);
    R.ok('другой сид — другое состояние (разошлось не позднее 400 тиков)', diff >= 0, `первое расхождение: контрольная точка ${diff + 1}`);
  }
}

// ---------- E. Падение врага и СЛ-1 ----------
R.section('E. Падение врага и СЛ-1 ([К] §3Б.1, вердикты 2026-12-06)');
{
  // Сцена: 16×16, плато 16 в x=1..4, y=1..3 (потолок 96); игрок на 6 кл ниже
  // южной кромки (2,5; 8,5) — в пределах зрения прыгуна (sight 8, погоня
  // держится) и в прямой видимости с кромки (ПАД-4). Замурованная комната для
  // босса — стены вокруг (13,13): босс слеп (лучи упираются в стены), поэтому
  // единственный повод его тревоги — проверяемый хук (чуяние/гибель куклы
  // дистанционно не зависят от LOS — они и различаются тестом).
  const tallMap = () => {
    const w = 16;
    const h = 16;
    const cells = new Array(w * h).fill(0);
    for (let x = 0; x < w; x++) {
      cells[x] = 1;
      cells[(h - 1) * w + x] = 1;
    }
    for (let y = 0; y < h; y++) {
      cells[y * w] = 1;
      cells[y * w + w - 1] = 1;
    }
    for (const [wx, wy] of [[12, 13], [14, 13], [13, 12], [13, 14]]) cells[wy * w + wx] = 1;
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(48);
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 4; x++) {
        floorH[y * w + x] = 16;
        ceilH[y * w + x] = 96;
      }
    }
    return { width: w, height: h, cells, zones: [], floorH, ceilH };
  };
  const nearPlayer = { x: 2.5, y: 8.5, angle: Math.PI };
  /** Враг на плато, принуждённо активен и встревожен (тревога от боли — погоня). */
  const chaser = (map, spawn, player = nearPlayer) => {
    const s = createSimState(11, raid(map, [spawn], player));
    const e = s.entities.find((en) => en.kind !== 'item');
    if (e.puppetState !== undefined) e.puppetState = 'active';
    alertByPain(e, e.ai, 0, 0, player.x, player.y);
    return { s, e };
  };
  // 1. Урон по тем же числам и «Убито» не растёт: кукла прыгает с 16 → −6 HP.
  {
    const map = tallMap();
    const { s, e } = chaser(map, { kind: 'puppet', x: 2.5, y: 2.5, insurance: true });
    let landed = -1;
    play(s, () => [], 240, (t) => {
      if (landed < 0 && floorUnder(map, e.x, e.y) === 0) landed = t;
    });
    R.ok(`враг падает по тем же числам: кукла 24 → 18 HP (перепад 16 → 6), «Убито» не растёт`, landed > 0 && e.hp === 18 && !e.dead && s.players[0].kills === 0, `тик ${landed}, HP ${e.hp}, Убито ${s.players[0].kills}`);
  }
  // 2. Смерть от падения: раненая кукла (5 HP) гибнет — конвейер среды.
  {
    const map = tallMap();
    const { s, e } = chaser(map, { kind: 'puppet', x: 2.5, y: 2.5, insurance: true });
    e.hp = 5; // ранение до прыжка — падение добивает (6 > 5)
    play(s, () => [], 240, () => {});
    R.ok('смерть врага от падения: кукла мертва, в списке живых её нет, «Убито» не растёт, труп в кадре', e.dead && e.hp === 0 && s.enemies.length === 0 && s.players[0].kills === 0 && s.entities.includes(e), `dead ${e.dead}, HP ${e.hp}, живых врагов ${s.enemies.length}, Убито ${s.players[0].kills}`);
  }
  // 3. Гибель куклы будит Кукловода по правилу страхующих БЕЗ приказа волн.
  //    Хук — напрямую (killEnemyByWorld); кукол ДВЕ (альт-киллу нечего
  //    оценивать — живая кукла есть), обе слепы и Кукловод слеп (оперативник
  //    далеко, link не стреляет): обычный путь гибели (onEnemyKilled) приказал
  //    бы волну и записал «Убито» стрелку.
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'puppeteer', x: 13.5, y: 13.5 }, { kind: 'puppet', x: 13.5, y: 11.5, wave: 'wave-1' }, { kind: 'puppet', x: 11.5, y: 13.5, wave: 'wave-2' }], nearPlayer));
    const boss = s.entities.find((en) => en.kind === 'puppeteer');
    const puppet = s.entities.find((en) => en.kind === 'puppet' && en.wave === 'wave-1');
    const mate = s.entities.find((en) => en.kind === 'puppet' && en.wave === 'wave-2');
    killEnemyByWorld(s, puppet);
    R.ok(`гибель куклы будит Кукловода (${boss.ai.mode}, место ${boss.ai.knownX.toFixed(1)},${boss.ai.knownY.toFixed(1)}) БЕЗ приказа волн (${s.wavesOrdered.size}) и «Убито» (${s.players[0].kills}); босс жив — жива вторая кукла`, puppet.dead && !mate.dead && !boss.dead && boss.alerted && boss.ai.mode === 'chase' && boss.ai.knownX === 13.5 && boss.ai.knownY === 11.5 && s.wavesOrdered.size === 0 && s.players[0].kills === 0, `босс ${boss.ai.mode} (dead ${boss.dead}), волны ${[...s.wavesOrdered].join(',') || 'нет'}, Убито ${s.players[0].kills}`);
  }
  // 4. «Чуяние боли своих» Проповедника НЕ срабатывает — ни от боли, ни от гибели.
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'raider', x: 2.5, y: 2.5, spark: true }, { kind: 'preacher', x: 13.5, y: 13.5 }], nearPlayer));
    const e = s.entities.find((en) => en.kind === 'raider');
    e.puppetState; // Искра — не кукла: состояние undefined
    e.hp = 20; // падение (6) НЕ добивает: путь боли
    alertByPain(e, e.ai, 0, 0, nearPlayer.x, nearPlayer.y);
    let landed = -1;
    play(s, () => [], 300, (t) => {
      if (landed < 0 && floorUnder(map, e.x, e.y) === 0) landed = t;
    });
    const preacher = s.entities.find((en) => en.kind === 'preacher');
    R.ok(`Искра спрыгнула и выжила (HP ${e.hp}) — Проповедник не проснулся от боли своих (патруль)`, landed > 0 && e.hp === 14 && !preacher.alerted && preacher.ai.mode === 'patrol', `тик ${landed}, Проповедник ${preacher.ai.mode}, alerted ${preacher.alerted}`);
  }
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'raider', x: 2.5, y: 2.5, spark: true }, { kind: 'preacher', x: 13.5, y: 13.5 }], nearPlayer));
    const e = s.entities.find((en) => en.kind === 'raider');
    e.hp = 5; // падение (6) добивает: путь гибели
    alertByPain(e, e.ai, 0, 0, nearPlayer.x, nearPlayer.y);
    play(s, () => [], 300, () => {});
    const preacher = s.entities.find((en) => en.kind === 'preacher');
    R.ok('Искра погибла от падения — Проповедник не проснулся и от гибели своих (позиции бьющего нет)', e.dead && !preacher.alerted && preacher.ai.mode === 'patrol', `Искра dead ${e.dead}, Проповедник ${preacher.ai.mode}`);
  }
  // 5. СЛ-1 падение не масштабирует ([К] §2А.3): 'eclipse' (150 %) — те же 6 HP.
  {
    const deep = runFall(16);
    const eclipse = runFall(16, '', 'eclipse');
    R.ok(`СЛ-1 вне FALL: на «Затмении» падение 16 — те же 6 HP (${eclipse.hp}), что на «Глубине» (${deep.hp})`, eclipse.hp === 94 && deep.hp === 94 && eclipse.eventDamage === 6, `Глубина ${deep.hp}, Затмение ${eclipse.hp}`);
  }
  // 6. Гвард: боссу FALL-конвейер не достаётся (кромку не покидают, ПАД-4b).
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'puppeteer', x: 2.5, y: 2.5 }], nearPlayer));
    const boss = s.entities.find((en) => en.kind === 'puppeteer');
    const before = boss.hp;
    const dealt = damageEnemyByWorld(s, boss, 48);
    R.ok('гвард: damageEnemyByWorld по боссу — 0 урона (bossDescendForbidden, среда его не достаёт)', dealt === 0 && boss.hp === before, `урон ${dealt}, HP ${boss.hp}/${before}`);
  }
  // 7. АЛЬТ-КИЛЛ от среды ([К] 789a324, ст. 1703 безусловен) — хук напрямую:
  //    гибель ПОСЛЕДНЕЙ куклы от среды умирает Кукловодом «как от истребления».
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'puppeteer', x: 13.5, y: 13.5 }, { kind: 'puppet', x: 13.5, y: 11.5, wave: 'wave-1' }], nearPlayer));
    const boss = s.entities.find((en) => en.kind === 'puppeteer');
    const puppet = s.entities.find((en) => en.kind === 'puppet');
    killEnemyByWorld(s, puppet);
    const snap = snapshotOf(s);
    const bossKilled = snap.events.find((e) => e.kind === 'bossKilled');
    R.ok(`альт-килл от среды: кукла мертва → Кукловод мёртв (bossDead ${s.bossDead}, Этап ${snap.stage}), bossKilled 'allPuppetsDead', «Убито» 0, волны не приказаны`, puppet.dead && boss.dead && s.bossDead === true && snap.stage === 'evacuate' && bossKilled !== undefined && bossKilled.cause === 'allPuppetsDead' && s.players[0].kills === 0 && s.wavesOrdered.size === 0, `кукла dead ${puppet.dead}, босс dead ${boss.dead}, этап ${snap.stage}, причина ${bossKilled && bossKilled.cause}, Убито ${s.players[0].kills}, волны ${[...s.wavesOrdered].join(',') || 'нет'}`);
  }
  // 8. АЛЬТ-КИЛЛ от среды — интегрально: последняя кукла падает насмерть с
  //    кромки (шаг ИИ, ПАД-4) — Кукловод умирает тем же тиком.
  {
    const map = tallMap();
    const s = createSimState(11, raid(map, [{ kind: 'puppeteer', x: 13.5, y: 13.5 }, { kind: 'puppet', x: 2.5, y: 2.5, wave: 'wave-1' }], nearPlayer));
    const boss = s.entities.find((en) => en.kind === 'puppeteer');
    const puppet = s.entities.find((en) => en.kind === 'puppet');
    puppet.puppetState = 'active';
    puppet.hp = 5; // падение (6) добивает
    alertByPain(puppet, puppet.ai, 0, 0, nearPlayer.x, nearPlayer.y);
    let died = -1;
    let causeSeen = null;
    play(s, () => [], 300, (t, st, snap) => {
      if (died < 0 && s.bossDead) died = t;
      const ev = snap.events.find((e) => e.kind === 'bossKilled');
      if (ev !== undefined && causeSeen === null) causeSeen = ev.cause;
    });
    const snap = snapshotOf(s);
    R.ok(`альт-килл интегрально: последняя кукла разбилась при спрыгивании (ПАД-4) — Кукловод погиб тем же тиком ${died}, Этап ${snap.stage}, bossKilled '${causeSeen}', «Убито» 0`, died > 0 && puppet.dead && boss.dead && s.bossDead && snap.stage === 'evacuate' && causeSeen === 'allPuppetsDead' && s.players[0].kills === 0, `кукла dead ${puppet.dead}, босс dead ${boss.dead}, тик ${died}, причина ${causeSeen}, Убито ${s.players[0].kills}`);
  }
}

// ---------- D. Данные: raid-1 плоский, R1 Краков с рампами (content Ф2) ----------
R.section('D. Данные: raid-1 плоский (регресс), R1 Краков — рампы content Ф2');
{
  const r1 = createRaidMap();
  const krakow = createKrakowRaidMap();
  R.ok('данные: raid-1 — плоский, без рамп (ramps/rampId отсутствуют — регресс плоского Рейда)', r1.map.ramps === undefined && r1.map.rampId === undefined && (r1.heightSectors?.length ?? 0) === 0);
  R.ok('данные: R1 — рампы content Ф2 на месте (rampId согласован с ramps)', krakow.map.ramps !== undefined && krakow.map.ramps.length > 0 && krakow.map.rampId !== undefined && krakow.map.ramps.length === krakow.heightSectors.filter((sec) => sec.ramp !== undefined).length, `рамп ${krakow.map.ramps.length}, рамповых клеток ${[...krakow.map.rampId].filter((v) => v > 0).length}, секторов ${krakow.heightSectors.length}`);
  // raid-1: инертность чтения — floorHeightAt ≡ floorHAt и интервал вырожден
  // на всех клетках; на Кракове — формула рампы в своих границах клетки.
  let r1Mismatch = 0;
  let kFlatMismatch = 0;
  let kRampOut = 0;
  for (const [map] of [[r1.map], [krakow.map]]) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const flat = floorHAt(map, x, y);
        const center = floorHeightAt(map, x + 0.5, y + 0.5);
        const low = floorLowAt(map, x, y);
        const high = floorHighAt(map, x, y);
        if ((map.rampId?.[y * map.width + x] ?? 0) === 0) {
          if (center !== flat || low !== flat || high !== flat) {
            if (map === r1.map) r1Mismatch++;
            else kFlatMismatch++;
          }
        } else if (center < low || center > high || low >= high) {
          kRampOut++;
        }
      }
    }
  }
  R.ok('raid-1: floorHeightAt ≡ floorHAt и floorLowAt/HighAt ≡ floorHAt на ВСЕХ клетках (инертность без рамп)', r1Mismatch === 0, `расхождений ${r1Mismatch}`);
  R.ok(`Краков: плоские клетки — floorHeightAt ≡ floorHAt (${kFlatMismatch} расхождений); рамповые — пол в границах клетки (${kRampOut})`, kFlatMismatch === 0 && kRampOut === 0, `плоских расхождений ${kFlatMismatch}, рамповых вне интервала ${kRampOut}`);
  // Достижимость строгим правилом sim (path.ts: низшие края клеток, без
  // кромок; рампы — через floorLowAt): все спавны/точки входа/Точка эвакуации.
  {
    const map = krakow.map;
    const w = map.width;
    const seen = new Uint8Array(w * map.height);
    const q = new Int32Array(w * map.height);
    let head = 0;
    let tail = 0;
    const start = Math.floor(krakow.playerSpawns[0].y) * w + Math.floor(krakow.playerSpawns[0].x);
    seen[start] = 1;
    q[tail++] = start;
    while (head < tail) {
      const cell = q[head++];
      const cx = cell % w;
      const cy = (cell - cx) / w;
      const fl = floorLowAt(map, cx, cy);
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= map.height) continue;
        const next = ny * w + nx;
        if (seen[next] === 1 || (map.cells[next] ?? 1) !== 0) continue;
        if ((map.ceilH[next] ?? 0) - floorHighAt(map, nx, ny) < HEIGHTS.minClearanceUnits) continue;
        const nl = floorLowAt(map, nx, ny);
        const nh = floorHighAt(map, nx, ny);
        if (nl - fl > HEIGHTS.stepHeightUnits || fl - nh > HEIGHTS.stepHeightUnits) continue;
        seen[next] = 1;
        q[tail++] = next;
      }
    }
    let free = 0;
    let reach = 0;
    for (let i = 0; i < map.cells.length; i++) {
      if (map.cells[i] !== 0) continue;
      free++;
      if (seen[i] === 1) reach++;
    }
    const spots = [...krakow.spawns.map((sp) => Math.floor(sp.y) * w + Math.floor(sp.x)), ...krakow.playerSpawns.map((sp) => Math.floor(sp.y) * w + Math.floor(sp.x)), Math.floor(krakow.evacPos.y) * w + Math.floor(krakow.evacPos.x)];
    const allSpots = spots.every((cell) => seen[cell] === 1);
    R.info(`Краков: свободных ${free}, достижимо строгим ребром sim (рампы — через floorLowAt) ${reach}; рамп ${krakow.map.ramps.length}`);
    R.ok('Краков: все спавны, Точки входа и Точка эвакуации достижимы строгим правилом sim (кромки рёбра не дают — валидация данных о том же)', allSpots, `из ${spots.length} точек недостижимы ${spots.filter((cell) => seen[cell] !== 1).length}`);
  }
  // Сборка Рейдов и хеш: raid-1 прежний поток; Краков с рампами собирается
  // и даёт стабильный хеш (секция рамп в потоке — параметры, не значения).
  const s1 = createSimState(9, r1, 'scout');
  const s2 = createSimState(9, krakow, 'scout');
  const h1 = snapshotHash(snapshotOf(s1), 9);
  const h2 = snapshotHash(snapshotOf(s2), 9);
  R.ok('raid-1 и R1 собираются и дают стабильный хеш (Краков — поток с секцией рамп)', h1 === snapshotHash(snapshotOf(s1), 9) && h2 === snapshotHash(snapshotOf(s2), 9) && h1 !== h2, `raid-1 ${h1}, R1 ${h2}`);
}

// ---------- F. Данные R8/R9: кромки-падения по ПАД-2 (SUMWOLF-364, [К] §10 R8-ВС-2/R9-ВС-2) ----------
// Спека порции 2 ведёт кромки новых карт в fall-smoke (значения «fall-smoke» в
// таблице §10). Проверка — по фактам данных карт (кромка = ребро между двумя
// СВОБОДНЫМИ стоячими клетками, рампы кромками не считаются — непрерывный пол):
// для каждого фактического перепада [К]-формула ПАД-2 floor((N−12)·3/2) даёт
// ожидаемый урон, числа рёбер — пины content 361 (прогон рига r8/r9-probe.mjs).
// Сим-урон самой формулы на фикстурах — раздел A (16 → 6, 24 → 18, 32 → 30,
// 48 → 54); поведенческая часть R8-ВС-5 (гарпунщик не покидает кромку 32 > ПАД-4
// = 24) — tests/sim/post-smoke.mjs (Пост, mayDescendByFall).
{
  const ship = createCorsairShipRaidMap();
  const cave = createHiroshimaRaidMap();
  const fallDmg = (drop) => Math.max(0, Math.floor(((drop - FALL.damageThresholdUnits) * FALL.damagePerTwoUnits) / 2));
  const edges = (data) => {
    const mm = data.map, w = mm.width;
    const rampAt = (i) => mm.rampId?.[i] ?? 0;
    const drops = new Map();
    let maxDrop = 0;
    for (let y = 0; y < mm.height; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mm.cells[i] !== 0 || rampAt(i) !== 0 || mm.ceilH[i] - mm.floorH[i] < HEIGHTS.minClearanceUnits) continue;
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
        if (nx >= w || ny >= mm.height) continue;
        const j = ny * w + nx;
        if (mm.cells[j] !== 0 || rampAt(j) !== 0 || mm.ceilH[j] - mm.floorH[j] < HEIGHTS.minClearanceUnits) continue;
        const d = Math.abs(mm.floorH[j] - mm.floorH[i]);
        if (d <= HEIGHTS.stepHeightUnits) continue;
        drops.set(d, (drops.get(d) ?? 0) + 1);
        if (d > maxDrop) maxDrop = d;
      }
    }
    return { drops, maxDrop };
  };
  const shipE = edges(ship);
  const caveE = edges(cave);
  const str = (e) => [...e.drops.entries()].sort((a, b) => a[0] - b[0]).map(([d, n]) => `${d}→${n}×${fallDmg(d)}`).join(' | ');
  R.ok('R8-ВС-2 кромки-падения «Корабля»: полуют 12 → 0 HP (каскад обратного пути), шахта и марс 16 → 6, воронье гнездо 32 → 30; максимум 32 < смертельных 48',
    str(shipE) === '6→2×0 | 9→2×0 | 12→25×0 | 15→1×4 | 16→7×6 | 19→1×10 | 22→1×15 | 25→1×19 | 28→1×24 | 31→2×28 | 32→4×30' &&
    shipE.maxDrop === 32 && shipE.maxDrop < FALL.deadlyDropUnits && fallDmg(12) === 0 && fallDmg(16) === 6 && fallDmg(32) === 30,
    `рёбра по перепадам: ${str(shipE)} (прогон рига r8-probe: 12→25 | 15→1 | 16→7 | 19→1 | 22→1 | 25→1 | 28→1 | 31→2 | 32→4); боковые кромки маршей 6/9 ед. — 0 HP; перепадов ≥ 48 нет — репер FALL остаётся заделом`);
  R.ok('R9-ВС-2 кромки-падения «Подземелий»: 8 → 0 HP (галерея → кольцо, кольцо → дно), «Провал» 16 → 6; максимум 16',
    str(caveE) === '6→2×0 | 8→33×0 | 16→1×6' && caveE.maxDrop === 16 && caveE.maxDrop < FALL.deadlyDropUnits &&
    fallDmg(8) === 0 && fallDmg(16) === 6,
    `рёбра по перепадам: ${str(caveE)} (прогон рига r9-probe: 8→33 | 16→1 | 6→2); оба схода амфитеатра и боковые 6 ед. — без урона; перепадов ≥ 48 нет`);
  R.ok('F: ПАД-2 на фактических перепадах порции 2 — 8 и 12 без урона, 16 → 6, 32 → 30 (шкала едина с фикстурами раздела A)',
    fallDmg(8) === 0 && fallDmg(12) === 0 && fallDmg(16) === 6 && fallDmg(32) === 30 && fallDmg(48) === 54,
    `floor((N−12)·3/2): 8 → ${fallDmg(8)}, 12 → ${fallDmg(12)}, 16 → ${fallDmg(16)}, 32 → ${fallDmg(32)}, репер ПАД-3 48 → ${fallDmg(48)}`);
}

// ---------- Е. Рампа-маршрут насквозь и согласие пути со slide (SUMWOLF-313-Ф) ----------
// Диагностика с прода: «нельзя подняться по рампе» и «враг упирался на рампе».
// Корни: спуск с рампы сравнивался slide'ом с непрерывным полом под телом,
// а граф пути — с низким краем клетки (floorLowAt), — ребро пути существовало,
// а шаг отказывал; полоса рампы вышки была зажата полкой галереи. Е-кейсы
// держат согласие «путь говорит — slide делает» на НАСТОЯЩЕЙ карте Кракова.
{
  const krakow = createKrakowRaidMap();
  const map = krakow.map;
  const noDoors = { version: 0, blocks: () => false };
  const body = (x, y) => ({ x, y, radius: BODY_RADIUS });
  const route = (b, dx, dy, ticks, allowFall) => {
    let stalls = 0;
    let maxRise = 0;
    for (let t = 0; t < ticks; t++) {
      const z0 = floorUnder(map, b.x, b.y);
      const moved = slide(b, dx, dy, map, [], null, allowFall) !== MOVED_NONE;
      const z1 = floorUnder(map, b.x, b.y);
      if (!moved) stalls++;
      else maxRise = Math.max(maxRise, (z1 - z0) * HEIGHT_UNITS_PER_CELL);
    }
    return { stalls, maxRise, z: floorUnder(map, b.x, b.y) };
  };
  const u = (v) => v / HEIGHT_UNITS_PER_CELL;

  // Е1. Враг (спуск с рампы без кромки запрещён, allowFall=false): вход на рампу
  // вышки по её низкому краю, подъём до площадки поворота, спуск и СХОД на пол —
  // ребро графа (floorLow клетки рампы) исполняется slide'ом.
  const e1 = body(20.5, 10.5);
  route(e1, 0.05, 0, 22, false);
  const up = route(e1, 0, -0.05, 175, false);
  R.ok('Е1 враг: подъём по рампе вышки насквозь (до ступени поворота, z ≈ 29 ед)', up.stalls <= 12 && e1.y <= 2.4 && up.z >= 29, `y=${e1.y.toFixed(2)}, z=${u(up.z).toFixed(2)} кл, стопоров ${up.stalls}/175`);
  const down = route(e1, 0, 0.05, 180, false);
  const out = route(e1, -0.05, 0, 26, false);
  R.ok('Е1 враг: спуск по рампе и сход на пол у низкого края — путь и slide согласны', out.stalls === 0 && e1.x <= 20.5 && floorUnder(map, e1.x, e1.y) === 0, `x=${e1.x.toFixed(2)}, z=${u(floorUnder(map, e1.x, e1.y)).toFixed(2)}, стопоров ${out.stalls}/26`);
  const pf = new PathFields(map, noDoors);
  R.ok('Е1 граф пути даёт шаг с рампы на пол (запад), и slide его исполняет', pf.nextStep(21, 10, 20, 10) !== STEP_NONE, `dir=${pf.nextStep(21, 10, 20, 10)}`);

  // Е2. Честность правила: на СЕРЕДИНЕ рампы боковой сход для врага — по-прежнему
  // стена (поверхность на 6+ ед над полом; спуск разрешён только у низкого края).
  const e2 = body(21.5, 8.5);
  const midStall = route(e2, -0.05, 0, 10, false);
  R.ok('Е2 враг: боковой сход с середины рампы — стена (спуск 10,5 ед > ВЫ-1 у обоих краёв клетки; тело не доходит до пола)', midStall.stalls > 0 && floorUnder(map, e2.x, e2.y) > 0, `z=${u(floorUnder(map, e2.x, e2.y)).toFixed(2)} кл, стопоров ${midStall.stalls}/10`);
  // У низкого края той же клетки (floorBody ≤ floorLow + ВЫ-1) сход открыт.
  const e2b = body(21.5, 10.0);
  route(e2b, 0, 0.05, 8, false);
  const lowOut = route(e2b, -0.05, 0, 24, false);
  R.ok('Е2 …у низкого края рампы враг сходит на пол (шаг ≤ Ступени от floorLow клетки)', floorUnder(map, e2b.x, e2b.y) === 0, `x=${e2b.x.toFixed(2)}, z=${u(floorUnder(map, e2b.x, e2b.y)).toFixed(2)}, стопоров ${lowOut.stalls}/24`);

  // Е3. Оперативник (allowFall) с естественной линии входа x=21,1 поднимается
  // выше плеча галереи (до фикса — стопор на y ≈ 8,2, угол полки ловил круг).
  const p3 = body(21.1, 10.5);
  const up3 = route(p3, 0, -0.05, 130, true);
  R.ok('Е3 игрок: вход на рампу с запада (x=21,1) поднимается выше плеча галереи (y ≤ 4,3; было 8,2)', p3.y <= 4.3, `y=${p3.y.toFixed(2)}, z=${u(floorUnder(map, p3.x, p3.y)).toFixed(2)}, стопоров ${up3.stalls}/130`);

  // Е4. Подъём без скачков: за тик пол под телом растёт не больше интервала
  // рамповой клетки (Ступень наклона 3 ед/кл + смена клетки), рывков нет.
  const e4 = body(21.5, 10.6);
  let worst = 0;
  for (let t = 0; t < 170; t++) {
    const z0 = floorUnder(map, e4.x, e4.y);
    slide(e4, 0, -0.05, map, [], null, false);
    worst = Math.max(worst, (floorUnder(map, e4.x, e4.y) - z0) * HEIGHT_UNITS_PER_CELL);
  }
  R.ok('Е4 подъём по рампе без рывков: наибольший рост пола за тик ≤ 3,3 ед (уклон РАМП-1)', worst > 0 && worst <= 3.3 + 1e-9, `max ${worst.toFixed(2)} ед/тик`);
}

  // Е5. Все кромки насыпи/настила — сход одним тиком, приземление без «провала»
  // (SUMWOLF-323: сим-контракт падения — z меняется мгновенно и ровно на
  // перепад; визуальный докат — рендер, H19/H20). Пины кромок R1 — по данным
  // карты (южная и северная после правила «перепад 6 → 3+3» [К] ВЫ-1,
  // SUMWOLF-313 — кромки-ступени; пин «drop 6» у (34,20) был ложным — метка 6,
  // факт 3, ревью 323/328): «не ранящий» — не приписка, а порог ПАД-1
  // (FALL.damageThresholdUnits 12: сход 3 и 6 — шаг вниз с табуретки, урона
  // нет; 13 — минимальный ранящий на R1, плечо галереи вышки I
  // (20,7)=13 → (20,8)=0, ПАД-2 floor((13−12)·3/2) = 1 HP; 16 — 6 HP):
  //   юг:  (33..34,20)=3 → (·,21)=0 (drop 3 — кромка-ступень);
  //   север: (33,14)=3 → (33,13)=0 (drop 3);
  //   восток: (37,15..19)=6 → (38,·)=0 (drop 6 — не ранящий, кейс ниже);
  //   настил: (25,3)=16 → (25,4)=0 (drop 16 — ранящий, ПАД-1/ПАД-2).
  const krakow5 = createKrakowRaidMap().map;
  const fallCase = (label, x0, y0, dx, dy, expectFloor) => {
    const b = { x: x0, y: y0, radius: BODY_RADIUS };
    const before = floorUnder(krakow5, b.x, b.y);
    let dropTick = -1;
    let drop = 0;
    for (let t = 0; t < 40; t++) {
      slide(b, dx, dy, krakow5, [], null, true);
      const z = floorUnder(krakow5, b.x, b.y);
      if (before - z > 1e-9) {
        dropTick = t;
        drop = before - z;
        break;
      }
    }
    const after = floorUnder(krakow5, b.x, b.y);
    R.ok(label, dropTick >= 0 && Math.round(drop) === Math.round(before - expectFloor) && after === expectFloor, `срыв на тике ${dropTick}, drop ${drop.toFixed(1)} ед (${(before - expectFloor).toFixed(0)} ожидался), пол ${after.toFixed(2)}`);
  };
  fallCase('Е5 сход с южной кромки-ступени насыпи (33,20)=3 → 0, drop 3 (не ранящий)', 33.5, 20.6, 0, 0.05, 0);
  fallCase('Е5 сход с южной кромки-ступени насыпи (34,20)=3 → 0, drop 3 (не ранящий)', 34.5, 20.6, 0, 0.05, 0);
  fallCase('Е5 сход с северной кромки насыпи (33,14)=3 → 0, drop 3', 33.5, 14.4, 0, -0.05, 0);
  fallCase('Е5 сход с кромки настила (25,3)=16 → 0, drop 16 (ранящий, ПАД-1)', 25.5, 3.6, 0, 0.05, 0);
  // Настоящая кромка drop 6 — восточная насыпь (37,15..19)=6 → (38,·)=0
  // (южные кромки-ступени выше дают только 3). ПАД-1: перепад 6 ≤ порога 12 —
  // сход БЕЗ урона; порог на синтетическом плато проверен в A.5, здесь — тот
  // же порог через полный конвейер sim на настоящей карте. Спавны Рейда
  // сняты (чужой огонь не мешает чистоте проверки HP), геометрия — вся.
  {
    const krakowFall = { ...createKrakowRaidMap(), spawns: [] };
    const s5 = createSimState(7, krakowFall, '', []);
    const p5 = s5.players[0];
    p5.x = 37.5;
    p5.y = 17.5;
    p5.angle = 0; // лицом на восток, к кромке (38,17)
    const before5 = floorUnder(krakowFall.map, p5.x, p5.y);
    let landed5 = -1;
    let hit5 = null;
    play(s5, () => [{ kind: 'move', dir: 1 }], 30, (t, st, snap) => {
      if (landed5 < 0 && floorUnder(krakowFall.map, st.players[0].x, st.players[0].y) === 0) landed5 = t;
      const hit = snap.events.find((ev) => ev.kind === 'playerHit');
      if (hit !== undefined && hit5 === null) hit5 = hit;
    });
    const after5 = floorUnder(krakowFall.map, p5.x, p5.y);
    R.ok(`Е5 сход с восточной кромки насыпи (37,17)=6 → 0, drop 6 — БЕЗ урона (перепад ≤ ПАД-1 ${FALL.damageThresholdUnits}, шаг вниз с табуретки)`, landed5 >= 0 && before5 === 6 && after5 === 0 && p5.hp === 100 && hit5 === null, `пол ${before5} → ${after5} на тике ${landed5}, HP ${p5.hp}, playerHit ${hit5 === null ? 'нет' : hit5.cause}`);
  }

// Е6. ПОСАДКА после падения — тело в законном положении (SUMWOLF-324, «застрял
// в текстуре» — фидбек с прода после фикса 322). Сход с кромки переступает
// центр за границу, но круг тела ещё накрывает след клетки, с которой сошло;
// для нового пола та клетка — стена (подъём больше Ступени), а slide проверяет
// только ЦЕЛЬ шага: любая цель рядом, в том числе ПРОЧЬ от кромки, пересекает
// тот же след — тело закисало у кромки навсегда (и оперативник, и спрыгнувший
// к цели враг). Чинит depenetrate (collision.ts): посадка выталкивается из
// следа по кратчайшему выходу. Кейсы: посадка законна (isFree на новом полу),
// шаг прочь работает, назад (Восхождение) — стена; спуск по СТУПЕНИ (≤ ВЫ-1)
// без выталкивания — бит в бит прежний.
{
  const krakow6 = createKrakowRaidMap().map;
  const walkOff = (x0, y0, dx, dy) => {
    const b = { x: x0, y: y0, radius: BODY_RADIUS };
    let landed = -1;
    for (let t = 0; t < 40 && landed < 0; t++) {
      const z0 = floorUnder(krakow6, b.x, b.y);
      slide(b, dx, dy, krakow6, [], null, true);
      if (z0 - floorUnder(krakow6, b.x, b.y) > 1e-9) landed = t;
    }
    return { b, landed, floor: floorUnder(krakow6, b.x, b.y) };
  };
  const steps = (b, dx, dy) => {
    const c = { x: b.x, y: b.y, radius: BODY_RADIUS };
    let n = 0;
    for (let i = 0; i < 8; i++) if (slide(c, dx, dy, krakow6, [], null, true) !== MOVED_NONE) n++;
    return { n, c };
  };
  // 1. Восточная кромка насыпи (37,17)=6 → (38,17)=0, drop 6.
  {
    const f = walkOff(37.5, 17.5, 0.05, 0);
    const freeAt = isFree(krakow6, f.b.x, f.b.y, BODY_RADIUS, [], null, null, f.floor, true);
    const away = steps(f.b, 0.05, 0);
    const back = steps(f.b, -0.05, 0);
    R.ok(`Е6 насыпь drop 6: посадка у восточной кромки законна — isFree на новом полу (тик ${f.landed}), шаг ПРОЧЬ 8/8, шаг НАЗАД на насыпь — стена (Восхождение больше Ступени)`, f.landed >= 0 && f.floor === 0 && freeAt && away.n === 8 && back.n === 0, `x=${f.b.x.toFixed(3)}, прочь ${away.n}/8, назад ${back.n}/8`);
    const side = steps(f.b, 0, 0.05);
    R.ok('Е6 …боковой шаг у кромки свободен (клин был во ВСЕ четыре стороны)', side.n === 8, `${side.n}/8, y=${side.c.y.toFixed(3)}`);
  }
  // 2. Кромка настила (25,3)=16 → (25,4)=0, drop 16 (ранящий): посадка так же
  //    законна — глубина падения клин не меняет, след стены тот же.
  {
    const f = walkOff(25.5, 3.5, 0, 0.05);
    const freeAt = isFree(krakow6, f.b.x, f.b.y, BODY_RADIUS, [], null, null, f.floor, true);
    const away = steps(f.b, 0, 0.05);
    R.ok(`Е6 настил drop 16: посадка у южной кромки законна (isFree), шаг прочь на юг 8/8 — тело не в следе настила`, f.landed >= 0 && f.floor === 0 && freeAt && away.n === 8, `y=${f.b.y.toFixed(3)}, прочь ${away.n}/8`);
  }
  // 3. Ступень 3 (кромка-ступень насыпи (34,20)=3 → (34,21)=0) — БЕЗ
  //    выталкивания: старая клетка проходима с нового пола (перепад ≤ ВЫ-1),
  //    посадка там, где центр пересёк границу, — поведение бит в бит прежнее.
  {
    const f = walkOff(34.5, 20.5, 0, 0.05);
    R.ok(`Е6 ступень drop 3: посадка без выталкивания — центр на границе (y ≈ 21,0), как и до фикса (клин создаёт только перепад > ВЫ-1)`, f.landed >= 0 && f.floor === 0 && Math.abs(f.b.y - 21) < 1e-9, `y=${f.b.y.toFixed(3)}`);
  }
  // 4. Спрыгнувший к цели враг доходит: кукла с плато 16 прыгает к цели внизу
  //    (ПАД-4) — до фикса приземлялась в след кромки и стояла там вечно
  //    (шаг прочь отказывал), теперь доходит до ближнего боя и бьёт.
  {
    const w = 16;
    const h = 8;
    const cells = grid(['################', '#..............#', '#..............#', '#..............#', '#..............#', '#..............#', '#..............#', '################'], w, h);
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(48);
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) { floorH[y * w + x] = 16; ceilH[y * w + x] = 96; }
    const map6 = { width: w, height: h, cells, zones: [], floorH, ceilH };
    const s6 = createSimState(11, raid(map6, [{ kind: 'puppet', x: 2.5, y: 2.5, insurance: true }], { x: 8.5, y: 2.5, angle: Math.PI }), '', []);
    const puppet = s6.entities.find((e) => e.kind === 'puppet');
    puppet.puppetState = 'active';
    alertByPain(puppet, puppet.ai, 0, 0, 8.5, 2.5);
    let landed6 = -1;
    let melee6 = -1;
    let stuck6 = 0;
    let last = '';
    for (let t = 0; t < 240; t++) {
      stepSim(s6, []);
      const f = floorUnder(map6, puppet.x, puppet.y);
      if (landed6 < 0 && f === 0) landed6 = t;
      if (melee6 < 0 && Math.hypot(puppet.x - 8.5, puppet.y - 2.5) <= 1.2) melee6 = t;
      if (landed6 >= 0 && f === 0 && puppet.x < 5.25) {
        const key = puppet.x.toFixed(3) + ',' + puppet.y.toFixed(3);
        if (key === last) stuck6++;
        last = key;
      }
    }
    R.ok(`Е6 спрыг врага (ПАД-4): кукла приземлилась (тик ${landed6}) и ДОШЛА до ближнего боя (тик ${melee6}) — ни одного тика у кромки, цель бита (HP ${s6.players[0].hp})`, landed6 > 0 && melee6 > landed6 && stuck6 === 0 && s6.players[0].hp < 100, `посадка x=${puppet.x.toFixed(3)}, тиков у кромки ${stuck6}, HP игрока ${s6.players[0].hp}`);
  }
}

// Е7. КЛИН В УГЛУ ДВУХ СТЕН ПОСЛЕ ПАДЕНИЯ (SUMWOLF-378; диагностика с прода —
// «застрял у Площадки радара × марш» R4, tmp/diag-r4stuck). Выталкивание Е6
// выводило круг РОВНО на радиус, а binary64 округляла выход вниз: тело
// оставалось на r − 7,2e-16 от граней, строгий тест круга (hitsWall: d² < r²)
// читал это как пересечение — шаг ВДОЛЬ грани отбрасывался, повторное
// выталкивание округлялось в ноль (сдвиг меньше ulp координаты). У одиночной
// стены терялся первый шаг вдоль неё, в УГЛУ ДВУХ СТЕН отказывали обе оси —
// MOVED_NONE навсегда (30 углов на 5 картах; у спрыгивающего врага — тот же
// класс). Второй случай: центр РОВНО на линии клетки после полушага
// (16,95 + 0,05 = 17) — расстояние до следа ноль, выталкивание выходило сразу.
// Чинит depenetrate (collision.ts): КОЖА ПОСАДКИ (радиус + 1e-9 клетки) и
// выход по нормали грани при нулевом расстоянии.
// Проверки: 1) точка владельца настоящим Sim (R4, Площадка радара × марш);
// 2) центр ровно на грани и в углу следа — фикстуры с точными в binary64
//    шагами;
// 3) класс: систематические углы диагностики на настоящих картах R1/R3/R4/
//    R8/R9 — перебор стартов и курсов, каждая посадка законна и подвижна,
//    телом оперативника и спрыгивающего врага; «иглы» центра-на-грани;
// 4) одиночная стена — первый шаг вдоль неё проходит; без разрешения
//    падения кромка та же стена (строгий режим 363/315 не тронут).
{
  const RB = BODY_RADIUS;
  /** Шаг оперативника за тик, клеток ([К] moveSpeedPerSec : 60). */
  const PACE = PLAYER.moveSpeedPerSec / 60;
  /** Кожа посадки (collision.ts, DEPENETRATION_SKIN) и допуск сверки с ней. */
  const SKIN = 1e-9;
  const TOL = 1e-6;
  /**
   * Первое из 72 направлений (кратно 5°), которым тело (r, шаг) уходит из
   * точки; null — клин: не идёт никуда. slide с allowFall — как оперативник.
   */
  const escapeDir = (map, doors, x, y, r = RB, pace = PACE) => {
    for (let k = 0; k < 72; k++) {
      const a = (2 * Math.PI * k) / 72;
      const b = { x, y, radius: r };
      slide(b, pace * Math.cos(a), pace * Math.sin(a), map, [], doors, true);
      if (b.x !== x || b.y !== y) return k;
    }
    return null;
  };
  /** Законно ли положение тела (r) на его полу — как его проверяет slide. */
  const lawfulAt = (map, doors, x, y, r) => {
    const f = floorUnder(map, x, y);
    return isFree(map, x, y, r, [], null, doors, f, true, floorLowAt(map, Math.floor(x), Math.floor(y)));
  };
  /**
   * Сход с кромки телом (r, шаг) курсом a из (x0, y0): до 60 тиков либо до
   * остановки. null — не упало (пол не опускался ниже fS); иначе положение на
   * ТИКЕ ПОСАДКИ (x, y) и в конце прохода (ex, ey).
   */
  const descend = (map, doors, x0, y0, a, r, pace, fS) => {
    const b = { x: x0, y: y0, radius: r };
    let land = null;
    for (let t = 0; t < 60; t++) {
      const px = b.x;
      const py = b.y;
      slide(b, pace * Math.cos(a), pace * Math.sin(a), map, [], doors, true);
      if (land === null && floorUnder(map, b.x, b.y) < fS) land = { x: b.x, y: b.y };
      if (b.x === px && b.y === py) break;
    }
    return land === null ? null : { ...land, ex: b.x, ey: b.y };
  };

  // 1. ТОЧКА ВЛАДЕЛЬЦА настоящим Sim: R4 «Уральский бункер», «Площадка радара»
  //    (секрет, пол 48) → угол «площадка × марш» у точки (17,25) (двор, пол 32).
  //    Курс −18° (на восток с дрейфом к северу: центр пересекает линию x = 17
  //    у точки (17,25)), 40 тиков «вперёд»; затем 120 тиков «бьюсь в стены» —
  //    72 направления, вперёд/назад, стрейфы (сценарий репро диагностики).
  //    Врагов нет: одна геометрия.
  const ural = createUralRaidMap();
  const uralQuiet = (x, y, angle) => ({ ...ural, playerSpawns: [{ x, y, angle }], spawns: ural.spawns.filter((sp) => sp.kind === 'item') });
  {
    const s = createSimState(20261209, uralQuiet(15.5, 25.5, 0), '');
    const p = s.players[0];
    const course = (-18 * Math.PI) / 180;
    const f0 = floorUnder(s.map, p.x, p.y);
    let landTick = -1;
    let land = null;
    play(s, () => [{ kind: 'angleDelta', delta: course - p.angle }, { kind: 'move', dir: 1 }], 40, (t) => {
      if (landTick < 0 && floorUnder(s.map, p.x, p.y) < f0) {
        landTick = t;
        land = { x: p.x, y: p.y, hp: p.hp };
      }
    });
    const landFloor = land === null ? null : floorUnder(s.map, land.x, land.y);
    R.ok(`Е7 точка владельца: R4, сход с «Площадки радара» (пол 48) курсом −18° к углу «площадка × марш» у (17,25) — падение на тике ${landTick + 1}, пол ${landFloor}, 6 HP по ПАД-2`, landTick >= 0 && f0 === 48 && landFloor === 32 && land.hp === 94, `тик ${landTick + 1}, пол ${f0} → ${landFloor}, HP ${land === null ? '—' : land.hp}`);
    R.ok('…посадка ВНЕ строгого теста обеих граней: центр в r + кожа от запада (x = 17) и севера (y = 25) — до фикса r − 7,2e-16, круг «пересекал» обе стены', land !== null && land.x > 17 + RB && land.x < 17 + RB + TOL && land.y > 25 + RB && land.y < 25 + RB + TOL, `x = ${land === null ? '—' : land.x}, y = ${land === null ? '—' : land.y}, r + кожа = ${RB + SKIN}`);
    const after = 40 - (landTick + 1);
    const drift = land === null ? 0 : p.x - land.x;
    const expectDrift = after * PACE * Math.cos((18 * Math.PI) / 180);
    R.ok(`…после посадки тело СКОЛЬЗИТ вдоль северной стены: за ${after} тиков ушло на восток ${drift.toFixed(3)} кл (курс даёт ${expectDrift.toFixed(3)}; до фикса — 0: стоял в углу)`, land !== null && after > 0 && drift >= 0.9 * expectDrift && Math.abs(p.y - (25 + RB)) < TOL, `сдвиг ${drift.toFixed(3)}, y = ${p.y}`);
    // Тик засчитан, если тело сдвинулось ИМЕННО В ЭТОМ тике (а не просто стоит
    // вне стартовой точки) — иначе «шагнуло один раз и встало» прошло бы.
    let movedTicks = 0;
    for (let t = 0; t < 120; t++) {
      const a = (2 * Math.PI * (t % 72)) / 72;
      const px = p.x;
      const py = p.y;
      stepSim(s, [{ kind: 'angleDelta', delta: a - p.angle }, { kind: 'move', dir: t % 2 === 0 ? 1 : -1 }, { kind: 'strafe', dir: t % 3 === 0 ? 1 : t % 3 === 1 ? -1 : 0 }]);
      if (p.x !== px || p.y !== py) movedTicks++;
    }
    R.ok(`…120 тиков «бьюсь в стены» (72 направления, вперёд/назад, стрейфы): тело двигалось в ${movedTicks} тиках из 120 (порог ≥ 100 — частичная блокировка направлений тоже ловится; до фикса — 0 тиков: MOVED_NONE навсегда)`, landTick >= 0 && movedTicks >= 100, `финал (${p.x.toFixed(3)}, ${p.y.toFixed(3)}), исход ${s.outcome ?? 'нет'}`);
  }

  // 2. ЦЕНТР РОВНО НА ГРАНИ следа: плато 16 (раздел A), шаги 0,125 — точные
  //    в binary64 (4,5 → 4,625 → 4,75 → 4,875 → 5,0): центр встаёт точно на
  //    линию x = 5, клетка плато (4;2) для нового пола — стена, расстояние до
  //    её следа ноль. До фикса depenetrate выходил сразу («направление не
  //    определено»), круг накрывал след — отказывали все четыре стороны
  //    (обычный шаг 0,05 < r не выводит). Теперь — выход по нормали грани
  //    (на восток) на r + кожу.
  {
    const map = plateauMap(16);
    const b = { x: 4.5, y: 2.5, radius: RB };
    for (let i = 0; i < 3; i++) slide(b, 0.125, 0, map, [], null, true);
    R.ok('Е7 центр на грани: предусловие — три точных шага 0,125, центр на 4,875, тело на плато 16', b.x === 4.875 && floorUnder(map, b.x, b.y) === 16, `x = ${b.x}, пол ${floorUnder(map, b.x, b.y)}`);
    slide(b, 0.125, 0, map, [], null, true); // x = 5,0 — сход: центр точно на линии
    const lawful = lawfulAt(map, null, b.x, b.y, RB);
    R.ok('…сход: центр точно на линии x = 5 — выталкивание по нормали грани: центр на r + кожа ВОСТОЧНЕЕ линии (5,200000001), посадка законна (до фикса центр оставался на x = 5)', b.x > 5 + RB && b.x < 5 + RB + TOL && b.y === 2.5 && lawful, `x = ${b.x}, y = ${b.y}, законно ${lawful}`);
    const alongN = { x: b.x, y: b.y, radius: RB };
    const alongS = { x: b.x, y: b.y, radius: RB };
    const back = { x: b.x, y: b.y, radius: RB };
    slide(alongN, 0, -PACE, map, [], null, true);
    slide(alongS, 0, PACE, map, [], null, true);
    const backRes = slide(back, -PACE, 0, map, [], null, true);
    R.ok('…первый шаг ВДОЛЬ грани проходит в обе стороны (до фикса — отказ: круг «в стене»); шаг назад на плато — стена (Восхождение больше Ступени)', alongN.y < b.y && alongS.y > b.y && backRes === MOVED_NONE && back.x === b.x, `юг ${alongS.y}, север ${alongN.y}, назад ${backRes}`);
    // …и ЦЕНТР РОВНО В УГЛУ следа: север (4;3) и запад (3;4) — стены, диагональ
    // (3;3) свободна; сход с севера при x ровно 4,0 и с запада при y ровно 4,0 —
    // центр точно в точке угла (4,0; 4,0). Граней две: уводит та, чья нормаль
    // оставляет центр в ЕГО клетке, — тело остаётся на новом полу 0 в клетке
    // (4;4). «Всегда по x» уводило бы центром в западную стену — и на её пол 16.
    {
      const w = 8;
      const h = 8;
      const cells = grid(['########', '#......#', '#......#', '#......#', '#......#', '#......#', '#......#', '########'], w, h);
      const floorH = new Uint8Array(w * h);
      const ceilH = new Uint8Array(w * h).fill(48);
      floorH[3 * w + 4] = 16; // север (4;3) — клетка, с которой сошли
      floorH[4 * w + 3] = 16; // запад (3;4) — вторая стена угла
      const cornerMap = { width: w, height: h, cells, zones: [], floorH, ceilH };
      const outcomes = [];
      for (const [x0, y0, dx, dy] of [[4.0, 3.9, 0, 0.1], [3.9, 4.0, 0.1, 0]]) {
        const c = { x: x0, y: y0, radius: RB };
        slide(c, dx, dy, cornerMap, [], null, true);
        outcomes.push({ x: c.x, y: c.y, floor: floorUnder(cornerMap, c.x, c.y), lawful: lawfulAt(cornerMap, null, c.x, c.y, RB), free: escapeDir(cornerMap, null, c.x, c.y) !== null });
      }
      R.ok(
        '…центр ровно в УГЛУ следа (север и запад — стены, диагональ свободна): сход при x ровно 4,0 и при y ровно 4,0 — уводит грань, оставляющая центр в своей клетке: тело в (4,2; 4,2) на НОВОМ полу 0, законно, подвижно (до фикса — центр в точке угла, 0/72)',
        outcomes.every((o) => o.x > 4.2 && o.x < 4.2 + TOL && o.y > 4.2 && o.y < 4.2 + TOL && o.floor === 0 && o.lawful && o.free),
        outcomes.map((o) => `(${o.x.toFixed(3)}, ${o.y.toFixed(3)}) пол ${o.floor}, законно ${o.lawful}`).join('; '),
      );
    }
  }

  // 3. КЛАСС «выпуклый угол двух стен у кромки падения» на настоящих картах:
  //    систематические углы отчёта диагностики (минимальный набор) и «иглы»
  //    центра-на-грани. Для каждого угла — старты в стоячих клетках над ним
  //    (сетка 0,05) × курсы на точку угла (±30°, шаг 10°), до 60 тиков slide.
  const worlds = {};
  for (const [key, data] of Object.entries({ R1: createKrakowRaidMap(), R3: createHighlandRaidMap(), R4: ural, R8: createCorsairShipRaidMap(), R9: createHiroshimaRaidMap() })) worlds[key] = createSimState(7, data, '');
  /** [карта, свободная клетка C (cx, cy), точка угла (px, py)]: две соседние по осям клетки C у этой точки — стены для тела на полу C. */
  const CORNERS = [
    ['R4', 17, 25, 17, 25],
    ['R4', 19, 30, 20, 31],
    ['R4', 14, 16, 14, 17],
    ['R4', 16, 16, 17, 17],
    ['R1', 20, 8, 21, 8],
    ['R1', 20, 8, 20, 8],
    ['R1', 28, 18, 29, 18],
    ['R1', 28, 19, 29, 20],
    ['R3', 11, 8, 11, 8],
    ['R8', 17, 24, 17, 24],
    ['R9', 22, 9, 23, 10],
    // «иглы»: центр ровно на линии клетки после полушага (второй случай 378)
    ['R4', 20, 32, 21, 32],
    ['R9', 7, 8, 7, 9],
    ['R9', 7, 8, 7, 8],
  ];
  /**
   * Обход угла телом (r, шаг; спуск не больше maxDrop). Счёт: посадок ниже
   * стартового пола; из них «в угол» (центр не дальше r от обеих граней),
   * законных на тике посадки, КЛИНЬЕВ (на тике посадки или в конце прохода
   * не идёт ни одно из 72 направлений) и нарушений инварианта «законно ИЛИ
   * свободное направление».
   */
  const scanCorner = (key, cx, cy, px, py, r, pace, maxDrop) => {
    const { map, doors } = worlds[key];
    const W = map.width;
    const H = map.height;
    const cell = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 1 : map.cells[y * W + x]);
    const fC = floorHAt(map, cx, cy);
    const dxk = px > cx ? 1 : -1;
    const dyk = py > cy ? 1 : -1;
    const res = {
      corner: cell(cx, cy) === 0 && !isPassableCell(map, cx + dxk, cy, fC, doors, true, fC) && !isPassableCell(map, cx, cy + dyk, fC, doors, true, fC),
      landings: 0,
      touch: 0,
      lawful: 0,
      wedged: 0,
      broken: 0,
      sample: '',
    };
    const g = 0.05;
    const n = Math.round(1 / g);
    // Стоячие клетки над углом, откуда можно упасть в C: обе стены и диагональ.
    for (const [sx, sy] of [[cx + dxk, cy], [cx, cy + dyk], [cx + dxk, cy + dyk]]) {
      if (cell(sx, sy) !== 0 || (map.rampId?.[sy * W + sx] ?? 0) !== 0) continue;
      const fS = floorHAt(map, sx, sy);
      if (fS <= fC || fS - fC > maxDrop) continue;
      const low = floorLowAt(map, sx, sy);
      for (let j = 1; j < n; j++) {
        for (let i = 1; i < n; i++) {
          const x0 = sx + i * g;
          const y0 = sy + j * g;
          if (!isFree(map, x0, y0, r, [], null, doors, fS, true, low)) continue;
          const base = Math.atan2(py - y0, px - x0);
          for (let k = -30; k <= 30; k += 10) {
            const run = descend(map, doors, x0, y0, base + (k * Math.PI) / 180, r, pace, fS);
            if (run === null) continue;
            res.landings++;
            if (Math.abs(run.x - px) <= r + TOL && Math.abs(run.y - py) <= r + TOL) res.touch++;
            const lawful = lawfulAt(map, doors, run.x, run.y, r);
            if (lawful) res.lawful++;
            const stuck = escapeDir(map, doors, run.x, run.y, r, pace) === null;
            const stuckEnd = escapeDir(map, doors, run.ex, run.ey, r, pace) === null;
            if (stuck || stuckEnd) res.wedged++;
            if ((stuck && !lawful) || (stuckEnd && !lawfulAt(map, doors, run.ex, run.ey, r))) res.broken++;
            if ((stuck || stuckEnd) && res.sample === '') res.sample = `старт (${x0.toFixed(2)}, ${y0.toFixed(2)}) пол ${fS} → посадка (${run.x}, ${run.y}), законно ${lawful}`;
          }
        }
      }
    }
    return res;
  };
  const cornerName = (cx, cy, px, py) => (px > cx ? (py > cy ? 'ЮВ' : 'СВ') : py > cy ? 'ЮЗ' : 'СЗ');
  const total = { landings: 0, touch: 0, lawful: 0, wedged: 0, broken: 0 };
  for (const [key, cx, cy, px, py] of CORNERS) {
    const res = scanCorner(key, cx, cy, px, py, RB, PACE, Infinity);
    for (const f of Object.keys(total)) total[f] += res[f];
    R.ok(
      `Е7 угол ${cornerName(cx, cy, px, py)} клетки (${cx},${cy}) ${key}: посадок ${res.landings} (в угол ${res.touch}), законных ${res.lawful}, КЛИНОВ ${res.wedged}${res.sample === '' ? '' : ` — ${res.sample}`}`,
      res.corner && res.landings > 0 && res.touch > 0 && res.wedged === 0 && res.broken === 0 && res.lawful === res.landings,
      res.corner ? '' : 'угол неприменим: сосед по оси — не стена',
    );
  }
  R.ok(
    `Е7 инвариант «после падения тело не в клине»: d² ≥ r² от граней (isFree на новом полу) ИЛИ свободное направление — 0 нарушений на ${total.landings} посадках в ${CORNERS.length} углах (телом оперативника); все посадки законны — круг вне строгого теста обеих граней (кожа посадки)`,
    total.landings > 0 && total.wedged === 0 && total.broken === 0 && total.lawful === total.landings,
    JSON.stringify(total),
  );
  // То же телом СПРЫГИВАЮЩЕГО ВРАГА ([К] В-16: кукла 0,3; гарпунщик 0,35;
  // спуск — в пределах ПАД-4): приземлившийся в угол враг терял все
  // направления — tryStep возвращал тело на место, и он стоял навсегда.
  for (const kind of ['puppet', 'corsair-harpooner']) {
    const r = ENEMIES[kind].hitRadius;
    const pace = ENEMIES[kind].speedPerSec / 60;
    const tot = { landings: 0, touch: 0, lawful: 0, wedged: 0, broken: 0 };
    const samples = [];
    for (const [key, cx, cy, px, py] of CORNERS) {
      const res = scanCorner(key, cx, cy, px, py, r, pace, FALL.aiDescendMaxDropUnits);
      for (const f of Object.keys(tot)) tot[f] += res[f];
      if (res.wedged > 0 && samples.length < 3) samples.push(`${key} (${cx},${cy}) × ${res.wedged}: ${res.sample}`);
    }
    R.ok(
      `Е7 тело врага ${kind} (r ${r}): спрыгивания в те же углы в пределах ПАД-4 — посадок ${tot.landings} (в угол ${tot.touch}), законных ${tot.lawful}, КЛИНОВ ${tot.wedged}`,
      tot.landings > 0 && tot.touch > 0 && tot.wedged === 0 && tot.broken === 0,
      samples.join('; '),
    );
  }
  // «Иглы» — точные сценарии, где центр после схода встаёт РОВНО на линию
  // клетки (сняты сканом диагностики: старт и курс на точку угла). До фикса
  // все девять заканчивались одним: центр ровно на x = 7, 9, 21, 24 или 37,
  // посадка незаконна, 0/72 направлений — выталкивание выходило сразу
  // («направление не определено»). Теперь центр уходит по нормали грани, и
  // тело приходит к концу прохода в законном положении.
  const NEEDLES = [
    ['R4', 20.6, 31.25, 21, 32],
    ['R4', 20.25, 31.6, 21, 32],
    ['R9', 6.6, 8.7, 7, 9],
    ['R9', 6.8, 8.85, 7, 9],
    ['R9', 6.6, 7.7, 7, 8],
    ['R9', 6.8, 7.85, 7, 8],
    ['R1', 24.08, 3.94, 24, 4],
    ['R1', 36.94, 26.92, 37, 27],
    ['R9', 8.52, 28.86, 9, 29],
  ];
  {
    const bad = [];
    const rests = [];
    for (const [key, x0, y0, px, py] of NEEDLES) {
      const { map, doors } = worlds[key];
      const fS = floorUnder(map, x0, y0);
      const run = descend(map, doors, x0, y0, Math.atan2(py - y0, px - x0), RB, PACE, fS);
      if (run === null) {
        bad.push(`${key} (${x0},${y0}) — не упало`);
        continue;
      }
      // Клин мог созреть и позже тика посадки (тело ещё скользило к линии) —
      // поэтому проверяется конец прохода: где тело осталось бы навсегда.
      const lawful = lawfulAt(map, doors, run.ex, run.ey, RB);
      const free = escapeDir(map, doors, run.ex, run.ey) !== null;
      if (!(lawful && free)) bad.push(`${key} (${x0},${y0}) → стоит (${run.ex}, ${run.ey}), законно ${lawful}, подвижно ${free}`);
      rests.push(`${key}: посадка (${run.x.toFixed(3)}, ${run.y.toFixed(3)}), конец (${run.ex.toFixed(3)}, ${run.ey.toFixed(3)})`);
    }
    R.ok(
      `Е7 «иглы» центра-на-грани (${NEEDLES.length} сценариев, где центр встаёт ровно на линию клетки после полушага; R1/R4/R9): к концу прохода тело в законном положении и подвижно (до фикса — центр на линии, 0/72 направлений)`,
      bad.length === 0,
      bad.length === 0 ? rests.join('; ') : bad.join('; '),
    );
  }

  // 4. ОДИНОЧНАЯ СТЕНА: та же площадка R4, сход на юг с (15;25)=48 во двор
  //    (15;26)=32 — посадка у следа площадки; ПЕРВЫЙ шаг вдоль стены
  //    (восток/запад) проходит. До фикса центр стоял на r − 7,2e-16 от грани,
  //    и первый шаг вдоль неё отбрасывался (35/72 направлений).
  {
    const { map, doors } = worlds.R4;
    const b = { x: 15.5, y: 25.5, radius: RB };
    let landed = -1;
    for (let t = 0; t < 40 && landed < 0; t++) {
      slide(b, 0, PACE, map, [], doors, true);
      if (floorUnder(map, b.x, b.y) < 48) landed = t;
    }
    const lawful = lawfulAt(map, doors, b.x, b.y, RB);
    const east = { x: b.x, y: b.y, radius: RB };
    const west = { x: b.x, y: b.y, radius: RB };
    slide(east, PACE, 0, map, [], doors, true);
    slide(west, -PACE, 0, map, [], doors, true);
    R.ok(
      `Е7 одиночная стена: сход на юг с площадки R4 (15;25)=48 → (15;26)=32 (тик ${landed + 1}) — посадка в r + кожа от грани (до фикса r − 7,2e-16), законна; ПЕРВЫЙ шаг вдоль стены проходит на восток и на запад (до фикса — отказ)`,
      landed >= 0 && floorUnder(map, b.x, b.y) === 32 && b.y > 26 + RB && b.y < 26 + RB + TOL && lawful && east.x > b.x && west.x < b.x,
      `y = ${b.y}, восток ${east.x}, запад ${west.x}, законно ${lawful}`,
    );
    // Настоящий Sim: тот же сход командами; первый тик после посадки — стрейф вдоль стены.
    const s = createSimState(20261209, uralQuiet(15.5, 25.5, Math.PI / 2), '');
    const p = s.players[0];
    let landTick = -1;
    for (let t = 0; t < 40 && landTick < 0; t++) {
      stepSim(s, [{ kind: 'move', dir: 1 }]);
      if (floorUnder(s.map, p.x, p.y) < 48) landTick = t;
    }
    const x0 = p.x;
    const y0 = p.y;
    stepSim(s, [{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: -1 }]); // лицом на юг: стрейф вправо — вдоль стены на восток («вперёд» отпущено: намерение держится, пока ввод его не сменит)
    R.ok(
      `…настоящим Sim: падение на тике ${landTick + 1}, первым тиком после посадки стрейф вдоль стены — тело ушло на восток ровно на шаг (до фикса — MOVED_NONE)`,
      landTick >= 0 && Math.abs(p.x - x0 - PACE) < TOL && p.y === y0,
      `x ${x0} → ${p.x}, y ${y0} → ${p.y}`,
    );
    // Строгий режим не тронут (363/315): без разрешения падения кромка — стена.
    const strict = { x: 15.5, y: 25.5, radius: RB };
    for (let t = 0; t < 40; t++) slide(strict, 0, PACE, map, [], doors, false);
    R.ok(
      '…без разрешения падения (путь, ИИ, правило 363) кромка — та же стена: тело осталось на площадке, упёршись в грань',
      floorUnder(map, strict.x, strict.y) === 48 && strict.y < 26 && strict.y >= 26 - RB - 2 * PACE,
      `y = ${strict.y}, пол ${floorUnder(map, strict.x, strict.y)}`,
    );
  }
}

// Код возврата — по итогу смоука (как heights-smoke): до SUMWOLF-378 файл
// заканчивался `R.finish();` без exit — упавшая проверка не роняла
// `npm run test:fall` (rc всегда 0), регрессия Е7 была бы немой.
const passed = R.finish();
process.exit(passed ? 0 : 1);
