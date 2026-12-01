/**
 * ESLint-гвард инварианта ADR-0002 (детерминированная симуляция, netcode-ready):
 * в src/sim запрещены Math.random(), Date.now(), таймеры реального времени и
 * любое обращение к DOM/браузерному окружению.
 *
 * Намеренно МИНИМАЛЬНЫЙ конфиг: стилистика и типы — зона `tsc --noEmit`
 * (npm run build), здесь только инварианты чистоты (sim, движок, net и audio).
 * Запуск: npm run lint:sim, npm run lint:engine, npm run lint:net, npm run lint:audio.
 * См. docs/adr/ (ADR-0002, ADR-0001 «Живой мир», ADR-0007 п. 7, ADR-0006),
 * docs/GLOSSARY.md.
 *
 * Гвард net-слоя (ADR-0007 п. 7, SUMWOLF-158): тот же список, что у sim, плюс
 * performance.now() — время в контур приходит ТОЛЬКО инъекцией Clock
 * (src/net/clock.ts — единственный файл, где чтение среды разрешено). Транспорт
 * двух вкладок (local-room.ts) пользуется BroadcastChannel и crypto — это
 * среда доставки и код комнаты, не время и не случайность sim.
 *
 * Гвард audio-слоя (ADR-0006 «Звук (SUMWOLF-12)», находка гейта SUMWOLF-196,
 * SUMWOLF-200): время звука — только AudioContext.currentTime (`start(when)`),
 * таймеры DOM, Date/performance и Math.random запрещены; шум — чистый хеш
 * (synth.ts). Среда разрешена точечно и только в src/audio/engine.ts: window —
 * лишь прямой вызов слушателей жеста автоплея (window.addEventListener/
 * removeEventListener(…), их движок вешает сам по ADR-0006; извлечение метода,
 * .call/.constructor и алиас запрещены — см. windowOnlyGestureListeners),
 * localStorage — mute/громкость. Документ, воркеры, сеть, хранилища, new Function
 * и globalThis — запрещены во всём слое.
 *
 * Парсер: в проекте typescript@7 (нативный tsgo) — он не даёт JS-компиляторное
 * API, поэтому @typescript-eslint/parser с ним несовместим (peers: <6.1.0;
 * проверено: `import('typescript')` экспортирует только version). TS-синтаксис
 * парсит @babel/eslint-parser с плагином transform-typescript — AST в ESTree,
 * для no-restricted-* этого достаточно.
 *
 * ОБХОД ЧЕРЕЗ globalThis (находка гейта SUMWOLF-158): `globalThis.performance.now()`
 * не ловится ни no-restricted-properties (там object — Identifier, а здесь
 * MemberExpression), ни no-restricted-globals. Поэтому во всех четырёх гвардах
 * (sim, engine, net, audio) запрещено любое упоминание идентификатора `globalThis`:
 * в этих слоях нет причин его писать — среда приходит инъекцией (Clock,
 * снапшот). Селектор по Identifier покрывает и синоним `const g = globalThis`,
 * который MemberExpression[object.name] пропустил бы. Проверяется негативной
 * пробой (файл с globalThis.performance.now() → ошибка eslint).
 *
 * ОБХОД ЧЕРЕЗ self (находка аудита SUMWOLF-200, закрыт SUMWOLF-215): в браузере
 * self === window === globalThis, поэтому `self.setTimeout(…)`,
 * `self.performance.now()`, `self.Math.random()` и алиас `const s = self` шли
 * мимо обоих правил. Во всех четырёх гвардах идентификатор `self` внесён в
 * no-restricted-globals (audio — с гейта 200; sim, engine, net — SUMWOLF-215).
 * Запрещён сам идентификатор, а не встроенная опция ESLint 10 checkGlobalObject:
 * та ловит только `self.<имя из списка>` и пропускает `self.Math.random()` и
 * алиас. Правило видит только неразрешённые ссылки глобальной области, поэтому
 * локальная привязка имени (параметр `self: Body | null` в src/sim/collision.ts)
 * не даёт срабатывания. Известное ложное срабатывание ESLint 10.16: ключ
 * сигнатуры типа (`type T = { self: number }`, `interface B { self: number }`)
 * считается ссылкой — в четырёх слоях таких свойств нет (grep чист); понадобится
 * имя свойства self — переименовать. Проверяется негативной пробой в каждом слое.
 *
 * Гвард среды доставки net-слоя (SUMWOLF-160): WebSocket/fetch/XMLHttpRequest/
 * EventSource в src/net — ТОЛЬКО ws-link.ts (единая точка сокета; комната
 * ws-room.ts знает только кадры и события ссылки), BroadcastChannel — ТОЛЬКО
 * local-room.ts (две вкладки). В любом другом файле слоя эти имена запрещены
 * глобалом — иначе второй сокет в обход лимитов/кодов CLOSE ссылки. В ws-link.ts
 * и local-room.ts разрешено ровно по одному имени, остальные — по-прежнему
 * запрещены; performance.now там так же запрещён, время — Clock.
 *
 * Гвард server/ (SUMWOLF-160): relay — процесс Node, но без eval/Function (вход
 * из сети недоверенный — исполнять его нельзя), без Math.random (коды комнат,
 * токены, connId — node:crypto), без child_process/fs/worker_threads/vm (relay
 * ничего не запускает и не читает с диска: конфиг — ENV, лог — stdout).
 * Оба гварда проверены негативными пробами по одному нарушению на файл
 * (tmp/probe-160/run.sh, SUMWOLF-160): 22 пробы — 22 ошибки, в точечных файлах
 * разрешено ровно одно имя среды.
 *
 * Гвард математики sim (ADR-0007 п. 7 «Детерминизм между машинами», SUMWOLF-159):
 * в src/sim запрещены Math.sin/cos/tan/asin/acos/atan/atan2, гиперболические,
 * exp/expm1/log/log2/log10/log1p/pow/cbrt/hypot и оператор `**` — стандарт
 * ECMAScript задаёт их как implementation-approximated (без бит в бит между
 * движками), а lockstep считает один тик на разных движках. Замена —
 * src/sim/math.ts (sin, cos, atan2, acos; полиномы на + − × ÷), длина —
 * Math.sqrt(x*x + y*y) (sqrt стандарт задаёт точно). Файл math.ts из гварда НЕ
 * исключён: детерминированная реализация не имеет права звать libm — иначе
 * детерминизм держался бы на слове. Гиперболические и log* в sim не нужны —
 * перечислены, чтобы гвард не протекал при появлении. ОБХОД ЧЕРЕЗ АЛИАС
 * (гейт SUMWOLF-159): no-restricted-properties видит только `Math.<имя>`, поэтому
 * `const M = Math` / `const { sin } = Math` / `foo(Math)` / `[Math][0]` шли
 * мимо; запрещено любое упоминание идентификатора Math вне позиции объекта
 * `Math.<член>` (no-restricted-syntax). Проверяется негативными пробами
 * (tmp/, см. коммиты SUMWOLF-159) и статикой math-smoke (блок E: `Math` вне
 * `Math.` в коде без комментариев).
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
 * Селектор запрета globalThis — общий для всех гвардов (см. шапку):
 * no-restricted-syntax по идентификатору. `adr` — ADR слоя, `hint` — что
 * использовать вместо среды.
 */
