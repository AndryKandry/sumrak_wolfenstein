/**
 * Протокол lockstep-коопа v0.4 (ADR-0007 п. 7; SUMWOLF-158): константы потока,
 * коды видов команд и управляющие сообщения комнаты. Модуль без DOM и без
 * времени — чистые данные и две функции; ничего не знает ни о транспорте, ни
 * о sim.
 *
 * ДВА КЛАССА СООБЩЕНИЙ (ADR-0007 п. 7 «Формат»):
 *  - ПОТОЧНЫЕ — бинарные, little-endian, первый байт — тип: MSG_INPUT (1) —
 *    ввод места → хост, MSG_TICK (2) — тик-пакет хоста → все. Схема байтов и
 *    кодек — codec.ts. Всё, что влияет на sim, идёт только ими.
 *  - УПРАВЛЯЮЩИЕ — JSON-текст (ControlMsg ниже): вход в комнату и отказ,
 *    старт (сид, номер Рейда, состав Отряда, задержка ввода), состояние
 *    места, выход. Влияют на sim один раз — через стартовое сообщение: сид и
 *    состав входят в Sim при создании Рейда и больше не меняются.
 *
 * КОДЫ kind — ПО ПОРЯДКУ ОБЪЕДИНЕНИЯ Command (sim/commands.ts) и не
 * перенумеровываются (ADR-0007 п. 7): новый вид команды добавляется в конец
 * объединения И в конец COMMAND_KINDS — тогда его код — следующий номер, а
 * прежние коды не сдвигаются. Вид команды без записи в COMMAND_KINDS не
 * компилируется (AssertKindsExact: множество видов совпадает с Command['kind']
 * без пропусков и повторов). Порядок внутри кортежа — источник кодов
 * (COMMAND_KIND_CODES), его закрепляют золотые байты смоука (tests/net).
 *
 * Вход из сети недоверенный (ADR-0007 п. 7): decodeControl строгий — не
 * объект, чужой набор полей, неверный тип или границы — null, без исключения.
 * ДО JSON.parse текст длиннее CONTROL_TEXT_MAX отбрасывается, сразу после —
 * объект с числом ключей больше CONTROL_KEYS_MAX: иначе 8 МБ мусора — 26 мс
 * main thread, 2 М лишних ключей — 1.1 с (security-аудит SUMWOLF-158, F3/F4).
 * Версия протокола (PROTOCOL_VERSION) меняется при любом изменении схемы —
 * потоковой или управляющей; политика версий — у комнаты (local-room.ts:
 * join с чужой версией → reject{protocol}), декодер пропускает любую целую
 * версию, чтобы отказ дошёл: получатель разбирает reject ДО сверки версии
 * (в отказе стоит версия ОТПРАВИТЕЛЯ, у старого клиента она чужая — гейт
 * SUMWOLF-158).
 */
import type { Command, PlayerCommand } from '../sim/commands';
import { SQUAD_MAX, type PlayerId } from '../sim/types';

/** Версия протокола комнаты: идёт в каждом управляющем сообщении (`v`). */
export const PROTOCOL_VERSION = 1;

/** Тип потокового сообщения: ввод мест → хост. */
export const MSG_INPUT = 1;
/** Тип потокового сообщения: тик-пакет хоста → все. */
export const MSG_TICK = 2;

/** Лимит команд на место за тик (анти-флуд; ADR-0007 п. 7). */
export const COMMANDS_PER_SEAT_MAX = 64;

/** Задержка ввода D в тиках: ввод тика N уходит, когда применён пакет N − D (ADR-0007 п. 7: 2–3 тика). */
export const INPUT_DELAY_TICKS = 2;

/**
 * Верхняя граница задержки ввода — одна для декодера `start` и для драйвера
 * (driver.ts): 0 недопустим (ввод тика применялся бы в момент выпуска пакета —
 * не успевает), защита от абсурда, не баланс. Инвариант точки сборки (ADR-0007
 * п. 7.1): `maxAheadTicks` концентратора ≥ D — иначе ввод гостя отбрасывается.
 */
export const INPUT_DELAY_TICKS_MAX = 16;

/**
 * |angleDelta| за тик, рад — граница net (codec.ts: isEncodableCommand и декодер).
 * Физика поворота на порядки меньше; без границы delta = MAX_VALUE два раза за
 * тик даёт angle = Infinity навсегда (security-аудит SUMWOLF-158, A). Договорённость:
 * sim доверяет только isEncodableCommand-валидному; clamp на стороне sim —
 * отдельное решение (ADR-0007 п. 7.1).
 */
export const ANGLE_DELTA_MAX = 100;

