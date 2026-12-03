/**
 * Смоук способностей классов (SUMWOLF-6; перенос в tests/). Запуск:
 *   npm run test:abilities   (или node tests/sim/abilities-smoke.mjs)
 * Каждый класс: способность срабатывает, кулдаун/расход, детерминизм.
 * Тики: команда, обработанная на тике T, видна в снапшоте T+1 (контракт SimEvent).
 */
import { createHash } from 'node:crypto';
import { bundle } from './abilities/bundle.mjs';

const m = await bundle();
const { stepSim } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { damagePlayer, damageEnemy, killEnemy } = m.combat;
const { STUB_RAID, STUB_MAP } = m.world;
const C = m.stats;
const REID = 20261125;
const EPS = 1e-9;

let passed = 0;
let failed = 0;
const failures = [];
const report = (ok, label, detail = '') => {
  if (ok) passed++;
  else { failed++; failures.push(label); }
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
};
const ok = (label, cond, detail = '') => report(Boolean(cond), label, detail);
const near = (label, actual, expected, eps = EPS) => report(Math.abs(actual - expected) <= eps, label, `ожидалось ${expected}, получено ${actual}`);
const info = (label, detail) => console.log(`  ..  ${label}  [${detail}]`);
const section = (name) => console.log(`\n== ${name} ==`);

// ── фикстуры ──────────────────────────────────────────────────────────────
const ITEMS = STUB_RAID.spawns.filter((sp) => sp.kind === 'item');
const SPAWN0 = { x: 1.5, y: 1.5, angle: 0 };
const raid = (spawns = ITEMS, playerSpawn = SPAWN0) => ({ ...STUB_RAID, spawns, playerSpawns: [playerSpawn] });
/** Коридор в одну клетку: 8×3, свободна только строка y = 1 (x = 1..6). Точка эвакуации — в нём же, на востоке. */
const WALL = STUB_MAP.cells[0];
const corridor = (spawns = [], playerSpawn = SPAWN0) => ({
  map: { width: 8, height: 3, cells: [WALL,WALL,WALL,WALL,WALL,WALL,WALL,WALL, WALL,0,0,0,0,0,0,WALL, WALL,WALL,WALL,WALL,WALL,WALL,WALL,WALL] },
  doors: [], spawns, playerSpawns: [playerSpawn], evacPos: { x: 6.5, y: 1.5 }, passTiers: {}, secrets: [],
});
const raider = (x, y, angle = Math.PI) => ({ kind: 'raider', x, y, angle });
const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };
/** Аптечка с полезной нагрузкой: у предметов фикстуры STUB_RAID itemId нет (сцена). */
const MEDKIT = { kind: 'item', x: 9.5, y: 1.5, spriteKey: 'item:medkit', itemId: 'medkit' };
const step = (s, n, cmds) => { for (let i = 0; i < n; i++) stepSim(s, cmds ? (cmds(s) ?? []) : []); };
/** Дойти до тика `tick` (s.tick — число обработанных тиков). */
const stepTo = (s, tick, cmds) => step(s, tick - s.tick, cmds);
/** SpecialCmd на текущем тике; возвращает тик команды. */
const special = (s) => { const t = s.tick; stepSim(s, [{ kind: 'special' }]); return t; };
const events = (s, kind) => snapshotOf(s).events.filter((e) => e.kind === kind);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const fieldsOf = (s) => s.entities.filter((e) => e.kind === 'field' && !e.removed);

/** Прогон с журналом снапшотов: детерминизм — побайтно тот же журнал. */
function runLog(seed, classId, rd, script, ticks) {
  const s = createSimState(seed, rd, classId);
  const log = [JSON.stringify(snapshotOf(s))];
  for (let t = 0; t < ticks && s.outcome === undefined; t++) {
    stepSim(s, script(t, s) ?? []);
    log.push(JSON.stringify(snapshotOf(s)));
  }
  return { log, s };
}

// ═══════════════════════════════════════════════════════════════════════════
section('1. Старт Рейда: статы и ресурс класса — CLASSES (data/stats.ts)');
for (const [id, c] of Object.entries(C.CLASSES)) {
  const s = createSimState(REID, raid(), id);
  const p = s.players[0];
  const sn0 = snapshotOf(s);
  const snap = sn0.players[sn0.leadPlayerId]; // Отряд из одного: Ведущий — место 0 (ADR-0007 п. 4)
  ok(`${id}: HP ${c.maxHp}, Броня ${c.armorPct} %, скорость ${c.speedPerSec}, ресурс ${c.resourceStart}/${c.resourceMax} (${c.resource}) — в состоянии и в снапшоте`,
    p.hp === c.maxHp && p.maxHp === c.maxHp && p.armorPct === c.armorPct && p.speedPerSec === c.speedPerSec
    && p.resource === c.resourceStart && p.resourceMax === c.resourceMax && snap.resource === c.resourceStart && snap.resourceMax === c.resourceMax
    && snap.hp === c.maxHp && snap.maxHp === c.maxHp && snap.classId === id,
    `hp ${p.hp}/${p.maxHp}, броня ${p.armorPct}, скорость ${p.speedPerSec}, ресурс ${snap.resource}/${snap.resourceMax}`);
}
{
  const s = createSimState(REID, raid());
  ok('без класса (\'\'): 100 HP, без Брони, базовая скорость PLAYER.moveSpeedPerSec, ресурс 0/0 — фикстуры смоуков не изменились',
    s.players[0].hp === 100 && s.players[0].armorPct === 0 && s.players[0].speedPerSec === C.PLAYER.moveSpeedPerSec && s.players[0].resource === 0 && s.players[0].resourceMax === 0);
}

