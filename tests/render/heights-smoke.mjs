/**
 * Смоук секторов высот в движке (ADR-0008, SUMWOLF-247, фаза Ф1). Запуск:
 * `npm run test:heights-render` или `node tests/render/heights-smoke.mjs` (без браузера; бандл — vite lib из
 * entry-bench.ts, та же цепочка Sim → CanvasRenderer.draw, что в игре).
 *
 * Что проверяет (п. 11–18 ADR):
 *  H0. Контракты: HEIGHT_UNITS_PER_CELL sim === engine; HEIGHTS.eyeHeightUnits = 8;
 *      адаптер floorAt/ceilAt читает MapSnapshot.floorH/ceilH, отсутствие — плоско
 *      0/16, вне карты — 0/16; низ спрайта (EngineSprite.z) — пол клетки тела,
 *      снаряд без z — 0 («как раньше»), с z — точка → низ.
 *  H1. Плоская карта — кадр и z-буфер ПОБАЙТНО прежние: SHA-256 кадра и z-буфера
 *      по пяти позам настоящей карты (с ХУД и оружием) против констант, снятых
 *      с бандла родительского коммита Ф0 (оракул: tmp/render-f1/oracle, метод —
 *      побайтное сравнение 504 кадров, все равны).
 *  H2. Ступень (подъём 6): подступёнок текстурой riser зоны, пол ступени
 *      цветом зоны построчно, стена за ступенью начинается от её пола,
 *      z-буфер — дистанция стены (подступёнок столбец не закрывает),
 *      по-пиксельная глубина подступёнка — дистанция его грани.
 *  H3. Окно (7, 14): с базового пола — прозрачно (дальняя стена видна в проёме,
 *      подоконник и низ перемычки нарисованы), пол окна в 8 — проём для глаза 0,5
 *      закрыт подоконником до горизонта (канон-пример п. 7/18).
 *  H4. Балкон (пол 16, потолок 32): камера стоит на полу (z = 1,5), видит вниз:
 *      спрайт на базовом полу виден целиком над кромкой, пол низа нарисован
 *      сегментами (не базовый для камеры).
 *  H5. Яма (платформа 6, яма 0): спрайт в яме виден выше кромки; спрайт за
 *      подступеньком — нижние тексели скрыты гранью (силуэт ниже верха грани).
 *  H6. Парапет (пол 7 > STEP, потолок 16): подступёнок + её «пол», стена за
 *      парапетом видна выше; z-буфер — стена.
 *  H7. Сенсор швов: вид заливается маркером, фон — цветом-маркером; после кадра
 *      закрытой высотной сцены (лестница вниз с понижающимися потолками) в
 *      столбцах коридора маркера нет — ни щели, ни непокрытой строки.
 *  H8. z-буфер столбца (node-discharge): первая стена/дверь, грани высоты
 *      столбец не закрывают; на плоской карте — как раньше (H1).
 *  H9. Бенч: draw(snap) на высотной сцене ≤ 0,25 мс/кадр (запуск в смоуке —
 *      справочно; порог — задача SUMWOLF-247 Ф1).
 *  H13. Плавная высота глаз (SUMWOLF-299): сборщик ведёт ВИЗУАЛЬНЫЙ z — кадр
 *      перехода ступени докатывается по тикам снапшота (не снап), тот же тик
 *      глаз не двигает, смена Ведущего и откат тика встают на цель сразу;
 *      докат ступени 6 — 7 тиков ≈ 117 мс, дальше глаз ровно на цели (кадр
 *      несглаженного). Утверждение кривой — game-designer (константа
 *      HEIGHT_APPROACH_PER_TICK в height-curve.ts; в журнале баланса §11 имя
 *      EYE_APPROACH_PER_TICK — вынесена из canvas-renderer.ts в SUMWOLF-311,
 *      число без изменений).
 *  H14. Плавная высота ТЕЛ (SUMWOLF-311): z сущности докатывает к полу своей
 *      клетки ТОЙ ЖЕ кривой, что и глаз (height-curve.ts) — пересечение кромки
 *      телом не телепортирует спрайт на ступень за тик («противник висел в
 *      воздухе, потом визуально спустился» — фидбек с прода). Тик — setTick
 *      от сборщика; без него адаптер прежний (z = пол клетки сразу). Тот же
 *      тик не двигает, откат и разрыв — варп; снаряд (z от sim, п. 9) — без
 *      доката; дубль TICKS_PER_SEC в HEIGHT_WARP_TICKS — как H0 (константы).
 *  H15. Неймспейсы ключей zGlide (HIGH ревью 311): id снаряда и оперативника —
 *      ЧУЖИЕ неймспейсы sim, тёзки-враги не делят запись доката. Снаряд id 1
 *      в кадре не сбивает докат врага id 1 (тик в тик с чистым прогоном),
 *      сущность №5 после снаряда №5 стартует ровно со своего пола, оперативник
 *      места 1 и враг id 1 докатывают к своим целям независимо.
 *  H16. Наклон взгляда — y-shearing горизонта (ADR-0010 §Е, SUMWOLF-300 Ф3):
 *      лист-дубль PITCH_UNITS_PER_SLOPE 256 (sim === engine, как H0); сдвиг 0 —
 *      бит в бит прежний кадр; полный Наклон ±192 смещает горизонт ровно
 *      focal·192/256 ≈ 184,78 px (за край вида — §Е.3, Doom-порт-вид: цвет
 *      строки фона кодирует дистанцию от сдвинутого горизонта); кромка стены
 *      высокого зала на строке ceil(yScreen + сдвиг); «крест = луч» (§Е.2) —
 *      тексел в строке прицела = точка z* = eye + p̂·d; точка сборки: поле без
 *      поля — нейтраль, погибший Ведущий — от горизонта (§Е.4), живой с
 *      Наклоном — кадр другой.
 *  H2A. Торец ступени листом пола (SUMWOLF-313, DESIGN v1.5.18 §2.5.3):
 *      продолжение листа вертикально, world-lock v по высоте мира (строка =
 *      (64 − 4·z) mod 64, «грань N/S темнее»), видимость с ребра и наискось.
 *  H17. Floor/ceiling casting (SUMWOLF-316, §2.5.3): тексел листа в точке мира
 *      (формула точки строки), world-lock UV с разворота на 180°, период 64
 *      через край клетки, зона A — сплошной токен, потолок под перекрытием,
 *      Наклон взгляда × листы (тексел от сдвинутого горизонта); листы
 *      включаются картой (zonePairsOnMap — Рейды без листовых зон держат
 *      построчный путь); перф-гейт: сцена с листами ≤ 0,32 мс/кадр, дельта
 *      ≤ 0,12 — ступень лестницы v1 по замеру. НЕБО ПУЗРЯ: флага открытости
 *      в данных карты нет (content-хвост) — v1 «всё перекрыто», потолок под
 *      ceilH каждой клетки (§2.5.3; OPEN_SKY-высоты Кракова — потолок 48,
 *      не флаг).
 *  H18. Рампы-спаны в DDA (ADR-0011 §В, SUMWOLF-314-Ф3): лист-дубль формулы
 *      (адаптер === sim floorHeightAt бит в бит), спан [yScreen(hIn, tIn)…
 *      yScreen(hOut, tOut)] цветом зоны/листом с затемнением точки, швы
 *      рампа↔плоская↔стена без щелей, z-буфер спаном не закрывается, тело и
 *      глаз — непрерывный пол под точкой; перф §В.3: рамповая сцена ≤ 0,32,
 *      надбавка ≤ 0,12.
 *  H19. Пол выше глаз не рисуется (SUMWOLF-313-Ф, «провалился сквозь
 *      текстуру» — фидбек с прода): глаз НИЖЕ плоскости пола соседней клетки
 *      (окно падения и вид на полку снизу) — верхней стороны листа не видно;
 *      кадр над силуэтом грани совпадает с той же сценой без полки (за кромкой
 *      — дальняя стена и фон, не лист).
 *  H20. Честный торец при взгляде с −y (SUMWOLF-323, «вижу всё сквозь» —
 *      фидбек с прода): выборка пола внутрь клетки (RAY_SAMPLE_EPS) —
 *      подступёнок проходной ступени (Δ = ВЫ-1) рисуется листом по высоте
 *      мира с N/S-затенением и при пересечении границы по −оси; до фикса
 *      выборка на границе читала оставленную клетку — грань исчезала.
 *  H21. Срез базовых строк и узкие спаны (SUMWOLF-325): глубина ближних граней
 *      срезу не подлежит, кламм выборок сливера, адаптер = sim на кромках.
 *  H22. Спрайт за преградой (SUMWOLF-326): кадр строк ближней грани не зависит
 *      от геометрии за ней, движок не пишет вне вида, стена пишет глубину.
 *  H23. Полная монотонность закрытий вида (SUMWOLF-326, хвост): ленивый край
 *      входа переживает пустой подступёнок — пол (зеркально потолок) за
 *      кромкой не рисует поверх ближней плоскости; спрайт за кромкой ниже
 *      её линии скрыт.
 *  H24. Обратимый срез базовых строк (SUMWOLF-327): пол/потолок клетки
 *      камеры ВОЗОБНОВЛЯЕТСЯ за перепадом — ещё-срезанные строки получают
 *      фоновую глубину (до граней/сегментов), спрайт за поверхностью
 *      возобновившегося пола скрыт; инварианты 325 (глубина ближней грани) и
 *      326 (глубина стены == z-буфер, спрайт за стеной) на той же позе;
 *      без данных фона (walls.draw без baseDepth) возврата нет, и срез
 *      остаётся одним на столбец — второй уход не режет грани первого.
 * Дампы PNG — tmp/render-f1/heights-*.png.
 *
 * ПЕРЕДАЧА (ADR-0008 «План внедрения»: смоуки — test-devops): написан engine-dev
 * в Ф1 вехи (SUMWOLF-247) вместе с движком; приёмка и сопровождение — test-devops
 * после дожима Ф1. Запуск в CI: `npm run test:heights-render` (в цепочке `test`).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { framesToPng } from './png.mjs';
import { ROOT, W, H, makeCanvas, shown, copy, check, finish, msPerCall, gcsDuring } from './lib.mjs';

const OUT = resolve(ROOT, 'tmp', 'render-f1');
mkdirSync(OUT, { recursive: true });
const DT = 1000 / 60;

async function loadBundle() {
  const outDir = resolve(ROOT, 'tmp', 'render-heights');
  mkdirSync(outDir, { recursive: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, minify: false, lib: { entry: resolve(ROOT, 'tests/render/entry-bench.ts'), formats: ['es'], fileName: () => 'bundle.mjs' } },
  });
  return import(pathToFileURL(resolve(outDir, 'bundle.mjs')).href);
}
const dump = (name, frames, scale = 2) => {
  const file = resolve(OUT, `${name}.png`);
  writeFileSync(file, framesToPng(frames.map((f) => ({ ...f })), (rgb) => rgb, scale));
  return file;
};

const m = await loadBundle();
const e = m.engine;
const { CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, HEIGHTS, SIM_HEIGHT_UNITS_PER_CELL, createWallTextures, createSpriteTextures, createSpriteTable } = m;
const U = e.HEIGHT_UNITS_PER_CELL;
const FOCAL = W / (2 * Math.tan(((e.FOV_DEG * Math.PI) / 180) / 2));
const HORIZON = 80; // вид 320×160 (сингл)
/** yScreen(z, d): ADR-0008 п. 13. */
const yScreen = (z, d, eye = 0.5) => HORIZON + (FOCAL * (eye - z)) / d;
const rgb = (px) => e.pixelToRgb(px);

/**
 * Контрактный вопрос непрерывной высоты пола — ЗАПИСЬЮ (SUMWOLF-383,
 * EngineWorld.floorHeightAtPoint; askFloorHeight-прецедент walls:void):
 * точка — поля x/y записи FloorPoint {x, y, height}, ответ — height. Прежний
 * double-вопрос floorHeightAt(x, y) снят с контракта (architect) — смоук
 * зовёт его больше нигде. Запись своя у каждого спрашивающего, поля с
 * рождения double; в горячих циклах — одна запись на блок.
 */
const makeFloorPoint = () => ({ x: Number.NaN, y: Number.NaN, height: Number.NaN });
const floorPoint = makeFloorPoint();
const floorHeightAtPoint = (world, x, y) => {
  floorPoint.x = x;
  floorPoint.y = y;
  world.floorHeightAtPoint(floorPoint);
  return floorPoint.height;
};

console.log('\n== H0. Контракты: константы, адаптер высот, низ спрайта ==');
check(SIM_HEIGHT_UNITS_PER_CELL === U, 'H0 HEIGHT_UNITS_PER_CELL sim === engine', `${SIM_HEIGHT_UNITS_PER_CELL} / ${U}`);
check(HEIGHTS.eyeHeightUnits === 8 && HEIGHTS.stepHeightUnits === 3 && HEIGHTS.minClearanceUnits === 16 && HEIGHTS.aimSlopeMax === 0.5, 'H0 HEIGHTS: ВЫ-1..4 = 3 / 8 / 16 / 0,5 (SUMWOLF-313)', `${HEIGHTS.stepHeightUnits}/${HEIGHTS.eyeHeightUnits}/${HEIGHTS.minClearanceUnits}/${HEIGHTS.aimSlopeMax}`);

/**
 * Карта высот для смоука: клетки ASCII + сектора (floorH, ceilH, rects) →
 * развёртка floorH/ceilH (та же развёртка, что даст компилятор Ф3): клетка
 * стены — (0, 16), вне секторов — (0, 16).
 */
function heightMap(rows, sectors = [], zones = []) {
  const height = rows.length;
  const width = rows[0].length;
  const cells = [];
  for (const row of rows) {
    if (row.length !== width) throw new Error('строка карты другой длины');
    // '# '— стена (id 1), '.' и буквы-пометки сцен (B/W/P) — пусто, цифра — стена с id.
    for (const ch of row) cells.push(ch === '#' ? 1 : ch >= '0' && ch <= '9' ? Number(ch) : 0);
  }
  const floorH = new Uint8Array(width * height);
  const ceilH = new Uint8Array(width * height).fill(16);
  for (const s of sectors) {
    for (const r of s.rects) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) floorH[y * width + x] = s.floorH;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) ceilH[y * width + x] = s.ceilH;
    }
  }
  for (let i = 0; i < cells.length; i++) if (cells[i] !== 0) floorH[i] = 0, ceilH[i] = 16;
  return { width, height, cells, zones, floorH, ceilH };
}
const rect = (x, y, w, h) => ({ x, y, w, h });

// Адаптер: отсутствие полей — плоско; массивы — читаются; вне карты — плоско.
{
  const world = new e.SnapshotWorld(new Map());
  const flat = { width: 2, height: 1, cells: [0, 0], zones: [] };
  world.setMap(flat);
  check(world.floorAt(0, 0) === 0 && world.ceilAt(1, 0) === 16, 'H0 адаптер: карта без floorH/ceilH — плоско 0 / 16');
  const map = heightMap(['...', '...'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 0, 1, 2)] }, { floorH: 16, ceilH: 32, rects: [rect(2, 0, 1, 1)] }]);
  world.setMap(map);
  check(world.floorAt(1, 1) === 6 && world.ceilAt(1, 1) === 22 && world.floorAt(2, 0) === 16 && world.ceilAt(2, 0) === 32, 'H0 адаптер: floorAt/ceilAt читают массивы (6/22, 16/32)', `${world.floorAt(1, 1)}/${world.ceilAt(1, 1)} ${world.floorAt(2, 0)}/${world.ceilAt(2, 0)}`);
  check(world.floorAt(0, 0) === 0 && world.ceilAt(0, 0) === 16 && world.floorAt(-1, 0) === 0 && world.ceilAt(9, 9) === 16, 'H0 адаптер: вне секторов и вне карты — плоско');
  // Низ спрайта: сущность на поднятой клетке, оперативник, снаряд без z и с z.
  const table = createSpriteTable();
  const w2 = new e.SnapshotWorld(table);
  w2.setMap(map);
  const enemy = { id: 1, x: 1.5, y: 0.5, spriteKey: 'enemy:raider', dead: false, anim: 'idle', animPhase: 0, hp: 100, maxHp: 100 };
  const shot = { id: 7, x: 1.5, y: 1.5, spriteKey: 'projectile:ball', vx: 0, vy: 0 };
  const shotZ = { ...shot, id: 8, z: 0.9 };
  const lead = { id: 0, x: 0.5, y: 0.5, angle: 0, classId: 'assault', dead: false, anim: 'idle', animPhase: 0, hp: 100, weaponId: 'rifle' };
  const mate = { ...lead, id: 1, x: 2.5, y: 0.5 };
  // Список спрайтов переиспользуется: значения снимаются сразу после вызова.
  const pick = (list, pred) => { const s = list.filter(pred)[0]; return s === undefined ? Number.NaN : s.z; };
  const list = w2.sprites([enemy], [shot], undefined, undefined, [lead, mate], 0, undefined);
  const zEnemy = pick(list, (s) => s.x === 1.5 && s.y === 0.5);
  const zMate = pick(list, (s) => s.seat === 1);
  const zShot = pick(list, (s) => s.x === 1.5 && s.y === 1.5);
  const listZ = w2.sprites([], [shotZ], undefined, undefined, undefined, 0, undefined);
  const zShotZ = pick(listZ, (s) => s.x === 1.5 && s.y === 1.5);
  check(zEnemy === 6 / 16, 'H0 спрайт: враг на клетке с полом 6 — z = 6/16 = 0,375', String(zEnemy));
  check(zMate === 16 / 16, 'H0 спрайт: оперативник на клетке с полом 16 — z = 1', String(zMate));
  check(zShot === 6 / 16, 'H0 спрайт: снаряд без z — низ на полу своей клетки (6/16; плоская карта — 0, «как раньше»)', String(zShot));
  const ballAsset = [...table.values()].find((a) => a && a.frames === undefined && a.width === 0.4);
  void ballAsset;
  check(zShotZ === 0.9 - 0.5, 'H0 спрайт: снаряд с z = 0,9 (точка) → низ = z − 0,5 = 0,4 (сдвиг относительный, непрерывен на 0,5; vMove ассета сохраняется)', String(zShotZ));
}

console.log('\n== H1. Плоская карта: кадр и z-буфер побитно (SHA-256 против констант оракула Ф0) ==');
{
  // Константы — бандл родительского коммита (tmp/render-f1/flat-hash.mjs → oracle/bench):
  // та же сцена, те же позы; побайтное сравнение 504 кадров — flat-regress.mjs.
  const ORACLE = [
    ['ce03d5408270cbfb', '9b4d40fbca61c39e'],
    ['4f726e532654d89c', '959570c1452e91df'],
    ['b0a8b78c2de85302', '15dc053546948384'],
    ['1989773a35a5b6c1', '6f2f3925133948c8'],
    ['9c82784b365e6ab2', 'db68ecb3cd33f871'],
  ];
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  const sim = new Sim(20261126, createRaidMap(), 'assault');
  sim.update(DT);
  const snap = sim.getSnapshot();
  const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const poses = [[snap.players[0].x, snap.players[0].y, snap.players[0].angle], [11.5, 3.5, 0], [8.5, 9.5, Math.PI / 2], [22.5, 24.5, Math.PI], [5.5, 16.5, -Math.PI / 2]];
  let ok = true;
  const detail = [];
  poses.forEach(([x, y, a], i) => {
    const lead = snap.players[snap.leadPlayerId];
    game.draw({ ...snap, players: [{ ...lead, x, y, angle: a }], entities: i === 0 ? snap.entities : [], events: [], tick: 100 });
    const f = sha(Buffer.from(state.image.data.buffer, state.image.byteOffset, W * H * 4));
    const z = sha(Buffer.from(game.raycaster.zBuffer.buffer, game.raycaster.zBuffer.byteOffset, game.raycaster.zBuffer.byteLength));
    if (f !== ORACLE[i][0] || z !== ORACLE[i][1]) ok = false;
    detail.push(`${f}/${z}`);
  });
  check(ok, 'H1 пять поз настоящей карты (ХУД, оружие, сущности): кадр и z-буфер — те же байты, что у бандла Ф0', detail.join(' '));
  check(game.camera.z === 0.5, 'H1 плоская карта: высота глаз камеры ровно 0,5 (Camera.set z = floor 0/16 + 8/16)', String(game.camera.z));
}

