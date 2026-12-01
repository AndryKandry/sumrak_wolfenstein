// SUMWOLF-100: вспышка попадания по врагу — настоящая цепочка
// Sim → CanvasRenderer.draw (движок → HUD → эффекты кадра).
//   npm run test:fx (tests/render/fx/hit-flash.mjs) — проверки + дампы PNG в tmp/fx-smoke/hit-flash
//
// Метод — как в fx.mjs: «кадр без эффекта» — тот же снапшот тем же рендером (HUD и
// его состояние те же), но вспышка выключена (у SpriteRenderer подменён собранный
// кадр вспышки). Журнал не трогается: HUD читает события из того же окна.
// Ожидаемые цвета считаются независимо: затемнение §2.7 по DESIGN.md.
import { ROOT, loadBundle } from './lib.mjs';
import { W, H, makeCanvas, shown, copy, diffBounds, crop, writeSheet, rgbFrame, check, finish } from './lib.mjs';
import { leadOf } from '../../lib/lead.mjs';

const m = await loadBundle('hit-flash');
const {
  CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, VIEW_3D, pixelToRgb, toPixel,
  EnemyHitIndex, FieldDecayList, NO_EVENT_AGE, NO_FLASH_STYLE, createCombatAges, scanCombatAges,
  createSimState, snapshotOf, stepSim,
} = m;
const hex = (c) => `0x${c.toString(16).padStart(6, '0')}`;
const TOKEN = new Map(Object.entries(P).map(([k, v]) => [v, k]));
const tokenName = (c) => TOKEN.get(c) ?? hex(c);
const FAMILY = [P.G0, P.PELENA1, P.PELENA2, P.PELENA3, P.PELENA4]; // семейство колормапа «Урон» (§2.8)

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

/** Кадр снапшота со вспышкой попадания. */
function frameOf(snap) {
  game.draw(snap);
  return copy(shown(state));
}
/** Тот же кадр с выключенной вспышкой попадания — контроль эффекта (журнал и HUD те же). */
function plain(snap) {
  const sr = game.raycaster.sprites;
  const baked = sr.flash;
  sr.flash = null;
  game.draw(snap);
  const frame = copy(shown(state));
  sr.flash = baked;
  return frame;
}
/** Пара кадров «со вспышкой / без»: lit — индексы различий. */
function pair(snap) {
  const withFx = frameOf(snap);
  const without = plain(snap);
  return { withFx, without, lit: diffIndices(withFx, without) };
}

// ============================================================================
console.log('\n== A. Адаптер журнала: enemyHit → возраст свежего попадания по врагу ==');
{
  const out = createCombatAges();
  const ev = (kind, tick, seq, extra = {}) => ({ kind, tick, seq, playerId: 0, ...extra });
  const hit = (entityId, tick, seq) => ev('enemyHit', tick, seq, { entityId, damage: 5 });
  const ages = (...ids) => ids.map((id) => out.enemyHits.ageOf(id)).join('/');
  scanCombatAges(undefined, 100, new Map(), out);
  check(ages(3) === String(NO_EVENT_AGE), 'A0 журнала нет (снапшот без events) → попаданий нет');
  scanCombatAges(
    [hit(3, 98, 1), ev('playerShot', 99, 2, { weaponId: 'judge' }), hit(3, 99, 3), hit(5, 100, 4), ev('medkitPicked', 100, 5, { heal: 25 }), ev('playerHit', 96, 6, { damage: 4, hpLost: 4, fromX: 1, fromY: 1 })],
    100,
    new Map([['judge', 0]]),
    out,
  );
  check(ages(3, 5, 7) === `1/0/${NO_EVENT_AGE}`, 'A1 попадания по двум врагам: возраст свежего по каждому (двойное попадание перезапускает), прочим — нет', ages(3, 5, 7));
  check(out.shotAge === 1 && out.shotStyle === 0 && out.hitAge === 4, 'A1 …возрасты выстрела и попадания по оперативнику посчитаны как прежде (fx.mjs S)', `${out.shotAge}/${out.shotStyle}/${out.hitAge}`);
  scanCombatAges([hit(3, 100, 10), hit(3, 100, 11), hit(3, 100, 12), hit(3, 100, 13), hit(3, 100, 14)], 100, undefined, out);
  check(ages(3, 5) === `0/${NO_EVENT_AGE}`, 'A2 дробь: пять событий одного тика по одному врагу — одно попадание возраста 0; прошлый кадр не протёк', ages(3, 5));
  scanCombatAges([hit(3, 101, 20)], 100, undefined, out);
  check(ages(3) === String(NO_EVENT_AGE), 'A3 событие из «будущего» (tick > tick снапшота) не показывается');
  let threw = null;
  try {
    scanCombatAges([hit(Number.NaN, 100, 1), hit(2.5, 100, 2), hit('x', 100, 3), hit(2 ** 31, 100, 4), hit(undefined, 100, 5)], 100, undefined, out);
    out.enemyHits.ageOf(Number.NaN);
    out.enemyHits.ageOf(2.5);
    out.enemyHits.ageOf('x');
  } catch (e) {
    threw = e;
  }
  check(threw === null, 'A4 негодный id врага (NaN, дробное, строка, за пределами int32, undefined) — не роняет и не индексируется', threw ? String(threw) : '');
  // Рост таблицы — на свежей записи: индекс помнит цепочку включений между кадрами (F), здесь важно лишь размещение id.
  const growth = createCombatAges();
  const dense = Array.from({ length: 64 }, (_, i) => hit(i + 1, 100 - (i % 7), i + 1));
  scanCombatAges(dense, 100, undefined, growth);
  let denseOk = 0;
  for (let i = 0; i < 64; i++) if (growth.enemyHits.ageOf(i + 1) === i % 7) denseOk++;
  check(denseOk === 64, 'A5 id подряд (1..64): каждый находится со своим возрастом', `${denseOk}/64`);
  const many = Array.from({ length: 500 }, (_, i) => hit(1000 + i, 100 - (i % 50), i + 1));
  scanCombatAges(many, 100, undefined, growth);
  let found = 0;
  for (let i = 0; i < 500; i++) if (growth.enemyHits.ageOf(1000 + i) === i % 50) found++;
  check(found === 500, 'A6 500 разных врагов за окно: индекс вырос, каждый находится со своим возрастом', `${found}/500`);
  scanCombatAges([hit(1000, 90, 1)], 100, undefined, growth);
  const afterGrowth = `${growth.enemyHits.ageOf(1000)}/${growth.enemyHits.ageOf(1001)}`;
  check(afterGrowth === `0/${NO_EVENT_AGE}`, 'A6 …после роста: то же окно с одним более старым попаданием (тик 90) при том же тике снапшота — включение тика 100 стоит, врагу без событий в окне возраст не выдаётся', afterGrowth);
  const standalone = new EnemyHitIndex();
  standalone.set(-5, 3);
  standalone.set(0, 4);
  check(`${standalone.ageOf(-5)}/${standalone.ageOf(0)}/${standalone.ageOf(-2147483648)}` === `3/4/${NO_EVENT_AGE}`, 'A7 индекс и сам по себе: отрицательный и нулевой id допустимы, INT_MIN — признак свободной ячейки');
}