// ═══════════════════════════════════════════════════════════════════════════
section('2. Воин Ордена — Щит Сил (И-4)');
{
  const D = C.SHIELD_OF_POWER.regenDelayTicks;
  const I = C.SHIELD_OF_POWER.regenIntervalTicks;
  const s = createSimState(REID, raid(), 'warrior');
  const hp0 = s.players[0].hp;
  damagePlayer(s, s.players[0], 18, true, 6.5, 1.5, true); // тик 0
  near('психический удар 18: Щит 50 → 32 (Броню пропускает, Щит поглощает первым), HP не тронуты', s.players[0].resource, 32);
  near('HP после удара в Щит', s.players[0].hp, hp0);
  const hit1 = events(s, 'playerHit').at(-1);
  ok('playerHit вышел: удар дошёл до оперативника, damage = урон после Брони/Ауры (18)', hit1?.damage === 18 && hit1?.tick === 1, JSON.stringify(hit1));
  damagePlayer(s, s.players[0], 10, false, 6.5, 1.5, false); // тик 0
  near('пуля 10: Броня 30 % → 7, Щит 32 → 25', s.players[0].resource, 25);
  stepTo(s, D);
  ok(`регенерации нет ${D} тиков после удара (тики 0..${D - 1})`, s.players[0].resource === 25 && s.tick === D, `${s.players[0].resource} на тике ${s.tick}`);
  stepTo(s, D + 1);
  near(`первая единица Щита — на тике ${D} (2,0 с после удара)`, s.players[0].resource, 26);
  stepTo(s, D + I);
  near('между шагами регенерации Щит стоит', s.players[0].resource, 26);
  stepTo(s, D + I + 1);
  near(`вторая единица — на тике ${D + I}`, s.players[0].resource, 27);
  const t1 = s.tick + 5; // новый удар на тике D+I+6
  stepTo(s, t1);
  damagePlayer(s, s.players[0], 3, true, 6.5, 1.5, true);
  near('удар 3: Щит 27 → 24', s.players[0].resource, 24);
  stepTo(s, t1 + D);
  ok('после нового удара отсчёт начинается заново: регенерации нет', s.players[0].resource === 24 && s.tick === t1 + D, `${s.players[0].resource} на тике ${s.tick}`);
  stepTo(s, t1 + D + 1);
  near('…и первая единица — снова ровно через 2 с', s.players[0].resource, 25);
  s.players[0].resource = s.players[0].resourceMax - 1;
  s.players[0].abilities.shieldRegenTick = s.tick;
  step(s, I * 4);
  near('полный Щит не растёт выше максимума', s.players[0].resource, C.CLASSES.warrior.resourceMax);
  s.players[0].resource = 5;
  const lost = damagePlayer(s, s.players[0], 18, true, 6.5, 1.5, true);
  ok('Щит 5 против удара 18: Щит 0, HP −13; damagePlayer возвращает потерю HP', s.players[0].resource === 0 && s.players[0].hp === hp0 - 13 && lost === 13, `щит ${s.players[0].resource}, hp ${s.players[0].hp}, потеря ${lost}`);
}
{
  // Модель game-designer (balance-smoke, И-4): Кукловод бьёт каждые 192 тика с тика 48, регенерация — до удара того же тика.
  const s = createSimState(REID, raid(), 'warrior');
  const B = C.ENEMIES.puppeteer.ranged;
  const cycle = B.windupTicks + B.recoveryTicks;
  let deathTick = -1;
  for (let t = 0; t < 6000 && deathTick < 0; t++) {
    // Регенерация тика t — шаг способностей ДО удара.
    m.abilities.stepAbilities(s);
    if (t >= B.windupTicks && (t - B.windupTicks) % cycle === 0) {
      damagePlayer(s, s.players[0], B.damage, true, 6.5, 1.5, true);
      if (s.players[0].hp === 0) deathTick = t;
    }
    s.tick = t + 1;
  }
  ok('под одними ударами Кукловода Воин Ордена держит 87,2 с — как в модели И-4 (5 232 тика)', deathTick === 5232, `гибель на тике ${deathTick} = ${(deathTick / 60).toFixed(1)} с`);
}

