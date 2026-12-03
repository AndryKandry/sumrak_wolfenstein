/**
 * Смоук математики и хеша состояния — SUMWOLF-159 (ADR-0007 п. 7 «Детерминизм
 * между машинами»). Запуск:
 *   npm run test:math   (или node tests/sim/math-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл дважды — обычный и с minify (как прод) —
 * проверки идут в node. Блоки:
 *  A — золотые векторы math.ts: sin/cos/atan2/acos на фиксированных входах
 *      сравниваются БИТ-в-БИТ (hex-паттерн f64) с таблицей ниже. Любая правка
 *      алгоритма меняет хеш каждого Рейда — клиенты разных сборок несовместимы
 *      в lockstep, поэтому таблица обновляется только сознательно, тем же
 *      коммитом, что и код;
 *  B — точность против libm V8 на плотных сетках — по заявленному в math.ts:
 *      sin/cos ≤ 2 ulp, atan2 ≤ 4 ulp, acos ≤ 4 ulp (ulp — там, где |значение| >
 *      0,5; у нулей и при acos(x → 1) — только абсолютная погрешность: у любого
 *      приближения относительная там велика при ничтожной абсолютной), плюс
 *      абсолютная везде; это
 *      мера «сингл не изменился», не детерминизм — детерминизм держат A и C;
 *  C — «две машины»: обычный и minify-бандл на 2·10⁵ псевдослучайных входов —
 *      бит-в-бит (разная форма кода, одна семантика; настоящий междвижковый
 *      прогон — SUMWOLF-161, E2E на два браузера);
 *  D — спецзначения: ±0, NaN, ±∞ — по правилам Math.* (знаки нулей у atan2),
 *      |x| ≥ 2³¹ → NaN; инварианты sin² + cos², нечётность, период;
 *  E — статика: в src/sim (вне комментариев) нет Math.sin/cos/atan2/…/hypot
 *      (через точку или строкой), оператора ** и идентификатора Math вне
 *      позиции Math.<член> (алиас `const M = Math`, деструктуризация, аргумент,
 *      [Math][0] — обход no-restricted-properties; гейт 159) — включая math.ts;
 *      eslint-гвард держит то же, здесь — свидетель в смоуке;
 *  F — хеш состояния: два независимых прогона — равные хеши на каждом тике,
 *      другой сид — другие хеши, другая команда — другой хеш с того же тика;
 *      ядро (stateHashOf) и Sim.stateHash — одно число; события не входят;
 *      чувствительность к каждому каноническому полю (включая −0/0 и
 *      необязательные поля); minify-бандл — та же последовательность хешей;
 *      слои высот карты floorH / ceilH и z снаряда — в покрытии (ADR-0008
 *      п. 10, Ф2 SUMWOLF-247): изменённый байт меняет хеш, а отсутствие слоя
 *      ≡ плоские массивы и отсутствие z ≡ 0,5 — правило стабильности по фазам.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter } from './ai/tools.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-math-smoke');
const OUT_MIN = resolve(ROOT, 'tmp', 'sim-math-smoke-min');
const REID = 20261125;
const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  math: 'src/sim/math.ts',
  hash: 'src/sim/hash.ts',
  world: 'src/sim/world.ts',
  raidmap: 'src/sim/data/raid-map.ts',
};

async function buildBundle(out, minify) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      minify,
      lib: { entry: ENTRIES, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(ENTRIES)) mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  return mod;
}

const R = makeReporter('СМОУК МАТЕМАТИКИ И ХЕША SUMWOLF-159');
const m = await buildBundle(OUT, false);
const mm = await buildBundle(OUT_MIN, true);

// ---------- утилиты ----------
const dv = new DataView(new ArrayBuffer(8));
/** Биты f64 как 16 hex-цифр; NaN — канонический шаблон (V8 даёт тот же). */
function bits(x) {
  if (x !== x) return '7ff8000000000000';
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0).toString(16).padStart(8, '0');
  const lo = dv.getUint32(4).toString(16).padStart(8, '0');
  return hi + lo;
}
function ulps(a, b) {
  if (a === b) return 0;
  if (a !== a || b !== b) return NaN;
  dv.setFloat64(0, a);
  let ia = dv.getBigUint64(0);
  dv.setFloat64(0, b);
  let ib = dv.getBigUint64(0);
  // Упорядочивание по знаку: биты со знаком — убывающие для отрицательных
  const sa = ia >> 63n;
  const sb = ib >> 63n;
  if (sa === 1n) ia = (1n << 64n) - ia;
  if (sb === 1n) ib = (1n << 64n) - ib;
  return Number(ia > ib ? ia - ib : ib - ia);
}
function mkRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.ts')) out.push(full);
  }
  return out;
}

const { sin, cos, atan2, acos } = m.math;

