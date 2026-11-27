// Регрессия SUMWOLF-44. Тревога: крик только зрячего, по прямой видимости,
// радиус ALARM.shoutRadiusCells; услышавший не передаёт дальше; шум выстрела
// идёт сквозь стены. Карта Рейда, лишние враги сняты. (Перенос пробы sim-dev
// tmp/sim-dev-ai/probe-alarm.mjs без изменений проверок.)
export function runAlarmProbe(R, L) {
  const { S, state, stepSim, makeNoise, keepOnly, ofKind, teleport, god, REID } = L;
  const { ALARM, COMBAT, WEAPONS } = S;
  const radius = ALARM.shoutRadiusCells;
  const HEAR = COMBAT.hearingDelayTicks;
  R.section('Регрессия ИИ: тревога — крик по прямой в радиусе 4, шум сквозь стены (SUMWOLF-44)');

  /** Постановка: n рядовых вида kind в точках; все смотрят в angle; скорость 0 (изолируем слух от патруля). */
  function rank(kind, pts, seed = REID) {
    const s = state(seed);
    const all = ofKind(s, kind);
    keepOnly(s, all.slice(0, pts.length));
    pts.forEach(([x, y, angle], i) => {
      const e = all[i];
      e.x = x;
      e.y = y;
      e.angle = angle;
      e.speed = 0;
      e.ai.wander.ticksLeft = 10 ** 6;
    });
    return { s, list: pts.map((_, i) => all[i]) };
  }
  function run(s, ticks, each) {
    for (let t = 0; t < ticks; t++) {
      stepSim(s, []);
      god(s);
      if (each) each(s);
    }
  }

  // ── 1. Стена глушит крик: казармы, ряд 6 (простенок (5..6, 7) между кричащим и слушателем за стеной) ──
  {
    // A (5,5; 6,5) смотрит на восток, оперативник в (8,5; 6,5). Слушатель за стеной — (5,5; 8,5), 2 кл.
    // Слушатель по прямой — (3,5; 6,5), 2 кл к западу (спиной к оперативнику).
    const { s, list: [a, behindWall, inLine] } = rank('raider', [[5.5, 6.5, 0], [5.5, 8.5, Math.PI], [3.5, 6.5, Math.PI]]);
    teleport(s, 8.5, 6.5);
    run(s, 1);
    R.ok('кричащий увидел оперативника первым тиком и насторожен', a.alerted && a.ai.mode === 'chase', `${a.ai.mode}`);
    run(s, HEAR - 1);
    R.ok(`за тик до задержки слуха (${HEAR} т) никто не насторожен`, !inLine.alerted && !behindWall.alerted && s.tick === HEAR, `тик ${s.tick}`);
    run(s, 1);
    // Режим услышавшего, стоящего спиной, — search: с сектором alertFovDeg 220° (SUMWOLF-45) он
    // оперативника не видит и ищет у известной позиции; при 360° был бы chase.
    R.ok('сосед в 2 кл по прямой услышал крик через 0,5 с, насторожен и знает позицию, которую видел кричавший',
      inLine.alerted && (inLine.ai.mode === 'chase' || inLine.ai.mode === 'search') && inLine.ai.knownX === 8.5 && inLine.ai.knownY === 6.5,
      `${inLine.ai.mode} (${inLine.ai.knownX}; ${inLine.ai.knownY})`);
    R.ok('сосед в 2 кл ЗА СТЕНОЙ крика не слышит (lineClear: стена глушит)', !behindWall.alerted, `${behindWall.ai.mode}`);
    run(s, 120);
    R.ok('…и не насторожен дальше (крика не было, а не опоздал)', !behindWall.alerted, `${behindWall.ai.mode}`);
  }

  // ── 2. Закрытая дверь глушит, открытая пропускает: дверь казарм (9,5) ──
  for (const open of [false, true]) {
    const { s, list: [a, listener] } = rank('raider', [[9.5, 6.5, 0], [9.5, 3.5, Math.PI]]);
    teleport(s, 3.5, 1.5); // оперативник в Тамбуре, за стенами — контакта нет
    if (open) s.doors.open(s.doors.at(9, 5), s.tick);
    run(s, 70);
    const doorState = s.doors.at(9, 5).state;
    teleport(s, 11.5, 6.5);
    run(s, 1);
    const shouted = a.alerted;
    run(s, HEAR);
    R.ok(shouted && listener.alerted === open && listener.alerted === (doorState === 'open'),
      open ? 'открытая дверь пропускает крик: слушатель в Тамбуре (3 кл) насторожен через 0,5 с' : 'закрытая дверь глушит крик: слушатель в Тамбуре (3 кл) не насторожен',
      `дверь ${doorState}, слушатель ${listener.ai.mode}`);
  }

  // ── 3. Радиус крика: перекрёсток коридоров, ряд 15 (прямая на всю ширину) ──
  {
    // A (6,5; 15,5) смотрит на восток, оперативник в (9,5; 15,5). Слушатели: 3 кл, ровно 4 кл, 5 кл к западу и 6 кл к востоку.
    const { s, list: [a, l3, l4, l5, l6] } = rank('raider', [[6.5, 15.5, 0], [3.5, 15.5, Math.PI], [2.5, 15.5, Math.PI], [1.5, 15.5, Math.PI], [12.5, 15.5, 0]]);
    teleport(s, 9.5, 15.5);
    run(s, HEAR + 2);
    R.ok('кричащий насторожен', a.alerted, a.ai.mode);
    R.ok('в 3 кл слышит', l3.alerted && l3.ai.knownX === 9.5, l3.ai.mode);
    R.ok('в 4 кл (ровно радиус 4) слышит', l4.alerted === (radius >= 4), `${l4.ai.mode} (радиус ${radius})`);
    R.ok('в 5 кл не слышит', !l5.alerted, `${l5.ai.mode} (радиус ${radius})`);
    R.ok('в 6 кл не слышит', !l6.alerted, `${l6.ai.mode} (радиус ${radius})`);
  }

  // ── 4. Услышавший не передаёт дальше (каскада нет) ──
  {
    // A (10,5; 15,5) → оперативник (13,5; 15,5). B в 4 кл западнее A (слышит), C в 3 кл западнее B (7 кл от A).
    const { s, list: [a, b, c] } = rank('raider', [[10.5, 15.5, 0], [6.5, 15.5, Math.PI], [3.5, 15.5, Math.PI]]);
    teleport(s, 13.5, 15.5);
    run(s, HEAR + 1);
    R.ok('первый крик услышан: B в 4 кл насторожен', a.alerted && b.alerted, `A ${a.ai.mode}, B ${b.ai.mode}`);
    run(s, 150);
    R.ok('услышавший (B) не кричит: C в 3 кл от него спокоен и через 2,5 с', b.alerted && !c.alerted, `B ${b.ai.mode}, C ${c.ai.mode}`);
    // Тот же крик напрямую от A достаёт: контроль, что C вообще может услышать — крик из точки B.
    const q = rank('raider', [[6.5, 15.5, 0], [3.5, 15.5, Math.PI]]);
    teleport(q.s, 9.5, 15.5);
    run(q.s, HEAR + 1);
    R.ok('контроль: крик из точки B (3 кл до C, прямая) C слышит — правило «не передаёт», а не геометрия', q.list[1].alerted, q.list[1].ai.mode);
  }

  // ── 5. Шум выстрела проходит сквозь стены и закрытые двери ──
  {
    const { s, list: [, listener] } = rank('raider', [[9.5, 6.5, 0], [9.5, 3.5, Math.PI]]);
    teleport(s, 3.5, 1.5);
    run(s, 1);
    makeNoise(s, 9.5, 6.5, WEAPONS.judge.noiseRadiusCells); // «Судья»: шум 10 кл
    run(s, HEAR);
    R.ok(`шум «Судьи» (${WEAPONS.judge.noiseRadiusCells} кл): за тик до задержки слуха ещё спокоен`, !listener.alerted, `тик ${s.tick}`);
    run(s, 1);
    R.ok('шум «Судьи» за закрытой дверью (3 кл): слушатель в Тамбуре насторожен через 0,5 с и знает источник',
      listener.alerted && listener.ai.knownX === 9.5 && listener.ai.knownY === 6.5 && s.doors.at(9, 5).state === 'closed',
      `${listener.ai.mode}, дверь ${s.doors.at(9, 5).state}`);
    const k = rank('raider', [[9.5, 6.5, 0], [9.5, 3.5, Math.PI]]);
    teleport(k.s, 3.5, 1.5);
    run(k.s, 1);
    makeNoise(k.s, 9.5, 6.5, WEAPONS.knife.noiseRadiusCells); // кинжал: шум 0
    run(k.s, HEAR + 2);
    R.ok('бесшумное оружие (шум 0) никого не будит', !k.list[1].alerted && !k.list[0].alerted, `${k.list[0].ai.mode}/${k.list[1].ai.mode}`);
  }

  // ── 6. Каскад по крыльям: первый контакт не будит ни одного рядового за пределами крыла (30 сидов) ──
  // Оперативник входит в крыло через открытую дверь (3 кл/с) и стоит; неуязвим — изучаем тревогу, не смерть.
  {
    const BOX = { barracks: [3, 13, 6, 13], depot: [17, 28, 3, 13], tech: [3, 13, 17, 28] };
    const inBox = (e, b) => e.x >= b[0] && e.x <= b[1] + 1 && e.y >= b[2] && e.y <= b[3] + 1;
    const WINGS = [
      ['казармы', 'barracks', [9, 5], [[9.5, 3.5], [9.5, 6.5], [8.5, 9.5]], (e) => e.kind === 'raider' && e.y < 15],
      ['склад', 'depot', [16, 8], [[15.5, 7.5], [15.5, 8.5], [17.5, 8.5], [21.5, 8.5]], (e) => e.kind === 'soldier'],
      ['техзона', 'tech', [5, 16], [[5.5, 15.5], [5.5, 17.5], [8.5, 18.5]], (e) => e.kind === 'raider' && e.y > 15],
    ];
    const q = (arr) => [...arr].sort((x, y) => x - y)[Math.min(arr.length - 1, Math.floor(arr.length * 0.5))];
    for (const [name, box, doorAt, path, own] of WINGS) {
      const othersMax = { 0.5: 0, 1.5: 0, 3: 0 };
      const ownAt = { 0.5: [], 1.5: [], 3: [] };
      const N = 30;
      const total = state(1).entities.filter((e) => e.enemy !== null && own(e)).length;
      for (let seed = 1; seed <= N; seed++) {
        const s = state(seed);
        s.doors.open(s.doors.at(doorAt[0], doorAt[1]), 1);
        let px = path[0][0];
        let py = path[0][1];
        let leg = 1;
        teleport(s, px, py);
        let t0 = -1;
        for (let t = 0; t < 60 * 12; t++) {
          if (t > 70 && leg < path.length) {
            const [tx, ty] = path[leg];
            const d = Math.hypot(tx - px, ty - py);
            if (d <= 3 / 60) {
              px = tx;
              py = ty;
              leg++;
            } else {
              px += ((tx - px) / d) * 3 / 60;
              py += ((ty - py) / d) * 3 / 60;
            }
            teleport(s, px, py);
          }
          stepSim(s, []);
          god(s);
          const ownList = s.entities.filter((e) => e.enemy !== null && own(e));
          if (t0 < 0 && ownList.some((e) => e.alerted)) t0 = s.tick;
          if (t0 > 0) {
            for (const at of [0.5, 1.5, 3]) {
              if (s.tick !== t0 + Math.round(at * 60)) continue;
              // Чужие — рядовые чужих крыльев (куда бы ни ушли за время прогона) и куклы.
              const outsiders = s.entities.filter((e) => e.enemy !== null && e.kind !== 'puppeteer' && !own(e) && !inBox(e, BOX[box]));
              othersMax[at] = Math.max(othersMax[at], outsiders.filter((e) => e.alerted).length);
              ownAt[at].push(ownList.filter((e) => e.alerted).length);
            }
          }
        }
      }
      R.ok(`${name}: за 3 с после первого контакта настороженных ЗА пределами крыла — 0 (30 сидов; каскад будил до ${name === 'казармы' ? 9 : name === 'склад' ? 10 : 13})`,
        Object.values(othersMax).every((v) => v === 0),
        `макс. чужих: 0,5 с ${othersMax[0.5]}, 1,5 с ${othersMax[1.5]}, 3 с ${othersMax[3]}`);
      R.info(`${name}: свои насторожены (из ${total}) — медиана 0,5 с ${q(ownAt[0.5])}, 1,5 с ${q(ownAt[1.5])}, 3 с ${q(ownAt[3])} (спека §6.5: казармы 3 / 4 / 5, склад 2 / 3 / 4)`);
    }
  }
}
