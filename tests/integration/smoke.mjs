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
 *    места 0, состав мест 1..N−1), экземпляр; hitSeat — смертельный урон месту
 *    (damagePlayer, единственный путь к HP = 0);
 *  - sink-probe: лог команд, дошедших до транспорта (то, что вентиль пропустил);
 *  - gate-probe: лог команд, пришедших в вентиль (до его решения);
 *  - gamepad-probe: экземпляр GamepadController — привязать месту пад и дать
 *    ввод лобби (D-крест, A) без Gamepad API (секция H); счётчик поданного
 *    контроллером в padSink — вместе с gate-probe даёт «отброшено padSink».
 * Секция K (SUMWOLF-155) ставит фейковый `navigator.getGamepads` (два пада с
 * id привязок H; исходный дескриптор глобала возвращается в конце) —
 * контроллер опрашивает их сам: команды мест через вентиль, пауза по Start,
 * blur, отключение и возврат пада на другом индексе, негатив padSink.
 *
 * Бандл и пробы пишутся в tmp/ (gitignore): в tests/ остаётся только смоук.
 * Статикой (секция W) проверяется то, что мини-DOM не видит, — CSS-каскад
 * src/ui/styles.ts.
 *
 * Мини-DOM — общий модуль tests/lib/mini-dom.mjs (SUMWOLF-160: тот же DOM нужен
 * сетевой сцене wiring-смоука). Сумма SUMWOLF-160 (волна 5): меню получило
 * «Сетевой Рейд» → сетевое лобби (каркас) и «Назад»; выбор режима не ломает
 * локальный путь — секция N0 до прежнего маршрута, дальше всё как было.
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

mkdirSync(PROBE, { recursive: true });
// Проба Sim принимает ВСЕ аргументы и передаёт их в base как есть: сужение до
// (seed, raid, classId) отбрасывало бы 4-й — состав мест 1..N−1 — и смоук
// всегда видел сингл, каким бы Отряд ни построил main.ts (SUMWOLF-208).
writeFileSync(
  resolve(PROBE, 'sim-probe.ts'),
  `export * from '${ROOT}/src/sim/sim';
import { Sim as BaseSim } from '${ROOT}/src/sim/sim';
import { damagePlayer } from '${ROOT}/src/sim/combat';
import { createRaidMap } from '${ROOT}/src/sim/data/raid-map';
const log = globalThis.__smoke;
export class Sim extends BaseSim {
  constructor(...args) {
    super(...args);
    const [seed, raid, classId, squad] = args;
    log.raids.push({
      sim: this, args, seed, classId, squad,
      mapIsRaidMap: raid !== undefined && JSON.stringify(raid) === JSON.stringify(createRaidMap()),
    });
  }
}
/** Смертельный урон месту: как удар врага в упор (fromX/fromY — центр цели + 1). */
log.hitSeat = (sim, seat, damage) => {
  const s = sim.s; // private в TS, в рантиме — обычное поле
  const p = s.players[seat];
  return damagePlayer(s, p, damage, false, p.x + 1, p.y, false);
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
// Проба геймпадов: экземпляр контроллера — смоуку. Без Gamepad API мини-DOM
// poll() выходит до чтения падов, поэтому привязка, записанная в seats[seat]
// напрямую, живёт; ввод места — emitLobby (то, что даёт pollLobby по фронту
// кнопки). Так смоук занимает места 1..4, не подменяя src/ui.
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
  {
    id: 'UI-2',
    file: 'src/ui/lobby-screen.ts',
    title: 'return стоит посреди сборки: рейл и панель — мёртвый код, onShow падает по TDZ (rail)',
    detect: (code) => {
      const at = code.indexOf('return { root, onShow };');
      return at >= 0 && /\brail\b/.test(code.slice(at));
    },
    patch: (code) =>
      code
        .replace('  return { root, onShow };\n\n', '')
        .replace(/(\n  function onShow\(\): void \{[\s\S]*?\n  \})\n\}\n$/, '$1\n\n  return { root, onShow };\n}\n'),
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
        netlobby: 'src/ui/net-lobby-screen.ts',
        hudview: 'src/ui/hud/view.ts',
        palette: 'src/render/palette.ts',
        raidmap: 'src/sim/data/raid-map.ts',
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.mjs`,
    },
  },
});
const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);

