/**
 * Смоук WsLink (SUMWOLF-160, ADR-0007 п. 7): ссылка на relay на настоящих
 * сокетах (подмена браузерного WebSocket — ws-client-shim.mjs), время —
 * ManualClock, никаких таймеров в ссылке: всё через poll(). Запуск:
 * npm run test:ws-link
 *
 * Разделы:
 *  - L — connect/onOpen, кадры → onFrame (hello от relay), лимит кадра 4096,
 *    ping/pong → rttMs по ступени 5 с тишины.
 *  - B — переподключение: обрыв не по нашей воле (relay 4004, сервер упал —
 *    отказ соединения) → 'reconnecting' по ступеням 0.5/1/2 с (poll по Clock),
 *    возврат сервера → 'open', ступень сброшена; close() по нашей воле и
 *    закрытие комнатой внутри onClose (kick 4005) — без переподключения.
 *  - D — мёртвый сокет: тишина 10 с без pong (немой сервер) → 'reconnecting'.
 *  - C — попытка без ответа (ревью 160): connecting дольше 10 с (TCP принят,
 *    рукопожатия нет) → close + лестница переподключения.
 */
import nodeNet from 'node:net';
import { WebSocketServer } from 'ws';
import { ManualClock, bundle, equal, isTrue, summary } from './lib.mjs';
import { bundleRelay } from './relay-lib.mjs';
import { SMOKE_ORIGIN, installWebSocketShim } from './ws-client-shim.mjs';

installWebSocketShim();
const net = (await bundle()).net;
const relayMod = await bundleRelay();
const { WsLink, BACKOFF_MS, PING_EVERY_MS, DEAD_AFTER_MS, ROUTE_ALL, FRAME_MAX, CLOSE, decodeFrameMessage } = net;

const clock = new ManualClock();
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const startRelay = async (port = 0) => {
  const config = relayMod.loadConfig({}, { port, host: '127.0.0.1', origins: [SMOKE_ORIGIN], logger: quiet, now: () => clock.now(), limits: { ...relayMod.DEFAULT_LIMITS, statsEveryMs: 10 ** 9 } });
  const relay = relayMod.createRelayServer(config);
  await relay.listening;
  return relay;
};
/** Ждать условие (обороты цикла событий); false — не дождались. */
async function waitFor(pred, maxMs = 4000) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 1));
  }
  return pred();
}
/** Собрать ссылку с журналом событий. */
const mkLink = (url) => {
  const log = { opens: 0, closes: [], frames: [] };
  const link = new WsLink({ url, clock }, { onOpen: () => log.opens++, onClose: (code, reason) => log.closes.push({ code, reason }), onFrame: (route, payload) => log.frames.push({ route, msg: decodeFrameMessage(payload) }) });
  return { link, log };
};

