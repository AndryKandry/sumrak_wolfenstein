/**
 * Смоук движка рейкастера в node (SUMWOLF-2).
 * Запуск: `npm run test:engine` (или `node tests/render/engine-smoke.mjs` —
 * без браузера и новых зависимостей).
 *
 * Как устроен: Vite — сборщик проекта, новых зависимостей нет — собирает
 * движок, текстуры и карту-заглушку sim в ESM-бандл в tmp/, тест импортирует
 * бандл и проверяет без браузера:
 *  - пиксельные примитивы и формат текстуры;
 *  - DDA: известная карта, лучи в известных направлениях → ячейки/дистанции;
 *  - двери: закрытая блокирует, открытая пропускает, частично открытая — по прогрессу;
 *    текстура приклеена к полотну с обеих сторон; камера в ячейке двери;
 *    фаззинг против независимого эталона;
 *  - кадр: текстурные колонки, затемнение, пол/потолок, отсутствие «рыбьего глаза»;
 *  - спрайты: ориентация (право в мире = право на экране), сортировка по глубине
 *    (не по прямой дистанции), обрезка о z-буфер, прозрачность;
 *  - ISO: изотропия проекции — квадрат клетки на экране, верх дальней стены не
 *    чёрная строка (SUMWOLF-27/28);
 *  - FB: светящиеся текселы — без затемнения по дистанции и без боковой тени,
 *    у того же токена без маски затемнение остаётся (SUMWOLF-21);
 *  - STB: негодный id ячейки/спрайта — заглушка-ошибка; плохие текстуры и
 *    параметры затемнения — исключения; стиль наружу отдаётся замороженным
 *    (SUMWOLF-28);
 *  - HF: вспышка попадания — спрайт с flashAge рисуется кадром вспышки: сплошной
 *    силуэт, колормап семейства по L*, спад дизером Байера; обрезка о стены,
 *    сортировка, затемнение и заглушка-ошибка — как у обычного спрайта
 *    (SUMWOLF-100);
 *  - устойчивость, детерминизм, скорость.
 * Кадры для визуальной проверки складываются в tmp/engine-smoke/*.png.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { build } from 'vite';
import { framesToPng } from './png.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tmp', 'engine-smoke');
const W = 320;
const H = 200;
const CENTER = 160;
/** Белый (PALETTE.gaze) — однотонная заглушка для проверок, не зависит от текселя. */
const WHITE = 0xffffff;

async function bundle() {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: OUT,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: {
          engine: 'src/render/engine/index.ts',
          textures: 'src/assets/textures.ts',
          ids: 'src/assets/texture-ids.ts',
          world: 'src/sim/world.ts',
          view: 'src/render/renderer.ts',
          // Переход смерти (SUMWOLF-105): настоящая цепочка Sim →
          // CanvasRenderer.draw + HUD — как в точке сборки.
          sim: 'src/sim/sim.ts',
          combat: 'src/sim/combat.ts',
          raidmap: 'src/sim/data/raid-map.ts',
          palette: 'src/render/palette.ts',
          cv: 'src/render/canvas-renderer.ts',
          hud: 'src/ui/hud/overlay.ts',
        },
        formats: ['es'],
        fileName: (_format, entryName) => `${entryName}.mjs`,
      },
    },
  });
  const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);
  return {
    engine: await load('engine'),
    tex: await load('textures'),
    ids: await load('ids'),
    simWorld: await load('world'),
    view: await load('view'),
    simMod: await load('sim'),
    combat: await load('combat'),
    raidmap: await load('raidmap'),
    palette: await load('palette'),
    cv: await load('cv'),
    hud: await load('hud'),
  };
}

// ---------- учёт результатов ----------
const results = [];
function report(ok, label, detail = '') {
  results.push({ ok, label });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
  return ok;
}
const near = (label, actual, expected, eps = 1e-9) =>
  report(Math.abs(actual - expected) <= eps, label, `ожидалось ${expected}, получено ${actual}`);
const equal = (label, actual, expected) =>
  report(Object.is(actual, expected), label, `ожидалось ${String(expected)}, получено ${String(actual)}`);
const isTrue = (label, cond, detail = '') => report(Boolean(cond), label, detail);
const hex = (n) => `0x${n.toString(16).padStart(6, '0')}`;

const { engine, tex, ids, simWorld, view, simMod, combat, raidmap, palette, cv, hud } = await bundle();
const {
  GridMap,
  Camera,
  FrameBuffer,
  Raycaster,
  SnapshotWorld,
  createRayHit,
  castRay,
  createTexture,
  shadePixel,
  toPixel,
  pixelToRgb,
  onFloor,
  darkenRgb,
  ditherRgb,
  DistanceShading,
  bakeHitFlash,
} = engine;
/** Длина плоскости камеры (tan(FOV/2)) — как в движке. */
const PLANE = Math.tan(((engine.FOV_DEG * Math.PI) / 180) / 2);
/** Фокус проекции (DESIGN.md §11.5, ADR-0005 п. 4): W / (2·PLANE) — один на обеих осях; на кадре 320 ≈ 246.4. */
const FOCAL = W / (2 * PLANE);
/** Высота глаз над полом, px: половина высоты стены с дистанции 1 (≈ 123.2). */
const EYE = FOCAL / 2;
/** Стиль и заглушка-ошибка приходят извне (ADR-0004): тест задаёт их сам, как точка сборки. */
const STYLE = { floor: 0x241f2a, ceiling: 0x141217, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 };
const MISSING_TEXTURE = engine.createTexture(64, 64, () => 0xe74c3c);

// ---------- карты ----------
function mapFromAscii(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const cells = [];
  for (const row of rows) {
    if (row.length !== width) throw new Error(`Строка карты другой длины: ${row}`);
    // '#' — стена с текстурой 1; цифра — стена с id = цифре; '.' и 'D' — пусто.
    for (const ch of row) cells.push(ch === '.' || ch === 'D' ? 0 : ch === '#' ? 1 : Number(ch));
  }
  return new GridMap(width, height, cells);
}

const MAP_A = mapFromAscii([
  '########',
  '#......#',
  '#..##..#',
  '#..#...#',
  '#......#',
  '#....2.#',
  '#......#',
  '########',
]);
const MAP_B = mapFromAscii([
  '########',
  '#......#',
  '#......#',
  '#......#',
  '#......#',
  '#......#',
  '#......#',
  '########',
]);
const MAP_OPEN = new GridMap(3, 3); // совсем без стен — луч не должен зациклиться

/** Коридор вдоль x с дверью в (3, 1). */
function corridor() {
  const map = mapFromAscii(['#######', '#..D..#', '#######']);
  const door = map.addDoor(3, 1, 'x', tex.DOOR_TEXTURE);
  return { map, door };
}
/** Коридор вдоль y с дверью в (2, 2). */
function corridorNs() {
  const map = mapFromAscii(['#####', '#...#', '#.D.#', '#...#', '#####']);
  const door = map.addDoor(2, 2, 'y', tex.DOOR_TEXTURE);
  return { map, door };
}
/** Двор: каменная кладка, металлические панели, дверь в линии стены (для V-секции и кадров). */
function yardMap() {
  const map = mapFromAscii([
    '################',
    '#..............#',
    '#...22.........#',
    '#...22....1111.#',
    '#........#D#####',
    '#..............#',
    '#...111........#',
    '#..............#',
    '#.......2222...#',
    '#..............#',
    '#..............#',
    '################',
  ]);
  map.addDoor(10, 4, 'x', tex.DOOR_TEXTURE);
  return map;
}

const hit = createRayHit();
/** castRay пишет в переиспользуемую запись; тесту нужна своя копия результата. */
const cast = (map, px, py, dx, dy) => {
  castRay(map, px, py, dx, dy, hit);
  return { ...hit };
};

// ============================================================================
console.log('\n== Пиксельные примитивы и текстуры ==');
equal('toPixel → pixelToRgb: roundtrip 0xRRGGBB', pixelToRgb(toPixel(0x123456)), 0x123456);
equal('shadePixel: половинная яркость', pixelToRgb(shadePixel(toPixel(0x808080), 128)), 0x404040);
equal('shadePixel: factor 256 — цвет без изменений', pixelToRgb(shadePixel(toPixel(0xffe080), 256)), 0xffe080);
equal('shadePixel: factor 0 — чёрный', pixelToRgb(shadePixel(toPixel(0xffe080), 0)), 0x000000);
equal('shadePixel: каждый канал затемняется сам (255→127, 128→64, 64→32)', pixelToRgb(shadePixel(toPixel(0xff8040), 128)), 0x7f4020);
equal('darkenRgb: половина', darkenRgb(0x646464, 0.5), 0x323232);
equal('darkenRgb: k = 1 — токен без изменений, k > 1 не осветляет', `${hex(darkenRgb(0x646464, 1))}/${hex(darkenRgb(0x646464, 2.5))}`, '0x646464/0x646464');
{
  let whites = 0;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) if (ditherRgb(0x000000, 0xffffff, x, y, 0.5) === 0xffffff) whites++;
  }
  equal('ditherRgb: t = 0.5 → ровно 8 из 16 пикселей по Байеру 4×4', whites, 8);
  equal('ditherRgb: t = 0 — всегда первый токен', ditherRgb(0x111111, 0xffffff, 0, 0, 0), 0x111111);
  equal('ditherRgb: t = 1 — всегда второй токен', ditherRgb(0x111111, 0xffffff, 3, 3, 1), 0xffffff);
}
{
  // Параметры — токены дизайн-системы (DESIGN.md §2.7): 1.0 / 18 / 16 / 0.72.
  const s = new DistanceShading(1, 18, 16, 0.72);
  equal('затемнение: ближе dark-near — без затемнения (256)', `${s.factor(0)}/${s.factor(0.5)}/${s.factor(1)}`, '256/256/256');
  equal('затемнение: дальше dark-far — чёрный (0)', `${s.factor(18)}/${s.factor(100)}`, '0/0');
  equal('затемнение: квантование на 16 ступеней', `${s.factor(2)}/${s.factor(3)}/${s.factor(3.5)}/${s.factor(10)}`, '239/222/222/119');
  const levels = new Set();
  let monotonic = true;
  let prev = 256;
  for (let d = 1; d <= 18; d += 0.0037) {
    const f = s.factor(d);
    levels.add(f);
    if (f > prev) monotonic = false;
    prev = f;
  }
  equal('затемнение: ровно 16 различных значений фактора', levels.size, 16);
  isTrue('затемнение: не возрастает с дистанцией (без ступеней вверх)', monotonic);
  equal('затемнение коробки: грань N/S = 0.72 от фактора E/W', `${s.wallFactor(3.5, 0)}/${s.wallFactor(3.5, 1)}`, '222/159');
  let thrown = 0;
  for (const args of [[5, 5, 16, 0.7], [3, 2, 16, 0.7], [1, 18, 1, 0.7]]) {
    try {
      new DistanceShading(...args);
    } catch {
      thrown++;
    }
  }
  equal('затемнение: недопустимые параметры отклоняются', thrown, 3);
}
{
  const t = createTexture(2, 1, (x) => (x === 0 ? 0x000000 : null));
  isTrue('createTexture: чёрный тексель непрозрачен (не ключ прозрачности)', t.pixels[0] !== 0);
  equal('createTexture: null — прозрачный тексель (пиксель 0)', t.pixels[1], 0);
}
{
  const wall = tex.createWallTextures();
  equal('текстуры стен: id 1, 2, 3 — квадраты 64×64', [wall[1].width, wall[2].height, wall[3].width].join(','), '64,64,64');
  const again = tex.createWallTextures();
  isTrue(
    'генерация текстур детерминирована (два прогона побайтно равны)',
    wall.every((t, i) => Buffer.from(t.pixels.buffer).equals(Buffer.from(again[i].pixels.buffer))),
  );
  // Словарь id один (SUMWOLF-3): textures.ts переэкспортирует константы из
  // texture-ids.ts (его читает sim, их берёт движок). Сверка остаётся: если
  // словарь снова раздвоится, расхождение — молчаливая поломка «ячейка карты →
  // текстура», и ловится только здесь (SUMWOLF-22, ревью волны 2).
  equal('словарь id: WALL_STONE — texture-ids.ts и textures.ts совпадают', ids.WALL_STONE, tex.WALL_STONE);
  equal('словарь id: WALL_METAL — texture-ids.ts и textures.ts совпадают', ids.WALL_METAL, tex.WALL_METAL);
  equal('словарь id: DOOR_TEXTURE — texture-ids.ts и textures.ts совпадают', ids.DOOR_TEXTURE, tex.DOOR_TEXTURE);
  equal('словарь id: WALL_PELENA_SPARK — texture-ids.ts и textures.ts совпадают', ids.WALL_PELENA_SPARK, tex.WALL_PELENA_SPARK);
  equal('словарь id: WALL_PELENA_SPARK2 — texture-ids.ts и textures.ts совпадают', ids.WALL_PELENA_SPARK2, tex.WALL_PELENA_SPARK2);
  // Краков D/E/F (SUMWOLF-270): те же числа в обоих модулях, канонические id §2.5.1 — 11/12/13/14, дверь базы 15.
  equal('словарь id: WALL_KRAKOW_BRICK — 11, texture-ids.ts и textures.ts совпадают', `${ids.WALL_KRAKOW_BRICK}/${tex.WALL_KRAKOW_BRICK}`, '11/11');
  equal('словарь id: WALL_KRAKOW_CONCRETE — 12, texture-ids.ts и textures.ts совпадают', `${ids.WALL_KRAKOW_CONCRETE}/${tex.WALL_KRAKOW_CONCRETE}`, '12/12');
  equal('словарь id: WALL_KRAKOW_METAL — 13, texture-ids.ts и textures.ts совпадают', `${ids.WALL_KRAKOW_METAL}/${tex.WALL_KRAKOW_METAL}`, '13/13');
  equal('словарь id: WALL_KRAKOW_TIMBER — 14, texture-ids.ts и textures.ts совпадают', `${ids.WALL_KRAKOW_TIMBER}/${tex.WALL_KRAKOW_TIMBER}`, '14/14');
  equal('словарь id: DOOR_BASE — 15, texture-ids.ts и textures.ts совпадают', `${ids.DOOR_BASE}/${tex.DOOR_BASE}`, '15/15');
  equal(
    'словарь id: таблица стен построена по id (длина = макс id + 1, слоты 1..15 заняты)',
    [
      wall.length,
      Boolean(wall[tex.WALL_STONE]),
      Boolean(wall[tex.WALL_METAL]),
      Boolean(wall[tex.DOOR_TEXTURE]),
      Boolean(wall[tex.WALL_PELENA_SPARK]),
      Boolean(wall[tex.WALL_PELENA_SPARK2]),
      Boolean(wall[tex.WALL_BARRACKS]),
      Boolean(wall[tex.WALL_BARRACKS_ROOM]),
      Boolean(wall[tex.WALL_TECH]),
      Boolean(wall[tex.WALL_PELENA_GROWTH]),
      Boolean(wall[tex.WALL_PELENA_GROWTH2]),
      Boolean(wall[tex.WALL_KRAKOW_BRICK]),
      Boolean(wall[tex.WALL_KRAKOW_CONCRETE]),
      Boolean(wall[tex.WALL_KRAKOW_METAL]),
      Boolean(wall[tex.WALL_KRAKOW_TIMBER]),
      Boolean(wall[tex.DOOR_BASE]),
    ].join('/'),
    '16/true/true/true/true/true/true/true/true/true/true/true/true/true/true/true',
  );
}

// ============================================================================
console.log('\n== GridMap (данные) ==');
{
  const { map, door } = corridor();
  equal('cellAt: стена → id текстуры', map.cellAt(0, 0), 1);
  equal('cellAt: пусто → 0', map.cellAt(1, 1), 0);
  equal('cellAt: вне карты → 0', [map.cellAt(-1, 0), map.cellAt(7, 1), map.cellAt(3, 3)].join(','), '0,0,0');
  map.setCell(1, 1, 2);
  equal('setCell → cellAt', map.cellAt(1, 1), 2);
  map.setCell(99, 1, 2);
  equal('setCell вне карты ничего не ломает', map.cellAt(99, 1), 0);
  equal('дверь: doorAt в ячейке двери возвращает запись', map.doorAt(3, 1) === door, true);
  equal('дверь: doorAt в другой ячейке → null', map.doorAt(2, 1), null);
  equal('дверь: исходные данные', `${door.state}/${door.openness}/${door.axis}/${door.texture}`, 'closed/0/x/3');
}

