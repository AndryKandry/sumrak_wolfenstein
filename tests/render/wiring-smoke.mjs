/**
 * Смоук wiring'а точки сборки (SUMWOLF-18/20/4): node, без браузера.
 * Запуск: npm run test:wiring   (или node tests/render/wiring-smoke.mjs)
 *
 * Чем отличается от tests/render/engine-smoke.mjs (движок с инъекцией стиля):
 * здесь проверяется САМА точка сборки — настоящий CanvasRenderer.draw(snap)
 * со стилем «П-32», заглушкой-ошибкой, таблицей спрайтов и шрифтом «М-8».
 * Canvas подменён заглушкой (createImageData/putImageData), снапшот — от
 * настоящего Sim. Ожидаемые пиксели считаются независимо: геометрия — по
 * lodev, затемнение — по DESIGN.md §2.7, знаки — по маскам атласа.
 *
 * Разделы: W — сборка (стиль, заглушка), D — двери из снапшота, S — сущности
 * по ключам (и вспышка попадания адаптера, SUMWOLF-100), T — текст (T12 — знак
 * ∞ атласа «М-8», DESIGN v1.5.5 §4.11), U — детерминизм и скорость, A —
 * аллокации (число GC за большой прогон; чувствительность метода калибруется
 * эталоном 16 Б/вызов), H — HUD v1.5.5 (слот резерва ∞, ammoState, подпись
 * Отказа; отдельный рендер с оверлеем HUD — сборка main.ts, §4.9.1/§4.9.2/§4.9.4).
 * Q — Общий экран (SUMWOLF-153, ADR-0007 п. 4): камера — глаза Ведущего
 * (players[leadPlayerId]; поля-сокращения сингла в корне снапшота нет —
 * SUMWOLF-163), спрайты союзников в общем списке по
 * классу и месту (эталон кадров — operativeFrameKey из src/assets), бейдж места
 * (DESIGN §2.10: силуэт — независимый пересчёт проекции по lodev с чтением
 * текселов, плашка — маска знака атласа «М-8»; блок HUD: кайма и Деградация его
 * не пишут), отклики боя — только Ведущего; A11–A12 — аллокации с Отрядом.
 * V — высота вида по составу (SUMWOLF-229, DESIGN §4.1/§4.12.1, ADR-0005):
 * опция конструктора viewHeight и setViewHeight (другой вьюпорт — другой
 * экземпляр движка), горизонт 66 в коопе, вид 132 — окно той же проекции,
 * движок и эффекты (вспышка, каймы, Деградация) пишут только внутри вида —
 * полоса ряда Отряда 132–159 цела; сингл — 160 как раньше.
 * NET — сетевой Рейд в сборке (SUMWOLF-160, волна 5): main.ts хостом и гостём через
 * настоящий relay (два экземпляра бандла, мини-DOM tests/lib/mini-dom.mjs),
 * пауза, потеря мест, pagehide, враждебный start, relay-url.
 * Кадры для арт-директора: tmp/wiring-smoke/*.png
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance, PerformanceObserver } from 'node:perf_hooks';
import { build } from 'vite';
import { framesToPng } from './png.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tmp', 'wiring-smoke', 'out');
const PNG_DIR = resolve(ROOT, 'tmp', 'wiring-smoke');
const W = 320;
const H = 200;
const CENTER = 160;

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
          renderer: 'src/render/canvas-renderer.ts',
          sim: 'src/sim/sim.ts',
          raidmap: 'src/sim/data/raid-map.ts',
          assets: 'src/assets/textures.ts',
          sprites: 'src/assets/sprites.ts',
          font: 'src/assets/font.ts',
          palette: 'src/render/palette.ts',
          view: 'src/render/renderer.ts',
          operatives: 'src/assets/operatives.ts',
          overlay: 'src/ui/hud/overlay.ts',
          hudWeapons: 'src/ui/hud/weapons.ts',
          hudView: 'src/ui/hud/view.ts',
          squadRow: 'src/ui/hud/squad-row.ts',
          squadPointers: 'src/ui/hud/squad-pointers.ts',
        },
        formats: ['es'],
        fileName: (_format, entryName) => `${entryName}.mjs`,
      },
    },
  });
  const load = (name) => import(pathToFileURL(resolve(OUT, `${name}.mjs`)).href);
  return {
    engine: await load('engine'),
    renderer: await load('renderer'),
    sim: await load('sim'),
    raidmap: await load('raidmap'),
    assets: await load('assets'),
    sprites: await load('sprites'),
    font: await load('font'),
    palette: await load('palette'),
    view: await load('view'),
    operatives: await load('operatives'),
    overlay: await load('overlay'),
    hudWeapons: await load('hudWeapons'),
    hudView: await load('hudView'),
    squadRow: await load('squadRow'),
    squadPointers: await load('squadPointers'),
  };
}

// ---------- учёт результатов ----------
const results = [];
function report(ok, label, detail = '') {
  results.push({ ok, label });
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  [${detail}]` : ''}`);
  return ok;
}
const equal = (label, actual, expected) =>
  report(String(actual) === String(expected), label, `ожидалось ${String(expected)}, получено ${String(actual)}`);
const near = (label, actual, expected, eps = 1e-9) =>
  report(Math.abs(actual - expected) <= eps, label, `ожидалось ${expected}, получено ${actual}`);
const isTrue = (label, cond, detail = '') => report(Boolean(cond), label, detail);
const rgbHex = (n) => `0x${n.toString(16).padStart(6, '0')}`;
/** Список проверок: провалившиеся перечисляются в детали. */
const allOf = (label, checks) => {
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  return report(failed.length === 0, label, failed.length ? `сбой: ${failed.join('; ')}` : `${checks.length} проверок`);
};
const throws = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};

const { engine, renderer: rendererMod, sim: simMod, raidmap, assets, sprites, font, palette, view, operatives, overlay: overlayMod, hudWeapons, hudView, squadRow, squadPointers } = await bundle();
const { CanvasRenderer, frameText } = rendererMod;
const { Sim } = simMod;
const { createRaidMap } = raidmap; // raid-1 — бывший дефолт sim снят (ADR-0009 п. Б), фикстуры передают карту явно
const { P } = palette;
const { VIEW_3D } = view;
const { createHudOverlay } = overlayMod;
const { FrameBuffer, pixelToRgb, toPixel, shadePixel, FOV_DEG } = engine;

/** 3D-вид игры (DESIGN.md §4.1): верхние 160 строк кадра 320×200 (ADR-0005). */
const VIEW_END = VIEW_3D.y + VIEW_3D.height; // 160 — первая строка статусбара
/** Горизонт — середина вида (ADR-0005), не кадра. */
const HORIZON = VIEW_3D.y + VIEW_3D.height / 2; // 80

const PLANE = Math.tan(((FOV_DEG * Math.PI) / 180) / 2);
/** Фокус проекции (DESIGN.md §11.5, ADR-0005 п. 4): W / (2·PLANE) — один на обеих осях; на кадре 320 ≈ 246.4. */
const FOCAL = W / (2 * PLANE);
/** Высота глаз над полом, px: половина высоты стены с дистанции 1 (≈ 123.2). */
const EYE = FOCAL / 2;
/** cameraX столбца: -1 — левый край кадра, +1 — правый. */
const cameraX = (col) => (2 * (col + 0.5)) / W - 1;
/** Затемнение DESIGN.md §2.7, независимый пересчёт: фактор 0..256 по дистанции. */
function shade(dist) {
  if (dist <= 1) return 256;
  if (dist >= 18) return 0;
  const level = Math.round(((18 - dist) / 17) * 15);
  return Math.round((level * 256) / 15);
}
/** Карта из ASCII: '#' — стена с id 1, '.' и 'D' — пусто. */
const mapFromAscii = (rows) => ({
  width: rows[0].length,
  height: rows.length,
  cells: rows.flatMap((row) => [...row].map((ch) => (ch === '#' ? 1 : 0))),
  zones: [],
});

// ---------- заглушка canvas ----------
function makeCanvas() {
  const state = { image: null, puts: 0 };
  const ctx = {
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image) => {
      state.image = image;
      state.puts++;
    },
  };
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, state };
}
/** Кадр последнего putImageData как Uint32 — тот же буфер, без копии. */
const shown = (state) => new Uint32Array(state.image.data.buffer, state.image.byteOffset, W * H);

// id 0 — место Ведущего (players[i].id === i): иначе адаптер посчитал бы его союзником (SUMWOLF-153).
const playerAt = (x, y, angle) => ({ id: 0, x, y, angle, weaponSlot: 1, weaponId: '' });
const entity = (id, x, y, key) => ({ id, kind: 'item', x, y, angle: 0, spriteKey: key, anim: 'idle', animPhase: 0, dead: false });
/** Фикстура сингла: Отряд из одного (ADR-0007 п. 2) — players[0] и есть Ведущий; поля player в снапшоте нет (SUMWOLF-163). */
const snap = (map, player, doors, entities) => ({ tick: 0, map, doors, entities, players: [player], leadPlayerId: 0 });
/**
 * Позу задаём Ведущему: камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4).
 * Запись получает id места Ведущего (players[i].id === i) и поля кадра по умолчанию —
 * иначе адаптер считал бы оперативника без id союзником (сзади камеры, заглушкой).
 */
const withLead = (s, player) => {
  const lead = { dead: false, anim: 'idle', animPhase: 0, classId: '', ...player, id: s.leadPlayerId };
  return { ...s, players: s.players.map((mate, i) => (i === s.leadPlayerId ? lead : mate)) };
};
let MISSING; // текстура заглушки — из движка, ниже (шахматка §2.8)
/** Номер задачи SUMWOLF о найденных аллокациях в WallRenderer.draw (справочная строка A). */
const KNOWN_ALLOC_TASK = '28';

// ============================================================================
console.log('\n== W. Сборка: стиль «П-32», заглушка-ошибка ==');
const { canvas, state } = makeCanvas();
const game = new CanvasRenderer(canvas);
// Белый ящик: private-поля TS в рантайме — обычные свойства.
const rc = game.raycaster;
/** Заглушка-ошибка точки сборки (DESIGN §2.8): шахматка pelena4 / g8, клетка 16×16 текселов. */
const MISSING_TEXTURE = rc.sprites.missing;
MISSING = MISSING_TEXTURE.pixels;
/** Тексель заглушки в пикселе (col, row) стены с дистанции dist (грань E/W, along — вдоль грани). */
const stubTexel = (col, row, dist, along) => {
  const lineHeight = FOCAL / dist;
  const top = HORIZON - lineHeight / 2;
  const texX = Math.min(63, Math.floor(along * 64));
  const texY = Math.min(63, Math.max(0, Math.floor((row - top) * (64 / lineHeight))));
  return shadePixel(MISSING[texY * 64 + texX], shade(dist));
};
const world = game.world;
const px = (col, row) => shown(state)[row * W + col];

{
  equal('W0 canvas кадра 320×200', `${canvas.width}x${canvas.height}`, '320x200');
  equal(
    'W0 CanvasRenderer передаёт движку VIEW_3D точки сборки (ADR-0005, не литералы 160/80)',
    `${rc.viewport.x},${rc.viewport.y},${rc.viewport.width}x${rc.viewport.height}`,
    `${VIEW_3D.x},${VIEW_3D.y},${VIEW_3D.width}x${VIEW_3D.height}`,
  );
  const style = rc.style;
  equal(
    'W1 RenderStyle точки сборки = зона A §2.5/§2.7: пол g2, потолок g1, 1/18/16/0.72',
    [style.floor, style.ceiling, style.darkNear, style.darkFar, style.darkLevels, style.darkSideFactor].join(','),
    [P.G2, P.G1, 1, 18, 16, 0.72].join(','),
  );
  isTrue('W1 …пол и потолок — токены палитры (P.G2/P.G1), не литералы', style.floor === P.G2 && style.ceiling === P.G1);
  isTrue(
    'W1 …не NEUTRAL_STYLE и не поверх него: все поля заданы явно (ADR-0004 п. 8)',
    style !== engine.NEUTRAL_STYLE && style.floor !== engine.NEUTRAL_STYLE.floor && style.ceiling !== engine.NEUTRAL_STYLE.ceiling,
  );
  equal('W1 …затемнение движка: darkNear/darkFar/darkLevels', `${rc.shading.darkNear}/${rc.shading.darkFar}/${rc.shading.darkLevels}`, '1/18/16');
}

const sim = new Sim(20261125, createRaidMap());
const real = sim.getSnapshot(); // тик 0: сущности в точках спавна
/** Ведущий настоящего снапшота — оперативник кадра, players[leadPlayerId] (сингл: место 0). */
const realLead = real.players[real.leadPlayerId];
game.draw(real);
{
  // Кадр из Точки входа (настоящий снапшот Sim): оперативник смотрит на
  // северо-запад (SUMWOLF-91), в раскрытый угол кольцевого коридора дозора.
  // Стен ближе 2 клеток в кадре нет, вид — с глубиной, не плоский торец
  // (E2E SUMWOLF-13: прежний юг давал стену в 1.5 клетки во всём виде 320
  // колонок). Это проверка данных карты и спавна, не стиля.
  let nearest = Infinity;
  let farthest = 0;
  for (const d of rc.zBuffer) {
    if (d < nearest) nearest = d;
    if (d > farthest) farthest = d;
  }
  isTrue(
    'W2 кадр из Точки входа: стен ближе 2 клеток нет — не «лицом в стену» (SUMWOLF-91)',
    nearest >= 2,
    `min zBuffer = ${nearest}`,
  );
  isTrue(
    'W2 …вид из Точки входа с глубиной: дальний план заметно дальше ближнего',
    farthest - nearest >= 1,
    `глубина кадра = ${nearest}…${farthest}`,
  );

  // Пол и потолок §2.7 — из открытого коридора той же карты Рейда: юг перекрыт,
  // поэтому для строк берём вид на восток из коридора 15 (двери и стены дальше
  // dark-far; сущности — вне столбца). Вид — строки 0..159, горизонт — 80.
  state.puts = 0; // счётчик — только за этот кадр
  game.draw(withLead(real, playerAt(11.5, 15.5, 0)));
  const buf = shown(state);
  const checks = [];
  for (const row of [159, 150, 140, 135]) {
    checks.push([`пол, строка ${row}`, buf[row * W + CENTER] === shadePixel(toPixel(P.G2), shade(EYE / (row + 0.5 - HORIZON)))]);
  }
  for (const row of [0, 10, 20, 25]) {
    checks.push([`потолок, строка ${row}`, buf[row * W + CENTER] === shadePixel(toPixel(P.G1), shade(EYE / (HORIZON - (row + 0.5))))]);
  }
  allOf('W2 открытый коридор карты Рейда: пол g2 и потолок g1 с затемнением §2.7 построчно (внутри вида)', checks);
  equal(
    'W2 …вплотную (строки 0 и 159 — края вида) — чистые токены g1/g2',
    `${rgbHex(pixelToRgb(buf[CENTER]))}/${rgbHex(pixelToRgb(buf[(VIEW_END - 1) * W + CENTER]))}`,
    `${rgbHex(P.G1)}/${rgbHex(P.G2)}`,
  );
  isTrue('W2 …стиль больше не нейтральный: пол и потолок вида не чёрные', buf[(VIEW_END - 1) * W + CENTER] !== 0 && buf[CENTER] !== 0);
  equal('W2 putImageData вызван один раз за кадр', state.puts, 1);
  let transparent = 0;
  for (let row = VIEW_3D.y; row < VIEW_END; row++) {
    for (let col = 0; col < W; col++) if ((buf[row * W + col] >>> 24) !== 255) transparent++;
  }
  equal('W2 …кадр внутри вида непрозрачный', transparent, 0);
  equal('W2 …строки 160..199 — владение оверлея: движок их не пишет (альфа 0, как дал заглушке кадр)', buf.subarray(VIEW_END * W).some((v) => v !== 0), false);
}

const room = (() => {
  const w = 8;
  const h = 8;
  const cells = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells.push(x === 0 || y === 0 || x === w - 1 || y === h - 1 ? 1 : 0);
  return { width: w, height: h, cells, zones: [] };
})();
// Таблица стен нужна и ниже (раздел D — двери), и здесь: id незаданной стены
// берём первым ЗА таблицей, не литералом — таблица assets растёт.
const wallTex = assets.createWallTextures();
/** Незаданный id текстуры стены — первый id за таблицей: движок рисует заглушку-ошибку. */
const UNKNOWN_ID = wallTex.length;
const unknownWall = { ...room, cells: room.cells.map((v, i) => (i === 4 * room.width + 6 ? UNKNOWN_ID : v)) };

{
  game.draw(snap(unknownWall, playerAt(2.5, 4.5, 0), undefined, undefined));
  near(`W3 ячейка с id ${UNKNOWN_ID}: z-буфер центрального столбца 3.5`, rc.zBuffer[CENTER], 3.5);
  const buf = shown(state);
  const checks = [];
  // Стена с 3.5: колонка 70.4 px, верх = 80 − 35.2 = 44.8 → строки 44..115; 80 — строка
  // горизонта (тексель 31/32 плавает, SUMWOLF-30) — выборки смещены от границ.
  // Заглушка — шахматка (§2.8): пиксель — её тексель в этой точке колонки, с затемнением дистанции.
  const alongWall = (4.5 + 3.5 * PLANE * cameraX(CENTER)) % 1; // грань x = 6 при камере в (2.5, 4.5), взгляд на восток
  for (const row of [55, 75, 105]) checks.push([`строка ${row}`, buf[row * W + CENTER] === stubTexel(CENTER, row, 3.5, alongWall)]);
  allOf('W3 …рисуется заглушкой-ошибкой с затемнением дистанции 3.5: тексель шахматки', checks);
  equal('W3 …цвета заглушки — ровно pelena4 и g8 (шахматка §2.8)', [...new Set(Array.from(MISSING, pixelToRgb))].map(rgbHex).sort().join('/'), `${rgbHex(P.PELENA4)}/${rgbHex(P.G8)}`);
  isTrue('W3 …клетка шахматки 16×16 текселов, чередование по обеим осям', [[0, 0], [16, 0], [0, 16], [15, 15], [31, 31], [48, 32]].every(([x, y]) => MISSING[y * 64 + x] === toPixel(((x >> 4) + (y >> 4)) & 1 ? P.G8 : P.PELENA4)));

  const unknown = entity(99, 4.5, 4.5, 'no-such-key');
  game.draw(snap(room, playerAt(2.5, 4.5, 0), undefined, [unknown]));
  const list = world.sprites([unknown]);
  equal('W4 ключа нет в таблице: id текстуры не задан', list[0].texture, -1);
  equal('W4 …размер — целая клетка на высоте глаз', `${list[0].width}x${list[0].height}/${list[0].vMove}`, '1x1/0');
  equal('W4 …позиция сущности сохранена', `${list[0].x},${list[0].y}`, '4.5,4.5');
  // 1×1 с дистанции 2: 124×123 px, столбцы 98..221, строки 19..141 (горизонт 80).
  const frame = shown(state);
  const spots = new Set([P.PELENA4, P.G8].map((token) => shadePixel(toPixel(token), shade(2.0)))); // оба цвета шахматки × затемнение 2
  let count = 0;
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      if (!spots.has(frame[row * W + col])) continue;
      count++;
      minX = Math.min(minX, col);
      maxX = Math.max(maxX, col);
      minY = Math.min(minY, row);
      maxY = Math.max(maxY, row);
    }
  }
  equal('W4 …в кадре заглушка 1×1 с дистанции 2: столбцы / строки', `${minX}..${maxX} / ${minY}..${maxY}`, '98..221 / 19..141');
  equal('W4 …целиком шахматка pelena4 / g8 с затемнением дистанции 2: пикселей', count, 124 * 123);
}

// ============================================================================
console.log('\n== D. Двери из снапшота ==');
const corridor = mapFromAscii(['#######', '#..D..#', '#######']);
const corridorNs = mapFromAscii(['#####', '#...#', '#.D.#', '#...#', '#####']);
const doorTex = wallTex[assets.DOOR_TEXTURE];
const stoneTex = wallTex[assets.WALL_STONE];
/** Ожидаемый пиксель колонки: независимая проекция грани E/W (стена или дверь). */
function expectedColumnPixel(tex, dist, along, row) {
  const lineHeight = FOCAL / dist;
  const top = HORIZON - lineHeight / 2;
  const texX = Math.min(63, Math.floor(along * 64));
  const texY = Math.min(63, Math.floor((row - top) * (64 / lineHeight)));
  return shadePixel(tex.pixels[texY * 64 + texX], shade(dist));
}
const doorRecord = (doorState, openness, extra = {}) => ({
  x: 3,
  y: 1,
  axis: 'x',
  texture: assets.DOOR_TEXTURE,
  state: doorState,
  openness,
  lockTier: 0,
  ...extra,
});
const doorFrames = [];

{
  const closed = snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('closed', 0)], undefined);
  game.draw(closed);
  near('D1 state=closed: z-буфер центрального столбца = 2.0 (плоскость в середине ячейки)', rc.zBuffer[CENTER], 2.0);
  {
    const buf = shown(state);
    const checks = [];
    // Дверь с 2.0: колонка 100 px, верх = 30 → строки 30..129; горизонт (80) и
    // края колонки попиксельно не проверяем — тексель на границе плавает (SUMWOLF-30).
    for (const row of [40, 60, 95, 115, 125]) checks.push([`строка ${row}`, buf[row * W + CENTER] === expectedColumnPixel(doorTex, 2.0, 0.5, row)]);
    allOf('D1 …колонка — тексели текстуры двери с затемнением дистанции 2', checks);
    isTrue('D1 …не текстура каменной стены', buf[95 * W + CENTER] !== expectedColumnPixel(stoneTex, 2.0, 0.5, 95));
    isTrue(
      'D1 …над полотном потолок, под ним пол',
      buf[17 * W + CENTER] === shadePixel(toPixel(P.G1), shade(EYE / (HORIZON - 17.5))) &&
        buf[142 * W + CENTER] === shadePixel(toPixel(P.G2), shade(EYE / (142.5 - HORIZON))),
    );
  }
  report(world.doorAt(3, 1) === closed.doors[0], 'D1 doorAt отдаёт ЗАПИСЬ СНАПШОТА как есть (без копирования)');
  equal('D1 doorAt в ячейке без двери → null', world.doorAt(2, 1), null);
  equal('D1 doorAt вне карты → null', [world.doorAt(-1, 0), world.doorAt(7, 1), world.doorAt(3, 5)].map(String).join(','), 'null,null,null');
  doorFrames.push(new Uint32Array(shown(state)));

  const half = snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('opening', 0.5)], undefined);
  game.draw(half);
  near('D2 state=opening, openness 0.5: центр (u = 0.5) — ещё полотно', rc.zBuffer[CENTER], 2.0);
  isTrue('D2 …столбец 100 (u < 0.5) — проём: луч дальше плоскости', rc.zBuffer[100] > 2.0, `z=${rc.zBuffer[100].toFixed(4)}`);
  near('D2 …столбец 200 (u ≈ 0.83) — полотно на 2.0', rc.zBuffer[200], 2.0);
  {
    // Текстура приклеена к полотну: along = u − openness. Строку для проверки
    // берём не у границ текселей (SUMWOLF-30): первая от низа колонки, где
    // эталонные тексели «сдвинут» и «закрыт» оба непрозрачны и различаются.
    const u = (1.5 + 2.0 * PLANE * cameraX(200)) % 1;
    const shiftRow = (() => {
      for (let row = 141; row > 18; row--) {
        const a = expectedColumnPixel(doorTex, 2.0, u - 0.5, row);
        const b = expectedColumnPixel(doorTex, 2.0, u, row);
        if (a !== 0 && b !== 0 && a !== b) return row;
      }
      return -1;
    })();
    const shifted = expectedColumnPixel(doorTex, 2.0, u - 0.5, shiftRow);
    const closedTexel = expectedColumnPixel(doorTex, 2.0, u, shiftRow);
    isTrue(`D2 …эталонная строка колонки 200: тексели сдвига и закрытого полотна различимы (строка ${shiftRow})`, shiftRow > 0, `строка ${shiftRow}`);
    isTrue('D2 …тексель столбца 200 сдвинут на openness (along = u − 0.5)', px(200, shiftRow) === shifted, `строка ${shiftRow}, u=${u.toFixed(4)}, ${rgbHex(pixelToRgb(shifted))}`);
    isTrue(
      'D2 …и отличен от текселя закрытой двери в том же столбце',
      px(200, shiftRow) !== closedTexel && closedTexel !== shifted,
      `закрытая: ${rgbHex(pixelToRgb(closedTexel))}`,
    );
  }
  report(world.doorAt(3, 1) === half.doors[0], 'D2 doorAt отдаёт запись уже НОВОГО снапшота (свежий массив)');
  const halfFrame = new Uint32Array(shown(state));
  doorFrames.push(halfFrame);

  game.draw(snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('closed', 0.5)], undefined));
  report(shown(state).every((v, i) => v === halfFrame[i]), 'D2 движок читает только openness: state=closed при openness 0.5 даёт тот же кадр, что opening');

  const open = snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('open', 1)], undefined);
  game.draw(open);
  near('D3 state=open: за дверью дальняя стена, 4.5', rc.zBuffer[CENTER], 4.5);
  {
    const buf = shown(state);
    const checks = [];
    // Каменная стена с 4.5: колонка 44 px, верх = 80 − 22.22 = 57.78 → строки 58..102.
    for (const row of [60, 70, 95]) checks.push([`строка ${row}`, buf[row * W + CENTER] === expectedColumnPixel(stoneTex, 4.5, 0.5, row)]);
    allOf('D3 …колонка — каменная стена за проёмом', checks);
  }
  doorFrames.push(new Uint32Array(shown(state)));

  game.draw(snap(corridor, playerAt(1.5, 1.5, 0), undefined, undefined));
  equal('D4 doors отсутствует → дверей нет', world.doorAt(3, 1), null);
  near('D4 …кадр без двери: дальняя стена 4.5', rc.zBuffer[CENTER], 4.5);
  game.draw(snap(corridor, playerAt(1.5, 1.5, 0), [], undefined));
  equal('D4 doors = [] → дверей нет', world.doorAt(3, 1), null);

  // Дверь оси y: поля снапшота — те же, что у Door движка.
  const nsDoor = { x: 2, y: 2, axis: 'y', texture: assets.DOOR_TEXTURE, state: 'closed', openness: 0, lockTier: 2 };
  game.draw(snap(corridorNs, playerAt(2.5, 1.5, Math.PI / 2), [nsDoor], undefined));
  near('D4 дверь оси y из снапшота: закрыта, полотно на 1.0', rc.zBuffer[CENTER], 1.0);
  equal('D4 …запись снапшота доступна движку как есть', [world.doorAt(2, 2) === nsDoor, world.doorAt(2, 2)?.lockTier].map(String).join('/'), 'true/2');
}

{
  // Контракт (types.ts, «стабильность ссылок»): у записей дверей нет идентичности
  // по ссылке, дверь узнают по ячейке. Индекс строится на каждый кадр — за O(n)
  // по готовым буферам, без новых массивов.
  game.draw(snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('closed', 0.25), doorRecord('opening', 0.75, { x: 5, y: 1 })], undefined));
  const builds0 = world.doorIndexBuilds;
  equal('D5 две двери в снапшоте: обе в индексе по ячейке', [world.doorAt(3, 1) !== null, world.doorAt(5, 1) !== null].join('/'), 'true/true');
  near('D5 …открытость каждой — своя', world.doorAt(3, 1).openness + world.doorAt(5, 1).openness, 1.0);

  const slotObject = world.doorSlot;
  const cellsObject = world.doorCells;
  // Как Sim: каждый getSnapshot() — новый массив с новыми записями.
  for (let i = 0; i < 200; i++) {
    game.draw(snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('opening', i / 200), doorRecord('opening', i / 200, { x: 5, y: 1 })], undefined));
  }
  equal('D5 200 свежих списков (как Sim): индекс строился на каждый кадр', world.doorIndexBuilds - builds0, 200);
  isTrue('D5 …буферы индекса — те же объекты (новых массивов нет)', slotObject === world.doorSlot && cellsObject === world.doorCells);
  near('D5 …открытость читается из текущей записи снапшота', world.doorAt(3, 1).openness, 199 / 200);

  game.draw(snap(corridor, playerAt(1.5, 1.5, 0), [doorRecord('closed', 0)], undefined));
  equal('D5 дверей стало меньше: лишняя дверь убрана из индекса', world.doorAt(5, 1), null);
  isTrue('D5 …буфер ячеек не пересоздан (ёмкость сохранена)', cellsObject === world.doorCells);

  // В тот же массив добавили дверь: следующий кадр обязан её увидеть.
  const mutable = [doorRecord('closed', 0)];
  const grown = snap(corridor, playerAt(1.5, 1.5, 0), mutable, undefined);
  game.draw(grown);
  equal('D5 список, в который добавят дверь: до добавления в ячейке (5,1) пусто', world.doorAt(5, 1), null);
  mutable.push(doorRecord('closed', 0, { x: 5, y: 1 }));
  game.draw(grown);
  isTrue('D5 …после добавления в тот же массив дверь в индексе (ссылка — не признак «не изменилось»)', world.doorAt(5, 1) !== null);

  // Смена карты: индекс посчитан в ячейках прежней. Карта — единственная часть,
  // на ссылку которой контракт разрешает опираться.
  const mapBuilds = world.doorIndexBuilds;
  game.draw(snap(room, playerAt(3.5, 4.5, 0), undefined, undefined));
  equal('D6 другая карта: двери прежней карты больше не находятся', world.doorAt(3, 1), null);
  const slotRoom = world.doorSlot;
  equal('D6 …сетка слотов пересоздана под размер карты', slotRoom.length, room.width * room.height);
  isTrue('D6 …это новый буфер', slotRoom !== slotObject);
  game.draw(snap(room, playerAt(3.5, 4.5, 0), [doorRecord('closed', 0, { x: 4, y: 4 })], undefined));
  isTrue('D6 …дверь находится уже в ячейках новой карты', world.doorAt(4, 4) !== null);
  game.draw(snap(room, playerAt(3.5, 4.5, 0), undefined, undefined));
  equal('D6 снапшот без дверей после карты с дверью: двери нет', world.doorAt(4, 4), null);
  equal('D6 …индекс строился на каждый кадр, включая пустые списки', world.doorIndexBuilds - mapBuilds, 3);

  // Ошибка данных: дверь вне карты или на дробной ячейке не роняет кадр.
  const thrown = throws(() => {
    game.draw(
      snap(
        room,
        playerAt(3.5, 4.5, 0),
        [doorRecord('closed', 0, { x: 99, y: -3 }), doorRecord('closed', 0, { x: 2.5, y: 2 }), doorRecord('closed', 0)],
        undefined,
      ),
    );
  });
  equal('D7 двери вне карты и на дробной ячейке не роняют рендер', thrown, null);
  equal('D7 …дробная и вне-картная ячейки не индексируются', [world.doorAt(2, 2), world.doorAt(99, -3)].map(String).join('/'), 'null/null');
  isTrue('D7 …корректная дверь того же списка индексируется', world.doorAt(3, 1) !== null);
}

// ============================================================================
console.log('\n== S. Сущности снапшота → спрайты по таблице ==');
const table = sprites.createSpriteTable();
const spriteTex = assets.createSpriteTextures();
const assetOf = (key) => table.get(key);

{
  game.draw(real);
  const list = world.sprites(real.entities);
  equal('S1 снапшот настоящего Sim: спрайтов в кадре столько, сколько сущностей', list.length, real.entities.length);
  isTrue('S1 …сущности в снапшоте есть', real.entities.length > 0, `${real.entities.length}`);
  const checks = [];
  for (let i = 0; i < real.entities.length; i++) {
    const e = real.entities[i];
    const s = list[i];
    const asset = assetOf(e.spriteKey);
    const placed = s.x === e.x && s.y === e.y;
    if (asset) {
      checks.push([`#${e.id} «${e.spriteKey}»: вид из таблицы`, placed && s.texture === asset.texture && s.width === asset.width && s.height === asset.height && s.vMove === asset.vMove]);
    } else {
      checks.push([`#${e.id} «${e.spriteKey}»: заглушка`, placed && spriteTex[s.texture] === undefined && s.width === 1 && s.height === 1 && s.vMove === 0]);
    }
  }
  allOf('S1 …каждая сущность: вид из таблицы, позиция из снапшота; незнакомый ключ — заглушка', checks);
  const keys = [...new Set(real.entities.map((e) => e.spriteKey))];
  const unknownKeys = keys.filter((k) => !table.has(k));
  console.log(`     ключи снапшота Sim: ${keys.join(', ')}`);
  console.log(`     вне таблицы src/assets: ${unknownKeys.length ? unknownKeys.join(', ') : '—'}`);
  equal(
    'S1 …у каждого id из таблицы есть непустая текстура',
    [...table.values()].filter((a) => !(spriteTex[a.texture] && spriteTex[a.texture].pixels.some((v) => v !== 0))).length,
    0,
  );

  const first = list[0];
  const eighth = list[8];
  const sameList = world.sprites(real.entities);
  report(sameList === list && sameList[0] === first, 'S2 записи переиспользуются: тот же массив и те же объекты между кадрами');
  for (let i = 0; i < 90; i++) sim.update(1000 / 60);
  const later = sim.getSnapshot(); // свежие объекты
  const moved = world.sprites(later.entities);
  report(moved === list && moved[0] === first, 'S2 …и на новом снапшоте (свежие объекты) — те же записи');
  equal('S2 …поля позиции обновлены по снапшоту', `${moved[0].x},${moved[0].y}`, `${later.entities[0].x},${later.entities[0].y}`);
  isTrue(
    'S2 …позиции в снапшоте за 90 тиков изменились',
    later.entities.some((e, i) => e.x !== real.entities[i].x || e.y !== real.entities[i].y),
  );

  const none = world.sprites(undefined);
  equal('S3 entities отсутствует → пустой список', none.length, 0);
  report(none === list, 'S3 …возвращён тот же массив');
  equal('S3 сущностей стало меньше: длина 1', world.sprites([entity(1, 1.5, 1.5, 'raider')]).length, 1);
  const again = world.sprites(later.entities);
  report(again.length === later.entities.length && again[8] === eighth, 'S3 …снова больше: записи пула не пересоздавались');
  equal('S3 пустой список → длина 0', world.sprites([]).length, 0);

  // Контракт снапшота: пустой ключ — «не задано», рисовать нечего; прочие смыкаются.
  const mixed = world.sprites([entity(1, 1, 1, ''), entity(2, 2, 2, 'no-such-key'), entity(3, 3, 3, 'raider'), entity(4, 4, 4, '')]);
  equal('S6 пустой ключ не попадает в кадр, список смыкается без пустых мест', mixed.map((s) => `${s.texture}@${s.x}`).join(' '), '-1@2 1@3');
  game.draw({ ...real, entities: undefined });
  const noEntities = new Uint32Array(shown(state));
  game.draw({ ...real, entities: [entity(1, 5.5, 1.5, ''), entity(2, 1.5, 1.5, '')] });
  report(shown(state).every((v, i) => v === noEntities[i]), 'S6 …кадр с «незаданными» сущностями побайтно равен кадру без сущностей');
}

/** Глубина спрайта — расстояние до плоскости камеры (обратная матрица камеры, как в SpriteRenderer). */
function cameraDepth(sprite, player) {
  const cos = Math.cos(player.angle);
  const sin = Math.sin(player.angle);
  const planeX = -sin * PLANE;
  const planeY = cos * PLANE;
  const invDet = 1 / (planeX * sin - cos * planeY);
  return (-planeY * (sprite.x - player.x) + planeX * (sprite.y - player.y)) * invDet;
}
/**
 * Независимый силуэт ВИДИМЫХ текселов спрайта (SUMWOLF-153; бейдж места, §2.10):
 * проекция lodev и цикл спрайта — чтение текселов текстуры с обрезкой о z-буфер
 * кадра (rc.zBuffer после draw). Возвращает верх (строка первого тексела; −1 —
 * не виден), левый и правый столбец с текселом.
 */
