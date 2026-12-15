/**
 * Оверлеи 3D-вида (SUMWOLF-8, DESIGN v1.3 §4.9.6): прицел, строка «Цель»,
 * полоса Кукловода, сообщения, направление урона. Всё — в пикселях кадра,
 * поверх 3D-вида (VIEW_3D), до эффектов кадра и Деградации.
 *
 * Блоки HUD (DESIGN.md §2.8 v1.4, SUMWOLF-85): «Цель», подпись босса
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
 * не проигрываются — история Рейда до монтирования HUD не показывается. В
 * переходе смерти возраст считается от виртуального тика HUD-откликов —
 * «тик снапшота + возраст перехода» (hudTickOf, SUMWOLF-375), см. вызовы.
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
import { SEAT_ACCENTS } from '../../assets/operatives';
import { isBossKind, leadOf, type PlayerId, type PlayerSnapshot, type SimEvent, type Snapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { fillRect } from './geometry';
import { hudOpts } from './options';

/** Жизнь плашки P1: 1600 мс = 96 тиков (--t-msg, §4.12.2; прежние плашки — тот же срок). */
export const MSG_TICKS = 96;
/** Жизнь плашки P2 (§4.12.2): «Игрок N погиб», «Игрок N отключился» — 3 с. */
export const MSG_LOST_TICKS = 180;
/** Жизнь плашки P3 (§4.12.2): «Игрок N погиб — кадр ведёт Игрок M» — 4 с. */
export const MSG_LEAD_TICKS = 240;
/** Строк плашек на экране — не больше трёх (§4.9.6, §4.12.2: 3 видимых + 8 ожидающих). */
export const MSG_ROWS = 3;
/** Ожидающих записей канала — не больше восьми (§4.12.2). */
export const MSG_PENDING = 8;
/** Приоритеты канона §4.12.2: смена Ведущего — гибель/отключение — остальные. */
export const PRIO_LEAD = 3;
export const PRIO_DEATH = 2;
export const PRIO_LOW = 1;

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
  /** Полный текст плашки (мера ширины и случай без частей). */
  readonly text: string;
  /** Цвет строки — и цвет слов «Игрок» в персональной плашке (§4.12.2). */
  readonly color: Rgb;
  readonly icon?: string;
  readonly iconColor?: Rgb;
  readonly marker?: boolean;
  /**
   * Части строки с собственной окраской (§4.12.2): цифра Игрока N — токеном
   * места, «погиб» — pelena4, «кадр ведёт» — g8. Конкатенация частей = text.
   */
  readonly parts?: readonly MsgPart[];
}

