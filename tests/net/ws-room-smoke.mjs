/**
 * Смоук комнаты по WebSocket (SUMWOLF-160, ADR-0007 п. 7–8): НАСТОЯЩИЙ relay
 * (бандл build:relay), WsRoomHost с концентратором и настоящим Sim, два
 * WsRoomGuest с настоящими Sim; время — ManualClock. Запуск: npm run test:ws-room
 *
 * Разделы:
 *  - R — контур: хост create, гости join → welcome (места 1 и 2, токены), pick,
 *    startRaid → start → Sim у троих; 300 тиков: sha256 снапшотов равны И хеши
 *    чекпоинтов (120, 240) равны, хост сверил 4 хеша гостей без расхождений;
 *    ввод гостя дошел хосту с route = место.
 *  - P — пауза хоста: каденция стоит (emitted и applied не растут), resume →
 *    догон, равенство.
 *  - J — обрыв гостя: relay закрыл сокет 4001 → reconnecting → rejoin по токену
 *    (то же место, replay applied+1..emitted, relay закрыл прежний сокет 4006 не
 *    успел — он уже закрыт) → равенство; повторный start проигнорирован.
 *  - X — расхождение: гость шлёт чужой хеш на чекпоинте → desync → onRebuild
 *    (driver.reset с новым Sim) → реплей с 0 → applied = emitted, sha256 равен.
 *  - B/B4 — burst (ADR-0009 п. В.5, дополнение SUMWOLF-272), в КОНЦЕ прогона
 *    (свои комнаты: главный контур к тому моменту закрыт — pump'ы секций
 *    гоняют тысячи тиков часов и морили бы его голодом по hostless-окну
 *    релея): await'нутая пересборка при залпе «desync + replay + пакеты» одним
 *    send — окно держит пакеты до rebuildApplied(), flush применяет их новому
 *    Sim по порядку прихода (applied = emitted); B4 — desync в окне стартовой
 *    сборки (security 272, MED): rebuildApplied на старт-пути.
 *  - H — обрыв хоста: hub.pause, reconnecting → host-claim по токену → created →
 *    гостям start + хвост → resume → все продолжают, равенство; затем хост
 *    пропал навсегда → relay hostless 15 с → гости 4004, состояние rejected.
 *  - S — security-аудит 160 (свежая комната хост + 1 гость): pick с чужим
 *    классом → reject protocol без разрыва (LOW-8); шторм pauseReq → хосту одно
 *    событие за 5 с (MEDIUM-6); три расхождения хеша подряд → авто-kick (MEDIUM-6).
 *  - T — ревью 160: терминальный reject не переходит в reconnecting после close
 *    сокета; kick{seat:0} от хоста роняется relay; пауза хоста переживает обрыв
 *    и возврат хоста (гостям pause вслед за реплеем хвоста).
 *  - U — ре-ревью 160: обрыв в лобби → возврат через join (петля rejoin по
 *    мёртвому токену невозможна); refused/roomLost хоста не перезаписываются
 *    reconnecting после close сокета.
 */
import { ManualClock, bundle, equal, isTrue, snapshotHash, summary } from './lib.mjs';
import { bundleRelay } from './relay-lib.mjs';
import { SMOKE_ORIGIN, installWebSocketShim } from './ws-client-shim.mjs';

installWebSocketShim();
const { net, sim: simMod, raidmap } = await bundle();
const relayMod = await bundleRelay();
const { Sim } = simMod;
const { createRaidMap } = raidmap;
const { HostHub, LockstepDriver, WsLink, WsRoomGuest, WsRoomHost, isCheckpointTick, HASH_EVERY_TICKS, CLOSE, ROUTE_ALL, PROTOCOL_VERSION } = net;

const TICK = 1000 / 60;
const SEED = 20261201;
const SQUAD = ['assault', 'scout', 'engineer'];
const RAID_ID = 'raid-main';

const clock = new ManualClock();
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const relayConfig = relayMod.loadConfig({}, { port: 0, host: '127.0.0.1', origins: [SMOKE_ORIGIN], logger: quiet, now: () => clock.now(), limits: { ...relayMod.DEFAULT_LIMITS, statsEveryMs: 10 ** 9 } });
const relay = relayMod.createRelayServer(relayConfig);
await relay.listening;
/** Ждать условие (обороты цикла событий); false — не дождались. */
async function waitFor(pred, maxMs = 6000) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 1));
  }
  return pred();
}
const pause = (ms = 3) => new Promise((r) => setTimeout(r, ms));

// ---------- сборка сторон ----------
const hub = new HostHub({ seats: 3, clock });
const hostSim = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1));
const hostDriver = new LockstepDriver({ transport: hub, sim: hostSim, seats: [0] });
const hostLink = new WsLink({ url: relay.url, clock });
const hostStates = [];
const desyncs = [];
const KNOWN_CLASSES = new Set(SQUAD);
const room = new WsRoomHost({ link: hostLink, hub, clock, seats: 3, hostHash: () => hostSim.stateHash(), isKnownClass: (id) => KNOWN_CLASSES.has(id) });
room.onNetState((s) => hostStates.push(s));
room.onDesync((seat, tick) => desyncs.push([seat, tick]));
const pauseReqs = []; // просьбы гостей о паузе (ADR-0007 п. 8) — решает хост
room.onPauseRequest((seat) => pauseReqs.push(seat));
room.open();
await waitFor(() => room.room !== null);
const ROOM = room.room.code;

/** Гость: комната + Sim + драйвер; hashes — хеши чекпоинтов, hashOverride — инъекция расхождения.
 * rebuild — проводка onRebuild (точка сборки): 'sync' — reset сразу (как прежние разделы);
 * 'async' — reset + rebuildApplied() через оборот события, как await фабрики карты в main.ts.
 * relayUrl — адрес релея (разделы B/B4 живут на своём чистом релеи). */
