// Смоук зон пола/потолка (SUMWOLF-116): индекс адаптера, рисование по клетке против
// по пиксельного эталона, таблица сборщика, настоящая карта; дампы — tmp/engine-66-116/zones-*.png
//   npm run test:zones   (или node tests/render/zones-smoke.mjs)
// Перенос из tmp/engine-66-116/zones-smoke.mjs (SUMWOLF-127), хелперы — ./lib.mjs.
import { W, H, loadBundle, makeCanvas, shown, copy, rgbFrame, crop, writeSheet, check, finish, gcsDuring, msPerCall } from './lib.mjs';

const m = await loadBundle('bench');
const { CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, VIEW_3D, engine } = m;
const { Camera, DistanceShading, FrameBuffer, PlaneRenderer, SnapshotWorld, pixelToRgb, toPixel, shadeInt32 } = engine;

const TOKEN = new Map(Object.entries(P).map(([k, v]) => [v, k]));
const tokenName = (c) => TOKEN.get(c) ?? `0x${c.toString(16)}`;
const DT = 1000 / 60;

// Стиль и таблица сборщика — те же числа, что canvas-renderer.ts.
const STYLE = { floor: P.G2, ceiling: P.G1, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 };
const ZONES = [
  { zone: 'A', floor: P.G2, ceiling: P.G1 },
  { zone: 'B', floor: P.EARTH1, ceiling: P.G1 },
  { zone: 'C', floor: P.PELENA1, ceiling: P.G0 },
];
// Пиксели пар по номеру пары: 0 — базовая, дальше — записи таблицы (A, B, C).
const FLOOR_PX = [toPixel(STYLE.floor), ...ZONES.map((z) => toPixel(z.floor))];
const CEIL_PX = [toPixel(STYLE.ceiling), ...ZONES.map((z) => toPixel(z.ceiling))];
const FOCAL = W / (2 * Math.tan(((66 * Math.PI) / 180) / 2));
const EYE = FOCAL / 2;
const cameraX = (col) => (2 * (col + 0.5)) / W - 1;
const raidMap = createRaidMap().map; // MapSnapshot: width, height, cells, zones

console.log('\n== Z. Адаптер: индекс «клетка → зона» по MapSnapshot.zones ==');
{
  const world = new SnapshotWorld(new Map(), ZONES);
  world.setMap(raidMap);
  const at = (x, y) => world.zoneAt(x, y);
  check(at(11, 3) === 1 && at(8, 9) === 2 && at(22, 24) === 3, 'Z1 клетка карты → номер записи таблицы: A → 1, B → 2, C → 3', `${at(11, 3)} ${at(8, 9)} ${at(22, 24)}`);
  const doors = [[9, 5], [16, 8], [5, 16], [16, 22]];
  check(doors.every(([x, y]) => at(x, y) === 0), 'Z1 …четыре стыковые двери вне регионов → 0 (базовая пара: под открытой дверью пол A)', doors.map(([x, y]) => at(x, y)).join(' '));
  // Свободные клетки: каждая ровно в одной зоне — A 183 / B 317 / C 118 (данные content).
  const counts = [0, 0, 0, 0];
  let free = 0;
  const grid = new Uint8Array(raidMap.width * raidMap.height);
  for (let y = 0; y < raidMap.height; y++) for (let x = 0; x < raidMap.width; x++) {
    if (raidMap.cells[y * raidMap.width + x] !== 0) continue;
    free++;
    const z = at(x, y);
    counts[z]++;
    grid[y * raidMap.width + x] = z;
  }
  check(free === 622 && counts[1] === 183 && counts[2] === 317 && counts[3] === 118, 'Z2 622 свободные клетки: A 183 / B 317 / C 118 — как в данных карты', `free ${free}, ${counts.slice(1).join(' / ')}`);
  check(at(-1, 0) === 0 && at(0, -1) === 0 && at(raidMap.width, 3) === 0 && at(3, raidMap.height) === 0, 'Z2 …вне карты — 0');
  // Стены в прямоугольнике — той же зоны: для кадра безразлично, индекс это допускает.
  const wallInB = [];
  for (let y = 6; y <= 13 && wallInB.length === 0; y++) for (let x = 3; x <= 13; x++) if (raidMap.cells[y * raidMap.width + x] !== 0) { wallInB.push(`${x},${y}→${at(x, y)}`); break; }
  console.log(`  (стена внутри региона B: ${wallInB.join(' ') || 'нет'} — индекс не различает стену и пол)`);
  // Индекс строится один раз на карту.
  const built = world.zoneIndexBuilds;
  world.setMap(raidMap);
  world.setDoors([]);
  world.setDoors([]);
  check(world.zoneIndexBuilds === built && built === 1, 'Z3 индекс строится один раз на карту: та же ссылка и setDoors его не трогают', `${built} → ${world.zoneIndexBuilds}`);
  world.setMap({ ...raidMap, cells: [...raidMap.cells] });
  check(world.zoneIndexBuilds === 2 && at(11, 3) === 1, 'Z3 …другая карта (новая ссылка) — индекс строится заново', `${world.zoneIndexBuilds}`);

  // Правила на ошибочных данных.
  const mapOf = (zones) => ({ width: 4, height: 3, cells: new Array(12).fill(0), zones });
  const w2 = new SnapshotWorld(new Map(), ZONES);
  w2.setMap(mapOf([
    { zone: 'B', rects: [{ x: 0, y: 0, w: 2, h: 3 }] },
    { zone: 'A', rects: [{ x: 1, y: 0, w: 3, h: 3 }, { x: 10, y: 10, w: 5, h: 5 }, { x: 1.5, y: 0, w: 1, h: 1 }, { x: 2, y: 2, w: 0, h: 1 }] },
    { zone: 'Q', rects: [{ x: 3, y: 2, w: 1, h: 1 }] },
  ]));
  const row = (y) => [0, 1, 2, 3].map((x) => w2.zoneAt(x, y)).join('');
  check(row(0) === '2211' && row(1) === '2211' && row(2) === '2211', 'Z4 первая по порядку запись побеждает (B перекрыта A только там, где B ещё не легла); зона без записи в таблице — вне зон', `${row(0)} ${row(1)} ${row(2)}`);
  w2.setMap(mapOf([]));
  check([0, 1, 2, 3].every((x) => w2.zoneAt(x, 0) === 0), 'Z4 …карта без зон (zones: []) — все клетки вне зон');
  let threw = null;
  try { w2.setMap({ width: 1, height: 1, cells: [0] }); } catch (e) { threw = e.message; }
  check(threw !== null && threw.includes('zones'), 'Z4 …карта без поля zones — ошибка с именем поля (поле обязательное, ADR-0004 п. 22)', threw ?? '');
  const w3 = new SnapshotWorld(new Map());
  w3.setMap(raidMap);
  check(w3.zoneAt(8, 9) === 0, 'Z5 адаптер без таблицы зон: любой клетке — 0 (базовая пара)', `${w3.zoneAt(8, 9)}`);
  console.log('  (карта зон сверху вниз: A g2, B earth1, C pelena1, вне зон/стены — g1)');
}

