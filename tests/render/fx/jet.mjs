// SUMWOLF-308: канал fx в кадре — сегменты Огненной струи Проповедника
// (Snapshot.fx → билборды общего списка глубины). Настоящая цепочка
// Sim → CanvasRenderer.draw (с HUD) + синтетика сортировки/высоты — приём
// tests/render/fx/ball.mjs (снаряд «Шара», SUMWOLF-78).
//   npm run test:fx (tests/render/fx/jet.mjs) — проверки + дампы PNG в tmp/fx-smoke/jet
//
// Эталонный принцип задачи 308: ПУСТОЙ канал — кадр прежний байт в байт
// (оракулы H1/H9 heights-smoke не пересчитываются: их снапшоты несут fx: []
// от настоящего Sim, и те же байты — уже часть гейта).
import { ROOT, loadBundle } from './lib.mjs';
import { W, H, makeCanvas, shown, copy, diffCount, diffBounds, crop, writeSheet, rgbFrame, check, finish } from './lib.mjs';
import { leadOf } from '../../lib/lead.mjs';

const m = await loadBundle('jet');
const { CanvasRenderer, frameText, createHudOverlay, createSimState, snapshotOf, stepSim, createSpriteTable, createSpriteTextures, P, VIEW_3D, pixelToRgb, NO_EVENT_AGE } = m;
const table = createSpriteTable();
const spriteTex = createSpriteTextures();
const JET = table.get('fx:preacher-jet');

const { canvas, state } = makeCanvas();
const game = new CanvasRenderer(canvas);
game.setOverlay(createHudOverlay(frameText));
const world = game.world;

// ---------- фикстура сцены Проповедника (зеркало SOLO preacher-smoke, без охраны) ----------
// Арена 30×14 с простенком x=10 (y=4..8) — карман для пробы LOS; босс на посту
// (20.5; 6.5). Огня нет: струе нужны LOS и дальность, Аура жара — не про кадр.
const AW = 30;
const AH = 14;
const arena = new Array(AW * AH).fill(0);
for (let x = 0; x < AW; x++) {
  arena[x] = 1;
  arena[(AH - 1) * AW + x] = 1;
}
for (let y = 0; y < AH; y++) {
  arena[y * AW] = 1;
  arena[y * AW + AW - 1] = 1;
}
for (let y = 4; y <= 8; y++) arena[y * AW + 10] = 1;
const raid = {
  map: { width: AW, height: AH, cells: arena, zones: [] },
  doors: [],
  spawns: [{ kind: 'preacher', x: 20.5, y: 6.5, angle: Math.PI }],
  playerSpawns: [{ x: 2.5, y: 12.5, angle: 0 }],
  evacPos: { x: 2.5, y: 1.5 },
  passTiers: {},
  secrets: [],
};
const SEED = 20261203;
const sim = createSimState(SEED, raid, '');
// Оперативник юго-западнее босса в 3√2 кл, на открытой линии — взгляд на босса:
// струя идёт на камеру, ближние сегменты закрывают кадр, дальние видны целиком.
sim.players[0].x = 17.5;
sim.players[0].y = 9.5;
sim.players[0].angle = Math.atan2(6.5 - 9.5, 20.5 - 17.5);

let shot = null;
for (let i = 0; i < 600 && shot === null; i++) {
  stepSim(sim, []);
  const snap = snapshotOf(sim);
  if (snap.fx.length > 0) shot = snap;
}
console.log(`струя: выстрел на метке ${shot?.tick}, сегментов ${shot?.fx.length}; игрок (${sim.players[0].x}, ${sim.players[0].y}), босс в (${shot?.entities.find((e) => e.kind === 'preacher')?.x.toFixed(1)}, ${shot?.entities.find((e) => e.kind === 'preacher')?.y.toFixed(1)})`);

/** Позу задаём Ведущему: камера читает players[leadPlayerId] (ADR-0007 п. 4). */
const withLead = (snap, pose) => ({ ...snap, players: snap.players.map((mate, i) => (i === snap.leadPlayerId ? pose : mate)) });