const makeGuest = (token = undefined, roomCode = ROOM, rebuild = 'sync', relayUrl = relay.url) => {
  const g = { sim: null, driver: null, start: null, token: token ?? null, hashes: {}, hashOverride: null, lastTick: -1, control: [], states: [], rebuilds: 0, rebuildDone: 0, appliedAtRebuild: -1, building: false, startDone: 0, rebuildBlocked: 0 };
  g.link = new WsLink({ url: relayUrl, clock });
  g.room = new WsRoomGuest({
    link: g.link,
    clock,
    roomCode,
    token,
    stateHash: () => {
      // hashOverride — одноразовая инъекция чужого хеша (раздел X), затем снова честный.
      // Sim ещё нет (раздел B4, холодный чанк) — чужой валидный хеш, как raid?.sim
      // устаревшего локального Рейда в main.ts: хост видит расхождение до готовности гостя.
      const h = g.hashOverride ?? (g.sim !== null ? g.sim.stateHash() : 'deadbeef');
      g.hashOverride = null;
      g.hashes[g.lastTick] = h;
      return h;
    },
  });
  g.room.onToken((t) => (g.token = t));
  g.room.onControl((m) => g.control.push(m));
  g.room.onNetState((s, d) => g.states.push([s, d]));
  if (rebuild === 'deferred') {
    // 'deferred' — стартовая сборка с холодным чанком (репро security-гейта 272,
    // MED): Sim появляется строго после desync (пока g.building), слушатель
    // onRebuild в окне старт-сборки уходит (guard main.ts) — окно закрывает
    // точка сборки на старт-пути: rebuildApplied() сразу после driver.start().
    g.building = true;
    g.room.onStart((start, delay) => {
      const buildWhenDesynced = () => {
        if (g.room.stats.desyncs === 0) {
          setTimeout(buildWhenDesynced, 1); // холодный чанк: сборка ещё не кончилась
          return;
        }
        g.sim = new Sim(start.seed, createRaidMap(), start.squad[0], start.squad.slice(1));
        g.driver = new LockstepDriver({ transport: g.room, sim: g.sim, seats: [g.room.seat], inputDelayTicks: delay });
        g.driver.start();
        g.room.onTickPacket((p) => (g.lastTick = p.tick)); // после драйвера: хеш берётся от применённого тика
        g.room.rebuildApplied(); // MED-fix 272: закрыть окно, открытое desync в окне сборки
        g.building = false;
        g.startDone++;
      };
      setTimeout(buildWhenDesynced, 0);
    });
    g.room.onRebuild(() => {
      if (g.building) g.rebuildBlocked++; // guard building: слушатель уходит
      else g.room.rebuildApplied();
    });
  } else {
    g.room.onStart((start, delay) => {
      g.start = start;
      g.sim = new Sim(start.seed, createRaidMap(), start.squad[0], start.squad.slice(1));
      g.driver = new LockstepDriver({ transport: g.room, sim: g.sim, seats: [g.room.seat], inputDelayTicks: delay });
      g.driver.start();
      g.room.onTickPacket((p) => (g.lastTick = p.tick)); // после драйвера: хеш берётся от применённого тика
    });
    g.room.onRebuild((start) => {
      g.rebuilds++;
      const apply = () => {
        g.sim = new Sim(start.seed, createRaidMap(), start.squad[0], start.squad.slice(1)); // точка сборки обновляет ссылку — кадр читает её
        g.appliedAtRebuild = g.driver.appliedTick; // сколько успел применить СТАРЫЙ Sim до закрытия окна
        g.driver.reset(g.sim);
        g.room.rebuildApplied(); // ровно один вызов, сразу после reset (ADR-0009 п. В.5); вне окна — no-op
        g.rebuildDone++;
      };
      rebuild === 'async' ? setTimeout(apply, 0) : apply();
    });
  }
  g.room.join();
  return g;
};

/** Детерминированный ввод (LCG Numerical Recipes), один на прогон. */
const lcgInputs = () => {
  let s = 160;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
};
/**
 * Гнать до тика target (включительно): время → poll хоста → гости применяют →
 * их ввод доходит до хоста. Хост «ждёт всех до дедлайна» (hub.ts): без ввода
 * места пакет выходит на 4-м шаге времени, поэтому цикл — по emitted, а не по
 * числу итераций.
 */
const nextInput = lcgInputs();
const runUntil = async (target, guests) => {
  let guard = 0;
  while (hub.emittedTick < target && guard++ < 4000) {
    const next = nextInput;
    if (next() % 7 === 0) hostDriver.apply({ kind: 'move', dir: [1, 0, -1][next() % 3] });
    if (next() % 11 === 0) hostDriver.apply({ kind: 'turn', dir: [1, 0, -1][next() % 3] });
    if (next() % 13 === 0) guests[0]?.driver?.apply({ kind: 'angleDelta', delta: (next() % 100) / 1000 - 0.05, playerId: 1 });
    if (next() % 17 === 0) guests[1]?.driver?.apply({ kind: 'trigger', held: next() % 2 === 0, playerId: 2 });
    if (next() % 29 === 0) guests[0]?.driver?.apply({ kind: 'use', playerId: 1 });
    clock.advance(TICK);
    hub.poll();
    for (const g of guests) g.room.poll();
    const emitted = hub.emittedTick;
    await waitFor(() => guests.every((g) => g.driver !== null && g.driver.appliedTick >= emitted));
    await pause();
  }
  return hub.emittedTick;
};
const allEqual = (guests) => {
  const h = snapshotHash(hostSim.getSnapshot());
  return guests.every((g) => g.driver !== null && snapshotHash(g.sim.getSnapshot()) === h && g.driver.appliedTick === hostDriver.appliedTick);
};

