// Регрессия SUMWOLF-90 (В-15, В-16): огневая дисциплина рядовых и тело врага.
// Постановка — арены без дверей, враги стоят (скорость 0, патруль заморожен):
// проверяется правило, а не подход врагов. (Перенос пробы game-designer
// tmp/gd-sumwolf90; проверки без изменений.)
//  1. Союзник на линии огня: задний не стреляет сквозь переднего; переднего не
//     стало — стреляет в свой цикл; флаг allyBlocksLineOfFire = false — стреляет.
//  2. Союзник вышел на линию в середине замаха — замах сорван, выстрела нет.
//  3. Очередь стрелков: одновременно ведут дальний бой не более
//     ENEMIES[kind].maxShooters ближних; стрелок пал — очередь идёт дальше;
//     число читается sim (3 → стреляют трое).
//  4. Ближний бой — вне очереди: трое в радиусе удара бьют все.
//  5. Тело врага 0,3: в коридор шириной в клетку двое не проходят рядом.
//  6. Очередь детерминирована: тот же сид — те же снапшоты.
//  7. Очередь держит только тот, кто вправе стрелять (SUMWOLF-95): ближний в
//     радиусе удара и стоящий в боли места не держат — дальний с чистой линией
//     начинает огонь в свою реакцию; ближний в дальности и не в боли — держит.
export function runFireDisciplineProbe(R, L) {
  const { S, stepSim, snapshotOf, ofKind, kill, god, hit, arenaOf } = L;
  const { ENEMIES, ENEMY_FIRE, ENEMY_BODY_RADIUS, WEAPONS, COMBAT } = S;
  const WEST = Math.PI;
  R.section(`Регрессия ИИ: огневая дисциплина рядовых — allyBlocksLineOfFire=${ENEMY_FIRE.allyBlocksLineOfFire}, maxShooters рейдер ${ENEMIES.raider.maxShooters} / солдат ${ENEMIES.soldier.maxShooters}, тело врага ${ENEMY_BODY_RADIUS} (SUMWOLF-90)`);

  /** Координаты спавнов — центры клеток арены. */
  /** Союзник-тело: кукла без приказа (активна, стоит) — на линии огня, но не стрелок. */
  const puppet = (cx, cy) => ({ kind: 'puppet', x: cx + 0.5, y: cy + 0.5, wave: 'wave-1' });
  /** Рейдер в центре клетки (cx, cy), лицом на запад — к оперативнику. */
  const raider = (cx, cy) => ({ kind: 'raider', x: cx + 0.5, y: cy + 0.5, angle: WEST });
  const soldier = (cx, cy) => ({ kind: 'soldier', x: cx + 0.5, y: cy + 0.5, angle: WEST });
  /** Рейдер в точке (x; y) под углом angle — для тесных постановок. */
  const raiderAt = (x, y, angle = WEST) => ({ kind: 'raider', x, y, angle });
  const isRanged = (e) => !e.dead && e.ai !== null && e.ai.attack !== null && e.ai.attack.kind === 'ranged';
  /** Арена (по умолчанию 16×7, открыты ряды y = 1..5), оперативник в (px; py); все враги стоят. */
  const stage = (spawns, w = 16, h = 7, px = 2, py = 2, blocks = [], evac = null) => {
    const { s } = arenaOf(w, h, blocks, spawns, px, py, L.REID, '', evac);
    for (const e of s.entities) {
      if (e.enemy === null || e.ai === null) continue;
      e.speed = 0;
      e.ai.wander.ticksLeft = 10 ** 6;
      if (e.kind === 'puppet') e.puppetState = 'active';
    }
    return s;
  };
  /**
   * Прогон ticks тиков врагов вида kind: максимум одновременно ведущих дальний
   * бой, начавшие замах (по id), число выстрелов (снаряд очереди израсходован;
   * сорванный замах снарядов не тратит), тик первого выстрела. Состояние атаки
   * читается после шага и сравнивается с предыдущим — старт замаха и выстрел
   * видны по смене начала замаха и по убыванию оставшихся снарядов.
   */
  const watch = (s, kind, ticks, each) => {
    let maxSim = 0;
    let shots = 0;
    let firstShot = -1;
    const starters = new Set();
    const prev = new Map();
    for (let t = 0; t < ticks; t++) {
      maxSim = Math.max(maxSim, ofKind(s, kind).filter(isRanged).length);
      stepSim(s, []);
      god(s);
      for (const e of ofKind(s, kind)) {
        const attack = e.ai === null ? null : e.ai.attack;
        const was = prev.get(e.id) ?? null;
        if (attack !== null && attack.kind === 'ranged') {
          if (was === null || was.startTick !== attack.startTick) starters.add(e.id);
          else if (attack.shotsLeft < was.shotsLeft) {
            shots++;
            if (firstShot < 0) firstShot = t;
          }
        }
        prev.set(e.id, attack === null ? null : { startTick: attack.startTick, shotsLeft: attack.shotsLeft });
      }
      if (each) each(s, t);
    }
    return { maxSim, starters: [...starters].sort((a, b) => a - b), shots, firstShot };
  };

  // ── 1. Союзник на линии огня ──
  {
    const a = stage([puppet(5, 2), raider(8, 2)]);
    const [back] = ofKind(a, 'raider');
    const w = watch(a, 'raider', 200);
    R.ok('союзник на линии огня: задний рейдер (видит оперативника) за 200 тиков не начал дальнюю атаку', back.ai.seesPlayer === true && w.starters.length === 0 && w.shots === 0, `видит ${back.ai.seesPlayer}, замахов ${w.starters.length}, выстрелов ${w.shots}`);
    kill(a, ofKind(a, 'puppet')[0]);
    const w2 = watch(a, 'raider', 80);
    const cycle = ENEMIES.raider.ranged.windupTicks;
    R.ok('переднего не стало: задний стреляет в свой цикл — замах с ближайшего тика, выстрел через замах', w2.starters.includes(back.id) && w2.shots === 1 && w2.firstShot >= cycle && w2.firstShot <= cycle + 2, `замахи [${w2.starters.join(',')}], выстрелов ${w2.shots}, первый через ${w2.firstShot} тиков (замах ${cycle})`);
    const saved = ENEMY_FIRE.allyBlocksLineOfFire;
    ENEMY_FIRE.allyBlocksLineOfFire = false;
    let w3;
    try {
      w3 = watch(stage([puppet(5, 2), raider(8, 2)]), 'raider', 120);
    } finally {
      ENEMY_FIRE.allyBlocksLineOfFire = saved;
    }
    R.ok('флаг allyBlocksLineOfFire = false: рейдер стреляет сквозь союзника — правило читается sim', w3.shots === 1 && w3.starters.length === 1, `замахов ${w3.starters.length}, выстрелов ${w3.shots}`);
  }

  // ── 2. Союзник вышел на линию в середине замаха ──
  {
    const s = stage([puppet(5, 4), raider(8, 2)]); // кукла сбоку: линия свободна
    const [back] = ofKind(s, 'raider');
    watch(s, 'raider', ENEMIES.raider.reactionTicks + 10); // замах в ходу
    const windup = back.ai.attack !== null && back.ai.attack.phase === 'windup';
    const ally = ofKind(s, 'puppet')[0];
    ally.x = 5.5; // тестовая постановка: союзник встал на линию огня
    ally.y = 2.5;
    let aborted = false;
    const w = watch(s, 'raider', 120, (q) => {
      const attack = back.ai.attack;
      if (attack !== null && attack.phase === 'recover' && attack.shotsLeft === attack.atk.burst) aborted = true;
    });
    R.ok('союзник вышел на линию в середине замаха: замах сорван (восстановление впустую), выстрела нет', windup && aborted && w.shots === 0, `замах был ${windup}, срыв ${aborted}, выстрелов ${w.shots}`);
  }

  // ── 3. Очередь стрелков ──
  for (const [kind, make, row] of [['raider', raider, 7], ['soldier', soldier, 8]]) {
    const cap = ENEMIES[kind].maxShooters;
    const s = stage([make(row, 1), make(row, 2), make(row, 3)]);
    const center = ofKind(s, kind).find((e) => e.y === 2.5);
    const w = watch(s, kind, 300);
    R.ok(`${kind}: трое со свободными линиями — одновременно ведут дальний бой не более ${cap} (ENEMIES.${kind}.maxShooters), начал — ближний`, w.maxSim === cap && w.starters.length === cap && w.starters.includes(center.id), `максимум ${w.maxSim}, начали [${w.starters.join(',')}] (ближний #${center.id})`);
    kill(s, center);
    const w2 = watch(s, kind, 300);
    R.ok(`${kind}: ближний стрелок пал — очередь идёт дальше: замах начинает следующий, предел тот же`, w2.maxSim <= cap && w2.starters.some((id) => id !== center.id), `максимум ${w2.maxSim}, начали [${w2.starters.join(',')}]`);
  }
  {
    const saved = ENEMIES.raider.maxShooters;
    ENEMIES.raider.maxShooters = 3;
    let w;
    try {
      w = watch(stage([raider(7, 1), raider(7, 2), raider(7, 3)]), 'raider', 120);
    } finally {
      ENEMIES.raider.maxShooters = saved;
    }
    R.ok('число читается sim: maxShooters = 3 — стреляют трое (залп, как до SUMWOLF-90)', w.maxSim === 3 && w.starters.length === 3, `максимум ${w.maxSim}, начали [${w.starters.join(',')}]`);
  }

  // ── 4. Ближний бой — вне очереди ──
  {
    // Оперативник в (4,5; 3,5) арены 9×7; трое в 1,0 кл: восток, северо-запад, юго-запад.
    const at = (x, y) => raiderAt(x, y, Math.atan2(3.5 - y, 4.5 - x));
    const s = stage([at(5.5, 3.5), at(4.0, 4.37), at(4.0, 2.63)], 9, 7, 4, 3);
    const hitters = new Set();
    const origHit = s.hitPlayer;
    s.hitPlayer = (tg, damage, ignoresArmor, fromX, fromY, psychic) => {
      let best = null;
      let bestD = Infinity;
      for (const e of ofKind(s, 'raider')) {
        const d = Math.hypot(e.x - fromX, e.y - fromY);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      hitters.add(best.id);
      return origHit(tg, damage, ignoresArmor, fromX, fromY, psychic);
    };
    watch(s, 'raider', 60 * 4);
    R.ok('ближний бой — вне очереди: трое в радиусе удара бьют все (у рейдера maxShooters = 1)', hitters.size === 3, `били [${[...hitters].sort().join(',')}]`);
  }

  // ── 5. Тело врага 0,3: в коридор шириной в клетку двое не проходят рядом ──
  {
    // Коридор 10×3: открыта строка y = 1 (x = 1..8); оперативник на западе, рейдеры идут.
    const { s } = arenaOf(10, 3, [], [raiderAt(5.5, 1.5), raiderAt(6.5, 1.5)], 1, 1, L.REID, '', { x: 8.5, y: 1.5 });
    const [front, back] = ofKind(s, 'raider');
    let minPair = Infinity;
    let minPlayer = Infinity;
    let passed = false;
    let offRow = false;
    for (let t = 0; t < 300; t++) {
      stepSim(s, []);
      god(s);
      minPair = Math.min(minPair, Math.hypot(front.x - back.x, front.y - back.y));
      minPlayer = Math.min(minPlayer, Math.hypot(front.x - s.players[0].x, front.y - s.players[0].y));
      if (back.x < front.x) passed = true;
      if (front.y < 1.3 || front.y > 1.7 || back.y < 1.3 || back.y > 1.7) offRow = true;
    }
    R.ok(`тело врага ${ENEMY_BODY_RADIUS}, оперативника 0,2: в коридоре шириной в клетку идущие в затылок двое не расходятся парой и не обгоняют`, front.radius === ENEMY_BODY_RADIUS && s.players[0].radius === 0.2 && minPair >= 2 * ENEMY_BODY_RADIUS - 1e-6 && !passed && !offRow, `мин. дистанция между телами ${minPair.toFixed(3)} (норма ≥ ${(2 * ENEMY_BODY_RADIUS).toFixed(1)}), обгон ${passed}, сошёл с ряда ${offRow}`);
    // Рейдер останавливается в радиусе удара (1,2 кл): в радиусе удара враг стоит и бьёт.
    R.ok('передний доходит до радиуса удара (1,2 кл) и останавливается, задний — в затылок на дистанции тел', minPlayer >= ENEMIES.raider.melee.rangeCells - 0.05 && minPlayer <= ENEMIES.raider.melee.rangeCells + 1e-6 && back.x > front.x, `мин. дистанция до оперативника ${minPlayer.toFixed(3)}, передний x ${front.x.toFixed(2)}, задний x ${back.x.toFixed(2)}`);
    R.ok('0,25 < ENEMY_BODY_RADIUS < 0,5: двое не проходят рядом (2r > 1 − 2r), один проходит (1 − 2r > 0)', ENEMY_BODY_RADIUS > 0.25 && ENEMY_BODY_RADIUS < 0.5 && 2 * ENEMY_BODY_RADIUS > 1 - 2 * ENEMY_BODY_RADIUS, `${ENEMY_BODY_RADIUS}`);
  }

  // ── 6. Детерминизм очереди ──
  {
    const run = () => {
      const s = stage([raider(7, 1), raider(7, 2), raider(7, 3)]);
      const log = [];
      for (let t = 0; t < 180; t++) {
        stepSim(s, []);
        god(s);
        if (t % 30 === 29) log.push(JSON.stringify(snapshotOf(s)));
      }
      return log.join('|');
    };
    R.ok('очередь детерминирована: тот же сид и команды — те же снапшоты (6 точек за 3 с)', run() === run());
  }

  // ── 7. Очередь держит только тот, кто вправе стрелять (SUMWOLF-95) ──
  {
    const REACT = ENEMIES.raider.reactionTicks;
    const WINDUP = ENEMIES.raider.ranged.windupTicks;
    const REACH = ENEMIES.raider.melee.rangeCells;
    R.section(`Регрессия ИИ: очередь стрелков — боль и радиус удара места не держат (SUMWOLF-95); реакция ${REACT} т, замах ${WINDUP} т, радиус удара ${REACH} кл, боль ${COMBAT.painTicks} т`);
    // Арена 12×7, оперативник в (2,5; 2,5). Ближний рейдер в 1,0 кл (в радиусе удара),
    // дальний в (8,5; 5,5) — 6,7 кл; его линия огня на оперативника не задевает
    // силуэт ближнего (В-15a ни при каком исходе не блокирует).
    const spawns = () => [raiderAt(3.5, 2.5, WEST), raiderAt(8.5, 5.5, Math.atan2(2.5 - 5.5, 2.5 - 8.5))];
    /** Сцена «ближний + дальний на одной цели»: speed 0 — стоят, иначе штатная скорость вида. */
    const stage95 = (speed = 0) => {
      const s = stage(spawns(), 12, 7, 2, 2);
      const [near, far] = ofKind(s, 'raider');
      if (speed !== 0) for (const e of [near, far]) e.speed = ENEMIES.raider.speedPerSec;
      return { s, near, far };
    };

    // 7a. Ближний в радиусе удара держал очередь вида — дальний с чистой линией не стрелял (до фикса: 300 т без замаха).
    //     Считаются выстрелы и замахи (состояние атаки), не попадания: на 6,7 кл с разбросом 5° попадание — вопрос сида.
    {
      const { s, near, far } = stage95();
      let swings = 0;
      let prevPhase = null;
      const w = watch(s, 'raider', 300, () => {
        const a = near.ai.attack;
        if (a !== null && a.kind === 'melee' && a.phase === 'recover' && prevPhase === 'windup') swings++;
        prevPhase = a === null ? null : a.phase;
      });
      R.ok('ближний в радиусе удара + дальний в 6,7 кл сбоку: дальний начинает замах в свою реакцию (≤ реакции + 2 т после обнаружения), первый выстрел через замах',
        far.ai.seesPlayer && w.starters.length === 1 && w.starters[0] === far.id && w.shots >= 2 && w.firstShot >= REACT + WINDUP && w.firstShot <= REACT + WINDUP + 2,
        `дальний видит ${far.ai.seesPlayer}, начинали [${w.starters.join(',')}], выстрелов ${w.shots}, первый на тике ${w.firstShot} (реакция ${REACT} + замах ${WINDUP})`);
      R.ok('ближний в это время бьёт в ближнем бою — огонь параллелен: удар вблизи и выстрел издали в одном окне', swings >= 2 && w.shots >= 2 && !w.starters.includes(near.id), `ударов вблизи ${swings}, выстрелов издали ${w.shots}, дальнюю атаку начинали [${w.starters.join(',')}]`);
    }
    // 7b. Штатная скорость: дальний стреляет на подходе, пока ближний бьёт вблизи, и лишь потом доходит до радиуса удара.
    {
      const { s, near, far } = stage95(ENEMIES.raider.speedPerSec);
      let nearSwings = 0;
      let shotBeforeReach = 0;
      let firstMeleeTick = -1;
      let prevShots = null;
      let prevPhase = null;
      for (let t = 0; t < 300; t++) {
        stepSim(s, []);
        god(s);
        const a = far.ai.attack;
        const rangedNow = a !== null && a.kind === 'ranged';
        if (rangedNow && prevShots !== null && a.shotsLeft < prevShots && Math.hypot(far.x - s.players[0].x, far.y - s.players[0].y) > REACH) shotBeforeReach++;
        if (a !== null && a.kind === 'melee' && firstMeleeTick < 0) firstMeleeTick = s.tick;
        prevShots = rangedNow ? a.shotsLeft : null;
        const n = near.ai.attack;
        if (n !== null && n.kind === 'melee' && n.phase === 'recover' && prevPhase === 'windup') nearSwings++;
        prevPhase = n === null ? null : n.phase;
      }
      R.ok('на подходе (штатная скорость): дальний стреляет, пока не дошёл до радиуса удара, — вблизи уже бьёт ближний', shotBeforeReach >= 1 && nearSwings >= 1 && firstMeleeTick > REACT + WINDUP && firstMeleeTick <= 300, `выстрелов до радиуса удара ${shotBeforeReach}, ударов ближнего ${nearSwings}, дальний в ближнем бою с тика ${firstMeleeTick}`);
    }
    // 7c. Боль: ближний в 2,5 кл ведёт огонь, дальний ждёт; удар кинжалом (боль 100 %) — дальний начинает замах первым тиком боли.
    {
      const knife = { piercing: WEAPONS.knife.piercing, piercesSlaveShield: false, painBonusPct: WEAPONS.knife.painBonusPct };
      const run = (withHit) => {
        const s = stage([raiderAt(5.0, 2.5, WEST), raiderAt(8.5, 5.5, Math.atan2(2.5 - 5.5, 2.5 - 8.5))], 12, 7, 2, 2);
        const [near, far] = ofKind(s, 'raider');
        let farStart = -1;
        let farShots = 0;
        let painUntil = -1;
        let prevShots = null;
        for (let t = 0; t < 200; t++) {
          if (withHit && s.tick === 100) hit(s, near, WEAPONS.knife.damage, knife);
          if (withHit && painUntil < 0 && near.ai.painUntilTick > s.tick) painUntil = near.ai.painUntilTick;
          stepSim(s, []);
          god(s);
          const a = far.ai.attack;
          if (a !== null && a.kind === 'ranged') {
            if (farStart < 0) farStart = s.tick;
            if (prevShots !== null && a.shotsLeft < prevShots) farShots++;
          }
          prevShots = a !== null && a.kind === 'ranged' ? a.shotsLeft : null;
        }
        return { farStart, farShots, painUntil, log: JSON.stringify(snapshotOf(s)) };
      };
      const calm = run(false);
      const pain = run(true);
      R.ok('без боли очередь прежняя: ближний в дальности (2,5 кл, вне удара) держит очередь — дальний за 200 т не начинал', calm.farStart < 0 && calm.farShots === 0, `дальний начал на тике ${calm.farStart}, выстрелов ${calm.farShots}`);
      R.ok('ближний во флинче (боль 100 % с тика 100): дальний начинает замах не позже 2 т от начала боли и стреляет через замах, начатого болью не лишается',
        pain.painUntil === 100 + COMBAT.painTicks && pain.farStart >= 100 && pain.farStart <= 102 && pain.farShots >= 1 && pain.farStart + WINDUP > pain.painUntil,
        `боль до тика ${pain.painUntil}, дальний начал на тике ${pain.farStart}, выстрелов ${pain.farShots}`);
      R.ok('сцена с болью детерминирована: тот же сид и тот же удар — тот же снапшот', run(true).log === pain.log);
    }
    // 7d. Кукла в радиусе удара — не стрелок и прежде: правило рядовых не задело (кукла maxShooters = 0).
    {
      const s = stage([puppet(3, 2), raiderAt(8.5, 5.5, Math.atan2(2.5 - 5.5, 2.5 - 8.5))], 12, 7, 2, 2);
      const w = watch(s, 'raider', 200);
      R.ok('кукла в радиусе удара + рейдер в 6,7 кл: рейдер стреляет (кукла — вне очереди, как прежде)', w.starters.length === 1 && w.shots >= 1, `начинали [${w.starters.join(',')}], выстрелов ${w.shots}`);
    }
  }
}
