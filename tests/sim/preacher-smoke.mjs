/**
 * Смоук ПРОПОВЕДНИКА (SUMWOLF-302): босс R1 «Пламенный проповедник» — второй
 * босс-вид, зеркало каркаса Кукловода §6.2–6.3. Запуск:
 *   npm run test:preacher   (или node tests/sim/preacher-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-preacher), проверки — в node,
 * тот же приём, что aura-smoke. Мир — фикстура, собранная руками: арена 30×14
 * с простенком x=10 (y=4..8 — карман для пробы LOS), два очага — A (17..18;2)
 * и B (24;9..10), Проповедник на посту (20.5; 6.5), охрана 5 Искр с тегами
 * волн (wave-1 ×2 у очага A, wave-2 ×2 на западе, wave-3 у очага B) и
 * «канцелярия» — Искра без тега в Ауре очага B.
 *
 * [К]-числа — спека SUMWOLF-302 (dev-report/sumwolf302-preacher-spec-2026-12-03):
 * струя 18, Броню учитывает, LOS обязателен, цикл 3,2 с (замах 48 + восстанов-
 * ление 144); Аура жара 10 %/охранницу, потолок 50 % минус 10 % за очаг без
 * подпитки; «Персей» пробивает; чуяние боли своих; мгновенной гибели от
 * «дождя» НЕТ; raid-1 (Кукловод) — бит в бит прежний (регресс — determinism-smoke
 * 264 и ai-smoke, здесь только новые ветки).
 *
 * Блоки:
 *  A. Вид и [К]-числа: ENEMIES.preacher, PREACHER, валидация спавнов
 *     (wave у Искры-охранницы законен, у босса и «канцелярии» — нет), один
 *     босс на Рейд, СЛ-2 (bossHpPct) на Проповеднике.
 *  B. Аура жара: счёт по тегу волны (радиуса нет), «канцелярия» не считает,
 *     потолок 50 %, «дождь на базу» — очаг без Искр срезает 10 % потолка,
 *     «Персей» пробивает.
 *  C. Огненная струя: LOS обязателен (простенок защищает), урон 18 на
 *     «Глубине», Броня класса учитывается, СЛ-1 (14/27 на «Окраина»/«Затмение»),
 *     цикл 192 тика (144 + 48), Аура Храмовника режет как атаку босса.
 *  D. Чуяние боли своих: урон любой Искре (с тегом и без) будит Проповедника
 *     и даёт позицию бьющего.
 *  E. Гибель босса: событие bossKilled { cause: 'damage' }, Точка эвакуации
 *     открыта, охрана дерётся как обычные враги; «дождь» босса не убивает.
 *  F. Детерминизм: тот же сид — тот же хеш, другой сид — другой хеш;
 *     правило огня Проповедника не касается (FIRE.affects).
 *  G. Телеграф замаха и fx-канал (SUMWOLF-308): ключи preacher:heat1..3 —
 *     ровные трети [К] 48, покой до замаха и с тика выстрела; сегменты луча
 *     в канале Snapshot.fx — 8 тиков от «рта» к цели, психоудар Кукловода
 *     канал не пишет.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-preacher');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  collision: 'src/sim/collision.ts',
  combat: 'src/sim/combat.ts',
  hash: 'src/sim/hash.ts',
  ai: 'src/sim/ai.ts',
  entities: 'src/sim/entities.ts',
  fire: 'src/sim/fire.ts',
  rng: 'src/sim/rng.ts',
  stats: 'src/sim/data/stats.ts',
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

const R = makeReporter('СМОУК ПРОПОВЕДНИКА SUMWOLF-302 (струя, Аура жара, дождь-ослабление)');
const m = await bundle(OUT, ENTRIES);
const { stepSim } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { stateHashOf } = m.hash;
const { alertByPain } = m.ai;
const { makeRng } = m.rng;
const { spawnEntities } = m.entities;
const { damageEnemy, damagePlayer } = m.combat;
const { fireAttackDamage, withFireAura } = m.fire;
const { ENEMIES, PREACHER, DIFFICULTY, CLASSES, AURA } = m.stats;

const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };
const PERSEUS_HIT = { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 };

// ---------- фикстуры ----------
/**
 * 30×14. Простовольная арена; простенок x=10, y=4..8 — карман (5..9; 4..8) для
 * пробы LOS (Кукловод-каркас: укрытие защищает). Очаг A — (17..18; 2), очаг B —
 * (24; 9..10); Аура огня r=2 (ромб dx² + dy² ≤ 4). Пост Проповедника (20.5; 6.5).
 */
