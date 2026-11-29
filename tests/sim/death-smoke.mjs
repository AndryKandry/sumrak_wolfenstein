/**
 * Смоук SUMWOLF-139: данные анимации смерти врага в снапшоте (перенос из
 * tmp/death-phase/death-phase-smoke.mjs — раннер смерти, фикстуры кадров
 * смерти и стадий урона для рендера). Запуск:
 *   npm run test:death   (или node tests/sim/death-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-death-smoke), проверки в node.
 *
 *  A. Смерть от НАСТОЯЩЕГО выстрела через публичный API (Sim.apply/update/
 *     getSnapshot): труп остаётся в снапшоте, anim = 'death', animPhase идёт
 *     от тика гибели 1/deathTicks .. 1 и замирает на 1; позиция трупа неизменна.
 *  B. Детерминизм: тот же сид + те же команды -> те же снапшоты; рваный dt
 *     (3 и 7 тиков за update) -> то же состояние на том же тике.
 *  C. Ядро (createSimState/stepSim): труп не тело, не цель, не слышит, не в
 *     списках ИИ; оперативник проходит сквозь труп; выстрел сквозь труп бьёт
 *     стоящего за ним.
 *  D. Исход Рейда замораживает мир: труп, не долетевший до фазы 1, остаётся
 *     в своей фазе; снапшот побайтно стабилен.
 *  E. Все виды (рейдер, солдат, кукла лежащая, Кукловод; альт-килл) — одна и
 *     та же фаза смерти; убитой кукле puppetState не выдаётся.
 *  F. Юнит: toEntitySnapshot — фаза смерти считается от тика гибели.
 *  G. Данные для стадий урона (рендер читает hp/maxHp живого): живому — пара
 *     hp/maxHp (+alerted), убитому — ни одного видового поля.
 */
import { bundle } from './death/bundle.mjs';

let passed = 0;
let failed = 0;
const failures = [];
function ok(label, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    failures.push(label);
  }
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
}
const near = (label, actual, expected, eps = 1e-9) =>
  ok(label, Math.abs(actual - expected) <= eps, `ожидалось ${expected}, получено ${actual}`);
const info = (label, detail) => console.log(`  ..  ${label}  [${detail}]`);
const section = (name) => console.log(`\n== ${name} ==`);

const m = await bundle();
const { Sim, stepSim, TICK_MS } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { toEntitySnapshot, isSolidBody } = m.entities;
const { killEnemy, damageEnemy, damagePlayer, makeNoise, isEnemyTarget } = m.combat;
const { slide } = m.collision;
const { COMBAT, ENEMIES } = m.stats;
const { STUB_RAID } = m.world;

/** Длительность смерти [К] — смоук не знает числа, а читает его из данных. */
const DEATH = COMBAT.deathTicks;
info('COMBAT.deathTicks', String(DEATH));
ok('[К] deathTicks — целое положительное: у фазы смерти есть ход', Number.isInteger(DEATH) && DEATH > 0, String(DEATH));

/** Ожидаемая фаза трупа: гибель на тике killTick, снимок — на тике tick. */
const phaseAt = (killTick, tick) => Math.min(1, (tick - killTick) / DEATH);
const EPS = 1e-9;
/**
 * Сцена: КОРИДОР в одну клетку (строка y = 1, клетки x = 1..7, стены сверху и снизу) —
 * враг в нём не уходит с линии огня вбок; оперативник в (1.5, 1.5), смотрит на восток.
 * Карта — своя (та же форма, что у фикстуры): любая непустая ячейка для sim — стена.
 */
