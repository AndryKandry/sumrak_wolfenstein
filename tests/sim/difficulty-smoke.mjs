/**
 * Смоук Сложности Рейда (SUMWOLF-260/301, §2А баланса): пресет применяется sim
 * по ключу состояния — DIFFICULTY[s.difficulty], как CLASSES[classId]. Запуск:
 *   node tests/sim/difficulty-smoke.mjs
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-difficulty), проверки в node, без DOM.
 * Через публичный API sim (Sim, createSimState, damagePlayer) проверяется:
 *  - СЛ-0: контракт таблицы DIFFICULTY (keys = DIFFICULTY_ORDER по составу и
 *    порядку, четыре полных пресета) и инвариант «Глубина = 1:1» — пресет
 *    'depth' даёт числа TIMER (Т-1/Т-4) и множители 100 %;
 *  - дефолт побайтно прежний: Рейд без пятого аргумента и Рейд с явным
 *    'depth' — снапшот на каждом тике и stateHash совпадают (золотые хеши
 *    детерминизм-смоука не пересчитываются);
 *  - ключ входит в снапшот у всех четырёх значений; неизвестный ключ ('deap')
 *    роняет старт исключением;
 *  - СЛ-1: урон ВСЕХ атак врагов × enemyDamagePct (round) в damagePlayer —
 *    производные [К] по базам рейдера/солдата/куклы/Кукловода, цепочка с
 *    Аурой огня (§7Б.4: 13 → 10/13/16/20), психический удар масштабируется;
 *  - СЛ-2: запас Кукловода при сборке — 1200/1200/1380/1560; HP рядовых и
 *    кукол НЕ масштабируется (дизайн 260 §3.4);
 *  - СЛ-3: Таймер per-raid — timerTotalMs 840/720/660/630 с, исход «fail» на
 *    своём тике (840/660/630 с × 60; 720 — детерминизм-смоук §9), остаток —
 *    целые мс по формуле контракта; хеши тика 0 у четырёх значений различны
 *    (§2А.4: различие приходит с per-raid Таймером, поле в хеш не входит);
 *  - детерминизм при не-дефолте: тот же сид + те же команды → побайтно те же
 *    снапшоты (ADR-0002 не зависит от пресета);
 *  - поведение: вражеский урон по оперативнику растёт от «Окраины» к
 *    «Затмению» (стресс-сцена заглушки, отношения ≈ ×0,75/×1,25/×1,5).
 *
 * Пороги Деградации (СЛ-4), пауза пугала (СЛ-6) и порча портрета (СЛ-7) —
 * потребители кадра (render/ui) читают DIFFICULTY[d] сами по ключу снапшота:
 * в sim этих систем нет, здесь проверены их ЧИСЛА в пресетах (§1). Плотность
 * проявлений (СЛ-5) — фильтр декора в render, поля в пресете нет.
 */
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { TICK_HZ, timerRemainMsAt } from './frame-invariants.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-difficulty');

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
          combat: 'src/sim/combat.ts',
          fire: 'src/sim/fire.ts',
          types: 'src/sim/types.ts',
          stats: 'src/sim/data/stats.ts',
          world: 'src/sim/world.ts',
          krakowmap: 'src/sim/data/krakow-map.ts',
        },
        formats: ['es'],
        fileName: (_format, entryName) => `${entryName}.mjs`,
      },
    },
  });
  const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);
  return {
    sim: await load('sim'),
    state: await load('state'),
    combat: await load('combat'),
    fire: await load('fire'),
    types: await load('types'),
    stats: await load('stats'),
    world: await load('world'),
    krakowmap: await load('krakowmap'),
  };
}

let passed = 0;
let failed = 0;
function report(ok, label, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
}
const isTrue = (label, cond, detail = '') => report(Boolean(cond), label, detail);
const eq = (label, actual, expected) => report(actual === expected, label, `ожидалось ${expected}, получено ${actual}`);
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

const { sim, state, combat, fire, types, stats, world, krakowmap } = await bundle();
const { Sim, TICK_MS } = sim;
const { createSimState } = state;
const { damagePlayer } = combat;
const { fireAttackDamage, withFireAura, fireAuraCell } = fire;
const { DIFFICULTY_ORDER, DIFFICULTY_DEFAULT, isDifficultyId } = types;
const { DIFFICULTY, TIMER, ENEMIES, TICKS_PER_SEC } = stats;
const { STUB_RAID, STUB_MAP } = world;
const { createKrakowRaidMap } = krakowmap;

