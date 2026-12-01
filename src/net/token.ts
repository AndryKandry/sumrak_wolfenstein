/**
 * Токены комнаты (SUMWOLF-160): 16 hex-знаков = 64 бита из
 * crypto.getRandomValues — без Math.random (гвард src/net), как код комнаты и
 * nodeId в local-room.ts. Два употребления, одна форма (isToken, protocol.ts):
 *  - ownership-токен хоста — relay узнаёт вернувшегося хоста после обрыва
 *    сокета (host-claim); выдаёт relay на create, хост хранит в sessionStorage;
 *  - токен rejoin места — хост выдаёт в welcome, гость хранит и возвращается
 *    на своё место после обрыва (ADR-0007 п. 8).
 * Bearer-секрет: в логи не пишется, по проводу идёт только адресно (unicast).
 * crypto — среда, не время и не случайность sim; сюда же складывать нечего.
 */
import { TOKEN_LENGTH } from './protocol';

/** Случайный токен: TOKEN_LENGTH hex-знаков (проходит isToken). */
export function createToken(): string {
  const bytes = new Uint8Array(TOKEN_LENGTH / 2);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b ?? 0).toString(16).padStart(2, '0')).join('');
}
