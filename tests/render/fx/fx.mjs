// SUMWOLF-79/87/110: вспышка выстрела и каймы попадания по оперативнику
// («Щит Сил принимает удар» и «Урон» — по потере HP удара, hpLost) — настоящая
// цепочка Sim → CanvasRenderer.draw (движок → HUD → эффекты кадра).
//   npm run test:fx (tests/render/fx/fx.mjs) — проверки + дампы PNG в tmp/fx-smoke/fx
//
// Метод: «кадр без эффекта» — тот же снапшот тем же рендером (HUD и его состояние
// те же), но эффекты боя подменены пустышкой (белый ящик, как смоук wiring).
// Журнал не трогается: у пустого журнала HUD рисует другое (индикатор направления,
// мигание цели), и различие относилось бы к HUD, а не к эффекту.
import { ROOT, loadBundle } from './lib.mjs';
import { W, H, makeCanvas, shown, copy, diffCount, diffBounds, colorsIn, crop, writeSheet, rgbFrame, check, finish } from './lib.mjs';

const m = await loadBundle('fx');
const {
  CanvasRenderer, frameText, createHudOverlay, Sim, createRaidMap, P, VIEW_3D, pixelToRgb,
  DamageFlash, FrameBuffer, scanCombatAges, createCombatAges, NO_EVENT_AGE, NO_FLASH_STYLE,
  createSimState, snapshotOf, stepSim, killEnemy,
} = m;
const hex = (c) => `0x${c.toString(16).padStart(6, '0')}`;
const TOKEN = new Map(Object.entries(P).map(([k, v]) => [v, k]));
const tokenName = (c) => TOKEN.get(c) ?? hex(c);

const newGame = () => {
  const { canvas, state } = makeCanvas();
  const game = new CanvasRenderer(canvas);
  game.setOverlay(createHudOverlay(frameText));
  return { game, state };
};
const { game, state } = newGame();
const VX = VIEW_3D.x, VY = VIEW_3D.y, VR = VIEW_3D.x + VIEW_3D.width, VB = VIEW_3D.y + VIEW_3D.height; // вид: x 0..319, y 0..159
const CENTER = { x0: 48, x1: 272, y0: 24, y1: 128 }; // неприкосновенный прямоугольник §5.3
const edgeDistance = (x, y) => Math.min(x - VX, VR - 1 - x, y - VY, VB - 1 - y); // до края вида, px
const NOOP = { ticks: 0, draw() {} };

/**
 * Кадр со снапшотом (эффекты боя включены) и тот же кадр с выключенными эффектами.
 * Различия разложены по зонам (статусбар, центр, кромка 12 px) и по токенам.
 */
function pair(snap, game_ = game, state_ = state) {
  const damage = game_.damageFlash;
  const shield = game_.shieldFlash;
  const muzzle = game_.muzzleFlash;
  game_.draw(snap);
  const withFx = copy(shown(state_));
  // Обе каймы: «Урон» и «Щит Сил» зажигаются по потере HP удара (hpLost), и
  // «кадр без эффекта» обязан глушить обе — иначе удар под Щит остался бы в кадре.
  game_.damageFlash = NOOP;
  game_.shieldFlash = NOOP;
  game_.muzzleFlash = NOOP;
  game_.draw(snap);
  const without = copy(shown(state_));
  game_.damageFlash = damage;
  game_.shieldFlash = shield;
  game_.muzzleFlash = muzzle;
  const info = { count: 0, inStatusBar: 0, inCenter: 0, onEdgeStrip: 0, colors: new Map(), lit: [] };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (withFx[i] === without[i]) continue;
      info.count++;
      info.lit.push(i);
      if (y >= VB) info.inStatusBar++;
      if (x >= CENTER.x0 && x < CENTER.x1 && y >= CENTER.y0 && y < CENTER.y1) info.inCenter++;
      if (y < VB && edgeDistance(x, y) < 12) info.onEdgeStrip++;
      const rgb = pixelToRgb(withFx[i]);
      info.colors.set(rgb, (info.colors.get(rgb) ?? 0) + 1);
    }
  }
  info.bounds = diffBounds(withFx, without, 0, H);
  info.colorNames = [...info.colors].map(([c, n]) => `${tokenName(c)}×${n}`).join(' ');
  return { withFx, without, info };
}
const sameLit = (a, b) => a.info.lit.length === b.info.lit.length && a.info.lit.every((v, i) => v === b.info.lit[i]);
const freshFrame = (snap) => {
  const f = newGame();
  f.game.draw(snap);
  return shown(f.state);
};

const raid = (classId) => new Sim(20261126, createRaidMap(), classId);
const step = (sim, n) => { for (let i = 0; i < n; i++) sim.update(1000 / 60); return sim.getSnapshot(); };

console.log('\n== S. Адаптер журнала: scanCombatAges ==');
{
  const out = createCombatAges();
  const ev = (kind, tick, seq, extra = {}) => ({ kind, tick, seq, playerId: 0, ...extra });
  scanCombatAges(undefined, 100, new Map(), out);
  check(out.shotAge === NO_EVENT_AGE && out.hitAge === NO_EVENT_AGE && out.shotStyle === NO_FLASH_STYLE, 'S0 журнала нет (снапшот без events) → событий нет', `${out.shotAge}/${out.shotStyle}/${out.hitAge}`);
  // playerHit — с hpLost: поле контракта обязательно (SUMWOLF-87), сим эмитит его всегда.
  scanCombatAges([ev('playerShot', 97, 1, { weaponId: 'judge' }), ev('enemyHit', 98, 2, { entityId: 3, damage: 5 }), ev('playerShot', 99, 3, { weaponId: 'judge' }), ev('playerHit', 95, 4, { damage: 7, hpLost: 7, fromX: 1, fromY: 1 })], 100, new Map([['judge', 0]]), out);
  check(out.shotAge === 1 && out.shotStyle === 0 && out.hitAge === 5, 'S1 два выстрела и попадание: возраст свежего выстрела 1, стиль по weaponId, возраст попадания 5', `${out.shotAge}/${out.shotStyle}/${out.hitAge}`);
  scanCombatAges([ev('playerShot', 100, 9, { weaponId: 'knife' })], 100, new Map([['judge', 0]]), out);
  check(out.shotAge === 0 && out.shotStyle === NO_FLASH_STYLE && out.hitAge === NO_EVENT_AGE, 'S2 ствол без стиля (нож, незнакомый ствол): событие есть, стиль −1 → вспышки нет; прошлые события не протекают');
  scanCombatAges([ev('playerShot', 101, 9, { weaponId: 'judge' })], 100, new Map([['judge', 0]]), out);
  check(out.shotAge === NO_EVENT_AGE, 'S3 событие из «будущего» (tick > tick снапшота) не показывается');
  scanCombatAges([ev('medkitPicked', 100, 10, { heal: 25 }), ev('bossKilled', 100, 11, { cause: 'damage' })], 100, undefined, out);
  check(out.shotAge === NO_EVENT_AGE && out.hitAge === NO_EVENT_AGE, 'S4 прочие события эффектов не включают; стили не заданы — не падает');
}