/** Длина управляющего сообщения в знаках: больше — null ДО JSON.parse (самое большое легитимное — start, ~300 Б). */
export const CONTROL_TEXT_MAX = 4096;
/** Число ключей объекта управляющего сообщения: больше — null сразу после parse (максимум — start: 6). */
export const CONTROL_KEYS_MAX = 6;
/** Максимальная длина идентификатора узла (вкладки): часть имени канала, не данные. */
export const NODE_ID_MAX = 64;
/** Максимальная длина id Рейда — данные content, не свободный текст. */
export const RAID_ID_MAX = 64;
/** Сид Рейда — u32: makeRng делает `seed >>> 0` (sim/rng.ts), большее всё равно обрезалось бы молча. */
export const SEED_MAX = 0xffff_ffff;

/** Виды команд — в порядке объединения Command (sim/commands.ts); индекс = код в потоке. */
export const COMMAND_KINDS = [
  'move',
  'turn',
  'use',
  'fire',
  'switch',
  'trigger',
  'special',
  'scheme',
  'select',
  'angleDelta',
] as const satisfies ReadonlyArray<Command['kind']>;

type Kind = Command['kind'];
type KindTuple = (typeof COMMAND_KINDS)[number];
/** Компилируется, только если аргумент — never: любая «утечка» превращается в ошибку типа. */
type AssertNever<T extends never> = T;
/** Строка-признак, если в кортеже есть повтор. */
type Unique<T extends readonly unknown[]> = T extends readonly [infer H, ...infer R]
  ? H extends R[number]
    ? 'duplicate'
    : Unique<R>
  : true;
type AssertKindsExact = AssertNever<
  Exclude<Kind, KindTuple> | Exclude<KindTuple, Kind> | (Unique<typeof COMMAND_KINDS> extends true ? never : 'duplicate')
>;
/** Таблица кодов — только при точном совпадении видов; иначе тип — never, и запись таблицы не компилируется. */
type KindCodes = [AssertKindsExact] extends [never] ? Record<Kind, number> : never;

/** Код вида команды в потоке — индекс в COMMAND_KINDS; исчерпывающая таблица kind → код. */
export const COMMAND_KIND_CODES: Readonly<KindCodes> = Object.freeze(
  Object.fromEntries(COMMAND_KINDS.map((kind, code) => [kind, code])) as KindCodes,
);

/** Вид по коду: код вне 0..9 — undefined (декодер отвергает пакет). */
export const COMMAND_KIND_BY_CODE: readonly Kind[] = Object.freeze([...COMMAND_KINDS]);

/**
 * Нейтрализация (transport.ts, «отсутствующее место не молчит»): move 0,
 * turn 0, trigger false — хост подставляет месту без ввода. Адресат ставит
 * хост (playerId места); сами команды адресата не имеют.
 */
export const NEUTRALIZATION: readonly PlayerCommand[] = Object.freeze([
  Object.freeze({ kind: 'move', dir: 0 }),
  Object.freeze({ kind: 'turn', dir: 0 }),
  Object.freeze({ kind: 'trigger', held: false }),
]);

/** Сетевое состояние места по решению хоста: активен, подтормаживает, отключён. */
export type SeatNetState = 'active' | 'lagging' | 'disconnected';

/** Идентификатор узла комнаты (вкладки); у BroadcastChannel — часть имени канала. */
export type NodeId = string;

/**
 * Управляющее сообщение комнаты; `v` — версия протокола отправителя. У `reject`
 * получатель версию НЕ сверяет: хост другой версии кладёт в отказ свою, и это
 * единственное сообщение, которое старый клиент обязан увидеть (local-room.ts).
 */
export type ControlMsg =
  | { readonly t: 'join'; readonly v: number; readonly from: NodeId }
  | { readonly t: 'welcome'; readonly v: number; readonly to: NodeId; readonly seat: PlayerId; readonly seats: number }
  | { readonly t: 'reject'; readonly v: number; readonly to: NodeId; readonly reason: 'protocol' | 'full' | 'started' }
  | {
      readonly t: 'start';
      readonly v: number;
      /** Сид Рейда, u32 (0..SEED_MAX). */
      readonly seed: number;
      /** Id Рейда: 1..RAID_ID_MAX знаков. */
      readonly raidId: string;
      /**
       * Классы оперативников ВСЕХ мест по номеру (место 0 первым): размер Отряда
       * = squad.length. Гость собирает Sim(seed, Рейд, squad[0], squad.slice(1)) —
       * тот же состав, что у хоста; класс места 0 тоже нужен, иначе Sim не собрать.
       */
      readonly squad: readonly string[];
      /** Задержка ввода D гостя: целое 1..INPUT_DELAY_TICKS_MAX — та же граница, что в конструкторе драйвера. */
      readonly inputDelayTicks: number;
    }
  | { readonly t: 'seat'; readonly v: number; readonly seat: PlayerId; readonly state: SeatNetState }
  | { readonly t: 'leave'; readonly v: number; readonly from: NodeId };

