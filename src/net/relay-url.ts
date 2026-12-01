/**
 * Адрес релея по умолчанию для поля «Адрес релея» сетевого лобби (SUMWOLF-160,
 * волна 5; ADR-0007 п. 7 «relay — труба»). Чистая функция: страницу (`pageUrl`)
 * и значение сборки (`baked` — VITE_RELAY_URL) подаёт точка сборки — слой net
 * среду не читает (гвард eslint: DOM/window здесь запрещены).
 *
 * Правило — по схеме страницы, два режима эксплуатации владельца:
 *  - https → `wss://<host>/relay` — VPS за обратным прокси с TLS (Caddy,
 *    деплой — волна 7): тот же хост и порт, что у страницы, путь /relay;
 *  - http → `ws://<hostname>:8099/relay` — ЛВС: релей запускают прямо
 *    (`relay.mjs`, RELAY_ALLOW_PRIVATE_LAN=1), страница — с сервера разработки
 *    или статикой; порт страницы (5173 у vite) не годится, поэтому hostname
 *    без порта + порт релея ЛВС.
 * Значение сборки, если это ws/wss URL, главнее страницы: одна и та же сборка
 * открывается с разных адресов, а релей у неё один. Ни страницы, ни значения
 * (файл с диска, среда без location) — запасной адрес локального релея: поле
 * редактируемое, игрок поправит.
 *
 * Порт 8099 и путь /relay — договорённость дизайн-гейта 160 для ЛВС; это же —
 * умолчания relay (server/relay/config.ts, PORT/RELAY_PATH; выровнены волной 7,
 * SUMWOLF-255), поэтому ENV для порта и пути не нужен — только ORIGINS/HOST и
 * флаг ЛВС (server/deploy/relay.env.example).
 */
export const RELAY_PORT_LAN = 8099;
export const RELAY_PATH = '/relay';
/** Запасной адрес: страница без адреса (файл, не-браузер) — локальный релей ЛВС. */
export const RELAY_FALLBACK_URL = `ws://127.0.0.1:${RELAY_PORT_LAN}${RELAY_PATH}`;

/** ws:// или wss:// с хостом; путь и порт необязательны. Без пробелов. */
const RELAY_URL_PATTERN = /^wss?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/;

/** Адрес релея: ws:// или wss:// с хостом — иначе WebSocket не откроется. */
export function isRelayUrl(value: unknown): value is string {
  return typeof value === 'string' && RELAY_URL_PATTERN.test(value);
}

export function defaultRelayUrl(pageUrl: string | null | undefined, baked?: string | undefined): string {
  if (isRelayUrl(baked)) return baked;
  let page: URL | null = null;
  try {
    page = typeof pageUrl === 'string' && pageUrl.length > 0 ? new URL(pageUrl) : null;
  } catch {
    page = null; // неотпарсиваемая страница — как отсутствие адреса
  }
  if (page === null || page.host === '') return RELAY_FALLBACK_URL;
  if (page.protocol === 'https:') return `wss://${page.host}${RELAY_PATH}`;
  if (page.protocol === 'http:') return `ws://${page.hostname}:${RELAY_PORT_LAN}${RELAY_PATH}`;
  return RELAY_FALLBACK_URL; // file:, chrome-extension: и прочие — к локальному релею
}