// ============================================================================
console.log('\n== DDA: стены ==');
{
  const h = cast(MAP_A, 1.5, 1.5, 1, 0);
  isTrue('A1 луч на восток: попадание', h.hit);
  equal('A1 ячейка восточной стены', `${h.cellX},${h.cellY}`, '7,1');
  equal('A1 сторона (грань E/W)', h.side, 0);
  near('A1 дистанция 7 − 1.5', h.dist, 5.5);
  equal('A1 текстура стены', h.texture, 1);
  near('A1 координата вдоль грани', h.along, 0.5);
  equal('A1 не дверь', h.isDoor, false);
}
{
  const h = cast(MAP_A, 1.5, 1.5, 0, -1);
  equal('A2 луч на север: ячейка', `${h.cellX},${h.cellY}`, '1,0');
  equal('A2 сторона (грань N/S)', h.side, 1);
  near('A2 дистанция 1 − 0.5', h.dist, 0.5);
  near('A2 координата вдоль грани', h.along, 0.5);
}
{
  const inv = 1 / Math.sqrt(5);
  const h = cast(MAP_B, 3.3, 3.4, 2 * inv, 1 * inv);
  equal('A3 диагональ: ячейка', `${h.cellX},${h.cellY}`, '7,5');
  equal('A3 диагональ: сторона', h.side, 0);
  near('A3 диагональ: дистанция 1.85·√5', h.dist, 1.85 * Math.sqrt(5));
  equal('A3 диагональ: число шагов DDA', h.steps, 6);
  near('A3 диагональ: вдоль грани', h.along, 0.25);
}
{
  const h = cast(MAP_A, 1.5, 5.5, 1, 0);
  equal('A4 id ячейки = id текстуры (ячейка «2» → текстура 2)', h.texture, 2);
  equal('A4 ячейка', `${h.cellX},${h.cellY}`, '5,5');
  near('A4 дистанция', h.dist, 3.5);
}
{
  // Лучи ровно такие, как строит рендер: dir + plane·cameraX.
  const right = cast(MAP_B, 3.5, 3.5, 1, PLANE);
  const left = cast(MAP_B, 3.5, 3.5, 1, -PLANE);
  equal('A5 правый край: та же восточная стена', `${right.cellX},${right.cellY}`, '7,5');
  equal('A5 левый край: та же восточная стена', `${left.cellX},${left.cellY}`, '7,1');
  near('A5 без «рыбьего глаза»: правый край — дистанция 3.5', right.dist, 3.5);
  near('A5 без «рыбьего глаза»: левый край — та же дистанция 3.5', left.dist, 3.5);
  isTrue(
    'A5 евклидова длина тех же лучей ≈ 4.17 — в рендер идёт перпендикулярная',
    Math.hypot(3.5, 3.5 * PLANE) > 4.1,
    `евклидова ${Math.hypot(3.5, 3.5 * PLANE).toFixed(4)}, перпендикулярная 3.5`,
  );
  const wallY = 3.5 + 3.5 * PLANE;
  near('A5 координата вдоль стены (дробная часть y попадания)', right.along, wallY - Math.floor(wallY));
}
{
  const h = cast(MAP_OPEN, 1.5, 1.5, 1, 0);
  isTrue('A6 карта без стен: луч обрывается по лимиту шагов, не зацикливается', !h.hit && h.steps > 0, `steps=${h.steps}`);
}

// ============================================================================
console.log('\n== Двери ==');
{
  const { map, door } = corridor();
  door.openness = 0;
  const h = cast(map, 1.5, 1.5, 1, 0);
  isTrue('D1 закрытая дверь блокирует луч', h.hit && h.isDoor);
  near('D1 плоскость в середине ячейки: 3.5 − 1.5', h.dist, 2.0);
  equal('D1 сторона / текстура / ячейка', `${h.side}/${h.texture}/${h.cellX},${h.cellY}`, '0/3/3,1');
  near('D1 координата вдоль полотна', h.along, 0.5);

  door.openness = 1;
  const open = cast(map, 1.5, 1.5, 1, 0);
  isTrue('D2 полностью открытая: луч проходит насквозь', !open.isDoor);
  equal('D2 за открытой дверью — дальняя стена', `${open.cellX},${open.cellY}`, '6,1');
  near('D2 дистанция до дальней стены', open.dist, 4.5);

  door.openness = 0.5;
  near('D3 полуоткрытая: u = 0.75 (закрытая половина) — полотно на 2.0', cast(map, 1.5, 1.75, 1, 0).dist, 2.0);
  isTrue('D3 …и это дверь', hit.isDoor);
  near('D3 координата вдоль полотна = u − openness', hit.along, 0.25);
  const through = cast(map, 1.5, 1.25, 1, 0);
  isTrue('D3 u = 0.25 (открытая половина) — луч проходит', !through.isDoor);
  equal('D3 …до дальней стены', `${through.cellX},${through.cellY}`, '6,1');
  near('D3 дистанция за проёмом', through.dist, 4.5);

  door.openness = 0.75;
  const edge = cast(map, 1.5, 1.9, 1, 0);
  isTrue('D4 openness 0.75: u = 0.9 — ещё полотно', edge.isDoor);
  near('D4 видимый край полотна: along = 0.9 − 0.75', edge.along, 0.15);
  isTrue('D4 openness 0.75: u = 0.5 — уже проём', !cast(map, 1.5, 1.5, 1, 0).isDoor);
  isTrue('D4 openness 0.75: u = 0.7 — уже проём', !cast(map, 1.5, 1.7, 1, 0).isDoor);

  door.openness = 0;
  near('D5 с другой стороны: закрытая дверь на той же дистанции', cast(map, 5.5, 1.5, -1, 0).dist, 2.0);
  near('D5 с другой стороны (закрыта): along = 1 − u — текстура зеркалится', hit.along, 0.5);
  door.openness = 0.5;
  const back = cast(map, 5.5, 1.75, -1, 0);
  isTrue('D5 с другой стороны: u = 0.75 — полотно', back.isDoor);
  near('D5 с другой стороны: along = 1 − (u − openness) — та же точка полотна зеркально', back.along, 0.75);
  isTrue('D5 с другой стороны: u = 0.25 — проём', !cast(map, 5.5, 1.25, -1, 0).isDoor);
}
{
  const { map, door } = corridorNs();
  const h = cast(map, 2.5, 1.5, 0, 1);
  near('D6 дверь в коридоре вдоль y: закрыта, дистанция 1.0', h.dist, 1.0);
  isTrue('D6 …это дверь', h.isDoor);
  equal('D6 сторона (грань N/S)', h.side, 1);
  near('D6 вдоль полотна', h.along, 0.5);
  door.openness = 0.5;
  const through = cast(map, 2.25, 1.5, 0, 1);
  isTrue('D6 u = 0.25 — проём', !through.isDoor);
  equal('D6 за проёмом — южная стена, грань N/S', `${through.cellX},${through.cellY}/${through.side}`, '2,4/1');
  near('D6 дистанция до неё', through.dist, 2.5);
  const wing = cast(map, 2.75, 1.5, 0, 1);
  isTrue('D6 u = 0.75 — полотно', wing.isDoor);
  near('D6 вдоль полотна с севера: 1 − (u − openness), зеркально', wing.along, 0.75);
  const south = cast(map, 2.75, 3.5, 0, -1);
  isTrue('D6 с юга u = 0.75 — полотно', south.isDoor);
  near('D6 вдоль полотна с юга (u − openness)', south.along, 0.25);
  isTrue('D6 с юга u = 0.25 — проём', !cast(map, 2.25, 3.5, 0, -1).isDoor);
}
{
  // Угловой случай: луч входит в ячейку двери через боковую грань УЖЕ ЗА
  // плоскостью (x > x + 0.5) и выходит через следующую границу по x.
  // Наивная проверка «плоскость ближе выхода из ячейки» дала бы ложное
  // попадание с отрицательной дистанцией.
  const map = mapFromAscii([
    '##########',
    '#........#',
    '#.....2..#',
    '#........#',
    '#........#',
    '##########',
  ]);
  map.addDoor(5, 2, 'x', tex.DOOR_TEXTURE);
  const dx = 0.15;
  const dy = Math.sqrt(1 - dx * dx);
  const h = cast(map, 5.8, 1.2, dx, dy);
  isTrue('D7 вход сбоку за плоскостью двери: ложного попадания нет', !h.isDoor, `dist=${h.dist.toFixed(4)}`);
  equal('D7 луч попадает в стену за ячейкой', `${h.cellX},${h.cellY}/${h.side}`, '6,2/0');
  near('D7 дистанция до стены (0.2 / 0.15)', h.dist, 0.2 / 0.15);

  // Вход через «свою» грань, но луч уходит вбок раньше, чем дойдёт до плоскости.
  const map2 = mapFromAscii([
    '##########',
    '#........#',
    '#........#',
    '#....2...#',
    '#........#',
    '##########',
  ]);
  map2.addDoor(5, 2, 'x', tex.DOOR_TEXTURE);
  const dx2 = 0.3;
  const dy2 = Math.sqrt(1 - dx2 * dx2);
  const h2 = cast(map2, 4.9, 2.1, dx2, dy2);
  isTrue('D8 выход вбок до плоскости: ложного попадания нет', !h2.isDoor, `dist=${h2.dist.toFixed(4)}`);
  equal('D8 луч попадает в боковую стену', `${h2.cellX},${h2.cellY}/${h2.side}`, '5,3/1');
  near('D8 дистанция до неё (0.9 / dy)', h2.dist, 0.9 / dy2);
}

{
  // Текстура приклеена к ПОЛОТНУ с обеих сторон: одна мировая точка полотна —
  // один тексель, с обратной стороны зеркально (along спереди + along сзади = 1).
  const { map, door } = corridor();
  for (const openness of [0, 0.25, 0.5, 0.75]) {
    door.openness = openness;
    const front = cast(map, 1.5, 1.9, 1, 0); // u = 0.9 — всегда в закрытой части
    const back = cast(map, 5.5, 1.9, -1, 0);
    near(`D9 openness ${openness}: u = 0.9 — координаты с двух сторон в сумме дают 1`, front.along + back.along, 1);
    near(`D9 openness ${openness}: лицевая сторона — вдоль полотна от переднего края`, front.along, 0.9 - openness);
  }
  // Точка полотна на 0.25 позади переднего края: её тексель не меняется при открытии.
  const front = [];
  const back = [];
  for (const openness of [0.3, 0.6]) {
    door.openness = openness;
    front.push(cast(map, 1.5, 1 + openness + 0.25, 1, 0).along);
    back.push(cast(map, 5.5, 1 + openness + 0.25, -1, 0).along);
  }
  equal('D9 текстура не «едет» при открытии: лицевая сторона держит 0.25', front.map((v) => v.toFixed(3)).join('/'), '0.250/0.250');
  equal('D9 …и не «стирается» с обратной: зеркальные 0.75', back.map((v) => v.toFixed(3)).join('/'), '0.750/0.750');
}
{
  // Камера стоит в ячейке двери (проходит полотно, пока оно не закрылось):
  // плоскость в стартовой ячейке тоже пересекается.
  const { map, door } = corridor();
  const diag = Math.SQRT1_2;
  door.openness = 0;
  const ahead = cast(map, 3.2, 1.5, 1, 0);
  isTrue('D10 камера в ячейке двери, закрыта: полотно в 0.3 клетки впереди', ahead.isDoor);
  near('D10 …дистанция 0.3', ahead.dist, 0.3);
  equal('D10 …ячейка / сторона / шагов DDA', `${ahead.cellX},${ahead.cellY}/${ahead.side}/${ahead.steps}`, '3,1/0/0');
  near('D10 …вдоль полотна', ahead.along, 0.5);

  const behind = cast(map, 3.2, 1.5, -1, 0); // плоскость позади камеры
  isTrue('D10 …взгляд от полотна: луч идёт дальше, до западной стены', !behind.isDoor);
  equal('D10 …западная стена / шагов', `${behind.cellX},${behind.cellY}/${behind.steps}`, '0,1/3');
  near('D10 …дистанция 3.2 − 1', behind.dist, 2.2);

  const reverse = cast(map, 3.7, 1.5, -1, 0); // камера по другую сторону плоскости
  isTrue('D10 …с обратной стороны плоскости — та же дверь', reverse.isDoor);
  near('D10 …дистанция 0.2', reverse.dist, 0.2);
  near('D10 …along 0.5', reverse.along, 0.5);
  equal('D10 …шагов DDA', reverse.steps, 0);

  const parallel = cast(map, 3.2, 1.5, 0, 1); // луч параллелен плоскости
  isTrue('D10 …луч вдоль плоскости не даёт ложного попадания (NaN-дистанция)', !parallel.isDoor);
  equal('D10 …до южной стены коридора', `${parallel.cellX},${parallel.cellY}/${parallel.side}`, '3,2/1');
  near('D10 …дистанция 0.5', parallel.dist, 0.5);

  door.openness = 0.5;
  const leaf = cast(map, 3.2, 1.25, diag, diag); // смотрим на оставшуюся половину полотна (u = 0.55)
  isTrue('D10 полуоткрытая: полотно впереди засчитывается', leaf.isDoor);
  near('D10 …дистанция 0.3·√2', leaf.dist, 0.3 * Math.SQRT2);
  near('D10 …вдоль полотна: u − openness', leaf.along, 0.05);
  door.openness = 1;
  const open = cast(map, 3.2, 1.25, diag, diag);
  isTrue('D10 открытая: из ячейки двери луч проходит до стены', !open.isDoor);
  near('D10 …до южной стены: 0.75·√2', open.dist, 0.75 * Math.SQRT2);

  const ns = corridorNs();
  const north = cast(ns.map, 2.5, 2.2, 0, 1); // дверь оси y, камера в её ячейке
  isTrue('D10 дверь оси y: камера в ячейке, полотно впереди', north.isDoor);
  near('D10 …дистанция 0.3', north.dist, 0.3);
  near('D10 …along 0.5', north.along, 0.5);
  equal('D10 …сторона (грань N/S) / шагов', `${north.side}/${north.steps}`, '1/0');
}
{
  // Фаззинг DDA с дверями против независимого эталона: параметрический обход
  // сетки (tMax/tDelta) с точным пересечением плоскости двери, включая
  // стартовую ячейку. Камера — в любой пустой ячейке, в том числе в ячейке двери.
  const reference = (map, px, py, dx, dy) => {
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    let cx = Math.floor(px);
    let cy = Math.floor(py);
    let tMaxX = adx === 0 ? Infinity : (dx > 0 ? cx + 1 - px : px - cx) / adx;
    let tMaxY = ady === 0 ? Infinity : (dy > 0 ? cy + 1 - py : py - cy) / ady;
    let tEnter = 0;
    for (let i = 0; i < 512; i++) {
      const door = map.doorAt(cx, cy);
      if (door) {
        const alongX = door.axis === 'x';
        const tPlane = alongX ? (door.x + 0.5 - px) / dx : (door.y + 0.5 - py) / dy;
        const wx = px + tPlane * dx;
        const wy = py + tPlane * dy;
        const inside = alongX ? wy >= door.y && wy < door.y + 1 : wx >= door.x && wx < door.x + 1;
        const u = alongX ? wy - door.y : wx - door.x;
        if (Number.isFinite(tPlane) && tPlane > tEnter && inside && u >= door.openness) {
          return { hit: true, isDoor: true, cellX: cx, cellY: cy, dist: tPlane, u, door };
        }
      }
      if (map.cellAt(cx, cy) > 0) return { hit: true, isDoor: false, cellX: cx, cellY: cy, dist: tEnter };
      if (tMaxX < tMaxY) {
        tEnter = tMaxX;
        tMaxX += 1 / adx;
        cx += dx > 0 ? 1 : -1;
      } else {
        tEnter = tMaxY;
        tMaxY += 1 / ady;
        cy += dy > 0 ? 1 : -1;
      }
    }
    return { hit: false };
  };
  let seed = 20261125;
  const rnd = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  const OPENNESS = [0, 0.25, 0.5, 0.75, 1];
  let rays = 0;
  let doorHits = 0;
  let startDoorHits = 0;
  let mismatchCount = 0;
  let mismatches = [];
  for (let iter = 0; iter < 20000; iter++) {
    const w = 5 + Math.floor(rnd() * 8);
    const h = 5 + Math.floor(rnd() * 8);
    const map = new GridMap(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) if (x === 0 || y === 0 || x === w - 1 || y === h - 1) map.setCell(x, y, 1);
    }
    for (let i = 0; i < 8; i++) {
      const x = 1 + Math.floor(rnd() * (w - 2));
      const y = 1 + Math.floor(rnd() * (h - 2));
      if (map.cellAt(x, y) === 0 && !map.doorAt(x, y)) {
        map.addDoor(x, y, rnd() < 0.5 ? 'x' : 'y', tex.DOOR_TEXTURE).openness = OPENNESS[Math.floor(rnd() * 5)];
      }
    }
    for (let i = 0; i < 6; i++) {
      const x = 1 + Math.floor(rnd() * (w - 2));
      const y = 1 + Math.floor(rnd() * (h - 2));
      if (!map.doorAt(x, y)) map.setCell(x, y, 1);
    }
    let px;
    let py;
    for (;;) {
      px = 1 + rnd() * (w - 2);
      py = 1 + rnd() * (h - 2);
      if (map.cellAt(Math.floor(px), Math.floor(py)) === 0) break; // дверь допустима
    }
    const angle = rnd() * Math.PI * 2;
    const column = rnd() * 2 - 1;
    const dx = Math.cos(angle) - Math.sin(angle) * PLANE * column; // луч, как строит рендер
    const dy = Math.sin(angle) + Math.cos(angle) * PLANE * column;
    const got = cast(map, px, py, dx, dy);
    const exp = reference(map, px, py, dx, dy);
    rays++;
    if (exp.hit && exp.isDoor) {
      doorHits++;
      if (exp.cellX === Math.floor(px) && exp.cellY === Math.floor(py)) startDoorHits++;
    }
    let ok = got.hit === exp.hit;
    if (ok && exp.hit) {
      ok =
        got.isDoor === exp.isDoor &&
        got.cellX === exp.cellX &&
        got.cellY === exp.cellY &&
        Math.abs(got.dist - exp.dist) < 1e-9;
      if (ok && exp.isDoor) {
        const flip = exp.door.axis === 'x' ? dx < 0 : dy > 0;
        ok = Math.abs(got.along - (flip ? 1 + exp.door.openness - exp.u : exp.u - exp.door.openness)) < 1e-9;
      }
    }
    if (!ok) {
      mismatchCount++;
      if (mismatches.length < 3) mismatches.push({ px, py, dx, dy, got: { ...got }, exp: { ...exp, door: undefined } });
    }
  }
  equal('D11 фаззинг 20000 лучей с дверями против независимого эталона: расхождений 0', mismatchCount, 0);
  for (const m of mismatches) console.log('     пример:', JSON.stringify(m));
  isTrue('D11 …эталон нашёл достаточно попаданий в двери', doorHits > 2000, `${doorHits} попаданий в двери из ${rays} лучей`);
  isTrue('D11 …в том числе из стартовой ячейки', startDoorHits > 200, `${startDoorHits} попаданий из ячейки двери`);
}