function expectedSilhouette(texture, asset, player, sprite) {
  const cos = Math.cos(player.angle);
  const sin = Math.sin(player.angle);
  const planeX = -sin * PLANE;
  const planeY = cos * PLANE;
  const invDet = 1 / (planeX * sin - cos * planeY);
  const depth = (-planeY * (sprite.x - player.x) + planeX * (sprite.y - player.y)) * invDet;
  const lateral = (sin * (sprite.x - player.x) - cos * (sprite.y - player.y)) * invDet;
  const hpx = (FOCAL * asset.height) / depth;
  const wpx = (FOCAL * asset.width) / depth;
  const left = ((lateral / depth + 1) * W) / 2 - 0.5 - wpx / 2;
  const top = HORIZON + (asset.vMove * FOCAL) / depth - hpx / 2;
  const x0 = Math.max(VIEW_3D.x, Math.ceil(left));
  const x1 = Math.min(VIEW_3D.x + VIEW_3D.width, Math.ceil(left + wpx));
  const y0 = Math.max(VIEW_3D.y, Math.ceil(top));
  const y1 = Math.min(VIEW_3D.y + VIEW_3D.height, Math.ceil(top + hpx));
  const stepX = texture.width / wpx;
  const stepY = texture.height / hpx;
  let silTop = -1;
  let silLeft = 0;
  let silRight = -1;
  for (let x = x0; x < x1; x++) {
    if (depth >= rc.zBuffer[x]) continue; // столбец закрыт стеной ближе
    const texX = Math.min(texture.width - 1, ((x + 0.5 - left) * stepX) | 0);
    let texY = (y0 + 0.5 - top) * stepY;
    for (let y = y0; y < y1; y++) {
      const texel = texture.pixels[Math.min(texture.height - 1, texY | 0) * texture.width + texX];
      if (texel !== 0) {
        if (silTop < 0) {
          silTop = y;
          silLeft = x;
        } else if (y < silTop) {
          silTop = y;
        }
        silRight = x;
        break;
      }
      texY += stepY;
    }
  }
  return { top: silTop, left: silLeft, right: silRight };
}
/** Границы спрайта на экране (lodev) с запасом в пиксель. */
function expectedBounds(sprite, asset, player, depth) {
  const cos = Math.cos(player.angle);
  const sin = Math.sin(player.angle);
  const invDet = 1 / (-sin * PLANE * sin - cos * cos * PLANE);
  const lateral = (sin * (sprite.x - player.x) - cos * (sprite.y - player.y)) * invDet;
  const hpx = (FOCAL * asset.height) / depth;
  const wpx = (W * asset.width) / (2 * PLANE * depth);
  const top = HORIZON + (asset.vMove * FOCAL) / depth - hpx / 2;
  const center = ((lateral / depth + 1) * W) / 2;
  return { x0: Math.floor(center - wpx / 2) - 1, x1: Math.ceil(center + wpx / 2) + 1, y0: Math.floor(top) - 1, y1: Math.ceil(top + hpx) + 1 };
}
/** Строки спрайта на экране (lodev): верх и высота в пикселях. */
function spriteRows(asset, depth) {
  const hpx = (FOCAL * asset.height) / depth;
  const top = HORIZON + (asset.vMove * FOCAL) / depth - hpx / 2;
  return { top, hpx };
}
/** Независимая проекция (lodev) спрайта точно по взгляду: пиксель в строке row. */
function expectedAheadPixel(texture, asset, depth, row) {
  const { top, hpx } = spriteRows(asset, depth);
  const texX = Math.floor(texture.width / 2);
  const texY = Math.floor(((row + 0.5 - top) / hpx) * texture.height);
  if (texY < 0 || texY >= texture.height) return { pixel: -1, texel: 0, texY };
  const texel = texture.pixels[texY * texture.width + texX];
  return { pixel: texel === 0 ? 0 : shadePixel(texel, shade(depth)), texel, texY };
}
/**
 * Поза оперативника в dist клетках от цели по одной из осей: все клетки между —
 * свободны (стены и незакрытые двери по контракту снапшота). Взгляд — ровно на
 * цель: lateral = 0, спрайт в центральном столбце. Расстановка спавнов — данные
 * content, поэтому поза ищется по фактической позиции, не по литералу карты.
 */
function poseAhead(map, doors, target, dist) {
  const cx = Math.floor(target.x);
  const cy = Math.floor(target.y);
  const free = (x, y) =>
    x >= 0 && y >= 0 && x < map.width && y < map.height && map.cells[y * map.width + x] === 0 &&
    !(doors ?? []).some((d) => d.x === x && d.y === y && d.state !== 'open');
  // Шаг [dx, dy] идёт ОТ цели к позе, поэтому взгляд — в противоположную сторону.
  for (const [dx, dy, angle] of [[0, -1, Math.PI / 2], [0, 1, -Math.PI / 2], [-1, 0, 0], [1, 0, Math.PI]]) {
    let clear = true;
    for (let i = 1; i <= dist; i++) {
      if (!free(cx + dx * i, cy + dy * i)) {
        clear = false;
        break;
      }
    }
    if (clear) return playerAt(cx + dx * dist + 0.5, cy + dy * dist + 0.5, angle);
  }
  return null;
}
{
  // Сам эталон: спрайт на клетку восточнее — глубина 1; сбоку от взгляда — 0.
  near('S4 эталон глубины: на клетку восточнее — 1', cameraDepth({ x: 2.5, y: 1.5 }, playerAt(1.5, 1.5, 0)), 1);
  near('S4 эталон глубины: сбоку от взгляда — 0', cameraDepth({ x: 1.5, y: 2.5 }, playerAt(1.5, 1.5, 0)), 0, 1e-12);
  near('S4 эталон глубины: взгляд на юг, спрайт южнее — 2', cameraDepth({ x: 3.5, y: 11.5 }, playerAt(3.5, 9.5, Math.PI / 2)), 2, 1e-12);

  // Каждая сущность настоящей карты по отдельности против кадра без сущностей:
  // изменившиеся пиксели — только внутри её проекции и только её цветами.
  game.draw({ ...real, entities: undefined });
  const empty = new Uint32Array(shown(state));
  const checks = [];
  const seen = [];
  for (const e of real.entities) {
    const asset = assetOf(e.spriteKey);
    const view = asset ?? { texture: -1, width: 1, height: 1, vMove: 0 };
    const depth = cameraDepth(e, realLead);
    game.draw({ ...real, entities: [e] });
    const buf = shown(state);
    let diff = 0;
    let outside = 0;
    const bounds = expectedBounds(e, view, realLead, depth);
    const source = asset ? spriteTex[asset.texture] : MISSING_TEXTURE;
    const colors = new Set();
    for (const v of source.pixels) if (v !== 0) colors.add(shadePixel(v, shade(depth)));
    for (let row = 0; row < H; row++) {
      for (let col = 0; col < W; col++) {
        const i = row * W + col;
        if (buf[i] === empty[i]) continue;
        diff++;
        if (col < Math.max(0, bounds.x0) || col >= Math.min(W, bounds.x1) || row < Math.max(0, bounds.y0) || row >= Math.min(H, bounds.y1) || !colors.has(buf[i])) outside++;
      }
    }
    if (diff > 0) seen.push(`#${e.id} ${e.spriteKey} (${diff} px)`);
    checks.push([`#${e.id} «${e.spriteKey}»: ${diff ? `${diff} пикселей в своей проекции` : 'за стенами'}`, outside === 0]);
  }
  allOf('S4 каждая сущность по отдельности: кадр отличается от пустого только её проекцией и её цветами', checks);
  console.log(`     видны с точки входа: ${seen.join(', ')}`);

  const raider = real.entities.find((e) => e.spriteKey === 'raider');
  const asset = assetOf('raider');
  // Спрайт по взгляду — в позе на 4 клетки от фактической позиции рейдера:
  // расстановка спавнов карты Рейда — данные content, прежний литерал устарел.
  const raiderPose = poseAhead(real.map, real.doors, raider, 4);
  isTrue('S4 у рейдера есть свободная линия взгляда в 4 клетки', raiderPose !== null, raiderPose ? `поза (${raiderPose.x}, ${raiderPose.y})` : 'нет');
  game.draw(withLead({ ...real, entities: [raider] }, raiderPose));
  const raiderDepth = cameraDepth(raider, raiderPose);
  near('S4 …глубина рейдера по взгляду = 4', raiderDepth, 4, 1e-9);
  // Опорная строка — от середины проекции рейдера: первая, где эталонный тексел
  // непрозрачен (границы текселей попиксельно не проверяем — SUMWOLF-30).
  const { top: raiderTop, hpx: raiderH } = spriteRows(asset, raiderDepth);
  const raiderMid = Math.floor(raiderTop + raiderH / 2);
  const expected = (() => {
    for (let d = 0; d < raiderH / 2; d++) {
      for (const row of [raiderMid + d, raiderMid - d]) {
        const e = expectedAheadPixel(spriteTex[asset.texture], asset, raiderDepth, row);
        if (e.texel !== 0) return { row, ...e };
      }
    }
    return { row: -1, pixel: -1, texel: 0, texY: -1 };
  })();
  isTrue('S4 …опорный тексель рейдера непрозрачен', expected.row >= 0, `строка ${expected.row}, texY=${expected.texY}, тексел ${rgbHex(pixelToRgb(expected.texel))}`);
  equal(
    `S4 …в полном кадре пиксель (160,${expected.row}) — тексель спрайта рейдера с затемнением дистанции 4`,
    px(CENTER, expected.row),
    expected.pixel,
  );
}

const poseFrames = [];
{
  // Кукловод по взгляду (глубина 2), настоящий предмет и предмет с незнакомым
  // ключом. Позы — от фактических позиций снапшота (poseAhead), в кадре —
  // только цель: проверка спрайта, а не расстановки остальных сущностей.
  const puppeteer = real.entities.find((e) => e.spriteKey === 'puppeteer');
  const medkit = real.entities.find((e) => e.spriteKey === 'item:medkit') ?? real.entities.find((e) => e.kind === 'item');
  const itemPose = poseAhead(real.map, real.doors, medkit, 2);
  const unknown = entity(99, medkit.x, medkit.y, 'no-such-key');
  const poses = [
    { name: 'Кукловод', key: 'puppeteer', player: poseAhead(real.map, real.doors, puppeteer, 2), target: puppeteer, entities: [puppeteer] },
    { name: 'аптечка', key: medkit.spriteKey, player: itemPose, target: medkit, entities: [medkit] },
    { name: 'незнакомый ключ', key: 'no-such-key', player: itemPose, target: unknown, entities: [unknown] },
  ];
  for (const pose of poses) {
    const s = withLead({ ...real, entities: pose.entities }, pose.player);
    game.draw(s);
    const asset = assetOf(pose.key);
    const depth = cameraDepth(pose.target, pose.player);
    const view = asset ?? { texture: -1, width: 1, height: 1, vMove: 0 };
    // Предмет стоит на полу: опорная строка — центр спрайта по вертикали, а не высота глаз.
    const { top, hpx } = spriteRows(view, depth);
    const row = Math.min(VIEW_END - 1, Math.max(VIEW_3D.y, Math.floor(top + hpx / 2)));
    near(`S5 ${pose.name} по взгляду: глубина 2`, depth, 2, 1e-9);
    const expected = asset
      ? expectedAheadPixel(spriteTex[asset.texture], asset, depth, row)
      : expectedAheadPixel(MISSING_TEXTURE, view, depth, row);
    isTrue('S5 …опорный тексель непрозрачен', expected.texel !== 0);
    equal(`S5 …пиксель (160,${row}) — ${asset ? 'тексель спрайта' : 'заглушка-ошибка'} с затемнением дистанции 2`, px(CENTER, row), expected.pixel);
    poseFrames.push(new Uint32Array(shown(state)));
  }
}

{
  // Вспышка попадания (SUMWOLF-100): адаптер читает возраст свежего попадания по
  // id сущности из индекса событий боя и выставляет его записи спрайта врага —
  // в том числе убитому этим ударом. Признак переписывается каждым кадром:
  // прошлого кадра не протекает.
  const NO_AGE = engine.NO_EVENT_AGE; // 2147483647: события нет
  const enemy = real.entities.find((e) => e.spriteKey === 'raider');
  const item = real.entities.find((e) => e.kind === 'item') ?? real.entities[real.entities.length - 1];
  const hitEvent = (entityId, tick, seq) => ({ kind: 'enemyHit', tick, seq, playerId: 0, entityId, damage: 5 });
  const combat = engine.createCombatAges();
  equal('S7 без индекса попаданий у записи нет возраста (NO_EVENT_AGE)', world.sprites([enemy, item])[0].flashAge, NO_AGE);
  engine.scanCombatAges([hitEvent(enemy.id, 40, 1), hitEvent(enemy.id, 42, 2)], 45, undefined, combat);
  const list = world.sprites([enemy, item], undefined, combat.enemyHits);
  equal('S7 два попадания в окне (тики 40 и 42, снапшот 45): возраст свежего — 3, вспышка перезапускается', `${list[0].flashAge}/${list[1].flashAge}`, `3/${NO_AGE}`);
  engine.scanCombatAges([hitEvent(enemy.id, 43, 3), hitEvent(enemy.id, 41, 4)], 45, undefined, combat);
  world.sprites([enemy, item], undefined, combat.enemyHits);
  equal('S7 …и вне зависимости от порядка событий в окне', String(list[0].flashAge), '2');
  const dead = world.sprites([{ ...enemy, dead: true }, { ...enemy, id: enemy.id + 500, dead: true }], undefined, combat.enemyHits);
  equal('S7 смертельный удар вспыхивает как любой: убитому с попаданием в окне — тот же возраст, что живому; убитому без попадания — нет', dead.map((s) => String(s.flashAge)).join(','), `2,${NO_AGE}`);
  const shots = world.sprites([], [{ id: enemy.id, x: enemy.x, y: enemy.y, spriteKey: 'projectile:ball' }], combat.enemyHits);
  equal('S7 снаряд попаданий не имеет — даже если id совпал с раненым врагом', String(shots[0].flashAge), String(NO_AGE));
  const noHits = world.sprites([enemy], undefined);
  report(noHits[0] === list[0] && noHits[0].flashAge === NO_AGE, 'S7 кадр без индекса: та же запись, возраст прошлого кадра не протёк');
  engine.scanCombatAges([hitEvent(enemy.id, 45, 5)], 45, undefined, combat);
  world.sprites([enemy], undefined, combat.enemyHits);
  equal('S7 …и снова с попаданием: возраст 0', String(list[0].flashAge), '0');
  engine.scanCombatAges(undefined, 46, undefined, combat);
  world.sprites([enemy], undefined, combat.enemyHits);
  equal('S7 …журнала нет (снапшот без events) — прошлого кадра не протекло: NO_EVENT_AGE', String(list[0].flashAge), String(NO_AGE));
  engine.scanCombatAges([hitEvent(enemy.id, 50, 6)], 45, undefined, combat);
  world.sprites([enemy], undefined, combat.enemyHits);
  equal('S7 событие из «будущего» не показывается', String(list[0].flashAge), String(NO_AGE));
}

{
  // Фикстуры смерти и стадий урона (SUMWOLF-139) — что движок прочтёт у сущности
  // при выборе кадра. Живой враг несёт пару hp/maxHp (стадия урона по убыванию
  // hp), убитый — тройку dead + anim 'death' + animPhase (кадры падения, затем
  // труп; sim выдаёт её — tests/sim/death-smoke.mjs). Здесь — только то, что
  // фикстуры render-смоуков этой форме соответствуют и труп не выбрасывается
  // адаптером: убитый остаётся в кадре до конца Рейда.
  const foes = real.entities.filter((e) => ['raider', 'soldier', 'puppet', 'puppeteer'].includes(e.spriteKey));
  isTrue(
    'S8 фикстуры врагов из снапшота живы: dead = false и пара hp/maxHp — целые, 0 < hp <= maxHp (источник стадий урона)',
    foes.length > 0 && foes.every((e) => e.dead === false && Number.isInteger(e.hp) && Number.isInteger(e.maxHp) && e.hp > 0 && e.hp <= e.maxHp),
    foes.map((e) => `${e.spriteKey}:${e.hp}/${e.maxHp}`).join(' '),
  );
  const base = foes[0];
  const corpse = { ...base, id: base.id + 900, dead: true, anim: 'death', animPhase: 1, x: base.x + 2 };
  const listed = world.sprites([corpse, base]);
  const inCell = listed.filter((s) => s.x === corpse.x && s.y === corpse.y);
  equal('S8 труп-фикстура (dead + anim death + animPhase 1) доходит до кадра: ровно один спрайт в его клетке', inCell.length, 1);
  isTrue('S8 …спрайт трупа с настоящим кадром: положительные ширина и высота (кадр выбирает движок)', inCell.length === 1 && inCell[0].width > 0 && inCell[0].height > 0, `${inCell[0]?.width}x${inCell[0]?.height}`);
}

// ============================================================================
console.log('\n== T. Текст кадра «М-8» ==');
const atlas = frameText.atlas;
const zeros = () => new Uint32Array(W * H);
/** Независимая растеризация глифа: Map «индекс пикселя → Rgb». */
function referenceGlyph(glyph, x, y, color, scale) {
  const set = new Map();
  glyph.rows.forEach((row, gy) => {
    for (let gx = 0; gx < glyph.width; gx++) {
      if (!((row >>> gx) & 1)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const cx = x + gx * scale + dx;
          const cy = y + gy * scale + dy;
          if (cx >= 0 && cx < W && cy >= 0 && cy < H) set.set(cy * W + cx, color);
        }
      }
    }
  });
  return set;
}
/** Независимая растеризация строки по кодовым точкам и маскам атласа. */
function referenceText(source, text, x, y, color, scale = 1) {
  const set = new Map();
  Array.from(text).forEach((sign, i) => {
    if (sign.codePointAt(0) <= 0x20) return;
    const glyph = source.glyphs.get(sign) ?? source.glyphs.get(source.fallback);
    if (!glyph) return;
    for (const [index, value] of referenceGlyph(glyph, x + i * source.advance * scale, y, color, scale)) set.set(index, value);
  });
  return set;
}
/** Первый несовпавший пиксель всего кадра против эталона (-1 — кадры равны). */
function firstMismatch(frame, expected, background = zeros()) {
  const buf = frame.pixels;
  for (let i = 0; i < buf.length; i++) {
    const want = expected.has(i) ? toPixel(expected.get(i)) : background[i];
    if (buf[i] !== want) return i;
  }
  return -1;
}
const G8 = { color: P.G8 };
const TITLE = 'СУМРАК 2096'; // 11 кодовых точек: 6 букв, пробел, 4 цифры
const TITLE_WIDTH = Array.from(TITLE).length * 6;

{
  equal('T0 доступ к тексту — замороженный объект из 5 членов, Renderer не тронут', `${Object.isFrozen(frameText)}/${Object.keys(frameText).sort().join(',')}`, 'true/atlas,draw,drawGlyph,icons,measure');
  equal(
    'T0 …у CanvasRenderer собственные члены — контракт Renderer (draw/setOverlay/dispose) плюс высота вида на Рейд (setViewHeight, viewHeight; SUMWOLF-229 — расширение ждёт решения architect о слоте в Renderer) и переход смерти §5.4 (setDeathAge, SUMWOLF-105: возраст подаёт точка сборки ДО draw, 36 тиков подъём горизонта 24 px — тоже ждёт слота)',
    Object.getOwnPropertyNames(rendererMod.CanvasRenderer.prototype).filter((n) => n !== 'constructor').sort().join(','),
    'dispose,draw,setDeathAge,setOverlay,setViewHeight,viewHeight',
  );
  equal('T0 …frameText.drawGlyph — та же операция движка, что в public API', frameText.drawGlyph === engine.drawGlyph, true);
  equal('T0 …frameText.atlas — тот атлас, что генерирует src/assets (по значению)', [...frameText.atlas.glyphs].every(([k, g]) => font.createFontM8().glyphs.get(k)?.rows.join() === g.rows.join()) && frameText.atlas.glyphs.size === font.createFontM8().glyphs.size, true);
  equal('T0 метрики «М-8» (DESIGN §3.1): шаг 6, строка 8', `${atlas.advance}/${atlas.lineHeight}`, '6/8');
  isTrue('T0 …набор знаков непустой, fallback в наборе', atlas.glyphs.size > 100 && atlas.glyphs.has(atlas.fallback), `${atlas.glyphs.size} знаков, fallback U+${atlas.fallback.codePointAt(0).toString(16).toUpperCase()}`);
  equal('T0 …знак замены — тот же, что объявляет src/assets', atlas.fallback, font.M8_FALLBACK);
  equal(
    'T0 …каждый знак атласа согласован: рядов = высота, ширина и высота — метрики атласа',
    [...atlas.glyphs].filter(([, g]) => g.rows.length !== g.height || g.width !== atlas.glyphW || g.height !== atlas.glyphH).length,
    0,
  );
  const iconAtlas = font.createHudIcons();
  const icons = frameText.icons;
  const sameIcons = [...icons].every(([k, g]) => {
    const other = iconAtlas.get(k);
    return other && other.width === g.width && other.height === g.height && other.rows.length === g.rows.length && g.rows.every((row, i) => row === other.rows[i]);
  });
  equal(
    'T0 иконки HUD: те же глифы по тем же ключам, что генерирует src/assets',
    `${icons.size}/${sameIcons}/${iconAtlas.size}`,
    `${iconAtlas.size}/true/${iconAtlas.size}`,
  );
  isTrue('T0 …каждая иконка — согласованный глиф', [...icons.values()].every((g) => g.rows.length === g.height && g.width > 0));

  equal(`T1 measureText «${TITLE}» 1× = 11 знаков × 6`, frameText.measure(TITLE), TITLE_WIDTH);
  equal('T1 …2× = 132', frameText.measure(TITLE, { scale: 2 }), TITLE_WIDTH * 2);
  equal('T1 …3× = 198', frameText.measure(TITLE, { scale: 3 }), TITLE_WIDTH * 3);
  equal('T1 …пустая строка = 0', frameText.measure(''), 0);
  equal('T1 …по кодовым точкам: суррогатная пара — один знак', `${frameText.measure('\u{1F600}')}/${frameText.measure('\u{1F600}\u{1F600}')}`, '6/12');
  equal('T1 …одиночный суррогат — тоже один знак', frameText.measure('\ud83d'), 6);
  equal('T1 …опции не заданы = 1×', frameText.measure(TITLE, undefined), TITLE_WIDTH);
  equal('T1 …единая передача масштаба: объект DrawTextOptions годится для measure', frameText.measure(TITLE, { color: P.G8, scale: 2 }), TITLE_WIDTH * 2);
}

{
  const frame = new FrameBuffer(W, H);
  const lit = (buf) => {
    let n = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] !== 0) n++;
    return n;
  };
  equal(`T2 drawText «${TITLE}» возвращает ширину строки`, frameText.draw(frame, TITLE, 10, 10, G8), TITLE_WIDTH);
  equal('T2 …весь кадр равен эталону (маски атласа, цвет g8)', firstMismatch(frame, referenceText(atlas, TITLE, 10, 10, P.G8)), -1);
  const litCount = lit(frame.pixels);
  isTrue('T2 …знаки дают пиксели, фон не тронут', litCount > 100 && litCount < TITLE_WIDTH * 8, `${litCount} пикселей`);
  equal('T2 …пиксель знака — точный токен g8, без затемнения', rgbHex(pixelToRgb(frame.pixels[10 * W + 11])), rgbHex(P.G8));

  const frame2 = new FrameBuffer(W, H);
  equal('T3 масштаб 2×: ширина 132', frameText.draw(frame2, TITLE, 94, 4, { color: P.G7, scale: 2 }), TITLE_WIDTH * 2);
  equal('T3 …весь кадр равен эталону (каждый бит — квадрат 2×2)', firstMismatch(frame2, referenceText(atlas, TITLE, 94, 4, P.G7, 2)), -1);
  equal('T3 …пикселей ровно в 4 раза больше', lit(frame2.pixels), litCount * 4);

  const frame3 = new FrameBuffer(W, H);
  equal('T4 строчные, цифры, слэш: ширина 15 знаков', frameText.draw(frame3, 'Здоровье 100/75', 4, 164, { color: P.G5 }), 90);
  equal('T4 …весь кадр равен эталону', firstMismatch(frame3, referenceText(atlas, 'Здоровье 100/75', 4, 164, P.G5)), -1);
}

{
  // За краем кадра: рисуется только видимая часть, ошибкой не считается.
  const cases = [
    ['x = -3', -3, 12],
    ['x = 317', 317, 12],
    ['y = -4', 12, -4],
    ['y = 197', 12, 197],
    ['x = 400 (целиком вне)', 400, 12],
    ['y = 250 (целиком вне)', 12, 250],
  ];
  const checks = [];
  for (const [name, x, y] of cases) {
    const frame = new FrameBuffer(W, H);
    const width = frameText.draw(frame, 'АБВ', x, y, G8);
    checks.push([`${name}: кадр = эталон`, firstMismatch(frame, referenceText(atlas, 'АБВ', x, y, P.G8)) === -1]);
    checks.push([`${name}: ширина 18`, width === 18]);
  }
  allOf('T5 обрезка краем кадра', checks);
  const glyphA = atlas.glyphs.get('А');
  equal('T5 drawGlyph целиком за краем → false', frameText.drawGlyph(new FrameBuffer(W, H), glyphA, 400, 10, G8), false);
  equal('T5 drawGlyph целиком за краем по y → false', frameText.drawGlyph(new FrameBuffer(W, H), glyphA, 10, 200, G8), false);
  equal('T5 drawGlyph в кадре → true', frameText.drawGlyph(new FrameBuffer(W, H), glyphA, 10, 10, G8), true);
  const partial = new FrameBuffer(W, H);
  report(frameText.drawGlyph(partial, glyphA, -3, 10, G8), 'T5 drawGlyph частично за краем → true (хотя бы один пиксель)');
  equal('T5 …обрезанный глиф = эталону', firstMismatch(partial, referenceGlyph(glyphA, -3, 10, P.G8, 1)), -1);
}

{
  // Пробел и служебные знаки — пустая клетка полного шага, без fallback.
  const frame = new FrameBuffer(W, H);
  frameText.draw(frame, '\n\t\rА', 10, 10, G8);
  equal('T6 "\\n\\t\\r" = три пустые клетки: «А» на месте, глифа замены нет', firstMismatch(frame, referenceText(atlas, 'А', 28, 10, P.G8)), -1);
  const frame2 = new FrameBuffer(W, H);
  frameText.draw(frame2, 'СУ РАК', 10, 10, G8);
  const spaced = new Map([...referenceText(atlas, 'СУ', 10, 10, P.G8), ...referenceText(atlas, 'РАК', 28, 10, P.G8)]);
  equal('T6 …пробел — пустая клетка полного шага', firstMismatch(frame2, spaced), -1);
  equal('T6 …ширина не зависит от того, что не нарисовано', frameText.measure('\n\t\rА'), 24);

  // Отсутствующий знак → fallback; нет и его — пустая клетка.
  const sign = atlas.glyphs.get(atlas.fallback);
  const missing = new FrameBuffer(W, H);
  frameText.draw(missing, 'АËБ', 10, 10, G8);
  equal(
    'T7 отсутствующий в наборе знак → глиф замены',
    firstMismatch(missing, new Map([...referenceText(atlas, 'А', 10, 10, P.G8), ...referenceGlyph(sign, 16, 10, P.G8, 1), ...referenceText(atlas, 'Б', 22, 10, P.G8)])),
    -1,
  );
  const emoji = new FrameBuffer(W, H);
  frameText.draw(emoji, '\u{1F600}', 10, 10, G8);
  equal('T7 …эмодзи (суррогатная пара) — тоже глиф замены, одна клетка', firstMismatch(emoji, referenceGlyph(sign, 10, 10, P.G8, 1)), -1);
  const lone = new FrameBuffer(W, H);
  frameText.draw(lone, '\ud83dБ', 10, 10, G8);
  equal(
    'T7 …одиночный суррогат не роняет отрисовку: глиф замены и следующий знак на месте',
    firstMismatch(lone, new Map([...referenceGlyph(sign, 10, 10, P.G8, 1), ...referenceText(atlas, 'Б', 16, 10, P.G8)])),
    -1,
  );
  const hollow = new FrameBuffer(W, H);
  const widthHollow = engine.drawText(hollow, { ...atlas, fallback: 'Ë' }, 'АËБ', 10, 10, G8);
  equal(
    'T7 …нет и fallback → пустая клетка полного шага',
    `${widthHollow}/${firstMismatch(hollow, new Map([...referenceText(atlas, 'А', 10, 10, P.G8), ...referenceText(atlas, 'Б', 22, 10, P.G8)]))}`,
    '18/-1',
  );
  const voidAtlas = new FrameBuffer(W, H);
  equal(
    'T7 …пустой атлас: строка не рисуется, но занимает место',
    `${engine.drawText(voidAtlas, { ...atlas, glyphs: new Map() }, TITLE, 0, 0, G8)}/${voidAtlas.pixels.some((v) => v !== 0)}`,
    `${TITLE_WIDTH}/false`,
  );
  const control = new FrameBuffer(W, H);
  engine.drawText(control, { ...atlas, glyphs: new Map() }, '', 10, 10, G8);
  equal('T7 …служебный знак не подменяется глифом замены: U+0001 пуст даже в пустом атласе', control.pixels.some((v) => v !== 0), false);
  // Кэш атласа не замечает подмены набора: другой атлас — другая таблица.
  const other = { ...atlas, glyphs: new Map([['А', atlas.glyphs.get('Б')]]) };
  const swapped = new FrameBuffer(W, H);
  engine.drawText(swapped, other, 'А', 10, 10, G8);
  equal('T7 …знаки разных атласов не смешиваются', firstMismatch(swapped, referenceText(other, 'А', 10, 10, P.G8)), -1);
}

{
  // Иконки HUD 8×8 — drawGlyph, цвет задаёт состояние.
  const iconKey = [...frameText.icons.keys()].find((k) => k === 'icon:medkit') ?? [...frameText.icons.keys()][0];
  const icon = frameText.icons.get(iconKey);
  const frame = new FrameBuffer(W, H);
  report(frameText.drawGlyph(frame, icon, 20, 20, { color: P.G7, scale: 2 }), `T8 иконка «${iconKey}» в масштабе 2× нарисована`);
  equal('T8 …весь кадр равен эталону по маскам иконки', firstMismatch(frame, referenceGlyph(icon, 20, 20, P.G7, 2)), -1);
  let bits = 0;
  for (const row of icon.rows) for (let gx = 0; gx < icon.width; gx++) bits += (row >>> gx) & 1;
  let litCount = 0;
  for (let i = 0; i < frame.pixels.length; i++) if (frame.pixels[i] !== 0) litCount++;
  equal('T8 …пикселей = 4 × число единичных битов иконки', litCount, 4 * bits);
  const muted = new FrameBuffer(W, H);
  frameText.drawGlyph(muted, icon, 20, 20, { color: P.G4, scale: 2 });
  isTrue('T8 …цвет задаёт вызывающий: тот же глиф цветом g4', muted.pixels.some((v) => v === toPixel(P.G4)) && !muted.pixels.some((v) => v === toPixel(P.G7)));
}

{
  // Отказ — исключением; проверки срабатывают до первого пикселя.
  const frame = new FrameBuffer(W, H);
  const glyph = atlas.glyphs.get('А');
  const cases = [
    ['drawText x = 1.5', () => frameText.draw(frame, TITLE, 1.5, 10, G8)],
    ['drawText y = 0.5', () => frameText.draw(frame, TITLE, 10, 0.5, G8)],
    ['drawText scale = 1.5', () => frameText.draw(frame, TITLE, 10, 10, { color: P.G8, scale: 1.5 })],
    ['drawText scale = 0', () => frameText.draw(frame, TITLE, 10, 10, { color: P.G8, scale: 0 })],
    ['drawText scale = -1', () => frameText.draw(frame, TITLE, 10, 10, { color: P.G8, scale: -1 })],
    ['drawText scale = NaN', () => frameText.draw(frame, TITLE, 10, 10, { color: P.G8, scale: Number.NaN })],
    ['drawText scale = Infinity', () => frameText.draw(frame, TITLE, 10, 10, { color: P.G8, scale: Number.POSITIVE_INFINITY })],
    ['drawText x = NaN', () => frameText.draw(frame, TITLE, Number.NaN, 10, G8)],
    ['drawText y = -0.25', () => frameText.draw(frame, TITLE, 10, -0.25, G8)],
    ['drawGlyph x = 3.5', () => frameText.drawGlyph(frame, glyph, 3.5, 10, G8)],
    ['drawGlyph y = -1.5', () => frameText.drawGlyph(frame, glyph, 10, -1.5, G8)],
    ['drawGlyph scale = 2.5', () => frameText.drawGlyph(frame, glyph, 10, 10, { color: P.G8, scale: 2.5 })],
    ['measureText scale = 0.5', () => frameText.measure(TITLE, { scale: 0.5 })],
    ['measureText scale = NaN', () => frameText.measure(TITLE, { scale: Number.NaN })],
    ['measureText: дробный шаг атласа', () => engine.measureText({ ...atlas, advance: 5.5 }, TITLE)],
    ['drawText: нулевой шаг атласа', () => engine.drawText(frame, { ...atlas, advance: 0 }, TITLE, 0, 0, G8)],
  ];
  const silent = cases.filter(([, fn]) => !(throws(fn) instanceof Error)).map(([name]) => name);
  equal('T9 нецелые масштаб и координаты, испорченный атлас — исключение', silent.join('; ') || `все ${cases.length} бросают`, `все ${cases.length} бросают`);

  const broken = { width: 6, height: 7, rows: [1, 2, 3] };
  isTrue('T9 rows.length ≠ glyph.height → исключение (drawGlyph)', throws(() => frameText.drawGlyph(frame, broken, 10, 10, G8)) instanceof Error);
  isTrue('T9 …и через drawText', throws(() => engine.drawText(frame, { ...atlas, glyphs: new Map([['А', broken]]) }, 'А', 10, 10, G8)) instanceof Error);
  equal('T9 …после исключений кадр не тронут', frame.pixels.some((v) => v !== 0), false);

  const fine = throws(() => {
    frameText.draw(frame, TITLE, -12, -3, { color: P.G8, scale: 3 });
    frameText.draw(frame, TITLE, -0, -0, G8);
  });
  equal('T10 целые отрицательные координаты и −0 допустимы (глиф обрезается)', fine, null);
  const scaled = new FrameBuffer(W, H);
  equal(
    'T10 …масштаб 3× без верхней границы = эталону',
    [frameText.draw(scaled, TITLE, -12, -3, { color: P.G8, scale: 3 }), firstMismatch(scaled, referenceText(atlas, TITLE, -12, -3, P.G8, 3))].join('/'),
    `${TITLE_WIDTH * 3}/-1`,
  );
  // Абсурдный масштаб: работа ограничена кадром, а не масштабом; результат = эталону.
  const huge = new FrameBuffer(W, H);
  const tHuge = performance.now();
  const hugeWidth = frameText.draw(huge, 'А', -4000, -7000, { color: P.G8, scale: 1000000 });
  const msHuge = performance.now() - tHuge;
  equal(
    'T10 …масштаб 10⁶ с глифом за краем: кадр пуст, ширина 6 000 000',
    [huge.pixels.some((v) => v !== 0), hugeWidth].join('/'),
    'false/6000000',
  );
  isTrue('T10 …и не зависает: < 50 мс', msHuge < 50, `${msHuge.toFixed(2)} мс`);
  // Эталон для огромного масштаба — тоже только видимая часть: пересечение квадрата
  // пикселя знака с кадром, по строкам кадра (иначе сам эталон перебирает scale²).
  const wideGlyph = [...atlas.glyphs].find(([, g]) => ((g.rows[0] >>> 0) & 1) === 1)?.[0] ?? 'А';
  const wide = atlas.glyphs.get(wideGlyph);
  const HUGE = 1000000;
  const hugeX = -2;
  const hugeY = -3;
  const expectedHuge = new Map();
  wide.rows.forEach((row, gy) => {
    for (let gx = 0; gx < wide.width; gx++) {
      if (!((row >>> gx) & 1)) continue;
      const x0 = hugeX + gx * HUGE;
      const y0 = hugeY + gy * HUGE;
      const x1 = Math.min(W, x0 + HUGE);
      const y1 = Math.min(H, y0 + HUGE);
      for (let py = Math.max(0, y0); py < y1; py++) for (let px = Math.max(0, x0); px < x1; px++) expectedHuge.set(py * W + px, P.G8);
    }
  });
  const hugeVisible = new FrameBuffer(W, H);
  const tHugeVisible = performance.now();
  const drawnHuge = frameText.drawGlyph(hugeVisible, wide, hugeX, hugeY, { color: P.G8, scale: HUGE });
  const msHugeVisible = performance.now() - tHugeVisible;
  isTrue(`T10 …масштаб 10⁶, знак «${wideGlyph}» виден в кадр: ${expectedHuge.size} пикселей`, drawnHuge && expectedHuge.size > 0);
  equal('T10 …видимая часть = эталону', firstMismatch(hugeVisible, expectedHuge), -1);
  isTrue('T10 …и не зависает: < 50 мс', msHugeVisible < 50, `${msHugeVisible.toFixed(2)} мс`);
}

const textFramePixels = (() => {
  // Текст поверх настоящего кадра: знаки точные, остальной кадр не тронут.
  game.draw(real);
  const frame = new FrameBuffer(W, H, new Uint32Array(shown(state)));
  const before = new Uint32Array(frame.pixels);
  const titleX = (W - TITLE_WIDTH * 2) / 2;
  frameText.draw(frame, TITLE, titleX, 4, { color: P.G8, scale: 2 });
  // Пробные подписи (не раскладка HUD): «Таймер 11:52» — 72 px, вторая строка правее.
  frameText.draw(frame, 'Таймер 11:52', 4, 182, { color: P.G8 });
  frameText.draw(frame, 'Здоровье 100', 80, 182, { color: P.G7 });
  const textSet = new Map([
    ...referenceText(atlas, 'Таймер 11:52', 4, 182, P.G8),
    ...referenceText(atlas, 'Здоровье 100', 80, 182, P.G7),
    ...referenceText(atlas, TITLE, titleX, 4, P.G8, 2),
  ]);
  let wrong = 0;
  for (let i = 0; i < frame.pixels.length; i++) {
    const want = textSet.has(i) ? toPixel(textSet.get(i)) : before[i];
    if (frame.pixels[i] !== want) wrong++;
  }
  equal('T11 текст поверх кадра игры: вне знаков кадр побайтно прежний', wrong, 0);
  return new Uint32Array(frame.pixels);
})();