// ============================================================================
console.log('\n== R. Контур: хост + 2 гостя, 300 тиков, хеши чекпоинтов ==');
const g1 = makeGuest();
const g2 = makeGuest();
{
  await waitFor(() => g1.room.seat !== null && g2.room.seat !== null);
  equal('R1 гости вошли: места 1 и 2, Отряд из 3, токены 16 hex и различны', `${g1.room.seat}/${g2.room.seat}/${g1.room.seats}/${/^[0-9a-f]{16}$/.test(g1.token ?? '') && /^[0-9a-f]{16}$/.test(g2.token ?? '')}/${g1.token !== g2.token}`, '1/2/3/true/true');
  equal('R1 …состояния: joined; welcome и hello дошли', `${g1.room.netState}/${g1.control.map((m) => m.t).join(',')}`, 'joined/welcome');
  isTrue('R1 …relay: комната одна, хост и 2 гостя посажены', relay.stats().rooms === 1 && relay.stats().seated === 3);
  g1.link.sendMsg(0, { t: 'pick', v: PROTOCOL_VERSION, from: 'spoofed', classId: 'scout' });
  await waitFor(() => room.classOf(1) === 'scout');
  equal('R2 pick гостя дошёл хосту с местом отправителя (from = сокет, поле подменено)', room.classOf(1), 'scout');
  equal('R2 …класс места 2 — по умолчанию', room.classOf(2), net.DEFAULT_CLASS_ID);
  // Метод гостя для точки сборки (волна 5): pick() — класс своего места из лобби.
  g2.room.pick('engineer');
  await waitFor(() => room.classOf(2) === 'engineer');
  equal('R2 pick() гостя 2 (метод комнаты, from = connId) — класс места 2 у хоста', room.classOf(2), 'engineer');

  room.startRaid({ seed: SEED, raidId: RAID_ID, squad: SQUAD });
  hostDriver.start();
  await waitFor(() => g1.driver !== null && g2.driver !== null);
  equal('R3 startRaid: start дошёл обоим (состав, сид, Рейд, D по умолчанию — RTT ещё не измерен), Sim собраны', `${g1.start?.squad.join('+')}/${g1.start?.seed}/${g1.start?.raidId}/${g1.start?.inputDelayTicks}/${g1.driver !== null && g2.driver !== null}`, 'assault+scout+engineer/20261201/raid-main/2/true');
  isTrue('R3 …гости inRaid, хост connected, концентратор стартовал', g1.room.netState === 'inRaid' && g2.room.netState === 'inRaid' && hostStates.at(-1) === 'connected');

  await runUntil(299, [g1, g2]);
  const hostSnap = snapshotHash(hostSim.getSnapshot());
  equal('R4 300 тиков: хост/гость 1/гость 2 применили 300', `${hostDriver.appliedTick}/${g1.driver.appliedTick}/${g2.driver.appliedTick}/${hub.emittedTick}`, '299/299/299/299');
  equal('R4 …sha256 снапшотов равны у всех троих', `${snapshotHash(g1.sim.getSnapshot()) === hostSnap}/${snapshotHash(g2.sim.getSnapshot()) === hostSnap}`, 'true/true');
  equal('R4 …stateHash на тике 299 равен', `${g1.sim.stateHash() === hostSim.stateHash()}/${g2.sim.stateHash() === hostSim.stateHash()}`, 'true/true');
  const cps = [...room.checkpoints.keys()];
  equal(`R5 чекпоинты: хост записал ${HASH_EVERY_TICKS}-е тики, хеш гостя 1 и 2 на каждом равен хосту`, `${cps.join(',')}/${cps.every((t) => g1.hashes[t] === room.checkpoints.get(t) && g2.hashes[t] === room.checkpoints.get(t))}`, '120,240/true');
  equal('R5 …хост сверил 4 хеша гостей (2 гостя × 2 чекпоинта), расхождений нет', `${room.stats.hashMatched}/${room.stats.hashMismatched}/${g1.room.stats.hashesSent}/${g2.room.stats.hashesSent}`, '4/0/2/2');
  equal('R5 …ни lagging, ни отключений: ввод успевал в окно D', `${hub.seatState(0)}/${hub.seatState(1)}/${hub.seatState(2)}`, 'active/active/active');
  isTrue('R6 Рейд жил: оперативники сдвинулись с Точек входа', hostSim.getSnapshot().players.some((p, i) => p.x !== new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1)).getSnapshot().players[i].x));
}

// ============================================================================
console.log('\n== P. Пауза хоста ==');
{
  const before = hub.emittedTick;
  room.pause();
  for (let i = 0; i < 60; i++) {
    clock.advance(TICK);
    hub.poll();
  }
  await pause(10);
  equal('P1 pause: 60 тиков времени — ни одного пакета, гости стоят', `${hub.emittedTick === before}/${hub.paused}/${g1.control.filter((m) => m.t === 'pause').length}/${g2.control.filter((m) => m.t === 'pause').length}`, 'true/true/1/1');
  // Просьба гостя (метод комнаты для точки сборки): хосту приходит onPauseRequest с местом.
  g2.room.requestPause();
  g1.room.requestPause();
  await waitFor(() => pauseReqs.length === 2);
  equal('P1 …requestPause() гостей → хосту onPauseRequest с местом каждого (решает хост; до start — игнор)', `${[...pauseReqs].sort().join(',')}/${hub.paused}`, '1,2/true');
  room.resume();
  await waitFor(() => g1.control.some((m) => m.t === 'resume'));
  await runUntil(before + 30, [g1, g2]);
  equal('P2 resume: каденция пошла, 30 тиков догнаны, равенство', `${hub.emittedTick - before}/${hub.paused}/${allEqual([g1, g2])}`, '30/false/true');
  equal('P2 …после паузы 1 с никто не «отключён» (resume переякорил отсчёт тишины)', `${hub.seatState(1)}/${hub.seatState(2)}`, 'active/active');
  // Долгая пауза: 6 с > disconnectMs — после resume места всё ещё активны.
  room.pause();
  for (let i = 0; i < 360; i++) {
    clock.advance(TICK);
    hub.poll();
  }
  room.resume();
  await runUntil(hub.emittedTick + 5, [g1, g2]);
  equal('P3 пауза 6 с (> disconnectMs 5 с): после resume места активны, 5 тиков равны', `${hub.seatState(1)}/${allEqual([g1, g2])}`, 'active/true');

  // P4: гость вернулся (rejoin) во время паузы хоста — вслед за реплеем ему уходит pause:
  // иначе он стоит в 'game' на замороженном кадре, не зная почему (волна 5, SUMWOLF-160).
  room.pause();
  const pausesBefore = g2.control.filter((m) => m.t === 'pause').length;
  relay.core.closeConn(relay.core.conn(g2.room.id), CLOSE.HANDSHAKE, 'dead', clock.now());
  await waitFor(() => g2.room.netState === 'reconnecting');
  clock.advance(500);
  g2.room.poll();
  await waitFor(() => g2.room.netState === 'inRaid' && g2.driver.appliedTick === hub.emittedTick);
  // pause доезжает следом за реплеем хвоста (один send хоста), но доставка —
  // настоящий оборот WS: ждать кадр, а не проверять вслепую между задачами.
  await waitFor(() => g2.control.filter((m) => m.t === 'pause').length > pausesBefore, 8000);
  const kindsP4 = g2.control.map((m) => m.t);
  equal('P4 rejoin во время паузы хоста: после реплея гость получил pause — знает, что кадр стоит по воле хоста', `${kindsP4.lastIndexOf('pause') > kindsP4.lastIndexOf('replay')}/${g2.control.filter((m) => m.t === 'pause').length - pausesBefore}/${hub.paused}/${g2.room.seat}`, 'true/1/true/2');
  room.resume();
  await waitFor(() => g2.control.filter((m) => m.t === 'resume').length >= 2);
  await runUntil(hub.emittedTick + 5, [g1, g2]);
  equal('P4 …resume: вернувшийся гость продолжает, равен', `${allEqual([g1, g2])}/${g2.room.stats.desyncs}`, 'true/0');
}