const CORRIDOR_W = 9;
const CORRIDOR_H = 3;
const corridorCells = () => {
  const cells = [];
  for (let y = 0; y < CORRIDOR_H; y++) for (let x = 0; x < CORRIDOR_W; x++) cells.push(y === 1 && x >= 1 && x <= CORRIDOR_W - 2 ? 0 : 1);
  return cells;
};
const CORRIDOR_RAID = { ...STUB_RAID, map: { width: CORRIDOR_W, height: CORRIDOR_H, cells: corridorCells(), zones: [] }, evacPos: { x: 2.5, y: 1.5 } };
const raid = (spawns) => ({ ...CORRIDOR_RAID, spawns });
const RAIDER = { kind: 'raider', x: 3.5, y: 1.5 };
const SOLDIER = { kind: 'soldier', x: 5.5, y: 1.5 };
/** Стена в конце коридора: оперативник (радиус 0,2) останавливается за 0,2 до неё. */
const WALL_X = CORRIDOR_W - 1 - 0.2;
const byId = (snap, id) => snap.entities.find((e) => e.id === id);
const held = { kind: 'trigger', held: true };
/** Один тик через публичный API: dt чуть меньше двух тиков. */
const DT = TICK_MS * (1 - 1e-9);
/** Шаг тела с проверкой ЦЕЛИ шага (как stepPlayer: шаг меньше радиуса) — иначе slide «перешагнёт» тело. */
const walk = (body, dx, map, solids, doors, step = 0.05) => {
  for (let left = dx; left > 1e-9; left -= step) slide(body, Math.min(step, left), 0, map, solids, doors);
  return body.x;
};

// ============================================================================
section('A. Смерть от настоящего выстрела (публичный API Sim)');
{
  const sim = new Sim(20261128, raid([RAIDER]), 'scout');
  const first = sim.getSnapshot();
  const raiderId = first.entities.find((e) => e.kind === 'raider').id;
  const idsBefore = first.entities.map((e) => e.id);
  sim.apply({ kind: 'select', slot: 3 }); // «Шквал»: 6 урона, темп 6 тиков
  sim.apply(held);
  const corpse = { x: 0, y: 0, angle: 0 };
  let killSnapTick = -1;
  let lastAlive = null;
  const trail = [];
  for (let t = 1; t <= 120 && killSnapTick < 0; t++) {
    sim.update(DT);
    const snap = sim.getSnapshot();
    const e = byId(snap, raiderId);
    if (e === undefined) throw new Error('рейдер пропал из снапшота до гибели');
    if (e.dead) {
      killSnapTick = snap.tick;
      corpse.x = e.x;
      corpse.y = e.y;
      corpse.angle = e.angle;
      trail.push(snap);
    } else {
      lastAlive = e;
    }
  }
  ok('A1 до гибели рейдер жив: dead = false, hp/maxHp на месте', lastAlive !== null && lastAlive.dead === false && lastAlive.hp > 0 && lastAlive.maxHp === ENEMIES.raider.hp,
    lastAlive ? `hp ${lastAlive.hp}/${lastAlive.maxHp}` : 'не стреляли');
  ok('A2 рейдер убит ОГНЁМ (публичный API, без killEnemy)', killSnapTick > 0, killSnapTick > 0 ? `первый снимок с трупом — тик ${killSnapTick}` : 'за 90 тиков не погиб');
  if (killSnapTick > 0) {
    const kill = trail[0];
    const killTick = killSnapTick - 1; // гибель произошла в шаге тика killTick
    const e = byId(kill, raiderId);
    ok('A3 труп ОСТАЁТСЯ в снапшоте: тот же id, тот же порядок списка', JSON.stringify(kill.entities.map((q) => q.id)) === JSON.stringify(idsBefore), kill.entities.map((q) => q.id).join(','));
    ok('A4 в тик гибели: dead = true, anim = death', e.dead === true && e.anim === 'death', `dead ${e.dead}, anim ${e.anim}`);
    near(`A5 первая фаза смерти = 1/${DEATH} (отсчёт от гибели, а не готовая единица)`, e.animPhase, phaseAt(killTick, killSnapTick));
    ok('A6 убитому не выдаются hp/maxHp/alerted (контракт: только живому)', !('hp' in e) && !('maxHp' in e) && !('alerted' in e), Object.keys(e).join(','));
    ok('A7 гибель и смертельное попадание — в одном снимке (enemyHit по нему в окне журнала)', kill.events.some((ev) => ev.kind === 'enemyHit' && ev.entityId === raiderId), '');
    // Дальше — фазы по тикам до полного падения и долго после.
    const phases = [[killSnapTick, e.animPhase]];
    let last = kill;
    const upto = killSnapTick + DEATH + 400;
    while (last.tick < upto) {
      sim.update(DT);
      last = sim.getSnapshot();
      const q = byId(last, raiderId);
      if (q === undefined) throw new Error('труп пропал из снапшота');
      phases.push([last.tick, q.animPhase]);
    }
    let linear = true;
    let monotonic = true;
    for (const [tick, phase] of phases) {
      if (Math.abs(phase - phaseAt(killTick, tick)) > EPS) linear = false;
      if (!(phase >= 0 && phase <= 1 + EPS)) monotonic = false;
    }
    for (let i = 1; i < phases.length; i++) if (phases[i][1] < phases[i - 1][1] - EPS) monotonic = false;
    ok(`A8 фаза линейна по тику: min(1, (тик − гибель)/${DEATH}) на каждом тике прогона`, linear, `${phases.length} тиков`);
    ok('A9 фаза не убывает и не выходит из [0, 1]', monotonic);
    near(`A10 ровно 1 на тике «гибель + ${DEATH}»`, phases.find(([t]) => t === killTick + DEATH)[1], 1, 0);
    ok('A11 за тик до конца падения ещё < 1', phases.find(([t]) => t === killTick + DEATH - 1)[1] < 1);
    ok('A12 замирает на 1 (труп): +1, +60, +400 тиков после конца падения', [1, 60, 400].every((d) => phases.find(([t]) => t === killTick + DEATH + d)?.[1] === 1));
    const far = byId(last, raiderId);
    ok('A13 труп остаётся в снапшоте и через 400 тиков: dead, anim death, фаза 1', far.dead && far.anim === 'death' && far.animPhase === 1, `тик ${last.tick}, исход ${last.outcome ?? '—'}`);
    ok('A14 труп не двигается: позиция и угол с тика гибели неизменны', far.x === corpse.x && far.y === corpse.y && far.angle === corpse.angle, `(${far.x}, ${far.y}) / (${corpse.x}, ${corpse.y})`);
    ok('A15 порядок списка с трупом стабилен до конца прогона', JSON.stringify(last.entities.map((q) => q.id)) === JSON.stringify(idsBefore));
    info('фазы смерти (тик: фаза)', phases.slice(0, DEATH + 2).map(([t, p]) => `${t}:${p.toFixed(4)}`).join(' '));
  }
}

