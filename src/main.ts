/**
 * Сборка игры (ADR-0006). main.ts — единственный модуль, знающий все слои, и
 * единственный, кто ищет элементы страницы; остальные слои знают только
 * контракты и смотрят вниз. Кадр — один элемент `<canvas id="game">` и три
 * владельца: разметка и CSS (index.html), буфер (рендер), DOM вокруг кадра (ui).
 *
 * Цикл: rAF только меряет время; тики 60 Гц — внутри Sim.update (ADR-0002);
 * один снапшот на кадр — рендеру и маршруту исхода. Вне 'game' цикл не шагает
 * и не рисует: кадр и HUD замирают (ADR-0001), экраны непрозрачны.
 *
 * Жизненный цикл Рейда: пока игрок в меню, Sim нет. Sim возникает на «Вход в
 * пузырь» — сразу с выбранным классом — и живёт ровно один Рейд; «Повторить
 * Рейд» и «Новый Рейд» — новый Sim тем же путём, сброса состояния внутри Sim
 * нет. Рендер, ввод и экранная машина переживают Рейд; HUD-оверлей — нет.
 * Высота 3D-вида — тоже на Рейд (DESIGN §4.1, ADR-0005 п. 1–2): старт Рейда
 * называет её рендеру по составу Отряда — 132 в коопе, 160 в сингле; рендер
 * один, под другую высоту пересобирается движок (SUMWOLF-229).
 *
 * Прово́ды ввода (общий экран, ADR-0007 п. 5–6): клавиатура и мышь Игрока 1
 * (место 0, команды без номера) и геймпады мест 1..4 (адрес — место →
 * оперативник) идут через ОДИН вентиль → транспорт (LoopbackSink; в коопе его
 * заменит сеть) → Sim. Замена транспорта не трогает sim и input. Пауза — тот же
 * Рейд: цикл стоит, вентиль закрывается и нейтрализует каждое место (gate.ts),
 * «Продолжить» лишь переоткрывает его.
 *
 * Звук (SUMWOLF-12): аудио читает тот же снапшот кадра, что и рендер. Пока
 * Рейд идёт — события и эмбиент Пелены; вне 'game' Рейд молчит, звуки
 * интерфейса остаются. Экранная машина получает движок как UiAudio.
 *
 * Полноэкранный режим (SUMWOLF-101): в режим входит вся страница — корень
 * документа через Fullscreen API, — поэтому на экране остаются и кадр, и
 * полоса подсказок под ним. Вход — клавиша V и кнопки экранов (SUMWOLF-120,
 * ADR-0006 п. 2); здесь только приём жеста и запрос режима: размер
 * кадра в режиме считает CSS (index.html, целый k), плоскость вёрстки экранов
 * ui пересчитывает по факту размера кадра. Сим не знает о режиме.
 *
 * В режиме браузер забирает Esc себе — выходит из режима, не показывая
 * нажатие странице, и пауза ставится лишь вторым Esc, уже в окне. Chromium
 * даёт странице оставить Esc за собой (Keyboard Lock, SUMWOLF-65): вход в
 * режим запрашивает замок, и первый Esc ставит паузу, не выводя из режима.
 * API есть только в Chromium — Firefox остаётся на прежнем порядке. Сим и
 * экранная машина (ui) о замке не знают: Esc в 'game' и на паузе по-прежнему
 * ведёт ui, разница лишь в том, что событие до страницы доходит.
 *
 * Захват курсора (SUMWOLF-65): пока Рейд идёт, курсор отдан кадру — край окна
 * не предел для mouse-look. Захват просится только из жеста пользователя
 * («Вход в пузырь», «Продолжить»), отпускается на первом же кадре вне 'game'.
 * Потеря захвата в 'game' — браузер снял его по Esc либо система при потере
 * фокуса — пауза. Отказ захвата — состояние среды, не ошибка: Рейд идёт
 * с видимым курсором. Сим не знает о захвате: команда ввода та же.
 */
import { AudioEngine, type AudioHandle } from './audio';
import { GamepadController } from './input/gamepad';
import { KeyboardController } from './input/keyboard';
import { MouseController } from './input/mouse';
import { InputGate } from './net/gate';
import { LoopbackSink, type CommandSink } from './net/sink';
import { CanvasRenderer, frameText } from './render/canvas-renderer';
import { VIEW_3D } from './render/renderer';
import { Sim } from './sim/sim';
import { createRaidMap } from './sim/data/raid-map';
import type { ClassId } from './sim/data/stats';
import { leadOf, type PlayerId, type RaidOutcome, type Snapshot } from './sim/types';
import { createHudOverlay, type HudOverlay } from './ui/hud/overlay';
import { SQUAD_ROW_H } from './ui/hud/squad-row';
import { mountScreens } from './ui/screens';
import type { OutcomeData, SquadEntry } from './ui/types';

