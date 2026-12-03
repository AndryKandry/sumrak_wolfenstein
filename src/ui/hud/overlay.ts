/**
 * HUD рейда в кадре — сборка оверлея (SUMWOLF-8, ADR-0006; контракт
 * Renderer.setOverlay). Подключение — точка сборки:
 *
 *   import { frameText } from './render/canvas-renderer';
 *   import { createHudOverlay } from './ui/hud/overlay';
 *   renderer.setOverlay(createHudOverlay(frameText, () => seatsLost));
 *
 * ДЕТЕРМИНИЗМ-СОВМЕСТИМОСТЬ (ADR-0002/0006): оверлей — чистая функция от
 * (frame, snap). Собственное состояние — только ПРЕЗЕНТАЦИОННОЕ, в замыкании:
 *  - primeSeq — курсор событий: в первом снапшоте равен seq последнего события,
 *    историю Рейда до монтирования HUD оверлей не проигрывает (контракт
 *    Snapshot.events);
 *  - очередь плашек (§4.12.2): 3 видимых + 8 ожидающих с приоритетами
 *    P3 > P2 > P1 — ниже;
 *  - prevLeadId/prevDead — след гибели Отряда: плашки «Игрок N погиб» и
 *    атомарная «Игрок N погиб — кадр ведёт Игрок M» (§4.12.2) ставятся на
 *    ПЕРЕХОДЕ состояния, не на каждом кадре;
 *  - prevResource — предыдущее значение ресурса класса: фронт роста включает
 *    мигание сегмента добора Щита Сил (§4.9.3); lastGrowTick — тик роста.
 * Всё остальное — производное снапшота: время эффектов считается в тиках
 * (snap.tick − event.tick), мигание — фазой номера тика. Date.now() и
 * performance.now() здесь запрещены: под паузой HUD замирает вместе с сим.
 *
 * ОЧЕРЕДЬ ПЛАШЕК (§4.12.2, SUMWOLF-220): два списка — видимые (не больше
 * MSG_ROWS) и ожидающие (не больше MSG_PENDING) — записи {prio, seq, row,
 * until/left}. Показывается более высокий приоритет, внутри него — порядок
 * поступления (seq; у синтетических плашек — свой счётчик после событий).
 * Новое событие вытесняет видимое только строго более высоким приоритетом;
 * вытесненное уходит в ожидание с сохранённым остатком срока. Возраст растёт
 * только пока плашка видима. При переполнении ожидания уходит самое старое
 * ожидающее наименьшего приоритета; не выше их всех — уходит новое. Атомарная
 * «погиб — кадр ведёт» (P3) не удаляется ни при переполнении, ни при
 * вытеснении — место для неё освобождают по тем же правилам. В сингле все
 * события P1 и канон прежний: FIFO без приоритетов и без приставки «Игрок 1».
 *
 * СОСТОЯНИЕ ВВОДА (§4.12.2): «пад потерян» живёт в input-домене, sim его не
 * видит (ADR-0007 п. 5). Точка сборки собирает номера потерянных мест и
 * прокидывает их оверлею геттером seatsLost (второй аргумент
 * Renderer.setOverlay по канону): ряд §4.12.1 рисует кресты icon:cross-off,
 * а переходы потери/возврата приходят методами seatLost/seatBack — плашки
 * «Игрок N отключился/подключился» ставятся только на переходе состояния.
 *
 * БЛОКИ HUD (DESIGN.md §2.8, SUMWOLF-85): оверлей отчитывается сборщику кадра
 * о блоках, нарисованных в этом кадре («Цель», подпись «Кукловод» с полосой,
 * плашки сообщений, указатели союзников §4.12.3), — их не пишут кайма
 * «Урона» и Деградация. Отчёт — необязательная способность оверлея
 * HudBlocksSource (canvas-renderer.ts): контракт Renderer (renderer.ts)
 * сигнатурой оверлея не меняется. Записи — пул в замыкании, без аллокаций на
 * кадр; список — та же производная снапшота и очереди плашек, что и сам HUD.
 *
 * ПОРЯДОК СЛОЁВ (§4.9.6): ряд Отряда → статусбар → прицел → [номера
 * оперативников — движок, после оверлея] → указатели союзников → направление
 * урона → «Цель» → полоса Кукловода → сообщения → [подсказка действия].
 */
