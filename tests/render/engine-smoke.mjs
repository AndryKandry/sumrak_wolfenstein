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
 *  - CR: центр ядра — светящееся ядро меньше пикселя рисуется в пикселе центра
 *    своего габарита: глаза куклы ровно 2 px и весь класс ядер — в 100 % фаз на
 *    8–30 клетках; крупнее пикселя — ближайшая выборка, как прежде; за стеной,
 *    за гранью высоты и вне вида ядро не светится; на кадры вспышек правило не
 *    действует; многоцветное ядро не перекрашивается; фаза ядер не аллоцирует
 *    (SUMWOLF-372);
 *  - SEG: стены на карте с высотами и Рампами — кеш строк сегментов стареет
 *    эпохой и пересчитывается на месте (кадр и по-пиксельная глубина = свежему
 *    движку на кадр, зоны с листами и без), ключей не больше пространства
 *    «пара × высота × глаз»; double уходит из аргументов горячего пути: 0 GC
 *    при смене сдвига каждым кадром, пока рампа вне поля зрения; рампа в виду —
 *    не хуже HEAD (SUMWOLF-373); GC-замеры — дочерним процессом
 *    (tests/render/gc-core.mjs, gc-walls.mjs, semi-space 1 МБ);
 *  - GCA: адаптер спрайтов — высота тела полями, без double через границу
 *    вызова: 0 GC на 60 000 вызовов sprites() (плоская карта, Рампа, идущий
 *    тик) дочерними процессами (tests/render/gc-adapter.mjs; сценарий с
 *    идущим тиком — отдельный процесс, SUMWOLF-390) (SUMWOLF-384);
 *  - устойчивость, детерминизм, скорость.
 * Кадры для визуальной проверки складываются в tmp/engine-smoke/*.png.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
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
          // Таблица видов спрайтов (ключ → id текстуры): FB3/CR берут id по ключу.
          sprites: 'src/assets/sprites.ts',
          // Краков (Секторы высоты, рампы, зоны с листами): предел кеша стен на реальной карте (SEG5).
          krakow: 'src/sim/data/krakow-map.ts',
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
    sprites: await load('sprites'),
    krakow: await load('krakow'),
  };
}

/**
 * Замер GC — в СВЕЖЕМ дочернем процессе с --max-semi-space-size=1 на том же
 * собранном бандле (tmp/engine-smoke): методика tests/render/gc-a5.mjs и
 * A-секции смоука wiring (SUMWOLF-379). В процессе смоука счёт GC меряет и
 * адаптивный размер young generation V8, а без флага порог окна — единицы МБ
 * (слеп к утечке в десятки байт на кадр); в свежем процессе с малым semi-space
 * мера детерминирована и ловит одну аллокацию на кадр. Сценарии —
 * tests/render/gc-core.mjs (фаза ядер спрайтов), tests/render/gc-walls.mjs
 * (стены на рамповой карте) и tests/render/gc-adapter.mjs (адаптер спрайтов,
 * SUMWOLF-384): в замеряемом цикле сами проба держит только
 * объекты и Smi (накопление пикселя в переменную и литерал [] аллоцируют —
 * это были «1 GC» самого замера). Прогрев, ТРИ окна, минимум; калибровка —
 * эталон обязан ловиться в каждом окне.
 *
 * Компиляция в ребёнке — СИНХРОННАЯ (--no-concurrent-recompilation, SUMWOLF-390):
 * «0 GC» держится на том, что инлайнер TurboFan встроил вызовы с double через
 * границу (иначе V8 боксит аргументы в HeapNumber). Решение инлайнер принимает
 * по частоте места вызова и бюджету инлайнинга на МОМЕНТ компиляции, а при
 * фоновой компиляции момент плывёт с загрузкой машины и любой задержкой
 * потоков — тот же бандл в одном запуске даёт 0/0/0, в другом 48/48/47
 * или 10/10/10 во всех окнах
 * (бимодально, минимум по окнам не спасает). Синхронная компиляция ставит
 * момент по счётчику вызовов — мера снова зависит только от кода. На нулевых
 * пинах других проб (CR11, SEG4) флаг не сказывается: те же окна.
 *
 * Сбой ребёнка — не крэш родителя: вывод ребёнка идёт в деталь пина, пин
 * роняет честное число (гигиена rc, SUMWOLF-379 — образец A13 смоука wiring).
 */
