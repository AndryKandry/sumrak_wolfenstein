/**
 * Смоук Наклона взгляда — Ф1 ADR-0010 (SUMWOLF-300). Запуск:
 *   npm run test:pitch   (или node tests/sim/pitch-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-300/pitch-smoke), проверки — в node.
 * Мир — фикстура STUB_RAID (src/sim/world.ts) и ручная высотная сцена «высокий
 * зал с балконом/кран-балкой» (потолок 32, полы 16/24) — по образцу
 * heights-smoke (SUMWOLF-247). Блоки:
 *  A. Единица Наклона ([К] ПР-1): PITCH_UNITS_PER_SLOPE = 256 (лист sim),
 *     перевод pitch/256 точен в binary64, предел [К] ПР-2 ±192 = 0,75.
 *  B. Состояние и команды (ADR-0010 §А.4, §Б): старт 0, автовозврата нет,
 *     зажим ±192, сумма фронта за тик, отброс нецелого/неконечного без
 *     исключения, адресация PlayerCommand, pitchSet абсолютен и зажимается.
 *  C. Хеш (ADR-0010 §Г, [К] ПР-3): условная запись — «нет поля» ≡ pitch 0
 *     (те же байты), pitch ≠ 0 меняет хеш (поле участвует в обходе).
 *  D. Конус и LOS на высотной сцене ([К] ПР-9): ассист ВЫ-4 вокруг наклонного
 *     луча, крест на цели — попадание (§Е.2 «видно = попадает»), чрезмерный
 *     задир — промах; pitch 0 — прежнее правило бит в бит.
 *  E. Хитскан E2E: враг на кран-балке (Δz 1,5) с 2,9 кл — без Наклона конус
 *     не достаёт, с полным Наклоном — enemyHit тем же тиком.
 *  F. «Шар» Персея без цели — летит ПО ВЗГЛЯДУ (slope = p̂); с целью — наклон
 *     к глазу цели, как прежде (§В); «Дуга» — прицельное звено с Наклоном.
 *  G. Враги без изменений (спека §5): Наклон оперативника не влияет на атаки
 *     ИИ — события боя равны прогон-к-прогону.
 *  H. Детерминизм: pitch-команды в скрипте — два прогона с одним сидом дают
 *     одинаковые хеши, другой сид — другие.
 *
 * ПЛОСКАЯ РЕГРЕСС хешей (прогон raid-1/STUB_RAID без pitch-ввода = эталонам
 * 308 бит в бит) — блок D смоука АУРЫ (tests/sim/aura-smoke.mjs, эталоны
 * пересняты по sha256 снапшота — обязательное pitch:0).
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-300', 'pitch-smoke');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  rays: 'src/sim/rays.ts',
  hash: 'src/sim/hash.ts',
  player: 'src/sim/player.ts',
  world: 'src/sim/world.ts',
  types: 'src/sim/types.ts',
  stats: 'src/sim/data/stats.ts',
};

async function bundle(out) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      lib: { entry: ENTRIES, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(ENTRIES)) mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  return mod;
}

const R = makeReporter('СМОУК НАКЛОНА ВЗГЛЯДА SUMWOLF-300 (Ф1 ADR-0010)');
const m = await bundle(OUT);
const { stepSim } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { rayHitsCircle, withinAimSlope } = m.rays;
const { snapshotHash } = m.hash;
const { PITCH_MAX_UNITS } = m.player;
const { STUB_RAID, eyeAt } = m.world;
const { PITCH_UNITS_PER_SLOPE, HEIGHT_UNITS_PER_CELL } = m.types;
const { PERSEUS, PERSEUS_SCHEMES, PITCH } = m.stats;

const TICKS = 60; // тик в секунду — для перевода скоростей [К]
const P = PITCH_UNITS_PER_SLOPE;
/** Крест на цели: единицы Наклона для наклона dz/distance, целые. */
const aimUnits = (dz, along) => Math.round((dz / along) * P);
const near = (label, actual, expected, eps = 1e-9) => R.near(label, actual, expected, eps);