console.log('\n== A. Вспышка выстрела: порох («Судья», Штурмовик) ==');
let powder = null;
{
  const sim = raid('assault');
  sim.apply({ kind: 'select', slot: 2 }); // «Судья» — вспышка одна на все пороховые стволы
  let s = step(sim, 30);
  const calm = pair(s);
  check(calm.info.count === 0, 'A0 в окне нет событий боя → эффекты ничего не пишут: кадр равен кадру с выключенными эффектами', `${s.events.length} событий в окне`);
  sim.apply({ kind: 'fire', down: true });
  s = step(sim, 1);
  const shot = s.events.find((e) => e.kind === 'playerShot' && e.tick === s.tick);
  check(shot !== undefined && shot.weaponId === 'judge', 'A0 выстрел «Судьёй»: событие playerShot в снапшоте тика выстрела', shot?.weaponId);
  const powderTokens = new Set([P.G8, P.AMBER_HI, P.AMBER]);
  const frames = [];
  for (let age = 0; age < 5; age++) {
    const f = pair({ ...s, tick: s.tick + age });
    frames.push(f);
    console.log(`  возраст ${age}: изменено ${f.info.count} px, границы ${JSON.stringify(f.info.bounds)}, цвета ${f.info.colorNames}`);
  }
  powder = { snap: s, frames };
  check(frames.slice(0, 3).every((f) => f.info.count > 0), 'A1 вспышка видна в возрасте 0, 1, 2 тика (3 токена = 3 тика жизни)');
  check(frames.slice(3).every((f) => f.info.count === 0), 'A2 …с возраста 3 тика вспышки нет — кадр равен кадру с выключенным эффектом');
  check(frames.slice(0, 3).every((f) => [...f.info.colors.keys()].every((c) => powderTokens.has(c))), 'A3 …новые цвета — только токены §2.8: g8 → amber-hi → amber');
  check(frames[0].info.colors.has(P.G8) && frames[0].info.colors.has(P.AMBER_HI) && frames[0].info.colors.has(P.AMBER), 'A3 …возраст 0: ядро g8, тело amber-hi, кромка amber');
  check(!frames[1].info.colors.has(P.G8) && frames[1].info.colors.has(P.AMBER_HI), 'A3 …возраст 1: ядро остыло до amber-hi, кромка погасла (g8 нет)');
  check(frames[2].info.colors.size === 1 && frames[2].info.colors.has(P.AMBER), 'A3 …возраст 2: остался только остывший amber');
  check(frames[0].info.count > frames[1].info.count && frames[1].info.count > frames[2].info.count, 'A3 …с каждым тиком вспышка меньше (кромка гаснет первой)', frames.slice(0, 3).map((f) => f.info.count).join(' > '));
  check(frames.slice(0, 3).every((f) => f.info.inStatusBar === 0), 'A4 …статусбар не тронут (строки 160–199)');
  // Вспышка теперь у дула модели (§4.9.5): «неприкосновенный центр» может быть
  // задет — обходить его вспышка выстрела не обязана.
  check(frames.slice(0, 3).every((f) => f.info.inCenter > 0), 'A4 …вспышка у дула задевает «неприкосновенный центр» — §4.9.5 не обязывает её обходить');
  const b = frames[0].info.bounds;
  check(b.minX >= 216 && b.maxX <= 304 && b.minY >= 88 && b.maxY <= 127 && b.maxX - b.minX < 56 && b.maxY - b.minY <= 24, 'A4 …порох у дула модели: столбцы 216..304, строки 88..127, не шире 56 px и не выше 25 px (референс 239..291 × 98..121)', `${b.minX}..${b.maxX} × ${b.minY}..${b.maxY}`);

  // Чистая функция снапшота: рендер с историей и только что созданный дают тот же кадр.
  const fresh = freshFrame({ ...s, tick: s.tick + 1 });
  check(frames[1].withFx.every((v, i) => v === fresh[i]), 'A5 свежий рендер (без истории за кадром) → тот же кадр со вспышкой: курсора seq нет');

  // Ближний бой: взмах клинка — то же событие, вспышки нет.
  sim.apply({ kind: 'select', slot: 1 });
  s = step(sim, 40); // окно журнала очистилось от выстрела «Судьи»
  const knifeTick = s.tick + 1;
  sim.apply({ kind: 'fire', down: true });
  s = step(sim, 1);
  const knife = s.events.find((e) => e.kind === 'playerShot' && e.tick === knifeTick);
  check(knife !== undefined && knife.weaponId === 'knife', 'A6 нож: событие playerShot есть (взмах клинка)', knife?.weaponId);
  check(pair(s).info.count === 0, 'A6 …вспышки нет: кадр равен кадру с выключенным эффектом');
}