/**
 * Сид Рейда [game] (ADR-0002, ADR-0006): фиксирован — один и тот же Рейд
 * воспроизводится тик в тик (патрули, разброс, боль). Рандомизация сида и
 * выбор Рейда — решение game-designer; и тогда сид приходит в Sim извне:
 * внутри sim случайность только через makeRng(сид).
 */
const RAID_SEED = 20261126;

/** Защита от спирали смерти: кадр длиннее 250 мс считается как 250 мс. */
const MAX_FRAME_MS = 250;

/**
 * Клавиша полноэкранного режима — V (`code`, физическая): не занята ни
 * биндингами ввода (KeyboardController), ни навигацией экранов. F11 не берём:
 * его обрабатывает браузер или ОС, и до страницы событие может не дойти.
 */
const FULLSCREEN_KEY = 'KeyV';

/** V без Ctrl/Alt/Meta: с модификатором это чужая комбинация (Ctrl — курок, Ctrl+V — вставка). */
function onFullscreenKey(event: KeyboardEvent): void {
  if (event.code !== FULLSCREEN_KEY || event.repeat) return; // автоповтор — не переключать
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (!document.fullscreenEnabled) return; // режим запрещён (встраиваемый фрейм): клавиша не наша
  event.preventDefault();
  void setFullscreen(document.fullscreenElement === null);
}

/**
 * Keyboard Lock (SUMWOLF-65) — расширение Fullscreen API в Chromium; в
 * стандартной библиотеке типов его нет, поэтому здесь описано только то, что
 * зовём. lock() без списка клавиш запирает все клавиши, Esc включительно:
 * пока документ в полноэкранном режиме, браузер не забирает Esc себе и
 * отдаёт нажатие странице. Выход из режима остаётся за игроком: удержание
 * Esc (подсказку показывает браузер), V и кнопки экранов — как прежде.
 */
interface KeyboardLock {
  lock(): Promise<void>;
  unlock(): void;
}

/**
 * Замок в этой среде или null: API нет (Firefox, мини-DOM смоуков) либо у
 * объекта нет ожидаемых методов. Отсутствие — состояние среды, не ошибка.
 */
function keyboardLockOf(nav: Navigator): KeyboardLock | null {
  const source = (nav as Navigator & { keyboard?: Partial<KeyboardLock> }).keyboard;
  if (source === undefined) return null;
  const lock = source.lock;
  const unlock = source.unlock;
  if (typeof lock !== 'function' || typeof unlock !== 'function') return null;
  return { lock: lock.bind(source), unlock: unlock.bind(source) };
}

/**
 * Запросить замок и вернуть промис, который никогда не отклоняется: замок —
 * не условие режима. Отказ — страница открыта не по https или localhost
 * (Chromium требует защищённый контекст) — оставляет Esc браузеру, как без
 * замка.
 */
function lockKeyboard(keyboardLock: KeyboardLock | null): Promise<void> {
  if (keyboardLock === null) return Promise.resolve();
  try {
    // Отклонение промиса — отказ замка; результат значения не имеет.
    return keyboardLock.lock().catch(() => undefined);
  } catch {
    // Синхронный отказ (фрейм отсоединён) — та же ветка, что отклонение.
    return Promise.resolve();
  }
}

/**
 * Ввести страницу в полноэкранный режим (on) или вывести из него. Отказ
 * браузера — состояние среды, а не ошибка игры: жеста пользователя не было
 * или режим запрещён встроившей страницей — игра остаётся в окне, как шла.
 *
 * Замок просится только под режим и снимается вместе с ним. Порядок задан
 * спецификацией Keyboard Lock (§4.1) — иначе браузер показывает две подсказки
 * выхода подряд. Вход — оба запроса в одном жесте игрока (V, кнопка): замок,
 * затем режим; Chromium помнит запрос замка, пришедший до режима, и применяет
 * его, как только документ в режиме. Выход — в обратном порядке: режим, затем
 * unlock() — отменить запрос, чтобы он не ожил при следующем входе в режим
 * без ведома игры (выход из режима и так снимает замок).
 */
