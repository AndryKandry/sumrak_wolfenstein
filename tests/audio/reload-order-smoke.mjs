// Смоук аудио — порядок и тайминги фронта перезарядки (SUMWOLF-201; находка
// гейта SUMWOLF-196). Настоящий Sim +
// настоящий AudioEngine на recording-mock AudioContext (tests/audio/lib.mjs):
// каждый источник ведёт историю start(when)/stop(when)/disconnect(), часы
// (currentTime) двигает сам смоук. Проверяются ТОЛЬКО фронты, порядок и
// тайминги — гварды src/audio здесь нет (SUMWOLF-200), тембры и громкости —
// вне скоупа смоука.
//   npm run test:audio   (или node tests/audio/reload-order-smoke.mjs)
import {
  PARAMS,
  check,
  collect,
  findSpec,
  finish,
  installRecordingCtx,
  loadBundle,
  r3,
  run,
  specSig,
} from './lib.mjs';

installRecordingCtx();
const m = await loadBundle('reload-order');
const P = PARAMS;
const FAILED_EVENT = { tick: 0, seq: 0, playerId: 0, kind: 'perseusFailed' };

/** Сигнатуры спецификаций и хвосты — числа берутся из спец-модуля, не литералами. */
const SIG = {
  reloadStart: specSig(m.RELOAD_START),
  reloadEnd: specSig(m.RELOAD_END),
  marseleza: specSig(m.shotSound('marseleza')(P)),
  judge: specSig(m.shotSound('judge')(P)),
  failed: specSig(m.EVENT_SOUNDS.perseusFailed(P, FAILED_EVENT)),
};
const tailOf = {
  marseleza: m.specTailSec(m.shotSound('marseleza')(P)),
  judge: m.specTailSec(m.shotSound('judge')(P)),
  bolt: m.specTailSec(m.shotSound('perseus', 'bolt')(P)),
  failed: m.specTailSec(m.EVENT_SOUNDS.perseusFailed(P, FAILED_EVENT)),
};
console.log(`хвосты спецификаций (specTailSec): ${JSON.stringify(tailOf)}`);

const dump = (hs) =>
  JSON.stringify(hs.map((h) => ({ i: h.i, at: r3(h.at), now: r3(h.now), offset: r3(h.at - h.now), events: h.events })));
const dmp = (v) => JSON.stringify(v);

/** Опустошающий тик: последний playerShot (обойма 0 после него). */
const emptyingTick = (log) => {
  const shotTicks = log.filter((r) => r.events.includes('playerShot'));
  return shotTicks.find((r) => r.ammo === 0) ?? shotTicks[shotTicks.length - 1];
};

// ── 1. «Марсельеза»: опустошающий выстрел — клик за хвостом выстрела ────────
{
  const log = run(m, 'assault', (sim, i, snap) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 });
    if (i >= 30 && snap.player.weaponId === 'marseleza' && snap.player.ammo > 0) sim.apply({ kind: 'fire', down: true });
  }, 420);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const shots = collect(log, SIG.marseleza);
  const lastShot = emptyingTick(log);
  const s0 = starts[0];
  const e0 = ends[0];
  const shot = s0 === undefined ? undefined : findSpec(log[s0.i].srcs, SIG.marseleza)[0];
  const layer2 = s0?.group[1];
  const delay2 = m.RELOAD_START[1].delay ?? 0;
  console.log(`\n[1] Марсельеза: выстрелов ${shots.length}, тиков с playerShot ${log.filter((r) => r.events.includes('playerShot')).length}, опустошающий i=${lastShot?.i}`);
  console.log(`[1] START ${dump(starts)} | END ${dump(ends)}`);
  check(starts.length === 1, '1.1 RELOAD_START ровно один за перезарядку', `${starts.length}`);
  check(s0 !== undefined && s0.i === lastShot?.i, '1.2 START уходит в том же разборе, что опустошающий playerShot (прямой путь, не waiting)', s0 === undefined ? 'нет START' : `start i=${s0.i}, событие i=${lastShot?.i}`);
  check(!!layer2 && Math.abs(layer2.start - (s0.now + tailOf.marseleza + delay2)) < 1e-9, '1.3 задержка слоя 2 из спеки: start == now + хвост выстрела + delay', layer2 === undefined ? 'нет слоя 2' : `слой 2 start=${r3(layer2.start)}, now=${r3(s0.now)} + хвост ${r3(tailOf.marseleza)} + delay ${r3(delay2)}`);
  check(s0 !== undefined && Math.abs(s0.at - s0.now - tailOf.marseleza) < 1e-9, '1.4 offset START == хвост выстрела «Марсельезы» (0.300)', s0 === undefined ? 'нет START' : `offset=${r3(s0.at - s0.now)}`);
  check(!!shot && s0.at >= shot.end - 1e-9, '1.5 наложения нет: клик начинается не раньше конца последнего слоя выстрела', shot === undefined ? 'выстрел не найден' : `клик ${r3(s0.at)} vs конец выстрела ${r3(shot.end)}`);
  check(!!e0 && Math.abs(e0.at - e0.now) < 1e-9 && e0.at > s0.at, '1.6 RELOAD_END offset 0 и позже START', e0 === undefined ? 'нет END' : `offset=${r3(e0.at - e0.now)}, START i=${s0.i} → END i=${e0.i}`);
}