console.log('\n== A. Настоящая цепочка: сегменты на луче в кадре ==');
check(
  shot !== null && shot.fx.length > 0 && shot.fx.every((f) => f.spriteKey === 'fx:preacher-jet'),
  'A0 у настоящего Sim в канале fx есть сегменты, ключ fx:preacher-jet у всех',
  shot === null ? 'струя не пришла за 600 тиков' : `${shot.fx.length} сегментов на метке ${shot.tick}`,
);
check(
  shot !== null && shot.fx.every((f) => Math.abs(f.z - 0.5) < 1e-6),
  'A0 …высота линии луча на плоской карте 0,5 во всех сегментах (конвенция ProjectileSnapshot.z)',
);
{
  const pose = leadOf(shot);
  const view = withLead(shot, pose);
  game.draw(view);
  const withJet = copy(shown(state));
  game.draw({ ...view, fx: [] });
  const without = copy(shown(state));
  const n = diffCount(withJet, without, VIEW_3D.y, VIEW_3D.y + VIEW_3D.height);
  const hudDiff = diffCount(withJet, without, VIEW_3D.y + VIEW_3D.height, H);
  const b = diffBounds(withJet, without);
  check(n > 0, 'A1 кадр со струёй отличается от кадра с пустым каналом (настоящая цепочка Sim → draw)', `${n} px, границы ${JSON.stringify(b)}`);
  check(hudDiff === 0, 'A2 …различия только в 3D-виде: статусбар и HUD не задеты', `${hudDiff} px под видом`);
  // Луч — цепочка сегментов вдоль линии удара, не одна клякса: столбцы с
  // различиями тянутся через вид (сегменты на разной глубине — разный размах).
  let columns = 0;
  for (let x = VIEW_3D.x; x < VIEW_3D.x + VIEW_3D.width; x++) {
    for (let y = VIEW_3D.y; y < VIEW_3D.y + VIEW_3D.height; y++) {
      if (withJet[y * W + x] !== without[y * W + x]) {
        columns++;
        break;
      }
    }
  }
  check(columns >= 25, 'A3 …луч в кадре — цепочка сегментов: столбцы с пламенем тянутся через вид', `${columns} столбцов`);
  // Пустой канал = прежние кадры: снапшот БЕЗ поля fx (старый вид) и с fx: []
  // рисуются байт в байт — проводка канала через точку сборки не меняет кадр.
  const bare = { ...view };
  delete bare.fx; // смоук собирает снапшоты руками — контракт типа здесь не смотрит
  game.draw(bare);
  const bareFrame = shown(state);
  let bareDiff = 0;
  for (let i = 0; i < W * H; i++) if (without[i] !== bareFrame[i]) bareDiff++;
  check(bareDiff === 0, 'A4 снапшот без поля fx и с пустым каналом — кадр один и тот же (проводка: нет канала → сегментов нет)', `${bareDiff} px`);

  console.log('\n== B. Адаптер sprites(): записи fx в общем списке ==');
  const list = world.sprites(shot.entities, shot.projectiles, undefined, undefined, shot.players, shot.leadPlayerId, undefined, shot.fx);
  const base = shot.entities.length + shot.projectiles.length;
  check(list.length === base + shot.fx.length, 'B1 длина списка = сущности + снаряды + сегменты fx (один список глубины)', `${list.length} = ${base} + ${shot.fx.length}`);
  const rec = list[list.length - 1];
  const seg = shot.fx[shot.fx.length - 1];
  check(
    rec.x === seg.x && rec.y === seg.y && rec.texture === JET.texture && rec.width === 0.6 && rec.height === 0.8,
    'B2 …запись сегмента: позиция из снапшота, вид — ключ fx:preacher-jet из таблицы (0,6×0,8)',
    `(${rec.x.toFixed(3)}, ${rec.y.toFixed(3)}) tex ${rec.texture}, ${rec.width}×${rec.height}, vMove ${rec.vMove}`,
  );
  check(
    rec.seat === -1 && rec.flashAge === NO_EVENT_AGE && rec.fieldDecayAge === undefined,
    'B3 …запись сегмента: не оперативник (seat), без вспышек и распада (кадров состояний у fx нет)',
    `seat ${rec.seat}, flashAge ${rec.flashAge}`,
  );
  check(rec.z === 0, 'B4 …z = 0,5 (высота глаз, плоская карта) → низ на полу своей клетки (0) — кадр прежний', String(rec.z));
  const tilted = world.sprites([], [], undefined, undefined, undefined, undefined, undefined, [{ x: 3.5, y: 1.5, z: 0.9, angle: 0, spriteKey: 'fx:preacher-jet' }]);
  check(tilted.length === 1 && tilted[0].z === 0.9 - 0.5, 'B4 …z = 0,9 (точка) → низ = z − 0,5 = 0,4 (та же конвенция, что у снаряда, ADR-0008 п. 9)', String(tilted[0].z));
  const again = world.sprites(shot.entities, shot.projectiles, undefined, undefined, shot.players, shot.leadPlayerId, undefined, shot.fx);
  check(again === list && again[list.length - 1] === rec, 'B5 …список и записи переиспользуются между кадрами');
  const none = world.sprites(shot.entities, shot.projectiles, undefined, undefined, shot.players, shot.leadPlayerId, undefined, []);
  check(none === list && none.length === base, 'B6 …пустой канал → сегментов в списке нет (луч погас — кадр прежний)', `${none.length}`);
  const undefinedFx = world.sprites(shot.entities, shot.projectiles);
  check(undefinedFx.length === base, 'B7 …fx не задан → сегментов нет (смоуки собирают снапшоты вручную)', `${undefinedFx.length}`);
  const unknown = world.sprites([], [], undefined, undefined, undefined, undefined, undefined, [
    { x: 3.5, y: 1.5, z: 0.5, angle: 0, spriteKey: 'fx:no-such' },
    { x: 4.5, y: 1.5, z: 0.5, angle: 0, spriteKey: '' },
  ]);
  check(unknown.length === 1 && unknown[0].texture === -1 && unknown[0].width === 1, 'B8 …незнакомый ключ fx — заглушка-ошибка (id −1, клетка), пустой ключ — не рисуется');
}

