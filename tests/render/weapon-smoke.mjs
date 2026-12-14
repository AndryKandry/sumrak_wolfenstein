// Смоук view-слоя оружия (SUMWOLF-66): выбор кадра, отдача, смена, взмах, покачивание,
// «Персей», дуло и вспышка, опустошающий выстрел (SUMWOLF-196), порядок кадра, аллокации;
// дампы — tmp/engine-66-116/weapon-*.png
//   npm run test:weapon   (или node tests/render/weapon-smoke.mjs)
// Перенос из tmp/engine-66-116/weapon-smoke.mjs (SUMWOLF-127), хелперы — ./lib.mjs.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  W, H, ROOT, loadBundle, makeCanvas, shown, copy, rgbFrame, crop, writeSheet, check, finish, gcsDuring,
} from './lib.mjs';

import { leadOf } from '../lib/lead.mjs';

const m = await loadBundle('bench');
const {
  CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, VIEW_3D, engine,
  createWeaponViews, MELEE_TIMING, RECOIL_STEP, RECOIL_TICKS,
} = m;
const { FrameBuffer, MuzzleFlash, NO_EVENT_AGE, WeaponViewRenderer, pixelToRgb, toPixel } = engine;

const TOKEN = new Map(Object.entries(P).map(([k, v]) => [v, k]));
const tokenName = (c) => TOKEN.get(c) ?? `0x${c.toString(16)}`;
const DT = 1000 / 60;
const raid = (classId) => new Sim(20261126, createRaidMap(), classId);
const step = (sim, n) => { for (let i = 0; i < n; i++) sim.update(DT); return sim.getSnapshot(); };
const newGame = () => {
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  return { game, state };
};
const blank = () => new FrameBuffer(W, H);
/** Кадр снапшота, нарисованный рендером g: рисует и возвращает копию пикселей. */
const pixelsOf = (g, snap) => {
  g.game.draw(snap);
  return copy(shown(g.state));
};
const bbox = (frame, x0 = 0, x1 = W, y0 = 0, y1 = H) => {
  let minX = W, maxX = -1, minY = H, maxY = -1, n = 0;
  const colors = new Map();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const v = frame.pixels[y * W + x];
    if (v === 0) continue;
    n++;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    const rgb = pixelToRgb(v);
    colors.set(rgb, (colors.get(rgb) ?? 0) + 1);
  }
  return { minX, maxX, minY, maxY, n, colors };
};

// Стиль сборщика — те же числа, что canvas-renderer.ts (из контракта src/assets и DESIGN.md).
const STYLE = Object.freeze({
  recoilTicks: RECOIL_TICKS, recoilStep: RECOIL_STEP, swing: MELEE_TIMING,
  bobMaxX: 2, bobMaxY: 3, ventWarmAt: 0.5, ventHotAt: 0.8,
});
const atlas = createWeaponViews();
const makeView = () => new WeaponViewRenderer({
  width: W, height: H, viewport: VIEW_3D, perseusId: 'perseus', atlas, style: STYLE,
});
/** Запись оперативника: только то, что читает оружие от первого лица. */
const player = (weaponId, extra = {}) => ({
  x: 11.5, y: 3.5, angle: 0, weaponId, weaponSwitchProgress: undefined, reloadProgress: undefined,
  resource: 0, resourceMax: 200, perseusJammed: undefined, schemeProgress: undefined, ...extra,
});
const drawOne = (view, p, tick, age = NO_EVENT_AGE) => {
  const f = blank();
  view.draw(f, p, tick, age);
  return f;
};