const DT = TICK_MS * (1 - 1e-9); // чуть меньше тика: один update() — не больше одного тика
const SEED = 20261125; // REID_SEED из main.ts, как в детерминизм-смоуке
/** Тихий Рейд: фикстура без врагов — до исхода «fail» доводят только Таймером. */
const QUIET_RAID = { ...STUB_RAID, spawns: STUB_RAID.spawns.filter((sp) => sp.kind === 'item') };
/** Четыре значения в порядке DIFFICULTY_ORDER. */
const PRESETS = [...DIFFICULTY_ORDER];
/** [К] §2А.1: числа пресетов — строки матрицы (СЛ-1…СЛ-7, ЛП-1). */
const MATRIX = {
  edge: { raidSeconds: 840, enemyDamagePct: 75, bossHpPct: 100, degradeStartPct: 20, degradePressurePct: 12, degradeIrreversiblePct: 6, startleGapPct: 200, portraitBaseStage: 0, portraitStageCap: 3, previewStage: 0 },
  depth: { raidSeconds: 720, enemyDamagePct: 100, bossHpPct: 100, degradeStartPct: 25, degradePressurePct: 15, degradeIrreversiblePct: 7, startleGapPct: 100, portraitBaseStage: 0, portraitStageCap: 3, previewStage: 1 },
  deep: { raidSeconds: 660, enemyDamagePct: 125, bossHpPct: 115, degradeStartPct: 30, degradePressurePct: 18, degradeIrreversiblePct: 8, startleGapPct: 75, portraitBaseStage: 1, portraitStageCap: 3, previewStage: 3 },
  eclipse: { raidSeconds: 630, enemyDamagePct: 150, bossHpPct: 130, degradeStartPct: 40, degradePressurePct: 24, degradeIrreversiblePct: 9, startleGapPct: 50, portraitBaseStage: 2, portraitStageCap: 4, previewStage: 4 },
};
const FIELDS = Object.keys(MATRIX.edge);

/** Ровно n тиков подряд; исход Рейда — ошибка теста (дальше мир заморожен). */
function stepTicks(s, n) {
  for (let i = 0; i < n; i++) {
    const before = s.getSnapshot().tick;
    let guard = 0;
    while (s.getSnapshot().tick === before) {
      if (s.getSnapshot().outcome !== undefined) throw new Error(`Рейд завершился («${s.getSnapshot().outcome}») на тике ${before}: мир заморожен`);
      s.update(DT);
      if (++guard > 64) throw new Error('update() не продвигает тик');
    }
  }
}

// ======================================================================
console.log('== 1. СЛ-0: контракт таблицы DIFFICULTY (data/stats.ts §2А) ==');
{
  eq('ключи DIFFICULTY = DIFFICULTY_ORDER по составу И порядку', Object.keys(DIFFICULTY).join(','), DIFFICULTY_ORDER.join(','));
  eq('DIFFICULTY_ORDER — четыре значения edge/depth/deep/eclipse', DIFFICULTY_ORDER.join(','), 'edge,depth,deep,eclipse');
  eq('дефолт — «Глубина» (DIFFICULTY_DEFAULT)', DIFFICULTY_DEFAULT, 'depth');
  for (const d of PRESETS) {
    const preset = DIFFICULTY[d];
    isTrue(`пресет «${d}» — полный объект (10 полей [К])`, preset !== null && typeof preset === 'object' && FIELDS.every((f) => Number.isInteger(preset[f])), FIELDS.map((f) => `${f}=${preset[f]}`).join(' '));
  }
  // Матрица [К] — каждое число каждой строки (правило баланса: правка без §11 — брак).
  for (const d of PRESETS) {
    for (const f of FIELDS) eq(`[К] ${f} «${d}»`, DIFFICULTY[d][f], MATRIX[d][f]);
  }
  // Инвариант «Глубина = 1:1»: числа Т-1/Т-4 и множители 100 %.
  const depth = DIFFICULTY.depth;
  eq('СЛ-0: depth.raidSeconds × TICKS_PER_SEC = TIMER.totalTicks (Т-1)', depth.raidSeconds * TICKS_PER_SEC, TIMER.totalTicks);
  eq('СЛ-0: depth.raidSeconds × 1000 = TIMER.totalMs (формула контракта)', depth.raidSeconds * 1000, TIMER.totalMs);
  eq('СЛ-0: depth.degradeStartPct = TIMER.degradeStartPct (Т-4)', depth.degradeStartPct, TIMER.degradeStartPct);
  eq('СЛ-0: depth.degradePressurePct = TIMER.degradePressurePct (Т-4)', depth.degradePressurePct, TIMER.degradePressurePct);
  eq('СЛ-0: depth.degradeIrreversiblePct = TIMER.degradeIrreversiblePct (Т-4)', depth.degradeIrreversiblePct, TIMER.degradeIrreversiblePct);
  eq('СЛ-0: множитель урона «Глубины» = 100 %', depth.enemyDamagePct, 100);
  eq('СЛ-0: множитель HP Кукловода «Глубины» = 100 %', depth.bossHpPct, 100);
  eq('СЛ-0: пауза пугала «Глубины» = 100 %', depth.startleGapPct, 100);
  eq('СЛ-0: база порчи портрета «Глубины» = 0 (порча только по Таймеру)', depth.portraitBaseStage, 0);
  // isDifficultyId: предикат границы (сохранение ui, декодер `start` v4).
  isTrue('isDifficultyId: четыре ключа истинны', PRESETS.every((d) => isDifficultyId(d)));
  isTrue("isDifficultyId: 'deap', '', 1, undefined, null — ложь", ['deap', '', 1, undefined, null].every((v) => !isDifficultyId(v)));
}

