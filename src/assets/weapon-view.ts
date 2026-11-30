/**
 * Оружие от первого лица — view-модель: кадры покоя, отдачи, опускания и взмаха
 * по canonical-ключам `wpnview:<id>:<кадр>` (SUMWOLF-66; DESIGN §4.9.4, §4.9.5).
 *
 * Что это. Оружие, которое оперативник держит в руках, — поверх 3D-вида, в правом
 * нижнем углу: ствол идёт к центру кадра, приклад у края. Это НЕ спрайт мира:
 * в таблицу спрайтов и z-буфер рейкастера не входит, по дистанции не затемняется
 * — его рисует оверлей (blitWeaponView ниже). Id в ключе — то же значение, что
 * PlayerSnapshot.weaponId: ключ WEAPONS (stats.ts) либо 'perseus' (ADR-0004 п. 17).
 *
 * Контракт точке сборки / движку (engine-dev рисует, ui или сборщик подаёт):
 *   const views = createWeaponViews();                      // один раз, при сборке
 *   const view = views.weapon(leadOf(snap).weaponId);       // Ведущий — оперативник кадра (ADR-0007 п. 4); null — рисовать нечего
 *   const frame = view.frame(name);                         // WeaponViewFrameName
 *   const { x, y } = weaponViewAnchor(VIEW_3D, view);       // правый нижний угол вида
 *   blitWeaponView(frameBuffer, x + bobX, y + bobY, frame.texture, VIEW_3D);
 *   // «Персей»: слой состояния поверх кадра; null — состояние уже в кадре
 *   const coil = view.layer(frame, 'coil', 'ready');        // vents — так же, 'warm' | 'hot'
 *   if (coil !== null) blitWeaponView(frameBuffer, x + bobX, y + bobY, coil.texture, VIEW_3D, coil);
 *   // дуло: вспышка выстрела привязывается к (x + bobX + frame.muzzle.x, y + bobY + frame.muzzle.y)
 * Незнакомый weaponId — заглушка-ошибка (шахматка pelena4/g8, §2.8): подмены нет
 * (SUMWOLF-25). Имя кадра, которого у оружия нет, — ошибка в коде: исключение.
 *
 * Кадры (FrameName) и чем двигатель их показывает:
 *  - idle — покой; idle2 — второй кадр покачивания (ствол чуть качнулся: малый
 *    поворот вокруг кисти, не сдвиг растра). Покачивание при ходьбе — сдвиг
 *    ≤ 3 px по вертикали и ≤ 2 px по горизонтали поверх этих кадров (§4.9.5). Смену кадров idle ↔ idle2 двигатель
 *    приурочивает к экстремумам покачивания;
 *  - fire — отдача: тот же ствол, поданный назад-вниз на 2–4 px с подъёмом дула
 *    (kick в контракте — насколько ушло дуло). Две ступени за 80 мс (≈ 5 тиков): возраст 0–2
 *    — кадр fire, 3–4 — он же со сдвигом −round(kick / 2), дальше — idle. Ближний
 *    бой не отдаёт: у клинков кадра fire нет — их атака это swing-кадры;
 *  - lower — смена ствола: оружие опущено и наклонено, уходит за нижнюю кромку
 *    вида. Показывается, пока есть PlayerSnapshot.weaponSwitchProgress (0..1):
 *    ход < 0,5 — lower прежнего ствола, ≥ 0,5 — lower нового; поля нет — idle.
 *    Он же — «Персей опущен» (Отказ, пересборка Схемы: perseusJammed, schemeProgress);
 *  - swing1 / swing2 / swing3 — только клинки (кинжал, фазовый меч): замах,
 *    удар через центр кадра со шлейфом-дизером, возврат. По событию playerShot
 *    (взмах клинка — то же событие, ADR-0004 п. 19): возраст 0–5 — swing2 (удар
 *    совпадает со вспышкой попадания на враге), 6–15 — swing3, затем idle;
 *    swing1 — замах, если двигатель показывает предвзмах (см. MELEE_TIMING).
 *
 * Художественные правила (docs/design/DESIGN.md):
 *  - §4.9.5: ручные оружия — не шире 25 % вида (80 px), «Персей» — до 35 %
 *    (§4.9.4, «громадно и неудобно»); перчатки здесь не используются — открытые
 *    кисти skin2 (тень skin1, свет skin3);
 *  - §2.5: оружие от первого лица — вне зон. Пороховые стволы — сталь g2–g6,
 *    ржавчина, дерево earth у прикладов и цевий, метка МИСП misp2 (знак — и только
 *    знак: трафарет на коробке). Янтаря нет: латуня — патроны, янтарь — вспышка
 *    выстрела (движок рисует её поверх); багрового, плазмы и signal нет;
 *  - §4.9.4: «Персей» — сталь g2–g6, окно катушки plasma1 (покой) → plasma2
 *    (готовность) → plasma3 (выстрел); вентиляция тепла g2 → amber → pelena3;
 *  - §2.6: фазовый меч — холодная сталь и свет Сил: ядро g8, тело g7, кромка g6;
 *    не янтарь и не плазма;
 *  - §2.7: светятся только ядра — помеченные тексели, маска Texture.fullbright.
 *    У «Персея» одно ядро — квадрат CORE × CORE в окне катушки (plasma2 в
 *    готовности, plasma3 в выстреле); светится слой, не базовый кадр. Остальное
 *    темнело бы, как всё: view-модель движок по дистанции не затемняет, маска —
 *    на случай гашения кадра (смерть, §5.4): ядро остаётся токеном. Лимиты
 *    держит checkLight — по текселам кадра и слоёв;
 *  - свет тёплый сверху-слева (§2.7): верхние грани светлые, нижние и правые —
 *    тень; кромка силуэта сверху-слева подсвечена на ступень, снизу-справа
 *    уходит в темноту рамки — пиксель-арт без сглаживания.
 *
 * Как построено. Не ASCII-шаблон: кадры — ПОЗЫ одной геометрической модели
 * (src/assets/solid.ts): части — призмы в пространстве модели (u — к дулу, v —
 * вверх, w — вправо, единица — сантиметр), кадр — поворот и сдвиг модели
 * относительно глаза. Поэтому кадры одного ствола совпадают по построению:
 * отдача и опускание — те же детали в другой позе, а не перерисованные. Проекция та же, что у мира (фокус и центр вида — engine, ADR-0005): ствол,
 * направленный вперёд, сходится к прицелу. Детерминировано (ADR-0003): фактура —
 * чистая функция координат поверхности (raster.noise, salt детали), ни Math.random,
 * ни состояния, ни DOM; два прогона дают побайтно одинаковые текстуры.
 */
import { projectionFocal } from '../render/engine/camera';
import type { FrameBuffer, Viewport } from '../render/engine/frame';
import { TRANSPARENT_PIXEL, bayer4, ditherRgb, type Rgb } from '../render/engine/pixel';
import { createTexture, type Texture } from '../render/engine/texture';
import { VIEW_3D } from '../render/renderer';
import { P } from '../render/palette';
import { noise } from './raster';
import { plate, pose as makePose, prism, renderSolid, tube, type Pose, type Section, type SolidItem, type SolidPart, type SolidView, type V3 } from './solid';

// ──────────────────────────────────────────────────────────────────── контракт
/** Имена кадров. Какие есть у оружия — его запись в SPECS; имя вне списка — ошибка в коде. */
export type WeaponViewFrameName = 'idle' | 'idle2' | 'fire' | 'lower' | 'swing1' | 'swing2' | 'swing3';

/** Состояние окна катушки «Персея» (§4.9.4): покой → готовность → выстрел. */
export type CoilState = 'rest' | 'ready' | 'fire';
/** Вентиляция тепла «Персея» (§4.9.4): < 50 %, 50–80 %, ≥ 80 % Перегрева. */
export type VentState = 'cold' | 'warm' | 'hot';

/** Слой состояния: текстура-вырезка и её место в холсте кадра (текселы). */
export interface WeaponViewLayer {
  readonly texture: Texture;
  readonly x: number;
  readonly y: number;
}

/** Кадр view-модели. */
export interface WeaponViewFrame {
  /** Canonical-ключ: `wpnview:<id>:<кадр>`. */
  readonly key: string;
  /** Текстура холста оружия (width × height из WeaponView); 0 — прозрачный тексел. */
  readonly texture: Texture;
  /**
   * Дуло — центр среза ствола, текселы холста: туда движок ставит вспышку выстрела
   * (низ засветки — строка дула, лучи вверх, §2.8). null — дула в кадре нет:
   * оружие опущено, либо это клинок (взмах не вспыхивает).
   */
  readonly muzzle: Readonly<{ x: number; y: number }> | null;
  /** Только «Персей»: окно катушки по состояниям; null — состояние уже в базовом кадре. */
  readonly coil?: Readonly<Record<CoilState, WeaponViewLayer | null>>;
  /** Только «Персей»: вентиляция тепла по состояниям; null — уже в базовом кадре. */
  readonly vents?: Readonly<Record<VentState, WeaponViewLayer | null>>;
}

/** View-модель одного оружия: холст один, кадры — позы. */
export interface WeaponView {
  /** Тот же id, что PlayerSnapshot.weaponId. */
  readonly id: string;
  /** Название канона (отчёты, дампы). */
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** Кадры, которые есть у оружия — в порядке показа. */
  readonly names: readonly WeaponViewFrameName[];
  /**
   * Отдача: насколько точка вращения (кисть) в кадре fire ушла от idle, текселы —
   * [вправо, вниз]. «2–4 px назад-вниз» (§4.9.5); дуло дальше от глаза и по
   * перспективе ходит меньше. Вторая ступень — тот же кадр со сдвигом −round(kick / 2).
   */
  readonly kick: Readonly<{ x: number; y: number }>;
  frame(name: WeaponViewFrameName): WeaponViewFrame;
  /** Слой поверх кадра: null — не рисовать. Слой чужого оружия — ошибка в коде. */
  layer(frame: WeaponViewFrame, kind: 'coil' | 'vents', state: CoilState | VentState): WeaponViewLayer | null;
}

/** Атлас: собирается один раз; обращение на кадр — выборка, без аллокаций. */
export interface WeaponViewAtlas {
  /** Id в порядке слотов Арсенала; «Персей» — последний. */
  readonly ids: readonly string[];
  /** Оружие по id; null — такого оружия нет (weaponId '' в фикстурах: не рисовать). */
  weapon(id: string): WeaponView | null;
  /** Ключ → кадр: все кадры всех оружий. */
  readonly keys: readonly string[];
}

/** Ключ кадра: `wpnview:<id>:<кадр>`. */
export function weaponViewKey(id: string, name: WeaponViewFrameName): string {
  return `wpnview:${id}:${name}`;
}

/**
 * Точка привязки холста в кадре: правый нижний угол 3D-вида. Одинаков для всех
 * кадров и оружий — у холстов одна привязка, позы испечены в текстуру.
 */
export function weaponViewAnchor(
  viewport: Viewport,
  view: Pick<WeaponView, 'width' | 'height'>,
): Readonly<{ x: number; y: number }> {
  return { x: viewport.x + viewport.width - view.width, y: viewport.y + viewport.height - view.height };
}

/**
 * Наложить кадр (или слой) view-модели на буфер кадра: прозрачные тексели не
 * пишутся, за пределы `clip` (3D-вид) — ни пикселя: статусбар неприкосновенен
 * (§5.3), а покачивание и отдача подают оружие на 2–4 px вниз. Слой рисуется
 * той же точкой привязки, что и кадр: его смещение — внутри WeaponViewLayer.
 */
