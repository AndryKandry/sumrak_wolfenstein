/**
 * GC-проба фазы ядер спрайтов (SUMWOLF-372) — изолированный детерминированный
 * замер аллокаций. Запускается смоуком движка (tests/render/engine-smoke.mjs,
 * пин CR11) как ДОЧЕРНИЙ ПРОЦЕСС (execFileSync) на том же собранном бандле
 * (tmp/engine-smoke, родитель собирает его bundle()) с флагом
 * --max-semi-space-size=1 (задаёт родитель): в процессе смоука счёт GC меряет
 * и адаптивный размер young generation V8 («плавает» независимо от кода), в
 * свежем процессе мера детерминирована. Метод — tests/render/gc-a5.mjs и
 * A-секция смоука wiring (SUMWOLF-379): прогрев тем же замыканием, ТРИ окна,
 * пин берёт МИНИМУМ; устойчивая аллокация даёт сборки в каждом окне.
 *
 * Что меряет: SpriteRenderer.draw на 7 спрайтах со светящимися ядрами
 * (шесть субпиксельных — фаза ядер работает каждый кадр — и одна ближняя),
 * сдвиг горизонта меняется каждый кадр (новые фазы). Таблица ядер построена
 * один раз (setTextures) — в кадре аллоцировать нечему.
 *
 * Вывод: `GCC_GC=<минимум по 3 окнам>`, справочно `GCC_WINDOWS=<счёт каждого
 * окна>` и `GCC_ETALON=<окна эталона>`; код возврата 1, если минимум не ноль
 * (или путь выродился — тогда «неизвестно»). Окно n = 300 000: при
 * semi-space 1 МБ одна аллокация на кадр (~16 Б × 300 000 = 4,8 МБ)
 * гарантированно будит Scavenge.
 */
import url from 'node:url';
import nodePath from 'node:path';

const OUT = nodePath.resolve(nodePath.dirname(url.fileURLToPath(import.meta.url)), '../../tmp/engine-smoke');
const load = (name) => import(url.pathToFileURL(nodePath.resolve(OUT, `${name}.mjs`)).href);

let gcEvents = 0;
const { PerformanceObserver } = await import('node:perf_hooks');
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve) => setImmediate(resolve));

const W = 320;
const H = 200;
const engine = await load('engine');
const spriteAssets = await load('sprites');
const { Raycaster, FrameBuffer, Camera } = engine;
const table = spriteAssets.createSpriteTable();
const textures = spriteAssets.createSpriteTextures();
const rc = new Raycaster({
  width: W,
  height: H,
  style: { floor: 0x241f2a, ceiling: 0x141217, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 },
  missingTexture: engine.createTexture(64, 64, () => 0xe74c3c),
  spriteTextures: textures,
  viewport: { x: 0, y: 0, width: W, height: 160 },
});
const frame = new FrameBuffer(W, H);
const cam = new Camera();
/** Сдвиг спрайта вбок, кл, который сдвигает его по экрану ровно на phi px на глубине D. */
const phaseLateral = (phi, D) => phi * ((D * engine.CAMERA_PLANE) / 160);
const cast = [
  ['puppet', 16, 0],
  ['puppeteer', 22, -0.3],
  ['preacher', 18, 0.2],
  ['item:anomaly-node', 16, -0.1],
  ['fx:preacher-jet', 14, 0.1],
  ['item:evac', 30, 0.4],
  ['puppet', 5, -0.2], // ближняя: ядра крупнее пикселя, правило не действует
].map(([key, D, lateral]) => {
  const asset = table.get(key);
  return { texture: asset.texture, x: 1.5 + D, y: 1.5 + phaseLateral(lateral, D), width: asset.width, height: asset.height, vMove: asset.vMove };
});
const zOpen = new Float32Array(W).fill(Number.POSITIVE_INFINITY);

// Контроль невырожденности: фаза ядер действительно рисует (глаза куклы на
// 16 кл — 2 чистых pelena4 в кадре), иначе «0 GC» ничего не доказывал бы.
const PELENA4 = engine.toPixel(0xf2656b) | 0;
cam.set(1.5, 1.5, 0);
frame.pixels.fill(0);
rc.sprites.setHorizonShift(0);
rc.sprites.draw(frame, cam, [cast[0]], zOpen, rc.shading, null, null, false);
let lit = 0;
for (let i = 0; i < frame.pixels.length; i++) if ((frame.pixels[i] | 0) === PELENA4) lit++;
if (lit !== 2) {
  console.log(`GCC_GC=неизвестно (глаза куклы на 16 кл: ${lit} px, ожидалось 2)`);
  process.exit(1);
}

// Приёмник — Smi: накопление пикселя (Uint32 → double) в переменную модуля
// само боксит и даёт сборки, не имеющие отношения к движку.
let sink = 0;
const run = (n) => {
  for (let i = 0; i < n; i++) {
    rc.sprites.setHorizonShift(i & 15); // каждый кадр — новая фаза
    cam.set(1.5, 1.5, 0);
    rc.sprites.draw(frame, cam, cast, zOpen, rc.shading, null, null, false);
    sink = (sink ^ frame.pixels[80 * W + 160]) & 0xffff;
  }
};
const N = 300000;
/** Числа GC в каждом из трёх окон по n вызовов body(n); прогрев — тем же body. */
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
// Калибровка — первой: после аллоцирующего цикла young generation растёт,
// и эталон, не пойманный в каждом окне, означал бы, что минимум по окнам ослеп.
const box = { value: null };
const etalon = await windows((n) => {
  for (let i = 0; i < n; i++) box.value = { v: i }; // 16 Б/кадр — эталон A0 смоука wiring
}, N);
const counts = await windows(run, N);
const result = Math.min(...counts);

console.log(`GCC_GC=${result}`);
console.log(`GCC_WINDOWS=${counts.join('/')}`);
console.log(`GCC_ETALON=${etalon.join('/')}`);
process.exit(result === 0 ? 0 : 1);