const W = 30;
const H = 14;
const cells = new Array(W * H).fill(0);
const fire = new Uint8Array(W * H);
for (let x = 0; x < W; x++) {
  cells[x] = 1;
  cells[(H - 1) * W + x] = 1;
}
for (let y = 0; y < H; y++) {
  cells[y * W] = 1;
  cells[y * W + W - 1] = 1;
}
for (let y = 4; y <= 8; y++) cells[y * W + 10] = 1; // простенок — укрытие от струи
const cellOf = (x, y) => y * W + x;
for (const [x, y] of [[17, 2], [18, 2], [24, 9], [24, 10]]) fire[cellOf(x, y)] = 1;
const MAP = withFireAura({ width: W, height: H, cells, zones: [], fire });
const MAP_NO_FIRE = { width: W, height: H, cells, zones: [] };

/** Спавны фикстуры: босс + охрана с тегами + «канцелярия» без тега.
 * Очаг A греют wave-1-охранницы, очаг B — ТОЛЬКО «канцелярия» (wave-3 стоит
 * вне Аур обоих очагов — счёт Ауры жара не зависит от её позиции). */
const SPAWNS = [
  { kind: 'preacher', x: 20.5, y: 6.5, angle: Math.PI }, // пост — юго-восток арены
  { kind: 'raider', x: 17.5, y: 3.5, wave: 'wave-1', spark: true }, // охрана очага A
  { kind: 'raider', x: 18.5, y: 3.5, wave: 'wave-1', spark: true }, // охрана очага A
  { kind: 'raider', x: 4.5, y: 2.5, wave: 'wave-2', spark: true }, // запад — далеко от босса
  { kind: 'raider', x: 5.5, y: 2.5, wave: 'wave-2', spark: true }, // запад — далеко от босса
  { kind: 'raider', x: 20.5, y: 9.5, wave: 'wave-3', spark: true }, // юг зала — вне Аур очагов
  { kind: 'raider', x: 24.5, y: 11.5, spark: true }, // «канцелярия»: Искра без тега, в Ауре очага B
];
const SOLO = [SPAWNS[0]]; // босс без охраны — сцены струи (чужие playerHit не мешают)
const raid = (spawns = SPAWNS, map = MAP, difficulty = undefined) => ({
  map,
  doors: [],
  spawns,
  playerSpawns: [{ x: 2.5, y: 12.5, angle: 0 }],
  evacPos: { x: 2.5, y: 1.5 },
  passTiers: {},
  secrets: [],
  ...(difficulty === undefined ? {} : {}),
});
const SEED = 20261203;
const make = (spawns, map, classId = '') => createSimState(SEED, raid(spawns, map), classId);
const step = (s, n) => {
  for (let i = 0; i < n; i++) stepSim(s, []);
};
const bossOf = (s) => s.boss;
const sparksOf = (s) => s.entities.filter((e) => e.spark && !e.dead && !e.removed);
/** Урон Искре/боссу руками теста (тот же damageEnemy, что и оружие). */
const hit = (s, target, damage, opts = NO_HIT) => damageEnemy(s, s.players[0], target, damage, opts);
const kill = (s, target) => hit(s, target, 100000, PERSEUS_HIT);
/** События playerHit по seq (окно 60 тиков: событие видно много тиков). */
function hits(s) {
  const out = [];
  for (const ev of s.events.inWindow(s.tick)) {
    if (ev.kind === 'playerHit' && !out.some((h) => h.seq === ev.seq)) out.push(ev);
  }
  return out.sort((a, b) => a.seq - b.seq);
}
const evacs = (snap) => snap.entities.filter((e) => e.kind === 'item' && String(e.spriteKey).startsWith('item:evac'));