// ── 2. Повторный разбор того же тика — дублей клика нет ────────────────────
{
  const log = run(m, 'assault', (sim, i, snap) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 2 });
    if (i >= 30 && snap.player.weaponId === 'judge' && snap.player.ammo > 0) sim.apply({ kind: 'fire', down: true });
  }, 200, true); // каждый снапшот уходит в движок дважды
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const s0 = starts[0];
  console.log(`\n[2] повторный разбор тика: START ${dump(starts)} | END ${dump(ends)}`);
  check(starts.length === 1, '2.1 повторный разбор того же тика не дублирует клик', `${starts.length} стартов`);
  check(s0 !== undefined && Math.abs(s0.at - s0.now - tailOf.judge) < 1e-9, '2.2 клик не уходит раньше: offset == хвост «Судьи» (0.100)', s0 === undefined ? 'нет START' : `offset=${r3(s0.at - s0.now)}`);
  const e0 = ends[0];
  check(ends.length === 1 && !!e0 && Math.abs(e0.at - e0.now) < 1e-9 && e0.at > s0.at, '2.3 пара целая: END один, offset 0, позже START', `${ends.length} END`);
}

// ── 3. Смена ствола через 2 тика после опустошения (сцена B) ───────────────
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 });
    if (i >= 30 && snap.player.weaponId === 'marseleza' && snap.player.ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (snap.player.weaponId === 'marseleza' && snap.player.ammo === 0 && st.empty === undefined) st.empty = i;
    if (st.empty !== undefined && i === st.empty + 2) sim.apply({ kind: 'switch' });
    if (st.empty !== undefined && i === st.empty + 40) sim.apply({ kind: 'select', slot: 4 });
  }, 420);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const s0 = starts[0];
  const s1 = starts[1];
  const sw = log.find((r) => r.i > (s0?.i ?? 0) && r.rp === undefined); // фронт вниз: смена применена
  const shot = s0 === undefined ? undefined : findSpec(log[s0.i].srcs, SIG.marseleza)[0];
  const silenced = (g) => g.stops.length === 2 && g.stops[1] <= (sw?.now ?? 0) + 1e-9 && g.stops[1] < g.start && g.disconnected >= 1;
  const endsBetween = ends.filter((h) => h.i > (s0?.i ?? 0) && h.i < (s1?.i ?? Infinity));
  const endReal = ends[ends.length - 1];
  console.log(`\n[3] смена@i=${sw?.i} (now=${r3(sw?.now ?? 0)}), возврат@+40: START ${dump(starts)} | END ${dump(ends)}`);
  console.log(`[3] слои START stops=${dmp(s0?.group.map((g) => g.stops.map(r3)))} start=${dmp(s0?.group.map((g) => r3(g.start)))} disconnect=${dmp(s0?.group.map((g) => g.disconnected))}`);
  console.log(`[3] слои выстрела stops=${dmp(shot?.group.map((g) => g.stops.map(r3)))} disconnect=${dmp(shot?.group.map((g) => g.disconnected))}`);
  check(!!s0 && s0.group.every(silenced), '3.1 призрачного START нет: stop() до времени старта и disconnect у обоих слоёв', s0 === undefined ? 'нет START' : `stops=${dmp(s0.group.map((g) => g.stops.map(r3)))}, start=${dmp(s0.group.map((g) => r3(g.start)))}`);
  check(!!shot && shot.group.every((g) => g.stops.length === 1 && g.disconnected === 0), '3.2 отмена не тронула выстрел: плановый stop один, disconnect 0', shot === undefined ? 'выстрел не найден' : dmp(shot.group.map((g) => [g.stops.map(r3), g.disconnected])));
  check(endsBetween.length === 0, '3.3 END отменённой перезарядки не играется (START не успел прозвучать)', `${endsBetween.length} END между сменой и новым START`);
  check(ends.length === 1 && !!endReal && endReal.i > (s1?.i ?? Infinity) && Math.abs(endReal.at - endReal.now) < 1e-9, '3.4 END настоящей перезарядки один, offset 0 (пара 1/1)', `всего END=${ends.length}, i=${endReal?.i}, offset=${r3((endReal?.at ?? 0) - (endReal?.now ?? 0))}`);
}

