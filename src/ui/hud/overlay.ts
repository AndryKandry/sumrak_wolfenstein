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
 * Состав: статусбар (statusbar.ts: Таймер, Здоровье, ресурс класса, Патроны,
 * Пропуска, Оружие/Схемы, Портрет) + оверлеи 3D-вида (view.ts: прицел, «Цель»,
 * полоса Кукловода, сообщения, направление урона).
 */
import type { FrameOverlay } from '../../render/renderer';
import type { FrameText } from '../../render/canvas-renderer';
import { drawStatusBar } from './statusbar';
import {
  EVAC_BLINK_TICKS,
  MSG_TICKS,
  type MsgRow,
  drawDamageDirection,
  drawMessages,
  drawPuppeteerBar,
  drawReticle,
  drawTargetLine,
  messageOf,
} from './view';

/** Отдача в ячейке «Патроны»: 80 мс = 5 тиков (темп §4.9.5). */
export const RECOIL_TICKS = 5;
/** Мигание сегмента добора — одна фаза --t-alarm = 200 мс = 12 тиков (§5.1). */
export const REGEN_BLINK_TICKS = 12;

/**
 * Создать оверлей HUD. Один экземпляр на Рейд: курсор событий и фронт ресурса
 * живут в замыкании. Для нового Рейда создайте новый оверлей — курсор сбросится.
 */
export function createHudOverlay(ft: FrameText): FrameOverlay {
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

  return (frame, snap) => {
    const p = snap.player;
    let maxSeq = 0;
    let recoil = false;
    let evacTick: number | undefined;
    for (const e of snap.events) {
      if (e.seq > maxSeq) maxSeq = e.seq;
      const age = snap.tick - e.tick;
      if (e.kind === 'playerShot' && age < RECOIL_TICKS) recoil = true;
      if (e.kind === 'puppeteerKilled' && age < EVAC_BLINK_TICKS) evacTick = e.tick;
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
      for (const e of snap.events) {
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

    drawStatusBar(frame, ft, snap, recoil, regen);
    drawReticle(frame);
    drawTargetLine(frame, ft, snap, evacTick);
    drawPuppeteerBar(frame, ft, snap);
    drawMessages(frame, ft, messageRows); // живая очередь, без копии на кадр
    // Вспышка урона рисуется последней — поверх сообщений у кромки.
    drawDamageDirection(frame, snap.events, snap, primeSeq);
  };
}