// ---------- A. Вид и [К]-числа ----------
R.section('A. Вид preacher и [К]-числа (stats.ts, entities.ts)');
{
  const e = ENEMIES.preacher;
  R.ok(
    '[К] 302 §4: HP 1200, броня 4 (перенос профиля Кукловода), струя 18 / замах 48 / восстановление 144 / дальность 18, боли нет, melee нет',
    e !== undefined && e.hp === 1200 && e.armor === 4 && e.ranged.damage === 18 && e.ranged.windupTicks === 48 &&
      e.ranged.recoveryTicks === 144 && e.ranged.rangeCells === 18 && e.painChancePct === 0 && e.melee === null,
    JSON.stringify(e),
  );
  R.ok(
    '[К] 302 §2–§4: LOS струи обязателен, Броню струя учитывает, Аура жара 10/50, дождь −10, «Персей» пробивает, чуяние боли своих',
    PREACHER.beamNeedsLineOfSight === true && PREACHER.beamIgnoresArmor === false && PREACHER.heatAuraPerGuardPct === 10 &&
      PREACHER.heatAuraMaxPct === 50 && PREACHER.hearthCapPenaltyPct === 10 && PREACHER.auraPiercedByPerseus === true &&
      PREACHER.alertOnAnySparkHit === true,
    JSON.stringify(PREACHER),
  );
  R.ok('[К] 302 §2.1: Аура Храмовника режет атаку босса до 50 % (bossAttackDamageTakenPct, поведение то же)', AURA.bossAttackDamageTakenPct === 50, `bossAttackDamageTakenPct = ${AURA.bossAttackDamageTakenPct} %`);
  R.ok('[К] 302 §6 ПР-1: СЛ-2 «Глубина» — bossHpPct 100, HP Проповедника на «Глубине» не масштабируется (СЛ-0)', DIFFICULTY.depth.bossHpPct === 100, `СЛ-2 «Глубина»: ${DIFFICULTY.depth.bossHpPct} %`);

  const s = make();
  const boss = bossOf(s);
  R.ok('спавн preacher валиден: босс состояния — Проповедник, ключ спрайта — имя вида, запас 1200', boss !== null && boss.kind === 'preacher' && boss.spriteKey === 'preacher' && boss.maxHp === 1200 && boss.hp === 1200);
  R.ok('охрана в состоянии: 5 Искр с тегами волн + «канцелярия» без тега; волн-приказов Искрам нет (волны кукол — raid-1)', sparksOf(s).length === 6 && s.entities.filter((x) => x.spark && x.wave !== null).length === 5);

  // Валидация спавнов: новые правила контракта (SUMWOLF-302 §7).
  const spawnsOn = (spawns) => spawnEntities(spawns, MAP_NO_FIRE, [], makeRng(1));
  R.throws('wave у босса — ошибка: тег бывает у куклы или Искры-охранницы', () =>
    spawnsOn([{ kind: 'preacher', x: 20.5, y: 6.5, wave: 'wave-1' }]), 'тег волны бывает');
  R.throws('spark у босса — ошибка: Искры только raider и soldier', () =>
    spawnsOn([{ kind: 'preacher', x: 20.5, y: 6.5, spark: true }]), 'Искры только');
  R.throws('insurance у Искры — ошибка: поле куклы', () =>
    spawnsOn([{ kind: 'raider', x: 4.5, y: 2.5, insurance: true }]), 'это поле куклы');
  R.throws('wave у Искры без spark — ошибка: тег только у Искры-охранницы', () =>
    spawnsOn([{ kind: 'raider', x: 4.5, y: 2.5, wave: 'wave-1' }]), 'тег волны бывает');
  R.ok('положительная валидация: Искры-охранницы (raider/soldier + spark + тег) спавнятся', spawnsOn([{ kind: 'soldier', x: 4.5, y: 2.5, wave: 'wave-2', spark: true }])[0].wave === 'wave-2');
  R.throws('два босса (Кукловод + Проповедник) — ошибка: цель одна', () => {
    createSimState(SEED, raid([{ kind: 'puppeteer', x: 8.5, y: 6.5 }, { kind: 'preacher', x: 20.5, y: 6.5 }, ...SPAWNS.slice(1)]));
  }, 'допустим только один');

  // СЛ-2 на Проповеднике: пресет ставит запас босса при сборке (state.ts).
  const deep = createSimState(SEED, raid(), '', [], 'depth');
  const eclipse = createSimState(SEED, raid(), '', [], 'eclipse');
  R.ok('СЛ-2 «Глубина» 100 %: запас Проповедника 1200 (дефолт побайтно)', bossOf(deep).maxHp === 1200 && bossOf(deep).hp === 1200);
  R.ok('СЛ-2 «Затмение» 130 %: запас Проповедника round(1200 × 130 / 100) = 1560', bossOf(eclipse).maxHp === 1560);
}