// ============================================================================
console.log('\n== J. Обрыв гостя: rejoin по токену, реплей недостающего ==');
{
  const appliedBefore = g1.driver.appliedTick;
  const token = g1.token;
  const connId = g1.room.id;
  relay.core.closeConn(relay.core.conn(connId), CLOSE.HANDSHAKE, 'dead', clock.now());
  await waitFor(() => g1.room.netState === 'reconnecting');
  equal('J1 relay закрыл сокет гостя 4001 → reconnecting, ссылка не закрыта', `${g1.room.netState}/${g1.link.currentState}`, 'reconnecting/reconnecting');
  // Хост тем временем тикает: место 1 без ввода → нейтрализация (детерминировано), 20 тиков.
  const away = await runUntil(appliedBefore + 20, [g2]);
  equal('J1 …хост тикает без гостя 20 тиков: место 1 нейтрализовано и помечено lagging, место 2 активно', `${away - appliedBefore}/${hub.seatState(1)}/${hub.seatState(2)}`, '20/lagging/active');
  clock.advance(500);
  g1.room.poll();
  await waitFor(() => g1.room.netState === 'inRaid' && g1.driver.appliedTick === hub.emittedTick);
  equal('J2 rejoin по токену: то же место, replay applied+1..emitted (20 пакетов), догнал', `${g1.room.seat}/${g1.room.token === token}/${g1.driver.appliedTick === hub.emittedTick}/${g1.room.stats.replayedPackets}`, '1/true/true/20');
  equal('J2 …повторный start после rejoin проигнорирован (Sim гостя цел), пересборок нет', `${g1.control.filter((m) => m.t === 'start').length}/${g1.room.stats.desyncs}`, '1/0');
  await runUntil(hub.emittedTick + 20, [g1, g2]);
  equal('J3 …20 тиков после возврата: все равны, место 1 снова активно', `${allEqual([g1, g2])}/${hub.seatState(1)}`, 'true/active');
  isTrue('J3 …хост: место 1 получило replay (replaysSent ≥ 1)', room.stats.replaysSent >= 1);
}

// ============================================================================
console.log('\n== X. Расхождение хеша: desync → пересборка с 0 по журналу ==');
{
  const mismatchesBefore = room.stats.hashMismatched;
  // Гость 2 шлёт чужой хеш на ближайшем чекпоинте (360).
  g2.hashOverride = 'deadbeef';
  const target = Math.ceil((g2.driver.appliedTick + 1) / HASH_EVERY_TICKS) * HASH_EVERY_TICKS;
  await runUntil(target + 2, [g1, g2]);
  await waitFor(() => g2.room.stats.desyncs === 1);
  g2.hashOverride = null;
  equal('X1 чужой хеш на чекпоинте → хост: mismatch ×1, desync{to} месту 2, реплей с 0; гость: onRebuild ×1', `${room.stats.hashMismatched - mismatchesBefore}/${desyncs.at(-1)?.[0]}/${desyncs.at(-1)?.[1] >= target}/${g2.room.stats.desyncs}/${target}`, `1/2/true/1/${target}`);
  await waitFor(() => g2.driver.appliedTick === hub.emittedTick && g2.room.netState === 'inRaid');
  equal('X2 пересборка: driver.reset с новым Sim, применены пакеты 0..emitted, applied = emitted', `${g2.driver.appliedTick === hub.emittedTick}/${g2.room.stats.replayedPackets >= target}`, 'true/true');
  equal('X2 …sha256 снапшотов равны: журнал вернул гостя в строй', `${allEqual([g1, g2])}/${g2.sim.stateHash() === hostSim.stateHash()}`, 'true/true');
  equal('X2 …ввод гостя на время реплея подавлен (опоздавший ввод не ушёл хосту)', g2.room.stats.suppressedInputs >= target ? 'true' : String(g2.room.stats.suppressedInputs), 'true');
  const nextCp = target + HASH_EVERY_TICKS;
  await runUntil(nextCp + 1, [g1, g2]);
  equal(`X3 …до следующего чекпоинка (${nextCp}): равны, хеши обоих гостей сверенны чисто`, `${allEqual([g1, g2])}/${g1.hashes[nextCp] === room.checkpoints.get(nextCp) && g2.hashes[nextCp] === room.checkpoints.get(nextCp)}/${room.stats.hashMismatched - mismatchesBefore}`, 'true/true/1');
}