export function blitWeaponView(
  target: FrameBuffer,
  x: number,
  y: number,
  texture: Texture,
  clip: Viewport,
  offset: Readonly<{ x: number; y: number }> = { x: 0, y: 0 },
): void {
  const x0 = Math.max(clip.x, x + offset.x);
  const y0 = Math.max(clip.y, y + offset.y);
  const x1 = Math.min(clip.x + clip.width, x + offset.x + texture.width);
  const y1 = Math.min(clip.y + clip.height, y + offset.y + texture.height);
  const { pixels } = target;
  for (let ty = y0; ty < y1; ty++) {
    const row = (ty - y - offset.y) * texture.width;
    const at = ty * target.width;
    for (let tx = x0; tx < x1; tx++) {
      const pixel = texture.pixels[row + tx - x - offset.x]!;
      if (pixel !== TRANSPARENT_PIXEL) pixels[at + tx] = pixel;
    }
  }
}

// ──────────────────────────────────────────────────────────────────── размеры
/** Холст ручного оружия (пороховые стволы), текселы: 96×72 — 30 % × 45 % вида. */
const HAND_W = 96;
const HAND_H = 72;
/** Холст «Персея», текселы: 128×96 — крупнее ручного (§4.9.4). */
const PERSEUS_W = 128;
const PERSEUS_H = 96;
/** Холст клинков, текселы: шире — взмах идёт через центр кадра. */
const KNIFE_W = 176;
const KNIFE_H = 80;
const SWORD_W = 176;
const SWORD_H = 96;

/** Пределы ширины силуэта, §4.9.5: ручное — 25 % вида, «Персей» — 35 %. */
function widthLimit(id: string): number {
  if (id === PERSEUS_ID) return Math.floor((VIEW_3D.width * 35) / 100);
  return Math.floor((VIEW_3D.width * 25) / 100);
}

// ────────────────────────────────────────────────────────────────── материалы
/** Материалы владельца: индекс в RAMPS; растеризатор их не толкует. */
const M = {
  STEEL: 0,
  GUNMETAL: 1,
  POLYMER: 2,
  WOOD: 3,
  SKIN: 4,
  GLOSS: 5,
  STENCIL: 6,
  TUBE: 7,
  COIL: 8,
  VENT: 9,
  BLADE_CORE: 10,
  BLADE_BODY: 11,
  BLADE_EDGE: 12,
  KNIFE_EDGE: 13,
  RUSTED: 15,
  /** Сталь клинка кинжала: светлее оружейной — холодная сталь. */
  BLADE: 16,
  /** Кисть в тени: ладонь снизу и предплечье — на тон темнее пальцев, пальцы отделяются. */
  SKIN_LOW: 21,
  /** Манжета перчатки у запястья: g2/olive1 (§4.9.5) — тёмная перевязь между кистью и рукой. */
  GLOVE: 22,
} as const;

/** Рамки «от тени к свету» — соседние токены одного семейства (§2.4, без смешения). */
const RAMPS: (readonly Rgb[] | undefined)[] = [];
RAMPS[M.STEEL] = [P.G1, P.G2, P.G3, P.G4, P.G5, P.G6];
RAMPS[M.GUNMETAL] = [P.G0, P.G1, P.G2, P.G3, P.G4, P.G5];
RAMPS[M.POLYMER] = [P.G0, P.G1, P.G2, P.G3, P.G4];
RAMPS[M.WOOD] = [P.EARTH1, P.EARTH2, P.EARTH3];
RAMPS[M.SKIN] = [P.SKIN1, P.SKIN2, P.SKIN3];
RAMPS[M.GLOSS] = [P.G3, P.G4, P.G5, P.G6, P.G7];
RAMPS[M.STENCIL] = [P.MISP2];
RAMPS[M.TUBE] = [P.G0, P.G1, P.PLASMA1, P.PLASMA1];
RAMPS[M.COIL] = [P.PLASMA1];
RAMPS[M.VENT] = [P.G2];
RAMPS[M.BLADE_CORE] = [P.G8];
RAMPS[M.BLADE_BODY] = [P.G6, P.G7, P.G7];
RAMPS[M.BLADE_EDGE] = [P.G5, P.G6, P.G6];
RAMPS[M.KNIFE_EDGE] = [P.G6, P.G7, P.G8];
RAMPS[M.RUSTED] = [P.G2, P.G3, P.G4, P.G5, P.G6];
RAMPS[M.BLADE] = [P.G4, P.G5, P.G6, P.G7];
RAMPS[M.SKIN_LOW] = [P.SKIN1, P.SKIN1, P.SKIN2];
RAMPS[M.GLOVE] = [P.G0, P.G1, P.G2, P.OLIVE1];
/** Ржавчина — рамка поверх стали: тень, база, свет. */
const RUST: readonly Rgb[] = [P.RUST1, P.RUST2, P.RUST3];

/**
 * Индекс рамки по освещённости грани. Ступени жёсткие — это пиксель-арт, а не
 * гладкая заливка; кривая приподнята (степень 0,7): света больше, чем тени,
 * иначе сталь уйдёт в пол (пол зоны A — g2, логова — pelena1).
 */
function rampIndex(count: number, shade: number): number {
  return Math.min(count - 1, Math.round((count - 1) * Math.min(1, Math.max(0, shade)) ** 0.7));
}

/**
 * Тон текселя: рамка материала по освещённости грани и фактура — чистая функция
 * координат поверхности (uv, пространство модели) и salt оружия. Соседние
 * ступени одного семейства, новых цветов нет (§2.4).
 */
/** Металл и полимер в полутоне дизерятся: плоская грань без решётки читается заливкой, а не пиксель-артом. */
const SOFT: ReadonlySet<number> = new Set([M.STEEL, M.GUNMETAL, M.POLYMER, M.RUSTED, M.SKIN_LOW, M.GLOVE]);

function toneOf(mat: number, shade: number, u: number, v: number, salt: number, x = 0, y = 0): Rgb {
  const ramp = RAMPS[mat] ?? RAMPS[M.STEEL]!;
  const pos = (ramp.length - 1) * Math.min(1, Math.max(0, shade)) ** 0.7;
  const i = rampIndex(ramp.length, shade);
  // Пиксел между ступенями: решётка Байера двух соседних тонов (§2.4 п. 2).
  const mid = pos - Math.floor(pos);
  if (SOFT.has(mat) && mid > 0.56 && i > 0 && i < ramp.length) {
    return ditherRgb(ramp[i - 1]!, ramp[i]!, x, y, (mid - 0.56) * 2.2);
  }
  if (mat === M.RUSTED) {
    // Ржавчина: крупное пятно и мелкая крошка на стали.
    const blotch = 0.62 * noise(Math.floor(u / 5), Math.floor(v / 5), salt) + 0.38 * noise(Math.floor(u / 2), Math.floor(v / 2), salt + 1);
    if (blotch > 0.64) return RUST[rampIndex(RUST.length, shade)]!;
  } else if (mat === M.WOOD) {
    // Волокна дерева идут вдоль детали.
    return ramp[Math.max(0, i - (noise(Math.floor(v / 1.1), Math.floor(u / 8), salt) > 0.6 ? 1 : 0))]!;
  } else if (mat === M.POLYMER) {
    // Насечка поперёк детали.
    return ramp[Math.max(0, i - (Math.floor(v / 1.5) % 2 === 0 ? 1 : 0))]!;
  }
  return ramp[i]!;
}

/** Шаг вверх/вниз по рамке материала: кромка силуэта. Тон вне рамки (ржавчина) не меняется. */
function stepTone(mat: number, color: Rgb, dir: 1 | -1): Rgb {
  const ramp = RAMPS[mat] ?? RAMPS[M.STEEL]!;
  const i = ramp.indexOf(color);
  if (i < 0) return color;
  return ramp[Math.min(ramp.length - 1, Math.max(0, i + dir))]!;
}

/** Свет: сверху-слева и чуть сзади — аварийные лампы над оперативником (§2.7). Камерное пространство. */
const LIGHT: V3 = [-0.5, -0.82, -0.28];

/**
 * Фокус view-модели — тот же, что у мира (projectionFocal, ADR-0005): единица
 * модели — сантиметр, клетка — 200 см, поэтому число одно и то же. Ствол,
 * направленный вперёд, сходится к той же точке, что и коридоры, — к прицелу.
 */
const FOCAL = projectionFocal(VIEW_3D.width);

// ────────────────────────────────────────────────────────────────────── позы
/**
 * Держание задаётся на экране, а не координатами камеры: точка оси модели
 * `aim` (дуло, остриё) приходит в тексел холста `aim`, казённик — начало модели
 * на оси — в `near`; `reach` — дистанция от глаз до казённика, см. Проекция
 * прямой в перспективе — прямая, а длина ствола известна, поэтому направление
 * оси и положение модели восстанавливаются точно (solveHold). Постановка
 * читается как композиция в текселах холста: «дуло здесь, казённик здесь».
 */
interface Hold {
  readonly aim: readonly [number, number];
  readonly near: readonly [number, number];
  readonly reach: number;
  /** Крен вокруг оси ствола, градусы: у клинков разворачивает плоскость к камере. */
  readonly roll?: number;
}
/**
 * Поза кадра поверх держания: приращения углов, сдвиг по экрану в текселах и
 * наезд (dolly, см — к камере). Вращение и сдвиг — вокруг точки `pivot`
 * пространства модели; по умолчанию — кисть стрелка (GRIP): при отдаче и
 * опускании ствол ходит в руке, а рука остаётся на месте.
 */
interface Stance {
  readonly dyaw?: number;
  readonly dpitch?: number;
  readonly droll?: number;
  /** Сдвиг по экрану, текселы: [вправо, вниз]. */
  readonly shift?: readonly [number, number];
  /** Сдвиг к камере вдоль взгляда, см. */
  readonly dolly?: number;
  readonly pivot?: V3;
}

/** Кисть стрелка на рукояти — точка вращения поз по умолчанию. */
const GRIP: V3 = [-2, -6, 0];

const NO_STANCE: Stance = {};

/** Вертикаль мира в камере: y вниз. Крен держания нулевой — «верх» ствола смотрит вверх. */
const UP: V3 = [0, -1, 0];

const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const inner = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vector = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(a: V3): V3 {
  const len = Math.hypot(a[0], a[1], a[2]);
  return len < 1e-9 ? [0, 0, 1] : times(a, 1 / len);
}

/** База модели → камера до поворота: (u, v, w) → (w, −v, u), как в solid.place. */
const basis = (p: V3): V3 => [p[2], -p[1], p[0]];

/** Умножить матрицу 3×3 (построчно) на вектор. */
function spin(m: readonly number[], v: V3): V3 {
  return [
    m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
    m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2],
    m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2],
  ];
}

/** Произведение матриц 3×3 (построчно): сначала b, потом a. */
function stack(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
    }
  }
  return out;
}

/**
 * Решить держание: поза модели, при которой казённик стоит на луче `near` в
 * `reach` см от глаз, а дуло (на `length` см дальше по оси) попадает в луч
 * `aim`. Оси: u — к дулу, v — вертикаль мира перпендикулярно стволу, w = u × v.
 * Главная точка холста — центр 3D-вида (холст стоит в правом нижнем углу).
 */