import type { FrameOverlay } from '../../render/renderer';
import type { FrameText, HudBlocksSource } from '../../render/canvas-renderer';
import type { Viewport } from '../../render/engine/frame';
import { P } from '../../render/palette';
import { leadOf, type PlayerId } from '../../sim/types';
import { drawStatusBar } from './statusbar';
import { SQUAD_ROW_H, drawSquadRow, squadRowVisible, squadRowY } from './squad-row';
import { drawSquadPointers } from './squad-pointers';
import {
  EVAC_BLINK_TICKS,
  MSG_LEAD_TICKS,
  MSG_LOST_TICKS,
  MSG_PENDING,
  MSG_ROWS,
  MSG_TICKS,
  NET_STATE_TAIL_TICKS,
  PRIO_DEATH,
  PRIO_LEAD,
  PRIO_LOW,
  HudBlocks,
  leadChangeRow,
  messageOf,
  netDesyncRow,
  netDenyRow,
  netLinkRow,
  netReplayRow,
  pauseRequestRow,
  playerRow,
  type MsgRow,
  drawDamageDirection,
  drawMessages,
  drawPuppeteerBar,
  drawReticle,
  drawTargetLine,
} from './view';

/** Мигание сегмента добора — одна фаза --t-alarm = 200 мс = 12 тиков (§5.1). */
export const REGEN_BLINK_TICKS = 12;

/** Запрос reduced motion (§5.5) — тот же, что у боевых эффектов кадра. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Reduced motion (§5.5) — состояние УРОВНЯ МОДУЛЯ, а не оверлея. Раньше и MQL,
 * и подписка 'change' заводились в createHudOverlay: каждый Рейд создаёт новый
 * оверлей — новый слушатель с замыканием, и ни один не снимался (утечка,
 * SUMWOLF-119). Теперь matchMedia берётся и подписывается ОДИН раз на процесс —
 * лениво, при первом createHudOverlay, без побочных эффектов на импорте.
 * Оверлеи читают переменную модуля на каждом кадре (drawStatusBar), поэтому
 * смена настройки доходит «на лету», без перезапуска Рейда. В средах без
 * matchMedia (node-прогоны) настройка выключена: эффекты работают как обычно.
 */
let reducedMotion = false;
/** Сторож повторной подписки: MQL и слушатель заводятся один раз. */
let reducedMotionBound = false;

function bindReducedMotion(): void {
  if (reducedMotionBound) return;
  reducedMotionBound = true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    reducedMotion = query.matches;
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', (event: MediaQueryListEvent) => {
        reducedMotion = event.matches;
      });
    }
  }
}

/** Запись канала плашек (§4.12.2): prio/seq — порядок показа, until/left — срок. */
interface MsgEntry {
  readonly row: MsgRow;
  readonly prio: number;
  readonly seq: number;
  /** Тик окончания показа (видимая); возраст растёт только пока видима. */
  until: number;
  /** Остаток срока (ожидающая): не стареет, при показе станет until. */
  left: number;
}

/** Оверлей HUD: рисование + блоки HUD + плашки Отряда и сети (§4.12.2). */
export interface HudOverlay extends FrameOverlay, HudBlocksSource {
  /** Пад места потерян: плашка «Игрок N отключился» (P2) — только на переходе. */
  seatLost(player: PlayerId): void;
  /** Пад места вернулся: плашка «Игрок N подключился» (P1) — только на переходе. */
  seatBack(player: PlayerId): void;
  /**
   * Состояние связи с релеем (§4.12.2): true — «Соединение потеряно —
   * переподключение…» на весь срок состояния; false — хвост 96 тиков. Повторы
   * того же эпизода запись не дублируют и не продлевают.
   */
  netLink(active: boolean): void;
  /** Догон по журналу (§4.12.2): «Реплей — догоняем Рейд» — как netLink. */
  netReplay(active: boolean): void;
  /** Хеш сошёлся после driver.reset: «Расхождение — Рейд пересобран» (P2, 180). */
  netDesyncFixed(): void;
  /** Гость попросил паузу: «Игрок N просит паузу» (P2, 180 тиков). */
  pauseRequested(player: PlayerId): void;
  /** Пришёл resume без предшествующего pause: «Отказ хоста» (P1, 96 тиков). */
  pauseRequestDenied(): void;
}