// ============================================================================
console.log('\n== H. Обрыв хоста: host-claim по токену, догон, resume ==');
{
  const emittedBefore = hub.emittedTick;
  relay.core.closeConn(relay.core.hostOf(ROOM), 1011, 'test', clock.now());
  await waitFor(() => hostStates.at(-1) === 'reconnecting');
  equal('H1 обрыв хоста: hub.pause, состояние reconnecting', `${hub.paused}/${hostStates.at(-1)}`, 'true/reconnecting');
  // Гости тика не получают; время идёт — ссылка хоста переподключится по ступени 0.5 с.
  for (let i = 0; i < 20; i++) {
    clock.advance(TICK);
    g1.room.poll();
    g2.room.poll();
  }
  equal('H1 …без хоста пакетов нет, гости в inRaid (ждут)', `${hub.emittedTick === emittedBefore}/${g1.room.netState}`, 'true/inRaid');
  clock.advance(500 - 20 * TICK + 5);
  hostLink.poll();
  await waitFor(() => hostStates.at(-1) === 'connected');
  await waitFor(() => !hub.paused && g1.control.some((m) => m.t === 'resume') && g2.control.some((m) => m.t === 'resume'));
  equal('H2 host-claim по ownership-токену → created{тот же код}, гостям хвост, resume', `${room.room?.code === ROOM}/${!hub.paused}/${g1.control.filter((m) => m.t === 'replay').length >= 1}/${g1.room.netState}`, 'true/true/true/inRaid');
  await runUntil(emittedBefore + 40, [g1, g2]);
  equal('H3 …40 тиков после возврата хоста: все равны, хвост реплея (CATCH_UP_TICKS + 1 = 17 пакетов) отброшен драйверами как повторы', `${allEqual([g1, g2])}/${hub.emittedTick - emittedBefore}/${g1.driver.stats.droppedDuplicates}`, `true/40/${net.CATCH_UP_TICKS + 1}`);
  isTrue('H3 …гость 1 не пересобирал Sim (catch-up, не desync)', g1.room.stats.desyncs === 0);

  // Хост пропал навсегда: ссылка хоста закрыта, relay hostless 15 с → гости 4004.
  relay.core.closeConn(relay.core.hostOf(ROOM), 1011, 'test', clock.now());
  await waitFor(() => hostStates.at(-1) === 'reconnecting');
  hostLink.close();
  clock.advance(relayConfig.limits.hostlessMs + 1);
  relay.tick(clock.now());
  await waitFor(() => g1.room.netState === 'rejected' && g2.room.netState === 'rejected');
  equal('H4 хост не вернулся за 15 с → relay закрыл гостей 4004, rejected/hostLost, переподключения нет, комната удалена', `${g1.room.netState}/${g1.states.at(-1)?.[1]}/${g1.link.currentState}/${relay.stats().rooms}`, 'rejected/hostLost/closed/0');
  isTrue('H4 …гость 2 тоже rejected/hostLost', g2.room.netState === 'rejected' && g2.states.at(-1)?.[1] === 'hostLost');
}

// ============================================================================
console.log('\n== S. Security-аудит 160: pick, шторм pauseReq, серия desync ==');
{
  // После H4 комната удалена — свежая: хост + 1 гость (Отряд из 2).
  const hub2 = new HostHub({ seats: 2, clock });
  const sim2 = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1, 2));
  const driver2 = new LockstepDriver({ transport: hub2, sim: sim2, seats: [0] });
  const link2 = new WsLink({ url: relay.url, clock });
  const desyncs2 = [];
  const reqs2 = [];
  const room2 = new WsRoomHost({ link: link2, hub: hub2, clock, seats: 2, hostHash: () => sim2.stateHash(), isKnownClass: (id) => KNOWN_CLASSES.has(id) });
  room2.onDesync((seat, tick) => desyncs2.push([seat, tick]));
  room2.onPauseRequest((seat) => reqs2.push(seat));
  room2.open();
  await waitFor(() => room2.room !== null);
  const g = makeGuest(undefined, room2.room.code);
  await waitFor(() => g.room.seat !== null);
  g.room.pick('not-a-class'); // charset проходит, CLASSES — нет
  g.room.pick('Scout'); // и charset не проходит — декодер роняет до хоста
  await pause(30);
  equal('S1 pick с чужим классом → reject{protocol} адресу, pick отброшен, гость остался в комнате (joined)', `${g.control.filter((m) => m.t === 'reject' && m.reason === 'protocol').length}/${g.room.netState}/${g.link.currentState}/${room2.classOf(1)}`, '1/joined/open/assault');
  g.room.pick('scout');
  await waitFor(() => room2.classOf(1) === 'scout');
  equal('S1 …pick с классом из CLASSES принят', room2.classOf(1), 'scout');

  room2.startRaid({ seed: SEED, raidId: RAID_ID, squad: ['assault', 'scout'] });
  driver2.start();
  await waitFor(() => g.driver !== null);
  const runUntil2 = async (target) => {
    let guard = 0;
    while (hub2.emittedTick < target && guard++ < 4000) {
      clock.advance(TICK);
      hub2.poll();
      g.room.poll();
      const emitted = hub2.emittedTick;
      await waitFor(() => g.driver !== null && g.driver.appliedTick >= emitted);
      await pause();
    }
  };
  await runUntil2(10);
  for (let i = 0; i < 10; i++) g.room.requestPause();
  await pause(40);
  equal('S2 шторм pauseReq (10 за долю секунды): хосту одно событие, 9 отброшены debounce (MEDIUM-6)', `${reqs2.length}/${room2.stats.pauseReqDropped}`, '1/9');
  clock.advance(5000);
  g.room.requestPause();
  await waitFor(() => reqs2.length === 2);
  equal('S2 …через 5 с просьба проходит снова', reqs2.length, 2);

  // Три расхождения подряд на одном месте (по одному на чекпоинт 120/240/360) → авто-kick.
  let streak = 0;
  while (streak < 3) {
    const nextCp = Math.floor(hub2.emittedTick / HASH_EVERY_TICKS) * HASH_EVERY_TICKS + HASH_EVERY_TICKS;
    g.hashOverride = 'deadbeef';
    await runUntil2(nextCp + 2);
    await waitFor(() => room2.stats.hashMismatched === streak + 1);
    streak++;
    if (streak < 3) {
      await waitFor(() => g.driver.appliedTick === hub2.emittedTick && g.room.netState === 'inRaid');
      await runUntil2(hub2.emittedTick + 3);
    }
  }
  await waitFor(() => g.room.netState === 'kicked');
  equal('S3 три чужих хеша подряд: 1-й и 2-й — desync + реплей, 3-й → kick (DESYNC_KICK_STREAK), место свободно, событие onDesync с местом', `${room2.stats.hashMismatched}/${room2.stats.desyncKicks}/${g.control.filter((m) => m.t === 'desync').length}/${g.room.netState}/${room2.seatedGuests().length}/${desyncs2.at(-1)?.[0]}/${(desyncs2.at(-1)?.[1] ?? 0) >= 3 * HASH_EVERY_TICKS}`, '3/1/2/kicked/0/1/true');
  isTrue('S3 …relay закрыл сокет гостя 4005, hostLost не при чём', g.link.currentState === 'closed');
  link2.close();
}

