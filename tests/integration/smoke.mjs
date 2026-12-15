/**
 * Смоук интеграции main.ts (ADR-0006): node, без браузера. Запуск:
 *   npm run test:integration   (или node tests/integration/smoke.mjs)
 *
 * Что проверяет: сборку слоёв в точке сборки — экранная машина, старт Рейда с
 * классом, вентиль ввода, маршрут исхода, кнопки исхода — на НАСТОЯЩИХ модулях
 * игры (vite-бандл src/main.ts) с мини-DOM вместо браузера. Браузерную вёрстку
 * он не проверяет — это e2e на preview (SUMWOLF-13).
 *
 * Пробы — подмены на этапе бандла (alias), без правок src:
 *  - sim-probe: перехват конструктора Sim — ВСЕ аргументы (сид, карта, класс
 *    места 0, состав мест 1..N−1), экземпляр; карта аргумента сверяется с
 *    фабриками данных (mapIsRaidMap, mapIsKrakow — SUMWOLF-272); hitSeat —
 *    смертельный урон месту (damagePlayer, единственный путь к HP = 0);
 *  - sink-probe: лог команд, дошедших до транспорта (то, что вентиль пропустил);
 *  - gate-probe: лог команд, пришедших в вентиль (до его решения);
 *  - gamepad-probe: экземпляр GamepadController + счётчик поданного контроллером
 *    в padSink — вместе с gate-probe даёт «отброшено padSink» (секция H).
 * Секция H (SUMWOLF-257) ставит фейковый `navigator.getGamepads` (два пада;
 * исходный дескриптор глобала возвращается в конце) — после вывода локального
 * лобби привязки нет: poll без привязок молчит, вручную созданная привязка
 * (механика контроллера сохранена в коде) подтверждает guard padSink и паузу
 * по Start.
 *
 * Бандл и пробы пишутся в tmp/ (gitignore): в tests/ остаётся только смоук.
 * Статикой (секция W) проверяется то, что мини-DOM не видит, — CSS-каскад
 * src/ui/styles.ts.
 *
 * Мини-DOM — общий модуль tests/lib/mini-dom.mjs (SUMWOLF-160: тот же DOM нужен
 * сетевой сцене wiring-смоука). SUMWOLF-257: пункт меню «Начать Рейд» заменён
 * на «Одиночная игра» — сразу выбор класса (§4.5), без лобби Отряда (кооп —
 * только Сетевой Рейд, секция N0). Состав Отряда в локальном пути — всегда
 * одно место 0 (args[3] Sim пуст, HUD-ряд скрыт).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { leadOf } from '../lib/lead.mjs';
import { FakeElement, FakeEvent, installDom } from '../lib/mini-dom.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const OUT = resolve(ROOT, 'tmp', 'integration-smoke');
const PROBE = resolve(ROOT, 'tmp', 'integration-smoke', 'probe');

// ============================================================================
// Учёт результатов
// ============================================================================
const results = [];
function check(label, ok, detail = '') {
  results.push({ ok, label });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
  return ok;
}
const eq = (label, actual, expected) =>
  check(label, String(actual) === String(expected), `ожидалось ${String(expected)}, получено ${String(actual)}`);

// ============================================================================
// Бандл: main.ts + вентиль + данные баланса; пробы — подменой модулей.
// ============================================================================
const log = { raids: [], sinks: [], commands: [], pads: null, padOut: [], gateIn: [] };
globalThis.__smoke = log;
// Мок чанка лобби (SUMWOLF-334/303): режим и журнал применений — общие для
// всех бандлов через globalThis.__smoke; заводится до load('main').
log.netlobby = { mode: 'ok', builds: 0, failures: 0, applied: [] };
// Мок чанка «Сложности» (SUMWOLF-334): отказ сборки — тот же catch screens.ts
// (отдельная проба: у чанка свой динамический import, путь './difficulty-screen').
log.difficulty = { mode: 'ok', builds: 0, failures: 0 };
// Возраст перехода смерти (SUMWOLF-375): журнал публикаций showOutcome —
// наполняет проба death-age (ниже).
log.deathAgeLog = [];

mkdirSync(PROBE, { recursive: true });
// Проба Sim принимает ВСЕ аргументы и передаёт их в base как есть: сужение до
// (seed, raid, classId) отбрасывало бы 4-й — состав мест 1..N−1 — и смоук
// всегда видел сингл, каким бы Отряд ни построил main.ts (SUMWOLF-208).
writeFileSync(
  resolve(PROBE, 'sim-probe.ts'),
  `export * from '${ROOT}/src/sim/sim';
import { Sim as BaseSim } from '${ROOT}/src/sim/sim';
import { damagePlayer, damagePlayerByWorld } from '${ROOT}/src/sim/combat';
import { createRaidMap } from '${ROOT}/src/sim/data/raid-map';
import { createKrakowRaidMap } from '${ROOT}/src/sim/data/krakow-map';
const log = globalThis.__smoke;
export class Sim extends BaseSim {
  constructor(...args) {
    super(...args);
    const [seed, raid, classId, squad] = args;
    log.raids.push({
      sim: this, args, seed, classId, squad,
      mapIsRaidMap: raid !== undefined && JSON.stringify(raid) === JSON.stringify(createRaidMap()),
      mapIsKrakow: raid !== undefined && JSON.stringify(raid) === JSON.stringify(createKrakowRaidMap()),
    });
  }
}
/** Смертельный урон месту: как удар врага в упор (fromX/fromY — центр цели + 1). */
log.hitSeat = (sim, seat, damage) => {
  const s = sim.s; // private в TS, в рантиме — обычное поле
  const p = s.players[seat];
  return damagePlayer(s, p, damage, false, p.x + 1, p.y, false);
};
/** FALL-урон месту (SUMWOLF-320): конвейер среды damagePlayerByWorld —
 * единственный на этом бандле производитель кода cause ('fall'). */
log.dropSeat = (sim, seat, drop) => {
  const s = sim.s;
  const p = s.players[seat];
  return damagePlayerByWorld(s, p, drop);
};
`,
);
writeFileSync(
  resolve(PROBE, 'sink-probe.ts'),
  `export * from '${ROOT}/src/net/sink';
import { LoopbackSink as BaseLoopbackSink } from '${ROOT}/src/net/sink';
const log = globalThis.__smoke;
export class LoopbackSink extends BaseLoopbackSink {
  constructor(target) { super(target); log.sinks.push(this); }
  apply(cmd) { log.commands.push({ sink: this, cmd }); super.apply(cmd); }
}
`,
);
// Проба геймпадов: экземпляр контроллера — смоуку. Привязка, записанная в
// seats[seat] напрямую, живёт без Gamepad API — так секция H эмулирует то,
// что раньше делало лобби (после SUMWOLF-257 привязки из UI не бывает).
// Счётчик поданного (SUMWOLF-155): всё, что контроллер подал в свой sink
// (padSink точки сборки; seatSinkOf ставит номер) — log.padOut. Вместе с
// пробой вентиля (log.gateIn) даёт «отброшено padSink» = разность.
writeFileSync(
  resolve(PROBE, 'gamepad-probe.ts'),
  `export * from '${ROOT}/src/input/gamepad';
import { GamepadController as BaseGamepadController } from '${ROOT}/src/input/gamepad';
const log = globalThis.__smoke;
export class GamepadController extends BaseGamepadController {
  constructor(deps) {
    const sink = { apply(cmd) { log.padOut.push(cmd); deps.sink.apply(cmd); } };
    super({ ...deps, sink });
    log.pads = this;
  }
}
`,
);
// Проба вентиля: всё, что пришло в InputGate.apply (до его собственного
// решения пропустить/закрыть) — log.gateIn.
writeFileSync(
  resolve(PROBE, 'gate-probe.ts'),
  `export * from '${ROOT}/src/net/gate';
import { InputGate as BaseInputGate } from '${ROOT}/src/net/gate';
const log = globalThis.__smoke;
export class InputGate extends BaseInputGate {
  apply(cmd) { log.gateIn.push(cmd); super.apply(cmd); }
}
`,
);
// Проба чанка лобби (SUMWOLF-334/303): заменяет './net-lobby-screen' для ВСЕХ
// импортёров (screens.ts), сохраняя контракт. Режим — log.netlobby.mode:
//  - 'ok' — реальный экран, журнал применений сеттеров (nl.applied);
//  - 'fail' — сборка экрана бросает: тот же catch screens.ts, что у отказа
//    сети, но управляемый (мок-отказ загрузки чанка);
//  - 'setter-throws' — реальный экран, первый setStatus ПОСЛЕ сборки бросает:
//    стоящий в очереди сеттер падает при drain, следующие (и модель релея) —
//    нет (изоляция apply, SUMWOLF-303). Экран при этом собран — без изоляции
//    .then отвергся бы и catch показал бы отказ на собранном экране.
// Проба возраста перехода (SUMWOLF-375): журнал публикаций showOutcome в
// хранитель HUD-откликов (hud/death-age). Ре-экспорт настоящей механики —
// store один на бандл, оверлей читает то же значение; логирует только
// noteDeathAge (showOutcome — возраст, show('game') — сброс undefined).
writeFileSync(
  resolve(PROBE, 'death-age-probe.ts'),
  `export * from '${ROOT}/src/ui/hud/death-age';
import { noteDeathAge as realNote } from '${ROOT}/src/ui/hud/death-age';
const log = globalThis.__smoke;
export function noteDeathAge(ticks) {
  log.deathAgeLog.push(ticks);
  realNote(ticks);
}
`,
);
writeFileSync(
  resolve(PROBE, 'netlobby-probe.ts'),
  `import { buildNetLobbyScreen as realBuild } from '${ROOT}/src/ui/net-lobby-screen';
const nl = globalThis.__smoke.netlobby;
export function buildNetLobbyScreen(deps) {
  nl.builds += 1;
  if (nl.mode === 'fail') {
    nl.failures += 1;
    throw new Error('smoke: мок-отказ сборки чанка лобби');
  }
  const screen = realBuild(deps);
  const track = (name, call) => (...args) => { nl.applied.push(name); return call(...args); };
  let statusThrows = nl.mode === 'setter-throws';
  return {
    root: screen.root,
    onShow: screen.onShow,
    relayUrl: () => screen.relayUrl(),
    seats: () => screen.seats(),
    classId: () => screen.classId(),
    raidId: () => screen.raidId(),
    difficultyId: () => screen.difficultyId(),
    roomCode: () => screen.roomCode(),
    setRelayUrl: track('setRelayUrl', screen.setRelayUrl),
    setRoom: track('setRoom', screen.setRoom),
    setStatus: (text) => {
      nl.applied.push('setStatus');
      if (statusThrows) {
        statusThrows = false;
        throw new Error('smoke: мок-отказ сеттера статуса');
      }
      screen.setStatus(text);
    },
    setBusy: track('setBusy', screen.setBusy),
    setStartEnabled: track('setStartEnabled', screen.setStartEnabled),
    setRole: track('setRole', screen.setRole),
    setOwnSeat: track('setOwnSeat', screen.setOwnSeat),
    setPhase: track('setPhase', screen.setPhase),
  };
}
`,
);
// Проба чанка «Сложности» (SUMWOLF-334): заменяет './difficulty-screen' для
// единственного импортёра (screens.ts), сохраняя контракт; режим —
// log.difficulty.mode: 'ok' — реальный экран; 'fail' — сборка бросает — тот
// же catch screens.ts, что у отказа сети/лобби (мок-отказ загрузки чанка).
writeFileSync(
  resolve(PROBE, 'difficulty-probe.ts'),
  `import { buildDifficultyScreen as realBuild } from '${ROOT}/src/ui/difficulty-screen';
const d = globalThis.__smoke.difficulty;
export function buildDifficultyScreen(deps) {
  d.builds += 1;
  if (d.mode === 'fail') {
    d.failures += 1;
    throw new Error('smoke: мок-отказ сборки чанка «Сложности»');
  }
  return realBuild(deps);
}
`,
);

/**
 * Известные дефекты src/ui на момент смоука: сборка main.ts проверяется на
 * бандле с их ЭМУЛЯЦИЕЙ правки (transform на этапе бандла, src не трогается).
 * Пока дефект на месте — смоук падает на экранах и дальше меню не идёт; сам
 * дефект фиксируется статической проверкой (секция U). После правки ui патч
 * перестаёт применяться сам (detect).
 */
const UI_DEFECTS = [
  {
    id: 'UI-1',
    file: 'src/ui/screens.ts',
    title: 'корни экранов ни разу не append-ятся в оверлей (plane пуст) — игрок видит чёрный кадр без меню',
    detect: (code) => !/plane\s*\.\s*append(Child)?\s*\(/.test(code),
    patch: (code) =>
      code.replace(
        '  function show(next: ScreenState): void {\n    state = next;',
        '  function show(next: ScreenState): void {\n    if (!plane.contains(menu.root)) for (const view of screens.values()) plane.appendChild(view.root); // SMOKE-PATCH\n    state = next;',
      ),
  },
];
const defectsPresent = UI_DEFECTS.filter((d) => d.detect(readFileSync(resolve(ROOT, d.file), 'utf8')));

await build({
  configFile: false,
  root: ROOT,
  logLevel: 'warn',
  plugins: [
    {
      name: 'smoke-ui-defect-emulation',
      enforce: 'pre',
      transform(code, id) {
        const defect = defectsPresent.find((d) => id.endsWith(`/${d.file}`));
        if (defect === undefined) return null;
        const patched = defect.patch(code);
        if (patched === code) throw new Error(`SMOKE-PATCH не применился: ${defect.id} (${defect.file}) — шаблон устарел`);
        return { code: patched, map: null };
      },
    },
  ],
  resolve: {
    alias: [
      { find: /^\.\/sim\/sim$/, replacement: resolve(PROBE, 'sim-probe.ts') },
      { find: /^\.\/net\/sink$/, replacement: resolve(PROBE, 'sink-probe.ts') },
      { find: /^\.\/net\/gate$/, replacement: resolve(PROBE, 'gate-probe.ts') },
      { find: /^\.\/input\/gamepad$/, replacement: resolve(PROBE, 'gamepad-probe.ts') },
      { find: /^\.\/hud\/death-age$/, replacement: resolve(PROBE, 'death-age-probe.ts') },
      { find: /^\.\/death-age$/, replacement: resolve(PROBE, 'death-age-probe.ts') },
      { find: /^\.\/net-lobby-screen$/, replacement: resolve(PROBE, 'netlobby-probe.ts') },
      { find: /^\.\/difficulty-screen$/, replacement: resolve(PROBE, 'difficulty-probe.ts') },
    ],
  },
  build: {
    outDir: OUT,
    emptyOutDir: true,
    minify: false,
    lib: {
      // classCards/raidmap — ожидаемые значения секции H (ростер классов и
      // Точки входа Отряда) из тех же данных, что читает игра, не из констант.
      entry: {
        main: 'src/main.ts',
        gate: 'src/net/gate.ts',
        stats: 'src/sim/data/stats.ts',
        classCards: 'src/ui/class-cards.ts',
        outcome: 'src/ui/outcome-screen.ts',
        screens: 'src/ui/screens.ts',
        netlobby: 'src/ui/net-lobby-screen.ts',
        hudview: 'src/ui/hud/view.ts',
        squadRow: 'src/ui/hud/squad-row.ts',
        palette: 'src/render/palette.ts',
        raidmap: 'src/sim/data/raid-map.ts',
        raids: 'src/sim/data/raids.ts',
        krakowmap: 'src/sim/data/krakow-map.ts',
        highlandmap: 'src/sim/data/highland-map.ts',
        uralmap: 'src/sim/data/ural-map.ts',
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.mjs`,
    },
  },
});
const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);

/**
 * Обороты события Node для асинхронной точки старта (ADR-0009 п. В): Sim
 * собирается после await ленивой фабрики карты. В браузере прогрев делает
 * await микрозадачей; здесь модули чанков грузит настоящий ESM-импорт из tmp,
 * поэтому — несколько setTimeout(0): закрывают и микро-, и макрозадачи. Кадры
 * мини-DOM (step) старт не подменяют — цикл вне 'game' стоит.
 */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

// ============================================================================
const { window, document, canvas, created, step } = installDom({ href: 'http://localhost:5173/' });
// localStorage в мини-DOM нет (SUMWOLF-301): до загрузки main подставляется
// fake с МУСОРОМ вместо сохранённой Сложности — маунт обязан открыть экран
// «Сложность» на дефолте «Глубина» («мусор → depth», readStorage), а не
// упасть или взять мусор. Экраны читают хранилище один раз — в mountScreens.
const storage = (() => {
  const map = new Map([['sumwolf:raid:difficulty', 'deap']]);
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
  };
})();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
await load('main'); // main() исполняется при импорте — сборка игры
const { InputGate } = await load('gate');
const { CLASSES, TIMER, PITCH } = await load('stats');
const { buildClassCards } = await load('classCards');
const { buildDeathScreen, buildFailScreen, buildSummaryScreen } = await load('outcome');
const { buildNetLobbyScreen } = await load('netlobby');
const { mountScreens } = await load('screens');
const { P } = await load('palette');
const {
  MSG_TICKS,
  MSG_LOST_TICKS,
  NET_STATE_TAIL_TICKS,
  netLinkRow,
  netReplayRow,
  netDesyncRow,
  netDenyRow,
  pauseRequestRow,
} = await load('hudview');
const { squadRowVisible, squadViewHeight } = await load('squadRow');
const { createRaidMap } = await load('raidmap');

const TICK_MS = 1000 / 60;

/** Ожидаемое число тиков — тот же аккумулятор, что Sim.update (порядок операций). */
function expectedTicks(frames, dtMs) {
  let acc = 0;
  let ticks = 0;
  for (let i = 0; i < frames; i++) {
    acc += dtMs;
    while (acc >= TICK_MS) {
      acc -= TICK_MS;
      ticks++;
    }
  }
  return ticks;
}

// --- доступ к тому, что видит игрок и что пришло в sim ----------------------
/** Элемент в документе: цепочка родителей доходит до document. */
const attached = (element) => {
  for (let n = element; n !== null && n !== undefined; n = n._parent) if (n === document) return true;
  return false;
};
/** Все созданные элементы — в документе и вне его (поиск не зависит от вёрстки). */
const all = (pred) => created.filter(pred);
const uiRoot = all((el) => el.classList.contains('sumwolf-ui'))[0];
const screenEls = () => all((el) => el.classList.contains('sw-screen'));
const visibleScreens = () => screenEls().filter((el) => !el.hidden).map((el) => el.className.replace(' sw-enter', ''));
/** Состояние экранной машины — как его видит игрок: 'game' либо видимый экран. */
const state = () => (uiRoot.hidden ? 'game' : visibleScreens().join(' | '));
/** Текст видимых экранов. */
const uiText = () => screenEls().filter((el) => !el.hidden).map((el) => el.textContent).join(' ');
const button = (text) => all((el) => el.tagName === 'BUTTON' && el.textContent.trim() === text)[0];
/**
 * Кнопка на ВИДИМОМ экране: надпись может повторяться на разных экранах
 * («Начать Рейд» — пункт меню и кнопка лобби, SUMWOLF-151), а скрытые экраны
 * стоят в DOM со всеми своими кнопками.
 */
