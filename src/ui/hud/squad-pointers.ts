/**
 * Указатель союзника вне кадра (DESIGN v1.5.7.1 §4.12.3, §4.9.6; SUMWOLF-220):
 * плашка 38×12 px на внутренней кромке 3D-вида — стрелка `icon:kbd:*` токеном
 * места, бейдж Игрока N (§2.10), дистанция 0..99 клеток `g5`. Показывается
 * для каждого ЖИВОГО оперативника, кроме Ведущего, чей проецированный
 * прямоугольник спрайта целиком вне вида; у отключённого (пад потерян)
 * остаётся — оперативник стоит и жив. У погибшего указателя нет. Пересечение
 * спрайта с видом — обычный бейдж §2.10, указателя нет.
 *
 * Проекция — та же, что у движка (sprites.ts): камера Ведущего
 * (players[leadPlayerId], leadOf), фокус от ширины кадра (ADR-0005, изотропия),
 * спрайт оперативника 0,75 клетки (OPERATIVE_CELLS, src/assets). Тест «вне
 * кадра» — по прямоугольнику проекции: за спиной или целиком за кромкой
 * видового конуса. ДОКУМЕНТИРОВАННОЕ УПРОЩЕНИЕ: стен оверлей не видит
 * (z-буфер у движка), поэтому союзник, закрытый стеной ЦЕЛИКОМ, но стоящий в
 * конусе, указателя не получает — как и требует канон («полное перекрытие
 * стеной — не „вне кадра“»); обратная сторона — союзник у самой кромки
 * конуса, чей спрайт движок обрезал краем вида до нуля текселов, останется
 * без бейджа и без указателя: редкий зазор, не обзор сквозь стены.
 *
 * Кромки и переполнение (§4.12.3): центр маркера — пересечение луча «центр
 * вида → союзник» с внутренним прямоугольником x 31…289, y 18…H−18 (H —
 * высота вида: 132 в коопе, 160 в сингле); внешние 0–11 px остаются
 * индикатору направления урона — общих пикселей нет. На одной кромке маркеры
 * раздвигаются вдоль неё с зазором 2 px в порядке мест 0…4; не поместившийся
 * скрывается вместе со старшими местами — приоритет у младших номеров.
 * Маркер статичен: мигания и движения нет, reduced-motion ничего не добавляет
 * (§4.12.3, §5.5).
 *
 * Слой и блоки HUD: сразу после номеров оперативников, до направления урона
 * (§4.9.6; сами номера рисует движок после оверлея — известное отклонение
 * реализации, §4.9.6). Каждый маркер — блок HUD этого кадра (§2.8): каймы
 * «Урон» / «Щит Сил» и Деградация его не пишут. Цифровой бейдж — тоже блок
 * HUD и рисуется движком позже: маркер его пикселей не перекрывает
 * (§4.12.3); прямоугольники бейджей оверлею неизвестны, конфликтом указателя
 * с ЧУЖИМ бейджем управляет порядок отрисовки.
 *
 * Аллокации на кадре (SUMWOLF-84): марки — пул записей по кромкам (сброс
 * длиной, объекты переиспользуются), строки дистанции — таблица 0..99,
 * опции текста — разделяемые (options.ts), сортировка — вставками по месту.
 */
import { CAMERA_PLANE, onFloor, projectionFocal } from '../../render/engine';
import { VIEW_3D } from '../../render/renderer';
import { P } from '../../render/palette';
import { SEAT_ACCENTS, OPERATIVE_CELLS } from '../../assets/operatives';
import { leadOf, type PlayerId, type PlayerSnapshot, type Snapshot } from '../../sim/types';
import type { FrameBuffer } from '../../render/engine/frame';
import type { FrameText } from '../../render/canvas-renderer';
import { fillRect } from './geometry';
import { hudOpts } from './options';
import { SEAT_DIGITS, squadViewHeight } from './squad-row';
import type { HudBlockSink } from './view';

/** Фокус проекции — тот же расчёт, что у движка (camera.ts, ADR-0005 п. 4). */
const FOCAL = projectionFocal(VIEW_3D.width);
/** Вертикальный сдвиг спрайта, стоящего на полу (sprites.ts onFloor). */
const V_MOVE = onFloor(OPERATIVE_CELLS);
/** Спрайт ближе к камере не рисуется (sprites.ts MIN_DEPTH) — «за спиной». */
const MIN_DEPTH = 0.01;
/** Плашка (§4.12.3): 38×12, рамка 1 px. */
const MARK_W = 38;
const MARK_H = 12;
/** Половины плашки от центра: [c−19, c+18] и [c−6, c+5] — канон кромок §4.12.3. */
const HALF_W = 19;
const HALF_H = 6;
/** Зазор между маркерами одной кромки, px (§4.12.3). */
const GAP = 2;
/** Внутренняя кромка вида (§4.12.3): x 31…289, y 18…H−18. */
const INNER_L = 31;
const INNER_R = 289;
const INNER_T = 18;
/** Дистанция на плашке: 0..99 клеток, больше — «99» (§4.12.3). */
const DIST_MAX = 99;