// Эталон: мир-прямоугольники + по пиксельная формула.
const rectWorld = (rects, zonesTable = ZONES) => {
  const indexOf = (zone) => zonesTable.findIndex((z) => z.zone === zone) + 1;
  const list = rects.map((r) => ({ ...r, slot: indexOf(r.zone) }));
  return {
    cellAt: () => 0,
    doorAt: () => null,
    zoneAt(x, y) {
      for (const r of list) if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return r.slot;
      return 0;
    },
  };
};
const shading = new DistanceShading(STYLE.darkNear, STYLE.darkFar, STYLE.darkLevels, STYLE.darkSideFactor);
/** Допуск грани: точка мира ближе этого к ребру клетки — «на грани», обе клетки равноправны. */
const EDGE_EPS = 1e-9;
const TAN_HALF = Math.tan(((66 * Math.PI) / 180) / 2);
/**
 * Ожидаемый кадр по прямой формуле (та же геометрия, без отрезков): пиксели и
 * маска пикселей, чья точка мира лежит на ребре клетки (в пределах EDGE_EPS).
 * Пары плоскостей — по умолчанию копия смоука (A/B/C); секция K подаёт
 * настоящую таблицу сборщика (шесть строк).
 */
function reference(px, py, angle, world, width = W, height = H, vx = VIEW_3D.x, vy = VIEW_3D.y, vw = VIEW_3D.width, vh = VIEW_3D.height, floorPx = FLOOR_PX, ceilPx = CEIL_PX) {
  const out = new Uint32Array(width * height);
  const edge = new Uint8Array(width * height);
  const dirX = Math.cos(angle), dirY = Math.sin(angle);
  const planeX = -Math.sin(angle) * TAN_HALF;
  const planeY = Math.cos(angle) * TAN_HALF;
  const horizon = vy + vh / 2;
  for (let y = vy; y < vy + vh; y++) {
    const isCeiling = y + 0.5 < horizon;
    const shift = isCeiling ? horizon - (y + 0.5) : y + 0.5 - horizon;
    const dist = EYE / shift;
    const factor = shading.factor(dist);
    for (let col = vx; col < vx + vw; col++) {
      const cx = (2 * (col + 0.5)) / width - 1;
      const wx = px + dist * (dirX + planeX * cx);
      const wy = py + dist * (dirY + planeY * cx);
      const zone = world.zoneAt(Math.floor(wx), Math.floor(wy));
      const base = zone >= 0 && zone < floorPx.length ? zone : 0;
      out[y * width + col] = shadeInt32(isCeiling ? ceilPx[base] : floorPx[base], factor) >>> 0;
      const fx = Math.abs(wx - Math.round(wx)), fy = Math.abs(wy - Math.round(wy));
      if (fx < EDGE_EPS * (1 + Math.abs(wx)) || fy < EDGE_EPS * (1 + Math.abs(wy))) edge[y * width + col] = 1;
    }
  }
  return { pixels: out, edge };
}
/** Число расхождений кадра с эталоном вне пикселей «на ребре»; и сколько ребровых исключено. */
function compare(frame, ref) {
  let diff = 0, edges = 0;
  for (let i = 0; i < ref.pixels.length; i++) {
    if (ref.edge[i] !== 0) { edges++; continue; }
    if (frame.pixels[i] !== ref.pixels[i]) diff++;
  }
  return { diff, edges };
}
const makePlanes = (viewport, zones = ZONES, width = W, height = H) =>
  new PlaneRenderer(width, height, FOCAL, viewport, STYLE, shading, zones);