// ============================================================================
console.log('\n== B. Настоящий выстрел «Судьёй»: рейдер вспыхивает на 4 тика ==');
const real = new Sim(20261126, createRaidMap(), 'assault').getSnapshot();
const raider0 = real.entities.find((e) => e.spriteKey === 'raider');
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
/** Позу задаём Ведущему: камера читает players[leadPlayerId] (SUMWOLF-153, ADR-0007 п. 4). */
const withLead = (snap, pose) => ({ ...snap, players: snap.players.map((mate, i) => (i === snap.leadPlayerId ? pose : mate)) });
/** Сцена на коридоре: оперативник в его начале, сущности — по взгляду; журнал — свой. */
const base = withLead({ ...real, tick: 0, projectiles: [] }, LINE_POSE);
const hitEvent = (entityId, tick = 0, seq = 1) => ({ kind: 'enemyHit', tick, seq, playerId: 0, entityId, damage: 5 });

/** Ядро sim (как смоук ИИ): настоящий Рейд, оперативник в начале коридора, рейдер в dist клетках по взгляду. */
function duel(dist, hp) {
  const st = createSimState(20261126, createRaidMap(), 'assault');
  const raider = st.entities.find((e) => e.kind === 'raider');
  st.players[0].x = LINE_POSE.x;
  st.players[0].y = LINE_POSE.y;
  st.players[0].angle = LINE_POSE.angle;
  const at = onLine(dist);
  raider.x = at.x;
  raider.y = at.y;
  raider.angle = LINE_POSE.angle + Math.PI;
  raider.speed = 0;
  raider.ai.wander.ticksLeft = 10 ** 6;
  if (hp !== undefined) raider.hp = hp;
  return { st, raider };
}
/** Стрелять «Судьёй» (слот 2), пока луч не попадёт; снапшот — тик, в котором попадание впервые видно. */
function shoot(dist, hp) {
  const d = duel(dist, hp);
  stepSim(d.st, [{ kind: 'select', slot: 2 }]);
  for (let i = 0; i < 12; i++) stepSim(d.st, []); // смена к «Судье» — 9 тиков
  let snap = null;
  let hit = null;
  let tries = 0;
  while (hit === null && tries < 12) {
    stepSim(d.st, [{ kind: 'fire' }]);
    tries++;
    snap = snapshotOf(d.st);
    hit = snap.events.find((e) => e.kind === 'enemyHit' && e.tick === snap.tick) ?? null;
    if (hit === null) for (let k = 0; k < 26; k++) stepSim(d.st, []); // остыть до следующего выстрела
  }
  return { ...d, snap, hit, tries };
}

const shot = shoot(3);
const target = shot.snap.entities.find((e) => e.id === shot.raider.id);
const DEPTH = 3;
check(shot.hit !== null && shot.hit.entityId === shot.raider.id, 'B0 в настоящом бою «Судья» попал: событие enemyHit в тике попадания, entityId — цель', shot.hit ? `тик ${shot.snap.tick}, урон ${shot.hit.damage}, выстрелов ${shot.tries}` : 'за 12 выстрелов не попал');
check(target !== undefined && target.dead === false && target.hp > 0, 'B0 …цель жива (удар не смертельный)', `hp ${target?.hp}/${target?.maxHp}`);

const frames = [];
for (let age = 0; age <= 4; age++) {
  const f = pair({ ...shot.snap, tick: shot.snap.tick + age });
  frames.push(f);
  console.log(`  возраст ${age}: изменено ${f.lit.length} px, границы ${JSON.stringify(diffBounds(f.withFx, f.without))}, цвета ${colorsOf(f.withFx, f.lit)}`);
}
const flashFrames = frames.slice(0, 4);
check(flashFrames.every((f) => f.lit.length > 0) && frames[4].lit.length === 0, 'B1 вспышка живёт 4 тика: возрасты 0–3 видны, 4 — кадр равен кадру без вспышки', frames.map((f) => f.lit.length).join(' '));
const solid = shaded(P.PELENA4, shade(DEPTH));
check(frames[0].lit.every((i) => frames[0].withFx[i] === solid) && solid !== toPixel(P.PELENA4), 'B2 возраст 0: весь силуэт — сплошной pelena4 с затемнением дистанции 3 (канон §2.8: 1 кадр)', `${colorsOf(frames[0].withFx, frames[0].lit)}; чистый токен ${hex(P.PELENA4)}`);

// Силуэт: пиксели, где рейдер (без вспышки) отличается от кадра без него. Прицел HUD
// рисуется поверх тела — в силуэт не входит, вспышка под ним не видна: так и проверяем.
const noRaider = plain({ ...shot.snap, entities: shot.snap.entities.filter((e) => e.id !== shot.raider.id) });
const body = diffIndices(frames[0].without, noRaider);
const bodySet = new Set(body);
check(flashFrames.every((f) => f.lit.every((i) => bodySet.has(i))), 'B3 вспышка лежит точно на силуэте рейдера: различия — подмножество пикселей тела (прозрачные текселы и кадр вокруг не тронуты)', `${body.length} px тела; вспышка ${flashFrames.map((f) => f.lit.length).join(' ')} px`);
check(frames[0].lit.length >= body.length * 0.9 && frames[0].lit.length <= body.length, 'B3 …и покрывает почти всё тело (остальное — под прицелом HUD)', `${frames[0].lit.length} из ${body.length}`);
check(flashFrames.every((f) => f.lit.every((i) => i < VB * W)), 'B4 статусбар не тронут: различия только в строках 3D-вида');
// Пиксели прицела — те, что HUD рисует внутри тела рейдера: их даёт кадр без оверлея.
game.setOverlay(null);
const noHud = plain(shot.snap);
game.setOverlay(hud);
const b0 = diffBounds(frames[0].without, noRaider);
const hudOverBody = diffIndices(frames[0].without, noHud).filter((i) => {
  const x = i % W;
  const y = (i / W) | 0;
  return x >= b0.minX && x <= b0.maxX && y >= b0.minY && y <= b0.maxY;
});
check(
  hudOverBody.length > 0 && hudOverBody.every((i) => frames[0].withFx[i] === frames[0].without[i]) && hudOverBody.every((i) => bodySet.has(i) === false),
  'B4 прицел HUD — поверх вспышки: пиксели прицела внутри тела не изменились, тело вокруг — вспыхнуло',
  `${hudOverBody.length} px прицела в прямоугольнике тела; центр вида: ${tokenName(pixelToRgb(frames[0].without[80 * W + 160]))}`,
);

// Колормап: различия возрастов 1–3 — только токены семейства «Урон» с затемнением;
// спад дизером — различий всё меньше, между ними проглядывает свой токен тексела.
const mapped = new Set(FAMILY.map((t) => shaded(t, shade(DEPTH))));
const unmapped = flashFrames.slice(1).map((f) => f.lit.filter((i) => !mapped.has(f.withFx[i])).length);
check(unmapped.every((n) => n === 0), 'B5 возрасты 1–3: каждый пиксель различий — токен семейства «Урон» (колормап-вспышка) с затемнением дистанции', unmapped.join(' '));
// Раны раненого (кадр dmg1, SUMWOLF-139) — сами токены семейства «Урон» (кровь: pelena2/pelena3): колормап оставляет их собой, различий нет. Весь прочий силуэт — колормап.
const ownFamily = frames[0].lit.filter((i) => mapped.has(frames[1].without[i])).length;
check(
  ownFamily > 0 && frames[1].lit.length + ownFamily === frames[0].lit.length,
  'B5 …возраст 1: колормап на весь силуэт, кроме текселов, уже лежащих в семействе «Урон» (кровь раненого — сами себе ближайший токен)',
  `${frames[1].lit.length} + ${ownFamily} из ${frames[0].lit.length}`,
);
check(frames[1].lit.length > frames[2].lit.length && frames[2].lit.length > frames[3].lit.length && frames[3].lit.length > 0, 'B5 …возрасты 2 и 3: доля колормапа падает (2/3 → 1/3), между текселами — свой токен', frames.slice(1, 4).map((f) => f.lit.length).join(' > '));
const mid = new Set(frames[2].lit);
check(frames[3].lit.every((i) => mid.has(i)) && frames[2].lit.every((i) => frames[1].lit.includes(i)), 'B5 …различия позднего возраста — подмножество раннего: спад, а не переливание');
const age1Tokens = new Set(frames[1].lit.map((i) => pixelToRgb(frames[1].withFx[i])));
check(frames[1].withFx[frames[1].lit[0]] !== frames[0].withFx[frames[1].lit[0]] && age1Tokens.size >= 3, 'B5 …возраст 1 — монохром семейства с деталью (не менее трёх его токенов)', `${age1Tokens.size} токенов`);