// ---------- высотная сцена: высокий зал с балконом (16) / кран-балкой (24) ----------
const W = 16;
const H = 6;
/**
 * Полоса поста floorUnits от клетки stripFrom (кромка в stripFrom − 0,5 кл от
 * стрелка на 1,5). Просвет над постом — минимум 16 единиц (валидация спавнов,
 * ADR-0008 п. 6): над кран-балкой 24 потолок поднят до 40.
 */
function buildMap(floorUnits, stripFrom, hallCeil) {
  const cells = new Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells[y * W + x] = x === 0 || x === W - 1 || y === 0 || y === H - 1 ? 1 : 0;
  const floorH = new Uint8Array(W * H);
  const ceilH = new Uint8Array(W * H).fill(hallCeil);
  for (let y = 1; y < H - 1; y++) for (let x = stripFrom; x < 12; x++) {
    floorH[y * W + x] = floorUnits;
    ceilH[y * W + x] = Math.max(hallCeil, floorUnits + HEIGHT_UNITS_PER_CELL); // просвет спавна ≥ 16
  }
  return { width: W, height: H, cells, zones: [], floorH, ceilH };
}
const BALCONY = buildMap(16, 4, 32); // Δz глаз 1,0, кромка в 2,5 кл — сцены E/F
const BALCONY_FAR = buildMap(16, 8, 32); // кромка в 6,5 кл — луч «глаз к глазу» с d=9 не режет кромку (D)
const CRANE = buildMap(24, 4, 48); // «цех с открытым небом 48» (сцена §3.2): Δz глаз 1,5, кромка в 2,5 кл
const FLAT = { width: W, height: H, cells: BALCONY.cells, zones: [] }; // плоская (0 / 32)
const NO_DOORS = { version: 0, blocks: () => false };
const EYE = 8 / HEIGHT_UNITS_PER_CELL; // [К] ВЫ-2 eyeHeightUnits/16 = 0,5

const raid = (map, spawns) => ({
  map,
  doors: [],
  spawns,
  playerSpawns: [{ x: 1.5, y: 2.5, angle: 0 }],
  evacPos: { x: 1.5, y: 1.5 },
  passTiers: {},
  secrets: [],
});

/** Плавный прогон: команды тика, тик, снапшот. */
function run(state, script, ticks) {
  const snaps = [];
  for (let t = 0; t < ticks; t++) {
    stepSim(state, script ? script(t) : []);
    snaps.push(snapshotOf(state));
  }
  return snaps;
}

// ---------- A. Единица Наклона ([К] ПР-1) ----------
R.section('A. Единица Наклона ([К] ПР-1; types.ts, player.ts)');
{
  R.ok('[К] лист sim: PITCH_UNITS_PER_SLOPE = 256 (степень двойки, прецедент высот 1/16)', P === 256);
  R.ok('[К] равенство записей единицы: блок баланса = лист sim (дубль движка — смоук Ф3, как Т-0)',
    PITCH.unitsPerSlope === P && P === 256, `${PITCH.unitsPerSlope} = ${P}`);
  R.ok('[К] предел ПР-2: PITCH.maxUnits = PITCH_MAX_UNITS = 192 (= ±0,75 наклона ≈ ±36,9°)',
    PITCH.maxUnits === PITCH_MAX_UNITS && PITCH_MAX_UNITS === 192 && PITCH_MAX_UNITS / P === 0.75);
  // Перевод в наклон точен в binary64: (u/256)·256 === u без потери битов.
  let exact = true;
  for (let u = 1; u <= 2048 && exact; u++) exact = (u / P) * P === u && (-u / P) * P === -u;
  R.ok('перевод pitch/256 точен в binary64: 1..2048 и −1..−2048 единиц без потери битов', exact);
  R.ok('полный Наклон 192 ед = 0,75 клетки высоты на клетку дистанции', 192 / P === 0.75);
  R.ok('шаг клавиатуры 16 ед = 1/16 наклона (spec §4.2)', 16 / P === 0.0625);
  near('сравнение конуса — умножение на binary64 (0,5 · 3 граница ВЫ-4)', 0.5 * 3, 1.5);
}