function solveHold(hold: Hold, length: number, w: number, h: number): Pose {
  const cx = w - VIEW_3D.width / 2;
  const cy = h - VIEW_3D.height / 2;
  const ray = (pt: readonly [number, number]): V3 => unit([(pt[0] - cx) / FOCAL, (pt[1] - cy) / FOCAL, 1]);
  const a = ray(hold.aim);
  const c = times(ray(hold.near), hold.reach);
  const along = inner(a, c);
  const disc = along * along - inner(c, c) + length * length;
  if (disc <= 0) throw new Error(`Оружие от первого лица: держание не решается — дуло и казённик слишком близки на экране для ствола ${length} см`);
  const u = unit(minus(times(a, along + Math.sqrt(disc)), c));
  const up = unit(minus(UP, times(u, inner(UP, u))));
  const side = vector(u, up);
  const cos = Math.cos((hold.roll ?? 0) / 57.29578);
  const sin = Math.sin((hold.roll ?? 0) / 57.29578);
  const v = plus(times(up, cos), times(side, sin));
  const wv = minus(times(side, cos), times(up, sin));
  return { m: [wv[0], -v[0], u[0], wv[1], -v[1], u[1], wv[2], -v[2], u[2]], t: c };
}

/** Поза кадра: держание + надстройка вокруг точки вращения; сдвиг в текселах пересчитывается в см на глубине этой точки. */
function poseOf(hold: Hold, length: number, canvas: readonly [number, number], stance: Stance): Pose {
  const base = solveHold(hold, length, canvas[0], canvas[1]);
  const pivot = stance.pivot ?? GRIP;
  const anchored = plus(spin(base.m, basis(pivot)), base.t); // точка вращения в покое — остаётся на месте
  const m =
    stance.dyaw === undefined && stance.dpitch === undefined && stance.droll === undefined
      ? base.m
      : stack(makePose({ yaw: stance.dyaw ?? 0, pitch: stance.dpitch ?? 0, roll: stance.droll ?? 0 }).m, base.m);
  const spun = spin(m, basis(pivot));
  const k = anchored[2] / FOCAL;
  return {
    m,
    t: [
      anchored[0] - spun[0] + (stance.shift?.[0] ?? 0) * k,
      anchored[1] - spun[1] + (stance.shift?.[1] ?? 0) * k,
      anchored[2] - spun[2] + (stance.dolly ?? 0),
    ],
  };
}

// ─────────────────────────────────────────────────────────────────── конвейер
/** Метки граней: группа состояния — слои «Персея» (окно катушки, вентиляция). */
const TAG_NONE = 0;
const TAG_COIL = 1;
const TAG_VENT = 2;

/** Ядро «Персея»: сторона квадрата, текселы (§2.7: ядро — квадрат; один тексел не годится). */
const CORE = 6;

/** Шлейф взмаха: материал призрака клинка и плотность решётки Байера (§2.4 п. 6). */
const TRAIL_DENSITY: Readonly<Record<number, number>> = { 17: 0.67, 18: 0.33, 19: 0.67, 20: 0.33 };
RAMPS[17] = [P.G4, P.G5, P.G6];
RAMPS[18] = [P.G4, P.G5, P.G6];
RAMPS[19] = [P.G5, P.G6, P.G7];
RAMPS[20] = [P.G5, P.G6, P.G7];
/** Шлейф кинжала — сталь; шлейф фазового меча — свет Сил (ближний, дальний). */
const TRAIL_STEEL_NEAR = 17;
const TRAIL_STEEL_FAR = 18;
const TRAIL_FORCE_NEAR = 19;
const TRAIL_FORCE_FAR = 20;

/** Деталь модели: часть и её id (шифр для шлейфа, слоёв и проверок). */
interface Part {
  readonly id: number;
  readonly part: SolidPart;
}

/** Растер кадра: цвет (−1 — прозрачно), материал и метка по текселам. */
interface Raster {
  readonly w: number;
  readonly h: number;
  readonly color: Int32Array;
  readonly mat: Uint8Array;
  readonly tag: Uint8Array;
  readonly view: SolidView;
}

function isTrail(mat: number): boolean {
  return TRAIL_DENSITY[mat] !== undefined;
}

/**
 * Растер кадра: части в позе → ближайшие грани → тон по материалу. Главная
 * точка холста — центр 3D-вида: холст лежит в правом нижнем углу вида
 * (weaponViewAnchor), значит центр приходится на (w − 160, h − 80) текселов.
 * Шлейф — решётка Байера поверх прозрачного: призраки клинка не перекрывают
 * ни оружие, ни кисть — их перекрывает z-буфер.
 */
function rasterize(spec: WeaponSpec, items: readonly SolidItem[], p: Pose, w: number, h: number): Raster {
  const view = renderSolid(items, {
    width: w,
    height: h,
    focal: FOCAL,
    cx: w - VIEW_3D.width / 2,
    cy: h - VIEW_3D.height / 2,
    light: LIGHT,
    pose: p,
  });
  const size = w * h;
  const color = new Int32Array(size).fill(-1);
  const mat = new Uint8Array(size);
  const tag = new Uint8Array(size);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = view.texel(x, y);
      if (t === undefined) continue;
      const density = TRAIL_DENSITY[t.material];
      if (density !== undefined && bayer4(x, y) >= density * 16) continue;
      const at = y * w + x;
      color[at] = toneOf(t.material, t.shade, t.uv[0], t.uv[1], spec.salt, x, y);
      mat[at] = t.material;
      tag[at] = t.tag;
    }
  }
  return { w, h, color, mat, tag, view };
}

/**
 * Кромка силуэта: верхняя и левая — свет (на ступень светлее), нижняя и правая
 * — тень (в низ рамки материала). Так ломтик стали держит форму на тёмном полу
 * без обводки «кругом»: снизу оружие уходит в черноту, сверху его держит свет.
 * Край холста за низом и справа — не кромка: там тело режется краем вида.
 */
function rim(r: Raster): void {
  const { w, h, color, mat } = r;
  const solid = (x: number, y: number): boolean => x < 0 || y < 0 || x >= w || y >= h || color[y * w + x]! >= 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = y * w + x;
      const c = color[at]!;
      if (c < 0 || isTrail(mat[at]!)) continue;
      const lit = !solid(x, y - 1) || !solid(x - 1, y);
      const shadow = !solid(x, y + 1) || !solid(x + 1, y);
      if (shadow) color[at] = (RAMPS[mat[at]!] ?? RAMPS[M.STEEL]!)[0]!;
      else if (lit) color[at] = stepTone(mat[at]!, c, 1);
    }
  }
}

/**
 * Уборка растра: одинокий тексел (нет соседей по восьми) убирается, щель
 * (прозрачный тексел с семью соседями) закрывается цветом соседа. Проекция
 * дробная — без этого грани длинных тонких деталей (мушка, нога сошки) сыплются
 * в отдельные точки, которые читаются как мусор, а не как деталь.
 */
function tidy(r: Raster): void {
  const { w, h, color, mat, tag } = r;
  const opaque = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && color[y * w + x]! >= 0;
  const drop: number[] = [];
  const fill: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx !== 0 || dy !== 0) && opaque(x + dx, y + dy)) n++;
        }
      }
      const at = y * w + x;
      if (color[at]! >= 0 ? n === 0 : n >= 7) (color[at]! >= 0 ? drop : fill).push(at);
    }
  }
  for (const at of drop) color[at] = -1;
  for (const at of fill) {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const sx = (at % w) + dx;
      const sy = Math.floor(at / w) + dy;
      if (!opaque(sx, sy)) continue;
      const s = sy * w + sx;
      color[at] = color[s]!;
      mat[at] = mat[s]!;
      tag[at] = tag[s]!;
      break;
    }
  }
}

/**
 * Лимит света кадра — аналог checkGlow спрайтов и checkLight бюстов (§2.7):
 * каждый тексел — токен whitelist оружия, иначе исключение; токены под лимитом
 * (янтарь, плазма, живой багровый, метка МИСП, блик g8) — не больше бюджета.
 * Ошибка в модели (третья плазменная трубка, янтарь на пороховом стволе) падает
 * здесь, при создании атласа, а не в кадре.
 */
