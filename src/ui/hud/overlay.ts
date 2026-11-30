/**
 * HUD рейда в кадре — сборка оверлея (SUMWOLF-8, ADR-0006; контракт
 * Renderer.setOverlay). Подключение — точка сборки:
 *
 *   import { frameText } from './render/canvas-renderer';
 *   import { createHudOverlay } from './ui/hud/overlay';
 *   renderer.setOverlay(createHudOverlay(frameText));
 *
 * ДЕТЕРМИНИЗМ-СОВМЕСТИМОСТЬ (ADR-0002/0006): оверлей — чистая функция от
 * (frame, snap). Собственное состояние — только ПРЕЗЕНТАЦИОННОЕ, в замыкании:
 *  - primeSeq — курсор событий: в первом снапшоте равен seq последнего события,
 *    историю Рейда до монтирования HUD оверлей не проигрывает (контракт
 *    Snapshot.events);
 *  - messageCursor, messageRows/messageBorn — курсор и очередь плашек: строки
 *    держатся дольше окна снапшота (60 тиков), каждая живёт 96 тиков от
 *    рождения;
 *  - prevResource — предыдущее значение ресурса класса: фронт роста включает
 *    мигание сегмента добора Щита Сил (§4.9.3); lastGrowTick — тик роста.
 * Всё остальное — производное снапшота: время эффектов считается в тиках
 * (snap.tick − event.tick), мигание — фазой номера тика. Date.now() и
 * performance.now() здесь запрещены: под паузой HUD замирает вместе с сим.
 *
 * БЛОКИ HUD (DESIGN.md §2.8, SUMWOLF-85): оверлей отчитывается сборщику кадра
 * о блоках, нарисованных в этом кадре («Цель», подпись «Кукловод» с полосой,
 * плашки сообщений), — их не пишет кайма «Урона», которая идёт после оверлея.
 * Отчёт — необязательная способность оверлея HudBlocksSource
 * (canvas-renderer.ts): контракт Renderer (renderer.ts) не меняется. Записи —
 * пул в замыкании, без аллокаций на кадр; список — та же производная снапшота
 * и очереди плашек, что и сам HUD.
 *
 * Состав: статусбар (statusbar.ts: Таймер, Здоровье, ресурс класса, Патроны,
 * Пропуска, Оружие/Схемы, Портрет) + оверлеи 3D-вида (view.ts: прицел,
 * направление урона — первым, под текстом §4.9.6; затем «Цель», полоса
 * Кукловода, сообщения).
 */
import type { FrameOverlay } from '../../render/renderer';
import type { FrameText, HudBlocksSource } from '../../render/canvas-renderer';
import type { Viewport } from '../../render/engine/frame';
import { leadOf } from '../../sim/types';
import { drawStatusBar } from './statusbar';
import {
  EVAC_BLINK_TICKS,
  MSG_TICKS,
  HudBlocks,
  type MsgRow,
  drawDamageDirection,
  drawMessages,
  drawPuppeteerBar,
  drawReticle,
  drawTargetLine,
  messageOf,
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

/**
 * Создать оверлей HUD. Один экземпляр на Рейд: курсор событий и фронт ресурса
 * живут в замыкании. Для нового Рейда создайте новый оверлей — курсор сбросится.
 */
export function createHudOverlay(ft: FrameText): FrameOverlay & HudBlocksSource {
  bindReducedMotion(); // reduced motion — состояние модуля (§5.5), см. выше
  let primeSeq = -1; // курсор событий; -1 — первый снапшот ещё не виден
  let prevResource = -1; // ресурс класса на прошлом кадре (-1 — нет данных)
  /** Тик последнего роста ресурса: сегмент добора мигает после фронта (§4.9.3). */
  let lastGrowTick = -1;
  /**
   * Очередь плашек: строки и тики рождения — ПАРАЛЛЕЛЬНЫЕ массивы (ревью
   * SUMWOLF-8: drawMessages получает живой массив по ссылке, без копии на
   * каждый кадр). Индексы совпадают: push и shift — только парой. Событие
   * живёт в окне снапшота 60 тиков, плашка — 96.
   */
  const messageRows: MsgRow[] = [];
  const messageBorn: number[] = [];
  /** Курсор очереди плашек: seq последнего поставленного в очередь события. */
  let messageCursor = -1;
  /**
   * Блоки HUD, нарисованные в текущем кадре (§2.8): пул записей в замыкании.
   * Сборщик кадра забирает их после отрисовки (getHudBlocks) и передаёт кайме
   * «Урона» — та обходит только нарисованное, без постоянных «окон».
   */
  const blocks = new HudBlocks();

  const draw: FrameOverlay = (frame, snap) => {
    const p = leadOf(snap); // панель HUD и фронт ресурса — Ведущего (ADR-0007 п. 4)
    const events = snap.events;
    let maxSeq = 0;
    let evacTick: number | undefined;
    // Индексный цикл (SUMWOLF-84): итератор for-of — объект на каждый кадр.
    for (let i = 0; i < events.length; i++) {
      const e = events[i]!;
      if (e.seq > maxSeq) maxSeq = e.seq;
      if (e.kind === 'puppeteerKilled' && snap.tick - e.tick < EVAC_BLINK_TICKS) evacTick = e.tick;
    }
    // Первый снапшот: курсор = seq последнего события — историю не проигрывают.
    if (primeSeq < 0) {
      primeSeq = maxSeq;
      messageCursor = maxSeq;
    } else if (maxSeq > messageCursor) {
      // Очередь плашек по seq (ревью SUMWOLF-8): событие покидает окно снапшота
      // через ~60 тиков, а плашка живёт 96 — строки держатся в замыкании с
      // bornTick. messageCursor — отдельный курсор: primeSeq дальше фильтрует
      // только «до монтирования HUD» и не двигается.
      for (let i = 0; i < events.length; i++) {
        const e = events[i]!;
        if (e.seq <= messageCursor) continue;
        messageCursor = e.seq;
        const row = messageOf(e);
        if (row !== null) {
          messageRows.push(row);
          messageBorn.push(e.tick);
        }
      }
    }
    while (messageBorn.length > 0 && snap.tick - messageBorn[0]! >= MSG_TICKS) {
      messageRows.shift(); // пары «строка + тик рождения» уходят вместе
      messageBorn.shift();
    }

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
    drawStatusBar(frame, ft, snap, regen, reducedMotion);
    drawReticle(frame);
    // Направление урона — ДО текстовых блоков (§4.9.6): кромку вида занимает
    // индикатор, «Цель», подпись Кукловода и плашки стоят поверх. Последним он
    // стирал «Цель» и значки плашек на всё время отклика (~120 мс = 7 тиков).
    drawDamageDirection(frame, snap.events, snap, primeSeq);
    drawTargetLine(frame, ft, snap, evacTick, blocks);
    drawPuppeteerBar(frame, ft, snap, blocks);
    drawMessages(frame, ft, messageRows, blocks); // живая очередь, без копии на кадр
  };
  return Object.assign(draw, {
    getHudBlocks: (): readonly Viewport[] => blocks.drawn,
  });
}
