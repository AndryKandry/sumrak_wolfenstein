/**
 * ESLint-гвард инварианта ADR-0002 (детерминированная симуляция, netcode-ready):
 * в src/sim запрещены Math.random(), Date.now(), таймеры реального времени и
 * любое обращение к DOM/браузерному окружению.
 *
 * Намеренно МИНИМАЛЬНЫЙ конфиг: стилистика и типы — зона `tsc --noEmit`
 * (npm run build), здесь только инварианты чистоты (sim, движок и net).
 * Запуск: npm run lint:sim, npm run lint:engine, npm run lint:net.
 * См. docs/adr/ (ADR-0002, ADR-0001 «Живой мир», ADR-0007 п. 7), docs/GLOSSARY.md.
 *
 * Гвард net-слоя (ADR-0007 п. 7, SUMWOLF-158): тот же список, что у sim, плюс
 * performance.now() — время в контур приходит ТОЛЬКО инъекцией Clock
 * (src/net/clock.ts — единственный файл, где чтение среды разрешено). Транспорт
 * двух вкладок (local-room.ts) пользуется BroadcastChannel и crypto — это
 * среда доставки и код комнаты, не время и не случайность sim.
 *
 * Парсер: в проекте typescript@7 (нативный tsgo) — он не даёт JS-компиляторное
 * API, поэтому @typescript-eslint/parser с ним несовместим (peers: <6.1.0;
 * проверено: `import('typescript')` экспортирует только version). TS-синтаксис
 * парсит @babel/eslint-parser с плагином transform-typescript — AST в ESTree,
 * для no-restricted-* этого достаточно.
 *
 * ОБХОД ЧЕРЕЗ globalThis (находка гейта SUMWOLF-158): `globalThis.performance.now()`
 * не ловится ни no-restricted-properties (там object — Identifier, а здесь
 * MemberExpression), ни no-restricted-globals. Поэтому во всех трёх гвардах
 * (sim, engine, net) запрещено любое упоминание идентификатора `globalThis`:
 * в этих слоях нет причин его писать — среда приходит инъекцией (Clock,
 * снапшот). Селектор по Identifier покрывает и синоним `const g = globalThis`,
 * который MemberExpression[object.name] пропустил бы. Проверяется негативной
 * пробой (файл с globalThis.performance.now() → ошибка eslint).
 */
import babelParser from '@babel/eslint-parser';

/** Общие для sim/engine/net настройки парсера TS через babel. */
const tsParser = {
  requireConfigFile: false,
  sourceType: 'module',
  babelOptions: {
    plugins: [['@babel/plugin-transform-typescript', { isTSX: false, allExtensions: true }]],
  },
};

/**
 * Запрет globalThis — для всех трёх гвардов (см. шапку): no-restricted-syntax по
 * идентификатору. `adr` — ADR слоя, `hint` — что использовать вместо среды.
 */
function noGlobalThis(adr, hint) {
  return {
    'no-restricted-syntax': [
      'error',
      {
        selector: 'Identifier[name="globalThis"]',
        message: `${adr}: обращение globalThis запрещено — это обход гварда (globalThis.performance.now(), globalThis.Date.now()…). ${hint}`,
      },
    ],
  };
}

/**
 * Правила гварда net-слоя (ADR): ADR-0002-совместимые запреты — случайность,
 * часы среды, таймеры, DOM — плюс performance.now() вне clock.ts.
 * @param allowPerformance — true только для src/net/clock.ts.
 */