function globalThisSelector(adr, hint) {
  return {
    selector: 'Identifier[name="globalThis"]',
    message: `${adr}: обращение globalThis запрещено — это обход гварда (globalThis.performance.now(), globalThis.Date.now()…). ${hint}`,
  };
}

/** Запрет globalThis одним правилом — для гвардов без других селекторов. */
function noGlobalThis(adr, hint) {
  return { 'no-restricted-syntax': ['error', globalThisSelector(adr, hint)] };
}

/**
 * Математика, которую стандарт ECMAScript НЕ задаёт бит в бит (implementation-
 * approximated): тригонометрия, гиперболические, экспонента/логарифмы, степень,
 * кубический корень, гипотенуза. В sim запрещены (ADR-0007 п. 7, SUMWOLF-159):
 * одинаковый тик на разных движках обязан давать одинаковые биты.
 */
const UNSTABLE_MATH = [
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'pow', 'cbrt', 'hypot',
];

/**
 * Свойства Math для no-restricted-properties гварда sim — по каждой функции из
 * UNSTABLE_MATH.
 */
function unstableMathProperties(adr) {
  return UNSTABLE_MATH.map((fn) => ({
    object: 'Math',
    property: fn,
    message: `${adr}: Math.${fn}() в src/sim запрещён — стандарт не задаёт его бит в бит (implementation-approximated), lockstep считает тик на разных движках. Замена: src/sim/math.ts (sin, cos, atan2, acos), длина — Math.sqrt(x*x + y*y).`,
  }));
}

