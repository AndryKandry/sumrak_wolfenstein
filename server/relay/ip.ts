/**
 * Адреса клиентов для лимитов и логов (SUMWOLF-160, security-аудит: HIGH-2
 * trusted proxy, MEDIUM-5 IPv6-ключи). Чистые функции, без среды — среду
 * (socket, заголовки) читает index.ts и передаёт сюда.
 *
 * КЛЮЧ КЛИЕНТА (clientKey) — то, чем keyed-лимиты (соединения и комнаты «на
 * IP», ведро join) адресуют клиента:
 *  - IPv4 — как есть;
 *  - IPv6 → префикс /64: провайдер выдаёт абоненту /64, и ротация адреса
 *    внутри него (временные адреса, приватность) обходила бы все per-IP
 *    лимиты (проба аудита MEDIUM-5). Любые два адреса одного /64 — один ключ;
 *  - IPv4-mapped IPv6 (::ffff:a.b.c.d) → IPv4: один и тот же клиент с двойным
 *    стеком не получает два ключа;
 *  - непонятное (нет remoteAddress, не похоже на адрес) — сырая строка: все
 *    такие сокеты делят один ключ — консервативно, обойти лимит нельзя.
 *
 * ДОВЕРЕННЫЙ ПРОКСИ (clientIp): за Caddy remoteAddress у всех — 127.0.0.1, и
 * лимиты «на IP» становились глобальными (проба P2: 10 сокетов одного → 300
 * следующих 4003). RELAY_TRUSTED_PROXY=<адрес прокси>: X-Forwarded-For
 * читается ТОЛЬКО если remoteAddress — прокси; берётся ПОСЛЕДНЯЯ запись
 * (её дописывает ближайший доверенный прокси; всё левее мог нарисовать сам
 * клиент — Caddy по умолчанию входящий XFF от недоверенного не сохраняет, но
 * мы на это не полагаемся). Заголовок без доверенного remoteAddress не читается
 * вовсе — его подделывает клиент. Адрес из XFF обязан быть адресом (isIpAddress),
 * иначе — raw remoteAddress.
 */
import type { IncomingMessage } from 'node:http';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAPPED = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;

/** IPv4: четыре октета 0..255, иначе null. */
function parseIpv4(text: string): number[] | null {
  const match = IPV4.exec(text);
  if (match === null) return null;
  const octets = match.slice(1, 5).map((part) => Number(part));
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null;
}

/** Без скобок и зоны (IPv6 %eth0). */
function strip(text: string): string {
  let s = text.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  return zone === -1 ? s : s.slice(0, zone);
}

/** Восемь групп IPv6 (числа) или null: «::» раскрывается, группы — 1..4 hex-знака. */
function parseIpv6(text: string): number[] | null {
  const s = strip(text).toLowerCase();
  if (s.length === 0 || !s.includes(':')) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const first = halves[0] ?? '';
  const second = halves[1] ?? '';
  const head = first === '' ? [] : first.split(':');
  const tail = halves.length === 2 ? (second === '' ? [] : second.split(':')) : [];
  const groups = [...head, ...tail];
  if (groups.length > 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const missing = 8 - groups.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;
  const out = [...head.map((g) => parseInt(g, 16)), ...new Array<number>(missing).fill(0), ...tail.map((g) => parseInt(g, 16))];
  return out.length === 8 ? out : null;
}

/** Строка — адрес (IPv4 или IPv6, можно со скобками/зоной). */
export function isIpAddress(text: string): boolean {
  if (typeof text !== 'string') return false;
  return parseIpv4(strip(text)) !== null || parseIpv6(text) !== null;
}

/**
 * Ключ клиента для keyed-лимитов: IPv4 как есть, IPv6 → «первые 4 группы/64»,
 * mapped → IPv4, иное — сырая строка.
 */
export function clientKey(ip: string): string {
  const s = strip(ip);
  if (parseIpv4(s) !== null) return s;
  const mapped = MAPPED.exec(s);
  if (mapped !== null && parseIpv4(mapped[1] ?? '') !== null) return mapped[1] ?? s;
  const v6 = parseIpv6(s);
  if (v6 === null) return ip;
  return `${v6.slice(0, 4).map((g) => g.toString(16)).join(':')}/64`;
}

/** clientAddress из запроса: remoteAddress, или X-Forwarded-For за доверенным прокси (последняя запись, только адрес). */
export function clientIp(req: Pick<IncomingMessage, 'socket' | 'headers'>, trustedProxy: string): string {
  const remote = req.socket.remoteAddress ?? '';
  if (trustedProxy.length === 0 || clientKey(remote) !== clientKey(trustedProxy)) return remote;
  const header = req.headers['x-forwarded-for'];
  const raw = (Array.isArray(header) ? header.join(', ') : header ?? '').split(',').map((item) => item.trim()).filter((item) => item.length > 0);
  const last = raw[raw.length - 1];
  return last !== undefined && isIpAddress(last) ? strip(last) : remote;
}
