/**
 * Снапшот состояния симуляции.
 *
 * Контракт sim↔render (SPEC.md): render/audio — чистые функции от снапшота.
 * sim не знает про DOM/Canvas; render читает ТОЛЬКО снапшот
 * (позиции/углы/анимационные фазы) и не мутирует ничего внутри.
 */

/** Карта-сетка. Канонический формат Рейда — JSON (SPEC.md); v1 — заглушка. */
export interface MapSnapshot {
  readonly width: number;
  readonly height: number;
  /** Значения ячеек построчно: 0 — пусто, 1 — стена. Словарь растёт вместе с sim. */
  readonly cells: readonly number[];
}

export interface PlayerSnapshot {
  /** Позиция в клетках (float; центр клетки — целое + 0.5). */
  readonly x: number;
  readonly y: number;
  /** Угол взгляда, радианы. 0 — вдоль +x (на восток), рост угла — по часовой. */
  readonly angle: number;
  /** Индекс активного слота арсенала [game] (см. GLOSSARY «Арсенал»). */
  readonly weaponSlot: number;
}

/**
 * Полный снимок состояния на границе тика. Иммутабелен для потребителя:
 * каждое `getSnapshot()` возвращает свежий объект без живых ссылок на sim.
 */
export interface Snapshot {
  /** Номер прошедшего тика симуляции (60 Гц). */
  readonly tick: number;
  readonly map: MapSnapshot;
  readonly player: PlayerSnapshot;
}