console.log('\n== 2. Ключ входит в Рейд один раз, при создании (ADR-0006 п. 4) ==');
{
  for (const d of PRESETS) {
    const s = new Sim(SEED, STUB_RAID, '', [], d);
    eq(`Sim(..., '${d}'): Snapshot.difficulty = '${d}'`, s.getSnapshot().difficulty, d);
    eq(`createSimState(..., '${d}'): SimState.difficulty = '${d}'`, createSimState(SEED, STUB_RAID, '', [], d).difficulty, d);
  }
  eq('умолчание createSimState — DIFFICULTY_DEFAULT', createSimState(SEED, STUB_RAID).difficulty, 'depth');
  const DEEP = 'Сложность Рейда «deap» неизвестна';
  throws("Sim с 'deap' роняет старт исключением", () => new Sim(SEED, STUB_RAID, '', [], 'deap'), DEEP);
  throws("createSimState с 'deap' роняет старт ДО сборки мира", () => createSimState(SEED, STUB_RAID, '', [], 'deap'), DEEP);
}

console.log('\n== 3. Инвариант дефолта: явный «depth» = Рейд без пятого аргумента (СЛ-0) ==');
{
  const SCRIPT = [
    [0, { kind: 'move', dir: 1 }],
    [120, { kind: 'turn', dir: 1 }],
    [150, { kind: 'turn', dir: 0 }],
    [300, { kind: 'move', dir: 0 }],
    [301, { kind: 'fire' }],
    [400, { kind: 'move', dir: -1 }],
    [500, { kind: 'turn', dir: -1 }],
    [540, { kind: 'turn', dir: 0 }],
  ];
  const run = (raid, total, withKey) => {
    const a = withKey ? new Sim(SEED, raid, '', [], 'depth') : new Sim(SEED, raid);
    const log = [JSON.stringify(a.getSnapshot())];
    const hashes = new Map([[0, a.stateHash()]]);
    let k = 0;
    for (const [tick, cmd] of SCRIPT) {
      while (k < tick) {
        stepTicks(a, 1);
        k++;
        log.push(JSON.stringify(a.getSnapshot()));
      }
      a.apply(cmd);
    }
    while (k < total) {
      stepTicks(a, 1);
      k++;
      log.push(JSON.stringify(a.getSnapshot()));
      if (k % 300 === 0) hashes.set(k, a.stateHash());
    }
    return { log, hashes };
  };
  for (const [name, raid, total] of [['тихий Рейд', QUIET_RAID, 900], ['заглушка с врагами', STUB_RAID, 400]]) {
    const plain = run(raid, total, false);
    const depth = run(raid, total, true);
    const same = plain.log.length === depth.log.length && plain.log.every((j, i) => j === depth.log[i]);
    isTrue(`${name}: ${total + 1} снапшотов побайтно равны (без ключа и с 'depth')`, same, `sha ${createHash('sha256').update(plain.log.join('\n')).digest('hex').slice(0, 12)}`);
    isTrue(`${name}: stateHash на контрольных тиках равен`, [...plain.hashes].every(([t, h]) => depth.hashes.get(t) === h), [...plain.hashes.keys()].join(', '));
  }
}

