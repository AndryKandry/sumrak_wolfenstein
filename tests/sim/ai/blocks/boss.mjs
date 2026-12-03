/**
 * Блок «Кукловод»: Щит рабов, канонный альт-килл (со «страхующими»), гибель от
 * урона, психический удар (зрительный контакт, телеграф, Броня), настороженность
 * через глаза кукол. Постановка: рядовые сняты, точки — телепортом теста.
 */
import { REID } from '../tools.mjs';

export async function runBoss(R, m, T) {
  const { createSimState, createRaidMap, snap, stepSim, step, boss, kill, hit, ofKind } = T;
  const { PUPPETEER, ENEMIES, COMBAT } = T;
  const { makeNoise } = m.combat;
  R.section('4. Кукловод: Щит рабов, альт-килл, психический удар');

  const lairOf = (s) => ofKind(s, 'puppet').filter((e) => !e.insurance && !e.dead);
  const insuranceOf = (s) => ofKind(s, 'puppet').filter((e) => e.insurance && !e.dead);
  /** Цель шага Кукловода по правилу поводка (ai.ts leashTarget): известная
   * позиция оперативника, сжатая в круг PUPPETEER.leashRadiusCells вокруг поста. */
  const leashTargetOf = (s, ai) => {
    const post = s.puppeteerPost;
    if (post === null) return { x: ai.knownX, y: ai.knownY };
    const dx = ai.knownX - post.x;
    const dy = ai.knownY - post.y;
    const len = Math.hypot(dx, dy);
    if (len <= PUPPETEER.leashRadiusCells) return { x: ai.knownX, y: ai.knownY };
    return { x: post.x + (dx / len) * PUPPETEER.leashRadiusCells, y: post.y + (dy / len) * PUPPETEER.leashRadiusCells };
  };

  // ── 1. Щит рабов и формула урона (спека §3.3) ──
  const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
  const b = boss(s);
  const lair = ofKind(s, 'puppet').filter((e) => !e.insurance);
  const insurance = ofKind(s, 'puppet').filter((e) => e.insurance);
  R.ok('11 кукол логова + 2 «страхующие»; Щит рабов на потолке 50 % (10 % × 11 → min 50)', lair.length === 11 && insurance.length === 2 && T.slaveShieldPct(s) === PUPPETEER.shieldMaxPct, `${lair.length} + ${insurance.length}; щит ${T.slaveShieldPct(s)} %`);
  const deltas = [];
  const strike = (damage, opts) => {
    const hp = b.hp;
    hit(s, b, damage, opts);
    deltas.push(hp - b.hp);
  };
  strike(20);
  strike(20, { piercesSlaveShield: true });
  strike(20, { piercing: 4 });
  strike(3);
  R.ok('урон: (20 − броня 4) × 50 % = 8; «Персей» без Щита = 16; пробитие 4 → (20 − 0) × 50 % = 10; 3 → минимум 1', deltas.join() === '8,16,10,1', deltas.join());
  R.ok('первый урон насторожил Кукловода (bossDamaged, alerted); боли нет (painChance 0)', s.bossDamaged && b.alerted && b.ai.mode === 'chase');
  const shield = [];
  for (const p of lair) {
    kill(s, p);
    shield.push(T.slaveShieldPct(s));
  }
  R.ok('Щит падает на 10 % за куклу логова: 50×6, затем 40, 30, 20, 10, 0', shield.join() === '50,50,50,50,50,50,40,30,20,10,0', shield.join());
  R.ok('истрачены все куклы логова, но 2 «страхующие» живы — Кукловод жив (канон ст. 1703)', !b.dead && insuranceOf(s).length === 2);
  const hpBefore = b.hp;
  hit(s, b, 20);
  R.ok('без Щита рабов тот же удар снимает 20 − 4 = 16', hpBefore - b.hp === 16);
  T.kill(s, insurance[0]);
  R.ok('«страхующие» в Щит не входят и держат хозяина: одна погибла — щит прежний, хозяин жив', T.slaveShieldPct(s) === 0 && !b.dead);

  // ── 2. Альт-килл: последняя кукла убивает хозяина в ту же секунду ──
  const killsBefore = s.players[0].kills;
  const tickKill = s.tick;
  T.kill(s, insurance[1]);
  R.ok('истрачена последняя («страхующая») — Кукловод гибнет ТЕМ ЖЕ ВЫЗОВОМ, без шага симуляции', b.dead && s.bossDead && s.tick === tickKill, `dead = ${b.dead}, тик ${s.tick} = ${tickKill}`);
  R.ok('«Убито»: +1 за куклу и +1 за Кукловода', s.players[0].kills === killsBefore + 2, `${killsBefore} → ${s.players[0].kills}`);
  stepSim(s, []);
  const ev = snap(s).events.filter((e) => e.kind === 'puppeteerKilled');
  R.ok('событие puppeteerKilled { cause: allPuppetsDead } на следующем тике', ev.length === 1 && ev[0].cause === 'allPuppetsDead' && ev[0].tick === tickKill + 1, JSON.stringify(ev[0]));
  const bs = snap(s).entities.find((e) => e.kind === 'puppeteer');
  R.ok('убитый Кукловод в снапшоте: dead, anim death, без hp/alerted', bs.dead === true && bs.anim === 'death' && bs.hp === undefined && bs.maxHp === undefined && bs.alerted === undefined);
  T.teleport(s, 12.5, 3.5);
  stepSim(s, []);
  R.ok('Точка эвакуации открыта гибелью Кукловода: оперативник в ней → исход evacuation', s.outcome === 'evacuation');

  // ── 2b. Обратный порядок: сначала «страхующие», последней — кукла логова ──
  {
    const q = createSimState(REID, createRaidMap());
    for (const p of insuranceOf(q)) T.kill(q, p);
    const rest = lairOf(q);
    for (let i = 0; i < rest.length - 1; i++) T.kill(q, rest[i]);
    R.ok('страхующие погибли первыми — хозяин жив, пока жива хоть одна кукла логова', !boss(q).dead && lairOf(q).length === 1);
    T.kill(q, rest[rest.length - 1]);
    R.ok('последняя кукла логова (страхующие уже мертвы) — хозяин гибнет тем же вызовом', boss(q).dead && q.bossDead);
  }

  // ── 3. Гибель от урона; после неё — ноль приказов волнам (В-5) ──
  {
    const q = createSimState(REID, createRaidMap());
    const k = q.players[0].kills;
    hit(q, boss(q), 5000, { piercesSlaveShield: true });
    R.ok('урон, превышающий HP, убивает Кукловода тем же вызовом; «Убито» +1', boss(q).dead && q.bossDead && q.players[0].kills === k + 1);
    stepSim(q, []);
    const killed = snap(q).events.filter((e) => e.kind === 'puppeteerKilled');
    R.ok('событие puppeteerKilled { cause: damage }', killed.length === 1 && killed[0].cause === 'damage');
    T.clearRankAndFile(q);
    // (20,5; 21,5): отсюда куклу wave-1 видно — но хозяин мёртв, приказа не будет.
    T.teleport(q, 20.5, 21.5);
    step(q, 200, () => []);
    R.ok('после гибели хозяина куклы видят оперативника, но волны не приказываются (В-5, ст. 1702)', q.wavesOrdered.size === 0 && ofKind(q, 'puppet').filter((e) => e.wave === 'wave-1').every((e) => e.puppetState === 'dormant'), `волн: ${q.wavesOrdered.size}`);
  }

  // ── 4. Психический удар: одиночная дуэль в Тамбуре ──
  {
    const q = createSimState(REID, createRaidMap());
    T.clearRankAndFile(q);
    T.teleport(q, 20.5, 1.5);
    T.teleport(q, 20.5, 1.5);
    boss(q).x = 5.5;
    boss(q).y = 1.5;
    boss(q).angle = 0;
    q.players[0].armorPct = 30; // тестовая постановка: как у класса с Броней 30 %
    const bo = boss(q);
    const WIND = ENEMIES.puppeteer.ranged.windupTicks;
    const CYCLE = WIND + ENEMIES.puppeteer.ranged.recoveryTicks;
    stepSim(q, []);
    R.ok('зрительный контакт (15 кл ≤ 18): насторожен, reaction 0 — замах начат первым тиком; стоит', bo.alerted && bo.ai.attack !== null && bo.ai.attack.phase === 'windup' && bo.anim === 'attack' && bo.x === 5.5);
    const hits = [];
    let hp = q.players[0].hp;
    const track = (ticks) => {
      for (let t = 0; t < ticks; t++) {
        stepSim(q, []);
        if (q.players[0].hp < hp) {
          hits.push([q.tick, hp - q.players[0].hp]);
          hp = q.players[0].hp;
        }
      }
    };
    track(WIND);
    R.ok(`телеграф 0,8 с (${WIND} тиков): удар на тике ${WIND + 1}, 18 урона — Броню (30 %) пропускает`, hits.length === 1 && hits[0][0] === WIND + 1 && hits[0][1] === 18 && q.players[0].armorPct === 30, JSON.stringify(hits));
    track(CYCLE - WIND + 2 * CYCLE);
    R.ok(`цикл 3,2 с (${CYCLE} тиков): удары ровно через цикл, стоя на месте`, hits.length === 3 && hits[1][0] === hits[0][0] + CYCLE && hits[2][0] === hits[1][0] + CYCLE && bo.x === 5.5, hits.map((h) => `${h[0]}:${h[1]}`).join(' '));
    // Укрытие: в середине телеграфа оперативник заходит в нишу Точки входа.
    const until = bo.ai.attack === null ? 0 : bo.ai.attack.nextShotTick;
    track(Math.max(0, until - q.tick - 10));
    T.teleport(q, 11.5, 3.5);
    const hitsBefore = hits.length;
    track(WIND + 10);
    R.ok('укрытие: контакт прерван в телеграфе — удара нет, замах сорван', hits.length === hitsBefore && q.lineOfSightToTarget(q.players[0], bo.x, bo.y) === false, `${q.tick}: ударов ${hits.length}`);
    const x0 = bo.x;
    const y0 = bo.y;
    const dPost0 = Math.hypot(x0 - q.puppeteerPost.x, y0 - q.puppeteerPost.y);
    track(60);
    // Цель шага без контакта — ИЗВЕСТНАЯ позиция, сжатая поводком в круг 3 кл
    // вокруг поста (ai.ts leashTarget): из Тамбура это путь К Посту, поэтому
    // смещение по x меньше шага (геометрия коридора), но цель поводка ближе.
    const target = leashTargetOf(q, bo.ai);
    const moved = Math.hypot(bo.x - x0, bo.y - y0);
    const dPost1 = Math.hypot(bo.x - q.puppeteerPost.x, bo.y - q.puppeteerPost.y);
    R.ok(
      `без контакта Кукловод надвигается на цель поводка (известная позиция ≤ ${PUPPETEER.leashRadiusCells} кл от поста)`,
      moved > 0.5 && moved <= ENEMIES.puppeteer.speedPerSec * (61 / 60) + 1e-6 && bo.alerted
        && Math.hypot(bo.x - target.x, bo.y - target.y) < Math.hypot(x0 - target.x, y0 - target.y)
        && dPost1 < dPost0,
      `сместился на ${moved.toFixed(3)} кл за 60 тиков; до цели поводка ${Math.hypot(bo.x - target.x, bo.y - target.y).toFixed(2)} кл, до поста ${dPost0.toFixed(2)} → ${dPost1.toFixed(2)}`,
    );

    // Дальность: 20 кл > зрения 18 — не видит; шум приводит в движение.
    const f = createSimState(REID, createRaidMap());
    T.clearRankAndFile(f);
    const fb = boss(f);
    fb.x = 5.5;
    fb.y = 1.5;
    T.teleport(f, 25.5, 1.5);
    stepSim(f, []);
    R.ok('дальше 18 кл Кукловод не видит и не насторожен', !fb.alerted && fb.ai.attack === null);
    // Шум прозвучал на тике 1: реакция — на тике 1 + hearingDelayTicks, ни тиком раньше.
    makeNoise(f, 25.5, 1.5, 25);
    step(f, COMBAT.hearingDelayTicks);
    R.ok(`шум выстрела: через ${COMBAT.hearingDelayTicks} тиков ещё не среагировал, ни тиком раньше (В-8)`, !fb.alerted, `тик ${f.tick}`);
    step(f, 1);
    // Без зрительного контакта услышанное даёт «поиск по тревоге» с известной
    // позицией источника: насторожен, знает, куда идти.
    R.ok('услышал — насторожен и ищет у источника шума (search, позиция известна)', fb.alerted && fb.ai.mode === 'search' && fb.ai.knowsPlayer && fb.ai.knownX === 25.5 && fb.ai.knownY === 1.5, `${fb.ai.mode}, позиция (${fb.ai.knownX}; ${fb.ai.knownY})`);
    const nx = fb.x;
    const ny = fb.y;
    const dPostN0 = Math.hypot(nx - f.puppeteerPost.x, ny - f.puppeteerPost.y);
    step(f, 60);
    // Тот же поводок и в поиске: цель — известная позиция шума, сжатая в круг 3 кл
    // вокруг поста (ai.ts leashTarget). Путь в логово — по маршруту карты.
    const targetN = leashTargetOf(f, fb.ai);
    const movedN = Math.hypot(fb.x - nx, fb.y - ny);
    const dPostN1 = Math.hypot(fb.x - f.puppeteerPost.x, fb.y - f.puppeteerPost.y);
    R.ok(
      'идёт к источнику шума — к цели поводка, не дальше круга от поста',
      movedN > 0.5 && movedN <= ENEMIES.puppeteer.speedPerSec * (61 / 60) + 1e-6
        && Math.hypot(fb.x - targetN.x, fb.y - targetN.y) < Math.hypot(nx - targetN.x, ny - targetN.y)
        && dPostN1 < dPostN0,
      `сместился на ${movedN.toFixed(3)} кл за 60 тиков; до цели поводка ${Math.hypot(fb.x - targetN.x, fb.y - targetN.y).toFixed(2)} кл, до поста ${dPostN0.toFixed(2)} → ${dPostN1.toFixed(2)}`,
    );
  }

  // ── 5. Глаза кукол: «страхующие» в техзоне настораживают хозяина ──
  {
    const q = createSimState(REID, createRaidMap());
    T.clearRankAndFile(q);
    const bo = boss(q);
    const bx = bo.x;
    const by = bo.y;
    T.teleport(q, 7.5, 20.5); // вход в металлическую камеру: страхующие в 2,24 кл
    stepSim(q, []);
    const ins = ofKind(q, 'puppet').filter((e) => e.insurance);
    R.ok('оперативник у «страхующих»: они поднялись, а Кукловод насторожен их глазами — за всю карту', ins.every((e) => e.puppetState === 'rising') && bo.alerted && bo.ai.linkedSight, `страхующие: ${ins.map((e) => e.puppetState).join(',')}; хозяин (${bx}; ${by})`);
    R.ok('насторожен — но волны логова не приказаны', q.wavesOrdered.size === 0);
  }
}
