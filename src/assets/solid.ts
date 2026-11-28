/**
 * Твёрдотельный растровый примитив генераторов src/assets: призмы в пространстве
 * модели → z-буфер холста с точным попаданием луча (SUMWOLF-66).
 *
 * Зачем: оружие от первого лица (weapon-view.ts) — это не один рисунок, а
 * ПОЗЫ одной модели (покой, отдача, опускание, взмах). ASCII-шаблон на каждую
 * позу — десятки холстов 96–176 текселов, и состояния разъезжаются руками;
 * вращение готового растера ближайшей выборкой рвёт пиксель-арт. Здесь части
 * оружия — призмы в модели, поза — поворот и сдвиг всей модели: кадры одной
 * модели совпадают по построению, а не по аккуратности художника. Правило
 * ADR-0003 держится: картинку рисует код, детерминированно, без canvas и DOM.
 *
 * Пространства:
 *  - модель: u — вперёд (к дулу), v — вверх, w — вправо; правая тройка u × v = w;
 *  - камера: x — вправо, y — вниз, z — вперёд; глаз в начале координат.
 *    Проекция перспектива: sx = cx + focal · x / z, sy = cy + focal · y / z.
 * Pose переводит модель в камеру: сначала база (w, −v, u), потом поворот
 * Rz(крен) · Rx(тангаж) · Ry(рыскание), затем сдвиг. Положительный тангаж
 * поднимает дуло, положительное рыскание уводит дуло вправо.
 *
 * Что считает растеризатор:
 *  - грань — плоский многоугольник. Нормаль — по Ньюэллу, наружу — от центра
 *    призмы (центр задаёт автор части), поэтому порядок обхода не важен;
 *    задние грани отсекаются. Грань-накладка (метка, плёнка) двусторонняя;
 *  - правило пиксельного центра (полуоткрытые отрезки): у соседних граней одной
 *    призмы нет ни щелей, ни двойного покрытия;
 *  - глубина — точное пересечение луча пикселя с плоскостью грани: призмы
 *    могут взаимно проникать (магазин в коробке, пальцы на рукояти) без
 *    художественной сортировки. Накладка берёт глубину с уступом к камере;
 *  - координаты поверхности (uv) считаются в пространстве МОДЕЛИ: шум и фактура
 *    материала «приклеены» к детали и не ползут при смене позы;
 *  - освещённость грани — ламберт по нормали: в какой тон красить, решает
 *    материал владельца (токены «П-32» этот модуль не знает).
 *
 * Это генератор, а не кадр: считается один раз при загрузке, поэтому аллокации
 * на прогон допустимы. Без Math.random и без состояния между прогонами:
 * тот же вход — тот же z-буфер.
 */
export type V3 = readonly [number, number, number];

/** Сечение призмы: пары (a, b) — вдоль e1 (вправо) и e2 (вверх) рамки оси. */
export type Section = readonly (readonly [number, number])[];