// ---------- B. Состояние и команды (§А.4, §Б; [К] ПР-2) ----------
R.section('B. Состояние и команды (player.ts, sim.ts; [К] ПР-2, §Б)');
{
  const pitchOf = (snaps, i = snaps.length - 1) => snaps[i].players[0].pitch;
  // Старт — нейтраль 0, автовозврата нет.
  const s1 = createSimState(7, STUB_RAID);
  R.ok('старт: Наклон оперативника 0 (нейтраль, горизонт)', snapshotOf(s1).players[0].pitch === 0);
  const snaps = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchSet', pitch: 100 }] : []), 5);
  R.ok('автовозврата нет: pitchSet 100 держится тиками без ввода', pitchOf(snaps) === 100);
  // Зажим [К] ПР-2: 193 применяются как 192, симметрично вниз.
  const up = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchDelta', delta: 193 }] : []), 1);
  R.ok('предел сверху: pitchDelta +193 → Наклон 192', pitchOf(up) === 192);
  const down = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchDelta', delta: -193 }] : []), 1);
  R.ok('предел снизу: pitchDelta −193 → Наклон −192', pitchOf(down) === -192);
  const far = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchSet', pitch: -5000 }] : []), 1);
  R.ok('pitchSet зажимается: −5000 → −192', pitchOf(far) === -192);
  const farUp = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchSet', pitch: 5000 }] : []), 1);
  R.ok('pitchSet зажимается: 5000 → 192', pitchOf(farUp) === 192);
  // Сумма фронта за тик: несколько pitchDelta складываются, зажим один.
  const sum = run(createSimState(7, STUB_RAID), () => [{ kind: 'pitchDelta', delta: 64 }], 4);
  R.ok('сумма фронта за тики: +64 ×4 → 192 (зажим на последнем)', pitchOf(sum) === 192);
  const oneTick = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchDelta', delta: 100 }, { kind: 'pitchDelta', delta: 92 }] : []), 1);
  R.ok('сумма фронта за ОДИН тик: +100 +92 → 192 (целые, порядок не важен)', pitchOf(oneTick) === 192);
  // Отброс сбойных данных — без исключения (§Б; шапка commands.ts).
  const junk = [0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '3', null];
  for (const bad of junk) {
    const st = createSimState(7, STUB_RAID);
    let threw = false;
    try {
      run(st, () => [{ kind: 'pitchDelta', delta: bad }], 1);
    } catch {
      threw = true;
    }
    const after = snapshotOf(st).players[0].pitch;
    R.ok(`отброс pitchDelta ${String(bad)}: без исключения, Наклон не изменился`, !threw && after === 0, `pitch=${String(after)}`);
  }
  const setJunk = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchSet', pitch: 1.5 }] : []), 1);
  R.ok('отброс pitchSet 1.5 (нецелое): Наклон остался 0', pitchOf(setJunk) === 0);
  const setNan = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchSet', pitch: Number.NaN }] : []), 1);
  R.ok('отброс pitchSet NaN: Наклон остался 0', pitchOf(setNan) === 0);
  const huge = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchDelta', delta: 1e9 }] : []), 1);
  R.ok('конечное целое огромное — допустимо, зажимает предел: 1e9 → 192', pitchOf(huge) === 192);
  // Абсолютность pitchSet: сброс в нейтраль Home/LT.
  const reset = run(createSimState(7, STUB_RAID), (t) => (t === 0 ? [{ kind: 'pitchDelta', delta: 120 }] : t === 1 ? [{ kind: 'pitchSet', pitch: 0 }] : []), 3);
  R.ok('нейтраль командой: pitchSet 0 сбросил +120 и держится', pitchOf(reset) === 0);
  // Адресация PlayerCommand: команда ведёт СВОЕГО оперативника.
  const sq = createSimState(7, STUB_RAID, '', ['warrior']);
  run(sq, () => [{ kind: 'pitchDelta', delta: 32, playerId: 1 }], 1);
  const sqSnap = snapshotOf(sq);
  R.ok('адресация: pitchDelta playerId 1 — оперативнику 1, не месту 0', sqSnap.players[0].pitch === 0 && sqSnap.players[1].pitch === 32);
  const ghost = createSimState(7, STUB_RAID, '', ['warrior']);
  run(ghost, () => [{ kind: 'pitchSet', pitch: 50, playerId: 4 }], 1);
  const ghostSnap = snapshotOf(ghost);
  R.ok('адресат вне Отряда (места 4 нет) — команда отброшена обоим', ghostSnap.players[0].pitch === 0 && ghostSnap.players[1].pitch === 0);
}