function checkFrame(what: string, color: Int32Array, allowed: ReadonlySet<Rgb>, budget: ReadonlyMap<Rgb, number>): void {
  const counts = new Map<Rgb, number>();
  for (const c of color) {
    if (c < 0) continue;
    if (!allowed.has(c)) throw new Error(`${what}: токен 0x${c.toString(16)} вне словаря оружия (§2.5, §2.8)`);
    if (budget.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  for (const [token, limit] of budget) {
    const actual = counts.get(token) ?? 0;
    if (actual > limit) throw new Error(`${what}: токен 0x${token.toString(16)} — ${actual} текселов, лимит ${limit} (§2.7)`);
  }
}

/**
 * Силуэт в холсте: ширина — не шире доли вида (§4.9.5); левый столбец и верхний
 * ряд пусты — иначе оружие обрезано краем холста, а не краем вида (край холста
 * совпадает с краем вида только снизу и справа).
 */
function checkBounds(what: string, r: Raster, limit: number): void {
  // Силуэт — по растру после кромки и уборки: шлейф разрежен решёткой, уборка сняла одинокие точки.
  const b = silhouette(r);
  if (b === null) throw new Error(`${what}: силуэт пуст`);
  const width = b[2] - b[0] + 1;
  if (width > limit) throw new Error(`${what}: силуэт шириной ${width} текселов, предел ${limit} (§4.9.5)`);
  for (let x = 0; x < r.w; x++) {
    if (r.color[x]! >= 0) throw new Error(`${what}: силуэт в верхнем ряду холста (x ${x}) — обрезан краем`);
  }
  for (let y = 0; y < r.h; y++) {
    if (r.color[y * r.w]! >= 0) throw new Error(`${what}: силуэт в левом столбце холста (y ${y}) — обрезан краем`);
  }
}

// ────────────────────────────────────────────────────────────────────── модели
/** Точка модели: u — к дулу, v — вверх, w — вправо, см. */
const p = (u: number, v: number, w: number): V3 => [u, v, w];
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const off = (a: V3, du: number, dv: number, dw: number): V3 => [a[0] + du, a[1] + dv, a[2] + dw];

interface Shape {
  readonly taper?: number;
  readonly tag?: number;
  readonly caps?: readonly [boolean, boolean];
  readonly section?: Section;
}

/** Призма вдоль оси from → to; hw — полуширина (вправо), hv — полувысота. */
function box(id: number, from: V3, to: V3, hw: number, hv: number, material: number, s: Shape = {}): Part {
  return { id, part: prism({ from, to, half: [hw, hv], material, ...s }) };
}

/** Труба вдоль оси; 8 граней по умолчанию — ствол, палец, заклёпка. */
function cyl(id: number, from: V3, to: V3, r: number, material: number, s: Shape & { sides?: number } = {}): Part {
  return { id, part: tube({ from, to, r, sides: s.sides, taper: s.taper, material, tag: s.tag, caps: s.caps }) };
}

/** Сечение со срезанными верхними углами — коробка в духе техники МИСП (§1.4: фаски). */
const CHAMFER: Section = [
  [-1, -1],
  [1, -1],
  [1, 0.55],
  [0.55, 1],
  [-0.55, 1],
  [-1, 0.55],
];

/**
 * Метка МИСП — трафарет на левой грани детали (w = face): три полосы разной
 * длины, как заводской индекс. misp2 — всегда знак МИСП (§2.5), поэтому это
 * метка, а не цвет: те же синие полосы, что на раме двери. Накладка —
 * двусторонняя грань с отступом глубины: выигрывает у грани-носителя.
 */
function stencil(id: number, face: number, u: number, v: number): Part[] {
  const bars: readonly (readonly [number, number])[] = [
    [0, 1.4],
    [1.9, 0.6],
    [3.0, 1.1],
  ];
  return bars.map(([at, len]) => ({
    id,
    part: plate([p(u + at, v, face), p(u + at + len, v, face), p(u + at + len, v + 0.6, face), p(u + at, v + 0.6, face)], M.STENCIL, TAG_NONE, 0.05),
  }));
}

/** Продольный шов панели — тёмная линия на левой грани детали: коробка не голая плита. */
function seam(id: number, face: number, u0: number, u1: number, v: number): Part {
  return { id, part: plate([p(u0, v, face), p(u1, v, face), p(u1, v + 0.35, face), p(u0, v + 0.35, face)], M.GLOVE, TAG_NONE, 0.05) };
}

/** Штифт — полированная заклёпка на левой грани: блик g6/g7 размером в два-три тексела. */
function pin(id: number, u: number, v: number, face: number): Part {
  return cyl(id, p(u, v, face + 0.4), p(u, v, face - 0.12), 0.42, M.GLOSS);
}

/**
 * Кисть на рукояти (правая): рукоять идёт от top к bot (центры торцов), hw —
 * полуширина, hd — полуглубина. Камера слева от оружия, поэтому видны пальцы,
 * обхватившие переднюю грань и лёгшие на левый бок, большой палец вдоль бока
 * вперёд и запястье за рукоятью. Пальцы — skin2/skin3, ладонь и предплечье на
 * тон темнее, у запястья — манжета перчатки (§4.9.5).
 */
function triggerHand(base: number, top: V3, bot: V3, hw: number, hd: number): Part[] {
  const at = (t: number, du: number, dv: number, dw: number): V3 => off(mix(top, bot, t), du, dv, dw);
  const out: Part[] = [];
  [0.3, 0.52, 0.74].forEach((t, k) => {
    out.push(cyl(base + k * 2, at(t, hd + 0.6, 0, -hw * 0.2), at(t, 0.1, 0.05, -hw - 0.75), 0.82, M.SKIN));
    out.push(cyl(base + k * 2 + 1, at(t, 0.1, 0.05, -hw - 0.75), at(t + 0.05, -hd * 0.75, 0.1, -hw - 0.8), 0.82, M.SKIN));
  });
  out.push(cyl(base + 6, at(0.1, -hd * 0.4, 0.35, -hw - 0.15), at(0.0, hd + 3.8, 1.0, -hw - 0.6), 0.98, M.SKIN));
  out.push(cyl(base + 7, at(0.62, -hd - 1.4, 0, 1.0), at(2.6, -hd - 12, 0, 6.5), 2.2, M.SKIN_LOW, { taper: 1.15, caps: [false, false] }));
  out.push(cyl(base + 8, at(1.05, -hd - 3.2, 0, 1.9), at(1.35, -hd - 4.8, 0, 2.6), 2.5, M.GLOVE, { caps: [false, false] }));
  return out;
}

/**
 * Кисть под цевьём (левая, поддержка): u0 — палец у носка цевья, hf / hw —
 * полувысота и полуширина цевья, v0 — ось. Ладонь снизу, четыре пальца через
 * левый бок наверх, большой вдоль бока вперёд, предплечье назад-вниз-влево —
 * уходит за нижнюю кромку вида, не загораживая ствол.
 */
function supportHand(base: number, u0: number, hf: number, hw: number, v0 = 0): Part[] {
  const out: Part[] = [];
  for (let k = 0; k < 4; k++) {
    const u = u0 - k * 2.1;
    out.push(cyl(base + k * 2, p(u, v0 - hf - 2.2, -hw - 1.4), p(u, v0 - hf + 0.5, -hw - 0.85), 0.86, M.SKIN));
    out.push(cyl(base + k * 2 + 1, p(u, v0 - hf + 0.5, -hw - 0.85), p(u, v0 + hf + 0.35, -hw + 0.3), 0.86, M.SKIN));
  }
  out.push(box(base + 8, p(u0 + 1.3, v0 - hf - 2.6, -1.6), p(u0 - 7.4, v0 - hf - 2.6, -1.6), 1.9, 2.0, M.SKIN_LOW));
  out.push(cyl(base + 9, p(u0 - 8.0, v0 - hf - 2.0, -hw - 1.5), p(u0 + 2.6, v0 - hf - 0.9, -hw - 1.4), 0.98, M.SKIN));
  out.push(cyl(base + 10, p(u0 - 8.6, v0 - hf - 3.2, -2.0), p(u0 - 21, v0 - hf - 22, -12), 2.7, M.SKIN_LOW, { taper: 1.1, caps: [false, false] }));
  out.push(cyl(base + 11, p(u0 - 10.4, v0 - hf - 5.0, -3.0), p(u0 - 12.6, v0 - hf - 7.2, -4.4), 3.0, M.GLOVE, { caps: [false, false] }));
  return out;
}

/**
 * Кисть поверх кисти (левая на правой, пистолетный хват): пальцы наискосок по
 * левому боку правой кисти, большой вперёд вдоль рамки, запястье вниз-влево.
 */
function supportFist(base: number, top: V3, bot: V3, hw: number, hd: number): Part[] {
  const at = (t: number, du: number, dv: number, dw: number): V3 => off(mix(top, bot, t), du, dv, dw);
  const out: Part[] = [];
  for (let k = 0; k < 4; k++) {
    const t = 0.26 + k * 0.17;
    out.push(cyl(base + k, at(t + 0.1, -hd * 0.6, 0, -hw - 2.3), at(t - 0.02, hd * 0.6, 0, -hw - 2.0), 0.88, M.SKIN));
  }
  out.push(cyl(base + 4, at(0.05, -hd * 0.2, 0.3, -hw - 1.7), at(-0.1, hd + 4.5, 0.9, -hw - 1.3), 0.98, M.SKIN));
  out.push(cyl(base + 5, at(0.7, -hd - 2, 0, -1.5), at(1.9, -hd - 12, 0, -7.5), 2.3, M.SKIN_LOW, { taper: 1.12, caps: [false, false] }));
  out.push(cyl(base + 6, at(1.0, -hd - 4.4, 0, -2.6), at(1.25, -hd - 6.2, 0, -3.6), 2.6, M.GLOVE, { caps: [false, false] }));
  return out;
}

/** Спусковая скоба: две стойки и нижняя перемычка. */
function triggerGuard(base: number, u0: number, u1: number, vTop: number, vBot: number): Part[] {
  return [
    cyl(base, p(u1, vTop, 0), p(u1, vBot, 0), 0.38, M.GUNMETAL),
    cyl(base + 1, p(u1, vBot, 0), p(u0, vBot, 0), 0.38, M.GUNMETAL),
    cyl(base + 2, p(u0, vBot, 0), p(u0, vTop + 0.6, 0), 0.38, M.GUNMETAL),
  ];
}

/**
 * Модель оружия: части, клинок (для шлейфа взмаха), дуло и — у «Персея» —
 * центр окна катушки.
 */
interface Model {
  readonly parts: readonly Part[];
  readonly blade?: readonly Part[];
  /** Точка оси, куда приходит цель держания: дуло у стволов, остриё у клинков. */
  readonly aim: V3;
  readonly muzzle: V3 | null;
  readonly coil?: V3;
}

// ─────────────────────────────────────────────────────────── пороховые стволы
/*
 * Силуэты — те же канонические детали, что у стволов на полу (sprites.ts) и
 * глифов слотов (glyphs.ts): класс = силуэт (§1.3), вид от первого лица
 * отличается только ракурсом — сзади-слева-сверху, дулом к центру кадра.
 * Сталь — GUNMETAL (коробки, рамки: g0–g5) и STEEL (блики, стойки: g1–g6),
 * ржавчина — RUSTED на стволах, дерево — WOOD. Единица — сантиметр.
 */

/** «Судья» — пистолет, слот 2 (канон 1021): затвор во всю длину, рукоять с наклоном назад, скоба с окном. */
function judge(): Model {
  const gripTop = p(-1.2, -1.2, 0);
  const gripBot = p(-6.4, -12.2, 0);
  return {
    aim: p(20.6, 0.6, 0),
    muzzle: p(20.6, 0.6, 0),
    parts: [
      box(1, p(-2.5, 2.3, 0), p(19, 2.3, 0), 1.45, 1.55, M.GUNMETAL, { section: CHAMFER }),
      box(2, p(-2.5, 0.3, 0), p(13.5, 0.3, 0), 1.3, 1.15, M.GUNMETAL),
      cyl(3, p(19, 0.6, 0), p(20.6, 0.6, 0), 0.75, M.STEEL),
      box(4, gripTop, gripBot, 1.4, 2.0, M.POLYMER),
      ...triggerGuard(5, -0.6, 6.2, -1.0, -4.3),
      cyl(8, p(3.4, -1.4, 0), p(3.4, -3.6, 0), 0.3, M.GLOSS),
      box(9, p(-3.8, 2.4, 0), p(-2.5, 3.5, 0), 0.55, 0.7, M.GUNMETAL),
      box(10, p(17.3, 3.85, 0), p(17.3, 4.9, 0), 0.35, 0.5, M.STEEL),
      box(11, p(-1.7, 3.85, 0), p(-0.5, 3.85, 0), 1.3, 0.5, M.GUNMETAL),
      box(12, p(2, 0.9, -1.55), p(7.5, 0.9, -1.55), 0.25, 0.3, M.GLOSS),
      ...stencil(13, -1.52, 7.2, 1.6),
      ...triggerHand(20, gripTop, gripBot, 1.4, 2.6),
      ...supportFist(30, gripTop, gripBot, 1.4, 2.6),
    ],
  };
}

/** «Шквал» — пистолет-пулемёт, слот 3 (канон 1038): короткий корпус, тонкий ствол, длинный магазин перед рукоятью, приклад сложен поверх. */
function shkval(): Model {
  const gripTop = p(-6, -2.4, 0);
  const gripBot = p(-9.5, -10.5, 0);
  return {
    aim: p(29, 0.4, 0),
    muzzle: p(29, 0.4, 0),
    parts: [
      box(1, p(-11, 0, 0), p(12, 0, 0), 2.2, 2.4, M.GUNMETAL, { section: CHAMFER }),
      cyl(2, p(12, 0.4, 0), p(29, 0.4, 0), 0.8, M.RUSTED),
      box(3, p(25, 2.4, 0), p(25, 5.0, 0), 0.35, 0.35, M.STEEL),
      box(4, p(-9.6, 2.4, 0), p(-7.4, 2.4, 0), 1.2, 0.6, M.GUNMETAL),
      box(5, p(3, -2.4, 0), p(5.5, -19, 0), 1.0, 2.5, M.GUNMETAL, { taper: 0.9 }),
      box(6, gripTop, gripBot, 1.4, 1.9, M.POLYMER),
      box(7, p(-28, 2.0, 0), p(-11, 2.0, 0), 0.7, 0.7, M.STEEL),
      box(8, p(-29.6, 0, 0), p(-28, 0, 0), 1.6, 3.0, M.GUNMETAL),
      cyl(9, p(1, 1.2, -2.2), p(1, 1.2, -3.6), 0.5, M.GLOSS),
      ...triggerGuard(10, -3.6, 1.5, -2.4, -4.8),
      ...stencil(13, -2.27, -8, 0.3),
      seam(22, -2.23, -9, 10, -1.7),
      pin(23, -3.5, 1.1, -2.2),
      pin(24, 9, 1.1, -2.2),
      ...triggerHand(20, gripTop, gripBot, 1.4, 3.5),
      ...supportHand(30, 9, 2.4, 2.2),
    ],
  };
}

/** «Марсельеза» — автоматический дробовик, слот 4 (канон 1069): два ствола друг над другом со швом, деревянные приклад и цевьё. */
function marseleza(): Model {
  const gripTop = p(-5, -3.3, 0);
  const gripBot = p(-8.5, -11.5, 0);
  return {
    aim: p(97, 1.35, 0),
    muzzle: p(97, 1.35, 0),
    parts: [
      box(1, p(-36, -2.6, 0), p(-9, -0.4, 0), 2.5, 5.0, M.WOOD, { taper: 0.56 }),
      box(2, p(-37.6, -2.6, 0), p(-36, -2.6, 0), 2.5, 5.0, M.GUNMETAL),
      box(3, p(-9, 0, 0), p(18, 0.2, 0), 2.9, 3.3, M.GUNMETAL, { section: CHAMFER }),
      cyl(4, p(18, 1.35, 0), p(97, 1.35, 0), 1.3, M.RUSTED),
      cyl(5, p(18, -1.35, 0), p(92, -1.35, 0), 1.3, M.RUSTED),
      box(6, p(40, -4.9, 0), p(76, -4.9, 0), 2.2, 1.7, M.WOOD),
      box(7, p(44, -3.1, 0), p(72, -3.1, 0), 1.2, 0.45, M.GUNMETAL),
      box(8, p(6, -3.1, 0), p(10.5, -13.5, 0), 1.7, 3.6, M.GUNMETAL),
      box(9, gripTop, gripBot, 1.5, 2.0, M.WOOD),
      cyl(10, p(95, 2.75, 0), p(96.4, 2.75, 0), 0.45, M.GLOSS),
      ...triggerGuard(11, -1.5, 4, -3.3, -6.3),
      ...stencil(14, -2.97, 8, -1.2),
      seam(30, -2.93, -8, 16, -2.5),
      pin(31, -6, 2.0, -2.9),
      pin(32, 14, 2.0, -2.9),
      ...triggerHand(20, gripTop, gripBot, 1.5, 3.5),
      ...supportHand(30, 64, 1.7, 2.2, -4.9),
    ],
  };
}

/** «Персиваль» — штурмовая винтовка с оптикой, слот 5 (канон 1047): прицел на двух стойках, деревянные приклад и цевьё, длинный ржавый ствол. */
function persival(): Model {
  const gripTop = p(-5, -2.7, 0);
  const gripBot = p(-8.5, -10.5, 0);
  return {
    aim: p(93, 0.3, 0),
    muzzle: p(93, 0.3, 0),
    parts: [
      box(1, p(-35, -2.8, 0), p(-9, -0.2, 0), 2.5, 5.2, M.WOOD, { taper: 0.55 }),
      box(2, p(-36.6, -2.8, 0), p(-35, -2.8, 0), 2.5, 5.2, M.GUNMETAL),
      box(3, p(-9, 0, 0), p(17, 0, 0), 2.6, 2.7, M.GUNMETAL, { section: CHAMFER }),
      box(4, p(0.8, 2.7, 0), p(0.8, 5.2, 0), 0.8, 0.8, M.GUNMETAL),
      box(5, p(12, 2.7, 0), p(12, 5.2, 0), 0.8, 0.8, M.GUNMETAL),
      cyl(6, p(-4, 6.6, 0), p(18, 6.6, 0), 1.75, M.GUNMETAL),
      cyl(7, p(-0.4, 6.6, 0), p(2.0, 6.6, 0), 2.05, M.STEEL),
      cyl(8, p(10.8, 6.6, 0), p(13.2, 6.6, 0), 2.05, M.STEEL),
      cyl(9, p(-6.4, 6.6, 0), p(-4, 6.6, 0), 2.2, M.POLYMER),
      box(10, p(17, -0.2, 0), p(47, -0.2, 0), 2.2, 2.1, M.WOOD),
      cyl(11, p(47, 0.3, 0), p(93, 0.3, 0), 1.1, M.RUSTED),
      cyl(12, p(47, 2.6, 0), p(82, 2.6, 0), 0.55, M.GUNMETAL),
      cyl(13, p(87.4, 0.3, 0), p(88.8, 0.3, 0), 1.55, M.GUNMETAL),
      box(14, p(88.1, 1.4, 0), p(88.1, 4.6, 0), 0.4, 0.4, M.STEEL),
      box(15, p(4, -2.7, 0), p(9, -10.5, 0), 1.5, 3.3, M.GUNMETAL),
      box(16, p(9, -10.5, 0), p(13.5, -16.5, 0), 1.5, 3.3, M.GUNMETAL, { taper: 0.92 }),
      box(17, gripTop, gripBot, 1.4, 1.9, M.WOOD),
      ...triggerGuard(18, -1.6, 3.4, -2.7, -5.4),
      ...stencil(21, -2.67, 9.5, -1.4),
      seam(22, -2.63, -8, 16, -2.1),
      pin(23, -6.5, 1.4, -2.6),
      pin(24, 14.5, 1.4, -2.6),
      ...triggerHand(30, gripTop, gripBot, 1.4, 3.4),
      ...supportHand(40, 44, 2.1, 2.2, -0.2),
    ],
  };
}

/** «Птица Рух» — штурмовая винтовка на сошках, слот 5 (канон 1051): две ноги «Λ» под стволом, оптики нет, приклад и цевьё тёмные. */
function rukh(): Model {
  const gripTop = p(-5, -2.6, 0);
  const gripBot = p(-8.5, -10.5, 0);
  const vents: Part[] = [];
  for (let k = 0; k < 3; k++) {
    const u = 21 + k * 7;
    vents.push({ id: 6, part: plate([p(u, 0.1, -2.13), p(u + 4, 0.1, -2.13), p(u + 4, 1.0, -2.13), p(u, 1.0, -2.13)], M.GUNMETAL, TAG_NONE, 0.05) });
  }
  return {
    aim: p(95, 0.3, 0),
    muzzle: p(95, 0.3, 0),
    parts: [
      box(1, p(-31, 0.6, 0), p(-9, 0.6, 0), 1.0, 1.1, M.POLYMER),
      box(2, p(-33, -0.6, 0), p(-31, -0.6, 0), 1.8, 4.2, M.POLYMER),
      box(3, p(-9, 0, 0), p(15, 0, 0), 2.5, 2.6, M.STEEL, { section: CHAMFER }),
      box(4, p(-7, 2.6, 0), p(-4.6, 2.6, 0), 1.1, 0.6, M.GUNMETAL),
      box(5, p(15, -0.1, 0), p(45, -0.1, 0), 2.1, 2.0, M.POLYMER),
      ...vents,
      cyl(7, p(45, 0.3, 0), p(95, 0.3, 0), 1.0, M.RUSTED),
      box(8, p(89.1, 1.3, 0), p(89.1, 4.2, 0), 0.38, 0.38, M.STEEL),
      cyl(9, p(54, -1.2, -0.8), p(66, -14, -8), 0.45, M.GUNMETAL),
      cyl(10, p(54, -1.2, 0.8), p(66, -14, 8), 0.45, M.GUNMETAL),
      cyl(11, p(52.5, -1.0, -1.6), p(52.5, -1.0, 1.6), 1.0, M.GUNMETAL),
      box(12, p(4, -2.6, 0), p(7.5, -14.5, 0), 1.4, 3.1, M.GUNMETAL),
      box(13, gripTop, gripBot, 1.4, 1.9, M.POLYMER),
      ...triggerGuard(14, -1.6, 3.4, -2.6, -5.2),
      ...stencil(17, -2.57, 8, -1.3),
      seam(30, -2.53, -8, 14, -2.0),
      pin(31, -6, 1.3, -2.5),
      pin(32, 12, 1.3, -2.5),
      ...triggerHand(20, gripTop, gripBot, 1.4, 3.4),
      ...supportHand(30, 40, 2.0, 2.1, -0.1),
    ],
  };
}

/** «Сулейман» — тяжёлая штурмовая винтовка, слот 6 (канон 1059): толстый ржавый ствол, высокий дульный тормоз, крупные сошки. */
function suleiman(): Model {
  const gripTop = p(-5, -3.3, 0);
  const gripBot = p(-9, -11.5, 0);
  return {
    aim: p(107, 0.3, 0),
    muzzle: p(107, 0.3, 0),
    parts: [
      box(1, p(-33, -1.8, 0), p(-9, -0.2, 0), 2.8, 4.6, M.POLYMER, { taper: 0.62 }),
      box(2, p(-34.8, -1.8, 0), p(-33, -1.8, 0), 2.8, 4.6, M.GUNMETAL),
      box(3, p(-9, 0, 0), p(23, 0, 0), 3.2, 3.3, M.GUNMETAL, { section: CHAMFER }),
      box(4, p(-6, 3.3, 0), p(6, 3.3, 0), 1.0, 0.8, M.GUNMETAL),
      box(5, p(23, -0.2, 0), p(55, -0.2, 0), 2.7, 2.6, M.POLYMER),
      cyl(6, p(55, 0.3, 0), p(97, 0.3, 0), 1.9, M.RUSTED),
      box(7, p(97, 0.3, 0), p(107, 0.3, 0), 2.4, 2.7, M.GUNMETAL),
      { id: 8, part: plate([p(99, -0.6, -2.46), p(102, -0.6, -2.46), p(102, 1.2, -2.46), p(99, 1.2, -2.46)], M.POLYMER, TAG_NONE, 0.05) },
      { id: 8, part: plate([p(104, -0.6, -2.46), p(106, -0.6, -2.46), p(106, 1.2, -2.46), p(104, 1.2, -2.46)], M.POLYMER, TAG_NONE, 0.05) },
      cyl(9, p(40, -2.8, -1.0), p(51, -18, -10), 0.6, M.GUNMETAL),
      cyl(10, p(40, -2.8, 1.0), p(51, -18, 10), 0.6, M.GUNMETAL),
      cyl(11, p(38.5, -2.4, -2.0), p(38.5, -2.4, 2.0), 1.2, M.GUNMETAL),
      box(12, p(7, -3.3, 0), p(11, -17.5, 0), 1.8, 4.0, M.GUNMETAL),
      box(13, gripTop, gripBot, 1.6, 2.1, M.POLYMER),
      ...triggerGuard(14, -1.4, 4.2, -3.3, -6.2),
      ...stencil(17, -3.27, 12, -1.8),
      seam(30, -3.23, -8, 22, -2.7),
      pin(31, -5.5, 1.9, -3.2),
      pin(32, 19, 1.9, -3.2),
      ...triggerHand(20, gripTop, gripBot, 1.6, 3.6),
      ...supportHand(30, 50, 2.6, 2.7, -0.2),
    ],
  };
}

// ───────────────────────────────────────────────────────────────────── «Персей»
/** Id «Персея» в PlayerSnapshot.weaponId — тот же ключ, что ADR-0004 п. 17 и PERSEUS_WEAPON_ID (sim). */
const PERSEUS_ID = 'perseus';

/**
 * «Персей» — модульная плазменная винтовка Оператора (§4.9.4): «громадно и
 * неудобно». Три блока — питание, средний блок с башней катушки, ствол-кожух с
 * тремя плазменными трубками и тремя катушками-муфтами; эмиттер — раструб с
 * горлом. Сталь g2–g6; трубки в покое — plasma1 («катушки, тень плазмы», §2.1).
 * Окно катушки — задняя панель башни, скошенная под 45° к Оператору: грань с
 * меткой TAG_COIL (слои состояния) в раме из четырёх бортов. Вентиляция —
 * решётка щелей на левом боку среднего блока (TAG_VENT): камера слева, решётка видна.
 */
function perseus(): Model {
  const gripTop = p(-2, -4.5, 0);
  const gripBot = p(-7.5, -14.5, 0);
  const foreTop = p(44, -3.4, 0);
  const foreBot = p(49, -12.5, 0);
  const vents: Part[] = [];
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 4; k++) {
      const u = -9 + k * 6.8;
      const v = 1.9 - row * 3.4;
      vents.push({
        id: 60 + row * 4 + k,
        part: plate([p(u, v, -4.36), p(u + 3.9, v, -4.36), p(u + 3.9, v + 1.1, -4.36), p(u, v + 1.1, -4.36)], M.VENT, TAG_VENT, 0.05),
      });
    }
  }
  const tubes: Part[] = [];
  for (const [v, w] of [[3.9, 0], [3.4, -1.95], [3.4, 1.95]] as const) {
    tubes.push(cyl(40, p(31, v + 0.2, w), p(83, v + 0.2, w), 0.75, M.TUBE));
    tubes.push(cyl(41, p(28.4, v + 0.2, w), p(31, v + 0.2, w), 1.05, M.GUNMETAL));
    tubes.push(cyl(42, p(83, v + 0.2, w), p(85.6, v + 0.2, w), 1.05, M.GUNMETAL));
  }
  return {
    aim: p(95.1, 0.2, 0),
    muzzle: p(95.1, 0.2, 0),
    coil: p(-6.75, 7.7, 0),
    parts: [
      box(1, p(-34, -0.5, 0), p(-12, 0, 0), 3.4, 3.2, M.GUNMETAL, { section: CHAMFER }),
      box(2, p(-47, -1.6, 0), p(-34, -0.8, 0), 2.4, 3.6, M.POLYMER, { taper: 0.8 }),
      box(3, p(-12, 0, 0), p(28, 0, 0), 4.3, 4.5, M.STEEL, { section: CHAMFER }),
      // Башня катушки: клин с задней панелью под 45° — окно смотрит на Оператора.
      { id: 4, part: prism({ from: p(0, 0, -3.4), to: p(0, 0, 3.4), section: [[10, 4.4], [3.5, 11], [-6, 11], [-6, 4.4]], half: [1, 1], material: M.GUNMETAL }) },
      { id: 4, part: plate([p(-9.5, 4.9, -2.4), p(-9.5, 4.9, 2.4), p(-4.0, 10.5, 2.4), p(-4.0, 10.5, -2.4)], M.COIL, TAG_COIL, 0.05) },
      box(5, p(-9.8, 4.6, -2.9), p(-3.7, 10.8, -2.9), 0.5, 0.6, M.STEEL),
      box(6, p(-9.8, 4.6, 2.9), p(-3.7, 10.8, 2.9), 0.5, 0.6, M.STEEL),
      box(7, p(-9.8, 4.6, -2.9), p(-9.8, 4.6, 2.9), 0.5, 0.6, M.STEEL),
      box(8, p(-3.7, 10.8, -2.9), p(-3.7, 10.8, 2.9), 0.5, 0.6, M.STEEL),
      box(51, p(-12, 4.5, 0), p(28, 4.5, 0), 1.5, 0.55, M.STEEL),
      { id: 52, part: plate([p(-3, 4.52, -3.9), p(-2.6, 4.52, -3.9), p(-2.6, 4.52, 3.9), p(-3, 4.52, 3.9)], M.GLOVE, TAG_NONE, 0.05) },
      { id: 52, part: plate([p(11, 4.52, -3.9), p(11.4, 4.52, -3.9), p(11.4, 4.52, 3.9), p(11, 4.52, 3.9)], M.GLOVE, TAG_NONE, 0.05) },
      cyl(9, p(28, 0.2, 0), p(84, 0.2, 0), 3.1, M.STEEL),
      cyl(10, p(36, 0.2, 0), p(39, 0.2, 0), 3.6, M.GUNMETAL),
      cyl(11, p(57, 0.2, 0), p(60, 0.2, 0), 3.6, M.GUNMETAL),
      cyl(12, p(78, 0.2, 0), p(81, 0.2, 0), 3.6, M.GUNMETAL),
      ...tubes,
      ...vents,
      cyl(13, p(84, 0.2, 0), p(94, 0.2, 0), 3.9, M.GUNMETAL, { taper: 0.9 }),
      cyl(14, p(94, 0.2, 0), p(94.7, 0.2, 0), 2.7, M.POLYMER),
      cyl(15, p(94.7, 0.2, 0), p(95.1, 0.2, 0), 0.95, M.TUBE),
      box(16, gripTop, gripBot, 1.7, 2.3, M.POLYMER),
      box(17, foreTop, foreBot, 1.6, 1.9, M.POLYMER),
      box(18, p(62, 3.3, 0), p(66, 3.3, 0), 0.8, 0.5, M.GUNMETAL),
      box(19, p(64, 3.6, 0), p(64, 5.6, 0), 0.35, 0.35, M.STEEL),
      ...stencil(20, -3.47, -30, 0.4),
      seam(50, -3.43, -32, -14, -2.2),
      ...triggerHand(70, gripTop, gripBot, 1.7, 5.0),
      ...triggerHand(80, foreTop, foreBot, 1.6, 1.9),
    ],
  };
}

