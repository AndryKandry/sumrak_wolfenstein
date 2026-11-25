/**
 * PROVISIONAL-палитра рендера.
 *
 * Дизайн-система sumwolf (DESIGN_SYSTEM в CLAUDE.md) ещё не сгенерирована —
 * доска: SUMWOLF-15. До тех пор используются ТОКЕНЫ дизайн-системы sumrak2096
 * (та же вселенная «Сумрак 2096»): выдумывать hex запрещено правилом проекта.
 * После генерации sumwolf — заменить значения и снять пометки PROVISIONAL.
 */

/** Цвет в формате 0xRRGGBB. */
export type Color = number;

export const PALETTE = {
  /** primaryBackground — пол (пустые ячейки), фон кадра. */
  floor: 0x141217,
  /** secondaryBackground — стены. */
  wall: 0x302938,
  /** dividerColor — сетка/кромки. */
  grid: 0x473d54,
  /** tintColor — оперативник. */
  player: 0xab93b8,
  /** primaryText — указатель взгляда. */
  gaze: 0xffffff,
  /** error — резерв под урон/врагов (SUMWOLF-3+). */
  danger: 0xe74c3c,
} as const satisfies Record<string, Color>;
