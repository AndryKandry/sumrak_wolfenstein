// SUMWOLF-78: снаряд «Шара» в кадре — настоящая цепочка Sim → CanvasRenderer.draw (с HUD).
//   npm run test:fx (tests/render/fx/ball.mjs) — проверки + дампы PNG в tmp/fx-smoke/ball
import { ROOT, loadBundle } from './lib.mjs';
import { W, H, makeCanvas, shown, copy, diffCount, diffBounds, colorsIn, crop, writeSheet, rgbFrame, check, finish } from './lib.mjs';

const m = await loadBundle('ball');
const { CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, createSpriteTable, createSpriteTextures, P, VIEW_3D, pixelToRgb, toPixel } = m;
const table = createSpriteTable();
const spriteTex = createSpriteTextures();
const BALL = table.get('projectile:ball');
/** Ведущий снапшота — оперативник кадра, players[leadPlayerId] (ADR-0007 п. 4); поля player в снапшоте нет (SUMWOLF-163). */
const leadOf = (sn) => sn.players[sn.leadPlayerId];

const { canvas, state } = makeCanvas();
const game = new CanvasRenderer(canvas);
game.setOverlay(createHudOverlay(frameText));
const world = game.world;

// ---------- 1. Настоящий Рейд: Оператор, Схема «Шар», выстрел ----------
const sim = new Sim(20261126, createRaidMap(), 'operator');
const step = (n) => { for (let i = 0; i < n; i++) sim.update(1000 / 60); return sim.getSnapshot(); };
sim.apply({ kind: 'scheme', schemeId: 'ball' });
let s = step(90);
const p0 = leadOf(s); // Ведущий — оперативник кадра (ADR-0007 п. 4)
console.log(`Рейд: схема ${p0.schemeId}, ствол ${p0.weaponId}, обойма ${p0.ammo}; оперативник (${p0.x}, ${p0.y}), угол ${p0.angle}`);
sim.apply({ kind: 'fire', down: true });
const flying = [];
let shotEvent = null;
for (let i = 0; i < 120; i++) {
  s = step(1);
  for (const e of s.events) if (e.kind === 'playerShot' && e.tick > 90) shotEvent = shotEvent ?? e;
  if (s.projectiles.length > 0) flying.push(s);
}
console.log(`выстрел: событие playerShot weaponId=${shotEvent?.weaponId} schemeId=${shotEvent?.schemeId}; тиков с снарядом в снапшоте: ${flying.length} (тики ${flying[0]?.tick}..${flying.at(-1)?.tick})`);
for (const f of flying.slice(0, 20)) console.log(`  тик ${f.tick}: снаряды ${f.projectiles.map((p) => `#${p.id} (${p.x.toFixed(3)}, ${p.y.toFixed(3)}) ${p.spriteKey}`).join('; ')}`);

console.log('\n== A. Снаряд доходит до кадра ==');
check(flying.length > 0, 'A0 в снапшоте настоящего Sim есть снаряды «Шара»', `${flying.length} тиков`);
const framesWithBall = [];
let differing = 0;
for (const f of flying) {
  game.draw(f);
  const withBall = copy(shown(state));
  game.draw({ ...f, projectiles: [] });
  const without = shown(state);
  const n = diffCount(withBall, without, VIEW_3D.y, VIEW_3D.y + VIEW_3D.height);
  if (n > 0) differing++;
  framesWithBall.push({ snap: f, withBall, without: copy(without), diff: n });
}
check(differing > 0, 'A1 кадр с летящим «Шаром» отличается от кадра без снарядов (приёмка SUMWOLF-78)', `${differing} из ${framesWithBall.length} кадров`);
check(differing === framesWithBall.length || differing > 0, 'A1 …кадры со снарядом, где «Шар» в поле зрения', `${differing} из ${framesWithBall.length}`);

// Адаптер: записи снарядов — после сущностей, вид из таблицы.
{
  const f = flying[0];
  const list = world.sprites(f.entities, f.projectiles);
  const tail = list.slice(f.entities.length);
  check(list.length === f.entities.length + f.projectiles.length, 'A2 адаптер sprites(entities, projectiles): длина = сущности + снаряды', `${list.length} = ${f.entities.length} + ${f.projectiles.length}`);
  const rec = tail[0];
  check(
    rec.x === f.projectiles[0].x && rec.y === f.projectiles[0].y && rec.texture === BALL.texture && rec.width === BALL.width && rec.height === BALL.height && rec.vMove === BALL.vMove,
    'A3 …запись снаряда: позиция из снапшота, вид — ключ projectile:ball из таблицы',
    `(${rec.x.toFixed(3)}, ${rec.y.toFixed(3)}) tex ${rec.texture}, ${rec.width}×${rec.height}, vMove ${rec.vMove}`,
  );
  // Тот же список и те же записи между кадрами; исчезший снаряд убирается из списка.
  const again = world.sprites(f.entities, f.projectiles);
  check(again === list && again[list.length - 1] === rec, 'A4 …список и записи переиспользуются между кадрами');
  const none = world.sprites(f.entities, []);
  check(none === list && none.length === f.entities.length, 'A5 …снаряд исчез из снапшота → из списка тоже (длина = сущности)', `${none.length}`);
  const undefinedShots = world.sprites(f.entities, undefined);
  check(undefinedShots.length === f.entities.length, 'A6 …projectiles не задан → только сущности (смоуки собирают снапшоты вручную)', `${undefinedShots.length}`);
  const unknown = world.sprites([], [{ id: 1, x: 3.5, y: 1.5, spriteKey: 'projectile:no-such' }, { id: 2, x: 3.5, y: 1.5, spriteKey: '' }]);
  check(unknown.length === 1 && unknown[0].texture === -1 && unknown[0].width === 1, 'A7 …незнакомый ключ снаряда — заглушка-ошибка (id -1, клетка), пустой ключ — не рисуется');
}

// ---------- 2. Сортировка по глубине: «Шар» против сущности на одной линии взгляда ----------
console.log('\n== B. Общая сортировка по глубине с сущностями ==');
const corridor = { width: 7, height: 3, cells: [...'#######', '#.....#', '#######'].map((c) => (c === '#' ? 1 : 0)), zones: [] };
/** Позу задаём Ведущему: камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4); поля player в снапшоте нет (SUMWOLF-163). */
const withLead = (snap, pose) => ({ ...snap, players: snap.players.map((mate, i) => (i === snap.leadPlayerId ? pose : mate)) });
const base = withLead({ ...flying[0], map: corridor, doors: [] }, { ...leadOf(flying[0]), x: 1.5, y: 1.5, angle: 0 });
const at = (x) => ({ id: 777, kind: 'item', x, y: 1.5, angle: 0, spriteKey: 'raider', anim: 'idle', animPhase: 0, dead: false });
const ball = (x) => ({ id: 5000, x, y: 1.5, spriteKey: 'projectile:ball' });
const drawCase = (entities, projectiles) => { game.draw({ ...base, entities, projectiles }); return copy(shown(state)); };
const empty = drawCase([], []);
const ballOnly = drawCase([], [ball(3.5)]); // глубина 2
const ballPx = new Set();
for (let i = 0; i < W * H; i++) if (ballOnly[i] !== empty[i]) ballPx.add(i);
check(ballPx.size > 0, 'B0 «Шар» с дистанции 2: эталон — пикселей шара', `${ballPx.size} px, границы ${JSON.stringify(diffBounds(ballOnly, empty))}`);
const farRaider = drawCase([at(4.5)], [ball(3.5)]); // рейдер глубже (3) — шар поверх
let covered = 0;
for (const i of ballPx) if (farRaider[i] !== ballOnly[i]) covered++;
check(covered === 0, 'B1 рейдер глубже «Шара»: пиксели «Шара» не закрыты (шар рисуется поверх)', `${covered} px закрыто`);
const nearRaider = drawCase([at(2.5)], []); // рейдер ближе (1)
const nearWithBall = drawCase([at(2.5)], [ball(3.5)]);
const raiderPx = new Set();
for (let i = 0; i < W * H; i++) if (nearRaider[i] !== empty[i]) raiderPx.add(i);
let hole = 0;
for (const i of raiderPx) if (nearWithBall[i] !== nearRaider[i]) hole++;
check(hole === 0, 'B2 рейдер ближе «Шара»: пиксели рейдера не пробиты шаром (шар за ним)', `${hole} px из ${raiderPx.size}`);
const both = drawCase([at(4.5)], [ball(3.5)]);
let raiderVisibleOutsideBall = 0;
for (let i = 0; i < W * H; i++) if (both[i] !== ballOnly[i] && !ballPx.has(i)) raiderVisibleOutsideBall++;
check(raiderVisibleOutsideBall > 0, 'B3 …рейдер за «Шаром» виден вокруг шара (обрезка — по пикселям шара, а не по всему спрайту)', `${raiderVisibleOutsideBall} px`);

// Светящееся ядро: вдали тело темнеет, ядро 2×2 — чистый plasma3 (§2.7). Рендер без HUD:
// ядро на дальней дистанции сходится к линии прицела и ложится под прицел.
{
  const bare = new CanvasRenderer(makeCanvas().canvas);
  const ascii = ['#'.repeat(32), `#${'.'.repeat(30)}#`, '#'.repeat(32)];
  const farBase = { ...base, map: { width: 32, height: 3, cells: ascii.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : 0))), zones: [] } }; // поза Ведущего — та же, что в base
  bare.draw({ ...farBase, entities: [], projectiles: [] });
  const e = copy(bare.frame.pixels);
  bare.draw({ ...farBase, entities: [], projectiles: [{ id: 1, x: 21.5, y: 1.5, spriteKey: 'projectile:ball' }] }); // 20 клеток: за dark-far
  const f = bare.frame.pixels;
  const b = diffBounds(f, e);
  const colors = b ? [...colorsIn(f, { x0: b.minX, x1: b.maxX + 1, y0: b.minY, y1: b.maxY + 1 }, pixelToRgb)] : [];
  check(b !== null && colors.length === 1 && colors[0] === P.PLASMA3, 'B4 «Шар» за dark-far (20 клеток): остаётся только ядро — чистый plasma3, без затемнения', `${b ? `${b.count} px` : 'не виден'} ${colors.map((c) => `0x${c.toString(16)}`).join(',')}`);
  bare.draw({ ...farBase, entities: [], projectiles: [{ id: 1, x: 9.5, y: 1.5, spriteKey: 'projectile:ball' }] }); // 8 клеток: тело уже затемнено
  const mid = bare.frame.pixels;
  const mb = diffBounds(mid, e);
  const mc = mb ? [...colorsIn(mid, { x0: mb.minX, x1: mb.maxX + 1, y0: mb.minY, y1: mb.maxY + 1 }, pixelToRgb)] : [];
  check(mc.includes(P.PLASMA3) && !mc.includes(P.PLASMA2), 'B5 «Шар» с 8 клеток: тело и кромка затемнены движком, ядро — своим токеном plasma3', mc.map((c) => `0x${c.toString(16)}`).join(','));
}