// ─────────────────────────────────────────────────────────────────────── клинки
/**
 * Кисть на рукояти клинка (хват «молотком», рукоять вдоль u): пальцы снизу через
 * левый бок наверх, большой поверх указательного, ладонь снизу. `forearm` —
 * предплечье с манжетой: уходит вниз-назад за кромку.
 */
function fist(base: number, u0: number, r: number, count: number, forearm: readonly [V3, V3]): Part[] {
  const out: Part[] = [];
  for (let k = 0; k < count; k++) {
    const u = u0 - k * 2.1;
    out.push(cyl(base + k * 2, p(u, -r - 0.9, -r * 0.4), p(u, -0.1, -r - 0.95), 0.92, M.SKIN));
    out.push(cyl(base + k * 2 + 1, p(u, -0.1, -r - 0.95), p(u, r + 0.2, -r - 0.3), 0.92, M.SKIN));
  }
  out.push(cyl(base + 8, p(u0 - count * 2.1 - 0.5, r + 0.1, -r - 0.9), p(u0 + 1.6, r + 0.5, -r - 0.7), 1.02, M.SKIN));
  out.push(box(base + 9, p(u0 + 1.2, -r - 1.8, -0.3), p(u0 - count * 2.1 - 0.6, -r - 1.8, -0.3), 1.8, 1.4, M.SKIN_LOW));
  const [from, to] = forearm;
  const mid = mix(from, to, 0.16);
  const mid2 = mix(from, to, 0.26);
  out.push(cyl(base + 10, from, to, 2.3, M.SKIN_LOW, { taper: 1.12, caps: [false, false] }));
  out.push(cyl(base + 11, mid, mid2, 2.7, M.GLOVE, { caps: [false, false] }));
  return out;
}

