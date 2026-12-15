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
 * СЕТЕВОЙ РЕЙД (SUMWOLF-160, волна 5; ADR-0007 п. 7–8): «Сетевой Рейд» в меню →
 * сетевое лобби (каркас до SUMWOLF-246) → комната через релей. Хост
 * (WsRoomHost) собирает Отряд с гостями (WsRoomGuest) и начинает Рейд у всех
 * одним `start`. Симуляция не меняется: в сети её тикает ТОЛЬКО драйвер
 * тик-пакетов (LockstepDriver) — по одному тику на применённый пакет; прямой
 * вызов sim.update остаётся локальному пути (сингл и общий экран). Кадр в сети:
 * hub.poll() хоста (расписание тиков) и poll() комнаты/ссылки (кадры, keepalive,
 * переподключение) — до снапшота; снапшот — тот же, что локально.
 * Загрузка сети по моментам (ADR-0009 п. Е.12/Е.14): контракты и комната
 * (src/net: протокол, комната, драйвер, концентратор) — boot-набор, статически;
 * DOM-экран лобби — ленивый чанк ПО ВХОДУ: первый показ лобби грузит модуль
 * (оболочка со строкой ожидания), стартовое окно его не запрашивает
 * (SUMWOLF-331). К этому моменту не привязано ничего сетевого: комната
 * возникает только кнопкой уже собранного экрана, а showNetLobby() из исхода
 * и обрыва комнаты зовёт экран, что уже собран. Тем же входом в лобби
 * прогревается граф симуляции (SUMWOLF-332, ADR-0009 п. Е.15): после `start`
 * сетевых запросов чанков нет — ни карт, ни `./sim/sim`.
 *  - ХОЗЯИН КАМЕРЫ. На общем экране кадр — глаза Ведущего (sim пишет
 *    leadPlayerId). В сети у каждого клиента камера своя (GLOSSARY «Ведущий»,
 *    ADR-0007 п. 4): точка сборки подаёт рендеру и звуку производный снимок с
 *    leadPlayerId = своё место, пока свой оперативник жив; погиб — кадр Ведущего
 *    (ADR-0007 п. 8 «Погиб, отряд жив — смотрит кадр Ведущего»). Sim об этом не
 *    знает: число — локальный факт клиента, как захват курсора.
 *  - ВВОД ГОСТЯ адресуется местом: вентиль открывается на seatSinkOf(драйвер,
 *    место) — клавиатура и мышь гостя ведут его оперативника, а не оперативник 0.
 *  - ПОТЕРЯННЫЕ МЕСТА (§4.12.2): состояние места решает хост (hub.onSeatState)
 *    и рассылает гостям (`seat`); «отключён»/«активен» идут в тот же пул, что
 *    пад на общем экране — ряд Отряда и плашки «Игрок N отключился/подключился».
 *  - ПАУЗА — ТОЛЬКО ХОСТ (ADR-0007 п. 8): Esc/Start хоста → hub.pause + `pause`
 *    всем; «Продолжить» → resume. Гость по Esc/Start ставит ЛОКАЛЬНЫЙ оверлей и
 *    просит хоста (pauseReq): его Sim продолжает тикать драйвером (остановить
 *    приём нельзя — один слот ожидания, вечный stall), а «Продолжить» гостя
 *    активна, только когда хост снял паузу, и служит жестом для захвата курсора.
 *  - ПЕРЕЗАГРУЗКА СТРАНИЦЫ: ownership-токен хоста и токен rejoin гостя — в
 *    sessionStorage; pagehide → leave (relay узнаёт об уходе сразу, а не по
 *    таймауту).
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
import type { AudioHandle } from './audio/api';
import { GamepadController } from './input/gamepad';
import { KeyboardController } from './input/keyboard';
import { MouseController } from './input/mouse';
import {
  DEFAULT_CLASS_ID,
  HostHub,
  LockstepDriver,
  WsLink,
  WsRoomGuest,
  WsRoomHost,
  defaultRelayUrl,
  isRelayUrl,
  isRoomCode,
  isToken,
  wallClock,
  type ControlMsg,
  type GuestNetState,
  type GuestReject,
  type HostNetState,
  type SeatNetState,
  type StartMsg,
  type TickableSim,
} from './net';
import { InputGate } from './net/gate';
import { LoopbackSink, seatSinkOf, type CommandSink } from './net/sink';
import type { CanvasRenderer } from './render/canvas-renderer';
import { VIEW_3D } from './render/renderer';
import type { RaidMapData } from './sim/data/raid-map';
import { RAID_MAPS, RAID_META, preloadRaids } from './sim/data/raids';
import { CLASSES, type ClassId } from './sim/data/stats';
import { SQUAD_MAX, isDifficultyId, leadOf, type DifficultyId, type PlayerId, type RaidOutcome, type Snapshot } from './sim/types';
import { TICK_HZ } from './sim/tick';
import type { HudOverlay } from './ui/hud/overlay';
import { SQUAD_ROW_H } from './ui/hud/squad-row';
import { mountScreens } from './ui/screens';
import type { OutcomeData, ScreenState, SquadEntry } from './ui/types';

/**
 * Сид Рейда [game] (ADR-0002, ADR-0006): фиксирован — один и тот же Рейд
 * воспроизводится тик в тик (патрули, разброс, боль). Рандомизация сида и
 * выбор Рейда — решение game-designer; и тогда сид приходит в Sim извне:
 * внутри sim случайность только через makeRng(сид). В сети хост называет тот
 * же сид в `start` — все собирают один Рейд.
 */
const RAID_SEED = 20261126;

/**
 * Выбор Рейда (SUMWOLF-160, SUMWOLF-269; ADR-0009 п. В.6/Е). Карты — из
 * реестра данных `RAID_MAPS` (src/sim/data/raids.ts): id в `start`
 * (StartMsg.raidId) → ленивая фабрика карты; своя копия реестра в точке
 * сборки не держится — новая карта Рейда — одна запись в данных, main.ts
 * не правится. Неизвестный id не собирается (raidMapOf / buildRaidSim).
 *
 * Выбор Рейда живёт в UI (ADR-0009 п. Е, SUMWOLF-272): «Одиночная игра» —
 * экран raidSelect (screens.selectedRaidId, умолчание RAID1_ID), Сетевой
 * Рейд — селектор Хоста в лобби (screens.netLobby.raidId(), тоже RAID1_ID).
 * Точка старта асинхронна (фабрики карт — ленивые, п. В) — await в
 * startRaid/startHostRaid/startGuestRaid/rebuildGuestRaid; прогрев модулей
 * карт на show('menu') и графа симуляции при входе в сетевое лобби
 * (SUMWOLF-332) обязателен: после `start` сетевых запросов чанков быть не
 * должно, иначе тики до подписки драйвера гостя теряются.
 */

/** Защита от спирали смерти: кадр длиннее 250 мс считается как 250 мс. */
const MAX_FRAME_MS = 250;

/**
 * Тик перехода смерти, мс — единица, в которой точка сборки подаёт возраст
 * перехода рендеру (SUMWOLF-105; ADR-0006, дополнение о переходе смерти).
 * Тот же TICK_HZ, что у sim (tick.ts — единственное место частоты): переход
 * идёт в тиках, чтобы камера (hold 9 + drop 36 = 45 тиков) и кайма «Урона»
 * (9 тиков) считались одной шкалой с battle-эффектами кадра.
 */
const DEATH_TICK_MS = 1000 / TICK_HZ;

/**
 * Клавиша полноэкранного режима — V (`code`, физическая): не занята ни
 * биндингами ввода (KeyboardController), ни навигацией экранов. F11 не берём:
 * его обрабатывает браузер или ОС, и до страницы событие может не дойти.
 */
const FULLSCREEN_KEY = 'KeyV';

/** sessionStorage: ownership-токен хоста и токен rejoin гостя (ADR-0007 п. 8). */
const HOST_STORE_KEY = 'sumwolf.net.host';
const GUEST_STORE_KEY = 'sumwolf.net.guest';

/** Плашки паузы гостя (SUMWOLF-160; тексты — каркас, канон — SUMWOLF-246). */
const NOTE_PAUSE_REQUESTED = 'Пауза запрошена у хоста — «Продолжить» вернёт в Рейд';
const NOTE_HOST_PAUSED = 'Хост поставил паузу — ждите продолжения';
const NOTE_HOST_RESUMED = 'Хост продолжил Рейд';

// V без Ctrl/Alt/Meta: с модификатором это чужая комбинация (Ctrl — курок, Ctrl+V — вставка).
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
 * транспорт — один на Рейд. Локальный путь (сингл и общий экран): тики —
 * прямым sim.update, ввод — через LoopbackSink.
 */
interface LocalRaid {
  readonly kind: 'local';
  readonly sim: Sim;
  readonly classId: ClassId;
  readonly transport: CommandSink;
}

/**
 * Сетевая сессия (SUMWOLF-160): от «Создать комнату»/«Войти по коду» до
 * выхода из комнаты; переживает старт Рейда — Рейд ссылается на неё.
 */
interface NetSession {
  readonly role: 'host' | 'guest';
  readonly link: WsLink;
  readonly room: WsRoomHost | WsRoomGuest;
  /** Хост: концентратор — транспорт драйвера места 0 и расписание тиков. У гостя нет. */
  readonly hub: HostHub | null;
  /** Драйвер места этого клиента: хосту — с комнатой, гостю — на старте Рейда. */
  driver: LockstepDriver | null;
  /** Отряд комнаты, мест: хост выбрал при создании, гость узнал из welcome (0 — ещё не в комнате). */
  seats: number;
  /** Комната закончилась (reject/kick/roomLost): кадр освобождает сессию. */
  terminal: boolean;
  /**
   * Гость собирает Sim по `start`/`rebuild` (ADR-0009 п. В.5): сборка асинхронна,
   * повторный кадр в окне await второй Sim не строит. Хост не пользуется — у
   * него свой флаг на «Начать Рейд».
   */
  building: boolean;
}

/**
 * Сетевой Рейд: Sim тикает только драйвер (по тик-пакетам), ввод — вентиль →
 * input (драйвер хоста; гость — тот же драйвер с адресом своего места).
 */
interface NetRaid {
  readonly kind: 'net';
  readonly role: 'host' | 'guest';
  readonly sim: Sim;
  readonly session: NetSession;
  readonly driver: LockstepDriver;
  readonly input: CommandSink;
  /** Место этого клиента: 0 у хоста, выданное хостом — у гостя. */
  readonly seat: PlayerId;
}

type Raid = LocalRaid | NetRaid;

