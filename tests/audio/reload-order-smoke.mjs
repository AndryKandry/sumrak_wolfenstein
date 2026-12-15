// Смоук аудио — порядок и тайминги фронта перезарядки (SUMWOLF-201; находка
// гейта SUMWOLF-196). Настоящий Sim +
// настоящий AudioEngine на recording-mock AudioContext (tests/audio/lib.mjs):
// каждый источник ведёт историю start(when)/stop(when)/disconnect(), часы
// (currentTime) двигает сам смоук. Проверяются ТОЛЬКО фронты, порядок и
// тайминги — гварды src/audio здесь нет (SUMWOLF-200), тембры и громкости —
// вне скоупа смоука. Секции 19–23 — эмбиент-слои per-Рейд (SUMWOLF-376/377):
// независимость эмбиента от шагов, проводка слоёв через снапшот, пресеты
// настроения по Рейдам и кроссфейд без рестартов — по состоянию графа mock.
//   npm run test:audio   (или node tests/audio/reload-order-smoke.mjs)
import {
  PARAMS,
  check,
  collect,
  findSpec,
  finish,
  installRecordingCtx,
  leadOf,
  loadBundle,
  r3,
  run,
  sigOf,
  specSig,
} from './lib.mjs';
import { EmuCtx } from './audio-emulator.mjs';

installRecordingCtx();
const m = await loadBundle('reload-order');
const P = PARAMS;
const FAILED_EVENT = { tick: 0, seq: 0, playerId: 0, kind: 'perseusFailed' };