// ── 4. Смена ПОСЛЕ того, как START уже звучал (сцена B7) ───────────────────
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 });
    if (i >= 30 && snap.player.weaponId === 'marseleza' && snap.player.ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (snap.player.weaponId === 'marseleza' && snap.player.ammo === 0 && st.empty === undefined) st.empty = i;
    if (st.empty !== undefined && i === st.empty + 30) sim.apply({ kind: 'switch' });
  }, 300);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const s0 = starts[0];
  console.log(`\n[4] смена@+30 (START давно звучал): START ${dump(starts)} stops=${dmp(s0?.group.map((g) => g.stops.map(r3)))} disconnect=${dmp(s0?.group.map((g) => g.disconnected))} | END ${dump(ends)}`);
  check(!!s0 && s0.group.every((g) => g.stops.length === 1 && g.disconnected === 0), '4.1 прозвучавший START не глушится: плановый stop один, disconnect 0', s0 === undefined ? 'нет START' : dmp(s0.group.map((g) => [g.stops.map(r3), g.disconnected])));
  check(ends.length === 0, '4.2 END снятой не играется: за прогон END 0 — START звучал, но перезарядка не завершилась (SUMWOLF-206)', `${ends.length} END`);
}

// ── 5. dispose() при pending-старте (сцена B8) ─────────────────────────────
{
  const engine = new m.AudioEngine();
  engine.init();
  engine.beginRaid();
  const ctx = engine.ctx;
  const sim = new m.Sim(20261126, m.createRaidMap(), 'assault');
  let thrown = null;
  let group = null;
  try {
    for (let i = 0; i < 200; i++) {
      const before = sim.getSnapshot();
      if (i === 0) sim.apply({ kind: 'select', slot: 4 });
      if (i >= 30 && before.player.weaponId === 'marseleza' && before.player.ammo > 0) sim.apply({ kind: 'fire', down: true });
      sim.update(1000 / 60);
      const snap = sim.getSnapshot();
      ctx.currentTime = (i + 1) / 60;
      const n = ctx.sources.length;
      engine.onSnapshot(snap);
      if (snap.player.ammo === 0 && snap.player.weaponId === 'marseleza') {
        group = findSpec(ctx.sources.slice(n).filter((x) => !x.loop), SIG.reloadStart)[0]?.group ?? null;
        break;
      }
    }
    engine.dispose();
  } catch (error) {
    thrown = String(error);
  }
  console.log(`\n[5] dispose при pending START: thrown=${thrown} stops=${dmp(group?.map((g) => g.stops.map(r3)))} disconnect=${dmp(group?.map((g) => g.disconnected))}`);
  check(thrown === null, '5.1 dispose() при запланированном старте — без исключений', thrown ?? 'нет исключений');
  check(!!group && group.every((g) => g.stops.length === 2 && g.stops[1] < g.start && g.disconnected >= 1), '5.2 pending-START заглушен: stop() до старта и disconnect', group === null ? 'START не найден' : dmp(group.map((g) => [g.stops.map(r3), g.disconnected])));
}

