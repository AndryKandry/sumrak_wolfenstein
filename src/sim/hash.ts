/**
 * Хеш состояния Рейда (ADR-0007 п. 7 «Детерминизм между машинами», SUMWOLF-159):
 * компактный отпечаток снапшота для транспорта lockstep. Клиенты считают один
 * тик каждый у себя; транспорт раз в N тиков (N выбирает транспорт, SUMWOLF-160)
 * обменивается отпечатками и сверяет: разошлись — Рейд восстанавливается
 * журналом тик-пакетов, а не молча расходится дальше. Sim не сериализуется
 * (ADR-0007 п. 7, «Журнал») — хеш и есть тот «отпечаток», что идёт по сети.
 *
 * ЧТО ХЕШИРУЕТСЯ — канонические поля Snapshot (types.ts; snapshotOf, state.ts):
 * тот же объект, что получает кадр, в том же порядке — Отряд по номерам,
 * сущности и снаряды по возрастанию id, двери в порядке данных, карта (ширина,
 * высота, клетки, слои высот floorH / ceilH — байтами, как общие данные; за
 * отсутствие — те же плоские байты 0 / 16, правило стабильности ниже;
 * ADR-0008 п. 10). Корень: seed, tick, outcome, stage,
 * Ведущий, Таймер, секреты.
 * Числа — БИТЫ f64 (DataView, little-endian): равные значения с разными битами
 * (−0 и 0) различимы, NaN приводится к одному шаблону. Строки — кодовые единицы
 * UTF-16 с длиной, логические — байт, необязательные поля — тег «есть/нет» и
 * значение, null — свой тег: у поля нет «одинакового» и «разного» прочтения.
 *
 * ЧТО НЕ ХЕШИРУЕТСЯ: события (Snapshot.events) — окно последних тиков, его
 * состав зависит от того, какой тик у клиента считается «текущим», а не от
 * состояния; расходение событий — шум транспорта, не расхождение Рейда; устаревшее
 * PlayerSnapshot.passIds (types.ts: всегда пусто). Внутренние поля sim (замыкания
 * ИИ, поля пути, состояние ГПСЧ) в снапшот не входят и здесь не хешируются —
 * снапшот и есть контракт между машинами. Зоны карты (MapSnapshot.zones) —
 * данные окружения, игровой логики зон нет: в хеш не входят и с ADR-0008 не
 * входят (высоты — другое дело: их читает sim — ступень, просвет, луч).
 *
 * ДВА ПРАВИЛА ТРАНСПОРТА (SUMWOLF-160) и правило раскладки высот (SUMWOLF-247):
 *  - СНАПШОТНЫЙ ХЕШ — ЗАПАЗДЫВАЮЩИЙ ДЕТЕКТОР: внутренние поля sim в него не
 *    входят, поэтому расхождение, живущее пока только в них, видно не сразу,
 *    а когда дойдёт до снапшота. Равный хеш означает «снапшоты этого тика
 *    равны», а НЕ «внутренние состояния синхронны»; лечится любое расхождение
 *    одинаково — пересборкой по журналу, — так что большей силы детектора
 *    и не обещается.
 *  - ВЕРСИЯ ОБХОДА: изменить порядок или состав полей либо src/sim/math.ts
 *    (любой бит чисел) — значит поднять тег домена `sumwolf/state/N` тем же
 *    коммитом: клиенты разных сборок дают разные хеши одного Рейда. Транспорт
 *    сверяет тег с версией протокола при входе в комнату (PROTOCOL_VERSION).
 *    ЖУРНАЛ ТЕГА: state/1 — ADR-0007 п. 7 (SUMWOLF-159); state/2 — ADR-0008
 *    (SUMWOLF-247): в обход добавлены floorH / ceilH карты (после cells) и
 *    z снаряда; PROTOCOL_VERSION поднят 2 → 3 тем же коммитом.
 *  - СТАБИЛЬНЫЙ ХЕШ ПО ФАЗАМ (ADR-0008 п. 10): необязательные поля высот
 *    хешируются так, чтобы отсутствие и «плоское значение» давали один поток
 *    байт. floorH / ceilH за отсутствие — width × height байт 0 / 16
 *    (константный байт в цикле, без аллокации массива); projectile.z за
 *    отсутствие — eyeHeightUnits / HEIGHT_UNITS_PER_CELL = 0,5 клетки (тег
 *    «есть» + биты f64, как у выданного значения; тега «нет» в потоке нет).
 *    Тогда хеш одной плоской карты с тем же вводом одинаков в Ф0 (поля
 *    отсутствуют), Ф2 (sim выдаёт z) и Ф3 (компилятор выдаёт массивы) —
 *    бампов тега и версии по фазам нет. Правило обязательно до первого
 *    релиза с тегом state/2: запись Ф0 «тег нет» (hashHeights / optNum ниже)
 *    и правило выходят одним релизом; выпусти Ф0 раньше — Ф2 меняет запись
 *    под этим тегом, а значит обязан поднять тег и PROTOCOL_VERSION.
 *
 * АЛГОРИТМ: FNV-1a 32 по байтам (младший байт слова первым), в конце fmix32
 * (MurmurHash3) — у чистого FNV слабый лавинный эффект в младших битах, а
 * сравнивать будут hex-строку глазами. Только целые операции (imul, >>>, ^):
 * бит-в-бит на любом движке. Аллокаций на вызов нет — регистры модуля, sim
 * однопоточный. Формат: 8 шестнадцатеричных цифр (u32), строка — для JSON
 * управляющих сообщений транспорта.
 *
 * МЕТОД SIM: `sim.stateHash()` (sim.ts) — транспорт зовёт на тиках, кратных N.
 * Ядро (смоуки, реплей): `stateHashOf(state)`; снапшот чужими руками —
 * `snapshotHash(snap, seed)`.
 */
