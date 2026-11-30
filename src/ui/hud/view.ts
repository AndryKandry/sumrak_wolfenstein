/**
 * Оверлеи 3D-вида (SUMWOLF-8, DESIGN v1.3 §4.9.6): прицел, строка «Цель»,
 * полоса Кукловода, сообщения, направление урона. Всё — в пикселях кадра,
 * поверх 3D-вида (VIEW_3D), до эффектов кадра и Деградации.
 *
 * Блоки HUD (DESIGN.md §2.8 v1.4, SUMWOLF-85): «Цель», подпись «Кукловод»
 * с полосой и плашки сообщений лежат в 3D-виде — там же, где кайма «Урона».
 * Кайма идёт после оверлея и не пишет блоки, НАРИСОВАННЫЕ В ЭТОМ КАДРЕ: под
 * дизером с темпом вражеской очереди не читаются первые буквы плашек и подпись.
 * Поэтому каждая из этих функций отмечает нарисованное в приёмнике HudBlockSink
 * (пул в замыкании оверлея, overlay.ts); оверлей отдаёт список сборщику кадра
 * (HudBlocksSource, canvas-renderer.ts). Блок — прямоугольник своей полосы, у
 * подписи без полосы — прямоугольник текста. Постоянного «окна» под блок нет:
 * без плашек и подписи список короче — кольцо каймы целое.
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
 *
 * Аллокации на кадре (SUMWOLF-84, правило движка — SUMWOLF-28): списки
 * снапшота обходятся индексными циклами (итератор for-of — объект на кадр),
 * опции текста — разделяемые (options.ts), руки прицела — без литерала
 * массива направлений. Полоса направления урона пишется только по своей
 * кромке: прежний обход всех 320×160 px вида с проверкой края стоил ~40 мкс
 * на кадр попадания — теперь работа пропорциональна полосе 12 px.
 */