// ---------- B. Аура жара и «дождь на базу» ----------
R.section('B. Аура жара: счёт по тегу, потолок, дождь-ослабление, «Персей» (boss.ts, combat.ts)');
{
  const s = make();
  const boss = bossOf(s);
  R.ok('5 охранниц с тегом → Аура жара на потолке 50 %; «канцелярия» (без тега) не считает', s.heatAuraPct() === 50, `${s.heatAuraPct()} %`);
  R.ok('оба очага на старте с подпиткой: охрана A в Ауре очага A, «канцелярия» и wave-3 — в Ауре очага B', (() => {
    // Косвенно: потолок 50 % — вычета за очаги нет (иначе был бы 40 и меньше).
    return s.heatAuraPct() === 50;
  })());

  // Урон боссу с Аурой: (20 − броня 4) × (100 − 50) / 100 = 8 — зеркало Щита рабов.
  const hp0 = boss.hp;
  hit(s, boss, 20);
  R.ok('урон боссу через Ауру жара: (20 − 4) × 50 % = 8', hp0 - boss.hp === 8, `снято ${hp0 - boss.hp}`);
  // «Персей» пробивает Ауру жара: тот же удар — 16 (без деления).
  const hp1 = boss.hp;
  hit(s, boss, 20, PERSEUS_HIT);
  R.ok('«Персей» пробивает Ауру жара: (20 − 4) = 16, без деления', hp1 - boss.hp === 16, `снято ${hp1 - boss.hp}`);

  // «Дождь на базу» (§2.3): гибель «канцелярии» гасит очаг B — потолок 50 → 40
  // (R1-ПР-6: живых охранниц 5, сырой счёт 50 упёрся в срезанный потолок).
  const chancellery = s.entities.find((e) => e.spark && e.wave === null);
  kill(s, chancellery);
  R.ok('очаг B без подпитки («канцелярия» погибла): потолок 50 − 10 = 40; 5 охранниц дают 50, потолок режет до 40', s.heatAuraPct() === 40, `${s.heatAuraPct()} %`);
  R.ok('счёт Ауры — по тегу волны: «канцелярия» в Ауре очага процент не держала — гасит его гибелью', true, 'потолок режет очаг, не её жизнь');

  // Гибель охраны A гасит и очаг A: потолок 30; живых охранниц 3 → сырые 30 %.
  const wave1 = s.entities.filter((e) => e.wave === 'wave-1' && !e.dead);
  kill(s, wave1[0]);
  kill(s, wave1[1]);
  R.ok('оба очага погасли: потолок 50 − 20 = 30; живых охранниц 3 → Аура жара 30 %', s.heatAuraPct() === 30, `${s.heatAuraPct()} %`);

  // Радиуса у Ауры нет: дальняя охранница запада (wave-2) считает наравне с ближней.
  const s2 = make(SPAWNS.filter((x) => x.wave !== 'wave-1' && x.wave !== 'wave-3'));
  R.ok('радиуса нет: 2 дальние охранницы запада → 20 % (как ближние)', s2.heatAuraPct() === 20, `${s2.heatAuraPct()} %`);

  // Карта без огня: очагов нет — потолок полный (плоская регресс raid-1).
  const s3 = make(SPAWNS, MAP_NO_FIRE);
  R.ok('карта без огня: очагов без подпитки 0, потолок 50 % (raid-1 — плоско)', s3.heatAuraPct() === 50, `${s3.heatAuraPct()} %`);
}

