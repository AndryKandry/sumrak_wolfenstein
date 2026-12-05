/**
 * Смоук протокола v2 (SUMWOLF-160, ADR-0007 п. 7–8): protocol.ts, ws-protocol.ts
 * и дрейф relay ↔ net. Запуск: npm run test:protocol
 *
 * ВЕРСИЯ 3 (SUMWOLF-247, ADR-0008 п. 10): PROTOCOL_VERSION поднят 2 → 3 из-за
 * смены тега хеша состояния (sumwolf/state/2: слои высот карты и z снаряда).
 * Wire-формат управляющих и потоковых НЕ менялся — все проверки формы ниже
 * действуют как есть; обновлён только пин версии (P0). Имя файла и раздел
 * «v2» оставлены: это смоук СХЕМЫ, рождённой в версии 2.
 *
 * ВЕРСИЯ 4 (SUMWOLF-308 fx + SUMWOLF-300, ADR-0010 §Д): бамп дал fx-канал;
 * `start` дополнился `difficulty` (выбор Хоста, isDifficultyId) внутри той же
 * версии — v4 в прод выходит одной сборкой. CONTROL_KEYS_MAX 6 → 7 (difficulty
 * — седьмой ключ start); фиксстара START несёт difficulty, пины границ ключей
 * сдвинуты на +1.
 *
 * Схема сборки — tests/net/lib.mjs (бандл net) и tests/net/relay-lib.mjs (бандл
 * relay тем же конфигом, что build:relay); оба в tmp/ (gitignore).
 *
 * Разделы:
 *  - P — константы v2: версия, код комнаты 6 знаков, токены, период хеша,
 *    inputDelayForRtt; декодер управляющих: все 15 типов туда-обратно, строгая
 *    форма (лишнее/чужое/границы), лимиты (текст 4096, ключи 6 — максимум
 *    welcome/start), v1-сообщения без token больше не разбираются.
 *  - R — кадр провода и relay-словарь: route ∈ {0, 1..5, 255}, FRAME_MAX, вид
 *    payload, decodeRelay всех 9 форм + строгость, битый UTF-8, обе формы
 *    join/rejoin/leave различаются полем, коды CLOSE.
 *  - D — дрейф: константы бандла relay равны константам бандла net, и кадры,
 *    которые собирает КЛИЕНТ (net.encodeMsgFrame), relay классифицирует по
 *    роли ровно как задумано (матрица сообщение × роль).
 *
 * Детерминизм: без времени и случайности — чистые функции.
 */
import { bundle } from './lib.mjs';
import { bundleRelay } from './relay-lib.mjs';
import { allOf, deepEqual, equal, isTrue, report, summary } from './lib.mjs';

const net = (await bundle()).net;
const relay = await bundleRelay();
const {
  CLOSE,
  CONTROL_KEYS_MAX,
  CONTROL_TEXT_MAX,
  FRAME_MAX,
  HASH_EVERY_TICKS,
  INPUT_DELAY_TICKS,
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROUTE_ALL,
  ROUTE_CONN,
  TOKEN_LENGTH,
  decodeControl,
  decodeFrame,
  decodeFrameMessage,
  decodeRelay,
  encodeControl,
  encodeFrame,
  encodeMsgFrame,
  encodeRelay,
  inputDelayForRtt,
  isClassId,
  isRoomCode,
  isStateHash,
  isToken,
  payloadKind,
} = net;
const V = PROTOCOL_VERSION;
/** Размер Отряда — константа sim (src/sim/types.ts), здесь для границы route. */
const SQUAD_MAX = 5;
const TOKEN = '0123456789abcdef';
/** 6 знаков алфавита кода комнаты. */
const ROOM = 'ABCDEF';
const START = { t: 'start', v: V, seed: 7, raidId: 'raid-main', squad: ['assault', 'scout', 'order'], inputDelayTicks: 2, difficulty: 'depth' };

