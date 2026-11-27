/**
 * Вентиль ввода (ADR-0006 п. 5) — CommandSink, который стоит РАНЬШЕ транспорта
 * и знает один предикат: «Рейд идёт».
 *
 *   KeyboardController → вентиль → транспорт (LoopbackSink; в коопе — сеть) → Sim
 *
 * Инвариант один: команды уходят в транспорт, только пока Рейд идёт. Вне Рейда
 * (меню, брифинг, пауза, экран исхода) команда отбрасывается и не копится — в
 * коопе локальный ввод не уйдёт в сеть из меню. Глушение игровых клавиш в ui
 * (SUMWOLF-7) остаётся: оно про навигацию по оверлею и само по себе не ловит
 * уход из 'game' с уже зажатой клавишей и mouse-look.
 *
 * При уходе из 'game' (пауза, исход Рейда) вентиль сначала подаёт в открытый
 * транспорт нейтрализацию — move 0, turn 0, курок отпущен, — затем
 * отсоединяется: зажатая клавиша не перетекает в следующий Рейд (commands.ts:
 * ввод обязан отпустить курок там же, где сбрасывает прочие намерения).
 * Нейтрализация — обычные команды: применяются на границе тика.
 *
 * Вентиль ничего не знает о ui: состояние экранов приходит предикатом из точки
 * сборки (main.ts). Модуль без DOM — тестируется в node.
 */
import type { Command } from '../sim/commands';
import type { CommandSink } from './sink';

export class InputGate implements CommandSink {
  /** Транспорт, к которому вентиль открыт; null — закрыт (Рейда нет или он не идёт). */
  private transport: CommandSink | null = null;

  /** @param raidIsRunning — «Рейд идёт»; единственный источник — экранная машина. */
  constructor(private readonly raidIsRunning: () => boolean) {}

  /**
   * Открыть: команды идут в `transport` — старт Рейда или возврат в 'game'
   * тем же транспортом. Прежний транспорт, если был, закрывается по общему
   * правилу (нейтрализация, отсоединение).
   */
  open(transport: CommandSink): void {
    this.close();
    this.transport = transport;
  }

  apply(cmd: Command): void {
    const transport = this.transport;
    if (transport === null) return; // вентиль закрыт: команда отбрасывается, не копится
    if (!this.raidIsRunning()) {
      // Из 'game' ушли между командами (ui увёл экран, а цикл ещё не закрыл
      // вентиль): закрыть сейчас, команду — мимо транспорта.
      this.close();
      return;
    }
    transport.apply(cmd);
  }

  /** Закрыть: нейтрализация в транспорт, затем отсоединение. Идемпотентно. */
  close(): void {
    const transport = this.transport;
    if (transport === null) return;
    this.transport = null;
    transport.apply({ kind: 'move', dir: 0 });
    transport.apply({ kind: 'turn', dir: 0 });
    transport.apply({ kind: 'trigger', held: false });
  }
}
