/**
 * Смоук баланса [К] (SUMWOLF-11): сверяет docs/balance-slice-v1.md §8 с
 * src/sim/data/stats.ts и картой Рейда (src/sim/data/raid-map.ts) — константы,
 * а не поведение: сим-логика здесь не запускается, поэтому модуль не зависит
 * от браузера и DOM. Запуск: `npm run test:balance` (exit 1, если есть FAIL).
 *
 * Модели (попадание, урон, TTK, DPS, тепло «Персея», маршруты BFS) пересчитаны
 * здесь независимо от sim — как в tests/render/*-smoke.mjs ожидаемые пиксели:
 * сбой значит «константа разошлась с каноном [К]», а не «сим врёт».
 *
 * Проверка Т-0 держит единственный инвариант, связывающий два источника
 * частоты: TICK_HZ (src/sim/tick.ts) === TICKS_PER_SEC (src/sim/data/stats.ts).
 * Всего проверок 70: блоки §8 [К]-спеки (ID/Т/И/О/П/В/Э; О-19b — SUMWOLF-194),
 * карта R1 (R1-1..R1-8b: §7Б и R1-ПР SUMWOLF-302) и Т-0.
 *
 * О-19b (SUMWOLF-180/194, спека §4.7): перезарядка стартует выстрелом,
 * опустошившим обойму, тем же тиком — интервал между обоймами = max(cd, reload).
 * Модели ttk()/sustained()/heatSim()/autoFire() считают по этому правилу;
 * поведенческая проверка (сим) — tests/sim/ai/blocks/auto-reload.mjs.
 */
import { readFileSync } from 'node:fs';
import { TICKS_PER_SEC, TIMER, PLAYER, COMBAT, AMMO, WEAPONS, PERSEUS, PERSEUS_SCHEMES, CLASSES, CLASS_LOADOUT,
  SHIELD_OF_POWER, ADRENALINE, ENGINEER_DEVICE, AURA, INJECTORS, SCOUT, ENEMIES, PUPPETEER, PUPPET_WAVES,
  PUPPET_INSURANCE_COUNT, PICKUPS, RAID_PLAN, RAID_SECRETS, SCALE, ENEMY_FIRE, ENEMY_BODY_RADIUS } from '../../src/sim/data/stats.ts';
import { TICK_HZ } from '../../src/sim/tick.ts';
import { perseusFailTicks } from './ai/tools.mjs';

let fails = 0, oks = 0;
const ok = (id, cond, text) => { if (cond) oks++; else fails++; console.log(`${cond ? '  ok  ' : ' FAIL '} ${id}: ${text}`); };
const sec = (t) => t / TICKS_PER_SEC;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const rad = Math.PI / 180;

// ── модель попадания (спека §3.3): угол отклонения равномерен в ±σ; попадание, если |θ| ≤ asin(r/d)
const hitP = (r, d, sigma) => (d <= r ? 1 : Math.min(1, Math.asin(Math.min(1, r / d)) / (sigma * rad)));
// урон с учётом брони и пробития (спека §3.3)
const eff = (dmg, pierce, armor) => Math.max(COMBAT.minDamage, dmg - Math.max(0, armor - pierce));

// О-19b: выстрел, опустошивший обойму, начинает перезарядку тем же тиком, поэтому
// интервал между обоймами = max(cooldownTicks, reloadTicks): перезарядка идёт
// параллельно кулдауну (спека §4.7). Было cd + reload — старт первой попыткой огня
// после кулдауна.
const betweenMags = (w) => Math.max(w.cooldownTicks, w.reloadTicks);
function ttk(w, e) { // все попадания; выстрелы в t = 0, cd, 2cd…; перезарядка после каждой обоймы
  const per = eff(w.damage, w.piercing, e.armor) * w.pellets;
  const n = Math.ceil(e.hp / per);
  let t = 0;
  for (let i = 2; i <= n; i++) { if ((i - 1) % w.magazine === 0) t += betweenMags(w); else t += w.cooldownTicks; }
  return { n, t };
}
function sustained(w, seconds) { // одиночная цель, все попадания
  let shots = 0, t = 0, m = w.magazine;
  const end = seconds * TICKS_PER_SEC;
  while (t < end) { shots++; m--; t += m === 0 ? betweenMags(w) : w.cooldownTicks; if (m === 0) m = w.magazine; }
  return shots * w.damage * w.pellets / seconds;
}

console.log('\n== Идентификаторы (контракт для content) ==');
const ascii = (t) => [...t].every((ch) => ch.charCodeAt(0) < 128);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
ok('ID-1', same(Object.keys(WEAPONS), ['knife', 'phase-sword', 'judge', 'shkval', 'marseleza', 'persival', 'rukh', 'suleiman']) && Object.keys(WEAPONS).every(ascii), `стволы: ${Object.keys(WEAPONS).join(', ')}`);
ok('ID-2', same(Object.keys(CLASSES), ['warrior', 'assault', 'scout', 'engineer', 'operator', 'templar', 'medic']) && same(Object.keys(PERSEUS_SCHEMES), ['stream', 'arc', 'bolt', 'ball']) && Object.keys(CLASSES).every(ascii) && Object.keys(PERSEUS_SCHEMES).every(ascii), `классы: ${Object.keys(CLASSES).join(', ')}; Схемы: ${Object.keys(PERSEUS_SCHEMES).join(', ')}`);
const design = readFileSync(new URL('../../docs/design/DESIGN.md', import.meta.url), 'utf8');
const iconClasses = [...new Set([...design.matchAll(/icon:class:([a-z]+)/g)].map((m) => m[1]))].sort();
const iconSchemes = [...new Set([...design.matchAll(/icon:scheme:([a-z]+)/g)].map((m) => m[1]))].sort();
ok('ID-3', same(Object.keys(CLASSES).slice().sort(), iconClasses) && same(Object.keys(PERSEUS_SCHEMES).slice().sort(), iconSchemes), `ключи классов и Схем = canonical-ключам глифов DESIGN.md §4.11 (${iconClasses.join(', ')}; ${iconSchemes.join(', ')})`);
const raidSrc = readFileSync(new URL('../../src/sim/data/raid-map.ts', import.meta.url), 'utf8');
// SUMWOLF-302: множество видов задаёт EnemyKind (types.ts); ENEMIES держит
// баланс каждого; карты рейдов используют подмножество (raid-1 — без preacher,
// его bringит content R1). Формула «враги = EntityKind, спавны — из ENEMIES».
// SUMWOLF-341: id видов бывают с дефисом ('highlander-gunner', 'skarlo-king') —
// класс [a-z-]; прежний [a-z] такие литералы пропускал бы и ID-4 падал. Само
// объединение с 341 многострочное (одно имя в строке) — после «=» идёт перевод
// строки, поэтому \s* перед телом.
const typesSrc = readFileSync(new URL('../../src/sim/types.ts', import.meta.url), 'utf8');
const krakowSrc = readFileSync(new URL('../../src/sim/data/krakow-map.ts', import.meta.url), 'utf8');
const enemyKinds = [...typesSrc.matchAll(/export type EnemyKind =\s*([^;]+);/g)].flatMap((m) => [...m[1].matchAll(/'([a-z-]+)'/g)].map((q) => q[1])).sort();
const spawnedKinds = [...new Set([...raidSrc.matchAll(/kind: '([a-z-]+)'/g), ...krakowSrc.matchAll(/kind: '([a-z-]+)'/g)].map((m) => m[1]))].filter((k) => k !== 'item').sort();
ok('ID-4', same(Object.keys(ENEMIES).slice().sort(), enemyKinds) && spawnedKinds.every((k) => enemyKinds.includes(k)), `враги = EntityKind (${enemyKinds.join(', ')}); спавны обеих карт — из ENEMIES (${spawnedKinds.join(', ')})`);