console.log('\n== P. PlaneRenderer: по клетке — против по пиксельного эталона ==');
{
  const rects = [
    { zone: 'A', x: 0, y: 0, w: 4, h: 4 },
    { zone: 'B', x: 4, y: 0, w: 4, h: 4 },
    { zone: 'C', x: 0, y: 4, w: 8, h: 4 },
  ];
  const world = rectWorld(rects);
  const planes = makePlanes(VIEW_3D);
  const frame = new FrameBuffer(W, H);
  const cam = new Camera();
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let poses = 0, bad = 0, worst = null, edgePixels = 0;
  for (let i = 0; i < 400; i++) {
    const px = -0.5 + rnd() * 9, py = -0.5 + rnd() * 9, angle = rnd() * 2 * Math.PI;
    // Осевые и «красивые» позы — отдельь: на них точка часто лежит ровно на грани.
    const nice = [[2.5, 2.5, 0], [2.5, 2.5, Math.PI], [4, 4, Math.PI / 4], [3.5, 1.5, Math.PI / 2], [1.5, 3.5, -Math.PI / 2], [4.5, 0.5, 0.0001]];
    const [x, y, a] = i < nice.length ? nice[i] : [px, py, angle];
    cam.set(x, y, a);
    frame.pixels.fill(0);
    planes.draw(frame, world, cam);
    const { diff, edges } = compare(frame, reference(x, y, a, world));
    poses++;
    edgePixels += edges;
    if (diff > 0) { bad++; if (!worst || diff > worst.diff) worst = { x, y, a, diff }; }
  }
  check(bad === 0, `P1 ${poses} поз (случайные, осевые и «на грани»): кадр побайтно равен по пиксельному эталону`, worst ? `${bad} поз расходятся, худшая ${worst.diff} px в (${worst.x.toFixed(3)}, ${worst.y.toFixed(3)}, ${worst.a.toFixed(4)})` : `расхождений нет; исключено ${edgePixels} px на рёбрах клеток`);

  // Зона видна по клетке, не по позиции: стоя в A у границы (x = 4), в кадре пол A и B.
  const zonesBelow = (x, y, a, world) => {
    const dirX = Math.cos(a), dirY = Math.sin(a);
    const planeX = -Math.sin(a) * Math.tan(((66 * Math.PI) / 180) / 2);
    const planeY = Math.cos(a) * Math.tan(((66 * Math.PI) / 180) / 2);
    const counts = new Map();
    for (let row = 80; row < 160; row++) {
      const dist = EYE / (row + 0.5 - 80);
      for (let col = 0; col < W; col++) {
        const cx = cameraX(col);
        const zone = world.zoneAt(Math.floor(x + dist * (dirX + planeX * cx)), Math.floor(y + dist * (dirY + planeY * cx)));
        if (dist < 18) counts.set(zone, (counts.get(zone) ?? 0) + 1);
      }
    }
    return counts;
  };
  const inA = zonesBelow(1.5, 2.5, 0, world);
  check((inA.get(1) ?? 0) > 500 && (inA.get(2) ?? 0) > 500, 'P2 оперативник стоит в A у границы (x = 4): в кадре видно и A, и B — по клетке пикселя, не по позиции', [...inA].map(([z, n]) => `${['вне', 'A', 'B', 'C'][z]}:${n}`).join(' '));
  // За dark-far всё чёрное — какая бы зона ни была.
  cam.set(2.5, 2.5, 0);
  frame.pixels.fill(0);
  planes.draw(frame, world, cam);
  let horizonBlack = true;
  for (let y = 74; y < 86; y++) for (let x = 0; x < W; x++) if (frame.pixels[y * W + x] !== toPixel(P.G0)) horizonBlack = false;
  check(horizonBlack, 'P2 …строки у горизонта (за dark-far) чёрные во всех зонах');
  // Граница зон лежит на ребре клетки: в строке у ног — один резкий переход A → B.
  cam.set(1.5, 2.5, 0);
  frame.pixels.fill(0);
  planes.draw(frame, world, cam);
  const rowY = 159;
  const dist159 = EYE / (rowY + 0.5 - 80);
  const g2px = toPixel(P.G2), earthpx = toPixel(P.EARTH1);
  let lastG2 = -1, firstEarth = W;
  for (let x = 0; x < W; x++) {
    const v = frame.pixels[rowY * W + x];
    if (v === g2px) lastG2 = x;
    if (v === earthpx && firstEarth === W) firstEarth = x;
  }
  const transitions = (() => { let n = 0; for (let x = 1; x < W; x++) if (frame.pixels[rowY * W + x] !== frame.pixels[rowY * W + x - 1]) n++; return n; })();
  // Смотрим вдоль +x: wx = 1.5 + dist (одинаково по строке), граница x = 4 — в строках дальше 2,5 клеток.
  check(rowY === 159 && Math.abs(dist159 - 1.55) < 0.01 && lastG2 === W - 1 && firstEarth === W, 'P2 …строка у ног (1,55 клетки вперёд, зона A): вся g2, переходов нет', `последняя g2 ${lastG2}, первая earth1 ${firstEarth === W ? '—' : firstEarth}`);
  cam.set(3.5, 1.5, Math.PI / 2);
  frame.pixels.fill(0);
  planes.draw(frame, world, cam);
  let tr = 0, at = -1;
  for (let x = 1; x < W; x++) if (frame.pixels[rowY * W + x] !== frame.pixels[rowY * W + x - 1]) { tr++; at = x; }
  const allTokens = [g2px, earthpx].includes(frame.pixels[rowY * W]) && [g2px, earthpx].includes(frame.pixels[rowY * W + W - 1]);
  // Граница x = 4: cameraX = −0,5 / (dist · tan 33°) → столбец ≈ 80 (поза «на грани»: ±1 столбец).
  check(tr === 1 && allTokens && Math.abs(at - 80) <= 1 && pixelToRgb(frame.pixels[rowY * W]) === P.EARTH1, 'P2 …строка у ног поперёк границы: слева B (earth1), один резкий переход, справа A (g2); ребро клетки — расчётный столбец 80 ± 1', `переходов ${tr}, столбец ${at}`);
  // Без таблицы зон — прежняя заливка строками, мир и камера не нужны; кадр равен эталону с одной парой.
  const plain = makePlanes(VIEW_3D, []);
  frame.pixels.fill(0);
  plain.draw(frame);
  const refPlain = reference(2.5, 2.5, 0.3, rectWorld([]));
  check(frame.pixels.every((v, i) => i >= 160 * W || v === refPlain.pixels[i]), 'P3 таблицы зон нет: заливка строками без мира и камеры, кадр равен эталону базовой пары');

  let threw = null;
  try { planes.draw(frame); } catch (e) { threw = e.message; }
  check(threw !== null && threw.includes('zoneAt'), 'P4 таблица зон задана, мир не передан — исключение (не базовая пара молча)', threw ?? '');

  // Индекс мимо таблицы — базовая пара.
  const odd = { cellAt: () => 0, doorAt: () => null, zoneAt: (x, y) => (x + y) % 3 === 0 ? 99 : (x + y) % 3 === 1 ? -1 : 1.5 };
  cam.set(2.5, 2.5, 0);
  frame.pixels.fill(0);
  planes.draw(frame, odd, cam);
  const refOdd = reference(2.5, 2.5, 0, { zoneAt: () => 0 });
  check(frame.pixels.every((v, i) => i >= 160 * W || v === refOdd.pixels[i]), 'P5 индекс мимо таблицы (99, −1, 1.5) — базовая пара, кадр не бросает');

  // Вид-окно и нечётная высота: горизонт полуцелый — строка на горизонте чёрная, обход не зацикливается.
  const win = { x: 40, y: 17, width: 200, height: 121 };
  const planesWin = makePlanes(win, ZONES, W, H);
  cam.set(3.5, 1.5, 0.7);
  frame.pixels.fill(0);
  planesWin.draw(frame, world, cam);
  const refWin = reference(3.5, 1.5, 0.7, world, W, H, win.x, win.y, win.width, win.height);
  let inside = 0, outside = 0, edges = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inView = x >= win.x && x < win.x + win.width && y >= win.y && y < win.y + win.height;
    if (inView) {
      if (refWin.edge[y * W + x] !== 0) { edges++; continue; }
      if (frame.pixels[y * W + x] !== refWin.pixels[y * W + x]) inside++;
    } else if (frame.pixels[y * W + x] !== 0) outside++;
  }
  const midRow = win.y + Math.floor(win.height / 2);
  let midBlack = true;
  for (let x = win.x; x < win.x + win.width; x++) if (frame.pixels[midRow * W + x] !== toPixel(P.G0)) midBlack = false;
  check(inside === 0 && outside === 0 && midBlack, 'P6 вид-окно 200×121 с нечётной высотой: внутри — эталон (строка на горизонте чёрная), вне вида — ни пикселя', `${inside} внутри (рёбра ${edges}), ${outside} снаружи`);
  // Негодная запись таблицы — исключение при создании.
  const bad1 = (() => { try { makePlanes(VIEW_3D, [{ zone: '', floor: 1, ceiling: 1 }]); return null; } catch (e) { return e.message; } })();
  const bad2 = (() => { try { makePlanes(VIEW_3D, [{ zone: 'A', floor: Number.NaN, ceiling: 1 }]); return null; } catch (e) { return e.message; } })();
  check(bad1 !== null && bad2 !== null, 'P7 запись таблицы без ключа или с негодным цветом — исключение при создании');
}