// ---------- C. Хеш (§Г; [К] ПР-3) ----------
R.section('C. Хеш — условная запись (hash.ts; [К] ПР-3)');
{
  const st = createSimState(7, STUB_RAID);
  run(st, null, 3);
  const snap = snapshotOf(st);
  const seed = st.seed;
  const h0 = snapshotHash(snap, seed);
  R.ok('pitch 0 входит в обход хеша (поле читается)', typeof snap.players[0].pitch === 'number' && snap.players[0].pitch === 0);
  const noField = { ...snap, players: snap.players.map((p) => {
    const { pitch, ...rest } = p;
    return rest;
  }) };
  R.ok('«нет поля» ≡ pitch 0: те же байты — один хеш (условная запись §Г.2)', snapshotHash(noField, seed) === h0);
  const p32 = { ...snap, players: snap.players.map((p) => ({ ...p, pitch: 32 })) };
  R.ok('pitch ≠ 0 меняет хеш — поле обязано быть в обходе (ADR-0004)', snapshotHash(p32, seed) !== h0);
  const pNeg = { ...snap, players: snap.players.map((p) => ({ ...p, pitch: -1 })) };
  const hNeg = snapshotHash(pNeg, seed);
  R.ok('отрицательный Наклон различим (i16, дополнительный код)', hNeg !== h0 && hNeg !== snapshotHash(p32, seed));
  const pZero = { ...snap, players: snap.players.map((p) => ({ ...p, pitch: 0 })) };
  R.ok('выданный 0 ≡ отсутствующее поле — один хеш (ПР-3 спеки 300)', snapshotHash(pZero, seed) === h0);
  // Два прогона с Наклоном: состояние хешируется прогон-к-прогону.
  const script = (t) => (t === 5 ? [{ kind: 'pitchDelta', delta: 48 }] : t === 30 ? [{ kind: 'pitchSet', pitch: -96 }] : []);
  const a = createSimState(42, STUB_RAID);
  const b = createSimState(42, STUB_RAID);
  const hashes = [];
  for (let t = 0; t < 90; t++) {
    stepSim(a, script(t));
    stepSim(b, script(t));
    if ((t + 1) % 30 === 0) hashes.push(snapshotHash(snapshotOf(a), a.seed) === snapshotHash(snapshotOf(b), b.seed));
  }
  R.ok('два прогона с pitch-вводом — одинаковые хеши на контрольных тиках', hashes.every(Boolean), hashes.join(','));
}