import { snapshotOf, type SimState } from './state';
import type { DoorSnapshot, EntitySnapshot, PlayerSnapshot, ProjectileSnapshot, Snapshot, WeaponSnapshot } from './types';

/** FNV-1a 32: смещение и простое. */
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** Байты f64 — один буфер на модуль, порядок байтов задан явно (little-endian). */
const WORD = new DataView(new ArrayBuffer(8));
const NAN_LO = 0;
const NAN_HI = 0x7ff80000;

let h = 0;

function byte(b: number): void {
  h ^= b & 0xff;
  h = Math.imul(h, FNV_PRIME);
}

/** Слово u32 — четырьмя байтами, младший первым. */
function word(w: number): void {
  byte(w);
  byte(w >>> 8);
  byte(w >>> 16);
  byte(w >>> 24);
}

/** Число — биты f64 (NaN — один шаблон). */
function num(x: number): void {
  if (x !== x) {
    WORD.setUint32(0, NAN_LO, true);
    WORD.setUint32(4, NAN_HI, true);
  } else {
    WORD.setFloat64(0, x, true);
  }
  word(WORD.getUint32(0, true));
  word(WORD.getUint32(4, true));
}

/** Строка — длина и кодовые единицы UTF-16. */
function str(s: string): void {
  word(s.length);
  for (let i = 0; i < s.length; i++) word(s.charCodeAt(i));
}

/** Тег секции — домен: записи разных видов не смешиваются в один поток. */
function tag(name: string): void {
  str(name);
}

/** Число или null (Арсенал: запаса нет). */
function numOrNull(x: number | null): void {
  byte(x === null ? 0 : 1);
  if (x !== null) num(x);
}

/** Необязательное число: тег «есть» + значение либо тег «нет». */
function optNum(x: number | undefined): void {
  byte(x === undefined ? 0 : 1);
  if (x !== undefined) num(x);
}

/**
 * Слой высот карты (ADR-0008 п. 10): тег «есть» + по байту на клетку (значение
 * и есть u8 — биты f64 не нужны) либо тег «нет» (переходный `?` поля —
 * types.ts). Длина не пишется: как у cells, она задана width × height.
 * Обход по индексу до length, не for…of: хеш не бросает и на посторонней форме
 * (после JSON-круга типизированный массив — объект без length: 0 байт). Такой
 * объект — уже не снапшот контракта (карта по сети не ходит, ADR-0002), хеш
 * его закономерно отличается от настоящего.
 *
 * ЗАПИСЬ Ф0 — ПЕРЕХОДНАЯ: за отсутствие пишется тег «нет». Правило
 * стабильности (шапка, ADR-0008 п. 10) требует за отсутствие те же плоские
 * байты — тег «есть» + width × height байт 0 (floorH) / 16 (ceilH), без
 * аллокации; реализует sim-dev в Ф2 вместе с выдачей z, одним релизом с Ф0.
 */
function hashHeights(name: string, heights: Uint8Array | undefined): void {
  tag(name);
  if (heights === undefined) {
    byte(0);
    return;
  }
  byte(1);
  const count = heights.length;
  for (let i = 0; i < count; i++) byte(heights[i] ?? 0);
}