// ---------- 3. Дампы для арт-директора ----------
const visible = framesWithBall.filter((f) => f.diff > 0);
const pick = visible[Math.floor(visible.length / 2)] ?? visible[0];
const sheet = [];
sheet.push(rgbFrame(pick.without, pixelToRgb));
sheet.push(rgbFrame(pick.withBall, pixelToRgb));
const bounds = diffBounds(pick.withBall, pick.without);
const rect = bounds ? { x0: Math.max(0, bounds.minX - 20), x1: Math.min(W, bounds.maxX + 21), y0: Math.max(0, bounds.minY - 20), y1: Math.min(H, bounds.maxY + 21) } : { x0: 120, x1: 200, y0: 40, y1: 120 };
const withoutRgb = rgbFrame(pick.without, pixelToRgb);
const withRgb = rgbFrame(pick.withBall, pixelToRgb);
sheet.push(crop(withoutRgb, rect, 4));
sheet.push(crop(withRgb, rect, 4));
console.log('\nдамп «ball-in-flight»: тик', pick.snap.tick, 'снаряд', pick.snap.projectiles.map((p) => `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`).join(' '), 'различие', bounds, 'вырезка', rect);
console.log(writeSheet(ROOT, 'ball-in-flight', sheet, 2));

// Полёт по тикам: первые видимые кадры подряд, вырезка по объединению границ.
const seq = visible.slice(0, 5);
if (seq.length > 0) {
  const u = seq.reduce((acc, f) => { const b = diffBounds(f.withBall, f.without); return b ? { minX: Math.min(acc.minX, b.minX), maxX: Math.max(acc.maxX, b.maxX), minY: Math.min(acc.minY, b.minY), maxY: Math.max(acc.maxY, b.maxY) } : acc; }, { minX: W, maxX: -1, minY: H, maxY: -1 });
  const r = { x0: Math.max(0, u.minX - 12), x1: Math.min(W, u.maxX + 13), y0: Math.max(0, u.minY - 12), y1: Math.min(160, u.maxY + 13) };
  console.log(writeSheet(ROOT, 'ball-flight-ticks', seq.map((f) => crop(rgbFrame(f.withBall, pixelToRgb), r, 4)), 1));
  console.log('тики полёта:', seq.map((f) => `${f.snap.tick}@(${f.snap.projectiles[0].x.toFixed(2)},${f.snap.projectiles[0].y.toFixed(2)})`).join('  '));
}