// ============================================================================
console.log('\n== Кадр: стены, двери, пол/потолок ==');
const wallTex = tex.createWallTextures();
const spriteTex = tex.createSpriteTextures();
// Ассеты перекрашены в «П-32» и враг стал 32×32 — допущения «маркер = #ffffff»
// и «текстура врага 64×64» устарели. Тест задаёт свои текстуры (как и MISSING_TEXTURE
// и STYLE выше): проверки не зависят от ассетов.
spriteTex[tex.SPRITE_MARKER] = createTexture(64, 64, () => WHITE);
spriteTex[tex.SPRITE_ENEMY] = createTexture(64, 64, (x, y) => (x >= 20 && x < 44 && y >= 16 && y < 64) || (x >= 26 && x < 38 && y >= 4 && y < 16) ? 0xe74c3c : null);
/**
 * Незаданный id текстуры спрайта — первый id ЗА таблицей: за ассетами и слотами
 * теста. Не литерал: таблица assets растёт (188cb8e — с 41 до 286 записей), и
 * литерал 99 стал реальным спрайтом `operative:assault#3:death0`.
 */
const UNKNOWN_SPRITE_ID = spriteTex.length;
const rc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex });
const frame = new FrameBuffer(W, H);
const cam = new Camera();
const px = (col, row) => frame.pixels[row * W + col];
const rgb = (col, row) => pixelToRgb(px(col, row));
const lum = (c) => ((c >> 16) & 255) * 3 + ((c >> 8) & 255) * 6 + (c & 255);
/** cameraX столбца: -1 — левый край кадра, +1 — правый. */
const cameraX = (col) => (2 * (col + 0.5)) / W - 1;

/** Ожидаемый пиксель стены/двери: независимый пересчёт проекции колонки. */
function expectedWallPixel(map, texture, col, row) {
  const cx = cameraX(col);
  const h = cast(map, cam.x, cam.y, cam.dirX + cam.planeX * cx, cam.dirY + cam.planeY * cx);
  const lineHeight = FOCAL / h.dist;
  const top = H / 2 - lineHeight / 2;
  const texX = Math.min(63, Math.floor(h.along * 64));
  const texY = Math.min(63, Math.floor((row - top) * (64 / lineHeight)));
  return shadePixel(texture.pixels[texY * 64 + texX], rc.shading.wallFactor(h.dist, h.side));
}

/** Фон без стен: цвет каждой строки (потолок сверху, пол снизу). */
function backdrop() {
  rc.render(frame, MAP_OPEN, cam, []);
  return Array.from({ length: H }, (_, row) => px(0, row));
}

{
  const { map, door } = corridor();
  const doorTex = wallTex[tex.DOOR_TEXTURE];
  const stoneTex = wallTex[tex.WALL_STONE];

  door.openness = 0;
  cam.set(1.5, 1.5, 0);
  rc.render(frame, map, cam, []);
  near('C1 закрытая дверь: z-буфер центрального столбца = 2.0', rc.zBuffer[CENTER], 2.0);
  equal('C1 пиксель (160,110) — тексель текстуры ДВЕРИ с затемнением', px(CENTER, 110), expectedWallPixel(map, doorTex, CENTER, 110));
  isTrue('C1 …и не тексель каменной стены (текстуры различимы)', px(CENTER, 110) !== expectedWallPixel(map, stoneTex, CENTER, 110));
  equal('C1 верх колонки (строка 50) — дверь', px(CENTER, 50), expectedWallPixel(map, doorTex, CENTER, 50));
  equal('C1 низ колонки (строка 149) — дверь', px(CENTER, 149), expectedWallPixel(map, doorTex, CENTER, 149));

  const bg = backdrop();
  door.openness = 1;
  cam.set(1.5, 1.5, 0);
  rc.render(frame, map, cam, []);
  near('C2 открытая дверь: z-буфер = дальняя стена 4.5', rc.zBuffer[CENTER], 4.5);
  let stoneRows = 0;
  let doorRows = 0;
  for (let row = 80; row < 120; row++) {
    if (px(CENTER, row) === expectedWallPixel(map, stoneTex, CENTER, row)) stoneRows++;
    if (px(CENTER, row) === expectedWallPixel(map, doorTex, CENTER, row)) doorRows++;
  }
  equal('C2 пиксель (160,110) — тексель КАМЕННОЙ стены за проёмом', px(CENTER, 110), expectedWallPixel(map, stoneTex, CENTER, 110));
  equal('C2 …вся колонка (строки 80..119) — каменная стена', stoneRows, 40);
  isTrue('C2 …но не текстура двери', doorRows < 40, `${doorRows} из 40 строк совпали с дверью (совпадения только в общих швах)`);
  equal('C2 над дальней стеной (строка 60) — потолок', px(CENTER, 60), bg[60]);
  equal('C2 под дальней стеной (строка 140) — пол', px(CENTER, 140), bg[140]);

  door.openness = 0.5;
  rc.render(frame, map, cam, []);
  near('C3 полуоткрытая: центр (u ≈ 0.5) — ещё полотно', rc.zBuffer[CENTER], 2.0);
  // Столбец 100: луч уходит вверх, в проём; выходит из ячейки двери через границу y = 1.
  // Дверь видна столбцам 100..221 (луч доходит до плоскости x = 3.5 внутри коридора).
  // z-буфер — Float32, поэтому допуск 1e-6, а не 1e-9.
  near('C3 столбец 100 смотрит в проём → боковая стена за дверью', rc.zBuffer[100], 0.5 / (-cameraX(100) * PLANE), 1e-6);
  equal('C3 …пиксель (100,100) — каменная стена, не дверь', px(100, 100), expectedWallPixel(map, stoneTex, 100, 100));
  near('C3 столбец 200 (u ≈ 0.83, закрытая половина) — полотно на 2.0', rc.zBuffer[200], 2.0);
  equal('C3 …пиксель (200,100) — дверь', px(200, 100), expectedWallPixel(map, doorTex, 200, 100));
  near('C3 столбец 221 (u ≈ 0.99, край полотна) — дверь', rc.zBuffer[221], 2.0);
  near('C3 столбец 222 — луч выходит из коридора раньше плоскости: боковая стена', rc.zBuffer[222], 0.5 / (cameraX(222) * PLANE), 1e-6);
  near('C3 столбец 300 — та же боковая стена', rc.zBuffer[300], 0.5 / (cameraX(300) * PLANE), 1e-6);
  // Граница проёма: столбцы левее 160 — проём (u < 0.5), правее — полотно.
  let leftPasses = true;
  let rightHits = true;
  for (let col = 100; col < 221; col++) {
    if (col < CENTER ? Math.abs(rc.zBuffer[col] - 2) < 1e-6 : Math.abs(rc.zBuffer[col] - 2) > 1e-6) {
      if (col < CENTER) leftPasses = false;
      else rightHits = false;
    }
  }
  isTrue('C3 открыта южная половина: левая часть проёма свободна, правая — полотно', leftPasses && rightHits);
}
{
  // Затемнение «коробки» на однотонной текстуре: результат не зависит от текселя.
  const blank = createTexture(64, 64, () => null);
  const solid = createTexture(64, 64, () => WHITE);
  const flat = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: [blank, solid] });
  cam.set(3.5, 3.5, 0);
  flat.render(frame, MAP_B, cam, []);
  near('C4 грань E/W: z-буфер 3.5', flat.zBuffer[CENTER], 3.5);
  equal('C4 грань E/W: белый × 222/256 (ступень 13 из 16)', hex(rgb(CENTER, 100)), hex(0xdddddd));
  cam.set(3.5, 3.5, Math.PI / 2);
  flat.render(frame, MAP_B, cam, []);
  near('C4 грань N/S: та же дистанция 3.5', flat.zBuffer[CENTER], 3.5);
  equal('C4 грань N/S темнее: белый × 159/256 (0.72 от ступени)', hex(rgb(CENTER, 100)), hex(0x9e9e9e));
}
{
  cam.set(3.5, 3.5, 0);
  const bg = backdrop();
  cam.set(3.5, 3.5, 0);
  rc.render(frame, MAP_B, cam, []);
  let allSame = true;
  for (let col = 0; col < W; col++) if (Math.abs(rc.zBuffer[col] - 3.5) > 1e-6) allSame = false;
  isTrue('C5 все 320 столбцов бьют в восточную стену на одной дистанции 3.5', allSame);
  let flatEdges = true;
  let brokeAt = -1;
  for (let col = 0; col < W; col++) {
    if (px(col, 63) !== bg[63] || px(col, 64) === bg[64] || px(col, 135) === bg[135] || px(col, 136) !== bg[136]) {
      flatEdges = false;
      brokeAt = col;
      break;
    }
  }
  isTrue('C5 верх и низ стены — ровные строки 64 и 135 во всех столбцах (без «рыбьего глаза»)', flatEdges, brokeAt >= 0 ? `сбой в столбце ${brokeAt}` : '');
}
{
  const bg = backdrop();
  equal('C6 горизонт (строки 99 и 100) — чёрный', `${hex(pixelToRgb(bg[99]))}/${hex(pixelToRgb(bg[100]))}`, '0x000000/0x000000');
  equal('C6 …и пиксель непрозрачный', `${bg[99] >>> 24}/${bg[100] >>> 24}`, '255/255');
  isTrue('C6 пол ярче к ногам: строка 199 > 150 > 101', lum(pixelToRgb(bg[199])) > lum(pixelToRgb(bg[150])) && lum(pixelToRgb(bg[150])) > lum(pixelToRgb(bg[101])), `${lum(pixelToRgb(bg[199]))} > ${lum(pixelToRgb(bg[150]))} > ${lum(pixelToRgb(bg[101]))}`);
  isTrue(
    'C6 потолок темнее пола на симметричных строках',
    lum(pixelToRgb(bg[0])) < lum(pixelToRgb(bg[199])) && lum(pixelToRgb(bg[80])) < lum(pixelToRgb(bg[119])),
    `потолок ${hex(pixelToRgb(bg[0]))} / пол ${hex(pixelToRgb(bg[199]))}`,
  );
  equal('C6 пол вплотную (строка 199): цвет стиля × затемнение строки', bg[199], shadePixel(toPixel(rc.style.floor), rc.shading.factor(EYE / 99.5)));
}
{
  // Камера ровно на границе ячеек: западная стена на нулевой дистанции.
  const { map } = corridor();
  near('C7 луч с границы: стена на дистанции 0', cast(map, 1, 1.5, -1, 0).dist, 0);
  cam.set(1, 1.5, Math.PI);
  rc.render(frame, map, cam, []);
  let zeros = 0;
  for (let col = 0; col < W; col++) if (rc.zBuffer[col] === 0) zeros++;
  equal('C7 z-буфер хранит исходную дистанцию 0 во всех 320 столбцах', zeros, W);
  // Проекция ограничена снизу (1e-6): стена высотой 2e8 px, во всех столбцах —
  // одна точка стены (texX 32): строка 100 и ниже — тексель 32, выше — соседний 31.
  const stone = wallTex[tex.WALL_STONE].pixels;
  const factor = rc.shading.wallFactor(0, 0);
  const eye = shadePixel(stone[32 * 64 + 32], factor);
  const aboveEye = shadePixel(stone[31 * 64 + 32], factor);
  let drawn = true;
  for (const col of [0, 40, 160, 280, 319]) {
    if (px(col, 100) !== eye || px(col, 199) !== eye || px(col, 5) !== aboveEye || px(col, 0) !== aboveEye) drawn = false;
  }
  isTrue('C7 столбцы рисуются во всю высоту текселем стены (не остаются фоном)', drawn);
  isTrue('C7 …кадр без прозрачных пикселей', allOpaque());
  isTrue('C7 …чернота горизонта не просвечивает', rgb(CENTER, 100) !== 0);
}
{
  // Кадр из ячейки двери: закрытое полотно в 0.3 клетки закрывает обзор во всю высоту.
  const { map, door } = corridor();
  door.openness = 0;
  cam.set(3.2, 1.5, 0);
  rc.render(frame, map, cam, []);
  near('C8 камера в ячейке двери: z-буфер центрального столбца 0.3', rc.zBuffer[CENTER], 0.3, 1e-6);
  const doorTex = wallTex[tex.DOOR_TEXTURE];
  let covered = true;
  for (const col of [0, 80, 160, 240, 319]) {
    for (const row of [0, 100, 199]) {
      if (px(col, row) !== expectedWallPixel(map, doorTex, col, row)) covered = false;
    }
  }
  isTrue('C8 …полотно закрывает кадр во всю высоту во всех столбцах', covered);
  isTrue('C8 …в z-буфере вся ширина — та же дистанция', Array.from(rc.zBuffer).every((d) => Math.abs(d - 0.3) < 1e-6));
}

// ============================================================================
console.log('\n== Спрайты ==');
const sprite = (texture, x, y, width = 1, height = 1, vMove = 0) => ({ texture, x, y, width, height, vMove });
/** Белый маркер с дистанции 2 (0xe0e0e0): стены такого цвета не дают. */
const MARK2 = shadePixel(toPixel(WHITE), rc.shading.factor(2.0));
function bounds(color) {
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  let count = 0;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      if (px(col, row) === color) {
        count++;
        if (col < minX) minX = col;
        if (col > maxX) maxX = col;
        if (row < minY) minY = row;
        if (row > maxY) maxY = row;
      }
    }
  }
  return { minX, maxX, minY, maxY, count };
}

{
  cam.set(3.5, 3.5, 0);
  rc.render(frame, MAP_B, cam, [sprite(tex.SPRITE_MARKER, 5.5, 3.5)]);
  const b = bounds(MARK2);
  equal('S1 маркер 1×1 с дистанции 2: столбцы 98..221 (ширина 124 px)', `${b.minX}..${b.maxX}`, '98..221');
  equal('S1 …строки 39..161 (высота 123 px = focal / 2)', `${b.minY}..${b.maxY}`, '39..161');
  equal('S1 …число пикселей 124×123', b.count, 124 * 123);
  isTrue('S1 соседние пиксели снаружи — не маркер', px(97, 100) !== MARK2 && px(222, 100) !== MARK2 && px(160, 38) !== MARK2 && px(160, 162) !== MARK2);
  equal('S1 центр кадра — белый × 239/256 (ступень 14: дистанция 2)', hex(rgb(CENTER, 100)), hex(0xeeeeee));

  rc.render(frame, MAP_B, cam, [sprite(tex.SPRITE_MARKER, 5.5, 4.5)]); // юг = справа при взгляде на восток
  const right = bounds(MARK2);
  equal('S2 маркер к ЮГУ от взгляда: только правая половина', `${right.minX}..${right.maxX}`, '222..319');
  equal('S2 …98 столбцов по 123 строк', right.count, 98 * 123);
  rc.render(frame, MAP_B, cam, [sprite(tex.SPRITE_MARKER, 5.5, 2.5)]); // север = слева
  const left = bounds(MARK2);
  equal('S2 маркер к СЕВЕРУ: только левая половина', `${left.minX}..${left.maxX}`, '0..97');
  equal('S2 …98 столбцов по 123 строк — зеркально правому', left.count, 98 * 123);
  rc.render(frame, MAP_B, cam, [sprite(tex.SPRITE_MARKER, 2.5, 3.5)]); // за спиной
  equal('S2 маркер за спиной не рисуется', bounds(MARK2).count, 0);
}
{
  const { map, door } = corridor();
  cam.set(1.5, 1.5, 0);
  const far = sprite(tex.SPRITE_MARKER, 5.0, 1.5, 0.5, 0.5, onFloor(0.5));
  const FAR = shadePixel(toPixel(WHITE), rc.shading.factor(3.5));
  door.openness = 0;
  rc.render(frame, map, cam, [far]);
  equal('S3 спрайт за закрытой дверью скрыт (z-буфер)', bounds(FAR).count, 0);
  door.openness = 1;
  rc.render(frame, map, cam, [far]);
  isTrue('S3 тот же спрайт за ОТКРЫТОЙ дверью виден', bounds(FAR).count > 0, `${bounds(FAR).count} пикселей`);
  equal('S3 пиксель (160,110) — спрайт', px(CENTER, 110), FAR);
}
{
  cam.set(3.5, 3.5, 0);
  const near = sprite(tex.SPRITE_MARKER, 5.5, 3.5); // дистанция 2
  const enemyFar = sprite(tex.SPRITE_ENEMY, 6.5, 3.5); // дистанция 3
  rc.render(frame, MAP_B, cam, [enemyFar, near]);
  const first = px(CENTER, 100);
  rc.render(frame, MAP_B, cam, [near, enemyFar]);
  equal('S4 порядок в массиве не влияет: ближний поверх дальнего', first, MARK2);
  equal('S4 …и во втором порядке тот же пиксель', px(CENTER, 100), MARK2);

  const enemyNear = sprite(tex.SPRITE_ENEMY, 4.5, 3.5); // дистанция 1
  const markerFar = sprite(tex.SPRITE_MARKER, 6.5, 3.5); // дистанция 3
  rc.render(frame, MAP_B, cam, [markerFar, enemyNear]);
  const body = spriteTex[tex.SPRITE_ENEMY].pixels[32 * 64 + 32];
  equal('S4 враг ближе — перекрывает маркер', px(CENTER, 100), shadePixel(body, rc.shading.factor(1)));

  rc.render(frame, MAP_B, cam, []);
  const noSprites = Array.from(frame.pixels);
  rc.render(frame, MAP_B, cam, [enemyNear]);
  let changed = 0;
  for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] !== noSprites[i]) changed++;
  equal('S4 прозрачный тексель не трогает кадр: пиксель (120,20) как без спрайта', px(120, 20) === noSprites[20 * W + 120], true);
  equal('S4 …а тело врага (160,20) — меняет', px(160, 20) !== noSprites[20 * W + 160], true);
  isTrue('S4 изменены только пиксели тела (меньше трети кадра)', changed > 0 && changed < (W * H) / 3, `${changed} пикселей`);
}
{
  cam.set(3.5, 3.5, 0);
  rc.render(frame, MAP_B, cam, [sprite(tex.SPRITE_MARKER, 5.5, 3.5, 1, 0.5, onFloor(0.5))]);
  const b = bounds(MARK2);
  equal('S5 onFloor(0.5): низ на линии пола (строка 161)', b.maxY, 161);
  equal('S5 onFloor(0.5): верх на высоте глаз (строка 100)', b.minY, 100);
}
{
  cam.set(3.5, 3.5, 0);
  let thrown = null;
  try {
    rc.render(frame, MAP_B, cam, [
      sprite(tex.SPRITE_MARKER, 3.5, 3.5), // в самой камере
      sprite(tex.SPRITE_MARKER, 3.501, 3.5), // вплотную к глазу
      sprite(tex.SPRITE_MARKER, 3.5, 3.5 + 1e-9),
      sprite(tex.SPRITE_MARKER, Number.NaN, 3.5), // NaN — не должен отравить кадр
      sprite(UNKNOWN_SPRITE_ID, 5.5, 3.5), // незаданный id текстуры
    ]);
  } catch (e) {
    thrown = e;
  }
  equal('S6 вырожденные спрайты не роняют рендер', thrown, null);
  equal(
    'S6 незаданный id текстуры → заглушка-ошибка с затемнением по дистанции',
    hex(rgb(CENTER, 100)),
    hex(pixelToRgb(shadePixel(toPixel(0xe74c3c), rc.shading.factor(2.0)))),
  );
}
{
  cam.set(3.5, 3.5, 0);
  const many = Array.from({ length: 40 }, (_, i) =>
    sprite(tex.SPRITE_MARKER, 5.5 + (i % 5) * 0.1, 2.5 + Math.floor(i / 5) * 0.25),
  );
  rc.render(frame, MAP_B, cam, many);
  const once = Array.from(frame.pixels);
  rc.render(frame, MAP_B, cam, many);
  isTrue('S7 40 перекрывающихся спрайтов: кадр воспроизводится', once.every((v, i) => v === frame.pixels[i]));
}
{
  // Сортировка по глубине, а не по прямой дистанции. A: глубина 1.0, по центру
  // (дистанция 1.0). B: глубина 0.9, вбок 0.5 — по прямой дальше (√1.06 ≈ 1.03),
  // по глубине ближе: в перекрытии должен быть виден именно B.
  isTrue('S8 пара конфликтует для сортировки по прямой дистанции', Math.hypot(0.9, 0.5) > 1, `дистанция B ${Math.hypot(0.9, 0.5).toFixed(4)} против 1.0 у A, глубина 0.9 против 1.0`);
  const blank = createTexture(64, 64, () => null);
  const white = createTexture(64, 64, () => WHITE);
  const red = createTexture(64, 64, () => 0xe74c3c);
  const flat = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: [blank, white, red] });
  cam.set(3.5, 3.5, 0);
  const centered = sprite(1, 4.5, 3.5); // A
  const aside = sprite(2, 4.4, 4.0); // B
  flat.render(frame, MAP_B, cam, [centered, aside]);
  const once = Array.from(frame.pixels);
  equal('S8 в перекрытии сверху ближний по глубине B (столбцы 200 и 266)', `${hex(rgb(200, 100))}/${hex(rgb(266, 100))}`, '0xe74c3c/0xe74c3c');
  equal('S8 …только A (столбец 50) и только B (столбец 300)', `${hex(rgb(50, 100))}/${hex(rgb(300, 100))}`, '0xffffff/0xe74c3c');
  flat.render(frame, MAP_B, cam, [aside, centered]);
  isTrue('S8 …порядок в массиве не влияет', once.every((v, i) => v === frame.pixels[i]));
}