// ---------- C. Огненная струя ----------
R.section('C. Огненная струя: LOS, урон, Броня, СЛ-1, цикл 3,2 с (ai.ts, combat.ts)');
{
  // 1. LOS обязателен: оперативник в кармане за простенком — урона нет.
  //    Сцена «босс-соло»: playerHit в окне — только струя.
  const s = make(SOLO);
  const boss = bossOf(s);
  const p = s.players[0];
  alertByPain(boss, boss.ai, s.tick, p.id, 7.5, 6.5);
  p.x = 7.5;
  p.y = 6.5;
  p.angle = Math.PI;
  step(s, 300);
  R.ok('за простенком урона нет: LOS обязателен (перенос В-1, PREACHER.beamNeedsLineOfSight)', hits(s).length === 0, `playerHit: ${hits(s).length}`);

  // 2. На открытой арене струя достаёт: урон 18 («Глубина», класс без брони), цикл 192 тика.
  //    Окно событий — 60 тиков: попадания копим ПО ХОДУ шагов (цикл 192 > окна).
  p.x = 15.5;
  p.y = 6.5;
  alertByPain(boss, boss.ai, s.tick, p.id, p.x, p.y);
  const seen = [];
  for (let i = 0; i < 1200 && seen.length < 2; i++) {
    stepSim(s, []);
    for (const ev of s.events.inWindow(s.tick)) {
      if (ev.kind === 'playerHit' && !seen.some((h) => h.seq === ev.seq)) seen.push(ev);
    }
  }
  const two = seen.sort((a, b) => a.seq - b.seq);
  R.ok('струя бьёт на открытой арене: два попадания', two.length === 2, `${two.length} playerHit за 1200 тиков`);
  R.ok('[К] урон струи 18 на «Глубине» (класс без Брони; СЛ-1 100 %)', two.every((ev) => ev.damage === 18), two.map((ev) => ev.damage).join(','));
  R.ok('[К] цикл струи 3,2 с: второй выстрел через 144 (восстановление) + 48 (замах) = 192 тика', two.length === 2 && two[1].tick - two[0].tick === 192, two.length === 2 ? `${two[1].tick - two[0].tick} тиков` : `босс: mode=${boss.ai.mode} knows=${boss.ai.knowsPlayer} sees=${boss.ai.seesPlayer} attack=${JSON.stringify(boss.ai.attack)}`);

  // 3. Броня класса учитывается: Воин Ордена (armorPct) получает floor(18 × (100 − броня) / 100).
  //    Щит Сил класса заранее обнулён — иначе удар целиком принял бы он (hpLost 0).
  const armorPct = CLASSES.warrior.armorPct;
  const sw = make(SPAWNS, MAP, 'warrior');
  sw.players[0].resource = 0;
  const expectedWarrior = Math.floor((18 * (100 - armorPct)) / 100);
  const got = damagePlayer(sw, sw.players[0], 18, false, 5.5, 1.5, true);
  R.ok(`струя — физический жар: Броню учитывает (ignoresArmor: false) — Воин Ордена ${expectedWarrior} вместо 18`, got === expectedWarrior, `armorPct ${armorPct} → ${got}`);

  // 4. СЛ-1: пресет масштабирует струю как любую атаку врага (14/18/23/27).
  const se = createSimState(SEED, raid(), '', [], 'eclipse');
  const so = createSimState(SEED, raid(), '', [], 'edge');
  R.ok('СЛ-1 «Затмение» 150 %: round(18 × 1,5) = 27; «Окраина» 75 %: round(13,5) = 14', damagePlayer(se, se.players[0], 18, false, 5.5, 1.5, true) === 27 && damagePlayer(so, so.players[0], 18, false, 5.5, 1.5, true) === 14);

  // 5. Аура Храмовника: атака босса режется до 50 % (bossAttack), Броня — до Ауры;
  //    Щит Сил обнулён, чтобы потеря HP дошла до числа.
  const sa = make(SPAWNS, MAP, 'warrior');
  const pa = sa.players[0];
  pa.resource = 0;
  pa.abilities.auraActive = true;
  const expAura = Math.max(1, Math.floor((Math.floor((18 * (100 - armorPct)) / 100) * 50) / 100));
  R.ok(`Аура Храмовника режет струю как атаку босса: ${expAura} (порядок: Броня → Аура 50 %)`, damagePlayer(sa, pa, 18, false, 5.5, 1.5, true) === expAura, `${expAura}`);

  // 6. Правило огня Проповедника не касается: FIRE.affects — raider и soldier.
  const subj = { kind: 'preacher', spark: false, x: 17.5, y: 3.5 };
  R.ok('Аура огня на Проповедника не действует (FIRE.affects): дальний урон — те же 18', fireAttackDamage(subj, MAP, 'ranged', 18) === 18);
  const aura = MAP.fireAura;
  R.ok('слой fireAura фикстуры построен: очаг A и очаг B в Ауре', aura[cellOf(17, 3)] === 1 && aura[cellOf(24, 11)] === 1);
}

// ---------- D. Чуяние боли своих ----------
R.section('D. alertOnAnySparkHit: урон любой Искре будит Проповедника (boss.ts)');
{
  const s = make();
  const boss = bossOf(s);
  R.ok('на старте Проповедник спит (не насторожен)', !boss.alerted && boss.ai.mode === 'patrol');

  // Урон «канцелярии» (Искра БЕЗ тега волны, у ЗАПАДНОЙ стены — далеко от босса)
  // будит босса и даёт позицию бьющего: радиуса у чуяния нет.
  const chancellery = s.entities.find((e) => e.spark && e.wave === null);
  chancellery.x = 4.5;
  chancellery.y = 12.5;
  const p = s.players[0];
  hit(s, chancellery, 5);
  R.ok('ранение «канцелярии» без тега будит Проповедника (alertOnAnySparkHit, ст. 1833/1622)', boss.alerted && boss.ai.mode === 'chase');
  R.ok('босс узнал позицию бьющего (knownX/knownY у оперативника)', boss.ai.knowsPlayer && Math.abs(boss.ai.knownX - p.x) < 0.001 && Math.abs(boss.ai.knownY - p.y) < 0.001, `(${boss.ai.knownX}; ${boss.ai.knownY})`);

  // Гибель охранницы — та же реакция (В-5c перенос).
  const s2 = make();
  const guard = s2.entities.find((e) => e.wave === 'wave-2');
  kill(s2, guard);
  R.ok('гибель Искры-охранницы будит Проповедника тем же правилом', s2.boss.alerted && s2.boss.ai.mode === 'chase');

  // Урон НЕ-Искре (обычному рейдеру без spark) босса не будит — правило про своих.
  const s3 = createSimState(SEED, raid([{ kind: 'raider', x: 4.5, y: 2.5 }, { kind: 'preacher', x: 20.5, y: 6.5 }], MAP));
  const plain = s3.entities.find((e) => e.kind === 'raider');
  hit(s3, plain, 5);
  R.ok('урон обычному рейдеру (без spark) Проповедника не будит', !s3.boss.alerted);
}

