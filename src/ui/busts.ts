/**
 * Бюсты классов на поверхностях ui — интеграция ассета src/assets/busts.ts
 * (SUMWOLF-114, UI-04/HUD-01 ревью SUMWOLF-111; DESIGN §2.6, §4.5, §4.9.1).
 *
 * Атлас один на процесс: собирается при загрузке модуля, ошибка в статических
 * данных падает здесь (как у спрайтов и шрифта), на кадре и на смене выбора —
 * только выборка из таблиц. Потребители: выбор класса (рейл 24×24, панель
 * деталей 24×30, §4.5), ячейка «Портрет» HUD (кадр, §4.9.1) и превью-лицо
 * экрана «Сложность» (§4.9.1: бюст + статичный морок ступени) — та же картинка
 * класса на всех поверхностях, без вторых версий.
 *
 * DOM: растер текстуры в canvas — ImageData из pixels напрямую (нативный
 * формат, 0 — прозрачный тексель), масштаб ЗАДАЁТ CSS целым числом по
 * поверхности (рейл 2× и компакт 1×, детали 4×), `image-rendering: pixelated`
 * держит честный пиксель (§4.1). Здесь атрибуты canvas — тексели, размеры не
 * дублируются в инлайновых стилях. Среда без canvas (node-прогоны смоука)
 * получает null: экран остаётся без растра и не падает.
 */
import { createBusts, type BustAtlas, type MorokStage } from '../assets/busts';
import type { Texture } from '../render/engine/texture';

/** Атлас бюстов — один на процесс (ui). */
export const busts: BustAtlas = createBusts();

/**
 * Растер текстуры бюста в canvas для DOM-оверлея. null — среда без 2D-контекста
 * (эмуляция DOM смоука): вызывающий просто не вставляет растр.
 */
export function bustCanvas(texture: Texture): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'sw-bust'; // размеры поверхности и pixelated — в styles.ts
  canvas.width = texture.width;
  canvas.height = texture.height;
  canvas.setAttribute('aria-hidden', 'true'); // декоративный повтор aria-label карточки
  if (typeof canvas.getContext !== 'function') return null;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  if (typeof ctx.createImageData !== 'function' || typeof ctx.putImageData !== 'function') return null;
  const image = ctx.createImageData(texture.width, texture.height);
  new Uint32Array(image.data.buffer).set(texture.pixels);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Превью-лицо экрана «Сложность» (§4.9.1): расширенный бюст класса со
 * статичным слоем морока ступени пресета в одном растре — текселы слоя
 * пишутся поверх бюста, прозрачные бюст не трогают (тот же порядок слоёв,
 * что у ячейки «Портрет» HUD). stage 0 — чистый бюст. null — среда без
 * 2D-контекста (эмуляция DOM смоука): экран остаётся без растра.
 *
 * Слои сливаются в НАТИВНОМ формате (pixel.ts), минуя painter: обе текстуры
 * уже через toPixel, повторная конвертация в createTexture давала бы двойной
 * toPixel — обмен каналов R↔B (масса morok читалась бы свапнутой, арт-гейт
 * 301 BLOCK). Текстура собирается литералом интерфейса Texture — painter у
 * слияния готовых слоёв не нужен.
 */
export function bustPreview(classId: string, stage: number): HTMLCanvasElement | null {
  const tall = busts.tall(classId, 'calm');
  const layer = busts.morok(classId, stage as MorokStage);
  if (layer === null) return bustCanvas(tall);
  const pixels = new Uint32Array(tall.pixels);
  for (let at = 0; at < pixels.length; at += 1) {
    const texel = layer.pixels[at]!;
    if (texel !== 0) pixels[at] = texel;
  }
  const merged: Texture = { width: tall.width, height: tall.height, pixels };
  return bustCanvas(merged);
}