// ============================================================================
console.log('\n== HF. Вспышка попадания (SUMWOLF-100, DESIGN §2.8) ==');
// Спрайт с попаданием (EngineSprite.flashAge моложе жизни вспышки) рисуется кадром
// вспышки вместо текселов: возраст 0 — сплошной силуэт, дальше — колормап
// семейства с дизером Байера. Стиль движку приносит точка сборки (ADR-0004);
// здесь он задан руками, а ожидаемые пиксели считаются независимо: проекция
// lodev, затемнение §2.7, L* по CIE, матрица Байера 4×4 из §2.4.
{
  const SOLID = 0xf2656b; // pelena4 (§2.1) — канон строки «Попадание по врагу»
  const FAMILY = [0x000000, 0x1c0509, 0x480c15, 0x8e1620, 0xf2656b]; // g0, pelena1..pelena4 — семейство «Урон»
  const PELENA2 = 0x480c15;
  const DARK = 0x202020;
  const LIGHT = 0x808080;
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const STYLE4 = { solid: SOLID, family: FAMILY, ticks: 4 };
  // id 0 — тёмно-серый, id 1 — светло-серый, id 2 — 4×4 (верхние два ряда светло-серые, низ прозрачен), id 3 — светящийся светло-серый.
  const textures = [
    createTexture(1, 1, () => DARK),
    createTexture(1, 1, () => LIGHT),
    createTexture(4, 4, (x, y) => (y < 2 ? DARK : null)),
    createTexture(1, 1, () => LIGHT, () => true),
  ];
  const options = { width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: textures };
  const hf = new Raycaster({ ...options, hitFlash: STYLE4 });
  const hfFrame = new FrameBuffer(W, H);
  const at = (col, row) => hfFrame.pixels[row * W + col];
  const litCount = (pixel) => {
    let n = 0;
    for (let i = 0; i < hfFrame.pixels.length; i++) if (hfFrame.pixels[i] === pixel) n++;
    return n;
  };
  /** Светлота CIE L* (sRGB → Y → L*) и ближайший по ней токен семейства; при равенстве — первый. */
  const lStar = (c) => {
    const lin = (v) => {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const y = 0.2126 * lin((c >> 16) & 255) + 0.7152 * lin((c >> 8) & 255) + 0.0722 * lin(c & 255);
    return y <= 216 / 24389 ? (24389 / 27) * y : 116 * Math.cbrt(y) - 16;
  };
  const nearest = (c) => FAMILY.reduce((best, t) => (Math.abs(lStar(t) - lStar(c)) < Math.abs(lStar(best) - lStar(c)) ? t : best), FAMILY[0]);
  const shaded = (token, depth) => shadePixel(toPixel(token), hf.shading.factor(depth));
  /** Список проверок [имя, верно]: провалившиеся перечисляются в детали. */
  const allOf = (label, checks) => {
    const failedNames = checks.filter(([, ok]) => !ok).map(([name]) => name);
    return report(failedNames.length === 0, label, failedNames.length ? `сбой: ${failedNames.slice(0, 4).join('; ')}` : `${checks.length} проверок`);
  };
  /** Пиксель центра текселя (tx, ty) спрайта 1×1 точно по взгляду с глубины depth. */
  const texelCenter = (tx, ty, depth, size) => ({
    col: Math.round(W / 2 - 0.5 - FOCAL / depth / 2 + (tx + 0.5) * (FOCAL / depth / size)),
    row: Math.round(H / 2 - FOCAL / depth / 2 + (ty + 0.5) * (FOCAL / depth / size)),
  });

  // ---------------------------------------------------------------- HF1
  const bad = [
    ['жизнь 0', { solid: SOLID, family: FAMILY, ticks: 0 }],
    ['жизнь дробная', { solid: SOLID, family: FAMILY, ticks: 1.5 }],
    ['пустое семейство', { solid: SOLID, family: [], ticks: 4 }],
  ];
  const thrownAtCreate = bad.filter(([, style]) => {
    try {
      new Raycaster({ ...options, hitFlash: style });
      return false;
    } catch {
      return true;
    }
  }).length;
  equal(`HF1 недопустимый стиль (${bad.map(([name]) => name).join(', ')}) — исключение при создании движка`, thrownAtCreate, bad.length);
  cam.set(3.5, 3.5, 0);
  hf.render(hfFrame, MAP_B, cam, [{ ...sprite(0, 5.5, 3.5), flashAge: 0 }]);
  const beforeBad = new Uint32Array(hfFrame.pixels);
  const thrownAtSet = bad.filter(([, style]) => {
    try {
      hf.setHitFlash(style);
      return false;
    } catch {
      return true;
    }
  }).length;
  hf.render(hfFrame, MAP_B, cam, [{ ...sprite(0, 5.5, 3.5), flashAge: 0 }]);
  equal(`HF1 …и при смене стиля (setHitFlash): ${bad.length} из ${bad.length}`, thrownAtSet, bad.length);
  isTrue('HF1 …после отказа прежняя вспышка цела: кадр тот же', beforeBad.every((v, i) => v === hfFrame.pixels[i]));

  // ---------------------------------------------------------------- HF2
  const plain = sprite(0, 5.5, 3.5); // глубина 2
  hf.render(hfFrame, MAP_B, cam, [plain]);
  const noFlash = new Uint32Array(hfFrame.pixels);
  const sameAsPlain = (s) => {
    hf.render(hfFrame, MAP_B, cam, s);
    return noFlash.every((v, i) => v === hfFrame.pixels[i]);
  };
  isTrue('HF2 без flashAge спрайт рисуется обычно', sameAsPlain([plain]));
  isTrue('HF2 …возраст 4 — жизнь вспышки вышла: обычно', sameAsPlain([{ ...plain, flashAge: 4 }]));
  const ages = [5, 100, 0x7fffffff, -1, Number.NaN, Number.POSITIVE_INFINITY, null, 'x', undefined];
  const odd = ages.filter((age) => !sameAsPlain([{ ...plain, flashAge: age }]));
  equal(`HF2 …и негодный возраст (${ages.length} значений: большие, отрицательный, NaN, Infinity, null, строка): обычно, без исключений`, odd.length, 0);
  hf.setHitFlash(undefined);
  isTrue('HF2 setHitFlash(undefined): вспышка выключена — спрайт с возрастом 0 рисуется обычно', sameAsPlain([{ ...plain, flashAge: 0 }]));
  hf.setHitFlash(STYLE4);

  // ---------------------------------------------------------------- HF3
  hf.render(hfFrame, MAP_B, cam, [{ ...plain, flashAge: 0 }]);
  equal('HF3 возраст 0, глубина 2: центр — сплошной pelena4 с затемнением дистанции', hex(pixelToRgb(at(CENTER, 100))), hex(pixelToRgb(shaded(SOLID, 2))));
  equal('HF3 …весь силуэт — этот токен: 124×123 пикселя, как маркер S1', litCount(shaded(SOLID, 2)), 124 * 123);
  isTrue('HF3 …вне силуэта кадр не тронут: каждый пиксель — прежний или токен силуэта', hfFrame.pixels.every((v, i) => v === noFlash[i] || v === shaded(SOLID, 2)));
  isTrue('HF3 …это не токен текстуры: сплошная заливка не зависит от рисунка', at(CENTER, 100) !== noFlash[100 * W + CENTER]);

  // ---------------------------------------------------------------- HF4
  equal('HF4 эталон колормапа: светло-серый 0x808080 → ближайший по L* — pelena4; тёмный 0x202020 — pelena2', `${hex(nearest(LIGHT))}/${hex(nearest(DARK))}`, `${hex(SOLID)}/${hex(PELENA2)}`);
  const colormap = [];
  for (const [id, token] of [[0, PELENA2], [1, SOLID], [3, SOLID]]) {
    for (const age of [1, 2, 3]) {
      hf.render(hfFrame, MAP_B, cam, [{ ...sprite(id, 5.5, 3.5), flashAge: age }]);
      colormap.push([`текстура ${id}, возраст ${age}`, at(CENTER, 100) === shaded(token, 2)]);
    }
  }
  allOf('HF4 возрасты 1–3, глубина 2: тексел — ближайший по L* токен семейства, с затемнением', colormap);

  // ---------------------------------------------------------------- HF5
  const quarter = sprite(2, 4.5, 3.5); // 4×4, глубина 1: тексел — FOCAL/4 ≈ 61.6 px
  hf.render(hfFrame, MAP_B, cam, []);
  const backdrop = new Uint32Array(hfFrame.pixels);
  const density = (age) => (STYLE4.ticks - age) / (STYLE4.ticks - 1);
  const counts = [];
  const dither = [];
  for (const age of [0, 1, 2, 3, 4]) {
    hf.render(hfFrame, MAP_B, cam, [{ ...quarter, flashAge: age }]);
    let mapped = 0;
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        const { col, row } = texelCenter(tx, ty, 1, 4);
        const actual = at(col, row);
        if (ty >= 2) {
          dither.push([`возраст ${age}: прозрачный тексел (${tx},${ty}) не тронут`, actual === backdrop[row * W + col]]);
          continue;
        }
        const isMapped = age === 0 || (BAYER[ty][tx] + 0.5) / 16 < density(age);
        if (isMapped) mapped++;
        const expected = age === 0 ? SOLID : isMapped ? PELENA2 : DARK; // возраст 0 — сплошной силуэт
        dither.push([`возраст ${age}: тексел (${tx},${ty}) ${age === 0 ? 'сплошной' : isMapped ? 'колормап' : 'свой токен'}`, actual === shaded(expected, 1)]);
      }
    }
    counts.push(mapped);
  }
  equal('HF5 спад дизером Байера 4×4: текселов колормапа из 8 по возрастам 0..3 — 8, 8, 6, 3 (1 → 2/3 → 1/3)', counts.slice(0, 4).join(','), '8,8,6,3');
  equal('HF5 …с возраста 4 — ни одного: спрайт обычный', counts[4], 0);
  allOf('HF5 …каждый тексел — ожидаемый (колормап или свой токен, с затемнением глубины 1), прозрачные не тронуты', dither);

  // ---------------------------------------------------------------- HF6
  const hall = mapFromAscii(Array.from({ length: 3 }, (_, y) => Array.from({ length: 24 }, (_, x) => (y !== 1 || x === 0 || x === 23 ? '#' : '.')).join('')));
  const far = [];
  for (const depth of [1, 4, 10]) {
    cam.set(1.5, 1.5, 0);
    hf.render(hfFrame, hall, cam, [{ ...sprite(1, 1.5 + depth, 1.5), flashAge: 0 }]);
    far.push([`глубина ${depth}`, at(CENTER, 100) === shaded(SOLID, depth)]);
  }
  allOf('HF6 вспышка затемняется по дистанции (§2.7: не светящееся ядро) — как спрайт, на 1, 4 и 10 клетках', far);
  cam.set(1.5, 1.5, 0);
  hf.render(hfFrame, hall, cam, [{ ...sprite(1, 11.5, 1.5), flashAge: 0 }]);
  isTrue('HF6 …с 10 клеток сплошная не чистый токен: темнее', at(CENTER, 100) !== toPixel(SOLID) && pixelToRgb(at(CENTER, 100)) !== SOLID);
  cam.set(1.5, 1.5, 0);
  hf.render(hfFrame, hall, cam, [sprite(3, 5.5, 1.5)]); // светящаяся текстура, без вспышки
  const glowNormal = at(CENTER, 100);
  hf.render(hfFrame, hall, cam, [{ ...sprite(3, 5.5, 1.5), flashAge: 0 }]);
  isTrue(
    'HF6 маска светящихся на кадр вспышки не действует: светящаяся текстура обычно — чистый токен (§2.7), со вспышкой — затемнённый',
    glowNormal === toPixel(LIGHT) && at(CENTER, 100) === shaded(SOLID, 4),
    `${hex(pixelToRgb(glowNormal))} → ${hex(pixelToRgb(at(CENTER, 100)))}`,
  );

  // ---------------------------------------------------------------- HF7
  const { map, door } = corridor();
  door.openness = 0;
  cam.set(1.5, 1.5, 0);
  hf.render(hfFrame, map, cam, [{ ...sprite(0, 5.0, 1.5, 0.5, 0.5, onFloor(0.5)), flashAge: 0 }]);
  equal('HF7 спрайт за закрытой дверью не вспыхивает сквозь стену (z-буфер)', litCount(shaded(SOLID, 3.5)), 0);
  door.openness = 1;
  hf.render(hfFrame, map, cam, [{ ...sprite(0, 5.0, 1.5, 0.5, 0.5, onFloor(0.5)), flashAge: 0 }]);
  isTrue('HF7 …за открытой дверью та же вспышка видна', litCount(shaded(SOLID, 3.5)) > 0, `${litCount(shaded(SOLID, 3.5))} px`);

  // ---------------------------------------------------------------- HF8
  const front = sprite(1, 4.5, 3.5); // глубина 1
  const flashingBack = { ...sprite(0, 5.5, 3.5), flashAge: 0 }; // глубина 2, целиком под ближним
  cam.set(3.5, 3.5, 0);
  const order = [[front, flashingBack], [flashingBack, front]].map((list) => {
    hf.render(hfFrame, MAP_B, cam, list);
    return at(CENTER, 100) === shaded(LIGHT, 1);
  });
  equal('HF8 вспышка не пробивает ближний спрайт (сортировка по глубине), в любом порядке в списке', order.join('/'), 'true/true');

  // ---------------------------------------------------------------- HF9
  const stub = shadePixel(toPixel(0xe74c3c), hf.shading.factor(2.0));
  const stubs = [99, -1, 2.5, Number.NaN, 'x'].map((id) => {
    cam.set(3.5, 3.5, 0);
    hf.render(hfFrame, MAP_B, cam, [{ ...sprite(id, 5.5, 3.5), flashAge: 0 }]);
    return at(CENTER, 100);
  });
  equal(`HF9 негодный id текстуры + вспышка (${[99, -1, 2.5, 'NaN', 'x'].join(', ')}): заглушка-ошибка как была — узор переживает эффект`, stubs.map((v) => String(v === stub)).join('/'), Array(5).fill('true').join('/'));

  // ---------------------------------------------------------------- HF10
  cam.set(3.5, 3.5, 0);
  hf.render(hfFrame, MAP_B, cam, [{ ...plain, flashAge: 1 }]);
  const once = new Uint32Array(hfFrame.pixels);
  hf.render(hfFrame, MAP_B, cam, [{ ...plain, flashAge: 1 }]);
  const again = hfFrame.pixels.every((v, i) => v === once[i]);
  const other = new FrameBuffer(W, H);
  new Raycaster({ ...options, hitFlash: STYLE4 }).render(other, MAP_B, cam, [{ ...plain, flashAge: 1 }]);
  isTrue('HF10 детерминизм: тот же ввод → тот же кадр; другой экземпляр движка → тот же кадр', again && once.every((v, i) => v === other.pixels[i]));

  // ---------------------------------------------------------------- HF11
  const baked = bakeHitFlash(textures, STYLE4);
  equal('HF11 bakeHitFlash: жизнь — из стиля', baked.ticks, STYLE4.ticks);
  equal('HF11 …кадр вне таблицы (id 7) и возраст вне жизни (−1, 4) → null', [baked.frame(7, 0), baked.frame(0, -1), baked.frame(0, 4)].map(String).join('/'), 'null/null/null');
  isTrue('HF11 …возраст 0 — сплошной токен силуэта, прозрачные текселы прозрачны', [0, 1].every((id) => [...baked.frame(id, 0)].every((v, i) => (textures[id].pixels[i] === 0 ? v === 0 : v === toPixel(SOLID)))));
  const single = bakeHitFlash(textures, { solid: SOLID, family: [SOLID], ticks: 4 });
  const texel = (frame, tx, ty) => frame[ty * 4 + tx];
  isTrue(
    'HF11 …семейство из одного токена: после сплошного тика силуэт дизером растворяется в свой токен',
    // Текселы первого ряда (Байер 0, 8, 2, 10) и второго (12, 4, 14, 6) по порогам 1 → 2/3 → 1/3.
    [1, 2, 3].every((age) => texel(single.frame(2, age), 0, 0) === toPixel(SOLID) && texel(single.frame(2, age), 3, 2) === 0) &&
      texel(single.frame(2, 3), 1, 0) === toPixel(DARK) && texel(single.frame(2, 3), 2, 0) === toPixel(SOLID) &&
      texel(single.frame(2, 3), 0, 1) === toPixel(DARK) && texel(single.frame(2, 3), 1, 1) === toPixel(SOLID) &&
      texel(single.frame(2, 2), 3, 1) === toPixel(SOLID) && texel(single.frame(2, 2), 0, 1) === toPixel(DARK),
  );
  const oneTick = bakeHitFlash(textures, { solid: SOLID, family: FAMILY, ticks: 1 });
  equal('HF11 …жизнь 1 тик: единственный кадр — сплошной, возраста 1 нет', `${oneTick.frame(0, 0)[0] === toPixel(SOLID)}/${oneTick.frame(0, 1)}`, 'true/null');
  const broken = [];
  for (const [, style] of bad) {
    try {
      bakeHitFlash(textures, style);
      broken.push('не бросил');
    } catch {
      broken.push('бросил');
    }
  }
  equal('HF11 …недопустимый стиль — исключение и здесь', broken.join(','), Array(bad.length).fill('бросил').join(','));
}

