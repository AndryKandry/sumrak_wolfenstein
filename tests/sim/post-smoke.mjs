/**
 * СМОУК ПОСТА (SUMWOLF-363; [К] POST, правила ПСТ-1…5; GLOSSARY «Пост») и
 * БОЕВЫХ ПРОБ ЩИТА ПО СТРАЖАМ (Ф4-ЩИТ: R3-ДС-3, R4-КР-3 — решение 352).
 * Запуск:  npm run test:post   (или node tests/sim/post-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-post/post-smoke), проверки — в
 * node. Сцены — фикстуры, собранные руками (арены, плато с кромкой, лесенка),
 * плюс НАСТОЯЩИЕ карты R3/R4 (data/highland-map, ural-map) с флагами `post`
 * из данных: постовым тест объявляет каждого стража-узла (`guard`), у которого
 * флага ещё нет, — сцена не зависит от того, успел ли content поставить флаги.
 *
 * Что проверяет (спека Ф4 порции 2 §6.4, §10):
 *  A. Контракт ПСТ-1: точка поста, угол спавна, ошибки данных, снапшот без
 *     поста, POST.leashRadiusCells = PUPPETEER.leashRadiusCells (Ф4-ПСТ-1).
 *  B. Патруль ПСТ-2: 60 с без контакта — в клетке поста 100 % тиков, смотрит
 *     по углу спавна, rng не читается (Ф4-ПСТ-2, Р8-ВС-5, R4-ВС-5); контроль —
 *     те же враги без поста бродят.
 *  C. Поводок ПСТ-3 и атака: внутри круга — рядовой своего вида (побитно
 *     равен врагу без поста), за кругом — не дальше поводка плюс шаг, стоит
 *     без дрожи и стреляет; ближник и солдат; тревога шумом; «чуяния боли
 *     своих» у рядовых нет.
 *  D. Возврат ПСТ-4: шагом, не телепортом; в точке поста — ни шага ходьбы.
 *  E. Граница без дрожи: колебания цели у окружности; толпа страж в зале —
 *     инварианты кадра (tests/sim/frame-invariants.mjs).
 *  F. Кромка ПСТ-5: постовый кромку не покидает (12 и 32 ед.; спрыгивание
 *     постовому запрещено — поведенческий фикс по §11.5 спеки) — контроль:
 *     рядовой без поста спрыгивает по действующему правилу; лесенка: спуск
 *     ступенями в пределах поводка и возврат; заклинивание на полуступени
 *     (collision.ts locksOnNewFloor, SUMWOLF-363) — юнит-проверка slide.
 *  G. Настоящие карты R3/R4: 60 с без контакта (Ф4-ПСТ-2), «рельса» на вышке
 *     R4 при тревоге (R4-ВС-5, Ф4-ИНВ-8).
 *  G2. Настоящие карты R8/R9 (данные content 361): старт Sim на полных
 *     данных (33 врага, постовые и стражи-узлы с обоими флагами, passKinds
 *     R9), 60 с без контакта — структурный инвариант (постовые 100 % в
 *     клетке поста, NaN нет) и пин ТОЛЬКО постовых: состав/клетки постов и
 *     точка поста бит в бит (x, y, угол спавна), 0 ходьбы. Полных хешей Рейда
 *     здесь нет: они ломаются от любой правки чужих спавнов и профилей [К].
 *  G3. Проба «баланс-гнезда» (репер плейтеста, без пина порога): настоящая
 *     R8, гнездо-гарпунщик на полу 64 — сколько клеток палубы видит и по
 *     скольким открывает огонь за 5 с в патруле (FOV 110°) и настороженным
 *     (220°).
 *  H. Детерминизм: тот же сид и команды — идентичные хеши.
 *  I. Ф4-ЩИТ в живом бою (Судьёй и Персем): урон боссу −10 % за живого
 *     стража до −50 %, «Персей» пробивает, все стражи погибли — 0 %;
 *     Аура жара Проповедника — то же по Искрам-охранницам.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { makeReporter, makeTools } from './ai/tools.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'tmp', 'sim-post', 'post-smoke');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  ai: 'src/sim/ai.ts',
  boss: 'src/sim/boss.ts',
  combat: 'src/sim/combat.ts',
  weapons: 'src/sim/weapons.ts',
  player: 'src/sim/player.ts',
  perseus: 'src/sim/perseus.ts',
  arsenal: 'src/sim/arsenal.ts',
  collision: 'src/sim/collision.ts',
  rays: 'src/sim/rays.ts',
  path: 'src/sim/path.ts',
  world: 'src/sim/world.ts',
  entities: 'src/sim/entities.ts',
  rng: 'src/sim/rng.ts',
  hash: 'src/sim/hash.ts',
  doors: 'src/sim/doors.ts',
  events: 'src/sim/events.ts',
  anim: 'src/sim/anim.ts',
  raidmap: 'src/sim/data/raid-map.ts',
  highlandMap: 'src/sim/data/highland-map.ts',
  uralMap: 'src/sim/data/ural-map.ts',
  stats: 'src/sim/data/stats.ts',
  types: 'src/sim/types.ts',
};

// Карты R8/R9 — interim-данные content (SUMWOLF-361): пока файла нет, секция
// G2/G3 пропускается с пометкой (не FAIL) — смоук не блокирует чужую задачу.
const R89_FILES = {
  corsairMap: 'src/sim/data/corsair-ship-map.ts',
  hiroshimaMap: 'src/sim/data/hiroshima-map.ts',
};
for (const [name, file] of Object.entries(R89_FILES)) if (existsSync(resolve(ROOT, file))) ENTRIES[name] = file;

async function bundle(out, entries) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      lib: { entry: entries, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(entries)) mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  return mod;
}

const R = makeReporter('СМОУК ПОСТА SUMWOLF-363 (ПСТ-1…5, Ф4-ПСТ-2, Ф4-ЩИТ)');
const m = await bundle(OUT, ENTRIES);
const T = makeTools(m);
const { stepSim } = m.sim;
const { createSimState, snapshotOf } = m.state;
const { stateHashOf } = m.hash;
const { isFree, slide, MOVED_NONE } = m.collision;
const { floorUnder } = m.world;
const { seesTargetHimself } = m.ai;
const { killEnemy, makeNoise } = m.combat;
const { COMBAT, ENEMIES, GUARD_SHIELD, PLAYER, POST, PUPPETEER, WEAPONS, HEIGHTS } = m.stats;

const SEED = 20261209;
const LEASH = POST.leashRadiusCells;
const TPS = 60;
/** Шаг врага за тик, клеток. */
const stepOf = (kind) => ENEMIES[kind].speedPerSec / TPS;
/** Предел ПСТ-5: поводок плюс шаг тела. */
const limitOf = (kind) => LEASH + stepOf(kind) + 1e-9;
const dPost = (e) => Math.hypot(e.x - e.post.x, e.y - e.post.y);
const inPostCell = (e) => Math.floor(e.x) === Math.floor(e.post.x) && Math.floor(e.y) === Math.floor(e.post.y);
const f3 = (v) => v.toFixed(3);

// ---------- фабрики фикстур ----------

/** Арена w×h: пустая, замкнутая стенами; blocks — прямоугольники стен [[x, y, w, h], …]. */
function arenaCells(w, h, blocks = []) {
  const cells = new Array(w * h).fill(0);
  for (let x = 0; x < w; x++) {
    cells[x] = 1;
    cells[(h - 1) * w + x] = 1;
  }
  for (let y = 0; y < h; y++) {
    cells[y * w] = 1;
    cells[y * w + w - 1] = 1;
  }
  for (const [bx, by, bw, bh] of blocks) {
    for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) cells[y * w + x] = 1;
  }
  return cells;
}

/** Рейд плоской арены. */
function flatRaid(w, h, blocks, spawns, player = { x: w / 2, y: h - 1.5, angle: 0 }, evac = { x: w - 1.5, y: h - 1.5 }) {
  return { map: { width: w, height: h, cells: arenaCells(w, h, blocks) }, doors: [], spawns, playerSpawns: [player], passTiers: {}, secrets: [], evacPos: evac };
}

/**
 * Плато с кромкой (как tests/sim/fall-smoke.mjs plateauMap): 16×10, плато
 * x=1..5, y=1..3 на высоте `drop`; всё остальное — пол 0; потолок 96.
 * С лестницей `stairs` — ступени по x=6: (6;1)=drop−3·k… до 0 (ширина 1).
 */
function plateauMap(drop, stairs = false) {
  const w = 16;
  const h = 10;
  const cells = arenaCells(w, h);
  const floorH = new Uint8Array(w * h);
  const ceilH = new Uint8Array(w * h).fill(96);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 5; x++) floorH[y * w + x] = drop;
  if (stairs) {
    // Лестница на юг от плато: столбец x=3, строки y=4…; ступени по 3 до 0.
    const n = Math.floor(drop / 3) - 1;
    for (let k = 1; k <= n; k++) floorH[(3 + k) * w + 3] = drop - 3 * k;
  }
  return { width: w, height: h, cells, zones: [], floorH, ceilH };
}

function raidOn(map, spawns, player) {
  return { map, doors: [], spawns, playerSpawns: [player], passTiers: {}, secrets: [], evacPos: { x: map.width - 1.5, y: map.height - 1.5 } };
}

/**
 * Настил R3 в миниатюре (заклинивание на полуступени): 8×9, всё свободное —
 * настил 12; лесенка шириной 2 (x=3..4): строки y=2..5 — пол 12, 15, 18, 21
 * (ступени по 3); верхняя ступень — «гнездо» (пост). Юго-запад — карман за
 * перегородкой (стена y=6, x=1..2): там оперативник вне поля зрения. Потолок 64.
 */
function stairMap() {
  const w = 8;
  const h = 9;
  const cells = arenaCells(w, h, [[1, 6, 2, 1]]);
  const floorH = new Uint8Array(w * h).fill(12);
  const ceilH = new Uint8Array(w * h).fill(64);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (cells[y * w + x] !== 0) floorH[y * w + x] = 0;
  }
  for (let k = 0; k < 4; k++) for (let x = 3; x <= 4; x++) floorH[(2 + k) * w + x] = 12 + 3 * k;
  return { width: w, height: h, cells, zones: [], floorH, ceilH };
}