{
  // T12 — знак ∞ U+221E (§4.11 v1.5.5, SUMWOLF-179): эталон — бит-карта DESIGN,
  // разобранная здесь независимо от src/assets (строго так же: `#` — бит, столбец 5 пуст).
  const INF = '∞';
  const DESIGN_INF = '.....|.....|.#.#.|#.#.#|.#.#.|.....|.....';
  const rowsOf = (art) => art.split('|').map((row) => [...row].reduce((bits, ch, x) => (ch === '#' ? bits | (1 << x) : bits), 0));
  const expectedRows = rowsOf(DESIGN_INF);
  const inf = atlas.glyphs.get(INF);
  isTrue('T12 знак ∞ U+221E есть в атласе «М-8» (ключ — одна кодовая точка BMP)', inf !== undefined);
  if (inf === undefined) throw new Error('T12: знак ∞ отсутствует в атласе');
  equal('T12 …клетка 6×7, семь рядов', `${inf.width}x${inf.height}/${inf.rows.length}`, '6x7/7');
  equal(`T12 …бит-карта = канон §4.11 «${DESIGN_INF}»`, inf.rows.join(','), expectedRows.join(','));
  // Чернила 5×3: столбцы 0–4, ряды 2–4 (столбец 5 — просвет).
  let inkCols = 0;
  let inkRows = 0;
  let inkN = 0;
  inf.rows.forEach((row, y) => {
    for (let x = 0; x < 6; x++) {
      if (!((row >>> x) & 1)) continue;
      inkCols |= 1 << x;
      inkRows |= 1 << y;
      inkN++;
    }
  });
  equal('T12 …чернила 5×3: столбцы 0–4 (столбец 5 пуст), ряды 2–4, 7 текселов', `${inkCols.toString(2)}/${inkRows.toString(2)}/${inkN}`, `${(0b11111).toString(2)}/${(0b11100).toString(2)}/7`);
  // Симметрия по столбцу 2 (центр чернил) и ряду 3 (центр клетки) — как у ▲ ● ▪.
  const mirror = (row) => {
    let m = 0;
    for (let x = 0; x < 5; x++) if ((row >>> x) & 1) m |= 1 << (4 - x);
    return m;
  };
  isTrue('T12 …симметричен по столбцу 2 (каждый ряд) и по ряду 3', inf.rows.every((row) => row === mirror(row)) && inf.rows[2] === inf.rows[4]);
  // Два ромба, соприкасающиеся вершинами: левый {(1,2),(0,3),(2,3),(1,4)},
  // правый {(3,2),(2,3),(4,3),(3,4)}; общая точка ровно одна — (2, 3).
  const has = (x, y) => Boolean((inf.rows[y] >>> x) & 1);
  const left = [[1, 2], [0, 3], [2, 3], [1, 4]];
  const right = [[3, 2], [2, 3], [4, 3], [3, 4]];
  const shared = left.filter(([x, y]) => right.some(([rx, ry]) => rx === x && ry === y));
  equal('T12 …два ромба соприкасаются вершинами: общая точка одна — (2, 3)', `${shared.length}/${shared[0]?.join(',')}`, '1/2,3');
  isTrue('T12 …все восемь вершин обоих ромбов — чернила', [...left, ...right].every(([x, y]) => has(x, y)));
  equal('T12 …закрытый набор знаков в строке §4.11: ▲ ● ▪ ∞ ’ — все в атласе', ['▲', '●', '▪', INF, font.M8_APOSTROPHE].map((s) => atlas.glyphs.has(s)).join('/'), 'true/true/true/true/true');
  // ’ U+2019 (SUMWOLF-341): канон-бит-карта в DESIGN §3.1 не задана — пин
  // presence и клетка; вид ловится пиксельно в H13b (подпись Короля).
  const apostropheGlyph = atlas.glyphs.get(font.M8_APOSTROPHE);
  equal('T12 …клетка ’ U+2019 — 6×7, семь рядов', apostropheGlyph === undefined ? 'нет' : `${apostropheGlyph.width}x${apostropheGlyph.height}/${apostropheGlyph.rows.length}`, '6x7/7');
  // drawText — не иконка: одна клетка, шаг 6, точные тексели, цвет задаёт вызывающий.
  equal('T12 measureText «∞» = 6 (одна клетка)', frameText.measure(INF), 6);
  const f1 = new FrameBuffer(W, H);
  equal('T12 drawText «∞» возвращает ширину 6', frameText.draw(f1, INF, 10, 10, { color: P.G5 }), 6);
  equal('T12 …весь кадр = эталону по маске знака, цвет g5', firstMismatch(f1, referenceGlyph(inf, 10, 10, P.G5, 1)), -1);
  equal('T12 …пиксель знака — точный токен g5 (верхняя вершина левого ромба)', rgbHex(pixelToRgb(f1.pixels[12 * W + 11])), rgbHex(P.G5));
  const f2 = new FrameBuffer(W, H);
  frameText.draw(f2, '/∞', 10, 10, { color: P.G5 });
  equal('T12 …в строке рядом со слэшем: «/∞» = 12 px, каждый знак на своём шаге', [frameText.measure('/∞'), firstMismatch(f2, referenceText(atlas, '/∞', 10, 10, P.G5))].join('/'), '12/-1');
  const f3 = new FrameBuffer(W, H);
  frameText.draw(f3, INF, 20, 20, { color: P.G8, scale: 2 });
  equal('T12 …масштаб 2× (квадраты 2×2) = эталону', firstMismatch(f3, referenceGlyph(inf, 20, 20, P.G8, 2)), -1);
  equal('T12 …в иконках 8×8 знака нет — рисуется drawText, не drawGlyph-иконкой', [...frameText.icons.keys()].filter((k) => k === INF || k.includes('inf')).length, 0);
}

// ============================================================================
console.log('\n== U. Детерминизм и скорость ==');
let msFrame = 0;
let msText = 0;
{
  const a = makeCanvas();
  const b = makeCanvas();
  const ra = new CanvasRenderer(a.canvas);
  const rb = new CanvasRenderer(b.canvas);
  ra.draw(real);
  const first = new Uint32Array(shown(a.state));
  ra.draw(real);
  const second = shown(a.state);
  rb.draw(real);
  const other = shown(b.state);
  report(first.every((v, i) => v === second[i]), 'U1 тот же снапшот → тот же кадр');
  report(first.every((v, i) => v === other[i]), 'U1 …другой экземпляр рендерера → тот же кадр');

  const many = {
    ...real,
    entities: Array.from({ length: 24 }, (_, i) => ({ ...real.entities[i % real.entities.length], id: 100 + i, x: 1.5 + (i % 6) * 0.3, y: 1.2 + Math.floor(i / 6) * 0.15 })),
  };
  const dt = (0.5 * Math.sqrt(2)) / 60;
  for (let i = 0; i < 100; i++) {
    ra.draw(real);
    sim.update(dt);
  }
  let t0 = performance.now();
  const frames = 600;
  for (let i = 0; i < frames; i++) {
    sim.update(dt);
    ra.draw(sim.getSnapshot());
  }
  msFrame = (performance.now() - t0) / frames;
  isTrue('U2 скорость: CanvasRenderer.draw(snap) со снапшотом Sim, среднее < 8 мс/кадр', msFrame < 8, `${msFrame.toFixed(3)} мс/кадр (бюджет 16.7 мс)`);
  t0 = performance.now();
  for (let i = 0; i < frames; i++) ra.draw(many);
  const msMany = (performance.now() - t0) / frames;
  isTrue('U2 …24 перекрывающихся спрайта: < 8 мс/кадр', msMany < 8, `${msMany.toFixed(3)} мс/кадр`);

  const textFrame = new FrameBuffer(W, H, new Uint32Array(shown(a.state)));
  const lines = [
    ['Таймер', 4, 168, P.G5, 1],
    ['11:52', 4, 176, P.G8, 2],
    ['Здоровье', 72, 168, P.G5, 1],
    ['100', 76, 176, P.G8, 2],
    ['Патроны', 186, 168, P.G5, 1],
    ['5/36', 186, 176, P.G8, 2],
    ['Убито 12', 120, 176, P.G8, 1],
    ['Цель: уничтожить Кукловода', 80, 4, P.G7, 1],
  ];
  // Индексный цикл по готовому массиву записей: for-of с деструктуризацией в
  // Maglev аллоцирует на каждой итерации — мусор самого теста, тиры плавают.
  const rows = lines.map(([text, x, y, color, scale]) => [text, x, y, { color, scale }]);
  const drawHud = (n) => {
    for (let i = 0; i < n; i++)
      for (let k = 0; k < rows.length; k++) {
        const row = rows[k];
        frameText.draw(textFrame, row[0], row[1], row[2], row[3]);
      }
  };
  drawHud(200);
  t0 = performance.now();
  drawHud(frames);
  msText = (performance.now() - t0) / frames;
  msText = (performance.now() - t0) / frames;
  isTrue('U3 скорость: 8 строк HUD кириллицей и цифрами, среднее < 0.5 мс/кадр', msText < 0.5, `${msText.toFixed(4)} мс/кадр`);
}

// ============================================================================
console.log('\n== A. Аллокации: число GC за большой прогон ==');
// Метод: цикл, который ничего не создаёт, сборщик мусора не будит вовсе; любое
// создание в young generation рано или поздно даёт Scavenge. Чувствительность
// проверяется эталоном — 16 Б на вызов при том же N обязаны ловиться.
// Правила измерения, найденные опытным путём:
//  - прогрев — тем же замыканием, что и замер: компиляция нового замыкания
//    внутри окна сама даёт GC;
//  - никаких литералов объектов в теле измеряемого цикла: опции создаются
//    заранее, иначе считается мусор самого теста;
//  - ни for-of, ни деструктуризаций в теле измеряемого цикла: for-of по
//    массиву с деструктуризацией аллоцирует в Maglev на каждой итерации
//    (в TurboFan тот же цикл чистый — отсюда плавающие результаты).
// Эталон 16 Б/вызов на N = 400 000 ловится, пока молодое поколение мало:
// после аллоцирующего цикла new space растёт и метод слепнет. Поэтому смоук
// запускается с --max-semi-space-size=1 (npm run test:wiring).
// Сэмплирующий профилировщик здесь не годится: он не видит inline-аллокации
// скомпилированного кода и занижает объём в сотни раз.
//
// Шум замера односторонний (SUMWOLF-287/379): лишние сборки в окне дают
// редьюсер памяти V8 и адаптивный размер young generation на паузах между
// окнами — в процессе смоука (вить-сборки, сотни кадров, PNG-дампы до секции)
// счёт «плавает» на ±1 независимо от измеряемого кода. Поэтому замер — ТРИ
// окна, пин берёт МИНИМУМ (SUMWOLF-379, прецеденты: «мин из 3 замеров» H9,
// «медиана прогонов» аудио-380): одиночная лишняя сборка больше не роняет пин,
// а УСТОЙЧИВАЯ аллокация даёт сборки в каждом окне (аллокация ≥ размера
// young generation за окно будит Scavenge всегда). Что минимум не ослеп,
// проверяет калибровка A0: эталон обязан ловиться в КАЖДОМ окне.
let gcEvents = 0;
new PerformanceObserver((list) => {
  gcEvents += list.getEntries().length;
}).observe({ entryTypes: ['gc'] });
const tick = () => new Promise((resolve_) => setImmediate(resolve_));
const GC_WINDOWS = 3;
/**
 * Числа GC в каждом из GC_WINDOWS окон по n вызовов run(n). Прогрев — тем же
 * run (компиляция нового замыкания внутри окна сама даёт GC — оседает в первом
 * окне и минимумом отсекается).
 */
async function gcsWindows(run, n) {
  run(20000);
  const counts = [];
  for (let w = 0; w < GC_WINDOWS; w++) {
    await tick();
    await tick();
    const before = gcEvents;
    run(n);
    await tick();
    await tick();
    counts.push(gcEvents - before);
  }
  return counts;
}
/** Минимум по окнам — устойчивый к одностороннему шуму счёт GC (см. выше). */
async function gcsDuring(run, n) {
  return Math.min(...(await gcsWindows(run, n)));
}
/** Проверка «GC нет» и сразу проверка самого метода на эталоне с аллокацией. */
async function noGC(label, run, n) {
  const counts = await gcsWindows(run, n);
  const min = Math.min(...counts);
  report(min === 0, label, `${min} GC (окна ${counts.join('/')})`);
  return min;
}
{
  const N = 400_000;
  const sink = { value: null };
  const make = (n) => {
    for (let i = 0; i < n; i++) sink.value = { v: i }; // объект с одним полем — 16 Б
  };
  const smi = (n) => {
    for (let i = 0; i < n; i++) sink.value = i;
  };
  {
    // Калибровка обязана ловить эталон в КАЖДОМ окне (6,4 МБ за окно при
    // semi-space ≤ 1 МБ — Scavenge будится всегда): иначе минимум по окнам
    // ослеп бы и пины «0 GC» перестали ловить устойчивую аллокацию.
    const wins = await gcsWindows(make, N);
    isTrue(`A0 калибровка метода: эталон 16 Б/вызов × ${N} ловится в каждом из окон`, wins.every((c) => c >= 1), `окна ${wins.join('/')} GC`);
  }
  await noGC(`A0 …пустой цикл × ${N}`, smi, N);

  // Адаптер снапшота.
  world.setMap(real.map);
  const entities = real.entities;
  const sameList = (n) => {
    for (let i = 0; i < n; i++) world.sprites(entities);
  };
  await noGC(`A1 адаптер sprites(): тот же список сущностей × ${N}`, sameList, N);
  // Как Sim: каждый кадр — новый массив с новыми записями, сущности те же.
  const fresh = Array.from({ length: 64 }, () => entities.map((e) => ({ ...e })));
  const freshLists = (n) => {
    for (let i = 0; i < n; i++) world.sprites(fresh[i & 63]);
  };
  await noGC(`A2 …64 свежих списка той же длины по кругу (как Sim) × ${N}`, freshLists, N);
  // Справочно: длина списка меняется на каждом вызове. Аллокация здесь допустима
  // только при самом изменении длины (V8 пересоздаёт backing store массива).
  const shrinking = Array.from({ length: 10 }, (_, k) => entities.slice(0, k).map((e) => ({ ...e })));
  const varying = (n) => {
    for (let i = 0; i < n; i++) world.sprites(shrinking[i % 10]);
  };
  const varyingGcs = await gcsDuring(varying, N);
  console.log(`     справочно A2: длина списка меняется каждый вызов × ${N} → ${varyingGcs} GC (аллокации только при изменении числа сущностей)`);

  world.setMap(corridor);
  const doorLists = Array.from({ length: 64 }, (_, k) => [doorRecord('opening', k / 64), doorRecord('closed', 0, { x: 5, y: 1 })]);
  const mixedDoorLists = [[], doorLists[0], [], doorLists[3], [doorLists[5][0]]];
  const sameDoors = (n) => {
    for (let i = 0; i < n; i++) world.setDoors(doorLists[i & 63]);
  };
  const mixedDoors = (n) => {
    for (let i = 0; i < n; i++) world.setDoors(mixedDoorLists[i & 3]);
  };
  await noGC(`A3 адаптер setDoors(): 64 свежих списка дверей по кругу × ${N}`, sameDoors, N);
  await noGC(`A3 …в том числе пустые и другой длины (двери то есть, то нет) × ${N}`, mixedDoors, N);

  // Текст кадра. Опоры создаются заранее — иначе считается мусор самого теста.
  const textFrame = new FrameBuffer(W, H);
  const CYR = 'Цель: уничтожить Кукловода';
  const MIX = 'Таймер\t11:52 / Æ \u{1F600} Ë — 100% ';
  const G8x2 = { color: P.G8, scale: 2 };
  const G7x2 = { color: P.G7, scale: 2 };
  const SCALE2 = { scale: 2 };
  const icon = frameText.icons.get('icon:medkit') ?? [...frameText.icons.values()][0];
  await noGC(
    `A4 drawText кириллицей (${Array.from(CYR).length} знаков) × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) frameText.draw(textFrame, CYR, 8, 8, G8);
    },
    N,
  );
  await noGC(
    `A5 drawText: табуляция, отсутствующие знаки, эмодзи, масштаб 2× × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) frameText.draw(textFrame, MIX, 8, 8, G8x2);
    },
    N,
  );
  await noGC(
    `A6 drawGlyph (иконка, 2×) × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) frameText.drawGlyph(textFrame, icon, 8, 8, G7x2);
    },
    N,
  );
  await noGC(
    `A7 measureText × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) frameText.measure(CYR, SCALE2);
    },
    N,
  );

  const hud = [
    ['Таймер', 4, 168, P.G5, 1],
    ['11:52', 4, 176, P.G8, 2],
    ['Здоровье', 72, 168, P.G5, 1],
    ['100', 76, 176, P.G8, 2],
    ['Патроны', 186, 168, P.G5, 1], // координаты — пробные, не раскладка HUD
    ['5/36', 186, 176, P.G8, 2],
    ['Убито 12', 120, 176, P.G8, 1],
    ['Цель: уничтожить Кукловода', 80, 4, P.G7, 1],
  ].map(([text, x, y, color, scale]) => [text, x, y, { color, scale }]);
  const M = 100_000;
  await noGC(
    `A8 набор из 8 строк HUD × ${M} кадров`,
    (n) => {
      // Индексный цикл по готовым записям: for-of с деструктуризацией в Maglev
      // аллоцирует на каждой итерации — это мусор теста, а не движка (плавающий
      // «[2 GC]» ловился именно на нём).
      for (let i = 0; i < n; i++)
        for (let k = 0; k < hud.length; k++) {
          const row = hud[k];
          frameText.draw(textFrame, row[0], row[1], row[2], row[3]);
        }
    },
    M,
  );

  // События боя → вспышка попадания (SUMWOLF-100): журнал с попаданиями по
  // врагам и список спрайтов с возрастом попадания. Опоры — заранее.
  const combat = engine.createCombatAges();
  const windowHits = Array.from({ length: 30 }, (_, i) => ({
    kind: 'enemyHit',
    tick: 100 - (i % 10),
    seq: i + 1,
    playerId: 0,
    entityId: real.entities[i % 10].id,
    damage: 5,
  }));
  await noGC(
    `A9 scanCombatAges: окно с ${windowHits.length} попаданиями по 10 врагам × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) engine.scanCombatAges(windowHits, 100, undefined, combat);
    },
    N,
  );
  world.setMap(real.map);
  engine.scanCombatAges(windowHits, 100, undefined, combat);
  await noGC(
    `A10 адаптер sprites(entities, projectiles, hits) с возрастом попадания × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) world.sprites(real.entities, real.projectiles, combat.enemyHits);
    },
    N,
  );
  // Индекс попаданий растёт один раз — когда разных врагов за окно больше
  // половины таблицы; после роста те же буферы, аллокаций нет.
  const grown = new engine.EnemyHitIndex();
  const fillGrown = (n) => {
    for (let i = 0; i < n; i++) {
      grown.clear();
      for (let k = 0; k < 400; k++) grown.set(1000 + k, k % 7);
    }
  };
  fillGrown(20);
  let found = 0;
  for (let k = 0; k < 400; k++) if (grown.ageOf(1000 + k) === k % 7) found++;
  equal('A10 …индекс после роста: 400 разных врагов за окно — все находятся со своим возрастом', found, 400);
  await noGC('A10 …тот же заполненный индекс, очистка и запись 400 ключей × 100 000 кадров', fillGrown, 100_000);

  // Отряд на Общем экране (SUMWOLF-153): союзники в том же списке спрайтов —
  // длина списка меняется один раз за кадр, записи пула те же.
  const squadSim = new Sim(20261125, createRaidMap(), 'warrior', ['medic', 'scout', 'engineer', 'operator']);
  const squadReal = squadSim.getSnapshot();
  const squadPlayers = squadReal.players;
  await noGC(
    `A11 адаптер sprites(entities, …, players, leadPlayerId): 78 сущностей + Отряд из пяти (4 союзника) × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) world.sprites(entities, real.projectiles, undefined, undefined, squadPlayers, 0);
    },
    N,
  );
  const soloPlayers = [realLead]; // опора вне цикла: литерал в теле — мусор теста
  await noGC(
    `A11 …сингл с полем players (Отряд из одного — сам Ведущий, союзников нет) × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) world.sprites(entities, real.projectiles, undefined, undefined, soloPlayers, 0);
    },
    N,
  );
  await noGC(
    `A11 …чередование сингл ↔ Отряд по кругу (как смена Ведущего и гибель) × ${N}`,
    (n) => {
      for (let i = 0; i < n; i++) world.sprites(entities, real.projectiles, undefined, undefined, i & 1 ? squadPlayers : undefined, 0);
    },
    N,
  );
  const squadGame = new CanvasRenderer(makeCanvas().canvas);
  for (let i = 0; i < 3000; i++) squadGame.draw(squadReal);
  const K_SQUAD = 1000;
  const squadWins = await gcsWindows(
    (n) => {
      for (let i = 0; i < n; i++) squadGame.draw(squadReal);
    },
    K_SQUAD,
  );
  // Минимум из трёх окон (SUMWOLF-379): устойчивая аллокация ≥ ~1 КБ/кадр
  // (размер young generation за окно) даёт Scavenge в каждом окне — минимум её
  // ловит; одиночная сборка редьюсера памяти на паузе окна пином не считается.
  report(Math.min(...squadWins) === 0, `A12 CanvasRenderer.draw с Отрядом из пяти (союзники, бейджи, силуэты): 0 GC за ${K_SQUAD} кадров — минимум из 3 окон`, `окна ${squadWins.join('/')} GC`);

  // Справочно, вне итога этой задачи: целый кадр движка и его компоненты.
  world.setMap(real.map);
  for (let i = 0; i < 3000; i++) game.draw(real);
  const K = 1000;
  const full = await gcsDuring(
    (n) => {
      for (let i = 0; i < n; i++) game.draw(real);
    },
    K,
  );
  const spritesList = world.sprites(real.entities);
  const hit = engine.createRayHit(); // переиспользуемая запись — как в WallRenderer
  const part = async (name, body) => {
    for (let i = 0; i < 3000; i++) body();
    console.log(`     ${name.padEnd(26)} ${String(await gcsDuring(body, K)).padStart(4)} GC`);
  };
  console.log(`     СПРАВОЧНО, вне итога (SUMWOLF-${KNOWN_ALLOC_TASK}): минимум GC за ${K} вызовов по 3 окнам`);
  // A13 — путь маркеров изолированно (по образцу A11: прямой вызов компонента
  // на готовых кадре и снапшоте, без рендера). Приёмник блоков — пул
  // (HudBlocks), ведро маркеров — счётчик EDGE_LEN без усадки, результат
  // проекции — модульная запись PROJECTED: ни одной аллокации на вызов.
  // n = 100000 — как в эталоне A0 (16 Б/вызов × 400000): одна аллокация на
  // вызов ловится гарантированно.
  {
    // Замер — в СВЕЖЕМ дочернем процессе на тех же бандлах (tmp/wiring-smoke/out,
    // собраны выше): счёт GC в процессе смоука меряет и адаптивный размер young
    // generation V8 (молодая куча сжимается под оценку аллокаций — счёт
    // «плавает» независимо от кода: ре-гейт 220 поймал флейк ±1), в свежем
    // процессе мера детерминирована. Сценарий — tests/render/gc-a13.mjs:
    // прямой вызов drawSquadPointers на готовых кадре и снапшоте (по образцу
    // A11), 4 маркера на двух кромках, приёмник блоков — пул HudBlocks,
    // n = 100000 — как в эталоне A0 (16 Б/вызов × 400000).
    // Сбой ребёнка (не ноль GC / вырожденный путь) — не крэш родителя: вывод
    // ребёнка идёт в деталь пина, честный rc роняет сам пин (гигиена rc,
    // SUMWOLF-379 — образец: A5 смоука оружия).
    let a13 = null;
    try {
      a13 = execFileSync(
        process.execPath,
        ['--max-semi-space-size=1', resolve(ROOT, 'tests/render/gc-a13.mjs')],
        { cwd: ROOT, encoding: 'utf8', timeout: 120000 },
      );
    } catch (e) {
      a13 = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    }
    const a13Gc = Number(/A13_GC=(-?\d+)/.exec(a13)?.[1] ?? Number.NaN);
    report(!Number.isNaN(a13Gc) && a13Gc === 0, 'A13 drawSquadPointers (4 маркера на двух кромках): 0 GC за 100000 вызовов (минимум из 3 окон) — изолированный процесс', a13.trim().split('\n').join('; '));
  }
  console.log(`     ${'CanvasRenderer.draw'.padEnd(26)} ${String(full).padStart(4)} GC`);
  await part('Raycaster.planes.draw', () => rc.planes.draw(game.frame, world, game.camera));
  await part('Raycaster.walls.draw', () => rc.walls.draw(game.frame, world, game.camera, rc.shading));
  await part('Raycaster.sprites.draw', () => rc.sprites.draw(game.frame, game.camera, spritesList, rc.zBuffer, rc.shading));
  await part('engine.castRay × 320', () => {
    for (let c = 0; c < W; c++) engine.castRay(world, game.camera.x, game.camera.y, game.camera.dirX + game.camera.planeX * cameraX(c), game.camera.dirY + game.camera.planeY * cameraX(c), hit);
  });
}

// ============================================================================
console.log('\n== H. HUD v1.5.5: ∞ в слоте резерва, ammoState, нейтральная перезарядка, подпись Отказа ==');
// Отдельный рендер с оверлеем HUD — сборка main.ts (renderer.setOverlay(createHudOverlay(frameText)));
// U и A меряют `game`/`ra`/`rb` без оверлея, как прежде. Снапшоты — настоящие (Sim,
// тик 0) с точечными полями Ведущего (players[leadPlayerId]): HUD — чистая функция от снапшота, и проверяем
// именно её контракт (§4.9.2 — условия на полях), а не баланс [К].
// Геометрия — числа DESIGN §4.9.1, независимые от src/ui/hud/geometry.ts: бар
// y 160–199; ячейка 4 «Патроны» x = 192 (68+56+68), лицо 193..232; ряды от верха
// бара: подпись 8, значение 18, трек 33–34. Ячейка 3 «Ресурс» x = 124, лицо
// 125..190, подпись от x + 4, сегменты от faceL + 3 шагом 6, 5×8, метка g8 за 8-м.
const hudFrames = [];
const hudPlaque = [];
{
  const h = makeCanvas();
  const hud = new CanvasRenderer(h.canvas);
  hud.setOverlay(createHudOverlay(frameText));
  const barOf = (snap) => {
    hud.draw(snap);
    return new Uint32Array(shown(h.state)); // копия: рендер пишет в один и тот же ImageData
  };
  const BAR = VIEW_END; // 160 — первая строка статусбара (ADR-0005)
  const AMMO = { x: 192, faceL: 193, faceR: 232, labelY: BAR + 8, valueY: BAR + 18, trackY: BAR + 33 };
  const RES = { x: 124, faceL: 125, faceR: 190, labelX: 128, labelY: BAR + 8, valueY: BAR + 18 };
  const FACE = toPixel(P.G1); // лицо ячейки — фон
  /** Число пикселей прямоугольника, не равных эталону (Map «индекс → Rgb»; вне эталона — фон face). */
  const mismatches = (buf, expected, x0, x1, y0, y1, bg = FACE) => {
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        if (buf[i] !== (expected.has(i) ? toPixel(expected.get(i)) : bg)) n++;
      }
    }
    return n;
  };
  /** Прямоугольник токеном — в Map «индекс → Rgb». */
  const rectSet = (set, x0, y0, w, hh, color) => {
    for (let y = y0; y < y0 + hh; y++) for (let x = x0; x < x0 + w; x++) set.set(y * W + x, color);
    return set;
  };
  const NONE = new Map();
  const INF = '∞';
  const INF_X = AMMO.faceR - 2 - 6; // 224: одна клетка 6 px, правая грань — как у «/150»
  /** Слот резерва: правая часть строки подписи — от x = 206 («/150» = 24 px) до правого края лица. */
  const RESERVE = [AMMO.faceR - 2 - 24, AMMO.faceR, AMMO.labelY, AMMO.labelY + 6];
  const infRef = () => referenceGlyph(atlas.glyphs.get(INF), INF_X, AMMO.labelY, P.G5, 1);
  const reserveRef = (text) => referenceText(atlas, text, AMMO.faceR - 2 - Array.from(text).length * 6, AMMO.labelY, P.G5, 1);
  const VALUE = [AMMO.faceL, AMMO.faceR, AMMO.valueY, AMMO.valueY + 13];
  const ammoRef = (text, color) => referenceText(atlas, text, AMMO.x + 3, AMMO.valueY, color, 2);
  /** ▲ — слот 8×8 у правого края лица (faceR) с отступом 2, глиф со сдвигом +1 по x. */
  const warnRef = (color, faceR = AMMO.faceR, y = AMMO.valueY) => referenceGlyph(atlas.glyphs.get('▲'), faceR - 10 + 1, y, color, 1);
  const TRACK = [AMMO.faceL + 2, AMMO.faceR - 2, AMMO.trackY, AMMO.trackY + 1]; // 195..230 × 193..194
  const trackRef = (progress) => {
    const w = TRACK[1] - TRACK[0] + 1;
    const set = rectSet(new Map(), TRACK[0], TRACK[2], w, 2, P.G3);
    const fill = Math.min(w, Math.round(progress * w));
    return fill > 0 ? rectSet(set, TRACK[0], TRACK[2], fill, 2, P.AMBER) : set;
  };
  const base = (classId) => new Sim(20261125, createRaidMap(), classId).getSnapshot();
  const baseW = base('warrior');
  const baseA = base('assault');
  const baseO = base('operator');
  const baseOLead = baseO.players[baseO.leadPlayerId]; // Ведущий снапшота Оператора (сингл — место 0)
  /** Снапшот с точечной правкой Ведущего (players[leadPlayerId], сингл — место 0; и того же ствола в списке Арсенала — пара ammo/ammoReserve та же, контракт). */
  const withPlayer = (b, extra, tick = 0, events = b.events) => {
    const lead = b.players[b.leadPlayerId];
    const p = {
      ...lead,
      reloadProgress: undefined,
      weapons: lead.weapons.map((w) =>
        w.weaponId === extra.weaponId && (extra.ammo !== undefined || extra.ammoReserve !== undefined)
          ? { ...w, ammo: extra.ammo === undefined ? w.ammo : extra.ammo, ammoReserve: extra.ammoReserve === undefined ? w.ammoReserve : extra.ammoReserve }
          : w,
      ),
      ...extra,
    };
    return withLead({ ...b, tick, events }, p);
  };
  const judge = (ammo, extra = {}, tick = 0) => withPlayer(baseW, { weaponId: 'judge', ammo, ammoReserve: null, ...extra }, tick);
  const shotgun = (ammo, reserve, extra = {}, tick = 0) => withPlayer(baseA, { weaponId: 'marseleza', ammo, ammoReserve: reserve, ...extra }, tick);
  const keep = (buf) => {
    const crop = new Uint32Array(W * 40);
    crop.set(buf.subarray(BAR * W, (BAR + 40) * W));
    hudFrames.push(crop);
  };

  // ---- H0: ammoState — таблица §4.9.2 (порядок строк), чистая функция.
  {
    const S = hudWeapons.ammoState;
    isTrue('H0 ammoState — экспортированная чистая функция (контракт §4.9.2: четыре значения)', typeof S === 'function');
    const cases = typeof S === 'function' ? [
      ['ход есть, конечный запас', S(5, 5, false, true), 'reloading'],
      ['ход есть, обойма полная', S(5, 5, true, true), 'reloading'],
      ['∞ и обойма 0 без хода — нейтрально', S(0, 5, true, false), 'reloading'],
      ['конечный запас, обойма 0 без хода — тревога (О-19b)', S(0, 5, false, false), 'empty'],
      ['запас 0, обойма 0 без хода — честная тревога', S(0, 10, false, false), 'empty'],
      ['обойма > 0, ≤ 25 % — внимание', S(1, 5, true, false), 'attention'],
      ['…то же при конечном запасе', S(1, 5, false, false), 'attention'],
      ['ровно 25 % — внимание', S(1, 4, false, false), 'attention'],
      ['> 25 % — норма', S(2, 5, true, false), 'norm'],
      ['неизвестный объём (0) — норма', S(3, 0, false, false), 'norm'],
    ] : [['ammoState не экспортирована', false, true]];
    allOf(
      'H0 ammoState — четыре значения в порядке строк таблицы §4.9.2 v1.5.5',
      cases.map(([name, got, want]) => [name, got === want]),
    );
  }

  // ---- H1: «Судья», бесконечный запас, норма.
  {
    const buf = barOf(judge(5));
    keep(buf);
    equal('H1 «Судья» (ammoReserve = null), норма: слот резерва — знак ∞ g5, одна клетка по правому краю; ни «/NN», ни тире, ни рамки-замены', mismatches(buf, infRef(), ...RESERVE), 0);
    equal('H1 …число «5» g8 2×, ▲ нет', mismatches(buf, ammoRef('5', P.G8), ...VALUE), 0);
    equal('H1 …трека нет — лицо g1', mismatches(buf, NONE, ...TRACK), 0);
  }
  // ---- H2: бесконечный запас, мало в обойме — attention к обойме.
  for (const tick of [0, 12]) {
    const buf = barOf(judge(1, {}, tick));
    equal(`H2 «Судья», обойма 1 из 5 (тик ${tick}): ∞ на месте, число amber, ▲ amber постоянный`, [mismatches(buf, infRef(), ...RESERVE), mismatches(buf, new Map([...ammoRef('1', P.AMBER), ...warnRef(P.AMBER)]), ...VALUE)].join('/'), '0/0');
  }
  // ---- H3: бесконечный запас, обойма 0 без хода — нейтральное «перезарядка», без трека.
  for (const tick of [0, 12]) {
    const buf = barOf(judge(0, {}, tick));
    if (tick === 0) keep(buf);
    equal(
      `H3 «Судья», обойма 0 без reloadProgress (тик ${tick}): нейтрально — «0» g5 статично, ∞, без ▲`,
      [mismatches(buf, infRef(), ...RESERVE), mismatches(buf, ammoRef('0', P.G5), ...VALUE)].join('/'),
      '0/0',
    );
    equal(`H3 …фиктивного трека нет (тик ${tick})`, mismatches(buf, NONE, ...TRACK), 0);
  }
  // ---- H4: бесконечный запас, ход перезарядки 0,5 — g5, без ▲, полоса amber 50 %.
  {
    const buf = barOf(judge(0, { reloadProgress: 0.5 }));
    keep(buf);
    equal('H4 «Судья», ход 0,5: «0» g5 статично, ▲ нет, ∞', [mismatches(buf, infRef(), ...RESERVE), mismatches(buf, ammoRef('0', P.G5), ...VALUE)].join('/'), '0/0');
    equal('H4 …трек g3 36×2, заполнение amber 18 px слева (50 %)', mismatches(buf, trackRef(0.5), ...TRACK), 0);
    const early = barOf(judge(0, { reloadProgress: 0.02 }, 12));
    equal('H4 …ход 0,02 (мигание не мешает): полоса 1 px, число g5 статично', [mismatches(early, trackRef(0.02), ...TRACK), mismatches(early, ammoRef('0', P.G5), ...VALUE)].join('/'), '0/0');
  }
  // ---- H5: конечный запас, обойма 0 без хода — тревога empty: pelena4 и мигание.
  {
    const even = barOf(shotgun(0, 60, {}, 0));
    const odd = barOf(shotgun(0, 60, {}, 12));
    keep(even);
    equal('H5 «Марселеза», конечный запас 60, обойма 0 без хода (тик 0): «/60», число pelena4, ▲ pelena4 — тревога', [mismatches(even, reserveRef('/60'), ...RESERVE), mismatches(even, new Map([...ammoRef('0', P.PELENA4), ...warnRef(P.PELENA4)]), ...VALUE)].join('/'), '0/0');
    equal('H5 …тик 12: число и ▲ скрыты в одной фазе, «/60» на месте', [mismatches(odd, reserveRef('/60'), ...RESERVE), mismatches(odd, NONE, ...VALUE)].join('/'), '0/0');
    equal('H5 …трека нет', mismatches(even, NONE, ...TRACK), 0);
  }
  // ---- H6: конечный запас 0 — честная тревога, не нейтраль.
  {
    const buf = barOf(shotgun(0, 0));
    equal('H6 запас 0, обойма 0: «/0», число pelena4 и ▲ pelena4 мигают — тревога честная', [mismatches(buf, reserveRef('/0'), ...RESERVE), mismatches(buf, new Map([...ammoRef('0', P.PELENA4), ...warnRef(P.PELENA4)]), ...VALUE)].join('/'), '0/0');
    equal('H6 …∞ нет: слот занят «/0»', mismatches(buf, infRef(), INF_X, INF_X + 5, AMMO.labelY, AMMO.labelY + 6) > 0, true);
  }
  // ---- H7: конечный запас, мало — attention, постоянный ▲ amber.
  for (const tick of [0, 12]) {
    const buf = barOf(shotgun(2, 24, {}, tick));
    equal(`H7 «Марселеза», обойма 2 из 10, запас 24 (тик ${tick}): «/24», число amber, ▲ amber постоянный`, [mismatches(buf, reserveRef('/24'), ...RESERVE), mismatches(buf, new Map([...ammoRef('2', P.AMBER), ...warnRef(P.AMBER)]), ...VALUE)].join('/'), '0/0');
  }
  // ---- H8: конечный запас, ход перезарядки — нейтрально, как у бесконечного.
  {
    const buf = barOf(shotgun(0, 24, { reloadProgress: 0.3 }));
    keep(buf);
    equal('H8 «Марселеза», ход 0,3: «/24», «0» g5 статично, ▲ нет', [mismatches(buf, reserveRef('/24'), ...RESERVE), mismatches(buf, ammoRef('0', P.G5), ...VALUE)].join('/'), '0/0');
    equal('H8 …полоса amber 11 px (30 %)', mismatches(buf, trackRef(0.3), ...TRACK), 0);
  }
  // ---- H9: клинок — тире, ни глифа боеприпаса, ни ∞.
  {
    const buf = barOf(withPlayer(baseW, { weaponId: 'phase-sword' }));
    keep(buf);
    equal('H9 клинок: тире «—» g5 2× в строке значения; ни глифа боеприпаса, ни ∞, ни резерва', [mismatches(buf, ammoRef('—', P.G5), ...VALUE), mismatches(buf, NONE, AMMO.faceL, AMMO.faceR, AMMO.labelY, AMMO.labelY + 7)].join('/'), '0/0');
  }
  // ---- H10: «Персей» — ∞ у Оператора (ствол вне списка Арсенала).
  {
    const buf = barOf(withPlayer(baseO, { weaponId: 'perseus', schemeId: 'stream', perseusJammed: false, ammo: 20, ammoReserve: null }));
    equal('H10 «Персей», обойма 20: ∞ в слоте резерва, число g8', [mismatches(buf, infRef(), ...RESERVE), mismatches(buf, ammoRef('20', P.G8), ...VALUE)].join('/'), '0/0');
  }
  // ---- H11: Отказ — подпись «Остывает» pelena4 без мигания, вся шкала pelena4, ▲ нет; ноль — нейтрально.
  const jammed = (tick) => withPlayer(baseO, { weaponId: 'perseus', schemeId: 'bolt', perseusJammed: true, ammo: 0, ammoReserve: null, resource: baseOLead.resourceMax }, tick);
  {
    const labelCool = referenceText(atlas, 'Остывает', RES.labelX, RES.labelY, P.PELENA4);
    const labelHot = referenceText(atlas, 'Перегрев', RES.labelX, RES.labelY, P.PELENA4);
    const RES_LABEL = [RES.faceL, RES.faceR, RES.labelY, RES.labelY + 6];
    const RES_VALUE = [RES.faceL, RES.faceR, RES.valueY, RES.valueY + 7];
    const segs = new Map();
    for (let i = 0; i < 10; i++) rectSet(segs, RES.faceL + 3 + i * 6, RES.valueY, 5, 8, P.PELENA4);
    rectSet(segs, RES.faceL + 3 + 7 * 6 + 5, RES.valueY, 1, 8, P.G8);
    const RES_WARN_X = RES.faceR - 10 + 1;
    for (const tick of [0, 12]) {
      const buf = barOf(jammed(tick));
      if (tick === 0) keep(buf);
      equal(
        `H11 Отказ (тик ${tick}): подпись ресурса — «Остывает» pelena4 статично (не «Перегрев», не мигает), ▲ нет`,
        [mismatches(buf, labelCool, ...RES_LABEL), mismatches(buf, labelHot, ...RES_LABEL) > 0, mismatches(buf, NONE, RES_WARN_X, RES_WARN_X + 5, RES.labelY, RES.labelY + 6)].join('/'),
        '0/true/0',
      );
      equal(`H11 …вся шкала pelena4, метка g8 за 8-м сегментом (тик ${tick})`, mismatches(buf, segs, ...RES_VALUE), 0);
      equal(
        `H11 …обойма 0 без хода при бесконечном запасе (тик ${tick}): «0» g5 статично, ∞, без ▲ и трека`,
        [mismatches(buf, infRef(), ...RESERVE), mismatches(buf, ammoRef('0', P.G5), ...VALUE), mismatches(buf, NONE, ...TRACK)].join('/'),
        '0/0/0',
      );
    }
  }
  // ---- H12: ≥ 80 % без Отказа — прежний канон: «Перегрев» мигает, ▲ amber постоянный.
  {
    const hot = (tick) => withPlayer(baseO, { weaponId: 'judge', resource: Math.round(baseOLead.resourceMax * 0.8) }, tick);
    const labelHot = referenceText(atlas, 'Перегрев', RES.labelX, RES.labelY, P.PELENA4);
    const LABEL_TEXT = [RES.faceL, RES.faceR - 11, RES.labelY, RES.labelY + 6]; // строка подписи без слота ▲
    const WARN_SLOT = [RES.faceR - 10, RES.faceR - 3, RES.labelY, RES.labelY + 6];
    const warnRes = warnRef(P.AMBER, RES.faceR, RES.labelY);
    const even = barOf(hot(0));
    const odd = barOf(hot(12));
    equal('H12 Перегрев 80 % без Отказа: подпись «Перегрев» pelena4 видна в чётной фазе, ▲ amber постоянный', [mismatches(even, labelHot, ...LABEL_TEXT), mismatches(even, warnRes, ...WARN_SLOT)].join('/'), '0/0');
    equal('H12 …в нечётной фазе подпись скрыта, ▲ на месте', [mismatches(odd, NONE, ...LABEL_TEXT), mismatches(odd, warnRes, ...WARN_SLOT)].join('/'), '0/0');
  }
  // ---- H13: плашка события «Отказ — остывает» pelena4 с маркером ▪ (§4.9.4, §4.9.6).
  {
    const c2 = makeCanvas();
    const g2 = new CanvasRenderer(c2.canvas);
    g2.setOverlay(createHudOverlay(frameText)); // новый оверлей: первый кадр — курсор событий = 0
    g2.draw(jammed(0));
    const text = 'Отказ — остывает';
    const event = { kind: 'perseusFailed', playerId: baseO.leadPlayerId, tick: 0, seq: 1 };
    g2.draw({ ...jammed(0), events: [event] });
    const buf = new Uint32Array(shown(c2.state));
    const px = VIEW_3D.x + 6; // маркер ▪
    const tx = VIEW_3D.x + 6 + 8; // текст за маркером
    const ty = VIEW_3D.y + 36; // первая строка сообщений
    const width = 6 + 2 + Array.from(text).length * 6 + 4;
    const PLAQUE = [VIEW_3D.x + 4, VIEW_3D.x + 4 + width - 1, ty - 1, ty + 8];
    const plaqueRef = new Map([...referenceGlyph(atlas.glyphs.get('▪'), px, ty, P.PELENA4, 1), ...referenceText(atlas, text, tx, ty, P.PELENA4, 1)]);
    equal('H13 событие perseusFailed → плашка «Отказ — остывает» pelena4 с маркером ▪ на --t-msg: полоса g1 108×10, точные тексели', `${width}/${mismatches(buf, plaqueRef, ...PLAQUE)}`, '108/0');
    const crop = new Uint32Array(W * 40);
    crop.set(buf.subarray(20 * W, 60 * W));
    hudPlaque.push(crop);
    const row = hudView.messageOf(event);
    equal('H13 …messageOf: текст, цвет, маркер', `${row.text}/${row.color === P.PELENA4}/${row.marker}/${row.icon}`, 'Отказ — остывает/true/true/undefined');
    g2.draw({ ...jammed(60), events: [] });
    equal('H13 …тик 60: событие уже вне окна журнала, плашка ещё в кадре (живёт 96 тиков)', mismatches(shown(c2.state), plaqueRef, ...PLAQUE), 0);
    g2.draw({ ...jammed(96), events: [] });
    equal('H13 …тик 96: плашка ушла', mismatches(shown(c2.state), plaqueRef, ...PLAQUE) > 0, true);
  }
}

