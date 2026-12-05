/**
 * Смоук контура lockstep (SUMWOLF-158, ADR-0007 п. 7): node, без браузера.
 * Запуск: npm run test:net   (или node tests/net/lockstep-smoke.mjs)
 *
 * Схема сборки — tests/render/wiring-smoke.mjs: vite lib-бандл (src/net barrel,
 * настоящий Sim, карта Рейда) в tmp/net-smoke, смоук сам её собирает и грузит.
 *
 * Разделы (по коммитам задачи; каждый добавлялся вместе со своим поведением):
 *  - C — кодек: round-trip всех 13 видов, золотые байты (LE, f64le/i16le), пустой
 *    пакет, все отвержения → null без исключений, фазз 2 000 мутаций LCG —
 *    ни одного throw, encode(decode(x)) стабилен; управляющие JSON.
 *  - H — концентратор хоста (ManualClock).
 *  - D — драйвер тик-пакетов (фейк-sim).
 *  - L — контур: два инстанса на настоящем BroadcastChannel, 300 тиков,
 *    sha256 снапшотов равны; реплей журналом третьим Sim.
 *  - Гейт SUMWOLF-158 (регрессии по находкам reviewer): C8 — границы D в
 *    декодере = границы драйвера (LOW-1); D14 — некодируемый фронт очереди не
 *    топит сообщение (MEDIUM-2); H18 — наверстывание ≤ 3 и порог переякорки =
 *    дедлайн (LOW-3); H19 — повторный connect без дубля места (NIT-4);
 *    L8 — reject от хоста чужой версии доходит гостю (MEDIUM-1) и транспорт
 *    не теряет некодируемый ввод молча (MEDIUM-2).
 *  - Security-аудит SUMWOLF-158 (харднинг): C9 — лимиты control-сообщений
 *    (текст 4096, ключи 6, raidId 64, seed u32, charset nodeId) и граница
 *    angleDelta ±100 в кодировщике/декодере; D15 — драйвер отбрасывает
 *    angleDelta вне границы до отправки; L9 — charset кода комнаты/nodeId в
 *    конструкторах, двойной welcome/start (автомат гостя).
 *
 * Детерминизм: время — ManualClock, случайность — LCG (lib.mjs).
 */
import { ManualClock, allOf, bundle, deepEqual, equal, flush, hex, isTrue, lcg, randInt, report, sameBytes, snapshotHash, summary, throws } from './lib.mjs';

const { net, sim: simMod, raidmap } = await bundle();
const { Sim } = simMod;
const { createRaidMap } = raidmap;
const {
  ANGLE_DELTA_MAX,
  COMMAND_KINDS,
  COMMAND_KIND_CODES,
  COMMANDS_PER_SEAT_MAX,
  CONTROL_KEYS_MAX,
  CONTROL_TEXT_MAX,
  INPUT_DELAY_TICKS_MAX,
  NODE_ID_MAX,
  PROTOCOL_VERSION,
  RAID_ID_MAX,
  SEED_MAX,
  decodeControl,
  decodeInput,
  decodeTickPacket,
  encodeControl,
  encodeInput,
  encodeTickPacket,
  isEncodableCommand,
  isNodeId,
  HostHub,
  LockstepDriver,
  LocalRoomGuest,
  LocalRoomHost,
  createRoomCode,
} = net;
const ROOM_CHANNEL = (code) => `sumwolf:room:${code}`;
/** Фейк транспорта: записывает отправленное, пакеты вручную — слушателю. */
const fakeTransport = () => ({
  sent: [],
  listener: null,
  disposed: false,
  sendCommands(tick, commands) {
    this.sent.push({ tick, commands });
  },
  onTickPacket(listener) {
    this.listener = listener;
  },
  dispose() {
    this.disposed = true;
  },
  deliver(tick, commands = []) {
    this.listener({ tick, commands });
  },
});
/** Фейк sim: примененные команды и число тиков. */
const fakeSim = () => ({
  applied: [],
  updates: 0,
  apply(cmd) {
    this.applied.push(cmd);
  },
  update() {
    this.updates++;
  },
});
/** Строка команд: «место:вид[:значение]» по порядку. */
const shape = (commands) =>
  commands
    .map((c) => `${c.playerId ?? 0}:${c.kind}${c.dir !== undefined ? `:${c.dir}` : c.held !== undefined ? `:${c.held}` : c.slot !== undefined ? `:${c.slot}` : ''}`)
    .join(' ');
const TICK = 1000 / 60;

/** Все 13 видов команд, адресат — место 1; порядок — как в commands.ts. */
const ALL_KINDS = [
  { kind: 'move', dir: 1, playerId: 1 },
  { kind: 'turn', dir: -1, playerId: 1 },
  { kind: 'use', playerId: 1 },
  { kind: 'fire', playerId: 1 },
  { kind: 'switch', playerId: 1 },
  { kind: 'trigger', held: true, playerId: 1 },
  { kind: 'special', playerId: 1 },
  { kind: 'scheme', playerId: 1 },
  { kind: 'select', slot: 6, playerId: 1 },
  { kind: 'angleDelta', delta: 0.125, playerId: 1 },
  { kind: 'pitchDelta', delta: 37, playerId: 1 },
  { kind: 'pitchSet', pitch: -192, playerId: 1 },
  { kind: 'strafe', dir: -1, playerId: 1 },
];

// ============================================================================
console.log('\n== C. Кодек: protocol + codec ==');
{
  equal('C0 COMMAND_KINDS — порядок объединения Command (commands.ts)', COMMAND_KINDS.join(','), 'move,turn,use,fire,switch,trigger,special,scheme,select,angleDelta,pitchDelta,pitchSet,strafe');
  equal('C0 …коды = индексы (move 0, trigger 5, angleDelta 9; pitch — SUMWOLF-300: 10/11; strafe — SUMWOLF-312: 12, коды прежних видов не сдвигаются)', Object.entries(COMMAND_KIND_CODES).map(([k, v]) => `${k}=${v}`).join(','), 'move=0,turn=1,use=2,fire=3,switch=4,trigger=5,special=6,scheme=7,select=8,angleDelta=9,pitchDelta=10,pitchSet=11,strafe=12');
  equal('C0 …версия протокола и лимит (v5 — SUMWOLF-312: вид strafe; v4 — SUMWOLF-308: тег хеша state/3, канал fx; v3 — SUMWOLF-247/ADR-0008: слои высот; v2 — SUMWOLF-160: токен, pick, пауза, hash, rejoin)', `${PROTOCOL_VERSION}/${COMMANDS_PER_SEAT_MAX}`, '5/64');

  // Золотые байты — посчитаны руками по схеме (codec.ts, шапка).
  // Золотой пакет: тик 0x01020304, 3 места, 3 команды — move(место 1, dir 1),
  // angleDelta(место 1, 0.125 = 0x3FC0000000000000), trigger(место 0, зажат).
  const golden = encodeTickPacket({ tick: 0x01020304, commands: [ALL_KINDS[0], ALL_KINDS[9], { kind: 'trigger', held: true, playerId: 0 }] }, 3);
  equal('C1 тик-пакет: u8 тип=2 · u32le тик · u8 мест=3 · u32le команды=3 · команды (move i8, angleDelta f64le, trigger u8)', golden && hex(golden),
    '02 04 03 02 01 03 03 00 00 00 01 00 01 01 09 00 00 00 00 00 00 c0 3f 00 05 01');
  const empty = encodeTickPacket({ tick: 0, commands: [] }, 1);
  equal('C1 …пустой пакет: только заголовок, 10 байт', empty && hex(empty), '02 00 00 00 00 01 00 00 00 00');
  const inputGolden = encodeInput(7, [{ kind: 'select', slot: 6, playerId: 1 }, { kind: 'fire', playerId: 1 }], 3);
  equal('C1 сообщение ввода: u8 тип=1 · u32le тик · u32le команды · команды (select u8, fire 0 байт)', inputGolden && hex(inputGolden), '01 07 00 00 00 02 00 00 00 01 08 06 01 03');
}

{
  // Round-trip всех видов, три места, адресат у каждой команды.
  const bytes = encodeTickPacket({ tick: 4294967295, commands: ALL_KINDS }, 3);
  const back = bytes && decodeTickPacket(bytes, 3);
  isTrue('C2 round-trip тик-пакета: все 13 видов, u32-тик max, адресаты сохранены', back !== null && back.tick === 4294967295 && deepEqual(back.commands, ALL_KINDS), back ? `${bytes.length} байт` : 'null');
  const inBytes = encodeInput(123, ALL_KINDS, 3);
  const inBack = inBytes && decodeInput(inBytes, 3);
  isTrue('C2 round-trip сообщения ввода: все 13 видов', inBack !== null && inBack.tick === 123 && deepEqual(inBack.commands, ALL_KINDS));
  allOf('C2 …pitch (SUMWOLF-300, i16le единиц 1/256): целое в i16 — как есть; 0.5 и вне ±PITCH_DELTA_MAX — null', [
    ['pitchDelta 192 — принят', decodeTickPacket(encodeTickPacket({ tick: 1, commands: [{ kind: 'pitchDelta', delta: 192, playerId: 0 }] }, 1), 1) !== null],
    ['pitchDelta −32767 (край i16) — принят', decodeTickPacket(encodeTickPacket({ tick: 1, commands: [{ kind: 'pitchDelta', delta: -32767, playerId: 0 }] }, 1), 1) !== null],
    ['pitchDelta 32768 (вне i16) → null', decodeTickPacket(encodeTickPacket({ tick: 1, commands: [{ kind: 'pitchDelta', delta: 32768, playerId: 0 }] }, 1), 1) === null],
    ['pitchDelta 0.5 (нецелое) → null', decodeTickPacket(encodeTickPacket({ tick: 1, commands: [{ kind: 'pitchDelta', delta: 0.5, playerId: 0 }] }, 1), 1) === null],
    ['pitchSet 0 (нейтраль) — принят', decodeInput(encodeInput(1, [{ kind: 'pitchSet', pitch: 0, playerId: 0 }], 1), 1) !== null],
    ['pitchSet NaN → null', decodeInput(encodeInput(1, [{ kind: 'pitchSet', pitch: Number.NaN, playerId: 0 }], 1), 1) === null],
  ]);
  const noSeat = decodeTickPacket(encodeTickPacket({ tick: 1, commands: [{ kind: 'use' }] }, 2), 2);
  equal('C2 …команда без адресата кодируется местом 0 (playerId ?? 0)', noSeat && noSeat.commands[0].playerId, 0);
  // View-безопасность: пакет в середине большего буфера.
  const buf = new Uint8Array(bytes.length + 6);
  buf.set(bytes, 3);
  const view = new Uint8Array(buf.buffer, 3, bytes.length);
  isTrue('C2 …декод из подсмотра (byteOffset 3) — тот же пакет', deepEqual(decodeTickPacket(view, 3), back));
  // Числа как есть: типичные приращения мыши, −0, денормал, граница ±ANGLE_DELTA_MAX.
  // Вне границы (1e300, 123 и т. п.) — C9: с харденинга аудита 158 это не данные.
  const deltas = [0.0031, -0.0175, 99.456789012345, 5e-324, ANGLE_DELTA_MAX, -ANGLE_DELTA_MAX, -0];
  const rt = decodeTickPacket(encodeTickPacket({ tick: 1, commands: deltas.map((delta) => ({ kind: 'angleDelta', delta, playerId: 0 })) }, 1), 1);
  isTrue('C3 angleDelta переносится как есть (f64le, без квантования): 0.0031, −0.0175, 12 знаков, денормал, ±100, −0',
    rt !== null && rt.commands.every((c, i) => Object.is(c.delta, deltas[i])),
    rt ? rt.commands.map((c) => String(c.delta)).join(',') : 'null');
  equal('C3 …−0 сохраняет знак (байты f64le −0)', hex(encodeTickPacket({ tick: 0, commands: [{ kind: 'angleDelta', delta: -0 }] }, 1).subarray(12)), '00 00 00 00 00 00 00 80');
}

