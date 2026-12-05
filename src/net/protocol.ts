/**
 * Протокол lockstep-коопа v0.4 — версия 3 (ADR-0007 п. 7–8; SUMWOLF-158 →
 * SUMWOLF-160 → SUMWOLF-247): константы потока, коды видов команд и
 * управляющие сообщения комнаты. Модуль без DOM и без времени — чистые данные
 * и две функции; ничего не знает ни о транспорте, ни о sim.
 *
 * ВЕРСИЯ 5 (SUMWOLF-312): новый вид команды `strafe` (движение в стороны,
 * уровень) — код 12, в конец COMMAND_KINDS и объединения Command; прежние
 * коды не сдвигаются. Тег хеша состояния не тронут (намерения — проводка
 * тика, в снапшот и хеш не входят); wire-формат прежних команд не менялся.
 * ВЕРСИЯ 4 (SUMWOLF-308): смена ТЕГА ХЕША СОСТОЯНИЯ `sumwolf/state/2 →
 * state/3` (в обход хеша добавлен канал fx — сегменты Огненной струи
 * Проповедника, src/sim/hash.ts hashFx; условная секция — Рейд без струи
 * даёт прежний поток байт). Смена тега = смена версии по правилу 159; санкция
 * architect — пост-фактум (волна 307/308 без architect-гейта, см. журнал тега
 * в hash.ts). Wire-формат управляющих и потоковых НЕ менялся. РЕЛЕЙ ОБНОВЛЯЕТСЯ
 * ТЕМ ЖЕ РЕЛИЗОМ: релей старой сборки закроет клиента версии 4 (4002).
 * ВЕРСИЯ 3 (SUMWOLF-247, ADR-0008 п. 10): смена ТЕГА ХЕША СОСТОЯНИЯ
 * `sumwolf/state/1 → state/2` (в обход хеша добавлены слои высот карты
 * floorH / ceilH и высота снаряда z). Хеш идёт в `hash{tick, h}` — поле
 * протокола: у клиентов с разными тегами он отличается на каждом чекпоинте,
 * то есть любая пара «старый ↔ новый» жила бы в вечном ложном Desync. Поэтому
 * смена раскладки хеша = смена версии (правило 159: состав хеша или math.ts
 * меняются только с подъёмом тега; тег и версия — одним коммитом). Wire-формат
 * управляющих и потоковых НЕ менялся: набор и форма сообщений — как в версии 2,
 * декодер уже строгий. Старый клиент (v ≠ 3) получает `reject{protocol}` и
 * обязан его увидеть.
 * ВЕРСИЯ 2 (SUMWOLF-160): добавлены relay-комната — ownership-токен хоста и
 * токен rejoin гостя в `welcome`, `pick` (класс в лобби), `pause`/`resume`/
 * `pauseReq` (пауза — только хост, ADR-0007 п. 8), `hash` (хеш состояния,
 * ADR-0007 п. 7 «Детерминизм между машинами»), `desync` + `replay`
 * (восстановление журналом), `rejoin` (переподключение по журналу), `kick`;
 * код комнаты — 6 знаков (был 4: relay доступен из сети, а BroadcastChannel
 * только того же происхождения); причины отказа — `noRoom`, `noHost`, `rate`.
 * Версия 1 (две вкладки, п. 7.1) отличалась только этим набором — старый
 * клиент получает `reject{protocol}` и обязан его увидеть (см. ниже).
 *
 * ДВА КЛАССА СООБЩЕНИЙ (ADR-0007 п. 7 «Формат»):
 *  - ПОТОЧНЫЕ — бинарные, little-endian, первый байт — тип: MSG_INPUT (1) —
 *    ввод места → хост, MSG_TICK (2) — тик-пакет хоста → все. Схема байтов и
 *    кодек — codec.ts. Всё, что влияет на sim, идёт только ими.
 *  - УПРАВЛЯЮЩИЕ — JSON-текст (ControlMsg ниже): вход в комнату и отказ,
 *    старт (сид, номер Рейда, состав Отряда, задержка ввода), состояние
 *    места, выход, лобби, пауза, хеш, восстановление. Влияют на sim один раз —
 *    через стартовое сообщение: сид и состав входят в Sim при создании Рейда
 *    и больше не меняются.
 *
 * КТО КОМУ ПИШЕТ (в WS-комнате, ws-room.ts; relay переналадку проверяет,
 * server/relay): welcome/reject/start/seat/pause/resume/replay/desync/kick —
 * ТОЛЬКО хост → гости; join/rejoin/leave/pick/pauseReq/hash — ТОЛЬКО гость →
 * хост, причём `from` пишет RELAY по сокету отправителя (identity = сокет, а
 * не поле — security-аудит 158, C2), и хост верит `from` именно поэтому. В
 * BroadcastChannel-комнате (local-room.ts) отправителя не аутентифицирует
 * никто — там та же схема, но `from` пишет сам отправитель.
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
 * потоковой, управляющей или хеша состояния (тег `sumwolf/state/N`,
 * src/sim/hash.ts); политика версий — у комнаты: получатель
 * разбирает reject ДО сверки версии (в отказе стоит версия ОТПРАВИТЕЛЯ, у
 * старого клиента она чужая — гейт SUMWOLF-158).
 */