// ============================================================================
section('B. Детерминизм смерти: тот же сид + команды; рваный dt');
{
  // Команды — только на тике 0: поток ввода одинаков при любом dt (по-другому
  // public update(n тиков) команды внутрь куска не доставляет — как в net: важен тик).
  const run = (seed, perUpdate) => {
    const sim = new Sim(seed, raid([RAIDER]), 'scout');
    sim.apply({ kind: 'select', slot: 3 });
    sim.apply(held);
    const snaps = new Map();
    for (let t = perUpdate; t <= 300; t += perUpdate) {
      sim.update(TICK_MS * perUpdate * (1 - 1e-9));
      snaps.set(sim.getSnapshot().tick, JSON.stringify(sim.getSnapshot()));
    }
    return snaps;
  };
  const a = run(20261128, 1);
  const b = run(20261128, 7);
  const c = run(20261128, 3);
  let same = true;
  let deadSeen = 0;
  for (const [tick, json] of b) {
    if (a.get(tick) !== json) same = false;
    if (JSON.parse(json).entities.some((e) => e.dead)) deadSeen++;
  }
  for (const [tick, json] of c) if (a.get(tick) !== json) same = false;
  ok('B1 за прогон кто-то погиб (смерть в сравнении есть)', deadSeen > 0, `${deadSeen} снимков с трупом из ${b.size}`);
  ok('B2 тот же сид, тот же ввод: снимки побайтно равны при dt = 1, 3 и 7 тиков за update', same);
  const d = run(20261129, 7);
  let differs = false;
  for (const [tick, json] of b) if (d.get(tick) !== json) differs = true;
  info('B другой сид — другие снимки (контроль, что сравнение не вырождено)', String(differs));
}