// ============================================================================
console.log('\n== H13b. Плашки ключей и полоса боссов (SUMWOLF-346, контракт 341): имя из данных Рейда, isBossKind ==');
// passPicked/doorLocked несут name (RaidMapData.passNames): «пропуск МИСП» —
// только объект Инициативы (raid-1, R1 — без name), у горцев и Скар’ло Дей —
// ключ-трофей, плашка называет предмет (GLOSSARY Avoid). §4.9.6 v1.5.21:
// текст подбора g7, ярус ключа — иконкой (icon:pass цветом яруса, как
// icon:lock §2.8); misp2 на трофее запрещён (§2.5). Вид босса полосы —
// isBossKind (BOSS_KINDS).
const keyPlaques = []; // кадры для арт-директора (см. раздел «Кадры для арт-директора»)
{
  const row = (event, coop) => hudView.messageOf(event, coop);
  const p1 = row({ kind: 'passPicked', playerId: 0, tier: 1, tick: 0, seq: 1 }, false);
  equal('H13b passPicked без name (raid-1): соло — прежняя плашка бит в бит', `${p1.text}/${p1.color === P.MISP2}/${p1.icon}`, 'Пропуск МИСП/true/icon:pass');
  const p1c = row({ kind: 'passPicked', playerId: 1, tier: 1, tick: 0, seq: 2 }, true);
  equal('H13b …coop — «Игрок 2 подобрал пропуск МИСП»', p1c.text, 'Игрок 2 подобрал пропуск МИСП');
  const t1 = row({ kind: 'passPicked', playerId: 0, tier: 1, name: 'трофейный знак дозорного', tick: 0, seq: 3 }, false);
  equal('H13b passPicked с name (R3): текст g7 (цвет подбора, §4.9.6 v1.5.21), icon:pass ярусом', `${t1.text}/${t1.color === P.G7}/${t1.color === P.AMBER_HI}/${t1.iconColor === P.MISP2}`, 'Ключ-трофей «трофейный знак дозорного»/true/false/true');
  const t2 = row({ kind: 'passPicked', playerId: 0, tier: 2, name: 'корона претендента', tick: 0, seq: 4 }, false);
  equal('H13b …ярус 2 (R4): текст тот же g7, иконка — amber яруса', `${t2.text}/${t2.color === P.G7}/${t2.color === P.AMBER_HI}/${t2.iconColor === P.AMBER}`, 'Ключ-трофей «корона претендента»/true/false/true');
  const t1c = row({ kind: 'passPicked', playerId: 1, tier: 1, name: 'трофейный знак дозорного', tick: 0, seq: 5 }, true);
  equal('H13b …coop — имя предмета в кавычках, 43 знака (шаг М-8 6 px)', t1c.text, 'Игрок 2 подобрал «трофейный знак дозорного»');
  const d2 = row({ kind: 'doorLocked', playerId: 0, x: 17, y: 10, tier: 2, name: 'корона претендента', tick: 0, seq: 6 }, false);
  equal('H13b doorLocked с name (R4 ярус 2): родо-нейтральное «Заперто — ключ: {name}» pelena4, замок amber', `${d2.text}/${d2.color === P.PELENA4}/${d2.iconColor === P.AMBER}`, 'Заперто — ключ: корона претендента/true/true');
  const d2b = row({ kind: 'doorLocked', playerId: 0, x: 26, y: 31, tier: 1, name: 'шифр-таблица дозора', tick: 0, seq: 10 }, false);
  equal('H13b …R4 ярус 1: «Заперто — ключ: шифр-таблица дозора», замок misp2', `${d2b.text}/${d2.iconColor === P.AMBER}/${d2b.iconColor === P.MISP2}`, 'Заперто — ключ: шифр-таблица дозора/true/true');
  const d2c = row({ kind: 'doorLocked', playerId: 1, x: 9, y: 29, tier: 1, name: 'трофейный знак дозорного', tick: 0, seq: 7 }, true);
  equal('H13b …coop, длиннейшее имя — 49 знаков', d2c.text, 'Игрок 2: заперто — ключ: трофейный знак дозорного');
  const d1 = row({ kind: 'doorLocked', playerId: 0, x: 8, y: 5, tier: 1, tick: 0, seq: 8 }, false);
  equal('H13b doorLocked без name (raid-1, R1): соло — полный род предмета (art v1.5.22 §4.9.6: безымянному замку — «нужен пропуск МИСП», известное отклонение от прежнего «нужен пропуск»), 28 зн', `${d1.text}/${d1.iconColor === P.MISP2}`, 'Заперто — нужен пропуск МИСП/true');
  const d1c = row({ kind: 'doorLocked', playerId: 1, x: 8, y: 5, tier: 1, tick: 0, seq: 9 }, true);
  equal('H13b …coop без name — тот же полный род, 37 зн (блок 8+2+222+4 = 236 px, 4+236 = 240 ≤ 320)', d1c.text, 'Игрок 2: заперто — нужен пропуск МИСП');
  // SUMWOLF-360: род ключа (passKind) — Пропуск МИСП против Ключа-трофея
  // (GLOSSARY Avoid: «трофей» о пропуске в объекте Инициативы — нельзя, и
  // наоборот). R9 ярус 1 — «пропуск МИСП погибшей группы» (лагерь пропавшего
  // отряда, шлюзы МИСП), R9 ярус 2 и оба яруса R8 — Ключи-трофей. Род не
  // задан — прежние формулы 346 бит в бит (контракт types.ts passPicked).
  const m1 = row({ kind: 'passPicked', playerId: 0, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 11 }, false);
  equal('H13b passPicked misp с name (R9 ярус 1): соло — имя данных с прописной (art v1.5.22: без дубля рода и «ёлочек»), 28 зн ≤ 50, misp2', `${m1.text}/${m1.color === P.MISP2}/${m1.color === P.G7}/${m1.iconColor === P.MISP2}`, 'Пропуск МИСП погибшей группы/true/false/true');
  const m1c = row({ kind: 'passPicked', playerId: 1, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 12 }, true);
  equal('H13b …coop — род опущен (§4.9.6, плашка Отряда), 47 зн ≤ 50', m1c.text, 'Игрок 2 подобрал «пропуск МИСП погибшей группы»');
  const md1 = row({ kind: 'doorLocked', playerId: 0, x: 4, y: 22, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 13 }, false);
  equal('H13b doorLocked misp с name (R9 ярус 1): формула 346 родо-нейтральна, соло 44 зн ≤ 50 — имя печатается', md1.text, 'Заперто — ключ: пропуск МИСП погибшей группы');
  const md1c = row({ kind: 'doorLocked', playerId: 1, x: 4, y: 22, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 14 }, true);
  equal('H13b …coop 53 зн > 50 (текст 318 px, плашка 336 > 320) — форма без имени, полный род «нужен пропуск МИСП» (37 зн, блок 236 px, 4+236 = 240 ≤ 320)', md1c.text, 'Игрок 2: заперто — нужен пропуск МИСП');
  // Кросс-пин раскладки (ревью волны A, N2/MEDIUM): пределы имени яруса —
  // числа РАСКЛАДКИ ui (канал 50 зн), продублированные в sim
  // (state.ts PASS_NAME_MAX_CHARS {misp: 31, trophy: 25}) без связующего
  // пина: правка MSG_CHANNEL_CHARS или формы плашки расхолила бы валидатор
  // словаря имён молча. Константы не экспортированы (экспорт — architect,
  // отдельная задача) — пин читает их ИЗ ИСТОЧНИКА, не дублирует литералом:
  // трофей — «Игрок 1» (7) + «: заперто — ключ: » (18) + имя 25 == 50;
  // misp — «Игрок 1» (7) + « подобрал «» (11) + имя 31 + «»» (1) == 50.
  const stateSrc = readFileSync(resolve(ROOT, 'src/sim/state.ts'), 'utf8');
  const passMax = /PASS_NAME_MAX_CHARS[^=]*=\s*\{[^}]*misp:\s*(\d+),\s*trophy:\s*(\d+)/.exec(stateSrc);
  const msgChars = Number(/const MSG_CHANNEL_CHARS\s*=\s*(\d+)/.exec(readFileSync(resolve(ROOT, 'src/ui/hud/view.ts'), 'utf8'))?.[1]);
  equal(
    'H13b кросс-пин раскладки (PASS_NAME_MAX_CHARS ↔ MSG_CHANNEL_CHARS): зачины форм плашек + пределы рода == каналу сообщений',
    `${passMax !== null}/${'Игрок 1'.length + ': заперто — ключ: '.length + Number(passMax?.[2]) === msgChars}/${'Игрок 1'.length + ' подобрал «'.length + Number(passMax?.[1]) + 1 === msgChars}`,
    'true/true/true',
  );
  const t8 = row({ kind: 'passPicked', playerId: 0, tier: 1, name: 'знак корабля', passKind: 'trophy', tick: 0, seq: 15 }, false);
  equal('H13b passPicked trophy (R8 ярус 1, род задан): формула 346 неизменна, g7, icon:pass ярусом', `${t8.text}/${t8.color === P.G7}/${t8.color === P.MISP2}/${t8.iconColor === P.MISP2}`, 'Ключ-трофей «знак корабля»/true/false/true');
  const t8c = row({ kind: 'passPicked', playerId: 1, tier: 2, name: 'ключ капитана', passKind: 'trophy', tick: 0, seq: 16 }, true);
  equal('H13b …coop trophy (R8 ярус 2): прежняя формула бит в бит', t8c.text, 'Игрок 2 подобрал «ключ капитана»');
  const td8 = row({ kind: 'doorLocked', playerId: 0, x: 7, y: 23, tier: 1, name: 'знак корабля', passKind: 'trophy', tick: 0, seq: 17 }, false);
  equal('H13b doorLocked trophy (R8 ярус 1): «Заперто — ключ: {name}» бит в бит', td8.text, 'Заперто — ключ: знак корабля');
  const tnn = row({ kind: 'passPicked', playerId: 0, tier: 1, passKind: 'trophy', tick: 0, seq: 18 }, false);
  equal('H13b passPicked trophy без name: прежняя плашка (контракт 360: поля независимы, без name — прежний текст)', tnn.text, 'Пропуск МИСП');
  const mnn = row({ kind: 'passPicked', playerId: 1, tier: 1, passKind: 'misp', tick: 0, seq: 19 }, true);
  equal('H13b passPicked misp без name (raid-1/R1): «подобрал пропуск МИСП» бит в бит', mnn.text, 'Игрок 2 подобрал пропуск МИСП');
}
// Полоса босса: рядовые виды полосы не дают (isBossKind, контракт 341 — прежде
// зашитые «puppeteer || preacher»), четыре босса подписаны канон-именами.
// Ширина блока = max(подпись, полоса 96) с рамкой g4 (§4.9.6): подпись
// «Долгожитель-коллекционер» (24 знака × 6 px) шире полосы.
{
  const boss = (kind) => ({ entities: [{ kind, dead: false, alerted: true, hp: 5, maxHp: 100 }] });
  const drawBar = (kind) => {
    const frame = new FrameBuffer(W, H);
    const blocks = new hudView.HudBlocks();
    hudView.drawPuppeteerBar(frame, frameText, boss(kind), blocks);
    return { frame, blocks };
  };
  equal('H13b полоса босса: рядовой вид («raider») полосы не даёт', drawBar('raider').blocks.drawn.length, 0);
  const barWidth = (kind) => {
    const { blocks } = drawBar(kind);
    return blocks.drawn.length === 0 ? 0 : blocks.drawn[0].width;
  };
  equal('H13b полоса по BOSS_KINDS: «Кукловод» 98, «Пламенный проповедник» 127, «Долгожитель-коллекционер» 145, «Король Скар’ло Дей» 109, «Капитан Кровавых Корсаров» 151, «Главный палач» 98', `${barWidth('puppeteer')}/${barWidth('preacher')}/${barWidth('collector')}/${barWidth('skarlo-king')}/${barWidth('corsair-captain')}/${barWidth('hiroshima-executioner')}`, '98/127/145/109/151/98');
  // Подпись Короля — канон-имя, не fallback-латиница: кадр полосы против
  // ручной отрисовки канон-имени тем же атласом, пиксель-в-пиксель в полосе
  // подписи (y 16..22, ширина «Король Скар’ло Дей» 108 px от x = 112).
  // Апостроф эталона — константа атласа M8_APOSTROPHE (U+2019, §3.1): подмена
  // её на U+0027 в словаре подписи (view.ts) ловится пиксельно — атлас не
  // знает U+0027 и рисует заглушку.
  const kingFrame = drawBar('skarlo-king').frame;
  const kingRef = new FrameBuffer(W, H);
  frameText.draw(kingRef, 'Король Скар' + font.M8_APOSTROPHE + 'ло Дей', 112, 16, { color: P.G5 });
  let kingDiff = 0;
  for (let y = 15; y <= 23; y++)
    for (let x = 111; x <= 221; x++)
      if (kingFrame.pixels[y * W + x] !== kingRef.pixels[y * W + x]) kingDiff++;
  equal('H13b подпись Короля — канон-имя с ’ U+2019 (в подписи нет fallback-латиницы «skarlo-king»)', kingDiff, 0);
  isTrue('H13b глиф ’ U+2019 в закрытом наборе (§3.1)', frameText.atlas.glyphs.has('’'), true);
  // Кадры для арт-директора: coop-плашки ключей R3 и полосы боссов — срезом
  // 40 строк. Возвращает блоки плашек: реальный сдвиг от VIEW_3D.x + 4 —
  // для пина ширины (формула «маркер+шаг» сдвиг не видит).
  const drawPlaque = (rows, bar) => {
    const frame = new FrameBuffer(W, H);
    const blocks = new hudView.HudBlocks();
    if (bar !== undefined) hudView.drawPuppeteerBar(frame, frameText, bar, blocks);
    if (rows.length > 0) hudView.drawMessages(frame, frameText, rows, blocks);
    const crop = new Uint32Array(W * 40);
    const y0 = bar === undefined ? 32 : 12;
    crop.set(frame.pixels.subarray(y0 * W, (y0 + 40) * W));
    keyPlaques.push(crop);
    return [...blocks.drawn].map((b) => ({ x: b.x, width: b.width }));
  };
  const plaqueBlocks = drawPlaque([
    hudView.messageOf({ kind: 'passPicked', playerId: 0, tier: 1, name: 'трофейный знак дозорного', tick: 0, seq: 1 }, true),
    hudView.messageOf({ kind: 'doorLocked', playerId: 0, x: 9, y: 29, tier: 1, name: 'трофейный знак дозорного', tick: 0, seq: 2 }, true),
  ]);
  equal('H13b coop-плашка подбора: реальный блок 4+272=276 ≤ 320', `${plaqueBlocks[0].x}+${plaqueBlocks[0].width}`, '4+272');
  equal('H13b coop-плашка замка (длиннейшее имя): реальный блок 4+308=312 ≤ 320', `${plaqueBlocks[1].x}+${plaqueBlocks[1].width}`, '4+308');
  isTrue('H13b …оба блока целиком в виде (x + width ≤ 320)', plaqueBlocks.every((b) => b.x + b.width <= W), true);
  drawPlaque([], boss('collector'));
  drawPlaque([], boss('skarlo-king'));
  // SUMWOLF-360, R9: плашки пропуска МИСП в канале и полосы боссов R8/R9.
  // Подбор coop с именем — 47 зн (282 px), в канале; замок coop с тем же
  // именем — 53 зн, печатает форму без имени — полный род (art v1.5.22
  // §4.9.6): 37 зн, 222 px.
  const mispBlocks = drawPlaque([
    hudView.messageOf({ kind: 'passPicked', playerId: 0, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 3 }, true),
    hudView.messageOf({ kind: 'doorLocked', playerId: 0, x: 4, y: 22, tier: 1, name: 'пропуск МИСП погибшей группы', passKind: 'misp', tick: 0, seq: 4 }, true),
  ]);
  equal('H13b coop-плашка подбора МИСП (47 зн): реальный блок 4+296=300 ≤ 320', `${mispBlocks[0].x}+${mispBlocks[0].width}`, '4+296');
  equal('H13b coop-плашка замка МИСП: имя не влезло в канал — форма без имени «нужен пропуск МИСП» (37 зн), блок 4+236=240', `${mispBlocks[1].x}+${mispBlocks[1].width}`, '4+236');
  isTrue('H13b …блоки МИСП целиком в виде (x + width ≤ 320)', mispBlocks.every((b) => b.x + b.width <= W), true);
  drawPlaque([], boss('corsair-captain'));
  drawPlaque([], boss('hiroshima-executioner'));
}

// ============================================================================
console.log('\n== Q. Общий экран (SUMWOLF-153, ADR-0007 п. 4): камера Ведущего, спрайты союзников, бейдж места, отклики по Ведущему ==');
// Настоящий Отряд из пяти (Sim с составом): классы мест — воин, медик, разведчик, инженер,
// оператор. Позы задаём сами в комнате room: Ведущий в (2.5, 4.5) смотрит на восток,
// союзники — по взгляду. Эталоны независимые: кадры — operativeFrameKey (src/assets),
// силуэт — пересчёт проекции по lodev с чтением текселов текстуры, плашка — маска знака.
const SEAT_COLORS = [P.MISP2, P.AMBER, P.PLASMA2, P.G8, P.RUST3]; // DESIGN §2.10, таблица мест
const squadFrames = [];
{
  const squadSim = new Sim(20261125, createRaidMap(), 'warrior', ['medic', 'scout', 'engineer', 'operator']);
  const five0 = squadSim.getSnapshot();
  equal('Q0 Отряд из пяти (Sim с составом): players[i].id === i, Ведущий — место 0, снапшот несёт leadPlayerId', `${five0.players.map((p) => p.id).join(',')}/${five0.leadPlayerId}`, '0,1,2,3,4/0');
  equal('Q0 токены мест — SEAT_ACCENTS в порядке таблицы §2.10 (misp2, amber, plasma2, g8, rust3)', operatives.SEAT_ACCENTS.map(rgbHex).join(','), SEAT_COLORS.map(rgbHex).join(','));
  const Mate = (seat, over) => ({ ...five0.players[seat], ...over });
  /** Сцена Общего экрана: Отряд в комнате, Ведущий — leadPlayerId, журнал — свой. */
  const scene = (players, leadPlayerId, extra = {}) => ({ ...five0, tick: 0, map: room, doors: [], entities: [], projectiles: [], events: [], players, leadPlayerId, ...extra });
  const frameKey = (p) => sprites.operativeFrameKey(p.classId, p.id, { dead: p.dead, anim: p.anim, animPhase: p.animPhase });
  const frameAsset = (p) => table.get(frameKey(p));

  // ---- Q1: адаптер — союзники в общем списке, кадры по эталону.
  {
    const lead = Mate(0, { x: 2.5, y: 4.5, angle: 0 });
    const medic = Mate(1, { x: 4.5, y: 4.5, angle: Math.PI, anim: 'idle', animPhase: 0 });
    const scout = Mate(2, { x: 5.5, y: 4.5, anim: 'walk', animPhase: 0.3 });
    const engineer = Mate(3, { x: 6.5, y: 4.5, anim: 'attack' });
    const operator = Mate(4, { x: 6.5, y: 4.5, dead: true, anim: 'death', animPhase: 0.5 });
    const list = world.sprites([], [], undefined, undefined, [lead, medic, scout, engineer, operator], 0);
    equal('Q1 Отряд из пяти, Ведущий — место 0: в списке 4 спрайта (у Ведущего спрайта нет)', list.length, 4);
    equal('Q1 …места записей — по id оперативников', list.map((s) => s.seat).join(','), '1,2,3,4');
    equal('Q1 …позиции — из записей снапшота', list.map((s) => `${s.x},${s.y}`).join(' '), '4.5,4.5 5.5,4.5 6.5,4.5 6.5,4.5');
    const mates = [medic, scout, engineer, operator];
    const checks = mates.map((p, i) => {
      const a = frameAsset(p);
      const s = list[i];
      return [`${p.classId} ${p.anim}${p.dead ? '(dead)' : ''}`, s.texture === a.texture && s.width === a.width && s.height === a.height && s.vMove === a.vMove];
    });
    allOf('Q1 …кадры — эталон operativeFrameKey (idle, walk 0.3, attack, death 0.5): id текстуры, размер, vMove', checks);
    equal('Q1 …цикл шага по фазе: walk 0.3 → walk0, walk 0.6 → walk1 (эталон)', [0.3, 0.6, 0.99].map((ph) => world.sprites([], [], undefined, undefined, [lead, { ...scout, animPhase: ph }], 0)[0].texture === frameAsset({ ...scout, animPhase: ph }).texture).join(','), 'true,true,true');
    equal('Q1 …цикл покоя: idle 0 → базовый кадр, idle 0.5 → дыхание idle1 (эталон)', [0, 0.5, 0.9].map((ph) => world.sprites([], [], undefined, undefined, [lead, { ...medic, animPhase: ph }], 0)[0].texture === frameAsset({ ...medic, animPhase: ph }).texture).join(','), 'true,true,true');
    equal('Q1 …смерть по прогрессу: 0 → death0, 0.5 → death1, 1 → corpse; NaN → corpse (эталон)', [0, 0.5, 1, Number.NaN].map((ph) => world.sprites([], [], undefined, undefined, [lead, { ...operator, animPhase: ph }], 0)[0].texture === frameAsset({ ...operator, animPhase: ph }).texture).join(','), 'true,true,true,true');
    // Союзник — та же запись пула, что и враги: между кадрами перезаписывается, список тот же.
    const again = world.sprites([], [], undefined, undefined, [lead, medic], 0);
    report(again === list && again.length === 1 && again[0].seat === 1 && list[1] === undefined, 'Q1 …список тот же массив; союзник ушёл — длина и записи пула переиспользуются');
    const none = world.sprites([], [], undefined, undefined, [lead], 0);
    equal('Q1 сингл (Отряд из одного — сам Ведущий): список пуст', none.length, 0);
    const stub = world.sprites([], [], undefined, undefined, [lead, Mate(1, { classId: 'no-such-class' }), Mate(2, { classId: '' })], 0);
    equal('Q2 чужой classId и класс без записи — заглушка-ошибка (id −1, клетка на высоте глаз), союзник не исчезает тихо', stub.map((s) => `${s.texture} ${s.width}x${s.height} v${s.vMove} seat${s.seat}`).join(' | '), '-1 1x1 v0 seat1 | -1 1x1 v0 seat2');
    const noTable = new engine.SnapshotWorld();
    noTable.setMap(room);
    const bare = noTable.sprites([], [], undefined, undefined, [lead, medic], 0);
    equal('Q2 адаптер без таблицы оперативников: союзник — заглушка (таблицу объявляет src/assets)', `${bare.length} ${bare[0].texture} ${bare[0].seat}`, '1 -1 1');
  }

  // ---- Q3: камера — глаза Ведущего.
  {
    const poseA = Mate(0, { x: 2.5, y: 4.5, angle: 0 });
    const poseB = Mate(1, { x: 4.5, y: 2.5, angle: Math.PI / 2 });
    game.draw(scene([poseA, poseB], 0));
    const frameA = new Uint32Array(shown(state));
    equal('Q3 leadPlayerId = 0: камера — позиция и угол players[0]', `${game.camera.x},${game.camera.y},${game.camera.angle}`, '2.5,4.5,0');
    game.draw(scene([poseA, poseB], 1));
    const frameB = new Uint32Array(shown(state));
    near('Q3 …leadPlayerId = 1 при живом месте 0: камера — глаза players[1] (x)', game.camera.x, 4.5, 1e-12);
    near('Q3 …(y)', game.camera.y, 2.5, 1e-12);
    near('Q3 …(угол)', game.camera.angle, Math.PI / 2, 1e-12);
    // Сингл-эталон из той же позы: союзник за спиной Ведущего — не виден, бейджа нет.
    game.draw(snap(room, Mate(0, { x: 4.5, y: 2.5, angle: Math.PI / 2 }), undefined, undefined));
    report(frameB.every((v, i) => v === shown(state)[i]), 'Q3 …кадр Ведущего-1 побайтно равен сингл-кадру из той же позы (союзник за спиной: ни спрайта, ни бейджа)');
    report(!frameA.every((v, i) => v === frameB[i]), 'Q3 …кадры из разных поз различаются (проверка не вырождена)');
    // Сокращение сингла (поле player в корне снапшота) снято (SUMWOLF-163): в настоящем
    // снапшоте Sim поля нет, единственный читатель кадра — players[leadPlayerId] (камеру
    // ведёт Ведущий 1, а players[0] стоит в A — проверено выше).
    isTrue('Q3 …поля player в корне настоящего снапшота нет (снято, SUMWOLF-163): кадр — только players[leadPlayerId]', !('player' in real));
    // Отряда в снапшоте нет — ошибка данных, не кадр из чужих глаз.
    const noSquad = throws(() => game.draw({ ...scene([poseA], 0), players: undefined }));
    isTrue('Q3 …снапшот без Отряда — исключение с именем поля (фикстура без players)', noSquad !== null && String(noSquad.message).includes('Snapshot.players'));
    const badLead = throws(() => game.draw(scene([poseA], 3)));
    isTrue('Q3 …leadPlayerId вне Отряда — исключение', badLead !== null && String(badLead.message).includes('Ведущий'));
  }

  // ---- Q4: гибель Ведущего — кадр переходит к следующему живому.
  {
    const leadMove = (t, x) => Mate(0, { x, y: 4.5, angle: 0, weaponId: 'judge' });
    const mate = Mate(1, { x: 4.5, y: 2.5, angle: Math.PI / 2, weaponId: 'marseleza' });
    // Три кадра шага Ведущего-0 — оружие качается (фаза от пути).
    game.draw(scene([leadMove(1, 3.0), mate], 0, { tick: 1 }));
    game.draw(scene([leadMove(2, 3.1), mate], 0, { tick: 2 }));
    game.draw(scene([leadMove(3, 3.2), mate], 0, { tick: 3 }));
    game.draw(scene([leadMove(4, 3.3), mate], 0, { tick: 4 }));
    isTrue('Q4 Ведущий-0 идёт (четвёртый кадр шага): оружие от первого лица качается (проверка не вырождена)', game.weaponView.bobX !== 0 || game.weaponView.bobY !== 0, `bob ${game.weaponView.bobX},${game.weaponView.bobY}`);
    const dead0 = Mate(0, { x: 3.3, y: 4.5, angle: 0, hp: 0, dead: true, anim: 'death', animPhase: 0.5, weaponId: 'judge' });
    game.draw(scene([dead0, mate], 1, { tick: 5 }));
    equal('Q4 Ведущий-0 погиб: камера перескочила к players[1] (leadPlayerId = 1)', `${game.camera.x},${game.camera.y}`, '4.5,2.5');
    equal('Q4 …оружие от первого лица — ствол нового Ведущего', game.weaponView.weaponId, 'marseleza');
    equal('Q4 …прыжок камеры с чужой позиции оружие не качает: bob 0 в кадре смены', `${game.weaponView.bobX},${game.weaponView.bobY}`, '0,0');
    const corpse = world.spriteList.find((s) => s.seat === 0);
    isTrue('Q4 …погибший Ведущий стал спрайтом-союзником (место 0) — труп остаётся в мире', corpse !== undefined);
    equal('Q4 …кадр трупа — по прогрессу падения 0.5 (death1), эталон operativeFrameKey', corpse?.texture, frameAsset(dead0).texture);
    const after = scene([dead0, mate], 1, { tick: 5 });
    isTrue('Q4 …данные плашки «Игрок 1 погиб — кадр ведёт Игрок 2» в снапшоте есть: dead места 0, leadPlayerId = 1 (саму плашку рисует оверлей HUD — ui, SUMWOLF-153 вне engine)', after.players[0].dead === true && after.leadPlayerId === 1 && after.players[1].dead === false);
    squadFrames.push(new Uint32Array(shown(state)));
  }

  // ---- Q5: отклики боя — только оперативник кадра.
  {
    const styles = new Map([['judge', 0], ['marseleza', 0]]);
    const rims = { damage: 0, shield: 1 };
    const out = engine.createCombatAges(24);
    const ev = [
      { kind: 'playerShot', tick: 95, seq: 1, playerId: 0, weaponId: 'judge' },
      { kind: 'playerShot', tick: 97, seq: 2, playerId: 1, weaponId: 'marseleza' },
      { kind: 'playerHit', tick: 99, seq: 3, playerId: 0, damage: 5, hpLost: 5, fromX: 1, fromY: 1 },
      { kind: 'playerHit', tick: 98, seq: 4, playerId: 1, damage: 3, hpLost: 0, fromX: 1, fromY: 1 },
      { kind: 'enemyHit', tick: 99, seq: 5, playerId: 1, entityId: 7, damage: 5 },
    ];
    engine.scanCombatAges(ev, 100, styles, out, rims, 0);
    equal('Q5 scanCombatAges, Ведущий 0: свой выстрел (тик 95) и свой удар (99, «Урон»); вспышка на враге — событие мира', `${out.shotAge}/${out.shotWeapon}/${out.hitAge}/${out.hitStyle}/${out.enemyHits.ageOf(7)}`, '5/judge/1/0/1');
    engine.scanCombatAges(ev, 100, styles, out, rims, 1);
    equal('Q5 …Ведущий 1: выстрел места 0 пропущен — берётся свой (97); удар по месту 0 пропущен — свой (98, Щит); враг — тот же', `${out.shotAge}/${out.shotWeapon}/${out.hitAge}/${out.hitStyle}/${out.enemyHits.ageOf(7)}`, '3/marseleza/2/1/1');
    engine.scanCombatAges(ev, 100, styles, out, rims);
    equal('Q5 …без фильтра (смоуки, сингл) — как прежде: самые свежие события любого места', `${out.shotAge}/${out.hitAge}`, '3/1');
    // Кадр: оба держат «Судья»; стреляет союзник — оружие Ведущего стоит, вспышки нет.
    const leadJ = Mate(0, { x: 2.5, y: 4.5, angle: 0, weaponId: 'judge' });
    const mateJ = Mate(1, { x: 4.5, y: 4.5, angle: Math.PI, weaponId: 'judge' });
    game.draw(scene([leadJ, mateJ], 0));
    const calm = new Uint32Array(shown(state));
    const shot = (playerId) => ({ kind: 'playerShot', tick: 0, seq: 1, playerId, weaponId: 'judge' });
    game.draw(scene([leadJ, mateJ], 0, { events: [shot(1)] }));
    const mateShot = new Uint32Array(shown(state));
    equal('Q5 выстрел союзника (место 1): оружие Ведущего не отдаёт — кадр idle', game.weaponView.frameName, 'idle');
    report(mateShot.every((v, i) => v === calm[i]), 'Q5 …и вспышки у дула нет: кадр побайтно равен кадру без события');
    game.draw(scene([leadJ, mateJ], 0, { events: [shot(0)] }));
    const leadShot = new Uint32Array(shown(state));
    equal('Q5 выстрел Ведущего: оружие отдаёт — кадр fire', game.weaponView.frameName, 'fire');
    report(!leadShot.every((v, i) => v === calm[i]), 'Q5 …кадр с выстрелом Ведущего отличается (отдача, вспышка)');
    const hit = (playerId, hpLost) => ({ kind: 'playerHit', tick: 0, seq: 2, playerId, damage: 5, hpLost, fromX: 2.5, fromY: 1.5 });
    game.draw(scene([leadJ, mateJ], 0, { events: [hit(1, 5)] }));
    report(shown(state).every((v, i) => v === calm[i]), 'Q5 удар по союзнику (место 1): каймы «Урона» нет — кадр равен спокойному');
    game.draw(scene([leadJ, mateJ], 0, { events: [hit(0, 5)] }));
    const leadHit = new Uint32Array(shown(state));
    const rimRows = [12, 20, 27];
    isTrue('Q5 удар по Ведущему: кайма «Урона» у края вида (строки полосы 12–27)', rimRows.some((r) => leadHit.subarray(r * W, (r + 1) * W).some((v, i) => v !== calm[r * W + i])));
  }

  // ---- Q6: бейдж места (DESIGN §2.10, §4.9.6).
  {
    const lead = Mate(0, { x: 2.5, y: 4.5, angle: 0 });
    /** Плашка места 8×10: рамка g3, лицо g0, цифра «М-8» 1× токеном места — Map «индекс → Rgb». */
    const plateRef = (seat) => {
      const m = new Map();
      for (let y = 0; y < 10; y++) for (let x = 0; x < 8; x++) m.set(y * 8 + x, x === 0 || x === 7 || y === 0 || y === 9 ? P.G3 : P.G0);
      const g = atlas.glyphs.get(String(seat + 1));
      for (let gy = 0; gy < g.height; gy++) for (let gx = 0; gx < g.width; gx++) if ((g.rows[gy] >>> gx) & 1) m.set((1 + gy) * 8 + (1 + gx), SEAT_COLORS[seat]);
      return m;
    };
    const regionMismatches = (buf, ref, x0, y0, w, h) => {
      let n = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (buf[(y0 + y) * W + x0 + x] !== toPixel(ref.get(y * w + x))) n++;
      return n;
    };
    /** Ожидаемая плашка по силуэту: центр размаха, зазор 2, целиком внутри вида. */
    const expectBadge = (sil) => ({
      x: Math.max(VIEW_3D.x, Math.min(VIEW_3D.x + VIEW_3D.width - 8, Math.floor((sil.left + sil.right) / 2) - 4)),
      y: Math.max(VIEW_3D.y, Math.min(VIEW_3D.y + VIEW_3D.height - 10, sil.top - 2 - 10)),
      width: 8,
      height: 10,
    });
    const rect = (r) => `${r.x},${r.y} ${r.width}x${r.height}`;
    /** Кадр с союзником: силуэт движка против независимого, плашка против маски. */
    const checkBadge = (label, mate, map = room, seat = mate.id, extra = {}) => {
      game.draw(scene([lead, mate], 0, { map, ...extra }));
      const asset = frameAsset(mate);
      const sil = expectedSilhouette(spriteTex[asset.texture], asset, lead, mate);
      const got = rc.silhouettes;
      const drawn = game.seatBadges.drawn;
      equal(
        `${label}: силуэт видимых текселов — независимый пересчёт (${sil.top < 0 ? 'верх −1: не виден' : 'верх, лево, право'})`,
        sil.top < 0 ? `${got[0]}` : `${got[0]}/${got[1]}/${got[2]}`,
        sil.top < 0 ? '-1' : `${sil.top}/${sil.left}/${sil.right}`,
      );
      if (sil.top < 0) {
        equal(`${label}: спрайт не виден — бейджа нет`, `${drawn.length}/${game.seatBadges.count}`, '0/0');
        return { sil, drawn, badge: null, mismatches: 0 };
      }
      const want = expectBadge(sil);
      equal(`${label}: плашка 8×10 над силуэтом — центр размаха, зазор 2, внутри вида (блок HUD кадра)`, drawn.map(rect).join(' | ') || '(нет)', rect(want));
      const n = regionMismatches(shown(state), plateRef(seat), want.x, want.y, 8, 10);
      equal(`${label}: пиксели плашки — рамка g3, лицо g0, цифра «${seat + 1}» токеном места`, n, 0);
      return { sil, drawn, badge: want, mismatches: n };
    };
    const near2 = checkBadge('Q6 медик в 2 клетках ровно по взгляду', Mate(1, { x: 4.5, y: 4.5, angle: Math.PI }));
    isTrue('Q6 …плашка стоит над головой: низ плашки на 2 px выше верхнего тексела, силуэт ниже полосы каймы', near2.sil.top > 28 && near2.badge.y + 10 === near2.sil.top - 2, `верх силуэта ${near2.sil.top}, плашка y ${near2.badge.y}`);
    checkBadge('Q6 медик в 4 клетках', Mate(1, { x: 6.5, y: 4.5, angle: Math.PI }));
    equal('Q6 …размер плашки от дистанции не зависит (8×10 и там, и там)', `${game.seatBadges.drawn[0].width}x${game.seatBadges.drawn[0].height}`, '8x10');
    checkBadge('Q6 разведчик в 3 клетках, левее взгляда', Mate(2, { x: 4.5, y: 3.9, angle: Math.PI }));
    checkBadge('Q6 труп оператора в 4 клетках (бейдж остаётся у погибшего)', Mate(4, { x: 6.5, y: 4.5, dead: true, anim: 'death', animPhase: 1 }));
    checkBadge('Q6 штурмовик в упор (0.7 клетки): голова выше вида — плашка прижата к верхнему краю', Mate(1, { x: 3.2, y: 4.5, classId: 'assault' }));
    equal('Q6 …плашка у верхнего края вида (сдвиг внутрь минимально)', game.seatBadges.drawn[0].y, 0);
    const edge = checkBadge('Q6 разведчик у правого края вида (видна левая кромка)', Mate(2, { x: 3.6, y: 5.5, classId: 'scout', angle: 0 }));
    const edgeCenter = edge.sil.top < 0 ? -1 : Math.floor((edge.sil.left + edge.sil.right) / 2);
    isTrue(
      'Q6 …плашка прижата к правому краю (сдвиг внутрь минимально): центр силуэта за пределом, x = 312',
      edge.badge !== null && edgeCenter - 4 > VIEW_3D.x + VIEW_3D.width - 8 && edge.badge.x === VIEW_3D.x + VIEW_3D.width - 8,
      edge.badge ? `x ${edge.badge.x}, центр силуэта ${edgeCenter}` : 'спрайт не виден',
    );
    // За стеной целиком: ни спрайта, ни бейджа; кадр равен кадру без союзника.
    const walled = mapFromAscii(['########', '#..#...#', '########']);
    const hidden = Mate(1, { x: 5.5, y: 1.5, angle: Math.PI });
    const wLead = Mate(0, { x: 1.5, y: 1.5, angle: 0 });
    game.draw(scene([wLead], 0, { map: walled }));
    const noAlly = new Uint32Array(shown(state));
    game.draw(scene([wLead, hidden], 0, { map: walled }));
    equal('Q6 союзник за стеной: силуэта нет (верх −1), бейджа нет', `${rc.silhouettes[0]}/${game.seatBadges.drawn.length}`, '-1/0');
    report(shown(state).every((v, i) => v === noAlly[i]), 'Q6 …кадр побайтно равен кадру без союзника (сквозь стену не рисуется)');
    // Блок HUD: кайма «Урона» и Деградация плашку не пишут.
    const close = Mate(1, { x: 3.6, y: 4.5, angle: Math.PI });
    const inBand = checkBadge('Q6 медик в 1.1 клетки — плашка в полосе каймы', close);
    const inBandFrame = new Uint32Array(shown(state));
    isTrue('Q6 …плашка внутри полосы каймы (строки 12–27), иначе проверка вырождена', inBand.badge !== null && inBand.badge.y >= 12 && inBand.badge.y + 10 <= 28, inBand.badge ? `y ${inBand.badge.y}` : '');
    const hit = { kind: 'playerHit', tick: 0, seq: 1, playerId: 0, damage: 5, hpLost: 5, fromX: 2.5, fromY: 1.5 };
    const rimmed = checkBadge('Q6 …с каймой «Урона» по Ведущему', close, room, 1, { events: [hit] });
    equal('Q6 …кайма «Урона» плашку не пишет (блок HUD кадра, §2.10)', rimmed.mismatches, 0);
    const rimFrame = new Uint32Array(shown(state));
    isTrue('Q6 …кайма в кадре есть (строки 12–27 вне плашки затронуты)', rimmed.badge !== null && [12, 20, 27].some((r) => rimFrame.subarray(r * W, (r + 1) * W).some((v, i) => v !== inBandFrame[r * W + i] && (i < rimmed.badge.x || i >= rimmed.badge.x + 8))));
    // Деградация: остаток 2 % — полоса «Необратимости» ложится на плашку, но не пишет её.
    const low = { timerRemainMs: Math.round(five0.timerTotalMs * 0.02), timerTotalMs: five0.timerTotalMs };
    const degraded = checkBadge('Q6 …с Деградацией (остаток 2 %)', close, room, 1, low);
    equal('Q6 …Деградация плашку не пишет (неприкосновенно, §5.3)', degraded.mismatches, 0);
    const degFrame = new Uint32Array(shown(state));
    isTrue('Q6 …Деградация в кадре есть (полоса от краёв вне плашки)', degraded.badge !== null && [0, 30, 50].some((r) => degFrame.subarray(r * W, (r + 1) * W).some((v, i) => v !== inBandFrame[r * W + i] && (i < degraded.badge.x || i >= degraded.badge.x + 8))));
    // Без видимых союзников список блоков пуст.
    game.draw(scene([lead], 0));
    equal('Q6 …союзников в кадре нет — блоков бейджей нет', `${game.seatBadges.drawn.length}/${game.seatBadges.count}`, '0/0');
    // Плашка — не fullbright и не затемняется: цифра — точный токен места на любой дистанции (проверено выше пиксельно).
    squadFrames.push(inBandFrame);
    squadFrames.push(degFrame);
  }
  console.log(`     кадры Общего экрана: ${squadFrames.length}`);
}