import type { Command, PlayerCommand } from '../sim/commands';
import { isDifficultyId, SQUAD_MAX, type DifficultyId, type PlayerId } from '../sim/types';

/**
 * Версия протокола комнаты: идёт в каждом управляющем сообщении (`v`) и в
 * relay-кадрах. 5 — SUMWOLF-312: новый вид команды `strafe` (движение в
 * стороны, уровень) — код 12 в конце COMMAND_KINDS, прежние коды не
 * сдвигаются. Схема потока расширена (клиент v5 шлёт вид, которого декодер
 * v4 не знает: пакет отвергается целиком — место зависло бы), поэтому
 * смешение версий в комнате запрещено версийным гейтом. Релей сверяет `v` на
 * handshake-кадрах с ЭТОЙ константой (server/relay импортирует её отсюда):
 * клиент и релей обновляются одним релизом. Тег хеша состояния НЕ тронут:
 * намерения движения — проводка тика, в снапшот и хеш не входят.
 * 4 — SUMWOLF-308: тег хеша state/3, канал fx (струя Проповедника) в хеше;
 * wire-формат управляющих и потоковых не менялся, декодер уже строгий.
 * + SUMWOLF-300 (ADR-0010 §Д, внутри той же версии 4 — v4 в прод выходит
 * одной сборкой с fx): `start` получает `difficulty` — выбор Хоста, данные
 * сборки (`isDifficultyId`), не свободный текст; сетевой путь до этого всегда
 * собирал DIFFICULTY_DEFAULT (разрыв 301).
 */
export const PROTOCOL_VERSION = 5;

/** Тип потокового сообщения: ввод мест → хост. */
export const MSG_INPUT = 1;
/** Тип потокового сообщения: тик-пакет хоста → все. */
export const MSG_TICK = 2;

/** Лимит команд на место за тик (анти-флуд; ADR-0007 п. 7). */
export const COMMANDS_PER_SEAT_MAX = 64;

/** Задержка ввода D в тиках по умолчанию: ввод тика N уходит, когда применён пакет N − D (ADR-0007 п. 7: 2–3 тика). */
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

/**
 * |delta|/|pitch| команды Наклона взгляда, единиц 1/256 — граница net
 * (codec.ts: isEncodableCommand и декодер; SUMWOLF-300, ADR-0010 §Б). Целые
 * единицы i16-диапазона: нецелое/NaN/±Infinity codec отвергает (команда
 * отбрасывается, lockstep не роняется); за пределом ±192 ([К] ПР-2) сим
 * зажимает на своей стороне (player.ts, min/max) — детерминировано.
 */
export const PITCH_DELTA_MAX = 32767;

/** Лимит управляющего сообщения в знаках: больше — null ДО JSON.parse (самое большое легитимное — start/welcome, ~300 Б). */
export const CONTROL_TEXT_MAX = 4096;
/**
 * Число ключей объекта управляющего сообщения: больше — null сразу после parse.
 * Максимум среди легитимных — 7: `start` (seed, raidId, squad, inputDelayTicks,
 * difficulty — SUMWOLF-300) и `welcome` (to, seat, seats, token) вместе с `t`
 * и `v`; `rejoin`, `hash` и `replay` — по 5. Поле без нужды не добавлять:
 * сообщение с восьмым ключом декодер молча отвергнет — это и есть защита от
 * 2 М лишних ключей (аудит 158, F4).
 */