console.log('\n== B. Каймы попадания по оперативнику: «Щит Сил принимает удар» и «Урон» ==');
let hitFrames = null;
let shieldFrames = null;
{
  // Ядро sim (как смоук ИИ): Кукловод и лишние враги сняты, один рейдер вплотную к
  // оперативнику бьёт ближним боем — событие пишет настоящий combat.ts (damagePlayer).
  // Воин Ордена: первый удар целиком принимает Щит Сил (hpLost 0); когда щит избран,
  // тот же удар доходит до здоровья (hpLost ≥ 1). Кайму выбирает потеря HP удара.
  const core = () => {
    const st = createSimState(20261126, createRaidMap(), 'warrior');
    killEnemy(st, st.players[0], st.boss, { piercing: 0, piercesSlaveShield: true, painBonusPct: 0 });
    let raider = null;
    for (const e of st.entities) {
      if (e.enemy === null) continue;
      if (e.kind === 'raider' && raider === null) raider = e;
      else killEnemy(st, st.players[0], e, 'damage');
    }
    raider.x = st.players[0].x + Math.cos(st.players[0].angle);
    raider.y = st.players[0].y + Math.sin(st.players[0].angle); // перед взглядом: удар «спереди» при любом ракурсе Точки входа (SUMWOLF-91)
    raider.angle = st.players[0].angle + Math.PI;
    raider.speed = 0;
    raider.ai.wander.ticksLeft = 10 ** 6;
    return st;
  };
  /** Самый свежий playerHit окна журнала; ближний бой бьёт по одному удару за тик. */
  const freshHitOf = (snap) => {
    let hit = null;
    for (const e of snap.events) if (e.kind === 'playerHit' && (hit === null || e.tick > hit.tick)) hit = e;
    return hit;
  };
  /** Бой до удара, отобранного по потере HP: 0 — Щит принял целиком, 1 и больше — здоровье пострадало. */
  const battle = (pick) => {
    const st = core();
    for (let t = 0; t < 900; t++) {
      stepSim(st, []);
      const snap = snapshotOf(st);
      const hit = freshHitOf(snap);
      // lead — Ведущий снапшота удара (players[leadPlayerId]): в сингле тот же оперативник, что hit.playerId.
      if (hit !== null && hit.tick === snap.tick && pick(hit)) return { snap, hit, lead: snap.players[snap.leadPlayerId] };
    }
    return null;
  };

  // — «Щит Сил принимает удар» (hpLost 0): белый со сталью, 3 тика одной ступенью.
  const shieldHit = battle((hit) => hit.hpLost === 0);
  check(
    shieldHit !== null,
    'B0 в настоящем бою получен удар, целиком принятый Щитом Сил (playerHit с hpLost 0)',
    shieldHit ? `тик ${shieldHit.snap.tick}, урон ${shieldHit.hit.damage}, Щит ${shieldHit.lead.resource}/${shieldHit.lead.resourceMax}` : 'за 900 тиков удара не было',
  );
  if (shieldHit !== null) {
    shieldFrames = [0, 1, 2, 3].map((age) => pair({ ...shieldHit.snap, tick: shieldHit.snap.tick + age }));
    const [a, b, c, gone] = shieldFrames;
    for (const [age, f] of shieldFrames.entries()) console.log(`  Щит, возраст ${age}: изменено ${f.info.count} px, в центре ${f.info.inCenter}, цвета ${f.info.colorNames}`);
    check(a.info.count > 0 && gone.info.count === 0, 'B1 «Щит Сил» живёт 3 тика: возрасты 0..2 видны, 3 — кадр равен кадру с выключенным эффектом', shieldFrames.map((f) => f.info.count).join(' '));
    const steel = new Set([P.G6, P.G8]);
    check(a.info.colors.has(P.G6) && a.info.colors.has(P.G8) && [...a.info.colors.keys()].every((t) => steel.has(t)), 'B2 …материал — только g6 и g8: ни одного pelena*, принятый Щитом удар не читается как «Урон»', a.info.colorNames);
    check(sameLit(a, b) && sameLit(b, c) && a.withFx.every((v, i) => v === c.withFx[i]), 'B2 …одна ступень без редения: возрасты 0..2 — побайтно один кадр (Щит держит, кайма гаснет целиком)', `${a.info.count} px на каждом из трёх`);
    const spark = a.info.lit.filter((i) => pixelToRgb(a.withFx[i]) === P.G8);
    const inner = a.info.lit.filter((i) => edgeDistance(i % W, (i / W) | 0) >= 16);
    check(
      spark.length > 0 && spark.every((i) => edgeDistance(i % W, (i / W) | 0) <= 15) && inner.length > 0 && inner.every((i) => pixelToRgb(a.withFx[i]) === P.G6),
      'B2 …искра g8 — только у внешней кромки полосы (ряды 12..15), глубже — одно тело g6',
      `${spark.length} px искры из ${a.info.count}`,
    );
  }
  // Контроль материала сборщика на пустом кадре: точки обеих кайм совпадают (6802),
  // различается лишь цвет и время — у «Щита» 566 точек искры g8 в четырёх рядах у кромки.
  {
    const ring = new FrameBuffer(W, H);
    game.shieldFlash.draw(ring, 0);
    let total = 0;
    let spark = 0;
    for (const v of ring.pixels) {
      if (v === 0) continue;
      total++;
      if (pixelToRgb(v) === P.G8) spark++;
    }
    check(total === 6802 && spark === 566, 'B3 контроль стиля сборщика «Щит Сил» на пустом кадре: 6802 точки, из них 566 — искра g8 у кромки (тело g6)', `${total} точек, искра ${spark}`);
  }

  // — «Урон» (hpLost ≥ 1): тот же удар после того, как Щит избран, — багровая кайма,
  // 9 тиков тремя ступенями.
  const fleshHit = battle((hit) => hit.hpLost >= 1);
  check(
    fleshHit !== null,
    'B4 в настоящем бою получен удар с потерей HP (playerHit с hpLost ≥ 1): Щит избран, урон дошёл до здоровья',
    fleshHit ? `тик ${fleshHit.snap.tick}, урон ${fleshHit.hit.damage}, потеря ${fleshHit.hit.hpLost}, hp ${fleshHit.lead.hp}` : 'за 900 тиков удара с потерей HP не было',
  );
  if (fleshHit === null) finish();
  else {
    const snap = fleshHit.snap;
    const frames = [];
    for (let age = 0; age <= 9; age++) {
      const f = pair({ ...snap, tick: snap.tick + age });
      frames.push(f);
      console.log(`  Урон, возраст ${age}: изменено ${f.info.count} px, на кромке 12 px — ${f.info.onEdgeStrip}, в центре — ${f.info.inCenter}, цвета ${f.info.colorNames}`);
    }
    hitFrames = { snap, hit: fleshHit.hit, frames };
    check(frames[0].info.count > 0 && frames[8].info.count > 0 && frames[9].info.count === 0, 'B5 кайма живёт 9 тиков: возраст 0..8 видна, 9 — кадр равен кадру с выключенным эффектом', frames.map((f) => f.info.count).join(' '));
    check(shieldFrames !== null && shieldFrames[3].info.count === 0 && frames[3].info.count > 0, 'B6 …долгий отклик — только у «Урона»: к возрасту 3 «Щит Сил» погас, кайма «Урона» ещё горит (9 тиков против 3)', `${frames[3].info.count} px против ${shieldFrames === null ? '?' : shieldFrames[3].info.count}`);
    const ringTokens = new Set([P.PELENA3, P.PELENA4]);
    check(frames[0].info.colors.has(P.PELENA3) && frames[0].info.colors.has(P.PELENA4) && frames.slice(0, 9).every((f) => [...f.info.colors.keys()].every((c) => ringTokens.has(c))), 'B7 …новые цвета — только материал каймы: pelena3 / pelena4, белой стали нет', frames[0].info.colorNames);
    check(sameLit(frames[0], frames[2]) && sameLit(frames[3], frames[5]) && sameLit(frames[6], frames[8]), 'B8 …затухание ступенями по 3 тика: внутри ступени зажжены те же точки', `${frames[0].info.count} / ${frames[3].info.count} / ${frames[6].info.count}`);
    check(!sameLit(frames[2], frames[3]) && !sameLit(frames[5], frames[6]), 'B8 …на границе ступени набор точек меняется');
    check(frames[0].info.count > frames[3].info.count && frames[3].info.count > frames[6].info.count, 'B8 …каждая ступень реже предыдущей');
    // Точка, горящая на поздней ступени, горела и на ранней: кайма редеет, а не переливается.
    const early = new Set(frames[0].info.lit);
    check(frames[6].info.lit.every((i) => early.has(i)), 'B8 …точки поздней ступени — подмножество первой (кайма редеет, не мерцает)');
    check(frames.every((f) => f.info.inStatusBar === 0), 'B9 …статусбар не тронут (строки 160–199)');
    check(frames.every((f) => f.info.inCenter === 0), 'B9 …неприкосновенный центр x48–271 y24–127 не тронут');
    check(frames.every((f) => f.info.onEdgeStrip === 0), 'B9 …кромка 12 px у краёв вида не тронута');
    // Индикатор направления урона HUD (дизер у кромки со стороны удара) под каймой цел.
    const strip = { x0: VX, x1: VR, y0: VY, y1: VY + 12 }; // удар спереди — верхняя кромка
    const stripColors = new Set();
    for (let y = strip.y0; y < strip.y1; y++) for (let x = strip.x0; x < strip.x1; x++) stripColors.add(pixelToRgb(frames[0].without[y * W + x]));
    check(stripColors.has(P.PELENA3) && stripColors.has(P.PELENA2), 'B10 HUD рисует индикатор направления урона (дизер pelena2/pelena3 у верхней кромки)', [...stripColors].map(tokenName).join(','));
    check(sameLit({ info: { lit: frames[0].info.lit.filter((i) => (i / W | 0) < 12) } }, { info: { lit: [] } }), 'B10 …кайма в полосу индикатора не заходит');

    // Кадр исхода «death»: смертельный удар виден (§5.4).
    const death = pair({ ...snap, tick: snap.tick + 1, outcome: 'death', players: snap.players.map((mate, i) => (i === snap.leadPlayerId ? { ...mate, hp: 0 } : mate)) });
    check(frames[1].info.count > 0 && death.info.count > 0, 'B11 кадр исхода «death»: кайма на месте — смертельный удар виден (§5.4)', `${death.info.count} px против ${frames[1].info.count}`);

    // Порядок с Деградацией: Пелена ложится поверх каймы — различие от каймы не выходит за кайму.
    const low = pair({ ...snap, tick: snap.tick + 1, timerRemainMs: Math.round(snap.timerTotalMs * 0.02) });
    const ring = new Set(frames[1].info.lit);
    const outside = low.info.lit.filter((i) => !ring.has(i)).length;
    check(frames[1].info.count > 0 && low.info.count > 0 && outside === 0, 'B12 при остатке 2 % (Деградация включена) различие от каймы — только внутри каймы: Деградация идёт после', `${outside} px вне каймы; различие ${low.info.count} из ${frames[1].info.count} px каймы`);

    // Чистая функция снапшота: свежий рендер → тот же кадр с каймой. Свежий HUD не
    // проигрывает историю (primeSeq) и не рисует индикатор направления урона —
    // кромка 12 px в сверке не участвует: это поведение HUD, а не эффектов.
    const fresh = freshFrame({ ...snap, tick: snap.tick + 1 });
    let freshDiff = 0;
    frames[1].withFx.forEach((v, i) => { if (v !== fresh[i] && edgeDistance(i % W, (i / W) | 0) >= 12) freshDiff++; });
    check(frames[1].info.count > 0 && freshDiff === 0, 'B13 свежий рендер → тот же кадр с каймой (вне кромки индикатора HUD): курсора seq нет', `${freshDiff} px при кайме ${frames[1].info.count} px`);
  }
}