// ═══════════════════════════════════════════════════════════════════════════
section('3. Штурмовик — Заряд Адреналина (И-5, И-5b)');
{
  // Семь ближних постов в 2,5 кл от оперативника (1,5; 1,5), не ближе 0,6 друг к
  // другу и к Точке эвакуации (2,5; 1,5): тело врага 0,3 ([К] В-16, SUMWOLF-90).
  // a — ровно в 2,0 кл (к югу), b — ровно в 2,5 кл (к востоку).
  const s = createSimState(REID, raid([...ITEMS,
    raider(1.5, 3.5), raider(4.0, 1.5), raider(2.5, 2.5), raider(3.5, 2.5), raider(2.0, 1.9), raider(1.5, 2.5), raider(2.5, 3.5),
    raider(12.5, 2.5)]), 'assault');
  const at = (x, y) => s.entities.find((e) => e.kind === 'raider' && e.x === x && e.y === y);
  // Ссылки берутся до первого шага: живые рейдеры ходят уже с первого тика.
  const far = at(12.5, 2.5); const a = at(1.5, 3.5); const b = at(4.0, 1.5);
  const rest = s.entities.filter((e) => e.kind === 'raider' && e !== far && e !== a && e !== b);
  killEnemy(s, s.players[0], far, 'damage');
  ok('килл дальше 2,5 кл — Заряда нет', s.players[0].resource === 0, `${s.players[0].resource}`);
  killEnemy(s, s.players[0], a, 'damage');
  near('килл в 2,0 кл → +1 Заряд', s.players[0].resource, 1);
  killEnemy(s, s.players[0], b, 'damage');
  near('килл ровно в 2,5 кл (5 м, ст. 14) → +1 Заряд', s.players[0].resource, 2);
  special(s);
  ok('SpecialCmd с 2 Зарядами (< ADRENALINE.cost = 3): не применён, Заряды целы', s.players[0].resource === 2 && s.players[0].abilities.adrenalineUntilTick === 0, `${s.players[0].resource}`);
  for (const e of rest) killEnemy(s, s.players[0], e, 'damage');
  near('семь ближних киллов: максимум 6 (CLASSES.assault.resourceMax)', s.players[0].resource, 6);
  const T = special(s);
  const until = s.players[0].abilities.adrenalineUntilTick;
  ok('3 Заряда → всплеск: ресурс 6 → 3, длительность ADRENALINE.durationTicks (4 с)', s.players[0].resource === 3 && until === T + C.ADRENALINE.durationTicks, `${s.players[0].resource}, тики ${T}..${until - 1}`);
  // Один тик хода с намерением вперёд и один с остановкой: намерение — уровень.
  const speedTick = () => {
    const x0 = s.players[0].x;
    step(s, 1, () => [{ kind: 'move', dir: 1 }]);
    const v = (s.players[0].x - x0) * 60;
    step(s, 1, () => [{ kind: 'move', dir: 0 }]);
    return v;
  };
  near('скорость на всплеске: 3,3 × 4/3 = 4,4 кл/с', speedTick(), 4.4, 1e-9);
  stepTo(s, until - 2);
  near('всплеск не спадает к концу: тот же темп', speedTick(), 4.4, 1e-9);
  ok(`граница: тик ${until - 1} — ещё всплеск, тик ${until} — уже нет`, s.tick === until && m.abilities.adrenalineBurstActive(s.players[0], until - 1) === true && m.abilities.adrenalineBurstActive(s.players[0], until) === false);
  near('первый тик после всплеска — обычная скорость 3,3', speedTick(), 3.3, 1e-9);
  // Темп стволов: И-5b.
  const judge = s.players[0].arsenal.weapons.find((w) => w.weaponId === 'judge');
  const cd = C.WEAPONS.judge.cooldownTicks;
  const rate = C.COMBAT.adrenalineRateDen / C.COMBAT.adrenalineRateNum; // 3/4
  const burstCd = Math.max(2, Math.round(cd * rate));
  const shotBetween = (from, to) => events(s, 'playerShot').some((e) => e.tick > from && e.tick <= to);
  const shotThisTick = () => events(s, 'playerShot').some((e) => e.tick === s.tick);
  const tA = s.tick;
  step(s, 1, () => [{ kind: 'fire' }]);
  near('без всплеска: интервал «Судьи» 24', judge.cooldownUntil - tA, cd);
  step(s, cd - 1, () => [{ kind: 'fire' }]);
  ok('без всплеска: 23 тика курок щёлкает вхолостую', !shotBetween(tA + 1, s.tick));
  step(s, 1, () => [{ kind: 'fire' }]);
  ok('…на 24-м — выстрел', shotThisTick());
  step(s, cd); // прежняя пауза истекла: дальше меряем только темп всплеска
  const T2 = special(s);
  ok('второй всплеск за Рейд: 6 зарядов = 2 всплеска (И-5)', s.players[0].resource === 0 && s.players[0].abilities.adrenalineUntilTick === T2 + C.ADRENALINE.durationTicks);
  const tB = s.tick;
  step(s, 1, () => [{ kind: 'fire' }]);
  near('на всплеске интервал «Судьи» 24 → 18 (round(cd · 3/4))', judge.cooldownUntil - tB, burstCd);
  step(s, burstCd - 1, () => [{ kind: 'fire' }]);
  ok('на всплеске: 17 тиков без выстрела', !shotBetween(tB + 1, s.tick));
  step(s, 1, () => [{ kind: 'fire' }]);
  ok('…на 18-м — выстрел', shotThisTick());
  ok('И-5b: интервал каждого ствола на всплеске короче (формула sim = round(cd · 3/4), мин. 2)',
    Object.entries(C.WEAPONS).every(([, w]) => Math.max(2, Math.round(w.cooldownTicks * rate)) < w.cooldownTicks),
    Object.entries(C.WEAPONS).map(([w, b]) => `${w} ${b.cooldownTicks}→${Math.max(2, Math.round(b.cooldownTicks * rate))}`).join(', '));
}
{
  // SpecialCmd во время всплеска: заряды не тратятся, всплеск не копится.
  const s = createSimState(REID, raid([raider(3.5, 1.5), raider(2.5, 2.5), raider(3.5, 2.5)]), 'assault');
  for (const e of s.entities.filter((q) => q.kind === 'raider')) killEnemy(s, s.players[0], e, 'damage');
  const T = special(s);
  const until = s.players[0].abilities.adrenalineUntilTick;
  s.players[0].resource = 6;
  step(s, 100);
  special(s);
  ok('SpecialCmd во время всплеска: новый не начинается, Заряды не тратятся', s.players[0].abilities.adrenalineUntilTick === until && s.players[0].resource === 6, `${s.players[0].resource}, до тика ${until}`);
  ok('длительность всегда ADRENALINE.durationTicks', until === T + C.ADRENALINE.durationTicks);
}
{
  const s = createSimState(REID, raid([raider(3.5, 1.5)]), 'scout');
  killEnemy(s, s.players[0], s.entities.find((e) => e.kind === 'raider'), 'damage');
  ok('килл в упор не Штурмовиком: ресурс 0/0', s.players[0].resource === 0 && s.players[0].resourceMax === 0);
}

// ═══════════════════════════════════════════════════════════════════════════
section('4. Разведчик — скорость и маскировка (И-10); SpecialCmd — no-op');
{
  const s = createSimState(REID, raid(), 'scout');
  const x0 = s.players[0].x;
  step(s, 60, () => [{ kind: 'move', dir: 1 }]);
  near('скорость Разведчика 3,6 кл/с (быстрее куклы 3,3)', s.players[0].x - x0, 3.6, 1e-9);
  const w = createSimState(REID, raid(), 'warrior');
  const x1 = w.players[0].x;
  step(w, 60, () => [{ kind: 'move', dir: 1 }]);
  near('Воин Ордена — 2,7 кл/с: скорость больше не одна на всех', w.players[0].x - x1, 2.7, 1e-9);
  const sees = (classId, ex) => {
    const q = createSimState(REID, raid([raider(ex, 4.5)], { x: 4.5, y: 4.5, angle: 0 }), classId);
    step(q, 1);
    return q.entities.find((e) => e.kind === 'raider').alerted;
  };
  ok('с 8 кл (зрение 12): Воина Ордена замечают, Разведчика — нет (6 кл)', sees('warrior', 12.5) === true && sees('scout', 12.5) === false);
  ok('с 6 кл Разведчика замечают (ровно половина дальности)', sees('scout', 10.5) === true);
  const wave = (classId) => {
    const q = createSimState(REID, raid([
      { kind: 'puppet', x: 11.5, y: 4.5, wave: 'wave-1' },
      { kind: 'puppeteer', x: 12.5, y: 10.5 },
    ], { x: 4.5, y: 4.5, angle: 0 }), classId);
    step(q, 3);
    return q.wavesOrdered.has('wave-1');
  };
  ok('волна кукол включается глазами куклы: с 7 кл Воину Ордена — да, Разведчику (куклы видят его с 4 кл) — позже', wave('warrior') === true && wave('scout') === false);
  const a = runLog(REID, 'scout', raid(), (t) => (t % 97 === 3 ? [{ kind: 'special' }] : []), 300);
  const b = runLog(REID, 'scout', raid(), () => [], 300);
  ok('SpecialCmd Разведчика — no-op (SUMWOLF-6-followup): побайтно совпадает с прогоном без команды', sha(a.log.join('\n')) === sha(b.log.join('\n')));
}

