// Регрессия SUMWOLF-141 (В-18): приказ Кукловода кукле без цели —
// [К] PUPPETEER.orderWithoutGoal. Активная кукла, чей собственный поиск истёк
// (COMBAT.enemySearchTicks), при живом Кукловоде, знающем позицию оперативника,
// тем же тиком получает её. Канон: ст. 1699 (приказы выполняются «мгновенно и
// четко»), ст. 1700 (Кукловод видит глазами каждой куклы). До правила приказ
// кукла получала один раз — при подъёме; потеряв оперативника, она оставалась
// без цели стоять кадром простоя, пока Кукловод вёл бой (SUMWOLF-106: сцена
// «в кармане», спека баланса §10.5).
//
// Постановка — tmp/gd-106/no-orders.mjs (game-designer): авторская карта, остаются
// Кукловод и кукла #23 (19,5; 23,5), прочие сняты, ИИ Кукловода и wavesOrdered
// сброшены, двери открыты; оперативник-Разведчик бессмертен.
//   A (60 т):   оперативник в (17,5; 23,5) — кукла видит его с 2 кл, поднимается по близости.
//   B (1800 т): оперативник в камере (18,5; 26,5) — нет линии видимости ни кукле, ни Кукловоду.
//   C (600 т):  шум выстрела в камере — через COMBAT.hearingDelayTicks Кукловод узнаёт позицию.
//
// Формат — как у tests/sim/ai/probes/*.mjs: экспорт runPuppetOrderProbe(R, L, m).
/** Карман прохода логова: 2 кл от куклы #23 (19,5; 23,5). */
const SHOW = { x: 17.5, y: 23.5 };
/** Камера логова: с поста Кукловода и от кукол оперативника не видно. */
const HIDE = { x: 18.5, y: 26.5 };
/** Неподвижность за тик, кл (как в детекторе простоя game-designer). */
const STILL = 0.0005;
const A_TICKS = 60;
const B_TICKS = 1800;
const C_TICKS = 600;
/** Петля зала и огонь — постановка §4 пробы поводка (boss-leash.mjs): идущий, затем стоящий оперативник. */
const LOOP = [[18.3, 22.5], [22.5, 23.5], [26.5, 24.5], [26.5, 27.5], [21.5, 27.5], [18.3, 27.5], [18.3, 24.5], [22.5, 23.5]];

