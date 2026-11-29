// Регрессия SUMWOLF-47. Проба «тела союзников на пути»: ожидание вместо топтания,
// маршрут в обход занятых клеток, подъём лежащей куклы толчком, проход (19,23),
// Кукловод у цели поводка в стене, взаимоуступ у горловины.
//
// Формат — как у tests/sim/ai/probes/*.mjs: экспорт runPathBodiesProbe(R, L, m);
// запуск — tmp/simdev-47/run-47.mjs. Перенос в tests/sim/ai — за test-devops.
const WEST = Math.PI;
const POCKET = { x: 17.5, y: 23.5 }; // карман прохода логова, южный ряд: короткий путь в зал — через (19,23)
const DOOR_CORRIDOR = { x: 15.5, y: 22.5 }; // коридор у двери логова: к оперативнику ведёт дверь (16,22)
/** Рамка, в которой 4 преследователя стояли 1380 тиков (ревью вехи). */
const WEDGE = { x0: 19.8, x1: 20.3, y0: 23.1, y1: 23.8 };
/** Неподвижность за тик, кл (как в детекторе простоя game-designer). */
const STILL = 0.0005;

const hyp = (dx, dy) => Math.sqrt(dx * dx + dy * dy);
const bbox = (pts) => hyp(Math.max(...pts.map((q) => q.x)) - Math.min(...pts.map((q) => q.x)), Math.max(...pts.map((q) => q.y)) - Math.min(...pts.map((q) => q.y)));

