/**
 * Адаптер карты из снапшота sim → EngineWorld.
 *
 * Контракт sim↔render (SPEC.md): рендер читает только снапшот. Адаптер держит
 * ссылку на MapSnapshot и не копирует ячейки. Карта в снапшоте — те же данные,
 * что владеет sim: та же ссылка → никакой работы на кадре.
 */
import type { MapSnapshot } from '../../sim/types';
import type { Door, EngineWorld } from './world';

export class SnapshotWorld implements EngineWorld {
  private map: MapSnapshot | null = null;

  /** Подставить карту из снапшота. */
  setMap(map: MapSnapshot): void {
    if (map !== this.map) this.map = map;
  }

  cellAt(x: number, y: number): number {
    const map = this.map;
    if (!map || x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
    return map.cells[y * map.width + x] ?? 0;
  }

  /**
   * Дверей в снапшоте пока нет: состояние дверей — данные мира sim, они
   * появятся вместе с логикой USE (карта Рейда с дверями — SUMWOLF-9).
   * Движок двери умеет (world.ts GridMap, raycast.ts) — останется подставить.
   */
  doorAt(_x: number, _y: number): Door | null {
    return null;
  }
}
