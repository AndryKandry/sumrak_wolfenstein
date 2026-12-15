/**
 * GC-проба стен на рамповой карте (SUMWOLF-373) — изолированный детерминированный
 * замер аллокаций. Запускается смоуком движка (tests/render/engine-smoke.mjs,
 * пины SEG4) как ДОЧЕРНИЙ ПРОЦЕСС (execFileSync) на том же собранном бандле
 * (tmp/engine-smoke) с --max-semi-space-size=1 (задаёт родитель); метод —
 * tests/render/gc-a5.mjs и A-секция смоука wiring (SUMWOLF-379): прогрев тем же
 * замыканием, ТРИ окна, пин берёт МИНИМУМ. Сдвиг горизонта меняется каждый
 * кадр (кеш строк сегментов стареет эпохой и пересчитывается на месте).
 *
 * Сцена — та же геометрия, что секция SEG смоука движка: коридор с рампой
 * (x 6..7), пол 6, потолок 12, спуск на пол 3, две зоны. Вид 160×48 (в смоуке
 * 320×160, ADR-0005): работа столбца и клетки та же по составу, их втрое
 * меньше — окно в 50 000 кадров укладывается в секунды; аллокации от размера
 * вида не зависят (на кадр — одно и то же число вопросов миру на клетку).
 *  BEHIND — камера на плоском полу (x 8,5…15,5), рампа позади: в поле зрения
 *           только плоские клетки, непрерывная высота — целыми вопросами миру.
 *           Ожидание — 0 GC (до правки double-вопрос шёл на каждой клетке и
 *           кеш очищался на каждом сдвиге).
 *  FRONT  — рампа по всему виду (x 1,5): выборкам в рамповых клетках движок
 *           задаёт вопрос ЗАПИСЬЮ (EngineWorld.floorHeightAtPoint, SUMWOLF-383):
 *           через границу вызова идут только объекты — ноль аллокаций. До
 *           контракта (движок на double-вопросе floorHeightAt) здесь оставалось
 *           ~12 КБ/кадр: 60 GC за 5000 кадров. Эталон HEAD до SUMWOLF-373
 *           (та же проба): BEHIND — 2947 GC, FRONT — 431 GC за 5000 кадров
 *           (double-вопрос на каждой клетке).
 *
 * Вывод: `GCW_BEHIND=<минимум по 3 окнам>`, `GCW_BEHIND_WINDOWS=…`,
 * `GCW_FRONT_GC=…`, `GCW_FRONT_WINDOWS=…`, `GCW_ETALON_WINDOWS=…`;
 * код возврата 1, если хоть один минимум не ноль или путь выродился.
 */
import url from 'node:url';
import nodePath from 'node:path';

const OUT = nodePath.resolve(nodePath.dirname(url.fileURLToPath(import.meta.url)), '../../tmp/engine-smoke');
const engine = await import(url.pathToFileURL(nodePath.resolve(OUT, 'engine.mjs')).href);
const { Raycaster, FrameBuffer, Camera, SnapshotWorld } = engine;

let gcEvents = 0;
const { PerformanceObserver } = await import('node:perf_hooks');
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const W = 320;
const H = 200;
const VIEW_W = 160;
const VIEW_H = 48;
const STYLE = { floor: 0x241f2a, ceiling: 0x141217, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 };
const SW = 26;
const SH = 5;
const cells = [];
for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) cells.push(y === 0 || y === SH - 1 || x === 0 || x === SW - 1 ? 1 : 0);
const floorH = new Uint8Array(SW * SH);
const ceilH = new Uint8Array(SW * SH).fill(16);
const fill = (array, x0, x1, value) => {
  for (let y = 1; y < SH - 1; y++) for (let x = x0; x < x1; x++) array[y * SW + x] = value;
};
fill(floorH, 8, 16, 6);
fill(floorH, 16, SW - 1, 3);
fill(ceilH, 13, 16, 12);
const RAMP = { axis: 'x', from: 0, to: 6, x: 6, y: 1, w: 2, h: SH - 2 };
const rampId = new Uint8Array(SW * SH);
for (let y = RAMP.y; y < RAMP.y + RAMP.h; y++) for (let x = RAMP.x; x < RAMP.x + RAMP.w; x++) rampId[y * SW + x] = 1;
const ZONES = [{ zone: 'A', floor: 0x3a4a3a, ceiling: 0x202830 }, { zone: 'B', floor: 0x4a3a30, ceiling: 0x302820 }];
const world = new SnapshotWorld(new Map(), ZONES);
world.setMap({ width: SW, height: SH, cells, zones: [{ zone: 'A', rects: [{ x: 0, y: 0, w: 13, h: SH }] }, { zone: 'B', rects: [{ x: 13, y: 0, w: SW - 13, h: SH }] }], floorH, ceilH, rampId, ramps: [RAMP] });
const rc = new Raycaster({
  width: W,
  height: H,
  style: STYLE,
  missingTexture: engine.createTexture(64, 64, () => 0xe74c3c),
  textures: [engine.createTexture(64, 64, () => 0x808080)],
  spriteTextures: [],
  viewport: { x: 0, y: 0, width: VIEW_W, height: VIEW_H },
  zoneStyles: ZONES,
});
const frame = new FrameBuffer(W, H);
const SHIFTS = Array.from({ length: 37 }, (_, i) => -Math.round((24 * i) / 36));
// Камеры сцен собраны заранее: в замеряемом цикле — только объекты и Smi
// (вызов cam.set с double-координатами из цикла сам боксит — это аллокации
// проба, а не движка). Глаз — пол клетки + 0,5: обе сцены стоят на плоском полу.
const cameraAt = (x) => {
  const cam = new Camera();
  cam.set(x, 2.5, 0, world.floorAt(Math.floor(x), 2) / 16 + 0.5);
  return cam;
};
const CAMERAS_BEHIND = Array.from({ length: 8 }, (_, i) => cameraAt(8.5 + i)); // рампа позади
const CAMERAS_FRONT = [cameraAt(1.5)]; // рампа по всему виду

