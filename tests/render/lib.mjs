// Общее для смоуков view-слоя оружия и зонного пола/потолка (tests/render/
// weapon-smoke.mjs, zones-smoke.mjs): сборка бандла (vite lib из entry-bench.ts —
// настоящая цепочка Sim → CanvasRenderer.draw + view-модель), заглушка canvas,
// PNG-дампы, учёт проверок и замеры (время вызова, GC). Перенос из
// tmp/engine-66-116/lib.mjs (SUMWOLF-66/116 → SUMWOLF-127); дампы по-прежнему
// складываются в tmp/engine-66-116/ (weapon-*.png, zones-*.png).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { build } from 'vite';
import { framesToPng } from './png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Корень репозитория. */
export const ROOT = resolve(HERE, '../..');
/** Дампы PNG и сборки бандлов — рабочая папка tmp (в git не коммитится). */
export const OUT = resolve(ROOT, 'tmp', 'engine-66-116');
const ENTRY = resolve(HERE, 'entry-bench.ts');
mkdirSync(OUT, { recursive: true });
export const W = 320;
export const H = 200;

let gcEvents = 0;
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((r) => setTimeout(r, 0));

const repeat = (body, n) => {
  for (let i = 0; i < n; i++) body();
};

/**
 * Минимум числа GC за окно из n вызовов body, по 3 окнам (после разогрева тем
 * же body). Шум счёта односторонний (SUMWOLF-287/379): лишние сборки в окне
 * дают редьюсер памяти V8 и адаптивный размер young generation на паузах между
 * окнами, минимум одиночную лишнюю сборку отсекает; устойчивая аллокация
 * (≥ размера young generation за окно) даёт сборки в каждом окне — минимум её
 * ловит. Метод и обоснование — A-секция tests/render/wiring-smoke.mjs.
 */
export async function gcsDuring(body, n) {
  repeat(body, 20000);
  let min = Number.POSITIVE_INFINITY;
  for (let w = 0; w < 3; w++) {
    await tick();
    await tick();
    const before = gcEvents;
    repeat(body, n);
    await tick();
    await tick();
    min = Math.min(min, gcEvents - before);
  }
  return min;
}

/** Среднее время вызова body, мс (после разогрева). */
export function msPerCall(body, n) {
  repeat(body, Math.max(2000, Math.floor(n / 4)));
  const t0 = performance.now();
  repeat(body, n);
  return (performance.now() - t0) / n;
}

/** Собрать бандл точки сборки (entry-bench.ts) и загрузить его. */
export async function loadBundle(name) {
  const outDir = resolve(OUT, `out-${name}`);
  mkdirSync(outDir, { recursive: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: { entry: ENTRY, formats: ['es'], fileName: () => 'bundle.mjs' },
    },
  });
  return import(pathToFileURL(resolve(outDir, 'bundle.mjs')).href);
}

/** Заглушка canvas 2D: createImageData / putImageData, без браузера. */
export function makeCanvas() {
  const state = { image: null, puts: 0 };
  const ctx = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image) => {
      state.image = image;
      state.puts++;
    },
  };
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, state };
}

export const shown = (state) => new Uint32Array(state.image.data.buffer, state.image.byteOffset, W * H);
export const copy = (pixels) => new Uint32Array(pixels);
export const rgbFrame = (pixels, toRgb, width = W, height = H) => {
  const out = new Uint32Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) out[i] = toRgb(pixels[i]);
  return { width, height, pixels: out };
};

export function crop(frame, rect, scale = 1) {
  const w = (rect.x1 - rect.x0) * scale;
  const h = (rect.y1 - rect.y0) * scale;
  const pixels = new Uint32Array(w * h);
  const fw = frame.width;
  for (let y = 0; y < h; y++) {
    const sy = rect.y0 + Math.floor(y / scale);
    for (let x = 0; x < w; x++) {
      pixels[y * w + x] = frame.pixels[sy * fw + rect.x0 + Math.floor(x / scale)];
    }
  }
  return { width: w, height: h, pixels };
}

/** Кадры (pixels — 0xRRGGBB) в сетку cols колонок с промежутком — один кадр. */
export function grid(frames, cols, gap = 4) {
  const w = Math.max(...frames.map((f) => f.width));
  const h = Math.max(...frames.map((f) => f.height));
  const rows = Math.ceil(frames.length / cols);
  const width = cols * w + (cols - 1) * gap;
  const height = rows * h + (rows - 1) * gap;
  const pixels = new Uint32Array(width * height);
  frames.forEach((f, i) => {
    const ox = (i % cols) * (w + gap);
    const oy = Math.floor(i / cols) * (h + gap);
    for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) pixels[(oy + y) * width + ox + x] = f.pixels[y * f.width + x];
  });
  return { width, height, pixels };
}

/** Лист PNG из кадров в tmp/engine-66-116/<имя>.png — для осмотра глазами. */
export function writeSheet(name, frames, scale = 1) {
  const file = resolve(OUT, `${name}.png`);
  writeFileSync(file, framesToPng(frames.map((f) => ({ ...f })), (rgb) => rgb, scale));
  return file.slice(ROOT.length + 1);
}

export const results = [];
export function check(ok, label, detail = '') {
  results.push({ ok, label });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
}
export const finish = () => {
  const failed = results.filter((r) => !r.ok);
  console.log(`Итог: ${results.length - failed.length}/${results.length} проверок пройдено.`);
  for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
  process.exitCode = failed.length ? 1 : 0;
};