/**
 * Кинжал с монозаточкой (канон 1111): одна острая кромка — нижний клин тела
 * клинка светится g8 (KNIFE_EDGE), тело — холодная сталь. Остриём вверх, как
 * глиф слота (icon:weapon:knife).
 */
function knife(): Model {
  const body: Section = [
    [-0.3, 0.9],
    [0.3, 0.9],
    [0.14, -0.6],
    [-0.14, -0.6],
  ];
  const edge: Section = [
    [-0.14, -0.6],
    [0.14, -0.6],
    [0, -2.1],
  ];
  const blade: Part[] = [
    { id: 1, part: prism({ from: p(0.6, 0, 0), to: p(19.5, 0.9, 0), section: body, taper: 0.1, material: M.BLADE }) },
    { id: 2, part: prism({ from: p(0.6, 0, 0), to: p(19.5, 0.9, 0), section: edge, taper: 0.1, material: M.KNIFE_EDGE }) },
  ];
  return {
    aim: p(19.5, 0.5, 0),
    muzzle: null,
    blade,
    parts: [
      cyl(3, p(-11.5, 0, 0), p(-0.6, 0, 0), 1.3, M.POLYMER),
      cyl(4, p(-13.4, 0, 0), p(-11.5, 0, 0), 1.6, M.GUNMETAL),
      box(5, p(-0.6, 0, 0), p(0.6, 0, 0), 2.8, 1.4, M.STEEL),
      ...blade,
      ...fist(10, -2.6, 1.3, 4, [p(-6.5, -4.4, 0.5), p(-13, -24, 9)]),
    ],
  };
}

/**
 * Фазовый меч Воина Ордена (канон 1129, двуручный; §2.6): «холодная сталь и свет
 * Сил: ядро g8, тело g7, кромка g6». Клинок — линза: тело — четыре плоские
 * грани, ядро — долото-линия по гребню (g8), кромки — верхняя и нижняя кромки-
 * слитки (g6). Не янтарь и не плазма: светящихся текселов нет.
 */
function phaseSword(): Model {
  const from = p(1.2, 0, 0);
  const to = p(108, 0, 0);
  const lens = (a: V3, b: V3, c: V3): Part => ({ id: 1, part: prism({ from, to, section: [[a[2], a[1]], [b[2], b[1]], [c[2], c[1]]], taper: 0.07, material: M.BLADE_BODY }) });
  const blade: Part[] = [
    lens(p(0, 0, -0.55), p(0, 4.7, 0), p(0, 0, 0)),
    lens(p(0, 0, -0.55), p(0, 0, 0), p(0, -4.7, 0)),
    lens(p(0, 4.7, 0), p(0, 0, 0.55), p(0, 0, 0)),
    lens(p(0, 0, 0.55), p(0, -4.7, 0), p(0, 0, 0)),
    { id: 2, part: prism({ from, to, section: [[-0.62, 0.5], [-0.62, -0.5], [-0.28, 0]], taper: 0.07, material: M.BLADE_CORE }) },
    { id: 2, part: prism({ from, to, section: [[0.62, 0.5], [0.62, -0.5], [0.28, 0]], taper: 0.07, material: M.BLADE_CORE }) },
    { id: 3, part: prism({ from, to, section: [[-0.22, 4.6], [0.22, 4.6], [0, 5.0]], taper: 0.07, material: M.BLADE_EDGE }) },
    { id: 3, part: prism({ from, to, section: [[-0.22, -4.6], [0.22, -4.6], [0, -5.0]], taper: 0.07, material: M.BLADE_EDGE }) },
  ];
  return {
    aim: p(108, 0, 0),
    muzzle: null,
    blade,
    parts: [
      cyl(4, p(-23, 0, 0), p(-1.2, 0, 0), 1.6, M.POLYMER),
      cyl(5, p(-27.5, 0, 0), p(-23, 0, 0), 2.3, M.GUNMETAL),
      box(6, p(-1.2, 0, 0), p(1.2, 0, 0), 1.1, 10.5, M.GLOSS),
      ...blade,
      ...fist(10, -2.8, 1.6, 4, [p(-7, -5.6, 0.6), p(-15, -26, 8)]),
      ...fist(20, -14.2, 1.6, 4, [p(-15.5, -5.6, -0.4), p(-24, -24, -5)]),
    ],
  };
}

// ───────────────────────────────────────────────────────────────────────── словарь
/** Кадры пороховых стволов и «Персея»: покой (2 кадра), отдача, опускание. */
const GUN_FRAMES: readonly WeaponViewFrameName[] = ['idle', 'idle2', 'fire', 'lower'];
/** Кадры клинков: покой (2 кадра), опускание, замах, удар, возврат. У клинка нет кадра fire: взмах не отдаёт (§2.8). */
const BLADE_FRAMES: readonly WeaponViewFrameName[] = ['idle', 'idle2', 'lower', 'swing1', 'swing2', 'swing3'];