// ---------- D. Конус и LOS на высотной сцене ([К] ПР-9, §Е.2) ----------
R.section('D. Конус и LOS ([К] ПР-9; rays.ts, combat-геометрия)');
{
  // Стрелок на полу (глаз 0,5); z цели — по перепаду поста: балкон Δz 1,0,
  // кран-балка Δz 1,5 (глаз = пол + ВЫ-2).
  const hit = (map, sx, tx, units, dz) => rayHitsCircle(map, NO_DOORS, sx, 2.5, 1, 0, 30, tx, 2.5, 0.3, EYE, EYE + dz, units / P);
  R.ok('балкон Δz 1,0, pitch 0, d=9: ВЫ-4 достаёт (прежнее правило)', hit(BALCONY_FAR, 1.5, 10.5, 0, 1) === 9);
  R.ok('§Е.2 «видно = попадает»: крест на глазу цели (28 ед) — попадание', hit(BALCONY_FAR, 1.5, 10.5, aimUnits(1, 9), 1) === 9);
  R.ok('ассист вокруг Наклона: полный задир 192 на близком балконе (d=2, Δz 1,0) — попадание', hit(BALCONY, 7.5, 9.5, 192, 1) === 2);
  R.ok('чрезмерный задир: pitch 192, цель Δz 1,0 с d=9 — вне конуса, промах', hit(BALCONY_FAR, 1.5, 10.5, 192, 1) === -1);
  R.ok('конус: наклон центра в формуле |Δz − p̂·along| ≤ aimSlopeMax·along', withinAimSlope(1.0, 9, 192 / P) === false && withinAimSlope(1.0, 9, 28 / P) === true);
  // Кран-балка Δz 1,5 с 2,9 кл: без Наклона конус не достаёт, с полным — да.
  R.ok('кран-балка Δz 1,5, pitch 0, d=2,9: конус не достаёт (нужно ≥ 3 кл)', hit(CRANE, 1.5, 4.4, 0, 1.5) === -1);
  R.ok('кран-балка Δz 1,5, полный Наклон 192, d=2,9: попадание (1,5/1,25 ≈ 1,2 кл + LOS)', hit(CRANE, 1.5, 4.4, 192, 1.5) >= 0);
  R.ok('кран-балка, умеренный Наклон 150 — в пределах конуса: попадание', hit(CRANE, 1.5, 4.4, 150, 1.5) >= 0);
  // Плоско: чрезмерный задир вниз — цель вне конуса.
  const flatHit = (sx, tx, units) => rayHitsCircle(FLAT, NO_DOORS, sx, 2.5, 1, 0, 30, tx, 2.5, 0.3, EYE, EYE, units / P);
  R.ok('плоско, pitch 192, d=2: цель ниже центра конуса — промах', flatHit(1.5, 3.5, 192) === -1);
  R.ok('плоско, pitch −192, d=2: цель выше центра конуса — промах', flatHit(1.5, 3.5, -192) === -1);
  R.ok('плоско, pitch 0, d=2: прежнее правило — попадание', flatHit(1.5, 3.5, 0) === 2);
}

// ---------- E. Хитскан E2E: враг на кран-балке ----------
R.section('E. Хитскан E2E (weapons.ts → combat.ts → rays.ts)');
{
  const enemyOnCrane = [{ kind: 'raider', x: 4.4, y: 2.5 }];
  // Полный Наклон тем же тиком, что курок: хитскан читает Наклон тика выстрела.
  const up = createSimState(11, raid(CRANE, enemyOnCrane));
  stepSim(up, [{ kind: 'pitchSet', pitch: 192 }, { kind: 'trigger', held: true }]);
  const upSnap = snapshotOf(up);
  R.ok('полный Наклон 192 + выстрел одним тиком: враг на кран-балке поражён', upSnap.events.some((e) => e.kind === 'enemyHit'));
  R.ok('Наклон применён тем же тиком (снапшот — 192)', upSnap.players[0].pitch === 192);
  // Без Наклона: конус не достаёт — враг цел.
  const flat = createSimState(11, raid(CRANE, enemyOnCrane));
  stepSim(flat, [{ kind: 'trigger', held: true }]);
  const flatSnap = snapshotOf(flat);
  R.ok('тот же выстрел без Наклона: конус не достаёт — попадания нет', !flatSnap.events.some((e) => e.kind === 'enemyHit'));
  // Умеренный Наклон ниже конуса цели — «задир мимо»: полный задир на плоской цели.
  const miss = createSimState(11, raid(FLAT, [{ kind: 'raider', x: 3.5, y: 2.5 }]));
  stepSim(miss, [{ kind: 'pitchSet', pitch: 192 }, { kind: 'trigger', held: true }]);
  R.ok('задир на плоской цели (вне конуса): попадания нет', !snapshotOf(miss).events.some((e) => e.kind === 'enemyHit'));
}