const screenButton = (text) => {
  for (const screen of screenEls()) {
    if (screen.hidden) continue;
    const match = all(
      (el) => el.tagName === 'BUTTON' && el.textContent.trim() === text && screen.contains(el),
    )[0];
    if (match !== undefined) return match;
  }
  return undefined;
};
const snap = (index) => log.raids[index].sim.getSnapshot();
/** Ведущий Рейда — общий хелпер смоуков, players[leadPlayerId] (ADR-0007 п. 4). */
const lead = (index) => leadOf(snap(index));
/** Поза оперативника — позиция и угол: сравнивать «до/после». */
const pose = (index) => {
  const p = lead(index);
  return { x: p.x, y: p.y, angle: p.angle };
};
const samePose = (index, before) => {
  const p = pose(index);
  return p.x === before.x && p.y === before.y && p.angle === before.angle;
};
const showPose = ({ x, y, angle }) => `${x.toFixed(4)};${y.toFixed(4)};${angle.toFixed(4)}`;
/** Четвёрка нейтрализации оперативника 0 (commands.ts: move 0, strafe 0, turn 0, курок отпущен) — команды без номера. */
const neutral = [
  { kind: 'move', dir: 0 },
  { kind: 'strafe', dir: 0 },
  { kind: 'turn', dir: 0 },
  { kind: 'trigger', held: false },
];
/** Нейтрализация оперативников с номерами: та же четвёрка с playerId на каждого (SUMWOLF-155, gate.ts). */
const neutralOf = (playerIds) =>
  playerIds.flatMap((playerId) => [
    { kind: 'move', dir: 0, playerId },
    { kind: 'strafe', dir: 0, playerId },
    { kind: 'turn', dir: 0, playerId },
    { kind: 'trigger', held: false, playerId },
  ]);
const commands = () => log.commands.map(({ cmd }) => cmd);
const brief = (cmd) =>
  cmd.kind === 'angleDelta' ? `angleDelta ${cmd.delta.toFixed(4)}` : JSON.stringify(cmd);

/** event.key по event.code: экранная машина читает key, KeyboardController — code. */
const KEY_BY_CODE = {
  ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
  Enter: 'Enter', Escape: 'Escape', Space: ' ',
};
const keyName = (code) => KEY_BY_CODE[code] ?? (code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code);
const key = (type, code, extra = {}) =>
  new FakeEvent(type, { bubbles: true, cancelable: true, code, key: keyName(code), repeat: false, ...extra });
const keydown = (target, code, extra) => target.dispatchEvent(key('keydown', code, extra));
const keyup = (target, code, extra) => target.dispatchEvent(key('keyup', code, extra));
const mouse = (type, extra = {}) => window.dispatchEvent(new FakeEvent(type, { bubbles: true, cancelable: true, ...extra }));

/** Игровой кадр — не нули: пиксели, где есть хотя бы один ненулевой байт. */
const litPixels = (y0, y1) => {
  const data = canvas.lastImage.data;
  let lit = 0;
  for (let i = y0 * 320 * 4; i < y1 * 320 * 4; i += 4) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0) lit++;
  }
  return lit;
};
/** Элемент внутри видимого экрана (цепочка родителей доходит до не скрытого .sw-screen). */
const inVisibleScreen = (element) => {
  for (let n = element; n instanceof FakeElement; n = n._parent) {
    if (n.classList.contains('sw-screen')) return !n.hidden;
  }
  return false;
};
/** Строка отчёта ВИДИМОГО экрана исхода: значение по подписи («Класс», «Время», …). */
const reportValue = (label) => {
  for (const row of all((el) => el.classList.contains('sw-report-row'))) {
    if (!inVisibleScreen(row)) continue;
    const cells = row.children;
    if (cells[0]?.textContent.trim() === label) return cells[cells.length - 1].textContent.trim();
  }
  return null;
};
// SUMWOLF-221: строки исхода по игрокам. reportValue скрытых строк не видит —
// общие строки отчёта читаются с учётом hidden (в коопе «Класс»/«Убито» скрыты).
const squadOutcomeRows = () =>
  all((el) => el.classList.contains('sw-squad-row')).filter((row) => inVisibleScreen(row));
const outcomeRowOf = (label) =>
  all((el) => el.classList.contains('sw-report-row'))
    .filter((row) => inVisibleScreen(row) && !row.classList.contains('sw-squad-row'))
    .find((row) => row.children[0]?.textContent.trim() === label);
const outcomeValueOf = (label) => {
  const row = outcomeRowOf(label);
  return row === undefined || row.hidden ? null : row.children[row.children.length - 1].textContent.trim();
};
/** Значение строки «Причина» ВИДИМОГО экрана смерти (SUMWOLF-320). */
const deathCauseValue = () =>
  all((el) => el.classList.contains('sw-death-cause-value'))
    .filter(inVisibleScreen)[0]?.textContent.trim() ?? null;
/** Строка внутри поддерева (фикстурные экраны L2 не в документе). */
const inTree = (root, element) => {
  for (let n = element; n !== null && n !== undefined; n = n._parent) if (n === root) return true;
  return false;
};
const treeRows = (root) =>
  all((el) => el.classList.contains('sw-report-row')).filter((row) => inTree(root, row));
const treeRowOf = (root, label) =>
  treeRows(root).find((row) => !row.classList.contains('sw-squad-row') && row.children[0]?.textContent.trim() === label);
