/**
 * Регрессия SUMWOLF-64 (В-5b/В-5c): урон любой кукле (ранение или гибель) будит
 * хозяина; гибель куклы логова = приказ её волне тем же вызовом (анти-чиз О-13).
 * Канон: ст. 1700 (видит глазами каждой куклы), ст. 1702 (после гибели хозяина
 * приказов нет), ст. 1703 (сила — от числа рабов). (Перенос пробы sim-dev
 * tmp/simdev-60-56-64/probe-64.mjs без изменений проверок; сиды сокращены до 6.)
 *
 * ВНИМАНИЕ: секция В-10 подменяет PUPPETEER.linkRadiusCells в stats на время
 * прогона и возвращает значение — блок должен идти последним в test:ai.
 */
export function runPuppetWavesProbe(R, m) {
  const { createSimState, snapshotOf } = m.state;
  const { createRaidMap } = m.raidmap;
  const { stepSim } = m.sim;
  const { damageEnemy, killEnemy } = m.combat;
  const { WEAPONS, ENEMIES, PUPPETEER } = m.stats;
  const raid = createRaidMap();

  const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };
  const hitOf = (id) => ({ piercing: WEAPONS[id].piercing, piercesSlaveShield: false, painBonusPct: WEAPONS[id].painBonusPct });
  const puppets = (s) => s.entities.filter((e) => e.kind === 'puppet');
  const ofWave = (s, w) => puppets(s).filter((e) => e.wave === w);
  const insurance = (s) => puppets(s).filter((e) => e.insurance);
  const risen = (list) => list.filter((e) => e.puppetState === 'rising' || e.puppetState === 'active').length;
  const owner = (s) => `mode=${s.boss.ai.mode}, alerted=${s.boss.alerted}, знает позицию=${s.boss.ai.knowsPlayer}`;
  // Насторожен — по контракту кадра (alerted = mode !== 'patrol'); не видя оперативника
  // своими глазами, хозяин ищет (mode 'search') — это не «не насторожен».
  const ownerAwake = (s) => s.boss.alerted && s.boss.ai.knowsPlayer && s.boss.ai.mode !== 'patrol';
  const ownerAwakeNow = (s) => s.boss.alerted && s.boss.ai.knowsPlayer;

  /** Рейд без рядовых (чтобы шум и крик не мешали), хозяин жив, оперативник на входе. */
  const fresh = (seed = 1, cls = 'scout') => {
    const s = createSimState(seed, raid, cls);
    for (const e of s.entities) if (e.kind === 'raider' || e.kind === 'soldier') killEnemy(s, s.players[0], e, 'damage');
    return s;
  };

  R.section('SUMWOLF-64/В-5c: гибель куклы логова ОДНИМ выстрелом — приказ её волне тем же вызовом');
  {
    for (const wave of ['ante-room', 'wave-1', 'wave-2', 'wave-3']) {
      for (const gun of ['suleiman', 'persival']) {
        const s = fresh();
        const w = ofWave(s, wave);
        const target = w[0];
        const damage = gun === 'suleiman' ? WEAPONS.suleiman.damage : ENEMIES.puppet.hp + 5; // второй — «любой урон ≥ HP»
        damageEnemy(s, s.players[0], target, damage, hitOf(gun));
        const orderedNow = s.wavesOrdered.has(wave);
        const dead = target.dead;
        stepSim(s, []);
        const risenCount = risen(w);
        R.ok(`${wave}: «${gun}» ${damage} по лежащей кукле — кукла мертва, волна приказана ТЕМ ЖЕ вызовом (без шага)`,
          dead && orderedNow && s.wavesOrdered.has(wave), `мертва ${dead}, приказана ${orderedNow}`);
        R.ok(`${wave}: встала вся волна, что жива, — ${w.length - 1} из ${w.length - 1}`, risenCount === w.length - 1, `встало ${risenCount}/${w.length - 1}`);
        R.ok(`${wave}: хозяин от гибели куклы насторожен и знает позицию оперативника`, ownerAwake(s), owner(s));
        const others = puppets(s).filter((e) => e.wave !== wave);
        R.ok(`${wave}: прочие волны и «страхующие» лежат — приказана только волна погибшей`,
          others.every((e) => e.puppetState === 'dormant') && [...s.wavesOrdered].join(',') === wave, `приказано: ${[...s.wavesOrdered].join(',')}`);
      }
    }
  }

  R.section('SUMWOLF-64/В-5c: залповый ствол — приказ не позднее снаряда, которым кукла гибнет');
  {
    const s = fresh();
    const w = ofWave(s, 'ante-room');
    const pellets = WEAPONS.marseleza.pellets;
    let orderAt = -1;
    for (let i = 1; i <= pellets; i++) {
      damageEnemy(s, s.players[0], w[0], WEAPONS.marseleza.damage, hitOf('marseleza'));
      if (orderAt < 0 && s.wavesOrdered.has('ante-room')) orderAt = i;
    }
    const lethalAt = Math.ceil(ENEMIES.puppet.hp / WEAPONS.marseleza.damage);
    R.ok(`«Марсельеза» по целой лежащей кукле: приказ с 1-й дробины (ранение = приказ, О-13), гибель на ${lethalAt}-й`,
      w[0].dead && orderAt === 1, `приказ на дробине ${orderAt}, гибель на ${lethalAt}`);
    R.ok('волна вставала: кукла погибла, остальные волны не задеты',
      ofWave(s, 'ante-room').filter((e) => !e.dead).length === 2 && !s.wavesOrdered.has('wave-1'));

    // Раненая кукла (8 HP): первая же дробина залпа — смертельная. Без В-5c залп снимал
    // её, не приказав волну.
    const k = fresh();
    const kw = ofWave(k, 'ante-room');
    kw[0].hp = WEAPONS.marseleza.damage;
    damageEnemy(k, k.players[0], kw[0], WEAPONS.marseleza.damage, hitOf('marseleza'));
    R.ok('раненая кукла (8 HP): первая дробина «Марсельезы» — смертельная, волна приказана ТЕМ ЖЕ вызовом',
      kw[0].dead && k.wavesOrdered.has('ante-room'), `мертва ${kw[0].dead}, приказана ${k.wavesOrdered.has('ante-room')}`);

    // «Сулейман», «Болт» и «Шар» снимают целую куклу первым снарядом (30 / 65 / 110 ≥ 24 HP).
    for (const [name, damage] of [['suleiman', WEAPONS.suleiman.damage], ['bolt', m.stats.PERSEUS_SCHEMES.bolt.damage[0]], ['ball', m.stats.PERSEUS_SCHEMES.ball.damage[0]]]) {
      const q = fresh();
      const qw = ofWave(q, 'wave-3');
      damageEnemy(q, q.players[0], qw[0], damage, { ...NO_HIT, piercesSlaveShield: name !== 'suleiman' });
      R.ok(`«${name}» ${damage} по целой лежащей кукле: первым же снарядом — гибель и приказ волне`,
        qw[0].dead && q.wavesOrdered.has('wave-3'), `мертва ${qw[0].dead}, приказана ${q.wavesOrdered.has('wave-3')}`);
    }
  }

  R.section('SUMWOLF-64/В-5b: урон «страхующей» будит хозяина — ранение и гибель; волн у неё нет');
  {
    const s = fresh();
    const ins = insurance(s);
    damageEnemy(s, s.players[0], ins[0], 5, NO_HIT);
    stepSim(s, []);
    R.ok('ранение «страхующей»: хозяин насторожен и знает позицию (ст. 1700 — видит глазами каждой куклы)', ownerAwake(s), owner(s));
    R.ok('раненая «страхующая» встала одна, соседка лежит, волн не приказано',
      ins[0].puppetState === 'rising' && ins[1].puppetState === 'dormant' && s.wavesOrdered.size === 0, `волн: ${s.wavesOrdered.size}, ${ins.map((e) => e.puppetState).join(',')}`);

    const k = fresh();
    const ins2 = insurance(k);
    const wake = ins2[0];
    damageEnemy(k, k.players[0], wake, WEAPONS.suleiman.damage, hitOf('suleiman'));
    const awakeNow = ownerAwakeNow(k);
    stepSim(k, []);
    R.ok('гибель «страхующей» одним выстрелом: хозяин насторожен ТЕМ ЖЕ вызовом и знает позицию',
      wake.dead && awakeNow && ownerAwake(k), owner(k));
    R.ok('волн не приказано, вторая «страхующая» лежит', k.wavesOrdered.size === 0 && ins2[1].puppetState === 'dormant');
    R.ok('хозяин жив: одна «страхующая» ещё дышит (канон ст. 1703)', !k.boss.dead);
  }

  R.section('SUMWOLF-64/В-5: после гибели Кукловода приказов нет (ст. 1702) — гибель куклы волну не будит');
  {
    const s = fresh();
    killEnemy(s, s.players[0], s.boss, 'damage');
    const w = ofWave(s, 'wave-2');
    damageEnemy(s, s.players[0], w[0], WEAPONS.suleiman.damage, hitOf('suleiman'));
    const ordered = s.wavesOrdered.size;
    stepSim(s, []);
    R.ok('после гибели хозяина смертельный удар по кукле: волна не приказана, соседки лежат',
      s.bossDead && ordered === 0 && s.wavesOrdered.size === 0 && w.filter((e) => !e.dead).every((e) => e.puppetState === 'dormant'), `волн: ${s.wavesOrdered.size}`);
  }

  R.section('SUMWOLF-64: последняя кукла — хозяин узнаёт об уроне и гибнет тем же вызовом (ст. 1703)');
  {
    const s = fresh();
    // Истребить всех, кроме одной куклы логова — через урон (не напрямую killEnemy), последнюю — «Сулейманом».
    const all = puppets(s);
    for (const e of all.slice(0, -1)) damageEnemy(s, s.players[0], e, ENEMIES.puppet.hp + 100, NO_HIT);
    const last = all[all.length - 1];
    const aliveBefore = puppets(s).filter((e) => !e.dead).length;
    const bossAlive = !s.boss.dead;
    damageEnemy(s, s.players[0], last, WEAPONS.suleiman.damage, hitOf('suleiman'));
    const waveOfLast = last.wave;
    R.ok('до последнего удара жива одна кукла, хозяин жив', aliveBefore === 1 && bossAlive, `живо кукол ${aliveBefore}`);
    R.ok('смертельный удар по последней кукле: волна приказана И хозяин гибнет тем же вызовом',
      last.dead && s.bossDead && s.boss.dead && (waveOfLast === null || s.wavesOrdered.has(waveOfLast)),
      `волна ${waveOfLast}: приказана ${waveOfLast === null ? '—' : s.wavesOrdered.has(waveOfLast)}; bossDead ${s.bossDead}`);
    stepSim(s, []);
    R.ok('событие puppeteerKilled (cause allPuppetsDead) и Этап evacuate',
      snapshotOf(s).events.some((e) => e.kind === 'puppeteerKilled' && e.cause === 'allPuppetsDead') && snapshotOf(s).stage === 'evacuate');
  }

  R.section('SUMWOLF-64/В-2: мест нет — приказ пришёл, куклы волны ждут свободного места');
  {
    const s = fresh();
    // Занять все места: приказать волны через гибель кукол, чтобы встали чужие куклы.
    const order = (wave) => {
      const w = ofWave(s, wave);
      damageEnemy(s, s.players[0], w[0], WEAPONS.suleiman.damage, hitOf('suleiman'));
    };
    order('ante-room'); // 2 встали
    order('wave-1'); // ещё 2 → мест 4 занято
    stepSim(s, []);
    const active = puppets(s).filter((e) => e.puppetState !== 'dormant').length;
    order('wave-2');
    stepSim(s, []);
    R.ok(`4 активных (потолок maxActivePuppets): третья волна приказана, но её куклы лежат и ждут`,
      active === PUPPETEER.maxActivePuppets && s.wavesOrdered.has('wave-2') && ofWave(s, 'wave-2').filter((e) => !e.dead).every((e) => e.puppetState === 'dormant'),
      `активных ${active}, приказано: ${[...s.wavesOrdered].join(',')}`);
  }

  R.section('SUMWOLF-64/В-10: связь с куклами — linkRadiusCells, поля alertRadiusCells нет');
  {
    R.ok(`PUPPETEER.linkRadiusCells = ${PUPPETEER.linkRadiusCells}`, PUPPETEER.linkRadiusCells === 40);
    R.ok('переходного поля alertRadiusCells нет ни у одного вида врага', Object.values(ENEMIES).every((e) => !('alertRadiusCells' in e)));
    // «Страхующие» в техзоне — глаза хозяина: он насторожен, пока оперативник у них на виду (радиус связи покрывает карту).
    const s = fresh();
    s.players[0].x = 7.5;
    s.players[0].y = 20.5;
    const dist = Math.hypot(s.boss.x - s.players[0].x, s.boss.y - s.players[0].y);
    stepSim(s, []);
    stepSim(s, []);
    R.ok(`«страхующие» видят оперативника в техзоне (${dist.toFixed(1)} кл от хозяина ≤ ${PUPPETEER.linkRadiusCells}) — хозяин насторожен их глазами`,
      dist < PUPPETEER.linkRadiusCells && s.boss.alerted && s.boss.ai.linkedSight, `alerted ${s.boss.alerted}, linkedSight ${s.boss.ai.linkedSight}`);
    // Кукла дальше радиуса связи глазами не служит: проверка чтения радиуса — подменой поля в состоянии.
    const q = fresh();
    q.players[0].x = 7.5;
    q.players[0].y = 20.5;
    // PUPPETEER — as const (заморозки нет): радиус читается boss.ts на каждом тике, а не копируется при старте.
    PUPPETEER.linkRadiusCells = 1;
    stepSim(q, []);
    stepSim(q, []);
    PUPPETEER.linkRadiusCells = 40;
    R.ok('радиус связи читается из PUPPETEER.linkRadiusCells на каждом тике: с радиусом 1 дальние куклы хозяина не будят',
      q.boss.ai.linkedSight === false, `linkedSight ${q.boss.ai.linkedSight}`);
  }

  R.section('SUMWOLF-64: детерминизм — тот же сид и те же выстрелы → тот же снимок');
  {
    const play = (seed) => {
      const s = fresh(seed);
      const out = [];
      const w = ofWave(s, 'wave-2');
      for (let t = 0; t < 400; t++) {
        if (t === 60) damageEnemy(s, s.players[0], w[0], 5, NO_HIT);
        if (t === 200) damageEnemy(s, s.players[0], w[1], WEAPONS.suleiman.damage, hitOf('suleiman'));
        stepSim(s, []);
        out.push(JSON.stringify(snapshotOf(s)));
      }
      return out.join('\n');
    };
    const a = play(3);
    R.ok('два прогона идентичны; другой сид — другой', a === play(3) && a !== play(4));
  }
}
