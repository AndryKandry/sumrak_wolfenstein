/**
 * Смоук relay (SUMWOLF-160, ADR-0007 п. 7): НАСТОЯЩИЙ WebSocket-сервер из
 * бандла (vite.relay.config.ts — тот же, что build:relay) и настоящие ws-клиенты
 * с Origin; время — ManualClock (relay.tick(now) зовёт смоук). Запуск:
 * npm run test:relay
 *
 * Разделы:
 *  - A — handshake: hello с connId, Origin → 403 до upgrade, путь → 404,
 *    чужая версия → reject{protocol} + 4002, молчание 5 с → 4001, текстовый
 *    кадр → 4002, /healthz.
 *  - B — create/join: created{room 6 знаков, token 16 hex}, noRoom, full,
 *    лимит комнат на IP, rate-limit join (10/мин, ведро), join-wait 10 с,
 *    host-claim: неверный токен = нет комнаты (без оракула), верный — created.
 *  - C — маршрутизация: welcome → место (seated), broadcast route 0 только
 *    посаженным, unicast месту k, host-only от гостя → drop, guest-only от
 *    хоста → drop, from переписан сокетом, 1009 на кадре > 4096, темп гостя,
 *    supersede 4006, kick 4005.
 *  - D — жизненный цикл: leave → leave{from} хосту и 1000, обрыв → leave{from},
 *    hostless 15 с → 4004 и комната удалена, host-claim в окно — гости без
 *    места инжектируются хосту заново, ping/pong.
 *  - E — ядро с фейковыми транспортами: ws.ping на 15 с тишины, dead 45 с → 4001.
 *  - G — логи: ни IP, ни кода комнаты, ни токенов в строках; алиас r<N>;
 *    bucket 8 hex; статистика раз в минуту.
 *  - S — security-аудит 160: темп кадров всех ролей (new-флуд → 4002, хост в
 *    залпе не ограничен), backpressure (медленный читатель → 4001 slow),
 *    reject хоста с причиной relay → drop, welcome с местом вне Отряда /
 *    самому хосту → drop, доверенный прокси (X-Forwarded-For → лимиты на
 *    клиента; без доверия заголовок игнорируется), ключ IPv6 /64, отказы под
 *    лимитом — warn ≤ 1/мин на ключ + счётчики ev_*.
 */
import http from 'node:http';
import { WebSocket as WsClient } from 'ws';
import { ManualClock, allOf, bundle, equal, isTrue, summary } from './lib.mjs';
import { bundleRelay } from './relay-lib.mjs';

const net = (await bundle()).net;
const relayMod = await bundleRelay();
const { createRelayServer, loadConfig, RelayRooms, TokenBucket, CLOSE } = relayMod;
const { PROTOCOL_VERSION, ROOM_CODE_LENGTH, FRAME_MAX, ROUTE_ALL, ROUTE_CONN, decodeFrame, decodeFrameMessage, encodeFrame, encodeMsgFrame } = net;

const ORIGIN = 'http://game.test';
const TOKEN = '0123456789abcdef';

// ---------- клиент ws с Origin ----------
class Client {
  constructor(url, origin = ORIGIN, headers = {}) {
    this.frames = [];
    this.closeInfo = null;
    this.httpStatus = null;
    this.ws = new WsClient(url, { origin: origin ?? undefined, headers });
    this.ws.on('message', (data, isBinary) => {
      if (isBinary) this.frames.push(new Uint8Array(data));
    });
    this.ws.on('close', (code, reason) => {
      this.closeInfo = { code, reason: String(reason) };
    });
    this.ws.on('unexpected-response', (_req, res) => {
      this.httpStatus = res.statusCode;
    });
    this.ws.on('error', () => undefined); // отказ upgrade виден через httpStatus
  }
  /** Разобранные сообщения в порядке прихода. */
  get msgs() {
    return this.frames.map((f) => decodeFrameMessage(decodeFrame(f).payload));
  }
  get routes() {
    return this.frames.map((f) => decodeFrame(f).route);
  }
  get pongs() {
    return this.msgs.filter((m) => m?.t === 'pong').length;
  }
  send(frame) {
    this.ws.send(frame);
  }
  sendMsg(route, msg) {
    this.send(encodeMsgFrame(route, msg));
  }
  get id() {
    return this.msgs.find((m) => m?.t === 'hello')?.to ?? null;
  }
  terminate() {
    this.ws.terminate();
  }
}

/** Ждать условие (обороты цикла событий по 1 мс); false — не дождались. */
async function waitFor(pred, maxMs = 4000) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 1));
  }
  return pred();
}
const pause = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const opened = (client) => waitFor(() => client.id !== null);
const closedWith = (client, code) => waitFor(() => client.closeInfo?.code === code);
/** Закрыть посторонние сокеты раздела, чтобы не мешали счётчикам следующих. */
const closeAll = async (clients) => {
  for (const c of clients) if (c.closeInfo === null) c.ws.close();
  await waitFor(() => clients.every((c) => c.closeInfo !== null));
};

// ---------- relay под смоук ----------
const clock = new ManualClock();
const logLines = [];
const push = (lvl) => (m, f) => logLines.push({ lvl, m, ...f });
const logger = { debug: push('debug'), info: push('info'), warn: push('warn'), error: push('error') };
const LIMITS = {
  ...relayMod.DEFAULT_LIMITS,
  maxConnsPerIp: 32,
  maxRoomsPerIp: 2,
  maxRooms: 3,
  joinPerMinute: 10,
  guestFrameBurst: 50,
  guestFramesPerSec: 10,
};
const startRelay = async (overrides = {}) => {
  const config = loadConfig(
    {},
    { port: 0, host: '127.0.0.1', origins: [ORIGIN], logger, now: () => clock.now(), logSecret: new TextEncoder().encode('smoke-secret'), limits: LIMITS, ...overrides },
  );
  const relay = createRelayServer(config);
  await relay.listening;
  return relay;
};
/** Сдвинуть часы и тикнуть relay; живые клиенты beforehand пингуют (иначе dead 45 с). */
const advance = async (relay, ms, alive = []) => {
  const before = alive.map((c) => c.pongs);
  for (const c of alive) c.sendMsg(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: 1 });
  if (alive.length > 0) await waitFor(() => alive.every((c, i) => c.pongs > before[i]));
  clock.advance(ms);
  relay.tick(clock.now());
};
const counter = (relay, key) => relay.stats().counters[key] ?? 0;