console.log('\n== Т. Таймер необратимости ==');
ok('Т-0', TICK_HZ === TICKS_PER_SEC, `частота тиков едина: TICK_HZ (sim/tick.ts) = TICKS_PER_SEC (sim/data/stats.ts) = ${TICKS_PER_SEC} Гц`);
ok('Т-1', TIMER.totalTicks === 43200 && TIMER.totalMs === 720000, `43 200 тиков = 12:00, timerTotalMs = ${TIMER.totalMs} (снимок: ${Math.round((43200 - 0) * 1000 / 60)})`);
const parSum = RAID_PLAN.reduce((s, w) => s + w.parSec, 0);
ok('Т-2', TIMER.parTicks === 32400 && parSum * TICKS_PER_SEC === TIMER.parTicks && near(TIMER.parTicks / TIMER.totalTicks, 0.75), `пар ${(TIMER.parTicks / TICKS_PER_SEC).toFixed(0)} с = 75 %; сумма пар-времени крыльев ${parSum} с; запас до Деградации ${(sec(TIMER.parTicks - TIMER.degradeStartRemainTicks)).toFixed(0)} с`);
// ── маршрут по реальной карте (src/sim/data/raid-map.ts)
const src = readFileSync(new URL('../../src/sim/data/raid-map.ts', import.meta.url), 'utf8');
const ROWS = [...src.match(/const ROWS: readonly string\[\] = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
const W = ROWS[0].length, H = ROWS.length;
// Стены — по ЛЕГЕНДЕ карты, а не whitelist знаков: знак — стена, если id в
// LEGEND не ноль (SUMWOLF-103: новый знак декора S/s не должен молча считаться
// полом — это была утечка маршрута к боссу в обход замка). Ids стен — из
// texture-ids.ts; ноль — пусто ('.', 'd' и цифры ярусов).
const idsSrc = readFileSync(new URL('../../src/assets/texture-ids.ts', import.meta.url), 'utf8');
const wallId = (name) => {
  const m = idsSrc.match(new RegExp(`^export const ${name} = (\\d+)`, 'm'));
  if (m === null) throw new Error(`balance-smoke: в texture-ids.ts нет константы ${name} (легенда карт)`);
  return Number(m[1]);
};
const legendBody = src.match(/const LEGEND[^=]*= \{([\s\S]*?)\n\};/)[1];
const wallSigns = new Set(
  [...legendBody.matchAll(/(?:'([^'])'|([A-Za-z])):\s*([A-Za-z_][A-Za-z0-9_]*|\d+)/g)]
    .filter(([, q, b, value]) => (value !== '0') && wallId(value) !== 0)
    .map(([, q, b]) => (q !== undefined ? q : b)),
);
if (wallSigns.size === 0 || !wallSigns.has('#')) throw new Error('balance-smoke: легенда карт не распознана — стены BFS неверны');
const passable = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !wallSigns.has(ROWS[y][x]);
const DOORS = { '9,5': 0, '25,6': 0, '5,16': 0, '20,27': 0, '16,8': 1, '16,22': 2 };
function bfs(sx, sy, openTier) {
  const dist = new Int32Array(W * H).fill(-1); const q = [[sx, sy]]; dist[sy * W + sx] = 0;
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; const k = ny * W + nx;
      const tier = DOORS[`${nx},${ny}`] ?? 0;
      if (!passable(nx, ny) || dist[k] >= 0 || tier > openTier) continue;
      dist[k] = dist[y * W + x] + 1; q.push([nx, ny]);
    }
  }
  return dist;
}
const P = { spawn: [11, 3], evac: [12, 3], bDoor: [9, 5], r1: [4, 7], mkB: [3, 6], r3: [6, 12], amB: [4, 12], r2: [11, 9], p1: [12, 12], cross: [15, 15], d1: [16, 8], s1: [19, 4], mkW: [21, 4], sec2: [25, 4], s2: [26, 8], p2: [27, 12], s3: [21, 11], amW2: [22, 9], amW: [18, 12], d2: [16, 22], pu1: [20, 18], mkL: [27, 18], pu2: [26, 23], boss: [23, 25], pu3: [21, 25], sec1: [19, 27] };
const full = bfs(...P.spawn, 2);
const leg = (a, b) => bfs(a[0], a[1], 2)[b[1] * W + b[0]];
const route = ['spawn', 'bDoor', 'r1', 'mkB', 'r3', 'amB', 'r2', 'p1', 'cross', 'd1', 's1', 'mkW', 'sec2', 's2', 'p2', 's3', 'amW2', 'amW', 'cross', 'd2', 'pu1', 'mkL', 'pu2', 'boss', 'pu3', 'sec1', 'd2', 'cross', 'evac'];
let routeCells = 0; for (let i = 0; i < route.length - 1; i++) routeCells += leg(P[route[i]], P[route[i + 1]]);
const minSpeed = Math.min(...Object.values(CLASSES).map((c) => c.speedPerSec));
const moveSec = routeCells / minSpeed;
ok('Т-3', routeCells === 229 && moveSec / sec(TIMER.totalTicks) <= 0.15, `обязательный маршрут с обоими секретами — ${routeCells} клеток [К] (SUMWOLF-43); чистое движение самого медленного класса (Воин Ордена, ${minSpeed} кл/с) = ${moveSec.toFixed(1)} с = ${(100 * moveSec / sec(TIMER.totalTicks)).toFixed(1)} % Таймера (≤ 15 %)`);
const stage = (pct) => sec(TIMER.totalTicks * pct / 100);
ok('Т-4', near(stage(25), 180) && near(stage(15), 108) && near(stage(7), 50.4) && sec(TIMER.alarmTicks) === 60 && sec(TIMER.alarmTicks) < stage(15) && stage(7) < sec(TIMER.alarmTicks) && sec(TIMER.degradeStartRemainTicks) === 180 && TIMER.warnPct === 50,
  `25 % = ${stage(25)} с, 15 % = ${stage(15)} с, 7 % = ${stage(7)} с, «Тревога» = ${sec(TIMER.alarmTicks)} с; порядок 7 % < 60 с < 15 % < 25 %`);

console.log('\n== И. Классы ==');
const names = Object.keys(CLASSES);
ok('И-1', names.every((k) => CLASSES[k].maxHp >= 70 && CLASSES[k].maxHp <= 100), `maxHp: ${names.map((k) => `${k} ${CLASSES[k].maxHp}`).join(', ')} — все в 0–100 (HUD)`);
const ehp = (k) => { const c = CLASSES[k]; return (c.maxHp + (c.resource === 'shield' ? c.resourceMax : 0)) / ((100 - c.armorPct) / 100); };
ok('И-2', ehp('warrior') >= 2 * ehp('assault') && ehp('scout') <= ehp('assault'), `эффективная стойкость: ${names.map((k) => `${k} ${ehp(k).toFixed(0)}`).join(', ')}; Орден ≥ 2 × Штурмовик`);
const sp = Object.fromEntries(names.map((k) => [k, CLASSES[k].speedPerSec]));
ok('И-3', Math.min(...Object.values(sp)) > ENEMIES.raider.speedPerSec && Math.min(...Object.values(sp)) > ENEMIES.soldier.speedPerSec && sp.scout > ENEMIES.puppet.speedPerSec && near(sp.assault, ENEMIES.puppet.speedPerSec) && Math.max(...Object.values(sp).filter((v) => v !== sp.scout)) <= ENEMIES.puppet.speedPerSec,
  `скорости: ${names.map((k) => `${k} ${sp[k]}`).join(', ')}; рейдер ${ENEMIES.raider.speedPerSec}, солдат ${ENEMIES.soldier.speedPerSec}, кукла ${ENEMIES.puppet.speedPerSec}`);
ok('И-3b', names.every((k) => sp[k] * (CLASSES[k].resource === 'adrenaline' ? COMBAT.adrenalineRateNum / COMBAT.adrenalineRateDen : 1) / TICKS_PER_SEC < 0.2), 'шаг за тик < радиуса тела 0,2 даже на Адреналине (предусловие slide, collision.ts)');
{ let hp = CLASSES.warrior.maxHp, shield = CLASSES.warrior.resourceMax, rest = 1e9, dead = -1;
  for (let t = 0; t < 6000 && dead < 0; t++) {
    if (rest >= SHIELD_OF_POWER.regenDelayTicks && (rest - SHIELD_OF_POWER.regenDelayTicks) % SHIELD_OF_POWER.regenIntervalTicks === 0) shield = Math.min(CLASSES.warrior.resourceMax, shield + 1);
    const cycle = ENEMIES.puppeteer.ranged.windupTicks + ENEMIES.puppeteer.ranged.recoveryTicks;
    if (t >= ENEMIES.puppeteer.ranged.windupTicks && (t - ENEMIES.puppeteer.ranged.windupTicks) % cycle === 0) { let d = ENEMIES.puppeteer.ranged.damage; const a = Math.min(shield, d); shield -= a; d -= a; hp -= d; rest = 0; if (hp <= 0) dead = t; }
    rest++;
  }
  ok('И-4', CLASSES.warrior.resourceMax === 50 && sec(CLASSES.warrior.resourceMax * SHIELD_OF_POWER.regenIntervalTicks) === 5 && sec(SHIELD_OF_POWER.regenDelayTicks) === 2 && sec(ENEMIES.puppeteer.ranged.windupTicks + ENEMIES.puppeteer.ranged.recoveryTicks) > sec(SHIELD_OF_POWER.regenDelayTicks), `Щит Сил 50: +1 за ${SHIELD_OF_POWER.regenIntervalTicks} тиков — полный за ${sec(CLASSES.warrior.resourceMax * SHIELD_OF_POWER.regenIntervalTicks).toFixed(1)} с после ${sec(SHIELD_OF_POWER.regenDelayTicks).toFixed(1)} с без урона; под ударами Кукловода (цикл ${sec(ENEMIES.puppeteer.ranged.windupTicks + ENEMIES.puppeteer.ranged.recoveryTicks).toFixed(1)} с) Воин Ордена держит ${sec(dead).toFixed(1)} с, без Щита — 16,8 с`);
}ok('И-5', ADRENALINE.cost === 3 && near(ADRENALINE.killRadiusCells * SCALE.cellMeters, 5) && CLASSES.assault.resourceMax === 6 && CLASSES.assault.resourceMax / ADRENALINE.cost === 2 && CLASSES.assault.resourceMax <= 9 && sec(ADRENALINE.durationTicks) === 4 && near(COMBAT.adrenalineRateNum / COMBAT.adrenalineRateDen, 4 / 3),
  `Адреналин: килл ≤ ${ADRENALINE.killRadiusCells} кл (${ADRENALINE.killRadiusCells * SCALE.cellMeters} м, канон 5 м) → 1 заряд; ${ADRENALINE.cost} заряда → всплеск ${sec(ADRENALINE.durationTicks)} с (темп ×${(COMBAT.adrenalineRateNum / COMBAT.adrenalineRateDen).toFixed(2)}); максимум ${CLASSES.assault.resourceMax} ≤ канонных 9 = 2 всплеска`);
const adr = Object.fromEntries(Object.entries(WEAPONS).map(([k, w]) => [k, Math.max(2, Math.round(w.cooldownTicks * COMBAT.adrenalineRateDen / COMBAT.adrenalineRateNum))]));
ok('И-5b', Object.entries(WEAPONS).every(([k, w]) => adr[k] < w.cooldownTicks), `кулдаун на Адреналине (round(cd × 3/4), мин. 2): ${Object.entries(adr).map(([k, v]) => `${k} ${WEAPONS[k].cooldownTicks}→${v}`).join('; ')}`);
ok('И-6', CLASSES.templar.resourceMax === 100 && sec(CLASSES.templar.resourceMax * AURA.drainIntervalTicks) === 20 && sec(CLASSES.templar.resourceMax * AURA.regenIntervalTicks) === 25 && AURA.radiusCells === 4, `Аура: 1 ед. за ${AURA.drainIntervalTicks} тиков — ${sec(CLASSES.templar.resourceMax * AURA.drainIntervalTicks)} с активна; 1 ед. за ${AURA.regenIntervalTicks} тиков — ${sec(CLASSES.templar.resourceMax * AURA.regenIntervalTicks)} с до полного; радиус ${AURA.radiusCells} кл (${AURA.radiusCells * SCALE.cellMeters} м)`);ok('И-7', CLASSES.medic.resourceMax * INJECTORS.heal === 90 && sec(INJECTORS.heal * INJECTORS.healIntervalTicks) === 1 && sec(INJECTORS.cooldownTicks) === 20 && PICKUPS.medkit.heal + INJECTORS.medkitBonus === 40, `Инъекторы: ${CLASSES.medic.resourceMax} × ${INJECTORS.heal} = ${CLASSES.medic.resourceMax * INJECTORS.heal} HP за Рейд (1 HP за ${INJECTORS.healIntervalTicks} тика — ввод ${sec(INJECTORS.heal * INJECTORS.healIntervalTicks)} с), кулдаун ${sec(INJECTORS.cooldownTicks)} с; аптечка Медика +${PICKUPS.medkit.heal + INJECTORS.medkitBonus}`);ok('И-8', CLASSES.engineer.resourceMax === 3 && sec(ENGINEER_DEVICE.durationTicks) === 20, `Устройства: ${CLASSES.engineer.resourceMax} силовых поля (канон: 3 устройства), каждое ${sec(ENGINEER_DEVICE.durationTicks)} с / ${ENGINEER_DEVICE.absorbMax} атак`);

ok('И-10', SCOUT.detectionPct === 50 && ENEMIES.raider.sightRangeCells * SCOUT.detectionPct / 100 === 6 && SCOUT.darkFarCells > 18, `Разведчик: враги замечают с ${ENEMIES.raider.sightRangeCells * SCOUT.detectionPct / 100} кл вместо ${ENEMIES.raider.sightRangeCells} (маскировочный костюм); dark-far ${SCOUT.darkFarCells} кл против нормы 18 (DESIGN §2.7)`);
ok('И-9', Object.values(CLASS_LOADOUT).every((l) => l.weapons.includes('judge') && l.weapons.filter((w) => WEAPONS[w].slot === 1).length === 1) && !Object.values(CLASS_LOADOUT).some((l) => l.weapons.includes('knife') && l.weapons.includes('phase-sword')) && Object.entries(CLASS_LOADOUT).filter(([k, l]) => l.perseus).map(([k]) => k).join() === 'operator',
  `стартовая экипировка: ${names.map((k) => `${k}: ${CLASS_LOADOUT[k].weapons.join('+')}${CLASS_LOADOUT[k].perseus ? '+Персей' : ''}${Object.entries(CLASS_LOADOUT[k].reserve).map(([a, n]) => ` (${a} ${n})`).join('')}`).join('; ')} — «Судья» у всех, слот 1 один, «Персей» только у Оператора`);
ok('И-9b', ['light', 'shells', 'rifle', 'heavy'].every((a) => Object.values(CLASS_LOADOUT).every((l) => (l.reserve[a] ?? 0) <= AMMO[a].maxReserve)), 'стартовые запасы не превышают капов');

console.log('\n== О. Арсенал ==');
const { raider: R, puppet: PU, soldier: S, puppeteer: B } = ENEMIES;
const guns = Object.fromEntries(Object.entries(WEAPONS).filter(([, w]) => w.fireMode !== 'melee'));
const ttkStr = (w, e) => { const r = ttk(w, e); return `${r.n}/${sec(r.t).toFixed(2)}с`; };
const J = WEAPONS.judge, K = WEAPONS.shkval, M = WEAPONS.marseleza, V = WEAPONS.persival, RH = WEAPONS.rukh, L = WEAPONS.suleiman;
const jr = ttk(J, R);
ok('О-1', jr.n === 3 && sec(jr.t) <= 0.8, `рейдер: «Судья» ${ttkStr(J, R)} (крит: ${(() => { const c = J.damage * COMBAT.critMult; return c + J.damage >= R.hp ? '2 при критe во 2-м выстреле' : '—'; })()}); «Шквал» ${ttkStr(K, R)}; «Персиваль» ${ttkStr(V, R)}; «Марсельеза» ${ttkStr(M, R)}; «Сулейман» ${ttkStr(L, R)}; нож ${ttkStr(WEAPONS.knife, R)}`);
ok('О-2', ttk(J, PU).n <= 2 && ttk(M, PU).n === 1 && ttk(L, PU).n === 1 && ttk(V, PU).n <= 2, `кукла: «Судья» ${ttkStr(J, PU)}; «Шквал» ${ttkStr(K, PU)}; «Персиваль» ${ttkStr(V, PU)}; «Марсельеза» ${ttkStr(M, PU)}; «Сулейман» ${ttkStr(L, PU)}`);
ok('О-3', ttk(J, S).n === 5 && ttk(V, S).n === 4 && ttk(K, S).n === 14 && ttk(M, S).n === 2 && ttk(L, S).n === 2, `солдат (броня ${S.armor}): «Судья» ${ttkStr(J, S)}; «Шквал» ${ttkStr(K, S)}; «Персиваль» ${ttkStr(V, S)}; «Птица Рух» ${ttkStr(RH, S)}; «Марсельеза» ${ttkStr(M, S)}; «Сулейман» ${ttkStr(L, S)}`);
const sus = Object.fromEntries(Object.entries(WEAPONS).map(([k, w]) => [k, sustained(w, 60)]));
ok('О-4', sus.judge < sus.shkval && sus.shkval < sus.persival && sus.persival < sus.suleiman && L.damage >= 2 * V.damage * 0.9 && ttk(L, S).n * 2 <= ttk(V, S).n && ttk(L, S).t < ttk(V, S).t,
  `sustained DPS (все попадания, 60 с): ${Object.entries(sus).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')}`);
ok('О-4b', eff(J.damage, J.piercing, S.armor) === J.damage && eff(V.damage, V.piercing, S.armor) < V.damage && eff(K.damage, K.piercing, S.armor) < K.damage, `пробитие (канон): «Судья» (2) не теряет урона по солдату (${eff(J.damage, J.piercing, S.armor)}), «Персиваль» (1) — ${eff(V.damage, V.piercing, S.armor)}, «Шквал» (0) — ${eff(K.damage, K.piercing, S.armor)}`);
const p8 = (w) => hitP(R.hitRadius, 8, w.spreadDeg);
const pelletsAt = (d) => M.pellets * Math.min(1, Math.asin(Math.min(1, R.hitRadius / d)) / (M.spreadDeg * rad));
ok('О-5', p8(V) >= 0.95 && p8(K) >= 0.45 && p8(K) <= 0.6 && pelletsAt(4) >= 4 && pelletsAt(8) <= 3 && eff(M.damage, M.piercing, R.armor) * pelletsAt(4) >= R.hp && eff(M.damage, M.piercing, R.armor) * pelletsAt(8) < R.hp,
  `P(попадание) на 8 кл: «Персиваль» ${p8(V).toFixed(2)}, «Шквал» ${p8(K).toFixed(2)}, «Птица Рух» ${p8(RH).toFixed(2)}, «Сулейман» ${p8(L).toFixed(2)}; «Марсельеза»: дробин попадает на 4 кл ${pelletsAt(4).toFixed(1)} (${(eff(M.damage, M.piercing, R.armor) * pelletsAt(4)).toFixed(0)} урона, рейдер ${R.hp} — 1 выстрел), на 8 кл ${pelletsAt(8).toFixed(1)} (${(eff(M.damage, M.piercing, R.armor) * pelletsAt(8)).toFixed(0)} — 2 выстрела)`);
const canonMag = { judge: 5, shkval: 50, marseleza: 10, persival: 36, rukh: 33, suleiman: 30 };
ok('О-6', Object.entries(canonMag).every(([k, m]) => WEAPONS[k].magazine === m) && PERSEUS_SCHEMES.bolt.magazine === 3, `обоймы = канон: ${Object.entries(canonMag).map(([k, m]) => `${k} ${WEAPONS[k].magazine}`).join(', ')}; «Персей»/«Болт» ${PERSEUS_SCHEMES.bolt.magazine}`);
ok('О-6b', AMMO.light.maxReserve === 3 * WEAPONS.shkval.magazine && AMMO.shells.maxReserve === 3 * WEAPONS.marseleza.magazine && AMMO.rifle.maxReserve === 3 * WEAPONS.persival.magazine && AMMO.heavy.maxReserve === 2 * WEAPONS.suleiman.magazine && AMMO.pistol.maxReserve === null && AMMO.plasma.maxReserve === null, `капы запаса: лёгкие ${AMMO.light.maxReserve} (3 обоймы «Шквала»), дробь ${AMMO.shells.maxReserve} (3 × «Марсельеза»), винтовочные ${AMMO.rifle.maxReserve} (3 × «Персиваль»), тяжёлые ${AMMO.heavy.maxReserve} (2 × «Сулейман»); «Судья» и «Персей» — бесконечны`);
ok('О-7', sec(COMBAT.weaponSwitchTicks) === 0.3 && sec(COMBAT.weaponSwitchPistolTicks) === 0.15, `смена ствола ${sec(COMBAT.weaponSwitchTicks)} с, к «Судье» ${sec(COMBAT.weaponSwitchPistolTicks)} с`);
const canonRange = { judge: 50, shkval: 50, marseleza: 30, persival: 100, rukh: 100, suleiman: 120 };
ok('О-7b', Object.entries(canonRange).every(([k, m]) => WEAPONS[k].rangeCells * SCALE.cellMeters === m), `дальности = канон: ${Object.entries(canonRange).map(([k, m]) => `${k} ${WEAPONS[k].rangeCells} кл = ${m} м`).join('; ')}`);
// гранулярность прицела при повороте клавишами: шаг за тик
const turnStep = PLAYER.turnSpeedRadPerSec / TICKS_PER_SEC / rad;
const reachable = (d) => Math.min(1, 2 * Math.asin(Math.min(1, R.hitRadius / d)) / rad / turnStep);
console.log(`  инфо   шаг прицела клавиатурным поворотом ${turnStep.toFixed(2)}°/тик (TURN_SPEED ${(PLAYER.turnSpeedRadPerSec / rad).toFixed(0)}°/с): доля позиций цели, достижимых прицелом — 6 кл ${(reachable(6) * 100).toFixed(0)} %, 8 кл ${(reachable(8) * 100).toFixed(0)} %, 12 кл ${(reachable(12) * 100).toFixed(0)} %, 15 кл ${(reachable(15) * 100).toFixed(0)} % (без mouse-look)`);
ok('О-7c', WEAPONS.knife.noiseRadiusCells === 0 && WEAPONS['phase-sword'].noiseRadiusCells === 0 && Object.values(guns).every((w) => w.noiseRadiusCells > 0), 'ближний бой бесшумный (канон «Скрытное»), выстрел слышен');
// О-19b (SUMWOLF-180/194, §4.7): перезарядка стартует выстрелом, опустошившим
// обойму, тем же тиком — интервал между обоймами = max(cooldownTicks, reloadTicks),
// перезарядка идёт параллельно кулдауну (было cd + reload). Статик — модель тиков
// выстрелов под зажатым курком: «Судья» 0, 24, 48, 72, 96, 144, 168… (цикл 144 т
// на 5 выстрелов, было 168), 125 выстрелов за 60 с (было 108); «Шквал» 90 (было
// 96), «Марсельеза» 120 (было 136). Поведение на sim (тики выстрелов, кадры
// «0 без reloadProgress», клик после перезарядки, конец конечного запаса) —
// tests/sim/ai/blocks/auto-reload.mjs.
const timeline = (w, ticks) => { const out = []; let t = 0, m = w.magazine; while (t < ticks) { out.push(t); m--; t += m === 0 ? betweenMags(w) : w.cooldownTicks; if (m === 0) m = w.magazine; } return out; };
const judgeLine = timeline(J, 3600);
const gaps19b = [['judge', J], ['shkval', K], ['marseleza', M], ['persival', V], ['rukh', RH], ['suleiman', L]];
ok('О-19b', judgeLine.slice(0, 8).join() === '0,24,48,72,96,144,168,192' && judgeLine.length === 125
  && [[J, 48], [K, 90], [M, 120], [V, 108], [RH, 90], [L, 96]].every(([w, gap]) => betweenMags(w) === gap)
  && gaps19b.every(([, w]) => betweenMags(w) === Math.max(w.cooldownTicks, w.reloadTicks) && betweenMags(w) < w.cooldownTicks + w.reloadTicks),
  `старт перезарядки тем же тиком, что выстрел: «Судья» под зажатым курком — тики ${judgeLine.slice(0, 8).join(', ')}… (цикл ${J.magazine * J.cooldownTicks + betweenMags(J) - J.cooldownTicks} т на ${J.magazine} выстрелов, было ${J.magazine * J.cooldownTicks + J.reloadTicks}), ${judgeLine.length} выстрелов за 60 с (до О-19b 108); интервал между обоймами = max(cd, reload): ${gaps19b.map(([id, w]) => `${id} ${betweenMags(w)} (было ${w.cooldownTicks + w.reloadTicks})`).join(', ')}`);

console.log('\n== П. Персей ==');
ok('П-1', near(PERSEUS_SCHEMES.bolt.damage[0] / J.damage, 65 / 13) && Math.abs(PERSEUS_SCHEMES.bolt.damage[0] / J.damage - 43.5 / 8.5) / (43.5 / 8.5) < 0.03 && PERSEUS.piercing === 15, `«Болт» ${PERSEUS_SCHEMES.bolt.damage[0]} = ×${(PERSEUS_SCHEMES.bolt.damage[0] / J.damage).toFixed(2)} «Судьи» (канон 43,5/8,5 = 5,12); пробитие ${PERSEUS.piercing}`);
// Модели «Персея» — по правилам О-19b (спека §4.7, §10.4): перезарядка Схемы
// стартует выстрелом, опустошившим обойму, тем же тиком (б) — и выстрелом-Отказом;
// Схема с пустой обоймой без перезарядки снаряжается без курка (а). Перезарядка —
// не покой: рвёт счётчик покоя (rest = 0), как busy в stepPerseus.
function heatSim(s, seconds, HI, LO) {
  let t = 0, heat = 0, cd = 0, mag = s.magazine, rel = 0, rest = 1e9, dmg = 0, fired = 0, fails = 0, resting = false, failed = false;
  while (t < seconds * TICKS_PER_SEC) {
    if (rest >= PERSEUS.coolDelayTicks && (rest - PERSEUS.coolDelayTicks) % PERSEUS.coolIntervalTicks === 0) heat = Math.max(0, heat - PERSEUS.coolUnits);
    if (failed && heat < PERSEUS.heatReleaseUnits) failed = false;
    if (resting && heat <= LO) resting = false;
    if (!failed && mag <= 0 && rel <= 0) { rel = s.reloadTicks; mag = s.magazine; } // (а): без курка
    const ready = cd <= 0 && rel <= 0 && !failed && !resting;
    if (ready && rel <= 0) {
      heat += s.heatUnits; dmg += s.damage[0]; fired++; cd = s.cooldownTicks; mag--; rest = 0;
      if (mag <= 0) { rel = s.reloadTicks; mag = s.magazine; } // (б): тем же тиком, и в Отказе
      if (heat >= PERSEUS.heatMaxUnits) { fails++; failed = true; resting = true; }
      else if (heat + s.heatUnits > HI) resting = true;
    }
    if (cd > 0) cd--; if (rel > 0) { rel--; rest = 0; } rest++; t++;
  }
  return { dps: dmg / seconds, fired, fails };
}
function autoFire(s) { // непрерывная стрельба с автоматическими перезарядками: на каком выстреле Отказ
  let t = 0, heat = 0, cd = 0, mag = s.magazine, rel = 0, rest = 1e9, fired = 0;
  while (t < 600 * TICKS_PER_SEC) {
    if (rest >= PERSEUS.coolDelayTicks && (rest - PERSEUS.coolDelayTicks) % PERSEUS.coolIntervalTicks === 0) heat = Math.max(0, heat - PERSEUS.coolUnits);
    const ready = cd <= 0 && rel <= 0;
    if (ready && mag <= 0) { rel = s.reloadTicks; mag = s.magazine; }
    if (ready && rel <= 0) {
      heat += s.heatUnits; fired++; rest = 0; cd = s.cooldownTicks; mag--;
      if (mag <= 0) { rel = s.reloadTicks; mag = s.magazine; } // О-19b (б)
      if (heat >= PERSEUS.heatMaxUnits) return { safe: fired - 1, at: sec(t), H: heat };
    }
    if (cd > 0) cd--; if (rel > 0) { rel--; rest = 0; } rest++; t++;
  }
  return { safe: Infinity, at: Infinity, H: Infinity };
}
const af = Object.fromEntries(Object.entries(PERSEUS_SCHEMES).map(([k, s]) => [k, autoFire(s)]));
ok('П-2', af.stream.safe === 39 && af.arc.safe === 8 && af.bolt.safe === 4 && af.ball.safe === 2, `безопасных выстрелов при непрерывной стрельбе (Отказ на следующем): ${Object.entries(af).map(([k, v]) => `${k} ${v.safe} (Отказ на ${v.safe + 1}-м, через ${v.at.toFixed(1)} с)`).join('; ')}; «Болт»: Отказ на 5-м = каноническое матожидание ~5 выстрелов`);
// ── точная модель Отказа (§4.5, SUMWOLF-62): покой coolDelayTicks + шаги
// охлаждения по coolUnits раз в coolIntervalTicks, первый шаг — на 60-м тике
// покоя, снятие приходится на тик шага. Шагов ⌈(H + 1 − heatReleaseUnits) / coolUnits⌉,
// где H — Перегрев выстрела-Отказа: Отказ наступает на выстреле, достигшем
// максимума, и H заходит за него на остаток шага Схемы. Формула v1
// «60 + 35 × 3 = 165 тиков = 2,75 с» считала 35 интервалов вместо 34 и верна
// только для H = 200.
// Формула одна для balance-smoke и ИИ-смоука — perseusFailTicks (tests/sim/ai/tools.mjs),
// чтобы ожидания тиков Отказа не расходились между смоуками (SUMWOLF-199).
const failTicks = (H) => perseusFailTicks(PERSEUS, H);
ok('П-3', failTicks(200) === 162 && sec(failTicks(200)) === 2.7
  && af.stream.H === 200 && failTicks(af.stream.H) === 162
  && af.arc.H === 216 && failTicks(af.arc.H) === 171
  && af.bolt.H === 200 && failTicks(af.bolt.H) === 162
  && af.ball.H === 275 && failTicks(af.ball.H) === 207,
  `Отказ — точная модель §4.5: покой ${sec(PERSEUS.coolDelayTicks).toFixed(1)} с + шаги охлаждения по ${PERSEUS.coolUnits} ед. раз в ${PERSEUS.coolIntervalTicks} тика (первый — на 60-м тике покоя), шагов ⌈(H + 1 − ${PERSEUS.heatReleaseUnits}) / ${PERSEUS.coolUnits}⌉ по Перегреву H выстрела-Отказа; H = 200 → ${failTicks(200)} тика = ${sec(failTicks(200)).toFixed(2)} с; непрерывным огнём (О-19b): ${Object.entries(af).map(([k, v]) => `${k} H ${v.H} → ${failTicks(v.H)}`).join(' / ')} тиков — «Шар» при О-19b: перезарядка (90 т) закрывает окно покоя кулдауна, первый Отказ с холодного H 275 (до О-19b — 220)`);
// Сверхмаксимальный Перегрев (§8, SUMWOLF-62/70): худшая дисциплина курка — пауза
// перед выстрелом доводит Перегрев к «почти 200», и Отказ заходит за максимум.
// Свидетели худшей дисциплины (исчерпывающий поиск SUMWOLF-70, повторены на sim):
// «Поток» H 200 → 162, «Дуга» H 223 → 174, «Болт» H 235 → 183; при переносе
// Перегрева через пересборку — H 300 → 222 тика (3,70 с), H ≤ 194 + heatUnits.
// Формулировки «"Шар" до H 250 не доходит» и «дольше 192 при любом режиме нет»
// сняты (SUMWOLF-70): H 250 достижим одним «Шаром» (пауза 105–107 после 2-го
// выстрела) — свидетель даёт охлаждающую часть 192.
// При О-19b (§4.7) перезарядка закрывает окно покоя: под зажатым курком «Шар» —
// первый Отказ H 275 → 207, далее H 245 → 189 — простой 189–207 т (3,15–3,45 с;
// «до выстрела» при пустой обойме = Отказ + перезарядка в любом порядке — сумма
// прежняя). Худшая дисциплина «Шара» при О-19b — пересчёт поиска SUMWOLF-70 на
// реализации (tmp/gd-194/worst.mjs: BFS по состояниям, модель сверена с ядром на
// 720 000 тиков): H 305 → 225 тиков (3,75 с), паузы 90 / 104 после перезарядки /
// 123 / 0 (110 → 165 → 195 → 195 → 305: Перегрев переносится через пары «выстрел
// → перезарядка без покоя → выстрел»); оценка спеки «H ≤ 285 → 213» считала окно
// из трёх выстрелов с холодного и не учитывала перенос — снята (SUMWOLF-195).
// КРИТЕРИЙ (SUMWOLF-195, §8 П-3): предел Отказа в пределах одной Схемы при
// О-19b — 225 тиков (3,75 с), H ≤ 195 + heatUnits Схемы (195 — наибольшее
// значение шкалы ниже 200, кратное шагу охлаждения 5; предел выводится из поля,
// при смене heatUnits пересчитывается сам); при переносе Перегрева через
// пересборку предел прежний — 222 (H ≤ 194 + heatUnits, больше 304 перенос
// не даёт). «До выстрела» при пустой обойме = Отказ + перезарядка − 1
// (перезарядка идёт внутри Отказа, покой — после неё): в пределах одной Схемы
// ≤ 281 тика (4,68 с), при переносе — ≤ 311 тиков (5,18 с = failTicks(304) +
// перезарядка − 1; до О-19b 312). Поведенческие свидетели на sim —
// tests/sim/ai/blocks/auto-reload.mjs, раздел 10.
// 195 — наибольшее значение шкалы ниже максимума, кратное шагу охлаждения
// (heatMaxUnits − coolUnits); вывод держится, пока heatUnits «Шара» кратен
// coolUnits (гард в условии П-3b ниже).
const CAP = PERSEUS.heatMaxUnits - PERSEUS.coolUnits;
const WORST_H = { bolt: 235, ball: 250, ballO19b: CAP + PERSEUS_SCHEMES.ball.heatUnits }; // Перегрев выстрела-Отказа худшей дисциплины (§8, таблица П-3); «Шар» при О-19b — из полей
const streamEmpty = failTicks(200) + PERSEUS_SCHEMES.stream.reloadTicks - 1;
const ballEmpty = failTicks(WORST_H.ball) + PERSEUS_SCHEMES.ball.reloadTicks - 1;
const boltEmpty = failTicks(WORST_H.bolt) + PERSEUS_SCHEMES.bolt.reloadTicks - 1;
const crossEmpty = failTicks(CAP - 1 + PERSEUS_SCHEMES.ball.heatUnits) + PERSEUS_SCHEMES.ball.reloadTicks - 1;
ok('П-3b', PERSEUS_SCHEMES.ball.heatUnits % PERSEUS.coolUnits === 0
  && failTicks(WORST_H.bolt) === 183 && sec(failTicks(WORST_H.bolt)) === 3.05
  && failTicks(WORST_H.ball) === 192 && sec(failTicks(WORST_H.ball)) === 3.2
  && failTicks(WORST_H.ballO19b) === 225 && sec(failTicks(WORST_H.ballO19b)) === 3.75
  && streamEmpty === 251 && Math.abs(sec(streamEmpty) - 4.18) < 0.005
  && ballEmpty === 281 && Math.abs(sec(ballEmpty) - 4.68) < 0.005
  && boltEmpty === 254 && crossEmpty === 311
  && failTicks(300) === 222 && sec(failTicks(300)) === 3.7,
  `сверхмакс: «Болт» H ${WORST_H.bolt} → ${failTicks(WORST_H.bolt)} тика = ${sec(failTicks(WORST_H.bolt)).toFixed(2)} с; «Шар» H ${WORST_H.ball} (до О-19b) → ${failTicks(WORST_H.ball)} тика = ${sec(failTicks(WORST_H.ball)).toFixed(2)} с; «Шар» при О-19b H ${WORST_H.ballO19b} = 195 + heatUnits → ${failTicks(WORST_H.ballO19b)} тика = ${sec(failTicks(WORST_H.ballO19b)).toFixed(2)} с — КРИТЕРИЙ (SUMWOLF-195): предел Отказа в пределах одной Схемы при О-19b — 225 тиков (3,75 с), H ≤ 195 + heatUnits (выведен из поля: ${failTicks(WORST_H.ballO19b)}), паузы 90 / 104 / 123 / 0; при переносе через пересборку предел прежний — 222 (H 300 → ${failTicks(300)}, H ≤ 194 + heatUnits); «до выстрела» при пустой обойме = Отказ + перезарядка − 1: в пределах Схемы ≤ ${ballEmpty} (4,68 с; «Поток» ${streamEmpty} = ${sec(streamEmpty).toFixed(2)} с, «Болт» ${boltEmpty} = ${sec(boltEmpty).toFixed(2)} с), при переносе ≤ ${crossEmpty} = ${sec(crossEmpty).toFixed(2)} с (до О-19b 312); свидетели — tests/sim/ai/blocks/auto-reload.mjs`);
const s80 = Object.fromEntries(Object.entries(PERSEUS_SCHEMES).map(([k, s]) => [k, heatSim(s, 120, 160, 40)]));
ok('П-4', s80.stream.dps >= 50 && s80.arc.dps >= 35 && s80.bolt.dps >= 40 && s80.ball.dps >= 40 && s80.stream.dps < sus.persival, `устойчивый DPS (политика 80/20, 120 с; перезарядка Схемы стартует выстрелом — О-19b): ${Object.entries(s80).map(([k, v]) => `${k} ${v.dps.toFixed(1)} (отказов ${v.fails})`).join('; ')}; «Дуга» ×3 цели ≈ ${(s80.arc.dps * 78 / 36).toFixed(0)}, «Шар» ×3 ≈ ${(s80.ball.dps * 242 / 110).toFixed(0)}; «Персиваль» ${sus.persival.toFixed(1)}; бот 80/20 на sim при О-19b (спека §8): 52,8 / 37,5 / 47,1 / 39,4`);
ok('П-5', sec(PERSEUS.schemeSwitchTicks) === 1, `пересборка Схемы ${sec(PERSEUS.schemeSwitchTicks)} с`);
// П-6 (SUMWOLF-180, §4.5): 10 = удар рейдера (ENEMIES.raider.melee.damage), 12 % HP
// Оператора; с 85 HP до 1 — ⌈84 / 10⌉ = 9 Отказов (при 25 было 4). Поведение —
// tests/sim/ai/blocks/auto-reload.mjs (HP = 1 под зажатым курком: «Болт» 59,3 с, «Шар» 40,5 с).
const p6Fails = Math.ceil((CLASSES.operator.maxHp - 1) / PERSEUS.failSelfDamage);
ok('П-6', PERSEUS.failSelfDamage === 10 && PERSEUS.failSelfDamage < Math.min(...names.map((k) => CLASSES[k].maxHp)) && p6Fails === 9 && PERSEUS.failSelfDamage === ENEMIES.raider.melee.damage,
  `урон себе ${PERSEUS.failSelfDamage} (< min maxHp ${Math.min(...names.map((k) => CLASSES[k].maxHp))}; = удару рейдера ${ENEMIES.raider.melee.damage}); с полного HP Оператора (${CLASSES.operator.maxHp}) до 1 — ${p6Fails} Отказов (≥ 9); не смертелен по правилу (HP ≥ 1)`);
ok('П-7', PERSEUS.heatMaxUnits === 200 && near(PERSEUS.heatMaxUnits / 20, 10) && near(PERSEUS_SCHEMES.bolt.heatUnits / 10, 4) && Math.abs(43.5 / 10 - 4.35) < 0.01, `шкала: ${PERSEUS.heatMaxUnits} единиц = 20 очков канона (1 очко = 10 единиц = 5 %); «Болт» = ${PERSEUS_SCHEMES.bolt.heatUnits / 10} очка (канон 4,35 за выстрел 6d10+10)`);
console.log('\n== В. Враги ==');
function ttd(hp, first, cycle, n) { return n <= 0 ? Infinity : sec(first) + (n - 1) * sec(cycle); }
const rows = names.map((k) => {
  const c = CLASSES[k]; const net = (d) => Math.max(1, Math.floor(d * (100 - c.armorPct) / 100));
  const rm = ttd(c.maxHp, R.melee.windupTicks, R.melee.windupTicks + R.melee.recoveryTicks, Math.ceil(c.maxHp / net(R.melee.damage)));
  const ps = ttd(c.maxHp, PU.melee.windupTicks, PU.melee.windupTicks + PU.melee.recoveryTicks, Math.ceil(c.maxHp / net(PU.melee.damage)));
  const per = S.ranged.damage * S.ranged.burst * hitP(PLAYER.hitRadius, 8, S.ranged.spreadDeg);
  const so = ttd(c.maxHp, S.ranged.windupTicks, S.ranged.windupTicks + S.ranged.recoveryTicks, Math.ceil(c.maxHp / net(per)));
  const bo = ttd(c.maxHp, B.ranged.windupTicks, B.ranged.windupTicks + B.ranged.recoveryTicks, Math.ceil(c.maxHp / B.ranged.damage));
  return { k, rm, ps, so, bo };
});
ok('В-1', rows.every((r) => r.rm >= 6 && r.ps >= 9 && r.so >= 12 && r.bo >= 10) && sec(B.ranged.windupTicks + (Math.ceil((CLASSES.warrior.maxHp + CLASSES.warrior.resourceMax) / B.ranged.damage) - 1) * (B.ranged.windupTicks + B.ranged.recoveryTicks)) === 26.4, `время до смерти (стоит, без лечения и без ресурса класса): ${rows.map((r) => `${r.k}: рейдер(бб) ${r.rm.toFixed(1)}, кукла ${r.ps.toFixed(1)}, солдат(8 кл) ${r.so.toFixed(1)}, Кукловод ${r.bo.toFixed(1)}`).join(' | ')}`);
const pack = (k, n) => { const c = CLASSES[k]; const need = Math.ceil(c.maxHp / Math.max(1, Math.floor(PU.melee.damage * (100 - c.armorPct) / 100))); return sec(PU.melee.windupTicks + (Math.ceil(need / n) - 1) * (PU.melee.windupTicks + PU.melee.recoveryTicks)); };
ok('В-2', Math.min(...names.map((k) => pack(k, PUPPETEER.maxActivePuppets))) >= 2.5 && (ttk(K, PU).n - 1) * K.cooldownTicks <= 18, `стая ${PUPPETEER.maxActivePuppets} кукол: TTD ${names.map((k) => `${k} ${pack(k, 4).toFixed(1)}с`).join(', ')}; кукла с «Шквала» — ${ttk(K, PU).n} пули за ${sec((ttk(K, PU).n - 1) * K.cooldownTicks).toFixed(2)} с`);
ok('В-4', ENEMIES.puppet.speedPerSec > ENEMIES.raider.speedPerSec && ENEMIES.soldier.speedPerSec < ENEMIES.raider.speedPerSec && ENEMIES.puppeteer.speedPerSec < ENEMIES.soldier.speedPerSec, `скорости: кукла ${ENEMIES.puppet.speedPerSec} > рейдер ${ENEMIES.raider.speedPerSec} > солдат ${ENEMIES.soldier.speedPerSec} > Кукловод ${ENEMIES.puppeteer.speedPerSec}`);
// модель боя с Кукловодом (спека §6.2): волна 1 → волна 2 → босс 100→50 % при Щите 20 % → волна 3 → босс 50→0 % без Щита
function bossFight(dpsRaw, pierced, uptime, waveSec) {
  let t = 2 * waveSec(3);
  const dr1 = pierced ? 0 : Math.min(PUPPETEER.shieldMaxPct, 2 * PUPPETEER.shieldPerPuppetPct);
  t += B.hp * 0.5 / (dpsRaw * uptime * (100 - dr1) / 100);
  t += waveSec(2);
  t += B.hp * 0.5 / (dpsRaw * uptime);
  return t;
}
const waveSec = (n) => n * 0.5 + 3.0; // подъём, сближение, огонь по куклам, возврат к Кукловоду
const shieldMid = Math.min(PUPPETEER.shieldMaxPct, 2 * PUPPETEER.shieldPerPuppetPct);
const fAvg = bossFight(sus.persival, false, 0.4, waveSec), fSkill = bossFight(sus.persival, false, 0.55, waveSec);
const fP = bossFight(s80.stream.dps, true, 0.5, waveSec), fJ = bossFight(sus.judge, false, 0.6, waveSec);
ok('В-3', fAvg >= 45 && fAvg <= 75 && fSkill >= 30 && fJ <= 120 && shieldMid === 20 && PUPPETEER.shieldPerPuppetPct * 5 >= PUPPETEER.shieldMaxPct,
  `бой с Кукловодом (HP ${B.hp}): «Персиваль», время огня по цели 40 % — ${fAvg.toFixed(0)} с, 55 % — ${fSkill.toFixed(0)} с; «Персей»/«Поток» (без Щита рабов), 50 % — ${fP.toFixed(0)} с; один «Судья», 60 % — ${fJ.toFixed(0)} с; Щит рабов в фазе 100→50 % = ${shieldMid} % (2 живые куклы 3-й волны)`);
ok('В-8', sec(COMBAT.hearingDelayTicks) === 0.5 && sec(COMBAT.enemySearchTicks) === 5, `тревога: реакция на выстрел через ${sec(COMBAT.hearingDelayTicks)} с, поиск после потери видимости ${sec(COMBAT.enemySearchTicks)} с; слух: «Судья» ${WEAPONS.judge.noiseRadiusCells} кл, «Марсельеза» ${WEAPONS.marseleza.noiseRadiusCells} кл, ближний бой 0`);
ok('В-5', PUPPETEER.wavesAfterDeath === 0, 'после гибели Кукловода новых активаций кукол — 0');
ok('В-6', PUPPETEER.diesWhenAllPuppetsDead === true && PUPPET_INSURANCE_COUNT === 2, `канон: все куклы мертвы → Кукловод умирает; «страхующих» кукол вне логова: ${PUPPET_INSURANCE_COUNT} (канон: 1–2)`);
const waveSum = PUPPET_WAVES.reduce((s, w) => s + w.count, 0);
// В-15 / В-16 (SUMWOLF-90): огневая дисциплина рядовых и тело врага — статика;
// поведение закреплено пробой tests/sim/ai/probes/fire-discipline.mjs.
ok('В-15', ENEMY_FIRE.allyBlocksLineOfFire === true && R.maxShooters === 1 && S.maxShooters === 2 && PU.maxShooters === 0 && B.maxShooters === 0 && S.maxShooters > R.maxShooters,
  `союзник на линии огня блокирует выстрел; очередь стрелков: рейдер ${R.maxShooters}, солдат ${S.maxShooters}, кукла ${PU.maxShooters} и Кукловод ${B.maxShooters} — вне очереди; склад остаётся самым дорогим по урону крылом (${S.maxShooters} > ${R.maxShooters})`);
ok('В-16', ENEMY_BODY_RADIUS === R.hitRadius && ENEMY_BODY_RADIUS === PU.hitRadius && ENEMY_BODY_RADIUS > 0.25 && ENEMY_BODY_RADIUS < 0.5 && 2 * ENEMY_BODY_RADIUS > 1 - 2 * ENEMY_BODY_RADIUS && 1 - 2 * ENEMY_BODY_RADIUS > 0 && PLAYER.hitRadius < ENEMY_BODY_RADIUS,
  `тело врага ${ENEMY_BODY_RADIUS} = силуэт рядового и куклы; в проём 1,0: паре нужно ${2 * ENEMY_BODY_RADIUS} > ${1 - 2 * ENEMY_BODY_RADIUS} (полоса свободных центров) — проходит один; один проходит (${1 - 2 * ENEMY_BODY_RADIUS} > 0); оперативник ${PLAYER.hitRadius}`);
ok('В-7', waveSum === 11 && PUPPET_WAVES.every((w) => w.count <= PUPPETEER.maxActivePuppets) && PUPPET_WAVES[PUPPET_WAVES.length - 1].count === 2, `волны: ${PUPPET_WAVES.map((w) => `${w.id} ${w.count}`).join(', ')} = ${waveSum}; каждая ≤ ${PUPPETEER.maxActivePuppets} одновременно активных`);

console.log('\n== Э. Экономика ==');
const mk = RAID_PLAN.reduce((s, w) => s + w.medkits, 0), cr = RAID_PLAN.reduce((s, w) => s + w.ammoCrates, 0);
const tot = { raiders: RAID_PLAN.reduce((s, w) => s + w.raiders, 0), soldiers: RAID_PLAN.reduce((s, w) => s + w.soldiers, 0), puppets: RAID_PLAN.reduce((s, w) => s + w.puppets, 0) };
const regularHp = tot.raiders * R.hp + tot.soldiers * S.hp + tot.puppets * PU.hp;
ok('Э-1', PICKUPS.medkit.heal === 25 && mk === 8, `аптечка +${PICKUPS.medkit.heal}; всего ${mk} = ${mk * PICKUPS.medkit.heal} HP лечения (крылья: ${RAID_PLAN.filter((w) => w.medkits).map((w) => `${w.id} ${w.medkits}`).join(', ')})`);
const carry = (w, extra = 0) => (w.magazine + Math.min(AMMO[w.ammo].maxReserve, AMMO[w.ammo].maxReserve)) * eff(w.damage, w.piercing, B.armor) * w.pellets;
const need = (11 * PU.hp) / 0.6 + (B.hp / 0.9) / 0.9;
const carried = carry(K) + carry(V) + carry(M);
ok('Э-2', carried >= 1.5 * need, `переносимый запас на входе в логово (Шквал + Персиваль + Марсельеза, с капами, по броне Кукловода): ${carried} урона; потребность (11 кукол при 60 % попаданий + Кукловод при 90 %: силуэт 0,45 кл) ${need.toFixed(0)}; с секретом («Сулейман») +${carry(L)}; ящиков на Рейде ${cr}`);
const judgeFire = (regularHp + B.hp / 0.9) / (sus.judge * 0.85);
ok('Э-3', judgeFire <= 300, `одним «Судьёй»: чистое время огня по всему Рейду ${judgeFire.toFixed(0)} с (≤ 300 с) при 85 % попаданий; рядовых HP ${regularHp}`);
ok('Э-4', Object.values(AMMO).every((a) => a.maxReserve === null || a.maxReserve <= 150) && `/150`.length * 6 <= 36, `капы ≤ 150: резерв «/150» в строке подписки = 4 знака × 6 px = 24 px из 36 px лица ячейки «Патроны»`);
const d0 = bfs(...P.spawn, 0), d1 = bfs(...P.spawn, 1), at = (d, p) => d[p[1] * W + p[0]] >= 0;
ok('Э-5', at(d0, P.p1) && !at(d0, P.d1) && !at(d0, P.boss) && at(d1, P.p2) && !at(d1, P.boss) && at(full, P.boss) && at(full, P.evac) && PICKUPS.pass.tiers === 2,
  `пропуск яруса 1 достижим без замков; склад и логово минуя замки — нет; пропуск яруса 2 — после замка 1; Кукловод — только после замка 2; Точка эвакуации достижима; ярусов ${PICKUPS.pass.tiers}`);
ok('Э-6', RAID_SECRETS === 2 && (src.match(/id: '[a-z-]+', name:/g) || []).length === 2, `секретов ${RAID_SECRETS} (SPEC), в карте: ${(src.match(/id: '(depot|lair)-cache'/g) || []).length}`);
const lairPuppets = RAID_PLAN.filter((w) => w.id === 'lair' || w.id === 'boss').reduce((s, w) => s + w.puppets, 0);
ok('Э-7', tot.raiders === 10 && tot.soldiers === 6 && tot.puppets === 13 && tot.puppets - lairPuppets === PUPPET_INSURANCE_COUNT && lairPuppets === waveSum && RAID_PLAN.filter((w) => w.mandatory).reduce((s, w) => s + w.parSec, 0) === 440,
  `состав: рейдеры ${tot.raiders}, солдаты ${tot.soldiers}, куклы ${tot.puppets} (${lairPuppets} в логове + ${PUPPET_INSURANCE_COUNT} страхующих), Кукловод 1; пар обязательного маршрута 440 с + опционально 100 с`);

// Э-8: расстановка §8 в карте Рейда — состав по видам, клетки свободны, повторов
// нет, слот «Сулеймана» зарезервирован. Предложения §7.2 content перенёс в карту,
// поэтому сверяется САМА карта (raid-map.ts), а не список предложений.
const raidSpawns = [...raidSrc.matchAll(/kind: '(raider|soldier|puppet|puppeteer|item)', x: ([0-9.]+), y: ([0-9.]+)/g)].map((m) => `${m[2]},${m[3]}`);
const enemyCells = [...raidSrc.matchAll(/kind: '(raider|soldier|puppet|puppeteer)', x: ([0-9.]+), y: ([0-9.]+)/g)].map((m) => `${m[2]},${m[3]}`);
const itemCells = [...raidSrc.matchAll(/kind: 'item', x: ([0-9.]+), y: ([0-9.]+)/g)].map((m) => `${m[1]},${m[2]}`);
const problems = [];
for (const k of raidSpawns) {
  const [x, y] = k.split(',').map(Number);
  if (!passable(Math.floor(x), Math.floor(y))) problems.push(`(${k}) — стена`);
}
const dupCells = raidSpawns.filter((k, i) => raidSpawns.indexOf(k) !== i);
const byKind = {};
for (const m of raidSrc.matchAll(/kind: '(raider|soldier|puppet|puppeteer)'/g)) byKind[m[1]] = (byKind[m[1]] ?? 0) + 1;
const mapEnemies = enemyCells.length;
const mapTot = { raiders: byKind.raider ?? 0, soldiers: byKind.soldier ?? 0, puppets: byKind.puppet ?? 0 };
const suleimanSlot = itemCells.includes('26.5,4.5');
ok('Э-8', problems.length === 0 && dupCells.length === 0 && mapEnemies === 30 && mapTot.raiders === tot.raiders && mapTot.soldiers === tot.soldiers && mapTot.puppets === tot.puppets && suleimanSlot,
  `врагов в карте ${mapEnemies} (29 рядовых и Кукловод): рейдеры ${mapTot.raiders} (план ${tot.raiders}), солдаты ${mapTot.soldiers} (${tot.soldiers}), куклы ${mapTot.puppets} (${tot.puppets}); «Сулейман» — на месте ящика (26,5; 4,5)${suleimanSlot ? ' — слот есть' : ' — СЛОТА НЕТ'} (стволы ставит content, в карте пока временные ящики); все клетки свободны, повторов нет${problems.length ? '; ПРОБЛЕМЫ: ' + problems.join('; ') : ''}${dupCells.length ? '; ПОВТОРЫ: ' + dupCells.join(', ') : ''}`);

console.log('\n== R1. «Краковский пузырь — база Искр» (SUMWOLF-267/260, [К] §7Б — карта content) ==');
// Карта R1 — src/sim/data/krakow-map.ts (в raid-map.ts raid-1 не тронут: все
// регексы выше читают только его источник). Модель здесь — та же, что для
// raid-1: расстановка и клеточная геометрия по источнику, без sim.
const r1Src = readFileSync(new URL('../../src/sim/data/krakow-map.ts', import.meta.url), 'utf8');
const raidsSrc = readFileSync(new URL('../../src/sim/data/raids.ts', import.meta.url), 'utf8');
const mainSrc = readFileSync(new URL('../../src/main.ts', import.meta.url), 'utf8');
const R1_ROWS = [...r1Src.match(/const KRAKOW_ROWS: readonly string\[\] = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
if (R1_ROWS.length !== 40 || R1_ROWS.some((r) => r.length !== 40)) throw new Error('balance-smoke: сетка R1 не 40×40');
const r1LegendBody = r1Src.match(/const KRAKOW_LEGEND[^=]*= \{([\s\S]*?)\n\};/)[1];
const r1WallSigns = new Set(
  [...r1LegendBody.matchAll(/(?:'([^'])'|([A-Za-z])):\s*([A-Za-z_][A-Za-z0-9_]*|\d+)/g)]
    .filter(([, q, b, value]) => (value !== '0') && wallId(value) !== 0)
    .map(([, q, b]) => (q !== undefined ? q : b)),
);
if (r1WallSigns.size === 0 || !r1WallSigns.has('#')) throw new Error('balance-smoke: легенда R1 не распознана');
const r1Passable = (x, y) => x >= 0 && y >= 0 && x < 40 && y < 40 && !r1WallSigns.has(R1_ROWS[y][x]);
// Полотно двери — DOOR_TEXTURE (дверь МИСП: ворота форта) или DOOR_BASE (дверь базы Искр, SUMWOLF-270).
const R1_DOORS = [...r1Src.matchAll(/\{ x: (\d+), y: (\d+), axis: '(x|y)', texture: (DOOR_TEXTURE|DOOR_BASE), lockTier: (\d+) \}/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), texture: m[4], lockTier: Number(m[5]) }));
const r1Spawns = [...r1Src.matchAll(/kind: '(raider|soldier|puppet|puppeteer|preacher|item)', x: ([0-9.]+), y: ([0-9.]+)([^}]*)/g)].map((m) => ({ kind: m[1], cell: `${m[2]},${m[3]}`, x: Number(m[2]), y: Number(m[3]), tail: m[4] ?? '' }));
const r1Enemies = r1Spawns.filter((s) => s.kind !== 'item');
const r1ByKind = {};
for (const s of r1Enemies) r1ByKind[s.kind] = (r1ByKind[s.kind] ?? 0) + 1;
const r1Problems = [];
for (const s of r1Spawns) {
  const [cx, cy] = [Math.floor(s.x), Math.floor(s.y)];
  if (!r1Passable(cx, cy)) r1Problems.push(`(${s.cell}) — стена`);
  if (R1_DOORS.some((d) => d.x === cx && d.y === cy)) r1Problems.push(`(${s.cell}) — клетка двери`);
}
const r1DupCells = r1Spawns.map((s) => s.cell).filter((k, i, a) => a.indexOf(k) !== i);
const r1ItemCount = (id) => [...r1Src.matchAll(new RegExp(`item', x: [0-9.]+, y: [0-9.]+, spriteKey: [^\\n]*itemId: '${id}'`, 'g'))].length;
const r1WaveSum = PUPPET_WAVES.reduce((s, w) => s + w.count, 0);
const r1WaveTags = {};
for (const s of r1Spawns) { const w = s.tail.match(/wave: '([a-z0-9-]+)'/); if (w) r1WaveTags[w[1]] = (r1WaveTags[w[1]] ?? 0) + 1; }
const r1WaveSumTags = Object.values(r1WaveTags).reduce((s, v) => s + v, 0);
const r1Insurance = r1Spawns.filter((s) => /insurance: true/.test(s.tail)).length;
const r1FireCells = [[4, 10], [14, 8], [14, 14], [20, 16], [21, 16], [20, 17], [21, 17], [26, 8], [23, 26], [24, 26], [23, 27], [24, 27], [35, 17], [36, 17], [35, 18], [36, 18], [34, 4], [34, 5], [34, 6]];
const r1FireProblems = [];
for (const [fx, fy] of r1FireCells) {
  if (!r1Passable(fx, fy)) r1FireProblems.push(`(${fx},${fy}) — не свободна`);
  if (r1Spawns.some((s) => Math.floor(s.x) === fx && Math.floor(s.y) === fy)) r1FireProblems.push(`(${fx},${fy}) — занята спавном`);
  if (R1_DOORS.some((d) => d.x === fx && d.y === fy)) r1FireProblems.push(`(${fx},${fy}) — дверь`);
}
const r1Locks1 = R1_DOORS.filter((d) => d.lockTier === 1).map((d) => `${d.x},${d.y}`).sort().join(' ');
const r1Locks2 = R1_DOORS.filter((d) => d.lockTier === 2).map((d) => `${d.x},${d.y}`).sort().join(' ');
const r1RegKeys = [...raidsSrc.matchAll(/'(sumwolf-raid-1|krakow-bubble)'/g)].map((m) => m[1]);
// SUMWOLF-269: точка сборки своего реестра не держит — берёт RAID_MAPS/RAID1_ID из raids.ts;
// id raid-1 — литерал только в данных (тот же уходит в `start` и берёт «Одиночная игра»).
const mainOnRegistry = /import \{[^}]*\bRAID_MAPS\b[^}]*\} from '\.\/sim\/data\/raids'/.test(mainSrc) && !/\bconst RAIDS?\b/.test(mainSrc);
ok('R1-1', new Set(r1RegKeys).size === 2 && /RAID1_ID = 'sumwolf-raid-1'/.test(raidsSrc) && mainOnRegistry,
  `реестр RAID_MAPS (data, raids.ts): {${[...new Set(r1RegKeys)].join(', ')}}, RAID1_ID = 'sumwolf-raid-1'; main.ts — без своего реестра, берёт RAID_MAPS из raids.ts (SUMWOLF-160/269)`);