// ---------- F. «Шар» и «Дуга» Персея (§В) ----------
R.section('F. «Шар» по взгляду без цели, к глазу цели — с целью; «Дуга» (perseus.ts)');
{
  const SWITCH = PERSEUS.schemeSwitchTicks; // пересборка блокирует огонь
  const openRaid = raid(BALCONY_FAR, []); // врагов нет — «Шар» без цели
  const ballRaid = (pitchUnits) => {
    const st = createSimState(13, openRaid, 'operator');
    // «Персей» стартует «Болтом»; порядок словаря: stream → arc → bolt → ball.
    stepSim(st, [{ kind: 'scheme' }]); // bolt → ball
    for (let t = 0; t < SWITCH; t++) stepSim(st, []); // пересборка Схемы
    // Хитскан цели — тем же тиком выстрела; снаряд уходит на первом шаге.
    stepSim(st, [{ kind: 'pitchSet', pitch: pitchUnits }, { kind: 'trigger', held: true }]);
    return st;
  };
  const up = snapshotOf(ballRaid(192));
  const shot = up.projectiles[0];
  const speed = PERSEUS_SCHEMES.ball.projectileSpeedPerSec / TICKS; // шаг за тик
  const travel = speed + 0.5; // первый тик проводит снаряд через сдвиг дула
  near('«Шар» без цели летит ПО ВЗГЛЯДУ: z = z0 + p̂·путь (полный задир 192)', shot.z, 0.5 + (192 / P) * travel, 1e-9);
  const level = snapshotOf(ballRaid(0));
  near('«Шар» без цели при pitch 0 — прежнее: горизонтально, z = 0,5', level.projectiles[0].z, 0.5, 1e-9);
  const down = snapshotOf(ballRaid(-64));
  near('«Шар» без цели с наклоном вниз (−64 ед): z = z0 + p̂·путь', down.projectiles[0].z, 0.5 + (-64 / P) * travel, 1e-9);
  // С целью — наклон к её глазу (как прежде), не к взгляду.
  const aimed = createSimState(13, raid(BALCONY_FAR, [{ kind: 'raider', x: 10.5, y: 2.5 }]), 'operator');
  stepSim(aimed, [{ kind: 'scheme' }]);
  for (let t = 0; t < SWITCH; t++) stepSim(aimed, []);
  stepSim(aimed, [{ kind: 'pitchSet', pitch: aimUnits(1, 9) }, { kind: 'trigger', held: true }]);
  const aimedSnap = snapshotOf(aimed);
  const aimedShot = aimedSnap.projectiles[0];
  // Рейдер ходит за такты пересборки — наклон считаем по его позиции на тик выстрела.
  const foe = aimedSnap.entities.find((e) => e.kind === 'raider');
  const foeAlong = foe.x - 1.5;
  const foeSlope = (eyeAt(BALCONY_FAR, foe.x, foe.y) - 0.5) / foeAlong;
  near('«Шар» с целью: наклон к глазу цели (по её позиции), не p̂', aimedShot.z, 0.5 + foeSlope * travel, 1e-9);
  R.ok('«Шар» с целью: наклон отличен от наклона взгляда (цель ближе центра конуса)', Math.abs(aimedShot.z - (0.5 + (aimUnits(1, 9) / P) * travel)) > 1e-6);
  // «Дуга»: прицельное звено с Наклоном — цель на балконе поражается крестом.
  const cycleArc = (st) => {
    // bolt → ball → stream → arc: каждая пересборка блокирует следующую Схему —
    // шаг по кругу раз в SWITCH тиков.
    for (let k = 0; k < 3; k++) {
      stepSim(st, [{ kind: 'scheme' }]);
      for (let t = 0; t < SWITCH; t++) stepSim(st, []);
    }
    return st;
  };
  const arc = cycleArc(createSimState(13, raid(BALCONY_FAR, [{ kind: 'raider', x: 10.5, y: 2.5 }]), 'operator'));
  R.ok('«Дуга» собрана пересборкой (третий шаг по кругу)', snapshotOf(arc).players[0].schemeId === 'arc');
  stepSim(arc, [{ kind: 'pitchSet', pitch: aimUnits(1, 9) }, { kind: 'trigger', held: true }]);
  R.ok('«Дуга», крест на балконного стрелка (Наклон 28 ед): прицельное звено поразило', snapshotOf(arc).events.some((e) => e.kind === 'enemyHit'));
  const arcOff = cycleArc(createSimState(13, raid(BALCONY_FAR, [{ kind: 'raider', x: 10.5, y: 2.5 }]), 'operator'));
  stepSim(arcOff, [{ kind: 'pitchSet', pitch: 192 }, { kind: 'trigger', held: true }]);
  R.ok('«Дуга», полный задир 192 мимо конуса: попадания нет', !snapshotOf(arcOff).events.some((e) => e.kind === 'enemyHit'));
}