export const CONTROL_KEYS_MAX = 7;
/** Максимальная длина идентификатора узла (соединения): часть адресации, не данные. */
export const NODE_ID_MAX = 64;
/** Максимальная длина id Рейда — данные content, не свободный текст. */
export const RAID_ID_MAX = 64;
/** Сид Рейда — u32: makeRng делает `seed >>> 0` (sim/rng.ts), большее всё равно обрезалось бы молча. */
export const SEED_MAX = 0xffff_ffff;

/**
 * Код комнаты — 6 знаков алфавита без 0/O/1/I (код диктуют голосом).
 * 32⁶ = 2³⁰ ≈ 10⁹ кодов; перебор по сети закрывают не знаки, а лимиты relay
 * (10 join/мин/IP, комнаты умирают через 15 с без хоста): при 10⁴ попытках в
 * минуту со всех IP сразу на один код нужен в среднем ~70 дней. Алфавит один
 * для обеих комнат — BroadcastChannel (local-room.ts) и relay.
 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Длина кода комнаты, знаков. */
export const ROOM_CODE_LENGTH = 6;

/**
 * Токены — 16 hex-знаков (64 бита, crypto.getRandomValues): ownership-токен
 * хоста (relay узнаёт вернувшегося хоста по нему) и токен rejoin места (гость
 * хранит в sessionStorage и возвращается на своё место). Оба — bearer: в логи
 * не пишутся, в сообщениях идут только адресно (unicast), никогда всем.
 */
export const TOKEN_LENGTH = 16;

/**
 * Период сверки хеша состояния, тиков (ADR-0007 п. 7; checkpoint.ts): 120 =
 * дважды в секунду при 60 Гц. Расхождение видно не позже чем через 2 с после
 * того, как дошло до снапшота (hash.ts — запаздывающий детектор).
 */
export const HASH_EVERY_TICKS = 120;

/** Хеш состояния — 8 hex-цифр (u32), sim/hash.ts. */
const STATE_HASH_PATTERN = /^[0-9a-f]{8}$/;
const TOKEN_PATTERN = new RegExp(`^[0-9a-f]{${TOKEN_LENGTH}}$`);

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
  'pitchDelta',
  'pitchSet',
  'strafe',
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

/** Вид по коду: код вне 0..12 — undefined (декодер отвергает пакет). */
export const COMMAND_KIND_BY_CODE: readonly Kind[] = Object.freeze([...COMMAND_KINDS]);

/**
 * Нейтрализация (transport.ts, «отсутствующее место не молчит»): move 0,
 * strafe 0, turn 0, trigger false — хост подставляет месту без ввода. Адресат
 * ставит хост (playerId места); сами команды адресата не имеют. Порядок —
 * уровни движения (вперёд, в стороны), поворот, курок — тот же, что в
 * сообщении ввода драйвера (driver.ts sendInput).
 */
export const NEUTRALIZATION: readonly PlayerCommand[] = Object.freeze([
  Object.freeze({ kind: 'move', dir: 0 }),
  Object.freeze({ kind: 'strafe', dir: 0 }),
  Object.freeze({ kind: 'turn', dir: 0 }),
  Object.freeze({ kind: 'trigger', held: false }),
]);

/** Сетевое состояние места по решению хоста: активен, подтормаживает, отключён. */
export type SeatNetState = 'active' | 'lagging' | 'disconnected';

/**
 * Идентификатор узла комнаты. В relay-комнате это номер соединения, который
 * выдаёт relay (`hello`), — и он же адрес unicast; в BroadcastChannel — часть
 * имени канала. Charset один: `[A-Za-z0-9_-]`, до 64 знаков.
 */
export type NodeId = string;

/** Код комнаты: ROOM_CODE_LENGTH знаков ROOM_CODE_ALPHABET. */
export type RoomCode = string;

/** Ownership-токен хоста или токен rejoin места: 16 hex-знаков. */
export type Token = string;

/** Причина отказа в комнате. `protocol|full|started` шлёт хост; `noRoom|noHost|rate` — relay (к хосту не дошло). */
export type RejectReason = 'protocol' | 'full' | 'started' | 'noRoom' | 'noHost' | 'rate';