/** Сигнатуры спецификаций и хвосты — числа берутся из спец-модуля, не литералами. */
const SIG = {
  reloadStart: specSig(m.RELOAD_START),
  reloadEnd: specSig(m.RELOAD_END),
  step: specSig(m.STEP),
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
    if (i >= 30 && leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo > 0) sim.apply({ kind: 'fire', down: true });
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
    if (i >= 30 && leadOf(snap).weaponId === 'judge' && leadOf(snap).ammo > 0) sim.apply({ kind: 'fire', down: true });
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
    if (i >= 30 && leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo === 0 && st.empty === undefined) st.empty = i;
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
    if (i >= 30 && leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo === 0 && st.empty === undefined) st.empty = i;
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
      if (i >= 30 && leadOf(before).weaponId === 'marseleza' && leadOf(before).ammo > 0) sim.apply({ kind: 'fire', down: true });
      sim.update(1000 / 60);
      const snap = sim.getSnapshot();
      ctx.currentTime = (i + 1) / 60;
      const n = ctx.sources.length;
      engine.onSnapshot(snap);
      if (leadOf(snap).ammo === 0 && leadOf(snap).weaponId === 'marseleza') {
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
    const pl = leadOf(snap);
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
    if (i >= 30 && leadOf(snap).weaponId === 'judge' && leadOf(snap).ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (leadOf(snap).weaponId === 'judge' && leadOf(snap).ammo === 0 && st.empty === undefined) st.empty = i;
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
    if (i >= 30 && leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo > 0 && st.empty === undefined) sim.apply({ kind: 'fire', down: true });
    if (leadOf(snap).weaponId === 'marseleza' && leadOf(snap).ammo === 0 && st.empty === undefined) st.empty = i;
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
    const pl = leadOf(snap);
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
    const pl = leadOf(snap);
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
    const pl = leadOf(snap);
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

// ── 12–14. Слушатель — Ведущий, чужие оперативники позиционно (SUMWOLF-154) ─
// Ядро sim (createSimState/stepSim/damagePlayer) на арене-заглушке: пустая
// комната без врагов и дверей — в кадре звучит ровно то, что звала сцена.
// Панорама и дистанция проверяются по состоянию графа recording-mock: у слоя
// спецификации источник, gain-огибающая и StereoPanner стоят на одном индексе
// кадра, пик огибающей = layer.gain × distanceGain(клетки) × intensity.
{
  /** Арена: пустая комната 24×9, Отряд по Точкам входа, evac далеко. */
  const arenaOf = (mates) => {
    const w = 24;
    const h = 9;
    const cells = new Array(w * h).fill(0);
    for (let x = 0; x < w; x++) { cells[x] = 1; cells[(h - 1) * w + x] = 1; }
    for (let y = 0; y < h; y++) { cells[y * w] = 1; cells[y * w + w - 1] = 1; }
    const at = [[1.5, 1.5], [1.5, 2.5], [2.5, 1.5], [2.5, 2.5], [3.5, 1.5]].map(([x, y]) => ({ x, y, angle: 0 }));
    return m.createSimState(20261130, {
      map: { width: w, height: h, cells, zones: [] },
      doors: [],
      spawns: [],
      playerSpawns: at,
      passTiers: {},
      secrets: [],
      evacPos: { x: w - 2.5, y: h - 2.5 },
    }, 'assault', mates);
  };
  /** Пстановка места (вне команд sim): позиция и угол для сцены. */
  const put = (s, i, x, y, angle = 0) => {
    s.players[i].x = x;
    s.players[i].y = y;
    s.players[i].angle = angle;
  };
  /**
   * Прогон на ядре sim: команды с адресатом, снапшот ядра → движок. Сцене
   * отдаётся и СОСТОЯНИЕ (постановка мест, урон — как в tests/sim), и СНАПШОТ
   * прошлого кадра: готовность ствола читается по полям кадра (weaponSwitch,
   * reloadProgress), у состояния их нет.
   */
  const runSquad = (mates, script, maxTicks = 200) => {
    const engine = new m.AudioEngine();
    engine.init();
    engine.beginRaid();
    const ctx = engine.ctx;
    const s = arenaOf(mates);
    const log = [];
    let snap = m.snapshotOf(s);
    for (let i = 0; i < maxTicks; i++) {
      const cmds = script(s, snap, i) ?? [];
      m.stepSim(s, cmds);
      snap = m.snapshotOf(s);
      ctx.currentTime = (i + 1) / 60;
      const s0 = ctx.sources.length;
      const p0 = ctx.panners.length;
      const g0 = ctx.gains.length;
      engine.onSnapshot(snap);
      log.push({
        i,
        now: ctx.currentTime,
        snap,
        events: snap.events.filter((e) => e.tick === snap.tick).map((e) => e.kind),
        srcs: ctx.sources.slice(s0).filter((x) => !x.loop),
        panners: ctx.panners.slice(p0),
        gains: ctx.gains.slice(g0),
      });
      if (s.outcome !== undefined) break;
    }
    engine.dispose();
    return log;
  };
  /** Узлы спецификации в кадре: источник ↔ panner ↔ gain на одном индексе. */
  const nodesOf = (rec, sig) => {
    const sigs = rec.srcs.map(sigOf);
    for (let i = 0; i + sig.length <= sigs.length; i++) {
      let hit = true;
      for (let k = 0; k < sig.length; k++) if (sigs[i + k] !== sig[k]) { hit = false; break; }
      if (!hit) continue;
      return sig.map((_, k) => ({
        src: rec.srcs[i + k],
        pan: rec.panners[i + k]?.pan.value,
        peak: rec.gains[i + k]?.gain.ev.find((e) => e[0] === 'lin')?.[1],
      }));
    }
    return null;
  };
  /** Ожидаемая панорама точки мира: sin(угол слушатель→точка − взгляд). */
  const panOf = (listener, x, y) =>
    Math.max(-1, Math.min(1, Math.sin(Math.atan2(y - listener.y, x - listener.x) - listener.angle)));
  /** Пик огибающей слоя — первое linearRampToValueAtTime (атака). */
  const peaks = (nodes) => nodes.map((n) => n.peak);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const ready = (p) => p.weaponSwitchProgress === undefined && p.reloadProgress === undefined && !p.perseusJammed && p.ammo > 0;
  /** Первый кадр с событием выстрела места в диапазоне тиков. */
  const shotFrame = (log, playerId, fromI, toI) => log.find((rec) =>
    rec.i >= fromI && rec.i <= toI && rec.snap.events.some((e) => e.kind === 'playerShot' && e.playerId === playerId));
  /** Ожидаемые пики чужой очереди: пик своего выстрела × кривая дистанции. */
  const shotPeaks = (ownPeaks, dist) => ownPeaks.map((peak) => peak * m.distanceGain(dist));

  // ── 12. Чужой выстрел: панорама по углу, громкость по дистанции; свой — «у ушей»
  {
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 0) {
        put(s, 0, 1.5, 1.5, Math.PI); // слушатель смотрит на запад — место 1 у него СЛЕВА
        return [{ kind: 'select', slot: 4 }, { kind: 'select', slot: 4, playerId: 1 }];
      }
      if (i === 40 && ready(snap.players[1])) return [{ kind: 'fire', down: true, playerId: 1 }];
      if (i === 80 && ready(snap.players[0])) return [{ kind: 'fire', down: true }];
      if (i === 120) put(s, 0, 12.5, 1.5, Math.PI); // слушатель ушёл — дистанция растёт
      if (i === 160 && ready(snap.players[1])) return [{ kind: 'fire', down: true, playerId: 1 }];
      return [];
    }, 200);
    const own = shotFrame(log, 0, 75, 100); // свой выстрел — эталон громкости «у ушей»
    const nearRec = shotFrame(log, 1, 35, 60); // чужой выстрел в клетке от слушателя
    const farRec = shotFrame(log, 1, 155, 180); // чужой выстрел издалека
    const ownNodes = own === undefined ? null : nodesOf(own, SIG.marseleza);
    const nearNodes = nearRec === undefined ? null : nodesOf(nearRec, SIG.marseleza);
    const farNodes = farRec === undefined ? null : nodesOf(farRec, SIG.marseleza);
    const ownPeaks = ownNodes === null ? [] : peaks(ownNodes);
    const isolated = (rec, nodes) =>
      rec !== undefined && nodes !== null && rec.srcs.length === SIG.marseleza.length &&
      rec.panners.length === SIG.marseleza.length && rec.gains.length === SIG.marseleza.length;
    console.log(`\n[12] слушатель/чужой: свой i=${own?.i} pan=${dmp(ownNodes?.map((n) => r3(n.pan)))}, ` +
      `близко i=${nearRec?.i} pan=${dmp(nearNodes?.map((n) => r3(n.pan)))} пик=${dmp(peaks(nearNodes ?? []).map(r3))}, ` +
      `далеко i=${farRec?.i} pan=${dmp(farNodes?.map((n) => r3(n.pan)))} пик=${dmp(peaks(farNodes ?? []).map(r3))}`);
    check(isolated(own, ownNodes) && isolated(nearRec, nearNodes) && isolated(farRec, farNodes),
      '12.1 изоляция кадров: в кадре выстрела ровно слои «Марсельезы» — источников, panner и gain поровну',
      `own ${own?.srcs.length}/${own?.panners.length}/${own?.gains.length}, near ${nearRec?.srcs.length}/${nearRec?.panners.length}/${nearRec?.gains.length}, far ${farRec?.srcs.length}/${farRec?.panners.length}/${farRec?.gains.length}`);
    check(ownNodes !== null && ownNodes.every((n) => n.pan === 0),
      '12.2 свой выстрел — без pan: «у ушей», панорама ровно 0', dmp(ownNodes?.map((n) => n.pan)));
    const nearLead = nearRec?.snap.players[0];
    const nearShooter = nearRec?.snap.players[1];
    const nearPan = nearLead === undefined || nearShooter === undefined ? NaN : panOf(nearLead, nearShooter.x, nearShooter.y);
    check(nearNodes !== null && nearPan < 0 && nearNodes.every((n) => near(n.pan, nearPan)),
      '12.3 чужой выстрел слева: pan < 0 и равен sin(угол слушатель→стрелок − взгляд Ведущего)',
      `pan=${dmp(nearNodes?.map((n) => r3(n.pan)))}, ожидание ${r3(nearPan)}, позиции ${nearLead?.x},${nearLead?.y}@${r3(nearLead?.angle ?? 0)} → ${nearShooter?.x},${nearShooter?.y}`);
    const nearDist = nearLead === undefined || nearShooter === undefined ? NaN : Math.hypot(nearShooter.x - nearLead.x, nearShooter.y - nearLead.y);
    const nearExpect = shotPeaks(ownPeaks, nearDist);
    check(nearNodes !== null && ownPeaks.length === nearNodes.length &&
      nearNodes.every((n, k) => near(n.peak, nearExpect[k])),
      '12.4 громкость чужого по дистанции: пик = пик своего × distanceGain(клетки до чужого)',
      `дистанция ${r3(nearDist)}, пик ${dmp(peaks(nearNodes ?? []).map(r3))}, ожидание ${dmp(nearExpect.map(r3))}`);
    const farLead = farRec?.snap.players[0];
    const farShooter = farRec?.snap.players[1];
    const farDist = farLead === undefined || farShooter === undefined ? NaN : Math.hypot(farShooter.x - farLead.x, farShooter.y - farLead.y);
    const farExpect = shotPeaks(ownPeaks, farDist);
    check(farNodes !== null && ownPeaks.length === farNodes.length &&
      farNodes.every((n, k) => near(n.peak, farExpect[k])) && farDist > nearDist &&
      (farNodes[0]?.peak ?? 0) < (nearNodes?.[0]?.peak ?? 0),
      '12.5 чужой выстрел далеко — тише: та же кривая дистанции, пик ниже близкого',
      `дистанция ${r3(farDist)} против ${r3(nearDist)}, пик ${dmp(peaks(farNodes ?? []).map(r3))} против ${dmp(peaks(nearNodes ?? []).map(r3))}`);
  }

  // ── 13. Гибель места: позиционно у тела; Ведущий погиб — слушатель переходит ─
  {
    const log = runSquad(['assault', 'assault'], (s, snap, i) => {
      if (i === 0) put(s, 0, 1.5, 1.5, Math.PI); // слушатель — место 1 у него слева
      if (i === 30) m.damagePlayer(s, s.players[0], 1e9, true, 3.5, 1.5, true); // гибнет ВЕДУЩИЙ
      if (i === 60) m.damagePlayer(s, s.players[2], 1e9, true, 5.5, 2.5, true); // гибнет место 2
      return [];
    }, 100);
    const downSig = specSig(m.OPERATIVE_DOWN);
    const downAt = (i) => nodesOf(log.find((rec) => rec.i === i) ?? { srcs: [] }, downSig);
    const leadDied = log.find((rec) => rec.snap.players[0].dead === true);
    const newLead = leadDied?.snap.players[leadDied.snap.leadPlayerId];
    const victim0 = leadDied?.snap.players[0];
    const pan0 = newLead === undefined || victim0 === undefined ? NaN : panOf(newLead, victim0.x, victim0.y);
    const nodes0 = downAt(leadDied?.i ?? -1);
    const mateDied = log.find((rec) => rec.snap.players[2].dead === true);
    const newLead2 = mateDied?.snap.players[mateDied.snap.leadPlayerId];
    const victim2 = mateDied?.snap.players[2];
    const pan2 = newLead2 === undefined || victim2 === undefined ? NaN : panOf(newLead2, victim2.x, victim2.y);
    const dist2 = newLead2 === undefined || victim2 === undefined ? NaN : Math.hypot(victim2.x - newLead2.x, victim2.y - newLead2.y);
    const nodes2 = downAt(mateDied?.i ?? -1);
    console.log(`\n[13] гибель Ведущего i=${leadDied?.i} (ведёт место ${leadDied?.snap.leadPlayerId}) pan=${dmp(nodes0?.map((n) => r3(n.pan)))}, ` +
      `гибель места 2 i=${mateDied?.i} pan=${dmp(nodes2?.map((n) => r3(n.pan)))} пик=${dmp(peaks(nodes2 ?? []).map(r3))}`);
    check(!!leadDied && leadDied.snap.players[0].dead === true && leadDied.snap.leadPlayerId === 1 && !!nodes0,
      '13.0 пины сцены: Ведущий погиб, ведущим стало место 1, звук гибели звучит на этом же кадре',
      `i=${leadDied?.i}, ведёт место ${leadDied?.snap.leadPlayerId}, узлов=${nodes0?.length}`);
    check(nodes0 !== null && pan0 < 0 && nodes0.every((n) => near(n.pan, pan0)),
      '13.1 гибель Ведущего — от НОВОГО слушателя: pan равен углу тело→место 1, не место 0 (слушатель перешёл в том же кадре)',
      `ведёт место ${leadDied?.snap.leadPlayerId} @${newLead?.x},${newLead?.y}, тело @${victim0?.x},${victim0?.y}, pan=${dmp(nodes0?.map((n) => r3(n.pan)))}, ожидание ${r3(pan0)}`);
    check(nodes2 !== null && pan2 < 0 && dist2 > 1 && nodes2.every((n) => near(n.pan, pan2)),
      '13.2 гибель чужого места — позиционно у тела: pan и дистанция от слушателя (место 1)',
      `тело @${victim2?.x},${victim2?.y}, слушатель @${newLead2?.x},${newLead2?.y}, pan=${dmp(nodes2?.map((n) => r3(n.pan)))}, ожидание ${r3(pan2)}, дистанция ${r3(dist2)}`);
    const downLayers = m.OPERATIVE_DOWN;
    check(nodes2 !== null && downLayers.every((layer, k) => near(nodes2[k].peak, layer.gain * m.distanceGain(dist2))),
      '13.3 громкость гибели по дистанции: пик слоя = layer.gain × distanceGain(клетки), intensity 1',
      `дистанция ${r3(dist2)}, пик ${dmp(peaks(nodes2 ?? []).map(r3))}, ожидание ${dmp(downLayers.map((l) => r3(l.gain * m.distanceGain(dist2))))}`);
    check(nodes2 !== null && nodes2.every((n, k) => near(nodes2[k].pan, pan2)) && nodes0.every((n) => near(n.pan, pan0)) && pan0 !== pan2,
      '13.4 панорамы двух гибелей различны — позиция считается от слушателя, а не «у ушей»', `pan0=${r3(pan0)}, pan2=${r3(pan2)}`);
  }

  // ── 14. Чужая очередь в том же тике не сдвигает клик своей перезарядки ─────
  // «Судья» (обойма 5, хвост 0.100) опустошается очередью; чужая «Марсельеза»
  // (хвост 0.300) бьёт тем же тиком. Если бы хвост брали по чужим выстрелам,
  // клик уехал бы на 0.300.
  {
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 0) return [{ kind: 'select', slot: 2 }, { kind: 'select', slot: 4, playerId: 1 }]; // «Судья» / «Марсельеза»
      if (i < 30) return []; // смена стволов доигрывает
      const own = snap.players[0];
      const mate = snap.players[1];
      const cmds = [];
      // Оба бьют непрерывно с одного тика: кулдауны 24 и 16 сходятся на 96-м —
      // опустошающий выстрел «Судьи» и выстрел «Марсельезы» в одном тике sim.
      if (own.reloadProgress === undefined && own.ammo > 0) cmds.push({ kind: 'fire', down: true });
      if (mate.reloadProgress === undefined && mate.ammo > 0) cmds.push({ kind: 'fire', down: true, playerId: 1 });
      return cmds;
    }, 200);
    const starts = log.flatMap((rec) => findSpec(rec.srcs, SIG.reloadStart).map((h) => ({ i: rec.i, at: h.at, now: rec.now })));
    const events = log[starts[0]?.i ?? 0]?.events ?? [];
    console.log(`\n[14] сдвоенный выстрел: START ${dump(starts)}, события=${dmp(events)}`);
    check(starts.length === 1 && Math.abs(starts[0].at - starts[0].now - tailOf.judge) < 1e-9,
      '14.1 хвост клика — СВОЙ ствол: offset = хвост «Судьи» (0.100), чужая «Марсельеза» (0.300) его не удлиняет',
      `offset=${starts.length ? r3(starts[0].at - starts[0].now) : 'нет START'}, события=${dmp(events)}`);
  }

  // ── 15. Гибель Ведущего посреди его перезарядки: трекеры перебазированы ────
  // Место 0 опустошает «Марсельезу» (клик прозвучал) и гибнет на +10 тиков;
  // место 1 держит тот же ствол с полной обоймой и ни разу не перезаряжалось.
  // Без перебазлайна новый слушатель получает фантомный END чужой перезарядки
  // и «шаг» в кадре гибели (репро гейта SUMWOLF-154, сцена A).
  {
    let emptyAt;
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 0) return [{ kind: 'select', slot: 4 }, { kind: 'select', slot: 4, playerId: 1 }];
      const p0 = snap.players[0];
      if (i >= 30 && p0.reloadProgress === undefined && p0.ammo > 0 && emptyAt === undefined) return [{ kind: 'fire', down: true }];
      if (emptyAt === undefined && p0.ammo === 0 && p0.reloadProgress !== undefined) emptyAt = i;
      if (emptyAt !== undefined && i === emptyAt + 10) m.damagePlayer(s, s.players[0], 1e9, true, 3.5, 1.5, true);
      return [];
    }, 200);
    const starts = collect(log, SIG.reloadStart);
    const ends = collect(log, SIG.reloadEnd);
    const steps = collect(log, SIG.step);
    const deathRec = log.find((r) => r.snap.players[0].dead === true);
    console.log(`\n[15] гибель Ведущего в его перезарядке (empty i=${emptyAt}, гибель i=${deathRec?.i}): START ${dump(starts)} | END ${dump(ends)} | STEP ${steps.length}`);
    check(!!deathRec && deathRec.snap.leadPlayerId === 1 && log.every((r) => r.snap.players[1].reloadProgress === undefined),
      '15.1 пины сцены: слушатель стал место 1, место 1 ни разу не перезаряжалось (END был бы чужим)',
      `ведёт место ${deathRec?.snap.leadPlayerId}, rp места 1 отсутствует весь прогон`);
    check(starts.length === 1 && ends.length === 0 && steps.length === 0,
      '15.2 фантомов нет: START один — своя перезарядка; END 0 и STEP 0 — трекеры перебазированы при смене Ведущего',
      `START ${starts.length}, END ${ends.length}, STEP ${steps.length}`);
    check(starts[0] !== undefined && deathRec !== undefined && starts[0].i < deathRec.i,
      '15.3 клик звучал до гибели: новому слушателю не досталось ни END, ни позднего START, ни шага', `START i=${starts[0]?.i}, гибель i=${deathRec?.i}`);
  }

  // ── 16. Смена слушателя посреди ЧУЖОЙ перезарядки: она беззвучна ───────────
  // Место 1 в перезарядке; место 0 гибнет. Пара START/END целая (ADR-0004 п. 20):
  // START, не звучавший с фронта вверх, не играется и END к нему не даётся —
  // перезарядка под камерой нового слушателя начинается беззвучно.
  {
    let emptyAt;
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 0) return [{ kind: 'select', slot: 4 }, { kind: 'select', slot: 4, playerId: 1 }];
      const p1 = snap.players[1];
      if (i >= 30 && p1.reloadProgress === undefined && p1.ammo > 0 && emptyAt === undefined) return [{ kind: 'fire', down: true, playerId: 1 }];
      if (emptyAt === undefined && p1.ammo === 0 && p1.reloadProgress !== undefined) emptyAt = i;
      if (emptyAt !== undefined && i === emptyAt + 10) m.damagePlayer(s, s.players[0], 1e9, true, 3.5, 1.5, true);
      return [];
    }, 260);
    const starts = collect(log, SIG.reloadStart);
    const ends = collect(log, SIG.reloadEnd);
    const deathRec = log.find((r) => r.snap.players[0].dead === true);
    console.log(`\n[16] смена слушателя в чужой перезарядке (empty i=${emptyAt}, гибель i=${deathRec?.i}): START ${dump(starts)} | END ${dump(ends)}`);
    check(!!deathRec && deathRec.snap.leadPlayerId === 1 && deathRec.snap.players[1].reloadProgress !== undefined,
      '16.1 пин сцены: слушатель переходит, пока место 1 в перезарядке', `ведёт место ${deathRec?.snap.leadPlayerId}, поле перезарядки живо`);
    check(starts.length === 0 && ends.length === 0,
      '16.2 чужая перезарядка беззвучна: ни позднего START, ни END без прозвучавшего старта', `START ${starts.length}, END ${ends.length}`);
  }

  // ── 17. Боль — личный отклик: чужое попадание беззвучно, своё — с направлением ─
  {
    const hitEv = { tick: 0, seq: 0, playerId: 0, kind: 'playerHit', damage: 5, hpLost: 5, fromX: 0, fromY: 0 };
    const hitSig = specSig(m.EVENT_SOUNDS.playerHit(PARAMS, hitEv));
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 40) m.damagePlayer(s, s.players[1], 5, true, 1.5, 3.5, false); // ЧУЖОЕ место, с юга
      if (i === 80) m.damagePlayer(s, s.players[0], 5, true, 1.5, 3.5, false); // СВОЁ, с юга
      return [];
    }, 120);
    const mateFrame = log.find((r) => r.snap.events.some((e) => e.kind === 'playerHit' && e.playerId === 1));
    const ownFrame = log.find((r) => r.snap.events.some((e) => e.kind === 'playerHit' && e.playerId === 0));
    const ownNodes = ownFrame === undefined ? null : nodesOf(ownFrame, hitSig);
    const lead = ownFrame?.snap.players[0];
    const ownPan = lead === undefined ? NaN : panOf(lead, 1.5, 3.5);
    const ownDist = lead === undefined ? NaN : Math.hypot(1.5 - lead.x, 3.5 - lead.y);
    const hitLayers = m.EVENT_SOUNDS.playerHit(PARAMS, hitEv);
    console.log(`\n[17] боль: чужой playerHit i=${mateFrame?.i} источников=${mateFrame?.srcs.length}, свой i=${ownFrame?.i} pan=${dmp(ownNodes?.map((n) => r3(n.pan)))}`);
    check(!!mateFrame && mateFrame.srcs.length === 0,
      '17.1 чужое место: событие playerHit в кадре есть, звука боли нет — боль личный отклик (гейт SUMWOLF-154)',
      `i=${mateFrame?.i}, источников ${mateFrame?.srcs.length}`);
    check(ownNodes !== null && ownNodes.length === hitLayers.length && ownFrame?.srcs.length === hitLayers.length,
      '17.2 своё попадание — боль звучит и одна в кадре', `источников ${ownFrame?.srcs.length}`);
    check(ownNodes !== null && ownPan > 0 && ownNodes.every((n) => near(n.pan, ownPan)),
      '17.3 направление урона: панорама боли от точки атакующего (юг → справа)', `pan=${dmp(ownNodes?.map((n) => r3(n.pan)))}, ожидание ${r3(ownPan)}`);
    check(ownNodes !== null && hitLayers.every((layer, k) => near(ownNodes[k].peak, layer.gain * m.distanceGain(ownDist))),
      '17.4 громкость боли по дистанции до атакующего', `дистанция ${r3(ownDist)}, пик ${dmp(ownNodes?.map((n) => r3(n.peak)))}, ожидание ${dmp(hitLayers.map((l) => r3(l.gain * m.distanceGain(ownDist))))}`);
  }

  // ── 18. Шаги по местам: чужие — позиционно тише, свои — «у ушей» ───────────
  {
    const log = runSquad(['assault'], (s, snap, i) => {
      if (i === 0) put(s, 0, 1.5, 1.5, Math.PI); // место 1 — слева от слушателя
      if (i === 30) return [{ kind: 'move', dir: 1, playerId: 1 }]; // чужое место пошло на восток
      if (i === 130) {
        put(s, 0, 1.5, 1.5, 0); // чужой встал; слушатель разворачивается на восток и идёт сам
        return [{ kind: 'move', dir: 0, playerId: 1 }, { kind: 'move', dir: 1 }];
      }
      if (i === 230) return [{ kind: 'move', dir: 0 }]; // свой встал
      return [];
    }, 300);
    const mateSteps = log.filter((r) => r.i < 130 && findSpec(r.srcs, SIG.step).length > 0);
    const ownSteps = log.filter((r) => r.i >= 130 && findSpec(r.srcs, SIG.step).length > 0);
    const mateNode = (rec) => nodesOf(rec, SIG.step);
    const mateOk = mateSteps.length > 0 && mateSteps.every((rec) => {
      const nodes = mateNode(rec);
      const listener = rec.snap.players[rec.snap.leadPlayerId];
      const mate = rec.snap.players[1];
      const pan = panOf(listener, mate.x, mate.y);
      const dist = Math.hypot(mate.x - listener.x, mate.y - listener.y);
      return nodes !== null && pan < 0 && nodes.every((n) => near(n.pan, pan)) &&
        m.STEP.every((layer, k) => near(nodes[k].peak, layer.gain * m.distanceGain(dist)));
    });
    const ownOk = ownSteps.length > 0 && ownSteps.every((rec) => {
      const nodes = mateNode(rec);
      return nodes !== null && nodes.every((n) => n.pan === 0) &&
        m.STEP.every((layer, k) => near(nodes[k].peak, layer.gain));
    });
    console.log(`\n[18] шаги: чужие на кадрах ${dmp(mateSteps.map((r) => r.i))}, свои на ${dmp(ownSteps.map((r) => r.i))}`);
    check(mateOk, '18.1 шаг чужого места — позиционно у его тела: pan по углу слушатель→идущий, тише по дистанции',
      `${mateSteps.length} чужих шагов`);
    check(ownOk, '18.2 шаг слушателя — «у ушей»: pan 0, полная громкость', `${ownSteps.length} своих шагов`);
    check(mateSteps.length > 0 && ownSteps.length > 0, '18.3 пины сцены: звучали и чужие, и свои шаги',
      `чужих ${mateSteps.length}, своих ${ownSteps.length}`);
    const first = mateSteps[0] === undefined ? null : mateNode(mateSteps[0]);
    console.log(`    чужой шаг: pan=${dmp(first?.map((n) => r3(n.pan)))}, пик=${dmp(first?.map((n) => r3(n.peak)))}`);
  }
}