// Чистая функция снапшота: рендер с историей и только что созданный дают тот же кадр.
{
  const fresh = newGame();
  fresh.game.draw({ ...shot.snap, tick: shot.snap.tick + 1 });
  check(frames[1].withFx.every((v, i) => v === shown(fresh.state)[i]), 'B6 свежий рендер (без истории за кадром) → тот же кадр со вспышкой: прошлого кадра в эффекте нет');
  // Порядок кадров: после кадра без вспышки (возраст 4) — вспышка; после вспышки — без неё.
  game.draw({ ...shot.snap, tick: shot.snap.tick + 4 });
  check(frameOf(shot.snap).every((v, i) => v === frames[0].withFx[i]), 'B6 …после кадра без вспышки — та же вспышка (те же байты в кадре)');
  const noHits = pair({ ...shot.snap, events: shot.snap.events.filter((e) => e.kind !== 'enemyHit') });
  check(noHits.lit.length === 0, 'B6 …после вспышки — кадр без событий enemyHit: признак не зависает, кадр равен кадру без вспышки');
}

// Смертельный удар вспыхивает как любой: смерть и попадание приходят в одном
// тике, и без вспышки одновыстрельное оружие не даёт отклика вовсе.
const kill = shoot(3, 1);
const killFrames = [];
{
  // Убитый (dead, animPhase 1) рисуется трупом (SUMWOLF-139): вспышка возраста 0 — сплошной силуэт уже трупа.
  const deadSnap = { ...shot.snap, entities: shot.snap.entities.map((e) => (e.id === shot.raider.id ? { ...e, dead: true, anim: 'death', animPhase: 1 } : e)) };
  const dead = pair(deadSnap);
  const corpseBody = diffIndices(dead.without, plain({ ...deadSnap, entities: deadSnap.entities.filter((e) => e.id !== shot.raider.id) }));
  const corpseSet = new Set(corpseBody);
  // Труп лежит: силуэт шире и ниже стоящего — пикселей в нём даже больше, чем в живом.
  const offLiving = corpseBody.filter((i) => !bodySet.has(i)).length;
  check(
    dead.lit.length > 0 &&
      dead.lit.every((i) => corpseSet.has(i)) &&
      dead.lit.length >= corpseBody.length * 0.9 &&
      offLiving > corpseBody.length * 0.25,
    'B7 убитый (dead = true, animPhase 1) с попаданием возраста 0 вспыхивает сплошным силуэтом — уже силуэтом трупа (кадры смерти, SUMWOLF-139), а не стоящего живого',
    `труп ${dead.lit.length} px из ${corpseBody.length}, вне силуэта живого ${offLiving}; живой ${frames[0].lit.length} px`,
  );
  const corpse = kill.snap.entities.find((e) => e.id === kill.raider.id);
  check(kill.hit !== null && corpse?.dead === true && corpse.anim === 'death', 'B7 настоящий смертельный удар: enemyHit и death в одном тике', kill.hit ? `тик ${kill.snap.tick}, урон ${kill.hit.damage}` : 'не попал');
  for (let age = 0; age <= 4; age++) killFrames.push(pair({ ...kill.snap, tick: kill.snap.tick + age }));
  check(killFrames.slice(0, 4).every((f) => f.lit.length > 0) && killFrames[4].lit.length === 0, 'B7 …смертельный удар вспыхивает те же 4 тика: возрасты 0–3 видны, 4 — кадр без вспышки', killFrames.map((f) => f.lit.length).join(' '));
}

// Заглушка-ошибка, стена и ближний спрайт.
{
  const unknownEntity = { ...raider0, ...onLine(3), spriteKey: 'no-such-key' };
  const unknown = pair({ ...base, entities: [unknownEntity], events: [hitEvent(raider0.id)] });
  const stub = diffIndices(plain({ ...base, entities: [unknownEntity] }), plain({ ...base, entities: [] }));
  check(unknown.lit.length === 0 && stub.length > 0, 'B8 сущность с незнакомым ключом и попаданием: заглушка-ошибка на месте и без вспышки — шахматка переживает эффект (§2.8)', `${stub.length} px заглушки`);
}
{
  const asciiMap = (rows) => ({ width: rows[0].length, height: rows.length, cells: rows.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : 0))), zones: [] });
  const walled = asciiMap(['#######', '#..#..#', '#######']);
  const open = asciiMap(['#######', '#.....#', '#######']);
  const enemy = { ...raider0, x: 5.5, y: 1.5 };
  const pose = { ...leadOf(real), x: 1.5, y: 1.5, angle: 0 };
  const hidden = pair(withLead({ ...base, map: walled, doors: [], entities: [enemy], events: [hitEvent(raider0.id)] }, pose));
  const seen = pair(withLead({ ...base, map: open, doors: [], entities: [enemy], events: [hitEvent(raider0.id)] }, pose));
  check(hidden.lit.length === 0 && seen.lit.length > 0, 'B9 за стеной вспышка не видна (обрезка о z-буфер), в открытом коридоре — видна', `${hidden.lit.length} / ${seen.lit.length} px`);
}
{
  const front = { ...raider0, ...onLine(2) };
  const back = { ...raider0, id: raider0.id + 800, ...onLine(3) };
  const both = pair({ ...base, entities: [front, back], events: [hitEvent(back.id)] });
  const frontOnly = plain({ ...base, entities: [front] });
  const covered = both.lit.filter((i) => both.without[i] === frontOnly[i]).length;
  check(both.lit.length > 0 && covered === 0, 'B10 вспышка дальнего рейдера не пробивает ближний: изменились только пиксели, где дальний был виден', `${both.lit.length} px вспышки, ${covered} px под ближним`);
}