// ---------- G. Враги без изменений (спека §5) ----------
R.section('G. Враги без изменений (ai.ts): Наклон оперативника ИИ не читается');
{
  const scriptWith = (pitchUnits) => (t) => {
    const c = [{ kind: 'move', dir: 1 }];
    if (t === 0) c.push({ kind: 'pitchSet', pitch: pitchUnits });
    if (t === 40) c.push({ kind: 'turn', dir: 1 });
    return c;
  };
  const fight = (pitchUnits) => {
    const st = createSimState(21, STUB_RAID);
    const hits = [];
    for (let t = 0; t < 240; t++) {
      stepSim(st, scriptWith(pitchUnits)(t));
      for (const e of snapshotOf(st).events) if (e.kind === 'playerHit') hits.push(`${e.tick}:${e.damage}:${e.hpLost}`);
    }
    return hits;
  };
  const calm = fight(0);
  const tilted = fight(192);
  R.ok('атаки врага равны при Наклоне 0 и 192 (та же сцена, тот же сид)', calm.length > 0 && calm.join('|') === tilted.join('|'), `ударов ${calm.length}`);
}

// ---------- H. Детерминизм с pitch-командами ----------
R.section('H. Детерминизм (ADR-0002): pitch-команды в скрипте');
{
  const script = (t) => {
    const c = [{ kind: 'move', dir: 1 }];
    if (t % 20 === 0) c.push({ kind: 'pitchDelta', delta: 24 });
    if (t === 100) c.push({ kind: 'pitchSet', pitch: -192 });
    if (t === 140) c.push({ kind: 'pitchSet', pitch: 0 });
    return c;
  };
  const hashline = (seed) => {
    const st = createSimState(seed, STUB_RAID);
    const out = [];
    for (let t = 0; t < 180; t++) {
      stepSim(st, script(t));
      if ((t + 1) % 60 === 0) out.push(snapshotHash(snapshotOf(st), st.seed));
    }
    return out;
  };
  const a = hashline(33);
  const b = hashline(33);
  R.ok('тот же сид и pitch-скрипт — одинаковые хеши на тиках 60/120/180', a.join(',') === b.join(','), a.join(','));
  const c = hashline(34);
  R.ok('другой сид — другие хеши', a.join(',') !== c.join(','));
}

const ok = R.finish();
process.exit(ok ? 0 : 1);