// ---------- A. золотые векторы ----------
const ANGLES = [
  0, -0, 0.1, -0.1, Math.PI / 6, Math.PI / 4, Math.PI / 3, Math.PI / 2, -Math.PI / 2, 1, -1, 2, 3, Math.PI, -Math.PI,
  2 * Math.PI, (20 * Math.PI * 1.5) / 60, 7.5, 100, -100, 123.456, 1000.5, -9876.25, 1e5, 823549.66, 1e6, 1e7, 2.76e8,
  2147483647, 2147483648, NaN, Infinity, -Infinity,
];
const PAIRS = [
  [0, -1], [-0, -1], [0, 1], [0, 0], [-0, 0], [0, -0], [-0, -0], [1, 0], [-1, 0], [1, 1], [-1, 1], [-1, -1], [1, -1],
  [3, 4], [-3, 4], [0.1, 0.2], [1e-300, 1e-300], [1e300, -1e300], [Infinity, Infinity], [Infinity, -Infinity],
  [-Infinity, -Infinity], [-Infinity, 2], [2, Infinity], [2, -Infinity], [Infinity, 0], [Infinity, -0], [NaN, 1], [1, NaN],
];
const ACOS_IN = [0, 0.5, -0.5, 1, -1, 0.99999999, -0.99999999, Math.SQRT1_2, 1e-15, 2, -2, NaN];
/**
 * ТАБЛИЦА (биты f64, hex). Обновляется запуском `node tests/sim/math-smoke.mjs --golden`
 * и вставкой вывода сюда — только вместе с правкой src/sim/math.ts.
 */
const GOLDEN = {
  sin: [
    '0000000000000000',
    '8000000000000000',
    '3fb98eaecb8bcb2c',
    'bfb98eaecb8bcb2c',
    '3fdfffffffffffff',
    '3fe6a09e667f3bcc',
    '3febb67ae8584caa',
    '3ff0000000000000',
    'bff0000000000000',
    '3feaed548f090cee',
    'bfeaed548f090cee',
    '3fed18f6ead1b446',
    '3fc210386db6d55b',
    '3ca1a62633100000',
    'bca1a62633100000',
    'bcb1a62633100000',
    '3ff0000000000000',
    '3fee041886fcae30',
    'bfe03425b78c4db8',
    '3fe03425b78c4db8',
    'bfe9b9dadc41aeb6',
    '3fefd948c50a7a0d',
    '3fe96828ca17426c',
    '3fa24daa9c527e96',
    'bf72c53b7bf75926',
    'bfd6664b2568d867',
    '3fdaea414a8a3351',
    '3feed1d0be88f3c2',
    'bfe732842b79515a',
    '7ff8000000000000',
    '7ff8000000000000',
    '7ff8000000000000',
    '7ff8000000000000',
  ],
  cos: [
    '3ff0000000000000',
    '3ff0000000000000',
    '3fefd712f9a817c0',
    '3fefd712f9a817c0',
    '3febb67ae8584cab',
    '3fe6a09e667f3bcd',
    '3fe0000000000001',
    '3c91a62633100000',
    '3c91a62633100000',
    '3fe14a280fb5068c',
    '3fe14a280fb5068c',
    'bfdaa22657537205',
    'bfefae04be85e5d2',
    'bff0000000000000',
    'bff0000000000000',
    '3ff0000000000000',
    '3cb469898cc40000',
    '3fd62f45e66f5c2f',
    '3feb981dbf665fe0',
    '3feb981dbf665fe0',
    'bfe307e5980a1559',
    '3fb8dbff75eb6650',
    '3fe3747074435a20',
    'bfeffac3841b3da7',
    '3fefffe9fab34bc4',
    '3fedf9df9906d32c',
    'bfed085be7a8f4a1',
    'bfd138ef58951367',
    'bfe60af3480c8d54',
    '7ff8000000000000',
    '7ff8000000000000',
    '7ff8000000000000',
    '7ff8000000000000',
  ],
  atan2: [
    '400921fb54442d18',
    'c00921fb54442d18',
    '0000000000000000',
    '0000000000000000',
    '8000000000000000',
    '400921fb54442d18',
    'c00921fb54442d18',
    '3ff921fb54442d18',
    'bff921fb54442d18',
    '3fe921fb54442d18',
    'bfe921fb54442d18',
    'c002d97c7f3321d2',
    '4002d97c7f3321d2',
    '3fe4978fa3269ee1',
    'bfe4978fa3269ee1',
    '3fddac670561bb4f',
    '3fe921fb54442d18',
    '4002d97c7f3321d2',
    '3fe921fb54442d18',
    '4002d97c7f3321d2',
    'c002d97c7f3321d2',
    'bff921fb54442d18',
    '0000000000000000',
    '400921fb54442d18',
    '3ff921fb54442d18',
    '3ff921fb54442d18',
    '7ff8000000000000',
    '7ff8000000000000',
  ],
  acos: [
    '3ff921fb54442d18',
    '3ff0c152382d7365',
    '4000c152382d7366',
    '0000000000000000',
    '400921fb54442d18',
    '3f228950343cef55',
    '400921b12f035c24',
    '3fe921fb54442d18',
    '3ff921fb54442d13',
    '7ff8000000000000',
    '7ff8000000000000',
    '7ff8000000000000',
  ],
};
if (process.argv.includes('--golden')) {
  const fmt = (name, arr) => `  ${name}: [\n${arr.map((v) => `    '${v}',`).join('\n')}\n  ],`;
  console.log('const GOLDEN = {');
  console.log(fmt('sin', ANGLES.map((x) => bits(sin(x)))));
  console.log(fmt('cos', ANGLES.map((x) => bits(cos(x)))));
  console.log(fmt('atan2', PAIRS.map(([y, x]) => bits(atan2(y, x)))));
  console.log(fmt('acos', ACOS_IN.map((x) => bits(acos(x)))));
  console.log('};');
  process.exit(0);
}