{
  // Все отвержения → null, без исключения. Каждая строка — свой слом.
  const good = encodeTickPacket({ tick: 5, commands: [{ kind: 'move', dir: 1, playerId: 1 }, { kind: 'angleDelta', delta: 0.5, playerId: 0 }, { kind: 'trigger', held: true, playerId: 0 }] }, 3);
  const withByte = (i, v) => { const b = good.slice(); b[i] = v; return b; };
  const tickCases = [
    ['пустой буфер', new Uint8Array(0)],
    ['короче заголовка (9 байт)', good.slice(0, 9)],
    ['не Uint8Array (ArrayBuffer)', good.buffer],
    ['не Uint8Array (массив)', Array.from(good)],
    ['тип 3', withByte(0, 3)],
    ['тип 1 (ввод вместо тик-пакета)', withByte(0, 1)],
    ['тип 0', withByte(0, 0)],
    ['мест = 0', withByte(5, 0)],
    ['мест = 6', withByte(5, 6)],
    ['мест ≠ ожидаемого (2 при 3)', withByte(5, 2)],
    ['число команд > мест × 64 (193)', (() => { const b = good.slice(); new DataView(b.buffer).setUint32(6, 193, true); return b; })()],
    ['число команд = 2^32−1', (() => { const b = good.slice(); new DataView(b.buffer).setUint32(6, 0xffffffff, true); return b; })()],
    ['playerId ≥ мест (3)', withByte(10, 3)],
    ['playerId 255', withByte(10, 255)],
    ['dir = 2', withByte(12, 2)],
    ['dir = −2', withByte(12, 0xfe)],
    ['held = 2', withByte(25, 2)],
    ['held = 255', withByte(25, 255)],
    ['kind = 10', withByte(11, 10)],
    ['kind = 255', withByte(11, 255)],
    ['NaN в delta', (() => { const b = good.slice(); new DataView(b.buffer).setFloat64(15, Number.NaN, true); return b; })()],
    ['+Inf в delta', (() => { const b = good.slice(); new DataView(b.buffer).setFloat64(15, Number.POSITIVE_INFINITY, true); return b; })()],
    ['−Inf в delta', (() => { const b = good.slice(); new DataView(b.buffer).setFloat64(15, Number.NEGATIVE_INFINITY, true); return b; })()],
    ['хвост: лишний байт', new Uint8Array([...good, 0])],
    ['обрезан payload trigger (25 из 26)', good.slice(0, good.length - 1)],
    ['обрезан payload angleDelta (22 из 26)', good.slice(0, 22)],
    ['обрезан заголовок второй команды (14 из 26)', good.slice(0, 14)],
    ['count=1, а в буфере 3 команды → хвост', (() => { const b = good.slice(); new DataView(b.buffer).setUint32(6, 1, true); return b; })()],
    ['select slot = 0', encodeInput(1, [{ kind: 'select', slot: 0, playerId: 1 }], 3)],
    ['select slot = 7', encodeInput(1, [{ kind: 'select', slot: 7, playerId: 1 }], 3)],
  ];
  const checks = tickCases.map(([name, bytes]) => [name, throws(() => decodeTickPacket(bytes, 3)) === null && decodeTickPacket(bytes, 3) === null]);
  allOf('C4 decodeTickPacket отвергает без исключения (null)', checks);
  // То же для сообщения ввода: заголовок 9 байт (0 тип, 1..4 тик, 5..8 команды), команда с 9 (seat, kind).
  const okIn = encodeInput(1, [{ kind: 'use', playerId: 1 }, { kind: 'angleDelta', delta: 0.5, playerId: 2 }], 3); // 9 + 2 + 10 = 21 байт
  equal('C4 …эталон ввода: 21 байт', okIn && okIn.length, 21);
  const withIn = (i, v) => { const b = okIn.slice(); b[i] = v; return b; };
  const inCases = [
    ['пустой', new Uint8Array(0)],
    ['короче заголовка (8)', okIn.slice(0, 8)],
    ['ArrayBuffer вместо Uint8Array', okIn.buffer],
    ['тип 2 (тик-пакет вместо ввода)', withIn(0, 2)],
    ['число команд > мест × 64 (193)', (() => { const b = okIn.slice(); new DataView(b.buffer).setUint32(5, 193, true); return b; })()],
    ['playerId ≥ мест (3)', withIn(9, 3)],
    ['kind 10', withIn(10, 10)],
    ['NaN во второй команде', (() => { const b = okIn.slice(); new DataView(b.buffer).setFloat64(13, Number.NaN, true); return b; })()],
    ['хвост: лишний байт', new Uint8Array([...okIn, 1])],
    ['обрезан payload angleDelta (20 из 21)', okIn.slice(0, 20)],
    ['count=1, а команд 2 → хвост', (() => { const b = okIn.slice(); new DataView(b.buffer).setUint32(5, 1, true); return b; })()],
  ];
  allOf('C4 decodeInput отвергает: null без исключения', inCases.map(([name, bytes]) => [name, throws(() => decodeInput(bytes, 3)) === null && decodeInput(bytes, 3) === null]));
  isTrue('C4 …эталон ввода декодится', deepEqual(decodeInput(okIn, 3), { tick: 1, commands: [{ kind: 'use', playerId: 1 }, { kind: 'angleDelta', delta: 0.5, playerId: 2 }] }));
  allOf('C4 …ожидаемый размер Отряда вне 1..5 — null даже для верных байтов', [
    ['seats 0', decodeTickPacket(good, 0) === null],
    ['seats 6', decodeTickPacket(good, 6) === null],
    ['seats 1.5', decodeTickPacket(good, 1.5) === null],
    ['decodeInput seats 0', decodeInput(encodeInput(1, [], 3), 0) === null],
  ]);
  // select slot вне 1..6 через декодер: собираем вручную (кодировщик такое не выпустит).
  const slotPacket = (slot) => { const b = encodeTickPacket({ tick: 1, commands: [{ kind: 'select', slot: 1, playerId: 1 }] }, 3); b[12] = slot; return b; };
  allOf('C4 …select slot 0 / 7 вручную', [['slot 0', decodeTickPacket(slotPacket(0), 3) === null], ['slot 7', decodeTickPacket(slotPacket(7), 3) === null], ['slot 1 — принят', decodeTickPacket(slotPacket(1), 3) !== null]]);

  // Кодировщик столь же строгий.
  const packet = (commands, seats = 3, tick = 1) => encodeTickPacket({ tick, commands }, seats);
  const encCases = [
    ['seats 0', packet([], 0)],
    ['seats 6', packet([], 6)],
    ['seats 1.5', packet([], 1.5)],
    ['tick −1', packet([], 3, -1)],
    ['tick 1.5', packet([], 3, 1.5)],
    ['tick 2^32', packet([], 3, 4294967296)],
    ['tick NaN', packet([], 3, Number.NaN)],
    ['команды — не массив', encodeTickPacket({ tick: 1, commands: null }, 3)],
    ['пакет null', encodeTickPacket(null, 3)],
    ['dir 2', packet([{ kind: 'move', dir: 2, playerId: 1 }])],
    ['held = 1 (число)', packet([{ kind: 'trigger', held: 1, playerId: 1 }])],
    ['slot 0', packet([{ kind: 'select', slot: 0, playerId: 1 }])],
    ['slot 1.5', packet([{ kind: 'select', slot: 1.5, playerId: 1 }])],
    ['NaN', packet([{ kind: 'angleDelta', delta: Number.NaN, playerId: 1 }])],
    ['+Inf', packet([{ kind: 'angleDelta', delta: Number.POSITIVE_INFINITY, playerId: 1 }])],
    ['неизвестный kind', packet([{ kind: 'reload', playerId: 1 }])],
    ['нет kind', packet([{ playerId: 1 }])],
    ['playerId = мест', packet([{ kind: 'use', playerId: 3 }])],
    ['playerId −1', packet([{ kind: 'use', playerId: -1 }])],
    ['playerId 1.5', packet([{ kind: 'use', playerId: 1.5 }])],
    ['65 команд одного места', packet(Array.from({ length: 65 }, () => ({ kind: 'use', playerId: 1 })))],
    ['undefined в списке', packet([undefined])],
  ];
  allOf('C5 encodeTickPacket не кодирует недопустимое (null)', encCases.map(([name, v]) => [name, v === null]));
  allOf('C5 encodeInput столь же строгий', [
    ['seats 0', encodeInput(1, [], 0) === null],
    ['tick −1', encodeInput(-1, [], 3) === null],
    ['65 команд места', encodeInput(1, Array.from({ length: 65 }, () => ({ kind: 'fire', playerId: 2 })), 3) === null],
    ['64 команды места — принят', encodeInput(1, Array.from({ length: 64 }, () => ({ kind: 'fire', playerId: 2 })), 3) !== null],
    ['playerId вне Отряда', encodeInput(1, [{ kind: 'fire', playerId: 3 }], 3) === null],
  ]);
  equal('C5 …64 на место × 3 места = 192 команды — принят (заголовок + 192 × 2 байта)', packet(Array.from({ length: 192 }, (_, i) => ({ kind: 'use', playerId: i % 3 })))?.length, 10 + 192 * 2);
  equal('C5 …65-я команда места при 192 у других — null', packet([...Array.from({ length: 64 }, () => ({ kind: 'use', playerId: 0 })), ...Array.from({ length: 64 }, () => ({ kind: 'use', playerId: 1 })), ...Array.from({ length: 65 }, () => ({ kind: 'use', playerId: 2 }))]) === null, true);
}

{
  // Фазз: 2 000 мутаций детерминированным LCG. Ни одного throw; принятый пакет
  // кодируется обратно в те же байты (каноничность декодера).
  const next = lcg(20261129);
  const seeds = [
    encodeTickPacket({ tick: 4321, commands: [ALL_KINDS[0], ALL_KINDS[9], { kind: 'trigger', held: false, playerId: 2 }, { kind: 'select', slot: 3, playerId: 0 }] }, 3),
    encodeTickPacket({ tick: 0, commands: [] }, 3),
    encodeInput(99, [{ kind: 'move', dir: -1, playerId: 2 }, { kind: 'angleDelta', delta: -2.5e-9, playerId: 0 }], 3),
  ];
  const mutate = (b) => {
    const op = randInt(next, 7);
    const out = b.slice();
    if (op === 0) { const i = randInt(next, out.length); out[i] ^= 1 << randInt(next, 8); return out; } // бит
    if (op === 1) { const i = randInt(next, out.length); out[i] = randInt(next, 256); return out; } // байт
    if (op === 2) return out.slice(0, Math.max(0, out.length - 1 - randInt(next, 3))); // обрезать
    if (op === 3) return new Uint8Array([...out, ...Array.from({ length: 1 + randInt(next, 3) }, () => randInt(next, 256))]); // хвост
    if (op === 4) { const i = randInt(next, out.length); return new Uint8Array([...out.slice(0, i), ...out.slice(i + 1)]); } // удалить
    if (op === 5) { const i = randInt(next, out.length + 1); return new Uint8Array([...out.slice(0, i), randInt(next, 256), ...out.slice(i)]); } // вставить
    return new Uint8Array(Array.from({ length: randInt(next, 40) }, () => randInt(next, 256))); // мусор
  };
  let thrown = 0;
  let accepted = 0;
  let rejected = 0;
  let unstable = 0;
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const isInput = i % 2 === 1;
    const base = seeds[(i >> 1) % seeds.length];
    const m = mutate(base);
    const decode = isInput ? decodeInput : decodeTickPacket;
    const encode = isInput ? (v) => encodeInput(v.tick, v.commands, 3) : (v) => encodeTickPacket(v, 3);
    let decoded;
    try {
      decoded = decode(m, 3);
    } catch (e) {
      thrown++;
      continue;
    }
    if (decoded === null) rejected++;
    else {
      accepted++;
      if (!sameBytes(encode(decoded), m)) unstable++;
    }
  }
  equal(`C6 фазз ${N} мутаций (LCG, сид 20261129): ни одного throw`, thrown, 0);
  equal('C6 …принятые пакеты кодируются обратно в те же байты (encode(decode(x)) = x)', unstable, 0);
  isTrue('C6 …фазз покрыл оба пути: и отвержения, и приёмы', accepted > 50 && rejected > 500, `принято ${accepted}, отвергнуто ${rejected}`);
  const againA = lcg(7);
  const againB = lcg(7);
  const againC = lcg(8);
  isTrue('C6 …ГПСЧ смоука детерминирован: тот же сид — та же последовательность, другой сид — другая',
    [againA(), againA(), againA(), againA()].join() === [againB(), againB(), againB(), againB()].join() && againA() !== againC());
}