/** Старт Рейда: сид, Рейд, состав Отряда, сложность и задержка ввода — одно сообщение, один раз за Рейд. */
export interface StartMsg {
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
  /**
   * Сложность Рейда (SUMWOLF-300/301, ADR-0010 §Д): выбор Хоста, применяют
   * ВСЕ клиенты — своё сохранение Гость не читает (иначе разошлись бы уже на
   * первом чекпоинте: Таймеры пресетов различны). Данные сборки
   * (DIFFICULTY_ORDER), не свободный текст — `isDifficultyId`; без него
   * сетевой путь собирал бы DIFFICULTY_DEFAULT вопреки выбору Хоста.
   */
  readonly difficulty: DifficultyId;
  /** Задержка ввода D гостя: целое 1..INPUT_DELAY_TICKS_MAX — та же граница, что в конструкторе драйвера. */
  readonly inputDelayTicks: number;
}

/**
 * Управляющее сообщение комнаты; `v` — версия протокола отправителя. У `reject`
 * получатель версию НЕ сверяет: хост другой версии кладёт в отказ свою, и это
 * единственное сообщение, которое старый клиент обязан увидеть (local-room.ts).
 * Кто кому пишет — в шапке модуля.
 */
export type ControlMsg =
  | { readonly t: 'join'; readonly v: number; readonly from: NodeId }
  | {
      readonly t: 'rejoin';
      readonly v: number;
      readonly from: NodeId;
      /** Токен места из welcome — хост сверяет по своей таблице мест. */
      readonly token: Token;
      /** Последний применённый тик клиента (−1 — Sim нет): хост шлёт реплей с applied + 1. */
      readonly applied: number;
    }
  | {
      readonly t: 'welcome';
      readonly v: number;
      readonly to: NodeId;
      readonly seat: PlayerId;
      readonly seats: number;
      /** Токен rejoin этого места: гость хранит и возвращается с ним (ADR-0007 п. 8). */
      readonly token: Token;
    }
  | { readonly t: 'reject'; readonly v: number; readonly to: NodeId; readonly reason: RejectReason }
  | StartMsg
  | { readonly t: 'seat'; readonly v: number; readonly seat: PlayerId; readonly state: SeatNetState }
  | { readonly t: 'leave'; readonly v: number; readonly from: NodeId }
  /** Лобби: гость выбрал класс на своё место. Действует до start; без pick — класс по умолчанию хоста. */
  | { readonly t: 'pick'; readonly v: number; readonly from: NodeId; readonly classId: string }
  /** Пауза хоста: тики не выпускаются, гость стоит на применённом тике. */
  | { readonly t: 'pause'; readonly v: number }
  /** Снятие паузы: вслед идёт реплей недостающего тем, кто потерял пакеты, — драйвер отбрасывает повторы. */
  | { readonly t: 'resume'; readonly v: number }
  /** Просьба гостя о паузе — решает хост (ADR-0007 п. 8: голосования нет). */
  | { readonly t: 'pauseReq'; readonly v: number; readonly from: NodeId }
  /** Хеш состояния гостя на тике, кратном HASH_EVERY_TICKS (checkpoint.ts). */
  | { readonly t: 'hash'; readonly v: number; readonly from: NodeId; readonly tick: number; readonly h: string }
  /** Реплей: далее идут байты пакетов first..last включительно, адресно тому же получателю. */
  | { readonly t: 'replay'; readonly v: number; readonly to: NodeId; readonly first: number; readonly last: number }
  /** Хеши разошлись: получатель пересобирает Sim с 0, вслед идут replay и пакеты. Хост — эталон. */
  | { readonly t: 'desync'; readonly v: number; readonly to: NodeId }
  /** Место исключено хостом: получатель выходит без переподключения. */
  | { readonly t: 'kick'; readonly v: number; readonly seat: PlayerId };

const REJECT_REASONS: readonly RejectReason[] = ['protocol', 'full', 'started', 'noRoom', 'noHost', 'rate'];
const SEAT_STATES: readonly SeatNetState[] = ['active', 'lagging', 'disconnected'];
/**
 * Id класса — данные content (CLASSES, sim/data/stats.ts), не свободный текст:
 * 1..32 знака [a-z0-9_-] (security-аудит 160, LOW-8: иначе сырой текст гостя
 * попадает в лобби хоста). Принадлежность CLASSES проверяет хост (ws-room.ts).
 */
const CLASS_ID_PATTERN = /^[a-z0-9_-]{1,32}$/;
/**
 * Идентификатор узла: 1..NODE_ID_MAX знаков [A-Za-z0-9_-]. В BroadcastChannel
 * имя up-канала склеено из кода комнаты и nodeId разделителями «:» и «:up:» —
 * любые другие знаки (в частности «:», NUL, LF, TAB) давали бы коллизию имён
 * каналов (security-аудит SUMWOLF-158, C5/F5). В relay connId выдаёт сам relay,
 * но граница та же — один декодер на обе комнаты.
 */