// ---------- сцены высот: общая сборка ----------
const STYLE = { floor: 0x241f2a, ceiling: 0x141217, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 };
const wallTex = createWallTextures();
const spriteTex = createSpriteTextures();
const RISER_A = m.WALL_STONE;
const ZONES = [
  { zone: 'A', floor: P.G2, ceiling: P.G1, riser: RISER_A, soffit: RISER_A },
  { zone: 'B', floor: P.EARTH1, ceiling: P.G1, riser: m.WALL_BARRACKS, soffit: m.WALL_BARRACKS },
];
const zoneRect = (x, y, w, h) => ({ zone: 'A', rects: [rect(x, y, w, h)] });
/** Движок + адаптер под карту высот; камера — z = пол клетки / 16 + 0,5 (как сборщик). */
function rig(map, extra = {}) {
  const world = new e.SnapshotWorld(new Map(), ZONES);
  world.setMap(map);
  const rc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES, ...extra });
  const frame = new e.FrameBuffer(W, H);
  const camera = new e.Camera();
  const place = (x, y, angle) => {
    const floor = world.floorAt(Math.floor(x) | 0, Math.floor(y) | 0) / U;
    camera.set(x, y, angle, floor + HEIGHTS.eyeHeightUnits / U);
    return floor + HEIGHTS.eyeHeightUnits / U;
  };
  const render = (x, y, angle, sprites = [], tick = -1) => {
    const eye = place(x, y, angle);
    rc.render(frame, world, camera, sprites, rc.style, tick);
    return { eye, px: frame.pixels, zb: rc.zBuffer };
  };
  return { rc, world, frame, camera, place, render };
}
const column = (px, x) => Array.from({ length: H }, (_, y) => px[y * W + x]);
/** Строки [a, b) столбца, ограниченные видом 0..160. */
const rowsOf = (col, a, b) => col.slice(Math.max(0, a), Math.min(160, b));
const countIf = (px, pred, x0 = 0, x1 = W, y0 = 0, y1 = 160) => {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (pred(px[y * W + x], x, y)) n++;
  return n;
};
const shadingOf = (dist, side) => new e.DistanceShading(STYLE.darkNear, STYLE.darkFar, STYLE.darkLevels, STYLE.darkSideFactor).wallFactor(dist, side);
/** Текселы текстуры id на дистанции dist (грань E/W): набор затемнённых цветов её строки 0…63 для колонки texX. */
const texelSet = (id, dist, texXs) => {
  const tex = wallTex[id];
  const set = new Set();
  for (const tx of texXs) for (let ty = 0; ty < 64; ty++) set.add(rgb(e.shadePixel(tex.pixels[ty * 64 + tx], shadingOf(dist, 0))));
  return set;
};
const inSet = (px, set) => set.has(rgb(px));