function netRules(allowPerformance) {
  const restricted = [
    {
      object: 'Math',
      property: 'random',
      message: 'ADR-0007: Math.random() в src/net запрещён — комната не знает случайности; код комнаты — crypto.getRandomValues (local-room.ts).',
    },
    {
      object: 'Date',
      property: 'now',
      message: 'ADR-0007: Date.now() в src/net запрещён — время контура приходит инъекцией Clock (src/net/clock.ts).',
    },
  ];
  const globals = [
    { name: 'window', message: 'ADR-0007: обращение к DOM/window в src/net запрещено — транспорт знает только среду доставки (BroadcastChannel).' },
    { name: 'document', message: 'ADR-0007: обращение к DOM (document) в src/net запрещено.' },
    { name: 'navigator', message: 'ADR-0007: обращение к браузерному окружению в src/net запрещено.' },
    { name: 'localStorage', message: 'ADR-0007: обращение к браузерному хранилищу в src/net запрещено.' },
    { name: 'requestAnimationFrame', message: 'ADR-0007: rAF в src/net запрещён — тики назначает концентратор по Clock, не расписание кадра.' },
    { name: 'setTimeout', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock.' },
    { name: 'setInterval', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock.' },
    { name: 'setImmediate', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock.' },
    { name: 'process', message: 'ADR-0007: обращение к окружению процесса (process) в src/net запрещено.' },
  ];
  if (!allowPerformance) {
    restricted.push({
      object: 'performance',
      property: 'now',
      message: 'ADR-0007: performance.now() в src/net разрешён только в src/net/clock.ts — передайте Clock (hub.ts, driver.ts не знают среды).',
    });
    globals.push({ name: 'performance', message: 'ADR-0007: часы среды в src/net — только src/net/clock.ts (wallClock); остальным время приходит Clock.' });
  }
  return {
    ...noGlobalThis('ADR-0007', 'Время — Clock (src/net/clock.ts), случайность — crypto.getRandomValues (local-room.ts).'),
    'no-restricted-properties': ['error', ...restricted],
    'no-restricted-globals': ['error', ...globals],
  };
}


export default [
  {
    files: ['src/sim/**/*.ts'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        sourceType: 'module',
        babelOptions: {
          plugins: [['@babel/plugin-transform-typescript', { isTSX: false, allExtensions: true }]],
        },
      },
    },
    rules: {
      ...noGlobalThis('ADR-0002', 'Случайность — ГПСЧ src/sim/rng.ts, время — snap.tick.'),
      // Недетерминированный источник «случайности» — ломает lockstep-кооп
      // (ADR-0002): случайность только через seed-ГПСЧ src/sim/rng.ts.
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'ADR-0002: Math.random() в src/sim запрещён — используйте ГПСЧ из src/sim/rng.ts (seed детерминирован).',
        },
        {
          object: 'Date',
          property: 'now',
          message: 'ADR-0002: Date.now() в src/sim запрещён — время симуляции только в тиках (snap.tick).',
        },
      ],

      // Обращение к браузерному/внешнему окружению — DOM, часы, таймеры,
      // процесс: симуляция обязана работать чистой функцией от seed и команд.
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'ADR-0002: обращение к DOM/window в src/sim запрещено.' },
        { name: 'document', message: 'ADR-0002: обращение к DOM (document) в src/sim запрещено.' },
        { name: 'navigator', message: 'ADR-0002: обращение к браузерному окружению в src/sim запрещено.' },
        { name: 'localStorage', message: 'ADR-0002: обращение к браузерному хранилищу в src/sim запрещено.' },
        { name: 'performance', message: 'ADR-0002: часы реального времени в src/sim запрещены — время только snap.tick.' },
        { name: 'requestAnimationFrame', message: 'ADR-0002: rAF в src/sim запрещён — симуляция не зависит от рендера.' },
        { name: 'setTimeout', message: 'ADR-0002: таймеры реального времени в src/sim запрещены — события в тиках.' },
        { name: 'setInterval', message: 'ADR-0002: таймеры реального времени в src/sim запрещены — события в тиках.' },
        { name: 'setImmediate', message: 'ADR-0002: таймеры реального времени в src/sim запрещены — события в тиках.' },
        { name: 'process', message: 'ADR-0002: обращение к окружению процесса (process) в src/sim запрещено.' },
      ],
    },
  },

  // Гвард движка (ADR-0001 «Живой мир и время кадра», находка гейта SUMWOLF-137):
  // src/render/engine — чистые функции от снапшота и тика. Время кадра приходит
  // снаружи (snap.tick / NO_FRAME_TICK), случайность — только из hash (hash.ts);
  // часы реального времени, случайность и DOM/браузерное окружение запрещены.
  {
    files: ['src/render/engine/**/*.ts'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        sourceType: 'module',
        babelOptions: {
          plugins: [['@babel/plugin-transform-typescript', { isTSX: false, allExtensions: true }]],
        },
      },
    },
    rules: {
      ...noGlobalThis('ADR-0001', 'Время кадра — snap.tick / NO_FRAME_TICK, случайность — src/render/engine/hash.ts.'),
      // Недетерминированный источник «случайности» и часов: кадр обязан быть
      // чистой функцией (снапшот, тик) — иначе тот же снапшот даёт другой кадр.
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'ADR-0001: Math.random() в src/render/engine запрещён — случайность только через хеш (src/render/engine/hash.ts).',
        },
        {
          object: 'Date',
          property: 'now',
          message: 'ADR-0001: Date.now() в src/render/engine запрещён — время кадра приходит снаружи (snap.tick / NO_FRAME_TICK).',
        },
        {
          object: 'performance',
          property: 'now',
          message: 'ADR-0001: performance.now() в src/render/engine запрещён — время кадра приходит снаружи (snap.tick / NO_FRAME_TICK).',
        },
      ],

      // Обращение к браузерному/внешнему окружению — DOM, часы, таймеры,
      // процесс: движок не читает среду ни напрямую, ни через matchMedia.
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'ADR-0001: обращение к DOM/window в src/render/engine запрещено.' },
        { name: 'document', message: 'ADR-0001: обращение к DOM (document) в src/render/engine запрещено.' },
        { name: 'navigator', message: 'ADR-0001: обращение к браузерному окружению в src/render/engine запрещено.' },
        { name: 'localStorage', message: 'ADR-0001: обращение к браузерному хранилищу в src/render/engine запрещено.' },
        { name: 'performance', message: 'ADR-0001: часы реального времени в src/render/engine запрещены — время кадра только snap.tick.' },
        { name: 'requestAnimationFrame', message: 'ADR-0001: rAF в src/render/engine запрещён — кадр рисуется по снапшоту, не по расписанию среды.' },
        { name: 'setTimeout', message: 'ADR-0001: таймеры реального времени в src/render/engine запрещены — события в тиках.' },
        { name: 'setInterval', message: 'ADR-0001: таймеры реального времени в src/render/engine запрещены — события в тиках.' },
        { name: 'setImmediate', message: 'ADR-0001: таймеры реального времени в src/render/engine запрещены — события в тиках.' },
        { name: 'process', message: 'ADR-0001: обращение к окружению процесса (process) в src/render/engine запрещено.' },
      ],
    },
  },

  // Гвард net-слоя (ADR-0007 п. 7, SUMWOLF-158): правила sim — случайность,
  // часы, таймеры, DOM — плюс performance.now(). Чтение среды разрешено только
  // clock.ts (wallClock): концентратор и драйвер получают Clock инъекцией и
  // проверяются в node с ManualClock.
  {
    files: ['src/net/**/*.ts'],
    ignores: ['src/net/clock.ts'], // локальный ignores (при files) действует только на этот объект
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules(false),
  },
  {
    files: ['src/net/clock.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules(true),
  },
];