/** Часть строки плашки с собственным токеном (§4.12.2). */
export interface MsgPart {
  readonly text: string;
  readonly color: Rgb;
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

/**
 * Канон-подписи боссов полосы (§4.9.6) по виду из BOSS_KINDS (SUMWOLF-341,
 * GLOSSARY): «Кукловод», «Пламенный проповедник» (короткое «Проповедник» —
 * Avoid: подкласс Храмовника), «Долгожитель-коллекционер» («коллекционер» без
 * «Долгожитель» — Avoid), «Король Скар’ло Дей» (по заголовку ст. 1692;
 * ’ — глиф U+2019 §3.1). R8/R9 (SUMWOLF-360, GLOSSARY): «Капитан Кровавых
 * Корсаров» (полное имя: «капитан» без уточнения — Avoid статьи «Капитан
 * Кровавых Корсаров»; написание — по тексту ст. 1683–1686, «Кровавых Корсаров»
 * с прописной), «Главный палач» («Верховный палач» — Avoid: слова канона нет,
 * ст. 1727). Имени в снапшоте нет — сущность несёт только kind, текст —
 * дело ui, как у SCHEME_NAME. Литералы: конкатенаций на кадре нет (аллокационный
 * бюджет, A11).
 */
const BOSS_LABEL: Readonly<Record<string, string>> = {
  puppeteer: 'Кукловод',
  preacher: 'Пламенный проповедник',
  collector: 'Долгожитель-коллекционер',
  'skarlo-king': 'Король Скар’ло Дей',
  'corsair-captain': 'Капитан Кровавых Корсаров',
  'hiroshima-executioner': 'Главный палач',
};

/** Цвет замка/плашки по ярусу пропуска (§2.8: misp2 / amber / pelena4). */
const TIER_COLOR: Readonly<Record<number, Rgb>> = {
  1: P.MISP2,
  2: P.AMBER,
  3: P.PELENA4,
};

/** Канал сообщений — 50 знаков (§4.9.6: 4 + иконка 8 + 2 + 50·6 + 4 = 318 ≤ 320). */
const MSG_CHANNEL_CHARS = 50;
/** Зачин кооп-плашки «Игрок N» — 7 знаков (§4.12.2; места 1..5 — одна цифра). */
const COOP_LEAD_CHARS = 'Игрок 1'.length;

/**
 * Влезает ли плашка замка С именем в канал сообщений (§4.9.6). Соло —
 * «Заперто — ключ: {name}» (16 знаков до имени), кооп — «Игрок N» + «: заперто
 * — ключ: {name}» (25 знаков до имени). Не влезает — форма без имени: R9
 * ярус 1 (SUMWOLF-360, «пропуск МИСП погибшей группы», 28 зн) даёт кооп-строку
 * 53 зн = 318 px текста, плашка 4 + 10 + 318 + 4 = 336 > 320 (пин H13b).
 * Имена R3/R4/R8/R9-трофеев ≤ 24 зн — прежние строки бит в бит (длиннейшая
 * coop-строка 346 — 49 зн).
 */
function lockedNamedFits(coop: boolean, name: string): boolean {
  const wrap = coop ? COOP_LEAD_CHARS + ': заперто — ключ: '.length : 'Заперто — ключ: '.length;
  return wrap + name.length <= MSG_CHANNEL_CHARS;
}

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
 * сразу после гибели босса мигает два раза (evacTick — тик события).
 * Текст цели per-raid подаёт точка сборки (SUMWOLF-302/306, RAID_META.goal)
 * ЦЕЛИКОМ и готовым («Цель: …»): оверлей собирает его один раз в замыкании —
 * toLowerCase/конкатенация на кадре аллоцировали бы строку каждый draw и рвали
 * аллокационный бюджет кадра (A11); умолчание — прежняя строка raid-1: смоуки
 * и фикстуры без Рейда (без класса) не врут. Блок для keep-out каймы (§2.8) —
 * прямоугольник полосы.
 *
 * tick (SUMWOLF-375) — тик HUD-откликов кадра: в переходе смерти — виртуальный
 * «тик снапшота + возраст» (hudTickOf, overlay.ts), без перехода — тик
 * снапшота; не задан — берётся snap.tick (прежний вид вызова, смоуки).
 */
export function drawTargetLine(
  frame: FrameBuffer,
  ft: FrameText,
  snap: Snapshot,
  evacTick: number | undefined,
  blocks: HudBlockSink,
  goalLine: string = 'Цель: уничтожить Кукловода',
  tick?: number,
): void {
  const evacuate = snap.stage === 'evacuate';
  const text = evacuate ? 'Цель: Точка эвакуации' : goalLine;
  const width = ft.measure(text);
  const x = VIEW_3D.x + Math.floor((VIEW_3D.width - width) / 2);
  const y = VIEW_3D.y + 4;
  fillRect(frame, P.G1, x - 3, y - 1, width + 6, 10);
  blocks.add(x - 3, y - 1, width + 6, 10);
  let color: Rgb = P.G7;
  if (evacuate) {
    color = P.SIGNAL;
    if (evacTick !== undefined) {
      const age = (tick ?? snap.tick) - evacTick;
      if (Math.floor(age / 15) % 2 === 1) color = P.G1; // фон полосы: «мигает два раза»
    }
  }
  ft.draw(frame, text, x, y, hudOpts(color));
}

/**
 * Полоса босса: под целью, когда он насторожен (§4.9.6) — босс-виды BOSS_KINDS
 * (SUMWOLF-341): `puppeteer` raid-1, `preacher` R1 (SUMWOLF-302), `collector`
 * R3 и `skarlo-king` R4. Вид босса — предикат isBossKind (контракт types.ts,
 * один источник: прежде потребитель держал свою копию «puppeteer || preacher»,
 * с третьим и четвёртым боссом копии разошлись бы). Подпись — BOSS_LABEL по
 * виду (GLOSSARY, SUMWOLF-310); строки — литералы, конкатенации на кадре нет
 * (аллокационный бюджет, A11). Блок для keep-out каймы (§2.8) — подпись вместе
 * с полосой, одним прямоугольником: у подписи нет подложки, и точки каймы
 * между её глифами — тот же мигающий текст, что и затёртые первые буквы
 * плашек. Подпись шире полосы («Долгожитель-коллекционер» > 96 px) — правый
 * край блока считается по max(подпись, полоса), левый остаётся от полосы.
 * Имя функции — прежнее: каркас полосы у боссов общий (SUMWOLF-302).
 */
export function drawPuppeteerBar(frame: FrameBuffer, ft: FrameText, snap: Snapshot, blocks: HudBlockSink): void {
  let bossHp = -1;
  let bossMaxHp = -1;
  let bossLabel = '';
  const entities = snap.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
    if (
      isBossKind(e.kind) && !e.dead && e.alerted === true &&
      e.hp !== undefined && e.maxHp !== undefined && e.maxHp > 0
    ) {
      bossHp = e.hp;
      bossMaxHp = e.maxHp;
      bossLabel = BOSS_LABEL[e.kind] ?? e.kind; // ?? — как у SCHEME_NAME: вид вне словаря виден, не врёт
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
  const labelWidth = ft.draw(frame, bossLabel, x, labelY, hudOpts(P.G5));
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
    if (row.parts !== undefined) {
      // Части с собственной окраской (§4.12.2): «Игрок» цветом фразы, цифра —
      // токеном места, «погиб»/«кадр ведёт» — своими токенами.
      let partX = penX;
      for (let k = 0; k < row.parts.length; k++) {
        const part = row.parts[k]!;
        partX += ft.draw(frame, part.text, partX, y, hudOpts(part.color));
      }
    } else {
      ft.draw(frame, row.text, penX, y, hudOpts(row.color));
    }
  }
}

/**
 * Текст, цвет и глиф плашки по событию (слова — дело ui, §4.9.6). coop —
 * кооп (Отряд из двух и больше): персональные события называют «Игрок N»
 * (§4.12.2); в сингле приставки нет — прежние тексты без изменений.
 * Персональное — событие с playerId (подбор, инъектор, Схема, Отказ,
 * секрет, запертая дверь); боевые события плашек не дают.
 */
export function messageOf(e: SimEvent, coop = false): MsgRow | null {
  switch (e.kind) {
    case 'medkitPicked':
      return coop
        ? playerRow(e.playerId, ` подобрал аптечку +${e.heal}`, P.G7, { icon: 'icon:medkit', iconColor: P.G7 })
        : { text: `Аптечка +${e.heal}`, color: P.G7, icon: 'icon:medkit', iconColor: P.G7 };
    case 'passPicked': {
      // РОД ключа — данные Рейда (`passKind`, SUMWOLF-360): Пропуск МИСП и
      // Ключ-трофей — один слот с разными словами (GLOSSARY «Пропуск МИСП»
      // Avoid: «трофей» о пропуске в объекте Инициативы нельзя, и наоборот).
      // Род по имени не выводится («пропуск МИСП погибшей группы» и «знак
      // корабля» — обе строки попали бы в одну формулу), поэтому ветка по
      // полю, а не по содержимому name.
      //
      // Пропуск МИСП — цвет misp2, как у raid-1 (GLOSSARY «Пропуск МИСП»:
      // «у «Пропуск МИСП» в raid-1 — токен misp2»): синий — знак МИСП, на
      // трофеях рейдеров его нет (§2.8) — ветка трофея ниже остаётся g7.
      // С именем (R9 ярус 1) — art v1.5.22 (§4.9.6): данные называют род
      // сами, родовой префикс дублировал бы их («Пропуск МИСП «пропуск МИСП
      // погибшей группы»») — соло печатает имя из данных с прописной, без
      // «ёлочек» и без префикса: «Пропуск МИСП погибшей группы» — 28 зн ≤ 50
      // канала; кооп — род опущен (§4.9.6, плашка Отряда), имя в «ёлочках»
      // как в данных — 47 зн (пин H13b). Префикс «Ключ-трофей «{name}»»
      // ветки трофея не тронут: имена трофеев рода в себе не несут.
      //
      // Без имени — прежняя плашка бит в бит (raid-1, R1): «Пропуск МИСП» /
      // «Игрок N подобрал пропуск МИСП» (контракт types.ts passPicked: поля
      // нет — прежний текст). Ярус ключа — иконкой: icon:pass цветом яруса,
      // то же правило, что у icon:lock (§2.8); отдельного глифа ключа в
      // закрытом наборе нет (§4.11) — предметный глиф слота «Пропуска».
      const misp = e.passKind === 'misp';
      return e.name === undefined
        ? coop
          ? playerRow(e.playerId, ' подобрал пропуск МИСП', P.MISP2, { icon: 'icon:pass', iconColor: P.MISP2 })
          : { text: 'Пропуск МИСП', color: P.MISP2, icon: 'icon:pass', iconColor: P.MISP2 }
        : coop
          ? playerRow(e.playerId, ` подобрал «${e.name}»`, misp ? P.MISP2 : P.G7, {
              icon: 'icon:pass',
              iconColor: TIER_COLOR[e.tier] ?? P.MISP2,
            })
          : misp
            ? {
                text: e.name.charAt(0).toUpperCase() + e.name.slice(1),
                color: P.MISP2,
                icon: 'icon:pass',
                iconColor: TIER_COLOR[e.tier] ?? P.MISP2,
              }
            : {
                text: `Ключ-трофей «${e.name}»`,
                color: P.G7,
                icon: 'icon:pass',
                iconColor: TIER_COLOR[e.tier] ?? P.MISP2,
              };
    }
    case 'secretFound':
      return coop
        ? playerRow(e.playerId, ` нашёл Секрет ${e.found}/${e.total}`, P.AMBER_HI, { marker: true })
        : { text: `Секрет ${e.found}/${e.total}`, color: P.AMBER_HI, marker: true };
    case 'doorLocked': {
      // Имя ключа — в плашке (GLOSSARY Avoid: «в плашке — имя предмета из
      // данных Рейда»; контракт 341). Формула «нужен {name}» рассогласована
      // по роду — имена R4 женского рода: «нужен корона претендента»,
      // «нужен шифр-таблица дозора». Родо-нейтральная формула ревью 346 —
      // «ключ: {name}»: coop «: заперто — ключ: {name}», соло «Заперто —
      // ключ: {name}»; длиннейший coop-текст «Игрок 2: заперто — ключ:
      // трофейный знак дозорного» — 49 знаков = 294 px, плашка от
      // VIEW_3D.x + 4 умещается в вид (пин H13b). Цвет текста — pelena4
      // (§4.9.6), замок — ярусу замка (§2.8).
      //
      // Именная форма держится, пока строка влезает в канал 50 знаков
      // (lockedNamedFits): R9 ярус 1 — «пропуск МИСП погибшей группы»
      // (28 зн) даёт coop-строку 53 зн = 336 px > 320 — coop печатает форму
      // без имени, соло (44 зн) печатает имя (пин H13b).
      //
      // Форма БЕЗ имени — род по passKind (art v1.5.22 §4.9.6): безымянному
      // замку плашка называет род предмета целиком — «нужен ключ-трофей»
      // (trophy; соло 27 зн / coop 36 зн) или «нужен пропуск МИСП» (misp и
      // род не задан; 28 / 37 зн) — обе с запасом в канале (162/168 px
      // текста, блок 176/182 px соло, 230/236 px coop: иконка 8 + шаг 2 +
      // поля 4 — drawMessages выше). ИЗВЕСТНОЕ
      // ОТКЛОНЕНИЕ: безымянный замок raid-1/R1 (род в данных не задан)
      // прежде печатал «нужен пропуск» — с v1.5.22 «нужен пропуск МИСП»,
      // бит-в-бит прежнего текста больше нет.
      const lockColor = TIER_COLOR[e.tier] ?? P.MISP2;
      const kindWord = e.passKind === 'trophy' ? 'ключ-трофей' : 'пропуск МИСП';
      return e.name === undefined || !lockedNamedFits(coop, e.name)
        ? coop
          ? playerRow(e.playerId, `: заперто — нужен ${kindWord}`, P.PELENA4, {
              icon: 'icon:lock',
              iconColor: lockColor,
            })
          : {
              text: `Заперто — нужен ${kindWord}`,
              color: P.PELENA4,
              icon: 'icon:lock',
              iconColor: lockColor,
            }
        : coop
          ? playerRow(e.playerId, `: заперто — ключ: ${e.name}`, P.PELENA4, {
              icon: 'icon:lock',
              iconColor: lockColor,
            })
          : {
              text: `Заперто — ключ: ${e.name}`,
              color: P.PELENA4,
              icon: 'icon:lock',
              iconColor: lockColor,
            };
    }
    case 'schemeSwitched':
      return coop
        ? playerRow(e.playerId, ` пересобрал Схему: ${SCHEME_NAME[e.schemeId] ?? e.schemeId}`, P.PLASMA2, { marker: true })
        : { text: `Схема: ${SCHEME_NAME[e.schemeId] ?? e.schemeId}`, color: P.PLASMA2, marker: true };
    case 'perseusFailed':
      // Отказ — состояние, а не событие (§4.9.4 v1.5.5): плашка называет
      // слово «Отказ» и что происходит — «остывает»; оружие вернётся само.
      // Надписи на оружии и в окне катушки нет — текст живёт здесь и в
      // подписи ресурса («Остывает», resource.ts).
      return coop
        ? playerRow(e.playerId, ': Отказ — остывает', P.PELENA4, { marker: true })
        : { text: 'Отказ — остывает', color: P.PELENA4, marker: true };
    case 'bossKilled':
      // Канон-инвариант: куклы не освобождаются — истребление логова тоже
      // убивает Кукловода, и игрок обязан знать, каким путём (контракт события).
      return e.cause === 'allPuppetsDead'
        ? { text: 'Куклы уничтожены — Кукловод погиб', color: P.SIGNAL, marker: true }
        : null; // 'damage' — без плашки: смену цели показывает строка «Цель» (§5.4)
    case 'injectorUsed':
      return coop
        ? playerRow(e.playerId, ` ввёл инъектор +${e.heal}`, P.G7, { marker: true })
        : { text: `Инъектор +${e.heal}`, color: P.G7, marker: true };
    default:
      return null; // боевые события — вспышки и звук, не плашки (ADR-0004 п. 19)
  }
}

/**
 * Персональная плашка «Игрок N …» (§4.12.2): «Игрок» — цветом остальной
 * фразы, цифра N — токеном места (§2.10); цвет места не подменяет фразу —
 * даже в опасной плашке слово остаётся своим токеном.
 */
export function playerRow(
  playerId: number,
  rest: string,
  color: Rgb,
  extra: { icon?: string; iconColor?: Rgb; marker?: boolean } = {},
): MsgRow {
  const seat = seatOf(playerId);
  const text = `Игрок ${seat + 1}${rest}`;
  return {
    text,
    color,
    icon: extra.icon,
    iconColor: extra.iconColor,
    marker: extra.marker,
    parts: [
      { text: 'Игрок ', color },
      { text: String(seat + 1), color: SEAT_ACCENTS[seat]! },
      { text: rest, color },
    ],
  };
}

/**
 * Атомарная плашка смены Ведущего, P3 240 тиков (§4.12.2): «Игрок N погиб —
 * кадр ведёт Игрок M». «погиб» — pelena4, «кадр ведёт» — g8, оба номера —
 * своими токенами мест. Одна строка, не две плашки; если Ведущий не меняется,
 * хвост «кадр ведёт…» запрещён — вызов только на смене.
 */
export function leadChangeRow(deadSeat: number, leadSeat: number): MsgRow {
  const dead = seatOf(deadSeat);
  const lead = seatOf(leadSeat);
  const text = `Игрок ${dead + 1} погиб — кадр ведёт Игрок ${lead + 1}`;
  return {
    text,
    color: P.G8,
    marker: true,
    parts: [
      { text: 'Игрок ', color: P.PELENA4 },
      { text: String(dead + 1), color: SEAT_ACCENTS[dead]! },
      { text: ' погиб — ', color: P.PELENA4 },
      { text: 'кадр ведёт ', color: P.G8 },
      { text: 'Игрок ', color: P.G8 },
      { text: String(lead + 1), color: SEAT_ACCENTS[lead]! },
    ],
  };
}

/** Номер места события 0..4 (PlayerId); чужой номер — место 0 (ошибка данных не падает). */
function seatOf(playerId: number): PlayerId {
  return playerId >= 0 && playerId < SEAT_ACCENTS.length ? (playerId as PlayerId) : 0;
}

// ── Плашки сети (SUMWOLF-246, §4.12.2) ──────────────────────────────────────
/* Состояние собственного соединения приставки «Игрок N» не получает — это не
   персональное событие. Маркер — ▪ из закрытого набора; новых глифов, второй
   ленты и DOM-оверлея нет (§4.12.2). Записи со сроком «состояние + 96» ставит
   оверлей один раз на вход в состояние (netLink/netReplay): повторные
   уведомления того же эпизода их не дублируют и не продлевают. */

/** Хвост срока записей «состояние reconnecting/replaying»: 96 тиков (--t-msg). */
export const NET_STATE_TAIL_TICKS = MSG_TICKS;

/** «Соединение потеряно — переподключение…» — amber, P2, всё состояние + 96. */
export function netLinkRow(): MsgRow {
  return { text: 'Соединение потеряно — переподключение…', color: P.AMBER, marker: true };
}

/** «Реплей — догоняем Рейд» — amber, P2, всё состояние + 96. */
export function netReplayRow(): MsgRow {
  return { text: 'Реплей — догоняем Рейд', color: P.AMBER, marker: true };
}

/**
 * «Расхождение — Рейд пересобран» — P2 180 тиков (3 с): «Расхождение» pelena4,
 * остальное g7. Ставится после успешного driver.reset, не в момент диагностики.
 */
export function netDesyncRow(): MsgRow {
  return {
    text: 'Расхождение — Рейд пересобран',
    color: P.G7,
    marker: true,
    parts: [
      { text: 'Расхождение', color: P.PELENA4 },
      { text: ' — Рейд пересобран', color: P.G7 },
    ],
  };
}

/** «Отказ хоста» — P1 96 тиков (--t-msg): запрос паузы не погашен, пришёл resume. */
export function netDenyRow(): MsgRow {
  return { text: 'Отказ хоста', color: P.G7, marker: true };
}

/**
 * «Игрок N просит паузу» — P2 180 тиков (3 с), amber, N — токеном места.
 * Нота на панели паузы (§4.10) — та же фраза: плашка канала ноту не заменяет
 * и поверх панели не дублируется.
 */
export function pauseRequestRow(playerId: PlayerId): MsgRow {
  return playerRow(playerId, ' просит паузу', P.AMBER, { marker: true });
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
 * Полоса направления урона, реально написанная в кадре (SUMWOLF-76) —
 * изменяемая запись-пул: оверлей держит одну и передаёт в drawDamageDirection,
 * который её перезаписывает. «Активна» — индикатор в этом кадре рисовался;
 * разность «полоса минус блоки HUD» (видимая часть, §4.9.6/§5.3) оверлей
 * считает В КОНЦЕ draw — блоки добавляются позже индикатора.
 */
export interface DamageBand {
  active: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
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
 *
 * band (SUMWOLF-76, PelenaKeepOutSource renderer.ts) — куда записать
 * прямоугольник ТОГО, что нарисовано в этом кадре: тот же прямоугольник, что
 * индикатор реально написал, — «полосу брать от того же прямоугольника, что
 * индикатор написал». Не задан — запись не ведётся (вызовы вне оверлея).
 *
 * tick (SUMWOLF-375) — тик HUD-откликов кадра: в переходе смерти — виртуальный
 * «тик снапшота + возраст» (hudTickOf, overlay.ts; тот же класс, что у
 * scanCombatAges движка), иначе отклик стоял бы на замороженном тике исхода.
 * Не задан — snap.tick (прежний вид вызова, смоуки), вид бит в бит.
 */
export function drawDamageDirection(
  frame: FrameBuffer,
  events: readonly SimEvent[],
  snap: Snapshot,
  primeSeq: number,
  band?: DamageBand,
  tick?: number,
): void {
  if (band !== undefined) band.active = false; // в этом кадре пока не рисовался
  const lead = leadOf(snap);
  let side: 'front' | 'right' | 'back' | 'left' | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (side !== undefined) break;
    if (e.kind !== 'playerHit' || e.seq <= primeSeq) continue;
    if ((tick ?? snap.tick) - e.tick >= DAMAGE_TICKS) continue;
    if (e.playerId !== lead.id) continue; // удар по союзнику — не под этой камерой
    side = hitSide(lead, e.fromX, e.fromY);
  }
  if (side === undefined) return;
  const x0 = VIEW_3D.x;
  const y0 = VIEW_3D.y;
  const buf = frame.pixels;
  const frameW = frame.width;
  if (side === 'front' || side === 'back') {
    const bandAt = side === 'front' ? y0 : y0 + VIEW_3D.height - DAMAGE_EDGE;
    for (let y = bandAt; y < bandAt + DAMAGE_EDGE; y++) {
      buf.set(DITHER_ROWS[y & 3]!, y * frameW + x0);
    }
    if (band !== undefined) {
      band.active = true;
      band.x = x0;
      band.y = bandAt;
      band.width = VIEW_3D.width;
      band.height = DAMAGE_EDGE;
    }
    return;
  }
  const strip = side === 'left' ? DITHER_LEFT : DITHER_RIGHT;
  const bandAt = side === 'left' ? x0 : x0 + VIEW_3D.width - DAMAGE_EDGE;
  for (let y = y0; y < y0 + VIEW_3D.height; y++) {
    const pattern = strip[y & 3]!;
    const base = y * frameW + bandAt;
    for (let k = 0; k < DAMAGE_EDGE; k++) buf[base + k] = pattern[k]!;
  }
  if (band !== undefined) {
    band.active = true;
    band.x = bandAt;
    band.y = y0;
    band.width = DAMAGE_EDGE;
    band.height = VIEW_3D.height;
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