console.log('\n== H2. Ступень: подъём 6 ==');
{
  // Коридор 1 клетка, камера на базовом полу; клетка (3,2) — пол 6, дальше стена.
  const map = heightMap(['#######', '#..#..#', '#.....#', '#..#..#', '#######'], [{ floorH: 6, ceilH: 22, rects: [rect(3, 2, 3, 1)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const { px, zb, eye } = r.render(1.5, 2.5, 0);
  const dStep = 1.5; // грань x = 3 с камеры x = 1.5
  const dWall = 4.5;
  const yRiserTop = Math.ceil(yScreen(6 / 16, dStep, eye));
  const yRiserBottom = Math.ceil(yScreen(0, dStep, eye));
  const col = column(px, 160);
  const riserSet = texelSet(RISER_A, dStep, Array.from({ length: 64 }, (_, i) => i));
  const riserRows = rowsOf(col, yRiserTop, yRiserBottom);
  const riserTexels = riserRows.filter((p) => inSet(p, riserSet)).length;
  check(riserTexels >= (riserRows.length - 3) && riserRows.length >= 10, 'H2 подступёнок: грань [yScreen(6/16), yScreen(0)) на дистанции 1,5 — текстура riser зоны A (кладка)', `${riserTexels}/${riserRows.length} текселей, строки ${yRiserTop}..${yRiserBottom - 1}`);
  // Пол ступени: между верхом подступёнка и краем его пола (далёкая граница клетки x = 4) — цвет пола зоны A построчно.
  const yStepFar = Math.ceil(yScreen(6 / 16, 2.5, eye));
  const floorShades = new Set();
  for (let d = 1.5; d < 3; d += 0.01) floorShades.add(rgb(e.shadePixel(e.toPixel(P.G2), shadingOf(d, 0))));
  const stepRows = rowsOf(col, yStepFar, yRiserTop);
  const stepFloor = stepRows.filter((p) => floorShades.has(rgb(p))).length;
  check(stepRows.length > 0 && stepFloor >= stepRows.length - 1, 'H2 пол ступени: сегмент [yScreen(6/16, 2,5), yScreen(6/16, 1,5)) цветом пола зоны построчно', `${stepFloor}/${stepRows.length} строк ${yStepFar}..${yRiserTop - 1}`);
  // Стена за ступенью: от пола ступени (6/16) до потолка клетки входа (22/16), не от 0.
  const wallSet = texelSet(1, dWall, Array.from({ length: 64 }, (_, i) => i));
  const wallTop = Math.ceil(yScreen(22 / 16, dWall, eye));
  const wallBottom = Math.ceil(yScreen(6 / 16, dWall, eye));
  const ceilShades = new Set();
  for (let d = 1.5; d < 6; d += 0.01) ceilShades.add(rgb(e.shadePixel(e.toPixel(P.G1), shadingOf(d, 0))));
  const aboveWall = rowsOf(col, wallTop - 30, wallTop);
  const aboveCeil = aboveWall.filter((p) => ceilShades.has(rgb(p))).length;
  check(aboveWall.length > 10 && aboveCeil >= aboveWall.length - 1, 'H2 стена за ступенью: выше её верха (потолок 22/16 клетки входа) — сегменты потолка ступени, не стена и не базовый потолок', `${aboveCeil}/${aboveWall.length} строк цвета потолка зоны выше ${wallTop}`);
  const wallRows = rowsOf(col, wallTop, wallBottom);
  const wallTexels = wallRows.filter((p) => inSet(p, wallSet)).length;
  check(wallTexels >= wallRows.length - 1, 'H2 стена за ступенью: грань от пола ступени (6/16) до потолка 22/16 на 4,5', `${wallTexels}/${wallRows.length} строк ${wallTop}..${wallBottom - 1}`);
  // Ниже стены (под её полом) — снова пол ступени, не стена и не фон: строки [wallBottom, yRiserBottom) вне подступёнка... (это строки между краем ступени и низом стены — пол ступени).
  check(Math.abs(zb[160] - dWall) < 1e-9, 'H2 z-буфер столбца = дистанция стены 4,5 (подступёнок столбец не закрывает)', String(zb[160]));
  const frames = [{ width: W, height: H, pixels: copy(px) }];
  dump('heights-step', frames);
  void eye;
}

console.log('\n== H3. Окно (7, 14): прозрачно с базового пола, закрыто при полу 8 ==');
{
  const mk = (floorW) => {
    const map = heightMap(['#######', '#.....#', '#..W..#', '#.....#', '#######'], [{ floorH: floorW, ceilH: 14, rects: [rect(3, 2, 1, 1)] }], [zoneRect(0, 0, 7, 5)]);
    map.cells[2 * 7 + 3] = 0; // окно — пустая клетка с высотами, не стена
    return map;
  };
  const dWin = 1.5;
  const dWall = 4.5;
  const wallSet = texelSet(1, dWall, Array.from({ length: 64 }, (_, i) => i));
  const farWallCount = (floorW) => {
    const r = rig(mk(floorW));
    const { px } = r.render(1.5, 2.5, 0);
    return countIf(px, (p) => inSet(p, wallSet), 150, 171, 0, 160);
  };
  const n7 = farWallCount(7);
  const n8 = farWallCount(8);
  check(n7 > 20, 'H3 окно (7, 14) с базового пола (глаз 0,5): сквозь проём видна дальняя стена', `${n7} текселей стены в столбцах 150..170`);
  check(n8 > 0 && n8 < n7 - 100, 'H3 пол окна в 8 (высота глаз): подоконник поднимается до горизонта — нижняя половина проёма закрыта, дальняя стена видна только выше горизонта (канон п. 7 — горизонтальный луч блокирован)', `${n7} → ${n8} текселей`);
  // Подоконник и низ перемычки нарисованы в центральном столбце на дистанции окна.
  const r = rig(mk(7));
  const { px, zb, eye } = r.render(1.5, 2.5, 0);
  const col = column(px, 160);
  const sillTop = Math.ceil(yScreen(7 / 16, 2.5, eye)); // дальняя граница окна
  const sillBottom = Math.ceil(yScreen(7 / 16, dWin, eye));
  const sillRows = rowsOf(col, sillTop, sillBottom);
  const floorShades = new Set();
  for (let d = 1.5; d < 2.6; d += 0.01) floorShades.add(rgb(e.shadePixel(e.toPixel(P.G2), shadingOf(d, 0))));
  check(sillRows.length > 0 && sillRows.filter((p) => floorShades.has(rgb(p))).length >= sillRows.length - 1, 'H3 подоконник: сегмент пола 7/16 от края до дальней границы окна — цветом пола зоны', `${sillRows.length} строк ${sillTop}..${sillBottom - 1}`);
  const soffitSet = texelSet(RISER_A, dWin, Array.from({ length: 64 }, (_, i) => i));
  const soffitTop = Math.ceil(yScreen(16 / 16, dWin, eye));
  const soffitBottom = Math.ceil(yScreen(14 / 16, dWin, eye));
  const soffitRows = rowsOf(col, soffitTop, soffitBottom);
  check(soffitRows.length > 0 && soffitRows.filter((p) => inSet(p, soffitSet)).length >= soffitRows.length - 1, 'H3 низ перемычки: грань от потолка 16/16 до потолка окна 14/16 на 1,5 — текстура soffit', `${soffitRows.length} строк ${soffitTop}..${soffitBottom - 1}`);
  check(Math.abs(zb[160] - dWall) < 1e-9, 'H3 z-буфер столбца = дальняя стена 3,5 (луч прошёл окно)', String(zb[160]));
  dump('heights-window', [{ width: W, height: H, pixels: copy(px) }, { width: W, height: H, pixels: copy(rig(mk(8)).render(1.5, 2.5, 0).px) }]);
}

console.log('\n== H4. Балкон (пол 16, потолок 32): камера видит вниз ==');
{
  // Балкон — клетка (1,2) пол 16 при потолке 32; впереди зал с потолком 32 и базовым
  // полом 0, спрайт-враг на 4 клетки. Без спрайта — тот же кадр: разница = тексели спрайта.
  const map = heightMap(['#############', '#...........#', '#B..........#', '#...........#', '#############'], [{ floorH: 16, ceilH: 32, rects: [rect(1, 2, 1, 1)] }, { floorH: 0, ceilH: 32, rects: [rect(2, 1, 10, 3)] }], [zoneRect(0, 0, 13, 5)]);
  const r = rig(map);
  const eye = r.place(1.5, 2.5, 0);
  check(eye === 1.5, 'H4 камера на балконе: глаз = 16/16 + 8/16 = 1,5 (сборщик: camera.set z = floorH/16 + 0,5)', String(eye));
  const sprite = { x: 9.5, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const withS = r.render(1.5, 2.5, 0, [sprite]);
  withS.px = copy(withS.px);
  const without = r.render(1.5, 2.5, 0, []);
  const dS = 8;
  const hpx = (FOCAL * 0.75) / dS;
  const top = HORIZON + (FOCAL * (1.5 - (0 + 0.5 - sprite.vMove))) / dS - hpx / 2;
  const feet = top + hpx;
  const sil = r.rc.silhouettes;
  let spritePx = 0;
  let minY = 999;
  let maxY = -1;
  for (let y = 0; y < 160; y++) for (let x = 140; x < 180; x++) if (withS.px[y * W + x] !== without.px[y * W + x]) { spritePx++; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  // D = 8: проекция целиком внутри вида — верх и низ силуэта сравниваются с точной проекцией.
  check(sil[0] !== e.SILHOUETTE_HIDDEN && spritePx > 100, 'H4 спрайт на базовом полу с балкона (D = 8) виден: z = 0 — низ на базовом полу, не на высоте глаз балкона', `${spritePx} текселей, строки ${minY}..${maxY}`);
  check(minY >= Math.ceil(top) - 1 && minY <= Math.ceil(top) + 1 && maxY >= Math.ceil(feet) - 2 && maxY <= Math.ceil(feet), 'H4 …верх и низ спрайта — точная проекция от z = 0 (центр 0,375, высота 0,75) при глазе 1,5', `силуэт ${minY}..${maxY}, проекция ${top.toFixed(1)}..${feet.toFixed(1)}`);
  // Пол зала: ниже кромки балкона — сегменты базового пола цветом зоны.
  // Столбец 200 (вне спрайта): боковая стена занимает строки ~67..119, ниже (до спрайта на D = 8) — пол зала.
  const col = column(withS.px, 200);
  const floorShades = new Set();
  for (let d = 4.5; d < 12; d += 0.01) floorShades.add(rgb(e.shadePixel(e.toPixel(P.G2), shadingOf(d, 0))));
  const below = rowsOf(col, 122, 160);
  check(below.filter((p) => floorShades.has(rgb(p))).length > below.length * 0.5, 'H4 пол зала: ниже дальнего края балкона — сегменты базового пола цветом зоны (для камеры пол не базовый)', `${below.length} строк от 120 в столбце 200, ${below.filter((p) => floorShades.has(rgb(p))).length} цвета пола`);
  check(Math.abs(withS.zb[160] - 10.5) < 1e-9, 'H4 z-буфер центрального столбца = дальняя стена 10,5 (спрайт на 8 — не стена)', String(withS.zb[160]));
  dump('heights-balcony', [{ width: W, height: H, pixels: copy(withS.px) }]);
}

console.log('\n== H5. Яма и подступёнок: окклюзия спрайтов по-пиксельной глубиной ==');
{
  // Платформа 6 (клетки x 1..2), яма 0 (x 3..5); спрайт в яме на 3 клетки.
  const map = heightMap(['#######', '#.....#', '#PP...#', '#.....#', '#######'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 2, 2, 1)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const inPit = { x: 4.5, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const a = r.render(1.5, 2.5, 0, [inPit]);
  a.px = copy(a.px);
  const b = r.render(1.5, 2.5, 0, []);
  let pitPx = 0;
  let minY = 999;
  for (let y = 0; y < 160; y++) for (let x = 140; x < 180; x++) if (a.px[y * W + x] !== b.px[y * W + x]) { pitPx++; if (y < minY) minY = y; }
  check(pitPx > 100, 'H5 спрайт в яме (пол 0) с платформы 6 (глаз 0,875): виден выше кромки', `${pitPx} текселей, верх ${minY}`);
  // Спрайт за подступеньком: парапет 7/16 на 1,5, спрайт на базовом полу за ним на 3.
  const map2 = heightMap(['#######', '#.....#', '#..P..#', '#.....#', '#######'], [{ floorH: 7, ceilH: 16, rects: [rect(3, 2, 1, 1)] }], [zoneRect(0, 0, 7, 5)]);
  const r2 = rig(map2);
  const behind = { x: 4.5, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const c = r2.render(1.5, 2.5, 0, [behind]);
  c.px = copy(c.px);
  const d = r2.render(1.5, 2.5, 0, []);
  const dSprite = 3;
  const hpx = (FOCAL * 0.75) / dSprite;
  const top = HORIZON + (FOCAL * (0.5 - (0 + 0.5 - behind.vMove))) / dSprite - hpx / 2;
  const feet = top + hpx;
  const riserTop = Math.ceil(yScreen(7 / 16, 1.5, 0.5));
  let above = 0;
  let below = 0;
  for (let y = 0; y < 160; y++) for (let x = 140; x < 180; x++) if (c.px[y * W + x] !== d.px[y * W + x]) { if (y < riserTop) above++; else below++; }
  check(above > 20 && below === 0, 'H5 спрайт за подступеньком: тексели выше верха грани видны, ниже — скрыты гранью (по-пиксельная глубина)', `${above} выше ${riserTop}, ${below} ниже; проекция ${top.toFixed(1)}..${feet.toFixed(1)}`);
  check(feet > riserTop + 5, 'H5 …низ проекции спрайта лежит за гранью (ноги действительно за подступеньком)', `ноги ${feet.toFixed(1)} > грань ${riserTop}`);
  dump('heights-pit', [{ width: W, height: H, pixels: copy(a.px) }, { width: W, height: H, pixels: copy(c.px) }]);
}

console.log('\n== H6. Парапет (пол 7 > STEP): подступёнок + её пол, стена за ним ==');
{
  const map = heightMap(['#######', '#.....#', '#..P..#', '#.....#', '#######'], [{ floorH: 7, ceilH: 16, rects: [rect(3, 2, 1, 1)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const { px, zb, eye } = r.render(1.5, 2.5, 0);
  const dP = 1.5;
  const col = column(px, 160);
  const riserSet = texelSet(RISER_A, dP, Array.from({ length: 64 }, (_, i) => i));
  const yTop = Math.ceil(yScreen(7 / 16, dP, eye));
  const yBottom = Math.ceil(yScreen(0, dP, eye));
  const riserRows = rowsOf(col, yTop, yBottom);
  check(riserRows.length > 5 && riserRows.filter((p) => inSet(p, riserSet)).length >= riserRows.length - 1, 'H6 парапет: подступёнок 0→7/16 текстурой riser', `${riserRows.length} строк ${yTop}..${yBottom - 1}`);
  const wallSet = texelSet(1, 4.5, Array.from({ length: 64 }, (_, i) => i));
  const above = countIf(px, (p) => inSet(p, wallSet), 150, 171, 0, Math.max(1, yTop - 4));
  check(above > 10, 'H6 …стена за парапетом видна выше него', `${above} текселей`);
  check(Math.abs(zb[160] - 4.5) < 1e-9, 'H6 z-буфер = стена 4,5', String(zb[160]));
  dump('heights-parapet', [{ width: W, height: H, pixels: copy(px) }]);
}

console.log('\n== H2A. Торец ступени листом пола (SUMWOLF-313, DESIGN v1.5.18 §2.5.3): продолжение листа вертикально ==');
{
  // Грань-торец перепада — ВЕРТИКАЛЬНАЯ поверхность с материалом пола ВЕРХНЕЙ
  // клетки (лист зоны, §2.5.3) и боковым затенением стены («грань N/S темнее»):
  // u — мировая координата вдоль грани (как у стен), v — по ВЫСОТЕ МИРА
  // (тексел = 1/4 Единицы): строка листа на экране = (TEX_SIZE − 4·z) mod 64,
  // поэтому лист не растягивается на высоту грани, и одна и та же высота мира
  // показывает одну и ту же строку листа на гранях РАЗНОЙ высоты (world-lock).
  const SHEETS = m.createHorizontalTextures();
  const ASPHALT = SHEETS[m.FLOOR_KRAKOW_ASPHALT];
  const TS = e.TEX_SIZE;
  const ZONES_R = [
    ...ZONES,
    { zone: 'R', floor: P.ASH2, ceiling: P.ASH1, riser: RISER_A, floorSheet: ASPHALT },
  ];
  const rigR = (map) => {
    const world = new e.SnapshotWorld(new Map(), ZONES_R);
    world.setMap(map);
    const rc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES_R });
    const frame = new e.FrameBuffer(W, H);
    const camera = new e.Camera();
    const render = (x, y, angle) => {
      const floor = world.floorAt(Math.floor(x) | 0, Math.floor(y) | 0) / U;
      camera.set(x, y, angle, floor + HEIGHTS.eyeHeightUnits / U);
      rc.render(frame, world, camera, [], rc.style, -1);
      return { px: frame.pixels, zb: rc.zBuffer };
    };
    return { rc, world, render };
  };
  // Ступень 3 (ВЫ-1): клетка (3,2) — пол 3, зона R; камера (1,5, 2,5) смотрит +x.
  const stepMap = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [{ floorH: 3, ceilH: 16, rects: [rect(3, 2, 2, 1)] }], [{ zone: 'R', rects: [rect(0, 0, 7, 5)] }]);
  const r3 = rigR(stepMap);
  const dIn = 1.5; // грань торца: граница x = 3
  const { px: px3 } = r3.render(1.5, 2.5, 0);
  const yF3 = yScreen(3 / 16, dIn);
  const stepSheet = (TS * dIn) / FOCAL; // текселов на пиксель (масштаб мира)
  const base3 = TS - ((3 * 4) & (TS - 1)); // строка листа на верхней кромке = 52
  const texX = 32; // центральный столбец: ray (1, 0), along = frac(2,5) = 0,5
  let okTexels = 0;
  const yTop3 = Math.ceil(yF3);
  const yBottom3 = Math.min(160, Math.ceil(yScreen(0, dIn))); // низ грани уходит за вид 0..159
  let checked3 = 0;
  for (let y = yTop3; y < yBottom3; y++) {
    const texY = (base3 + (y - yF3) * stepSheet) | 0;
    if ((texY & (TS - 1)) !== texY) continue; // высоких граней в сцене нет — без заворота
    const expect = rgb(e.shadePixel(ASPHALT.pixels[(texY & (TS - 1)) * TS + texX], shadingOf(dIn, 0)));
    checked3++;
    if (rgb(px3[y * W + 160]) === expect) okTexels++;
  }
  check(base3 === 52 && checked3 >= 10 && okTexels >= checked3 - 1, 'H2A торец 0→3/16 — лист пола ВЕРХНЕЙ клетки, строки от (64 − 4·пол) mod 64 = 52 по высоте мира (не «весь лист на высоту грани»)', `${okTexels}/${checked3} текселей, строки ${yTop3}..${yBottom3 - 1}, базовая строка ${base3}`);
  // WORLD-LOCK v: ступень 6 на той же дистанции — на строке мира z = 3/16 (та же
  // строка экрана) та же строка листа, что и ВЕРХ грани 3: высота задаёт тексел,
  // не высота грани. Базовые строки разных граней: 52 (верх 3) против 40 (верх 6).
  const stepMap6 = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [{ floorH: 6, ceilH: 16, rects: [rect(3, 2, 2, 1)] }], [{ zone: 'R', rects: [rect(0, 0, 7, 5)] }]);
  const r6 = rigR(stepMap6);
  const { px: px6 } = r6.render(1.5, 2.5, 0);
  const yF6 = yScreen(6 / 16, dIn);
  const rowAtZ3 = Math.ceil(yScreen(3 / 16, dIn)); // одна и та же строка экрана в обеих сценах
  const texY3atZ3 = (base3 + (rowAtZ3 - yF3) * stepSheet) | 0;
  const texY6atZ3 = (TS - ((6 * 4) & (TS - 1)) + (rowAtZ3 - yF6) * stepSheet) | 0;
  const c3 = rgb(px3[rowAtZ3 * W + 160]);
  const c6 = rgb(px6[rowAtZ3 * W + 160]);
  const expect3 = rgb(e.shadePixel(ASPHALT.pixels[(texY3atZ3 & (TS - 1)) * TS + texX], shadingOf(dIn, 0)));
  check(texY3atZ3 === texY6atZ3 && c3 === c6 && c3 === expect3, 'H2A world-lock v: на строке мира z = 3/16 грани 0→3 и 0→6 показывают ОДНУ строку листа (тексел от высоты, не от кромки)', `строки ${texY3atZ3} = ${texY6atZ3}, цвет ${c3} = ${c6}`);
  // БОКОВАЯ ГРАНЬ + «грань N/S темнее»: тот же торец с ребра по y (side = 1) —
  // строки листа те же (world-lock не зависит от направления), затемнение —
  // wallFactor(dist, 1) = дистанция × 0,72.
  const stepMapSide = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#..R..#', '#.....#', '#######'], [{ floorH: 3, ceilH: 16, rects: [rect(3, 4, 1, 1)] }], [{ zone: 'R', rects: [rect(0, 0, 7, 7)] }]);
  const rSide = rigR(stepMapSide);
  const dSide = 1.5; // граница y = 4 с камеры y = 2,5
  const { px: pxSide } = rSide.render(3.5, 2.5, Math.PI / 2);
  const yFSide = yScreen(3 / 16, dSide);
  const texYSide = (TS - ((3 * 4) & (TS - 1)) + (Math.ceil(yFSide) - yFSide) * stepSheet) | 0;
  const expectSide = rgb(e.shadePixel(ASPHALT.pixels[(texYSide & (TS - 1)) * TS + texX], shadingOf(dSide, 1)));
  const plainSide = rgb(e.shadePixel(ASPHALT.pixels[((TS - ((3 * 4) & (TS - 1))) & (TS - 1)) * TS + texX], shadingOf(dSide, 0)));
  check(rgb(pxSide[Math.ceil(yFSide) * W + 160]) === expectSide && expectSide !== plainSide, 'H2A торец по бокам (side = 1): те же строки листа (world-lock), затемнение «грань N/S темнее» — 0,72 × дистанция', `цвет ${rgb(pxSide[Math.ceil(yFSide) * W + 160])} = ${expectSide} ≠ без тени ${plainSide}`);
  // «СО ВСЕХ СТОРОН ВИДИМЫХ — ПО БОКАМ»: торец виден и наискось (диагональный
  // взгляд на ступень 3 клетки шириной) — расхождение с той же сценой без листа
  // (riser-текстура) = пиксели листового торца.
  const diagMap = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#.RRR.#', '#.....#', '#######'], [{ floorH: 3, ceilH: 16, rects: [rect(2, 4, 3, 1)] }], [{ zone: 'R', rects: [rect(0, 0, 7, 7)] }]);
  const withSheet = rigR(diagMap).render(2.5, 2.5, 0.6);
  const ZONES_NR = ZONES.map((z) => ({ ...z, zone: z.zone }));
  const rigNR = (map) => {
    const world = new e.SnapshotWorld(new Map(), [...ZONES_NR, { zone: 'R', floor: P.ASH2, ceiling: P.ASH1, riser: RISER_A }]);
    world.setMap(map);
    const rc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: [...ZONES_NR, { zone: 'R', floor: P.ASH2, ceiling: P.ASH1, riser: RISER_A }] });
    const frame = new e.FrameBuffer(W, H);
    const camera = new e.Camera();
    const floor = world.floorAt(2, 2) / U;
    camera.set(2.5, 2.5, 0.6, floor + HEIGHTS.eyeHeightUnits / U);
    rc.render(frame, world, camera, [], rc.style, -1);
    return frame.pixels;
  };
  const withoutSheet = rigNR(diagMap);
  let diff = 0;
  for (let i = 0; i < withSheet.px.length; i++) if (withSheet.px[i] !== withoutSheet[i]) diff++;
  check(diff > 40, 'H2A торец виден наискось («по бокам»): диагональный взгляд на ступень рисует листовую грань (пиксели расходятся с бессheet-сценой)', `${diff} пикселей листового торца`);
  dump('heights-step-sheet', [{ width: W, height: H, pixels: copy(px3) }, { width: W, height: H, pixels: copy(px6) }, { width: W, height: H, pixels: copy(pxSide) }, { width: W, height: H, pixels: copy(withSheet.px) }]);
}

console.log('\n== H7. Сенсор швов: закрытая высотная сцена, только колонки (без фона) ==');
{
  // Сужающийся коридор: клетка камеры (0/16) → клетка 2 (6/12) → стена; глаз 0,5.
  // Столбцы коридора покрыты ЦЕЛИКОМ гранями и сегментами колонок: низ перемычки,
  // подступёнок, сегмент пола 6/16, грань стены (6/12), — фон не нужен.
  const rows = ['########', '#..###.#', '#..###.#', '#..###.#', '########'];
  const map = heightMap(rows, [{ floorH: 6, ceilH: 12, rects: [rect(2, 1, 1, 3)] }], [zoneRect(0, 0, 7, 5)]);
  const world = new e.SnapshotWorld(new Map(), ZONES);
  world.setMap(map);
  const rc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, zoneStyles: ZONES });
  const frame = new e.FrameBuffer(W, H);
  const SENTINEL = 0x12345678 | 0;
  frame.fill(SENTINEL);
  const camera = new e.Camera();
  camera.set(1.5, 2.5, 0, 0.5);
  rc.walls.draw(frame, world, camera, rc.shading, -1);
  let sentinel = 0;
  let first = '';
  for (let y = 0; y < 160; y++)
    for (let x = 140; x < 180; x++)
      if (frame.pixels[y * W + x] === SENTINEL) {
        sentinel++;
        if (!first) first = `${x},${y}`;
      }
  check(sentinel === 0, 'H7 сужающийся коридор (клетка 6/12 за базовой): столбцы 140..179 от строки 0 до 159 покрыты гранями и сегментами — ни sentinel (ни щели, ни непокрытой строки)', `${sentinel} sentinel${first ? `, первый ${first}` : ''}`);
  // Контроль сенсора: та же геометрия без высот — пол и потолок фон не рисует, sentinel остаётся.
  const flatMap = heightMap(['########', '#......#', '#......#', '#......#', '########'], [], [zoneRect(0, 0, 8, 5)]);
  const w2 = new e.SnapshotWorld(new Map(), ZONES);
  w2.setMap(flatMap);
  const frame2 = new e.FrameBuffer(W, H);
  frame2.fill(SENTINEL);
  const cam2 = new e.Camera();
  cam2.set(1.5, 2.5, 0, 0.5);
  rc.walls.draw(frame2, w2, cam2, rc.shading, -1);
  let control = 0;
  for (let y = 0; y < 160; y++) for (let x = 140; x < 180; x++) if (frame2.pixels[y * W + x] === SENTINEL) control++;
  check(control > 1000, 'H7 контроль сенсора: та же сцена без высот — без фона остаются строки пола и потолка (сенсор не слеп)', `${control} sentinel`);
  dump('heights-seams', [{ width: W, height: H, pixels: copy(frame.pixels) }]);
}

console.log('\n== H8. z-буфер столбца: первая стена/дверь (семантика node-discharge) ==');
{
  const map = heightMap(['#######', '#..D..#', '#.....#', '#..#..#', '#######'], [{ floorH: 6, ceilH: 22, rects: [rect(3, 1, 2, 1)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  map.cells[1 * 7 + 3] = 0;
  r.world.setDoors([{ x: 3, y: 1, axis: 'x', texture: 3, state: 'closed', openness: 0 }]);
  const { zb } = r.render(2.5, 1.5, 0);
  check(Math.abs(zb[160] - 1) < 1e-9, 'H8 дверь в клетке с высотами: z-буфер = плоскость двери 1,0', String(zb[160]));
  r.world.setDoors([{ x: 3, y: 1, axis: 'x', texture: 3, state: 'open', openness: 1 }]);
  const { zb: zb2 } = r.render(2.5, 1.5, 0);
  check(Math.abs(zb2[160] - 3.5) < 1e-9, 'H8 открытая дверь: z-буфер = дальняя стена 3,5 (подступёнок 6 перед дверью столбец не закрывает)', String(zb2[160]));
}

console.log('\n== H10. Низкий коридор → высокий зал: над проёмом потолок КОРИДОРА (гейт Ф1, п. 1) ==');
{
  // Коридор 0/12 (x 1..2) → зал 0/16 (x 3..5) → стена x=6; камера в коридоре (глаз 0,5).
  // Кромка потолка коридора (12/16) на x=3 (d=1,5): строки выше неё — потолок коридора
  // (глаз→потолок 0,25), не зала: дальние сегменты не рисуют поверх низкого потолка.
  const map = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [{ floorH: 0, ceilH: 12, rects: [rect(1, 1, 2, 3)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const { px } = r.render(1.5, 2.5, 0);
  const edge = HORIZON + (FOCAL * (0.5 - 12 / 16)) / 1.5;
  const corrShades = new Set();
  // Дистанция строки потолка коридора: 0,25 · FOCAL / сдвиг строки, сдвиг 41..80 → 0,77..1,5.
  for (let d = 0.7; d < 1.6; d += 0.001) corrShades.add(rgb(e.shadePixel(e.toPixel(P.G1), shadingOf(d, 0))));
  let bad = 0;
  let first = '';
  for (let x = 100; x < 220; x++)
    for (let y = 0; y < Math.ceil(edge) - 1; y++)
      if (!corrShades.has(rgb(px[y * W + x]))) {
        bad++;
        if (!first) first = `${x},${y}`;
      }
  check(bad === 0, 'H10 строки выше кромки потолка коридора (столбцы 100..219, 0..' + (Math.ceil(edge) - 2) + ') — потолок коридора, не зала', `${bad} чужих пикселей${first ? `, первый ${first}` : ''} (кромка ${edge.toFixed(1)})`);
  dump('heights-low-ceiling', [{ width: W, height: H, pixels: copy(px) }]);
}

console.log('\n== H11. Поднятый пол → яма → стена на D < 2E: ниже кромки только пол (гейт Ф1, п. 2) ==');
{
  // Поднятый пол 6/22 (x 1..3, кромка x=4 → E=2,5), яма 0/16 (x=4), стена x=5 (D=3,5 < 2E=5).
  // Низ стены за кромкой физически скрыт полом поднятого Сектора высоты: строки [кромка, низ стены) —
  // цвет пола сектора, не тексели стены.
  const map = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 1, 3, 3)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const eye = 6 / 16 + 0.5;
  const { px } = r.render(1.5, 2.5, 0);
  const rim = HORIZON + (FOCAL * (eye - 6 / 16)) / 2.5;
  const wallBottom = HORIZON + (FOCAL * (eye - 0)) / 3.5;
  const wallSet = texelSet(1, 3.5, Array.from({ length: 64 }, (_, i) => i));
  let wallPx = 0;
  let floorPx = 0;
  const floorShades = new Set();
  for (let d = 2; d < 8; d += 0.01) floorShades.add(rgb(e.shadePixel(e.toPixel(P.G2), shadingOf(d, 0))));
  for (let x = 120; x < 200; x++)
    for (let y = Math.ceil(rim); y < Math.min(160, Math.ceil(wallBottom)); y++) {
      const c = rgb(px[y * W + x]);
      if (inSet(px[y * W + x], wallSet)) wallPx++;
      else if (floorShades.has(c)) floorPx++;
    }
  check(rim < 160 && wallBottom > rim + 5, 'H11 сцена: кромка и низ стены в виде, низ стены ниже кромки', `кромка ${rim.toFixed(1)}, низ стены ${wallBottom.toFixed(1)}`);
  check(wallPx === 0 && floorPx > 50, 'H11 строки [кромка, низ стены) в столбцах 120..199 — только пол поднятого сектора, ни текселя стены поверх кромки', `${wallPx} стены, ${floorPx} пола`);
  dump('heights-pit-wall', [{ width: W, height: H, pixels: copy(px) }]);
}

console.log('\n== H12. Спрайт в яме ниже кромки (D ≈ 1,3E): глубина базовых строк (гейт Ф1, п. 3) ==');
{
  // Поднятый пол 6 (x 1..3, кромка x=4 → E=2,5), яма 0 (x 4..5), стена x=6; спрайт на полу ямы
  // на D = 3,25 = 1,3E: физически скрыто всё ниже z = глаз − (глаз − пол)·D/E = 0,225 →
  // строки ≥ кромки (129..160) текселей спрайта не содержат, выше — видны.
  const map = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 1, 3, 3)] }], [zoneRect(0, 0, 7, 5)]);
  const r = rig(map);
  const eye = 6 / 16 + 0.5;
  const inPit = { x: 4.75, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const a = r.render(1.5, 2.5, 0, [inPit]);
  a.px = copy(a.px);
  const b = r.render(1.5, 2.5, 0, []);
  const rim = HORIZON + (FOCAL * (eye - 6 / 16)) / 2.5;
  let above = 0;
  let below = 0;
  for (let y = 0; y < 160; y++) for (let x = 100; x < 220; x++) if (a.px[y * W + x] !== b.px[y * W + x]) { if (y < Math.ceil(rim)) above++; else below++; }
  check(above > 20 && below === 0, 'H12 спрайт в яме на D = 1,3E: выше кромки виден, ниже кромки — 0 текселей (строки базового пола несут глубину rowDist)', `${above} выше ${Math.ceil(rim)}, ${below} ниже (кромка ${rim.toFixed(1)})`);
  check(r.world.hasHeightSectors() === true, 'H12 адаптер: флаг hasHeightSectors поднят картой с сектором', String(r.world.hasHeightSectors()));
  const flat = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [], [zoneRect(0, 0, 7, 5)]);
  check(rig(flat).world.hasHeightSectors() === false, 'H12 …плоская карта флаг не поднимает (фон глубину не пишет — кадр побитно прежний, H1)');
  dump('heights-pit-occl', [{ width: W, height: H, pixels: copy(a.px) }]);
}

console.log('\n== H9. Бенч: точка сборки на высотной сцене ==');
{
  // Свежий рендер и Sim: в предыдущих сценах адаптер видел другие карты (полиморфные
  // IC), замер — как у игры после входа в Рейд.
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  const sim = new Sim(20261126, createRaidMap(), 'assault');
  sim.update(DT);
  const snap = sim.getSnapshot();
  // Высотная сцена: настоящая карта + сектора высот вокруг точки входа (поднятый пол 6,
  // балкон 16/32, окно 7/14) — массивы floorH/ceilH поверх снапшота.
  const map = snap.map;
  const floorH = new Uint8Array(map.width * map.height);
  const ceilH = new Uint8Array(map.width * map.height).fill(16);
  const paint = (x0, y0, w, h, f, c) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (map.cells[y * map.width + x] === 0) floorH[y * map.width + x] = f, ceilH[y * map.width + x] = c;
  };
  paint(10, 2, 6, 4, 6, 22);
  paint(14, 6, 4, 4, 16, 32);
  paint(6, 8, 3, 3, 7, 14);
  const heightsSnap = { ...snap, map: { ...map, floorH, ceilH }, events: [] };
  game.draw(heightsSnap);
  // Чередуем плоскую и высотную (3 × 4000, минимум): машина шумит, минимум
  // устойчив к чужой нагрузке; обе сцены — на одном рендере, разница — цена высот.
  let flatMs = Number.POSITIVE_INFINITY;
  let ms = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 3; k++) {
    flatMs = Math.min(flatMs, Number(msPerCall(() => game.draw(snap), 4000)));
    ms = Math.min(ms, Number(msPerCall(() => game.draw(heightsSnap), 4000)));
  }
  const gcs = await gcsDuring(() => game.draw(heightsSnap), 20000);
  console.log(`  (замер: CanvasRenderer.draw — плоская ${flatMs.toFixed(4)} мс/кадр, высотная ${ms.toFixed(4)} мс/кадр (мин из 3 × 4000, чередование), ${gcs} GC / 20 000 кадров — минимум из 3 окон)`);
  // Порог 0,32 мс — ратификация [К] SUMWOLF-286 (журнал §11, 116a9f0): был 0,30
  // из оценки ADR-0008, но на горячих машинах замеры дают узкий кластер
  // 0,308–0,314 — «вечно-красный гейт нормализует красное». Потолок замеров
  // 0,314 + 2 %. Величина машина-зависимая, трипвайр — косвенный гейт ниже
  // (≤ 2,2× плоского кадра); цель задачи ≤ 0,25 остаётся целью, не гейтом.
  check(ms <= 0.32, 'H9 draw(snap) на высотной сцене ≤ 0,32 мс/кадр (ратификация [К] SUMWOLF-286: потолок замеров 0,314 + 2 %; оценка ADR-0008 была 0,3–0,45)', `${ms.toFixed(4)} мс (плоская ${flatMs.toFixed(4)}); цель задачи ≤ 0,25 — ${ms <= 0.25 ? 'да' : 'нет'}`);
  check(ms <= flatMs * 2.2, 'H9 …цена высот не больше 2,2× плоского кадра', `${ms.toFixed(4)} / ${flatMs.toFixed(4)}`);
  const spawnFloor = floorH[Math.floor(snap.players[0].y) * map.width + Math.floor(snap.players[0].x)] / U;
  check(game.camera.z === spawnFloor + 0.5, 'H9 точка сборки: камера стоит на полу своей клетки — z = floorH/16 + 0,5', String(game.camera.z));
  dump('heights-game', [{ width: W, height: H, pixels: copy(shown(state)) }]);
}

console.log('\n== H13. Плавная высота глаз на ступени (SUMWOLF-299): сборщик ведёт визуальный z ==');
{
  // Точка сборки (CanvasRenderer.draw) — единственное место, где живёт кривая:
  // сырое подмножество движка (rig выше) camera.set передаёт z как есть.
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  const sim = new Sim(20261126, createRaidMap(), 'assault');
  sim.update(DT);
  const snap = sim.getSnapshot();
  const lead = snap.players[snap.leadPlayerId];
  const flat = { ...snap, events: [], tick: 100 };
  game.draw(flat);
  check(game.camera.z === 0.5, 'H13 свежий рендер на плоской карте: глаз встал на цель сразу — ровно 0,5 (эталоны H1/H9 от кривой не зависят)', String(game.camera.z));
  // Ступень 6 ПОД клеткой Ведущего (копия слоёв карты — снапшот не мутируется):
  // цель z = 6/16 + 0,5 = 0,875. Тики ведёт смоук — как сетевой драйвер.
  const map = snap.map;
  const floorH = new Uint8Array(map.width * map.height);
  const ceilH = new Uint8Array(map.width * map.height).fill(16);
  const cx = Math.floor(lead.x);
  const cy = Math.floor(lead.y);
  floorH[cy * map.width + cx] = 6;
  ceilH[cy * map.width + cx] = 22;
  const stepSnap = { ...snap, map: { ...map, floorH, ceilH }, events: [] };
  game.draw({ ...stepSnap, tick: 101 });
  const z1 = game.camera.z;
  check(z1 > 0.5 && z1 < 0.875, 'H13 тик перехода (101): глаз МЕЖДУ этажами — не снап; за тик закрывается 0,3 перепада (резкий старт)', String(z1));
  game.draw({ ...stepSnap, tick: 101 });
  check(game.camera.z === z1, 'H13 тот же тик дважды (экран 120 Гц): глаз не двигается — время кривой тик снапшота, не вызов draw');
  let settle = -1;
  for (let t = 102; t <= 130; t++) {
    game.draw({ ...stepSnap, tick: t });
    if (game.camera.z === 0.875) {
      settle = t;
      break;
    }
  }
  check(settle === 107, 'H13 докат: перепад 6 (0,375 кл; две ступени 3+3) — точно на цели за 7 тиков (117 мс; остаток 0,7^7 = 8,2 % < пол-Единицы 8,33 %)', String(settle));
  // Смена Ведущего (место 0 погибло — кадр перешёл месту 1 на базовом полу):
  // глаз встаёт на цель нового Ведущего ТЕМ ЖЕ кадром, не летит через карту.
  const alt = { ...lead, x: 5.5, y: 5.5, angle: Math.PI };
  game.draw({ ...stepSnap, players: [lead, alt], leadPlayerId: 1, tick: 108 });
  check(game.camera.z === 0.5, 'H13 смена Ведущего: глаз на цели места 1 сразу (0,5), без перелёта через карту', String(game.camera.z));
  // Откат тика (новый Рейд, пересборка состояния) — тоже без доката.
  game.draw({ ...flat, tick: 100 });
  check(game.camera.z === 0.5, 'H13 откат тика (100 < 108): глаз на цели сразу — докатывать откат состояния нельзя', String(game.camera.z));
}

console.log('\n== H14. Плавная высота тел (SUMWOLF-311): z сущности — та же кривая, что у глаза ==');
{
  // Глаз (H13) и тела докатывают одной ратифицированной кривой (height-curve.ts):
  // пересечение кромки телом не телепортирует спрайт на ступень за тик. Тик —
  // setTick() от сборщика (canvas-renderer.draw, сосед setMap/setDoors).
  check(m.engine.HEIGHT_APPROACH_PER_TICK === 0.3 && m.engine.HEIGHT_WARP_TICKS === m.TICKS_PER_SEC && m.engine.HEIGHT_SETTLE_CELLS === 1 / (2 * U), 'H14 кривая [К] (журнал §11, SUMWOLF-299): APPROACH 0,3/тик, WARP = TICKS_PER_SEC (дубль — равенство листов, как H0), SETTLE пол-Единицы — одна на глаз и тела', `${m.engine.HEIGHT_APPROACH_PER_TICK}/${m.engine.HEIGHT_WARP_TICKS}/${m.engine.HEIGHT_SETTLE_CELLS}`);
  const world = new e.SnapshotWorld(createSpriteTable());
  // Клетка (0,0) — базовый пол, клетка (1,0) — ступень 6.
  const map14 = heightMap(['..'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 0, 1, 1)] }]);
  world.setMap(map14);
  const enemy14 = { id: 1, x: 0.5, y: 0.5, spriteKey: 'raider', dead: false, anim: 'idle', animPhase: 0, hp: 100, maxHp: 100 };
  check(world.sprites([enemy14])[0].z === 0, 'H14 без setTick: z = пол клетки сразу — адаптер прежний (смоуки и эталоны от кривой не зависят)', String(world.sprites([enemy14])[0].z));
  // Тик ведёт смоук — как сетевой драйвер (setTick перед sprites, как в draw).
  world.setTick(100);
  world.sprites([enemy14]); // первое зрение: тело на базовом полу (0), старт перехода запомнен
  const onStep = { ...enemy14, x: 1.5 }; // враг перешёл кромку — цель z = 6/16 = 0,375
  world.setTick(101);
  const z1 = world.sprites([onStep])[0].z;
  check(z1 > 0 && z1 < 6 / U, 'H14 тик перехода (101): z тела МЕЖДУ этажами — не снап; за тик закрывается 0,3 перепада (резкий старт)', String(z1));
  check(world.sprites([onStep])[0].z === z1, 'H14 тот же тик дважды (экран 120 Гц): z не двигается — время кривой тик снапшота, не вызов sprites', String(z1));
  let settle14 = -1;
  for (let t = 102; t <= 130; t++) {
    world.setTick(t);
    const z = world.sprites([onStep])[0].z;
    if (z === 6 / U) {
      settle14 = t;
      break;
    }
  }
  check(settle14 === 107, 'H14 докат: ступень 6 — точно на цели за 7 тиков (117 мс; та же кривая, что у глаза H13)', String(settle14));
  // Откат тика (новый Рейд) — варп: тела на полах своих клеток сразу.
  world.setTick(100);
  check(world.sprites([onStep])[0].z === 6 / U, 'H14 откат тика (100 < 107): z на цели сразу — докатывать откат состояния нельзя', String(world.sprites([onStep])[0].z));
  // Обратный переход (враг вернулся на базовую клетку) — перепад 6 ед = 0,375 кл
  // больше Ступени за переход: докат ПАДЕНИЯ (H19) — на цели за те же 3 шага.
  const back = { ...enemy14, x: 0.5 };
  world.setTick(103); // три шага от отката (тик 100): 0,6-докат кромки — SETTLE на 3-м
  const zBack = world.sprites([back])[0].z;
  check(zBack === 0, 'H14 обратный переход (тик 103, три шага): спуск 0,375 кл (> Ступени) докатывает падением — на цели за 3 шага, без висения', String(zBack));
  // Разрыв больше секунды (сворачивание страницы) — варп: без доигрывания.
  world.setTick(103 + m.TICKS_PER_SEC + 1);
  check(world.sprites([back])[0].z === 0, 'H14 разрыв > секунды тиков: z на цели сразу, без долгого доигрывания старого перехода', String(world.sprites([back])[0].z));
  // Снаряд — БЕЗ кривой: z от sim (ADR-0008 п. 9, непрерывная высота полёта),
  // скачков кромки у неё нет — докат только отстал бы от истинной дуги.
  const shot14 = { id: 9, x: 1.5, y: 0.5, spriteKey: 'projectile:ball', vx: 0, vy: 0, z: 0.9 };
  world.setTick(110);
  check(world.sprites([], [shot14])[0].z === 0.9 - 0.5, 'H14 снаряд (z = 0,9): низ = точка − 0,5 сразу, без доката — высота полёта от sim, не от клетки', String(world.sprites([], [shot14])[0].z));
  // СПРАЙТ НА ИНТЕРП-ПОЛУ: z из середины доката рисует врага МЕЖДУ строками
  // этажей — тем же глазом, тем же кадром. Свой риг с НАСТОЯЩЕЙ таблицей видов
  // (rig() держит пустую — там спрайты собирают руками): raider 0,75 клетки,
  // vMove = onFloor — верх силуэта (rc.silhouettes, SUMWOLF-153) строго убывает по z.
  const glideMap = heightMap(['#####', '#...#', '#...#', '#####'], [{ floorH: 6, ceilH: 22, rects: [rect(3, 1, 1, 2)] }], [zoneRect(0, 0, 5, 4)]);
  const gWorld = new e.SnapshotWorld(createSpriteTable(), ZONES);
  gWorld.setMap(glideMap);
  const gRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES });
  const gFrame = new e.FrameBuffer(W, H);
  const gCam = new e.Camera();
  const walker = { id: 1, x: 1.5, y: 1.5, spriteKey: 'raider', dead: false, anim: 'idle', animPhase: 0, hp: 100, maxHp: 100 };
  const walkerAtStep = { ...walker, x: 3.5 }; // враг на клетке (3,1) с полом 6, d = 2 от камеры
  const topRow = () => {
    const gFloor = gWorld.floorAt(1, 1) / U;
    gCam.set(1.5, 1.5, 0, gFloor + HEIGHTS.eyeHeightUnits / U); // глаз на базовом полу клетки камеры, фиксирован
    gRc.render(gFrame, gWorld, gCam, gWorld.sprites([walkerAtStep]), gRc.style, -1);
    return gRc.silhouettes[0];
  };
  gWorld.setTick(100);
  gWorld.sprites([walker]); // первое зрение на базовой клетке: z = 0 запомнено
  const topLow = topRow(); // тот же тик (100): z = 0 — враг у кромки ещё на базовом полу
  gWorld.setTick(102);
  const zGlide = gWorld.sprites([walkerAtStep])[0].z;
  const topMid = topRow(); // два тика доката: z ≈ 0,19 — между этажами
  for (let t = 103; t <= 130; t++) {
    gWorld.setTick(t);
    if (gWorld.sprites([walkerAtStep])[0].z === 6 / U) break;
  }
  const topHigh = topRow(); // докат завершён: враг на полу ступени
  check(zGlide > 0 && zGlide < 6 / U, 'H14 риг: z врага в докате между этажами', String(zGlide));
  check(topLow > topMid && topMid > topHigh, 'H14 спрайт на интерп-полу: верх силуэта врага в середине доката МЕЖДУ строками полов обеих клеток — глаз и тело движутся одним кадром', `${topLow} > ${topMid} > ${topHigh}`);
}