function hashWeapon(w: WeaponSnapshot): void {
  str(w.weaponId);
  num(w.slot);
  optNum(w.ammo);
  if (w.ammoReserve === undefined) byte(2);
  else numOrNull(w.ammoReserve);
}

function hashPlayer(p: PlayerSnapshot): void {
  num(p.id);
  num(p.x);
  num(p.y);
  num(p.angle);
  str(p.classId);
  num(p.hp);
  num(p.maxHp);
  byte(p.dead ? 1 : 0);
  str(p.anim);
  num(p.animPhase);
  num(p.resource);
  num(p.resourceMax);
  str(p.weaponId);
  num(p.weaponSlot);
  num(p.ammo);
  numOrNull(p.ammoReserve);
  optNum(p.reloadProgress);
  optNum(p.weaponSwitchProgress);
  tag('weapons');
  for (const w of p.weapons) hashWeapon(w);
  tag('passTiers');
  for (const t of p.passTiers) num(t);
  num(p.kills);
  if (p.schemeId === undefined) byte(0);
  else {
    byte(1);
    str(p.schemeId);
  }
  optNum(p.schemeProgress);
  if (p.perseusJammed === undefined) byte(2);
  else byte(p.perseusJammed ? 1 : 0);
}

function hashEntity(e: EntitySnapshot): void {
  num(e.id);
  str(e.kind);
  num(e.x);
  num(e.y);
  num(e.angle);
  str(e.spriteKey);
  str(e.anim);
  num(e.animPhase);
  byte(e.dead ? 1 : 0);
  optNum(e.hp);
  optNum(e.maxHp);
  if (e.alerted === undefined) byte(2);
  else byte(e.alerted ? 1 : 0);
  if (e.puppetState === undefined) byte(0);
  else {
    byte(1);
    str(e.puppetState);
  }
}

function hashDoor(d: DoorSnapshot): void {
  num(d.x);
  num(d.y);
  str(d.axis);
  num(d.texture);
  str(d.state);
  num(d.openness);
  num(d.lockTier);
}

function hashProjectile(p: ProjectileSnapshot): void {
  num(p.id);
  num(p.x);
  num(p.y);
  // высота снаряда — состояние, не производная (ADR-0008 п. 9); переходный `?`.
  // Запись Ф0: за отсутствие — тег «нет»; по правилу стабильности (шапка) за
  // отсутствие пишется 0,5 (высота глаз на плоской карте) — Ф2, sim-dev.
  optNum(p.z);
  str(p.spriteKey);
}

/** fmix32 (MurmurHash3) — лавинное перемешивание финального слова. */
function mix(): number {
  let x = h;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Хеш снапшота: 8 hex-цифр (u32). `seed` — сид Рейда: в Snapshot его нет (карта —
 * общие данные, снапшот — состояние), а клиенты должны сверить и его. Порядок
 * обхода фиксирован (шапка); события не входят.
 */
export function snapshotHash(snap: Snapshot, seed: number): string {
  h = FNV_OFFSET;
  tag('sumwolf/state/2');
  word(seed >>> 0);
  tag('tick');
  num(snap.tick);
  tag('map');
  num(snap.map.width);
  num(snap.map.height);
  for (const c of snap.map.cells) num(c);
  hashHeights('floorH', snap.map.floorH);
  hashHeights('ceilH', snap.map.ceilH);
  tag('doors');
  for (const d of snap.doors) hashDoor(d);
  tag('entities');
  for (const e of snap.entities) hashEntity(e);
  tag('projectiles');
  for (const p of snap.projectiles) hashProjectile(p);
  tag('players');
  for (const p of snap.players) hashPlayer(p);
  tag('lead');
  num(snap.leadPlayerId);
  tag('secrets');
  num(snap.secretsFound);
  num(snap.secretsTotal);
  tag('timer');
  num(snap.timerRemainMs);
  num(snap.timerTotalMs);
  tag('stage');
  str(snap.stage);
  tag('outcome');
  if (snap.outcome === undefined) byte(0);
  else {
    byte(1);
    str(snap.outcome);
  }
  return mix().toString(16).padStart(8, '0');
}

/** Хеш состояния Рейда: снапшот состояния (snapshotOf) + сид. */
export function stateHashOf(s: SimState): string {
  return snapshotHash(snapshotOf(s), s.seed);
}
