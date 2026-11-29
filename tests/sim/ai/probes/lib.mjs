/**
 * Общие утилиты проб ИИ (регрессионный блок tests/sim/ai-smoke.mjs). Перенос
 * проб sim-dev из tmp/sim-dev-ai (SUMWOLF-44/45/46/49/50/51): проверки работают
 * с функциональным ядром sim (state.ts: createSimState / stepSim / snapshotOf)
 * и системами напрямую (combat, ai) — там, где сценарию нужна тестовая
 * постановка (телепорт, урон, шум), недоступная через публичный API Sim.
 */
import { REID } from '../tools.mjs';

/** Утилиты над бандлом sim — собираются один раз на прогон смоука. */
export function makeLib(m) {
  const S = m.stats;
  const { createSimState, snapshotOf } = m.state;
  const { stepSim } = m.sim;
  const { createRaidMap } = m.raidmap;
  const { killEnemy, damageEnemy, makeNoise, raiseAlarm } = m.combat;
  const { lineClear } = m.rays;
  const { seesTargetHimself } = m.ai;

  const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };
  /** Кинжал: 18 урона, пробитие 2, шум 0 (WEAPONS.knife). */
  const KNIFE = { ...NO_HIT, piercing: S.WEAPONS.knife.piercing };

  /** Рейд на авторской карте (или иной данных того же вида). */
  const state = (seed = REID, raid = createRaidMap()) => createSimState(seed, raid);
  const step = (s, n, each) => {
    for (let i = 0; i < n; i++) {
      stepSim(s, []);
      if (each) each(s, i);
    }
  };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const teleport = (s, x, y, angle = 0) => {
    s.players[0].x = x;
    s.players[0].y = y;
    s.players[0].angle = angle;
  };
  const ofKind = (s, kind) => s.entities.filter((e) => e.kind === kind);
  const hit = (s, e, damage, opts = NO_HIT) => damageEnemy(s, s.players[0], e, damage, opts);
  const kill = (s, e) => killEnemy(s, s.players[0], e, 'damage');
  /** Тестовая постановка: убрать всех врагов, кроме перечисленных сущностей. */
  const keepOnly = (s, kept) => {
    for (const e of s.entities) if (e.enemy !== null && !kept.includes(e)) kill(s, e);
  };
  /** Взять первый спавн вида kind и переставить в (x, y) с углом; лишние того же вида — снять. */
  const solo = (s, kind, x, y, angle, speed = null) => {
    const all = ofKind(s, kind);
    const e = all[0];
    for (const other of all.slice(1)) kill(s, other);
    e.x = x;
    e.y = y;
    e.angle = angle;
    if (speed !== null) e.speed = speed;
    return e;
  };
  const f2 = (v) => v.toFixed(2);
  const f3 = (v) => v.toFixed(3);
  /** Квантиль по отсортированной выборке. */
  const quant = (arr, p) => {
    const b = [...arr].sort((x, y) => x - y);
    return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * p))] : NaN;
  };
  /** Оперативник неуязвим: hp восстанавливается до максимума (сценарии погонь). */
  const god = (s) => {
    s.players[0].hp = s.players[0].maxHp;
  };

  /**
   * Арена w×h: пустая, замкнутая стенами; blocks — прямоугольники стен
   * [[x, y, w, h], ...]. Один враг kind в (ex, ey) с углом eangle; оперативник
   * в (px, py). Изолирует геометрию сектора от авторской карты.
   */
  const arena = (w, h, blocks, kind, ex, ey, eangle, px, py, seed = REID) =>
    arenaOf(w, h, blocks, [{ kind, x: ex + 0.5, y: ey + 0.5, angle: eangle }], px, py, seed);
  /**
   * Та же арена с ЛЮБЫМ списком спавнов (EntitySpawn, центры клеток) — для
   * сценариев с несколькими врагами (огневая дисциплина, SUMWOLF-90). evac —
   * позиция Точки эвакуации, если угол арены занят стеной (коридор).
   */
  const arenaOf = (w, h, blocks, spawns, px, py, seed = REID, classId = '', evac = null) => {
    const cells = new Array(w * h).fill(0);
    for (let x = 0; x < w; x++) {
      cells[x] = 1;
      cells[(h - 1) * w + x] = 1;
    }
    for (let y = 0; y < h; y++) {
      cells[y * w] = 1;
      cells[y * w + w - 1] = 1;
    }
    for (const [bx, by, bw, bh] of blocks) {
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) cells[y * w + x] = 1;
    }
    const raid = {
      map: { width: w, height: h, cells },
      doors: [],
      spawns,
      playerSpawn: { x: px + 0.5, y: py + 0.5, angle: 0 },
      playerSpawns: [{ x: px + 0.5, y: py + 0.5, angle: 0 }],
      passTiers: {},
      secrets: [],
      // Точка эвакуации — юго-восточный угол арены либо явная (тесные арены).
      evacPos: evac ?? { x: w - 2.5, y: h - 2.5 },
    };
    const s = createSimState(seed, raid, classId);
    return { s, e: s.entities[0] };
  };

  return {
    S, state, snapshotOf, stepSim, step, createRaidMap, makeNoise, raiseAlarm, lineClear, seesTargetHimself,
    REID, NO_HIT, KNIFE, dist, teleport, ofKind, hit, kill, keepOnly, solo, f2, f3, quant, god, arena, arenaOf,
  };
}
