/**
 * Оружие от первого лица (SUMWOLF-66; DESIGN.md §4.9.5, §4.9.4): ствол в руках
 * оперативника — кадр поверх 3D-вида, в правом нижнем углу (ствол идёт к центру
 * кадра, приклад у края). Это НЕ спрайт мира: в z-буфер рейкастера не входит и
 * по дистанции не затемняется — отдельный этап кадра движка.
 *
 * Разделение труда (ADR-0004 п. 1, п. 3). Кадры — позы одной геометрической
 * модели — рисует src/assets/weapon-view.ts (visuals): атлас по id ствола
 * (`PlayerSnapshot.weaponId` — ключ WEAPONS либо 'perseus', ADR-0004 п. 17), у
 * кадра — текстура холста, дуло и, у «Персея», слои состояния (окно катушки,
 * вентиляция тепла). Движок получает атлас через точку сборки — структурно, без
 * импорта src/assets, — и решает только, КАКОЙ кадр показать, с каким сдвигом и
 * куда его положить. Токенов движок не знает; числа показа (отдача, взмах,
 * покачивание, вентиляция) ему передаёт сборщик из контракта src/assets и
 * DESIGN.md (WeaponViewStyle).
 *
 * ЧТО ПОКАЗЫВАЕТСЯ — по снапшоту и окну журнала, в порядке приоритета:
 *  1. СМЕНА СТВОЛА — PlayerSnapshot.weaponSwitchProgress (0..1, выдаётся только
 *     пока ствол в руках не готов, ADR-0004 п. 21): кадр lower — оружие опущено
 *     и наклонено. Ход < 0,5 — опускается ПРЕЖНИЙ ствол (тот, что был в кадре на
 *     прошлом кадре), ≥ 0,5 — поднимается новый: weaponId с момента смены уже
 *     новый, и по одному снапшоту прежний не узнать. Поля нет — ствол поднят;
 *  2. «ПЕРСЕЙ ОПУЩЕН» (§4.9.4) — тот же кадр lower: Отказ (perseusJammed) либо
 *     пересборка Схемы (schemeProgress). Флаги говорят о «Персее», а не о стволе
 *     в руках: опущен он, только когда weaponId — «Персей»;
 *  3. АТАКА — по возрасту свежего playerShot СТВОЛА В РУКАХ (ADR-0004 п. 19:
 *     взмах клинка — то же событие). Выстрел прежнего ствола (до смены) нового
 *     оружия не касается. Опущенное оружие не атакует: пункты 1–2 сильнее.
 *     - ПОРОХ И «ПЕРСЕЙ»: отдача — две ступени за recoilTicks тиков (§4.9.5:
 *       80 мс, двумя ступенями): возраст 0..recoilStep − 1 — кадр fire, дальше
 *       до recoilTicks − 1 — он же со сдвигом −round(kick / 2): дуло возвращается
 *       на полпути к покою, затем — idle;
 *     - КЛИНКИ: кадра fire нет — их атака это взмах. Раскладка — таблица swing
 *       стиля («кадр и возраст, с которого он сменяется»), у контракта src/assets:
 *       swing2 (удар, возраст 0–5), swing3 (возврат, 6–15), затем idle. Замах
 *       (swing1) не показывается: намерения ударить в снапшоте нет — событие
 *       приходит уже с ударом;
 *  4. ПОКОЙ — idle; в движении — с покачиванием (ниже) и кадром idle2 на
 *     вершине каждого шага (контракт src/assets: смена idle ↔ idle2 приурочена
 *     к экстремумам покачивания).
 *
 * ПОКАЧИВАНИЕ ПРИ ХОДЬБЕ (§4.9.5: ≤ 3 px по вертикали, ≤ 2 px по горизонтали;
 * пределы задаёт сборщик). Поля «движется» в снапшоте нет — движение выводится
 * из позиции (ADR-0004 п. 21): рендер помнит прошлые x, y и тик оперативника.
 * Это презентационное состояние, игрового в нём нет (ADR-0001). Фаза — от
 * пройденного пути, а не от времени: темп шага следует за скоростью.
 *  - первый кадр с изменившейся позицией — ещё не шаг, а только его ожидание:
 *    покачивание начинается со второго такого кадра подряд, поэтому одиночный
 *    скачок позиции (новый Рейд, смена сцены в смоуке) оружия не качает;
 *  - остановился (позиция не изменилась, упёрся в стену) — оружие встаёт на
 *    место в тот же кадр: моушн ступенчатый, без затуханий (§5);
 *  - тот же тик снапшота (пауза, повторный кадр) — состояние заморожено;
 *    тик пошёл назад — новый Рейд, путь забывается.
 *
 * «ПЕРСЕЙ» (§4.9.4): окно катушки — покой → готовность → выстрел (plasma1 →
 * plasma2 → plasma3). Готовность — ствол поднят и не заблокирован (не Отказ, не
 * пересборка, не перезарядка): кулдаун показа не имеет (ADR-0004 п. 21). Выстрел —
 * возраст playerShot в пределах отдачи, и он сильнее перезарядки: опустошивший
 * обойму выстрел начинает перезарядку тем же тиком (О-19b), а ядро окна живёт
 * ровно столько, сколько отдача и вспышка у дула, — иначе гасло бы на каждом
 * последнем выстреле обоймы (SUMWOLF-196). Покой — опущенное оружие (сильнее
 * выстрела: опущенное не атакует) и перезарядка (reloadProgress) вне окна отдачи.
 * Вентиляция тепла — по Перегреву Оператора (resource / resourceMax): холодная
 * ниже ventWarmAt, греется от ventWarmAt, риск Отказа — от ventHotAt.
 *
 * REDUCED MOTION (DESIGN.md §5.5 — правило боя: меняется только включение и
 * выключение, самый яркий токен не мигает темпом огня): взмах стоит кадром удара
 * весь срок (один кадр вместо двух), окно катушки не вспыхивает ядром plasma3 —
 * остаётся в готовности. Отдача и покачивание — движение оружия в руке, а не
 * вспышка: остаются.
 *
 * ДУЛО И ВСПЫШКА ВЫСТРЕЛА (§2.8, §4.9.5). Кадр называет дуло — тексел холста;
 * движок переводит его в px кадра (flashAnchor): туда сборщик ставит вспышку
 * выстрела (muzzle-flash.ts). Кадр без дула (оружие опущено, клинок) — дуло
 * кадра покоя СТРЕЛЯВШЕГО ствола: выстрел, после которого оружие сразу опустили
 * (Отказ на этом выстреле, смена), вспыхивает там, где стрелял. Нет и его —
 * false: сборщик ставит вспышку на запасную точку.
 *
 * ПОРЯДОК КАДРА (§2.8 «Слои в 3D-виде»): 3D-вид → оружие от первого лица →
 * оверлей HUD → каймы попадания по оперативнику → вспышка выстрела → Деградация.
 * Оружие — не блок HUD: каймы и Деградация ложатся и на него («как Деградация»,
 * §2.8), а HUD (прицел, подсказка над баром) читается поверх него.
 *
 * Без аллокаций в цикле (SUMWOLF-28): кадр и слои — готовые текстуры, на кадр
 * остаются выборка по атласу и записи в буфер; тексел читается как int32 (| 0) —
 * Smi, без бокса на границе цикла. Состояние между кадрами — числа и ссылка на
 * строку id показанного ствола (строка уже есть в снапшоте).
 */