/** Предел ширины кадра взмаха: клинок идёт через центр кадра (решение SUMWOLF-66), 50 % вида. */
const SWING_LIMIT = Math.floor(VIEW_3D.width / 2);

const GREYS: readonly Rgb[] = [P.G0, P.G1, P.G2, P.G3, P.G4, P.G5, P.G6, P.G7, P.G8];
const SKINS: readonly Rgb[] = [P.SKIN1, P.SKIN2, P.SKIN3];

/** Пороховый ствол (§2.5, §2.8 «Ствол на полу»): серая шкала, ржавчина, дерево, кожа, метка МИСП. */
const POWDER_TOKENS: ReadonlySet<Rgb> = new Set([...GREYS, ...SKINS, P.OLIVE1, P.RUST1, P.RUST2, P.RUST3, P.EARTH1, P.EARTH2, P.EARTH3, P.MISP2]);
/** Клинок: холодная сталь и кисти. */
const BLADE_TOKENS: ReadonlySet<Rgb> = new Set([...GREYS, ...SKINS, P.OLIVE1]);
/** «Персей», базовый кадр: сталь, кисти, метка МИСП и плазма покоя (трубки, окно, горло эмиттера). */
const PERSEUS_TOKENS: ReadonlySet<Rgb> = new Set([...GREYS, ...SKINS, P.OLIVE1, P.MISP2, P.PLASMA1]);

/** Токены под лимитом: свет и «живой» цвет (аналог LIGHT_TOKENS бюстов). Ржавчину, дерево и оливу держит whitelist оружия. */
const FOREIGN: readonly Rgb[] = [P.AMBER, P.AMBER_HI, P.SIGNAL, P.PELENA3, P.PELENA4, P.MISP2, P.PLASMA2, P.PLASMA3, P.G8];

/** Бюджет: перечисленные токены — не больше нормы, остальные из FOREIGN — ноль. */
function budget(limits: Readonly<Partial<Record<string, number>>>): ReadonlyMap<Rgb, number> {
  const out = new Map<Rgb, number>();
  for (const token of FOREIGN) out.set(token, limits[token.toString(16)] ?? 0);
  return out;
}
const hex = (c: number): string => c.toString(16);

/** Пороховый ствол: только метка МИСП; g8 нет — блик вспышки рисует движок поверх. */
const POWDER_BUDGET = budget({ [hex(P.MISP2)]: 64 });
/** Клинок: g8 — кромка кинжала и ядро меча; цветов больше нет. */
const KNIFE_BUDGET = budget({ [hex(P.G8)]: 120 });
const SWORD_BUDGET = budget({ [hex(P.G8)]: 360 });
/** «Персей» в покое: метка; плазма только plasma1, янтаря и багрового нет. */
const PERSEUS_BUDGET = budget({ [hex(P.MISP2)]: 64 });
/** Окно катушки: готовность — ядро plasma2 с ореолом; выстрел — ядро plasma3 (CORE²) и кольцо plasma2. */
const COIL_READY_TOKENS: ReadonlySet<Rgb> = new Set([P.PLASMA1, P.PLASMA2]);
const COIL_FIRE_TOKENS: ReadonlySet<Rgb> = new Set([P.PLASMA1, P.PLASMA2, P.PLASMA3]);
const COIL_READY_BUDGET = budget({ [hex(P.PLASMA2)]: 80 });
const COIL_FIRE_BUDGET = budget({ [hex(P.PLASMA2)]: 60, [hex(P.PLASMA3)]: CORE * CORE });
/** Вентиляция тепла (§4.9.4): одна и та же решётка — amber на 50–80 %, pelena3 от 80 %. */
const VENT_WARM_TOKENS: ReadonlySet<Rgb> = new Set([P.AMBER]);
const VENT_HOT_TOKENS: ReadonlySet<Rgb> = new Set([P.PELENA3]);
const VENT_LIMIT = 260;
const VENT_WARM_BUDGET = budget({ [hex(P.AMBER)]: VENT_LIMIT });
const VENT_HOT_BUDGET = budget({ [hex(P.PELENA3)]: VENT_LIMIT });

/**
 * Позы порохового ствола и «Персея». Отдача — [вправо, вниз] текселов: «2–4 px
 * назад-вниз» (§4.9.5), назад — к нижнему правому углу, откуда оружие входит в
 * кадр. Всё — вокруг кисти (GRIP): рука на месте, ствол ходит.
 */
function gunStances(kick: readonly [number, number]): Readonly<Partial<Record<WeaponViewFrameName, Stance>>> {
  return {
    idle2: { droll: 1.2, dpitch: 0.6, shift: [0, 1] },
    fire: { dpitch: 0.4, shift: kick },
    lower: { dpitch: -20, dyaw: 8, shift: [2, 4] },
  };
}

/** Взмах: горизонтальная дуга сектора `arc` (60° у кинжала, 90° у меча): замах вправо, удар влево через центр, возврат. */
function bladeStances(arc: number, reach: readonly [number, number], lunge: number): Readonly<Partial<Record<WeaponViewFrameName, Stance>>> {
  const half = arc / 2;
  return {
    idle2: { droll: 2, dpitch: 1, shift: [0, 1] },
    lower: { dpitch: -36, dyaw: 20, shift: [14, 28] },
    swing1: { dyaw: half * 0.7, dpitch: -14, droll: -10, shift: [10, 6], dolly: lunge * 0.5 },
    swing2: { dyaw: -half * 0.6, dpitch: -6, droll: 12, shift: reach, dolly: -lunge },
    swing3: { dyaw: -half * 0.25, dpitch: 4, droll: 4, shift: [reach[0] * 0.4, 2] },
  };
}

type Stances = Readonly<Partial<Record<WeaponViewFrameName, Stance>>>;

/** Запись словаря: модель, держание, позы и лимиты одного оружия. */
interface WeaponSpec {
  readonly id: string;
  readonly title: string;
  readonly canvas: readonly [number, number];
  readonly hold: Hold;
  /** Фактура: salt шума — своя у оружия, чтобы ржавчина не повторялась от ствола к стволу. */
  readonly salt: number;
  readonly model: Model;
  readonly names: readonly WeaponViewFrameName[];
  readonly stances: Stances;
  readonly allowed: ReadonlySet<Rgb>;
  readonly budget: ReadonlyMap<Rgb, number>;
  /** Материалы призраков шлейфа: [дальний, ближний]. */
  readonly trail?: readonly [number, number];
}

/**
 * Словарь. Порядок — слоты Арсенала (1 клинок, 2 пистолет, 3 ПП, 4 дробовик,
 * 5 винтовка, 6 тяжёлое), «Персей» — последним: он вне слотов (ADR-0004 п. 16–17).
 * Id — ключи WEAPONS (stats.ts) и 'perseus': смена ключа там — правка и здесь.
 */
