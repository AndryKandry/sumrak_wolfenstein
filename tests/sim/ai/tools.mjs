/**
 * ИИ-смоук SUMWOLF-10 — общие утилиты.
 * Работает на функциональном ядре sim (state.ts: createSimState / stepSim /
 * snapshotOf) и на публичном API Sim — как determinism-smoke.mjs, плюс
 * сценарии, которым нужны прямые вызовы систем (урон, шум).
 * Правила инвариантов кадра — общие (tests/sim/frame-invariants.mjs,
 * SUMWOLF-55): один источник правил для обоих смоуков.
 */
import { createHash } from 'node:crypto';
import {
  EPS,
  animPhaseOk,
  enemyVitalsOk,
  idsAscendingOk,
  idsShrunkOnlyOk,
  isAnim,
  isEnemyBody,
  phaseLinearApplies,
  phaseStep,
  phaseStepOk,
  puppetStateFieldOk,
  stepWithinNorm,
  timerRemainMsAt,
  walkAnimOk,
} from '../frame-invariants.mjs';

export const REID = 20261125;
export const TICK_MS = 1000 / 60;
/** Допуск сравнений — общий с остальными смоуками (frame-invariants.mjs). */
export { EPS };

/**
 * Точная модель Отказа «Персея» (спека §4.5, П-3): покой coolDelayTicks + шаги
 * охлаждения по coolUnits раз в coolIntervalTicks, первый шаг — на 60-м тике
 * покоя; шагов ⌈(H + 1 − heatReleaseUnits) / coolUnits⌉ по Перегреву H выстрела-
 * Отказа. Единственная формула для balance-smoke (П-3/П-3b) и блоков ИИ-смоука
 * (SUMWOLF-199) — ожидания тиков не должны расходиться между смоуками.
 */
export const perseusFailTicks = (perseus, heat) =>
  perseus.coolDelayTicks + (Math.ceil((heat + 1 - perseus.heatReleaseUnits) / perseus.coolUnits) - 1) * perseus.coolIntervalTicks;

export function makeReporter(title) {
  let passed = 0;
  let failed = 0;
  const failures = [];
  const r = (ok, label, detail = '') => {
    if (ok) passed++;
    else {
      failed++;
      failures.push(label);
    }
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
  };
  return {
    ok: (label, cond, detail = '') => r(Boolean(cond), label, detail),
    near: (label, actual, expected, eps = 1e-9) =>
      r(Math.abs(actual - expected) <= eps, label, `ожидалось ${expected}, получено ${actual}`),
    throws: (label, fn, includes) => {
      try {
        fn();
      } catch (err) {
        const msg = String(err && err.message);
        return r(msg.includes(includes), label, msg.includes(includes) ? msg : `текст не совпал («${includes}»): ${msg}`);
      }
      return r(false, label, 'ошибка не брошена');
    },
    info: (label, detail) => console.log(`  ..  ${label}  [${detail}]`),
    section: (name) => console.log(`\n== ${name} ==`),
    finish: () => {
      console.log(`\n${title}: ${passed} ok, ${failed} failed`);
      if (failed > 0) console.log(`FAILED: ${failures.join(' | ')}`);
      return failed === 0;
    },
    get failed() {
      return failed;
    },
  };
}

export const sha = (text) => createHash('sha256').update(text).digest('hex');

