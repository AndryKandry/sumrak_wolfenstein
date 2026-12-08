// Смоук «живого мира» движка (SUMWOLF-116 → SUMWOLF-137): утверждения
// ADR-0001 «Живой мир и время кадра» — время кадра приходит снаружи (snap.tick),
// детерминизм тика, reduced-motion байт-в-байт, токены кадров пульсации,
// расписание разрядов узлов (паузы 180–419 тиков) и keep-out ближнего узла;
// разряд на карте с Секторами высоты — преграда-подступёнок (R9, SUMWOLF-339).
//   npm run test:living   (или node tests/render/living-world.mjs)
// Перенос из tmp/ratify-116/verify.mjs (ратификация SUMWOLF-116), хелперы —
// ./lib.mjs; обращения движка к среде (часы/рандом/DOM) дополнительно держит
// гвард lint:engine (eslint.config.js, блок src/render/engine).
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, W, H, loadBundle, check, finish } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const m = await loadBundle('living');
const {
  CanvasRenderer, createWallTextures, WALL_PELENA_SPARK, WALL_PELENA_SPARK2,
  VIEW_3D, createRaidMap, createSpriteTable, createSpriteTextures, P, Sim, HEIGHTS, engine,
} = m;

const STYLE = { floor: P.G2, ceiling: P.G1, darkNear: 1, darkFar: 18, darkLevels: 16, darkSideFactor: 0.72 };
const ZONES = [
  { zone: 'A', floor: P.G2, ceiling: P.G1 },
  { zone: 'B', floor: P.EARTH1, ceiling: P.G1 },
  { zone: 'C', floor: P.PELENA1, ceiling: P.G0 },
];
const msToTicks = (ms) => Math.round((ms * 60) / 1000);
const RULE = { dark: P.PELENA1, light: P.PELENA2, core: P.PELENA3, riseShare: 0.45, ebbShare: 0.7, coreShare: 0.1, stepTicks: msToTicks(750) };
const PULSE_IDS = [WALL_PELENA_SPARK, WALL_PELENA_SPARK2];
const NODE_STYLE = { steps: [P.PELENA3, P.PELENA3, P.PELENA2], branch: P.PELENA2, stepTicks: 3, gapTicks: [msToTicks(3000), msToTicks(7000)], reach: 1.6, reachPx: [6, 60] };

const wallTextures = createWallTextures();
const spriteTextures = createSpriteTextures();
const missing = engine.createTexture(64, 64, (x, y) => ((((x >> 4) + (y >> 4)) & 1) === 0 ? P.PELENA4 : P.G8));
const raid = createRaidMap();
const free = (x, y) => x >= 0 && y >= 0 && x < raid.map.width && y < raid.map.height && raid.map.cells[y * raid.map.width + x] === 0;
const cellAt = (x, y) => raid.map.cells[y * raid.map.width + x];

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const diffCount = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};
const sha = (arr) => {
  let h = 0x811c9dc5 | 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    for (let b = 0; b < 4; b++) {
      h = (h ^ ((v >>> (b * 8)) & 0xff)) | 0;
      h = Math.imul(h, 0x01000193) | 0;
    }
  }
  return h;
};

// Позиция: свободная клетка, в 2 клетках по прямой — пульсирующая стена (id 4/5), между — свободно.
let spot = null;
for (let y = 1; y < raid.map.height - 1 && spot === null; y++) {
  for (let x = 1; x < raid.map.width - 1 && spot === null; x++) {
    if (!free(x, y)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (free(x + dx, y + dy) && PULSE_IDS.includes(cellAt(x + 2 * dx, y + 2 * dy))) {
        spot = { x: x + 0.5, y: y + 0.5, angle: Math.atan2(dy, dx), wall: cellAt(x + 2 * dx, y + 2 * dy) };
        break;
      }
    }
  }
}
const makeWorld = () => {
  const world = new engine.SnapshotWorld(createSpriteTable(), ZONES);
  world.setMap(raid.map);
  world.setDoors(raid.doors);
  return world;
};
const world = makeWorld();
const cam = new engine.Camera();
cam.set(spot.x, spot.y, spot.angle);
const options = { width: W, height: H, viewport: VIEW_3D, style: STYLE, zoneStyles: ZONES, missingTexture: missing, textures: wallTextures, spriteTextures };
const makeRc = (pulse) => {
  const rc = new engine.Raycaster(options);
  if (pulse) rc.setWallPulse(engine.WallPulse.bake(wallTextures, PULSE_IDS, RULE));
  return rc;
};
const frame = new engine.FrameBuffer(W, H);
const frameB = new engine.FrameBuffer(W, H);
const plain = makeRc(false);
const pulsed = makeRc(true);
pulsed.render(frameB, world, cam, [], STYLE, 0);
plain.render(frame, world, cam);
check(diffCount(frame.pixels, frameB.pixels) > 100, 'R0 сцена видит пульсирующую стену (без этого остальные проверки пусты)', `${diffCount(frame.pixels, frameB.pixels)} px различаются`);

