/**
 * A13 — изолированный детерминированный замер аллокаций пути маркеров
 * (SUMWOLF-220, DESIGN v1.5.7.1 §4.12.3). Запускается смоуком wiring как
 * ДОЧЕРНИЙ ПРОЦЕСС (tests/render/wiring-smoke.mjs, секция A) на тех же
 * собранных бандлах: в процессе смоука (вить-сборка, сотни кадров до замера)
 * счёт GC под --max-semi-space-size=1 меряет и адаптивный размер young
 * generation V8 (молодая куча сжимается под оценку аллокаций — счёт
 * «плавает» независимо от кода), в свежем процессе мера детерминирована.
 *
 * Что меряет: drawSquadPointers на готовых кадре и снапшоте (Отряд из пяти,
 * 4 союзника вне кадра — две кромки) с приёмником блоков-пулом (HudBlocks):
 * по образцу A11 — прямой вызов компонента, без рендера. Ведро маркеров —
 * счётчик EDGE_LEN без усадки, результат проекции — модульная запись
 * PROJECTED, строки — таблицы: ни одной аллокации на вызов.
 *
 * Вывод: строка `A13_GC=<минимум по 3 окнам>` (+ справочная строка
 * `A13_WINDOWS=<счёт каждого окна>`); код возврата 1, если минимум не ноль.
 * Флаги --max-semi-space-size=1 задаёт родитель (как npm run test:wiring).
 */
import url from 'node:url';
import path from 'node:path';

const OUT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../../tmp/wiring-smoke/out');
const load = async (name) => import(url.pathToFileURL(path.resolve(OUT, `${name}.mjs`)).href);

let gcEvents = 0;
const { performance, PerformanceObserver } = await import('node:perf_hooks');
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const engine = await load('engine');
const rendererMod = await load('renderer');
const view = await load('hudView');
const simMod = await load('sim');
const raidmapMod = await load('raidmap'); // raid-1 — бывший дефолт sim снят (ADR-0009 п. Б)
const ptr = await load('squadPointers');
const { CanvasRenderer, frameText } = rendererMod;
const { Sim } = simMod;
const { createRaidMap } = raidmapMod;

const game = new CanvasRenderer({
  width: 320,
  height: 200,
  getContext: () => ({
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image) => {},
  }),
});
const frame = game.frame;
const sim = new Sim(20261125, createRaidMap(), 'warrior', ['operator', 'scout', 'assault', 'medic']);
const base = sim.getSnapshot();
const room = { width: 8, height: 8, cells: [], zones: [] };
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) room.cells.push(x === 0 || y === 0 || x === 7 || y === 7 ? 1 : 0);
const mate = (seat, over) => ({ ...base.players[seat], ...over });
/** 4 союзника вне кадра: за спиной и за двумя боковыми кромками (§4.12.3). */
const snap = {
  ...base, tick: 4000, map: room, doors: [], entities: [], projectiles: [], events: [], leadPlayerId: 0,
  players: [
    mate(0, { x: 2.5, y: 4.5, angle: 0 }),
    mate(1, { x: 1.5, y: 6.5 }), // за спиной — правая кромка
    mate(2, { x: 1.5, y: 2.5 }), // левая кромка
    mate(3, { x: 3.5, y: 6.5 }), // правая кромка
    mate(4, { x: 3.5, y: 2.5 }), // правая кромка, дальняя
  ],
};
const sink = new view.HudBlocks();

// Контроль не вырожденности: маркеры действительно рисуются.
sink.begin();
ptr.drawSquadPointers(frame, frameText, snap, sink);
const markers = sink.drawn.length;
if (markers !== 4) {
  console.log(`A13_GC=неизвестно (маркеров ${markers}, ожидалось 4)`);
  process.exit(1);
}

const run = (n) => {
  for (let i = 0; i < n; i++) {
    sink.begin();
    ptr.drawSquadPointers(frame, frameText, snap, sink);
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

console.log(`A13_GC=${result}`);
console.log(`A13_WINDOWS=${counts.join('/')}`);
process.exit(result === 0 ? 0 : 1);
