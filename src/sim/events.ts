/**
 * Журнал событий sim → ui / audio / render (A-10, SUMWOLF-36; ADR-0004 п. 12).
 *
 * Правила канала — у SimEvent в types.ts; здесь только их механика:
 *  - ЖУРНАЛ — часть состояния sim (детерминизм, ADR-0002): тот же сид и те же
 *    команды дают те же события на тех же тиках. getSnapshot() ничего в него
 *    не пишет и не вызывает чужого кода.
 *  - seq — сквозной номер в Рейде, с единицы, по возрастанию.
 *  - tick события — тик, в котором оно ВПЕРВЫЕ видно в снапшоте: тот, в
 *    который sim перешла по завершении шага. События шага N видны с тика N+1.
 *  - ОКНО: снапшот тика T отдаёт события не старше EVENT_WINDOW_TICKS, то есть
 *    события последней секунды включительно. Старшие журнала покидают.
 *
 * Записи никогда не меняются после создания: снапшоты могут делить их по
 * ссылке — «изменившееся состояние приходит новым объектом» (types.ts). Новый
 * объект на каждый снапшот — только сам массив окна.
 */
import type { SimEvent } from './types';
import { TICK_HZ } from './tick';

/**
 * Штамп канала — поля tick и seq (те же, что у SimEventBase в types.ts; он
 * не экспортирован контрактом, поэтому описан здесь той же формой).
 */
export interface EventStamp {
  readonly tick: number;
  readonly seq: number;
}

/** Окно канала — 1 с в тиках: минимум контракта («не меньше 60 тиков»). */
export const EVENT_WINDOW_TICKS = TICK_HZ;

/** Событие без полей канала: tick и seq присваивает журнал. */
export type SimEventPayload = SimEvent extends unknown ? Omit<SimEvent, 'tick' | 'seq'> : never;

export class EventLog {
  /** Все события окна и моложе, по возрастанию seq. */
  private readonly items: SimEvent[] = [];
  private nextSeq = 1;

  /**
   * Записать событие шага, который заканчивается переходом в `visibleTick`.
   * Возвращает запись с полями канала (tick, seq): она неизменяема и может
   * уходить в снапшоты как есть. Тип возвращённого — событие своего вида:
   * потребитель видит поля payload, а не объединение.
   */
  emit<P extends SimEventPayload>(visibleTick: number, payload: P): P & EventStamp {
    const event: P & EventStamp = { tick: visibleTick, seq: this.nextSeq, ...payload };
    this.nextSeq++;
    // P по ограничению — член объединения SimEvent без штампа; со штампом это
    // снова член объединения, но TS не сворачивает P & EventStamp обратно.
    this.items.push(event as unknown as SimEvent);
    return event;
  }

  /** События окна на тике снимка: по возрастанию seq. Новый массив на каждый вызов. */
  inWindow(snapshotTick: number): readonly SimEvent[] {
    let start = 0;
    while (start < this.items.length) {
      const first = this.items[start];
      if (first === undefined || snapshotTick - first.tick < EVENT_WINDOW_TICKS) break;
      start++;
    }
    return this.items.slice(start);
  }

  /** Убить из журнала то, что покинуло окно: журнал не растёт весь Рейд. */
  prune(snapshotTick: number): void {
    let drop = 0;
    while (drop < this.items.length) {
      const first = this.items[drop];
      if (first === undefined || snapshotTick - first.tick < EVENT_WINDOW_TICKS) break;
      drop++;
    }
    if (drop > 0) this.items.splice(0, drop);
  }
}