// ============================================================================
console.log('\n== C. Порядок кадра: вспышка — до каймы «Урона» и Деградации ==');
const close = pair({ ...base, entities: [{ ...raider0, ...onLine(0.8) }], events: [hitEvent(raider0.id)] });
{
  const b = diffBounds(close.withFx, close.without);
  console.log(`  рейдер в упор (0.8 кл): изменено ${close.lit.length} px, границы ${JSON.stringify(b)}`);
  check(b !== null && b.minY <= VY + 13 && b.maxY >= VB - 13, 'C0 контроль сцены: спрайт в упор доходит до полос каймы и Пелены у верхнего и нижнего краёв вида', b ? `${b.minY}..${b.maxY}` : '');
  const maxSeq = Math.max(0, ...(real.events ?? []).map((e) => e.seq));
  const ringed = pair({
    ...base,
    entities: [{ ...raider0, ...onLine(0.8) }],
    // hpLost ≥ 1: кайма «Урона» (ADR-0004 п. 19); hpLost 0 зажёг бы «Щит Сил».
    events: [hitEvent(raider0.id, 0, 1), { kind: 'playerHit', tick: 0, seq: maxSeq + 2, playerId: 0, damage: 5, hpLost: 5, fromX: LINE_POSE.x, fromY: LINE_POSE.y - 1 }],
  });
  let covered = 0;
  let total = 0;
  // Сплошные внешние ряды каймы — две строки за отступом 12 px у верхнего края и две перед ним у нижнего
  // (fx.mjs B: плотность 1 у внешней границы, к центру реже).
  for (const rows of [[VY + 12, VY + 13], [VB - 14, VB - 13]]) {
    for (let y = rows[0]; y <= rows[1]; y++) for (let x = b.minX; x <= b.maxX; x++) {
      const i = y * W + x;
      if (close.withFx[i] === close.without[i]) continue; // здесь спрайта нет — кайма ни при чём
      total++;
      if (ringed.withFx[i] === ringed.without[i]) covered++;
    }
  }
  check(total > 0 && covered === total, 'C1 кайма «Урона» ложится поверх вспышки: в сплошном ряду каймы кадр со вспышкой равен кадру без неё', `${covered} из ${total} px`);
  const low = pair({ ...base, timerRemainMs: Math.round(base.timerTotalMs * 0.02), entities: [{ ...raider0, ...onLine(0.8) }], events: [hitEvent(raider0.id)] });
  const plainLit = new Set(close.lit);
  check(low.lit.length < close.lit.length && low.lit.every((i) => plainLit.has(i)), 'C2 Деградация (остаток 2 %) ложится поверх вспышки: различия только сжимаются, новых нет', `${low.lit.length} из ${close.lit.length} px`);
}

// ============================================================================
console.log('\n== D. Бюджет кадра ==');
{
  const ev = (kind, tick, seq, extra = {}) => ({ kind, tick, seq, playerId: 0, ...extra });
  // Окно журнала тяжёлого боя: 20 выстрелов, 10 ударов по оперативнику, 40 попаданий по врагам вне взгляда.
  const offscreen = real.entities.filter((e) => e !== raider0 && e.kind !== 'item').slice(0, 8);
  const busyWindow = [];
  let seq = 1;
  for (let i = 0; i < 10; i++) {
    busyWindow.push(ev('playerShot', 100 - i, seq++, { weaponId: 'shkval' }));
    busyWindow.push(ev('playerShot', 100 - i - 1, seq++, { weaponId: 'shkval' }));
    busyWindow.push(ev('playerHit', 100 - i, seq++, { damage: 3, hpLost: 3, fromX: LINE_POSE.x, fromY: LINE_POSE.y + 1 }));
    for (let k = 0; k < 4; k++) busyWindow.push(ev('enemyHit', 100 - i, seq++, { entityId: offscreen[k % offscreen.length].id, damage: 5 }));
  }
  const quiet = { ...base, tick: 100, entities: [{ ...raider0, ...onLine(3) }], events: [] };
  const busy = { ...quiet, events: busyWindow };
  const busyNoHits = { ...quiet, events: busyWindow.filter((e) => e.kind !== 'enemyHit') };
  const flashing = { ...quiet, events: [...busyWindow, hitEvent(raider0.id, 100, seq)] };
  const near = { ...quiet, entities: [{ ...raider0, ...onLine(0.8) }], events: [hitEvent(raider0.id, 100, seq)] };
  const crowd = {
    ...quiet,
    entities: Array.from({ length: 24 }, (_, i) => ({ ...raider0, id: 900 + i, x: LINE_POSE.x + 0.25 + (i % 6) * 0.25, y: LINE_POSE.y - 0.3 + Math.floor(i / 6) * 0.2 })),
    events: Array.from({ length: 24 }, (_, i) => hitEvent(900 + i, 100, 5000 + i)),
  };
  const sr = game.raycaster.sprites;
  const run = (snap, n) => {
    for (let i = 0; i < n; i++) game.draw(snap);
  };
  /** Медиана времени кадра, мкс: 9 прогонов по 400 кадров после прогрева тем же замыканием. */
  const usPerFrame = (snap) => {
    run(snap, 1500);
    const samples = [];
    for (let r = 0; r < 9; r++) {
      const t0 = performance.now();
      run(snap, 400);
      samples.push(((performance.now() - t0) / 400) * 1000);
    }
    return samples.sort((a, b) => a - b)[4];
  };
  /** Парная разность двух блоков, мкс/кадр: блоки чередуются в одном процессе — шум машины вычитается. */
  const paired = (blockA, blockB) => {
    const diffs = [];
    for (let r = 0; r < 21; r++) {
      diffs.push(blockA() - blockB());
    }
    return diffs.sort((x, y) => x - y)[10];
  };
  /** Блок замера: время 200 кадров снапшота, мкс/кадр; withFlash = false — с выключенной вспышкой попадания. */
  const block = (snap, withFlash = true) => {
    const baked = sr.flash;
    const measure = () => {
      if (!withFlash) sr.flash = null;
      const t0 = performance.now();
      run(snap, 200);
      const us = ((performance.now() - t0) / 200) * 1000;
      sr.flash = baked;
      return us;
    };
    run(snap, 600); // прогрев — тем же состоянием, что и замер
    sr.flash = baked;
    return measure;
  };
  const quietUs = usPerFrame(quiet);
  const indexUs = paired(block(busy), block(busyNoHits));
  const flashUs = paired(block(flashing), block(flashing, false));
  const nearUs = paired(block(near), block(near, false));
  const crowdUs = paired(block(crowd), block(crowd, false));
  const sign = (v) => (v >= 0 ? '+' : '');
  console.log(`  кадр без событий боя: ${quietUs.toFixed(1)} мкс`);
  console.log(`  + окно 70 событий, из них 40 enemyHit по врагам вне взгляда: ${sign(indexUs)}${indexUs.toFixed(1)} мкс`);
  console.log(`  + вспышка: 1 рейдер в 3 кл ${sign(flashUs)}${flashUs.toFixed(1)} мкс; в упор (0.8 кл) ${sign(nearUs)}${nearUs.toFixed(1)} мкс; 24 перекрывающихся ${sign(crowdUs)}${crowdUs.toFixed(1)} мкс`);
  check(quietUs < 4000, 'D0 кадр настоящего Рейда с HUD — далеко в бюджете (16.7 мс)', `${quietUs.toFixed(0)} мкс`);
  check(Math.abs(indexUs) < 25, 'D1 журнал с попаданиями по врагам вне взгляда (индекс + признак спрайтов) — в пределах шума замера', `${sign(indexUs)}${indexUs.toFixed(1)} мкс`);
  check(flashUs < 40 && nearUs < 60, 'D2 вспышка одного врага — в пределах шума: тот же цикл спрайта, второго прохода нет', `${sign(flashUs)}${flashUs.toFixed(1)} / ${sign(nearUs)}${nearUs.toFixed(1)} мкс`);
  check(crowdUs < 250, 'D3 24 перекрывающихся вспышки — доли процента бюджета кадра (16.7 мс)', `${sign(crowdUs)}${crowdUs.toFixed(1)} мкс`);
}