/** «ММ:СС» — та же формула, что у экранов исхода (elapsedMs + formatElapsed). */
const elapsedText = (index) => {
  const s = snap(index);
  const total = Math.max(0, Math.floor((s.timerTotalMs - s.timerRemainMs) / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

console.log('\n== S. Сборка: меню до Рейда, без Sim ==');
check('S1 canvas#game обёрнут экранной машиной (.sumwolf-frame-wrap)', canvas.parentElement.classList.contains('sumwolf-frame-wrap'));
eq('S2 старт — главное меню, оверлей видим', state(), 'sw-screen sw-menu');
// Экраны — DOM-оверлеи (DESIGN §4.1): игрок видит их, только когда они в документе.
check(
  'S2b экраны ПРИКРЕПЛЕНЫ к оверлею (иначе игрок видит пустой чёрный кадр)',
  screenEls().length > 0 && screenEls().every(attached),
  `${screenEls().filter(attached).length} из ${screenEls().length} в документе`,
);
eq('S3 Sim не создан, пока игрок в меню', log.raids.length, 0);
step(30);
eq('S4 без Рейда цикл не рисует: 30 кадров → putImageData', canvas.puts, 0);

// ============================================================================
// SUMWOLF-134. Навигация меню ↑/↓ и W/S (§4.4): стрелки и буквы ходят по
// пунктам без мыши, Tab остаётся нативным (канон §4.4 — нативный порядок
// фокуса), заблокированный «призрак» §4.7 пропускается. В мини-DOM
// fullscreen API нет — «Во весь экран» disabled, это и есть «призрак».
// W/S проверяется по event.code (KeyW/KeyS) — физическая клавиша, как в Рейде.
// ============================================================================
console.log('\n== SN. Навигация меню: ↑/↓ и W/S, «призрак» пропускается (SUMWOLF-134) ==');
{
  const focusedLabel = () => document.activeElement?.textContent?.trim() ?? null;
  const tap = (code) => {
    keydown(document.activeElement, code);
    keyup(document.activeElement, code);
  };
  eq('SN1 фокус при входе в меню — «Одиночная игра»', focusedLabel(), 'Одиночная игра');
  tap('ArrowDown');
  eq('SN2 ↓ → «Сетевой Рейд»', focusedLabel(), 'Сетевой Рейд');
  tap('KeyS');
  eq('SN3 S → «Об игре»', focusedLabel(), 'Об игре');
  tap('KeyW');
  eq('SN4 W → «Сетевой Рейд»', focusedLabel(), 'Сетевой Рейд');
  tap('ArrowUp');
  eq('SN5 ↑ → «Одиночная игра»', focusedLabel(), 'Одиночная игра');
  tap('ArrowUp');
  eq('SN6 край списка сверху: пункт не меняется', focusedLabel(), 'Одиночная игра');
  for (let i = 0; i < 4; i++) tap('ArrowDown');
  eq('SN7 ↓ до конца: «призрак» «Во весь экран» пропущен — упёрлись в «Звук: вкл»', focusedLabel(), 'Звук: вкл');
  tap('KeyS');
  eq('SN8 край списка снизу: пункт не меняется', focusedLabel(), 'Звук: вкл');
  tap('KeyW');
  eq('SN9 W → «Об игре»', focusedLabel(), 'Об игре');
}

// ============================================================================
// SUMWOLF-160 (волна 5). Меню получило третий пункт — «Сетевой Рейд» (сетевое
// лобби — каркас до SUMWOLF-246). Выбор режима не ломает локальный путь: из
// сетевого лобби есть «Назад» и Esc, после них меню ведёт в прежнее лобби, а
// сеть без действия игрока не поднимается (ни сокета, ни сессии).
// ============================================================================
console.log('\n== N0. Сетевой Рейд: выбор режима не ломает локальный путь (SUMWOLF-160) ==');
const netEntry = button('Сетевой Рейд');
check('N0a в меню пункт «Сетевой Рейд» доступен', netEntry !== undefined && !netEntry.disabled);
// Ленивый чанк лобби — ПО ВХОДУ (SUMWOLF-331, ADR-0009 п. Е.14): стартовое
// окно его не запрашивает. Свидетель того, что стартовый прогрев вообще
// работал, — «Сложность»: экран остался в прогреве (idle → таймер простоя
// мини-DOM, импорт чанка — I/O), ждём его сборки оборотами. Затем: строк
// пресетов 4, а содержимого лобби в DOM нет — его собирает только показ
// экрана (N0b → settle). Клик по пункту меню — тот же show('netlobby'), что и
// showNetLobby() точки сборки.
{
  const diffRowCount = () => all((el) => el.classList.contains('sw-diff-row')).length;
  const lobbyRootCount = () => all((el) => el.classList.contains('sw-netlobby-view')).length;
  for (let i = 0; i < 20 && diffRowCount() < 4; i++) await settle();
  check(
    'N0a1 стартовое окно не грузит чанк лобби: «Сложность» прогрета (4 строки пресетов), экрана лобби в DOM нет',
    diffRowCount() === 4 && lobbyRootCount() === 0,
    `строк пресетов ${diffRowCount()}, корней лобби ${lobbyRootCount()}`,
  );
}
// Двойной клик по пункту меню (SUMWOLF-331): показ до сборки дважды зовёт
// загрузчик — once-гвардия обязана дать один промис и один экран (N0a2).
netEntry.click();
netEntry.click();
eq('N0b «Сетевой Рейд» → сетевое лобби', state(), 'sw-screen sw-netlobby');
// Окно загрузки: чанк грузит первый показ (SUMWOLF-331, ADR-0009 п. Е.14);
// пока идёт импорт, игрок видит оболочку со строкой ожидания (§5 — текст,
// без спиннера). Содержимого экрана в этот момент в DOM нет.
check(
  'N0b1 пока чанк грузится — оболочка со строкой ожидания, содержимого лобби нет',
  uiText().includes('Сборка лобби…') && all((el) => el.classList.contains('sw-netlobby-view')).length === 0,
  `текст ${JSON.stringify(uiText().slice(0, 60))}, корней лобби ${all((el) => el.classList.contains('sw-netlobby-view')).length}`,
);
// Содержимое экрана собирает динамический импорт (ADR-0009 п. Е.7–Е.11) —
// макрозадача; дренаж settle закрывает её (как async-старт).
await settle();
check(
  'N0a2 первый показ загрузил чанк: экран лобби собран в оболочке (корень sw-netlobby-view один — двойной клик не собрал второй)',
  all((el) => el.classList.contains('sw-netlobby-view')).length === 1,
  `корней лобби ${all((el) => el.classList.contains('sw-netlobby-view')).length}`,
);
const netlobbyEl = screenEls().find((el) => el.classList.contains('sw-netlobby'));
check('N0c сетевое лобби прикреплено к оверлею (как остальные экраны)', netlobbyEl !== undefined && attached(netlobbyEl));
const relayField = all((el) => el.tagName === 'INPUT' && el.getAttribute('aria-label') === 'Адрес релея')[0];
eq('N0d поле «Адрес релея» — дефолт relay-url по странице (http://localhost:5173/ → релей ЛВС)', relayField?.value, 'ws://localhost:8099/relay');
check(
  'N0e до подключения «Создать комнату»/«Войти по коду» доступны, «Начать Рейд» (хост) заблокирован',
  screenButton('Создать комнату') !== undefined && !screenButton('Создать комнату').disabled &&
    screenButton('Войти по коду') !== undefined && !screenButton('Войти по коду').disabled &&
    screenButton('Начать Рейд') !== undefined && screenButton('Начать Рейд').disabled === true,
  `«Начать Рейд» disabled=${screenButton('Начать Рейд')?.disabled}`,
);
eq('N0f в сетевом лобби Sim нет и кадр не рисуется', `${log.raids.length}/${canvas.puts}`, '0/0');
screenButton('Назад').click();
eq('N0g «Назад» → меню', state(), 'sw-screen sw-menu');
button('Сетевой Рейд').click();
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('N0h Esc в сетевом лобби → меню', state(), 'sw-screen sw-menu');
// Третий показ (SUMWOLF-331): чанк в кэше модулей, экран пересобран не был —
// тот же корень, что собрал первый показ.
eq('N0i повторные показы не пересобирают экран (once-гвардия): корень лобби по-прежнему один', all((el) => el.classList.contains('sw-netlobby-view')).length, 1);

console.log('\n== N. Экранная машина: меню → выбор Рейда → выбор класса → брифинг (SUMWOLF-257 §4.4; ADR-0009 п. Е) ==');
// Порядок пунктов фиксирован каноном: «Одиночная игра», «Сетевой Рейд», «Об игре».
{
  const menuItems = all((el) => el.classList.contains('sw-menu-items'))[0];
  const labels = (menuItems?.children ?? []).map((el) => el.textContent.trim());
  eq(
    'N1 порядок пунктов меню: Одиночная игра → Сетевой Рейд → Об игре',
    labels.slice(0, 3).join(' | '),
    'Одиночная игра | Сетевой Рейд | Об игре',
  );
  // «Начать Рейд» остаётся только кнопкой хоста сетевого лобби (скрытый экран
  // в DOM не считается) — пункта меню с таким именем больше нет.
  check(
    'N1b пункта «Начать Рейд» в меню больше нет (заменён «Одиночной игрой»)',
    screenButton('Начать Рейд') === undefined,
    screenButton('Начать Рейд') === undefined ? 'на видимом экране меню кнопки нет' : 'кнопка видима',
  );
}
const startButton = button('Одиночная игра');
check('N1c в меню пункт «Одиночная игра» доступен', startButton !== undefined && !startButton.disabled);
startButton.click();
eq('N2 «Одиночная игра» → выбор Рейда (ADR-0009 п. Е.1, SUMWOLF-272)', state(), 'sw-screen sw-raids');
// Фокус при входе — выбранная строка списка (ADR-0009 п. Е.2): Enter подтверждает
// Рейд и ведёт к выбору класса — маршрут menu → raidSelect → classSelect.
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('N2b Enter подтвердил Рейд → выбор класса (§4.5), без лобби Отряда', state(), 'sw-screen sw-class');
// Клавиша вне Рейда — как реальное нажатие: цель Node (body), bubbles до
// window (SUMWOLF-92: синтетический keydown на window даёт target = window —
// не Node, capture-гард экранов в браузере падает с TypeError).
document.body.dispatchEvent(key('keydown', 'KeyW'));
eq('N3 вентиль закрыт вне Рейда: транспорт не получал команд', log.commands.length, 0);
// Регрессия SUMWOLF-92: keydown прилетает и с target = window — синтетический
// dispatchEvent прямо на window (фокус мимо DOM, пробники). target — не Node,
// и capture-гард экранов обязан отсечь его по nodeType ДО contains: мини-DOM
// повторяет контракт Node.contains (TypeError на не-Node), так что потеря
// гарда роняет смоук тем же TypeError-ом, что и браузер.
const windowTargetErrors = [];
const beforeWindowKey = log.commands.length;
const windowKey = key('keydown', 'KeyW');
try {
  window.dispatchEvent(windowKey);
} catch (error) {
  windowTargetErrors.push(error); // в браузере такое ушло бы в консоль как TypeError
}
check(
  'N3b keydown с target = window: capture-гард экранов без TypeError (SUMWOLF-92)',
  windowTargetErrors.length === 0,
  windowTargetErrors.length === 0 ? '0 TypeError за блок' : windowTargetErrors.map(String).join(' | '),
);
check(
  'N3c GAME_KEYS глушится на window-цели: preventDefault, транспорт молчит',
  windowKey.defaultPrevented === true && log.commands.length === beforeWindowKey,
  `defaultPrevented=${windowKey.defaultPrevented}, команд +${log.commands.length - beforeWindowKey}`,
);
keydown(document.activeElement, 'ArrowDown');
const cards = all((el) => el.classList.contains('sw-card'));
eq('N4 ↑/↓ рейла: выбрана вторая карточка (aria-selected)', cards[1]?.getAttribute('aria-selected'), 'true');
check('N5 выбранная карточка — Штурмовик', cards[1]?.getAttribute('aria-label')?.startsWith('Штурмовик МИСП') === true);
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
// Сингл-путь (SUMWOLF-257): Enter подтверждает класс СРАЗУ — экрана между
// выбором класса и брифингом нет, строк мест (локальное лобби) не существует.
// Скрытое сетевое лобби свои строки мест не считает (inVisibleScreen).
eq(
  'N6 строк мест на видимом экране выбора класса нет (лобби выведено из UI)',
  all((el) => el.classList.contains('sw-seat')).filter(inVisibleScreen).length,
  0,
);
// Сингл-путь (SUMWOLF-301, РВ-3): Enter подтверждает класс → экран «Сложность»
// — отдельный шаг между классом и брифингом (дизайн 260 §3.6). Строк мест
// (локальное лобби) не существует; скрытое сетевое лобби свои строки мест не
// считает (inVisibleScreen).
eq(
  'N6 строк мест на видимом экране выбора класса нет (лобби выведено из UI)',
  all((el) => el.classList.contains('sw-seat')).filter(inVisibleScreen).length,
  0,
);
eq('N7 Enter подтвердил класс → экран «Сложность» (SUMWOLF-301, РВ-3)', state(), 'sw-screen sw-difficulty');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('N7b Enter подтвердил пресет → брифинг', state(), 'sw-screen sw-briefing');
check('N8 брифинг показывает класс места 0', uiText().includes('Штурмовик МИСП'));
const enterButton = button('Вход в пузырь');
check('N9 «Вход в пузырь» разблокирован (setRaidAvailable)', enterButton !== undefined && !enterButton.disabled);
// Esc — назад по сингл-маршруту (§4.6 «Esc — то же» для «К выбору», §4.4 «Esc —
// назад» в меню; ADR-0009 п. Е.1, SUMWOLF-301): брифинг → «Сложность» →
// выбор класса → выбор Рейда → меню.
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('N10 Esc из брифинга → экран «Сложность» (цепочка SUMWOLF-301)', state(), 'sw-screen sw-difficulty');
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('N10b Esc из «Сложности» → выбор класса (РВ-3)', state(), 'sw-screen sw-class');
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('N11 Esc из выбора класса → выбор Рейда (ADR-0009 п. Е.1)', state(), 'sw-screen sw-raids');
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('N11b Esc из выбора Рейда → меню (§4.4)', state(), 'sw-screen sw-menu');
button('Одиночная игра').click();
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('N12 меню → выбор Рейда → выбор класса (путь снова открыт, выбор сохранён)', state(), 'sw-screen sw-class');

// ============================================================================
// SUMWOLF-301. Экран «Сложность» (дизайн 260 §3.6, РВ-3): отдельный шаг
// сингл-маршрута classSelect → difficulty → briefing. Список — четыре пресета
// DIFFICULTY (data/stats.ts) строками-именами ui; выбор живёт в screens и
// переживает страницу в localStorage («мусор → дефолт» — readStorage). Мини-DOM
// localStorage не создаёт, поэтому до загрузки main сюда подставлен fake с
// мусором 'deap': маунт обязан открыть «Сложность» на ДЕФОЛТЕ «Глубина».
// Секция оставляет брифинг видимым — секция R стартует с ним.
// ============================================================================
console.log('\n== SD. Экран «Сложность»: пресеты, Esc-цепочка, сохранение (SUMWOLF-301) ==');
{
  const diffRows = () => all((el) => el.classList.contains('sw-diff-row'));
  const selectedRow = () => diffRows().find((el) => el.getAttribute('aria-selected') === 'true');
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('SD1 подтвердил класс → экран «Сложность» (РВ-3)', state(), 'sw-screen sw-difficulty');
  eq('SD2 четыре строки-пресета (DIFFICULTY_ORDER)', diffRows().length, 4);
  check(
    'SD3 сохранение «deap» — мусор → дефолт «Глубина» выбрана, фокус на ней',
    selectedRow()?.getAttribute('aria-label')?.startsWith('Глубина.') === true,
    selectedRow()?.getAttribute('aria-label') ?? '<нет>',
  );
  check(
    'SD4 строки читают данные DIFFICULTY словами: Таймер М:СС, градации урона и Деградации',
    uiText().includes('Таймер 14:00') && uiText().includes('Урон врагов ниже') && uiText().includes('Деградация позже'),
    uiText().slice(0, 200),
  );
  check(
    'SD5 панель деталей: заголовок «Сложность Рейда», счётчик «4 пресета», канон-фраза',
    uiText().includes('Сложность Рейда') && uiText().includes('4 пресета') && uiText().includes('Обычная операция'),
    uiText().slice(0, 200),
  );
  document.body.dispatchEvent(key('keydown', 'Escape'));
  document.body.dispatchEvent(key('keyup', 'Escape'));
  eq('SD6 Esc из «Сложности» → выбор класса (РВ-3)', state(), 'sw-screen sw-class');
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('SD7 класс подтверждён → «Сложность» снова', state(), 'sw-screen sw-difficulty');
  keydown(document.activeElement, 'ArrowDown');
  keyup(document.activeElement, 'ArrowDown');
  check(
    'SD8 ↓ → «Глубокая Пелена» выбрана (roving tabindex), выбор ушёл в localStorage',
    selectedRow()?.getAttribute('aria-label')?.startsWith('Глубокая Пелена.') === true &&
      storage.getItem('sumwolf:raid:difficulty') === 'deep',
    `aria: ${selectedRow()?.getAttribute('aria-label') ?? '<нет>'}, storage: ${storage.getItem('sumwolf:raid:difficulty')}`,
  );
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('SD9 Enter подтвердил пресет → брифинг', state(), 'sw-screen sw-briefing');
  check(
    'SD9b брифинг показывает Таймер пресета «Глубокая Пелена» — 11:00 (СЛ-3, DIFFICULTY.raidSeconds)',
    uiText().includes('Таймер необратимости') && uiText().includes('11:00'),
    uiText().slice(0, 200),
  );
  document.body.dispatchEvent(key('keydown', 'Escape'));
  document.body.dispatchEvent(key('keyup', 'Escape'));
  eq('SD10 Esc из брифинга → «Сложность» (обновлённая цепочка)', state(), 'sw-screen sw-difficulty');
  check('SD11 выбор пережил Esc: «Глубокая Пелена» осталась выбранной', selectedRow()?.getAttribute('aria-label')?.startsWith('Глубокая Пелена.') === true, selectedRow()?.getAttribute('aria-label') ?? '<нет>');
  // Дефолт обратно: дальнейшие секции (R/O — Таймер 12:00, fail@43200) играют
  // «Глубину» — инвариант «Глубина = 1:1» (stats.ts §2А).
  keydown(document.activeElement, 'ArrowUp');
  keyup(document.activeElement, 'ArrowUp');
  check('SD12 ↑ → дефолт «Глубина» возвращён', selectedRow()?.getAttribute('aria-label')?.startsWith('Глубина.') === true, selectedRow()?.getAttribute('aria-label') ?? '<нет>');
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('SD13 Enter → брифинг (секция R стартует отсюда)', state(), 'sw-screen sw-briefing');
}

console.log('\n== R. Старт Рейда: «Вход в пузырь» ==');
enterButton.click();
await settle(); // старт асинхронный (ADR-0009 п. В.3): Sim возникает после await фабрики карты
const raid0 = log.raids[0];
eq('R1 создан ровно один Sim', log.raids.length, 1);
eq('R2 сид Рейда — константа точки сборки', raid0?.seed, 20261126);
check('R3 карта — createRaidMap()', raid0?.mapIsRaidMap === true);
eq('R4 класс входит в Sim при создании', raid0?.classId, 'assault');
check('R5 транспорт ровно один, его цель — созданный Sim', log.sinks.length === 1 && log.sinks[0]?.target === raid0?.sim);
eq('R6 экранная машина перешла в game (оверлей скрыт)', state(), 'game');
eq('R6b сингл-путь «Одиночная игра»: состав — только место 0 (args[3] пуст)', JSON.stringify(raid0?.squad), '[]');
eq('R6c сложность входит в Sim при создании: выбранная на «Сложности» (SD12 — дефолт depth)', raid0?.args?.[4], 'depth');
const spawn0 = pose(0);
const tick0 = snap(0).tick;
step(60);
eq('R7 60 кадров по 1/60 с → тики (fixed 60 Гц)', snap(0).tick - tick0, expectedTicks(60, TICK_MS));
eq('R8 один putImageData на кадр', canvas.puts, 60);
eq('R9 класс оперативника в снапшоте', lead(0).classId, 'assault');
eq('R9b Отряд из одного (HUD-ряд скрыт, §4.12)', snap(0).players.length, 1);
eq('R10 максимум здоровья — класса Штурмовик [К]', lead(0).maxHp, CLASSES.assault.maxHp);
check('R11 Арсенал Штурмовика: «Марсельеза» в слоте 4', lead(0).weapons.some((w) => w.weaponId === 'marseleza' && w.slot === 4));
check('R12 зажатая в меню клавиша не перетекла в Рейд (W держали с N3)', samePose(0, spawn0), showPose(spawn0) + ' → ' + showPose(pose(0)));
check('R13 HUD рисуется: статусбар (строки 160–199) залит', litPixels(160, 200) >= 320 * 40 * 0.9, `${litPixels(160, 200)} из ${320 * 40} px`);
document.body.dispatchEvent(key('keyup', 'KeyW'));

// ============================================================================
// SUMWOLF-269. Точка сборки больше не держит свой реестр карт: id Рейда →
// фабрика — из данных (src/sim/data/raids.ts, RAID_MAPS). «Одиночная игра»
// берёт карту тем же реестром по выбранному на raidSelect id (умолчание
// RAID1_ID — маршрут сингла (R3, секция D) побайтно прежний); R1 «Краковский
// пузырь» в реестре доступна (id krakow-bubble), экран выбора Рейда — Ф2
// SUMWOLF-272 (ADR-0009 п. Е).
// ============================================================================
console.log('\n== RG. Реестр Рейдов: точка сборки берёт карты из данных (SUMWOLF-160/269; ADR-0009 — фабрики ленивые) ==');
{
  const { RAID_MAPS, RAID1_ID, KRAKOW_RAID_ID, RAID3_ID, RAID4_ID, RAID8_ID, RAID9_ID, RAID_META, preloadRaids } = await load('raids');
  const { createKrakowRaidMap } = await load('krakowmap');
  const { createHighlandRaidMap } = await load('highlandmap');
  const { createUralRaidMap } = await load('uralmap');
  const mainSrc = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');
  check(
    'RG1 main.ts без своего реестра: карты из src/sim/data/raids.ts (RAID_MAPS + прогрев preloadRaids, ADR-0009 п. В/Г); ни const RAIDS/RAID_ID, ни прямого createRaidMap() в точке сборки нет',
    /import \{[^}]*\bRAID_MAPS\b[^}]*\} from '\.\/sim\/data\/raids'/.test(mainSrc) && /\bpreloadRaids\(/.test(mainSrc) && !/\bconst RAIDS?\b/.test(mainSrc) && !/createRaidMap\(/.test(mainSrc),
    `import: ${/import \{[^}]*\bRAID_MAPS\b[^}]*\} from '\.\/sim\/data\/raids'/.test(mainSrc)}, прогрев: ${/\bpreloadRaids\(/.test(mainSrc)}`,
  );
  eq('RG2 RAID1_ID — тот же id, что хост называет в start и что берёт «Одиночная игра»', RAID1_ID, 'sumwolf-raid-1');
  eq('RG3 KRAKOW_RAID_ID — R1 «Краковский пузырь»', KRAKOW_RAID_ID, 'krakow-bubble');
  // SUMWOLF-342: реестр вырос до 4 записей — новые id пинятся литерально так же,
  // как RG2/RG3 пинят прежние (id Рейда — то, что хост называет в start).
  eq('RG3a RAID3_ID — R3 «Горная стоянка Северных горцев» (SUMWOLF-342)', RAID3_ID, 'sumwolf-raid-3');
  eq('RG3b RAID4_ID — R4 «Уральский бункер Скар’ло Дей» (SUMWOLF-342)', RAID4_ID, 'sumwolf-raid-4');
  // SUMWOLF-360: реестр вырос до 6 записей — R8/R9 пинятся литерально «в конец»
  // (контракт «новые в конец» — прежние факты не ослаблять).
  eq('RG3c RAID8_ID — R8 «Корабль Кровавых Корсаров» (SUMWOLF-360)', RAID8_ID, 'sumwolf-raid-8');
  eq('RG3d RAID9_ID — R9 «Подземелья Хиросимы» (SUMWOLF-360)', RAID9_ID, 'sumwolf-raid-9');
  // Фабрики ленивые (ADR-0009 п. А.2): RAID_MAPS[id] — () => Promise<RaidMapData>,
  // тождество функции больше не смысл — сверяются СОБРАННЫЕ данные с фабриками напрямую.
  check('RG4 RAID_MAPS[RAID1_ID] — ленивая фабрика (динамический import), собранные данные — те же, что createRaidMap(): карта «Одиночной игры» побайтно прежняя (R3)',
    typeof RAID_MAPS[RAID1_ID] === 'function' && RAID_MAPS[RAID1_ID]() instanceof Promise &&
    JSON.stringify(await RAID_MAPS[RAID1_ID]()) === JSON.stringify(createRaidMap()));
  check('RG5 RAID_MAPS[KRAKOW_RAID_ID] — ленивая фабрика, собранные данные — те же, что createKrakowRaidMap', JSON.stringify(await RAID_MAPS[KRAKOW_RAID_ID]()) === JSON.stringify(createKrakowRaidMap()));
  // SUMWOLF-342: тот же пин тождества фабрики для добавившихся записей реестра.
  check('RG5a RAID_MAPS[RAID3_ID] — ленивая фабрика, собранные данные — те же, что createHighlandRaidMap (SUMWOLF-342)', JSON.stringify(await RAID_MAPS[RAID3_ID]()) === JSON.stringify(createHighlandRaidMap()));
  check('RG5b RAID_MAPS[RAID4_ID] — ленивая фабрика, собранные данные — те же, что createUralRaidMap (SUMWOLF-342)', JSON.stringify(await RAID_MAPS[RAID4_ID]()) === JSON.stringify(createUralRaidMap()));
  // Обе карты реестра собираются: фабрика = validateRaidData (внутри — compileHeightSectors и
  // compileFireSectors); ошибки данных роняют сборку, а не играют молча.
  const built = [];
  for (const id of Object.keys(RAID_MAPS)) {
    const data = await RAID_MAPS[id]();
    const cells = data.map.cells;
    let free = 0;
    for (let i = 0; i < cells.length; i++) if (cells[i] === 0) free++;
    let fire = 0;
    if (data.map.fire) for (let i = 0; i < data.map.fire.length; i++) if (data.map.fire[i] === 1) fire++;
    const flat = data.map.floorH.every((v, i) => v === 0 && data.map.ceilH[i] === 16);
    built.push({
      id, w: data.map.width, h: data.map.height, free, fire, flat,
      letters: data.map.zones.map((region) => region.zone).join(''),
      heights: data.heightSectors.length,
      ramps: data.map.ramps?.length ?? 0,
      fireSectors: data.fireSectors?.length ?? 0,
    });
  }
  const r1 = built.find((b) => b.id === RAID1_ID);
  const k1 = built.find((b) => b.id === KRAKOW_RAID_ID);
  // SUMWOLF-343 (хвост ревью 342): факты высотных карт R3/R4 пинятся так же.
  // R3: 952 свободных — 957 у скелета рига минус 5 стен «ставки» с севера
  // (ревью Ф4-2, единственная дверь (18,14)); 19 секторов = 13 плоских + 6 рамп.
  // R4: 698 свободных — 714 у скелета минус 16 стен уступа SUMWOLF-349
  // (кромка U1/U2, ряд y=23); 23 сектора = 21 плоский + 2 рампы.
  const h3 = built.find((b) => b.id === RAID3_ID);
  const u4 = built.find((b) => b.id === RAID4_ID);
  check(
    'RG6 все карты реестра (6, SUMWOLF-342/360) собираются и проходят валидацию; факты прежних карт пинятся как были: raid-1 32×32 плоская, 622 свободных, зоны A/B/C, без секторов, рамп и огня; R1 40×40, 960 свободных, 25 секторов высот (24 + плечо галереи (20,7), SUMWOLF-313-Ф) и 4 рампы (Ступень 3, пересчёт SUMWOLF-313; рампы SUMWOLF-314-Ф2), 8 очагов / 19 клеток огня, зоны D/E/F; R3 36×40, 952 свободных (скелет 957 — стены «ставки» ревью Ф4-2), 19 секторов и 6 рамп, зоны A/B/C; R4 32×36, 698 свободных (скелет 714 — уступ SUMWOLF-349), 23 сектора и 2 рампы, зоны A/B/C; R8/R9 добавлены «в конец» (SUMWOLF-360) — их числа пинит BALANCE 364, здесь только сборка и валидация',
    built.length === 6 &&
      JSON.stringify(Object.keys(RAID_MAPS)) === JSON.stringify([RAID1_ID, KRAKOW_RAID_ID, RAID3_ID, RAID4_ID, RAID8_ID, RAID9_ID]) &&
      r1.w === 32 && r1.h === 32 && r1.flat && r1.letters === 'ABC' && r1.heights === 0 && r1.ramps === 0 && r1.fireSectors === 0 && r1.fire === 0 && r1.free === 622 &&
      k1.w === 40 && k1.h === 40 && k1.free === 960 && k1.heights === 25 && k1.ramps === 4 && k1.fireSectors === 8 && k1.fire === 19 && k1.letters === 'DEF' &&
      h3.w === 36 && h3.h === 40 && h3.free === 952 && h3.heights === 19 && h3.ramps === 6 && h3.letters === 'ABC' && !h3.flat &&
      u4.w === 32 && u4.h === 36 && u4.free === 698 && u4.heights === 23 && u4.ramps === 2 && u4.letters === 'ABC' && !u4.flat,
    built.map((b) => `${b.id}: ${b.w}×${b.h}, свободных ${b.free}, зоны ${b.letters}, секторов ${b.heights}, рамп ${b.ramps}, огонь ${b.fireSectors}/${b.fire}, плоская ${b.flat}`).join(' | '),
  );
  check('RG7 прогрев и метаданные (ADR-0009 п. А.3/Г): preloadRaids() — Promise без отказа; RAID_META — синхронный список без фабрик по возрастанию order (SUMWOLF-342: записи R3/R4 — order 3/4; SUMWOLF-360: записи R8/R9 — order 5/6 «в конец»)',
    typeof preloadRaids === 'function' && await preloadRaids() === undefined &&
    JSON.stringify(RAID_META.map((m) => [m.id, m.order])) === JSON.stringify([[RAID1_ID, 1], [KRAKOW_RAID_ID, 2], [RAID3_ID, 3], [RAID4_ID, 4], [RAID8_ID, 5], [RAID9_ID, 6]]) &&
    RAID_META.every((m) => typeof m.name === 'string' && typeof m.brief === 'string'),
    JSON.stringify(RAID_META.map((m) => m.id)));
}

console.log('\n== I. Ввод: клавиатура и мышь идут через вентиль ==');
const moves = () => commands().filter((c) => c.kind === 'move');
const turn0 = () => commands().filter((c) => c.kind === 'turn');
let mark = log.commands.length;
keydown(document.body, 'KeyW');
check('I1 W → в транспорт ушло move 1 + strafe 0 + turn 0 (SUMWOLF-312: уровень стрейфа в каждом сообщении намерений)', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 1 }, { kind: 'strafe', dir: 0 }, { kind: 'turn', dir: 0 }]), commands().slice(mark).map(brief).join(' '));
const beforeMove = pose(0);
step(30);
check('I2 оперативник сдвинулся', !samePose(0, beforeMove), `${showPose(beforeMove)} → ${showPose(pose(0))}`);
mark = log.commands.length;
keyup(document.body, 'KeyW');
check('I3 отпускание W → move 0 + strafe 0 + turn 0', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: 0 }, { kind: 'turn', dir: 0 }]));
step(10);
const stopped = pose(0);
step(30);
check('I4 после отпускания оперативник стоит', samePose(0, stopped));

// ============================================================================
// SUMWOLF-312. Стрейф: A/D — движение в стороны (StrafeCmd, уровень),
// стрелки ←/→ — поворот (Doom-традиция, TurnCmd). Поворот клавишами A/D
// убран решением владельца: с ним справляется мышь. Геометрия шага — сим
// (player.ts): в стороны — перпендикуляр взгляда (−sin, cos), диагональ
// W+A нормализована (1/√2) — по диагонали не быстрее. Замеры — ОДИН тик
// (step(1), 3 кл/с [К] → 0,05 кл): карман Точки входа 5×3 (x9..13, y2..4)
// свободен, стеной задеть нельзя.
// ============================================================================
console.log('\n== IA. Движение в стороны: A/D — стрейф, ←/→ — поворот (SUMWOLF-312) ==');
mark = log.commands.length;
keydown(document.body, 'KeyA');
check('IA1 A → move 0 + strafe −1 + turn 0 (влево — уровень)', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: -1 }, { kind: 'turn', dir: 0 }]), commands().slice(mark).map(brief).join(' '));
const sideBefore = pose(0);
step(1);
const sideAfter = pose(0);
const a0 = sideBefore.angle;
const sideDx = sideAfter.x - sideBefore.x;
const sideDy = sideAfter.y - sideBefore.y;
const sideLen = Math.hypot(sideDx, sideDy);
// Проекция шага на взгляд: перпендикуляр даёт ноль с точностью плавающей
// точки (ошибка cos/sin ~1e-16 на длину шага).
check(
  'IA2 шаг в стороны перпендикулярен взгляду: |шаг| > 0, сдвиг вдоль взгляда ~0',
  sideLen > 0.01 && Math.abs(sideDx * Math.cos(a0) + sideDy * Math.sin(a0)) <= sideLen * 1e-6,
  `шаг ${sideLen.toFixed(4)} кл за тик, проекция на взгляд ${Math.abs(sideDx * Math.cos(a0) + sideDy * Math.sin(a0)).toExponential(2)}`,
);
keyup(document.body, 'KeyA');
check('IA3 отпускание A → strafe 0 в том же сообщении намерений', JSON.stringify(commands().slice(mark + 3)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: 0 }, { kind: 'turn', dir: 0 }]));
step(10);
const stoppedSide = pose(0);
step(30);
check('IA4 после отпускания A оперативник стоит', samePose(0, stoppedSide));

mark = log.commands.length;
keydown(document.body, 'KeyD');
check('IA5 D → move 0 + strafe 1 + turn 0 (вправо — уровень)', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: 1 }, { kind: 'turn', dir: 0 }]));
keyup(document.body, 'KeyD');
mark = log.commands.length;
keydown(document.body, 'ArrowRight');
check('IA6 → (стрелка) осталась поворотом: move 0 + strafe 0 + turn 1', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: 0 }, { kind: 'turn', dir: 1 }]));
const angleBeforeArrow = pose(0).angle;
step(2);
check('IA7 сим повернул оперативника стрелкой', pose(0).angle !== angleBeforeArrow, `${angleBeforeArrow.toFixed(4)} → ${pose(0).angle.toFixed(4)}`);
keyup(document.body, 'ArrowRight');
step(1);