console.log('\n== R1. Время не задано — кадр байт-в-байт статичный ==');
{
  const f = new engine.FrameBuffer(W, H);
  plain.render(frame, world, cam, [], STYLE);
  pulsed.render(f, world, cam, [], STYLE); // пять аргументов
  check(same(frame.pixels, f.pixels), 'R1 render(…, style) без тика == рейкастер без пульсации');
  pulsed.render(f, world, cam, [], STYLE, engine.NO_FRAME_TICK);
  check(same(frame.pixels, f.pixels), 'R1 render(…, NO_FRAME_TICK) == статичный кадр');
  pulsed.render(f, world, cam);
  check(same(frame.pixels, f.pixels), 'R1 render(frame, world, camera) == статичный кадр');
  pulsed.render(f, world, cam, [], STYLE, -5);
  check(same(frame.pixels, f.pixels), 'R1 отрицательный тик = «время не задано»');
}

console.log('\n== R2. Время есть: кадр зависит от тика и одинаков у любого экземпляра ==');
{
  const f = new engine.FrameBuffer(W, H);
  const g = new engine.FrameBuffer(W, H);
  const other = makeRc(true);
  const seen = new Set();
  let sameAsOther = true;
  let maxDiff = 0;
  for (let t = 0; t < 2400; t += 7) {
    pulsed.render(f, world, cam, [], STYLE, t);
    other.render(g, world, cam, [], STYLE, t);
    if (!same(f.pixels, g.pixels)) sameAsOther = false;
    seen.add(sha(f.pixels));
    maxDiff = Math.max(maxDiff, diffCount(f.pixels, frame.pixels));
  }
  check(seen.size > 1, 'R2 кадр меняется с тиком', `${seen.size} различных кадров на ${Math.ceil(2400 / 7)} тиков`);
  check(sameAsOther, 'R2 два экземпляра с пульсацией: тот же тик — тот же кадр (чистая функция)');
  check(maxDiff > 100, 'R2 кадры с тиком отличаются от статичного', `макс. ${maxDiff} px`);
  // Обратный ход тика (новый Рейд) — ничего не копится.
  pulsed.render(f, world, cam, [], STYLE, 45);
  const a = new Uint32Array(f.pixels);
  pulsed.render(f, world, cam, [], STYLE, 9999);
  pulsed.render(f, world, cam, [], STYLE, 45);
  check(same(a, f.pixels), 'R2 после большего тика меньший даёт тот же кадр (состояния нет)');
}

console.log('\n== R3/R4. Reduced motion и порядок вызовов ==');
{
  const f = new engine.FrameBuffer(W, H);
  plain.render(frame, world, cam, [], STYLE, 0);
  pulsed.setReducedMotion(true);
  let allSame = true;
  for (let t = 0; t < 2400; t += 7) {
    pulsed.render(f, world, cam, [], STYLE, t);
    if (!same(frame.pixels, f.pixels)) allSame = false;
  }
  check(allSame, 'R3 reduced motion: кадр покоя при любом тике — байт-в-байт как без пульсации');
  const late = new engine.Raycaster(options);
  late.setReducedMotion(true);
  late.setWallPulse(engine.WallPulse.bake(wallTextures, PULSE_IDS, RULE)); // флаг записан раньше пульсации
  late.render(f, world, cam, [], STYLE, 45);
  check(same(frame.pixels, f.pixels), 'R4 setReducedMotion → setWallPulse: пульсация берёт уже записанный флаг');
  late.setReducedMotion(false);
  late.render(f, world, cam, [], STYLE, 45);
  pulsed.setReducedMotion(false);
  pulsed.render(new engine.FrameBuffer(W, H), world, cam, [], STYLE, 45);
  check(!same(frame.pixels, f.pixels), 'R4 снятие флага возвращает пульсацию');
}