// ============================================================================
console.log('\n== R. SUMWOLF-220: HUD-ряд Отряда (§4.12.1), плашки «Игрок N» (§4.12.2), указатели вне кадра (§4.12.3) ==');
// Отдельный рендер с оверлеем HUD и пулом потерянных мест — сборка main.ts:
//   renderer.setOverlay(createHudOverlay(frameText, () => seatsLost), seatsLost).
// Сцена — комната room, Отряд из пяти (Sim с составом): Ведущий-воин в
// (2.5, 4.5) на восток; места 1..4 — operator, scout, assault, medic.
// Геометрия ряда — числа DESIGN §4.12.1, независимые от src/ui/hud/squad-row.ts:
// ряд y 132–159 (132+28+40=200), ячейка места s — x = 64·s…64·s+63, углубление
// 2 px, лицо x+2..x+61, y+2..y+25, бейдж x+54..x+61, y+2..y+11.
const ROW220_Y = 132; // 200 − 40 (статусбар) − 28 (ряд)
const ROW220_H = 28;
const squad220 = new Sim(20261125, createRaidMap(), 'warrior', ['operator', 'scout', 'assault', 'medic']);
const five220 = squad220.getSnapshot();
const Mate220 = (seat, over) => ({ ...five220.players[seat], ...over });
const scene220 = (players, leadPlayerId, extra = {}) => ({
  ...five220, tick: 0, map: room, doors: [], entities: [], projectiles: [], events: [], players, leadPlayerId, ...extra,
});
const seatsLost220 = []; // пул точки сборки: один массив, мутация на месте (§4.12.2)
const frames220 = []; // кадры секции R для арт-директора (ряд, плашки, указатели)
/** Сцена сингла для оверлея: полный снапшот Sim с позой Ведущего и картой room. */
const single220 = (pose, extra = {}) => ({
  ...real, tick: 0, map: room, doors: [], entities: [], projectiles: [], events: [], leadPlayerId: 0, ...extra,
  players: [{ ...realLead, dead: false, anim: 'idle', animPhase: 0, ...pose, id: 0 }],
});
{
  const coopState = makeCanvas();
  const coopGame = new CanvasRenderer(coopState.canvas);
  const coopHud = createHudOverlay(frameText, () => seatsLost220);
  coopGame.setOverlay(coopHud, seatsLost220); // канон §4.12.2: пул — вторым аргументом
  const frame220 = () => {
    coopGame.draw(scene220(squad220Scene(), 0));
    return new Uint32Array(shown(coopState.state));
  };
  const toks = (buf, token, x0, y0, x1, y1) => {
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (buf[y * W + x] === toPixel(token)) n++;
    return n;
  };
  const cell220 = (seat) => 64 * seat;
  const digRef = (sign, x, y, color) => referenceGlyph(atlas.glyphs.get(sign), x, y, color, 1);
  const textRef = (text, x, y, color) => referenceText(atlas, text, x, y, color, 1);
  /** Токен в пикселях ТЕКУЩЕГО кадра (после последнего draw). */
  const tokNow = (token, x0, y0, x1, y1) => {
    const buf = shown(coopState.state);
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (buf[y * W + x] === toPixel(token)) n++;
    return n;
  };

  // Отряд сцены: Ведущий-воин жив; место 1 — оператор (шкала Перегрева 5/10);
  // место 2 — разведчик (Убито 12); место 3 — штурмовик ПОГИБ; место 4 — медик.
  let squadCache = null;
  function squad220Scene() {
    if (squadCache === null) {
      squadCache = [
        Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
        Mate220(1, { x: 6.5, y: 6.5, angle: Math.PI, resource: 5, resourceMax: 10 }),
        Mate220(2, { x: 3.5, y: 2.5, kills: 12 }),
        Mate220(3, { x: 5.5, y: 6.5, hp: 0, dead: true, anim: 'death', animPhase: 1 }),
        Mate220(4, { x: 6.5, y: 2.5 }),
      ];
    }
    return squadCache;
  }

  // ---- R1: сингл — ряд скрыт ЦЕЛИКОМ, строки 132–159 держат 3D-кадр.
  {
    const bareOut = makeCanvas();
    const bare = new CanvasRenderer(bareOut.canvas);
    const single = single220(playerAt(2.5, 4.5, 0));
    bare.draw(single);
    const bareFrame = new Uint32Array(shown(bareOut.state));
    coopGame.draw(single);
    const withHud = new Uint32Array(shown(coopState.state));
    const bandSame = [132, 140, 150, 159].every((y) => {
      let same = true;
      for (let x = 0; x < W && same; x++) same = withHud[y * W + x] === bareFrame[y * W + x];
      return same;
    });
    isTrue('R1 сингл (Отряд из одного): строки 132–159 побайтно равны 3D-кадру без оверлея — ряд скрыт целиком (§4.12)', bandSame);
    // …и не вырождено: в коопе те же строки — панель ряда.
    coopGame.draw(scene220(squad220Scene(), 0));
    const coopRow = new Uint32Array(shown(coopState.state));
    isTrue('R1 …в коопе строка 140 ряда отличается от 3D-кадра (проверка не вырождена)', coopRow[140 * W + 200] !== bareFrame[140 * W + 200]);
    equal('R1 …высота вида в коопе — канон 132 (132+28+40=200), ряд 132–159, статусбар 160–199', `${squadRow.squadViewHeight({ height: 200 }, scene220(squad220Scene(), 0))}/${squadRow.squadRowY({ height: 200 })}`, '132/132');
  }

  // ---- R2: панель и углубление ячейки (§4.12.1).
  {
    const two = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 6.5, y: 6.5, angle: Math.PI, resource: 5, resourceMax: 10 }),
    ];
    coopGame.draw(scene220(two, 0));
    const buf = new Uint32Array(shown(coopState.state));
    const checks = [
      ['панель ряда g2 за ячейками занятых мест', buf[140 * W + 200] === toPixel(P.G2)],
      ['лицо ячейки g1', buf[(ROW220_Y + 24) * W + cell220(0) + 60] === toPixel(P.G1)],
      ['верхняя грань ячейки g0', buf[ROW220_Y * W + cell220(0) + 30] === toPixel(P.G0)],
      ['левая грань ячейки g0', buf[(ROW220_Y + 8) * W + cell220(0)] === toPixel(P.G0)],
      ['нижняя грань ячейки g4', buf[(ROW220_Y + 27) * W + cell220(0) + 30] === toPixel(P.G4)],
      ['правая грань ячейки g4', buf[(ROW220_Y + 8) * W + cell220(0) + 63] === toPixel(P.G4)],
    ];
    allOf('R2 ряд 132–159: панель g2, ячейка — углубление 2 px (лицо g1, верх/лево g0, низ/право g4)', checks);
  }

  // ---- R3: Ведущий — внутренняя рамка g8 в ячейке 0, в ячейке 1 её нет.
  {
    const buf = frame220();
    const checks = [
      ['в ячейке Ведущего рамка g8 (слева)', buf[(ROW220_Y + 8) * W + cell220(0) + 1] === toPixel(P.G8)],
      ['в ячейке Ведущего рамка g8 (сверху)', buf[(ROW220_Y + 1) * W + cell220(0) + 30] === toPixel(P.G8)],
      ['в ячейке места 1 рамки g8 нет — грань g0', buf[(ROW220_Y + 8) * W + cell220(1) + 1] === toPixel(P.G0)],
    ];
    allOf('R3 Ведущий — внутренняя рамка 1 px g8 по x+1..x+62, y+1..y+26 (двойная рамка — признак кроме цвета)', checks);
  }

  // ---- R4: бейдж места — рамка g3, лицо g0, цифра токеном места (§2.10); место 3 — инверсия.
  {
    const buf = frame220();
    const badge220 = (seat, face, border, digit, digitColor) => {
      const x0 = cell220(seat) + 54;
      const y0 = ROW220_Y + 2;
      let n = 0;
      for (let y = y0; y < y0 + 10; y++) {
        for (let x = x0; x < x0 + 8; x++) {
          const i = y * W + x;
          const onFrame = buf[i];
          const edge = x === x0 || x === x0 + 7 || y === y0 || y === y0 + 9;
          const want = edge ? toPixel(border) : toPixel(face);
          const byDigit = digRef(digit, x0 + 1, y0 + 1, digitColor).has(i);
          if (onFrame !== (byDigit ? toPixel(digitColor) : want)) n++;
        }
      }
      return n;
    };
    equal('R4 бейдж места 0: плашка 8×10 при x+54, y+2 — рамка g3, лицо g0, цифра «1» токеном misp2 (§4.12.1, §2.10)', badge220(0, P.G0, P.G3, '1', P.MISP2), 0);
    equal('R4 …место 3 в ряду — инверсия: лицо/рамка g8, цифра «4» g0 (§4.12.1)', badge220(3, P.G8, P.G8, '4', P.G0), 0);
  }

  // ---- R5: HP число и полоса; компактный ресурс по классу (§4.12.1).
  {
    const buf = frame220();
    const checks = [
      ['Перегрев 5/10 оператора: зоны 1–5 plasma2 (сегменты 2 px с шагом 3)', toks(buf, P.PLASMA2, cell220(1) + 30, ROW220_Y + 20, cell220(1) + 43, ROW220_Y + 23) === 40],
      ['Перегрев 5/10: зоны 6–10 пусты g3', toks(buf, P.G3, cell220(1) + 45, ROW220_Y + 20, cell220(1) + 58, ROW220_Y + 23) === 40],
      ['разведчик — счёт «Убито» 12 g8 у правого края x+61, полосы нет', toks(buf, P.G8, cell220(2) + 50, ROW220_Y + 19, cell220(2) + 61, ROW220_Y + 25) > 0 && toks(buf, P.G3, cell220(2) + 30, ROW220_Y + 14, cell220(2) + 61, ROW220_Y + 16) === 0],
      ['медик — микропипсы Инъекторов g8 4×4 с шагом 5', toks(buf, P.G8, cell220(4) + 30, ROW220_Y + 20, cell220(4) + 34, ROW220_Y + 23) === 16],
      ['HP Ведущего 100: число g8 у правого края x+47', toks(buf, P.G8, cell220(0) + 30, ROW220_Y + 3, cell220(0) + 47, ROW220_Y + 9) > 0],
    ];
    allOf('R5 компактный ресурс ряда — те же токены и доли, что у ячейки 3 статусбара (сегменты 2×4 шаг 3, пипсы 4×4 шаг 5, «Убито»)', checks);
  }

  // ---- R5b: Отказ «Персея» — вся шкала Перегрева pelena4, не зоны (§4.12.1).
  {
    const jam = squad220Scene().map((m) => (m.id === 1 ? { ...m, perseusJammed: true, resource: 5, resourceMax: 10 } : m));
    coopGame.draw(scene220(jam, 0, { tick: 750 }));
    const buf = new Uint32Array(shown(coopState.state));
    const checks = [
      ['все 10 сегментов pelena4 (20 колонок × 4 ряда)', toks(buf, P.PELENA4, cell220(1) + 30, ROW220_Y + 20, cell220(1) + 58, ROW220_Y + 23) === 80],
      ['зонных цветов нет: plasma2/amber — ноль', toks(buf, P.PLASMA2, cell220(1) + 30, ROW220_Y + 20, cell220(1) + 58, ROW220_Y + 23) === 0 && toks(buf, P.AMBER, cell220(1) + 30, ROW220_Y + 20, cell220(1) + 58, ROW220_Y + 23) === 0],
    ];
    allOf('R5b Отказ Оператора в ряду: вся шкала Перегрева pelena4, отдельной надписи нет (§4.12.1, DESIGN v1.5.7.1)', checks);
  }

  // ---- R6: погибший — HP 0, полоса и ресурс пусты, зачёркивание pelena4 (1,1)→(62,26).
  {
    const buf = frame220();
    const x0 = cell220(3);
    const strike = [0, 31, 61].every((col) => {
      const y = 1 + Math.round((col * 25) / 61);
      return buf[(ROW220_Y + y) * W + x0 + 1 + col] === toPixel(P.PELENA4);
    });
    const checks = [
      ['диагональ (1,1)→(62,26) pelena4 поверх ячейки', strike],
      ['полоса HP пуста (трек g3; 2 px диагонали поверх)', toks(buf, P.G3, x0 + 30, ROW220_Y + 14, x0 + 61, ROW220_Y + 16) >= 88],
      ['HP 0 — цифра pelena4', toks(buf, P.PELENA4, x0 + 30, ROW220_Y + 3, x0 + 47, ROW220_Y + 9) > 0],
      ['пипсы Адреналина погасли (g3)', toks(buf, P.RUST3, x0 + 30, ROW220_Y + 20, x0 + 61, ROW220_Y + 23) === 0],
    ];
    allOf('R6 погибший не покидает ряд: HP 0, полоса и ресурс пусты, зачёркивание 1 px pelena4 (§4.12.1)', checks);
  }

  // ---- R7: потеря пада — крест icon:cross-off amber на живом; гибель старше отключения.
  {
    seatsLost220.push(1, 3);
    const buf = frame220();
    const glyph = frameText.icons.get('icon:cross-off');
    let ink = 0;
    for (const row of glyph.rows) for (let gx = 0; gx < glyph.width; gx++) if ((row >>> gx) & 1) ink++;
    const checks = [
      [`крест 8×8 amber при x+2, y+18 на живом месте 1 (текселов глифа: ${ink})`, toks(buf, P.AMBER, cell220(1) + 2, ROW220_Y + 18, cell220(1) + 9, ROW220_Y + 25) === ink],
      ['гибель старше отключения: на месте 3 креста нет', toks(buf, P.AMBER, cell220(3) + 2, ROW220_Y + 18, cell220(3) + 9, ROW220_Y + 25) === 0],
      ['…зачёркивание погибшего осталось', toks(buf, P.PELENA4, cell220(3) + 1, ROW220_Y + 1, cell220(3) + 62, ROW220_Y + 26) > 60],
      ['креста нет на месте без потери пада', toks(buf, P.AMBER, cell220(0) + 2, ROW220_Y + 18, cell220(0) + 9, ROW220_Y + 25) === 0],
    ];
    allOf('R7 потеря пада: крест icon:cross-off 8×8 amber при x+2, y+18 живой ячейки; гибель старше отключения (§4.12.1, §4.11)', checks);
    seatsLost220.length = 0;
    const cleared = frame220();
    equal('R7 возврат пада снимает крест (пул мутируется на месте, оверлей читает его каждый кадр)', toks(cleared, P.AMBER, cell220(1) + 2, ROW220_Y + 18, cell220(1) + 9, ROW220_Y + 25), 0);
  }

  // ---- R8: плашки «Игрок N …» (§4.12.2): приставка в коопе, цифра токеном места.
  {
    const clean = scene220(squad220Scene(), 0);
    coopGame.draw(clean); // тик 0: курсор = seq журнала — история не проигрывается
    const pickup = scene220(squad220Scene(), 0, {
      tick: 1,
      events: [{ kind: 'medkitPicked', tick: 1, seq: 1, playerId: 1, heal: 25 }],
    });
    coopGame.draw(pickup);
    const buf = new Uint32Array(shown(coopState.state));
    // Плашка: полоса g1 с x=4, иконка аптечки 8×8 с x=6, «Игрок » g7 с x=16,
    // цифра amber (место 1) с x=52, « подобрал аптечку +25» g7 с x=58;
    // ряд 1 — y 36 (§4.9.6), шаг строк 10 px.
    const checks = [
      ['полоса плашки g1', buf[36 * W + 4] === toPixel(P.G1)],
      ['цифра «2» — токеном места amber (место 1)', [...digRef('2', 52, 36, P.AMBER)].every(([i, c]) => buf[i] === toPixel(c))],
      ['«Игрок» — цветом фразы g7', [...textRef('Игрок', 16, 36, P.G7)].every(([i, c]) => buf[i] === toPixel(c))],
      ['…хвост «подобрал аптечку +25» g7 нарицательным строчными', [...textRef(' подобрал аптечку +25', 58, 36, P.G7)].every(([i, c]) => buf[i] === toPixel(c))],
    ];
    allOf('R8 подбор в коопе: «Игрок 2 подобрал аптечку +25» — «Игрок» цветом фразы, цифра токеном места amber (§4.12.2)', checks);
  }

  // ---- R9: сингл — приставки «Игрок 1» нет (§4.12).
  {
    const bareOut = makeCanvas();
    const bareText = (() => {
      const r = new CanvasRenderer(bareOut.canvas);
      r.setOverlay(createHudOverlay(frameText));
      r.draw(single220(playerAt(2.5, 4.5, 0)));
      r.draw(single220(playerAt(2.5, 4.5, 0), { tick: 1, events: [{ kind: 'medkitPicked', tick: 1, seq: 1, playerId: 0, heal: 25 }] }));
      return new Uint32Array(shown(bareOut.state));
    })();
    // Эталон прежней плашки целиком: полоса 4..83 (иконка 8+2, текст 66, поля 4),
    // иконка аптечки 8×8 с x=6, «Аптечка +25» g7 с x=16 — приставки нет.
    const icon = frameText.icons.get('icon:medkit');
    const expected = new Map();
    for (let y = 35; y <= 44; y++) for (let x = 4; x <= 83; x++) expected.set(y * W + x, P.G1);
    for (let gy = 0; gy < icon.height; gy++) {
      for (let gx = 0; gx < icon.width; gx++) {
        if (((icon.rows[gy] ?? 0) >>> gx) & 1) expected.set((36 + gy) * W + 6 + gx, P.G7);
      }
    }
    for (const [i, c] of textRef('Аптечка +25', 16, 36, P.G7)) expected.set(i, c);
    let bad = 0;
    for (let y = 35; y <= 44; y++) for (let x = 4; x <= 83; x++) {
      const i = y * W + x;
      if (bareText[i] !== toPixel(expected.get(i))) bad++;
    }
    equal('R9 сингл: прежняя плашка «Аптечка +25» без приставки «Игрок 1» (§4.12)', bad, 0);
  }

  // ---- R10: приоритеты канала §4.12.2: P3 смены Ведущего вытесняет P1, атомарная строка.
  {
    coopGame.draw(scene220(squad220Scene(), 0)); // канал продолжается: в нём плашка подбора R8
    const secrets = [1, 2, 3].map((seq) => ({ kind: 'secretFound', tick: 1, seq, playerId: seq, found: seq, total: 3 }));
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 1, events: secrets }));
    const before = new Uint32Array(shown(coopState.state));
    const died = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0, hp: 0, dead: true, anim: 'death', animPhase: 0.5 }),
      ...squad220Scene().slice(1),
    ];
    coopGame.draw(scene220(died, 1, { tick: 2 }));
    const after = new Uint32Array(shown(coopState.state));
    const checks = [
      ['P3 смены Ведущего — верхняя строка (y 36): «погиб» pelena4 в кадре', toks(after, P.PELENA4, 6, 36, 200, 42) > 0],
      ['…«кадр ведёт» g8 в той же строке', toks(after, P.G8, 6, 36, 220, 42) > 0],
      ['…цифры мест своими токенами: место 2 amber в строке P3', toks(after, P.AMBER, 6, 36, 220, 42) > 0],
      ['…P1 вытесненное ушло в ожидание: иконки аптечки в видимых строках больше нет', toks(before, P.G7, 6, 36, 13, 43) > 0 && toks(after, P.G7, 6, 36, 13, 43) === 0],
      ['…видимые P1 стоят ниже по порядку поступления: «Игрок 3 нашёл Секрет 2/3» во второй строке', [...textRef('Игрок', 14, 46, P.AMBER_HI)].every(([i, c]) => after[i] === toPixel(c)) && [...digRef('3', 50, 46, P.PLASMA2)].every(([i, c]) => after[i] === toPixel(c)) && [...textRef(' нашёл Секрет 2/3', 56, 46, P.AMBER_HI)].every(([i, c]) => after[i] === toPixel(c))],
    ];
    allOf('R10 канал §4.12.2: P3 «Игрок 1 погиб — кадр ведёт Игрок 2» атомарной строкой вытесняет P1 (строго более высоким приоритетом)', checks);
    // Эталон строки P3 целиком: полоса 4..219 (маркер 6+2, текст 204, поля 4),
    // части на своих местах: ▪ g8, «Игрок » pelena4, «1» misp2, « погиб — »
    // pelena4, «кадр ведёт » g8, «Игрок » g8, «2» amber — токеном места 1 (§4.12.2).
    const p3 = new Map();
    for (let y = 35; y <= 44; y++) for (let x = 4; x <= 219; x++) p3.set(y * W + x, P.G1);
    for (const [i, c] of referenceGlyph(atlas.glyphs.get('▪'), 6, 36, P.G8, 1)) p3.set(i, c);
    for (const [i, c] of textRef('Игрок', 14, 36, P.PELENA4)) p3.set(i, c);
    for (const [i, c] of digRef('1', 50, 36, P.MISP2)) p3.set(i, c);
    for (const [i, c] of textRef(' погиб — ', 56, 36, P.PELENA4)) p3.set(i, c);
    for (const [i, c] of textRef('кадр ведёт ', 110, 36, P.G8)) p3.set(i, c);
    for (const [i, c] of textRef('Игрок', 176, 36, P.G8)) p3.set(i, c);
    for (const [i, c] of digRef('2', 212, 36, P.AMBER)) p3.set(i, c);
    let bad = 0;
    for (let y = 35; y <= 44; y++) for (let x = 4; x <= 219; x++) {
      const i = y * W + x;
      if (after[i] !== toPixel(p3.get(i))) bad++;
    }
    equal('R10 …текст P3 — атомарная строка целиком, части своими токенами (§4.12.2)', bad, 0);
  }

  // ---- R11: плашки потери/возврата пада — переходы состояния (§4.12.2).
  // Тик 339: канал пуст (P3 и обе P1 из R10 истекли, вытесненный подбор
  // показан) — он показан своим сроком и истекает к тику 435, чтобы кадр
  // возврата пада держал обе плашки R11 в верхних строках канала.
  {
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 339 }));
    coopHud.seatLost(1);
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 340 }));
    const lost = new Uint32Array(shown(coopState.state));
    const lostRef = new Map();
    for (const [i, c] of textRef('Игрок', 6, 36, P.AMBER)) lostRef.set(i, c);
    for (const [i, c] of digRef('2', 42, 36, P.AMBER)) lostRef.set(i, c);
    for (const [i, c] of textRef(' отключился', 48, 36, P.AMBER)) lostRef.set(i, c);
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 435 })); // вытесненный P1 истёк
    coopHud.seatBack(1);
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 436 }));
    const after = new Uint32Array(shown(coopState.state));
    const back = new Map();
    for (const [i, c] of textRef('Игрок', 6, 46, P.G7)) back.set(i, c);
    for (const [i, c] of digRef('2', 42, 46, P.AMBER)) back.set(i, c);
    for (const [i, c] of textRef(' подключился', 48, 46, P.G7)) back.set(i, c);
    const checks = [
      ['«Игрок 2 отключился» amber, P2 — верхняя строка (180 тиков)', [...lostRef].every(([i, c]) => lost[i] === toPixel(c))],
      ['«Игрок 2 подключился» g7, P1 — под ней (приоритет P2 выше)', [...back].every(([i, c]) => after[i] === toPixel(c))],
    ];
    allOf('R11 потеря/возврат пада: плашки только на переходе состояния, «отключился» amber P2 180 тиков, «подключился» g7 P1 96 тиков (§4.12.2)', checks);
  }

  // ---- R12: указатель союзника вне кадра (§4.12.3) — маркер 38×12, стрелка, бейдж, дистанция.
  {
    const away = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 4.5, y: 6.5 }), // правая кромка: вне видового конуса справа
      Mate220(2, { x: 4.5, y: 2.5 }), // левая кромка
      Mate220(3, { x: 4.5, y: 4.5 }), // в кадре — бейдж §2.10, указателя нет
      Mate220(4, { x: 2.5, y: 4.5, dead: true, anim: 'death', animPhase: 1 }), // погиб — указателя нет
    ];
    coopGame.draw(scene220(away, 0, { tick: 600 })); // тик 600: канал плашек R11 пуст
    const buf = new Uint32Array(shown(coopState.state));
    const blocks = coopHud.getHudBlocks().filter((b) => b.width === 38 && b.height === 12);
    const left = blocks.find((b) => b.x === 12);
    const right = blocks.find((b) => b.x === 270);
    const checks = [];
    checks.push(['указателей ровно два — в кадре и у погибшего их нет', blocks.length === 2 && left !== undefined && right !== undefined]);
    if (left !== undefined && right !== undefined) {
      const markChecks = (b, arrowKey, accent, digit, distSign) => {
        const out = [];
        const arrow = frameText.icons.get(arrowKey);
        let ink = 0;
        for (const row of arrow.rows) for (let gx = 0; gx < arrow.width; gx++) if ((row >>> gx) & 1) ink++;
        out.push([`лицо g0 в центре`, buf[(b.y + 6) * W + b.x + 20] === toPixel(P.G0)]);
        out.push([`рамка g3`, buf[b.y * W + b.x + 20] === toPixel(P.G3)]);
        out.push([`стрелка ${arrowKey} 8×8 токеном места (текселов ${ink})`, toks(buf, accent, b.x + 2, b.y + 2, b.x + 9, b.y + 9) === ink]);
        out.push([`бейдж Игрока N при x+12, y+1: цифра ${digit} токеном места`, toks(buf, accent, b.x + 13, b.y + 2, b.x + 18, b.y + 9) > 0]);
        out.push([`дистанция ${distSign} клеток g5 по правому краю x+34`, [...textRef(distSign, b.x + 35 - distSign.length * 6, b.y + 3, P.G5)].every(([i, c]) => buf[i] === toPixel(c))]);
        return out;
      };
      checks.push(...markChecks(left, 'icon:kbd:left', P.PLASMA2, '3', '3').map(([name, ok]) => [`левая кромка (место 2, дистанция 3): ${name}`, ok]));
      checks.push(...markChecks(right, 'icon:kbd:right', P.AMBER, '2', '3').map(([name, ok]) => [`правая кромка (место 1, дистанция 3): ${name}`, ok]));
      checks.push([`кромки начинаются с 12 px — внешние полосы индикатора урона свободны`, left.y >= 12 && right.y >= 12 && left.y + 11 <= squadRow.squadViewHeight({ height: 200 }, scene220(away, 0)) - 13]);
    }
    allOf('R12 указатель вне кадра: маркер 38×12 (лицо g0, рамка g3), стрелка icon:kbd:* токеном места, бейдж N, дистанция g5 0..99 (§4.12.3)', checks);
  }

  // ---- R13: переполнение кромки — раздвижка по местам, лишние скрываются (§4.12.3).
  {
    const crowd = [
      Mate220(0, { x: 2.5, y: 6.5, angle: 0 }),
      Mate220(1, { x: 4.5, y: 4.5 }),
      Mate220(2, { x: 4.5, y: 3.5 }),
      Mate220(3, { x: 4.5, y: 2.5 }),
      Mate220(4, { x: 4.5, y: 1.5 }),
    ];
    coopGame.draw(scene220(crowd, 0, { tick: 601 })); // канал пуст — кромки чистые
    const blocks = coopHud.getHudBlocks().filter((b) => b.width === 38 && b.height === 12 && b.x === 12);
    const tops = blocks.map((b) => b.y).sort((a, b) => a - b);
    const checks = [
      ['влезли три маркера, четвёртое место скрыто', blocks.length === 3],
      ['раздвижка с зазором 2 px в порядке мест 0…4', tops.length === 3 && tops.every((t, i) => i === 0 || t - tops[i - 1] >= 14)],
      ['не заходят во внешние 12 px и в нижний предел', tops.every((t) => t >= 12 && t <= 108)],
    ];
    allOf('R13 переполнение кромки: раздвижка вдоль неё с зазором 2 px в порядке мест, лишние скрываются по возрастанию номера (§4.12.3)', checks);
  }

  // ---- R14: указатели и бейджи — блоки HUD: кайма «Урона» их не пишет (§2.8, §4.12.3).
  {
    const away = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 4.5, y: 6.5 }),
      Mate220(2, { x: 4.5, y: 2.5 }),
      Mate220(3, { x: 4.5, y: 4.5 }),
      Mate220(4, { x: 6.5, y: 6.5 }),
    ];
    const calmScene = scene220(away, 0, { tick: 602 });
    coopGame.draw(calmScene);
    const calm = new Uint32Array(shown(coopState.state));
    const hitScene = scene220(away, 0, {
      tick: 603,
      events: [{ kind: 'playerHit', tick: 603, seq: 1, playerId: 0, damage: 5, hpLost: 5, fromX: 2.5, fromY: 1.5 }],
    });
    coopGame.draw(hitScene);
    const rimmed = new Uint32Array(shown(coopState.state));
    const markers = coopHud.getHudBlocks().filter((b) => b.width === 38 && b.height === 12);
    const clean = markers.every((b) => {
      for (let y = b.y; y < b.y + b.height; y++) {
        for (let x = b.x; x < b.x + b.width; x++) if (rimmed[y * W + x] !== calm[y * W + x]) return false;
      }
      return true;
    });
    const checks = [
      ['указатели — блоки HUD кадра: кайма «Урона» по Ведущему их не пишет', clean && markers.length === 2],
      ['…кайма в кадре есть (полоса от краёв вне маркеров затронута)', [12, 20, 27].some((row) => rimmed[row * W + 160] !== calm[row * W + 160])],
    ];
    allOf('R14 кайма «Урона» не пишет указатели (блоки HUD §2.8, §4.12.3)', checks);
  }

  // ---- R15: hitSide Отряда — удар по союзнику не рисует кайму под камерой Ведущего (гейт 163).
  {
    const away = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 2.5, y: 1.5, angle: 0 }), // перед лицом места 1, если камера у него
      Mate220(2, { x: 6.5, y: 4.5 }),
      Mate220(3, { x: 6.5, y: 2.5 }),
      Mate220(4, { x: 6.5, y: 6.5 }),
    ];
    const calm = scene220(away, 0);
    coopGame.draw(calm);
    const calmFrame = new Uint32Array(shown(coopState.state));
    const hitMate = { kind: 'playerHit', tick: 0, seq: 1, playerId: 1, damage: 5, hpLost: 5, fromX: 2.5, fromY: 0.5 };
    const lead0 = scene220(away, 0, { events: [hitMate] });
    coopGame.draw(lead0);
    const hitFrame = new Uint32Array(shown(coopState.state));
    coopGame.draw(scene220(away, 1)); // эталон той же камеры без удара
    const calm1Frame = new Uint32Array(shown(coopState.state));
    const asLead1 = scene220(away, 1, { events: [hitMate] });
    coopGame.draw(asLead1);
    const lead1Frame = new Uint32Array(shown(coopState.state));
    // Источник удара (2.5, 0.5) против позы players[1] (2.5, 1.5, взгляд на
    // восток) — спереди-слева: полоса на ЛЕВОЙ кромке (§4.9.6).
    const bandCols = (buf) => [0, 5, 11].filter((col) => buf[80 * W + col] !== calm1Frame[80 * W + col]).length;
    const checks = [
      ['lead 0, удар по месту 1: кадр побайтно равен спокойному (кайма — только по Ведущему)', hitFrame.every((v, i) => v === calmFrame[i])],
      ['leadPlayerId 1, удар по месту 1: полоса на кромке есть', bandCols(lead1Frame) === 3],
      ['…сторона — от позы players[1]: левая кромка, правая чиста', bandCols(lead1Frame) === 3 && [0, 5, 11].every((col) => lead1Frame[80 * W + (W - 1 - col)] === calm1Frame[80 * W + (W - 1 - col)])],
    ];
    allOf('R15 hitSide Отряда: направление урона читает players[leadPlayerId] — удар по союзнику молчит, по Ведущему — кромка от его позы (SUMWOLF-163/220)', checks);
  }
  // Кадры для арт-директора: ряд с крестом связи и зачёркиванием, канал с
  // плашками «Игрок N» (P3 смены Ведущего), указатели вне кадра на кромках.
  seatsLost220.push(1);
  const strikeScene = [
    Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
    Mate220(1, { x: 6.5, y: 6.5, angle: Math.PI, resource: 5, resourceMax: 10 }),
    Mate220(2, { x: 3.5, y: 2.5, kills: 12 }),
    Mate220(3, { x: 5.5, y: 6.5, hp: 0, dead: true, anim: 'death', animPhase: 1 }),
    Mate220(4, { x: 6.5, y: 2.5 }),
  ];
  coopGame.draw(scene220(strikeScene, 0, { tick: 700 }));
  frames220.push(new Uint32Array(shown(coopState.state)));
  seatsLost220.length = 0;
  const diedLead = [Mate220(0, { x: 2.5, y: 4.5, angle: 0, hp: 0, dead: true, anim: 'death', animPhase: 0.5 }), ...strikeScene.slice(1)];
  coopGame.draw(scene220(diedLead, 1, { tick: 701 }));
  frames220.push(new Uint32Array(shown(coopState.state)));
  // R16: ряд — блок HUD кадра (§4.12.1): бейдж места движка не пишет его, даже
  // когда плашка союзника у нижней кромки легла бы в полосу ряда.
  {
    seatsLost220.length = 0;
    const closeAlly = [Mate220(0, { x: 2.5, y: 4.5, angle: 0 }), Mate220(1, { x: 2.9, y: 4.5 })];
    coopGame.draw(scene220(closeAlly, 0, { tick: 800 }));
    const withBadge = new Uint32Array(shown(coopState.state));
    const farAlly = [closeAlly[0], Mate220(1, { x: 6.5, y: 6.5 })];
    coopGame.draw(scene220(farAlly, 0, { tick: 801 }));
    const withoutBadge = new Uint32Array(shown(coopState.state));
    let same = true;
    for (let y = ROW220_Y; y < ROW220_Y + ROW220_H && same; y++) {
      for (let x = 0; x < W && same; x++) same = withBadge[y * W + x] === withoutBadge[y * W + x];
    }
    isTrue('R16 ряд — блок HUD кадра: бейдж места у нижней кромки вида ряд не пишет (§4.12.1, §2.8)', same);
    const hasRowBlock = coopHud.getHudBlocks().some((b) => b.y === ROW220_Y && b.height === ROW220_H && b.width === W);
    isTrue('R16 …ряд отчитан сборщику блоком кадра (каймы и бейджи его не пишут)', hasRowBlock);
    seatsLost220.length = 0;
  }
  // ---- R17: переполнение ожидания (9+) — уходит старейшее ожидающее низшего
  // приоритета; при равном приоритете уходит НОВОЕ (§4.12.2).
  {
    coopGame.draw(scene220(squad220Scene(), 0, { tick: 1000 })); // канал пуст: всё из R16 истекло
    for (let i = 0; i < 11; i++) coopHud.seatBack(i % 4 + 1); // 11 P1: 3 видимых + 8 ожидающих
    coopHud.seatBack(1); // двенадцатая, равного приоритета — не ставится
    // Канал дренируется окнами по 3 ряда (срок плашки — 96 тиков от показа).
    let shownPlates = 0;
    for (let w = 0; w < 5; w++) {
      coopGame.draw(scene220(squad220Scene(), 0, { tick: 1001 + w * 96 }));
      for (let r = 0; r < 3; r++) {
        const y = 36 + r * 10;
        if (tokNow(P.G1, 4, y, 5, y) === 2) shownPlates++;
      }
    }
    equal('R17 переполнение ожидания (9+): при равном приоритете уходит НОВОЕ — в канале 11 плашек, не 12 (§4.12.2)', shownPlates, 11);
  }

  // ---- R18: P2 «Игрок N погиб» без смены Ведущего (§4.12.2).
  {
    const alive = squad220Scene();
    coopGame.draw(scene220(alive, 0, { tick: 2000 })); // канал пуст
    const lostMate = alive.map((m) => (m.id === 2 ? { ...m, hp: 0, dead: true, anim: 'death', animPhase: 1 } : m));
    coopGame.draw(scene220(lostMate, 0, { tick: 2001 }));
    const buf = new Uint32Array(shown(coopState.state));
    const checks = [
      ['«Игрок» pelena4 в верхней строке', [...textRef('Игрок', 6, 36, P.PELENA4)].every(([i, c]) => buf[i] === toPixel(c))],
      ['цифра «3» токеном места 2 (plasma2)', [...digRef('3', 42, 36, P.PLASMA2)].every(([i, c]) => buf[i] === toPixel(c))],
      ['« погиб» pelena4', [...textRef(' погиб', 48, 36, P.PELENA4)].every(([i, c]) => buf[i] === toPixel(c))],
      ['это не P3-плашка: «кадр ведёт» (g8) в строке нет', toks(buf, P.G8, 6, 36, 200, 42) === 0],
    ];
    allOf('R18 гибель без смены Ведущего: P2 «Игрок 3 погиб» pelena4 180 тиков, без хвоста «кадр ведёт» (§4.12.2)', checks);
  }

  // ---- R19: равный приоритет не вытесняет видимое (§4.12.2).
  {
    const alive = squad220Scene();
    coopGame.draw(scene220(alive, 0, { tick: 3000 })); // канал пуст
    coopHud.seatBack(1);
    coopHud.seatBack(2);
    coopHud.seatBack(3);
    coopGame.draw(scene220(alive, 0, { tick: 3001 }));
    const before = new Uint32Array(shown(coopState.state));
    coopHud.seatBack(4); // четвёртая P1 — равного приоритета
    coopGame.draw(scene220(alive, 0, { tick: 3002 }));
    const after = new Uint32Array(shown(coopState.state));
    let same = true;
    for (let y = 35; y <= 64 && same; y++) {
      for (let x = 4; x <= 319 && same; x++) same = before[y * W + x] === after[y * W + x];
    }
    isTrue('R19 новое событие равного приоритета не вытесняет видимое — идёт в ожидание: полоса сообщений побайтно та же (§4.12.2)', same);
  }
  // СПРАВОЧНО, вне итога (до SUMWOLF-233): интегральная дельта полного кадра
  // оверлея — кооп с 4 указателями против кооп-сцены с союзниками в кадре
  // (ряд, статусбар, канал — те же). В смоук-процессе под
  // --max-semi-space-size=1 счёт GC меряет и адаптивный размер young
  // generation (до-220-база HUD-оверлея ~2 GC/1000 — SUMWOLF-233), поэтому
  // это точка отсчёта для задачи, а не проверка.
  {
    const away4 = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 1.5, y: 6.5 }),
      Mate220(2, { x: 1.5, y: 2.5 }),
      Mate220(3, { x: 3.5, y: 6.5 }),
      Mate220(4, { x: 3.5, y: 2.5 }),
    ];
    const snapPtr = scene220(away4, 0, { tick: 4000 });
    const inview = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 4.5, y: 4.5 }),
      Mate220(2, { x: 4.5, y: 5.5 }),
      Mate220(3, { x: 4.5, y: 3.5 }),
      Mate220(4, { x: 4.5, y: 6.5 }),
    ];
    const snapBase = scene220(inview, 0, { tick: 4001 });
    const withPtr = await gcsDuring((n) => {
      for (let i = 0; i < n; i++) coopGame.draw(snapPtr);
    }, 1000);
    const base = await gcsDuring((n) => {
      for (let i = 0; i < n; i++) coopGame.draw(snapBase);
    }, 1000);
    console.log(`     СПРАВОЧНО, вне итога (SUMWOLF-233): полный кадр оверлея — с маркерами ${withPtr} GC, без ${base} GC за 1000 кадров (минимум из 3 окон)`);
    seatsLost220.length = 0;
  }
  console.log('     кадры ряда Отряда и указателей: 2');
}