export function runPuppetOrderProbe(R, L, m) {
  const { S, stepSim, teleport, keepOnly, kill, makeNoise, dist, quant, god, hit, createRaidMap, REID } = L;
  const { PUPPETEER, COMBAT, WEAPONS } = S;
  const { createSimState } = m.state;
  const { createAiState } = m.ai;
  const SEARCH = COMBAT.enemySearchTicks;
  const HEAR = COMBAT.hearingDelayTicks;
  R.section(`Регрессия ИИ: приказ Кукловода кукле без цели — orderWithoutGoal=${PUPPETEER.orderWithoutGoal}, enemySearchTicks=${SEARCH} (SUMWOLF-141, В-18)`);

  /**
   * Рейд постановки: Кукловод на посту, кукла #23 (wave-3) и — если названы —
   * ещё куклы `extra` (селектор по состоянию); рядовые и прочие куклы сняты.
   */
  const lair = (seed, extra = () => []) => {
    const s = createSimState(seed, createRaidMap(), 'scout');
    s.players[0].passTiers.push(1, 2);
    for (const d of s.doors.records) s.doors.open(d, 1);
    const p = s.entities.find((e) => e.kind === 'puppet' && e.wave === 'wave-3' && Math.floor(e.x) === 19);
    keepOnly(s, [s.boss, p, ...extra(s)]);
    // Снятие кукол тревожит Кукловода и приказывает их волны (В-5c) — как не было.
    s.boss.ai = createAiState();
    s.boss.alerted = false;
    s.wavesOrdered.clear();
    s.bossDamaged = false;
    teleport(s, HIDE.x, HIDE.y);
    return { s, p };
  };
  const bossKnows = (s) => !s.bossDead && !s.boss.dead && s.boss.ai.knowsPlayer;
  const goalless = (e) => e.puppetState === 'active' && e.ai !== null && e.ai.mode === 'patrol';
  const goalIs = (e, x, y) => e.ai.knowsPlayer && Math.hypot(e.ai.knownX - x, e.ai.knownY - y) < 1e-9;

  /** Сцена «в кармане» по фазам A → B → C; тики фазы C — от шума (0 — сыгранный тик шума). */
  const play = (seed) => {
    const { s, p } = lair(seed);
    // A: кукла видит оперативника с 2 кл.
    teleport(s, SHOW.x, SHOW.y);
    for (let t = 0; t < A_TICKS; t++) {
      stepSim(s, []);
      god(s);
    }
    const activeA = p.puppetState === 'active';
    const bossKnowsA = bossKnows(s);
    // B: тишина, без линии видимости.
    teleport(s, HIDE.x, HIDE.y);
    let search = 0;
    let noGoal = 0;
    let noGoalWhileKnows = 0;
    let still = 0;
    let maxStill = 0;
    let prev = { x: p.x, y: p.y };
    for (let t = 0; t < B_TICKS; t++) {
      stepSim(s, []);
      god(s);
      if (p.puppetState === 'active' && p.ai.mode === 'search') search++;
      if (goalless(p)) {
        noGoal++;
        if (bossKnows(s)) noGoalWhileKnows++;
      }
      still = dist(p, prev) < STILL ? still + 1 : 0;
      maxStill = Math.max(maxStill, still);
      prev = { x: p.x, y: p.y };
    }
    const modeB = p.ai.mode;
    const bossKnowsB = bossKnows(s);
    const alertTickB = p.ai.alertTick;
    const startC = { x: p.x, y: p.y };
    // C: шум выстрела в камере.
    const t0 = s.tick;
    makeNoise(s, HIDE.x, HIDE.y, 12);
    let bossKnowsTick = null; // сыгранный тик, в конце которого Кукловод узнал позицию
    let orderTick = null; // первый сыгранный тик, в конце которого у куклы есть цель
    let stepAtOrder = null;
    let goalAtOrder = null;
    // Позиция Кукловода на конец предыдущего тика: приказ идёт в начале тика, до шага ИИ Кукловода.
    let bossKnownPrev = { x: s.boss.ai.knownX, y: s.boss.ai.knownY };
    let goalOfBoss = false;
    let alertTickOrder = null;
    let noGoalC = 0;
    let maxShift = 0;
    let firstHit = null;
    let hits = 0;
    const snapshots = [];
    const origHit = s.hitPlayer;
    s.hitPlayer = (tg, d, ia, fx, fy, ps) => {
      // Удар — внутри шага: s.tick ещё не увеличен, это номер играемого тика.
      if (!ps) {
        hits++;
        if (firstHit === null) firstHit = s.tick - t0;
      }
      return origHit(tg, d, ia, fx, fy, ps);
    };
    for (let t = 0; t < C_TICKS; t++) {
      const x0 = p.x;
      const y0 = p.y;
      stepSim(s, []);
      god(s);
      snapshots.push(JSON.stringify(L.snapshotOf(s)));
      if (bossKnowsTick === null && bossKnows(s)) bossKnowsTick = t;
      if (orderTick === null && p.ai.mode !== 'patrol') {
        orderTick = t;
        stepAtOrder = Math.hypot(p.x - x0, p.y - y0);
        goalAtOrder = { x: p.ai.knownX, y: p.ai.knownY };
        goalOfBoss = goalIs(p, bossKnownPrev.x, bossKnownPrev.y);
        alertTickOrder = p.ai.alertTick;
      }
      if (goalless(p)) noGoalC++;
      maxShift = Math.max(maxShift, dist(p, startC));
      bossKnownPrev = { x: s.boss.ai.knownX, y: s.boss.ai.knownY };
    }
    s.hitPlayer = origHit;
    return {
      activeA, bossKnowsA, search, noGoal, noGoalWhileKnows, maxStill, modeB, bossKnowsB, alertTickB,
      bossKnowsTick, orderTick, stepAtOrder, goalAtOrder, goalOfBoss, alertTickOrder, noGoalC, maxShift, firstHit, hits, snapshots,
    };
  };

  // ── 1. Сцена «в кармане»: кукла без цели получает приказ, как только Кукловод узнаёт позицию ──
  const SEEDS = 3;
  for (let k = 0; k < SEEDS; k++) {
    const r = play(REID + k);
    R.ok(`сид ${REID + k}, A (${A_TICKS} т): кукла видит оперативника с 2 кл, поднялась по близости и активна; Кукловод знает позицию (глаза куклы)`,
      r.activeA && r.bossKnowsA, `активна ${r.activeA}, Кукловод знает ${r.bossKnowsA}`);
    R.ok(`… B (${B_TICKS / 60} с тишины, без линии видимости): поиск ${r.search} т = COMBAT.enemySearchTicks истёк — кукла активна и БЕЗ ЦЕЛИ, стоит ${r.maxStill} т подряд; Кукловод позиции не знает — приказа нет`,
      r.modeB === 'patrol' && !r.bossKnowsB && r.search === SEARCH && r.noGoal >= 1000 && r.noGoalWhileKnows === 0 && r.maxStill >= 1000,
      `${r.modeB}, поиска ${r.search}, без цели ${r.noGoal} т (при знающем Кукловоде ${r.noGoalWhileKnows}), неподвижна ${r.maxStill} т`);
    R.ok(`… C (шум в камере): Кукловод узнал на тике ${r.bossKnowsTick} (слух, ${HEAR} т) — кукла получила его позицию на тике ${r.orderTick} и ТЕМ ЖЕ ТИКОМ шагнула (${r.stepAtOrder === null ? '—' : r.stepAtOrder.toFixed(3)} кл)`,
      r.bossKnowsTick === HEAR && r.orderTick === HEAR + 1 && r.goalOfBoss && r.goalAtOrder !== null && r.stepAtOrder > 0.01,
      `цель (${r.goalAtOrder === null ? '—' : `${r.goalAtOrder.x}; ${r.goalAtOrder.y}`}), позиция оперативника (${HIDE.x}; ${HIDE.y})`);
    R.ok(`… реакцию приказ не перезапускает (alertTick ${r.alertTickB} → ${r.alertTickOrder}); кукла дошла и бьёт: первый удар на тике ${r.firstHit} ≤ 300, сдвиг ${r.maxShift.toFixed(2)} кл (до правила — не шла вовсе, пока Кукловод вёл бой)`,
      r.alertTickOrder === r.alertTickB && r.firstHit !== null && r.firstHit <= 300 && r.maxShift > 1, `ударов ${r.hits}`);
  }

  // ── 2. Флаг [К]: правило читается на каждом тике, не копируется при старте ──
  {
    const flag = PUPPETEER.orderWithoutGoal;
    let r = null;
    try {
      PUPPETEER.orderWithoutGoal = false;
      r = play(REID);
    } finally {
      PUPPETEER.orderWithoutGoal = flag;
    }
    R.ok(`[К] orderWithoutGoal = false: в фазе C Кукловод узнаёт позицию (тик ${r.bossKnowsTick}), но кукла не идёт — без цели все ${C_TICKS} т, сдвиг ${r.maxShift.toFixed(4)} кл, ударов ${r.hits}`,
      r.bossKnowsTick === HEAR && r.orderTick === null && r.noGoalC === C_TICKS && r.maxShift < STILL && r.hits === 0, '');
    R.ok('флаг [К] возвращён', PUPPETEER.orderWithoutGoal === flag, '');
  }

  // ── 3. Детерминизм: тот же сид — те же снапшоты ──
  {
    const a = play(REID);
    const b = play(REID);
    R.ok(`детерминизм: два прогона сцены с одним сидом дают побайтно одни снапшоты фазы C (${C_TICKS} т)`,
      a.snapshots.length === C_TICKS && a.snapshots.every((q, i) => q === b.snapshots[i]), '');
  }

  // ── 4. Правило по шагам (белый ящик): кому приказ и от кого — один тик ──
  {
    const insuranceOf = (s) => s.entities.filter((e) => e.kind === 'puppet' && e.insurance);
    /** Обе куклы активны и без цели (как после истёкшего поиска); Кукловод знает позицию SHOW — оперативник же стоит в камере. */
    const pair = (knows = true) => {
      const { s, p } = lair(REID, insuranceOf);
      const ins = insuranceOf(s)[0];
      for (const q of [p, ins]) {
        q.puppetState = 'active';
        q.ai = createAiState();
      }
      if (knows) {
        s.boss.ai.knowsPlayer = true;
        s.boss.ai.knownX = SHOW.x;
        s.boss.ai.knownY = SHOW.y;
        s.boss.ai.mode = 'search';
        s.boss.ai.searchUntilTick = 60 * 60;
      }
      return { s, p, ins };
    };
    const ordered = (q, x, y) => q.ai.mode !== 'patrol' && goalIs(q, x, y);

    {
      const { s, p, ins } = pair();
      stepSim(s, []);
      R.ok(`приказ получают обе — кукла волны #${p.id} и «страхующая» #${ins.id}: через тик у обеих цель — позиция Кукловода (${SHOW.x}; ${SHOW.y}), обе насторожены`,
        ordered(p, SHOW.x, SHOW.y) && ordered(ins, SHOW.x, SHOW.y) && p.alerted && ins.alerted,
        `#${p.id}: ${p.ai.mode}, знает ${p.ai.knowsPlayer}; #${ins.id}: ${ins.ai.mode}, знает ${ins.ai.knowsPlayer}; насторожены ${p.alerted}/${ins.alerted}`);
    }
    {
      // В боли шаг ИИ куклы стоит (ai.ts, stepEnemy) — флаг «насторожен» ей выставляет сам приказ.
      const { s, p } = pair();
      m.combat.inflictPain(s, p);
      stepSim(s, []);
      const snap = L.snapshotOf(s).entities.find((q) => q.id === p.id);
      R.ok(`кукла в боли (${COMBAT.painTicks} т): приказ получен, в снапшоте насторожена тем же тиком — кадр pain, шаг стоит`,
        ordered(p, SHOW.x, SHOW.y) && snap.alerted === true && snap.anim === 'pain', `ИИ ${p.ai.mode}, снапшот alerted ${snap.alerted}, кадр ${snap.anim}`);
    }
    {
      // Кукла в поиске — не без цели: её цель приказ не перезаписывает (непрерывная передача меняет все бои — измерено, SUMWOLF-106).
      const { s, p, ins } = pair();
      p.ai.mode = 'search';
      p.ai.knowsPlayer = true;
      p.ai.knownX = 26.5;
      p.ai.knownY = 27.5;
      p.ai.searchUntilTick = 60 * 60;
      stepSim(s, []);
      R.ok(`кукла в поиске цель не получает: #${p.id} ищет у своей позиции (26,5; 27,5), цель — только «страхующей» #${ins.id}`,
        p.ai.mode === 'search' && goalIs(p, 26.5, 27.5) && ordered(ins, SHOW.x, SHOW.y), `#${p.id}: ${p.ai.mode}, цель (${p.ai.knownX}; ${p.ai.knownY})`);
    }
    {
      const { s, p, ins } = pair(false);
      stepSim(s, []);
      R.ok('Кукловод не знает позицию (патруль): обе куклы стоят без цели — приказа нет',
        goalless(p) && goalless(ins) && !p.alerted && !ins.alerted, `#${p.id}: ${p.ai.mode}, #${ins.id}: ${ins.ai.mode}`);
    }
    {
      // Кукловод погиб — приказов нет (ст. 1702): активные куклы без цели (поднялись без
      // приказов — В-5) его не получают, что бы ни оставалось в ИИ Кукловода.
      const { s, p } = lair(REID, insuranceOf);
      const ins = insuranceOf(s)[0];
      kill(s, s.boss);
      for (const q of [p, ins]) {
        q.puppetState = 'active';
        q.ai = createAiState();
      }
      s.boss.ai.knowsPlayer = true;
      s.boss.ai.knownX = SHOW.x;
      s.boss.ai.knownY = SHOW.y;
      s.boss.ai.mode = 'chase';
      stepSim(s, []);
      R.ok('Кукловод погиб: обе куклы стоят без цели, приказа нет',
        s.bossDead && goalless(p) && goalless(ins), `#${p.id}: ${p.ai.mode}, #${ins.id}: ${ins.ai.mode}`);
    }
    {
      const flag = PUPPETEER.linkRadiusCells;
      let res = null;
      try {
        // Та же связь, что у глаз: за радиусом Кукловод кукле не приказывает.
        PUPPETEER.linkRadiusCells = 1;
        const { s, p, ins } = pair();
        stepSim(s, []);
        res = { goalless: goalless(p) && goalless(ins), p, ins };
      } finally {
        PUPPETEER.linkRadiusCells = flag;
      }
      R.ok(`вне радиуса связи (linkRadiusCells = 1; куклы в 4,5 и 17,3 кл от Кукловода): обе стоят без цели`,
        res !== null && res.goalless && PUPPETEER.linkRadiusCells === flag, res === null ? '' : `#${res.p.id}: ${res.p.ai.mode}, #${res.ins.id}: ${res.ins.ai.mode}`);
    }
  }

  // ── 5. Идущий по залу оперативник (постановка поводка §4, boss-leash.mjs): куклы при приказе весь бой ──
  {
    const judge = { piercing: WEAPONS.judge.piercing, piercesSlaveShield: false, painBonusPct: 0 };
    const WALK_SEEDS = 6;
    const out = [];
    for (let seed = 1; seed <= WALK_SEEDS; seed++) {
      const s = createSimState(seed, createRaidMap());
      const b = s.boss;
      s.players[0].passTiers.push(2);
      s.doors.open(s.doors.at(16, 22), 1);
      teleport(s, 15.3, 21.5);
      // Петля зала один раз (3 кл/с), затем оперативник стоит — как в пробе поводка.
      let i = 0;
      const speed = 3 / 60;
      const walk = () => {
        if (i >= LOOP.length) return;
        const [tx, ty] = LOOP[i];
        const dx = tx - s.players[0].x;
        const dy = ty - s.players[0].y;
        const d = Math.hypot(dx, dy);
        if (d <= speed) {
          s.players[0].x = tx;
          s.players[0].y = ty;
          i++;
          return;
        }
        s.players[0].x += (dx / d) * speed;
        s.players[0].y += (dy / d) * speed;
      };
      const active = () => s.entities.filter((e) => e.kind === 'puppet' && !e.dead && e.puppetState !== 'dormant');
      let nextShot = 0;
      let run = 0;
      let maxRun = 0;
      let goallessKnows = 0;
      for (let t = 0; t < 60 * 180; t++) {
        if (t > 70) walk();
        if (s.tick >= nextShot) {
          const p = active().filter((e) => dist(e, s.players[0]) <= 6 && s.lineOfSightToTarget(s.players[0], e.x, e.y)).sort((x, y) => dist(x, s.players[0]) - dist(y, s.players[0]))[0];
          const target = p ?? (s.lineOfSightToTarget(s.players[0], b.x, b.y) ? b : null);
          if (target) {
            hit(s, target, WEAPONS.judge.damage, judge);
            nextShot = s.tick + WEAPONS.judge.cooldownTicks;
          }
        }
        stepSim(s, []);
        god(s);
        let goallessNow = 0;
        for (const e of active()) {
          if (!goalless(e)) continue;
          goallessNow++;
          if (bossKnows(s)) goallessKnows++;
        }
        run = goallessNow > 0 ? run + goallessNow : 0;
        maxRun = Math.max(maxRun, run);
        if (b.dead || s.outcome !== undefined) break;
      }
      out.push({ t: s.tick / 60, maxRun, goallessKnows, dead: b.dead });
    }
    const worst = Math.max(...out.map((o) => o.maxRun));
    const knows = out.reduce((a, o) => a + o.goallessKnows, 0);
    R.ok(`идущий по петле зала, затем стоящий оперативник («Судья» без промахов), ${WALK_SEEDS} сидов: кукла не остаётся без цели, пока Кукловод знает позицию — длиннейший отрезок ${worst} т (< 60), всего таких тиков ${knows} (до правила — 6 боёв из 6, отрезки по 300 тиков и дольше)`,
      out.every((o) => o.dead && o.maxRun < 60), out.map((o) => o.maxRun).join(','));
    R.ok(`…бой — медиана ${quant(out.map((o) => o.t), 0.5).toFixed(0)} с (${Math.min(...out.map((o) => o.t)).toFixed(0)}–${Math.max(...out.map((o) => o.t)).toFixed(0)}; до правила — 67 с), Кукловод погибает во всех сидах`,
      out.every((o) => o.dead), '');
  }
}