console.log('\n== C. «Персей» (плазма) ==');
let plasma = null;
{
  const sim = raid('operator');
  sim.apply({ kind: 'select', slot: 6 });
  let s = step(sim, 30);
  sim.apply({ kind: 'fire', down: true });
  s = step(sim, 1);
  const shot = s.events.find((e) => e.kind === 'playerShot' && e.tick === s.tick);
  check(shot !== undefined && shot.weaponId === 'perseus', 'C0 «Персей»: событие playerShot (weaponId perseus)', `${shot?.weaponId}/${shot?.schemeId}`);
  if (shot) {
    const plasmaTokens = new Set([P.PLASMA3, P.PLASMA2, P.PLASMA1]);
    const frames = [];
    for (let age = 0; age < 4; age++) {
      const f = pair({ ...s, tick: s.tick + age });
      frames.push(f);
      console.log(`  возраст ${age}: изменено ${f.info.count} px, границы ${JSON.stringify(f.info.bounds)}, цвета ${f.info.colorNames}`);
    }
    plasma = { snap: s, frames };
    check(frames.slice(0, 3).every((f) => f.info.count > 0) && frames[3].info.count === 0, 'C1 плазма: вспышка 3 тика, затем кадр равен кадру с выключенным эффектом');
    check(frames.slice(0, 3).every((f) => [...f.info.colors.keys()].every((c) => plasmaTokens.has(c))), 'C2 …новые цвета — только plasma3 → plasma2 → plasma1');
    check(frames[0].info.inStatusBar === 0, 'C2 …статусбар не тронут (плазма у дула — центр может быть задет, §4.9.5)');
    const b = frames[0].info.bounds;
    check(b.minX >= 160 && b.maxX <= 272 && b.minY >= 64 && b.maxY <= 104 && b.maxX - b.minX < 72 && b.maxY - b.minY <= 30, 'C2 …плазма «Персея» у дула: столбцы 160..272, строки 64..104 (референс 180..248 × 71..98)', `${b.minX}..${b.maxX} × ${b.minY}..${b.maxY}`);
    const pb = powder.frames[0].info.bounds;
    check(b.maxX - b.minX > pb.maxX - pb.minX && b.minY < pb.minY, 'C2 …засветка «Персея» шире и выше пороховой', `${b.maxX - b.minX + 1}×${b.maxY - b.minY + 1} против ${pb.maxX - pb.minX + 1}×${pb.maxY - pb.minY + 1}`);
  }
}