{
  // Управляющие JSON: round-trip всех шести типов, строгий декодер.
  const msgs = [
    { t: 'join', v: PROTOCOL_VERSION, from: 'node-guest-7' },
    { t: 'welcome', v: PROTOCOL_VERSION, to: 'node-guest-7', seat: 2, seats: 3, token: '0123456789abcdef' },
    { t: 'reject', v: PROTOCOL_VERSION, to: 'node-guest-7', reason: 'full' },
    { t: 'start', v: PROTOCOL_VERSION, seed: 20261126, raidId: 'raid-main', squad: ['scout', 'soldier'], inputDelayTicks: 2, difficulty: 'depth' },
    { t: 'seat', v: PROTOCOL_VERSION, seat: 1, state: 'lagging' },
    { t: 'leave', v: PROTOCOL_VERSION, from: 'node-guest-7' },
  ];
  const checks = msgs.map((m) => [m.t, deepEqual(decodeControl(encodeControl(m)), m) && encodeControl(decodeControl(encodeControl(m))) === encodeControl(m)]);
  allOf('C7 encodeControl/decodeControl: round-trip шести типов (объект и текст)', checks);
  equal('C7 …ключи в тексте: t, v (5 — SUMWOLF-312), затем поля', encodeControl(msgs[0]), '{"t":"join","v":5,"from":"node-guest-7"}');
  equal('C7 …start с squad из одного класса (Отряд из одного) декодится', decodeControl(encodeControl({ ...msgs[3], squad: ['scout'] }))?.squad.length, 1);
  isTrue('C7 …join с чужой версией декодится (политика версий — у комнаты)', decodeControl('{"t":"join","v":7,"from":"x"}') !== null);
  const bad = [
    'не JSON', '', '[]', 'null', '"join"', '42', '{}', '{"t":"reload"}',
    '{"t":"join"}', '{"t":"join","v":1}', '{"t":"join","from":"x"}', '{"t":"join","v":1,"from":""}', '{"t":"join","v":1,"from":7}',
    '{"t":"join","v":"1","from":"x"}', '{"t":"join","v":-1,"from":"x"}', '{"t":"join","v":1.5,"from":"x"}',
    '{"t":"join","v":1,"from":"x","extra":1}',
    '{"t":"welcome","v":1,"to":"x","seat":2,"seats":2,"token":"0123456789abcdef"}', '{"t":"welcome","v":1,"to":"x","seat":5,"seats":5,"token":"0123456789abcdef"}', '{"t":"welcome","v":1,"to":"x","seat":0,"seats":0,"token":"0123456789abcdef"}',
    '{"t":"welcome","v":1,"to":"x","seat":0,"seats":6,"token":"0123456789abcdef"}', '{"t":"welcome","v":1,"to":"x","seat":0,"seats":5.5,"token":"0123456789abcdef"}', '{"t":"welcome","v":1,"seat":0,"seats":5,"token":"0123456789abcdef"}',
    // v2 (SUMWOLF-160): welcome без token — форма v1, декодером v ≥ 2 не разбирается; токен — ровно 16 hex.
    '{"t":"welcome","v":3,"to":"x","seat":1,"seats":3}', '{"t":"welcome","v":3,"to":"x","seat":1,"seats":3,"token":"0123456789abcde"}', '{"t":"welcome","v":3,"to":"x","seat":1,"seats":3,"token":"0123456789ABCDEF"}',
    '{"t":"rejoin","v":3,"from":"x","token":"0123456789abcdef","applied":-2}', '{"t":"rejoin","v":3,"from":"x","token":"0123456789abcdef"}',
    '{"t":"replay","v":3,"to":"x","first":5,"last":4}', '{"t":"desync","v":3}', '{"t":"kick","v":3,"seat":5}', '{"t":"pause","v":3,"from":"x"}',
    '{"t":"hash","v":3,"from":"x","tick":120}', '{"t":"hash","v":3,"from":"x","tick":120,"h":"deadbee"}', '{"t":"pick","v":3,"from":"x","classId":""}', '{"t":"reject","v":3,"to":"x","reason":"ban"}',
    '{"t":"reject","v":1,"to":"x","reason":"xx"}', '{"t":"reject","v":1,"to":"x"}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":["a","b","c","d","e","f"],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":["a",5],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[""],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":-1,"raidId":"r","squad":[],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1.5,"raidId":"r","squad":[],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"","squad":[],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":"a","inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[1],"inputDelayTicks":2}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[],"inputDelayTicks":99}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[],"inputDelayTicks":-1}',
    '{"t":"start","v":1,"seed":1,"raidId":"r","squad":[]}',
    '{"t":"seat","v":1,"seat":1,"state":"xx"}', '{"t":"seat","v":1,"seat":5,"state":"active"}', '{"t":"seat","v":1,"state":"active"}',
    '{"t":"leave","v":1}',
  ];
  const badChecks = bad.map((text) => [text.slice(0, 60), throws(() => decodeControl(text)) === null && decodeControl(text) === null]);
  allOf(`C7 decodeControl строгий: ${bad.length} сломов → null без исключения`, badChecks);
  isTrue('C7 …не-строка на входе → null', decodeControl(null) === null && decodeControl(undefined) === null && decodeControl(7) === null);
}
{
  // Гейт 158 (LOW-1): границы inputDelayTicks в декодере = границы драйвера, одна
  // константа INPUT_DELAY_TICKS_MAX (protocol.ts). Раньше декодер пускал 0, а
  // конструктор драйвера гостя бросал внутри onmessage.
  const start = (d) => `{"t":"start","v":1,"seed":1,"raidId":"r","squad":["a"],"inputDelayTicks":${d},"difficulty":"depth"}`;
  equal('C8 …граница D одна для декодера и драйвера: INPUT_DELAY_TICKS_MAX из protocol.ts', INPUT_DELAY_TICKS_MAX, 16);
  allOf('C8 …start.inputDelayTicks: 0 и 17 отвергнуты, 1 и 16 приняты', [
    ['0 → null', decodeControl(start(0)) === null],
    ['1 → принят', decodeControl(start(1)) !== null],
    ['16 → принят', decodeControl(start(16)) !== null],
    ['17 → null', decodeControl(start(17)) === null],
  ]);
  const t8 = fakeTransport();
  const agree = Array.from({ length: 18 }, (_, d) => d).every((d) => {
    const decoded = decodeControl(start(d)) !== null;
    const built = throws(() => new LockstepDriver({ transport: t8, sim: fakeSim(), inputDelayTicks: d })) === null;
    return decoded === built;
  });
  isTrue('C8 …для каждого D 0..17 декодер принимает ровно то, что собирает драйвер', agree);
}
{
  // Security-аудит 158 (F3/F4/B): decodeControl — DoS через JSON. 8 МБ мусора —
  // 26 мс main thread, 2 М лишних ключей — 1.1 с (Object.keys + sort). Лимиты:
  // текст ≤ CONTROL_TEXT_MAX ДО parse; ≤ CONTROL_KEYS_MAX ключей сразу после;
  // raidId ≤ RAID_ID_MAX; seed — u32 (makeRng делает >>> 0).
  const startObj = (over = {}) => ({ t: 'start', v: 1, seed: 1, raidId: 'r', squad: ['a'], inputDelayTicks: 2, difficulty: 'depth', ...over });
  const joinText = encodeControl({ t: 'join', v: 1, from: 'x' });
  /** Валидный join, добитый пробелами внутри объекта до длины total знаков. */
  const padded = (total) => `${joinText.slice(0, -1)}${' '.repeat(total - joinText.length)}}`;
  const msOf = (fn) => { const t0 = process.hrtime.bigint(); const r = fn(); return [r, Number(process.hrtime.bigint() - t0) / 1e6]; };
  equal('C9 …константы лимитов control-сообщений: текст 4096, ключи 7 (difficulty — седьмой ключ start, SUMWOLF-300), raidId 64, seed u32, nodeId 64, angleDelta 100',
    `${CONTROL_TEXT_MAX}/${CONTROL_KEYS_MAX}/${RAID_ID_MAX}/${SEED_MAX}/${NODE_ID_MAX}/${ANGLE_DELTA_MAX}`, '4096/7/64/4294967295/64/100');
  equal('C9 …текст ровно CONTROL_TEXT_MAX знаков (join, добит пробелами в JSON) — принят', decodeControl(padded(CONTROL_TEXT_MAX))?.t, 'join');
  const big = msOf(() => decodeControl('x'.repeat(8 * 1024 * 1024)));
  allOf('C9 …текст длиннее CONTROL_TEXT_MAX → null ДО JSON.parse (8 МБ мусора не парсится)', [
    ['4097 знаков (добито пробелами)', decodeControl(padded(CONTROL_TEXT_MAX + 1)) === null],
    [`8 МБ мусора — null без исключения за ${big[1].toFixed(3)} мс (до правки JSON.parse брал ~26 мс)`, big[0] === null && big[1] < 50],
  ]);
  isTrue('C9 …8 ключей → null сразу после parse (до sort), 7 (start с difficulty) — норма', decodeControl('{"t":"join","v":1,"from":"x","a":1,"b":2,"c":3,"d":4}') === null && decodeControl(encodeControl(startObj())) !== null);
  const manyKeys = `{"t":"join","v":1,"from":"x",${Array.from({ length: 200_000 }, (_, i) => `"k${i}":1`).join(',')}}`;
  const many = msOf(() => decodeControl(manyKeys));
  isTrue(`C9 …200k лишних ключей (2.4 МБ) — null за ${many[1].toFixed(3)} мс: лимит текста/ключей до Object.keys + sort`, many[0] === null && many[1] < 50);
  allOf('C9 …поля start в границах: raidId ≤ 64, seed — u32', [
    ['raidId 64 знака — принят', decodeControl(encodeControl(startObj({ raidId: 'r'.repeat(RAID_ID_MAX) }))) !== null],
    ['raidId 65 знаков → null', decodeControl(encodeControl(startObj({ raidId: 'r'.repeat(RAID_ID_MAX + 1) }))) === null],
    ['seed 0 — принят', decodeControl(encodeControl(startObj({ seed: 0 })))?.seed === 0],
    ['seed 2^32−1 — принят', decodeControl(encodeControl(startObj({ seed: SEED_MAX })))?.seed === SEED_MAX],
    ['seed 2^32 → null', decodeControl(encodeControl(startObj({ seed: SEED_MAX + 1 }))) === null],
    ['seed −1 → null', decodeControl(encodeControl(startObj({ seed: -1 }))) === null],
    ['seed 1.5 → null', decodeControl(encodeControl(startObj({ seed: 1.5 }))) === null],
  ]);
  allOf('C9 …charset идентификаторов (C5/F5): nodeId — 1..64 знака [A-Za-z0-9_-], иначе join/leave/welcome/reject → null', [
    ['join с LF в from → null', decodeControl('{"t":"join","v":1,"from":"a\\nb"}') === null],
    ['join с TAB в from → null', decodeControl('{"t":"join","v":1,"from":"a\\tb"}') === null],
    ['join с NUL в from → null', decodeControl('{"t":"join","v":1,"from":"a\\u0000b"}') === null],
    ['join с «:» в from → null', decodeControl('{"t":"join","v":1,"from":"ABCD:up:victim"}') === null],
    ['join с пробелом в from → null', decodeControl('{"t":"join","v":1,"from":"a b"}') === null],
    ['from 65 знаков → null', decodeControl(encodeControl({ t: 'join', v: 1, from: 'a'.repeat(NODE_ID_MAX + 1) })) === null],
    ['welcome с «:» в to → null', decodeControl('{"t":"welcome","v":1,"to":"a:b","seat":1,"seats":2}') === null],
    ['reject с LF в to → null', decodeControl('{"t":"reject","v":99,"to":"a\\nb","reason":"full"}') === null],
    ['leave с «:» в from → null', decodeControl('{"t":"leave","v":1,"from":"a:b"}') === null],
    ['isNodeId: hex-16, «host-tab», «a_b-9» — да; «», «:», LF — нет', isNodeId('0123456789abcdef') && isNodeId('host-tab') && isNodeId('a_b-9') && !isNodeId('') && !isNodeId('a:b') && !isNodeId('a\nb')],
    ['from 64 знака — принят', decodeControl(encodeControl({ t: 'join', v: 1, from: 'a'.repeat(NODE_ID_MAX) }))?.from?.length === NODE_ID_MAX],
  ]);
  allOf('C9 …angleDelta вне ±ANGLE_DELTA_MAX (A): кодировщик — null, isEncodableCommand — false, декодер — null', [
    ['1e300: encodeTickPacket null', encodeTickPacket({ tick: 1, commands: [{ kind: 'angleDelta', delta: 1e300, playerId: 0 }] }, 1) === null],
    ['Number.MAX_VALUE: encodeInput null', encodeInput(1, [{ kind: 'angleDelta', delta: Number.MAX_VALUE, playerId: 0 }], 1) === null],
    ['100.5: encodeTickPacket null', encodeTickPacket({ tick: 1, commands: [{ kind: 'angleDelta', delta: 100.5, playerId: 0 }] }, 1) === null],
    ['−101: encodeInput null', encodeInput(1, [{ kind: 'angleDelta', delta: -101, playerId: 0 }], 1) === null],
    ['NaN / ±Inf: isEncodableCommand false', !isEncodableCommand({ kind: 'angleDelta', delta: Number.NaN }, 1) && !isEncodableCommand({ kind: 'angleDelta', delta: Number.POSITIVE_INFINITY }, 1) && !isEncodableCommand({ kind: 'angleDelta', delta: Number.NEGATIVE_INFINITY }, 1)],
    ['1e300 / 100.5 / −101: isEncodableCommand false', !isEncodableCommand({ kind: 'angleDelta', delta: 1e300 }, 1) && !isEncodableCommand({ kind: 'angleDelta', delta: 100.5 }, 1) && !isEncodableCommand({ kind: 'angleDelta', delta: -101 }, 1)],
    ['±100: isEncodableCommand true', isEncodableCommand({ kind: 'angleDelta', delta: ANGLE_DELTA_MAX }, 1) && isEncodableCommand({ kind: 'angleDelta', delta: -ANGLE_DELTA_MAX }, 1)],
    ['декодер: delta 1e300 в байтах → пакет null', (() => { const b = encodeTickPacket({ tick: 1, commands: [{ kind: 'angleDelta', delta: 1, playerId: 0 }] }, 1); new DataView(b.buffer).setFloat64(12, 1e300, true); return decodeTickPacket(b, 1) === null; })()],
    ['декодер: delta −101 в байтах → сообщение null', (() => { const b = encodeInput(1, [{ kind: 'angleDelta', delta: 1, playerId: 0 }], 1); new DataView(b.buffer).setFloat64(11, -101, true); return decodeInput(b, 1) === null; })()],
    ['декодер: delta ровно 100 — принят', (() => { const b = encodeTickPacket({ tick: 1, commands: [{ kind: 'angleDelta', delta: 1, playerId: 0 }] }, 1); new DataView(b.buffer).setFloat64(12, 100, true); return decodeTickPacket(b, 1)?.commands[0]?.delta === 100; })()],
  ]);
}

