/**
 * Агрегат курка (SUMWOLF-8, ревью 2): TriggerCmd — один уровень «held», а
 * источников уровня два — клавиатура (F, Ctrl) и мышь (ЛКМ). Два независимых
 * уровня в одном канале ломали курок: отпускание F при зажатой ЛКМ посылало
 * held: false, и огонь обрывался. Контроллеры сообщают свой локальный уровень
 * в общий агрегат, тот держит множество зажатых источников и шлёт TriggerCmd
 * только на фронт агрегата: held = клавиатура ИЛИ мышь.
 *
 * Точка сборки агрегата по ADR-0006 — main.ts; пока она не заводит его явно,
 * контроллеры берут общий экземпляр по своему sink (triggerAggregateOf): обе
 * точки ввода в main.ts получают один вентиль (InputGate), поэтому агрегат
 * один и живёт вместе с каналом ввода. Публичное состояние — `held`; явная
 * сборка (конструктор + передача в оба контроллера) контракт ввода не меняет.
 *
 * blur и уход из 'game': каждый контроллер сбрасывает СВОИ уровни — TriggerCmd
 * уходит один, на фронт агрегата, а не встречной парой от двух контроллеров.
 */
import type { CommandSink } from '../net/sink';

/** Источники уровня курка: клавиатура (F, Ctrl) и мышь (ЛКМ). */
export type TriggerSource = 'keyboard' | 'mouse';

export class TriggerAggregate {
  /** Источники с зажатым уровнем: агрегат held, пока множество непусто. */
  private readonly sources = new Set<TriggerSource>();

  constructor(private readonly sink: CommandSink) {}

  /** Агрегированный уровень курка. */
  get held(): boolean {
    return this.sources.size > 0;
  }

  /**
   * Сообщить уровень источника. TriggerCmd уходит в sink только на фронте
   * агрегата: повторный held: true от второй руки и отпускание одного из двух
   * зажатых источников команд не порождают.
   */
  set(source: TriggerSource, held: boolean): void {
    const was = this.sources.size > 0;
    if (held) this.sources.add(source);
    else this.sources.delete(source);
    const now = this.sources.size > 0;
    if (was !== now) this.sink.apply({ kind: 'trigger', held: now });
  }
}

/**
 * Общий агрегат канала ввода: один sink — один агрегат (WeakMap, время жизни
 * совпадает с вентилем). Слабая ссылка — агрегат не держит канал ввода.
 */
const aggregates = new WeakMap<CommandSink, TriggerAggregate>();

/** Агрегат курка канала ввода; повторный вызов с тем же sink даёт тот же экземпляр. */
export function triggerAggregateOf(sink: CommandSink): TriggerAggregate {
  let aggregate = aggregates.get(sink);
  if (aggregate === undefined) {
    aggregate = new TriggerAggregate(sink);
    aggregates.set(sink, aggregate);
  }
  return aggregate;
}