// ============================================================================
console.log('\n== Viewport 3D-вида (V0–V8, ADR-0005) ==');
{
  // Контракт viewport (SUMWOLF-29): 3D-вид — прямоугольник кадра, горизонт —
  // середина вида; проекция от прямоугольника не зависит (вид — окно в той же
  // проекции, не вторая камера); вне прямоугольника движок не пишет ни пикселя.
  // Без опции поведение прежнее — полный кадр 320×200 (его закрепляют секции
  // «Кадр» и «Спрайты» выше); его кадры здесь — эталон для сравнения со сдвигом.
  const VIEW_3D = view.VIEW_3D;
  const HORIZON = VIEW_3D.y + VIEW_3D.height / 2;
  const VIEW_END = VIEW_3D.y + VIEW_3D.height;
  /** Метка «здесь движок не писал»: цвет, которого сцены не дают (не токен UI). */
  const SENTINEL = toPixel(0x3366cc);
  const viewRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex, viewport: VIEW_3D });
  const viewFrame = new FrameBuffer(W, H);
  const vpx = (col, row) => viewFrame.pixels[row * W + col];

  // ---------- сцены (одни для эталона и вида) ----------
  const sp = (texture, x, y, width = 1, height = 1, vMove = 0) => ({ texture, x, y, width, height, vMove });
  const STUB = simWorld.STUB_MAP;
  const stubGrid = new GridMap(STUB.width, STUB.height, STUB.cells);
  const yard = yardMap();
  yard.doorAt(10, 4).openness = 0.6;
  const many = [];
  for (let y = 1; y < STUB.height - 1 && many.length < 16; y++) {
    for (let x = 1; x < STUB.width - 1 && many.length < 16; x++) {
      if (STUB.cells[y * STUB.width + x] === 0) many.push(sp(tex.SPRITE_ENEMY, x + 0.5, y + 0.5, 0.7, 0.75, onFloor(0.75)));
    }
  }
  const scenes = [];
  const add = (name, world, x, y, angle, sprites = []) => scenes.push({ name, world, x, y, angle, sprites });
  const scene = (name) => scenes.find((s) => s.name === name);
  add('stub-spawn', stubGrid, simWorld.PLAYER_SPAWN.x, simWorld.PLAYER_SPAWN.y, simWorld.PLAYER_SPAWN.angle, many);
  add('open', MAP_OPEN, 1.5, 1.5, 0.4, [sp(tex.SPRITE_MARKER, 2.5, 1.5)]);
  add('mapb-marker', MAP_B, 3.5, 3.5, 0, [sp(tex.SPRITE_MARKER, 5.5, 3.5)]);
  add('mapb-mix', MAP_B, 3.5, 3.5, 0, [
    sp(tex.SPRITE_ENEMY, 4.5, 3.5, 0.7, 0.75, onFloor(0.75)),
    sp(tex.SPRITE_ENEMY, 6.5, 3.5, 0.7, 0.75, onFloor(0.75)),
    sp(tex.SPRITE_ITEM, 5.5, 4.5, 0.24, 0.3, onFloor(0.3)),
    sp(tex.SPRITE_MARKER, 2.5, 3.5),
  ]);
  add('mapb-near', MAP_B, 3.5, 3.5, 0, [sp(tex.SPRITE_MARKER, 4.5, 3.5)]); // глубина 1: выше и ниже вида
  add('mapb-tall-wide', MAP_B, 3.5, 3.5, 0, [sp(UNKNOWN_SPRITE_ID, 5.5, 3.5, 4, 3, 0)]); // заглушка 4×3: шире и выше вида
  for (const openness of [0, 0.5, 1]) {
    const { map, door } = corridor();
    door.openness = openness;
    add(`corridor-door-${openness}`, map, 1.5, 1.5, 0, [sp(tex.SPRITE_ITEM, 5.0, 1.5, 0.5, 0.4, onFloor(0.4))]);
  }
  add('yard-a', yard, 2.5, 6.5, 0.35, [
    sp(tex.SPRITE_ENEMY, 6.2, 6.9, 0.7, 0.75, onFloor(0.75)),
    sp(tex.SPRITE_ENEMY, 5.0, 9.6, 0.7, 0.75, onFloor(0.75)),
    sp(tex.SPRITE_ITEM, 4.5, 7.3, 0.4, 0.3, onFloor(0.3)),
  ]);
  add('yard-b', yard, 7.5, 7.5, -0.9, [sp(tex.SPRITE_ENEMY, 9.0, 5.8, 0.7, 0.75, onFloor(0.75))]);
  add('zero-dist', corridor().map, 1, 1.5, Math.PI); // стена на нулевой дистанции
  add('in-door', corridor().map, 3.2, 1.5, 0); // камера в ячейке двери

  const drawScene = (rcInstance, frameBuf, s) => {
    cam.set(s.x, s.y, s.angle);
    rcInstance.render(frameBuf, s.world, cam, s.sprites);
  };
  const samePixels = (a, b) => a.every((v, i) => v === b[i]);
  const sameZ = (actual, expected) => Array.from(actual).every((d, i) => Object.is(d, expected[i]));
  const untouchedOutside = (frameBuf, viewport) => {
    let touched = 0;
    for (let row = 0; row < H; row++) {
      const insideRow = row >= viewport.y && row < viewport.y + viewport.height;
      for (let col = 0; col < W; col++) {
        if (insideRow && col >= viewport.x && col < viewport.x + viewport.width) continue;
        if (frameBuf.pixels[row * W + col] !== SENTINEL) touched++;
      }
    }
    return touched;
  };
  /**
   * Расхождения вида со сдвинутым кадром-эталоном. Строка горизонта считается
   * отдельно: в ней номер текселя стены (31/32) определяется округлением
   * накопления — граница текселей лежит ровно на высоте глаза (SUMWOLF-30).
   */
  function shiftMismatches(frameBuf, ref, viewport, shift) {
    const horizon = viewport.y + viewport.height / 2;
    let horizonRow = 0;
    let other = 0;
    for (let row = viewport.y; row < viewport.y + viewport.height; row++) {
      const a = row * W;
      const b = (row + shift) * W;
      const atHorizon = row === horizon;
      for (let col = viewport.x; col < viewport.x + viewport.width; col++) {
        if (frameBuf.pixels[a + col] !== ref[b + col]) {
          if (atHorizon) horizonRow++;
          else other++;
        }
      }
    }
    return { horizonRow, other };
  }

  // Эталон: полный кадр 320×200 — прежнее поведение движка (опция не задана).
  const fullFrame = new FrameBuffer(W, H);
  const sceneBase = new Map();
  for (const s of scenes) {
    drawScene(rc, fullFrame, s);
    sceneBase.set(s.name, { pixels: new Uint32Array(fullFrame.pixels), z: new Float32Array(rc.zBuffer) });
  }

  // ---------------------------------------------------------------- V0
  let opaque = true;
  for (const { pixels } of sceneBase.values()) {
    for (let i = 0; i < pixels.length; i++) {
      if ((pixels[i] >>> 24) !== 255) {
        opaque = false;
        break;
      }
    }
  }
  isTrue(`V0 без viewport — прежнее поведение: ${scenes.length} сцен покрывают весь кадр 320×200 (без прозрачных пикселей)`, opaque);
  drawScene(rc, fullFrame, { world: MAP_OPEN, x: 1.5, y: 1.5, angle: 0.4, sprites: [] });
  equal('V0 …горизонт полного кадра — середина кадра (строки 99 и 100 чёрные), как в C6', `${hex(pixelToRgb(fullFrame.pixels[99 * W]))}/${hex(pixelToRgb(fullFrame.pixels[100 * W]))}`, '0x000000/0x000000');

  // ---------------------------------------------------------------- V1
  const makeView = (viewport) =>
    new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex, viewport });
  const okCases = [
    ['вид игры 320×160', VIEW_3D],
    ['весь кадр явно', { x: 0, y: 0, width: 320, height: 200 }],
    ['низ кадра (место статусбара)', { x: 0, y: 160, width: 320, height: 40 }],
    ['1×1 в углу кадра', { x: 319, y: 199, width: 1, height: 1 }],
    ['нечётная высота', { x: 10, y: 10, width: 100, height: 101 }],
  ];
  const badCases = [
    ['дробный x', { x: 0.5, y: 0, width: 320, height: 160 }],
    ['дробная ширина', { x: 0, y: 0, width: 320.5, height: 160 }],
    ['ширина 0', { x: 0, y: 0, width: 0, height: 160 }],
    ['высота 0', { x: 0, y: 0, width: 320, height: 0 }],
    ['отрицательная ширина', { x: 0, y: 0, width: -1, height: 160 }],
    ['отрицательный y', { x: 0, y: -1, width: 320, height: 160 }],
    ['выходит вправо', { x: 300, y: 0, width: 21, height: 160 }],
    ['выходит вниз', { x: 0, y: 161, width: 320, height: 40 }],
    ['NaN', { x: Number.NaN, y: 0, width: 320, height: 160 }],
    ['строка вместо числа', { x: '0', y: 0, width: '320', height: '160' }],
  ];
  for (const [name, viewport] of okCases) {
    let thrown = null;
    try {
      makeView(viewport);
    } catch (e) {
      thrown = e;
    }
    equal(`V1 принимается: ${name}`, thrown, null);
  }
  for (const [name, viewport] of badCases) {
    let thrown = null;
    try {
      makeView(viewport);
    } catch (e) {
      thrown = e;
    }
    isTrue(`V1 отклоняется исключением: ${name}`, thrown instanceof Error, thrown ? String(thrown.message) : 'исключения нет');
  }
  const mutable = { x: 0, y: 0, width: 320, height: 160 };
  const rcMutable = makeView(mutable);
  mutable.y = 40; // ссылка осталась бы у движка — горизонт уехал бы на 20
  const rcFixed = makeView(VIEW_3D);
  drawScene(rcMutable, viewFrame, scene('stub-spawn'));
  const mutablePixels = new Uint32Array(viewFrame.pixels);
  drawScene(rcFixed, viewFrame, scene('stub-spawn'));
  isTrue('V1 движок хранит копию опции: изменение объекта после создания не влияет на кадр', samePixels(mutablePixels, viewFrame.pixels));

  // ---------------------------------------------------------------- V2
  let touched = 0;
  let transparent = 0;
  for (const s of scenes) {
    viewFrame.fill(SENTINEL);
    drawScene(viewRc, viewFrame, s);
    touched += untouchedOutside(viewFrame, VIEW_3D);
    for (let row = 0; row < VIEW_END; row++) {
      for (let col = 0; col < W; col++) if ((viewFrame.pixels[row * W + col] >>> 24) !== 255) transparent++;
    }
  }
  equal(`V2 вид 320×160: строки ${VIEW_END}..${H - 1} не тронуты ни в одной из ${scenes.length} сцен`, touched, 0);
  equal('V2 …внутри вида все пиксели непрозрачные', transparent, 0);

  // ---------------------------------------------------------------- V3
  /** Сдвиг строк: горизонт полного кадра (100) минус горизонт вида (80). */
  const SHIFT = H / 2 - HORIZON; // 20
  let other = 0;
  let zSame = true;
  for (const s of scenes) {
    drawScene(viewRc, viewFrame, s);
    const ref = sceneBase.get(s.name);
    other += shiftMismatches(viewFrame, ref.pixels, VIEW_3D, SHIFT).other;
    if (!sameZ(viewRc.zBuffer, ref.z)) zSame = false;
  }
  equal(`V3 пиксель (x, y) вида = пиксель (x, y + ${SHIFT}) кадра без viewport, ${scenes.length} сцен, кроме строки горизонта`, other, 0);
  isTrue('V3 …z-буфер по столбцам кадра совпадает до бита', zSame);

  let posesOther = 0;
  let posesHorizon = 0;
  for (let i = 0; i < 400; i++) {
    const s = {
      world: stubGrid,
      x: 1.05 + ((i * 37) % 139) / 10,
      y: 1.05 + ((i * 53) % 139) / 10,
      angle: (i / 400) * Math.PI * 2,
      sprites: i % 2 ? many : [],
    };
    drawScene(rc, fullFrame, s);
    drawScene(viewRc, viewFrame, s);
    const m = shiftMismatches(viewFrame, fullFrame.pixels, VIEW_3D, SHIFT);
    posesOther += m.other;
    posesHorizon += m.horizonRow;
  }
  equal('V3 …400 ракурсов карты-заглушки (в т.ч. изнутри стен): расхождений вне строки горизонта', posesOther, 0);
  isTrue('V3 …расхождения только в строке горизонта (80): тексель стены 31/32 — округление накопления', posesHorizon > 0, `${posesHorizon} пикселей в 400 ракурсах`);

  // Та же нестабильность есть и в полном кадре: строка 100 (прежний горизонт) —
  // смесь текселей 31 и 32, граница текселей лежит ровно на высоте глаза.
  drawScene(rc, fullFrame, { ...scene('mapb-marker'), sprites: [] });
  const stone = wallTex[tex.WALL_STONE].pixels;
  let wrongTexel = 0;
  let columns = 0;
  for (let col = 0; col < W; col++) {
    const cx = (2 * (col + 0.5)) / W - 1;
    const h = cast(MAP_B, 3.5, 3.5, 1, PLANE * cx);
    const texX = Math.min(63, Math.floor(h.along * 64));
    const factor = rc.shading.wallFactor(h.dist, h.side);
    const pixel = fullFrame.pixels[100 * W + col];
    if (pixel === shadePixel(stone[31 * 64 + texX], factor)) wrongTexel++;
    else columns++; // тексель 32 — как в идеальной геометрии
  }
  isTrue(`V3 …существующий движок, строка 100: ${wrongTexel} из 320 столбцов показывают тексель 31 вместо 32 — природа та же`, wrongTexel > 0, `тексель 32 в ${columns} столбцах`);

  // ---------------------------------------------------------------- V4
  drawScene(viewRc, viewFrame, { ...scene('open'), sprites: [] });
  const vrow = (r) => viewFrame.pixels[r * W];
  const vlum = (c) => ((c >> 16) & 255) * 3 + ((c >> 8) & 255) * 6 + (c & 255);
  const edge = viewRc.shading.factor(EYE / (HORIZON - 0.5));
  equal('V4 горизонт — середина вида: строки 79 и 80 — чёрные и непрозрачные', `${hex(pixelToRgb(vrow(HORIZON - 1)))}/${hex(pixelToRgb(vrow(HORIZON)))}`, '0x000000/0x000000');
  equal('V4 нижняя строка вида (159): пол × затемнение дистанции (focal/2)/79.5', vrow(VIEW_END - 1), shadePixel(toPixel(viewRc.style.floor), edge));
  equal('V4 верхняя строка вида (0): потолок × затемнение той же дистанции', vrow(VIEW_3D.y), shadePixel(toPixel(viewRc.style.ceiling), edge));
  isTrue('V4 пол ярче к нижнему краю: 159 > 121 > 90 (ступени затемнения)', vlum(pixelToRgb(vrow(159))) > vlum(pixelToRgb(vrow(121))) && vlum(pixelToRgb(vrow(121))) > vlum(pixelToRgb(vrow(90))));
  isTrue('V4 потолок темнее пола на симметричных строках (0/159, 60/99)', vlum(pixelToRgb(vrow(0))) < vlum(pixelToRgb(vrow(159))) && vlum(pixelToRgb(vrow(60))) < vlum(pixelToRgb(vrow(99))));
  equal('V4 строка 100 — пол, а не чернота: прежний горизонт (100) вышел из вида', vrow(100), shadePixel(toPixel(viewRc.style.floor), viewRc.shading.factor(EYE / (100.5 - HORIZON))));

  // ---------------------------------------------------------------- V5
  drawScene(viewRc, viewFrame, { ...scene('open'), sprites: [] });
  const bg = Array.from({ length: H }, (_, r) => viewFrame.pixels[r * W]); // фон без стен, по строкам вида
  drawScene(viewRc, viewFrame, { ...scene('mapb-marker'), sprites: [] });
  // Стена с 3.5: focal / 3.5 = 70.39 px, верх = 80 − 35.2 = 44.8 → колонка занимает
  // каждую задетую строку: 44..115 (в полном кадре 64..135).
  let bounds = true;
  let brokeAt = -1;
  for (let col = 0; col < W; col++) {
    if (vpx(col, 43) !== bg[43] || vpx(col, 44) === bg[44] || vpx(col, 115) === bg[115] || vpx(col, 116) !== bg[116]) {
      bounds = false;
      brokeAt = col;
      break;
    }
  }
  isTrue('V5 стена с 3.5: ровные края 44 и 115 во всех столбцах (в полном кадре 64 и 135)', bounds, brokeAt >= 0 ? `сбой в столбце ${brokeAt}` : '');
  let allSame = true;
  for (let col = 0; col < W; col++) if (Math.abs(viewRc.zBuffer[col] - 3.5) > 1e-6) allSame = false;
  isTrue('V5 …все 320 столбцов бьют в стену на одной дистанции 3.5 — лучи те же, что в полном кадре', allSame);

  // Дверь с 2.0: колонка focal / 2 = 123.2 px, верх = 18.4 → строки 18..141.
  const doorScene = scene('corridor-door-0');
  drawScene(viewRc, viewFrame, { ...doorScene, sprites: [] });
  const doorTex = wallTex[tex.DOOR_TEXTURE];
  const stoneTex = wallTex[tex.WALL_STONE];
  const expected = (texture, col, r) => {
    const cx = (2 * (col + 0.5)) / W - 1;
    const h = cast(doorScene.world, 1.5, 1.5, 1, PLANE * cx); // взгляд на восток
    const lineHeight = FOCAL / h.dist;
    const top = HORIZON - lineHeight / 2;
    const texX = Math.min(63, Math.floor(h.along * 64));
    const texY = Math.min(63, Math.max(0, Math.floor((r - top) * (64 / lineHeight)))); // верхняя частичная строка: движок берёт texPos | 0 → тексель 0
    return shadePixel(texture.pixels[texY * 64 + texX], viewRc.shading.wallFactor(h.dist, h.side));
  };
  equal('V5 закрытая дверь с 2.0: пиксель (160, 90) — тексель двери', vpx(160, 90), expected(doorTex, 160, 90));
  equal('V5 …верх колонки (строка 18)', vpx(160, 18), expected(doorTex, 160, 18));
  equal('V5 …низ колонки (строка 141)', vpx(160, 141), expected(doorTex, 160, 141));
  isTrue('V5 …и не тексель каменной стены', vpx(160, 90) !== expected(stoneTex, 160, 90));
  equal('V5 над полотном (строка 17) — потолок', vpx(160, 17) === bg[17], true);
  equal('V5 под полотном (строка 142) — пол', vpx(160, 142) === bg[142], true);

  // ---------------------------------------------------------------- V6
  const isMarker = (v, depth) => v === shadePixel(toPixel(WHITE), viewRc.shading.factor(depth));
  const findPixels = (pred) => {
    let minX = W;
    let maxX = -1;
    let minY = H;
    let maxY = -1;
    let count = 0;
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        if (pred(viewFrame.pixels[r * W + c])) {
          count++;
          if (c < minX) minX = c;
          if (c > maxX) maxX = c;
          if (r < minY) minY = r;
          if (r > maxY) maxY = r;
        }
      }
    }
    return { minX, maxX, minY, maxY, count };
  };
  viewFrame.fill(SENTINEL);
  drawScene(viewRc, viewFrame, scene('mapb-marker'));
  let b = findPixels((v) => isMarker(v, 2));
  equal('V6 маркер 1×1 с дистанции 2: столбцы 98..221 (как в полном кадре)', `${b.minX}..${b.maxX}`, '98..221');
  equal('V6 …строки 19..141: высота 123 px = focal / 2 (в полном кадре 39..161)', `${b.minY}..${b.maxY}`, '19..141');
  equal('V6 …число пикселей 124×123', b.count, 124 * 123);

  viewFrame.fill(SENTINEL);
  drawScene(viewRc, viewFrame, scene('mapb-near'));
  b = findPixels((v) => isMarker(v, 1));
  equal('V6 маркер с дистанции 1 (246 px при виде 160): строки 0..159 — обрезан сверху и снизу', `${b.minY}..${b.maxY}`, '0..159');
  isTrue('V6 …заполняет вид до краёв: 160 строк в столбце 160', Array.from({ length: VIEW_END }, (_, r) => vpx(160, r)).every((v) => isMarker(v, 1)));
  equal('V6 …под видом метка цела: низ не протёк в статусбар', untouchedOutside(viewFrame, VIEW_3D), 0);

  viewFrame.fill(SENTINEL);
  drawScene(viewRc, viewFrame, scene('mapb-tall-wide'));
  const stub2 = shadePixel(toPixel(0xe74c3c), viewRc.shading.factor(2));
  b = findPixels((v) => v === stub2);
  equal('V6 спрайт 4×3 с дистанции 2 (493×370 px): столбцы / строки', `${b.minX}..${b.maxX} / ${b.minY}..${b.maxY}`, '0..319 / 0..159');
  equal('V6 …число пикселей ровно площадь вида', b.count, W * VIEW_END);
  equal('V6 …вне вида метка', untouchedOutside(viewFrame, VIEW_3D), 0);

  viewFrame.fill(SENTINEL);
  drawScene(viewRc, viewFrame, { ...scene('mapb-marker'), sprites: [sp(tex.SPRITE_MARKER, 5.5, 3.5, 1, 0.5, onFloor(0.5))] });
  b = findPixels((v) => isMarker(v, 2));
  equal('V6 onFloor(0.5) с дистанции 2: верх на высоте глаз (80), низ на линии пола (141)', `${b.minY}..${b.maxY}`, '80..141');

  // Асимметричная текстура при обрезке: тексель считается от НЕобрезанного верха.
  // Враг 0.7×2 на высоте глаз с дистанции 2: 200 px, верх = −20 → обрезан верхом вида.
  viewFrame.fill(SENTINEL);
  const tallEnemy = { ...scene('mapb-marker'), sprites: [sp(tex.SPRITE_ENEMY, 5.5, 3.5, 0.7, 2, 0)] };
  drawScene(rc, fullFrame, tallEnemy);
  drawScene(viewRc, viewFrame, tallEnemy);
  isTrue(
    'V6 асимметричный спрайт, обрезанный верхом вида: тексель (160, 0) = тексель (160, 20) полного кадра',
    vpx(160, 0) === fullFrame.pixels[20 * W + 160] && vpx(160, 0) !== SENTINEL && vpx(160, 0) !== 0,
    `${hex(pixelToRgb(vpx(160, 0)))} против ${hex(pixelToRgb(fullFrame.pixels[20 * W + 160]))}`,
  );

  // ---------------------------------------------------------------- V7
  const vp = { x: 80, y: 20, width: 160, height: 100 }; // горизонт 70
  const winShift = H / 2 - (vp.y + vp.height / 2); // 30
  const rcWindow = makeView(vp);
  let winOther = 0;
  let winZ = true;
  let winTouched = 0;
  for (const s of scenes) {
    viewFrame.fill(SENTINEL);
    drawScene(rcWindow, viewFrame, s);
    const ref = sceneBase.get(s.name);
    winOther += shiftMismatches(viewFrame, ref.pixels, vp, winShift).other;
    winTouched += untouchedOutside(viewFrame, vp);
    for (let c = 0; c < W; c++) {
      const d = rcWindow.zBuffer[c];
      if (c >= 80 && c < 240 ? !Object.is(d, ref.z[c]) : d !== Number.POSITIVE_INFINITY) winZ = false;
    }
  }
  equal(`V7 окно 160×100 в (80, 20), горизонт 70: внутри — строки +${vp.y + vp.height / 2} кадра без viewport (${scenes.length} сцен), кроме строки горизонта`, winOther, 0);
  equal('V7 …вне окна не тронут ни один пиксель', winTouched, 0);
  isTrue('V7 …z-буфер: столбцы окна — как в полном кадре, остальные +Infinity', winZ);

  const half = { x: 0, y: 0, width: 160, height: H }; // горизонт остаётся 100
  const rcHalf = makeView(half);
  let halfOther = 0;
  for (const s of scenes) {
    viewFrame.fill(SENTINEL);
    drawScene(rcHalf, viewFrame, s);
    const ref = sceneBase.get(s.name);
    const m = shiftMismatches(viewFrame, ref.pixels, half, 0);
    halfOther += m.other + m.horizonRow;
  }
  isTrue('V7 …левая половина кадра: пиксели равны полному кадру 1:1 (горизонт тот же), правая — не тронута', halfOther === 0 && untouchedOutside(viewFrame, half) === 0);

  // ---------------------------------------------------------------- V8
  viewFrame.fill(SENTINEL);
  drawScene(viewRc, viewFrame, scene('stub-spawn'));
  const once = new Uint32Array(viewFrame.pixels);
  drawScene(viewRc, viewFrame, scene('stub-spawn'));
  const freshViewRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex, viewport: VIEW_3D });
  const freshViewFrame = new FrameBuffer(W, H, new Uint32Array(once)); // тот же фон вне вида
  drawScene(freshViewRc, freshViewFrame, scene('stub-spawn'));
  isTrue('V8 тот же ввод → тот же кадр; другой экземпляр движка → тот же кадр', samePixels(viewFrame.pixels, once) && samePixels(freshViewFrame.pixels, once));
  let baseMs = 0;
  let viewMs = 0;
  for (let i = 0; i < 100; i++) {
    drawScene(rc, fullFrame, scene('stub-spawn'));
    drawScene(viewRc, viewFrame, scene('stub-spawn'));
  }
  const frames = 600;
  let t0 = performance.now();
  for (let i = 0; i < frames; i++) drawScene(rc, fullFrame, scene('stub-spawn'));
  baseMs = (performance.now() - t0) / frames;
  t0 = performance.now();
  for (let i = 0; i < frames; i++) drawScene(viewRc, viewFrame, scene('stub-spawn'));
  viewMs = (performance.now() - t0) / frames;
  isTrue('V8 скорость: вид 320×160 + 16 спрайтов < 8 мс/кадр', viewMs < 8, `вид ${viewMs.toFixed(3)} мс/кадр, полный кадр ${baseMs.toFixed(3)} мс/кадр`);
}