console.log('\n== D. Ошибки опций — исключением при создании ==');
{
  const style = { material: [P.PELENA3, P.PELENA4], materialShare: [0.75, 0.25], insetPx: 12, bandPx: 16, ticks: 9, steps: 3, keepOut: [{ x: 48, y: 24, width: 224, height: 104 }] };
  const tries = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  const opt = (patch) => ({ width: W, height: H, viewport: VIEW_3D, style: { ...style, ...patch } });
  const FLASH = { width: W, height: H, viewport: VIEW_3D };
  const cases = [
    ['доли не в сумме 1', () => new DamageFlash(opt({ materialShare: [0.7, 0.25] }))],
    ['долей меньше материалов', () => new DamageFlash(opt({ materialShare: [1] }))],
    ['отрицательная доля', () => new DamageFlash(opt({ materialShare: [1.25, -0.25] }))],
    ['отступ дробный', () => new DamageFlash(opt({ insetPx: 1.5 }))],
    ['ширина 0', () => new DamageFlash(opt({ bandPx: 0 }))],
    ['жизнь 0', () => new DamageFlash(opt({ ticks: 0 }))],
    ['ступеней больше жизни', () => new DamageFlash(opt({ steps: 10 }))],
    ['ступеней 0', () => new DamageFlash(opt({ steps: 0 }))],
    ['неприкосновенный вне кадра', () => new DamageFlash(opt({ keepOut: [{ x: 300, y: 0, width: 100, height: 10 }] }))],
    ['вьюпорт вне кадра', () => new DamageFlash({ width: W, height: H, viewport: { x: 0, y: 100, width: 320, height: 200 } })],
    ['кадр дробный', () => new DamageFlash({ width: 320.5, height: H, viewport: VIEW_3D })],
    ['без стиля — выключен', () => new DamageFlash({ width: W, height: H, viewport: VIEW_3D })],
    ['вспышка: токенов 0', () => new Muzzle({ ...FLASH, styles: [{ tokens: [], width: 56, height: 24 }] })],
    ['вспышка: ширина 1', () => new Muzzle({ ...FLASH, styles: [{ tokens: [P.G8], width: 1, height: 24 }] })],
    ['вспышка: высота дробная', () => new Muzzle({ ...FLASH, styles: [{ tokens: [P.G8], width: 56, height: 24.5 }] })],
    ['вспышка: без стилей — выключена', () => new Muzzle({ ...FLASH })],
    ['вспышка: вьюпорт вне кадра', () => new Muzzle({ width: W, height: H, viewport: { x: 0, y: 0, width: 321, height: 160 }, styles: [] })],
  ];
  let bad = null;
  for (const [name, fn] of cases) {
    const e = tries(fn);
    const expectThrow = !name.includes('выключен');
    if (expectThrow ? e === null : e !== null) bad = name;
  }
  check(bad === null, `D1 ${cases.length} случаев: недопустимые числа и прямоугольники — исключение; без стиля — эффект выключен`, bad ?? 'все вели себя как ожидалось');
  const frame = new FrameBuffer(W, H);
  const off = new DamageFlash({ width: W, height: H, viewport: VIEW_3D });
  off.draw(frame, 0);
  const muzzleOff = new Muzzle({ ...FLASH });
  muzzleOff.draw(frame, 0, 0);
  check(frame.pixels.every((v) => v === 0), 'D2 …выключенные эффекты кадр не меняют');
  const on = new DamageFlash(opt({}));
  const small = new FrameBuffer(16, 16);
  check(tries(() => on.draw(small, 0)) instanceof Error && tries(() => on.draw(frame, 9)) === null, 'D3 …кадр другого размера — исключение; возраст вне жизни — ничего');
  const steps1 = new DamageFlash(opt({ steps: 1 }));
  steps1.draw(frame, 0);
  const lit = frame.pixels.filter((v) => v !== 0).length;
  frame.fill(0);
  steps1.draw(frame, 8);
  const litLast = frame.pixels.filter((v) => v !== 0).length;
  frame.fill(0);
  steps1.draw(frame, 9);
  check(lit > 0 && lit === litLast && frame.pixels.every((v) => v === 0), 'D4 steps = 1: без затухания — вся кайма горит до последнего тика жизни (8), на возрасте 9 пусто', `${lit} px / ${litLast} px`);
  // Блоки HUD — аргумент draw(), не стиль: пустой список и незаданный — одно и то же целое кольцо.
  const whole = new FrameBuffer(W, H);
  on.draw(whole, 0);
  const empty = new FrameBuffer(W, H);
  on.draw(empty, 0, []);
  check(whole.pixels.every((v, i) => v === empty.pixels[i]), 'D5 …блоки не заданы и пустой список — одно целое кольцо (без блоков дыр нет)');
  const late = new FrameBuffer(W, H);
  const lateEmpty = new FrameBuffer(W, H);
  on.draw(late, 7, []);
  on.draw(lateEmpty, 7);
  check(
    late.pixels.some((v) => v !== 0) && late.pixels.every((v, i) => v === lateEmpty.pixels[i]) && tries(() => on.draw(small, 0, [])) instanceof Error,
    'D5 …ступени затухания блоки не меняют (возраст 7 — та же последняя ступень); кадр другого размера — исключение и с блоками',
  );
  // Цена keep-out: кайма полной ступени с пятью блоками HUD против целого кольца — парная разность, мкс на кадр.
  const five = [
    { x: 79, y: 3, width: 162, height: 10 },
    { x: 111, y: 16, width: 98, height: 17 },
    { x: 4, y: 35, width: 210, height: 10 },
    { x: 4, y: 45, width: 140, height: 10 },
    { x: 4, y: 55, width: 90, height: 10 },
  ];
  const benchFrame = new FrameBuffer(W, H);
  const time = (draw) => {
    for (let i = 0; i < 2000; i++) draw();
    const samples = [];
    for (let r = 0; r < 7; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 2000; i++) draw();
      samples.push(((performance.now() - t0) / 2000) * 1000);
    }
    return samples.sort((a, b) => a - b)[3];
  };
  const plainUs = time(() => on.draw(benchFrame, 0));
  const blocksUs = time(() => on.draw(benchFrame, 0, five));
  console.log(`  кайма полной ступени: целое кольцо ${plainUs.toFixed(1)} мкс, с пятью блоками HUD ${blocksUs.toFixed(1)} мкс (+${(blocksUs - plainUs).toFixed(1)})`);
  check(blocksUs < 120, 'D6 …обход пяти блоков HUD — доли процента бюджета кадра (16.7 мс)', `${blocksUs.toFixed(1)} мкс с блоками против ${plainUs.toFixed(1)} без`);
}