// Движок не читает среду (ADR-0001/0002): в исходниках src/render/engine нет ни
// часов, ни случайности, ни DOM. Формальную сторону держит гвард lint:engine,
// здесь — тот же запрет как проверка данных смоука (комментарии не считаются).
{
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const BANNED = /\b(window|document|navigator|localStorage|matchMedia|performance|requestAnimationFrame|setTimeout|setInterval|Math\.random|Date\.now)\b/;
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) walk(p);
      else if (name.name.endsWith('.ts') && BANNED.test(strip(readFileSync(p, 'utf8')))) offenders.push(p.slice(ROOT.length + 1));
    }
  };
  walk(resolve(ROOT, 'src/render/engine'));
  check(offenders.length === 0, 'R4 в src/render/engine нет обращений к среде (часы/рандом/DOM) — см. lint:engine', offenders.join(' '));
}

console.log('\n== R5. setTextures снимает пульсацию ==');
{
  const f = new engine.FrameBuffer(W, H);
  const rc = makeRc(true);
  rc.setTextures(wallTextures);
  rc.render(f, world, cam, [], STYLE, 45);
  check(same(frame.pixels, f.pixels), 'R5 после setTextures стены статичны, пока пульсацию не передали снова');
  rc.setWallPulse(engine.WallPulse.bake(wallTextures, PULSE_IDS, RULE));
  rc.render(f, world, cam, [], STYLE, 45);
  check(!same(frame.pixels, f.pixels), 'R5 повторная передача возвращает пульсацию');
}

console.log('\n== R6. Кадры пульсации: токены — подмножество токенов базовой текстуры ==');
{
  let ok = true;
  let framesSeen = 0;
  for (const id of PULSE_IDS) {
    const base = new Set(wallTextures[id].pixels);
    const pulse = engine.WallPulse.bake(wallTextures, [id], RULE);
    const textures = new Set();
    for (let t = 0; t < 2400; t += 1) for (let c = 0; c < 40; c++) {
      const fr = pulse.frame(id, c, (c * 7) % 13, t);
      if (fr !== undefined) textures.add(fr);
    }
    framesSeen += textures.size;
    for (const fr of textures) for (const px of fr.pixels) if (!base.has(px)) ok = false;
    check(ok, `R6 текстура ${id}: все кадры (${textures.size}) — только токены базовой текстуры`);
  }
  check(framesSeen === 6, 'R6 у каждого материала три кадра (покой / рост / спад)', `${framesSeen}`);
}

