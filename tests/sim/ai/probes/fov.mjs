// Регрессия SUMWOLF-45. Поле зрения настороженного: alertFovDeg 220 у рейдера и
// солдата (кукла и Кукловод — 360); три условия взгляда: взгляд по известной
// позиции, замирание у цели, солдат на манёвре смотрит на цель. Арены —
// открытые площадки с рамкой стен. (Перенос пробы sim-dev
// tmp/sim-dev-ai/probe-fov.mjs без изменений проверок.)
export function runFovProbe(R, L) {
  const { S, stepSim, makeNoise, seesTargetHimself, teleport, arena, snapshotOf, god, REID } = L;
  const { ENEMIES, COMBAT } = S;
  const DEG = 180 / Math.PI;
  const HEAR = COMBAT.hearingDelayTicks;
  R.section(`Регрессия ИИ: поле зрения — alertFovDeg ${ENEMIES.raider.alertFovDeg}/${ENEMIES.soldier.alertFovDeg}/${ENEMIES.puppet.alertFovDeg}/${ENEMIES.puppeteer.alertFovDeg} (SUMWOLF-45)`);

  /** Угол (градусы, 0..180) между взглядом врага и направлением на оперативника. */
  const offDeg = (s, e) => Math.abs(Math.atan2(Math.sin(Math.atan2(s.players[0].y - e.y, s.players[0].x - e.x) - e.angle), Math.cos(Math.atan2(s.players[0].y - e.y, s.players[0].x - e.x) - e.angle))) * DEG;

  // ── 1. Сектор настороженного: сзади слеп, сбоку и до 110° — видит ──
  {
    /** Солдат в (14,5) лицом на восток; шум на востоке (25,5) будит его на тике HEAR. Оперативник — в px, py с самого начала. */
    const woke = (px, py, kind = 'soldier') => {
      const { s, e } = arena(34, 12, [], kind, 14, 5, 0, px, py);
      e.speed = 0; // стоит: проверяем сектор, а не ходьбу
      makeNoise(s, 25.5, 5.5, 40);
      for (let t = 0; t <= HEAR; t++) {
        stepSim(s, []);
        god(s);
      } // пробуждение — на тике HEAR
      return { s, e };
    };
    for (const kind of ['soldier', 'raider']) {
      const fov = ENEMIES[kind].alertFovDeg;
      for (const [name, px, py] of [
        ['сзади, 180°', 12, 5],
        ['сзади-сбоку, ~146°', 12, 7],
        ['сзади-сбоку, ~135°', 13, 7],
        ['за краем сектора, ~117°', 13, 8],
        ['внутри сектора, ~101°', 14, 8],
        ['сбоку, 90°', 14, 9],
        ['впереди-сбоку, ~59°', 17, 9],
        ['впереди-сбоку, 45°', 18, 8],
      ]) {
        const { s, e } = woke(px, py, kind);
        const deg = offDeg(s, e);
        const seen = e.ai.knownX === s.players[0].x && e.ai.knownY === s.players[0].y;
        // Ожидание — по фактическому углу и сектору: видит ⟺ угол ≤ alertFovDeg / 2.
        const must = deg <= fov / 2;
        R.ok(`${kind}: оперативник под ${deg.toFixed(0)}° от взгляда настороженного — ${must ? 'виден' : 'не виден'} (сектор ${fov}°, слепой сектор сзади ${360 - fov}°)`,
          seen === must && e.alerted,
          `${e.ai.mode}, известная позиция (${e.ai.knownX}; ${e.ai.knownY}), оперативник (${s.players[0].x}; ${s.players[0].y})`);
      }
    }
    // Кукла и Кукловод видят на все 360° — в том числе ровно сзади.
    for (const kind of ['puppeteer']) {
      const { s, e } = woke(12, 5, kind);
      const seen = e.ai.knownX === 12.5 && e.ai.knownY === 5.5;
      // Угол от взгляда ДО пробуждения (спавн — на восток): увидев, враг уже повернулся к оперативнику.
      const before = Math.abs(Math.atan2(Math.sin(Math.atan2(5.5 - 5.5, 12.5 - 14.5) - 0), Math.cos(Math.atan2(5.5 - 5.5, 12.5 - 14.5) - 0))) * DEG;
      R.ok(`${kind}: сектор ${ENEMIES[kind].alertFovDeg}° — видит и ровно сзади (${before.toFixed(0)}° от взгляда до пробуждения)`,
        seen && before > 170, `${e.ai.mode}, видит своими глазами: ${seesTargetHimself(e, s, s.players[0], true)}`);
    }
    // Контроль поля патруля: до тревоги сзади не видит и с тем же сектором fovDeg.
    const { s: p, e: pe } = arena(34, 12, [], 'soldier', 14, 5, 0, 14, 8); // 90° сбоку: вне патрульных 110°
    stepSim(p, []);
    const { s: p2, e: pe2 } = arena(34, 12, [], 'soldier', 14, 5, 0, 17, 7); // 45°: внутри
    stepSim(p2, []);
    R.ok('поле патруля — прежние fovDeg 110°: сбоку (90°) не замечает, под 45° — замечает', !pe.alerted && pe2.alerted, `${pe.ai.mode}/${pe2.ai.mode}`);
  }

  // ── 2. Слепой сектор держится всё время поиска: подход сзади к ищущему не замечается ──
  {
    // Солдат (16,8), скорость 0; шум на востоке (34,8). Оперативник идёт с запада (12 кл сзади) до 2 кл сзади.
    let unseen = 0;
    const seenAt = [];
    const N = 30;
    for (let seed = 1; seed <= N; seed++) {
      const { s, e } = arena(44, 18, [], 'soldier', 16, 8, 0, 4, 8, seed);
      e.speed = 0;
      makeNoise(s, 34.5, 8.5, 40);
      let x = 4.5;
      let wasSeen = -1;
      let searchTicks = 0;
      for (let t = 0; t < HEAR + 60 * 6; t++) {
        if (t > 40 && x < 14.5) {
          x = Math.min(14.5, x + 3 / 60);
          teleport(s, x, 8.5);
        }
        stepSim(s, []);
        god(s);
        // «Увидел» — известная позиция совпала с истинной: так бывает только по зрению.
        if (e.ai.knownX === s.players[0].x && e.ai.knownY === s.players[0].y && wasSeen < 0) wasSeen = s.tick;
        if (e.ai.mode === 'search') searchTicks++;
      }
      // Незамечен — если ни разу не увидел; поиск при этом шёл (иначе проверка пуста).
      if (wasSeen < 0 && searchTicks > 200) unseen++;
      if (wasSeen > 0) seenAt.push(wasSeen);
    }
    R.ok(`подход сзади до 2 кл к ищущему солдату: не замечен всё время поиска (${COMBAT.enemySearchTicks} т), ${unseen} из ${N} сидов`,
      unseen === N, seenAt.length ? `замечен на тиках ${seenAt.slice(0, 5).join(', ')}` : 'ни в одном сиде');

    // Сбоку (3 кл к югу) — замечает сразу.
    let side = 0;
    for (let seed = 1; seed <= N; seed++) {
      const { s, e } = arena(44, 18, [], 'soldier', 16, 8, 0, 4, 8, seed);
      e.speed = 0;
      makeNoise(s, 34.5, 8.5, 40);
      for (let t = 0; t <= HEAR + 10; t++) {
        stepSim(s, []);
        god(s);
      }
      teleport(s, 16.5, 11.5);
      stepSim(s, []);
      if (e.ai.knownX === 16.5 && e.ai.knownY === 11.5) side++;
    }
    R.ok(`подход сбоку (3 кл, 90°): замечает первым же тиком, ${side} из ${N}`, side === N, '');
  }

  // ── 3. Удержание цели в бою: 0 потерь (chase → search) за 20 с в четырёх сценариях ──
  {
    const scen = {
      стоит: () => {},
      'стрейф ±2 кл': (p, t) => { p.y = 8.5 + 2 * Math.sin((t / 60) * Math.PI); },
      'рывок к солдату': (p, t) => { if (p.x > 16.7) p.x = Math.max(16.7, p.x - 3 / 60); },
      'круг R=6': (p, t) => {
        const a = Math.PI + (t / 60) * 0.5;
        p.x = 22.5 + 6 * Math.cos(a);
        p.y = 8.5 + 6 * Math.sin(a);
      },
    };
    for (const [name, move] of Object.entries(scen)) {
      const { s, e } = arena(44, 18, [], 'soldier', 22, 8, Math.PI, 16, 8);
      let flips = 0;
      let bursts = 0;
      let dmg = 0;
      let prevMode = e.ai.mode;
      let prevPhase = null;
      let minD = Infinity;
      for (let t = 0; t < 60 * 20; t++) {
        move(s.players[0], t);
        const hp = s.players[0].hp;
        stepSim(s, []);
        if (s.players[0].hp < hp) {
          dmg += hp - s.players[0].hp;
          s.players[0].hp = s.players[0].maxHp;
        }
        if (prevMode === 'chase' && e.ai.mode === 'search') flips++;
        prevMode = e.ai.mode;
        if (e.ai.attack !== null && e.ai.attack.phase === 'windup' && prevPhase !== 'windup') bursts++;
        prevPhase = e.ai.attack === null ? null : e.ai.attack.phase;
        minD = Math.min(minD, Math.hypot(e.x - s.players[0].x, e.y - s.players[0].y));
      }
      R.ok(`удержание цели, ${name.padEnd(14)}: потерь цели за 20 с — ${flips} (без условий взгляда при 220° — до 193)`,
        flips === 0, `очередей ${bursts}, урон до брони ${dmg}, мин. дистанция ${minD.toFixed(2)}`);
    }
  }

  // ── 4. Взгляд следует известной позиции: услышавший не разворачивается к невидимому оперативнику ──
  {
    // Солдат (16,5) лицом на восток; оперативник сзади в 2 кл; шум на востоке. После пробуждения солдат смотрит на восток.
    const { s, e } = arena(34, 12, [], 'soldier', 16, 5, 0, 14, 5);
    e.speed = 0;
    makeNoise(s, 25.5, 5.5, 40);
    for (let t = 0; t < HEAR + 1; t++) {
      stepSim(s, []);
      god(s);
    }
    const faced = Math.abs(((e.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) < 1e-9 || Math.abs(e.angle) < 1e-9;
    R.ok('услышавший смотрит на ИЗВЕСТНУЮ позицию (источник шума), а не на оперативника за спиной',
      faced && e.ai.knownX === 25.5 && !e.ai.seesPlayer,
      `угол ${e.angle.toFixed(3)}, известная (${e.ai.knownX}; ${e.ai.knownY}), видит ${e.ai.seesPlayer}`);
    // У цели взгляд замирает: ищущий ДОШЁЛ до известной позиции (обычная скорость) — стоит, взгляд не дёргает.
    {
      // Солдат (10,9) лицом на восток, обычная скорость; шум в 4 кл восточнее (14,9); оперативник в 4 кл западнее (за спиной).
      const { s, e } = arena(44, 18, [], 'soldier', 10, 9, 0, 6, 9);
      e.ai.wander.ticksLeft = 10 ** 6; // до пробуждения патруль стоит лицом на восток
      makeNoise(s, 14.5, 9.5, 40);
      const angles = new Set();
      const xs = [];
      let arrived = -1;
      for (let t = 0; t <= 330; t++) {
        stepSim(s, []);
        god(s);
        if (arrived < 0 && Math.hypot(e.x - 14.5, e.y - 9.5) < 0.1) arrived = s.tick;
        if (arrived > 0 && e.ai.mode === 'search') {
          angles.add(e.angle.toFixed(6));
          xs.push(e.x);
        }
      }
      const still = xs.length > 60 && Math.max(...xs) - Math.min(...xs) < 1e-9;
      R.ok(`ищущий дошёл до известной позиции (тик ${arrived}): до конца поиска стоит на месте, взгляд один и тот же (${xs.length} тиков у точки)`,
        arrived > 0 && angles.size === 1 && still, `разных углов ${angles.size}, размах x ${(Math.max(...xs) - Math.min(...xs)).toFixed(6)}`);
      R.ok('взгляд у цели замирает в направлении прихода — слепой сектор остаётся за спиной', Math.cos(e.angle) > 0, `угол ${e.angle.toFixed(3)}`);
    }
    // Подход сзади к пришедшему: оперативник идёт за спиной ищущего до 2 кл — не замечен до конца поиска.
    {
      let unseen = 0;
      const N = 30;
      for (let seed = 1; seed <= N; seed++) {
        const { s, e } = arena(44, 18, [], 'soldier', 10, 9, 0, 6, 9, seed);
        e.ai.wander.ticksLeft = 10 ** 6; // до пробуждения патруль стоит лицом на восток
        makeNoise(s, 14.5, 9.5, 40);
        let x = 6.5;
        let wasSeen = -1;
        for (let t = 0; t <= 330; t++) {
          if (t >= 170 && x < 12.5) {
            x = Math.min(12.5, x + 3 / 60);
            teleport(s, x, 9.5);
          }
          stepSim(s, []);
          god(s);
          if (wasSeen < 0 && e.ai.knownX === s.players[0].x && e.ai.knownY === s.players[0].y) wasSeen = s.tick;
        }
        if (wasSeen < 0) unseen++;
      }
      R.ok(`подход сзади до 2 кл к пришедшему к точке ищущему: не замечен до конца поиска, ${unseen} из ${N}`, unseen === N, '');
    }
    // Детерминизм арены: тот же сид и те же команды → тот же снапшот.
    const play = (seed) => {
      const a = arena(44, 18, [], 'soldier', 22, 8, Math.PI, 16, 8, seed);
      const log = [];
      for (let t = 0; t < 600; t++) {
        a.s.players[0].y = 8.5 + 2 * Math.sin((t / 60) * Math.PI);
        stepSim(a.s, []);
        god(a.s);
        log.push(JSON.stringify(snapshotOf(a.s)));
      }
      return log.join('\n');
    };
    const l1 = play(REID);
    R.ok('арена под манёврами: тот же сид → тот же прогон; другой сид → другой', l1 === play(REID) && l1 !== play(REID + 1), '');
  }
}