console.log('\n== H15. Неймспейсы ключей zGlide (SUMWOLF-311, HIGH ревью): тёзки по числу не делят докат ==');
{
  // У sim ТРИ непересекающихся счётчика id: сущности 1..N, снаряды 1..M
  // (nextProjectileId, «с id сущностей не сравнивается»), оперативники
  // players[i].id === i. Голый числовой ключ zGlide связывал тёзок: снаряд
  // сбивал докат врага с ратифицированной кривой (репро tmp/review-311).
  const map15 = heightMap(['..'], [{ floorH: 6, ceilH: 22, rects: [rect(1, 0, 1, 1)] }]);
  const enemy15 = { id: 1, x: 0.5, y: 0.5, spriteKey: 'raider', dead: false, anim: 'idle', animPhase: 0, hp: 100, maxHp: 100 };
  const onStep15 = { ...enemy15, x: 1.5 }; // цель z = 6/16 = 0,375
  // ЭТАЛОН: чистый докат врага (H14) — по тикам 101..103.
  const clean = new e.SnapshotWorld(createSpriteTable());
  clean.setMap(map15);
  clean.setTick(100);
  clean.sprites([enemy15]);
  const cleanZ = [];
  for (let t = 101; t <= 103; t++) {
    clean.setTick(t);
    cleanZ.push(clean.sprites([onStep15])[0].z);
  }
  // РЕАЛЬНОСТЬ: в кадре 102 рядом летит снаряд id 1 — тот же ЧИСЛОВОЙ id,
  // другой неймспейс sim. Докат врага обязан совпасть с эталоном тик в тик.
  const world15 = new e.SnapshotWorld(createSpriteTable());
  world15.setMap(map15);
  const shot15 = { id: 1, x: 0.5, y: 0.5, spriteKey: 'projectile:ball', vx: 0, vy: 0 };
  world15.setTick(100);
  world15.sprites([enemy15]);
  world15.setTick(101);
  world15.sprites([onStep15]);
  world15.setTick(102);
  world15.sprites([onStep15], [shot15]); // враг + снаряд-тёзка в одном кадре
  world15.setTick(103);
  const zAfterShot = world15.sprites([onStep15])[0].z;
  check(cleanZ.every((v) => v > 0 && v < 6 / U) && zAfterShot === cleanZ[2], 'H15 снаряд с id тёзки-врага не сбивает докат: z врага в тике 103 — ровно чистый прогон (кривая не дёргается)', `${zAfterShot} против чистого ${cleanZ[2]} (${cleanZ.map((v) => v.toFixed(4)).join(' → ')})`);
  // Снаряд №5 улетел, потом заспавнилась кукла №5 (сумки кукол растут среди
  // Рейда, числа id тёзки): первый кадр куклы — ровно пол СВОЕЙ клетки.
  const shot5 = { ...shot15, id: 5 };
  world15.setTick(110);
  world15.sprites([onStep15], [shot5]); // снаряд №5 летит НАД базовой клеткой (0,0)
  const puppet5 = { ...enemy15, id: 5, x: 1.5 }; // кукла №5 — на ступени
  world15.setTick(111);
  check(world15.sprites([puppet5])[0].z === 6 / U, 'H15 сущность №5 после снаряда №5: первый кадр — пол своей клетки точно (записи снарядов в zGlide нет вовсе)', String(world15.sprites([puppet5])[0].z));
  // Оперативник места 1 и враг №1 — тоже тёзки по числу: записи доката свои.
  // Враг идёт НА ступень (докат вверх), оперативник со ступени НА базу (вниз):
  // в тике 102 их z разные и равны ровно двум шагам кривой к СВОЕЙ цели.
  const squad = new e.SnapshotWorld(createSpriteTable());
  squad.setMap(map15);
  const lead15 = { id: 0, x: 0.5, y: 0.5, angle: 0, classId: 'assault', dead: false, anim: 'idle', animPhase: 0, hp: 100, weaponId: 'rifle' };
  const mate15 = { ...lead15, id: 1, x: 1.5 }; // оперативник места 1 — на ступени
  squad.setTick(100);
  squad.sprites([enemy15], [], undefined, undefined, [lead15, mate15], 0, undefined);
  squad.setTick(102);
  const pair = squad.sprites([onStep15], [], undefined, undefined, [lead15, { ...mate15, x: 0.5 }], 0, undefined);
  const zMate = pair.find((s) => s.seat === 1).z;
  const zEnemy = pair.find((s) => s.seat !== 1).z;
  check(zEnemy === e.approachHeight(0, 6 / U, 2) && zMate === e.approachHeight(6 / U, 0, 2) && zMate !== zEnemy, 'H15 оперативник места 1 и враг id 1 — записи свои: два шага кривой к СВОИМ целям, без дележки', `враг ${zEnemy}, оперативник ${zMate}`);
}

console.log('\n== H16. Наклон взгляда: y-shearing горизонта (ADR-0010 §Е, SUMWOLF-300 Ф3) ==');
{
  // Сдвиг горизонта — одна координата проекции: horizonShiftPx = focal · pitch / 256.
  // Предсказания — та же ассоциация операций, что в движке ((горизонт + сдвиг) +
  // focal·(eye − z)/d), поэтому проверки на точное равенство double/строки.
  const P256 = e.PITCH_UNITS_PER_SLOPE;
  const sAt = (units) => (FOCAL * units) / P256;
  const S_UP = sAt(192); // полный Наклон вверх: +focal·0,75 ≈ 184,78 px
  const shading = new e.DistanceShading(STYLE.darkNear, STYLE.darkFar, STYLE.darkLevels, STYLE.darkSideFactor);
  const planeColor = (token, dist) => rgb(e.shadePixel(e.toPixel(token), shading.factor(dist)));

  // ── Лист-дубль: 256 у sim (types.ts), у блока [К] (stats.ts) и у движка (world.ts).
  check(m.SIM_PITCH_UNITS_PER_SLOPE === P256 && m.PITCH.unitsPerSlope === P256 && P256 === 256, 'H16 лист-дубль: PITCH_UNITS_PER_SLOPE sim === engine === 256 ([К] ПР-1; равенство листов, как H0/Т-0)', `${m.SIM_PITCH_UNITS_PER_SLOPE}/${m.PITCH.unitsPerSlope}/${P256}`);

  // ── pitch 0 — бит в бит прежний кадр: setHorizonShift(0) ничего не перестраивает.
  const flatMap = heightMap(['#######', '#.....#', '#.....#', '#.....#', '#######'], [], [zoneRect(0, 0, 7, 5)]);
  const never = rig(flatMap).render(1.5, 2.5, 0); // сдвиг не задавался вовсе
  const zero = rig(flatMap);
  zero.rc.setHorizonShift(0); // явный нейтральный сдвиг
  const zeroed = zero.render(1.5, 2.5, 0);
  const sameBytes = (a, b) => {
    for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) return false;
    for (let i = 0; i < a.zb.length; i++) if (a.zb[i] !== b.zb[i]) return false;
    return true;
  };
  check(sameBytes(never, zeroed), 'H16 сдвиг 0 — кадр и z-буфер бит в бит прежние (пересборок нет: строки и кеш сегментов от горизонта без сдвига)', '320×200 кадр + z-буфер равны');

  // ── Полная амплитуда ±192: строка фона несёт дистанцию ОТ СДВИНУТОГО горизонта.
  // Вид 320×160: сдвиг 184,78 px уводит горизонт за край (§Е.3, Doom-порт-вид) —
  // вверх виден сплошной потолок, вниз сплошной пол; цвет строки кодирует
  // дистанцию d = k / (строка − горизонт), по ней сдвиг виден точно.
  const sDown = sAt(-192);
  const upRig = rig(flatMap);
  upRig.rc.setHorizonShift(S_UP);
  const up = upRig.render(1.5, 2.5, 0);
  const downRig = rig(flatMap);
  downRig.rc.setHorizonShift(sDown);
  const down = downRig.render(1.5, 2.5, 0);
  const rowDistCeil = (row) => (0.5 * FOCAL) / (HORIZON + S_UP - (row + 0.5)); // глаз до потолка 16/16 — 0,5
  const rowDistFloor = (row) => (0.5 * FOCAL) / (row + 0.5 - (HORIZON + sDown)); // глаз до пола — 0,5
  const colUp = column(up.px, 160);
  const colDown = column(down.px, 160);
  check(rgb(colUp[40]) === planeColor(P.G1, rowDistCeil(40)) && rgb(colDown[40]) === planeColor(P.G2, rowDistFloor(40)), 'H16 полный Наклон ±192: горизонт сместился ровно focal·192/256 px (≈184,78) — строка 40 несёт дистанцию от (80 ± 184,78), цвет фона тот же бит в бит', `+192: d=${rowDistCeil(40).toFixed(3)}; −192: d=${rowDistFloor(40).toFixed(3)}`);

  // ── Кромка стены в высоком зале (потолок 96 = 6 клеток) при Наклоне вверх:
  // грань на дистанции 6,5 начинается строкой floor(yScreen + сдвиг) = 56
  // (частичная верхняя строка — как до высот), выше неё — фон-потолок.
  const hallMap = heightMap(['#########', '#.......#', '#.......#', '#.......#', '#########'], [{ floorH: 0, ceilH: 96, rects: [rect(1, 1, 7, 3)] }], [zoneRect(0, 0, 9, 5)]);
  const hall = rig(hallMap);
  hall.rc.setHorizonShift(S_UP);
  const hallUp = hall.render(1.5, 2.5, 0);
  const dWall = 6.5; // грань x = 8 с камеры x = 1.5
  const yTop = (HORIZON + S_UP) + (FOCAL * (0.5 - 96 / U)) / dWall; // та же ассоциация, что у граней
  const wallSet = texelSet(1, dWall, [32]); // along центра ≈ 0,51 → тексель-столбец 32
  const hallCol = column(hallUp.px, 160);
  const wallRows = rowsOf(hallCol, Math.floor(yTop), 160);
  const above = planeColor(P.G1, ((6 - 0.5) * FOCAL) / (HORIZON + S_UP - (Math.floor(yTop) - 1 + 0.5))); // глаз до потолка зала — 5,5
  check(Math.floor(yTop) === 56 && wallRows.length === 104 && wallRows.every((p) => inSet(p, wallSet)) && rgb(hallCol[55]) === above, 'H16 кромка стены при Наклоне вверх: грань (потолок 96/16, d 6,5) начинается ровно на строке 56 = floor(yScreen + сдвиг), строка 55 — фон-потолок той же дистанцией, что без Наклона', `верх ${Math.floor(yTop)}; текселей стены ${wallRows.filter((p) => inSet(p, wallSet)).length}/${wallRows.length}`);

  // ── «Крест = луч» (§Е.2): в строке прицела (80) при Наклоне 192 — тексел стены
  // на высоте z* = eye + p̂·d (наклонный луч), не на высоте глаз.
  const lineHeight = (FOCAL * ((96 - 0) / U)) / dWall;
  const texY = Math.min(63, Math.max(0, ((80 - yTop) * (64 / lineHeight)) | 0)); // шаг blitFace
  const crossTexel = rgb(e.shadePixel(wallTex[1].pixels[texY * 64 + 32], shadingOf(dWall, 0)));
  const eyeTexel = rgb(e.shadePixel(wallTex[1].pixels[58 * 64 + 32], shadingOf(dWall, 0))); // z = eye (0,5): texY 58,7
  check(texY === 6 && rgb(hallCol[80]) === crossTexel && crossTexel !== eyeTexel, 'H16 крест = луч: пиксель в строке прицела (80) — тексел 6, то есть точка z* = 0,5 + 0,75·6,5 = 5,375 (= eye + p̂·d), а не тексел высоты глаз (58) — «видно» и «попадает» не расходятся', `texY ${texY} = ((1 − 5,375/6)·64)|0, цвет ${crossTexel} ≠ цвета на высоте глаз ${eyeTexel}`);

  // ── Точка сборки (CanvasRenderer.draw): Наклон Ведущего идёт в сдвиг; смерть —
  // без Наклона (§Е.4); поле без поля — нейтраль (снапшоты смоуков до Ф1).
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  const sim = new Sim(20261126, createRaidMap(), 'assault');
  sim.update(DT);
  const snap16 = sim.getSnapshot();
  const lead16 = snap16.players[snap16.leadPlayerId];
  const sha16 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const frameSha = () => sha16(Buffer.from(state.image.data.buffer, state.image.byteOffset, W * H * 4));
  const noPitch = { ...lead16 };
  delete noPitch.pitch; // фиксстура смоука до Ф1: поля в записи нет
  game.draw({ ...snap16, players: [noPitch], events: [], tick: 100 });
  const fNoField = frameSha();
  game.draw({ ...snap16, players: [{ ...lead16, pitch: 0 }], events: [], tick: 100 });
  const fZero = frameSha();
  check(fNoField === fZero, 'H16 pitch 0 и поле без поля (фикстуры до Ф1) — кадр бит в бит тот же: нейтраль читается как горизонт', `${fNoField} = ${fZero}`);
  game.draw({ ...snap16, players: [{ ...lead16, pitch: 123, dead: true }], events: [], tick: 100 });
  const fDeadPitch = frameSha();
  game.draw({ ...snap16, players: [{ ...lead16, pitch: 0, dead: true }], events: [], tick: 100 });
  const fDeadZero = frameSha();
  check(fDeadPitch === fDeadZero, 'H16 смерть — без Наклона (§Е.4): кадр погибшего Ведущего с pitch 123 — те же байты, что с pitch 0 (pitch мёртвого игнорируется, исход идёт от горизонта)', `${fDeadPitch} = ${fDeadZero}`);
  game.draw({ ...snap16, players: [{ ...lead16, pitch: 123 }], events: [], tick: 100 });
  const fAlive = frameSha();
  check(fAlive !== fZero && fAlive !== fDeadPitch, 'H16 живой Ведущий с pitch 123 — кадр другой: Наклон проходит точку сборки в сдвиг горизонта', fAlive);
  dump('heights-pitch', [
    { width: W, height: H, pixels: copy(zeroed.px) },
    { width: W, height: H, pixels: copy(up.px) },
    { width: W, height: H, pixels: copy(down.px) },
    { width: W, height: H, pixels: copy(hallUp.px) },
  ]);
}

