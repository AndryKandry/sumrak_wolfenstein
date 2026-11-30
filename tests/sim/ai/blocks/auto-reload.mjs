/**
 * О-19b (SUMWOLF-180/194, спека §4.7) и П-6 (§4.5): старт автоперезарядки тем же
 * тиком, что выстрел, опустошивший обойму; инвариант «активный ствол (Схема) с
 * пустой обоймой при запасе всегда в перезарядке» — в том числе когда запас даёт
 * ящик патронов (подбор тем же тиком стартует перезарядку без курка); урон Отказа 10
 * и метрика «с 85 HP до 1 — ≥ 9 Отказов» под зажатым курком.
 *
 * П-3b (SUMWOLF-195, §8 П-3 / §4.5): поведенческие свидетели худшей дисциплины
 * курка «Шара» при О-19b — предел Отказа в пределах одной Схемы 225 тиков (3,75 с),
 * H ≤ 195 + heatUnits; «до выстрела» при пустой обойме 281 тик (4,68 с).
 *
 * Постановка — tmp/gd-180/rig.mjs (прототип game-designer), повторена на
 * реализации в tmp/gd-194/rig.mjs: тихий Рейд (все враги мертвы), курок зажат с
 * тика 0, замер по снапшотам и событиям; ожидания — таблица О-19b §4.7 и
 * таблица «Отказы под зажатым курком» §4.5. Свидетели П-3b —
 * tmp/gd-194/worst.mjs (BFS) и tmp/gd-195/witness.mjs. Работает с ядром sim напрямую.
 */
import { perseusFailTicks } from '../tools.mjs';

