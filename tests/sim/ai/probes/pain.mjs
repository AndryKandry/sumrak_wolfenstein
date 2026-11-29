// Регрессия SUMWOLF-51 (О-16). Проба «удар в спину»: урон настораживает раненого
// рядового без крика (ALARM.painAlertsWithoutShout). Тамбур, ряд 1 (коридор 1×30):
// враг стоит лицом на восток, оперативник за спиной в 1 кл. Кинжал: 18 урона,
// пробитие 2, шум 0. (Перенос пробы sim-dev tmp/sim-dev-ai/probe-pain.mjs
// без изменений проверок.)
export function runPainProbe(R, L) {
  const { S, state, stepSim, ofKind, keepOnly, teleport, hit, god } = L;
  const { ENEMIES, COMBAT, WEAPONS, ALARM } = S;
  const HEAR = COMBAT.hearingDelayTicks;
  const knife = { piercing: WEAPONS.knife.piercing, piercesSlaveShield: false, painBonusPct: WEAPONS.knife.painBonusPct };
  const knifeTicks = WEAPONS.knife.cooldownTicks;
  R.section(`Регрессия ИИ: урон настораживает без крика — painAlertsWithoutShout=${ALARM.painAlertsWithoutShout} (SUMWOLF-51)`);

  /** Один враг kind в (10,5; 1,5) лицом на восток; скорость 0, патруль заморожен (сам не повернётся). */
  function solo(kind, seed, listeners = []) {
    const s = state(seed);
    const all = ofKind(s, kind);
    keepOnly(s, all.slice(0, 1 + listeners.length));
    const [e, ...rest] = all;
    e.x = 10.5;
    e.y = 1.5;
    e.angle = 0;
    e.speed = 0;
    e.ai.wander.ticksLeft = 10 ** 6;
    listeners.forEach(([x, y, angle], i) => {
      rest[i].x = x;
      rest[i].y = y;
      rest[i].angle = angle;
      rest[i].speed = 0;
      rest[i].ai.wander.ticksLeft = 10 ** 6;
    });
    teleport(s, 9.5, 1.5);
    return { s, e, rest };
  }

  // ── 1. Кинжал в спину: после первого удара раненый насторожен и повернулся (200 прогонов) ──
  for (const kind of ['raider', 'soldier']) {
    const N = 200;
    let dead = 0;
    let alerted = 0;
    let faced = 0;
    let knowPos = 0;
    let neighboursAlerted = 0;
    for (let seed = 1; seed <= N; seed++) {
      // Слушатель в 2 кл восточнее: в радиусе крика (4 кл), на прямой, спиной к оперативнику.
      const { s, e, rest } = solo(kind, seed, [[12.5, 1.5, 0]]);
      stepSim(s, []);
      god(s);
      hit(s, e, WEAPONS.knife.damage, knife);
      for (let t = 0; t < knifeTicks + 30; t++) {
        stepSim(s, []);
        god(s);
      }
      if (e.dead) dead++;
      else {
        if (e.alerted) alerted++;
        if (Math.cos(e.angle) < 0) faced++;
        if (e.ai.knownX === s.players[0].x && e.ai.knownY === s.players[0].y) knowPos++;
      }
      if (rest[0].alerted) neighboursAlerted++;
    }
    R.ok(`${kind}: удар кинжалом в спину + 0,5 с — насторожен, повернулся к оперативнику и знает его позицию: ${alerted} / ${faced} / ${knowPos} из ${N} (до переноса — 0 / 0)`,
      alerted === N && faced === N && knowPos === N, `погибших ${dead}`);
    R.ok(`${kind}: раненый НЕ кричит — сосед в 2 кл на прямой спокоен во всех ${N} прогонах (крик — только по зрению)`,
      neighboursAlerted === 0, `настороженных соседей ${neighboursAlerted}`);
  }

  // ── 2. Четыре удара в спину: солдат больше не гибнет, не повернувшись ──
  {
    const N = 200;
    let turnedBeforeDeath = 0;
    let survivedTurned = 0;
    for (let seed = 1; seed <= N; seed++) {
      const { s, e } = solo('soldier', seed);
      let turned = false;
      for (let i = 0; i < 4; i++) {
        hit(s, e, WEAPONS.knife.damage, knife);
        for (let t = 0; t < knifeTicks; t++) {
          stepSim(s, []);
          god(s);
        }
        if (Math.cos(e.angle) < 0) turned = true;
      }
      if (turned) turnedBeforeDeath++;
      if (!e.dead && turned) survivedTurned++;
    }
    const hp = ENEMIES.soldier.hp;
    const armor = Math.max(0, ENEMIES.soldier.armor - WEAPONS.knife.piercing);
    const lethal = Math.ceil(hp / Math.max(1, WEAPONS.knife.damage - armor));
    R.ok(`солдат, 4 удара в спину (смертельных нужно ${lethal}): повернулся до гибели в ${turnedBeforeDeath} из ${N} (до переноса — 0 из 200)`,
      turnedBeforeDeath === N, `выжил и повернулся: ${survivedTurned}`);
  }

  // ── 3. Реакция отсчитывается с удара — и с болью, и без ──
  {
    const atk = ENEMIES.raider.melee;
    const expect = ENEMIES.raider.reactionTicks + atk.windupTicks + 1;
    const timings = { pain: new Set(), calm: new Set() };
    let noHit = 0;
    const N = 100;
    for (let seed = 1; seed <= N; seed++) {
      const { s, e } = solo('raider', seed);
      stepSim(s, []);
      god(s);
      const t0 = s.tick; // удар кинжалом — между шагами, на тике t0
      hit(s, e, WEAPONS.knife.damage, knife);
      const inPain = e.ai.painUntilTick > s.tick; // боль выпала по шансу painChancePct
      let first = -1;
      for (let t = 0; t < 150 && first < 0; t++) {
        stepSim(s, []);
        if (s.players[0].hp < s.players[0].maxHp) first = s.tick;
        god(s);
      }
      if (first < 0) noHit++;
      else timings[inPain ? 'pain' : 'calm'].add(first - t0);
    }
    const all = [...timings.pain, ...timings.calm];
    R.ok(`первый удар раненого рейдера — на тике удара + ${expect} (реакция ${ENEMIES.raider.reactionTicks} т с УДАРА + замах ${atk.windupTicks} т + кадр) и с болью, и без: ${N} из ${N}`,
      noHit === 0 && timings.pain.size === 1 && timings.calm.size === 1 && all.every((d) => d === expect),
      `с болью ${[...timings.pain].join(',')} т, без боли ${[...timings.calm].join(',')} т, без удара ${noHit}`);
  }

  // ── 4. Правило крика не задето: раненый, который УВИДЕЛ оперативника, кричит по зрению ──
  {
    // Сначала — шум (раненый не кричит), затем он поворачивается на источник и видит оперативника.
    const s = state(1);
    const [a, l] = ofKind(s, 'raider');
    keepOnly(s, [a, l]);
    a.x = 10.5;
    a.y = 1.5;
    a.angle = Math.PI;
    a.speed = 0;
    a.ai.wander.ticksLeft = 10 ** 6; // лицом к оперативнику
    l.x = 12.5;
    l.y = 1.5;
    l.angle = 0;
    l.speed = 0;
    l.ai.wander.ticksLeft = 10 ** 6;
    teleport(s, 9.5, 1.5);
    stepSim(s, []);
    for (let t = 0; t < HEAR; t++) {
      stepSim(s, []);
      god(s);
    }
    R.ok('зрящий кричит: союзник в 2 кл на прямой насторожен через 0,5 с (общее правило крика в силе)',
      a.alerted && l.alerted && l.ai.mode !== 'patrol', `${a.ai.mode}/${l.ai.mode}`);
  }

  // ── 5. Детерминизм: тот же сид и те же удары → тот же прогон ──
  {
    const play = (seed) => {
      const { s, e } = solo('soldier', seed);
      const log = [];
      for (let t = 0; t < 300; t++) {
        if (t % knifeTicks === 0) hit(s, e, WEAPONS.knife.damage, knife);
        stepSim(s, []);
        god(s);
        log.push(`${e.hp}|${e.x.toFixed(6)}|${e.y.toFixed(6)}|${e.angle.toFixed(6)}|${e.ai.mode}`);
      }
      return log.join('\n');
    };
    // Пара сидов из разных групп прогонов (диагностика tmp/simdev-60-56-64/
    // determinism-check.mjs: сид расходуется на боль и сдвиги фаз — на карте
    // Рейда группы сидов дают одинаковый лог, (7, 8) — из одной группы).
    R.ok('удары в спину: тот же сид → тот же прогон; сид из другой группы → другой', play(1) === play(1) && play(1) !== play(6), '');
  }
}