/** Кромки маркера (0 лево, 1 право, 2 верх, 3 низ) и их глифы §4.12.3. */
const ARROW_KEYS: readonly string[] = ['icon:kbd:left', 'icon:kbd:right', 'icon:kbd:up', 'icon:kbd:down'];

/** Маркер кромки — изменяемая запись пула (SUMWOLF-84). */
interface EdgeMark {
  /** Место союзника (PlayerId) — порядок раздвижки и токен стрелки. */
  seat: PlayerId;
  /** Координата центра вдоль кромки, px вида. */
  along: number;
  /** Дистанция до союзника, клеток (округление до ближайшего целого). */
  dist: number;
}

/** Пул маркеров по кромкам 0..3: записи живут всю игру, ведро — счётчиком. */
const EDGE_POOL: EdgeMark[][] = [[], [], [], []];
/** Число маркеров в ведре на этом кадре; записи за счётчиком — пул (SUMWOLF-84). */
const EDGE_LEN: number[] = [0, 0, 0, 0];

/**
 * Запись из пула кромки по индексу: запись по индексу сама удлиняет массив —
 * отдельный push продублировал бы запись (дважды в ведре — дважды на кромке).
 */
function takeMark(bucket: EdgeMark[], index: number): EdgeMark {
  let mark = bucket[index];
  if (mark === undefined) {
    mark = { seat: 0, along: 0, dist: 0 };
    bucket[index] = mark;
  }
  return mark;
}

/** Строки дистанции 0..99 — таблица один раз (SUMWOLF-84). */
const DIST_TEXT: readonly string[] = Array.from({ length: DIST_MAX + 1 }, (_, d) => String(d));

/**
 * Указатели всех живых союзников вне кадра. blocks — приёмник блоков HUD
 * (§2.8): каждый нарисованный маркер отмечается прямоугольником 38×12.
 * pelena (SUMWOLF-239, PelenaKeepOutSource renderer.ts) — второй приёмник,
 * «неприкосновенные для Пелены»: тот же прямоугольник 38×12 в ОБА списка —
 * кайме маркер не пишется как блок HUD, Пелене — как неприкосновенный (§5.3).
 * Не задан — отчёт Пелене не ведётся (вызовы без контракта 76).
 */
export function drawSquadPointers(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  blocks: HudBlockSink,
  pelena?: HudBlockSink,
): void {
  if (snap.players.length < 2) return; // сингл: указателей нет (§4.12)
  const height = squadViewHeight(frame, snap);
  const lead = leadOf(snap);
  const width = VIEW_3D.width;
  const centerX = width / 2;
  const centerY = height / 2;
  const innerB = height - INNER_T; // внутренняя кромка: y 18…H−18

  for (let edge = 0; edge < EDGE_POOL.length; edge++) EDGE_LEN[edge] = 0; // ведро не усаживается — записи пула живут
  const players = snap.players;
  for (let i = 0; i < players.length; i++) {
    const mate = players[i]!;
    if (mate.dead || mate.id === lead.id) continue; // живым союзникам, кроме Ведущего (§4.12.3)
    const projected = projectMark(lead, mate, width, centerX, centerY, innerB, height);
    if (projected !== null) {
      const bucket = EDGE_POOL[projected.edge]!;
      const at = EDGE_LEN[projected.edge]!++;
      const mark = takeMark(bucket, at);
      mark.seat = mate.id;
      mark.along = projected.along;
      mark.dist = projected.dist;
    }
  }

  // Кромки рисуются по одной: раздвижка с зазором 2 px в порядке мест (§4.12.3).
  for (let edge = 0; edge < EDGE_POOL.length; edge++) {
    const marks = EDGE_POOL[edge]!;
    const count = EDGE_LEN[edge]!;
    if (count === 0) continue;
    sortBySeat(marks, count);
    const horizontal = edge >= 2; // верх и низ: вдоль кромки движется x
    const spanMin = horizontal ? INNER_L : INNER_T;
    const spanMax = horizontal ? INNER_R : innerB;
    const half = horizontal ? HALF_W : HALF_H;
    const size = horizontal ? MARK_W : MARK_H;
    // Конец маркера — c+half−1 (плашка [c−half, c+half−1]); предел конца —
    // spanMax + half − 1, иначе маркер, раздвинутый к концу кромки,
    // скрывался бы раньше, чем выходил бы за допустимые 12 px от края.
    const spanMaxEnd = spanMax + half - 1;
    let prevLast = spanMin - 1 - GAP; // первый маркер ничем не связан
    for (let k = 0; k < count; k++) {
      const mark = marks[k]!;
      const want = Math.max(spanMin, Math.min(spanMax, mark.along));
      const start = Math.max(want - half, prevLast + 1 + GAP);
      if (start + size - 1 > spanMaxEnd) break; // не помещается — скрывается и старшие места (§4.12.3)
      prevLast = start + size - 1;
      drawMark(frame, ft, blocks, pelena, edge, horizontal, start, mark, width, height, innerB);
    }
  }
}

