/**
 * События боя на кадре — адаптер журнала снапшота для эффектов (ADR-0004 п. 12,
 * п. 19): возраст самого свежего события каждого вида, в тиках.
 *
 * Эффекты боя — вспышка выстрела (muzzle-flash.ts) и колормап «Урон»
 * (damage-flash.ts) — живут 3 и 9 тиков: короче окна журнала (60 тиков).
 * Поэтому они читают окно напрямую, как отдача и направление урона HUD, и НЕ
 * держат курсора seq: кадр остаётся чистой функцией снапшота — тот же снапшот
 * даёт тот же кадр у любого экземпляра рендера, без истории за кадром.
 * Курсор здесь был бы и ошибкой: seq начинается заново в каждом Рейде, а
 * экземпляр рендера живёт всю игру, и контрактом Renderer (draw / setOverlay /
 * dispose) крючка «новый Рейд» нет — после первого Рейда курсор заглушил бы
 * эффекты следующего.
 *
 * Возраст — snap.tick − event.tick (время эффектов в тиках, ADR-0002): под
 * паузой эффект замирает вместе с симуляцией. Событий без читателя касаться
 * не нужно: адаптер выбирает только playerShot и playerHit.
 *
 * Без аллокаций: результат пишется в переиспользуемую запись, журнал
 * обходится индексным циклом.
 */
import type { SimEvent } from '../../sim/types';

/** События в окне нет: возраст больше жизни любого эффекта. */
export const NO_EVENT_AGE = 0x7fffffff;

/** Стиль вспышки не задан: у ствола вспышки нет (ближний бой, незнакомый ствол). */
export const NO_FLASH_STYLE = -1;

/** События боя текущего кадра — перезаписывается на каждый scanCombatAges. */
export interface CombatAges {
  /** Возраст самого свежего выстрела оперативника (playerShot), тиков; NO_EVENT_AGE — выстрела нет. */
  shotAge: number;
  /** Стиль вспышки по стволу свежего выстрела — индекс в списке стилей сборщика; NO_FLASH_STYLE — вспышки нет. */
  shotStyle: number;
  /** Возраст самого свежего попадания по оперативнику (playerHit), тиков; NO_EVENT_AGE — попадания нет. */
  hitAge: number;
}

/** Новая запись: событий нет. Одна на рендер — переиспользуется между кадрами. */
export function createCombatAges(): CombatAges {
  return { shotAge: NO_EVENT_AGE, shotStyle: NO_FLASH_STYLE, hitAge: NO_EVENT_AGE };
}

/**
 * Найти в окне журнала самые свежие выстрел оперативника и попадание по нему и
 * записать их возраст в `out`. Несколько событий одного вида (автомат даёт
 * несколько выстрелов за кадр) — берётся свежее: эффект перезапускается.
 *
 * @param events окно журнала снапшота; отсутствует (снапшот, собранный вручную)
 *               — событий нет
 * @param tick номер тика снапшота
 * @param shotStyles стиль вспышки по weaponId события playerShot; не задан —
 *                   у любого ствола вспышки нет
 * @param out запись результата; перезаписывается целиком
 */
export function scanCombatAges(
  events: readonly SimEvent[] | undefined,
  tick: number,
  shotStyles: ReadonlyMap<string, number> | undefined,
  out: CombatAges,
): void {
  let shotAge = NO_EVENT_AGE;
  let shotStyle = NO_FLASH_STYLE;
  let hitAge = NO_EVENT_AGE;
  if (events !== undefined) {
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      const age = tick - event.tick;
      // Событие из будущего снапшота — ошибка данных снапшота: не показывается.
      if (age < 0) continue;
      const kind = event.kind;
      if (kind === 'playerShot') {
        if (age >= shotAge) continue;
        shotAge = age;
        shotStyle = shotStyles?.get(event.weaponId) ?? NO_FLASH_STYLE;
      } else if (kind === 'playerHit') {
        if (age < hitAge) hitAge = age;
      }
    }
  }
  out.shotAge = shotAge;
  out.shotStyle = shotStyle;
  out.hitAge = hitAge;
}