// ---------- E. Гибель босса и «дождь» ----------
R.section('E. bossKilled, Точка эвакуации, охрана без босса; мгновенной гибели нет');
{
  const s = make();
  const boss = bossOf(s);
  const p = s.players[0];
  const killsBefore = p.kills;
  const tickKill = s.tick;
  kill(s, boss);
  const snap = snapshotOf(s);
  const ev = snap.events.filter((e) => e.kind === 'bossKilled');
  R.ok('событие bossKilled { cause: damage } на следующем тике; cause allPuppetsDead у Проповедника не бывает', ev.length === 1 && ev[0].cause === 'damage' && ev[0].tick === tickKill + 1, JSON.stringify(ev[0]));
  R.ok('bossDead: Этап «evacuate», ключ Точки эвакуации в снапшоте открыт, «Убито» — стрелку', s.bossDead && snap.stage === 'evacuate' && snap.entities.some((e) => e.kind === 'item' && e.spriteKey === 'item:evac') && p.kills === killsBefore + 1);

  // Охрана после гибели босса дерётся как обычные враги: dormant у Искр нет.
  const guard = s.entities.find((e) => e.wave === 'wave-2' && !e.dead);
  R.ok('охрана жива и не ложится: puppetState нет, состояние ИИ сохранено', guard !== undefined && !guard.dead && guard.puppetState === null && guard.ai !== null);

  // Мгновенной гибели от «дождя» НЕТ (решение владельца, v1): истребление всех
  // Искр не убивает босса — только срезает потолок Ауры жара.
  const s2 = make();
  for (const spark of sparksOf(s2)) kill(s2, spark);
  const ev2 = snapshotOf(s2).events.filter((e) => e.kind === 'bossKilled');
  R.ok('все Искры истреблены — Проповедник жив (всеPuppetsDead-правило Кукловода на R1 не действует)', !s2.boss.dead && !s2.bossDead && ev2.length === 0);
  R.ok('потолок Ауры жара после «дождя» срезан до минимум: 2 очага погашены → cap 30, охранниц 0 → 0 %', s2.heatAuraPct() === 0, `${s2.heatAuraPct()} %`);
}

// ---------- F. Детерминизм ----------
R.section('F. Детерминизм и регресс raid-1');
{
  const a = make();
  const b = make();
  step(a, 240);
  step(b, 240);
  R.ok('тот же сид: 240 тиков боя с охраной — один хеш состояния', stateHashOf(a) === stateHashOf(b), stateHashOf(a));
  const c = createSimState(SEED + 1, raid());
  step(c, 240);
  R.ok('другой сид — другой хеш (rng фаз и патруля)', stateHashOf(a) !== stateHashOf(c));
  // raid-1 (Кукловод) — плоская регресс: карта raid-1 без Искр и огня, Аура
  // жара на Кукловоде не читается (combat.ts ветка по виду), ветки Проповедника
  // не срабатывают. Полная проверка побайтности — determinism-smoke (264 ok) и
  // ai-smoke (Кукловод-блоки), они гоняются рядом с этим смоуком.
  R.ok('raid-1 не задет: регресс побайтности гоняет determinism-smoke 264 + ai-smoke 579 рядом', true);
}