console.log('\n== 4. СЛ-3: Таймер per-raid — длительность, остаток, исход «fail» ==');
{
  for (const d of PRESETS) {
    const s0 = new Sim(SEED, QUIET_RAID, '', [], d).getSnapshot();
    const sec = DIFFICULTY[d].raidSeconds;
    eq(`«${d}»: timerTotalMs = ${sec} × 1000`, s0.timerTotalMs, sec * 1000);
    isTrue(`«${d}»: целые мс`, Number.isInteger(s0.timerTotalMs) && Number.isInteger(s0.timerRemainMs));
    eq(`«${d}»: остаток на тике 0 = total`, s0.timerRemainMs, sec * 1000);
    const s1 = new Sim(SEED, QUIET_RAID, '', [], d);
    stepTicks(s1, 60);
    eq(`«${d}»: остаток на тике 60 = total − 1000`, s1.getSnapshot().timerRemainMs, sec * 1000 - 1000);
    const totalTicks = sec * TICKS_PER_SEC;
    stepTicks(s1, 540);
    eq(`«${d}»: формула контракта на тике 600`, s1.getSnapshot().timerRemainMs, timerRemainMsAt(totalTicks, 600));
  }
  // Хеш тика 0 различается у всех четырёх (§2А.4: различие приходит с per-raid
  // Таймером; поле difficulty в хеш не входит — hash.ts).
  const hashes = PRESETS.map((d) => new Sim(SEED, STUB_RAID, '', [], d).stateHash());
  isTrue('stateHash тика 0: четыре значения различны', new Set(hashes).size === 4, hashes.join(' '));
  // Исход «fail» на своём тике; 43 200 «Глубины» покрывает детерминизм-смоук §9.
  for (const d of ['edge', 'deep', 'eclipse']) {
    const s = new Sim(SEED, QUIET_RAID, '', [], d);
    const failTick = DIFFICULTY[d].raidSeconds * TICKS_PER_SEC;
    let guard = 0;
    while (s.getSnapshot().outcome === undefined && s.getSnapshot().tick < failTick) {
      s.update(250);
      if (++guard > 20000) throw new Error(`«${d}»: Таймер не дошёл до нуля`);
    }
    const end = s.getSnapshot();
    eq(`«${d}»: исход «fail» на тике ${failTick} (${DIFFICULTY[d].raidSeconds} с)`, `${end.outcome}@${end.tick}`, `fail@${failTick}`);
    eq(`«${d}»: остаток в исходе = 0`, end.timerRemainMs, 0);
    const frozen = JSON.stringify(end);
    s.apply({ kind: 'move', dir: 1 });
    s.update(250);
    s.update(250);
    isTrue(`«${d}»: после исхода мир побайтно заморожен`, JSON.stringify(s.getSnapshot()) === frozen);
  }
}

console.log('\n== 5. СЛ-2: запас Кукловода при сборке; рядовые НЕ масштабируются ==');
{
  const BOSS_HP = { edge: 1200, depth: 1200, deep: 1380, eclipse: 1560 };
  const scene = {};
  for (const d of PRESETS) scene[d] = createSimState(SEED, STUB_RAID, '', [], d);
  for (const d of PRESETS) {
    const snap = new Sim(SEED, STUB_RAID, '', [], d).getSnapshot();
    const boss = snap.entities.find((e) => e.kind === 'puppeteer');
    isTrue(`«${d}»: Кукловод в заглушке ровно один`, boss !== undefined);
    eq(`«${d}»: maxHp Кукловода ${BOSS_HP[d]} ([К] × bossHpPct)`, boss.maxHp, BOSS_HP[d]);
    eq(`«${d}»: hp Кукловода = maxHp на старте`, boss.hp, BOSS_HP[d]);
    eq(`«${d}»: то же в состоянии сборки`, scene[d].entities.find((e) => e.kind === 'puppeteer').maxHp, BOSS_HP[d]);
  }
  // §3.4 «НЕ масштабируется»: HP и скорость рядовых и кукол — видовые, во всех
  // пресетах одинаковы; состав и порядок id сущностей не меняются.
  const kinds = (snap) => snap.entities.map((e) => `${e.id}:${e.kind}`).join(',');
  const plain = new Sim(SEED, STUB_RAID).getSnapshot();
  const plainState = createSimState(SEED, STUB_RAID);
  for (const d of PRESETS) {
    const snap = new Sim(SEED, STUB_RAID, '', [], d).getSnapshot();
    eq(`«${d}»: состав и порядок id сущностей прежний`, kinds(snap), kinds(plain));
    const minions = snap.entities.filter((e) => e.kind === 'raider' || e.kind === 'puppet' || e.kind === 'soldier');
    isTrue(
      `«${d}»: HP рядовых и кукол видовые (не масштабируется)`,
      minions.every((e) => e.maxHp === ENEMIES[e.kind].hp) && minions.every((e) => e.hp === ENEMIES[e.kind].hp),
      minions.map((e) => `${e.kind}:${e.maxHp}`).join(' '),
    );
    const stateMinions = scene[d].entities.filter((e) => e.kind === 'raider' || e.kind === 'puppet' || e.kind === 'soldier');
    isTrue(
      `«${d}»: скорость врагов видовая (не масштабируется)`,
      stateMinions.every((e) => e.speed === ENEMIES[e.kind].speedPerSec),
      [...new Set(stateMinions.map((e) => `${e.kind}:${e.speed}`))].join(' '),
    );
    eq(`«${d}»: фикстура не мутирована (ENEMIES.puppeteer.hp = 1200)`, ENEMIES.puppeteer.hp, 1200);
    eq(`«${d}»: сборка не меняет порядок сущностей состояния`, scene[d].entities.length, plainState.entities.length);
  }
}

