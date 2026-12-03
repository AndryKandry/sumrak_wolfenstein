/**
 * Блок «ИИ рядовых врагов»: тайминги ближней и дальней атаки, модель точности
 * (средний урон по дистанции — §6.1), очередь и манёвры солдата, тревога и
 * шум, обнаружение Разведчика, поиск, путь вокруг простенка, боль, смерть.
 * Постановка: на карте остаются только враги под тестом (остальные сняты),
 * точки — телепортом; где проверяется расписание или точность, врагу в тесте
 * обнуляется скорость (дуэль на месте) — это помечено в комментарии.
 */
import { REID } from '../tools.mjs';

export async function runEnemyAi(R, m, T) {
  const { createSimState, createRaidMap, stepSim, step, kill, ofKind } = T;
  const { ENEMIES, COMBAT } = T;
  const { SCOUT, CLASSES } = m.stats;
  const { makeNoise, inflictPain } = m.combat;
  const { classDetectionPct, classArmorPct } = m.player;
  const { isSolidBody } = m.entities;
  const { isFree, BODY_RADIUS } = m.collision;
  R.section('5. ИИ врагов: рейдер, солдат, тревога, поиск, путь');

  /** Карта без врагов, кроме вида `keep`; возвращает состояние. */
  const bare = (keep, seed = REID) => {
    const s = createSimState(seed, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    for (const e of s.entities) {
      if (e.kind !== 'item' && e.kind !== keep) kill(s, e);
    }
    return s;
  };
  /**
   * Один враг вида kind в точке (ex, ey); оперативник в (px, py). По умолчанию
   * враг смотрит НА оперативника; явный angle задаёт иное (спиной — Math.PI).
   */
  const solo = (kind, ex, ey, px, py, angle = null, seed = REID) => {
    const s = bare(kind, seed);
    const all = ofKind(s, kind);
    const e = all[0];
    for (const other of all.slice(1)) kill(s, other);
    e.x = ex;
    e.y = ey;
    e.angle = angle === null ? Math.atan2(py - ey, px - ex) : angle;
    T.teleport(s, px, py);
    return { s, e };
  };
  /** Следить за уроном оперативника: [тик снапшота, урон]; HP восстанавливается, чтобы не умереть. */
  const tracker = (s) => {
    const hits = [];
    let hp = s.players[0].hp;
    return () => {
      if (s.players[0].hp < hp) {
        hits.push([s.tick, hp - s.players[0].hp]);
        s.players[0].hp = s.players[0].maxHp;
        hp = s.players[0].hp;
      }
      return hits;
    };
  };
  const place = (q, kind, ex, ey, px, py, speed) => {
    const all = ofKind(q, kind);
    const e = all[0];
    for (const other of all.slice(1)) kill(q, other);
    e.x = ex;
    e.y = ey;
    e.angle = Math.atan2(py - ey, px - ex);
    e.speed = speed;
    T.teleport(q, px, py);
    return e;
  };

  const R_ = ENEMIES.raider;
  const S_ = ENEMIES.soldier;

  // ── 1. Рейдер: ближний бой ──
  {
    const { s, e } = solo('raider', 5.5, 1.5, 6.5, 1.5);
    const atk = R_.melee;
    const first = R_.reactionTicks + atk.windupTicks + 1; // снапшот-тик первого удара
    stepSim(s, []);
    R.ok('рейдер в упор заметил оперативника (зрение, поле 110°, луч) и насторожен', e.alerted && e.ai.mode === 'chase');
    const hit = tracker(s);
    step(s, first - 2, hit);
    R.ok(`реакция ${R_.reactionTicks} т: до неё удара нет; с тика ${R_.reactionTicks} идёт замах ${atk.windupTicks} т (телеграф 0,3 с, anim attack)`, hit().length === 0 && e.ai.attack !== null && e.ai.attack.phase === 'windup' && e.anim === 'attack' && s.tick === first - 1, `тиков ударов ${hit().length}, anim ${e.anim}`);
    step(s, 1, hit);
    R.ok(`ближний бой: первый удар на тике ${first}, урон ${atk.damage}`, hit().length === 1 && hit()[0][0] === first && hit()[0][1] === atk.damage, JSON.stringify(hit()));
    const cycle = atk.windupTicks + atk.recoveryTicks;
    step(s, cycle * 3, hit);
    R.ok(`цикл ${cycle} т (1,0 с): удары ровно через цикл, в радиусе 1,2 кл`, hit().length === 4 && hit().every((h, i) => i === 0 || h[0] === hit()[i - 1][0] + cycle), hit().map((h) => h[0]).join(' '));
    R.ok('кадр атаки держится ровно замах; в восстановлении — idle/walk, не attack', e.anim !== 'attack');
  }

  // ── 2. Рейдер: дальняя атака с места и точность по дистанции ──
  {
    const ranged = R_.ranged;
    const shot = R_.reactionTicks + ranged.windupTicks + 1; // 67
    const { s, e } = solo('raider', 5.5, 1.5, 8.5, 1.5);
    e.speed = 0; // дуэль на месте: измеряем расписание и модель попадания
    step(s, shot - 1);
    R.ok(`с прямой видимостью до ${ranged.rangeCells} кл рейдер стреляет с замаха ${ranged.windupTicks} т (0,6 с), стоя`, e.ai.attack !== null && e.ai.attack.kind === 'ranged' && e.ai.attack.phase === 'windup' && e.x === 5.5 && e.y === 1.5);
    step(s, 1);
    R.ok(`выстрел на тике ${shot}: очередь в восстановлении`, e.ai.attack !== null && e.ai.attack.phase === 'recover' && s.tick === shot);
    /** Доля попаданий первым выстрелом на дистанции cells по seeds сидам. */
    const hitRate = (cells, seeds) => {
      let hits = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const q = bare('raider', seed);
        place(q, 'raider', 5.5, 1.5, 5.5 + cells, 1.5, 0);
        const h = tracker(q);
        step(q, shot, h);
        if (h().length > 0) hits++;
      }
      return hits / seeds;
    };
    const rate3 = hitRate(3, 600);
    const rate9 = hitRate(9, 600);
    R.ok('точность рейдера с 3 кл ≈ 76 % → средний урон атаки 5,4 (§6.1: 5,4)', rate3 > 0.7 && rate3 < 0.82, `доля ${rate3.toFixed(3)}, средний урон ${(7 * rate3).toFixed(2)}`);
    R.ok('точность рейдера с 9 кл ≈ 25 % → средний урон 1,8 (§6.1: 1,8)', rate9 > 0.2 && rate9 < 0.31, `доля ${rate9.toFixed(3)}, средний урон ${(7 * rate9).toFixed(2)}`);
    // Стена закрывает от выстрела: между рейдером и оперативником — простенок казарм.
    const w = bare('raider');
    const wr = place(w, 'raider', 5.5, 6.5, 5.5, 8.5, 0); // простенок (5..6, 7) между ними
    step(w, 120);
    R.ok('за стеной рейдер оперативника не видит и не стреляет', !wr.alerted && w.players[0].hp === w.players[0].maxHp);
  }

  // ── 3. Солдат: очередь 3 × 9 с интервалом 6 т, цикл 2,2 с ──
  {
    const rng = S_.ranged;
    const first = S_.reactionTicks + rng.windupTicks + 1; // 67 — снапшот-тик первого снаряда
    const { s, e } = solo('soldier', 22.5, 12.5, 22.5, 4.5);
    e.speed = 0; // очередь на месте: проверяем расписание
    step(s, first - 1);
    R.ok(`солдат с 8 кл (зона 6–12) стоит и целится: замах ${rng.windupTicks} т после реакции ${S_.reactionTicks} т`, e.ai.attack !== null && e.ai.attack.phase === 'windup' && e.ai.attack.shotsLeft === rng.burst && e.x === 22.5 && e.y === 12.5);
    const left = [];
    for (let t = first; t <= first + rng.burstIntervalTicks * (rng.burst - 1) + 1; t++) {
      stepSim(s, []);
      left.push(e.ai.attack === null ? '-' : e.ai.attack.phase === 'recover' ? 'r' : String(e.ai.attack.shotsLeft));
    }
    // Осталось снарядов по кадрам: 2 — после первого, 1 — после второго, r — после третьего.
    const expected = ['2', '2', '2', '2', '2', '2', '1', '1', '1', '1', '1', '1', 'r', 'r'].join('');
    R.ok(`очередь: снаряды на тиках ${first}, ${first + rng.burstIntervalTicks}, ${first + 2 * rng.burstIntervalTicks}, затем восстановление ${rng.recoveryTicks} т`, left.join('') === expected, left.join(''));
    // Первые снаряды следующих очередей: цикл = замах + 2 интервала + восстановление.
    const cycle = rng.windupTicks + rng.burstIntervalTicks * (rng.burst - 1) + rng.recoveryTicks;
    const firsts = [];
    let prev = 'r';
    for (let t = 0; t < cycle * 2 + 10; t++) {
      stepSim(s, []);
      const tag = e.ai.attack === null ? '-' : e.ai.attack.phase === 'recover' ? 'r' : String(e.ai.attack.shotsLeft);
      if (tag === '2' && prev === '3') firsts.push(s.tick);
      prev = tag;
    }
    R.ok(`цикл ${cycle} т (2,2 с): следующие очереди ровно через цикл`, firsts.length === 2 && firsts[0] === first + cycle && firsts[1] === first + 2 * cycle, firsts.join(' '));
  }

  // ── 4. Солдат: урон очереди по дистанции (§6.1: 27 / 14,7 / 11,1) ──
  {
    const burstTicks = S_.reactionTicks + S_.ranged.windupTicks + S_.ranged.burstIntervalTicks * 2 + 1;
    const meanBurst = (cells, seeds) => {
      let total = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        const q = bare('soldier', seed);
        place(q, 'soldier', 22.5, 12.5, 22.5, 12.5 - cells, 0);
        step(q, burstTicks);
        total += q.players[0].maxHp - q.players[0].hp;
      }
      return total / seeds;
    };
    const close = meanBurst(3, 120);
    const mid = meanBurst(6, 600);
    const far = meanBurst(8, 600);
    R.ok('солдат с 3 кл: очередь вся в цель — 27', close === 27, `среднее ${close}`);
    R.ok('солдат с 6 кл: средний урон очереди ≈ 14,7', mid > 13 && mid < 16.4, `среднее ${mid.toFixed(2)}`);
    R.ok('солдат с 8 кл: средний урон очереди ≈ 11,1', far > 9.8 && far < 12.4, `среднее ${far.toFixed(2)}`);
  }

  // ── 5. Солдат: манёвры (обычная скорость) ──
  {
    // Держит дистанцию: после очереди смещается вбок на 1–2 клетки [К].
    // Ряд y = 13 склада (клетки 17–28 открыты): 2 клетки вбок свободны в обе
    // стороны, и луч видимости в карман оперативника не обрезается простенком
    // (23,6) — у (22,5; 12,5) при тираже стрейфа 2 кл солдат уходил за границу
    // видимости и сходил с ряда в поиск (пересбор спавнов SUMWOLF-67/5 сдвинул
    // поток rng: тираж длины стрейфа стал 2 кл вместо 1).
    const EX = 22.5;
    const EY = 13.5;
    const PY = 7.5; // 6 кл — нижняя граница зоны 6–12
    const a = solo('soldier', EX, EY, EX, PY); // в зоне 6–12
    const e = a.e;
    step(a.s, S_.reactionTicks);
    R.ok('в зоне 6–12 кл солдат не сближается до очереди', Math.abs(e.x - EX) < 1e-9 && Math.abs(e.y - EY) < 1e-9, `(${e.x.toFixed(3)}, ${e.y.toFixed(3)})`);
    step(a.s, S_.ranged.windupTicks + S_.ranged.burstIntervalTicks * 2 + S_.ranged.recoveryTicks);
    const dx = Math.abs(e.x - EX);
    // Верхняя граница — 2 клетки тиража + один шаг: израсходованное (left)
    // вычитается ПОСЛЕ шага, поэтому смещение при тираже 2 кл — 2,01.
    R.ok('после очереди сместился вбок ровно на 1–2 клетки, не меняя дистанцию по ряду', dx >= 1 - 1e-6 && dx <= 2 + 0.05 && Math.abs(e.y - EY) < 1e-9, `сдвиг ${dx.toFixed(3)} кл`);
    // Слишком близко — отходит.
    const b = solo('soldier', 22.5, 12.5, 22.5, 8.5); // 4 кл < 6
    step(b.s, S_.reactionTicks);
    R.ok('ближе 6 кл солдат отходит (не сближается)', b.e.y > 12.5 + 0.5 && b.e.x === 22.5, `y ${b.e.y.toFixed(3)}`);
    // Дальше 12 кл — сближается.
    const c = solo('soldier', 5.5, 1.5, 19.5, 1.5); // 14 кл — на грани дальности
    step(c.s, S_.reactionTicks);
    R.ok('дальше 12 кл солдат сближается', c.e.x > 5.5 + 0.5 && c.e.y === 1.5, `x ${c.e.x.toFixed(3)}`);
  }

  // ── 6. Поле зрения и свет Разведчика (И-10) ──
  {
    // Один тик: в патруле враг потом повернётся сам, поэтому проверяем поле зрения первым тиком.
    const away = solo('raider', 5.5, 1.5, 8.5, 1.5, Math.PI); // спиной к оперативнику
    step(away.s, 1);
    const facing = solo('raider', 5.5, 1.5, 8.5, 1.5, 0); // лицом
    step(facing.s, 1);
    R.ok('поле зрения 110°: рейдер спиной не видит оперативника в 3 кл, лицом — видит первым тиком', !away.e.alerted && facing.e.alerted);
    R.ok('Разведчика замечают с 50 % дальности (SCOUT.detectionPct), остальных — со 100 %; Броня класса — по CLASSES', classDetectionPct('scout') === SCOUT.detectionPct && classDetectionPct('warrior') === 100 && classDetectionPct('') === 100 && classArmorPct('warrior') === CLASSES.warrior.armorPct && classArmorPct('') === 0);
    const far = solo('raider', 5.5, 1.5, 12.5, 1.5); // 7 кл: дальше 6 (12 × 50 %), ближе 12
    far.e.speed = 0; // патруль не подойдёт ближе: проверяем именно дальность
    far.s.players[0].detectionPct = classDetectionPct('scout'); // тестовая постановка класса
    step(far.s, 120);
    R.ok('Разведчик в 7 кл от рейдера (зрение 12 кл): не замечен — с 6 кл дальше', !far.e.alerted);
    const near = solo('raider', 5.5, 1.5, 12.5, 1.5);
    step(near.s, 1);
    R.ok('тот же рейдер, другой класс: замечен первым тиком', near.e.alerted);
  }

  // ── 7. Тревога: крик союзника и шум выстрела (В-8/В-12) ──
  {
    const s = bare('raider');
    const [a, b, c] = ofKind(s, 'raider');
    for (const e of ofKind(s, 'raider').slice(3)) kill(s, e);
    // Патруль заморожен: проверяем именно слух (крик), а не подойдёт ли дальний
    // рейдер по коридору и увидит оперативника сам (зрение 12 кл, карта 32×32).
    for (const e of [a, b, c]) {
      e.speed = 0;
      e.ai.wander.ticksLeft = 10 ** 6;
    }
    a.x = 4.5; a.y = 1.5; a.angle = 0;
    b.x = 8.5; b.y = 1.5; b.angle = 0; // в радиусе крика 4 кл и по прямой, но спиной: сам не видит
    c.x = 20.5; c.y = 1.5; c.angle = 0; // дальше радиуса крика 4 кл
    T.teleport(s, 7.5, 1.5);
    stepSim(s, []);
    R.ok('первый рейдер увидел и насторожился; два других (спиной, за радиусом) — нет', a.alerted && !b.alerted && !c.alerted);
    step(s, COMBAT.hearingDelayTicks - 1);
    R.ok(`крик поднимает соседнюю группу не мгновенно: за тик до ${COMBAT.hearingDelayTicks} т союзник ещё спокоен`, !b.alerted && s.tick === COMBAT.hearingDelayTicks, `тик ${s.tick}`);
    step(s, 1);
    // Услышавший знает позицию, которую видел кричавший; с сектором alertFovDeg 220°
    // стоящий спиной сам оперативника не видит — режим search, повернулся — chase.
    R.ok('через 0,5 с союзник в 4 кл от кричавшего (ALARM.shoutRadiusCells, по прямой) насторожен и знает позицию оперативника', b.alerted && (b.ai.mode === 'search' || b.ai.mode === 'chase') && b.ai.knownX === 7.5 && b.ai.knownY === 1.5, `${b.ai.mode}, (${b.ai.knownX}; ${b.ai.knownY})`);
    step(s, 120);
    R.ok('за радиусом крика (16 кл) рейдер так и не насторожен', !c.alerted);
    const n = bare('raider');
    const [na, nb, nc] = ofKind(n, 'raider');
    for (const e of ofKind(n, 'raider').slice(3)) kill(n, e);
    na.x = 5.5; na.y = 1.5; na.angle = Math.PI;
    nb.x = 10.5; nb.y = 1.5; nb.angle = 0;
    nc.x = 23.5; nc.y = 1.5; nc.angle = 0; // 15 кл: дальше и шума (10), и зрения рейдера (12)
    T.teleport(n, 8.5, 1.5);
    makeNoise(n, 8.5, 1.5, 10); // «Судья»: шум 10 кл
    step(n, COMBAT.hearingDelayTicks + 1);
    R.ok('шум выстрела (10 кл): оба рейдера в радиусе насторожены через 0,5 с, дальний — нет', na.alerted && nb.alerted && !nc.alerted);
  }

  // ── 8. Поиск: 5 с у последней известной позиции, затем патруль ──
  {
    const { s, e } = solo('raider', 5.5, 1.5, 8.5, 1.5);
    e.speed = 0; // стоит: проверяем тайминг поиска, а не ходьбу
    step(s, 10);
    T.teleport(s, 11.5, 3.5); // ниша Точки входа: луч закрыт стеной ряда 2
    step(s, 1);
    const lost = s.tick;
    R.ok('потерял из виду → насторожен, ищет (search) у последней известной позиции', e.alerted && e.ai.mode === 'search' && e.ai.knownX === 8.5 && e.ai.knownY === 1.5, `режим ${e.ai.mode}`);
    step(s, COMBAT.enemySearchTicks - 1);
    R.ok(`через ${COMBAT.enemySearchTicks - 1} тиков всё ещё ищет (насторожен)`, e.alerted && e.ai.mode === 'search' && s.tick === lost + COMBAT.enemySearchTicks - 1);
    step(s, 1);
    R.ok(`через ${COMBAT.enemySearchTicks} тиков (5 с) вернулся к патрулю, не насторожен`, !e.alerted && e.ai.mode === 'patrol' && s.tick === lost + COMBAT.enemySearchTicks);
  }

  // ── 9. Путь вокруг простенка; закрытая дверь — не проход ──
  {
    const s = bare('raider');
    const e = ofKind(s, 'raider')[0];
    e.x = 5.5;
    e.y = 6.5;
    e.angle = Math.PI / 2;
    T.teleport(s, 11.5, 3.5);
    // Простенок казарм — клетки (5..6, 7): напрямую не пройти, только вокруг.
    const target = { x: 5.5, y: 8.5 };
    step(s, 1);
    makeNoise(s, target.x, target.y, 10);
    let inWall = 0;
    let arrived = -1;
    let closest = Infinity;
    for (let t = 0; t < 300; t++) {
      stepSim(s, []);
      if (!isFree(s.map, e.x, e.y, BODY_RADIUS - 1e-6, [], null, s.doors)) inWall++;
      const d = Math.hypot(e.x - target.x, e.y - target.y);
      closest = Math.min(closest, d);
      if (arrived < 0 && d < 0.7) arrived = s.tick;
    }
    // Порог прихода 0,7 кл: к известной позиции тело подходит вплотную, но не в
    // её клетку — путь через клетку (4,8) упирается в стены ряда 9, стабильная
    // точка останова (4,84; 8,68) = 0,68 кл от источника (RNG-поток патрулей
    // зависит от числа спавнов, точка останова — нет).
    R.ok('за стеной идёт по пути вокруг простенка и приходит к источнику шума, не входя в стены',
      arrived > 0 && inWall === 0 && closest < 0.7, `прибыл на тике ${arrived}, кадров в стене ${inWall}, ближе ${closest.toFixed(2)} кл, (${e.x.toFixed(2)}, ${e.y.toFixed(2)})`);
    const d = bare('raider');
    const de = ofKind(d, 'raider')[0];
    de.x = 9.5;
    de.y = 6.5;
    de.angle = -Math.PI / 2;
    T.teleport(d, 11.5, 3.5);
    step(d, 1);
    makeNoise(d, 9.5, 3.5, 10); // Тамбур — за закрытой дверью (9,5)
    step(d, 200);
    const pressed = de.y;
    R.ok('закрытую дверь враг не открывает и не проходит: прижался к ней из казарм, дверь закрыта', de.alerted && pressed > 6.0 && pressed < 6.6 && d.doors.at(9, 5).state === 'closed', `y ${pressed.toFixed(3)}, дверь ${d.doors.at(9, 5).state}`);
    step(d, 200);
    R.ok('не дозвался: поиск кончился, вернулся к патрулю', !de.alerted && de.ai.mode === 'patrol');
  }

  // ── 10. Боль и смерть ──
  {
    const atk = R_.melee;
    const { s, e } = solo('raider', 5.5, 1.5, 6.5, 1.5);
    const hit = tracker(s);
    step(s, R_.reactionTicks + 10, hit); // замах в ходу
    const windup = e.ai.attack !== null && e.ai.attack.phase === 'windup';
    const x0 = e.x;
    inflictPain(s, e);
    R.ok('боль: замах сброшен, anim pain, 20 т стоит', windup && e.ai.attack === null && e.anim === 'pain' && e.ai.painUntilTick === s.tick + COMBAT.painTicks);
    step(s, COMBAT.painTicks - 1, hit);
    R.ok('в боли не бьёт и не двигается', hit().length === 0 && e.x === x0 && e.anim === 'pain' && e.ai.painUntilTick === s.tick + 1);
    // Боль кончается на шаге с тиком painUntilTick; замах начинается в тот же шаг,
    // удар виден кадром позже: 1 + windupTicks + 1 шагов от кадра 59.
    step(s, 2 + atk.windupTicks, hit);
    R.ok(`после боли замах начинается заново: удар через ${atk.windupTicks} т`, hit().length === 1 && hit()[0][1] === atk.damage, `удар на тике ${hit()[0] && hit()[0][0]}, tick ${s.tick}`);
    const k = s.players[0].kills;
    const alive = isSolidBody(e);
    T.kill(s, e);
    const sn = T.snap(s).entities.find((q) => q.id === e.id);
    R.ok('смерть: dead + anim death + фаза 0 в тик гибели, тело перестаёт быть твёрдым, «Убито» +1', alive && e.dead && !isSolidBody(e) && sn.anim === 'death' && sn.animPhase === 0 && sn.hp === undefined && s.players[0].kills === k + 1);
    step(s, 1);
    R.near('смерть: через тик фаза 1/deathTicks — отсчёт от гибели', T.snap(s).entities.find((q) => q.id === e.id).animPhase, 1 / COMBAT.deathTicks);
    step(s, COMBAT.deathTicks - 1);
    R.ok(`смерть: через ${COMBAT.deathTicks} тиков фаза ровно 1 — труп, и труп остаётся в снапшоте`, (() => { const c = T.snap(s).entities.find((q) => q.id === e.id); return c !== undefined && c.dead && c.anim === 'death' && c.animPhase === 1; })());
  }
}