import type { PlayerSnapshot } from '../../sim/types';
import { checkWithinEventWindow } from './combat-events';
import type { FrameBuffer, Viewport } from './frame';
import { checkFrameSize, checkRect } from './rect';
import type { Texture } from './texture';

/** Имя этапа в сообщениях об ошибках опций. */
const EFFECT = 'Оружие от первого лица';

// ────────────────────────────────────────────────────────── контракт атласа
/**
 * Имена кадров view-модели. Какие есть у оружия — его запись в src/assets
 * (порох и «Персей»: idle, idle2, fire, lower; клинки: idle, idle2, lower,
 * swing1–swing3). Движок запрашивает только те, что оружию заведомо есть.
 */
export type WeaponViewFrameName = 'idle' | 'idle2' | 'fire' | 'lower' | 'swing1' | 'swing2' | 'swing3';

/** Состояние окна катушки «Персея» (§4.9.4): покой → готовность → выстрел. */
export type WeaponCoilState = 'rest' | 'ready' | 'fire';
/** Вентиляция тепла «Персея» (§4.9.4): холодная, греется, риск Отказа. */
export type WeaponVentState = 'cold' | 'warm' | 'hot';

/** Слой состояния: текстура-вырезка и её место в холсте кадра, текселы. */
export interface WeaponViewLayerSource {
  readonly texture: Texture;
  readonly x: number;
  readonly y: number;
}

