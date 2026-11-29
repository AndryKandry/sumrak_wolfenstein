/**
 * Общее для смоука контура lockstep (tests/net/lockstep-smoke.mjs, SUMWOLF-158):
 * сборка бандла (vite lib: src/net barrel + настоящий Sim и карта Рейда — как
 * tests/render/wiring-smoke.mjs), ручные часы, детерминированный ГПСЧ для фазза,
 * учёт проверок и хеш снапшота. Бандл и прочий мусор — в tmp/net-smoke (gitignore).
 *
 * Детерминизм самого смоука: время — только ManualClock, случайность — только
 * LCG с фиксированным сидом; Math.random и Date.now здесь под запретом, как и
 * в src/sim и src/net.
 */
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Корень репозитория. */
export const ROOT = resolve(HERE, '../..');
/** Сборка бандла смоука — рабочая папка tmp (в git не коммитится). */
export const OUT = resolve(ROOT, 'tmp', 'net-smoke');

const ENTRIES = {
  net: 'src/net/index.ts',
  sim: 'src/sim/sim.ts',
  raidmap: 'src/sim/data/raid-map.ts',
};

/** Собрать бандл (та же схема, что wiring-smoke) и загрузить его. */
export async function bundle() {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: OUT,
      emptyOutDir: true,
      minify: false,
      lib: { entry: ENTRIES, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(ENTRIES)) {
    mod[name] = await import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);
  }
  return mod;
}

/** Ручные часы: время движется только явным advance — тики смоука детерминированы. */
export class ManualClock {
  #now = 0;
  now() {
    return this.#now;
  }
  /** Продвинуть время на ms. */
  advance(ms) {
    this.#now += ms;
  }
  /** Поставить время (мс от начала смоука). */
  set(ms) {
    this.#now = ms;
  }
}

/** Линейный конгруэнтный ГПСЧ (Numerical Recipes): детерминированный фазз. */
export function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

/** Целое 0..max−1 из ГПСЧ. */
export const randInt = (next, max) => next() % max;

/** Дать событийному циклу доставить сообщения BroadcastChannel (два оборота: доставка → ответ → доставка). */
export const flush = async () => {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
};

// ---------- учёт результатов (как wiring-smoke) ----------
const results = [];
export function report(ok, label, detail = '') {
  results.push({ ok, label });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
  return ok;
}
export const equal = (label, actual, expected) =>
  report(String(actual) === String(expected), label, `ожидалось ${String(expected)}, получено ${String(actual)}`);
export const isTrue = (label, cond, detail = '') => report(Boolean(cond), label, detail);
/** Список проверок: провалившиеся перечисляются в детали. */
export const allOf = (label, checks) => {
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  return report(failed.length === 0, label, failed.length ? `сбой: ${failed.join('; ')}` : `${checks.length} проверок`);
};
export const throws = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};
export const sameBytes = (a, b) => a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((v, i) => v === b[i]);
export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
export const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** sha256 каноничного JSON снапшота: два Sim с одними командами дают один хеш. */
export function snapshotHash(snap) {
  return createHash('sha256').update(JSON.stringify(snap)).digest('hex');
}

export function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено.`);
  for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
  return failed.length;
}