// ============================================================================
console.log('\n== T. Ревью 160: терминальный reject, kick{seat:0}, пауза после возврата хоста ==');
{
  const hub3 = new HostHub({ seats: 2, clock });
  const sim3 = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1, 2));
  const driver3 = new LockstepDriver({ transport: hub3, sim: sim3, seats: [0] });
  const link3 = new WsLink({ url: relay.url, clock });
  const room3 = new WsRoomHost({ link: link3, hub: hub3, clock, seats: 2, hostHash: () => sim3.stateHash(), isKnownClass: (id) => KNOWN_CLASSES.has(id) });
  room3.open();
  await waitFor(() => room3.room !== null);
  const a = makeGuest(undefined, room3.room.code);
  await waitFor(() => a.room.seat !== null);
  // T1: третий в комнату из двух → reject full терминален: close-событие (1000) не превращает его в reconnecting.
  const extra = makeGuest(undefined, room3.room.code);
  await waitFor(() => extra.room.netState === 'rejected');
  clock.advance(1000);
  extra.room.poll();
  await pause(60);
  equal('T1 reject full → rejected остаётся rejected после close сокета (не reconnecting), ссылка closed, повторов нет', `${extra.room.netState}/${extra.states.at(-1)?.[0]}/${extra.link.currentState}/${extra.link.attempts}/${extra.room.stats.retries}`, 'rejected/rejected/closed/1/0');
  extra.room.dispose();
  // T2: kick{seat:0} сырым кадром от хоста — relay роняет, сокет хоста и комната живы.
  link3.sendMsg(ROUTE_ALL, { t: 'kick', v: PROTOCOL_VERSION, seat: 0 });
  await pause(40);
  equal('T2 kick{seat:0} от хоста → drop: хост жив, комната жива, гость при месте', `${link3.currentState}/${relay.stats().rooms}/${room3.seatedGuests().join(',')}`, 'open/1/1');
  // T3: пауза хоста (по воле хоста) → обрыв сокета хоста → host-claim → гостям start + хвост + pause.
  room3.startRaid({ seed: SEED, raidId: RAID_ID, squad: ['assault', 'scout'] });
  driver3.start();
  await waitFor(() => a.driver !== null);
  const run3 = async (target) => {
    let guard = 0;
    while (hub3.emittedTick < target && guard++ < 4000) {
      clock.advance(TICK);
      hub3.poll();
      a.room.poll();
      const emitted = hub3.emittedTick;
      await waitFor(() => a.driver !== null && a.driver.appliedTick >= emitted);
      await pause();
    }
  };
  await run3(20);
  room3.pause();
  await waitFor(() => a.control.some((m) => m.t === 'pause'));
  const pauseCount = a.control.filter((m) => m.t === 'pause').length;
  const replayCount = a.control.filter((m) => m.t === 'replay').length;
  const hostStates3 = [];
  room3.onNetState((st) => hostStates3.push(st));
  relay.core.closeConn(relay.core.hostOf(room3.room.code), 1011, 'test', clock.now());
  await waitFor(() => hostStates3.at(-1) === 'reconnecting'); // close-событие сокета обработано — лестница стартовала
  clock.advance(600);
  link3.poll();
  const reclaimed = await waitFor(() => hostStates3.at(-1) === 'connected', 8000);
  const gotReplay = await waitFor(() => a.control.filter((m) => m.t === 'replay').length === replayCount + 1, 8000);
  const gotPause = await waitFor(() => a.control.filter((m) => m.t === 'pause').length === pauseCount + 1, 8000);
  await pause(50);
  const ctl = a.control.map((m) => m.t);
  const lastReplay = ctl.lastIndexOf('replay');
  const lastPause = ctl.lastIndexOf('pause');
  equal('T3 пауза хоста + обрыв: host-claim прошёл, гостю start + реплей хвоста + pause (кадр стоит по воле хоста), resume не послан', `${reclaimed}/${gotReplay}/${gotPause}/${hub3.paused}/${a.room.netState}/${lastPause > lastReplay}/${a.control.filter((m) => m.t === 'resume').length}`, 'true/true/true/true/inRaid/true/0');
  room3.resume();
  await waitFor(() => a.control.filter((m) => m.t === 'resume').length >= 1);
  await run3(hub3.emittedTick + 5);
  equal('T3 …resume хоста: каденция пошла, гость догнал, хвост реплея отброшен как повторы', `${!hub3.paused}/${a.driver.appliedTick === hub3.emittedTick}/${a.driver.stats.droppedDuplicates}`, 'true/true/17');
  link3.close();
}