/** Журнал событий без повторов: события живут окно 60 тиков, ключ — seq. */
function makeTap() {
  const seen = new Set();
  return (s) => s.events.inWindow(s.tick).filter((ev) => !seen.has(ev.seq) && seen.add(ev.seq));
}

/** Игрок бессмертен (пробы ИИ, не боя): HP восстанавливается каждый тик. */
const god = (s) => {
  const p = s.players[0];
  p.hp = p.maxHp;
};

const postOf = (s, x, y) => s.entities.find((e) => e.post !== null && e.post.x === x && e.post.y === y);

// ═══════════════════════════════════════════════════════════════════════════
// A. Контракт ПСТ-1
// ═══════════════════════════════════════════════════════════════════════════
R.section('A. Контракт ПСТ-1 (entities.ts, state.ts; Ф4-ПСТ-1)');
{
  const facing = -Math.PI / 3;
  const s = createSimState(SEED, flatRaid(14, 10, [], [
    { kind: 'corsair', x: 3.5, y: 3.5, angle: facing, post: true },
    { kind: 'raider', x: 10.5, y: 3.5 },
  ]));
  const [posted, plain] = s.entities;
  R.ok('Ф4-ПСТ-1: POST.leashRadiusCells = 3 = PUPPETEER.leashRadiusCells (поводок босса и постового равны — В-14)', POST.leashRadiusCells === 3 && POST.leashRadiusCells === PUPPETEER.leashRadiusCells, `${POST.leashRadiusCells} / ${PUPPETEER.leashRadiusCells}`);
  R.ok('флаг post → EntityState.post — точка СПАВНА (x, y спавна); без флага — null', posted.post !== null && posted.post.x === 3.5 && posted.post.y === 3.5 && plain.post === null);
  R.ok('угол спавна постового хранится ИИ (AiState.postAngle); у врага без поста не читается (0)', posted.ai.postAngle === facing && plain.ai.postAngle === 0, `${posted.ai.postAngle}`);
  R.ok('контракт данных: пост бывает только у рядового — у босса, куклы и предмета EntityState.post = null', (() => {
    const q = createSimState(SEED, flatRaid(14, 10, [], [
      { kind: 'collector', x: 7.5, y: 2.5 },
      { kind: 'puppet', x: 5.5, y: 5.5, insurance: true },
      { kind: 'item', x: 9.5, y: 5.5, spriteKey: 'item:medkit', itemId: 'medkit' },
    ]));
    return q.entities.every((e) => e.post === null);
  })());
  R.throws('post у предмета — ошибка данных Рейда (spawnEntities)', () => createSimState(SEED, flatRaid(14, 10, [], [{ kind: 'item', x: 9.5, y: 5.5, spriteKey: 'item:medkit', itemId: 'medkit', post: true }])), 'несёт post');
  R.throws('post у босса — ошибка данных: у босса поводок уже есть', () => createSimState(SEED, flatRaid(14, 10, [], [{ kind: 'collector', x: 7.5, y: 2.5, post: true }])), 'Пост бывает только у рядового');
  R.throws('post у куклы — ошибка данных: куклу ведёт Кукловод', () => createSimState(SEED, flatRaid(14, 10, [], [{ kind: 'puppet', x: 5.5, y: 5.5, insurance: true, post: true }])), 'Пост бывает только у рядового');
  const snap = snapshotOf(s);
  R.ok('флаг и точка поста в снапшот не идут: у сущностей снимка нет полей post / postAngle', snap.entities.every((e) => !('post' in e) && !('postAngle' in e)));
}

