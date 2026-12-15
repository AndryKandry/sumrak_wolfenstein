/**
 * Детерминизм-смоук симуляции (SUMWOLF-4, перенос — SUMWOLF-22). Запуск:
 *   npm run test:sim   (или node tests/sim/determinism-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-smoke), проверки идут в node, без DOM.
 * Через публичный API sim (apply/update/getSnapshot) проверяется:
 *  - детерминизм: тот же сид + те же команды → побайтно те же снапшоты, включая
 *    сущности и их порядок; другой сид → другие маршруты врагов;
 *  - независимость от частоты кадров: неровный dt → то же состояние на том же тике;
 *  - коллизии: тела не бывают в стенах и друг в друге; игрок упирается в тело врага;
 *  - вид field (SUMWOLF-6): Силовое поле Инженера — сущность sim, не тело:
 *    порядок id не ломает, оперативник проходит, срок по ENGINEER_DEVICE,
 *    детерминизм с полем на карте держит;
 *  - боёвка (SUMWOLF-5) активна: команды trigger/fire/switch/select/angleDelta/
 *    scheme применяются к состоянию и видны в снапшотах (ствол, обойма, угол).
 *    Сам оперативник в смоук-сценах по цели не стреляет: курок оставляет след
 *    в Арсенале, попадания в сценах делают только враги;
 *  - ИИ (SUMWOLF-10): враги бьют оперативника, Рейд завершается исходом «death»;
 *  - анимация: фазы считаются от тика, walk ⇔ сущность сдвинулась, разовая
 *    анимация замирает на фазе 1;
 *  - правила инвариантов кадра — общие с ai/tools.mjs
 *    (tests/sim/frame-invariants.mjs, SUMWOLF-55);
 *  - таймер: исход «fail» на тике 43 200 замораживает мир побайтно;
 *  - словари ключей Рейда (passNames / passKinds): связь рода и имени и предел
 *    длины имени — ошибки старта на данных (createSimState, SUMWOLF-371/359);
 *  - поля оперативника, отсутствие живых ссылок;
 *  - статически: в src/sim нет Math.random/Date.now/performance.now/DOM.
 * Юнит-проверки геометрии и анимации — на экспортах модулей бандла.
 *
 * Мир — фикстура STUB_RAID из src/sim/world.ts (SUMWOLF-10): карта-заглушка
 * 16×16 и спавны всех видов. Для длинных прогонов (детерминизм 3600 тиков,
 * Таймер до нуля) из неё выводится «тихий» Рейд без врагов — оперативник
 * доживает до исхода «fail» по Таймеру.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import {
  EPS,
  TICK_HZ,
  animPhaseOk,
  idsAscendingOk,
  isAnim,
  isEnemyBody,
  phaseLinearApplies,
  phaseStep,
  phaseStepOk,
  sameIdList,
  stepWithinNorm,
  timerRemainMsAt,
  walkAnimOk,
} from './frame-invariants.mjs';

import { leadOf } from '../lib/lead.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-smoke');
/** Тот же бандл с minify — как в прод-сборке (npm run build). */
const OUT_MIN = resolve(ROOT, 'tmp', 'sim-smoke-min');
/** Сид Рейда из main.ts (REID_SEED). */
const REID = 20261125;

async function bundle() {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: OUT,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: {
          sim: 'src/sim/sim.ts',
          state: 'src/sim/state.ts',
          entities: 'src/sim/entities.ts',
          collision: 'src/sim/collision.ts',
          rng: 'src/sim/rng.ts',
          world: 'src/sim/world.ts',
          assets: 'src/assets/sprites.ts',
          stats: 'src/sim/data/stats.ts',
          raidmap: 'src/sim/data/raid-map.ts',
        },
        formats: ['es'],
        fileName: (_format, entryName) => `${entryName}.mjs`,
      },
    },
  });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: OUT_MIN,
      emptyOutDir: true,
      minify: true,
      lib: {
        entry: { sim: 'src/sim/sim.ts' },
        formats: ['es'],
        fileName: (_format, entryName) => `${entryName}.mjs`,
      },
    },
  });
  const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);
  return {
    simMin: await import(pathToFileURL(resolve(OUT_MIN, 'sim.mjs')).href),
    sim: await load('sim'),
    state: await load('state'),
    entities: await load('entities'),
    collision: await load('collision'),
    rng: await load('rng'),
    world: await load('world'),
    assets: await load('assets'),
    stats: await load('stats'),
    raidmap: await load('raidmap'),
  };
}

// ---------- учёт результатов ----------
let passed = 0;
let failed = 0;
function report(ok, label, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
}
const near = (label, actual, expected, eps = 1e-9) =>
  report(Math.abs(actual - expected) <= eps, label, `ожидалось ${expected}, получено ${actual}`);
const isTrue = (label, cond, detail = '') => report(Boolean(cond), label, detail);
const info = (label, detail) => console.log(`  ..  ${label}  [${detail}]`);
/** Ожидается ошибка; `includes` — обязательный кусок её текста: чужая ошибка не засчитывается. */
const throws = (label, fn, includes) => {
  try {
    fn();
  } catch (err) {
    const msg = String(err && err.message);
    return report(msg.includes(includes), label, msg.includes(includes) ? msg : `текст не совпал («${includes}»): ${msg}`);
  }
  return report(false, label, 'ошибка не брошена');
};
/** Разность фаз по модулю 1: циклическая анимация могла завернуться. */
const phaseNear = (label, actual, expected) => {
  let d = (actual - expected) % 1;
  if (d < 0) d += 1;
  const err = Math.min(d, 1 - d);
  report(err <= 1e-9, label, `ожидалось ${expected} (mod 1), получено ${actual}`);
};

const { sim, simMin, state, entities, collision, rng, world, assets, stats, raidmap } = await bundle();
const { Sim, TICK_MS } = sim;
const { createSimState } = state;
const {
  spawnEntities,
  startAnim,
  animPhaseAt,
  toEntitySnapshot,
  isSolidBody,
  IDLE_PERIOD_TICKS,
  WALK_PERIOD_TICKS,
  ENEMY_WALK_SPEED,
} = entities;
const { slide, isFree, BODY_RADIUS, MOVED_NONE, MOVED_X, MOVED_Y, MOVED_XY } = collision;
/**
 * Радиус тела врага ([К] В-16, SUMWOLF-90): 0,3 против 0,2 у оперативника — в
 * проём шириной в клетку проходит один. Контакт «оперативник — враг» и «враг —
 * враг» считается из радиусов тел, а не из 2 × BODY_RADIUS.
 */
const { ENEMY_BODY_RADIUS } = stats;
const PLAYER_ENEMY_CONTACT = BODY_RADIUS + ENEMY_BODY_RADIUS;
const { makeRng } = rng;
const { STUB_MAP, MAP_W, MAP_H, PLAYER_SPAWN, STUB_SPAWNS, STUB_RAID } = world;
/**
 * Тихий Рейд: та же фикстура без врагов (только предметы). Оперативника никто
 * не бьёт, исход приходит от Таймера — «fail» на тике 43 200. Выводится из
 * STUB_RAID, а не копится в tests/: данные карты остаются в src/sim/world.ts.
 */
const QUIET_RAID = { ...STUB_RAID, spawns: STUB_RAID.spawns.filter((sp) => sp.kind === 'item') };

/** Чуть меньше тика: один update() даёт не больше одного тика. */
const DT = TICK_MS * (1 - 1e-9);
/** Виды сущностей — контракт EntityKind. */
const KINDS = ['raider', 'soldier', 'puppet', 'puppeteer', 'item'];
const ITEM_KEY_PREFIX = 'item:';
const TIMER_TOTAL_TICKS = 12 * 60 * TICK_HZ;
/** Canonical-ключи спрайтов — реальный словарь src/assets (объявляет его visuals). */
const SPRITE_KEYS = new Set(assets.createSpriteTable().keys());
/**
 * Ключ сущности по контракту EntityKind: у врага — имя вида, у предмета —
 * «item:имя» (голого item в словаре нет); и такой ключ есть в словаре src/assets.
 */
function spriteKeyOk(e) {
  const byContract =
    e.kind === 'item'
      ? typeof e.spriteKey === 'string' && e.spriteKey.length > ITEM_KEY_PREFIX.length && e.spriteKey.startsWith(ITEM_KEY_PREFIX)
      : e.spriteKey === e.kind;
  return byContract && SPRITE_KEYS.has(e.spriteKey);
}

// ---------- управление sim через публичный API ----------
const tickOf = (s) => s.getSnapshot().tick;

/** Ровно n тиков. Рейд с наступившим исходом не шагает — это ошибка теста. */
function stepTicks(s, n) {
  for (let i = 0; i < n; i++) {
    const t = tickOf(s);
    let guard = 0;
    while (tickOf(s) === t) {
      const outcome = s.getSnapshot().outcome;
      if (outcome !== undefined) throw new Error(`Рейд завершился («${outcome}») на тике ${t}: мир заморожен, update() тик не продвигает`);
      s.update(DT);
      if (++guard > 64) throw new Error('update() не продвигает тик');
    }
  }
}

/** Сценарий ввода: [тик, команда]; команда встаёт в очередь, когда sim стоит на тике. */
const SCRIPT = [
  [0, { kind: 'move', dir: 1 }],
  [150, { kind: 'turn', dir: 1 }],
  [170, { kind: 'turn', dir: 0 }],
  [320, { kind: 'move', dir: 0 }],
  [320, { kind: 'turn', dir: 1 }],
  [360, { kind: 'turn', dir: 0 }],
  [360, { kind: 'move', dir: -1 }],
  [380, { kind: 'move', dir: 1 }],
  [450, { kind: 'turn', dir: -1 }],
  [480, { kind: 'turn', dir: 0 }],
  [600, { kind: 'fire' }],
  [600, { kind: 'switch' }],
  [600, { kind: 'use' }],
  [601, { kind: 'move', dir: 0 }],
  [610, { kind: 'switch' }],
  [620, { kind: 'switch' }],
  [630, { kind: 'switch' }],
  [640, { kind: 'switch' }],
  [650, { kind: 'switch' }],
  [900, { kind: 'turn', dir: 1 }],
  [960, { kind: 'turn', dir: 0 }],
  [1500, { kind: 'move', dir: 0 }],
  [2100, { kind: 'move', dir: 1 }],
  [2700, { kind: 'switch' }],
  [3300, { kind: 'turn', dir: -1 }],
];
/** Ранний сценарий: разворот, западная стена, скольжение. Враги не успевают помешать. */
const EARLY = [
  [0, { kind: 'turn', dir: 1 }],
  [40, { kind: 'turn', dir: 0 }],
  [40, { kind: 'move', dir: 1 }],
  [46, { kind: 'turn', dir: -1 }],
  [52, { kind: 'turn', dir: 0 }],
  [60, { kind: 'move', dir: 0 }],
];