// ============================================================================
console.log('\n== P. Протокол v2: константы и декодер управляющих ==');
{
  equal('P0 PROTOCOL_VERSION = 5 (v5 — SUMWOLF-312: вид команды strafe; было 4 — SUMWOLF-308: тег хеша state/3, канал fx)', PROTOCOL_VERSION, 5);
  equal('P0 …ROOM_CODE_LENGTH = 6, алфавит — 32 знака без 0/O/1/I', `${ROOM_CODE_LENGTH}/${ROOM_CODE_ALPHABET.length}/${/[OI01]/.test(ROOM_CODE_ALPHABET)}`, '6/32/false');
  equal('P0 …TOKEN_LENGTH = 16, HASH_EVERY_TICKS = 120, CONTROL_KEYS_MAX = 7 (difficulty — седьмой ключ start, SUMWOLF-300)', `${TOKEN_LENGTH}/${HASH_EVERY_TICKS}/${CONTROL_KEYS_MAX}`, '16/120/7');
  allOf('P0 …isRoomCode: ровно 6 знаков алфавита', [
    ['ABCDEF', isRoomCode('ABCDEF')],
    ['ABCDE', !isRoomCode('ABCDE')],
    ['ABCDEFG', !isRoomCode('ABCDEFG')],
    ['ABCDEF', !isRoomCode('abcdef')],
    ['ABCDEF', !isRoomCode('ABCDEF:up:x')],
    ['ABC0EF', !isRoomCode('ABC0EF')],
    ['не строка', !isRoomCode(123)],
  ]);
  allOf('P0 …isToken: 16 hex; isStateHash: 8 hex', [
    ['0123456789abcdef', isToken('0123456789abcdef')],
    ['0123456789abcde', !isToken('0123456789abcde')],
    ['0123456789ABCDEF', !isToken('0123456789ABCDEF')],
    ['deadbeef', isStateHash('deadbeef')],
    ['deadbee', !isStateHash('deadbee')],
    ['deadbeef0', !isStateHash('deadbeef0')],
  ]);
  allOf('P0 inputDelayForRtt: ≤40 → 2, ≤90 → 3, иначе 4; мусор → минимум', [
    ['0', inputDelayForRtt(0) === INPUT_DELAY_TICKS],
    ['40', inputDelayForRtt(40) === 2],
    ['41', inputDelayForRtt(41) === 3],
    ['90', inputDelayForRtt(90) === 3],
    ['91', inputDelayForRtt(91) === 4],
    ['1000', inputDelayForRtt(1000) === 4],
    ['NaN', inputDelayForRtt(Number.NaN) === 2],
    ['-5', inputDelayForRtt(-5) === 2],
    ['Infinity', inputDelayForRtt(Number.POSITIVE_INFINITY) === 2],
    ['строка', inputDelayForRtt('40') === 2],
  ]);

  // Все 15 типов туда-обратно.
  const samples = [
    { t: 'join', v: V, from: 'c7' },
    { t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: 299 },
    { t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: TOKEN },
    { t: 'reject', v: V, to: 'c7', reason: 'full' },
    START,
    { t: 'seat', v: V, seat: 2, state: 'lagging' },
    { t: 'leave', v: V, from: 'c7' },
    { t: 'pick', v: V, from: 'c7', classId: 'scout' },
    { t: 'pause', v: V },
    { t: 'resume', v: V },
    { t: 'pauseReq', v: V, from: 'c7' },
    { t: 'hash', v: V, from: 'c7', tick: 240, h: 'deadbeef' },
    { t: 'replay', v: V, to: 'c7', first: 300, last: 455 },
    { t: 'desync', v: V, to: 'c7' },
    { t: 'kick', v: V, seat: 1 },
  ];
  equal('P1 все 15 типов: encode → decode побайтно (deepEqual), ключей ≤ 7', samples.filter((m) => deepEqual(decodeControl(encodeControl(m)), m)).length, 15);
  isTrue('P1 …ключей у самого большого (welcome, start) ровно CONTROL_KEYS_MAX', Math.max(...samples.map((m) => Object.keys(m).length)) === CONTROL_KEYS_MAX);

  // Строгая форма.
  const bad = (label, text) => [label, decodeControl(text) === null];
  allOf('P2 строгая форма: лишнее поле, чужой набор, неверные типы и границы → null', [
    bad('welcome без token (v1-форма)', JSON.stringify({ t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3 })),
    bad('welcome с седьмым ключом', JSON.stringify({ t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: TOKEN, x: 1 })),
    bad('welcome: seat ≥ seats', JSON.stringify({ t: 'welcome', v: V, to: 'c7', seat: 3, seats: 3, token: TOKEN })),
    bad('welcome: token 15 hex', JSON.stringify({ t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: '0123456789abcde' })),
    bad('rejoin: applied −2', JSON.stringify({ t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: -2 })),
    bad('rejoin: applied 2³²', JSON.stringify({ t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: 2 ** 32 })),
    bad('rejoin: applied дробное', JSON.stringify({ t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: 1.5 })),
    bad('rejoin: token не hex', JSON.stringify({ t: 'rejoin', v: V, from: 'c7', token: 'zzzzzzzzzzzzzzzz', applied: 1 })),
    bad('reject: неизвестная причина', JSON.stringify({ t: 'reject', v: V, to: 'c7', reason: 'ban' })),
    bad('pick: classId 33 знака', JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'x'.repeat(33) })),
    bad('pick: classId пуст', JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: '' })),
    bad('hash: h 7 hex', JSON.stringify({ t: 'hash', v: V, from: 'c7', tick: 120, h: 'deadbee' })),
    bad('hash: tick −1', JSON.stringify({ t: 'hash', v: V, from: 'c7', tick: -1, h: 'deadbeef' })),
    bad('replay: first > last', JSON.stringify({ t: 'replay', v: V, to: 'c7', first: 10, last: 9 })),
    bad('replay: first −1', JSON.stringify({ t: 'replay', v: V, to: 'c7', first: -1, last: 9 })),
    bad('pause с лишним полем', JSON.stringify({ t: 'pause', v: V, from: 'c7' })),
    bad('kick: seat 5', JSON.stringify({ t: 'kick', v: V, seat: 5 })),
    bad('from с «:»', JSON.stringify({ t: 'pick', v: V, from: 'a:b', classId: 'scout' })),
    bad('v отрицательное', JSON.stringify({ t: 'pause', v: -1 })),
    bad('v дробное', JSON.stringify({ t: 'pause', v: 1.5 })),
    bad('не объект', '[1,2]'),
    bad('мусор', 'not json'),
    bad('null', 'null'),
  ]);
  const good = (label, msg) => [label, deepEqual(decodeControl(JSON.stringify(msg)), msg)];
  allOf('P2 …границы включены: applied −1 и u32, replay first = last = 0, причины relay', [
    good('rejoin applied −1 (Sim нет)', { t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: -1 }),
    good('rejoin applied 2³²−1', { t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: 2 ** 32 - 1 }),
    good('replay 0..0', { t: 'replay', v: V, to: 'c7', first: 0, last: 0 }),
    good('reject noRoom', { t: 'reject', v: V, to: 'c7', reason: 'noRoom' }),
    good('reject noHost', { t: 'reject', v: V, to: 'c7', reason: 'noHost' }),
    good('reject rate', { t: 'reject', v: V, to: 'c7', reason: 'rate' }),
    good('чужая версия проходит (reject с v=99)', { t: 'reject', v: 99, to: 'c7', reason: 'protocol' }),
    good('start: inputDelayTicks 4 (inputDelayForRtt максимум)', { ...START, inputDelayTicks: 4 }),
    ['start: inputDelayTicks 5 — проходит (граница драйвера 16, не 4)', decodeControl(JSON.stringify({ ...START, inputDelayTicks: 5 })) !== null],
  ]);
  allOf('P2 …id класса (LOW-8): pick и squad — только [a-z0-9_-] до 32 знаков (сырой текст в лобби исключён)', [
    ['pick scout', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'scout' })) !== null],
    ['pick scout-2_x', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'scout-2_x' })) !== null],
    ['pick Scout (заглавная)', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'Scout' })) === null],
    ['pick «разведчик»', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'разведчик' })) === null],
    ['pick с пробелом', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: 'scout ops' })) === null],
    ['pick <script>', decodeControl(JSON.stringify({ t: 'pick', v: V, from: 'c7', classId: '<script>' })) === null],
    ['start: squad из id классов', decodeControl(JSON.stringify(START)) !== null],
    ['start: squad с заглавной', decodeControl(JSON.stringify({ ...START, squad: ['Assault', 'scout'] })) === null],
    ['isClassId', isClassId('assault') && !isClassId('Assault') && !isClassId('a b')],
  ]);
  allOf('P2 …difficulty (SUMWOLF-300): данные сборки (isDifficultyId), не свободный текст — «deap» обязана упасть, не сыграть «Глубину»', [
    ['start: difficulty «eclipse» — разбирается', decodeControl(JSON.stringify({ ...START, difficulty: 'eclipse' })) !== null],
    ['start: difficulty «deap» (опечатка) → null', decodeControl(JSON.stringify({ ...START, difficulty: 'deap' })) === null],
    ['start: difficulty «Depth» (заглавная) → null', decodeControl(JSON.stringify({ ...START, difficulty: 'Depth' })) === null],
    ['start: difficulty числом → null', decodeControl(JSON.stringify({ ...START, difficulty: 3 })) === null],
    ['start: difficulty «Глубина» по-русски → null', decodeControl(JSON.stringify({ ...START, difficulty: 'Глубина' })) === null],
    ['start без difficulty (v3-форма) → null', decodeControl(JSON.stringify({ t: 'start', v: V, seed: 7, raidId: 'raid-main', squad: ['assault'], inputDelayTicks: 2 })) === null],
  ]);
  allOf('P3 лимиты декодера: текст ≤ 4096 ДО parse, ключей ≤ 7 сразу после', [
    ['длиннее 4096 знаков → null (до parse)', decodeControl(JSON.stringify(START) + ' '.repeat(CONTROL_TEXT_MAX)) === null],
    ['8 ключей → null', decodeControl(JSON.stringify({ t: 'pause', v: V, a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 })) === null],
    ['7 ключей (start с difficulty) → разбирается', decodeControl(JSON.stringify(START)) !== null],
    ['8 ключей у start → null', decodeControl(JSON.stringify({ ...START, extra: 1 })) === null],
  ]);
}

