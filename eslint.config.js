/**
 * ESLint-гвард инварианта ADR-0002 (детерминированная симуляция, netcode-ready):
 * в src/sim запрещены Math.random(), Date.now(), таймеры реального времени и
 * любое обращение к DOM/браузерному окружению.
 *
 * Намеренно МИНИМАЛЬНЫЙ конфиг: стилистика и типы — зона `tsc --noEmit`
 * (npm run build), здесь только sim-инвариант. Запуск: npm run lint:sim.
 * См. docs/adr/ (ADR-0002), docs/GLOSSARY.md.
 *
 * Парсер: в проекте typescript@7 (нативный tsgo) — он не даёт JS-компиляторное
 * API, поэтому @typescript-eslint/parser с ним несовместим (peers: <6.1.0;
 * проверено: `import('typescript')` экспортирует только version). TS-синтаксис
 * парсит @babel/eslint-parser с плагином transform-typescript — AST в ESTree,
 * для no-restricted-* этого достаточно.
 */
import babelParser from '@babel/eslint-parser';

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
];