/** Команды сценария, подготовленные на этом тике; возвращает новый индекс. */
function takeDue(script, k, tick) {
  const due = [];
  while (k < script.length && script[k][0] === tick) due.push(script[k++][1]);
  return [k, due];
}

/**
 * Два независимых sim, шаги чередуются (один экземпляр не влияет на другой);
 * оба получают одни и те же команды на тех же тиках. Прогон останавливается на
 * исходе Рейда — мир заморожен, дальше сравнивать нечего; frozenAt — тик останова
 * (−1, если за total исхода не было).
 */
function runPaired(seedA, seedB, total, script, raid, onTick) {
  const a = new Sim(seedA, raid);
  const b = new Sim(seedB, raid);
  const ha = createHash('sha256');
  const hb = createHash('sha256');
  let same = 0;
  let samePlayer = 0;
  let firstDiff = -1;
  let frozenAt = -1;
  let k = 0;
  let due;
  if (onTick) onTick(0, a.getSnapshot(), b.getSnapshot());
  for (let t = 1; t <= total; t++) {
    const oa = a.getSnapshot().outcome;
    const ob = b.getSnapshot().outcome;
    if (oa !== undefined || ob !== undefined) {
      // Исход обязан наступить у обоих на одном тике и быть одним и тем же.
      if (oa !== ob && firstDiff < 0) firstDiff = t;
      frozenAt = t;
      break;
    }
    [k, due] = takeDue(script, k, t - 1);
    for (const cmd of due) {
      a.apply(cmd);
      b.apply(cmd);
    }
    stepTicks(a, 1);
    stepTicks(b, 1);
    const ja = JSON.stringify(a.getSnapshot());
    const jb = JSON.stringify(b.getSnapshot());
    ha.update(`${ja}\n`);
    hb.update(`${jb}\n`);
    if (ja === jb) same++;
    else if (firstDiff < 0) firstDiff = t;
    const pa = JSON.parse(ja);
    const pb = JSON.parse(jb);
    delete pa.entities;
    delete pb.entities;
    if (JSON.stringify(pa) === JSON.stringify(pb)) samePlayer++;
    if (onTick) onTick(t, JSON.parse(ja), JSON.parse(jb));
  }
  return { a, b, same, samePlayer, firstDiff, frozenAt, ticks: frozenAt < 0 ? total : frozenAt - 1, hashA: ha.digest('hex'), hashB: hb.digest('hex') };
}

/** Один sim, лог снапшота на каждом тике (index = тик); стоп — на исходе Рейда. */
function runCanonical(seed, total, script, raid, SimClass = Sim) {
  const s = new SimClass(seed, raid);
  const log = [JSON.stringify(s.getSnapshot())];
  let k = 0;
  for (let t = 1; t <= total; t++) {
    if (s.getSnapshot().outcome !== undefined) break;
    let due;
    [k, due] = takeDue(script, k, t - 1);
    for (const cmd of due) s.apply(cmd);
    stepTicks(s, 1);
    log.push(JSON.stringify(s.getSnapshot()));
  }
  return log;
}

/** Кадры неровной длины, мс: ~15–900 Гц, с ограничением main.ts (<= 250 мс). */
const CHUNKS = [16.6667, 7.3, 33.4, 12.5, 21.2, 3.1, 28.6, 9.9, 41.7, 5.5, 100, 250, 1.1, 66.7];

/** Пройти n тиков неровными кусками; у границы команд — ровными тиками. */
function advanceChunked(s, n, stat) {
  let done = 0;
  let i = 0;
  while (done < n) {
    if (s.getSnapshot().outcome !== undefined) return; // исход заморозил мир
    const left = n - done;
    if (left < 32) {
      stepTicks(s, left);
      done += left;
      break;
    }
    const before = tickOf(s);
    s.update(CHUNKS[i++ % CHUNKS.length]);
    const stepped = tickOf(s) - before;
    stat.updates++;
    stat.ticks += stepped;
    if (stepped > 1) stat.multi++;
    if (stepped > left) throw new Error('перелёт через границу команды');
    done += stepped;
  }
}

/** Тот же сценарий, но время идёт неровными кусками; лог — на границах сегментов. */
function runChunked(seed, total, script, raid) {
  const s = new Sim(seed, raid);
  const log = new Map();
  const stat = { updates: 0, ticks: 0, multi: 0 };
  let k = 0;
  let t = 0;
  log.set(0, JSON.stringify(s.getSnapshot()));
  while (t < total) {
    let due;
    [k, due] = takeDue(script, k, t);
    for (const cmd of due) s.apply(cmd);
    const next = k < script.length ? Math.min(script[k][0], total) : total;
    advanceChunked(s, next - t, stat);
    if (s.getSnapshot().outcome !== undefined) break;
    t = next;
    log.set(t, JSON.stringify(s.getSnapshot()));
  }
  return { log, stat };
}

// ---------- независимая геометрия (не код из src/sim) ----------
/** Расстояние от точки до ближайшей стены; вне карты — стена. */
function wallClearance(map, x, y) {
  let best = Infinity;
  for (let cy = Math.floor(y - 1); cy <= Math.floor(y + 1); cy++) {
    for (let cx = Math.floor(x - 1); cx <= Math.floor(x + 1); cx++) {
      const solid = cx < 0 || cy < 0 || cx >= map.width || cy >= map.height || map.cells[cy * map.width + cx] !== 0;
      if (!solid) continue;
      const px = Math.max(cx, Math.min(x, cx + 1));
      const py = Math.max(cy, Math.min(y, cy + 1));
      best = Math.min(best, Math.hypot(x - px, y - py));
    }
  }
  return best;
}

/**
 * Живой враг — единственное твёрдое тело sim (entities.ts isSolidBody: solid,
 * не убит и не убран). Виды перечислены по контракту EntityKind, а не «всё, что
 * не предмет»: вид field (Силовое поле Инженера, SUMWOLF-6) — сущность sim, но
 * не тело, и смоук не должен считать его стеной (секция 8b).
 */
const isEnemy = isEnemyBody;

function newAcc() {
  return {
    minWall: Infinity,
    minBody: Infinity,
    inWall: [],
    overlap: [],
    tooFast: [],
    nearBodies: 0,
    orderOk: true,
    idsStable: true,
    badAnim: [],
    badPhase: [],
    badKey: [],
    walkMismatch: [],
    phaseJump: [],
    itemMoved: 0,
    deadSeen: 0,
    hpDrops: 0,
    animSeen: new Set(),
    walkTicks: 0,
    idleTicks: 0,
    playerOneAxis: 0,
    timerBad: [],
    weaponSlots: new Set(),
  };
}

/** Инварианты кадра: никто в стене, твёрдые тела не пересекаются. */
function checkFrame(snap, acc) {
  for (const b of [leadOf(snap), ...snap.entities]) {
    const d = wallClearance(snap.map, b.x, b.y);
    acc.minWall = Math.min(acc.minWall, d);
    if (d < BODY_RADIUS - EPS) acc.inWall.push(snap.tick);
  }
  const solids = [leadOf(snap), ...snap.entities.filter(isEnemy)];
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const d = Math.hypot(solids[i].x - solids[j].x, solids[i].y - solids[j].y);
      acc.minBody = Math.min(acc.minBody, d);
      if (d < 2 * BODY_RADIUS - EPS) acc.overlap.push(snap.tick);
      if (d < 2 * BODY_RADIUS + 0.02) acc.nearBodies++;
    }
  }
}

/** Сущности кадра: порядок, ключи, анимация, скорость. `prev` — предыдущий тик. */
function checkEntities(prev, snap, acc) {
  if (!idsAscendingOk(snap.entities)) acc.orderOk = false;
  if (prev && !sameIdList(prev.entities, snap.entities)) acc.idsStable = false;
  for (const e of snap.entities) {
    const p = prev && prev.entities.find((q) => q.id === e.id);
    if (!isAnim(e.anim)) acc.badAnim.push(`${snap.tick}:${e.id}:${e.anim}`);
    // Правило фазы — общее (frame-invariants.mjs): циклические строго в [0, 1);
    // разовые и кукла в подъёме (anim.ts: startRise, anim остаётся idle) — ровно
    // 1 на последнем кадре.
    if (!animPhaseOk(e)) acc.badPhase.push(`${snap.tick}:${e.id}:${e.anim}:${e.animPhase}`);
    if (!spriteKeyOk(e)) acc.badKey.push(`${snap.tick}:${e.id}:${e.spriteKey}`);
    if (e.dead) acc.deadSeen++;
    if (!isEnemy(e)) continue;
    acc.animSeen.add(e.anim);
    if (e.anim === 'walk') acc.walkTicks++;
    if (e.anim === 'idle') acc.idleTicks++;
    if (!p) continue;
    const moved = p.x !== e.x || p.y !== e.y;
    if (e.kind === 'item' && moved) acc.itemMoved++;
    if (!walkAnimOk(e.anim, moved)) acc.walkMismatch.push(`${snap.tick}:${e.id}:${e.anim}`);
    const step = Math.hypot(e.x - p.x, e.y - p.y);
    if (!stepWithinNorm(step, ENEMY_WALK_SPEED, EPS)) acc.tooFast.push(`${snap.tick}:${e.id}:${step}`);
    // Подъём куклы идёт своим темпом (puppetRiseTicks) и меняет состояние —
    // линейность проверяем только у обычной ходьбы/стояния вне подъёма.
    if (phaseLinearApplies(p, e)) {
      const period = e.anim === 'walk' ? WALK_PERIOD_TICKS : IDLE_PERIOD_TICKS;
      const d = phaseStep(p.animPhase, e.animPhase, period);
      if (!phaseStepOk(d)) acc.phaseJump.push(`${snap.tick}:${e.id}:${d}`);
    }
  }
}

