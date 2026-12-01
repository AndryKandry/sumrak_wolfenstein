/**
 * Подмена браузерного WebSocket для смоуков src/net/ws-link.ts (SUMWOLF-160):
 * в node нет браузерного сокета с заголовком Origin, а relay без Origin
 * закрывается 403 (config.ts). WsLink делает `new WebSocket(url)` и пользуется
 * только браузерным API (onopen/onmessage/onclose, binaryType 'arraybuffer',
 * readyState, WebSocket.OPEN, close(code, reason)) — всё это есть у ws-клиента
 * (node_modules/ws), которому Origin передаётся опцией. Подмена ставится в
 * globalThis.WebSocket ДО вызова WsLink (бандл читает глобал в момент вызова).
 *
 * Смоуки, которым нужен «настоящий» клиент с ручным разбором, используют
 * WsClient отсюда же (relay-smoke.mjs).
 */
import { WebSocket as WsClient } from 'ws';

export { WsClient };

/** Origin игрока для смоуков — тот же, что в origins конфига relay. */
export const SMOKE_ORIGIN = 'http://game.test';

export function installWebSocketShim(origin = SMOKE_ORIGIN) {
  class BrowserWebSocket extends WsClient {
    constructor(url, protocols) {
      super(url, { origin, ...(Array.isArray(protocols) ? { protocols } : typeof protocols === 'object' && protocols !== null ? protocols : {}) });
    }
  }
  Object.defineProperty(BrowserWebSocket, 'name', { value: 'WebSocket' });
  globalThis.WebSocket = BrowserWebSocket;
  return BrowserWebSocket;
}