console.log('\n== S. Движок: выбор кадра по снапшоту и возрасту выстрела ==');
{
  const v = makeView();
  let t = 100;
  const f = drawOne(v, player('judge'), t++);
  check(v.frameName === 'idle' && v.weaponId === 'judge', 'S1 «Судья» в руках, выстрела нет → кадр idle');
  check(bbox(f, 0, W, 160, H).n === 0, 'S1 …статусбар (строки 160–199) не тронут');
  const idleBox = bbox(f);
  // Отдача: 0..2 — fire, 3..4 — fire со сдвигом −round(kick/2) (у «Судьи» kick 1,3 → −1,−2), 5 — idle.
  const fire0 = bbox(drawOne(v, player('judge'), t++, 0));
  const fire1 = bbox(drawOne(v, player('judge'), t++, 1));
  const fire2 = bbox(drawOne(v, player('judge'), t++, 2));
  const fire3 = bbox(drawOne(v, player('judge'), t++, 3));
  const fire4 = bbox(drawOne(v, player('judge'), t++, 4));
  const idle5 = bbox(drawOne(v, player('judge'), t++, 5));
  check(fire0.n === fire1.n && fire1.n === fire2.n && fire0.minX === fire2.minX && fire0.minY === fire2.minY, 'S2 отдача: возрасты 0–2 — один кадр fire без сдвига');
  check(fire3.minX === fire0.minX - 1 && fire3.minY === fire0.minY - 2 && fire4.minX === fire3.minX && fire4.minY === fire3.minY, 'S2 …возрасты 3–4 — он же со сдвигом −round(kick/2) = (−1, −2)', `${fire0.minX},${fire0.minY} → ${fire3.minX},${fire3.minY}`);
  check(idle5.minX === idleBox.minX && idle5.minY === idleBox.minY && idle5.n === idleBox.n, 'S2 …с возраста 5 — покой (idle)');
  check(v.frameName === 'idle', 'S2 …с возраста 5 — кадр idle');
  // Чужой возраст (NO_EVENT_AGE) — покой.
  drawOne(v, player('judge'), t++, NO_EVENT_AGE);
  check(v.frameName === 'idle', 'S2 NO_EVENT_AGE — кадр idle');

  // Смена ствола: < 0,5 — lower прежнего, ≥ 0,5 — lower нового; поля нет — поднят.
  drawOne(v, player('judge'), t++);
  drawOne(v, player('shkval', { weaponSwitchProgress: 0.2 }), t++);
  const lowerOld = v.frameName === 'lower' && v.weaponId === 'judge';
  drawOne(v, player('shkval', { weaponSwitchProgress: 0.49 }), t++);
  check(lowerOld && v.frameName === 'lower' && v.weaponId === 'judge', 'S3 смена, ход 0,2–0,49 → lower ПРЕЖНЕГО ствола («Судья»)');
  drawOne(v, player('shkval', { weaponSwitchProgress: 0.5 }), t++);
  check(v.frameName === 'lower' && v.weaponId === 'shkval', 'S3 …ход 0,5 → lower нового («Шквал»)');
  drawOne(v, player('shkval'), t++);
  check(v.frameName === 'idle' && v.weaponId === 'shkval', 'S3 …поля нет — новый ствол поднят (idle)');
  // Повторная смена до готовности: в кадре была «Шквал» (lower) — её и опускает первая половина.
  drawOne(v, player('persival', { weaponSwitchProgress: 0.3 }), t++);
  check(v.weaponId === 'shkval' && v.frameName === 'lower', 'S3 повторная смена до готовности: первая половина опускает тот, что был в кадре («Шквал»)');
  // Первая половина чужого выстрела не анимируется.
  drawOne(v, player('persival'), t++);
  drawOne(v, player('persival'), t++, 1);
  check(v.frameName === 'fire', 'S3 «Персиваль» выстрелил → fire');
  drawOne(v, player('judge', { weaponSwitchProgress: 0.1 }), t++);
  check(v.frameName === 'lower' && v.weaponId === 'persival', 'S3 …смена сразу после выстрела: lower, не отдача');

  // Клинок: 0–5 swing2, 6–15 swing3, 16 idle.
  const names = [];
  for (let age = 0; age <= 16; age++) names.push((drawOne(v, player('knife'), t++, age), v.frameName));
  check(names.slice(0, 6).every((n) => n === 'swing2') && names.slice(6, 16).every((n) => n === 'swing3') && names[16] === 'idle', 'S4 кинжал: возраст 0–5 — swing2, 6–15 — swing3, 16 — idle', names.join(' '));
  // Reduced motion: swing2 весь срок.
  v.setReducedMotion(true);
  const rm = [];
  for (let age = 0; age <= 16; age++) rm.push((drawOne(v, player('knife'), t++, age), v.frameName));
  check(rm.slice(0, 16).every((n) => n === 'swing2') && rm[16] === 'idle', 'S4 reduced motion: swing2 весь срок (0–15), 16 — idle', rm.join(' '));
  v.setReducedMotion(false);
  // Меч — то же.
  drawOne(v, player('phase-sword'), t++, 7);
  check(v.frameName === 'swing3', 'S4 фазовый меч: возраст 7 — swing3');
  // У опущенного оружия атаки нет.
  drawOne(v, player('judge'), t++);
  drawOne(v, player('judge', { weaponSwitchProgress: 0.9 }), t++, 0);
  check(v.frameName === 'lower', 'S4 …опущенное оружие не атакует: lower сильнее отдачи');

  // Покачивание: фаза от пройденного пути.
  const walk = makeView();
  const seenY = new Set(), seenX = new Set(), frames = new Set();
  let tick = 0;
  let xs = [];
  const poses = [];
  for (let i = 0; i <= 480; i++) {
    const x = 11.5 - i * 0.05; // 3 клетки/с
    const f = drawOne(walk, player('judge', { x }), tick++);
    seenY.add(walk.bobY); seenX.add(walk.bobX); frames.add(walk.frameName);
    if (i % 5 === 0) xs.push(walk.bobY);
    if (i === 3 || i === 21) poses.push(copy(f.pixels));
  }
  const maxOk = [...seenY].every((y) => y >= 0 && y <= 3) && [...seenX].every((x) => x >= -2 && x <= 2);
  check(maxOk && Math.max(...seenY) === 3 && (Math.min(...seenX) === -2) && Math.max(...seenX) === 2, 'S5 покачивание: вертикаль ≤ 3 px, горизонталь ≤ 2 px (пределы §4.9.5 достигаются)', `y ${[...seenY].sort()} x ${[...seenX].sort()}`);
  check(frames.has('idle') && frames.has('idle2'), 'S5 …в движении кадры idle и idle2', [...frames].join(' '));
  // Стоит (та же позиция, тики идут) — сдвиг нулевой в тот же кадр.
  const lastX = 11.5 - 480 * 0.05;
  let stopped = null;
  let stoppedFrame = null;
  for (let i = 0; i < 60; i++) {
    const f = drawOne(walk, player('judge', { x: lastX }), tick++);
    if (walk.bobY !== 0 || walk.bobX !== 0) stopped = `${walk.bobX},${walk.bobY}`;
    if (walk.frameName !== 'idle') stopped = walk.frameName;
    stoppedFrame = copy(f.pixels);
  }
  check(stopped === null, 'S5 …остановился — оружие на месте (сдвиг 0, кадр idle) в тот же кадр', stopped ?? '');
  // Тот же тик — заморожено (пауза, повторный кадр).
  const before = [walk.bobX, walk.bobY];
  drawOne(walk, player('judge', { x: lastX }), tick);
  check(walk.bobX === before[0] && walk.bobY === before[1], 'S5 …тот же тик снапшота (пауза, повторный кадр) — покачивание заморожено');
  // Первый кадр с новой позицией — ещё не шаг; одиночный скачок позиции не качает оружие.
  const j = makeView();
  const trace = [];
  for (let i = 0; i < 6; i++) {
    const x = i < 2 ? 5.5 : 9.5; // стоит, стоит → скачок на 4 клетки → стоит
    drawOne(j, player('judge', { x }), 300 + i);
    trace.push(`${i}:${j.bobX},${j.bobY}`);
  }
  check(trace.every((t) => t.endsWith(':0,0')), 'S5 …одиночный скачок позиции (смена сцены) покачивания не даёт', trace.join(' '));
  const w = makeView();
  const start = [];
  for (let i = 0; i < 16; i++) {
    drawOne(w, player('judge', { x: 5.5 - i * 0.05 }), 400 + i);
    start.push(`${w.bobX},${w.bobY}${w.frameName === 'idle2' ? '*' : ''}`);
  }
  check(start.slice(0, 4).every((t) => t === '0,0') && start.slice(4).some((t) => t !== '0,0'), 'S5 …с места: первые кадры пути — без сдвига, затем покачивание (звёздочка — кадр idle2)', start.join(' '));

  // Незаданный и незнакомый ствол.
  const empty = drawOne(makeView(), player(''), 1);
  check(bbox(empty).n === 0, 'S6 weaponId \'\' (не задано) — кадр чистый: рисовать нечего');
  const unknown = drawOne(makeView(), player('no-such-weapon'), 1);
  const ub = bbox(unknown);
  check(ub.n > 0 && [...ub.colors.keys()].every((c) => c === P.PELENA4 || c === P.G8), 'S6 незнакомый weaponId — заглушка-ошибка (шахматка pelena4/g8) в правом нижнем углу вида', `${ub.minX}..${ub.maxX} × ${ub.minY}..${ub.maxY}, ${[...ub.colors.keys()].map(tokenName).join('/')}`);

  // Дуло и точка вспышки.
  const dv = makeView();
  const df = drawOne(dv, player('judge'), 1);
  check(dv.flashAnchor('judge') === true && dv.flashX === 224 + 40 + 0.5 && dv.flashY === 88 + 32 + 1, 'S7 дуло «Судьи»: точка вспышки = якорь + дуло (264.5, 121)', `${dv.flashX},${dv.flashY}`);
  drawOne(dv, player('judge', { weaponSwitchProgress: 0.9 }), 2);
  const lowered = dv.flashAnchor('judge');
  check(lowered === true && dv.flashX === 264.5 && dv.flashY === 121, 'S7 …оружие опущено (кадр без дула) → дуло кадра покоя стрелявшего ствола', `${dv.flashX},${dv.flashY}`);
  check(dv.flashAnchor('no-such-weapon') === false, 'S7 …у заглушки-ошибки дула нет → false (запасная точка)');
  check(dv.flashAnchor('') === false, 'S7 …пустой id → false');
  drawOne(dv, player('knife'), 3);
  check(dv.flashAnchor('knife') === false, 'S7 …у клинка дула нет → false (взмах не вспыхивает)');

  // Кадр — только токены «П-32» (правило 1): все кадры всех оружий, слои «Персея» и заглушка.
  const PALETTE = new Set(Object.values(P));
  const atlas = createWeaponViews();
  const foreign = [];
  const idleFrames = [];
  for (const id of [...atlas.ids, 'no-such-weapon']) {
    for (const age of [NO_EVENT_AGE, 0, 7]) {
      const wv = makeView();
      const f = drawOne(wv, player(id, { resource: 170 }), 1, age);
      const box = bbox(f);
      for (const c of box.colors.keys()) if (!PALETTE.has(c)) foreign.push(`${id}:${tokenName(c)}`);
      if (age === NO_EVENT_AGE && id !== 'no-such-weapon') idleFrames.push(copy(f.pixels));
    }
  }
  check(foreign.length === 0, 'S8 все кадры, слои «Персея» и заглушка-ошибка — только токены «П-32»', foreign.slice(0, 8).join(' ') || 'чужих цветов нет');
  console.log(writeSheet('weapon-all-idle', idleFrames.map((p) => crop(rgbFrame(p, pixelToRgb), { x0: 128, x1: 320, y0: 40, y1: 160 }, 2)), 3), '— все 9 оружий, покой (кадр ×2, 3 в ряд)');
}