// ---------- C. Сортировка по глубине и высота линии луча (синтетика, приём ball.mjs B) ----------
console.log('\n== C. Общая сортировка по глубине и z линии луча ==');
const corridor = { width: 7, height: 3, cells: [...'#######', '#.....#', '#######'].map((c) => (c === '#' ? 1 : 0)), zones: [] };
const base = withLead({ ...shot, map: corridor, doors: [] }, { ...leadOf(shot), x: 1.5, y: 1.5, angle: 0 });
const at = (x) => ({ id: 777, kind: 'item', x, y: 1.5, angle: 0, spriteKey: 'raider', anim: 'idle', animPhase: 0, dead: false });
/** Сегмент на оси взгляда: угол не влияет на билборд (спрайт всегда лицом к камере). */
const jet = (x, z = 0.5) => ({ x, y: 1.5, z, angle: 0, spriteKey: 'fx:preacher-jet' });
const drawCase = (entities, fx) => {
  game.draw({ ...base, entities, fx });
  return copy(shown(state));
};
const empty = drawCase([], []);
const jetOnly = drawCase([], [jet(3.5)]); // глубина 2
const jetPx = new Set();
for (let i = 0; i < W * H; i++) if (jetOnly[i] !== empty[i]) jetPx.add(i);
check(jetPx.size > 0, 'C0 сегмент с дистанции 2: эталон — пиксели пламени', `${jetPx.size} px, границы ${JSON.stringify(diffBounds(jetOnly, empty))}`);
const farRaider = drawCase([at(4.5)], [jet(3.5)]); // рейдер глубже (3) — пламя поверх
let covered = 0;
for (const i of jetPx) if (farRaider[i] !== jetOnly[i]) covered++;
check(covered === 0, 'C1 рейдер глубже сегмента: пиксели пламени не закрыты (fx рисуется поверх)', `${covered} px закрыто`);
const nearRaider = drawCase([at(2.5)], []);
const nearWithJet = drawCase([at(2.5)], [jet(3.5)]);
const raiderPx = new Set();
for (let i = 0; i < W * H; i++) if (nearRaider[i] !== empty[i]) raiderPx.add(i);
let hole = 0;
for (const i of raiderPx) if (nearWithJet[i] !== nearRaider[i]) hole++;
check(hole === 0, 'C2 рейдер ближе сегмента: пиксели рейдера не пробиты пламенем (fx за ним)', `${hole} px из ${raiderPx.size}`);
const both = drawCase([at(4.5)], [jet(3.5)]);
let raiderVisibleOutsideJet = 0;
for (let i = 0; i < W * H; i++) if (both[i] !== jetOnly[i] && !jetPx.has(i)) raiderVisibleOutsideJet++;
check(raiderVisibleOutsideJet > 0, 'C3 …рейдер за пламенем виден вокруг сегмента (обрезка — по пикселям, не по всему спрайту)', `${raiderVisibleOutsideJet} px`);

