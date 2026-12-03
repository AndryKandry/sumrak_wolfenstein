/**
 * Блок «Исходы Рейда»: смерть (и заморозка мира), истечение Таймера
 * необратимости, Точка эвакуации (открывается гибелью Кукловода), приоритет
 * исходов на одном тике.
 */
import { REID, TICK_MS } from '../tools.mjs';

export async function runOutcomes(R, m, T) {
  const { Sim, createSimState, createRaidMap, snap, stepSim, step, boss, ofKind, kill, dist } = T;
  const { TIMER } = T;
  R.section('6. Исходы Рейда: смерть, Таймер, эвакуация');

  // ── 1. Смерть оперативника ──
  {
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    T.teleport(s, 8.5, 9.5); // центр казарм: 7 рейдеров
    let deathTick = -1;
    let seenAlive = 0;
    for (let t = 0; t < 3000 && deathTick < 0; t++) {
      stepSim(s, []);
      if (s.outcome === undefined) seenAlive++;
      else deathTick = s.tick;
    }
    const final = JSON.stringify(snap(s));
    const sn = JSON.parse(final);
    R.ok('HP дошло до 0 → исход death тем же тиком; до того исхода не было', deathTick > 0 && s.outcome === 'death' && s.players[0].hp === 0 && seenAlive === deathTick - 1, `смерть на тике ${deathTick}`);
    R.ok('остаток Таймера в момент смерти больше нуля (не путать с провалом)', sn.timerRemainMs > 0 && sn.outcome === 'death', `${sn.timerRemainMs} мс`);
    step(s, 600);
    R.ok('Рейд закончен: мир замер — через 600 тиков снапшот побайтно тот же', JSON.stringify(snap(s)) === final);
    const sim = new Sim(REID, createRaidMap());
    let guard = 0;
    while (sim.getSnapshot().outcome === undefined && guard++ < 4000) sim.update(250);
    const done = sim.getSnapshot();
    sim.apply({ kind: 'move', dir: 1 });
    sim.apply({ kind: 'use' });
    for (let i = 0; i < 120; i++) sim.update(250);
    R.ok(`Sim: после исхода (${done.outcome}) update() время не идёт, apply() не принимается`, done.outcome === 'fail' && sim.getSnapshot().tick === done.tick && JSON.stringify(sim.getSnapshot()) === JSON.stringify(done), `тик ${done.tick}, остаток ${done.timerRemainMs}`);
  }

  // ── 2. Таймер необратимости ──
  {
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    T.clearRankAndFile(s);
    for (const e of s.entities) if (e.kind !== 'item') kill(s, e);
    step(s, TIMER.totalTicks - 1);
    const last = snap(s);
    R.ok(`за тик до конца (тик ${TIMER.totalTicks - 1}): остаток round(1000 / 60) = 17, исхода нет`, s.tick === TIMER.totalTicks - 1 && last.timerRemainMs === Math.round(1000 / 60) && last.outcome === undefined);
    step(s, 1);
    const end = snap(s);
    R.ok(`тик ${TIMER.totalTicks}: остаток ровно 0, исход fail (Таймер необратимости истёк)`, end.tick === TIMER.totalTicks && end.timerRemainMs === 0 && end.outcome === 'fail' && s.players[0].hp === s.players[0].maxHp, `остаток ${end.timerRemainMs}`);
    R.ok('timerTotalMs = TIMER.totalMs = 720 000; остаток на тике 0 = total', end.timerTotalMs === TIMER.totalMs && TIMER.totalMs === 720000 && Math.round(TIMER.totalTicks * 1000 / 60) === TIMER.totalMs);
    const frozen = JSON.stringify(end);
    step(s, 120);
    R.ok('после истечения мир замер: снапшот побайтно тот же', JSON.stringify(snap(s)) === frozen);
  }

  // ── 3. Точка эвакуации ──
  {
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    T.clearRankAndFile(s);
    T.teleport(s, 12.5, 3.5); // Точка эвакуации данных Рейда
    step(s, 5);
    R.ok('пока Кукловод жив, Точка эвакуации закрыта: стоять на ней бессмысленно', s.outcome === undefined);
    T.kill(s, boss(s));
    step(s, 1);
    R.ok('Кукловод погиб → Точка эвакуации открыта: оперативник в ней → исход evacuation', s.outcome === 'evacuation' && s.players[0].hp === s.players[0].maxHp);
    const f = createSimState(REID, createRaidMap());
    T.clearRankAndFile(f);
    T.kill(f, boss(f));
    T.teleport(f, 13.5, 3.5); // 1,0 кл от Точки — дальше радиуса достижения 0,6
    step(f, 3);
    R.ok('в 1 кл от Точки эвакуации исхода нет (достижение — 0,6 кл, как подбор проходом)', f.outcome === undefined);
    T.teleport(f, 12.9, 3.5);
    step(f, 1);
    R.ok('в 0,4 кл от Точки — evacuation', f.outcome === 'evacuation');
  }

  // ── 4. Приоритет: смерть на последнем тике Таймера ──
  {
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    for (const e of s.entities) if (e.kind !== 'item' && e.kind !== 'raider') kill(s, e);
    const raider = ofKind(s, 'raider')[0];
    for (const e of ofKind(s, 'raider').slice(1)) kill(s, e);
    raider.x = 5.5;
    raider.y = 1.5;
    raider.angle = Math.PI; // спиной: сам не видит
    raider.speed = 0; // тест: стоит в упор, не поворачиваясь лицом
    T.teleport(s, 6.5, 1.5);
    // Шум на тике T0: тревога на T0 + 30, замах с T0 + 60 (реакция 30), удар на T0 + 78.
    const reaction = raider.enemy.reactionTicks;
    const windup = raider.enemy.melee.windupTicks;
    const hearing = T.COMBAT.hearingDelayTicks;
    const t0 = TIMER.totalTicks - 1 - (hearing + reaction + windup);
    step(s, t0);
    m.combat.makeNoise(s, 6.5, 1.5, 10);
    step(s, TIMER.totalTicks - 1 - 200 - s.tick);
    s.players[0].hp = 1; // тест: последний удар должен стать смертельным
    step(s, TIMER.totalTicks - s.tick);
    const sn = snap(s);
    R.ok('смерть и истечение Таймера на одном тике: исход death (Таймер — только если оперативник жив)', sn.outcome === 'death' && sn.players[sn.leadPlayerId].hp === 0 && sn.timerRemainMs === 0 && sn.tick === TIMER.totalTicks, `исход ${sn.outcome}, остаток ${sn.timerRemainMs}, тик ${sn.tick}`);
  }
}
