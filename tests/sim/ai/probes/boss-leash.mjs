// Регрессия SUMWOLF-49. Проба поводка Кукловода: PUPPETEER.leashRadiusCells от
// поста (точка спавна) — и в погоне, и в поиске. Сценарии спеки §6.5: вход в
// карман прохода и отход двумя маршрутами; шум перед закрытой дверью; полный бой
// в зале. (Перенос пробы sim-dev tmp/sim-dev-ai/probe-boss.mjs без изменений
// проверок; сиды сокращены с 12 до 6 там, где выборка квантилей.)
export function runBossLeashProbe(R, L) {
  const { S, state, stepSim, makeNoise, teleport, hit, dist, quant, god, createRaidMap } = L;
  const { PUPPETEER, WEAPONS } = S;
  const LEASH = PUPPETEER.leashRadiusCells;
  R.section(`Регрессия ИИ: поводок Кукловода — leashRadiusCells=${LEASH} (SUMWOLF-49)`);
  /** Рейд с открытым пропуском яруса 2 (дверь логова открывается USE-ом или прямо). */
  const mk = (seed) => {
    const s = state(seed);
    s.players[0].passTiers.push(2);
    return s;
  };
  const POST = (s) => s.puppeteerPost;
  const dPost = (b, s) => dist(b, POST(s));
  const SEEDS = 6;
  /** Идти со скоростью 3 кл/с через точки маршрута. */
  const walkerTo = (s, pts) => {
    const speed = 3 / 60;
    let i = 0;
    return () => {
      if (i >= pts.length) return true;
      const [tx, ty] = pts[i];
      const dx = tx - s.players[0].x;
      const dy = ty - s.players[0].y;
      const d = Math.hypot(dx, dy);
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

  // ── 0. Пост — точка спавна Кукловода; хранится состоянием и не следует за ним ──
  {
    const s = mk(1);
    const post = { ...POST(s) };
    const spawn = createRaidMap().spawns.find((e) => e.kind === 'puppeteer');
    s.boss.x += 1;
    s.boss.y += 1;
    R.ok(`пост Кукловода — точка спавна (${post.x}; ${post.y}); хранится состоянием и не следует за ним`,
      post.x === spawn.x && post.y === spawn.y && POST(s).x === post.x && POST(s).y === post.y,
      `после сдвига Кукловода пост (${POST(s).x}; ${POST(s).y})`);
    const raid = createRaidMap();
    const q = state(1, { ...raid, spawns: raid.spawns.filter((e) => e.kind !== 'puppeteer') });
    R.ok('Рейд без Кукловода (фикстуры смоуков): поста нет — null', q.boss === null && q.puppeteerPost === null, `boss ${q.boss}, пост ${q.puppeteerPost}`);
  }

  // ── 1. Поводок читается в обеих ветках moveByMode: поиск и погоня ──
  {
    // 1а. ПОИСК (белый ящик): известная позиция в коридоре, в 8–12 кл от поста; прямой видимости с поста нет.
    const s = mk(1);
    const b = s.boss;
    s.doors.open(s.doors.at(16, 22), 1);
    teleport(s, 15.3, 17.5);
    b.ai.knowsPlayer = true;
    b.ai.knownX = 15.3;
    b.ai.knownY = 17.5;
    b.ai.mode = 'search';
    b.ai.searchUntilTick = 60 * 60;
    let maxD = 0;
    let searchTicks = 0;
    for (let t = 0; t < 60 * 12; t++) {
      if (t === 60 * 6) {
        b.ai.knownX = 15.3;
        b.ai.knownY = 29.5;
        b.ai.mode = 'search';
        b.ai.searchUntilTick = s.tick + 60 * 60;
      }
      stepSim(s, []);
      god(s);
      if (b.ai.mode === 'search') searchTicks++;
      maxD = Math.max(maxD, dPost(b, s));
    }
    R.ok(`поиск: известная позиция в 8–12 кл — Кукловод отходит от поста не более чем на ${maxD.toFixed(2)} кл (${searchTicks} тиков поиска; без поводка — до 8,0)`,
      searchTicks > 60 * 10 && maxD <= LEASH + 0.05, '');
    // 1б. ПОГОНА с движением (чёрный ящик): оперативника видит кукла, а сам Кукловод — нет (простенок (19,22)).
    const maxima = [];
    let chaseTicks = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const q = mk(seed);
      const bo = q.boss;
      q.doors.open(q.doors.at(16, 22), 1);
      teleport(q, 17.5, 21.5); // север кармана прохода: с поста не виден, кукле wave-3 (19,5; 23,5) — виден
      let max = 0;
      for (let t = 0; t < 60 * 8; t++) {
        stepSim(q, []);
        god(q);
        if (bo.ai.mode === 'chase' && !q.lineOfSightToTarget(q.players[0], bo.x, bo.y)) {
          chaseTicks++;
          max = Math.max(max, dPost(bo, q));
        }
      }
      maxima.push(max);
    }
    R.ok(`погоня без собственной видимости (глаза кукол): Кукловод идёт на известную позицию не дальше ${Math.max(...maxima).toFixed(2)} кл от поста за ${chaseTicks} тиков погони в ${SEEDS} сидах (без поводка — 8,0)`,
      chaseTicks > 60 && Math.max(...maxima) <= LEASH + 0.3, `медиана ${quant(maxima, 0.5).toFixed(2)}`);
  }

  // ── 2. Вход в карман прохода (3 с) и отход двумя маршрутами ──
  {
    const ROUTES = {
      'C1: вход 3 с → отход через слот двери на север': false,
      'C2: вход 3 с → слот 1 с → юг за угол': true,
    };
    for (const [name, south] of Object.entries(ROUTES)) {
      const out = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        const s = mk(seed);
        const b = s.boss;
        s.doors.open(s.doors.at(16, 22), 1);
        teleport(s, 15.3, 21.5);
        const wIn = walkerTo(s, [[16.5, 22.5], [18.3, 22.5]]);
        const wOut = walkerTo(s, south ? [[16.5, 22.5], [15.3, 22.5]] : [[16.5, 22.5], [15.3, 22.5], [15.3, 17.5]]);
        const wFar = walkerTo(s, [[15.3, 25.5]]);
        let phase = 'in';
        let hold = 0;
        let maxD = 0;
        let pocket = false;
        let left = false;
        let doorway = false;
        let minX = 99;
        for (let t = 0; t < 60 * 40; t++) {
          if (t > 70) {
            if (phase === 'in') {
              if (wIn()) hold++;
              if (hold > 180) phase = south ? 'slot' : 'out';
            } else if (phase === 'slot') {
              if (wOut()) hold++;
              if (hold > 240) phase = 'far';
            } else if (phase === 'out') wOut();
            else wFar();
          }
          stepSim(s, []);
          god(s);
          maxD = Math.max(maxD, dPost(b, s));
          minX = Math.min(minX, b.x);
          if (b.x < 19 && b.y >= 21 && b.y < 24) pocket = true; // карман прохода — клетки (17..18, 21..23)
          if (b.x < 17) left = true; // вышел из логова
          if (b.x < 17 && b.x > 14) doorway = true; // встал в дверном проёме
          if (s.outcome !== undefined) break;
        }
        out.push({ maxD, minX, pocket, left, doorway });
      }
      const pocketN = out.filter((o) => o.pocket).length;
      const doorwayN = out.filter((o) => o.doorway).length;
      R.ok(`${name}: Кукловод не входит в карман прохода (${pocketN}/${SEEDS}) и не выходит в дверной проём логова (${doorwayN}/${SEEDS}) — без поводка ${SEEDS}/${SEEDS} и ${SEEDS}/${SEEDS}`,
        pocketN === 0 && doorwayN === 0 && out.every((o) => !o.left),
        `мин. x ${Math.min(...out.map((o) => o.minX)).toFixed(1)} (горловина — x = 19–20)`);
      const maxAll = Math.max(...out.map((o) => o.maxD));
      // Допуск +0,05: после поля пути (SUMWOLF-47) Кукловод доходит до точки на
      // окружности поводка — 2,98–3,00 кл. Прежний допуск +0,35 (сдвиг замера
      // телом 0,3, [К] В-16) снят: цель шага теперь точно на окружности.
      R.ok(`${name}: максимальное удаление от поста ${maxAll.toFixed(2)} кл (медиана ${quant(out.map((o) => o.maxD), 0.5).toFixed(2)}; спека — 3,0; без поводка 8,0)`,
        maxAll <= LEASH + 0.05, '');
    }
  }

  // ── 3. Шум перед закрытой дверью логова ──
  {
    const out = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const s = mk(seed);
      const b = s.boss;
      teleport(s, 15.3, 22.5);
      let maxD = dPost(b, s);
      for (let t = 0; t < 60 * 6; t++) {
        if (t === 30 || t === 54) makeNoise(s, 15.3, 22.5, WEAPONS.persival.noiseRadiusCells);
        stepSim(s, []);
        god(s);
      }
      const pre = dPost(b, s);
      s.doors.open(s.doors.at(16, 22), s.tick);
      const w = walkerTo(s, [[15.3, 21.5], [16.5, 22.5], [18.3, 22.5]]);
      for (let t = 0; t < 60 * 6; t++) {
        if (t > 70) w();
        stepSim(s, []);
        god(s);
        maxD = Math.max(maxD, dPost(b, s));
      }
      out.push({ pre, maxD });
    }
    R.ok(`два выстрела в коридоре за закрытой дверью: через 6 с Кукловод в ${quant(out.map((o) => o.pre), 0.5).toFixed(2)} кл от поста, максимум ${Math.max(...out.map((o) => o.pre)).toFixed(2)} (без поводка 2,66 — у стены логова; до переноса поста было 2,98 / без поводка 4,06 — у горловины)`,
      Math.max(...out.map((o) => o.pre)) <= LEASH + 0.05, '');
    R.ok(`…и после входа оперативника — не дальше ${Math.max(...out.map((o) => o.maxD)).toFixed(2)} кл от поста`,
      Math.max(...out.map((o) => o.maxD)) <= LEASH + 0.3, '');
  }

  // ── 4. Полный бой в зале: поводок бой не меняет (В-3) ──
  {
    const LOOP = [[18.3, 22.5], [22.5, 23.5], [26.5, 24.5], [26.5, 27.5], [21.5, 27.5], [18.3, 27.5], [18.3, 24.5], [22.5, 23.5]];
    const judge = { piercing: WEAPONS.judge.piercing, piercesSlaveShield: false, painBonusPct: 0 };
    const out = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const s = mk(seed);
      const b = s.boss;
      s.doors.open(s.doors.at(16, 22), 1);
      teleport(s, 15.3, 21.5);
      const w = walkerTo(s, LOOP);
      let nextShot = 0;
      let losTicks = 0;
      let maxD = 0;
      const active = () => s.entities.filter((e) => e.kind === 'puppet' && !e.dead && e.puppetState !== 'dormant');
      for (let t = 0; t < 60 * 180; t++) {
        if (t > 70) w();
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
        if (s.lineOfSightToTarget(s.players[0], b.x, b.y)) losTicks++;
        maxD = Math.max(maxD, dPost(b, s));
        if (b.dead || s.outcome !== undefined) break;
      }
      out.push({ t: s.tick / 60, losPct: (100 * losTicks) / s.tick, maxD, dead: b.dead });
    }
    R.ok(`полный бой (без промахов, «Судья», неуязвимый оперативник): Кукловод погибает во всех ${SEEDS} сидах — медиана ${quant(out.map((o) => o.t), 0.5).toFixed(0)} с (факт; до переноса поста — 70 с)`,
      out.every((o) => o.dead), `${Math.min(...out.map((o) => o.t)).toFixed(0)}–${Math.max(...out.map((o) => o.t)).toFixed(0)} с`);
    R.ok(`прямая видимость до Кукловода — ${quant(out.map((o) => o.losPct), 0.5).toFixed(0)} % времени боя (факт; до переноса — 93 %): поводок бой в зале не меняет`,
      quant(out.map((o) => o.losPct), 0.5) >= 85, '');
    R.ok(`смещение в бою внутри зала — максимум ${Math.max(...out.map((o) => o.maxD)).toFixed(2)} кл от поста (факт; до переноса — 2,30; в зале поводок не стесняет)`,
      Math.max(...out.map((o) => o.maxD)) <= LEASH + 0.05, '');
  }
}