import { VIEW_3D } from '../../render/renderer';
import type { FrameBuffer, Viewport } from '../../render/engine/frame';
import { toPixel, type Rgb } from '../../render/engine/pixel';
import { P } from '../../render/palette';
import { leadOf, type PlayerSnapshot, type SimEvent, type Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { fillRect } from './geometry';
import { hudOpts } from './options';

/** Жизнь плашки сообщения: 1600 мс = 96 тиков (§4.8, §5.1). */
export const MSG_TICKS = 96;
/** Строк плашек на экране — не больше трёх (§4.9.6). */
export const MSG_ROWS = 3;

/**
 * Приёмник блоков HUD, нарисованных в кадре (DESIGN.md §2.8): кайма «Урона» не
 * пишет эти прямоугольники. Отмечает каждая функция, которая рисует блок.
 */
export interface HudBlockSink {
  /** Прямоугольник блока, px кадра: левый край, верхний, ширина, высота. */
  add(x: number, y: number, width: number, height: number): void;
}

/** Запись блока — изменяемая: пул оверлея перезаписывает её на каждом кадре. */
interface BlockRecord {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Блоки HUD, нарисованные в текущем кадре: пул записей и список для сборщика
 * кадра. Без аллокаций на кадр (SUMWOLF-84): записи и массив списка живут в
 * замыкании оверлея всю игру, длина списка меняется, только когда число блоков
 * иное, чем в прошлом кадре.
 */
export class HudBlocks implements HudBlockSink {
  /** Записи по индексу блока — пул, не сокращается. */
  private readonly pool: BlockRecord[] = [];
  /** Список для сборщика кадра: те же записи, длиной в число блоков кадра. */
  private readonly list: Viewport[] = [];
  /** Число блоков текущего кадра. */
  private size = 0;

  /** Начать кадр: нарисованных блоков нет. */
  begin(): void {
    this.size = 0;
  }

  add(x: number, y: number, width: number, height: number): void {
    const at = this.size;
    let record: BlockRecord | undefined = this.pool[at];
    if (record === undefined) {
      record = { x: 0, y: 0, width: 0, height: 0 };
      this.pool[at] = record;
    }
    record.x = x;
    record.y = y;
    record.width = width;
    record.height = height;
    this.list[at] = record;
    this.size = at + 1;
  }

  /**
   * Блоки текущего кадра. Читать сразу, до следующего begin(): оверлей
   * перезапишет записи, хранить список нельзя.
   */
  get drawn(): readonly Viewport[] {
    if (this.list.length !== this.size) this.list.length = this.size;
    return this.list;
  }
}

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
  // Обводка: g0 по 1 px с обеих сторон линии руки. Направления — по счётчику:
  // литерал [-1, 1] и итератор for-of аллоцировали бы на каждом кадре.
  for (let d = 0; d < 2; d++) {
    const dir = d === 0 ? -1 : 1;
    fillRect(frame, P.G0, cx + dir, cy - 1, dir * 6, 3);
    fillRect(frame, P.G0, cx - 1, cy + dir, 3, dir * 6);
  }
  // Руки: 4 px g8, от центра — 2 px просвета. Порядок прежний: вся обводка,
  // потом все руки — обводка и рука перекрываются на просвете (§4.9.6).
  for (let d = 0; d < 2; d++) {
    const dir = d === 0 ? -1 : 1;
    fillRect(frame, P.G8, cx + dir * 2, cy, dir * 4, 1);
    fillRect(frame, P.G8, cx, cy + dir * 2, 1, dir * 4);
  }
}

/**
 * Строка «Цель» по центру сверху (§4.9.6). На этапе 'evacuate' текст signal;
 * сразу после гибели Кукловода мигает два раза (evacTick — тик события).
 * Блок для keep-out каймы (§2.8) — прямоугольник полосы.
 */
export function drawTargetLine(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  evacTick: number | undefined,
  blocks: HudBlockSink,
): void {
  const evacuate = snap.stage === 'evacuate';
  const text = evacuate ? 'Цель: Точка эвакуации' : 'Цель: уничтожить Кукловода';
  const width = ft.measure(text);
  const x = VIEW_3D.x + Math.floor((VIEW_3D.width - width) / 2);
  const y = VIEW_3D.y + 4;
  fillRect(frame, P.G1, x - 3, y - 1, width + 6, 10);
  blocks.add(x - 3, y - 1, width + 6, 10);
  let color: Rgb = P.G7;
  if (evacuate) {
    color = P.SIGNAL;
    if (evacTick !== undefined) {
      const age = snap.tick - evacTick;
      if (Math.floor(age / 15) % 2 === 1) color = P.G1; // фон полосы: «мигает два раза»
    }
  }
  ft.draw(frame, text, x, y, hudOpts(color));
}

/**
 * Полоса Кукловода: под целью, когда он насторожен (§4.9.6). Блок для keep-out
 * каймы (§2.8) — подпись «Кукловод» вместе с полосой, одним прямоугольником:
 * у подписи нет подложки, и точки каймы между её глифами — тот же мигающий
 * текст, что и затёртые первые буквы плашек.
 */
export function drawPuppeteerBar(frame: FrameBuffer, ft: FrameText, snap: Snapshot, blocks: HudBlockSink): void {
  let bossHp = -1;
  let bossMaxHp = -1;
  const entities = snap.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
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
  const labelWidth = ft.draw(frame, 'Кукловод', x, labelY, hudOpts(P.G5));
  const barX = x - 1; // рамка g4 на 1 px шире полосы с каждой стороны
  const barWidth = width + 2;
  fillRect(frame, P.G4, barX, barY - 1, barWidth, 8); // рамка g4
  fillRect(frame, P.PELENA2, x, barY, width, 6); // трек pelena2
  const fill = Math.max(0, Math.min(width, Math.round((bossHp / bossMaxHp) * width)));
  if (fill > 0) fillRect(frame, P.PELENA4, x, barY, fill, 6); // заливка pelena4
  const left = Math.min(x, barX);
  const right = Math.max(x + labelWidth, barX + barWidth); // правый край, не включая
  blocks.add(left, labelY, right - left, barY - 1 + 8 - labelY);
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
 * Каждая плашка — блок для keep-out каймы (§2.8): прямоугольник своей полосы,
 * своей длины — без плашек списка короче и кольцо каймы целое.
 */
export function drawMessages(
  frame: FrameBuffer,
  ft: FrameText,
  rows: readonly MsgRow[],
  blocks: HudBlockSink,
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
    blocks.add(VIEW_3D.x + 4, y - 1, width, 10);
    let penX = VIEW_3D.x + 6;
    if (row.icon !== undefined) {
      const glyph = ft.icons.get(row.icon);
      if (glyph !== undefined) ft.drawGlyph(frame, glyph, penX, y, hudOpts(row.iconColor ?? row.color));
      penX += 10;
    } else if (row.marker === true) {
      const glyph = ft.atlas.glyphs.get('▪');
      if (glyph !== undefined) ft.drawGlyph(frame, glyph, penX, y, hudOpts(row.color));
      penX += 8;
    }
    ft.draw(frame, row.text, penX, y, hudOpts(row.color));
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
      // Отказ — состояние, а не событие (§4.9.4 v1.5.5): плашка называет
      // слово «Отказ» и что происходит — «остывает»; оружие вернётся само.
      // Надписи на оружии и в окне катушки нет — текст живёт здесь и в
      // подписи ресурса («Остывает», resource.ts).
      return { text: 'Отказ — остывает', color: P.PELENA4, marker: true };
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

/** Токены дизера, преобразованные один раз (см. шапку: без смешения «в третий»). */
const DITHER_LIGHT = toPixel(P.PELENA3);
const DITHER_DARK = toPixel(P.PELENA2);

/** Полоса направления урона, px кромки (§4.9.6). */
const DAMAGE_EDGE = 12;

/**
 * Узор дизера, посчитанный один раз (SUMWOLF-84): матрица Байера периодична
 * по обеим осям с периодом 4, поэтому узор полосы — четыре строки ширины вида
 * (для горизонтальных кромок) и по четыре столбца длиной кромки на левую и
 * правую стороны (для вертикальных). Те же пороги Байера, что в engine/pixel.ts:
 * кадр совпадает пиксель-в-пиксель с прежним пересчётом на каждом пикселе.
 * Горизонтальная полоса пишется в кадр одной строкой set на ряд кадра,
 * вертикальная — готовыми значениями, без пересчёта порога.
 */
const DITHER_ROWS: Uint32Array[] = [];
const DITHER_LEFT: Uint32Array[] = [];
const DITHER_RIGHT: Uint32Array[] = [];
for (let row = 0; row < 4; row++) {
  const line = new Uint32Array(VIEW_3D.width);
  for (let k = 0; k < VIEW_3D.width; k++) {
    const x = VIEW_3D.x + k;
    line[k] = (BAYER[(row << 2) | (x & 3)] ?? 0) < 8 ? DITHER_LIGHT : DITHER_DARK;
  }
  DITHER_ROWS.push(line);
  const left = new Uint32Array(DAMAGE_EDGE);
  const right = new Uint32Array(DAMAGE_EDGE);
  for (let k = 0; k < DAMAGE_EDGE; k++) {
    left[k] = (BAYER[(row << 2) | ((VIEW_3D.x + k) & 3)] ?? 0) < 8 ? DITHER_LIGHT : DITHER_DARK;
    right[k] = (BAYER[(row << 2) | ((VIEW_3D.x + VIEW_3D.width - DAMAGE_EDGE + k) & 3)] ?? 0) < 8
      ? DITHER_LIGHT
      : DITHER_DARK;
  }
  DITHER_LEFT.push(left);
  DITHER_RIGHT.push(right);
}

/**
 * Направление урона (§4.9.6, простая версия): дизер pelena2/pelena3 полосой
 * ≤ 12 px по краю со стороны попадания, 120 мс. «Фронта» у вспышки нет —
 * полоса на одной кромке вида за раз: последняя из свежих.
 *
 * Удар — только по Ведущему (ADR-0007 п. 4): «своё» событие узнаётся по
 * playerId === lead.id, сторона считается от позиции и угла Ведущего
 * (players[leadPlayerId]). Удар по союзнику под камерой Ведущего каймы не
 * рисует — то же правило, что у каймы «Урона» движка (SUMWOLF-153).
 *
 * Пишется только полоса своей кромки (SUMWOLF-84): условие onEdge прежнего
 * обхода всего вида (320×160 = 51 200 px на кадр попадания, ~40 мкс) выбирает
 * ровно эти же пиксели.
 */
export function drawDamageDirection(
  frame: FrameBuffer,
  events: readonly SimEvent[],
  snap: Snapshot,
  primeSeq: number,
): void {
  const lead = leadOf(snap);
  let side: 'front' | 'right' | 'back' | 'left' | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (side !== undefined) break;
    if (e.kind !== 'playerHit' || e.seq <= primeSeq) continue;
    if (snap.tick - e.tick >= DAMAGE_TICKS) continue;
    if (e.playerId !== lead.id) continue; // удар по союзнику — не под этой камерой
    side = hitSide(lead, e.fromX, e.fromY);
  }
  if (side === undefined) return;
  const x0 = VIEW_3D.x;
  const y0 = VIEW_3D.y;
  const buf = frame.pixels;
  const frameW = frame.width;
  if (side === 'front' || side === 'back') {
    const band = side === 'front' ? y0 : y0 + VIEW_3D.height - DAMAGE_EDGE;
    for (let y = band; y < band + DAMAGE_EDGE; y++) {
      buf.set(DITHER_ROWS[y & 3]!, y * frameW + x0);
    }
    return;
  }
  const strip = side === 'left' ? DITHER_LEFT : DITHER_RIGHT;
  const band = side === 'left' ? x0 : x0 + VIEW_3D.width - DAMAGE_EDGE;
  for (let y = y0; y < y0 + VIEW_3D.height; y++) {
    const pattern = strip[y & 3]!;
    const base = y * frameW + band;
    for (let k = 0; k < DAMAGE_EDGE; k++) buf[base + k] = pattern[k]!;
  }
}

/** Сторона попадания: угол на источник относительно взгляда Ведущего, четыре кромки. */
function hitSide(lead: PlayerSnapshot, fromX: number, fromY: number): 'front' | 'right' | 'back' | 'left' {
  const dx = fromX - lead.x;
  const dy = fromY - lead.y;
  // Углы в одной конвенции с PlayerSnapshot.angle: 0 — +x, рост по часовой.
  const rel = Math.atan2(dy, dx) - lead.angle;
  const a = Math.atan2(Math.sin(rel), Math.cos(rel)); // нормировка в -π..π
  if (a > -Math.PI / 4 && a <= Math.PI / 4) return 'front';
  if (a > Math.PI / 4 && a <= (3 * Math.PI) / 4) return 'right';
  if (a <= -Math.PI / 4 && a > (-3 * Math.PI) / 4) return 'left';
  return 'back';
}