// ============================================================================
// SUMWOLF-76/239 (решение art-director, контракт architect — PelenaKeepOutSource,
// renderer.ts): индикатор направления урона (§4.9.6) и указатели союзников вне
// кадра (§4.12.3) неприкосновенны для Деградации на любой стадии. РЕАЛЬНЫЙ
// оверлей createHudOverlay отчитывается getPelenaKeepOut: видимая часть полосы
// индикатора — разность «полоса минус блоки HUD поверх» (сканлайн по 12 линиям
// со слиянием одинаковых строк, без аллокаций) — и прямоугольники указателей
// 38×12 (drawSquadPointers кладёт их в оба приёмника). «Цель», полоса босса,
// плашки и подсказка в списке НЕ числятся — их Пелена пишет (§5.3: язык
// интерфейса сбивает Пелена, не отклик боя). Эталон удара спереди (сингл,
// «Цель» raid-1) — три прямоугольника: 320x3@0,0 79x9@0,3 79x9@241,3.
// ============================================================================
console.log('\n== K76. SUMWOLF-76/239: «неприкосновенные для Пелены» — реальный оверлей ==');
{
  const POSE76 = { x: 10.5, y: 10.5, angle: 0 };
  const low3 = { timerRemainMs: Math.round(real.timerTotalMs * 0.03), timerTotalMs: real.timerTotalMs };
  const hitFront = [{ kind: 'playerHit', tick: 240, seq: 1, playerId: 0, damage: 10, hpLost: 10, fromX: POSE76.x + 5, fromY: POSE76.y }];
  /** Сцена → кадр → список Пелены РЕАЛЬНОГО оверлея (без подмены способности). */
  const keepOutScene = (snap) => {
    const state = makeCanvas();
    const game76 = new CanvasRenderer(state.canvas);
    const hud = createHudOverlay(frameText);
    game76.setOverlay(hud);
    game76.draw({ ...snap, tick: 0, events: [] }); // первый кадр — курсор событий HUD
    game76.draw(snap);
    return { rects: hud.getPelenaKeepOut().map((r) => ({ ...r })), frame: new Uint32Array(shown(state.state)) };
  };
  const fmtRects = (rects) => rects.map((r) => `${r.width}x${r.height}@${r.x},${r.y}`).join(' ') || '(пусто)';
  // Сингл без удара и без указателей: список пуст.
  equal('K76-1 сингл без удара: список Пелены пуст', fmtRects(keepOutScene(single220(POSE76, {})).rects), '(пусто)');
  // Удар спереди, остаток 3 %: «Цель» режет полосу — эталон из трёх прямоугольников.
  const front = keepOutScene(single220(POSE76, { tick: 240, ...low3, events: hitFront }));
  equal('K76-2 удар спереди сингл: эталон «полоса минус „Цель“» — три прямоугольника', fmtRects(front.rects), '320x3@0,0 79x9@0,3 79x9@241,3');
  // Сохранность 100 %: пиксели списковых прямоугольников равны кадру без
  // Деградации (остаток 50 % — выше «Шёпота» §5.3, события и HUD те же).
  const calm76 = keepOutScene(single220(POSE76, { tick: 240, timerRemainMs: Math.round(real.timerTotalMs * 0.5), timerTotalMs: real.timerTotalMs, events: hitFront }));
  {
    let n = 0;
    let same = 0;
    for (const r of front.rects) {
      for (let y = r.y; y < r.y + r.height; y++) {
        for (let x = r.x; x < r.x + r.width; x++) {
          n++;
          if (front.frame[y * W + x] === calm76.frame[y * W + x]) same++;
        }
      }
    }
    equal('K76-3 видимая часть индикатора неприкосновенна: 100 % пикселей равны кадру без Деградации', `${same}/${n}`, `${n}/${n}`);
  }
  // Контроль не вырожден: под «Целью» (162x10@79,3 — блок поверх полосы)
  // Пелена пишет, как всегда (§5.3).
  {
    let wrote = 0;
    for (let y = 3; y < 13; y++) for (let x = 79; x < 241; x++) if (front.frame[y * W + x] !== calm76.frame[y * W + x]) wrote++;
    isTrue('K76-4 «Цель» Пелена пишет (блок поверх полосы в списке не числится)', wrote > 0, `изменённых px под «Целью»: ${wrote}`);
  }
  // Кооп (239): эталон + два указателя 38×12 на кромках — порядок в списке не
  // значим (renderer.ts), сравнение как множество строк.
  {
    const behind76 = [
      Mate220(0, { x: 10.5, y: 10.5, angle: 0, id: 0 }),
      Mate220(1, { x: 8.5, y: 10.5, angle: 0 }),
      Mate220(2, { x: 8.5, y: 9.5, angle: 0 }),
    ];
    const snap76 = scene220(behind76, 0, { tick: 240, ...low3, events: hitFront });
    const rects76 = keepOutScene(snap76).rects.map((r) => `${r.width}x${r.height}@${r.x},${r.y}`).sort().join(' ');
    equal(
      'K76-5 кооп: эталон полосы + указатели 38×12 в списке (SUMWOLF-239)',
      rects76,
      ['320x3@0,0', '79x9@0,3', '79x9@241,3', '38x12@12,60', '38x12@270,60'].sort().join(' '),
    );
  }
}

// ============================================================================
// SUMWOLF-375 (волна 105, прецедент scanCombatAges canvas-renderer.ts): в
// переходе смерти sim заморожен (ADR-0006 п. 6), и по чистому snap.tick
// HUD-отклики стояли бы на месте — индикатор направления урона (§4.9.6),
// мигание ячеек §4.9.2 и старение плашек §4.12.2. Кадр старит их виртуальным
// тиком hudTickOf(snap.tick) = «тик снапшота + возраст» — та же формула, что у
// мировых откликов движка. Часы одни — точка сборки: publisher showOutcome
// (deathAgeTicks в OutcomeData), сброс show('game'); пины ставят возраст тому
// ЖЕ хранителю, что читает оверлей (ре-экспорт overlay.ts) — проводка честная.
// ============================================================================
console.log('\n== K375. SUMWOLF-375: HUD-отклики в переходе смерти стареют по deathAge ==');
{
  const { noteDeathAge, hudTickOf, deathAgeOf } = overlayMod;
  const POSE375 = { x: 10.5, y: 10.5, angle: 0 };
  const low3 = { timerRemainMs: Math.round(real.timerTotalMs * 0.03), timerTotalMs: real.timerTotalMs };
  const hit375 = [{ kind: 'playerHit', tick: 240, seq: 1, playerId: 0, damage: 10, hpLost: 10, fromX: POSE375.x + 5, fromY: POSE375.y }];
  /** Сцена → кадр → список Пелены: полоса индикатора направления урона. */
  const keepOut375 = (snap) => {
    const st = makeCanvas();
    const r = new CanvasRenderer(st.canvas);
    const hud = createHudOverlay(frameText);
    r.setOverlay(hud);
    r.draw({ ...snap, tick: 0, events: [] }); // первый кадр — курсор событий HUD
    r.draw(snap);
    return hud.getPelenaKeepOut().map((rect) => `${rect.width}x${rect.height}@${rect.x},${rect.y}`).join(' ') || '(пусто)';
  };
  // Формула виртуального тика — та же, что у scanCombatAges движка
  // (deathAge < 0 ? snap.tick : snap.tick + deathAge); без перехода — бит в бит.
  noteDeathAge(7);
  equal('K375-1 виртуальный тик — «тик снапшота + возраст» (прецедент scanCombatAges)', hudTickOf(240), 247);
  equal('K375-1b хранитель отдаёт опубликованный возраст читателю', deathAgeOf(), 7);
  noteDeathAge(undefined);
  equal('K375-2 без перехода — тик снапшота бит в бит', hudTickOf(240), 240);
  equal('K375-2b сброс виден читателю: undefined', deathAgeOf(), undefined);
  // Индикатор направления (§4.9.6, 120 мс = 7 тиков): удар спереди на
  // замороженном тике 240 — без перехода виден, в переходе гаснет по возрасту.
  const BAND375 = '320x3@0,0 79x9@0,3 79x9@241,3'; // эталон K76-2 (удар спереди, сингл)
  const snapHit375 = single220(POSE375, { tick: 240, ...low3, events: hit375 });
  equal('K375-3 без перехода: индикатор рисуется — эталон K76-2 бит в бит', keepOut375(snapHit375), BAND375);
  noteDeathAge(0);
  equal('K375-4 возраст 0 (переход только начался): кадр тот же', keepOut375(snapHit375), BAND375);
  noteDeathAge(7);
  equal('K375-5 возраст 7 тиков: индикатор ПОГАС по deathAge — на замороженном тике стоял бы до конца перехода', keepOut375(snapHit375), '(пусто)');
  noteDeathAge(undefined);
  equal('K375-6 возраст снят: прежний вид бит в бит', keepOut375(snapHit375), BAND375);
  // Мигание ячейки §4.9.2: погибший Ведущий — «пусто» здоровья, значение и ▲
  // мигают фазой blink (полупериод --t-alarm 12 тиков, §5.1); на замороженном
  // тике фаза стояла бы — значение вечно видно или вечно скрыто.
  const dead375 = single220({ ...POSE375, hp: 0, dead: true, anim: 'death', animPhase: 1 }, { tick: 240, events: [] });
  const st375 = makeCanvas();
  const r375 = new CanvasRenderer(st375.canvas);
  r375.setOverlay(createHudOverlay(frameText));
  const hpPeles375 = () => {
    r375.draw(dead375);
    const buf = shown(st375.state);
    let n = 0;
    for (let y = VIEW_END + 18; y <= VIEW_END + 31; y++) {
      for (let x = 69; x <= 122; x++) if (buf[y * W + x] === toPixel(P.PELENA4)) n++; // строка значения ячейки «Здоровье» (§4.9.1)
    }
    return n;
  };
  noteDeathAge(undefined);
  isTrue('K375-7 «пусто» здоровья видно (фаза blink чётная на тике 240)', hpPeles375() > 0, 'пикселей pelena4 в строке значения');
  noteDeathAge(12);
  equal('K375-8 мигание стареет по deathAge: +12 тиков (полупериод §5.1) — значение скрыто', hpPeles375(), 0);
  noteDeathAge(24);
  isTrue('K375-9 …ещё 12 тиков: фаза вернулась — мигание живёт в переходе', hpPeles375() > 0, 'пикселей pelena4 в строке значения');
  noteDeathAge(undefined);
  // Плашки §4.12.2: срок считается тиком постановки — в переходе канал стареет
  // виртуальным тиком, плашка уходит по deathAge, а не висит до экрана смерти.
  const snapMsg375 = single220(POSE375, { tick: 240, events: [{ kind: 'medkitPicked', tick: 240, seq: 1, playerId: 0, heal: 25 }] });
  const stMsg375 = makeCanvas();
  const rMsg375 = new CanvasRenderer(stMsg375.canvas);
  const hudMsg375 = createHudOverlay(frameText);
  rMsg375.setOverlay(hudMsg375);
  rMsg375.draw({ ...snapMsg375, tick: 0, events: [] }); // курсор: история до монтирования не проигрывается
  const plate375 = () => hudMsg375.getHudBlocks().filter((rect) => rect.y === VIEW_3D.y + 35).length; // плашка — блок §2.8 у строки 36
  rMsg375.draw(snapMsg375); // постановка: until = 240 + 96 (--t-msg)
  equal('K375-10 плашка «Аптечка» в канале (блок §2.8)', plate375(), 1);
  noteDeathAge(96);
  rMsg375.draw(snapMsg375);
  equal('K375-11 плашка ушла по deathAge (96 тиков §4.12.2), не по замороженному тику', plate375(), 0);
  noteDeathAge(undefined);
}

// ============================================================================
console.log('\n== V. SUMWOLF-229: высота вида по составу — 132 в коопе, 160 в сингле (DESIGN §4.1, §4.12.1, ADR-0005 п. 1–3) ==');
// Канон — числа DESIGN, независимые от src/render/canvas-renderer.ts: вид —
// верхние строки кадра во всю ширину, горизонт — середина вида; в коопе под
// видом ряд Отряда 132–159 (28 px) и статусбар 160–199 (40 px), в сингле вид
// 160 и тот же статусбар. Высоту называет точка сборки: опция конструктора
// viewHeight (сборка «сразу под состав») либо setViewHeight на старте Рейда
// (main.ts, startRaid). Эффекты кадра идут после оверлея и пишут только внутри
// вида. Сцены — Отряд из пяти (Sim с составом, как в R), комната room и
// коридор карты Рейда (поза W2); эффекты — на рендере БЕЗ оверлея, чтобы
// отделить движение от HUD (индикатор направления урона — ui).
const VIEW_SINGLE = 200 - 40; // 160
const VIEW_COOP = 200 - 40 - 28; // 132
const HORIZON_SINGLE = VIEW_SINGLE / 2; // 80
const HORIZON_COOP = VIEW_COOP / 2; // 66
const SHIFT = HORIZON_SINGLE - HORIZON_COOP; // вид 132 — те же строки проекции, что вид 160 на 14 строк ниже
const frames229 = []; // кадры секции для арт-директора
/** Число пикселей прямоугольника, изменившихся между кадрами. */
function changedIn(before, after, x0, y0, x1, y1) {
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (before[y * W + x] !== after[y * W + x]) n++;
  return n;
}
/** Число пикселей, изменившихся в строках yFrom…199 (полоса ряда и статусбар — от 132). */
const changedBelow = (before, after, yFrom) => changedIn(before, after, 0, yFrom, W - 1, H - 1);
{
  /** Отряд сцены: Ведущий-воин в (2.5, 4.5) на восток; места 1..4 — operator, scout, assault, medic (как в R). */
  const squad229 = () => [
    Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
    Mate220(1, { x: 6.5, y: 6.5, angle: Math.PI, resource: 5, resourceMax: 10 }),
    Mate220(2, { x: 3.5, y: 2.5, kills: 12 }),
    Mate220(3, { x: 5.5, y: 6.5, hp: 0, dead: true, anim: 'death', animPhase: 1 }),
    Mate220(4, { x: 6.5, y: 2.5 }),
  ];
  /** Союзники далеко от коридора карты Рейда (11.5, 15.5) — вне поля зрения: столбец 160 пуст. */
  const matesAway = [
    Mate220(1, { x: 1.5, y: 1.5 }),
    Mate220(2, { x: 2.5, y: 1.5 }),
    Mate220(3, { x: 3.5, y: 1.5 }),
    Mate220(4, { x: 4.5, y: 1.5 }),
  ];
  /** Рендер под высоту вида и его кадр последнего draw. */
  const make = (height) => {
    const out = makeCanvas();
    const r = height === undefined ? new CanvasRenderer(out.canvas) : new CanvasRenderer(out.canvas, { viewHeight: height });
    return { r, out, frame: (s) => (r.draw(s), new Uint32Array(shown(out.state))) };
  };
  const single = make();
  const coop = make(VIEW_COOP);
  const bareCoop = make(VIEW_COOP); // эффекты без оверлея
  const coopHud = createHudOverlay(frameText, () => seatsLost220);
  coop.r.setOverlay(coopHud, seatsLost220);
  /** Коридор карты Рейда (поза W2): столбец 160 без стен и сущностей — пол и потолок построчно. */
  const corridorSingle = () => withLead({ ...real, tick: 0, entities: [], projectiles: [], events: [] }, playerAt(11.5, 15.5, 0));
  const corridorCoop = () =>
    scene220([Mate220(0, { x: 11.5, y: 15.5, angle: 0, weaponId: '' }), ...matesAway], 0, { map: real.map, entities: [], projectiles: [], events: [] });

  // ---- V1: конструктор — вид по высоте, вьюпорт — верхние строки кадра; ошибки высоты — исключение.
  {
    const checks = [
      ['по умолчанию (без опций) вид — VIEW_3D точки сборки: 320×160, viewHeight 160', `${single.r.raycaster.viewport.width}x${single.r.raycaster.viewport.height}` === '320x160' && single.r.viewHeight === VIEW_SINGLE],
      ['опция viewHeight 132: вьюпорт движка 0,0 320×132 — ряд 132–159 и статусбар не движка', `${coop.r.raycaster.viewport.x},${coop.r.raycaster.viewport.y} ${coop.r.raycaster.viewport.width}x${coop.r.raycaster.viewport.height}` === '0,0 320x132' && coop.r.viewHeight === VIEW_COOP],
      ['высота — целое 1…200: 0, −1, 132.5, 201, NaN, «132» — исключение при создании', [0, -1, 132.5, 201, NaN, '132'].every((h) => throws(() => new CanvasRenderer(makeCanvas().canvas, { viewHeight: h })) !== null)],
      ['…и в setViewHeight — та же проверка, рендер не тронут', [0, 132.5, 201].every((h) => throws(() => single.r.setViewHeight(h)) !== null) && single.r.viewHeight === VIEW_SINGLE],
    ];
    allOf('V1 высота вида — параметр экземпляра: опция конструктора viewHeight (по умолчанию 160), вьюпорт — верхние строки кадра во всю ширину (ADR-0005 п. 1)', checks);
  }

  // ---- V2: горизонт — середина вида: пол и потолок коридора построчно от 66.
  // Рендер без оверлея и без оружия в руках: только 3D-вид, столбец 160 пуст.
  {
    const buf = bareCoop.frame(corridorCoop());
    const checks = [];
    for (const row of [131, 120, 100, 70]) {
      checks.push([`пол, строка ${row} (горизонт 66)`, buf[row * W + CENTER] === shadePixel(toPixel(P.G2), shade(EYE / (row + 0.5 - HORIZON_COOP)))]);
    }
    for (const row of [0, 10, 30, 60]) {
      checks.push([`потолок, строка ${row} (горизонт 66)`, buf[row * W + CENTER] === shadePixel(toPixel(P.G1), shade(EYE / (HORIZON_COOP - (row + 0.5))))]);
    }
    // Не вырождено: та же строка 100 с горизонтом сингла (80) дала бы другой
    // уровень затемнения (11 против 13) — другой пиксель.
    checks.push(['не вырождено: строка 100 с горизонтом 80 дала бы другой уровень затемнения', shade(EYE / (100.5 - HORIZON_SINGLE)) !== shade(EYE / (100.5 - HORIZON_COOP)) && shadePixel(toPixel(P.G2), shade(EYE / (100.5 - HORIZON_SINGLE))) !== buf[100 * W + CENTER]]);
    allOf('V2 горизонт в коопе — строка 66 (середина вида 132), не 80: пол и потолок коридора карты Рейда с затемнением §2.7 (ADR-0005 п. 3)', checks);
    // Вид 132 — окно той же проекции (ADR-0005 п. 4): строка y вида 132 равна строке y + 14 вида 160.
    const singleBuf = single.frame(corridorSingle());
    let mismatch = 0;
    let eyeMismatch = 0;
    const badRows = new Set();
    for (let y = 0; y < VIEW_COOP; y++) {
      // Известная субпиксельная граница — строка глаза (ADR-0005 «Строка горизонта»):
      // в ней округление накопления texPos решает номер текселя; считается отдельно.
      const eye = y === HORIZON_COOP - 1 || y === HORIZON_COOP;
      for (let x = 0; x < W; x++) {
        if (buf[y * W + x] !== singleBuf[(y + SHIFT) * W + x]) {
          if (eye) eyeMismatch++;
          else mismatch++;
          badRows.add(y);
        }
      }
    }
    isTrue(
      `V2 …вид 132 — те же строки проекции, что вид 160 на ${SHIFT} строк ниже: расхождения вне строки глаза`,
      mismatch === 0 && [...badRows].every((y) => y === HORIZON_COOP - 1 || y === HORIZON_COOP),
      `${mismatch} px вне строки глаза, ${eyeMismatch} px в строке глаза (допустимо, ADR-0005 «Строка горизонта»)`,
    );
  }

  // ---- V3: движок пишет только внутри вида — в коопе строки 132–199 не тронуты.
  {
    const buf = bareCoop.frame(scene220(squad229(), 0));
    let touched = 0;
    for (let i = VIEW_COOP * W; i < buf.length; i++) if (buf[i] !== 0) touched++;
    let written = 0;
    for (let i = 0; i < VIEW_COOP * W; i++) if (buf[i] !== 0) written++;
    allOf('V3 движок в коопе пишет только строки 0–131: строки 132–199 (ряд Отряда и статусбар) — владение оверлея, ни пикселя (ADR-0005 п. 2)', [
      ['строки 132–199 не тронуты', touched === 0],
      ['…строки 0–131 нарисованы (проверка не вырождена)', written === VIEW_COOP * W],
    ]);
  }

  // ---- V4: setViewHeight между Рейдами на одном рендере: сингл → кооп → сингл.
  {
    const trip = make();
    const rcSingle = trip.r.raycaster;
    const before = trip.frame(scene220(squad229(), 0));
    trip.r.setViewHeight(VIEW_COOP);
    const rcCoop = trip.r.raycaster;
    const coopHeight = trip.r.viewHeight; // читаем здесь: ниже рендер уже вернулся к синглу
    const coopDrawn = trip.frame(scene220(squad229(), 0));
    trip.r.setViewHeight(VIEW_SINGLE);
    const rcBack = trip.r.raycaster;
    const after = trip.frame(scene220(squad229(), 0));
    trip.r.setViewHeight(VIEW_SINGLE);
    const checks = [
      ['сингл → кооп: новый экземпляр движка под 132 (другой вьюпорт — другой экземпляр, ADR-0005 п. 1)', rcCoop !== rcSingle && rcCoop.viewport.height === VIEW_COOP && coopHeight === VIEW_COOP],
      ['…под видом 132 строки 132–199 держат прежний кадр сингла — движок их не пишет (ни пикселя)', coopDrawn.subarray(VIEW_COOP * W).every((v, i) => v === before[VIEW_COOP * W + i])],
      ['кооп → сингл: кадр побитно равен кадру до смены высоты', before.every((v, i) => v === after[i])],
      ['та же высота повторно — без пересборки (тот же экземпляр движка)', trip.r.raycaster === rcBack && rcBack !== rcSingle],
    ];
    allOf('V4 setViewHeight на старте Рейда: другой вьюпорт — другой экземпляр движка; между Рейдами рендер один (ADR-0006 п. 3, §4.1 «фиксируется на Рейд»)', checks);
  }

  // ---- V5: вспышка выстрела и кайма «Урона» — только внутри вида 132; нижний сегмент кольца виден (keep-out от высоты вида).
  {
    const shooter = [Mate220(0, { x: 2.5, y: 4.5, angle: 0, weaponId: 'judge' }), ...matesAway];
    const calm = bareCoop.frame(scene220(shooter, 0, { tick: 10 }));
    const flash = bareCoop.frame(scene220(shooter, 0, { tick: 10, events: [{ kind: 'playerShot', tick: 10, seq: 1, playerId: 0, weaponId: 'judge' }] }));
    const flashBelow = changedBelow(calm, flash, VIEW_COOP);
    const flashIn = changedIn(calm, flash, 0, 0, W - 1, VIEW_COOP - 1);
    // Ствол — в правом нижнем углу вида (холст 96×72: x 224–319, y 60–131 в коопе); вспышка — у дула.
    const nearMuzzle = changedIn(calm, flash, 224, 60, W - 1, VIEW_COOP - 1);
    const hitCalm = bareCoop.frame(scene220(squad229(), 0, { tick: 20 }));
    const hit = bareCoop.frame(scene220(squad229(), 0, { tick: 20, events: [{ kind: 'playerHit', tick: 20, seq: 1, playerId: 0, damage: 5, hpLost: 5, fromX: 2.5, fromY: 1.5 }] }));
    const rimBelow = changedBelow(hitCalm, hit, VIEW_COOP);
    const rimIn = changedIn(hitCalm, hit, 0, 0, W - 1, VIEW_COOP - 1);
    // Кольцо 12–27 px от краёв вида (§2.8): нижний сегмент — строки 104–119, верхний — 12–27.
    // keep-out — центр вида полями 15/15/20 % (y 20–105): нижний сегмент горит в строках 106–119.
    const rimBottom = changedIn(hitCalm, hit, 40, 106, W - 41, 119);
    const rimTop = changedIn(hitCalm, hit, 40, 12, W - 41, 19);
    const rimCentre = changedIn(hitCalm, hit, 48, 20, 271, 105);
    const checks = [
      ['вспышка выстрела: ни пикселя в строках 132–199', flashBelow === 0],
      ['…вспышка в кадре есть — вся у дула ствола в правом нижнем углу вида 132 (строки 60–131)', flashIn > 0 && nearMuzzle === flashIn],
      ['кайма «Урона»: ни пикселя в строках 132–199, в виде — есть', rimBelow === 0 && rimIn > 0],
      ['…нижний сегмент кольца (строки 106–119) горит — keep-out следует высоте вида, не литерал 24–127', rimBottom > 0],
      ['…верхний сегмент (строки 12–19) горит', rimTop > 0],
      ['…неприкосновенный центр x 48–271, y 20–105 не тронут', rimCentre === 0],
    ];
    allOf('V5 вспышка выстрела и кайма «Урона» пишут только внутри вида 132 — полоса ряда Отряда 132–159 цела; кольцо и keep-out — от высоты вида (§2.8, §5.3, SUMWOLF-229)', checks);
    frames229.push(flash, hit);
  }

  // ---- V6: Деградация — полоса от краёв КАДРА, пишется только внутри вида; ряд и статусбар не тронуты.
  {
    const total = five220.timerTotalMs;
    const calm = bareCoop.frame(scene220(squad229(), 0, { tick: 30 }));
    const degraded = bareCoop.frame(scene220(squad229(), 0, { tick: 30, timerRemainMs: total * 0.01 }));
    const below = changedBelow(calm, degraded, VIEW_COOP);
    const band = changedIn(calm, degraded, 0, 0, W - 1, VIEW_COOP - 1);
    // Боковые полосы идут вдоль всей высоты вида — есть и в строках 100–131; нижняя
    // полоса (до 44 px от низа КАДРА: строки ≥ 156) до вида не доходит (§5.3, кооп).
    const sideLow = changedIn(calm, degraded, 0, 100, 43, VIEW_COOP - 1) + changedIn(calm, degraded, W - 44, 100, W - 1, VIEW_COOP - 1);
    const centre = changedIn(calm, degraded, 48, 20, 271, 105);
    // То же с оверлеем HUD: ряд Отряда 132–159 под Пеленой не меняется (статусбар
    // меняется — цифры Таймера; ряд от Таймера не зависит).
    const calmHud = coop.frame(scene220(squad229(), 0, { tick: 31 }));
    const degradedHud = coop.frame(scene220(squad229(), 0, { tick: 31, timerRemainMs: total * 0.01 }));
    const row = changedIn(calmHud, degradedHud, 0, ROW220_Y, W - 1, ROW220_Y + ROW220_H - 1);
    const checks = [
      ['полоса в кадре есть (остаток 1 %: «Необратимость», 44 px / 85 %)', band > 1000],
      ['ни пикселя в строках 132–199: ряд Отряда и статусбар — владение оверлея', below === 0],
      ['боковые полосы доходят до низа вида (строки 100–131)', sideLow > 0],
      ['неприкосновенный центр x 48–271, y 20–105 (поля 15/15/20 % вида 132) не тронут', centre === 0],
      ['с оверлеем HUD ряд Отряда 132–159 под Пеленой не изменился', row === 0 && changedBelow(calmHud, degradedHud, ROW220_Y) > 0],
    ];
    allOf('V6 Деградация в коопе: пишется только внутри вида 132 — ряд Отряда 132–159 Пелены не получает; центр вида неприкосновенен (§5.3)', checks);
    frames229.push(degradedHud);
  }

  // ---- V7: HUD на виде 132 — ряд не зависит от 3D-кадра; указатели внутри вида; сингл — регресс 160.
  {
    const east = coop.frame(scene220(squad229(), 0, { tick: 40 }));
    const west = coop.frame(scene220([Mate220(0, { x: 2.5, y: 4.5, angle: Math.PI }), ...squad229().slice(1)], 0, { tick: 41 }));
    const rowSame = changedIn(east, west, 0, ROW220_Y, W - 1, H - 1) === 0;
    const away4 = [
      Mate220(0, { x: 2.5, y: 4.5, angle: 0 }),
      Mate220(1, { x: 1.5, y: 6.5 }),
      Mate220(2, { x: 1.5, y: 2.5 }),
      Mate220(3, { x: 3.5, y: 6.5 }),
      Mate220(4, { x: 3.5, y: 2.5 }),
    ];
    coop.frame(scene220(away4, 0, { tick: 42 }));
    const markers = coopHud.getHudBlocks().filter((b) => b.width === 38 && b.height === 12);
    const inside = markers.length > 0 && markers.every((b) => b.y >= 12 && b.y + 11 <= VIEW_COOP - 13);
    // Сингл: вид 160 — как раньше (W0/W2/R1): вид 320×160, ряд скрыт, строки 132–159 — 3D-кадр.
    const singleHud = make();
    singleHud.r.setOverlay(createHudOverlay(frameText));
    const bareSingle = make();
    const s = single220(playerAt(2.5, 4.5, 0));
    const bareFrame = bareSingle.frame(s);
    const hudFrame = singleHud.frame(s);
    const singleRows = [132, 140, 150, 159].every((y) => {
      for (let x = 0; x < W; x++) if (hudFrame[y * W + x] !== bareFrame[y * W + x]) return false;
      return true;
    });
    const checks = [
      ['ряд 132–159 и статусбар побайтно не зависят от ракурса Ведущего (движок под ними не пишет)', rowSame],
      [`указатели союзников (${markers.length} маркёра) внутри вида: y 12…${VIEW_COOP - 13} (кромки y 18…114, §4.12.3)`, inside],
      ['сингл: вид 320×160, ряд скрыт — строки 132–159 равны 3D-кадру без оверлея (регресс)', singleHud.r.viewHeight === VIEW_SINGLE && singleRows],
    ];
    allOf('V7 HUD на виде 132: ряд Отряда не зависит от 3D-кадра, указатели лежат внутри вида; сингл — 160 как раньше (§4.12.1, §4.12.3)', checks);
    frames229.push(east);
    // СПРАВОЧНО, вне итога: индикатор направления урона (ui, view.ts) считает
    // полосы от VIEW_3D (160) — «зад» и бока пишут в строки 132–159 поверх ряда.
    const calmHud = coop.frame(scene220(squad229(), 0, { tick: 50 }));
    const hitHud = coop.frame(scene220(squad229(), 0, { tick: 50, events: [{ kind: 'playerHit', tick: 50, seq: 1, playerId: 0, damage: 5, hpLost: 5, fromX: 2.5, fromY: 1.5 }] }));
    console.log(`     СПРАВОЧНО, вне итога (SUMWOLF-229, ui): индикатор направления урона в строках 132–159 — ${changedIn(calmHud, hitHud, 0, ROW220_Y, W - 1, ROW220_Y + ROW220_H - 1)} px (канон: 0 — полосы от высоты вида по составу, не VIEW_3D)`);
    // СПРАВОЧНО, вне итога: прицел рисует ui (drawReticle, view.ts) от VIEW_3D —
    // строка 80 и в коопе, тогда как горизонт и центр указателей — 66. Прицел —
    // четыре руки g8 длиной 4 px с просветом от центра (§4.9.6, fillRect
    // зеркалит отрицательную высоту): столбец 160 на y+2…y+5 и y−6…y−3,
    // строка y на x+2…x+5 и x−6…x−3.
    let reticleRow = -1;
    const g8 = toPixel(P.G8);
    for (let y = 8; y < VIEW_COOP - 8 && reticleRow < 0; y++) {
      if (calmHud[(y + 2) * W + CENTER] === g8 && calmHud[(y + 5) * W + CENTER] === g8 && calmHud[(y - 3) * W + CENTER] === g8 && calmHud[(y - 6) * W + CENTER] === g8 && calmHud[y * W + CENTER + 5] === g8 && calmHud[y * W + CENTER - 6] === g8) reticleRow = y;
    }
    console.log(`     СПРАВОЧНО, вне итога (SUMWOLF-229, ui): прицел в коопе — строка ${reticleRow} (канон §4.1 — ${HORIZON_COOP}): drawReticle читает VIEW_3D, не высоту вида по составу`);
  }
}