// ============================================================================
section('C. Ядро: труп не тело, не цель, не слышит, не в списках ИИ');
{
  const s = createSimState(20261128, raid([RAIDER, SOLDIER]), 'scout');
  const raider = s.entities.find((e) => e.kind === 'raider');
  const soldier = s.entities.find((e) => e.kind === 'soldier');
  stepSim(s, []);
  const wallX = WALL_X;
  const at = s.entities.indexOf(raider);
  const ids = s.entities.map((e) => e.id);
  /** Проба хода на 2,5 клетки на восток — телом оперативника, по твёрдым телам тика. */
  const probe = () => walk({ x: s.players[0].x, y: s.players[0].y, radius: s.players[0].radius }, 2.5, s.map, s.solids.filter((b) => b !== s.players[0]), s.doors);
  ok('C1 живой рейдер — тело: в solids, в enemies, клетка занятия отмечена, он цель', s.solids.includes(raider) && s.enemies.includes(raider) && s.occupied[1 * s.map.width + 3] === 1 && isEnemyTarget(raider));
  {
    const stop = probe();
    ok('C2 живой блокирует ход: оперативник останавлен перед телом (0,2 + 0,3 от центра, шаг 0,05)', stop < raider.x - 0.45 && stop > raider.x - 0.6, `остановлен на ${stop.toFixed(3)}, тело в ${raider.x.toFixed(3)}`);
  }
  const killTick = s.tick;
  killEnemy(s, s.players[0], raider, 'damage');
  const sameTick = byId(snapshotOf(s), raider.id);
  ok('C3 смерть тем же вызовом: dead, hp 0, не тело, не цель, вышел из enemies', raider.dead && raider.hp === 0 && !isSolidBody(raider) && !isEnemyTarget(raider) && !s.enemies.includes(raider));
  ok('C4 труп остаётся в entities на том же месте списка', s.entities.indexOf(raider) === at && JSON.stringify(s.entities.map((e) => e.id)) === JSON.stringify(ids));
  ok('C5 снимок тем же тиком (гибель и снимок на одном тике): dead, anim death, фаза 0 — отсчёт начинается с гибели', sameTick.dead && sameTick.anim === 'death' && sameTick.animPhase === 0, `${sameTick.animPhase}`);
  stepSim(s, []);
  ok('C6 со следующего тика: не в solids, не в enemies, клетка занятия свободна', !s.solids.includes(raider) && !s.enemies.includes(raider) && s.occupied[1 * s.map.width + 3] === 0);
  near(`C7 фаза = 1/${DEATH} через тик после гибели`, byId(snapshotOf(s), raider.id).animPhase, 1 / DEATH);
  {
    const stop = probe();
    ok('C8 труп не блокирует: та же проба проходит центр трупа насквозь до конца (солдат дальше длины пробы)', stop > raider.x + 0.2 && Math.abs(stop - (s.players[0].x + 2.5)) < 1e-6, `прошла до ${stop.toFixed(3)}, труп в ${raider.x.toFixed(3)}, солдат в ${soldier.x.toFixed(3)}`);
  }
  // Выстрел «Судьёй» сквозь труп: цель — солдат за ним. Новые события — по seq.
  const seqBefore = s.events.inWindow(s.tick).reduce((max, ev) => Math.max(max, ev.seq), 0);
  stepSim(s, [{ kind: 'fire' }]);
  const hits = s.events.inWindow(s.tick).filter((ev) => ev.seq > seqBefore && ev.kind === 'enemyHit');
  ok('C9 выстрел сквозь труп бьёт стоящего за ним: enemyHit по солдату, по трупу — нет', hits.length === 1 && hits[0].entityId === soldier.id && soldier.hp < ENEMIES.soldier.hp,
    hits.map((h) => `${h.entityId}:${h.damage}`).join(' '));
  // Шум: труп не слышит.
  const wakeBefore = raider.ai.wakeTick;
  makeNoise(s, raider.x, raider.y, 20);
  ok('C10 труп не слышит шум (тревога ему не назначается)', raider.ai.wakeTick === wakeBefore && raider.alerted === false);
  // Ход сквозь труп: солдат тоже убит — оперативник проходит оба тела до стены.
  killEnemy(s, s.players[0], soldier, 'damage');
  let passedBodies = false;
  for (let i = 0; i < 200; i++) {
    stepSim(s, [{ kind: 'move', dir: 1 }]);
    if (s.players[0].x > raider.x + 0.2 && s.players[0].x > soldier.x + 0.2) passedBodies = true;
  }
  ok('C11 оперативник ПРОХОДИТ сквозь трупы (оба центра позади) и доходит до стены', passedBodies && s.players[0].x <= wallX + 1e-6 && s.players[0].x > wallX - 0.1, `x ${s.players[0].x.toFixed(3)}, стена на ${wallX}`);
  const snap = snapshotOf(s);
  ok('C12 оба трупа в снапшоте, фаза 1, «Убито» = 2', [raider, soldier].every((e) => { const q = byId(snap, e.id); return q !== undefined && q.dead && q.anim === 'death' && q.animPhase === 1; }) && s.players[0].kills === 2);
}