/**
 * Селекторы запрета оператора `**` / `**=` (Number::exponentiate — та же
 * implementation-approximated степень, что Math.pow, но мимо списка свойств)
 * и алиаса Math. no-restricted-properties видит только `Math.<имя>` (и
 * `Math['<имя>']`), поэтому `const M = Math; M.sin(1)`, `const { sin } = Math`,
 * `foo(Math)`, `[Math][0]`, `(Math).sin(1)` шли мимо списка (гейт 159). Любое
 * упоминание идентификатора Math вне позиции объекта `Math.<член>` запрещено;
 * легитимного второго употребления в src/sim нет (sqrt/round/PI — тоже Math.<член>).
 */
function powOperatorSelectors(adr) {
  const hint = `${adr}: оператор ** в src/sim запрещён — степень implementation-approximated как Math.pow; целые степени — умножением, иное — через architect (src/sim/math.ts).`;
  return [
    { selector: 'BinaryExpression[operator="**"]', message: hint },
    { selector: 'AssignmentExpression[operator="**="]', message: hint },
    {
      selector: 'Identifier[name="Math"]:not(MemberExpression[object.name="Math"] > Identifier)',
      message: `${adr}: идентификатор Math в src/sim — только объектом Math.<свойство>. Алиас (const M = Math), деструктуризация (const { sin } = Math), передача аргументом, [Math][0] — обход гварда математики; детерминированная замена — src/sim/math.ts.`,
    },
  ];
}

/**
 * Правила гварда net-слоя (ADR): ADR-0002-совместимые запреты — случайность,
 * часы среды, таймеры, DOM — плюс performance.now() вне clock.ts и среда
 * доставки (SUMWOLF-160): WebSocket/fetch/XHR/EventSource — только ws-link.ts,
 * BroadcastChannel — только local-room.ts.
 * @param env — какое имя среды этому файлу разрешено: 'performance' (clock.ts),
 *   'WebSocket' (ws-link.ts), 'BroadcastChannel' (local-room.ts), '' — ничего.
 */
