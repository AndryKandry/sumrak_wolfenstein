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
 * ADR-0008 п. 10; слои огня fire / fireAura — байтами, только когда огонь
 * есть, SUMWOLF-267; канал fx — только когда не пуст, SUMWOLF-308). Корень:
 * seed, tick, outcome, stage, Ведущий, Таймер, секреты.
 * Числа — БИТЫ f64 (DataView, little-endian): равные значения с разными битами
 * (−0 и 0) различимы, NaN приводится к одному шаблону. Строки — кодовые единицы
 * UTF-16 с длиной, логические — байт, необязательные поля — тег «есть/нет» и
 * значение, null — свой тег: у поля нет «одинакового» и «разного» прочтения.
 *
 * ЧТО НЕ ХЕШИРУЕТСЯ: события (Snapshot.events) — окно последних тиков, его
 * состав зависит от того, какой тик у клиента считается «текущим», а не от
 * состояния; расходение событий — шум транспорта, не расхождение Рейда; устаревшее
 * PlayerSnapshot.passIds (types.ts: всегда пусто); FxSnapshot.untilTick
 * (SUMWOLF-374) — окно жизни сегмента канала fx, производная тика выстрела
 * (JetBeamState.untilTick): hashFx пишет x, y, z, angle, spriteKey, причину
 * смотрите в журнале тега ниже; Snapshot.difficulty (SUMWOLF-260) — ключ
 * пресета, его длительность уже в корне (timerTotalMs), четыре значения
 * различимы без поля (types.ts, у DifficultyId). Внутренние поля sim (замыкания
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
 *    z снаряда; PROTOCOL_VERSION поднят 2 → 3 тем же коммитом. state/3 —
 *    SUMWOLF-308: в обход добавлен канал fx (сегменты Огненной струи
 *    Проповедника, условная секция после снарядов); PROTOCOL_VERSION поднят
 *    3 → 4 тем же коммитом. Санкция architect — ПОСТ-ФАКТУМ (волна 307/308 без
 *    architect-гейта): рейд R1 «Краков» обязаны считать обе сборки, а на тиках
 *    струи поток байт меняется — случай «появится Рейд, который обязаны считать
 *    обе сборки» из правила слоёв огня ниже, тег и версия подняты по нему.
 *    state/3 — SUMWOLF-300 (ADR-0010 §Г): в обход добавлен Наклон взгляда
 *    (PlayerSnapshot.pitch после angle, hashPitch) — УСЛОВНОЙ записью i16:
 *    ноль байт при 0, поэтому Рейд без Наклона-ввода побайтно прежний и
 *    дополнительного подъёма тега не требуется (санкция architect — ADR-0010
 *    §Г.3, пост-фактум снятия v4 в 308).
 *    state/3 — SUMWOLF-314 (ADR-0011 §А.4): параметры рамп карты
 *    (MapSnapshot.ramps, hashRamps после слоёв высот) — УСЛОВНОЙ секцией:
 *    «нет рамп ≡ нет байт», поэтому Рейды без рамп побайтно прежние и подъёма
 *    тега и PROTOCOL_VERSION не требуется (прецеденты fire/fx/pitch —
 *    рампы достижимы только новой сборкой, версия-гейт протокола).
 *    state/3 — БЕЗ ПОДЪЁМА, SUMWOLF-374: FxSnapshot.untilTick (окно жизни
 *    сегмента канала fx) в обход НЕ вошёл — untilTick есть производная тика
 *    выстрела (JetBeamState.untilTick); запись в поток меняла бы байты на
 *    каждом тике струи = подъём тега. Поток кадра со струёй прежний: hashFx
 *    пишет x, y, z, angle, spriteKey. Поле — данные кадра (старение струи в
 *    переходе смерти, ADR-0006); детектору сверх условной секции fx оно
 *    ничего не прибавляет: тик выстрела виден через замах босса и наличие
 *    струи.
 *    Слои огня
 *    (SUMWOLF-267) вошли ПОД ТЕМ ЖЕ ТЕГОМ state/2: для Рейда без огня поток
 *    байт не изменился (hashFireLayer — тег «нет» = ноль байт), а Рейд с огнём
 *    сборка без слоя не собирает вовсе — сводить хеши такого Рейда не с чем.
 *    Появится Рейд с огнём, который обязаны считать обе сборки, — тег и
 *    PROTOCOL_VERSION поднимаются одним коммитом (architect, ADR-0007 п. 7).
 *  - СТАБИЛЬНЫЙ ХЕШ ПО ФАЗАМ (ADR-0008 п. 10): необязательные поля высот
 *    хешируются так, чтобы отсутствие и «плоское значение» давали один поток
 *    байт. floorH / ceilH за отсутствие — width × height байт 0 / 16
 *    (константный байт в цикле, без аллокации массива); projectile.z за
 *    отсутствие — eyeHeightUnits / HEIGHT_UNITS_PER_CELL = 0,5 клетки (тег
 *    «есть» + биты f64, как у выданного значения; тега «нет» в потоке нет).
 *    Тогда хеш одной плоской карты с тем же вводом одинаков в Ф0 (поля
 *    отсутствуют), Ф2 (sim выдаёт z) и Ф3 (компилятор выдаёт массивы) —
 *    бампов тега и версии по фазам нет. Реализовано в Ф2 (hashHeights /
 *    hashProjectile ниже) тем же релизом, что и запись Ф0: до этого релиза
 *    золотых хешей нет (смоуки сравнивают прогон к прогону), поэтому смена
 *    записи под тегом state/2 легальна — ADR-0008 п. 10, «Передача» п. 6.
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
import { HEIGHTS } from './data/stats';
import {
  HEIGHT_UNITS_PER_CELL,
  type DoorSnapshot,
  type EntitySnapshot,
  type FxSnapshot,
  type MapSnapshot,
  type PlayerSnapshot,
  type ProjectileSnapshot,
  type RampDef,
  type Snapshot,
  type WeaponSnapshot,
} from './types';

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
 * Наклон взгляда (ADR-0010 §Г; PlayerSnapshot.pitch) — УСЛОВНАЯ запись, канал
 * как fx (hashFx) и слои огня (hashFireLayer): pitch = 0 НЕ ПИШЕТ НИЧЕГО.
 * «Нет поля», «pitch = 0» и «нет байт» неразличимы в потоке (ПР-3 спеки 300,
 * СЛ-0-аналог) — Рейд без Наклона-ввода даёт побайтно прежний поток, поэтому
 * дополнительного подъёма тега домена не требуется: pitch ≠ 0 достижим только
 * новой сборкой (версия-гейт протокола), под `sumwolf/state/3` (журнал —
 * шапка). Ненулевой — word i16: два байта, младший первым, дополнительный код
 * для отрицательных (предел ±192 много меньше i16 — правило «число,
 * помещающееся в короткое целое, — не f64», ADR-0010 §Г.1). Отсутствие поля
 * (снапшот чужой сборки до 300, фикстура руками) — те же ноль байт, что и
 * выданный 0: «нет поля» обязано быть неразличимо (ПР-3 спеки 300).
 */
function hashPitch(units: number | undefined): void {
  if (units === undefined || units === 0) return;
  byte(units & 0xff);
  byte((units >> 8) & 0xff);
}

/**
 * Высота снаряда на плоской карте, клетки: [К] ВЫ-2 eyeHeightUnits / 16 —
 * высота глаз стрелка, горизонтальный «Шар». То же число подставляется за
 * отсутствие projectile.z (правило стабильности, шапка; ADR-0008 п. 10).
 */
const FLAT_PROJECTILE_Z = HEIGHTS.eyeHeightUnits / HEIGHT_UNITS_PER_CELL;

/**
 * Слой высот карты (ADR-0008 п. 10): тег «есть» + по байту на клетку (значение
 * и есть u8 — биты f64 не нужны); за отсутствие слоя — те же width × height
 * байт плоского значения (`flat`: 0 для floorH, 16 для ceilH) константой в
 * цикле, без аллокации массива. Тега «нет» в потоке нет — правило
 * стабильности: снапшот без слоёв и тот же с плоскими массивами дают один
 * поток байт и один хеш. Длина не пишется: как у cells, она задана width ×
 * height. Присутствующий слой обходится по индексу до его length, не for…of:
 * хеш не бросает и на посторонней форме (после JSON-круга типизированный
 * массив — объект без length: 0 байт). Такой объект — уже не снапшот контракта
 * (карта по сети не ходит, ADR-0002), хеш его закономерно отличается от
 * настоящего.
 */
function hashHeights(name: string, map: Readonly<Pick<MapSnapshot, 'width' | 'height'>>, flat: number, heights: Uint8Array | undefined): void {
  tag(name);
  byte(1);
  if (heights === undefined) {
    const count = map.width * map.height;
    for (let i = 0; i < count; i++) byte(flat);
    return;
  }
  const count = heights.length;
  for (let i = 0; i < count; i++) byte(heights[i] ?? 0);
}

/**
 * Слой огня карты (SUMWOLF-267; MapSnapshot.fire и производный fireAura): тег
 * «есть» + по байту на клетку, как слой высот. Тег «нет» — НОЛЬ БАЙТ: отсутствие
 * слоя и слой без единой клетки огня в поток ничего не пишут. «Огня нет» —
 * значение контракта, а не переходная фаза (types.ts: `fire?` — постоянный),
 * поэтому поток Рейда без огня — прежний, до появления слоя, бит в бит: хеш
 * плоской регресс не меняется и тег домена остаётся state/2 (в отличие от
 * высот, где отсутствие подставляет плоские байты — ADR-0008 п. 10: там слой
 * с Ф3 выдаётся всегда, здесь — только когда огонь есть). Слои идут сразу за
 * высотами, до дверей; читаются по индексу до length, как hashHeights.
 */
function hashFireLayer(name: string, layer: Uint8Array | undefined): void {
  if (layer === undefined) return;
  let any = 0;
  for (let i = 0; i < layer.length; i++) any |= layer[i] ?? 0;
  if (any === 0) return;
  tag(name);
  byte(1);
  for (let i = 0; i < layer.length; i++) byte(layer[i] ?? 0);
}

/**
 * Параметры рамп карты (ADR-0011 §А.4, SUMWOLF-314-Ф1): УСЛОВНАЯ СЕКЦИЯ —
 * «нет рамп ≡ нет байт», как каналы fx (hashFx) и Наклон (hashPitch):
 * MapSnapshot без рамп (или с пустым списком) НЕ ПИШЕТ НИЧЕГО, поэтому поток
 * байт Рейда без рамп — прежний бит в бит (raid-1, R1 до волны content) и тег
 * домена остаётся `sumwolf/state/3` (прецеденты fire/fx/pitch — подъёма тега
 * и PROTOCOL_VERSION не требуется: рампы достижимы только новой сборкой,
 * версия-гейт протокола). Хешируются ПАРАМЕТРЫ рамп, не производные значения:
 * floorHeightAt — функция параметров, двойной записи нет (ADR-0011 §А.4).
 * Секция идёт сразу за слоями высот (ceilH), до слоёв огня. Прямоугольник и
 * ось — числа и строка той же записи, что у прочих секций; from/to — биты f64
 * (дробные Единицы высоты законны, ADR-0011 §А.1).
 */
function hashRamps(ramps: readonly RampDef[] | undefined): void {
  if (ramps === undefined || ramps.length === 0) return;
  tag('ramps');
  word(ramps.length);
  for (const r of ramps) {
    str(r.axis);
    num(r.x);
    num(r.y);
    num(r.w);
    num(r.h);
    num(r.from);
    num(r.to);
  }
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
  hashPitch(p.pitch);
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
  // Высота снаряда — состояние, не производная (ADR-0008 п. 9). Правило
  // стабильности (шапка, п. 10): всегда тег «есть» + биты f64; за отсутствие
  // (переходный `?` поля, types.ts) — высота глаз на плоской карте, та же,
  // что sim выдаёт на плоской карте с Ф2. Тега «нет» в потоке нет.
  byte(1);
  num(p.z ?? FLAT_PROJECTILE_Z);
  str(p.spriteKey);
}

/**
 * Канал fx (SUMWOLF-308): сегменты Огненной струи Проповедника. Условная
 * секция — как слои огня (hashFireLayer): пустой канал НЕ ПИШЕТ НИЧЕГО,
 * поэтому поток байт Рейда без струи — прежний бит в бит (СЛ-0; raid-1
 * Кукловода, все фикстуры смоуков). Наличие — тег секции, число записей и
 * поля каждой: x, y, z, angle — биты f64, spriteKey — строкой. Идёт за
 * снарядами, до Отряда. FxSnapshot.untilTick (SUMWOLF-374) НЕ пишется:
 * производная тика выстрела, запись меняла бы поток на каждом тике струи
 * (шапка, «ЧТО НЕ ХЕШИРУЕТСЯ» и журнал тега); включать его — только с
 * подъёмом тега тем же коммитом.
 */
function hashFx(fx: readonly FxSnapshot[]): void {
  if (fx.length === 0) return;
  tag('fx');
  word(fx.length);
  for (const f of fx) {
    num(f.x);
    num(f.y);
    num(f.z);
    num(f.angle);
    str(f.spriteKey);
  }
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
  tag('sumwolf/state/3');
  word(seed >>> 0);
  tag('tick');
  num(snap.tick);
  tag('map');
  num(snap.map.width);
  num(snap.map.height);
  for (const c of snap.map.cells) num(c);
  hashHeights('floorH', snap.map, 0, snap.map.floorH);
  hashHeights('ceilH', snap.map, HEIGHT_UNITS_PER_CELL, snap.map.ceilH);
  // Параметры рамп (ADR-0011 §А.4): условно — Рейд без рамп ничего не добавляет.
  hashRamps(snap.map.ramps);
  // Слои огня (SUMWOLF-267): условно — Рейд без огня в поток ничего не добавляет.
  hashFireLayer('fire', snap.map.fire);
  hashFireLayer('fireAura', snap.map.fireAura);
  tag('doors');
  for (const d of snap.doors) hashDoor(d);
  tag('entities');
  for (const e of snap.entities) hashEntity(e);
  tag('projectiles');
  for (const p of snap.projectiles) hashProjectile(p);
  // Канал fx (SUMWOLF-308): условно — кадр без струи в поток ничего не добавляет.
  hashFx(snap.fx);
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