/**
 * Кадр view-модели — то, что движок читает у кадра атласа. Структурно совместим
 * с WeaponViewFrame из src/assets/weapon-view.ts: тот модуль движок не импортирует.
 */
export interface WeaponViewFrameSource {
  /** Текстура холста оружия; 0 — прозрачный тексел. */
  readonly texture: Texture;
  /**
   * Дуло — центр среза ствола, текселы холста: туда встаёт вспышка выстрела.
   * null — дула в кадре нет (оружие опущено, клинок, заглушка-ошибка).
   */
  readonly muzzle: Readonly<{ x: number; y: number }> | null;
  /** Только «Персей»: окно катушки по состояниям; null — состояние уже в кадре. */
  readonly coil?: Readonly<Record<WeaponCoilState, WeaponViewLayerSource | null>>;
  /** Только «Персей»: вентиляция тепла по состояниям; null — уже в кадре. */
  readonly vents?: Readonly<Record<WeaponVentState, WeaponViewLayerSource | null>>;
}

/** View-модель одного оружия: холст один, кадры — позы. */
export interface WeaponViewSource {
  /** Тот же id, что PlayerSnapshot.weaponId. */
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** Кадры, которые есть у оружия; имя вне списка — ошибка в коде атласа. */
  readonly names: readonly WeaponViewFrameName[];
  /** Отдача: насколько точка вращения (кисть) в кадре fire ушла от idle, текселы [вправо, вниз]. */
  readonly kick: Readonly<{ x: number; y: number }>;
  frame(name: WeaponViewFrameName): WeaponViewFrameSource;
  /** Слой состояния поверх кадра; null — не рисовать. */
  layer(
    frame: WeaponViewFrameSource,
    kind: 'coil' | 'vents',
    state: WeaponCoilState | WeaponVentState,
  ): WeaponViewLayerSource | null;
}

/**
 * Атлас view-моделей: собирается один раз в src/assets, движку передаёт точка
 * сборки. Обращение на кадр — выборка по id, без аллокаций. null — оружия с
 * таким id нет: пустой weaponId ('' — «не задано») рисовать нечего.
 */
export interface WeaponViewAtlasSource {
  weapon(id: string): WeaponViewSource | null;
}

// ──────────────────────────────────────────────────────────────────── стиль
/**
 * Числа показа — из контракта src/assets/weapon-view.ts и DESIGN.md; движок их
 * не придумывает (ADR-0004 п. 1). Сборщик замораживает запись.
 */
export interface WeaponViewStyle {
  /**
   * Отдача, тиков жизни (контракт src/assets: RECOIL_TICKS — 80 мс ≈ 5 тиков).
   * Читается из окна журнала, поэтому обязана быть меньше окна.
   */
  readonly recoilTicks: number;
  /** Возраст второй ступени отдачи, тиков (RECOIL_STEP): с него кадр fire идёт со сдвигом −round(kick / 2). */
  readonly recoilStep: number;
  /**
   * Взмах клинка: «кадр, возраст, с которого он сменяется» по возрасту playerShot
   * (контракт src/assets: MELEE_TIMING — swing2 до 6, swing3 до 16, затем idle).
   * Пусто — у клинков взмаха нет, только покой.
   */
  readonly swing: readonly (readonly [WeaponViewFrameName, number])[];
  /** Покачивание при ходьбе: предел сдвига по горизонтали, px (§4.9.5 — 2). */
  readonly bobMaxX: number;
  /** Покачивание при ходьбе: предел сдвига по вертикали, px (§4.9.5 — 3). */
  readonly bobMaxY: number;
  /** Вентиляция тепла «Персея»: доля Перегрева, с которой решётка греется (§4.9.4 — 0,5). */
  readonly ventWarmAt: number;
  /** Вентиляция тепла «Персея»: доля Перегрева, с которой решётка показывает риск Отказа (§4.9.4 — 0,8). */
  readonly ventHotAt: number;
}