export async function runAutoReload(R, m) {
  const { createSimState, snapshotOf } = m.state;
  /** Ведущий снапшота — оперативник кадра, players[leadPlayerId] (ADR-0007 п. 4); поля player в снапшоте нет (SUMWOLF-163). */
  const leadOf = (sn) => sn.players[sn.leadPlayerId];
  const { stepSim } = m.sim;
  const { killEnemy } = m.combat;
  const { createRaidMap } = m.raidmap;
  const { WEAPONS, AMMO, PERSEUS, PERSEUS_SCHEMES, CLASSES } = m.stats;
  const REID = 20261125;
  const NO_HIT = { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 };
  const HELD = [{ kind: 'trigger', held: true }];
  const IDLE = [{ kind: 'trigger', held: false }];
  const sec = (t) => (t / 60).toFixed(1);
  const judge = WEAPONS.judge;

  /**
   * Тихий Рейд заданного класса: все враги мертвы, оперативник лицом в западную стену.
   * `extra` — предметы сверх карты, в конце списка спавна (id и фазы сущностей
   * карты не сдвигаются; своя сцена — для ящика патронов, раздел 8).
   */
  const quiet = (classId = '', extra = []) => {
    const raid = createRaidMap();
    const s = createSimState(REID, extra.length === 0 ? raid : { ...raid, spawns: [...raid.spawns, ...extra] }, classId);
    killEnemy(s, s.players[0], s.boss, NO_HIT);
    for (const e of s.entities) if (e.enemy !== null) killEnemy(s, s.players[0], e, 'damage');
    s.players[0].x = 4.5;
    s.players[0].y = 1.5;
    s.players[0].angle = Math.PI;
    return s;
  };
  /**
   * Прогон ticks тиков с командой cmdAt(t): выстрелы и Отказы — по событиям
   * (первое появление seq), кадры «обойма 0» — снапшот после шага, «0 без хода
   * перезарядки» — ammo 0 и reloadProgress undefined (HUD мигал бы «пусто»).
   */
  const play = (s, ticks, cmdAt) => {
    const seen = new Set();
    const shots = [];
    const fails = [];
    const emptyNoReloadTicks = [];
    let emptyFrames = 0;
    let hp1Tick = -1;
    for (let t = 0; t < ticks; t++) {
      stepSim(s, cmdAt(t));
      const sn = snapshotOf(s);
      for (const ev of sn.events) {
        if (seen.has(ev.seq)) continue;
        seen.add(ev.seq);
        if (ev.kind === 'playerShot') shots.push(ev.tick - 1);
        if (ev.kind === 'perseusFailed') fails.push(ev.tick - 1);
      }
      if (leadOf(sn).ammo === 0) {
        emptyFrames++;
        if (leadOf(sn).reloadProgress === undefined) emptyNoReloadTicks.push(t);
      }
      if (hp1Tick < 0 && leadOf(sn).hp === 1) hp1Tick = t;
    }
    return { shots, fails, emptyNoReload: emptyNoReloadTicks.length, emptyNoReloadTicks, emptyFrames, hp1Tick };
  };
  const gaps = (a) => a.slice(1).map((t, i) => t - a[i]);
  const weaponOf = (s, id) => s.players[0].arsenal.weapons.find((w) => w.weaponId === id);

  // ══ 1. «Судья», курок зажат с тика 0: тики выстрелов, темп, кадры «пусто» ══
  R.section('О-19b: «Судья» под зажатым курком — перезарядка стартует выстрелом, опустошившим обойму (SUMWOLF-180/194)');
  {
    const r = play(quiet(), 60 * 60, () => HELD);
    const g = gaps(r.shots);
    R.ok(`тики выстрелов: ${r.shots.slice(0, 8).join(', ')}… — пауза между обоймами ${judge.reloadTicks} = reloadTicks (было 72 = cd + reload)`,
      r.shots.slice(0, 8).join() === '0,24,48,72,96,144,168,192' && g.every((x, i) => x === ((i + 1) % judge.magazine === 0 ? judge.reloadTicks : judge.cooldownTicks)),
      `интервалы ${[...new Set(g)].join('/')}`);
    R.ok(`за 60 с — ${r.shots.length} выстрелов (было 108; +15,8 % темпа)`, r.shots.length === 125, `${r.shots.length}`);
    R.ok('кадров «обойма 0 без хода перезарядки» — 0 (было 504 = 14 % времени: HUD мигал «пусто» на каждую обойму)',
      r.emptyNoReload === 0 && r.emptyFrames > 0, `кадров с обоймой 0: ${r.emptyFrames}, без хода: ${r.emptyNoReload}`);
  }

  // ══ 2. «Шквал» и «Марсельеза»: пауза между обоймами = reloadTicks ══
  for (const [classId, id, was] of [['scout', 'shkval', 96], ['assault', 'marseleza', 136]]) {
    const w = WEAPONS[id];
    const s = quiet(classId);
    // Смена ствола — командой тика 0 (задержка О-8), дальше курок зажат; метка кадра = тик sim.
    const r = play(s, 60 * 60, (t) => (t === 0 ? [{ kind: 'select', slot: w.slot }] : HELD));
    const pauses = [...new Set(gaps(r.shots).filter((x) => x > w.cooldownTicks))];
    // Запас конечный: после его исчерпания ствол честно «пуст» (раздел 5), поэтому
    // кадры «0 без хода» считаем до кадра последнего выстрела включительно.
    const last = r.shots[r.shots.length - 1];
    const before = r.emptyNoReloadTicks.filter((t) => t < last).length;
    R.ok(`«${id}» под зажатым курком: пауза между обоймами ${pauses.join('/')} = reloadTicks (было ${was} = cd + reload); кадров «0 без хода» до последнего выстрела (тик ${last}) — 0`,
      pauses.length === 1 && pauses[0] === w.reloadTicks && before === 0,
      `выстрелов ${r.shots.length}, кадров «0 без хода» ${r.emptyNoReload} из ${r.emptyFrames}, из них до последнего выстрела ${before}`);
  }

  // ══ 3. Клик после 5-го выстрела «Судьи» (курок отпущен на 97-м) ══
  {
    const s = quiet();
    const r = play(s, 151, (t) => (t === 143 || t === 150 ? [{ kind: 'fire' }] : t <= 96 ? HELD : IDLE));
    const last = r.shots[r.shots.length - 1];
    R.ok(`перезарядка шла УЖЕ к клику на тике 143 (курок отпущен с 97-го): клик не запускал её и выстрела не дал — выстрелы ${r.shots.join(', ')}`,
      r.shots.join() === '0,24,48,72,96,150' && last === 150, `${r.shots.join(', ')} (до О-19b: перезарядка не начата, клик её запускал)`);
    R.ok('клик на тике 150 — выстрел ТЕМ ЖЕ ТИКОМ (перезарядка закончилась к тику 144 без ввода); кадров «0 без хода» — 0',
      last === 150 && r.emptyNoReload === 0, `последний выстрел ${last}, кадров «0 без хода» ${r.emptyNoReload}`);
    // Ход перезарядки виден до готовности: 47/48 (0,98) на кадре 142, на кадре 143 обойма уже полная
    // (ADR-0004 п. 20: перезарядка завершается к следующему тику, после попытки огня этого).
    const s2 = quiet();
    const frames = [];
    for (let t = 0; t <= 143; t++) {
      stepSim(s2, t <= 96 ? HELD : IDLE);
      if (t >= 141) frames.push({ t, ammo: leadOf(snapshotOf(s2)).ammo, rp: leadOf(snapshotOf(s2)).reloadProgress });
    }
    R.ok(`ход перезарядки виден до готовности: кадр 142 — ammo 0, ход 47/48 (0,98); кадр 143 — обойма полная, поля нет`,
      frames.length === 3 && frames[1].ammo === 0 && Math.abs(frames[1].rp - 47 / judge.reloadTicks) < 1e-9 && frames[2].ammo === judge.magazine && frames[2].rp === undefined,
      frames.map((f) => `${f.t}: ammo ${f.ammo}, ход ${f.rp === undefined ? '—' : f.rp.toFixed(4)}`).join(' | '));
  }

  // ══ 4. Клик 2/с, 200 кликов («Судья») ══
  {
    const r = play(quiet(), 30 * 200, (t) => (t % 30 === 0 ? [{ kind: 'fire' }] : IDLE));
    R.ok(`200 кликов с частотой 2/с — ${r.shots.length} выстрелов (было 144: потери — только клики в ходе видимой перезарядки)`, r.shots.length === 167, `${r.shots.length}`);
  }

  // ══ 5. Конечный запас исчерпан — «пусто» честно, перезарядки нет ══
  {
    const s = quiet('scout');
    const r = play(s, 60 * 60, (t) => (t === 0 ? [{ kind: 'select', slot: WEAPONS.shkval.slot }] : HELD));
    const w = weaponOf(s, 'shkval');
    const last = r.shots[r.shots.length - 1];
    const pct = Math.round((100 * r.emptyNoReload) / (60 * 60));
    // Кадр последнего выстрела (запас уже 0) и все после него — «пусто» без хода; до него таких кадров нет.
    R.ok(`«Шквал» Скаута: ${r.shots.length} выстрелов (обойма 50 + запас light 50), дальше «пусто» честно — перезарядки нет, ${pct} % кадров «пусто» без хода`,
      r.shots.length === 100 && s.players[0].arsenal.reserve.light === 0 && w.reloadEndTick === -1
        && r.emptyNoReloadTicks.every((t) => t >= last) && r.emptyNoReload === 60 * 60 - last && pct === 81,
      `выстрелов ${r.shots.length}, запас ${s.players[0].arsenal.reserve.light}, reloadEndTick ${w.reloadEndTick}, кадров «0 без хода» ${r.emptyNoReload} с тика ${last} из ${60 * 60 - last} (${pct} %)`);
  }

  // ══ 6. «Персей», 60 с зажатого курка, каждая Схема: кадры «0 без хода», Отказы, HP (П-6) ══
  R.section('О-19b + П-6: «Персей» под зажатым курком — 0 кадров «пусто», Отказы и урон себе (failSelfDamage 10)');
  const expected = { stream: { fails: 6, hp1: -1, was: 396 }, arc: { fails: 8, hp1: -1, was: 240 }, bolt: { fails: 9, hp1: 3559, was: 858 }, ball: { fails: 13, hp1: 2430, was: 1287 } };
  for (const [scheme, b] of Object.entries(PERSEUS_SCHEMES)) {
    const s = quiet('operator');
    s.players[0].arsenal.perseus.scheme = scheme;
    const r = play(s, 60 * 60, () => HELD);
    const e = expected[scheme];
    const name = { stream: 'Поток', arc: 'Дуга', bolt: 'Болт', ball: 'Шар' }[scheme];
    R.ok(`«${name}» (обойма ${b.magazine}, reload ${b.reloadTicks}): кадров «обойма 0 без хода перезарядки» за 60 с — 0 (было ${e.was}), из ${r.emptyFrames} с обоймой 0`,
      r.emptyNoReload === 0, `${r.emptyNoReload}`);
    // П-6: урон Отказа 10 — с 85 HP до 1 не меньше 9 Отказов; «Болт» — HP = 1 не раньше 55 с, «Шар» — 40,5 с.
    const hpOk = e.hp1 < 0 ? r.hp1Tick === -1 && s.players[0].hp > 1 : r.hp1Tick === e.hp1 && s.players[0].hp === 1;
    R.ok(`«${name}»: ${r.shots.length} выстрелов / ${r.fails.length} Отказов за 60 с; HP Оператора (${CLASSES.operator.maxHp}) = 1 ${e.hp1 < 0 ? 'не достигнут за 60 с' : `на тике ${e.hp1} = ${sec(e.hp1)} с`}`,
      r.fails.length === e.fails && hpOk, `HP в конце ${s.players[0].hp}, тик HP = 1: ${r.hp1Tick}`);
  }
  // «Поток»: выстрел-Отказ, опустошивший обойму (40-й), начинает перезарядку тем же тиком —
  // снаряжение идёт во время Отказа, покой — после него: Отказ 162 + 89 = 251 т до выстрела (4,18 с).
  {
    const s = quiet('operator');
    s.players[0].arsenal.perseus.scheme = 'stream';
    let failFrame = null;
    const seen = new Set();
    const shots = [];
    for (let t = 0; t < 700 && failFrame === null; t++) {
      stepSim(s, HELD);
      const sn = snapshotOf(s);
      for (const ev of sn.events) {
        if (seen.has(ev.seq)) continue;
        seen.add(ev.seq);
        if (ev.kind === 'playerShot') shots.push(ev.tick - 1);
        if (ev.kind === 'perseusFailed') failFrame = { t: ev.tick - 1, rp: leadOf(sn).reloadProgress, ammo: leadOf(sn).ammo, mag: leadOf(sn).ammo };
      }
    }
    const failTicks = perseusFailTicks(PERSEUS, PERSEUS.heatMaxUnits);
    let next = -1;
    let emptyNoReload = 0;
    while (next < 0 && s.tick < 1200) {
      stepSim(s, HELD);
      const sn = snapshotOf(s);
      if (leadOf(sn).ammo === 0 && leadOf(sn).reloadProgress === undefined) emptyNoReload++;
      for (const ev of sn.events) if (ev.kind === 'playerShot' && !seen.has(ev.seq)) { seen.add(ev.seq); next = ev.tick - 1; }
    }
    R.ok(`«Поток»: 40-й выстрел (тик ${failFrame.t}) — Отказ с пустой обоймой: перезарядка начата тем же тиком (ход ${failFrame.rp?.toFixed(3)}, ammo 0), шла во время Отказа; следующий выстрел через ${next - failFrame.t} т = ${sec(next - failFrame.t)} с (Отказ ${failTicks} + перезарядка 90 − 1)`,
      shots.length === 40 && failFrame.ammo === 0 && failFrame.rp !== undefined && Math.abs(failFrame.rp - 1 / PERSEUS_SCHEMES.stream.reloadTicks) < 1e-9
        && next - failFrame.t === failTicks + PERSEUS_SCHEMES.stream.reloadTicks - 1 && emptyNoReload === 0,
      `выстрелов до Отказа ${shots.length}, ход ${failFrame.rp}, до следующего выстрела ${next - failFrame.t}, кадров «0 без хода» ${emptyNoReload}`);
  }

  // ══ 7. «Персей», путь (а): Схема с пустой обоймой без перезарядки заряжается без курка ══
  {
    // Отказ на «Шаре» с пустой обоймой (обойма 1, Перегрев 150 → 260): перезарядка начата, но
    // пересборка её снимает; Отказ снят — снаряжение стартует без курка тиком снятия.
    const s = quiet('operator');
    const ps = s.players[0].arsenal.perseus;
    ps.scheme = 'ball';
    ps.magazine.ball = 1;
    ps.magazine.stream = 0; // новая Схема вернётся с пустой обоймой
    s.players[0].resource = PERSEUS.heatMaxUnits - 50;
    s.players[0].x = 5.5;
    s.players[0].y = 1.5;
    s.players[0].angle = 0;
    stepSim(s, [{ kind: 'fire' }]);
    const failTick = s.tick - 1;
    const failHeat = s.players[0].resource;
    const failTicks = perseusFailTicks(PERSEUS, failHeat);
    stepSim(s, [{ kind: 'scheme' }]); // пересборка снимает перезарядку
    const ps1 = s.players[0].arsenal.perseus;
    const jamTicks = failTicks;
    let liftTick = -1;
    let reloadStart = -1;
    let shots = 0;
    let emptyNoReloadWhileAssembled = 0;
    const seen = new Set(snapshotOf(s).events.filter((e) => e.kind === 'playerShot').map((e) => e.seq));
    for (let t = 0; t < jamTicks + 2; t++) {
      stepSim(s, IDLE); // курок отпущен: снаряжение — без ввода
      const sn = snapshotOf(s);
      if (!ps1.jammed && liftTick < 0) liftTick = s.tick - 1;
      if (ps1.reloadEndTick >= 0 && reloadStart < 0) reloadStart = s.tick - 1;
      if (leadOf(sn).ammo === 0 && leadOf(sn).reloadProgress === undefined && s.tick - 1 >= ps1.reassembleUntilTick && !ps1.jammed) emptyNoReloadWhileAssembled++;
      for (const ev of sn.events) if (ev.kind === 'playerShot' && !seen.has(ev.seq)) { seen.add(ev.seq); shots++; }
    }
    R.ok(`«Шар»: Отказ на тике ${failTick} (H ${failHeat}) с пустой обоймой — перезарядка начата, пересборка её сняла; Отказ снят на тике ${liftTick} = ${failTick} + ${jamTicks}`,
      ps1.jammed === false && liftTick === failTick + jamTicks && ps1.scheme === 'stream', `снятие ${liftTick}, схема ${ps1.scheme}`);
    R.ok(`…в тик снятия Отказа перезарядка пустой обоймы стартовала БЕЗ КУРКА (тик ${reloadStart}), выстрелов без ввода — 0, кадров «0 без хода» после сборки и снятия — 0`,
      reloadStart === liftTick && shots === 0 && emptyNoReloadWhileAssembled === 0 && ps1.reloadEndTick >= 0,
      `старт перезарядки ${reloadStart}, выстрелов ${shots}, кадров «0 без хода» ${emptyNoReloadWhileAssembled}`);
    // Доводим без ввода: перезарядка завершается, обойма полная — и только после этого клик стреляет.
    while (ps1.reloadEndTick >= 0) stepSim(s, IDLE);
    const ammoAfter = leadOf(snapshotOf(s)).ammo;
    stepSim(s, [{ kind: 'fire' }]);
    const fired = snapshotOf(s).events.some((e) => e.kind === 'playerShot' && e.tick === s.tick);
    R.ok('…перезарядка завершилась без ввода (обойма полной), клик после неё — выстрел тем же тиком', ammoAfter === PERSEUS_SCHEMES.stream.magazine && fired, `обойма ${ammoAfter}, выстрел ${fired}`);
  }

  // ══ 8. Арсенал: вернувшийся ствол с пустой обоймой заряжается без курка в тик смены ══
  {
    const s = quiet();
    const w = weaponOf(s, 'judge');
    play(s, 100, () => HELD); // 5 выстрелов (последний на 96), перезарядка идёт
    const relBefore = w.reloadEndTick;
    stepSim(s, [{ kind: 'select', slot: 1 }]); // кинжал в руках — перезарядка «Судьи» снята
    for (let t = 0; t < 100; t++) stepSim(s, IDLE);
    const switchTick = s.tick;
    stepSim(s, [{ kind: 'select', slot: 2 }]); // обратно к «Судье» с пустой обоймой
    const sn = snapshotOf(s);
    R.ok(`смена уводит перезарядку (шла до reloadEndTick ${relBefore}, под кинжалом снята), возврат на тике ${switchTick} стартует её без курка: ход ${leadOf(sn).reloadProgress?.toFixed(4)}, ammo ${leadOf(sn).ammo}, ствол ${leadOf(sn).weaponId}, reloadEndTick ${weaponOf(s, 'judge').reloadEndTick}`,
      relBefore === 144 && leadOf(sn).weaponId === 'judge' && leadOf(sn).ammo === 0 && Math.abs(leadOf(sn).reloadProgress - 1 / judge.reloadTicks) < 1e-9,
      `ход ${leadOf(sn).reloadProgress}`);
    R.ok('…перезарядка идёт параллельно задержке смены (О-8): weaponSwitchProgress показан тем же кадром', leadOf(sn).weaponSwitchProgress !== undefined && leadOf(sn).weaponSwitchProgress < 1,
      `ход смены ${leadOf(sn).weaponSwitchProgress?.toFixed(3)}`);
    let emptyNoReload = 0;
    let shots = 0;
    const seen = new Set(sn.events.filter((e) => e.kind === 'playerShot').map((e) => e.seq));
    while (weaponOf(s, 'judge').reloadEndTick >= 0) {
      stepSim(s, IDLE);
      const p = leadOf(snapshotOf(s));
      if (p.ammo === 0 && p.reloadProgress === undefined) emptyNoReload++;
      for (const ev of snapshotOf(s).events) if (ev.kind === 'playerShot' && !seen.has(ev.seq)) { seen.add(ev.seq); shots++; }
    }
    R.ok('…без ввода перезарядка завершилась (обойма полная), выстрелов нет, кадров «0 без хода» — 0', weaponOf(s, 'judge').ammo === judge.magazine && shots === 0 && emptyNoReload === 0,
      `обойма ${weaponOf(s, 'judge').ammo}, выстрелов ${shots}, кадров «0 без хода» ${emptyNoReload}`);
    // Запаса нет — «пусто» остаётся честным: смена к стволу с пустой обоймой и нулевым запасом перезарядку не начинает.
    const s2 = quiet('scout');
    stepSim(s2, [{ kind: 'select', slot: WEAPONS.shkval.slot }]);
    play(s2, 60 * 60, () => HELD); // «Шквал»: 100 выстрелов, запас 0, «пусто»
    stepSim(s2, [{ kind: 'select', slot: 2 }]);
    stepSim(s2, [{ kind: 'select', slot: WEAPONS.shkval.slot }]);
    const p2 = leadOf(snapshotOf(s2));
    R.ok('…запас исчерпан — возврат к стволу с пустой обоймой перезарядку НЕ начинает: «пусто» честно (startReload → false)', p2.weaponId === 'shkval' && p2.ammo === 0 && p2.reloadProgress === undefined && weaponOf(s2, 'shkval').reloadEndTick === -1,
      `ствол ${p2.weaponId}, ammo ${p2.ammo}, ход ${p2.reloadProgress}`);

    // Ящик патронов при честном «пусто» (SUMWOLF-194, находка reviewer): та же сцена —
    // запас 0, обойма 0, перезарядки нет; ящик под ногами даёт запас, и инвариант О-19b
    // вступает в силу ТЕМ ЖЕ ТИКОМ подбора (collectItems раньше stepWeapons):
    // перезарядка без курка. До правки «пусто» без хода держалось до первого курка.
    // Тамбур: ряд y = 1 — пол; ящики в клетках x = 5 и x = 7 — вне радиуса подбора
    // (0,6) от места оперативника (4,5; 1,5), пока он не встанет в их клетку.
    const CRATE = (x) => ({ kind: 'item', x, y: 1.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' });
    const shkval = WEAPONS.shkval;
    const s3 = quiet('scout', [CRATE(5.5), CRATE(7.5)]);
    stepSim(s3, [{ kind: 'select', slot: shkval.slot }]);
    const w3 = weaponOf(s3, 'shkval');
    const light = () => s3.players[0].arsenal.reserve.light;
    while (w3.ammo !== 0 || w3.reloadEndTick >= 0 || light() !== 0) stepSim(s3, HELD); // 100 выстрелов → честное «пусто»
    const pre = leadOf(snapshotOf(s3));
    let crateEmptyNoReload = 0;
    let crateShots = 0;
    const seenShot = new Set(snapshotOf(s3).events.filter((e) => e.kind === 'playerShot').map((e) => e.seq));
    /** Один тик без ввода: кадр «обойма 0 без хода» и выстрелы — в счётчики. */
    const idleFrame = () => {
      stepSim(s3, IDLE);
      const sn = snapshotOf(s3);
      if (leadOf(sn).ammo === 0 && leadOf(sn).reloadProgress === undefined) crateEmptyNoReload++;
      for (const ev of sn.events) if (ev.kind === 'playerShot' && !seenShot.has(ev.seq)) { seenShot.add(ev.seq); crateShots++; }
      return sn;
    };
    s3.players[0].x = 5.5; // под ногами ящик №1, курок отпущен
    const t3 = s3.tick;
    const sn3 = idleFrame(); // тик подбора
    const rel3 = w3.reloadEndTick;
    R.ok(`ящик патронов при честном «пусто» («Шквал»: ammo ${pre.ammo}, запас 0, хода нет): подбор на тике ${t3} — запас light 0 → ${light()}, перезарядка начата ТЕМ ЖЕ ТИКОМ без курка: ammo ${leadOf(sn3).ammo}, ход ${leadOf(sn3).reloadProgress?.toFixed(4)} = 1/${shkval.reloadTicks}, reloadEndTick ${rel3} = тик подбора + ${shkval.reloadTicks}; событие ammoPicked`,
      pre.ammo === 0 && pre.reloadProgress === undefined && leadOf(sn3).weaponId === 'shkval' && leadOf(sn3).ammo === 0 && light() === AMMO.light.crate
        && Math.abs(leadOf(sn3).reloadProgress - 1 / shkval.reloadTicks) < 1e-9 && rel3 === t3 + shkval.reloadTicks
        && sn3.events.some((e) => e.kind === 'ammoPicked' && e.tick === t3 + 1),
      `до ящика: ammo ${pre.ammo}, ход ${pre.reloadProgress}; после: ход ${leadOf(sn3).reloadProgress}, кадров «0 без хода» ${crateEmptyNoReload} (до правки: ход undefined, «пусто» до первого курка)`);
    for (let i = 0; i < 10; i++) idleFrame();
    const rp10 = leadOf(snapshotOf(s3)).reloadProgress;
    s3.players[0].x = 7.5; // ящик №2 — перезарядка идёт
    const t4 = s3.tick;
    const sn4 = idleFrame();
    R.ok(`повторный ящик в ходе перезарядки (тик ${t4}): запас light ${AMMO.light.crate} → ${light()}, перезарядка НЕ перезапущена — reloadEndTick ${w3.reloadEndTick} прежний, ход ${rp10?.toFixed(4)} → ${leadOf(sn4).reloadProgress?.toFixed(4)} растёт, ammo ${leadOf(sn4).ammo}`,
      light() === 2 * AMMO.light.crate && w3.reloadEndTick === rel3 && rp10 !== undefined && leadOf(sn4).ammo === 0
        && Math.abs(leadOf(sn4).reloadProgress - (1 - (rel3 - (t4 + 1)) / shkval.reloadTicks)) < 1e-9 && leadOf(sn4).reloadProgress > rp10
        && sn4.events.some((e) => e.kind === 'ammoPicked' && e.tick === t4 + 1),
      `reloadEndTick ${w3.reloadEndTick} (старт ${rel3}), ход ${leadOf(sn4).reloadProgress}`);
    while (w3.reloadEndTick >= 0) idleFrame();
    R.ok(`…без ввода перезарядка завершилась: обойма ${w3.ammo} = ${shkval.magazine} (${AMMO.light.crate} + ${AMMO.light.crate} из двух ящиков), запас ${light()}, выстрелов ${crateShots}, кадров «0 без хода» с тика подбора — ${crateEmptyNoReload}`,
      w3.ammo === shkval.magazine && light() === 0 && w3.reloadEndTick === -1 && crateShots === 0 && crateEmptyNoReload === 0,
      `обойма ${w3.ammo}, запас ${light()}`);
  }

  // ══ 9. Детерминизм ══
  {
    const run = () => {
      const s = quiet('operator');
      const r = play(s, 60 * 20, (t) => (t % 97 < 70 ? HELD : IDLE));
      return JSON.stringify([r.shots, r.fails, leadOf(snapshotOf(s)).hp, leadOf(snapshotOf(s)).ammo]);
    };
    R.ok('детерминизм: два прогона «Персея» под рваным курком дают те же выстрелы, Отказы, HP и обойму', run() === run(), '');
  }

  // ══ 10. П-3b: худшая дисциплина курка «Шара» при О-19b (SUMWOLF-195) ══
  R.section('П-3b: худшая дисциплина курка «Шара» при О-19b — Отказ 225 тиков (3,75 с), «до выстрела» 281 (SUMWOLF-195)');
  {
    // Точная модель Отказа — та же формула, что в balance-smoke П-3/П-3b (спека §4.5):
    // покой coolDelayTicks + шаги охлаждения по coolUnits раз в coolIntervalTicks;
    // П-3b — критерий: в пределах одной Схемы при О-19b Отказ ≤ 225 тиков,
    // H ≤ 195 + heatUnits (перенос через пересборку — прежний предел 222).
    // Постановка — tmp/gd-194/worst.mjs (BFS по состояниям) и tmp/gd-195/witness.mjs
    // (свидетели на ядре): одиночные FireCmd между паузами — курок отпущен, с тика
    // после последнего нажатия зажат до конца.
    const failTicks = (h) => perseusFailTicks(PERSEUS, h);
    const b = PERSEUS_SCHEMES.ball;
    const secT = (t) => `${(t / 60).toFixed(2)} с`;
    /** Прогон: одиночные FireCmd на тиках presses, с holdFrom курок зажат; тихий Рейд, «Шар». */
    const runWorst = (presses, holdFrom, ticks) => {
      const s = quiet('operator');
      const ps = s.players[0].arsenal.perseus;
      ps.scheme = 'ball';
      const fire = new Set(presses);
      const seen = new Set();
      const shots = []; // { t, h, mag } — тик выстрела, Перегрев и обойма в кадре выстрела
      const fails = [];
      const jam = []; // тики, в кадре которых Схема в Отказе
      const hpLog = []; // { t, hp } — смена HP
      let jamStart = null;
      for (let t = 0; t < ticks; t++) {
        // А-1: FireCmd — только фронт нажатия (тики presses); зажатый курок —
        // TriggerCmd held (повторный fire в тике запрещён контрактом ввода).
        stepSim(s, fire.has(t) ? [{ kind: 'fire' }] : t >= holdFrom ? HELD : IDLE);
        const sn = snapshotOf(s);
        if (ps.jammed) {
          jam.push(t);
          if (jamStart === null) jamStart = { t, mag: ps.magazine.ball, reloadEnd: ps.reloadEndTick };
        }
        if (hpLog.length === 0 || hpLog[hpLog.length - 1].hp !== leadOf(sn).hp) hpLog.push({ t, hp: leadOf(sn).hp });
        for (const ev of sn.events) {
          if (seen.has(ev.seq)) continue;
          seen.add(ev.seq);
          if (ev.kind === 'playerShot') shots.push({ t: ev.tick - 1, h: s.players[0].resource, mag: ps.magazine.ball });
          if (ev.kind === 'perseusFailed') fails.push(ev.tick - 1);
        }
      }
      return { shots, fails, jam, jamStart, hpLog, hp: leadOf(snapshotOf(s)).hp };
    };
    const contiguous = (a) => a.every((t, i) => i === 0 || t === a[i - 1] + 1);
    const shotsLine = (r, n) => r.shots.slice(0, n).map((x) => `${x.t}:${x.h}/mag${x.mag}`).join(' ');
    // Предел — из полей: 195 = heatMaxUnits − coolUnits (наибольшее значение шкалы
    // ниже максимума, кратное шагу охлаждения), + heatUnits «Шара»; при смене
    // heatUnits пересчитывается сам, пока heatUnits кратен coolUnits (гард ниже).
    const worstH = PERSEUS.heatMaxUnits - PERSEUS.coolUnits + b.heatUnits;
    const worst = failTicks(worstH);
    const hpAfterFail = CLASSES.operator.maxHp - PERSEUS.failSelfDamage;
    R.ok(`гард вывода предела: heatUnits «Шара» ${b.heatUnits} кратен шагу охлаждения ${PERSEUS.coolUnits} — предельный Перегрев ${worstH} = heatMax ${PERSEUS.heatMaxUnits} − coolUnits + heatUnits`,
      b.heatUnits % PERSEUS.coolUnits === 0 && worstH === 305, `${b.heatUnits} % ${PERSEUS.coolUnits}; worstH ${worstH}`);

    // Свидетель 1 (§8 П-3): нажатия 0, 90, 284, 407, 497 (паузы 90 / 104 после
    // перезарядки / 123 / 0) — Перегрев переносится через пары «выстрел →
    // перезарядка без покоя → выстрел», 5-й выстрел достигает H 305.
    const P1 = [0, 90, 284, 407, 497];
    const H1 = [b.heatUnits, 165, 195, 195, worstH];
    const r1 = runWorst(P1, P1[P1.length - 1] + 1, 760);
    R.ok(`свидетель 1 — нажатия ${P1.join(', ')} (между ними курок отпущен, с ${P1[P1.length - 1] + 1} зажат): выстрелы ${shotsLine(r1, 6)} — Перегрев ${H1.join(' → ')}`,
      r1.shots.slice(0, 5).map((x) => x.t).join() === P1.join() && r1.shots.slice(0, 5).map((x) => x.h).join() === H1.join(),
      `${shotsLine(r1, 6)}`);
    R.ok(`…Отказ на тике ${r1.jamStart?.t} (H ${worstH}): обойма ${r1.jamStart?.mag} НЕ пуста — перезарядки нет (reloadEndTick ${r1.jamStart?.reloadEnd} < 0), jammed ровно тики ${r1.jam[0]}…${r1.jam[r1.jam.length - 1]} = ${r1.jam.length} тиков = ${secT(r1.jam.length)} — предел П-3b ${worst}`,
      r1.fails.join() === '497' && r1.jamStart?.t === 497 && r1.jamStart?.mag === 1 && r1.jamStart?.reloadEnd < 0
        && r1.jam.length === worst && r1.jam[0] === 497 && r1.jam[r1.jam.length - 1] === 497 + worst - 1 && contiguous(r1.jam),
      `Отказы ${r1.fails.join(', ')}; jam ${r1.jam.length} кадров`);
    R.ok(`…следующий выстрел на тике ${r1.shots[5]?.t} = 497 + ${worst} (снятие Отказа и выстрел тем же тиком); выстрелов за прогон ${r1.shots.length} = 5 до Отказа + 1; HP ${CLASSES.operator.maxHp} → ${hpAfterFail} (failSelfDamage ${PERSEUS.failSelfDamage}, Отказ один)`,
      r1.shots[5]?.t === 497 + worst && r1.shots.length === 6 && r1.fails.length === 1 && r1.hp === hpAfterFail
        && r1.hpLog.length === 2 && r1.hpLog[0].hp === CLASSES.operator.maxHp && r1.hpLog[1].t === 497 && r1.hpLog[1].hp === hpAfterFail,
      `выстрел после Отказа ${r1.shots[5]?.t}; HP-лог ${r1.hpLog.map((x) => `${x.hp}@${x.t}`).join(', ')}`);

    // Свидетель 2 — другой путь к тому же предельному Перегреву (BFS SUMWOLF-195):
    // нажатия 0, 123, 317, 407, 497 ведут к тому же H 305 и тому же Отказу с
    // выстрелом на 722. Траектория Перегрева своя (после перезарядки — холодный
    // выстрел, охлаждение 30): пин полной последовательности — иначе «другой путь»
    // может незаметно выродиться в путь свидетеля 1.
    const P2 = [0, 123, 317, 407, 497];
    const H2 = [b.heatUnits, 110, 140, 195, worstH];
    const r2 = runWorst(P2, P2[P2.length - 1] + 1, 760);
    R.ok(`свидетель 2 — нажатия ${P2.join(', ')}: другой путь к тому же предельному Перегреву — Перегрев ${H2.join(' → ')}, Отказ на тике ${r2.fails.join(',')} с jammed ${r2.jam.length} тиков, следующий выстрел на тике ${r2.shots[5]?.t} = 497 + ${worst}`,
      r2.shots.slice(0, 5).map((x) => x.t).join() === P2.join() && r2.shots.slice(0, 5).map((x) => x.h).join() === H2.join()
        && r2.fails.join() === '497' && r2.shots.length === 6
        && r2.jam.length === worst && r2.jam[0] === 497 && r2.shots[5]?.t === 497 + worst && r2.hp === hpAfterFail,
      `выстрелы ${shotsLine(r2, 6)}; HP ${r2.hp}`);

    // Свидетель «до выстрела» при пустой обойме (§8 П-3): нажатия 0, 90, 284, 374 —
    // Отказ H 250 (= WORST_H.ball баланс-смоука, худшая дисциплина до О-19b) на
    // выстреле, опустошившем обойму: перезарядка идёт ВНУТРИ Отказа, покой — после
    // неё; «до выстрела» = Отказ + перезарядка − 1 = 192 + 90 − 1 = 281 тика (4,68 с).
    const P3 = [0, 90, 284, 374];
    const H3 = [b.heatUnits, 165, 195, 250];
    const toShot = failTicks(250) + b.reloadTicks - 1;
    const r3 = runWorst(P3, P3[P3.length - 1] + 1, 700);
    R.ok(`свидетель «до выстрела» — нажатия ${P3.join(', ')} (с ${P3[P3.length - 1] + 1} зажат): выстрелы ${shotsLine(r3, 5)} — Отказ H 250 на выстреле, опустошившем обойму ${r3.jamStart?.mag}`,
      r3.shots.slice(0, 4).map((x) => x.t).join() === P3.join() && r3.shots.slice(0, 4).map((x) => x.h).join() === H3.join()
        && r3.fails.join() === '374' && r3.jamStart?.t === 374 && r3.jamStart?.mag === 0,
      `${shotsLine(r3, 5)}; Отказы ${r3.fails.join(', ')}`);
    R.ok(`…перезарядка начата тем же тиком (reloadEndTick ${r3.jamStart?.reloadEnd} = 374 + reloadTicks ${b.reloadTicks}), идёт внутри Отказа; jammed тики ${r3.jam[0]}…${r3.jam[r3.jam.length - 1]} = ${r3.jam.length} тика = ${secT(r3.jam.length)} = Отказ ${failTicks(250)} + перезарядка − 1`,
      r3.jamStart?.reloadEnd === 374 + b.reloadTicks && r3.jam.length === toShot && r3.jam[0] === 374
        && r3.jam[r3.jam.length - 1] === 374 + toShot - 1 && contiguous(r3.jam),
      `reloadEnd ${r3.jamStart?.reloadEnd}; jam ${r3.jam.length} кадров`);
    R.ok(`…следующий выстрел на тике ${r3.shots[4]?.t} = 374 + ${toShot} («до выстрела» ${toShot} тика = ${secT(toShot)} — предел П-3b 281); выстрелов за прогон ${r3.shots.length} = 4 до Отказа + 1; HP ${hpAfterFail} (Отказ один)`,
      r3.shots[4]?.t === 374 + toShot && r3.shots.length === 5 && r3.fails.length === 1 && r3.hp === hpAfterFail,
      `выстрел после Отказа ${r3.shots[4]?.t}; HP ${r3.hp}`);
  }
}
