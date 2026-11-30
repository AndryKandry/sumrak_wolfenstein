/**
 * Смоук ОТРЯДА в sim (SUMWOLF-148; перенос из tmp/ot0/squad-smoke.mjs —
 * tmp/ не коммитится, регрессионная защита семантики Отряда — в tests/). Запуск:
 *   npm run test:squad   (или node tests/sim/squad-smoke.mjs)
 *
 * Vite собирает src/sim в ESM-бандл (tmp/sim-squad-smoke), проверки идут в node,
 * без DOM. Постановки — критерии ОТ-2…ОТ-5, ОТ-9, ОТ-10 спеки баланса §8 и
 * ADR-0007 п. 2–3, 6:
 *   1. Состав Отряда: места, классы, Точки входа, Ведущий;
 *   2. Команды с адресатом: маршрут, отбраковка, порядок (номер, прибытие);
 *   3. Движение обоих; тела и огонь по своим (ОТ-3);
 *   4. Урон обоим; ИИ по нескольким целям;
 *   5. Гибель одного — не исход, Ведущий переходит; гибель всех — исход;
 *   6. Эвакуация: любой живой (ОТ-5);
 *   7. «Убито» — стрелку; события — с номером места;
 *   8. Подборы: первый прошедший по номеру; способности — на себя (ОТ-9);
 *   9. Детерминизм: тот же сид и команды N мест → тот же прогон; Таймер общий;
 *   10. «Прицельный луч» (ОТ-10): солдат достаёт цель сквозь Разведчика;
 *       перевыбор цели каждым тиком (ai.ts, nearestVisibleTarget).
 */
import { createHash } from 'node:crypto';
import { bundle } from './squad/bundle.mjs';