export interface WeaponViewOptions {
  /** Размер кадра, px. */
  readonly width: number;
  readonly height: number;
  /**
   * 3D-вид — окно кадра (ADR-0005): оружие встаёт в его правый нижний угол и
   * не пишется вне его — статусбар неприкосновенен (§5.3).
   */
  readonly viewport: Viewport;
  /**
   * Id «Персея» в PlayerSnapshot.weaponId (ADR-0004 п. 17: 'perseus'). Ему
   * принадлежат Отказ, пересборка Схемы и Перегрев — литерал движку не известен.
   */
  readonly perseusId: string;
  /** Атлас view-моделей. Не задан — оружия в кадре нет (кадр как без этого этапа). */
  readonly atlas?: WeaponViewAtlasSource;
  readonly style: WeaponViewStyle;
}

// ────────────────────────────────────────────────────────────────── константы
/**
 * Цикл покачивания — пройденный путь, клеток: два шага. Вертикаль качается
 * вдвое чаще горизонтали (два шага — один уклон влево-вправо).
 */
const BOB_CYCLE_CELLS = 3;
/** Ступеней фазы в цикле: при скорости 3 клетки/с ступень — 2,5 тика (≈ 40 мс). */
const BOB_STEPS = 24;

/** Порог «позиция изменилась», клеток в квадрате: 10⁻⁶ клетки — не шаг. */
const MOVE_EPSILON_SQ = 1e-12;

/** Тика снапшота ещё не было: меньше любого тика. */
const NO_TICK = -0x80000000;

/** Ход смены, с которого в кадре новый ствол (контракт src/assets). */
const SWITCH_HALF = 0.5;

/**
 * Таблицы покачивания по ступеням фазы: [горизонталь, вертикаль], целые px.
 * Вертикаль — два периода за цикл (провал на каждый шаг), горизонталь — один.
 * Округление даёт ступени без сглаживания (§5).
 */
function bobTables(maxX: number, maxY: number): readonly [Int8Array, Int8Array] {
  const x = new Int8Array(BOB_STEPS);
  const y = new Int8Array(BOB_STEPS);
  for (let step = 0; step < BOB_STEPS; step++) {
    const phase = (step / BOB_STEPS) * 2 * Math.PI;
    x[step] = Math.round(maxX * Math.sin(phase));
    y[step] = Math.round((maxY * (1 - Math.cos(2 * phase))) / 2);
  }
  return [x, y];
}

/** Проверенный стиль: числа, которым горячий цикл верит без повторных проверок. */
interface ResolvedStyle {
  readonly recoilTicks: number;
  readonly recoilStep: number;
  /** Кадры взмаха по порядку; i-й показан с возрастов swingFrom[i] до swingUntil[i] − 1. */
  readonly swingFrames: readonly WeaponViewFrameName[];
  readonly swingFrom: readonly number[];
  /** Весь срок взмаха, тиков: с этого возраста — покой. */
  readonly swingTicks: number;
}