// ═══════════════════════════════════════════════════════════════════════════
// B. Патруль постового (ПСТ-2)
// ═══════════════════════════════════════════════════════════════════════════
R.section('B. Патруль ПСТ-2: стоит в клетке поста, смотрит по углу спавна, rng не читается');
{
  // Четыре рядовых вида — стрелок, ближник, солдат, гарпунщик (обе атаки): правило общее.
  // Арена 14×14 с тамбуром: оперативник за стеной y=11 (x=5..8) — вне глаз и ушей всех четверых.
  const LOBBY = [[5, 11, 4, 1]];
  const kinds = [
    ['corsair', 2.5, 2.5, -Math.PI / 3],
    ['hiroshima-hunter', 11.5, 2.5, Math.PI * 0.75],
    ['soldier', 2.5, 8.5, 0.2],
    ['corsair-harpooner', 11.5, 8.5, -2.4],
  ];
  const spawnsOf = (post) => kinds.map(([kind, x, y, angle]) => ({ kind, x, y, angle, ...(post ? { post: true } : {}) }));
  const lobbyRaid = (post) => flatRaid(14, 14, LOBBY, spawnsOf(post), { x: 7, y: 12.5, angle: 0 }, { x: 12.5, y: 12.5 });
  /** Клетка спавна — «пост» и для врага без флага: у них сравнивается одно и то же место. */
  const atSpawn = (e, i) => Math.floor(e.x) === Math.floor(kinds[i][1]) && Math.floor(e.y) === Math.floor(kinds[i][2]);
  const spawnD = (e, i) => Math.hypot(e.x - kinds[i][1], e.y - kinds[i][2]);
  const run = (post, ticks) => {
    const s = createSimState(SEED, lobbyRaid(post));
    const st = s.entities.filter((e) => e.enemy !== null).map((e, i) => ({ e, i, inCell: 0, walk: 0, alert: 0, maxD: 0 }));
    for (let t = 0; t < ticks; t++) {
      stepSim(s, []);
      for (const x of st) {
        if (atSpawn(x.e, x.i)) x.inCell++;
        if (x.e.anim === 'walk') x.walk++;
        if (x.e.alerted) x.alert++;
        x.maxD = Math.max(x.maxD, spawnD(x.e, x.i));
      }
    }
    return { s, st };
  };
  const SEC = 60; // окно приёмки Ф4-ПСТ-2 — 60 с; 3600 тиков стоят ~20 мс
  const { s, st } = run(true, SEC * TPS);
  R.ok(`Ф4-ПСТ-2: ${SEC} с без контакта — каждый постовой в клетке поста 100 % тиков (критерий ≥ 90 %; кромки > ПАД-4 — 100 %)`, st.every((x) => x.inCell === SEC * TPS), st.map((x) => `${x.e.kind} ${(x.inCell / (SEC * TPS) * 100).toFixed(1)} %`).join('; '));
  R.ok('ПСТ-2: постовой не бродит — ни одного кадра ходьбы, ни одного выхода из точки поста, тревоги нет', st.every((x) => x.walk === 0 && x.maxD === 0 && x.alert === 0), st.map((x) => `${x.e.kind} walk ${x.walk}, max d ${f3(x.maxD)}`).join('; '));
  R.ok('ПСТ-2: стоит, смотря по углу спавна (угол тела равен углу записи спавна — все четыре вида)', st.every((x, i) => x.e.angle === kinds[i][3]), st.map((x, i) => `${x.e.kind} ${x.e.angle.toFixed(3)} / ${kinds[i][3].toFixed(3)}`).join('; '));
  // rng не читается: пустой Рейд за тик читает генератор сам (мир живой), поэтому
  // сравниваются два Рейда ЗА одно окно — с постовыми и вовсе без врагов. Число
  // чтений при сборке одинаково: у пустого недостающие N вызовов (сдвиги фаз
  // спавна врагов) делаются вручную до окна.
  const afterQuiet = (makeRaid, ticks) => {
    const r = makeRaid();
    const s = createSimState(SEED, r);
    const enemyReads = lobbyRaid(true).spawns.length - r.spawns.length; // сдвиги фаз спавна, которых пустому Рейду не хватает
    for (let i = enemyReads; i > 0; i--) s.rng();
    for (let t = 0; t < ticks; t++) stepSim(s, []);
    return s.rng();
  };
  const emptyRaid = () => flatRaid(14, 14, LOBBY, [], { x: 7, y: 12.5, angle: 0 }, { x: 12.5, y: 12.5 });
  const quietPosted = afterQuiet(() => lobbyRaid(true), SEC * TPS);
  const quietEmpty = afterQuiet(emptyRaid, SEC * TPS);
  const quietRoaming = afterQuiet(() => lobbyRaid(false), SEC * TPS);
  R.ok('ПСТ-2: фазы ENEMY_PATROL для постового не разыгрываются — за 60 с покоя генератор Рейда прочитан ровно столько раз, сколько в пустом Рейде (враги не читали)', quietPosted === quietEmpty, `${quietPosted} / ${quietEmpty}`);
  // Контроль: те же враги без поста бродят и уходят с клетки спавна.
  const free = run(false, SEC * TPS);
  R.ok('контроль: те же враги БЕЗ поста бродят — ходьба есть и клетка спавна покинута (флаг меняет именно патруль)', free.st.every((x) => x.walk > 0 && x.inCell < SEC * TPS), free.st.map((x) => `${x.e.kind} walk ${x.walk}, в клетке ${x.inCell}`).join('; '));
  R.ok('контроль генератора: бродячие за то же окно читают генератор (патруль) — число иное', quietRoaming !== quietEmpty, `${quietRoaming}`);
}
// ═══════════════════════════════════════════════════════════════════════════
// C. Поводок (ПСТ-3), атака как рядовой
// ═══════════════════════════════════════════════════════════════════════════
R.section('C. Поводок ПСТ-3: внутри круга — рядовой своего вида, за кругом — не дальше поводка плюс шаг');
{
  const POST_XY = [3.5, 5.5];
  const WALL = [[10, 2, 1, 7]]; // перегородка x=10, y=2..8: за ней цели не видно
  const mk = (post, kind = 'corsair', blocks = WALL) => createSimState(SEED, flatRaid(16, 10, blocks, [{ kind, x: POST_XY[0], y: POST_XY[1], angle: 0, ...(post ? { post: true } : {}) }]));

  // 1. Внутри поводка постовый неотличим от рядового без поста: тот же сид, те же
  //    команды — хеши побитно равны, пока путь лежит внутри круга поводка.
  {
    const a = mk(true);
    const b = mk(false);
    let equalTicks = 0;
    let leashD = 0;
    let freeD = 0;
    for (let t = 0; t < 240; t++) {
      for (const s of [a, b]) {
        if (t === 0) {
          s.players[0].x = 8.5; // 5 кл от поста: за поводком, в прямой видимости
          s.players[0].y = 5.5;
        }
        stepSim(s, []);
        god(s);
      }
      leashD = dPost(a.entities[0]);
      freeD = Math.hypot(b.entities[0].x - POST_XY[0], b.entities[0].y - POST_XY[1]);
      if (stateHashOf(a) !== stateHashOf(b)) break;
      equalTicks = t + 1;
    }
    R.ok('внутри поводка постовый — рядовой своего вида: сцены с постом и без побитно равны, пока оба идут внутри круга (≥ 90 тиков: реакция + ~2,9 кл пути)', equalTicks >= 90, `равных тиков ${equalTicks}`);
    R.ok('расходятся у окружности поводка: в первый неодинаковый тик постовый уже стоит у цели шага (не дальше поводка), а вольный делает следующий шаг — и уходит за круг', leashD <= LEASH + 1e-9 && freeD > leashD && leashD > LEASH - 0.15, `постовый d ${f3(leashD)}, вольный d ${f3(freeD)}, поводок ${LEASH}`);
  }

  // 2. Цель за поводком: подошёл к окружности, стоит без дрожи и стреляет.
  {
    const s = mk(true);
    const e = s.entities[0];
    const p = s.players[0];
    const tap = makeTap();
    let maxD = 0;
    let goalOut = 0;
    let walkLate = 0;
    let hits = 0;
    let stopTick = -1;
    for (let t = 0; t < 360; t++) {
      if (t === 0) {
        p.x = 8.5;
        p.y = 5.5; // 5 кл от поста — за поводком, в прямой видимости
      }
      stepSim(s, []);
      god(s);
      for (const ev of tap(s)) if (ev.kind === 'playerHit' && Math.hypot(ev.fromX - e.x, ev.fromY - e.y) < 0.01) hits++;
      maxD = Math.max(maxD, dPost(e));
      if (e.ai.mode !== 'patrol' && Math.hypot(e.ai.goalX - e.post.x, e.ai.goalY - e.post.y) > LEASH + 1e-9) goalOut++;
      // Первый тик покоя У ОКРУЖНОСТИ: до этого враг стоит на реакции (замах не начат) — не в счёт.
      if (stopTick < 0 && e.ai.mode === 'chase' && dPost(e) >= LEASH - 0.15 && e.anim !== 'walk') stopTick = t;
      if (stopTick >= 0 && e.anim === 'walk') walkLate++;
    }
    R.ok('цель за поводком (5 кл): постовый подошёл к окружности поводка и не дальше — max d ≤ поводок + шаг (ПСТ-5: «не дальше поводка плюс шаг»)', maxD <= limitOf('corsair'), `max d ${f3(maxD)}, предел ${f3(limitOf('corsair'))}`);
    R.ok('ПСТ-3: цель шага (ai.goalX/Y) в погоне и поиске вся внутри круга поводка вокруг ТОЧКИ поста', goalOut === 0, `выходов цели шага за круг: ${goalOut}`);
    R.ok('граница без дрожи: впервые став у окружности, постовый больше не шагает, пока цель стоит (0 кадров ходьбы)', stopTick > 0 && walkLate === 0, `остановился на тике ${stopTick}, ходьбы после ${walkLate}`);
    R.ok('вступает в бой как рядовой: с границы поводка стреляет по цели (попадания по оперативнику от его позиции)', hits > 0, `попаданий ${hits}`);
    R.ok('устойчивость: после 6 с погони враг в состоянии chase у цели шага (не мечется между режимами)', e.ai.mode === 'chase' && dPost(e) > LEASH - 0.2, `mode ${e.ai.mode}, d ${f3(dPost(e))}`);
  }

  // 3. Ближник (только ближний бой): за поводком не достаёт и не выходит; в радиусе удара — бьёт.
  {
    const s = mk(true, 'hiroshima-hunter');
    const e = s.entities[0];
    const p = s.players[0];
    const tap = makeTap();
    let maxD = 0;
    let farHits = 0;
    let nearHits = 0;
    for (let t = 0; t < 420; t++) {
      if (t === 0) {
        p.x = 8.5;
        p.y = 5.5;
      }
      if (t === 300) {
        // Вплотную к границе поводка: 0,8 кл от стоящего у окружности.
        p.x = e.x + 0.8;
        p.y = e.y;
      }
      stepSim(s, []);
      god(s);
      maxD = Math.max(maxD, dPost(e));
      for (const ev of tap(s)) if (ev.kind === 'playerHit' && Math.hypot(ev.fromX - e.x, ev.fromY - e.y) < 0.01) {
        if (t < 300) farHits++;
        else nearHits++;
      }
    }
    R.ok('ближник-постовой: за поводком стоит у окружности и не наносит удара (цель вне радиуса удара)', farHits === 0 && maxD <= limitOf('hiroshima-hunter'), `ударов издали ${farHits}, max d ${f3(maxD)}`);
    R.ok('ближник-постовой: цель подошла в радиус удара к границе поводка — бьёт, не выходя за поводок', nearHits > 0 && maxD <= limitOf('hiroshima-hunter'), `ударов вблизи ${nearHits}, max d ${f3(maxD)}`);
  }

  // 4. Солдат (держит дистанцию, после очереди смещается вбок): манёвры внутри поводка.
  {
    const s = mk(true, 'soldier');
    const e = s.entities[0];
    const p = s.players[0];
    let maxD = 0;
    let strafed = 0;
    for (let t = 0; t < 20 * TPS; t++) {
      // Цель ходит по дуге за поводком: 7 кл от поста, ±0,8 кл поперёк.
      // Цель — 5 кл от поста (за поводком), ходит по дуге ±0,8 кл поперёк; перед перегородкой.
      p.x = POST_XY[0] + 5;
      p.y = POST_XY[1] + 0.8 * Math.sin(t / 45);
      stepSim(s, []);
      god(s);
      maxD = Math.max(maxD, dPost(e));
      if (e.ai.strafe !== null) strafed++;
    }
    R.ok('солдат-постовой: сближение, отход и смещение вбок после очереди — все внутри повода (20 с, цель ходит по дуге)', strafed > 0 && maxD <= limitOf('soldier'), `смещений вбок ${strafed} тиков, max d ${f3(maxD)}`);
  }

  // 5. Тревога шумом из-за поводка (выстрел за перегородкой): идёт к границе в сторону
  //    источника, ищет там, возвращается.
  {
    const s = mk(true);
    const e = s.entities[0];
    const p = s.players[0];
    p.x = 12.5;
    p.y = 5.5;
    stepSim(s, [{ kind: 'select', slot: 2 }]);
    stepSim(s, [{ kind: 'fire' }]); // шум «Судьи» — 10 кл сквозь стены (ALARM.noisePassesWalls)
    let woke = -1;
    let maxD = 0;
    let goalOut = 0;
    let homeTick = -1;
    let walkAfterHome = 0;
    for (let t = 0; t < 16 * TPS; t++) {
      stepSim(s, []);
      god(s);
      maxD = Math.max(maxD, dPost(e));
      if (woke < 0 && e.ai.mode !== 'patrol') woke = t;
      if (e.ai.mode !== 'patrol' && Math.hypot(e.ai.goalX - e.post.x, e.ai.goalY - e.post.y) > LEASH + 1e-9) goalOut++;
      if (homeTick < 0 && woke >= 0 && e.ai.mode === 'patrol' && dPost(e) < 0.1) homeTick = t;
      if (homeTick >= 0 && t > homeTick && e.anim === 'walk') walkAfterHome++;
    }
    R.ok('тревога шумом за поводком: услышал выстрел, пошёл к источнику — но не дальше повода (слышал и рядовой без поста; поводок — у постового)', woke > 0 && maxD <= limitOf('corsair') && goalOut === 0, `тревога с тика ${woke}, max d ${f3(maxD)}`);
    R.ok('...и, не найдя, вернулся в точку поста и стоит', homeTick > 0 && walkAfterHome === 0, `на посту с тика ${homeTick}`);
  }

  // 6. «Чуять боль своих» у рядовых нет (не вводится — §6.4): раненый вступает в бой
  //    сам и не выводит за поводок; сосед-постовый на посту остаётся в патруле.
  {
    const s = createSimState(SEED, flatRaid(16, 10, [], [
      { kind: 'corsair', x: 3.5, y: 3.5, post: true },
      { kind: 'corsair', x: 12.5, y: 3.5, post: true },
    ]));
    const [hurt, neighbour] = s.entities;
    const p = s.players[0];
    stepSim(s, []);
    // Выстрел оперативника из-за спины соседа: раненый узнаёт позицию бьющего (ALARM.painAlertsWithoutShout), крика нет.
    p.x = 12.5;
    p.y = 8.5; // 5 кл юго-западнее соседа, за поводком обоих
    m.combat.damageEnemy(s, p, hurt, 5, T.NO_HIT);
    let neighbourAlert = 0;
    let maxD = 0;
    let goalOut = 0;
    for (let t = 0; t < 8 * TPS; t++) {
      stepSim(s, []);
      god(s);
      if (neighbour.alerted) neighbourAlert++;
      maxD = Math.max(maxD, dPost(hurt));
      if (hurt.ai.mode !== 'patrol' && Math.hypot(hurt.ai.goalX - hurt.post.x, hurt.ai.goalY - hurt.post.y) > LEASH + 1e-9) goalOut++;
    }
    R.ok('«чуяние боли своих» у рядовых нет: сосед-постовый не почуял ранение соседа — остался на посту в патруле', neighbourAlert === 0 && dPost(neighbour) === 0, `тревога соседа ${neighbourAlert} тиков`);
    R.ok('раненый постовый сам вступает в бой (без крика) и не выходит за поводок', hurt.ai.mode !== 'patrol' && maxD <= limitOf('corsair') && goalOut === 0, `max d ${f3(maxD)}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// D. Возврат (ПСТ-4)
// ═══════════════════════════════════════════════════════════════════════════
R.section('D. Возврат ПСТ-4: потеряв цель, идёт к посту шагом и стоит');
{
  const s = createSimState(SEED, flatRaid(16, 10, [[10, 2, 1, 7]], [{ kind: 'corsair', x: 3.5, y: 5.5, angle: 0.4, post: true }]));
  const e = s.entities[0];
  const p = s.players[0];
  const stepMax = stepOf('corsair') * 1.01;
  let phase = 'contact';
  let prev = { x: e.x, y: e.y };
  let lastD = Infinity;
  let teleports = 0;
  let grows = 0;
  let returnTicks = 0;
  let homeTick = -1;
  let walkAfterHome = 0;
  let awayAfterHome = 0;
  let searchSeen = false;
  let searchGoalOut = 0;
  for (let t = 0; t < 14 * TPS; t++) {
    if (t === 0) {
      p.x = 8.5;
      p.y = 5.5; // перед перегородкой: виден, 5 кл от поста — за поводком
    }
    if (t === 240) {
      p.x = 12.5;
      p.y = 5.5; // за перегородкой: пропал из виду
      phase = 'return';
    }
    stepSim(s, []);
    god(s);
    if (e.ai.mode === 'search') {
      searchSeen = true;
      if (Math.hypot(e.ai.goalX - e.post.x, e.ai.goalY - e.post.y) > LEASH + 1e-9) searchGoalOut++;
    }
    if (phase === 'return' && e.ai.mode === 'patrol') {
    const d = dPost(e);
    const moved = Math.hypot(e.x - prev.x, e.y - prev.y);
    if (moved > stepMax + 1e-9) teleports++;
    if (moved > 0) {
      returnTicks++;
      // Возврат — к посту: дистанция не растёт (обходных манёвров на открытом полу нет).
      if (d > lastD + 1e-6) grows++;
      lastD = d;
    }
    if (homeTick < 0 && d < 0.1) homeTick = t;
    if (homeTick >= 0 && t > homeTick) {
      if (e.anim === 'walk') walkAfterHome++;
      if (d >= 0.1) awayAfterHome++;
    }
    }
    prev = { x: e.x, y: e.y };
  }
  R.ok('потеряв цель, постовый ищет у последней известной позиции — в пределах повода (ПСТ-3: поводок читается и в поиске)', searchSeen && searchGoalOut === 0, `поиск ${searchSeen}, выходов цели шага ${searchGoalOut}`);
  R.ok('ПСТ-4: возврат ШАГОМ по общему правилу пути — сдвиг за тик не больше шага вида (телепорта нет)', returnTicks > 0 && teleports === 0, `тиков ходьбы ${returnTicks}, скачков ${teleports}`);
  R.ok('возврат монотонен: пока идёт к посту, дистанция до поста не растёт', grows === 0, `ростов дистанции ${grows}`);
  R.ok(`ПСТ-4: пришёл в точку поста за ${((homeTick - 240) / TPS).toFixed(1)} с после потери (поиск 5 с + ходьба) и стоит: ни ходьбы, ни выходов из точки`, homeTick > 240 && walkAfterHome === 0 && awayAfterHome === 0, `на посту с тика ${homeTick}, ходьбы после ${walkAfterHome}, выходов ${awayAfterHome}`);
  R.ok('ПСТ-2: вернувшись, смотрит по углу спавна', e.angle === 0.4, `угол ${e.angle.toFixed(4)}`);
}

// ═══════════════════════════════════════════════════════════════════════════
// E. Граница без дрожи; толпа страж и инварианты кадра
// ═══════════════════════════════════════════════════════════════════════════
R.section('E. Граница поводка без дрожи; толпа страж в зале — инварианты кадра');
{
  // 1. Цель колеблется у окружности поводка (то дальше, то ближе на 0,3 кл) и поперёк:
  //    постовый не выходит за «поводок + шаг», не мечется по радиусу и, когда цель
  //    замирает, сам останавливается.
  const s = createSimState(SEED, flatRaid(16, 10, [], [{ kind: 'corsair', x: 3.5, y: 5.5, post: true }]));
  const e = s.entities[0];
  const p = s.players[0];
  let maxD = 0;
  let minD = Infinity;
  let radialBack = 0;
  let reached = false;
  let walkAfterStall = 0;
  let stallTick = -1;
  for (let t = 0; t < 12 * TPS; t++) {
    if (t < 8 * TPS) {
      p.x = 3.5 + LEASH + 0.3 + 0.3 * Math.sin(t / 17); // 3,0…3,6 от поста
      p.y = 5.5 + 0.7 * Math.sin(t / 23);
    } else if (stallTick < 0) {
      stallTick = t;
    }
    stepSim(s, []);
    god(s);
    const d = dPost(e);
    maxD = Math.max(maxD, d);
    if (e.ai.mode === 'chase' && t > 60) minD = Math.min(minD, d);
    if (!reached && e.ai.mode === 'chase' && d >= LEASH - 0.12) reached = true;
    if (reached && t < 8 * TPS && d < LEASH - 0.5) radialBack++;
    if (stallTick >= 0 && t > stallTick + 30 && e.anim === 'walk') walkAfterStall++;
  }
  R.ok('цель колеблется у границы (3,0…3,6 кл) и поперёк: постовый не дальше повода плюс шаг', maxD <= limitOf('corsair'), `max d ${f3(maxD)}`);
  R.ok('нет маятника по радиусу: дойдя до окружности, не отступает к посту, пока цель за поводком (кламп цели, а не переключение режимов)', reached && radialBack === 0, `отступаний ${radialBack}, min d после выхода ${f3(minD)}`);
  R.ok('цель замерла — постовый замер: через 0,5 с после остановки цели ни одного кадра ходьбы', stallTick >= 0 && walkAfterStall === 0, `ходьбы после остановки цели ${walkAfterStall}`);

  // 2. Толпа: четыре стража-узла (guard + post) по углам зала с колонной, игрок в зале.
  //    Все — в пределах повода; инварианты кадра — общие (tests/sim/frame-invariants.mjs).
  const acc = T.newAcc();
  const hall = createSimState(SEED, flatRaid(14, 12, [[6, 5, 2, 2]], [
    { kind: 'corsair', x: 2.5, y: 2.5, angle: 0.5, guard: true, post: true },
    { kind: 'corsair', x: 11.5, y: 2.5, angle: 2.3, guard: true, post: true },
    { kind: 'corsair-harpooner', x: 2.5, y: 9.5, angle: -0.5, guard: true, post: true },
    { kind: 'hiroshima-torturer', x: 11.5, y: 9.5, angle: Math.PI + 0.3, guard: true, post: true },
  ]));
  const hp = hall.players[0];
  let prevSnap = null;
  let hallMax = 0;
  let hallWalkLate = 0;
  for (let t = 0; t < 12 * TPS; t++) {
    if (t === 0) {
      hp.x = 7;
      hp.y = 8.2; // к югу от колонны: виден южной парой
    }
    if (t === 6 * TPS) {
      hp.x = 7;
      hp.y = 3.8; // на север: южные теряют, северные видят
    }
    stepSim(hall, []);
    god(hall);
    const snap = snapshotOf(hall);
    T.checkFrame(hall, acc);
    T.checkEntities(prevSnap, hall, snap, acc);
    T.checkRaid(prevSnap, hall, snap, acc);
    prevSnap = snap;
    for (const g of hall.entities) {
      if (g.post === null || g.dead) continue;
      hallMax = Math.max(hallMax, dPost(g));
      if (t > 4 * TPS && t < 5 * TPS && g.alerted && g.anim === 'walk' && Math.hypot(hp.x - 7, hp.y - 8.2) < 0.01) hallWalkLate++;
    }
  }
  R.ok('четыре стража-узла (guard + post) в зале с колонной: за 12 с боя никто не дальше повода плюс шаг', hallMax <= limitOf('corsair-harpooner'), `max d ${f3(hallMax)}`);
  R.ok('южная пара, стоя у повода, не дрожит, пока цель неподвижна (ходьбы в окне покоя нет)', hallWalkLate === 0, `кадров ходьбы ${hallWalkLate}`);
  T.reportAcc(R, acc, 'толпа страж: инварианты кадра (walk ⇔ сдвинулся, тела не в стенах, скорость, снапшот)');
}

// ═══════════════════════════════════════════════════════════════════════════
// F. Кромка (ПСТ-5) и лесенка
// ═══════════════════════════════════════════════════════════════════════════
R.section('F. Кромка ПСТ-5: постовый кромку не покидает; спуск ступенями и возврат; заклинивание на полуступени');
{
  const scene = (post, drop) => {
    const map = plateauMap(drop);
    const s = createSimState(SEED, raidOn(map, [{ kind: 'corsair', x: 2.5, y: 3.5, angle: Math.PI / 2, ...(post ? { post: true } : {}) }], { x: 13.5, y: 8.5, angle: 0 }));
    const e = s.entities[0];
    const p = s.players[0];
    p.x = 2.5; // под кромкой, в пределах повода по прямой (постановка до первого тика)
    p.y = 5.5;
    let jump = false;
    let maxD = 0;
    let saw = false;
    for (let t = 0; t < 5 * TPS; t++) {
      stepSim(s, []);
      god(s);
      if (e.alerted) saw = true;
      if (floorUnder(map, e.x, e.y) !== drop) jump = true;
      maxD = Math.max(maxD, Math.hypot(e.x - 2.5, e.y - 3.5)); // от точки спавна — «пост» и для контроля без флага
    }
    return { saw, jump, maxD };
  };
  const hi = scene(true, 32);
  const lo = scene(true, 12);
  const control = scene(false, 12);
  R.ok('кромка 32 ед (> ПАД-4): постовый видел цель внизу, кромку не покинул, не дальше повода плюс шаг', hi.saw && !hi.jump && hi.maxD <= limitOf('corsair'), `видел ${hi.saw}, прыжок ${hi.jump}, max d ${f3(hi.maxD)}`);
  R.ok('кромка 12 ед (≤ ПАД-4): постовый кромку НЕ покидает — спрыгивание постовому запрещено (ПСТ-5, fixes SUMWOLF-363)', lo.saw && !lo.jump && lo.maxD <= limitOf('corsair'), `видел ${lo.saw}, прыжок ${lo.jump}, max d ${f3(lo.maxD)}`);
  R.ok('контроль: рядовой БЕЗ поста с кромки 12 ед к видимой цели спрыгивает — действующее правило ИИ (ПАД-4) для прочих не тронуто', control.saw && control.jump, `прыжок ${control.jump}`);

  // Лесенка: постовый в «гнезде» (верхняя ступень 21), цель — на настиле 12 к северо-востоку.
  // Спускается ступенями (≤ Ступени) в пределах повода и после потери цели
  // поднимается обратно на пост.
  {
    const map = stairMap();
    const s = createSimState(SEED, raidOn(map, [{ kind: 'corsair', x: 3.5, y: 5.5, angle: -0.936, post: true }], { x: 1.5, y: 7.5, angle: 0 }));
    const e = s.entities[0];
    const p = s.players[0];
    p.x = 6.3; // настил 12 к северо-востоку от гнезда, 4,7 кл — за поводком, в прямой видимости
    p.y = 1.7;
    let maxD = 0;
    let stuck = 0;
    let stillSince = -1;
    let homeTick = -1;
    let saw = false;
    let floors = [];
    let lastFloor = floorUnder(map, e.x, e.y);
    let end = null;
    for (let t = 0; t < 16 * TPS; t++) {
      if (t === 240) {
        p.x = 1.5; // карман за перегородкой: из виду потерян
        p.y = 7.5;
      }
      stepSim(s, []);
      god(s);
      if (e.alerted) saw = true;
      maxD = Math.max(maxD, dPost(e));
      const f = floorUnder(map, e.x, e.y);
      if (f !== lastFloor) {
        floors.push(f);
        lastFloor = f;
      }
      if (e.anim === 'walk' || e.anim === 'attack') stillSince = t;
      // В погоне (первые 4 с) стоять неподвижно дольше 1,5 с — упёрся.
      if (t < 240 && stillSince >= 0 && t - stillSince > 90) stuck++;
      if (homeTick < 0 && t > 240 && e.ai.mode === 'patrol' && dPost(e) < 0.1) homeTick = t;
      end = { d: dPost(e), floor: f, free: isFree(map, e.x, e.y, e.radius, [], null, s.doors, f) };
    }
    R.ok('лесенка: постовый в гнезде увидел цель на настиле и спустился к ней СТУПЕНЯМИ (21 → 18 → 15 → 12), не дальше повода плюс шаг', saw && maxD <= limitOf('corsair') && floors.slice(0, 3).join() === '18,15,12', `полы: ${floors.join(' → ')}; max d ${f3(maxD)}`);
    R.ok('...не застревает на полуступени (неподвижных прогонов > 1,5 с в погоне нет)', stuck === 0, `застоев ${stuck}`);
    R.ok(`...и после потери цели вернулся НА пост (верхняя ступень 21) за ${homeTick > 0 ? ((homeTick - 240) / TPS).toFixed(1) : '—'} с; положение легально`, homeTick > 240 && end.floor === 21 && end.free, `на посту с тика ${homeTick}, d ${f3(end.d)}, пол ${end.floor}, isFree ${end.free}`);
  }

  // Юнит-проверка slide: заклинивание на полуступени (collision.ts, SUMWOLF-363).
  {
    const map = stairMap();
    const freeAt = (b, floor) => isFree(map, b.x, b.y, b.radius, [], null, null, floor);
    // Спуск: тело врага 0,3 на ступени 15 у её южного края (клетка (4;3)); круг задевает
    // ступень 18 — подъём 3, проходима.
    const down = { x: 4.99, y: 3.89, radius: 0.3 };
    R.ok('предусловие: на ступени 15 у края тело стоит легально (ступень 18 выше на Ступень)', freeAt(down, 15));
    slide(down, 0.027, 0, map, [], null, false);
    R.ok('slide: шаг СО ступени на настил 12 у южного края не проходит — иначе круг входит в ступень 18, ставшую стеной с нового пола, и тело замирает навсегда', down.x === 4.99, `x = ${f3(down.x)}`);
    slide(down, 0, -0.027, map, [], null, false);
    R.ok('slide: шаг к центру ступени (прочь от края) проходит — тело уводит вторая ось', down.y < 3.89 && down.y > 3.5, `y = ${f3(down.y)}`);
    // Подъём: тело на ступени 15 у восточного края лесенки (клетка (4;3)); шаг на юг — ступень 18,
    // а сбоку настил 12: был спуском 3, станет 6.
    const up = { x: 4.84, y: 3.98, radius: 0.3 };
    R.ok('предусловие: у восточного края лесенки тело стоит легально', freeAt(up, 15) && floorUnder(map, up.x, up.y) === 15);
    slide(up, 0, 0.027, map, [], null, false);
    R.ok('slide: шаг на ступень выше у края, где сбоку пол двумя ступенями ниже, тоже не проходит', up.y === 3.98, `y = ${f3(up.y)}`);
    slide(up, -0.027, 0, map, [], null, false);
    R.ok('slide: а шаг к центру лесенки проходит — дальше тело поднимается свободно', up.x < 4.84, `x = ${f3(up.x)}`);
    // Контроль: по центру лесенки тело поднимается ступенями до верхней без отказов.
    const mid = { x: 3.5, y: 2.5, radius: 0.3 };
    let refusals = 0;
    for (let i = 0; i < 200 && floorUnder(map, mid.x, mid.y) < 21; i++) if (slide(mid, 0, 0.027, map, [], null, false) === MOVED_NONE) refusals++;
    R.ok('контроль: по центру лесенки тело поднимается 12 → 21 ступенями без единого отказа', refusals === 0 && floorUnder(map, mid.x, mid.y) === 21, `отказов ${refusals}, пол ${floorUnder(map, mid.x, mid.y)}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// G. Настоящие карты R3/R4
// ═══════════════════════════════════════════════════════════════════════════
R.section('G. Настоящие карты R3/R4: Ф4-ПСТ-2 (60 с без контакта) и «рельса» на вышке R4 (R4-ВС-5)');
{
  /** Стражи-узлы без флага поста получают его (сцена не ждёт content). */
  const withPosts = (raid) => ({ ...raid, spawns: raid.spawns.map((sp) => (sp.kind !== 'item' && sp.guard === true && sp.post !== true ? { ...sp, post: true } : sp)) });
  for (const [name, factory] of [
    ['R3 «Горная стоянка»', m.highlandMap.createHighlandRaidMap],
    ['R4 «Уральский бункер»', m.uralMap.createUralRaidMap],
  ]) {
    const s = createSimState(SEED, withPosts(factory()));
    const stat = s.entities.filter((e) => e.post !== null).map((e) => ({ e, inCell: 0, walk: 0, alert: 0, maxD: 0 }));
    const t0 = Date.now();
    for (let t = 0; t < 60 * TPS; t++) {
      stepSim(s, []);
      for (const x of stat) {
        if (inPostCell(x.e)) x.inCell++;
        if (x.e.anim === 'walk') x.walk++;
        if (x.e.alerted) x.alert++;
        x.maxD = Math.max(x.maxD, dPost(x.e));
      }
    }
    R.ok(`Ф4-ПСТ-2 / ${name}: постовых ${stat.length}; за 60 с без контакта каждый в клетке поста 100 % тиков (≥ 90 %), бродячих среди них нет`, stat.length > 0 && stat.every((x) => x.inCell === 60 * TPS && x.walk === 0 && x.alert === 0), `${stat.map((x) => `${x.e.kind} ${(x.inCell / (60 * TPS) * 100).toFixed(0)} %`).join('; ')}; ${Date.now() - t0} мс`);
  }

  // «Рельса» на вышке R4 (пост на высоте 48, поверхность 32, марш единственный): видит оперативника
  // внизу — стоит на вышке и бьёт, не покидая свой пол; после потери цели возвращается на пост.
  {
    const base = createSimState(SEED, withPosts(m.uralMap.createUralRaidMap()));
    const rail = base.entities.find((e) => e.post !== null && e.kind === 'skarlo-rail');
    if (rail === undefined) {
      R.ok('R4-ВС-5: в данных R4 нет постового вида skarlo-rail — сцена неприменима (данные interim)', false);
    } else {
      const floor0 = floorUnder(base.map, rail.x, rail.y);
      // Клетка, где постовый видит оперативника своим патрульным взглядом, ниже его пола, ближняя к посту.
      let spot = null;
      const map = base.map;
      for (let cy = 1; cy < map.height - 1 && spot === null; cy++) {
        for (let cx = 1; cx < map.width - 1; cx++) {
          const i = cy * map.width + cx;
          if (map.cells[i] !== 0 || map.ceilH[i] - map.floorH[i] < HEIGHTS.minClearanceUnits || map.floorH[i] >= floor0) continue;
          const x = cx + 0.5;
          const y = cy + 0.5;
          if (!isFree(map, x, y, PLAYER.hitRadius, [], null, base.doors, map.floorH[i])) continue;
          const d = Math.hypot(x - rail.post.x, y - rail.post.y);
          if (d > 12) continue;
          if (!seesTargetHimself(rail, base, { id: 0, x, y, detectionPct: 100 }, false)) continue;
          if (spot === null || d < spot.d) spot = { x, y, d };
        }
      }
      if (spot === null) {
        R.ok('R4-ВС-5: с поста «рельсы» не видно ни одной нижней клетки (данные interim) — сцена неприменима', false);
      } else {
        const s = createSimState(SEED, withPosts(m.uralMap.createUralRaidMap()));
        const e = postOf(s, rail.post.x, rail.post.y);
        const p = s.players[0];
        const home = { x: p.x, y: p.y };
        const tap = makeTap();
        let jump = false;
        let maxD = 0;
        let walkLate = 0;
        let hits = 0;
        let homeTick = -1;
        let lost = false;
        for (let t = 0; t < 24 * TPS; t++) {
          if (t === 1) {
            p.x = spot.x;
            p.y = spot.y;
          }
          if (t === 6 * TPS) {
            p.x = home.x;
            p.y = home.y;
          }
          stepSim(s, []);
          god(s);
          if (floorUnder(s.map, e.x, e.y) !== floor0) jump = true;
          maxD = Math.max(maxD, dPost(e));
          if (t >= 5 * TPS && t < 6 * TPS && e.anim === 'walk') walkLate++;
          for (const ev of tap(s)) if (ev.kind === 'playerHit' && Math.hypot(ev.fromX - e.x, ev.fromY - e.y) < 0.01) hits++;
          if (t > 6 * TPS && e.ai.mode === 'patrol') lost = true;
          if (homeTick < 0 && t > 6 * TPS && e.ai.mode === 'patrol' && dPost(e) < 0.1) homeTick = t;
        }
        R.ok(`R4-ВС-5 / Ф4-ИНВ-8: «рельса» на вышке (пол ${floor0}) увидела оперативника на полу ${floorUnder(s.map, spot.x, spot.y)} в ${spot.d.toFixed(1)} кл — кромку НЕ покинула и не дальше повода плюс шаг (марш — единственный: лестница предпочтительнее падения, а постовому прыжок запрещён)`, e.ai.mode !== undefined && !jump && maxD <= limitOf('skarlo-rail'), `прыжок ${jump}, max d ${f3(maxD)}, предел ${f3(limitOf('skarlo-rail'))}`);
        R.ok('...у цели шага стоит без дрожи (ходьбы в последнюю секунду контакта нет)', walkLate === 0, `кадров ходьбы ${walkLate}`);
        R.info(`...бьёт сверху с вышки (справочно: попаданий по оперативнику за 5 с — ${hits}; с 5 кл автонаводка [К] ВЫ-4 до цели на полу может не доставать)`, `${hits}`);
        R.ok(`...потеряв цель, вернулась на пост за ${homeTick > 0 ? ((homeTick - 6 * TPS) / TPS).toFixed(1) : '—'} с`, lost && homeTick > 6 * TPS, `на посту с тика ${homeTick}`);
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// G2. Настоящие карты R8/R9: старт Sim на полных данных, 60 с без контакта, пин постовых
// ═══════════════════════════════════════════════════════════════════════════
R.section('G2. Настоящие карты R8/R9 (данные content): старт Sim, 60 с без контакта (Ф4-ПСТ-2, R8-ВС-5), пин постовых');
/**
 * ПИН ПОСТОВЫХ после 60 с без контакта (сид 20261209): вид@клетка поста по
 * всем постовым Рейда, и каждый стоит в ТОЧКЕ поста бит в бит (x, y равны
 * позиции спавна, угол — углу спавна), без единого кадра ходьбы.
 *
 * Сняты 2026-12-09 с interim-данных content (SUMWOLF-361: R8 «Корабль
 * Кровавых Корсаров», R9 «Подземелья Хиросимы») и правил sim на момент
 * SUMWOLF-363. РАТИФИЦИРУЕТ ВЛАДЕЛЕЦ. Пин держит только постовых: правки
 * прочих спавнов, груза и профилей [К] его не трогают; ломается он от
 * регресса ИИ (постовой ушёл с поста / повернулся / зашагал) либо от
 * переноса самого поста в данных. Ключ — вид и клетка поста, а не id: id
 * зависит от порядка записей спавна и сдвинулся бы от вставки предмета.
 * Переснять после ратификации:  POST_PINS=1 node tests/sim/post-smoke.mjs
 * (печатает фактический состав — вписать сюда тем же коммитом, что и причину).
 */
const RAID_POST_PINS = {
  'R8': 'corsair-harpooner@15,5|corsair-harpooner@18,23|corsair-harpooner@18,31|corsair-harpooner@21,1|corsair@12,1|corsair@12,5|corsair@24,1|corsair@24,5',
  'R9': 'hiroshima-hunter@20,3|hiroshima-hunter@8,3|hiroshima-torturer@10,1|hiroshima-torturer@11,6|hiroshima-torturer@17,6|hiroshima-torturer@18,1',
};
{
  const run = (label, key, factory) => {
    const raid = factory();
    const s = createSimState(SEED, raid);
    const posts = s.entities.filter((e) => e.post !== null);
    const guards = s.entities.filter((e) => e.guard);
    const enemies = s.entities.filter((e) => e.enemy !== null);
    const st = posts.map((e) => ({ e, inCell: 0, walk: 0, alert: 0 }));
    let nan = 0;
    let playerMoved = false;
    const px0 = s.players[0].x;
    const py0 = s.players[0].y;
    for (let t = 0; t < 60 * TPS; t++) {
      stepSim(s, []);
      for (const x of st) {
        if (inPostCell(x.e)) x.inCell++;
        if (x.e.anim === 'walk') x.walk++;
        if (x.e.alerted) x.alert++;
      }
    }
    for (const e of s.entities) if (![e.x, e.y, e.angle, e.hp].every(Number.isFinite)) nan++;
    for (const p of s.players) if (![p.x, p.y, p.angle, p.hp].every(Number.isFinite)) nan++;
    playerMoved = s.players[0].x !== px0 || s.players[0].y !== py0;
    // Пин постовых: точка поста бит в бит (данные не следуют за телом — тело вернулось к данным).
    const offPoint = st.filter((x) => x.e.x !== x.e.post.x || x.e.y !== x.e.post.y || x.e.angle !== x.e.ai.postAngle);
    const fingerprint = posts.map((e) => `${e.kind}@${Math.floor(e.post.x)},${Math.floor(e.post.y)}`).sort().join('|');
    const heights = posts.filter((e) => floorUnder(s.map, e.x, e.y) > 0);
    R.ok(`${label}: старт Sim на полных данных — ${enemies.length} врагов, ${s.entities.length} сущностей; постовых ${posts.length} (на высоте: ${heights.map((e) => `${e.kind} пол ${floorUnder(s.map, e.x, e.y)}`).join(', ') || 'нет'}); стражей-узлов ${guards.length}, с обоими флагами ${s.entities.filter((e) => e.guard && e.post !== null).length}`, enemies.length > 0 && posts.length > 0 && guards.every((e) => e.post !== null), `пост босса: ${s.puppeteerPost === null ? 'нет' : `(${s.puppeteerPost.x};${s.puppeteerPost.y})`}; босс ${s.boss?.kind ?? '—'}`);
    R.ok(`${label}: Ф4-ПСТ-2 / R8-ВС-5 — за 60 с без контакта каждый постовой в клетке поста 100 % тиков, без ходьбы и тревоги; геометрия и ИИ не дают NaN; оперативник без команд не сдвинулся`, st.every((x) => x.inCell === 60 * TPS && x.walk === 0 && x.alert === 0) && nan === 0 && !playerMoved && s.outcome === undefined, st.map((x) => `${x.e.kind}@${x.e.post.x};${x.e.post.y} ${(x.inCell / (60 * TPS) * 100).toFixed(0)} %`).join('; '));
    if (process.env.POST_PINS === '1') console.log(`  ..  POST_PINS ${key}: '${fingerprint}',`);
    R.ok(`${label}: пин постовых — состав и клетки постов, каждый в ТОЧКЕ поста бит в бит (x, y, угол спавна), 0 ходьбы (снят 20261209 с interim-данных content 361; ратифицирует владелец; пост перенесён в данных или регресс ИИ — переснять POST_PINS=1)`, fingerprint === RAID_POST_PINS[key] && offPoint.length === 0 && st.every((x) => x.walk === 0), offPoint.length > 0 ? `вне точки поста: ${offPoint.map((x) => `${x.e.kind} (${f3(x.e.x)};${f3(x.e.y)}) угол ${x.e.angle.toFixed(3)} / ${x.e.ai.postAngle.toFixed(3)}`).join('; ')}` : (fingerprint === RAID_POST_PINS[key] ? fingerprint : `фактически ${fingerprint}`));
    return { s, raid };
  };
  if (m.corsairMap === undefined || m.hiroshimaMap === undefined) {
    R.info('карты R8/R9 в src/sim/data отсутствуют (interim content 361) — секция пропущена', `${Object.keys(R89_FILES).filter((k) => m[k] === undefined).join(', ')}`);
  } else {
    // Словари ключей — данные Рейда (RaidMapData.passTiers/passNames/passKinds);
    // sim переносит имена и роды в состояние (SimState.passNames / passKinds).
    const r8 = run('R8 «Корабль Кровавых Корсаров»', 'R8', m.corsairMap.createCorsairShipRaidMap);
    const r9 = run('R9 «Подземельи Хиросимы»', 'R9', m.hiroshimaMap.createHiroshimaRaidMap);
    const tiers8 = Object.entries(r8.raid.passTiers).sort((a, b) => Number(a[0]) - Number(b[0]));
    R.ok('R8: оба яруса — Ключи-трофеи (знак корабля, ключ капитана): словарь задан, имена перенесены в состояние; род не задан — события уходят без passKind (формула 346)', tiers8.map(([, key]) => key).join(',') === 'item:trophy-ship-sign,item:trophy-captain-key' && r8.s.passNames[1] === 'знак корабля' && r8.s.passNames[2] === 'ключ капитана' && Object.keys(r8.s.passKinds).length === 0, `${JSON.stringify(r8.raid.passTiers)} / ${JSON.stringify(r8.s.passNames)} / passKinds ${JSON.stringify(r8.s.passKinds)}`);
    R.ok('R9: passKinds валидны — ярус 1 «пропуск МИСП погибшей группы» (misp), ярус 2 «ритуальный клинок палача» (trophy); validatePassKinds/validatePassNames старт не остановили (трофей с именем — 371; имя пропуска 28 зн называет род и в пределе 31 — 371/359)', r9.s.passKinds[1] === 'misp' && r9.s.passKinds[2] === 'trophy' && r9.s.passNames[1] === 'пропуск МИСП погибшей группы' && r9.s.passNames[2] === 'ритуальный клинок палача', `${JSON.stringify(r9.s.passKinds)} / ${JSON.stringify(r9.s.passNames)}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// G3. Проба «баланс-гнезда» (репер плейтеста; MEDIUM-факс ревьюера BALANCE)
// ═══════════════════════════════════════════════════════════════════════════
R.section('G3. Проба «баланс-гнезда»: R8, гнездо-гарпунщик (пол 64) — клетки палубы, видимые и обстреливаемые за 5 с');
/**
 * РЕПЕР ПЛЕЙТЕСТА (без пина порога — по факсу ревьюера BALANCE): геометрия настоящей
 * R8, из врагов — только гнездо-гарпунщик (изоляция от крика соседей). Выборка —
 * свободные стоячие клетки палубы (пол 32), оперативник в центре клетки, окно 5 с.
 *  - ПАТРУЛЬ (FOV 110°): гнездо на посту, смотрит по углу спавна (90° — на юг, в палубу).
 *  - НАСТОРОЖЕН (FOV 220°): разбужен шумом из точки в 6 кл по углу спавна, вышел к
 *    стойке у края гнезда и смотрит на известную позицию.
 * «Видит» — своими глазами (seesPlayer); «открывает огонь» — начата дальняя атака;
 * «попадания» — playerHit от его позиции.
 * Факт-числа на 2026-12-09 (168 клеток): патруль — видят 31, открывают огонь 18,
 * попадания 18; насторожен — видят 66, открывают огонь 47, попадания 44
 * (репер ревьюера: 30/17 и 66/45). Спека R8-ВС-3 «≥ 40 / ≥ 40» — геометрический пин
 * (LOS + автонаводка) остаётся в BALANCE-смоуке с пометкой: поведенческий охват
 * патруля ниже 40 — гнездо «слепое» на ¾ палубы, пока его не поднять шумом.
 * Вопрос высоты гнезда 64 — game-designer (задача заведена).
 */
{
  if (m.corsairMap === undefined) {
    R.info('карта R8 отсутствует (interim content 361) — проба гнезда пропущена', '');
  } else {
    const raid = m.corsairMap.createCorsairShipRaidMap();
    const probe = createSimState(SEED, raid);
    const nest = probe.entities.find((e) => e.post !== null && e.kind === 'corsair-harpooner' && floorUnder(probe.map, e.x, e.y) === 64);
    if (nest === undefined) {
      R.ok('R8: в данных нет постового гарпунщика на полу 64 (воронье гнездо) — проба неприменима (данные interim)', false);
    } else {
      const map = probe.map;
      const deck = [];
      for (let cy = 1; cy < map.height - 1; cy++) {
        for (let cx = 1; cx < map.width - 1; cx++) {
          const i = cy * map.width + cx;
          if (map.cells[i] !== 0 || map.floorH[i] !== 32 || map.ceilH[i] - map.floorH[i] < HEIGHTS.minClearanceUnits) continue;
          const x = cx + 0.5;
          const y = cy + 0.5;
          if (isFree(map, x, y, T.BODY_RADIUS, [], null, probe.doors, 32)) deck.push({ x, y }); // радиус тела оперативника
        }
      }
      const nestOnly = { ...raid, spawns: raid.spawns.filter((sp) => sp.kind === nest.kind && Math.floor(sp.x) === Math.floor(nest.post.x) && Math.floor(sp.y) === Math.floor(nest.post.y)) };
      const SEC = 5;
      const sample = (mode, cell) => {
        const s = createSimState(SEED, nestOnly);
        const e = s.entities[0];
        const p = s.players[0];
        const seen = new Set();
        let saw = false;
        let fired = false;
        let hits = 0;
        if (mode === 'alert') {
          makeNoise(s, e.post.x + Math.cos(e.angle) * 6, e.post.y + Math.sin(e.angle) * 6, 20);
          for (let t = 0; t < 3 * TPS; t++) {
            stepSim(s, []);
            god(s);
          }
        }
        for (let t = 0; t < SEC * TPS; t++) {
          if (t === 0) {
            p.x = cell.x;
            p.y = cell.y;
          }
          stepSim(s, []);
          god(s);
          if (e.ai.seesPlayer) saw = true;
          if (e.ai.attack !== null && e.ai.attack.kind === 'ranged') fired = true;
          for (const ev of s.events.inWindow(s.tick)) {
            if (ev.kind !== 'playerHit' || seen.has(ev.seq)) continue;
            seen.add(ev.seq);
            if (Math.hypot(ev.fromX - e.x, ev.fromY - e.y) < 0.02) hits++;
          }
        }
        return { saw, fired, hits, floor: floorUnder(map, e.x, e.y), d: dPost(e) };
      };
      const sweep = (mode) => {
        let saw = 0;
        let fired = 0;
        let hit = 0;
        let maxD = 0;
        let leftFloor = 0;
        for (const cell of deck) {
          const r = sample(mode, cell);
          if (r.saw) saw++;
          if (r.fired) fired++;
          if (r.hits > 0) hit++;
          maxD = Math.max(maxD, r.d);
          if (r.floor !== floorUnder(map, nest.x, nest.y) || r.d > limitOf(nest.kind)) leftFloor++;
        }
        return { saw, fired, hit, maxD, leftFloor };
      };
      const patrol = sweep('patrol');
      const alert = sweep('alert');
      R.ok(`гнездо-гарпунщик (${nest.post.x};${nest.post.y}), пол ${floorUnder(map, nest.x, nest.y)}, угол спавна ${((nest.angle * 180) / Math.PI).toFixed(0)}°: выборка — ${deck.length} клеток палубы (пол 32); прогон состоялся`, deck.length > 0 && patrol.saw > 0 && patrol.fired > 0 && patrol.hit > 0, `${deck.length} клеток`);
      R.ok('патруль (FOV 110°) и настороженный (FOV 220°): огонь открывают только по видимым, попадания — только там, где стрелял; настороженный видит и стреляет не хуже патрульного', patrol.fired <= patrol.saw && patrol.hit <= patrol.fired && alert.fired <= alert.saw && alert.hit <= alert.fired && alert.saw >= patrol.saw && alert.fired >= patrol.fired, `патруль ${patrol.saw}/${patrol.fired}/${patrol.hit}; настороженный ${alert.saw}/${alert.fired}/${alert.hit} (видят/стреляют/попадают)`);
      R.ok('за всё время пробы гнездо кромку не покинуло и из повода не вышло (пол 64 > ПАД-4; прыжок запрещён)', patrol.leftFloor === 0 && alert.leftFloor === 0 && alert.maxD <= limitOf(nest.kind), `max d ${f3(Math.max(patrol.maxD, alert.maxD))}, предел ${f3(limitOf(nest.kind))}`);
      R.info(`РЕПЕР ПЛЕЙТЕСТА (факт-числа, без пина порога; репер ревьюера BALANCE: патруль 30/17, настороженный 66/45; геометрический пин R8-ВС-3 «≥ 40/≥ 40» — в BALANCE-смоуке с пометкой): из ${deck.length} клеток палубы за 5 с видят / открывают огонь / попадания — патруль ${patrol.saw} / ${patrol.fired} / ${patrol.hit}; настороженный ${alert.saw} / ${alert.fired} / ${alert.hit}. Вопрос высоты гнезда 64 — game-designer`, '');
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// H. Детерминизм
// ═══════════════════════════════════════════════════════════════════════════
R.section('H. Детерминизм: тот же сид и команды — идентичные снапшоты (ADR-0002)');
{
  const run = (seed) => {
    const s = createSimState(seed, flatRaid(14, 12, [[6, 5, 2, 2]], [
      { kind: 'corsair', x: 2.5, y: 2.5, post: true },
      { kind: 'hiroshima-hunter', x: 11.5, y: 2.5, post: true },
      { kind: 'soldier', x: 2.5, y: 9.5, post: true },
      { kind: 'corsair-harpooner', x: 11.5, y: 9.5, post: true },
    ]));
    const p = s.players[0];
    const hashes = [];
    for (let t = 0; t < 20 * TPS; t++) {
      const cmds = [];
      if (t === 0) {
        p.x = 7;
        p.y = 8.2;
      }
      if (t === 5 * TPS) {
        p.x = 7;
        p.y = 3.8;
      }
      if (t === 9 * TPS) {
        p.x = 12.4;
        p.y = 11.2;
      }
      if (t === 12 * TPS + 7) cmds.push({ kind: 'select', slot: 2 });
      if (t > 12 * TPS + 7 && t < 16 * TPS && (t - 12 * TPS) % 23 === 0) cmds.push({ kind: 'fire' });
      stepSim(s, cmds);
      god(s);
      if (t % 30 === 29) hashes.push(stateHashOf(s));
    }
    return hashes;
  };
  const a = run(SEED);
  const b = run(SEED);
  const c = run(SEED + 1);
  R.ok('40 отпечатков за 20 с (погоня, потеря, возврат, шум) — два прогона одного сида побитно равны', a.length === 40 && a.every((h, i) => h === b[i]));
  R.ok('контроль: другой сид даёт другой отпечаток (хеш не выродился в константу)', a.some((h, i) => h !== c[i]));
}

// ═══════════════════════════════════════════════════════════════════════════
// I. Ф4-ЩИТ в живом бою (R3-ДС-3, R4-КР-3; Аура жара Проповедника)
// ═══════════════════════════════════════════════════════════════════════════
R.section('I. Ф4-ЩИТ в живом бою: −10 % за живого стража до −50 %, «Персей» пробивает, все погибли — 0 %');
{
  // Два зала стеной x=10: на западе босс и оперативник, на востоке — стражи (щит
  // радиуса не имеет: страж считается, где бы ни стоял). Стражи-узлы с постами
  // стоят по углам; шум выстрела (10 кл сквозь стены) их поднимает, но поводок
  // держит каждого у своего поста — линию огня на босса они не перекрывают.
  const W = 20;
  const H = 12;
  const WALL_X = 10;
  const raidOf = (spawns) => flatRaid(W, H, [[WALL_X, 1, 1, H - 2]], spawns, { x: 5, y: 10.5, angle: 0 }, { x: 8.5, y: 10.5 });
  const BOSS_XY = [5, 3.5];
  const GUARD_XY = [[12.5, 2.5], [17.5, 2.5], [12.5, 9.5], [17.5, 9.5], [15, 6.5]];
  const GUARD_ROOM = { x: 15, y: 5.5 };
  const judge = WEAPONS.judge;
  /** Урон Судьи по цели до щита: обычный и крит (центральные 20 % броска), [К] COMBAT. */
  const baseOf = (armor) => [Math.max(COMBAT.minDamage, judge.damage - Math.max(0, armor - judge.piercing)), Math.max(COMBAT.minDamage, judge.damage * COMBAT.critMult - Math.max(0, armor - judge.piercing))];
  const shielded = (base, pct) => base.map((b) => Math.max(COMBAT.minDamage, Math.floor((b * (100 - pct)) / 100)));

  /**
   * Стрельба «Судьёй» (hitscan, обойма 5, перезарядка 48 тиков) с тестовым
   * прицеливанием (teleport, tests/sim/ai): оперативник встаёт в точку
   * `stand` и в тик выстрела смотрит на цель; разброс 0,5° на 1,6–2,5 кл меньше
   * силуэта — попадание достоверно. Возвращает [урон, щит на тике выстрела]
   * по попаданиям в цель. Журнал — общий на всё состояние: событие живёт окно,
   * и новый журнал перечитал бы старые попадания (в первой пробе это дало
   * ложное «7 при 20 %»: урон выстрела предыдущего раунда, когда щит был 30 %).
   */
  const shoot = (s, tap, target, stand, want) => {
    const p = s.players[0];
    const out = [];
    let lastShot = -999;
    let shotPct = null;
    for (let t = 0; t < 90 * TPS && out.length < want && !target.dead; t++) {
      const cmds = [];
      if (s.tick - lastShot >= judge.cooldownTicks) {
        p.x = stand.x;
        p.y = stand.y;
        p.angle = Math.atan2(target.y - p.y, target.x - p.x);
        cmds.push({ kind: 'fire' });
        lastShot = s.tick;
        shotPct = s.guardShieldPct();
      }
      stepSim(s, cmds);
      god(s);
      for (const ev of tap(s)) if (ev.kind === 'enemyHit' && ev.entityId === target.id && shotPct !== null) out.push([ev.damage, shotPct]);
    }
    return out;
  };
  /** Один страж гибнет от тех же выстрелов: ближний к точке стрельбы живой (первая цель по лучу). */
  const killOneGuard = (s, tap, guards) => {
    let best = null;
    for (const g of guards) {
      if (g.dead) continue;
      if (best === null || Math.hypot(g.x - GUARD_ROOM.x, g.y - GUARD_ROOM.y) < Math.hypot(best.x - GUARD_ROOM.x, best.y - GUARD_ROOM.y)) best = g;
    }
    if (best === null) return null;
    const hits = shoot(s, tap, best, GUARD_ROOM, 999);
    return `${best.kind} −${hits.length} попад.${best.dead ? '' : ' (ЖИВ!)'}`;
  };

  const duel = (label, bossKind, guardKinds) => {
    const s = createSimState(SEED, raidOf([
      { kind: bossKind, x: BOSS_XY[0], y: BOSS_XY[1] },
      ...guardKinds.map((kind, i) => ({ kind, x: GUARD_XY[i][0], y: GUARD_XY[i][1], guard: true, post: true })),
    ]));
    stepSim(s, [{ kind: 'select', slot: 2 }]);
    const tap = makeTap();
    const boss = s.boss;
    const base = baseOf(ENEMIES[bossKind].armor);
    const guards = s.entities.filter((e) => e.guard);
    const STAND = { x: BOSS_XY[0], y: BOSS_XY[1] + 2.5 };
    const seenPct = [];
    const bad = [];
    const pattern = [];
    let hits = 0;
    for (let round = 0; round <= guards.length; round++) {
      const alive = guards.filter((g) => !g.dead).length;
      const got = shoot(s, tap, boss, STAND, 3);
      seenPct.push(s.guardShieldPct());
      for (const [damage, pct] of got) {
        hits++;
        if (!shielded(base, pct).includes(damage)) bad.push(`${damage} ∉ ${shielded(base, pct).join('/')} при ${pct} %`);
      }
      pattern.push(`${alive} живых → ${got.length} попад.`);
      if (alive > 0) pattern.push(killOneGuard(s, tap, guards));
    }
    const want = guardKinds.map((_k, i) => Math.min(GUARD_SHIELD.maxPct, GUARD_SHIELD.perGuardPct * (guardKinds.length - i))).concat([0]);
    R.ok(`${label}: щит по живым стражам в живом бою — 10 % за стражу до потолка 50 %, переключается с каждой гибелью: ${seenPct.join(' → ')} %`, (GUARD_SHIELD.kinds).includes(bossKind) && seenPct.length === want.length && seenPct.every((v, i) => v === want[i]), `ожидалось ${want.join(' → ')}; ${pattern.join(', ')}`);
    R.ok(`${label}: каждый снаряд «Судьи» по боссу несёт ровно floor(урон × (100 − щит) / 100) — обычный и крит (${hits} попаданий)`, hits === (guards.length + 1) * 3 && bad.length === 0, bad[0] ?? `${hits} попаданий`);
    R.ok(`${label}: все стражи погибли — щит 0 %: урон боссу полный (${base.join('/')}), hp босса ${boss.hp} из ${boss.maxHp}`, s.guardShieldPct() === 0 && guards.every((g) => g.dead));
  };

  duel('R3-ДС-3 «Аура трофеев» коллекционера (4 стража)', 'collector', ['highlander', 'highlander', 'highlander', 'highlander-gunner']);
  duel('R4-КР-3 «щит короны» Короля Скар’ло Дей (5 стражей)', 'skarlo-king', ['skarlo', 'skarlo', 'skarlo', 'skarlo-bruiser', 'skarlo-rail']);

  // «Персей» пробивает: Оператор, Схема «Болт» (луч прошивающий) — урон при живых стражах
  // равен урону без щита (пробитие 15 > брони вида).
  const kingRaid = () => raidOf([
    { kind: 'skarlo-king', x: BOSS_XY[0], y: BOSS_XY[1] },
    ...['skarlo', 'skarlo', 'skarlo', 'skarlo-bruiser', 'skarlo-rail'].map((kind, i) => ({ kind, x: GUARD_XY[i][0], y: GUARD_XY[i][1], guard: true, post: true })),
  ]);
  const bolt = (s) => {
    const p = s.players[0];
    const b = s.boss;
    const hp0 = b.hp;
    p.x = b.x;
    p.y = b.y + 2.5;
    p.angle = -Math.PI / 2;
    stepSim(s, [{ kind: 'fire' }]);
    return hp0 - b.hp;
  };
  const live = createSimState(SEED, kingRaid(), 'operator');
  const liveDamage = bolt(live);
  const cleared = createSimState(SEED, kingRaid(), 'operator');
  for (const g of cleared.entities.filter((e) => e.guard)) killEnemy(cleared, cleared.players[0], g, 'damage');
  const clearedDamage = bolt(cleared);
  R.ok(`R4-КР-3: «Персей» (Схема «Болт», Оператор) ПРОБИВАЕТ «щит короны» — при 5 живых стражах (50 %) снял ${liveDamage}, без стражей ${clearedDamage}`, live.guardShieldPct() === 50 && liveDamage === clearedDamage && liveDamage > 0, `${liveDamage} / ${clearedDamage}`);

  // Аура жара Проповедника — то же правило по Искрам-охранницам (тег волны; R1 без постов:
  // Искры бродят и идут на шум, как рядовые).
  {
    const waves = ['wave-1', 'wave-1', 'wave-2', 'wave-2', 'wave-3'];
    const sparkRaid = () => raidOf([
      { kind: 'preacher', x: BOSS_XY[0], y: BOSS_XY[1] },
      ...waves.map((wave, i) => ({ kind: 'raider', x: GUARD_XY[i][0], y: GUARD_XY[i][1], spark: true, wave })),
    ]);
    const s = createSimState(SEED, sparkRaid());
    stepSim(s, [{ kind: 'select', slot: 2 }]);
    const tap = makeTap();
    const boss = s.boss;
    const base = baseOf(ENEMIES.preacher.armor);
    const sparks = s.entities.filter((e) => e.spark && e.wave !== null);
    const seenPct = [];
    const bad = [];
    let hits = 0;
    const STAND = { x: BOSS_XY[0], y: BOSS_XY[1] + 2.5 };
    for (let round = 0; round <= sparks.length; round++) {
      const got = shoot(s, tap, boss, STAND, 3);
      seenPct.push(s.guardShieldPct());
      for (const [damage, pct] of got) {
        hits++;
        if (!shielded(base, pct).includes(damage)) bad.push(`${damage} ∉ ${shielded(base, pct).join('/')} при ${pct} %`);
      }
      if (sparks.some((g) => !g.dead)) killOneGuard(s, tap, sparks);
    }
    R.ok(`Аура жара Проповедника в живом бою: −10 % за живую Искру-охранницу, 5 → 50 % … 0 %: ${seenPct.join(' → ')} %`, seenPct.join() === '50,40,30,20,10,0', seenPct.join(' → '));
    R.ok('...каждый снаряд «Судьи» по Проповеднику — floor(урон × (100 − Аура) / 100), обычный и крит', hits >= 18 && bad.length === 0, bad[0] ?? `${hits} попаданий`);
    // «Персей» пробивает Ауру жара (PREACHER.auraPiercedByPerseus): Болт при 5 живых Искрах — полный урон.
    const liveS = createSimState(SEED, sparkRaid(), 'operator');
    const liveDmg = bolt(liveS);
    const gone = createSimState(SEED, sparkRaid(), 'operator');
    for (const g of gone.entities.filter((e) => e.spark && e.wave !== null)) killEnemy(gone, gone.players[0], g, 'damage');
    const goneDmg = bolt(gone);
    R.ok(`«Персей» пробивает Ауру жара: Болт по Проповеднику при 5 живых Искрах снял ${liveDmg} — столько же, сколько без охраны (${goneDmg})`, liveS.guardShieldPct() === 50 && liveDmg === goneDmg && liveDmg > 0, `${liveDmg} / ${goneDmg}`);
  }
}

const ok = R.finish();
process.exit(ok ? 0 : 1);
