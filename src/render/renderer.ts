/**
 * Интерфейс рендера (ADR-0001/0002): render — чистая функция от снапшота sim;
 * реализацию можно заменить (рейкастер, WebGL) без правки sim.
 */
import type { Snapshot } from '../sim/types';

export interface Renderer {
  /** Нарисовать один кадр по снапшоту. Никакого доступа к состоянию sim. */
  draw(snap: Snapshot): void;

  /** Освободить ресурсы (слушатели, WebGL-контексты) при остановке игры. */
  dispose(): void;
}