const SPECS: readonly WeaponSpec[] = [
  {
    id: 'knife',
    title: 'Кинжал',
    canvas: [KNIFE_W, KNIFE_H],
    hold: { aim: [118, 14], near: [142, 60], reach: 40, roll: 40 },
    salt: 6601,
    model: knife(),
    names: BLADE_FRAMES,
    stances: { ...bladeStances(60, [-52, -6], 6), swing1: { dyaw: 34, dpitch: 2, droll: -14, shift: [12, 2], dolly: 3 } },
    allowed: BLADE_TOKENS,
    budget: KNIFE_BUDGET,
    trail: [TRAIL_STEEL_FAR, TRAIL_STEEL_NEAR],
  },
  {
    id: 'phase-sword',
    title: 'Фазовый меч',
    canvas: [SWORD_W, SWORD_H],
    hold: { aim: [106, 12], near: [138, 64], reach: 60, roll: 45 },
    salt: 6602,
    model: phaseSword(),
    names: BLADE_FRAMES,
    stances: bladeStances(90, [-28, -4], 1),
    allowed: BLADE_TOKENS,
    budget: SWORD_BUDGET,
    trail: [TRAIL_FORCE_FAR, TRAIL_FORCE_NEAR],
  },
  {
    id: 'judge',
    title: '«Судья»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [40, 34], near: [74, 58], reach: 52 },
    salt: 6603,
    model: judge(),
    names: GUN_FRAMES,
    stances: gunStances([1, 3]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: 'shkval',
    title: '«Шквал»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [34, 36], near: [76, 60], reach: 58 },
    salt: 6604,
    model: shkval(),
    names: GUN_FRAMES,
    stances: gunStances([1, 2]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: 'marseleza',
    title: '«Марсельеза»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [23, 28], near: [78, 60], reach: 60 },
    salt: 6605,
    model: marseleza(),
    names: GUN_FRAMES,
    stances: gunStances([2, 4]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: 'persival',
    title: '«Персиваль»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [18, 26], near: [78, 60], reach: 62 },
    salt: 6606,
    model: persival(),
    names: GUN_FRAMES,
    stances: gunStances([1, 2]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: 'rukh',
    title: '«Птица Рух»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [27, 27], near: [78, 60], reach: 62 },
    salt: 6607,
    model: rukh(),
    names: GUN_FRAMES,
    stances: gunStances([1, 2]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: 'suleiman',
    title: '«Сулейман»',
    canvas: [HAND_W, HAND_H],
    hold: { aim: [20, 30], near: [78, 61], reach: 62 },
    salt: 6608,
    model: suleiman(),
    names: GUN_FRAMES,
    stances: gunStances([2, 4]),
    allowed: POWDER_TOKENS,
    budget: POWDER_BUDGET,
  },
  {
    id: PERSEUS_ID,
    title: '«Персей»',
    canvas: [PERSEUS_W, PERSEUS_H],
    hold: { aim: [22, 34], near: [76, 63], reach: 58 },
    salt: 6609,
    model: perseus(),
    names: GUN_FRAMES,
    stances: gunStances([1, 3]),
    allowed: PERSEUS_TOKENS,
    budget: PERSEUS_BUDGET,
  },
];

/** Раскладка взмаха по возрасту события playerShot, тики: кадр и возраст, с которого он сменяется. */
export const MELEE_TIMING: readonly (readonly [WeaponViewFrameName, number])[] = [
  ['swing2', 6],
  ['swing3', 16],
];
/** Отдача: 80 мс ≈ 5 тиков, две ступени по 3 и 2 тика (§4.9.5). */
export const RECOIL_TICKS = 5;
export const RECOIL_STEP = 3;

/** Промежуточная поза между замахом и ударом — призраки шлейфа. */
function between(a: Stance, b: Stance, t: number): Stance {
  const mixn = (x: number | undefined, y: number | undefined): number => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * t;
  const as = a.shift ?? [0, 0];
  const bs = b.shift ?? [0, 0];
  return {
    dyaw: mixn(a.dyaw, b.dyaw),
    dpitch: mixn(a.dpitch, b.dpitch),
    droll: mixn(a.droll, b.droll),
    shift: [as[0] + (bs[0] - as[0]) * t, as[1] + (bs[1] - as[1]) * t],
    dolly: mixn(a.dolly, b.dolly),
  };
}

/** Та же деталь другим материалом: призрак шлейфа — клинок в тонкой решётке Байера. */
function recolor(part: SolidPart, material: number): SolidPart {
  return { centroid: part.centroid, faces: part.faces.map((face) => ({ ...face, material })) };
}

/** Ограничивающий прямоугольник силуэта растера [x0, y0, x1, y1] или null. */
function silhouette(r: Raster): readonly [number, number, number, number] | null {
  let x0 = r.w;
  let y0 = r.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      if (r.color[y * r.w + x]! < 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

// ────────────────────────────────────────────────────────────────────── сборка
/** Растер → текстура движка; необязательная маска светящихся текселов (ядро). */
function paint(w: number, h: number, color: Int32Array, lit?: (x: number, y: number) => boolean): Texture {
  return createTexture(
    w,
    h,
    (x, y) => {
      const c = color[y * w + x]!;
      return c < 0 ? null : c;
    },
    lit,
  );
}

/** Ограничивающий прямоугольник ненулевых текселов маски или null. */
function maskBox(mask: Uint8Array, w: number, h: number): readonly [number, number, number, number] | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

/**
 * Ядро — ровно один квадрат CORE × CORE (§2.7, как ядро «Шара» и глаза кукол):
 * светящихся текселов ровно CORE², и их прямоугольник — квадрат. Ядро, ушедшее
 * за окно (перекрыто бортом, обрезано кромкой), — ошибка модели, не кадра.
 */
function checkCore(what: string, mask: Uint8Array, w: number, h: number): void {
  const box = maskBox(mask, w, h);
  let n = 0;
  for (const v of mask) n += v;
  if (box === null || n !== CORE * CORE || box[2] - box[0] + 1 !== CORE || box[3] - box[1] + 1 !== CORE) {
    throw new Error(`${what}: ядро — ровно один квадрат ${CORE}×${CORE}, найдено ${n} текселов (§2.7)`);
  }
}

/**
 * Слой-вырезка: тексели кадра под маской → текстура их ограничивающего
 * прямоугольника (остальное прозрачно) и его место в холсте кадра. Лимит света
 * — checkFrame по текселам слоя; маска `lit` — светящиеся тексели (fullbright).
 */
function cropLayer(
  r: Raster,
  mask: Uint8Array,
  paintAt: (x: number, y: number) => Rgb,
  lit: ((x: number, y: number) => boolean) | null,
  what: string,
  allowed: ReadonlySet<Rgb>,
  limits: ReadonlyMap<Rgb, number>,
): WeaponViewLayer | null {
  const box = maskBox(mask, r.w, r.h);
  if (box === null) return null;
  const [x0, y0, x1, y1] = box;
  const tw = x1 - x0 + 1;
  const th = y1 - y0 + 1;
  const color = new Int32Array(tw * th).fill(-1);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      if (mask[(y + y0) * r.w + x + x0] !== 0) color[y * tw + x] = paintAt(x + x0, y + y0);
    }
  }
  checkFrame(what, color, allowed, limits);
  return {
    x: x0,
    y: y0,
    texture: createTexture(
      tw,
      th,
      (x, y) => {
        const c = color[y * tw + x]!;
        return c < 0 ? null : c;
      },
      lit === null ? undefined : (x, y) => mask[(y + y0) * r.w + x + x0] !== 0 && lit(x + x0, y + y0),
    ),
  };
}

/**
 * Окно катушки «Персея» по состояниям (§4.9.4). Покой — уже в кадре (plasma1):
 * слоя нет. Готовность — ядро plasma2 (светится) и ореол: решётка plasma1/plasma2
 * в двух текселах вокруг. Выстрел — ядро plasma3 (светится), кольцо plasma2,
 * дальше тот же ореол. Ореол не светится (§2.7: светится только ядро). Ядро —
 * квадрат CORE × CORE вокруг центра окна; центр — проекция точки окна модели.
 */
function coilLayers(r: Raster, centre: readonly [number, number]): Readonly<Record<CoilState, WeaponViewLayer | null>> {
  const what = '«Персей»: окно катушки';
  const cx = Math.round(centre[0]);
  const cy = Math.round(centre[1]);
  const half = CORE / 2;
  const within = (x: number, y: number, d: number): boolean => x >= cx - half - d && x < cx + half + d && y >= cy - half - d && y < cy + half + d;
  const halo = (x: number, y: number): Rgb => ditherRgb(P.PLASMA1, P.PLASMA2, x, y, 0.5);
  const lit = (x: number, y: number): boolean => within(x, y, 0);
  const core = new Uint8Array(r.w * r.h);
  const window = new Uint8Array(r.w * r.h);
  for (let at = 0; at < window.length; at++) {
    if (r.tag[at] !== TAG_COIL) continue;
    window[at] = 1;
    if (within(at % r.w, Math.floor(at / r.w), 0)) core[at] = 1;
  }
  // Окна в кадре нет (оружие опущено, башня отвернулась) — слои не нужны.
  if (window.every((v) => v === 0)) return { rest: null, ready: null, fire: null };
  checkCore(what, core, r.w, r.h);
  return {
    rest: null,
    ready: cropLayer(r, window, (x, y) => (lit(x, y) ? P.PLASMA2 : within(x, y, 2) ? halo(x, y) : P.PLASMA1), lit, `${what}: готовность`, COIL_READY_TOKENS, COIL_READY_BUDGET),
    fire: cropLayer(r, window, (x, y) => (lit(x, y) ? P.PLASMA3 : within(x, y, 1) ? P.PLASMA2 : within(x, y, 2) ? halo(x, y) : P.PLASMA1), lit, `${what}: выстрел`, COIL_FIRE_TOKENS, COIL_FIRE_BUDGET),
  };
}

/** Вентиляция тепла «Персея» (§4.9.4): холодная — уже в кадре (g2); тепло и риск отказа — та же решётка другим токеном. */
function ventLayers(r: Raster): Readonly<Record<VentState, WeaponViewLayer | null>> {
  const mask = new Uint8Array(r.w * r.h);
  for (let at = 0; at < mask.length; at++) if (r.tag[at] === TAG_VENT) mask[at] = 1;
  return {
    cold: null,
    warm: cropLayer(r, mask, () => P.AMBER, null, '«Персей»: вентиляция, греется', VENT_WARM_TOKENS, VENT_WARM_BUDGET),
    hot: cropLayer(r, mask, () => P.PELENA3, null, '«Персей»: вентиляция, риск отказа', VENT_HOT_TOKENS, VENT_HOT_BUDGET),
  };
}

/** Кадр оружия: модель в позе → растр → кромка и уборка → проверки → текстуры. */
function buildFrame(spec: WeaponSpec, name: WeaponViewFrameName): WeaponViewFrame {
  const what = `${spec.title} (${spec.id})/${name}`;
  const [w, h] = spec.canvas;
  const stance = spec.stances[name] ?? NO_STANCE;
  const pose = poseOf(spec.hold, spec.model.aim[0], spec.canvas, stance);
  const items: SolidItem[] = [];
  for (const pt of spec.model.parts) items.push({ part: pt.part, pose, id: pt.id });
  // Шлейф: клинок в трёх промежуточных позах между замахом и ударом — решёткой Байера, гуще к удару.
  const wind = spec.stances.swing1;
  const [far, near] = spec.trail ?? [];
  if (name === 'swing2' && spec.model.blade !== undefined && wind !== undefined && far !== undefined && near !== undefined) {
    for (const pt of spec.model.blade) {
      for (let k = 1; k <= 3; k++) {
        items.push({ part: recolor(pt.part, k === 1 ? far : near), pose: poseOf(spec.hold, spec.model.aim[0], spec.canvas, between(wind, stance, k / 4)), id: pt.id });
      }
    }
  }
  const r = rasterize(spec, items, pose, w, h);
  rim(r);
  tidy(r);
  checkBounds(what, r, name.startsWith('swing') ? SWING_LIMIT : widthLimit(spec.id));
  checkFrame(what, r.color, spec.allowed, spec.budget);
  const muzzle =
    spec.model.muzzle === null || name === 'lower'
      ? null
      : (() => {
          const [mx, my] = r.view.project(spec.model.muzzle);
          return { x: Math.round(mx), y: Math.round(my) };
        })();
  if (spec.model.coil === undefined) return { key: weaponViewKey(spec.id, name), texture: paint(w, h, r.color), muzzle };
  const [ccx, ccy] = r.view.project(spec.model.coil);
  return {
    key: weaponViewKey(spec.id, name),
    texture: paint(w, h, r.color),
    muzzle,
    coil: coilLayers(r, [ccx, ccy]),
    vents: ventLayers(r),
  };
}

/** Все имена кадров — у заглушки-ошибки кадр есть на любое имя, каким бы ни был запрошен. */
const ALL_FRAMES: readonly WeaponViewFrameName[] = ['idle', 'idle2', 'fire', 'lower', 'swing1', 'swing2', 'swing3'];

/** View-модель по готовым кадрам: выборка без аллокаций, чужое имя — исключение. */
function makeView(
  id: string,
  title: string,
  canvas: readonly [number, number],
  names: readonly WeaponViewFrameName[],
  kick: Readonly<{ x: number; y: number }>,
  frames: ReadonlyMap<WeaponViewFrameName, WeaponViewFrame>,
): WeaponView {
  return {
    id,
    title,
    width: canvas[0],
    height: canvas[1],
    names,
    kick,
    frame(name) {
      const frame = frames.get(name);
      if (frame === undefined) throw new Error(`Оружие от первого лица «${title}»: нет кадра ${name} — ошибка в коде, не в данных`);
      return frame;
    },
    layer(frame, kind, state) {
      const set = kind === 'coil' ? frame.coil : frame.vents;
      if (set === undefined) throw new Error(`Оружие от первого лица: у кадра ${frame.key} нет ${kind === 'coil' ? 'окна катушки' : 'вентиляции'}`);
      return (set as Readonly<Record<string, WeaponViewLayer | null>>)[state] ?? null;
    },
  };
}

/**
 * Заглушка-ошибка — незаданный weaponId (DESIGN §2.8, ADR-0004 п. 11): шахматка
 * pelena4/g8 клеткой 16 текселов, кадр на любое имя, дула нет. Видна сразу и не
 * маскируется под игру: подмены нет (SUMWOLF-25).
 */
function missingView(): WeaponView {
  const texture = createTexture(HAND_W, HAND_H, (x, y) => (((x >> 4) + (y >> 4)) & 1) === 0 ? P.PELENA4 : P.G8);
  const frames = new Map<WeaponViewFrameName, WeaponViewFrame>();
  for (const name of ALL_FRAMES) frames.set(name, { key: weaponViewKey('', name), texture, muzzle: null });
  return makeView('', 'незаданный id текстуры', [HAND_W, HAND_H], ALL_FRAMES, { x: 0, y: 0 }, frames);
}

/**
 * Атлас view-моделей: собирается один раз при сборке. Все текстуры готовы,
 * обращение на кадр — выборка. Модели и лимиты проверяются здесь: ошибка в
 * детали (чужой токен, третье ядро, силуэт шире 25 % вида) падает при создании
 * атласа, как у спрайтов и бюстов, а не в кадре игры.
 */
export function createWeaponViews(): WeaponViewAtlas {
  const views = new Map<string, WeaponView>();
  const keys: string[] = [];
  for (const spec of SPECS) {
    const frames = new Map<WeaponViewFrameName, WeaponViewFrame>();
    for (const name of spec.names) {
      const frame = buildFrame(spec, name);
      frames.set(name, frame);
      keys.push(frame.key);
    }
    const kick = spec.stances.fire?.shift ?? [0, 0];
    views.set(spec.id, makeView(spec.id, spec.title, spec.canvas, spec.names, { x: kick[0], y: kick[1] }, frames));
  }
  const missing = missingView();
  return {
    ids: SPECS.map((spec) => spec.id),
    weapon(id) {
      return id === '' ? null : (views.get(id) ?? missing);
    },
    keys,
  };
}
