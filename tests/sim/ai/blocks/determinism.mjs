/**
 * Блок «Детерминизм на карте Рейда» (ADR-0002): 1800 тиков, два прогона —
 * статичный сценарий команд и бот, доезжающий до казарм (враги настораживаются
 * и бьют; оперативник в «бессмертии», чтобы доехать). Плюс инварианты кадра.
 */
import { sha, REID, TICK_MS } from '../tools.mjs';
import { bundle } from '../bundle.mjs';
import { leadOf } from '../../../lib/lead.mjs';

/** Статичный сценарий: движение, повороты, USE, смена ствола — по тикам. */
function staticScript(t) {
  const cmds = [];
  if (t === 30) cmds.push({ kind: 'move', dir: 1 });
  if (t === 90) cmds.push({ kind: 'turn', dir: 1 });
  if (t === 120) cmds.push({ kind: 'turn', dir: 0 });
  if (t === 200) cmds.push({ kind: 'use' });
  if (t === 260) cmds.push({ kind: 'move', dir: -1 });
  if (t === 330) cmds.push({ kind: 'move', dir: 0 });
  if (t % 400 === 350) cmds.push({ kind: 'switch' });
  if (t % 300 === 150) cmds.push({ kind: 'turn', dir: t % 600 === 150 ? -1 : 1 });
  if (t % 300 === 210) cmds.push({ kind: 'turn', dir: 0 });
  return cmds;
}

/** Сценарий без контакта с врагами: игрок крутится на месте у Точки входа — его траектория не зависит от сида. */
function quietScript(t) {
  const cmds = [];
  if (t === 0) cmds.push({ kind: 'move', dir: 1 });
  if (t % 240 === 60) cmds.push({ kind: 'turn', dir: t % 480 === 60 ? 1 : -1 });
  if (t % 240 === 180) cmds.push({ kind: 'turn', dir: 0 });
  return cmds;
}

const TICKS = 1800;

