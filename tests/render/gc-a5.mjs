/**
 * A5 — изолированный детерминированный замер аллокаций этапа оружия от первого
 * лица (SUMWOLF-216). Запускается смоуком оружия (tests/render/weapon-smoke.mjs)
 * как ДОЧЕРНИЙ ПРОЦЕСС (execFileSync) на том же собранном бандле
 * (tmp/engine-66-116/out-bench, родитель собирает его loadBundle('bench')):
 * в процессе смоука (вить-сборка, сотни кадров и PNG-дампы до замера) счёт GC
 * меряет и адаптивный размер young generation V8 — молодая куча сжимается под
 * оценку аллокаций и счёт «плавает» независимо от кода (SUMWOLF-203 поймал
 * 80/81 именно на этом чеке), в свежем процессе мера детерминирована. Метод —
 * tests/render/gc-a13.mjs (SUMWOLF-220).
 *
 * Что меряет: WeaponViewRenderer.draw на пути 240 снапшотов (ходьба, стрельба
 * очередями, отдача, покачивание). Снапшоты записаны заранее — сами по себе
 * снапшоты Sim аллоцируют (новые объекты на тик), измеряется только рендер;
 * кадр — переиспользуемый FrameBuffer. Возраст выстрела 1, как в смоуке.
 *
 * Вывод: строка `A5_GC=<минимум по 3 окнам>` (+ справочная строка
 * `A5_WINDOWS=<счёт каждого окна>`); код возврата 1, если минимум не ноль
 * (или путь выродился — тогда «неизвестно»). Окно n = 100000: при
 * --max-semi-space-size=1
 * одна аллокация на вызов (~16 Б × 100000 = 1,6 МБ) гарантированно будит
 * Scavenge — чувствительность не хуже эталона A0 смоука wiring. Флаг
 * --max-semi-space-size=1 задаёт родитель.
 */
import { leadOf } from '../lib/lead.mjs';
import url from 'node:url';
import nodePath from 'node:path';

const OUT = nodePath.resolve(nodePath.dirname(url.fileURLToPath(import.meta.url)), '../../tmp/engine-66-116/out-bench');
const load = () => import(url.pathToFileURL(nodePath.resolve(OUT, 'bundle.mjs')).href);

let gcEvents = 0;
const { performance, PerformanceObserver } = await import('node:perf_hooks');
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const W = 320;
const H = 200;
const DT = 1000 / 60;

const m = await load();
const { Sim, createRaidMap, VIEW_3D, createWeaponViews, MELEE_TIMING, RECOIL_STEP, RECOIL_TICKS, engine } = m;
const { FrameBuffer, WeaponViewRenderer } = engine;

const atlas = createWeaponViews();
const view = new WeaponViewRenderer({
  width: W, height: H, viewport: VIEW_3D, perseusId: 'perseus', atlas,
  // Стиль сборщика — те же числа, что canvas-renderer.ts (из контракта src/assets и DESIGN.md).
  style: { recoilTicks: RECOIL_TICKS, recoilStep: RECOIL_STEP, swing: MELEE_TIMING, bobMaxX: 2, bobMaxY: 3, ventWarmAt: 0.5, ventHotAt: 0.8 },
});
const frame = new FrameBuffer(W, H);

// Тот же путь, что в смоуке (A5): assault, 10 тиков покоя, ходьба вперёд,
// стрельба очередями каждые 24 тика, 240 снапшотов. Sim детерминирован.
const sim = new Sim(20261126, createRaidMap(), 'assault');
for (let i = 0; i < 10; i++) sim.update(DT);
sim.apply({ kind: 'move', dir: 1 });
const path = [];
const bobs = new Set();
let lit = 0;
for (let i = 0; i < 240; i++) {
  if (i % 24 === 0) sim.apply({ kind: 'fire', down: true });
  sim.update(DT);
  const sn = sim.getSnapshot();
  view.draw(frame, leadOf(sn), sn.tick, 1);
  bobs.add(`${view.bobX},${view.bobY}`);
  path.push(sn);
}
for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] !== 0) lit++;

// Контроль не вырожденности: этап действительно рисует и качается на пути.
if (bobs.size < 8 || lit === 0) {
  console.log(`A5_GC=неизвестно (сдвигов ${bobs.size}, ожидалось ≥ 8; непустых пикселей ${lit})`);
  process.exit(1);
}

let k = 0;
const run = (n) => {
  for (let i = 0; i < n; i++) {
    const sn = path[k++ % path.length];
    view.draw(frame, leadOf(sn), sn.tick, 1);
  }
};
// Прогрев тем же замыканием (компиляция нового замыкания сама даёт GC —
// методика A-секции смоука wiring), затем ТРИ окна — пин берёт МИНИМУМ
// (SUMWOLF-379): шум счёта односторонний (редьюсер памяти V8 и адаптивный
// размер young generation на паузах между окнами), одиночная лишняя сборка
// пином не считается, устойчивая аллокация даёт сборки в каждом окне.
run(20000);
const counts = [];
for (let w = 0; w < 3; w++) {
  await tick();
  await tick();
  const before = gcEvents;
  run(100000);
  await tick();
  await tick();
  counts.push(gcEvents - before);
}
const result = Math.min(...counts);

console.log(`A5_GC=${result}`);
console.log(`A5_WINDOWS=${counts.join('/')}`);
process.exit(result === 0 ? 0 : 1);