console.log('\n== R7. Разряд узла: расписание — чистая функция, без времени и под reduced motion кадр не меняется ==');
{
  const table = createSpriteTable();
  const asset = table.get('item:anomaly-node');
  const nodeOpt = { key: 'item:anomaly-node', width: asset.width, height: asset.height, vMove: asset.vMove, texture: spriteTextures[asset.texture] };
  const mk = () => new engine.NodeDischarge({ width: W, height: H, viewport: VIEW_3D, focal: pulsed.focal, node: nodeOpt, style: NODE_STYLE });
  const nd = mk();
  const nd2 = mk();
  const startsOf = (id) => {
    const out = [];
    let prev = -1;
    for (let t = 0; t < 20000; t++) {
      const age = nd.ageAt(id, t);
      if (age >= 0 && prev < 0) out.push(t);
      if (age !== nd2.ageAt(id, t)) return null;
      prev = age;
    }
    return out;
  };
  let gapsOk = true;
  let lifeOk = true;
  let sameSchedule = true;
  let minGap = Infinity;
  let maxGap = 0;
  for (let id = 1; id <= 60; id++) {
    const starts = startsOf(id);
    if (starts === null) {
      sameSchedule = false;
      break;
    }
    for (let i = 1; i < starts.length; i++) {
      const gap = starts[i] - starts[i - 1];
      minGap = Math.min(minGap, gap);
      maxGap = Math.max(maxGap, gap);
      if (gap < 180 || gap > 420) gapsOk = false;
    }
    for (const s of starts) for (let k = 0; k < 9; k++) if (nd.ageAt(id, s + k) !== k) lifeOk = false;
  }
  check(gapsOk, 'R7 пауза между разрядами узла в [180, 420] тиков (3–7 с)', `${minGap}..${maxGap}`);
  check(lifeOk, 'R7 жизнь разряда — 9 тиков (3 ступени × 3)');
  check(sameSchedule, 'R7 два экземпляра: расписание одинаковое (хеш без состояния)');
  check(nd.ageAt(1.5, 10) === -1 && nd.ageAt(1, 1.5) === -1 && nd.ageAt(1, -1) === -1, 'R7 негодные id/тик — разряда нет');

  // Сцена: узел в 2 клетках перед камерой, прямая видимость.
  let scene = null;
  for (let y = 1; y < raid.map.height - 3 && scene === null; y++) {
    for (let x = 1; x < raid.map.width - 3 && scene === null; x++) {
      if (free(x, y) && free(x + 1, y) && free(x + 2, y)) scene = { x: x + 0.5, y: y + 0.5, nx: x + 2.5, ny: y + 0.5 };
    }
  }
  const camN = new engine.Camera();
  camN.set(scene.x, scene.y, 0);
  const base = new engine.FrameBuffer(W, H);
  const f = new engine.FrameBuffer(W, H);
  plain.render(base, world, camN, [], STYLE, 0);
  const ent = (id, nx, ny) => [{ id, x: nx, y: ny, spriteKey: 'item:anomaly-node' }];
  const draw = (e, t, inst = nd) => inst.draw(f, e, camN, plain.zBuffer, plain.shading, [], t);
  f.pixels.set(base.pixels);
  draw(ent(7, scene.nx, scene.ny), -1);
  check(same(f.pixels, base.pixels), 'R7 тик не задан (−1): кадр не меняется');
  nd.setReducedMotion(true);
  let found = null;
  for (let t = 0; t < 2000 && found === null; t++) if (nd.ageAt(7, t) >= 0) found = t;
  draw(ent(7, scene.nx, scene.ny), found);
  check(same(f.pixels, base.pixels), 'R7 reduced motion: разряда нет');
  nd.setReducedMotion(false);
  let perStep = [];
  for (let k = 0; k < 9; k++) {
    f.pixels.set(base.pixels);
    draw(ent(7, scene.nx, scene.ny), found + k);
    perStep.push(diffCount(f.pixels, base.pixels));
  }
  check(perStep.every((n) => n > 0), 'R7 разряд виден на всех трёх ступенях', perStep.join(' '));
  f.pixels.set(base.pixels);
  draw(ent(7, scene.nx, scene.ny), found + 9);
  check(same(f.pixels, base.pixels), 'R7 за пределом жизни кадр не меняется');
  f.pixels.set(base.pixels);
  draw(ent(7, scene.nx, scene.ny), found, nd2);
  const again = new Uint32Array(f.pixels);
  f.pixels.set(base.pixels);
  draw(ent(7, scene.nx, scene.ny), found);
  check(same(again, f.pixels), 'R7 тот же тик в другом экземпляре — тот же разряд');

  // Один разряд в поле зрения: два узла бьют в один тик — кадр равен ровно одному из одиночных.
  let pair = null;
  for (let t = 0; t < 3000 && pair === null; t++) {
    for (let a = 1; a <= 80 && pair === null; a++) {
      if (nd.ageAt(a, t) < 0) continue;
      for (let b = 1; b <= 80; b++) if (b !== a && nd.ageAt(b, t) >= 0) {
        pair = { t, a, b };
        break;
      }
    }
  }
  const farX = scene.nx + 1; // второй узел дальше по лучу
  const alone = (e) => {
    f.pixels.set(base.pixels);
    draw(e, pair.t);
    return new Uint32Array(f.pixels);
  };
  const fa = alone(ent(pair.a, scene.nx, scene.ny));
  const fb = alone(ent(pair.b, farX, scene.ny));
  const both = alone([...ent(pair.a, scene.nx, scene.ny), ...ent(pair.b, farX, scene.ny)]);
  check(same(both, fa) && !same(both, fb), `R7 два узла в один тик (${pair.t}): нарисован один — ближний`, `id ${pair.a}/${pair.b}`);
}