ok('R1-2', r1Enemies.length === 41 && r1ByKind.raider === 30 && r1ByKind.soldier === 10 && r1ByKind.preacher === 1 && (r1ByKind.puppet ?? 0) === 0 && (r1ByKind.puppeteer ?? 0) === 0 && r1Problems.length === 0 && r1DupCells.length === 0,
  `состав [К] §7Б.3 → R1-ПР (302 §3.1/§5): 40 рядовых и Проповедник — Искры (raider) ${r1ByKind.raider} (18 постов + 10 охраны логова + 2 канцелярии), элита в броне Доминиона (soldier) ${r1ByKind.soldier} (9 постов + «старейшина» зал-2), босс preacher ${r1ByKind.preacher}; куклы (puppet) и Кукловод (puppeteer) на R1 не спавнятся — 0; все клетки свободны и не дверные, повторов нет${r1Problems.length ? '; ПРОБЛЕМЫ: ' + r1Problems.join('; ') : ''}${r1DupCells.length ? '; ПОВТОРЫ: ' + r1DupCells.join(', ') : ''}`);
// R1-ПР-1 (302 §6): HP логова целиком (босс + охрана логова + «страхующие»-
// канцелярия) против кукольной базы 1200 + 13 × 24 = 1512; дрейф ≤ 10 %.
// Логово в статике: босс + Искры с тегом волны (11 охранниц) + канцелярия
// (2 Искры без тега в области секрета «Канцелярия топливного склада»).
const r1Office = r1Src.match(/id: 'fuel-office'[\s\S]*?area: \{ x: (\d+), y: (\d+), w: (\d+), h: (\d+) \}/);
if (r1Office === null) throw new Error('balance-smoke: секрет «Канцелярия топливного склада» не распознан (R1-ПР-1)');
const r1InOffice = (s) => { const cx = Math.floor(s.x), cy = Math.floor(s.y); return cx >= +r1Office[1] && cx < +r1Office[1] + +r1Office[3] && cy >= +r1Office[2] && cy < +r1Office[2] + +r1Office[4]; };
const r1Lair = r1Spawns.filter((s) => (s.kind === 'raider' || s.kind === 'soldier') && (/wave: '/.test(s.tail) || r1InOffice(s)));
const r1LairHp = ENEMIES.preacher.hp + r1Lair.reduce((sum, s) => sum + ENEMIES[s.kind].hp, 0);
const r1LairBase = ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp;
const r1LairDrift = (r1LairHp - r1LairBase) / r1LairBase;
ok('R1-2b', r1Lair.length === 13 && r1LairHp === 1615 && r1LairDrift <= 0.10,
  `R1-ПР-1 (302 §6): HP логова целиком — босс ${ENEMIES.preacher.hp} + охрана и канцелярия ${r1LairHp - ENEMIES.preacher.hp} (10 raider + 1 soldier охраны, 2 raider канцелярии) = ${r1LairHp} против кукольной базы ${r1LairBase} (1200 + 13 × 24) — дрейф ${(r1LairDrift * 100).toFixed(1)} % ≤ 10 %; тел в логове ${r1Lair.length}`);
ok('R1-3', r1WaveTags['ante-room'] === 3 && r1WaveTags['wave-1'] === 3 && r1WaveTags['wave-2'] === 3 && r1WaveTags['wave-3'] === 2 && r1WaveSumTags === r1WaveSum && r1Insurance === 0,
  `теги волн охраны логова — МАРКЕРЫ ГРУПП по PUPPET_WAVES (302 §3.3, не приказы: охрана активна с первого кадра): ante-room «Галерея» 3 + wave-1 3 + wave-2 3 (2 raider + soldier «старейшина») + wave-3 2 = ${r1WaveSumTags} = ${r1WaveSum}; «страхующих» (insurance) на R1 ${r1Insurance} — поле кукольное, канцелярия — 2 Искры без тега`);
ok('R1-4', R1_DOORS.length === 13 && r1Locks1 === '18,12 18,29 25,33' && r1Locks2 === '34,23 34,33' && PICKUPS.pass.tiers === 2,
  `дверей ${R1_DOORS.length} (5 запертых): ярус 1 — ${r1Locks1} (ворота базы и выход склада), ярус 2 — ${r1Locks2} (вход и выход штаба) — [К] §7Б.2; ярусов ${PICKUPS.pass.tiers}`);
// DESIGN §2.5.1: база Искр не получает знаков МИСП — 12 дверей базы DOOR_BASE, ворота форта МИСП (9,34) — DOOR_TEXTURE.
const r1BaseDoors = R1_DOORS.filter((d) => d.texture === 'DOOR_BASE').length;
const r1FortGate = R1_DOORS.find((d) => d.x === 9 && d.y === 34);
ok('R1-4b', R1_DOORS.length === 13 && r1BaseDoors === 12 && r1FortGate?.texture === 'DOOR_TEXTURE',
  `полотна дверей (SUMWOLF-270): DOOR_BASE — ${r1BaseDoors} (база Искр, без знаков МИСП), DOOR_TEXTURE — ворота форта МИСП (9,34): ${r1FortGate?.texture}`);
ok('R1-5', r1ItemCount('medkit') === 9 && r1ItemCount('ammoCrate') === 28 && r1ItemCount('pass') === 2 &&
  ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => r1ItemCount(w) === 1),
  `груз [К] §7Б.3: аптечек ${r1ItemCount('medkit')}, ящиков ${r1ItemCount('ammoCrate')} (13 по крыльям + 1 в секрете 1 = 14, плюс 14 маршрутных дропов), стволов 5 по одному («Шквал» дом 1, «Марсельеза» дом 5, «Персиваль» вход складского ряда, «Птица Рух» канцелярия, «Сулейман» кран-балка), пропусков 2`);
ok('R1-6', r1Src.includes("id: 'watchtower-top', name: 'Площадка вышки', area: { x: 19, y: 2, w: 2, h: 2 }") &&
  r1Src.includes("id: 'fuel-office', name: 'Канцелярия топливного склада', area: { x: 27, y: 29, w: 3, h: 4 }"),
  `секретов [К] §7Б.2: «Площадка вышки» (19..20; 2..3) и «Канцелярия топливного склада» (27..29; 29..32)`);
ok('R1-7', r1Src.includes('KRAKOW_SPAWN_LEAD: RaidPlayerSpawn = { x: 4.5, y: 35.5') && [...r1Src.matchAll(/\{ x: [0-9.]+, y: 3[56]\.5, angle: [^}]+\}/g)].length === 5 &&
  r1Src.includes('KRAKOW_EVAC: EvacPos = { x: 5.5, y: 37.5 }'),
  `Точки входа ×5 во дворе форта ((4,35), (5,35), (6,35), (4,36), (6,36), [0] — (4.5; 35.5), ОТ-1); Точка эвакуации (5.5; 37.5)`);