// ============================================================================
section('D. Исход Рейда замораживает мир: недолетевшее падение остаётся в фазе');
{
  const s = createSimState(20261128, raid([RAIDER, SOLDIER]), 'scout');
  const raider = s.entities.find((e) => e.kind === 'raider');
  const soldier = s.entities.find((e) => e.kind === 'soldier');
  stepSim(s, []);
  killEnemy(s, s.players[0], raider, 'damage');
  for (let i = 1; i < DEATH; i++) stepSim(s, []);
  const midPhase = byId(snapshotOf(s), raider.id).animPhase;
  ok('D1 до исхода труп ещё падает (фаза < 1)', midPhase > 0 && midPhase < 1, `${midPhase}`);
  damagePlayer(s, s.players[0], 1e9, true, soldier.x, soldier.y);
  ok('D2 исход Рейда наступил', s.outcome === 'death', String(s.outcome));
  const frozen = JSON.stringify(snapshotOf(s));
  const tick = s.tick;
  for (let i = 0; i < 100; i++) stepSim(s, [{ kind: 'fire' }, { kind: 'move', dir: 1 }]);
  ok('D3 мир замер: тик стоит, снапшот побайтно тот же', s.tick === tick && JSON.stringify(snapshotOf(s)) === frozen);
  near('D4 труп остался в фазе падения (не подменён на готовый труп)', byId(snapshotOf(s), raider.id).animPhase, midPhase);
  // Труп, долетевший до 1 до исхода, остаётся на 1.
  const t = createSimState(20261128, raid([RAIDER]), 'scout');
  const r = t.entities.find((e) => e.kind === 'raider');
  stepSim(t, []);
  killEnemy(t, t.players[0], r, 'damage');
  for (let i = 0; i < DEATH + 5; i++) stepSim(t, []);
  const done = byId(snapshotOf(t), r.id).animPhase;
  damagePlayer(t, t.players[0], 1e9, true, r.x, r.y);
  ok('D5 труп, долетевший до 1 до исхода, остаётся на 1', done === 1 && t.outcome === 'death' && byId(snapshotOf(t), r.id).animPhase === 1);
}

