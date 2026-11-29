// Регрессия SUMWOLF-50 (О-13). Проба «ранение куклы будит её волну»: анти-чиз
// «тихий отстрел» — ранение куклы ЛОГОВА при живом Кукловоде = приказ её волне
// (встаёт вся волна), Кукловод узнаёт позицию оперативника. После гибели
// Кукловода приказов нет — встаёт только раненая (В-5). (Перенос пробы sim-dev
// tmp/sim-dev-ai/probe-puppet-hit.mjs без изменений проверок.)
export function runPuppetHitProbe(R, L) {
  const { S, state, stepSim, ofKind, teleport, hit, kill, dist, snapshotOf, god } = L;
  const { PUPPETEER, ENEMIES, WEAPONS } = S;
  const rise = PUPPETEER.puppetRiseTicks;
  R.section(`Регрессия ИИ: ранение куклы будит волну — maxActivePuppets=${PUPPETEER.maxActivePuppets}, puppetRiseTicks=${rise} (SUMWOLF-50)`);

  const puppets = (s) => ofKind(s, 'puppet');
  const ofWave = (s, w) => puppets(s).filter((e) => e.wave === w);
  const states = (list) => list.map((e) => e.puppetState).join(',');
  /** «Персиваль»: 16 урона, пробитие 1. */
  const persival = { piercing: WEAPONS.persival.piercing, piercesSlaveShield: false, painBonusPct: WEAPONS.persival.painBonusPct };
  const fresh = (seed = 1) => {
    const s = state(seed);
    for (const e of s.entities) if (e.kind === 'raider' || e.kind === 'soldier') kill(s, e);
    return s;
  };

  // ── 1. Ранение лежащей куклы волны → приказ её волне, встаёт вся волна, Кукловод насторожен ──
  for (const wave of ['ante-room', 'wave-1', 'wave-2', 'wave-3']) {
    for (const [dmg, label] of [[5, 'ранение (5)'], [ENEMIES.puppet.hp + 5, 'смертельный удар']]) {
      const s = fresh();
      const w = ofWave(s, wave);
      const p = w[0];
      const orderedBefore = s.wavesOrdered.size;
      hit(s, p, dmg);
      const lethal = p.dead;
      // Приказ — тем же вызовом, без шага симуляции: следствие ранения, а не зрения кукол.
      const orderedNow = s.wavesOrdered.has(wave);
      stepSim(s, []);
      const rising = w.filter((e) => e.puppetState === 'rising' || e.puppetState === 'active').length;
      const bossAlerted = s.boss.alerted && s.boss.ai.knowsPlayer;
      if (lethal) {
        // В-5c: гибель куклы логова = приказ её волне тем же вызовом (анти-чиз
        // «тихий отстрел» закрыт и для смертельного удара).
        R.ok(`${wave}: смертельный удар по лежащей кукле — волна приказана ТЕМ ЖЕ вызовом, встают живые куклы волны`,
          orderedNow && rising === w.length - 1, `приказана: ${orderedNow}, встало: ${rising}/${w.length - 1}`);
        R.ok(`${wave}: хозяин от гибели куклы насторожен и знает позицию оперативника`,
          s.boss.alerted && s.boss.ai.knowsPlayer, `${s.boss.ai.mode}, (${s.boss.ai.knownX}; ${s.boss.ai.knownY})`);
      } else {
        R.ok(`${wave}: ${label} лежащей куклы → приказ её волне тем же вызовом, встают все ${w.length} куклы волны (а не только раненая)`,
          orderedNow && rising === w.length, `приказана: ${orderedNow}, встало: ${rising}/${w.length}`);
        R.ok(`${wave}: Кукловод от ранения куклы насторожен и знает позицию оперативника`, bossAlerted,
          `${s.boss.ai.mode}, известная (${s.boss.ai.knownX}; ${s.boss.ai.knownY})`);
        // «Страхующие» и прочие волны не задеты.
        const others = puppets(s).filter((e) => e.wave !== wave);
        R.ok(`${wave}: прочие куклы и «страхующие» лежат — встаёт только раненая волна`,
          others.every((e) => e.puppetState === 'dormant'), others.map((e) => e.puppetState).join(','));
      }
    }
  }

  // ── 2. «Тихий отстрел» закрыт: вслед за раненой встаёт её волна — куклы, которых НЕ касался выстрел ──
  {
    // Разведчик (половинная дальность обнаружения) из (20,21): «Персиваль» (16 урона) по ближайшей видимой
    // кукле каждые 8 тиков, 6 с; оперативник неуязвим. Считаем кукол, поднявшихся БЕЗ попадания, — по приказу волны.
    const risenUnwounded = [];
    const firstOrder = [];
    const N = 30;
    for (let seed = 1; seed <= N; seed++) {
      const s = fresh(seed);
      s.players[0].detectionPct = 50;
      teleport(s, 20.5, 21.5);
      const wounded = new Set();
      let nextShot = 0;
      let maxUnwounded = 0;
      let orderAt = -1;
      for (let t = 0; t < 60 * 6; t++) {
        if (s.tick >= nextShot) {
          const target = puppets(s).filter((e) => !e.dead && dist(e, s.players[0]) <= 6 && s.lineOfSightToTarget(s.players[0], e.x, e.y))
            .sort((a, b) => dist(a, s.players[0]) - dist(b, s.players[0]))[0];
          if (target) {
            wounded.add(target.id);
            hit(s, target, WEAPONS.persival.damage, persival);
            nextShot = s.tick + WEAPONS.persival.cooldownTicks;
          } else nextShot = s.tick + 1;
        }
        if (orderAt < 0 && s.wavesOrdered.size > 0) orderAt = s.tick;
        stepSim(s, []);
        god(s);
        maxUnwounded = Math.max(maxUnwounded, puppets(s).filter((e) => e.puppetState !== 'dormant' && !wounded.has(e.id)).length);
      }
      risenUnwounded.push(maxUnwounded);
      firstOrder.push(orderAt);
    }
    R.ok(`первый выстрел по кукле логова при живом Кукловоде приказывает волну сразу (тик ≤ 1), ${N} сидов`,
      firstOrder.every((t) => t >= 0 && t <= 1), `макс. тик приказа ${Math.max(...firstOrder)}`);
    R.ok(`встают и куклы, которых выстрел не касался (вся волна раненой): минимум ${Math.min(...risenUnwounded)} за 6 с, ${N} сидов (до переноса — 0: вставали только раненые)`,
      Math.min(...risenUnwounded) >= 2, risenUnwounded.join(','));
  }

  // ── 3. После гибели Кукловода приказов нет: раненая кукла встаёт одна (В-5, ст. 1702) ──
  {
    const s = fresh();
    kill(s, s.boss);
    const w = ofWave(s, 'wave-3');
    hit(s, w[0], 5);
    stepSim(s, []);
    R.ok('после гибели Кукловода: раненая кукла встаёт сама (riseWithoutOrders), волна не приказана, соседка лежит',
      s.bossDead && s.wavesOrdered.size === 0 && w[0].puppetState === 'rising' && w[1].puppetState === 'dormant',
      `волн: ${s.wavesOrdered.size}, wave-3: ${states(w)}`);
    // Близость — тоже без приказов.
    const q = fresh();
    kill(q, q.boss);
    teleport(q, 18.5, 23.5); // 1 кл от куклы wave-3 (19,5; 23,5)
    stepSim(q, []);
    const near = ofWave(q, 'wave-3').find((e) => e.x < 20);
    R.ok('после гибели Кукловода: кукла в 1 кл от оперативника поднимается сама, без приказа волны',
      near.puppetState === 'rising' && q.wavesOrdered.size === 0, `волн: ${q.wavesOrdered.size}, ${near.puppetState}`);
  }

  // ── 4. «Страхующая» кукла: волн не имеет — раненая встаёт сама, Кукловода не тревожит и волн не приказывает ──
  {
    const s = fresh();
    const ins = puppets(s).filter((e) => e.insurance);
    hit(s, ins[0], 5);
    stepSim(s, []);
    // В-5b: урон «страхующей» будит хозяина (ст. 1700 — видит глазами каждой
    // куклы); волн у «страхующей» нет — встаёт одна, соседка лежит.
    R.ok('раненая «страхующая» встаёт одна: волны нет, вторая лежит, но хозяин насторожен и знает позицию',
      ins[0].puppetState === 'rising' && ins[1].puppetState === 'dormant' && s.wavesOrdered.size === 0
        && s.boss.alerted && s.boss.ai.knowsPlayer,
      `волн: ${s.wavesOrdered.size}, ${states(ins)}, Кукловод ${s.boss.ai.mode}, знает ${s.boss.ai.knowsPlayer}`);
  }

  // ── 5. Детерминизм: тот же сид и те же выстрелы → тот же снимок ──
  {
    const play = (seed) => {
      const s = fresh(seed);
      teleport(s, 20.5, 21.5);
      const log = [];
      const w = ofWave(s, 'wave-2');
      for (let t = 0; t < 400; t++) {
        if (t === 60) hit(s, w[0], 5);
        if (t === 200) hit(s, s.boss, 300, { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 });
        stepSim(s, []);
        god(s);
        log.push(JSON.stringify(snapshotOf(s)));
      }
      return log.join('\n');
    };
    const a = play(1);
    R.ok('ранение куклы + урон Кукловоду: тот же сид → тот же прогон; другой сид → другой', a === play(1) && a !== play(2), '');
  }
}