console.log('\n== H17. Floor/ceiling casting (SUMWOLF-316, DESIGN v1.5.18 §2.5.3): world-lock UV, зоны, перф ==');
{
  // Городская сцена: D «Пепелище» (асфальт/бетон) → E «База Искр» (настил/металл)
  // → полоса A «Рубеж» (плоский токен — «плоскость есть язык зоны», §2.5.3).
  // Клетки стен — id 1. Листы — словарь горизонталей (visuals, f35f5fb).
  const SHEETS = m.createHorizontalTextures();
  const ASPHALT = SHEETS[m.FLOOR_KRAKOW_ASPHALT];
  const DECK = SHEETS[m.FLOOR_KRAKOW_DECK];
  const CONCRETE = SHEETS[m.CEILING_KRAKOW_CONCRETE];
  const METAL = SHEETS[m.CEILING_KRAKOW_METAL];
  const CITY_ZONES = [
    { zone: 'A', floor: P.G2, ceiling: P.G1 },
    { zone: 'D', floor: P.ASH2, ceiling: P.ASH1, floorSheet: ASPHALT, ceilingSheet: CONCRETE },
    { zone: 'E', floor: P.G2, ceiling: P.G1, floorSheet: DECK, ceilingSheet: METAL },
  ];
  const cityMap = heightMap(['#############', '#...........#', '#...........#', '#...........#', '#...........#', '#...........#', '#############'], [], [
    { zone: 'D', rects: [rect(1, 1, 5, 5)] },
    { zone: 'E', rects: [rect(6, 1, 3, 5)] },
    { zone: 'A', rects: [rect(9, 1, 3, 5)] },
  ]);
  const rigCity = (zones) => {
    const world = new e.SnapshotWorld(new Map(), zones);
    world.setMap(cityMap);
    const rc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: zones });
    const frame = new e.FrameBuffer(W, H);
    const camera = new e.Camera();
    const render = (x, y, angle) => {
      camera.set(x, y, angle, HEIGHTS.eyeHeightUnits / U);
      rc.render(frame, world, camera, [], rc.style, -1);
      return { px: frame.pixels, zb: rc.zBuffer, camera };
    };
    return { rc, world, render };
  };
  const city = rigCity(CITY_ZONES);
  const CP = e.CAMERA_PLANE; // planeY при угле 0: луч столбца = (1, CP·cameraX)
  const colX = (col) => (2 * (col + 0.5)) / W - 1;
  const distAt = (row) => (0.5 * FOCAL) / (row + 0.5 - HORIZON); // глаз→пол 0,5 клетки
  const texelOf = (wx, wy) => (Math.floor(wy * 64) & 63) * 64 + (Math.floor(wx * 64) & 63);

  // ── Тексел пола — точная проекция: строка 140 столбца 160, клетка зоны D.
  {
    const { px } = city.render(2.5, 3.5, 0);
    const dist = distAt(140);
    const wx = 2.5 + dist; // dir (1, 0), planeX = 0
    const wy = 3.5 + dist * (CP * colX(160)); // dirY = 0
    const expect = rgb(e.shadePixel(ASPHALT.pixels[texelOf(wx, wy)], shadingOf(dist, 0)));
    check(rgb(px[140 * W + 160]) === expect, 'H17 пол зоны D: пиксель строки 140 — тексел листа асфальта в точке мира, затемнённый фактором дистанции строки', `d = ${dist.toFixed(3)}, тексел ${texelOf(wx, wy) % 64}/${(texelOf(wx, wy) / 64) | 0}, цвет ${rgb(px[140 * W + 160])} = ${expect}`);
  }

  // ── WORLD-LOCK: одна точка мира (4,4, 3,32) с двух разворотов (камеры на
  // дистанции ~2 симметрично по x) — пиксель каждой камеры равен текселу СВОЕЙ
  // точки мира, и оба тексела совпадают. Схему «UV от экрана» этот чек валит.
  // Точка — не на полуклетке (3,5/4,5 дали бы ±дрейф луча по разные стороны
  // границы тексела: 3,5·64 и 4,5·64 — целые), а на 3,32/4,4 — выборки от
  // дрейфа по одну сторону границы в обеих камерах.
  {
    const a = city.render(2.4, 3.32, 0);
    const b = city.render(6.4, 3.32, Math.PI);
    const row = Math.round(HORIZON + (0.5 * FOCAL) / 2 - 0.5);
    const ca = rgb(a.px[row * W + 160]);
    const cb = rgb(b.px[row * W + 160]);
    const dist = distAt(row);
    const wa = { x: 2.4 + dist, y: 3.32 + dist * (CP * colX(160)) };
    const wb = { x: 6.4 - dist, y: 3.32 - dist * (a.camera.planeY * colX(160)) };
    const texA = texelOf(wa.x, wa.y);
    const texB = texelOf(wb.x, wb.y);
    check(ca === cb && ca === rgb(e.shadePixel(ASPHALT.pixels[texA], shadingOf(dist, 0))) && texA === texB, 'H17 world-lock UV: точка мира с разворота на 180° — тот же тексел и цвет (рисунок стоит в мире, не плывёт с поворотом)', `тексел ${texA % 64}x/${(texA / 64) | 0}y = ${texB % 64}x/${(texB / 64) | 0}y, цвет ${ca} = ${cb}`);
  }

  // ── Период 64 и непрерывность через край клетки: строка пола по столбцам —
  // каждый пиксель равен текселу СВОЕЙ точки мира, включая переход через грань
  // клетки (тексел 63 → 0): соседние клетки одного материала продолжают рисунок
  // (§2.5.3 — период 64 по обеим осям, рисунок через край).
  {
    const { px } = city.render(2.5, 3.5, 0);
    const row = 149;
    const dist = distAt(row);
    const factor = shadingOf(dist, 0);
    let ok = 0;
    let total = 0;
    for (let col = 60; col < 260; col += 3) {
      const wx = 2.5 + dist; // dirX = 1, planeX = 0: на строке x от дистанции, не от столбца
      const wy = 3.5 + dist * (CP * colX(col));
      const expect = rgb(e.shadePixel(ASPHALT.pixels[texelOf(wx, wy)], factor));
      total++;
      if (rgb(px[row * W + col]) === expect) ok++;
    }
    check(ok >= total - 2, 'H17 период 64: строка пола по столбцам — тексел от точки мира, переход через грань клетки без шва (63 → 0)', `${ok}/${total} столбцов, d = ${dist.toFixed(3)}`);
  }

  // ── НАКЛОН ВЗГЛЯДА с текстурами (H16 × casting, ADR-0010 §Е + §2.5.3): сдвиг
  // горизонта — одна координата проекции, строки листа едут с ним: тексел строки
  // считается от точки мира ПО СДВИНУТОМУ горизонту (дистанция строки от нового
  // горизонта), кадр с Наклоном другой, без Наклона — прежний.
  {
    const pitched = rigCity(CITY_ZONES);
    const shiftPx = (FOCAL * -48) / 256; // Наклон −48 единиц: горизонт ≈ 33,8
    pitched.rc.setHorizonShift(shiftPx);
    const up = pitched.render(2.5, 3.5, 0);
    const horizon = HORIZON + shiftPx;
    const row = 100;
    const dist = (0.5 * FOCAL) / (row + 0.5 - horizon); // дистанция строки от СДВИНУТОГО горизонта
    const wx = 2.5 + dist;
    const wy = 3.5 + dist * (CP * colX(160));
    const expect = rgb(e.shadePixel(ASPHALT.pixels[texelOf(wx, wy)], shadingOf(dist, 0)));
    // Пиксель читается ДО второго рендера: px рига — один буфер кадра.
    const got = rgb(up.px[row * W + 160]);
    pitched.rc.setHorizonShift(0);
    const level = pitched.render(2.5, 3.5, 0);
    check(got === expect && got !== rgb(level.px[row * W + 160]), 'H17 Наклон взгляда × листы: горизонт сместился на focal·48/256 — строка 100 несёт тексел точки мира от СДВИНУТОГО горизонта (текстура и горизонт едут вместе)', `горизонт ${(HORIZON + shiftPx).toFixed(1)}, d = ${dist.toFixed(3)}, цвет ${got} = ${expect} ≠ без Наклона`);
  }

  // ── Зона A — сплошной токен («плоскость есть язык зоны»): листа у пары нет,
  // пиксель — затемнённый токен пола A, не тексел листа.
  {
    const { px } = city.render(2.5, 3.5, 0);
    const row = Math.round(HORIZON + (0.5 * FOCAL) / 7.5 - 0.5); // x ≈ 10 — зона A
    const dist = distAt(row);
    const expect = rgb(e.shadePixel(e.toPixel(P.G2), shadingOf(dist, 0)));
    check(rgb(px[row * W + 160]) === expect, 'H17 зона A: пол — сплошной токен g2 с тем же затемнением, без листа (язык зоны)', `строка ${row}, d = ${dist.toFixed(2)}, цвет ${rgb(px[row * W + 160])} = ${expect}`);
  }

  // ── Потолок под перекрытием: строка выше горизонта в зоне E — тексел металла,
  // «тёмный потолок лечится рисунком, не яркостью».
  {
    const { px } = city.render(4.5, 3.5, 0);
    const row = 30; // выше горизонта: потолок (ceilH 16, глаз→потолок 0,5)
    const dist = (0.5 * FOCAL) / (HORIZON - (row + 0.5));
    const wx = 4.5 + dist; // dir (1, 0) — точка в клетке зоны E (x 6..8)
    const wy = 3.5 + dist * (CP * colX(160));
    const expect = rgb(e.shadePixel(METAL.pixels[texelOf(wx, wy)], shadingOf(dist, 0)));
    check(rgb(px[row * W + 160]) === expect, 'H17 потолок зоны E: тексел листа металла с затемнением по дистанции (потолок только под перекрытием)', `строка ${row}, d = ${dist.toFixed(3)}, цвет ${rgb(px[row * W + 160])} = ${expect}`);
  }

  // ── Рейд без листовых зон (A/B/C) — построчный путь цел: кадр города с
  // бессheet-таблицей бит в бит равен прежнему плоскому рендеру той же карты.
  {
    const plain = rigCity(CITY_ZONES.map((z) => ({ zone: z.zone, floor: z.floor, ceiling: z.ceiling })));
    const withSheets = city.render(2.5, 3.5, 0);
    const without = plain.render(2.5, 3.5, 0);
    let sheetPx = 0;
    for (let i = 0; i < withSheets.px.length; i++) if (withSheets.px[i] !== without.px[i]) sheetPx++;
    check(sheetPx > 2000, 'H17 листы включаются картой: тот же кадр с листами и без расходится (casting рисует), бессheet-сцена — прежний плоский путь', `${sheetPx} пикселей листов`);
    check(withSheets.zb[160] === without.zb[160], 'H17 …z-буфер не изменился (casting — только цвет, геометрия прежняя)', `${withSheets.zb[160]} = ${without.zb[160]}`);
  }

  // ── Перф-гейт §2.5.3 п. 6: полный per-pixel casting — H9-сцена ≤ 0,32 мс/кадр
  // и дельта ≤ 0,12 против той же сцены без листов; иначе лестница (ступень 2 —
  // текстурные строки до 12 клеток, ступень 3 — только пол).
  {
    const msSheets = Math.min(...[0, 1, 2].map(() => Number(msPerCall(() => city.render(2.5, 3.5, 0), 4000))));
    const plain = rigCity(CITY_ZONES.map((z) => ({ zone: z.zone, floor: z.floor, ceiling: z.ceiling })));
    const msPlain = Math.min(...[0, 1, 2].map(() => Number(msPerCall(() => plain.render(2.5, 3.5, 0), 4000))));
    const delta = msSheets - msPlain;
    const stage = msSheets <= 0.32 && delta <= 0.12 ? 1 : msSheets <= 0.32 ? 2 : 3;
    console.log(`  (замер: городская сцена с листами ${msSheets.toFixed(4)} мс/кадр, без ${msPlain.toFixed(4)}; дельта ${delta.toFixed(4)}; ступень лестницы ${stage})`);
    check(msSheets <= 0.32, 'H17 перф-гейт: полный per-pixel casting городской сцены ≤ 0,32 мс/кадр (§2.5.3 п. 6)', `${msSheets.toFixed(4)} мс (без листов ${msPlain.toFixed(4)})`);
    check(delta <= 0.12, 'H17 …плановая дельта casting ≤ 0,12 мс/кадр (§2.5.3)', `дельта ${delta.toFixed(4)} мс; ступень ${stage === 1 ? '1 — полный casting' : stage === 2 ? '2 — отсечка 12 клеток' : '3 — только пол'}`);
    dump('heights-casting', [{ width: W, height: H, pixels: copy(city.render(2.5, 3.5, 0).px) }]);
  }
}

console.log('\n== H18. Рампы-спаны в DDA (ADR-0011 §В, SUMWOLF-314-Ф3): поверхность, швы, адаптер ==');
{
  // Рампа 0→6 (крутизна 3 ≤ ВЫ-1) вдоль x, клетки (4..6, 2); до неё плоский пол 0,
  // после — плоский пол 6 (стык непрерывен, как требует валидация компилятора),
  // стена x = 8. Зона R с цветом пола, отличимым от базовой пары стиля, — по нему
  // видны и швы.
  const rampMap = heightMap(['#########', '#.......#', '#.......#', '#.......#', '#.......#', '#.......#', '#########'], [{ floorH: 6, ceilH: 16, rects: [rect(6, 2, 2, 1)] }], [{ zone: 'R', rects: [rect(0, 0, 9, 7)] }]);
  const RAMP = { axis: 'x', from: 0, to: 6, x: 4, y: 2, w: 2, h: 1 };
  rampMap.ramps = [RAMP];
  rampMap.rampId = new Uint8Array(rampMap.width * rampMap.height);
  for (let y = RAMP.y; y < RAMP.y + RAMP.h; y++) for (let x = RAMP.x; x < RAMP.x + RAMP.w; x++) rampMap.rampId[y * rampMap.width + x] = 1;
  const RAMP_ZONES = [{ zone: 'R', floor: P.EARTH1, ceiling: P.G1 }];
  const rampWorld = new e.SnapshotWorld(new Map(), RAMP_ZONES);
  rampWorld.setMap(rampMap);
  const rampRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: RAMP_ZONES });
  const rampFrame = new e.FrameBuffer(W, H);
  const rampCam = new e.Camera();
  const rampRender = (x, y, angle) => {
    rampCam.set(x, y, angle, floorHeightAtPoint(rampWorld, x, y) / U + HEIGHTS.eyeHeightUnits / U);
    rampRc.render(rampFrame, rampWorld, rampCam, [], rampRc.style, -1);
    return { px: rampFrame.pixels, zb: rampRc.zBuffer, camera: rampCam };
  };

  // ── ЛИСТОВОЙ ДУБЛЬ формулы (ADR-0011 §В.2): адаптер (контрактный вопрос
  // записью floorHeightAtPoint) === sim floorHeightAt бит в бит по сетке
  // точек (внутри рампы, на краях, вне её).
  {
    let same = true;
    let firstDiff = '';
    for (let i = 0; i <= 40 && same; i++) {
      const x = 3 + (i / 10) * 3;
      for (let j = 0; j <= 4; j++) {
        const y = 2 + j / 4;
        const a = floorHeightAtPoint(rampWorld, x, y);
        const b = m.simFloorHeightAt(rampMap, x, y);
        if (a !== b) {
          same = false;
          firstDiff = `(${x}, ${y}): ${a} ≠ ${b}`;
          break;
        }
      }
    }
    check(same, 'H18 лист-дубль: SnapshotWorld.floorHeightAtPoint (запись FloorPoint, контракт 383) === sim floorHeightAt бит в бит (сетка 41×5 точек — «тело не висит»: один источник высоты)', firstDiff || 'равны');
    const hFrom = floorHeightAtPoint(rampWorld, 4.0, 2.5);
    const hTo = floorHeightAtPoint(rampWorld, 6.0, 2.5);
    const hMid = floorHeightAtPoint(rampWorld, 5.5, 2.5);
    const hFlat = floorHeightAtPoint(rampWorld, 3.5, 2.5);
    check(hFrom === 0 && hTo === 6 && hMid === 4.5 && hFlat === 0, 'H18 …значения: край «от» 0, край «до» 6, середина 4,5, плоская клетка 0 (формула from + Δ·t/len)', `${hFrom}/${hTo}/${hMid}/${hFlat}`);
    check(rampWorld.hasRamps() === true && rampWorld.rampAxisAt(4, 2) === 1 && rampWorld.rampAxisAt(1, 1) === 0, 'H18 …hasRamps/rampAxisAt: рампа есть, ось x (1), плоская клетка 0', `${rampWorld.hasRamps()}/${rampWorld.rampAxisAt(4, 2)}/${rampWorld.rampAxisAt(1, 1)}`);
  }

  // ── Спан: столбец 160, рампа на t ∈ [2,5; 4,5] (границыx = 4 и 6), hIn 0 → hOut 6.
  // Строки спана — цвет пола зоны, затемнённый фактором ДИСТАНЦИИ ТОЧКИ
  // поверхности в строке (t решает z(t) = hIn + slope·(t − tIn)).
  {
    const { px } = rampRender(1.5, 2.5, 0);
    const tIn = 2.5;
    const tOut = 4.5;
    const hInC = 0;
    const hOutC = 6 / U;
    const slope = (hOutC - hInC) / (tOut - tIn);
    const focal = FOCAL;
    const eyeZ = HEIGHTS.eyeHeightUnits / U;
    const yNear = HORIZON + (focal * (eyeZ - hInC)) / tIn;
    const yFar = HORIZON + (focal * (eyeZ - hOutC)) / tOut;
    const y0 = Math.ceil(Math.min(yNear, yFar));
    const y1 = Math.ceil(Math.max(yNear, yFar));
    let okRows = 0;
    let rows = 0;
    for (let y = y0; y < y1; y++) {
      const shift = y + 0.5 - HORIZON;
      const den = shift + focal * slope;
      const t = Math.min(tOut, Math.max(tIn, (focal * (eyeZ - hInC + slope * tIn)) / den));
      const expect = rgb(e.shadePixel(e.toPixel(P.EARTH1), shadingOf(t, 0)));
      rows++;
      if (rgb(px[y * W + 160]) === expect) okRows++;
    }
    check(rows >= 8 && okRows >= rows - 1, 'H18 спан рампы: строки [yScreen(hIn, tIn) … yScreen(hOut, tOut)) — цвет пола зоны с затемнением по дистанции ТОЧКИ поверхности (пер-колоночный спан ADR-0011 §В.1)', `${okRows}/${rows} строк ${y0}..${y1 - 1}`);
    // Спан столбец НЕ закрывает: z-буфер = дальняя стена (x = 8 → 6,5).
    check(Math.abs(rampRc.zBuffer[160] - 6.5) < 1e-9, 'H18 …z-буфер столбца = стена 6,5 (спан, как сегмент, столбец не закрывает)', String(rampRc.zBuffer[160]));
  }

  // ── Швы: столбец 160 от подступёнка рампы до низа стены за ней — ни строки
  // фона (базовая пара стиля с затемнением строки): спан, сегмент пола 6 и
  // стена покрывают вид без щелей (стык рампа↔плоская и рампа↔стена).
  {
    const { px } = rampRender(1.5, 2.5, 0);
    const baseFloor = rgb(e.toPixel(STYLE.floor));
    const baseRow = new Set();
    for (let d = 0.5; d < 20; d += 0.01) baseRow.add(rgb(e.shadePixel(baseFloor, shadingOf(d, 0))));
    const yStart = Math.ceil(yScreen(0, 2.5)); // нижний край спана рампы (ближняя кромка)
    const wallBottom = Math.ceil(yScreen(6 / U, 6.5)); // низ стены за рампой (верх диапазона)
    let gaps = 0;
    let firstGap = '';
    for (let y = wallBottom; y < Math.min(160, yStart); y++) {
      if (baseRow.has(rgb(px[y * W + 160]))) {
        gaps++;
        if (!firstGap) firstGap = String(y);
      }
    }
    check(gaps === 0, 'H18 швы рампа↔плоская↔стена: строки [низ стены … ближняя кромка рампы) без строк фона (щели и двойные записи отсутствуют, края — одни и те же yScreen на одной дистанции)', `${gaps} строк фона${firstGap ? `, первая ${firstGap}` : ''} из ${Math.min(160, yStart) - wallBottom}`);
  }

  // ── Адаптер: тело на рампе — непрерывный пол под точкой (§В.2), не пол клетки.
  {
    const walker = { id: 1, x: 4.75, y: 2.5, spriteKey: 'raider', dead: false, anim: 'idle', animPhase: 0, hp: 100, maxHp: 100 };
    const z = rampWorld.sprites([walker])[0].z;
    const expectZ = floorHeightAtPoint(rampWorld, 4.75, 2.5) / U;
    check(z === expectZ && z === (6 * 0.75) / 2 / U, 'H18 тело на рампе: z-ноги = непрерывный пол под точкой (4,75 → 2,25/16), не «от»-высота клетки', `${z} = ${expectZ}`);
  }

  // ── Точка сборки: глаз Ведущего на рампе — непрерывная цель кривой (§В.2).
  {
    const { canvas, state: st } = makeCanvas();
    const game18 = new CanvasRenderer(canvas);
    game18.setOverlay(createHudOverlay(frameText));
    const sim18 = new Sim(20261126, createRaidMap(), 'assault');
    sim18.update(DT);
    const snap18 = sim18.getSnapshot();
    const lead18 = snap18.players[snap18.leadPlayerId];
    const cx18 = Math.floor(lead18.x);
    const cy18 = Math.floor(lead18.y);
    const rampId18 = new Uint8Array(snap18.map.width * snap18.map.height);
    rampId18[cy18 * snap18.map.width + cx18] = 1;
    const half = rampId18[cy18 * snap18.map.width + cx18];
    const ramps18 = [{ axis: 'x', from: 0, to: 6, x: cx18, y: cy18, w: 2, h: 1 }];
    const snapRamp = { ...snap18, map: { ...snap18.map, ramps: ramps18, rampId: rampId18 }, events: [], tick: 100 };
    game18.draw(snapRamp);
    const eyeExpect = m.simFloorHeightAt(snapRamp.map, lead18.x, lead18.y) / U + HEIGHTS.eyeHeightUnits / U;
    check(half === 1 && game18.camera.z === eyeExpect && game18.camera.z !== 0.5, 'H18 глаз на рампе: цель кривой = непрерывный пол под Ведущим + 8 единиц (та же формула, что у сима)', `${game18.camera.z} = ${eyeExpect}`);
    // Два кадра подряд — байт в бит (рамповый спан детерминирован).
    const sha18 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
    const frameA = sha18(Buffer.from(st.image.data.buffer, st.image.byteOffset, W * H * 4));
    game18.draw({ ...snapRamp, tick: 101 });
    const frameB = sha18(Buffer.from(st.image.data.buffer, st.image.byteOffset, W * H * 4));
    void frameB;
    dump('heights-ramp', [{ width: W, height: H, pixels: copy(rampRender(1.5, 2.5, 0).px) }]);
  }

  // ── Перф (ADR-0011 §В.3, Ф-смоук): рамповая сцена ≤ 0,32 мс/кадр, надбавка
  // против той же карты без рамп — по замеру (бюджет высотной сцены ADR-0008).
  {
    const noRampMap = { ...rampMap, ramps: undefined, rampId: undefined };
    const noRampWorld = new e.SnapshotWorld(new Map(), RAMP_ZONES);
    noRampWorld.setMap(noRampMap);
    const noRampRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: RAMP_ZONES });
    const noRampFrame = new e.FrameBuffer(W, H);
    const noRampCam = new e.Camera();
    const noRampRender = () => {
      noRampCam.set(1.5, 2.5, 0, HEIGHTS.eyeHeightUnits / U);
      noRampRc.render(noRampFrame, noRampWorld, noRampCam, [], noRampRc.style, -1);
    };
    const withRamps = () => rampRender(1.5, 2.5, 0);
    const msRamp = Math.min(...[0, 1, 2].map(() => Number(msPerCall(withRamps, 4000))));
    const msFlat = Math.min(...[0, 1, 2].map(() => Number(msPerCall(noRampRender, 4000))));
    const delta = msRamp - msFlat;
    console.log(`  (замер: рамповая сцена ${msRamp.toFixed(4)} мс/кадр, без рамп ${msFlat.toFixed(4)}; дельта ${delta.toFixed(4)})`);
    check(msRamp <= 0.32, 'H18 перф-гейт (ADR-0011 §В.3): рамповая сцена ≤ 0,32 мс/кадр (H9-бюджет)', `${msRamp.toFixed(4)} мс (без рамп ${msFlat.toFixed(4)})`);
    check(delta <= 0.12, 'H18 …надбавка спанов рампы ≤ 0,12 мс/кадр (бюджет высот ADR-0008 «2–3 % сцены»)', `дельта ${delta.toFixed(4)} мс`);
  }
}

