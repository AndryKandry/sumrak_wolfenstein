/**
 * Опции текста кадра для HUD (SUMWOLF-84).
 *
 * Литерал `{ color }` в вызове ft.draw / ft.drawGlyph — новый объект на каждый
 * кадр (порядка двадцати объектов на кадр только в статусбаре). Опции состоят
 * только из цвета-токена и целого масштаба, поэтому их можно разделять:
 * hudOpts возвращает замороженный объект из кэша по паре (цвет, масштаб).
 * Кэш наполняется лениво при первом использовании пары; дальше на кадре —
 * только поиск по целому ключу, без аллокаций.
 *
 * Цвет остаётся токеном палитры и передаётся вызывающим как прежде — модуль
 * не заводит ни своих цветов, ни своих масштабов (§2, §3.1).
 */
import type { DrawTextOptions } from '../../render/engine';
import type { Rgb } from '../../render/engine/pixel';

/** Разделяемые опции текста по паре (цвет, масштаб): ключ = масштаб · 2²⁴ + цвет. */
const SHARED = new Map<number, DrawTextOptions>();

/** Опции текста кадра: цвет — токен, масштаб целый (по умолчанию 1×). */
export function hudOpts(color: Rgb, scale = 1): DrawTextOptions {
  const key = scale * 0x1000000 + color;
  const shared = SHARED.get(key);
  if (shared !== undefined) return shared;
  const options = Object.freeze({ color, scale });
  SHARED.set(key, options);
  return options;
}