console.log('\n== A. Точка сборки: зоны A/B/C на настоящей карте ==');
{
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  const sim = new Sim(20261126, createRaidMap(), 'assault');
  sim.update(DT);
  const base = sim.getSnapshot();
  const openAll = (snap) => ({ ...snap, doors: snap.doors.map((d) => ({ ...d, openness: 1, state: 'open' })) });
  // Позу задаём Ведущему: камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4);
  // Отряд из одного — Ведущий место 0. Поля player в снапшоте нет (SUMWOLF-163).
  const at = (x, y, angle) => {
    const pose = { ...base.players[base.leadPlayerId], x, y, angle };
    return openAll({ ...base, players: [pose], entities: [], events: [] });
  };
  const planesOnly = new FrameBuffer(W, H);
  const withWalls = new FrameBuffer(W, H);
  // Гистограмма видимого пола (не закрытого стенами и дверями): этап + стены поверх.
  const histogram = (x, y, angle) => {
    game.draw(at(x, y, angle));
    planesOnly.pixels.fill(0);
    game.raycaster.planes.draw(planesOnly, game.world, game.camera);
    withWalls.pixels.set(planesOnly.pixels);
    game.raycaster.walls.draw(withWalls, game.world, game.camera, game.raycaster.shading);
    const counts = new Map();
    const dirX = Math.cos(angle), dirY = Math.sin(angle);
    const planeX = -Math.sin(angle) * TAN_HALF;
    const planeY = Math.cos(angle) * TAN_HALF;
    let covered = 0;
    for (let row = 80; row < 160; row++) {
      const dist = EYE / (row + 0.5 - 80);
      if (dist >= 18) continue;
      for (let col = 0; col < W; col++) {
        if (withWalls.pixels[row * W + col] !== planesOnly.pixels[row * W + col]) { covered++; continue; }
        const cx = cameraX(col);
        const zone = game.world.zoneAt(Math.floor(x + dist * (dirX + planeX * cx)), Math.floor(y + dist * (dirY + planeY * cx)));
        counts.set(zone, (counts.get(zone) ?? 0) + 1);
      }
    }
    return { counts, covered, planes: new Uint32Array(planesOnly.pixels) };
  };
  // Поза у стыковой двери, где в кадре видно и A (или клетку двери — базовую пару), и зону за проёмом.
  const bestPose = (doorX, doorY, want) => {
    let best = null;
    for (let dx = -3; dx <= 3; dx += 0.5) for (let dy = -3; dy <= 3; dy += 0.5) {
      const x = doorX + 0.5 + dx, y = doorY + 0.5 + dy;
      if (raidMap.cells[Math.floor(y) * raidMap.width + Math.floor(x)] !== 0) continue;
      for (let k = 0; k < 16; k++) {
        const angle = (k / 16) * 2 * Math.PI;
        const { counts } = histogram(x, y, angle);
        const near = (counts.get(1) ?? 0) + (counts.get(0) ?? 0);
        const far = counts.get(want) ?? 0;
        const score = Math.min(near, far);
        if (!best || score > best.score) best = { x, y, angle, score, near, far };
      }
    }
    return best;
  };
  const seams = [
    ['стык A→B, дверь (9,5)', 9, 5, 2],
    ['стык A→B, дверь (16,8)', 16, 8, 2],
    ['стык A→B, дверь (5,16)', 5, 16, 2],
    ['стык A→C, дверь (16,22)', 16, 22, 3],
  ].map(([name, dx, dy, want]) => ({ name, want, ...bestPose(dx, dy, want) }));
  const shots = [
    ['A «Рубеж», Тамбур', 11.5, 3.5, 0, 1],
    ['B «Рейдеры», казармы', 8.5, 9.5, Math.PI, 2],
    ['C «Логово»', 22.5, 24.5, Math.PI / 2, 3],
    ...seams.map((s) => [`${s.name}: (${s.x}, ${s.y}) → ${s.angle.toFixed(2)}`, s.x, s.y, s.angle, s.want]),
  ];
  const frames = [];
  const NAME = ['вне зон', 'A', 'B', 'C'];
  for (const [name, x, y, angle, want] of shots) {
    const { counts, covered, planes } = histogram(x, y, angle);
    frames.push(copy(shown(state)));
    // Только пол и потолок: кадр этапа против по пиксельного эталона (тот же мир адаптера).
    planesOnly.pixels.set(planes);
    const { diff, edges } = compare(planesOnly, reference(x, y, angle, game.world));
    const summary = [...counts].sort((p, q) => q[1] - p[1]).map(([z, n]) => `${NAME[z]}:${n}`).join(' ');
    check(diff === 0, `A1 ${name}: пол и потолок побайтно равны по пиксельному эталону (индекс адаптера + таблица сборщика)`, `${diff} px различий (на рёбрах ${edges}); стен закрыто ${covered} px пола`);
    const isSeam = name.startsWith('стык');
    if (isSeam) {
      const far = counts.get(want) ?? 0;
      const nearA = counts.get(1) ?? 0;
      const doorCell = counts.get(0) ?? 0;
      check(nearA > 300 && far > 300, `A2 ${name.split(':')[0]}: в кадре обе зоны стыка — A (${nearA} px) и ${NAME[want]} (${far} px); под открытой дверью — базовая пара (${doorCell} px)`, summary);
    } else {
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const foreign = total - (counts.get(want) ?? 0) - (counts.get(0) ?? 0);
      check((counts.get(want) ?? 0) / total > 0.95 && foreign / total < 0.02, `A2 ${name}: видимый пол — зона ${NAME[want]} (чужие зоны — не больше 2 %: щели открытых дверей)`, `${summary}; чужих ${(100 * foreign / total).toFixed(2)} %`);
    }
  }
  console.log(writeSheet('zones-ABC', frames.slice(0, 3).map((p) => rgbFrame(p, pixelToRgb)), 2), '— A «Рубеж» / B «Рейдеры» / C «Логово»');
  console.log(writeSheet('zones-boundaries', frames.slice(3).map((p) => rgbFrame(p, pixelToRgb)), 2), '— стыки: двери (9,5), (16,8), (5,16), (16,22) — зона за проёмом видна');
  // Клетки вне зон — базовая пара: под открытой стыковой дверью пол как в A.
  check(game.world.zoneAt(9, 5) === 0 && game.world.zoneAt(16, 8) === 0, 'A3 стыковые двери — клетки вне зон: базовая пара (та же g2 / g1, что зона A)');
  // Деградация не зональна — по построению: Degradation.draw(frame, remainMs, totalMs, tick) не получает
  // ни мира, ни зон; проверяем, что полоса ложится и в A, и в C — полосой от краёв кадра.
  const low = (snap) => ({ ...snap, timerRemainMs: Math.round(snap.timerTotalMs * 0.04) });
  const bandOf = (snap) => {
    game.draw(snap);
    const calm = copy(shown(state));
    game.draw(low(snap));
    const deg = copy(shown(state));
    const band = { n: 0, far: 0 };
    for (let i = 0; i < W * H; i++) {
      if (calm[i] === deg[i]) continue;
      band.n++;
      const x = i % W, y = Math.floor(i / W);
      // Полоса «Необратимости» — до 44 px от края кадра, «языки» — ещё до +8 px (§5.3).
      if (y < 160 && Math.min(x, W - 1 - x, y, 159 - y) >= 52) band.far++;
    }
    return band;
  };
  const bandA = bandOf(at(11.5, 3.5, 0));
  const bandC = bandOf(at(22.5, 24.5, Math.PI / 2));
  // Пятый аргумент draw — неприкосновенные блоки кадра (бейджи мест, SUMWOLF-153): в сингле их нет.
  check(game.degradation.draw.length === 5 && bandA.n > 2000 && bandC.n > 2000 && bandA.far === 0 && bandC.far === 0, 'A4 Деградация не зональна: draw(frame, remainMs, totalMs, tick[, keepOut]) без мира и зон; полоса ложится полосой ≤ 44 + 8 px от краёв и в A, и в C', `A ${bandA.n} px, C ${bandC.n} px (в C пол сам pelena1 — точки Пелены pelena1 с ним сливаются, art-director)`);
  // Замер: целые кадры из точки сборки, 7 точек.
  const path = shots.map(([, x, y, angle]) => at(x, y, angle));
  let k = 0;
  const draw = () => game.draw(path[k++ % path.length]);
  const ms = msPerCall(draw, 6000);
  const gcs = await gcsDuring(draw, 20000);
  console.log(`  (замер: CanvasRenderer.draw, 7 точек A/B/C и стыков: ${ms.toFixed(4)} мс/кадр, ${gcs} GC / 20 000 кадров — минимум из 3 окон)`);
}