export function runPathBodiesProbe(R, L, m) {
  const { S, state, stepSim, ofKind, god, dist, teleport, arenaOf, makeNoise, REID } = L;
  const { PUPPETEER, ENEMIES } = S;
  const NUDGE = PUPPETEER.wakeByNudgeTicks;
  const { createAiState } = m.ai;
  const { PathFields, STEP_NONE, stepDx, stepDy } = m.path;
  const range = ENEMIES.puppet.melee.rangeCells;
  R.section(`Регрессия ИИ: тела союзников на пути — ожидание, обход, подъём толчком (SUMWOLF-47; PUPPETEER.wakeByNudgeTicks = ${NUDGE})`);

  /** Рейд с пропуском яруса 2 и открытой дверью логова. */
  const lair = (seed) => {
    const s = state(seed);
    s.players[0].passTiers.push(2);
    s.doors.open(s.doors.at(16, 22), 1);
    return s;
  };
  const livePuppets = (s) => ofKind(s, 'puppet').filter((e) => !e.dead);
  const active = (s) => livePuppets(s).filter((e) => e.puppetState === 'active');
  const inWedge = (e) => e.x >= WEDGE.x0 && e.x <= WEDGE.x1 && e.y >= WEDGE.y0 && e.y <= WEDGE.y1;
  const inReach = (s, e) => dist(e, s.players[0]) <= range + 0.01;
  /** Идти со скоростью 3 кл/с через точки маршрута (как проба поводка). */
  const walkerTo = (s, pts) => {
    const speed = 3 / 60;
    let i = 0;
    return () => {
      if (i >= pts.length) return true;
      const [tx, ty] = pts[i];
      const dx = tx - s.players[0].x;
      const dy = ty - s.players[0].y;
      const d = hyp(dx, dy);
      if (d <= speed) {
        s.players[0].x = tx;
        s.players[0].y = ty;
        i++;
        return i >= pts.length;
      }
      s.players[0].x += (dx / d) * speed;
      s.players[0].y += (dy / d) * speed;
      return false;
    };
  };

  // ── 0. Поле обхода (юнит): занятая клетка — в сторону; обхода нет — STEP_NONE ──
  if (typeof PathFields.prototype.nextStepAroundAllies !== 'function') {
    R.ok('поле обхода nextStepAroundAllies (path.ts) есть в sim', false, 'на этом дереве поля обхода нет');
  } else {
    const occ = (s, cells) => {
      const grid = new Uint8Array(s.map.width * s.map.height);
      for (const [x, y] of cells) grid[y * s.map.width + x] = 1;
      return grid;
    };
    const open = arenaOf(9, 5, [], [], 1, 2, REID).s; // свободное поле 7×3
    const op = new PathFields(open.map, open.doors);
    const empty = occ(open, []);
    const free = op.nextStep(1, 2, 7, 2);
    const grid = occ(open, [[4, 2]]); // союзник на прямой
    const around = op.nextStepAroundAllies(1, 2, 7, 2, grid, 1);
    // Идём по полю обхода до цели: маршрут обязан обойти (4,2) и дойти.
    const route = [[1, 2]];
    let x = 1;
    let y = 2;
    let reached = false;
    for (let i = 0; i < 16 && !reached; i++) {
      const d = op.nextStepAroundAllies(x, y, 7, 2, grid, 1);
      if (d === STEP_NONE) break;
      x += stepDx(d);
      y += stepDy(d);
      route.push([x, y]);
      if (x === 7 && y === 2) reached = true;
    }
    R.ok(`поле обхода: союзник в (4,2) на прямой — маршрут ${route.map((c) => c.join(',')).join(' → ')} обходит его и доходит до цели`,
      reached && !route.some((c) => c[0] === 4 && c[1] === 2) && around !== free && route.length <= 10, `шаг из (1,2): путь ${free}, обход ${around}`);
    R.ok('занятых клеток нет (другой такт занятия) — поле обхода совпадает с полем пути', op.nextStepAroundAllies(1, 2, 7, 2, empty, 7) === free && op.nextStepAroundAllies(3, 2, 7, 2, empty, 7) === op.nextStep(3, 2, 7, 2), '');
    grid[2 * open.map.width + 4] = 0;
    R.ok('клетка освободилась и такт занятия сменился — поле обхода пересчитано (кэш живёт один такт)', op.nextStepAroundAllies(1, 2, 7, 2, grid, 2) === free, `шаг ${op.nextStepAroundAllies(1, 2, 7, 2, grid, 2)}`);

    const gate = arenaOf(7, 5, [[3, 2, 1, 3]], [], 1, 1, REID).s; // перегородка x=3, проход один — (3,1)
    const gp = new PathFields(gate.map, gate.doors);
    R.ok('проход единственный и занят союзником — обхода нет (STEP_NONE)', gp.nextStepAroundAllies(1, 1, 5, 1, occ(gate, [[3, 1]]), 1) === STEP_NONE, '');
    R.ok('тот же проход свободен (другой такт) — поле ведёт через него', gp.nextStepAroundAllies(1, 1, 5, 1, occ(gate, []), 2) !== STEP_NONE && gp.nextStepAroundAllies(1, 1, 5, 1, occ(gate, []), 2) === gp.nextStep(1, 1, 5, 1), '');

    const corr = arenaOf(11, 3, [], [], 2, 1, REID, '', { x: 1.5, y: 1.5 }).s; // коридор шириной в клетку (открыта y=1)
    const cp = new PathFields(corr.map, corr.doors);
    const plug = occ(corr, [[5, 1]]);
    R.ok('коридор в клетку, союзник посередине: с востока обхода нет, с запада путь до него', cp.nextStepAroundAllies(7, 1, 1, 1, plug, 1) === STEP_NONE && cp.nextStepAroundAllies(3, 1, 1, 1, plug, 1) === 2, `из (7,1): ${cp.nextStepAroundAllies(7, 1, 1, 1, plug, 1)}, из (3,1): ${cp.nextStepAroundAllies(3, 1, 1, 1, plug, 1)}`);
    R.ok('враг сам в занятой клетке (втроём в одной): шаг к свободному соседу, ближайшему к цели', cp.nextStepAroundAllies(5, 1, 1, 1, plug, 2) === 2, `шаг ${cp.nextStepAroundAllies(5, 1, 1, 1, plug, 2)}`);
    R.ok('цель — сама занятая клетка: к стоящему там союзнику идут вплотную', cp.nextStepAroundAllies(7, 1, 5, 1, plug, 3) === 2, `шаг ${cp.nextStepAroundAllies(7, 1, 5, 1, plug, 3)}`);
  }

  // ── 1. (а) Очередь за бьющей куклой: ждёт кадром простоя, а не топчется ──
  {
    const s = lair(1);
    s.wavesOrdered.add('ante-room');
    s.wavesOrdered.add('wave-1');
    teleport(s, DOOR_CORRIDOR.x, DOOR_CORRIDOR.y, WEST);
    const log = new Map();
    let firstMelee = null;
    for (let t = 0; t < 60 * 30 && (firstMelee === null || t < firstMelee + 1200); t++) {
      stepSim(s, []);
      god(s);
      if (firstMelee === null && active(s).some((e) => inReach(s, e))) firstMelee = t;
      for (const e of active(s)) {
        if (!log.has(e.id)) log.set(e.id, []);
        log.get(e.id).push({ x: e.x, y: e.y, walk: e.anim === 'walk' ? 1 : 0, far: inReach(s, e) ? 0 : 1, goal: e.ai.mode !== 'patrol' ? 1 : 0 });
      }
      if (s.outcome !== undefined) break;
    }
    // Кукла вне радиуса удара — в очереди за бьющей: её кадр обязан быть простоем.
    // Отрезок ожидания — ХВОСТ лога куклы, где она вне радиуса удара и не сдвигается
    // (менее 0,0005 кл за тик). Подход к очереди в отрезок не входит: кукла, чей
    // поиск истёк, идёт по приказу Кукловода (В-18, SUMWOLF-141) и подходит к
    // очереди на ходу — окно «последние 1200 тиков» целиком захватывало её подход
    // (ходьба 137 из 1200, рамка 6,1 кл), хотя в очереди она ждёт кадром простоя.
    // Ждёт она С ЦЕЛЬЮ: до правила это окно закрывала кукла, оставшаяся без цели
    // стоять в 8,5 кл от оперативника (patrol, walk 0 из 1200) — не очередь вовсе.
    let waiting = 0;
    let waitingWalk = 0;
    let waitingBox = NaN;
    let waitingGoalless = 0;
    let waitingId = null;
    for (const [id, pts] of log) {
      let start = pts.length;
      while (start > 0 && pts[start - 1].far === 1 && (start < 2 || hyp(pts[start - 1].x - pts[start - 2].x, pts[start - 1].y - pts[start - 2].y) < STILL)) start--;
      const w = pts.slice(start);
      if (w.length < 300 || w.length <= waiting) continue;
      waiting = w.length;
      waitingWalk = w.reduce((a, p) => a + p.walk, 0);
      waitingBox = bbox(w);
      waitingGoalless = w.filter((p) => p.goal === 0).length;
      waitingId = id;
    }
    R.ok(`очередь у двери логова: первый удар в ближнем на тике ${firstMelee} (на HEAD до правки — 224)`, firstMelee !== null && firstMelee <= 300, `${firstMelee}`);
    R.ok(`кукла вне радиуса удара (#${waitingId}) с целью ждёт кадром простоя: последний неподвижный отрезок — ходьба ${waitingWalk} из ${waiting} тиков, рамка ${waitingBox.toFixed(3)} кл, без цели в нём ${waitingGoalless} тиков (до правки — walk 1200 из 1200 в рамке 0,06)`,
      waitingId !== null && waiting >= 300 && waitingWalk <= waiting * 0.02 && waitingBox <= 0.12 && waitingGoalless === 0, '');
  }

  // ── 2. (б) Проход (19,23): клин за лежащей куклой разрешается ──
  {
    const first = [];
    const lyingAfter = [];
    let worstStreak = 0;
    let maxInWedge = 0;
    const SEEDS = 6;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const s = lair(seed);
      s.wavesOrdered.add('ante-room');
      s.wavesOrdered.add('wave-1');
      teleport(s, POCKET.x, POCKET.y, WEST);
      const lying = s.entities.find((e) => e.id === 23); // кукла wave-3 в (19,5; 23,5)
      let firstMelee = null;
      let streak = 0;
      for (let t = 0; t < 60 * 20; t++) {
        stepSim(s, []);
        god(s);
        const act = active(s);
        if (firstMelee === null && act.some((e) => inReach(s, e))) firstMelee = t;
        const wedged = act.filter(inWedge).length;
        maxInWedge = Math.max(maxInWedge, wedged);
        // Клин: кто-то в рамке, и никто ещё не подошёл к оперативнику ближе 2 кл.
        if (wedged > 0 && !act.some((e) => dist(e, s.players[0]) < 2)) streak++;
        else streak = 0;
        worstStreak = Math.max(worstStreak, streak);
        if (firstMelee !== null && t > firstMelee + 120) break;
        if (s.outcome !== undefined) break;
      }
      first.push(firstMelee);
      lyingAfter.push(lying.puppetState + (s.wavesOrdered.has('wave-3') ? '+приказ' : ''));
    }
    const worst = Math.max(...first.map((t) => t ?? Infinity));
    R.ok(`проход (19,23): оперативник в кармане (${POCKET.x}; ${POCKET.y}), 4 активные куклы при потолке — преследователи доходят до ближнего боя за ${first.map((t) => t ?? 'НЕТ').join('/')} тиков (до правки — НЕТ за 30 с во всех сидах)`,
      first.every((t) => t !== null) && worst <= 60 * 8, `худший ${worst}`);
    const bound = NUDGE + PUPPETEER.puppetRiseTicks + 120;
    R.ok(`клин в рамке (${WEDGE.x0}–${WEDGE.x1}; ${WEDGE.y0}–${WEDGE.y1}) держится не дольше подъёма толчком: длиннейший ${worstStreak} тиков ≤ ${bound} (до правки — 1380 и дольше; в рамке стояло до ${maxInWedge} тел)`,
      worstStreak <= bound, '');
    R.ok(`лежащая кукла #23: состояния после сцены — ${lyingAfter.join(' | ')} (волна wave-3 не приказана: подъём — не приказ волны)`, lyingAfter.every((q) => !q.includes('приказ')), '');
  }

  // ── 3. (в) Кукловод у цели поводка в стене: стоит, а не дрожит на углу ──
  {
    // Маршрут C2 пробы поводка (SUMWOLF-49): вход в карман на 3 с, слот 1 с, юг за угол, затем коридор (15,3; 25,5).
    const out = [];
    const SEEDS = 4;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const s = lair(seed);
      const b = s.boss;
      teleport(s, 15.3, 21.5);
      const wIn = walkerTo(s, [[16.5, 22.5], [18.3, 22.5]]);
      const wOut = walkerTo(s, [[16.5, 22.5], [15.3, 22.5]]);
      const wFar = walkerTo(s, [[15.3, 25.5]]);
      let phase = 'in';
      let hold = 0;
      let farSince = null;
      let maxD = 0;
      const pts = [];
      for (let t = 0; t < 60 * 40; t++) {
        if (t > 70) {
          if (phase === 'in') {
            if (wIn()) hold++;
            if (hold > 180) {
              phase = 'slot';
              hold = 0;
            }
          } else if (phase === 'slot') {
            if (wOut()) hold++;
            if (hold > 240) phase = 'far';
          } else if (wFar() && farSince === null) {
            farSince = t;
          }
        }
        stepSim(s, []);
        god(s);
        maxD = Math.max(maxD, dist(b, s.puppeteerPost));
        if (farSince !== null && t >= farSince + 60 * 10) pts.push({ x: b.x, y: b.y, walk: b.anim === 'walk' ? 1 : 0 });
        if (s.outcome !== undefined) break;
      }
      out.push({ pts, maxD, farSince });
    }
    const tail = out.flatMap((o) => o.pts);
    R.ok(`Кукловод у цели поводка в стене (маршрут C2, оперативник в коридоре у (15,3; 25,5)): стоит — рамка ${bbox(tail).toFixed(3)} кл, ходьба ${tail.filter((p) => p.walk).length} из ${tail.length} тиков за 10 с (до правки — дрожь ±0,02: рамка 0,04, walk каждый тик)`,
      tail.length >= 60 * 10 && tail.filter((p) => p.walk).length <= tail.length * 0.05 && bbox(tail) <= 0.05, '');
    R.ok(`…и не выходит за поводок: максимум ${Math.max(...out.map((o) => o.maxD)).toFixed(3)} кл от поста ≤ ${PUPPETEER.leashRadiusCells + 0.05} (до правки — 3,30; допуск пробы поводка В-14 +0,35)`,
      out.every((o) => o.farSince !== null) && Math.max(...out.map((o) => o.maxD)) <= PUPPETEER.leashRadiusCells + 0.05, '');
  }

  // ── 4. Лежащая кукла в коридоре: союзник поднимает её вне потолка активных ──
  /** Коридор в клетку: кукла wave-1 затыкает проход, идущая к цели — за ней, три «активные» стоят сзади (потолок занят). */
  const plugged = (seed, bossDead = false) => {
    const spawns = [
      { kind: 'puppet', x: 7.5, y: 1.5, wave: 'wave-1' },
      { kind: 'puppet', x: 9.5, y: 1.5, insurance: true },
      { kind: 'puppet', x: 10.5, y: 1.5, insurance: true },
      { kind: 'puppet', x: 11.5, y: 1.5, insurance: true },
      { kind: 'puppet', x: 12.5, y: 1.5, insurance: true },
    ];
    const { s } = arenaOf(14, 3, [], spawns, 3, 1, seed, '', { x: 1.5, y: 1.5 });
    s.bossDead = bossDead;
    const [lying, chaser, ...parked] = ofKind(s, 'puppet');
    // Идущая к цели активна с первого тика; остальные подняты и стоят без цели.
    for (const p of [chaser, ...parked]) {
      p.puppetState = 'active';
      p.ai = createAiState();
    }
    chaser.ai.mode = 'chase';
    chaser.ai.knowsPlayer = true;
    chaser.ai.knownX = s.players[0].x;
    chaser.ai.knownY = s.players[0].y;
    return { s, lying, chaser };
  };
  const runPlugged = (s, lying, chaser, ticks) => {
    let contact = null;
    let rise = null;
    let firstMelee = null;
    const orig = s.hitPlayer;
    let hits = 0;
    s.hitPlayer = (d, ia, fx, fy, ps) => {
      hits++;
      return orig(d, ia, fx, fy, ps);
    };
    for (let t = 0; t < ticks; t++) {
      stepSim(s, []);
      god(s);
      if (contact === null && dist(chaser, lying) <= 0.65) contact = t;
      if (rise === null && lying.puppetState !== 'dormant') rise = t;
      if (firstMelee === null && hits > 0) firstMelee = t;
      if (s.outcome !== undefined) break;
    }
    s.hitPlayer = orig;
    return { contact, rise, firstMelee };
  };
  {
    const { s, lying, chaser } = plugged(REID);
    const cap = PUPPETEER.maxActivePuppets;
    R.ok(`потолок активных занят: ${m.boss.activePuppetCount(s)} из ${cap} — по близости лежащую куклу не поднять (она в ${dist(lying, s.players[0]).toFixed(1)} кл: дальше радиуса подъёма ${PUPPETEER.puppetRiseRadiusCells})`,
      m.boss.activePuppetCount(s) === cap && lying.puppetState === 'dormant' && dist(lying, s.players[0]) > PUPPETEER.puppetRiseRadiusCells, '');
    const early = runPlugged(s, lying, chaser, 60);
    R.ok(`первое время упора лежащая кукла лежит (сразу не поднимают): контакт идущей на тике ${early.contact}`, early.rise === null && early.contact !== null && early.contact < 45, `подъём на тике ${early.rise}`);
    const r = runPlugged(s, lying, chaser, 60 * 10);
    const since = r.rise === null || early.contact === null ? null : r.rise + 60 - early.contact;
    R.ok(`союзник упирается суммарно ${NUDGE} тиков — кукла поднята: подъём через ${since} тиков после контакта (допуск ±2)`, since !== null && Math.abs(since - NUDGE) <= 2, `${since}`);
    R.ok(`подъём вне потолка: активных ${m.boss.activePuppetCount(s)} > ${cap}; приказа волн нет (wave-1 не приказана)`, m.boss.activePuppetCount(s) >= cap + 1 && !s.wavesOrdered.has('wave-1'), `активных ${m.boss.activePuppetCount(s)}, волны ${[...s.wavesOrdered].join(',') || '—'}`);
    R.ok(`проход свободился: идущая кукла бьёт в ближнем на тике ${r.firstMelee} (≤ 480; до правки — никогда)`, r.firstMelee !== null && r.firstMelee <= 480, '');
  }
  {
    // После гибели Кукловода — пока кукла боеспособна без приказов ([К] riseWithoutOrders).
    const { s, lying, chaser } = plugged(REID, true);
    const r = runPlugged(s, lying, chaser, 60 * 6);
    R.ok('Кукловод погиб: активная кукла поднимает лежащую толчком ([К] riseWithoutOrders = true)', r.rise !== null && r.firstMelee !== null, `подъём на тике ${r.rise}`);
    const flag = PUPPETEER.riseWithoutOrders;
    PUPPETEER.riseWithoutOrders = false;
    let negative = null;
    try {
      const q = plugged(REID, true);
      negative = runPlugged(q.s, q.lying, q.chaser, 60 * 6);
    } finally {
      PUPPETEER.riseWithoutOrders = flag;
    }
    R.ok('…и не поднимает при [К] riseWithoutOrders = false: лежащая кукла лежит все 6 с', negative.rise === null && negative.firstMelee === null, `подъём на тике ${negative.rise}`);
    R.ok('флаг [К] возвращён', PUPPETEER.riseWithoutOrders === true, '');
  }

  // ── 5. Очередь за идущим к цели: ждут на месте, не отступают ──
  {
    const at = (x, y) => ({ kind: 'raider', x, y, angle: WEST });
    const { s } = arenaOf(14, 3, [], [at(5.5, 1.5), at(7.5, 1.5)], 2, 1, REID, '', { x: 1.5, y: 1.5 });
    const [lead, follow] = ofKind(s, 'raider');
    const pts = [];
    for (let t = 0; t < 60 * 8; t++) {
      stepSim(s, []);
      god(s);
      if (t >= 60 * 4) pts.push({ x: follow.x, y: follow.y, walk: follow.anim === 'walk' ? 1 : 0 });
      if (s.outcome !== undefined) break;
    }
    R.ok(`очередь в коридоре: передний бьёт в ближнем (${dist(lead, s.players[0]).toFixed(2)} кл), задний ждёт на месте — рамка ${bbox(pts).toFixed(3)} кл, ходьба ${pts.filter((p) => p.walk).length} из ${pts.length} (до правки — топтание: walk каждый тик)`,
      inReach(s, lead) && pts.length >= 240 && bbox(pts) <= 0.03 && pts.filter((p) => p.walk).length <= pts.length * 0.02, '');
    R.ok(`задний не отступает и не лезет вперёд: в ${dist(follow, s.players[0]).toFixed(2)} кл от оперативника, в ${dist(follow, lead).toFixed(2)} от переднего (контакт 0,6)`, dist(follow, lead) >= 0.59 && dist(follow, lead) <= 0.75 && dist(follow, s.players[0]) < 3, '');
  }

  // ── 6. Взаимоуступ у горловины: двое с разных сторон прохода не запирают друг друга ──
  {
    const SEEDS = 6;
    const passed = [];
    let deadlocked = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      // Перегородка x=6 с единственным проходом (6,4); рейдеры симметрично к нему, лицом на восток.
      const at = (x, y) => ({ kind: 'raider', x, y, angle: 0 });
      const { s } = arenaOf(13, 9, [[6, 1, 1, 3], [6, 5, 1, 3]], [at(9.5, 3.5), at(9.5, 5.5)], 2, 4, seed, '', { x: 10.5, y: 7.5 });
      const pair = ofKind(s, 'raider');
      makeNoise(s, s.players[0].x, s.players[0].y, 40);
      let first = null;
      const log = pair.map(() => []);
      for (let t = 0; t < 60 * 10; t++) {
        stepSim(s, []);
        god(s);
        pair.forEach((e, i) => log[i].push({ x: e.x, y: e.y }));
        if (first === null && pair.some((e) => dist(e, s.players[0]) <= ENEMIES.raider.melee.rangeCells + 0.9)) first = t;
        if (s.outcome !== undefined) break;
      }
      passed.push(first);
      // Оба стоят неподвижно (рамка 0,05 за 3 с) и оба не дошли до оперативника — взаимная блокировка.
      const stuck = log.every((pts) => bbox(pts.slice(-180)) <= 0.05) && pair.every((e) => dist(e, s.players[0]) > 4);
      if (stuck) deadlocked++;
    }
    const worst = Math.max(...passed.map((t) => t ?? Infinity));
    R.ok(`горловина в клетку, двое с разных сторон: ближний бой достигнут за ${passed.map((t) => t ?? 'НЕТ').join('/')} тиков во всех ${SEEDS} сидах (≤ 6 с)`, passed.every((t) => t !== null) && worst <= 60 * 6, `худший ${worst}`);
    R.ok(`взаимной блокировки нет: ни в одном сиде оба не стоят неподвижно, не дойдя до оперативника (${deadlocked} из ${SEEDS})`, deadlocked === 0, '');
  }

  // ── 7. Детерминизм: тот же сид и команды — то же состояние ──
  {
    const run = () => {
      const s = lair(3);
      s.wavesOrdered.add('ante-room');
      s.wavesOrdered.add('wave-1');
      teleport(s, POCKET.x, POCKET.y, WEST);
      for (let t = 0; t < 60 * 12; t++) {
        stepSim(s, []);
        god(s);
      }
      return JSON.stringify(s.entities.filter((e) => e.enemy !== null).map((e) => [e.id, e.x, e.y, e.angle, e.anim, e.puppetState, e.hp])) + JSON.stringify([s.players[0].x, s.players[0].y, s.tick, [...s.wavesOrdered]]);
    };
    const a = run();
    const b = run();
    R.ok('детерминизм: два прогона сцены (19,23) с одним сидом дают побайтно одно состояние', a === b, '');
  }
}