// ═══════════════════════════════════════════════════════════════════════════
section('5. Инженер — Силовое поле (И-8, A-5)');
{
  const s = createSimState(REID, corridor(), 'engineer');
  const lastId = Math.max(...s.entities.map((e) => e.id));
  special(s);
  const f = fieldsOf(s)[0];
  ok('SpecialCmd: поле в клетке перед оперативником (placeCells = 1), ресурс 3 → 2', f !== undefined && f.x === 2.5 && f.y === 1.5 && s.players[0].resource === 2, f ? `${f.x};${f.y}` : 'нет');
  ok(`id поля — следующий за последней сущностью данных (#${lastId}), в конце списка`, f?.id === lastId + 1 && s.entities.at(-1) === f && s.nextEntityId === lastId + 2);
  ok('поле — не тело (solid = false, вне solids), без ИИ, не враг', f?.solid === false && f?.ai === null && f?.enemy === null && !s.solids.includes(f));
  const snap = snapshotOf(s);
  const fs = snap.entities.find((e) => e.kind === 'field');
  ok('снапшот поля: kind field, центр клетки, угол 0, ключ вида, anim idle, dead = false, без hp/alerted/puppetState',
    fs !== undefined && fs.x === 2.5 && fs.y === 1.5 && fs.angle === 0 && fs.spriteKey === 'field' && fs.anim === 'idle' && fs.dead === false
    && fs.animPhase >= 0 && fs.animPhase < 1 && !('hp' in fs) && !('maxHp' in fs) && !('alerted' in fs) && !('puppetState' in fs), JSON.stringify(fs));
  ok('id в снапшоте — целые, строго по возрастанию', snap.entities.every((e, i, arr) => Number.isInteger(e.id) && (i === 0 || e.id > arr[i - 1].id)));
  info('ключ спрайта «field» в словаре src/assets (объявляет visuals)', m.assets.createSpriteTable().has('field') ? 'есть' : 'НЕТ — кадр уйдёт заглушкой-ошибкой (хвост visuals)');
  ok('врагу клетка непроходима (SimState.blockers), оперативнику — нет (doors)', s.blockers.hasField(2, 1) && s.blockers.blocks(2, 1) && !s.doors.blocks(2, 1));
  step(s, 20, () => [{ kind: 'move', dir: 1 }]);
  ok('оперативник проходит сквозь поле: встал в его клетке', Math.floor(s.players[0].x) === 2 && s.players[0].x > 2.3, `x = ${s.players[0].x.toFixed(3)}`);
  s.players[0].x = 1.5; s.players[0].y = 1.5;
  ok('поле между врагом и оперативником закрывает взгляд', s.lineOfSightToTarget(s.players[0], 5.5, 1.5) === false);
  s.players[0].x = 2.5;
  ok('оперативник в самой клетке поля — виден: взгляд не закрыт', s.lineOfSightToTarget(s.players[0], 5.5, 1.5) === true);
  s.players[0].x = 1.5;
  ok('свой взгляд и выстрелы — doors: поле прозрачно', m.rays.lineClear(s.map, s.doors, 1.5, 1.5, 5.5, 1.5) === true && m.rays.rayDistance(s.map, s.doors, 1.5, 1.5, 1, 0, 10) === 5.5);
  ok('врагу луч обрывается о поле как о стене: rayDistance = 0,5, клетка препятствия — (2, 1)',
    m.rays.rayDistance(s.map, s.blockers, 1.5, 1.5, 1, 0, 10) === 0.5 && JSON.stringify(m.rays.rayHitCell(s.map, s.blockers, 5.5, 1.5, -1, 0, 10)) === JSON.stringify({ dist: 2.5, cx: 2, cy: 1 }));
  // Поглощение атак — точка урона combat.ts.
  const hp0 = s.players[0].hp;
  const hitTick = s.tick + 1; // удары на этом тике видны снапшотом следующего
  for (let i = 1; i < C.ENGINEER_DEVICE.absorbMax; i++) s.hitPlayer(s.players[0], 7, false, 5.5, 1.5, false);
  ok(`${C.ENGINEER_DEVICE.absorbMax - 1} атак в поле: поле живо, запас 1, HP без изменений, playerHit нет`, fieldsOf(s).length === 1 && f.field.absorbLeft === 1 && s.players[0].hp === hp0 && events(s, 'playerHit').length === 0, `запас ${f.field?.absorbLeft}`);
  // SUMWOLF-81: событие fieldHit — одна поглощённая атака, одно событие; позиция — центр клетки поля.
  const hits5 = events(s, 'fieldHit');
  ok(`${C.ENGINEER_DEVICE.absorbMax - 1} атак в поле — столько же событий fieldHit: entityId поля, позиция (2,5; 1,5), без playerId, видны с тика T+1, seq строго растёт`,
    hits5.length === C.ENGINEER_DEVICE.absorbMax - 1 && hits5.every((e, i, arr) => e.entityId === f.id && e.x === 2.5 && e.y === 1.5 && e.tick === hitTick && !('playerId' in e) && (i === 0 || e.seq > arr[i - 1].seq)),
    hits5.map((e) => `${e.tick}:${e.seq}`).join(' '));
  ok('распада ещё нет: поле живо', events(s, 'fieldDecay').length === 0);
  s.hitPlayer(s.players[0], 18, true, 5.5, 1.5, true);
  ok('шестая (психический удар Кукловода) исчерпывает поле: снято с карты, тот же тик', fieldsOf(s).length === 0 && f.removed === true && s.players[0].hp === hp0 && !s.blockers.hasField(2, 1));
  const lastHit = events(s, 'fieldHit').at(-1);
  const decay = events(s, 'fieldDecay');
  ok('исчерпавший удар: fieldHit вышел и в том же тике за ним — fieldDecay (cause exhausted, тот же entityId и позиция), порядок в журнале детерминирован',
    events(s, 'fieldHit').length === C.ENGINEER_DEVICE.absorbMax && decay.length === 1 && decay[0].cause === 'exhausted' && decay[0].entityId === f.id && decay[0].x === 2.5 && decay[0].y === 1.5 && decay[0].tick === hitTick && decay[0].seq === lastHit.seq + 1,
    `fieldHit seq ${lastHit?.seq} → fieldDecay seq ${decay[0]?.seq}, cause ${decay[0]?.cause}`);
  ok('снятого поля в снапшоте нет, dead = true не бывает', !snapshotOf(s).entities.some((e) => e.kind === 'field'));
  const lost = damagePlayer(s, s.players[0], 7, false, 5.5, 1.5, false);
  ok('без поля та же пуля 7 доходит: Броня 20 % → 5', lost === 5 && s.players[0].hp === hp0 - 5, `потеря ${lost}`);
  special(s);
  s.players[0].x = 2.5;
  s.hitPlayer(s.players[0], 10, false, 0.8, 1.5, false);
  ok('удар в упор по оперативнику В поле поглощён (ближний бой через грань поля); ресурс 2 → 1', s.players[0].hp === hp0 - 5 && fieldsOf(s)[0]?.field.absorbLeft === C.ENGINEER_DEVICE.absorbMax - 1 && s.players[0].resource === 1);
}
{
  // Стрельба врага по оперативнику в поле: каждая атака — минус заряд.
  const s = createSimState(REID, corridor([raider(5.5, 1.5)]), 'engineer');
  special(s);
  step(s, 22, () => [{ kind: 'move', dir: 1 }]);
  step(s, 1, () => [{ kind: 'move', dir: 0 }]);
  const f = fieldsOf(s)[0];
  const e = s.entities.find((q) => q.kind === 'raider');
  ok('оперативник вошёл в клетку поля: рейдер его видит', Math.floor(s.players[0].x) === 2 && s.lineOfSightToTarget(s.players[0], e.x, e.y) && e.alerted, `x = ${s.players[0].x.toFixed(3)}`);
  const hp0 = s.players[0].hp;
  let firstHitTick = -1;
  let removedTick = -1;
  let hpBeforeRemoval = hp0;
  for (let t = 0; t < 1500 && removedTick < 0; t++) {
    stepSim(s, []);
    if (firstHitTick < 0 && f.field.absorbLeft < C.ENGINEER_DEVICE.absorbMax) firstHitTick = s.tick - 1;
    if (f.removed) { removedTick = s.tick - 1; hpBeforeRemoval = s.players[0].hp; }
    else if (s.players[0].hp !== hp0) break;
  }
  const R_ = C.ENEMIES.raider;
  ok('первая атака врага поглощена: заряд 6 → 5, HP целы, playerHit нет', firstHitTick > 0 && f.field.absorbLeft === 0 && hpBeforeRemoval === hp0, `первая на тике ${firstHitTick} (реакция ${R_.reactionTicks} + замах ${R_.ranged.windupTicks} = ${R_.reactionTicks + R_.ranged.windupTicks})`);
  ok('пока поле стоит, ни одна атака до HP не доходит', hpBeforeRemoval === hp0);
  ok('шестая атака исчерпывает поле: оно снято', removedTick > firstHitTick, `снято на тике ${removedTick}, спустя ${(removedTick - firstHitTick)} тиков после первой атаки`);
  // SUMWOLF-81: луч врага, оборванный о клетку поля (ai.ts absorbByFieldCell), — тоже fieldHit.
  const shotDecay = events(s, 'fieldDecay')[0];
  ok('стрельба врага по полю: последнее поглощение — fieldHit, за ним fieldDecay (exhausted) в тике снятия; ударов по оперативнику нет',
    shotDecay?.cause === 'exhausted' && shotDecay.tick === removedTick + 1 && events(s, 'fieldHit').some((e) => e.tick === removedTick + 1 && e.seq === shotDecay.seq - 1) && events(s, 'playerHit').length === 0,
    `fieldDecay тик ${shotDecay?.tick} = снято ${removedTick} + 1`);
  step(s, 400);
  ok('без поля рейдер попадает: HP падает', s.players[0].hp < hp0, `HP ${s.players[0].hp}`);
}
{
  // Кукловод без зрительного контакта не бьёт (ст. 1699).
  const s = createSimState(REID, corridor([{ kind: 'puppeteer', x: 5.5, y: 1.5 }]), 'engineer');
  special(s);
  const f = fieldsOf(s)[0];
  step(s, 400);
  ok('Кукловод за полем: взгляда нет, замаха нет, ударов нет, заряд поля цел', !s.lineOfSightToTarget(s.players[0], 5.5, 1.5) && s.boss.ai.attack === null && s.players[0].hp === s.players[0].maxHp && f.field.absorbLeft === C.ENGINEER_DEVICE.absorbMax);
}
{
  // Настигающий враг упирается в поле, если обхода нет (коридор в одну клетку).
  const s = createSimState(REID, corridor([raider(5.5, 1.5)]), 'engineer');
  special(s);
  const f = fieldsOf(s)[0];
  const e = s.entities.find((q) => q.kind === 'raider');
  e.ai.knowsPlayer = true; e.ai.knownX = s.players[0].x; e.ai.knownY = s.players[0].y; e.ai.mode = 'chase'; e.ai.alertTick = s.tick - 1000;
  let minX = Infinity;
  for (let t = 0; t < 300; t++) { stepSim(s, []); minX = Math.min(minX, e.x); }
  ok('настигающий враг упирается в поле: к его грани ближе 0,2 кл не подходит', minX >= 3.2 - EPS && e.x >= 3.2 - EPS, `мин. x = ${minX.toFixed(4)}`);
  ok('он не входит в клетку поля и не бьёт через неё: взгляда нет, замаха нет, HP целы, заряд цел',
    e.x >= 3.2 - EPS && !s.lineOfSightToTarget(s.players[0], e.x, e.y) && e.ai.attack === null && s.players[0].hp === s.players[0].maxHp && f.field.absorbLeft === C.ENGINEER_DEVICE.absorbMax);
  const expire = f.field.expireTick;
  stepTo(s, expire);
  ok('за тик до срока поле ещё стоит', fieldsOf(s).length === 1);
  step(s, 1);
  ok('ровно через ENGINEER_DEVICE.durationTicks (20 с) поле снято с карты', fieldsOf(s).length === 0 && s.tick === expire + 1);
  // SUMWOLF-81: истёкшее поле — fieldDecay (cause expired) в тик снятия, без fieldHit (атак не было).
  const expired = events(s, 'fieldDecay');
  ok('истёкшее поле: одно fieldDecay с cause expired, entityId и позиция поля, видно с тика снятия; fieldHit нет — атак не было',
    expired.length === 1 && expired[0].cause === 'expired' && expired[0].entityId === f.id && expired[0].x === 2.5 && expired[0].y === 1.5 && expired[0].tick === expire + 1 && s.tick === expire + 1 && events(s, 'fieldHit').length === 0,
    `тик ${expired[0]?.tick} = expire + 1, cause ${expired[0]?.cause}`);
}
{
  // «Не к месту»: ресурс не тратится.
  const s = createSimState(REID, corridor(), 'engineer');
  s.players[0].angle = Math.PI;
  special(s);
  ok('впереди стена — поле не ставится, ресурс цел (3)', fieldsOf(s).length === 0 && s.players[0].resource === 3);
  s.players[0].angle = 0;
  special(s);
  special(s);
  ok('второе поле в ту же клетку не ставляется, ресурс 2 (одно списание)', fieldsOf(s).length === 1 && s.players[0].resource === 2);
  const t = createSimState(REID, corridor([raider(2.5, 1.5)]), 'engineer');
  special(t);
  ok('в клетке стоит живой враг — поле не ставится (оно возникло бы в теле), ресурс цел', fieldsOf(t).length === 0 && t.players[0].resource === 3);
  // SUMWOLF-94: радиус — фактический тело врага (ENEMY_BODY_RADIUS 0,3), не BODY_RADIUS 0,2.
  // Рейдер восточнее клетки поля (2, 1): центр в `d` от её грани x = 3 — тело 0,3 задевает клетку при d < 0,3.
  const R_BODY = C.ENEMY_BODY_RADIUS;
  const beside = (d) => createSimState(REID, corridor([raider(3 + d, 1.5)]), 'engineer');
  const q1 = beside(0.25);
  special(q1);
  ok(`враг в 0,25 кл от клетки поля (тело ${R_BODY} задевает её; прежний порог BODY_RADIUS 0,2 — нет): поле не ставится, враг не заперт, ресурс цел`,
    fieldsOf(q1).length === 0 && q1.players[0].resource === 3, `полей ${fieldsOf(q1).length}, ресурс ${q1.players[0].resource}`);
  const q2 = beside(0.2);
  special(q2);
  ok('враг ровно в 0,2 кл от клетки (граница прежней проверки — было «можно»): поле не ставится', fieldsOf(q2).length === 0 && q2.players[0].resource === 3);
  const q3 = beside(0.35);
  special(q3);
  ok(`враг в 0,35 кл от клетки (за телом ${R_BODY}): поле ставится, ресурс 3 → 2`, fieldsOf(q3).length === 1 && q3.players[0].resource === 2);
  const q4 = beside(0.5);
  special(q4);
  ok('враг в 0,5 кл от клетки: поле ставится как прежде', fieldsOf(q4).length === 1 && q4.players[0].resource === 2);
  const n = createSimState(REID, raid(), 'engineer');
  n.players[0].resource = 0;
  special(n);
  ok('без устройств SpecialCmd не к месту', fieldsOf(n).length === 0 && n.players[0].resource === 0);
  const d = createSimState(REID, raid([], { x: 1.25, y: 1.25, angle: Math.PI / 4 }), 'engineer');
  special(d);
  const fd = fieldsOf(d)[0];
  ok('взгляд наискось из края клетки: «перед» — не клетка под ногами, а первая клетка луча за кромкой', fd !== undefined && fd.x === 2.5 && fd.y === 2.5, fd ? `${fd.x};${fd.y}` : 'нет');
}
{
  // Обход: если путь есть — враг обходит поле, а не упирается.
  const s = createSimState(REID, raid([raider(6.5, 1.5)], { x: 1.5, y: 1.5, angle: 0 }), 'engineer');
  special(s);
  const e = s.entities.find((q) => q.kind === 'raider');
  damageEnemy(s, s.players[0], e, 1, NO_HIT);
  ok('раненый враг знает позицию оперативника и в погоне, но поля не видит', e.ai.mode === 'chase' && s.lineOfSightToTarget(s.players[0], e.x, e.y) === false);
  let reached = -1;
  for (let t = 0; t < 900 && reached < 0; t++) {
    stepSim(s, []);
    if (Math.hypot(e.x - s.players[0].x, e.y - s.players[0].y) <= 1.3) reached = s.tick;
  }
  ok('путь вокруг поля есть (строка южнее) — враг обошёл и дошёл до оперативника', reached > 0, reached > 0 ? `через ${reached} тиков = ${(reached / 60).toFixed(1)} с` : 'не дошёл');
  ok('поле при этом цело: движение врага заряд не тратит', fieldsOf(s).length === 1 && fieldsOf(s)[0].field.absorbLeft === C.ENGINEER_DEVICE.absorbMax);
}