// ── 19–23. Эмбиент-слои per-Рейд (SUMWOLF-376/377; big beat reopen 380) ──────
// Слои «Рейд (дрон/поверхность)/Ритм (кик/бас/стаб)/Зона/Пелена/Враг»
// (RaidAmbient, mood-presets.ts) — постоянные узлы с кроссфейдом
// setTargetAtTime. Пины по состоянию графа recording-mock:
// источники слоёв опознаются тем, что у разового звука плановый stop() есть
// всегда, а у слоя — никогда; записи параметров (setTargetAtTime) собираются
// по приросту историй AudioParam. Шаги и выстрелы в этих историях не пишут
// ни 'tgt' (у renderSpec — только 'lin'/'exp'/'set'), поэтому постоянство
// длин историй при ходьбе — прямой пин «шаги эмбиент не трогают».
{
  /** Все AudioParam графа: gains (громкости), фильтры (частота/Q), источники. */
  const allParams = (ctx) => [
    ...ctx.gains.map((n) => n.gain),
    ...ctx.filters.flatMap((f) => [f.frequency, f.Q]),
    ...ctx.sources.flatMap((s) => [s.frequency, s.playbackRate, s.detune]),
  ];
  /** Только записи setTargetAtTime — кроссфейд слоёв; 'set'/'lin'/'exp' разовых звуков мимо. */
  const tgtsOf = (p) => p.ev.filter((e) => e[0] === 'tgt').map((e) => e[1]);
  /**
   * Трекер 'tgt' по параметрам, живущим НА МОМЕНТ создания (слова собираются
   * один раз, шаги плодят свои SFX-параметры — их трекер не видит и не должен:
   * пин — «шаги не пишут параметры слоёв», а не «граф не растёт»).
   */
  const tgtTracker = (ctx) => {
    const params = allParams(ctx);
    const base = params.map((p) => tgtsOf(p).length);
    return {
      /** Значения 'tgt', записанные после создания трекера (кроссфейды слоёв). */
      values: () => params.flatMap((p, k) => tgtsOf(p).slice(base[k])),
      /** Ни одной новой записи — кадр слоёв не тронул. */
      quiet: () => params.every((p, k) => tgtsOf(p).length === base[k]),
    };
  };
  const hasVal = (vals, v) => vals.some((x) => Math.abs(x - v) < 1e-9);
  /** Источники слоёв эмбиента: без единого stop() — разовые звуки мимо. */
  const moodSources = (ctx) => ctx.sources.filter((s) => s.stops.length === 0);
  /** Состав графа слоёв (РОК-ревизия 382): 4 шумовых лупа (дрон, поверхность, шорох зоны, тьма — тик-«щётка» удалена) + 19 осцилляторов (кик, бас, клик, 6 периодических волн — кик-огибающая/дроп/грув баса/октавный ход/клик/рифф гитары, 3 струны пауэр-аккорда, LFO дрона и поверхности, дно зоны, пара биения, тревога и её тремор). */
  const MOOD_SOURCE_COUNT = 23;
  /** Фильтры слоёв: дрон, поверхность, бас, клик, шорох зоны, тьма, тревога, гитарный bandpass. */
  const MOOD_FILTER_COUNT = 8;
  /** Сатурации партий (382): кик, бас, гитара. */
  const MOOD_SHAPER_COUNT = 3;
  const moodOk = (srcs) =>
    srcs.length === MOOD_SOURCE_COUNT &&
    srcs.every((s) => s.stops.length === 0 && s.disconnected === 0) &&
    new Set(srcs.map((s) => s.start)).size === 1;
  const moodDetail = (srcs) => `${srcs.length} ист., stop/ disc: ${srcs.filter((s) => s.stops.length > 0 || s.disconnected > 0).length}, стартов: ${new Set(srcs.map((s) => s.start)).size}`;

  /** Свежий mock-контекст + SynthEnv для юнит-сцен RaidAmbient. */
  const mkEnv = () => {
    const ctx = new AudioContext(); // recording-mock
    return { ctx, dest: ctx.destination, noise: m.createNoiseBuffer(ctx, 2), voices: new m.VoiceBudget(24) };
  };

  // ── 19. Ходьба: шаги звучат, эмбиент не рестартует и не переписывается ─────
  {
    const w = 24;
    const h = 9;
    const cells = new Array(w * h).fill(0);
    for (let x = 0; x < w; x++) { cells[x] = 1; cells[(h - 1) * w + x] = 1; }
    for (let y = 0; y < h; y++) { cells[y * w] = 1; cells[y * w + w - 1] = 1; }
    const engine = new m.AudioEngine();
    engine.init();
    engine.beginRaid();
    const ctx = engine.ctx;
    const s = m.createSimState(20261209, {
      map: { width: w, height: h, cells, zones: [] },
      doors: [],
      spawns: [],
      playerSpawns: [{ x: 1.5, y: 1.5, angle: 0 }],
      passTiers: {},
      secrets: [],
      evacPos: { x: w - 2.5, y: h - 2.5 },
    }, 'assault');
    const stepFrames = [];
    let tracker = null;
    let moodStable = true;
    for (let i = 0; i < 200; i++) {
      // ходьба на восток с i=20 по i=180: смена клетки каждые 60 Гц-тик
      m.stepSim(s, i >= 20 && i < 180 ? [{ kind: 'move', dir: 1 }] : []);
      const snap = m.snapshotOf(s);
      ctx.currentTime = (i + 1) / 60;
      const src0 = ctx.sources.length;
      engine.onSnapshot(snap);
      const srcs = ctx.sources.slice(src0).filter((x) => !x.loop);
      if (findSpec(srcs, SIG.step).length > 0) stepFrames.push(i);
      // после сборки (кадр 1) ни один кадр не пишет 'tgt': шаг меняет только
      // SFX-источники, гейты слоёв (зона вне зон, таймер полон, аггро нет)
      if (i === 0) tracker = tgtTracker(ctx);
      else if (!tracker.quiet()) moodStable = false;
    }
    const mood = moodSources(ctx);
    console.log(`\n[19] ходьба: шагов на кадрах ${stepFrames.length}, слоёв эмбиента — ${moodDetail(mood)}, параметры слоёв ${moodStable ? 'не тронуты' : 'ПЕРЕПИСАНЫ'}`);
    check(stepFrames.length >= 5, '19.1 пин сцены: ходьба даёт шаги', `${stepFrames.length} кадров со шагом`);
    check(moodStable, '19.2 шаги не пишут параметры эмбиента (гейты слоёв: кадр без изменений слоёв — ноль setTargetAtTime)');
    check(moodOk(mood), '19.3 слои не рестартуют при ходьбе: 23 источника, один старт, ни stop() ни disconnect()', moodDetail(mood));
    engine.dispose();
    check(moodSources(ctx).length === 0, '19.4 dispose погасил слои: источников без stop() не осталось');
  }

  // ── 20. Проводка слоёв через снапшот: зона, Пелена, враг ───────────────────
  {
    const map = {
      width: 16,
      height: 16,
      cells: new Array(16 * 16).fill(0),
      zones: [
        { zone: 'A', rects: [{ x: 0, y: 0, w: 8, h: 16 }] },
        { zone: 'C', rects: [{ x: 8, y: 0, w: 8, h: 16 }] },
      ],
    };
    const snapOf = (tick, x, y, extra = {}) => ({
      tick,
      map,
      doors: [],
      entities: extra.entities ?? [],
      projectiles: [],
      fx: [],
      players: [{ id: 0, x, y, angle: 0, dead: false, weaponId: '', schemeId: undefined, ammo: 0, reloadProgress: undefined, hp: 100, maxHp: 100 }],
      leadPlayerId: 0,
      events: [],
      secretsFound: 0,
      secretsTotal: 0,
      difficulty: 'depth',
      timerRemainMs: extra.timerRemainMs ?? 600000,
      timerTotalMs: 600000,
      stage: extra.stage ?? 'hunt',
    });
    const enemy = (x, y, alerted) => ({ id: 1, kind: 'puppet', x, y, dead: false, alerted, puppetState: 'dormant' });
    const engine = new m.AudioEngine();
    engine.init();
    engine.beginRaid();
    const ctx = engine.ctx;

    // кадр A: сборка графа, Рубеж (глубина 0 = вне зон по таргетам), всё спокойно
    engine.onSnapshot(snapOf(0, 2.5, 4.5, { entities: [enemy(2.5, 4.5, false)] }));
    const trackerA = tgtTracker(ctx);
    // повторный разбор того же тика: тишина по параметрам и по источникам
    engine.onSnapshot(snapOf(0, 2.5, 4.5, { entities: [enemy(2.5, 4.5, false)] }));
    const repeatQuiet = trackerA.quiet();
    // кадр B: соседняя клетка той же зоны — шаг звучит, слои не пишутся
    ctx.currentTime += 1 / 60;
    engine.onSnapshot(snapOf(1, 3.5, 4.5, { entities: [enemy(2.5, 4.5, false)] }));
    const stepQuiet = trackerA.quiet();
    // кадр C: смена зоны (глубина 1), аггро рядом (дистанция 1), Таймер < 25 %
    ctx.currentTime += 1 / 60;
    engine.onSnapshot(snapOf(2, 9.5, 4.5, { entities: [enemy(10.5, 4.5, true)], timerRemainMs: 60000 }));
    const moved = trackerA.values();
    const trackerC = tgtTracker(ctx);
    // кадр D: ходьба внутри зоны C, та же клетка от врага (накал 0.9) и та же
    // Деградация — снова тишина
    ctx.currentTime += 1 / 60;
    engine.onSnapshot(snapOf(3, 11.5, 4.5, { entities: [enemy(10.5, 4.5, true)], timerRemainMs: 60000 }));
    const afterQuiet = trackerC.quiet();
    const mood = moodSources(ctx);
    const zone = m.DEPTH_SETUP[1] ?? m.DEPTH_OUTSIDE;
    console.log(`\n[20] слои через снапшот: повтор кадра ${repeatQuiet ? 'тих' : 'ПИШЕТ'}, шаг ${stepQuiet ? 'тих' : 'ПИШЕТ'}, ходьба в зоне ${afterQuiet ? 'тиха' : 'ПИШЕТ'}; записей на смене кадра C — ${moved.length}`);
    check(repeatQuiet && stepQuiet && afterQuiet, '20.1 гейты: повтор кадра, шаг и ходьба в той же зоне не пишут параметры слоёв');
    check(hasVal(moved, zone.subHz) && hasVal(moved, zone.airHz) && hasVal(moved, zone.subGain) && hasVal(moved, zone.airGain),
      '20.2 зона местоположения: смена клетки через zones уводит слой «Зона» в таргеты глубины (A → C)',
      `таргеты зоны: ${r3(zone.subHz)}/${r3(zone.airHz)} Гц`);
    check(hasVal(moved, m.COMBAT.hz * (1 + 0.9 * 0.25)),
      '20.3 враг/бой: аггро в клетке даёт накал 0.9 — частота тревоги ×1.225 (движок → слой «Враг»)');
    // Деградация — канонный порог пресета сложности (depth: 25 %): остаток 10 %
    const degStart = m.DIFFICULTY.depth.degradeStartPct / 100;
    const deg = Math.round(((degStart - 0.1) / degStart) / 0.05) * 0.05;
    check(hasVal(moved, m.PELENA.baseGain + m.PELENA.spanGain * deg),
      `20.4 Пелена/Деградация: остаток 10 % при пороге 25 % («Глубина») — биение на ${(deg * 100).toFixed(0)} % силы`);
    check(moodOk(mood), '20.5 слои не рестартуют ни в одном переходе (23 источника, РОК-ревизия 382)', moodDetail(mood));
    engine.dispose();
  }

  // ── 21. Пресет per-Рейд: ключ RAID_MAPS → настроения ────────────────────────
  {
    const raids = [
      ['raid-1 Узел МИСП 7-Б', m.RAID1_ID, 'misp'],
      ['R1 Краков', m.KRAKOW_RAID_ID, 'krakow'],
      ['R3 Горная стоянка', m.RAID3_ID, 'highland'],
      ['R4 Уральский бункер', m.RAID4_ID, 'ural'],
      ['R8 Корабль Кровавых Корсаров', m.RAID8_ID, 'ship'],
      ['R9 Подземелья Хиросимы', m.RAID9_ID, 'hiroshima'],
    ];
    const byId = raids.map(([name, id, expected]) => `${name} → ${m.raidMoodOf(id) === expected ? expected : 'ПРОМАХ: ' + String(m.raidMoodOf(id))}`);
    console.log(`\n[21] пресеты per-Рейд (raidId в beginRaid): ${byId.join(', ')}`);
    // реестр целиком: седьмой Рейд без настроения должен упасть пином, не молчать
    const metaIds = m.RAID_META.map((meta) => meta.id);
    check(metaIds.length > 0 && metaIds.every((id) => m.raidMoodOf(id) !== null),
      '21.1 каждый Рейд реестра (RAID_META) имеет настроение — покрытие не отстаёт от данных');
    const ids = raids.map(([, id]) => m.raidMoodOf(id));
    check(ids.every((id) => id !== null) && new Set(ids).size === raids.length,
      '21.1a шесть ключей RAID_MAPS ведут к шести различным настроениям');
    for (const [name, id, expected] of raids) {
      check(m.raidMoodOf(id) === expected, `21.2 ${name} (${id}): настроение «${expected}»`, String(m.raidMoodOf(id)));
    }
    // проводка через движок: beginRaid(raidId) строит граф по пресету Рейда
    const tinySnap = () => ({
      tick: 0,
      map: { width: 8, height: 8, cells: new Array(64).fill(0), zones: [] },
      doors: [],
      entities: [],
      projectiles: [],
      fx: [],
      players: [{ id: 0, x: 1.5, y: 1.5, angle: 0, dead: false, weaponId: '', schemeId: undefined, ammo: 0, reloadProgress: undefined, hp: 100, maxHp: 100 }],
      leadPlayerId: 0,
      events: [],
      secretsFound: 0,
      secretsTotal: 0,
      difficulty: 'depth',
      timerRemainMs: 600000,
      timerTotalMs: 600000,
      stage: 'hunt',
    });
    const engineDroneHz = (raidId) => {
      const engine = new m.AudioEngine();
      engine.init();
      engine.beginRaid(raidId);
      engine.onSnapshot(tinySnap()); // первый снапшот — сборка графа слоёв
      const hz = engine.ctx.filters.map((f) => f.frequency.value);
      engine.dispose();
      return hz;
    };
    for (const [, id, expected] of raids) {
      const preset = m.MOODS[expected];
      const hz = engineDroneHz(id);
      check(hz.includes(preset.droneHz) && hz.includes(preset.airHz),
        `21.3 beginRaid('${id}'): граф слоёв собран по пресету «${expected}» (дрон ${preset.droneHz} Гц)`);
    }
    const hzNoId = engineDroneHz(undefined);
    const hzUnknown = engineDroneHz('some-future-raid');
    check(hzNoId.includes(m.MOODS[m.DEFAULT_MOOD_ID].droneHz) && hzUnknown.includes(m.MOODS[m.DEFAULT_MOOD_ID].droneHz),
      `21.4 beginRaid без ключа и с незнакомым — DEFAULT_MOOD_ID (${String(m.DEFAULT_MOOD_ID)}) у движка`);
    const sigs = Object.values(m.MOODS).map((p) => `${p.id}:${p.droneHz}/${p.airHz}/${p.beatRateHz}/${p.kickHz}/${p.bassHz}/${p.bassRateMul}/${p.clickHz}/${p.guitarBandHz}/${p.guitarRiff.join('.')}`);
    check(new Set(sigs).size === Object.keys(m.MOODS).length,
      '21.5 настроения различимы синтезом: у пресетов разные дрон/поверхность/темп/кик/бас/клик/гитара');
    check(m.raidMoodOf('not-a-raid') === null && m.raidMoodOf(undefined) === null &&
      m.raidMoodOf('constructor') === null && m.raidMoodOf('toString') === null,
      '21.6 незнакомый/неподанный/прототипный ключ raidMoodOf — null, не пресет (Object.hasOwn)');
    // Reopen 380 (fatboy slim) + РОК-ревизия 382: кик — punch-партия с
    // сатурацией, бас — грув с паузами, гитара — свой слой. Громкость партий —
    // НЕ номинал константы (факс ревью волны B): «kickGain ≥ 0.3» о слышимости
    // не говорил — реальный RMS дрона −41…−43.5 дБ, на ~25 дБ ниже тука;
    // честные отношения «ток ≥ 0.55 и тик ≥ 0.6 громкости тука» меряются
    // пиками соло-партий на эмуляторе спеки — пин 24.3. Долю ритм-секции и
    // гитары в мощности микса, паузы между ударами и «шаг впереди кика»
    // держит пробник tmp/audio-382.
    check(Object.values(m.MOODS).every((p) => p.kickHz >= 40 && p.kickHz <= 55),
      '21.7 кик — punch-партия: тон 40–55 Гц (падает с 2×kickHz); громкость — честными отношениями в 24.3 (ток ≥ 0.55 и тик ≥ 0.6 громкости тука, замер на эмуляторе)');
    check(Object.values(m.MOODS).every((p) => p.clickGain >= 0.08 && p.clickHz >= 150 && p.clickHz <= 300),
      '21.7b кик-клик у каждого пресета: 150–300 Гц, громкость ≥ 0.08 — слышимость кика на ноутбуках/телефонах (решение reopen, пометить на плейтест)');
    check(Object.values(m.MOODS).every((p) => p.droneGain <= 0.15 && p.airGain <= 0.06),
      '21.7a постель под битом: дрон ≤ 0.15, поверхность ≤ 0.06 — контраст с рок-секцией и запас пика микса (382)');
    check(Object.values(m.MOODS).every((p) => p.bassGain >= p.kickGain * 0.6 && p.bassHz >= 55 && p.bassHz <= 82 && p.bassDuty < 0.5 && p.bassDuty >= 0.4 && p.bassLpHz >= 380 && p.bassLpHz <= 600),
      '21.8 рок-бас: тон 55–82 Гц, громкость ≥ 0.6 кика, duty 0.4–0.5 (плотнее, но пауза в паттерне есть), lowpass 380–600 Гц (открытый рок-бас, 382)');
    check(Object.values(m.MOODS).every((p) => p.beatRateHz >= 1.1 && p.beatRateHz <= 2.2 && (p.bassRateMul === 0.5 || p.bassRateMul === 1)),
      '21.9 сетка рок-бита: 70–129 BPM (боевой ×1.5 — до 193 BPM), шаг бас-паттерна — каждую долю или через долю');
    // РОК-ревизия 382: слой «Гитара» — пауэр-аккорд в рок-середине, рифф per-Рейд.
    const minGap = (riff) => {
      const sorted = [...riff].sort((a, b) => a - b);
      let gap = 1 - sorted[sorted.length - 1] + sorted[0]; // шаг через край цикла
      for (let i = 1; i < sorted.length; i++) gap = Math.min(gap, sorted[i] - sorted[i - 1]);
      return gap;
    };
    check(Object.values(m.MOODS).every((p) => p.guitarBandHz >= 800 && p.guitarBandHz <= 2500 &&
      p.guitarGain > 0 && p.guitarGain < p.kickGain * 0.5 && p.guitarIdle <= p.guitarGain &&
      (p.guitarRateMul === 1 || p.guitarRateMul === 2)),
      '21.10 гитара в каждом пресете: bandpass рок-середины 800–2500 Гц, громкость под битом (< половины кика), покой не громче боя, шаг риффа — доли или восьмые');
    check(Object.values(m.MOODS).every((p) => p.guitarRiff.length > 0 && p.guitarNote > 0 && p.guitarNote <= minGap(p.guitarRiff)),
      '21.11 рифф без наложений: нота не длиннее минимального шага фаз риффа (удары не глушат друг друга)');
    check(Object.values(m.MOODS).every((p) => p.guitarNote / (p.beatRateHz * p.guitarRateMul) >= 0.04),
      '21.11b нота риффа читаема: длина ≥ 40 мс при темпе покоя (факс ревью 382: rateMul 2 при 4 фазах давал 1/32 и ноты 20–30 мс — decision оркестратора rateMul 1, ратифицирует владелец)');
    const riffSigs = Object.values(m.MOODS).map((p) => `${p.id}:${p.guitarRateMul}:${p.guitarRiff.join('.')}@${p.guitarNote}`);
    check(new Set(riffSigs).size === Object.keys(m.MOODS).length,
      '21.12 риффы per-Рейд различимы: у пресетов разные фазы/шаг/длина нот риффа (галоп/синкопа/чаг/слоуди)');
  }

  // ── 22. Пресет в граф: сборка получает частоты своего настроения ───────────
  {
    const defaults = new m.RaidAmbient();
    const envD = mkEnv();
    defaults.start(envD, envD.dest);
    const defaultHz = envD.ctx.filters.map((f) => f.frequency.value);
    const okDefault = defaultHz.includes(m.MOODS[m.DEFAULT_MOOD_ID].droneHz);
    defaults.dispose();
    console.log(`\n[22] пресет в граф: без setRaid — «${String(m.DEFAULT_MOOD_ID)}» (${okDefault ? 'ок' : 'ПРОМАХ'}), по Рейдам — ниже`);
    check(okDefault, `22.1 сборка без setRaid живёт на DEFAULT_MOOD_ID (${String(m.DEFAULT_MOOD_ID)})`);
    for (const preset of Object.values(m.MOODS)) {
      const env = mkEnv();
      const amb = new m.RaidAmbient();
      amb.setRaid(preset.id);
      amb.start(env, env.dest);
      const hz = env.ctx.filters.map((f) => f.frequency.value);
      const hasVal = (list, v) => list.some((x) => Math.abs(x - v) < 1e-9);
      const ok = hz.includes(preset.droneHz) && hz.includes(preset.airHz) &&
        hz.includes(preset.bassLpHz) && hz.includes(m.BEAT.clickLpHz);
      // Reopen 380 по ревью (HIGH-1/2): огибающие — ПЕРИОДИЧЕСКИЕ волны (ОДПФ
      // кривой), не WaveShaper поверх встроенной пилы: форма и фаза спеки
      // детерминированы в браузере. Фаза проверяется реконструкцией ряда
      // x(φ) = Σ real[k]·cos(2πkφ) + imag[k]·sin(2πkφ) в контрольных фазах.
      const recon = (w, phi) => {
        let acc = 0;
        for (let k = 0; k < w.real.length; k++) {
          acc += w.real[k] * Math.cos(2 * Math.PI * k * phi) + w.imag[k] * Math.sin(2 * Math.PI * k * phi);
        }
        return acc;
      };
      const envOscs = env.ctx.sources.filter((s) => s.periodicWave !== null);
      const kickOsc = env.ctx.sources.some((s) => s.kind === 'osc' && s.wave === 'sine' && s.periodicWave === null &&
        Math.abs(s.frequency.value - preset.kickHz) < 1e-9);
      const bassOsc = env.ctx.sources.some((s) => s.kind === 'osc' && s.wave === preset.bassWave && s.periodicWave === null &&
        Math.abs(s.frequency.value - preset.bassHz) < 1e-9);
      const kickEnvW = envOscs.find((s) => Math.abs(s.frequency.value - preset.beatRateHz) < 1e-9 &&
        recon(s.periodicWave, 0.002) > preset.kickGain * 0.3);
      const kickDropW = envOscs.find((s) => Math.abs(s.frequency.value - preset.beatRateHz) < 1e-9 &&
        recon(s.periodicWave, 0.05) > 0.5 && recon(s.periodicWave, 0.5) < 0.05);
      const clickW = envOscs.find((s) => Math.abs(s.frequency.value - preset.beatRateHz) < 1e-9 &&
        recon(s.periodicWave, 0.008) > preset.clickGain * 0.15 && recon(s.periodicWave, 0.05) < preset.clickGain * 0.05);
      // РОК-ревизия 382: на темпе баса теперь ДВЕ волны — огибающая грува и
      // октавный ход; различаем по форме (ход: 0 до середины ноты, 1 на её
      // второй половине, 0 в паузе). Волны гитары опознаются отдельно (рифф
      // на темпе ×guitarRateMul, амплитуда запечена единицей — уровень ведёт
      // трим накала боя).
      const bassRate = preset.beatRateHz * preset.bassRateMul;
      const hitAt = preset.bassOffbeat ? 0.5 : 0;
      const duty = preset.bassDuty;
      const taken = [kickEnvW, kickDropW, clickW].filter((w) => w !== undefined);
      const bassW = envOscs.find((s) => Math.abs(s.frequency.value - bassRate) < 1e-9 && !taken.includes(s) &&
        recon(s.periodicWave, hitAt + duty * 0.1) > preset.bassGain * 0.3 &&
        recon(s.periodicWave, hitAt + duty + 0.06) < preset.bassGain * 0.05);
      const bassOk = bassW !== undefined &&
        (preset.bassOffbeat
          ? recon(bassW.periodicWave, 0.1) < preset.bassGain * 0.05 && recon(bassW.periodicWave, 0.55) > preset.bassGain * 0.3
          : recon(bassW.periodicWave, 0.1) > preset.bassGain * 0.3 && recon(bassW.periodicWave, 0.7) < preset.bassGain * 0.05);
      const octW = envOscs.find((s) => s !== bassW && !taken.includes(s) &&
        Math.abs(s.frequency.value - bassRate) < 1e-9 &&
        recon(s.periodicWave, hitAt + duty * 0.1) < 0.3 &&
        recon(s.periodicWave, hitAt + duty * 0.75) > 0.5 &&
        recon(s.periodicWave, hitAt + duty + 0.06) < 0.3);
      const riffRate = preset.beatRateHz * preset.guitarRateMul;
      const riffW = envOscs.find((s) => !taken.includes(s) && s !== bassW && s !== octW &&
        Math.abs(s.frequency.value - riffRate) < 1e-9 &&
        recon(s.periodicWave, preset.guitarRiff[0] + preset.guitarNote * 0.3) > 0.3 &&
        recon(s.periodicWave, preset.guitarRiff[0] + preset.guitarNote + 0.04) < 0.05);
      // Пауэр-аккорд: три sawtooth-струны (root, квинта, октава) на одной
      // сатурации; bassOsc — тоже saw, но на своём тоне (частоты не совпадают).
      const strings = [1, 1.5, 2].filter((mul) => env.ctx.sources.some((s) => s.kind === 'osc' && s.wave === 'sawtooth' &&
        s.periodicWave === null && Math.abs(s.frequency.value - preset.guitarHz * mul) < 1e-9)).length;
      const curves = env.ctx.shapers.map((s) => s.curve);
      const satOk = env.ctx.shapers.length === 3 && curves.every((c) => c !== null && c !== undefined &&
        c.length === m.BEAT.shaperPoints && c[0] === -1 && c[c.length - 1] === 1 &&
        Math.abs(c[(c.length - 1) / 2] ?? 1) < 1e-9);
      const bands = env.ctx.filters.filter((f) => f.type === 'bandpass').map((f) => f.frequency.value);
      const guitarBand = bands.find((f) => Math.abs(f - preset.guitarBandHz) < 1e-9);
      const postelMax = Math.max(...bands.filter((f) => f !== guitarBand));
      const loops = env.ctx.sources.filter((s) => s.loop === true).length;
      console.log(`    ${preset.id} (${preset.title}): темп ${(preset.beatRateHz * 60).toFixed(0)} BPM, кик ${preset.kickHz} Гц/${preset.kickGain}, бас ${preset.bassWave} ${preset.bassHz} Гц/${preset.bassGain} (duty ${duty}, ${preset.bassRateMul === 1 ? 'слабая доля' : '1 и 3'}), клик ${preset.clickHz} Гц/${preset.clickGain}, гитара ${preset.guitarHz} Гц band ${preset.guitarBandHz} (рифф [${preset.guitarRiff.join(', ')}] ×${preset.guitarRateMul}) — ${ok && kickOsc && bassOsc && kickEnvW && kickDropW && clickW && bassOk && octW && riffW && strings === 3 && satOk ? 'ок' : 'ПРОМАХ'}, лупов ${loops}, bandpass ≤ ${postelMax.toFixed(0)} Гц`);
      check(ok, `22.2 ${preset.id}: фильтры слоёв собраны по пресету (дрон/поверхность/бас/клик/гитара)`);
      check(kickOsc && bassOsc && envOscs.length === 6 && strings === 3,
        `22.4 ${preset.id}: секция по источникам — кик sine @${preset.kickHz} Гц, бас ${preset.bassWave} @${preset.bassHz} Гц, пауэр-аккорд из 3 saw @${preset.guitarHz} Гц, 6 периодических волн (кик-огибающая, дроп, грув баса, октавный ход, клик, рифф гитары)`);
      check(kickEnvW !== undefined && kickDropW !== undefined && clickW !== undefined && bassOk && octW !== undefined && riffW !== undefined,
        `22.5 ${preset.id}: фаза периодических волн по реконструкции ряда — кик (атака на φ=0, тишина после спада), дроп 1 → 0, клик < 15 мс, бас на своей фазе (φ=0 «1 и 3» / φ=0.5 слабая доля), октавный ход во второй половине ноты баса, рифф гитары на своих фазах`);
      check(guitarBand !== undefined && guitarBand >= 800 && guitarBand <= 2500 && postelMax <= 1500,
        `22.6 нет щётки и рок-середина на месте: bandpass-центры постели ≤ 1500 Гц (тик-луп удалён, reopen 380), гитарный bandpass 800–2500 Гц (382)`, `${postelMax.toFixed(0)} Гц`);
      check(satOk,
        `22.7 сатурация на партиях (РОК-ревизия 382): 3 WaveShaper (кик, бас, гитара), кривая tanh нормирована (−1..1, ноль в центре) — драйв без прибавки пиков`, String(env.ctx.shapers.length));
      check(loops === 4, `22.3 ${preset.id}: четыре шумовых лупа — дрон, поверхность, шорох зоны, тьма Пелены («тик»-щётка удалена, reopen 380)`, String(loops));
      amb.dispose();
    }
  }

  // ── 23. Кроссфейд: переходы слоёв меняют таргеты, не рестартуют источники ──
  {
    const env = mkEnv();
    const amb = new m.RaidAmbient();
    amb.start(env, env.dest);
    const tracker = tgtTracker(env.ctx);
    // все переходы одного Рейда подряд: этап, глубина логова, накал, Пелена
    amb.setStage('evacuate');
    amb.setZone(2);
    amb.setCombat(1);
    amb.setDegradation(1);
    const vals = tracker.values();
    const mood = moodSources(env.ctx);
    console.log(`\n[23] кроссфейд: записей 'tgt' ${vals.length}, источников слоёв — ${moodDetail(mood)}`);
    check(hasVal(vals, m.STAGE_TRIM.evacuate.gainMul), '23.1 этап evacuate: громкость слоя Рейда ×0.7 (кроссфейд, не рестарт)');
    check(hasVal(vals, (m.DEPTH_SETUP[2] ?? m.DEPTH_OUTSIDE).subHz), '23.3 логово: дно слоя «Зона» ушло в 41 Гц');
    check(hasVal(vals, m.COMBAT.hz * 1.25), '23.4 накал 1: частота тревоги ×1.25');
    // Ритм-секция (reopen 380): накал боя ведёт темп (3 периодических
    // осциллятора на сетке Рейда + огибающая баса с шагом ×bassRateMul) и
    // громкость (общий beatTrim; громкости запечены в спектрах периодических
    // волн). Ревью reopen: потеря ускорения одного осциллятора ловится числом
    // вхождений (≥3 на сетку Рейда).
    const preset0 = m.MOODS[m.DEFAULT_MOOD_ID];
    const countVal = (list, v) => list.filter((x) => Math.abs(x - v) < 1e-9).length;
    const tempoVal = preset0.beatRateHz * (1 + m.BEAT.combatTempo);
    const bassTempoVal = preset0.beatRateHz * preset0.bassRateMul * (1 + m.BEAT.combatTempo);
    check(countVal(vals, tempoVal) >= 3 && countVal(vals, bassTempoVal) >= 2,
      '23.11 бит ускоряется в бою: накал 1 разгоняет 3 осциллятора на сетке Рейда (кик-огибающая, дроп, клик) и две волны на темпе баса (грув + октавный ход) ×1.5 (кроссфейд частот)');
    check(hasVal(vals, 1 + m.BEAT.combatGain),
      '23.12 бит громче в бою: beatTrim поднимает кик/бас/клик на BEAT.combatGain (громкости — в спектрах волн)');
    // РОК-ревизия 382: гитара входит боем кроссфейдом трима, рифф — темпом.
    const guitarTempoVal = preset0.beatRateHz * preset0.guitarRateMul * (1 + m.BEAT.combatTempo);
    check(hasVal(vals, preset0.guitarGain),
      `23.12b гитара входит боем: накал 1 кроссфейдит трим слоя «Гитара» на guitarGain пресета (${preset0.guitarGain}), без рестарта`);
    check(hasVal(vals, guitarTempoVal),
      '23.12c рифф гитары ускоряется боем: частота рифф-огибающей ×(1 + combatTempo) (кроссфейд, без рестарта)');
    check(hasVal(vals, (m.PELENA.baseGain + m.PELENA.spanGain) * m.STAGE_TRIM.evacuate.pelenaMul),
      '23.5 Пелена в полный рост на эвакуации: (0.05+0.06) × 0.4');
    check(moodOk(mood), '23.6 переходы слоёв не рестартуют источники: 23, один старт, ни stop() ни disconnect()', moodDetail(mood));
    // гейты: те же значения — ноль записей
    const tracker2 = tgtTracker(env.ctx);
    amb.setStage('evacuate');
    amb.setZone(2);
    amb.setCombat(1);
    amb.setDegradation(1);
    check(tracker2.quiet(), '23.7 повторные те же значения — ноль записей параметров (перф-гейт сеттеров)');
    amb.dispose();
    const stopped = moodSources(env.ctx);
    check(stopped.length === 0, '23.8 dispose: каждый источник слоёв получил stop() и вышел из набора живых');
    // в юнит-сцене других источников нет: все 23 погашены по разу, все 8
    // фильтров и 3 сатурации разомкнуты из цепи (382); огибающие — на
    // PeriodicWave, WaveShaper только на партиях (ревью reopen + 382)
    check(env.ctx.sources.length === MOOD_SOURCE_COUNT &&
      env.ctx.sources.every((s) => s.stops.length === 1 && s.disconnected >= 1),
      '23.9 dispose гасит каждый источник слоёв ровно один раз и размыкает его из цепи');
    check(env.ctx.filters.length === MOOD_FILTER_COUNT &&
      env.ctx.filters.every((f) => f.disconnected >= 1),
      `23.10 dispose размыкает все ${MOOD_FILTER_COUNT} фильтров слоёв (дрон, поверхность, бас, клик, шорох зоны, тьма, тревога, гитарный bandpass)`);
    // РОК-ревизия 382 (обновление ревью-замечания «шейперов в графе нет»):
    // сатурация теперь ЕСТЬ — WaveShaper на партиях кик/бас/гитара; пин держит
    // их число и полный dispose (размыкание из цепи).
    check(env.ctx.shapers.length === MOOD_SHAPER_COUNT &&
      env.ctx.shapers.every((s) => s.curve !== null && s.disconnected >= 1),
      `23.10b dispose размыкает все ${MOOD_SHAPER_COUNT} сатурации партий (кик, бас, гитара) — кривые на месте, висящих узлов нет`);
  }
}