R.section('A. Золотые векторы math.ts — бит-в-бит');
{
  const check = (name, inputs, f) => {
    const got = inputs.map(f);
    const want = GOLDEN[name];
    const bad = [];
    for (let i = 0; i < got.length; i++) {
      if (got[i] !== want[i]) bad.push(`[${i}] ${inputs[i]} → ${got[i]} (ожидалось ${want[i]})`);
    }
    R.ok(`${name}: ${got.length} входов — биты совпали с таблицей`, want.length === got.length && bad.length === 0, bad.join('; ') || `${got.length}/${got.length}`);
  };
  check('sin', ANGLES, (x) => bits(sin(x)));
  check('cos', ANGLES, (x) => bits(cos(x)));
  check('atan2', PAIRS, ([y, x]) => bits(atan2(y, x)));
  check('acos', ACOS_IN, (x) => bits(acos(x)));
  R.ok('таблица заполнена (не пустые строки)', Object.values(GOLDEN).every((a) => a.length > 0 && a.every((v) => /^[0-9a-f]{16}$/.test(v))));
}

// ---------- B. точность против libm ----------
R.section('B. Точность против libm V8 (мера «сингл не изменился»)');
{
  const N = 1000000;
  // ДВА КРИТЕРИЯ (по заявленному в шапке math.ts): ulp — только там, где |значение
  // libm| > 0,5 (у нулей функции относительная ошибка у любого приближения велика
  // при ничтожной абсолютной); абсолютная ошибка — на всём отрезке, ей измеряется
  // то, что видит sim (рад → клетки шага).
  const scan1 = (name, f, g, from, to, maxUlpAllowed, maxAbsAllowed) => {
    let maxUlp = 0;
    let maxAbs = 0;
    let exact = 0;
    let worstAbs = 0;
    let worstUlp = 0;
    for (let i = 0; i <= N; i++) {
      const x = from + ((to - from) * i) / N;
      const a = f(x);
      const b = g(x);
      if (a === b) exact++;
      const d = Math.abs(a - b);
      if (d > maxAbs) {
        maxAbs = d;
        worstAbs = x;
      }
      if (Math.abs(b) > 0.5) {
        const u = ulps(a, b);
        if (u > maxUlp) {
          maxUlp = u;
          worstUlp = x;
        }
      }
    }
    R.ok(`${name} [${from}, ${to}], ${N + 1} точек: ≤ ${maxUlpAllowed} ulp при |значении| > 0,5 и |Δ| ≤ ${maxAbsAllowed} везде`, maxUlp <= maxUlpAllowed && maxAbs <= maxAbsAllowed,
      `max ${maxUlp} ulp при x = ${worstUlp}; max |Δ| ${maxAbs.toExponential(2)} при x = ${worstAbs}; бит-в-бит ${(100 * exact / (N + 1)).toFixed(1)} %`);
  };
  const scan2 = (name, f, g, mag, pairs, maxUlpAllowed, maxAbsAllowed) => {
    const rng = mkRng(20261125);
    let maxUlp = 0;
    let maxAbs = 0;
    let exact = 0;
    for (let i = 0; i <= pairs; i++) {
      const y = (rng() * 2 - 1) * mag;
      const x = (rng() * 2 - 1) * mag;
      const a = f(y, x);
      const b = g(y, x);
      if (a === b) exact++;
      const d = Math.abs(a - b);
      if (d > maxAbs) maxAbs = d;
      if (Math.abs(b) > 0.5) {
        const u = ulps(a, b);
        if (u > maxUlp) maxUlp = u;
      }
    }
    R.ok(`${name} |y|,|x| ≤ ${mag}, ${pairs + 1} пар: ≤ ${maxUlpAllowed} ulp при |значении| > 0,5 и |Δ| ≤ ${maxAbsAllowed} везде`, maxUlp <= maxUlpAllowed && maxAbs <= maxAbsAllowed,
      `max ${maxUlp} ulp, |Δ| ${maxAbs.toExponential(2)}, бит-в-бит ${(100 * exact / (pairs + 1)).toFixed(1)} %`);
  };
  scan1('sin', sin, Math.sin, -10, 10, 2, 4.5e-16);
  scan1('sin', sin, Math.sin, -1e4, 1e4, 2, 4.5e-16);
  scan1('sin', sin, Math.sin, -1e6, 1e6, 2, 4.5e-16);
  scan1('cos', cos, Math.cos, -10, 10, 2, 4.5e-16);
  scan1('cos', cos, Math.cos, -1e4, 1e4, 2, 4.5e-16);
  scan1('cos', cos, Math.cos, -1e6, 1e6, 2, 4.5e-16);
  scan1('acos', acos, Math.acos, -1, 1, 4, 1.5e-15);
  scan2('atan2', atan2, Math.atan2, 1, 500000, 4, 1e-15);
  scan2('atan2', atan2, Math.atan2, 100, 500000, 4, 1e-15);
  scan2('atan2', atan2, Math.atan2, 1e6, 500000, 4, 1e-15);
  // Углы sim: шаг поворота клавишами за тик и типичное приращение мыши — на сетке кратных.
  const TURN = (Math.PI * 1.5) / 60;
  let worstTurn = 0;
  for (let k = -2000; k <= 2000; k++) {
    const x = k * TURN + 0.0031 * (k % 7);
    worstTurn = Math.max(worstTurn, Math.abs(sin(x) - Math.sin(x)), Math.abs(cos(x) - Math.cos(x)));
  }
  R.ok('углы оперативника (кратные шага поворота + приращения мыши, 4001 точка): |Δ| sin/cos ≤ 4,5e-16', worstTurn <= 4.5e-16, `max |Δ| ${worstTurn.toExponential(2)}`);
}