// ============================================================================
console.log('\n== L. Соединение, кадры, лимит, ping/pong ==');
const relay = await startRelay();
{
  const { link, log } = mkLink(relay.url);
  equal('L0 до connect: idle, send не уходит', `${link.currentState}/${link.send(ROUTE_ALL, new Uint8Array(1))}`, 'idle/false');
  link.connect();
  await waitFor(() => link.currentState === 'open');
  await waitFor(() => log.frames.length >= 1);
  equal('L1 connect → onOpen; relay прислал hello{to} кадром route 0', `${log.opens}/${log.frames[0]?.route}/${log.frames[0]?.msg?.t}/${/^[0-9a-f]{16}$/.test(log.frames[0]?.msg?.to ?? '')}`, `1/${ROUTE_ALL}/hello/true`);
  equal('L1 …текстовые кадры и мусор не доходят: только строгие кадры', `${link.send(6, new Uint8Array(1))}/${link.send(ROUTE_ALL, new Uint8Array(FRAME_MAX - 1))}/${link.send(ROUTE_ALL, new Uint8Array(FRAME_MAX - 1 + 1))}`, 'false/true/false');

  // ping/pong: тишина 5 с → ping; pong приходит → rttMs измерен (фейковые часы: 0 мс).
  clock.advance(PING_EVERY_MS - 1);
  link.poll();
  await new Promise((r) => setTimeout(r, 10));
  equal('L2 тишина < 5 с → ping не шлётся, rttMs не измерен', `${log.frames.filter((f) => f.msg?.t === 'pong').length}/${link.rttMs}`, '0/-1');
  clock.advance(1);
  link.poll();
  await waitFor(() => log.frames.some((f) => f.msg?.t === 'pong'));
  equal('L2 тишина 5 с → ping{nonce}, relay ответил pong → rttMs измерен', `${log.frames.find((f) => f.msg?.t === 'pong')?.msg?.nonce}/${link.rttMs >= 0}`, '1/true');
  clock.advance(PING_EVERY_MS - 1);
  link.poll();
  await new Promise((r) => setTimeout(r, 10));
  equal('L2 …после pong окно отсчитывается заново: до 5 с — без ping', log.frames.filter((f) => f.msg?.t === 'pong').length, 1);
  link.close();
  await waitFor(() => log.closes.length === 1);
  equal('L3 close() по нашей воле: onClose(1000, leave), состояние closed', `${log.closes[0]?.code}/${log.closes[0]?.reason}/${link.currentState}`, '1000/leave/closed');
  clock.advance(BACKOFF_MS.at(-1));
  link.poll();
  await new Promise((r) => setTimeout(r, 20));
  equal('L3 …после close() poll не переподключает', `${log.opens}/${link.attempts}`, '1/1');
  link.connect();
  await waitFor(() => link.currentState === 'open');
  equal('L3 …connect() из closed запускает ссылку заново', `${log.opens}/${link.currentState}`, '2/open');
  link.close();
}

// ============================================================================
console.log('\n== B. Переподключение по Clock: ступени 0.5/1/2 с, сброс после open ==');
{
  const { link, log } = mkLink(relay.url);
  link.connect();
  await waitFor(() => link.currentState === 'open');
  await waitFor(() => log.frames.some((f) => f.msg?.t === 'hello'));
  const connId = log.frames.find((f) => f.msg?.t === 'hello')?.msg?.to;
  relay.core.closeConn(relay.core.conn(connId), CLOSE.HOST_LOST, 'hostLost', clock.now());
  await waitFor(() => link.currentState === 'reconnecting');
  equal('B1 обрыв relay 4004 → onClose(4004, hostLost), состояние reconnecting', `${log.closes.at(-1)?.code}/${log.closes.at(-1)?.reason}/${link.currentState}`, `${CLOSE.HOST_LOST}/hostLost/reconnecting`);
  clock.advance(BACKOFF_MS[0] - 1);
  link.poll();
  await new Promise((r) => setTimeout(r, 5));
  equal('B1 …за 1 мс до ступени 0.5 с попытки нет', `${link.currentState}/${link.attempts}`, 'reconnecting/1');
  clock.advance(1);
  link.poll();
  await waitFor(() => link.currentState === 'open');
  equal('B1 …в 0.5 с — попытка, сокет открыт, ступень сброшена', `${link.currentState}/${link.attempts}`, 'open/2');

  // Сервер упал: отказ соединения → следующая ступень 1 с, затем 2 с; сервер вернулся — open.
  const port = relay.port;
  await relay.close();
  await waitFor(() => link.currentState === 'reconnecting');
  const base = clock.now();
  clock.advance(BACKOFF_MS[0]);
  link.poll();
  await waitFor(() => link.attempts === 3 && link.currentState === 'reconnecting');
  equal('B2 сервер упал: обрыв → reconnecting; в 0.5 с попытка, отказ → снова reconnecting', `${link.currentState}/${link.attempts}/${clock.now() - base}`, 'reconnecting/3/500');
  clock.advance(BACKOFF_MS[1] - 1);
  link.poll();
  await new Promise((r) => setTimeout(r, 5));
  equal('B2 …ступень 1 с: за 1 мс до — попытки нет', link.attempts, 3);
  clock.advance(1);
  link.poll();
  await waitFor(() => link.attempts === 4 && link.currentState === 'reconnecting');
  equal('B2 …в 1 с — попытка, отказ, ступень 2 с', `${clock.now() - base}/${link.currentState}`, '1500/reconnecting');
  const relay2 = await startRelay(port);
  clock.advance(BACKOFF_MS[2] - 1);
  link.poll();
  await new Promise((r) => setTimeout(r, 5));
  equal('B2 …сервер вернулся, но до 2 с — попытки нет', link.attempts, 4);
  clock.advance(1);
  link.poll();
  await waitFor(() => link.currentState === 'open');
  equal('B2 …в 2 с — попытка, открыт, ступень сброшена', `${link.currentState}/${link.attempts}/${clock.now() - base}`, 'open/5/3500');
  link.close();

  // Комната закрывает ссылку внутри onClose(kick) — переподключения не будет.
  let closedInside = false;
  let innerId = null;
  const inner = new WsLink({ url: relay2.url, clock }, {
    onOpen() {},
    onClose(code) {
      if (code === CLOSE.KICKED) {
        closedInside = true;
        inner.close();
      }
    },
    onFrame(_route, payload) {
      const msg = decodeFrameMessage(payload);
      if (msg?.t === 'hello') innerId = msg.to;
    },
  });
  inner.connect();
  await waitFor(() => inner.currentState === 'open' && innerId !== null);
  relay2.core.closeConn(relay2.core.conn(innerId), CLOSE.KICKED, 'kicked', clock.now());
  await waitFor(() => inner.currentState === 'closed');
  clock.advance(BACKOFF_MS.at(-1));
  inner.poll();
  await new Promise((r) => setTimeout(r, 5));
  equal('B3 kick 4005: комната закрыла ссылку внутри onClose → closed, попыток больше нет', `${closedInside}/${inner.currentState}/${inner.attempts}`, 'true/closed/1');
  await relay2.close();
}

