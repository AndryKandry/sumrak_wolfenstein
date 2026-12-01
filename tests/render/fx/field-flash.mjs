// SUMWOLF-81: Силовое поле принимает удар — вспышка misp2 → g8 / misp1 → g6
// (1–2 кадра, только по спрайту поля) и распад ступенями, не мгновенно
// (DESIGN.md §2.8). Настоящая цепочка Sim → CanvasRenderer.draw (движок → HUD).
//   node tests/render/fx/field-flash.mjs — проверки + дампы PNG в tmp/fx-smoke/field-flash
//
// Метод — как в hit-flash.mjs: «кадр без эффекта» — тот же снапшот тем же рендером,
// но эффект поля выключен (у SpriteRenderer подменён собранный FieldFlash). Журнал не
// трогается. Ожидаемые цвета считаются независимо: затемнение §2.7 по DESIGN.md.
// События — настоящие: поле ставит Инженер командой special, удары по нему наносит sim
// (рейдер стреляет в оперативника, стоящего в клетке поля), распад — исчерпание запаса.
import { ROOT, loadBundle } from './lib.mjs';
import { W, H, makeCanvas, shown, copy, diffBounds, crop, writeSheet, rgbFrame, check, finish } from './lib.mjs';
import { leadOf } from '../../lib/lead.mjs';

const m = await loadBundle('field-flash');
const {
  CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, VIEW_3D, pixelToRgb, toPixel, createTexture, FrameBuffer,
  EnemyHitIndex, FieldDecayList, NO_EVENT_AGE, createCombatAges, scanCombatAges, bakeFieldFlash, SnapshotWorld,
  createSimState, snapshotOf, stepSim, createSpriteTable,
} = m;
const hex = (c) => `0x${c.toString(16).padStart(6, '0')}`;
const TOKEN = new Map(Object.entries(P).map(([k, v]) => [v, k]));
const tokenName = (c) => TOKEN.get(c) ?? hex(c);

const newGame = () => {
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  const hud = createHudOverlay(frameText);
  game.setOverlay(hud);
  return { game, state, hud };
};
const { game, state, hud } = newGame();
const VX = VIEW_3D.x, VY = VIEW_3D.y, VR = VX + VIEW_3D.width, VB = VY + VIEW_3D.height; // вид: x 0..319, y 0..159