async function setFullscreen(on: boolean): Promise<void> {
  const keyboardLock = keyboardLockOf(navigator);
  const locked = on ? lockKeyboard(keyboardLock) : null; // запрос замка — синхронно, пока жест игрока в силе
  try {
    if (on) await document.documentElement.requestFullscreen();
    else {
      await document.exitFullscreen();
      keyboardLock?.unlock();
    }
  } catch {
    // Только отказ браузера: других ошибок у этих вызовов нет.
  }
  await locked; // не отклоняется: отказ замка режиму не мешает
}

/**
 * Рейд, начатый «Входом в пузырь»: Sim, класс, с которым он вошёл, и его
 * транспорт — один на Рейд.
 */
interface Raid {
  readonly sim: Sim;
  readonly classId: ClassId;
  readonly transport: CommandSink;
}

/**
 * Данные экрана исхода — из снапшота последнего тика Рейда (OutcomeData, ui).
 * Общее на Отряд (ADR-0007 п. 9): время — по Таймеру необратимости, сколько из
 * него истекло; секреты — из корня снапшота; пропуска — объединение личных
 * ярусов оперативников (пропуск личный, но Отряд собрал именно объединённый
 * набор — замок двери читает его у носителя).
 *
 * Строки по игрокам (SUMWOLF-221): все места Отряда, по возрастанию номера —
 * номер, класс, личный счёт «Убито» и состояние (погибший остаётся в Отряде до
 * конца Рейда, ADR-0007 п. 2). В сингле players не передаётся: экраны
 * показывают прежний вид по Ведущему, players[leadPlayerId] (ADR-0007 п. 4,
 * «сингл-путь не меняется») — он же players[0].
 */
function outcomeDataOf(snap: Snapshot, outcome: RaidOutcome): OutcomeData {
  const lead = leadOf(snap);
  const squad = snap.players;
  const tiers = new Set<number>();
  for (const mate of squad) for (const tier of mate.passTiers) tiers.add(tier);
  // Строки игроков — только коопу (Отряд из двух и больше): в сингле поля нет,
  // и данные исхода остаются прежними (ADR-0007 п. 9 «сингл-путь не меняется»).
  const players =
    squad.length >= 2
      ? squad.map((mate) => ({ id: mate.id, classId: mate.classId, kills: mate.kills, dead: mate.dead }))
      : undefined;
  return {
    outcome,
    classId: lead.classId,
    elapsedMs: snap.timerTotalMs - snap.timerRemainMs,
    kills: lead.kills,
    secretsFound: snap.secretsFound,
    secretsTotal: snap.secretsTotal,
    passTiers: [...tiers].sort((a, b) => a - b),
    players,
  };
}