const v3 = (x: number, y: number, z: number): V3 => [x, y, z];
const add = (a: V3, b: V3): V3 => v3(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
const sub = (a: V3, b: V3): V3 => v3(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mul = (a: V3, k: number): V3 => v3(a[0] * k, a[1] * k, a[2] * k);
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => v3(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
function norm(a: V3): V3 {
  const len = Math.hypot(a[0], a[1], a[2]);
  return len < 1e-9 ? v3(0, 0, 0) : mul(a, 1 / len);
}

/** Поза модели: поворот m (3×3, построчно) и сдвиг t — в пространстве камеры. */
export interface Pose {
  readonly m: readonly number[];
  readonly t: V3;
}

const TAU = Math.PI * 2;
const deg = (d: number): number => (d / 180) * Math.PI;

/**
 * Поза по углам (градусы) и точке `at` — где стоит начало модели. Порядок
 * поворотов: рыскание (вокруг вертикали), затем тангаж, затем крен; вращение
 * относительно точки `pivot` пространства модели (по умолчанию — начало).
 */
export function pose(o: { yaw?: number; pitch?: number; roll?: number; at?: V3; pivot?: V3 }): Pose {
  const cy = Math.cos(deg(o.yaw ?? 0));
  const sy = Math.sin(deg(o.yaw ?? 0));
  const cx = Math.cos(deg(o.pitch ?? 0));
  const sx = Math.sin(deg(o.pitch ?? 0));
  const cz = Math.cos(deg(o.roll ?? 0));
  const sz = Math.sin(deg(o.roll ?? 0));
  // Rz · Rx · Ry, построчно.
  const m = [
    cz * cy + sz * sx * sy, sz * cx, cz * sy - sz * sx * cy,
    -sz * cy + cz * sx * sy, cz * cx, -sz * sy - cz * sx * cy,
    cx * sy, -sx, cx * cy,
  ];
  const pivot: V3 = o.pivot ?? [0, 0, 0];
  // База (w, −v, u): точка pivot переезжает в at.
  const base: V3 = v3(pivot[2], -pivot[1], pivot[0]);
  const t = sub(o.at ?? [0, 0, 0], v3(m[0]! * base[0] + m[1]! * base[1] + m[2]! * base[2], m[3]! * base[0] + m[4]! * base[1] + m[5]! * base[2], m[6]! * base[0] + m[7]! * base[1] + m[8]! * base[2]));
  return { m, t };
}

/** Точка модели → пространство камеры. */
export function place(pose: Pose, p: V3): V3 {
  const x = p[2];
  const y = -p[1];
  const z = p[0];
  const m = pose.m;
  return v3(
    m[0]! * x + m[1]! * y + m[2]! * z + pose.t[0],
    m[3]! * x + m[4]! * y + m[5]! * z + pose.t[1],
    m[6]! * x + m[7]! * y + m[8]! * z + pose.t[2],
  );
}

/** Направление модели → камера (без сдвига). */
function direction(pose: Pose, d: V3): V3 {
  const x = d[2];
  const y = -d[1];
  const z = d[0];
  const m = pose.m;
  return v3(m[0]! * x + m[1]! * y + m[2]! * z, m[3]! * x + m[4]! * y + m[5]! * z, m[6]! * x + m[7]! * y + m[8]! * z);
}

/** Грань: многоугольник в пространстве модели и материал владельца. */
export interface SolidFace {
  readonly points: readonly V3[];
  /** Индекс материала в таблице владельца — растеризатор его не толкует. */
  readonly material: number;
  /** Метка владельца (группа состояния: катушка, вентиляция). */
  readonly tag: number;
  /** Двусторонняя грань — видна с любой стороны (накладка, плёнка). */
  readonly twoSided: boolean;
  /** Отступ глубины к камеру, единицы модели: накладка выигрывает у носителя. */
  readonly bias: number;
}

/** Часть — связная выпуклая оболочка граней; центр — внутренняя точка для наружных нормалей. */
export interface SolidPart {
  readonly centroid: V3 | null;
  readonly faces: readonly SolidFace[];
}

const RECT: Section = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** Правильный n-угольник с плоской гранью сверху (для стволов и труб). */
export function ngon(sides: number, radius = 1): Section {
  const out: [number, number][] = [];
  for (let k = 0; k < sides; k++) {
    const a = ((k + 0.5) / sides) * TAU + Math.PI / 2;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

interface PrismOptions {
  /** Начало и конец оси — центры торцов. */
  readonly from: V3;
  readonly to: V3;
  /** Сечение; по умолчанию — единичный квадрат, масштаб — `half`. */
  readonly section?: Section;
  /** Полуразмеры прямоугольника (вправо, вверх), по умолчанию 1 × 1. */
  readonly half?: readonly [number, number];
  /** Вертикаль рамки (по умолчанию — вверх модели). */
  readonly up?: V3;
  /** Масштаб дальнего торца (конус, клин), по умолчанию 1. */
  readonly taper?: number;
  readonly material: number;
  readonly tag?: number;
  /** Рисовать торцы: [ближний, дальний], по умолчанию оба. */
  readonly caps?: readonly [boolean, boolean];
}

/**
 * Призма: сечение, вытянутое вдоль оси from → to, с масштабом `taper` на дальнем
 * торце. Торцы и боковые грани — в порядке обхода, который растеризатору не важен.
 * Рамка: e2 — вертикаль (проекция `up` на плоскость, перпендикулярную оси),
 * e1 = ось × e2 — «вправо».
 */
export function prism(o: PrismOptions): SolidPart {
  const axis = sub(o.to, o.from);
  const d = norm(axis);
  if (d[0] === 0 && d[1] === 0 && d[2] === 0) throw new Error('solid.prism: ось нулевой длины');
  const upHint: V3 = o.up ?? [0, 1, 0];
  let e2 = sub(upHint, mul(d, dot(upHint, d)));
  if (Math.hypot(e2[0], e2[1], e2[2]) < 1e-6) {
    // Ось вертикальна — рамку задаёт запасная вертикаль.
    const spare: V3 = [1, 0, 0];
    e2 = sub(spare, mul(d, dot(spare, d)));
  }
  e2 = norm(e2);
  const e1 = norm(cross(d, e2));
  const section = o.section ?? RECT;
  const ha = o.half?.[0] ?? 1;
  const hb = o.half?.[1] ?? 1;
  const taper = o.taper ?? 1;
  const tag = o.tag ?? 0;
  const ring = (centre: V3, k: number): V3[] =>
    section.map(([a, b]) => add(centre, add(mul(e1, a * ha * k), mul(e2, b * hb * k))));
  const near = ring(o.from, 1);
  const far = ring(o.to, taper);
  const n = section.length;
  const faces: SolidFace[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push({
      points: [near[i]!, near[j]!, far[j]!, far[i]!],
      material: o.material,
      tag,
      twoSided: false,
      bias: 0,
    });
  }
  const caps = o.caps ?? [true, true];
  if (caps[0]) faces.push({ points: [...near], material: o.material, tag, twoSided: false, bias: 0 });
  if (caps[1]) faces.push({ points: [...far].reverse(), material: o.material, tag, twoSided: false, bias: 0 });
  const centroid = mul(add(o.from, o.to), 0.5);
  return { centroid, faces };
}

/** Труба: призма с правильным сечением (по умолчанию 8 граней — ствол, палец). */
export function tube(o: {
  readonly from: V3;
  readonly to: V3;
  readonly r: number;
  readonly sides?: number;
  readonly taper?: number;
  readonly material: number;
  readonly tag?: number;
  readonly caps?: readonly [boolean, boolean];
}): SolidPart {
  return prism({
    from: o.from,
    to: o.to,
    section: ngon(o.sides ?? 8),
    half: [o.r, o.r],
    taper: o.taper,
    material: o.material,
    tag: o.tag,
    caps: o.caps,
  });
}

/** Накладка — одна двусторонняя грань (метка, плёнка, ядро). Отступ глубины — к камеру. */
export function plate(points: readonly V3[], material: number, tag = 0, bias = 0.05): SolidPart {
  return { centroid: null, faces: [{ points, material, tag, twoSided: true, bias }] };
}

/** Нормаль многоугольника по Ньюэллу (не нормализована; длина ~ удвоенной площади). */
function newell(points: readonly V3[]): V3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return v3(x, y, z);
}

/** Отсечь многоугольник ближней плоскостью z ≥ near (Сазерленд–Ходжман). */
function clipNear(points: readonly V3[], near: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const ain = a[2] >= near;
    const bin = b[2] >= near;
    if (ain) out.push(a);
    if (ain !== bin) {
      const k = (near - a[2]) / (b[2] - a[2]);
      out.push(v3(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, near));
    }
  }
  return out;
}

/** Грань в пространстве камеры: плоскость, рамка поверхности и данные владельца. */
interface FaceRec {
  /** Нормаль к камере (наружная): плоскость n · p = d, d < 0. */
  readonly n: V3;
  readonly d: number;
  /** Рамка поверхности: uv = (e · (p − o), f · (p − o)) — те же координаты, что в модели. */
  readonly e: V3;
  readonly f: V3;
  readonly o: V3;
  readonly mat: number;
  readonly tag: number;
  /** Ламберт грани, 0..1. */
  readonly shade: number;
  readonly part: number;
  readonly face: number;
}

/** Тексел под лучом: часть, грань, материал, освещённость и точка на поверхности. */
export interface SolidTexel {
  readonly part: number;
  readonly face: number;
  readonly material: number;
  readonly tag: number;
  /** Ламберт грани, 0..1. */
  readonly shade: number;
  /** Координаты поверхности в пространстве модели: фактура не плывёт по позам. */
  readonly uv: readonly [number, number];
  /** Дистанция до глаз по лучу, единицы модели. */
  readonly dist: number;
}

export interface SolidView {
  readonly width: number;
  readonly height: number;
  /** Тексел (x, y) или undefined — прозрачный. За пределами холста — undefined. */
  texel(x: number, y: number): SolidTexel | undefined;
  /** Ограничивающий прямоугольник непустых текселов [x0, y0, x1, y1] включительно; null — пусто. */
  readonly bounds: readonly [number, number, number, number] | null;
  /** Точка модели → холст, текселы (дробные): центр дула, точки привязки. */
  project(p: V3): readonly [number, number];
}

export interface SolidItem {
  readonly part: SolidPart;
  readonly pose: Pose;
  /** Идентификатор части — владелец различает детали (рука, дуло, метка). */
  readonly id: number;
}

export interface SolidCamera {
  readonly width: number;
  readonly height: number;
  /** Фокус: текселов на единицу модели с дистанции 1. */
  readonly focal: number;
  /** Главная точка холста, текселов. */
  readonly cx: number;
  readonly cy: number;
  /** Направление К свету в пространстве камеры. */
  readonly light: V3;
  /** Ближняя плоскость, единицы модели; по умолчанию 1. */
  readonly near?: number;
  /** Основная поза модели — для project(). */
  readonly pose: Pose;
}

/** Минимальная длина нормали (≈ удвоенная площадь), ниже которой грань вырождена. */
const MIN_AREA = 1e-7;

/** Растровая рамка: общие буферы одного прогона. */
interface Raster {
  readonly width: number;
  readonly height: number;
  readonly focal: number;
  readonly cx: number;
  readonly cy: number;
  readonly near: number;
  readonly depth: Float64Array;
  readonly hit: Int32Array;
  readonly recs: FaceRec[];
}

/**
 * Залить проекцию многоугольника: правило пиксельного центра (полуоткрытые
 * отрезки по обеим осям), глубина — точное пересечение луча с плоскостью грани.
 */
function fill(r: Raster, recId: number, poly: readonly V3[], rec: FaceRec, bias: number): void {
  const count = poly.length;
  if (count < 3) return;
  const { focal, cx, cy } = r;
  const sx: number[] = [];
  const sy: number[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of poly) {
    const x = cx + (focal * p[0]) / p[2];
    const y = cy + (focal * p[1]) / p[2];
    sx.push(x);
    sy.push(y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX <= 0 || minX >= r.width || maxY <= 0 || minY >= r.height) return;
  const y0 = Math.max(0, Math.ceil(minY - 0.5));
  const y1 = Math.min(r.height - 1, Math.ceil(maxY - 0.5) - 1);
  const xs: number[] = [];
  const [nx, ny, nz] = rec.n;
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const ay = sy[i]!;
      const by = sy[j]!;
      if ((ay <= yc && yc < by) || (by <= yc && yc < ay)) {
        xs.push(sx[i]! + ((yc - ay) * (sx[j]! - sx[i]!)) / (by - ay));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const diry = (yc - cy) / focal;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const x1 = Math.min(r.width - 1, Math.ceil(xs[k + 1]! - 0.5) - 1);
      for (let x = x0; x <= x1; x++) {
        const dirx = (x + 0.5 - cx) / focal;
        const denom = nx * dirx + ny * diry + nz;
        if (denom >= -1e-9) continue; // ребро к камере — плоскость не пересекается вперёд
        const t = rec.d / denom - bias;
        if (t < r.near || t < 0) continue;
        const at = y * r.width + x;
        if (t >= r.depth[at]!) continue;
        r.depth[at] = t;
        r.hit[at] = recId + 1;
      }
    }
  }
}

/**
 * Растеризовать набор частей: по каждому текселу — ближайшая грань. Грани
 * задние отсекаются, накладки (двусторонние) видны с любой стороны.
 */
export function renderSolid(items: readonly SolidItem[], camera: SolidCamera): SolidView {
  const { width, height, focal, cx, cy, light, pose } = camera;
  const r: Raster = {
    width,
    height,
    focal,
    cx,
    cy,
    near: camera.near ?? 1,
    depth: new Float64Array(width * height).fill(Number.POSITIVE_INFINITY),
    hit: new Int32Array(width * height),
    recs: [],
  };
  for (const item of items) {
    const { part } = item;
    for (let index = 0; index < part.faces.length; index++) {
      const face = part.faces[index]!;
      const raw = newell(face.points);
      const area = Math.hypot(raw[0], raw[1], raw[2]);
      if (area < MIN_AREA) continue;
      // Нормаль и рамка — в пространстве модели: фактура приклеена к детали.
      let nm: V3 = mul(raw, 1 / area);
      const origin = face.points[0]!;
      if (part.centroid !== null && dot(nm, sub(origin, part.centroid)) < 0) nm = mul(nm, -1);
      let eu = norm(sub([1, 0, 0], mul(nm, nm[0])));
      if (eu[0] === 0 && eu[1] === 0 && eu[2] === 0) eu = norm(sub([0, 1, 0], mul(nm, nm[1])));
      const n = direction(pose, nm);
      const e = direction(pose, eu);
      const f = cross(n, e);
      const o = place(pose, origin);
      const facing = dot(n, o);
      const poly = face.points.map((q) => place(pose, q));
      if (facing >= 0) {
        // Задняя грань: накладка разворачивается, грань тела гаснет.
        if (!face.twoSided || facing === 0) continue;
        const flipped = mul(n, -1);
        const rec: FaceRec = { n: flipped, d: dot(flipped, o), e, f, o, mat: face.material, tag: face.tag, shade: Math.max(0, dot(flipped, light)), part: item.id, face: index };
        r.recs.push(rec);
        fill(r, r.recs.length - 1, clipNear(poly, r.near), rec, face.bias);
        continue;
      }
      const rec: FaceRec = { n, d: facing, e, f, o, mat: face.material, tag: face.tag, shade: Math.max(0, dot(n, light)), part: item.id, face: index };
      r.recs.push(rec);
      fill(r, r.recs.length - 1, clipNear(poly, r.near), rec, face.bias);
    }
  }

  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (r.hit[y * width + x] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const bounds: readonly [number, number, number, number] | null = x1 < 0 ? null : [x0, y0, x1, y1];
  return {
    width,
    height,
    bounds,
    texel(x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return undefined;
      const at = y * width + x;
      const id = r.hit[at]!;
      if (id === 0) return undefined;
      const rec = r.recs[id - 1]!;
      const t = r.depth[at]!;
      // Точка луча в пространстве камеры → координаты поверхности.
      const px = (t * (x + 0.5 - cx)) / focal - rec.o[0];
      const py = (t * (y + 0.5 - cy)) / focal - rec.o[1];
      const pz = t - rec.o[2];
      return {
        part: rec.part,
        face: rec.face,
        material: rec.mat,
        tag: rec.tag,
        shade: rec.shade,
        uv: [rec.e[0] * px + rec.e[1] * py + rec.e[2] * pz, rec.f[0] * px + rec.f[1] * py + rec.f[2] * pz],
        dist: t,
      };
    },
    project(p) {
      const q = place(pose, p);
      return [cx + (focal * q[0]) / q[2], cy + (focal * q[1]) / q[2]];
    },
  };
}
