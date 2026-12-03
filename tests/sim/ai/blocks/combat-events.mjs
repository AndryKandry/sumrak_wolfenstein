import { leadOf } from '../../../lib/lead.mjs';
/**
 * Блок боёвки (SUMWOLF-5/12/8/35; ADR-0004 п. 14, 18-20): события боя
 * (playerShot / enemyHit / playerHit / perseusFailed и их порядок в тике),
 * снаряд «Шара» в снапшоте и его взрыв у грани стены (SUMWOLF-58: точка на
 * грани — клетка стены, лучи её не проверяют), перезарядка reloadProgress,
 * Точка эвакуации как сущность и ошибки данных Рейда, детерминизм журнала
 * событий.
 *
 * Постановка — на ядре sim (createSimState / stepSim): урон, стволы и позиция
 * оперативника задаются тестом; числа урона и прогресс перезарядки считаются
 * из [К]-баланса (data/stats.ts) независимо, как в balance-smoke.
 */
export async function runCombatEvents(R, m /* , T — утилиты смоука не используются */) {
  const { createSimState, snapshotOf } = m.state;
  const { stepSim } = m.sim;
  const { createArsenal } = m.arsenal;
  const { damageEnemy, killEnemy } = m.combat;
  const { createRaidMap } = m.raidmap;
  const { COMBAT, ENEMIES, PERSEUS, WEAPONS } = m.stats;
  const REID = 20261125;
  const TICK_MS = 1000 / 60;

  const snap = (s) => snapshotOf(s);
  const ev = (s, kind) => snap(s).events.filter((e) => e.kind === kind);
  const tele = (s, x, y, angle = 0) => {
    s.players[0].x = x;
    s.players[0].y = y;
    s.players[0].angle = angle;
  };
  /** Урон по броне цели — combat.ts damageEnemy: max(min, dmg − max(0, armor − piercing)). */
  const afterArmor = (dmg, armor, piercing) => Math.max(COMBAT.minDamage, dmg - Math.max(0, armor - piercing));
  /** Урон оперативнику — combat.ts damagePlayer: после Брони класса, целое ≥ 1. */
  const afterPlayerArmor = (dmg, armorPct) => Math.max(COMBAT.minDamage, Math.floor((dmg * (100 - armorPct)) / 100));
  const judge = (s) => s.players[0].arsenal.weapons.find((w) => w.weaponId === 'judge');
  const click = (s) => stepSim(s, [{ kind: 'fire' }]);
  const wait = (s, n) => {
    for (let t = 0; t < n; t++) stepSim(s, []);
  };
  /** Тихий Рейд: Кукловод мёртв (волны не приказываются), живы только враги вида keep. */
  const quiet = (seed = REID, keep = 'puppet', classId = null) => {
    const s = createSimState(seed, createRaidMap());
    killEnemy(s, s.players[0], s.boss, { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 });
    for (const e of s.entities) if (e.enemy !== null && e.kind !== keep) killEnemy(s, s.players[0], e, 'damage');
    if (classId) s.players[0].arsenal = createArsenal(classId);
    return s;
  };

  // ══ 1. События боя ══
  R.section('Боёвка: события playerShot / enemyHit / playerHit (SUMWOLF-5, ADR-0004 п. 19)');
  {
    const s = quiet();
    const target = s.entities.find((e) => e.kind === 'puppet' && !e.dead);
    target.x = 12.5;
    target.y = 1.5;
    target.angle = Math.PI;
    target.speed = 0;
    target.ai.wander.ticksLeft = 10 ** 6;
    tele(s, 10.5, 1.5, 0);
    click(s);
    const tickEvents = snap(s).events;
    const shot = tickEvents.findIndex((e) => e.kind === 'playerShot');
    const hits = tickEvents.filter((e) => e.kind === 'enemyHit');
    R.ok('выстрел «Судьёй» — playerShot с weaponId, в тот же тик, что и попадание', shot >= 0 && tickEvents[shot].weaponId === 'judge' && hits.length === 1,
      tickEvents.map((e) => e.kind).join(', '));
    R.ok('порядок возникновения в тике: playerShot идёт РАНЬШЕ своего enemyHit', shot >= 0 && tickEvents.indexOf(hits[0]) > shot,
      `${tickEvents.map((e) => e.kind).join(' > ')}`);
    // «Судья» критует в центральных 20 % броска разброса (×2, «Крит на 9/10»):
    // значение броска зависит от выравнивания потока rng, а его сдвигает число
    // сущностей карты (SUMWOLF-176: +12 ящиков патронов на маршрутах) —
    // проверяем урон по броне ИЛИ крит сверху него.
    const judgeBase = afterArmor(WEAPONS.judge.damage, ENEMIES.puppet.armor, WEAPONS.judge.piercing);
    R.ok('enemyHit: playerId, entityId цели и урон после брони куклы (крит «Судьи» ×2 — сверху базового)',
      hits[0].playerId === 0 && hits[0].entityId === target.id
        && (hits[0].damage === judgeBase || hits[0].damage === judgeBase * COMBAT.critMult),
      `#${hits[0].entityId} −${hits[0].damage} (базовый −${judgeBase}, крит −${judgeBase * COMBAT.critMult})`);
  }

  {
    // Урон по мёртвому не применяется — и события enemyHit нет.
    const s = quiet();
    const target = s.entities.find((e) => e.kind === 'puppet' && !e.dead);
    target.x = 12.5;
    target.y = 1.5;
    target.angle = Math.PI;
    target.speed = 0;
    target.ai.wander.ticksLeft = 10 ** 6;
    tele(s, 10.5, 1.5, 0);
    const before = target.hp;
    damageEnemy(s, s.players[0], target, before, { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 }); // добили мимо выстрела
    const deadId = target.id;
    R.ok('добивание — тоже enemyHit (смертельное попадание — событие)', ev(s, 'enemyHit').some((h) => h.entityId === deadId && h.damage === before), '');
    wait(s, m.events.EVENT_WINDOW_TICKS + 1); // окно событий пустое: дальше читаем только новый выстрел
    click(s);
    const deadHits = ev(s, 'enemyHit').filter((h) => h.entityId === deadId);
    R.ok('по мёртвому урона нет: выстрел сквозь тело мёртвого — события enemyHit нет', deadHits.length === 0 && target.dead,
      `enemyHit по #${deadId}: ${deadHits.length}`);
  }

  {
    // «Марсельеза»: 5 дробин — до пяти enemyHit за выстрел; потребитель группирует по entityId.
    const s = quiet(REID, 'puppet', 'assault');
    const arsenal = s.players[0].arsenal;
    arsenal.active = arsenal.weapons.findIndex((w) => w.weaponId === 'marseleza');
    const target = s.entities.find((e) => e.kind === 'puppet' && !e.dead);
    target.x = 11.2;
    target.y = 1.5;
    target.angle = Math.PI;
    target.speed = 0;
    target.ai.wander.ticksLeft = 10 ** 6;
    tele(s, 10.5, 1.5, 0);
    click(s);
    const shots = ev(s, 'playerShot');
    const hits = ev(s, 'enemyHit');
    const pelletDamage = afterArmor(WEAPONS.marseleza.damage, ENEMIES.puppet.armor, WEAPONS.marseleza.piercing);
    R.ok(`«Марсельеза» в упор: один playerShot, дробины — от 1 до 5 событий enemyHit`, shots.length === 1 && hits.length >= 1 && hits.length <= WEAPONS.marseleza.pellets,
      `${shots.map((x) => x.weaponId).join(',')}: ${hits.length} попаданий`);
    R.ok(`…каждая дробина — отдельное событие с уроном после брони (${pelletDamage})`, hits.every((h) => h.damage === pelletDamage),
      hits.map((h) => h.damage).join('+'));
  }

  {
    // playerHit: урон после Брони класса и точка мира, откуда пришла атака.
    const s = quiet(REID, 'raider');
    const raider = s.entities.find((e) => e.kind === 'raider' && !e.dead);
    raider.x = 11.5; // вплотную: удар ближнего боя (rangeCells 1,2), а не выстрел
    raider.y = 1.5;
    raider.angle = Math.PI;
    raider.speed = 0;
    raider.ai.wander.ticksLeft = 10 ** 6;
    tele(s, 10.5, 1.5, 0);
    s.players[0].armorPct = 30; // тестовая постановка класса (Броня — SUMWOLF-6)
    const hp = s.players[0].hp;
    for (let t = 0; t < 300 && ev(s, 'playerHit').length === 0; t++) stepSim(s, []);
    const hits = ev(s, 'playerHit');
    R.ok('враг попал: playerHit с уроном после Брони класса', hits.length === 1 && hits[0].damage === afterPlayerArmor(ENEMIES.raider.melee.damage, 30) && s.players[0].hp === hp - hits[0].damage,
      `−${hits[0].damage} (ожидалось −${afterPlayerArmor(ENEMIES.raider.melee.damage, 30)}), hp ${hp} → ${s.players[0].hp}`);
    R.ok('…fromX/fromY — центр атакующего на тике удара', hits[0].fromX === raider.x && hits[0].fromY === raider.y,
      `(${hits[0].fromX}; ${hits[0].fromY})`);
  }

  // ══ 2. Перезарядка в снапшоте (ADR-0004 п. 20; О-19b — старт выстрелом, опустошившим обойму) ══
  R.section('Боёвка: reloadProgress «Судьи» — перезарядка стартует выстрелом, опустошившим обойму (О-19b); 47 ходов 1/48..47/48');
  {
    const reloadTicks = WEAPONS.judge.reloadTicks;
    const s = quiet();
    tele(s, 4.5, 1.5, Math.PI); // выстрелы в стену за спиной: попаданий нет
    // Четыре клика с кулдауном; пятый опустошает обойму и тем же тиком начинает перезарядку (О-19b).
    for (let i = 0; i < 4; i++) {
      click(s);
      wait(s, WEAPONS.judge.cooldownTicks + 4);
    }
    const before = leadOf(snap(s));
    const tClick = s.tick;
    click(s);
    const first = leadOf(snap(s));
    const shotNow = snap(s).events.some((e) => e.kind === 'playerShot' && e.tick === tClick + 1);
    R.ok('выстрел, опустошивший обойму, начинает перезарядку ТЕМ ЖЕ ТИКОМ (О-19b): ход 1/48, ammo 0; до него перезарядки не было',
      before.ammo === 1 && before.reloadProgress === undefined && Math.abs(first.reloadProgress - 1 / reloadTicks) < 1e-9 && first.ammo === 0 && shotNow,
      `до: ammo ${before.ammo}, ход ${before.reloadProgress}; после: ход ${first.reloadProgress}, ammo ${first.ammo}, выстрел ${shotNow}`);
    const progress = [first.reloadProgress];
    for (let t = 0; t < reloadTicks + 2; t++) {
      wait(s, 1);
      const p = leadOf(snap(s));
      if (p.reloadProgress === undefined) break;
      progress.push(p.reloadProgress);
    }
    R.ok(`поле живёт ${reloadTicks - 1} тик от выстрела, опустошившего обойму: ход 1/48..47/48 — единицы не достигает`,
      progress.length === reloadTicks - 1 && progress.every((v, i) => Math.abs(v - (i + 1) / reloadTicks) < 1e-9),
      `${progress.length} ходов: ${progress[0].toFixed(4)} … ${progress[progress.length - 1].toFixed(4)}`);
    R.ok('на тике готовности поля нет — обойма уже полная', leadOf(snap(s)).reloadProgress === undefined && leadOf(snap(s)).ammo === WEAPONS.judge.magazine,
      `ammo ${leadOf(snap(s)).ammo}`);
    // Клик по пустой обойме больше не «съедается»: перезарядка к любому такому клику уже идёт,
    // а клик после её хода — выстрел тем же тиком (спека §4.7).
    const tReady = s.tick;
    stepSim(s, [{ kind: 'fire' }]);
    const firedNow = snap(s).events.some((e) => e.kind === 'playerShot' && e.tick === tReady + 1);
    R.ok('клик сразу после готовности — выстрел тем же тиком (до О-19b первый клик только запускал перезарядку)',
      firedNow && judge(s).ammo === WEAPONS.judge.magazine - 1 && leadOf(snap(s)).reloadProgress === undefined,
      `выстрел ${firedNow}, ammo ${judge(s).ammo}`);
  }

  {
    // Клик во время перезарядки не сбрасывает её; смена ствола снимает поле.
    const s = quiet();
    tele(s, 4.5, 1.5, Math.PI);
    for (let i = 0; i < 4; i++) {
      click(s);
      wait(s, WEAPONS.judge.cooldownTicks + 4);
    }
    click(s); // 5-й выстрел: обойма пуста, перезарядка идёт с этого тика (О-19b)
    wait(s, 10);
    const mid = leadOf(snap(s)).reloadProgress;
    click(s); // клик по пустой обойме во время перезарядки
    wait(s, 1);
    const afterClick = leadOf(snap(s)).reloadProgress;
    R.ok('клик во время перезарядки ничего не сбрасывает: ход продолжается', mid !== undefined && afterClick !== undefined && afterClick > mid,
      `${mid ? mid.toFixed(3) : '—'} → ${afterClick ? afterClick.toFixed(3) : '—'}`);
    stepSim(s, [{ kind: 'select', slot: 1 }]); // смена ствола на кинжал
    wait(s, 1);
    const p = leadOf(snap(s));
    R.ok('смена ствола снимает поле: перезарядки нет, ammo прежний (обойма не досыплена)',
      p.reloadProgress === undefined && judge(s).ammo === 0 && p.weaponId === 'knife',
      `ствол ${p.weaponId}, «Судья» ammo ${judge(s).ammo}`);
  }

  {
    // «Персей»: обойма «Шара» — 2; второй выстрел опустошает её и начинает перезарядку
    // тем же тиком (О-19b), пересборка Схемы её снимает (обойма новой Схемы полная).
    const s = quiet(REID, 'puppet', 'operator');
    s.players[0].resourceMax = PERSEUS.heatMaxUnits * 10; // без Отказа: проверяем именно перезарядку
    s.players[0].arsenal.perseus.scheme = 'ball';
    tele(s, 4.5, 1.5, Math.PI);
    click(s);
    wait(s, 95);
    const before = leadOf(snap(s));
    click(s);
    const reloading = leadOf(snap(s));
    const ballReload = m.stats.PERSEUS_SCHEMES.ball.reloadTicks;
    R.ok(`«Персей»: выстрел, опустошивший обойму «Шара», начинает перезарядку тем же тиком — ход 1/${ballReload}; до него перезарядки не было`,
      before.ammo === 1 && before.reloadProgress === undefined && Math.abs(reloading.reloadProgress - 1 / ballReload) < 1e-9 && reloading.ammo === 0 && reloading.weaponId === 'perseus',
      `до: ammo ${before.ammo}, ход ${before.reloadProgress}; после: ход ${reloading.reloadProgress}, ammo ${reloading.ammo}, scheme ${reloading.schemeId}`);
    stepSim(s, [{ kind: 'scheme' }]); // пересборка Схемы
    wait(s, 1);
    const after = leadOf(snap(s));
    R.ok('пересборка Схемы снимает перезарядку «Персея»: поля нет, Схема сменилась, обойма полная',
      after.reloadProgress === undefined && after.schemeId !== 'ball' && after.ammo === m.stats.PERSEUS_SCHEMES[after.schemeId].magazine,
      `scheme ${after.schemeId}, ammo ${after.ammo}, ход ${after.reloadProgress}`);
  }

  // ══ 3. Отказ «Персея»: порядок playerShot → perseusFailed в одном тике ══
  R.section('Боёвка: Отказ «Персея» — снаряд ушёл, отказ тем же тиком (SUMWOLF-8)');
  {
    const s = quiet(REID, 'puppet', 'operator');
    s.players[0].resourceMax = PERSEUS.heatMaxUnits;
    s.players[0].arsenal.perseus.scheme = 'ball'; // 110 единиц за выстрел, обойма 2
    tele(s, 5.5, 1.5, 0);
    const ps = s.players[0].arsenal.perseus;
    const orders = [];
    let failTick = -1;
    let failHeat = 0;
    // Клик, пауза 95 т (кулдаун «Шара» 90), клик… до выстрела-Отказа. При О-19b перезарядка
    // пустой обоймы идёт сразу после 2-го выстрела и закрывает окно покоя: Отказ — на 3-м
    // выстреле с H 265 (до О-19b перезарядка ждала 3-го клика, покой остужал — H 200).
    for (let i = 0; i < 5 && failTick < 0; i++) {
      click(s);
      const tickEvents = snap(s).events;
      if (tickEvents.some((e) => e.kind === 'perseusFailed')) {
        orders.push(tickEvents.filter((e) => e.kind === 'playerShot' || e.kind === 'perseusFailed').map((e) => e.kind).join(' > '));
        failTick = s.tick - 1;
        failHeat = s.players[0].resource;
      } else {
        wait(s, 95);
      }
    }
    R.ok('выстрел, доводящий Перегрев до Отказа: playerShot записан, perseusFailed тем же тиком ПОСЛЕ него',
      orders.length === 1 && orders[0] === 'playerShot > perseusFailed', orders.join(' | ') || 'отказа не было');
    R.ok('…после Отказа «Персей» заклинило (jammed): Перегрев выстрела-Отказа H ≥ максимума',
      ps.jammed && failHeat >= PERSEUS.heatMaxUnits && s.players[0].resource === failHeat,
      `heat ${failHeat}/${PERSEUS.heatMaxUnits}`);
    // Отказ (П-3): 60 тиков покоя + шаги охлаждения по 5 раз в 3 тика, снятие — тик шага,
    // выводящего шкалу строго ниже heatReleaseUnits, и в тот же тик выстрел. Курок зажат с тика
    // после Отказа: пока Отказ держится — щёлкает вхолостую. Инвариант О-19b: кадров
    // «обойма 0 без хода перезарядки» за Отказ — 0 (здесь обойма не пуста: Отказ на выстреле
    // с остатком 1; пустая обойма в Отказе — блок auto-reload).
    const failTicks = PERSEUS.coolDelayTicks + (Math.ceil((failHeat + 1 - PERSEUS.heatReleaseUnits) / PERSEUS.coolUnits) - 1) * PERSEUS.coolIntervalTicks;
    let jammedFrames = 0;
    let emptyNoReload = 0;
    let shotsInJam = 0;
    let firstShotAfter = -1;
    const seen = new Set(snap(s).events.filter((e) => e.kind === 'playerShot').map((e) => e.seq));
    for (let t = 0; t < failTicks + 60; t++) {
      stepSim(s, [{ kind: 'trigger', held: true }]);
      const sn = snap(s);
      if (ps.jammed) {
        jammedFrames++;
        if (leadOf(sn).ammo === 0 && leadOf(sn).reloadProgress === undefined) emptyNoReload++;
      }
      for (const e of sn.events) {
        if (e.kind !== 'playerShot' || seen.has(e.seq)) continue;
        seen.add(e.seq);
        if (ps.jammed) shotsInJam++;
        else if (firstShotAfter < 0) firstShotAfter = s.tick - 1;
      }
    }
    R.ok(`Отказ ${failTicks} тиков (H ${failHeat}, формула П-3): под зажатым курком выстрелов в Отказе 0, первый выстрел — тем же тиком, что снятие; кадров «обойма 0 без перезарядки» за Отказ — 0`,
      jammedFrames === failTicks - 1 && shotsInJam === 0 && firstShotAfter === failTick + failTicks && emptyNoReload === 0,
      `кадров Отказа после тика Отказа ${jammedFrames} (ожидалось ${failTicks - 1}), выстрелов в Отказе ${shotsInJam}, первый выстрел на тике ${firstShotAfter} (снятие ${failTick + failTicks}), кадров «пусто» ${emptyNoReload}`);
  }

  // ══ 4. Снаряд «Шара» в снапшоте (SUMWOLF-5, ADR-0004 п. 18) ══
  R.section('Боёвка: снаряд «Шара» — id, позиция, выход из дула (SUMWOLF-12)');
  {
    const s = quiet(REID, 'puppet', 'operator');
    s.players[0].arsenal.perseus.scheme = 'ball';
    tele(s, 5.5, 1.5, 0);
    click(s);
    const fly = snap(s).projectiles;
    R.ok('снаряд в полёте: { id, x, y, spriteKey: projectile:ball } — позиция 0,7 кл от стрелка (0,5 из дула + ход тика)',
      fly.length === 1 && fly[0].spriteKey === 'projectile:ball' && Number.isInteger(fly[0].id)
        && Math.abs(Math.hypot(fly[0].x - 5.5, fly[0].y - 1.5) - 0.7) < 1e-9,
      fly.map((p) => `#${p.id} (${p.x.toFixed(2)}; ${p.y.toFixed(2)})`).join(', '));
    // Взрыв о дальнюю стену; следующий снаряд получает id на единицу больше —
    // счётчик сквозь взрывы, идентичности по ссылке нет.
    let ticks = 0;
    while (snap(s).projectiles.length && ticks < 200) {
      stepSim(s, []);
      ticks++;
    }
    const id1 = fly[0].id;
    wait(s, WEAPONS.judge.cooldownTicks);
    click(s);
    const fly2 = snap(s).projectiles;
    R.ok('id растёт сквозь взрывы: следующий снаряд — id + 1', fly2.length === 1 && fly2[0].id === id1 + 1,
      `#${id1} → #${fly2.map((p) => p.id).join(',')}`);
  }

  {
    // Стена вплотную: дуло (0,5 кл) внутри стены — взрыв в тик запуска, в списке не появился.
    const s = quiet(REID, 'puppet', 'operator');
    s.players[0].arsenal.perseus.scheme = 'ball';
    tele(s, 1.2, 1.5, Math.PI); // западная стена x = 1: дуло на 0,7 — в стене
    click(s);
    R.ok('стена ближе дула: взрыв в тик запуска, снаряд в списке не появился', snap(s).projectiles.length === 0,
      `снарядов ${snap(s).projectiles.length}`);
  }

  {
    // Цель ближе дула: взрыв в тик запуска — цель или стена в упор не пропускаются.
    const s = quiet(REID, 'puppet', 'operator');
    s.players[0].arsenal.perseus.scheme = 'ball';
    const target = s.entities.find((e) => e.kind === 'puppet' && !e.dead);
    target.x = 11.0;
    target.y = 1.5;
    target.speed = 0;
    target.ai.wander.ticksLeft = 10 ** 6;
    tele(s, 10.5, 1.5, 0); // цель в 0,5 кл — ровно дуло
    click(s);
    const hits = ev(s, 'enemyHit').filter((h) => h.entityId === target.id);
    R.ok('цель ближе дула: взрыв в тик запуска — попадание есть, снаряда в списке нет',
      snap(s).projectiles.length === 0 && hits.length >= 1, `снарядов ${snap(s).projectiles.length}, попаданий ${hits.length}`);
  }

  // ══ 4b. «Шар» и грань стены (SUMWOLF-58) ══
  // Точка ровно на грани по floor — клетка стены, а лучи rays.ts стартовую клетку
  // не проверяют: снаряд, вставший на грань, летел сквозь стену; эпицентр взрыва
  // ровно на грани (обычный исход осевого выстрела: x + (cell + 1 − x) → целое)
  // ранил врага ЗА стеной — lineClear из клетки стены стену не видел.
  R.section('Боёвка: снаряд «Шара» — грань стены, взрыв у ближней грани (SUMWOLF-58)');
  {
    const BALL = m.stats.PERSEUS_SCHEMES.ball;
    const SPEED = BALL.projectileSpeedPerSec / 60;
    const isBlockedCell = m.world.isBlockedCell;
    /** Арена 12×7 с простенком x = 5 (клетка [5; 6), ряды 1..5); Оператор со «Шаром», без Отказа; враги стоят. */
    const stage = (spawns, px, py) => {
      const w = 12;
      const h = 7;
      const cells = new Array(w * h).fill(0);
      for (let x = 0; x < w; x++) {
        cells[x] = 1;
        cells[(h - 1) * w + x] = 1;
      }
      for (let y = 0; y < h; y++) {
        cells[y * w] = 1;
        cells[y * w + w - 1] = 1;
      }
      for (let y = 1; y < 6; y++) cells[y * w + 5] = 1;
      const raid = { map: { width: w, height: h, cells }, doors: [], spawns, playerSpawns: [{ x: px, y: py, angle: 0 }], passTiers: {}, secrets: [], evacPos: { x: 10.5, y: 5.5 } };
      const s = createSimState(REID, raid, 'operator');
      s.players[0].arsenal.perseus.scheme = 'ball';
      s.players[0].resourceMax = PERSEUS.heatMaxUnits * 10;
      for (const e of s.entities) {
        if (e.enemy === null || e.ai === null) continue;
        e.speed = 0;
        e.ai.wander.ticksLeft = 10 ** 6;
        if (e.kind === 'puppet') e.puppetState = 'active';
      }
      return s;
    };
    const puppet = (x, y) => ({ kind: 'puppet', x, y, wave: 'wave-1' });
    const puppetsOf = (s) => s.entities.filter((e) => e.kind === 'puppet');
    /** Выстрел и полёт до взрыва: позиции снаряда по кадрам (снимок ПОСЛЕ шага), кадры в клетке стены, тик взрыва. */
    const fire = (s, px, py, angle = 0) => {
      s.players[0].x = px;
      s.players[0].y = py;
      s.players[0].angle = angle;
      const xs = [];
      const inWall = [];
      let boomTick = -1;
      for (let t = 0; t < 60; t++) {
        stepSim(s, t === 0 ? [{ kind: 'fire' }] : []);
        for (const q of s.projectiles) {
          xs.push(q.x);
          if (isBlockedCell(s.map, Math.floor(q.x), Math.floor(q.y), s.doors)) inWall.push(`${s.tick}:${q.x}`);
        }
        if (t > 0 && s.projectiles.length === 0) {
          boomTick = s.tick;
          break;
        }
      }
      return { xs, inWall, boomTick };
    };
    /** Постановка: снаряд в точке (x; y), направление (dx; dy), шаг — скорость «Шара». */
    const put = (s, x, y, dx, dy) => {
      s.projectiles.push({ id: s.nextProjectileId++, shooterId: 0, x, y, dirX: dx, dirY: dy, speed: SPEED, travel: SPEED, damage: BALL.damage[0], splashCells: BALL.splashCells, splashEdgePct: BALL.splashEdgePct });
    };

    // 1. Осевой выстрел из центра клетки: взрыв ровно на грани — враг за стеной в радиусе splash без урона, у стены со стороны стрелка — с уроном.
    {
      const s = stage([puppet(6.5, 2.5), puppet(4.3, 3.5)], 2.5, 2.5);
      const [behind, near] = puppetsOf(s);
      const f = fire(s, 2.5, 2.5);
      R.ok('осевой выстрел в простенок: снаряд не бывает в клетке стены ни одним кадром, последний кадр — в пределах шага от грани, взрыв у грани',
        f.inWall.length === 0 && f.boomTick > 0 && f.xs.at(-1) < 5 && f.xs.at(-1) > 5 - SPEED - 1e-9,
        `кадров в стене ${f.inWall.length} ${f.inWall.join(',')}, последний x ${f.xs.at(-1)?.toFixed(4)}, взрыв на тике ${f.boomTick}`);
      R.ok('враг ЗА стеной в радиусе splash (1,5 кл от эпицентра) — без урона: стена закрывает от взрыва на грани',
        behind.hp === ENEMIES.puppet.hp, `hp за стеной ${behind.hp} (было ${ENEMIES.puppet.hp})`);
      R.ok('враг у стены со стороны стрелка (1,2 кл от эпицентра) — splash работает как прежде', near.hp < ENEMIES.puppet.hp, `hp ${near.hp} (было ${ENEMIES.puppet.hp})`);
    }
    // 2. Позиция скана x0 = 4,1: снаряд доходил ровно до грани (x = 4,8 → 5 − 4,8 ≥ шага) и летел сквозь.
    {
      const s = stage([puppet(6.5, 2.5)], 4.1, 2.5);
      const [behind] = puppetsOf(s);
      const f = fire(s, 4.1, 2.5);
      R.ok('x₀ = 4,1 (шаг 0,7 → ровно 4,8, до грани 0,2): взрыв у грани следующим тиком, ни одного кадра на грани и за стеной',
        f.inWall.length === 0 && f.xs.length === 1 && Math.abs(f.xs[0] - 4.8) < 1e-12 && f.boomTick === 2 && behind.hp === ENEMIES.puppet.hp,
        `позиции [${f.xs.map((v) => v.toFixed(4)).join(',')}], взрыв на тике ${f.boomTick}, hp за стеной ${behind.hp}`);
    }
    // 3. Постановка «снаряд ровно на грани» (в плюс: floor даёт клетку стены) — взрыв тем же тиком, не сквозь.
    {
      const s = stage([puppet(6.5, 2.5)], 2.5, 2.5);
      const [behind] = puppetsOf(s);
      put(s, 5.0, 2.5, 1, 0);
      stepSim(s, []);
      R.ok('снаряд ровно на грани x = 5,0 (dir +x): взрыв тем же тиком — раньше летел сквозь стену до 6,0; враг за стеной цел',
        s.projectiles.length === 0 && behind.hp === ENEMIES.puppet.hp, `снарядов ${s.projectiles.length}, hp за стеной ${behind.hp}`);
    }
    // 4. То же в минус (грань x = 6,0 открытой клетки, dir −x): взрыв у грани, враг по другую сторону стены цел — было и прежде.
    {
      const s = stage([puppet(3.5, 2.5)], 2.5, 2.5);
      const [across] = puppetsOf(s);
      put(s, 6.0, 2.5, -1, 0);
      stepSim(s, []);
      R.ok('снаряд на грани x = 6,0 (dir −x): взрыв тем же тиком, враг за простенком (3,5) цел', s.projectiles.length === 0 && across.hp === ENEMIES.puppet.hp, `снарядов ${s.projectiles.length}, hp за стеной ${across.hp}`);
    }
    // 5. Стена ровно в конце шага (снаряд в 4,8 при шаге 0,2) — взрыв сейчас, не «встал на грань и взорвался следующим тиком».
    {
      const s = stage([puppet(6.5, 2.5)], 2.5, 2.5);
      put(s, 4.8, 2.5, 1, 0);
      stepSim(s, []);
      R.ok('стена ровно в конце шага (4,8 + 0,2 = 5,0): взрыв этим тиком, снаряд не встаёт на грань в кадре', s.projectiles.length === 0 && snap(s).projectiles.length === 0, `снарядов ${s.projectiles.length}`);
    }
    // 6. Открытое поле не задето: «стены нет» — не «стена на шаге» (rayDistance давал ровно step в обоих случаях) — снаряд летит дальше.
    {
      const s = stage([], 10.5, 2.5);
      const f = fire(s, 10.5, 2.5, Math.PI); // на запад по открытому ряду до простенка x = 6
      R.ok('открытое поле: снаряд летит шагами по speed до стены, не взрывается в конце каждого шага', f.xs.length >= 10 && f.xs.every((v, i) => i === 0 || Math.abs(f.xs[i - 1] - v - SPEED) < 1e-9) && f.inWall.length === 0 && f.boomTick > 0, `кадров ${f.xs.length}, первый x ${f.xs[0]?.toFixed(3)}, последний ${f.xs.at(-1)?.toFixed(3)}, взрыв на тике ${f.boomTick}`);
    }
    // 7. Детерминизм сцены 1.
    {
      const run = () => {
        const s = stage([puppet(6.5, 2.5), puppet(4.3, 3.5)], 2.5, 2.5);
        const log = [];
        for (let t = 0; t < 40; t++) {
          stepSim(s, t === 0 ? [{ kind: 'fire' }] : []);
          if (t % 5 === 4) log.push(JSON.stringify(snapshotOf(s)));
        }
        return log.join('|');
      };
      R.ok('взрыв у грани детерминирован: тот же сид и команды — те же снапшоты (8 точек)', run() === run());
    }
  }

  // ══ 5. Точка эвакуации — сущность sim (SUMWOLF-35, ADR-0004 п. 14) ══
  R.section('Данные Рейда: Точка эвакуации — сущность и ошибки старта');
  {
    const raid = createRaidMap();
    const s = createSimState(REID, createRaidMap());
    const sn = snap(s);
    const evac = sn.entities.find((e) => String(e.spriteKey).startsWith('item:evac'));
    R.ok('на авторской карте Точка — сущность #78 из 78, последняя в списке (id = записям спавна + 1), ключ закрытого состояния (Этап «hunt»)',
      evac !== undefined && evac.id === 78 && sn.entities.length === 78 && raid.spawns.length === 77
        && evac.spriteKey === 'item:evac-closed' && evac.x === raid.evacPos.x && evac.y === raid.evacPos.y
        && !raid.spawns.some((sp) => sp.kind === 'item' && String(sp.spriteKey).startsWith('item:evac')),
      evac ? `#${evac.id} ${evac.spriteKey} (${evac.x}; ${evac.y})` : 'нет');
    // Гибель Кукловода меняет Этап — ключ Точки становится открытым.
    damageEnemy(s, s.players[0], s.boss, ENEMIES.puppeteer.hp * 10, { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 }); // смерть с одного удара (броня 4)
    const sn2 = snap(s);
    const evac2 = sn2.entities.find((e) => String(e.spriteKey).startsWith('item:evac'));
    R.ok('гибель Кукловода: событие puppeteerKilled, Этап «evacuate», ключ Точки открыт',
      sn2.events.some((e) => e.kind === 'puppeteerKilled') && sn2.stage === 'evacuate' && evac2.spriteKey === 'item:evac',
      `#${evac2.id} ${evac2.spriteKey}, этап ${sn2.stage}`);
  }

  {
    // ADR-0004 п. 14: Точка — только из обязательного поля evacPos; валидации
    // «задана дважды» и «переходного» чтения записи сцены больше нет. Запись
    // сцены с ключом Точки, если пришла, — обычный предмет, целью не служит.
    const base = createRaidMap();
    const withoutEvacPos = { ...base };
    delete withoutEvacPos.evacPos;
    const throwing = (label, raid, includes) => {
      let err = null;
      try {
        createSimState(REID, raid);
      } catch (e) {
        err = e;
      }
      R.ok(label, err !== null && String(err.message).includes(includes), err ? String(err.message).slice(0, 80) : 'не бросил');
    };
    throwing('evacPos в стене — старт падает', { ...base, evacPos: { x: 0.5, y: 0.5 } }, 'в занятом месте');
    throwing('evacPos вне карты — старт падает', { ...base, evacPos: { x: 99.5, y: 1.5 } }, 'в занятом месте');
    throwing('evacPos на теле врага — старт падает', { ...base, evacPos: { x: 4.5, y: 7.5 } }, 'в занятом месте');
    throwing('evacPos в ячейке закрытой двери — старт падает', { ...base, evacPos: { x: 9.5, y: 5.5 } }, 'в занятом месте');
    throwing('evacPos на оперативнике (Точка входа) — старт падает', { ...base, evacPos: { x: base.playerSpawns[0].x, y: base.playerSpawns[0].y } }, 'в занятом месте');
    throwing('evacPos с испорченной координатой (NaN) — старт падает', { ...base, evacPos: { x: NaN, y: 3.5 } }, 'в занятом месте');
    throwing('нет поля evacPos — старт падает с ошибкой данных', withoutEvacPos, 'нет Точки эвакуации');
    const withRecord = { ...base, spawns: [...base.spawns, { kind: 'item', x: 11.5, y: 2.5, spriteKey: 'item:evac' }] };
    const rec = createSimState(REID, withRecord);
    const recSnap = snap(rec);
    const keys = recSnap.entities.filter((e) => String(e.spriteKey).startsWith('item:evac')).map((e) => `${e.id}:${e.spriteKey}`);
    R.ok('запись сцены с ключом Точки — не цель: цель из evacPos (id 79 = записи + 1), запись стала предметом #78',
      rec.evacPoint.id === 79 && keys.join(' ') === '78:item:evac 79:item:evac-closed' && recSnap.entities.length === 79, keys.join(' '));
    rec.bossDead = true;
    rec.players[0].x = base.evacPos.x;
    rec.players[0].y = base.evacPos.y;
    m.player.stepPlayer(rec, rec.players[0]);
    m.player.checkEvacuation(rec, rec.players[0]);
    R.ok('эвакуация считается по позиции сущности evacPos', rec.outcome === 'evacuation', String(rec.outcome));
  }

  // ══ 6. Журнал событий детерминирован ══
  R.section('Журнал событий: seq по тикам, ровный и неровный dt (ADR-0002)');
  {
    // Мишень в линии огня Точки входа: выстрел «Судьёй» — playerShot и enemyHit.
    const raid = createRaidMap();
    let moved = false;
    const spawns = raid.spawns.map((sp) => {
      if (moved || sp.kind !== 'puppet' || sp.wave !== 'wave-3') return sp;
      moved = true;
      return { ...sp, x: 13.5, y: 3.5, angle: Math.PI }; // в линии огня Точки входа (2 кл восточнее)
    });
    const raidFront = { ...raid, spawns, playerSpawn: { x: 11.5, y: 3.5, angle: 0 }, playerSpawns: [{ x: 11.5, y: 3.5, angle: 0 }] };
    const CHUNKS = [16.6667, 7.3, 33.4, 12.5, 21.2, 3.1, 28.6, 9.9, 41.7, 5.5, 100, 250, 1.1, 66.7];
    const play = (chunked, seed = REID) => {
      const sim = new m.sim.Sim(seed, raidFront);
      const log = [];
      let i = 0;
      /** Пройти n тиков; у границы команды — ровными тиками, перелёт — ошибка. */
      const advance = (n) => {
        let done = 0;
        while (done < n) {
          const left = n - done;
          if (left < 32) {
            for (let k = 0; k < left; k++) sim.update(TICK_MS * (1 - 1e-9));
            done += left;
            break;
          }
          const before = sim.getSnapshot().tick;
          sim.update(CHUNKS[i++ % CHUNKS.length]);
          const stepped = sim.getSnapshot().tick - before;
          if (stepped > left) throw new Error('перелёт через границу команды');
          done += stepped;
        }
      };
      for (let target = 1; target <= 240; target++) {
        if (target % 40 === 0) sim.apply({ kind: 'fire' }); // применяется на тике target
        advance(1);
        const sn = sim.getSnapshot();
        log.push(`${sn.tick}:${sn.events.map((e) => `${e.kind}@${e.tick}#${e.seq}`).join(',')}`);
      }
      return log.join('\n');
    };
    const even = play(false);
    const uneven = play(true);
    const shotLines = even.split('\n').filter((l) => l.includes('playerShot'));
    R.ok('журнал не пуст: выстрелы по мишени дают playerShot и enemyHit', shotLines.length > 0 && even.includes('enemyHit'),
      `${shotLines.length} тиков с выстрелом`);
    // Журнал — окно 60 тиков: одно событие видно в нескольких снапшотах, поэтому
    // порядок проверяем по ПЕРВОМУ появлению каждого seq.
    R.ok('seq сквозной по возрастанию (по первому появлению), тик события ≤ тику снапшота и в окне 60', (() => {
      const seen = new Set();
      let last = 0;
      for (const line of even.split('\n')) {
        const snapTick = Number(line.slice(0, line.indexOf(':')));
        const part = line.slice(line.indexOf(':') + 1);
        if (!part) continue;
        for (const item of part.split(',')) {
          if (!item) continue;
          const seq = Number(item.slice(item.lastIndexOf('#') + 1));
          const evTick = Number(item.slice(item.indexOf('@') + 1, item.lastIndexOf('#')));
          if (seen.has(seq)) continue;
          seen.add(seq);
          if (!(seq > last) || evTick > snapTick || snapTick - evTick >= 60) return false;
          last = seq;
        }
      }
      return seen.size > 0;
    })(), '');
    R.ok('ровный dt и неровный dt — побайтно один журнал (снаряды, попадания, seq)', even === uneven, `${even.length} байт лога`);
    R.ok('тот же сид и карта → тот же журнал', play(false) === even, '');
    // «Другой сид → другой прогон» — свойство сценария, а не инвариант: в этом
    // сценарии сид не расходуется (разброс «Судьи» 0°, у куклы боль не выпадает).
    // Чувствительность проверки — по карте: мишень за простенком, попаданий нет.
    const behind = (() => {
      let moved2 = false;
      const spawns2 = raid.spawns.map((sp) => {
        if (moved2 || sp.kind !== 'puppet' || sp.wave !== 'wave-3') return sp;
        moved2 = true;
        return { ...sp, x: 13.5, y: 9.5, angle: Math.PI }; // за простенком, вне линии огня
      });
      const raidHidden = { ...raid, spawns: spawns2, playerSpawn: { x: 11.5, y: 3.5, angle: 0 }, playerSpawns: [{ x: 11.5, y: 3.5, angle: 0 }] };
      const sim = new m.sim.Sim(REID, raidHidden);
      const log = [];
      for (let target = 1; target <= 240; target++) {
        if (target % 40 === 0) sim.apply({ kind: 'fire' });
        while (sim.getSnapshot().tick < target) sim.update(TICK_MS * (1 - 1e-9));
        const sn = sim.getSnapshot();
        log.push(`${sn.tick}:${sn.events.map((e) => `${e.kind}@${e.tick}#${e.seq}`).join(',')}`);
      }
      return log.join('\n');
    })();
    R.ok('другая карта (мишень за простенком) → другой журнал: проверка чувствительна к сценарию',
      behind !== even && even.includes('enemyHit') && !behind.includes('enemyHit'),
      `с попаданиями ${even.length} байт, без — ${behind.length}`);
  }
}
