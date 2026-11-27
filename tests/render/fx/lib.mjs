/**
 * Общее для смоуков эффектов боя (tests/render/fx/fx.mjs, ball.mjs,
 * hit-flash.mjs): сборка бандла (vite lib из entry.ts — настоящая цепочка Sim →
 * CanvasRenderer.draw), заглушка canvas, PNG-дампы и учёт проверок. Перенос из
 * tmp/fx78-79 (build.mjs + harness.mjs, SUMWOLF-78/79); дампы складываются в
 * tmp/fx-smoke/<имя смоука>.
 *
 * Имя смоука (loadBundle(name)) — свой подкаталог и для сборки, и для дампов:
 * сборка очищает свой каталог целиком, и с общим каталогом каждый следующий
 * смоук стирал дампы предыдущего (SUMWOLF-100: у «ball» оставались только его
 * кадры, «fx-muzzle-*» и «fx-damage-*» гибли).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { framesToPng } from '../png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Корень репозитория. Прежде указывал на tests/, и дампы лежали в tests/tmp/fx-smoke — не там, где заявлено. */
export const ROOT = resolve(HERE, '../../..');
export const OUT = resolve(ROOT, 'tmp', 'fx-smoke');
const ENTRY = resolve(HERE, 'entry.ts');
/** Каталог текущего смоука: сборка бандла и его дампы. Назначает loadBundle. */
let outDir = OUT;
mkdirSync(OUT, { recursive: true });

/**
 * Собрать бандл точки сборки и загрузить его.
 *
 * @param name имя смоука — подкаталог tmp/fx-smoke (очищается); не задан —
 *             общий каталог tmp/fx-smoke целиком
 */
export async function loadBundle(name = '') {
  outDir = name ? resolve(OUT, name) : OUT;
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

export const W = 320;
export const H = 200;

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

/** Кадр последнего putImageData как Uint32 — тот же буфер, без копии. */
export const shown = (state) => new Uint32Array(state.image.data.buffer, state.image.byteOffset, W * H);

export const copy = (pixels) => new Uint32Array(pixels);

/** Число пикселей, различающихся между кадрами; по умолчанию только 3D-вид (строки 0..159). */
export function diffCount(a, b, y0 = 0, y1 = 160) {
  let n = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) if (a[row + x] !== b[row + x]) n++;
  }
  return n;
}

/** Ограничивающий прямоугольник различий двух кадров (в строках y0..y1), или null. */
export function diffBounds(a, b, y0 = 0, y1 = 160) {
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (a[row + x] === b[row + x]) continue;
      n++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return n === 0 ? null : { count: n, minX, maxX, minY, maxY };
}

/** Набор цветов 0xRRGGBB кадра в прямоугольнике {x0,x1,y0,y1}. */
export function colorsIn(pixels, rect, toRgb) {
  const set = new Set();
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) set.add(toRgb(pixels[y * W + x]));
  }
  return set;
}

/** Вырезка кадра (0xRRGGBB) с целым масштабом — кадр для writeSheet. */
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

/** Кадры (pixels — 0xRRGGBB) в один PNG рядом; возвращает путь относительно корня репо. */
export function writeSheet(root, name, frames, scale = 1) {
  const file = resolve(outDir, `${name}.png`);
  writeFileSync(file, framesToPng(frames.map((f) => ({ ...f })), (rgb) => rgb, scale));
  return file.slice(root.length + 1);
}

/** Кадр движка (нативные пиксели) → кадр 0xRRGGBB. */
export const rgbFrame = (pixels, toRgb, width = W, height = H) => {
  const out = new Uint32Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) out[i] = toRgb(pixels[i]);
  return { width, height, pixels: out };
};

const results = [];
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