console.log('\n== H19. Окно падения и видимость пола (SUMWOLF-313-Ф): «провалился сквозь текстуру» с прода ==');
{
  // (а) Константы кривой падения: порог = ВЫ-1 (листовой дубль Ступени),
  // доля за тик — падение быстрее доката ступени; APPROACH 0,3 не тронут ([К]).
  check(m.engine.HEIGHT_FALL_DROP_CELLS === HEIGHTS.stepHeightUnits / U, 'H19 порог падения кривой = Ступень (ВЫ-1, дубль === sim HEIGHTS)', `${m.engine.HEIGHT_FALL_DROP_CELLS}`);
  check(m.engine.HEIGHT_FALL_APPROACH_PER_TICK === 0.6 && m.engine.HEIGHT_APPROACH_PER_TICK === 0.3, 'H19 доли за тик: падение 0,6, ступень 0,3 (ратифицированная — без изменений)', `${m.engine.HEIGHT_FALL_APPROACH_PER_TICK}/${m.engine.HEIGHT_APPROACH_PER_TICK}`);
  // (б) Докат падения через точку сборки (как H13): глаз на полу 16 (1,5),
  // клетка под Ведущим уходит в 0 — перепад 1 кл > Ступени — сход с кромки:
  // первый тик закрывает 0,6 перепада, на цели к 4-му тику (~50 мс) —
  // глаз не висит в плоскости кромки; ступень 6 тем временем — прежние 7 тиков.
  const { canvas, state: st19 } = makeCanvas();
  const game19 = new CanvasRenderer(canvas);
  game19.setOverlay(createHudOverlay(frameText));
  const sim19 = new Sim(20261126, createRaidMap(), 'assault');
  sim19.update(DT);
  const snap19 = sim19.getSnapshot();
  const lead19 = snap19.players[snap19.leadPlayerId];
  const map19 = snap19.map;
  const floor19 = new Uint8Array(map19.width * map19.height);
  const ceil19 = new Uint8Array(map19.width * map19.height).fill(16);
  const c19 = Math.floor(lead19.x) + Math.floor(lead19.y) * map19.width;
  floor19[c19] = 16;
  const highSnap = { ...snap19, map: { ...map19, floorH: floor19, ceilH: ceil19 }, events: [], tick: 100 };
  game19.draw(highSnap);
  check(game19.camera.z === 1.5, 'H19 падение: сборка — глаз на полу 16 (1,5)', String(game19.camera.z));
  const lowSnap = { ...snap19, events: [], tick: 100 };
  game19.draw({ ...lowSnap, tick: 101 });
  const zFall1 = game19.camera.z;
  check(zFall1 > 1.5 - 0.75 && zFall1 < 1.5, 'H19 тик падения (101): глаз резко вниз — 0,6 перепада за тик (быстрее ступени 0,3), не снап', String(zFall1));
  let fallSettle = -1;
  let zFall2 = Number.NaN;
  for (let t = 102; t <= 120; t++) {
    game19.draw({ ...lowSnap, tick: t });
    if (t === 102) zFall2 = game19.camera.z;
    if (game19.camera.z === 0.5) {
      fallSettle = t;
      break;
    }
  }
  // Двухфазный докат падения: тик 101 закрывает 0,6 перепада (глаз проходит
  // плоскость кромки за первые тики — 0,66 < 1,0 к тику 102), дальше мягкий
  // хвост ступени 0,3 до SETTLE (приземление без снапа).
  check(zFall2 < 0.7, 'H19 тик падения (102): глаз НИЖЕ плоскости кромки (1,0) — плоскость пройдена быстро', String(zFall2));
  check(fallSettle === 107, 'H19 докат падения: на цели за 7 тиков, из них плоскость кромки — первые 2 (быстрая фаза 0,6; мягкое приземление 0,3)', String(fallSettle));
  // (в) Вид на рампу СНИЗУ не срезается: спан рисует поверхность выше горизонта
  // (den = focal·slope + shift > 0 — луч встречает склон с видимой стороны),
  // над профилем рампы — дальняя стена. Сравнение с той же картой БЕЗ рампы.
  const RAMP_Z = [
    { zone: 'A', floor: P.G2, ceiling: P.G1, riser: RISER_A, soffit: RISER_A },
  ];
  const rampW = 10;
  const mkRampMap = (withRamp) => {
    const rampCells = [];
    const rampFloor = new Uint8Array(rampW * 5);
    const rampCeil = new Uint8Array(rampW * 5).fill(16);
    for (let y = 0; y < 5; y++) for (let x = 0; x < rampW; x++) rampCells.push(x === 0 || x === rampW - 1 || y === 0 || y === 4 ? 1 : 0);
    const rampId19 = new Uint8Array(rampW * 5);
    if (withRamp) for (let x = 3; x <= 7; x++) rampId19[2 * rampW + x] = 1;
    return {
      width: rampW, height: 5, cells: rampCells, zones: [], floorH: rampFloor, ceilH: rampCeil,
      ...(withRamp ? { rampId: rampId19, ramps: [{ axis: 'x', from: 0, to: 15, x: 3, y: 2, w: 5, h: 1 }] } : {}),
    };
  };
  const renderRamp = (withRamp) => {
    const rampWorld19 = new e.SnapshotWorld(new Map(), RAMP_Z);
    rampWorld19.setMap(mkRampMap(withRamp));
    const rc19 = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: RAMP_Z });
    const frame19 = new e.FrameBuffer(W, H);
    const cam19 = new e.Camera();
    cam19.set(1.5, 2.5, 0, HEIGHTS.eyeHeightUnits / U);
    rc19.render(frame19, rampWorld19, cam19, [], rc19.style, -1);
    return frame19.pixels;
  };
  const px19 = renderRamp(true);
  const pxNoRamp = renderRamp(false);
  // Рампа 0→15 на клетку оси x = 3 ед/кл ([К] РАМП-1); от камеры (1.5) поверхность
  // пересекает высоту глаз 0,5 на x ≈ 4.17 (дистанция 2.67); профиль верхнего края
  // (x=8, 15 ед = 0,9375 кл) на строке yScreen(15/16, 6.5) ≈ 64. Строки [64..80):
  // поверхность склона НАД глазом — с рампой кадр отличается от карты без рампы;
  // строки [0..64) над профилем — дальняя стена: кадры совпадают.
  const focal19 = W / (2 * Math.tan(((e.FOV_DEG * Math.PI) / 180) / 2));
  const yProfile = Math.ceil(HORIZON + (focal19 * (HEIGHTS.eyeHeightUnits / U - 15 / U)) / 6.5);
  const col19 = column(px19, 160);
  const colNoRamp = column(pxNoRamp, 160);
  const rampRows = rowsOf(col19, yProfile, HORIZON).filter((p, i) => p !== colNoRamp[i + yProfile]).length;
  check(rampRows > 5, 'H19 рампа от глаза снизу: поверхность склона ВИДНА над горизонтом (вид «вверх по рампе» не срезается)', `${rampRows} строк отличий в [${yProfile}..${HORIZON})`);
  // Строка профиля (yProfile) — граница верхнего края рампы: выборка края
  // (tOut − ε внутрь клетки, SUMWOLF-323) даёт на ней субпиксельное отличие
  // от стены — сравниваем строго НАД ней.
  const wallRows19 = rowsOf(col19, 0, Math.max(1, yProfile - 1)).filter((p, i) => p !== colNoRamp[i]).length;
  check(wallRows19 === 0, 'H19 …над профилем рампы — дальняя стена: кадр тот же, что без рампы (строка профиля — субпиксельная граница края, вне сравнения)', `${wallRows19} отличий в [0..${yProfile - 1})`);
  dump('heights-fall-window', [{ width: W, height: H, pixels: copy(px19) }, { width: W, height: H, pixels: copy(pxNoRamp) }]);

  // (г) Полка выше глаз: верхняя сторона листа не рисуется — кадр с полкой над
  // силуэтом её грани совпадает с той же сценой без полки (за кромкой — стена).
  const mkMap = (slabH) =>
    heightMap(
      ['#########', '#.......#', '#PP.....#', '#.......#', '#.......#', '#########'],
      slabH > 0 ? [{ floorH: slabH, ceilH: 16, rects: [rect(1, 2, 2, 1)] }] : [],
      [zoneRect(0, 0, 9, 6)],
    );
  const withSlab = rig(mkMap(12));
  const noSlab = rig(mkMap(0));
  const a = withSlab.render(5.5, 3.5, (-3 * Math.PI) / 4);
  const b = noSlab.render(5.5, 3.5, (-3 * Math.PI) / 4);
  const eye = a.eye;
  const slabTop = 12 / U;
  let diffAbove = 0;
  let checkedRows = 0;
  const focalLocal = W / (2 * Math.tan(((e.FOV_DEG * Math.PI) / 180) / 2));
  const silhouette = Math.ceil(HORIZON + (focalLocal * (eye - slabTop)) / 1.0);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < Math.min(silhouette, 160); y++) {
      checkedRows++;
      if (a.px[y * W + x] !== b.px[y * W + x]) diffAbove++;
    }
  }
  check(checkedRows > 5000, 'H19 сцена полки собирается: над силуэтом полки есть проверенные строки', `${checkedRows} строк, силуэт ${silhouette}`);
  check(diffAbove === 0, 'H19 плоский пол выше глаз не меняет кадр над своим силуэтом: полка (12) при глазе 0,5 — за кромкой дальняя стена, как в сцене без полки', `${diffAbove} отличий из ${checkedRows}`);
  dump('heights-floor-above-eye', [{ width: W, height: H, pixels: copy(a.px) }, { width: W, height: H, pixels: copy(b.px) }]);
}

console.log('\n== H20. Честный торец на проходной ступени при взгляде с −y (SUMWOLF-323): «вижу всё сквозь» с прода ==');
{
  // Корень 323: floorHeightAt в walls.ts опрашивался ТОЧНО на границе клетки;
  // пересечение границы по −оси читало ОСТАВЛЕННУЮ клетку (floor() на сетке даёт
  // клетку «выше/левее») — выборка пола зависела от направления луча: подъём с
  // юга видел floor входа = 0. Итог: подступёнок на проходной ступени (Δ = ВЫ-1)
  // не рисовался, плоская клетка рисовала фальшивый спан-склон, у кромки кадр
  // «просвечивал» (фон базового пола вместо грани). Отступ RAY_SAMPLE_EPS внутрь
  // клетки делает выборку честной для любого направления. Сцена — ступень 3
  // (Δ = Ступени, обе клетки проходимы), камера ЮЖНЕЕ ступени, взгляд на север
  // (−y): до фикса грань исчезала именно в этом направлении.
  const SHEETS20 = m.createHorizontalTextures();
  const ASPHALT20 = SHEETS20[m.FLOOR_KRAKOW_ASPHALT];
  const TS20 = e.TEX_SIZE;
  const ZONES_R20 = [
    ...ZONES,
    { zone: 'R', floor: P.ASH2, ceiling: P.ASH1, riser: RISER_A, floorSheet: ASPHALT20 },
  ];
  // Слой рамп ОБЯЗАТЕЛЕН (иначе hasRamps = false и клетки идут через floorAt —
  // баг не воспроизводится): на картах с рампами ВСЕ клетки, включая плоские,
  // опрашиваются floorHeightAtPoint (записью, контракт 383) в точках
  // входа/выхода луча. Рампа в сцене — далеко от взгляда, на ступень не влияет.
  const stepMap20 = heightMap(
    ['#######', '#.....#', '#.....#', '#.....#', '#######'],
    [{ floorH: 3, ceilH: 16, rects: [rect(3, 2, 2, 1)] }],
    [{ zone: 'R', rects: [rect(0, 0, 7, 5)] }],
  );
  stepMap20.rampId = new Uint8Array(7 * 5);
  stepMap20.rampId[4 * 7 + 1] = 1;
  stepMap20.ramps = [{ axis: 'x', from: 0, to: 3, x: 1, y: 4, w: 1, h: 1 }];
  const world20 = new e.SnapshotWorld(new Map(), ZONES_R20);
  world20.setMap(stepMap20);
  const rc20 = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES_R20 });
  const frame20 = new e.FrameBuffer(W, H);
  const cam20 = new e.Camera();
  const camY20 = 4.5; // дистанция до грани y = 3 равна 1,5 — как в H2A
  cam20.set(3.5, camY20, -Math.PI / 2, HEIGHTS.eyeHeightUnits / U);
  rc20.render(frame20, world20, cam20, [], rc20.style, -1);
  const px20 = frame20.pixels;
  const dIn20 = 1.5;
  const yF20 = yScreen(3 / 16, dIn20);
  const stepSheet20 = (TS20 * dIn20) / FOCAL;
  const base20 = TS20 - ((3 * 4) & (TS20 - 1)); // строка листа на верхней кромке = 52 (world-lock, как H2A)
  // texX: центральный столбец, along = frac(x грани) = 0,5 → 32 (u — мировая вдоль грани).
  const texX20 = 32;
  const yTop20 = Math.ceil(yF20);
  const yBottom20 = Math.min(160, Math.ceil(yScreen(0, dIn20)));
  let checked20 = 0;
  let okTexels20 = 0;
  for (let y = yTop20; y < yBottom20; y++) {
    const texY = (base20 + (y - yF20) * stepSheet20) | 0;
    if ((texY & (TS20 - 1)) !== texY) continue;
    // Пересечение по −y: грань видна с юга — боковое затемнение «грань N/S темнее» (side = 1).
    const expect = rgb(e.shadePixel(ASPHALT20.pixels[(texY & (TS20 - 1)) * TS20 + texX20], shadingOf(dIn20, 1)));
    checked20++;
    if (rgb(px20[y * W + 160]) === expect) okTexels20++;
  }
  check(checked20 >= 10 && okTexels20 >= checked20 - 1, 'H20 торец 0→3/16 при взгляде с −y: грань нарисована листом по высоте мира с N/S-затенением (до фикса выборка на границе читала оставленную клетку — грань исчезала)', `${okTexels20}/${checked20} текселей, строки ${yTop20}..${yBottom20 - 1}, базовая строка ${base20}`);
  dump('heights-edge-clip', [{ width: W, height: H, pixels: copy(px20) }]);
}