function main(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('Не найден canvas#game');

  // Порядок не значим: рендер держит элемент, экранная машина — место в DOM.
  // Тип — конкретный: высоту вида на Рейд называет startRaid (setViewHeight),
  // в контракте Renderer этого слота нет (SUMWOLF-229 — решение за architect).
  const renderer = new CanvasRenderer(canvas); // буфер 320×200, вид — сингл 160 до первого Рейда
  // Слушатель жеста автоплея движок вешает сам; до первого жеста — тишина.
  const audio: AudioHandle = new AudioEngine();
  // Экраны получают движок как UiAudio: звук кнопок с первого клика, mute.
  const screens = mountScreens(canvas, audio); // DOM вокруг кадра

  /** «Рейд идёт» — единственный предикат ввода; источник один — экранная машина. */
  const raidIsRunning = (): boolean => screens.state === 'game';
  const gate = new InputGate(raidIsRunning);
  // Слушатели window, живут со страницей.
  new KeyboardController(gate);
  /**
   * Адресация ввода падов (SUMWOLF-208): приёмник места в контроллере ставит
   * команде номер МЕСТА ЛОББИ (seatSinkOf: «команду места k ведёт
   * оперативник k»), а Отряд стартует плотно — номер оперативника в Рейде
   * может быть меньше номера места (в лобби дыра: место 2 подтверждено при
   * свободном месте 1). Таблица «место → оперативник» заполняется в startRaid
   * тем же уплотнением, что составляет классы мест 1..N−1; пока Рейда нет —
   * пуста. Команда места вне Рейда отбрасывается без исключения — то же
   * правило, что в sim для номера вне Отряда. Клавиатура и мышь идут мимо:
   * их команды без номера ведёт оперативник 0.
   */
  const operativeOfSeat = new Map<number, PlayerId>();
  /**
   * Пул потерянных мест Отряда для HUD (DESIGN.md §4.12.2, SUMWOLF-220):
   * «пад потерян» живёт в input-домене, sim его не видит (ADR-0007 п. 5), поле
   * Snapshot не заводится (ADR-0007 п. 8). Здесь МЕСТО лобби переводится в
   * номер оперативника (таблица выше) — ряд Отряда и кресты стоят по местам
   * Рейда. Массив один, мутируется на месте: оверлей читает его каждый кадр,
   * рендер получает ту же ссылку вторым аргументом setOverlay (канон) —
   * аллокаций на кадре нет.
   */
  const seatsLost: PlayerId[] = [];
  /** HUD-оверлей текущего Рейда: на него идут плашки потери/возврата пада. */
  let hud: HudOverlay | null = null;
  /**
   * Переход «пад места потерян/вернулся» (§4.12.2): пул мест и плашка
   * «Игрок N отключился/подключился». Вызывается контроллером только на
   * переходе состояния, не на каждом опросе Gamepad API.
   */
  const onSeatTransition = (seat: number, lost: boolean): void => {
    const operative = operativeOfSeat.get(seat);
    if (operative === undefined) return; // место вне этого Рейда — как номер вне Отряда в sim
    const at = seatsLost.indexOf(operative);
    if (lost && at < 0) seatsLost.push(operative);
    if (!lost && at >= 0) seatsLost.splice(at, 1);
    if (lost) hud?.seatLost(operative);
    else hud?.seatBack(operative);
  };
  const padSink: CommandSink = {
    apply(cmd) {
      // Номер места ставит seatSinkOf безусловно (gamepad.ts): команда пада без
      // номера — ошибка проводки контроллера, она отбрасывается, а не ведёт
      // оперативника 0, как клавиатура. Для смоука сборки это не молчание: проба
      // считает поданное контроллером и пришедшее в вентиль (tests/integration,
      // секция K) — расхождение и есть отброшенное здесь.
      if (cmd.playerId === undefined) return;
      const operative = operativeOfSeat.get(cmd.playerId);
      if (operative === undefined) return; // место вне этого Рейда — как номер вне Отряда в sim
      gate.apply({ ...cmd, playerId: operative }); // место → оперативник; вентиль пропускает команду с номером как есть
    },
  };
  // Геймпады мест 1–4 (SUMWOLF-150, ADR-0007 п. 5): опрос — раз в кадр в
  // игровом цикле ниже, до шага sim; команды мест идут через padSink (номер
  // места → оперативник) и тот же вентиль (playerId ставит seatSinkOf внутри
  // контроллера). Start пада — пауза, как Esc: не команда, зовёт ui
  // (ADR-0007 п. 5).
  const gamepads = new GamepadController({
    sink: padSink,
    isActive: raidIsRunning,
    inLobby: () => screens.state === 'lobby',
    onPause: () => {
      if (raidIsRunning()) screens.show('pause');
    },
    onSeatLost: (seat) => onSeatTransition(seat, true),
    onSeatBack: (seat) => onSeatTransition(seat, false),
  });
  // Лобби (SUMWOLF-151) читает из контроллера привязку мест и ввод падов.
  screens.setLobbyPadSource(gamepads);
  // Захват курсора (SUMWOLF-65): кадр ввод получает здесь, сам элементы
  // страницы не ищет (ADR-0006 п. 1–2). Потеря захвата в 'game' — не по воле
  // игры — пауза: без взгляда игрока Рейд не идёт (DESIGN §4.10).
  const mouse = new MouseController(gate, raidIsRunning, canvas, {
    onLockLost: () => {
      if (raidIsRunning()) screens.show('pause');
    },
  });
  // Полноэкранный режим (SUMWOLF-101): клавиша действует в любом состоянии —
  // от меню до Рейда. Capture на window: оверлей экранов глушит keydown на
  // bubble-фазе, а режим переключается и из меню, и из паузы. Слушатель живёт
  // со страницей.
  window.addEventListener('keydown', onFullscreenKey, true);

  // Кнопки экранов «Во весь экран»/«Свернуть» (SUMWOLF-120/101, ADR-0006 п. 2;
  // сниппет architect) — тот же запрос режима, что у V: setFullscreen выше,
  // дублирования нет. Экраны зовут слушателя синхронно в клике: жест игрока ещё
  // в силе — его требуют requestFullscreen() и keyboard.lock() (там же,
  // «Keyboard Lock» п. 2). Состояние ui отдаёт сам: supported и active — по
  // fullscreenchange; событие приходит и при выходе браузером (Esc, удержание).
  screens.onFullscreenToggle(() => {
    void setFullscreen(document.fullscreenElement === null);
  });
  const syncFullscreen = (): void => {
    screens.setFullscreen({
      supported: document.fullscreenEnabled,
      active: document.fullscreenElement !== null,
    });
  };
  document.addEventListener('fullscreenchange', syncFullscreen);
  syncFullscreen(); // подпись кнопок верна и без события: режим мог быть уже включён

  /** Текущий Рейд; null — Рейда нет (Sim ещё не создан). */
  let raid: Raid | null = null;

  /**
   * Состав Отряда из лобби (SUMWOLF-151): места и классы, ВКЛЮЧАЯ место 0
   * (хост). Приходит перед onStartRaid на том же «Входе в пузырь»;
   * «Повторить Рейд» ведёт тот же состав — как и тот же класс (состав
   * обновится только на следующем «Входе в пузырь» через лобби).
   *
   * Контракт Sim (sim.ts, state.ts activateSquad): 3-й аргумент — класс
   * места 0, 4-й — ТОЛЬКО места 1..N−1 по возрастанию номера. Здесь лобби
   * отдаёт состав целиком, поэтому место 0 из 4-го аргумента исключается
   * (SUMWOLF-208: «соло» из лобби давало Отряд из двух — место 0 и фантом
   * места 1 того же класса на Точке входа [1]; гибель места 0 не была
   * исходом).
   */
  let pendingSquad: readonly SquadEntry[] = [];
  screens.onStartSquad((squad) => {
    pendingSquad = squad;
  });

  /**
   * Классы мест 1..N−1 для конструктора Sim — из состава лобби: без места 0
   * (его класс идёт 3-м аргументом), по возрастанию номера места, БЕЗ
   * пропусков. Лобби допускает подтверждённое место 2 при свободном месте 1
   * (пад занял место 2 после того, как место 1 освободили по B), а Sim
   * нумерует Отряд плотно — мест без пропусков быть не может. Решение: при
   * старте подтверждённые места упаковываются подряд по номеру (состав — кто
   * с каким классом — тот же; номер места в Рейде у игрока с «дырой» меньше
   * номера в лобби), и ввод падов адресуется по той же таблице (padSink).
   * Упаковка — здесь, в точке сборки, лобби-UI не трогаем; сама дыра в лобби
   * — отдельная задача SUMWOLF-210 (лобби: места без пропусков).
   */
  const packedSquad = (): readonly SquadEntry[] =>
    pendingSquad
      .filter((entry) => entry.seat !== 0)
      .sort((a, b) => a.seat - b.seat);

  /** Начать Рейд с классом — единственная точка, где возникает Sim. */
  const startRaid = (classId: ClassId): void => {
    // Отряд стартует плотно: подтверждённые места 1..N−1 по возрастанию номера
    // становятся оперативниками 1..N−1. Таблица адресации ввода падов — из
    // того же порядка (padSink выше).
    const mates = packedSquad();
    operativeOfSeat.clear();
    mates.forEach((entry, index) => operativeOfSeat.set(entry.seat, (index + 1) as PlayerId));
    // Класс и состав Отряда входят в sim один раз — здесь (ADR-0006 п. 4,
    // ADR-0007 п. 3). Ошибка данных Рейда не глотается: до show('game') дело
    // не доходит, UI остаётся на брифинге.
    const sim = new Sim(
      RAID_SEED,
      createRaidMap(),
      classId,
      mates.map((entry) => entry.classId),
    );
    const transport = new LoopbackSink(sim);
    raid = { sim, classId, transport };
    // Пул потерянных мест — с нового Рейда заново (§4.12.2): пад, потерянный в
    // прошлом Рейде и не вернувшийся, сеется МОЛЧА — перехода в этом Рейде не
    // было, ряд покажет крест без плашки «отключился».
    seatsLost.length = 0;
    for (const seat of gamepads.lostSeats()) {
      const operative = operativeOfSeat.get(seat);
      if (operative !== undefined && !seatsLost.includes(operative)) seatsLost.push(operative);
    }
    // HUD-оверлей — на Рейд: его презентационное состояние (курсор событий,
    // очередь плашек, след Ведущего) начинается с нового Рейда. Шрифт кадра
    // («М-8») и пул потерянных мест вводятся здесь — ui не собирает точку
    // сборки, только получает инструмент (ADR-0006 п. 3).
    const overlay = createHudOverlay(frameText, () => seatsLost);
    hud = overlay;
    // Высота 3D-вида — на Рейд по составу Отряда (DESIGN §4.1, ADR-0005 п. 1–2;
    // SUMWOLF-229): в коопе под вид встаёт HUD-ряд Отряда (строки 132–159,
    // §4.12.1), вид — 160 − 28 = 132 строки, в сингле — 160 (VIEW_3D); статусбар
    // в обоих случаях на 160–199. Фиксируется здесь, при входе в пузырь, и
    // внутри Рейда не меняется: смена Ведущего, гибель и потеря пада движок не
    // пересоздают (§4.1; состав фиксирован, ADR-0007 п. 11). Ряд и указатели
    // HUD считают ту же высоту (squadViewHeight, src/ui/hud/squad-row.ts).
    // Кооп — Отряд из двух и больше: mates — места 1..N−1, как у
    // outcomeDataOf и squadRowVisible.
    renderer.setViewHeight(mates.length > 0 ? VIEW_3D.height - SQUAD_ROW_H : VIEW_3D.height);
    renderer.setOverlay(overlay, seatsLost); // тот же пул — канон §4.12.2
    // Новый Рейд для звука: курсор событий с нуля — история не проигрывается.
    audio.beginRaid();
    gate.open(transport);
    screens.show('game'); // ввод открыт: вентиль смотрит на screens.state
    mouse.requestLock(); // жест игрока есть («Вход в пузырь») — курсор кадру
  };
  screens.onStartRaid(startRaid);

  // «Продолжить» из паузы: Рейд тот же, ввод — снова в его транспорт. Без этого
  // ввод в Рейде мёртв: вентиль закрывается на каждом кадре вне 'game', а
  // нейтрализация паузы применена на первом тике после возврата. Саму паузу и
  // Esc ведёт экранная машина (DESIGN §4.10); ui вызывает слушатель до 'game'.
  screens.onResume(() => {
    if (raid !== null) gate.open(raid.transport);
    mouse.requestLock(); // «Продолжить» — жест игрока: захват снова
  });

  // Кнопки экранов исхода. «Повторить Рейд» / «Новый Рейд» — тот же путь с
  // новым Sim и тем же классом: читать выбранный в рейле класс нельзя — рейл
  // мог остаться позади (ADR-0006 п. 4).
  screens.onOutcomeAction((action) => {
    if (action === 'retry' && raid !== null) startRaid(raid.classId);
    else screens.show('menu');
  });
  screens.setOutcomeActionsReady(true);

  screens.setRaidAvailable(true); // старт Рейда готов
  screens.show('menu');

  let last = performance.now();
  const frame = (now: number): void => {
    const dtMs = Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    // Геймпады опрашиваются каждый кадр — и вне 'game' тоже: в лобби пад
    // привязывается к месту по A. До шага sim и до закрытия вентиля.
    gamepads.poll(dtMs);
    if (raid !== null && raidIsRunning()) {
      raid.sim.update(dtMs);
      const snap = raid.sim.getSnapshot(); // один снапшот на кадр: рендеру, звуку и маршруту
      // Возврат из паузы: эмбиент и тик Таймера снова слышны — до разбора кадра.
      audio.setRaidAudioActive(true);
      audio.onSnapshot(snap);
      renderer.draw(snap); // 3D-вид → HUD (слот) → кадр
      // Маршрут исхода. Поле финальное и липкое, событие не нужно: «появилось
      // и ещё не показано» — это «Рейд ещё в 'game'»: показанный исход уже увёл
      // экраны из 'game'. Финальный кадр нарисован строкой выше.
      const outcome = snap.outcome;
      if (outcome !== undefined) screens.showOutcome(outcomeDataOf(snap, outcome));
    } else {
      // Вне 'game' ввод отсоединён. Уход из 'game' инициирует не только main.ts
      // (исход), но и ui (пауза) — поэтому вентиль закрывается здесь, на первом
      // же кадре вне Рейда; вентиль закрылся и сам, если команда пришла раньше.
      // Возврат в 'game' переоткрывает его слушатель onResume.
      gate.close();
      // Курсор — игроку (пауза, исход, меню): то же правило, что у вентиля, —
      // уход из 'game' инициируют и main.ts, и ui.
      mouse.releaseLock();
      // Рейд молчит (пауза, меню, экран исхода); звуки интерфейса остаются.
      audio.setRaidAudioActive(false);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main();