// ============================================================================
console.log('\n== ISO. Изотропия проекции (SUMWOLF-27, SUMWOLF-28) ==');
// Один фокус на обеих осях (DESIGN §11.5, ADR-0005 п. 4): клетка на экране
// квадратная — грань 1×1 с 2 клеток занимает столько же строк, сколько столбцов,
// включая частичные крайние. Горизонт полного кадра — H / 2 = 100.
{
  const isoTex = createTexture(64, 64, () => 0x2b6777); // сплошная: тексел не важен, важна геометрия
  const isoRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: [isoTex, isoTex] });
  const isoFrame = new FrameBuffer(W, H);
  const isoPx = (col, row) => isoFrame.pixels[row * W + col];

  // ---------------------------------------------------------------- ISO1
  // Периметр 9×5 и одинокая стена (6, 2): её грань x = 6 — ровно 2 клетки от камеры.
  const isoMap = mapFromAscii(['#########', '#.......#', '#.....#.#', '#.......#', '#########']);
  cam.set(4.0, 2.5, 0);
  isoRc.render(isoFrame, isoMap, cam, []);
  const face = shadePixel(toPixel(0x2b6777), isoRc.shading.wallFactor(2.0, 0));
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  let count = 0;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      if (isoPx(col, row) !== face) continue;
      count++;
      if (col < minX) minX = col;
      if (col > maxX) maxX = col;
      if (row < minY) minY = row;
      if (row > maxY) maxY = row;
    }
  }
  // top = 100 − focal/4 = 38.405 → строки floor(top)..ceil(top + focal/2) − 1 = 38..161.
  equal('ISO1 грань 1×1 с 2 клеток: столбцы / строки (квадрат клетки на экране)', `${minX}..${maxX} / ${minY}..${maxY}`, '98..221 / 38..161');
  equal('ISO1 …число пикселей 124×124 — частичные крайние ряды тоже клетки стены', count, 124 * 124);

  // ---------------------------------------------------------------- ISO2
  // Верх дальней стены: первая строка колонки лежит выше верха на дробную часть,
  // шаг текселов > 1 → раньше texPos | 0 давал texY < 0 и чёрную строку
  // (SUMWOLF-28, ADR-0005 «Строка горизонта» — другой пункт, не SUMWOLF-30).
  const topTex = createTexture(64, 64, (x, y) => (y === 0 ? 0xf2f2f2 : 0x2b6777)); // тексель 0 — белый
  const topRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: [topTex, topTex] });
  const topFrame = new FrameBuffer(W, H);
  const perimeter = mapFromAscii([
    '################',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '################',
  ]);
  cam.set(1.5, 8.5, 0); // дальняя стена x = 15: перпендикулярная дистанция 13.5
  topRc.render(topFrame, perimeter, cam, []);
  const dist = 13.5;
  const lineHeight = FOCAL / dist; // 18.25 px, top = 100 − 9.13 = 90.87
  const topRow = Math.floor(100 - lineHeight / 2);
  const farFactor = topRc.shading.wallFactor(dist, 0);
  const texel0 = shadePixel(toPixel(0xf2f2f2), farFactor);
  equal('ISO2 верх дальней стены (13.5 кл): первая строка колонки', topRow, 90);
  equal('ISO2 …пиксель первой строки — тексел 0 текстуры с затемнением дистанции (не чёрная строка)', topFrame.pixels[topRow * W + CENTER], texel0);
  let badTop = 0;
  for (let col = 0; col < W; col++) {
    if (Math.abs(topRc.zBuffer[col] - dist) > 1e-3) continue; // только грань x = 15
    if (topFrame.pixels[topRow * W + col] !== texel0) badTop++;
  }
  equal('ISO2 …во всех столбцах грани x = 15: пикселей не с текселом 0', badTop, 0);
  isTrue('ISO2 …тексел 0 не чёрный даже за порогом выборки (фактор затемнения > 0)', texel0 !== 0, `фактор ${farFactor}`);
}