// ============================================================================
const { window, document, canvas, created, step } = installDom({ href: 'http://localhost:5173/' });
await load('main'); // main() исполняется при импорте — сборка игры
const { InputGate } = await load('gate');
const { CLASSES, TIMER } = await load('stats');
const { buildClassCards } = await load('classCards');
const { buildDeathScreen, buildFailScreen, buildSummaryScreen } = await load('outcome');
const { buildNetLobbyScreen } = await load('netlobby');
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
/** Тройка нейтрализации оперативника 0 (commands.ts: move 0, turn 0, курок отпущен) — команды без номера. */
const neutral = [
  { kind: 'move', dir: 0 },
  { kind: 'turn', dir: 0 },
  { kind: 'trigger', held: false },
];
/** Нейтрализация оперативников с номерами: та же тройка с playerId на каждого (SUMWOLF-155, gate.ts). */
const neutralOf = (playerIds) =>
  playerIds.flatMap((playerId) => [
    { kind: 'move', dir: 0, playerId },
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
// SUMWOLF-160 (волна 5). Меню получило третий пункт — «Сетевой Рейд» (сетевое
// лобби — каркас до SUMWOLF-246). Выбор режима не ломает локальный путь: из
// сетевого лобби есть «Назад» и Esc, после них меню ведёт в прежнее лобби, а
// сеть без действия игрока не поднимается (ни сокета, ни сессии).
// ============================================================================
console.log('\n== N0. Сетевой Рейд: выбор режима не ломает локальный путь (SUMWOLF-160) ==');
const netEntry = button('Сетевой Рейд');
check('N0a в меню пункт «Сетевой Рейд» доступен', netEntry !== undefined && !netEntry.disabled);
netEntry.click();
eq('N0b «Сетевой Рейд» → сетевое лобби', state(), 'sw-screen sw-netlobby');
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

console.log('\n== N. Экранная машина: меню → лобби → брифинг ==');
const startButton = button('Начать Рейд');
check('N1 в меню кнопка «Начать Рейд» доступна', startButton !== undefined && !startButton.disabled);
startButton.click();
eq('N2 «Начать Рейд» → лобби Отряда', state(), 'sw-screen sw-lobby');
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
const seatRows = all((el) => el.classList.contains('sw-seat')).filter(inVisibleScreen); // строки мест ЛОББИ (сетевое лобби считает свои — SUMWOLF-160)
check(
  'N6 Enter подтверждает класс места 0: строка места готова (планка + класс)',
  seatRows[0]?.classList.contains('sw-seat--ready') === true &&
    seatRows[0]?.textContent.includes('Штурмовик') === true,
  `место 0: ${seatRows[0]?.className}, «${seatRows[0]?.textContent}»`,
);
check(
  'N6b места 1–4 без Gamepad API ждут: «Нажми A на геймпаде»',
  seatRows.slice(1).every((row) => row.textContent.includes('Нажми A на геймпаде')),
  seatRows.slice(1).map((row) => row.textContent).join(' | '),
);
screenButton('Начать Рейд').click(); // хост (место 0) подтвердил состав — SUMWOLF-151
eq('N7 хост подтвердил Отряд → брифинг', state(), 'sw-screen sw-briefing');
check('N8 брифинг показывает класс места 0', uiText().includes('Штурмовик МИСП'));
const enterButton = button('Вход в пузырь');
check('N9 «Вход в пузырь» разблокирован (setRaidAvailable)', enterButton !== undefined && !enterButton.disabled);

console.log('\n== R. Старт Рейда: «Вход в пузырь» ==');
enterButton.click();
const raid0 = log.raids[0];
eq('R1 создан ровно один Sim', log.raids.length, 1);
eq('R2 сид Рейда — константа точки сборки', raid0?.seed, 20261126);
check('R3 карта — createRaidMap()', raid0?.mapIsRaidMap === true);
eq('R4 класс входит в Sim при создании', raid0?.classId, 'assault');
check('R5 транспорт ровно один, его цель — созданный Sim', log.sinks.length === 1 && log.sinks[0]?.target === raid0?.sim);
eq('R6 экранная машина перешла в game (оверлей скрыт)', state(), 'game');
const spawn0 = pose(0);
const tick0 = snap(0).tick;
step(60);
eq('R7 60 кадров по 1/60 с → тики (fixed 60 Гц)', snap(0).tick - tick0, expectedTicks(60, TICK_MS));
eq('R8 один putImageData на кадр', canvas.puts, 60);
eq('R9 класс оперативника в снапшоте', lead(0).classId, 'assault');
eq('R10 максимум здоровья — класса Штурмовик [К]', lead(0).maxHp, CLASSES.assault.maxHp);
check('R11 Арсенал Штурмовика: «Марсельеза» в слоте 4', lead(0).weapons.some((w) => w.weaponId === 'marseleza' && w.slot === 4));
check('R12 зажатая в меню клавиша не перетекла в Рейд (W держали с N3)', samePose(0, spawn0), showPose(spawn0) + ' → ' + showPose(pose(0)));
check('R13 HUD рисуется: статусбар (строки 160–199) залит', litPixels(160, 200) >= 320 * 40 * 0.9, `${litPixels(160, 200)} из ${320 * 40} px`);
document.body.dispatchEvent(key('keyup', 'KeyW'));

console.log('\n== I. Ввод: клавиатура и мышь идут через вентиль ==');
const moves = () => commands().filter((c) => c.kind === 'move');
const turn0 = () => commands().filter((c) => c.kind === 'turn');
let mark = log.commands.length;
keydown(document.body, 'KeyW');
check('I1 W → в транспорт ушло move 1 + turn 0', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 1 }, { kind: 'turn', dir: 0 }]), commands().slice(mark).map(brief).join(' '));
const beforeMove = pose(0);
step(30);
check('I2 оперативник сдвинулся', !samePose(0, beforeMove), `${showPose(beforeMove)} → ${showPose(pose(0))}`);
mark = log.commands.length;
keyup(document.body, 'KeyW');
check('I3 отпускание W → move 0 + turn 0', JSON.stringify(commands().slice(mark)) === JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'turn', dir: 0 }]));
step(10);
const stopped = pose(0);
step(30);
check('I4 после отпускания оперативник стоит', samePose(0, stopped));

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
mouse('mousemove', { clientX: 100 });
mouse('mousemove', { clientX: 140 });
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