/**
 * Карта Рейда по id — единственное место, где id превращается в данные
 * (локальный путь и сеть; ADR-0009 п. В.1). Id недоверенный (сеть): сверяется
 * с реестром ДО вызова фабрики, ошибка — исключение с именем Рейда, его ловит
 * вызывающий. Фабрики карт ленивые (ADR-0009 п. А): данные приходят промисом;
 * модули прогреты на show('menu') (preloadRaids, п. Г) — await разрешается
 * микрозадачами, сетевого запроса чанка после `start` нет.
 */
import type { Sim } from './sim/sim';
import type { FrameText } from './render/canvas-renderer';

/**
 * Once-загрузчик raid-стека (ADR-0009 п. Е.13): первый вызов стартует сборку,
 * остальные ждут её же промис; отказ сбрасывает кэш — следующий вызов
 * повторяет (динамический import() сам кэширует модуль, here кэш —
 * конструкция и состояние).
 */
function onceLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null;
  return () => {
    promise ??= load().catch((error: unknown) => {
      promise = null;
      throw error;
    });
    return promise;
  };
}

/**
 * Граф симуляции — лениво (ADR-0009 п. Е.12, гейт 300): бой/ИИ/мир нужны
 * только ко входу в Рейд, меню и экраны работают без них. Тип `Sim` — import
 * type (стирается, рантайм-ребра нет). Модуль кэшируется рантаймом;
 * первый вызов на холодном кэше — сетевой запрос чанка. Прогрев — по входу в
 * сетевое лобби (scheduleSimWarmup, SUMWOLF-332): в сингле загрузка совпадает
 * с первым стартом Рейда (путь асинхронный, брифинг ждёт — SUMWOLF-272), а
 * Гостю сети холодный чанк на `start` стоил тиков до подписки драйвера
 * (ADR-0009 п. В.5, п. Е.15).
 */
const loadSim = async (): Promise<typeof import('./sim/sim')> => import('./sim/sim');

async function raidMapOf(raidId: string): Promise<RaidMapData> {
  // Object.hasOwn: обычный объект отдаёт и прототип (security-аудит 160, LOW-7:
  // 'constructor'/'toString' проходили реестр как «Рейд»).
  if (!Object.hasOwn(RAID_MAPS, raidId)) throw new Error(`Рейд «${String(raidId)}» этой сборке неизвестен`);
  const load = RAID_MAPS[raidId] ?? ((): Promise<never> => {
    throw new Error(`Рейд «${String(raidId)}» этой сборке неизвестен`);
  });
  return load();
}

/**
 * Собрать Sim Рейда по данным сети (security-аудит 158, требование 6): вход
 * недоверенный — Рейд, состав, классы и Сложность сверяются с данными сборки
 * ДО await (fail-fast, ADR-0009 п. В.2: недоверенный вход отвергается без
 * загрузки чанка), ошибка — исключение с именем поля, его ловит вызывающий
 * (room.leave + плашка), а не обрыв кадра. Тот же сборщик — у хоста: состав
 * комнаты набран из pick гостей, но проверяется одинаково.
 *
 * Сложность — 5-й аргумент Sim (SUMWOLF-300 Ф2, протокол v4
 * StartMsg.difficulty): выбор Хоста уходит всем в `start`, каждый собирает
 * пресет `DIFFICULTY[d]` (ADR-0009 п. В.5 — сборка недоверенного входа с
 * той же проверкой isDifficultyId, что у классов).
 */
async function buildRaidSim(seed: number, raidId: string, squad: readonly string[], difficulty: DifficultyId): Promise<Sim> {
  if (!Object.hasOwn(RAID_MAPS, raidId)) throw new Error(`Рейд «${String(raidId)}» этой сборке неизвестен`);
  if (!Array.isArray(squad) || squad.length < 1 || squad.length > SQUAD_MAX) {
    throw new Error(`Состав Отряда — ${String(squad?.length)} мест, допустимо 1..${SQUAD_MAX}`);
  }
  if (!isDifficultyId(difficulty)) throw new Error(`Сложность «${String(difficulty)}» этой сборке неизвестна`);
  const classes = squad.map((id) => {
    if (typeof id !== 'string' || !Object.hasOwn(CLASSES, id)) throw new Error(`Класс «${String(id)}» этой сборке неизвестен`);
    return id as ClassId;
  });
  const [lead, ...mates] = classes;
  const { Sim } = await loadSim();
  return new Sim(seed, await raidMapOf(raidId), lead ?? '', mates, difficulty);
}

/**
 * Цель Рейда по id реестра (SUMWOLF-302/306, RAID_META.goal) — HUD-строка
 * «Цель: …» и оверлей. Неизвестный id сюда не доходит: карта того же id
 * собралась раньше (raidMapOf).
 */
function goalOf(raidId: string): string {
  return RAID_META.find((meta) => meta.id === raidId)?.goal ?? '';
}

/** Текст исключения для плашки: Error.message, иное — как есть. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Запись sessionStorage: код комнаты и токен (ownership хоста / rejoin гостя). */
interface StoredRoom {
  readonly code: string;
  readonly token: string;
}

/**
 * Прочитать токен из sessionStorage. Среда без хранилища (приватный режим,
 * встроенный фрейм) — не ошибка: токенов нет, host-claim/rejoin невозможны,
 * игрок входит заново. Битая запись — как отсутствие.
 */
function readStoredRoom(key: string): StoredRoom | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    const code = rec['code'];
    const token = rec['token'];
    return isRoomCode(code) && isToken(token) ? { code, token } : null;
  } catch {
    return null;
  }
}

/** Записать токен (null — убрать). Среда без хранилища — молча: хранение не условие игры. */
function writeStoredRoom(key: string, value: StoredRoom | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // без хранилища токен живёт только в памяти комнаты
  }
}

/**
 * Снимок для рендера и звука в сети (см. шапку, «ХОЗЯИН КАМЕРЫ»): тот же
 * снапшот с leadPlayerId = своё место, пока свой оперативник жив. Объект один
 * на страницу и переиспользуется — аллокации на кадре нет; массивы и записи
 * снапшота общие с оригиналом и только читаются.
 */
type FrameSnapshot = { -readonly [K in keyof Snapshot]: Snapshot[K] };
let viewFrame: FrameSnapshot | null = null;
function viewOf(raid: Raid, snap: Snapshot): Snapshot {
  if (raid.kind !== 'net') return snap; // общий экран и сингл — глаза Ведущего, как прежде
  const own = snap.players[raid.seat];
  if (own === undefined || own.dead || snap.leadPlayerId === raid.seat) return snap; // погиб — кадр Ведущего (ADR-0007 п. 8)
  const frame = viewFrame ?? (viewFrame = { ...snap } as FrameSnapshot);
  Object.assign(frame, snap);
  frame.leadPlayerId = raid.seat;
  return frame;
}

/**
 * Код причины смерти Ведущего — из ОКНА событий снапшота (SUMWOLF-320,
 * контракт architect: причина — поле СОБЫТИЯ playerHit, не снапшота; события
 * вне хеша, поле без бампа тега `sumwolf/state/N` и PROTOCOL_VERSION).
 * Последний playerHit места Ведущего — тот самый удар: при исходе 'death'
 * Рейд остановлен на тике гибели (sim.update выходит), окно событий заморожено
 * вместе с ним. Код ставит производитель удара; у ещё не проведённых
 * производителей (волна 320) его нет — тогда поле в данных исхода не
 * заполняется и экран смерти показывает общую строку «Огонь противника».
 * Строку по коду переводит ui (deathCauseText, outcome-screen) — здесь только
 * проводка, без текстов.
 */
function deathCauseOf(snap: Snapshot, leadId: PlayerId): string | undefined {
  let cause: string | undefined;
  for (const event of snap.events) {
    if (event.kind === 'playerHit' && event.playerId === leadId) cause = event.cause;
  }
  return cause;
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
 *
 * Причина смерти — из окна событий (deathCauseOf выше), КОДОМ: строки кодов —
 * дело ui (SUMWOLF-320).
 *
 * Возраст перехода смерти — deathAgeTicks (SUMWOLF-105; ADR-0006, дополнение
 * о переходе смерти): целые тики от первого кадра исхода 'death' по часам
 * точки сборки (deathStartedAt), тем же, что питают renderer.setDeathAge.
 * Передаётся с КАЖДЫМ вызовом, пока машина в 'game': ui ведёт по нему окно
 * каймы и падения, гашение и показ экрана — своих часов у ui нет. Прочие
 * исходы и reduced-motion путь получают undefined: у 'fail'/'evacuation'
 * перехода нет, а экран смерти без возраста показывается сразу (контракт
 * поля — OutcomeData, ui/types.ts).
 */
function outcomeDataOf(
  snap: Snapshot,
  outcome: RaidOutcome,
  deathAgeTicks: number | undefined,
): OutcomeData {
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
    deathCause: deathCauseOf(snap, lead.id),
    deathAgeTicks,
  };
}

/**
 * Драйвер места 0 хоста живёт с комнатой (его подписка на концентратор —
 * РАНЬШЕ комнаты: хеш чекпоинта пишется в журнал после тика хоста, ws-room.ts),
 * а Sim появляется только на старте Рейда (driver.reset). До старта тикать
 * нечего: концентратор не выпускает пакетов без hub.start(). Заглушка
 * соответствует контракту драйвера (TickableSim) и никогда не вызывается.
 */
const NO_SIM: TickableSim = {
  apply() {},
  update() {},
};

/** Отказ комнаты словами для игрока (каркас; канон текстов — SUMWOLF-246). */
function rejectText(detail: GuestReject | 'retry' | undefined): string {
  switch (detail) {
    case 'noRoom':
      return 'Комната с таким кодом не найдена';
    case 'full':
      return 'В комнате нет свободных мест';
    case 'started':
      return 'Рейд в этой комнате уже идёт';
    case 'protocol':
      return 'Хост говорит на другой версии протокола — обновите страницу';
    case 'hostLost':
      return 'Хост не вернулся — комната закрыта';
    default:
      return 'Вход в комнату отклонён';
  }
}

/** Код комнаты из поля: «abc def» / «ABC-DEF» → 6 знаков алфавита; пусто — не код. */
function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '');
}

/**
 * Прогрев модулей карт (ADR-0009 п. Г): preloadRaids на простой страницы после
 * первого show('menu') — до прогрева игра работает как сегодня, меню не ждёт
 * данных. Путь start сетевого Рейда держится на прогреве (ADR-0009 п. В.5,
 * дополнение SUMWOLF-272): холодный кэш после `start` ронял бы пакеты до
 * подписки драйвера гостя; потеря самовосстанавливается через desync, реплей
 * которого буферизован комнатой (окно пересборки), но прогрев убирает сам
 * случай — сетевого запроса чанка после `start` нет. Окно пересборки
 * (desync-путь) на прогреве НЕ держится — его буферизует комната. Планирование
 * — idle-колбэк; среда без него (мини-DOM смоуков) — таймер простоя. Отказ
 * прогрева — не ошибка страницы: реальный старт Рейда повторит загрузку
 * (preloadRaids отказ глотает сам, но не молча — warn в консоль); провал
 * первого прогрева закрывается одним повтором при входе в сетевое лобби
 * (LOW-2 272).
 */