// ── 6. «Персей»: Отказ на опустошающем выстреле (сцена C) ──────────────────
// Сцена «Дуга»→«Болт» — кратчайший путь к совпадению Отказа с опустошением:
// одна пересборка. «Шар» тоже может — Перегрев переносится через пересборку
// (SUMWOLF-70), но путь длиннее. Разогрев «Дугой» (4×24 = 96), пересборка на
// «Болт», очередь 3 выстрелов (кулдаун 48 < 60 — охлаждения между ними нет):
// третий выстрел 91 + 120 ≥ 200 — Отказ, обойма 3 → 0 — опустошение.
// playerShot и perseusFailed — один тик, хвост клика = max(выстрел, Отказ) =
// хвост Отказа (0.500).
{
  const log = run(m, 'operator', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 6 }); // «Персей», Схема «Болт», Перегрев 0
    if (snap.outcome !== undefined) return;
    const pl = snap.player;
    if (pl.weaponId !== 'perseus') return;
    const ready = pl.reloadProgress === undefined && pl.schemeProgress === undefined && !pl.perseusJammed && pl.ammo > 0;
    const fire = (on) => sim.apply({ kind: 'trigger', held: on });
    const toScheme = (target) => {
      if (pl.schemeId === target) return true;
      if (pl.schemeProgress === undefined) sim.apply({ kind: 'scheme' }); // пересборка окончена — следующий виток
      return false;
    };
    if (st.stage === undefined) st.stage = 'toArc';
    if (st.stage === 'toArc') { if (toScheme('arc')) st.stage = 'arc'; else fire(false); return; }
    if (st.stage === 'arc') {
      if (ready && pl.ammo > 4) fire(true); else fire(false); // 4 выстрела «Дуги» — Разогрев
      if (pl.ammo <= 4) st.stage = 'toBolt';
      return;
    }
    if (st.stage === 'toBolt') { if (toScheme('bolt')) st.stage = 'bolt'; else fire(false); return; }
    if (st.stage === 'bolt') fire(ready); // очередь до Отказа и опустошения
  }, 900);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const fails = collect(log, SIG.failed);
  const sFail = starts[0];
  const sFailTick = log[sFail?.i ?? 0];
  const sNext = starts[1];
  console.log(`\n[6] Персей: START ${dump(starts)} | END ${dump(ends)} | Отказ@${dmp(fails.map((f) => f.i))}`);
  const failOk = !!sFail && Math.abs(sFail.at - sFail.now - tailOf.failed) < 1e-9 &&
    starts.filter((h) => h.i === sFail.i).length === 1 &&
    !!sFailTick && sFailTick.events.includes('playerShot') && sFailTick.events.includes('perseusFailed') &&
    sFailTick.ammo === 0 && sFailTick.jam === true;
  check(failOk, '6.1 Отказ на опустошающем выстреле: ровно один клик за хвостом Отказа (0.500)', sFail === undefined ? 'нет START' : `offset=${r3(sFail.at - sFail.now)} (хвост выстрела ${r3(tailOf.bolt)}), события=${dmp(sFailTick?.events)}, ammo=${sFailTick?.ammo}, jam=${sFailTick?.jam}`);
  const paired = starts.length === ends.length && ends.every((e, k) => e.i > starts[k].i && Math.abs(e.at - e.now) < 1e-9);
  check(paired, '6.2 пары START/END 2/2: каждый END offset 0 и позже своего START', `${starts.length}/${ends.length}`);
  const noLeak = !!sNext && Math.abs(sNext.at - sNext.now - tailOf.bolt) < 1e-9 && !sNext.events.includes('perseusFailed');
  check(noLeak, '6.3 дублей и хвостов-призраков нет: следующий клик — за хвостом выстрела, Отказ к нему не прилип', sNext === undefined ? 'нет второго START' : `offset=${r3(sNext.at - sNext.now)}, события=${dmp(sNext.events)}`);
}