// ============================================================================
console.log('\n== A. Handshake: Origin, путь, версия, таймауты ==');
const relay = await startRelay();
{
  const a = new Client(relay.url);
  isTrue('A1 соединение с разрешённым Origin открыто, получен hello с connId (16 hex)', await opened(a) && /^[0-9a-f]{16}$/.test(a.id ?? ''));
  equal('A1 …hello: route 0, версия протокола', `${a.routes[0]}/${a.msgs[0]?.v}`, `${ROUTE_ALL}/${PROTOCOL_VERSION}`);

  const no = new Client(relay.url, null);
  await waitFor(() => no.httpStatus !== null);
  equal('A2 без Origin → 403 до upgrade', no.httpStatus, 403);
  const evil = new Client(relay.url, 'http://evil.test');
  await waitFor(() => evil.httpStatus !== null);
  equal('A2 чужой Origin → 403', evil.httpStatus, 403);
  // Путь, точно не равный RELAY_PATH: последний сегмент url заменяется целиком —
  // проба не должна зависеть от умолчания RELAY_PATH в config.ts (было /ws, стало /relay).
  const wrongPath = new Client(relay.url.replace(/\/[^/]+$/, '/other'));
  await waitFor(() => wrongPath.httpStatus !== null);
  equal('A3 путь не RELAY_PATH → 404', wrongPath.httpStatus, 404);
  equal('A3 …отказы не регистрируют соединений (только A1)', relay.stats().conns, 1);
  await closeAll([a]); // a не прошёл handshake — закрыт сам, пока не истекли 5 с (A6)

  const old = new Client(relay.url);
  await opened(old);
  old.sendMsg(ROUTE_ALL, { t: 'create', v: 1, seats: 3 });
  await waitFor(() => old.msgs.some((m) => m?.t === 'reject'));
  await closedWith(old, CLOSE.PROTOCOL);
  equal('A4 чужая версия → reject{protocol} и закрытие 4002', `${old.msgs.find((m) => m?.t === 'reject')?.reason}/${old.closeInfo?.code}`, `protocol/${CLOSE.PROTOCOL}`);

  const text = new Client(relay.url);
  await opened(text);
  text.ws.send('{}');
  await closedWith(text, CLOSE.PROTOCOL);
  equal('A5 текстовый кадр → 4002', text.closeInfo?.code, CLOSE.PROTOCOL);

  const silent = new Client(relay.url);
  await opened(silent);
  await advance(relay, LIMITS.handshakeMs - 1);
  isTrue('A6 …за 1 мс до handshake-таймаута сокет жив', silent.closeInfo === null);
  await advance(relay, 1);
  await closedWith(silent, CLOSE.HANDSHAKE);
  equal('A6 молчание 5 с без relay-кадра → 4001', silent.closeInfo?.code, CLOSE.HANDSHAKE);

  const health = await new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${relay.port}/healthz`, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      })
      .on('error', reject);
  });
  const healthJson = JSON.parse(health.body);
  equal('A7 /healthz → 200 JSON {ok, conns, counters}', `${health.status}/${healthJson.ok}/${typeof healthJson.conns}`, '200/true/number');
  isTrue('A7 …счётчики закрытий читаются: 4002 ×2 (версия, текст), 4001 ×1 (handshake)', counter(relay, '4002') === 2 && counter(relay, '4001') === 1);
}

// ============================================================================
console.log('\n== B. create/join: комната, места, лимиты ==');
let host;
let room;
let g1;
{
  const strays = [];
  host = new Client(relay.url);
  await opened(host);
  host.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 5 });
  await waitFor(() => host.msgs.some((m) => m?.t === 'created'));
  const created = host.msgs.find((m) => m?.t === 'created');
  room = created.room;
  equal('B1 create{seats:5} → created{to = connId, room 6 знаков алфавита, token 16 hex}', `${created.to === host.id}/${new RegExp(`^[A-HJ-NP-Z2-9]{${ROOM_CODE_LENGTH}}$`).test(room)}/${/^[0-9a-f]{16}$/.test(created.token)}`, 'true/true/true');
  equal('B1 …relay: 1 комната, хост посажен на место 0', `${relay.stats().rooms}/${relay.stats().seated}`, '1/1');

  const lost = new Client(relay.url);
  await opened(lost);
  lost.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: 'ZZZZZZ' });
  await waitFor(() => lost.msgs.some((m) => m?.t === 'reject'));
  equal('B2 join в несуществующую комнату → reject noRoom', lost.msgs.find((m) => m?.t === 'reject')?.reason, 'noRoom');
  strays.push(lost);

  g1 = new Client(relay.url);
  await opened(g1);
  g1.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.some((m) => m?.t === 'join'));
  const joinMsg = host.msgs.find((m) => m?.t === 'join');
  equal('B3 join → хосту join{from = connId гостя, назначенный relay}', `${joinMsg.from === g1.id}/${Object.keys(joinMsg).sort().join(',')}`, 'true/from,t,v');
  equal('B3 …гость ждёт welcome: место −1, в seated его нет', relay.stats().seated, 1);
  host.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g1.id, seat: 1, seats: 5, token: TOKEN });
  await waitFor(() => g1.msgs.some((m) => m?.t === 'welcome'));
  equal('B3 …welcome хоста сажает гостя на место 1 (seated = 2)', `${g1.msgs.find((m) => m?.t === 'welcome')?.seat}/${relay.stats().seated}`, '1/2');

  // Лимит комнат на IP: у этого IP уже 1; вторую создать можно, третью — нет.
  const h2 = new Client(relay.url);
  await opened(h2);
  h2.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 2 });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'created'));
  const h3 = new Client(relay.url);
  await opened(h3);
  h3.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 2 });
  await waitFor(() => h3.msgs.some((m) => m?.t === 'reject'));
  equal('B4 лимит комнат на IP (2): третья → reject rate', h3.msgs.find((m) => m?.t === 'reject')?.reason, 'rate');
  equal('B4 …ведро join: create тоже стоит токен (3 create + 2 join = 5 из 10)', relay.core.joinTokens('127.0.0.1', clock.now()), 5);
  strays.push(h3);

  // Комната на 2 места (хост + 1 гость): второй гость — full.
  const room2 = h2.msgs.find((m) => m?.t === 'created').room;
  const ga = new Client(relay.url);
  await opened(ga);
  ga.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: room2 });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'join'));
  const gb = new Client(relay.url);
  await opened(gb);
  gb.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: room2 });
  await waitFor(() => gb.msgs.some((m) => m?.t === 'reject'));
  equal('B5 гости ≤ seats − 1: в комнату на 2 второй гость → reject full', gb.msgs.find((m) => m?.t === 'reject')?.reason, 'full');
  strays.push(gb);
  // Хост второй комнаты сажает первого гостя — комната переживёт join-wait до B8.
  h2.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: ga.id, seat: 1, seats: 2, token: TOKEN });
  await waitFor(() => ga.msgs.some((m) => m?.t === 'welcome'));

  // Rate-limit: 3 токена осталось → 3 join проходят (noRoom), 4-й → rate.
  const rateClients = [];
  let rate = null;
  for (let i = 0; i < 4; i++) {
    const c = new Client(relay.url);
    await opened(c);
    c.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: 'ZZZZZZ' });
    await waitFor(() => c.msgs.some((m) => m?.t === 'reject'));
    if (i === 3) rate = c.msgs.find((m) => m?.t === 'reject')?.reason;
    rateClients.push(c);
  }
  equal('B6 join 10/мин/IP (create/host-claim в том же ведре): после исчерпания → reject rate', `${rate}/${counter(relay, 'rate')}`, 'rate/2');
  await advance(relay, 30_000, [host, g1, h2, ga]);
  equal('B6 …через 30 с ведро пополнилось наполовину (5)', relay.core.joinTokens('127.0.0.1', clock.now()), 5);
  await advance(relay, 30_000, [host, g1, h2, ga]);
  equal('B6 …через минуту — до ёмкости 10', relay.core.joinTokens('127.0.0.1', clock.now()), 10);
  await closeAll(rateClients);

  // join-wait: гость без welcome 10 с → 4001, хосту leave.
  const gw = new Client(relay.url);
  await opened(gw);
  const joinsBefore = host.msgs.filter((m) => m?.t === 'join').length;
  gw.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.filter((m) => m?.t === 'join').length === joinsBefore + 1);
  await advance(relay, LIMITS.joinWaitMs - 1, [host, g1, h2, ga]);
  isTrue('B7 …за 1 мс до join-wait гость ещё жив', gw.closeInfo === null);
  await advance(relay, 1, [host, g1, h2, ga]);
  await closedWith(gw, CLOSE.HANDSHAKE);
  equal('B7 join-wait 10 с без welcome → гость закрыт 4001, хосту leave{from}', `${gw.closeInfo?.code}/${host.msgs.some((m) => m?.t === 'leave' && m.from === gw.id)}`, `${CLOSE.HANDSHAKE}/true`);
  isTrue('B7 …посаженный гость (g1) join-wait не касается', g1.closeInfo === null);

  // host-claim: без хоста join → noHost; токен неверный → noRoom (оракула нет).
  h2.terminate();
  await waitFor(() => relay.stats().hostless === 1);
  const gc = new Client(relay.url);
  await opened(gc);
  gc.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: room2 });
  await waitFor(() => gc.msgs.some((m) => m?.t === 'reject'));
  equal('B8 хост отвалился: join → reject noHost', gc.msgs.find((m) => m?.t === 'reject')?.reason, 'noHost');
  const fake = new Client(relay.url);
  await opened(fake);
  fake.sendMsg(ROUTE_ALL, { t: 'host-claim', v: PROTOCOL_VERSION, room: room2, token: 'ffffffffffffffff' });
  await waitFor(() => fake.msgs.some((m) => m?.t === 'reject'));
  fake.sendMsg(ROUTE_ALL, { t: 'host-claim', v: PROTOCOL_VERSION, room: 'QQQQQQ', token: 'ffffffffffffffff' });
  await waitFor(() => fake.msgs.filter((m) => m?.t === 'reject').length === 2);
  equal('B8 host-claim с неверным токеном и с несуществующей комнатой — один ответ noRoom (без оракула), сокет жив', `${fake.msgs.filter((m) => m?.t === 'reject').map((m) => m.reason).join(',')}/${fake.closeInfo === null}`, 'noRoom,noRoom/true');
  strays.push(fake, gc, ga);
  await closeAll(strays);
  await waitFor(() => relay.stats().rooms === 1 && relay.stats().hostless === 0);
  equal('B8 …после ухода последнего гостя hostless-комната удалена', `${relay.stats().hostless}/${relay.stats().rooms}`, '0/1');
  isTrue('B8 …отказанные клиенты (reject) закрылись 4001 по handshake-таймауту: комната и лимиты не заняты мёртвыми сокетами', relay.stats().conns === 2);
}

// ============================================================================
console.log('\n== C. Маршрутизация: места, route, роли, supersede, kick ==');
let g2;
let g1b;
{
  const g1Before = g1.frames.length;
  g2 = new Client(relay.url);
  await opened(g2);
  g2.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.some((m) => m?.t === 'join' && m.from === g2.id));
  const g3 = new Client(relay.url);
  await opened(g3);
  g3.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.some((m) => m?.t === 'join' && m.from === g3.id));
  host.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g2.id, seat: 2, seats: 5, token: TOKEN });
  await waitFor(() => g2.msgs.some((m) => m?.t === 'welcome'));
  equal('C1 welcome (route 255 по to) доставлен только адресату; relay посадил место 2 (хост, 1 и 2 = 3)', `${g2.msgs.some((m) => m?.t === 'welcome' && m.seat === 2)}/${g1.frames.length - g1Before}/${g3.msgs.some((m) => m?.t === 'welcome')}/${relay.stats().seated}`, 'true/0/false/3');
  equal('C1 …welcome пришёл с route 255', String(g2.routes[g2.msgs.findIndex((m) => m?.t === 'welcome')]), String(ROUTE_CONN));

  const tickFrame = encodeFrame(ROUTE_ALL, new Uint8Array([2, 7, 0, 0, 0, 5, 0, 0, 0, 0]));
  const b1 = g1.frames.length;
  const b2 = g2.frames.length;
  const b3 = g3.frames.length;
  host.send(tickFrame);
  await waitFor(() => g1.frames.length === b1 + 1 && g2.frames.length === b2 + 1);
  isTrue('C2 тик-пакет route 0 → обоим посаженным гостям, байт-в-байт', g1.frames.at(-1).every((b, i) => b === tickFrame[i]) && g2.frames.at(-1).every((b, i) => b === tickFrame[i]));
  await pause();
  equal('C2 …гость без welcome (место −1) рассылку не получает', g3.frames.length - b3, 0);

  host.sendMsg(2, { t: 'replay', v: PROTOCOL_VERSION, to: g2.id, first: 0, last: 3 });
  await waitFor(() => g2.msgs.some((m) => m?.t === 'replay'));
  await pause();
  equal('C3 unicast месту 2 → только гость места 2, route = 2', `${g2.msgs.some((m) => m?.t === 'replay')}/${g1.msgs.some((m) => m?.t === 'replay')}/${g2.routes[g2.msgs.findIndex((m) => m?.t === 'replay')]}`, 'true/false/2');
  const noTarget0 = counter(relay, 'noTarget');
  host.sendMsg(4, { t: 'replay', v: PROTOCOL_VERSION, to: 'nobody', first: 0, last: 1 });
  host.sendMsg(ROUTE_CONN, { t: 'desync', v: PROTOCOL_VERSION, to: 'nobody' });
  await pause();
  equal('C3 …unicast пустому месту и соединению не из комнаты — никуда (noTarget ×2)', `${counter(relay, 'noTarget') - noTarget0}/${g1.msgs.some((m) => m?.t === 'replay')}`, '2/false');

  const hostOnly0 = counter(relay, 'hostOnly');
  g1.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g3.id, seat: 3, seats: 5, token: TOKEN });
  g1.send(tickFrame);
  g1.sendMsg(ROUTE_ALL, { t: 'start', v: PROTOCOL_VERSION, seed: 1, raidId: 'r', squad: ['a', 'b'], inputDelayTicks: 2, difficulty: 'depth' });
  await pause();
  equal('C4 host-only от гостя (welcome, тик-пакет, start) → drop hostOnly ×3, никто не получил, место 3 не занято', `${counter(relay, 'hostOnly') - hostOnly0}/${g3.frames.length - b3}/${g3.msgs.some((m) => m?.t === 'start')}/${relay.stats().seated}`, '3/0/false/3');

  const inputFrame = encodeFrame(ROUTE_ALL, new Uint8Array([1, 8, 0, 0, 0, 0, 0, 0, 0]));
  const hb = host.frames.length;
  g1.send(inputFrame);
  await waitFor(() => host.frames.length === hb + 1);
  isTrue('C5 ввод гостя → хосту: payload байт-в-байт, route-байт = место отправителя (1) — ставит relay по сокету', host.frames.at(-1)[0] === 1 && host.frames.at(-1).subarray(1).every((b, i) => b === inputFrame[i + 1]));
  const noTarget1 = counter(relay, 'noTarget');
  const hb2 = host.frames.length;
  g3.send(inputFrame); // гость без welcome: ввод некому приписать — drop
  await pause();
  equal('C5 …ввод гостя без места (−1) роняется (noTarget), хосту не доходит', `${counter(relay, 'noTarget') - noTarget1}/${host.frames.length - hb2}`, '1/0');
  const guestOnly0 = counter(relay, 'guestOnly');
  host.send(inputFrame);
  g1.sendMsg(ROUTE_ALL, { t: 'pick', v: PROTOCOL_VERSION, from: 'spoofed', classId: 'scout' });
  await waitFor(() => host.msgs.some((m) => m?.t === 'pick'));
  equal('C5 …ввод от хоста → drop guestOnly; pick гостя дошёл с from = сокет (подмена поля не сработала)', `${counter(relay, 'guestOnly') - guestOnly0}/${host.msgs.find((m) => m?.t === 'pick')?.from === g1.id}`, '1/true');

  const big = new Client(relay.url);
  await opened(big);
  big.send(new Uint8Array(FRAME_MAX + 1));
  await closedWith(big, 1009);
  equal('C6 кадр длиннее 4096 → ws закрывает 1009 до разбора', big.closeInfo?.code, 1009);

  // Темп гостя: ведро 5 в залпе, 10/с (ставим g2 маленькое ведро напрямую — у основного
  // relay залп 50, чтобы keep-alive пинги смоука не тратили его) — 7 подряд pick:
  // 5 пройдут, 2 в drop rate.
  relay.core.conn(g2.id).frameBucket = new TokenBucket(5, 10, clock.now());
  const picksBefore = host.msgs.filter((m) => m?.t === 'pick').length;
  const rate0 = counter(relay, 'rate');
  for (let i = 0; i < 7; i++) g2.sendMsg(ROUTE_ALL, { t: 'pick', v: PROTOCOL_VERSION, from: 'x', classId: `c${i}` });
  await pause(40);
  equal('C7 темп гостя: 7 кадров подряд при залпе 5 → 5 доставлено, 2 drop rate', `${host.msgs.filter((m) => m?.t === 'pick').length - picksBefore}/${counter(relay, 'rate') - rate0}`, '5/2');

  // Supersede: новое соединение на место 1 → прежнее закрывается 4006.
  g1b = new Client(relay.url);
  await opened(g1b);
  g1b.sendMsg(ROUTE_ALL, { t: 'rejoin', v: PROTOCOL_VERSION, room, token: TOKEN, applied: 299 });
  await waitFor(() => host.msgs.some((m) => m?.t === 'rejoin' && m.from === g1b.id));
  const rejoinMsg = host.msgs.find((m) => m?.t === 'rejoin');
  equal('C8 rejoin → хосту rejoin{from = новый сокет, token, applied}', `${rejoinMsg.token === TOKEN}/${rejoinMsg.applied}/${rejoinMsg.from === g1b.id}`, 'true/299/true');
  host.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g1b.id, seat: 1, seats: 5, token: TOKEN });
  await waitFor(() => g1b.msgs.some((m) => m?.t === 'welcome'));
  await closedWith(g1, CLOSE.SUPERSEDED);
  equal('C8 supersede: welcome нового сокета на место 1 → прежний сокет места закрыт 4006, мест по-прежнему 3', `${g1.closeInfo?.code}/${relay.stats().seated}`, `${CLOSE.SUPERSEDED}/3`);

  // Kick: месту 2 — кадр kick и закрытие 4005; хосту leave НЕ идёт.
  const leavesBefore = host.msgs.filter((m) => m?.t === 'leave').length;
  host.sendMsg(2, { t: 'kick', v: PROTOCOL_VERSION, seat: 2 });
  await closedWith(g2, CLOSE.KICKED);
  await pause();
  equal('C9 kick{seat:2}: гость получил kick (route 2, seat 2) и закрыт 4005; место свободно; хосту leave не послан', `${g2.msgs.at(-1)?.t}/${g2.msgs.at(-1)?.seat}/${g2.routes.at(-1)}/${g2.closeInfo?.code}/${relay.stats().seated}/${host.msgs.filter((m) => m?.t === 'leave').length - leavesBefore}`, `kick/2/2/${CLOSE.KICKED}/2/0`);
  g3.sendMsg(ROUTE_ALL, { t: 'leave', v: PROTOCOL_VERSION });
  await waitFor(() => g3.closeInfo !== null);
}

// ============================================================================
console.log('\n== D. Жизненный цикл: leave, обрыв, hostless, возврат хоста ==');
{
  const leavesBefore = host.msgs.filter((m) => m?.t === 'leave').length;
  const leaver = new Client(relay.url);
  await opened(leaver);
  leaver.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.some((m) => m?.t === 'join' && m.from === leaver.id));
  const joins1 = host.msgs.filter((m) => m?.t === 'join').length;
  leaver.sendMsg(ROUTE_ALL, { t: 'leave', v: PROTOCOL_VERSION });
  await waitFor(() => host.msgs.filter((m) => m?.t === 'leave').length === leavesBefore + 1 && leaver.closeInfo !== null);
  equal('D1 leave{} → хосту leave{from}, сокет закрыт 1000', `${host.msgs.filter((m) => m?.t === 'leave').at(-1)?.from === leaver.id}/${leaver.closeInfo?.code}`, `true/1000`);
  equal('D1 …join и leave посчитаны relay', `${counter(relay, 'joins') >= 1 && true}/${joins1 >= 1}`, 'true/true');

  const leaves2 = host.msgs.filter((m) => m?.t === 'leave').length;
  g1b.terminate();
  await waitFor(() => host.msgs.filter((m) => m?.t === 'leave').length === leaves2 + 1);
  equal('D2 обрыв сокета гостя → хосту leave{from}', host.msgs.filter((m) => m?.t === 'leave').at(-1)?.from, g1b.id);
  equal('D2 …комната жива, мест 1 (хост)', `${relay.stats().rooms}/${relay.stats().seated}`, '1/1');

  // Хост пропал: посаженный гость остаётся; hostless 15 с → 4004, комната удалена.
  const gx = new Client(relay.url);
  await opened(gx);
  gx.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room });
  await waitFor(() => host.msgs.some((m) => m?.t === 'join' && m.from === gx.id));
  host.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: gx.id, seat: 1, seats: 5, token: TOKEN });
  await waitFor(() => gx.msgs.some((m) => m?.t === 'welcome'));
  host.terminate();
  await waitFor(() => relay.stats().hostless === 1);
  isTrue('D3 хост отвалился: комната hostless, гость пока подключён', gx.closeInfo === null && relay.stats().rooms === 1);
  await advance(relay, LIMITS.hostlessMs - 1, [gx]);
  isTrue('D3 …за 1 мс до hostless-таймаута гость ещё жив', gx.closeInfo === null);
  await advance(relay, 1);
  await closedWith(gx, CLOSE.HOST_LOST);
  equal('D3 hostless 15 с → гость закрыт 4004, комната удалена, соединений 0', `${gx.closeInfo?.code}/${relay.stats().rooms}/${relay.stats().conns}`, `${CLOSE.HOST_LOST}/0/0`);
  isTrue('D3 …лог: host lost и room expired с алиасом r1, без кода', logLines.some((l) => l.m === 'host lost' && l.room === 'r1') && logLines.some((l) => l.m === 'room expired: host lost' && l.room === 'r1'));

  // Возврат хоста в окно: host-claim с токеном → created; гости без места — хосту заново join.
  const h = new Client(relay.url);
  await opened(h);
  h.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 3 });
  await waitFor(() => h.msgs.some((m) => m?.t === 'created'));
  const created = h.msgs.find((m) => m?.t === 'created');
  const ga = new Client(relay.url);
  await opened(ga);
  ga.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: created.room });
  await waitFor(() => h.msgs.some((m) => m?.t === 'join' && m.from === ga.id));
  const h2 = new Client(relay.url);
  await opened(h2);
  h2.sendMsg(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: 777 });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'pong'));
  equal('D4 ping{nonce} → pong{nonce} от relay', h2.msgs.find((m) => m?.t === 'pong')?.nonce, 777);
  h2.sendMsg(ROUTE_ALL, { t: 'host-claim', v: PROTOCOL_VERSION, room: created.room, token: created.token });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'created'));
  await closedWith(h, CLOSE.SUPERSEDED);
  await waitFor(() => h2.msgs.some((m) => m?.t === 'join' && m.from === ga.id));
  equal('D4 host-claim с токеном прежнего хоста: created{тот же код и токен}, прежний хост закрыт 4006, гость без места инжектирован новому хосту как join', `${h2.msgs.find((m) => m?.t === 'created')?.room === created.room}/${h.closeInfo?.code}/${h2.msgs.some((m) => m?.t === 'join' && m.from === ga.id)}`, `true/${CLOSE.SUPERSEDED}/true`);
  equal('D4 …relay: комната одна, хост посажен, hostless 0', `${relay.stats().rooms}/${relay.stats().seated}/${relay.stats().hostless}`, '1/1/0');
  await closeAll([h2, ga]);
}

// ============================================================================
console.log('\n== E. Ядро с фейковыми транспортами: ping 15 с, dead 45 с ==');
{
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const config = loadConfig({}, { port: 0, logger: quiet, now: () => clock.now() });
  const deps = { newConnId: () => 'a'.repeat(16), newRoomCode: () => 'ABCDEF', newToken: () => TOKEN };
  const core = new RelayRooms(config, deps, config.logger, clock.now());
  const mk = () => {
    const transport = { sent: [], closed: null, pings: 0, send(d) { this.sent.push(d); }, close(code, reason) { this.closed = { code, reason }; }, ping() { this.pings++; }, bufferedBytes() { return 0; } };
    return { id: 'b'.repeat(16), ip: '10.0.0.9', key: '10.0.0.9', transport, openedMs: clock.now(), frameBucket: new TokenBucket(5, 10, clock.now()), abuseStreak: 0, role: 'new', room: null, seat: -1, handshaken: false, lastSeenMs: clock.now(), lastPingMs: clock.now(), joinWaitUntilMs: -1, closed: false };
  };
  const c = mk();
  core.open(c);
  const hello = decodeFrameMessage(decodeFrame(c.transport.sent[0]).payload);
  equal('E1 open → hello{to = connId}', `${hello.t}/${hello.v}`, `hello/${PROTOCOL_VERSION}`);
  core.frame(c, encodeMsgFrame(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 2 }), clock.now());
  equal('E1 …create фейковым транспортом: комната создана', core.stats().rooms, 1);
  clock.advance(LIMITS.pingEveryMs);
  core.tick(clock.now());
  equal('E2 тишина 15 с → ws.ping() один раз', c.transport.pings, 1);
  clock.advance(LIMITS.pingEveryMs);
  core.tick(clock.now());
  equal('E2 …ещё 15 с — второй ping (pong не пришёл)', c.transport.pings, 2);
  clock.advance(LIMITS.deadAfterMs - 2 * LIMITS.pingEveryMs);
  core.tick(clock.now());
  equal('E3 тишина 45 с без pong → сокет закрыт 4001, пустая комната удалена', `${c.transport.closed?.code}/${core.stats().rooms}/${core.stats().conns}`, `${CLOSE.HANDSHAKE}/0/0`);
  const c2 = mk();
  core.open(c2);
  core.closeConn(c2, CLOSE.PROTOCOL, 'test', clock.now());
  const sentBefore = c2.transport.sent.length;
  core.frame(c2, encodeMsgFrame(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: 1 }), clock.now());
  core.closed(c2, 1006, clock.now());
  equal('E4 после закрытия сокет не обслуживается; повторный closed идемпотентен (счётчик 4002 один)', `${c2.transport.sent.length - sentBefore}/${core.stats().counters['4002']}`, '0/1');
}

// ============================================================================
console.log('\n== G. Логи: без IP, кодов комнаты и токенов ==');
{
  const text = JSON.stringify(logLines);
  isTrue('G1 в логах нет IP целиком', !text.includes('127.0.0.1') && !text.includes('10.0.0.9'));
  // hex-наборы (connId 16, bucket 8) вычтёрнуты: цифры 2–9 — подмножество алфавита кода.
  isTrue('G1 …нет кодов комнат (6 знаков алфавита вне hex-наборов)', !text.includes(room) && !/[A-HJ-NP-Z2-9]{6}/.test(text.replace(/[0-9a-f]{8,}/g, '')));
  isTrue('G1 …нет токенов', !text.includes(TOKEN) && !text.includes('ffffffffffffffff'));
  const createdLine = logLines.find((l) => l.m === 'room created');
  equal('G2 комната в логе — алиас r1, seats, bucket IP 8 hex', `${createdLine.room}/${createdLine.seats}/${/^[0-9a-f]{8}$/.test(createdLine.ip)}`, 'r1/5/true');
  const joinLimited = logLines.find((l) => l.m === 'join rate limited');
  isTrue('G2 …rate-limit записан с bucket, не с IP', joinLimited !== undefined && /^[0-9a-f]{8}$/.test(joinLimited.ip));
  const statsLines = logLines.filter((l) => l.m === 'relay stats');
  equal('G3 статистика — одной строкой раз в минуту (часы ушли на 71 с в B, 15 с в D)', `${statsLines.length}/${Object.keys(statsLines[0] ?? {}).some((k) => k.startsWith('drop_'))}/${Object.keys(statsLines[0] ?? {}).some((k) => k.startsWith('closed_'))}`, '1/true/true');
  allOf('G3 …уровни: debug — жизненный цикл, info — комнаты, warn — аномалии, error — нет', [
    ['debug conn open', logLines.some((l) => l.lvl === 'debug' && l.m === 'conn open')],
    ['debug conn closed by relay', logLines.some((l) => l.lvl === 'debug' && l.m === 'conn closed by relay')],
    ['info room created', logLines.some((l) => l.lvl === 'info' && l.m === 'room created')],
    ['info room deleted', logLines.some((l) => l.lvl === 'info' && l.m === 'room deleted')],
    ['info kick', logLines.some((l) => l.lvl === 'info' && l.m === 'kick')],
    ['warn host lost', logLines.some((l) => l.lvl === 'warn' && l.m === 'host lost')],
    ['warn upgrade refused: origin', logLines.some((l) => l.lvl === 'warn' && l.m === 'upgrade refused: origin')],
    ['error нет', !logLines.some((l) => l.lvl === 'error')],
  ]);
}

// ============================================================================
console.log('\n== S. Security-аудит 160: темпы ролей, backpressure, валидация хоста, прокси ==');
{
  // S1: сокет без комнаты флудит ping — ведро 30, серия отбраковок → 4002.
  const flood = new Client(relay.url);
  await opened(flood);
  for (let i = 0; i < 100; i++) flood.sendMsg(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: i });
  await closedWith(flood, CLOSE.PROTOCOL);
  const abuse0 = counter(relay, 'ev_closed_frame_abuse');
  equal('S1 new-флуд (100 ping): 30 прошло, серия отбраковок по темпу → сокет закрыт 4002', `${flood.msgs.filter((m) => m?.t === 'pong').length}/${flood.closeInfo?.code}/${flood.closeInfo?.reason}/${abuse0 >= 1}`, `30/${CLOSE.PROTOCOL}/frame-rate/true`);
  isTrue('S1 …по флуду — ни одной построчной warn (только счётчик)', !logLines.some((l) => l.lvl === 'warn' && String(l.conn) === flood.id));

  // S2: хост в пределах залпа не ограничен (реплей — тысячи пакетов одним залпом).
  const h = new Client(relay.url);
  await opened(h);
  h.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 3 });
  await waitFor(() => h.msgs.some((m) => m?.t === 'created'));
  const roomS = h.msgs.find((m) => m?.t === 'created').room;
  const rate0 = counter(relay, 'rate');
  for (let i = 0; i < 500; i++) h.sendMsg(ROUTE_ALL, { t: 'ping', v: PROTOCOL_VERSION, nonce: i });
  await waitFor(() => h.msgs.filter((m) => m?.t === 'pong').length === 500);
  equal('S2 хост: 500 кадров подряд — все прошли, не закрыт', `${h.msgs.filter((m) => m?.t === 'pong').length}/${h.closeInfo === null}/${counter(relay, 'rate') - rate0}`, '500/true/0');

  // S3/S4: гость в комнате; reject хоста с причиной relay и welcome вне правил — drop.
  const g = new Client(relay.url);
  await opened(g);
  g.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomS });
  await waitFor(() => h.msgs.some((m) => m?.t === 'join' && m.from === g.id));
  const badText0 = counter(relay, 'badText');
  const noTarget0 = counter(relay, 'noTarget');
  h.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g.id, seat: 3, seats: 5, token: TOKEN }); // место вне Отряда комнаты (3): seats в welcome — слово хоста
  h.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: h.id, seat: 1, seats: 3, token: TOKEN }); // самому хосту
  await pause();
  equal('S3 welcome с местом ≥ seats и welcome самому хосту — drop noTarget ×2, гость не посажен', `${counter(relay, 'noTarget') - noTarget0}/${relay.stats().seated}/${g.msgs.some((m) => m?.t === 'welcome')}`, '2/1/false');
  h.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g.id, seat: 1, seats: 3, token: TOKEN });
  await waitFor(() => g.msgs.some((m) => m?.t === 'welcome'));
  h.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: g.id, reason: 'noRoom' });
  h.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: g.id, reason: 'rate' });
  h.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: g.id, reason: 'noHost' });
  await pause();
  equal('S4 reject от хоста с причинами relay (noRoom/rate/noHost) — drop badText ×3, гостю не дошло', `${counter(relay, 'badText') - badText0}/${g.msgs.filter((m) => m?.t === 'reject').length}`, '3/0');
  h.sendMsg(ROUTE_CONN, { t: 'reject', v: PROTOCOL_VERSION, to: g.id, reason: 'protocol' });
  await waitFor(() => g.msgs.some((m) => m?.t === 'reject'));
  equal('S4 …reject хоста со своей причиной (protocol) доставлен', g.msgs.find((m) => m?.t === 'reject')?.reason, 'protocol');
  h.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: g.id, seat: 1, seats: 3, token: TOKEN }); // повторный welcome — норма
  await pause(50);
  isTrue('S4 …kick{seat:1} послеwelcome хосту себе не закрыл хоста (владелец места 1 — гость)', h.closeInfo === null);

  // S5: backpressure — гость не читает TCP; хост льёт 4 КБ кадры → сокет гостя 4001 slow, память релея не растёт.
  const slow0 = counter(relay, 'ev_closed_slow');
  const leaves0 = h.msgs.filter((m) => m?.t === 'leave').length;
  g.ws._socket.pause();
  const bigFrame = encodeFrame(ROUTE_ALL, new Uint8Array(FRAME_MAX - 1).fill(2));
  // Буферы ядра на loopback вмещают мегабайты — льём 12 МБ, чтобы bufferedAmount релея
  // превысил 1 МиБ (проба P7 аудита: 82 МБ → +106 МБ RSS до фикса).
  for (let i = 0; i < 3000; i++) {
    h.send(bigFrame);
    if (h.ws.bufferedAmount > 4 << 20) while (h.ws.bufferedAmount > 4 << 20) await pause(2);
  }
  await waitFor(() => counter(relay, 'ev_closed_slow') > slow0 && h.msgs.filter((m) => m?.t === 'leave').length > leaves0);
  equal('S5 медленный читатель: >1 МиБ неотправленного → сокет гостя закрыт 4001 slow, хосту leave', `${counter(relay, 'ev_closed_slow') - slow0}/${h.closeInfo === null}/${relay.stats().conns}`, '1/true/1');
  g.ws._socket.resume();
  await waitFor(() => g.closeInfo !== null, 8000);
  equal('S5 …гость (после чтения буфера) видит закрытие 4001 slow', `${g.closeInfo?.code}/${g.closeInfo?.reason}`, `${CLOSE.HANDSHAKE}/slow`);
  await closeAll([h]);

  // S6: доверенный прокси — X-Forwarded-For → лимиты на клиента; без доверия заголовок игнорируется.
  const proxied = await startRelay({ port: 0, trustedProxy: '127.0.0.1', limits: { ...LIMITS, maxConnsPerIp: 2, maxRoomsPerIp: 10 } });
  const mk = (xff) => {
    const c = new Client(proxied.url, ORIGIN, xff === null ? {} : { 'X-Forwarded-For': xff });
    return c;
  };
  const a1 = mk('203.0.113.1');
  const a2 = mk('203.0.113.1');
  const a3 = mk('203.0.113.1');
  const b1 = mk('203.0.113.2');
  const b2 = mk('203.0.113.2');
  const b3 = mk('203.0.113.2');
  await waitFor(() => [a1, a2, a3, b1, b2, b3].every((c) => c.id !== null || c.closeInfo !== null));
  equal('S6 RELAY_TRUSTED_PROXY=127.0.0.1: лимит 2 считается по X-Forwarded-For (у каждого клиента свой)', `${a1.id !== null}/${a2.id !== null}/${a3.closeInfo?.code}/${b1.id !== null}/${b2.id !== null}/${b3.closeInfo?.code}`, `true/true/${CLOSE.LIMIT}/true/true/${CLOSE.LIMIT}`);
  const refuses = counter(proxied, 'ev_refused_conn_limit');
  const refuseWarns = logLines.filter((l) => l.lvl === 'warn' && l.m === 'conn refused: limit').length;
  equal('S6 …каждый отказ посчитан (ev_refused_conn_limit), warn — один на ключ за минуту (MEDIUM-4)', `${refuses}/${refuseWarns}`, '2/2');
  await closeAll([a1, a2, b1, b2]);
  await proxied.close();
  const untrusted = await startRelay({ port: 0, trustedProxy: '10.9.9.9', limits: { ...LIMITS, maxConnsPerIp: 2, maxRoomsPerIp: 10 } });
  const c1 = new Client(untrusted.url, ORIGIN, { 'X-Forwarded-For': '203.0.113.9' });
  const c2 = new Client(untrusted.url, ORIGIN, { 'X-Forwarded-For': '203.0.113.10' });
  const c3 = new Client(untrusted.url, ORIGIN, { 'X-Forwarded-For': '203.0.113.11' });
  await waitFor(() => [c1, c2, c3].every((c) => c.id !== null || c.closeInfo !== null));
  equal('S6 …remoteAddress ≠ доверенному: X-Forwarded-For игнорируется, лимит общий (третий сокет → 4003)', `${c1.id !== null}/${c2.id !== null}/${c3.closeInfo?.code}`, `true/true/${CLOSE.LIMIT}`);
  await closeAll([c1, c2]);
  await untrusted.close();
  allOf('S7 ключ клиента (ip.ts): IPv6 свёрнут до /64, mapped → IPv4, IPv4 как есть', [
    ['2001:db8::1 и 2001:db8::ffff — один ключ', relayMod.clientKey('2001:db8::1') === relayMod.clientKey('2001:db8::ffff')],
    ['ключ /64 — первые 4 группы', relayMod.clientKey('2001:db8:1:2::1') === '2001:db8:1:2/64'],
    ['другой /64 — другой ключ', relayMod.clientKey('2001:db8:1:2::1') !== relayMod.clientKey('2001:db8:1:3::1')],
    ['::ffff:10.1.2.3 → 10.1.2.3', relayMod.clientKey('::ffff:10.1.2.3') === '10.1.2.3'],
    ['IPv4 как есть', relayMod.clientKey('192.168.1.5') === '192.168.1.5'],
    ['[::1%lo0] → 0:0:0:0/64 (скобки и зона сняты)', relayMod.clientKey('[::1%lo0]') === '0:0:0:0/64'],
    ['не адрес — сырая строка', relayMod.clientKey('garbage') === 'garbage'],
    ['isIpAddress', relayMod.isIpAddress('203.0.113.5') && relayMod.isIpAddress('2001:db8::1') && !relayMod.isIpAddress('evil.local')],
  ]);
  // S8 (ревью 160, HIGH): мёртвый сокет места не держит полную комнату — rejoin принят.
  const full = await startRelay({ port: 0, limits: { ...LIMITS, maxRoomsPerIp: 10, joinPerMinute: 1000 } });
  const h2 = new Client(full.url);
  await opened(h2);
  h2.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 2 });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'created'));
  const roomF = h2.msgs.find((m) => m?.t === 'created').room;
  const ga = new Client(full.url);
  await opened(ga);
  ga.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomF });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'join' && m.from === ga.id));
  h2.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: ga.id, seat: 1, seats: 2, token: TOKEN });
  await waitFor(() => ga.msgs.some((m) => m?.t === 'welcome'));
  const gb = new Client(full.url);
  await opened(gb);
  gb.sendMsg(ROUTE_ALL, { t: 'rejoin', v: PROTOCOL_VERSION, room: roomF, token: TOKEN, applied: 5 });
  await waitFor(() => gb.msgs.some((m) => m?.t === 'reject'));
  equal('S8 живое место в полной комнате: rejoin другого сокета → reject full (как прежде)', gb.msgs.find((m) => m?.t === 'reject')?.reason, 'full');
  // Сеть гостя умерла молча: сокет молчит дольше staleSeatMs (8 с). Двухфазно: первый вход
  // шлёт призраку probe-ping и НЕ блокируется вместимостью; без pong за staleProbeMs
  // следующий вход выселяет (4001 stale).
  ga.ws._socket.pause(); // «мёртвый» сокет: TCP не читает — на probe-ping pong не придёт (как при обрыве сети)
  clock.advance(relayMod.DEFAULT_LIMITS.staleSeatMs + 1);
  const evicted0 = counter(full, 'ev_evicted_stale');
  const probe0 = counter(full, 'ev_stale_probe');
  const leavesF = h2.msgs.filter((m) => m?.t === 'leave').length;
  const rejectsF = gb.msgs.filter((m) => m?.t === 'reject').length;
  gb.sendMsg(ROUTE_ALL, { t: 'rejoin', v: PROTOCOL_VERSION, room: roomF, token: TOKEN, applied: 5 });
  await waitFor(() => h2.msgs.some((m) => m?.t === 'rejoin' && m.from === gb.id));
  await pause(40);
  equal('S8 мёртвый сокет, фаза 1: rejoin прошёл (вместимость не блокирует при кандидате), призрак получил probe-ping и пока держится', `${h2.msgs.some((m) => m?.t === 'rejoin' && m.from === gb.id)}/${gb.msgs.filter((m) => m?.t === 'reject').length - rejectsF}/${counter(full, 'ev_stale_probe') - probe0}/${ga.closeInfo === null}`, 'true/0/1/true');
  clock.advance(relayMod.DEFAULT_LIMITS.staleProbeMs + 1);
  const gc2 = new Client(full.url);
  await opened(gc2);
  gc2.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomF });
  await waitFor(() => h2.msgs.filter((m) => m?.t === 'leave').length === leavesF + 1 && counter(full, 'ev_evicted_stale') > evicted0);
  await waitFor(() => gc2.msgs.some((m) => m?.t === 'reject'));
  equal('S8 …фаза 2 (через 2 с без pong): следующий вход выселяет призрак (relay закрыл сокет), хосту leave{from: призрак}, счётчик ev_evicted_stale; вход сам получает full — комната занята хостом и вернувшимся rejoin', `${full.stats().seated}/${full.stats().conns}/${h2.msgs.filter((m) => m?.t === 'leave').length - leavesF}/${counter(full, 'ev_evicted_stale') - evicted0}/${gc2.msgs.find((m) => m?.t === 'reject')?.reason}`, '1/3/1/1/full');
  ga.ws._socket.resume();
  await waitFor(() => ga.closeInfo !== null, 8000);
  equal('S8 …«мёртвый» клиент (после чтения буфера) видит 4001 stale', `${ga.closeInfo?.code}/${ga.closeInfo?.reason}`, `${CLOSE.HANDSHAKE}/stale`);
  isTrue('S8 …место 1 свободно до welcome хоста (seated = 1: хост), призрак больше не в комнате', !full.core.conn(ga.id) && full.stats().seated === 1);

  // S8b (ре-ревью 160): живой гость молчит (скрытая вкладка: клиентских кадров нет), но на
  // transport-ping отвечает pong — не выселяется, место при нём.
  const live = await startRelay({ port: 0, limits: { ...LIMITS, maxRoomsPerIp: 10, joinPerMinute: 1000 } });
  const h3 = new Client(live.url);
  await opened(h3);
  h3.sendMsg(ROUTE_ALL, { t: 'create', v: PROTOCOL_VERSION, seats: 2 });
  await waitFor(() => h3.msgs.some((m) => m?.t === 'created'));
  const roomL = h3.msgs.find((m) => m?.t === 'created').room;
  const quiet = new Client(live.url);
  await opened(quiet);
  quiet.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomL });
  await waitFor(() => h3.msgs.some((m) => m?.t === 'join' && m.from === quiet.id));
  h3.sendMsg(ROUTE_CONN, { t: 'welcome', v: PROTOCOL_VERSION, to: quiet.id, seat: 1, seats: 2, token: TOKEN });
  await waitFor(() => quiet.msgs.some((m) => m?.t === 'welcome'));
  clock.advance(relayMod.DEFAULT_LIMITS.staleSeatMs + 1000); // живой, но молчит 9 с
  const newcomer = new Client(live.url);
  await opened(newcomer);
  const leavesL = h3.msgs.filter((m) => m?.t === 'leave').length;
  newcomer.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomL });
  await waitFor(() => h3.msgs.some((m) => m?.t === 'join' && m.from === newcomer.id));
  await pause(60); // ws-клиент отвечает на WS-ping так же, как браузер в скрытой вкладке
  equal('S8b живой молчащий гость: probe-ping → pong → НЕ выселен (сокет жив, leave хосту нет), вход прошёл к хосту', `${quiet.closeInfo === null}/${h3.msgs.filter((m) => m?.t === 'leave').length - leavesL}/${live.stats().seated}/${counter(live, 'ev_evicted_stale')}`, 'true/0/2/0');
  clock.advance(relayMod.DEFAULT_LIMITS.staleProbeMs + 1000);
  const again = new Client(live.url);
  await opened(again);
  again.sendMsg(ROUTE_ALL, { t: 'join', v: PROTOCOL_VERSION, room: roomL });
  await waitFor(() => again.msgs.some((m) => m?.t === 'reject'));
  equal('S8b …следующий вход через 3 с: гость больше не кандидат (pong обновил «виден») → полная комната даёт full', `${again.msgs.find((m) => m?.t === 'reject')?.reason}/${quiet.closeInfo === null}`, 'full/true');
  isTrue('S8b …посаженному сокету в тишине relay шлёт WS-ping каждые 5 с (seatedPingEveryMs), а не 15', relayMod.DEFAULT_LIMITS.seatedPingEveryMs === 5000);
  await closeAll([h3, quiet, newcomer, again]);
  await live.close();
  // S9 (ревью 160, MEDIUM): kick{seat:0} — место хоста, drop noTarget; хост и комната живы.
  const noTarget9 = counter(full, 'noTarget');
  h2.sendMsg(ROUTE_ALL, { t: 'kick', v: PROTOCOL_VERSION, seat: 0 });
  await pause(40);
  equal('S9 kick{seat:0} → drop noTarget: сокет хоста жив, комната жива, hostless 0', `${counter(full, 'noTarget') - noTarget9}/${h2.closeInfo === null}/${full.stats().rooms}/${full.stats().hostless}`, '1/true/1/0');
  await closeAll([h2, gb, gc2]);
  await full.close();
}

await relay.close();
process.exitCode = summary() ? 1 : 0;
