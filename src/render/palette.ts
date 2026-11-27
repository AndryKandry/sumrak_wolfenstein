/**
 * Палитра «П-32» дизайн-системы sumwolf — единственные цвета игры.
 *
 * Канон — docs/design/DESIGN.md §2.1 (таблица токенов); этот файл — её
 * машинная запись для src/render и src/assets (§2.3), перенесённая дословно.
 * Hex живут только здесь и в §2.2 (CSS). Новые цвета не добавляются: нужно
 * то, чего здесь нет, — это ревизия дизайн-системы (art-director), а не
 * «временный hex» в коде.
 *
 * Разрешённые преобразования (DESIGN.md §2.4) — в движке: затемнение к G0 и
 * дизеринг двух соседних токенов по Байеру (render/engine/pixel.ts).
 *
 * Границы владения (ADR-0004): движок (src/render/engine) эту палитру НЕ
 * импортирует — стиль кадра и заглушки собирает точка сборки. Отсюда палитру
 * читают src/assets и сборщик.
 */

/** Цвет в формате 0xRRGGBB. */
export type Color = number;

/** Палитра «П-32» дизайн-системы sumwolf (docs/design/DESIGN.md §2). */
export const P = {
  G0: 0x000000, G1: 0x14161a, G2: 0x262a30, G3: 0x3d434b,
  G4: 0x5a616a, G5: 0x8c939b, G6: 0xadb3b8, G7: 0xd8d5cd, G8: 0xf4f1e9,
  RUST1: 0x3a1e12, RUST2: 0x74381a, RUST3: 0xb4602a,
  AMBER: 0xf0a63a, AMBER_HI: 0xffd48a,
  EARTH1: 0x413326, EARTH2: 0x786244, EARTH3: 0xb39868,
  SKIN1: 0x7a4a34, SKIN2: 0xb57a56, SKIN3: 0xe0b28a,
  OLIVE1: 0x2b3020, OLIVE2: 0x4d5a30,
  SIGNAL: 0x7dbb4e,
  PELENA1: 0x1c0509, PELENA2: 0x480c15, PELENA3: 0x8e1620, PELENA4: 0xf2656b,
  MISP1: 0x1c3a58, MISP2: 0x5498d8,
  PLASMA1: 0x0f4a4e, PLASMA2: 0x3cc8c8, PLASMA3: 0xc8fbf6,
} as const;