console.log('\n== R8. Сборщик: время кадра — snap.tick (CanvasRenderer.draw) ==');
{
  const makeCanvas = () => {
    const state = { image: null, puts: 0 };
    const ctx = {
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image) => {
        state.image = image;
        state.puts++;
      },
    };
    return { canvas: { width: 0, height: 0, getContext: () => ctx }, state };
  };
  const ca = makeCanvas();
  const cb = makeCanvas();
  const ra = new CanvasRenderer(ca.canvas);
  const rb = new CanvasRenderer(cb.canvas);
  const sim = new Sim(20261126, raid, 'assault');
  const s0 = sim.getSnapshot();
  // Позу задаём Ведущему — камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4);
  // в этом Рейде Отряд из одного, Ведущий — место 0. Поля player в снапшоте нет (SUMWOLF-163).
  const pose = { ...s0.players[s0.leadPlayerId], x: spot.x, y: spot.y, angle: spot.angle };
  const at = (t) => ({ ...s0, tick: t, players: [pose] });
  const shown = (c) => new Uint32Array(c.state.image.data.buffer, c.state.image.data.byteOffset, W * H);
  ra.draw(at(45));
  const a45 = new Uint32Array(shown(ca));
  ra.draw(at(46));
  const a46 = new Uint32Array(shown(ca));
  ra.draw(at(45));
  check(same(a45, shown(ca)), 'R8 тот же тик — тот же кадр сборщика');
  let differs = false;
  for (let t = 0; t < 2400 && !differs; t += 1) {
    ra.draw(at(t));
    if (!same(a45, shown(ca))) differs = true;
  }
  check(differs, 'R8 кадр сборщика меняется от snap.tick (сборщик передаёт тик движку)');
  rb.draw(at(45));
  check(same(a45, shown(cb)), 'R8 два сборщика: тот же снапшот — тот же кадр');
  rb.draw({ ...at(45), tick: -1 });
  // В сборщике tick = −1 недопустим для sim (тик ≥ 0), но контракт движка обязан держать и его.
  const f = new engine.FrameBuffer(W, H);
  plain.render(f, makeWorld(), cam, [], STYLE, -1);
  console.log(`  (кадр сборщика с tick = −1: ${diffCount(shown(cb), f.pixels)} px отличаются от статичного кадра движка — HUD и оружие в кадре сборщика добавляются)`);
}