// ============================================================================
section('E. Все виды — одна фаза смерти; убитой кукле puppetState не выдаётся');
{
  const spawns = [
    { kind: 'raider', x: 3.5, y: 1.5 },
    { kind: 'soldier', x: 5.5, y: 1.5 },
    { kind: 'puppeteer', x: 3.5, y: 11.5 },
    { kind: 'puppet', x: 1.5, y: 10.5, wave: 'wave-1' },
    { kind: 'puppet', x: 5.5, y: 11.5, insurance: true },
  ];
  const stub = (list) => ({ ...STUB_RAID, spawns: list });
  const s = createSimState(20261128, stub(spawns), 'scout');
  const kinds = ['raider', 'soldier', 'puppet', 'puppeteer'];
  stepSim(s, []);
  for (const e of s.entities) killEnemy(s, s.players[0], e, 'damage');
  const all = snapshotOf(s).entities.filter((e) => kinds.includes(e.kind));
  ok('E1 все виды убиты и остались в снапшоте: dead + anim death + фаза 0 тем же тиком', all.length === 5 && all.every((e) => e.dead && e.anim === 'death' && e.animPhase === 0), all.map((e) => `${e.kind}:${e.animPhase}`).join(' '));
  ok('E2 «Убито» = 5 (по одному на гибель)', s.players[0].kills === 5, String(s.players[0].kills));
  ok('E3 убитым куклам puppetState не выдаётся; hp/maxHp/alerted — никому из убитых', all.every((e) => !('puppetState' in e) && !('hp' in e) && !('alerted' in e)));
  // Альт-килл: последняя кукла -> Кукловод гибнет ТЕМ ЖЕ ВЫЗОВОМ -> одна фаза.
  const k = createSimState(20261128, stub(spawns.slice(2)), 'scout');
  stepSim(k, []);
  const puppets = k.entities.filter((e) => e.kind === 'puppet');
  const ktick = k.tick;
  killEnemy(k, k.players[0], puppets[0], 'damage');
  killEnemy(k, k.players[0], puppets[1], 'damage');
  const boss = k.boss;
  ok('E4 альт-килл: Кукловод погиб тем же вызовом (тот же тик), bossDead', boss.dead && k.bossDead && k.tick === ktick);
  const phases = [];
  for (let i = 0; i <= DEATH + 2; i++) {
    const snap = snapshotOf(k);
    phases.push([byId(snap, puppets[1].id).animPhase, byId(snap, boss.id).animPhase]);
    stepSim(k, []);
  }
  ok(`E5 кукла и Кукловод, погибшие одним тиком, идут в одной фазе до 1 (${DEATH} тиков) и замирают`, phases.every(([a, b]) => Math.abs(a - b) <= EPS) && phases[DEATH][0] === 1 && phases[DEATH + 1][0] === 1 && phases[DEATH + 2][0] === 1,
    phases.map(([a]) => a.toFixed(3)).join(' '));
}

// ============================================================================
section('F. Юнит: toEntitySnapshot — фаза смерти от тика гибели');
{
  const e = { anim: 'death', animTick: 500, animTicks: DEATH, phaseOffset: 0, puppetState: null, dead: false };
  ok('F1 снимок не-убитого в анимации смерти: dead = false, фаза идёт', toEntitySnapshot(e, 510).dead === false && Math.abs(toEntitySnapshot(e, 510).animPhase - 1 / 3) < EPS);
  const dead = { ...e, dead: true };
  near('F2 убитый: тик гибели — фаза 0', toEntitySnapshot(dead, 500).animPhase, 0, 0);
  near('F3 убитый: +10 тиков — 1/3', toEntitySnapshot(dead, 510).animPhase, 1 / 3);
  near('F4 убитый: +30 тиков — ровно 1', toEntitySnapshot(dead, 530).animPhase, 1, 0);
  near('F5 убитый: +500 тиков — всё ещё 1 (труп)', toEntitySnapshot(dead, 1000).animPhase, 1, 0);
  ok('F6 убитый: anim = death, dead = true, без видовых полей живого', toEntitySnapshot(dead, 510).anim === 'death' && toEntitySnapshot(dead, 510).dead === true && !('hp' in toEntitySnapshot(dead, 510)));
}