console.log('\n== E. Keep-out каймы «Урона»: блоки HUD, нарисованные в этом кадре (SUMWOLF-85, §2.8 v1.4) ==');
let keepout = null;
{
  // Кольцо целиком: эффект сборщика на пустом кадре, без блоков, — его точки с материалом.
  const ring = new FrameBuffer(W, H);
  game.damageFlash.draw(ring, 0);
  const ringAt = ring.pixels;
  let ringTotal = 0;
  for (let i = 0; i < ringAt.length; i++) if (ringAt[i] !== 0) ringTotal++;

  // Сцена: Рейд из настоящего Sim; Кукловод насторожен (подпись + полоса), три плашки,
  // удар сзади в тик кадра — кайма возраста 0, полной ступени. Потеря HP задана:
  // hpLost ≥ 1 зажигает «Урон» (ADR-0004 п. 19), речь здесь о его keep-out.
  const sim0 = raid('assault');
  step(sim0, 200);
  const base0 = sim0.getSnapshot();
  const T0 = base0.tick;
  const p0 = base0.players[base0.leadPlayerId];
  const behind = { x: p0.x - Math.cos(p0.angle) * 3, y: p0.y - Math.sin(p0.angle) * 3 };
  const withBoss = (snap, on) => ({
    ...snap,
    entities: snap.entities.map((e) => (e.kind === 'puppeteer' && !e.dead ? { ...e, alerted: on, hp: 60, maxHp: 100 } : e)),
  });
  const hit0 = { kind: 'playerHit', tick: T0 + 1, seq: 9, playerId: 0, damage: 7, hpLost: 7, fromX: behind.x, fromY: behind.y };
  const MESSAGES = [
    { kind: 'bossKilled', tick: T0, seq: 1, cause: 'allPuppetsDead' }, // «Куклы уничтожены — Кукловод погиб»
    { kind: 'doorLocked', tick: T0, seq: 2, playerId: 0, x: 1, y: 1, tier: 3 }, // «Заперто — нужен пропуск МИСП» (art v1.5.22 §4.9.6: полный род)
    { kind: 'medkitPicked', tick: T0, seq: 3, playerId: 0, heal: 25 }, // «Аптечка +25»
  ];
  /**
   * Кадр сцены через настоящую цепочку: HUD с историей (курсор seq, плашки в очереди),
   * затем кадр с ударом. overlay — чем рисовать поверх вида: HUD сборщика или его же
   * без способности отчитаться о блоках (как оверлей, не знающий HudBlocksSource).
   */
  const scene = ({ boss = false, messages = false, age = 0, capable = true }) => {
    const g = newGame();
    const hud = g.game.overlay;
    if (!capable) g.game.setOverlay((frame, snap) => hud(frame, snap));
    g.game.draw({ ...withBoss(base0, boss), tick: T0, events: [] }); // первый снапшот: курсор событий HUD
    g.game.draw({ ...withBoss(base0, boss), tick: T0, events: messages ? MESSAGES : [] }); // плашки — в очередь
    const snap = { ...withBoss(base0, boss), tick: T0 + 1 + age, events: [...(messages ? MESSAGES : []), { ...hit0, tick: T0 + 1 + age }] };
    const f = pair(snap, g.game, g.state);
    const blocks = capable ? g.game.overlay.getHudBlocks().map((r) => ({ ...r })) : []; // копия: записи перезапишет следующий кадр
    // Кадр без оверлея и эффектов — им выделяем пиксели HUD внутри 3D-вида.
    g.game.setOverlay(null);
    g.game.damageFlash = NOOP;
    g.game.shieldFlash = NOOP;
    g.game.muzzleFlash = NOOP;
    g.game.draw(snap);
    const bare = copy(shown(g.state));
    return { ...f, snap, blocks, bare, game: g, hud };
  };
  const inBlocks = (x, y, list) => list.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  /** Точка кольца вне блоков написана материалом, внутри блока — кадр без каймы; возвращаются нарушения и счёт. */
  const ringVs = (f, blocks) => {
    let bad = 0;
    let written = 0;
    let holes = 0;
    for (let i = 0; i < ringAt.length; i++) {
      if (ringAt[i] === 0) continue;
      if (inBlocks(i % W, (i / W) | 0, blocks)) {
        holes++;
        if (f.withFx[i] !== f.without[i]) bad++;
      } else if (f.withFx[i] !== ringAt[i]) bad++;
      else written++;
    }
    return { bad, written, holes };
  };
  const sameRects = (a, b) => a.length === b.length && a.every((r, i) => ['x', 'y', 'width', 'height'].every((k) => r[k] === b[i][k]));
  const tw = (s) => frameText.measure(s);
  const fmt = (list) => list.map((r) => `${r.width}×${r.height}@${r.x},${r.y}`).join(' ');
  const target = { x: 160 - Math.floor(tw('Цель: уничтожить Кукловода') / 2) - 3, y: 3, width: tw('Цель: уничтожить Кукловода') + 6, height: 10 };
  const label = { x: 111, y: 16, width: 98, height: 17 }; // подпись (48×8) и полоса с рамкой (98×8) — одним блоком
  const plates = [
    { x: 4, y: 35, width: 6 + 2 + tw('Куклы уничтожены — Кукловод погиб') + 4, height: 10 },
    { x: 4, y: 45, width: 8 + 2 + tw('Заперто — нужен пропуск МИСП') + 4, height: 10 },
    { x: 4, y: 55, width: 8 + 2 + tw('Аптечка +25') + 4, height: 10 },
  ];

  const calm = scene({}); // обычный Рейд: только «Цель» — ни плашек, ни подписи
  const full = scene({ boss: true, messages: true }); // «Цель», подпись с полосой, три плашки
  const gone = scene({ boss: true, messages: true, age: 100 }); // плашки прожили 96 тиков и ушли
  const quiet = scene({ boss: true, messages: true, age: 100, capable: false }); // оверлей без способности — как до keep-out

  console.log(`  кольцо целиком: ${ringTotal} точек`);
  console.log(`  блоки, только «Цель»:        ${fmt(calm.blocks)}; точек кольца под блоками ${ringVs(calm, calm.blocks).holes}`);
  console.log(`  блоки, «Цель» + подпись + 3 плашки: ${fmt(full.blocks)}; под блоками ${ringVs(full, full.blocks).holes}`);
  console.log(`  блоки, плашки ушли:          ${fmt(gone.blocks)}; под блоками ${ringVs(gone, gone.blocks).holes}`);
  check(ringTotal === 6802, 'E0 контроль кольца: стиль сборщика на пустом кадре — 6802 точки', `${ringTotal}`);
  check(game.damageFlash.style.keepOut.length === 4, 'E1 в стиле сборщика один постоянный прямоугольник — центр вида §5.3; прямоугольников HUD в стиле нет');
  check(sameRects(calm.blocks, [target]), 'E2 обычный Рейд (ни плашек, ни подписи): один блок — полоса «Цель»', fmt(calm.blocks));
  check(sameRects(full.blocks, [target, label, ...plates]), 'E3 «Цель», настороженный Кукловод, три плашки: пять блоков — полоса «Цель», подпись с полосой одним прямоугольником, плашки своей длины', fmt(full.blocks));
  check(sameRects(gone.blocks, [target, label]), 'E4 плашки прожили 96 тиков и ушли: их блоков нет — список следует кадру, а не «окну» под плашку', fmt(gone.blocks));
  for (const [name, f] of [['только «Цель»', calm], ['с подписью и плашками', full], ['плашки ушли', gone]]) {
    const r = ringVs(f, f.blocks);
    check(r.bad === 0 && r.written === ringTotal - r.holes, `E5 кайма (${name}): вне блоков кольцо цело — каждая точка материалом; внутри блоков — ни пикселя`, `${r.written} точек, под блоками ${r.holes}`);
  }
  let lostHud = 0;
  for (let i = 0; i < W * H; i++) {
    if (i >= VB * W || full.without[i] === full.bare[i] || full.withFx[i] === full.without[i]) continue;
    lostHud++;
  }
  check(lostHud === 0, 'E6 кайма не затёрла ни пикселя HUD внутри 3D-вида: «Цель», подпись «Кукловод», полоса и плашки целы', `${lostHud} px`);
  // Левая полоса кольца на высоте плашек (x 12–27, y 35–64): без плашек здесь каждая точка на месте.
  let leftBand = 0;
  let leftWritten = 0;
  for (let i = 0; i < VB * W; i++) {
    const x = i % W;
    const y = (i / W) | 0;
    if (ringAt[i] === 0 || x < 12 || x > 27 || y < 35 || y > 64) continue;
    leftBand++;
    if (calm.withFx[i] === ringAt[i]) leftWritten++;
  }
  check(ringVs(calm, calm.blocks).holes === 162 && leftBand > 0 && leftWritten === leftBand, 'E7 без плашек и подписи кольцо теряет только ряд под полосой «Цель» (162 точки из 6802); левая полоса на высоте плашек цела', `${leftWritten} из ${leftBand}`);
  // Оверлей без способности HudBlocksSource: кайма идёт поверх всего HUD — как до v1.4.
  const over = ringVs(quiet, []);
  check(over.bad === 0 && over.written === ringTotal, 'E8 оверлей, не отчитывающийся о блоках: кольцо целое, 6802 точек — кайма поверх HUD (прежнее поведение)');
  let overwritten = 0;
  for (let i = 0; i < VB * W; i++) if (quiet.without[i] !== quiet.bare[i] && quiet.withFx[i] !== quiet.without[i]) overwritten++;
  check(overwritten > 0, 'E8 …и затирает HUD (контроль: без keep-out подпись и плашки под каймой)', `${overwritten} px HUD`);
  // Ступени затухания с блоками и «под оверлеем» (второй вариант §2.8, коммит 05cb59e) — кадры для сравнения.
  const stages = [0, 3, 6, 9].map((age) => scene({ boss: true, messages: true, age }).withFx);
  /** Кайма до HUD: 3D-вид с каймой без оверлея, затем тот же HUD поверх — порядок «под оверлеем». */
  const under = (sc) => {
    const g = newGame();
    g.game.setOverlay(null);
    g.game.draw(sc.snap);
    const frame = new FrameBuffer(W, H, new Uint32Array(shown(g.state)));
    sc.hud(frame, sc.snap);
    return frame.pixels;
  };
  keepout = { ringAt, target, label, plates, calm, full, gone, quiet, stages, under };
}