// Полёт по дальнему коридору настоящей карты (синтетические позиции снаряда вдоль взгляда):
// расстояние 3, 6 и 10 клеток — затемнение тела и светящееся ядро. Со старта «Шар» взрывается
// в упор о торец коридора (4 тика), поэтому для вида «в полёте» берётся длинная свободная линия.
{
  const map = pick.snap.map;
  const doors = pick.snap.doors;
  const free = (x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height && map.cells[y * map.width + x] === 0 && !doors.some((d) => d.x === x && d.y === y && d.state !== 'open');
  let best = null;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (!free(x, y)) continue;
      for (const [dx, dy, angle] of [[1, 0, 0], [0, 1, Math.PI / 2]]) {
        let n = 0;
        while (n < 14 && free(x + dx * (n + 1), y + dy * (n + 1))) n++;
        if (best === null || n > best.n) best = { x, y, dx, dy, angle, n };
      }
    }
  }
  console.log(`дальний коридор карты: из (${best.x},${best.y}) по углу ${best.angle.toFixed(3)}, свободно ${best.n} клеток`);
  const pose = { ...leadOf(pick.snap), x: best.x + 0.5, y: best.y + 0.5, angle: best.angle };
  const frames = [3, 6, 10].map((d) => {
    game.draw(withLead({ ...pick.snap, projectiles: [{ id: 9000 + d, x: pose.x + best.dx * d, y: pose.y + best.dy * d, spriteKey: 'projectile:ball' }] }, pose));
    const rgb = rgbFrame(shown(state), pixelToRgb);
    const cx = W >> 1;
    const cy = 80;
    return { full: rgb, zoom: crop(rgb, { x0: cx - 24, x1: cx + 24, y0: cy - 24, y1: cy + 24 }, 4) };
  });
  console.log(writeSheet(ROOT, 'ball-corridor', frames.map((f) => f.full), 2));
  console.log(writeSheet(ROOT, 'ball-corridor-zoom', frames.map((f) => f.zoom), 2));
}
finish();