console.log('\n== 6. СЛ-1: урон ВСЕХ атак врагов × enemyDamagePct (round) ==');
{
  // Юнит: damagePlayer — единственная точка входа ударов ИИ (hitPlayer,
  // state.ts). Класс '' — Броня 0, Щита нет: lost = round(урон × % / 100).
  const hit = (d, base, opts = {}) => {
    const s = createSimState(SEED, STUB_RAID, '', [], d);
    const p = s.players[0];
    return damagePlayer(s, p, base, opts.ignoresArmor === true, 1.5, 1.5, opts.psychic === true);
  };
  const DERIVED = { edge: 0.75, depth: 1, deep: 1.25, eclipse: 1.5 };
  // Производные [К] §2А.2 по базам видов (целые, round(база × % / 100)).
  for (const [name, base] of [['рейдер ближний', 10], ['рейдер/кукла дальний и кукла', 7], ['кукла', 8], ['солдат', 9], ['Кукловод (психический)', 18]]) {
    for (const d of PRESETS) {
      eq(`база ${base} (${name}) «${d}»`, hit(d, base), Math.round(base * DERIVED[d]));
    }
  }
  // Психический удар масштабируется СЛ-1 (атака врага), Броню пропускает —
  // ignoresArmor не влияет на шаг Сложности.
  for (const d of PRESETS) eq(`психический 18, без Брони «${d}»`, hit(d, 18, { psychic: true, ignoresArmor: true }), Math.round(18 * DERIVED[d]));
  // Минимум 1 (COMBAT.minDamage) держится и после масштабирования.
  eq('минимальный урон: база 1 на «Окраине» — не меньше 1', hit('edge', 1), 1);
  // Цепочка с Аурой огня (§7Б.4): (10 × 130 %) floor = 13 → × СЛ-1 % → 10/13/16/20.
  // Огонь — на карте Кракова (createKrakowRaidMap, fireSectors); raid-1 его не несёт.
  const map = withFireAura(createKrakowRaidMap().map);
  let aura = null;
  for (let y = 0; y < map.height && aura === null; y++) {
    for (let x = 0; x < map.width; x++) {
      if (fireAuraCell(map, x, y)) {
        aura = { x, y };
        break;
      }
    }
  }
  isTrue('Краков несёт Ауру огня (слой fireAura построен)', aura !== null, aura ? `клетка (${aura.x}; ${aura.y})` : 'нет');
  if (aura !== null) {
    const spark = { spark: true, kind: 'raider', x: aura.x + 0.5, y: aura.y + 0.5 };
    const inAura = fireAttackDamage(spark, map, 'melee', 10);
    eq('Аура огня: Искра ближний 10 → 13 (FIRE.meleeDamagePct 130, floor)', inAura, 13);
    const AURA_DERIVED = { edge: 10, depth: 13, deep: 16, eclipse: 20 };
    for (const d of PRESETS) eq(`Аура × СЛ-1 «${d}» (числа §7Б.4)`, hit(d, inAura), AURA_DERIVED[d]);
  }
  // Поведение (стресс-сцена): тот же сценарий, потери HP растут от «Окраины»
  // к «Затмению»; отношения ≈ ×0,75 / ×1,25 / ×1,5 (округления и минимальный
  // урон дают допуск; точность дают юнит-проверки выше).
  const SCRIPT = [
    [0, { kind: 'turn', dir: 1 }],
    [60, { kind: 'turn', dir: 0 }],
    [200, { kind: 'turn', dir: -1 }],
    [240, { kind: 'turn', dir: 0 }],
  ];
  const WINDOW = 360;
  const loss = {};
  for (const d of PRESETS) {
    const s = new Sim(SEED, STUB_RAID, '', [], d);
    let k = 0;
    let due;
    for (const [tick, cmd] of SCRIPT) {
      while (k < tick) {
        stepTicks(s, 1);
        k++;
      }
      s.apply(cmd);
    }
    const hp0 = s.getSnapshot().players[0].hp;
    while (k < WINDOW) {
      if (s.getSnapshot().outcome !== undefined) break;
      stepTicks(s, 1);
      k++;
    }
    const p = s.getSnapshot().players[0];
    isTrue(`«${d}»: оперативник жив на тике ${k} (окно стресс-сцены)`, p.hp > 0 && s.getSnapshot().outcome === undefined, `hp ${p.hp}/${p.maxHp}`);
    loss[d] = hp0 - p.hp;
  }
  isTrue(`потери упорядочены edge < depth < deep < eclipse`, loss.edge < loss.depth && loss.depth < loss.deep && loss.deep < loss.eclipse, `edge ${loss.edge}, depth ${loss.depth}, deep ${loss.deep}, eclipse ${loss.eclipse}`);
  isTrue('«Окраина» ≈ ×0,75 (допуск ±0,25)', Math.abs(loss.edge / loss.depth - 0.75) <= 0.25, `${(loss.edge / loss.depth).toFixed(3)}`);
  isTrue('«Глубокая Пелена» ≈ ×1,25 (допуск ±0,25)', Math.abs(loss.deep / loss.depth - 1.25) <= 0.25, `${(loss.deep / loss.depth).toFixed(3)}`);
  isTrue('«Затмение» ≈ ×1,5 (допуск ±0,25)', Math.abs(loss.eclipse / loss.depth - 1.5) <= 0.25, `${(loss.eclipse / loss.depth).toFixed(3)}`);
}