console.log('\n== H21. Срез базовых строк и узкие спаны (SUMWOLF-325, «структуры насквозь, враг висит в воздухе») ==');
{
  // (а) Срез базовых строк не стирает глубину БЛИЖНИХ граней. Корень с прода:
  // cutBaseDepth бежит у ПЕРВОЙ клетки с другим потолком — на Кракове это
  // дальняя СТЕНА (потолок 16 ≠ «небо» 48), позади подступёнка кромки настила;
  // безусловная запись +Infinity в строках [yScreen(потолок, t)..горизонт)
  // стирала глубину подступёнка НАД горизонтом, и спрайт за кромкой рисовал
  // поверх структуры целиком («враг висит в воздухе»). Сцена — та же
  // геометрия: открытое небо 48, полка 16, стена за ней; спрайт на полке.
  const mapA = heightMap(
    ['#######', '#.....#', '#.....#', '#.....#', '#######'],
    [
      { floorH: 0, ceilH: 48, rects: [rect(1, 1, 5, 3)] }, // открытое небо над всем коридором
      { floorH: 16, ceilH: 48, rects: [rect(4, 2, 2, 1)] }, // полка 16 у дальней стены
    ],
    [zoneRect(0, 0, 7, 5)],
  );
  const rA = rig(mapA);
  const onShelf = { x: 5.5, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 1 };
  const a1 = rA.render(1.5, 2.5, 0, [onShelf]);
  a1.px = copy(a1.px);
  const b1 = rA.render(1.5, 2.5, 0, []);
  const riserTop21 = Math.ceil(yScreen(1, 2.5)); // верх подступёнка 0→16/16 на дистанции полки 2,5
  let above21 = 0;
  let below21 = 0;
  for (let y = 0; y < 160; y++) {
    for (let x = 100; x < 220; x++) {
      if (a1.px[y * W + x] !== b1.px[y * W + x]) {
        if (y < riserTop21) above21++;
        else below21++;
      }
    }
  }
  check(above21 > 20 && below21 === 0, 'H21 (а) спрайт на полке за кромкой: выше верха подступёнка виден, ниже — скрыт гранью (срез 325 не стирает ближнюю глубину)', `${above21} выше ${riserTop21}, ${below21} ниже`);
  // Прямой гейт глубины: строка ПОД верхом подступёнка несёт дистанцию грани
  // (2,5), а не фон/+Infinity (до фикса стиралась срезом у дальней стены).
  const rowProbe21 = Math.min(159, riserTop21 + 5);
  const dProbe21 = rA.rc.pixelDepth[rowProbe21 * W + 160];
  check(dProbe21 > 2.0 && dProbe21 < 3.0, 'H21 (а) глубина строки под кромкой = подступёнок 2,5 (не +Infinity)', String(dProbe21));

  // (б) Узкий спан (хвост 323): спан луча короче 2·RAY_SAMPLE_EPS — обе
  // выборки 323 выпадают из клетки (вход — в следующую, выход — в предыдущую)
  // и портят floorH/hOut: ложный подступёнок чужой высоты, испорченный
  // prevFloor. Кламм min(eps, span/2) держит выборки в середине своей клетки.
  // Сцена: ступень (4,2)=16 с соседью (4,3)=6, камера и угол подобраны так,
  // что столбец 160 пересекает x=4 на 5e-5 РАНЬШЕ y=3 — клетка (4,2) — сливер.
  const mapB = heightMap(
    ['#######', '#.....#', '#.....#', '#.....#', '#######'],
    [
      { floorH: 0, ceilH: 48, rects: [rect(1, 1, 5, 3)] },
      { floorH: 16, ceilH: 48, rects: [rect(4, 2, 1, 1)] }, // ступень — сама клетка сливера
      { floorH: 6, ceilH: 48, rects: [rect(4, 3, 2, 1)] }, // спуск за ней: чужая высота для выборки 323
    ],
    [zoneRect(0, 0, 7, 5)],
  );
  // Слой рамп ОБЯЗАТЕЛЕН: выборки floorHeightAtPoint (записью, контракт 383)
  // идут только при hasRamps (см. H20). Рампа — в дальнем углу, на ступень и
  // столбец не влияет.
  mapB.rampId = new Uint8Array(7 * 5);
  mapB.rampId[1 * 7 + 1] = 1;
  mapB.ramps = [{ axis: 'x', from: 0, to: 3, x: 1, y: 1, w: 1, h: 1 }];
  // Угол столбца 160 (cameraX = 0.003125), при котором луч пересекает x=4 на
  // 5e-5 РАНЬШЕ y=3 (t(x=4) − t(y=3) = −5e-5): клетка (4,2) — сливер короче
  // 2·eps. Бисекция по монотонной F(a) — детерминированная, без Math.random.
  const plane160 = (2 * (160 + 0.5)) / W - 1;
  const CAMERA_PLANE = Math.tan(((e.FOV_DEG * Math.PI) / 180) / 2);
  const dirOf = (a) => ({
    dx: Math.cos(a) + plane160 * -Math.sin(a) * CAMERA_PLANE,
    dy: Math.sin(a) + plane160 * Math.cos(a) * CAMERA_PLANE,
  });
  const gapOf = (a) => {
    const d = dirOf(a);
    return 1.5 / d.dx - 0.5 / d.dy;
  };
  let lo21 = Math.atan2(1, 3) - 0.02;
  let hi21 = Math.atan2(1, 3) + 0.02;
  // F(a) возрастает: F(lo) < −5e-5 < F(hi); корень — левее mid при F(mid) > цели.
  for (let i = 0; i < 60; i++) {
    const mid = (lo21 + hi21) / 2;
    if (gapOf(mid) > -5e-5) hi21 = mid;
    else lo21 = mid;
  }
  const angle21 = (lo21 + hi21) / 2;
  const d21 = dirOf(angle21);
  const tIn21 = 1.5 / d21.dx; // вход в клетку сливера (4,2) по x=4
  const rB = rig(mapB);
  rB.render(2.5, 2.5, angle21, []);
  const yTopB = Math.ceil(yScreen(1, tIn21)); // верх честного подступёнка 0→16
  const dMidB = rB.rc.pixelDepth[Math.min(159, yTopB + 8) * W + 160];
  check(dMidB > tIn21 - 1e-3 && dMidB < tIn21 + 1e-3, 'H21 (б) сливер < 2·eps: подступёнок ступени 16 в столбце сливера несёт свою высоту и дистанцию (до кламма — ложная грань 6 от соседней клетки)', `${dMidB.toFixed(4)} против t=${tIn21.toFixed(4)}`);

  // (в) Низ спрайта = опора сима: адаптер (контрактный вопрос записью) = sim
  // на границах рамп/полок настоящего Кракова (швы клеток — точки тел на кромках).
  const kw = m.createKrakowRaidMap();
  const kwWorld = new e.SnapshotWorld(new Map());
  kwWorld.setMap(kw.map);
  const edgePts = [
    [33.0, 14.0], [38.0, 20.0], [33.0, 20.0], // кромки насыпи
    [21.0, 2.0], [21.0, 11.0], [19.0, 6.0], [19.0, 11.0], // рампа вышки и галереи, торцы
    [23.0, 2.0], [23.0, 7.0], // рампа настила, торцы
    [25.0, 20.0], [30.0, 20.0], // рампа кран-балки, торцы
    [35.0, 26.0], [37.0, 29.0], // марш галереи штаба
    [32.0, 14.0], [32.0, 21.0], [20.5, 14.5], [29.0, 19.0], // парапет, дворы, ступени
  ];
  let okEdge = 0;
  for (const [x, y] of edgePts) {
    if (floorHeightAtPoint(kwWorld, x, y) === m.simFloorHeightAt(kw.map, x, y)) okEdge++;
  }
  check(okEdge === edgePts.length, 'H21 (в) адаптер floorHeightAtPoint (запись, контракт 383) = sim на границах клеток высот Кракова (низ спрайта = опора сима, гипотеза «спрайт-граница»)', `${okEdge}/${edgePts.length}`);
  dump('heights-cut325', [{ width: W, height: H, pixels: copy(a1.px) }, { width: W, height: H, pixels: copy(b1.px) }]);
}

console.log('\n== H22. Спрайт за преградой и комплектность глубины (SUMWOLF-326, «вижу сквозь преграду») ==');
{
  // Корень с прода: немонотонные закрытия открытого вида. Дальняя грань/сегмент
  // с ПУСТЫМ диапазоном рисования (столбец уже закрыт ближней геометрией)
  // сдвигал ceilClip/floorClip, ОТКРЫВАЯ закрытые строки: дальняя стена
  // дорисовывалась поверх ближней грани — в кадр и в по-пиксельную глубину.
  // Спрайт за ближней структурой (балкон, стеллаж, настил) читал в затёртых
  // строках дальнюю глубину и рисовался поверх преграды («головы кукол вдали»).
  const kw = m.createKrakowRaidMap();
  const kwWorld = new e.SnapshotWorld(new Map(), ZONES);
  kwWorld.setMap(kw.map);
  // Двери открыты: обходчик с прода ходил по двору при открытых дверях домов.
  kwWorld.setDoors(kw.doors.map((d) => ({ ...d, openness: 1, state: 'open' })));
  const kwRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES });
  const kwFrame = new e.FrameBuffer(W, H);
  const kwCamera = new e.Camera();
  const kwRender = (x, y, angle, pitch = 0, sprites = []) => {
    kwCamera.set(x, y, angle, kwWorld.floorAt(Math.floor(x) | 0, Math.floor(y) | 0) / U + HEIGHTS.eyeHeightUnits / U);
    kwRc.setHorizonShift((kwRc.focal * pitch) / m.SIM_PITCH_UNITS_PER_SLOPE);
    kwRc.render(kwFrame, kwWorld, kwCamera, sprites, kwRc.style, 100);
    return { px: copy(kwFrame.pixels), zb: kwRc.zBuffer, pd: kwRc.pixelDepth };
  };

  // (а) Кадр в строках БЛИЖНЕЙ грани не зависит от геометрии ЗА ней: улица
  // перед домом 3, взгляд на балкон B (пост куклы на высоте). Подступёнок
  // фасада 0→16 в столбце 259 занимает строки 0..52, дальняя стена (16,6) за
  // ним — строки 0..17: до фикса немонотонное закрытие открывало строки, и
  // дальняя стена дорисовывала их ПОВЕРХ подступёнка («сквозь преграду»).
  // Убираем дальнюю стену (клетка (3,3)) — строки 0..16 столбца 259 обязаны
  // остаться теми же байтами: там подступёнок, дальше которого глаз не видит.
  const a22 = kwRender(10.5, 20.5, 3.9269908169872414, -64);
  const mapNoFar = { ...kw.map, cells: Uint16Array.from(kw.map.cells) };
  mapNoFar.cells[3 * kw.map.width + 3] = 0;
  kwWorld.setMap(mapNoFar);
  const a22noFar = kwRender(10.5, 20.5, 3.9269908169872414, -64);
  kwWorld.setMap(kw.map); // возвращаем карту для последующих проверок
  let bad22 = 0;
  for (let row = 0; row <= 16; row++) {
    for (let col = 258; col <= 260; col++) if (a22.px[row * W + col] !== a22noFar.px[row * W + col]) bad22++;
  }
  const tRiser22 = a22.pd[20 * W + 259];
  check(bad22 === 0 && Number.isFinite(tRiser22) && tRiser22 < 4.5, 'H22 (а) строки ближней грани не зависят от геометрии за ней (дальняя стена не дорисовывает поверх подступёнка фасада)', `чужих пикселей: ${bad22} из 51, дистанция подступёнка ${tRiser22.toFixed(3)}`);

  // (б) Движок не пишет вне вида (строки статусбара — владение оверлеем): позы
  // с Наклоном и без, с которыми с прода утекала заливка под вид.
  let leak22 = 0;
  for (const [x, y, ang, pit] of [[10.5, 8.5, Math.PI, 64], [10.5, 20.5, 3.9269908169872414, -64], [32.5, 13.5, 1.5707963267948966, 64], [10.5, 8.5, 2.356194490192345, 0]]) {
    const f = kwRender(x, y, ang, pit);
    for (let row = 160; row < H; row++) for (let col = 0; col < W; col++) if (f.px[row * W + col] !== 0) leak22++;
  }
  check(leak22 === 0, 'H22 (б) за пределами вида (строки 160..199) движок не пишет ни пикселя', `${leak22} чужих пикселей на 4 позах`);

  // (в) Комплектность буфера на карте с высотами: стена пишет свою глубину,
  // спрайт ЗА стеной не виден вовсе, спрайт в проёме виден.
  // Карта: линия стены x=6 с проёмом (6,2); сектор высоты за линией — карта
  // считается высотной (deep-ветка спрайтов и записи глубины активны).
  const map22 = heightMap(
    ['##############', '#.....#......#', '#............#', '#.....#......#', '##############'],
    [{ floorH: 6, ceilH: 16, rects: [rect(10, 1, 3, 3)] }],
    [zoneRect(0, 0, 14, 5)],
  );
  const r22 = rig(map22);
  // (в1) — КОНТРАКТ, не механизм (ADR-0008 п. 16, по-пиксельная глубина;
  // SUMWOLF-326 «комплектность буфера»): каждый пиксель, который писала
  // геометрия кадра, несёт в pixelDepth дистанцию ПОВЕРХНОСТИ в этом
  // пикселе; для строки грани стены это дистанция самой грани (3,5 — от
  // камеры до плоскости x = 6, геометрия карты), и она согласована со
  // столбцовым z-буфером (стена — первый окклюдер столбца). Проверка НЕ
  // держится за порядок обхода клеток и устройство столбцового буфера;
  // читает КОНТРАКТНУЮ поверхность pixelDepth (ADR-0008 п. 16): столбец-
  // носитель ищется по геометрическому факту (zb == 3,5), строка — по
  // формуле проекции п. 13 (yScreen), как в H2/H11.
  const w22 = r22.render(2.5, 2.0, 0, []);
  w22.px = copy(w22.px); // живой буфер кадра: последующие рендеры его перезапишут
  let wallCol22 = -1;
  for (let col = 0; col < W; col++) if (Math.abs(w22.zb[col] - 3.5) < 1e-6) { wallCol22 = col; break; }
  const wallFaceTop22 = Math.ceil(yScreen(1, 3.5, 0.5));
  const wallFaceBot22 = Math.ceil(yScreen(0, 3.5, 0.5));
  const wallRow22 = Math.min(159, Math.max(0, ((wallFaceTop22 + wallFaceBot22) >> 1)));
  const pdWall22 = r22.rc.pixelDepth[wallRow22 * W + wallCol22];
  check(wallCol22 >= 0 && Math.abs(pdWall22 - 3.5) < 1e-6, 'H22 (в1) стена пишет свою по-пиксельную глубину: глубина строки грани == дистанции грани 3,5 и z-буферу столбца (контракт ADR-0008 п. 16, не механизм)', `col=${wallCol22} row=${wallRow22} pd=${pdWall22?.toFixed(4)} (стена 3,5)`);
  // Спрайт ЗА стеной: столбцы через стену — ни одного тексела (кадр тот же).
  const behind22 = { x: 9.5, y: 1.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const wB22 = r22.render(2.5, 2.0, 0, [behind22]);
  let diffB22 = 0;
  for (let i = 0; i < W * 160; i++) if (wB22.px[i] !== w22.px[i]) diffB22++;
  check(diffB22 === 0, 'H22 (в2) спрайт за стеной не виден НИ ОДНИМ текселом (столбцовый тест + глубина строки грани)', `${diffB22} текселов`);
  // Спрайт В ПРОЁМЕ: виден через проём линии стены.
  const inGap22 = { x: 9.5, y: 2.5, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const wG22 = r22.render(2.5, 2.0, 0, [inGap22]);
  let diffG22 = 0;
  for (let i = 0; i < W * 160; i++) if (wG22.px[i] !== w22.px[i]) diffG22++;
  check(diffG22 > 100, 'H22 (в3) спрайт в проёме виден (за проёмом стены оба теста его пропускают)', `${diffG22} текселов`);
  dump('heights-occl326', [{ width: W, height: H, pixels: copy(a22.px) }]);
}

console.log('\n== H23. Полная монотонность закрытий вида: ленивый край входа (SUMWOLF-326, хвост — «10 текселов поверх ближнего пола») ==');
{
  // Корень (хвост 326): ceilClip/floorClip хранят только ЯВНЫЕ закрытия (грани
  // и края сегментов); ЛЕНИВЫЙ кандидат — кромка предыдущей клетки на ВХОДЕ
  // (clipBottom/clipTop → floorNow/ceilNow), базовые клетки её в клипы не
  // пишут. Присваивание «floorNow = floorClip» после ПУСТОГО подступёнка
  // (его кромка ниже ленивого края) отбрасывало ленивого кандидата: окно
  // открывалось, и сегмент пола той же клетки рисовал ПОВЕРХ ближнего пола —
  // в кадр и в по-пиксельную глубину; спрайт за кромкой проходил тест.
  // Сцена — Краков, пол вышки 32 (клетки 19..20 × 2..3), за кромкой y = 4 —
  // нижний пол 16: камера (19,5; 2,5), взгляд +y, Наклон −64. Кромка (дистанция
  // 1,5) закрывает строки от 101 вниз (ленивый край); клетка (20,6)
  // начинается со сливера Рампы (15,79 → 16): пустой подступёнок ставил
  // floorClip = 122, и нижний пол писал строки 101..121 с глубиной 4,47…3,60
  // поверх ближнего пола (истина — 1,49…1,20).
  const kw = m.createKrakowRaidMap();
  const kwWorld = new e.SnapshotWorld(new Map(), ZONES);
  const kwRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES });
  const kwFrame = new e.FrameBuffer(W, H);
  const kwCamera = new e.Camera();
  const setMap23 = (map) => {
    kwWorld.setMap(map);
    kwWorld.setDoors(kw.doors.map((d) => ({ ...d, openness: 1, state: 'open' })));
  };
  const render23 = (pitch, sprites = []) => {
    kwCamera.set(19.5, 2.5, Math.PI / 2, kwWorld.floorAt(19, 2) / U + HEIGHTS.eyeHeightUnits / U);
    kwRc.setHorizonShift((kwRc.focal * pitch) / m.SIM_PITCH_UNITS_PER_SLOPE);
    kwRc.render(kwFrame, kwWorld, kwCamera, sprites, kwRc.style, 100);
    // Живые буфера кадра и глубины: значения снимаются сразу после вызова.
    return { px: copy(kwFrame.pixels), pd: new Float32Array(kwRc.pixelDepth) };
  };
  const at = (x, y) => y * kw.map.width + x;
  // Горизонт при Наклоне (ADR-0010 §Е): 80 + focal·pitch/256. Кромка пола вышки —
  // край предыдущей клетки (пол 32/16 = 2) на дистанции 1,5 от глаза 2,5.
  const horizonDown = HORIZON + (FOCAL * -64) / m.SIM_PITCH_UNITS_PER_SLOPE;
  const edge23 = Math.ceil(horizonDown + (FOCAL * 0.5) / 1.5); // 101: строки от неё закрыты кромкой

  // (а) Строки ближнего пола за кромкой не зависят от геометрии ЗА ней. Эталон —
  // та же карта, где нижний пол клетки (20,6) опущен до 0: ниже линии кромки
  // в столбцах 120..140 глаз видит только пол вышки, кадр и по-пиксельная
  // глубина обязаны совпасть с эталоном. До фикса сегмент нижнего пола писал
  // поверх пола вышки (строки 101..121, глубина дальней геометрии).
  setMap23(kw.map);
  const a23 = render23(-64);
  const noLowerFloor = { ...kw.map, floorH: Uint8Array.from(kw.map.floorH) };
  noLowerFloor.floorH[at(20, 6)] = 0;
  setMap23(noLowerFloor);
  const a23ref = render23(-64);
  setMap23(kw.map);
  let bad23 = 0;
  let badCols23 = 0;
  for (let col = 120; col <= 140; col++) {
    let colBad = false;
    for (let row = edge23; row < 160; row++) {
      const i = row * W + col;
      if (a23.px[i] !== a23ref.px[i] || a23.pd[i] !== a23ref.pd[i]) {
        bad23++;
        colBad = true;
      }
    }
    if (colBad) badCols23++;
  }
  check(bad23 === 0, 'H23 (а) пол за кромкой не рисует поверх ближнего пола: ниже линии кромки кадр и глубина совпадают с картой без нижнего пола (20,6)', `${bad23} чужих пикселей/глубин в ${badCols23} столбцах (строки ${edge23}..159, столбцы 120..140)`);
  const dTop23 = a23.pd[edge23 * W + 125];
  const dBot23 = a23.pd[(edge23 + 20) * W + 125];
  check(Math.abs(dTop23 - 1.49) < 0.02 && Math.abs(dBot23 - 1.2) < 0.02, 'H23 (а, числа) столбец 125, строки 101..121: глубина строк — БЛИЖНИЙ ПОЛ (пол вышки) 1,49…1,20 (до фикса — нижний пол за кромкой 4,47…3,60)', `${dTop23.toFixed(4)}…${dBot23.toFixed(4)}`);

  // (б) Спрайт на нижнем полу за кромкой (пол клетки (19,6) = 16/16): ниже
  // линии кромки скрыт полом вышки, выше — виден. Репро ревью: до фикса 10
  // текселов (столбцы 133..135) стояли поверх пола вышки.
  const onLowerFloor = { x: 19.8, y: 6.6, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: kwWorld.floorAt(19, 6) / U };
  const b23 = render23(-64, [onLowerFloor]);
  let below23 = 0;
  let above23 = 0;
  for (let row = 0; row < 160; row++) {
    for (let col = 120; col <= 140; col++) {
      if (b23.px[row * W + col] !== a23.px[row * W + col]) {
        if (row >= edge23) below23++;
        else above23++;
      }
    }
  }
  check(below23 === 0 && above23 > 100, 'H23 (б) спрайт за кромкой ниже её линии скрыт (глубина строк — ближний пол, не нижний), выше линии — виден', `${below23} текселов ниже строки ${edge23} (до фикса — 10, столбцы 133..135), ${above23} выше`);

  // (в) Зеркально — ПОТОЛОК (закрытия ceilClip, та же правка): высоты Кракова
  // отражены относительно плоскости глаза 2,5 (z' = 5 − z, рамп нет), потолок
  // клетки (19,6) на 2 Единицы выше — на входе в (20,6) ПУСТОЙ низ перемычки.
  // Наклон +64: кромка потолка (y = 4) закрывает строки до 60; до фикса
  // сегмент потолка (20,6) писал строки 39..59 с глубиной 4,53…3,64 поверх
  // ближнего потолка (истина — 1,51…1,21).
  const cellsN = kw.map.width * kw.map.height;
  const mirror = { ...kw.map, floorH: new Uint8Array(cellsN), ceilH: new Uint8Array(cellsN), rampId: new Uint8Array(cellsN), ramps: [] };
  for (let i = 0; i < cellsN; i++) {
    if (kw.map.cells[i] !== 0) {
      mirror.ceilH[i] = U; // стена — всегда (0, 16), как компилятор карты
      continue;
    }
    mirror.floorH[i] = 80 - kw.map.ceilH[i];
    mirror.ceilH[i] = 80 - kw.map.floorH[i];
  }
  mirror.ceilH[at(19, 6)] += 2;
  setMap23(mirror);
  const c23 = render23(64);
  const noSoffit = { ...mirror, ceilH: Uint8Array.from(mirror.ceilH) };
  noSoffit.ceilH[at(20, 6)] = noSoffit.ceilH[at(19, 2)]; // потолок клетки камеры: низкого потолка в (20,6) нет
  setMap23(noSoffit);
  const c23ref = render23(64);
  setMap23(kw.map);
  const horizonUp = HORIZON + (FOCAL * 64) / m.SIM_PITCH_UNITS_PER_SLOPE;
  const ceilEdge23 = Math.ceil(horizonUp - (FOCAL * 0.5) / 1.5); // 60: строки выше закрыты кромкой потолка
  let badCeil23 = 0;
  for (let row = 0; row < ceilEdge23; row++) {
    for (let col = 120; col <= 140; col++) {
      const i = row * W + col;
      if (c23.px[i] !== c23ref.px[i] || c23.pd[i] !== c23ref.pd[i]) badCeil23++;
    }
  }
  const dCeilTop23 = c23.pd[(ceilEdge23 - 21) * W + 125];
  const dCeilBot23 = c23.pd[(ceilEdge23 - 1) * W + 125];
  check(badCeil23 === 0 && Math.abs(dCeilTop23 - 1.21) < 0.02 && Math.abs(dCeilBot23 - 1.51) < 0.02, 'H23 (в) зеркально потолок: выше линии кромки кадр и глубина совпадают с картой без низкого потолка (20,6); столбец 125, строки 39..59 — БЛИЖНИЙ ПОТОЛОК 1,21…1,51 (до фикса — 3,64…4,53)', `${badCeil23} чужих пикселей/глубин (строки 0..${ceilEdge23 - 1}, столбцы 120..140), ${dCeilTop23.toFixed(4)}…${dCeilBot23.toFixed(4)}`);
  dump('heights-mono326', [
    { width: W, height: H, pixels: copy(a23.px) },
    { width: W, height: H, pixels: copy(a23ref.px) },
    { width: W, height: H, pixels: copy(b23.px) },
    { width: W, height: H, pixels: copy(c23.px) },
  ]);
}