function resolveStyle(style: WeaponViewStyle): ResolvedStyle {
  const { recoilTicks, recoilStep } = style;
  if (!(Number.isInteger(recoilTicks) && recoilTicks >= 1)) {
    throw new Error(`${EFFECT}: отдача — целое число тиков, не меньше 1, получено ${recoilTicks}`);
  }
  if (!(Number.isInteger(recoilStep) && recoilStep >= 1)) {
    throw new Error(`${EFFECT}: вторая ступень отдачи — целое число тиков, не меньше 1, получено ${recoilStep}`);
  }
  if (!(Number.isInteger(style.bobMaxX) && style.bobMaxX >= 0 && Number.isInteger(style.bobMaxY) && style.bobMaxY >= 0)) {
    throw new Error(`${EFFECT}: покачивание — целые px, не меньше 0, получено ${style.bobMaxX} × ${style.bobMaxY}`);
  }
  const { ventWarmAt: warm, ventHotAt: hot } = style;
  if (!(warm >= 0 && warm <= hot && hot <= 1)) {
    throw new Error(`${EFFECT}: вентиляция тепла — доли Перегрева, 0 ≤ греется ≤ риск ≤ 1, получено ${warm} / ${hot}`);
  }
  const swingFrames: WeaponViewFrameName[] = [];
  const swingFrom: number[] = [];
  let from = 0;
  for (const entry of style.swing) {
    const [name, until] = entry!;
    if (!(Number.isInteger(until) && until > from)) {
      throw new Error(
        `${EFFECT}: взмах — «кадр, возраст смены», возраст растёт и целое число тиков, получено ${until} после ${from}`,
      );
    }
    swingFrames.push(name);
    swingFrom.push(from);
    from = until;
  }
  // Отдача и взмах читают окно журнала напрямую: событие покидает окно раньше,
  // чем закончилась бы анимация, — и та оборвалась бы сама (combat-events.ts).
  checkWithinEventWindow(Math.max(recoilTicks, from), `${EFFECT}: анимация атаки`);
  return { recoilTicks, recoilStep, swingFrames, swingFrom, swingTicks: from };
}

// ────────────────────────────────────────────────────────────────── рендер
export class WeaponViewRenderer {
  private readonly width: number;
  private readonly height: number;
  /** Прямоугольник кадра, в котором лежит оружие (ADR-0005): привязка и границы записи. */
  private readonly viewport: Viewport;
  private readonly atlas: WeaponViewAtlasSource | null;
  private readonly perseusId: string;
  private readonly style: ResolvedStyle;
  /** Таблицы покачивания: [горизонталь, вертикаль] по ступени фазы. */
  private readonly bobTableX: Int8Array;
  private readonly bobTableY: Int8Array;
  private readonly bobMaxY: number;
  private readonly ventWarmAt: number;
  private readonly ventHotAt: number;
  /** Reduced motion (DESIGN.md §5.5): взмах одним кадром, окно катушки без ядра выстрела. */
  private reducedMotion = false;

  // — презентационное состояние: производная увиденных снапшотов (ADR-0001) —
  /** Тик и позиция прошлого кадра; NO_TICK — кадра ещё не было. */
  private prevTick = NO_TICK;
  private prevX = 0;
  private prevY = 0;
  /** Пройденный путь с начала движения, клеток, по модулю цикла; 0 — стоит. */
  private travel = 0;
  /** Позиция менялась и в прошлом кадре с новым тиком: движение подтверждено. */
  private stepping = false;
  /** Сдвиг покачивания текущего кадра, px: [вправо, вниз]. */
  private offsetX = 0;
  private offsetY = 0;
  /** Id ствола, чей кадр был в прошлом кадре: его опускает первая половина смены. */
  private shownId = '';

  // — итог последнего draw: что показано и где дуло —
  private lastFrame: WeaponViewFrameName | null = null;
  private lastWeaponId = '';
  /** Точка вспышки выстрела, px кадра: центр тексела дула по x, его нижняя граница по y. */
  private muzzleX = 0;
  private muzzleY = 0;
  private hasMuzzle = false;

  constructor(options: WeaponViewOptions) {
    const { width, height } = options;
    checkFrameSize(width, height, EFFECT);
    checkRect(options.viewport, width, height, `${EFFECT}: вьюпорт`);
    this.width = width;
    this.height = height;
    this.viewport = options.viewport;
    this.atlas = options.atlas ?? null;
    this.perseusId = options.perseusId;
    this.style = resolveStyle(options.style);
    const tables = bobTables(options.style.bobMaxX, options.style.bobMaxY);
    this.bobTableX = tables[0];
    this.bobTableY = tables[1];
    this.bobMaxY = options.style.bobMaxY;
    this.ventWarmAt = options.style.ventWarmAt;
    this.ventHotAt = options.style.ventHotAt;
  }

  /** Reduced motion (DESIGN.md §5.5) — та же настройка, что у боевых эффектов кадра. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Кадр, показанный последним draw; null — оружия в кадре не было. Диагностика и тесты. */
  get frameName(): WeaponViewFrameName | null {
    return this.lastFrame;
  }