console.log('\n== R9. Разряд узла на карте с Секторами высоты: преграда — подступёнок (SUMWOLF-339, хвост ревью 326/327) ==');
{
  // Отсечение разряда у NodeDischarge держится за столбцовый z-буфер стен
  // (node-discharge.ts: выбор узла «ядро за стеной» и plot «пиксель за стеной
  // не пишется»), а на карте с Секторами высоты столбец закрывают только
  // первая стена/дверь — грани высот (подступёнок, кромка, перемычка) столбец
  // НЕ закрывают. Спрайт узла рисует SpriteRenderer по ПЕР-ПИКСЕЛЬНОЙ глубине
  // (ADR-0008 п. 16) и за подступёнком скрыт; разряд, если он держится только
  // за столбец, пишется поверх преграды. Сцена: камера на базовом полу, глаз
  // ниже пола настил-подобного сектора (пол 16) — кадр целиком подступёнок,
  // стена за ним лучу не видна (столбцовый буфер пуст), узел стоит на поднятом
  // полу за кромкой. Плоский контроль видимости разряда — R7.
  const mapR9 = (() => {
    const w = 7;
    const h = 5;
    const cells = [];
    for (const row of ['#######', '#.....#', '#.....#', '#.....#', '#######']) for (const ch of row) cells.push(ch === '#' ? 1 : 0);
    const floorH = new Uint8Array(w * h);
    const ceilH = new Uint8Array(w * h).fill(16);
    for (let y = 1; y <= 3; y++) for (let x = 3; x <= 4; x++) floorH[y * w + x] = 16, ceilH[y * w + x] = 32;
    return { width: w, height: h, cells, zones: [], floorH, ceilH };
  })();
  const U9 = engine.HEIGHT_UNITS_PER_CELL;
  const DROP9 = 16; // настил-подобный перепад: глаз на базовом полу ниже его пола
  const world9 = new engine.SnapshotWorld(createSpriteTable(), ZONES);
  world9.setMap(mapR9);
  const rc9 = new engine.Raycaster({ width: W, height: H, viewport: VIEW_3D, style: STYLE, zoneStyles: ZONES, missingTexture: missing, textures: wallTextures, spriteTextures });
  const frame9 = new engine.FrameBuffer(W, H);
  const cam9 = new engine.Camera();
  // Точка сборки (canvas-renderer): глаз = пол КЛЕТКИ камеры + ВЫ-2, не пол сектора.
  cam9.set(1.5, 2.5, 0, world9.floorAt(1, 2) / U9 + HEIGHTS.eyeHeightUnits / U9);
  rc9.render(frame9, world9, cam9, [], rc9.style, -1);
  const base9 = new Uint32Array(frame9.pixels);
  const depth9 = new Float32Array(rc9.pixelDepth); // контрактная поверхность кадра: грань подступёнка на 1,5
  check(!Number.isFinite(rc9.zBuffer[160]), 'R9 сцена: столбец центра не закрыт ни стеной, ни дверью — единственный окклюдер сцены, подступёнок сектора, столбцовый буфер его не держит', String(rc9.zBuffer[160]));
  // Спрайт узла (низ на полу своей клетки — так адаптер ставит тело, H0 heights-smoke)
  // за подступёнком скрыт ЦЕЛИКОМ: пер-пиксельная глубина работает.
  const asset9 = createSpriteTable().get('item:anomaly-node');
  const nodeSprite9 = { x: 4.5, y: 2.5, texture: spriteTextures[asset9.texture], width: asset9.width, height: asset9.height, vMove: asset9.vMove, z: DROP9 / U9 };
  rc9.render(frame9, world9, cam9, [nodeSprite9], rc9.style, -1);
  check(diffCount(frame9.pixels, base9) === 0, 'R9 спрайт узла за подступёнком скрыт ни одним текселом (пер-пиксельная глубина, ADR-0008 п. 16)', `${diffCount(frame9.pixels, base9)} px`);
  // Разряд: кадр целиком — подступёнок, поэтому ЛЮБОЙ пиксель разряда — поверх
  // преграды. Сегодня разряд пишется (отсечение по столбцовому буферу, который
  // грань высоты не закрывает) — пин ТЕКУЩЕГО дефекта SUMWOLF-339; фиксом
  // (пер-пиксельная глубина, как у спрайтов) пин переворачивается в контракт:
  // разряд за преградой не пишется НИ ОДНОГО пикселя (check на === 0).
  const nodeOpt9 = { key: 'item:anomaly-node', width: asset9.width, height: asset9.height, vMove: asset9.vMove, texture: spriteTextures[asset9.texture] };
  const nd9 = new engine.NodeDischarge({ width: W, height: H, viewport: VIEW_3D, focal: rc9.focal, node: nodeOpt9, style: NODE_STYLE });
  let tick9 = -1;
  for (let t = 0; t < 20000 && tick9 < 0; t++) if (nd9.ageAt(7, t) >= 0) tick9 = t;
  nd9.draw(frame9, [{ id: 7, x: 4.5, y: 2.5, spriteKey: 'item:anomaly-node' }], cam9, rc9.zBuffer, rc9.shading, [], tick9);
  const bleed9 = diffCount(frame9.pixels, base9);
  // Каждая written-строка разряда — на грани подступёнка: базовая pixelDepth
  // под ней ровно 1,5 (плоскость x = 3 с камеры 1,5). Рост кровотечения пин
  // ловит так же, как и сам факт записи поверх преграды.
  let offRiser9 = 0;
  for (let i = 0; i < W * 160; i++) if (frame9.pixels[i] !== base9[i] && depth9[i] !== 1.5) offRiser9++;
  check(bleed9 === 85 && offRiser9 === 0, 'R9 ПИН ДЕФЕКТА SUMWOLF-339 (снимается фиксом): разряд узла за подступёнком ПИШЕТСЯ поверх преграды — ровно 85 px, каждый на базовой pixelDepth 1,5 (грань подступёнка); отсечение ядра и пикселей по столбцовому z-буферу, грань высоты столбец не закрывает; после фикса здесь 0 px', `${bleed9} px поверх подступёнка (тик разряда ${tick9}), мимо грани ${offRiser9}`);
}

finish();