/** Результат проекции: кромка (0..3) и координата центра вдоль неё; null — союзник в кадре. */
interface ProjectedMark {
  edge: number;
  along: number;
  dist: number;
}

/**
 * Результат проекции — ОДНА запись на модуль (SUMWOLF-84): литерал-объект в
 * return аллоцировал бы по записи на союзника на кадр. Читатель копирует поля
 * в пул ведра сразу после вызова, повторного вызова до копирования нет.
 */
const PROJECTED: ProjectedMark = { edge: 0, along: 0, dist: 0 };

/** Сортировка вставками по месту в первых count записях ведра (§4.12.3: места 0…4). */
function sortBySeat(marks: EdgeMark[], count: number): void {
  for (let i = 1; i < count; i++) {
    const current = marks[i]!;
    let j = i - 1;
    while (j >= 0 && marks[j]!.seat > current.seat) {
      marks[j + 1] = marks[j]!;
      j--;
    }
    marks[j + 1] = current;
  }
}

/**
 * Спрайт в координатах вида — та же проекция, что у движка (sprites.ts):
 * forward — глубина до плоскости камеры, right — боковое смещение в долях
 * плоскости (CAMERA_PLANE); центр по x — ((cameraX + 1)·W)/2 − 0.5, где
 * cameraX = right/(PLANE·forward); по y — горизонт + vMove·focal/forward;
 * размер — focal·клетки/forward по обеим осям (изотропия, ADR-0005 п. 4).
 * За спиной (forward ≤ MIN_DEPTH) проекции нет — кромка по знаку бокового
 * смещения, центр на середине кромки.
 */
function projectMark(
  lead: PlayerSnapshot,
  mate: PlayerSnapshot,
  width: number,
  centerX: number,
  centerY: number,
  innerB: number,
  height: number,
): ProjectedMark | null {
  const dx = mate.x - lead.x;
  const dy = mate.y - lead.y;
  const dist = Math.round(Math.sqrt(dx * dx + dy * dy));
  const cos = Math.cos(lead.angle);
  const sin = Math.sin(lead.angle);
  const forward = cos * dx + sin * dy;
  const right = -sin * dx + cos * dy;

  if (forward <= MIN_DEPTH) {
    // За спиной Ведущего: проекции нет — кромка по знаку бокового смещения,
    // центр на середине кромки (луч «центр вида → союзник» в экране не живёт).
    PROJECTED.edge = right >= 0 ? 1 : 0;
    PROJECTED.along = centerY;
    PROJECTED.dist = dist;
    return PROJECTED;
  }

  const cameraX = right / (CAMERA_PLANE * forward);
  const cx = ((cameraX + 1) * width) / 2 - 0.5;
  const size = (FOCAL * OPERATIVE_CELLS) / forward;
  const cy = centerY + (V_MOVE * FOCAL) / forward;
  // Прямоугольник проекции: пересекает вид — работает бейдж §2.10, указателя нет.
  if (cx + size / 2 >= 0 && cx - size / 2 <= width - 1 && cy + size / 2 >= 0 && cy - size / 2 <= height - 1) {
    return null;
  }

  // Выход луча «центр вида → союзник» из внутренней кромки — ближайшая граница.
  const dirX = cx - centerX;
  const dirY = cy - centerY;
  let edge = -1;
  let along = 0;
  let best = Number.POSITIVE_INFINITY;
  if (dirX < -1e-9) {
    const t = (INNER_L - centerX) / dirX;
    if (t > 0 && t < best) {
      best = t;
      edge = 0;
      along = Math.round(centerY + t * dirY);
    }
  } else if (dirX > 1e-9) {
    const t = (INNER_R - centerX) / dirX;
    if (t > 0 && t < best) {
      best = t;
      edge = 1;
      along = Math.round(centerY + t * dirY);
    }
  }
  if (dirY < -1e-9) {
    const t = (INNER_T - centerY) / dirY;
    if (t > 0 && t < best) {
      best = t;
      edge = 2;
      along = Math.round(centerX + t * dirX);
    }
  } else if (dirY > 1e-9) {
    const t = (innerB - centerY) / dirY;
    if (t > 0 && t < best) {
      best = t;
      edge = 3;
      along = Math.round(centerX + t * dirX);
    }
  }
  if (edge < 0) return null;
  PROJECTED.edge = edge;
  PROJECTED.along = along;
  PROJECTED.dist = dist;
  return PROJECTED;
}