// ============================================================================
console.log('\n== R. Кадр провода и relay-словарь (ws-protocol) ==');
{
  const payload = new Uint8Array([1, 0, 0, 0, 7, 0, 0, 0, 0]); // MSG_INPUT, tick 7, 0 команд
  const frame = encodeFrame(ROUTE_ALL, payload);
  isTrue('R0 encodeFrame: route-байт впереди, payload без копии содержимого', frame instanceof Uint8Array && frame.length === payload.length + 1 && frame[0] === ROUTE_ALL && frame.subarray(1).every((b, i) => b === payload[i]));
  const back = decodeFrame(frame);
  equal('R0 decodeFrame → {route, payload}: payload — тот же вид', `${back?.route}/${back?.payload instanceof Uint8Array}/${back?.payload[0]}`, `${ROUTE_ALL}/true/1`);
  equal('R0 …decodeFrame принимает ArrayBuffer (binaryType = arraybuffer)', decodeFrame(frame.buffer.slice(0))?.route, ROUTE_ALL);
  allOf('R0 route: 0, 1..SQUAD_MAX и 255 допустимы; 6, 254, 256, −1, дробь — кадр не собирается', [
    ['1', encodeFrame(1, payload) !== null],
    [String(SQUAD_MAX), encodeFrame(SQUAD_MAX, payload) !== null],
    ['255', encodeFrame(ROUTE_CONN, payload) !== null],
    [`${SQUAD_MAX + 1}`, encodeFrame(SQUAD_MAX + 1, payload) === null],
    ['254', encodeFrame(254, payload) === null],
    ['256', encodeFrame(256, payload) === null],
    ['-1', encodeFrame(-1, payload) === null],
    ['1.5', encodeFrame(1.5, payload) === null],
    ['decodeFrame route 6 → null', decodeFrame(new Uint8Array([6, 1, 0])) === null],
    ['decodeFrame route 254 → null', decodeFrame(new Uint8Array([254, 1, 0])) === null],
  ]);
  allOf(`R0 FRAME_MAX = ${FRAME_MAX}: кадр 4096 байтов (route + 4095) — норма, 4097 — null; decodeFrame 1 байт → null`, [
    ['payload 4095', encodeFrame(0, new Uint8Array(FRAME_MAX - 1))?.length === FRAME_MAX],
    ['payload 4096', encodeFrame(0, new Uint8Array(FRAME_MAX)) === null],
    ['decodeFrame 1 байт', decodeFrame(new Uint8Array([0])) === null],
    ['decodeFrame 4097 байтов', decodeFrame(new Uint8Array(FRAME_MAX + 1)) === null],
    ['decodeFrame не байты', decodeFrame('x') === null],
    ['decodeFrame null', decodeFrame(null) === null],
  ]);
  allOf('R0 payloadKind: «{» → control, MSG_INPUT → input, MSG_TICK → tick, прочее → null', [
    ['control', payloadKind(new Uint8Array([0x7b])) === 'control'],
    ['input', payloadKind(new Uint8Array([1])) === 'input'],
    ['tick', payloadKind(new Uint8Array([2])) === 'tick'],
    ['0', payloadKind(new Uint8Array([0])) === null],
    ['пусто', payloadKind(new Uint8Array([])) === null],
  ]);

  const relaySamples = [
    { t: 'hello', v: V, to: 'c7' },
    { t: 'create', v: V, seats: 3 },
    { t: 'created', v: V, to: 'c7', room: ROOM, token: TOKEN },
    { t: 'host-claim', v: V, room: ROOM, token: TOKEN },
    { t: 'join', v: V, room: ROOM },
    { t: 'rejoin', v: V, room: ROOM, token: TOKEN, applied: -1 },
    { t: 'ping', v: V, nonce: 42 },
    { t: 'pong', v: V, nonce: 42 },
    { t: 'leave', v: V },
  ];
  equal('R1 decodeRelay: все 9 форм туда-обратно', relaySamples.filter((m) => deepEqual(decodeRelay(encodeRelay(m)), m)).length, 9);
  allOf('R2 decodeRelay строгий: границы и форма', [
    ['create seats 1 (не комната)', decodeRelay(JSON.stringify({ t: 'create', v: V, seats: 1 })) === null],
    [`create seats ${SQUAD_MAX + 1}`, decodeRelay(JSON.stringify({ t: 'create', v: V, seats: SQUAD_MAX + 1 })) === null],
    ['join room 5 знаков', decodeRelay(JSON.stringify({ t: 'join', v: V, room: 'ABCDE' })) === null],
    ['join room с «:»', decodeRelay(JSON.stringify({ t: 'join', v: V, room: 'ABCDEF:up:x' })) === null],
    ['ping nonce 2³¹', decodeRelay(JSON.stringify({ t: 'ping', v: V, nonce: 2 ** 31 })) === null],
    ['ping nonce −1', decodeRelay(JSON.stringify({ t: 'ping', v: V, nonce: -1 })) === null],
    ['rejoin applied −2', decodeRelay(JSON.stringify({ t: 'rejoin', v: V, room: ROOM, token: TOKEN, applied: -2 })) === null],
    ['host-claim token 16 hex заглавными — не hex', decodeRelay(JSON.stringify({ t: 'host-claim', v: V, room: ROOM, token: 'ABCDEF0123456789' })) === null],
    ['leave с from — не relay-форма', decodeRelay(JSON.stringify({ t: 'leave', v: V, from: 'c7' })) === null],
    ['create с 7 ключами', decodeRelay(JSON.stringify({ t: 'create', v: V, seats: 3, a: 1, b: 2, c: 3, d: 4, e: 5 })) === null],
    ['hello без to', decodeRelay(JSON.stringify({ t: 'hello', v: V })) === null],
  ]);

  // Обе формы join/rejoin/leave в одном потоке различаются полем.
  const asControl = (msg) => decodeFrameMessage(encodeMsgFrame(ROUTE_ALL, msg).subarray(1));
  allOf('R3 encodeMsgFrame/decodeFrameMessage: relay-форма и терминальная различаются полем', [
    ['join{room} → relay', asControl({ t: 'join', v: V, room: ROOM })?.t === 'join' && 'room' in asControl({ t: 'join', v: V, room: ROOM })],
    ['join{from} → control', 'from' in asControl({ t: 'join', v: V, from: 'c7' })],
    ['rejoin{room,token,applied} → relay', 'room' in asControl({ t: 'rejoin', v: V, room: ROOM, token: TOKEN, applied: 5 })],
    ['rejoin{from,token,applied} → control', 'from' in asControl({ t: 'rejoin', v: V, from: 'c7', token: TOKEN, applied: 5 })],
    ['leave{} → relay', deepEqual(asControl({ t: 'leave', v: V }), { t: 'leave', v: V })],
    ['leave{from} → control', deepEqual(asControl({ t: 'leave', v: V, from: 'c7' }), { t: 'leave', v: V, from: 'c7' })],
    ['welcome → control', asControl({ t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: TOKEN })?.seat === 1],
    ['created → relay', asControl({ t: 'created', v: V, to: 'c7', room: ROOM, token: TOKEN })?.room === ROOM],
  ]);
  allOf('R3 decodeFrameMessage: битый UTF-8, пусто, длиннее 4096 байтов, не байты → null', [
    ['битый UTF-8 (0xff в JSON)', decodeFrameMessage(new Uint8Array([0x7b, 0xff, 0x7d])) === null],
    ['пусто', decodeFrameMessage(new Uint8Array([])) === null],
    ['4097 байтов', decodeFrameMessage(new Uint8Array(CONTROL_TEXT_MAX + 1).fill(0x20)) === null],
    ['строка', decodeFrameMessage('{}') === null],
  ]);
  equal('R4 CLOSE: 4001 handshake, 4002 protocol, 4003 limit, 4004 hostLost, 4005 kick, 4006 supersede', `${CLOSE.HANDSHAKE}${CLOSE.PROTOCOL}${CLOSE.LIMIT}${CLOSE.HOST_LOST}${CLOSE.KICKED}${CLOSE.SUPERSEDED}`, '400140024003400440054006');
}