// ============================================================================
console.log('\n== U. Ре-ревью 160: петля rejoin в лобби, терминальные состояния хоста ==');
{
  const mkRelay = async (limits) => {
    const r = relayMod.createRelayServer(relayMod.loadConfig({}, { port: 0, host: '127.0.0.1', origins: ['http://game.test'], logger: quiet, now: () => clock.now(), limits: { ...relayMod.DEFAULT_LIMITS, statsEveryMs: 10 ** 9, ...limits } }));
    await r.listening;
    return r;
  };
  // U1: обрыв в лобби → возврат через join (не rejoin по мёртвому токену) → welcome с новым токеном.
  const hubU = new HostHub({ seats: 2, clock });
  const linkU = new WsLink({ url: relay.url, clock });
  const roomU = new WsRoomHost({ link: linkU, hub: hubU, clock, seats: 2 });
  roomU.open();
  await waitFor(() => roomU.room !== null);
  const u = makeGuest(undefined, roomU.room.code);
  await waitFor(() => u.room.seat !== null);
  const tokenU = u.token;
  const rejoins0 = relay.stats().counters.rejoins ?? 0;
  const joins0 = relay.stats().counters.joins ?? 0;
  relay.core.closeConn(relay.core.conn(u.room.id), CLOSE.HANDSHAKE, 'dead', clock.now());
  await waitFor(() => u.room.netState === 'reconnecting');
  clock.advance(600);
  u.room.poll();
  await waitFor(() => u.room.netState === 'joined' && u.room.seat !== null);
  await pause(60);
  equal('U1 обрыв в лобби: возврат через join → welcome (то же свободное место, новый токен), rejoin не шлётся — петли нет', `${u.room.netState}/${u.room.seat}/${u.token !== tokenU}/${relay.stats().counters.rejoins - rejoins0}/${relay.stats().counters.joins - joins0}/${u.room.stats.retries}`, 'joined/1/true/0/1/0');
  isTrue('U1 …хост видит гостя на месте 1', roomU.seatedGuests().includes(1));
  // U2: хост, чей create отвергнут лимитом relay (refused) — состояние не перезаписывается reconnecting.
  const tight = await mkRelay({ maxRoomsPerIp: 0 });
  const linkT = new WsLink({ url: tight.url, clock });
  const statesT = [];
  const roomT = new WsRoomHost({ link: linkT, hub: new HostHub({ seats: 2, clock }), clock, seats: 2 });
  roomT.onNetState((st) => statesT.push(st));
  roomT.open();
  await waitFor(() => statesT.includes('refused'));
  clock.advance(1000);
  linkT.poll();
  await pause(80);
  equal('U2 reject{rate} на create → refused остаётся refused после close сокета (не reconnecting), ссылка closed', `${statesT.at(-1)}/${linkT.currentState}/${linkT.attempts}`, 'refused/closed/1');
  // U3: host-claim по мёртвой комнате → reject{noRoom} → roomLost остаётся roomLost.
  const linkR = new WsLink({ url: tight.url, clock });
  const statesR = [];
  const roomR = new WsRoomHost({ link: linkR, hub: new HostHub({ seats: 2, clock }), clock, seats: 2, roomCode: 'ZZZZZZ', ownerToken: 'ffffffffffffffff' });
  roomR.onNetState((st) => statesR.push(st));
  roomR.open();
  await waitFor(() => statesR.includes('roomLost'));
  clock.advance(1000);
  linkR.poll();
  await pause(80);
  equal('U3 host-claim отвергнут (noRoom) → roomLost остаётся roomLost после close сокета, код и токен сброшены', `${statesR.at(-1)}/${linkR.currentState}/${roomR.room === null}`, 'roomLost/closed/true');
  await tight.close();
  linkU.close();
}

// ============================================================================
console.log('\n== B. Burst: залп desync+replay+пакеты при await' + "'" + 'нутой пересборке (ADR-0009 п. В.5) ==');
// Свой релей для B/B4: главный к концу прогона накопил состояние (сокеты
// разделов, вёдра join, hostless-окна) — burst-секциям нужен чистый, чтобы
// отказ/лимиты главного контура не подмешивались в сценарий.
const relayBB = relayMod.createRelayServer(relayMod.loadConfig({}, {
  port: 0, host: '127.0.0.1', origins: [SMOKE_ORIGIN], logger: quiet, now: () => clock.now(),
  limits: { ...relayMod.DEFAULT_LIMITS, statsEveryMs: 10 ** 9 },
}));
await relayBB.listening;
{
  // Свежая комната хост + 1 гость (Отряд из 2); пересборка гостя — как в main.ts:
  // reset + rebuildApplied() через оборот события (await фабрики карты). Залп
  // хоста desyncGuest — один синхронный send: desync, replay и пакеты 0..emitted
  // доезжают подряд (node-ws складывает их в одну макрозадачу — проба
  // tmp/probe-272/ws-burst.mjs), и окно комнаты обязано их все удержать.
  const hubB = new HostHub({ seats: 2, clock });
  const simB = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1, 2));
  const driverB = new LockstepDriver({ transport: hubB, sim: simB, seats: [0] });
  const linkB = new WsLink({ url: relayBB.url, clock });
  const roomB = new WsRoomHost({ link: linkB, hub: hubB, clock, seats: 2, hostHash: () => simB.stateHash(), isKnownClass: (id) => KNOWN_CLASSES.has(id) });
  const statesB = [];
  roomB.onNetState((st) => statesB.push(st));
  roomB.open();
  await waitFor(() => roomB.room !== null, 8000);
  isTrue('B0a комната создана (чистый релей)', roomB.room !== null, `room: ${roomB.room !== null}, states: ${statesB.join(',')}`);
  const gb = makeGuest(undefined, roomB.room.code, 'async', relayBB.url);
  await waitFor(() => gb.room.seat !== null, 8000);
  isTrue('B0b гость вошёл: место выдано', gb.room.seat !== null, `state: ${gb.room.netState}/${gb.states.at(-1)?.[1] ?? '-'}, link: ${gb.link.currentState}, conns: ${relayBB.stats().conns}`);
  gb.room.pick('scout');
  await waitFor(() => roomB.classOf(1) === 'scout', 8000);
  isTrue('B0c pick дошёл: место 1 — scout', roomB.classOf(1) === 'scout', `classOf(1): ${roomB.classOf(1)}`);
  roomB.startRaid({ seed: SEED, raidId: RAID_ID, squad: ['assault', 'scout'] });
  driverB.start();
  await waitFor(() => gb.driver !== null, 8000);
  isTrue('B0d start дошёл: Sim и драйвер гостя собраны', gb.driver !== null, `driver: ${gb.driver !== null}, start: ${gb.start !== null}, states: ${gb.states.map((x) => x[0]).join(',')}`);
  /** Гнать до тика target: время → poll хоста и гостя (+ keepalive ссылок).
   * Выход — как в runUntil: после последнего emitted гость ДОГНАЛ (WS-доставка —
   * оборот петли событий, pumpB выходит по emitted хоста; без догона под
   * нагрузкой хвост пакетов ещё в полёте — сравнение снапшотов ловило разные
   * тики, флейк B2 1-2 из ~10 в полном прогоне). */
  const pumpB = async (target) => {
    let guard = 0;
    while (hubB.emittedTick < target && guard++ < 4000) {
      clock.advance(TICK);
      hubB.poll();
      gb.room.poll();
      linkB.poll();
      await pause(1);
    }
    await waitFor(() => gb.driver !== null && gb.driver.appliedTick >= hubB.emittedTick);
    return hubB.emittedTick;
  };
  await pumpB(60);
  gb.hashOverride = 'deadbeef'; // чужой хеш на ближайшем чекпоинте → desync + залп
  const targetB = Math.ceil((gb.driver.appliedTick + 1) / HASH_EVERY_TICKS) * HASH_EVERY_TICKS;
  await pumpB(targetB + 2); // чекпоинт: хеш ушёл, хост сверил → desyncGuest одним send
  await waitFor(() => gb.room.stats.desyncs === 1);
  const emittedAtDesync = hubB.emittedTick; // конец залпа: реплей идёт до этого тика
  gb.hashOverride = null;
  await waitFor(() => gb.rebuildDone === 1);
  equal('B1 desync → окно комнаты держит залп: onRebuild ×1, rebuildApplied ×1; старый Sim применял только то, что пришло до кадра desync',
    `${gb.room.stats.desyncs}/${gb.rebuilds}/${gb.rebuildDone}/${gb.appliedAtRebuild <= emittedAtDesync}`,
    '1/1/1/true');
  await waitFor(() => gb.driver.appliedTick === hubB.emittedTick && gb.room.netState === 'inRaid');
  equal('B2 flush по порядку прихода: реплей 0..emitted применён НОВОМУ Sim, applied = emitted, догон inRaid, отбросов из очереди нет',
    `${gb.driver.appliedTick === hubB.emittedTick}/${gb.room.netState}/${gb.room.stats.rebuildDropped}/${gb.room.stats.replayedPackets >= targetB}`,
    'true/inRaid/0/true');
  await pumpB(hubB.emittedTick + 30);
  equal('B2 …sha256 снапшотов равны: пересборка по буферизованному журналу вернула гостя в строй',
    `${gb.driver.appliedTick === hubB.emittedTick}/${snapshotHash(gb.sim.getSnapshot()) === snapshotHash(simB.getSnapshot())}`,
    'true/true');
  gb.room.dispose();
  linkB.close();
}


