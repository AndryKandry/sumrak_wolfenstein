// Регрессия SUMWOLF-93. Проба «курок удержан»: любой ствол стреляет под зажатым
// курком темпом WEAPONS.cooldownTicks — фронт курка даёт первый выстрел, дальше
// тик, а не ввод, задаёт темп («Судья» — 2,5/с; раньше нужно было ≥ 2,5 нажатий/с).
//
// Формат — как у tests/sim/ai/probes/*.mjs: экспорт runTriggerHoldProbe(R, L, m);
// запуск — tmp/simdev-47/run-47.mjs probe=93. Перенос в tests — за test-devops.
const TICK = 1 / 60;

export function runTriggerHoldProbe(R, L, m) {
  const { S, state, stepSim, ofKind, kill, arenaOf, REID } = L;
  const { WEAPONS, CLASS_LOADOUT, AMMO } = S;
  R.section('Регрессия оружия: курок удержан — ствол стреляет темпом cooldownTicks (SUMWOLF-93)');

  /** Тихая арена: оперативник один, выстрелы в пустоту; тики выстрелов — по событиям playerShot. */
  const quiet = (classId = '') => {
    const { s } = arenaOf(12, 7, [], [], 1, 3, REID, classId, { x: 10.5, y: 5.5 });
    return s;
  };
  /** Прогнать сценарий курка; вернуть тики выстрелов (номер тика, на котором сделан выстрел). */
  const fireTicks = (s, ticks, heldAt) => {
    const seen = new Set();
    const shots = [];
    const { snapshotOf } = m.state;
    for (let t = 0; t < ticks; t++) {
      stepSim(s, heldAt(t) ? [{ kind: 'trigger', held: true }] : [{ kind: 'trigger', held: false }]);
      for (const ev of snapshotOf(s).events) {
        if (ev.kind !== 'playerShot' || seen.has(ev.seq)) continue;
        seen.add(ev.seq);
        shots.push(ev.tick - 1); // событие несёт тик + 1 (контракт SimEvent): выстрел — на тике раньше
      }
    }
    return shots;
  };
  const spacing = (ticks) => ticks.slice(1).map((t, i) => t - ticks[i]);
  const judge = WEAPONS.judge;
  const hz = (cd) => (60 / cd).toFixed(2).replace(/\.?0+$/, '');

  // ── 1. «Судья» под удержанием: темп = cooldownTicks, первый выстрел на фронте ──
  {
    const s = quiet();
    const start = 137; // произвольный тик нажатия
    const shots = fireTicks(s, start + 60 * 4, (t) => t >= start);
    const first = shots[0];
    const gaps = spacing(shots);
    const burst = gaps.filter((g) => g === judge.cooldownTicks).length;
    R.ok(`«Судья», курок зажат на тике ${start}: первый выстрел на тике ${first} (фронт курка)`, first === start, `${first}`);
    R.ok(`…далее темп ровно ${judge.cooldownTicks} тиков (${hz(judge.cooldownTicks)}/с) в пределах обоймы: ${gaps.filter((_, i) => i < judge.magazine - 1).join(', ')} (до правки — один выстрел на всё удержание)`,
      shots.length > 1 && gaps.slice(0, judge.magazine - 1).every((g) => g === judge.cooldownTicks) && shots.length >= judge.magazine, `выстрелов ${shots.length}`);
    R.ok(`автоперезарядка под удержанием: после ${judge.magazine} выстрелов пауза ≥ reloadTicks (${judge.reloadTicks}), затем огонь продолжается`, shots.length > judge.magazine && gaps.slice(judge.magazine - 1).some((g) => g >= judge.reloadTicks) && burst >= judge.magazine, `пауза ${gaps[judge.magazine - 1]}`);
  }

  // ── 2. Темп задаёт тик, а не ввод: нажатия 2,5 Гц и «каждый тик» дают те же тики выстрелов ──
  {
    const held = quiet();
    const tap = quiet();
    const tapFast = quiet();
    const heldShots = fireTicks(held, 60 * 3, () => true);
    const tapShots = fireTicks(tap, 60 * 3, (t) => t % judge.cooldownTicks === 0);
    const fastShots = fireTicks(tapFast, 60 * 3, (t) => t % 2 === 0);
    R.ok('курок каждый тик (быстрее кликать некуда) — те же тики выстрелов, что у удержания', JSON.stringify(fastShots) === JSON.stringify(heldShots), `${fastShots.length} против ${heldShots.length}`);
    const sameBurst = tapShots.slice(0, judge.magazine).every((t, i) => t === heldShots[i]);
    R.ok(`нажатия ровно 2,5 Гц (раз в ${judge.cooldownTicks} тика) — та же первая обойма по тем же тикам`, sameBurst && tapShots.length >= judge.magazine, `${tapShots.slice(0, judge.magazine).join(', ')}`);
    R.ok(`быстрее темпа не бывает: ни один интервал не меньше ${judge.cooldownTicks} тиков`, spacing(fastShots).every((g) => g >= judge.cooldownTicks), '');
  }

  // ── 3. Отпускание останавливает: после held:false выстрелов нет ──
  {
    const s = quiet();
    const shots = fireTicks(s, 60 * 2, (t) => t < 100);
    const last = shots[shots.length - 1];
    R.ok(`отпущен на тике 100 — последний выстрел не позже 100 (перезарядки под отпущенным курком огонь не продолжает)`, last <= 100 && shots.length >= 3, `последний ${last}, всего ${shots.length}`);
  }

  // ── 4. Клинок под удержанием: взмах темпом cooldownTicks ──
  for (const [classId, id] of [['', 'knife'], ['warrior', 'phase-sword']]) {
    const w = WEAPONS[id];
    const s = quiet(classId);
    stepSim(s, [{ kind: 'select', slot: 1 }]);
    const shots = fireTicks(s, 60 * 2, () => true);
    const gaps = spacing(shots);
    R.ok(`«${id === 'knife' ? 'Кинжал' : 'Фазовый меч'}» под удержанием: ${shots.length} взмах(ов) за 2 с, темп ${w.cooldownTicks} тиков (${hz(w.cooldownTicks)}/с)`, shots.length >= Math.floor((120 - 9) / w.cooldownTicks) && gaps.every((g) => g === w.cooldownTicks), gaps.join(', '));
  }

  // ── 5. Автоматы не изменились: «Шквал» — каждый cooldownTicks-й тик ──
  {
    const w = WEAPONS.shkval;
    const s = quiet('scout'); // «Шквал» — в экипировке Разведчика и Инженера (слот 3)
    const shkvalSlot = w.slot;
    stepSim(s, [{ kind: 'select', slot: shkvalSlot }]);
    for (let i = 0; i < 60; i++) stepSim(s, [{ kind: 'trigger', held: false }]);
    const shots = fireTicks(s, 60, () => true);
    const gaps = spacing(shots);
    R.ok(`«Шквал» (автомат, [К] automatic = true) под удержанием: первый выстрел сразу, далее каждые ${w.cooldownTicks} тиков`, shots.length >= Math.floor(60 / w.cooldownTicks) - 1 && gaps.every((g) => g === w.cooldownTicks), `${shots.length} выстрелов, интервалы ${[...new Set(gaps)].join('/')}`);
  }

  // ── 6. Флаг [К] WEAPONS.*.automatic sim не читает: полуавтомат стреляет как автомат ──
  {
    const flag = WEAPONS.judge.automatic;
    R.ok(`[К] WEAPONS.judge.automatic = ${flag} (полуавтомат по данным) — а под курком стреляет темпом ${hz(judge.cooldownTicks)}/с`, flag === false, 'решение [К] за game-designer (спека §4.2, §10.4)');
    const order = ['judge', 'shkval'].map((id) => WEAPONS[id].automatic);
    R.ok('значения флага в данных не менялись: Судья false, Шквал true', order[0] === false && order[1] === true, order.join('/'));
  }

  // ── 7. Детерминизм ──
  {
    const run = () => {
      const s = quiet('assault');
      const shots = fireTicks(s, 60 * 5, (t) => t % 97 < 70);
      return JSON.stringify(shots) + JSON.stringify([s.player.x, s.player.y, s.tick, s.player.arsenal.weapons.map((w) => [w.weaponId, w.ammo, w.cooldownUntil])]);
    };
    R.ok('детерминизм: два прогона удержания дают те же тики выстрелов и состояние Арсенала', run() === run(), '');
  }
}