type RejectReason = Extract<ControlMsg, { readonly t: 'reject' }>['reason'];
const REJECT_REASONS: readonly RejectReason[] = ['protocol', 'full', 'started'];
const SEAT_STATES: readonly SeatNetState[] = ['active', 'lagging', 'disconnected'];
/** Максимальное число знаков в id класса — это данные content, не свободный текст. */
const CLASS_ID_MAX = 32;
/**
 * Идентификатор узла: 1..NODE_ID_MAX знаков [A-Za-z0-9_-]. Имя up-канала склеено
 * из кода комнаты и nodeId разделителями «:» и «:up:» — любые другие знаки (в
 * частности «:», NUL, LF, TAB) дали бы коллизию имён каналов (security-аудит
 * SUMWOLF-158, C5/F5). Та же проверка — в конструкторах local-room.ts.
 */
const NODE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SQUAD_MAX;
}

/** Размер Отряда: целое 1..SQUAD_MAX. */
export function isSquadSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= SQUAD_MAX;
}

/** Идентификатор узла: 1..NODE_ID_MAX знаков [A-Za-z0-9_-]. */
export function isNodeId(value: unknown): value is NodeId {
  return typeof value === 'string' && NODE_ID_PATTERN.test(value);
}

/** Сид Рейда: целое 0..SEED_MAX (u32). */
function isSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= SEED_MAX;
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Строка ограниченной длины: 1..max знаков. */
function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/** Состав Отряда: непустой список классов (место 0 первым), не длиннее SQUAD_MAX. */
function isSquadList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && isSquadSize(value.length) && value.every((item) => isNonEmptyString(item) && item.length <= CLASS_ID_MAX)
  );
}

/** Управляющее сообщение → JSON-текст. Отправитель доверяет своим данным (типы); декодер — нет. */
export function encodeControl(msg: ControlMsg): string {
  return JSON.stringify(msg);
}

/**
 * JSON-текст → управляющее сообщение или null, без исключения. Строго: текст не
 * длиннее CONTROL_TEXT_MAX (проверка ДО parse), объект (не массив) не больше
 * чем с CONTROL_KEYS_MAX ключами (сразу после parse, ДО сортировки ключей —
 * иначе 2 М лишних ключей блокируют main thread на секунду), ровно поля своего
 * типа, `t` известен, `v` — целое неотрицательное (любая версия: отказ по
 * версии отправляет комната, см. шапку), границы места/размера Отряда/причины/
 * состояния проверены, `raidId` ≤ RAID_ID_MAX, `seed` — u32, `inputDelayTicks`
 * — 1..INPUT_DELAY_TICKS_MAX (декодер и драйвер держат одну константу:
 * сообщение, которое драйвер не соберёт, до сборки не доходит), `from`/`to` —
 * charset isNodeId. Лишнее поле — null: расширение схемы требует новой версии
 * протокола.
 */
export function decodeControl(text: string): ControlMsg | null {
  if (typeof text !== 'string' || text.length > CONTROL_TEXT_MAX) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length > CONTROL_KEYS_MAX) return null;
  const shape = keys.sort().join(',');
  const v = rec['v'];
  if (!isVersion(v)) return null;
  switch (rec['t']) {
    case 'join':
      return shape === 'from,t,v' && isNodeId(rec['from']) ? { t: 'join', v, from: rec['from'] } : null;
    case 'welcome': {
      const seat = rec['seat'];
      const seats = rec['seats'];
      return shape === 'seat,seats,t,to,v' && isNodeId(rec['to']) && isPlayerId(seat) && isSquadSize(seats) && seat < seats
        ? { t: 'welcome', v, to: rec['to'], seat, seats }
        : null;
    }
    case 'reject': {
      const reason = rec['reason'];
      return shape === 'reason,t,to,v' && isNodeId(rec['to']) && isOneOf(reason, REJECT_REASONS)
        ? { t: 'reject', v, to: rec['to'], reason }
        : null;
    }
    case 'start': {
      const seed = rec['seed'];
      const raidId = rec['raidId'];
      const squad = rec['squad'];
      const inputDelayTicks = rec['inputDelayTicks'];
      return shape === 'inputDelayTicks,raidId,seed,squad,t,v' &&
        isSeed(seed) &&
        isBoundedString(raidId, RAID_ID_MAX) &&
        isSquadList(squad) &&
        typeof inputDelayTicks === 'number' &&
        Number.isInteger(inputDelayTicks) &&
        inputDelayTicks >= 1 &&
        inputDelayTicks <= INPUT_DELAY_TICKS_MAX
        ? { t: 'start', v, seed, raidId, squad: [...squad], inputDelayTicks }
        : null;
    }
    case 'seat': {
      const seat = rec['seat'];
      const state = rec['state'];
      return shape === 'seat,state,t,v' && isPlayerId(seat) && isOneOf(state, SEAT_STATES) ? { t: 'seat', v, seat, state } : null;
    }
    case 'leave':
      return shape === 'from,t,v' && isNodeId(rec['from']) ? { t: 'leave', v, from: rec['from'] } : null;
    default:
      return null;
  }
}