/** Оперативник и Таймер необратимости кадра. */
function checkPlayer(prev, snap, acc) {
  const p = leadOf(snap); // Ведущий кадра — тот же оперативник, что был «player» сингла
  acc.weaponSlots.add(p.weaponSlot);
  const was = prev ? leadOf(prev) : undefined; // Ведущий прошлого кадра
  if (was && p.hp < was.hp) acc.hpDrops++;
  if (was) {
    const step = Math.hypot(p.x - was.x, p.y - was.y);
    if (step > 3 / TICK_HZ + EPS) acc.tooFast.push(`${snap.tick}:player:${step}`);
    if (step > EPS && (p.x === was.x || p.y === was.y)) acc.playerOneAxis++;
  }
  // Формула контракта (types.ts): целые мс из номера тика, без накопления.
  const expect = timerRemainMsAt(TIMER_TOTAL_TICKS, snap.tick);
  if (snap.timerRemainMs !== expect || !Number.isInteger(snap.timerRemainMs)) {
    acc.timerBad.push(`${snap.tick}:${snap.timerRemainMs}≠${expect}`);
  }
}

function reportAcc(acc, title) {
  console.log(`  -- ${title}`);
  isTrue('тела не бывают в стенах (радиус 0.2)', acc.inWall.length === 0, `мин. зазор ${acc.minWall.toFixed(6)}`);
  isTrue('твёрдые тела не пересекаются (игрок + враги)', acc.overlap.length === 0, `мин. дистанция ${acc.minBody.toFixed(6)}`);
  isTrue('скорость шага в пределах нормы', acc.tooFast.length === 0, acc.tooFast[0] ?? '');
  isTrue('id — целые, строго по возрастанию', acc.orderOk);
  isTrue('порядок массива entities стабилен по тикам', acc.idsStable);
  isTrue('spriteKey по контракту и есть в словаре src/assets', acc.badKey.length === 0, `${acc.badKey.length} ${acc.badKey[0] ?? ''}`);
  isTrue('anim из набора контракта', acc.badAnim.length === 0, `${acc.badAnim.length}`);
  isTrue('animPhase: циклические в [0, 1), разовые — ровно 1 на последнем кадре', acc.badPhase.length === 0, `${acc.badPhase.length} ${acc.badPhase[0] ?? ''}`);
  isTrue("anim 'walk' ⇔ сущность сдвинулась за тик", acc.walkMismatch.length === 0, acc.walkMismatch[0] ?? '');
  isTrue('фаза анимации линейна по тику (период в тиках)', acc.phaseJump.length === 0, acc.phaseJump[0] ?? '');
  isTrue('предметы стоят на месте', acc.itemMoved === 0);
  isTrue('за этот прогон никто не умирает (урона ещё нет)', acc.deadSeen === 0, String(acc.deadSeen));
  isTrue('Таймер необратимости = Math.round(max(0, total − тик) × 1000 / 60), целое', acc.timerBad.length === 0, `${acc.timerBad.length} ${acc.timerBad[0] ?? ''}`);
  info('анимации врагов', `walk ${acc.walkTicks}, idle ${acc.idleTicks} тик-сущностей`);
  info('сближения тел < 0.42 кл.', `${acc.nearBodies} кадров`);
  info('кадры хода игрока по одной оси (скольжение)', String(acc.playerOneAxis));
}

// ======================================================================
console.log('== 1. RNG: makeRng (mulberry32) ==');
{
  const a = makeRng(REID);
  const b = makeRng(REID);
  const c = makeRng(REID + 1);
  let same = 0;
  let diff = 0;
  let inRange = true;
  for (let i = 0; i < 10000; i++) {
    const x = a();
    const y = b();
    const z = c();
    if (x === y) same++;
    if (x !== z) diff++;
    if (!(x >= 0 && x < 1) || !(z >= 0 && z < 1)) inRange = false;
  }
  isTrue('тот же сид → та же последовательность (10 000 чисел)', same === 10000);
  isTrue('другой сид → другая последовательность', diff === 10000, `совпало ${10000 - diff}`);
  isTrue('числа в [0, 1)', inRange);
}