// ============================================================================
console.log('\n== H. Концентратор хоста (ManualClock) ==');
{
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 3, clock, lateGraceMs: 50, disconnectMs: 5000 });
  const packets = [];
  const events = [];
  hub.onTickPacket((p) => packets.push(p));
  hub.onSeatState((seat, state) => events.push(`${seat}:${state}`));
  /** Продвинуть часы на ms и опросить концентратор: сколько пакетов выпущено. */
  const step = (ms = TICK) => {
    clock.advance(ms);
    return hub.poll();
  };
  /** Команда места — для читаемости потока. */
  const cmd = (playerId, kind, extra = {}) => ({ kind, playerId, ...extra });
  const NEUTRAL = (seat) => [cmd(seat, 'move', { dir: 0 }), cmd(seat, 'strafe', { dir: 0 }), cmd(seat, 'turn', { dir: 0 }), cmd(seat, 'trigger', { held: false })];
  clock.set(1000);
  hub.connect(1, [1]);
  hub.connect(2, [2]);
  hub.start();

  equal('H1 сразу после start: пакетов нет, emittedTick = −1', `${hub.poll()}/${hub.emittedTick}`, '0/-1');
  hub.sendCommands(0, [{ kind: 'move', dir: 1 }]); // место 0 — хост (playerId нет → 0)
  hub.onInput(1, 0, [cmd(1, 'turn', { dir: 1 })]);
  hub.onInput(2, 0, [cmd(2, 'trigger', { held: true })]);
  equal('H1 …все места прислали ввод, но TICK_MS не прошёл — пакет не выпущен', hub.poll(), 0);
  equal('H2 все места готовы и время пришло — ровно один пакет', step(), 1);
  equal('H2 …emittedTick = 0', hub.emittedTick, 0);
  equal('H2 …пакет тика 0: команды по возрастанию места (0, 1, 2)', JSON.stringify(packets[0]),
    JSON.stringify({ tick: 0, commands: [{ kind: 'move', dir: 1 }, cmd(1, 'turn', { dir: 1 }), cmd(2, 'trigger', { held: true })] }));
  isTrue('H2 …журнал: packetBytesAt(0) — код того же пакета', sameBytes(hub.packetBytesAt(0), encodeTickPacket(packets[0], 3)) && deepEqual(decodeTickPacket(hub.packetBytesAt(0), 3), decodeTickPacket(encodeTickPacket(packets[0], 3), 3)));
  equal('H2 …повторный poll в то же время — ничего (расписание 60 Гц)', hub.poll(), 0);

  // Порядок: хост вводит ПОСЛЕ гостей — всё равно место 0 первым; внутри места — порядок прихода.
  hub.onInput(2, 1, [cmd(2, 'use')]);
  hub.onInput(1, 1, [cmd(1, 'fire')]);
  hub.onInput(1, 1, [cmd(1, 'switch')]);
  step();
  hub.sendCommands(1, [{ kind: 'select', slot: 2 }]);
  equal('H3 пакет выпущен в срок, хотя хост ввёл последним', hub.poll(), 1);
  equal('H3 …место 0 первым; внутри места — порядок прихода', packets[1].commands.map((c) => `${c.playerId ?? 0}:${c.kind}`).join(' '), '0:select 1:fire 1:switch 2:use');
  equal('H3 …слушатель пакета вызван один раз на пакет', packets.length, 2);
  equal('H3 …состояния мест до пропусков — все active, событий нет', `${hub.seatState(0)}${hub.seatState(1)}${hub.seatState(2)} / ${events.join(',')}`, 'activeactiveactive / ');

  // Отсутствующее место: нейтрализация — только по дедлайну, не сразу.
  hub.sendCommands(2, [{ kind: 'move', dir: 1 }]);
  hub.onInput(1, 2, [cmd(1, 'move', { dir: -1 })]); // место 2 молчит
  equal('H4 месту нет ввода: в срок и за 49 мс grace пакет не выпущен (ждём всех)', `${step()}/${step(49)}`, '0/0');
  equal('H4 …по дедлайну (TICK_MS + 50 мс) пакет выпущен', step(1), 1);
  equal('H4 …месту 2 подставлена нейтрализация (move 0, turn 0, trigger false)', shape(packets[2].commands.filter((c) => c.playerId === 2)), shape(NEUTRAL(2)));
  equal('H4 …место 2 — lagging, событие ушло один раз', `${hub.seatState(2)} / ${events.join(',')}`, 'lagging / 2:lagging');
  hub.sendCommands(3, [{ kind: 'move', dir: 1 }]);
  hub.onInput(1, 3, [cmd(1, 'move', { dir: -1 })]);
  equal('H4 …второй тик подряд без ввода: полный цикл «срок → дедлайн», пакет один', `${step()}/${step(50)}`, '0/1');
  equal('H4 …событие lagging не дублируется', events.join(','), '2:lagging');
  hub.onInput(2, 4, [cmd(2, 'move', { dir: 1 })]);
  equal('H5 ввод от подтормаживающего места — сразу active + событие', `${hub.seatState(2)} / ${events.join(',')}`, 'active / 2:lagging,2:active');
  hub.sendCommands(4, [{ kind: 'move', dir: 1 }]);
  hub.onInput(1, 4, [cmd(1, 'move', { dir: -1 })]);
  equal('H5 …все места снова вводят — пакет в срок (после дедлайна у места было полное окно grace)', step(), 1);

  // Отбраковка входа.
  const before = { ...hub.stats };
  hub.onInput(1, 1, [cmd(1, 'use')]); // тик 1 ≤ выпущенного
  hub.sendCommands(3, [{ kind: 'use' }]); // хост тоже опоздал
  equal('H6 опоздавший ввод (tick ≤ emittedTick) — целиком, посчитан по сообщению', hub.stats.lateInputs - before.lateInputs, 2);
  equal('H6 …выпущено 5 тиков (0..4)', hub.emittedTick, 4);
  hub.onInput(1, hub.emittedTick + 8, [cmd(1, 'use'), cmd(1, 'fire')]); // край окна — принято
  hub.onInput(1, hub.emittedTick + 9, [cmd(1, 'use'), cmd(1, 'fire')]); // дальше maxAhead — всё сообщение
  equal('H6 …за maxAheadTicks (8): сообщение отброшено, его команды посчитаны', hub.stats.droppedOverflow - before.droppedOverflow, 2);
  hub.onInput(2, 5, Array.from({ length: 65 }, () => cmd(2, 'fire')));
  hub.sendCommands(5, [{ kind: 'move', dir: 1 }]);
  hub.onInput(1, 5, [cmd(1, 'move', { dir: -1 })]);
  equal('H7 65 команд места за тик: пакет в срок', step(), 1);
  equal('H7 …принято 64 команды места 2, хвост отброшен (по команде)', `${packets[5].commands.filter((c) => c.playerId === 2).length} / ${hub.stats.droppedOverflow - before.droppedOverflow - 2}`, '64 / 1');
  hub.onInput(1, 6, [cmd(0, 'use'), cmd(2, 'use')]); // чужие места
  hub.sendCommands(6, [{ kind: 'move', dir: 7 }, { kind: 'angleDelta', delta: Number.NaN }, { kind: 'reload' }, null, { kind: 'move', dir: 1 }]);
  hub.onInput(99, 6, [cmd(1, 'use')]); // незарегистрированное подключение — всё отброшено
  hub.onInput(2, 6, [cmd(2, 'move', { dir: 1 })]);
  equal('H8 чужие места (playerId ∉ мест подключения) — отброшены командой, посчитаны', hub.stats.droppedForeignSeat - before.droppedForeignSeat, 2);
  equal('H8 …некодируемые команды (dir 7, NaN, чужой вид, null) — отброшены, посчитаны', hub.stats.droppedInvalid - before.droppedInvalid, 4);
  equal('H8 …место 1 без единой команды: дедлайн, нейтрализация, lagging', `${step()}/${step(50)}`, '0/1');
  equal('H8 …в пакете у хоста только верная команда, у места 1 — нейтрализация, у места 2 — своя', shape(packets[6].commands), `0:move:1 ${shape(NEUTRAL(1))} 2:move:1`);

  // disconnect(conn): ввод игнорируется, место остаётся в Отряде с нейтрализацией.
  hub.disconnect(1);
  const statsBefore = { ...hub.stats };
  hub.onInput(1, 7, [cmd(1, 'use')]);
  hub.sendCommands(7, [{ kind: 'move', dir: 1 }]);
  hub.onInput(2, 7, [cmd(2, 'move', { dir: 1 })]);
  equal('H9 disconnect(conn): ввод подключения отброшен без счётчиков; место 1 — дедлайн и нейтрализация', `${step()}/${step(50)} / ${JSON.stringify(hub.stats) === JSON.stringify(statsBefore)} / ${shape(packets[7].commands.filter((c) => c.playerId === 1))}`, `0/1 / true / ${shape(NEUTRAL(1))}`);
  equal('H9 …место 1 — lagging (тишина меньше disconnectMs — ещё не «отключён»)', hub.seatState(1), 'lagging');

  // Re-join: новое подключение занимает то же место.
  hub.connect(3, [1]);
  hub.onInput(3, 8, [cmd(1, 'move', { dir: -1 })]);
  hub.sendCommands(8, [{ kind: 'move', dir: 1 }]);
  hub.onInput(2, 8, [cmd(2, 'move', { dir: 1 })]);
  equal('H10 re-join: подключение 3 ведёт место 1, пакет в срок, место снова active', `${step()} / ${shape(packets[8].commands)} / ${events.at(-1)}`, `1 / ${`0:move:1 1:move:-1 2:move:1`} / 1:active`);

  // Тишина > disconnectMs → disconnected: место перестают ждать; расписание переякоривается.
  clock.advance(5001);
  hub.sendCommands(9, [{ kind: 'move', dir: 1 }]);
  hub.onInput(2, 9, [cmd(2, 'move', { dir: 1 })]);
  events.length = 0;
  equal('H11 после заморозки > disconnectMs: один poll — один пакет (переякорение, нет fast-forward)', `${hub.poll()}/${hub.poll()}`, '1/0');
  equal('H11 …место 1 — disconnected, событие; места 0 и 2 (ввели только что) — active', `${hub.seatState(1)} / ${events.join(',')}`, 'disconnected / 1:disconnected');
  equal('H11 …место 1 в пакете — нейтрализация', shape(packets[9].commands.filter((c) => c.playerId === 1)), shape(NEUTRAL(1)));
  hub.onInput(3, 11, [cmd(1, 'move', { dir: 1 })]);
  equal('H11 …ввод от отключённого места в окне возвращает active', `${hub.seatState(1)} / ${events.join(',')}`, 'active / 1:disconnected,1:active');

  // Журнал.
  const journal = hub.journal();
  equal('H12 журнал: по пакету на тик 0..9, каждый декодится в свой пакет', `${journal.length} / ${journal.every((b, i) => deepEqual(decodeTickPacket(b, 3), decodeTickPacket(encodeTickPacket(packets[i], 3), 3)))} / ${deepEqual(hub.packetBytesAt(9), journal[9])}`, '10 / true / true');
  equal('H12 …packetBytesAt невыпущенного тика — undefined', hub.packetBytesAt(10), undefined);
  equal('H12 …stats — снимок (копия): мутация не влияет', (() => { const st = hub.stats; st.lateInputs = 999; return hub.stats.lateInputs !== 999; })(), true);
  const countBeforeDispose = packets.length;
  hub.dispose();
  equal('H13 dispose: poll ничего не выпускает', hub.poll(), 0);
  hub.onInput(2, 12, [cmd(2, 'move', { dir: 1 })]);
  step(50);
  equal('H13 …ввод и poll после dispose игнорируются, слушатели не зовутся', packets.length, countBeforeDispose);
  isTrue('H13 …счётчики не растут после dispose', hub.stats.lateInputs === statsBefore.lateInputs && hub.stats.droppedOverflow === statsBefore.droppedOverflow);
  allOf('H14 ошибки сборки — исключение (не молчаливое «разруливание»)', [
    ['seats 0', throws(() => new HostHub({ seats: 0, clock })) instanceof Error],
    ['seats 6', throws(() => new HostHub({ seats: 6, clock })) instanceof Error],
    ['hostSeats вне Отряда', throws(() => new HostHub({ seats: 2, clock, hostSeats: [2] })) instanceof Error],
    ['connect(0) — номер хоста зарезервирован', throws(() => new HostHub({ seats: 2, clock }).connect(0, [1])) instanceof Error],
    ['connect с местом вне Отряда', throws(() => new HostHub({ seats: 2, clock }).connect(1, [2])) instanceof Error],
    ['connect с повтором места', throws(() => new HostHub({ seats: 3, clock }).connect(1, [1, 1])) instanceof Error],
    ['seatState вне Отряда', throws(() => new HostHub({ seats: 2, clock }).seatState(2)) instanceof Error],
  ]);
}
{
  // До start: ввод принимается, но ничего не выпускается; наверстывание ≤ 3 пакетов.
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 1, clock });
  const packets = [];
  hub.onTickPacket((p) => packets.push(p));
  hub.sendCommands(0, [{ kind: 'move', dir: 1 }]);
  clock.advance(100);
  equal('H15 до start: poll ничего не выпускает, ввод тика 0 не потерян (счётчики нули)', `${hub.poll()} / ${JSON.stringify(hub.stats)}`, `0 / ${JSON.stringify({ lateInputs: 0, droppedOverflow: 0, droppedForeignSeat: 0, droppedInvalid: 0 })}`);
  hub.start();
  clock.advance(TICK);
  equal('H15 …после start + TICK_MS: пакет тика 0 с принятым до старта вводом', `${hub.poll()} / ${packets[0]?.commands[0]?.dir}`, '1 / 1');
  for (let t = 1; t <= 3; t++) hub.sendCommands(t, [{ kind: 'move', dir: 1 }]);
  clock.advance(3 * TICK);
  equal('H16 poll не звали 3 тика, все готовы: наверстаны 3 пакета (тики 1, 2, 3) за один вызов', hub.poll(), 3);
  clock.advance(1000);
  hub.sendCommands(4, [{ kind: 'move', dir: 1 }]);
  equal('H16 …после заморозки > 4 тиков — один пакет за вызов, не 60', `${hub.poll()} / ${hub.poll()}`, '1 / 0');
  equal('H16 …hostSeats [0] по умолчанию: ввод хоста прошёл местом 0 (в проводе — playerId 0)', `${packets[0].commands[0].playerId ?? 0}/${decodeTickPacket(hub.packetBytesAt(0), 1).commands[0].playerId}`, '0/0');
}
{
  // Глубина журнала: последние N пакетов, старые недоступны.
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 1, clock, journalDepth: 2 });
  hub.start();
  for (let t = 0; t < 3; t++) {
    hub.sendCommands(t, [{ kind: 'move', dir: 1 }]);
    clock.advance(TICK);
    hub.poll();
  }
  equal('H17 journalDepth 2: журнал хранит 2 последних пакета, тик 0 вытеснен', `${hub.journal().length} / ${hub.packetBytesAt(0)} / ${deepEqual(hub.packetBytesAt(1), hub.journal()[0])} / ${deepEqual(hub.packetBytesAt(2), hub.journal()[1])}`, '2 / undefined / true / true');
}
{
  // Гейт 158 (LOW-3): наверстывание — пока now < lastEmit + TICK_MS + grace (при
  // grace 50 мс = 3 тика не больше 3 пакетов за вызов); с этого порога — ветка
  // дедлайна: переякорка на «сейчас», один пакет за вызов. Отдельного порога
  // «заморозка > 4 тиков» не было — REANCHOR_TICKS был мёртвым дизъюнктом.
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 1, clock });
  const packets = [];
  hub.onTickPacket((p) => packets.push(p));
  hub.start();
  hub.sendCommands(0, [{ kind: 'move', dir: 1 }]);
  clock.advance(TICK);
  equal('H18 …сетап: тик 0 в срок, lastEmitMs = now', `${hub.poll()}/${hub.emittedTick}`, '1/0');
  for (let t = 1; t <= 5; t++) hub.sendCommands(t, [{ kind: 'move', dir: 1 }]);
  clock.advance(TICK + 50 - 0.001); // все готовы, на волосок ниже дедлайна
  equal('H18 наверстывание до дедлайна: 3 пакета за вызов (4-му не хватает TICK_MS), повторный poll — ничего', `${hub.poll()}/${hub.poll()}/${hub.emittedTick}`, '3/0/3');
  clock.advance(0.002);
  equal('H18 …через TICK_MS после третьего — тик 4 в срок, каденция 60 Гц держится', `${hub.poll()}/${hub.emittedTick}`, '1/4');
  clock.advance(TICK + 50); // все готовы (ввод тика 5 уже лежит), но заморозка ≥ дедлайна
  equal('H18 …с порога TICK_MS + grace — выпуск по дедлайну: один пакет за вызов (переякорка), не 60', `${hub.poll()}/${hub.poll()}/${hub.emittedTick}`, '1/0/5');
  hub.sendCommands(6, [{ kind: 'move', dir: 1 }]);
  equal('H18 …переякорка: следующий тик — через TICK_MS от выпуска по дедлайну, не сразу', `${hub.poll()}/${(() => { clock.advance(TICK); return hub.poll(); })()}/${hub.emittedTick}`, '0/1/6');
}
{
  // Гейт 158 (NIT-4): повторный connect(conn, seats) с уже своим местом не должен
  // добавлять дубль в список мест подключения. Список внутренний; наблюдаемо —
  // ввод принимается по своим местам, disconnect освобождает ВСЕ места, re-join
  // другим подключением переводит владельца.
  const cmd = (playerId, kind, extra = {}) => ({ kind, playerId, ...extra });
  const NEUTRAL = (seat) => [cmd(seat, 'move', { dir: 0 }), cmd(seat, 'strafe', { dir: 0 }), cmd(seat, 'turn', { dir: 0 }), cmd(seat, 'trigger', { held: false })];
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 3, clock });
  const packets = [];
  hub.onTickPacket((p) => packets.push(p));
  hub.connect(7, [1]);
  hub.connect(7, [1]);
  hub.connect(7, [2]);
  hub.connect(7, [1, 2]);
  hub.connect(7, [1, 2]);
  hub.start();
  hub.sendCommands(0, [{ kind: 'move', dir: 1 }]);
  hub.onInput(7, 0, [{ kind: 'move', dir: -1, playerId: 1 }, { kind: 'turn', dir: 1, playerId: 2 }, { kind: 'use', playerId: 0 }]);
  clock.advance(TICK);
  equal('H19 повторный connect с уже своими местами: идемпотентен — оба места ведутся подключением, чужое (0) отброшено', `${hub.poll()}/${shape(packets[0].commands)}/${hub.stats.droppedForeignSeat}`, '1/0:move:1 1:move:-1 2:turn:1/1');
  hub.disconnect(7);
  const before = { ...hub.stats };
  hub.onInput(7, 1, [{ kind: 'use', playerId: 1 }, { kind: 'use', playerId: 2 }]);
  hub.sendCommands(1, [{ kind: 'move', dir: 1 }]);
  clock.advance(TICK + 50);
  equal('H19 …disconnect освобождает оба места: ввод подключения 7 отброшен без счётчиков, места 1 и 2 — нейтрализация', `${hub.poll()}/${JSON.stringify(hub.stats) === JSON.stringify(before)}/${shape(packets[1].commands)}`, `1/true/0:move:1 ${shape(NEUTRAL(1))} ${shape(NEUTRAL(2))}`);
  hub.connect(8, [1]);
  hub.onInput(8, 2, [{ kind: 'move', dir: 1, playerId: 1 }]);
  hub.sendCommands(2, [{ kind: 'move', dir: 1 }]);
  clock.advance(TICK + 50);
  equal('H19 …re-join другим подключением: место 1 снова вводится, место 2 (никто не занял) — нейтрализация', `${hub.poll()}/${shape(packets[2].commands)}`, `1/0:move:1 1:move:1 ${shape(NEUTRAL(2))}`);
}