// ============================================================================
console.log('\n== B4. Desync в окне старт-сборки: rebuildApplied на старт-пути (security 272, MED) ==');
{
  // Репро гейта 272 (tmp/272-sec): холодный чанк — Sim гостя появляется после
  // desync; до сборки комната шлёт чужой валидный хеш (как raid?.sim
  // устаревшего локального Рейда в main.ts) → хост desync'ит на чекпоинте.
  // Слушатель rebuild уходит (сборка в полёте) — без MED-fix окно живёт вечно
  // (тики в очереди, ввод подавлен, гость заморожен). Старт-путь закрывает его:
  // rebuildApplied() после driver.start().
  const hubD = new HostHub({ seats: 2, clock });
  const simD = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1, 2));
  const driverD = new LockstepDriver({ transport: hubD, sim: simD, seats: [0] });
  const linkD = new WsLink({ url: relayBB.url, clock });
  const roomD = new WsRoomHost({ link: linkD, hub: hubD, clock, seats: 2, hostHash: () => simD.stateHash(), isKnownClass: (id) => KNOWN_CLASSES.has(id) });
  const statesD = [];
  roomD.onNetState((st) => statesD.push(st));
  roomD.open();
  await waitFor(() => roomD.room !== null, 8000);
  isTrue('B4a комната создана: лимиты релея (maxRoomsPerIp/joinPerMinute) не отказали', roomD.room !== null, `room: ${roomD.room !== null}, states: ${statesD.join(',')}, rooms: ${relay.stats().rooms}`);
  const gd = makeGuest(undefined, roomD.room.code, 'deferred', relayBB.url);
  await waitFor(() => gd.room.seat !== null, 8000);
  isTrue('B4b гость вошёл: место выдано (welcome дошёл)', gd.room.seat !== null, `state: ${gd.room.netState}/${gd.states.at(-1)?.[1] ?? '-'}, link: ${gd.link.currentState}, conns: ${relayBB.stats().conns}`);
  gd.room.pick('scout');
  await waitFor(() => roomD.classOf(1) === 'scout', 8000);
  isTrue('B4c pick дошёл: место 1 — Разведчик, старт возможен', roomD.classOf(1) === 'scout', `classOf(1): ${roomD.classOf(1)}`);
  roomD.startRaid({ seed: SEED, raidId: RAID_ID, squad: ['assault', 'scout'] });
  driverD.start();
  /** Кадры комнаты B4: время → poll хоста и гостя (+ keepalive ссылок). */
  const pumpD = async (frames) => {
    for (let i = 0; i < frames; i++) {
      clock.advance(TICK);
      hubD.poll();
      gd.room.poll();
      linkD.poll();
      await pause(1);
    }
  };
  await pumpD(700); // до чекпоинта 120 и далее: чужой хеш → desyncGuest одним send
  await waitFor(() => gd.room.stats.desyncs === 1, 12000); // чужой хеш на чекпоинте 120
  await waitFor(() => gd.startDone === 1); // холодный чанк: Sim собран после desync
  await pumpD(700); // догон: flush очереди окна + живые тики
  await waitFor(() => gd.driver.appliedTick === hubD.emittedTick && gd.room.netState === 'inRaid');
  equal('B4 desync в окне старт-сборки: rebuild ушёл (guard building), окно закрыл старт-путь — applied = emitted, inRaid, отбросов нет',
    `${gd.rebuildBlocked}/${gd.startDone}/${gd.driver.appliedTick === hubD.emittedTick}/${gd.room.netState}/${gd.room.stats.rebuildDropped}`,
    '1/1/true/inRaid/0');
  equal('B4 …sha256 снапшотов равны: очередь окна применена новому Sim по порядку прихода', snapshotHash(gd.sim.getSnapshot()) === snapshotHash(simD.getSnapshot()), 'true');
  gd.room.dispose();
  linkD.close();
  await relayBB.close();
}

await relay.close();
// Код возврата — по итогу смоука, ЯВНЫМ exit (прецедент fall-smoke 378 и
// gc-пинов 379: строка после summary() не гарантирует честный rc — процесс
// живёт на хвосте сокетов/таймеров и выходит по дренажу петли событий, т.е.
// с чужим кодом, не дождавшись строки итога). Упавшая проверка роняет rc.
const failed = summary();
process.exit(failed ? 1 : 0);