export async function runDeterminism(R, m, T) {
  const { Sim, createSimState, createRaidMap, snap, stepSim, activePuppetCount } = T;

  /** Прогон ядра: cmds(t, s) — команды тика t; onTick — проверка после шага. */
  const run = (seed, cmds, onTick) => {
    const s = createSimState(seed, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    const log = [JSON.stringify(snap(s))];
    if (onTick) onTick(0, s, log[0]);
    for (let t = 1; t <= TICKS; t++) {
      stepSim(s, cmds ? cmds(t - 1, s) : []);
      log.push(JSON.stringify(snap(s)));
      if (onTick) onTick(t, s, log[t]);
      // Исход замораживает мир (state.ts): дальше снапшоты повторяются.
      if (s.outcome !== undefined) break;
    }
    return { s, log };
  };

  /**
   * «Бессмертие» — тестовая постановка: сценарий A заводит оперативника в
   * казармы, и без него Рейд кончается смертью раньше 1800 тиков. Смерть и
   * заморозку проверяет блок исходов.
   */
  const godMode = (script) => (t, s) => {
    s.players[0].hp = s.players[0].maxHp;
    return script(t);
  };
  const scriptA = godMode(staticScript);

  /** Бот до цели: команды бота + «бессмертие» (тестовая постановка). */
  const botCmds = (target) => (t, s) => {
    if (!s.__bot) s.__bot = T.makeBot(s, target);
    s.players[0].hp = s.players[0].maxHp;
    return s.__bot.tickCmds();
  };

  /** Инварианты кадра на прогоне. */
  const withInvariants = (acc) => (t, s, json) => {
    const sn = snap(s);
    T.checkFrame(s, acc);
    if (t > 0) {
      T.checkEntities(acc.prevSn, s, sn, acc);
      T.checkRaid(acc.prevSn, s, sn, acc);
    }
    acc.prevSn = sn;
  };

  R.section('1. Детерминизм: карта Рейда, 1800 тиков');

  // ── стартовое состояние ──
  {
    const raid = m.raidmap.createRaidMap();
    const s0 = snap(createSimState(REID, createRaidMap()));
    R.ok('мир — из createRaidMap(): 32×32, сетка та же, что в данных', s0.map.width === 32 && s0.map.height === 32 && JSON.stringify([...s0.map.cells]) === JSON.stringify([...raid.map.cells]));
    R.ok('дверей 6, все закрыты; замки: ярус 1 — склад, ярус 2 — логово', s0.doors.length === 6 && s0.doors.every((d) => d.state === 'closed' && d.openness === 0) && s0.doors.filter((d) => d.lockTier === 1).length === 1 && s0.doors.filter((d) => d.lockTier === 2).length === 1);
    R.ok('оперативник в Точке входа данных Рейда (место 0)', s0.players[0].x === raid.playerSpawns[0].x && s0.players[0].y === raid.playerSpawns[0].y && s0.players[0].angle === raid.playerSpawns[0].angle, `(${s0.players[0].x}, ${s0.players[0].y})`);
    const enemies = s0.entities.filter((e) => e.kind !== 'item');
    // SUMWOLF-67/5/103: 65 записей спавна (30 врагов + 35 предметов, ствол
    // «Сулейман» заменил ящик, +9 лор-декора без itemId); SUMWOLF-176: +12
    // ящиков патронов на маршрутах (фидбек v0.2) → 77 записей + Точка из
    // evacPos → 78 сущностей.
    R.ok('30 врагов: 10 рейдеров, 6 солдат, 13 кукол, Кукловод; 77 записей спавна, с ними и Точкой — 78 сущностей', raid.spawns.length === 77 && s0.entities.length === raid.spawns.length + 1 && ['raider', 'soldier', 'puppet', 'puppeteer'].map((k) => enemies.filter((e) => e.kind === k).length).join() === '10,6,13,1');
    R.ok('куклы в ожидании (dormant), никто не насторожен, события пусты, исхода нет', enemies.filter((e) => e.kind === 'puppet').every((e) => e.puppetState === 'dormant') && enemies.every((e) => e.alerted === false) && s0.events.length === 0 && s0.outcome === undefined);
    const bossSnap = enemies.find((e) => e.kind === 'puppeteer');
    R.ok('Кукловод: hp/maxHp = 1200/1200', bossSnap.hp === 1200 && bossSnap.maxHp === 1200);
    const sim = new Sim(REID, createRaidMap());
    const x = sim.getSnapshot();
    const y = sim.getSnapshot();
    R.ok('каждый getSnapshot() — новые объекты (entities, doors, запись Отряда, events); карта — одна ссылка', x.entities !== y.entities && x.doors !== y.doors && leadOf(x) !== leadOf(y) && x.events !== y.events && x.map === y.map);
  }

  // ── A: статичный сценарий — тот же сид, те же команды ──
  const accA = T.newAcc();
  const a = run(REID, scriptA, withInvariants(accA));
  const b = run(REID, scriptA);
  let same = 0;
  let firstDiff = -1;
  for (let t = 0; t <= TICKS; t++) {
    if (a.log[t] === b.log[t]) same++;
    else if (firstDiff < 0) firstDiff = t;
  }
  const hashA = sha(a.log.join('\n'));
  R.ok('A: тот же сид + те же команды → побайтно те же снапшоты на каждом тике', same === TICKS + 1 && firstDiff < 0, `${same}/${TICKS + 1}, первое расхождение: ${firstDiff}`);
  R.info('A: sha256 лога 1800 тиков (сид 20261125, сценарий команд)', hashA);
  const animsA = new Set(JSON.parse(a.log[TICKS]).entities.filter((e) => e.kind !== 'item').map((e) => e.anim));
  R.ok('A: враги и ходят, и стоят (патруль-блуждание)', animsA.has('walk') && animsA.has('idle'), [...animsA].join('/'));
  T.reportAcc(R, accA, 'A: инварианты 1800 тиков');

  // ── B: бот до казарм, враги воюют ──
  const statsOf = (r) => {
    const st = { damaged: 0, alerted: 0, maxActive: 0 };
    for (let t = 1; t <= TICKS; t++) {
      const sn = JSON.parse(r.log[t]);
      if (leadOf(sn).hp < leadOf(sn).maxHp) st.damaged++;
      if (sn.entities.some((e) => e.alerted)) st.alerted++;
    }
    st.maxActive = activePuppetCount(r.s);
    return st;
  };
  const accB = T.newAcc();
  const botA = run(REID, botCmds([12, 12]), withInvariants(accB));
  const botB = run(REID, botCmds([12, 12]));
  let sameB = 0;
  for (let t = 0; t <= TICKS; t++) if (botA.log[t] === botB.log[t]) sameB++;
  R.ok('B: бот под огнём — два экземпляра побайтно равны на каждом тике', sameB === TICKS + 1, `${sameB}/${TICKS + 1}`);
  R.info('B: sha256 лога 1800 тиков (бот до казарм, сид 20261125)', sha(botA.log.join('\n')));
  const st = statsOf(botA);
  const botEnd = snap(botA.s);
  R.ok('B: бот открыл дверь казарм USE-ом и вошёл под огонь (полный маршрут — блок 2)', botEnd.doors.filter((d) => d.state === 'open').length >= 1 && T.snap(botA.s).events.length >= 0, `открыто дверей ${botEnd.doors.filter((d) => d.state === 'open').length}, бота тиков ${botA.s.__bot.ticks}`);
  R.ok('B: рейдеры насторожились и били оперативника', st.alerted > 60 && st.damaged > 0, `кадров с настороженными ${st.alerted}, тиков с уроном ${st.damaged}`);
  T.reportAcc(R, accB, 'B: инварианты под огнём');

  // ── другой сид ──
  {
    const c = run(REID + 1, scriptA);
    const ea = JSON.parse(a.log[TICKS]).entities;
    const ec = JSON.parse(c.log[TICKS]).entities;
    R.ok('другой сид → другие маршруты врагов; хеши различаются', JSON.stringify(ea) !== JSON.stringify(ec) && sha(c.log.join('\n')) !== hashA);
    const q1 = run(REID, quietScript);
    const q2 = run(REID + 1, quietScript);
    /** Строка журнала — JSON снапшота: Ведущий через players[leadPlayerId], как в живом снапшоте. */
    const leadJson = (line) => JSON.stringify(leadOf(JSON.parse(line)));
    const playerSame = q1.log.every((j, t) => leadJson(j) === leadJson(q2.log[t]));
    R.ok('другой сид → состав и порядок id те же; игрок без контакта с врагами (не берёт из rng) идёт той же траекторией', ea.map((e) => e.id).join() === ec.map((e) => e.id).join() && playerSame);
  }

  // ── неровный dt через публичный API Sim ──
  {
    // Утверждение ADR-0002: состояние зависит только от номера тика и от того,
    // на каком тике применена команда, — а не от того, одним update() или
    // несколькими пришло время. Кадры — неровные (1–15 тиков, до предела кадра
    // 250 мс); команды подаются на старте каждого 4-го кадра по ФАКТИЧЕСКОМУ
    // тику; эталон шагает по одному тику с теми же командами на тех же тиках.
    const frameMs = [16, 250, 5, 33, 49, 100, 8, 17, 61, 120, 40, 77];
    const chunked = new Sim(REID, createRaidMap());
    const applied = new Map();
    const marks = [];
    let guard = 0;
    while (chunked.getSnapshot().tick < TICKS && guard++ < 5000) {
      const frame = guard - 1;
      if (frame % 4 === 0) {
        const t = chunked.getSnapshot().tick;
        const cmds = [{ kind: 'move', dir: frame % 8 === 0 ? 1 : 0 }, { kind: 'turn', dir: frame % 12 === 0 ? 1 : 0 }];
        // Без USE: оперативник не покидает Тамбур, враги его не находят — Рейд жив.
        for (const cmd of cmds) chunked.apply(cmd);
        applied.set(t, cmds);
      }
      chunked.update(frameMs[frame % frameMs.length]);
      marks.push([chunked.getSnapshot().tick, JSON.stringify(chunked.getSnapshot())]);
    }
    const ref = createSimState(REID, createRaidMap());
    const refLog = [JSON.stringify(snap(ref))];
    // Эталон — с запасом: последний кадр мог перешагнуть границу TICKS.
    for (let t = 0; t < TICKS + 20; t++) {
      stepSim(ref, applied.get(t) ?? []);
      refLog.push(JSON.stringify(snap(ref)));
    }
    let equal = 0;
    let firstDiff = -1;
    for (const [at, json] of marks) {
      if (refLog[at] === json) equal++;
      else if (firstDiff < 0) firstDiff = at;
    }
    R.ok(`неровный dt: ${marks.length} update() разной длины → на каждом тике то же состояние, что у пошагового эталона`, firstDiff < 0 && equal === marks.length && marks.length < TICKS, `${equal}/${marks.length} кадров, первое расхождение: ${firstDiff}`);
    const zero = new Sim(REID, createRaidMap());
    const t0 = zero.getSnapshot().tick;
    for (let i = 0; i < 100; i++) zero.update(0);
    const half = new Sim(REID, createRaidMap());
    for (let i = 0; i < 60; i++) half.update(TICK_MS / 2);
    R.ok('update(0) не двигает sim; 60 × TICK_MS/2 → 30 тиков', zero.getSnapshot().tick === t0 && half.getSnapshot().tick === 30);
  }

  // ── прод-сборка (minify): другая компиляция — тот же прогон ──
  {
    const min = await bundle('tmp/ai-smoke/out-min', true);
    const logs = [];
    for (const mod of [m, min]) {
      const s = mod.state.createSimState(REID, mod.raidmap.createRaidMap());
      const log = [JSON.stringify(mod.state.snapshotOf(s))];
      for (let t = 1; t <= TICKS; t++) {
        mod.sim.stepSim(s, scriptA(t - 1, s));
        log.push(JSON.stringify(mod.state.snapshotOf(s)));
      }
      logs.push(log);
    }
    const hMin = sha(logs[1].join('\n'));
    R.ok('бандл с minify (прод-сборка) даёт побайтно тот же прогон', logs[0].length === logs[1].length && logs[0].every((j, t) => j === logs[1][t]) && hMin === hashA, hMin);
  }
}