  /** Id ствола, показанного последним draw; '' — ничего. Диагностика и тесты. */
  get weaponId(): string {
    return this.lastWeaponId;
  }

  /** Сдвиг покачивания текущего кадра, px: 0 — стоит на месте. Диагностика и тесты. */
  get bobX(): number {
    return this.offsetX;
  }

  get bobY(): number {
    return this.offsetY;
  }

  /** Точка вспышки выстрела после draw / flashAnchor, px кадра. */
  get flashX(): number {
    return this.muzzleX;
  }

  get flashY(): number {
    return this.muzzleY;
  }

  /**
   * Забыть показанное: следующий кадр — как первый. Сборщик зовёт при смене
   * Ведущего (ADR-0007 п. 4, SUMWOLF-153): оружие в кадре — нового Ведущего,
   * и прыжок камеры с чужой позиции не качает его (нет ни подтверждённого
   * шага, ни пути), а первая половина чужой смены ствола не показывает
   * ствол погибшего.
   */
  reset(): void {
    this.prevTick = NO_TICK;
    this.travel = 0;
    this.stepping = false;
    this.offsetX = 0;
    this.offsetY = 0;
    this.shownId = '';
    this.hasMuzzle = false;
  }

  /**
   * Показать оружие от первого лица: кадр по снапшоту и возрасту выстрела.
   *
   * @param frame кадр; меняется только внутри вьюпорта 3D-вида
   * @param player оперативник кадра — Ведущий (players[leadPlayerId],
   *             SUMWOLF-153): ствол в руках, ход смены, «Персей», позиция
   * @param tick номер тика снапшота — время покачивания и признак нового Рейда
   * @param shotAge возраст свежего playerShot СТВОЛА В РУКАХ, тиков (сборщик
   *               сверяет weaponId события с PlayerSnapshot.weaponId);
   *               NO_EVENT_AGE — выстрела этого ствола в окне нет
   */
  draw(frame: FrameBuffer, player: PlayerSnapshot, tick: number, shotAge: number): void {
    if (frame.width !== this.width || frame.height !== this.height) {
      throw new Error(`Кадр ${frame.width}×${frame.height}, оружие от первого лица собрано под ${this.width}×${this.height}`);
    }
    this.trackMotion(player, tick);
    this.hasMuzzle = false;
    this.lastFrame = null;
    this.lastWeaponId = '';
    const atlas = this.atlas;
    if (atlas === null) return;

    const id = player.weaponId;
    let viewId = id;
    let name: WeaponViewFrameName = 'idle';
    let extraX = 0;
    let extraY = 0;
    const style = this.style;
    const progress = player.weaponSwitchProgress;
    // Опущено: смена ствола либо «Персей» под Отказом / на пересборке (пункты 1–2).
    const down = progress !== undefined || this.isPerseusDown(player);
    if (progress !== undefined) {
      // Ход < 0,5 — опускается прежний ствол: тот, что был в кадре на прошлом кадре.
      name = 'lower';
      if (!(progress >= SWITCH_HALF) && this.shownId !== id && atlas.weapon(this.shownId) !== null) viewId = this.shownId;
    } else if (down) {
      name = 'lower';
    } else {
      // Атака ствола в руках (пункт 3).
      const held = atlas.weapon(id);
      if (held !== null && shotAge >= 0) {
        if (held.names.includes('fire')) {
          // Отдача: две ступени — кадр fire, затем он же на полпути к покою.
          if (shotAge < style.recoilTicks) {
            name = 'fire';
            if (shotAge >= style.recoilStep) {
              extraX = -Math.round(held.kick.x / 2);
              extraY = -Math.round(held.kick.y / 2);
            }
          }
        } else {
          // Взмах клинка — по таблице; при reduced motion один кадр удара весь срок.
          name = swingFrame(style, shotAge, this.reducedMotion, held.names);
        }
      }
    }
    const view = atlas.weapon(viewId);
    if (view === null) {
      // Пустой weaponId — «не задано» (контракт снапшота): рисовать нечего.
      this.shownId = viewId;
      return;
    }
    if (name === 'lower' && !view.names.includes('lower')) name = 'idle';
    if (name === 'idle' && this.travel > 0 && this.offsetY >= this.bobMaxY && view.names.includes('idle2')) {
      // Вершина шага: ствол чуть качнулся — второй кадр покоя (контракт src/assets).
      name = 'idle2';
    }
    // Привязка холста — правый нижний угол 3D-вида (weaponViewAnchor в src/assets:
    // у холстов одна привязка, позы испечены в текстуру), плюс покачивание и отдача.
    const x = this.viewport.x + this.viewport.width - view.width + this.offsetX + extraX;
    const y = this.viewport.y + this.viewport.height - view.height + this.offsetY + extraY;
    const shown = view.frame(name);
    const buf = frame.pixels;
    this.blit(buf, frame.width, x, y, shown.texture, 0, 0);
    if (viewId === this.perseusId) this.drawPerseusLayers(buf, frame.width, view, shown, x, y, player, shotAge, down);
    const muzzle = shown.muzzle;
    if (muzzle !== null) {
      this.muzzleX = x + muzzle.x + 0.5;
      this.muzzleY = y + muzzle.y + 1;
      this.hasMuzzle = true;
    }
    this.shownId = viewId;
    this.lastFrame = name;
    this.lastWeaponId = viewId;
  }