/**
 * Создать оверлей HUD. Один экземпляр на Рейд: курсор событий, очередь плашек
 * и след гибели Отряда живут в замыкании. Для нового Рейда создайте новый
 * оверлей — курсор сбросится. seatsLost — геттер пула потерянных мест
 * (input-домен, §4.12.2): точка сборки мутирует один массив, аллокаций на
 * кадре нет.
 */
export function createHudOverlay(
  ft: FrameText,
  seatsLost?: () => readonly PlayerId[],
  /** Цель Рейда — RAID_META.goal (SUMWOLF-302/306); умолчание — raid-1 (смоуки). */
  goal?: string,
): HudOverlay {
  // Строка цели собирается ОДИН раз: конкатенация на кадре аллоцировала бы
  // строку в каждом draw (аллокационный бюджет кадра, A11). Форма — как в
  // реестре («Уничтожить …», M1 reviewer: toLowerCase искажал живой HUD на
  // обоих Рейдах); умолчание — литералом raid-1: термин с большой (GLOSSARY),
  // H1-эталоны (смоуки зовут без goal) не уезжают.
  const goalLine = goal !== undefined ? `Цель: ${goal}` : 'Цель: уничтожить Кукловода';
  bindReducedMotion(); // reduced motion — состояние модуля (§5.5), см. выше
  let primeSeq = -1; // курсор событий; -1 — первый снапшот ещё не виден
  let prevResource = -1; // ресурс класса на прошлом кадре (-1 — нет данных)
  /** Тик последнего роста ресурса: сегмент добора мигает после фронта (§4.9.3). */
  let lastGrowTick = -1;
  /** Тик последнего снапшота: синтетические плашки живут от него (тик снапшота). */
  let lastTick = -1;
  /** Кооп последнего снапшота: персональные плашки и ряд Отряда (§4.12). */
  let coop = false;
  /**
   * След Ведущего и гибели Отряда (§4.12.2): -1 — первый снапшот не виден;
   * prevDead — гибель каждого места, плашка ставится на переходе.
   */
  let prevLeadId = -1;
  const prevDead: boolean[] = [];
  /** Канал плашек: видимые (≤3) и ожидающие (≤8), §4.12.2. */
  const visible: MsgEntry[] = [];
  const pending: MsgEntry[] = [];
  /** Курсор очереди плашек: seq последнего поставленного в канал события. */
  let messageCursor = -1;
  /**
   * Блоки HUD, нарисованные в текущем кадре (§2.8): пул записей в замыкании.
   * Сборщик кадра забирает их после отрисовки (getHudBlocks) и передаёт кайме
   * «Урона» — та обходит только нарисованное, без постоянных «окон».
   */
  const blocks = new HudBlocks();
  /** Строки видимых — тот же порядок, без копии на кадр (drawMessages). */
  const visibleRows: MsgRow[] = [];
  /** Синтетические плашки — свой счётчик порядка после всех seq событий. */
  let synthSeq = 0x40000000;

  /**
   * Поместить запись в канал (§4.12.2): в видимые, если есть место; иначе —
   * вытеснение только строго более высоким приоритетом (вытесненное — в
   * ожидание с сохранённым остатком), иначе — в ожидание.
   */
  const admit = (entry: MsgEntry, tick: number): void => {
    if (visible.length < MSG_ROWS) {
      insertVisible(entry);
      return;
    }
    let minPrio = PRIO_LEAD + 1;
    for (let i = 0; i < visible.length; i++) minPrio = Math.min(minPrio, visible[i]!.prio);
    if (minPrio < entry.prio) {
      // Самое старое видимое среди наименьшего приоритета — первое по порядку.
      for (let i = 0; i < visible.length; i++) {
        const victim = visible[i]!;
        if (victim.prio !== minPrio) continue;
        visible.splice(i, 1);
        victim.left = Math.max(0, victim.until - tick);
        insertPending(victim);
        break;
      }
      insertVisible(entry);
      return;
    }
    insertPending(entry);
  };

  /** Вставка в видимые по приоритету и порядку поступления + синхронизация строк. */
  const insertVisible = (entry: MsgEntry): void => {
    let at = visible.length;
    for (let i = 0; i < visible.length; i++) {
      const v = visible[i]!;
      if (entry.prio > v.prio || (entry.prio === v.prio && entry.seq < v.seq)) {
        at = i;
        break;
      }
    }
    visible.splice(at, 0, entry);
    syncRows();
  };

  /** Вставка в ожидающие; при переполнении уходит старейшее низшего приоритета. */
  const insertPending = (entry: MsgEntry): void => {
    let at = pending.length;
    for (let i = 0; i < pending.length; i++) {
      const p = pending[i]!;
      if (entry.prio > p.prio || (entry.prio === p.prio && entry.seq < p.seq)) {
        at = i;
        break;
      }
    }
    pending.splice(at, 0, entry);
    if (pending.length <= MSG_PENDING) return;
    // Переполнение (§4.12.2): уходит самое старое ожидающее наименьшего
    // приоритета. Кандидат — строго младше нового и не P3: P3 не удаляется
    // никогда, место для него освобождается по тем же правилам. Если
    // кандидата нет, а новое — P3 (все ожидающие тоже P3; на практике
    // недостижимо: одна смена Ведущего за Рейд) — канал временно держит
    // девятую запись, ничего не отбрасывая: запрет канона важнее размера
    // списка. Новое не выше всех ожидающих — уходит само.
    let minPrio = PRIO_LEAD + 1;
    for (let i = 0; i < pending.length; i++) minPrio = Math.min(minPrio, pending[i]!.prio);
    let drop = -1;
    for (let i = 0; i < pending.length; i++) {
      const p = pending[i]!;
      if (p.prio === minPrio && p.prio !== PRIO_LEAD && p.prio < entry.prio) {
        drop = i;
        break;
      }
    }
    if (drop >= 0) pending.splice(drop, 1);
    else if (entry.prio !== PRIO_LEAD) pending.splice(at, 1); // новое не выше всех ожидающих — не ставится
  };

  /** Строки видимых — тот же массив, перезапись по длине (без копии на кадр). */
  const syncRows = (): void => {
    visibleRows.length = visible.length;
    for (let i = 0; i < visible.length; i++) visibleRows[i] = visible[i]!.row;
  };

  /** Синтетическая плашка (смена Ведущего, потеря/возврат пада) — в канал. */
  const post = (row: MsgRow, prio: number, life: number): void => {
    const tick = lastTick < 0 ? 0 : lastTick; // до первого кадра Рейда плашек нет
    admit({ row, prio, seq: synthSeq++, until: tick + life, left: life }, tick);
  };

  /**
   * Плашки Отряда (§4.12.2) — только в коопе: в сингле события не получают
   * приставку «Игрок 1», гибель единственного — исход Рейда. Вызовы приходят
   * из опроса пада ДО отрисовки кадра: если Рейда ещё не видно (последний
   * снапшот чужой или его нет), плашка не ставится — крест связи ряд всё
   * равно покажет по seatsLost.
   */
  const seatLost = (player: PlayerId): void => {
    if (coop) post(playerRow(player, ' отключился', P.AMBER), PRIO_DEATH, MSG_LOST_TICKS);
  };
  const seatBack = (player: PlayerId): void => {
    if (coop) post(playerRow(player, ' подключился', P.G7), PRIO_LOW, MSG_TICKS);
  };

  /**
   * Плашки сети (§4.12.2, SUMWOLF-246) — состояние СОБСТВЕННОГО соединения,
   * приставки «Игрок N» не получают; зовёт их точка сборки по состоянию комнаты
   * (GuestNetState/HostNetState), sim сети не знает (ADR-0007 п. 8). Записи
   * «состояние + 96» ставятся один раз на вход в состояние и не стареют, пока
   * состояние активно: их срок держится на текущем тике, при выходе — остаток
   * 96 тиков (NET_STATE_TAIL_TICKS).
   */
  let linkEntry: MsgEntry | null = null;
  let replayEntry: MsgEntry | null = null;
  const enterState = (held: MsgEntry | null, row: MsgRow): MsgEntry | null => {
    if (held !== null) return held; // тот же эпизод: не дублируется и не продлевается
    const tick = lastTick < 0 ? 0 : lastTick;
    const entry: MsgEntry = { row, prio: PRIO_DEATH, seq: synthSeq++, until: tick + 1, left: MSG_TICKS };
    admit(entry, tick);
    return entry;
  };
  const exitState = (held: MsgEntry | null): MsgEntry | null => {
    if (held === null) return null;
    const tick = lastTick < 0 ? 0 : lastTick;
    held.until = tick + NET_STATE_TAIL_TICKS;
    held.left = NET_STATE_TAIL_TICKS;
    return null;
  };
  const netLink = (active: boolean): void => {
    linkEntry = active ? enterState(linkEntry, netLinkRow()) : exitState(linkEntry);
  };
  const netReplay = (active: boolean): void => {
    replayEntry = active ? enterState(replayEntry, netReplayRow()) : exitState(replayEntry);
  };
  const netDesyncFixed = (): void => {
    // После успешного driver.reset, не в момент диагностики до пересборки.
    post(netDesyncRow(), PRIO_DEATH, MSG_LOST_TICKS);
  };
  const pauseRequested = (player: PlayerId): void => {
    post(pauseRequestRow(player), PRIO_DEATH, MSG_LOST_TICKS);
  };
  const pauseRequestDenied = (): void => {
    post(netDenyRow(), PRIO_LOW, MSG_TICKS);
  };

  const draw: FrameOverlay = (frame, snap) => {
    const p = leadOf(snap); // панель HUD и фронт ресурса — Ведущего (ADR-0007 п. 4)
    const tick = snap.tick;
    const events = snap.events;
    coop = squadRowVisible(snap); // Отряд из двух и больше (§4.12)
    lastTick = tick;
    let maxSeq = 0;
    let evacTick: number | undefined;
    // Индексный цикл (SUMWOLF-84): итератор for-of — объект на каждый кадр.
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      if (e.seq > maxSeq) maxSeq = e.seq;
      if (e.kind === 'bossKilled' && snap.tick - e.tick < EVAC_BLINK_TICKS) evacTick = e.tick;
    }
    // Первый снапшот: курсор = seq последнего события — историю не проигрывают.
    if (primeSeq < 0) primeSeq = maxSeq;
    // Очередь плашек по seq (ревью SUMWOLF-8): событие покидает окно снапшота
    // через ~60 тиков, а плашка живёт дольше — строки держатся в канале.
    let cursor = messageCursor < 0 ? primeSeq : messageCursor;
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      if (e.seq <= cursor) continue;
      cursor = e.seq;
      const row = messageOf(e, coop);
      if (row !== null) admit({ row, prio: PRIO_LOW, seq: e.seq, until: tick + MSG_TICKS, left: MSG_TICKS }, tick);
    }
    messageCursor = cursor;

    // Плашки гибели и смены Ведущего (§4.12.2) — на переходе состояния, до
    // нормировки канала: поставленная плашка видима уже в этом кадре.
    const players = snap.players;
    if (prevLeadId < 0 || prevDead.length < players.length) {
      // Первый снапшот оверлея (или Отряд шире прежнего — состав фиксируется
      // на Рейд, ADR-0007 п. 11, защита на всякий случай): историю гибелей
      // не проигрываем, текущее состояние — точка отсчёта переходов.
      prevLeadId = snap.leadPlayerId;
      for (let i = 0; i < players.length; i++) prevDead[i] = players[i]!.dead;
    } else {
      // Смена Ведущего — только гибелью прежнего (первый живой по номеру):
      // атомарная плашка P3 вместо отдельной P2 о нём (§4.12.2).
      const changedFrom = prevLeadId !== snap.leadPlayerId ? prevLeadId : -1;
      if (changedFrom >= 0) {
        const old = players[changedFrom];
        if (coop && old !== undefined && old.dead) {
          post(leadChangeRow(old.id, snap.leadPlayerId), PRIO_LEAD, MSG_LEAD_TICKS);
        }
        prevLeadId = snap.leadPlayerId;
      }
      for (let i = 0; i < players.length && i < prevDead.length; i++) {
        const mate = players[i]!;
        if (mate.dead && !prevDead[i] && mate.id !== changedFrom) {
          // Гибель без смены Ведущего — P2 «Игрок N погиб» (§4.12.2).
          if (coop) post(playerRow(mate.id, ' погиб', P.PELENA4), PRIO_DEATH, MSG_LOST_TICKS);
        }
        prevDead[i] = mate.dead;
      }
    }

    // Возраст видимых растёт только пока они видимы; освободившиеся места —
    // ожидающим по приоритету (§4.12.2). Записи состояний сети (§4.12.2), пока
    // состояние активно, не стареют: их срок держится на текущем тике.
    if (linkEntry !== null) linkEntry.until = tick + 1;
    if (replayEntry !== null) replayEntry.until = tick + 1;
    for (let i = visible.length - 1; i >= 0; i--) {
      if (visible[i]!.until <= tick) visible.splice(i, 1);
    }
    while (visible.length < MSG_ROWS && pending.length > 0) {
      const entry = pending.shift()!;
      entry.until = tick + entry.left;
      insertVisible(entry);
    }
    syncRows();

    // Фронт роста ресурса: сегмент добора Щита Сил мигает после роста (§4.9.3).
    if (prevResource >= 0 && p.resource > prevResource) lastGrowTick = snap.tick;
    const regen =
      prevResource >= 0 &&
      p.resourceMax > 0 &&
      p.resource < p.resourceMax &&
      snap.tick - lastGrowTick <= REGEN_BLINK_TICKS;
    prevResource = p.resource;

    // Блоки — только нарисованные в этом кадре: список начинается заново.
    blocks.begin();
    drawSquadRow(frame, ft, snap, seatsLost?.()); // ряд Отряда (§4.12.1) — вне 3D-вида
    if (coop) {
      // Ряд — поверхность HUD (§4.12.1: кайма его не пишет, как статусбар);
      // как блок кадра он неприкосновенен и для бейджей мест движка (§2.10):
      // в переходном состоянии, пока вьюпорт движка ещё 160 строк (ADR-0005 —
      // сжатие вида в коопе делает точка сборки/движок), бейдж союзника у
      // нижней кромки иначе лёг бы на ряд поверх оверлея.
      blocks.add(0, squadRowY(frame), frame.width, SQUAD_ROW_H);
    }
    drawStatusBar(frame, ft, snap, regen, reducedMotion);
    drawReticle(frame);
    // Указатели союзников — после номеров (движок, позже оверлея — известное
    // отклонение §4.9.6) и до направления урона; каждый — блок HUD (§4.12.3).
    drawSquadPointers(frame, ft, snap, blocks);
    // Направление урона — ДО текстовых блоков (§4.9.6): кромку вида занимает
    // индикатор, «Цель», подпись Кукловода и плашки стоят поверх. Последним он
    // стирал «Цель» и значки плашек на всё время отклика (~120 мс = 7 тиков).
    drawDamageDirection(frame, snap.events, snap, primeSeq);
    drawTargetLine(frame, ft, snap, evacTick, blocks, goalLine);
    drawPuppeteerBar(frame, ft, snap, blocks);
    drawMessages(frame, ft, visibleRows, blocks); // живой канал, без копии на кадр
  };
  return Object.assign(draw, {
    getHudBlocks: (): readonly Viewport[] => blocks.drawn,
    seatLost,
    seatBack,
    netLink,
    netReplay,
    netDesyncFixed,
    pauseRequested,
    pauseRequestDenied,
  });
}
