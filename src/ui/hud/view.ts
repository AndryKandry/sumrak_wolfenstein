/**
 * Оверлеи 3D-вида (SUMWOLF-8, DESIGN v1.3 §4.9.6): прицел, строка «Цель»,
 * полоса Кукловода, сообщения, направление урона. Всё — в пикселях кадра,
 * поверх 3D-вида (VIEW_3D), до колормапов и Деградации кадра.
 *
 * Эффекты — с возрастом в тиках (snap.tick − event.tick): направление урона
 * 120 мс (7 тиков) и двойное мигание цели после гибели Кукловода — по событиям
 * снапшота, в его окне (60 тиков). Плашки сообщений — из очереди оверлея
 * (overlay.ts): строка живёт 1600 мс (96 тиков) от рождения и переживает окно
 * снапшота. Курсор событий: события с seq ≤ primeSeq (курсор первого снапшота)
 * не проигрываются — история Рейда до монтирования HUD не показывается.
 *
 * Отдача живёт только у оружия от первого лица (§4.9.5 v1.3): ячейки
 * статусбара стоят на месте, playerShot на них не влияет.
 */
import { VIEW_3D } from '../../render/renderer';
import type { FrameBuffer } from '../../render/engine/frame';
import { toPixel, type Rgb } from '../../render/engine/pixel';
import { P } from '../../render/palette';
import type { SimEvent, Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { fillRect } from './geometry';

/** Жизнь плашки сообщения: 1600 мс = 96 тиков (§4.8, §5.1). */
export const MSG_TICKS = 96;
/** Строк плашек на экране — не больше трёх (§4.9.6). */
export const MSG_ROWS = 3;

/** Готовая строка плашки: очередь их держит в замыкании оверлея (см. overlay.ts). */
export interface MsgRow {
  readonly text: string;
  readonly color: Rgb;
  readonly icon?: string;
  readonly iconColor?: Rgb;
  readonly marker?: boolean;
}
/** Направление урона: 120 мс = 7 тиков (§4.9.6, срез — без Деградации). */
export const DAMAGE_TICKS = 7;
/** Двойное мигание цели после гибели Кукловода: 4 фазы по 15 тиков (§5.4). */
export const EVAC_BLINK_TICKS = 60;

/** Центр 3D-вида — прицел (§4.9.6). Горизонт — середина вида. */
const CENTER_X = VIEW_3D.x + Math.floor(VIEW_3D.width / 2);
const CENTER_Y = VIEW_3D.y + Math.floor(VIEW_3D.height / 2);

/** Канонические имена Схем (GLOSSARY «Схема Персея») для плашки «Схема: …». */
const SCHEME_NAME: Readonly<Record<string, string>> = {
  stream: 'Поток',
  arc: 'Дуга',
  bolt: 'Болт',
  ball: 'Шар',
};

/** Цвет замка/плашки по ярусу пропуска (§2.8: misp2 / amber / pelena4). */
const TIER_COLOR: Readonly<Record<number, Rgb>> = {
  1: P.MISP2,
  2: P.AMBER,
  3: P.PELENA4,
};

/** Матрица Байера 4×4 (§2.4) — дизер направления урона из двух токенов. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** Прицел: 4 px g8 с обводкой g0, просвет 2 px (§4.9.6). */
export function drawReticle(frame: FrameBuffer): void {
  const cx = CENTER_X;
  const cy = CENTER_Y;
  // Обводка: g0 по 1 px с обеих сторон линии руки.
  for (const dir of [-1, 1] as const) {
    fillRect(frame, P.G0, cx + dir, cy - 1, dir * 6, 3);
    fillRect(frame, P.G0, cx - 1, cy + dir, 3, dir * 6);
  }
  // Руки: 4 px g8, от центра — 2 px просвета.
  for (const dir of [-1, 1] as const) {
    fillRect(frame, P.G8, cx + dir * 2, cy, dir * 4, 1);
    fillRect(frame, P.G8, cx, cy + dir * 2, 1, dir * 4);
  }
}

/**
 * Строка «Цель» по центру сверху (§4.9.6). На этапе 'evacuate' текст signal;
 * сразу после гибели Кукловода мигает два раза (evacTick — тик события).
 */
export function drawTargetLine(frame: FrameBuffer, ft: FrameText, snap: Snapshot, evacTick: number | undefined): void {
  const evacuate = snap.stage === 'evacuate';
  const text = evacuate ? 'Цель: Точка эвакуации' : 'Цель: уничтожить Кукловода';
  const width = ft.measure(text);
  const x = VIEW_3D.x + Math.floor((VIEW_3D.width - width) / 2);
  const y = VIEW_3D.y + 4;
  fillRect(frame, P.G1, x - 3, y - 1, width + 6, 10);
  let color: Rgb = P.G7;
  if (evacuate) {
    color = P.SIGNAL;
    if (evacTick !== undefined) {
      const age = snap.tick - evacTick;
      if (Math.floor(age / 15) % 2 === 1) color = P.G1; // фон полосы: «мигает два раза»
    }
  }
  ft.draw(frame, text, x, y, { color });
}

/** Полоса Кукловода: под целью, когда он насторожен (§4.9.6). */
export function drawPuppeteerBar(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  let bossHp = -1;
  let bossMaxHp = -1;
  for (const e of snap.entities) {
    if (
      e.kind === 'puppeteer' && !e.dead && e.alerted === true &&
      e.hp !== undefined && e.maxHp !== undefined && e.maxHp > 0
    ) {
      bossHp = e.hp;
      bossMaxHp = e.maxHp;
      break;
    }
  }
  if (bossHp < 0) return;

  const width = 96;
  const x = VIEW_3D.x + Math.floor((VIEW_3D.width - width) / 2);
  // Геометрия верхних оверлеев (§4.9.6 v1.3): «Цель» y 4, подпись y 16,
  // полоса y 26, сообщения y 36 — без наездов и прыжков.
  const labelY = VIEW_3D.y + 16;
  const barY = VIEW_3D.y + 26;
  ft.draw(frame, 'Кукловод', x, labelY, { color: P.G5 });
  fillRect(frame, P.G4, x - 1, barY - 1, width + 2, 8); // рамка g4
  fillRect(frame, P.PELENA2, x, barY, width, 6); // трек pelena2
  const fill = Math.max(0, Math.min(width, Math.round((bossHp / bossMaxHp) * width)));
  if (fill > 0) fillRect(frame, P.PELENA4, x, barY, fill, 6); // заливка pelena4
}

/**
 * Сообщения слева, до трёх строк (§4.9.6, §4.8): полоса g1, «М-8» 1×, глиф
 * предмета или маркер ▪ слева. Цвет текста — по смыслу события. Ряд — ПОД
 * полосой Кукловода (подпись y 16, полоса y 26, §4.9.6 v1.3): иначе плашки
 * затирали строку «Цель» и полосу (ревью SUMWOLF-8); y фиксирован — без
 * прыжков при появлении и уходе полосы.
 *
 * Очередь строк держит оверлей (overlay.ts): событие живёт в окне снапшота
 * 60 тиков, а плашка — 96, поэтому строки и тики рождения — в замыкании
 * оверлея (параллельные массивы); сюда очередь приходит живым массивом.
 */
export function drawMessages(
  frame: FrameBuffer,
  ft: FrameText,
  rows: readonly MsgRow[],
): void {
  // Возраст строк считает оверлей (очередь в его замыкании); здесь — последние
  // MSG_ROWS живых, отрисовка.
  const start = Math.max(0, rows.length - MSG_ROWS);
  for (let i = start; i < rows.length; i++) {
    const row = rows[i]!;
    const textW = ft.measure(row.text);
    const marker = row.icon !== undefined ? 8 : row.marker === true ? 6 : 0;
    const width = (marker > 0 ? marker + 2 : 0) + textW + 4;
    const y = VIEW_3D.y + 36 + (i - start) * 10;
    fillRect(frame, P.G1, VIEW_3D.x + 4, y - 1, width, 10);
    let penX = VIEW_3D.x + 6;
    if (row.icon !== undefined) {
      const glyph = ft.icons.get(row.icon);
      if (glyph !== undefined) ft.drawGlyph(frame, glyph, penX, y, { color: row.iconColor ?? row.color });
      penX += 10;
    } else if (row.marker === true) {
      const glyph = ft.atlas.glyphs.get('▪');
      if (glyph !== undefined) ft.drawGlyph(frame, glyph, penX, y, { color: row.color });
      penX += 8;
    }
    ft.draw(frame, row.text, penX, y, { color: row.color });
  }
}

/** Текст, цвет и глиф плашки по событию (слова — дело ui, §4.9.6). */
export function messageOf(e: SimEvent): MsgRow | null {
  switch (e.kind) {
    case 'medkitPicked':
      return { text: `Аптечка +${e.heal}`, color: P.G7, icon: 'icon:medkit', iconColor: P.G7 };
    case 'passPicked':
      return { text: 'Пропуск МИСП', color: P.MISP2, icon: 'icon:pass', iconColor: P.MISP2 };
    case 'secretFound':
      return { text: `Секрет ${e.found}/${e.total}`, color: P.AMBER_HI, marker: true };
    case 'doorLocked':
      return {
        text: 'Заперто — нужен пропуск',
        color: P.PELENA4,
        icon: 'icon:lock',
        iconColor: TIER_COLOR[e.tier] ?? P.MISP2,
      };
    case 'schemeSwitched':
      return {
        text: `Схема: ${SCHEME_NAME[e.schemeId] ?? e.schemeId}`,
        color: P.PLASMA2,
        marker: true,
      };
    case 'perseusFailed':
      return { text: 'Отказ', color: P.PELENA4, marker: true };
    case 'puppeteerKilled':
      // Канон-инвариант: куклы не освобождаются — истребление логова тоже
      // убивает Кукловода, и игрок обязан знать, каким путём (контракт события).
      return e.cause === 'allPuppetsDead'
        ? { text: 'Куклы уничтожены — Кукловод погиб', color: P.SIGNAL, marker: true }
        : null; // 'damage' — без плашки: смену цели показывает строка «Цель» (§5.4)
    case 'injectorUsed':
      return { text: `Инъектор +${e.heal}`, color: P.G7, marker: true };
    default:
      return null; // боевые события — вспышки и звук, не плашки (ADR-0004 п. 19)
  }
}

/**
 * Направление урона (§4.9.6, простая версия): дизер pelena2/pelena3 полосой
 * ≤ 12 px по краю со стороны попадания, 120 мс. «Фронта» у вспышки нет —
 * полоса на одной кромке вида за раз: последняя из свежих.
 */
export function drawDamageDirection(
  frame: FrameBuffer,
  events: readonly SimEvent[],
  snap: Snapshot,
  primeSeq: number,
): void {
  let side: 'front' | 'right' | 'back' | 'left' | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (side !== undefined) break;
    if (e.kind !== 'playerHit' || e.seq <= primeSeq) continue;
    if (snap.tick - e.tick >= DAMAGE_TICKS) continue;
    side = hitSide(snap, e.fromX, e.fromY);
  }
  if (side === undefined) return;
  const thickness = 12;
  const x0 = VIEW_3D.x;
  const y0 = VIEW_3D.y;
  const w = VIEW_3D.width;
  const h = VIEW_3D.height;
  const x1 = x0 + w - thickness;
  const y1 = y0 + h - thickness;
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const onEdge =
        side === 'front' ? y < y0 + thickness
        : side === 'back' ? y >= y1
        : side === 'left' ? x < x0 + thickness
        : x >= x1;
      if (!onEdge) continue;
      const lit = (BAYER[((y & 3) << 2) | (x & 3)] ?? 0) < 8; // как в engine/pixel.ts
      const offset = y * frame.width + x;
      frame.pixels[offset] = lit ? DITHER_LIGHT : DITHER_DARK;
    }
  }
}

/** Токены дизера, преобразованные один раз (см. шапку: без смешения «в третий»). */
const DITHER_LIGHT = toPixel(P.PELENA3);
const DITHER_DARK = toPixel(P.PELENA2);

/** Сторона попадания: угол на источник относительно взгляда, четыре кромки. */
function hitSide(snap: Snapshot, fromX: number, fromY: number): 'front' | 'right' | 'back' | 'left' {
  const dx = fromX - snap.player.x;
  const dy = fromY - snap.player.y;
  // Углы в одной конвенции с PlayerSnapshot.angle: 0 — +x, рост по часовой.
  const rel = Math.atan2(dy, dx) - snap.player.angle;
  const a = Math.atan2(Math.sin(rel), Math.cos(rel)); // нормировка в -π..π
  if (a > -Math.PI / 4 && a <= Math.PI / 4) return 'front';
  if (a > Math.PI / 4 && a <= (3 * Math.PI) / 4) return 'right';
  if (a <= -Math.PI / 4 && a > (-3 * Math.PI) / 4) return 'left';
  return 'back';
}