// ============================================================================
console.log('\n== FB. Светящиеся текселы (SUMWOLF-21, DESIGN §2.7) ==');
// Полный bright-тексел стены — токен без дистанционного затемнения и без боковой
// тени; обычный тексел той же текстуры темнеет. Токен signal «П-32» (§2.2) —
// 0x7dbb4e: тот же знак на рукаве солдата и в маяке, светится только по маске.
{
  const SIGNAL = 0x7dbb4e; // токен signal (§2.2)
  const PELENA4 = 0xf2656b; // токен pelena4 (§2.5) — глаза кукол
  const fbTex = createTexture(64, 64, () => SIGNAL, () => true); // вся текстура светится
  const plainTex = createTexture(64, 64, () => SIGNAL); // та же заливка, маски нет
  const fbRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: [fbTex, fbTex] });
  const plainRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: [plainTex, plainTex] });
  const fbFrame = new FrameBuffer(W, H);
  const pure = toPixel(SIGNAL);
  const hallEW = mapFromAscii(['######', '#....#', '#....#', '#....#', '######']);
  const hallNS = mapFromAscii(['###', '#.#', '#.#', '#.#', '###']);

  // ---------------------------------------------------------------- FB1
  // Грани E/W и N/S с одной дистанции: боковая тень не действует на светящийся.
  cam.set(2.5, 1.5, 0); // грань x = 4, дистанция 1.5
  fbRc.render(fbFrame, hallEW, cam, []);
  const pxEW = fbFrame.pixels[100 * W + CENTER];
  cam.set(1.5, 2.5, Math.PI / 2); // грань y = 4, дистанция 1.5
  fbRc.render(fbFrame, hallNS, cam, []);
  const pxNS = fbFrame.pixels[100 * W + CENTER];
  equal('FB1 светящийся тексел на грани E/W — чистый токен', pixelToRgb(pxEW), SIGNAL);
  equal('FB1 …на грани N/S — тот же чистый токен (боковая тень не действует)', pixelToRgb(pxNS), SIGNAL);
  cam.set(2.5, 1.5, 0);
  plainRc.render(fbFrame, hallEW, cam, []);
  const plainEW = pixelToRgb(fbFrame.pixels[100 * W + CENTER]);
  cam.set(1.5, 2.5, Math.PI / 2);
  plainRc.render(fbFrame, hallNS, cam, []);
  const plainNS = pixelToRgb(fbFrame.pixels[100 * W + CENTER]);
  isTrue('FB1 …без маски та же заливка темнеет и по дистанции, и по боковой тени', plainEW !== SIGNAL && plainNS !== SIGNAL && lum(plainNS) < lum(plainEW), `E/W ${plainEW.toString(16)}, N/S ${plainNS.toString(16)}`);

  // ---------------------------------------------------------------- FB2
  // За dark-far (дистанция 20 > dark-far 18): светящийся тексел — чистый токен,
  // обычный — чистый чёрный (§2.7: «дальше dark-far — чистый чёрный»).
  const farMap = mapFromAscii(Array.from({ length: 24 }, (row, y) => Array.from({ length: 24 }, (col, x) => (x === 0 || y === 0 || x === 23 || y === 23 ? '#' : '.')).join('')));
  cam.set(3.0, 12.5, 0); // дальняя стена x = 23 — 20 клеток
  fbRc.render(fbFrame, farMap, cam, []);
  equal('FB2 стена с 20 кл (за dark-far 18): светящийся тексел — чистый токен', pixelToRgb(fbFrame.pixels[100 * W + CENTER]), SIGNAL);
  plainRc.render(fbFrame, farMap, cam, []);
  equal('FB2 …та же заливка без маски — чистый чёрный', pixelToRgb(fbFrame.pixels[100 * W + CENTER]), 0);

  // ---------------------------------------------------------------- FB3
  // Глаза кукол за dark-far: текстуры assets, маска художника (ADR-0004 п. 10).
  // Кукловод — два глаза 3×3 тексела (18 светящихся текселов), у прочих нет.
  const puppeteerId = spriteTex.findIndex((t) => t.fullbright && [...t.fullbright].reduce((s, v) => s + v, 0) === 18);
  cam.set(2.5, 1.5, 0);
  rc.render(frame, MAP_OPEN, cam, [sprite(puppeteerId, 2.5 + 20, 1.5, 0.9, 0.9)]);
  let pureEyes = 0;
  let shadedEyes = 0;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      const v = pixelToRgb(px(col, row));
      if (v === PELENA4) pureEyes++;
      else if (v === pixelToRgb(shadePixel(toPixel(PELENA4), rc.shading.factor(20)))) shadedEyes++;
    }
  }
  isTrue('FB3 глаза Кукловода с 20 кл (за dark-far): в кадре есть чистый pelena4', pureEyes >= 1, `${pureEyes} px`);

  // ---------------------------------------------------------------- FB3b
  // Тот же токен на спрайте: с маской — чистый токен, без маски — затемнён
  // (флаг в данных текстуры, а не таблица «ярких цветов»; слот 0 здесь — своя
  // текстура теста, в игре слот 0 пуст).
  const eyeTex = createTexture(32, 32, () => PELENA4, () => true);
  const plainEyeTex = createTexture(32, 32, () => PELENA4);
  const pureCount = (spriteTextures) => {
    const rcLocal = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures });
    cam.set(2.5, 1.5, 0);
    rcLocal.render(frame, MAP_OPEN, cam, [sprite(0, 2.5 + 8, 1.5, 0.75, 0.75)]);
    let n = 0;
    for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) if (pixelToRgb(px(col, row)) === PELENA4) n++;
    return n;
  };
  const maskedPx = pureCount([eyeTex]);
  isTrue('FB3b спрайт с маской: чистый pelena4 с 8 кл (дистанционное затемнение не действует)', maskedPx > 0, `${maskedPx} px`);
  equal('FB3b …та же заливка без маски: чистых pelena4 нет — весь токен затемнён', pureCount([plainEyeTex]), 0);

  // ---------------------------------------------------------------- FB4
  // Знак signal на рукаве солдата не светится: тот же токен затемняется (§2.7:
  // «один и тот же токен в одном месте светится, в другом темнеет»).
  const soldierId = spriteTex.findIndex((t) => !t.fullbright && t.width === 32 && t.pixels.includes(toPixel(SIGNAL)));
  isTrue('FB4 у солдата (32×32, без маски) есть текселы signal', soldierId > 0, `слот ${soldierId}`);
  cam.set(2.5, 1.5, 0);
  rc.render(frame, MAP_OPEN, cam, [sprite(soldierId, 2.5 + 8, 1.5, 0.75, 0.75)]);
  const shaded = pixelToRgb(shadePixel(toPixel(SIGNAL), rc.shading.factor(8)));
  let pureSignal = 0;
  let shadedSignal = 0;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      const v = pixelToRgb(px(col, row));
      if (v === SIGNAL) pureSignal++;
      if (v === shaded) shadedSignal++;
    }
  }
  equal('FB4 знак signal с 8 кл: чистых текселов токена в кадре нет', pureSignal, 0);
  isTrue('FB4 …знак затемнён по дистанции (фактор 8 клеток)', shadedSignal > 0, `${shadedSignal} px × ${shaded.toString(16)}`);

  // ---------------------------------------------------------------- FB5
  // Светящийся тексел не бывает прозрачным: противоречие в данных художника —
  // исключение при создании текстуры, а не маска, которая ничего не светит.
  let threw = null;
  try {
    createTexture(8, 8, (x, y) => (x === 0 ? null : 0x101010), (x) => x === 0);
  } catch (e) {
    threw = e;
  }
  isTrue('FB5 createTexture: светящийся прозрачный тексел — исключение', threw !== null, threw ? String(threw.message).slice(0, 60) : 'не бросил');
}

// ============================================================================
console.log('\n== STB. Заглушка-ошибка и защита от плохих данных (SUMWOLF-28) ==');
// Негодный id ячейки/спрайта не роняет кадр и не рисуется «игрой»: движок рисует
// заглушку-ошибку. Плохие параметры стиля и текстур — исключением при создании,
// не молчаливой подменой. Заглушка — MISSING_TEXTURE (сплошная 0xe74c3c).
{
  const stubPx = (rcLocal, dist, side) => shadePixel(toPixel(0xe74c3c), rcLocal.shading.wallFactor(dist, side));
  /** Мир-одна-стена: id отдаётся только ячейкой (4, 2) — грань x = 4, дистанция 2. */
  const oneCell = (id) => ({ cellAt: (x, y) => (x === 4 && y === 2 ? id : 0), doorAt: () => null });
  const stubFrame = new FrameBuffer(W, H);

  // ---------------------------------------------------------------- STB1
  const badIds = [-1, 2.5, NaN, 'x'];
  const badResults = badIds.map((id) => {
    cam.set(2.0, 2.5, 0);
    rc.render(stubFrame, oneCell(id), cam, []);
    return stubFrame.pixels[100 * W + CENTER];
  });
  equal('STB1 негодный id ячейки (−1 / 2.5 / NaN / «x»): пиксель — заглушка с затемнением дистанции 2', badResults.map((v) => pixelToRgb(v)).join('/'), badIds.map(() => pixelToRgb(stubPx(rc, 2.0, 0))).join('/'));
  isTrue('STB1 …это тексел заглушки, а не фон и не чёрный', badResults.every((v) => v === stubPx(rc, 2.0, 0) && pixelToRgb(v) !== 0), pixelToRgb(badResults[0]).toString(16));

  // ---------------------------------------------------------------- STB2
  const badSpriteIds = [-1, 2.5, NaN, 'x'];
  const spriteResults = badSpriteIds.map((id) => {
    cam.set(2.0, 2.5, 0);
    rc.render(stubFrame, MAP_OPEN, cam, [{ texture: id, x: 4.0, y: 2.5, width: 1, height: 1, vMove: 0 }]);
    return stubFrame.pixels[100 * W + CENTER];
  });
  equal('STB2 негодный id текстуры спрайта (−1 / 2.5 / NaN / «x»): пиксель — заглушка', spriteResults.map((v) => pixelToRgb(v)).join('/'), badSpriteIds.map(() => pixelToRgb(shadePixel(toPixel(0xe74c3c), rc.shading.factor(2.0)))).join('/'));

  // ---------------------------------------------------------------- STB3
  const throwing = (label, fn) => {
    let err = null;
    try {
      fn();
    } catch (e) {
      err = e;
    }
    isTrue(label, err !== null, err ? String(err.message).slice(0, 70) : 'не бросил');
  };
  throwing('STB3 заглушка не 64×64 — исключение при создании движка', () => new Raycaster({ width: W, height: H, missingTexture: createTexture(32, 32, () => 1) }));
  throwing('STB3 …текстура стены не 64×64 — исключение в setTextures', () => new Raycaster({ width: W, height: H }).setTextures([createTexture(48, 48, () => 1)]));

  // ---------------------------------------------------------------- STB4
  throwing('STB4 затемнение: side-shade NaN — исключение', () => new DistanceShading(1, 18, 16, NaN));
  throwing('STB4 …side-shade Infinity — исключение', () => new DistanceShading(1, 18, 16, Infinity));
  throwing('STB4 …dark-near NaN — исключение', () => new DistanceShading(NaN, 18, 16, 0.72));
  throwing('STB4 …dark-far NaN — исключение', () => new DistanceShading(1, NaN, 16, 0.72));
  throwing('STB4 …dark-levels NaN — исключение', () => new DistanceShading(1, 18, NaN, 0.72));

  // ---------------------------------------------------------------- STB5
  // Стиль, отданный наружу, заморожен: мутация извне не разошлась бы с
  // производными (таблица ступеней, цвета строк), пересчитанными на смену стиля.
  isTrue('STB5 rc.style заморожен', Object.isFrozen(rc.style));
  let mutateErr = null;
  try {
    rc.style.floor = 0xff00ff;
  } catch (e) {
    mutateErr = e;
  }
  isTrue('STB5 …мутация стиля наружу не проходит', mutateErr !== null && rc.style.floor === STYLE.floor, mutateErr ? String(mutateErr.message).slice(0, 50) : 'не бросил');
  cam.set(3.5, 3.5, 0.7);
  rc.render(frame, MAP_B, cam, []);
  const before = Array.from(frame.pixels);
  rc.render(stubFrame, MAP_B, cam, []);
  isTrue('STB5 …кадр после неудавшейся мутации — побайтно тот же', before.every((v, i) => v === stubFrame.pixels[i]));
}

// ============================================================================
console.log('\n== Устойчивость, детерминизм, скорость ==');
const STUB = simWorld.STUB_MAP;
function allOpaque() {
  for (let i = 0; i < frame.pixels.length; i++) if ((frame.pixels[i] >>> 24) !== 255) return false;
  return true;
}
const snap = new SnapshotWorld();
snap.setMap(STUB);
{
  cam.set(simWorld.PLAYER_SPAWN.x, simWorld.PLAYER_SPAWN.y, simWorld.PLAYER_SPAWN.angle);
  const grid = new GridMap(STUB.width, STUB.height, STUB.cells);
  rc.render(frame, grid, cam, []);
  const viaGrid = Array.from(frame.pixels);
  rc.render(frame, snap, cam, []);
  isTrue('E1 адаптер снапшота sim → EngineWorld: кадр побайтно равен кадру GridMap', viaGrid.every((v, i) => v === frame.pixels[i]));
  equal('E1 cellAt: стена / пусто / вне карты', [snap.cellAt(0, 0), snap.cellAt(1, 1), snap.cellAt(99, 0)].join('/'), '1/0/0');
  equal('E1 дверей в снапшоте пока нет → null', snap.doorAt(0, 0), null);

  let broken = null;
  let finite = true;
  for (let i = 0; i < 400; i++) {
    const x = 1.05 + ((i * 37) % 139) / 10; // внутри периметра, в т.ч. в стенах
    const y = 1.05 + ((i * 53) % 139) / 10;
    const a = (i / 400) * Math.PI * 2;
    try {
      cam.set(x, y, a);
      rc.render(frame, snap, cam, []);
      if (!allOpaque()) broken = `непрозрачный пиксель при (${x}, ${y}, ${a})`;
      for (let col = 0; col < W; col++) {
        if (!Number.isFinite(rc.zBuffer[col]) || rc.zBuffer[col] <= 0) finite = false;
      }
      rc.render(frame, MAP_OPEN, cam, []);
      if (!allOpaque()) broken = `открытая карта: непрозрачный пиксель при (${x}, ${y}, ${a})`;
    } catch (e) {
      broken = String(e);
    }
  }
  equal('E2 400 ракурсов (в т.ч. изнутри стен и на открытой карте): без исключений', broken, null);
  isTrue('E2 …z-буфер замкнутой карты всюду конечный и положительный', finite);

  cam.set(1.5, 1.5, 0.7);
  const one = [sprite(tex.SPRITE_ENEMY, 3.5, 2.5)];
  rc.render(frame, snap, cam, one);
  const a1 = Array.from(frame.pixels);
  rc.render(frame, snap, cam, one);
  const same = a1.every((v, i) => v === frame.pixels[i]);
  const fresh = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex });
  const frame2 = new FrameBuffer(W, H);
  fresh.render(frame2, snap, cam, one);
  isTrue(
    'E3 детерминизм: тот же ввод → тот же кадр; другой экземпляр движка → тот же кадр',
    same && a1.every((v, i) => v === frame2.pixels[i]),
  );
}
let msPerFrame = 0;
{
  const sprites = [];
  for (let y = 1; y < STUB.height - 1 && sprites.length < 16; y++) {
    for (let x = 1; x < STUB.width - 1 && sprites.length < 16; x++) {
      if (STUB.cells[y * STUB.width + x] === 0) {
        sprites.push(sprite(tex.SPRITE_ENEMY, x + 0.5, y + 0.5, 0.7, 0.75, onFloor(0.75)));
      }
    }
  }
  for (let i = 0; i < 100; i++) {
    cam.set(1.5, 1.5, 0.3 + i * 0.002); // прогрев JIT
    rc.render(frame, snap, cam, sprites);
  }
  const frames = 600;
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    cam.set(1.5, 1.5, 0.3 + i * 0.002);
    rc.render(frame, snap, cam, sprites);
  }
  msPerFrame = (performance.now() - t0) / frames;
  isTrue('E4 скорость: 320×200 + 16 спрайтов, среднее < 8 мс/кадр', msPerFrame < 8, `${msPerFrame.toFixed(3)} мс/кадр (бюджет 16.7 мс)`);
}

// ============================================================================
// Кадры для просмотра глазами
const dumps = [];
function dump(name, frames, scale = 3) {
  const file = resolve(OUT, `${name}.png`);
  writeFileSync(file, framesToPng(frames, pixelToRgb, scale));
  dumps.push(file);
}

{
  cam.set(simWorld.PLAYER_SPAWN.x, simWorld.PLAYER_SPAWN.y, simWorld.PLAYER_SPAWN.angle);
  rc.render(frame, snap, cam, []);
  dump('stub-spawn', [frame]);
}
{
  const scenes = [];
  for (const openness of [0, 0.5, 1]) {
    const { map, door } = corridor();
    door.openness = openness;
    cam.set(1.5, 1.5, 0);
    const f = new FrameBuffer(W, H);
    rc.render(f, map, cam, [sprite(tex.SPRITE_ITEM, 5.0, 1.5, 0.5, 0.4, onFloor(0.4))]);
    scenes.push(f);
  }
  dump('doors-closed-half-open', scenes);
}
{
  // Двор: каменная кладка, металлические панели, дверь в линии стены, спрайты.
  const yard = yardMap();
  const door = yard.doorAt(10, 4);
  const first = new FrameBuffer(W, H);
  cam.set(2.5, 6.5, 0.35);
  rc.render(first, yard, cam, [
    sprite(tex.SPRITE_ENEMY, 6.2, 6.9, 0.7, 0.75, onFloor(0.75)),
    sprite(tex.SPRITE_ENEMY, 5.0, 9.6, 0.7, 0.75, onFloor(0.75)),
    sprite(tex.SPRITE_ITEM, 4.5, 7.3, 0.4, 0.3, onFloor(0.3)),
  ]);
  door.openness = 0.6;
  cam.set(7.5, 7.5, -0.9);
  rc.render(frame, yard, cam, [sprite(tex.SPRITE_ENEMY, 9.0, 5.8, 0.7, 0.75, onFloor(0.75))]);
  dump('yard', [first, frame]);
}
{
  // Вспышка попадания на настоящих спрайтах «П-32» (стиль — как у точки сборки:
  // pelena4, семейство «Урон», 4 тика): без вспышки и по возрастам 0..3.
  const SOLID = 0xf2656b;
  const FAMILY = [0x000000, 0x1c0509, 0x480c15, 0x8e1620, 0xf2656b];
  const hitRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: tex.createSpriteTextures(), hitFlash: { solid: SOLID, family: FAMILY, ticks: 4 } });
  cam.set(3.5, 3.5, 0);
  const raider = { ...sprite(1, 5.5, 3.5, 0.75, 0.75, onFloor(0.75)), flashAge: undefined };
  const scenes = [undefined, 0, 1, 2, 3, 4].map((age) => {
    const f = new FrameBuffer(W, H);
    hitRc.render(f, MAP_B, cam, age === undefined ? [raider] : [{ ...raider, flashAge: age }]);
    return f;
  });
  dump('hit-flash', scenes);
}