console.log('\n== P. «Персей»: опущен, окно катушки, вентиляция (§4.9.4) ==');
{
  const v = makeView();
  let t = 50;
  const ready = drawOne(v, player('perseus'), t++);
  const coil = (f) => {
    const b = bbox(f, 192 + 60, 192 + 120, 64, 160);
    return { p1: b.colors.get(P.PLASMA1) ?? 0, p2: b.colors.get(P.PLASMA2) ?? 0, p3: b.colors.get(P.PLASMA3) ?? 0, amber: b.colors.get(P.AMBER) ?? 0, pelena3: b.colors.get(P.PELENA3) ?? 0 };
  };
  const readyC = coil(ready);
  check(v.frameName === 'idle' && readyC.p2 >= 36, 'P1 «Персей» поднят и готов → idle, окно катушки в готовности (ядро plasma2)', JSON.stringify(readyC));
  const shot = drawOne(v, player('perseus'), t++, 0);
  const shotC = coil(shot);
  check(shotC.p3 === 36 && shotC.p2 > 0, 'P1 …выстрел (возраст отдачи) → окно катушки в выстреле: ядро plasma3', JSON.stringify(shotC));
  const reload = drawOne(v, player('perseus', { reloadProgress: 0.5 }), t++);
  const reloadC = coil(reload);
  check(reloadC.p2 === 0 && reloadC.p3 === 0 && reloadC.p1 > 0, 'P1 …перезарядка → покой (окно plasma1, слоя нет)', JSON.stringify(reloadC));
  drawOne(v, player('perseus', { perseusJammed: true }), t++);
  const jammed = v.frameName === 'lower' && v.weaponId === 'perseus';
  drawOne(v, player('perseus', { schemeProgress: 0.5 }), t++);
  check(jammed && v.frameName === 'lower', 'P2 Отказ и пересборка Схемы → «Персей» опущен (lower)');
  // Флаг Отказа относится к «Персею», не к стволу в руках.
  drawOne(v, player('judge', { perseusJammed: true, schemeId: 'stream' }), t++);
  check(v.frameName === 'idle', 'P2 …Отказ «Персея» при другом стволе в руках его не опускает');
  // Вентиляция: < 50 % — g2 (слоя нет), 50–80 % — amber, ≥ 80 % — pelena3.
  const vents = (ratio) => coil(drawOne(v, player('perseus', { resource: Math.round(200 * ratio) }), t++));
  const cold = vents(0.1), warm = vents(0.6), hot = vents(0.9);
  check(cold.amber === 0 && cold.pelena3 === 0, 'P3 вентиляция < 50 % — холодная (слоя нет)', JSON.stringify(cold));
  check(warm.amber > 0 && warm.pelena3 === 0, 'P3 …50–80 % — греется (amber)', JSON.stringify(warm));
  check(hot.pelena3 > 0 && hot.amber === 0, 'P3 …≥ 80 % — риск Отказа (pelena3)', JSON.stringify(hot));
  // Reduced motion: ядро plasma3 не вспыхивает — остаётся готовность.
  v.setReducedMotion(true);
  const rmC = coil(drawOne(v, player('perseus'), t++, 0));
  check(rmC.p3 === 0 && rmC.p2 >= 36, 'P4 reduced motion: выстрел не зажигает ядро plasma3 — окно в готовности', JSON.stringify(rmC));
  v.setReducedMotion(false);
  const againC = coil(drawOne(v, player('perseus'), t++, 0));
  check(againC.p3 === 36, 'P4 …настройка снята — ядро plasma3 снова зажигается');

  // SUMWOLF-196: опустошивший обойму выстрел начинает перезарядку ТЕМ ЖЕ тиком
  // (О-19b) — reloadProgress в кадре возраста 0 уже есть. Ядро окна живёт всю
  // отдачу, как вспышка у дула; покой — после неё. Ядро plasma3 — те же 36 px.
  const reloading = (age) => coil(drawOne(v, player('perseus', { reloadProgress: 1 / 72 }), t++, age));
  const fireDuring = [0, 1, 2, 3, 4].map((age) => reloading(age).p3);
  check(fireDuring.every((p3) => p3 === 36) && reloading(0).p2 > 0, 'P5 опустошающий выстрел: в окне отдачи (возрасты 0–4) окно катушки в выстреле — ядро plasma3, несмотря на начатую перезарядку', fireDuring.join('/'));
  const restAfter = reloading(RECOIL_TICKS);
  check(restAfter.p3 === 0 && restAfter.p2 === 0 && restAfter.p1 > 0, 'P5 …с возраста recoilTicks (отдача кончилась, перезарядка идёт) — покой (plasma1, слоя нет)', JSON.stringify(restAfter));
  // Reduced motion: ядра нет — окно сразу показывает перезарядку (покой), не готовность.
  v.setReducedMotion(true);
  const rmReload = reloading(0);
  check(rmReload.p3 === 0 && rmReload.p2 === 0 && rmReload.p1 > 0, 'P5 …reduced motion при перезарядке — покой (не готовность): вспышки нет, перезарядка видна', JSON.stringify(rmReload));
  v.setReducedMotion(false);
  // Опущенное оружие не атакует: Отказ на опустошающем выстреле — lower. Окна в
  // этом кадре нет вовсе (SUMWOLF-203): наклон lower отворачивает башню катушки,
  // грань с окном не видна — у кадра lower слои окна null. Проверка по факту
  // геометрии, не по зоне idle-кадра: в зоне 252..312 × 64..160 lower пуст
  // всегда, и прежняя проверка «окно в покое» сходилась в пустое 0 == 0.
  const perseus = atlas.weapon('perseus');
  const lowerHasWindow = perseus.layer(perseus.frame('lower'), 'coil', 'fire') !== null;
  check(!lowerHasWindow && perseus.layer(perseus.frame('idle'), 'coil', 'fire') !== null, 'P5 …окно катушки по геометрии атласа: в кадре lower окна нет (слои null), в idle слои состояния есть');
  const jammedC = bbox(drawOne(v, player('perseus', { reloadProgress: 0.1, perseusJammed: true }), t++, 0)).colors;
  check(v.frameName === 'lower' && (jammedC.get(P.PLASMA2) ?? 0) === 0 && (jammedC.get(P.PLASMA3) ?? 0) === 0, 'P5 …Отказ на опустошающем выстреле — «Персей» опущен (lower), окно не видно: ни готовности (plasma2), ни выстрела (plasma3) нигде в кадре; plasma1 нижней кромки — трубки в покое', `${v.frameName} p1=${jammedC.get(P.PLASMA1) ?? 0} p2=${jammedC.get(P.PLASMA2) ?? 0} p3=${jammedC.get(P.PLASMA3) ?? 0}`);
  // Обычный ствол: слоя катушки нет — начатая перезарядка отдачу и дуло не трогают.
  // Дуло кадра fire «Судьи» — (41, 33) против (40, 32) у idle (A1): точка (265.5, 122).
  drawOne(v, player('judge', { reloadProgress: 0.5 }), t++, 0);
  const judgeFire = v.frameName === 'fire' && v.flashAnchor('judge') && v.flashX === 265.5 && v.flashY === 122;
  drawOne(v, player('judge', { reloadProgress: 0.5 }), t++, RECOIL_TICKS);
  check(judgeFire && v.frameName === 'idle', 'P5 «Судья» (обычный ствол): при начатой перезарядке возраст 0 — кадр fire и дуло кадра fire для вспышки (265.5, 122), с возраста recoilTicks — idle', `${judgeFire} → ${v.frameName}`);
}