// ============================================================================
// NET. SUMWOLF-160 (волна 5): сетевой Рейд в сборке main.ts — ЛВС/VPS-режим.
// Два «браузера» — два экземпляра бандла src/main.ts (пробы: Sim, net-классы,
// HUD-оверлей, рендер — по номеру создания), настоящий relay (бандл build:relay),
// заглушка браузерного WebSocket (tests/net/ws-client-shim.mjs), мини-DOM
// (tests/lib/mini-dom.mjs). Время ОДНО — часы мини-DOM: их шагает смоук (кадр
// rAF = 16,67 мс), их же читает net-слой (wallClock) и relay (config.now), поэтому
// расписание тиков концентратора детерминировано кадрами. Вторая сторона комнаты
// в каждой сцене — напрямую (WsRoomHost/Guest + Sim + драйвер, как ws-room-smoke):
// так проверяется проводка main.ts, а не комната.
//   N1 — main.ts ХОСТ: комната из сетевого лобби → гость входит → «Начать Рейд» → драйвер
//        тикает по hub.poll в кадре, хеш чекпоинта гостя совпал (драйвер подписан
//        раньше комнаты), Esc → pause всем, «Продолжить» → resume; pauseReq гостя →
//        пауза хоста + debounce (чаще раза в 5 с — отброс, часы хоста — синтетика
//        мини-DOM), молчание гостя → 'disconnected' → seatsLost и крест в ряду →
//        возврат; pagehide → ссылка хоста закрыта, relay hostless → гость 4004.
//        Ожидания доставки — по состояниям, не по числу кадров (SUMWOLF-259).
//   N2 — main.ts ГОСТЬ: код «abc-def» из поля → pick дошёл хосту → start хоста
//        собирает Sim, кадр — глаза своего оперативника; W ведёт место 1; гибель
//        своего → кадр Ведущего, desync → пересборка по журналу; Esc гостя →
//        pauseReq хосту, Sim гостя тикает; pause хоста → «Продолжить» заблокирована
//        до resume; `seat` 2 → seatsLost; pagehide → leave.
//   N3 — враждебный start (неизвестный класс / Рейд): Sim не собран, leave, плашка.
//   N4 — relay-url: дефолт поля по странице и сборке.
// ============================================================================
console.log('\n== NET. SUMWOLF-160: сетевой Рейд в сборке — хост и гость main.ts через настоящий relay ==');
{
  const { installWebSocketShim, SMOKE_ORIGIN } = await import('../net/ws-client-shim.mjs');
  const { bundleRelay } = await import('../net/relay-lib.mjs');
  const { installDom, FakeEvent } = await import('../lib/mini-dom.mjs');
  installWebSocketShim(); // до загрузки main: WsLink читает globalThis.WebSocket при вызове
  const netRoot = resolve(ROOT, 'tmp', 'wiring-smoke', 'net');
  const probeDir = resolve(netRoot, 'probe');
  mkdirSync(probeDir, { recursive: true });
  /** Пробы: экземпляры main.ts по порядку создания (seq) — обе стороны двух сцен. */
  const probe = { seq: 0, raids: [], hubs: [], drivers: [], hosts: [], guests: [], links: [], huds: [], renderers: [], lastFrame: null };
  globalThis.__smoke = probe;
  writeFileSync(
    resolve(probeDir, 'sim-probe.ts'),
    `export * from '${ROOT}/src/sim/sim';
import { Sim as BaseSim } from '${ROOT}/src/sim/sim';
import { damagePlayer } from '${ROOT}/src/sim/combat';
const log = globalThis.__smoke;
export class Sim extends BaseSim {
  constructor(...args) {
    super(...args);
    log.raids.push({ seq: log.seq++, sim: this, args, seed: args[0], classId: args[2], squad: args[3] });
  }
}
/** Смертельный урон месту — как удар врага в упор (центр цели + 1). */
log.hitSeat = (sim, seat, damage) => {
  const p = sim.s.players[seat];
  return damagePlayer(sim.s, p, damage, false, p.x + 1, p.y, false);
};
`,
  );
  writeFileSync(
    resolve(probeDir, 'net-probe.ts'),
    `export * from '${ROOT}/src/net/index';
import { HostHub as BHub, LockstepDriver as BDriver, WsLink as BLink, WsRoomGuest as BGuest, WsRoomHost as BHost } from '${ROOT}/src/net/index';
const log = globalThis.__smoke;
const tag = (o, list) => { log[list].push({ seq: log.seq++, inst: o }); };
export class HostHub extends BHub { constructor(o) { super(o); tag(this, 'hubs'); } }
export class LockstepDriver extends BDriver { constructor(o) { super(o); tag(this, 'drivers'); } }
export class WsLink extends BLink { constructor(o, e) { super(o, e); tag(this, 'links'); } }
export class WsRoomGuest extends BGuest { constructor(o) { super(o); tag(this, 'guests'); } }
export class WsRoomHost extends BHost { constructor(o) { super(o); tag(this, 'hosts'); } }
`,
  );
  writeFileSync(
    resolve(probeDir, 'hud-probe.ts'),
    `export * from '${ROOT}/src/ui/hud/overlay';
import { createHudOverlay as base } from '${ROOT}/src/ui/hud/overlay';
const log = globalThis.__smoke;
export function createHudOverlay(ft, seatsLost) {
  const overlay = base(ft, seatsLost);
  const entry = { seq: log.seq++, overlay, pool: seatsLost ?? (() => []), net: [] };
  // Журнал производителей плашек сети (§4.12.2): что и когда позвала точка сборки.
  for (const name of ['netLink', 'netReplay', 'netDesyncFixed', 'pauseRequested', 'pauseRequestDenied']) {
    const fn = overlay[name].bind(overlay);
    overlay[name] = (...args) => {
      entry.net.push(name + (args.length ? ':' + args.join(',') : ''));
      return fn(...args);
    };
  }
  log.huds.push(entry);
  return overlay;
}
`,
  );
  writeFileSync(
    resolve(probeDir, 'renderer-probe.ts'),
    `export * from '${ROOT}/src/render/canvas-renderer';
import { CanvasRenderer as Base } from '${ROOT}/src/render/canvas-renderer';
const log = globalThis.__smoke;
export class CanvasRenderer extends Base {
  constructor(canvas, options) { super(canvas, options); log.renderers.push({ seq: log.seq++, inst: this }); }
  draw(snap) { log.lastFrame = snap; super.draw(snap); }
}
`,
  );
  const alias = [
    { find: /^\.\/sim\/sim$/, replacement: resolve(probeDir, 'sim-probe.ts') },
    { find: /^\.\/net$/, replacement: resolve(probeDir, 'net-probe.ts') },
    { find: /^\.\/ui\/hud\/overlay$/, replacement: resolve(probeDir, 'hud-probe.ts') },
    { find: /^\.\/render\/canvas-renderer$/, replacement: resolve(probeDir, 'renderer-probe.ts') },
  ];
  /** Хост и гость — независимые экземпляры main.ts (каждый — свой бандл); net — второй стороне комнаты.
   *  aliasList — своя подмена модулей: пробы по умолчанию, для NW — проба чанка sim. */
  const buildNet = (name, entries, aliasList = alias) =>
    build({
      configFile: false,
      root: ROOT,
      logLevel: 'warn',
      resolve: { alias: aliasList },
      build: { outDir: resolve(netRoot, name), emptyOutDir: true, minify: false, lib: { entry: entries, formats: ['es'], fileName: (_f, n) => `${n}.mjs` } },
    });
  await buildNet('main-a', { main: 'src/main.ts' });
  await buildNet('main-b', { main: 'src/main.ts' });
  await buildNet('net', { net: 'src/net/index.ts', raidmap: 'src/sim/data/raid-map.ts' });
  const urlNet = (bundle, name, instance = '') => `${pathToFileURL(resolve(netRoot, bundle, `${name}.mjs`)).href}${instance}`;
  const { HostHub, LockstepDriver, WsLink, WsRoomGuest, WsRoomHost, wallClock, defaultRelayUrl, isRelayUrl, RELAY_FALLBACK_URL } = await import(urlNet('net', 'net'));
  const { createRaidMap } = await import(urlNet('net', 'raidmap'));
  const sha = (snap) => createHash('sha256').update(JSON.stringify(snap)).digest('hex');

  // relay: как build:relay, порт эфемерный, время — часы мини-DOM (глобальные performance)
  const relayMod = await bundleRelay();
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const relayConfig = relayMod.loadConfig({}, {
    port: 0, host: '127.0.0.1', origins: [SMOKE_ORIGIN], logger: quiet, now: () => globalThis.performance.now(),
    limits: { ...relayMod.DEFAULT_LIMITS, statsEveryMs: 10 ** 9 },
  });
  const relay = relayMod.createRelayServer(relayConfig);
  await relay.listening;
  const eventTurn = () => new Promise((r) => setTimeout(r, 0)); // доставка WS между кадрами

  let instances = 0;
  /** «Браузер» с мини-DOM (новые глобалы и часы) и доступ к тому, что видит игрок. */
  const browser = async (href, bundle) => {
    const dom = installDom({ href });
    const all = (pred) => dom.created.filter(pred);
    const visible = () => all((el) => el.classList.contains('sw-screen')).filter((el) => !el.hidden);
    const b = {
      dom,
      // корень оверлея ищется на каждый вопрос: при создании «браузера» main() ещё не выполнялся
      state: () => (all((el) => el.classList.contains('sumwolf-ui'))[0]?.hidden ? 'game' : visible().map((el) => el.className.replace(' sw-enter', '')).join(' | ')),
      text: () => visible().map((el) => el.textContent).join(' '),
      button: (label) => visible().flatMap((s) => all((el) => el.tagName === 'BUTTON' && el.textContent.trim() === label && s.contains(el)))[0],
      input: (label) => all((el) => el.tagName === 'INPUT' && el.getAttribute('aria-label') === label)[0],
      frame: () => new Uint32Array(dom.canvas.lastImage.data.buffer, dom.canvas.lastImage.data.byteOffset, W * H),
    };
    await import(urlNet(bundle, 'main', `?instance=${++instances}`)); // main() исполняется при импорте
    return b;
  };
  const keyEvent = (type, code) =>
    new FakeEvent(type, { bubbles: true, cancelable: true, code, key: code === 'Escape' ? 'Escape' : code.startsWith('Key') ? code.slice(3).toLowerCase() : code, repeat: false });
  const press = (b, code) => {
    b.dom.document.body.dispatchEvent(keyEvent('keydown', code));
    b.dom.document.body.dispatchEvent(keyEvent('keyup', code));
  };
  /** Кадр «браузера» (+ poll второй стороны) и оборот событий: доставка кадров WS между кадрами. */
  const turn = async (b, ...polls) => {
    b.dom.step(1);
    for (const p of polls) p();
    await eventTurn();
  };
  const run = async (b, frames, ...polls) => {
    for (let i = 0; i < frames; i++) await turn(b, ...polls);
  };
  const until = async (b, pred, max, ...polls) => {
    let n = 0;
    while (!pred() && n < max) {
      await turn(b, ...polls);
      n++;
    }
    return pred();
  };
  /** Крест связи (icon:cross-off, amber) в ячейке места ряда — как R7: число текселов глифа. */
  const crossInk = (() => {
    const glyph = frameText.icons.get('icon:cross-off');
    let ink = 0;
    for (const row of glyph.rows) for (let gx = 0; gx < glyph.width; gx++) if ((row >>> gx) & 1) ink++;
    return ink;
  })();
  const crossCount = (buf, seat) => {
    let n = 0;
    const x0 = 64 * seat + 2;
    for (let y = ROW220_Y + 18; y <= ROW220_Y + 25; y++) for (let x = x0; x <= x0 + 7; x++) if (buf[y * W + x] === toPixel(P.AMBER)) n++;
    return n;
  };
  /** Вторая сторона напрямую: комната + Sim + драйвер (как tests/net/ws-room-smoke).
   *  difficulty — пресет Сложности Хоста (SUMWOLF-300 Ф2, v4): Sim второй
   *  стороны строится с тем же, что уйдёт в `start`, иначе хеши разошлись бы. */
  const rawHost = (seats, squad, difficulty = 'depth') => {
    const h = { pauseReqs: [], leaves: [], joins: [] };
    h.hub = new HostHub({ seats, clock: wallClock });
    h.sim = new Sim(20261126, createRaidMap(), squad[0], squad.slice(1), difficulty);
    h.driver = new LockstepDriver({ transport: h.hub, sim: h.sim, seats: [0] });
    h.link = new WsLink({ url: relay.url, clock: wallClock });
    // clock — debounce pauseReq (security-аудит 160, MEDIUM-6); isKnownClass — как в main.ts, pick здесь не шлётся.
    h.room = new WsRoomHost({ link: h.link, hub: h.hub, clock: wallClock, seats, hostHash: () => h.sim.stateHash() });
    h.hub.onSeatState((seat, state) => h.room.broadcastSeatState(seat, state)); // проводка хоста main.ts
    h.room.onPauseRequest((seat) => h.pauseReqs.push(seat));
    h.room.onGuestLeave((seat) => h.leaves.push(seat));
    h.room.onGuestJoin((seat) => h.joins.push(seat));
    h.room.open();
    return h;
  };
  const rawGuest = (code, classId) => {
    const g = { token: null, control: [], states: [], sim: null, driver: null, start: null };
    // Сложность — из `start` (v4 StartMsg.difficulty), как у гостя main.ts:
    // сборка второго экземпляра по одному и тому же пресету Хоста.
    const build = (start) => new Sim(start.seed, createRaidMap(), start.squad[0], start.squad.slice(1), start.difficulty);
    g.link = new WsLink({ url: relay.url, clock: wallClock });
    g.room = new WsRoomGuest({ link: g.link, clock: wallClock, roomCode: code, stateHash: () => g.sim?.stateHash() ?? '' });
    g.room.onToken((t) => (g.token = t));
    g.room.onControl((m) => {
      g.control.push(m);
      if (m.t === 'welcome') g.room.pick(classId); // класс — с назначением места
    });
    g.room.onNetState((s, d) => g.states.push([s, d]));
    g.room.onStart((start, delay) => {
      g.start = start;
      g.sim = build(start);
      g.driver = new LockstepDriver({ transport: g.room, sim: g.sim, seats: [g.room.seat], inputDelayTicks: delay });
      g.driver.start();
    });
    g.room.onRebuild((start) => {
      g.sim = build(start);
      g.driver.reset(g.sim);
    });
    g.poll = () => g.room.poll();
    /** Молчание места: кадры принимаются и применяются, но ввод хосту не уходит (свойство экземпляра поверх метода). */
    g.silence = () => {
      g.room.sendCommands = () => {};
    };
    g.unsilence = () => {
      delete g.room.sendCommands;
    };
    g.room.join();
    return g;
  };
  /** Догнать вторую сторону: пакет последнего кадра доставляется оборотом событий — применить, затем сравнивать. */
  const settle = async (...polls) => {
    await eventTurn();
    for (const p of polls) p();
    await eventTurn();
    for (const p of polls) p();
  };
  /**
   * Хвост доставки до условия (SUMWOLF-259): настоящий оборот WS не привязан к
   * числу кадров, поэтому догоняем оборотами событий БЕЗ кадров «браузера»
   * (хост ничего не выпускает — догоняющему не за чем гнаться), пока предикат
   * не выполнен. Возвращает предикат: false — бюджет исчерпан, дальше FAIL.
   */
  const settleUntil = async (pred, tries, ...polls) => {
    for (let i = 0; i < tries; i++) {
      await settle(...polls);
      if (pred()) break;
    }
    return pred();
  };
  /**
   * Брошенный локальный Рейд (путь игрока «поиграл — вышел — пошёл по сети»): меню → «Одиночная
   * игра» → выбор Рейда (ADR-0009 п. Е.1, SUMWOLF-272) → выбор класса §4.5 (SUMWOLF-257 —
   * без лобби Отряда) → «Вход в пузырь» → Esc → «В главное меню». Внутри main.ts Рейд
   * остаётся (Sim не выбрасывается — ADR-0006 п. 3); сетевой старт обязан его сменить,
   * а не молча отказать.
   * Старт асинхронный (ADR-0009 п. В.3, SUMWOLF-272): Sim собирается после await ленивой
   * фабрики карты — до оборота события UI на брифинге; второй клик в ожидании guard'ом
   * отброшен, Sim ровно один (проба повторного клика — приёмка Ф1).
   */
  const abandonedLocalRaid = async (b, label) => {
    b.button('Одиночная игра').click();
    equal(`${label} «Одиночная игра» → выбор Рейда (ADR-0009 п. Е)`, b.state(), 'sw-screen sw-raids');
    b.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter')); // Рейд подтверждён
    b.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal(`${label} локальный путь цел: выбор Рейда → выбор класса`, b.state(), 'sw-screen sw-class');
    b.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    b.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal(`${label} …выбор класса → «Сложность» (SUMWOLF-301, РВ-3)`, b.state(), 'sw-screen sw-difficulty');
    // Ленивый чанк (ADR-0009 п. Е.7–Е.11): оболочка показана, строки пресетов
    // собирает динамический импорт — ждём сборку оборотами событий, Enter по
    // строке становится возможен (прогрев idle не привязан к кадрам).
    await until(b, () => b.dom.created.filter((el) => el.classList.contains('sw-diff-row')).length === 4, 50);
    b.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    b.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal(`${label} …«Сложность» → брифинг`, b.state(), 'sw-screen sw-briefing');
    const raidsBeforeStart = probe.raids.length;
    b.button('Вход в пузырь').click();
    b.button('Вход в пузырь').click();
    await run(b, 2); // асинхронная точка старта: сборка Sim разрешается за оборот события
    equal(`${label} …«Вход в пузырь» → game, Sim ровно один (второй клик отброшен)`, `${b.state()}/${probe.raids.length - raidsBeforeStart}`, 'game/1');
    await run(b, 3);
    press(b, 'Escape');
    b.button('В главное меню').click();
    equal(`${label} …Esc → «В главное меню» → меню (Рейд внутри остался)`, `${b.state()}/${probe.raids.length}`, 'sw-screen sw-menu/' + probe.raids.length);
  };
  /** Комната умерла: время + hostlessMs и оборот relay — лимит комнат на IP не исчерпать. */
  const evict = async (b) => {
    b.dom.clock.now += relayConfig.limits.hostlessMs + 1;
    relay.tick(b.dom.clock.now);
    await eventTurn();
  };

  // ---------------------------------------------------------------- N1: main.ts — хост
  const A = await browser('http://localhost:5173/', 'main-a');
  await abandonedLocalRaid(A, 'N1');
  // Экран «Сложность» (SUMWOLF-301, РВ-3): Esc-цепочка, выбор клавиатурой,
  // локальный Sim собирается с выбранным пресетом (args[4]). Мини-DOM без
  // localStorage — экраны открылись на дефолте «Глубина» (readStorage).
  {
    A.button('Одиночная игра').click();
    equal('S1 «Одиночная игра» → выбор Рейда', A.state(), 'sw-screen sw-raids');
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal('S2 экран «Сложность»: четыре строки-пресета', A.state(), 'sw-screen sw-difficulty');
    const diffRows = () => A.dom.created.filter((el) => el.classList.contains('sw-diff-row'));
    const selectedRow = () => diffRows().find((el) => el.getAttribute('aria-selected') === 'true');
    equal('S3 дефолт «Глубина» выбрана (без хранилища — readStorage → depth)', selectedRow()?.getAttribute('aria-label')?.startsWith('Глубина.'), true);
    isTrue('S4 панель показывает превью-лицо и данные пресета словами', A.text().includes('Сложность Рейда') && A.text().includes('Таймер 12:00') && A.text().includes('Урон врагов обычный'), A.text().slice(0, 200));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Escape'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Escape'));
    equal('S5 Esc из «Сложности» → выбор класса (РВ-3)', A.state(), 'sw-screen sw-class');
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal('S6 класс подтверждён → «Сложность»', A.state(), 'sw-screen sw-difficulty');
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'ArrowDown')); // → «Глубокая Пелена»
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'ArrowDown'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    equal('S7 выбор «Глубокой Пелены» подтверждён → брифинг', A.state(), 'sw-screen sw-briefing');
    isTrue('S7b брифинг показывает Таймер пресета — 11:00 (СЛ-3, DIFFICULTY.raidSeconds)', A.text().includes('11:00'), A.text().slice(0, 200));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Escape'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Escape'));
    equal('S8 Esc из брифинга → «Сложность» (обновлённая Esc-цепочка)', A.state(), 'sw-screen sw-difficulty');
    equal('S9 выбор пережил Esc: «Глубокая Пелена» осталась', selectedRow()?.getAttribute('aria-label')?.startsWith('Глубокая Пелена.'), true);
    A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', 'Enter'));
    A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', 'Enter'));
    A.button('Вход в пузырь').click();
    await run(A, 2); // асинхронная точка старта: сборка Sim разрешается за оборот события
    equal('S10 локальный Sim собран с выбранным пресетом (args[4])', probe.raids.at(-1)?.args?.[4], 'deep');
    await run(A, 2);
    press(A, 'Escape');
    A.button('В главное меню').click();
    equal('S11 бросили Рейд «Глубокой Пелены» → меню', A.state(), 'sw-screen sw-menu');
  }
  // ── SN: навигация меню, рейлов и паузы ↑/↓ и W/S (SUMWOLF-134, §4.4/§4.10) ─
  // Стрелки и буквы ходят по пунктам без мыши; Enter/Space — нативная активация
  // кнопки (в мини-DOM активация — click, как в N1/S-серии), Esc — назад
  // (уровень screens.ts). Мини-DOM без fullscreen API: «Во весь экран» —
  // «призрак» §4.7 (disabled), стрелки его пропускают. W/S — по code
  // (KeyW/KeyS): физические клавиши Рейда, раскладка не важна. Блок уводит
  // машину в меню — дальше N1 ждёт меню; его Рейд войдёт в localRaids ниже.
  {
    const focused = () => A.dom.document.activeElement?.textContent?.trim() ?? null;
    const tap = (code) => {
      A.dom.document.activeElement.dispatchEvent(keyEvent('keydown', code));
      A.dom.document.activeElement.dispatchEvent(keyEvent('keyup', code));
    };
    const raidSelected = () => A.dom.created.filter((el) => el.classList.contains('sw-raid-row')).findIndex((el) => el.getAttribute('aria-selected') === 'true');
    const cardSelected = () => A.dom.created.filter((el) => el.classList.contains('sw-card')).findIndex((el) => el.getAttribute('aria-selected') === 'true');
    equal('SN1 меню: фокус при входе — «Одиночная игра»', focused(), 'Одиночная игра');
    tap('ArrowDown');
    equal('SN2 ↓ → «Сетевой Рейд»', focused(), 'Сетевой Рейд');
    tap('KeyS');
    equal('SN3 S → «Об игре»', focused(), 'Об игре');
    tap('KeyW');
    equal('SN4 W → «Сетевой Рейд»', focused(), 'Сетевой Рейд');
    tap('ArrowUp');
    tap('ArrowUp');
    equal('SN5 ↑↑: край списка сверху — «Одиночная игра»', focused(), 'Одиночная игра');
    for (let i = 0; i < 4; i++) tap('ArrowDown');
    equal('SN6 ↓ до конца: «призрак» «Во весь экран» пропущен — «Звук: вкл»', focused(), 'Звук: вкл');
    tap('ArrowDown');
    equal('SN7 край списка снизу: пункт не меняется', focused(), 'Звук: вкл');
    // Рейлы (roving tabindex §4.11): W/S выбирают строку так же, как ↑/↓.
    A.button('Одиночная игра').click();
    equal('SN8 «Одиночная игра» → выбор Рейда', A.state(), 'sw-screen sw-raids');
    tap('KeyS');
    equal('SN9 рейл Рейдов: S выбрал вторую строку', raidSelected(), 1);
    tap('KeyW');
    equal('SN10 рейл Рейдов: W вернул первую', raidSelected(), 0);
    tap('Enter'); // подтверждение Рейда
    equal('SN11 выбор Рейда → выбор класса', A.state(), 'sw-screen sw-class');
    tap('KeyS');
    equal('SN12 рейл класса: S выбрал вторую карточку', cardSelected(), 1);
    tap('Enter'); // подтверждение класса
    equal('SN13 класс подтверждён → «Сложность»', A.state(), 'sw-screen sw-difficulty');
    await until(A, () => A.dom.created.filter((el) => el.classList.contains('sw-diff-row')).length === 4, 50);
    tap('Enter'); // подтверждение пресета
    equal('SN14 пресет подтверждён → брифинг', A.state(), 'sw-screen sw-briefing');
    A.button('Вход в пузырь').click();
    await run(A, 2); // асинхронная точка старта: сборка Sim разрешается за оборот события
    equal('SN15 «Вход в пузырь» → Рейд', A.state(), 'game');
    // Пауза (§4.10): те же стрелки и W/S по пунктам панели.
    press(A, 'Escape');
    equal('SN16 Esc → пауза', A.state(), 'sw-screen sw-pause');
    equal('SN17 фокус при входе — «Продолжить»', focused(), 'Продолжить');
    tap('ArrowDown');
    equal('SN18 ↓ → «Управление»', focused(), 'Управление');
    tap('KeyS');
    equal('SN19 S → «Звук: вкл»', focused(), 'Звук: вкл');
    tap('ArrowDown');
    equal('SN20 ↓: «призрак» пропущен — «В главное меню»', focused(), 'В главное меню');
    tap('KeyW');
    tap('KeyW');
    tap('KeyW');
    equal('SN21 W×3 мимо «призрака» — «Продолжить»', focused(), 'Продолжить');
    tap('ArrowDown');
    equal('SN22 ↓ от первого пункта — «Управление»', focused(), 'Управление');
    press(A, 'Escape'); // Esc в паузе — «Продолжить»
    equal('SN23 Esc из паузы → Рейд продолжается', A.state(), 'game');
    press(A, 'Escape');
    A.button('В главное меню').click();
    equal('SN24 выход из Рейда в меню (машина готова к сетевому пути)', A.state(), 'sw-screen sw-menu');
  }
  const localRaids = probe.raids.length; // брошенные локальные Рейды A (оба в памяти, ADR-0006 п. 3)
  // Чанк лобби — по входу (SUMWOLF-331, ADR-0009 п. Е.14): за весь сингл-путь
  // (меню → … → Рейд → меню) экран лобби ни разу не собран. Здесь это не
  // свидетельство прогрева: «Сложность» строится и показом (onShow, S-серия),
  // поэтому «прогрев работает, а лобби вне него» доказывает integration N0a1
  // (меню без навигации).
  isTrue('N1 до «Сетевого Рейда» чанк лобби не собран (в DOM нет корня sw-netlobby-view)', A.dom.created.every((el) => !el.classList.contains('sw-netlobby-view')), `корней лобби ${A.dom.created.filter((el) => el.classList.contains('sw-netlobby-view')).length}`);
  A.button('Сетевой Рейд').click();
  equal('N1 «Сетевой Рейд» → сетевое лобби', A.state(), 'sw-screen sw-netlobby');
  // Оболочка показана сразу; содержимое собирает динамический импорт первого
  // показа — ждём оборотами событий, затем читаем поле.
  isTrue('N1 первый показ собрал экран лобби в оболочке (корень sw-netlobby-view один)', await until(A, () => A.dom.created.filter((el) => el.classList.contains('sw-netlobby-view')).length === 1, 50) && A.input('Адрес релея') !== undefined);
  equal('N1 дефолт «Адрес релея» — relay-url по странице http://localhost:5173/ (ЛВС: hostname + :8099/relay)', A.input('Адрес релея').value, 'ws://localhost:8099/relay');
  A.input('Адрес релея').value = relay.url; // поле редактируемое; здесь — релей смоука
  // Селектор Сложности Хоста (SUMWOLF-300 Ф4, v4 StartMsg.difficulty): по
  // образцу селектора Рейда 272 — сегменты aria-pressed, дефолт «Глубина»
  // (DIFFICULTY_DEFAULT; localStorage сетевой выбор не читает), порядок — sync
  // DIFFICULTY_ORDER. Хост выбирает «Затмение» — пресет уйдёт в `start`.
  const diffButtons = () => A.dom.created.filter((el) => el.classList.contains('sw-net-diff'));
  equal('N1 селектор Сложности Хоста: четыре пресета по DIFFICULTY_ORDER, дефолт «Глубина»', `${diffButtons().length}/${diffButtons().find((el) => el.getAttribute('aria-pressed') === 'true')?.textContent}`, '4/Глубина');
  diffButtons().find((el) => el.textContent === 'Затмение')?.click();
  equal('N1 выбор «Затмение»: aria-pressed переехал, выбор живёт до старта', diffButtons().find((el) => el.getAttribute('aria-pressed') === 'true')?.textContent, 'Затмение');
  A.button('Создать комнату').click();
  await until(A, () => probe.hosts.length > 0 && probe.hosts[0].inst.room !== null, 200);
  const hostRoom = probe.hosts[0].inst;
  const hostHub = probe.hubs[0].inst;
  const hostDriver = probe.drivers[0].inst;
  const code = hostRoom.room.code;
  isTrue('N1 после create Сложность заблокирована «как класс» и Рейд (§4.13.2), выбор сохранён', diffButtons().every((el) => el.disabled === true) && diffButtons().find((el) => el.textContent === 'Затмение')?.getAttribute('aria-pressed') === 'true');
  equal('N1 «Создать комнату»: комната на 2 места, концентратор и драйвер места 0 созданы', `${hostHub.seats}/${probe.hubs.length}/${probe.drivers.length}/${probe.hosts.length}`, '2/1/1/1');
  isTrue('N1 драйвер места 0 подписан на концентратор РАНЬШЕ комнаты (порядок создания) — хеш чекпоинта пишется после тика хоста', probe.drivers[0].seq < probe.hosts[0].seq, `driver #${probe.drivers[0].seq}, room #${probe.hosts[0].seq}`);
  // Код в углублении с экранной группировкой «ABC-DEF» (DESIGN §4.13.1): H2 —
  // «Комната», тег режима «Хост»; код виден хосту всё ожидание (SUMWOLF-246).
  isTrue('N1 код комнаты показан в углублении лобби («ABC-DEF») с кнопкой «Копировать код»', A.text().includes(`${code.slice(0, 3)}-${code.slice(3)}`) && A.text().includes('Копировать код'), A.text().slice(0, 160));
  equal('N1 «Начать Рейд» заблокирован, пока место 1 свободно', A.button('Начать Рейд').disabled, true);
  const g1 = rawGuest(code, 'scout');
  await until(A, () => g1.room.seat !== null && hostRoom.classOf(1) === 'scout', 200, g1.poll);
  equal('N1 гость вошёл: место 1, pick дошёл хосту (classOf)', `${g1.room.seat}/${hostRoom.classOf(1)}`, '1/scout');
  isTrue('N1 лобби хоста показывает место 1 занятым Разведчиком, «Начать Рейд» разблокирован', A.text().includes('Разведчик') && A.button('Начать Рейд').disabled === false, A.text().slice(0, 160));
  equal('N1 до сетевого старта нового Sim нет (только брошенный локальный)', probe.raids.length - localRaids, 0);
  A.button('Начать Рейд').click();
  await until(A, () => g1.driver !== null, 200, g1.poll);
  equal('N1 «Начать Рейд» хоста: машина в game, Sim собран по составу комнаты (класс места 0 + pick гостя), start ушёл гостю с Рейдом реестра и Сложностью Хоста («Затмение» с селектора)', `${A.state()}/${probe.raids.length}/${probe.raids.at(-1)?.classId}/${probe.raids.at(-1)?.squad?.join('+')}/${g1.start?.squad.join('+')}/${g1.start?.raidId}/${g1.start?.seed}/${g1.start?.difficulty}`, 'game/' + (localRaids + 1) + '/warrior/scout/warrior+scout/sumwolf-raid-1/20261126/eclipse');
  // Сеть (SUMWOLF-300 Ф4): протокол v4 несёт StartMsg.difficulty — сетевой Sim
  // собирается с пресетом Хоста (селектор лобби выше) у ОБЕИХ сторон; выбор ui
  // «Одиночной игры» хоста ('deep' с S7) значение не читает, у сетевого
  // селектора свой дефолт и свой выбор.
  equal('N1b сетевой Sim — 5 аргументов: пресет Хоста собран у гостя (гость — Sim, построенный последним)', `${probe.raids.at(-1)?.args?.length}/${probe.raids.at(-1)?.args?.[4]}`, '5/eclipse');
  // Пресет в САМОМ симе (Snapshot.difficulty, [К] СЛ): обе стороны играют
  // «Затмение» — хеш чекпоинта ниже сходится только при равных пресетах.
  // probe.raids пишет только Sims main.ts (raw-сторона — простой Sim): хост —
  // at(-1) здесь, пресет гостя — с его Sim напрямую.
  equal('N1b пресет в симе: хост и гость собрали «Затмение» (Snapshot.difficulty)', `${probe.raids.at(-1).sim.getSnapshot().difficulty}/${g1.sim.getSnapshot().difficulty}`, 'eclipse/eclipse');
  await until(A, () => hostHub.emittedTick >= 125, 2000, g1.poll); // по тикам, не по кадрам: под нагрузкой хост чаще ждёт дедлайна
  await settleUntil(() => g1.driver.appliedTick === hostDriver.appliedTick, 25, g1.poll);
  const hostSha = sha(probe.raids.at(-1).sim.getSnapshot());
  equal('N1 125+ тиков: хост применил тики драйвером по hub.poll в кадре, гость — столько же', `${hostHub.emittedTick}/${hostDriver.appliedTick}/${g1.driver.appliedTick}`, `${hostHub.emittedTick}/${hostHub.emittedTick}/${hostHub.emittedTick}`);
  equal('N1 …sha256 снапшотов хоста и гостя равны', sha(g1.sim.getSnapshot()) === hostSha, 'true');
  equal('N1 …чекпоинт 120: хост записал СВОЙ хеш после тика (драйвер раньше комнаты), хеш гостя совпал, расхождений нет', `${hostRoom.checkpoints.size}/${hostRoom.stats.hashMatched}/${hostRoom.stats.hashMismatched}`, '1/1/0');
  isTrue('N1 кадр рисуется (putImageData), рендер под Отряд из двух — вид 132, снимок кадра — Ведущий 0 (хост)', A.dom.canvas.puts > 0 && probe.renderers[0].inst.viewHeight === VIEW_COOP && probe.lastFrame?.leadPlayerId === 0, `puts ${A.dom.canvas.puts}, вид ${probe.renderers[0].inst.viewHeight}, lead ${probe.lastFrame?.leadPlayerId}`);
  // Пауза хоста: Esc → 'pause' → кадр: hub.pause + pause всем; «Продолжить» → resume.
  press(A, 'Escape');
  equal('N1 Esc хоста → пауза', A.state(), 'sw-screen sw-pause');
  await turn(A, g1.poll); // кадр паузы: вентиль закрыт, hub.pause + pause всем
  const emittedBefore = hostHub.emittedTick;
  await until(A, () => g1.control.some((m) => m.t === 'pause'), 100, g1.poll); // доставка — настоящий оборот WS, не один кадр (SUMWOLF-259)
  await run(A, 30, g1.poll);
  equal('N1 …hub.pause стоит, 30 кадров без пакетов, гость получил pause', `${hostHub.paused}/${hostHub.emittedTick === emittedBefore}/${g1.control.filter((m) => m.t === 'pause').length}`, 'true/true/1');
  A.button('Продолжить').click();
  await run(A, 30, g1.poll);
  await settleUntil(() => g1.control.some((m) => m.t === 'resume') && g1.driver.appliedTick === hostDriver.appliedTick, 25, g1.poll);
  isTrue('N1 «Продолжить» хоста → resume всем: каденция пошла, гость получил resume и догнал', !hostHub.paused && hostHub.emittedTick > emittedBefore && g1.control.some((m) => m.t === 'resume') && g1.driver.appliedTick === hostDriver.appliedTick, `emitted ${hostHub.emittedTick}, guest ${g1.driver.appliedTick}`);
  equal('N1 …возврат в game', A.state(), 'game');
  // Просьба гостя о паузе (pauseReq): у хоста main.ts — экран паузы со строкой и плашка HUD «Игрок 2 просит паузу» (§4.12.2).
  // Доставка — настоящий оборот WS (гость → релей → хост), число оборотов не часть
  // контракта: ждём СОСТОЯНИЕ хоста, а не один кадр — фиксированный кадр и был
  // источником флейка (SUMWOLF-259: комната разбирает кадр в onFrame, вне poll()).
  g1.room.requestPause();
  await until(A, () => A.state() === 'sw-screen sw-pause' && A.text().includes('Игрок 2 просит паузу'), 100, g1.poll);
  equal('N1 pauseReq гостя → хост на паузе (решает хост, ADR-0007 п. 8), строка «Игрок 2 просит паузу»', `${A.state()}/${A.text().includes('Игрок 2 просит паузу')}`, 'sw-screen sw-pause/true');
  equal('NET pauseReq гостя → на HUD хоста pauseRequested(1) — производитель плашки «Игрок N просит паузу»', probe.huds.some((h) => h.net.includes('pauseRequested:1')) ? 'есть' : 'нет', 'есть');
  // Debounce pauseReq (security-аудит 160, MEDIUM-6): чаще раза в 5 с на место —
  // отброс в комнате, до экрана хоста не доходит. Часы хоста — инъекция
  // (wallClock ← performance.now мини-DOM), окно 5 с тикаем кадрами хоста —
  // синтетика, без реального ожидания.
  const dropsBefore = hostRoom.stats.pauseReqDropped;
  const raidHud = probe.huds.at(-1); // оверлей текущего Рейда хоста: плашки сети — ему (huds[0] — от брошенного локального)
  const plates = () => raidHud.net.filter((e) => e === 'pauseRequested:1').length;
  const platesBefore = plates();
  g1.room.requestPause(); // сразу после принятой — в окно debounce
  await until(A, () => hostRoom.stats.pauseReqDropped - dropsBefore === 1, 100, g1.poll);
  equal('N1 debounce pauseReq: просьба чаще раза в 5 с отброшена (MEDIUM-6), плашка не повторяется', `${hostRoom.stats.pauseReqDropped - dropsBefore}/${plates() - platesBefore}`, '1/0');
  A.button('Продолжить')?.click(); // хост продолжает — окно debounce тикает в game
  await until(A, () => A.state() === 'game' && !hostHub.paused, 100, g1.poll);
  await run(A, 310, g1.poll); // dt 1000/60 × 310 ≈ 5,2 с часов хоста — окно debounce истекло
  g1.room.requestPause(); // окно истекло — просьба доходит, хост снова паузит
  await until(A, () => plates() - platesBefore === 1, 100, g1.poll);
  equal('N1 debounce pauseReq: окно истекло — просьба доходит (плашка повторно), отброса нет', `${hostRoom.stats.pauseReqDropped - dropsBefore}/${plates() - platesBefore}`, '1/1');
  A.button('Продолжить')?.click();
  await until(A, () => A.state() === 'game' && !hostHub.paused && g1.control.some((m) => m.t === 'resume'), 100, g1.poll);
  equal('N1 …«Продолжить» хоста после просьбы → resume всем, game', `${A.state()}/${!hostHub.paused}/${g1.control.filter((m) => m.t === 'resume').length >= 1}`, 'game/true/true');
  // Потеря места: тишина дольше disconnectMs (5 с, часы хоста — синтетика) →
  // 'disconnected' → пул и крест; возврат ввода → снят. Ждём СОСТОЯНИЕ
  // концентратора и крест в кадре: последний ввод гостя доходит с запаздыванием
  // на оборот WS — фиксированные «330 кадров с запасом» флейкали (SUMWOLF-259).
  const noCross = crossCount(A.frame(), 1);
  g1.silence();
  await until(A, () => hostHub.seatState(1) === 'disconnected' && crossCount(A.frame(), 1) === crossInk, 340);
  equal('N1 тишина гостя дольше disconnectMs: хост решил «отключён», место 1 ушло в пул seatsLost → оверлей читает тот же пул', `${hostHub.seatState(1)}/${JSON.stringify(probe.huds[0].pool())}`, 'disconnected/[1]');
  isTrue('N1 …крест связи в ячейке места 1 ряда Отряда (кадр main.ts, оверлей HUD)', crossCount(A.frame(), 1) === crossInk && noCross === 0, `${crossCount(A.frame(), 1)} px amber, глиф ${crossInk}; до потери ${noCross}`);
  await settleUntil(() => g1.control.some((m) => m.t === 'seat' && m.seat === 1 && m.state === 'disconnected'), 25); // `seat` до гостя — тот же оборот WS
  isTrue('N1 …гостю ушли `seat` 1 lagging и disconnected (broadcastSeatState из hub.onSeatState)', g1.control.some((m) => m.t === 'seat' && m.seat === 1 && m.state === 'disconnected') && g1.control.some((m) => m.t === 'seat' && m.seat === 1 && m.state === 'lagging'));
  g1.unsilence();
  await until(A, () => hostHub.seatState(1) === 'active' && probe.huds[0].pool().length === 0 && crossCount(A.frame(), 1) === 0, 200, g1.poll);
  await settleUntil(() => g1.driver.appliedTick === hostDriver.appliedTick, 30, g1.poll);
  equal('N1 ввод гостя вернулся → место 1 снова активно, пул пуст, крест снят', `${hostHub.seatState(1)}/${JSON.stringify(probe.huds[0].pool())}/${crossCount(A.frame(), 1)}/${g1.driver.appliedTick === hostDriver.appliedTick}`, 'active/[]/0/true');
  // pagehide: ссылка хоста закрыта сразу; relay hostless 15 с → гость 4004.
  A.dom.window.dispatchEvent(new FakeEvent('pagehide'));
  await run(A, 5, g1.poll);
  equal('N1 pagehide хоста → сессия закрыта (ссылка closed); комната ждёт хоста (hostless-окно)', `${hostRoom.link.currentState}/${relay.stats().rooms}`, 'closed/1');
  await evict(A);
  await eventTurn(); // close-кадр relay гостю; poll не зовём — часы прыгнули на 15 с, ссылка сочла бы сокет мёртвым раньше 4004
  await eventTurn();
  equal('N1 …hostless 15 с: relay закрыл гостя 4004 → rejected/hostLost, комната удалена', `${g1.room.netState}/${g1.states.at(-1)?.[1]}/${relay.stats().rooms}`, 'rejected/hostLost/0');
  g1.room.dispose();

  // ---------------------------------------------------------------- NW: прогрев графа симуляции (ADR-0009 п. Е.15, SUMWOLF-332)
  // Приёмка Е.15: «в сингл-пути до лобби чанк sim не запрашивается; первый
  // показ netlobby запрашивает; повторные показы — нет». Прежде здесь не было
  // пробы: wiring-пробы запросы import() не трекают, и откат прогрева на boot
  // или повторный прогрев на каждый показ прошли бы зелёными. Свой «браузер»
  // W на своём бандле main-w с пробой чанка (sim-chunk-probe): ИСПОЛНЕНИЕ
  // модуля-пробы = загрузка чанка `./sim/sim` (в проде — сетевой запрос на
  // холодном кэше; повторный import() кэша модулей исполнения не даёт, поэтому
  // «повторные показы — нет» пинится числом загрузок: их ровно одна). Путь W —
  // сингл-навигация до брифинга (сборку Sim делает только старт Рейда, которого
  // здесь нет) и два показа лобби; проводка — флаг netLobbyWarmupDone + onIdle
  // (main.ts, scheduleSimWarmup).
  {
    writeFileSync(
      resolve(probeDir, 'sim-chunk-probe.ts'),
      `export * from '${ROOT}/src/sim/sim';
globalThis.__simChunkW = (globalThis.__simChunkW ?? 0) + 1;
`,
    );
    await buildNet('main-w', { main: 'src/main.ts' }, [{ find: /^\.\/sim\/sim$/, replacement: resolve(probeDir, 'sim-chunk-probe.ts') }]);
    const chunkLoads = () => globalThis.__simChunkW ?? 0;
    equal('NW0 сцена чистая: до «браузера» W счётчик чанка sim пуст', chunkLoads(), 0);
    const W = await browser('http://localhost:5173/', 'main-w');
    const tap = (code) => {
      W.dom.document.activeElement.dispatchEvent(keyEvent('keydown', code));
      W.dom.document.activeElement.dispatchEvent(keyEvent('keyup', code));
    };
    // Сингл-путь до лобби: меню → Рейд → класс → Сложность → брифинг («Вход в
    // пузырь» не жмём — сборку Sim делает только старт Рейда).
    W.button('Одиночная игра').click();
    await until(W, () => W.state() === 'sw-screen sw-raids', 50);
    tap('Enter'); // первая строка Рейдов (roving tabindex)
    await until(W, () => W.state() === 'sw-screen sw-class', 50);
    tap('Enter');
    await until(W, () => W.dom.created.filter((el) => el.classList.contains('sw-diff-row')).length === 4, 50);
    tap('Enter');
    equal('NW1 сцена: сингл-путь дошёл до брифинга, старт Рейда не жмётся', W.state(), 'sw-screen sw-briefing');
    equal('NW2 сингл-путь до лобби (boot, меню и все экраны сингла): чанк sim не запрашивается — «греем только то, что видит каждый» (Е.14)', chunkLoads(), 0);
    for (let i = 0; i < 4; i++) press(W, 'Escape'); // брифинг → Сложность → класс → Рейды → меню
    equal('NW3 Esc-цепочка сингл-пути вернула в меню — прогрева по-прежнему не было', `${W.state()}/${chunkLoads()}`, 'sw-screen sw-menu/0');
    // Лобби №1: прогрев по входу — флаг netLobbyWarmupDone ещё закрыт.
    W.button('Сетевой Рейд').click();
    await until(W, () => chunkLoads() === 1, 50); // прогрев idle: onIdle → setTimeout(0), кадры его не привязаны
    equal('NW4 первый показ netlobby запрашивает чанк sim (прогрев по входу: флаг netLobbyWarmupDone + onIdle)', `${W.state() === 'sw-screen sw-netlobby'}/${chunkLoads()}`, 'true/1');
    press(W, 'Escape'); // лобби → меню
    equal('NW5 возврат лобби → меню: загрузок чанка по-прежнему одна', `${W.state()}/${chunkLoads()}`, 'sw-screen sw-menu/1');
    // Повторный показ: прогрев не повторяется (флаг закрыл).
    W.button('Сетевой Рейд').click();
    await until(W, () => W.state() === 'sw-screen sw-netlobby', 50);
    await run(W, 3); // кадры поверх показа: повторного запроса нет
    equal('NW6 повторный показ netlobby: чанк sim не запрашивается повторно — загрузок ровно одна', chunkLoads(), 1);
    press(W, 'Escape');
    equal('NW7 …и после возврата в меню — одна', `${W.state()}/${chunkLoads()}`, 'sw-screen sw-menu/1');
  }

  // ---------------------------------------------------------------- N2: main.ts — гость
  const B = await browser('http://192.168.1.10:5173/', 'main-b');
  await abandonedLocalRaid(B, 'N2');
  const raidsBeforeNet2 = probe.raids.length;
  // Пресет Хоста — «Глубокая Пелена» (SUMWOLF-300 Ф2): rawHost строит свой Sim
  // с ним же и кладёт в `start` — гость main.ts обязан собрать ПОСЫЛКУ Хоста,
  // не дефолт и не свой локальный выбор (ключевая проверка v4).
  const h2 = rawHost(3, ['assault', 'warrior', 'engineer'], 'deep');
  await until(B, () => h2.room.room !== null, 200);
  const code2 = h2.room.room.code;
  B.button('Сетевой Рейд').click();
  await until(B, () => B.input('Адрес релея') !== undefined, 50); // чанк лобби — по входу (SUMWOLF-331): содержимое собирает первый показ
  equal('N2 страница ЛВС http://192.168.1.10:5173/ → дефолт релея ws://192.168.1.10:8099/relay (порт страницы не наследуется)', B.input('Адрес релея').value, 'ws://192.168.1.10:8099/relay');
  B.input('Адрес релея').value = relay.url;
  B.input('Код комнаты').value = `${code2.slice(0, 3).toLowerCase()}-${code2.slice(3)}`; // «abc-DEF» — как диктуют голосом
  B.button('Войти по коду').click();
  const guestRoom = probe.guests[0].inst;
  /** Серия вызовов производителя без повторов подряд (оверлей дедуплицирует эпизоды — проверяем порядок эпизодов). */
  const episodes = (seq) => seq.filter((e, i) => i === 0 || e !== seq[i - 1]);
  const pollHost2 = () => {
    h2.hub.poll();
    h2.link.poll();
  };
  const pollAll2 = () => {
    pollHost2();
    g2.poll();
  };
  await until(B, () => guestRoom.seat !== null && h2.room.classOf(1) === 'warrior', 200);
  const g2 = rawGuest(code2, 'engineer'); // второй гость (место 2) — для `seat`-состояний
  await until(B, () => g2.room.seat === 2 && h2.room.classOf(2) === 'engineer', 200, g2.poll);
  equal('N2 «Войти по коду» с дефисом и строчными → код нормализован, место 1, Отряд из 3, pick (Воин Ордена — первая карточка рейла) дошёл хосту', `${guestRoom.seat}/${guestRoom.seats}/${h2.room.classOf(1)}/${h2.room.classOf(2)}`, '1/3/warrior/engineer');
  isTrue('N2 …строка состояния: место и ожидание хоста; Sim нет', B.text().includes('Игрок 2') && B.text().includes('Ожидание хоста') && probe.raids.length === raidsBeforeNet2, B.text().slice(0, 160));
  const raidsBefore = probe.raids.length;
  h2.room.startRaid({ seed: 20261126, raidId: 'sumwolf-raid-1', squad: ['assault', 'warrior', 'engineer'], difficulty: 'deep' });
  h2.driver.start();
  await until(B, () => probe.raids.length > raidsBefore && B.state() === 'game', 200, pollAll2);
  equal('N2 start хоста: гость собрал Sim по start (сид, Рейд реестра, состав: место 0 + места 1..N−1, Сложность Хоста «Глубокая Пелена» из start — v4) и вошёл в game', `${B.state()}/${probe.raids.length}/${probe.raids.at(-1).seed}/${probe.raids.at(-1).classId}/${probe.raids.at(-1).squad.join('+')}/${probe.raids.at(-1).args?.[4]}`, 'game/' + (raidsBeforeNet2 + 1) + '/20261126/assault/warrior+engineer/deep');
  const guestDriver = probe.drivers.at(-1).inst;
  const guestSim = () => probe.raids.at(-1).sim;
  await until(B, () => h2.hub.emittedTick >= 125, 2500, pollAll2);
  // Фикс ревью волны A (N2, гонка как в B2): until выходит на хосте, WS-доставка
  // гостям ещё в полёте — фиксированный settle сравнивал стороны раньше догонa
  // (127/126/126/false серийно). Ждём applied обоих гостей ДОД emitted.
  await settleUntil(() => guestDriver.appliedTick >= h2.hub.emittedTick && g2.driver.appliedTick >= h2.hub.emittedTick, 25, pollAll2);
  const h2sha = sha(h2.sim.getSnapshot());
  equal('N2 125+ тиков: хост, гость main.ts и второй гость применили поровну; sha256 равны; хеши чекпоинта обоих гостей совпали', `${h2.hub.emittedTick}/${guestDriver.appliedTick}/${g2.driver.appliedTick}/${sha(guestSim().getSnapshot()) === h2sha && sha(g2.sim.getSnapshot()) === h2sha}/${h2.room.stats.hashMatched}/${h2.room.stats.hashMismatched}`, `${h2.hub.emittedTick}/${h2.hub.emittedTick}/${h2.hub.emittedTick}/true/2/0`);
  equal('N2 камера гостя: снимок кадра — глаза СВОЕГО оперативника (leadPlayerId 1); sim по-прежнему пишет Ведущего 0; вид 132', `${probe.lastFrame.leadPlayerId}/${guestSim().getSnapshot().leadPlayerId}/${probe.renderers.at(-1).inst.viewHeight}`, '1/0/132');
  // Клавиатура гостя ведёт место 1: оперативник 0 не двигался.
  const spawn0 = h2.sim.getSnapshot().players[0];
  const spawn1 = h2.sim.getSnapshot().players[1];
  const tickW = guestSim().getSnapshot().tick;
  B.dom.document.body.dispatchEvent(keyEvent('keydown', 'KeyW'));
  await until(B, () => guestSim().getSnapshot().tick >= tickW + 20, 600, pollAll2);
  B.dom.document.body.dispatchEvent(keyEvent('keyup', 'KeyW'));
  await run(B, 2, pollAll2);
  // Тот же класс гонки (см. выше): стороны сравниваются после догонa обоих гостей.
  await settleUntil(() => guestDriver.appliedTick >= h2.hub.emittedTick && g2.driver.appliedTick >= h2.hub.emittedTick, 25, pollAll2);
  const hostNow = h2.sim.getSnapshot().players;
  const guestNow = guestSim().getSnapshot().players;
  isTrue('N2 W гостя ведёт место 1: оперативник 1 сдвинулся (у хоста и у гостя одинаково — ввод дошёл с местом 1), оперативник 0 стоит на Точке входа', (hostNow[1].x !== spawn1.x || hostNow[1].y !== spawn1.y) && hostNow[1].x === guestNow[1].x && hostNow[1].y === guestNow[1].y && hostNow[0].x === spawn0.x && hostNow[0].y === spawn0.y, `место 1: ${spawn1.x.toFixed(2)},${spawn1.y.toFixed(2)} → ${hostNow[1].x.toFixed(2)},${hostNow[1].y.toFixed(2)}; место 0: ${hostNow[0].x.toFixed(2)},${hostNow[0].y.toFixed(2)}`);
  equal('N2 …место 1 у хоста активно (ввод в окне D)', h2.hub.seatState(1), 'active');
  // Гибель своего (только у гостя) → кадр Ведущего; на чекпоинте хост видит расхождение → desync → пересборка по журналу.
  probe.hitSeat(guestSim(), 1, 100000);
  await turn(B, pollAll2);
  equal('N2 свой оперативник погиб → кадр Ведущего (ADR-0007 п. 8 «Погиб, отряд жив — смотрит кадр Ведущего»)', probe.lastFrame.leadPlayerId, 0);
  await until(B, () => guestRoom.stats.desyncs === 1 && probe.raids.length > raidsBefore + 1, 2500, pollAll2); // чекпоинт 240 — по тикам
  await turn(B, pollAll2); // кадр после пересборки: снимок кадра — новый Sim (последний кадр until мог выйти ДО пересборки)
  // Догон хвостом доставки при замороженных часах (SUMWOLF-294): прежний финальный turn
  // выпускал 1–2 тика ПОСЛЕ предиката until, и их WS-доставка соревновалась с оборотом
  // событий смоука — applied = emitted − 1..2 (высоты v2 утяжелили кадр → дрожание →
  // красное серийно). Без кадров хост не выпускает тиков — догонять не за чем
  // (прецедент N1, SUMWOLF-259).
  await settleUntil(() => guestDriver.appliedTick === h2.hub.emittedTick && h2.driver.appliedTick === h2.hub.emittedTick && sha(guestSim().getSnapshot()) === sha(h2.sim.getSnapshot()), 25, pollAll2);
  equal('N2 расхождение на чекпоинте → desync → гость пересобрал Sim по журналу (новый Sim), догнал, равен хосту, камера снова своя', `${guestRoom.stats.desyncs}/${probe.raids.length - raidsBefore}/${sha(guestSim().getSnapshot()) === sha(h2.sim.getSnapshot())}/${probe.lastFrame.leadPlayerId}/${guestDriver.appliedTick}/${h2.hub.emittedTick}/${guestSim().stateHash() === h2.sim.stateHash()}`, '1/2/true/1/' + `${h2.hub.emittedTick}/${h2.hub.emittedTick}/true`);
  equal('N2 …пересборка — с тем же пресетом Хоста (rebuild несёт тот же start, иначе журнал разошёлся бы с новым Sim)', probe.raids.at(-1).args?.[4], 'deep');
  // Плашки сети (§4.12.2) — производители в main.ts: реплей → «Реплей» на время догона,
  // по догона — хвост и «Расхождение — Рейд пересобран» (не в момент диагностики).
  const guestHud = probe.huds.at(-1);
  const guestNet = episodes(guestHud.net.filter((e) => e.startsWith('netReplay') || e.startsWith('netDesyncFixed')));
  equal('NET desync гостя: эпизод «Реплей» (netReplay true→false) и по догона netDesyncFixed — ровно в таком порядке, без второго «Расхождения»', `${guestNet.join(' > ')}/${guestHud.net.filter((e) => e === 'netDesyncFixed').length}`, 'netReplay:true > netReplay:false > netDesyncFixed/1');
  // Пауза гостя: Esc → локальный оверлей + pauseReq; Sim гостя тикает дальше.
  const tickBefore = guestSim().getSnapshot().tick;
  press(B, 'Escape');
  equal('N2 Esc гостя → локальная пауза', B.state(), 'sw-screen sw-pause');
  await until(B, () => guestSim().getSnapshot().tick >= tickBefore + 10, 600, pollAll2);
  isTrue('N2 …pauseReq ушёл хосту (место 1), Sim гостя продолжал тикать драйвером, «Продолжить» доступна — хост не паузил', h2.pauseReqs.includes(1) && guestSim().getSnapshot().tick >= tickBefore + 10 && B.button('Продолжить').disabled === false, `pauseReq ${JSON.stringify(h2.pauseReqs)}, тик ${tickBefore} → ${guestSim().getSnapshot().tick}, disabled ${B.button('Продолжить').disabled}`);
  B.button('Продолжить').click();
  equal('N2 …«Продолжить» гостя → game', B.state(), 'game');
  // Пауза хоста: гость получает pause → оверлей, «Продолжить» блокирована; resume хоста → разблокирована.
  const tickPaused = guestSim().getSnapshot().tick;
  h2.room.pause();
  await run(B, 5, pollAll2);
  equal('N2 pause хоста → гость на паузе, «Продолжить» заблокирована, строка «Хост поставил паузу», Sim гостя стоит', `${B.state()}/${B.button('Продолжить').disabled}/${B.text().includes('Хост поставил паузу')}/${guestSim().getSnapshot().tick === tickPaused}`, 'sw-screen sw-pause/true/true/true');
  B.button('Продолжить').click(); // мини-DOM кликает и заблокированное — экранная машина обязана устоять
  equal('N2 …клик по заблокированной «Продолжить» гостя не возвращает в game (ждёт resume хоста)', B.state(), 'sw-screen sw-pause');
  press(B, 'Escape');
  equal('N2 …Esc на паузе гостя тоже не продолжает', B.state(), 'sw-screen sw-pause');
  h2.room.resume();
  await run(B, 5, pollAll2);
  equal('N2 resume хоста → «Продолжить» разблокирована, строка «Хост продолжил Рейд»', `${B.button('Продолжить').disabled}/${B.text().includes('Хост продолжил Рейд')}`, 'false/true');
  B.button('Продолжить').click();
  await run(B, 10, pollAll2);
  equal('N2 …«Продолжить» (жест для захвата курсора) → game, тики гостя пошли', `${B.state()}/${guestSim().getSnapshot().tick > tickPaused}`, 'game/true');
  // Состояние места 2 (`seat` от хоста): второй гость молчит → disconnected → пул гостя и крест; возврат → снят.
  const noCross2 = crossCount(B.frame(), 2);
  g2.silence();
  await run(B, 330, pollHost2);
  equal('N2 `seat` 2 disconnected дошёл до гостя: место 2 в пуле seatsLost → крест в ряду Отряда', `${h2.hub.seatState(2)}/${JSON.stringify(probe.huds.at(-1).pool())}/${crossCount(B.frame(), 2) === crossInk}/${noCross2}`, 'disconnected/[2]/true/0');
  g2.unsilence();
  await run(B, 10, pollAll2);
  await settle(pollAll2);
  equal('N2 …возврат места 2 → active, пул пуст, крест снят', `${h2.hub.seatState(2)}/${JSON.stringify(probe.huds.at(-1).pool())}/${crossCount(B.frame(), 2)}`, 'active/[]/0');
  equal('N2 своё место (1) в пул не пишется: гостя о его задержке ряд не крестит', probe.huds.at(-1).pool().includes(1), false);
  // Обрыв сокета гостя (relay 4001) → плашка «Соединение потеряно» на всё время rejoin, по догона — хвост.
  const guestHud2 = probe.huds.at(-1);
  const netLinkBefore = guestHud2.net.filter((e) => e.startsWith('netLink')).length;
  relay.core.closeConn(relay.core.conn(guestRoom.id), 4001, 'dead', globalThis.performance.now());
  await until(B, () => guestRoom.netState === 'reconnecting', 1500, pollHost2);
  await turn(B, pollHost2); // кадр с плашкой «Соединение потеряно» (§4.12.2)
  const guestDriverTick = guestDriver.appliedTick;
  await until(B, () => guestRoom.netState === 'inRaid' && guestDriver.appliedTick >= guestDriverTick, 4000, pollAll2);
  await run(B, 3, pollAll2);
  const linkSeq = episodes(guestHud2.net.filter((e) => e.startsWith('netLink')).slice(netLinkBefore));
  equal('NET обрыв сокета гостя: эпизод «Соединение потеряно» (netLink true → false по возврату inRaid)', `${linkSeq.join(' > ')}/${guestRoom.netState}`, 'netLink:true > netLink:false/inRaid');
  // pagehide гостя → leave: хост увидел уход места 1, ссылка закрыта.
  B.dom.window.dispatchEvent(new FakeEvent('pagehide'));
  await run(B, 5, pollHost2);
  equal('N2 pagehide гостя → leave: хост получил onGuestLeave(1), комната гостя left, ссылка closed', `${h2.leaves.includes(1)}/${guestRoom.netState}/${guestRoom.link.currentState}`, 'true/left/closed');
  g2.room.dispose();
  h2.room.dispose();
  await evict(B);

  // ---------------------------------------------------------------- N3: враждебный start
  const consoleErrors = [];
  const origError = console.error;
  let hostileN = 0;
  const hostile = async (label, raid, expected) => {
    const h = rawHost(2, ['assault', 'warrior']);
    const C = await browser('http://localhost:5173/', 'main-b');
    await until(C, () => h.room.room !== null, 200);
    C.button('Сетевой Рейд').click();
    await until(C, () => C.input('Адрес релея') !== undefined, 50); // чанк лобби — по входу (SUMWOLF-331): содержимое собирает первый показ
    C.input('Адрес релея').value = relay.url;
    C.input('Код комнаты').value = h.room.room.code;
    C.button('Войти по коду').click();
    const room = probe.guests.at(-1).inst;
    await until(C, () => room.seat !== null, 200);
    const before = probe.raids.length;
    console.error = (...args) => consoleErrors.push(args.map(String).join(' '));
    h.room.startRaid(raid);
    await run(C, 10);
    console.error = origError;
    equal(`${label}: Sim не собран, гость ушёл (leave → хост onGuestLeave), плашка в лобби, машина не в game`, `${probe.raids.length - before}/${h.leaves.includes(1)}/${room.netState}/${C.state()}/${C.text().includes(expected)}`, '0/true/left/sw-screen sw-netlobby/true');
    isTrue(`${label}: …ошибка не проглочена молча — console.error с именем поля`, consoleErrors.length === ++hostileN && consoleErrors.at(-1).includes(expected), consoleErrors.at(-1));
    h.room.dispose();
    await evict(C);
  };
  await hostile('N3 start с неизвестным классом', { seed: 20261126, raidId: 'sumwolf-raid-1', squad: ['assault', 'no-such-class'] }, 'no-such-class');
  await hostile('N3 start с неизвестным Рейдом', { seed: 20261126, raidId: 'sumwolf-raid-999', squad: ['assault', 'warrior'] }, 'sumwolf-raid-999');

  // ---------------------------------------------------------------- N4: relay-url
  {
    const checks = [
      ['https://sumwolf.example/ → wss://sumwolf.example/relay (VPS за прокси с TLS)', defaultRelayUrl('https://sumwolf.example/') === 'wss://sumwolf.example/relay'],
      ['https://host:8443/x → wss://host:8443/relay (порт страницы сохраняется)', defaultRelayUrl('https://host:8443/x') === 'wss://host:8443/relay'],
      ['http://192.168.1.10:5173/ → ws://192.168.1.10:8099/relay (ЛВС: порт релея, не страницы)', defaultRelayUrl('http://192.168.1.10:5173/') === 'ws://192.168.1.10:8099/relay'],
      ['VITE_RELAY_URL (ws/wss) главнее страницы', defaultRelayUrl('https://sumwolf.example/', 'wss://relay.example:9443/x') === 'wss://relay.example:9443/x'],
      ['…неверное значение сборки игнорируется', defaultRelayUrl('http://a.b/', 'not a url') === 'ws://a.b:8099/relay'],
      ['file:///…, пустая и битая страница → запасной адрес локального релея', defaultRelayUrl('file:///x/index.html') === RELAY_FALLBACK_URL && defaultRelayUrl(null) === RELAY_FALLBACK_URL && defaultRelayUrl('::bad::') === RELAY_FALLBACK_URL],
      ['isRelayUrl: ws/wss с хостом — да; http, ftp, без хоста, не строка — нет', isRelayUrl('ws://h:1/p') && isRelayUrl('wss://h') && !isRelayUrl('http://h') && !isRelayUrl('ftp://h') && !isRelayUrl('ws://') && !isRelayUrl(42)],
    ];
    allOf('N4 relay-url: дефолт поля по схеме страницы, сборка главнее, без страницы — локальный релей', checks);
  }

  await relay.close();
}