/** Аргументы сценария — ПОСЛЕ пути скрипта: раньше пути node разбирает их как флаги V8. */
function gcChild(script, args = []) {
  try {
    return execFileSync(process.execPath, ['--max-semi-space-size=1', '--no-concurrent-recompilation', resolve(ROOT, 'tests/render', script), ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 240000,
    });
  } catch (e) {
    return `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
}
/** Число из строки `<NAME>=<число>` вывода ребёнка; нет — NaN (пин упадёт честно). */
const gcField = (text, name) => Number(new RegExp(`^${name}=(-?\\d+)$`, 'm').exec(text)?.[1] ?? Number.NaN);
/** Три числа строки `<NAME>=a/b/c` вывода ребёнка; нет — пусто. */
const gcWindowsOf = (text, name) => (new RegExp(`^${name}=(\\d+(?:/\\d+)*)$`, 'm').exec(text)?.[1] ?? '').split('/').filter((v) => v !== '').map(Number);
/** Эталон пойман в каждом из трёх окон — иначе минимум по окнам ослеп. */
const gcCalibrated = (text, name) => {
  const wins = gcWindowsOf(text, name);
  return wins.length === 3 && wins.every((c) => c >= 1);
};
const gcDetail = (text) => text.trim().split('\n').join('; ');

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

const { engine, tex, ids, simWorld, view, simMod, combat, raidmap, palette, cv, hud, sprites: spriteAssets, krakow } = await bundle();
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
  // Кукловод — два глаза 3×3 тексела (18 светящихся текселов). id текстуры — по
  // ключу таблицы видов: число светящихся текселов — лимит visuals, по нему
  // вид не опознаётся (с SUMWOLF-372 ядра маски считает движок).
  const puppeteerId = spriteAssets.createSpriteTable().get('puppeteer').texture;
  equal('FB3 Кукловод найден по ключу таблицы видов: два глаза 3×3 — 18 светящихся текселов', spriteTex[puppeteerId].fullbright.reduce((sum, v) => sum + v, 0), 18);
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
console.log('\n== CR. Центр ядра: светящееся ядро меньше пикселя (SUMWOLF-372, DESIGN §2.7) ==');
// До правила выборка — ближайший тексел к центру пикселя: ядро (глаз куклы 2×2,
// ядро узла, знак маяка) с дистанцией становится меньше пикселя и попадало в
// кадр, только если в его прямоугольник попадал центр пикселя, — мерцание и
// слепые полосы по дистанции (SUMWOLF-38: кукла 100 / 100 / 100 / 0 / 47 / 57 /
// 0 % положений на 8 / 11 / 14 / 16 / 18 / 22 / 30 клетках). Правило: ось, на
// которой габарит ядра меньше пикселя, — строка/столбец ЦЕНТРА габарита; ядро,
// не показанное столбцами ни одним пикселем, — ровно пиксель центра.
// Ожидания — числа правила и независимая проекция (как V-секция), а не «кадр
// движка равен кадру движка»: вид 320×160 (VIEW_3D), камера (1,5; 1,5), взгляд
// вдоль +x, открытая карта; фаза — сдвиг спрайта вбок на i/N px по экрану и
// сдвиг горизонта (Наклон) на j/N px.
{
  const VIEW = view.VIEW_3D;
  const HORIZON = VIEW.y + VIEW.height / 2;
  const table = spriteAssets.createSpriteTable();
  const textures = tex.createSpriteTextures();
  const crRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: textures, viewport: VIEW });
  const crFrame = new FrameBuffer(W, H);
  const pct = (v) => `${Math.round(v * 100)} %`;
  /** Боковой сдвиг спрайта, кл, который сдвигает его по экрану ровно на phi px на глубине D. */
  const phaseLateral = (phi, D) => phi * ((D * PLANE) / 160);
  const tokenSets = new Map();
  /** Чистые токены светящихся текселов текстуры — в int32-виде, как кадр. */
  const litTokens = (texture) => {
    let set = tokenSets.get(texture);
    if (set === undefined) {
      set = new Set();
      if (texture.fullbright !== undefined) {
        for (let i = 0; i < texture.fullbright.length; i++) if (texture.fullbright[i] !== 0) set.add(texture.pixels[i] | 0);
      }
      tokenSets.set(texture, set);
    }
    return set;
  };
  /** Независимая проекция спрайта (та же геометрия, что V-секция): размеры в px, центр, левый край, верх. */
  const project = (spec, D, lateral, shift) => {
    const wpx = (FOCAL * spec.width) / D;
    const hpx = (FOCAL * spec.height) / D;
    const centre = ((lateral / PLANE / D + 1) * W) / 2 - 0.5;
    return { wpx, hpx, centre, left: centre - wpx / 2, top: HORIZON + shift + (spec.vMove * FOCAL) / D - hpx / 2 };
  };
  /** Окно спрайта в кадре с запасом 4 px (центр ядра может лечь и в частичный краевой пиксель). */
  const windowOf = (rect) => {
    const x0 = Math.max(0, Math.floor(rect.left) - 4);
    const x1 = Math.min(W, Math.ceil(rect.left + rect.wpx) + 4);
    const y0 = Math.max(VIEW.y, Math.floor(rect.top) - 4);
    const y1 = Math.min(VIEW.y + VIEW.height, Math.ceil(rect.top + rect.hpx) + 4);
    return { x0, x1, y0, y1 };
  };
  /** Светящиеся пиксели кадра в окне спрайта и разбор «лево / право от центра спрайта» — для симметричных глаз. */
  const litOf = (texture, rect, pixels = crFrame.pixels) => {
    const tokens = litTokens(texture);
    const { x0, x1, y0, y1 } = windowOf(rect);
    const at = [];
    for (let y = y0; y < y1; y++) {
      const row = y * W;
      for (let x = x0; x < x1; x++) if (tokens.has(pixels[row + x] | 0)) at.push([x, y]);
    }
    let left = 0;
    let right = 0;
    for (const [x] of at) {
      if (x + 0.5 < rect.centre) left++;
      else right++;
    }
    return { count: at.length, left, right, at };
  };
  /** Спрайт вида на глубине D (боковой сдвиг lateral кл) — запись EngineSprite. */
  const entity = (spec, D, lateral, extra = {}) => ({ texture: spec.texture, x: 1.5 + D, y: 1.5 + lateral, width: spec.width, height: spec.height, vMove: spec.vMove, ...extra });
  /** Кадр движка: один спрайт, Наклон — сдвиг горизонта на shift px. */
  const drawOne = (rcLocal, spec, D, lateral, shift, world = MAP_OPEN, extra = {}) => {
    rcLocal.setHorizonShift(shift);
    cam.set(1.5, 1.5, 0);
    crFrame.pixels.fill(0);
    rcLocal.render(crFrame, world, cam, [entity(spec, D, lateral, extra)]);
    return project(spec, D, lateral, shift);
  };
  /** Светящиеся px спрайта в кадре crRc. */
  const shoot = (spec, D, lateral, shift, world = MAP_OPEN, extra = {}) => litOf(textures[spec.texture], drawOne(crRc, spec, D, lateral, shift, world, extra));
  /**
   * Эталон прежней выборки (до правила): пиксель светится ⇔ ближайший к центру
   * пикселя тексел светится. Независимая реализация — сколько px ядер давал
   * старый закон на той же проекции.
   */
  const nearestCount = (texture, rect) => {
    const texW = texture.width;
    const texH = texture.height;
    const mask = texture.fullbright;
    const stepX = texW / rect.wpx;
    const stepY = texH / rect.hpx;
    const x0 = Math.max(VIEW.x, Math.ceil(rect.left));
    const x1 = Math.min(VIEW.x + VIEW.width, Math.ceil(rect.left + rect.wpx));
    const y0 = Math.max(VIEW.y, Math.ceil(rect.top));
    const y1 = Math.min(VIEW.y + VIEW.height, Math.ceil(rect.top + rect.hpx));
    let count = 0;
    for (let x = x0; x < x1; x++) {
      const texX = Math.min(texW - 1, ((x + 0.5 - rect.left) * stepX) | 0);
      for (let y = y0; y < y1; y++) {
        const texY = Math.min(texH - 1, ((y + 0.5 - rect.top) * stepY) | 0);
        if (mask[texY * texW + texX] !== 0) count++;
      }
    }
    return count;
  };
  /**
   * Ансамбль равномерных фаз: N×N положений на дистанции D — сдвиг вбок на
   * i/N px × сдвиг горизонта на shiftPx + j/N px. Светящиеся px движка против
   * эталона ближайшей выборки: any / anyNearest — доля положений с хоть одним
   * px, both — с пикселем и слева, и справа от центра спрайта.
   */
  const ensemble = (spec, D, N, shiftPx = 0) => {
    const texture = textures[spec.texture];
    let any = 0;
    let anyNearest = 0;
    let both = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const lateral = phaseLateral(i / N, D);
        const rect = project(spec, D, lateral, shiftPx + j / N);
        const r = shoot(spec, D, lateral, shiftPx + j / N);
        if (r.count > 0) any++;
        if (nearestCount(texture, rect) > 0) anyNearest++;
        if (r.left > 0 && r.right > 0) both++;
        if (r.count < min) min = r.count;
        if (r.count > max) max = r.count;
      }
    }
    return { any: any / (N * N), anyNearest: anyNearest / (N * N), both: both / (N * N), min, max, n: N * N };
  };
  const span = (e) => `${e.min === e.max ? e.min : `${e.min}–${e.max}`} px`;

  // ---------------------------------------------------------------- CR1
  // Глаза куклы 2×2 (субпиксель с 11,5 кл): ровно 2 px — по глазу, оба — в
  // каждом положении с 12 по 23 кл (канон §2.7; ансамбль 16×16).
  const puppet = table.get('puppet');
  const puppeteer = table.get('puppeteer');
  const eyes = [12, 14, 16, 18, 22, 23].map((D) => ({ D, e: ensemble(puppet, D, 16) }));
  isTrue('CR1 кукла (глаза 2×2): на 12 / 14 / 16 / 18 / 22 / 23 кл глаза — ровно 2 px, оба, в 100 % фаз (слепых полос нет)',
    eyes.every(({ e }) => e.any === 1 && e.both === 1 && e.min === 2 && e.max === 2),
    eyes.map(({ D, e }) => `${D}: ${pct(e.any)}/${span(e)}`).join('  '));
  isTrue('CR1 …эталон ближайшей выборки на том же ансамбле: с 16 по 22 кл глаза не видны минимум в 20 % фаз — правило именно то, что их возвращает',
    eyes.filter(({ D }) => D >= 16 && D <= 22).every(({ e }) => e.anyNearest <= 0.8),
    eyes.map(({ D, e }) => `${D}: ${pct(e.anyNearest)}`).join('  '));
  // Предел пары глаз — разрешение кадра, не выборка (канон §2.7): центры глаз
  // разнесены на 0,094 клетки (23,1/D px); с 23,1 кл они ближе пикселя, и в
  // части фаз делят один столбец — один px вместо двух (на 30 кл, 0,77 px, —
  // примерно в четверти фаз); хоть один px — в 100 % фаз и на 44 кл.
  const far = [30, 44].map((D) => ({ D, e: ensemble(puppet, D, 24) }));
  const far30 = far[0].e;
  isTrue('CR1 …кукла на 30 кл (центры глаз 0,77 px): ровно 2 px примерно в трёх четвертях фаз (канон: один px — примерно в четверти), в остальных — один; ни нуля, ни трёх',
    far30.any === 1 && far30.min === 1 && far30.max === 2 && far30.both >= 0.7 && far30.both <= 0.85,
    `30 кл: ${pct(far30.any)} / ${span(far30)} / оба глаза ${pct(far30.both)}`);
  isTrue('CR1 …кукла на 44 кл (0,52 px): хоть один px — в 100 % фаз (канон §2.7)',
    far[1].e.any === 1 && far[1].e.min === 1 && far[1].e.max === 2,
    `44 кл: ${pct(far[1].e.any)} / ${span(far[1].e)} / оба ${pct(far[1].e.both)}`);
  const pitched = [40, -40].map((px) => ensemble(puppet, 16, 8, px));
  isTrue('CR1 …с Наклоном (сдвиг горизонта +40 и −40 px) — те же ровно 2 px в 100 % фаз: центр ядра считается от сдвинутого горизонта',
    pitched.every((e) => e.any === 1 && e.both === 1 && e.min === 2 && e.max === 2),
    pitched.map((e) => `${pct(e.any)}/${span(e)}`).join('  '));

  // ---------------------------------------------------------------- CR2
  // Граница правила: габарит ядра не меньше пикселя (кукла — до 11,5 кл) —
  // ближайшая выборка: светящиеся px совпадают с эталоном прежнего закона.
  {
    const near = [4, 6, 8, 10, 11].map((D) => {
      const N = 8;
      let same = 0;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const lateral = phaseLateral(i / N, D);
          const count = shoot(puppet, D, lateral, j / N).count;
          if (count === nearestCount(textures[puppet.texture], project(puppet, D, lateral, j / N))) same++;
        }
      }
      return { D, same, n: N * N };
    });
    isTrue('CR2 ядро не меньше пикселя (кукла на 4 / 6 / 8 / 10 / 11 кл): светящиеся px — как у ближайшей выборки, правило кадр не меняет',
      near.every(({ same, n }) => same === n),
      near.map(({ D, same, n }) => `${D}: ${same}/${n}`).join('  '));
  }

  // ---------------------------------------------------------------- CR3
  // Класс дефекта: все спрайты со светящимися ядрами видны в 100 % фаз на
  // 8…30 клетках. Квадратные ядра — ровно по пикселю на ядро.
  const CLASS = ['puppeteer', 'preacher', 'fx:preacher-jet', 'item:anomaly-node', 'projectile:ball', 'item:entry', 'item:evac'];
  const classRows = CLASS.map((key) => ({ key, cells: [8, 12, 16, 18, 22, 30].map((D) => ({ D, e: ensemble(table.get(key), D, 12) })) }));
  for (const { key, cells } of classRows) {
    console.log(`       ${key}: ${cells.map(({ D, e }) => `${D}: ${pct(e.anyNearest)} → ${pct(e.any)} (${span(e)})`).join('  ')}`);
  }
  isTrue('CR3 класс (Кукловод 3×3, Пламенный проповедник, струя, узел, Шар, оба маяка; выше — ближайшая выборка → движок): ядро есть в 100 % фаз на 8 / 12 / 16 / 18 / 22 / 30 кл',
    classRows.every(({ cells }) => cells.every(({ e }) => e.any === 1)),
    classRows.flatMap(({ key, cells }) => cells.filter(({ e }) => e.any !== 1).map(({ D }) => `${key}@${D}`)).join(' ') || 'все 100 %');
  const square = ['fx:preacher-jet', 'item:anomaly-node', 'projectile:ball'].map((key) => ({ key, cells: [14, 18, 22, 30].map((D) => ({ D, e: ensemble(table.get(key), D, 12) })) }));
  isTrue('CR3 …одно квадратное ядро 2×2 (струя, узел, Шар): ровно 1 px на 14 / 18 / 22 / 30 кл — во всех фазах',
    square.every(({ cells }) => cells.every(({ e }) => e.any === 1 && e.min === 1 && e.max === 1)),
    square.map(({ key, cells }) => `${key}: ${cells.map(({ D, e }) => `${D}:${span(e)}`).join(' ')}`).join('  '));
  const wide = [
    // Кукловод держит ровно 2 px до 34 кл (канон §2.7): центры глаз 1,02 px на 34-й.
    { name: 'Кукловод (два глаза 3×3)', cells: [22, 30, 34].map((D) => ({ D, e: ensemble(puppeteer, D, 12) })), lo: 2, hi: 2 },
    { name: 'Пламенный проповедник (три ядра 2×2)', cells: [14, 18, 22, 30].map((D) => ({ D, e: ensemble(table.get('preacher'), D, 12) })), lo: 2, hi: 3 },
  ];
  // Пламенный проповедник: глаза на 22–30 кл ближе пикселя друг к другу и сливаются в один px, печь груди — второй.
  isTrue('CR3 …Кукловод: ровно 2 px на 22 / 30 / 34 кл; Пламенный проповедник: 2–3 px (три ядра или два слитых глаза + печь) на 14…30 кл',
    wide.every(({ cells, lo, hi }) => cells.every(({ e }) => e.min >= lo && e.max <= hi)),
    wide.map(({ name, cells }) => `${name}: ${cells.map(({ D, e }) => `${D}:${span(e)}`).join(' ')}`).join('  '));
  // Маяки — тонкие неквадратные ядра: на 45 и 60 кл обе оси меньше пикселя,
  // знак держится пикселем центра (до правила — 0 % на 44 кл по пробе).
  const beacons = ['item:entry', 'item:evac'].map((key) => ({ key, cells: [44, 60].map((D) => ({ D, e: ensemble(table.get(key), D, 12) })) }));
  isTrue('CR3 …оба маяка на 44 и 60 кл (обе оси ядра меньше пикселя): знак виден в 100 % фаз',
    beacons.every(({ cells }) => cells.every(({ e }) => e.any === 1)),
    beacons.flatMap(({ key, cells }) => cells.map(({ D, e }) => `${key}@${D}: ${pct(e.anyNearest)}→${pct(e.any)}`)).join('  '));
  const damaged = ['puppet:dmg1', 'puppet:dmg2', 'puppeteer:dmg1', 'puppeteer:dmg2', 'preacher:heat1', 'preacher:heat2', 'preacher:heat3', 'preacher:dmg1', 'preacher:dmg2'];
  isTrue('CR3 …кадры ран и замаха (9 текстур с маской): ядро есть в 100 % фаз на 16 и 22 кл',
    damaged.every((key) => [16, 22].every((D) => ensemble(table.get(key), D, 8).any === 1)),
    damaged.map((key) => `${key}: ${[16, 22].map((D) => pct(ensemble(table.get(key), D, 8).any)).join('/')}`).join('  '));
  const jet = [9.5, 10, 11, 12].map((D) => ({ D, e: ensemble(table.get('fx:preacher-jet'), D, 12) }));
  // Высота ядра на 12 кл — 1,03 px: одна строка выборки (две — в редких фазах).
  isTrue('CR3 …струя (тексел 0,6×0,8 кл) на 9,5 / 10 / 11 / 12 кл: ядро у́же пикселя по горизонтали (с 9,2 кл), по вертикали — ещё нет (с 12,3 кл): центр по одной оси, строки — ближайшие, 1–2 px; в 100 % фаз (ближайшая выборка — 92 / 92 / 92 / 83 %)',
    jet.every(({ e }) => e.any === 1 && e.min === 1 && e.max <= 2),
    jet.map(({ D, e }) => `${D}: ${pct(e.anyNearest)} → ${pct(e.any)}/${span(e)}`).join('  '));

  // ---------------------------------------------------------------- CR4
  // Глаз за стеной не светится — и правилом: фаза ядер проходит тот же z-буфер
  // столбца (первая стена или дверь). Кукла на 16 кл — бывшая слепая полоса.
  {
    equal('CR4 контроль: кукла на 16 кл без стены — 2 px (глаза)', shoot(puppet, 16, 0, 0).count, 2);
    // Коридор 20×3: камера (1,5; 1,5), перегородка или дверь в (8; 1), кукла на 16 кл.
    const wall = mapFromAscii(['####################', '#.......#..........#', '####################']);
    equal('CR4 …за стеной (7 кл, коридор) — ни одного светящегося px: центр ядра не светится сквозь стену', shoot(puppet, 16, 0, 0, wall).count, 0);
    const doorway = mapFromAscii(['####################', '#.......D..........#', '####################']);
    const door = doorway.addDoor(8, 1, 'x', tex.DOOR_TEXTURE);
    door.openness = 0;
    equal('CR4 …за закрытой дверью — 0 px', shoot(puppet, 16, 0, 0, doorway).count, 0);
    door.openness = 1;
    equal('CR4 …за открытой дверью — 2 px: открытая дверь столбец не закрывает', shoot(puppet, 16, 0, 0, doorway).count, 2);
    // Приоткрытая на 0,5: полотно занимает правую половину столбцов спрайта —
    // один глаз за полотном (глубина плоскости двери ближе), второй виден.
    door.openness = 0.5;
    equal('CR4 …за приоткрытой дверью (0,5): светится один глаз — второй за полотном', shoot(puppet, 16, 0, 0, doorway).count, 1);
  }

  // ---------------------------------------------------------------- CR5
  // Границы вида: центр ядра обрезается только краями 3D-вида — частичный
  // краевой пиксель спрайта, который столбцы не обходят, ядро не теряет.
  {
    const base = shoot(puppet, 16, 0, 0);
    const yEye = base.at[0][1];
    const xR = base.at[1][0];
    const shifted = (dX, dY) => shoot(puppet, 16, phaseLateral(dX, 16), dY);
    const rightEdge = shifted(VIEW.x - xR, 0);
    const rightOut = shifted(VIEW.x - 1 - xR, 0);
    equal('CR5 правый глаз в столбце 0 вида — светится (левый уже вне вида); столбцом левее — вне вида, 0 px',
      `${rightEdge.count}/${rightEdge.at[0]?.[0]}/${rightOut.count}`, '1/0/0');
    const topEdge = shifted(0, VIEW.y - yEye);
    const topOut = shifted(0, VIEW.y - 1 - yEye);
    equal('CR5 …глаза в строке 0 вида (Наклон) — 2 px; строкой выше — вне вида, 0 px', `${topEdge.count}/${topOut.count}`, '2/0');
    // Спрайт целиком в частичном пикселе: столбцы [ceil(left); ceil(left + wpx))
    // пусты — ядро всё равно в пикселе центра.
    const tiny = { texture: puppet.texture, width: 0.02, height: 0.02, vMove: puppet.vMove };
    let empty = 0;
    let lit = 0;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const rect = drawOne(crRc, tiny, 16, phaseLateral(i / 8, 16), j / 8);
        if (Math.ceil(rect.left) >= Math.ceil(rect.left + rect.wpx) || Math.ceil(rect.top) >= Math.ceil(rect.top + rect.hpx)) empty++;
        if (litOf(textures[puppet.texture], rect).count > 0) lit++;
      }
    }
    isTrue('CR5 спрайт 0,02 кл на 16 кл (прямоугольник 0,3 px): без единого столбца или строки выборки глаза всё равно в кадре — пиксель центра',
      empty > 0 && lit === 64, `${lit}/64 положений светятся, из них ${empty} без столбцов выборки`);
    // Вырожденные данные (STB): нулевой размер и бесконечная глубина — шаг
    // выборки бесконечен; правило не превращает такой спрайт в светящуюся точку.
    let degenerate = 0;
    let threw = null;
    try {
      for (const bad of [
        { texture: puppet.texture, x: 1.5 + 16, y: 1.5, width: 0, height: 0.75, vMove: puppet.vMove },
        { texture: puppet.texture, x: 1.5 + 16, y: 1.5, width: 0.75, height: 0, vMove: puppet.vMove },
        { texture: puppet.texture, x: Number.POSITIVE_INFINITY, y: 1.5, width: 0.75, height: 0.75, vMove: puppet.vMove },
        { texture: puppet.texture, x: Number.NaN, y: 1.5, width: 0.75, height: 0.75, vMove: puppet.vMove },
      ]) {
        crRc.setHorizonShift(0);
        cam.set(1.5, 1.5, 0);
        crFrame.pixels.fill(0);
        crRc.render(crFrame, MAP_OPEN, cam, [bad]);
        // Весь вид: фон чистых токенов куклы не даёт — считать можно по всему кадру.
        degenerate += litOf(textures[puppet.texture], { left: 0, top: VIEW.y, wpx: W, hpx: VIEW.height, centre: CENTER }).count;
      }
    } catch (e) {
      threw = e;
    }
    equal('CR5 …вырожденный спрайт с маской (ширина 0, высота 0, x = ∞, NaN): без исключения и без светящихся px', `${threw === null}/${degenerate}`, 'true/0');
  }

  // ---------------------------------------------------------------- CR6
  // По-пиксельная глубина (ADR-0008 п. 16): грань высоты ближе глаза в его
  // столбце отсекает и пиксель центра — той же строкой глубины.
  {
    const zOpen = new Float32Array(W).fill(Number.POSITIVE_INFINITY);
    const pixelDepth = new Float32Array(W * H).fill(Number.POSITIVE_INFINITY);
    const depthColumns = new Uint8Array(W);
    const rect = project(puppet, 16, 0, 0);
    crRc.setHorizonShift(0);
    cam.set(1.5, 1.5, 0);
    const direct = (depth, columns, heights) => {
      crFrame.pixels.fill(0);
      crRc.sprites.draw(crFrame, cam, [entity(puppet, 16, 0)], zOpen, crRc.shading, depth, columns, heights);
      return litOf(textures[puppet.texture], rect);
    };
    const open = direct(null, null, false);
    equal('CR6 контроль: прямой вызов sprites.draw без глубины — 2 px', open.count, 2);
    for (const [x, y] of open.at) {
      pixelDepth[y * W + x] = 10; // грань на 10 клетках — ближе куклы (16)
      depthColumns[x] = 1;
    }
    equal('CR6 грань высоты в строках глаз (глубина 10 < 16): глаз не светится — по флагу столбца и на карте с высотами',
      `${direct(pixelDepth, depthColumns, false).count}/${direct(pixelDepth, null, true).count}`, '0/0');
    for (const [x, y] of open.at) pixelDepth[y * W + x] = 30; // грань дальше — не отсекает
    equal('CR6 …та же строка глубины 30 > 16: глаза светятся (2 px)', direct(pixelDepth, depthColumns, false).count, 2);
    const [xR, yR] = open.at[1];
    pixelDepth.fill(Number.POSITIVE_INFINITY);
    depthColumns.fill(0);
    pixelDepth[yR * W + xR] = 10;
    depthColumns[xR] = 1; // грань только перед правым глазом
    equal('CR6 …грань перед одним глазом: светится только левый', direct(pixelDepth, depthColumns, false).count, 1);
  }

  // ---------------------------------------------------------------- CR7
  // Кадры эффектов маски не несут: у спрайта с вспышкой попадания (hit-flash,
  // §2.8) на 16 кл чистого pelena4 нет ни в пикселе центра, ни в столбцах.
  {
    const flashRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: textures, viewport: VIEW, hitFlash: { solid: 0xf2656b, family: [0x000000, 0x1c0509, 0x480c15, 0x8e1620, 0xf2656b], ticks: 4 } });
    const PELENA4 = toPixel(0xf2656b) | 0;
    const pure = (age) => {
      const win = windowOf(drawOne(flashRc, puppet, 16, 0, 0, MAP_OPEN, age === undefined ? {} : { flashAge: age }));
      let count = 0;
      for (let y = win.y0; y < win.y1; y++) for (let x = win.x0; x < win.x1; x++) if ((crFrame.pixels[y * W + x] | 0) === PELENA4) count++;
      return count;
    };
    equal('CR7 спрайт со вспышкой попадания (возраст 0 / 1 / 2 / 3) на 16 кл: чистых pelena4 нет — фаза ядер на кадры вспышек не действует', [0, 1, 2, 3].map(pure).join('/'), '0/0/0/0');
    equal('CR7 …без вспышки тот же спрайт — 2 чистых pelena4 (глаза)', pure(undefined), 2);
  }

  // ---------------------------------------------------------------- CR8
  // Правило добавляет только пиксели ядер: кадр куклы с маской против той же
  // текстуры без маски отличается ровно в пикселях глаз.
  {
    const puppetTex = textures[puppet.texture];
    const plain = createTexture(puppetTex.width, puppetTex.height, (x, y) => {
      const pixel = puppetTex.pixels[y * puppetTex.width + x];
      return pixel === 0 ? null : pixelToRgb(pixel);
    });
    const plainRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: [plain], viewport: VIEW });
    let same = 0;
    let checked = 0;
    for (const D of [16, 22]) {
      for (let i = 0; i < 8; i++) {
        const lateral = phaseLateral(i / 8, D);
        const masked = shoot(puppet, D, lateral, 0);
        const maskedFrame = Uint32Array.from(crFrame.pixels);
        const rect = drawOne(plainRc, { ...puppet, texture: 0 }, D, lateral, 0);
        const win = windowOf(rect);
        let diff = 0;
        let eyesOnly = true;
        for (let y = win.y0; y < win.y1; y++) {
          for (let x = win.x0; x < win.x1; x++) {
            const a = maskedFrame[y * W + x] | 0;
            const b = crFrame.pixels[y * W + x] | 0;
            if (a === b) continue;
            diff++;
            // Отличие — только глаз: с маской чистый токен, без маски этот пиксель затемнён или прозрачен.
            if (!masked.at.some(([ex, ey]) => ex === x && ey === y) || litTokens(puppetTex).has(b)) eyesOnly = false;
          }
        }
        checked++;
        if (eyesOnly && diff === masked.count) same++;
      }
    }
    equal('CR8 кукла с маской против той же текстуры без маски (16 и 22 кл, по 8 фаз): кадры отличаются ровно в пикселях глаз, прочие текселы — как прежде', `${same}/${checked}`, `${checked}/${checked}`);
  }

  // ---------------------------------------------------------------- CR9
  // Где центр: ядро — один тексел в (5; 6) холста 8×8 — светится ровно в пикселе
  // ЦЕНТРА этого тексела (независимая проекция), не «где попало по фазе».
  {
    const single = createTexture(8, 8, (x, y) => (x === 5 && y === 6 ? 0xf2656b : null), (x, y) => x === 5 && y === 6);
    const twin = createTexture(8, 8, (x, y) => ((x === 1 && y === 1) || (x === 6 && y === 6) ? 0xf2656b : null), (x, y) => (x === 1 && y === 1) || (x === 6 && y === 6));
    const oneRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: [single, twin], viewport: VIEW });
    const spec = { texture: 0, width: 0.25, height: 0.25, vMove: 0 };
    let ok = 0;
    let total = 0;
    for (const D of [8, 14, 30]) {
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          const rect = drawOne(oneRc, spec, D, phaseLateral(i / 8, D), j / 8);
          const at = litOf(single, rect).at;
          // Центр тексела (5; 6): 5,5 и 6,5 текселов от края холста.
          const expected = [Math.floor(rect.left + (5.5 * rect.wpx) / 8), Math.floor(rect.top + (6.5 * rect.hpx) / 8)];
          total++;
          if (at.length === 1 && at[0][0] === expected[0] && at[0][1] === expected[1]) ok++;
        }
      }
    }
    equal('CR9 ядро из одного тексела (холст 8×8, спрайт 0,25 кл) на 8 / 14 / 30 кл: ровно 1 px — в пикселе центра тексела по независимой проекции, во всех 64 фазах на дистанцию', `${ok}/${total}`, `${total}/${total}`);
    const twinSpec = { ...spec, texture: 1 };
    equal('CR9 …два несвязных ядра-тексела на 14 кл — 2 px (по пикселю на ядро)', litOf(twin, drawOne(oneRc, twinSpec, 14, 0, 0)).count, 2);
  }

  // ---------------------------------------------------------------- CR10
  // Ядро показано столбцами — правило его не трогает: у кольца крупнее пикселя
  // дыра остаётся прозрачной (центр не подкрашивается), px — как у ближайшей
  // выборки. Тонкий крест, целиком прошедший между центрами пикселей, —
  // пиксель центра: ядро не исчезает ни в одном положении.
  {
    const ring = (x, y) => x >= 0 && x < 7 && y >= 0 && y < 7 && !(x >= 2 && x <= 4 && y >= 2 && y <= 4);
    const cross = (x, y) => x === 4 || y === 4;
    const ringTex = createTexture(7, 7, (x, y) => (ring(x, y) ? 0x7dbb4e : null), ring);
    const crossTex = createTexture(9, 9, (x, y) => (cross(x, y) ? 0x7dbb4e : null), cross);
    const shapeRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: [ringTex, crossTex], viewport: VIEW });
    const spec = { texture: 0, width: 1, height: 1, vMove: 0 };
    cam.set(1.5, 1.5, 0);
    shapeRc.setHorizonShift(0);
    shapeRc.render(crFrame, MAP_OPEN, cam, []); // фон без спрайта
    const background = Uint32Array.from(crFrame.pixels);
    const rect = drawOne(shapeRc, spec, 60, 0, 0);
    equal('CR10 кольцо 7×7 на 60 кл (габарит 29 px, правило активно): пиксели — как у ближайшей выборки, столбцы ядро уже показали', litOf(ringTex, rect).count, nearestCount(ringTex, rect));
    // Прозрачные текселы дыры в кадре — фон, пиксель в пиксель: центр ядра не подкрашен.
    const win = windowOf(rect);
    const step = 7 / rect.wpx;
    let hole = 0;
    let painted = 0;
    for (let y = Math.max(VIEW.y, Math.ceil(rect.top)); y < Math.min(VIEW.height, Math.ceil(rect.top + rect.hpx)); y++) {
      for (let x = Math.max(0, Math.ceil(rect.left)); x < Math.min(W, Math.ceil(rect.left + rect.wpx)); x++) {
        const texY = Math.min(6, ((y + 0.5 - rect.top) * step) | 0);
        const texX = Math.min(6, ((x + 0.5 - rect.left) * step) | 0);
        const texel = ringTex.pixels[texY * 7 + texX];
        if (texel !== 0) continue;
        hole++;
        if ((crFrame.pixels[y * W + x] | 0) !== (background[y * W + x] | 0)) painted++;
      }
    }
    isTrue('CR10 …дыра кольца прозрачна: все её пиксели показывают фон, центром ядра не подкрашены', hole >= 2 && painted === 0, `${hole} px дыры, подкрашено ${painted}`);
    let any = 0;
    let anyNearest = 0;
    const N = 12;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const lateral = phaseLateral(i / N, 36);
        const far = drawOne(shapeRc, { ...spec, texture: 1 }, 36, lateral, j / N);
        if (litOf(crossTex, far).count > 0) any++;
        if (nearestCount(crossTex, far) > 0) anyNearest++;
      }
    }
    isTrue('CR10 крест 9×9 (линия 1 тексел, 0,75 px) на 36 кл: ближайшая выборка теряет его в части фаз, движок показывает во всех — пиксель центра',
      any === N * N && anyNearest < N * N,
      `движок ${any}/${N * N}, ближайшая выборка ${anyNearest}/${N * N}`);
  }

  // Кадр для просмотра глазами: класс ядер, строки — вид, ряды — 16 / 22 / 30 кл,
  // в ряду три фазы (сдвиг вбок 0 / ⅓ / ⅔ px). Кроп 24×24 вокруг верха спрайта.
  {
    const SIZE = 24;
    const COLS = 9;
    const keys = ['puppet', 'puppeteer', 'preacher', 'fx:preacher-jet', 'item:anomaly-node', 'projectile:ball', 'item:entry', 'item:evac'];
    const sheet = new Uint32Array((COLS * (SIZE + 1)) * (keys.length * (SIZE + 1)));
    keys.forEach((key, row) => {
      const spec = table.get(key);
      [16, 22, 30].forEach((D, block) => {
        [0, 1 / 3, 2 / 3].forEach((phi, col) => {
          const rect = drawOne(crRc, spec, D, phaseLateral(phi, D), 0);
          const cx = Math.round(rect.centre);
          const cy = Math.round(rect.top + rect.hpx * 0.3);
          const ox = (block * 3 + col) * (SIZE + 1);
          const oy = row * (SIZE + 1);
          for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
              const sx = cx - 12 + x;
              const sy = cy - 12 + y;
              if (sx < 0 || sy < 0 || sx >= W || sy >= VIEW.height) continue;
              sheet[(oy + y) * COLS * (SIZE + 1) + ox + x] = crFrame.pixels[sy * W + sx];
            }
          }
        });
      });
    });
    const file = resolve(OUT, 'core-centre.png');
    writeFileSync(file, framesToPng([{ width: COLS * (SIZE + 1), height: keys.length * (SIZE + 1), pixels: sheet }], pixelToRgb, 4));
    console.log(`  (кадр: ${file.slice(ROOT.length + 1)})`);
  }

  // ---------------------------------------------------------------- CR11
  // Без аллокаций в цикле (SUMWOLF-28): фаза ядер идёт по переиспользуемым
  // таблицам ядер. Замер — дочерний процесс tests/render/gc-core.mjs (gcChild):
  // SpriteRenderer.draw на 7 спрайтах с ядрами (субпиксельные фазы меняются
  // каждый кадр), 300 000 кадров × 3 окна, semi-space 1 МБ — порог около
  // 3,5 Б/кадр. Замер — последним в секции: пины, читающие вид, идут до него.
  {
    const out = gcChild('gc-core.mjs');
    isTrue('CR11 калибровка метода (дочерний процесс, semi-space 1 МБ): эталон 16 Б/кадр × 300 000 ловится в каждом из трёх окон', gcCalibrated(out, 'GCC_ETALON'), `окна эталона ${gcWindowsOf(out, 'GCC_ETALON').join('/') || '—'} GC`);
    equal('CR11 фаза ядер не аллоцирует: 300 000 кадров × 3 окна, 7 спрайтов с ядрами (субпиксельные фазы каждый кадр) — минимум по окнам 0 GC', gcField(out, 'GCC_GC'), 0);
    console.log(`     (окна GC: ${gcWindowsOf(out, 'GCC_WINDOWS').join('/') || gcDetail(out)})`);
  }

  // ---------------------------------------------------------------- CR12
  // Многоцветное ядро (защита будущего): фаза ядер берёт тексел ТОЙ ЖЕ выборки
  // и не перекрашивает ядро, показанное столбцами. Ядро 4×4: левая половина
  // текселов pelena4, правая — signal.
  {
    const A = 0xf2656b; // pelena4
    const B = 0x7dbb4e; // signal
    const inCore = (x, y) => x >= 6 && x < 10 && y >= 6 && y < 10;
    const two = createTexture(16, 16, (x, y) => (inCore(x, y) ? (x < 8 ? A : B) : null), inCore);
    const twoRc = new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, spriteTextures: [two], viewport: VIEW });
    const tokenA = toPixel(A) | 0;
    const tokenB = toPixel(B) | 0;
    /** Пиксели обеих красок ядра в окне спрайта: {a, b}. */
    const paints = (rect) => {
      const { x0, x1, y0, y1 } = windowOf(rect);
      let a = 0;
      let b = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const value = crFrame.pixels[y * W + x] | 0;
          if (value === tokenA) a++;
          else if (value === tokenB) b++;
        }
      }
      return { a, b };
    };
    // Вблизи (тексел ≥ 1 px): каждая краска — в тех пикселях, что даёт
    // ближайшая выборка по её текселам; фаза ядер ничего не перекрашывает.
    {
      const spec = { texture: 0, width: 0.5, height: 0.5, vMove: 0 };
      const D = 6;
      const N = 8;
      let same = 0;
      let detail = '';
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const rect = drawOne(twoRc, spec, D, phaseLateral(i / N, D), j / N);
          const got = paints(rect);
          // Эталон по краскам: столбцы texX ∈ {6; 7} → A, ∈ {8; 9} → B; строки texY ∈ 6…9.
          const stepX = 16 / rect.wpx;
          const stepY = 16 / rect.hpx;
          const texX = (x) => Math.min(15, ((x + 0.5 - rect.left) * stepX) | 0);
          const texY = (y) => Math.min(15, ((y + 0.5 - rect.top) * stepY) | 0);
          let colsA = 0;
          let colsB = 0;
          let rows = 0;
          for (let x = Math.max(VIEW.x, Math.ceil(rect.left)); x < Math.min(W, Math.ceil(rect.left + rect.wpx)); x++) {
            const t = texX(x);
            if (t === 6 || t === 7) colsA++; // левая половина ядра — pelena4
            else if (t === 8 || t === 9) colsB++; // правая — signal
          }
          for (let y = Math.max(VIEW.y, Math.ceil(rect.top)); y < Math.min(VIEW.height, Math.ceil(rect.top + rect.hpx)); y++) if (texY(y) >= 6 && texY(y) < 10) rows++;
          if (got.a === colsA * rows && got.b === colsB * rows) same++;
          else if (detail === '') detail = `фаза ${i}/${j}: движок ${got.a}+${got.b}, эталон ${colsA * rows}+${colsB * rows}`;
        }
      }
      isTrue('CR12 многоцветное ядро 4×4 вблизи (6 кл, 64 фазы): обе краски — по пикселям ближайшей выборки, фаза ядер ничего не перекрашивает', same === N * N && detail === '', `${same}/${N * N} ${detail}`);
    }
    // Субпиксель по обеим осям (40 кл: ядро 0,77 px): ровно один пиксель; если
    // столбцы показали правую (signal) краску — она и остаётся, центра-тексел
    // (pelena4, ближний к центру с меньшим индексом) её не подменяет.
    {
      const spec = { texture: 0, width: 0.5, height: 0.5, vMove: 0 };
      const D = 40;
      const N = 12;
      let single = 0;
      let sawA = 0;
      let sawB = 0;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const got = paints(drawOne(twoRc, spec, D, phaseLateral(i / N, D), j / N));
          if (got.a + got.b === 1) single++;
          if (got.a > 0) sawA++;
          if (got.b > 0) sawB++;
        }
      }
      isTrue('CR12 …то же ядро субпиксельно по обеим осям (40 кл, 144 фазы): ровно 1 px, и в части фаз — signal: показанное столбцами ядро центровой краской не перекрашивается', single === N * N && sawA > 0 && sawB > 0, `${single}/${N * N} кадров по 1 px; pelena4 в ${sawA}, signal в ${sawB}`);
    }
    // Одна ось субпиксельна (спрайт 0,25×0,5: ядро 0,77 × 1,54 px на 20 кл): центр
    // по горизонтали, строки — ближайшие; все пиксели кадра — одной краски
    // (тексел одного столбца выборки), 1–2 px.
    {
      const spec = { texture: 0, width: 0.25, height: 0.5, vMove: 0 };
      const D = 20;
      const N = 12;
      let ok = 0;
      let detail = '';
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const got = paints(drawOne(twoRc, spec, D, phaseLateral(i / N, D), j / N));
          const total = got.a + got.b;
          if (total >= 1 && total <= 2 && (got.a === 0 || got.b === 0)) ok++;
          else if (detail === '') detail = `фаза ${i}/${j}: ${got.a}+${got.b}`;
        }
      }
      isTrue('CR12 …ядро субпиксельно по одной оси (20 кл, 144 фазы): 1–2 px одной краски — цвет строк несёт тот же столбец выборки', ok === N * N, `${ok}/${N * N} ${detail}`);
    }
  }
}

// ============================================================================
console.log('\n== SPR. Доля подписи ближника Скар’ло Дей — треть впритык (art v1.5.27 §2.6) ==');
// Доля подписи ближника Скар’ло Дей — треть впритык, ЗАКРЕПЛЕНА ПИНОМ
// (art v1.5.27 §2.6: «доля закрепляется пином смоука, правки кадров ближника —
// с перемером»): сталь `g5`–`g8` (булава, шлем-ведро, наруч, поножи) в живом
// базовом кадре — 34,1 % силуэта (160/469; DESIGN §2.6, строка «Ближник
// Скар’ло Дей», и комментарий кадров в sprites.ts). Пин держит ОБА числа, а
// не только процент: ни правка кадров, ни смена палитры не проскочит молча.
// Доли остальных врагов §2.6 — строки той же таблицы (доля — не [К]-число,
// границы принадлежат арту); закреплена та, что держит треть впритык.
{
  const bruiser = spriteAssets.createSpriteTable().get('skarlo-bruiser');
  const bruiserTex = tex.createSpriteTextures()[bruiser.texture];
  const steelTokens = new Set([palette.P.G5, palette.P.G6, palette.P.G7, palette.P.G8]);
  let steel = 0;
  let silhouette = 0;
  for (const pixel of bruiserTex.pixels) {
    if (pixel === 0) continue; // тексел за силуэтом (art: «.»)
    silhouette++;
    if (steelTokens.has(pixelToRgb(pixel))) steel++;
  }
  equal('SPR доля подписи ближника Скар’ло Дей (сталь g5–g8 / силуэт, живой базовый кадр) — 160/469 = 34,1 %: треть впритык', `${steel}/${silhouette}`, '160/469');
}

// ============================================================================
console.log('\n== SEG. Стены на карте с высотами и Рампами: кеш строк сегментов in-place, без аллокаций (SUMWOLF-373) ==');
// Кеш цветов и глубин строк небазовых сегментов раньше очищался на каждую смену
// сдвига горизонта (Наклон взгляда — каждый кадр) и отводил заново все таблицы.
// Теперь смена лишь старит записи эпохой: запись прошлой эпохи пересчитывается
// НА МЕСТЕ, когда ключ снова нужен. Эталон корректности — СВЕЖИЙ движок на кадр
// (никакого переиспользования): кадры обязаны совпадать бит в бит при любой
// истории сдвигов, стилей и высот глаз. Здесь же — вторая находка задачи: на
// рамповой карте столбцы спрашивали непрерывную высоту пола с double-аргументами
// на каждой клетке (бокс на границе вызова — ~100 КБ мусора на кадр на Кракове,
// 770 сборок за 6000 кадров независимо от Наклона); теперь целые вопросы миру,
// double — только рамповым клеткам.
{
  const VIEW = view.VIEW_3D;
  const SW = 26;
  const SH = 5;
  // Коридор вдоль x: рампа 0→6 в клетках (6..7), пол 6 до x = 16, потолок 12
  // с x = 13 до 15, спуск на пол 3 с x = 16; зоны A (x < 13) и B (x ≥ 13).
  const cells = [];
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) cells.push(y === 0 || y === SH - 1 || x === 0 || x === SW - 1 ? 1 : 0);
  const floorH = new Uint8Array(SW * SH);
  const ceilH = new Uint8Array(SW * SH).fill(16);
  const fill = (array, x0, x1, value) => {
    for (let y = 1; y < SH - 1; y++) for (let x = x0; x < x1; x++) array[y * SW + x] = value;
  };
  fill(floorH, 8, 16, 6);
  fill(floorH, 16, SW - 1, 3);
  fill(ceilH, 13, 16, 12);
  const RAMP = { axis: 'x', from: 0, to: 6, x: 6, y: 1, w: 2, h: SH - 2 };
  const rampId = new Uint8Array(SW * SH);
  for (let y = RAMP.y; y < RAMP.y + RAMP.h; y++) for (let x = RAMP.x; x < RAMP.x + RAMP.w; x++) rampId[y * SW + x] = 1;
  const segMap = { width: SW, height: SH, cells, zones: [{ zone: 'A', rects: [{ x: 0, y: 0, w: 13, h: SH }] }, { zone: 'B', rects: [{ x: 13, y: 0, w: SW - 13, h: SH }] }], floorH, ceilH, rampId, ramps: [RAMP] };
  // Зона B — с ЛИСТАМИ пола и потолка (§2.5.3): её сегменты и грани идут
  // per-pixel casting'ом (blitSheetSegment / blitSheetFace) с глубинами строк
  // ИЗ ТОГО ЖЕ КЕША (segmentDepthRows) — в SEG1 сверяются и пиксели, и
  // по-пиксельная глубина кадра. Зона A — сплошные токены: плоские цвета строк.
  const SHEET_FLOOR = createTexture(64, 64, (x, y) => 0x30503a + ((x * 5 + y * 3) & 0x1f) * 0x010001);
  const SHEET_CEIL = createTexture(64, 64, (x, y) => 0x2a3038 + ((x * 7 ^ y * 11) & 0x0f) * 0x000101);
  const ZONES = [
    { zone: 'A', floor: 0x3a4a3a, ceiling: 0x202830 },
    { zone: 'B', floor: 0x4a3a30, ceiling: 0x302820, floorSheet: SHEET_FLOOR, ceilingSheet: SHEET_CEIL },
  ];
  const segWorld = new SnapshotWorld(new Map(), ZONES);
  segWorld.setMap(segMap);
  const STYLE_B = { ...STYLE, floor: 0x2a2020, ceiling: 0x171214, darkFar: 24 };
  const makeRc = () => new Raycaster({ width: W, height: H, style: STYLE, missingTexture: MISSING_TEXTURE, textures: wallTex, spriteTextures: spriteTex, viewport: VIEW, zoneStyles: ZONES });
  const frameA = new FrameBuffer(W, H);
  const frameB = new FrameBuffer(W, H);
  const camSeg = new Camera();
  const SHIFTS = Array.from({ length: 37 }, (_, i) => -Math.round((24 * i) / 36));
  // Непрерывная высота под точкой — контрактной ЗАПИСЬЮ (EngineWorld.
  // floorHeightAtPoint, SUMWOLF-383): точка — поля x/y, ответ — поле height.
  const probePoint = { x: Number.NaN, y: Number.NaN, height: Number.NaN };
  const floorUnder = (x, y) => {
    probePoint.x = x;
    probePoint.y = y;
    segWorld.floorHeightAtPoint(probePoint);
    return probePoint.height;
  };
  const eyeAt = (x) => floorUnder(x, 2.5) / 16 + 0.5;
  isTrue('SEG0 сцена: рампа есть, пол непрерывный (3 в середине рампы), Секторы высоты есть', segWorld.hasRamps() === true && segWorld.hasHeightSectors() === true && floorUnder(7, 2.5) === 3 && floorUnder(5, 2.5) === 0, `${segWorld.hasRamps()}/${segWorld.hasHeightSectors()}/${floorUnder(7, 2.5)}/${floorUnder(5, 2.5)}`);
  {
    // Контракт (SUMWOLF-383): ответ записью — бит в бит sim floorHeightAt
    // (src/sim/world.ts — как H18 heights-smoke): плоские клетки, рампа внутри
    // и на краях, вне карты. Мир пишет только height — точка в записи не
    // меняется. Прежний double-вопрос floorHeightAt с контракта снят и на
    // SnapshotWorld удалён — sim-эталон остался единственным оракулом.
    let same = 0;
    let total = 0;
    let first = '';
    const probe = { x: Number.NaN, y: Number.NaN, height: Number.NaN };
    const at = (x, y) => {
      probe.x = x;
      probe.y = y;
      probe.height = Number.NaN;
      segWorld.floorHeightAtPoint(probe);
      total++;
      const simH = simWorld.floorHeightAt(segMap, x, y);
      if (Object.is(probe.height, simH) && probe.x === x && probe.y === y) same++;
      else if (first === '') first = `(${x}, ${y}): записью ${probe.height}, sim ${simH}`;
    };
    for (let i = 0; i <= 80; i++) for (const y of [1.25, 2.5, 3.75]) at(5 + (i / 10) * 0.5, y);
    for (const [x, y] of [[-0.5, -0.5], [SW + 0.5, 2.5], [6, 2.5], [8, 2.5], [0, 0]]) at(x, y);
    isTrue(`SEG0 …вопрос записью = sim floorHeightAt бит в бит (${total} точек: плоские, рампа внутри и на краях, вне карты); мир пишет только height`, same === total && first === '', `${same}/${total} ${first}`);
  }

  // ---------------------------------------------------------------- SEG1
  // Корректность кеша: один движок при непрерывной смене сдвига, стиля и
  // высоты глаз против свежего движка на каждый кадр — бит в бит.
  const shared = makeRc();
  const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
  /** Глубины — Float32: +Infinity у горизонта сравнивается обычным равенством. */
  const sameDepth = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
  {
    let mismatch = 0;
    let frames = 0;
    let first = '';
    let differing = 0; // кадров, где сдвиг горизонта меняет вид (сцена не пустая)
    let previous = null;
    for (let step = 0; step < 222; step++) {
      const x = 1.5 + (step % 19);
      const px = SHIFTS[step % 37];
      const style = step % 60 < 30 ? STYLE : STYLE_B;
      camSeg.set(x, 2.5, step % 2 ? 0.3 : -0.2, eyeAt(x));
      shared.setHorizonShift(px);
      shared.render(frameA, segWorld, camSeg, [], style);
      const fresh = makeRc();
      fresh.setHorizonShift(px);
      fresh.render(frameB, segWorld, camSeg, [], style);
      frames++;
      // Пиксели И по-пиксельная глубина: глубины строк сегментов — вторая
      // половина записи кеша (segmentDepthRows → blitSheetSegment, грани).
      if (!same(frameA.pixels, frameB.pixels) || !sameDepth(shared.pixelDepth, fresh.pixelDepth)) {
        mismatch++;
        if (first === '') first = `шаг ${step}`;
      }
      if (previous !== null && step % 37 !== 0 && !same(previous, frameA.pixels)) differing++;
      previous = Uint32Array.from(frameA.pixels);
    }
    equal('SEG1 кеш строк сегментов при смене сдвига горизонта, стиля и высоты глаз (222 кадра; зоны с листами и без) = свежий движок на кадр: пиксели и по-пиксельная глубина совпадают', `${mismatch}/${frames}`, `0/${frames}`);
    isTrue('SEG1 …сцена живая: сдвиг горизонта меняет кадр, кеш сегментов не пуст', differing > 100 && shared.walls.segments.size > 0, `${differing} кадров меняются от сдвига, записей кеша ${shared.walls.segments.size}`);
  }

  // ---------------------------------------------------------------- SEG2
  // Перезапись НА МЕСТЕ: дальнейшая смена сдвигов не добавляет записей и не
  // отводит новых массивов — те же записи-объекты; устаревшая строка
  // пересчитывается (кадр верный — SEG1).
  {
    const cache = shared.walls.segments;
    const before = [...cache.entries()];
    camSeg.set(9.5, 2.5, 0, eyeAt(9.5));
    for (let step = 0; step < 148; step++) {
      shared.setHorizonShift(SHIFTS[step % 37]);
      shared.render(frameA, segWorld, camSeg, [], step % 2 ? STYLE_B : STYLE);
    }
    const after = [...cache.entries()];
    isTrue('SEG2 148 кадров со сменой сдвига и стиля: записи кеша — те же объекты (цвета и глубины переписаны в свои же массивы), новых нет', cache.size === before.length && after.every(([key, rows], i) => before[i][0] === key && before[i][1] === rows), `${before.length} → ${cache.size} записей`);
    isTrue('SEG2 …ключей меньше пары сотен: кеш растёт только на новую комбинацию «зона × высота × глаз»', cache.size < 200, `${cache.size} записей`);
  }

  // ---------------------------------------------------------------- SEG3
  // Механизм (SUMWOLF-373/383): плоской клетке движок сам отвечает floorAt по
  // целым вопросам (клетка точки и rampAxisAt) — без записи вовсе; рамповой —
  // задаёт вопрос ЗАПИСЬЮ (floorHeightAtPoint). Прежний double-вопрос
  // (floorHeightAt) снят с контракта и на SnapshotWorld удалён — рендеру
  // физически нечего звать кроме записи. Счётчики — обёртки над методами мира
  // теста; до правок double-вопрос шёл на КАЖДОЙ клетке столбца.
  {
    const counted = (x, frames) => {
      const z = eyeAt(x); // глаз считаем ДО счётчиков: сам тест мир об этом не спрашивает
      let askCalls = 0;
      let cellCalls = 0;
      const askOf = segWorld.floorHeightAtPoint;
      const cellOf = segWorld.cellAt;
      segWorld.floorHeightAtPoint = function (point) {
        askCalls++;
        return askOf.call(this, point);
      };
      segWorld.cellAt = function (cx, cy) {
        cellCalls++;
        return cellOf.call(this, cx, cy);
      };
      const rcSeg = makeRc();
      for (let i = 0; i < frames; i++) {
        camSeg.set(x, 2.5, 0, z);
        rcSeg.setHorizonShift(SHIFTS[i % 37]);
        rcSeg.render(frameB, segWorld, camSeg, [], STYLE);
      }
      segWorld.floorHeightAtPoint = askOf;
      segWorld.cellAt = cellOf;
      return { askCalls, cellCalls };
    };
    // Рампа (x 6..7) позади: в поле зрения только плоские клетки — за 200
    // кадров ни одного вопроса непрерывной высоты записью (пол под камерой —
    // тоже целыми вопросами).
    const behind = counted(9.5, 200);
    isTrue('SEG3 …сцена живая: столбцы прошли тысячи клеток', behind.cellCalls > 1000, `${behind.cellCalls} клеток`);
    equal('SEG3 рампа позади (200 кадров): ни одного вопроса непрерывной высоты миру — плоским клеткам движок отвечает floorAt целыми, без записи', behind.askCalls, 0);
    // Снятый double-вопрос (floorHeightAt) на SnapshotWorld больше не живёт:
    // контрактный вопрос — только записью (floorHeightAtPoint).
    equal('SEG3 …double-вопрос floorHeightAt снят с контракта: метода на SnapshotWorld нет, контрактный — только записью (floorHeightAtPoint)', `${Object.getOwnPropertyNames(SnapshotWorld.prototype).includes('floorHeightAt')}/${Object.getOwnPropertyNames(SnapshotWorld.prototype).includes('floorHeightAtPoint')}`, 'false/true');
    // Рампа на весь вид: вопрос записью — только выборкам в рамповых клетках
    // (2 выборки × 2 рамповые клетки на столбец ≤ 4 × 320 за кадр); до правок —
    // два double-вопроса на КАЖДОЙ клетке: 2 × 4714 ≈ 9400.
    const front = counted(1.5, 1);
    isTrue('SEG3 …рампа на весь вид: не больше 4 вопросов записью на столбец (выборки только в рампе; до правок — два double-вопроса на каждой клетке, ≈ 9400)', front.askCalls > 0 && front.askCalls <= 4 * W, `${front.askCalls} вопросов floorHeightAtPoint на ${front.cellCalls} клеток`);
  }

  // ---------------------------------------------------------------- SEG4
  // Без аллокаций в цикле (SUMWOLF-28). Замер — дочерний процесс
  // tests/render/gc-walls.mjs (gcChild, semi-space 1 МБ): та же геометрия,
  // сдвиг горизонта меняется каждый кадр; обе сцены названы честно:
  //  — рампа ВНЕ поля зрения (камера на плоском полу): плоским клеткам движок
  //    отвечает floorAt целыми, без записи;
  //  — рампа В ПОЛЕ ЗРЕНИЯ: вопрос непрерывной высоты — ЗАПИСЬЮ (контракт
  //    EngineWorld.floorHeightAtPoint, SUMWOLF-383): ноль аллокаций. До
  //    контракта здесь оставалось ~12 КБ/кадр (60 GC за 5000 кадров).
  // Эталон HEAD (та же проба, движок до SUMWOLF-373, double-вопрос на каждой
  // клетке): рампа вне вида — 2947 GC за 50 000 кадров, в виду — 431 за 5000.
  // Замер — последним в секции: пины, читающие вид, идут до него.
  {
    const out = gcChild('gc-walls.mjs');
    isTrue('SEG4 калибровка метода (дочерний процесс, semi-space 1 МБ): эталон 1 КБ/кадр × 5000 ловится в каждом из трёх окон', gcCalibrated(out, 'GCW_ETALON_WINDOWS'), `окна эталона ${gcWindowsOf(out, 'GCW_ETALON_WINDOWS').join('/') || '—'} GC`);
    equal('SEG4 стены на рамповой карте, рампа ВНЕ поля зрения, сдвиг горизонта каждым кадром: 50 000 кадров × 3 окна — минимум по окнам 0 GC (HEAD до 373: 2947)', gcField(out, 'GCW_BEHIND'), 0);
    equal('SEG4 …рампа В ПОЛЕ ЗРЕНИЯ (вопросы записью, SUMWOLF-383): 5000 кадров × 3 окна — минимум по окнам 0 GC (до контракта: 60; HEAD до 373: 431)', gcField(out, 'GCW_FRONT_GC'), 0);
    console.log(`     (окна GC: вне вида ${gcWindowsOf(out, 'GCW_BEHIND_WINDOWS').join('/') || '—'}, в виду ${gcWindowsOf(out, 'GCW_FRONT_WINDOWS').join('/') || '—'}; HEAD до 373: 2960/2954/2947 и 432/431/431)`);
  }

  // ---------------------------------------------------------------- SEG5
  // Предел кеша. Записи не выгружаются никогда, значит их число — это число
  // РАЗНЫХ ключей «пара × высота × глаз × пол/потолок», которые встретились:
  //  — реальная карта: Краков (рампы, Секторы высоты, зоны), два прохода одного
  //    маршрута с Наклоном на одном движке — второй не добавляет записи;
  //  — предельный состав: игрушечная карта SEG из КАЖДОЙ клетки, три сдвига,
  //    два стиля — два обхода; предел — пространство ключей карты
  //    (2 пары × 5 высот × 7 высот глаза × 2 стороны = 140 записей ≈ 180 КБ).
  {
    const makeCanvasStub = () => {
      const ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
      };
      return { canvas: { width: 0, height: 0, getContext: () => ctx } };
    };
    const game = new cv.CanvasRenderer(makeCanvasStub().canvas, { viewHeight: 160 }); // без HUD: меряем кеш стен
    const focal = game.raycaster.focal;
    /** Сетка «идём и поворачиваем» — как DTH-секции: вперёд, три поворота в конце цикла. */
    const walkSeg = (i) => {
      const cmds = [];
      if (i % 140 < 70) cmds.push({ kind: 'move', dir: 1 });
      const phase = i % 140;
      if (phase === 30 || phase === 31 || phase === 32) cmds.push({ kind: 'turn', dir: 1 });
      return cmds;
    };
    const TICKS = 1200;
    const krakowPass = () => {
      const sim = new simMod.Sim(20261209, krakow.createKrakowRaidMap(), 'assault');
      let size = -1;
      for (let i = 0; i < TICKS; i++) {
        for (const cmd of walkSeg(i)) sim.apply(cmd);
        sim.update(1000 / 60);
        const snap = sim.getSnapshot();
        const pitch = Math.round((SHIFTS[i % 37] * 256) / focal);
        const players = snap.players.map((player, at) => (at === snap.leadPlayerId ? { ...player, pitch } : player));
        game.draw({ ...snap, players });
        size = game.raycaster.walls.segments.size;
      }
      return size;
    };
    const krakowFirst = krakowPass();
    const krakowSecond = krakowPass();
    equal('SEG5 Краков (1200 тиков с Наклоном): второй проход того же маршрута не добавил записей кеша строк', krakowSecond, krakowFirst);
    isTrue('SEG5 …Краков: кеш в пределах тысячи записей (сегодня все небазовые сегменты идут листами зон, плоских цветов нет — записей нет)', krakowFirst >= 0 && krakowFirst <= 1000, `${krakowFirst} записей`);

    // Игрушечная карта: плоские сегменты есть (зона A без листов) — предел по
    // пространству ключей. Камера из каждой открытой клетки, взгляд вдоль +x.
    const sweep = () => {
      let size = -1;
      for (let y = 1; y < SH - 1; y++) {
        for (let x = 1; x < SW - 1; x++) {
          for (const px of [0, 24, -24]) {
            for (const style of [STYLE, STYLE_B]) {
              const cx = x + 0.5;
              camSeg.set(cx, y + 0.5, 0, floorUnder(cx, y + 0.5) / 16 + 0.5);
              shared.setHorizonShift(px);
              shared.render(frameA, segWorld, camSeg, [], style);
              size = shared.walls.segments.size;
            }
          }
        }
      }
      return size;
    };
    const sweepFirst = sweep();
    const sweepSecond = sweep();
    equal('SEG5 …игрушечная карта из каждой клетки (3 сдвига × 2 стиля): второй обход не добавил записей', sweepSecond, sweepFirst);
    isTrue('SEG5 …предел — пространство ключей карты: 2 пары × 5 высот × 7 высот глаза × 2 стороны = 140 записей (≈ 180 КБ)', sweepFirst > 0 && sweepFirst <= 140, `${sweepFirst} записей ≈ ${(sweepFirst * 1.3).toFixed(0)} КБ`);
  }
}

// ============================================================================
console.log('\n== GCA. Адаптер спрайтов: высота тела полями — без аллокаций (SUMWOLF-384) ==');
// До правки низ спрайта считался цепочкой place → glideZ → floorZ, где x/y
// тела шли аргументами, а ответ — возвратом: вызов floorZ двумя double-аргументами
// из встроенной glideZ оставался неинлайненым, и V8 боксил оба в HeapNumber на
// каждом теле каждого кадра — 16–17 сборок на 6000 кадров на 87 сущностях, весь
// остаток GC кадра (сцены Кракова и raid-1). Теперь точка тела и ответ — поля
// адаптера (bodyX / bodyY / bodyZ), через границу идёт только id; кадр —
// побитно прежний (А/Б с HEAD: 49 808 кадров, по пять хешей на кадр — пиксели,
// по-пиксельная глубина, z-буфер, силуэты, столбцы глубины).
// Замер — дочерние процессы tests/render/gc-adapter.mjs (gcChild, semi-space
// 1 МБ): 87 сущностей трёх карт записи, «Шары», сегменты струи и призрак
// распада; 60 000 вызовов sprites() × 3 окна, пин берёт минимум. Эталон HEAD
// (та же проба, движок до правки): плоская карта 165 GC, рамповая 218, с
// идущим тиком 170 — устойчивая аллокация ≈ 2,9 КБ на вызов.
// Сценарий с идущим тиком — ВТОРОЙ ребёнок (--tick-only): в общем процессе
// частота места вызова approachHeight дробная (FLAT/RAMP зовут glideZ без
// него), и перекомпиляция после первого setTick то встраивает вызов, то нет —
// по таймингу фоновой компиляции: 0/0/0 против 48/48/47 во всех трёх окнах,
// тот же бандл и те же флаги (SUMWOLF-390).
{
  const out = gcChild('gc-adapter.mjs');
  const outTick = gcChild('gc-adapter.mjs', ['--tick-only']);
  const windows = (text, name) => `окна ${gcWindowsOf(text, name).join('/') || '—'} GC`;
  isTrue('GCA1 калибровка метода (два дочерних процесса, semi-space 1 МБ): эталон ловится в каждом из трёх окон в обоих', gcCalibrated(out, 'GCA_ETALON_WINDOWS') && gcCalibrated(outTick, 'GCA_ETALON_WINDOWS'), `окна эталона ${gcWindowsOf(out, 'GCA_ETALON_WINDOWS').join('/') || '—'} / ${gcWindowsOf(outTick, 'GCA_ETALON_WINDOWS').join('/') || '—'} GC`);
  isTrue('GCA1 …сцена живая: 87 сущностей + 2 «Шара» + 3 сегмента струи + призрак распада = 93 спрайта; на Рампе тела стоят на непрерывной высоте', gcField(out, 'GCA_SPRITES') === 93 && gcField(out, 'GCA_RAMP_LIFTED') > 0, `${gcField(out, 'GCA_SPRITES')} спрайтов, на непрерывной высоте ${gcField(out, 'GCA_RAMP_LIFTED')}`);
  isTrue('GCA2 плоская карта, замороженный снапшот: 60 000 вызовов sprites() × 3 окна — минимум по окнам 0 GC (HEAD: 165)', gcField(out, 'GCA_FLAT') === 0, windows(out, 'GCA_FLAT_WINDOWS'));
  isTrue('GCA3 карта с Рампой и Сектором высоты (непрерывная высота — полями): 0 GC (HEAD: 218)', gcField(out, 'GCA_RAMP') === 0, windows(out, 'GCA_RAMP_WINDOWS'));
  isTrue('GCA4 …тик идёт (+1 на вызов — шаг кривой доката каждым кадром; отдельный процесс): 0 GC (HEAD: 170)', gcField(outTick, 'GCA_RAMP_TICK') === 0, windows(outTick, 'GCA_RAMP_TICK_WINDOWS'));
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

  // ── G. Струя в переходе смерти (SUMWOLF-374; ADR-0006 «Дополнение») ──
  // С тика исхода sim заморожен: канал fx стоит на тике гибели Отряда, и без
  // окна жизни струя била бы пламенем всё падение камеры. Сегмент показывают
  // ⇔ виртуальный тик «тик снапшота + возраст перехода» не прошёл его untilTick
  // (тот же виртуальный тик, каким стареют отклики боя — scanCombatAges выше).
  // Запись без untilTick не стареет; вне перехода канал идёт как есть.
  // Сцена — фикстура комнаты: сегмент струи в двух клетках перед Ведущим.
  {
    const tick = snapB.tick;
    const jet = { x: 4.5, y: 4.5, z: 0.5, angle: Math.PI, spriteKey: 'fx:preacher-jet' };
    const withFx = (fx) => ({ ...fixture(), fx });
    /** Виден ли канал при возрасте age: кадр с каналом отличается от кадра без него (камера в переходе едет — базы снимаются на том же возрасте). */
    const shown = (fx, age) => {
      const base = shooter(newGame(160, false), withFx([]))(age);
      const channel = shooter(newGame(160, false), withFx(fx))(age);
      return !sameFrame(base, channel);
    };
    const window = [{ ...jet, untilTick: tick + 7 }];
    const ages = [-1, 0, 1, 7, 8, 9, 30];
    const visible = ages.map((age) => shown(window, age));
    isTrue('G1 струя с окном untilTick = тик гибели + 7: видна в переходе на возрастах −1 / 0 / 1 / 7 и гаснет на 8 / 9 / 30 — по виртуальному тику «тик + возраст»',
      visible.every((v, i) => v === (ages[i] <= 7)),
      ages.map((age, i) => `${age}:${visible[i] ? 'видна' : 'погасла'}`).join('  '));
    isTrue('G2 запись без untilTick не стареет: та же струя без окна видна и на 30-м тике перехода (фикстуры, эффект без окна жизни)', shown([jet], 30), '');
    isTrue('G3 вне перехода канал идёт как есть: просроченная по untilTick запись в живом кадре (возраст −1) не отфильтровывается — sim просроченных не выдаёт, кадр прежний', shown([{ ...jet, untilTick: tick - 5 }], -1), '');
  }

  dump('death-105-room', [9, 15, 21, 27, 33, 45].map((age) => ({ width: W, height: H, pixels: framesB.get(age) })), 2);
}

// ============================================================================
const failed = results.filter((r) => !r.ok);
console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено; ${msPerFrame.toFixed(3)} мс/кадр.`);
for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
console.log(`Кадры: ${dumps.map((d) => d.slice(ROOT.length + 1)).join(', ')}`);
process.exitCode = failed.length ? 1 : 0;