mark = log.commands.length;
// Диагональ: W+A — сумма ортогональных единичных векторов × 1/√2. Длины
// шага за тик по прямой и по диагонали равны с точностью плавающей точки
// (без нормализации было бы √2 ≈ +41%).
keydown(document.body, 'KeyW');
step(1);
const diagStraight = pose(0);
step(1);
const diagStraight2 = pose(0);
const straightLen = Math.hypot(diagStraight2.x - diagStraight.x, diagStraight2.y - diagStraight.y);
keydown(document.body, 'KeyA');
step(1);
const diagBoth = pose(0);
step(1);
const diagBoth2 = pose(0);
const diagLen = Math.hypot(diagBoth2.x - diagBoth.x, diagBoth2.y - diagBoth.y);
check(
  'IA8 диагональ W+A не быстрее прямой: |шаг(W+A)| = |шаг(W)| с точностью fp',
  Math.abs(diagLen - straightLen) <= straightLen * 1e-9,
  `прямая ${straightLen.toFixed(6)} кл/тик, диагональ ${diagLen.toFixed(6)} (отношение ${(diagLen / straightLen).toFixed(9)})`,
);
keyup(document.body, 'KeyA');
keyup(document.body, 'KeyW');
step(10);
const stoppedDiag = pose(0);
step(30);
check('IA9 после диагонали оперативник стоит', samePose(0, stoppedDiag));

const shots = (fromTick) => snap(0).events.filter((e) => e.kind === 'playerShot' && e.tick > fromTick);
let tickA = snap(0).tick;
mark = log.commands.length;
keydown(document.body, 'KeyF');
eq('I5 F (keydown) → курок зажат: trigger held=true', brief(commands()[mark]), '{"kind":"trigger","held":true}');
step(3);
check('I6 trigger → выстрел: событие playerShot «Судьёй»', shots(tickA).length >= 1 && shots(tickA).every((e) => e.weaponId === 'judge'), `${shots(tickA).length} выстрел(ов)`);
keyup(document.body, 'KeyF');
eq('I7 F (keyup) → курок отпущен: trigger held=false', brief(commands()[log.commands.length - 1]), '{"kind":"trigger","held":false}');

const angleBefore = lead(0).angle;
mark = log.commands.length;
// clientY — у реального mousemove есть всегда (MouseEvent); мини-DOM событие
// подаёт оба, как браузер. Первое событие — baseline по обеим осям.
mouse('mousemove', { clientX: 100, clientY: 200 });
mouse('mousemove', { clientX: 140, clientY: 200 });
eq('I8 проводка мыши на 40 px → angleDelta 0.068 рад', brief(commands()[mark]), 'angleDelta 0.0680');
step(2);
check('I9 оперативник повернулся мышью', Math.abs(lead(0).angle - angleBefore - 0.068) < 1e-9, `${angleBefore.toFixed(4)} → ${lead(0).angle.toFixed(4)}`);
mark = log.commands.length;
mouse('mousedown', { button: 0 });
eq('I10 ЛКМ → курок зажат', brief(commands()[mark]), '{"kind":"trigger","held":true}');
mouse('mouseup', { button: 0 });
eq('I11 отпускание ЛКМ → курок отпущен', brief(commands()[log.commands.length - 1]), '{"kind":"trigger","held":false}');

mark = log.commands.length;
keydown(document.body, 'Digit4');
keyup(document.body, 'Digit4');
eq('I12 клавиша «4» → выбор слота 4 без пересчёта', brief(commands()[mark]), '{"kind":"select","slot":4}');
step(180);
eq('I13 в руках — ствол слота 4', lead(0).weaponId, 'marseleza');

// ============================================================================
// SUMWOLF-300 Ф4 (ADR-0010 §Ж). Каналы Наклона взгляда: клавиши-шаги (§Ж.2)
// и мышь по Y (§Ж.1). Термин — GLOSSARY «Наклон взгляда»; числа — блок [К]
// PITCH stats.ts (ПР-4 мышь 0,0017 slope/px, ПР-5 шаг 16 ед). Команды —
// PitchDeltaCmd/PitchSetCmd целыми единицами 1/256 (ADR-0010 §Б).
// ============================================================================
console.log('\n== IP. Наклон взгляда: клавиши-шаги и мышь по Y (SUMWOLF-300 Ф4) ==');
const pitchOf = () => lead(0).pitch;
mark = log.commands.length;
keydown(document.body, 'PageUp');
eq('IP1 PageUp → шаг вверх [К] +16 ед (PITCH.keyStepUnits)', brief(commands()[mark]), '{"kind":"pitchDelta","delta":16}');
keyup(document.body, 'PageUp');
keydown(document.body, 'PageDown');
eq('IP2 PageDown → шаг вниз [К] −16 ед', brief(commands()[mark + 1]), '{"kind":"pitchDelta","delta":-16}');
keyup(document.body, 'PageDown');
keydown(document.body, 'Home');
eq('IP3 Home → сброс в нейтраль: pitchSet 0', brief(commands()[mark + 2]), '{"kind":"pitchSet","pitch":0}');
keyup(document.body, 'Home');
const repeatMark = log.commands.length;
document.body.dispatchEvent(key('keydown', 'PageUp', { repeat: true }));
keyup(document.body, 'PageUp');
eq('IP4 автоповтор ОС (repeat=true) фронт не повторяет — правила команд', log.commands.length, repeatMark);
keydown(document.body, 'PageUp');
keyup(document.body, 'PageUp');
keydown(document.body, 'PageUp');
keyup(document.body, 'PageUp');
keydown(document.body, 'PageUp');
keyup(document.body, 'PageUp');
step(2);
eq('IP5 сим применил три шага: Наклон 3 × 16 = 48 ед (GLOSSARY «Наклон взгляда» — состояние оперативника)', pitchOf(), 48);
// Мышь по Y [К] ПР-4: целые единицы, остаток < 1 ждёт в аккумуляторе канала;
// дефолт Doom — мышь ВВЕРХ = наклон вверх. Здесь без захвата (мини-DOM):
// разница clientY с прошлым событием, как по X в I8. Потеря фокуса окна
// (blur → release) сбрасывает проводку и аккумулятор — с него и начинаем.
window.dispatchEvent(new FakeEvent('blur'));
mark = log.commands.length;
mouse('mousemove', { clientX: 140, clientY: 250 });
eq('IP6 после blur первое событие проводки по Y — baseline clientY, команды нет', commands().slice(mark).length, 0);
mouse('mousemove', { clientX: 140, clientY: 234 });
eq(`IP7 мышь вверх 16 px → pitchDelta 6 ед (16 × ${PITCH.mouseSlopePerPx} × ${PITCH.unitsPerSlope} = 6,9632 → целое)`, brief(commands()[mark]), '{"kind":"pitchDelta","delta":6}');
mouse('mousemove', { clientX: 140, clientY: 218 });
eq('IP8 остаток 0,9632 копился: второй ход 16 px → 7 ед (13,9264 всего → 13)', brief(commands()[mark + 1]), '{"kind":"pitchDelta","delta":7}');
step(2);
eq('IP9 сим применил проводку мыши: Наклон 48 + 13 = 61 ед', pitchOf(), 61);
keydown(document.body, 'Home');
keyup(document.body, 'Home');
step(2);
eq('IP10 Home → нейтраль в симе: Наклон 0 (автовозврата нет, только команда)', pitchOf(), 0);

console.log('\n== G. Вентиль: уход из Рейда с зажатой клавишей ==');
keydown(document.body, 'KeyW'); // держим движение…
keydown(document.body, 'Escape'); // …и уходим в паузу (SUMWOLF-7/8: Esc — пауза, не меню)
keyup(document.body, 'Escape');
eq('G1 Esc в Рейде → пауза', state(), 'sw-screen sw-pause');
step(1); // вентиль закрывается на первом же кадре вне 'game'
const neutralizeIndex = log.commands.findIndex(({ cmd }, i) => i > mark && cmd.kind === 'move' && cmd.dir === 0);
check(
  'G2 в транспорт ушла нейтрализация move 0 / strafe 0 / turn 0 / курок отпущен',
  JSON.stringify(commands().slice(neutralizeIndex, neutralizeIndex + 4)) === JSON.stringify(neutral),
  commands().slice(neutralizeIndex, neutralizeIndex + 4).map(brief).join(' '),
);
const frozenTick = snap(0).tick;
const frozenPuts = canvas.puts;
step(30);
check('G3 Рейд заморожен: тики и кадр стоят', snap(0).tick === frozenTick && canvas.puts === frozenPuts, `тик ${snap(0).tick}, putImageData ${canvas.puts}`);
mark = log.commands.length;
document.body.dispatchEvent(key('keydown', 'KeyD'));
step(5);
eq('G4 вентиль отсоединён: ввод из меню в транспорт не доходит', log.commands.length - mark, 0);

console.log('\n== C. «Продолжить» из паузы: Рейд тот же, ввод снова идёт ==');
const pausedPose = pose(0);
// В G4 клавишу D зажали как реальное нажатие (цель Node — body) — отпускаем тем же путём.
document.body.dispatchEvent(key('keyup', 'KeyD'));
const resumeButton = button('Продолжить');
check('C1 в паузе есть «Продолжить»', resumeButton !== undefined && !resumeButton.disabled);
resumeButton.click();
eq('C2 «Продолжить» → game; Sim и транспорт те же (не пересоздавались)', `${state()}/${log.raids.length}/${log.sinks.length}`, 'game/1/1');
step(60);
check('C3 Рейд снова идёт: тики пошли', snap(0).tick > frozenTick, `тик ${frozenTick} → ${snap(0).tick}`);
check('C4 W, зажатая до паузы, не движет после «Продолжить» (нейтрализация применена)', samePose(0, pausedPose), showPose(pausedPose) + ' → ' + showPose(pose(0)));
mark = log.commands.length;
keyup(document.body, 'KeyW');
eq('C5 ввод снова доходит до транспорта', JSON.stringify(commands().slice(mark)), JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'strafe', dir: 0 }, { kind: 'turn', dir: 0 }]));
const angleC = pose(0).angle;
keydown(document.body, 'ArrowRight');
step(30);
keyup(document.body, 'ArrowRight');
check('C6 оперативник поворачивается стрелкой после «Продолжить» (A/D — стрейф, SUMWOLF-312)', pose(0).angle !== angleC, `${angleC.toFixed(4)} → ${pose(0).angle.toFixed(4)}`);
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
eq('C7 Esc в Рейде → пауза', state(), 'sw-screen sw-pause');
step(1);
keydown(document.activeElement, 'Escape');
keyup(document.activeElement, 'Escape');
eq('C8 Esc в паузе → «Продолжить» → game', state(), 'game');
mark = log.commands.length;
keydown(document.body, 'KeyS');
step(5);
keyup(document.body, 'KeyS');
check('C9 ввод жив и после возврата по Esc', commands().slice(mark).some((c) => c.kind === 'move' && c.dir === -1), commands().slice(mark).map(brief).join(' '));
// Снова пауза с зажатой W: так P проверяет «зажатая клавиша не перетекает».
keydown(document.body, 'KeyW');
step(10);
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
step(1);
eq('C10 Esc в Рейде → пауза (второй раз)', state(), 'sw-screen sw-pause');

console.log('\n== P. Новый Рейд после паузы: зажатая клавиша не перетекает ==');
button('В главное меню').click();
eq('P0 «В главное меню» из паузы → меню', state(), 'sw-screen sw-menu');
button('Одиночная игра').click();
eq('P1 «Одиночная игра» → выбор Рейда (ADR-0009 п. Е.1)', state(), 'sw-screen sw-raids');
keydown(document.activeElement, 'Enter'); // Рейд подтверждён — тот же, что в N12
keyup(document.activeElement, 'Enter');
eq('P1b выбор класса: прежний выбор сохранён', cards[1]?.getAttribute('aria-selected'), 'true');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('P1c подтвердил класс → экран «Сложность» (SUMWOLF-301)', state(), 'sw-screen sw-difficulty');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('P1d подтвердил пресет → брифинг', state(), 'sw-screen sw-briefing');
button('Вход в пузырь').click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
eq('P2 создан новый Sim (старый не переиспользуется)', log.raids.length, 2);
eq('P3 класс тот же — assault', log.raids[1]?.classId, 'assault');
eq('P3b сложность та же — выбор живёт в screens, не сбрасывается маршрутом', log.raids[1]?.args?.[4], 'depth');
check('P4 у нового Рейда новый транспорт', log.sinks.length === 2 && log.sinks[1]?.target === log.raids[1]?.sim);
eq('P5 экранная машина в game', state(), 'game');
const spawn1 = pose(1);
step(60);
check('P6 W, зажатая с прошлого Рейда, не движет оперативника', samePose(1, spawn1), showPose(spawn1) + ' → ' + showPose(pose(1)));
keyup(document.body, 'KeyW');

console.log('\n== O. Исход Рейда: Таймер необратимости истёк → «Провал» ==');
let frames = 0;
while (snap(1).outcome === undefined && frames < 6000) {
  step(1, 250); // предел кадра 250 мс = 15 тиков
  frames++;
}
eq('O1 Рейд дошёл до исхода: fail на тике TIMER.totalTicks', `${snap(1).outcome}@${snap(1).tick}`, `fail@${TIMER.totalTicks}`);
eq('O2 маршрут исхода → экран «Провал»', state(), 'sw-screen sw-outcome sw-fail');
check('O3 заголовок и текст экрана', uiText().includes('Необратимость') && uiText().includes('Таймер необратимости истёк'));
eq('O4 «Класс» — Штурмовик', reportValue('Класс'), 'Штурмовик');
eq('O5 «Время» — весь Таймер', reportValue('Время'), '12:00');
eq('O6 «Убито» — из снапшота', reportValue('Убито'), String(lead(1).kills));
const retryButton = button('Повторить Рейд');
check('O7 «Повторить Рейд» разблокирован (setOutcomeActionsReady)', retryButton !== undefined && !retryButton.disabled);
const outcomeTick = snap(1).tick;
const outcomePuts = canvas.puts;
step(30);
check('O8 после исхода Рейд заморожен: тики и кадр стоят', snap(1).tick === outcomeTick && canvas.puts === outcomePuts);
mark = log.commands.length;
document.body.dispatchEvent(key('keydown', 'KeyF'));
step(5);
eq('O9 ввод после исхода в транспорт не доходит', log.commands.length - mark, 0);
retryButton.click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
eq('O10 «Повторить Рейд» → новый Sim тем же классом', `${log.raids.length}/${log.raids[2]?.classId}/${log.raids[2]?.seed}`, `3/assault/20261126`);
eq('O10b «Повторить Рейд» ведёт ту же Сложность (выбор живёт в screens, SUMWOLF-301)', log.raids[2]?.args?.[4], 'depth');
eq('O11 экранная машина снова в game', state(), 'game');

console.log('\n== M. Пауза → «В главное меню» ==');
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
step(1);
eq('M1 Esc из Рейда → пауза', state(), 'sw-screen sw-pause');
const pauseMenuButton = button('В главное меню');
check('M2 в паузе есть пункт «В главное меню»', pauseMenuButton !== undefined && !pauseMenuButton.disabled);
pauseMenuButton.click();
step(1);
eq('M3 «В главное меню» из паузы → меню', state(), 'sw-screen sw-menu');