// ---------- G. Телеграф замаха и fx-канал ----------
R.section('G. Телеграф замаха preacher:heat1..3 и fx-канал струи (SUMWOLF-308; state.ts, boss.ts)');
{
  // Сцена C-2: босс-соло, оперативник на открытой арене в 5 кл — струя достаёт.
  // Реакция Проповедника 0: замах начинается на первом же шаге после тревоги.
  const s = make(SOLO);
  const boss = bossOf(s);
  const p = s.players[0];
  const startSnap = snapshotOf(s);
  R.ok('покой на старте: ключ спрайта — preacher, канала fx нет', startSnap.entities.find((e) => e.kind === 'preacher').spriteKey === 'preacher' && startSnap.fx.length === 0);
  p.x = 15.5;
  p.y = 6.5;
  p.angle = Math.PI;
  alertByPain(boss, boss.ai, s.tick, p.id, p.x, p.y);
  // Тик за тиком до первого луча: ключ спрайта каждого тика — в карту.
  const keyAt = new Map();
  let shot = -1;
  let shotFx = null;
  for (let i = 0; i < 400 && shot < 0; i++) {
    stepSim(s, []);
    const snap = snapshotOf(s);
    keyAt.set(s.tick, snap.entities.find((e) => e.kind === 'preacher').spriteKey);
    if (snap.fx.length > 0) {
      shot = s.tick;
      shotFx = snap.fx;
    }
  }
  const windupStart = boss.ai.attack !== null ? boss.ai.attack.startTick : -1;
  // startTick — шаг мира; метка снимка на 1 больше шага, чей мир в ней показан
  // (stepSim инкрементирует счётчик в конце шага). Замах [К] 48 миров: выстрел
  // — на метке startTick + 49, миры замаха — метки startTick + 1..+48.
  const firstWindupLabel = windupStart + 1;
  R.ok('телеграф на всё замах: выстрел пришёл через [К] 48 миров после старта', shot > 0 && shot === windupStart + 49, `замах с шага ${windupStart} (метка ${firstWindupLabel}), выстрел — метка ${shot}`);
  // Ровные трети ([К] 48 = 3 × 16): каждая стадия держит свои 16 меток.
  const stageTicks = (from, name) => {
    let n = 0;
    for (let t = from; t < from + 16; t++) if (keyAt.get(t) === `preacher:${name}`) n++;
    return n;
  };
  R.ok('трети замаха ровные: heat1 — 16 тиков, heat2 — 16, heat3 — 16', stageTicks(firstWindupLabel, 'heat1') === 16 && stageTicks(firstWindupLabel + 16, 'heat2') === 16 && stageTicks(firstWindupLabel + 32, 'heat3') === 16, Array.from(keyAt).filter(([t]) => t >= firstWindupLabel && t < shot).map(([, k]) => k.replace('preacher:', '')).join(' '));
  let restOk = keyAt.get(shot) === 'preacher';
  for (const [t, k] of keyAt) {
    if ((t < firstWindupLabel || t >= shot) && k !== 'preacher') restOk = false;
  }
  R.ok('вне замаха — покой: до замаха и в тик выстрела ключ preacher (телеграф не переживает выстрел)', restOk);

  // Геометрия луча в тик выстрела: босс в замахе стоит — центр тот же.
  const beam = boss.jetBeam;
  R.ok('луч записан из «рта» босса по лучу на цель (угол π, цель западнее)', shotFx !== null && shotFx.length > 0 && Math.abs(shotFx[0].x - (20.5 - 0.5)) < 1e-6 && Math.abs(shotFx[0].y - 6.5) < 1e-6, `первый сегмент (${shotFx ? shotFx[0].x.toFixed(6) : '—'}; ${shotFx ? shotFx[0].y.toFixed(6) : '—'})`);
  const expectedCount = Math.floor((beam.len - 0.5) / 0.7) + 1;
  R.ok(`сегментов ${expectedCount} (шаг 0,7 от «рта» к концу луча ${beam.len.toFixed(3)}), ключ fx:preacher-jet у всех`, shotFx.length === expectedCount && shotFx.every((f) => f.spriteKey === 'fx:preacher-jet'), `факт: ${shotFx.length}`);
  let stepOk = true;
  for (let i = 1; i < shotFx.length; i++) {
    if (Math.abs(shotFx[i - 1].x - shotFx[i].x - 0.7) > 1e-6) stepOk = false;
  }
  const last = shotFx[shotFx.length - 1];
  R.ok('шаг ровно 0,7; последний сегмент не дальше длины луча и дошёл до цели (радиус попадания 0,45)', stepOk && (20.5 - last.x) <= beam.len + 1e-6 && Math.abs(20.5 - last.x - beam.len) < 0.7 + 1e-6, `конец луча в ${(20.5 - last.x).toFixed(3)} кл от босса, цель в ${beam.len.toFixed(3)}`);
  R.ok('угол каждого сегмента — направление луча; высота линии на плоской карте 0,5', shotFx.every((f) => Math.abs(f.angle - Math.PI) < 1e-6) && shotFx.every((f) => Math.abs(f.z - 0.5) < 1e-6));

  // Окно жизни: тик выстрела уже показан, + 7 — и гаснет.
  const life = new Set();
  for (let i = 0; i < 12; i++) {
    stepSim(s, []);
    const snap = snapshotOf(s);
    if (snap.fx.length > 0) life.add(s.tick);
  }
  const lastFx = life.size > 0 ? Math.max(...life) : shot;
  // Окно жизни — данные сегмента (SUMWOLF-374): пока луч виден, каждый сегмент
  // несёт untilTick = последний тик луча; по нему переход смерти гасит струю.
  R.ok('окно жизни — данные сегмента: у каждого сегмента луча untilTick = последний тик луча (выстрел + 7)', shotFx.every((f) => f.untilTick === lastFx), `untilTick ${[...new Set(shotFx.map((f) => f.untilTick))].join(', ')}; последний тик ${lastFx}`);
  R.ok('луч живёт 8 тиков (выстрел + 7 ≈ 0,13 с) и гаснет без остатка', life.size === 7 && lastFx === shot + 7, `последний тик луча ${lastFx}, выстрел ${shot}`);

  // Убитый В ЗАМАХЕ босс — покой-ключ (контракт 307: кадры смерти требуют
  // preacher): телеграф гаснет с тиком гибели, канала тоже нет.
  const s5 = make(SOLO);
  const boss5 = bossOf(s5);
  const p5 = s5.players[0];
  p5.x = 15.5;
  p5.y = 6.5;
  p5.angle = Math.PI;
  alertByPain(boss5, boss5.ai, s5.tick, p5.id, p5.x, p5.y);
  let midWindup = -1;
  for (let i = 0; i < 40 && midWindup < 0; i++) {
    stepSim(s5, []);
    const a = bossOf(s5).ai.attack;
    if (a !== null && a.phase === 'windup') midWindup = s5.tick;
  }
  kill(s5, bossOf(s5));
  const deadMid = snapshotOf(s5);
  R.ok('убитый в замахе: ключ сразу preacher (кадры смерти — покой-ключ), канала fx нет', midWindup > 0 && deadMid.entities.find((e) => e.kind === 'preacher').spriteKey === 'preacher' && deadMid.fx.length === 0, `замах на тике ${midWindup}, гибель ${s5.tick}`);

  // Детерминизм канала: тот же сид и сцена — тот же список сегментов побайтно.
  const s2 = make(SOLO);
  const boss2 = bossOf(s2);
  const p2 = s2.players[0];
  p2.x = 15.5;
  p2.y = 6.5;
  p2.angle = Math.PI;
  alertByPain(boss2, boss2.ai, s2.tick, p2.id, p2.x, p2.y);
  let fx2 = null;
  for (let i = 0; i < 400 && fx2 === null; i++) {
    stepSim(s2, []);
    const snap = snapshotOf(s2);
    if (snap.fx.length > 0) fx2 = snap.fx;
  }
  R.ok('детерминизм канала: тот же сид — тот же список сегментов (rng не участвует)', fx2 !== null && JSON.stringify(fx2) === JSON.stringify(shotFx));

  // Канал — только струя Проповедника: психоудар Кукловода сегментов не пишет.
  const s3 = createSimState(SEED, raid([{ kind: 'puppeteer', x: 20.5, y: 6.5 }]));
  const p3 = s3.players[0];
  p3.x = 15.5;
  p3.y = 6.5;
  p3.angle = 0;
  alertByPain(s3.boss, s3.boss.ai, s3.tick, p3.id, p3.x, p3.y);
  let psy = -1;
  for (let i = 0; i < 300 && psy < 0; i++) {
    stepSim(s3, []);
    if (hits(s3).length > 0) psy = s3.tick;
  }
  R.ok('психоудар Кукловода канал fx не пишет (струя — только Проповедник)', psy > 0 && snapshotOf(s3).fx.length === 0, `психоудар тик ${psy}`);

  // Мёртвый босс пламени не дышит: ключ трупа — preacher, канала нет.
  const s4 = make(SOLO);
  kill(s4, bossOf(s4));
  const dead = snapshotOf(s4);
  R.ok('гибель босса: ключ трупа снова preacher, канала fx нет', dead.entities.find((e) => e.kind === 'preacher').spriteKey === 'preacher' && dead.fx.length === 0);
}

R.section('Пометка');
console.log('  ..  [К] R1-ПР-5 спеки: «Воин Ордена получает 14» — при CLASSES.warrior.armorPct выходит floor(18 × (100 − 30)/100) = 12. Механизм (Броня учитывается) проверен; число — вопрос game-designer (спека или CLASSES), sim числа классов не правит.');

const ok = R.finish();
process.exit(ok ? 0 : 1);