// ---------- C. две «машины»: обычный и minify-бандл ----------
R.section('C. Две «машины» — обычный и minify-бандл, бит-в-бит');
{
  const rng = mkRng(159);
  const N = 200000;
  let diff = 0;
  let first = null;
  for (let i = 0; i < N; i++) {
    const mag = Math.pow(10, -4 + 10 * rng());
    const x = (rng() * 2 - 1) * mag;
    const y = (rng() * 2 - 1) * mag;
    const z = rng() * 2 - 1;
    const same = bits(sin(x)) === bits(mm.math.sin(x)) && bits(cos(x)) === bits(mm.math.cos(x))
      && bits(atan2(y, x)) === bits(mm.math.atan2(y, x)) && bits(acos(z)) === bits(mm.math.acos(z));
    if (!same) {
      diff++;
      if (first === null) first = [x, y, z];
    }
  }
  R.ok(`${N} наборов входов (x, y в 10⁻⁴…10⁶, z в [−1, 1]): sin, cos, atan2, acos — одинаковы бит-в-бит`, diff === 0, first ? `первое расхождение ${first}` : `${N}/${N}`);
}

// ---------- D. спецзначения и инварианты ----------
R.section('D. Спецзначения и инварианты');
{
  const is = (label, a, b) => R.ok(label, Object.is(a, b), `${String(a)} vs ${String(b)} (${bits(a)} / ${bits(b)})`);
  is('sin(+0) = +0', sin(0), 0);
  is('sin(−0) = −0', sin(-0), -0);
  is('cos(−0) = 1', cos(-0), 1);
  is('cos(±0) = 1', cos(0), 1);
  is('sin(±π/2) = ±1 точно', sin(Math.PI / 2), 1);
  is('sin(−π/2) = −1 точно', sin(-Math.PI / 2), -1);
  is('cos(π) = −1 точно', cos(Math.PI), -1);
  R.ok('sin(π_double) ≈ 1,2246467991473532e-16 как libm (|Δ| ≤ 1e-24: хвост π/2 в двух константах, для углов — ноль)', Math.abs(sin(Math.PI) - Math.sin(Math.PI)) <= 1e-24, `${sin(Math.PI).toExponential(20)} vs ${Math.sin(Math.PI).toExponential(20)}`);
  is('sin(NaN) = NaN', sin(NaN), NaN);
  is('cos(∞) = NaN', cos(Infinity), NaN);
  is('sin(−∞) = NaN', sin(-Infinity), NaN);
  is('sin(2³¹) = NaN — граница аргумента', sin(2147483648), NaN);
  is('sin(2³¹ − 1) — конечное (редукция деградирует, но не врёт NaN-ом)', Number.isFinite(sin(2147483647)), true);
  const table = [
    [[0, -1], Math.PI], [[-0, -1], -Math.PI], [[0, 1], 0], [[-0, 1], -0], [[0, 0], 0], [[-0, 0], -0], [[0, -0], Math.PI], [[-0, -0], -Math.PI],
    [[1, 0], Math.PI / 2], [[-1, 0], -Math.PI / 2], [[Infinity, Infinity], Math.PI / 4], [[Infinity, -Infinity], 3 * Math.PI / 4],
    [[-Infinity, -Infinity], -3 * Math.PI / 4], [[-Infinity, Infinity], -Math.PI / 4], [[Infinity, 2], Math.PI / 2], [[-Infinity, 2], -Math.PI / 2],
    [[2, -Infinity], Math.PI], [[-2, -Infinity], -Math.PI], [[2, Infinity], 0], [[-2, Infinity], -0], [[NaN, 1], NaN], [[1, NaN], NaN],
  ];
  const bad = [];
  for (const [[y, x], want] of table) {
    const got = atan2(y, x);
    if (!(Object.is(got, want) && Object.is(got, Math.atan2(y, x)))) bad.push(`atan2(${y}, ${x}) → ${String(got)}, ожидалось ${String(want)} (libm ${String(Math.atan2(y, x))})`);
  }
  R.ok(`atan2: ${table.length} спецзначений (±0, ±∞, NaN) — по правилам Math.atan2, включая знаки нулей`, bad.length === 0, bad.join('; ') || `${table.length}/${table.length}`);
  is('acos(1) = 0', acos(1), 0);
  is('acos(−1) = π', acos(-1), Math.PI);
  is('acos(0) = π/2', acos(0), Math.PI / 2);
  is('acos(1,0000001) = NaN', acos(1.0000001), NaN);
  is('acos(NaN) = NaN', acos(NaN), NaN);
  // Инварианты на сетке.
  const rng = mkRng(7);
  let worstUnit = 0;
  let worstOdd = 0;
  let worstPeriod = 0;
  let worstSym = 0;
  for (let i = 0; i < 200000; i++) {
    const x = (rng() * 2 - 1) * 100;
    worstUnit = Math.max(worstUnit, Math.abs(sin(x) * sin(x) + cos(x) * cos(x) - 1));
    worstOdd = Math.max(worstOdd, Math.abs(sin(-x) + sin(x)), Math.abs(cos(-x) - cos(x)));
    worstPeriod = Math.max(worstPeriod, Math.abs(sin(x + 2 * Math.PI) - sin(x)), Math.abs(cos(x - 2 * Math.PI) - cos(x)));
    worstSym = Math.max(worstSym, Math.abs(atan2(-x, 0.5 * x) + atan2(x, 0.5 * x)));
  }
  R.ok('sin² + cos² = 1 с точностью 1e-15 (200 000 точек)', worstUnit <= 1e-15, `max |Δ| ${worstUnit.toExponential(2)}`);
  R.ok('sin нечётна, cos чётна (|Δ| ≤ 2e-16)', worstOdd <= 2e-16, `max |Δ| ${worstOdd.toExponential(2)}`);
  // x + 2π округляется: аргумент отличается от точного x + 2π до ulp(|x|)/2 ≈ 1,4e-14 при |x| ≤ 100 —
  // столько же у libm; порог — 1e-14.
  R.ok('период 2π: |sin(x + 2π) − sin(x)| ≤ 1e-14 (порог — округление самого аргумента x + 2π, ulp(100)/2 ≈ 1,4e-14)', worstPeriod <= 1e-14, `max |Δ| ${worstPeriod.toExponential(2)}`);
  R.ok('atan2 антисимметрична по y (|atan2(−y, x) + atan2(y, x)| ≤ 1e-15)', worstSym <= 1e-15, `max |Δ| ${worstSym.toExponential(2)}`);
}