// ============================================================================
// SUMWOLF-208 + 257. Экраны отдают состав С местом 0 (ScreensHandle.onStartSquad),
// конструктор Sim ждёт классы мест 1..N−1 (sim.ts, state.ts activateSquad).
// До фикса main.ts передавал весь список: «соло» с местом 0 в списке строило
// Отряд из двух — место 0 и фантом того же класса на Точке входа [1]; гибель
// места 0 не была исходом (killOperative: исход — когда погибли все) — меню
// смерти нет, Таймер идёт, движение блокировано. Сингл-путь «Одиночной игры»
// всегда отдаёт один элемент — место 0. Здесь — путь игрока целиком.
// ============================================================================
console.log('\n== D. Исход death через полный стек: «Одиночная игра» — Отряд из одного (SUMWOLF-208/257) ==');
/** Смертельный удар месту: как атака в упор (репро SUMWOLF-208, B3). */
const killSeat = (index, seat) => log.hitSeat(log.raids[index].sim, seat, 100000);
// Класс места 0 — вторая карточка рейла (N4: один шаг ↓ от первой): ожидаемые
// значения D7/D11 — из тех же данных, что читает игра, не из констант.
const hostCard = buildClassCards()[1];
button('Одиночная игра').click();
keydown(document.activeElement, 'Enter'); // Рейд подтверждён (маршрут ADR-0009 п. Е.1)
keyup(document.activeElement, 'Enter');
eq('D1 меню → выбор Рейда → выбор класса', state(), 'sw-screen sw-class');
{
  const rows = all((el) => el.classList.contains('sw-seat')).filter(inVisibleScreen);
  check(
    'D2 сингл-путь: строк мест нет (лобби выведено из UI), выбор сохранён — Штурмовик',
    rows.length === 0 && cards[1]?.getAttribute('aria-selected') === 'true',
    `строк мест ${rows.length}, aria-selected карточки 1: ${cards[1]?.getAttribute('aria-selected')}`,
  );
}
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('D2b подтвердил класс → экран «Сложность» (SUMWOLF-301)', state(), 'sw-screen sw-difficulty');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
eq('D2c подтвердил пресет → брифинг', state(), 'sw-screen sw-briefing');
button('Вход в пузырь').click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
eq('D3 «Вход в пузырь» → game, создан новый Sim', `${state()}/${log.raids.length}`, 'game/4');
eq('D4 конструктор Sim получил 5 аргументов (класс, состав, сложность)', log.raids[3]?.args.length, 5);
eq('D4b args[4] — сложность «Глубина» (дефолт из хранилища «мусор → depth»)', log.raids[3]?.args?.[4], 'depth');
eq('D5 args[3] — классы мест 1..N−1: пуст (в лобби только место 0)', JSON.stringify(log.raids[3]?.squad), '[]');
eq('D6 Отряд в состоянии — один оперативник (snap.players)', snap(3).players.length, 1);
eq('D7 args[2] — класс места 0 (хост): id карточки 1 ростера', log.raids[3]?.classId, hostCard.id);
step(60);
const deathTick = snap(3).tick;
const deathTimer = snap(3).timerRemainMs;
killSeat(3, 0);
step(3);
eq('D8 гибель места 0 → outcome', String(snap(3).outcome), 'death');
// SUMWOLF-105, факс ревью волны UX: окно перехода держит state 'game', а
// поводы паузы гвардятся. Механика возраста (main.ts, часы deathStartedAt):
// killSeat ставит исход синхронно между кадрами, снапшот читается в НАЧАЛЕ
// кадра — исход виден со второго кадра step(3), он начинает возраст с 0,
// каждый следующий кадр мини-DOM (dt = DEATH_TICK_MS = 1000/60) — +1. После
// step(3) возраст 1, два кадра D8d дают 3; канон-пороги проверяет D9c.
const deathVeilEl = () => all((el) => el.classList.contains('sw-death-veil') && attached(el))[0];
eq('D8a вуаль перехода в DOM с первого кадра исхода (reduced-motion в мини-DOM нет)', all((el) => el.classList.contains('sw-death-veil') && attached(el)).length, 1);
eq('D8b кайма и падение (возраст < 57): вуаль прозрачна', deathVeilEl().style.opacity, '0');
document.body.dispatchEvent(key('keydown', 'Escape'));
document.body.dispatchEvent(key('keyup', 'Escape'));
eq('D8c Esc в окне перехода: пауза не открылась — машина в game (screens.ts escapeGuard)', state(), 'game');
{
  // Start пада — тот же гвард точки сборки pauseAllowed, что и потеря
  // захвата курсора (main.ts: onLockLost и Start зовут onPause, пауза только
  // при pauseAllowed()): в окне перехода не открывается. Пад ПРИВЯЗЫВАЕТСЯ к
  // месту 1 вручную (механика H9/H10) — Start непривязанного пада паузу не
  // открывает вовсе (H7), проверка была бы пустой. Фейк Gamepad API и
  // привязка — только на время проверки, среда восстанавливается.
  const pad = { id: 'smoke-pad-death', index: 0, connected: true, axes: [0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad, null, null, null] }, configurable: true, writable: true });
  log.pads.seats[1] = { id: pad.id, index: 0 };
  pad.buttons[9] = { pressed: true, value: 1 };
  step(1);
  pad.buttons[9] = { pressed: false, value: 0 };
  step(1);
  log.pads.seats[1] = null; // привязка снята: seats — массив, delete дал бы undefined («!== null» — всё ещё привязано)
  Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
  eq('D8d Start ПРИВЯЗАННОГО пада в окне перехода: пауза не открылась (гвард pauseAllowed — потеря захвата и Start гвардятся им же)', state(), 'game');
  eq('D8e привязка места снята, lostSeats пуст: среда секции H не задета', JSON.stringify(log.pads.lostSeats()), '[]');
}
// SUMWOLF-105 (DESIGN §5.4): экран смерти не закрывает кадр сразу — сначала
// переход: кайма смертельного удара (9 тиков, §2.8) → падение камеры
// (--t-drop, 36 тиков) → гашение тремя ступенями (--t-drop, 36 тиков), и
// только потом экран. Возраст ведёт точка сборки (deathAgeTicks в
// OutcomeData, часы deathStartedAt); мини-DOM: кадр = тик (1000/60), переход
// 81 тик = 81 кадр; state всё это время 'game' (кадр рисуется, движок ведёт
// кайму и падение в draw()).
eq('D9 переход смерти держит Рейд в кадре (кайма → падение → гашение)', state(), 'game');
{
  // Ступени гашения §5.4 «тремя ступенями» (screens.ts stepDeathVeil):
  // возраст 0…56 — вуаль прозрачна (hold каймы 9 + падение 36 = 45, гашение
  // с 45), 1/3 на 57…68, 2/3 на 69…80 (пороги канона 57 и 69, ступень
  // --t-drop / 3 = 12 тиков), 81 — экран смерти без скачка цвета. Каждый
  // step(1) — ровно +1 возраст; первый кадр выборки — возраст 4 (после D8
  // было 1, два кадра D8d дали 3). Выборка длится до кадра возраста 81 —
  // он снимает вуаль и показывает экран: в seq он нулевой (null), поэтому
  // возраст первого кадра = 82 − seq.length, а не 81 − seq.length.
  const seq = [];
  while (state() === 'game' && seq.length < 90) {
    step(1);
    seq.push(deathVeilEl()?.style.opacity ?? null);
  }
  const firstAge = 82 - seq.length; // возраст первого кадра выборки
  const firstOf = (v) => seq.findIndex((o) => o === v);
  check(
    'D9c вуаль гаснет канон-порогами: 0 до 56, 1/3 на 57…68, 2/3 на 69…80, экран на 81 (ступень 12 тиков)',
    firstAge === 4 &&
      seq.filter((o) => o === '0').length === 53 &&
      seq.filter((o) => o === '0.3333333333333333').length === 12 &&
      seq.filter((o) => o === '0.6666666666666666').length === 12 &&
      firstAge + firstOf('0.3333333333333333') === 57 &&
      firstAge + firstOf('0.6666666666666666') === 69 &&
      seq[seq.length - 1] === null,
    `первый возраст выборки ${firstAge}, кадров ${seq.length}, 1/3 с возраста ${firstAge + firstOf('0.3333333333333333')}, 2/3 — с ${firstAge + firstOf('0.6666666666666666')}, экран — ${firstAge + seq.length - 1}`,
  );
  // SUMWOLF-375: возраст доходит до HUD-откликов — showOutcome публикует
  // deathAgeTicks хранителю (hud/death-age) с каждым липким вызовом: значения
  // 0…81 без пропусков (мини-DOM: кадр = DEATH_TICK_MS; возраст может
  // повториться на кадре, не пересёкшем границу тика — часы точки сборки
  // считают floor'ом, липкие вызовы это не скрывают). Числа — исход 'death';
  // публикации undefined — исход 'fail' (O), поля у него нет.
  const ages = log.deathAgeLog.filter((v) => typeof v === 'number');
  const distinct = [...new Set(ages)].sort((a, b) => a - b);
  const noGaps = distinct.every((v, i) => i === 0 || v === distinct[i - 1] + 1);
  check(
    'D9d возраст перехода доходит до HUD (showOutcome → death-age): с 0 до 81 без пропусков',
    distinct.length > 0 && distinct[0] === 0 && distinct[distinct.length - 1] === 81 && noGaps,
    `публикаций ${ages.length}, значений ${distinct.length}, последнее ${distinct[distinct.length - 1]}`,
  );
}
step(84);
eq('D9b после перехода смерти — экран «Оперативник погиб»', state(), 'sw-screen sw-outcome sw-death');
check('D10 заголовок экрана', uiText().includes('Оперативник погиб'));
// Смерть от боя противника (hitSeat → damagePlayer): `cause` у пути ещё нет
// (волна 320) — прежняя общая строка бит в бит (регресс-пин SUMWOLF-320).
eq('D10b «Причина» без кода события — прежняя общая строка', deathCauseValue(), 'Огонь противника');
eq(`D11 «Класс» — ${hostCard.shortName}`, reportValue('Класс'), hostCard.shortName);
check(
  'D11b сингл: строк игроков нет, общие «Класс»/«Убито» видны (SUMWOLF-221, «сингл-путь не меняется»)',
  squadOutcomeRows().length === 5 &&
    squadOutcomeRows().every((row) => row.hidden) &&
    outcomeRowOf('Класс')?.hidden === false &&
    outcomeRowOf('Убито')?.hidden === false,
  `строк игроков ${squadOutcomeRows().filter((row) => !row.hidden).length} из ${squadOutcomeRows().length} видимых`,
);
{
  const puts = canvas.puts;
  step(30);
  check(
    'D12 после исхода Рейд заморожен: тики, Таймер и кадр стоят',
    snap(3).tick === deathTick && snap(3).timerRemainMs === deathTimer && canvas.puts === puts,
    `тик ${deathTick} → ${snap(3).tick}, Таймер ${deathTimer} → ${snap(3).timerRemainMs} мс`,
  );
}
button('Повторить Рейд').click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
eq(
  'D13 «Повторить Рейд» → новый Sim: args[3] по-прежнему пуст, Отряд из одного',
  `${log.raids.length}/${JSON.stringify(log.raids[4]?.squad)}/${snap(4).players.length}`,
  '5/[]/1',
);
eq('D14 экранная машина снова в game', state(), 'game');
// SUMWOLF-375: с новым Рейдом возраст перехода сброшен (show('game')) — HUD
// старит отклики по тику снапшота, пока нового исхода нет.
eq('D14b возраст перехода сброшен с новым Рейдом (HUD-отклики — по тику снапшота)', String(log.deathAgeLog[log.deathAgeLog.length - 1]), 'undefined');

// SUMWOLF-134: пауза — те же ↑/↓ и W/S по пунктам панели (§4.10); Esc
// продолжает. Блок возвращает машину в game — секция RK дальше ждёт Рейд.
console.log('\n== SP. Навигация паузы: ↑/↓ и W/S (SUMWOLF-134, §4.10) ==');
{
  const focusedLabel = () => document.activeElement?.textContent?.trim() ?? null;
  const tap = (code) => {
    keydown(document.activeElement, code);
    keyup(document.activeElement, code);
  };
  keydown(document.activeElement, 'Escape');
  keyup(document.activeElement, 'Escape');
  eq('SP1 Esc из Рейда → пауза', state(), 'sw-screen sw-pause');
  eq('SP2 фокус при входе — «Продолжить»', focusedLabel(), 'Продолжить');
  tap('ArrowDown');
  eq('SP3 ↓ → «Управление»', focusedLabel(), 'Управление');
  tap('KeyS');
  eq('SP4 S → «Звук: вкл»', focusedLabel(), 'Звук: вкл');
  tap('ArrowDown');
  eq('SP5 ↓: «призрак» «Во весь экран» пропущен — «В главное меню»', focusedLabel(), 'В главное меню');
  tap('KeyS');
  eq('SP6 край списка снизу: пункт не меняется', focusedLabel(), 'В главное меню');
  tap('KeyW');
  eq('SP7 W → «Звук: вкл» (мимо «призрака»)', focusedLabel(), 'Звук: вкл');
  keydown(document.activeElement, 'Escape');
  keyup(document.activeElement, 'Escape');
  eq('SP8 Esc из паузы → Рейд продолжается', state(), 'game');
}

// ============================================================================
// SUMWOLF-272. Не-дефолтный выбор Рейда доходит до точки сборки. До этой
// секции смоук подтверждал Рейд только Enter'ом по строке, выбранной по
// умолчанию (умолчание RAID1_ID), а RG видел «krakow-bubble» лишь в данных
// реестра — маршрут «выбор не-дефолта в UI → карта в Sim» не был покрыт, и в
// этой щели жил мнимый баг ручного репро. Полный маршрут сингла трижды:
// КЛИК по строке R1 «Краковский пузырь», КЛАВИАТУРА (↑/↓ + Enter, выбор
// персистентен между входами) и дефолт — пара инверсией. Карту Sim сверяем
// с фабриками данных (identity JSON в пробе Sim) и слоями карты: R1 — 40×40
// со слоем fire (19 клеток), raid-1 — 32×32 плоская, огня нет.
// Секция оставляет в игре Рейд по умолчанию — дальнейшие секции (H и дальше)
// продолжают в нём, как раньше продолжали рейд секции D.
// ============================================================================
console.log('\n== RK. Не-дефолтный выбор Рейда доходит до Sim: клик и клавиатура (SUMWOLF-272; ADR-0009 п. Е) ==');
{
  const raidRows = () => all((el) => el.classList.contains('sw-raid-row'));
  const selectedRowLabel = () =>
    raidRows().find((el) => el.getAttribute('aria-selected') === 'true')?.textContent.trim() ?? '<нет>';
  const krakowRow = () => raidRows().find((el) => el.getAttribute('aria-label')?.includes('Краковский'));
  /** Выход из текущего Рейда в меню и снова «Одиночная игра» → выбор Рейда. */
  const toRaidSelect = (label) => {
    document.body.dispatchEvent(key('keydown', 'Escape'));
    document.body.dispatchEvent(key('keyup', 'Escape'));
    step(1);
    eq(`${label}a Esc из Рейда → пауза`, state(), 'sw-screen sw-pause');
    button('В главное меню').click();
    step(1);
    eq(`${label}b «В главное меню» → меню`, state(), 'sw-screen sw-menu');
    button('Одиночная игра').click();
    eq(`${label}c «Одиночная игра» → выбор Рейда`, state(), 'sw-screen sw-raids');
  };
  /** Подтверждение класса → брифинг → «Вход в пузырь» → game (асинхронный старт). */
  const confirmToGame = async (label) => {
    keydown(document.activeElement, 'Enter');
    keyup(document.activeElement, 'Enter');
    eq(`${label}a класс подтверждён → экран «Сложность» (SUMWOLF-301)`, state(), 'sw-screen sw-difficulty');
    keydown(document.activeElement, 'Enter');
    keyup(document.activeElement, 'Enter');
    eq(`${label}b пресет подтверждён → брифинг`, state(), 'sw-screen sw-briefing');
    const enterBubble = button('Вход в пузырь');
    check(`${label}c «Вход в пузырь» разблокирован`, enterBubble !== undefined && !enterBubble.disabled);
    enterBubble.click();
    await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
    eq(`${label}d оверлей скрыт → game`, state(), 'game');
  };
  /** Сводка по Sim: размеры сетки, клетки огня, какая карта. */
  const simMapSummary = (index) => {
    const raid = log.raids[index];
    const map = raid?.sim.s.map;
    let fire = 0;
    if (map?.fire !== undefined) for (let i = 0; i < map.fire.length; i += 1) if (map.fire[i] === 1) fire += 1;
    const name = raid?.mapIsKrakow ? 'Краков' : raid?.mapIsRaidMap ? 'raid-1' : 'НЕИЗВЕСТНАЯ';
    return `${map?.width}×${map?.height}, клеток огня ${fire}, карта ${name}`;
  };
  const fireCellsOf = (index) => {
    const fire = log.raids[index]?.sim.s.map.fire;
    let cells = 0;
    if (fire !== undefined) for (let i = 0; i < fire.length; i += 1) if (fire[i] === 1) cells += 1;
    return cells;
  };

  // ── Маршрут 1: КЛИК по строке R1 ──────────────────────────────────────────
  toRaidSelect('RK1');
  eq('RK2 строк списка — 6 (реестр RAID_META: raid-1, R1, R3, R4, R8, R9 — SUMWOLF-342/360)', raidRows().length, 6);
  eq('RK3 до выбора выбрана строка raid-1 (умолчание)', selectedRowLabel(), raidRows()[0]?.textContent.trim());
  krakowRow()?.click();
  eq('RK4 клик по строке R1: aria-selected перешёл на Краков', selectedRowLabel(), krakowRow()?.textContent.trim());
  screenButton('Подтвердить').click();
  eq('RK5 подтверждение Рейда → выбор класса', state(), 'sw-screen sw-class');
  await confirmToGame('RK6');
  eq('RK7 собран следующий Sim (шестой)', log.raids.length, 6);
  check(
    'RK8 Sim собран с картой КРАКОВА: клик по не-дефолту дошёл до точки сборки',
    log.raids[5]?.mapIsKrakow === true && log.raids[5]?.mapIsRaidMap === false,
    simMapSummary(5),
  );
  check(
    'RK9 сетка Sim — 40×40 со слоем огня данных: 19 клеток',
    log.raids[5]?.sim.s.map.width === 40 && log.raids[5]?.sim.s.map.height === 40 && fireCellsOf(5) === 19,
    simMapSummary(5),
  );

  // ── Маршрут 2: КЛАВИАТУРА (↑/↓ + Enter), выбор персистентен ───────────────
  toRaidSelect('RK10');
  eq('RK11 выбор персистентен между входами: Краков остался выбран', selectedRowLabel(), krakowRow()?.textContent.trim());
  keydown(document.activeElement, 'ArrowUp');
  keyup(document.activeElement, 'ArrowUp');
  eq('RK12 ArrowUp → строка raid-1 (границы списка ходят)', selectedRowLabel(), raidRows()[0]?.textContent.trim());
  keydown(document.activeElement, 'ArrowDown');
  keyup(document.activeElement, 'ArrowDown');
  eq('RK13 ArrowDown → снова Краков', selectedRowLabel(), krakowRow()?.textContent.trim());
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('RK14 Enter подтвердил Рейд → выбор класса (§4.5)', state(), 'sw-screen sw-class');
  await confirmToGame('RK15');
  check(
    'RK16 Sim собран с картой КРАКОВА и клавиатурным путём',
    `${log.raids.length}/${log.raids[6]?.mapIsKrakow}/${log.raids[6]?.mapIsRaidMap}`,
    '7/true/false',
  );

  // ── Маршрут 3: дефолт — пара инверсией ────────────────────────────────────
  toRaidSelect('RK17');
  keydown(document.activeElement, 'ArrowUp'); // с персистентного Кракова на raid-1
  keyup(document.activeElement, 'ArrowUp');
  keydown(document.activeElement, 'Enter');
  keyup(document.activeElement, 'Enter');
  eq('RK18 ArrowUp → raid-1, Enter подтвердил → выбор класса', state(), 'sw-screen sw-class');
  await confirmToGame('RK19');
  check(
    'RK20 ПАРА ИНВЕРСИЕЙ — дефолт: Sim собран с картой raid-1',
    `${log.raids.length}/${log.raids[7]?.mapIsRaidMap}/${log.raids[7]?.mapIsKrakow}`,
    '8/true/false',
  );
  check(
    'RK21 сетка дефолта — 32×32, огня нет (плоская)',
    log.raids[7]?.sim.s.map.width === 32 && log.raids[7]?.sim.s.map.height === 32 && log.raids[7]?.sim.s.map.fire === undefined,
    simMapSummary(7),
  );
}

