/**
 * Блок «Куклы»: телеграф подъёма (dormant → rising → active), волны логова по
 * условиям спеки §6.3, потолок активных, поведение после гибели хозяина.
 * Постановка: рядовые сняты, оперативник перенесён в логово (телепорт теста).
 */
import { REID } from '../tools.mjs';

export async function runPuppets(R, m, T) {
  const { createSimState, createRaidMap, snap, stepSim, step, byId, ofKind, boss, kill, hit } = T;
  const { PUPPETEER } = T;
  const RISE = PUPPETEER.puppetRiseTicks;
  R.section('3. Куклы: телеграф подъёма и волны');

  const fresh = (x, y) => {
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    T.clearRankAndFile(s);
    T.teleport(s, x, y);
    return s;
  };
  const puppets = (s) => ofKind(s, 'puppet');
  const ofWave = (s, wave) => puppets(s).filter((e) => e.wave === wave);
  const states = (list) => list.map((e) => e.puppetState).join(',');
  const snapOf = (s, e) => snap(s).entities.find((q) => q.id === e.id);

  // ── 1. Телеграф подъёма: оперативник подошёл на 3 кл ──
  {
    const s = fresh(21.5, 19.5);
    const near = byId(s, 14); // Северная комната (20,5; 18,5): 1,41 кл, прямая видимость
    const far = byId(s, 15); // Северная комната (25,5; 18,5): 4,47 кл — лично не подходит
    R.ok('до шага все куклы в ожидании, не насторожены', puppets(s).every((e) => e.puppetState === 'dormant' && e.alerted === false));
    const x0 = near.x;
    const y0 = near.y;
    stepSim(s, []);
    R.ok('первый же тик: кукла в 1,41 кл начала подъём (rising) и насторожена', near.puppetState === 'rising' && near.alerted === true && s.tick === 1);
    R.ok('волна Северной комнаты приказана: кукла волны увидела оперативника (зрение 8 кл) — дальняя тоже встаёт', s.wavesOrdered.has('ante-room') && far.puppetState === 'rising', `ante-room: ${s.wavesOrdered.has('ante-room')}; дальняя: ${far.puppetState}`);
    const phases = [snapOf(s, near).animPhase]; // тик 1: фаза 1/RISE
    let still = true;
    for (let k = 2; k <= RISE; k++) {
      stepSim(s, []);
      const sn = snapOf(s, near);
      phases.push(sn.animPhase);
      if (near.x !== x0 || near.y !== y0 || sn.puppetState !== 'rising' || sn.anim !== 'idle') still = false;
    }
    // Кадры подъёма: снапшот тика k показывает фазу k/RISE (k = 1..RISE).
    const expected = Array.from({ length: RISE }, (_, i) => (i + 1) / RISE);
    R.ok(`телеграф ровно ${RISE} тиков (0,5 с): фаза k/${RISE} кадр в кадр, последний — 1; кукла неподвижна, anim idle`, still && phases.length === RISE && phases.every((p, i) => p === expected[i]), phases.slice(0, 3).map((p) => p.toFixed(4)).join(' ') + ' … ' + phases.slice(-2).map((p) => p.toFixed(4)).join(' '));
    R.ok(`на тике ${RISE} ещё rising (последний кадр телеграфа)`, snapOf(s, near).puppetState === 'rising' && s.tick === RISE);
    stepSim(s, []);
    R.ok(`через ${RISE} тиков кукла активна и бежит`, near.puppetState === 'active' && s.tick === RISE + 1);
    let hitTick = -1;
    for (let t = 0; t < 240 && hitTick < 0; t++) {
      stepSim(s, []);
      if (s.players[0].hp < s.players[0].maxHp) hitTick = s.tick;
    }
    // Активация на шаге с тиком RISE; реакция 18 и замах 18 — удар не раньше RISE + 36 + 1.
    R.ok('после активации — реакция 18 т + замах 18 т: первый удар не раньше чем через 36 тиков', hitTick >= RISE + 1 + 18 + 18, `первый удар виден на тике ${hitTick} (раньше ${RISE + 1 + 18 + 18} нельзя)`);
  }

  // ── 2. Волны по условиям §6.3 и потолок активных ──
  // (20,5; 21,5): прямая на куклу wave-1 (25,5; 21,5) открыта; на Северную комнату — за стеной ряда 20.
  const s = fresh(20.5, 21.5);
  const w1 = ofWave(s, 'wave-1');
  const w2 = ofWave(s, 'wave-2');
  const w3 = ofWave(s, 'wave-3');
  stepSim(s, []);
  R.ok('вход в зал: приказана только wave-1 (кукла волны увидела); Северная комната, wave-2, wave-3 ждут', s.wavesOrdered.has('wave-1') && ['wave-2', 'wave-3', 'ante-room'].every((w) => !s.wavesOrdered.has(w)), [...s.wavesOrdered].join(','));
  R.ok('куклы wave-1 поднимаются; остальные лежат', w1.every((e) => e.puppetState === 'rising') && [...w2, ...w3].every((e) => e.puppetState === 'dormant'), `wave-1: ${states(w1)}; wave-2: ${states(w2)}`);
  step(s, RISE + 1);
  R.ok('через телеграф wave-1 активна (3 активных)', w1.every((e) => e.puppetState === 'active') && T.activePuppetCount(s) === 3);
  kill(s, w1[0]);
  stepSim(s, []);
  R.ok('в wave-1 осталось 2 живых — wave-2 ещё не приказана', !s.wavesOrdered.has('wave-2') && ofWave(s, 'wave-1').filter((e) => !e.dead).length === 2);
  kill(s, w1[1]);
  const tickOrder = s.tick;
  stepSim(s, []);
  R.ok('в wave-1 осталось ≤ 1 живой — wave-2 приказана и её куклы встают', s.wavesOrdered.has('wave-2') && w2.every((e) => e.puppetState === 'rising'), `тике ${tickOrder + 1}: ${states(w2)}`);
  step(s, RISE + 1);
  R.ok('1 (wave-1) + 3 (wave-2) = 4 активных — потолок PUPPETEER.maxActivePuppets', T.activePuppetCount(s) === PUPPETEER.maxActivePuppets, `активных ${T.activePuppetCount(s)}`);
  const b = boss(s);
  const before3 = s.wavesOrdered.has('wave-3');
  hit(s, b, 1000, { piercesSlaveShield: true });
  const onHit = s.wavesOrdered.has('wave-3');
  stepSim(s, []);
  R.ok('HP Кукловода ≤ 50 % → wave-3 приказана (на следующем тике), но все места заняты: куклы wave-3 лежат', b.hp * 100 <= PUPPETEER.lastWaveHpPct * b.maxHp && !before3 && !onHit && s.wavesOrdered.has('wave-3') && w3.every((e) => e.puppetState === 'dormant'), `hp ${b.hp}/${b.maxHp}; до урона: ${before3}, в момент урона: ${onHit}; wave-3: ${states(w3)}; активных ${T.activePuppetCount(s)}`);
  kill(s, w1[2]);
  stepSim(s, []);
  R.ok('место освободилось — на следующем тике одна кукла wave-3 в подъёме, вторая ждёт места', w3.filter((e) => e.puppetState === 'rising').length === 1 && w3.filter((e) => e.puppetState === 'dormant').length === 1 && T.activePuppetCount(s) === PUPPETEER.maxActivePuppets, `wave-3: ${states(w3)}; активных ${T.activePuppetCount(s)}`);
  // Проход в Северную комнату — клетки (22, 20) и (23, 20). Из зала под проходом
  // (22,5; 21,5) куклы Северной комнаты оперативника не видят; в самом проходе
  // (22,5; 20,5) — видят: это и есть «вошёл в Северную комнату».
  const ante = ofWave(s, 'ante-room');
  T.teleport(s, 22.5, 21.5);
  stepSim(s, []);
  R.ok('в зале под проходом Северная комната оперативника не видит — волна не приказана', !s.wavesOrdered.has('ante-room'));
  const wasAnte = s.wavesOrdered.has('ante-room');
  T.teleport(s, 22.5, 20.5);
  stepSim(s, []);
  R.ok('от прохода в Северную комнату кукла Северной комнаты видит оперативника — волна ante-room приказана; места заняты, куклы ждут', !wasAnte && s.wavesOrdered.has('ante-room') && ante.every((e) => e.puppetState === 'dormant'), `ante-room приказана: ${s.wavesOrdered.has('ante-room')}; мест занято (${T.activePuppetCount(s)}), куклы: ${states(ante)}`);
  const insurance = puppets(s).filter((e) => e.insurance);
  R.ok('«страхующие» (2) в волны не входят и лежат в камере техзоны', insurance.length === 2 && insurance.every((e) => e.wave === null && e.puppetState === 'dormant'));

  // ── 3. Детерминизм логова под уроном ──
  {
    const play = (seed) => {
      const q = createSimState(seed, createRaidMap());
      T.clearRankAndFile(q);
      T.teleport(q, 20.5, 22.5);
      const log = [];
      const w = ofWave(q, 'wave-1');
      for (let t = 0; t < 400; t++) {
        if (t === 60) hit(q, w[0], 20);
        if (t === 120) kill(q, w[0]);
        if (t === 200) hit(q, boss(q), 300);
        if (t === 300) hit(q, w[1], 7);
        stepSim(q, []);
        q.players[0].hp = q.players[0].maxHp;
        log.push(JSON.stringify(snap(q)));
      }
      return log;
    };
    const l1 = play(REID);
    const l2 = play(REID);
    const l3 = play(REID + 7);
    R.ok('куклы + урон + Щит рабов: тот же сид и те же действия → те же снапшоты (400 тиков)', l1.every((j, t) => j === l2[t]));
    R.ok('другой сид → другая картина (боль, разброс врагов)', l1.some((j, t) => j !== l3[t]));
  }

  // ── 4. После гибели хозяина (канон ст. 1702) ──
  {
    const q = createSimState(REID, createRaidMap());
    T.clearRankAndFile(q);
    // (18,5; 23,5): отсюда видна только wave-1 (3 активных), а по ряду 23 —
    // лежащая кукла wave-3 (19,5; 23,5) в 1 кл.
    T.teleport(q, 18.5, 23.5);
    step(q, RISE + 5);
    const active = puppets(q).filter((e) => e.puppetState === 'active');
    R.ok('до гибели хозяина: 3 куклы wave-1 — по приказу волны, 4-я (wave-3) — сама, оперативник в 1 кл; приказана только wave-1', active.length === 4 && ofWave(q, 'wave-1').every((e) => e.puppetState === 'active') && q.wavesOrdered.size === 1 && q.wavesOrdered.has('wave-1'), `активных ${active.length}; волн: ${[...q.wavesOrdered].join(',')}`);
    const tickKill = q.tick;
    kill(q, boss(q));
    R.ok('Кукловод погиб от урона тем же вызовом; bossDead', boss(q).dead && q.bossDead && q.tick === tickKill);
    R.ok('активные куклы вернулись в ожидание (dormant), не насторожены — не освобождены', active.every((e) => e.puppetState === 'dormant' && e.alerted === false), states(active));
    step(q, 1);
    const killed = snap(q).events.filter((e) => e.kind === 'puppeteerKilled');
    R.ok('событие puppeteerKilled { cause: damage } в журнале на следующем тике', killed.length === 1 && killed[0].cause === 'damage' && killed[0].tick === tickKill + 1, JSON.stringify(killed[0]));
    const ordered = q.wavesOrdered.size;
    step(q, 300);
    // Кукла wave-3 (19,5; 23,5) в 1 кл по ряду 23: она не входила ни в одну
    // приказанную волну — встаёт сама, потому что хозяина больше нет, а опасность осталась.
    const near = ofWave(q, 'wave-3').find((e) => e.x < 20);
    R.ok('новых приказов волнам нет (В-5); кукла рядом поднимается и без хозяина — остаётся опасной', q.wavesOrdered.size === ordered && near.puppetState === 'active' && !q.wavesOrdered.has('wave-3'), `волн было ${ordered}, стало ${q.wavesOrdered.size}; бывшие активные: ${states(active)}; ближняя wave-3: ${near.puppetState}`);
    R.ok('событие puppeteerKilled покинуло окно 60 тиков', !snap(q).events.some((e) => e.kind === 'puppeteerKilled'));
  }

  // ── 5. Кукла в ожидании, в которую попали, поднимается ──
  {
    const q = createSimState(REID, createRaidMap());
    const p = puppets(q).find((e) => e.wave === 'wave-3');
    const hp0 = p.hp;
    hit(q, p, 5);
    R.ok('урон по лежащей кукле (не смертельный) снимает HP и поднимает её', p.puppetState === 'rising' && p.hp === hp0 - 5, `hp ${hp0} → ${p.hp}, ${p.puppetState}`);
  }
}