/** Утилиты над бандлом sim. */
export function makeTools(m) {
  const { stepSim, Sim, TICK_MS: SIM_TICK_MS } = m.sim;
  const { createSimState, snapshotOf } = m.state;
  const { isFree, BODY_RADIUS } = m.collision;
  const { ENEMY_WALK_SPEED, IDLE_PERIOD_TICKS, WALK_PERIOD_TICKS } = m.entities;
  // Карта Рейда для фикстур (ADR-0009 п. Б): дефолт в sim снят — смоуки
  // передают createRaidMap() явно, свежий объект на каждое состояние.
  const { createRaidMap } = m.raidmap;
  const { killEnemy, damageEnemy } = m.combat;
  const { slaveShieldPct, activePuppetCount } = m.boss;
  const { PLAYER, TIMER, COMBAT, ENEMIES, PUPPETEER } = m.stats;

  const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };

  /** Пройти n тиков; cmds(t) — команды тика t (номер до шага). */
  const step = (s, n, cmds) => {
    for (let i = 0; i < n; i++) stepSim(s, cmds ? (cmds(s.tick) ?? []) : []);
  };

  const snap = (s) => snapshotOf(s);
  const byId = (s, id) => s.entities.find((e) => e.id === id);
  const ofKind = (s, kind) => s.entities.filter((e) => e.kind === kind);
  const boss = (s) => s.boss;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  /** Место 0 — сингл в смоках (ОТ-0); оперативник-аргумент систем с отряда. */
  const p0 = (s) => s.players[0];

  /** Тестовая постановка: поставить оперативника в точку (в обход маршрута). */
  const teleport = (s, x, y, angle = 0) => {
    p0(s).x = x;
    p0(s).y = y;
    p0(s).angle = angle;
  };

  /** Тестовая постановка: зачистить рядовых, чтобы не мешали сценарию. */
  const clearRankAndFile = (s) => {
    for (const e of s.entities) if (e.kind === 'raider' || e.kind === 'soldier') killEnemy(s, p0(s), e, 'damage');
  };

  const kill = (s, e) => killEnemy(s, p0(s), e, 'damage');
  const hit = (s, e, damage, opts = {}) => damageEnemy(s, p0(s), e, damage, { ...NO_HIT, ...opts });

  // ── инварианты кадра ────────────────────────────────────────────────────
  function newAcc() {
    return {
      inWall: 0,
      overlap: 0,
      minWall: Infinity,
      minBody: Infinity,
      tooFast: [],
      badAnim: [],
      badPhase: [],
      walkMismatch: [],
      itemMoved: 0,
      orderOk: true,
      idsStable: true,
      timerBad: [],
      eventsBad: [],
      hpBad: [],
    };
  }

  function checkFrame(s, acc) {
    const map = s.map;
    const doors = s.doors;
    // dead-правило — общее (frame-invariants.mjs): живой оперативник и живой
    // враг — твёрдые тела; field и item — сущности, но не тела.
    const bodies = [...s.players, ...s.entities.filter(isEnemyBody)];
    for (const b of bodies) {
      if (!isFree(map, b.x, b.y, BODY_RADIUS - 1e-6, [], null, doors)) acc.inWall++;
      for (const cx of [Math.floor(b.x - 0.2), Math.floor(b.x + 0.2)]) {
        for (const cy of [Math.floor(b.y - 0.2), Math.floor(b.y + 0.2)]) {
          if (map.cells[cy * map.width + cx] === 0) continue;
          const px = b.x < cx ? cx : b.x > cx + 1 ? cx + 1 : b.x;
          const py = b.y < cy ? cy : b.y > cy + 1 ? cy + 1 : b.y;
          acc.minWall = Math.min(acc.minWall, Math.hypot(b.x - px, b.y - py));
        }
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const d = Math.hypot(bodies[i].x - bodies[j].x, bodies[i].y - bodies[j].y);
        acc.minBody = Math.min(acc.minBody, d);
        if (d < 2 * BODY_RADIUS - EPS) acc.overlap++;
      }
    }
  }

  function checkEntities(prevSnap, s, snap, acc) {
    // prev — сущности предыдущего кадра (та же последовательность id).
    const prev = prevSnap ? prevSnap.entities : null;
    if (!idsAscendingOk(snap.entities)) acc.orderOk = false;
    // Состав списка сущностей вправе только УСЫХАТЬ — подбор предмета с пола
    // (SUMWOLF-56: removed); убитые и выброшенные остаются в списке. Новых
    // сущностей в тике не появляется, порядок оставшихся не меняется: ids —
    // подпоследовательность id прошлого кадра.
    if (prev && !idsShrunkOnlyOk(prev, snap.entities)) acc.idsStable = false;
    for (const e of snap.entities) {
      if (!isAnim(e.anim)) acc.badAnim.push(`${snap.tick}:${e.id}:${e.anim}`);
      // Правило фазы — общее (frame-invariants.mjs): циклические — строго
      // в [0, 1); разовые и кукла в подъёме (anim.ts startRise) — ровно 1.
      if (!animPhaseOk(e)) acc.badPhase.push(`${snap.tick}:${e.id}:${e.anim}:${e.animPhase}`);
      if (e.kind === 'item') {
        const p = prev && prev.find((q) => q.id === e.id);
        if (p && (p.x !== e.x || p.y !== e.y)) acc.itemMoved++;
        continue;
      }
      const p = prev && prev.find((q) => q.id === e.id);
      if (!p || p.dead || e.dead) continue;
      const moved = p.x !== e.x || p.y !== e.y;
      if (!walkAnimOk(e.anim, moved)) acc.walkMismatch.push(`${snap.tick}:${e.id}:${e.anim}`);
      const len = Math.hypot(e.x - p.x, e.y - p.y);
      if (!stepWithinNorm(len, ENEMY_WALK_SPEED, EPS)) acc.tooFast.push(`${snap.tick}:${e.id}:${len}`);
      // Видовые поля контракта: hp/maxHp/alerted — пара живому врагу; puppetState — живой кукле.
      if (!enemyVitalsOk(e, ENEMIES[e.kind].hp)) acc.hpBad.push(`${snap.tick}:${e.id}:${e.hp}/${e.maxHp}`);
      if (!puppetStateFieldOk(e)) acc.hpBad.push(`${snap.tick}:${e.id}:puppetState`);
      // Циклическая фаза линейна по тику, пока анимация та же и кукла не меняет состояние.
      if (phaseLinearApplies(p, e)) {
        const period = e.anim === 'walk' ? WALK_PERIOD_TICKS : IDLE_PERIOD_TICKS;
        const d = phaseStep(p.animPhase, e.animPhase, period);
        if (!phaseStepOk(d)) acc.walkMismatch.push(`${snap.tick}:${e.id}:фаза ${d}`);
      }
    }
  }

  function checkRaid(prev, s, snap, acc) {
    const expect = timerRemainMsAt(TIMER.totalTicks, snap.tick);
    if (snap.timerRemainMs !== expect) acc.timerBad.push(`${snap.tick}:${snap.timerRemainMs}≠${expect}`);
    let lastSeq = 0;
    for (const ev of snap.events) {
      if (!(ev.seq > lastSeq && ev.tick <= snap.tick && snap.tick - ev.tick < 60 && Number.isInteger(ev.seq))) {
        acc.eventsBad.push(`${snap.tick}:seq ${ev.seq} tick ${ev.tick} ${ev.kind}`);
      }
      lastSeq = ev.seq;
    }
    if (prev) {
      // Журнал — окно: событие не исчезает, пока не вышло из окна.
      for (const ev of prev.events) {
        if (snap.tick - ev.tick < 60 && !snap.events.some((q) => q.seq === ev.seq)) acc.eventsBad.push(`${snap.tick}:потеряно seq ${ev.seq}`);
      }
    }
  }

  /** Инварианты — в общий отчёт R (подзаголовок title). */
  function reportAcc(R, acc, title) {
    console.log(`  -- ${title}`);
    R.ok('тела не в стенах и не в закрытых дверях', acc.inWall === 0, `нарушений ${acc.inWall}`);
    R.ok('твёрдые тела не пересекаются', acc.overlap === 0, `мин. дистанция ${acc.minBody.toFixed(4)}`);
    R.ok('скорость шага в пределах нормы', acc.tooFast.length === 0, acc.tooFast[0] ?? '');
    R.ok('id — целые, по возрастанию; состав может только усыхать (подбор), порядок сохраняется', acc.orderOk && acc.idsStable);
    R.ok('anim из контракта; walk ⇔ сдвинулся; фаза линейна по тику', acc.badAnim.length === 0 && acc.walkMismatch.length === 0, acc.badAnim[0] ?? acc.walkMismatch[0] ?? '');
    R.ok('animPhase: циклические в [0, 1), разовые — ровно 1 на последнем кадре', acc.badPhase.length === 0, acc.badPhase[0] ?? '');
    R.ok('предметы стоят на месте', acc.itemMoved === 0);
    R.ok('hp/maxHp/alerted/puppetState — по контракту (живому врагу)', acc.hpBad.length === 0, acc.hpBad[0] ?? '');
    R.ok('Таймер = round(max(0, total − тик) × 1000 / 60)', acc.timerBad.length === 0, acc.timerBad[0] ?? '');
    R.ok('события: seq растёт, окно 60 тиков, ничего не теряется', acc.eventsBad.length === 0, acc.eventsBad[0] ?? '');
  }

  // ── бот: доехать по клеткам, двери открывать USE-ом ────────────────────
  function cellPassable(s, cx, cy) {
    if (cx < 0 || cy < 0 || cx >= s.map.width || cy >= s.map.height) return false;
    return s.map.cells[cy * s.map.width + cx] === 0;
  }

  /** Путь по клеткам (двери считаются проходимыми — бот их откроет). */
  function bfs(s, from, to) {
    const W = s.map.width;
    const key = (x, y) => y * W + x;
    const prev = new Map();
    const queue = [key(...from)];
    prev.set(queue[0], -1);
    while (queue.length) {
      const c = queue.shift();
      if (c === key(...to)) break;
      const cx = c % W;
      const cy = (c - cx) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        const n = key(nx, ny);
        if (prev.has(n) || !cellPassable(s, nx, ny)) continue;
        prev.set(n, c);
        queue.push(n);
      }
    }
    if (!prev.has(key(...to))) return null;
    const path = [];
    for (let c = key(...to); c !== -1; c = prev.get(c)) path.unshift([c % W, (c - (c % W)) / W]);
    return path;
  }

  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  /** Бот: ведёт оперативника к цели клетки; закрытую дверь впереди открывает USE-ом. */
  function makeBot(s, target, maxTicks = 6000) {
    const path = bfs(s, [Math.floor(p0(s).x), Math.floor(p0(s).y)], target);
    const state = { path, next: 1, used: 0, ticks: 0, done: false, stuck: 0 };
    if (path === null) return state;
    const STOP = [{ kind: 'move', dir: 0 }, { kind: 'turn', dir: 0 }];
    const stepOnce = () => {
      // На цели намерения сбрасываются один раз — иначе оперативник «залипает».
      if (state.done) {
        if (state.stopped) return [];
        state.stopped = true;
        return STOP;
      }
      if (state.ticks >= maxTicks) return STOP;
      state.ticks++;
      const p = p0(s);
      const [wx, wy] = path[state.next];
      const door = s.doors.at(wx, wy);
      const cmds = [];
      if (door !== null && door.state !== 'open') {
        // Стоим на текущей клетке и открываем; путь продолжится, когда откроется.
        cmds.push({ kind: 'move', dir: 0 });
        cmds.push({ kind: 'turn', dir: 0 });
        cmds.push({ kind: 'use' });
        state.used++;
        return cmds;
      }
      const desired = Math.atan2(wy + 0.5 - p.y, wx + 0.5 - p.x);
      const diff = wrap(desired - p.angle);
      cmds.push({ kind: 'turn', dir: diff > 0.02 ? 1 : diff < -0.02 ? -1 : 0 });
      const d = Math.hypot(wx + 0.5 - p.x, wy + 0.5 - p.y);
      const x0 = p.x;
      const y0 = p.y;
      cmds.push({ kind: 'move', dir: Math.abs(diff) < 0.35 && d > 0.3 ? 1 : 0 });
      if (d <= 0.3) {
        state.next++;
        if (state.next >= path.length) {
          state.done = true;
          return STOP;
        }
      }
      state.lastX = x0;
      state.lastY = y0;
      return cmds;
    };
    state.tickCmds = stepOnce;
    return state;
  }

  return {
    Sim, stepSim, SIM_TICK_MS, createSimState, createRaidMap, snapshotOf, isFree, BODY_RADIUS,
    ENEMY_WALK_SPEED, IDLE_PERIOD_TICKS, WALK_PERIOD_TICKS, PLAYER, TIMER, COMBAT, ENEMIES, PUPPETEER,
    killEnemy, damageEnemy, slaveShieldPct, activePuppetCount, NO_HIT,
    step, snap, byId, ofKind, boss, dist, p0, teleport, clearRankAndFile, kill, hit,
    newAcc, checkFrame, checkEntities, checkRaid, reportAcc, bfs, makeBot, wrap,
  };
}