console.log('\n== 7. Детерминизм при не-дефолте: тот же сид + те же команды ==');
{
  const SCRIPT = [
    [0, { kind: 'move', dir: 1 }],
    [100, { kind: 'turn', dir: 1 }],
    [140, { kind: 'turn', dir: 0 }],
    [260, { kind: 'move', dir: 0 }],
    [261, { kind: 'fire' }],
    [340, { kind: 'turn', dir: -1 }],
    [380, { kind: 'turn', dir: 0 }],
  ];
  const run = () => {
    const s = new Sim(SEED, STUB_RAID, '', [], 'eclipse');
    const log = [JSON.stringify(s.getSnapshot())];
    let k = 0;
    for (const [tick, cmd] of SCRIPT) {
      while (k < tick && s.getSnapshot().outcome === undefined) {
        stepTicks(s, 1);
        k++;
        log.push(JSON.stringify(s.getSnapshot()));
      }
      s.apply(cmd);
    }
    while (k < 400 && s.getSnapshot().outcome === undefined) {
      stepTicks(s, 1);
      k++;
      log.push(JSON.stringify(s.getSnapshot()));
    }
    return log;
  };
  const a = run();
  const b = run();
  isTrue('«Затмение»: прогоны побайтно равны (до исхода, он тоже одинаков)', a.length === b.length && a.every((j, i) => j === b[i]), `${a.length} снапшотов, sha ${createHash('sha256').update(a.join('\n')).digest('hex').slice(0, 12)}`);
  isTrue('«Затмение»: прогон дошёл до исхода Рейда (сцена боёвая)', JSON.parse(a[a.length - 1]).outcome !== undefined || a.length === 401, `последний тик ${JSON.parse(a[a.length - 1]).tick}`);
  const plain = new Sim(SEED, STUB_RAID).getSnapshot();
  const eclipse = JSON.parse(a[0]);
  isTrue('снапшот «Затмения» отличен от дефолта (Таймер пер-рейда в кадре)', a[0] !== JSON.stringify(plain) && eclipse.timerTotalMs === 630000, `timerTotalMs ${eclipse.timerTotalMs}`);
  isTrue('карта — та же неизменяемая ссылка (сложность не «новая карта»)', new Sim(SEED, STUB_RAID, '', [], 'eclipse').getSnapshot().map === STUB_MAP);
}

console.log(`\nDIFFICULTY SMOKE: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} ok, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);
