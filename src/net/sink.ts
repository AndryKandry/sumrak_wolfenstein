/**
 * Транспорт команд (контракт net, SPEC.md / ADR-0002).
 *
 * Симуляция потребляет команды через CommandSink — тот же интерфейс, что и в
 * сингле. v1 — loopback (кооп до 5 игроков — следующая веха): сетевой
 * транспорт заменит LoopbackSink без правок sim и input.
 */
import type { Command } from '../sim/commands';

/** Приёмник команд ввода. Терминальная реализация — Sim. */
export interface CommandSink {
  /** Принять команду. Когда она применится — решает реализация. */
  apply(cmd: Command): void;
}

/**
 * Локальный транспорт без задержек: команда уходит в цель сразу, как
 * произведена вводом. Применение остаётся на границе тика симуляции.
 */
export class LoopbackSink implements CommandSink {
  constructor(private readonly target: CommandSink) {}

  apply(cmd: Command): void {
    this.target.apply(cmd);
  }
}