console.log('\n== F. Reduced motion (DESIGN.md §5.5): вспышки боя не остывают — без ядра, одним кадром ==');
let reduced = null;
{
  /** Кадр эффекта совпадает с эталоном: те же точки, те же пиксели в них. */
  const sameAs = (f, ref) =>
    f.info.lit.length === ref.info.lit.length &&
    f.info.lit.every((v, k) => v === ref.info.lit[k]) &&
    f.info.lit.every((i, k) => f.withFx[i] === ref.withFx[ref.info.lit[k]]);
  game.onMotionChange({ matches: true }); // настройка пришла событием — тот же путь, что в браузере
  // Вспышка выстрела (порох): возрасты 0–2 — один кадр, равный обычному возрасту 1; с возраста 3 — ничего.
  const muzzleRm = [0, 1, 2, 3].map((age) => pair({ ...powder.snap, tick: powder.snap.tick + age }));
  console.log(`  вспышка выстрела: ${muzzleRm.map((f) => `${f.info.count} px ${f.info.colorNames}`).join(' | ')}`);
  check(
    muzzleRm.slice(0, 3).every((f) => sameAs(f, powder.frames[1])) && muzzleRm[3].info.count === 0,
    'F1 вспышка выстрела: возрасты 0–2 — один и тот же кадр, равный обычному возрасту 1; с возраста 3 — ничего',
    muzzleRm.map((f) => f.info.count).join(' / '),
  );
  check(
    !muzzleRm[0].info.colors.has(P.G8) && muzzleRm[0].info.colors.has(P.AMBER_HI) && powder.frames[0].info.colors.has(P.G8),
    'F2 …без ядра: g8 не зажигается (обычный возраст 0 его зажигал) — тело amber-hi и кромка amber',
    muzzleRm[0].info.colorNames,
  );
  // Кайма «Урона»: весь срок жизни (возрасты 0–8) — первая ступень; с возраста 9 — ничего.
  const ringRm = [0, 4, 8, 9].map((age) => pair({ ...hitFrames.snap, tick: hitFrames.snap.tick + age }));
  console.log(`  кайма: ${ringRm.map((f) => f.info.count).join(' / ')} px; обычные ступени (0/3/6/9): ${[0, 3, 6, 9].map((a) => hitFrames.frames[a].info.count).join(' / ')}`);
  check(
    ringRm.slice(0, 3).every((f) => sameAs(f, hitFrames.frames[0])) && ringRm[3].info.count === 0,
    'F3 кайма «Урона»: возрасты 0, 4 и 8 — первая ступень без редения (тот же кадр, что возраст 0); с возраста 9 — ничего',
    ringRm.map((f) => f.info.count).join(' / '),
  );
  reduced = { muzzleRm, ringRm };
  game.onMotionChange({ matches: false });
  check(sameAs(pair({ ...powder.snap, tick: powder.snap.tick }), powder.frames[0]), 'F4 настройка снята — вспышка остывает как прежде: возраст 0 снова с ядром g8');
}