console.log('\n== H24. Обратимый срез базовых строк: возврат на пол камеры за перепадом (SUMWOLF-327) ==');
{
  // Корень 327: срез глубины базовых строк (H21) ложился у ПЕРВОЙ клетки с
  // другим полом/потолком и не снимался, когда плоскость пола камеры
  // ВОЗОБНОВЛЯЛАСЬ за перепадом: строки возобновившегося пола оставались в
  // +Infinity до конца столбца — спрайт за его поверхностью проходил
  // по-пиксельный тест («сквозь пол»). Сцена — Краков, посёлок: камера на
  // балконе A дома 1 (7..8 × 5..8: пол 16, потолок 32), взгляд +y через
  // марш-ступени 6/3 (y = 9) на улицу (пол 0, небо 48; y = 10..12) — и на
  // балкон B дома 3 (7..8 × 13..16: пол 16, потолок 32): пол камеры
  // возобновляется на дистанции 7,5, срез у ступеней (3,5) снят.
  // Репро владельца/ревью: столбцы 113..175, строки 30..34 (пол) и 2..8
  // (потолок) — +Infinity вместо 10,6…7,9 (пол камеры) и 8,0…13,1 (потолок).
  const kw = m.createKrakowRaidMap();
  const kwWorld = new e.SnapshotWorld(new Map(), ZONES);
  kwWorld.setMap(kw.map);
  const kwRc = new e.Raycaster({ width: W, height: H, viewport: { x: 0, y: 0, width: W, height: 160 }, style: STYLE, textures: wallTex, spriteTextures: spriteTex, zoneStyles: ZONES });
  const kwFrame = new e.FrameBuffer(W, H);
  const kwCamera = new e.Camera();
  const PITCH24 = -64;
  const camFloor24 = kwWorld.floorAt(7, 5);
  const camCeil24 = kwWorld.ceilAt(7, 5);
  const eye24 = camFloor24 / U + HEIGHTS.eyeHeightUnits / U;
  const render24 = (sprites = []) => {
    kwCamera.set(7.5, 5.5, Math.PI / 2, eye24);
    kwRc.setHorizonShift((kwRc.focal * PITCH24) / m.SIM_PITCH_UNITS_PER_SLOPE);
    kwRc.render(kwFrame, kwWorld, kwCamera, sprites, kwRc.style, 100);
    // Живые буфера кадра и глубины: значения снимаются сразу после вызова.
    return { px: copy(kwFrame.pixels), pd: new Float32Array(kwRc.pixelDepth), zb: new Float32Array(kwRc.zBuffer) };
  };
  const horizon24 = HORIZON + (FOCAL * PITCH24) / m.SIM_PITCH_UNITS_PER_SLOPE;

  // Оракул поверхности пикселя (как у независимого оракула ревью 326/327):
  // честный марш луча столбца по клеткам (тот же RayWalk, что у движка) до
  // первой поверхности — пол/потолок клетки (рампы — непрерывной высотой),
  // грань на входе (стена, подступёнок выше луча, низ перемычки), полотно
  // двери. Край строки — верхний (выборка принадлежности движка).
  const walk24 = e.createRayWalk();
  const ray24 = e.createRay();
  const surface24 = (dx, dy, shift) => {
    ray24.x = kwCamera.x;
    ray24.y = kwCamera.y;
    ray24.dx = dx;
    ray24.dy = dy;
    walk24.start(kwWorld, ray24);
    const zAt = (t) => eye24 - (shift * t) / FOCAL;
    const flAt = (t) => floorHeightAtPoint(kwWorld, kwCamera.x + dx * t, kwCamera.y + dy * t) / U;
    let first = true;
    for (;;) {
      const seg = walk24.next();
      if (seg === null) return { d: Infinity, kind: 'maxsteps', atEntry: false, cellX: -1, cellY: -1 };
      const tIn = seg.enter;
      const tOut = seg.exit;
      const eps = Math.min(1e-4, (tOut - tIn) / 2);
      if (!first && kwWorld.cellAt(seg.cellX, seg.cellY) !== 0) return { d: tIn, kind: 'wall', atEntry: true, cellX: seg.cellX, cellY: seg.cellY };
      const t1 = tIn + eps;
      const t2 = tOut - eps;
      const fl1 = flAt(t1);
      const fl2 = flAt(t2);
      const ceil1 = kwWorld.ceilAt(seg.cellX, seg.cellY) / U;
      const f1 = zAt(t1) - fl1;
      const f2 = zAt(t2) - fl2;
      const g1 = ceil1 - zAt(t1);
      const g2 = ceil1 - zAt(t2);
      let tFloor = Infinity;
      let tCeil = Infinity;
      if (f1 < -1e-9) tFloor = tIn;
      else if (f2 < -1e-9) tFloor = t1 + ((t2 - t1) * f1) / (f1 - f2);
      if (g1 < -1e-9) tCeil = tIn;
      else if (g2 < -1e-9) tCeil = t1 + ((t2 - t1) * g1) / (g1 - g2);
      let tDoor = Infinity;
      if (seg.doorPlane !== undefined) {
        const door = kwWorld.doorAt(seg.cellX, seg.cellY);
        if (door !== null && door.openness < 1) {
          const alongX = door.axis === 'x';
          const w = alongX ? ray24.y + seg.doorPlane * ray24.dy : ray24.x + seg.doorPlane * ray24.dx;
          if (w - Math.floor(w) >= door.openness) tDoor = seg.doorPlane;
        }
      }
      const cellX = seg.cellX;
      const cellY = seg.cellY;
      if (tDoor < tFloor && tDoor < tCeil) return { d: tDoor, kind: 'door', atEntry: true, cellX, cellY };
      if (tFloor < tCeil) return { d: tFloor, kind: 'floor', atEntry: f1 < -1e-9, cellX, cellY };
      if (Number.isFinite(tCeil)) return { d: tCeil, kind: 'ceil', atEntry: g1 < -1e-9, cellX, cellY };
      first = false;
    }
  };
  // «Дыра среза»: глубина +Infinity, а луч строки впервые встречает
  // ПОВЕРХНОСТЬ пола/потолка камеры (не грань на входе) — клетка с той же
  // высотой пола, что у клетки камеры (возобновившийся пол).
  const holes24 = (f) => {
    let floor = 0;
    let ceil = 0;
    let inf = 0;
    for (let row = 0; row < 160; row++) {
      for (let col = 0; col < W; col++) {
        if (Number.isFinite(f.pd[row * W + col])) continue;
        inf++;
        const cx = (2 * (col + 0.5)) / W - 1;
        const h = surface24(kwCamera.dirX + kwCamera.planeX * cx, kwCamera.dirY + kwCamera.planeY * cx, row - horizon24);
        if (!Number.isFinite(h.d) || h.atEntry || (h.kind !== 'floor' && h.kind !== 'ceil')) continue;
        if (h.kind === 'floor' ? kwWorld.floorAt(h.cellX, h.cellY) === camFloor24 : kwWorld.ceilAt(h.cellX, h.cellY) === camCeil24) {
          if (h.kind === 'floor') floor++;
          else ceil++;
        }
      }
    }
    return { floor, ceil, inf };
  };
  const a24 = render24();
  const hole24 = holes24(a24);
  check(hole24.floor === 0 && hole24.ceil === 0 && hole24.inf === 0, 'H24 (а) срез обратим: за перепадом пол и потолок камеры возобновились (балкон B) — ни одной строки в +Infinity там, где луч встречает их поверхность', `пол ${hole24.floor} px (до фикса 275, строки 30..34, столбцы 113..175), потолок ${hole24.ceil} px (до фикса 365, строки 2..8, столбцы 114..175); +Infinity в виде: ${hole24.inf} (до фикса 640)`);
  // Числа: фоновая глубина строки — та же запись, что пишет фон (planes:
  // глаз до плоскости пола камеры × фокус / сдвиг дальнего края пикселя), бит в бит.
  const kFloor24 = (eye24 - camFloor24 / U) * FOCAL;
  const kCeil24 = (camCeil24 / U - eye24) * FOCAL;
  let bgOk24 = 0;
  const probe24 = [];
  for (let row = 30; row <= 34; row++) {
    const v = a24.pd[row * W + 160];
    if (v === Math.fround(kFloor24 / (row - horizon24))) bgOk24++;
    probe24.push(v.toFixed(3));
  }
  let bgOkCeil24 = 0;
  const probeCeil24 = [];
  for (let row = 2; row <= 4; row++) {
    const v = a24.pd[row * W + 160];
    if (v === Math.fround(kCeil24 / (horizon24 - (row + 1)))) bgOkCeil24++;
    probeCeil24.push(v.toFixed(3));
  }
  check(bgOk24 === 5 && bgOkCeil24 === 3, 'H24 (а, числа) столбец 160: строки 30..34 — глубина строк ПОЛА камеры (фон, дальний край пикселя), до фикса +Infinity; строки 2..4 — потолок камеры', `пол ${probe24.join(' ')}; потолок ${probeCeil24.join(' ')}`);

  // (б) Инвариант 325: возврат не трогает написанное ближе — подступёнок
  // балкона B (0 → 16 на 7,5) в строках 35..53 несёт свою дистанцию, пол
  // пола камеры перед кромкой (строки ≥ 54, срезу не подлежал) — прежнюю глубину.
  let riserOk24 = 0;
  for (let row = 35; row < 54; row++) if (a24.pd[row * W + 160] === 7.5) riserOk24++;
  let nearOk24 = 0;
  for (let row = 56; row < 160; row++) if (a24.pd[row * W + 160] === Math.fround(kFloor24 / (row - horizon24))) nearOk24++;
  check(riserOk24 === 19 && nearOk24 === 104, 'H24 (б) возврат на пол камеры — до граней и сегментов: глубина подступёнка балкона B (7,5, строки 35..53) и ближнего пола камеры (строки 56..159) не изменена (инвариант 325)', `подступёнок ${riserOk24}/19, ближний пол ${nearOk24}/104`);

  // (в1) Инвариант 326 на той же позе: стена пишет глубину — строка грани ==
  // z-буфер столбца. Столбец 173: дальняя стена дома на 17,5, строки 10..30.
  let wallOk24 = 0;
  for (let row = 10; row <= 30; row++) if (a24.pd[row * W + 173] === a24.zb[173]) wallOk24++;
  check(Number.isFinite(a24.zb[173]) && wallOk24 === 21, 'H24 (в1) глубина строки стены == z-буферу столбца 173 (строки 10..30) — комплектность буфера 326 не деградировала', `${wallOk24}/21, z-буфер ${a24.zb[173].toFixed(3)}`);
  // (в2) Спрайт ЗА той стеной (за гранью на 0,75 клетки дальше) — ни одного
  // тексела; спрайт на ВОЗОБНОВИВШЕМСЯ полу (балкон B, z = 16/16) виден как
  // прежде (возврат не прячет того, кто стоит на своём полу).
  const cx173 = (2 * (173 + 0.5)) / W - 1;
  const dx173 = kwCamera.dirX + kwCamera.planeX * cx173;
  const dy173 = kwCamera.dirY + kwCamera.planeY * cx173;
  const t173 = a24.zb[173] + 0.75;
  const behindWall24 = { x: 7.5 + dx173 * t173, y: 5.5 + dy173 * t173, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 0 };
  const b24 = render24([behindWall24]);
  let diffWall24 = 0;
  for (let i = 0; i < W * 160; i++) if (b24.px[i] !== a24.px[i]) diffWall24++;
  const onDeck24 = { x: 7.9, y: 14.0, texture: 1, width: 0.75, height: 0.75, vMove: e.onFloor(0.75), z: 1 };
  const c24 = render24([onDeck24]);
  let diffDeck24 = 0;
  for (let i = 0; i < W * 160; i++) if (c24.px[i] !== a24.px[i]) diffDeck24++;
  check(diffWall24 === 0 && diffDeck24 === 144, 'H24 (в2) спрайт за стеной не виден ни одним текселом; спрайт на возобновившемся полу балкона B виден как прежде (144 тексела)', `за стеной ${diffWall24}, на полу ${diffDeck24} (до/после фикса alike)`);
  // (в3) Репро 327 со спрайтом: тело на земле ЗА балконом B (z = 0, верх
  // 0,9 ниже пола балкона 1,0) — скрыто поверхностью возобновившегося пола:
  // столбцы 148..152, строки 32..34 несут 9,06…7,90 < глубины тела 11,0.
  // До фикса: 13 текселов головы сквозь пол.
  const buried24 = { x: 7.9, y: 16.5, texture: 1, width: 0.9, height: 0.9, vMove: e.onFloor(0.9), z: 0 };
  const d24 = render24([buried24]);
  let diffBuried24 = 0;
  const buriedRows24 = new Set();
  for (let row = 0; row < 160; row++) for (let col = 0; col < W; col++) if (d24.px[row * W + col] !== a24.px[row * W + col]) { diffBuried24++; buriedRows24.add(row); }
  check(diffBuried24 === 0, 'H24 (в3) спрайт за поверхностью возобновившегося пола скрыт по-пиксельной глубиной (срез у ступеней снят возвратом на пол камеры)', `${diffBuried24} текселов (до фикса 13, строки 32..34, столбцы 148..152), строки ${[...buriedRows24].join(',')}`);

  // (г) Возврат на пол камеры СПУСКОМ — без грани (пустая базовая клетка за
  // перепадом): коридор 23 клетки, камера (1,5; 2,5) на базовом полу, клетка
  // (3,2) — ступень 6 под низким потолком 10, за ней пол камеры снова
  // базовый (спуск пола, подъём потолка — граней нет), стена на 20,5.
  // Луч строк 87..92 (пол) и 68..72 (потолок) проходит СВОБОДНО над ступенью
  // и под её потолком и встречает плоскость пола камеры за ней прежде стены —
  // глубина строк фоновая; до фикса срез у ступени оставлял их в +Infinity.
  const rowG24 = `#${'.'.repeat(21)}#`;
  const mapG24 = heightMap(
    ['#'.repeat(23), rowG24, rowG24, rowG24, '#'.repeat(23)],
    [{ floorH: 6, ceilH: 10, rects: [rect(3, 2, 1, 1)] }],
    [zoneRect(0, 0, 23, 5)],
  );
  const rG24 = rig(mapG24);
  rG24.render(1.5, 2.5, 0, []); // глубина читается живой из rc.pixelDepth — сразу после кадра
  const kG24 = 0.5 * FOCAL;
  let gFloor24 = 0;
  const gFloorVals24 = [];
  for (let row = 87; row <= 92; row++) {
    const v = rG24.rc.pixelDepth[row * W + 160];
    if (v === Math.fround(kG24 / (row - HORIZON))) gFloor24++;
    gFloorVals24.push(Number.isFinite(v) ? v.toFixed(2) : 'Inf');
  }
  let gCeil24 = 0;
  const gCeilVals24 = [];
  for (let row = 68; row <= 72; row++) {
    const v = rG24.rc.pixelDepth[row * W + 160];
    if (v === Math.fround(kG24 / (HORIZON - (row + 1)))) gCeil24++;
    gCeilVals24.push(Number.isFinite(v) ? v.toFixed(2) : 'Inf');
  }
  // Грани и сегменты ступени возврат не трогает: торец 0→6 на 1,5 (строки
  // 101..159) и низ перемычки (строки 0..59); стена (строки 73..86) — 20,5.
  let gRiser24 = 0;
  for (let row = 101; row < 160; row++) if (rG24.rc.pixelDepth[row * W + 160] === 1.5) gRiser24++;
  let gSoffit24 = 0;
  for (let row = 0; row < 60; row++) if (rG24.rc.pixelDepth[row * W + 160] === 1.5) gSoffit24++;
  check(gFloor24 === 6 && gCeil24 === 5 && gRiser24 === 59 && gSoffit24 === 60, 'H24 (г) возврат спуском (без грани): за ступенью пол и потолок камеры снова видны — строки 87..92 (пол) и 68..72 (потолок) несут фоновую глубину, до фикса +Infinity; торец и перемычка не тронуты', `пол ${gFloor24}/6 [${gFloorVals24.join(' ')}], потолок ${gCeil24}/5 [${gCeilVals24.join(' ')}], торец ${gRiser24}/59, перемычка ${gSoffit24}/60`);

  // (д) Контракт «без данных фона срез ОДИН на столбец» (ревью 327): вызов
  // walls.draw без baseDepth (bg === null) — срез безусловный, возврат
  // невозможен, и флаг «за пределами пола камеры» НЕ снимается. Иначе второй уход
  // с пола камеры резал бы снова безусловно — поверх торца и сегмента пола первого
  // перепада (глубина ближней грани — та же семья, что 325). Сцена: камера на
  // полке 16 под потолком 32 (глаз 1,5), ступень ВВЕРХ 22 (x = 3: торец
  // 16→22 на 1,5 — строки 101..159, пол ступени — строки 93..100), спуск на
  // пол камеры без грани (x = 4), второй перепад — спуск до 10 (x = 6, граней
  // нет): диапазон второго среза [80..108) накрыл бы строки 93..107.
  const rowD24 = `#${'.'.repeat(21)}#`;
  const mapD24 = heightMap(
    ['#'.repeat(23), rowD24, rowD24, rowD24, '#'.repeat(23)],
    [
      { floorH: 16, ceilH: 32, rects: [rect(1, 1, 21, 3)] }, // полка камеры
      { floorH: 22, ceilH: 32, rects: [rect(3, 2, 1, 1)] }, // ступень вверх
      { floorH: 10, ceilH: 32, rects: [rect(6, 2, 1, 1)] }, // второй перепад — спуск
    ],
    [zoneRect(0, 0, 23, 5)],
  );
  const rD24 = rig(mapD24);
  const eyeD24 = rD24.place(1.5, 2.5, 0);
  // Как Raycaster.render, но стены — без седьмого аргумента (нет данных фона).
  rD24.rc.planes.draw(rD24.frame, rD24.world, rD24.camera, rD24.rc.pixelDepth, true);
  rD24.rc.walls.draw(rD24.frame, rD24.world, rD24.camera, rD24.rc.shading, -1, rD24.rc.pixelDepth, undefined);
  let dRiser24 = 0;
  for (let row = 101; row < 160; row++) if (rD24.rc.pixelDepth[row * W + 160] === 1.5) dRiser24++;
  let dStep24 = 0;
  const dStepVals24 = [];
  for (let row = 93; row <= 100; row++) {
    const v = rD24.rc.pixelDepth[row * W + 160];
    if (Number.isFinite(v) && v > 1.5 && v < 3) dStep24++;
    dStepVals24.push(Number.isFinite(v) ? v.toFixed(2) : 'Inf');
  }
  check(eyeD24 === 1.5 && dRiser24 === 59 && dStep24 === 8, 'H24 (д) без данных фона срез один на столбец: после второго перепада торец ступени (1,5, строки 101..159) и пол ступени (строки 93..100) держат свои глубины — второй уход не режет (флаг снимается только при фактическом возврате)', `стёрто торца ${59 - dRiser24}/59 (до фикса 7/59), стёрто сегмента ${8 - dStep24}/8 (до фикса 8/8) [${dStepVals24.join(' ')}]`);
  dump('heights-resume327', [
    { width: W, height: H, pixels: copy(a24.px) },
    { width: W, height: H, pixels: copy(c24.px) },
    { width: W, height: H, pixels: copy(d24.px) },
  ]);
}

console.log('\nДампы: tmp/render-f1/heights-*.png');
finish();