/**
 * Плашка маркера: лицо `g0`, рамка 1 px `g3`; стрелка 8×8 x 2, y 2 токеном
 * места; бейдж Игрока N 8×10 x 12, y 1; дистанция `g5` x 23..34, y 3.
 * Отмечает блок HUD (§2.8) — каймы и Деградация его не пишут; и тот же
 * прямоугольник — в список «неприкосновенные для Пелены» (SUMWOLF-239, §5.3).
 */
function drawMark(
  frame: FrameBuffer,
  ft: FrameText,
  blocks: HudBlockSink,
  pelena: HudBlockSink | undefined,
  edge: number,
  horizontal: boolean,
  start: number,
  mark: EdgeMark,
  width: number,
  height: number,
  innerB: number,
): void {
  let x: number;
  let y: number;
  if (horizontal) {
    x = start;
    y = edge === 2 ? INNER_T - HALF_H : innerB - HALF_H; // верх: y 12; низ: y H−24
  } else {
    y = start;
    x = edge === 0 ? INNER_L - HALF_W : INNER_R - HALF_W; // лево: x 12; право: x 270
  }
  if (x < 0 || y < 0 || x + MARK_W > width || y + MARK_H > height) return;
  fillRect(frame, P.G0, x, y, MARK_W, MARK_H);
  fillRect(frame, P.G3, x, y, MARK_W, 1);
  fillRect(frame, P.G3, x, y + MARK_H - 1, MARK_W, 1);
  fillRect(frame, P.G3, x, y, 1, MARK_H);
  fillRect(frame, P.G3, x + MARK_W - 1, y, 1, MARK_H);
  const accent = SEAT_ACCENTS[mark.seat]!;
  fillRect(frame, P.G0, x, y, MARK_W, MARK_H);
  fillRect(frame, P.G3, x, y, MARK_W, 1);
  fillRect(frame, P.G3, x, y + MARK_H - 1, MARK_W, 1);
  fillRect(frame, P.G3, x, y, 1, MARK_H);
  fillRect(frame, P.G3, x + MARK_W - 1, y, 1, MARK_H);
  const arrow = ft.icons.get(ARROW_KEYS[edge]!);
  if (arrow !== undefined) ft.drawGlyph(frame, arrow, x + 2, y + 2, hudOpts(accent));
  drawBadge(frame, ft, mark.seat, x + 12, y + 1, accent);
  const dist = DIST_TEXT[Math.max(0, Math.min(DIST_MAX, mark.dist))]!;
  ft.draw(frame, dist, x + 35 - ft.measure(dist), y + 3, hudOpts(P.G5));
  blocks.add(x, y, MARK_W, MARK_H);
  pelena?.add(x, y, MARK_W, MARK_H); // тот же 38×12 — и «неприкосновенный для Пелены» (SUMWOLF-239)
}

/** Цифровой бейдж Игрока N 8×10 по §2.10: лицо `g0`, рамка `g3`, цифра токеном места. */
function drawBadge(frame: FrameBuffer, ft: FrameText, seat: PlayerId, x: number, y: number, accent: number): void {
  fillRect(frame, P.G0, x, y, 8, 10);
  fillRect(frame, P.G3, x, y, 8, 1);
  fillRect(frame, P.G3, x, y + 9, 8, 1);
  fillRect(frame, P.G3, x, y, 1, 10);
  fillRect(frame, P.G3, x + 7, y, 1, 10);
  ft.draw(frame, SEAT_DIGITS[seat]!, x + 1, y + 1, hudOpts(accent));
}