// Цепочка сегментов на луче: каждый на своём месте — столбцы пламени различны.
const chain = drawCase([], [jet(2.5), jet(3.5), jet(4.5), jet(5.5)]);
const chainCols = new Set();
for (let x = 0; x < W; x++) {
  for (let y = VIEW_3D.y; y < VIEW_3D.y + VIEW_3D.height; y++) {
    if (chain[y * W + x] !== empty[y * W + x]) {
      chainCols.add(x);
      break;
    }
  }
}
check(chainCols.size >= 40, 'C4 четыре сегмента на луче: пламя тянется по столбцам вида (луч, не клякса)', `${chainCols.size} столбцов`);

// Высота линии луча: сегмент с z = 1,5 висит НАД сегментом на полу (z = 0,5) —
// строки различий не пересекаются, столбцы воздуха внутри столбцов пола
// (холст сужается кверху, проекция по X та же — глубина одна).
const floorJet = drawCase([], [jet(3.5, 0.5)]);
const airJet = drawCase([], [jet(3.5, 1.5)]);
const bf = diffBounds(floorJet, empty);
const ab = diffBounds(airJet, empty);
check(
  bf !== null && ab !== null && ab.maxY < bf.minY && ab.minX >= bf.minX && ab.maxX <= bf.maxX,
  'C5 z линии луча: сегмент с z = 1,5 висит над сегментом с z = 0,5 — строки не пересекаются, столбцы в размахе пола',
  `пол строки ${bf.minY}..${bf.maxY} (столбцы ${bf.minX}..${bf.maxX}), воздух ${ab.minY}..${ab.maxY} (столбцы ${ab.minX}..${ab.maxX})`,
);
// Сегмент на полу (z = 0,5, плоская карта): низ пламени — у пола своей клетки
// (проекция пола на дистанции 2 ≈ строка 140, допуск на округление столбца).
check(Math.abs(bf.maxY - 140) <= 3, 'C6 …сегмент «стоит на полу»: низ пламени у проекции пола клетки (конвенция ассета onFloor)', `низ ${bf.maxY}, проекция пола ~140`);

// ---------- D. Дампы для арт-директора ----------
{
  const pose = leadOf(shot);
  const view = withLead(shot, pose);
  game.draw(view);
  const withJet = rgbFrame(copy(shown(state)), pixelToRgb);
  game.draw({ ...view, fx: [] });
  const without = rgbFrame(copy(shown(state)), pixelToRgb);
  const bounds = diffBounds(withJet.pixels, without.pixels);
  console.log(`дамп «jet-in-frame»: тик ${shot.tick}, сегментов ${shot.fx.length}, различие ${bounds ? `${bounds.count} px` : '—'}`);
  console.log(writeSheet(ROOT, 'jet-in-frame', [without, withJet], 2));
  const rect = bounds
    ? { x0: Math.max(0, bounds.minX - 20), x1: Math.min(W, bounds.maxX + 21), y0: Math.max(0, bounds.minY - 20), y1: Math.min(H, bounds.maxY + 21) }
    : { x0: 80, x1: 240, y0: 20, y1: 140 };
  console.log(writeSheet(ROOT, 'jet-zoom', [crop(without, rect, 4), crop(withJet, rect, 4)], 1));
  console.log(writeSheet(ROOT, 'jet-corridor', [rgbFrame(empty, pixelToRgb), rgbFrame(jetOnly, pixelToRgb), rgbFrame(floorJet, pixelToRgb), rgbFrame(airJet, pixelToRgb)], 2));
}
finish();