console.log('\n== M. Вспышка выстрела: у дула, запасная точка, границы (§2.8) ==');
{
  const POWDER = { tokens: [P.G8, P.AMBER_HI, P.AMBER], width: 56, height: 24 };
  const flash = new MuzzleFlash({ width: W, height: H, viewport: VIEW_3D, styles: [POWDER] });
  const count = (age, x, y) => {
    const f = blank();
    flash.draw(f, 0, age, x, y);
    return bbox(f);
  };
  const legacy = [0, 1, 2].map((a) => count(a));
  check(legacy.map((b) => b.n).join('/') === '709/288/52', 'M1 запасная точка (низ по центру вида): 709 → 288 → 52 px — числа канона §2.8', legacy.map((b) => b.n).join('/'));
  const l0 = legacy[0];
  check(l0.minY === 136 && l0.maxY === 159 && l0.maxX - l0.minX + 1 <= 56, 'M1 …засветка не выше 24 px (строки 136–159) и не шире 56 px', `${l0.minX}..${l0.maxX} × ${l0.minY}..${l0.maxY} (звезда 53×24)`);
  const at = [0, 1, 2].map((a) => count(a, 264.5, 121));
  check(at[0].n - legacy[0].n <= 2 && at[1].n - legacy[1].n <= 2 && at[2].n === legacy[2].n, 'M2 у дула «Судьи» (264.5, 121): та же звезда и размеры (709 → 288 → 52 px на стыке пикселей; на центре тексела дизер даёт 711 → 287 → 52 — разница в 2 px)', `${at.map((b) => b.n).join('/')} против ${legacy.map((b) => b.n).join('/')}`);
  const a0 = at[0];
  check(a0.minX === l0.minX + 104 && a0.maxX === l0.maxX + 104 && a0.minY === l0.minY - 39 && a0.maxY === l0.maxY - 39, 'M2 …та же звезда, сдвинутая к дулу (+104, −39): низ засветки — строка дула', `${a0.minX}..${a0.maxX} × ${a0.minY}..${a0.maxY}`);
  // Обрезка видом: дуло у правого края — вспышка не выходит за вид и не пишет в статусбар.
  const edgeFrame = blank();
  flash.draw(edgeFrame, 0, 0, 318.5, 158);
  const edge = bbox(edgeFrame);
  check(edge.maxX <= 319 && edge.maxY <= 158 && bbox(edgeFrame, 0, W, 160, H).n === 0, 'M3 дуло у края вида: засветка обрезана видом, статусбар не тронут', `${edge.minX}..${edge.maxX} × ${edge.minY}..${edge.maxY}, ${edge.n} px`);
  let threw = null;
  try { flash.draw(blank(), 0, 0, 100.3, 120); } catch (e) { threw = e.message; }
  check(threw !== null && threw.includes('точка дула'), 'M4 негодная точка дула — исключение, не молчаливая подмена', threw ?? '');
  // «Персей» на запасной точке — числа канона §2.8 (1140 → 463 → 87).
  const plasma = new MuzzleFlash({ width: W, height: H, viewport: VIEW_3D, styles: [{ tokens: [P.PLASMA3, P.PLASMA2, P.PLASMA1], width: 72, height: 30 }] });
  const pc = [0, 1, 2].map((a) => { const f = blank(); plasma.draw(f, 0, a); return bbox(f); });
  check(pc.map((b) => b.n).join('/') === '1140/463/87', 'M6 «Персей» на запасной точке: 1140 → 463 → 87 px — числа канона §2.8', pc.map((b) => b.n).join('/'));
  const pm = [0, 1, 2].map((a) => { const f = blank(); plasma.draw(f, 0, a, 214.5, 99); return bbox(f); });
  check(pm[0].n > pm[1].n && pm[1].n > pm[2].n && pm[0].maxY === 98 && pm[0].maxX - pm[0].minX + 1 <= 72, 'M6 …у дула «Персея» (214.5, 99): та же звезда 72×30, низ — строка дула; числа иные — дизер привязан к вспышке', `${pm.map((b) => b.n).join('/')} px, ${pm[0].minX}..${pm[0].maxX} × ${pm[0].minY}..${pm[0].maxY}`);
  // Reduced motion: возрасты 0–2 — один кадр (возраст 1), без ядра g8.
  flash.setReducedMotion(true);
  const rm = [0, 1, 2].map((a) => count(a, 264.5, 121));
  const same = rm.every((b) => b.n === rm[1].n && b.minX === rm[1].minX && b.maxX === rm[1].maxX);
  check(same && rm[0].colors.has(P.AMBER_HI) && !rm[0].colors.has(P.G8), 'M5 reduced motion: один кадр весь срок, без ядра g8', rm.map((b) => `${b.n}:${[...b.colors.keys()].map(tokenName).join('+')}`).join(' | '));
}