console.log('\n== 2. Снапшот на тике 0: форма и стартовые значения ==');
{
  const s0 = new Sim(REID, STUB_RAID).getSnapshot();
  isTrue('tick = 0', s0.tick === 0);
  isTrue('map — карта-фикстура 16×16 (та же ссылка, что и world.STUB_MAP)', s0.map === STUB_MAP && s0.map.width === MAP_W && s0.map.height === MAP_H);
  isTrue('MAP_W/MAP_H/STUB_MAP/PLAYER_SPAWN на месте (смоук движка импортирует их)', MAP_W === 16 && MAP_H === 16 && STUB_MAP.cells.length === 256 && STUB_MAP.cells[0] === 1 && STUB_MAP.cells[MAP_W + 1] === 0 && JSON.stringify(PLAYER_SPAWN) === JSON.stringify({ x: 1.5, y: 1.5, angle: 0 }));
  isTrue('doors — массив (в фикстуре STUB_RAID дверей нет)', Array.isArray(s0.doors) && s0.doors.length === 0);
  isTrue('outcome на старте не задан (Рейд идёт)', s0.outcome === undefined, String(s0.outcome));
  isTrue('entities — массив', Array.isArray(s0.entities) && s0.entities.length > 0, `${s0.entities.length} сущностей`);
  const kinds = new Set(s0.entities.map((e) => e.kind));
  isTrue('все 5 видов на карте: raider, soldier, puppet, puppeteer, item', KINDS.every((k) => kinds.has(k)), [...kinds].join(', '));
  isTrue('id — целые, уникальные, по возрастанию', idsAscendingOk(s0.entities));
  isTrue('spriteKey по контракту (враг = вид, предмет = item:имя) и есть в словаре src/assets', s0.entities.every(spriteKeyOk), s0.entities.filter((e) => !spriteKeyOk(e)).map((e) => e.spriteKey).join(','));
  const itemKeys = s0.entities.filter((e) => e.kind === 'item').map((e) => e.spriteKey);
  isTrue('предметы-заглушки: item:medkit, item:ammo и Точка эвакуации (закрытый ключ), голого item нет',
    itemKeys.join() === 'item:medkit,item:ammo,item:evac-closed', itemKeys.join());
  info('словарь спрайтов src/assets', [...SPRITE_KEYS].join(' '));
  isTrue('anim = idle, dead = false в старте', s0.entities.every((e) => e.anim === 'idle' && e.dead === false && e.animPhase >= 0 && e.animPhase < 1));
  // Точка эвакуации — сущность sim (SUMWOLF-35): ставится после спавнов данных,
  // id следующий по порядку, ключ закрытого состояния — на Этапе 'hunt'.
  const evac = s0.entities[STUB_SPAWNS.length];
  isTrue('спавны стоят в точках данных', s0.entities.slice(0, STUB_SPAWNS.length).every((e, i) => e.x === STUB_SPAWNS[i].x && e.y === STUB_SPAWNS[i].y));
  isTrue(`Точка эвакуации — сущность №${STUB_SPAWNS.length + 1}: id, ключ закрытого состояния, evacPos данных (2.5; 1.5)`,
    s0.entities.length === STUB_SPAWNS.length + 1 && evac && evac.id === STUB_SPAWNS.length + 1
      && evac.spriteKey === 'item:evac-closed' && evac.x === 2.5 && evac.y === 1.5,
    evac ? `#${evac.id} ${evac.spriteKey} (${evac.x}; ${evac.y})` : 'нет');

  const p = leadOf(s0);
  near('игрок в Точке входа (x)', p.x, 1.5);
  near('игрок в Точке входа (y)', p.y, 1.5);
  near('игрок смотрит на восток', p.angle, 0);
  isTrue('weaponSlot = 2 — стартовый «Судья» в слоте 2 (слоты Арсенала 1..6)', p.weaponSlot === 2 && p.weaponId === 'judge');
  isTrue('classId — строка (заглушка: класс не выбран)', typeof p.classId === 'string', JSON.stringify(p.classId));
  isTrue('hp/maxHp — числа, hp = maxHp', p.hp === p.maxHp && p.maxHp > 0, `${p.hp}/${p.maxHp}`);
  isTrue('resource/resourceMax — числа, resource ≤ resourceMax (без класса — 0/0)', Number.isFinite(p.resource) && Number.isFinite(p.resourceMax) && p.resource >= 0 && p.resource <= p.resourceMax, `${p.resource}/${p.resourceMax}`);
  isTrue('weaponId — строка (заглушка)', typeof p.weaponId === 'string', JSON.stringify(p.weaponId));
  isTrue('ammo — целое ≥ 0 («Судья»: обойма 5)', Number.isInteger(p.ammo) && p.ammo >= 0, String(p.ammo));
  isTrue('ammoReserve = null — бесконечный боезапас', p.ammoReserve === null);
  isTrue('passIds — пустой массив', Array.isArray(p.passIds) && p.passIds.length === 0);
  isTrue('kills = 0', p.kills === 0);

  near('Таймер: total = 12 игровых минут (SPEC)', s0.timerTotalMs, 12 * 60 * 1000, 0);
  near('Таймер: остаток на тике 0 = total', s0.timerRemainMs, s0.timerTotalMs, 0);
  isTrue('Таймер: целые мс — total и остаток', Number.isInteger(s0.timerTotalMs) && Number.isInteger(s0.timerRemainMs));
  const s1t = new Sim(REID, raidmap.createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
  stepTicks(s1t, 1);
  near('Таймер: на тике 1 остаток = Math.round(43199 × 1000 / 60) = 719983', s1t.getSnapshot().timerRemainMs, 719983, 0);
  stepTicks(s1t, 2);
  near('Таймер: на тике 3 остаток = Math.round(43197 × 1000 / 60) = 719950', s1t.getSnapshot().timerRemainMs, 719950, 0);
  const keys = Object.keys(s0).sort();
  isTrue('события — пустой массив (в фикстуре ничего не происходит)', Array.isArray(s0.events) && s0.events.length === 0, String(s0.events.length));
  isTrue('секреты: найдено 0 из 0 в фикстуре', s0.secretsFound === 0 && s0.secretsTotal === 0, `${s0.secretsFound}/${s0.secretsTotal}`);
  isTrue('все обязательные поля Snapshot выдаются (Отряд и Ведущий; сокращения сингла player нет — SUMWOLF-163)', ['doors', 'entities', 'events', 'leadPlayerId', 'map', 'players', 'secretsFound', 'secretsTotal', 'tick', 'timerRemainMs', 'timerTotalMs'].every((k) => keys.includes(k)) && !keys.includes('player'), keys.join(','));
  const pk = Object.keys(p).sort();
  isTrue('все необязательные поля PlayerSnapshot выдаются', ['ammo', 'ammoReserve', 'angle', 'classId', 'hp', 'kills', 'maxHp', 'passIds', 'passTiers', 'resource', 'resourceMax', 'weaponId', 'weaponSlot', 'weapons', 'x', 'y'].every((k) => pk.includes(k)), pk.join(','));
}

console.log('\n== 3. Снапшот без живых ссылок ==');
{
  const s = new Sim(REID, STUB_RAID);
  stepTicks(s, 30);
  const s1 = s.getSnapshot();
  const s2 = s.getSnapshot();
  const before = JSON.stringify(s.getSnapshot());
  isTrue('каждый getSnapshot() — новые объекты (entities, doors, записи Отряда)', s1.entities !== s2.entities && s1.doors !== s2.doors && leadOf(s1) !== leadOf(s2));
  isTrue('сущности — новые объекты, содержимое то же', s1.entities.length > 0 && s1.entities.every((e, i) => e !== s2.entities[i] && JSON.stringify(e) === JSON.stringify(s2.entities[i])));
  isTrue('passIds — новый массив', leadOf(s1).passIds !== leadOf(s2).passIds);
  isTrue('карта — одна неизменяемая ссылка (адаптер движка опознаёт её)', s1.map === s2.map);
  // Портим возвращённый снапшот: sim этого не должен заметить.
  s1.entities[0].x = 123;
  s1.entities.push({ id: 999 });
  s1.entities.length = 0;
  s1.doors.push({ x: 0 });
  leadOf(s1).hp = 1;
  leadOf(s1).passIds.push('x');
  isTrue('мутация возвращённого снапшота не влияет на sim', JSON.stringify(s.getSnapshot()) === before);
}

console.log('\n== 4. Детерминизм: тот же сид + те же команды → те же снапшоты ==');
// Тихий Рейд (без врагов): 1800 тиков без исхода — чистая проверка детерминизма.
const accs = [];
for (const seed of [REID, 1, 4242]) {
  const accA = newAcc();
  const accB = newAcc();
  let prevA = null;
  let prevB = null;
  const r = runPaired(seed, seed, 1800, SCRIPT, QUIET_RAID, (t, a, b) => {
    checkFrame(a, accA);
    checkFrame(b, accB);
    if (t > 0) {
      checkEntities(prevA, a, accA);
      checkPlayer(prevA, a, accA);
      checkEntities(prevB, b, accB);
      checkPlayer(prevB, b, accB);
    }
    prevA = a;
    prevB = b;
  });
  const title = `сид ${seed}, 1800 тиков`;
  isTrue(`${title}: снапшоты побайтно равны на каждом тике (2 экземпляра, шаги чередуются)`, r.same === 1800 && r.firstDiff < 0, `${r.same}/1800, первое расхождение: ${r.firstDiff}`);
  isTrue(`${title}: sha256 логов совпадает`, r.hashA === r.hashB, r.hashA.slice(0, 16));
  reportAcc(accA, `${title}: инварианты`);
  accs.push(accA);
}
// С врагами (STUB_RAID): Рейд заканчивается исходом «death» — враги бьют
// оперативника; инварианты обязаны держаться до исхода, ИИ — обе ветки.
{
  const accA = newAcc();
  let prevA = null;
  const r = runPaired(REID, REID, 600, SCRIPT, STUB_RAID, (t, a) => {
    checkFrame(a, accA);
    if (t > 0) {
      checkEntities(prevA, a, accA);
      checkPlayer(prevA, a, accA);
    }
    prevA = a;
  });
  const outcome = r.a.getSnapshot().outcome;
  // Урон от врагов идёт, но исхода за 600 тиков нет: тревога больше не каскадит
  // через стены (ALARM: крик — 4 кл по прямой), толпа на оперативника не сходится.
  isTrue('с врагами: урон наносится, исхода за 600 тиков нет', accA.hpDrops > 0 && r.frozenAt < 0 && outcome === undefined, `${accA.hpDrops} тиков с уроном, outcome ${outcome}, тик ${r.a.getSnapshot().tick}`);
  isTrue('с врагами: снапшоты побайтно равны на каждом тике', r.same === r.ticks && r.firstDiff < 0, `${r.same}/${r.ticks}, первое расхождение: ${r.firstDiff}`);
  isTrue('с врагами: hp оперативника падает (числа урона)', accA.hpDrops > 0, `${accA.hpDrops} тиков с уроном`);
  reportAcc(accA, 'с врагами: инварианты до исхода');
  isTrue('враги и ходят, и стоят (обе ветки ИИ работают)', accA.animSeen.has('walk') && accA.animSeen.has('idle'), `${accA.walkTicks}/${accA.idleTicks}`);
}

console.log('\n== 5. Другой сид → другие маршруты врагов ==');
{
  // Длинный прогон: маршруты врагов зависят от сида; игрок взаимодействует с врагами
  // как с телами, поэтому его путь тоже может разойтись — это корректно.
  const accA = newAcc();
  const accB = newAcc();
  let prevA = null;
  let prevB = null;
  const r = runPaired(REID, REID + 1, 600, SCRIPT, STUB_RAID, (t, a, b) => {
    checkFrame(a, accA);
    checkFrame(b, accB);
    if (t > 0) {
      checkEntities(prevA, a, accA);
      checkPlayer(prevA, a, accA);
      checkEntities(prevB, b, accB);
      checkPlayer(prevB, b, accB);
    }
    prevA = a;
    prevB = b;
  });
  const ea = r.a.getSnapshot().entities;
  const eb = r.b.getSnapshot().entities;
  isTrue('маршруты врагов различаются (сид влияет через rng)', JSON.stringify(ea) !== JSON.stringify(eb));
  isTrue('хеши логов различаются', r.hashA !== r.hashB);
  isTrue('состав и порядок id одинаковы (сид не меняет состав)', ea.map((e) => e.id).join() === eb.map((e) => e.id).join());
  info('тики, где сущности разошлись', String(r.ticks - r.same));
  reportAcc(accB, `сид ${REID + 1}: инварианты`);
  // Ранний прогон: игрок не берёт ничего из rng, и враги не успевают его коснуться.
  let playerSame = 0;
  let entitiesDiffer = 0;
  runPaired(REID, REID + 1, 60, EARLY, STUB_RAID, (t, a, b) => {
    // Траектория (позиция и взгляд): hp в сравнение не входит — урон врагов
    // зависит от сида и к траектории оперативника отношения не имеет.
    const flat = (p) => JSON.stringify([p.x, p.y, p.angle, p.weaponSlot]);
    if (flat(leadOf(a)) === flat(leadOf(b))) playerSame++;
    if (JSON.stringify(a.entities) !== JSON.stringify(b.entities)) entitiesDiffer++;
  });
  isTrue('игрок не берёт ничего из rng: на свободном пути его траектория не зависит от сида', playerSame === 61, `${playerSame}/61`);
  isTrue('сущности при этом различаются почти каждый тик', entitiesDiffer >= 59, `${entitiesDiffer}/61`);
  const pa = new Sim(REID, STUB_RAID).getSnapshot().entities;
  const pb0 = new Sim(REID + 1, STUB_RAID).getSnapshot().entities;
  isTrue('сдвиг фазы простоя — из сида', pa.some((e, i) => e.animPhase !== pb0[i].animPhase));
}

console.log('\n== 6. Независимость от частоты кадров (неровный dt) ==');
{
  const total = 3600;
  const canonical = runCanonical(REID, total, SCRIPT, QUIET_RAID);
  const { log, stat } = runChunked(REID, total, SCRIPT, QUIET_RAID);
  let equal = 0;
  let firstDiff = -1;
  for (const [t, j] of log) {
    if (canonical[t] === j) equal++;
    else if (firstDiff < 0) firstDiff = t;
  }
  isTrue('тот же тик + те же команды → то же состояние при неровном dt', firstDiff < 0 && equal === log.size, `${equal}/${log.size} точек, первое расхождение: ${firstDiff}`);
  info('режим неровного времени', `${stat.updates} update(), ${stat.ticks} тиков, из них multi-tick: ${stat.multi}`);
  isTrue('update(0) не двигает sim', (() => {
    const s = new Sim(REID, STUB_RAID);
    const t0 = tickOf(s);
    for (let i = 0; i < 100; i++) s.update(0);
    return tickOf(s) === t0;
  })());
  isTrue('дробный остаток не теряется: 60 × TICK_MS/2 → 30 тиков', (() => {
    const s = new Sim(REID, STUB_RAID);
    for (let i = 0; i < 60; i++) s.update(TICK_MS / 2);
    return tickOf(s) === 30;
  })());
  info('sha256 канонического прогона (сид 20261125, 3600 тиков, тихий Рейд)', createHash('sha256').update(`${canonical.join('\n')}\n`).digest('hex').slice(0, 32));
  // Прод-сборка (minify): другая компиляция, та же арифметика — тот же прогон.
  const prod = runCanonical(REID, total, SCRIPT, QUIET_RAID, simMin.Sim);
  const h = (log) => createHash('sha256').update(`${log.join('\n')}\n`).digest('hex');
  isTrue('бандл с minify (прод-сборка) даёт побайтно тот же прогон', canonical.length === prod.length && canonical.every((j, t) => j === prod[t]) && h(canonical) === h(prod), `${h(prod).slice(0, 32)}`);
}

console.log('\n== 7. Движение игрока: стены и скольжение (ранние тики, враги не мешают) ==');
{
  const s = new Sim(REID, STUB_RAID);
  const snaps = [s.getSnapshot()];
  let k = 0;
  for (let t = 1; t <= 90; t++) {
    let due;
    [k, due] = takeDue(EARLY, k, t - 1);
    for (const cmd of due) s.apply(cmd);
    stepTicks(s, 1);
    snaps.push(s.getSnapshot());
  }
  const P = (t) => leadOf(snaps[t]);
  near('поворот 20 тиков = 90° по часовой', P(20).angle, Math.PI / 2);
  near('поворот 40 тиков = 180°', P(40).angle, Math.PI);
  near('без команды move стоит (x)', P(40).x, 1.5);
  near('без команды move стоит (y)', P(40).y, 1.5);
  // Западная стена ряда y = 1 — ячейка x = 0, её грань x = 1; контакт при x = 1.2.
  isTrue('идёт на запад и упирается в стену: контакт x = 1 + 0.2 (не дальше шага)', P(60).x >= 1.2 - EPS && P(60).x <= 1.25 + EPS, `x = ${P(60).x}`);
  isTrue('стена не пускает: с 46-го тика x только прижимается (шаг ≤ 0.05) и не растёт', Array.from({ length: 14 }, (_, i) => P(46 + i).x - P(47 + i).x).every((d) => d >= 0 && d <= 0.051) && P(60).x <= P(46).x + EPS);
  isTrue('до поворота y не уходит (1.5)', Math.abs(P(45).y - 1.5) < EPS, String(P(45).y));
  isTrue('скольжение вдоль стены: y растёт каждый тик 46..59', Array.from({ length: 14 }, (_, i) => P(46 + i).y < P(47 + i).y).every(Boolean), `y: ${P(45).y.toFixed(4)} → ${P(60).y.toFixed(4)}`);
  isTrue('намерение держится, пока не отпущено', P(60).y > P(46).y + 0.1);
  isTrue('после move=0 стоит 30 тиков (x и y не меняются)', P(60).x === P(90).x && P(60).y === P(90).y);
  isTrue('враги наносят урон издалека: hp за 90 тиков упал, оперативник жив', P(90).hp < P(0).hp && P(90).hp > 0, `${P(0).hp} → ${P(90).hp}`);
  const b = new Sim(REID, STUB_RAID);
  b.apply({ kind: 'move', dir: -1 });
  stepTicks(b, 3);
  near('назад 3 тика: x = 1.5 − 3 × 0.05', leadOf(b.getSnapshot()).x, 1.35);
  const f = new Sim(REID, STUB_RAID);
  f.apply({ kind: 'move', dir: 1 });
  stepTicks(f, 10);
  near('вперёд 10 тиков: x = 1.5 + 10 × 0.05', leadOf(f.getSnapshot()).x, 2.0);
  const l = new Sim(REID, STUB_RAID);
  l.apply({ kind: 'turn', dir: -1 });
  stepTicks(l, 20);
  near('поворот против часовой: −90°', leadOf(l.getSnapshot()).angle, -Math.PI / 2);
  const sw = new Sim(REID, STUB_RAID);
  const slots = [];
  for (let i = 0; i < 7; i++) {
    sw.apply({ kind: 'switch' });
    stepTicks(sw, 1);
    slots.push(leadOf(sw.getSnapshot()).weaponSlot);
  }
  // Боёвка SUMWOLF-5: switch идёт по кругу только по имеющимся стволам. У
  // заглушки без класса их два — кинжал в слоте 1 и «Судья» в слоте 2, пустые
  // слоты 3..6 цикл пропускает.
  const owned = leadOf(new Sim(REID, STUB_RAID).getSnapshot()).weapons.length;
  isTrue(
    'switch циклит только по имеющимся стволам (слоты 1 ↔ 2), пустые слоты пропускает',
    owned === 2 && slots.join() === '1,2,1,2,1,2,1' && slots.every((s) => s === 1 || s === 2),
    `стволов ${owned}: ${slots.join()}`,
  );
}

console.log('\n== 8. Игрок давит на врага: тело блокирует (интеграция) ==');
function pursuit(seed, ticks) {
  const s = new Sim(seed, STUB_RAID);
  const acc = newAcc();
  let prev = s.getSnapshot();
  checkFrame(prev, acc);
  let events = 0;
  let minDist = Infinity;
  for (let t = 1; t <= ticks; t++) {
    if (s.getSnapshot().outcome !== undefined) break; // исход: мир заморожен
    const p = s.getSnapshot();
    const pl = leadOf(p); // Ведущий до шага
    const target = p.entities
      .filter(isEnemy)
      .map((e) => ({ e, d: Math.hypot(e.x - pl.x, e.y - pl.y) }))
      .sort((u, v) => u.d - v.d)[0];
    const desired = Math.atan2(target.e.y - pl.y, target.e.x - pl.x);
    let diff = desired - pl.angle;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    s.apply({ kind: 'turn', dir: diff > 0.02 ? 1 : diff < -0.02 ? -1 : 0 });
    s.apply({ kind: 'move', dir: 1 });
    stepTicks(s, 1);
    const q = s.getSnapshot();
    const ql = leadOf(q); // Ведущий после шага
    const along = (ql.x - pl.x) * Math.cos(desired) + (ql.y - pl.y) * Math.sin(desired);
    const d = Math.hypot(target.e.x - ql.x, target.e.y - ql.y);
    minDist = Math.min(minDist, d);
    // Стена в радиусе шага не может быть причиной: путь на шаг свободен от стен.
    const wallFar = wallClearance(q.map, ql.x, ql.y) >= BODY_RADIUS + 3 / TICK_HZ + EPS;
    if (Math.abs(diff) < 0.05 && d < PLAYER_ENEMY_CONTACT + 0.02 && along < 0.005 && wallFar) events++;
    checkFrame(q, acc);
    checkEntities(prev, q, acc);
    checkPlayer(prev, q, acc);
    prev = q;
  }
  const end = s.getSnapshot();
  isTrue(`сид ${seed}: игрок не заходит в тело врага (давит вплотную и стоит)`, events >= 10 && minDist >= PLAYER_ENEMY_CONTACT - EPS, `событий ${events}, мин. дистанция ${minDist.toFixed(4)} (норма ≥ ${PLAYER_ENEMY_CONTACT.toFixed(1)})`);
  isTrue(`сид ${seed}: враги наносят урон до исхода «death»`, leadOf(end).hp === 0 && end.outcome === 'death', `hp ${leadOf(end).hp}, outcome ${end.outcome}, тик ${end.tick}`);
  isTrue(`сид ${seed}: Таймер не виноват (исход раньше 43 200)`, end.tick < TIMER_TOTAL_TICKS, `${end.tick} < ${TIMER_TOTAL_TICKS}`);
  reportAcc(acc, `сид ${seed}: инварианты`);
}
pursuit(REID, 2400);
pursuit(777, 2400);

console.log('\n== 8b. Вид field: Силовое поле Инженера — сущность sim, не тело (интеграция) ==');
{
  // Поле (SUMWOLF-6, fields.ts) — сущность вида field: врагу клетка непроходима,
  // оперативник проходит сквозь неё. Смоук обязан не считать её телом — иначе
  // инвариант «твёрдые тела не пересекаются» краснел бы на оперативнике, вошедшем
  // в клетку поля (solids здесь — по контракту isSolidBody: только живые враги).
  const DURATION = stats.ENGINEER_DEVICE.durationTicks;
  const scene = () => {
    const s = new Sim(REID, QUIET_RAID, 'engineer');
    s.apply({ kind: 'special' }); // поле — в клетке перед оперативником
    stepTicks(s, 1);
    return s;
  };
  const placed = scene();
  const f = placed.getSnapshot().entities.find((e) => e.kind === 'field');
  isTrue('special Инженера ставит поле: сущность вида field в клетке перед оперативником (2.5; 1.5)', f !== undefined && f.x === 2.5 && f.y === 1.5, f ? `#${f.id} (${f.x}; ${f.y}) ${f.spriteKey}` : 'нет');
  isTrue('ключ вида field по контракту (spriteKey = kind) и есть в словаре src/assets; dead = false', f !== undefined && spriteKeyOk(f) && f.dead === false, f ? f.spriteKey : 'нет');
  const ids = placed.getSnapshot().entities.map((e) => e.id);
  isTrue('порядок id не ломается: поле — последняя сущность, id продолжает список', idsAscendingOk(placed.getSnapshot().entities) && f !== undefined && f.id === ids[ids.length - 1], `ids: ${ids.join(',')}`);

  // Прогон с полем на карте держит инварианты кадра; оперативник входит в клетку.
  const acc = newAcc();
  let prev = null;
  let entered = -1;
  const w = scene();
  for (let t = 0; t < 90; t++) {
    w.apply({ kind: 'move', dir: 1 });
    stepTicks(w, 1);
    const snap = w.getSnapshot();
    if (entered < 0 && f !== undefined && Math.floor(leadOf(snap).x) === Math.floor(f.x) && Math.floor(leadOf(snap).y) === Math.floor(f.y)) entered = snap.tick;
    checkFrame(snap, acc);
    if (prev !== null) {
      checkEntities(prev, snap, acc);
      checkPlayer(prev, snap, acc);
    }
    prev = snap;
  }
  isTrue('поле — не тело: оперативник проходит сквозь него и стоит в его клетке', entered > 0, `клетка поля занята на тике ${entered}`);
  reportAcc(acc, 'поле на карте: инварианты');

  // Срок: снимается ровно через durationTicks после установки, в снапшоте его нет.
  const q = scene();
  const placedTick = tickOf(q);
  let removedTick = -1;
  while (q.getSnapshot().outcome === undefined && removedTick < 0 && tickOf(q) < placedTick + DURATION + 10) {
    stepTicks(q, 1);
    if (!q.getSnapshot().entities.some((e) => e.kind === 'field')) removedTick = tickOf(q);
  }
  isTrue(`поле снято ровно через ENGINEER_DEVICE.durationTicks (${DURATION} тиков = 20 с): в снапшоте вида field нет`, removedTick === placedTick + DURATION, `поставка на тике ${placedTick}, снятие на тике ${removedTick}`);

  // Детерминизм с полем: тот же сид + те же команды → побайтно те же снапшоты.
  const runFieldLog = () => {
    const s = scene();
    const log = [JSON.stringify(s.getSnapshot())];
    let k = 0;
    for (let t = tickOf(s); t <= 600; t++) {
      if (s.getSnapshot().outcome !== undefined) break;
      let due;
      [k, due] = takeDue(SCRIPT, k, t - 1);
      for (const cmd of due) s.apply(cmd);
      stepTicks(s, 1);
      log.push(JSON.stringify(s.getSnapshot()));
    }
    return log;
  };
  const la = runFieldLog();
  const lb = runFieldLog();
  isTrue('детерминизм с полем на карте: два прогона побайтно совпадают', la.length === lb.length && la.every((j, i) => j === lb[i]), `${la.length} снапшотов, sha ${createHash('sha256').update(`${la.join('\n')}\n`).digest('hex').slice(0, 12)}`);
}

console.log('\n== 9. Таймер необратимости до нуля: исход «fail» замораживает мир ==');
{
  // Тихий Рейд: никто не мешает — Рейд доходит до Таймера и проваливается.
  const s = new Sim(REID, QUIET_RAID);
  let guard = 0;
  // Один update(250) — до 16 тиков: запас 40, чтобы не перескочить границу.
  while (tickOf(s) < TIMER_TOTAL_TICKS - 40) {
    s.update(250);
    if (++guard > 6000) throw new Error('Таймер не доходит до нуля');
  }
  stepTicks(s, TIMER_TOTAL_TICKS - 1 - tickOf(s));
  near('за тик до конца остаток = Math.round(1 × 1000 / 60) = 17', s.getSnapshot().timerRemainMs, Math.round(1000 / TICK_HZ), 0);
  stepTicks(s, 1);
  const end = s.getSnapshot();
  isTrue('на тике 43200 остаток = ровно 0, исход «fail»', tickOf(s) === TIMER_TOTAL_TICKS && end.timerRemainMs === 0 && end.outcome === 'fail', `${tickOf(s)} / ${end.timerRemainMs} / ${end.outcome}`);
  const frozen = JSON.stringify(end);
  // Мир заморожен: команды не принимаются, время не идёт, снапшот тот же.
  for (const cmd of [{ kind: 'move', dir: 1 }, { kind: 'turn', dir: 1 }, { kind: 'fire' }, { kind: 'use' }]) s.apply(cmd);
  for (let i = 0; i < 50; i++) s.update(250);
  const after = s.getSnapshot();
  isTrue('после исхода снапшот побайтно заморожен: тик стоит, ввод не влияет', JSON.stringify(after) === frozen && tickOf(s) === TIMER_TOTAL_TICKS, `тиков после исхода: ${tickOf(s) - TIMER_TOTAL_TICKS}`);
  isTrue('…Таймер на итогах не уходит в минус', after.timerRemainMs === 0 && after.outcome === 'fail', `${after.timerRemainMs} / ${after.outcome}`);
}

console.log('\n== 10. Юнит: анимация (фазы от тика) ==');
{
  /** Свободная точка в заглушке: ряд y = 4, x = 4..12 открыт. */
  const OPEN = { kind: 'raider', x: 5.5, y: 4.5 };
  const e = spawnEntities([OPEN], STUB_MAP, [], makeRng(1))[0];
  near('idle со спавна: фаза на тике 0 = сдвигу из сида', animPhaseAt(e, 0), e.phaseOffset, 0);
  startAnim(e, 'idle', 100);
  phaseNear('idle повторно не перезапускается: фаза идёт от спавна (100/90)', animPhaseAt(e, 100), e.phaseOffset + 100 / 90);
  phaseNear('idle: период 90 тиков', animPhaseAt(e, 100 + IDLE_PERIOD_TICKS), animPhaseAt(e, 100));
  phaseNear('idle: полпериода = +0.5', animPhaseAt(e, 145), animPhaseAt(e, 100) + 0.5);
  const before = animPhaseAt(e, 150);
  startAnim(e, 'idle', 150);
  near('idle: повторный вызов не сбрасывает фазу', animPhaseAt(e, 150), before);
  let inRange = true;
  for (let t = 0; t < 2000; t++) if (!(animPhaseAt(e, t) >= 0 && animPhaseAt(e, t) < 1)) inRange = false;
  isTrue('idle: фаза всегда в [0, 1)', inRange);
  startAnim(e, 'pain', 500, 10);
  startAnim(e, 'idle', 600);
  near('вход в idle из другой анимации: начало цикла = сдвиг', animPhaseAt(e, 600), e.phaseOffset, 0);
  startAnim(e, 'walk', 200);
  near('walk: начало = сдвиг', animPhaseAt(e, 200), e.phaseOffset, 0);
  near('walk: период 20 тиков', animPhaseAt(e, 200 + WALK_PERIOD_TICKS), e.phaseOffset);
  phaseNear('walk: 10 тиков = полцикла', animPhaseAt(e, 210), animPhaseAt(e, 200) + 0.5);
  startAnim(e, 'pain', 300, 10);
  near('pain: начало 0', animPhaseAt(e, 300), 0, 0);
  near('pain: середина 0.5', animPhaseAt(e, 305), 0.5);
  near('pain: конец 1', animPhaseAt(e, 310), 1, 0);
  near('pain: замирает на 1', animPhaseAt(e, 1000), 1, 0);
  startAnim(e, 'pain', 320, 10);
  near('pain: повторный удар перезапускает', animPhaseAt(e, 320), 0, 0);
  startAnim(e, 'attack', 400, 0);
  near('attack без длительности → 1', animPhaseAt(e, 400), 1, 0);
  startAnim(e, 'death', 500, 30);
  near('death: 1 к концу', animPhaseAt(e, 530), 1, 0);
  isTrue('снимок: идёт анимация смерти, dead = false', toEntitySnapshot(e, 510).anim === 'death' && toEntitySnapshot(e, 510).dead === false);
  e.dead = true;
  const d = toEntitySnapshot(e, 511);
  near('снимок: убитый — фаза смерти ОТ тика гибели (+11 из 30), не готовая единица', d.animPhase, 11 / 30);
  isTrue('снимок: убитый — anim death, dead = true', d.anim === 'death' && d.dead === true);
  near('снимок: труп — фаза ровно 1 к концу падения (тик гибели + 30)', toEntitySnapshot(e, 530).animPhase, 1, 0);
  isTrue('снимок: труп — фаза 1 и через 500 тиков после падения', toEntitySnapshot(e, 1030).animPhase === 1);
  isTrue('isSolidBody: убитый не твёрдый', isSolidBody(e) === false);
  e.dead = false;
  e.removed = true;
  isTrue('isSolidBody: убранный не твёрдый', isSolidBody(e) === false);
  e.removed = false;
  isTrue('isSolidBody: живой враг твёрдый', isSolidBody(e) === true);
  isTrue('isSolidBody: предмет не твёрдый', isSolidBody(spawnEntities([{ kind: 'item', x: 8.5, y: 13.5, spriteKey: 'item:key' }], STUB_MAP, [], makeRng(1))[0]) === false);
  const pair = spawnEntities([OPEN, { kind: 'soldier', x: 7.5, y: 4.5 }], STUB_MAP, [], makeRng(1));
  isTrue('сдвиги фаз соседей различаются (не в ногу)', pair[0].phaseOffset !== pair[1].phaseOffset);
}

console.log('\n== 11. Юнит: коллизии (slide / isFree) ==');
{
  const body = (x, y) => ({ x, y, radius: BODY_RADIUS });
  const NO = [];
  let m;
  // Восточная стена ряда y = 1 — ячейка x = 7, её грань x = 7; контакт при x = 6.8.
  let b = body(6.5, 1.5);
  const res = [];
  for (let i = 0; i < 8; i++) res.push(slide(b, 0.05, 0, STUB_MAP, NO));
  isTrue('стена: 5 шагов проходят, дальше тело стоит на контакте (не дальше шага)', res.slice(0, 5).every((r) => r === MOVED_X) && res[7] === MOVED_NONE && b.x >= 6.75 - EPS && b.x <= 6.8 + EPS, `x = ${b.x}, mask: ${res.join('')}`);
  isTrue('стена: ячейка x = 7 не достижима даже шагом в неё', slide(b, 0.1, 0, STUB_MAP, NO) === MOVED_NONE && b.x < 7);
  const xr = b.x;
  m = slide(b, 0.1, 0.1, STUB_MAP, NO);
  isTrue('скольжение: x заблокирован стеной, y идёт (MOVED_Y)', m === MOVED_Y && b.x === xr && Math.abs(b.y - 1.6) < 1e-9);
  b = body(5.5, 4.5);
  m = slide(b, -0.25, -0.25, STUB_MAP, NO);
  isTrue('свободный диагональный шаг: обе оси (MOVED_XY)', m === MOVED_XY && Math.abs(b.x - 5.25) < 1e-9 && Math.abs(b.y - 4.25) < 1e-9);
  b = body(5.5, 1.25);
  m = slide(b, 0, -0.25, STUB_MAP, NO);
  isTrue('в стену в лоб: MOVED_NONE', m === MOVED_NONE && b.y === 1.25);
  b = body(1.25, 1.5);
  m = slide(b, 0, 0.25, STUB_MAP, NO);
  isTrue('вдоль стены идёт: касание не прилипает (MOVED_Y)', m === MOVED_Y && b.x === 1.25 && Math.abs(b.y - 1.75) < 1e-9);
  b = body(14.5, 14.5);
  m = slide(b, 1, 1, STUB_MAP, NO);
  isTrue('периметр: край карты — стена', m === MOVED_NONE && b.x === 14.5 && b.y === 14.5);
  b = body(5.5, 4.5);
  isTrue('нулевой шаг: MOVED_NONE', slide(b, 0, 0, STUB_MAP, NO) === MOVED_NONE);
  // Регресс: курс ровно по оси даёт по другой оси ~1e-18 — это не движение.
  b = body(5.5, 4.5);
  m = slide(b, 1e-18, 0.05, STUB_MAP, NO);
  isTrue('фантомный шаг по оси не считается (MOVED_Y, x без изменений)', m === MOVED_Y && b.x === 5.5 && Math.abs(b.y - 4.55) < 1e-9);
  b = body(5.5, 1.25);
  m = slide(b, 1e-18, -0.05, STUB_MAP, NO);
  isTrue('фантомный шаг + стена = MOVED_NONE (а не «сдвинулся»)', m === MOVED_NONE && b.x === 5.5 && b.y === 1.25);
  // Регресс: 1.2 − 0.2 в float округляется в 1.0 — клетка стены за границей не должна теряться.
  isTrue('стена за границей не теряется из-за округления (y = 1.2 — контакт)', isFree(STUB_MAP, 5.5, 1.2, BODY_RADIUS, NO) === false && isFree(STUB_MAP, 5.5, 1.25, BODY_RADIUS, NO) === true);
  // Тела.
  let a = body(5.5, 4.5);
  const other = body(6.5, 4.5);
  const solids = [a, other];
  m = slide(a, 0.25, 0, STUB_MAP, solids);
  isTrue('тело: свободный шаг проходит', m === MOVED_X && a.x === 5.75);
  m = slide(a, 0.25, 0, STUB_MAP, solids);
  isTrue('тело: до 0.5 ещё проходит', m === MOVED_X && a.x === 6.0);
  m = slide(a, 0.25, 0, STUB_MAP, solids);
  isTrue('тело: шаг в другое тело не проходит (0.25 < 0.4)', m === MOVED_NONE && a.x === 6.0);
  m = slide(a, 0.2, 0.1, STUB_MAP, solids);
  isTrue('тело: скольжение вокруг (x заблокирован телом, y идёт)', m === MOVED_Y && a.x === 6.0 && Math.abs(a.y - 4.6) < 1e-9, `mask ${m}, (${a.x}, ${a.y})`);
  isTrue('сам себя не блокирует', isFree(STUB_MAP, a.x, a.y, a.radius, solids, a) === true);
  isTrue('isFree: 0.41 от тела свободно, 0.39 — занято', isFree(STUB_MAP, 6.09, 4.5, BODY_RADIUS, [other]) === true && isFree(STUB_MAP, 6.11, 4.5, BODY_RADIUS, [other]) === false);
  isTrue('isFree: центр в стене', isFree(STUB_MAP, 7.5, 1.5, BODY_RADIUS, NO) === false);
  isTrue('isFree: вне карты', isFree(STUB_MAP, -0.5, 1.5, BODY_RADIUS, NO) === false);
  isTrue('isFree: NaN — занято', isFree(STUB_MAP, NaN, 1.5, BODY_RADIUS, NO) === false);
  const bad = { x: NaN, y: 4.5, radius: BODY_RADIUS };
  isTrue('тело с испорченной координатой не двигается (MOVED_NONE)', slide(bad, 0.1, 0, STUB_MAP, NO) === MOVED_NONE);
}

console.log('\n== 12. Юнит: спавн, занятость и ключ предмета ==');
{
  const r = () => makeRng(3);
  const RAIDER = { kind: 'raider', x: 5.5, y: 4.5 };
  const list = spawnEntities([RAIDER, { kind: 'item', x: 8.5, y: 13.5, spriteKey: 'item:ammo' }], STUB_MAP, [], r());
  isTrue('id выдаются с 1 по порядку', list.map((e) => e.id).join() === '1,2');
  const BUSY = 'в занятом месте';
  throws('спавн в стене — ошибка', () => spawnEntities([{ kind: 'raider', x: 7.5, y: 1.5 }], STUB_MAP, [], r()), BUSY);
  throws('спавн вне карты — ошибка', () => spawnEntities([{ kind: 'raider', x: -0.5, y: 1.5 }], STUB_MAP, [], r()), BUSY);
  throws('спавн на другом теле — ошибка', () => spawnEntities([RAIDER, { kind: 'soldier', x: 5.6, y: 4.5 }], STUB_MAP, [], r()), BUSY);
  throws('спавн на оперативнике — ошибка (Точка входа занята)', () => spawnEntities([{ kind: 'puppet', x: 1.6, y: 1.5, wave: 'wave-1' }], STUB_MAP, [{ x: PLAYER_SPAWN.x, y: PLAYER_SPAWN.y, radius: BODY_RADIUS }], r()), BUSY);
  throws('заглушка карты: спавн, наложенный на уже стоящего врага, ловится', () => spawnEntities([...STUB_SPAWNS, { kind: 'raider', x: 5.5, y: 1.5 }], STUB_MAP, [], makeRng(REID)), BUSY);
  // Сумма радиусов двух врагов — 0,6 ([К] В-16: тело врага 0,3); 0,45 было допустимо при 0,2.
  throws('спавн вплотную к другому врагу (0,45 < сумма радиусов 0,6) — ошибка', () => spawnEntities([RAIDER, { kind: 'soldier', x: 5.95, y: 4.5 }], STUB_MAP, [], r()), BUSY);
  isTrue(`спавн рядом (${(2 * ENEMY_BODY_RADIUS + 0.05).toFixed(2)} > сумма радиусов ${(2 * ENEMY_BODY_RADIUS).toFixed(2)}) допустим`, spawnEntities([RAIDER, { kind: 'soldier', x: 5.5 + 2 * ENEMY_BODY_RADIUS + 0.05, y: 4.5 }], STUB_MAP, [], r()).length === 2);
  const solids = [];
  const all = spawnEntities(STUB_SPAWNS, STUB_MAP, solids, makeRng(REID));
  isTrue('тело врага — ENEMY_BODY_RADIUS, не BODY_RADIUS оперативника', all.length > 0 && all.filter((e) => e.kind !== 'item').every((e) => e.radius === ENEMY_BODY_RADIUS && e.radius > 0.25 && e.radius < 0.5) && 2 * ENEMY_BODY_RADIUS > 1 - 2 * ENEMY_BODY_RADIUS, `radius ${ENEMY_BODY_RADIUS}: 2 × 0,3 = 0,6 > 1,0 − 2 × 0,3 = 0,4 — в проём шириной в клетку проходит один`);
  isTrue('твёрдые тела регистрируются по ходу спавна (враги, не предметы)', solids.length === all.filter((e) => e.kind !== 'item').length, `${solids.length}`);
  isTrue('сущности стоят в точках спавна', all.every((e, i) => e.x === STUB_SPAWNS[i].x && e.y === STUB_SPAWNS[i].y));
  isTrue('сдвиг фазы у каждой сущности из rng и в [0, 1)', all.every((e) => e.phaseOffset >= 0 && e.phaseOffset < 1) && new Set(all.map((e) => e.phaseOffset)).size === all.length);

  // Ключ предмета: вид называет запись спавна; голого «item» в словаре спрайтов нет.
  const NO_KEY = 'без ключа вида';
  const ITEM = { kind: 'item', x: 8.5, y: 13.5 };
  throws('предмет без ключа вида (данные не из TypeScript) — ошибка', () => spawnEntities([ITEM], STUB_MAP, [], r()), NO_KEY);
  throws('предмет с голым ключом item — ошибка', () => spawnEntities([{ ...ITEM, spriteKey: 'item' }], STUB_MAP, [], r()), NO_KEY);
  throws('предмет с пустым именем item: — ошибка', () => spawnEntities([{ ...ITEM, spriteKey: 'item:' }], STUB_MAP, [], r()), NO_KEY);
  throws('ключ без приставки item: — ошибка', () => spawnEntities([{ ...ITEM, spriteKey: 'medkit' }], STUB_MAP, [], r()), NO_KEY);
  const it = spawnEntities([{ ...ITEM, spriteKey: 'item:key' }], STUB_MAP, [], r())[0];
  isTrue('ключ предмета переходит в сущность и снимок как есть; предмет никуда не смотрит', it.spriteKey === 'item:key' && toEntitySnapshot(it, 0).spriteKey === 'item:key' && toEntitySnapshot(it, 0).angle === 0);
  const stubKeys = STUB_SPAWNS.map((sp) => (sp.kind === 'item' ? sp.spriteKey : sp.kind));
  isTrue('ключи всех спавнов-заглушек есть в словаре спрайтов src/assets', stubKeys.every((k) => SPRITE_KEYS.has(k)), `${stubKeys.join(' ')} | словарь: ${[...SPRITE_KEYS].join(' ')}`);

  // Единственность габаритов узла (SUMWOLF-345, контракт адаптера разряда в
  // EntitySnapshot): эффект опознаёт запись спрайта узла КОНТРАКТОМ — позиция
  // (double бит в бит) и габариты вида из таблицы спрайтов. Свойство 2
  // опознаёт запись ПО ГАБАРИТАМ, поэтому в таблице не должно быть второй
  // записи 0,35×0,35 — иначе по габаритам узла опознаётся чужая запись.
  // Прецедент — словарные пины этого блока (12/12b): пин по данным таблицы.
  const table = assets.createSpriteTable();
  const node = table.get('item:anomaly-node');
  const sameSize = [...table].filter(([k, sp]) => k !== 'item:anomaly-node' && sp.width === node.width && sp.height === node.height).map(([k]) => k);
  isTrue('габариты узла аномалии 0,35×0,35 уникальны в таблице спрайтов (контракт разряда: запись узла опознаётся по позиции и габаритам вида, SUMWOLF-345)', node.width === 0.35 && node.height === 0.35 && sameSize.length === 0, `узел ${node.width}×${node.height}, совпадений с другими ключами ${sameSize.length}`);
}

console.log('\n== 12b. Юнит: словари ключей — роды, имена и их связь (validatePassKinds / validatePassNames) ==');
{
  // Фикстура: STUB_RAID с двумя ярусами ключей (виды — canonical-ключи R9:
  // пропуск и трофей). Замки и ключи в спавнах не нужны — ярус словаря без
  // двери ключа в spawns не требует (raid-map.ts passTiers), сборку проходят
  // одни словари. Ошибка данных — ошибка СТАРТА (стиль spawnEntities выше).
  const keyed = (passNames, passKinds) => ({ ...STUB_RAID, passTiers: { 1: 'item:pass', 2: 'item:trophy-blade' }, passNames, passKinds });
  /** Старт на словарях прошёл; check — по собранному состоянию (имена и роды перенесены). */
  const starts = (label, raid, check = () => true) => {
    try {
      const s = createSimState(REID, raid);
      isTrue(label, check(s), `passNames ${JSON.stringify(s.passNames)} / passKinds ${JSON.stringify(s.passKinds)}`);
    } catch (err) {
      report(false, label, `старт упал: ${String(err && err.message)}`);
    }
  };
  const named = (tier, name, kind) => (s) => s.passNames[tier] === name && (kind === undefined ? s.passKinds[tier] === undefined : s.passKinds[tier] === kind);
  const TROPHY_NO_NAME = "род 'trophy' (Ключ-трофей) без имени";
  const NO_GENUS = 'род не называет';
  const OUT_OF_TIERS = 'вне словаря ключей passTiers';

  // Прежние правила словарей (SUMWOLF-341/360) — под тем же стартом.
  throws('имя: ярус вне passTiers — ошибка', () => createSimState(REID, keyed({ 3: 'что-то' }, undefined)), OUT_OF_TIERS);
  throws('имя: пустое — ошибка', () => createSimState(REID, keyed({ 1: '' }, undefined)), 'с пустым именем');
  throws('имя: только пробелы — ошибка', () => createSimState(REID, keyed({ 1: '   ' }, undefined)), 'с пустым именем');
  throws('имя: не строка (данные не из TypeScript) — ошибка', () => createSimState(REID, keyed({ 1: 7 }, undefined)), 'с пустым именем');
  throws('род: ярус вне passTiers — ошибка', () => createSimState(REID, keyed(undefined, { 3: 'misp' })), OUT_OF_TIERS);
  throws('род: неизвестен — ошибка', () => createSimState(REID, keyed(undefined, { 1: 'trofy' })), 'род «trofy» неизвестен');
  starts('без словарей (raid-1, R1) — старт проходит', keyed(undefined, undefined), (s) => Object.keys(s.passNames).length === 0 && Object.keys(s.passKinds).length === 0);
  starts('имена без родов (R3/R4/R8) — старт проходит', keyed({ 1: 'трофейный знак дозорного', 2: 'знак корабля' }, undefined), named(1, 'трофейный знак дозорного'));

  // SUMWOLF-371: ярус 'trophy' без имени — ошибка данных. Трофей без имени
  // канон не задаёт (art v1.5.22 §4.9.6): плашка без имени называет ключ
  // «пропуском МИСП» — GLOSSARY Avoid в обе стороны.
  throws('трофей без словаря имён — ошибка старта', () => createSimState(REID, keyed(undefined, { 2: 'trophy' })), TROPHY_NO_NAME);
  throws('трофей без имени яруса (словарь имён есть, яруса в нём нет) — ошибка', () => createSimState(REID, keyed({ 1: 'пропуск МИСП погибшей группы' }, { 1: 'misp', 2: 'trophy' })), TROPHY_NO_NAME);
  throws('трофей с пустым именем — ошибка', () => createSimState(REID, keyed({ 2: '   ' }, { 2: 'trophy' })), TROPHY_NO_NAME);
  throws('Sim с трофеем без имени роняет старт (публичный API)', () => new Sim(REID, keyed(undefined, { 2: 'trophy' })), TROPHY_NO_NAME);
  starts('трофей с именем — старт проходит (R9 ярус 2)', keyed({ 2: 'ритуальный клинок палача' }, { 2: 'trophy' }), named(2, 'ритуальный клинок палача', 'trophy'));
  // 'misp' — имя допустимо, но не обязательно: плашка с именем и без — обе
  // канонны (§4.9.6, «Подбор, имени нет» / «Подбор, имя есть»).
  starts('пропуск без имени — старт проходит (форма raid-1/R1 «Пропуск МИСП»)', keyed(undefined, { 1: 'misp' }), (s) => Object.keys(s.passNames).length === 0 && s.passKinds[1] === 'misp');
  starts('пропуск с именем — старт проходит (R9 ярус 1, 28 зн)', keyed({ 1: 'пропуск МИСП погибшей группы' }, { 1: 'misp' }), named(1, 'пропуск МИСП погибшей группы', 'misp'));
  // Соло-плашка пропуска — само имя заголовком (род перед ним не повторяется):
  // имя обязано называть род словами «пропуск» и «МИСП».
  throws('имя пропуска без слов «пропуск» и «МИСП» — ошибка (соло осталось бы без рода)', () => createSimState(REID, keyed({ 1: 'документ погибшей группы' }, { 1: 'misp' })), NO_GENUS);
  throws('«пропуск» без «МИСП» — ошибка (Avoid глоссария)', () => createSimState(REID, keyed({ 1: 'пропуск погибшей группы' }, { 1: 'misp' })), NO_GENUS);
  throws('«МИСП» без «пропуска» — ошибка (Avoid: «удостоверение»)', () => createSimState(REID, keyed({ 1: 'удостоверение МИСП' }, { 1: 'misp' })), NO_GENUS);
  throws('аббревиатура строчными («мисп») — род не назван (§3.2: МИСП прописными)', () => createSimState(REID, keyed({ 1: 'пропуск мисп погибшей группы' }, { 1: 'misp' })), NO_GENUS);
  starts('«пропуск узла МИСП 7-Б» — род назван (слова не обязаны стоять рядом)', keyed({ 1: 'пропуск узла МИСП 7-Б' }, { 1: 'misp' }), named(1, 'пропуск узла МИСП 7-Б', 'misp'));
  starts('первая буква прописная в данных — род назван (соло поднимает заголовок)', keyed({ 1: 'Пропуск МИСП погибшей группы' }, { 1: 'misp' }), named(1, 'Пропуск МИСП погибшей группы', 'misp'));
  // Имя трофея при роде misp — та же ошибка: род яруса называет запись
  // passKinds, и имя ему обязано соответствовать (перепутанный род ловится).
  throws('имя трофея при роде misp («ключ капитана») — ошибка: род не назван', () => createSimState(REID, keyed({ 1: 'ключ капитана' }, { 1: 'misp' })), NO_GENUS);

  // SUMWOLF-359: предел длины — по роду (канал 50 зн, art v1.5.22 §4.9.6).
  // Трофею — 25: замок Отряда «Игрок N: заперто — ключ: {имя}» держит имя
  // (25 + 25). Пропуску — 31: подбор Отряда «Игрок N подобрал «{имя}»» —
  // зачин 19, запасной формы нет (R9 — 28 зн; 26+ у замка — каноническая
  // форма без имени).
  const long = (n) => 'я'.repeat(n);
  const mispLong = (n) => `пропуск МИСП ${long(n - 'пропуск МИСП '.length)}`;
  starts('трофей: 25 зн — в пределе', keyed({ 2: long(25) }, { 2: 'trophy' }), named(2, long(25), 'trophy'));
  throws('трофей: 26 зн — ошибка (замок Отряда — 51 зн > 50)', () => createSimState(REID, keyed({ 2: long(26) }, { 2: 'trophy' })), '26 зн > 25');
  starts('род не задан (R3/R4/R8): 25 зн — в пределе (формы трофея)', keyed({ 2: long(25) }, undefined), named(2, long(25)));
  throws('род не задан: 26 зн — ошибка (предел трофея)', () => createSimState(REID, keyed({ 2: long(26) }, undefined)), '26 зн > 25');
  starts('пропуск: 31 зн — в пределе (подбор Отряда — 50 зн)', keyed({ 1: mispLong(31) }, { 1: 'misp' }), named(1, mispLong(31), 'misp'));
  throws('пропуск: 32 зн — ошибка (подбор Отряда — 51 зн = 324 px > 320)', () => createSimState(REID, keyed({ 1: mispLong(32) }, { 1: 'misp' })), '32 зн > 31');
  // 26 зн — ошибка трофею и предел пропуску: каноническое имя R9 — 28 зн
  // («пропуск МИСП погибшей группы» — старт выше), у замка Отряда такие имена
  // уходят в форму без имени (§4.9.6).
  starts('пропуск: 26 зн — в пределе (трофею 26 — ошибка выше: пределы разные по роду)', keyed({ 1: mispLong(26) }, { 1: 'misp' }), named(1, mispLong(26), 'misp'));
  // Знак = кодовая точка, как их считает мера шрифта (measureText): знак вне
  // BMP — два юнита UTF-16 и один глиф полного шага.
  const astral = '\u{1D400}';
  starts('знак = кодовая точка: 25 кодовых точек (одна вне BMP — 2 юнита UTF-16) — в пределе', keyed({ 2: long(24) + astral }, { 2: 'trophy' }), named(2, long(24) + astral, 'trophy'));
}

console.log('\n== 13. Статически: запретные API в src/sim ==');
{
  const dir = resolve(ROOT, 'src/sim');
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.ts'));
  const FORBIDDEN = [
    ['Math.random(', /\bMath\.random\s*\(/],
    ['Date.now(', /\bDate\.now\s*\(/],
    ['new Date', /\bnew\s+Date\b/],
    ['performance.now(', /\bperformance\.now\s*\(/],
    ['window', /\bwindow\b/],
    ['document', /\bdocument\b/],
    ['localStorage', /\blocalStorage\b/],
    ['requestAnimationFrame', /\brequestAnimationFrame\b/],
  ];
  const hits = [];
  for (const f of files) {
    const code = readFileSync(resolve(dir, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    for (const [name, re] of FORBIDDEN) if (re.test(code)) hits.push(`${f}: ${name}`);
  }
  isTrue(`ни одного вызова в ${files.length} файлах src/sim (комментарии исключены)`, hits.length === 0, hits.join('; ') || files.sort().join(' '));
}

console.log(`\nDETERMINISM SMOKE: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} ok, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);