// ═══════════════════════════════════════════════════════════════════════════
section('6. Храмовник — Аура (И-6)');
{
  const D = C.AURA.drainIntervalTicks;
  const R = C.AURA.regenIntervalTicks;
  const MAX = C.CLASSES.templar.resourceMax;
  const s = createSimState(REID, corridor(), 'templar');
  const T = special(s);
  ok(`SpecialCmd: Аура включена, первый расход — на тике T + ${D}`, s.players[0].abilities.auraActive && s.players[0].resource === MAX && s.players[0].abilities.auraTick === T + D);
  ok('Аура без Брони: урон 10 → 7 (damageTakenPct 70)', damagePlayer(s, s.players[0], 10, false, 5.5, 1.5, false) === 7 && s.players[0].hp === 93);
  ok('психический удар Кукловода 18 → 9 (bossAttackDamageTakenPct 50)', damagePlayer(s, s.players[0], 18, true, 5.5, 1.5, true) === 9 && s.players[0].hp === 84);
  ok('малый урон Аура не гасит в ноль: 1 → 1', damagePlayer(s, s.players[0], 1, false, 5.5, 1.5, false) === 1 && s.players[0].hp === 83);
  stepTo(s, T + D);
  near('расхода до drainIntervalTicks нет', s.players[0].resource, MAX);
  stepTo(s, T + D + 1);
  near('первая единица — на тике T + drainIntervalTicks', s.players[0].resource, MAX - 1);
  stepTo(s, T + D * MAX);
  ok('за тик до конца ещё активна и на исходе', s.players[0].abilities.auraActive && s.players[0].resource === 1 && s.tick === T + D * MAX, `${s.players[0].resource}`);
  stepTo(s, T + D * MAX + 1);
  ok(`${MAX} единиц за ${D * MAX} тиков (20 с): Аура истощена и выключилась; восстановление — через regenIntervalTicks`,
    !s.players[0].abilities.auraActive && s.players[0].resource === 0 && s.players[0].abilities.auraTick === T + D * MAX + R, `ресурс ${s.players[0].resource}, auraTick ${s.players[0].abilities.auraTick}`);
  special(s);
  ok('SpecialCmd при пустой Ауре — не к месту', !s.players[0].abilities.auraActive && s.players[0].resource === 0);
  stepTo(s, T + D * MAX + R + 1);
  near('восстановление в покое: +1 за regenIntervalTicks', s.players[0].resource, 1);
  stepTo(s, T + D * MAX + R * MAX + 1);
  ok(`полная шкала — за ${R * MAX} тиков (25 с) после истощения, дальше не растёт`, s.players[0].resource === MAX, `${s.players[0].resource} на тике ${s.tick}`);
  special(s);
  stepTo(s, s.tick + D * 10);
  near('вторая Аура: минус 10 единиц за 10 шагов', s.players[0].resource, MAX - 10);
  const t2 = special(s);
  ok('SpecialCmd выключает Ауру досрочно: остаток сохранён, восстановление — через regenIntervalTicks', !s.players[0].abilities.auraActive && s.players[0].resource === MAX - 10 && s.players[0].abilities.auraTick === t2 + R);
  ok('без Ауры урон полный: 10 → 10', damagePlayer(s, s.players[0], 10, false, 5.5, 1.5, false) === 10 && s.players[0].hp === 73);
}
{
  // Аура замедляет врагов в радиусе и тянет их замах.
  const eOf = (s) => s.entities.find((q) => q.kind === 'raider');
  const windup = (ex, active) => {
    const s = createSimState(REID, corridor([raider(ex, 1.5)]), 'templar');
    if (active) special(s);
    const e = eOf(s);
    e.speed = 0; // тестовая постановка: рейдер стоит на точной дистанции
    step(s, C.ENEMIES.raider.reactionTicks + 1);
    return e.ai.attack !== null ? e.ai.attack.nextShotTick - e.ai.attack.startTick : -1;
  };
  const long = Math.round(C.ENEMIES.raider.ranged.windupTicks * C.AURA.enemyWindupPct / 100);
  ok(`враг в 3 кл (радиус ${C.AURA.radiusCells}): замах ${C.ENEMIES.raider.ranged.windupTicks} → ${long} (enemyWindupPct ${C.AURA.enemyWindupPct})`, windup(4.5, true) === long && long === 54);
  ok(`без Ауры тот же замах — ${C.ENEMIES.raider.ranged.windupTicks}`, windup(4.5, false) === C.ENEMIES.raider.ranged.windupTicks);
  ok('на границе радиуса (ровно 4 кл) Аура действует', windup(5.5, true) === long);
  ok('за радиусом (4,4 кл) — нет', windup(5.9, true) === C.ENEMIES.raider.ranged.windupTicks);
  {
    // Замах пересчитывается, пока идёт: вошёл в Ауру — длиннее, вышел — короче.
    const s = createSimState(REID, corridor([raider(4.5, 1.5)]), 'templar');
    const e = eOf(s);
    step(s, C.ENEMIES.raider.reactionTicks + 10);
    const start = e.ai.attack.startTick;
    ok('замах начат без Ауры: конец на старте + 36', e.ai.attack.nextShotTick === start + 36);
    special(s);
    ok('Аура включена посреди замаха: конец — старт + 54, кадр атаки растянут', e.ai.attack.nextShotTick === start + 54 && e.animTicks === long);
    special(s);
    ok('Аура выключена — замах снова 36', e.ai.attack.nextShotTick === start + 36 && e.animTicks === 36);
  }
  {
    // Скорость куклы в Ауре: 3,3 → 1,98 кл/с.
    const s = createSimState(REID, corridor([{ kind: 'puppet', x: 4.4, y: 1.5, insurance: true }]), 'templar');
    const p = s.entities.find((q) => q.kind === 'puppet');
    const walkStep = () => { for (let i = 0; i < 40; i++) { const x0 = p.x; stepSim(s, []); if (p.anim === 'walk') return x0 - p.x; } return 0; };
    near('без Ауры кукла: 0,055 кл за тик (3,3 кл/с)', walkStep(), 3.3 / 60, 1e-12);
    special(s);
    near('кукла в Ауре: 0,033 кл за тик (3,3 × 60 % = 1,98 кл/с)', walkStep(), (3.3 * C.AURA.enemySpeedPct / 100) / 60, 1e-12);
    special(s);
    near('Аура выключена — снова 0,055', walkStep(), 3.3 / 60, 1e-12);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
section('7. Медик — Инъекторы (И-7, решение О-3)');
{
  const H = C.INJECTORS.heal * C.INJECTORS.healIntervalTicks; // ввод одного инъектора, тиков
  const K = C.INJECTORS.cooldownTicks;
  const s = createSimState(REID, raid([MEDKIT, { kind: 'item', x: 6.5, y: 13.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' }]), 'medic');
  const used = () => C.CLASSES.medic.resourceMax - s.players[0].resource; // окно событий — 60 тиков: считаем по ресурсу
  special(s);
  ok('на полном HP инъектор не тратится', s.players[0].resource === 3 && s.players[0].hp === s.players[0].maxHp && events(s, 'injectorUsed').length === 0);
  s.players[0].hp = 30;
  const T = special(s);
  const ev = events(s, 'injectorUsed').at(-1);
  ok('SpecialCmd: инъектор введён — ресурс 3 → 2, событие injectorUsed (+30) видно с тика T+1', s.players[0].resource === 2 && ev?.heal === 30 && ev?.tick === T + 1 && ev?.playerId === 0, JSON.stringify(ev));
  stepTo(s, T + 1);
  ok('ввод не мгновенный: через тик HP ещё 30', s.players[0].hp === 30);
  stepTo(s, T + 3);
  ok('первая точка — через healIntervalTicks (2 тика): HP 31', s.players[0].hp === 31);
  stepTo(s, T + H + 1);
  ok(`30 HP за 30 × 2 тиков = 1 с: HP 60`, s.players[0].hp === 60 && s.tick === T + H + 1, `HP ${s.players[0].hp}, тик ${s.tick}`);
  stepTo(s, T + K - 1);
  special(s);
  ok('кулдаун: последняя попытка до срока — инъектор не вводится, ресурс цел', s.players[0].resource === 2 && used() === 1);
  const T2 = special(s);
  ok(`ровно через cooldownTicks (20 с) — второй инъектор (тики ${T} → ${T2})`, T2 === T + K && s.players[0].resource === 1 && used() === 2);
  stepTo(s, T2 + H + 1);
  ok('второй ввёл ещё 30: HP 90', s.players[0].hp === 90);
  s.players[0].hp = 80;
  stepTo(s, T2 + K);
  special(s);
  ok('третий при недостаче 10 HP: событие «+10», ресурс 0', events(s, 'injectorUsed').at(-1)?.heal === 10 && s.players[0].resource === 0 && used() === 3, JSON.stringify(events(s, 'injectorUsed').at(-1)));
  stepTo(s, s.tick + H + 1);
  special(s);
  ok('инъекторы кончились (3 за Рейд = 90 HP): SpecialCmd не к месту, HP не выше максимума, ввода нет', s.players[0].resource === 0 && s.players[0].hp === s.players[0].maxHp && used() === 3 && s.players[0].abilities.infuseLeft === 0, `HP ${s.players[0].hp}`);
}
{
  // Аптечка Медика: +40 (PICKUPS.medkit.heal + INJECTORS.medkitBonus).
  const pick = (classId) => {
    const s = createSimState(REID, raid([MEDKIT]), classId);
    s.players[0].x = 9.5; s.players[0].y = 1.5; s.players[0].hp = 20;
    step(s, 1);
    return [s.players[0].hp, events(s, 'medkitPicked').at(-1)?.heal];
  };
  const [mh, me] = pick('medic');
  ok(`Медик: аптечка даёт ${C.PICKUPS.medkit.heal + C.INJECTORS.medkitBonus} (${C.PICKUPS.medkit.heal} + ${C.INJECTORS.medkitBonus})`, mh === 60 && me === 40, `${mh}, ${me}`);
  const [wh, we] = pick('warrior');
  ok(`остальные классы: аптечка ${C.PICKUPS.medkit.heal}`, wh === 45 && we === 25, `${wh}, ${we}`);
}

// ═══════════════════════════════════════════════════════════════════════════
section('8. Оператор и Рейд без класса — SpecialCmd не к месту');
{
  const a = runLog(REID, 'operator', raid(), (t) => (t % 53 === 0 ? [{ kind: 'special' }] : []), 400);
  const b = runLog(REID, 'operator', raid(), () => [], 400);
  ok('Оператор: SpecialCmd (Схемы — команда scheme) побайтно совпадает с прогоном без команды; ресурс 0/200', sha(a.log.join('\n')) === sha(b.log.join('\n')) && a.s.players[0].resourceMax === C.PERSEUS.heatMaxUnits);
  const s = createSimState(REID, raid(), 'operator');
  step(s, 1, () => [{ kind: 'fire' }]);
  ok('Перегрев по-прежнему в resource: выстрел «Болта» несёт heatUnits', s.players[0].resource === C.PERSEUS_SCHEMES.bolt.heatUnits, `${s.players[0].resource}/${s.players[0].resourceMax}`);
}

// ═══════════════════════════════════════════════════════════════════════════
section('9. Детерминизм: тот же сид + те же команды → тот же снапшот (ADR-0002)');
{
  const script = (t) => {
    if (t % 400 === 5) return [{ kind: 'special' }];
    if (t % 400 === 200) return [{ kind: 'move', dir: 1 }, { kind: 'fire' }];
    if (t % 400 < 150) return [{ kind: 'move', dir: t % 2 ? 1 : -1 }, { kind: 'turn', dir: t % 3 ? 1 : -1 }];
    if (t % 400 === 151) return [{ kind: 'trigger', held: true }];
    if (t % 400 === 180) return [{ kind: 'trigger', held: false }];
    return [];
  };
  for (const id of [...Object.keys(C.CLASSES), '']) {
    const a = runLog(REID, id, STUB_RAID, script, 1500);
    const b = runLog(REID, id, STUB_RAID, script, 1500);
    ok(`${id || '(без класса)'}: два прогона на карте-фикстуре с special/огнём/движением побайтно идентичны`, sha(a.log.join('\n')) === sha(b.log.join('\n')) && a.log.length > 2, `${a.log.length} снапшотов, sha ${sha(a.log.join('\n')).slice(0, 12)}`);
  }
  const x = runLog(REID, 'engineer', raid(), () => [{ kind: 'special' }], 1);
  ok('два getSnapshot() одного тика совпадают целиком', JSON.stringify(snapshotOf(x.s)) === JSON.stringify(snapshotOf(x.s)));
  // SUMWOLF-81: журнал событий поля детерминирован — тот же сид и команды дают те же
  // fieldHit / fieldDecay на тех же тиках и в том же порядке (журнал — состояние, ADR-0002).
  const fieldLog = () => {
    const q = createSimState(REID, corridor([raider(5.5, 1.5)]), 'engineer');
    special(q);
    step(q, 22, () => [{ kind: 'move', dir: 1 }]);
    step(q, 1, () => [{ kind: 'move', dir: 0 }]);
    const log = [];
    for (let t = 0; t < 1500 && fieldsOf(q).length > 0; t++) {
      stepSim(q, []);
      log.push(JSON.stringify(snapshotOf(q).events.filter((e) => e.kind === 'fieldHit' || e.kind === 'fieldDecay')));
    }
    return `${sha(log.join('\n'))}:${log.length}`;
  };
  ok('поле под огнём рейдера: два прогона — тот же журнал fieldHit/fieldDecay на тех же тиках и в том же порядке', fieldLog() === fieldLog());
  const s1 = runLog(REID, 'assault', STUB_RAID, () => [], 300);
  const s2 = runLog(REID + 1, 'assault', STUB_RAID, () => [], 300);
  ok('другой сид — другие снапшоты', sha(s1.log.join('\n')) !== sha(s2.log.join('\n')));
}

console.log(`\nСМОУК СПОСОБНОСТЕЙ SUMWOLF-6: ${passed} ok, ${failed} failed`);
if (failed > 0) console.log(`FAILED: ${failures.join(' | ')}`);
process.exit(failed === 0 ? 0 : 1);