// ---------- E. статика ----------
R.section('E. Статика: в src/sim нет libm-тригонометрии, ** и алиаса Math');
{
  const files = walk(join(ROOT, 'src/sim'));
  const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  // Через точку или строкой в скобках: Math.sin(…), Math['sin'](…).
  const banned = /\bMath\s*(?:\.\s*|\[\s*['"])(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log2|log10|log1p|pow|cbrt|hypot)\b/;
  // Идентификатор Math вне позиции объекта `Math.<член>`: алиас (const M = Math),
  // деструктуризация (const { sin } = Math), аргумент foo(Math), [Math][0], (Math).sin(…).
  const alias = /\bMath\s*[\]\),;]/;
  const hits = [];
  const aliases = [];
  const stars = [];
  for (const file of files) {
    const rel = file.slice(ROOT.length + 1);
    const code = strip(readFileSync(file, 'utf8'));
    if (banned.test(code)) hits.push(rel);
    if (alias.test(code)) aliases.push(rel);
    if (/\*\*/.test(code)) stars.push(rel);
  }
  R.ok(`в ${files.length} файлах src/sim (вне комментариев) нет Math.sin/cos/atan2/acos/…/hypot (через точку или Math['имя']) — включая math.ts`, hits.length === 0, hits.join(', ') || `${files.length} файлов`);
  R.ok('в src/sim (вне комментариев) нет идентификатора Math вне позиции Math.<член> — алиас (const M = Math), деструктуризация, аргумент, [Math][0], (Math).sin', aliases.length === 0, aliases.join(', ') || '0 файлов');
  R.ok('в src/sim (вне комментариев) нет оператора ** (степень implementation-approximated)', stars.length === 0, stars.join(', ') || '0 файлов');
  const mathSrc = readFileSync(join(ROOT, 'src/sim/math.ts'), 'utf8');
  R.ok('math.ts не импортирует ничего: полиномы и константы, без libm и таблиц из среды', !/^\s*import\s/m.test(mathSrc), /\bimport\b/.test(mathSrc) ? 'есть import' : 'без import');
}

// ---------- F. хеш состояния ----------
R.section('F. Хеш состояния (hash.ts, Sim.stateHash)');
const { Sim, stepSim } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { stateHashOf, snapshotHash } = m.hash;
const { STUB_RAID } = m.world;
/** Тихий Рейд — та же фикстура без врагов (как determinism-smoke): 1800 тиков без исхода. */
const QUIET_RAID = { ...STUB_RAID, spawns: STUB_RAID.spawns.filter((sp) => sp.kind === 'item') };
/** Сценарий команд тика t: движение с поворотами, курок, мышь, смена ствола, способность. */
const script = (t) => {
  const phase = Math.floor(t / 90) % 8;
  const cmds = [{ kind: 'move', dir: phase < 4 ? 1 : -1 }];
  if (t % 90 < 20) cmds.push({ kind: 'turn', dir: phase % 2 === 0 ? 1 : -1 });
  cmds.push({ kind: 'trigger', held: t % 7 < 3 });
  if (t % 50 === 0) cmds.push({ kind: 'angleDelta', delta: 0.0031 });
  if (t % 300 === 150) cmds.push({ kind: 'switch' });
  if (t % 400 === 200) cmds.push({ kind: 'special' });
  return cmds;
};
const EVERY = 30;
const TICKS = 1800;
/** Прогон через публичный API Sim: хеши и снапшоты каждые EVERY тиков. raid = null — плоская raid-1 (createRaidMap(); дефолт sim снят, ADR-0009 п. Б — карта передаётся явно). */
const runSim = (seed, classId, cmds = script, ticks = TICKS, raid = QUIET_RAID) => {
  const sim = new Sim(seed, raid === null ? m.raidmap.createRaidMap() : raid, classId);
  const hashes = [];
  const snaps = [];
  for (let t = 0; t < ticks; t++) {
    for (const c of cmds(t)) sim.apply(c);
    sim.update(1000 / 60);
    if ((t + 1) % EVERY === 0) {
      hashes.push(sim.stateHash());
      snaps.push(JSON.stringify(sim.getSnapshot()));
    }
  }
  return { sim, hashes, snaps };
};
{
  const a = runSim(REID, 'assault');
  const b = runSim(REID, 'assault');
  let same = 0;
  let firstDiff = -1;
  for (let i = 0; i < a.hashes.length; i++) {
    if (a.hashes[i] === b.hashes[i] && a.snaps[i] === b.snaps[i]) same++;
    else if (firstDiff < 0) firstDiff = (i + 1) * EVERY;
  }
  R.ok(`два независимых прогона (сид ${REID}, «Штурмовик», тихий Рейд фикстуры, ${TICKS} тиков): хеши равны на каждом из ${a.hashes.length} контрольных тиков — и снапшоты побайтно, исхода нет`, same === a.hashes.length && a.hashes.length === TICKS / EVERY && a.sim.getSnapshot().outcome === undefined, `${same}/${a.hashes.length}${firstDiff >= 0 ? `, первое расхождение на тике ${firstDiff}` : ''}, исход ${a.sim.getSnapshot().outcome}`);
  R.ok('формат хеша — ровно 8 hex-цифр (u32)', a.hashes.every((h) => /^[0-9a-f]{8}$/.test(h)), `${a.hashes.length} хешей, например ${a.hashes[0]} … ${a.hashes[a.hashes.length - 1]}`);
  R.ok('хеш меняется от тика к тику (не константа): среди 60 контрольных — больше 50 различных', new Set(a.hashes).size > 50, `${new Set(a.hashes).size} различных`);

  // Живой Рейд (карта Рейда с врагами, 1800 тиков): два прогона — равные хеши на всех контрольных тиках.
  const liveA = runSim(REID, 'assault', script, TICKS, null);
  const liveB = runSim(REID, 'assault', script, TICKS, null);
  let liveSame = 0;
  for (let i = 0; i < liveA.hashes.length; i++) if (liveA.hashes[i] === liveB.hashes[i] && liveA.snaps[i] === liveB.snaps[i]) liveSame++;
  R.ok(`живой Рейд (карта Рейда, враги, «Штурмовик», ${TICKS} тиков): два прогона — равные хеши и снапшоты на ${liveA.hashes.length} контрольных тиках`, liveSame === liveA.hashes.length && liveA.hashes.length === TICKS / EVERY, `${liveSame}/${liveA.hashes.length}, исход ${liveA.sim.getSnapshot().outcome}, сущностей ${liveA.sim.getSnapshot().entities.length}`);

  // Другой сид — другие хеши; первое расхождение состояния — тоже фиксируем.
  const c = runSim(REID + 1, 'assault');
  let stateDiff = -1;
  for (let i = 0; i < c.snaps.length && stateDiff < 0; i++) if (c.snaps[i] !== a.snaps[i]) stateDiff = (i + 1) * EVERY;
  R.ok('другой сид — другие хеши на всех контрольных тиках (сид входит в хеш)', c.hashes.every((h, i) => h !== a.hashes[i]) && new Set(c.hashes).size > 50, `${c.hashes[0]} vs ${a.hashes[0]}`);
  R.ok('другой сид — другое состояние (снапшоты разошлись не позднее 1800 тиков)', stateDiff >= 0, `первое расхождение снапшотов: тик ${stateDiff}`);

  // Другая команда — другой хеш с ближайшего контрольного тика после неё.
  // angleDelta — разовая команда (не уровень): доворачивает ровно этим тиком при любом сценарии.
  const d = runSim(REID, 'assault', (t) => (t === 600 ? [...script(t), { kind: 'angleDelta', delta: 0.05 }] : script(t)));
  const at = 600 / EVERY - 1; // индекс хеша тика 600
  R.ok('одна лишняя команда (angleDelta 0,05) на тике 600: хеши равны до неё и разошлись с ближайшего контрольного тика (630)', d.hashes.slice(0, at + 1).every((h, i) => h === a.hashes[i]) && d.hashes[at + 1] !== a.hashes[at + 1] && d.snaps[at + 1] !== a.snaps[at + 1],
    `до: ${d.hashes[at]} = ${a.hashes[at]}; после: ${d.hashes[at + 1]} vs ${a.hashes[at + 1]}`);

  // Ядро (stepSim + stateHashOf) и Sim.stateHash — одно число на тех же тиках.
  const s = createSimState(REID, QUIET_RAID, 'assault');
  let coreSame = 0;
  let coreTotal = 0;
  for (let t = 0; t < 900; t++) {
    stepSim(s, script(t));
    if ((t + 1) % EVERY === 0) {
      coreTotal++;
      if (stateHashOf(s) === a.hashes[(t + 1) / EVERY - 1]) coreSame++;
    }
  }
  R.ok(`ядро (createSimState + stepSim + stateHashOf) даёт те же хеши, что Sim.update + stateHash: ${coreSame}/${coreTotal} контрольных тиков`, coreSame === coreTotal && coreTotal === 30);

  // События не входят: одинаковое состояние + лишнее событие в журнале — хеш тот же, снапшот другой.
  const s1 = createSimState(REID, STUB_RAID, '');
  const s2 = createSimState(REID, STUB_RAID, '');
  for (let t = 0; t < 120; t++) {
    stepSim(s1, [{ kind: 'move', dir: 1 }]);
    stepSim(s2, [{ kind: 'move', dir: 1 }]);
  }
  const before = stateHashOf(s2);
  s2.events.emit(s2.tick + 1, { kind: 'playerShot', playerId: 0, weaponId: 'judge' });
  R.ok('события в хеш не входят: лишнее событие в журнале — хеш тот же, снапшот (окно событий) другой', stateHashOf(s2) === before && stateHashOf(s1) === before && JSON.stringify(snapshotOf(s1)) !== JSON.stringify(snapshotOf(s2)),
    `${before} / ${stateHashOf(s2)} / ${stateHashOf(s1)}`);

  // Замороженный исход: хеш стабилен, пока мир замер.
  const frozen = createSimState(REID, STUB_RAID, '');
  for (let t = 0; t < 100; t++) stepSim(frozen, [{ kind: 'move', dir: 1 }]);
  frozen.outcome = 'death';
  const fh = stateHashOf(frozen);
  for (let t = 0; t < 5; t++) stepSim(frozen, [{ kind: 'turn', dir: 1 }]);
  R.ok('после исхода мир замер: пять stepSim с командами — хеш тот же', stateHashOf(frozen) === fh, fh);

  // Чувствительность: каждое каноническое поле меняет хеш; клон — не меняет.
  const snap = liveA.sim.getSnapshot(); // карта Рейда: двери, враги, события
  const seed = REID;
  const base = snapshotHash(snap, seed);
  R.ok('постановка: в снапшоте для мутаций есть двери, враги и operative', snap.doors.length > 0 && snap.entities.length > 50, `дверей ${snap.doors.length}, сущностей ${snap.entities.length}`);
  const withPlayer = (x, patch) => ({ ...x, players: x.players.map((p, i) => (i === 0 ? { ...p, ...patch(p) } : p)) });
  const withEntity = (x, patch) => ({ ...x, entities: x.entities.map((e, i) => (i === 0 ? { ...e, ...patch(e) } : e)) });
  const mutations = [
    ['tick +1', (x) => ({ ...x, tick: x.tick + 1 })],
    ['stage — другое значение', (x) => ({ ...x, stage: x.stage === 'evacuate' ? 'hunt' : 'evacuate' })],
    ['outcome — появился', (x) => ({ ...x, outcome: x.outcome === 'death' ? 'fail' : 'death' })],
    ['leadPlayerId', (x) => ({ ...x, leadPlayerId: x.leadPlayerId === 0 ? 1 : 0 })],
    ['timerRemainMs ±1', (x) => ({ ...x, timerRemainMs: x.timerRemainMs + 1 })],
    ['secretsFound +1', (x) => ({ ...x, secretsFound: x.secretsFound + 1 })],
    ['map.cells[0] ^ 1', (x) => ({ ...x, map: { ...x.map, cells: x.map.cells.map((c, i) => (i === 0 ? c ^ 1 : c)) } })],
    ['map.width +1', (x) => ({ ...x, map: { ...x.map, width: x.map.width + 1 } })],
    ['doors[0].openness +1e-9', (x) => ({ ...x, doors: x.doors.map((d, i) => (i === 0 ? { ...d, openness: d.openness + 1e-9 } : d)) })],
    ['entities[0].x +1e-12', (x) => withEntity(x, (e) => ({ x: e.x + 1e-12 }))],
    ['entities[0].dead ⇄', (x) => withEntity(x, (e) => ({ dead: !e.dead }))],
    ['entities[0].alerted ⇄ (в т.ч. появление поля)', (x) => withEntity(x, (e) => ({ alerted: !e.alerted }))],
    ['entities[0].hp +1', (x) => withEntity(x, (e) => ({ hp: (e.hp ?? 0) + 1 }))],
    ['entities — обратный порядок', (x) => ({ ...x, entities: x.entities.slice().reverse() })],
    ['players[0].x +1e-12', (x) => withPlayer(x, (p) => ({ x: p.x + 1e-12 }))],
    ['players[0].angle = 0', (x) => withPlayer(x, () => ({ angle: 0 }))],
    ['players[0].angle = −0', (x) => withPlayer(x, () => ({ angle: -0 }))],
    ['players[0].hp −1', (x) => withPlayer(x, (p) => ({ hp: p.hp - 1 }))],
    ['players[0].ammo +1', (x) => withPlayer(x, (p) => ({ ammo: p.ammo + 1 }))],
    ['players[0].ammoReserve null ⇄ число', (x) => withPlayer(x, (p) => ({ ammoReserve: p.ammoReserve === null ? 0 : null }))],
    ['players[0].reloadProgress появилось / снято', (x) => withPlayer(x, (p) => { const q = { ...p }; if (q.reloadProgress === undefined) q.reloadProgress = 0.5; else delete q.reloadProgress; return q; })],
    ['players[0].weapons[0].ammo +1', (x) => withPlayer(x, (p) => ({ weapons: p.weapons.map((w, i) => (i === 0 ? { ...w, ammo: (w.ammo ?? 0) + 1 } : w)) }))],
    ['players[0].kills +1', (x) => withPlayer(x, (p) => ({ kills: p.kills + 1 }))],
    ['players[0].animPhase +1e-12', (x) => withPlayer(x, (p) => ({ animPhase: p.animPhase + 1e-12 }))],
    ['projectiles + снаряд', (x) => ({ ...x, projectiles: [...x.projectiles, { id: 999, x: 1.5, y: 1.5, spriteKey: 'projectile:ball' }] })],
    // Слои высот и z снаряда (ADR-0008 п. 10; Ф2 SUMWOLF-247): плоский массив за отсутствие
    // даёт тот же поток байт — поэтому мутация — ИМЕННО изменённый байт, а не появление слоя.
    ['map.floorH: плоские 0 и одна клетка 1', (x) => ({ ...x, map: { ...x.map, floorH: Uint8Array.from({ length: x.map.width * x.map.height }, (_, i) => (i === 0 ? 1 : 0)) } })],
    ['map.ceilH: плоские 16 и одна клетка 15', (x) => ({ ...x, map: { ...x.map, ceilH: Uint8Array.from({ length: x.map.width * x.map.height }, (_, i) => (i === x.map.width * x.map.height - 1 ? 15 : 16)) } })],
    ['projectiles + снаряд с z = 0,75 (≠ 0,5 за отсутствие)', (x) => ({ ...x, projectiles: [...x.projectiles, { id: 999, x: 1.5, y: 1.5, z: 0.75, spriteKey: 'projectile:ball' }] })],
  ];
  const silent = [];
  const hashes = [];
  for (const [name, mutate] of mutations) {
    const h2 = snapshotHash(mutate(structuredClone(snap)), seed);
    hashes.push(h2);
    if (h2 === base) silent.push(name);
  }
  const seedHash = snapshotHash(structuredClone(snap), seed + 1);
  if (seedHash === base) silent.push('seed +1');
  R.ok(`структурный клон снапшота — тот же хеш (${base})`, snapshotHash(structuredClone(snap), seed) === base);
  // Правило стабильности (ADR-0008 п. 10, Ф2 SUMWOLF-247): отсутствие слоёв высот хешируется
  // как плоские массивы 0 / 16, отсутствие projectile.z — как 0,5 (высота глаз на плоской
  // карте): один хеш в Ф0 (полей нет), Ф2 (sim выдаёт z) и Ф3 (компилятор выдаёт массивы).
  {
    const n = snap.map.width * snap.map.height;
    const flatFloor = new Uint8Array(n);
    const flatCeil = new Uint8Array(n).fill(16);
    const withFlat = { ...structuredClone(snap), map: { ...snap.map, floorH: flatFloor, ceilH: flatCeil } };
    // Ф3 (SUMWOLF-247): компилятор выдаёт слои и на плоской карте — снапшот Рейда
    // несёт плоские массивы, поэтому «отсутствие» здесь собирается снятием полей.
    const absent = { ...structuredClone(snap), map: { ...snap.map, floorH: undefined, ceilH: undefined } };
    R.ok('высоты: отсутствие слоёв ≡ плоские массивы 0 / 16 ≡ компилированный плоский слой Рейда — один хеш (стабильность по фазам, Ф3)', snapshotHash(withFlat, seed) === base && snapshotHash(absent, seed) === base, `${base} / ${snapshotHash(withFlat, seed)} / ${snapshotHash(absent, seed)}`);
    const noZ = { ...structuredClone(snap), projectiles: [...snap.projectiles, { id: 999, x: 1.5, y: 1.5, spriteKey: 'projectile:ball' }] };
    const halfZ = { ...structuredClone(snap), projectiles: [...snap.projectiles, { id: 999, x: 1.5, y: 1.5, z: 0.5, spriteKey: 'projectile:ball' }] };
    R.ok('снаряд: отсутствие z ≡ z = 0,5 — один хеш (стабильность); оба отличны от исхода', snapshotHash(noZ, seed) === snapshotHash(halfZ, seed) && snapshotHash(noZ, seed) !== base, `${snapshotHash(noZ, seed)} / ${snapshotHash(halfZ, seed)}`);
  }
  R.ok(`${mutations.length} мутаций канонических полей + сид — каждая меняет хеш (1e-12 в числе, знак нуля, появление/снятие необязательного поля, null, порядок сущностей)`, silent.length === 0, silent.length ? `не заметил: ${silent.join(', ')}` : `${mutations.length + 1}/${mutations.length + 1}`);
  R.ok('−0 и +0 в поле angle — разные хеши (биты, не значения)', hashes[16] !== hashes[17], `${hashes[16]} / ${hashes[17]}`);
  R.ok('все мутации дали попарно различные хеши (28 + исход: столкновений нет)', new Set([base, ...hashes, seedHash]).size === hashes.length + 2, `${new Set([base, ...hashes, seedHash]).size} различных из ${hashes.length + 2}`);

  // minify-бандл — та же последовательность хешей и тот же хеш снапшота.
  const minSim = new mm.sim.Sim(REID, QUIET_RAID, 'assault');
  const minHashes = [];
  for (let t = 0; t < 600; t++) {
    for (const cmd of script(t)) minSim.apply(cmd);
    minSim.update(1000 / 60);
    if ((t + 1) % EVERY === 0) minHashes.push(minSim.stateHash());
  }
  R.ok('minify-бандл (прод-сборка): те же хеши на 20 контрольных тиках — вся sim, не только math.ts', minHashes.every((h, i) => h === a.hashes[i]), `${minHashes.filter((h, i) => h === a.hashes[i]).length}/20`);
  const parsed = JSON.parse(JSON.stringify(snap));
  const hMin = mm.hash.snapshotHash(parsed, seed);
  R.ok('snapshotHash на одном и том же снапшоте (JSON-круг): обычный и minify-бандл — одно число', snapshotHash(parsed, seed) === hMin, `${snapshotHash(parsed, seed)} / ${hMin}`);

  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) a.sim.stateHash();
  const ms = performance.now() - t0;
  R.info('stateHash(): 1000 вызовов (справочно)', `${ms.toFixed(1)} мс, ${(ms / 1000).toFixed(4)} мс на вызов; сущностей ${snap.entities.length}, клеток ${snap.map.cells.length}`);
}

const ok = R.finish();
process.exit(ok ? 0 : 1);