const r1SparkKinds = [...r1Src.matchAll(/kind: '(raider|soldier|puppet|puppeteer|item)',[^}]*spark: true/g)].map((m) => m[1]);
const r1Sparks = r1SparkKinds.length;
ok('R1-8', r1FireProblems.length === 0 && r1Sparks === 40 && r1SparkKinds.every((k) => k === 'raider' || k === 'soldier') &&
  r1Src.includes('KRAKOW_FIRE_RECTS: readonly CellRect[]') && [...r1Src.matchAll(/\{ x: \d+, y: \d+, w: \d+, h: \d+ \}, \/\/|x: \d+, y: \d+, w: \d+, h: \d+/g)].length > 0,
  `очаги [К] §7Б.4 в данных (KRAKOW_FIRE_RECTS → fire, ${r1FireCells.length} клеток, 8 очагов) свободны: ни спавна, ни двери; Искр со spark: true — ${r1Sparks} (30 raider + 10 soldier: посты §7Б.3 + охрана логова + канцелярия, FIRE.affects — в пузыре все Искры, ст. 1618), Проповедник — без флага, кукол нет${r1FireProblems.length ? '; ПРОБЛЕМЫ: ' + r1FireProblems.join('; ') : ''}`);

console.log(`\nBALANCE CHECK: ${fails === 0 ? 'PASS' : 'FAIL'} (${oks} ok, ${fails} failed)`);
process.exit(fails === 0 ? 0 : 1);