// ============================================================================
console.log('\n== D. Мёртвый сокет: 10 с без pong → reconnecting ==');
{
  const silent = new WebSocketServer({ port: 0 });
  await new Promise((r) => silent.on('listening', r));
  const port = silent.address().port;
  const { link, log } = mkLink(`ws://127.0.0.1:${port}`);
  link.connect();
  await waitFor(() => link.currentState === 'open');
  clock.advance(PING_EVERY_MS);
  link.poll(); // ping уйдёт, сервер немой
  clock.advance(DEAD_AFTER_MS - PING_EVERY_MS - 1);
  link.poll();
  equal('D1 тишина < 10 с — сокет ещё считается живым', link.currentState, 'open');
  clock.advance(1);
  link.poll();
  await waitFor(() => link.currentState === 'reconnecting');
  equal('D1 тишина 10 с без pong → onClose(4000, dead), reconnecting', `${log.closes.at(-1)?.code}/${log.closes.at(-1)?.reason}/${link.currentState}`, '4000/dead/reconnecting');
  link.close();
  await new Promise((r) => silent.close(() => r()));
}

// ============================================================================
console.log('\n== C. Попытка без ответа (ревью 160): connecting дольше 10 с → лестница ==');
{
  // TCP-сервер принимает соединение и молчит: рукопожатия WebSocket нет, onopen не приходит.
  const mute = nodeNet.createServer((socket) => {
    socket.on('data', () => undefined);
    socket.on('error', () => undefined);
  });
  await new Promise((r) => mute.listen(0, '127.0.0.1', r));
  const { link, log } = mkLink(`ws://127.0.0.1:${mute.address().port}`);
  link.connect();
  clock.advance(DEAD_AFTER_MS - 1);
  link.poll();
  equal('C1 connecting < 10 с — попытка ещё ждёт open', `${link.currentState}/${link.attempts}`, 'connecting/1');
  clock.advance(1);
  link.poll();
  await waitFor(() => link.currentState === 'reconnecting');
  equal('C1 connecting ≥ 10 с (сервер молчит) → onClose(4000, connect-timeout), reconnecting', `${log.closes.at(-1)?.code}/${log.closes.at(-1)?.reason}/${link.currentState}`, '4000/connect-timeout/reconnecting');
  clock.advance(BACKOFF_MS[0]);
  link.poll();
  await waitFor(() => link.attempts === 2 && link.currentState === 'connecting');
  equal('C2 через ступень 0.5 с — новая попытка (лестница та же, что у обрыва)', `${link.attempts}/${link.currentState}`, '2/connecting');
  link.close();
  await new Promise((r) => mute.close(() => r()));
}

process.exitCode = summary() ? 1 : 0;