const m = await bundle();
const { createSimState, snapshotOf } = m.state;
const { stepSim } = m.sim;
const { damagePlayer, damageEnemy, killEnemy } = m.combat;
const { nearestVisibleTarget } = m.ai;
const S = m.stats;
const REID = 20261125;
/** Свой ГПСЧ сценария (вне sim): детерминированный «ввод» секции 9. */
const lcg = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
let oks = 0;
const fails = [];
const ok = (name, cond, info = '') => {
  if (cond) oks++;
  else fails.push(`${name}${info ? ` — ${info}` : ''}`);
  console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}${info ? `  [${info}]` : ''}`);
};
const section = (t) => console.log(`\n== ${t} ==`);
/** '' — бросило с ожидаемым текстом; иначе — почему проверка не сошлась. */
const throws = (fn, part) => {
  try {
    fn();
    return 'не бросил';
  } catch (e) {
    return part !== undefined && !String(e.message).includes(part) ? `не то сообщение: ${e.message}` : '';
  }
};
const NO_HIT = { piercing: 0, piercesSlaveShield: false, painBonusPct: 0 };

/** Арена: пустая комната w×h со стенами по периметру; Отряд — у западной стены. */
const arena = (w, h, spawns, cls0 = '', mates = [], extra = {}) => {
  const cells = new Array(w * h).fill(0);
  for (let x = 0; x < w; x++) {
    cells[x] = 1;
    cells[(h - 1) * w + x] = 1;
  }
  for (let y = 0; y < h; y++) {
    cells[y * w] = 1;
    cells[y * w + w - 1] = 1;
  }
  for (const [cx, cy] of extra.walls ?? []) cells[cy * w + cx] = 1;
  const at = [[1.5, 1.5], [1.5, 2.5], [1.5, 3.5], [1.5, 4.5], [2.5, 3.5]].map(([x, y]) => ({ x, y, angle: 0 }));
  return createSimState(extra.seed ?? REID, {
    map: { width: w, height: h, cells, zones: [] }, doors: [], spawns, playerSpawns: at,
    passTiers: {}, secrets: [], evacPos: extra.evac ?? { x: w - 2.5, y: h - 2.5 },
  }, cls0, mates);
};
const step = (s, n, each) => {
  for (let i = 0; i < n; i++) {
    stepSim(s, each ? each(i) : []);
    if (s.outcome !== undefined) break;
  }
};
/** События Рейда — в длинный список (окно журнала короче прогона). */
const logOf = (s) => {
  const seen = new Set();
  const all = [];
  return () => {
    for (const e of snapshotOf(s).events) {
      if (!seen.has(e.seq)) {
        seen.add(e.seq);
        all.push(e);
      }
    }
    return all;
  };
};
const P = (s, i) => s.players[i];
const put = (p, x, y, angle = 0) => {
  p.x = x;
  p.y = y;
  p.angle = angle;
};
/** Оператор со «Шаром» в руках: «Болт» → «Шар» одной пересборкой (словарь Схем по кругу). */
const ballOperator = (spawns, mates) => {
  const s = arena(24, 6, spawns, 'operator', mates);
  stepSim(s, [{ kind: 'scheme' }]);
  step(s, 61);
  step(s, 1, () => [{ kind: 'trigger', held: false }]);
  return s;
};

// ─────────────────────────────────────────────────────────────────────────────
section('1. Состав Отряда: места, классы, Точки входа, Ведущий');
{
  const s = createSimState(REID, m.world.STUB_RAID, 'warrior', ['medic', 'scout']);
  const sn = snapshotOf(s);
  ok('три оперативника по местам: players[i].id === i', sn.players.length === 3 && sn.players.every((p, i) => p.id === i));
  ok('классы по местам: место 0 — третий аргумент, 1.. — четвёртый', sn.players.map((p) => p.classId).join() === 'warrior,medic,scout', sn.players.map((p) => p.classId).join());
  ok('стартовые HP — класса каждого места: 100 / 90 / 70', sn.players.map((p) => p.hp).join() === '100,90,70', sn.players.map((p) => p.hp).join());
  ok('каждый на своей Точке входа (RaidMapData.playerSpawns[i])', s.players.every((p, i) => p.x === m.world.STUB_RAID.playerSpawns[i].x && p.y === m.world.STUB_RAID.playerSpawns[i].y && p.angle === m.world.STUB_RAID.playerSpawns[i].angle));
  ok('поля player в корне снапшота нет (сокращение сингла снято, SUMWOLF-163): оперативник кадра — только players[leadPlayerId]', !('player' in sn) && sn.players[sn.leadPlayerId] !== undefined);
  ok('Ведущий — первый живой: leadPlayerId 0', sn.leadPlayerId === 0);
  ok('живые — цели: s.targets = [0, 1, 2]', s.targets.map((p) => p.id).join() === '0,1,2' && s.solids.slice(0, 3).every((b, i) => b === s.players[i]));
  ok('никто не погиб: dead false, кадр idle', sn.players.every((p) => !p.dead && p.anim === 'idle'));
  ok('дубликаты классов разрешены (SQUAD.allowDuplicateClasses, ОТ-2)', S.SQUAD.allowDuplicateClasses === true && createSimState(REID, m.world.STUB_RAID, 'warrior', ['warrior', 'warrior']).players.length === 3);

  const five = createSimState(REID, m.raidmap.createRaidMap(), 'warrior', ['medic', 'scout', 'engineer', 'operator']);
  ok('авторская карта: Отряд из 5 стартует на пяти разных Точках входа (ОТ-1)', five.players.length === 5 && new Set(five.players.map((p) => `${p.x},${p.y}`)).size === 5);
  step(five, 600);
  ok('Отряд из 5 тикает 600 тиков без исхода', five.outcome === undefined && five.tick === 600);

  const four = createSimState(REID, m.world.STUB_RAID, '', ['', '', '']);
  step(four, 300);
  ok('Отряд из 4 без класса тикает (фикстуры смоуков)', four.players.length === 4 && four.tick === 300);

  const over = throws(() => createSimState(REID, m.world.STUB_RAID, '', ['', '', '', '', '']), 'SQUAD_MAX');
  ok('шесть оперативников — ошибка старта (SQUAD_MAX)', over === '', over);
  const nospawn = throws(() => createSimState(1, { ...m.world.STUB_RAID, playerSpawns: m.world.STUB_RAID.playerSpawns.slice(0, 2) }, '', ['', '']), 'места 2');
  ok('месту нет Точки входа — ошибка старта с именем места', nospawn === '', nospawn);
  const nodata = throws(() => createSimState(1, { ...m.world.STUB_RAID, playerSpawns: undefined }, ''), 'playerSpawns');
  ok('данные без playerSpawns — честная ошибка данных', nodata === '', nodata);
  const badclass = throws(() => createSimState(REID, m.world.STUB_RAID, '', ['sniper']), 'sniper');
  ok('неизвестный класс места 1 — ошибка старта', badclass === '', badclass);
  const single = createSimState(REID, m.world.STUB_RAID, 'medic');
  ok('вызов с двумя-тремя аргументами — Отряд из одного (сингл)', single.players.length === 1 && single.players[0].classId === 'medic' && snapshotOf(single).leadPlayerId === 0);
}

// ─────────────────────────────────────────────────────────────────────────────
section('2. Команды с адресатом: маршрут, отбраковка, порядок (номер, прибытие)');
{
  const s = arena(20, 6, [], '', ['medic']);
  step(s, 10, () => [{ kind: 'move', dir: 1, playerId: 1 }]);
  ok('команда с playerId 1 ведёт ТОЛЬКО оперативника 1', P(s, 1).x > 2 && P(s, 0).x === 1.5, `x0 ${P(s, 0).x}, x1 ${P(s, 1).x.toFixed(2)}`);
  ok('идущий показывает кадр walk, стоящий — idle', snapshotOf(s).players.map((p) => p.anim).join() === 'idle,walk', snapshotOf(s).players.map((p) => p.anim).join());
  step(s, 1, () => [{ kind: 'move', dir: 0, playerId: 1 }]);
  const x1 = P(s, 1).x;
  step(s, 10, () => [{ kind: 'move', dir: 1 }]);
  ok('команда без playerId ведёт оперативника 0', P(s, 0).x > 2 && P(s, 1).x === x1, `x0 ${P(s, 0).x.toFixed(2)}, x1 ${P(s, 1).x.toFixed(2)}`);
  step(s, 1, () => [{ kind: 'move', dir: 0 }]);

  const t = arena(20, 6, [], '', ['medic']);
  const tx0 = P(t, 0).x;
  const tx1 = P(t, 1).x;
  for (const bad of [7, -1, 1.5, '1', NaN, true, {}, 2]) {
    stepSim(t, [{ kind: 'move', dir: 1, playerId: bad }]);
  }
  stepSim(t, [{ kind: 'teleport' }]);
  stepSim(t, [{ kind: 'angleDelta', delta: 0.5, playerId: 99 }]);
  ok('адресат вне Отряда / не число / чужой вид команды — без исключения и без эффекта', P(t, 0).x === tx0 && P(t, 1).x === tx1 && t.outcome === undefined);
  // Граница данных в applyCommand (SUMWOLF-192): 1e300 конечное, транспорт его
  // отвергает, sim — тоже (вторая линия): команде месту 1 угол не меняет.
  const a1 = P(t, 1).angle;
  stepSim(t, [{ kind: 'angleDelta', delta: 1e300, playerId: 1 }]);
  ok('недопустимый angleDelta (1e300) месту 1 — отброшен на границе sim: угол не изменился, тик прошёл', P(t, 1).angle === a1 && t.outcome === undefined, `угол ${P(t, 1).angle}`);

  // Одна и та же команда с разными номерами меняет только своего оперативника.
  const a = arena(20, 6, [], 'medic', ['medic']);
  const b = arena(20, 6, [], 'medic', ['medic']);
  const base = [{ kind: 'move', dir: 1 }, { kind: 'turn', dir: 1 }, { kind: 'trigger', held: true }, { kind: 'switch' }, { kind: 'select', slot: 2 }, { kind: 'fire' }];
  for (let i = 0; i < 40; i++) {
    stepSim(a, base);
    stepSim(b, base.map((c) => ({ ...c, playerId: 1 })));
  }
  const pa = snapshotOf(a).players;
  const pb = snapshotOf(b).players;
  // Точка входа у мест разная (ряд 1 и ряд 2): сравнивается всё, кроме номера и координаты y.
  const strip = ({ id, y, classId, maxHp, resource, resourceMax, ...rest }) => rest;
  ok('та же команда с номером 1 даёт оперативнику 1 состояние оперативника 0 (та же команда без номера)', JSON.stringify(strip(pa[0])) === JSON.stringify(strip(pb[1])), `${pa[0].x}/${pb[1].x}; ${pa[0].angle}/${pb[1].angle}`);
  ok('…а сосед не тронут: оба стоят на Точке входа с «Судьёй»', pa[1].x === 1.5 && pa[1].angle === 0 && pb[0].x === 1.5 && pb[0].angle === 0 && pa[1].weaponId === 'judge' && pb[0].weaponId === 'judge');

  // Порядок (номер, прибытие): два Инженера ставят поле одним тиком.
  const e1 = arena(12, 6, [], 'engineer', ['engineer']);
  const e2 = arena(12, 6, [], 'engineer', ['engineer']);
  stepSim(e1, [{ kind: 'special', playerId: 1 }, { kind: 'special' }]);
  stepSim(e2, [{ kind: 'special' }, { kind: 'special', playerId: 1 }]);
  const f1 = e1.entities.filter((e) => e.kind === 'field');
  const f2 = e2.entities.filter((e) => e.kind === 'field');
  ok('спорящих решает номер, а не кто раньше нажал: id Силовых полей — по местам при любом порядке прибытия', f1.length === 2 && f2.length === 2 && f1[0].y === 1.5 && f1[0].id === f2[0].id && f1[1].id === f2[1].id, `e1 ${f1.map((f) => `${f.id}@y${f.y}`).join(' ')}; e2 ${f2.map((f) => `${f.id}@y${f.y}`).join(' ')}`);
}

// ─────────────────────────────────────────────────────────────────────────────
section('3. Движение обоих; тела и огонь по своим (ОТ-3)');
{
  const s = arena(20, 6, [], '', ['medic']);
  step(s, 30, () => [{ kind: 'move', dir: 1 }, { kind: 'move', dir: 1, playerId: 1 }]);
  ok('двое идут: каждый сдвинулся одинаково, каждый по своему ряду', P(s, 0).x > 2.9 && P(s, 0).x === P(s, 1).x && P(s, 0).y === 1.5 && P(s, 1).y === 2.5, `x0 ${P(s, 0).x.toFixed(3)}, x1 ${P(s, 1).x.toFixed(3)}`);
  ok('кадр обоих — walk', snapshotOf(s).players.every((p) => p.anim === 'walk'));
  put(P(s, 0), 4, 1.5);
  put(P(s, 1), 4.3, 1.5);
  P(s, 1).moveIntent = 0; // союзник стоит (постановка: намерение шага снято)
  step(s, 8, () => [{ kind: 'move', dir: 1 }]);
  ok('оперативники друг для друга не тела: 0 прошёл сквозь стоящего союзника', P(s, 0).x > 4.3 && P(s, 1).x === 4.3, `x0 ${P(s, 0).x.toFixed(2)}, x1 ${P(s, 1).x}`);
  put(P(s, 1), P(s, 0).x, P(s, 0).y);
  ok('двое встают в одну точку (ОТ-3)', P(s, 0).x === P(s, 1).x && P(s, 0).y === P(s, 1).y && snapshotOf(s).players.length === 2);

  // Луч сквозь союзника: враг за ним падает, союзник цел (враг далеко — не стреляет).
  const b = arena(24, 6, [{ kind: 'raider', x: 18.5, y: 1.5, angle: 0 }], 'scout', ['warrior']);
  put(P(b, 0), 2.5, 1.5);
  put(P(b, 1), 3.5, 1.5);
  const hpAlly = P(b, 1).hp;
  const raider = b.entities[0];
  step(b, 240, () => [{ kind: 'trigger', held: true }]);
  ok('огонь по своим выключен: очередь «Судьи» сквозь союзника убила врага, союзник цел', raider.dead && P(b, 1).hp === hpAlly && P(b, 0).kills === 1, `raider dead ${raider.dead}, hp союзника ${P(b, 1).hp}/${hpAlly}`);

  const c = ballOperator([{ kind: 'puppet', x: 18.5, y: 1.5, insurance: true }], ['medic']);
  put(P(c, 0), 2.5, 1.5);
  put(P(c, 1), 3.5, 1.5);
  ok('«Шар» в руках (пересборка закончилась)', P(c, 0).arsenal.perseus.scheme === 'ball' && snapshotOf(c).players[0].weaponId === 'perseus');
  const hp1 = P(c, 1).hp;
  stepSim(c, [{ kind: 'fire' }]);
  ok('«Шар» ушёл из дула — пролетел клетку союзника', c.projectiles.length === 1 && c.projectiles[0].x > 3 && P(c, 1).hp === hp1, `x снаряда ${c.projectiles[0]?.x.toFixed(2)}`);
  step(c, 90);
  ok('взорвался на враге в 1,5 клетках от точки, где стоял союзник: союзник цел, враг погиб', P(c, 1).hp === hp1 && c.entities[0].dead && c.projectiles.length === 0, `hp союзника ${P(c, 1).hp}/${hp1}, raider dead ${c.entities[0].dead}`);
}

// ─────────────────────────────────────────────────────────────────────────────
section('4. Урон обоим; ИИ по нескольким целям');
{
  const s = arena(20, 6, [], 'warrior', ['medic']);
  const lost0 = damagePlayer(s, P(s, 0), 10, false, 3.5, 1.5, false);
  const lost1 = damagePlayer(s, P(s, 1), 10, false, 3.5, 1.5, false);
  stepSim(s, []);
  const ev = snapshotOf(s).events.filter((e) => e.kind === 'playerHit');
  ok('урон каждому — по своей Броне: урон атаки 7 (Воин Ордена, 30 %) и 9 (Медик, 10 %); Щит Сил Воина принял удар целиком — потери HP 0', ev[0].damage === 7 && ev[1].damage === 9 && lost0 === 0 && lost1 === 9 && P(s, 0).resource === 43, `${ev.map((e) => e.damage).join('/')} → потеря HP ${lost0}/${lost1}, Щит ${P(s, 0).resource}`);
  ok('события playerHit несут номер жертвы', ev.map((e) => e.playerId).join() === '0,1', JSON.stringify(ev));

  // Цель врага — ближайшая видимая; при равенстве — меньший номер.
  const targets = (place) => {
    const t = arena(20, 6, [{ kind: 'raider', x: 12.5, y: 3.5, angle: Math.PI }], 'warrior', ['medic', 'scout']);
    place(t);
    stepSim(t, []);
    return t;
  };
  const tie = targets((t) => {
    put(P(t, 0), 11.5, 2.5);
    put(P(t, 1), 11.5, 4.5);
    put(P(t, 2), 9.5, 3.5);
  });
  const raider = tie.entities[0];
  ok('враг видит любого живого; при равенстве дистанции — меньший номер (0)', nearestVisibleTarget(raider, tie) === P(tie, 0) && raider.ai.targetId === 0 && raider.ai.mode === 'chase', `targetId ${raider.ai.targetId}, mode ${raider.ai.mode}`);
  ok('известная позиция — про цель, которую видели', raider.ai.knownX === 11.5 && raider.ai.knownY === 2.5);
  const nearer = targets((t) => {
    put(P(t, 0), 11.5, 2.5);
    put(P(t, 1), 11.5, 3.5);
    put(P(t, 2), 9.5, 3.5);
  });
  ok('цель — та, что ближе (1)', nearer.entities[0].ai.targetId === 1 && nearer.entities[0].ai.knownX === 11.5 && nearer.entities[0].ai.knownY === 3.5, `targetId ${nearer.entities[0].ai.targetId}`);
  const nearest2 = targets((t) => {
    put(P(t, 0), 11.5, 2.5);
    put(P(t, 1), 11.5, 4.5);
    put(P(t, 2), 12, 3.5);
  });
  ok('…и снова ближайшая, уже третьим номером (2)', nearest2.entities[0].ai.targetId === 2 && nearest2.entities[0].ai.knownX === 12, `targetId ${nearest2.entities[0].ai.targetId}`);

  // Дальность обнаружения — по классу ЦЕЛИ: Разведчика замечают с половины.
  const d = arena(30, 6, [{ kind: 'raider', x: 15.5, y: 2.5, angle: Math.PI }], 'warrior', ['scout']);
  put(P(d, 0), 6.5, 2.5);
  put(P(d, 1), 6.5, 2.5);
  stepSim(d, []);
  ok('с 9 кл Разведчик не замечен, но рядом Воин — враг насторожен, цель Воин', d.entities[0].ai.mode === 'chase' && d.entities[0].ai.targetId === 0, `targetId ${d.entities[0].ai.targetId}, mode ${d.entities[0].ai.mode}`);
  const d2 = arena(30, 6, [{ kind: 'raider', x: 15.5, y: 2.5, angle: Math.PI }], 'scout', []);
  put(P(d2, 0), 6.5, 2.5);
  stepSim(d2, []);
  ok('Разведчик один с 9 кл — не замечен (тот же расклад)', d2.entities[0].ai.mode === 'patrol' && d2.entities[0].ai.targetId === null, d2.entities[0].ai.mode);
}

// ─────────────────────────────────────────────────────────────────────────────
section('5. Гибель одного — не исход, Ведущий переходит; гибель всех — исход');
{
  const s = arena(20, 6, [], 'warrior', ['medic', 'scout']);
  damagePlayer(s, P(s, 0), 1e9, true, 3.5, 1.5, true);
  ok('гибель Ведущего — не исход Рейда', s.outcome === undefined && P(s, 0).dead && P(s, 0).hp === 0);
  let sn = snapshotOf(s);
  ok('Ведущий переходит следующему живому (ОТ-4): leadPlayerId 1', sn.leadPlayerId === 1);
  ok('погибший остаётся в players: dead, anim death, hp 0', sn.players.length === 3 && sn.players[0].dead && sn.players[0].anim === 'death' && sn.players[0].hp === 0);
  ok('кадр гибели в тик гибели: animPhase 0', sn.players[0].animPhase === 0, String(sn.players[0].animPhase));
  const x2 = P(s, 2).x;
  stepSim(s, [{ kind: 'move', dir: 1 }, { kind: 'move', dir: 1, playerId: 2 }]);
  ok('Рейд идёт: живые ходят, погибший стоит', s.outcome === undefined && P(s, 0).x === 1.5 && P(s, 2).x > x2);
  ok('труп не тело и не цель со следующего тика: targets [1, 2], в solids его нет', s.targets.map((p) => p.id).join() === '1,2' && !s.solids.includes(P(s, 0)), s.targets.map((p) => p.id).join());
  sn = snapshotOf(s);
  ok('кадр гибели идёт от тика гибели: через тик animPhase 1/30', Math.abs(sn.players[0].animPhase - 1 / 30) < 1e-12, String(sn.players[0].animPhase));
  const deadBefore = snapshotOf(s).players[0];
  stepSim(s, [{ kind: 'move', dir: 1, playerId: 0 }, { kind: 'fire', playerId: 0 }, { kind: 'special', playerId: 0 }, { kind: 'select', slot: 4, playerId: 0 }]);
  const deadAfter = snapshotOf(s).players[0];
  const volatile = ({ animPhase, ...rest }) => rest;
  ok('команды погибшему отбрасываются без исключения и без эффекта (меняется только фаза кадра гибели)', JSON.stringify(volatile(deadAfter)) === JSON.stringify(volatile(deadBefore)) && deadAfter.x === 1.5 && deadAfter.ammo === 5 && deadAfter.weaponId === 'judge', `${deadAfter.x}, ${deadAfter.weaponId}, обойма ${deadAfter.ammo}`);

  // Враг перенацеливается с погибшего на живого.
  const e = arena(20, 6, [{ kind: 'raider', x: 9.5, y: 2.5, angle: Math.PI }], 'warrior', ['medic']);
  put(P(e, 1), 5.5, 2.5);
  stepSim(e, []);
  ok('враг выбрал ближайшую цель (1)', e.entities[0].ai.targetId === 1, `targetId ${e.entities[0].ai.targetId}`);
  damagePlayer(e, P(e, 1), 1e9, true, 9.5, 2.5, false);
  stepSim(e, []);
  stepSim(e, []);
  ok('цель погибла — враг переходит на живого оперативника 0, Рейд идёт', e.entities[0].ai.targetId === 0 && e.outcome === undefined, `targetId ${e.entities[0].ai.targetId}, outcome ${e.outcome}`);

  const l = arena(20, 6, [], 'warrior', ['medic', 'scout']);
  damagePlayer(l, P(l, 1), 1e9, true, 3.5, 1.5, true);
  ok('гибель неглавного Ведущего не меняет: leadPlayerId 0', snapshotOf(l).leadPlayerId === 0);

  const all = arena(20, 6, [], 'warrior', ['medic', 'scout']);
  const tick0 = all.tick;
  damagePlayer(all, P(all, 0), 1e9, true, 3.5, 1.5, true);
  ok('после первой гибели исхода нет, Ведущий — 1', all.outcome === undefined && snapshotOf(all).leadPlayerId === 1);
  stepSim(all, []);
  damagePlayer(all, P(all, 2), 1e9, true, 3.5, 1.5, true);
  ok('после второй гибели (другим тиком) исхода нет, Ведущий — 1', all.outcome === undefined && snapshotOf(all).leadPlayerId === 1);
  stepSim(all, []);
  const tickLast = all.tick;
  damagePlayer(all, P(all, 1), 1e9, true, 3.5, 1.5, true);
  ok("гибель последнего — исход 'death' тем же тиком", all.outcome === 'death' && all.tick === tickLast && snapshotOf(all).outcome === 'death');
  ok('погибли все — Ведущим остаётся последний (погибший последним): 1', snapshotOf(all).leadPlayerId === 1, String(snapshotOf(all).leadPlayerId));
  const frozen = JSON.stringify(snapshotOf(all));
  stepSim(all, [{ kind: 'move', dir: 1 }]);
  ok('мир замер после исхода', JSON.stringify(snapshotOf(all)) === frozen && all.tick === tickLast);
  // Одним тиком — младший номер.
  const same = arena(20, 6, [], 'warrior', ['medic']);
  damagePlayer(same, P(same, 1), 1e9, true, 3.5, 1.5, true);
  damagePlayer(same, P(same, 0), 1e9, true, 3.5, 1.5, true);
  ok('погибшие одним тиком — Ведущий по общему правилу равенства: младший номер (0)', same.outcome === 'death' && snapshotOf(same).leadPlayerId === 0, String(snapshotOf(same).leadPlayerId));
}

// ─────────────────────────────────────────────────────────────────────────────
section('6. Эвакуация: любой живой (ОТ-5)');
{
  const s = arena(12, 6, [{ kind: 'puppeteer', x: 10.5, y: 4.5, angle: 0 }], 'warrior', ['medic'], { evac: { x: 8.5, y: 1.5 } });
  const log = logOf(s);
  killEnemy(s, P(s, 0), s.entities[0], 'damage');
  stepSim(s, []);
  ok('Кукловод погиб от руки оперативника 0 — Точка эвакуации открыта, «Убито» — ему', s.bossDead && snapshotOf(s).stage === 'evacuate' && P(s, 0).kills === 1 && log().some((e) => e.kind === 'puppeteerKilled'));
  put(P(s, 1), 8.5, 1.5);
  stepSim(s, []);
  ok("любой живой в радиусе Точки — исход 'evacuation', даже если Ведущий далеко", s.outcome === 'evacuation' && P(s, 0).x === 1.5, `outcome ${s.outcome}`);

  const d = arena(12, 6, [{ kind: 'puppeteer', x: 10.5, y: 4.5, angle: 0 }], 'warrior', ['medic'], { evac: { x: 8.5, y: 1.5 } });
  killEnemy(d, P(d, 0), d.entities[0], 'damage');
  damagePlayer(d, P(d, 1), 1e9, true, 8.5, 1.5, true);
  put(P(d, 1), 8.5, 1.5);
  stepSim(d, []);
  ok('труп на Точке Отряд не эвакуирует', d.outcome === undefined, `outcome ${d.outcome}`);
  put(P(d, 0), 8.5, 1.5);
  stepSim(d, []);
  ok('живой дошёл — исход', d.outcome === 'evacuation');
}

// ─────────────────────────────────────────────────────────────────────────────
section('7. «Убито» — стрелку; события — с номером места');
{
  const s = arena(20, 6, [{ kind: 'raider', x: 3.5, y: 2.5, angle: 0 }, { kind: 'raider', x: 3.5, y: 1.5, angle: 0 }], 'scout', ['assault']);
  const log = logOf(s);
  damageEnemy(s, P(s, 1), s.entities[1], 500, NO_HIT);
  damageEnemy(s, P(s, 0), s.entities[0], 500, NO_HIT);
  stepSim(s, []);
  ok('«Убито» растёт стрелку: по одному у каждого', P(s, 0).kills === 1 && P(s, 1).kills === 1 && snapshotOf(s).players.map((p) => p.kills).join() === '1,1', `${P(s, 0).kills}/${P(s, 1).kills}`);
  ok('enemyHit называет стрелка', log().filter((e) => e.kind === 'enemyHit').map((e) => e.playerId).join() === '1,0', log().filter((e) => e.kind === 'enemyHit').map((e) => e.playerId).join());
  ok('Заряд Адреналина за килл вблизи — Штурмовику на месте 1, не Разведчику', P(s, 1).resource === 1 && P(s, 0).resource === 0, `${P(s, 0).resource}/${P(s, 1).resource}`);

  const c = ballOperator([{ kind: 'puppet', x: 14.5, y: 1.5, insurance: true }], ['medic']);
  put(P(c, 0), 2.5, 1.5);
  stepSim(c, [{ kind: 'fire' }]);
  ok('«Шар» в воздухе, помнит стрелка', c.projectiles.length === 1 && c.projectiles[0].shooterId === 0);
  damagePlayer(c, P(c, 0), 1e9, true, 14.5, 1.5, false);
  step(c, 90);
  ok('взрыв «Шара» после гибели стрелка: враг пал, «Убито» — погибшему стрелку', c.entities[0].dead && P(c, 0).kills === 1 && c.outcome === undefined && snapshotOf(c).leadPlayerId === 1, `${c.entities[0].dead}, kills ${P(c, 0).kills}`);

  const d = arena(20, 6, [
    { kind: 'item', x: 3.5, y: 2.5, spriteKey: 'item:medkit', itemId: 'medkit' },
    { kind: 'item', x: 5.5, y: 2.5, spriteKey: 'item:ammo', itemId: 'ammoCrate' },
    { kind: 'item', x: 7.5, y: 2.5, spriteKey: 'item:pass', itemId: 'pass', passTier: 1 },
  ], 'scout', ['medic']);
  const log2 = logOf(d);
  damagePlayer(d, P(d, 1), 20, false, 3.5, 2.5, false);
  step(d, 200, () => {
    log2();
    return [{ kind: 'move', dir: 1, playerId: 1 }, { kind: 'fire', playerId: 1 }];
  });
  const mine = log2().filter((e) => ['medkitPicked', 'playerShot', 'ammoPicked', 'passPicked'].includes(e.kind));
  ok('подборы и выстрелы оперативника 1 — события с playerId 1; пропуск — в его кармане, не у места 0', ['medkitPicked', 'playerShot', 'passPicked'].every((k) => mine.some((e) => e.kind === k && e.playerId === 1)) && P(d, 1).passTiers.join() === '1' && P(d, 0).passTiers.length === 0, mine.map((e) => `${e.kind}:${e.playerId}`).join(' '));
  const onFloor = (st, id) => st.entities.some((e) => e.itemId === id && !e.removed);
  ok('ящик патронов остался на полу: Медику пополнять нечего (правило подбора прежнее)', onFloor(d, 'ammoCrate'));
}

// ─────────────────────────────────────────────────────────────────────────────
section('8. Подборы: первый прошедший по номеру; способности — на себя (ОТ-9)');
{
  const s = arena(20, 6, [{ kind: 'item', x: 2.5, y: 1.5, spriteKey: 'item:medkit', itemId: 'medkit' }], 'assault', ['medic']);
  put(P(s, 0), 2.5, 1.5);
  put(P(s, 1), 2.5, 1.5);
  damagePlayer(s, P(s, 0), 20, false, 3.5, 1.5, false);
  damagePlayer(s, P(s, 1), 20, false, 3.5, 1.5, false);
  const hp0 = P(s, 0).hp;
  const hp1 = P(s, 1).hp;
  stepSim(s, []);
  const heal = Math.min(25, P(s, 0).maxHp - hp0);
  ok('оба ранены под аптечкой — берёт меньший номер (0): лечится он (не выше maxHp), Медик не тронут, предмет ушёл с пола', P(s, 0).hp === hp0 + heal && P(s, 0).hp === P(s, 0).maxHp && P(s, 1).hp === hp1 && !s.entities.some((e) => e.itemId === 'medkit' && !e.removed), `${hp0} → ${P(s, 0).hp} (максимум ${P(s, 0).maxHp}) / ${P(s, 1).hp} (было ${hp1})`);
  ok('событие medkitPicked — с номером взявшего и фактически данными HP', snapshotOf(s).events.some((e) => e.kind === 'medkitPicked' && e.playerId === 0 && e.heal === heal), String(heal));

  const i = arena(20, 6, [], 'warrior', ['medic']);
  damagePlayer(i, P(i, 0), 30, false, 3.5, 1.5, false);
  const hp = P(i, 0).hp;
  stepSim(i, [{ kind: 'special', playerId: 1 }]);
  step(i, 200);
  ok('инъектор Медика лечит только его самого: раненый союзник в 1 кл не изменился (ОТ-9)', P(i, 0).hp === hp && P(i, 1).resource === 3, `hp союзника ${P(i, 0).hp}/${hp}, инъекторы ${P(i, 1).resource}`);

  const f = arena(20, 6, [], 'engineer', ['scout']);
  stepSim(f, [{ kind: 'special' }]);
  const field = f.entities.find((e) => e.kind === 'field');
  ok('Силовое поле Инженера — в клетке перед ним', field !== undefined && field.x === 2.5 && field.y === 1.5);
  put(P(f, 1), 1.5, 1.5);
  step(f, 40, () => [{ kind: 'move', dir: 1, playerId: 1 }]);
  ok('поле прозрачно своим: союзник прошёл сквозь его клетку', P(f, 1).x > 3.5, `x1 ${P(f, 1).x.toFixed(2)}`);
  put(P(f, 1), 1.5, 1.5);
  const before = P(f, 1).hp;
  damagePlayer(f, P(f, 1), 10, false, 8.5, 1.5, false);
  ok('атака на союзника за полем поглощена полем — заряд поля −1, HP целы', P(f, 1).hp === before && field.field.absorbLeft === S.ENGINEER_DEVICE.absorbMax - 1, `hp ${P(f, 1).hp}/${before}, запас поля ${field.field.absorbLeft}`);

  const auraRun = (on) => {
    const a = arena(20, 6, [{ kind: 'soldier', x: 10.5, y: 3.5, angle: Math.PI }], 'scout', ['templar']);
    put(P(a, 1), 7.5, 3.5);
    put(P(a, 0), 2.5, 1.5);
    if (on) stepSim(a, [{ kind: 'special', playerId: 1 }]);
    const x = a.entities[0].x;
    step(a, 60, () => [{ kind: 'trigger', held: false }]);
    return Math.abs(x - a.entities[0].x);
  };
  const withAura = auraRun(true);
  const noAura = auraRun(false);
  ok('Аура Храмовника остаётся областью на врагов: враг в 3 кл от Храмовника (цель врага — Разведчик) медленнее на 40 %', withAura > 0 && Math.abs(withAura / noAura - 0.6) < 0.03, `сдвиг за 60 тиков: с Аурой ${withAura.toFixed(3)}, без ${noAura.toFixed(3)}`);
}

// ─────────────────────────────────────────────────────────────────────────────
section('9. Детерминизм: тот же сид и команды N мест → тот же прогон; Таймер общий');
{
  const run = (layout) => {
    const s = createSimState(7, m.world.STUB_RAID, 'warrior', ['medic', 'operator', 'engineer']);
    const h = createHash('sha256');
    const r = lcg(77);
    let held = [true, true, true, true];
    for (let t = 0; t < 9000 && s.outcome === undefined; t++) {
      const perSeat = [[], [], [], []];
      if (t % 37 === 0) perSeat[2].push({ kind: 'angleDelta', delta: (r() - 0.5) * 1.5 });
      if (t % 53 === 0) perSeat[3].push({ kind: 'switch' });
      if (t % 71 === 0) perSeat[3].push({ kind: 'special' });
      if (t % 89 === 0) perSeat[1].push({ kind: 'special' });
      if (t % 97 === 0) perSeat[2].push({ kind: 'scheme' });
      if (t % 131 === 0) held = held.map(() => r() < 0.5);
      for (let seat = 0; seat < 4; seat++) {
        perSeat[seat].push({ kind: 'move', dir: t % 600 < 300 ? 1 : -1 });
        perSeat[seat].push({ kind: 'turn', dir: t % 900 < 450 ? 0 : 1 });
        perSeat[seat].push({ kind: 'trigger', held: held[seat] });
      }
      const tagged = perSeat.map((list, seat) => list.map((c) => ({ ...c, playerId: seat })));
      let cmds;
      if (layout === 0) cmds = tagged.flat();
      else if (layout === 1) cmds = tagged.slice().reverse().flat();
      else {
        // внахлёст: по индексу внутри места, места — с конца
        cmds = [];
        for (let i = 0; i < 6; i++) for (let seat = 3; seat >= 0; seat--) if (tagged[seat][i] !== undefined) cmds.push(tagged[seat][i]);
      }
      stepSim(s, cmds);
      h.update(JSON.stringify(snapshotOf(s)));
    }
    return { digest: h.digest('hex'), ticks: s.tick, outcome: s.outcome, kills: s.players.map((p) => p.kills).join() };
  };
  const a = run(0);
  const b = run(0);
  ok('два прогона: побайтно равные снапшоты (players, leadPlayerId, события)', a.digest === b.digest && a.ticks > 1000, `${a.ticks} тиков, исход ${a.outcome}`);
  const c = run(1);
  ok('порядок прибытия МЕЖДУ местами в тике на результат не влияет (по номеру, внутри — прибытие)', a.digest === c.digest, `kills ${a.kills} / ${c.kills}`);
  const d = run(2);
  ok('внахлёст — тот же прогон', a.digest === d.digest, `ticks ${a.ticks}/${d.ticks}`);

  const t = createSimState(REID, { ...m.world.STUB_RAID, spawns: [] }, 'warrior', ['medic']);
  step(t, 43210);
  ok("Таймер один на Отряд: исход 'fail' на тике 43 200, живы оба", t.outcome === 'fail' && t.tick === 43200 && snapshotOf(t).players.every((p) => !p.dead));
}

// ─────────────────────────────────────────────────────────────────────────────
section('10. «Прицельный луч» (ОТ-10): солдат достаёт цель сквозь Разведчика; перевыбор цели каждым тиком');
{
  // Постановка гейта SUMWOLF-191/207: проба tmp/gd-191/probe.mjs снесена — арена
  // переезжает в смоук постоянным свидетелем ОТ-10, сид 20261130 из пробы.
  // Солдат на (2.5;3.5) angle 0; T — класс без Щита Сил на (14.5;3.5), 12 кл;
  // C — Разведчик на (10.5;3.5), 8 кл: вне половины дальности обнаружения
  // (И-10, SCOUT.detectionPct) — враг его не видит, но луч к T идёт сквозь
  // его силуэт: прицельный выстрел врага сесть в цель, а не в того, кто на линии.
  const soldierBal = S.ENEMIES.soldier;
  const T_CLASS = Object.keys(S.CLASSES).find((k) => S.CLASSES[k].resource !== 'shield');
  const s = arena(17, 6, [{ kind: 'soldier', x: 2.5, y: 3.5, angle: 0 }], T_CLASS, ['scout'], { seed: 20261130 });
  const T = P(s, 0);
  const C = P(s, 1);
  put(T, 14.5, 3.5);
  put(C, 10.5, 3.5);
  const sol = s.entities[0];
  sol.speed = 0; // солдат держит пост (как в пробах поля зрения) — луч к цели не уходит с линии
  const half = (soldierBal.sightRangeCells * S.SCOUT.detectionPct) / 100;
  const distT = Math.hypot(T.x - sol.x, T.y - sol.y);
  const distC = Math.hypot(C.x - sol.x, C.y - sol.y);
  ok(`постановка из полей: T — ${T_CLASS}, без Щита Сил, ${distT} кл — в полных ${soldierBal.sightRangeCells} кл обнаружения и ${soldierBal.ranged.rangeCells} кл атаки; C — ${distC} кл, дальше ${half} кл (50 % от дальности, И-10)`, S.CLASSES[T_CLASS].resource !== 'shield' && distT < soldierBal.sightRangeCells && distT <= soldierBal.ranged.rangeCells && distC > half, `половина дальности по Разведчику ${half}`);
  // Центр C на линии солдат→T в пределах радиуса попадания: луч обязан пройти сквозь силуэт.
  const offC = Math.abs((C.x - sol.x) * (T.y - sol.y) - (C.y - sol.y) * (T.x - sol.x)) / distT;
  ok(`Разведчик на линии прицельного луча: отклонение ${offC} кл ≤ радиуса попадания ${S.PLAYER.hitRadius}`, offC <= S.PLAYER.hitRadius, `отклонение ${offC}`);

  const log = logOf(s);
  const hpC0 = C.hp;
  const maxT = T.maxHp;
  step(s, 240, () => { log(); return []; }); // журнал короткого окна — копим каждый тик
  const hits = log().filter((e) => e.kind === 'playerHit');
  const onT = hits.filter((e) => e.playerId === T.id);
  const onC = hits.filter((e) => e.playerId === C.id);
  ok(`240 тиков под очередью солдата: playerHit в T ${onT.length} > 0, в C — 0 (луч сквозь Разведчика достал цель)`, onT.length > 0 && onC.length === 0, `уроны в T ${onT.map((e) => e.damage).join('/')} на тиках ${onT.map((e) => e.tick).join('/')}`);
  ok('Разведчик не потерял ни единицы HP за прогон', C.hp === hpC0 && !C.dead, `${hpC0} → ${C.hp}`);
  ok('HP T сошлась со счётом событий (урон солдата — за Бронёй класса)', T.hp === maxT - onT.reduce((sum, e) => sum + e.hpLost, 0), `${maxT} → ${T.hp}`);
  const fromOps = hits.filter((e) => [T, C].some((p) => Math.abs(e.fromX - p.x) < 1e-9 && Math.abs(e.fromY - p.y) < 1e-9));
  const fromPost = hits.every((e) => Math.abs(e.fromX - sol.x) < 1e-9 && Math.abs(e.fromY - sol.y) < 1e-9);
  ok('ОТ-3 попутно: ни одного playerHit из позиции оперативника — все удары от поста солдата', fromOps.length === 0 && fromPost, `свои ${fromOps.length}, из ${(hits.length - fromOps.length)} чужих`);

  ok('цель солдата до перестановки — T, не Разведчик (тот вне дальности обнаружения)', sol.ai.targetId === T.id && sol.ai.mode === 'chase', `targetId ${sol.ai.targetId}, режим ${sol.ai.mode}`);
  put(C, 6.5, 3.5); // живой Рейд: перестановка фикстурой смоука (как в секциях 3, 5–8)
  const was = s.tick;
  stepSim(s, []);
  const distC2 = Math.hypot(C.x - sol.x, C.y - sol.y);
  ok(`Разведчик в ${distC2} кл (< ${half}) — цель сменилась на него тем же тиком (перевыбор каждым тиком, ai.ts:1594)`, s.tick === was + 1 && sol.ai.targetId === C.id && sol.ai.mode === 'chase', `targetId ${sol.ai.targetId} на тике ${s.tick} (был ${was})`);
}

console.log(`\nSQUAD SMOKE: ${fails.length === 0 ? 'PASS' : 'FAIL'} (${oks} ok, ${fails.length} failed)`);
for (const f of fails) console.log(`  FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