const NODE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Код комнаты — РОВНО ROOM_CODE_LENGTH знаков алфавита, без исключений: в
 * BroadcastChannel-комнате код входит в имена каналов с разделителями, и любой
 * другой знак («:», NUL, LF, TAB) склеил бы down-канал одной комнаты с
 * up-каналом гостя другой (security-аудит SUMWOLF-158, C5/F5). Relay сверяет
 * код тем же предикатом до поиска комнаты.
 */
const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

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

/** Код комнаты: ровно ROOM_CODE_LENGTH знаков алфавита. */
export function isRoomCode(value: unknown): value is RoomCode {
  return typeof value === 'string' && ROOM_CODE_PATTERN.test(value);
}

/** Токен: ровно TOKEN_LENGTH hex-знаков. */
export function isToken(value: unknown): value is Token {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

/** Хеш состояния: 8 hex-цифр (sim/hash.ts). */
export function isStateHash(value: unknown): value is string {
  return typeof value === 'string' && STATE_HASH_PATTERN.test(value);
}

/** Сид Рейда: целое 0..SEED_MAX (u32). */
function isSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= SEED_MAX;
}

/** Номер тика: целое 0..SEED_MAX (u32). */
function isTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= SEED_MAX;
}

/** Применённый тик клиента в rejoin: −1 (Sim нет) либо u32. */
function isApplied(value: unknown): value is number {
  return value === -1 || isTick(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Id класса: 1..32 знака [a-z0-9_-] (pick и состав Отряда в start). */
export function isClassId(value: unknown): value is string {
  return typeof value === 'string' && CLASS_ID_PATTERN.test(value);
}

/** Строка ограниченной длины: 1..max знаков. */
function isBoundedString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/** Состав Отряда: непустой список id классов (место 0 первым), не длиннее SQUAD_MAX. */
function isSquadList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && isSquadSize(value.length) && value.every((item) => isClassId(item));
}

/**
 * Задержка ввода D по измеренному RTT гостя (WsLink.rttMs; ADR-0007 п. 7 —
 * «2–3 тика»). Бюджет ввода — D тиков минус джиттер кадра: при 60 Гц тик
 * 16.7 мс, D = 2 даёт вводу ~33 мс, чтобы дойти до хоста (в одну сторону ≈
 * RTT/2 плюс пересылка relay), D = 3 — ~50 мс, D = 4 — ~67 мс; дальше окно
 * grace концентратора (50 мс) уже не спасает от нейтрализации. Границы: RTT
 * ≤ 40 → 2, ≤ 90 → 3, иначе 4. Неверный RTT (NaN, отрицательный) — как
 * незнакомый: минимум. Выше 4 не поднимаем: рост D — рост задержки ввода у
 * всех, а окно maxAheadTicks (8) остаётся в запасе.
 */
export function inputDelayForRtt(rttMs: number): number {
  if (typeof rttMs !== 'number' || !Number.isFinite(rttMs) || rttMs < 0) return INPUT_DELAY_TICKS;
  if (rttMs <= 40) return INPUT_DELAY_TICKS;
  if (rttMs <= 90) return 3;
  return 4;
}

/** Управляющее сообщение → JSON-текст. Отправитель доверяет своим данным (типы); декодер — нет. */
export function encodeControl(msg: ControlMsg): string {
  return JSON.stringify(msg);
}

/**
 * Общая преамбула строгих JSON-декодеров (управляющие — здесь, relay-сообщения —
 * ws-protocol.ts): текст не длиннее CONTROL_TEXT_MAX (проверка ДО parse),
 * объект (не массив) не больше чем с CONTROL_KEYS_MAX ключами (сразу после
 * parse, ДО сортировки ключей — иначе 2 М лишних ключей блокируют main thread
 * на секунду), `v` — целое неотрицательное (любая версия: отказ по версии
 * отправляет комната). Возвращает запись, форму (ключи через запятую по
 * алфавиту) и версию — либо null, без исключения.
 */
export function parseBoundedJson(text: string): { readonly rec: Record<string, unknown>; readonly shape: string; readonly v: number } | null {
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
  const v = rec['v'];
  if (!isVersion(v)) return null;
  return { rec, shape: keys.sort().join(','), v };
}

/**
 * JSON-текст → управляющее сообщение или null, без исключения. Преамбула
 * лимитов — parseBoundedJson; далее строго: ровно поля своего типа, `t` известен,
 * границы места/размера Отряда/причины/состояния проверены, `raidId` ≤ RAID_ID_MAX,
 * `seed` — u32, `inputDelayTicks` — 1..INPUT_DELAY_TICKS_MAX (декодер и драйвер
 * держат одну константу: сообщение, которое драйвер не соберёт, до сборки не
 * доходит), `classId` — 1..32 знака [a-z0-9_-] (pick и squad), `from`/`to` — charset isNodeId, `token` — 16 hex,
 * `h` — 8 hex, `tick` — u32, `applied` — −1 или u32, реплей — 0 ≤ first ≤ last
 * ≤ u32. Лишнее поле — null: расширение схемы требует новой версии протокола.
 */
export function decodeControl(text: string): ControlMsg | null {
  const parsed = parseBoundedJson(text);
  if (parsed === null) return null;
  const { rec, shape, v } = parsed;
  switch (rec['t']) {
    case 'join':
      return shape === 'from,t,v' && isNodeId(rec['from']) ? { t: 'join', v, from: rec['from'] } : null;
    case 'rejoin': {
      const applied = rec['applied'];
      return shape === 'applied,from,t,token,v' && isNodeId(rec['from']) && isToken(rec['token']) && isApplied(applied)
        ? { t: 'rejoin', v, from: rec['from'], token: rec['token'], applied }
        : null;
    }
    case 'welcome': {
      const seat = rec['seat'];
      const seats = rec['seats'];
      return shape === 'seat,seats,t,to,token,v' &&
        isNodeId(rec['to']) &&
        isPlayerId(seat) &&
        isSquadSize(seats) &&
        seat < seats &&
        isToken(rec['token'])
        ? { t: 'welcome', v, to: rec['to'], seat, seats, token: rec['token'] }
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
      const difficulty = rec['difficulty'];
      return shape === 'difficulty,inputDelayTicks,raidId,seed,squad,t,v' &&
        isSeed(seed) &&
        isBoundedString(raidId, RAID_ID_MAX) &&
        isSquadList(squad) &&
        typeof inputDelayTicks === 'number' &&
        Number.isInteger(inputDelayTicks) &&
        inputDelayTicks >= 1 &&
        inputDelayTicks <= INPUT_DELAY_TICKS_MAX &&
        isDifficultyId(difficulty)
        ? { t: 'start', v, seed, raidId, squad: [...squad], inputDelayTicks, difficulty }
        : null;
    }
    case 'seat': {
      const seat = rec['seat'];
      const state = rec['state'];
      return shape === 'seat,state,t,v' && isPlayerId(seat) && isOneOf(state, SEAT_STATES) ? { t: 'seat', v, seat, state } : null;
    }
    case 'leave':
      return shape === 'from,t,v' && isNodeId(rec['from']) ? { t: 'leave', v, from: rec['from'] } : null;
    case 'pick':
      return shape === 'classId,from,t,v' && isNodeId(rec['from']) && isClassId(rec['classId'])
        ? { t: 'pick', v, from: rec['from'], classId: rec['classId'] }
        : null;
    case 'pause':
      return shape === 't,v' ? { t: 'pause', v } : null;
    case 'resume':
      return shape === 't,v' ? { t: 'resume', v } : null;
    case 'pauseReq':
      return shape === 'from,t,v' && isNodeId(rec['from']) ? { t: 'pauseReq', v, from: rec['from'] } : null;
    case 'hash': {
      const tick = rec['tick'];
      return shape === 'from,h,t,tick,v' && isNodeId(rec['from']) && isTick(tick) && isStateHash(rec['h'])
        ? { t: 'hash', v, from: rec['from'], tick, h: rec['h'] }
        : null;
    }
    case 'replay': {
      const first = rec['first'];
      const last = rec['last'];
      return shape === 'first,last,t,to,v' && isNodeId(rec['to']) && isTick(first) && isTick(last) && first <= last
        ? { t: 'replay', v, to: rec['to'], first, last }
        : null;
    }
    case 'desync':
      return shape === 't,to,v' && isNodeId(rec['to']) ? { t: 'desync', v, to: rec['to'] } : null;
    case 'kick':
      return shape === 'seat,t,v' && isPlayerId(rec['seat']) ? { t: 'kick', v, seat: rec['seat'] } : null;
    default:
      return null;
  }
}