// ============================================================================
// Кадры для арт-директора
const dumps = [];
function dump(name, frames, scale = 3) {
  const file = resolve(PNG_DIR, `${name}.png`);
  writeFileSync(file, framesToPng(frames.map((pixels) => ({ width: W, height: H, pixels })), pixelToRgb, scale));
  dumps.push(file.slice(ROOT.length + 1));
}
world.setMap(real.map);
game.draw(real);
dump('game-spawn', [new Uint32Array(shown(state))]);
dump('game-entities', poseFrames);
game.draw(snap(unknownWall, playerAt(2.5, 4.5, 0), undefined, undefined));
const missingWallFrame = new Uint32Array(shown(state));
game.draw(snap(room, playerAt(2.5, 4.5, 0), undefined, [entity(99, 4.5, 4.5, 'no-such-key')]));
dump('missing-texture', [missingWallFrame, new Uint32Array(shown(state))]);
dump('doors-closed-half-open', doorFrames);
dump('text-sumrak-2096', [textFramePixels]);
// Общий экран (SUMWOLF-153): гибель Ведущего — кадр ведёт место 1, труп места 0 в мире;
// союзник с бейджем в полосе каймы; то же с Деградацией (плашка неприкосновенна).
if (squadFrames.length > 0) dump('squad-153-lead-switch-and-badges', squadFrames);
if (frames220.length > 0) dump('squad-220-row-plates-pointers', frames220);
// SUMWOLF-229: кооп на виде 132 — вспышка у дула, кайма «Урона», Деградация, ряд Отряда.
if (frames229.length > 0) dump('squad-229-coop-view-132', frames229);
// HUD v1.5.5: статусбары раздела H столбиком (320×40 каждый, зазор 4) и плашка Отказа — ×3.
{
  const stack = (frames) => {
    const gap = 4;
    const sheet = { width: W, height: frames.length * 40 + gap * (frames.length - 1), pixels: new Uint32Array(W * (frames.length * 40 + gap * (frames.length - 1))) };
    frames.forEach((f, i) => {
      const y0 = i * (40 + gap);
      for (let y = 0; y < 40; y++) sheet.pixels.set(f.subarray(y * W, (y + 1) * W), (y0 + y) * W);
    });
    return sheet;
  };
  for (const [name, frames] of [['hud-v155-ammo-states', hudFrames], ['hud-v155-refusal-plaque', hudPlaque], ['hud-v346-key-plaques', keyPlaques]]) {
    if (frames.length === 0) continue;
    const file = resolve(PNG_DIR, `${name}.png`);
    writeFileSync(file, framesToPng([stack(frames)], pixelToRgb, 3));
    dumps.push(file.slice(ROOT.length + 1));
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nИтог: ${results.length - failed.length}/${results.length} проверок пройдено; draw(snap) ${msFrame.toFixed(3)} мс/кадр, текст HUD ${msText.toFixed(4)} мс/кадр.`);
for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
console.log(`Кадры: ${dumps.join(', ')}`);
process.exitCode = failed.length ? 1 : 0;