console.log('\n== A. Точка сборки: настоящая цепочка Sim → CanvasRenderer.draw ==');
{
  // Порох: отдача на каждый playerShot, вспышка у дула.
  const g = newGame();
  const sim = raid('assault');
  sim.apply({ kind: 'select', slot: 2 });
  let s = step(sim, 30);
  g.game.draw(s);
  const view = g.game.weaponView;
  check(view.frameName === 'idle' && view.weaponId === 'judge', 'A0 «Судья» в руках после смены — idle');
  sim.apply({ kind: 'fire', down: true });
  s = step(sim, 1);
  const shotTick = s.tick;
  const frames = [];
  const names = [];
  for (let age = 0; age <= 5; age++) {
    const snap = { ...s, tick: shotTick + age };
    g.game.draw(snap);
    names.push(view.frameName);
    frames.push(copy(shown(g.state)));
  }
  check(names.join(' ') === 'fire fire fire fire fire idle', 'A1 отдача по событию playerShot: fire в возрасте 0–4, idle с 5', names.join(' '));
  // Вспышка — разница с кадром без вспышки; её границы — у дула, не по центру низа.
  const flash = g.game.muzzleFlash;
  g.game.muzzleFlash = { draw() {} };
  g.game.draw({ ...s, tick: shotTick });
  const noFlash = copy(shown(g.state));
  g.game.muzzleFlash = flash;
  let minX = W, maxX = -1, minY = H, maxY = -1, n = 0;
  for (let y = 0; y < 160; y++) for (let x = 0; x < W; x++) if (frames[0][y * W + x] !== noFlash[y * W + x]) { n++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  check(n === 711 && minY === 98 && maxY === 121 && minX >= 236 && maxX <= 291, 'A1 вспышка выстрела у дула «Судьи» (кадр fire: дуло 41,33): 711 px, строки 98–121 (низ — строка дула)', `${n} px ${minX}..${maxX} × ${minY}..${maxY}`);
  console.log(writeSheet('weapon-judge-recoil', frames.map((p) => rgbFrame(p, pixelToRgb)), 2), '— «Судья»: отдача, возрасты 0–5');
  console.log(writeSheet('weapon-judge-recoil-zoom', frames.map((p) => crop(rgbFrame(p, pixelToRgb), { x0: 208, x1: 320, y0: 80, y1: 160 }, 4)), 1), '— то же, ×4');

  // Смена ствола: 18 тиков — половина прежний, половина новый.
  const g2 = newGame();
  const sim2 = raid('assault');
  let sn2 = step(sim2, 5);
  g2.game.draw(sn2);
  const before = leadOf(sn2).weaponId;
  sim2.apply({ kind: 'switch' });
  const seq = [];
  const switchFrames = [];
  for (let i = 0; i < 24; i++) {
    sn2 = step(sim2, 1);
    g2.game.draw(sn2);
    const wv = g2.game.weaponView;
    const p = leadOf(sn2).weaponSwitchProgress;
    seq.push(`${p === undefined ? ' -  ' : p.toFixed(2)}:${wv.weaponId}/${wv.frameName}`);
    if (p !== undefined) switchFrames.push({ p, id: wv.weaponId, pixels: copy(shown(g2.state)) });
  }
  const after = leadOf(sn2).weaponId;
  const first = switchFrames.filter((f) => f.p < 0.5);
  const second = switchFrames.filter((f) => f.p >= 0.5);
  check(
    before !== after && first.length > 0 && second.length > 0 && first.every((f) => f.id === before) && second.every((f) => f.id === after) && seq[switchFrames.length].endsWith('/idle'),
    `A2 смена (${switchFrames.length} тиков) ${before} → ${after}: ход < 0,5 — lower прежнего (${first.length} тиков), ≥ 0,5 — lower нового (${second.length}), затем idle`,
    seq.join(' '),
  );
  console.log(writeSheet('weapon-switch', [0, Math.floor(first.length / 2), first.length - 1, first.length, first.length + 1, switchFrames.length - 2, switchFrames.length - 1].map((i) => crop(rgbFrame(switchFrames[i].pixels, pixelToRgb), { x0: 192, x1: 320, y0: 72, y1: 160 }, 3)), 1), '— смена ствола: прежний опускается | новый поднимается');

  // Клинок: взмах по событию playerShot (melee эмитит его же).
  const g3 = newGame();
  const sim3 = raid('assault');
  sim3.apply({ kind: 'select', slot: 1 });
  step(sim3, 30);
  sim3.apply({ kind: 'fire', down: true });
  const knifeNames = [];
  const knifeFrames = [];
  for (let i = 0; i < 18; i++) {
    const sn = step(sim3, 1);
    g3.game.draw(sn);
    knifeNames.push(g3.game.weaponView.frameName);
    if (i < 17) knifeFrames.push(copy(shown(g3.state)));
  }
  const k0 = knifeNames.indexOf('swing2');
  check(k0 >= 0 && knifeNames.slice(k0, k0 + 6).every((x) => x === 'swing2') && knifeNames.slice(k0 + 6, k0 + 16).every((x) => x === 'swing3') && knifeNames[k0 + 16] === 'idle', 'A3 кинжал: swing2 0–5, swing3 6–15, idle (триггер — playerShot melee)', knifeNames.join(' '));
  console.log(writeSheet('weapon-knife-swing', [0, 1, 3, 5, 6, 9, 12, 15].map((i) => rgbFrame(knifeFrames[k0 + i], pixelToRgb)), 2), '— кинжал: возрасты 0/1/3/5/6/9/12/15');
  console.log(writeSheet('weapon-knife-swing-zoom', [0, 2, 4, 5, 6, 8, 11, 15].map((i) => crop(rgbFrame(knifeFrames[k0 + i], pixelToRgb), { x0: 120, x1: 320, y0: 40, y1: 160 }, 3)), 1), '— кинжал ×3: возрасты 0/2/4/5 | 6/8/11/15');
  check(g3.game.weaponView.flashAnchor('knife') === false, 'A3 клинок: дула нет — вспышки нет');

  // «Персей» Оператора: готовность, выстрел, Отказ, пересборка.
  const g4 = newGame();
  const sim4 = raid('operator');
  sim4.apply({ kind: 'select', slot: 6 });
  step(sim4, 30);
  const perseusFrames = [];
  const perseusView = g4.game.weaponView;
  const frameOf = (snap) => { const p = pixelsOf(g4, snap); perseusFrames.push(p); return p; };
  frameOf(step(sim4, 1));
  check(perseusView.frameName === 'idle', 'A4 «Персей» поднят — idle (окно катушки в готовности)');
  sim4.apply({ kind: 'fire', down: true });
  const shot4 = step(sim4, 1);
  frameOf(shot4);
  check(perseusView.frameName === 'fire' && perseusView.flashAnchor('perseus') && perseusView.flashX === 192 + 22 + 0.5, 'A4 …выстрел — отдача (fire), дуло для вспышки — (214.5, 99)', `${perseusView.frameName} ${perseusView.flashX},${perseusView.flashY}`);
  step(sim4, 10);
  sim4.apply({ kind: 'scheme' });
  let sn = step(sim4, 1);
  frameOf(sn);
  const rebuilding = perseusView.frameName === 'lower' && leadOf(sn).schemeProgress !== undefined;
  sn = step(sim4, 62);
  frameOf(sn);
  const rebuilt = perseusView.frameName === 'idle';
  check(rebuilding && rebuilt, 'A4 «Персей»: пересборка Схемы (60 тиков) — lower, затем idle', `${rebuilding}/${rebuilt}`);
  // Отказ: Перегрев до максимума удержанием курка — «Персей» опущен, пока Отказ не снят.
  sim4.apply({ kind: 'trigger', held: true });
  let jammedFrame = null;
  for (let i = 0; i < 1200 && jammedFrame === null; i++) {
    sn = step(sim4, 1);
    g4.game.draw(sn);
    if (leadOf(sn).perseusJammed === true) jammedFrame = perseusView.frameName;
  }
  sim4.apply({ kind: 'trigger', held: false });
  check(jammedFrame === 'lower', 'A4 …Отказ по Перегреву — «Персей» опущен (lower), пока Отказ держится', `${jammedFrame}`);

  // Покачивание — только в движении; без аллокаций.
  // Снапшоты пути (ходьба вперёд, стрельба очередями) записываются заранее: сами по себе
  // снапшоты sim аллоцируют (новые объекты на тик) — измеряется только рендер.
  const g5 = newGame();
  const sim5 = raid('assault');
  step(sim5, 10);
  sim5.apply({ kind: 'move', dir: 1 });
  const path = [];
  const bobs = new Set();
  for (let i = 0; i < 240; i++) {
    if (i % 24 === 0) sim5.apply({ kind: 'fire', down: true });
    const sn = step(sim5, 1);
    g5.game.draw(sn);
    bobs.add(`${g5.game.weaponView.bobX},${g5.game.weaponView.bobY}`);
    path.push(sn);
  }
  let k = 0;
  // Сам этап оружия на пути (ходьба, стрельба, отдача, покачивание): 0 GC.
  // Замер — в СВЕЖЕМ дочернем процессе на том же собранном бандле
  // (tmp/engine-66-116/out-bench, собран выше loadBundle('bench')), сценарий —
  // tests/render/gc-a5.mjs (методика gc-a13.mjs, SUMWOLF-220): в процессе
  // смоука (вить-сборка, сотни кадров и PNG-дампы до замера) счёт GC меряет
  // и адаптивный размер young generation V8 — счёт «плавает» независимо от
  // кода (SUMWOLF-203 поймал 80/81 именно на этом чеке), в свежем процессе
  // мера детерминирована.
  let a5 = null;
  try {
    a5 = execFileSync(
      process.execPath,
      ['--max-semi-space-size=1', resolve(ROOT, 'tests/render/gc-a5.mjs')],
      { cwd: ROOT, encoding: 'utf8', timeout: 120000 },
    );
  } catch (e) {
    a5 = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  const gcsView = Number(/A5_GC=(-?\d+)/.exec(a5)?.[1] ?? Number.NaN);
  check(!Number.isNaN(gcsView) && gcsView === 0, 'A5 этап оружия на пути (240 снапшотов: ходьба, стрельба): 0 GC за 100000 вызовов (минимум из 3 окон) — изолированный процесс', a5.trim().split('\n').join('; '));
  sim5.apply({ kind: 'move', dir: 0 });
  let stillBad = null;
  for (let i = 0; i < 30; i++) {
    const sn = step(sim5, 1);
    g5.game.draw(sn);
    if (g5.game.weaponView.bobX !== 0 || g5.game.weaponView.bobY !== 0 || g5.game.weaponView.frameName !== 'idle') stillBad = `${g5.game.weaponView.bobX},${g5.game.weaponView.bobY} ${g5.game.weaponView.frameName}`;
  }
  check(stillBad === null && bobs.size >= 8, 'A5 …остановился — покачивания нет; в движении сдвиги менялись', `${bobs.size} разных сдвигов; после остановки ${stillBad ?? 'сдвиг 0, idle'}`);
  // Целый кадр — справочно: в движке есть фоновый мусор ~125 Б/кадр вне этого этапа (есть и на baseline).
  // Замер стоит ПОСЛЕ пина «остановился»: он крутит СТАРЫЕ кадры пути — вид
  // остаётся на позиции последнего из них, и следующий свежий кадр читает этот
  // прыжок как ШАГ (travel растёт, покачивание не ноль). Число окон замера
  // сдвигает, на каком индексе пути он остановился, — пин «остановился» стал бы
  // зависеть от арифметики замера (SUMWOLF-379: третье окно поймало это на
  // k % 240 = 80). Справочный счёт от порядка пинов не зависит.
  k = 0;
  const whole = () => {
    g5.game.draw(path[k++ % path.length]);
  };
  const gcs = await gcsDuring(whole, 20000);
  console.log(`  (справочно: целый CanvasRenderer.draw на том же пути — ${gcs} GC за 20 000 кадров, минимум из 3 окон: фоновый мусор вне этапа оружия, есть и на baseline)`);
  // Дамп: покачивание — 6 кадров пути подряд (idle/idle2, сдвиги).
  console.log(writeSheet('weapon-bob', path.slice(40, 52).map((sn) => crop(rgbFrame(pixelsOf(g5, sn), pixelToRgb), { x0: 200, x1: 320, y0: 84, y1: 160 }, 2)), 1), '— покачивание при ходьбе: 12 кадров пути');
  console.log(writeSheet('weapon-perseus', perseusFrames.map((p) => rgbFrame(p, pixelToRgb)), 2), '— «Персей»: готовность / выстрел / пересборка');

  // Порядок кадра: оружие под каймой «Урона» и Деградацией, HUD поверх оружия.
  const g6 = newGame();
  const sim6 = raid('assault');
  step(sim6, 5);
  sim6.apply({ kind: 'fire', down: true });
  const base = step(sim6, 1);
  const withHit = {
    ...base,
    events: [...base.events, { kind: 'playerHit', tick: base.tick, seq: 900, playerId: 0, damage: 5, hpLost: 5, fromX: 11.5, fromY: 30 }],
  };
  g6.game.draw(base);
  const calm = copy(shown(g6.state));
  g6.game.draw(withHit);
  const hit = copy(shown(g6.state));
  // Зона оружия: правый нижний угол вида (холст «Судьи»/«Шквала» 224..320 × 88..160); кайма — кольцо 12..27 px от краёв.
  let rimOnWeapon = 0;
  for (let y = 88; y < 160; y++) for (let x = 224; x < 320; x++) if (calm[y * W + x] !== hit[y * W + x]) rimOnWeapon++;
  check(rimOnWeapon > 0, 'A6 кайма «Урона» ложится и на оружие от первого лица (оружие — не блок HUD)', `${rimOnWeapon} px в зоне оружия`);
  const degraded = { ...base, timerRemainMs: Math.round(base.timerTotalMs * 0.05), events: [] };
  g6.game.draw({ ...base, events: [] });
  const calm2 = copy(shown(g6.state));
  g6.game.draw(degraded);
  const deg = copy(shown(g6.state));
  let pelenaOnWeapon = 0;
  for (let y = 88; y < 160; y++) for (let x = 224; x < 320; x++) if (calm2[y * W + x] !== deg[y * W + x]) pelenaOnWeapon++;
  check(pelenaOnWeapon > 0, 'A6 Деградация ложится на оружие от первого лица', `${pelenaOnWeapon} px в зоне оружия`);

  // SUMWOLF-196: настоящая цепочка — опустошивший обойму выстрел «Персея». О-19b:
  // перезарядка начинается тем же тиком, reloadProgress в снапшоте возраста 0 уже
  // есть. Окно катушки и вспышка у дула живут всю отдачу; покой — после неё.
  // Схема → обойма (stats.ts): «Болт» 3, «Шар» 2, «Поток» 20.
  const coilOf = (pixels) => {
    const c = new Map();
    for (let y = 64; y < 160; y++) for (let x = 192 + 60; x < 192 + 120; x++) {
      const v = pixels[y * W + x];
      if (v === 0) continue;
      const rgb = pixelToRgb(v);
      c.set(rgb, (c.get(rgb) ?? 0) + 1);
    }
    return { p1: c.get(P.PLASMA1) ?? 0, p2: c.get(P.PLASMA2) ?? 0, p3: c.get(P.PLASMA3) ?? 0 };
  };
  const emptyFrames = [];
  for (const [schemeId, magazine] of [['bolt', 3], ['ball', 2], ['stream', 20]]) {
    const g7 = newGame();
    const sim7 = raid('operator');
    sim7.apply({ kind: 'select', slot: 6 });
    let sn7 = step(sim7, 30);
    // Пересборка до нужной Схемы — по кругу, в порядке словаря (stream → arc → bolt → ball).
    for (let guard = 0; leadOf(sn7).schemeId !== schemeId && guard < 6; guard++) {
      sim7.apply({ kind: 'scheme' });
      sn7 = step(sim7, 70);
    }
    const view7 = g7.game.weaponView;
    const flash7 = g7.game.muzzleFlash;
    // Вспышка у дула — разница с кадром без неё (как в A1).
    const flashPx = (snap) => {
      g7.game.muzzleFlash = { draw() {} };
      g7.game.draw(snap);
      const noFlash = copy(shown(g7.state));
      g7.game.muzzleFlash = flash7;
      g7.game.draw(snap);
      const withFlash = shown(g7.state);
      let n = 0;
      for (let k = 0; k < W * H; k++) if (withFlash[k] !== noFlash[k]) n++;
      return n;
    };
    let shots = 0;
    let emptyTick = -1;
    let firstFlash = -1;
    const trace = [];
    for (let i = 0; i < 1400 && (emptyTick < 0 || sn7.tick < emptyTick + RECOIL_TICKS); i++) {
      sim7.apply({ kind: 'fire', down: true });
      sn7 = step(sim7, 1);
      const shotEv = sn7.events.filter((e) => e.kind === 'playerShot').sort((a, b) => b.tick - a.tick)[0];
      const age = shotEv === undefined ? -1 : sn7.tick - shotEv.tick;
      if (age === 0) {
        shots++;
        if (leadOf(sn7).ammo === 0 && emptyTick < 0) emptyTick = sn7.tick;
      }
      if (age < 0 || age > RECOIL_TICKS) continue;
      if (emptyTick < 0) {
        if (age === 0) firstFlash = flashPx(sn7);
        continue;
      }
      g7.game.draw(sn7);
      const rec = { age, frame: view7.frameName, rp: leadOf(sn7).reloadProgress, c: coilOf(shown(g7.state)) };
      if (schemeId === 'bolt') emptyFrames.push(copy(shown(g7.state)));
      rec.flash = flashPx(sn7);
      trace.push(rec);
    }
    const during = trace.filter((r) => r.age < RECOIL_TICKS);
    const after = trace[trace.length - 1];
    const fmt = trace.map((r) => `${r.age}:${r.frame}${r.rp === undefined ? '' : ' рз'}${r.c.p3 ? '!' : '-'}${r.flash}`).join(' ');
    check(
      shots === magazine && emptyTick >= 0 && during.length === RECOIL_TICKS && during.every((r) => r.rp !== undefined),
      `A7 «Персей»/${schemeId}: обойма ${magazine} — опустошающий выстрел #${shots} (тик ${emptyTick}); перезарядка начата тем же тиком (reloadProgress есть уже в кадре возраста 0)`,
      fmt,
    );
    check(
      during.every((r) => r.frame === 'fire' && r.c.p3 === 36 && r.c.p2 > 0) && during[0].flash === firstFlash && firstFlash > 0,
      `A7 …в окне отдачи (возрасты 0–${RECOIL_TICKS - 1}) — кадр fire, ядро plasma3 (36 px), вспышка у дула как у первого выстрела (${firstFlash} px)`,
      trace.map((r) => `${r.age}:${r.c.p1}/${r.c.p2}/${r.c.p3}`).join(' '),
    );
    check(
      after !== undefined && after.age === RECOIL_TICKS && after.frame === 'idle' && after.c.p3 === 0 && after.c.p2 === 0 && after.c.p1 > 0 && after.rp !== undefined,
      `A7 …с возраста recoilTicks — idle, окно в покое (перезарядка ещё идёт)`,
      after === undefined ? 'нет кадра' : `${after.frame} рз ${after.rp.toFixed(3)} ${after.c.p1}/${after.c.p2}/${after.c.p3} flash ${after.flash}`,
    );
  }
  console.log(writeSheet('weapon-perseus-empty-bolt', emptyFrames.map((p) => crop(rgbFrame(p, pixelToRgb), { x0: 176, x1: 320, y0: 56, y1: 160 }, 2)), 3), '— «Болт», опустошающий выстрел: возрасты 0–5 (окно катушки plasma3 → покой)');

  // «Судья» — обычный ствол: О-19b действует и тут (перезарядка тем же тиком), но
  // слоя катушки у пороха нет — кадр fire и вспышка у дула (числа канона A1) целы.
  const g8 = newGame();
  const sim8 = raid('assault');
  sim8.apply({ kind: 'select', slot: 2 });
  step(sim8, 30);
  let shots8 = 0;
  let emptyTick8 = -1;
  const trace8 = [];
  for (let i = 0; i < 400; i++) {
    sim8.apply({ kind: 'fire', down: true });
    const sn = step(sim8, 1);
    const shotEv = sn.events.filter((e) => e.kind === 'playerShot').sort((a, b) => b.tick - a.tick)[0];
    const age = shotEv === undefined ? -1 : sn.tick - shotEv.tick;
    if (age === 0) {
      shots8++;
      if (leadOf(sn).ammo === 0 && emptyTick8 < 0) emptyTick8 = sn.tick;
    }
    if (emptyTick8 >= 0 && age >= 0 && age <= RECOIL_TICKS) {
      const flash8 = g8.game.muzzleFlash;
      g8.game.muzzleFlash = { draw() {} };
      g8.game.draw(sn);
      const noFlash = copy(shown(g8.state));
      g8.game.muzzleFlash = flash8;
      g8.game.draw(sn);
      const withFlash = shown(g8.state);
      let n = 0;
      for (let k = 0; k < W * H; k++) if (withFlash[k] !== noFlash[k]) n++;
      trace8.push({ age, frame: g8.game.weaponView.frameName, rp: leadOf(sn).reloadProgress, flash: n });
    }
    if (emptyTick8 >= 0 && sn.tick >= emptyTick8 + RECOIL_TICKS) break;
  }
  const during8 = trace8.filter((r) => r.age < RECOIL_TICKS);
  const after8 = trace8[trace8.length - 1];
  check(
    shots8 === 5 && during8.length === RECOIL_TICKS && during8.every((r) => r.frame === 'fire' && r.rp !== undefined) && during8[0].flash === 711,
    'A7 «Судья»: обойма 5 — опустошающий выстрел тоже под О-19b (reloadProgress с возраста 0), но кадр fire и вспышка у дула (711 px, числа A1) целы',
    trace8.map((r) => `${r.age}:${r.frame}${r.rp === undefined ? '' : ' рз'}${r.flash}`).join(' '),
  );
  check(
    after8 !== undefined && after8.age === RECOIL_TICKS && after8.frame === 'idle' && after8.flash === 0,
    'A7 «Судья» …с возраста recoilTicks — idle, вспышки нет',
    after8 === undefined ? 'нет кадра' : `${after8.frame} ${after8.flash}`,
  );
}

console.log('\nДампы: tmp/engine-66-116/weapon-*.png');
finish();