// ============================================================================
console.log('\n== E. Ход смены ствола в руках (weaponSwitchProgress, SUMWOLF-66/110) ==');
{
  // Сим-контракт (ADR-0004 п. 21): поле есть только пока смена идёт — доли 0..1,
  // единицы не бывает; ствол поднят и готов — поля нет. Команда, обработанная на
  // тике T, видна в снапшоте T+1, поэтому нуль в снапшотах не показывается — ход
  // начинается с 1/N. Смена «Судья» ↔ клинок — пистолетный шаг, 9 тиков.
  const EPS = 1e-9;
  const st = createSimState(20261126, createRaidMap(), 'assault');
  const calm = snapshotOf(st);
  const calmLead = leadOf(calm);
  check(calmLead.weaponSwitchProgress === undefined, 'E0 ствол в руках и смены не было: поля в снапшоте нет', `${calmLead.weaponId}`);
  stepSim(st, [{ kind: 'select', slot: 1 }]); // «Судья» → клинок
  const ticks = [snapshotOf(st)];
  for (let i = 0; i < 12; i++) {
    stepSim(st, []);
    ticks.push(snapshotOf(st));
  }
  const row = (snap) => {
    const lead = leadOf(snap);
    return { tick: snap.tick, id: lead.weaponId, p: lead.weaponSwitchProgress };
  };
  const ticksRow = ticks.map(row);
  console.log(`  тики смены: ${ticksRow.map((t) => `t${t.tick} ${t.p === undefined ? '—' : t.p.toFixed(3)}`).join(' ')}`);
  const firstAt = ticksRow.findIndex((t) => t.p !== undefined);
  const run = [];
  for (let i = firstAt; i < ticksRow.length && ticksRow[i].p !== undefined; i++) run.push(ticksRow[i]);
  const rest = ticksRow.slice(firstAt + run.length);
  check(firstAt === 0 && run.length === 8 && rest.length > 0 && rest.every((t) => t.p === undefined), 'E1 поле живёт ровно смену: восемь кадров с ходом (1/9 … 8/9), с тика готовности поля нет и не возвращается', `кадры с полем ${run.map((t) => t.tick).join(', ')}; готовность на тике ${rest[0]?.tick}`);
  check(calmLead.weaponId === 'judge' && run[0].id === 'knife', 'E0 …команда select сменила ствол: «Судья» → клинок, поле появилось вместе со сменой', `${calmLead.weaponId} → ${run[0].id}`);
  check(run.every((t) => t.p > 0 && t.p < 1) && run.every((t, i) => i === 0 || t.p > run[i - 1].p), 'E2 ход монотонно растёт внутри 0..1: единицы в снапшоте не бывает', run.map((t) => t.p.toFixed(2)).join(' → '));
  // Доли считаются как 1 − остаток/итого — сравнение с шагом хода по EPS (не ===: погрешность double).
  check(Math.abs(run[0].p - 1 / 9) < EPS && Math.abs(run[run.length - 1].p - 8 / 9) < EPS, 'E2 …границы хода: начинается с 1/N (команда видна в снапшоте T+1), последнее видимое — (N−1)/N', `${run[0].p.toFixed(3)} … ${run[run.length - 1].p.toFixed(3)}`);
  // Повторная смена во время идущей — ход начинается с нуля: switchStartTick ставится заново.
  const again = createSimState(20261126, createRaidMap(), 'assault');
  stepSim(again, [{ kind: 'select', slot: 1 }]);
  for (let i = 0; i < 3; i++) stepSim(again, []); // смена в разгаре: ход 4/9
  const before = leadOf(snapshotOf(again));
  stepSim(again, [{ kind: 'select', slot: 2 }]); // назад на «Судью», не дожидаясь готовности
  const restarted = leadOf(snapshotOf(again));
  console.log(`  перезапуск смены: ${before.weaponId} ${before.weaponSwitchProgress?.toFixed(3)} → ${restarted.weaponId} ${restarted.weaponSwitchProgress?.toFixed(3)}`);
  check(
    Math.abs(before.weaponSwitchProgress - 4 / 9) < EPS && Math.abs(restarted.weaponSwitchProgress - 1 / 9) < EPS && restarted.weaponId === 'judge',
    'E3 повторная смена в разгаре прежней: ход начинается с нуля (1/9 против 4/9), ствол в руках — новый',
    `${before.weaponSwitchProgress?.toFixed(3)} → ${restarted.weaponSwitchProgress?.toFixed(3)}`,
  );
}