console.log('\n== H. Пады после 257: лобби выведено — привязки нет, padSink — guard (SUMWOLF-257) ==');
// Локальное лобби выведено из UI (SUMWOLF-257): привязка пада к месту жила
// только в 'lobby', экрана больше нет — точка сборки подаёт inLobby всегда
// false. Контроллер сохранён в коде (ADR-0007 п. 5): здесь проверяем, что он
// БЕЗ привязок тихо работает (никаких команд и исключений), а механика
// «место → оперативник» осталась guard'ом padSink — номерная команда места не
// ведёт оперативника. Кооп-механика сим (состав по местам, Точки входа,
// команды по номеру) покрыта tests/sim/squad-smoke.mjs; HUD-ряд коопа —
// tests/render/wiring-smoke.mjs (§4.12.1); строки исхода по игрокам —
// секция L2 ниже (контракт OutcomeData.players).
const cards2 = buildClassCards();
const spawns = createRaidMap().playerSpawns;
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
step(1);
eq('H1 Esc из Рейда → пауза', state(), 'sw-screen sw-pause');
button('В главное меню').click();
step(1);
eq('H2 «В главное меню» → меню', state(), 'sw-screen sw-menu');
// Фейковый Gamepad API: два пада. Исходный дескриптор глобала возвращается в
// конце секции — фейк только на время H.
const fakePad = (id, index) => ({
  id,
  index,
  connected: true,
  axes: [0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const padB = fakePad('smoke-pad-B', 0);
const padC = fakePad('smoke-pad-C', 1);
let padsNow = [padB, padC];
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
Object.defineProperty(globalThis, 'navigator', {
  value: { getGamepads: () => padsNow },
  configurable: true,
  writable: true,
});
const stick = (pad, axis, value) => {
  pad.axes[axis] = value;
};
const buttonState = (pad, index, pressed) => {
  pad.buttons[index] = { pressed, value: pressed ? 1 : 0 };
};
// Привязки нет: A в меню больше ничего не делает (pollLobby мёртв — inLobby
// всегда false), места 1..4 остаются свободны.
buttonState(padB, 0, true); // A зажата
step(3);
buttonState(padB, 0, false);
eq(
  'H3 пад в меню по A НЕ привязывается: места 1..4 свободны (лобби выведено)',
  JSON.stringify([1, 2, 3, 4].map((seat) => log.pads.seatPad(seat))),
  JSON.stringify([null, null, null, null]),
);
// Зажимаем у пада B стики, курок и Start: непривязанный пад молчит.
stick(padB, 1, -1); // ось Y инвертирована: −1 — вперёд
stick(padB, 0, 1);
buttonState(padB, 7, true); // RT — курок
buttonState(padB, 9, true); // Start
button('Одиночная игра').click();
keydown(document.activeElement, 'Enter'); // Рейд подтверждён (маршрут ADR-0009 п. Е.1)
keyup(document.activeElement, 'Enter');
eq('H4 меню → выбор Рейда → выбор класса', state(), 'sw-screen sw-class');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
button('Вход в пузырь').click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
const RAID_H = log.raids.length - 1; // Рейд «Одиночной игры» с зажатыми падами
eq('H5 вход в пузырь → game, новый Sim', `${state()}/${log.raids.length}`, `game/${log.raids.length}`);
{
  const mark = log.commands.length;
  const pads0 = log.padOut.length;
  step(10);
  check(
    'H6 непривязанные пады с зажатыми стиками/курком/Start молчат: poll работает без привязки, команд нет',
    log.commands.length === mark && log.padOut.length === pads0 && String(snap(RAID_H).outcome) === 'undefined',
    `транспорт +${log.commands.length - mark}, padSink +${log.padOut.length - pads0}, пауза не открылась: ${state()}`,
  );
  eq('H7 Start непривязанного пада не открывает паузу', state(), 'game');
  eq('H8 lostSeats без привязок пуст', JSON.stringify(log.pads.lostSeats()), '[]');
}
buttonState(padB, 9, false); // Start отпущен — дальше он не нужен
// Механика контроллера сохранена в коде: создаём привязку места 2 ВРУЧНУЮ
// (то, что раньше делало лобби). padSink обязан её не пропустить.
log.pads.seats[2] = { id: 'smoke-pad-B', index: 0 };
{
  // Первый опрос с привязкой: pollRaid читает пад места 2 — стики и RT всё ещё
  // зажаты с H6, каналы места новые: три команды с уровнем уходят в padSink и
  // ОТБРАСЫВАЮТСЯ: в сингле места 1..4 нет, таблица «место → оперативник» пуста.
  const mark = log.commands.length;
  const gate0 = log.gateIn.filter((c) => c.playerId !== undefined).length;
  const pads0 = log.padOut.length;
  step(1);
  check(
    'H9 привязка места 2: команды уровней ушли в padSink и ОТБРОШЕНЫ — вентиль и транспорт молчат',
    log.padOut.length - pads0 === 3 &&
      log.gateIn.filter((c) => c.playerId !== undefined).length === gate0 &&
      log.commands.length === mark,
    `padSink +${log.padOut.length - pads0}, вентиль +${log.gateIn.filter((c) => c.playerId !== undefined).length - gate0}, транспорт +${log.commands.length - mark}`,
  );
}
buttonState(padB, 9, true);
step(1);
eq('H10 Start пада привязанного места работает (контроллер сохранён): пауза', state(), 'sw-screen sw-pause');
buttonState(padB, 9, false);
button('Продолжить').click();
eq('H10b «Продолжить» → game, Рейд тот же', `${state()}/${log.raids.length}`, `game/${log.raids.length}`);
{
  // Боевая команда места 2 — по ФРОНТУ стика (уровни места уже стояли с H9):
  // отпустить и зажать стик вперёд. seatSinkOf ставит номер места, padSink
  // отбрасывает — расхождение счётчиков «подано/пришло в вентиль»; оперативник
  // сингла (место 0) не сдвигается ни на тик.
  const pads0 = log.padOut.length;
  const gate0 = log.gateIn.filter((c) => c.playerId !== undefined).length;
  const mark = log.commands.length;
  const before = snap(RAID_H).players[0];
  stick(padB, 1, 0);
  step(1); // фронт отпускания: move 0 места 2 → padSink
  stick(padB, 1, -1);
  step(1); // фронт зажатия: move 1 места 2 → padSink
  step(4); // уровень держится: новых команд нет
  const after = snap(RAID_H).players[0];
  check(
    'H11 команды места 2 (move 0 и move 1) отброшены padSink: оперативник сингла не ведётся падом',
    log.padOut.length - pads0 === 2 &&
      log.gateIn.filter((c) => c.playerId !== undefined).length === gate0 &&
      log.commands.length === mark &&
      before.x === after.x &&
      before.y === after.y,
    `padSink +${log.padOut.length - pads0}, вентиль +${log.gateIn.filter((c) => c.playerId !== undefined).length - gate0}, транспорт +${log.commands.length - mark}, поза та же: ${before.x === after.x && before.y === after.y}`,
  );
}
{
  // blur при зажатом курке места 2: нейтрализация триггера — снова мимо вентиля.
  buttonState(padB, 7, true);
  step(1); // фронт RT: trigger true места 2 → padSink
  const pads0 = log.padOut.length;
  const gate0 = log.gateIn.filter((c) => c.playerId !== undefined).length;
  window.dispatchEvent(new FakeEvent('blur'));
  check(
    'H12 blur: полная нейтрализация места 2 (move/turn/trigger) ушла в padSink и отброшена',
    log.padOut.length - pads0 === 3 &&
      log.gateIn.filter((c) => c.playerId !== undefined).length === gate0,
    `padSink +${log.padOut.length - pads0}, вентиль +${log.gateIn.filter((c) => c.playerId !== undefined).length - gate0}`,
  );
  buttonState(padB, 7, false);
  stick(padB, 1, 0);
  stick(padB, 0, 0);
  step(1);
}
// Отключение пада места 2: markLost зовёт onSeatLost(2) — место вне Отряда
// сингла, таблица пуста: тихий возврат без исключения; lostSeats помнит место.
padsNow = [null, padC];
step(2);
eq(
  'H13 отключение пада места 2: сингл жив (outcome нет), lostSeats помнит место 2',
  `${String(snap(RAID_H).outcome)}/${JSON.stringify(log.pads.lostSeats())}`,
  'undefined/[2]',
);
{
  // Негатив проводки (бывшая K22): команда пада без playerId в padSink —
  // ошибка seatSinkOf; отбрасывается, не ведя оперативника 0.
  const mark = log.commands.length;
  const gate0 = log.gateIn.filter((c) => c.playerId !== undefined).length;
  const pads0 = log.padOut.length;
  log.pads.deps.sink.apply({ kind: 'move', dir: 1 });
  check(
    'H14 команда пада без номера отброшена padSink: вентиль и транспорт не видели',
    log.padOut.length - pads0 === 1 &&
      log.gateIn.filter((c) => c.playerId !== undefined).length === gate0 &&
      log.commands.length === mark,
    `padSink +1, вентиль +${log.gateIn.filter((c) => c.playerId !== undefined).length - gate0}, транспорт +${log.commands.length - mark}`,
  );
}
// Новый Рейд с «потерянным» местом в памяти контроллера: beginRaid сеет
// lostSeats молча — места 2 в Отряде сингла нет, креста и исключений нет.
button('В главное меню').click();
step(1);
eq('H15 из паузы → меню', state(), 'sw-screen sw-menu');
button('Одиночная игра').click();
keydown(document.activeElement, 'Enter'); // Рейд подтверждён (маршрут ADR-0009 п. Е.1)
keyup(document.activeElement, 'Enter');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
button('Вход в пузырь').click();
await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
const RAID_H2 = log.raids.length - 1;
step(5);
eq(
  'H16 новый Рейд стартует с «потерянным» местом в памяти: Отряд из одного, машина в game',
  `${state()}/${log.raids.length}/${snap(RAID_H2).players.length}`,
  `game/${log.raids.length}/1`,
);
// ── HUD-ряд Отряда в сингле (§4.12, §4.4): ряд скрыт ЦЕЛИКОМ, вид 160. ──
// Кооп-геометрия ряда (132+28+40) и кресты потери пада — wiring-смоук
// (squadRow, R1); здесь — признак сингл-пути на живом снапшоте.
check(
  'H17 сингл: squadRowVisible false, высота вида 160 (ряд скрыт целиком, §4.12)',
  squadRowVisible(snap(RAID_H2)) === false &&
    squadViewHeight({ height: 200 }, snap(RAID_H2)) === 160,
  `visible: ${squadRowVisible(snap(RAID_H2))}, вид: ${squadViewHeight({ height: 200 }, snap(RAID_H2))}`,
);
check(
  'H18 места 1..4 (спавны Отряда) в сингл-состав не попадали: args[3] пуст у обоих Рейдов H',
  JSON.stringify(log.raids[RAID_H]?.squad) === '[]' && JSON.stringify(log.raids[RAID_H2]?.squad) === '[]',
  `${JSON.stringify(log.raids[RAID_H]?.squad)} / ${JSON.stringify(log.raids[RAID_H2]?.squad)}`,
);
check(
  'H19 точки входа Отряда (спавны 1..4) sim-механикой покрыты squad-smoke; сингл занимает Точку входа 0',
  snap(RAID_H2).players.length === 1 && spawns.length >= 5 && snap(RAID_H2).players[0].id === 0,
  `spawns ${spawns.length}, players[0].id ${snap(RAID_H2).players[0].id}`,
);
// Фейк Gamepad API — только на время секции: среда смоука как была.
Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
check(
  'H20 фейк Gamepad API снят: getGamepads снова нет',
  navigatorDescriptor !== undefined && typeof navigator.getGamepads !== 'function',
  `getGamepads: ${typeof navigator.getGamepads}`,
);

// ============================================================================
// SUMWOLF-320. Причина смерти в исходе: код `cause` события playerHit →
// строка «Причина» экрана смерти. Проводка: sim (код на событии) →
// outcomeDataOf/deathCauseOf (точка сборки, КОД в OutcomeData.deathCause) →
// deathCauseText (ui, строка). FALL-конвейер (damagePlayerByWorld) —
// единственный производитель кода на этом бандле: смерть от перепада высоты
// называет причину («Падение с высоты»); бой противника (hitSeat →
// damagePlayer без `cause`) показывает прежнюю общую строку бит в бит.
// ============================================================================
console.log('\n== DF. Причина смерти в исходе: FALL → «Падение с высоты», бой противника — прежняя строка (SUMWOLF-320) ==');
{
  // Смертельный перепад: ПАД-2 floor((200 − 12) × 3 / 2) = 282 HP до Брони —
  // гибель с запасом на любой класс; приземление — точка тела (fromX/fromY).
  log.dropSeat(log.raids[RAID_H2].sim, 0, 200);
  step(3);
  eq('DF1 FALL-смерть места 0 → outcome', String(snap(RAID_H2).outcome), 'death');
  check(
    'DF2 playerHit несёт код причины fall — поле СОБЫТИЯ, не снапшота (контракт 320)',
    snap(RAID_H2).events.some((e) => e.kind === 'playerHit' && e.cause === 'fall'),
    snap(RAID_H2).events.filter((e) => e.kind === 'playerHit').map((e) => String(e.cause)).join(','),
  );
  step(84); // переход смерти SUMWOLF-105 (§5.4): 81 тик = 81 кадр, шаг с запасом
  eq('DF3 маршрут исхода → экран «Оперативник погиб»', state(), 'sw-screen sw-outcome sw-death');
  eq('DF4 «Причина» — «Падение с высоты» (строка кода fall)', deathCauseValue(), 'Падение с высоты');
  button('Повторить Рейд').click();
  await settle(); // асинхронная точка старта (ADR-0009 п. В.3)
  const RAID_DF = log.raids.length - 1;
  step(5);
  eq('DF5 «Повторить Рейд» → новый Sim, машина в game', `${state()}/${snap(RAID_DF).players.length}`, 'game/1');
  killSeat(RAID_DF, 0);
  step(3);
  step(84); // переход смерти SUMWOLF-105 — экран после каймы, падения и гашения (81 тик)
  eq('DF6 смерть от боя противника (hitSeat, без cause) → экран смерти', state(), 'sw-screen sw-outcome sw-death');
  eq('DF7 «Причина» — прежняя общая строка бит в бит (регресс-пин)', deathCauseValue(), 'Огонь противника');
  // SUMWOLF-105 × §5.5: reduced-motion — переход смерти без анимации: окно
  // каймы/падения и гашение пропущены, экран появляется сразу. Мини-DOM
  // matchMedia не задаёт — подставляем reduce-ответ на этот блок и снимаем.
  globalThis.matchMedia = (query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    addListener() {},
  });
  button('Повторить Рейд').click();
  await settle();
  const RAID_RM = log.raids.length - 1;
  step(2);
  eq('DF7b «Повторить Рейд» → новый Sim (reduced-motion)', `${state()}/${snap(RAID_RM).players.length}`, 'game/1');
  killSeat(RAID_RM, 0);
  step(2);
  eq('DF8 reduced-motion: экран смерти сразу, без окна каймы и гашения (§5.5)', state(), 'sw-screen sw-outcome sw-death');
  delete globalThis.matchMedia;
}

console.log('\n== V. Вентиль вне сборки (unit) ==');
const transport = () => {
  const got = [];
  return { got, apply: (cmd) => got.push(cmd) };
};
{
  const t = transport();
  const gate = new InputGate(() => true);
  gate.apply({ kind: 'use' });
  eq('V1 закрытый вентиль отбрасывает команду', t.got.length, 0);
  const cmd = { kind: 'use' };
  gate.open(t);
  gate.apply(cmd);
  check('V2 открытый вентиль пропускает команду как есть', t.got.length === 1 && t.got[0] === cmd);
  gate.close();
  gate.close();
  check('V3 close: нейтрализация ровно один раз (идемпотентно)', JSON.stringify(t.got.slice(1)) === JSON.stringify(neutral) && t.got.length === 5, JSON.stringify(t.got.slice(1)));
  gate.apply(cmd);
  eq('V4 после close команды не доходят', t.got.length, 5);
}
{
  const t = transport();
  let running = false;
  const gate = new InputGate(() => running);
  gate.open(t);
  gate.apply({ kind: 'use' });
  eq('V5 вентиль открыт, но Рейд не идёт: команда отброшена, транспорт получил только нейтрализацию', JSON.stringify(t.got), JSON.stringify(neutral));
  gate.apply({ kind: 'use' });
  eq('V6 …и вентиль отсоединился: вторая команда не дошла и нейтрализации нет', t.got.length, 4);
  running = true;
  gate.open(t);
  gate.apply({ kind: 'use' });
  eq('V7 повторный open тем же транспортом (возврат в game) пропускает команды', t.got.length, 5);
  const next = transport();
  gate.open(next);
  check('V8 open нового транспорта закрывает прежний (нейтрализация ушла в него)', JSON.stringify(t.got.slice(5)) === JSON.stringify(neutral) && next.got.length === 0, JSON.stringify(t.got.slice(5)));
  gate.apply({ kind: 'switch' });
  eq('V9 команды идут только в новый транспорт', `${t.got.length}/${next.got.length}`, '9/1');
}
{
  // SUMWOLF-155: вентиль помнит говорившие места и закрытие гасит каждое.
  const t = transport();
  const gate = new InputGate(() => true);
  gate.open(t);
  gate.apply({ kind: 'move', dir: 1, playerId: 2 }); // говорили 2, затем 1 —
  gate.apply({ kind: 'move', dir: 1, playerId: 1 }); // порядок закрытия — по номеру
  gate.close();
  check(
    'V10 close нейтрализует каждое говорившее место (четвёрка на место, по возрастанию) + место 0 всегда',
    JSON.stringify(t.got.slice(2)) === JSON.stringify([...neutral, ...neutralOf([1, 2])]),
    JSON.stringify(t.got.slice(2)),
  );
  gate.open(t);
  gate.close();
  check(
    'V11 память мест очищена закрытием: повторный open/close без команд — только четвёрка места 0',
    t.got.length === 18 && JSON.stringify(t.got.slice(14)) === JSON.stringify(neutral),
    JSON.stringify(t.got.slice(14)),
  );
}
{
  const t = transport();
  let running = true;
  const gate = new InputGate(() => running);
  gate.open(t);
  gate.apply({ kind: 'move', dir: 1, playerId: 1 });
  running = false;
  gate.apply({ kind: 'move', dir: 1, playerId: 2 }); // Рейд не идёт: место 2 не говорило — мимо транспорта
  check(
    'V12 команда после ухода из game закрывает вентиль: нейтрализация места 0 и говорившего 1; команда места 2 отброшена',
    JSON.stringify(t.got) === JSON.stringify([{ kind: 'move', dir: 1, playerId: 1 }, ...neutral, ...neutralOf([1])]),
    JSON.stringify(t.got),
  );
}
{
  // Явный playerId 0 — тот же оперативник 0, что команда без номера: в набор
  // говоривших не идёт, закрытие подаёт ему ОДНУ четвёрку (без номера).
  const t = transport();
  const gate = new InputGate(() => true);
  gate.open(t);
  gate.apply({ kind: 'move', dir: 1, playerId: 0 });
  gate.close();
  check(
    'V13 явный playerId 0 не удваивает четвёрку оперативника 0: close — ровно четыре команды',
    JSON.stringify(t.got.slice(1)) === JSON.stringify(neutral) && t.got.length === 5,
    JSON.stringify(t.got.slice(1)),
  );
}

console.log('\n== U. Дефекты src/ui, найденные сборкой (статика исходников) ==');
for (const d of UI_DEFECTS) {
  check(`${d.id} ${d.file}: ${d.title}`, !defectsPresent.includes(d), defectsPresent.includes(d) ? 'дефект на месте — в бандле смоука эмулирована правка' : 'исправлено');
}

console.log('\n== W. Гвард CSS: каскад скрытия (статика src/ui/styles.ts) ==');
// Мини-DOM таблицу стилей не применяет: каскад здесь не поймать. Правила
// проверяются статикой — их отсутствие не падает, а кладёт экраны стопкой
// (ревью SUMWOLF-8, CRITICAL) либо показывает игру поверх меню.
const stylesSrc = readFileSync(resolve(ROOT, 'src/ui/styles.ts'), 'utf8');
check(
  'W1 корень: .sumwolf-ui[hidden] { display: none } — оверлей убирается в game, кадр рисуется без стопки экранов',
  /\.sumwolf-ui\[hidden\]\s*\{\s*display:\s*none/.test(stylesSrc),
);
check(
  'W2 экраны: .sumwolf-ui [hidden] { display: none !important } — атрибут hidden сильнее любого авторского display (иначе UA-правило [hidden] проигрывает и экраны ложатся стопкой)',
  /\.sumwolf-ui\s+\[hidden\]\s*\{\s*display:\s*none\s*!important/.test(stylesSrc),
);

// ============================================================================
// SUMWOLF-221 (L2). Статусы живых и «Итоги» в полный стек не довести: эвакуация
// требует Рейда до Точки (смоук её не строит — сотни тиков боя по Кукловоду),
// провал Отряда — минуты реального боя с непредсказуемым исходом. Экраны
// прогоняются по контракту OutcomeData на том же бандле (lib entry outcome):
// данные — ровно те, что отдаёт outcomeDataOf (поля снапшота последнего тика).
// Корни фикстурных экранов скрыты сразу: state() видит только игру.
// ============================================================================
console.log('\n== L2. Экраны исходов по фикстуре OutcomeData: «Итоги», «Провал», сингл (SUMWOLF-221) ==');
const cardsL = buildClassCards();
const soundsStub = { click() {}, hover() {}, confirm() {}, deny() {} };
const fixtureHandlers = { onAction() {}, sounds: soundsStub };
/** Отряд-фикстура: Штурмовик дошёл, Воин погиб, Инженер дошёл (как в Отряде). */
const fixturePlayers = [
  { id: 0, classId: cardsL[1].id, kills: 12, dead: false },
  { id: 1, classId: cardsL[0].id, kills: 0, dead: true },
  { id: 2, classId: cardsL[3].id, kills: 3, dead: false },
];
const squadData = (outcome) => ({
  outcome,
  classId: fixturePlayers[0].classId,
  elapsedMs: 183000, // 03:03
  kills: fixturePlayers[0].kills,
  secretsFound: 1,
  secretsTotal: 2,
  passTiers: [1, 3], // объединение личных ярусов Отряда (outcomeDataOf)
  players: fixturePlayers,
});
/** Строки игроков поддерева экрана: скрытые не фильтруются — видимость отдельная проверка. */
const checkSquadScreen = (screen, label, expectations) => {
  const rows = treeRows(screen.root).filter((row) => row.classList.contains('sw-squad-row'));
  const visible = rows.filter((row) => !row.hidden);
  check(
    `${label} строки игроков: ${expectations.visible} видимых, статусы и счёт — по данным Отряда`,
    visible.length === expectations.visible &&
      expectations.rows.every((want, i) => {
        const row = visible[i];
        return (
          row !== undefined &&
          row.children[0]?.textContent.trim() === want.player &&
          want.contains.every((part) => row.textContent.includes(part))
        );
      }),
    visible.map((row) => `«${row.textContent.trim()}»`).join(' | ') || 'нет видимых строк',
  );
};
{
  // «Итоги» (evacuation): живые «Эвакуирован», погибший «Погиб» (SUMWOLF-157).
  const summary = buildSummaryScreen(cardsL, fixtureHandlers);
  summary.root.hidden = true;
  summary.setData(squadData('evacuation'));
  checkSquadScreen(summary, 'L9 «Итоги»:', {
    visible: 3,
    rows: [
      { player: 'Игрок 1', contains: [cardsL[1].shortName, 'Убито 12', 'Эвакуирован'] },
      { player: 'Игрок 2', contains: [cardsL[0].shortName, 'Убито 0', 'Погиб'] },
      { player: 'Игрок 3', contains: [cardsL[3].shortName, 'Убито 3', 'Эвакуирован'] },
    ],
  });
  check(
    'L10 «Итоги» кооп: «Класс»/«Убито» скрыты, «Время/Секреты/Пропуска» — на Отряд (пропуска — объединение личных)',
    treeRowOf(summary.root, 'Класс')?.hidden === true &&
      treeRowOf(summary.root, 'Убито')?.hidden === true &&
      treeRowOf(summary.root, 'Время')?.hidden === false &&
      treeRowOf(summary.root, 'Время')?.children[2]?.textContent.trim() === '03:03' &&
      treeRowOf(summary.root, 'Секреты')?.children[2]?.textContent.trim() === '1/2' &&
      treeRowOf(summary.root, 'Пропуска')?.children[2]?.textContent.trim() === '1, 3',
    `Класс ${treeRowOf(summary.root, 'Класс')?.hidden}, Убито ${treeRowOf(summary.root, 'Убито')?.hidden}, Пропуска «${treeRowOf(summary.root, 'Пропуска')?.children[2]?.textContent.trim()}»`,
  );
  check(
    'L11 «Итоги» кооп: места вне Отряда скрыты (Игрок 4/5), dl несёт признак коопа',
    treeRows(summary.root)
      .filter((row) => row.classList.contains('sw-squad-row'))
      .every((row) => (row.children[0]?.textContent.trim() === 'Игрок 4' || row.children[0]?.textContent.trim() === 'Игрок 5') === false || row.hidden) &&
      all((el) => el.tagName === 'DL' && el.classList.contains('sw-rows--squad') && inTree(summary.root, el)).length === 1,
    `строк игроков ${treeRows(summary.root).filter((row) => row.classList.contains('sw-squad-row')).length}, из них скрытых ${treeRows(summary.root).filter((row) => row.classList.contains('sw-squad-row') && row.hidden).length}`,
  );
  summary.root.hidden = true;
}
{
  // «Провал» (fail): Таймер истёк — живые потеряны, погибший остаётся «Погиб».
  const fail = buildFailScreen(cardsL, fixtureHandlers);
  fail.root.hidden = true;
  fail.setData(squadData('fail'));
  checkSquadScreen(fail, 'L12 «Провал»:', {
    visible: 3,
    rows: [
      { player: 'Игрок 1', contains: [cardsL[1].shortName, 'Убито 12', 'Потерян'] },
      { player: 'Игрок 2', contains: ['Погиб'] },
      { player: 'Игрок 3', contains: [cardsL[3].shortName, 'Потерян'] },
    ],
  });
  fail.root.hidden = true;
}
{
  // Сингл-контракт: players нет (outcomeDataOf отдаёт его только Отряду ≥ 2) —
  // прежний вид: строки игроков скрыты, «Класс»/«Убито» показаны.
  const death = buildDeathScreen(cardsL, fixtureHandlers);
  death.root.hidden = true;
  death.setData({ ...squadData('death'), players: undefined });
  check(
    'L13 «Смерть» сингл (players нет): строк игроков не видно, «Класс» и «Убито» Ведущего на месте',
    treeRows(death.root).filter((row) => row.classList.contains('sw-squad-row')).every((row) => row.hidden) &&
      treeRowOf(death.root, 'Класс')?.hidden === false &&
      treeRowOf(death.root, 'Убито')?.hidden === false,
    `видимых строк игроков ${treeRows(death.root).filter((row) => row.classList.contains('sw-squad-row') && !row.hidden).length}`,
  );
  // SUMWOLF-320: КОД причины события playerHit → строка исхода (deathCauseText).
  // Вид врага в shot:/melee: в строку не раскрывается; нет кода/код неизвестен —
  // прежняя общая строка бит в бит.
  const causeTextOf = (code) => {
    death.setData({ ...squadData('death'), players: undefined, deathCause: code });
    return (
      all((el) => el.classList.contains('sw-death-cause-value'))
        .filter((el) => inTree(death.root, el))[0]?.textContent.trim() ?? null
    );
  };
  check(
    'L14 коды причин → строки исхода: fall, shot:, melee:, fire-aura, puppeteer, perseus-refusal (SUMWOLF-320)',
    causeTextOf('fall') === 'Падение с высоты' &&
      causeTextOf('shot:soldier') === 'Огонь противника' &&
      causeTextOf('melee:raider') === 'Ближний бой противника' &&
      causeTextOf('fire-aura') === 'Аура огня' &&
      causeTextOf('puppeteer') === 'Психический удар Кукловода' &&
      causeTextOf('perseus-refusal') === 'Отказ «Персея»',
    `fall «${causeTextOf('fall')}», shot «${causeTextOf('shot:soldier')}», melee «${causeTextOf('melee:raider')}», fire-aura «${causeTextOf('fire-aura')}», puppeteer «${causeTextOf('puppeteer')}», perseus «${causeTextOf('perseus-refusal')}»`,
  );
  check(
    'L15 без кода и неизвестный код — прежняя общая строка бит в бит («Огонь противника»)',
    causeTextOf(undefined) === 'Огонь противника' && causeTextOf('laser') === 'Огонь противника',
    `нет кода «${causeTextOf(undefined)}», чужой код «${causeTextOf('laser')}»`,
  );
  death.root.hidden = true;
}

// ============================================================================
// SUMWOLF-246 (NB). Сетевое лобби по канону DESIGN v1.5.8 §4.13 на том же
// бандле (lib entry netlobby): экран собирается сам, состояния ведут сеттеры
// контракта волны 5 (setRoom/setStatus/setBusy/setStartEnabled) и добавки
// канона (setRole/setOwnSeat/setPhase). Мини-DOM CSS не применяет — состав,
// блокировки и тексты проверяет здесь, вёрстку — дампы tmp/render-246/ и
// скриншоты playwright (SUMWOLF-13, браузерная вёрстка — e2e).
// Плашки сети §4.12.2 (view.ts) — тексты/цвета/сроки по канону.
// ============================================================================
console.log('\n== NB. Сетевое лобби по канону §4.13 и плашки сети §4.12.2 (SUMWOLF-246) ==');
{
  const calls = { create: [], join: [], start: 0, back: 0 };
  const screen = buildNetLobbyScreen({
    cards: cardsL,
    sounds: soundsStub,
    create: (relayUrl, seats, classId) => calls.create.push([relayUrl, seats, classId]),
    join: (relayUrl, code, classId) => calls.join.push([relayUrl, code, classId]),
    start: () => {
      calls.start += 1;
    },
    back: () => {
      calls.back += 1;
    },
  });
  const of = (pred) => all((el) => pred(el)).filter((el) => inTree(screen.root, el));
  const btn = (text) => of((el) => el.tagName === 'BUTTON' && el.textContent.trim() === text)[0];
  const field = (label) => of((el) => el.tagName === 'INPUT' && el.getAttribute('aria-label') === label)[0];
  const statusNode = of((el) => el.classList.contains('sw-net-status'))[0];
  const dump = (name) => {
    // Дамп вёрстки (мини-DOM без CSS): дерево экрана в HTML-виде для
    // art-director/revizora — tmp/render-246/ вне репо (gitignore).
    const html = (node, depth) => {
      const pad = '  '.repeat(depth);
      const attrs = [
        node.id ? ` id="${node.id}"` : '',
        node.className ? ` class="${node.className}"` : '',
        ...[...(node._attrs ?? new Map())]
          .filter(([key]) => !['id', 'class'].includes(key))
          .map(([key, value]) => ` ${key}="${value}"`),
        node.hidden ? ' hidden' : '',
        node.disabled === true ? ' disabled' : '',
      ].join('');
      const inner = node._children
        .map((child) => (child instanceof FakeElement ? html(child, depth + 1) : `${'  '.repeat(depth + 1)}${child.data}`))
        .join('\n');
      return `${pad}<${node.tagName.toLowerCase()}${attrs}>${inner === '' ? '' : `\n${inner}\n${pad}`}</${node.tagName.toLowerCase()}>`;
    };
    writeFileSync(resolve(ROOT, 'tmp', 'render-246', `${name}.html`), html(screen.root, 0));
  };
  mkdirSync(resolve(ROOT, 'tmp', 'render-246'), { recursive: true });
  screen.root.hidden = false;
  const RELAY = 'ws://localhost:8099/relay'; // дефолт точки сборки на странице смоука
  screen.setRelayUrl(RELAY);

  // NB1 idle (§4.13.2): форма редактируется, режим «Создание».
  const cards = of((el) => el.classList.contains('sw-card'));
  const seatNums = of((el) => el.classList.contains('sw-net-num'));
  check(
    'NB1 idle: рейл-список из семи классов, выбран первый, roving tabindex',
    of((el) => el.getAttribute('role') === 'listbox').length === 1 &&
      cards.length === 7 &&
      cards[0]?.getAttribute('aria-selected') === 'true' &&
      cards[0]?.tabIndex === 0 &&
      cards[1]?.tabIndex === -1,
    `карточек ${cards.length}, tabindex ${cards.map((c) => c.tabIndex).join('')}`,
  );
  check(
    'NB2 idle: режим «Создание» — число мест 2..5 сегментом, aria-pressed у 2',
    seatNums.map((b) => b.textContent).join('') === '2345' &&
      seatNums[0]?.getAttribute('aria-pressed') === 'true' &&
      seatNums[3]?.getAttribute('aria-pressed') === 'false' &&
      of((el) => el.classList.contains('sw-net-modes'))[0]?.hidden === false,
    `места ${seatNums.map((b) => b.textContent).join('/')}`,
  );
  // Селектор Сложности Хоста (SUMWOLF-300 Ф4, v4 StartMsg.difficulty) — тот же
  // сегментированный вид §4.13.1, что у Рейда и числа мест: данные — sync
  // DIFFICULTY_ORDER с именами ui/types.ts, дефолт DIFFICULTY_DEFAULT
  // («Глубина»); localStorage сетевой выбор НЕ читает (хост решает явно).
  const diffNums = of((el) => el.classList.contains('sw-net-diff'));
  check(
    'NB2b idle: селектор Сложности — 4 пресета по DIFFICULTY_ORDER с aria-label, дефолт «Глубина» нажата, геттер — depth',
    diffNums.map((b) => b.textContent).join('|') === 'Окраина|Глубина|Глубокая Пелена|Затмение' &&
      diffNums.every((b, i) => b.getAttribute('aria-pressed') === (i === 1 ? 'true' : 'false')) &&
      diffNums.every((b) => b.getAttribute('aria-label')?.startsWith('Сложность:') === true) &&
      screen.difficultyId() === 'depth',
    `${diffNums.map((b) => b.textContent).join('/')}, pressed ${diffNums.findIndex((b) => b.getAttribute('aria-pressed') === 'true')}`,
  );
  diffNums[3]?.click(); // «Затмение»
  eq('NB2c выбор «Затмение»: aria-pressed переехал, геттер отдаёт id пресета', `${diffNums[3]?.getAttribute('aria-pressed')}/${screen.difficultyId()}`, 'true/eclipse');
  diffNums[1]?.click(); // хост смоука играет по дефолту — вернулись к «Глубине»
  eq('NB2d возврат к «Глубине»: геттер — depth', screen.difficultyId(), 'depth');
  check(
    'NB3 idle (production-бандл): поле релея скрыто целиком (блок), значение в модели, вместо поля — справка',
    field('Адрес релея') !== undefined &&
      field('Код комнаты') !== undefined &&
      field('Адрес релея')._parent?.hidden === true &&
      field('Адрес релея').value === RELAY &&
      of((el) => el.classList.contains('sw-net-relay-note'))[0]?.hidden === false,
    `блок поля hidden ${field('Адрес релея')?._parent?.hidden}, значение «${field('Адрес релея')?.value}»`,
  );
  check(
    'NB4 idle: одна основная кнопка видима («Создать комнату»), «Начать Рейд» disabled, «Назад» есть',
    btn('Создать комнату')?.hidden === false &&
      !btn('Создать комнату').disabled &&
      btn('Войти по коду')?.disabled === false &&
      btn('Начать Рейд')?.disabled === true &&
      btn('Назад')?.hidden === false,
    `кнопки: ${['Создать комнату', 'Войти по коду', 'Начать Рейд', 'Назад'].map((t) => `${t}=${btn(t)?.hidden ? 'скрыта' : 'видна'}`).join(', ')}`,
  );
  check(
    'NB5 idle: строка состояния role=status aria-live=polite, обычный тон (без классов тревоги)',
    statusNode?.getAttribute('role') === 'status' &&
      statusNode?.getAttribute('aria-live') === 'polite' &&
      !statusNode.classList.contains('sw-net-status--wait') &&
      !statusNode.classList.contains('sw-net-status--error'),
    `role=${statusNode?.getAttribute('role')}`,
  );
  dump('nb1-idle-create');

  // NB6 смена режима: «Войти» — форма кода, фокус на первое поле (§4.13.1).
  btn('Войти').click();
  check(
    'NB6 «Войти»: блок кода виден, блок создания скрыт, тег «Вход», фокус в поле кода',
    of((el) => el.classList.contains('sw-net-form')).filter((el) => !el.hidden).length === 1 &&
      of((el) => el.classList.contains('sw-net-form')).find((el) => !el.hidden)?.textContent.includes('Код комнаты') === true &&
      of((el) => el.classList.contains('sw-chip')).find((el) => el.textContent === 'Вход') !== undefined &&
      document.activeElement === field('Код комнаты'),
    `видимых форм ${of((el) => el.classList.contains('sw-net-form')).filter((el) => !el.hidden).length}`,
  );
  // Ввод «abc-def» голосом: капс, алфавит, группировка — событие input (§4.13.1).
  const codeInput = field('Код комнаты');
  codeInput.value = 'ab -';
  codeInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
  eq('NB7 ввод «ab -» → «AB» (капс, без пробелов и дефиса)', codeInput.value, 'AB');
  codeInput.value = 'abc-def';
  codeInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
  eq('NB8 ввод «abc-def» → «ABC-DEF» (дефис после третьего)', codeInput.value, 'ABC-DEF');
  dump('nb2-idle-join');
  btn('Войти по коду').click();
  eq('NB9 «Войти по коду» отдал релей, код и класс места (Воин Ордена — первая карточка)', JSON.stringify(calls.join), JSON.stringify([[RELAY, 'ABC-DEF', cardsL[0].id]]));

  // NB10 создание комнаты (§4.13.1): «Создать» — слушатель точки сборки.
  btn('Создать').click();
  seatNums[2]?.click(); // 4 места в Отряде
  cards[2]?.click(); // Разведчик
  btn('Создать комнату').click();
  eq('NB10 «Создать комнату» отдал релей, число мест и класс выбранной карточки', JSON.stringify(calls.create), JSON.stringify([[RELAY, 4, cardsL[2].id]]));

  // NB11 connecting (§4.13.2): блокировки, «Назад» доступен, тон amber.
  screen.setBusy(true);
  screen.setStatus('Подключение к релею…');
  const railEl = of((el) => el.getAttribute('role') === 'listbox')[0];
  check(
    'NB11 connecting: рейл aria-disabled, карточки кроме выбранной — «призрак», ввода заблокированы, «Назад» жив',
    railEl?.getAttribute('aria-disabled') === 'true' &&
      cards.filter((c) => c.classList.contains('sw-card--ghost')).length === 6 &&
      cards[2]?.classList.contains('sw-card--ghost') === false &&
      field('Код комнаты').disabled === true &&
      btn('Создать комнату').disabled === true &&
      btn('Войти по коду').disabled === true &&
      btn('Назад').disabled === false &&
      statusNode.classList.contains('sw-net-status--wait') &&
      statusNode.textContent === 'Подключение к релею…',
    `призраков ${cards.filter((c) => c.classList.contains('sw-card--ghost')).length}, статус «${statusNode.textContent}»`,
  );

  // NB12 комната хоста (§4.13.2): код, строки мест по размеру, причина ожидания.
  screen.setBusy(false);
  screen.setStatus('');
  screen.setRoom({ code: 'ABCDEF', seats: [cardsL[2].id, null, null, null] });
  const roomRows = of((el) => el.classList.contains('sw-net-seat'));
  const roomCode = of((el) => el.classList.contains('sw-net-code'))[0];
  check(
    'NB12 комната хоста: тег «Хост», код «ABC-DEF» в углублении, четыре строки мест по размеру комнаты',
    of((el) => el.classList.contains('sw-chip')).find((el) => el.textContent === 'Хост') !== undefined &&
      roomCode?.textContent === 'ABC-DEF' &&
      roomRows.length === 4 &&
      roomRows.every((row) => row.classList.contains('sw-bevel-in')),
    `строк ${roomRows.length}, код «${roomCode?.textContent}»`,
  );
  check(
    'NB13 место 0 занято Разведчиком («Готов»), места 1–3 свободны («Пусто»/«Ждёт», знак «—»), тегов «Вы» нет',
    roomRows[0]?.textContent.includes('Место 0') === true &&
      roomRows[0]?.textContent.includes(cardsL[2].shortName) === true &&
      roomRows[0]?.textContent.includes('Готов') === true &&
      roomRows[0]?.classList.contains('sw-seat--ready') === true &&
      roomRows[1]?.textContent.includes('Пусто') === true &&
      roomRows[1]?.textContent.includes('Ждёт') === true &&
      roomRows[1]?.classList.contains('sw-seat--free') === true &&
      of((el) => el.classList.contains('sw-net-face-empty')).length === 3 &&
      of((el) => el.classList.contains('sw-net-you')).every((el) => el.hidden),
    `строка 0 «${roomRows[0]?.textContent}» | строка 1 «${roomRows[1]?.textContent}» | «Вы»: ${of((el) => el.classList.contains('sw-net-you')).map((el) => String(el.hidden)).join(',')}`,
  );
  check(
    'NB14 хост ждёт состав: «Начать Рейд» видима и disabled, статус — счёт занятых мест (amber)',
    btn('Начать Рейд')?.hidden === false &&
      btn('Начать Рейд')?.disabled === true &&
      btn('Начать Рейд')?.getAttribute('aria-disabled') === 'true' &&
      btn('Создать комнату')?.hidden === true &&
      statusNode.textContent === 'Ожидание игроков: занято 1 из 4' &&
      statusNode.classList.contains('sw-net-status--wait'),
    `статус «${statusNode.textContent}»`,
  );
  check('NB15 размер комнаты нельзя менять после create: число мест заблокировано', seatNums.every((b) => b.disabled === true), seatNums.map((b) => String(b.disabled)).join(''));
  check(
    'NB15b комната хоста: Сложность заблокирована «как класс» и Рейд (§4.13.2), выбор сохранён',
    diffNums.every((b) => b.disabled === true) && diffNums[1]?.getAttribute('aria-pressed') === 'true',
    diffNums.map((b) => String(b.disabled)).join(''),
  );
  dump('nb3-host-room-waiting');

  // NB16 состав полон (§4.13.2): «Отряд собран — можно начинать».
  screen.setRoom({ code: 'ABCDEF', seats: [cardsL[2].id, cardsL[6].id, cardsL[4].id, null] });
  screen.setStartEnabled(false);
  eq('NB16 занято 3 из 4: статус называет причину', statusNode.textContent, 'Ожидание игроков: занято 3 из 4');
  screen.setRoom({ code: 'ABCDEF', seats: [cardsL[2].id, cardsL[6].id, cardsL[4].id, cardsL[1].id] });
  screen.setStartEnabled(true);
  check(
    'NB17 состав полон: «Отряд собран — можно начинать», «Начать Рейд» активна и зовёт слушателя',
    statusNode.textContent === 'Отряд собран — можно начинать' &&
      !statusNode.classList.contains('sw-net-status--wait') &&
      btn('Начать Рейд')?.disabled === false,
    `статус «${statusNode.textContent}»`,
  );
  btn('Начать Рейд').click();
  eq('NB18 «Начать Рейд» → слушатель точки сборки (состав подтверждён)', calls.start, 1);
  dump('nb4-host-room-full');

  // NB19 reconnecting (§4.13.2): состав и код не очищаются, действия заблокированы.
  screen.setPhase('reconnecting');
  screen.setStatus('Соединение потеряно — переподключение…');
  check(
    'NB19 reconnecting: код и строки на месте, основные действия заблокированы, «Назад» доступен',
    roomCode?.textContent === 'ABC-DEF' &&
      of((el) => el.classList.contains('sw-net-seat')).length === 4 &&
      btn('Начать Рейд')?.disabled === true &&
      btn('Назад')?.disabled === false &&
      statusNode.classList.contains('sw-net-status--wait'),
    `строк ${of((el) => el.classList.contains('sw-net-seat')).length}`,
  );

  // NB20 гость (§4.13.2): своя строка и «Ожидание хоста», «Начать Рейд» нет.
  screen.setPhase('room');
  screen.setBusy(false);
  screen.setStatus('');
  screen.setRole('guest');
  screen.setOwnSeat(1);
  check(
    'NB20 гость: тег «Гость», «Ожидание хоста» вместо основной кнопки, своя строка с «Вы»',
    of((el) => el.classList.contains('sw-chip')).find((el) => el.textContent === 'Гость') !== undefined &&
      of((el) => el.classList.contains('sw-net-waiting'))[0]?.hidden === false &&
      btn('Начать Рейд')?.hidden === true &&
      of((el) => el.classList.contains('sw-net-you')).find((el) => !el.hidden) !== undefined &&
      of((el) => el.classList.contains('sw-net-guest-note'))[0]?.hidden === false &&
      of((el) => el.classList.contains('sw-net-seat'))[0]?.textContent.includes('Место 1') === true,
    `строк ${of((el) => el.classList.contains('sw-net-seat')).length}`,
  );
  eq('NB21 статус гостя: место и ожидание хоста', statusNode.textContent, 'Вы в комнате — Игрок 2. Ожидание хоста');
  check(
    'NB21b гость: селектора Сложности нет — справка «Сложность выбирает хост» (как «Рейд выбирает хост», §4.13.2)',
    diffNums[0]?._parent?._parent?.hidden === true &&
      of((el) => el.classList.contains('sw-net-diff-note'))[0]?.hidden === false &&
      of((el) => el.classList.contains('sw-net-diff-note'))[0]?.textContent === 'Сложность выбирает хост',
    `поле hidden ${diffNums[0]?._parent?._parent?.hidden}, справка «${of((el) => el.classList.contains('sw-net-diff-note'))[0]?.textContent}»`,
  );
  dump('nb5-guest-room');

  // NB22 терминальный отказ (§4.13.2): причина role=alert pelena4, ввод снова редактируется.
  screen.setRole(null);
  screen.setStatus('Хост исключил вас из комнаты');
  screen.setPhase('terminal');
  check(
    'NB22 терминальный отказ: role=alert, тон pelena4, форма снова редактируется, состав снят',
    statusNode.getAttribute('role') === 'alert' &&
      statusNode.classList.contains('sw-net-status--error') &&
      statusNode.textContent === 'Хост исключил вас из комнаты' &&
      of((el) => el.classList.contains('sw-net-form')).filter((el) => !el.hidden).length === 1 &&
      btn('Создать комнату')?.disabled === false &&
      btn('Назад')?.disabled === false,
    `статус «${statusNode.textContent}»`,
  );
  dump('nb6-terminal');
  btn('Назад').click();
  eq('NB23 «Назад» — слушатель выхода из комнаты (экранная машина ведёт меню)', calls.back, 1);

  // NB24 фокус не перехватывается сетью: setRoom/setStatus фокус не двигают.
  btn('Создать комнату').click();
  screen.setBusy(true);
  screen.setRoom({ code: 'ABCDEF', seats: [cardsL[0].id, null] });
  screen.setBusy(false);
  check(
    'NB24 асинхронные ответы сети фокус не перехватывают',
    document.activeElement === btn('Создать комнату') ||
      of((el) => el.classList.contains('sw-net-seat')).length === 2,
    `activeElement ${(document.activeElement?.textContent ?? '?').slice(0, 20)}`,
  );

  // NB25 копирование кода (§4.13.1): Clipboard API недоступен — ложного успеха
  // нет: код выделяется (среда без Selection — только подсказка) и подпись
  // «Скопируйте код вручную», строка состояния объявляет результат.
  screen.setPhase('idle');
  screen.setRole('guest');
  screen.setOwnSeat(0);
  const copy = btn('Копировать код');
  copy?.click();
  check(
    'NB25 копирование без Clipboard API: «Скопируйте код вручную», статус объявил результат',
    copy?.textContent === 'Скопируйте код вручную' &&
      statusNode.textContent.includes('Скопируйте код вручную') &&
      statusNode.getAttribute('role') === 'status',
    `кнопка «${copy?.textContent}», статус «${statusNode.textContent}»`,
  );

  // NB26–NB30 плашки сети (§4.12.2): тексты, цвета частей, сроки канона.
  const link = netLinkRow();
  const replay = netReplayRow();
  const desync = netDesyncRow();
  const deny = netDenyRow();
  // Место 0 — маркировка misp2 (§2.10): цифра места не сливается с amber фразы.
  const request = pauseRequestRow(0);
  const colorOf = (row) => row.parts?.map((p) => p.color).join('/') ?? String(row.color);
  check(
    'NB26 «Соединение потеряно — переподключение…» и «Реплей — догоняем Рейд»: amber, маркер, срок состояния + 96',
    link.text === 'Соединение потеряно — переподключение…' &&
      link.color === P.AMBER &&
      link.marker === true &&
      replay.text === 'Реплей — догоняем Рейд' &&
      replay.color === P.AMBER &&
      NET_STATE_TAIL_TICKS === MSG_TICKS,
    `«${link.text}» «${replay.text}»`,
  );
  check(
    'NB27 «Расхождение — Рейд пересобран»: «Расхождение» pelena4, остальное g7',
    desync.text === 'Расхождение — Рейд пересобран' &&
      desync.parts?.length === 2 &&
      desync.parts[0]?.color === P.PELENA4 &&
      desync.parts[1]?.color === P.G7,
    colorOf(desync),
  );
  check(
    'NB28 «Отказ хоста» g7 (96 тиков) и «Игрок 1 просит паузу» amber с цифрой места misp2',
    deny.text === 'Отказ хоста' &&
      deny.color === P.G7 &&
      request.text === 'Игрок 1 просит паузу' &&
      request.color === P.AMBER &&
      request.parts?.[1]?.text === '1' &&
      request.parts?.[1]?.color === P.MISP2 &&
      request.parts?.[0]?.color !== request.parts?.[1]?.color,
    `«${deny.text}» | «${request.text}» (${colorOf(request)})`,
  );
  eq('NB29 сроки канона: P2 (гибель/отключение/расхождение/просьба) 180 тиков, P1 96', `${MSG_LOST_TICKS}/${MSG_TICKS}`, '180/96');
  screen.root.hidden = true;
}

// ============================================================================
// SUMWOLF-334/303. Ленивый чанк лобби: отказ сборки, очередь статусов.
// Вторая/третья экранная машина (mountScreens бандла screens) — у точки
// сборки main.ts лобби уже собрано (N0), а once-гвардия живёт до конца
// страницы: отказ и повтор проверяются на СВОЁМ экземпляре. Мок-отказ —
// пробой netlobby-probe (mode fail): сборка экрана бросает — тот же catch
// screens.ts, что и при отказе сети. Хелперы скоупятся по корню своего
// экземпляра: остальные (state/uiText/button) сканируют весь документ, где
// у main.ts всё уже проверено.
// ============================================================================
console.log('\n== NL. Отказ чанка лобби и очередь статусов (SUMWOLF-334/303) ==');
{
  const nl = log.netlobby;
  /** Корень экземпляра экранной машины — последний собранный .sumwolf-ui. */
  const lastUiRoot = () => all((el) => el.classList.contains('sumwolf-ui'))[all((el) => el.classList.contains('sumwolf-ui')).length - 1];
  const frameNL = document.createElement('div');
  document.body.appendChild(frameNL);
  const screensNL = mountScreens(frameNL);
  const rootNL = lastUiRoot();
  const inRootNL = (el) => inTree(rootNL, el);
  const lobbyNL = screensNL.netLobby;
  const shellNL = () => lobbyNL.root; // до сборки чанка — оболочка
  const noticesNL = (cls) => all((el) => el.classList.contains(cls)).filter((el) => inTree(shellNL(), el));
  const viewsIn = (rootEl) => all((el) => el.classList.contains('sw-netlobby-view')).filter((el) => inTree(rootEl, el));

  // Очередь ДО сборки (SUMWOLF-303): конфигурация релея + статусы прошлого
  // показа, которые после отказа чанка устарели. Журнал применений — с нуля:
  // в нём остался setRelayUrl сборки main.ts (N0).
  nl.applied.length = 0;
  lobbyNL.setRelayUrl('ws://queued.example:8099/relay');
  lobbyNL.setStatus('Рейд окончен — создайте новую комнату или войдите по коду');
  lobbyNL.setRoom({ code: 'ABC-DEF', seats: [null, null] });
  lobbyNL.setStartEnabled(true);

  nl.mode = 'fail';
  screensNL.showNetLobby();
  check(
    'NL1 показ до сборки: оболочка со строкой ожидания, отказа ещё нет',
    noticesNL('sw-notice').some((n) => n.textContent.includes('Сборка лобби…')) && noticesNL('sw-notice--error').length === 0,
    `замечаний в оболочке ${noticesNL('sw-notice').length}`,
  );
  await settle();
  const errNL = noticesNL('sw-notice--error');
  eq(
    'NL2 отказ чанка — сообщение об ошибке в оболочке, не молчаливое «Сборка лобби…» (SUMWOLF-334)',
    errNL.length === 1 ? errNL[0]?.textContent.trim() : `строк отказа ${errNL.length}`,
    'Не удалось собрать лобби. Проверь соединение и попробуй снова',
  );
  eq('NL2b строка отказа — role="alert" (тон строки состояния §4.13.2)', errNL[0]?.getAttribute('role'), 'alert');
  {
    // Фактический отступ подсказки — 8 px зазора оболочки (§4.13.2 v1.5.26):
    // у .sw-shell-hint своего margin-top больше нет (он давал фактические
    // 16 px), зазор gap: 8px — у .sw-netlobby/.sw-difficulty. Мини-DOM CSS не
    // применяет и styleSheets не имеет — правила читаем из текста <style>.
    const css = document.getElementById('sumwolf-ui-styles')?.textContent ?? '';
    const hintRule = /\.sw-shell-hint\s*\{[^}]*\}/.exec(css)?.[0] ?? '(правила нет)';
    const gapRule = /[^{}]*\.sw-netlobby,[^{]*\{[^}]*\}/.exec(css)?.[0] ?? '(нет)';
    const hintIn = all((el) => el.classList.contains('sw-shell-hint')).some((el) => inTree(shellNL(), el));
    check(
      'NL2c подсказка выхода под отказом: Esc — назад; повтор — при новом входе; отступ 8 px — зазором оболочки',
      hintIn &&
        !hintRule.includes('margin-top') &&
        gapRule.includes('gap: 8px'),
      `подсказка ${hintIn}, правило: ${hintRule}, зазор: ${gapRule.slice(0, 64)}`,
    );
  }
  eq('NL2d экран при отказе не собран: игрок не остаётся с полупустой оболочкой', viewsIn(rootNL).length, 0);
  eq('NL2e catch прошёл: мок-отказ засчитан, промис сброшен', nl.failures, 1);
  eq('NL2f очередь статусов чистится при отказе (SUMWOLF-303)', nl.applied.length, 0);

  // Повтор при новом показе: механика промиса прежняя — оболочка снова
  // показывает ожидание, сборка идёт заново, статусы прошлого показа не
  // всплывают (очередь чистил catch), конфигурация релея — из модели обёртки.
  screensNL.show('menu');
  nl.mode = 'ok';
  nl.applied.length = 0;
  screensNL.showNetLobby();
  check(
    'NL3 новый показ после отказа: снова «Сборка лобби…» (отказ не переживает show)',
    noticesNL('sw-notice').some((n) => n.textContent.includes('Сборка лобби…')) && noticesNL('sw-notice--error').length === 0,
    `замечаний ${noticesNL('sw-notice').length}, отказов ${noticesNL('sw-notice--error').length}`,
  );
  await settle();
  eq('NL3b повтор собрал экран: оболочка сменилась лобби', viewsIn(rootNL).length, 1);
  eq(
    'NL4 повторная сборка применила ТОЛЬКО конфигурацию релея — статусы прошлого показа не всплыли (SUMWOLF-303)',
    JSON.stringify(nl.applied),
    JSON.stringify(['setRelayUrl']),
  );
  {
    const statusNL = all((el) => el.classList.contains('sw-net-status')).filter(inRootNL)[0];
    const fieldNL = all((el) => el.tagName === 'INPUT' && el.getAttribute('aria-label') === 'Адрес релея').filter(inRootNL)[0];
    const startNL = all((el) => el.tagName === 'BUTTON' && el.textContent.trim() === 'Начать Рейд').filter(inRootNL)[0];
    const rowsNL = all((el) => el.classList.contains('sw-net-seat')).filter(inRootNL);
    check(
      'NL5 устаревшие статусы не видны: idle-статус, «Начать Рейд» заблокирована, строк комнаты нет; релей — из модели',
      statusNL?.textContent.trim() === 'Создайте комнату или войдите по коду' &&
        startNL?.disabled === true &&
        rowsNL.length === 0 &&
        fieldNL?.value === 'ws://queued.example:8099/relay',
      `статус «${statusNL?.textContent.trim()}», старт disabled=${startNL?.disabled}, строк ${rowsNL.length}, релей ${fieldNL?.value}`,
    );
  }

  // SUMWOLF-303: бросающий сеттер очереди не обрывает drain и не выдаёт себя
  // за отказ чанка — иначе catch показал бы ошибку на УЖЕ собранном экране
  // (и разрушил бы его mount'ом сообщения об отказе). setRelayUrl в очередь
  // больше не встаёт (модель — единственный источник, применение в drain
  // одно) — бросающий сеттер сценария setStatus.
  nl.mode = 'setter-throws';
  const buildsBeforeNL6 = nl.builds; // сборки main.ts (N0) и NL-экземпляров уже были
  const frameNL2 = document.createElement('div');
  document.body.appendChild(frameNL2);
  const screensNL2 = mountScreens(frameNL2);
  const rootNL2 = lastUiRoot();
  const inRootNL2 = (el) => inTree(rootNL2, el);
  const errInNL2 = () => all((el) => el.classList.contains('sw-notice--error')).filter(inRootNL2);
  screensNL2.netLobby.setStatus('Рейд окончен — создайте новую комнату или войдите по коду'); // встанет в очередь (чанк не собран)
  screensNL2.netLobby.setRelayUrl('ws://throwing.example:8099/relay'); // ТОЛЬКО модель: применение — в drain
  nl.applied.length = 0;
  screensNL2.showNetLobby();
  await settle();
  const viewNL2 = viewsIn(rootNL2);
  check(
    'NL6 бросающий сеттер очереди изолирован: экран собран, отказа в оболочке нет (SUMWOLF-303)',
    viewNL2.length === 1 && errInNL2().length === 0 && nl.builds === buildsBeforeNL6 + 1,
    `корней ${viewNL2.length}, отказов в оболочке ${errInNL2().length}, сборок ${nl.builds} (до — ${buildsBeforeNL6})`,
  );
  {
    const fieldNL2 = all((el) => el.tagName === 'INPUT' && el.getAttribute('aria-label') === 'Адрес релея').filter(inRootNL2)[0];
    eq(
      'NL7 конфигурация релея применена следом из модели — бросок очереди её не потерял',
      fieldNL2?.value,
      'ws://throwing.example:8099/relay',
    );
  }
  eq(
    'NL8 drain применил бросившийся сеттер очереди и модель релея ЕДИНОЖДЫ (setRelayUrl из очереди больше не дублируется)',
    JSON.stringify(nl.applied),
    JSON.stringify(['setStatus', 'setRelayUrl']),
  );
  nl.mode = 'ok';
}

// ============================================================================
// SUMWOLF-334 (дополнение NL). Отказ чанка «Сложности» — та же ленивая
// механика на СВОЁМ экземпляре экранной машины и СВОЕЙ пробе
// (difficulty-probe): у чанка свой динамический import, у точки сборки —
// свой прогрев (Е.9), который здесь и приводит отказ до оболочки. Канон-имя
// шага §4.5.1 («Сложность») — в строке отказа; повтор при новом показе
// собирает экран (механика промиса — reset в onShow).
// ============================================================================
console.log('\n== ND. Отказ чанка «Сложности» и повтор сборки (SUMWOLF-334) ==');
{
  const d = log.difficulty;
  const frameND = document.createElement('div');
  document.body.appendChild(frameND);
  const screensND = mountScreens(frameND); // прогрев чанка стартует маунтом (Е.9)
  const rootND = all((el) => el.classList.contains('sumwolf-ui'))[all((el) => el.classList.contains('sumwolf-ui')).length - 1];
  const inRootND = (el) => inTree(rootND, el);
  const noticesND = (cls) => all((el) => el.classList.contains(cls)).filter(inRootND);
  const viewsND = () => all((el) => el.classList.contains('sw-difficulty-view')).filter(inRootND);

  d.mode = 'fail';
  await settle(); // прогрев доводит сборку до мок-отказа и shell.fail
  // Отказ читаем В ОБОЛОЧКЕ до показа: show('difficulty') звал бы onShow —
  // reset и ПОВТОРНУЮ сборку (механика промиса), и отказ был бы прогнан дважды.
  const errND = noticesND('sw-notice--error');
  eq(
    'ND1 отказ чанка — строка называет шаг канон-именем §4.5.1',
    errND.length === 1 ? errND[0]?.textContent.trim() : `строк отказа ${errND.length}`,
    'Не удалось собрать экран «Сложность». Проверь соединение и попробуй снова',
  );
  eq('ND1b строка отказа — role="alert" (тон строки состояния §4.13.2)', errND[0]?.getAttribute('role'), 'alert');
  check(
    'ND1c подсказка выхода под отказом — единственная, в своей оболочке',
    noticesND('sw-shell-hint').length === 1,
    noticesND('sw-shell-hint').map((el) => el.textContent).join(' | '),
  );
  eq('ND2 экран при отказе не собран', viewsND().length, 0);
  eq('ND3 мок-отказ засчитан (catch прошёл, промис сброшен)', d.failures, 1);

  // Повтор при новом показе: экранная машина сбрасывает оболочку в ожидание и
  // собирает чанк заново — строки пресетов появляются, отказа больше нет.
  d.mode = 'ok';
  screensND.show('menu');
  screensND.show('difficulty');
  await settle();
  const rowsND = all((el) => el.classList.contains('sw-diff-row')).filter(inRootND);
  check(
    'ND4 повтор при новом показе собрал экран: строки пресетов на месте, отказа нет',
    viewsND().length === 1 && rowsND.length === 4 && noticesND('sw-notice--error').length === 0,
    `корней ${viewsND().length}, строк пресетов ${rowsND.length}, отказов ${noticesND('sw-notice--error').length}`,
  );
}

const failed = results.filter((r) => !r.ok);
console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено (исход: ${frames} кадров по 250 мс).`);
for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
process.exitCode = failed.length ? 1 : 0;