// ── 7. Фронт перезарядки без выстрела в разборе: offset 0 ──────────────────
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 2 }); // «Судья»
    if (i >= 30 && snap.player.weaponId === 'judge' && snap.player.ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (snap.player.weaponId === 'judge' && snap.player.ammo === 0 && st.empty === undefined) st.empty = i;
    if (st.empty !== undefined && i === st.empty + 2) sim.apply({ kind: 'switch' }); // отменить автоперезарядку
    if (st.empty !== undefined && i === st.empty + 60) sim.apply({ kind: 'select', slot: 2 }); // пустой ствол в руках
  }, 420);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const s0 = starts[0]; // от автоперезарядки опустошившего выстрела — отменена сменой
  const s1 = starts[1]; // активация пустого ствола: выстрела в разборе нет
  const front = log[s1?.i != null ? s1.i - 1 : -1];
  const e0 = ends[ends.length - 1];
  console.log(`\n[7] активация пустого ствола: START ${dump(starts)} | END ${dump(ends)} | фронт i=${front?.i} rp=${r3(front?.rp ?? -1)} события=${dmp(front?.events)}`);
  check(!!s1 && Math.abs(s1.at - s1.now) < 1e-9 && !s1.events.includes('playerShot'), '7.1 клик без выстрела не смещается: offset 0, playerShot в разборе нет', s1 === undefined ? 'нет второго START' : `offset=${r3(s1.at - s1.now)}, события=${dmp(s1.events)}`);
  check(!!front && front.rp !== undefined && !front.events.includes('playerShot') && s1.i === front.i + 1, '7.2 путь ожидания: клик следующим тиком после фронта, во фронте выстрела нет', front === undefined ? 'нет фронта' : `фронт i=${front.i}, rp=${r3(front.rp)}`);
  check(ends.length === 1 && !!e0 && e0.i > s1.i && Math.abs(e0.at - e0.now) < 1e-9, '7.3 пара целая: END этой перезарядки один, offset 0 (END отменённого START нет)', `всего END=${ends.length}, i=${e0?.i}`);
}

// ── 8. Снятие выбором ПОЛНОГО «Судьи» — ammo на фронте вниз изменилось ──────
// Проба B2 (SUMWOLF-206): «Марсельеза» в перезарядке (обойма 0) → выбор
// «Судьи» с полной обоймой 5. Фронт вниз поля с ammo 0 → 5: правило «END по
// изменению обоймы» дало бы ложный END. Ключ (ствол) различает — END 0.
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 });
    if (i >= 30 && snap.player.weaponId === 'marseleza' && snap.player.ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (snap.player.weaponId === 'marseleza' && snap.player.ammo === 0 && st.empty === undefined) st.empty = i;
    if (st.empty !== undefined && i === st.empty + 30) sim.apply({ kind: 'select', slot: 2 }); // «Судья», обойма 5
  }, 300);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const downI = log.findIndex((r) => r.weapon === 'judge');
  const before = downI > 0 ? log[downI - 1] : undefined;
  console.log(`\n[8] смена на полный «Судью»: фронт вниз i=${downI}, ${before?.weapon}/ammo=${before?.ammo} → judge/ammo=${log[downI]?.ammo}: START ${dump(starts)} | END ${dump(ends)}`);
  check(!!before && before.rp !== undefined && log[downI]?.rp === undefined, '8.0 пин фронта: поле живо на «Марсельезе» и пропало у «Судьи» (иначе сцена прошла бы и без фронта)', `rp ${before?.rp} → ${log[downI]?.rp}`);
  check(starts.length === 1, '8.1 перезарядка была и её клик звучал до смены: ровно один START', `${starts.length}`);
  check(ends.length === 0, '8.2 END снятой не играется, хотя обойма на фронте вниз изменилась (0→5): правило по ключу, не по ammo (регресс на «правило только по ammo»)', `${ends.length} END`);
}