// ============================================================================
console.log('\n== D. Дрейф: константы бандла relay = константам бандла net ==');
{
  const R = relay.RELAY_PROTOCOL;
  equal('D0 версия, лимиты, код комнаты, период хеша, SQUAD_MAX — равны', `${R.PROTOCOL_VERSION}/${R.CONTROL_TEXT_MAX}/${R.CONTROL_KEYS_MAX}/${R.ROOM_CODE_LENGTH}/${R.ROOM_CODE_ALPHABET}/${R.HASH_EVERY_TICKS}/${R.SQUAD_MAX}`, `${PROTOCOL_VERSION}/${CONTROL_TEXT_MAX}/${CONTROL_KEYS_MAX}/${ROOM_CODE_LENGTH}/${ROOM_CODE_ALPHABET}/${HASH_EVERY_TICKS}/${SQUAD_MAX}`);
  equal('D0 кадр и коды закрытия — равны', `${R.FRAME_MAX}/${R.ROUTE_ALL}/${R.ROUTE_CONN}/${JSON.stringify(R.CLOSE)}`, `${FRAME_MAX}/${ROUTE_ALL}/${ROUTE_CONN}/${JSON.stringify(CLOSE)}`);
  isTrue('D0 …бандл relay экспортирует classifyFrame и RELAY_PROTOCOL (одна сборка с build:relay)', typeof relay.classifyFrame === 'function' && typeof relay.RELAY_PROTOCOL === 'object');

  // Матрица: кадр, который собирает КЛИЕНТ (бандл net), relay (бандл relay)
  // классифицирует по роли. Ожидания — из правил ws-protocol.ts.
  const cls = (role, bytes) => {
    const r = relay.classifyFrame(bytes, role);
    return r.ok ? r.incoming.kind + (r.incoming.kind === 'relay' ? `:${r.incoming.msg.t}` : '') : `drop:${r.reason}`;
  };
  const wire = (route, msg) => encodeMsgFrame(route, msg);
  const hostMsg = (m) => wire(ROUTE_ALL, m);
  const TICK_FRAME = encodeFrame(0, new Uint8Array([2, 0, 0, 0, 1, 3, 0, 0, 0, 0]));
  const INPUT_FRAME = encodeFrame(0, new Uint8Array([1, 0, 0, 0, 1, 0, 0, 0, 0]));
  const cases = [
    ['host: tick → tick', cls('host', TICK_FRAME), 'tick'],
    ['guest: tick → drop hostOnly', cls('guest', TICK_FRAME), 'drop:hostOnly'],
    ['guest: input → input', cls('guest', INPUT_FRAME), 'input'],
    ['host: input → drop guestOnly', cls('host', INPUT_FRAME), 'drop:guestOnly'],
    ['new: input → drop guestOnly', cls('new', INPUT_FRAME), 'drop:guestOnly'],
    ['host: welcome (ROUTE_CONN) → control', cls('host', wire(ROUTE_CONN, { t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: TOKEN })), 'control'],
    ['guest: welcome → drop hostOnly', cls('guest', hostMsg({ t: 'welcome', v: V, to: 'c7', seat: 1, seats: 3, token: TOKEN })), 'drop:hostOnly'],
    ['host: start → control', cls('host', hostMsg(START)), 'control'],
    ['host: pause/resume/seat/replay/desync/kick/reject → control', ['pause', 'resume'].every((t) => cls('host', hostMsg({ t, v: V })) === 'control') && cls('host', hostMsg({ t: 'seat', v: V, seat: 1, state: 'active' })) === 'control' && cls('host', hostMsg({ t: 'replay', v: V, to: 'c7', first: 0, last: 1 })) === 'control' && cls('host', hostMsg({ t: 'desync', v: V, to: 'c7' })) === 'control' && cls('host', hostMsg({ t: 'kick', v: V, seat: 1 })) === 'control' && cls('host', hostMsg({ t: 'reject', v: V, to: 'c7', reason: 'full' })) === 'control' ? 'control' : 'x', 'control'],
    ['host: pause по ROUTE_CONN без to → drop badText', cls('host', wire(ROUTE_CONN, { t: 'pause', v: V })), 'drop:badText'],
    ['host: pick → drop guestOnly', cls('host', hostMsg({ t: 'pick', v: V, from: 'c7', classId: 'scout' })), 'drop:guestOnly'],
    ['guest: pick с чужим from → control (relay перепишет from сокетом)', cls('guest', hostMsg({ t: 'pick', v: V, from: 'spoofed', classId: 'scout' })), 'control'],
    ['guest: pauseReq/hash → control', cls('guest', hostMsg({ t: 'pauseReq', v: V, from: 'x' })) === 'control' && cls('guest', hostMsg({ t: 'hash', v: V, from: 'x', tick: 120, h: 'deadbeef' })) === 'control' ? 'control' : 'x', 'control'],
    ['guest: join{from} (терминальная форма) → drop relayOnly', cls('guest', hostMsg({ t: 'join', v: V, from: 'victim' })), 'drop:relayOnly'],
    ['new: join{room} → relay:join', cls('new', hostMsg({ t: 'join', v: V, room: ROOM })), 'relay:join'],
    ['guest: join{room} (уже в комнате) → drop relayOnly', cls('guest', hostMsg({ t: 'join', v: V, room: ROOM })), 'drop:relayOnly'],
    ['new: rejoin{room,token,applied} → relay:rejoin', cls('new', hostMsg({ t: 'rejoin', v: V, room: ROOM, token: TOKEN, applied: 12 })), 'relay:rejoin'],
    ['new: create{seats} → relay:create', cls('new', hostMsg({ t: 'create', v: V, seats: 3 })), 'relay:create'],
    ['new: host-claim → relay:host-claim', cls('new', hostMsg({ t: 'host-claim', v: V, room: ROOM, token: TOKEN })), 'relay:host-claim'],
    ['host: host-claim (уже хост) → drop relayOnly', cls('host', hostMsg({ t: 'host-claim', v: V, room: ROOM, token: TOKEN })), 'drop:relayOnly'],
    ['host: ping → relay:ping', cls('host', hostMsg({ t: 'ping', v: V, nonce: 1 })), 'relay:ping'],
    ['guest: leave{} → relay:leave', cls('guest', hostMsg({ t: 'leave', v: V })), 'relay:leave'],
    ['new: leave{} → relay:leave', cls('new', hostMsg({ t: 'leave', v: V })), 'relay:leave'],
    ['new: hello/created/pong от клиента → drop relayOnly', ['hello', 'created', 'pong'].every((t) => cls('new', hostMsg(t === 'hello' ? { t, v: V, to: 'c7' } : t === 'pong' ? { t, v: V, nonce: 1 } : { t, v: V, to: 'c7', room: ROOM, token: TOKEN })) === 'drop:relayOnly') ? 'drop:relayOnly' : 'x', 'drop:relayOnly'],
    ['new: start от безкомнатного → drop hostOnly', cls('new', hostMsg(START)), 'drop:hostOnly'],
    ['любая роль: мусорный JSON → drop badText', ['host', 'guest', 'new'].every((role) => cls(role, wire(0, new TextEncoder().encode('{ "t": "x" }'))) === 'drop:badText') ? 'drop:badText' : 'x', 'drop:badText'],
    ['любая роль: текст-кадр не по протоколу (payload «x») → drop badType', cls('host', new Uint8Array([0, 0x78, 0x00])) === 'drop:badType' && cls('guest', new Uint8Array([0, 0x78, 0x00])) === 'drop:badType' ? 'drop:badType' : 'x', 'drop:badType'],
    ['любая роль: 1 байт / route 6 / не байты → drop badFrame', cls('host', new Uint8Array([0])) === 'drop:badFrame' && cls('host', new Uint8Array([6, 2, 0])) === 'drop:badFrame' && cls('guest', 'str') === 'drop:badFrame' ? 'drop:badFrame' : 'x', 'drop:badFrame'],
  ];
  const failed = cases.filter(([, got, want]) => got !== want).map(([l, got, want]) => `${l}: ${got} ≠ ${want}`);
  report(failed.length === 0, `D1 матрица клиент-кодировщик × relay-классификатор (${cases.length} случаев)`, failed.length ? failed.join('; ') : `${cases.length} совпало`);

  // from переписывается relay, не кодировщиком: поле гостя в кадре — то, что
  // написал гость; rooms.ts заменит его. Смоук relay-smoke проверяет на сокетах.
  const pick = cls('guest', hostMsg({ t: 'pick', v: V, from: 'spoofed', classId: 'scout' }));
  equal('D2 гость с полем from=spoofed проходит классификацию (перезапись from — в rooms.ts, смоук relay-smoke)', pick, 'control');
}

process.exitCode = summary() ? 1 : 0;