function netRules(env = '') {
  const restricted = [
    {
      object: 'Math',
      property: 'random',
      message: 'ADR-0007: Math.random() в src/net запрещён — комната не знает случайности; код комнаты и токены — crypto.getRandomValues (local-room.ts, token.ts).',
    },
    {
      object: 'Date',
      property: 'now',
      message: 'ADR-0007: Date.now() в src/net запрещён — время контура приходит инъекцией Clock (src/net/clock.ts).',
    },
  ];
  const globals = [
    { name: 'window', message: 'ADR-0007: обращение к DOM/window в src/net запрещено — транспорт знает только среду доставки (ws-link.ts, local-room.ts).' },
    { name: 'document', message: 'ADR-0007: обращение к DOM (document) в src/net запрещено.' },
    { name: 'navigator', message: 'ADR-0007: обращение к браузерному окружению в src/net запрещено.' },
    { name: 'localStorage', message: 'ADR-0007: обращение к браузерскому хранилищу localStorage в src/net запрещено (токен rejoin хранит точка сборки).' },
    { name: 'sessionStorage', message: 'ADR-0007: обращение к браузерскому хранилищу sessionStorage в src/net запрещено (токен rejoin хранит точка сборки).' },
    { name: 'requestAnimationFrame', message: 'ADR-0007: rAF в src/net запрещён — тики назначает концентратор по Clock, не расписание кадра.' },
    { name: 'setTimeout', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock (poll-паттерн ws-link.ts).' },
    { name: 'setInterval', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock.' },
    { name: 'setImmediate', message: 'ADR-0007: таймеры реального времени в src/net запрещены — время только через Clock.' },
    { name: 'process', message: 'ADR-0007: обращение к окружению процесса (process) в src/net запрещено.' },
    { name: 'self', message: 'ADR-0007: обращение к self (синоним window/globalThis) в src/net запрещено — это обход гварда.' },
    { name: 'WebSocket', message: 'SUMWOLF-160: WebSocket в src/net — только ws-link.ts (единая точка сокета: лимиты, keepalive, коды CLOSE); комната получает кадры через WsLink.onFrame.' },
    { name: 'fetch', message: 'SUMWOLF-160: fetch в src/net запрещён — транспорт один: WebSocket через ws-link.ts.' },
    { name: 'XMLHttpRequest', message: 'SUMWOLF-160: XMLHttpRequest в src/net запрещён — транспорт один: WebSocket через ws-link.ts.' },
    { name: 'EventSource', message: 'SUMWOLF-160: EventSource в src/net запрещён — транспорт один: WebSocket через ws-link.ts.' },
    { name: 'BroadcastChannel', message: 'SUMWOLF-160: BroadcastChannel в src/net — только local-room.ts (комната двух вкладок).' },
  ].filter((rule) => rule.name !== env);
  if (env !== 'performance') {
    restricted.push({
      object: 'performance',
      property: 'now',
      message: 'ADR-0007: performance.now() в src/net разрешён только в src/net/clock.ts — передайте Clock (hub.ts, driver.ts, ws-link.ts не знают среды).',
    });
    globals.push({ name: 'performance', message: 'ADR-0007: часы среды в src/net — только src/net/clock.ts (wallClock); остальным время приходит Clock.' });
  }
  return {
    ...noGlobalThis('ADR-0007', 'Время — Clock (src/net/clock.ts), случайность — crypto.getRandomValues (local-room.ts, token.ts).'),
    'no-restricted-properties': ['error', ...restricted],
    'no-restricted-globals': ['error', ...globals],
  };
}

/**
 * Правила гварда server/ (SUMWOLF-160): relay — Node-процесс, среда ему
 * разрешена (process, http, crypto), но исполнять вход из сети и читать диск
 * он не должен: eval/Function, Math.random и модули child_process/fs/
 * worker_threads/vm (импортом и через require) запрещены во всей папке.
 */
function serverRules() {
  const adr = 'SUMWOLF-160';
  const forbiddenModules = /^(node:)?(child_process|fs|fs\/promises|worker_threads|vm)$/;
  return {
    ...noGlobalThis(adr, 'Среда relay — config.ts (ENV) и index.ts (http/ws); globalThis — обход гварда.'),
    'no-restricted-properties': [
      'error',
      {
        object: 'Math',
        property: 'random',
        message: `${adr}: Math.random() в server запрещён — коды комнат, токены, connId и секрет лога только из node:crypto (randomBytes).`,
      },
    ],
    'no-restricted-globals': [
      'error',
      { name: 'eval', message: `${adr}: eval в server запрещён — вход из сети недоверенный, исполнять его нельзя.` },
      { name: 'Function', message: `${adr}: Function (new Function / Function(…) / алиас) в server запрещён — это eval без слова eval.` },
    ],
    'no-restricted-syntax': [
      'error',
      globalThisSelector(adr, 'Среда relay — config.ts (ENV) и index.ts (http/ws).'),
      {
        selector: `ImportDeclaration[source.value=${forbiddenModules}]`,
        message: `${adr}: модуль child_process/fs/worker_threads/vm в server запрещён — relay ничего не запускает и не читает с диска (конфиг — ENV, лог — stdout).`,
      },
      {
        selector: `ImportExpression[source.value=${forbiddenModules}]`,
        message: `${adr}: динамический импорт child_process/fs/worker_threads/vm в server запрещён.`,
      },
      {
        selector: `CallExpression[callee.name="require"][arguments.0.value=${forbiddenModules}]`,
        message: `${adr}: require(child_process/fs/worker_threads/vm) в server запрещён.`,
      },
    ],
  };
}

/**
 * `window` в src/audio/engine.ts — только слушатели жеста автоплея
 * (ADR-0006: «жест автоплея движок вешает сам»): addEventListener/removeEventListener
 * на window, снимаются первым же срабатыванием. Любое другое свойство window
 * (setTimeout, setInterval, performance, document, innerWidth…) — тот же запрет,
 * что и глобалом: `window.setTimeout` иначе обходит no-restricted-globals.
 *
 * Разрешена только одна конструкция — прямой вызов `window.addEventListener(…)` /
 * `window.removeEventListener(…)`, плюс `typeof window` (смоук в Node). Всё, что
 * отрывает метод или сам объект от прямого вызова, запрещено (гейт 200, SUMWOLF-200):
 *  - window.X с иным свойством; извлечение метода без вызова (const A = …, typeof …,
 *    выражение-не-вызов) — селектор M1: `:not(CallExpression > MemberExpression…)`
 *    требует, чтобы выражение стояло в позиции callee вызова;
 *  - .call/.bind/.apply/.constructor на методе (`window.addEventListener.call(window,…)`,
 *    `window.addEventListener.constructor('return…')`) — M2;
 *  - передача метода аргументом 0–2 вызова/конструктора (foo(window.addEventListener)) —
 *    M3: `:not(CallExpression > …)` тут не хватает, ancestry проверяет только тип
 *    родителя, аргумент тоже лежит в CallExpression;
 *  - любое употребление идентификатора window вне typeof и позиции объекта
 *    `window.<метод>`: алиас `const w = window` / `w = window`, параметр-дефолт,
 *    `foo(window)`, `return window` — M4.
 * Остаток (зона ревью): метод аргументом 3+ и выше; метод/объект, попавшие в
 * engine.ts без идентификатора window (параметром функции), статически не видны.
 * Каждый селектор проверен негативной пробой (см. коммит SUMWOLF-200).
 */
function windowOnlyGestureListeners(adr) {
  const listenerArgs = [0, 1, 2]
    .flatMap((i) => [`[arguments.${i}.property.name="addEventListener"]`, `[arguments.${i}.property.name="removeEventListener"]`])
    .join(',');
  return [
    {
      // M1: window.<X> — только прямой вызов window.addEventListener/removeEventListener(…)
      selector: `MemberExpression[object.name="window"]:not(CallExpression > MemberExpression[object.name="window"][property.name="addEventListener"]):not(CallExpression > MemberExpression[object.name="window"][property.name="removeEventListener"])`,
      message: `${adr}: window в src/audio/engine.ts — только прямой вызов window.addEventListener/removeEventListener(…) (слушатели жеста автоплея). Иное свойство window (таймеры, performance, document) и извлечение метода без вызова — тот же запрет, что и глобалом; время — AudioContext.currentTime.`,
    },
    {
      // M2: .call/.bind/.apply/.constructor… на методе слушателя
      selector: `MemberExpression:matches([object.property.name="addEventListener"],[object.property.name="removeEventListener"])`,
      message: `${adr}: метод слушателя нельзя отрывать от window (.call/.bind/.apply/.constructor) — только прямой вызов window.addEventListener/removeEventListener(…).`,
    },
    {
      // M3: метод слушателя аргументом вызова/конструктора
      selector: `CallExpression:matches(${listenerArgs})`,
      message: `${adr}: передача window.addEventListener/removeEventListener аргументом запрещена — слушатель вешается только прямым вызовом window.addEventListener(…).`,
    },
    {
      selector: `NewExpression:matches(${listenerArgs})`,
      message: `${adr}: передача window.addEventListener/removeEventListener аргументом запрещена — слушатель вешается только прямым вызовом window.addEventListener(…).`,
    },
    {
      // M4: идентификатор window — только typeof window или объект window.<X>
      selector: 'Identifier[name="window"]:not(UnaryExpression[operator="typeof"] > Identifier):not(MemberExpression[object.name="window"] > Identifier)',
      message: `${adr}: window в src/audio/engine.ts используется только как typeof window или объект прямого вызова window.addEventListener/removeEventListener(…) — алиас, передача аргументом и return запрещены.`,
    },
  ];
}

/**
 * Правила гварда audio-слоя (ADR-0006 «Звук», SUMWOLF-196): время звука —
 * только AudioContext.currentTime (планирование `start(when)`), без таймеров
 * DOM и часов среды; шум и варианты — чистый хеш (synth.ts), без Math.random.
 * Сеть, воркеры, хранилища, document и globalThis запрещены во всём слое.
 * @param engineEnv — true только для src/audio/engine.ts: localStorage
 *   (mute/громкость переживают страницу) и window — только слушатели жеста.
 */
function audioRules(engineEnv) {
  const adr = 'ADR-0006';
  const restricted = [
    {
      object: 'Math',
      property: 'random',
      message: `${adr}: Math.random() в src/audio запрещён — шум и варианты звука — чистый хеш (synth.ts).`,
    },
    {
      object: 'Date',
      property: 'now',
      message: `${adr}: Date.now() в src/audio запрещён — время звука только AudioContext.currentTime.`,
    },
    {
      object: 'performance',
      property: 'now',
      message: `${adr}: performance.now() в src/audio запрещён — время звука только AudioContext.currentTime (start(when)), без таймеров DOM.`,
    },
  ];
  const globals = [
    { name: 'document', message: `${adr}: обращение к DOM (document) в src/audio запрещено.` },
    { name: 'navigator', message: `${adr}: обращение к браузерному окружению в src/audio запрещено.` },
    { name: 'sessionStorage', message: `${adr}: обращение к браузерному хранилищу в src/audio запрещено — mute/громкость (localStorage) живут только в engine.ts.` },
    { name: 'indexedDB', message: `${adr}: обращение к браузерному хранилищу (indexedDB) в src/audio запрещено.` },
    { name: 'requestAnimationFrame', message: `${adr}: rAF в src/audio запрещён — звук планируется на AudioContext.currentTime, не по кадру.` },
    { name: 'cancelAnimationFrame', message: `${adr}: cancelAnimationFrame в src/audio запрещён — rAF не используется, отменять нечего.` },
    { name: 'setTimeout', message: `${adr}: таймеры реального времени в src/audio запрещены (SUMWOLF-196) — планирование только start(when) на AudioContext.currentTime.` },
    { name: 'setInterval', message: `${adr}: таймеры реального времени в src/audio запрещены (SUMWOLF-196) — планирование только start(when) на AudioContext.currentTime.` },
    { name: 'setImmediate', message: `${adr}: таймеры реального времени в src/audio запрещены — планирование только start(when) на AudioContext.currentTime.` },
    { name: 'queueMicrotask', message: `${adr}: queueMicrotask в src/audio запрещён — планирование только start(when) на AudioContext.currentTime.` },
    { name: 'performance', message: `${adr}: часы среды в src/audio запрещены — время звука только AudioContext.currentTime.` },
    { name: 'Worker', message: `${adr}: new Worker в src/audio запрещён — звук считается в основном контуре из снапшота.` },
    { name: 'WebSocket', message: `${adr}: сеть (WebSocket) в src/audio запрещена — аудио слушает только снапшот.` },
    { name: 'XMLHttpRequest', message: `${adr}: сеть (XMLHttpRequest) в src/audio запрещена — звуки процедурные (ADR-0003), загрузок нет.` },
    { name: 'fetch', message: `${adr}: сеть (fetch) в src/audio запрещена — звуки процедурные (ADR-0003), загрузок нет.` },
    { name: 'eval', message: `${adr}: eval в src/audio запрещён.` },
    { name: 'Function', message: `${adr}: Function (new Function / Function(…) / алиас) в src/audio запрещён — это eval без слова eval.` },
    { name: 'process', message: `${adr}: обращение к окружению процесса (process) в src/audio запрещено.` },
    { name: 'self', message: `${adr}: обращение к self (синоним window/globalThis) в src/audio запрещено — это обход гварда.` },
  ];
  if (!engineEnv) {
    // engine.ts — единственное место слоя, где window (только слушатели жеста,
    // см. windowOnlyGestureListeners) и localStorage (mute/громкость) разрешены.
    globals.push(
      { name: 'window', message: `${adr}: обращение к DOM/window в src/audio запрещено — слушатели жеста автоплея вешает только engine.ts.` },
      { name: 'localStorage', message: `${adr}: обращение к браузерному хранилищу в src/audio запрещено — mute/громкость (localStorage) живут только в engine.ts.` },
    );
  }
  const syntax = [globalThisSelector(adr, 'Время — AudioContext.currentTime, случайность — хеш (synth.ts).')];
  if (engineEnv) syntax.push(...windowOnlyGestureListeners(adr));
  return {
    'no-restricted-syntax': ['error', ...syntax],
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
      // no-restricted-syntax: globalThis (обход гварда), оператор ** — степень
      // без бит в бит между движками, и алиас Math (ADR-0007 п. 7, шапка).
      'no-restricted-syntax': [
        'error',
        globalThisSelector('ADR-0002', 'Случайность — ГПСЧ src/sim/rng.ts, время — snap.tick.'),
        ...powOperatorSelectors('ADR-0007 п. 7'),
      ],
      // Недетерминированный источник «случайности» — ломает lockstep-кооп
      // (ADR-0002): случайность только через seed-ГПСЧ src/sim/rng.ts.
      // Математика без бит в бит между движками (ADR-0007 п. 7, SUMWOLF-159):
      // sin/cos/atan2/… — только src/sim/math.ts; math.ts не исключён.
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
        ...unstableMathProperties('ADR-0007 п. 7'),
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
        { name: 'self', message: 'ADR-0002: обращение к self (синоним window/globalThis) в src/sim запрещено — это обход гварда.' },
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
        { name: 'self', message: 'ADR-0001: обращение к self (синоним window/globalThis) в src/render/engine запрещено — это обход гварда.' },
      ],
    },
  },

  // Гвард net-слоя (ADR-0007 п. 7, SUMWOLF-158, SUMWOLF-160): правила sim —
  // случайность, часы, таймеры, DOM — плюс performance.now() и среда доставки.
  // Чтение среды разрешено точечно: clock.ts — performance (wallClock),
  // ws-link.ts — WebSocket, local-room.ts — BroadcastChannel; концентратор,
  // драйвер, комната и ссылка получают Clock инъекцией и проверяются в node с
  // ManualClock на настоящем relay.
  {
    files: ['src/net/**/*.ts'],
    ignores: ['src/net/clock.ts', 'src/net/ws-link.ts', 'src/net/local-room.ts'], // локальный ignores (при files) действует только на этот объект
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules(''),
  },
  {
    files: ['src/net/clock.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules('performance'),
  },
  {
    files: ['src/net/ws-link.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules('WebSocket'),
  },
  {
    files: ['src/net/local-room.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: netRules('BroadcastChannel'),
  },

  // Гвард server/ (SUMWOLF-160): relay — Node, но без eval/Function, Math.random
  // и модулей child_process/fs/worker_threads/vm. Запуск: npm run lint:relay.
  {
    files: ['server/**/*.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: serverRules(),
  },

  // Гвард audio-слоя (ADR-0006 «Звук», находка гейта SUMWOLF-196, SUMWOLF-200):
  // время звука — только AudioContext.currentTime (start(when)), без таймеров
  // DOM, Date/performance и Math.random; DOM, сеть, воркеры, хранилища и
  // globalThis запрещены во всём слое. Среда разрешена точечно и только в
  // engine.ts: window — лишь прямой вызов слушателей жеста автоплея, localStorage —
  // mute/громкость.
  {
    files: ['src/audio/**/*.ts'],
    ignores: ['src/audio/engine.ts'], // локальный ignores (при files) действует только на этот объект
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: audioRules(false),
  },
  {
    files: ['src/audio/engine.ts'],
    languageOptions: { parser: babelParser, parserOptions: tsParser },
    rules: audioRules(true),
  },
];