/** Затемнение DESIGN.md §2.7 — независимый пересчёт: фактор 0..256 по дистанции. */
const shade = (dist) => {
  if (dist <= 1) return 256;
  if (dist >= 18) return 0;
  const level = Math.round(((18 - dist) / 17) * 15);
  return Math.round((level * 256) / 15);
};
/** Токен 0xRRGGBB, затемнённый фактором (умножение каналов — приём 1 §2.4), — в нативном пикселе кадра. */
const shaded = (token, factor) => {
  const channel = (shift) => (((token >> shift) & 255) * factor) >> 8;
  return toPixel((channel(16) << 16) | (channel(8) << 8) | channel(0));
};
/** Индексы пикселей, различающихся между кадрами (весь кадр). */
const diffIndices = (a, b) => {
  const out = [];
  for (let i = 0; i < W * H; i++) if (a[i] !== b[i]) out.push(i);
  return out;
};
const colorsOf = (frame, indices) => {
  const counts = new Map();
  for (const i of indices) {
    const c = pixelToRgb(frame[i]);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${tokenName(c)}×${n}`).join(' ');
};
/** Стиль поля сборщика (canvas-renderer.ts) — те же числа, для прямых проверок сборки кадров. */
const STYLE = { remap: [[P.MISP2, P.G8], [P.MISP1, P.G6]], flashTicks: 2, decaySteps: 2, decayTicksPerStep: 3 };
/** Пара «с эффектом / без»: lit — индексы различий; без эффекта призрак распада не рисуется вовсе. */
function pair(snap) {
  game.draw(snap);
  const withFx = copy(shown(state));
  const sr = game.raycaster.sprites;
  const baked = sr.field;
  sr.field = null;
  game.draw(snap);
  const without = copy(shown(state));
  sr.field = baked;
  return { withFx, without, lit: diffIndices(withFx, without) };
}

// ============================================================================
console.log('\n== A. Адаптер журнала: fieldHit → возраст вспышки по id поля, fieldDecay → призраки ==');
{
  const out = createCombatAges(24); // предел сборщика — как у вспышки попадания (2,5 Гц)
  const ev = (kind, tick, seq, extra = {}) => ({ kind, tick, seq, ...extra });
  const hit = (entityId, tick, seq) => ev('fieldHit', tick, seq, { entityId, x: 2.5, y: 1.5 });
  const decay = (entityId, tick, seq, cause = 'exhausted') => ev('fieldDecay', tick, seq, { entityId, x: 3.5, y: 1.5, cause });
  scanCombatAges(undefined, 100, new Map(), out);
  check(out.fieldHitAgeOf(7) === NO_EVENT_AGE && out.fieldDecays.length === 0, 'A0 журнала нет → ни вспышек, ни призраков');
  scanCombatAges(
    [hit(7, 98, 1), hit(7, 99, 2), hit(9, 99, 3), decay(9, 100, 4), ev('enemyHit', 100, 5, { entityId: 7, damage: 1, playerId: 0 }), ev('playerHit', 100, 6, { playerId: 0, damage: 3, hpLost: 3, fromX: 1, fromY: 1 })],
    100,
    new Map(),
    out,
  );
  check(`${out.fieldHitAgeOf(7)}/${out.fieldHitAgeOf(9)}/${out.fieldHitAgeOf(5)}` === `2/1/${NO_EVENT_AGE}`, 'A1 два удара по полю 7 (тики 98, 99) — возраст ВКЛЮЧИВШЕГО (98 → 2): второй в пределах 24 тиков вспышку не перезапускает; поле 9 — свой возраст; прочим — нет', `${out.fieldHitAgeOf(7)}/${out.fieldHitAgeOf(9)}/${out.fieldHitAgeOf(5)}`);
  check(out.shotAge === NO_EVENT_AGE && out.hitAge === 0 && out.enemyHits.ageOf(7) === 0, 'A1 …выстрел, кайма и враги посчитаны как прежде; enemyHit по id 7 не мешает полю 7 (индексы разные)', `${out.shotAge}/${out.hitAge}/${out.enemyHits.ageOf(7)}`);
  const g = out.fieldDecays;
  check(g.length === 1 && g.at(0).entityId === 9 && g.at(0).x === 3.5 && g.at(0).y === 1.5 && g.at(0).age === 0, 'A1 распад поля 9 — призрак с позицией события и возрастом 0', g.length ? JSON.stringify(g.at(0)) : 'пусто');
  scanCombatAges([hit(7, 122, 10), decay(7, 122, 11, 'expired'), decay(11, 110, 12)], 122, new Map(), out);
  check(out.fieldHitAgeOf(7) === 0, 'A2 удар через 24 тика после включившего — вспышка перезапускается (возраст 0)', `${out.fieldHitAgeOf(7)}`);
  check(out.fieldDecays.length === 2 && out.fieldDecays.at(0).entityId === 7 && out.fieldDecays.at(0).age === 0 && out.fieldDecays.at(1).entityId === 11 && out.fieldDecays.at(1).age === 12, 'A2 …призраки — только распады текущего окна, по порядку журнала, с возрастом; список перезаписан (призрак 9 покинул окно)', [...Array(out.fieldDecays.length)].map((_, i) => `${out.fieldDecays.at(i).entityId}@${out.fieldDecays.at(i).age}`).join(' '));
  scanCombatAges([hit(7, 150, 20), decay(7, 150, 21), decay(8, 150, 22)], 100, new Map(), out);
  check(out.fieldHitAgeOf(7) === NO_EVENT_AGE && out.fieldDecays.length === 0, 'A3 события из «будущего» (tick > тика снапшота) не показываются: ни вспышка, ни призрак; тик снапшота пошёл назад (122 → 100) — цепочка включений забыта, как новый Рейд (EnemyHitIndex.begin)', `${out.fieldHitAgeOf(7)}/${out.fieldDecays.length}`);
  let threw = null;
  try {
    scanCombatAges([hit(Number.NaN, 100, 1), hit(2.5, 100, 2), hit('x', 100, 3), hit(2 ** 31, 100, 4), ev('fieldDecay', 100, 5, { entityId: 3, x: Number.NaN, y: 1 }), ev('fieldDecay', 100, 6, { entityId: 'x', x: 1, y: 1 }), ev('fieldDecay', 100, 7, { entityId: 2.5, x: 1, y: 1 })], 100, undefined, out);
    out.fieldHitAgeOf(Number.NaN);
    out.fieldHitAgeOf('x');
  } catch (e) {
    threw = e;
  }
  check(threw === null && out.fieldDecays.length === 0, 'A4 негодный id (NaN, дробное, строка, за пределами int32) и позиция NaN — не роняет, не индексируется, призрак не ставится', threw ? String(threw) : '');
  const free = createCombatAges();
  scanCombatAges([hit(7, 98, 1), hit(7, 99, 2)], 100, undefined, free);
  check(free.fieldHitAgeOf(7) === 1, 'A5 предел не задан (createCombatAges() без аргумента): вспышку перезапускает каждый удар — возраст свежего (99)', `${free.fieldHitAgeOf(7)}`);
}

// ============================================================================
console.log('\n== B. Сборка кадров (bakeFieldFlash): подмена по токену и редение дизером ==');
{
  // Текстура 8×8: рамка misp2, плёнка misp1 в шахматку, прочие токены, прозрачный.
  const tex = createTexture(8, 8, (x, y) => (x === 0 || y === 0 || x === 7 || y === 7 ? P.MISP2 : (x + y) % 2 === 0 ? P.MISP1 : x === 1 ? P.G3 : null));
  const ff = bakeFieldFlash([tex], STYLE);
  const rgb = (px) => (px === 0 ? 0 : pixelToRgb(px));
  const flash = ff.flashFrame(0, 0);
  const opaque = [...tex.pixels].filter((p) => p !== 0).length;
  const flashTokens = new Map();
  const ownTokens = new Map();
  for (let i = 0; i < tex.pixels.length; i++) {
    const t = rgb(tex.pixels[i]);
    if (t === 0) continue;
    ownTokens.set(tokenName(t), (ownTokens.get(tokenName(t)) ?? 0) + 1);
    const f = rgb(flash[i]);
    flashTokens.set(`${tokenName(t)}→${tokenName(f)}`, (flashTokens.get(`${tokenName(t)}→${tokenName(f)}`) ?? 0) + 1);
  }
  const subs = [...flashTokens].map(([k, n]) => `${k}×${n}`).join(' ');
  check(ff.flashTicks === 2 && ff.decayTicks === 6, `B0 жизнь: вспышка ${STYLE.flashTicks} тика, распад ${STYLE.decaySteps} × ${STYLE.decayTicksPerStep} = 6 тиков`, `${ff.flashTicks}/${ff.decayTicks}`);
  check([...flashTokens.keys()].every((k) => k === 'MISP2→G8' || k === 'MISP1→G6' || k === 'G3→G3') && flashTokens.has('MISP2→G8') && flashTokens.has('MISP1→G6'), 'B1 кадр вспышки: misp2 → g8, misp1 → g6 — подмена ПО ТОКЕНУ (не колормап: по светлоте misp2 был бы g6); прочий токен (g3) — собой', subs);
  check([...tex.pixels].every((p, i) => (p === 0) === (flash[i] === 0)) && flashTokens.get('MISP2→G8') === ownTokens.get('MISP2') && flashTokens.get('MISP1→G6') === ownTokens.get('MISP1'), 'B1 …все непрозрачные текселы — непрозрачны, все прозрачные — прозрачны; подменено ровно число текселов токена', `${opaque} непрозрачных`);
  check(ff.flashFrame(0, 1) !== null && ff.flashFrame(0, 2) === null && ff.flashFrame(0, -1) === null && ff.flashFrame(7, 0) === null, 'B2 кадр вспышки — возрасты 0..1; возраст 2, отрицательный и id вне таблицы — null');
  const count = (px) => { let n = 0; for (let i = 0; i < px.length; i++) if (px[i] !== 0) n++; return n; };
  const step0 = ff.decayFrame(0, 0);
  const step1 = ff.decayFrame(0, 3);
  const n0 = count(step0);
  const n1 = count(step1);
  check(n0 > 0 && n0 < opaque && Math.abs(n0 / opaque - 2 / 3) < 0.15, `B3 ступень 0 (возраст 0): доля текселов ≈ 2/3 (кайма «Урона» после сплошного шага)`, `${n0}/${opaque} = ${(n0 / opaque).toFixed(2)}`);
  check(n1 > 0 && n1 < n0 && Math.abs(n1 / opaque - 1 / 3) < 0.15, 'B3 …ступень 1 (возраст 3): ≈ 1/3', `${n1}/${opaque} = ${(n1 / opaque).toFixed(2)}`);
  const subset = [...step1].every((p, i) => p === 0 || step0[i] !== 0);
  const sameTexels = [...step1].every((p, i) => p === 0 || p === tex.pixels[i]);
  check(subset && sameTexels && [...step0].every((p, i) => p === 0 || p === tex.pixels[i]), 'B3 …тексты поздней ступени — подмножество ранней (редеет, не мерцает); оставшиеся — свои токены, без подмены');
  check(ff.decayFrame(0, 2) === step0 && ff.decayFrame(0, 5) === step1, 'B4 ступени держатся по decayTicksPerStep: возрасты 0..2 — ступень 0, 3..5 — ступень 1 (та же ссылка кадра)');
  check(ff.decayFrame(0, 6) === null && ff.decayFrame(0, 99) === null && ff.decayFrame(0, -1) === null && ff.decayFrame(3, 0) === null, 'B5 распад кончился (возраст ≥ 6), отрицательный возраст, id вне таблицы — null: призрак не рисуется');
  check(ff.decayFrame(0, 5, true) === step0 && ff.decayFrame(0, 2, true) === step0 && ff.decayFrame(0, 6, true) === null, 'B6 reduced motion (§5.5): первая ступень всю жизнь, без редения; после жизни — null');
  const bad = [
    [{ ...STYLE, flashTicks: 60 }, 'вспышка 60 тиков = окну журнала'],
    [{ ...STYLE, flashTicks: 0 }, 'вспышка 0 тиков'],
    [{ ...STYLE, flashTicks: 1.5 }, 'вспышка 1,5 тика'],
    [{ ...STYLE, decaySteps: 30, decayTicksPerStep: 2 }, 'распад 60 тиков = окну журнала'],
    [{ ...STYLE, decaySteps: 0 }, '0 ступеней'],
    [{ ...STYLE, decayTicksPerStep: 0 }, '0 тиков на ступень'],
    [{ ...STYLE, remap: [] }, 'пустая подмена токенов'],
  ];
  const thrown = bad.map(([style]) => {
    try {
      bakeFieldFlash([tex], style);
      return null;
    } catch (e) {
      return e;
    }
  });
  check(thrown.every((e) => e !== null), `B7 негодный стиль — исключение при сборке, не молчаливая подмена (${bad.length} вариантов)`, thrown.map((e, i) => `${bad[i][1]}: ${e ? 'бросает' : 'ПРОПУЩЕНО'}`).join('; '));
  // Настоящая текстура поля из src/assets: токены только misp2/misp1 — вспышка вся в g8/g6.
  const table = createSpriteTable();
  const fieldAsset = table.get('field');
  check(fieldAsset !== undefined, 'B8 ключ «field» в словаре src/assets (объявляет visuals)', fieldAsset ? `texture ${fieldAsset.texture}` : 'НЕТ');
}

// ============================================================================
console.log('\n== C. Адаптер снапшота: возрасты → поля записи спрайта, призраки распада в списке ==');
{
  const table = createSpriteTable();
  const world = new SnapshotWorld(table);
  const real = new Sim(20261126, createRaidMap(), 'engineer').getSnapshot();
  world.setMap(real.map);
  const fieldSnap = { id: 77, kind: 'field', x: 4.5, y: 1.5, angle: 0, spriteKey: 'field', anim: 'idle', animPhase: 0, dead: false };
  const raider = real.entities.find((e) => e.spriteKey === 'raider');
  const ages = createCombatAges(24);
  scanCombatAges([{ kind: 'fieldHit', tick: 100, seq: 1, entityId: 77, x: 4.5, y: 1.5 }, { kind: 'fieldDecay', tick: 100, seq: 2, entityId: 78, x: 6.5, y: 1.5, cause: 'expired' }, { kind: 'fieldDecay', tick: 96, seq: 3, entityId: 79, x: 7.5, y: 1.5, cause: 'exhausted' }, { kind: 'fieldHit', tick: 96, seq: 4, entityId: 79, x: 7.5, y: 1.5 }], 100, new Map(), ages);
  const list = world.sprites([raider, fieldSnap], undefined, ages.enemyHits, undefined, undefined, undefined, ages);
  const fieldRec = list.find((s) => s.x === 4.5 && s.y === 1.5);
  const ghost = list[2];
  const ghostHit = list[3];
  check(list.length === 4 && fieldRec !== undefined, 'C1 две сущности + два призрака распада: длина списка 4', `${list.length}`);
  check(fieldRec?.fieldFlashAge === 0 && fieldRec?.fieldDecayAge === undefined && fieldRec?.flashAge === NO_EVENT_AGE && fieldRec?.seat === -1, 'C1 …полю 77 — fieldFlashAge 0 (событие fieldHit возраста 0), не призрак; вспышки попадания и места нет', `${fieldRec?.fieldFlashAge}/${fieldRec?.fieldDecayAge}/${fieldRec?.flashAge}`);
  check(list[0]?.fieldFlashAge === NO_EVENT_AGE && list[0]?.fieldDecayAge === undefined, 'C1 …враг без событий поля: fieldFlashAge NO_EVENT_AGE, не призрак', `${list[0]?.fieldFlashAge}/${list[0]?.fieldDecayAge}`);
  check(ghost?.fieldDecayAge === 0 && ghost?.entityId === undefined && ghost?.x === 6.5 && ghost?.y === 1.5 && ghost?.texture === table.get('field').texture && ghost?.seat === -1 && ghost?.fieldFlashAge === NO_EVENT_AGE, 'C2 призрак: позиция события, вид — ключ «field», fieldDecayAge = возраст события; без вспышек и места', `${ghost?.x};${ghost?.y} age ${ghost?.fieldDecayAge}`);
  check(ghostHit?.fieldDecayAge === 4 && ghostHit?.fieldFlashAge === 4, 'C2 …призрак поля 79 (удар, исчерпавший его, в том же тике): возраст распада И возраст вспышки удара — призрак вспыхивает прежде, чем редеть', `${ghostHit?.fieldDecayAge}/${ghostHit?.fieldFlashAge}`);
  const plainList = world.sprites([raider, fieldSnap]);
  check(plainList.length === 2 && plainList.every((s) => s.fieldFlashAge === NO_EVENT_AGE && s.fieldDecayAge === undefined), 'C3 без седьмого аргумента: ни вспышек, ни призраков — как прежде; запись призрака переиспользована и полем распада не протекает', `${plainList.length}`);
  check(plainList[1] === list[1], 'C3 …записи пула переиспользуются (та же ссылка на слот 1) — аллокаций в стационаре нет');
  const onlyGhosts = world.sprites([], undefined, undefined, undefined, undefined, undefined, ages);
  check(onlyGhosts.length === 2 && onlyGhosts[0].fieldDecayAge === 0 && onlyGhosts[1].fieldDecayAge === 4, 'C4 сущностей нет — список из одних призраков, по порядку журнала', `${onlyGhosts.length}`);
}

// ============================================================================
console.log('\n== D. Настоящий бой: Инженер в поле под огнём рейдера — события sim → кадр ==');
const real = new Sim(20261126, createRaidMap(), 'engineer').getSnapshot();
/** Длиннейшая свободная прямая карты Рейда — без стен и незакрытых дверей (как в ball.mjs). */
function longestLine(snap) {
  const { map, doors } = snap;
  const free = (x, y) =>
    x >= 0 && y >= 0 && x < map.width && y < map.height && map.cells[y * map.width + x] === 0 &&
    !doors.some((d) => d.x === x && d.y === y && d.state !== 'open');
  let best = null;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (!free(x, y)) continue;
      for (const [dx, dy, angle] of [[1, 0, 0], [0, 1, Math.PI / 2]]) {
        let n = 0;
        while (n < 16 && free(x + dx * (n + 1), y + dy * (n + 1))) n++;
        if (best === null || n > best.n) best = { x, y, dx, dy, angle, n };
      }
    }
  }
  return best;
}
const line = longestLine(real);
const LINE_POSE = { ...leadOf(real), x: line.x + 0.5, y: line.y + 0.5, angle: line.angle };
const onLine = (dist) => ({ x: LINE_POSE.x + line.dx * dist, y: LINE_POSE.y + line.dy * dist });
console.log(`коридор карты: из (${line.x}, ${line.y}) по углу ${line.angle.toFixed(3)}, свободно ${line.n} клеток`);
const F = Math.min(line.n - 3, 5); // клетка поля вдоль коридора
const CAM = Math.max(0, F - 4); // камера (глаза Ведущего) — на 4 клетки дальше поля, если коридор позволяет
const DEPTH = F - CAM;
/** Позу задаём Ведущему: камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4). */
const withLead = (snap, pose) => ({ ...snap, players: snap.players.map((mate, i) => (i === snap.leadPlayerId ? pose : mate)) });
const CAM_POSE = { ...leadOf(real), ...onLine(CAM), angle: LINE_POSE.angle };

/**
 * Ядро sim: Инженер ставит поле перед собой и входит в его клетку (поле поглощает
 * и атаку на оперативника в клетке — шапка fields.ts); рейдер за полем стреляет.
 * Снапшоты — первый тик, когда видно первое поле-событие каждого вида.
 */
function firefight() {
  const st = createSimState(20261126, createRaidMap(), 'engineer');
  const raider = st.entities.find((e) => e.kind === 'raider');
  const p = st.players[0];
  p.x = onLine(F - 1).x; p.y = onLine(F - 1).y; p.angle = LINE_POSE.angle;
  stepSim(st, [{ kind: 'special' }]); // поле — в клетке F
  const field = st.entities.find((e) => e.kind === 'field');
  for (let t = 0; t < 80 && (Math.floor(p.x) !== Math.floor(field.x) || Math.floor(p.y) !== Math.floor(field.y)); t++) stepSim(st, [{ kind: 'move', dir: 1 }]);
  stepSim(st, [{ kind: 'move', dir: 0 }]);
  const at = onLine(Math.min(line.n - 1, F + 3));
  raider.x = at.x; raider.y = at.y; raider.angle = LINE_POSE.angle + Math.PI; raider.speed = 0;
  raider.ai.wander.ticksLeft = 10 ** 6;
  let hitSnap = null;
  let decaySnap = null;
  let hpBefore = p.hp;
  for (let t = 0; t < 2000 && decaySnap === null; t++) {
    stepSim(st, []);
    const snap = snapshotOf(st);
    if (hitSnap === null && snap.events.some((e) => e.kind === 'fieldHit' && e.tick === snap.tick)) hitSnap = snap;
    if (snap.events.some((e) => e.kind === 'fieldDecay' && e.tick === snap.tick)) { decaySnap = snap; hpBefore = p.hp; }
  }
  return { st, field, raider, hitSnap, decaySnap, hpBefore };
}
const ff = firefight();
const hitEv = ff.hitSnap?.events.find((e) => e.kind === 'fieldHit');
const decayEv = ff.decaySnap?.events.find((e) => e.kind === 'fieldDecay');
check(ff.hitSnap !== null && hitEv !== null && hitEv.entityId === ff.field.id, 'D0 настоящий бой: рейдер стрелял в оперативника в клетке поля — событие fieldHit в тике поглощения, entityId — поле', hitEv ? `тик ${hitEv.tick}, позиция ${hitEv.x};${hitEv.y}` : 'за 2000 тиков удара по полю не было');
check(ff.hitSnap !== null && !ff.hitSnap.events.some((e) => e.kind === 'playerHit'), 'D0 …атаку приняло поле: playerHit в том же окне нет', '');
check(ff.decaySnap !== null && decayEv?.cause === 'exhausted' && ff.hpBefore === ff.st.players[0].maxHp, 'D0 …запас исчерпан: fieldDecay (exhausted); HP оперативника целы, пока поле стояло', decayEv ? `тик ${decayEv.tick}` : 'поле не распалось');
check(ff.hitSnap !== undefined && ff.hitSnap !== null && ff.hitSnap.events.filter((e) => e.kind === 'fieldHit').length >= 1 && Math.abs(ff.field.x - onLine(F).x) < 1e-9, `D0 …поле стоит в клетке ${F} коридора, глубина от камеры ${DEPTH}`, `${ff.field?.x};${ff.field?.y}`);

// Вспышка: кадры возрастов 0..2 одного снапшота (мир статичен, стареют события).
const flashFrames = [];
if (ff.hitSnap !== null) {
  for (let age = 0; age <= 2; age++) {
    const f = pair(withLead({ ...ff.hitSnap, tick: ff.hitSnap.tick + age }, CAM_POSE));
    flashFrames.push(f);
    console.log(`  возраст ${age}: изменено ${f.lit.length} px, границы ${JSON.stringify(diffBounds(f.withFx, f.without))}, цвета ${colorsOf(f.withFx, f.lit)}`);
  }
  const fieldOnly = pair(withLead({ ...ff.hitSnap, entities: ff.hitSnap.entities.filter((e) => e.kind !== 'field') }, CAM_POSE));
  const silhouette = diffIndices(flashFrames[0].without, fieldOnly.without);
  const silSet = new Set(silhouette);
  check(flashFrames[0].lit.length > 0 && flashFrames[1].lit.length > 0 && flashFrames[2].lit.length === 0, 'D1 вспышка живёт 2 тика (канон «1–2 кадра»): возрасты 0–1 видны, 2 — кадр равен кадру без эффекта', flashFrames.map((f) => f.lit.length).join(' '));
  const g8 = shaded(P.G8, shade(DEPTH));
  const g6 = shaded(P.G6, shade(DEPTH));
  check(flashFrames[0].lit.length > 0 && flashFrames[0].lit.every((i) => flashFrames[0].withFx[i] === g8 || flashFrames[0].withFx[i] === g6) && new Set(flashFrames[0].lit.map((i) => flashFrames[0].withFx[i])).size === 2, 'D2 возраст 0: каждый пиксель различий — g8 или g6 с затемнением дистанции (misp2 → g8 рамка/прутья, misp1 → g6 плёнка), оба токена в кадре', colorsOf(flashFrames[0].withFx, flashFrames[0].lit));
  check(flashFrames[0].lit.every((i) => silSet.has(i)) && flashFrames[0].lit.length >= silhouette.length * 0.9, 'D2 …вспышка лежит точно на силуэте поля (только по спрайту поля): различия — подмножество пикселей поля и покрывают почти весь силуэт (остальное — под прицелом HUD)', `${silhouette.length} px силуэта; вспышка ${flashFrames[0].lit.length} px`);
  check(flashFrames.every((f) => f.lit.every((i) => i < VB * W)), 'D2 …статусбар не тронут: различия только в строках 3D-вида');
  check(flashFrames[0].lit.every((i) => flashFrames[1].withFx[i] === flashFrames[0].withFx[i]) && flashFrames[1].lit.length === flashFrames[0].lit.length, 'D3 возраст 1 — тот же кадр, что возраст 0: вспышка не «остывает», гаснет целиком (§5.5: включение и выключение)');
  const b = diffBounds(flashFrames[0].withFx, flashFrames[0].without);
  const flashShot = crop(rgbFrame(flashFrames[0].withFx, pixelToRgb), { x0: Math.max(0, b.minX - 6), x1: Math.min(W, b.maxX + 7), y0: Math.max(0, b.minY - 6), y1: Math.min(H, b.maxY + 7) }, 2);
  const plainShot = crop(rgbFrame(flashFrames[0].without, pixelToRgb), { x0: Math.max(0, b.minX - 6), x1: Math.min(W, b.maxX + 7), y0: Math.max(0, b.minY - 6), y1: Math.min(H, b.maxY + 7) }, 2);
  console.log(`  дамп: ${writeSheet(ROOT, 'field-flash-hit', [plainShot, flashShot])}`);
}

// Распад: поле снято с карты в тике события; призрак редеет ступенями по возрасту.
// Удар, исчерпавший поле, приходит в тот же тик — возрасты 0..1 призрак вспыхивает.
const decayFrames = [];
if (ff.decaySnap !== null) {
  for (let age = 0; age <= 7; age++) {
    const f = pair(withLead({ ...ff.decaySnap, tick: ff.decaySnap.tick + age }, CAM_POSE));
    decayFrames.push(f);
    console.log(`  возраст ${age}: изменено ${f.lit.length} px, границы ${JSON.stringify(diffBounds(f.withFx, f.without))}, цвета ${colorsOf(f.withFx, f.lit)}`);
  }
  const lastHit = ff.decaySnap.events.filter((e) => e.kind === 'fieldHit' && e.tick === ff.decaySnap.tick);
  const counts = decayFrames.map((f) => f.lit.length);
  const silSet = new Set(diffIndices(flashFrames[0].without, pair(withLead({ ...ff.hitSnap, entities: ff.hitSnap.entities.filter((e) => e.kind !== 'field') }, CAM_POSE)).without));
  check(!ff.decaySnap.entities.some((e) => e.kind === 'field') && decayFrames[0].lit.length > 0, 'D4 поле снято с карты (в сущностях его нет), а на кадре — призрак распада: не мгновенное исчезновение', `${counts[0]} px призрака`);
  check(counts[6] === 0 && counts[7] === 0, 'D4 …распад живёт 6 тиков: возрасты 6–7 — кадр равен кадру без эффекта (призрак не зависает)', counts.join(' '));
  check(lastHit.length === 1 && counts[0] === counts[1] && counts[0] > counts[2], 'D5 последний удар исчерпал поле (fieldHit в тике распада): возрасты 0–1 призрак ВСПЫХИВАЕТ целиком (вспышка сильнее распада), с возраста 2 — редеет', `${counts[0]} → ${counts[2]} px`);
  const g8 = shaded(P.G8, shade(DEPTH));
  const g6 = shaded(P.G6, shade(DEPTH));
  check(counts[0] > 0 && decayFrames[0].lit.every((i) => decayFrames[0].withFx[i] === g8 || decayFrames[0].withFx[i] === g6), 'D5 …вспышка призрака — те же g8/g6 с затемнением, что у живого поля', colorsOf(decayFrames[0].withFx, decayFrames[0].lit));
  check(counts[2] > counts[3] && counts[3] === counts[4] && counts[4] === counts[5] && counts[5] > 0, 'D6 редение: возраст 2 — ступень 2/3, возрасты 3–5 — ступень 1/3 (три тика), затем ничего', counts.join(' '));
  const set2 = new Set(decayFrames[2].lit);
  check(decayFrames[3].lit.every((i) => set2.has(i)), 'D6 …пиксели поздней ступени — подмножество ранней: поле редеет, не мерцает');
  check(decayFrames[2].lit.every((i) => silSet.has(i)) && decayFrames[3].lit.every((i) => silSet.has(i)) && counts[0] >= silSet.size * 0.9, 'D6 …призрак лежит точно на силуэте поля — на месте, где оно стояло; вспышка покрывает почти весь силуэт (остальное — под прицелом HUD)', `${silSet.size} px силуэта`);
  const own = new Set([shaded(P.MISP2, shade(DEPTH)), shaded(P.MISP1, shade(DEPTH))]);
  check(decayFrames[2].lit.every((i) => own.has(decayFrames[2].withFx[i])) && decayFrames[3].lit.every((i) => own.has(decayFrames[3].withFx[i])), 'D7 ступени редения — свои токены поля (misp2/misp1) с затемнением, без белого: вспышка была только на тик удара', `${colorsOf(decayFrames[2].withFx, decayFrames[2].lit)}`);
  const b = diffBounds(decayFrames[0].withFx, decayFrames[0].without);
  const rect = { x0: Math.max(0, b.minX - 6), x1: Math.min(W, b.maxX + 7), y0: Math.max(0, b.minY - 6), y1: Math.min(H, b.maxY + 7) };
  console.log(`  дамп: ${writeSheet(ROOT, 'field-flash-decay', [
    crop(rgbFrame(flashFrames[0].without, pixelToRgb), rect, 2),
    ...[0, 2, 3, 6].map((a) => crop(rgbFrame(decayFrames[a].withFx, pixelToRgb), rect, 2)),
  ])}`);
  // Reduced motion (§5.5): распад стоит на первой ступени всю жизнь и гаснет целиком.
  game.raycaster.setReducedMotion(true);
  const rm = [2, 3, 5, 6].map((age) => pair(withLead({ ...ff.decaySnap, tick: ff.decaySnap.tick + age }, CAM_POSE)));
  game.raycaster.setReducedMotion(false);
  check(rm[0].lit.length > 0 && rm[1].lit.length === rm[0].lit.length && rm[2].lit.length === rm[0].lit.length && rm[3].lit.length === 0, 'D8 reduced motion: возрасты 2, 3, 5 — одна ступень на всю жизнь (без редения), 6 — ничего', rm.map((f) => f.lit.length).join(' '));
  // Чистая функция снапшота: свежий рендер (без истории) — тот же кадр.
  const fresh = newGame();
  fresh.game.draw(withLead({ ...ff.decaySnap, tick: ff.decaySnap.tick + 3 }, CAM_POSE));
  check(decayFrames[3].withFx.every((v, i) => v === shown(fresh.state)[i]), 'D9 свежий рендер без истории — тот же кадр распада: прошлого кадра в эффекте нет');
}

// Распад без финального удара (истёкшее поле): обе ступени видны целиком, по 3 тика.
{
  const raider0 = real.entities.find((e) => e.spriteKey === 'raider');
  const asciiMap = (rows) => ({ width: rows[0].length, height: rows.length, cells: rows.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : 0))), zones: [] });
  const pose = { ...leadOf(real), x: 1.5, y: 1.5, angle: 0 };
  const snap = (age) => withLead({ ...real, tick: age, projectiles: [], entities: [raider0], doors: [], map: asciiMap(['#######', '#.....#', '#######']), events: [{ kind: 'fieldDecay', tick: 0, seq: 1, entityId: 5, x: 3.5, y: 1.5, cause: 'expired' }] }, pose);
  const frames = Array.from({ length: 7 }, (_, age) => pair(snap(age)));
  const n = frames.map((f) => f.lit.length);
  check(n[0] > 0 && n[0] === n[1] && n[1] === n[2] && n[3] === n[4] && n[4] === n[5] && n[2] > n[3] && n[3] > 0 && n[6] === 0, 'D10 истёкшее поле (без удара в тике распада): ступень 2/3 — возрасты 0–2, ступень 1/3 — 3–5, 6 — ничего: три тика на ступень', n.join(' '));
  const set0 = new Set(frames[0].lit);
  check(frames[3].lit.every((i) => set0.has(i)), 'D10 …поздняя ступень — подмножество ранней');
}

// ============================================================================
console.log('\n== E. Призрак за стеной не виден; без стиля не рисуется живым кадром; негодная текстура ==');
{
  const asciiMap = (rows) => ({ width: rows[0].length, height: rows.length, cells: rows.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : 0))), zones: [] });
  const raider0 = real.entities.find((e) => e.spriteKey === 'raider');
  const pose = { ...leadOf(real), x: 1.5, y: 1.5, angle: 0 };
  const decayEvent = (tick) => [{ kind: 'fieldDecay', tick, seq: 1, entityId: 5, x: 3.5, y: 1.5, cause: 'expired' }];
  const base = withLead({ ...real, tick: 0, projectiles: [], entities: [], events: [] }, pose);
  const walled = pair({ ...base, map: asciiMap(['#######', '#..#..#', '#######']), doors: [], events: decayEvent(0) });
  const open = pair({ ...base, map: asciiMap(['#######', '#.....#', '#######']), doors: [], events: decayEvent(0) });
  check(walled.lit.length === 0 && open.lit.length > 0, 'E1 призрак за стеной не виден (общая обрезка о z-буфер), в открытом коридоре — виден', `${walled.lit.length} / ${open.lit.length} px`);
  // Без стиля поле, снятое с карты, живым кадром не подменяется: кадр равен кадру без события.
  const sr = game.raycaster.sprites;
  const baked = sr.field;
  sr.field = null;
  game.draw({ ...base, map: asciiMap(['#######', '#.....#', '#######']), doors: [], events: decayEvent(0) });
  const noStyle = copy(shown(state));
  sr.field = baked;
  game.draw({ ...base, map: asciiMap(['#######', '#.....#', '#######']), doors: [], events: [] });
  check(noStyle.every((v, i) => v === shown(state)[i]) && open.lit.length > 0, 'E2 без стиля поля призрак не рисуется живым кадром: кадр с событием равен кадру без события (снятого поля в снапшоте нет)');
  // Негодный id текстуры у призрака (ключа нет в таблице): заглушка-ошибка не показывается.
  const world = new SnapshotWorld(new Map(), [], undefined);
  world.setMap(real.map);
  const ages = createCombatAges();
  scanCombatAges(decayEvent(0), 0, new Map(), ages);
  const ghost = world.sprites([], undefined, undefined, undefined, undefined, undefined, ages);
  const frame = new FrameBuffer(W, H);
  game.camera.set(pose.x, pose.y, pose.angle);
  game.raycaster.render(frame, game.world, game.camera, ghost, game.raycaster.style, 0);
  const ghostFrame = copy(frame.pixels);
  game.raycaster.render(frame, game.world, game.camera, [], game.raycaster.style, 0);
  check(ghost.length === 1 && ghost[0].fieldDecayAge === 0 && ghostFrame.every((v, i) => v === frame.pixels[i]), 'E3 ключа «field» нет в таблице: призрак с незаданным id текстуры не рисуется (заглушка-ошибка не становится призраком распада)', `${ghost.length} призрак(ов)`);
}

finish();