// ── 9. Снятие пересборкой Схемы «Персея» — weaponId не меняется ─────────────
// Проба C (SUMWOLF-206): «Персей», Схема «Болт», обойма в ноль → +10 тиков
// SchemeCmd («Болт» → «Шар»). Фронт вниз поля, weaponId тот же, ammo 0 → 2:
// без schemeId в ключе это неотличимо от завершения — ложный END.
{
  const log = run(m, 'operator', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 6 }); // «Персей», Схема «Болт»
    const pl = snap.player;
    if (pl.weaponId !== 'perseus') return;
    if (st.empty === undefined) {
      const ready = pl.reloadProgress === undefined && pl.schemeProgress === undefined && !pl.perseusJammed && pl.ammo > 0;
      if (ready) sim.apply({ kind: 'trigger', held: true });
      if (pl.ammo === 0) { st.empty = i; sim.apply({ kind: 'trigger', held: false }); }
      return;
    }
    if (i === st.empty + 10) sim.apply({ kind: 'scheme' }); // пересборка снимает перезарядку
  }, 200);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const downI = log.findIndex((r) => r.scheme === 'ball');
  const before = downI > 0 ? log[downI - 1] : undefined;
  console.log(`\n[9] пересборка Схемы «Персея»: фронт вниз i=${downI}, ${before?.weapon}/${before?.scheme} ammo=${before?.ammo} → ${log[downI]?.weapon}/${log[downI]?.scheme} ammo=${log[downI]?.ammo}: START ${dump(starts)} | END ${dump(ends)}`);
  check(!!before && before.rp !== undefined && log[downI]?.rp === undefined, '9.0 пин фронта: поле живо у «Болта» и пропало у «Шара» (иначе сцена прошла бы и без фронта)', `rp ${before?.rp} → ${log[downI]?.rp}`);
  check(starts.length === 1, '9.1 перезарядка «Болта» стартовала: ровно один START', `${starts.length}`);
  check(ends.length === 0, '9.2 END снятой не играется: weaponId тот же, ключ различает Схему «Болт»→«Шар» (регресс на ключ без schemeId)', `${ends.length} END`);
}

// ── 10. Снятие и старт одним тиком: смена на пустой ствол с запасом (сцена D) ─
// Проба D (SUMWOLF-206): перезаряжающийся «Судья» → пустая «Марсельеза» с
// запасом. Поле reloadProgress НЕ пропадает (судьи нет — марсельеза уже
// идёт): фронта вниз у снятой перезарядки нет, но ключ сменился. Это новая
// перезарядка: клик — новой (путь ожидания, offset 0), END снятому не
// играется, END один — за завершившейся «Марсельезой».
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 });
    const pl = snap.player;
    if (st.phase === undefined && pl.weaponId === 'marseleza' && i >= 30) {
      if (pl.ammo > 0) sim.apply({ kind: 'fire', down: true }); else st.phase = 'toJudge';
    }
    if (st.phase === 'toJudge') { sim.apply({ kind: 'select', slot: 2 }); st.phase = 'judge'; return; }
    if (st.phase === 'judge') {
      if (pl.weaponId === 'judge' && pl.weaponSwitchProgress === undefined && pl.ammo > 0) sim.apply({ kind: 'fire', down: true });
      if (pl.weaponId === 'judge' && pl.ammo === 0) { st.empty = i; st.phase = 'wait'; }
    }
    if (st.phase === 'wait' && i === st.empty + 10) { sim.apply({ kind: 'select', slot: 4 }); st.phase = 'done'; }
  }, 520);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const swapI = log.findIndex((r, k) => k > 0 && r.weapon === 'marseleza' && r.rp !== undefined && log[k - 1].weapon === 'judge' && log[k - 1].rp !== undefined);
  const silenced = (g) => g.stops.length === 2 && g.stops[1] < g.start && g.disconnected >= 1;
  const s0 = starts[0];
  const s2 = starts[2];
  const e0 = ends[0];
  console.log(`\n[10] сдвоенный тик i=${swapI} (${log[swapI - 1]?.weapon}/rp=${r3(log[swapI - 1]?.rp ?? -1)} → ${log[swapI]?.weapon}/rp=${r3(log[swapI]?.rp ?? -1)}): START ${dump(starts)} | END ${dump(ends)}`);
  check(starts.length === 3, '10.1 три клика запланировано: авто «Марсельезы», авто «Судьи», новая после сдвоенного тика — поле не пропадало, а ключ сменился', `${starts.length}`);
  check(!!s0 && s0.group.every(silenced), '10.2 первый клик заглушен сменой на «Судью»: stop до старта, disconnect (снятая перезарядка молчит)', s0 === undefined ? 'нет START' : dmp(s0.group.map((g) => [g.stops.map(r3), g.disconnected])));
  check(!!s2 && Math.abs(s2.at - s2.now) < 1e-9 && !s2.events.includes('playerShot'), '10.3 клик новой перезарядки — путь ожидания: offset 0, выстрела в разборе нет', s2 === undefined ? 'нет третьего START' : `offset=${r3(s2.at - s2.now)}, события=${dmp(s2.events)}`);
  check(ends.length === 1 && !!e0 && e0.i > (s2?.i ?? Infinity) && Math.abs(e0.at - e0.now) < 1e-9, '10.4 END один — завершившейся «Марсельезе»: END снятой перезарядки «Судьи» (её START звучал) не играется', `всего END=${ends.length}, i=${e0?.i}`);
}

