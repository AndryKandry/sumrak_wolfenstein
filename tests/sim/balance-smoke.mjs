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
 *
 * Секции R3/R4 (SUMWOLF-343, [К]-спека Ф4 §10 `dev-report/sumwolf247-f4-r3-r4-
 * spec-2026-12-08.md`) добавили сборку карт: vite lib собирает highland/ural
 * (фабрика карты = validateRaidData, ошибка данных роняет смоук) плюс
 * world/rays — читатели слоёв высот и лучи для BFS-маршрутов и geo-проб [К].
 * Секции R8/R9 (SUMWOLF-364, порция 2 `dev-report/sumwolf247-f4-portion2-spec-
 * 2026-12-08.md`) — то же для corsair-ship/hiroshima; правило 349 порции — BFS
 * замков с ЛЮБЫМ падением (неограниченный спуск, §3.3), кромки-падения
 * (R8-ВС-2/R9-ВС-2 — «fall-smoke» в спеке) — tests/sim/fall-smoke.mjs.
 * Сим-логика по-прежнему не запускается (никакого stepSim): геометрия —
 * статические слои, модели — [К]-формулы спеки §5.4/§6 (риг game-designer
 * `tmp/gd-f4/balance.mjs`, порция 2 — `tmp/gd-f4b/`). Поведенческие критерии
 * §10 (R4-ВС-5/R8-ВС-5 — пост не покидает кромку, Ф4-ПСТ-2 — пост на посту,
 * R3-ДС-3/R4-КР-3 — щит в бою, Ф4-В-15b — очередь) — смоуки sim (post/fall/ai),
 * здесь только числа данных (GUARD_SHIELD, POST).
 *
 * Всего проверок 149: блоки §8 [К]-спеки (ID/Т/И/О/П/В/Э; О-19b — SUMWOLF-194),
 * карта R1 (R1-1..R1-8b: §7Б и R1-ПР SUMWOLF-302), общие Ф4 (ИНВ-1/4/5/7,
 * В-1/В-3/В-4, Э-2/Э-3, GUARD_SHIELD, ПСТ-1 — SUMWOLF-360), карты R3/R4
 * (R3-1..R3-ВС-3/ДС-2/ГР, R4-1..R4-ВС-4/КР-2/СК; Т-3, 349), карты R8/R9
 * (R8-1..R8-ВС-4/ЗМ/О-17/КС/ГР/КП, R9-1..R9-ВС-5/ОК-1/2/О-17/ОХ/ПЧ/ГП;
 * Ф4-Т-3, 364) и Т-0.
 *
 * О-19b (SUMWOLF-180/194, спека §4.7): перезарядка стартует выстрелом,
 * опустошившим обойму, тем же тиком — интервал между обоймами = max(cd, reload).
 * Модели ttk()/sustained()/heatSim()/autoFire() считают по этому правилу;
 * поведенческая проверка (сим) — tests/sim/ai/blocks/auto-reload.mjs.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { TICKS_PER_SEC, TIMER, PLAYER, COMBAT, AMMO, WEAPONS, PERSEUS, PERSEUS_SCHEMES, CLASSES, CLASS_LOADOUT,
  SHIELD_OF_POWER, ADRENALINE, ENGINEER_DEVICE, AURA, INJECTORS, SCOUT, ENEMIES, PUPPETEER, PUPPET_WAVES, POST,
  PUPPET_INSURANCE_COUNT, PICKUPS, RAID_PLAN, RAID_SECRETS, SCALE, ENEMY_FIRE, ENEMY_BODY_RADIUS,
  HEIGHTS, FALL, RAMPS, DOORS, DIFFICULTY, GUARD_SHIELD } from '../../src/sim/data/stats.ts';
import { TICK_HZ } from '../../src/sim/tick.ts';
import { perseusFailTicks } from './ai/tools.mjs';
import { ENEMY_KINDS } from './frame-invariants.mjs';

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
const highlandSrc = readFileSync(new URL('../../src/sim/data/highland-map.ts', import.meta.url), 'utf8');
const uralSrc = readFileSync(new URL('../../src/sim/data/ural-map.ts', import.meta.url), 'utf8');
const enemyKinds = [...typesSrc.matchAll(/export type EnemyKind =\s*([^;]+);/g)].flatMap((m) => [...m[1].matchAll(/'([a-z-]+)'/g)].map((q) => q[1])).sort();
// Дубль контракта в frame-invariants.mjs (ENEMY_KINDS, без импорта типов) — под
// гардом: расползётся молча — упадёт здесь (ревью 343).
const spawnedKinds = [...new Set([...raidSrc.matchAll(/kind: '([a-z-]+)'/g), ...krakowSrc.matchAll(/kind: '([a-z-]+)'/g),
  ...highlandSrc.matchAll(/kind: '([a-z-]+)'/g), ...uralSrc.matchAll(/kind: '([a-z-]+)'/g)].map((m) => m[1]))].filter((k) => k !== 'item').sort();