console.log('\n== G. Вентиль: уход из Рейда с зажатой клавишей ==');
keydown(document.body, 'KeyW'); // держим движение…
keydown(document.body, 'Escape'); // …и уходим в паузу (SUMWOLF-7/8: Esc — пауза, не меню)
keyup(document.body, 'Escape');
eq('G1 Esc в Рейде → пауза', state(), 'sw-screen sw-pause');
step(1); // вентиль закрывается на первом же кадре вне 'game'
const neutralizeIndex = log.commands.findIndex(({ cmd }, i) => i > mark && cmd.kind === 'move' && cmd.dir === 0);
check(
  'G2 в транспорт ушла нейтрализация move 0 / turn 0 / курок отпущен',
  JSON.stringify(commands().slice(neutralizeIndex, neutralizeIndex + 3)) === JSON.stringify(neutral),
  commands().slice(neutralizeIndex, neutralizeIndex + 3).map(brief).join(' '),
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
eq('C5 ввод снова доходит до транспорта', JSON.stringify(commands().slice(mark)), JSON.stringify([{ kind: 'move', dir: 0 }, { kind: 'turn', dir: 0 }]));
const angleC = pose(0).angle;
keydown(document.body, 'KeyD');
step(30);
keyup(document.body, 'KeyD');
check('C6 оперативник поворачивается клавишей после «Продолжить»', pose(0).angle !== angleC, `${angleC.toFixed(4)} → ${pose(0).angle.toFixed(4)}`);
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
button('Начать Рейд').click();
eq('P1 лобби: прежний выбор места 0 сохранён', cards[1]?.getAttribute('aria-selected'), 'true');
keydown(document.activeElement, 'Enter');
keyup(document.activeElement, 'Enter');
screenButton('Начать Рейд').click(); // хост подтвердил состав Отряда
eq('P1b хост подтвердил Отряд → брифинг', state(), 'sw-screen sw-briefing');
button('Вход в пузырь').click();
eq('P2 создан новый Sim (старый не переиспользуется)', log.raids.length, 2);
eq('P3 класс тот же — assault', log.raids[1]?.classId, 'assault');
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
eq('O10 «Повторить Рейд» → новый Sim тем же классом', `${log.raids.length}/${log.raids[2]?.classId}/${log.raids[2]?.seed}`, `3/assault/20261126`);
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
// SUMWOLF-208. Лобби отдаёт состав С местом 0 (ScreensHandle.onStartSquad),
// конструктор Sim ждёт классы мест 1..N−1 (sim.ts, state.ts activateSquad).
// До фикса main.ts передавал весь список: «соло» из лобби строило Отряд из
// двух — место 0 и фантом того же класса на Точке входа [1]; гибель места 0
// не была исходом (killOperative: исход — когда погибли все) — меню смерти
// нет, Таймер идёт, движение блокировано. Здесь — путь игрока целиком.
// ============================================================================
console.log('\n== D. Исход death через полный стек: «соло» из лобби — Отряд из одного (SUMWOLF-208) ==');
/** Смертельный удар месту: как атака в упор (репро SUMWOLF-208, B3). */
const killSeat = (index, seat) => log.hitSeat(log.raids[index].sim, seat, 100000);
const seatRowsNow = () => all((el) => el.classList.contains('sw-seat')).filter(inVisibleScreen);
// Класс места 0 — вторая карточка рейла (N4: один шаг ↓ от первой): ожидаемые
// значения D7/D11 — из тех же данных, что читает игра, не из констант (как
// секция H).
const hostCard = buildClassCards()[1];
button('Начать Рейд').click();
eq('D1 меню → лобби', state(), 'sw-screen sw-lobby');
{
  const rows = seatRowsNow();
  check(
    'D2 в лобби только место 0 (подтверждено прежним выбором), места 1–4 свободны',
    rows[0]?.classList.contains('sw-seat--ready') === true &&
      rows[0]?.textContent.includes('Штурмовик') === true &&
      rows.slice(1).every((row) => row.classList.contains('sw-seat--free')),
    rows.map((row) => row.className.replace('sw-seat ', '').trim()).join(' | '),
  );
}
screenButton('Начать Рейд').click();
button('Вход в пузырь').click();
eq('D3 «Вход в пузырь» → game, создан новый Sim', `${state()}/${log.raids.length}`, 'game/4');
eq('D4 конструктор Sim получил 4 аргумента', log.raids[3]?.args.length, 4);
eq('D5 args[3] — классы мест 1..N−1: пуст (в лобби только место 0)', JSON.stringify(log.raids[3]?.squad), '[]');
eq('D6 Отряд в состоянии — один оперативник (snap.players)', snap(3).players.length, 1);
eq('D7 args[2] — класс места 0 (хост): id карточки 1 ростера', log.raids[3]?.classId, hostCard.id);
step(60);
const deathTick = snap(3).tick;
const deathTimer = snap(3).timerRemainMs;
killSeat(3, 0);
step(3);
eq('D8 гибель места 0 → outcome', String(snap(3).outcome), 'death');
eq('D9 маршрут исхода → экран «Оперативник погиб»', state(), 'sw-screen sw-outcome sw-death');
check('D10 заголовок экрана', uiText().includes('Оперативник погиб'));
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
eq(
  'D13 «Повторить Рейд» → новый Sim: args[3] по-прежнему пуст, Отряд из одного',
  `${log.raids.length}/${JSON.stringify(log.raids[4]?.squad)}/${snap(4).players.length}`,
  '5/[]/1',
);
eq('D14 экранная машина снова в game', state(), 'game');

console.log('\n== H. Дыра мест: подтверждены места 0 и 2 при свободном месте 1 — состав уплотняется (SUMWOLF-208) ==');
// Лобби допускает подтверждённое место 2 при свободном месте 1 (пад занял
// место 2 после того, как место 1 освободили по B), а activateSquad нумерует
// Отряд плотно (squad[seat-1]). Точка сборки упорядочивает подтверждённые
// места по номеру и отдаёт места 1..N−1 без пропусков: класс места 2
// становится местом 1, Точка входа — playerSpawns[1].
const cards2 = buildClassCards();
const spawns = createRaidMap().playerSpawns;
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
step(1);
eq('H1 Esc из Рейда → пауза', state(), 'sw-screen sw-pause');
button('В главное меню').click();
step(1);
eq('H2 «В главное меню» → меню', state(), 'sw-screen sw-menu');
button('Начать Рейд').click();
eq('H3 меню → лобби', state(), 'sw-screen sw-lobby');
// Место 2 занимает пад (проба контроллера, см. gamepad-probe): два шага
// D-креста вниз от первой карточки и A — подтвердить. Место 1 никто не занял.
const seat2Class = cards2[2].id;
log.pads.seats[2] = { id: 'smoke-pad-B', index: 0 };
log.pads.emitLobby(2, 'down');
log.pads.emitLobby(2, 'down');
log.pads.emitLobby(2, 'confirm');
{
  const rows = seatRowsNow();
  check(
    'H4 места 0 и 2 готовы, место 1 свободно (дыра)',
    rows[0]?.classList.contains('sw-seat--ready') === true &&
      rows[1]?.classList.contains('sw-seat--free') === true &&
      rows[2]?.classList.contains('sw-seat--ready') === true &&
      rows[2]?.textContent.includes(cards2[2].shortName) === true,
    rows.map((row) => `${row.className.replace('sw-seat ', '').trim()}: «${row.textContent}»`).join(' || '),
  );
}
screenButton('Начать Рейд').click();
eq('H5 хост подтвердил Отряд → брифинг', state(), 'sw-screen sw-briefing');
button('Вход в пузырь').click();
eq('H6 «Вход в пузырь» → game, создан новый Sim', `${state()}/${log.raids.length}`, 'game/6');
eq('H7 args[2] — класс места 0 (хост)', log.raids[5]?.classId, 'assault');
eq('H8 args[3] — классы мест 1..N−1: только класс места 2, без пропусков', JSON.stringify(log.raids[5]?.squad), JSON.stringify([seat2Class]));
eq('H9 Отряд — два оперативника', snap(5).players.length, 2);
{
  const mate = snap(5).players[1];
  check(
    'H10 класс места 2 уехал на место 1 — Точка входа playerSpawns[1]',
    mate?.id === 1 && mate?.classId === seat2Class && mate?.x === spawns[1].x && mate?.y === spawns[1].y,
    `место ${mate?.id}: ${mate?.classId} @ (${mate?.x}, ${mate?.y}); ожидалось 1: ${seat2Class} @ (${spawns[1].x}, ${spawns[1].y})`,
  );
}
// Ввод пада места 2 адресуется оперативнику 1 (padSink: «место → оперативник»
// из того же уплотнения): приёмник места ставит номер МЕСТА (2), а номера 2 в
// Отряде из двух нет — без таблицы команда отбрасывалась бы в sim.
{
  const mark = log.commands.length;
  const before = snap(5).players[1];
  log.pads.channel(2).setMove(1); // стик места 2: вперёд
  eq(
    'H11 команда пада места 2 пришла в транспорт с playerId 1 (номер оперативника, не места)',
    JSON.stringify(commands().slice(mark)),
    JSON.stringify([{ kind: 'move', dir: 1, playerId: 1 }]),
  );
  step(30);
  log.pads.channel(2).setMove(0);
  const after = snap(5).players[1];
  check(
    'H12 оперативник 1 (класс места 2) сдвинулся вводом пада места 2',
    after.x !== before.x || after.y !== before.y,
    `(${before.x.toFixed(4)}, ${before.y.toFixed(4)}) → (${after.x.toFixed(4)}, ${after.y.toFixed(4)})`,
  );
}
// «Повторить Рейд» с дырой (0, 2) — как D13 для «соло»: исход death (погибли
// оба), новый Sim тем же путём — args[3] снова только класс места 2 (первый
// подтверждённый не-нулевой класс), Отряд из двух.
killSeat(5, 0);
killSeat(5, 1);
step(3);
const deathScreen = state();
button('Повторить Рейд').click();
eq(
  'H12b «Повторить Рейд» с дырой (0, 2): экран смерти → новый Sim, args[3] — класс места 2, Отряд из двух',
  `${deathScreen} → ${state()}/${log.raids.length}/${JSON.stringify(log.raids[6]?.squad)}/${snap(6).players.length}`,
  `sw-screen sw-outcome sw-death → game/7/${JSON.stringify([seat2Class])}/2`,
);
// Три подтверждённых места с дырой (0, 2, 3): места 1..N−1 — по возрастанию
// номера, каждый на своей Точке входа подряд.
keydown(document.body, 'Escape');
keyup(document.body, 'Escape');
step(1);
button('В главное меню').click();
step(1);
button('Начать Рейд').click();
eq('H13 снова лобби: места 0 и 2 готовы, место 1 свободно', state(), 'sw-screen sw-lobby');
{
  const rows = seatRowsNow();
  check(
    'H14 подтверждение мест пережило выход в меню: 0 и 2 готовы, 1 свободно',
    [0, 2].every((seat) => rows[seat]?.classList.contains('sw-seat--ready')) && rows[1]?.classList.contains('sw-seat--free') === true,
    rows.map((row) => row.className.replace('sw-seat ', '').trim()).join(' | '),
  );
}
// Третье подтверждённое место — 3 (пад C): один шаг D-креста вниз и A.
log.pads.seats[3] = { id: 'smoke-pad-C', index: 1 };
log.pads.emitLobby(3, 'down');
log.pads.emitLobby(3, 'confirm');
{
  const rows = seatRowsNow();
  check(
    'H15 строки мест: 0, 2, 3 — готовы; 1 — свободно',
    [0, 2, 3].every((seat) => rows[seat]?.classList.contains('sw-seat--ready')) && rows[1]?.classList.contains('sw-seat--free') === true,
    rows.map((row) => row.className.replace('sw-seat ', '').trim()).join(' | '),
  );
}
screenButton('Начать Рейд').click();
eq('H16 хост подтвердил Отряд → брифинг', state(), 'sw-screen sw-briefing');
button('Вход в пузырь').click();
eq('H17 «Вход в пузырь» → game, создан новый Sim', `${state()}/${log.raids.length}`, 'game/8');
eq(
  'H18 args[3] — классы мест 2 и 3 по возрастанию номера',
  JSON.stringify(log.raids[7]?.squad),
  JSON.stringify([seat2Class, cards2[1].id]),
);
eq('H19 Отряд — три оперативника', snap(7).players.length, 3);
{
  const p1 = snap(7).players[1];
  const p2 = snap(7).players[2];
  check(
    'H20 места 1 и 2 — классы мест 2 и 3 на Точках входа [1] и [2]',
    p1?.id === 1 && p1?.classId === seat2Class && p1?.x === spawns[1].x && p1?.y === spawns[1].y &&
      p2?.id === 2 && p2?.classId === cards2[1].id && p2?.x === spawns[2].x && p2?.y === spawns[2].y,
    `место ${p1?.id}: ${p1?.classId} @ (${p1?.x}, ${p1?.y}) | место ${p2?.id}: ${p2?.classId} @ (${p2?.x}, ${p2?.y})`,
  );
}
// Адресация по таблице этого Рейда: место 3 → оперативник 2; место 1 (свободно,
// вне Рейда) — отбрасывается без исключения, как номер вне Отряда в sim.
{
  const mark = log.commands.length;
  log.pads.channel(3).setTurn(1);
  log.pads.channel(1).setTrigger(true); // места 1 в Отряде нет
  eq(
    'H21 команда пада места 3 → playerId 2; команда места 1 (вне Рейда) отброшена',
    JSON.stringify(commands().slice(mark)),
    JSON.stringify([{ kind: 'turn', dir: 1, playerId: 2 }]),
  );
  log.pads.channel(3).setTurn(0);
  log.pads.channel(1).setTrigger(false);
}

// ============================================================================
// SUMWOLF-155. Вентиль ОДИН на все места (ADR-0007 п. 5–6, 8): закрытие
// нейтрализует каждое место, которое через него говорило, место 0 — всегда.
// До фикса gate.close() гасил только место 0: зажатый стик места k переживал
// паузу (в Рейде это страховал контроллер — но его нейтрализация приходила уже
// после ухода из 'game' и вентилем отбрасывалась). Здесь — Рейд из H17 (три
// оперативника: 0 — клавиатура, 1 — пад места 2, 2 — пад места 3) и фейковый
// Gamepad API: два пада с id привязок H, без браузера.
// ============================================================================
console.log('\n== K. Вентиль на все места: пад-заглушки, пауза Start, blur, отключение пада (SUMWOLF-155) ==');
const fakePad = (id, index) => ({
  id,
  index,
  connected: true,
  axes: [0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const padB = fakePad('smoke-pad-B', 0); // место 2 → оперативник 1 (H8–H11)
const padC = fakePad('smoke-pad-C', 1); // место 3 → оперативник 2 (H18–H21)
let padsNow = [padB, padC];
// До этого poll() выходил до чтения падов (navigator без getGamepads): команды
// мест в H шли в каналы напрямую. С API контроллер начинает опрос сам. Исходный
// дескриптор глобала сохраняется и возвращается в конце секции: фейк — только
// на время K, дальше среда смоука как была.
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
const seatPose = (index, seat) => {
  const p = snap(index).players[seat];
  return { x: p.x, y: p.y, angle: p.angle };
};
const moved = (a, b) => a.x !== b.x || a.y !== b.y || a.angle !== b.angle;
const still = (a, b) => !moved(a, b);
const RAID_K = 7; // Рейд из H17
/** Пришедшие в вентиль с номером (клавиатура и мышь идут без номера — не в счёт). */
const gateAddressed = () => log.gateIn.filter((c) => c.playerId !== undefined).length;
// Счётчики пробы на входе в секцию: «подано контроллером» (padOut) против
// «пришло в вентиль с номером» — расхождение = отброшено padSink (K21/K22).
const padOut0 = log.padOut.length;
const gateAddressed0 = gateAddressed();

// Первый опрос с падами: контроллер видит переход активности (его «прошлая»
// активность — false, poll ни разу не дошёл до неё) и переэмиссирует уровни
// мест — с номерами ОПЕРАТИВНИКОВ (1 и 2), а не мест (2 и 3): padSink.
{
  const mark = log.commands.length;
  step(1);
  const got = commands().slice(mark);
  check(
    'K1 опрос с падами: переэмиссия нулевых уровней мест 2 и 3 → вентиль → транспорт с playerId 1 и 2',
    JSON.stringify(got) === JSON.stringify(neutralOf([1, 2])),
    got.map(brief).join(' '),
  );
}
// Стик места 2 вперёд (move), стик места 3 вправо (turn): каждая команда —
// только своему оперативнику; оперативник 0 (клавиатура без ввода) стоит.
stick(padB, 1, -1); // ось Y инвертирована: −1 — вперёд
stick(padC, 0, 1);
const posesK2 = [seatPose(RAID_K, 0), seatPose(RAID_K, 1), seatPose(RAID_K, 2)];
{
  const mark = log.commands.length;
  step(1);
  eq(
    'K2 команды мест за кадр: move 1 → playerId 1, turn 1 → playerId 2 (до шага sim этого кадра)',
    JSON.stringify(commands().slice(mark)),
    JSON.stringify([
      { kind: 'move', dir: 1, playerId: 1 },
      { kind: 'turn', dir: 1, playerId: 2 },
    ]),
  );
}
step(30);
check(
  'K3 двигаются оперативники 1 (место 2) и 2 (место 3), оперативник 0 стоит',
  moved(seatPose(RAID_K, 1), posesK2[1]) && moved(seatPose(RAID_K, 2), posesK2[2]) && still(seatPose(RAID_K, 0), posesK2[0]),
  `0: ${showPose(posesK2[0])} → ${showPose(seatPose(RAID_K, 0))} | 1: ${showPose(posesK2[1])} → ${showPose(seatPose(RAID_K, 1))} | 2: ${showPose(posesK2[2])} → ${showPose(seatPose(RAID_K, 2))}`,
);

// Start пада места 2 — пауза: не команда (зовёт ui), кадр уходит из 'game',
// вентиль закрывается и гасит ВСЕ места: место 0 (без номера, как в сингле) и
// говорившие 1 и 2 — по возрастанию номера.
buttonState(padB, 9, true);
{
  const mark = log.commands.length;
  step(1);
  eq('K4 Start (9) пада места 2 → пауза (колбэк контроллера в ui, не команда)', state(), 'sw-screen sw-pause');
  const got = commands().slice(mark);
  const expected = [
    { kind: 'move', dir: 0 },
    { kind: 'turn', dir: 0 },
    { kind: 'trigger', held: false },
    ...neutralOf([1, 2]),
  ];
  check(
    'K5 вентиль закрылся и нейтрализовал все места: тройка места 0 + тройки оперативников 1 и 2',
    JSON.stringify(got) === JSON.stringify(expected),
    got.map(brief).join(' '),
  );
}
buttonState(padB, 9, false);
const frozenK = snap(RAID_K).tick;
const putsK = canvas.puts;
const posesK6 = [seatPose(RAID_K, 0), seatPose(RAID_K, 1), seatPose(RAID_K, 2)];
step(30);
check('K6 пауза: тики и кадр стоят', snap(RAID_K).tick === frozenK && canvas.puts === putsK, `тик ${snap(RAID_K).tick}, putImageData ${canvas.puts}`);
{
  // Стики всё ещё зажаты, A нажата: в паузе pollRaid не идёт, вентиль закрыт —
  // транспорт молчит (само-нейтрализация контроллера вентилем отброшена: место
  // уже погашено K5).
  const mark = log.commands.length;
  buttonState(padC, 0, true);
  step(5);
  buttonState(padC, 0, false);
  eq('K7 в паузе команды пада не доходят до транспорта (вентиль отсоединён)', log.commands.length - mark, 0);
}
// Игрок отпустил стики под паузей → «Продолжить»: уровни переэмиссируются
// нулевыми — ни одно место не «залипает»; Sim и транспорт те же.
stick(padB, 1, 0);
stick(padC, 0, 0);
{
  const mark = log.commands.length;
  button('Продолжить').click();
  eq('K8 «Продолжить» → game; Рейд тот же (Sim не пересоздан)', `${state()}/${log.raids.length}`, `game/${log.raids.length}`);
  step(30);
  const got = commands().slice(mark);
  check(
    'K9 возврат в game: шесть нулей мест 1 и 2 через reopened-вентиль, ничего больше',
    JSON.stringify(got) === JSON.stringify(neutralOf([1, 2])),
    got.map(brief).join(' '),
  );
  check(
    'K10 ни одно место не залипло: оперативники 0, 1, 2 стоят, где встали на паузу; тики пошли',
    [0, 1, 2].every((seat) => still(seatPose(RAID_K, seat), posesK6[seat])) && snap(RAID_K).tick > frozenK,
    `тик ${frozenK} → ${snap(RAID_K).tick}`,
  );
}
// Отключение пада места 2: getGamepads() больше не отдаёт пад → место
// нейтрализуется его же номером, оперативник стоит и остаётся в Отряде живым;
// место 3 продолжает ввод — мир идёт.
stick(padB, 1, -1);
stick(padC, 0, 1);
step(1);
const posesK11 = [seatPose(RAID_K, 1), seatPose(RAID_K, 2)]; // [0] — оперативник 1, [1] — оперативник 2
padsNow = [null, padC];
{
  const mark = log.commands.length;
  step(1);
  eq(
    'K11 пад места 2 пропал → move 0 с playerId 1 (нейтрализация места), место 3 молчит (уровень тот же)',
    JSON.stringify(commands().slice(mark)),
    JSON.stringify([{ kind: 'move', dir: 0, playerId: 1 }]),
  );
}
step(30);
check(
  'K12 оперативник 1 стоит (место молчит), оперативник 2 продолжает поворачиваться',
  still(seatPose(RAID_K, 1), posesK11[0]) && moved(seatPose(RAID_K, 2), posesK11[1]),
  `1: ${showPose(posesK11[0])} → ${showPose(seatPose(RAID_K, 1))} | 2: ${showPose(posesK11[1])} → ${showPose(seatPose(RAID_K, 2))}`,
);
check(
  'K13 отключившийся — в Отряде, жив и остаётся целью: players.length 3, dead false, Ведущий 0',
  snap(RAID_K).players.length === 3 && snap(RAID_K).players[1].dead === false && snap(RAID_K).leadPlayerId === 0,
  `players ${snap(RAID_K).players.length}, dead ${snap(RAID_K).players[1].dead}, Ведущий ${snap(RAID_K).leadPlayerId}`,
);
eq('K14 привязка сохраняется за тем же id (ADR-0007 п. 8)', log.pads.seats[2]?.id, 'smoke-pad-B');
// Возврат пада — на другом индексе: место ищет его по id, тот же оперативник.
padsNow = [padC, padB]; // B теперь индекс 1
{
  const mark = log.commands.length;
  step(1);
  const got = commands().slice(mark);
  check(
    'K15 тот же пад на другом индексе → тот же оперативник: стик всё ещё вперёд → move 1 с playerId 1',
    got.some((c) => c.kind === 'move' && c.dir === 1 && c.playerId === 1),
    got.map(brief).join(' '),
  );
  step(30);
  check('K16 оперативник 1 снова идёт вводом места 2', moved(seatPose(RAID_K, 1), posesK11[0]), showPose(posesK11[0]) + ' → ' + showPose(seatPose(RAID_K, 1)));
}
// ── K-220: HUD-ряд Отряда и плашки «Игрок N» (SUMWOLF-220, DESIGN §4.12) ──
// Пиксели кадра: ряд 132–159 (панель g2, ячейки 64×28), крест icon:cross-off
// в ячейке места с потерянным падом, плашки канала сообщений (y 36, шаг 10).
// Токены «П-32» (DESIGN §2.1): g1 0x14161a, g2 0x262a30, g4 0x5a616a, g7
// 0xd8d5cd, g8 0xf4f1e9, amber 0xf0a63a. Каймы боя живут у кромок вида
// (12–27 px) — точки проверок выбраны вне их полос, счётчики — с допуском.
const hexToRgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const isTok = (x, y, hex) => {
  const data = canvas.lastImage.data;
  const i = (y * 320 + x) * 4;
  const [r, g, b] = hexToRgb(hex);
  return data[i] === r && data[i + 1] === g && data[i + 2] === b;
};
const tokCount = (x0, y0, x1, y1, hex) => {
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (isTok(x, y, hex)) n++;
  return n;
};
const ROW_Y = 132; // 200 − 40 (статусбар) − 28 (ряд), §4.12.1
{
  step(1); // свежий кадр Рейда с рядом (Отряд из трёх — кооп, §4.12)
  const amberBefore = tokCount(4, 35, 319, 64, 0xf0a63a);
  check(
    'K24 ряд Отряда в кадре: панель g2 за ячейками занятых мест, лицо ячейки g1, рамка Ведущего g8 (§4.12.1)',
    isTok(250, ROW_Y + 23, 0x262a30) && isTok(92, ROW_Y + 24, 0x14161a) && isTok(62, ROW_Y + 18, 0xf4f1e9) && isTok(0, ROW_Y + 27, 0x5a616a),
    `панель ${isTok(250, ROW_Y + 23, 0x262a30)}, лицо ${isTok(92, ROW_Y + 24, 0x14161a)}, рамка ${isTok(62, ROW_Y + 18, 0xf4f1e9)}, низ ячейки ${isTok(0, ROW_Y + 27, 0x5a616a)}`,
  );
  // Отключение пада места 2 (оперативник 1): крест связи в ряду + плашка P2.
  padsNow = [null, padC];
  step(2);
  const amberAfter = tokCount(4, 35, 319, 64, 0xf0a63a);
  check(
    'K25 пад места 2 отключился: крест icon:cross-off amber в ячейке места 1 ряда и плашка «Игрок 2 отключился» amber в канале (§4.12.1, §4.12.2)',
    tokCount(66, ROW_Y + 18, 73, ROW_Y + 25, 0xf0a63a) > 0 && amberAfter > amberBefore + 50,
    `крест ${tokCount(66, ROW_Y + 18, 73, ROW_Y + 25, 0xf0a63a)}, amber в канале: до ${amberBefore} → после ${amberAfter}`,
  );
  // Возврат пада (на другом индексе — как K15): крест снят тем же тиком;
  // плашка «подключился» g7 — дельтой к фону канала (как K25). Канал сначала
  // дренируется (плашки живут ≤ 240 тиков), иначе P1 ушла бы в ожидание.
  step(200);
  const g7Before = tokCount(4, 35, 319, 64, 0xd8d5cd);
  padsNow = [padC, padB];
  let g7After = g7Before;
  for (let f = 0; f < 60 && g7After <= g7Before + 50; f++) {
    step(1);
    g7After = tokCount(4, 35, 319, 64, 0xd8d5cd);
  }
  check(
    'K26 возврат пада: крест снят, плашка «Игрок 2 подключился» g7 в канале (§4.12.1, §4.12.2)',
    tokCount(66, ROW_Y + 18, 73, ROW_Y + 25, 0xf0a63a) === 0 && g7After > g7Before + 50,
    `крест ${tokCount(66, ROW_Y + 18, 73, ROW_Y + 25, 0xf0a63a)}, g7 в канале: до ${g7Before} → после ${g7After}`,
  );
}

// Отвал фокуса окна (blur) при зажатых стиках: каждое место нейтрализуется
// немедленно — через ОТКРЫТЫЙ вентиль (Рейд идёт), с номером места.
{
  const mark = log.commands.length;
  window.dispatchEvent(new FakeEvent('blur'));
  eq(
    'K17 blur: нейтрализация мест 2 и 3 через открытый вентиль (клавиатура молчала — места 0 нет)',
    JSON.stringify(commands().slice(mark)),
    JSON.stringify([
      { kind: 'move', dir: 0, playerId: 1 },
      { kind: 'turn', dir: 0, playerId: 2 },
    ]),
  );
  step(1);
  const after = commands().slice(mark + 2);
  check(
    'K18 стики физически всё ещё зажаты — следующий опрос восстанавливает уровни (ввод читает пад, а не память паузы)',
    after.length === 2 && after.some((c) => c.kind === 'move' && c.dir === 1 && c.playerId === 1) && after.some((c) => c.kind === 'turn' && c.dir === 1 && c.playerId === 2),
    after.map(brief).join(' '),
  );
}
// Проводка padSink (main.ts): всё, что контроллер подал (seatSinkOf ставит номер
// всегда), доходит до вентиля — за секцию ни одна пронумерованная команда не
// потеряна. Счётчики пробы: padOut (подано) против gateIn с номером (пришло).
eq(
  'K21 за секцию K контроллер подал N пронумерованных команд, вентиль принял те же N (padSink ничего не потерял)',
  log.padOut.length - padOut0,
  gateAddressed() - gateAddressed0,
);
{
  // Негатив: «контроллер забыл номер» — команда без playerId в padSink (мимо
  // seatSinkOf). Отбрасывается, а не ведёт оперативника 0: вентиль и транспорт
  // её не видели; расхождение счётчиков = 1 — отброшенное посчитано, не молчит.
  const mark = log.commands.length;
  const gateBefore = gateAddressed();
  log.pads.deps.sink.apply({ kind: 'move', dir: 1 });
  const dropped = log.padOut.length - padOut0 - (gateAddressed() - gateAddressed0);
  check(
    'K22 команда пада без номера отброшена padSink: вентиль и транспорт не видели, расхождение счётчиков = 1',
    gateAddressed() === gateBefore && log.commands.length === mark && dropped === 1,
    `вентиль +${gateAddressed() - gateBefore}, транспорт +${log.commands.length - mark}, отброшено ${dropped}`,
  );
}
// Esc при зажатых стиках — та же пауза, что по Start: вентиль помнит места
// и после переоткрытия (память очищается только закрытием).
stick(padB, 1, 0);
stick(padC, 0, 0);
step(1);
stick(padB, 1, -1);
stick(padC, 0, 1);
step(1);
{
  const mark = log.commands.length;
  keydown(document.body, 'Escape');
  keyup(document.body, 'Escape');
  step(1);
  eq('K19 Esc из Рейда с зажатыми стиками → пауза', state(), 'sw-screen sw-pause');
  const got = commands().slice(mark);
  check(
    'K20 нейтрализация всех мест снова полная (память мест пережила переоткрытие вентиля)',
    JSON.stringify(got) === JSON.stringify([...neutral, ...neutralOf([1, 2])]),
    got.map(brief).join(' '),
  );
}
// Фейк Gamepad API — только на время секции: среда смоука как была.
Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
check(
  'K23 фейк Gamepad API снят: navigator — исходный дескриптор среды, getGamepads снова нет',
  navigatorDescriptor !== undefined && typeof navigator.getGamepads !== 'function',
  `дескриптор ${navigatorDescriptor === undefined ? 'не был сохранён' : 'возвращён'}, getGamepads: ${typeof navigator.getGamepads}`,
);

// ============================================================================
// SUMWOLF-221. Исход по игрокам (ADR-0007 п. 9): OutcomeData.players — строки
// «Игрок N — класс — Убито — статус» по каждому месту Отряда. Отряд из H17
// (три оперативника) гибнет целиком → исход death (исход один на Отряд);
// личные «Класс»/«Убито» скрыты, «Время» остаётся на Отряд. Статусы живых
// («Итоги», «Провал») — секция L2: в полный стек их не довести без Рейда до
// Точки эвакуации, экраны там прогоняются по контракту OutcomeData.
// ============================================================================
console.log('\n== L. Исход по игрокам: смерть Отряда из трёх — строки «Игрок N» (SUMWOLF-221) ==');
button('Продолжить').click();
eq('L1 возврат из паузы K → game, Рейд тот же', `${state()}/${log.raids.length}`, `game/${log.raids.length}`);
killSeat(7, 0);
killSeat(7, 1);
killSeat(7, 2);
step(3);
eq('L2 погибли все трое → исход death, экран «Оперативник погиб»', `${String(snap(7).outcome)}/${state()}`, 'death/sw-screen sw-outcome sw-death');
const cardsL = buildClassCards();
const shortNameOf = (classId) => cardsL.find((card) => card.id === classId)?.shortName ?? classId;
{
  const rows = squadOutcomeRows().filter((row) => !row.hidden);
  const mates = snap(7).players;
  check(
    'L3 строк игроков по составу Отряда: три, подписи «Игрок 1..3» (UI-номер = место + 1)',
    rows.length === 3 && rows.every((row, i) => !row.hidden && row.children[0]?.textContent.trim() === `Игрок ${i + 1}`),
    rows.map((row) => `${row.children[0]?.textContent.trim()}${row.hidden ? ' (скрыта)' : ''}`).join(' | '),
  );
  check(
    'L4 в строках — класс, личный счёт «Убито» и «Погиб» каждого места (данные players снапшота)',
    rows.every((row, i) => {
      const mate = mates[i];
      return (
        row.textContent.includes(shortNameOf(mate.classId)) &&
        row.textContent.includes(`Убито ${mate.kills}`) &&
        row.textContent.includes('Погиб')
      );
    }),
    rows
      .map(
        (row, i) =>
          `${row.textContent.trim()} ↔ ${JSON.stringify({ classId: mates[i]?.classId, kills: mates[i]?.kills, dead: mates[i]?.dead })}`,
      )
      .join(' | '),
  );
  check(
    'L5 общие «Класс»/«Убито» скрыты, «Время» видна: класс и счёт личные, Таймер — на Отряд',
    outcomeRowOf('Класс')?.hidden === true &&
      outcomeRowOf('Убито')?.hidden === true &&
      outcomeRowOf('Время')?.hidden === false,
    `Класс hidden ${outcomeRowOf('Класс')?.hidden}, Убито hidden ${outcomeRowOf('Убито')?.hidden}, Время hidden ${outcomeRowOf('Время')?.hidden}`,
  );
  eq('L6 «Время» — истёкший Таймер последнего тика', outcomeValueOf('Время'), elapsedText(7));
  check(
    'L7 dl строк несёт признак коопа (sw-rows--squad — ширина под строки игроков)',
    all((el) => el.tagName === 'DL' && el.classList.contains('sw-rows--squad')).some((el) => inVisibleScreen(el)),
  );
}
button('Повторить Рейд').click();
eq('L8 «Повторить Рейд» → новый Sim с тем же Отрядом из трёх, машина в game', `${state()}/${snap(log.raids.length - 1).players.length}`, 'game/3');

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
  check('V3 close: нейтрализация ровно один раз (идемпотентно)', JSON.stringify(t.got.slice(1)) === JSON.stringify(neutral) && t.got.length === 4, JSON.stringify(t.got.slice(1)));
  gate.apply(cmd);
  eq('V4 после close команды не доходят', t.got.length, 4);
}
{
  const t = transport();
  let running = false;
  const gate = new InputGate(() => running);
  gate.open(t);
  gate.apply({ kind: 'use' });
  eq('V5 вентиль открыт, но Рейд не идёт: команда отброшена, транспорт получил только нейтрализацию', JSON.stringify(t.got), JSON.stringify(neutral));
  gate.apply({ kind: 'use' });
  eq('V6 …и вентиль отсоединился: вторая команда не дошла и нейтрализации нет', t.got.length, 3);
  running = true;
  gate.open(t);
  gate.apply({ kind: 'use' });
  eq('V7 повторный open тем же транспортом (возврат в game) пропускает команды', t.got.length, 4);
  const next = transport();
  gate.open(next);
  check('V8 open нового транспорта закрывает прежний (нейтрализация ушла в него)', JSON.stringify(t.got.slice(4)) === JSON.stringify(neutral) && next.got.length === 0, JSON.stringify(t.got.slice(4)));
  gate.apply({ kind: 'switch' });
  eq('V9 команды идут только в новый транспорт', `${t.got.length}/${next.got.length}`, '7/1');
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
    'V10 close нейтрализует каждое говорившее место (тройка на место, по возрастанию) + место 0 всегда',
    JSON.stringify(t.got.slice(2)) === JSON.stringify([...neutral, ...neutralOf([1, 2])]),
    JSON.stringify(t.got.slice(2)),
  );
  gate.open(t);
  gate.close();
  check(
    'V11 память мест очищена закрытием: повторный open/close без команд — только тройка места 0',
    t.got.length === 14 && JSON.stringify(t.got.slice(11)) === JSON.stringify(neutral),
    JSON.stringify(t.got.slice(11)),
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
  // говоривших не идёт, закрытие подаёт ему ОДНУ тройку (без номера).
  const t = transport();
  const gate = new InputGate(() => true);
  gate.open(t);
  gate.apply({ kind: 'move', dir: 1, playerId: 0 });
  gate.close();
  check(
    'V13 явный playerId 0 не удваивает тройку оперативника 0: close — ровно три команды',
    JSON.stringify(t.got.slice(1)) === JSON.stringify(neutral) && t.got.length === 4,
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

const failed = results.filter((r) => !r.ok);
console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено (исход: ${frames} кадров по 250 мс).`);
for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
process.exitCode = failed.length ? 1 : 0;