// Контроль невырожденности: рампа на карте, в BEHIND видны сегменты (кеш не пуст).
if (world.hasRamps() !== true || world.hasHeightSectors() !== true) {
  console.log('GCW_BEHIND=неизвестно (у сцены нет рампы или Секторов высоты)');
  process.exit(1);
}

let sink = 0; // приёмник — Smi: накопление пикселя в переменную модуля само боксит
const NO_SPRITES = []; // литерал [] в цикле — массив на каждый кадр: аллокации пробы, не движка
/** Цикл кадра: камера из заранее собранных (по кругу), каждый кадр — новый сдвиг горизонта. */
const loop = (cameras) => (n) => {
  for (let i = 0; i < n; i++) {
    rc.setHorizonShift(SHIFTS[i % 37]);
    rc.render(frame, world, cameras[i % cameras.length], NO_SPRITES, STYLE);
    sink = (sink ^ frame.pixels[(VIEW_H >> 1) * W + (VIEW_W >> 1)]) & 0xffff;
  }
};
/** Числа GC в каждом из трёх окон по n вызовам body(n); прогрев — тем же body. */
const windows = async (body, n) => {
  body(Math.min(n, 20000));
  const counts = [];
  for (let w = 0; w < 3; w++) {
    await tick();
    await tick();
    const before = gcEvents;
    body(n);
    await tick();
    await tick();
    counts.push(gcEvents - before);
  }
  return counts;
};
const min = (counts) => Math.min(...counts);

// Калибровка — первой (после аллоцирующего цикла young generation растёт):
// эталон обязан ловиться в каждом окне, иначе минимум по окнам ослеп.
// Окна: BEHIND 50 000 кадров (1 МБ / 50 000 ≈ 21 Б/кадр — ловит один бокс на
// кадр), FRONT 5000 (порог ≈ 210 Б/кадр: возврат double-вопроса, ≈ 12 КБ/кадр,
// виден сразу).
const N_FRONT = 5000;
const N_BEHIND = 50000;
const box = { value: null };
const etalon = await windows((n) => {
  for (let i = 0; i < n; i++) box.value = new Array(120).fill(i); // ≈ 1 КБ/кадр: 5 МБ за окно — Scavenge в каждом
}, N_FRONT);
if (min(etalon) < 1) {
  console.log(`GCW_BEHIND=неизвестно (эталон 1 КБ/кадр × ${N_FRONT} не пойман в каждом окне: ${etalon.join('/')})`);
  process.exit(1);
}

const behind = await windows(loop(CAMERAS_BEHIND), N_BEHIND);
const front = await windows(loop(CAMERAS_FRONT), N_FRONT);

console.log(`GCW_BEHIND=${min(behind)}`);
console.log(`GCW_BEHIND_WINDOWS=${behind.join('/')}`);
console.log(`GCW_FRONT_GC=${min(front)}`);
console.log(`GCW_FRONT_WINDOWS=${front.join('/')}`);
console.log(`GCW_ETALON_WINDOWS=${etalon.join('/')}`);
process.exit(min(behind) === 0 && min(front) === 0 ? 0 : 1);