  /**
   * Точка вспышки выстрела для ствола `shotWeaponId` (свежий playerShot): дуло
   * нарисованного кадра; кадр дула не показывает — дуло кадра покоя стрелявшего
   * ствола (оружие опустили сразу после выстрела). Результат — flashX / flashY.
   * Возвращает false — дула нет: сборщик ставит вспышку на запасную точку
   * (низ по центру вида, §4.9.5).
   */
  flashAnchor(shotWeaponId: string): boolean {
    if (this.hasMuzzle) return true;
    const atlas = this.atlas;
    if (atlas === null || shotWeaponId === '') return false;
    const view = atlas.weapon(shotWeaponId);
    if (view === null || !view.names.includes('idle')) return false;
    const muzzle = view.frame('idle').muzzle;
    if (muzzle === null) return false;
    this.muzzleX = this.viewport.x + this.viewport.width - view.width + this.offsetX + muzzle.x + 0.5;
    this.muzzleY = this.viewport.y + this.viewport.height - view.height + this.offsetY + muzzle.y + 1;
    return true;
  }

  /** «Персей» опущен (§4.9.4): Отказ либо пересборка Схемы — только когда он в руках. */
  private isPerseusDown(player: PlayerSnapshot): boolean {
    return player.weaponId === this.perseusId && (player.perseusJammed === true || player.schemeProgress !== undefined);
  }

  /** Слои «Персея» поверх кадра: окно катушки и вентиляция тепла (§4.9.4). */
  private drawPerseusLayers(
    buf: Uint32Array,
    frameWidth: number,
    view: WeaponViewSource,
    shown: WeaponViewFrameSource,
    x: number,
    y: number,
    player: PlayerSnapshot,
    shotAge: number,
    down: boolean,
  ): void {
    if (shown.coil !== undefined) {
      // По старшинству: опущенное оружие (Отказ, пересборка — пункты 1–2 сильнее
      // атаки) — покой; выстрел — возраст отдачи (при reduced motion ядро plasma3
      // не вспыхивает) — сильнее перезарядки: опустошивший обойму выстрел начал
      // перезарядку тем же тиком (О-19b), а вспышка окна живёт всю отдачу, как
      // вспышка у дула (SUMWOLF-196); перезарядка — покой; остальное — готовность.
      let state: WeaponCoilState = 'ready';
      if (down) state = 'rest';
      else if (!this.reducedMotion && shotAge >= 0 && shotAge < this.style.recoilTicks) state = 'fire';
      else if (player.reloadProgress !== undefined) state = 'rest';
      const coil = view.layer(shown, 'coil', state);
      if (coil !== null) this.blit(buf, frameWidth, x, y, coil.texture, coil.x, coil.y);
    }
    if (shown.vents !== undefined) {
      // Перегрев Оператора — ресурс класса: resource / resourceMax.
      const max = player.resourceMax;
      const ratio = max > 0 ? player.resource / max : 0;
      const state: WeaponVentState = ratio >= this.ventHotAt ? 'hot' : ratio >= this.ventWarmAt ? 'warm' : 'cold';
      const vents = view.layer(shown, 'vents', state);
      if (vents !== null) this.blit(buf, frameWidth, x, y, vents.texture, vents.x, vents.y);
    }
  }

