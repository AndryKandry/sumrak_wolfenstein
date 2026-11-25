/**
 * Сборка (SPEC.md, main.ts): game loop — render(rAF) + sim(fixed 60 Гц).
 * rAF только измеряет реальное время; симуляция шагает тиками внутри
 * Sim.update(dt), рендер читает снапшот. Прово́ды ввода: input → CommandSink
 * (loopback) → sim.
 */
import { Sim } from './sim/sim';
import { LoopbackSink, type CommandSink } from './net/sink';
import { CanvasRenderer } from './render/canvas-renderer';
import { KeyboardController } from './input/keyboard';

/** Сид Рейда фиксирован (ADR-0002: повторяемость); выбор Рейда появится позже. */
const REID_SEED = 20261125;

/** Защита от спирали смерти: кадр длиннее 250 мс считается как 250 мс. */
const MAX_FRAME_MS = 250;

function main(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error('Не найден canvas#game');

  const sim = new Sim(REID_SEED);
  const sink: CommandSink = new LoopbackSink(sim);
  new KeyboardController(sink); // слушатели window, живут со страницей
  const renderer = new CanvasRenderer(canvas);

  let last = performance.now();
  const frame = (now: number): void => {
    const dtMs = Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    sim.update(dtMs);
    renderer.draw(sim.getSnapshot());
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main();