function scheduleRaidWarmup(): void {
  onIdle(() => {
    void preloadRaids();
  });
}

/**
 * Планировщик фонового прогрева: idle-колбэк страницы, среда без него
 * (мини-DOM смоуков) — таймер простоя. Прогрев не конкурирует с кадром меню и
 * лобби; отказ задачи — дело самой задачи (preloadRaids глотает сам, прогрев
 * sim ниже — warn).
 */
function onIdle(task: () => void): void {
  const idle = (window as Window & { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback;
  if (typeof idle === 'function') {
    idle(task);
    return;
  }
  setTimeout(task, 0);
}

/**
 * Прогрев графа симуляции (SUMWOLF-332; ADR-0009 п. Е.15) — по входу в
 * сетевое лобби, тем же планировщиком, что и повторный прогрев карт.
 *
 * ПОЧЕМУ. Путь `start` гостя держится на прогреве (ADR-0009 п. В.5): пакеты
 * до подписки драйвера теряются, и потеря самовосстанавливается через desync
 * — чекпоинт и реплей. Прогрев модулей карт (п. Г) закрывал только карты:
 * сборка Sim гостя (buildRaidSim) ждёт и чанк `./sim/sim` (loadSim), который
 * до этой правки запрашивался первым стартом Рейда — то есть самим `start`
 * (п. Е.12: «отдельного прогрева нет»). Страховка В.5 стала штатным путём
 * первого сетевого Рейда на холодном кэше. Теперь чанк графа запрашивает
 * показ лобби — задолго до «Начать Рейд» (комната, сбор Отряда): между
 * `start` и подпиской драйвера сетевых запросов нет — инвариант п. Г.
 *
 * ПОЧЕМУ ЛОББИ, А НЕ МЕНЮ. Прогрев на boot грузил бы чанк (≈80 kB, gzip ≈27)
 * и тому, кто не пойдёт в Рейд, — принцип п. Е.14 «греем только то, что видит
 * каждый»; синглу холодный старт не вредит: путь асинхронный, брифинг ждёт
 * с заблокированной кнопкой (п. В.3), потерь нет.
 *
 * Отказ прогрева — не ошибка страницы: отказ чанка глотается, но не молча
 * (warn в консоль); реальный старт Рейда повторит загрузку — динамический
 * import() не кэширует неудачу, loadSim контракта не меняет. Корректность
 * пути `start` на этом НЕ держится — по-прежнему страховка В.5 (окно
 * пересборки буферизует комната).
 */
function scheduleSimWarmup(): void {
  onIdle(() => {
    void loadSim().catch((error: unknown) => {
      console.warn('Прогрев графа симуляции не удался — старт Рейда повторит загрузку', error);
    });
  });
}

function main(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('Не найден canvas#game');

  // Порядок не значим: рендер держит элемент, экранная машина — место в DOM.
  // Тип — конкретный: высоту вида на Рейд называет startRaid (setViewHeight),
  // в контракте Renderer этого слота нет (SUMWOLF-229 — решение за architect).
  // Рейд-стек — лениво (ADR-0009 п. Е.13): renderer/HUD-модули вне boot-графа,
  // собираются первым Рейдом (ensureRaidView в beginRaid); меню и экраны
  // работают без них. Тип держателя — конкретный: высоту вида на Рейд называет
  // startRaid (setViewHeight), в контракте Renderer этого слота нет (SUMWOLF-229);
  // возраст перехода смерти подаёт цикл кадра (setDeathAge, SUMWOLF-105) — то же
  // расширение поверхности класса, в контракт включается вместе с высотой вида.
  let renderer: CanvasRenderer | null = null;
  // Модули HUD и шрифт кадра («М-8») — тот же чанк, что renderer: beginRaid
  // собирает оверлей из них на каждый Рейд (ADR-0006 п. 3 — ui не собирает
  // точку сборки, получает инструмент).
  let raidView: {
    createHudOverlay: typeof import('./ui/hud/overlay').createHudOverlay;
    frameText: FrameText;
  } | null = null;
  const ensureRaidView = onceLoader(async () => {
    const [cr, hud] = await Promise.all([
      import('./render/canvas-renderer'),
      import('./ui/hud/overlay'),
    ]);
    raidView = { createHudOverlay: hud.createHudOverlay, frameText: cr.frameText };
    renderer = new cr.CanvasRenderer(canvas); // буфер 320×200, вид — сингл 160 до первого Рейда
  });
  // Аудио — AudioHandle-фасад над ленивым движком (ADR-0009 п. Е.13; фиксы
  // ревью 321 — персистентность/шторм/ленивость):
  //  - персистентность НЕ зависит от чанка: зеркала сеются из storage при
  //    маунте (readAudioSettings — те же ключи, что читает конструктор
  //    движка); интегратор-репро «preset → reload» — затирания нет;
  //  - намерение ЖИВОЙ сессии старше storage: touched-флаги применяются
  //    движку после загрузки, нетронутые зеркала storage не переписывают;
  //  - шторм ретраймов (RAF зовёт whenAudio каждый кадр): ретрай недоступного
  //    чанка не чаще AUDIO_RETRY_BACKOFF_MS, отказ глотается — намерение
  //    живёт в зеркалах и применит успешный loadAudio;
  //  - жест автоплея: одноразовый слушатель страницы грузит движок и зовёт
  //    unlock (свой bindGesture движка вешается позже и этот жест не увидит).
  let audioEngine: AudioHandle | null = null;
  // Настройки звука — storage, ЗОНА ФАСАДА (гвард ADR-0006: в src/audio
  // storage живёт только в engine.ts; фасаду нужно читать их ДО загрузки
  // движка — сеять зеркала, интегратор-репро «preset → reload», 321). Ключи и
  // дефолт дублируют engine.ts сознательно: движок читает то же storage при
  // сборке, расхождений нет.
  const AUDIO_STORAGE_MUTED = 'sumwolf:audio:muted';
  const AUDIO_STORAGE_VOLUME = 'sumwolf:audio:volume';
  const AUDIO_DEFAULT_VOLUME = 0.8;
  function readAudioStorage(): { readonly muted: boolean; readonly volume: number } {
    let muted = false;
    let volume = AUDIO_DEFAULT_VOLUME;
    try {
      if (localStorage.getItem(AUDIO_STORAGE_MUTED) === '1') muted = true;
      const raw = localStorage.getItem(AUDIO_STORAGE_VOLUME);
      const parsed = raw === null ? Number.NaN : Number(raw);
      if (Number.isFinite(parsed)) volume = Math.min(1, Math.max(0, parsed));
    } catch {
      // хранилище недоступно — дефолты, не ошибка
    }
    return { muted, volume };
  }
  function writeAudioStorage(settings: { readonly muted?: boolean; readonly volume?: number }): void {
    try {
      if (settings.muted !== undefined) localStorage.setItem(AUDIO_STORAGE_MUTED, settings.muted ? '1' : '0');
      if (settings.volume !== undefined) localStorage.setItem(AUDIO_STORAGE_VOLUME, String(settings.volume));
    } catch {
      // хранилище недоступно — состояние живёт до перезагрузки
    }
  }
  const bootAudio = readAudioStorage();
  let audioMuted = bootAudio.muted;
  let audioVolume = bootAudio.volume;
  let audioRetryAt = 0; // performance.now(), мс: в недоступный чанк — не чаще backoff
  const AUDIO_RETRY_BACKOFF_MS = 5000;
  /** Ключ Рейда — намерение фасада: в backoff-окне движок получает его при сборке (SUMWOLF-377). */
  let audioRaidId: string | undefined;
  const loadAudio = onceLoader(async () => {
    const { AudioEngine } = await import('./audio');
    audioEngine = new AudioEngine(); // движок сам читает storage — намерения фасада уже записаны
    if (audioRaidId !== undefined) audioEngine.beginRaid(audioRaidId); // Рейд мог начаться до сборки движка
    return audioEngine;
  });
  const whenAudio = (fn: (a: AudioHandle) => void): void => {
    const engine = audioEngine;
    if (engine !== null) {
      fn(engine);
      return;
    }
    if (performance.now() < audioRetryAt) return; // backoff: намерение живёт в зеркалах
    audioRetryAt = performance.now() + AUDIO_RETRY_BACKOFF_MS;
    void loadAudio()
      .then(fn)
      .catch(() => undefined);
  };
  window.addEventListener(
    'pointerdown',
    () => { void loadAudio().then((a) => a.unlock()); },
    { once: true },
  );
  window.addEventListener(
    'keydown',
    () => { void loadAudio().then((a) => a.unlock()); },
    { once: true },
  );
  const audio: AudioHandle = {
    get isMuted() {
      return audioEngine !== null ? audioEngine.isMuted : audioMuted;
    },
    get volume() {
      return audioEngine !== null ? audioEngine.volume : audioVolume;
    },
    setMuted(muted) {
      audioMuted = muted;
      writeAudioStorage({ muted }); // намерение = storage: движок соберётся с ним же
      whenAudio((a) => a.setMuted(muted));
    },
    setVolume(volume) {
      audioVolume = volume;
      writeAudioStorage({ volume }); // то же: движок при сборке читает записанное
      whenAudio((a) => a.setVolume(volume));
    },
    toggleMuted() {
      this.setMuted(!this.isMuted);
      return this.isMuted;
    },
    uiClick() {
      whenAudio((a) => a.uiClick());
    },
    uiHover() {
      whenAudio((a) => a.uiHover());
    },
    uiConfirm() {
      whenAudio((a) => a.uiConfirm());
    },
    uiDeny() {
      whenAudio((a) => a.uiDeny());
    },
    init() {
      void loadAudio();
    },
    unlock() {
      whenAudio((a) => a.unlock());
    },
    onSnapshot(snap) {
      whenAudio((a) => a.onSnapshot(snap));
    },
    setRaidAudioActive(active) {
      whenAudio((a) => a.setRaidAudioActive(active));
    },
    beginRaid(raidId) {
      audioRaidId = raidId; // намерение живёт в зеркале: backoff-окно не теряет ключ настроения
      whenAudio((a) => a.beginRaid(raidId));
    },
    dispose() {
      whenAudio((a) => a.dispose());
    },
  };
  // Экраны получают движок как UiAudio: звук кнопок с первого клика, mute.
  const screens = mountScreens(canvas, audio); // DOM вокруг кадра
  // Дефолт поля «Адрес релея» (relay-url): вшитый в сборку адрес, иначе — по
  // схеме страницы (https → wss того же хоста, http → релей ЛВС :8099).
  screens.netLobby.setRelayUrl(defaultRelayUrl(window.location.href, import.meta.env.VITE_RELAY_URL));

  /** «Рейд идёт» — единственный предикат ввода; источник один — экранная машина. */
  const raidIsRunning = (): boolean => screens.state === 'game';
  const gate = new InputGate(raidIsRunning);
  // Слушатели window, живут со страницей.
  new KeyboardController(gate);
  /**
   * Локальное лобби общего экрана выведено из UI (SUMWOLF-257, канон §4.4):
   * привязка пада к месту жила только в 'lobby', экрана больше нет — пад
   * никогда не привяжется, ввод мест 1–4 в сингл-пути не возникает. Контроллер
   * сохранён в коде (ADR-0007 п. 5; возврат локального коопа — решение
   * владельца, не UI-задача): точка сборки подаёт inLobby всегда false, poll
   * работает без привязок — boundSeats пуст, команды мест не формируются,
   * lostSeats пуст.
   */
  const inLobby = (): boolean => false;
  /**
   * Адресация ввода падов (SUMWOLF-208): приёмник места в контроллере ставит
   * команде номер МЕСТА ЛОББИ (seatSinkOf: «команду места k ведёт
   * оперативник k»), а Отряд стартует плотно — номер оперативника в Рейде
   * может быть меньше номера места (в лобби дыра: место 2 подтверждено при
   * свободном месте 1). Таблица «место → оперативник» заполняется в startRaid
   * тем же уплотнением, что составляет классы мест 1..N−1; пока Рейда нет —
   * пуста. Команда места вне Рейда отбрасывается без исключения — то же
   * правило, что в sim для номера вне Отряда. Клавиатура и мышь идут мимо:
   * их команды без номера ведёт оперативник 0 (в сети гость адресует их
   * своим местом — seatSinkOf драйвера, startGuestRaid).
   *
   * Сетевой Рейд (SUMWOLF-160): пады общего экрана в нём не участвуют — место
   * у каждого клиента одно и своё, привязку мест решает хост через комнату
   * (welcome, §4.13). Команда пада в сетевом Рейде отбрасывается в padSink,
   * до вентиля: иначе через таблицу она вела бы оперативника удалённого места.
   * После вывода локального лобби (SUMWOLF-257) ветка жива как guard: в
   * сингл-пути мест 1–4 нет, в сети — отброс до таблицы.
   */
  const operativeOfSeat = new Map<number, PlayerId>();
  /**
   * Пул потерянных мест Отряда для HUD (DESIGN.md §4.12.2, SUMWOLF-220):
   * «пад потерян» живёт в input-домене, sim его не видит (ADR-0007 п. 5), поле
   * Snapshot не заводится (ADR-0007 п. 8). Здесь МЕСТО лобби переводится в
   * номер оперативника (таблица выше) — ряд Отряда и кресты стоят по местам
   * Рейда. Массив один, мутируется на месте: оверлей читает его каждый кадр,
   * рендер получает ту же ссылку вторым аргументом setOverlay (канон) —
   * аллокаций на кадре нет. В сети место = оперативник (таблица тождественная),
   * а потерю места решает хост (onSeatNetState).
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
  /** Текущий Рейд; null — Рейда нет (Sim ещё не создан). */
  let raid: Raid | null = null;
  /**
   * ЧАСЫ ПЕРЕХОДА СМЕРТИ — метка первого кадра исхода 'death' (SUMWOLF-105;
   * DESIGN §5.4/§4.10; ADR-0006 п. 6 и «Дополнение — переход смерти»).
   * Домен — `now` цикла кадра (rAF), мс; −1 — перехода нет (Рейд без исхода
   * 'death', новый Рейд).
   *
   * ЧТО ЗДЕСЬ РЕШЕНО — часы ОДНИ, в точке сборки. С тика исхода sim заморожен
   * (ADR-0006 п. 6): Snapshot.tick стоит, и по нему возраст перехода не
   * посчитать. Поэтому в кадре исхода 'death' цикл сам ведёт возраст — целые
   * тики от метки — и ДО draw() подаёт его рендеру:
   *
   *   если snap.outcome === 'death':
   *     если deathStartedAt < 0: deathStartedAt = now      // первый кадр, возраст 0
   *     renderer.setDeathAge(floor((now − deathStartedAt) / DEATH_TICK_MS))
   *   renderer.draw(view)
   *
   * Движок часов не читает (ADR-0001): кадр остаётся функцией данных кадра,
   * возраст — такие же данные кадра, как тик. Хронологию знает движок
   * (engine/death-transition.ts: 0…8 — кайма, 9…44 — камера падает, с 45 —
   * горизонт стоит); «сколько длится» для показа экрана — ui (§4.10).
   *
   * ПАУЗА ПОВЕРХ ПЕРЕХОДА НЕ ОТКРЫВАЕТСЯ: Рейд уже проигран. Без запрета
   * пауза (Esc через потерю захвата, Start пада) вставала на умирающий кадр —
   * кадр движка замирал на недоупавшем горизонте, а часы перехода уходили
   * вперёд, и экран смерти выскакивал поверх паузы. Инвариант держат три
   * стороны: ui — Esc в окне перехода глотает (screens.ts, escapeGuard);
   * точка сборки — потерю захвата, Start пада и просьбу гостя о паузе
   * (pauseAllowed ниже; просьба может прийти в уже открытое окно — Esc гостя
   * за RTT до тика гибели); сеть — паузу хоста на исходе не ставит (case
   * 'pause' требует outcome === undefined). Поэтому часам стопориться на
   * паузе не нужно — этого состояния нет.
   *
   * СБРОС — beginRaid (новый Рейд). Сам рендер снимает устаревший возраст в
   * кадре живого Ведущего (CanvasRenderer.draw) — повторного перехода из
   * прошлого Рейда не бывает.
   *
   * ХОД ДЛЯ ui — тот же возраст, из этих часов: `OutcomeData.deathAgeTicks`
   * (целые тики; контракт поля — ui/types.ts) подаётся с каждым showOutcome
   * исхода 'death', пока машина в 'game' (outcomeDataOf). Ui ведёт по нему
   * окно каймы и падения, гашение и показ экрана (screens.ts,
   * stepDeathVeil); собственных часов у ui нет — второй хронологии не
   * существует. Возраст считается один раз за кадр и уходит обоим: рендеру
   * (setDeathAge) и ui (deathAgeTicks).
   */
  let deathStartedAt = -1;
  /**
   * Пауза допустима, только когда Рейд идёт и перехода смерти нет
   * (SUMWOLF-105): метка часов перехода стоит — значит кадр умирающий, пауза
   * поверх него не открывается (см. «пауза поверх перехода не открывается»
   * выше). Держат: локальные поводы (потеря захвата курсора, Start пада) и
   * просьба гостя о паузе, приходящая хосту (onPauseRequest) — та может
   * догнать уже открытое окно перехода. Esc обрабатывает сам ui
   * (escapeGuard). Пауза хоста по `pause` — протокол: на исходе не ставится
   * (case 'pause' требует outcome === undefined), гвард ей не нужен.
   */
  const pauseAllowed = (): boolean => raidIsRunning() && deathStartedAt < 0;
  /**
   * Локальный старт в полёте (ADR-0009 п. В.3): сборка Sim асинхронна — await
   * ленивой фабрики карты. Второй клик и Esc-переходы в ожидании второй Sim
   * не собирают; флаг снимается, когда старт дошёл до конца (Рейд поднят или
   * данные отвергнуты).
   */
  let raidStartInFlight = false;
  const padSink: CommandSink = {
    apply(cmd) {
      // Номер места ставит seatSinkOf безусловно (gamepad.ts): команда пада без
      // номера — ошибка проводки контроллера, она отбрасывается, а не ведёт
      // оперативника 0, как клавиатура. Для смоука сборки это не молчание: проба
      // считает поданное контроллером и пришедшее в вентиль (tests/integration,
      // секция H) — расхождение и есть отброшенное здесь. Сguard'ом 257 живёт и
      // локальный Рейд: мест 1–4 в сингле нет, любая номерная команда падает в
      // таблицу мимо (см. inLobby выше).
      if (cmd.playerId === undefined) return;
      if (raid !== null && raid.kind === 'net') return; // сетевой Рейд: пады общего экрана не ведут чужих оперативников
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
    // Локальное лобби выведено из UI (SUMWOLF-257): привязки мест не бывает —
    // inLobby всегда false (см. объявление выше).
    inLobby,
    onPause: () => {
      if (pauseAllowed()) screens.show('pause');
    },
    onSeatLost: (seat) => onSeatTransition(seat, true),
    onSeatBack: (seat) => onSeatTransition(seat, false),
  });
  // Захват курсора (SUMWOLF-65): кадр ввод получает здесь, сам элементы
  // страницы не ищет (ADR-0006 п. 1–2). Потеря захвата в 'game' — не по воле
  // игры — пауза: без взгляда игрока Рейд не идёт (DESIGN §4.10).
  const mouse = new MouseController(gate, raidIsRunning, canvas, {
    onLockLost: () => {
      if (pauseAllowed()) screens.show('pause');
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

  /**
   * Состав Отряда к старту Рейда (SUMWOLF-151): места и классы, ВКЛЮЧАЯ
   * место 0 (хост). Приходит перед onStartRaid на том же «Входе в пузырь»;
   * «Повторить Рейд» ведёт тот же состав — как и тот же класс (состав
   * обновится только на следующем «Входе в пузырь»).
   *
   * Контракт Sim (sim.ts, state.ts activateSquad): 3-й аргумент — класс
   * места 0, 4-й — ТОЛЬКО места 1..N−1 по возрастанию номера. Состав приходит
   * целиком, поэтому место 0 из 4-го аргумента исключается (SUMWOLF-208:
   * «соло» с местом 0 в списке давало Отряд из двух — место 0 и фантом места 1
   * того же класса на Точке входа [1]; гибель места 0 не была исходом).
   * Сингл-путь «Одиночная игра» (SUMWOLF-257) всегда даёт один элемент —
   * место 0: Отряд из одного, 4-й аргумент пуст.
   */
  let pendingSquad: readonly SquadEntry[] = [];
  screens.onStartSquad((squad) => {
    pendingSquad = squad;
  });

  /**
   * Классы мест 1..N−1 для конструктора Sim — из состава: без места 0 (его
   * класс идёт 3-м аргументом), по возрастанию номера места, БЕЗ пропусков —
   * Sim нумерует Отряд плотно. Решение: при старте места упаковываются подряд
   * по номеру (состав — кто с каким классом — тот же; номер места в Рейде у
   * игрока с «дырой» меньше номера места), и ввод падов адресуется по той же
   * таблице (padSink). Локальное лобби с местами 1–4 выведено из UI
   * (SUMWOLF-257) — в сингл-пути упаковка даёт пустой список; механизм остаётся
   * для возврата локального коопа (решение владельца, не UI-задача).
   */
  const packedSquad = (): readonly SquadEntry[] =>
    pendingSquad
      .filter((entry) => entry.seat !== 0)
      .sort((a, b) => a.seat - b.seat);

  /** Пауза в сети поставлена этим клиентом (кадр не повторяет запрос/остановку). */
  let netPaused = false;
  /** Гость пересобирает Sim по журналу после desync: «Расхождение — Рейд пересобран» — по догоне, не сейчас. */
  let desyncRebuilding = false;
  /** Гость попросил паузу (pauseReq) и ответа хоста ещё не было: resume без pause — «Отказ хоста». */
  let pauseReqPending = false;
  /** Хост держит паузу (гость узнаёт из `pause`/`resume`): «Продолжить» гостя ждёт. */
  let hostPaused = false;

  /** Места союзников в сети: все, кроме своего, по возрастанию (таблица тождественна — место = оперативник). */
  const netMateSeats = (squadSize: number, own: PlayerId): number[] => {
    const seats: number[] = [];
    for (let seat = 0; seat < squadSize; seat++) if (seat !== own) seats.push(seat);
    return seats;
  };

  /**
   * Новый Рейд для презентации: адресация мест, HUD-оверлей, высота вида,
   * звук, ввод и 'game'. Общее локального и сетевого старта; разница — в
   * транспорте, составе союзников и жесте игрока (захват курсора просится
   * только из жеста: старт по сети жестом не является — гость захватит курсор
   * первым «Продолжить»).
   * @param mateSeats — места союзников по возрастанию (локально — места лобби с уплотнением, в сети — 1..N−1).
   * @param lostSeats — места, потерянные до старта (пад, не вернувшийся с прошлого Рейда); в сети пусто.
   * @param raidId — id Рейда реестра (RAID_MAPS): тот же ключ, что хост называет в `start`;
   *   по нему эмбиент выбирает настроение Рейда (SUMWOLF-377) и цель — `goal`.
   */
  const beginRaid = async (
    transport: CommandSink,
    mateSeats: readonly number[],
    lostSeats: readonly number[],
    gesture: boolean,
    goal: string,
    raidId: string,
  ): Promise<void> => {
    // Рейд-стек — до первого касания renderer/оверлея: пути старта уже
    // асинхронные (SUMWOLF-272), меню загрузку не ждёт (ADR-0009 п. Е.13).
    await ensureRaidView();
    const view3d = renderer;
    const view = raidView;
    if (view3d === null || view === null) {
      throw new Error('Рейд-стек не собран: старт обязан прогреть ensureRaidView');
    }
    // Отряд стартует плотно: союзники по порядку становятся оперативниками 1..N−1.
    // Таблица адресации ввода падов и пула мест — из того же порядка.
    operativeOfSeat.clear();
    mateSeats.forEach((seat, index) => operativeOfSeat.set(seat, (index + 1) as PlayerId));
    // Пул потерянных мест — с нового Рейда заново (§4.12.2): пад, потерянный в
    // прошлом Рейде и не вернувшийся, сеется МОЛЧА — перехода в этом Рейде не
    // было, ряд покажет крест без плашки «отключился».
    seatsLost.length = 0;
    for (const seat of lostSeats) {
      const operative = operativeOfSeat.get(seat);
      if (operative !== undefined && !seatsLost.includes(operative)) seatsLost.push(operative);
    }
    // HUD-оверлей — на Рейд: его презентационное состояние (курсор событий,
    // очередь плашек, след Ведущего) начинается с нового Рейда. Шрифт кадра
    // («М-8») и пул потерянных мест вводятся здесь — ui не собирает точку
    // сборки, только получает инструмент (ADR-0006 п. 3). Цель Рейда — данные
    // реестра по id (SUMWOLF-302/306, RAID_META.goal): HUD-строка «Цель: …».
    const overlay = view.createHudOverlay(view.frameText, () => seatsLost, goal);
    hud = overlay;
    // Высота 3D-вида — на Рейд по составу Отряда (DESIGN §4.1, ADR-0005 п. 1–2;
    // SUMWOLF-229): в коопе под вид встаёт HUD-ряд Отряда (строки 132–159,
    // §4.12.1), вид — 160 − 28 = 132 строки, в сингле — 160 (VIEW_3D); статусбар
    // в обоих случаях на 160–199. Фиксируется здесь, при входе в пузырь, и
    // внутри Рейда не меняется: смена Ведущего, гибель и потеря пада движок не
    // пересоздают (§4.1; состав фиксирован, ADR-0007 п. 11). Ряд и указатели
    // HUD считают ту же высоту (squadViewHeight, src/ui/hud/squad-row.ts).
    // Кооп — Отряд из двух и больше.
    view3d.setViewHeight(mateSeats.length > 0 ? VIEW_3D.height - SQUAD_ROW_H : VIEW_3D.height);
    view3d.setOverlay(overlay, seatsLost); // тот же пул — канон §4.12.2
    // Новый Рейд для звука: курсор событий с нуля — история не проигрывается.
    // raidId — ключ настроения эмбиента (SUMWOLF-377): тот же id реестра, что у
    // цели; незнакомый id аудио переводит на заглушку само (контракт AudioHandle).
    audio.beginRaid(raidId);
    // Часы перехода смерти — с нового Рейда (SUMWOLF-105): метки нет, возраст
    // не течёт из прошлого Рейда; у рендера устаревший возраст снимет первый
    // же кадр живого Ведущего.
    deathStartedAt = -1;
    // Пауза сети — с нового Рейда: ни этого клиента, ни хоста.
    netPaused = false;
    hostPaused = false;
    desyncRebuilding = false;
    pauseReqPending = false;
    screens.setResumeEnabled(true);
    screens.setPauseNote(null);
    gate.open(transport);
    screens.show('game'); // ввод открыт: вентиль смотрит на screens.state
    if (gesture) mouse.requestLock(); // жест игрока есть («Вход в пузырь») — курсор кадру
  };

  /**
   * Начать Рейд с классом — единственная точка, где возникает Sim (локальный
   * путь). Асинхронная точка старта (ADR-0009 п. В.3): карта приходит промисом
   * ленивой фабрики; beginRaid — после сборки Sim. Второй вызов в ожидании
   * (raidStartInFlight) второй Sim не собирает; игрок, ушедший с экрана старта
   * (Esc из брифинга/исхода), в 'game' не попадает — начинать Рейд без его
   * жеста нельзя.
   */
  const startRaid = async (classId: ClassId): Promise<void> => {
    if (raidStartInFlight) return; // старт в полёте: повторный вход не собирает второй Sim
    const fromState = screens.state; // брифинг («Вход в пузырь») или экран исхода («Повторить Рейд»)
    raidStartInFlight = true;
    // Сборка карты — Promise (ADR-0009 п. В.3/Е.3): брифинг ждёт с заблокированным
    // «Входом в пузырь» и строкой «Сборка Рейда…»; прежний отказ не переживает
    // новую попытку.
    screens.setBriefingError(null);
    screens.setBriefingBusy(true);
    try {
      // Отряд стартует плотно: подтверждённые места 1..N−1 по возрастанию номера
      // становятся оперативниками 1..N−1. Таблица адресации ввода падов — из
      // того же порядка (padSink выше).
      const mates = packedSquad();
      // Рейд — выбор экрана raidSelect (ADR-0009 п. Е.4, умолчание RAID1_ID);
      // читается до await, чтобы карта строилась ровно для названного id.
      const raidId = screens.selectedRaidId();
      // Сложность — выбор экрана «Сложность» (SUMWOLF-301, РВ-3), тоже до
      // await. Сетевой путь значения не читает: у сети свой выбор Хоста в
      // лобби (SUMWOLF-300 Ф4, протокол v4 StartMsg.difficulty —
      // netLobby.difficultyId()), общий localStorage у них другой.
      const difficulty = screens.selectedDifficulty();
      // Класс, состав Отряда и сложность входят в sim один раз — здесь
      // (ADR-0006 п. 4, ADR-0007 п. 3). Ошибка данных Рейда не глотается: до
      // show('game') дело не доходит, UI остаётся на брифинге со строкой отказа.
      const { Sim } = await loadSim();
      const sim = new Sim(
        RAID_SEED,
        await raidMapOf(raidId), // карта — из реестра данных, как и в сети
        classId,
        mates.map((entry) => entry.classId),
        difficulty,
      );
      if (screens.state !== fromState) return; // игрок ушёл, пока карта собиралась — Рейд без жеста не поднимаем
      const transport = new LoopbackSink(sim);
      raid = { kind: 'local', sim, classId, transport };
      await beginRaid(transport, mates.map((entry) => entry.seat), gamepads.lostSeats(), true, goalOf(raidId), raidId);
    } catch (error) {
      // Ошибка данных — строка состояния брифинга (ADR-0009 п. Е.3, pelena4)
      // плюс консоль для разработчика: молчаливого проглатывания нет.
      console.error('Рейд не собран', error);
      if (screens.state === fromState) screens.setBriefingError(`Рейд не собран: ${messageOf(error)}`);
    } finally {
      screens.setBriefingBusy(false); // строку ошибки это не стирает (тон error переживает)
      raidStartInFlight = false;
    }
  };
  screens.onStartRaid(startRaid);

  // «Продолжить» из паузы: Рейд тот же, ввод — снова в его транспорт. Без этого
  // ввод в Рейде мёртв: вентиль закрывается на каждом кадре вне 'game', а
  // нейтрализация паузы применена на первом тике после возврата. Саму паузу и
  // Esc ведёт экранная машина (DESIGN §4.10); ui вызывает слушатель до 'game'.
  // В сети (SUMWOLF-160) хост этим же жестом снимает паузу у всех (resume);
  // гость только возвращается в кадр — паузу снимает хост, и экранная машина
  // не зовёт слушателя, пока «Продолжить» заблокирована.
  screens.onResume(() => {
    if (raid !== null) {
      gate.open(raid.kind === 'local' ? raid.transport : raid.input);
      if (raid.kind === 'net') {
        netPaused = false;
        if (raid.role === 'host' && raid.session.room instanceof WsRoomHost) raid.session.room.resume();
        screens.setPauseNote(null);
      }
    }
    mouse.requestLock(); // «Продолжить» — жест игрока: захват снова
  });

  // Кнопки экранов исхода. «Повторить Рейд» / «Новый Рейд» — тот же путь с
  // новым Sim и тем же классом: читать выбранный в рейле класс нельзя — рейл
  // мог остаться позади (ADR-0006 п. 4). Сетевой Рейд окончен — комната одна
  // на Рейд (`start` уходит один раз за комнату, ws-room.ts): «Повторить» ведёт
  // в сетевое лобби за новой комнатой, «В меню» — в меню; сессия закрыта.
  screens.onOutcomeAction((action) => {
    if (raid !== null && raid.kind === 'net') {
      disposeNet();
      raid = null;
      if (action === 'retry') {
        screens.netLobby.setStatus('Рейд окончен — создайте новую комнату или войдите по коду');
        screens.showNetLobby();
      } else screens.show('menu');
      return;
    }
    if (action === 'retry' && raid !== null) void startRaid(raid.classId); // асинхронная точка старта (ADR-0009 п. В.3)
    else screens.show('menu');
  });
  screens.setOutcomeActionsReady(true);

  // ============================================================================
  // Сеть (SUMWOLF-160, волна 5): сессия, хост, гость, пауза, потеря мест.
  // ============================================================================

  /** Текущая сетевая сессия (лобби и Рейд); null — сеть не занята. */
  let net: NetSession | null = null;
  /** Класс, который гость выбрал в лобби (уходит хосту с welcome). */
  let guestClassId = DEFAULT_CLASS_ID;
  /**
   * «Начать Рейд» хоста в полёте (ADR-0009 п. В.4): сборка Sim асинхронна —
   * повторный клик в ожидании второго `start` не отправляет.
   */
  let hostStartInFlight = false;

  /**
   * Закрыть сессию: драйвер (→ транспорт: концентратор хоста / комната гостя
   * с leave), комната (хост закрывает ссылку), признаки паузы — по умолчанию.
   * Идемпотентно; состояние экрана не трогает — куда идти, решает вызывающий.
   */
  const disposeNet = (): void => {
    const session = net;
    if (session === null) return;
    net = null;
    session.driver?.dispose();
    session.room.dispose();
    netPaused = false;
    hostPaused = false;
    screens.setResumeEnabled(true);
    screens.setPauseNote(null);
  };

  /**
   * Состояние места по решению хоста (хост: hub.onSeatState; гость: `seat`):
   * «отключён» — место потеряно, «активен» — вернулось; «подтормаживает» пул не
   * трогает (место в строю, ввод идёт). То же переходы, что пад общего экрана
   * (onSeatTransition): ряд Отряда и плашки «Игрок N отключился/подключился».
   * Своё место не считается: локальный игрок не «потерян» для себя, а пометка
   * хоста о его задержке — диагностика, не событие Отряда.
   */
  const onSeatNetState = (seat: PlayerId, state: SeatNetState): void => {
    if (raid === null || raid.kind !== 'net' || seat === raid.seat) return;
    if (state === 'disconnected') onSeatTransition(seat, true);
    else if (state === 'active') onSeatTransition(seat, false);
  };

  /** Комната хоста на экран: код, классы мест, готовность «Начать Рейд». */
  const syncHostLobby = (session: NetSession): void => {
    const room = session.room;
    if (!(room instanceof WsRoomHost)) return;
    const info = room.room;
    if (info === null) {
      screens.netLobby.setRoom(null);
      screens.netLobby.setStartEnabled(false);
      return;
    }
    // Состав — классы ВСЕХ мест по номеру (место 0 — выбор хоста в лобби на
    // момент старта; гость без pick — класс по умолчанию комнаты).
    const seats: (string | null)[] = [screens.netLobby.classId()];
    let full = true;
    for (let seat = 1; seat < session.seats; seat++) {
      const classId = room.classOf(seat as PlayerId);
      seats.push(classId === '' ? null : classId);
      if (classId === '') full = false;
    }
    screens.netLobby.setRoom({ code: info.code, seats });
    screens.netLobby.setStartEnabled(full && !room.inRaid);
  };

  /** Состояние сокета хоста → строка лобби; roomLost/superseded — терминальные. */
  const onHostNetState = (session: NetSession, state: HostNetState): void => {
    if (net !== session) return;
    const lobby = screens.netLobby;
    switch (state) {
      case 'connecting':
        lobby.setBusy(true);
        lobby.setStatus('Подключение к релею…');
        return;
      case 'connected':
        lobby.setBusy(false); // код и токен придут onRoom
        if (raid !== null && raid.kind === 'net' && raid.session === session) hud?.netLink(false); // сокет поднят — плашка в хвост (§4.12.2)
        return;
      case 'reconnecting':
        if (raid !== null && raid.kind === 'net' && raid.session === session) hud?.netLink(true); // «Соединение потеряно» и у хоста
        lobby.setStatus('Связь с релеем потеряна — переподключение…');
        return;
      case 'roomLost':
        writeStoredRoom(HOST_STORE_KEY, null);
        lobby.setBusy(false);
        lobby.setStatus('Комната закрыта релеем (хоста не было слишком долго) — создайте новую');
        session.terminal = true;
        return;
      case 'superseded':
        lobby.setBusy(false);
        lobby.setStatus('Хост этой комнаты — другая вкладка');
        session.terminal = true;
        return;
      case 'refused':
        lobby.setBusy(false);
        lobby.setStatus('Релей отказал в создании комнаты (лимит комнат или темп) — попробуйте через минуту');
        session.terminal = true;
        return;
    }
  };

  /** Состояние гостя → строка лобби; reject/kick/superseded — терминальные. */
  const onGuestNetState = (session: NetSession, state: GuestNetState, detail: GuestReject | 'retry' | undefined): void => {
    if (net !== session) return;
    const room = session.room;
    const lobby = screens.netLobby;
    switch (state) {
      case 'connecting':
        lobby.setBusy(true);
        lobby.setStatus('Подключение к релею…');
        return;
      case 'reconnecting':
        // В Рейде — плашка в кадре на весь срок состояния (§4.12.2): соединение потеряно.
        if (raid !== null && raid.kind === 'net' && raid.session === session) hud?.netLink(true);
        lobby.setStatus(detail === 'retry' ? 'Релей не принял подключение — повтор…' : 'Связь потеряна — переподключение…');
        return;
      case 'joined':
        lobby.setBusy(false);
        lobby.setStatus(`Вы в комнате — Игрок ${(room instanceof WsRoomGuest ? (room.seat ?? 0) : 0) + 1}. Ожидание хоста`);
        return;
      case 'inRaid':
        // Сокет поднят, догон кончился: плашки связи и реплея уходят в хвост; после
        // пересборки по журналу — «Расхождение — Рейд пересобран» (по догона, не в
        // момент диагностики — оверлей §4.12.2).
        if (raid !== null && raid.kind === 'net' && raid.session === session) {
          hud?.netLink(false);
          hud?.netReplay(false);
          if (desyncRebuilding) {
            hud?.netDesyncFixed();
            desyncRebuilding = false;
          }
        }
        lobby.setBusy(false); // Рейд идёт: плашки сети в кадре — SUMWOLF-246
        return;
      case 'replaying':
        if (raid !== null && raid.kind === 'net' && raid.session === session) {
          hud?.netLink(false);
          hud?.netReplay(true);
        }
        return;
      case 'rejected':
        writeStoredRoom(GUEST_STORE_KEY, null);
        lobby.setBusy(false);
        lobby.setStatus(`Отказ: ${rejectText(detail)}`);
        session.terminal = true;
        return;
      case 'kicked':
        writeStoredRoom(GUEST_STORE_KEY, null);
        lobby.setBusy(false);
        lobby.setStatus('Хост исключил вас из комнаты');
        session.terminal = true;
        return;
      case 'superseded':
        lobby.setBusy(false);
        lobby.setStatus('Это место занято другой вкладкой');
        session.terminal = true;
        return;
      default:
        return; // 'left'
    }
  };

  /** Sim гостя не собран (недоверленный start) или комната окончилась: уход с плашкой. */
  const failGuestRaid = (session: NetSession, error: unknown): void => {
    console.error('Сетевой Рейд: Sim гостя не собран', error);
    writeStoredRoom(GUEST_STORE_KEY, null);
    screens.netLobby.setStatus(`Хост прислал Рейд, который эта сборка не понимает: ${messageOf(error)}`);
    session.room.dispose(); // leave релею и хосту: место освобождается сразу
    session.terminal = true;
  };

  /**
   * Гость получил первый `start`: Sim по реестру, драйвер своего места, вход в
   * 'game'. Асинхронная точка старта (ADR-0009 п. В.5): сборка асинхронна;
   * путь start держится на прогреве модулей карт (п. Г) и графа симуляции
   * (по входу в лобби, SUMWOLF-332) со страховкой
   * самовосстановления — потерянный из-за холодного кэша тик = расхождение на
   * чекпоинте = desync, реплей которого буферизован комнатой и применяется
   * корректно при любом планировщике. Синхронные проверки недоверенного
   * входа — ДО await (buildRaidSim, fail-fast).
   */
  const startGuestRaid = async (session: NetSession, start: StartMsg, inputDelayTicks: number): Promise<void> => {
    const room = session.room;
    // Уже начат (драйвер есть) или в сети другой Рейд — повторный start комната гасит сама;
    // прежний ЛОКАЛЬНЫЙ Рейд (брошен через меню) не помеха — его сменяет сетевой, как «Повторить».
    // Сборка в полёте (building) — тоже повторный вход: второй Sim не собирается.
    if (!(room instanceof WsRoomGuest) || session.driver !== null || session.building || (raid !== null && raid.kind === 'net')) return;
    const seat = room.seat;
    if (seat === null) return;
    session.building = true;
    let sim: Sim;
    try {
      // Сложность — из `start` (SUMWOLF-300 Ф2, v4 StartMsg.difficulty):
      // гость собирает пресет Хоста, недоверенный вход сборщик проверяет сам.
      sim = await buildRaidSim(start.seed, start.raidId, start.squad, start.difficulty);
    } catch (error) {
      session.building = false;
      if (net === session) failGuestRaid(session, error); // сессию закрыли в окне await — её состояние не трогаем
      return;
    }
    session.building = false;
    if (net !== session) return; // комнату закрыли, пока карта собиралась — Sim не подключаем
    // Драйвер места: D — max(старт хоста, свой RTT) — подобрала комната (guestInputDelay).
    const driver = new LockstepDriver({ transport: room, sim, seats: [seat], inputDelayTicks });
    session.driver = driver;
    // Клавиатура и мышь гостя ведут ЕГО оперативника: вентиль открывается на
    // приёмник места (sink.ts), закрытие вентиля нейтрализует то же место.
    const input = seatSinkOf(driver, seat);
    raid = { kind: 'net', role: 'guest', sim, session, driver, input, seat };
    driver.start(); // ввод тиков 0..D−1 уходит сразу; тики — по пакетам хоста
    // Desync мог прийти в окне старт-сборки (холодный чанк: чужой валидный хеш
    // от прежнего Рейда на чекпоинте — security-гейт 272, MED): слушатель
    // rebuild тогда уходит (building), окно в комнате остаётся открытым —
    // точка сборки закрывает его на старт-пути; flush отдаёт queued-пакеты
    // (реплей 0..emitted) свежему Sim в порядке прихода. Вне окна — no-op.
    room.rebuildApplied();
    await beginRaid(input, netMateSeats(start.squad.length, seat), [], false, goalOf(start.raidId), start.raidId);
  };

  /**
   * Гость: хеш разошёлся (desync) — пересборка по журналу: новый Sim, тот же
   * драйвер. Асинхронная точка (ADR-0009 п. В.5): reset уходит в микрозадачу
   * await'а фабрики карты; сборка в полёте (building) повторную пересборку не
   * начинает. Залп хоста «desync + replay + пакеты» — один синхронный send и
   * может прийти одной макрозадачей (node-ws), ДО разрешившегося await — от
   * планировщика корректность не зависит: кадр `desync` открывает в комнате
   * окно пересборки, и пакеты до сигнала стоят в очереди; сразу после reset
   * точка сборки закрывает окно — room.rebuildApplied() (flush по порядку
   * прихода через обычный deliver). Иные пути (ошибка сборки, конец Рейда)
   * завершают комнату — очередь роняет dispose, вызова нет.
   */
  const rebuildGuestRaid = async (session: NetSession, start: StartMsg): Promise<void> => {
    if (raid === null || raid.kind !== 'net' || raid.session !== session || session.building) return;
    session.building = true;
    let sim: Sim;
    try {
      // Тот же `start`, что и первый сбор — Сложность Хоста в нём тоже
      // (SUMWOLF-300 Ф2): пересборка обязана дать побайтно тот же пресет,
      // иначе журнал реплея разошёлся бы с новым Sim.
      sim = await buildRaidSim(start.seed, start.raidId, start.squad, start.difficulty);
    } catch (error) {
      session.building = false;
      if (net === session) failGuestRaid(session, error);
      return;
    }
    session.building = false;
    if (raid === null || raid.kind !== 'net' || raid.session !== session) return; // Рейд кончился в окне await — подменять нечего
    const room = session.room;
    if (!(room instanceof WsRoomGuest)) return; // desync бывает только у гостя: окно закрывает точка сборки гостя
    raid.driver.reset(sim); // applied −1: пакеты реплея с 0 применятся как первые
    // Плашка «Расхождение — Рейд пересобран» — по догона (inRaid). Флаг ДО
    // rebuildApplied(): flush синхронно доводит комнату до inRaid, и кадр
    // inRaid обязан увидеть флаг — иначе «Рейд пересобран» уедет на следующий
    // цикл связи (находка wiring N2, SUMWOLF-272).
    desyncRebuilding = true;
    room.rebuildApplied(); // окно пересборки закрыто: очередь отдаётся новому Sim в порядке прихода (ADR-0009 п. В.5)
    raid = { ...raid, sim }; // кадр, хеши и звук читают новый Sim
  };

  /** Управляющие хоста, дошедшие до гостя: место, пауза, состояние мест. */
  const onGuestControl = (session: NetSession, msg: ControlMsg): void => {
    const room = session.room;
    if (!(room instanceof WsRoomGuest) || net !== session) return;
    switch (msg.t) {
      case 'welcome':
        session.seats = msg.seats;
        room.pick(guestClassId); // класс, выбранный до входа, — с назначением места
        return;
      case 'pause':
        hostPaused = true;
        pauseReqPending = false; // просьба гостя удовлетворена — отказа не будет
        if (raid !== null && raid.kind === 'net' && raid.session === session && raid.sim.getSnapshot().outcome === undefined) {
          // Пауза хоста: локальный оверлей, «Продолжить» ждёт resume. Кадр не
          // шлёт pauseReq в ответ — это уже пауза хоста.
          netPaused = true;
          screens.setResumeEnabled(false);
          screens.setPauseNote(NOTE_HOST_PAUSED);
          if (raidIsRunning()) screens.show('pause');
        }
        return;
      case 'resume':
        hostPaused = false;
        if (raid !== null && raid.kind === 'net' && raid.session === session) {
          screens.setResumeEnabled(true); // «Продолжить» гостя — жест для захвата курсора
          screens.setPauseNote(NOTE_HOST_RESUMED);
          if (pauseReqPending) hud?.pauseRequestDenied(); // resume без pause: хост просьбу не принял
        }
        pauseReqPending = false;
        return;
      case 'seat':
        onSeatNetState(msg.seat, msg.state);
        return;
      default:
        return; // reject/kick — через onNetState; replay/desync — комната
    }
  };

  /** «Создать комнату» — хост: концентратор, драйвер места 0, комната; код — в лобби. */
  const createNetRoom = (relayUrl: string, seats: number): void => {
    if (!isRelayUrl(relayUrl)) {
      screens.netLobby.setStatus('Адрес релея — ws:// или wss:// адрес');
      return;
    }
    if (!Number.isInteger(seats) || seats < 2 || seats > SQUAD_MAX) {
      screens.netLobby.setStatus(`Отряд — 2..${SQUAD_MAX} мест`);
      return;
    }
    disposeNet();
    const link = new WsLink({ url: relayUrl, clock: wallClock });
    const hub = new HostHub({ seats, clock: wallClock });
    // Драйвер места 0 — ДО комнаты: его подписка на концентратор должна стоять
    // раньше, чтобы хеш чекпоинта писался в журнал после тика хоста (ws-room.ts).
    const driver = new LockstepDriver({ transport: hub, sim: NO_SIM, seats: [0] });
    // Код и токен прежней комнаты (sessionStorage): open() шлёт host-claim —
    // вернуться в ту же комнату после обрыва/перезагрузки вкладки.
    const stored = readStoredRoom(HOST_STORE_KEY);
    const room = new WsRoomHost({
      link,
      hub,
      clock: wallClock,
      seats,
      roomCode: stored?.code,
      ownerToken: stored?.token,
      hostHash: () => raid?.sim.stateHash() ?? '',
      // pick гостя — только класс из данных сборки (security-аудит 160, LOW-8).
      isKnownClass: (id) => Object.hasOwn(CLASSES, id),
    });
    const session: NetSession = { role: 'host', link, room, hub, driver, seats, terminal: false, building: false };
    net = session;
    // Состояние места по решению концентратора: всем гостям (плашки у них) и в
    // свой пул (ряд Отряда, «Игрок N отключился»).
    hub.onSeatState((seat, state) => {
      if (net !== session) return;
      room.broadcastSeatState(seat, state);
      onSeatNetState(seat, state);
    });
    room.onRoom((code, token) => {
      if (net !== session) return;
      writeStoredRoom(HOST_STORE_KEY, { code, token });
      screens.netLobby.setStatus(`Комната создана — код ${code}. Ждите игроков`);
      syncHostLobby(session);
    });
    room.onGuestJoin(() => {
      if (net === session) syncHostLobby(session);
    });
    room.onGuestLeave(() => {
      if (net === session) syncHostLobby(session);
    });
    room.onPick(() => {
      if (net === session) syncHostLobby(session);
    });
    // Гость просит паузы — решает хост (ADR-0007 п. 8): единственный экран
    // паузы, что есть, — пауза хоста; «Продолжить» хоста и есть отказ.
    room.onPauseRequest((seat) => {
      // Тот же гвард, что у локальных поводов паузы (pauseAllowed): просьба
      // гостя может прийти, когда окно перехода смерти у хоста уже открылось
      // (Esc гостя за RTT до тика гибели) — пауза поверх умирающего кадра не
      // открывается (SUMWOLF-105). Гость к этому моменту на своей паузе —
      // его «Продолжить» покажет переход с нуля.
      if (pauseAllowed() && raid !== null && raid.kind === 'net' && raid.session === session) {
        hud?.pauseRequested(seat); // плашка в кадре «Игрок N просит паузу» (§4.12.2)
        screens.setPauseNote(`Игрок ${seat + 1} просит паузу`);
        screens.show('pause');
      }
    });
    room.onNetState((state) => onHostNetState(session, state));
    const lobby = screens.netLobby;
    lobby.setRoom(null);
    lobby.setStartEnabled(false);
    lobby.setBusy(true);
    lobby.setStatus('Подключение к релею…');
    room.open();
  };

  /** «Войти по коду» — гость: комната-транспорт; Sim и драйвер — по `start` хоста. */
  const joinNetRoom = (relayUrl: string, rawCode: string, classId: string): void => {
    if (!isRelayUrl(relayUrl)) {
      screens.netLobby.setStatus('Адрес релея — ws:// или wss:// адрес');
      return;
    }
    const code = normalizeRoomCode(rawCode);
    if (!isRoomCode(code)) {
      screens.netLobby.setStatus('Код комнаты — 6 знаков (буквы без 0/O/1/I и цифры)');
      return;
    }
    disposeNet();
    const link = new WsLink({ url: relayUrl, clock: wallClock });
    // Токен прежней сессии этого кода (sessionStorage): комната вернёт место rejoin'ом.
    const stored = readStoredRoom(GUEST_STORE_KEY);
    const room = new WsRoomGuest({
      link,
      clock: wallClock,
      roomCode: code,
      token: stored?.code === code ? stored.token : undefined,
      stateHash: () => raid?.sim.stateHash() ?? '',
    });
    const session: NetSession = { role: 'guest', link, room, hub: null, driver: null, seats: 0, terminal: false, building: false };
    net = session;
    guestClassId = classId;
    room.onToken((token) => writeStoredRoom(GUEST_STORE_KEY, { code, token }));
    room.onControl((msg) => onGuestControl(session, msg));
    room.onNetState((state, detail) => onGuestNetState(session, state, detail));
    // Точки сборки гостя асинхронны: случайное исключение вне их внутренних
    // catch не остаётся висящим Promise (LOW-4 272) — тот же исход, что отказ
    // данных: failGuestRaid (leave + плашка), молчаливой заморозки нет.
    room.onStart((start, inputDelayTicks) => {
      void startGuestRaid(session, start, inputDelayTicks).catch((error: unknown) => {
        if (net === session) failGuestRaid(session, error);
      });
    });
    room.onRebuild((start) => {
      void rebuildGuestRaid(session, start).catch((error: unknown) => {
        if (net === session) failGuestRaid(session, error);
      });
    });
    const lobby = screens.netLobby;
    lobby.setRoom(null);
    lobby.setStartEnabled(false);
    lobby.setBusy(true);
    lobby.setStatus('Подключение к релею…');
    room.join();
  };

  /**
   * «Начать Рейд» хоста: состав комнаты → Sim места 0 → `start` всем →
   * hub.start. Асинхронная точка старта (ADR-0009 п. В.4): «Начать Рейд» на
   * время сборки блокируется (setStartEnabled — паттерн лобби), повторный клик
   * в ожидании не уходит в комнату; комнату, закрывшуюся в окне await, `start`
   * не получает.
   */
  const startHostRaid = async (): Promise<void> => {
    const session = net;
    // Сетевой Рейд этой страницы уже идёт — второго `start` комната не примет; прежний
    // ЛОКАЛЬНЫЙ Рейд (брошен через меню) не помеха — его сменяет сетевой, как «Повторить».
    if (session === null || session.role !== 'host' || (raid !== null && raid.kind === 'net')) return;
    const room = session.room;
    const driver = session.driver;
    if (!(room instanceof WsRoomHost) || driver === null || room.room === null || room.inRaid) return;
    if (hostStartInFlight) return; // старт в полёте: повторный клик второго `start` не отправляет (ADR-0009 п. В.4)
    // Состав — классы всех мест по номеру: место 0 — выбор хоста, остальные —
    // pick гостей (без pick — класс по умолчанию комнаты). Свободное место
    // Рейд не начинает: Отряд фиксирован при создании (ADR-0007 п. 3), фантома
    // на Точке входа быть не должно (SUMWOLF-208).
    const squad: string[] = [screens.netLobby.classId()];
    for (let seat = 1; seat < session.seats; seat++) {
      const classId = room.classOf(seat as PlayerId);
      if (classId === '') {
        screens.netLobby.setStatus(`Игрок ${seat + 1} ещё не в комнате — Рейд ждёт`);
        return;
      }
      squad.push(classId);
    }
    // Рейд — выбор Хоста в лобби (ADR-0009 п. Е.5, умолчание RAID1_ID);
    // Сложность — выбор Хоста там же (SUMWOLF-300 Ф4, v4 StartMsg.difficulty,
    // умолчание «Глубина»; localStorage у сетевого выбора другой). Оба
    // читаются до await: Sim собирается ровно для тех id и пресета, что уйдут
    // в `start` всем — гость собирает те же.
    const raidId = screens.netLobby.raidId();
    const difficulty = screens.netLobby.difficultyId();
    hostStartInFlight = true;
    screens.netLobby.setStartEnabled(false); // «Начать Рейд» блокируется на время сборки (ADR-0009 п. В.4)
    let sim: Sim;
    try {
      sim = await buildRaidSim(RAID_SEED, raidId, squad, difficulty);
    } catch (error) {
      hostStartInFlight = false;
      if (net !== session) return; // сессию закрыли в окне await — её состояние не трогаем
      screens.netLobby.setStatus(`Рейд не собран: ${messageOf(error)}`);
      syncHostLobby(session); // доступность «Начать Рейд» — снова по состоянию комнаты
      return;
    }
    hostStartInFlight = false;
    if (net !== session || session.terminal || room.inRaid) return; // комнату закрыли/потеряли, пока карта собиралась
    raid = { kind: 'net', role: 'host', sim, session, driver, input: driver, seat: 0 };
    driver.reset(sim); // Sim места 0 подключается к драйверу, подписка жива с комнатой
    // start всем — с Сложностью Хоста (SUMWOLF-300 Ф2, v4): без поля комната
    // собрала бы DIFFICULTY_DEFAULT, и гость разошёлся бы с хостом на первом
    // чекпоинте при не-дефолтном пресете.
    room.startRaid({ seed: RAID_SEED, raidId, squad, difficulty }); // start всем, hub.start — расписание с этого момента
    driver.start(); // ввод тиков 0..D−1 уходит сразу
    await beginRaid(driver, netMateSeats(squad.length, 0), [], true, goalOf(raidId), raidId);
    syncHostLobby(session);
  };

  screens.onNetCreate((relayUrl, seats) => createNetRoom(relayUrl, seats));
  screens.onNetJoin((relayUrl, code, classId) => joinNetRoom(relayUrl, code, classId));
  screens.onNetStart(startHostRaid);
  screens.onNetBack(() => disposeNet()); // «Назад»/Esc из сетевого лобби: комната брошена, меню — экранная машина
  // Страница уходит (закрытие, перезагрузка, переход): leave релею сейчас, а не
  // по таймауту тишины — место освобождается перед гостями/хостом сразу.
  window.addEventListener('pagehide', () => disposeNet());

  /**
   * Каждый кадр сети — до снапшота: хост ведёт расписание тиков (hub.poll;
   * применённые драйвером пакеты тикают его Sim), ссылка хоста — keepalive и
   * переподключение; гость — poll() комнаты (ссылка, повтор join после
   * временного отказа, кадры → драйвер → Sim). До старта Рейда тоже: welcome,
   * pick и start приходят в тех же poll.
   */
  const pollNet = (): void => {
    const session = net;
    if (session === null) return;
    if (session.hub !== null) session.hub.poll();
    if (session.room instanceof WsRoomGuest) session.room.poll();
    else session.link.poll();
  };

  /**
   * Комната закончилась (reject, kick, roomLost, hostLost): сессия закрыта. В
   * Рейде это обрыв — Sim больше не тикает; игрока — в сетевое лобби со строкой
   * состояния, написанной обработчиком состояния (она переживает dispose).
   */
  const onNetTerminal = (): void => {
    const session = net;
    if (session === null) return;
    const inRaid = raid !== null && raid.kind === 'net' && raid.session === session;
    disposeNet();
    if (inRaid) {
      raid = null;
      gate.close();
      mouse.releaseLock();
      audio.setRaidAudioActive(false);
      screens.showNetLobby();
    }
  };

  /**
   * Сетевой Рейд вне 'game' — пауза и уход. Экранную машину ведёт ui (Esc,
   * Start, «Продолжить»), точка сборки только переводит её решения в сеть:
   *  - 'pause' поставил этот клиент (Esc/Start, потеря захвата): хост
   *    останавливает тики у всех (hub.pause + `pause`), гость шлёт pauseReq и
   *    ждёт хоста — «Продолжить» активна, лишь когда хост снял паузу;
   *  - 'menu' («В главное меню» из паузы): комната брошена — для всех это
   *    обрыв (хост) или уход места (гость).
   * Пауза, пришедшая от хоста (`pause`), здесь не обрабатывается — гость уже
   * поставил оверлей и отметил netPaused в onGuestControl.
   */
  const netRaidOutsideGame = (netRaid: NetRaid, state: ScreenState): void => {
    if (state === 'pause') {
      if (netPaused) return;
      netPaused = true;
      const room = netRaid.session.room;
      if (room instanceof WsRoomHost) room.pause();
      else if (room instanceof WsRoomGuest) {
        room.requestPause();
        pauseReqPending = !hostPaused; // пауза хоста уже стоит — просить нечего
        screens.setResumeEnabled(!hostPaused);
        screens.setPauseNote(hostPaused ? NOTE_HOST_PAUSED : NOTE_PAUSE_REQUESTED);
      }
      return;
    }
    if (state === 'menu') {
      disposeNet();
      raid = null;
    }
  };

  screens.setRaidAvailable(true); // старт Рейда готов
  screens.show('menu');
  scheduleRaidWarmup(); // модули карт — в кэш на простой страницы: инвариант lockstep сетевых маршрутов (ADR-0009 п. Г)
  /**
   * Прогрев по входу в сетевое лобби ещё не делался (LOW-2 272, SUMWOLF-332):
   * один — карты повторно (после провала первого прогрева), граф симуляции
   * впервые; при входе в лобби, не на boot.
   */
  let netLobbyWarmupDone = false;

  let last = performance.now();
  // Рейд-звук подаётся движку ТОЛЬКО по смене состояния (фикс шторма 321:
  // RAF-кадр сам по себе — не триггер загрузки аудио-чанка, Е.13 ленивость).
  let raidAudioShown = false;
  const setRaidAudioShown = (active: boolean): void => {
    if (raidAudioShown === active) return;
    raidAudioShown = active;
    audio.setRaidAudioActive(active);
  };
  const frame = (now: number): void => {
    const dtMs = Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    // Прогрев по входу в сетевое лобби — последний дешёвый шанс перед первым
    // сетевым стартом. Карты — повторно (LOW-2 272: после провала первого
    // прогрева холодный кэш на start означал бы потерю тиков до подписки
    // драйвера); граф симуляции — впервые (SUMWOLF-332: иначе его чанк
    // запрашивал сам `start` гостя — та же потеря тиков).
    if (!netLobbyWarmupDone && screens.state === 'netlobby') {
      netLobbyWarmupDone = true;
      scheduleRaidWarmup();
      scheduleSimWarmup();
    }
    // Геймпады опрашиваются каждый кадр — и вне 'game' тоже: в лобби пад
    // привязывается к месту по A. До шага sim и до закрытия вентиля.
    gamepads.poll(dtMs);
    // Сеть — до снапшота: кадры и тики этого кадра применяются здесь.
    if (net !== null && net.terminal) onNetTerminal();
    pollNet();
    if (raid !== null && raidIsRunning()) {
      // Локально тики ведёт время кадра (fixed 60 Гц внутри update, ADR-0002);
      // в сети Sim тикает только драйвер по тик-пакетам — время кадра не при чём.
      if (raid.kind === 'local') raid.sim.update(dtMs);
      const snap = raid.sim.getSnapshot(); // один снапшот на кадр: рендеру, звуку и маршруту
      const view = viewOf(raid, snap); // в сети — глаза своего оперативника
      // Возврат из паузы: эмбиент и тик Таймера снова слышны — до разбора кадра.
      setRaidAudioShown(true);
      audio.onSnapshot(view);
      const outcome = snap.outcome;
      // Переход смерти (SUMWOLF-105): возраст в тиках — ДО draw(), из часов
      // точки сборки (у deathStartedAt). Исход 'death' — все погибли, Ведущий
      // кадра мёртв; в кадре живого Ведущего рендер снимает возраст сам.
      // Считается ОДИН раз на кадр и уходит обоим потребителям перехода —
      // рендеру (камера и кайма) и ui (окно, гашение, экран): одной хронологии
      // соответствуют одни часы, а не два округления одного интервала.
      let deathAge: number | undefined;
      if (outcome === 'death') {
        if (deathStartedAt < 0) deathStartedAt = now;
        deathAge = Math.max(0, Math.floor((now - deathStartedAt) / DEATH_TICK_MS));
        renderer?.setDeathAge(deathAge);
      }
      renderer?.draw(view); // 3D-вид → HUD (слот) → кадр; renderer ленивый (Е.13) — в Рейде уже собран
      // Маршрут исхода. Поле финальное и липкое, событие не нужно: «появилось
      // и ещё не показано» — это «Рейд ещё в 'game'»: показанный исход уже увёл
      // экраны из 'game'. Финальный кадр нарисован строкой выше.
      if (outcome !== undefined) screens.showOutcome(outcomeDataOf(snap, outcome, deathAge));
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
      setRaidAudioShown(false);
      const state = screens.state;
      if (raid !== null && raid.kind === 'net') netRaidOutsideGame(raid, state);
      else if (net !== null && state === 'menu') disposeNet(); // «Назад» из лобби уже закрыл; это — страховка
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main();