  /**
   * Наложить кадр или слой на буфер кадра: прозрачные тексели не пишутся, за
   * пределы 3D-вида — ни пикселя (покачивание и отдача подают оружие вниз).
   * Смещение слоя — внутри его холста; привязка та же, что у кадра.
   */
  private blit(
    buf: Uint32Array,
    frameWidth: number,
    x: number,
    y: number,
    texture: Texture,
    offsetX: number,
    offsetY: number,
  ): void {
    const left = x + offsetX;
    const top = y + offsetY;
    const x0 = Math.max(this.viewport.x, left);
    const y0 = Math.max(this.viewport.y, top);
    const x1 = Math.min(this.viewport.x + this.viewport.width, left + texture.width);
    const y1 = Math.min(this.viewport.y + this.viewport.height, top + texture.height);
    const texels = texture.pixels;
    const texWidth = texture.width;
    for (let ty = y0; ty < y1; ty++) {
      let src = (ty - top) * texWidth + (x0 - left);
      let at = ty * frameWidth + x0;
      for (let tx = x0; tx < x1; tx++, src++, at++) {
        // Тексел как int32 (| 0): Smi, без бокса на границе цикла (SUMWOLF-28);
        // прозрачный (0) остаётся нулём и в кадр не пишется. Индекс всегда в
        // пределах текстуры: x0..x1 и y0..y1 ограничены её холстом.
        const texel = (texels[src] ?? 0) | 0;
        if (texel !== 0) buf[at] = texel;
      }
    }
  }

  /**
   * Покачивание: шаг пути между прошлым и этим снапшотом → фаза цикла → сдвиг.
   * Первый шаг только подтверждает движение (сдвиг нулевой), со второго путь
   * копится. Тот же тик (пауза, повторный кадр) — состояние не меняется; тик
   * назад — новый Рейд, путь забывается. Стоит на месте — сдвиг нулевой.
   */
  private trackMotion(player: PlayerSnapshot, tick: number): void {
    const prevTick = this.prevTick;
    if (tick === prevTick) return;
    let travel = 0;
    const dx = player.x - this.prevX;
    const dy = player.y - this.prevY;
    const stepped = prevTick !== NO_TICK && tick > prevTick && dx * dx + dy * dy > MOVE_EPSILON_SQ;
    if (stepped && this.stepping) travel = (this.travel + Math.sqrt(dx * dx + dy * dy)) % BOB_CYCLE_CELLS;
    this.stepping = stepped;
    this.travel = travel;
    this.prevTick = tick;
    this.prevX = player.x;
    this.prevY = player.y;
    const step = Math.floor(travel * (BOB_STEPS / BOB_CYCLE_CELLS)) % BOB_STEPS;
    this.offsetX = this.bobTableX[step] ?? 0;
    this.offsetY = this.bobTableY[step] ?? 0;
  }
}

/**
 * Кадр взмаха по возрасту playerShot: i-я запись таблицы действует с возраста
 * swingFrom[i]; после последней — покой. reduced motion — первый кадр весь срок.
 * У оружия нет первого кадра таблицы (порох, заглушка) — покой.
 */
function swingFrame(
  style: ResolvedStyle,
  shotAge: number,
  reducedMotion: boolean,
  names: readonly WeaponViewFrameName[],
): WeaponViewFrameName {
  if (shotAge >= style.swingTicks) return 'idle';
  const frames = style.swingFrames;
  const first = frames[0];
  if (first === undefined || !names.includes(first)) return 'idle';
  if (reducedMotion) return first;
  let name: WeaponViewFrameName = first;
  for (let i = 1; i < frames.length; i++) {
    if (shotAge >= (style.swingFrom[i] ?? 0)) name = frames[i]!;
  }
  return name;
}