// ============================================================================
console.log('\n== F. Предел 2,5 Гц на врага (§2.8 v1.4): под автоматическим огнём вспышка не стробирует ==');
let rate = null;
{
  const REPEAT = 24; // предел сборщика (HIT_FLASH_REPEAT_TICKS): тиков между включениями на одном враге
  const LIFE = 4; // жизнь вспышки сборщика (HIT_FLASH_STYLE.ticks)
  const limited = createCombatAges(REPEAT);
  const free = createCombatAges(); // предел не задан — вспышку перезапускает каждое попадание
  const ev = (kind, tick, seq, extra = {}) => ({ kind, tick, seq, playerId: 0, ...extra });
  const hit = (entityId, tick, seq) => ev('enemyHit', tick, seq, { entityId, damage: 5 });
  const ageAt = (out, events, tick, lethal = false) => {
    scanCombatAges(events, tick, undefined, out);
    return out.enemyHits.ageOf(3, lethal);
  };
  // Автомат: попадание каждые 5 тиков (10 в секунду). Окно журнала — последние 60 тиков.
  const HITS = [];
  for (let t = 0; t < 180; t += 5) HITS.push(t);
  const windowAt = (tick) => HITS.filter((t) => t > tick - 60 && t <= tick).map((t, i) => hit(3, t, i + 1));
  /** Тики включения вспышки: тик снапшота, где вспышка видна, минус её возраст. */
  const startsOf = (out) => {
    const starts = [];
    for (let tick = 0; tick < 180; tick++) {
      const age = ageAt(out, windowAt(tick), tick);
      if (age >= LIFE) continue;
      const start = tick - age;
      if (starts[starts.length - 1] !== start) starts.push(start);
    }
    return starts;
  };
  /** Максимум включений в любых 60 тиках подряд. */
  const maxInSecond = (starts) => Math.max(0, ...starts.map((s) => starts.filter((t) => t >= s && t < s + 60).length));
  const limitedStarts = startsOf(limited);
  const freeStarts = startsOf(free);
  console.log(`  попадания каждые 5 тиков, 180 тиков (${HITS.length} попаданий): включений без предела ${freeStarts.length}, с пределом ${limitedStarts.length}`);
  console.log(`  включения с пределом, тики: ${limitedStarts.join(', ')}`);
  check(
    limitedStarts.length > 1 &&
      limitedStarts.slice(1).every((s, i) => s - limitedStarts[i] >= REPEAT) &&
      freeStarts.length > limitedStarts.length * 3,
    'F1 индекс с пределом: вспышка включается не раньше чем через 24 тика после предыдущей — при 10 попаданиях/с включений более чем втрое меньше, чем без предела',
    `${limitedStarts.join(' ')}; без предела ${freeStarts.length}`,
  );
  check(maxInSecond(limitedStarts) <= 3, 'F2 …ни в одной секунде (60 тиков) больше трёх включений — предел «три вспышки» (WCAG 2.3.1)', `максимум ${maxInSecond(limitedStarts)} в 60 тиках`);
  const edge24 = ageAt(limited, [hit(3, 0, 1), hit(3, 24, 2)], 24);
  const edge23 = ageAt(limited, [hit(3, 0, 1), hit(3, 23, 2)], 23);
  check(edge24 === 0 && edge23 === 23, 'F3 граница: попадание ровно через 24 тика включает вспышку, через 23 — нет (стоит прежняя)', `${edge24} / ${edge23}`);
  const held = ageAt(limited, [hit(3, 0, 1), hit(3, 10, 2)], 12);
  const fresh = ageAt(limited, [hit(3, 0, 1), hit(3, 10, 2)], 12, true);
  check(held === 12 && fresh === 2, 'F4 попадание раньше предела вспышку не начинает: возраст — от включившего попадания (12), свежего — 2', `${held} / ${fresh}`);
  // Смертельный удар вспыхивает всегда: убитому адаптер спрашивает возраст свежего попадания.
  scanCombatAges([hit(raider0.id, 0, 1), hit(raider0.id, 10, 2)], 12, undefined, limited);
  const corpse = game.world.sprites([{ ...raider0, dead: true }], undefined, limited.enemyHits)[0].flashAge;
  const alive = game.world.sprites([raider0], undefined, limited.enemyHits)[0].flashAge;
  check(alive === 12 && corpse === 2, 'F5 смертельный удар вспыхивает всегда: убитому — возраст свежего попадания (2), живому — включившего (12, вспышки нет)', `${corpse} / ${alive}`);
  scanCombatAges([hit(raider0.id, 0, 1), hit(raider0.id, 10, 2)], 30, undefined, limited);
  const oldCorpse = game.world.sprites([{ ...raider0, dead: true }], undefined, limited.enemyHits)[0].flashAge;
  check(oldCorpse === 20, 'F5 …труп без свежего попадания не вспыхивает: возраст 20 — за жизнью вспышки', `${oldCorpse}`);
  const pellet = [1, 2, 3, 4, 5].map((seq) => hit(3, 0, seq));
  check(ageAt(limited, pellet, 0) === 0 && ageAt(limited, [...pellet, hit(3, 23, 6)], 23) === 23, 'F6 дробь: пять событий одного тика — одно включение; предел считают от тика включения, не от числа событий');
  // Рост индекса с пределом: 500 врагов, по два попадания с интервалом 10 тиков — включило первое.
  const many = new EnemyHitIndex(REPEAT);
  // Запись собрана руками (свой индекс врагов), поэтому поля Силового поля (SUMWOLF-81) — тоже руками.
  const manyOut = { shotAge: NO_EVENT_AGE, shotStyle: NO_FLASH_STYLE, hitAge: NO_EVENT_AGE, enemyHits: many, fieldHits: new EnemyHitIndex(REPEAT), fieldDecays: new FieldDecayList() };
  const manyEvents = [];
  for (let i = 0; i < 500; i++) {
    manyEvents.push(hit(1000 + i, 100 - (i % 50), i * 2 + 1));
    manyEvents.push(hit(1000 + i, 110 - (i % 50), i * 2 + 2));
  }
  scanCombatAges(manyEvents, 120, undefined, manyOut);
  let manyOk = 0;
  for (let i = 0; i < 500; i++) {
    if (many.ageOf(1000 + i) === 20 + (i % 50) && many.ageOf(1000 + i, true) === 10 + (i % 50)) manyOk++;
  }
  check(manyOk === 500, 'F7 500 врагов за окно: индекс вырос, предел и свежее попадание пережили перенос', `${manyOk}/500`);
  check(ageAt(free, [hit(3, 0, 1), hit(3, 10, 2)], 12) === 2, 'F8 предел не задан (createCombatAges() без аргумента): вспышку перезапускает каждое попадание — как прежде');
  // Новый Рейд: тик снапшота пошёл назад — цепочка включений забыта, иначе тики прошлого Рейда глушли бы вспышки нового.
  const raidAge = ageAt(limited, [hit(3, 40000, 1), hit(3, 40010, 2)], 40012);
  const newRaid = ageAt(limited, [hit(3, 5, 1)], 5);
  check(raidAge === 12 && newRaid === 0, 'F11 новый Рейд (тик снапшота пошёл назад): цепочка включений забыта — первое попадание вспыхивает', `${raidAge} / ${newRaid}`);
  const paused = ageAt(limited, [hit(3, 5, 1), hit(3, 15, 2)], 17);
  const pausedAgain = ageAt(limited, [hit(3, 5, 1), hit(3, 15, 2)], 17);
  check(paused === 12 && pausedAgain === 12, 'F12 повторный кадр с тем же тиком (пауза): то же окно даёт тот же возраст — цепочка идемпотентна', `${paused} / ${pausedAgain}`);

  // Настоящий огонь: «Шквал» Разведчика (автомат, 10 выстрелов/с) по рейдеру в 3 клетках; hp цели поднят.
  const d = createSimState(20261126, createRaidMap(), 'scout');
  const target = d.entities.find((e) => e.kind === 'raider');
  d.players[0].x = LINE_POSE.x;
  d.players[0].y = LINE_POSE.y;
  d.players[0].angle = LINE_POSE.angle;
  const at = onLine(3);
  target.x = at.x;
  target.y = at.y;
  target.angle = LINE_POSE.angle + Math.PI;
  target.speed = 0;
  target.ai.wander.ticksLeft = 10 ** 6;
  target.hp = 10 ** 6;
  stepSim(d, [{ kind: 'select', slot: 3 }]);
  for (let i = 0; i < 30; i++) stepSim(d, []); // ствол поднят после смены
  const firing = newGame();
  const srFiring = firing.game.raycaster.sprites;
  const frames = [];
  const ticks = [];
  for (let n = 0; n < 180; n++) {
    stepSim(d, [{ kind: 'trigger', held: true }]);
    const snap = snapshotOf(d);
    firing.game.draw(snap);
    const age = firing.game.combat.enemyHits.ageOf(target.id);
    const hitNow = snap.events.some((e) => e.kind === 'enemyHit' && e.entityId === target.id && e.tick === snap.tick);
    ticks.push({ snap, hit: hitNow, age, visible: age < LIFE });
    if (n < 72) frames.push(copy(shown(firing.state)));
  }
  const realStarts = [];
  ticks.forEach((t, n) => {
    if (!t.visible || n === 0 || ticks[n - 1].visible) return;
    realStarts.push(t.snap.tick - t.age);
  });
  const hitTicks = ticks.filter((t) => t.hit).length;
  const suppressed = ticks.filter((t) => t.hit && !t.visible).length;
  const line = (pick) => ticks.map((t) => (pick(t) ? '#' : '.')).join('');
  const gaps = realStarts.slice(1).map((s, i) => s - realStarts[i]);
  console.log(`  «Шквал» из настоящего Sim, 180 тиков: попаданий ${hitTicks}, из них без вспышки ${suppressed}; включений ${realStarts.length}, интервалы ${gaps.join(', ')}`);
  console.log(`  попадание  ${line((t) => t.hit)}`);
  console.log(`  вспышка    ${line((t) => t.visible)}`);
  check(hitTicks >= 20 && suppressed > hitTicks / 2, 'F9 настоящий автоматический огонь: попаданий не меньше 20, больше половины прошло без вспышки', `${hitTicks} попаданий, ${suppressed} без вспышки`);
  check(
    realStarts.length >= 4 && gaps.every((g) => g >= REPEAT) && maxInSecond(realStarts) <= 3,
    'F9 …включения не чаще 2,5 Гц: интервалы не меньше 24 тиков, в любой секунде не больше трёх',
    gaps.join(' '),
  );
  // Кадр в тик попадания без включения равен кадру с выключенной вспышкой; в тик включения — нет.
  const plainNow = (t) => {
    const baked = srFiring.flash;
    srFiring.flash = null;
    firing.game.draw(t.snap);
    const px = copy(shown(firing.state));
    srFiring.flash = baked;
    firing.game.draw(t.snap); // кадр и состояние рендера — как показано
    return px;
  };
  const first72 = ticks.slice(0, 72);
  const silentAt = first72.findIndex((t) => t.hit && !t.visible);
  const litAt = first72.findIndex((t) => t.hit && t.visible);
  let silentSame = false;
  let litDiffers = false;
  if (silentAt >= 0 && litAt >= 0) {
    const silentPlain = plainNow(first72[silentAt]);
    const litPlain = plainNow(first72[litAt]);
    silentSame = frames[silentAt].every((v, i) => v === silentPlain[i]);
    litDiffers = frames[litAt].some((v, i) => v !== litPlain[i]);
  }
  check(silentSame && litDiffers, 'F10 …в тик попадания без включения кадр равен кадру с выключенной вспышкой; в тик включения вспышка в кадре есть', `тики ${first72[silentAt]?.snap.tick} / ${first72[litAt]?.snap.tick}`);
  rate = { frames, ticks: first72 };
}