// ── 24. Микс-дисциплина на ДСП-эмуляторе спеки (РОК-ревизия 382) ────────────
// recording-mock пины выше проверяют ГРАФ (узлы, фазы, кроссфейды) — уровни
// он не считает. Эмулятор (tests/audio/audio-emulator.mjs) рендерит
// production-граф по отсчётам: пин пика «< −2 дБFS при громкости 0.8» и пин
// полосы шага живут здесь, а расширенные числа (RMS, доли мощностей, спектр)
// — в пробнике tmp/audio-382/probe.mjs (тот же сценарий — числа сходятся).
{
  const SR = 48000;
  const DUR = 10;
  const SKIP = 2.5;
  const dbfs = (v) => 20 * Math.log10(Math.max(v, 1e-9));

  /** Worst-case Рейда: логово (глубина 2), Пелена в полный рост; бой — накал 1. */
  const renderCase = (id, fight) => {
    const ctx = new EmuCtx(SR);
    const vol = ctx.createGain();
    vol.gain.value = 1.0; // худший ползунок; при 0.8 (умолчание) пик ×0.8
    vol.connect(ctx.destination);
    const amb = new m.RaidAmbient();
    amb.setRaid(id);
    amb.start({ ctx, dest: vol, noise: m.createNoiseBuffer(ctx, 2), voices: new m.VoiceBudget(24) }, vol);
    amb.setActive(true);
    amb.setStage('hunt');
    amb.setZone(2);
    amb.setDegradation(1);
    amb.setCombat(fight ? 1 : 0);
    const data = ctx.render(DUR);
    let peak = 0;
    for (let i = Math.floor(SKIP * SR); i < data.length; i++) {
      const a = Math.abs(data[i] ?? 0);
      if (a > peak) peak = a;
    }
    return peak;
  };

  /** Пик в полосе 100–300 Гц через bandpass в графе (peak gain = Q, как в спеке). */
  const bandPeak = (source) => {
    const ctx = new EmuCtx(SR);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 180;
    bp.Q.value = 0.9;
    bp.connect(ctx.destination);
    source(ctx, bp);
    const data = ctx.render(1.5);
    let peak = 0;
    for (const x of data) {
      const a = Math.abs(x ?? 0);
      if (a > peak) peak = a;
    }
    return peak;
  };

  let worstCalm = -Infinity;
  let worstFight = -Infinity;
  for (const id of Object.keys(m.MOODS)) {
    worstCalm = Math.max(worstCalm, renderCase(id, false));
    worstFight = Math.max(worstFight, renderCase(id, true));
  }
  const worst80 = Math.max(worstCalm, worstFight) * 0.8;
  console.log(`\n[24] микс-дисциплина на эмуляторе: худший пик покой ${dbfs(worstCalm).toFixed(1)} дБFS, бой ${dbfs(worstFight).toFixed(1)} дБFS (гейн 1.0); при 0.8 — ${dbfs(worst80).toFixed(1)} дБFS`);
  check(dbfs(worst80) < -2,
    `24.1 пин «пик < −2 дБFS при громкости 0.8»: худший случай 6 пресетов × покой/бой (логово, Пелена в полный рост) — ${dbfs(worst80).toFixed(1)} дБFS; предохранитель на дефолте не срабатывает (замер — tmp/audio-382/probe.mjs, тот же сценарий)`);

  // Факс 4: сатурация кика заняла полосу шага — пин-регрессия + честная пометка.
  const kickBand = bandPeak((ctx, dest) => {
    const vol = ctx.createGain();
    vol.gain.value = 1.0;
    vol.connect(dest);
    const amb = new m.RaidAmbient();
    amb.setRaid('krakow');
    amb.start({ ctx, dest: vol, noise: m.createNoiseBuffer(ctx, 2), voices: new m.VoiceBudget(24) }, vol);
    amb.setActive(true);
    amb.setStage('hunt');
    amb.setZone(-1);
    amb.setDegradation(0);
    amb.setCombat(1);
  });
  const stepBand = bandPeak((ctx, dest) => {
    m.renderSpec({ ctx, dest, noise: m.createNoiseBuffer(ctx, 2), voices: new m.VoiceBudget(24) }, m.STEP, m.NEUTRAL);
  });
  console.log(`[24] полоса шага 100–300 Гц: кик-соло ${dbfs(kickBand).toFixed(1)} дБFS, шаг ${dbfs(stepBand).toFixed(1)} дБFS`);
  check(dbfs(kickBand) <= -6 && dbfs(stepBand) <= -17,
    `24.2 пин полосы шага: сатурация кика не лезет в полосу шага 100–300 Гц дальше замеренной (кик ≤ −6 дБFS — сейчас ${dbfs(kickBand).toFixed(1)}). Шаг в этой полосе тише кика (сейчас ${dbfs(stepBand).toFixed(1)}) — РИСК МАСКИРОВКИ шага на совпадении долей: пункт плейтеста владельца; регрессия кика выше −6 дБFS — режь BEAT.kickDrive`);

  // Факс ревью волны B (NIT 21.7 → честный критерий): громкость партий — НЕ
  // номиналы констант, а отношения пиков соло-партий: «ток» (кик-клик,
  // среднечастотный щелчок вместе с киком — словарь 380-ревизии) ≥ 0.55 и
  // «тик» (гитара-рифф — периодическая партия поверх сетки тука) ≥ 0.6
  // громкости тука (кика) в КАЖДОМ пресете. Пик — соло-рендер партии на
  // эмуляторе спеки: прочие партии заглушены, постель жива (условия микса, как
  // в beat-замере measureBeatLayout); детерминировано (EmuCtx — тот же шум на
  // каждом прогоне). Фактика замера: клик/кик 0.55–0.69, гитара/кик 0.64–0.88.
  // Пороги держат балансовые правки: пин упадёт — перемер (art v1.5.27 §2.6 —
  // правило долей закрепляется, не пересматривается молча).
  const soloPeak = (id, mute) => {
    const orig = { ...m.MOODS[id] };
    m.MOODS[id] = { ...orig, ...mute };
    try {
      const ctx = new EmuCtx(SR);
      const vol = ctx.createGain();
      vol.gain.value = 1.0;
      vol.connect(ctx.destination);
      const amb = new m.RaidAmbient();
      amb.setRaid(id);
      amb.start({ ctx, dest: vol, noise: m.createNoiseBuffer(ctx, 2), voices: new m.VoiceBudget(24) }, vol);
      amb.setActive(true);
      amb.setStage('hunt');
      amb.setZone(-1);
      amb.setDegradation(0);
      amb.setCombat(1);
      const data = ctx.render(DUR);
      let peak = 0;
      for (let i = Math.floor(SKIP * SR); i < data.length; i++) {
        const a = Math.abs(data[i] ?? 0);
        if (a > peak) peak = a;
      }
      return peak;
    } finally {
      m.MOODS[id] = orig;
    }
  };
  const span = (a) => `${Math.min(...a).toFixed(2)}–${Math.max(...a).toFixed(2)}`;
  const clickRatios = [];
  const guitarRatios = [];
  for (const id of Object.keys(m.MOODS)) {
    const kick = soloPeak(id, { bassGain: 0, clickGain: 0, guitarGain: 0, guitarIdle: 0 });
    clickRatios.push(soloPeak(id, { kickGain: 0, bassGain: 0, guitarGain: 0, guitarIdle: 0 }) / kick);
    guitarRatios.push(soloPeak(id, { kickGain: 0, bassGain: 0, clickGain: 0 }) / kick);
  }
  check(Math.min(...clickRatios) >= 0.55 && Math.min(...guitarRatios) >= 0.6,
    `24.3 «ток ≥ 0.55 и тик ≥ 0.6 громкости тука» (замер пиков соло-партий на эмуляторе, постель жива): клик/кик ${span(clickRatios)}, гитара/кик ${span(guitarRatios)} по ${clickRatios.length} пресетам`);
}

finish();