// ============================================================================
// DTH. Переход смерти (SUMWOLF-105, DESIGN §5.4/§5.1/§2.8/§4.9/§5.5): ядро
// death-transition.ts на настоящей цепочке Sim → CanvasRenderer.draw (+HUD,
// как в точке сборки). Блоки A–F перенесены из пробы tmp/engine-105/death.mjs
// (не коммитится) по правилам честных пинов: ожидания — числа канона (24 px,
// 36 тиков, кайма 9 тиков тремя ступенями) и независимые формулы/пиксельные
// сверки; «кадр исхода прежний» пинится детерминизмом повторного draw без
// setDeathAge, а не SHA чужого прогона.
// ============================================================================
{
  const SEED_DTH = 20261209;
  const DT_DTH = 1000 / 60;
  /** Канон: кайма «Урона» 9 тиков (§2.8), падение 24 px за --t-drop 600 мс = 36 тиков (§5.4, §5.1). */
  const RIM_TICKS = 9;
  const RISE_PX = 24;
  const DROP_TICKS = 36;
  /** Независимая формула подъёма: камера стоит, пока гаснет кайма. */
  const expectedRise = (age) => (age < 0 ? 0 : Math.min(RISE_PX, Math.round((RISE_PX * Math.max(0, age - RIM_TICKS)) / DROP_TICKS)));
  const { CanvasRenderer, frameText } = cv;
  const { Sim } = simMod;
  const { damagePlayer } = combat;
  const { P } = palette;
  /** Токены каймы «Урона» в нативном виде кадра. */
  const RIM = new Set([toPixel(P.PELENA3), toPixel(P.PELENA4)]);
  const makeCanvasStub = () => {
    const ctx = {
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
    };
    return { canvas: { width: 0, height: 0, getContext: () => ctx } };
  };
  /** Рендер как в main.ts: CanvasRenderer + HUD-оверлей, высота вида по составу. */
  const newGame = (viewHeight = 160, withOverlay = true) => {
    const { canvas } = makeCanvasStub();
    const game = new CanvasRenderer(canvas, { viewHeight });
    if (withOverlay) game.setOverlay(hud.createHudOverlay(frameText));
    return game;
  };
  const shaFrame = (pixels) => createHash('sha1').update(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)).digest('hex');
  /** Рендер снапшота в кадре-копию: возраст подаётся ДО draw, как точка сборки. */
  const shooter = (game, snap) => (age) => {
    game.setDeathAge(age);
    game.draw(snap);
    return Uint32Array.from(game.frame.pixels);
  };
  const sameFrame = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  /** a[y][x] === b[y + r][x] в прямоугольнике {x0,x1,y0,y1} кадра a. */
  const shiftedBy = (a, b, r, rect) => {
    for (let y = rect.y0; y < rect.y1; y++) {
      if (y + r < 0 || y + r >= H) return false;
      for (let x = rect.x0; x < rect.x1; x++) if (a[y * W + x] !== b[(y + r) * W + x]) return false;
    }
    return true;
  };
  /** Пиксели каймы в кадре: токены «Урона» поверх кадра без каймы (base). */
  const rimOf = (frame, base) => {
    const at = [];
    for (let i = 0; i < W * 160; i++) if (RIM.has(frame[i]) && frame[i] !== base[i]) at.push(i);
    return at;
  };
  const isSubset = (small, big) => {
    const set = new Set(big);
    return small.every((i) => set.has(i));
  };
  /** Центр кадра вне кольца каймы (12–27 px от краёв вида, §2.8). */
  const INNER = { x0: 32, x1: 288, y0: 32, y1: 128 };
  const throwsDth = (fn) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e;
    }
  };
  /** Проверки каймы по кадрам перехода: база — возраст 9 (кайма погасла, камера стоит). */
  const checkRim = (tag, frames) => {
    const n = (age) => rimOf(frames.get(age), frames.get(9)).length;
    isTrue(`${tag} кайма смертельного удара — три ступени по 3 тика: внутри ступени число точек одно`,
      [0, 2, 3, 5, 6, 8].every((age) => n(age) === n(age - (age % 3))),
      `${n(0)} / ${n(3)} / ${n(6)}`);
    isTrue(`${tag} …кайма редеет: 100 → 67 → 33 % точек (§2.8)`, n(0) > n(3) && n(3) > n(6) && n(6) > 0, `${n(0)} → ${n(3)} → ${n(6)}`);
    isTrue(`${tag} …точки поздней ступени — подмножество ранних: редеет, не мерцает (§2.8)`,
      isSubset(rimOf(frames.get(6), frames.get(9)), rimOf(frames.get(3), frames.get(9))) &&
        isSubset(rimOf(frames.get(3), frames.get(9)), rimOf(frames.get(0), frames.get(9))));
    isTrue(`${tag} …с 9-го тика каймы нет: в замороженном снапшоте она не горит вечно`, n(9) === 0, String(n(9)));
    return [n(0), n(3), n(6)];
  };
  /** Сетка «идём и стреляем» — та же, что в пробе 105. */
  const walkDth = (i) => {
    const cmds = [];
    if (i % 140 < 70) cmds.push({ kind: 'move', dir: 1 });
    const phase = i % 140;
    if (phase === 30 || phase === 31 || phase === 32) cmds.push({ kind: 'turn', dir: 1 });
    if (i % 53 === 0) cmds.push({ kind: 'fire', down: true });
    return cmds;
  };
  /**
   * Смертельный удар по оперативнику места 0 ядром урона с финалом шага тика:
   * событие playerHit пишется тиком s.tick + 1, шаг завершается инкрементом —
   * без финала событие осталось бы «из будущего» (возраст −1), каймы бы не было.
   */
  const killLead = (sim, endOfStep = true) => {
    const s = sim.s;
    const lead = s.players[0];
    damagePlayer(s, lead, 1e9, true, lead.x + 1, lead.y);
    if (endOfStep && s.outcome !== undefined) {
      s.tick += 1;
      s.events.prune(s.tick);
    }
  };

  // ── A. raid-1: гибель Ведущего, переход по возрасту ──
  const simA = new Sim(SEED_DTH, raidmap.createRaidMap(), 'scout');
  for (let i = 0; i < 80; i++) {
    for (const cmd of walkDth(i)) simA.apply(cmd);
    if (i === 50) killLead(simA);
    simA.update(DT_DTH);
  }
  const deadA = simA.getSnapshot();
  const leadA = deadA.players[deadA.leadPlayerId];
  isTrue('A0 снапшот исхода: outcome death, Ведущий погиб, hp 0', deadA.outcome === 'death' && leadA.dead === true && leadA.hp === 0, `${deadA.outcome}, тик ${deadA.tick}`);
  const hitA = deadA.events.filter((e) => e.kind === 'playerHit' && e.playerId === deadA.leadPlayerId);
  isTrue('A0 в окне журнала — смертельный playerHit Ведущего того же тика (hpLost ≥ 1): источник каймы «Урона»',
    hitA.length === 1 && hitA[0].tick === deadA.tick && hitA[0].hpLost >= 1, hitA.map((e) => `${e.kind}@${e.tick}`).join(','));
  const gameA = newGame(160, true);
  const shotA = shooter(gameA, deadA);
  // «Кадр исхода прежний» — честный пин вместо SHA чужого прогона: draw без
  // setDeathAge детерминирован и не начинает перехода (два draw подряд — бит
  // в бит; явный NO_DEATH_AGE — тот же кадр; возраст 0 — уже переход).
  const rawDraw = () => {
    gameA.draw(deadA);
    return Uint32Array.from(gameA.frame.pixels);
  };
  const rawBase = rawDraw();
  isTrue('A1 draw без setDeathAge детерминирован: два кадра исхода подряд — бит в бит', sameFrame(rawBase, rawDraw()));
  gameA.setDeathAge(-1);
  isTrue('A1 …setDeathAge(NO_DEATH_AGE) — тот же кадр: явный «перехода нет» ничего не меняет', sameFrame(rawDraw(), rawBase));
  isTrue('A1 …setDeathAge(10) кадр меняет: возраст 0 кадр не трогает (камера стоит, кайма — из события удара), первый сдвиг камеры — 1 px на 10-м тике', !sameFrame(shotA(10), rawBase) && sameFrame(shotA(0), rawBase));
  const framesA = new Map();
  framesA.set(-1, rawBase);
  for (let age = 0; age <= 60; age++) framesA.set(age, shotA(age));
  const rimA = checkRim('A2', framesA);
  isTrue('A3 первые 9 тиков (кайма) камера стоит: кадр вне кольца каймы равен кадру до перехода',
    [0, 1, 4, 8, 9].every((age) => shiftedBy(framesA.get(age), framesA.get(-1), 0, INNER)));
  isTrue('A4 подъём горизонта движка = независимая формула round(24·(age−9)/36), зажатый на 24',
    [8, 9, 10, 11, 12, 18, 27, 36, 44, 45, 46, 60, 1000].every((age) => gameA.deathTransition.rise(age) === expectedRise(age)),
    [8, 9, 10, 27, 44, 45].map((a) => `${a}:${gameA.deathTransition.rise(a)}`).join(' '));
  isTrue('A5 с 45-го тика (9 + 36) кадр стоит: полный подъём, дальше не меняется',
    sameFrame(framesA.get(45), framesA.get(60)) && sameFrame(framesA.get(45), shotA(1000)));
  isTrue('A5 кадр падения меняется: 9 ≠ 27 ≠ 45', !sameFrame(framesA.get(9), framesA.get(27)) && !sameFrame(framesA.get(27), framesA.get(45)));

  // ── A'. настоящая гибель от огня солдата (коридор, публичный API Sim) ──
  {
    const cells = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 9; x++) cells.push(y === 1 && x >= 1 && x <= 7 ? 0 : 1);
    const corridor = { ...simWorld.STUB_RAID, map: { width: 9, height: 3, cells, zones: [] }, evacPos: { x: 2.5, y: 1.5 } };
    const simF = new Sim(SEED_DTH, { ...corridor, spawns: [{ kind: 'soldier', x: 3.5, y: 1.5 }] }, 'scout');
    const gameF = newGame(160, false); // без HUD: сверка сдвига — по пикселям 3D-вида
    let snapF = simF.getSnapshot();
    gameF.draw(snapF);
    let ticksF = 0;
    while (snapF.outcome === undefined && ticksF < 4000) {
      simF.update(DT_DTH);
      snapF = simF.getSnapshot();
      gameF.draw(snapF);
      ticksF++;
    }
    const hitsF = snapF.events.filter((e) => e.kind === 'playerHit' && e.playerId === snapF.leadPlayerId);
    isTrue("A'0 солдат убил оперативника огнём через публичный API: исход death", snapF.outcome === 'death' && snapF.players[snapF.leadPlayerId].dead, `тик ${snapF.tick}, кадров до гибели ${ticksF}`);
    const lethal = hitsF[hitsF.length - 1];
    isTrue("A'0 смертельный playerHit — того же тика, что снапшот исхода (возраст 0): кайма горит с первого кадра перехода",
      hitsF.length >= 1 && lethal.tick === snapF.tick && lethal.hpLost >= 1, hitsF.map((e) => `${e.tick}:${e.hpLost}`).join(' '));
    const shotF = shooter(gameF, snapF);
    const framesF = new Map();
    for (let age = -1; age <= 60; age++) framesF.set(age, shotF(age));
    checkRim("A'2", framesF);
    // Область сверждения — левая часть 3D-вида: оружие (якорь экрана) и кайма в неё не попадают.
    const LEFT = { x0: 40, x1: 140, y0: 30, y1: 70 };
    isTrue("A'3 камера падает и на настоящей гибели: кадр возрастов 9/27/45 сдвинут вверх на 0/12/24 px",
      [9, 27, 45].every((age) => shiftedBy(framesF.get(age), framesF.get(9), expectedRise(age), LEFT)),
      [9, 27, 45].map((a) => `${a}:${expectedRise(a)}`).join(' '));
  }

  // ── B. фикстура комнаты — сдвиг горизонта пиксель-в-пиксель ──
  const cellsB = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) cellsB.push(x === 0 || y === 0 || x === 7 || y === 7 ? 1 : 0);
  const fixture = (over = {}, players = [{ ...deadA.players[deadA.leadPlayerId], x: 2.5, y: 4.5, angle: 0, pitch: 0, ...over }]) => ({
    ...deadA,
    map: { width: 8, height: 8, cells: cellsB, zones: [] },
    doors: [],
    entities: [],
    projectiles: [],
    fx: [],
    players,
    leadPlayerId: 0,
  });
  const gameB = newGame(160, false);
  const snapB = fixture();
  const shotB = shooter(gameB, snapB);
  const framesB = new Map();
  for (let age = -1; age <= 60; age++) framesB.set(age, shotB(age));
  /**
   * Пол фикстуры: строки базы (горизонт 80 — вид 160) от низа стены (108) до
   * кольца каймы (133); потолок — выше верха стены (53). Оружие — справа.
   */
  const FLOOR = { x0: 40, x1: 200, y0: 100, y1: 128 };
  const CEIL = { x0: 40, x1: 200, y0: 30, y1: 50 };
  isTrue('B1 тики 0…9 — камера стоит (фикстура): центр кадра равен кадру до перехода',
    [0, 4, 9].every((age) => shiftedBy(framesB.get(age), framesB.get(-1), 0, INNER)));
  let shiftOk = true;
  const shiftDetail = [];
  for (let age = 10; age <= 60; age++) {
    const r = expectedRise(age);
    const f = framesB.get(age);
    const base = framesB.get(9); // камера ещё стоит, кайма уже погасла
    if (!(shiftedBy(f, base, r, FLOOR) && shiftedBy(f, base, r, CEIL) && !shiftedBy(f, base, r + 1, FLOOR))) shiftOk = false;
    if ([10, 18, 27, 36, 45].includes(age)) shiftDetail.push(`${age}:${r}`);
  }
  isTrue('B2 тики 10…60: пол и потолок сдвинуты ВВЕРХ ровно на r px (r = round(24·(age−9)/36)), не r+1', shiftOk, shiftDetail.join(' '));
  isTrue('B3 с 45-го тика кадр фикстуры не меняется', sameFrame(framesB.get(45), framesB.get(60)));
  const rimB = checkRim('B4', framesB);
  isTrue('B4 кайма на пустой комнате — числа канона §2.8 (≈ 6800 → 4700 → 2300 px)',
    rimB[0] >= 6400 && rimB[0] <= 7200 && rimB[1] >= 4400 && rimB[1] <= 5000 && rimB[2] >= 2100 && rimB[2] <= 2500,
    `${rimB[0]} → ${rimB[1]} → ${rimB[2]}`);

  // ── C. Смерть без Наклона (§4.9) ──
  const shaB = (age, over) => shaFrame(shooter(newGame(160, false), fixture(over))(age));
  isTrue('C1 в переходе Наклон погибшего не применяется: кадры возраста 30 при pitch 0/+120/−190/±192 побайтно равны',
    new Set([0, 120, -190, 192, -192].map((pitch) => shaB(30, { pitch }))).size === 1);
  isTrue('C1 …и кадр исхода без перехода — от нуля, как прежде (ADR-0010 §Е.4)',
    new Set([0, 192, -192].map((pitch) => shaB(-1, { pitch }))).size === 1);
  isTrue('C1 …кадр перехода с Наклоном равен кадру перехода без Наклона', shaB(45, { pitch: 192 }) === shaFrame(framesB.get(45)));

  // ── D. Reduced motion (§5.5) ──
  const gameR = newGame(160, false);
  for (const effect of gameR.motionAware) effect.setReducedMotion(true);
  const shotR = shooter(gameR, snapB);
  isTrue('D1 --t-drop: 0ms — горизонт на полном подъёме уже с первого тика перехода',
    shiftedBy(shotR(0), framesB.get(9), 24, FLOOR) && shiftedBy(shotR(0), framesB.get(9), 24, CEIL));
  isTrue('D1 …кадр перехода не движется: возраст 0 = возраст 8 (в пределах жизни каймы)', sameFrame(shotR(0), shotR(8)));
  isTrue('D1 …и с погасшей каймой камера там же: центр кадра возраста 45 = возрасту 8', shiftedBy(shotR(45), shotR(8), 0, INNER));

  // ── E. Возраст — презентационное состояние рендера ──
  const gameE = newGame(160, false);
  const drawDead = () => {
    gameE.draw(snapB);
    return Uint32Array.from(gameE.frame.pixels);
  };
  const beforeE = drawDead(); // возраст ещё не задан
  gameE.setDeathAge(30);
  const dyingE = drawDead();
  isTrue('E0 возраст 30 в кадре погибшего — камера упала (кадры различны)', !sameFrame(dyingE, beforeE));
  const liveSnap = { ...snapB, outcome: undefined, players: [{ ...snapB.players[0], dead: false, hp: 100, anim: 'idle' }] };
  gameE.draw(liveSnap); // кадр живого Ведущего того же тика
  isTrue('E1 после кадра живого Ведущего возраст снят сам: кадр мёртвого без setDeathAge — прежний (не протекает)', sameFrame(drawDead(), beforeE));
  gameE.setDeathAge(30);
  isTrue('E1 …явный возраст после этого действует снова: кадр возраста 30 воспроизводим', sameFrame(drawDead(), dyingE));
  const mate = { ...deadA.players[deadA.leadPlayerId], id: 1, x: 3.5, y: 4.5, angle: 0, pitch: 0, dead: false, hp: 100, anim: 'idle' };
  const squadSnap = { ...fixture({}, [{ ...snapB.players[0] }, mate]), leadPlayerId: 1 };
  isTrue('E2 кадр живого Ведущего (Отряд: место 0 погиб, кадр ведёт место 1) с заданным возрастом — равен кадру без перехода',
    shaFrame(shooter(newGame(160, false), squadSnap)(30)) === shaFrame(shooter(newGame(160, false), squadSnap)(-1)));
  isTrue('E3 setDeathAge: нецелое, отрицательное (кроме NO_DEATH_AGE), NaN, ∞ — исключение',
    ['x', 1.5, -2, Number.NaN, Number.POSITIVE_INFINITY].every((v) => throwsDth(() => gameE.setDeathAge(v)) !== null));
  isTrue('E3 …NO_DEATH_AGE, без аргумента и 0 — приняты',
    throwsDth(() => gameE.setDeathAge(-1)) === null && throwsDth(() => gameE.setDeathAge()) === null && throwsDth(() => gameE.setDeathAge(0)) === null);

  // ── F. Вид 132 (кооп) ──
  const gameC = newGame(132, false);
  const shotC = shooter(gameC, snapB);
  const framesC = new Map();
  for (const age of [9, 45]) framesC.set(age, shotC(age));
  isTrue('F1 на виде 132 подъём тот же — 24 px (пиксели кадра, не доля вида)',
    shiftedBy(framesC.get(45), framesC.get(9), 24, { x0: 40, x1: 200, y0: 84, y1: 104 }) &&
      shiftedBy(framesC.get(45), framesC.get(9), 24, { x0: 40, x1: 200, y0: 30, y1: 46 }));

  dump('death-105-room', [9, 15, 21, 27, 33, 45].map((age) => ({ width: W, height: H, pixels: framesB.get(age) })), 2);
}

// ============================================================================
const failed = results.filter((r) => !r.ok);
console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено; ${msPerFrame.toFixed(3)} мс/кадр.`);
for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
console.log(`Кадры: ${dumps.map((d) => d.slice(ROOT.length + 1)).join(', ')}`);
process.exitCode = failed.length ? 1 : 0;