// ── 11. Снятие сменой на пустой ствол БЕЗ запаса — честное «пусто» ──────────
// «Судья» в перезарядке (ammo 0) → выбор «Марсельезы» с обоймой 0 и запасом 0:
// поле ПРОПАЛО (rp=undefined), ключ другой, ammo 0→0 — END снятой нет; за
// прогон END один — прежней завершившейся автоперезарядки «Марсельезы».
{
  const log = run(m, 'assault', (sim, i, snap, st) => {
    if (i === 0) sim.apply({ kind: 'select', slot: 4 }); // «Марсельеза» — в честное «пусто» (обойма + запас)
    const pl = snap.player;
    if (st.phase === undefined) st.phase = 'dryMars';
    if (st.phase === 'dryMars') {
      const ready = pl.weaponSwitchProgress === undefined && pl.reloadProgress === undefined && pl.ammo > 0;
      if (pl.weaponId === 'marseleza' && ready) sim.apply({ kind: 'fire', down: true });
      // 0/0 и поля нет — автоперезарядки при пустом запасе нет: честное «пусто»
      if (pl.weaponId === 'marseleza' && pl.ammo === 0 && pl.ammoReserve === 0 && pl.reloadProgress === undefined) st.phase = 'judge';
      return;
    }
    if (st.phase === 'judge') {
      if (st.went === undefined) { st.went = i; sim.apply({ kind: 'select', slot: 2 }); return; }
      const ready = pl.weaponId === 'judge' && pl.weaponSwitchProgress === undefined && pl.reloadProgress === undefined && pl.ammo > 0;
      if (ready) sim.apply({ kind: 'fire', down: true });
      if (pl.weaponId === 'judge' && pl.ammo === 0 && pl.reloadProgress !== undefined && st.front === undefined) { st.front = i; st.phase = 'wait'; }
      return;
    }
    if (st.phase === 'wait' && i === st.front + 7) { sim.apply({ kind: 'select', slot: 4 }); st.phase = 'done'; } // +7 тиков: клик «Судьи» уже звучал (хвост 0.100)
  }, 700);
  const starts = collect(log, SIG.reloadStart);
  const ends = collect(log, SIG.reloadEnd);
  const swapI = log.findIndex((r, k) => k > 0 && r.weapon === 'marseleza' && r.rp === undefined && r.ammo === 0 && log[k - 1].weapon === 'judge' && log[k - 1].rp !== undefined && log[k - 1].ammo === 0);
  const before = swapI > 0 ? log[swapI - 1] : undefined;
  const s0 = starts[0];
  const e0 = ends[0];
  console.log(`\n[11] смена на пустой без запаса: сдвоенный кадр i=${swapI} (${before?.weapon}/rp=${r3(before?.rp ?? -1)}/ammo=${before?.ammo} → ${log[swapI]?.weapon}/rp=${log[swapI]?.rp}/ammo=${log[swapI]?.ammo}): START ${dump(starts)} | END ${dump(ends)}`);
  check(swapI > 0 && before?.rp !== undefined && log[swapI]?.rp === undefined, '11.1 пин фронта: поле живо у «Судьи» (ammo 0) и пропало у пустой «Марсельезы» (ammo 0→0)', swapI <= 0 ? 'кадр смены не найден' : `rp ${before?.rp} → ${log[swapI]?.rp}`);
  check(starts.length === 2, '11.2 две перезарядки стартовали: автоперезарядка «Марсельезы» и снятая автоперезарядка «Судьи»', `${starts.length}`);
  check(ends.length === 1 && !!e0 && Math.abs(e0.at - e0.now) < 1e-9 && !!s0 && e0.i > s0.i, '11.3 END один — прежней завершившейся: END снятой «Судьи» (смена на пустой без запаса) не играется', `всего END=${ends.length}, i=${e0?.i}`);
}

finish();