// ============================================================================
console.log('\n== D. Драйвер тик-пакетов (фейк-sim) ==');
{
  const t = fakeTransport();
  const sim = fakeSim();
  const driver = new LockstepDriver({ transport: t, sim }); // D = 2 по умолчанию
  driver.apply({ kind: 'move', dir: 1 });
  equal('D1 до start: appliedTick −1, stalled false, ничего не отправлено', `${driver.appliedTick}/${driver.stalled}/${t.sent.length}`, '-1/false/0');
  t.deliver(0, [{ kind: 'use', playerId: 0 }]);
  equal('D1 …пакет до start отброшен и посчитан (ошибка порядка сборки видна в счётчике, не зависанием)', `${sim.updates}/${driver.stats.droppedLocal}`, '0/1');
  driver.start();
  equal('D2 start шлёт D = 2 сообщений: тики 0 и 1', t.sent.map((m) => m.tick).join(','), '0,1');
  equal('D2 …сообщение 0: уровни ВПЕРЕДИ, затем очередь (граница move 1)', shape(t.sent[0].commands), '0:move:1 0:strafe:0 0:turn:0 0:trigger:false 0:move:1');
  equal('D2 …сообщение 1: только уровни (очередь пуста)', shape(t.sent[1].commands), '0:move:1 0:strafe:0 0:turn:0 0:trigger:false');
  driver.start();
  equal('D2 …повторный start — ничего не шлёт', t.sent.length, 2);
  equal('D2 …без ввода уровни на старте 0 / 0 / курок отпущен', (() => { const t0 = fakeTransport(); new LockstepDriver({ transport: t0, sim: fakeSim() }).start(); return shape(t0.sent[0].commands); })(), '0:move:0 0:strafe:0 0:turn:0 0:trigger:false');

  t.deliver(0, [{ kind: 'use', playerId: 0 }, { kind: 'move', dir: 1, playerId: 1 }]);
  equal('D3 пакет 0: команды применены по порядку, ровно один update, appliedTick 0', `${shape(sim.applied)}/${sim.updates}/${driver.appliedTick}`, '0:use 1:move:1/1/0');
  equal('D3 …сразу отправлен ввод тика 0 + D = 2', t.sent.at(-1).tick, 2);
  equal('D3 …ввод тика 2 — только уровни', shape(t.sent.at(-1).commands), '0:move:1 0:strafe:0 0:turn:0 0:trigger:false');
  t.deliver(1, []);
  equal('D3 пакет 1: ещё один update (ровно один на пакет), ввод тика 3', `${sim.updates}/${t.sent.at(-1).tick}`, '2/3');
  t.deliver(1, []);
  equal('D4 повтор пакета 1 отброшен по номеру: update не было, посчитан', `${sim.updates}/${driver.stats.droppedDuplicates}/${driver.appliedTick}`, '2/1/1');

  t.deliver(3, [{ kind: 'fire', playerId: 0 }]);
  equal('D5 пакет 3 при применённом 1: stalled, не применён', `${driver.stalled}/${sim.updates}/${driver.appliedTick}`, 'true/2/1');
  t.deliver(2, [{ kind: 'use', playerId: 0 }]);
  equal('D5 недостающий пришёл: оба по порядку, stalled снят', `${driver.stalled}/${driver.appliedTick}/${sim.updates}/${shape(sim.applied.slice(2))}`, 'false/3/4/0:use 0:fire');
  equal('D5 …ввод уехал за оба тика: 4 и 5', t.sent.slice(-2).map((m) => m.tick).join(','), '4,5');
  t.deliver(7, []);
  t.deliver(5, []);
  equal('D6 два пакета вперёд при пропуске: слот один, остаётся ближайший (5)', `${driver.stalled}/${driver.appliedTick}`, 'true/3');
  t.deliver(4, []);
  t.deliver(5, []);
  equal('D6 …недостающие пришли: применены 4 и 5 (7 потерян — контракт транспорта это исключает), повтор 5 отброшен', `${driver.appliedTick}/${driver.stalled}/${driver.stats.droppedDuplicates}`, '5/false/2');

  driver.dispose();
  equal('D7 dispose: транспорт отсоединён', t.disposed, true);
  driver.apply({ kind: 'use' });
  t.deliver(6, []);
  equal('D7 …после dispose: ввод и пакеты игнорируются, ввод посчитан', `${sim.updates}/${driver.stats.droppedLocal}/${driver.appliedTick}`, '6/2/5');
}
{
  const t = fakeTransport();
  const sim = fakeSim();
  const driver = new LockstepDriver({ transport: t, sim });
  driver.apply({ kind: 'move', dir: 1 }); // W один раз
  driver.start();
  for (let n = 0; n < 5; n++) t.deliver(n, []);
  const withMove = t.sent.filter((m) => m.commands.some((c) => c.kind === 'move' && c.dir === 1)).length;
  equal('D8 «W один раз»: move 1 в каждом сообщении — 2 на старте + 5 по пакетам', `${t.sent.length}/${withMove}`, '7/7');
  driver.apply({ kind: 'move', dir: 0 }); // отпустил
  t.deliver(5, []);
  equal('D8 …отпускание: граница move 0 в следующем сообщении; до того — уровень 1', `${shape(t.sent.at(-1).commands)} / ${shape(t.sent.at(-2).commands)}`, '0:move:0 0:strafe:0 0:turn:0 0:trigger:false 0:move:0 / 0:move:1 0:strafe:0 0:turn:0 0:trigger:false');
  driver.apply({ kind: 'trigger', held: true });
  driver.apply({ kind: 'trigger', held: false });
  t.deliver(6, []);
  equal('D9 клик курка за тик: уровень (false) + обе границы (true, false) в одном сообщении', shape(t.sent.at(-1).commands), '0:move:0 0:strafe:0 0:turn:0 0:trigger:false 0:trigger:true 0:trigger:false');
  t.deliver(7, []);
  equal('D9 …следующее сообщение — только уровни (клик не повторяется)', shape(t.sent.at(-1).commands), '0:move:0 0:strafe:0 0:turn:0 0:trigger:false');
  driver.apply({ kind: 'move', dir: 7 }); // грязный уровень — отброшен, уровень не тронут
  for (let i = 0; i < 100; i++) driver.apply({ kind: 'use' });
  t.deliver(8, []);
  const message = t.sent.at(-1).commands;
  equal('D10 100 фронтов за тик: сообщение = 4 уровня + 60 фронтов (лимит 64), хвост отброшен и посчитан', `${message.length}/${message.slice(0, 4).map((c) => c.kind).join(',')}/${message.filter((c) => c.kind === 'use').length}/${driver.stats.droppedLocal}`, '64/move,strafe,turn,trigger/60/41');
  t.deliver(9, []);
  equal('D10 …очередь опустела: следующее сообщение — только уровни (отброшенное не копится)', shape(t.sent.at(-1).commands), '0:move:0 0:strafe:0 0:turn:0 0:trigger:false');
}
{
  const t = fakeTransport();
  const sim = fakeSim();
  const driver = new LockstepDriver({ transport: t, sim, seats: [0, 1], inputDelayTicks: 3 });
  driver.apply({ kind: 'use', playerId: 2 }); // чужое место
  driver.apply({ kind: 'use', playerId: 1 });
  driver.apply({ kind: 'turn', dir: -1, playerId: 1 });
  driver.apply({ kind: 'fire' });
  driver.start();
  equal('D11 клиент ведёт места [0, 1]: уровни обоих по возрастанию, затем очередь в порядке прихода', shape(t.sent[0].commands), '0:move:0 0:strafe:0 0:turn:0 0:trigger:false 1:move:0 1:strafe:0 1:turn:-1 1:trigger:false 1:use 1:turn:-1 0:fire');
  equal('D11 …чужое место (2) отброшено и посчитано — ошибка проводки, не ввод', driver.stats.droppedLocal, 1);
  equal('D11 …D = 3: на старте три сообщения (тики 0, 1, 2)', t.sent.map((m) => m.tick).join(','), '0,1,2');
  t.deliver(0, []);
  equal('D11 …после пакета 0 — ввод тика 3', t.sent.at(-1).tick, 3);
  allOf('D12 ошибки сборки — исключение', [
    ['inputDelayTicks 0', throws(() => new LockstepDriver({ transport: t, sim, inputDelayTicks: 0 })) instanceof Error],
    ['inputDelayTicks 1.5', throws(() => new LockstepDriver({ transport: t, sim, inputDelayTicks: 1.5 })) instanceof Error],
    ['inputDelayTicks 99', throws(() => new LockstepDriver({ transport: t, sim, inputDelayTicks: 99 })) instanceof Error],
    ['commandsPerSeatMax 2 (меньше уровней)', throws(() => new LockstepDriver({ transport: t, sim, commandsPerSeatMax: 2 })) instanceof Error],
    ['commandsPerSeatMax 3 (меньше четырёх уровней — strafe вошёл, SUMWOLF-312)', throws(() => new LockstepDriver({ transport: t, sim, commandsPerSeatMax: 3 })) instanceof Error],
    ['commandsPerSeatMax 65', throws(() => new LockstepDriver({ transport: t, sim, commandsPerSeatMax: 65 })) instanceof Error],
    ['seats []', throws(() => new LockstepDriver({ transport: t, sim, seats: [] })) instanceof Error],
    ['seats [5]', throws(() => new LockstepDriver({ transport: t, sim, seats: [5] })) instanceof Error],
    ['seats [1, 1]', throws(() => new LockstepDriver({ transport: t, sim, seats: [1, 1] })) instanceof Error],
  ]);
}
{
  // Настоящий Sim за драйвером: update(1000 / TICK_HZ) — ровно один тик на пакет.
  const t = fakeTransport();
  const sim = new Sim(20261126, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
  const driver = new LockstepDriver({ transport: t, sim });
  driver.apply({ kind: 'move', dir: 1 });
  driver.start();
  const ticks = [];
  for (let n = 0; n < 10; n++) {
    t.deliver(n, t.sent[n].commands); // loopback: пакет n = ввод тика n
    ticks.push(sim.getSnapshot().tick);
  }
  equal('D13 настоящий Sim: 10 пакетов → тики 1..10 по одному', ticks.join(','), '1,2,3,4,5,6,7,8,9,10');
  const reference = new Sim(20261126, createRaidMap());
  for (let n = 0; n < 10; n++) {
    for (const c of t.sent[n].commands) reference.apply(c);
    reference.update(1000 / 60);
  }
  equal('D13 …снапшот за драйвером побайтно равен прямому прогону тех же команд', snapshotHash(sim.getSnapshot()) === snapshotHash(reference.getSnapshot()), true);
}
{
  // Гейт 158 (MEDIUM-2): apply() валидировал только уровни; angleDelta NaN/±Inf,
  // select вне 1..6 и чужой вид лежали в очереди, encodeInput отвергал сообщение
  // ЦЕЛИКОМ — место теряло уровни и фронты тика, хост ждал дедлайн. Теперь очередь
  // фильтруется isEncodableCommand до сборки, отброшенное считается.
  const t = fakeTransport();
  const driver = new LockstepDriver({ transport: t, sim: fakeSim() });
  driver.apply({ kind: 'move', dir: 1 });
  driver.apply({ kind: 'angleDelta', delta: Number.NaN });
  driver.apply({ kind: 'angleDelta', delta: Number.POSITIVE_INFINITY });
  driver.apply({ kind: 'select', slot: 0 });
  driver.apply({ kind: 'select', slot: 7 });
  driver.apply({ kind: 'reload' });
  driver.apply({ kind: 'use' });
  driver.start();
  equal('D14 некодируемые фронты (NaN, +Inf, slot 0, slot 7, чужой вид) в apply → отброшены в droppedLocal', driver.stats.droppedLocal, 5);
  equal('D14 …оба сообщения старта ушли и кодируются (encodeInput ≠ null), в первом — уровни, граница move и фронт use',
    `${t.sent.length}/${encodeInput(t.sent[0].tick, t.sent[0].commands, 5) !== null}/${encodeInput(t.sent[1].tick, t.sent[1].commands, 5) !== null}/${shape(t.sent[0].commands)}`,
    '2/true/true/0:move:1 0:strafe:0 0:turn:0 0:trigger:false 0:move:1 0:use');
  driver.apply({ kind: 'turn', dir: -1 });
  driver.apply({ kind: 'angleDelta', delta: Number.NaN });
  t.deliver(0, []);
  equal('D14 …после пакета: ввод тика 2 кодируется, уровень turn −1 и граница в нём, NaN отброшен и посчитан (6)',
    `${driver.stats.droppedLocal}/${encodeInput(t.sent.at(-1).tick, t.sent.at(-1).commands, 5) !== null}/${shape(t.sent.at(-1).commands)}`,
    '6/true/0:move:1 0:strafe:0 0:turn:-1 0:trigger:false 0:turn:-1');
  // Грязный УРОВЕНЬ по-прежнему отбрасывается в apply, уровень не тронут (D9/D10).
  driver.apply({ kind: 'move', dir: 7 });
  t.deliver(1, []);
  equal('D14 …грязный уровень (move 7) отброшен в apply, уровень места не тронут', `${driver.stats.droppedLocal}/${shape(t.sent.at(-1).commands.slice(0, 4))}`, '7/0:move:1 0:strafe:0 0:turn:-1 0:trigger:false');
  // Стрейф — уровень наравне с move (SUMWOLF-312): граница уходит в очередь,
  // грязное значение отброшено и посчитано до неё.
  driver.apply({ kind: 'strafe', dir: -1 });
  driver.apply({ kind: 'strafe', dir: 7 });
  t.deliver(2, []);
  equal('D14 …грязный стрейф (strafe 7) — то же правило: уровень strafe −1 в сообщении, мусор посчитан', `${driver.stats.droppedLocal}/${shape(t.sent.at(-1).commands)}`, '8/0:move:1 0:strafe:-1 0:turn:-1 0:trigger:false 0:strafe:-1');
}
{
  // Security-аудит 158 (A): angleDelta был безграничен — delta = MAX_VALUE дважды
  // за тик давали angle = Infinity навсегда. Граница ±ANGLE_DELTA_MAX — в
  // isEncodableCommand: драйвер отбрасывает такое до отправки, сообщение уходит.
  const t = fakeTransport();
  const driver = new LockstepDriver({ transport: t, sim: fakeSim() });
  driver.apply({ kind: 'angleDelta', delta: Number.NaN });
  driver.apply({ kind: 'angleDelta', delta: 1e300 });
  driver.apply({ kind: 'angleDelta', delta: Number.MAX_VALUE });
  driver.apply({ kind: 'angleDelta', delta: -101 });
  driver.apply({ kind: 'angleDelta', delta: 0.05 }); // в границах
  driver.start();
  equal('D15 angleDelta вне границы (NaN, 1e300, MAX_VALUE, −101) → droppedLocal 4; 0.05 — в очереди', `${driver.stats.droppedLocal}/${shape(t.sent[0].commands)}`, '4/0:move:0 0:strafe:0 0:turn:0 0:trigger:false 0:angleDelta');
  isTrue('D15 …сообщение кодируется и уходит (encodeInput ≠ null), в нём только валидная delta 0.05', encodeInput(0, t.sent[0].commands, 5) !== null && t.sent[0].commands.at(-1).delta === 0.05);
}

// ============================================================================
console.log('\n== L. Контур: две вкладки на настоящем BroadcastChannel ==');
{
  const roomCode = createRoomCode();
  equal('L0 код комнаты: 6 знаков из алфавита без 0/O/1/I (SUMWOLF-160: один формат с relay)', `${roomCode.length}/${/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(roomCode)}`, '6/true');
  isTrue('L0 …коды случайны: 20 кодов — больше 15 разных', new Set(Array.from({ length: 20 }, createRoomCode)).size > 15);

  const SEED = 20261126;
  const SQUAD = ['assault', 'scout']; // место 0 — хост (клавиатура и мышь), место 1 — гость
  const clock = new ManualClock();
  const hub = new HostHub({ seats: 2, clock });
  const room = new LocalRoomHost({ roomCode, nodeId: 'host-tab', hub, seats: 2 });
  const joins = [];
  const leaves = [];
  room.onGuestJoin((seat) => joins.push(seat));
  room.onGuestLeave((seat) => leaves.push(seat));
  room.open();
  const hostSim = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1));
  const hostDriver = new LockstepDriver({ transport: hub, sim: hostSim, seats: [0] });

  // Сниффер: третья вкладка на down-канале — байты провода и управляющие сообщения.
  const sniffer = new BroadcastChannel(ROOM_CHANNEL(roomCode));
  const wire = [];
  const wireControl = [];
  sniffer.onmessage = (event) => {
    if (typeof event.data === 'string') {
      try {
        wireControl.push(JSON.parse(event.data));
      } catch {
        wireControl.push({ t: 'мусор' });
      }
    } else if (event.data instanceof Uint8Array) wire.push(event.data);
  };

  // Гость.
  const guest = new LocalRoomGuest({ roomCode, nodeId: 'guest-tab' });
  const guestControl = [];
  let guestSim = null;
  let guestDriver = null;
  guest.onControl((msg) => {
    guestControl.push(msg);
    if (msg.t === 'start') {
      guestSim = new Sim(msg.seed, createRaidMap(), msg.squad[0], msg.squad.slice(1));
      guestDriver = new LockstepDriver({ transport: guest, sim: guestSim, seats: [guest.seat], inputDelayTicks: msg.inputDelayTicks });
      guestDriver.start();
    }
  });
  guest.sendCommands(0, [{ kind: 'use', playerId: 1 }]); // до welcome — некуда, молча
  guest.join();
  await flush();
  const { token: welcomeToken, ...welcomeRest } = guestControl[0] ?? {};
  equal('L1 гость вошёл: welcome с местом 1, размером Отряда и токеном rejoin (16 hex); на хосте — событие', `${guest.seat}/${guest.seats}/${joins.join(',')}/${JSON.stringify(welcomeRest)}/${/^[0-9a-f]{16}$/.test(welcomeToken)}/${guest.token === welcomeToken}`, `1/2/1/${JSON.stringify({ t: 'welcome', v: PROTOCOL_VERSION, to: 'guest-tab', seat: 1, seats: 2 })}/true/true`);

  // Лобби: чужая версия, третий гость — полный, после старта — поздний.
  const stranger = new BroadcastChannel(ROOM_CHANNEL(roomCode));
  stranger.postMessage(JSON.stringify({ t: 'join', v: 99, from: 'old-client' }));
  stranger.postMessage(JSON.stringify({ t: 'join', v: PROTOCOL_VERSION, from: 'third-client' }));
  stranger.postMessage('не JSON');
  stranger.postMessage(JSON.stringify({ t: 'join', v: PROTOCOL_VERSION }));
  await flush();
  const rejects = wireControl.filter((m) => m.t === 'reject');
  equal('L1 reject: чужая версия → protocol, мест нет → full; мусор и join без from проигнорированы', `${rejects.map((m) => `${m.to}:${m.reason}`).join(',')}/${joins.length}`, 'old-client:protocol,third-client:full/1');

  // Старт Рейда.
  clock.set(5000);
  hub.start();
  hostDriver.start();
  room.sendControl({ t: 'start', v: PROTOCOL_VERSION, seed: SEED, raidId: 'raid-main', squad: SQUAD, inputDelayTicks: 2, difficulty: 'depth' });
  await flush();
  await flush();
  const startMsg = guestControl.find((m) => m.t === 'start');
  equal('L2 старт дошёл гостю: сид, состав, D — из одного сообщения; ввод гостя дошёл хосту без опозданий', `${startMsg?.seed}/${startMsg?.squad.join(',')}/${startMsg?.inputDelayTicks}/${guestDriver?.appliedTick ?? 'x'}/${hub.stats.lateInputs}`, `20261126/assault,scout/2/-1/0`);
  stranger.postMessage(JSON.stringify({ t: 'join', v: PROTOCOL_VERSION, from: 'late-client' }));
  await flush();
  equal('L2 …после старта новый гость получает reject started', wireControl.filter((m) => m.t === 'reject' && m.to === 'late-client').map((m) => m.reason).join(','), 'started');

  // 300 тиков: ввод обоих мест — детерминированный LCG; время — ManualClock.
  const next = lcg(158);
  const DIRS = [1, 0, -1];
  const statsBeforeEvil = { ...hub.stats };
  for (let n = 0; n < 300; n++) {
    if (next() % 7 === 0) hostDriver.apply({ kind: 'move', dir: DIRS[next() % 3] });
    if (next() % 11 === 0) guestDriver.apply({ kind: 'turn', dir: DIRS[next() % 3], playerId: 1 });
    if (next() % 13 === 0) hostDriver.apply({ kind: 'trigger', held: next() % 2 === 0 });
    if (next() % 17 === 0) guestDriver.apply({ kind: 'angleDelta', delta: (next() % 100) / 1000 - 0.05, playerId: 1 });
    if (next() % 29 === 0) hostDriver.apply({ kind: 'fire' });
    if (next() % 31 === 0) guestDriver.apply({ kind: 'use', playerId: 1 });
    if (n === 100) {
      // Битый бинарный ввод в up-канал гостя от посторонней вкладки: комната не замечает.
      const evil = new BroadcastChannel(`${ROOM_CHANNEL(roomCode)}:up:guest-tab`);
      evil.postMessage(new Uint8Array([1, 255, 7, 0]));
      evil.postMessage('text instead of bytes');
      evil.postMessage(new ArrayBuffer(3));
      evil.close();
    }
    clock.advance(TICK);
    hub.poll(); // пакет n: драйвер хоста применяет (синхронно), ретранслятор — в канал
    await flush(); // пакет гостю → драйвер гостя применяет и шлёт ввод n + D → хосту
    await flush();
  }
  const hostSnap = hostSim.getSnapshot();
  const guestSnap = guestSim.getSnapshot();
  const hostHash = snapshotHash(hostSnap);
  equal('L3 300 тиков: хост применил 300, гость применил 300, концентратор выпустил 300', `${hostDriver.appliedTick}/${guestDriver.appliedTick}/${hub.emittedTick}`, '299/299/299');
  equal('L3 …sha256 снапшотов хоста и гостя равны ( тот же сид, те же команды)', `${hostHash === snapshotHash(guestSnap)} / ${hostSnap.tick}`, 'true / 300');
  isTrue('L3 …Рейд жил: оперативники сдвинулись с Точек входа', hostSnap.players.some((p, i) => p.x !== new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1)).getSnapshot().players[i].x || p.y !== new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1)).getSnapshot().players[i].y));
  equal('L3 …ни lagging, ни отключений: ввод успевал в окно D', `${hub.seatState(0)}/${hub.seatState(1)}`, 'active/active');
  equal('L3 …битый ввод отброшен декодером до концентратора: счётчики хоста чистые', JSON.stringify(hub.stats) === JSON.stringify(statsBeforeEvil), true);

  // Провод = журнал: сниффер видел те же байты, что хост записал.
  const journal = hub.journal();
  equal('L4 сниффер на down-канале принял 300 пакетов — байт-в-байт журнал хоста', `${wire.length}/${wire.every((b, i) => sameBytes(b, journal[i]))}`, '300/true');
  isTrue('L4 …в потоке были и фронты, и уровни обоих мест', journal.some((b) => decodeTickPacket(b, 2).commands.some((c) => c.kind === 'fire')) && journal.some((b) => decodeTickPacket(b, 2).commands.some((c) => c.kind === 'angleDelta')) && journal.every((b) => decodeTickPacket(b, 2).commands.some((c) => c.kind === 'move' && c.playerId === 1)));

  // Реплей: третий Sim по журналу (и четвёртый — по байтам провода) → тот же хеш.
  const replay = (packets) => {
    const sim = new Sim(SEED, createRaidMap(), SQUAD[0], SQUAD.slice(1));
    for (const bytes of packets) {
      const packet = decodeTickPacket(bytes, 2);
      for (const cmd of packet.commands) sim.apply(cmd);
      sim.update(TICK);
    }
    return snapshotHash(sim.getSnapshot());
  };
  equal('L5 реплей журналом третьим Sim → тот же sha256', replay(journal) === hostHash, true);
  equal('L5 …реплей байтами провода (сниффер) четвёртым Sim → тот же sha256', replay(wire) === hostHash, true);

  // Выход гостя и закрытие комнаты.
  guest.dispose();
  await flush();
  equal('L6 guest.dispose(): leave дошёл, хост отсоединил подключение (событие)', `${leaves.join(',')}/${guest.seat}`, '1/null');
  room.close();
  sniffer.close();
  stranger.close();
  equal('L6 …close() не dispose-ит hub: журнал и счётчики целы', `${hub.journal().length}/${hub.emittedTick}`, '300/299');
  allOf('L7 ошибки сборки — исключение', [
    ['пустой код комнаты', throws(() => new LocalRoomHost({ roomCode: '', hub, seats: 2 })) instanceof Error],
    ['Отряд из одного — не комната', throws(() => new LocalRoomHost({ roomCode: 'ABCD', hub, seats: 1 })) instanceof Error],
    ['гость с пустым кодом', throws(() => new LocalRoomGuest({ roomCode: '' })) instanceof Error],
  ]);
}
{
  // Гейт 158 (MEDIUM-1): reject от хоста ДРУГОЙ версии должен доходить до гостя —
  // хост кладёт в отказ свою версию, поэтому гость разбирает reject ДО сверки
  // версии. Раньше фильтр `v ≠ PROTOCOL_VERSION` съедал его молча, и старый
  // клиент висел до таймаутов комнаты (SUMWOLF-160). Хоста здесь нет: «хост
  // версии 99» — канал-самозванец на down (BroadcastChannel отправителя не
  // аутентифицирует — LOW-4).
  const roomCode = createRoomCode();
  const guest = new LocalRoomGuest({ roomCode, nodeId: 'old-client' });
  const control = [];
  guest.onControl((msg) => control.push(msg));
  guest.join();
  await flush();
  const host99 = new BroadcastChannel(ROOM_CHANNEL(roomCode));
  host99.postMessage(JSON.stringify({ t: 'reject', v: 99, to: 'old-client', reason: 'protocol' }));
  await flush();
  equal('L8 reject{protocol} от хоста версии 99 дошёл гостю версии 1 (до правки — фильтр версии отбрасывал его, слушатель получал [])', JSON.stringify(control), JSON.stringify([{ t: 'reject', v: 99, to: 'old-client', reason: 'protocol' }]));
  host99.postMessage(JSON.stringify({ t: 'welcome', v: 99, to: 'old-client', seat: 1, seats: 2, token: '0123456789abcdef' }));
  host99.postMessage(JSON.stringify({ t: 'start', v: 99, seed: 1, raidId: 'r', squad: ['a', 'b'], inputDelayTicks: 2 }));
  host99.postMessage(JSON.stringify({ t: 'reject', v: 99, to: 'someone-else', reason: 'full' }));
  host99.postMessage(JSON.stringify({ t: 'reject', v: 1, to: 'old-client', reason: 'full' }));
  await flush();
  equal('L8 …фильтр версии на месте для остального: welcome/start чужой версии и reject чужому узлу не доставлены, место не занято; reject своей версии — доставлен',
    `${control.length}/${guest.seat}/${JSON.stringify(control.at(-1))}`, `2/null/${JSON.stringify({ t: 'reject', v: 1, to: 'old-client', reason: 'full' })}`);
  // Гейт 158 (MEDIUM-2, транспорт): ввод, который не кодируется, не теряется молча.
  host99.postMessage(JSON.stringify({ t: 'welcome', v: PROTOCOL_VERSION, to: 'old-client', seat: 1, seats: 2, token: '0123456789abcdef' }));
  await flush();
  const up = new BroadcastChannel(`${ROOM_CHANNEL(roomCode)}:up:old-client`);
  const wireUp = [];
  up.onmessage = (event) => wireUp.push(event.data);
  await flush();
  guest.sendCommands(0, [{ kind: 'angleDelta', delta: Number.NaN, playerId: 1 }]); // не кодируется
  guest.sendCommands(0, [{ kind: 'fire', playerId: 3 }]); // место вне Отряда из 2 — не кодируется
  guest.sendCommands(1, [{ kind: 'use', playerId: 1 }]); // кодируется — уходит
  await flush();
  equal('L8 (MEDIUM-2) некодируемый ввод транспорта посчитан (2) и не ушёл; кодируемый — в up-канале один',
    `${guest.stats.undecodableInputs}/${wireUp.length}/${wireUp[0] instanceof Uint8Array}/${decodeInput(wireUp[0], 2)?.tick}`, '2/1/true/1');
  up.close();
  host99.close();
  guest.dispose();
}
{
  // Security-аудит 158 (C5/F5): код «ABCD:up:victim» склеивал down-канал с чужим
  // up-каналом, nodeId с NUL/LF/TAB проходил. Теперь код — ровно 6 знаков алфавита
  // createRoomCode, nodeId — [A-Za-z0-9_-]; неверное — исключение в конструкторе,
  // канал не открывается. (C3/C4): welcome — только до назначения места, start —
  // один раз за жизнь гостя.
  const roomCode = createRoomCode();
  const hubFor = () => new HostHub({ seats: 2, clock: new ManualClock() });
  allOf('L9 код комнаты — ровно 6 знаков алфавита, nodeId — [A-Za-z0-9_-]: иначе конструктор бросает, канал не открывается', [
    ['host: код «ABCD:up:victim» (склейка с чужим up-каналом)', throws(() => new LocalRoomHost({ roomCode: 'ABCD:up:victim', hub: hubFor(), seats: 2 })) instanceof Error],
    ['guest: код «ABCD:up:victim»', throws(() => new LocalRoomGuest({ roomCode: 'ABCD:up:victim' })) instanceof Error],
    ['guest: код из 5 знаков', throws(() => new LocalRoomGuest({ roomCode: 'ABCDE' })) instanceof Error],
    ['guest: код из 7 знаков', throws(() => new LocalRoomGuest({ roomCode: 'ABCDEFG' })) instanceof Error],
    ['guest: строчные буквы', throws(() => new LocalRoomGuest({ roomCode: 'abcd' })) instanceof Error],
    ['guest: «0OI1» — вне алфавита', throws(() => new LocalRoomGuest({ roomCode: '0OI1' })) instanceof Error],
    ['guest: nodeId с LF', throws(() => new LocalRoomGuest({ roomCode, nodeId: 'a\nb' })) instanceof Error],
    ['guest: nodeId с «:»', throws(() => new LocalRoomGuest({ roomCode, nodeId: 'ABCD:up:victim' })) instanceof Error],
    ['host: nodeId с TAB', throws(() => new LocalRoomHost({ roomCode, nodeId: 'a\tb', hub: hubFor(), seats: 2 })) instanceof Error],
    ['guest: nodeId 65 знаков', throws(() => new LocalRoomGuest({ roomCode, nodeId: 'a'.repeat(65) })) instanceof Error],
    ['guest: nodeId пустой', throws(() => new LocalRoomGuest({ roomCode, nodeId: '' })) instanceof Error],
    ['host: код «ABCDEF» — норма', throws(() => new LocalRoomHost({ roomCode: 'ABCDEF', hub: hubFor(), seats: 2 })) === null],
    ['guest: nodeId «a_b-9» и hex-16 — норма', throws(() => new LocalRoomGuest({ roomCode, nodeId: 'a_b-9' })) === null && throws(() => new LocalRoomGuest({ roomCode, nodeId: '0123456789abcdef' })) === null],
    ['createRoomCode всегда проходит шаблон: 50 кодов', Array.from({ length: 50 }, () => createRoomCode()).every((c) => /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(c))],
  ]);
  // Автомат гостя (C3/C4).
  const guest = new LocalRoomGuest({ roomCode, nodeId: 'guest-tab' });
  const control = [];
  guest.onControl((msg) => control.push(msg));
  guest.join();
  await flush();
  const host = new BroadcastChannel(ROOM_CHANNEL(roomCode));
  const welcome = (seat, seats) => JSON.stringify({ t: 'welcome', v: PROTOCOL_VERSION, to: 'guest-tab', seat, seats, token: '0123456789abcdef' });
  host.postMessage(welcome(1, 2));
  await flush();
  host.postMessage(welcome(0, 5)); // поддельный или повторный
  await flush();
  equal('L9 двойной welcome: второй (seat 0, seats 5) проигнорирован — место и состав не изменились, слушателю не ушёл', `${guest.seat}/${guest.seats}/${control.filter((m) => m.t === 'welcome').length}`, '1/2/1');
  const start = JSON.stringify({ t: 'start', v: PROTOCOL_VERSION, seed: 7, raidId: 'r', squad: ['a', 'b'], inputDelayTicks: 2, difficulty: 'depth' });
  host.postMessage(start);
  await flush();
  host.postMessage(start);
  await flush();
  equal('L9 двойной start: до слушателя дошёл один — вторая подписка драйвера исключена', control.filter((m) => m.t === 'start').length, 1);
  const late = new LocalRoomGuest({ roomCode, nodeId: 'late-tab' });
  const lateControl = [];
  late.onControl((msg) => lateControl.push(msg));
  late.join();
  await flush();
  host.postMessage(start);
  await flush();
  equal('L9 …start раньше welcome не доставляется (гость без места не подписывается); у первого гостя по-прежнему один', `${lateControl.length}/${late.seat}/${control.filter((m) => m.t === 'start').length}`, '0/null/1');
  host.close();
  guest.dispose();
  late.dispose();
}

process.exitCode = summary() ? 1 : 0;