// ============================================================================
section('G. Данные стадий урона: живому — пара hp/maxHp, урон и смерть по одному врагу');
{
  const spawns = [
    { kind: 'raider', x: 3.5, y: 1.5 },
    { kind: 'soldier', x: 5.5, y: 1.5 },
    { kind: 'puppeteer', x: 3.5, y: 11.5 },
    { kind: 'puppet', x: 1.5, y: 10.5, wave: 'wave-1' },
    { kind: 'puppet', x: 5.5, y: 11.5, insurance: true },
  ];
  const stub = (list) => ({ ...STUB_RAID, spawns: list });
  const kinds = ['raider', 'soldier', 'puppet', 'puppeteer'];
  const s = createSimState(20261128, stub(spawns), 'scout');
  stepSim(s, []);
  const live = snapshotOf(s).entities.filter((e) => kinds.includes(e.kind) && !e.dead);
  ok('G1 все виды на спавне живы и несут пару hp/maxHp (источник стадий урона): целые, 0 < hp <= maxHp, hp = maxHp',
    live.length === 5 && live.every((e) => Number.isInteger(e.hp) && Number.isInteger(e.maxHp) && e.hp > 0 && e.hp <= e.maxHp && e.hp === e.maxHp),
    live.map((e) => `${e.kind}:${e.hp}/${e.maxHp}`).join(' '));
  ok('G2 живым выдаётся alerted вместе с hp/maxHp; кукле в ожидании — и puppetState',
    live.every((e) => typeof e.alerted === 'boolean') && live.filter((e) => e.kind === 'puppet').every((e) => 'puppetState' in e),
    live.map((e) => `${e.kind}:${e.alerted ? 'тревога' : 'ждёт'}`).join(' '));
  // Ранение без гибели: враг жив, пара на месте, hp меньше максимума — стадия урона.
  const raider = s.entities.find((e) => e.kind === 'raider');
  const maxHp = raider.maxHp;
  const PIERCE = { piercing: 1e9, piercesSlaveShield: true, painBonusPct: 0 };
  const applied = damageEnemy(s, s.players[0], raider, 1, PIERCE);
  const wounded = byId(snapshotOf(s), raider.id);
  ok(`G3 ранение: hp упал ровно на applied (${applied}), враг жив — пара hp/maxHp осталась для стадии урона`,
    applied > 0 && wounded.hp === maxHp - applied && wounded.maxHp === maxHp && wounded.dead === false && wounded.anim !== 'death',
    `hp ${wounded.hp}/${wounded.maxHp}, dead ${wounded.dead}, anim ${wounded.anim}`);
  // Добивание тем же вызовом: dead = true уже в СЛЕДУЮЩЕМ снапшоте (кадр смерти).
  const killTick = s.tick;
  damageEnemy(s, s.players[0], raider, maxHp, PIERCE);
  const corpse = byId(snapshotOf(s), raider.id);
  ok('G4 смертельный удар: dead = true в снапшоте того же тика, anim death, фаза 0 — отсчёт падения от гибели',
    corpse.dead === true && corpse.anim === 'death' && corpse.animPhase === 0 && s.tick === killTick,
    `тик ${s.tick}, фаза ${corpse.animPhase}`);
  ok('G5 убитому видовых полей больше нет: hp/maxHp/alerted/puppetState сняты (рендер не читает их у трупа)',
    !('hp' in corpse) && !('maxHp' in corpse) && !('alerted' in corpse) && !('puppetState' in corpse),
    Object.keys(corpse).filter((k) => k === 'hp' || k === 'maxHp' || k === 'alerted' || k === 'puppetState').join(','));
  ok('G6 смертельный удар — событием enemyHit по нему (вспышка и смерть в одном тике)',
    s.events.inWindow(s.tick).some((ev) => ev.kind === 'enemyHit' && ev.entityId === raider.id));
}

console.log(`\nСМОУК СМЕРТИ ВРАГОВ SUMWOLF-139: ${passed} ok, ${failed} failed`);
if (failed > 0) console.log(`FAILED: ${failures.join(' | ')}`);
process.exit(failed === 0 ? 0 : 1);