// ============================================================================
console.log('\n== G. Reduced motion (DESIGN.md §5.5): вспышка попадания не остывает — сразу колормап, без сплошного силуэта ==');
let reducedFrames = null;
{
  game.onMotionChange({ matches: true }); // настройка пришла событием — тот же путь, что в браузере
  const rm = [0, 1, 2, 3, 4].map((age) => pair({ ...shot.snap, tick: shot.snap.tick + age }));
  const age1 = frames[1]; // обычный возраст 1: колормап на весь силуэт
  const sameAsAge1 = (f) => f.lit.length === age1.lit.length && f.lit.every((v, k) => v === age1.lit[k]) && f.lit.every((i, k) => f.withFx[i] === age1.withFx[age1.lit[k]]);
  console.log(`  возрасты 0–4: ${rm.map((f) => `${f.lit.length} px ${colorsOf(f.withFx, f.lit)}`).join(' | ')}`);
  check(rm.slice(0, 4).every(sameAsAge1) && rm[4].lit.length === 0, 'G1 возрасты 0–3 — один и тот же кадр, равный обычному возрасту 1 (колормап на весь силуэт); возраст 4 — вспышки нет', rm.map((f) => f.lit.length).join(' / '));
  const solidNow = rm[0].lit.filter((i) => rm[0].withFx[i] === solid).length;
  check(solidNow < rm[0].lit.length && solidNow > 0 && frames[0].lit.every((i) => frames[0].withFx[i] === solid), 'G2 возраст 0 без сплошного силуэта: сразу колормап — светлые текселы уходят в pelena4, прочие в свои токены семейства (обычный возраст 0 — весь силуэт одним токеном)', `${solidNow} px в pelena4 из ${rm[0].lit.length}`);
  const rmKill = [0, 3, 4].map((age) => pair({ ...kill.snap, tick: kill.snap.tick + age }));
  const killAge1 = killFrames[1];
  check(
    rmKill.slice(0, 2).every((f) => f.lit.length === killAge1.lit.length && f.lit.every((v, k) => v === killAge1.lit[k])) && rmKill[2].lit.length === 0,
    'G3 смертельный удар — то же правило: без силуэта, вся жизнь одним кадром',
    rmKill.map((f) => f.lit.length).join(' / '),
  );
  reducedFrames = { rm, rmKill };
  game.onMotionChange({ matches: false });
  const back = pair(shot.snap);
  check(back.lit.length === frames[0].lit.length && back.lit.every((i) => back.withFx[i] === solid), 'G4 настройка снята — вспышка остывает как прежде: возраст 0 — сплошной силуэт');
}