ok('ID-4', same(Object.keys(ENEMIES).slice().sort(), enemyKinds) && same(enemyKinds, ENEMY_KINDS.slice().sort()) && spawnedKinds.every((k) => enemyKinds.includes(k)), `враги = EntityKind (${enemyKinds.join(', ')}): ENEMIES, типы (types.ts) и дубль смоуков (frame-invariants ENEMY_KINDS) совпадают; спавны всех четырёх карт реестра (raid-1, R1, R3, R4) — из ENEMIES (${spawnedKinds.join(', ')})`);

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
const R1_DOOR_TIERS = { '9,5': 0, '25,6': 0, '5,16': 0, '20,27': 0, '16,8': 1, '16,22': 2 };
function bfs(sx, sy, openTier) {
  const dist = new Int32Array(W * H).fill(-1); const q = [[sx, sy]]; dist[sy * W + sx] = 0;
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; const k = ny * W + nx;
      const tier = R1_DOOR_TIERS[`${nx},${ny}`] ?? 0;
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

// ============================================================================
// SUMWOLF-343. Ф4 — общие правила R3/R4 и карты «Горная стоянка Северных
// горцев» (R3, [К] §4) и «Уральский бункер Скар’ло Дей» (R4, [К] §5) по
// [К]-спеке SUMWOLF-247 §8.3/§10 (dev-report/sumwolf247-f4-r3-r4-spec-
// 2026-12-08.md). Карты — content (cc824cb + ревью Ф4-2: стены «ставки»;
// уступ 349). Сборка карт — vite lib (как heights-smoke): фабрика карты —
// validateRaidData, ошибка данных роняет смоук; слои высот — компилятор
// (compileHeightSectors), не копия. Сим-логики нет: BFS — правило Ступени
// isPassableCell (world.ts), LOS — lineClear/rayHitsCircle (rays.ts),
// модели времени — [К]-формулы спеки §5.4/§6 (риг game-designer
// tmp/gd-f4/balance.mjs — источник чисел §6). Поведенческие критерии §10
// (R4-ВС-5 «пост не покидает кромку ≥ 90 % тиков», боевые пробы щита
// R3-ДС-3/R4-КР-3) — смоуки sim (fall/ai); здесь числа данных.
// ============================================================================
console.log('\n== Ф4. Общие правила R3/R4/R8/R9: Ступень, просвет, рампы, профили, модели ([К] §8.3/§10; SUMWOLF-341/342/360) ==');
const R34_OUT = fileURLToPath(new URL('../../tmp/sim-balance', import.meta.url));
await build({
  configFile: false,
  root: fileURLToPath(new URL('../..', import.meta.url)),
  logLevel: 'warn',
  build: {
    outDir: R34_OUT,
    emptyOutDir: true,
    lib: {
      entry: {
        world: 'src/sim/world.ts',
        rays: 'src/sim/rays.ts',
        highlandMap: 'src/sim/data/highland-map.ts',
        uralMap: 'src/sim/data/ural-map.ts',
        corsairMap: 'src/sim/data/corsair-ship-map.ts',
        hiroshimaMap: 'src/sim/data/hiroshima-map.ts',
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.mjs`,
    },
  },
});
const r34 = {};
for (const name of ['world', 'rays', 'highlandMap', 'uralMap', 'corsairMap', 'hiroshimaMap']) {
  r34[name] = await import(pathToFileURL(resolve(R34_OUT, `${name}.mjs`)).href);
}
const { isPassableCell, isBlockedCell, floorLowAt, floorHAt, ceilHAt } = r34.world;
const { lineClear, rayHitsCircle } = r34.rays;
const H3 = r34.highlandMap.createHighlandRaidMap();
const U4 = r34.uralMap.createUralRaidMap();
const C8 = r34.corsairMap.createCorsairShipRaidMap();
const C9 = r34.hiroshimaMap.createHiroshimaRaidMap();

/** Урон Падения ([К] FALL): floor((перепад − ПАД-1) × 3 / 2) HP, с Бронёй, без ×СЛ-1. */
const fallDmg = (drop) => Math.max(0, Math.floor(((drop - FALL.damageThresholdUnits) * FALL.damagePerTwoUnits) / 2));
/**
 * BFS по правилу пути (world.isPassableCell, Ступень 3, пол клетки — интервалом).
 * `allowFall` — кромки-падения ≤ ПАД-4 (24 ед.) к клетке с просветом (спрыгивание
 * ИИ и прыжки оперативника); `anyFall` — ЛЮБЫМ падением: перепад вниз не
 * ограничен (правило 349 порции 2, [К] §3.3 — замок не обходится падением ни
 * каким; цель честного BFS — только !isBlockedCell, ревью 343); запертая дверь
 * (lockTier > openTier) — стена.
 * Кромка — ребро между ДВУМЯ СВОБОДНЫМИ клетками (ревью 343: у стены слои
 * всегда (0, 16), без гарда «перепад до стены» открывал проход сквозь неё) и
 * не с рампы (рампа непрерывна — сход со склона даёт Ступень, не падение).
 * Возвращает { dist, prev } — prev для пересчёта пересечений дверей маршрута.
 */
function bfsH(data, sx, sy, openTier, allowFall = false, anyFall = false) {
  const m = data.map, W = m.width, H = m.height;
  const tierOf = new Map(data.doors.map((d) => [d.y * W + d.x, d.lockTier]));
  const dist = new Int32Array(W * H).fill(-1);
  const prev = new Int32Array(W * H).fill(-1);
  const rampAt = (i) => m.rampId?.[i] ?? 0;
  const q = [[sx, sy]];
  dist[sy * W + sx] = 0;
  while (q.length) {
    const [x, y] = q.shift();
    const i = y * W + x;
    if ((tierOf.get(i) ?? 0) > openTier) continue;
    const fLow = floorLowAt(m, x, y);
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (dist[n] >= 0 || (tierOf.get(n) ?? 0) > openTier) continue;
      let pass = isPassableCell(m, nx, ny, fLow, null, false, fLow);
      if (!pass && allowFall && !isBlockedCell(m, nx, ny, null) && rampAt(n) === 0 && rampAt(i) === 0) {
        const drop = fLow - floorHAt(m, nx, ny);
        if (drop > HEIGHTS.stepHeightUnits && (anyFall || drop <= FALL.aiDescendMaxDropUnits) &&
            ceilHAt(m, nx, ny) - floorHAt(m, nx, ny) >= HEIGHTS.minClearanceUnits) pass = true;
      }
      if (!pass) continue;
      dist[n] = dist[i] + 1;
      prev[n] = i;
      q.push([nx, ny]);
    }
  }
  return { dist, prev };
}
const legH = (data, a, b, openTier = 2, allowFall = false) => bfsH(data, a[0], a[1], openTier, allowFall).dist[b[1] * data.map.width + b[0]];
/**
 * Пересечения дверей на восстановленной ноге маршрута: дверь пересекается ВХОДОМ
 * в её клетку, стартовая клетка ноги не считается (из неё выходят) — ревью 343
 * (ворота поста на R3 и шлюз на R4 считаются и на входе, и на выходе).
 */
const doorSetOf = (data) => new Set(data.doors.map((d) => d.y * data.map.width + d.x));
const legDoors = (data, doorSet, a, b, openTier = 2, allowFall = false) => {
  const bfs = bfsH(data, a[0], a[1], openTier, allowFall);
  const end = b[1] * data.map.width + b[0];
  if (bfs.dist[end] < 0) return 0;
  const path = [];
  for (let i = end; i >= 0; i = bfs.prev[i]) path.push(i);
  return path.slice(0, -1).filter((i) => doorSet.has(i)).length;
};
/** Факты карты: состав, стражи, HP крыльев/логова, груз, кромки-падения, рампы, клетки спавнов. */
const r34Scan = (data, bossKind) => {
  const m = data.map, W = m.width;
  const rampAt = (i) => m.rampId?.[i] ?? 0;
  const enemies = data.spawns.filter((s) => s.kind !== 'item');
  const byKind = {};
  for (const e of enemies) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  const guards = enemies.filter((e) => e.guard === true);
  const posts = enemies.filter((e) => e.post === true);
  const itemPosts = data.spawns.filter((s) => s.kind === 'item' && s.post === true).length;
  const bossPosts = enemies.filter((e) => e.kind === bossKind && e.post === true).length;
  const lair = enemies.filter((e) => e.guard === true || e.kind === bossKind);
  const guardsHp = guards.reduce((t, e) => t + ENEMIES[e.kind].hp, 0);
  const lairHp = lair.reduce((t, e) => t + ENEMIES[e.kind].hp, 0);
  const wingsHp = enemies.reduce((t, e) => t + ENEMIES[e.kind].hp, 0) - lairHp;
  const items = (id) => data.spawns.filter((s) => s.kind === 'item' && s.itemId === id).length;
  let standing = 0, lowClear = 0, maxFloor = 0, maxCeil = 0;
  const floors = new Set();
  for (let i = 0; i < m.cells.length; i++) {
    if (m.cells[i] !== 0) continue;
    if (m.ceilH[i] - m.floorH[i] >= HEIGHTS.minClearanceUnits) standing++;
    if (m.floorH[i] > 0 && m.ceilH[i] - m.floorH[i] < HEIGHTS.minClearanceUnits) lowClear++;
    if (m.floorH[i] > maxFloor) maxFloor = m.floorH[i];
    if (m.ceilH[i] > maxCeil) maxCeil = m.ceilH[i];
    floors.add(m.floorH[i]);
  }
  const drops = new Map();
  let maxDrop = 0;
  for (let y = 0; y < m.height; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (m.cells[i] !== 0 || rampAt(i) !== 0 || m.ceilH[i] - m.floorH[i] < HEIGHTS.minClearanceUnits) continue;
    for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
      if (nx >= W || ny >= m.height) continue;
      const j = ny * W + nx;
      if (m.cells[j] !== 0 || rampAt(j) !== 0 || m.ceilH[j] - m.floorH[j] < HEIGHTS.minClearanceUnits) continue;
      const d = Math.abs(m.floorH[j] - m.floorH[i]);
      if (d <= HEIGHTS.stepHeightUnits) continue;
      drops.set(d, (drops.get(d) ?? 0) + 1);
      if (d > maxDrop) maxDrop = d;
    }
  }
  const dropStr = [...drops.entries()].sort((a, b) => a[0] - b[0]).map(([d, n]) => `${d}→${n}×${fallDmg(d)}`).join(' | ');
  const cellKey = (s) => `${Math.floor(s.x)},${Math.floor(s.y)}`;
  const spawnKeys = data.spawns.map(cellKey);
  const dupCells = spawnKeys.filter((k, i) => spawnKeys.indexOf(k) !== i);
  const badCells = data.spawns.filter((s) => m.cells[Math.floor(s.y) * W + Math.floor(s.x)] !== 0 ||
    data.doors.some((d) => d.x === Math.floor(s.x) && d.y === Math.floor(s.y)));
  // РАМП-1: подъём рампы ровно по градиенту Ступени; под дверью рампы нет.
  const rampBad = (m.ramps ?? []).filter((r) => Math.abs(r.to - r.from) !== HEIGHTS.stepHeightUnits * (r.axis === 'x' ? r.w : r.h) ||
    data.doors.some((d) => rampAt(d.y * W + d.x) !== 0));
  return { m, W, enemies, byKind, guards, posts, itemPosts, bossPosts, guardsHp, lair, lairHp, wingsHp, items, standing, lowClear, floors, maxFloor, maxCeil, drops, dropStr, maxDrop, dupCells, badCells, rampBad };
};
const h3 = r34Scan(H3, 'collector');
const u4 = r34Scan(U4, 'skarlo-king');
const h8 = r34Scan(C8, 'corsair-captain');
const h9 = r34Scan(C9, 'hiroshima-executioner');
const re34 = (dist, P, k, W) => dist[P[k][1] * W + P[k][0]] >= 0;
const los34 = (m, x0, y0, x1, y1) => lineClear(m, null, x0, y0, x1, y1);
const v = (x) => x.toFixed(1);
const minSpeed34 = Math.min(...Object.values(CLASSES).map((c) => c.speedPerSec)); // Воин Ордена, [К]

// ── модели [К] §5.4/§6 (риг tmp/gd-f4/balance.mjs; данные — ENEMIES/WEAPONS) ──
// Попадание: угол отклонения равномерен в ±σ; силуэт цели — оперативник 0,2 кл.
const pHit34 = (d, spreadDeg) => Math.min(1, ((Math.atan(PLAYER.hitRadius / d) * 180) / Math.PI) / spreadDeg);
/** Время до смерти стоящего оперативника classId от атаки вида kind, с (спека §5.4).
 * Кламп снизу — временем первого выстрела: цель может умереть за один цикл
 * (exp > HP), отрицательный хвост циклов время не укорачивает (ревью 343).
 * `ranged` — принудительно дальняя атака (виды с обеими: гарпунщик R8 —
 * «гарпун ≥ 12 с» и ближний ≥ 6 с считаются раздельно, [К] R8-ГР-4/ГР-5). */
const ttdClass = (classId, kind, dist, dmgPct = 100, ranged = false) => {
  const c = CLASSES[classId], e = ENEMIES[kind];
  const net = (dmg) => Math.max(1, Math.floor(dmg * (100 - c.armorPct) / 100));
  if (e.melee && !ranged) {
    const d = Math.max(1, Math.round(e.melee.damage * dmgPct / 100));
    const first = (e.reactionTicks + e.melee.windupTicks) / TICKS_PER_SEC;
    const cyc = (e.melee.windupTicks + e.melee.recoveryTicks) / TICKS_PER_SEC;
    return Math.max(first, first + (Math.ceil(c.maxHp / net(d)) - 1) * cyc);
  }
  const r = e.ranged;
  const d = Math.max(1, Math.round(r.damage * dmgPct / 100));
  const exp = r.burst * pHit34(dist, r.spreadDeg) * net(d);
  const cyc = (r.windupTicks + r.burstIntervalTicks * (r.burst - 1) + r.recoveryTicks) / TICKS_PER_SEC;
  const first = (e.reactionTicks + r.windupTicks) / TICKS_PER_SEC;
  return Math.max(first, first + (c.maxHp / exp - 1) * cyc);
};
const ttdMin = (kind, dist, dmgPct = 100, ranged = false) => Math.min(...Object.keys(CLASSES).map((k) => ttdClass(k, kind, dist, dmgPct, ranged)));
/** Чистое время обоймы ствола по телу (hp, armor) — 100 % попаданий, О-19b: max(cd, reload). */
const magTime34 = (w, hp, armor) => {
  const dmg = Math.max(1, w.damage - Math.max(0, armor - w.piercing)) * w.pellets;
  const n = Math.ceil(hp / dmg);
  return ((n - 1) * w.cooldownTicks + Math.floor((n - 1) / w.magazine) * Math.max(w.cooldownTicks, w.reloadTicks)) / TICKS_PER_SEC;
};
/** [К] Э-3: чистое время огня «Судьёй» по всем врагам карты (100 % попаданий), с. */
const judgeAll34 = (data) => {
  const counts = {};
  for (const e of data.spawns.filter((s) => s.kind !== 'item')) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  return Object.entries(counts).reduce((t, [k, n]) => t + n * magTime34(WEAPONS.judge, ENEMIES[k].hp, ENEMIES[k].armor), 0);
};
/** [К] В-3: логово «Персивалем» при 40 % огня по цели — босс + охрана (HP), с. */
const lairPers34 = (guardsHp, bossKind) => {
  const w = WEAPONS.persival;
  const boss = ENEMIES[bossKind];
  const bossT = magTime34(w, boss.hp, boss.armor);
  const guardsT = (guardsHp / eff(w.damage, w.piercing, boss.armor)) * (w.cooldownTicks / TICKS_PER_SEC);
  return (bossT + guardsT) / 0.4;
};

ok('Ф4-ИНВ-1', HEIGHTS.stepHeightUnits === 3 && RAMPS.maxRisePerCellUnits === 3 && RAMPS.maxJointStepUnits === 3 &&
  /const STEP_UNITS = 3;/.test(raidSrc) && /const RAMP_MAX_RISE = 3;/.test(raidSrc) && /const RAMP_MAX_JOINT = 3;/.test(raidSrc) &&
  !/stepHeightUnits/.test(highlandSrc + uralSrc),
  'Ступень одна на все карты ([К] §8.2: per-map override не вводится — 0 новых клеток и 19 боковых срезов рамп, R1 уже пересчитан): HEIGHTS.stepHeightUnits = RAMPS.maxRisePerCellUnits = RAMPS.maxJointStepUnits = дубль STEP_UNITS/RAMP_* в raid-map.ts = 3; поля override в картах R3/R4 — 0');
ok('Ф4-ИНВ-4', h3.lowClear === 0 && u4.lowClear === 0 && h8.lowClear === 0 && h9.lowClear === 6 &&
  H3.map.floorH[2 * h3.W + 24] === 52 && H3.map.ceilH[2 * h3.W + 24] === 72 &&
  U4.map.floorH[24 * u4.W + 15] === 48 && U4.map.ceilH[24 * u4.W + 15] === 64 &&
  C8.map.floorH[23 * h8.W + 17] === 64 && C8.map.ceilH[23 * h8.W + 17] === 80,
  `потолок ≥ пол + 16 над любым поднятым полом ([К] ВЫ-3; нарушений 0 на R3/R4/R8 — находка прогона: галерея 52 с «небом» 64 непроходима); галерея зала R3 52/72 (просвет 20), площадка вышки R4 48/64 (просвет 16), глаз с галереи 60 < 64; воронье гнездо R8 64/80 (просвет 16 — гнездо 72 < 80); на R9 низкий просвет ровно у 6 щелей-окон — законные непроходимые клетки (окно (F+7, F+14), ADR-0008 п. 4/18; список — Ф4-ИНВ-7/R9-ОК-1)`);
ok('Ф4-ИНВ-5', h3.rampBad.length === 0 && u4.rampBad.length === 0 && h8.rampBad.length === 0 && h9.rampBad.length === 0,
  `рампы ([К] РАМП-1 = Ступень): R3 — 6 прорезей градиентом 3 ед/кл (0→12→24→36, две на террасу), R4 — 2 пандуса (1→16 потолок 40, 17→32) градиентом 3, R8 — сходня (32→17, 3 кл шириной), рампа люка (17→32) и рампа трюма (1→16), R9 — западная (17→32), восточная (1→16) и рампа-выход из ямы (1→16); под дверями рамп нет — РАМП-1/РАМП-2 держатся валидатором (сборка карты здесь)`);
// Ф4-ИНВ-7 (порция 2, [К] §10 — впервые нагружен): окна — только щели (F+7, F+14)
// при F ∈ {16, 32} на R9; на R3/R4/R8 очагов и окон нет. Список — ровно 6 клеток.
const r9WinCells = [];
for (let i = 0; i < C9.map.cells.length; i++) {
  if (C9.map.cells[i] === 0 && C9.map.floorH[i] > 0 && C9.map.ceilH[i] - C9.map.floorH[i] < HEIGHTS.minClearanceUnits) {
    r9WinCells.push(`${i % h9.W},${Math.floor(i / h9.W)}:${C9.map.floorH[i]}/${C9.map.ceilH[i]}`);
  }
}
ok('Ф4-ИНВ-7', H3.map.fire === undefined && U4.map.fire === undefined && C8.map.fire === undefined &&
  H3.fireSectors === undefined && U4.fireSectors === undefined && C8.fireSectors === undefined && h8.lowClear === 0 &&
  JSON.stringify(r9WinCells.slice().sort()) === JSON.stringify(['10,24:39/46', '11,24:39/46', '14,14:23/30', '15,14:23/30', '16,14:23/30', '9,24:39/46']),
  `Ф4-ИНВ-7 порции 2 ([К] §10): очагов Ауры огня на R3/R4/R8 нет (огонь — Аура Искр R1), значит и окон-проёмов ауры нет — на R8 окон нет вовсе (низкий просвет 0; идентичность корабля — не окна, §4.3); окна впервые на R9 — ровно 6 щелей (F+7, F+14) при F ∈ {16, 32}: верхние (9..11; 24) = (39, 46), средние (14..16; 14) = (23, 30) — телу непроходимы, глазу с пола F прозрачны (детали — R9-ОК-1/2)`);
const sp34 = Object.fromEntries(Object.entries(ENEMIES).map(([k, e]) => [k, e.speedPerSec]));
ok('Ф4-В-4', sp34.puppet === 3.3 && sp34['hiroshima-hunter'] === 3.1 && sp34['skarlo-bruiser'] === 2.6 && sp34.corsair === 2.4 &&
  sp34.raider === 2.2 && sp34.highlander === 2.0 && sp34['corsair-harpooner'] === 2.0 && sp34.skarlo === 1.9 &&
  sp34['hiroshima-torturer'] === 1.9 && sp34.soldier === 1.8 && sp34['skarlo-rail'] === 1.8 && sp34['highlander-gunner'] === 1.6 &&
  sp34.collector === 1.2 && sp34['skarlo-king'] === 1.2 && sp34['corsair-captain'] === 1.2 && sp34['hiroshima-executioner'] === 1.2 &&
  sp34.puppeteer === 1.2 && sp34.preacher === 1.2 &&
  sp34.puppet > sp34['hiroshima-hunter'] && sp34['hiroshima-hunter'] > sp34['skarlo-bruiser'] && sp34['skarlo-bruiser'] > sp34.corsair &&
  sp34.corsair > sp34.raider && sp34.raider > sp34.highlander && sp34.highlander === sp34['corsair-harpooner'] &&
  sp34.highlander > sp34.skarlo && sp34.skarlo === sp34['hiroshima-torturer'] && sp34.skarlo > sp34.soldier &&
  sp34['highlander-gunner'] < sp34.soldier &&
  Math.max(sp34.collector, sp34['skarlo-king'], sp34['corsair-captain'], sp34['hiroshima-executioner'], sp34.puppeteer, sp34.preacher) === 1.2,
  `порядок скоростей [К] §6.5 порции 2 (инвариант В-4 «кукла > рейдер > солдат > босс» не нарушен): кукла 3,3 > охотник 3,1 > ближник Скар’ло 2,6 > корсар 2,4 > рейдер 2,2 > горец = гарпунщик 2,0 > стрелок Скар’ло = палач 1,9 > солдат и рельса 1,8 > пулемётчик 1,6 > боссы (коллекционер/король/Капитан/Главный палач/Кукловод/Проповедник) 1,2`);
// Ф4-В-1 (§10): время до смерти ЛЮБОГО класса от каждого нового вида ≥ границ
// В-1 (рейдер-тип 6 с, солдат-тип 12 с, босс 10 с) на «Глубине»; ≥ 4,0 с на
// «Затмении». Дистанции — худшие из таблиц §6.2/§6.3. Модель — [К] §5.4.
// Гарпунщик (обе атаки) — дальняя считается отдельно ([К] R8-ГР-5 «гарпун ≥ 12»).
const v1Rows = [['highlander', 8, 12], ['highlander-gunner', 6, 12], ['skarlo', 8, 12], ['skarlo-rail', 12, 12], ['skarlo-bruiser', 1, 6], ['collector', 6, 10], ['skarlo-king', 6, 10],
  ['corsair', 2, 6], ['corsair-harpooner', 6, 12, true], ['corsair-captain', 6, 10], ['hiroshima-hunter', 1, 6], ['hiroshima-torturer', 1, 6], ['hiroshima-executioner', 6, 10]];
ok('Ф4-В-1', v1Rows.every(([k, d, lo, ranged]) => ttdMin(k, d, DIFFICULTY.depth.enemyDamagePct, ranged === true) >= lo) &&
  near(ttdMin('highlander', 8), 12.2, 0.05) && near(ttdMin('highlander-gunner', 6), 14.4, 0.05) &&
  near(ttdMin('skarlo', 8), 13.3, 0.05) && near(ttdMin('skarlo-rail', 12), 12.7, 0.05) &&
  near(ttdMin('skarlo-bruiser', 1), 7.1, 0.05) && near(ttdMin('collector', 6), 12.0, 0.05) && near(ttdMin('skarlo-king', 6), 12.2, 0.05) &&
  near(ttdMin('corsair', 2), 7.4, 0.05) && near(ttdMin('corsair-harpooner', 6, DIFFICULTY.depth.enemyDamagePct, true), 13.3, 0.05) &&
  near(ttdMin('corsair-captain', 6), 12.0, 0.05) && near(ttdMin('hiroshima-hunter', 1), 7.0, 0.05) &&
  near(ttdMin('hiroshima-torturer', 1), 7.9, 0.05) && near(ttdMin('hiroshima-executioner', 6), 12.2, 0.05),
  `время до смерти (минимум по классам — Разведчик 70 HP без брони), «Глубина»: горец 8 кл ${ttdMin('highlander', 8).toFixed(1)} ≥ 12 (R3-ГР-5), пулемётчик 6 кл ${ttdMin('highlander-gunner', 6).toFixed(1)} ≥ 12, стрелок 8 кл ${ttdMin('skarlo', 8).toFixed(1)} ≥ 12 (R4-СК-5), рельса 12 кл ${ttdMin('skarlo-rail', 12).toFixed(1)} ≥ 12 — dmg 15 по поправке спеки (модель 16 давала 11,8), ближник ${ttdMin('skarlo-bruiser', 1).toFixed(1)} ≥ 6, коллекционер 6 кл ${ttdMin('collector', 6).toFixed(1)} ≥ 10 (R3-ДС-1), король ${ttdMin('skarlo-king', 6).toFixed(1)} ≥ 10 (R4-КР-1); корсар 2 кл ${ttdMin('corsair', 2).toFixed(1)} ≥ 6 (R8-КС-5), гарпун 6 кл ${ttdMin('corsair-harpooner', 6, DIFFICULTY.depth.enemyDamagePct, true).toFixed(1)} ≥ 12 (R8-ГР-5 — дальняя атака вида с обеими; телеграф 1,1 с входит в первый выстрел), Капитан ${ttdMin('corsair-captain', 6).toFixed(1)} ≥ 10 (R8-КП-1); охотник вплотную ${ttdMin('hiroshima-hunter', 1).toFixed(1)} ≥ 6 (R9-ОХ-3), палач ${ttdMin('hiroshima-torturer', 1).toFixed(1)} ≥ 6 (R9-ПЧ-3), Главный палач ${ttdMin('hiroshima-executioner', 6).toFixed(1)} ≥ 10 (R9-ГП-1) — все = таблицам §6.2/§6.3`);
ok('Ф4-В-1b', v1Rows.every(([k, d, , ranged]) => ttdMin(k, d, DIFFICULTY.eclipse.enemyDamagePct, ranged === true) >= 4.0),
  `нижняя граница «Затмения» (СЛ-1 150 %) ≥ 4,0 с: ${v1Rows.map(([k, d, , ranged]) => `${k} ${ttdMin(k, d, DIFFICULTY.eclipse.enemyDamagePct, ranged === true).toFixed(1)}`).join(', ')}`);
ok('Ф4-В-3', lairPers34(h3.guardsHp, 'collector') >= 45 && lairPers34(h3.guardsHp, 'collector') <= 75 &&
  lairPers34(u4.guardsHp, 'skarlo-king') >= 45 && lairPers34(u4.guardsHp, 'skarlo-king') <= 75 &&
  lairPers34(h8.guardsHp, 'corsair-captain') >= 45 && lairPers34(h8.guardsHp, 'corsair-captain') <= 75 &&
  lairPers34(h9.guardsHp, 'hiroshima-executioner') >= 45 && lairPers34(h9.guardsHp, 'hiroshima-executioner') <= 75 &&
  magTime34(WEAPONS.judge, ENEMIES.collector.hp, ENEMIES.collector.armor) <= 120 &&
  magTime34(WEAPONS.judge, ENEMIES['skarlo-king'].hp, ENEMIES['skarlo-king'].armor) <= 120 &&
  magTime34(WEAPONS.judge, ENEMIES['corsair-captain'].hp, ENEMIES['corsair-captain'].armor) <= 120 &&
  magTime34(WEAPONS.judge, ENEMIES['hiroshima-executioner'].hp, ENEMIES['hiroshima-executioner'].armor) <= 120 &&
  near(lairPers34(h3.guardsHp, 'collector'), 47.9, 0.1) && near(lairPers34(u4.guardsHp, 'skarlo-king'), 46.7, 0.1) &&
  near(lairPers34(h8.guardsHp, 'corsair-captain'), 48.4, 0.1) && near(lairPers34(h9.guardsHp, 'hiroshima-executioner'), 49.9, 0.1),
  `бой с боссом ([К] §6.3, модель «Персиваля» при 40 % огня по цели): R3 босс ${(magTime34(WEAPONS.persival, ENEMIES.collector.hp, ENEMIES.collector.armor) / 0.4).toFixed(1)} с, с охраной (${h3.guardsHp} HP) ${lairPers34(h3.guardsHp, 'collector').toFixed(1)} с; R4 с охраной (${u4.guardsHp} HP) ${lairPers34(u4.guardsHp, 'skarlo-king').toFixed(1)} с; R8 с охраной (${h8.guardsHp} HP) ${lairPers34(h8.guardsHp, 'corsair-captain').toFixed(1)} с; R9 с охраной (${h9.guardsHp} HP) ${lairPers34(h9.guardsHp, 'hiroshima-executioner').toFixed(1)} с — рамка 45–75 (щита у Капитана и Главного палача нет — рамка держится одной охраной, §7); «Судьёй» R3 ${magTime34(WEAPONS.judge, ENEMIES.collector.hp, ENEMIES.collector.armor).toFixed(1)} / R4 ${magTime34(WEAPONS.judge, ENEMIES['skarlo-king'].hp, ENEMIES['skarlo-king'].armor).toFixed(1)} / R8 ${magTime34(WEAPONS.judge, ENEMIES['corsair-captain'].hp, ENEMIES['corsair-captain'].armor).toFixed(1)} / R9 ${magTime34(WEAPONS.judge, ENEMIES['hiroshima-executioner'].hp, ENEMIES['hiroshima-executioner'].armor).toFixed(1)} с ≤ 120 (тела боссов — перенос 1:1)`);
const need34 = (guardsHp, bossKind) => ENEMIES[bossKind].hp / 0.9 + guardsHp / 0.6;
const persBullets34 = WEAPONS.persival.magazine + AMMO.rifle.maxReserve + 2 * AMMO.rifle.crate;
const shells34 = WEAPONS.marseleza.magazine + AMMO.shells.maxReserve + AMMO.shells.crate;
const bossArmor34 = ENEMIES.collector.armor; // броня босса логова для запаса (перенос 1:1: у всех боссов armor 4)
const persHit34 = eff(WEAPONS.persival.damage, WEAPONS.persival.piercing, bossArmor34) * WEAPONS.persival.pellets;
const shellHit34 = eff(WEAPONS.marseleza.damage, WEAPONS.marseleza.piercing, bossArmor34) * WEAPONS.marseleza.pellets;
const carried34 = persBullets34 * persHit34 + shells34 * shellHit34;
ok('Ф4-Э-2', carried34 >= 1.5 * need34(h3.guardsHp, 'collector') && carried34 >= 1.5 * need34(u4.guardsHp, 'skarlo-king') &&
  carried34 >= 1.5 * need34(h8.guardsHp, 'corsair-captain') && carried34 >= 1.5 * need34(h9.guardsHp, 'hiroshima-executioner') && near(carried34, 3708, 0.5),
  `запас на входе в логово (обойма + кап + ящики: «Персиваль» ${persBullets34} × ${persHit34} = ${persBullets34 * persHit34}, «Марсельеза» ${shells34} × ${shellHit34} = ${shells34 * shellHit34}) = ${carried34} ≥ 1,5 × потребности (босс при 90 %, охрана при 60 %): R3 ${need34(h3.guardsHp, 'collector').toFixed(0)} → ${1.5 * need34(h3.guardsHp, 'collector').toFixed(0)}, R4 ${need34(u4.guardsHp, 'skarlo-king').toFixed(0)} → ${1.5 * need34(u4.guardsHp, 'skarlo-king').toFixed(0)}, R8 ${need34(h8.guardsHp, 'corsair-captain').toFixed(0)} → ${1.5 * need34(h8.guardsHp, 'corsair-captain').toFixed(0)} ([К] 2850), R9 ${need34(h9.guardsHp, 'hiroshima-executioner').toFixed(0)} → ${1.5 * need34(h9.guardsHp, 'hiroshima-executioner').toFixed(0)} ([К] 3000) ([К] §4.6/§5.6)`);
ok('Ф4-Э-3', judgeAll34(H3) <= 300 && judgeAll34(U4) <= 300 && judgeAll34(C8) <= 300 && judgeAll34(C9) <= 300 &&
  near(judgeAll34(C8), 111.6, 0.05) && near(judgeAll34(C9), 118.8, 0.05),
  `чистое время огня «Судьёй» по всем врагам (100 % попаданий): R3 ${judgeAll34(H3).toFixed(1)} с, R4 ${judgeAll34(U4).toFixed(1)} с, R8 ${judgeAll34(C8).toFixed(1)} с = [К] 111,6, R9 ${judgeAll34(C9).toFixed(1)} с = [К] 118,8 ≤ 300 — R4 = спеке 108,4; R3 125,6 против 122,8 спеки: риг-план §4.6 считал 16 горцев (строка 66 balance.mjs), в карте 17 — критерий держится`);
const bossKinds34 = [...typesSrc.matchAll(/export const BOSS_KINDS: readonly EnemyKind\[\] = \[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/'([a-z-]+)'/g)].map((q) => q[1]));
ok('Ф4-GUARD', GUARD_SHIELD.perGuardPct === 10 && GUARD_SHIELD.maxPct === 50 && GUARD_SHIELD.piercedByPerseus === true &&
  JSON.stringify(GUARD_SHIELD.kinds) === JSON.stringify(['collector', 'skarlo-king']) &&
  GUARD_SHIELD.kinds.every((k) => ENEMIES[k] !== undefined && bossKinds34.includes(k)) &&
  Math.min(GUARD_SHIELD.maxPct, GUARD_SHIELD.perGuardPct * 5) === 50 && Math.min(GUARD_SHIELD.maxPct, GUARD_SHIELD.perGuardPct * 4) === 40 &&
  Math.min(GUARD_SHIELD.maxPct, GUARD_SHIELD.perGuardPct * 0) === 0,
  `GUARD_SHIELD (щит босса по живым стражам-узлам, SUMWOLF-341 §6.5): −10 % за стража, потолок 50 %, «Персей» пробивает; kinds — ровно боссы со щитом R3/R4 (коллекционер — «Аура трофеев», король — «щит короны», канон ст. 1693): kinds ⊆ ENEMIES и ⊆ BOSS_KINDS (${bossKinds34.join(', ')}); с 5 стражами −50 % (R4-КР-3), с 4 — 40 %, с 0 — 0 %; Кукловод в kinds не входит — его Щит рабов читает PUPPETEER; Капитан R8 и Главный палач R9 в kinds не входят — щита нет ([К] §7 порции 2: канон даёт авторитет и право сильного, не поле; guardShieldPct = 0 — R8-КП-3/R9-ГП-3)`);
// Ф4-ПСТ-1 ([К] §6.4 порции 2, SUMWOLF-360/363): пост — правило рядового с флагом
// `post`; числа — POST; флаги в данных карт. Поведение (ПСТ-2…5: патруль-стойка,
// поводок 3, возврат, кромка) — tests/sim/post-smoke.mjs (363), здесь данные.
ok('Ф4-ПСТ-1', POST.leashRadiusCells === 3 && POST.leashRadiusCells === PUPPETEER.leashRadiusCells &&
  h3.posts.length === 5 && u4.posts.length === 6 && h8.posts.length === 8 && h9.posts.length === 6 &&
  h3.itemPosts === 0 && u4.itemPosts === 0 && h8.itemPosts === 0 && h9.itemPosts === 0 &&
  h3.bossPosts === 0 && u4.bossPosts === 0 && h8.bossPosts === 0 && h9.bossPosts === 0,
  `ПОСТ (ПСТ-1): POST.leashRadiusCells = ${POST.leashRadiusCells} = PUPPETEER.leashRadiusCells (В-14 — поводок босса и постового один); флаг поста в данных: R3 — 5 (4 стража + пулемётчик в «гнезде»), R4 — 6 (5 стражей + «рельса» на вышке), R8 — 8 (6 стражей трапезной + 2 поста на высоте: воронье гнездо 64 и кромка полуюта 44), R9 — 6 (стражи ямы и палаты; высотных постов нет, §6.4); post у предмета и у босса — ошибка данных: 0 на всех четырёх картах`);

// ── R3. «Горная стоянка Северных горцев» ([К] §4; карта content cc824cb + ревью Ф4-2) ──
console.log('\n== R3. «Горная стоянка Северных горцев» ([К] §4/§10; SUMWOLF-342) ==');
// Маршрут Т-3 ([К] §4.2 + ревью Ф4-2): вход → ворота поста → T0 (пропуск 1) →
// западная калитка → T1 → T2 → «ставка» через дверь (18,14) → пропуск 2 → T3 →
// оружейная → зал → босс; обратно каскад кромок → гнездо → T0 → ворота → эвакуация.
const R3_P = { spawn: [2, 36], gate: [8, 34], p1: [16, 31], wGate: [9, 29], t1: [16, 23], t2: [15, 17], stake: [18, 12], p2: [19, 12], t3: [17, 9], arm: [14, 4], hall: [20, 6], boss: [26, 7], drop3: [17, 10], t2s: [17, 19], t1s: [17, 20], nest: [22, 28], t0s: [22, 29], evac: [3, 37] };
const R3_ROUTE = ['spawn', 'gate', 'p1', 'wGate', 't1', 't2', 'stake', 'p2', 'stake', 't3', 'arm', 't3', 'hall', 'boss', 'hall'];
const R3_HOOKS = [['hall', 'drop3', true], ['drop3', 't2s', true], ['t2s', 't1s', true], ['t1s', 'nest', false], ['nest', 't0s', true], ['t0s', 'gate', true], ['gate', 'evac', true]];
let r3Cells = 0;
for (let k = 0; k < R3_ROUTE.length - 1; k++) r3Cells += legH(H3, R3_P[R3_ROUTE[k]], R3_P[R3_ROUTE[k + 1]]);
for (const [a, b, fall] of R3_HOOKS) r3Cells += legH(H3, R3_P[a], R3_P[b], 2, fall);
const r3Full = bfsH(H3, ...R3_P.spawn, 2).dist;
const r3D0 = bfsH(H3, ...R3_P.spawn, 0).dist, r3D0f = bfsH(H3, ...R3_P.spawn, 0, true).dist;
const r3D1 = bfsH(H3, ...R3_P.spawn, 1).dist, r3D1f = bfsH(H3, ...R3_P.spawn, 1, true).dist;
let r3Unreach = 0;
for (let i = 0; i < H3.map.cells.length; i++) if (H3.map.cells[i] === 0 && H3.map.ceilH[i] - H3.map.floorH[i] >= HEIGHTS.minClearanceUnits && r3Full[i] < 0) r3Unreach++;
const r3EvacCell = `${Math.floor(H3.evacPos.x)},${Math.floor(H3.evacPos.y)}`;
ok('R3-1', /export const RAID3_ID = 'sumwolf-raid-3'/.test(raidsSrc) && /import\('\.\/highland-map'\)\.then\(\(m\) => m\.createHighlandRaidMap\(\)\)/.test(raidsSrc) &&
  H3.heightSectors.length === 19 && (H3.map.ramps?.length ?? 0) === 6 && H3.map.width === 36 && H3.map.height === 40,
  `реестр: RAID3_ID 'sumwolf-raid-3' → createHighlandRaidMap (raids.ts); RaidMapData с heightSectors ${H3.heightSectors.length} (13 плоских + 6 рамп) и рампами 6; validateRaidData зелёная — сборка карты здесь, ошибка данных роняет смоук`);
ok('R3-2', h3.byKind.highlander === 17 && h3.byKind['highlander-gunner'] === 4 && h3.byKind.collector === 1 &&
  (h3.byKind.puppet ?? 0) === 0 && (h3.byKind.puppeteer ?? 0) === 0 && (h3.byKind.preacher ?? 0) === 0 &&
  h3.dupCells.length === 0 && h3.badCells.length === 0,
  `состав [К] §4.1: 17 горцев + 4 пулемётчика + Долгожитель-коллекционер; куклы, Кукловод, Проповедник — 0; все клетки спавнов свободны, не дверные, повторов нет${h3.badCells.length ? '; ПРОБЛЕМЫ: ' + h3.badCells.map((s) => `${s.kind}@${s.x},${s.y}`).join('; ') : ''}`);
ok('R3-2b', h3.guards.length === 4 && h3.guards.every((g) => g.kind !== 'collector') && h3.lairHp === 1520 &&
  Math.abs(h3.lairHp - (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp)) / (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp) <= 0.10,
  `HP логова (R3-2b, модель R1-2b): босс ${ENEMIES.collector.hp} + 4 стража-узла с тегом guard (3 горца галереи + пулемётчик зала) = ${h3.lairHp} против кукольной базы ${ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp} (1200 + 13 × 24) — дрейф +0,5 % ≤ 10 %; HP крыльев до логова ${h3.wingsHp} ([К] 1310); страж не босс`);
ok('R3-3', h3.standing >= 940 && h3.standing <= 970 && near(h3.standing / (h3.enemies.length - 1), 45.3, 0.05) &&
  h3.standing / (h3.enemies.length - 1) >= 40 && h3.standing / (h3.enemies.length - 1) <= 60,
  `сетка 36×40, стоячих ${h3.standing} — рамка [К] R3-ПЛ-1 940–970 (скелет 957; 952 после стен «ставки» ревью Ф4-2 — в рамке); плотность ${(h3.standing / (h3.enemies.length - 1)).toFixed(1)} кл на рядового — отдельная рамка R3-ПЛ-3 40–60 (канон «небольшими диверсионными группами», ст. 1795–1796)`);
ok('R3-4', H3.doors.length === 6 && H3.doors.filter((d) => d.lockTier === 1).map((d) => `${d.x},${d.y}`).sort().join(' ') === '31,29 9,29' &&
  H3.doors.filter((d) => d.lockTier === 2).map((d) => `${d.x},${d.y}`).sort().join(' ') === '15,4 19,6' && PICKUPS.pass.tiers === 2 &&
  re34(r3D0, R3_P, 'p1', h3.W) && !re34(r3D0, R3_P, 't1', h3.W) && !re34(r3D0f, R3_P, 't1', h3.W) && re34(r3D1, R3_P, 't1', h3.W) &&
  re34(r3D1, R3_P, 'p2', h3.W) && !re34(r3D0, R3_P, 'p2', h3.W) &&
  !re34(r3D1, R3_P, 'boss', h3.W) && !re34(r3D1f, R3_P, 'boss', h3.W) && re34(r3Full, R3_P, 'boss', h3.W) &&
  !re34(r3D1, R3_P, 'arm', h3.W) && !re34(r3D1f, R3_P, 'arm', h3.W) && re34(r3Full, R3_P, 'arm', h3.W) && re34(r3D1, R3_P, 't3', h3.W),
  `дверей 6, запертых 4 (R3-ЗМ, Э-5): ярус 1 — калитки (9,29) и (31,29) перед обоими подъёмами на T1; ярус 2 — оружейная (15,4) и вход зала (19,6); пропусков ${PICKUPS.pass.tiers} (Ключи-трофеи ${JSON.stringify(H3.passNames)}). Ф4-ИНВ-2: T1 и логово без яруса недостижимы — в том числе ПАДЕНИЕМ (BFS с кромками ≤ 24: 0 обходов); переулок T3 без яруса открыт — замок не запирает проход`);
ok('R3-5', h3.items('medkit') === 8 && h3.items('ammoCrate') === 26 && h3.items('pass') === 2 &&
  ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => h3.items(w) === 1),
  `груз [К] §4.6: аптечек ${h3.items('medkit')}, ящиков ${h3.items('ammoCrate')} (14 по крыльям + 12 маршрутных дропов SUMWOLF-176), пропусков 2, стволов 5 по одному («Шквал» базар, «Марсельеза» T1, «Персиваль» гнездо, «Птица Рух» и «Сулейман» оружейная); «Гавейн» не введён (канон-имя без ТТХ)`);
ok('R3-6', H3.secrets.length === 2 && RAID_SECRETS === 2 && H3.secrets[0].id === 'nest' && H3.secrets[0].name === 'Гнездо над обрывом' &&
  JSON.stringify(H3.secrets[0].area) === JSON.stringify({ x: 22, y: 28, w: 2, h: 1 }) && H3.secrets[1].id === 'armory' &&
  H3.secrets[1].name === 'Оружейная коллекция' && JSON.stringify(H3.secrets[1].area) === JSON.stringify({ x: 11, y: 1, w: 4, h: 5 }),
  `секретов ${H3.secrets.length} (Э-6): «Гнездо над обрывом» (22..23; 28 — полка 21, обратный путь) и «Оружейная коллекция» (11..14; 1..5 — за ярусом 2, у двери зала)`);
ok('R3-7', H3.playerSpawns.length === 5 && r3Full[Math.floor(H3.evacPos.y) * h3.W + Math.floor(H3.evacPos.x)] >= 0 &&
  !H3.playerSpawns.some((p) => `${Math.floor(p.x)},${Math.floor(p.y)}` === r3EvacCell),
  `Точек входа ×5 — двор поста МИСП ([0] (${H3.playerSpawns[0].x};${H3.playerSpawns[0].y}), ОТ-1); Точка эвакуации (${H3.evacPos.x};${H3.evacPos.y}) — вне клеток входа, достижима`);
ok('R3-ВС-1', [0, 12, 24, 36].every((f) => h3.floors.has(f)) && h3.floors.has(21) && h3.floors.has(52) && h3.maxFloor === 52 &&
  (H3.map.ramps?.length ?? 0) === 6 && h3.rampBad.length === 0 && r3Unreach === 0,
  `террасы T0/T1/T2/T3 — 0/12/24/36 под «небом» 64, гнездо 21 (ступени 15/18), галерея зала 52 и марш 39-42-45-48-51 по восточной стене (Δ ≤ 3); 6 рамп градиентом 3; недостижимых стоячих клеток 0 (Ф4-ИНВ-6: из любой клетки падения есть путь наверх — BFS от Точки входа)`);
ok('R3-ВС-2', h3.maxDrop === 24 && h3.maxDrop < FALL.deadlyDropUnits && fallDmg(12) === 0 && fallDmg(16) === 6 && fallDmg(21) === 13 && fallDmg(24) === 18 &&
  h3.dropStr === '6→3×0 | 9→3×0 | 12→74×0 | 15→1×4 | 16→8×6 | 21→2×13 | 24→2×18',
  `кромки-падения ([К] R3-ВС-2, FALL): 12 → 0 HP (каскад обратного пути без урона; ${h3.drops.get(12)} рёбер — скелет 79, минус стены «ставки»), 16 (галерея) → 6, 21 (гнездо) → 13, 24 (овраг) → 18; боковые кромки маршей 6/9 ед. — 0 HP; перепадов ≥ 48 нет (максимум 24 — репер FALL остаётся заделом)`);
let r3Gal = 0, r3Nest = 0;
for (let y = 5; y <= 8; y++) for (let x = 20; x <= 28; x++) if (los34(H3.map, 24.5, 2.5, x + 0.5, y + 0.5)) r3Gal++;
for (let y = 29; y <= 33; y++) for (let x = 9; x <= 30; x++) if (los34(H3.map, 23.5, 28.5, x + 0.5, y + 0.5)) r3Nest++;
ok('R3-ВС-3', r3Gal >= 15 && r3Nest >= 40,
  `прострелы постов ([К] R3-ВС-3): галерея (24.5;2.5, пол 52) видит ${r3Gal}/36 клеток зала (прогон спеки 19) ≥ 15; гнездо — с фактического поста пулемётчика (23.5;28.5, полка 21) ${r3Nest} из 110 клеток T0 (y=29..33, x=9..30) ≥ 40 — прогон спеки 50 считался с центра клетки (22.5;28.5); в комментарии спавна content 47/125 (их окно счёта шире), критерий ≥ 40 держится во всех трёх прогонах`);
let r3O17 = 0;
for (let y = 5; y <= 7; y++) for (let x = 17; x <= 20; x++) if (los34(H3.map, 26.5, 7.5, x + 0.5, y + 0.5)) r3O17++;
ok('R3-ДС-2', r3O17 === 0, `О-17: с поста Долгожителя-коллекционера (26.5;7.5) за простенком-«стеллажом» не видны клетки входа зала (17..20; 5..7) — 0 из 12`);
ok('R3-ГР', ENEMIES.highlander.hp === 70 && ENEMIES.highlander.armor === 3 && ENEMIES.highlander.speedPerSec === 2.0 &&
  ENEMIES.highlander.hitRadius === 0.3 && ENEMIES.highlander.painChancePct === 30 && ENEMIES.highlander.sightRangeCells === 16 &&
  ENEMIES.highlander.reactionTicks === 30 && ENEMIES.highlander.maxShooters === 2 && ENEMIES.highlander.ranged.damage === 6 &&
  ENEMIES.highlander.ranged.windupTicks === 36 && ENEMIES.highlander.ranged.recoveryTicks === 100 && ENEMIES.highlander.ranged.burst === 3 &&
  ENEMIES.highlander.ranged.burstIntervalTicks === 7 && ENEMIES.highlander.ranged.spreadDeg === 2 && ENEMIES.highlander.ranged.rangeCells === 16 &&
  ENEMIES['highlander-gunner'].hp === 110 && ENEMIES['highlander-gunner'].armor === 4 && ENEMIES['highlander-gunner'].speedPerSec === 1.6 &&
  ENEMIES['highlander-gunner'].hitRadius === 0.35 && ENEMIES['highlander-gunner'].painChancePct === 20 && ENEMIES['highlander-gunner'].sightRangeCells === 18 &&
  ENEMIES['highlander-gunner'].reactionTicks === 45 && ENEMIES['highlander-gunner'].maxShooters === 1 && ENEMIES['highlander-gunner'].ranged.damage === 5 &&
  ENEMIES['highlander-gunner'].ranged.windupTicks === 60 && ENEMIES['highlander-gunner'].ranged.recoveryTicks === 110 && ENEMIES['highlander-gunner'].ranged.burst === 6 &&
  ENEMIES['highlander-gunner'].ranged.burstIntervalTicks === 5 && ENEMIES['highlander-gunner'].ranged.spreadDeg === 4 && ENEMIES['highlander-gunner'].ranged.rangeCells === 18 &&
  ENEMIES.collector.hp === 1200 && ENEMIES.collector.armor === 4 && ENEMIES.collector.speedPerSec === 1.2 && ENEMIES.collector.hitRadius === 0.45 &&
  ENEMIES.collector.painChancePct === 0 && ENEMIES.collector.reactionTicks === 0 && ENEMIES.collector.maxShooters === 0 &&
  ENEMIES.collector.ranged.damage === 5 && ENEMIES.collector.ranged.windupTicks === 48 && ENEMIES.collector.ranged.recoveryTicks === 124 &&
  ENEMIES.collector.ranged.burst === 3 && ENEMIES.collector.ranged.burstIntervalTicks === 6 && ENEMIES.collector.ranged.spreadDeg === 1.5,
  `профили [К] §6.2 (R3-ГР-1…4): горец 70 HP / броня 3 / 2,0 кл/с / разброс 2,0° (точнее солдата 3,5° — «выучка»), очередь 2; пулемётчик 110 / 4 / 1,6 / 4,0° («Вальхалла» — «Неточное», замах 60 т = 1,0 с «Большая отдача»), очередь 1; коллекционер 1200 × СЛ-2 × ОТ-7 / 4 / 1,2 / разброс 1,5°, боли нет; ближнего боя у горцев нет (melee null)`);
// Пересечения дверей маршрута — по восстановленным путям BFS (ревью 343, не
// литерал): дверь считается на ВХОДЕ в её клетку, стартовая клетка ноги — нет.
// R3: ворота поста ×2 (туда и t0s→gate на обратном пути), западная калитка ×1
// (выход с неё — старт ноги wGate→t1), «ставка» ×2, оружейная ×2, зал ×2
// (вход t3→hall и выход hall→drop3) — итого 9.
const r3DoorSet = doorSetOf(H3);
let r3DoorCross = 0;
for (let k = 0; k < R3_ROUTE.length - 1; k++) r3DoorCross += legDoors(H3, r3DoorSet, R3_P[R3_ROUTE[k]], R3_P[R3_ROUTE[k + 1]]);
for (const [a, b, fall] of R3_HOOKS) r3DoorCross += legDoors(H3, r3DoorSet, R3_P[a], R3_P[b], 2, fall);
const r3MoveSec = r3Cells / minSpeed34 + r3DoorCross * (DOORS.openTicks / TICKS_PER_SEC);
ok('Ф4-Т-3 R3', r3Cells === 194 && r3Cells <= 290 && r3DoorCross === 9 && [DIFFICULTY.edge.raidSeconds, DIFFICULTY.depth.raidSeconds, DIFFICULTY.deep.raidSeconds, DIFFICULTY.eclipse.raidSeconds].every((s) => r3MoveSec / s <= 0.15),
  `обязательный маршрут с секретами и дверями — ${r3Cells} кл: чистое движение самого медленного класса (Воин Ордена, ${minSpeed34} кл/с) = ${v(r3Cells / minSpeed34)} с, с ${r3DoorCross} пересечениями дверей (подсчёт по восстановленным путям BFS, по ${DOORS.openTicks / TICKS_PER_SEC} с на дверь — [К] Д-1) ${v(r3MoveSec)} с = ${v(100 * r3MoveSec / DIFFICULTY.edge.raidSeconds)} / ${v(100 * r3MoveSec / DIFFICULTY.depth.raidSeconds)} / ${v(100 * r3MoveSec / DIFFICULTY.deep.raidSeconds)} / ${v(100 * r3MoveSec / DIFFICULTY.eclipse.raidSeconds)} % (Окраина/Глубина/Глубокая/Затмение) ≤ 15 %. ОТСТУПЛЕНИЕ от [К] 186 кл — стены «ставки» с севера (ревью Ф4-2, единственная дверь (18,14)): обход добавил 8 кл; критерий ≤ 15 % держится (оценка content 80,5 с = 11,2 % считала 8 пересечений по 1,08 с)`);

// ── R4. «Уральский бункер Скар’ло Дей» ([К] §5; карта content cc824cb + уступ 349) ──
console.log('\n== R4. «Уральский бункер Скар’ло Дей» ([К] §5/§10; SUMWOLF-342/349) ==');
// Маршрут Т-3 ([К] §5.2): вход → ворота поста → U2 (пропуск 1) → западный шлюз →
// U1 → пропуск 2 → разлом (прыжок 16 → 6 HP) → нижний коридор → архив → палата
// щита → король; обратно: коридор → восточный пандус U0→U1 → пандус шлюза → двор.
const R4_P = { spawn: [1, 32], gate: [4, 33], p1: [9, 29], wLock: [5, 31], u1w: [5, 23], p2: [20, 17], rift: [18, 14], pit: [15, 14], u0r: [15, 12], u0c: [17, 12], arch: [5, 5], lair: [17, 9], king: [17, 5], u0e: [27, 12], rampE: [26, 20], eLock: [26, 31], evac: [2, 34] };
const R4_ROUTE = ['spawn', 'gate', 'p1', 'wLock', 'u1w', 'p2', 'rift', 'pit', 'u0r', 'u0c', 'arch', 'u0c', 'lair', 'king'];
const R4_HOOKS = [['king', 'lair', true], ['lair', 'u0c', true], ['u0c', 'u0e', true], ['u0e', 'rampE', true], ['rampE', 'p2', true], ['p2', 'eLock', true], ['eLock', 'gate', true], ['gate', 'evac', true]];
let r4Cells = 0;
for (let k = 0; k < R4_ROUTE.length - 1; k++) r4Cells += legH(U4, R4_P[R4_ROUTE[k]], R4_P[R4_ROUTE[k + 1]], 2, R4_ROUTE[k] === 'rift' && R4_ROUTE[k + 1] === 'pit');
for (const [a, b, fall] of R4_HOOKS) r4Cells += legH(U4, R4_P[a], R4_P[b], 2, fall);
const r4Full = bfsH(U4, ...R4_P.spawn, 2).dist;
const r4D0 = bfsH(U4, ...R4_P.spawn, 0).dist, r4D0f = bfsH(U4, ...R4_P.spawn, 0, true).dist;
const r4D1 = bfsH(U4, ...R4_P.spawn, 1).dist, r4D1f = bfsH(U4, ...R4_P.spawn, 1, true).dist;
const r4Rift = bfsH(U4, ...R4_P.rift, 1, true).dist;
let r4Unreach = 0;
for (let i = 0; i < U4.map.cells.length; i++) if (U4.map.cells[i] === 0 && U4.map.ceilH[i] - U4.map.floorH[i] >= HEIGHTS.minClearanceUnits && r4Full[i] < 0) r4Unreach++;
const r4EvacCell = `${Math.floor(U4.evacPos.x)},${Math.floor(U4.evacPos.y)}`;
const u4FallCols = [], u4FlatCols = [];
for (let x = 0; x < u4.W; x++) {
  const up = U4.map.cells[23 * u4.W + x] === 0 ? U4.map.floorH[23 * u4.W + x] : -1;
  const down = U4.map.cells[24 * u4.W + x] === 0 ? U4.map.floorH[24 * u4.W + x] : -1;
  if (up < 0 || down < 0) continue;
  (Math.abs(up - down) > HEIGHTS.stepHeightUnits ? u4FallCols : u4FlatCols).push(`${x}:${up}/${down}`);
}
ok('R4-1', /export const RAID4_ID = 'sumwolf-raid-4'/.test(raidsSrc) && /import\('\.\/ural-map'\)\.then\(\(m\) => m\.createUralRaidMap\(\)\)/.test(raidsSrc) &&
  U4.heightSectors.length === 23 && (U4.map.ramps?.length ?? 0) === 2 && U4.map.width === 32 && U4.map.height === 36,
  `реестр: RAID4_ID 'sumwolf-raid-4' → createUralRaidMap (raids.ts); RaidMapData с heightSectors ${U4.heightSectors.length} (21 плоский + 2 рампы) и рампами 2; validateRaidData зелёная`);
ok('R4-2', u4.byKind.skarlo === 23 && u4.byKind['skarlo-bruiser'] === 8 && u4.byKind['skarlo-rail'] === 1 && u4.byKind['skarlo-king'] === 1 &&
  (u4.byKind.puppet ?? 0) === 0 && (u4.byKind.puppeteer ?? 0) === 0 && (u4.byKind.preacher ?? 0) === 0 &&
  u4.dupCells.length === 0 && u4.badCells.length === 0,
  `состав [К] §5.1: 23 стрелка + 8 ближников + 1 «рельса» + Король Скар’ло Дей (4 канонных профиля ст. 1695 минус «химик» — R4.1); куклы, Кукловод, Проповедник — 0; клетки свободны, не дверные, повторов нет${u4.badCells.length ? '; ПРОБЛЕМЫ: ' + u4.badCells.map((s) => `${s.kind}@${s.x},${s.y}`).join('; ') : ''}`);
ok('R4-2b', u4.guards.length === 5 && u4.guards.every((g) => g.kind !== 'skarlo-king') && u4.lairHp === 1475 &&
  Math.abs(u4.lairHp - (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp)) / (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp) <= 0.10,
  `HP логова (R4-2b): босс ${ENEMIES['skarlo-king'].hp} + 5 стражей-узлов с тегом guard (стрелки палаты щита у мачт) = ${u4.lairHp} против базы ${ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp} — дрейф −2,4 % ≤ 10 %; HP крыльев до логова ${u4.wingsHp} ([К] 1405); страж не босс`);
ok('R4-3', u4.standing === 698 && near(u4.standing / (u4.enemies.length - 1), 21.8, 0.05) &&
  u4.standing / (u4.enemies.length - 1) >= 20 && u4.standing / (u4.enemies.length - 1) <= 25,
  `сетка 32×36, стоячих ${u4.standing}: РЕШЕНИЕ ВЛАДЕЛЬЦА (SUMWOLF-349) — рамка [К] R4-ПЛ-1 700–730 (скелет 714), факт 698: кромка-уступ по границе U1/U2 (ряд y=23, 16 стен) закрыла 16 колонн падения 16…32 ед. в мастерские без яруса 1 (ловушка Ф4-ИНВ-2/6) — минус 16 клеток, рамка ниже на 2, вопрос к game-designer; плотность ${(u4.standing / (u4.enemies.length - 1)).toFixed(1)} — рамка R4-ПЛ-3 20–25 (как R1: «куда более опасные противники», ст. 1696)`);
ok('R4-4', U4.doors.length === 6 && U4.doors.filter((d) => d.lockTier === 1).map((d) => `${d.x},${d.y}`).sort().join(' ') === '26,31 5,31' &&
  U4.doors.filter((d) => d.lockTier === 2).map((d) => `${d.x},${d.y}`).sort().join(' ') === '17,10 8,5' && PICKUPS.pass.tiers === 2 &&
  re34(r4D0, R4_P, 'p1', u4.W) && !re34(r4D0, R4_P, 'u1w', u4.W) && !re34(r4D0f, R4_P, 'u1w', u4.W) && re34(r4D1, R4_P, 'u1w', u4.W) &&
  re34(r4D1, R4_P, 'p2', u4.W) && !re34(r4D0, R4_P, 'p2', u4.W) &&
  !re34(r4D1, R4_P, 'king', u4.W) && !re34(r4D1f, R4_P, 'king', u4.W) && re34(r4Full, R4_P, 'king', u4.W) &&
  !re34(r4D1, R4_P, 'arch', u4.W) && !re34(r4D1f, R4_P, 'arch', u4.W) && re34(r4Full, R4_P, 'arch', u4.W),
  `дверей 6, запертых 4 (R4-ЗМ, Э-5): ярус 1 — шлюзы (5,31) и (26,31) перед обоими спусками U2→U1; ярус 2 — архив (8,5) и палата щита (17,10); пропусков ${PICKUPS.pass.tiers} (Ключи-трофеи ${JSON.stringify(U4.passNames)}). Ф4-ИНВ-2: U1 и логово без яруса недостижимы — в том числе падением после уступа 349 (BFS с кромками ≤ 24: 0 обходов)`);
// Ревью 343: половина R4-ВС-3 «подъёма нет» — направленных рёбер U2→U1 (32→16;
// перепад 16 — это КРОМКА ВНИЗ, вверх такая разница непроходима) на всей карте
// нет, в прямоугольнике разлома (14..16; 13..16) рамп нет: подъём из убежища —
// только пандусы и западная лестница за шлюзами.
let u4Dir3216 = 0;
for (let y = 0; y < U4.map.height; y++) for (let x = 0; x < u4.W; x++) {
  const i = y * u4.W + x;
  if (U4.map.cells[i] !== 0 || (U4.map.rampId?.[i] ?? 0) !== 0 || U4.map.floorH[i] !== 32) continue;
  for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
    if (nx < 0 || ny < 0 || nx >= u4.W || ny >= U4.map.height) continue;
    const j = ny * u4.W + nx;
    if (U4.map.cells[j] !== 0 || (U4.map.rampId?.[j] ?? 0) !== 0) continue;
    if (U4.map.floorH[j] === 16) u4Dir3216++;
  }
}
let u4RiftRamps = 0;
for (let y = 13; y <= 16; y++) for (let x = 14; x <= 16; x++) if ((U4.map.rampId?.[y * u4.W + x] ?? 0) !== 0) u4RiftRamps++;
ok('R4-349', u4FallCols.length === 0 && JSON.stringify(u4FlatCols) === JSON.stringify(['5:16/16', '26:16/16', '27:16/16']) &&
  u4Dir3216 === 0 && u4RiftRamps === 0,
  `кромка-уступ 349 (решение владельца): на границе U1/U2 (ряды y=23/24) кромок-падений 0 — 16 колонн падения 16…32 ед. закрыты стенами; плоские проходы — только подходы к шлюзам (столб западной лестницы x=5, язык восточного пандуса x=26..27, пол 16/16); направленных рёбер 32→16 на всей карте ${u4Dir3216}, рамп в прямоугольнике разлома (14..16; 13..16) ${u4RiftRamps} — подъёма из убежища мимо шлюзов нет (R4-ВС-3, вторая половина)`);
ok('R4-5', u4.items('medkit') === 8 && u4.items('ammoCrate') === 22 && u4.items('pass') === 2 &&
  ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => u4.items(w) === 1),
  `груз [К] §5.6 (числа; раскладка по крыльям — факт данных, расхождение §5.5/§5.6 спеки — за game-designer): аптечек ${u4.items('medkit')} (U2 4, U1 2, коридор 1, палата 1), ящиков ${u4.items('ammoCrate')} (10 по крыльям + 12 маршрутных дропов SUMWOLF-176), пропусков 2, стволов 5 по одному («Сулейман» — кран-балка)`);
ok('R4-6', U4.secrets.length === 2 && RAID_SECRETS === 2 && U4.secrets[0].id === 'radar-deck' && U4.secrets[0].name === 'Площадка радара' &&
  JSON.stringify(U4.secrets[0].area) === JSON.stringify({ x: 14, y: 24, w: 3, h: 2 }) && U4.secrets[1].id === 'archive' &&
  U4.secrets[1].name === 'Архив лаборатории' && JSON.stringify(U4.secrets[1].area) === JSON.stringify({ x: 3, y: 3, w: 5, h: 6 }),
  `секретов ${U4.secrets.length} (Э-6): «Площадка радара» (14..16; 24..25, пол 48 — до замков) и «Архив лаборатории» (3..7; 3..8 — за ярусом 2, на маршруте)`);
ok('R4-7', U4.playerSpawns.length === 5 && r4Full[Math.floor(U4.evacPos.y) * u4.W + Math.floor(U4.evacPos.x)] >= 0 &&
  !U4.playerSpawns.some((p) => `${Math.floor(p.x)},${Math.floor(p.y)}` === r4EvacCell),
  `Точек входа ×5 — двор поста МИСП ([0] (${U4.playerSpawns[0].x};${U4.playerSpawns[0].y}), ОТ-1); Точка эвакуации (${U4.evacPos.x};${U4.evacPos.y}) — вне клеток входа, достижима`);
ok('R4-ВС-1', [0, 16, 32].every((f) => u4.floors.has(f)) && u4.floors.has(48) && u4.maxFloor === 48 &&
  (U4.map.ramps?.length ?? 0) === 2 && u4.rampBad.length === 0 && r4Unreach === 0,
  `уровни U2/U1/U0 — 32/16/0 под «небом» 64, палата 48 (потолок зала генераторов), крытые коридоры U0 (потолок 24), разлом (пол 0, потолок 32), марши 1..13 / 17..29 / 35..47 (Δ 3), площадка вышки и кран-балка 48; 2 пандуса градиентом 3; недостижимых стоячих клеток 0 (Ф4-ИНВ-6)`);
ok('R4-ВС-2', u4.maxDrop === 16 && u4.maxDrop < FALL.deadlyDropUnits && fallDmg(16) === 6 &&
  u4.dropStr === '4→1×0 | 6→2×0 | 9→2×0 | 12→1×0 | 15→1×4 | 16→40×6',
  `кромки-падения ([К] R4-ВС-2): 16 → 6 HP (уровни, разлом, кран-балка, площадка — ${u4.drops.get(16)} рёбер; скелет 50, уступ 349 закрыл часть) + боковые кромки лестниц 4/6/9/12/15 ед. (0–4 HP); перепадов ≥ 48 нет (максимум 16: площадка 48 → поверхность 32)`);
ok('R4-ВС-3', re34(r4Rift, R4_P, 'u0r', u4.W) === true && legH(U4, R4_P.rift, R4_P.u0r, 1, true) === 5 &&
  !re34(r4Rift, R4_P, 'king', u4.W) && !re34(r4Rift, R4_P, 'arch', u4.W),
  `разлом в перекрытии (R4-ВС-3, 14..16; 13..16): спуск U1→U0 падением есть — нижний коридор через 5 кл; палата щита и архив через разлом БЕЗ яруса 2 недостижимы — не обход замка`);
let u4Tw = 0, u4TwHit = 0;
for (let y = 24; y <= 34; y++) for (let x = 5; x <= 30; x++) {
  if (los34(U4.map, 15.5, 24.5, x + 0.5, y + 0.5)) u4Tw++;
  const dx = x + 0.5 - 15.5, dy = y + 0.5 - 24.5, len = Math.hypot(dx, dy);
  if (rayHitsCircle(U4.map, null, 15.5, 24.5, dx / len, dy / len, 40, x + 0.5, y + 0.5, 0.2) >= 0) u4TwHit++;
}
ok('R4-ВС-4', u4Tw >= 40 && u4TwHit >= 40,
  `простел вышки радара (15.5;24.5, площадка 48): видно ${u4Tw}/275 клеток поверхности (y=24..34, x=5..30), достаёмо автонаводкой ${u4TwHit} (прогон спеки 45/44) — критерий ≥ 40 / ≥ 40; пост «рельсы», R4-ВС-5 (не покидает кромку ≥ 90 % тиков) — смоук sim`);
let u4O17 = 0;
for (let y = 9; y <= 11; y++) for (let x = 16; x <= 18; x++) if (los34(U4.map, 17.5, 4.5, x + 0.5, y + 0.5)) u4O17++;
ok('R4-КР-2', u4O17 === 0, `О-17: с поста Короля Скар’ло Дей (17.5;4.5) за простенками не видны клетки входа палаты (16..18; 9..11) — 0 из 9`);
ok('R4-СК', ENEMIES.skarlo.hp === 55 && ENEMIES.skarlo.armor === 2 && ENEMIES.skarlo.speedPerSec === 1.9 && ENEMIES.skarlo.hitRadius === 0.3 &&
  ENEMIES.skarlo.painChancePct === 35 && ENEMIES.skarlo.sightRangeCells === 14 && ENEMIES.skarlo.reactionTicks === 36 &&
  ENEMIES.skarlo.maxShooters === 2 && ENEMIES.skarlo.ranged.damage === 8 && ENEMIES.skarlo.ranged.windupTicks === 30 &&
  ENEMIES.skarlo.ranged.recoveryTicks === 90 && ENEMIES.skarlo.ranged.burst === 2 && ENEMIES.skarlo.ranged.burstIntervalTicks === 8 &&
  ENEMIES.skarlo.ranged.spreadDeg === 2.2 && ENEMIES.skarlo.ranged.rangeCells === 16 && ENEMIES['skarlo-bruiser'].hp === 45 &&
  ENEMIES['skarlo-bruiser'].armor === 1 && ENEMIES['skarlo-bruiser'].speedPerSec === 2.6 && ENEMIES['skarlo-bruiser'].painChancePct === 50 &&
  ENEMIES['skarlo-bruiser'].sightRangeCells === 12 && ENEMIES['skarlo-bruiser'].reactionTicks === 24 && ENEMIES['skarlo-bruiser'].maxShooters === 0 &&
  ENEMIES['skarlo-bruiser'].melee.damage === 11 && ENEMIES['skarlo-bruiser'].melee.windupTicks === 20 &&
  ENEMIES['skarlo-bruiser'].melee.recoveryTicks === 44 && ENEMIES['skarlo-bruiser'].melee.rangeCells === 1.2 && ENEMIES['skarlo-bruiser'].ranged === null &&
  ENEMIES['skarlo-rail'].hp === 55 && ENEMIES['skarlo-rail'].armor === 3 && ENEMIES['skarlo-rail'].speedPerSec === 1.8 &&
  ENEMIES['skarlo-rail'].sightRangeCells === 18 && ENEMIES['skarlo-rail'].reactionTicks === 36 && ENEMIES['skarlo-rail'].maxShooters === 1 &&
  ENEMIES['skarlo-rail'].ranged.damage === 15 && ENEMIES['skarlo-rail'].ranged.windupTicks === 66 && ENEMIES['skarlo-rail'].ranged.recoveryTicks === 114 &&
  ENEMIES['skarlo-rail'].ranged.spreadDeg === 0.5 && ENEMIES['skarlo-rail'].ranged.rangeCells === 18 &&
  ENEMIES['skarlo-king'].hp === 1200 && ENEMIES['skarlo-king'].armor === 4 && ENEMIES['skarlo-king'].speedPerSec === 1.2 &&
  ENEMIES['skarlo-king'].hitRadius === 0.45 && ENEMIES['skarlo-king'].painChancePct === 0 && ENEMIES['skarlo-king'].reactionTicks === 0 &&
  ENEMIES['skarlo-king'].maxShooters === 0 && ENEMIES['skarlo-king'].ranged.damage === 5 && ENEMIES['skarlo-king'].ranged.windupTicks === 48 &&
  ENEMIES['skarlo-king'].ranged.recoveryTicks === 126 && ENEMIES['skarlo-king'].ranged.burst === 3 &&
  ENEMIES['skarlo-king'].ranged.burstIntervalTicks === 6 && ENEMIES['skarlo-king'].ranged.spreadDeg === 1.5,
  `профили [К] §6.3 (R4-СК-1…5): стрелок 55 / броня 2 / 1,9 кл/с / разброс 2,2° (точнее солдата — «куда более опасные»), очередь 2; ближник 45 / 1 / 2,6 (между куклой 3,3 и рейдером 2,2), удар 11 циклом 1,07 с, без очереди; «рельса» 55 / 3 / разброс 0,5°, тяжёлый выстрел 15 с телеграфом 1,1 с (замах 66 т), очередь 1; король 1200 × СЛ-2 × ОТ-7 / 4 / 1,2 / разброс 1,5°, боли нет`);
// Пересечения дверей маршрута — по восстановленным путям BFS (ревью 343): R4 —
// ворота поста ×2 (туда и eLock→gate на обратном пути), западный шлюз ×1
// (выход — старт ноги wLock→u1w), архив ×2, палата ×2, восточный шлюз ×1 = 8.
const r4DoorSet = doorSetOf(U4);
let r4DoorCross = 0;
for (let k = 0; k < R4_ROUTE.length - 1; k++) r4DoorCross += legDoors(U4, r4DoorSet, R4_P[R4_ROUTE[k]], R4_P[R4_ROUTE[k + 1]], 2, R4_ROUTE[k] === 'rift' && R4_ROUTE[k + 1] === 'pit');
for (const [a, b, fall] of R4_HOOKS) r4DoorCross += legDoors(U4, r4DoorSet, R4_P[a], R4_P[b], 2, fall);
const r4MoveSec = r4Cells / minSpeed34 + r4DoorCross * (DOORS.openTicks / TICKS_PER_SEC);
ok('Ф4-Т-3 R4', r4Cells === 201 && r4Cells <= 290 && r4DoorCross === 8 && [DIFFICULTY.edge.raidSeconds, DIFFICULTY.depth.raidSeconds, DIFFICULTY.deep.raidSeconds, DIFFICULTY.eclipse.raidSeconds].every((s) => r4MoveSec / s <= 0.15),
  `обязательный маршрут с секретом 2 и дверями — ${r4Cells} кл (109 + 92 обратно по пандусам): чистое движение = ${v(r4Cells / minSpeed34)} с, с ${r4DoorCross} пересечениями дверей (подсчёт по восстановленным путям BFS) ${v(r4MoveSec)} с = ${v(100 * r4MoveSec / DIFFICULTY.edge.raidSeconds)} / ${v(100 * r4MoveSec / DIFFICULTY.depth.raidSeconds)} / ${v(100 * r4MoveSec / DIFFICULTY.deep.raidSeconds)} / ${v(100 * r4MoveSec / DIFFICULTY.eclipse.raidSeconds)} % (Окраина/Глубина/Глубокая/Затмение) ≤ 15 % — [К] §5.7 201 кл; уступ 349 маршрут не тронул`);

// ============================================================================
// SUMWOLF-364. Ф4 — порция 2: «Корабль Кровавых Корсаров» (R8, [К] §4) и
// «Подземелья Хиросимы» (R9, [К] §5) по [К]-спеке §10 (dev-report/
// sumwolf247-f4-portion2-spec-2026-12-08.md). Карты — content (361): перенос
// рига game-designer 1:1 по клеткам; сборка здесь — validateRaidData, ошибка
// данных роняет смоук. Сим-логики нет: BFS — правило Ступени isPassableCell с
// честными кромками (!isBlockedCell, ревью 343), замки — ЛЮБЫМ падением
// (правило 349 порции: BFS с неограниченным перепадом вниз, §3.3); LOS —
// lineClear/rayHitsCircle; модели — [К]-формулы §5.4/§6 (риг tmp/gd-f4b/
// balance.mjs). Кромки-падения (R8-ВС-2/R9-ВС-2 — в спеке «fall-smoke») —
// tests/sim/fall-smoke.mjs (раздел данных); поведенческие критерии §10
// (R8-ВС-5 «гарпунщик не покидает кромку 32 > ПАД-4», Ф4-ПСТ-2 — пост на
// посту ≥ 90 % тиков) — tests/sim/post-smoke.mjs; Ф4-В-15b (очередь корсар 2 /
// гарпунщик 1) — ai-смоук; здесь числа данных и геометрия.
// ============================================================================

// ── R8. «Корабль Кровавых Корсаров» ([К] §4; карта content 361) ──
console.log('\n== R8. «Корабль Кровавых Корсаров» ([К] §4/§10; SUMWOLF-360/361) ==');
// Маршрут Т-3 ([К] §4.2): катер у причала → сходня-рампа → бортовые ворота →
// верхняя палуба → марш полуюта → штурманская («знак корабля», ярус 1) →
// спрыг с полуюта (12 → 0 HP) → люк запад → лестница-трап → главная палуба →
// арсенал абордажа («ключ капитана», ярус 2) → лестница в трюм → пороховой
// погреб (секрет 2) → трапезная: Капитан → рампа трюма → главная палуба →
// восточная рампа → люк восток → верхняя палуба → ворота → сходня → эвакуация.
const R8_P = { spawn: [2, 33], pad: [2, 27], gate: [5, 27], deck: [7, 27], march: [6, 32], qdeck: [7, 33], sign: [11, 33], qdeckW: [7, 31], deckW: [7, 30], hatchW: [7, 23], main: [7, 16], aDoor: [12, 16], key2: [13, 13], stairTop: [4, 12], stairBot: [4, 7], hold: [6, 6], magDoor: [5, 5], mag: [3, 2], messDoor: [18, 7], captain: [15, 2], rampBot: [27, 7], rampTop: [27, 11], mainE: [27, 12], rampE: [27, 19], deckE: [27, 24], gangway: [2, 30], evac: [1, 33], shaft: [15, 9] };
const R8_ROUTE = ['spawn', 'pad', 'gate', 'deck', 'march', 'qdeck', 'sign', 'qdeckW', 'deckW', 'hatchW', 'main', 'aDoor', 'key2', 'aDoor', 'stairTop', 'stairBot', 'hold', 'magDoor', 'mag', 'magDoor', 'messDoor', 'captain', 'messDoor', 'rampBot', 'rampTop', 'mainE', 'rampE', 'deckE', 'gate', 'pad', 'gangway', 'evac'];
const R8_FALL_FROM = new Set(['qdeckW']); // сход с полуюта на верхнюю палубу — падение 12 ([К] §4.2 «спрыг … или марш»)
let r8Cells = 0;
for (let k = 0; k < R8_ROUTE.length - 1; k++) r8Cells += legH(C8, R8_P[R8_ROUTE[k]], R8_P[R8_ROUTE[k + 1]], 2, R8_FALL_FROM.has(R8_ROUTE[k]));
const r8Full = bfsH(C8, ...R8_P.spawn, 2).dist;
const r8D0 = bfsH(C8, ...R8_P.spawn, 0).dist, r8D0f = bfsH(C8, ...R8_P.spawn, 0, true).dist, r8D0a = bfsH(C8, ...R8_P.spawn, 0, true, true).dist;
const r8D1a = bfsH(C8, ...R8_P.spawn, 1, true, true).dist;
const r8D2a = bfsH(C8, ...R8_P.spawn, 2, true, true).dist;
let r8Unreach = 0;
for (let i = 0; i < C8.map.cells.length; i++) if (C8.map.cells[i] === 0 && C8.map.ceilH[i] - C8.map.floorH[i] >= HEIGHTS.minClearanceUnits && r8Full[i] < 0) r8Unreach++;
const r8EvacCell = `${Math.floor(C8.evacPos.x)},${Math.floor(C8.evacPos.y)}`;
const r8ShaftUp = bfsH(C8, 15, 9, 2).dist; // строгий BFS из шахты грузового люка (15,9)
const r8ShaftT1 = bfsH(C8, 15, 9, 1, true, true).dist; // из шахты с ярусом 1, любым падением
ok('R8-1', /export const RAID8_ID = 'sumwolf-raid-8'/.test(raidsSrc) && /import\('\.\/corsair-ship-map'\)\.then\(\(m\) => m\.createCorsairShipRaidMap\(\)\)/.test(raidsSrc) &&
  C8.heightSectors.length === 31 && (C8.map.ramps?.length ?? 0) === 3 && C8.map.width === 32 && C8.map.height === 36,
  `реестр: RAID8_ID 'sumwolf-raid-8' → createCorsairShipRaidMap (raids.ts); RaidMapData с heightSectors ${C8.heightSectors.length} (28 плоских + 3 рампы) и рампами 3; сетка 32×36; validateRaidData зелёная — сборка карты здесь, ошибка данных роняет смоук`);
ok('R8-2', h8.byKind.corsair === 24 && h8.byKind['corsair-harpooner'] === 8 && h8.byKind['corsair-captain'] === 1 &&
  (h8.byKind.puppet ?? 0) === 0 && (h8.byKind.puppeteer ?? 0) === 0 && (h8.byKind.preacher ?? 0) === 0 &&
  (h8.byKind.highlander ?? 0) === 0 && (h8.byKind.collector ?? 0) === 0 && (h8.byKind.skarlo ?? 0) === 0 &&
  (h8.byKind['hiroshima-hunter'] ?? 0) === 0 && h8.dupCells.length === 0 && h8.badCells.length === 0,
  `состав [К] §4.1: 24 корсара + 8 гарпунщиков + Капитан Кровавых Корсаров; куклы, Кукловод, Проповедник, горцы, коллекционер, Скар’ло, Монстры Хиросимы — 0; клетки спавнов свободны, не дверные, повторов нет${h8.badCells.length ? '; ПРОБЛЕМЫ: ' + h8.badCells.map((s) => `${s.kind}@${s.x},${s.y}`).join('; ') : ''}`);
ok('R8-2b', h8.guards.length === 6 && h8.guards.every((g) => g.kind !== 'corsair-captain') && h8.lairHp === 1540 &&
  Math.abs(h8.lairHp - (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp)) / (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp) <= 0.10,
  `HP логова (R8-2b, модель R1-2b): босс ${ENEMIES['corsair-captain'].hp} + 6 стражей-узлов с тегом guard (4 корсара + 2 гарпунщика трапезной) = ${h8.lairHp} против кукольной базы ${ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp} (1200 + 13 × 24) — дрейф +1,9 % ≤ 10 %; HP крыльев до логова ${h8.wingsHp} ([К] 1420 — R1 1038 → R3 1310 → R4 1405 → R8 1420 → R9 1450, монотонно); страж не босс`);
ok('R8-3', h8.standing === 766 && near(h8.standing / (h8.enemies.length - 1), 23.9, 0.05) &&
  h8.standing >= 750 && h8.standing <= 780 && h8.standing / (h8.enemies.length - 1) >= 20 && h8.standing / (h8.enemies.length - 1) <= 25,
  `сетка 32×36, стоячих ${h8.standing} — рамка [К] R8-ПЛ-1 750–780 (скелет 766) = факт; плотность ${(h8.standing / (h8.enemies.length - 1)).toFixed(1)} кл на рядового — рамка R8-ПЛ-3 20–25, [К] 23,9 («весь экипаж на борту», ст. 1684)`);
ok('R8-4', C8.doors.length === 8 && C8.doors.filter((d) => d.lockTier === 1).map((d) => `${d.x},${d.y}`).sort().join(' ') === '27,23 7,23' &&
  C8.doors.filter((d) => d.lockTier === 2).map((d) => `${d.x},${d.y}`).sort().join(' ') === '18,7 5,5' && PICKUPS.pass.tiers === 2 &&
  JSON.stringify(C8.passTiers) === JSON.stringify({ 1: 'item:trophy-ship-sign', 2: 'item:trophy-captain-key' }) &&
  JSON.stringify(C8.passNames) === JSON.stringify({ 1: 'знак корабля', 2: 'ключ капитана' }) &&
  C8.doors.filter((d) => d.texture === wallId('DOOR_TEXTURE')).length === 1 && C8.doors[0].x === 5 && C8.doors[0].y === 27,
  `дверей ${C8.doors.length} (R8-4): ярус 1 — люки (7,23) и (27,23) перед ОБОИМИ спусками с верхней палубы (лестница и рампа), ярус 2 — вход трапезной (18,7) и дверь погреба (5,5); пропусков ${PICKUPS.pass.tiers} — оба яруса Ключи-трофеи «знак корабля» и «ключ капитана» ([К] §8), passKinds не задан (род по умолчанию); полотна: бортовые ворота (5,27) DOOR_TEXTURE, остальные 7 DOOR_BASE`);
ok('R8-ЗМ', !re34(r8D0, R8_P, 'main', h8.W) && !re34(r8D0f, R8_P, 'main', h8.W) && !re34(r8D0a, R8_P, 'main', h8.W) &&
  re34(r8D0, R8_P, 'sign', h8.W) && re34(r8D1a, R8_P, 'main', h8.W) && re34(r8D1a, R8_P, 'hold', h8.W) &&
  !re34(r8D1a, R8_P, 'captain', h8.W) && !re34(r8D1a, R8_P, 'mag', h8.W) &&
  re34(r8D2a, R8_P, 'captain', h8.W) && re34(r8D2a, R8_P, 'mag', h8.W) && re34(r8D1a, R8_P, 'shaft', h8.W),
  `замки (R8-ЗМ, правило 349 порции — ЛЮБЫМ падением, BFS с неограниченным спуском): главная палуба без яруса 1 недостижима — по лестнице, по рампе и любым падением (0 обходов); «знак корабля» в штурманской до замков; трапезная и погреб — только с ярусом 2 (в том числе через шахту); трюм с ярусом 1 достижим — шахта люка санкционированный спуск ([К] §3.3)`);
ok('R8-5', h8.items('medkit') === 8 && h8.items('ammoCrate') === 24 && h8.items('pass') === 2 &&
  ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => h8.items(w) === 1),
  `груз [К] §4.6/§9: аптечек ${h8.items('medkit')} (причал 1, палуба 2, гнездо 1, штурманская 1, главная 3), ящиков ${h8.items('ammoCrate')} (12 по крыльям + 12 маршрутных дропов SUMWOLF-176), ключей 2, стволов 5 по одному («Шквал» причал, «Марсельеза» палуба запад — трофей Содружества, «Персиваль» арсенал, «Птица Рух» гнездо, «Сулейман» камбуз); новых стволов нет`);
ok('R8-6', C8.secrets.length === 2 && RAID_SECRETS === 2 && C8.secrets[0].id === 'crow-nest' && C8.secrets[0].name === 'Воронье гнездо' &&
  JSON.stringify(C8.secrets[0].area) === JSON.stringify({ x: 16, y: 23, w: 3, h: 1 }) && C8.secrets[1].id === 'powder-magazine' &&
  C8.secrets[1].name === 'Пороховой погреб' && JSON.stringify(C8.secrets[1].area) === JSON.stringify({ x: 2, y: 1, w: 7, h: 4 }),
  `секретов ${C8.secrets.length} (Э-6): «Воронье гнездо» (16..18; 23, пол 64 — до замков, награда за подъём по мачте) и «Пороховой погреб» (2..8; 1..4 — за ярусом 2, у двери на маршруте к трапезной)`);
ok('R8-7', C8.playerSpawns.length === 5 && r8Full[Math.floor(C8.evacPos.y) * h8.W + Math.floor(C8.evacPos.x)] >= 0 &&
  !C8.playerSpawns.some((p) => `${Math.floor(p.x)},${Math.floor(p.y)}` === r8EvacCell),
  `Точек входа ×5 — катер у причала ([0] (${C8.playerSpawns[0].x};${C8.playerSpawns[0].y}), ОТ-1); Точка эвакуации (${C8.evacPos.x};${C8.evacPos.y}) — вне клеток входа, достижима (ракурсы SUMWOLF-91 ≥ 2,0 кл — прогон рига 2,55+; здесь геометрия точек)`);
ok('R8-ВС-1', [0, 16, 32].every((f) => h8.floors.has(f)) && h8.floors.has(44) && h8.floors.has(48) && h8.floors.has(64) &&
  h8.maxFloor === 64 && h8.maxCeil === 80 && C8.map.ceilH[2 * h8.W + 3] === 20 && C8.map.ceilH[2 * h8.W + 3] - C8.map.floorH[2 * h8.W + 3] === 20 &&
  (C8.map.ramps?.length ?? 0) === 3 && h8.rampBad.length === 0 && r8Unreach === 0,
  `высоты [К] R8-ВС-1: палубы трюм/главная/верхняя 0/16/32, полуют 44, марс 48, воронье гнездо 64 — maxFloor 64 (самый высокий пол проекта, было 52 — R3); потолок «неба» 80 ≥ 80 (глаз с гнезда 72 < 80 — просвет 16, ВЫ-3); трюм 0/20 — самый низкий просвет проекта; 3 рампы градиентом 3; недостижимых стоячих клеток 0 (Ф4-ИНВ-6)`);
{
  let r8Nest = 0, r8NestHit = 0, r8Qd = 0, r8QdHit = 0;
  for (let y = 23; y <= 30; y++) for (let x = 5; x <= 30; x++) {
    const i = y * h8.W + x;
    if (C8.map.cells[i] !== 0 || C8.map.floorH[i] !== 32) continue;
    if (los34(C8.map, 18.5, 23.5, x + 0.5, y + 0.5)) r8Nest++;
    const dxn = x + 0.5 - 18.5, dyn = y + 0.5 - 23.5, ln = Math.hypot(dxn, dyn);
    if (rayHitsCircle(C8.map, null, 18.5, 23.5, dxn / ln, dyn / ln, 40, x + 0.5, y + 0.5, 0.2) >= 0) r8NestHit++;
    if (los34(C8.map, 18.5, 31.5, x + 0.5, y + 0.5)) r8Qd++;
    const dxq = x + 0.5 - 18.5, dyq = y + 0.5 - 31.5, lq = Math.hypot(dxq, dyq);
    if (rayHitsCircle(C8.map, null, 18.5, 31.5, dxq / lq, dyq / lq, 40, x + 0.5, y + 0.5, 0.2) >= 0) r8QdHit++;
  }
  ok('R8-ВС-3', r8Nest >= 40 && r8NestHit >= 40 && r8Qd >= 40 && r8QdHit >= 40,
    `прострелы постов ([К] R8-ВС-3): воронье гнездо (18.5;23.5, пол 64) видит ${r8Nest} и достаёт автонаводкой ${r8NestHit} клеток верхней палубы (пол 32) ≥ 40/40 — прогон спеки 64/49; пост на кромке полуюта (18.5;31.5, пол 44) — ${r8Qd}/${r8QdHit} ≥ 40/40 (прогон 92/89); правило ИИ «глаз 4,5 кл — с ≥ 4 кл»); R8-ВС-5 «гарпунщик не покидает кромку 32 > ПАД-4 = 24, 100 % тиков на посту» — смоук post/fall`);
}
ok('R8-ВС-4', isPassableCell(C8.map, 14, 12, 0, null, false, 0) === false && isPassableCell(C8.map, 16, 12, 0, null, false, 0) === false &&
  bfsH(C8, 14, 12, 1, true, true).dist[9 * h8.W + 15] >= 0 && r8ShaftUp[12 * h8.W + 14] >= 0 &&
  r8ShaftT1[7 * h8.W + 18] < 0 && r8ShaftT1[5 * h8.W + 5] < 0,
  `шахта грузового люка (14..16; 8..11, потолок 48; R8-ВС-4): спуск главная палуба → трюм падением есть (с (14,12) — кромка 16 → 6 HP, санкционирован ярусом 1); подъёма по шахте нет — кромки 16 вверх против Ступени 3 — стена (две клетки главной палубы над шахтой непроходимы с пола 0); логово и погреб через шахту без яруса 2 недостижимы (строгий BFS из шахты с ярусом 1: трапезная и погреб −1 — дверь яруса 2)`);
let r8O17 = 0;
for (let y = 6; y <= 8; y++) for (let x = 17; x <= 19; x++) if (los34(C8.map, 15.5, 2.5, x + 0.5, y + 0.5)) r8O17++;
ok('R8-О-17', r8O17 === 0, `О-17: с поста Капитана (15.5;2.5) за простенком (17..18; 4..5) не видны клетки входа трапезной (17..19; 6..8) — 0 из 9`);
ok('R8-КС', ENEMIES.corsair.hp === 50 && ENEMIES.corsair.armor === 1 && ENEMIES.corsair.speedPerSec === 2.4 &&
  ENEMIES.corsair.hitRadius === 0.3 && ENEMIES.corsair.painChancePct === 45 && ENEMIES.corsair.sightRangeCells === 12 &&
  ENEMIES.corsair.reactionTicks === 30 && ENEMIES.corsair.maxShooters === 2 && ENEMIES.corsair.melee === null &&
  ENEMIES.corsair.ranged.damage === 5 && ENEMIES.corsair.ranged.windupTicks === 24 && ENEMIES.corsair.ranged.recoveryTicks === 72 &&
  ENEMIES.corsair.ranged.burst === 3 && ENEMIES.corsair.ranged.burstIntervalTicks === 5 && ENEMIES.corsair.ranged.spreadDeg === 4 &&
  ENEMIES.corsair.ranged.rangeCells === 10,
  `профиль [К] §6.2 (R8-КС-1…5): корсар 50 HP / броня 1 / 2,4 кл/с / зрение 12 / очередь вида 2 (В-15b — ai-смоук); «компактное скорострельное оружие замкнутых пространств» — очередь 3 по 5, короткий замах 0,4 с, разброс 4,0° (состояние «пира», ст. 1686), дальность 10; ближнего боя у корсара нет (melee null); время до смерти ≥ 6 с — Ф4-В-1`);
ok('R8-ГР', ENEMIES['corsair-harpooner'].hp === 70 && ENEMIES['corsair-harpooner'].armor === 3 && ENEMIES['corsair-harpooner'].speedPerSec === 2.0 &&
  ENEMIES['corsair-harpooner'].hitRadius === 0.35 && ENEMIES['corsair-harpooner'].painChancePct === 30 && ENEMIES['corsair-harpooner'].sightRangeCells === 16 &&
  ENEMIES['corsair-harpooner'].reactionTicks === 36 && ENEMIES['corsair-harpooner'].maxShooters === 1 &&
  ENEMIES['corsair-harpooner'].melee.damage === 12 && ENEMIES['corsair-harpooner'].melee.windupTicks === 24 &&
  ENEMIES['corsair-harpooner'].melee.recoveryTicks === 48 && ENEMIES['corsair-harpooner'].melee.rangeCells === 1.2 &&
  ENEMIES['corsair-harpooner'].ranged.damage === 14 && ENEMIES['corsair-harpooner'].ranged.windupTicks === 66 &&
  ENEMIES['corsair-harpooner'].ranged.recoveryTicks === 108 && ENEMIES['corsair-harpooner'].ranged.burst === 1 &&
  ENEMIES['corsair-harpooner'].ranged.spreadDeg === 1 && ENEMIES['corsair-harpooner'].ranged.rangeCells === 16,
  `профиль [К] §6.2 (R8-ГР-1…5): гарпунщик 70 HP («вес гарпуна» — тело горца) / броня 3 («против брони солдат») / 2,0 кл/с / зрение 16 / очередь 1; единственная канонная ближняя атака Корсаров — 12 циклом 1,2 с (ст. 1685), дальняя — один тяжёлый снаряд 14 с телеграфом 1,1 с, разброс 1,0°; гарпун ≥ 12 с и ближний ≥ 6 с — Ф4-В-1; melee.rangeCells 1,2 — поле вне таблицы §6.2 (риг спеки, = радиусу удара рейдера — ратифицирует владелец)`);
ok('R8-КП', ENEMIES['corsair-captain'].hp === 1200 && ENEMIES['corsair-captain'].armor === 4 && ENEMIES['corsair-captain'].speedPerSec === 1.2 &&
  ENEMIES['corsair-captain'].hitRadius === 0.45 && ENEMIES['corsair-captain'].painChancePct === 0 && ENEMIES['corsair-captain'].reactionTicks === 0 &&
  ENEMIES['corsair-captain'].maxShooters === 0 && ENEMIES['corsair-captain'].melee === null &&
  ENEMIES['corsair-captain'].ranged.damage === 5 && ENEMIES['corsair-captain'].ranged.windupTicks === 48 &&
  ENEMIES['corsair-captain'].ranged.recoveryTicks === 124 && ENEMIES['corsair-captain'].ranged.burst === 3 &&
  ENEMIES['corsair-captain'].ranged.spreadDeg === 1.5 && ENEMIES['corsair-captain'].ranged.rangeCells === 18 &&
  ttdMin('corsair-captain', 6) >= 10 && !GUARD_SHIELD.kinds.includes('corsair-captain'),
  `Капитан ([К] §6.2/§7, R8-КП-1…3): 1200 × СЛ-2 × ОТ-7 / 4 / 1,2 / боли нет — перенос тел боссов 1:1; гарпунные пушки клана очередью 3 по 5 (цикл 3,07 с — константа телеграфа боссов); время до смерти 6 кл ${ttdMin('corsair-captain', 6).toFixed(1)} ≥ 10 (R8-КП-1); О-17 — R8-О-17; ЩИТА НЕТ (R8-КП-3): guardShieldPct = 0 — вида нет в GUARD_SHIELD.kinds ([К] §7: «Авторитет капитана…» — не поле; канон щита не даёт)`);
// Пересечения дверей маршрута — по восстановленным путям BFS (ревью 343): R8 —
// ворота ×2 (туда и deckE→gate обратно), штурманская ×2 (вход и выход к полуюту),
// люк запад ×1 (выход — старт ноги deckW→hatchW), люк восток ×1 (вход rampE→deckE),
// арсенал ×2, погреб ×2, трапезная ×2 — итого 12.
const r8DoorSet = doorSetOf(C8);
let r8DoorCross = 0;
for (let k = 0; k < R8_ROUTE.length - 1; k++) r8DoorCross += legDoors(C8, r8DoorSet, R8_P[R8_ROUTE[k]], R8_P[R8_ROUTE[k + 1]], 2, R8_FALL_FROM.has(R8_ROUTE[k]));
const r8MoveSec = r8Cells / minSpeed34 + r8DoorCross * (DOORS.openTicks / TICKS_PER_SEC);
ok('Ф4-Т-3 R8', r8Cells === 195 && r8Cells <= 233 && r8DoorCross === 12 && [DIFFICULTY.edge.raidSeconds, DIFFICULTY.depth.raidSeconds, DIFFICULTY.deep.raidSeconds, DIFFICULTY.eclipse.raidSeconds].every((s) => r8MoveSec / s <= 0.15),
  `обязательный маршрут с секретом 2 и дверями — ${r8Cells} кл: чистое движение = ${v(r8Cells / minSpeed34)} с, с ${r8DoorCross} пересечениями дверей (по восстановленным путям BFS, по ${DOORS.openTicks / TICKS_PER_SEC} с на дверь — [К] Д-1) ${v(r8MoveSec)} с = ${v(100 * r8MoveSec / DIFFICULTY.edge.raidSeconds)} / ${v(100 * r8MoveSec / DIFFICULTY.depth.raidSeconds)} / ${v(100 * r8MoveSec / DIFFICULTY.deep.raidSeconds)} / ${v(100 * r8MoveSec / DIFFICULTY.eclipse.raidSeconds)} % (Окраина/Глубина/Глубокая/Затмение) ≤ 15 %. [К] §4.7 197 кл: ноги маршрута рига — приближения между зонами (сумма ног 193 ≠ 197), BFS-ноги между клетками дали −2; крюк «Воронье гнездо» (+46 [К]) — секрет 1 до замков, в обязательный маршрут не входит (иначе 241 > 233); критерий ≤ 233 кл держится`);

// ── R9. «Подземелья Хиросимы» ([К] §5; карта content 361) ──
console.log('\n== R9. «Подземелья Хиросимы» ([К] §5/§10; SUMWOLF-360/361) ==');
// Маршрут Т-3 ([К] §5.2): брошенный пост МИСП → ворота → верхние туннели →
// лагерь («пропуск МИСП», ярус 1) → кромка «Провала» → спрыг 16 (секрет 1) →
// лестница кармана → шлюз запад → западная рампа → средние туннели → лестница
// в западный коридор → камера пыток («ритуальный клинок», ярус 2) → обитель
// палача → галерея → сход на кольцо → дно ямы → Главный палач → рампа-выход →
// галерея → обитель → крюк: восточная рампа вниз, зал украшений (секрет 2) →
// восточная лестница → шлюз восток → верхние туннели → ворота → эвакуация.
const R9_P = { spawn: [1, 27], gate: [4, 26], camp: [22, 26], provEdge: [12, 29], prov: [11, 29], provStair: [8, 30], provTop: [8, 25], hatchW: [4, 22], rampWTop: [4, 21], rampWBot: [4, 16], mid: [4, 15], stairTop: [3, 11], stairBot: [3, 6], west: [3, 5], blade: [1, 1], obDoor: [16, 12], gal: [16, 11], ring: [16, 9], pit: [16, 8], boss: [14, 2], rampOut: [22, 7], rampOutTop: [23, 5], galOut: [23, 10], hookTop: [27, 11], hookBot: [27, 5], hall2: [28, 3], eStairBot: [27, 15], eStairTop: [27, 21], hatchE: [27, 22], evac: [2, 29] };
const R9_ROUTE = ['spawn', 'gate', 'camp', 'provEdge', 'prov', 'provStair', 'provTop', 'hatchW', 'rampWTop', 'rampWBot', 'mid', 'stairTop', 'stairBot', 'west', 'blade', 'west', 'stairTop', 'mid', 'obDoor', 'gal', 'ring', 'pit', 'boss', 'rampOut', 'rampOutTop', 'galOut', 'obDoor', 'hookTop', 'hookBot', 'hall2', 'hookBot', 'hookTop', 'eStairBot', 'eStairTop', 'hatchE', 'gate', 'evac'];
const R9_FALL_FROM = new Set(['provEdge', 'gal', 'ring']); // спрыг «Провала» 16 → 6 HP, два схода амфитеатра 8 → 0 HP
let r9Cells = 0;
for (let k = 0; k < R9_ROUTE.length - 1; k++) r9Cells += legH(C9, R9_P[R9_ROUTE[k]], R9_P[R9_ROUTE[k + 1]], 2, R9_FALL_FROM.has(R9_ROUTE[k]));
const r9Full = bfsH(C9, ...R9_P.spawn, 2).dist;
const r9D0a = bfsH(C9, ...R9_P.spawn, 0, true, true).dist;
const r9D1a = bfsH(C9, ...R9_P.spawn, 1, true, true).dist;
const r9D2a = bfsH(C9, ...R9_P.spawn, 2, true, true).dist;
let r9Unreach = 0;
for (let i = 0; i < C9.map.cells.length; i++) if (C9.map.cells[i] === 0 && C9.map.ceilH[i] - C9.map.floorH[i] >= HEIGHTS.minClearanceUnits && r9Full[i] < 0) r9Unreach++;
const r9EvacCell = `${Math.floor(C9.evacPos.x)},${Math.floor(C9.evacPos.y)}`;
const r9ProvT0 = bfsH(C9, 11, 29, 0, true, true).dist; // из кармана «Провала» без яруса 1
const r9PitStrict = bfsH(C9, 16, 8, 2).dist; // из дна ямы — без падений (Ф4-ИНВ-6)
ok('R9-1', /export const RAID9_ID = 'sumwolf-raid-9'/.test(raidsSrc) && /import\('\.\/hiroshima-map'\)\.then\(\(m\) => m\.createHiroshimaRaidMap\(\)\)/.test(raidsSrc) &&
  C9.heightSectors.length === 28 && (C9.map.ramps?.length ?? 0) === 3 && C9.map.width === 32 && C9.map.height === 32,
  `реестр: RAID9_ID 'sumwolf-raid-9' → createHiroshimaRaidMap (raids.ts); RaidMapData с heightSectors ${C9.heightSectors.length} (25 плоских + 3 рампы) и рампами 3; сетка 32×32; validateRaidData зелёная`);
ok('R9-2', h9.byKind['hiroshima-hunter'] === 22 && h9.byKind['hiroshima-torturer'] === 10 && h9.byKind['hiroshima-executioner'] === 1 &&
  (h9.byKind.puppet ?? 0) === 0 && (h9.byKind.puppeteer ?? 0) === 0 && (h9.byKind.preacher ?? 0) === 0 &&
  (h9.byKind.highlander ?? 0) === 0 && (h9.byKind.corsair ?? 0) === 0 && h9.dupCells.length === 0 && h9.badCells.length === 0,
  `состав [К] §5.1: 22 охотника + 10 палачей + Главный палач (канон: «отправляют большое количество своих охотников по подземным туннелям», ст. 1728; «верхушка… участвует в пытках», ст. 1727); прочих видов — 0; клетки свободны, не дверные, повторов нет${h9.badCells.length ? '; ПРОБЛЕМЫ: ' + h9.badCells.map((s) => `${s.kind}@${s.x},${s.y}`).join('; ') : ''}`);
ok('R9-2b', h9.guards.length === 6 && h9.guards.every((g) => g.kind !== 'hiroshima-executioner') && h9.lairHp === 1600 &&
  Math.abs(h9.lairHp - (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp)) / (ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp) <= 0.10,
  `HP логова (R9-2b): босс ${ENEMIES['hiroshima-executioner'].hp} + 6 стражей-узлов с тегом guard (2 охотника + 4 палача ямы и палаты) = ${h9.lairHp} против кукольной базы ${ENEMIES.puppeteer.hp + 13 * ENEMIES.puppet.hp} — дрейф +5,8 % ≤ 10 %; HP крыльев до логова ${h9.wingsHp} ([К] 1450 — монотонность давления R4 1405 < R8 1420 < R9 1450); страж не босс`);
ok('R9-3', h9.standing === 671 && near(h9.standing / (h9.enemies.length - 1), 21.0, 0.05) &&
  h9.standing >= 660 && h9.standing <= 690 && h9.standing / (h9.enemies.length - 1) >= 20 && h9.standing / (h9.enemies.length - 1) <= 25,
  `сетка 32×32, стоячих ${h9.standing} — рамка [К] R9-ПЛ-1 660–690 (скелет 671) = факт; плотность ${(h9.standing / (h9.enemies.length - 1)).toFixed(1)} — рамка R9-ПЛ-3 20–25, [К] 21,0 (туннели узкие — «нужна густота контакта»). МЕТОДИКА (расхождение 671/677 снято): ${h9.standing} — стоячие (просвет ≥ 16, тело проходит) — число [К] и критерия; 677 — все свободные (cells = 0, RG6-методика), включая 6 щелей-окон — они прозрачны лучу, но телу непроходимы; живое число для ПЛ-1/плотности — 671`);
ok('R9-4', C9.doors.length === 5 && C9.doors.filter((d) => d.lockTier === 1).map((d) => `${d.x},${d.y}`).sort().join(' ') === '27,22 4,22' &&
  C9.doors.filter((d) => d.lockTier === 2).map((d) => `${d.x},${d.y}`).sort().join(' ') === '16,12 28,4' && PICKUPS.pass.tiers === 2 &&
  JSON.stringify(C9.passTiers) === JSON.stringify({ 1: 'item:pass', 2: 'item:trophy-blade' }) &&
  JSON.stringify(C9.passKinds) === JSON.stringify({ 1: 'misp', 2: 'trophy' }) &&
  JSON.stringify(C9.passNames) === JSON.stringify({ 1: 'пропуск МИСП погибшей группы', 2: 'ритуальный клинок палача' }) &&
  C9.doors.filter((d) => d.texture === wallId('DOOR_TEXTURE')).length === 3,
  `дверей ${C9.doors.length} (R9-4): ярус 1 — шлюзы МИСП (4,22) и (27,22) перед ОБОИМИ спусками в средние туннели; ярус 2 — обитель палача (16,12) и зал украшений (28,4); пропусков ${PICKUPS.pass.tiers} — в одном Рейде два рода ключей ([К] §8): ярус 1 «пропуск МИСП погибшей группы» (item:pass, род misp — объект Инициативы: Avoid «трофей» о пропуске), ярус 2 Ключ-трофей «ритуальный клинок палача»; полотна: ворота и шлюзы DOOR_TEXTURE (заграждения Инициативы), двери логова DOOR_BASE`);
ok('R9-5', h9.items('medkit') === 8 && h9.items('ammoCrate') === 24 && h9.items('pass') === 2 &&
  ['shkval', 'marseleza', 'persival', 'rukh', 'suleiman'].every((w) => h9.items(w) === 1),
  `груз [К] §5.6/§9: аптечек ${h9.items('medkit')} (пост 1, верхние 2, «Провал» 1, средние 2, западный коридор 1, яма 1), ящиков ${h9.items('ammoCrate')} (12 по крыльям + 12 маршрутных дропов SUMWOLF-176), ключей 2, стволов 5 по одному («Шквал» пост, «Марсельеза» лагерь, «Персиваль» средние запад, «Птица Рух» «Провал», «Сулейман» зал украшений)`);
ok('R9-6', C9.secrets.length === 2 && RAID_SECRETS === 2 && C9.secrets[0].id === 'collapse' && C9.secrets[0].name === 'Провал' &&
  JSON.stringify(C9.secrets[0].area) === JSON.stringify({ x: 9, y: 29, w: 3, h: 2 }) && C9.secrets[1].id === 'trophy-hall' &&
  C9.secrets[1].name === 'Зал украшений' && JSON.stringify(C9.secrets[1].area) === JSON.stringify({ x: 26, y: 1, w: 5, h: 3 }),
  `секретов ${C9.secrets.length} (Э-6): «Провал» (9..11; 29..30, карман 16 — до замков, награда за спрыг 16 → 6 HP с возвратом лестницей) и «Зал украшений» (26..30; 1..3 — за ярусом 2, вниз по восточной рампе)`);
ok('R9-7', C9.playerSpawns.length === 5 && r9Full[Math.floor(C9.evacPos.y) * h9.W + Math.floor(C9.evacPos.x)] >= 0 &&
  !C9.playerSpawns.some((p) => `${Math.floor(p.x)},${Math.floor(p.y)}` === r9EvacCell),
  `Точек входа ×5 — двор брошенного поста МИСП ([0] (${C9.playerSpawns[0].x};${C9.playerSpawns[0].y}), ОТ-1); Точка эвакуации (${C9.evacPos.x};${C9.evacPos.y}) — вне клеток входа, достижима`);
ok('R9-ВС-1', [0, 8, 16, 32].every((f) => h9.floors.has(f)) && C9.map.ceilH[5 * h9.W + 3] === 20 &&
  C9.map.ceilH[15 * h9.W + 4] === 32 && C9.map.ceilH[27 * h9.W + 1] === 48 && C9.map.ceilH[2 * h9.W + 14] === 56 &&
  (C9.map.ramps?.length ?? 0) === 3 && h9.rampBad.length === 0 && r9Unreach === 0,
  `высоты [К] R9-ВС-1: горизонты нижний/средний/верхний 0/16/32, кольцо амфитеатра 8; потолки горизонтов 20/32/48 (туннели ровно +16 — вид «под землёй», LOS короткий), яма и палата — «пещера» 56; 3 рампы градиентом 3 (западная, восточная, рампа-выход из ямы); недостижимых стоячих клеток 0 (Ф4-ИНВ-6)`);
{
  let r9Gal = 0, r9GalHit = 0, r9GalTot = 0;
  for (let y = 1; y <= 9; y++) for (let x = 6; x <= 22; x++) {
    const i = y * h9.W + x;
    if (C9.map.cells[i] !== 0) continue;
    const f = C9.map.floorH[i];
    if (f !== 0 && f !== 8) continue;
    r9GalTot++;
    if (los34(C9.map, 16.5, 10.5, x + 0.5, y + 0.5)) r9Gal++;
    const dx = x + 0.5 - 16.5, dy = y + 0.5 - 10.5, len = Math.hypot(dx, dy);
    if (rayHitsCircle(C9.map, null, 16.5, 10.5, dx / len, dy / len, 40, x + 0.5, y + 0.5, 0.2) >= 0) r9GalHit++;
  }
  ok('R9-ВС-3', r9Gal >= 40 && r9GalHit >= 30,
    `прострел амфитеатра ([К] R9-ВС-3): с галереи (16.5;10.5, пол 16) видно ${r9Gal} из ${r9GalTot} клеток ямы и кольца (полы 0/8 в 6..22; 1..9), достаёт автонаводкой ${r9GalHit} — критерий ≥ 40 / ≥ 30; прогон спеки 108/142 — окно счёта рига шире (142 против ${r9GalTot} клеток пола 0/8), критерий держится на обеих методиках`);
}
ok('R9-ВС-4', r9PitStrict[9 * h9.W + 16] >= 0 && r9PitStrict[5 * h9.W + 23] >= 0 && r9PitStrict[15 * h9.W + 4] >= 0 &&
  r9PitStrict[7 * h9.W + 6] >= 0 && r9PitStrict[8 * h9.W + 6] >= 0,
  `амфитеатр — не ловушка (R9-ВС-4, Ф4-ИНВ-6): из дна ямы (16,8) БЕЗ падений есть путь на кольцо (через сход-ступени (6,7)=3 и (6,8)=6 — находка прогона №1, строгий BFS ${r9PitStrict[9 * h9.W + 16]} кл) и наверх — рампа-выход из ямы (низ открыт дну с запада: (23,5) через ${r9PitStrict[5 * h9.W + 23]} кл, до средних туннелей ${r9PitStrict[15 * h9.W + 4]} кл)`);
ok('R9-ВС-5', legH(C9, R9_P.provEdge, R9_P.prov, 2, true) === 1 && bfsH(C9, 11, 29, 2).dist[25 * h9.W + 8] >= 0 &&
  r9ProvT0[15 * h9.W + 4] < 0 && r9ProvT0[25 * h9.W + 8] >= 0,
  `«Провал» (секрет 1, 9..11; 29..30, карман 16; R9-ВС-5): спрыг 16 → 6 HP с кромки (12,29) есть — 1 кл падением (санкционирован — карман до замков); подъём — лестницей x=8 (5 ступеней 19..31, строгий BFS из кармана до (8,25) есть); карман отгорожен стенами от среднего горизонта — без яруса 1 средние туннели недостижимы И через карман (BFS из кармана tier 0 любым падением: (4,15) −1 — замок яруса 1 не обходит, правило 349)`);
ok('R9-ЗМ', !re34(r9D0a, R9_P, 'mid', h9.W) && !re34(r9D0a, R9_P, 'west', h9.W) && re34(r9D0a, R9_P, 'camp', h9.W) &&
  re34(r9D0a, R9_P, 'prov', h9.W) && !re34(r9D0a, R9_P, 'blade', h9.W) && re34(r9D1a, R9_P, 'mid', h9.W) &&
  re34(r9D1a, R9_P, 'blade', h9.W) && !re34(r9D1a, R9_P, 'gal', h9.W) && !re34(r9D1a, R9_P, 'pit', h9.W) &&
  !re34(r9D1a, R9_P, 'hall2', h9.W) && re34(r9D2a, R9_P, 'gal', h9.W) && re34(r9D2a, R9_P, 'pit', h9.W) && re34(r9D2a, R9_P, 'hall2', h9.W),
  `замки (R9-ЗМ, правило 349 порции — ЛЮБЫМ падением): средние туннели без яруса 1 недостижимы — по рампе, по лестнице и любым падением («Провал» — замкнутый карман, 0 обходов); «пропуск МИСП» до замков; камера пыток с ярусом 1 ([К] §5.4 «клинок с ярусом 1 — true»); галерея, яма и зал украшений — только с ярусом 2; восточная рампа ведёт в восточный коридор, не в яму`);
{
  // ОК-1: щелей-окон ровно 6, каждая (F+7, F+14) при F ∈ {16, 32}; клетки по обе
  // стороны — пол F; непроходима телу, прозрачна глазу с пола F; рядом без
  // ступеней/рамп. Список — [К] §5.3: (9..11; 24) = (39, 46), (14..16; 14) = (23, 30).
  const WIN = [[9, 24], [10, 24], [11, 24], [14, 14], [15, 14], [16, 14]];
  let r9WinBad = 0;
  for (const [x, y] of WIN) {
    const i = y * h9.W + x;
    const F = C9.map.floorH[i], Ce = C9.map.ceilH[i];
    // «по обе стороны» — ряды севера/юга окна: пол F, плоские стоячие клетки
    // (латеральные соседи окна — толща стены-бойницы, пол там не нормируется).
    const fn = C9.map.floorH[(y - 1) * h9.W + x], fs = C9.map.floorH[(y + 1) * h9.W + x];
    const okWin = (F === 39 && Ce === 46 && fn === 32 && fs === 32) || (F === 23 && Ce === 30 && fn === 16 && fs === 16);
    if (!okWin ||
      isPassableCell(C9.map, x, y, F, null, false, F) !== false ||
      !los34(C9.map, x + 0.5, y - 0.5, x + 0.5, y + 1.5) ||
      (C9.map.rampId?.[i] ?? 0) !== 0 || (C9.map.rampId?.[(y - 1) * h9.W + x] ?? 0) !== 0 || (C9.map.rampId?.[(y + 1) * h9.W + x] ?? 0) !== 0) r9WinBad++;
  }
  ok('R9-ОК-1', h9.lowClear === 6 && r9WinBad === 0,
    `щели-окна ([К] R9-ОК-1, Ф4-ИНВ-7 — первая постановка окон в проекте): ровно 6 клеток с полом > 0 и просветом < 16 — (9..11; 24) = (39, 46) и (14..16; 14) = (23, 30); каждая (F+7, F+14) при F ∈ {16, 32}; клетки по обе стороны — пол F (глаз F+8: F+8 > F+7 и F+8 < F+14 — насквозь); телу непроходима (подъём 7 > Ступени, просвет 7 < 16), глазу с пола F прозрачна; ступеней и рамп в окне и соседях нет; lowClear = ${h9.lowClear}`);
  let r9Ok2Bad = 0;
  for (const [x, y] of WIN) {
    const F = C9.map.floorH[y * h9.W + x];
    if (r9Full[y * h9.W + x] >= 0 || !los34(C9.map, x + 0.5, y - 0.5, x + 0.5, y + 1.5, F + 8, F + 8)) r9Ok2Bad++;
  }
  ok('R9-ОК-2', r9Ok2Bad === 0,
    `окно не в графе пути (R9-ОК-2): строгий BFS от Точки входа не достигает ни одной из 6 клеток-щелей (окно — бойница, не проход); луч «глаз-глаз» между клетками по обе стороны (глаз F+8 с пола F — явно, не от стены) проходит насквозь — «двор» перед обителью палача и южные туннели видят друг друга: подход к двери яруса 2 под перекрёстным взглядом`);
}
let r9O17 = 0;
for (let y = 7; y <= 10; y++) for (let x = 13; x <= 17; x++) if (los34(C9.map, 14.5, 2.5, x + 0.5, y + 0.5)) r9O17++;
ok('R9-О-17', r9O17 === 0, `О-17: с поста Главного палача (14.5;2.5) за простенком-«стойкой» (12..16; 4) не видны клетки схода в яму (13..17; 7..10) — 0 из 20`);
ok('R9-ОХ', ENEMIES['hiroshima-hunter'].hp === 50 && ENEMIES['hiroshima-hunter'].armor === 2 && ENEMIES['hiroshima-hunter'].speedPerSec === 3.1 &&
  ENEMIES['hiroshima-hunter'].hitRadius === 0.3 && ENEMIES['hiroshima-hunter'].painChancePct === 40 && ENEMIES['hiroshima-hunter'].sightRangeCells === 14 &&
  ENEMIES['hiroshima-hunter'].reactionTicks === 18 && ENEMIES['hiroshima-hunter'].maxShooters === 0 && ENEMIES['hiroshima-hunter'].ranged === null &&
  ENEMIES['hiroshima-hunter'].melee.damage === 11 && ENEMIES['hiroshima-hunter'].melee.windupTicks === 20 &&
  ENEMIES['hiroshima-hunter'].melee.recoveryTicks === 44 && ENEMIES['hiroshima-hunter'].melee.rangeCells === 1.2,
  `профиль [К] §6.3 (R9-ОХ-1…4): охотник 50 HP / костяная броня 2 / 3,1 кл/с («гораздо быстрее обычных людей», ст. 1728 — быстрее базовых 3,0; от него не убегают 5 классов из 7 — дефолт §12 п. 6) / реакция 18 как у куклы («незаметность») / очереди нет; только клинки — 11/20/44, цикл 1,07 с, ranged null; melee.rangeCells 1,2 — поле вне таблицы §6.3 (риг спеки, = ближнику Скар’ло — ратифицирует владелец); время до смерти ≥ 6 с — Ф4-В-1`);
ok('R9-ПЧ', ENEMIES['hiroshima-torturer'].hp === 75 && ENEMIES['hiroshima-torturer'].armor === 4 && ENEMIES['hiroshima-torturer'].speedPerSec === 1.9 &&
  ENEMIES['hiroshima-torturer'].hitRadius === 0.35 && ENEMIES['hiroshima-torturer'].painChancePct === 20 && ENEMIES['hiroshima-torturer'].sightRangeCells === 14 &&
  ENEMIES['hiroshima-torturer'].reactionTicks === 24 && ENEMIES['hiroshima-torturer'].maxShooters === 0 && ENEMIES['hiroshima-torturer'].ranged === null &&
  ENEMIES['hiroshima-torturer'].melee.damage === 13 && ENEMIES['hiroshima-torturer'].melee.windupTicks === 30 &&
  ENEMIES['hiroshima-torturer'].melee.recoveryTicks === 54 && ENEMIES['hiroshima-torturer'].melee.rangeCells === 1.2,
  `профиль [К] §6.3 (R9-ПЧ-1…4): палач 75 HP / тяжёлая костяная 4 («Кто сильнее…», ст. 1727) / 1,9 кл/с (как стрелок Скар’ло) / флинчит реже (20 — «верхушка») / очереди нет; «пыточное оружие» — 13/30/54, цикл 1,4 с, ranged null; время до смерти ≥ 6 с — Ф4-В-1`);
ok('R9-ГП', ENEMIES['hiroshima-executioner'].hp === 1200 && ENEMIES['hiroshima-executioner'].armor === 4 && ENEMIES['hiroshima-executioner'].speedPerSec === 1.2 &&
  ENEMIES['hiroshima-executioner'].hitRadius === 0.45 && ENEMIES['hiroshima-executioner'].painChancePct === 0 && ENEMIES['hiroshima-executioner'].reactionTicks === 0 &&
  ENEMIES['hiroshima-executioner'].maxShooters === 0 && ENEMIES['hiroshima-executioner'].melee === null &&
  ENEMIES['hiroshima-executioner'].ranged.damage === 5 && ENEMIES['hiroshima-executioner'].ranged.windupTicks === 48 &&
  ENEMIES['hiroshima-executioner'].ranged.recoveryTicks === 126 && ENEMIES['hiroshima-executioner'].ranged.burst === 3 &&
  ENEMIES['hiroshima-executioner'].ranged.spreadDeg === 1.5 && ENEMIES['hiroshima-executioner'].ranged.rangeCells === 18 &&
  ttdMin('hiroshima-executioner', 6) >= 10 && !GUARD_SHIELD.kinds.includes('hiroshima-executioner'),
  `Главный палач ([К] §6.3/§7, R9-ГП-1…3): 1200 × СЛ-2 × ОТ-7 / 4 / 1,2 / боли нет — перенос тел боссов 1:1; трофейное снаряжение [game] — дальняя 5 × 3 (иначе босс с поводком 3 кл кайтится издали, дефолт §12 п. 11), рядовые Монстры — только клинки; время до смерти 6 кл ${ttdMin('hiroshima-executioner', 6).toFixed(1)} ≥ 10 (R9-ГП-1); О-17 — R9-О-17; ЩИТА НЕТ (R9-ГП-3): «по праву сильного» сила, не защита — вида нет в GUARD_SHIELD.kinds`);
// Пересечения дверей маршрута — по восстановленным путям BFS (ревью 343): R9 —
// ворота ×2 (туда и hatchE→gate обратно), шлюз запад ×1 (выход — старт ноги
// hatchW→rampWTop), обитель ×2 (вход mid→obDoor и galOut→obDoor на обратном
// пути), зал украшений ×2 (крюк туда и обратно), шлюз восток ×1 = 8.
const r9DoorSet = doorSetOf(C9);
let r9DoorCross = 0;
for (let k = 0; k < R9_ROUTE.length - 1; k++) r9DoorCross += legDoors(C9, r9DoorSet, R9_P[R9_ROUTE[k]], R9_P[R9_ROUTE[k + 1]], 2, R9_FALL_FROM.has(R9_ROUTE[k]));
const r9MoveSec = r9Cells / minSpeed34 + r9DoorCross * (DOORS.openTicks / TICKS_PER_SEC);
ok('Ф4-Т-3 R9', r9Cells === 229 && r9Cells <= 233 && r9DoorCross === 8 && [DIFFICULTY.edge.raidSeconds, DIFFICULTY.depth.raidSeconds, DIFFICULTY.deep.raidSeconds, DIFFICULTY.eclipse.raidSeconds].every((s) => r9MoveSec / s <= 0.15),
  `обязательный маршрут с ОБЕИМИ секретами и дверями — ${r9Cells} кл (201 без крюка + 18 крюка «Зал украшений»): чистое движение = ${v(r9Cells / minSpeed34)} с, с ${r9DoorCross} пересечениями дверей (по восстановленным путям BFS) ${v(r9MoveSec)} с = ${v(100 * r9MoveSec / DIFFICULTY.edge.raidSeconds)} / ${v(100 * r9MoveSec / DIFFICULTY.depth.raidSeconds)} / ${v(100 * r9MoveSec / DIFFICULTY.deep.raidSeconds)} / ${v(100 * r9MoveSec / DIFFICULTY.eclipse.raidSeconds)} % (Окраина/Глубина/Глубокая/Затмение) ≤ 15 %. [К] §5.7 221 кл: BFS-ноги между клетками длиннее приближённых ног рига на 8 (задокументированные ноги 201 = сумма 56+66+79); критерий ≤ 233 кл держится, на «Затмении» до порога 15 % — ${v(15 - 100 * r9MoveSec / DIFFICULTY.eclipse.raidSeconds)} п. п.: узкий запас Т-3 R9 — плейтест кромок важен`);

console.log(`\nBALANCE CHECK: ${fails === 0 ? 'PASS' : 'FAIL'} (${oks} ok, ${fails} failed)`);
process.exit(fails === 0 ? 0 : 1);