console.log('\n== G. Дампы для арт-директора ==');
const rgb = (pixels) => rgbFrame(pixels, pixelToRgb);
function Muzzle(options) { return new m.MuzzleFlash(options); }
if (keepout) {
  const { calm, full, quiet, stages, under } = keepout;
  const underFull = under(full);
  const top = (px) => crop(rgb(px), { x0: 0, x1: 320, y0: 0, y1: 72 }, 4);
  const label = (px) => crop(rgb(px), { x0: 72, x1: 248, y0: 8, y1: 40 }, 8);
  console.log(writeSheet(ROOT, 'fx-keepout-full', [rgb(quiet.withFx), rgb(full.withFx), rgb(underFull), rgb(calm.withFx)], 3), '— кайма поверх HUD (без keep-out) | блоки этого кадра | под оверлеем (§2.8, «допустимо») | обычный Рейд: только «Цель»');
  console.log(writeSheet(ROOT, 'fx-keepout-top', [top(quiet.withFx), top(full.withFx), top(underFull), top(calm.withFx)], 1), '— верх, тот же порядок: без keep-out | с блоками | под оверлеем | обычный Рейд');
  console.log(writeSheet(ROOT, 'fx-keepout-label', [label(quiet.withFx), label(full.withFx), label(underFull)], 1), '— подпись «Кукловод» с полосой: без keep-out | блок этого кадра | под оверлеем');
  console.log(writeSheet(ROOT, 'fx-keepout-stages', stages.map((px) => crop(rgb(px), { x0: 0, x1: 260, y0: 0, y1: 70 }, 3)), 1), '— блоки этого кадра, ступени: возрасты 0 / 3 / 6 / 9');
}
if (reduced) {
  const { muzzleRm, ringRm } = reduced;
  console.log(writeSheet(ROOT, 'fx-reduced-motion', [...muzzleRm.map((x) => crop(rgb(x.withFx), { x0: 112, x1: 208, y0: 112, y1: 160 }, 4)), ...ringRm.slice(0, 3).map((x) => crop(rgb(x.withFx), { x0: 0, x1: 64, y0: 0, y1: 48 }, 4))], 1), '— reduced motion: вспышка выстрела, возрасты 0/1/2/3; кайма, возрасты 0/4/8');
}
if (powder) {
  const f = powder.frames;
  console.log(writeSheet(ROOT, 'fx-muzzle-powder', [rgb(f[0].withFx), rgb(f[1].withFx), rgb(f[2].withFx), rgb(f[3].withFx)], 2));
  console.log(writeSheet(ROOT, 'fx-muzzle-powder-zoom', f.slice(0, 4).map((x) => crop(rgb(x.withFx), { x0: 112, x1: 208, y0: 112, y1: 160 }, 6)), 1));
}
if (plasma) {
  const f = plasma.frames;
  console.log(writeSheet(ROOT, 'fx-muzzle-plasma', [rgb(f[0].withFx), rgb(f[1].withFx), rgb(f[2].withFx), rgb(f[3].withFx)], 2));
  console.log(writeSheet(ROOT, 'fx-muzzle-plasma-zoom', f.slice(0, 4).map((x) => crop(rgb(x.withFx), { x0: 104, x1: 216, y0: 104, y1: 160 }, 6)), 1));
}
if (hitFrames) {
  const f = hitFrames.frames;
  console.log(writeSheet(ROOT, 'fx-damage-steps', [rgb(f[0].withFx), rgb(f[3].withFx), rgb(f[6].withFx), rgb(f[9].withFx)], 2));
  console.log(writeSheet(ROOT, 'fx-damage-zoom', [0, 3, 6].map((a) => crop(rgb(f[a].withFx), { x0: 0, x1: 64, y0: 0, y1: 48 }, 6)), 1));
  // Вариант для сравнения: кайма от самого края (inset 0) — движок напрямую, стиль сборщика с иным отступом.
  const base = new FrameBuffer(W, H, new Uint32Array(f[0].without));
  const edge = new DamageFlash({ width: W, height: H, viewport: VIEW_3D, style: { material: [P.PELENA3, P.PELENA4], materialShare: [0.75, 0.25], insetPx: 0, bandPx: 16, ticks: 9, steps: 3, keepOut: [{ x: 48, y: 24, width: 224, height: 104 }] } });
  edge.draw(base, 0);
  console.log(writeSheet(ROOT, 'fx-damage-inset-variant', [crop(rgb(f[0].withFx), { x0: 0, x1: 64, y0: 0, y1: 48 }, 6), crop(rgb(base.pixels), { x0: 0, x1: 64, y0: 0, y1: 48 }, 6)], 1));
}
finish();