console.log('\n== K. Краков: зоны D/E/F — словарь §2.5.1, настоящая таблица сборщика и карта R1 (SUMWOLF-269) ==');
{
  const { createKrakowRaidMap, createWallTextures, textureIds, RAID_MAPS, RAID1_ID, KRAKOW_RAID_ID, WALL_STONE, WALL_BARRACKS, WALL_METAL } = m;
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  // Таблица сборщика — НАСТОЯЩАЯ (canvas-renderer.ts, ZONE_PLANE_STYLES): у рейкастера
  // она закрытое поле TS — в рантайте обычное поле (прецедент: sim.s в integration-smoke).
  const table = game.raycaster.zoneStyles;
  const keys = table.map((z) => z.zone).join('');
  check(keys === 'ABCDEF', 'K1 таблица сборщика закрыта по ZoneId: шесть строк A..F по порядку ключей Record; D/E/F после A/B/C — индексы raid-1 (1..3) не сдвинулись', keys);
  const strip = (rows) => rows.map((z) => ({ zone: z.zone, floor: z.floor, ceiling: z.ceiling }));
  check(JSON.stringify(strip(table.slice(0, 3))) === JSON.stringify(ZONES), 'K1 …первые три строки — те же числа, что копия смоука (ZONES): A g2/g1, B earth1/g1, C pelena1/g0', JSON.stringify(strip(table.slice(0, 3))));
  const row = (zone) => table.find((z) => z.zone === zone);
  const DEF = [['D', P.ASH2, P.ASH1], ['E', P.G2, P.G1], ['F', P.ASH1, P.G0]];
  check(DEF.every(([z, f, c]) => row(z)?.floor === f && row(z)?.ceiling === c),
    'K2 пол / потолок D/E/F — базовые токены таблицы §2.5.1: D «Пепелище» ash2 / ash1, E «База Искр» g2 / g1, F «Огненный разлом» ash1 / g0 (без багрового и морока в плоскостях — §2.11)',
    DEF.map(([z]) => `${z} ${tokenName(row(z)?.floor)}/${tokenName(row(z)?.ceiling)}`).join('; '));
  // Грани: id обязан быть настоящей стеной таблицы — иначе грань рисуется заглушкой-ошибкой.
  const wallTex = createWallTextures();
  const live = (id) => Number.isInteger(id) && id > 0 && wallTex[id] !== undefined && wallTex[id].pixels.some((p) => p !== 0);
  const faceText = table.map((z) => `${z.zone} ${z.riser}/${z.soffit}`).join('; ');
  check(table.every((z) => live(z.riser) && live(z.soffit)), 'K3 riser / soffit всех шести строк — id настоящих стен (не 0, не пустая заглушка «id не используется»)', faceText);
  // Храповик: канонические id §2.5.1 (11 кирпич, 12 бетон, 13 металл) — как только visuals их заведёт.
  const canonReady = ['BRICK', 'CONCRETE', 'METAL'].every((n) => typeof textureIds[`WALL_KRAKOW_${n}`] === 'number');
  const D = row('D');
  const E = row('E');
  const F = row('F');
  if (canonReady) {
    const { WALL_KRAKOW_BRICK, WALL_KRAKOW_CONCRETE, WALL_KRAKOW_METAL } = textureIds;
    check(D.riser === WALL_KRAKOW_BRICK && D.soffit === WALL_KRAKOW_CONCRETE && E.riser === WALL_KRAKOW_CONCRETE && E.soffit === WALL_KRAKOW_METAL && F.riser === WALL_KRAKOW_METAL && F.soffit === WALL_KRAKOW_METAL,
      'K4 WALL_KRAKOW_* заведены (visuals): грани D/E/F — словарь §2.5.1 (11/12, 12/13, 13/13); временные подмены сняты', faceText);
  } else {
    check(D.riser === WALL_BARRACKS && D.soffit === WALL_STONE && E.riser === WALL_STONE && E.soffit === WALL_METAL && F.riser === WALL_METAL && F.soffit === WALL_METAL,
      'K4 WALL_KRAKOW_* в словаре ещё нет (visuals): грани D/E/F — ВРЕМЕННЫЕ подмены материала легенды R1 (кирпич → казарма, бетон → кладка МИСП, сталь → WALL_METAL); с появлением id проверка потребует словарь §2.5.1', faceText);
  }
  check(RAID1_ID === 'sumwolf-raid-1' && KRAKOW_RAID_ID === 'krakow-bubble' && Object.keys(RAID_MAPS).join(',') === 'sumwolf-raid-1,krakow-bubble,sumwolf-raid-3,sumwolf-raid-4,sumwolf-raid-8,sumwolf-raid-9' && JSON.stringify(await RAID_MAPS[KRAKOW_RAID_ID]()) === JSON.stringify(createKrakowRaidMap()),
    'K5 реестр RAID_MAPS (данные): 6 записей — raid-1 «sumwolf-raid-1», R1 «krakow-bubble», R3 «sumwolf-raid-3», R4 «sumwolf-raid-4» (SUMWOLF-342), R8 «sumwolf-raid-8», R9 «sumwolf-raid-9» (SUMWOLF-360, «в конец»); ленивая фабрика R1 (ADR-0009 п. А, динамический import) собирает ту же карту, что собрала секция', Object.keys(RAID_MAPS).join(', '));

  // Плоский мир-прямоугольники D/E/F против по пиксельного эталона — с НАСТОЯЩЕЙ таблицей.
  // С SUMWOLF-316 настоящая таблица несёт ЛИСТЫ горизонталей (floorSheet /
  // ceilingSheet зон D/E/F): путь листов — per-pixel casting, его эталоны —
  // heights-smoke H17 (world-lock UV, формула точки мира, перф-гейт §2.5.3).
  // Здесь — устав секции K: индекс пар и сплошные токены, поэтому фон строится
  // на бессheet-проекции той же таблицы (сами токены остаются записью зоны —
  // «плоскость есть язык зоны» для пар без листа).
  const tableNoSheets = table.map((z) => ({ zone: z.zone, floor: z.floor, ceiling: z.ceiling, riser: z.riser, soffit: z.soffit }));
  const sheetOf = (letter) => table.find((z) => z.zone === letter)?.floorSheet ?? null;
  const floorPx6 = [toPixel(STYLE.floor), ...table.map((z) => toPixel(z.floor))];
  const ceilPx6 = [toPixel(STYLE.ceiling), ...table.map((z) => toPixel(z.ceiling))];
  const worldDEF = rectWorld([
    { zone: 'D', x: 0, y: 0, w: 4, h: 4 },
    { zone: 'E', x: 4, y: 0, w: 4, h: 4 },
    { zone: 'F', x: 0, y: 4, w: 8, h: 4 },
  ], table);
  const planesDEF = new PlaneRenderer(W, H, FOCAL, VIEW_3D, STYLE, shading, tableNoSheets);
  const frameDEF = new FrameBuffer(W, H);
  const cam = new Camera();
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let poses = 0;
  let bad = 0;
  let worst = 0;
  for (let i = 0; i < 200; i++) {
    const x = -0.5 + rnd() * 9;
    const y = -0.5 + rnd() * 9;
    const a = rnd() * 2 * Math.PI;
    cam.set(x, y, a);
    frameDEF.pixels.fill(0);
    planesDEF.draw(frameDEF, worldDEF, cam);
    const { diff } = compare(frameDEF, reference(x, y, a, worldDEF, W, H, VIEW_3D.x, VIEW_3D.y, VIEW_3D.width, VIEW_3D.height, floorPx6, ceilPx6));
    poses++;
    if (diff > 0) {
      bad++;
      worst = Math.max(worst, diff);
    }
  }
  check(bad === 0, `K6 ${poses} поз плоского мира D | E / F: кадр побайтно равен по пиксельному эталону с настоящей таблицей (пар 7: базовая + 6)`, bad ? `${bad} поз расходятся, худшая ${worst} px` : 'расхождений нет');
  // Токены по клетке: пол в строке у ног (159) и потолок в строке 0 — дистанция 1,55 < 1,567,
  // ступень затемнения 15 = без затемнения (строка 1 уже на ступени 14).
  const probes = [
    ['D «Пепелище»', 1.5, 2.5, 0, P.ASH2, P.ASH1],
    ['E «База Искр»', 5.5, 2.5, 0, P.G2, P.G1],
    ['F «Огненный разлом»', 2.5, 5.5, 0, P.ASH1, P.G0],
  ];
  for (const [name, x, y, a, floor, ceiling] of probes) {
    cam.set(x, y, a);
    frameDEF.pixels.fill(0);
    planesDEF.draw(frameDEF, worldDEF, cam);
    const cols = [0, W / 2, W - 1];
    const floorPx = cols.map((col) => pixelToRgb(frameDEF.pixels[159 * W + col]));
    const ceilPx = cols.map((col) => pixelToRgb(frameDEF.pixels[0 * W + col]));
    check(floorPx.every((v) => v === floor) && ceilPx.every((v) => v === ceiling),
      `K7 ${name}: пол в строке у ног (159) — ${tokenName(floor)}, потолок в строке 0 — ${tokenName(ceiling)} (три столбца, без затемнения)`,
      `пол ${floorPx.map(tokenName).join(' ')}; потолок ${ceilPx.map(tokenName).join(' ')}`);
  }

  // K7b (SUMWOLF-316): та же таблица С ЛИСТАМИ — ближние строки пола зон D/E несут
  // текселы листа по формуле точки мира (world-lock UV, §2.5.3), не сплошной токен.
  {
    const planesReal = new PlaneRenderer(W, H, FOCAL, VIEW_3D, STYLE, shading, table);
    const sheetProbes = [
      ['D «Пепелище»', 1.5, 2.5, 0, 'D'],
      ['E «База Искр»', 5.5, 2.5, 0, 'E'],
    ];
    for (const [name, x, y, a, letter] of sheetProbes) {
      const sheet = sheetOf(letter);
      cam.set(x, y, a);
      frameDEF.pixels.fill(0);
      planesReal.draw(frameDEF, worldDEF, cam);
      const dirX = Math.cos(a);
      const dirY = Math.sin(a);
      const planeX = -Math.sin(a) * TAN_HALF;
      const planeY = Math.cos(a) * TAN_HALF;
      let badPx = 0;
      for (const col of [0, W / 2, W - 1]) {
        const dist = EYE / (159.5 - 80); // строка у ног: без затемнения (ступень 15)
        const wx = x + dist * (dirX + planeX * cameraX(col));
        const wy = y + dist * (dirY + planeY * cameraX(col));
        const tex = ((Math.floor(wy * 64) & 63) * 64) + (Math.floor(wx * 64) & 63);
        if (frameDEF.pixels[159 * W + col] !== (shadeInt32(sheet.pixels[tex], shading.factor(dist)) >>> 0)) badPx++;
      }
      check(badPx === 0 && sheet !== null, `K7b ${name}: пол строки 159 с настоящей таблицей — тексел листа зоны в точке мира (floor-casting, не токен)`, `${badPx} px различий из 3`);
    }
  }

  // Настоящая карта R1 через точку сборки: индекс адаптера по клетке, пол в кадре у ног, дамп.
  const r1Map = createKrakowRaidMap().map;
  const RW = r1Map.width;
  const RH = r1Map.height;
  const simK = new Sim(20261126, createKrakowRaidMap(), 'assault');
  simK.update(DT);
  const baseK = simK.getSnapshot();
  const openAllK = (snap) => ({ ...snap, doors: snap.doors.map((d) => ({ ...d, openness: 1, state: 'open' })) });
  const atK = (x, y, angle) => openAllK({ ...baseK, players: [{ ...baseK.players[baseK.leadPlayerId], x, y, angle }], entities: [], events: [] });
  game.draw(atK(10.5, 8.5, -Math.PI / 2));
  const zAt = (x, y) => game.world.zoneAt(x, y);
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let freeK = 0;
  for (let y = 0; y < RH; y++) {
    for (let x = 0; x < RW; x++) {
      if (r1Map.cells[y * RW + x] !== 0) continue;
      freeK++;
      counts[zAt(x, y)]++;
    }
  }
  check(freeK === 960 && zAt(10, 8) === 4 && zAt(26, 5) === 5 && zAt(26, 15) === 6 && zAt(9, 34) === 0 && counts[4] === 472 && counts[5] === 276 && counts[6] === 202 && counts[1] + counts[2] + counts[3] === 0,
    'K8 карта R1 (SnapshotWorld.setMap): улица (10,8) → D = 4, складской ряд (26,5) → E = 5, ангар (26,15) → F = 6, ворота форта (9,34) — клетка двери → 0 (базовая пара); 960 свободных: D 472 / E 276 / F 202, остатка A/B/C на карте нет',
    `свободных ${freeK}; по индексам ${counts.join('/')}`);
  const planesK = new FrameBuffer(W, H);
  // Строки пола с дистанцией ≤ 1,6 клетки (строки 158–159: глаз 0,5 над базовым полом, горизонт 80):
  // конус обеих строк целиком лежит на плоских клетках (0, 48) зоны. С SUMWOLF-316 пол зоны
  // с листом — floor-casting: ожидание — тексел ЛИСТА зоны в точке мира (world-lock UV),
  // затемнённый фактором дистанции строки (строка 159 — без затемнения, 158 — ступень 14).
  const nearFloor = (x, y, angle, want) => {
    game.draw(atK(x, y, angle));
    planesK.pixels.fill(0);
    game.raycaster.planes.draw(planesK, game.world, game.camera);
    const sheet = game.raycaster.zoneStyles[want - 1]?.floorSheet ?? null;
    const dirX = game.camera.dirX;
    const dirY = game.camera.dirY;
    const planeX = game.camera.planeX;
    const planeY = game.camera.planeY;
    let badPx = 0;
    let n = 0;
    for (let row = 80; row < 160; row++) {
      const dist = EYE / (row + 0.5 - 80);
      if (dist > 1.6) continue;
      const factor = shading.factor(dist);
      for (let col = 0; col < W; col++) {
        n++;
        if (sheet === null) continue;
        const wx = game.camera.x + dist * (dirX + planeX * cameraX(col));
        const wy = game.camera.y + dist * (dirY + planeY * cameraX(col));
        const tex = ((Math.floor(wy * 64) & 63) * 64) + (Math.floor(wx * 64) & 63);
        if (planesK.pixels[row * W + col] !== (shadeInt32(sheet.pixels[tex], factor) >>> 0)) badPx++;
      }
    }
    return { badPx, n, sheet };
  };
  const shotsK = [
    ['D «Пепелище», главная улица посёлка', 10.5, 4.5, Math.PI / 2, 4, P.ASH2],
    ['E «База Искр», складской ряд', 24.5, 4.5, Math.PI / 2, 5, P.G2],
    ['F «Огненный разлом», ангар — кран-балка впереди', 26.5, 14.5, Math.PI / 2, 6, P.ASH1],
  ];
  const framesK = [];
  for (const [name, x, y, angle, want, token] of shotsK) {
    const { badPx, n, sheet } = nearFloor(x, y, angle, want);
    framesK.push(copy(shown(state)));
    check(zAt(Math.floor(x), Math.floor(y)) === want && sheet !== null && badPx === 0, `K9 ${name} (${x}, ${y}): строки пола ближе 1,6 клетки — тексел листа зоны (floor-casting) в точке мира, побайтно по формуле (${n} px; токен ${tokenName(token)} — запись зоны)`, `${badPx} px различий из ${n}`);
  }
  console.log(writeSheet('zones-Krakow-DEF', framesK.map((p) => rgbFrame(p, pixelToRgb)), 2), '— D «Пепелище» / E «База Искр» / F «Огненный разлом» (R1, карта с высотами)');
}

console.log('\nДампы: tmp/engine-66-116/zones-*.png');
finish();