// ============================================================================
console.log('\n== H. Дампы для арт-директора ==');
const rgb = (pixels) => rgbFrame(pixels, pixelToRgb);
const rectAround = (bounds, pad) => ({
  x0: Math.max(0, bounds.minX - pad),
  x1: Math.min(W, bounds.maxX + pad + 1),
  y0: Math.max(0, bounds.minY - pad),
  y1: Math.min(VB, bounds.maxY + pad + 1),
});
/** Вырезки в одну сетку (writeSheet кладёт кадры в один ряд). */
function grid(frames, cols) {
  const fw = frames[0].width;
  const fh = frames[0].height;
  const rows = Math.ceil(frames.length / cols);
  const gap = 4;
  const width = cols * fw + (cols - 1) * gap;
  const height = rows * fh + (rows - 1) * gap;
  const pixels = new Uint32Array(width * height).fill(P.G2); // фон между кадрами — токен g2 «П-32»
  for (let n = 0; n < frames.length; n++) {
    const cx = (n % cols) * (fw + gap);
    const cy = Math.floor(n / cols) * (fh + gap);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) pixels[(cy + y) * width + cx + x] = frames[n].pixels[y * fw + x];
  }
  return { width, height, pixels };
}
/** Прямоугольник сущности в сцене: где она отличается от пустой сцены. */
function boundsIn(scene) {
  const empty = plain({ ...scene, entities: [] });
  return diffBounds(plain(scene), empty);
}
/** Общий прямоугольник групп сцен (объединение с отступом): вырезки одной сетки — одного размера. */
const unionRect = (bounds, pad) =>
  rectAround(
    bounds.reduce((u, b) => ({ minX: Math.min(u.minX, b.minX), maxX: Math.max(u.maxX, b.maxX), minY: Math.min(u.minY, b.minY), maxY: Math.max(u.maxY, b.maxY) })),
    pad,
  );
{
  const f = frames;
  console.log(writeSheet(ROOT, 'fx-hitflash-raider', [rgb(f[4].withFx), ...flashFrames.map((x) => rgb(x.withFx))], 2), '— без вспышки (возраст 4), затем возрасты 0..3');
  const r = rectAround(diffBounds(f[0].withFx, f[0].without), 24);
  console.log(writeSheet(ROOT, 'fx-hitflash-raider-zoom', [rgb(f[0].without), ...flashFrames.map((x) => rgb(x.withFx))].map((x) => crop(x, r, 5)), 1), '— без вспышки, затем возрасты 0..3');
}
{
  // Все враги игры в одном коридоре (глубина 2): без вспышки и по возрастам 0..3.
  const scenes = ['raider', 'soldier', 'puppet', 'puppeteer'].map((key) => {
    const enemy = real.entities.find((e) => e.spriteKey === key);
    return { enemy, scene: { ...base, entities: [{ ...enemy, ...onLine(2) }], events: [] } };
  });
  const r = unionRect(scenes.map((s) => boundsIn(s.scene)), 10);
  const cells = [];
  for (const { enemy, scene } of scenes) {
    cells.push(crop(rgb(plain(scene)), r, 3));
    for (let age = 0; age < 4; age++) cells.push(crop(rgb(frameOf({ ...scene, tick: age, events: [hitEvent(enemy.id)] })), r, 3));
  }
  console.log(writeSheet(ROOT, 'fx-hitflash-enemies', [grid(cells, 5)], 1), '— ряды: рейдер, солдат, кукла, Кукловод; без вспышки, затем возрасты 0..3');
}
{
  // Дистанция: 6 и 11 клеток — вспышка затемняется вместе со спрайтом (§2.7).
  const scenes = [6, 11].map((dist) => ({ dist, scene: { ...base, entities: [{ ...raider0, ...onLine(dist) }], events: [] } }));
  const r = unionRect(scenes.map((s) => boundsIn(s.scene)), 14);
  const cells = [];
  for (const { scene } of scenes) {
    cells.push(crop(rgb(plain(scene)), r, 4));
    for (let age = 0; age < 3; age++) cells.push(crop(rgb(frameOf({ ...scene, tick: age, events: [hitEvent(raider0.id)] })), r, 4));
  }
  console.log(writeSheet(ROOT, 'fx-hitflash-distance', [grid(cells, 4)], 1), '— ряды: 6 и 11 клеток; без вспышки, затем возрасты 0..2');
}
{
  // На местах спавна — фон своей зоны: Кукловод в багровом логове (зона C), где
  // колормап «Урона» ближе всего к стенам. Поза — по свободной линии взгляда
  // (расстановка спавнов — данные content, как в wiring-smoke S4/S5).
  const poseAhead = (target, dist) => {
    const cx = Math.floor(target.x);
    const cy = Math.floor(target.y);
    const free = (x, y) =>
      x >= 0 && y >= 0 && x < real.map.width && y < real.map.height && real.map.cells[y * real.map.width + x] === 0 &&
      !real.doors.some((d) => d.x === x && d.y === y && d.state !== 'open');
    // Шаг [dx, dy] идёт ОТ цели к позе, поэтому взгляд — в противоположную сторону.
    for (const [dx, dy, angle] of [[0, -1, Math.PI / 2], [0, 1, -Math.PI / 2], [-1, 0, 0], [1, 0, Math.PI]]) {
      let clear = true;
      for (let i = 1; i <= dist; i++) {
        if (!free(cx + dx * i, cy + dy * i)) {
          clear = false;
          break;
        }
      }
      if (clear) return { ...leadOf(real), x: cx + dx * dist + 0.5, y: cy + dy * dist + 0.5, angle };
    }
    return null;
  };
  const scenes = [];
  const notes = [];
  for (const key of ['puppeteer', 'puppet', 'soldier']) {
    const enemy = real.entities.find((e) => e.spriteKey === key);
    const pose = [3, 2, 4].map((dist) => poseAhead(enemy, dist)).find((p) => p !== null) ?? null;
    if (pose === null) continue;
    scenes.push({ enemy, scene: withLead({ ...base, entities: [enemy], events: [] }, pose) });
    notes.push(`${key} с ${Math.hypot(pose.x - enemy.x, pose.y - enemy.y).toFixed(1)} кл`);
  }
  if (scenes.length > 0) {
    const r = unionRect(scenes.map((s) => boundsIn(s.scene)), 12);
    const cells = [];
    for (const { enemy, scene } of scenes) {
      cells.push(crop(rgb(plain(scene)), r, 3));
      for (let age = 0; age < 4; age++) cells.push(crop(rgb(frameOf({ ...scene, tick: age, events: [hitEvent(enemy.id)] })), r, 3));
    }
    console.log(writeSheet(ROOT, 'fx-hitflash-in-place', [grid(cells, 5)], 1), `— на местах спавна (${notes.join(', ')}); без вспышки, затем возрасты 0..3`);
  }
}
{
  // Смертельный удар («Судья», hp 1): вспышка на кадре смерти — возрасты 0..3, затем
  // кадр без вспышки. Без неё видно падение: убитый рисуется кадром смерти, не живого
  // (SUMWOLF-139).
  const alive = { ...kill.snap, entities: kill.snap.entities.map((e) => (e.id === kill.raider.id ? { ...e, dead: false, anim: 'idle', animPhase: 0 } : e)) };
  const a = plain(alive);
  const b = killFrames[0].without;
  const r = rectAround(diffBounds(killFrames[0].withFx, killFrames[0].without) ?? { minX: 120, maxX: 200, minY: 40, maxY: 130 }, 40);
  console.log(writeSheet(ROOT, 'fx-hitflash-kill', [crop(rgb(a), r, 3), ...killFrames.map((x) => crop(rgb(x.withFx), r, 3))], 3), '— живой до удара; труп в тик смертельного удара: возрасты 0..4');
if (rate) {
  // Плотный огонь: 72 тика по кадру (12 × 6), вырезка вокруг рейдера в 3 клетках по центру взгляда.
  const around = { x0: 116, x1: 204, y0: 44, y1: 132 };
  console.log(writeSheet(ROOT, 'fx-hitflash-rate', [grid(rate.frames.map((px) => crop(rgb(px), around, 2)), 12)], 1), '— «Шквал» по рейдеру: 72 тика подряд (12 × 6), слева направо, сверху вниз');
  // Легенда-таймлайн тех же тиков: pelena4 — вспышка видна, amber — попадание без вспышки, g1 — прочее.
  const strip = { width: 72 * 8, height: 8, pixels: new Uint32Array(72 * 8 * 8) };
  rate.ticks.forEach((t, n) => {
    const token = t.visible ? P.PELENA4 : t.hit ? P.AMBER : P.G1;
    for (let y = 0; y < 8; y++) strip.pixels.fill(token, y * strip.width + n * 8, y * strip.width + n * 8 + 8);
  });
  console.log(writeSheet(ROOT, 'fx-hitflash-rate-timeline', [strip], 3), '— таймлайн тех же 72 тиков: pelena4 — вспышка видна, amber — попадание без вспышки, g1 — прочее');
}
if (reducedFrames) {
  const r = rectAround(diffBounds(reducedFrames.rm[1].withFx, reducedFrames.rm[1].without), 16);
  const cells = [
    crop(rgb(frames[4].withFx), r, 3),
    ...frames.slice(0, 4).map((x) => crop(rgb(x.withFx), r, 3)),
    crop(rgb(reducedFrames.rm[4].withFx), r, 3),
    ...reducedFrames.rm.slice(0, 4).map((x) => crop(rgb(x.withFx), r, 3)),
  ];
  console.log(writeSheet(ROOT, 'fx-hitflash-reduced', [grid(cells, 5)], 1), '— верхний ряд: обычно (без вспышки, затем возрасты 0..3); нижний: reduced motion (то же)');
}
  // Находка SUMWOLF-10 закрыта: тик гибели (animPhase 0 — откинулся) и труп (animPhase 1) — свои силуэты.
  const fallen = plain({ ...kill.snap, entities: kill.snap.entities.map((e) => (e.id === kill.raider.id ? { ...e, animPhase: 1 } : e)) });
  check(
    !a.every((v, i) => v === b[i]) && !a.every((v, i) => v === fallen[i]) && !b.every((v, i) => v === fallen[i]),
    'E0 контроль находки SUMWOLF-10 закрыт (SUMWOLF-139): без вспышки кадр в тик смертельного удара — кадр смерти, не кадр живого; после 4 тиков вспышки гибель видна; труп — третий силуэт',
    `${diffIndices(a, b).length} px живой/откинулся, ${diffIndices(a, fallen).length} px живой/труп, ${diffIndices(b, fallen).length} px откинулся/труп`,
  );
}
finish();
