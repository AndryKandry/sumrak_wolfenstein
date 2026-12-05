/**
 * Детерминированная симуляция (ADR-0002): fixed timestep 60 Гц, независимая
 * от rAF. В src/sim ЗАПРЕЩЕНЫ Math.random(), Date.now(), обращение к DOM —
 * случайность только через makeRng(сид) из ./rng: сид Рейда задаёт сдвиги фаз
 * анимаций, патруль, разброс врагов и оперативника и боль. Между машинами
 * (ADR-0007 п. 7, SUMWOLF-159): sin/cos/atan2/acos — только из ./math (биты
 * одинаковы в любом движке, libm — нет), отпечаток состояния для транспорта —
 * stateHash().
 *
 * Команды входят через интерфейс CommandSink (контракт net): Sim — терминальное
 * звено, apply() кладёт команду в очередь, применение — на границе тика в
 * порядке (номер места, прибытие). Это гранулярность детерминизма: в коопе
 * время прихода команды по сети на результат не влияет — важен только тик.
 *
 * ОТРЯД (ADR-0007; SUMWOLF-148). В Рейде от одного до SQUAD_MAX оперативников
 * — Отряд; сингл — Отряд из одного, и порядок тика для него прежний.
 *  - СОСТАВ входит один раз, при создании Рейда: `new Sim(сид, рейд, класс
 *    места 0, [классы мест 1..N−1])`. Вызовы с двумя-тремя аргументами — сингл
 *    и фикстуры смоуков — не меняются.
 *  - КОМАНДЫ С АДРЕСАТОМ (PlayerCommand, commands.ts): `playerId` — номер
 *    места; нет поля — место 0. Команда не по адресу отбрасывается без
 *    исключения: номер вне Отряда (вне 0..SQUAD_MAX−1) или погибшему — как
 *    slot вне 1..6.
 *  - ПОРЯДОК ТИКА. Каждый этап обходит Отряд по возрастанию номера. Команды
 *    применяются по (номер места, прибытие): кто бы что ни нажал раньше в
 *    пределах тика, у двери, у аптечки и в очереди патронов спорящих решает
 *    меньший номер (ADR-0007 п. 3). Шаги всех — раньше выстрелов всех.
 *  - RNG один на Рейд; порядок его чтения следует из того же обхода.
 *
 * Порядок тика фиксирован, от него зависит детерминизм (stepSim):
 *  1. команды → намерения и разовые действия оперативников, в том числе
 *     способность класса (special, abilities.ts), — по (номер, прибытие);
 *  2. способности: распад Силовых полей, регенерация Щита Сил, расход и
 *     восстановление Ауры, ввод инъектора (abilities.ts) — до шага и до
 *     ударов этого тика: включённая Аура уже действует на врагов;
 *  3. оперативники (по номеру): поворот, шаг, кадр — затем подборы под ногами
 *     и Точка эвакуации каждого;
 *  4. оружие (по номеру): выстрел и начало перезарядки, завершение
 *     перезарядки (weapons.ts) — луч уходит из позиции и под углом этого тика,
 *     раньше шага врагов; затем снаряды «Шара» (perseus.ts) — один раз на тик;
 *  5. двери, логово (куклы и Кукловод — boss.ts);
 *  6. сущности по возрастанию id: решение ИИ (ai.ts), шаг, атака, анимация;
 *  7. счёт тика, окно событий, исход Рейда.
 *
 * СТРОЕНИЕ. Ядро — функциональное: состояние (state.ts, SimState) и системы над
 * ним (ai.ts, boss.ts, combat.ts, player.ts, weapons.ts, arsenal.ts,
 * perseus.ts, abilities.ts, fields.ts). Класс Sim — оболочка: очередь команд,
 * аккумулятор времени, снапшот. Смоуки работают с ядром напрямую.
 *
 * Исход Рейда (A-4) замораживает мир: с тика, когда он наступил, команды не
 * принимаются и время не идёт — финальный снимок побайтно стабилен, Таймер
 * необратимости на экране итогов не уходит. Исход один на Отряд: 'death' —
 * когда погибли все, 'evacuation' — когда любой живой дошёл до Точки.
 *
 * Наружу — только getSnapshot(): свежие объекты без ссылок на состояние sim;
 * и stateHash() — тот же снапшот, свёрнутый в отпечаток для транспорта.
 */
import type { PlayerCommand } from './commands';
import type { CommandSink } from '../net/sink';
import type { RaidMapData } from './data/raid-map';
import { DIFFICULTY } from './data/stats';
import { isSolidBody } from './entities';
import { stateHashOf } from './hash';
import { stepEnemy } from './ai';
import { stepPuppets } from './boss';
import { applySpecial, stepAbilities } from './abilities';
import { checkEvacuation, clampPitch, collectItems, stepPlayer, unlockDroppedItems, useDoor, type PlayerState } from './player';
import { applyFire, applyScheme, applySelect, applySwitch, applyTrigger, stepWeapons } from './weapons';
import { stepProjectiles } from './perseus';
import { createSimState, snapshotOf, syncOccupancy, type SimState } from './state';
import { TICK_HZ } from './tick';
import { DIFFICULTY_DEFAULT, type DifficultyId, type Snapshot } from './types';

/** Частота тиков симуляции — из листового модуля tick.ts (A-7); здесь только переэкспорт. */
export { TICK_HZ } from './tick';
/** Длительность тика, мс (float — аккумулятор компенсирует дробную часть). */
export const TICK_MS = 1000 / TICK_HZ;

/**
 * Один тик Рейда: применить команды и продвинуть мир. Сердце симуляции —
 * функция, а не метод: смоуки зовут её на состоянии из createSimState().
 *
 * Команды — с адресатом или без (PlayerCommand): команда без playerId и команда
 * с playerId 0 — одно и то же, ведёт оперативника места 0.
 *
 * Рейд с наступившим исходом не шагает — мир замер.
 */
export function stepSim(s: SimState, commands: readonly PlayerCommand[]): void {
  if (s.outcome !== undefined) return;

  applyCommands(s, commands);

  stepAbilities(s);
  syncSolids(s);
  // Этапы тика — по Отряду по возрастанию номера: шаги всех раньше выстрелов
  // всех (ADR-0007 п. 3). Живые на момент syncSolids; погибает оперативник
  // только в шаге врагов — позже этих этапов.
  for (const p of s.players) {
    if (!p.dead) stepPlayer(s, p);
  }
  unlockDroppedItems(s);
  for (const p of s.players) {
    if (!p.dead) collectItems(s, p);
  }
  for (const p of s.players) {
    if (!p.dead) checkEvacuation(s, p);
  }
  for (const p of s.players) {
    if (!p.dead) stepWeapons(s, p);
  }
  stepProjectiles(s);
  s.doors.step(s.tick);
  stepPuppets(s);
  for (const e of s.entities) {
    if (e.dead || e.removed || e.ai === null) continue;
    // Кукла в ожидании и в подъёме стоит: её поднимает boss.ts.
    if (e.puppetState !== null && e.puppetState !== 'active') continue;
    stepEnemy(e, s);
  }

  s.tick++;
  s.events.prune(s.tick);
  // Таймер необратимости истёк: остаток 0 на этом тике — провал Рейда.
  // Длительность — per-raid, по Сложности Рейда ([К] СЛ-3, SUMWOLF-301):
  // DIFFICULTY[s.difficulty].raidSeconds × TICK_HZ — 840/720/660/630 с. На
  // «Глубине» (дефолт) 720 × 60 = 43 200 = TIMER.totalTicks бит в бит
  // (инвариант СЛ-0; равенство константе сверяет смоук — stats.ts §2А).
  if (s.outcome === undefined && s.tick >= DIFFICULTY[s.difficulty].raidSeconds * TICK_HZ) s.outcome = 'fail';
}

/**
 * Команды тика → оперативники, по (номер места, прибытие) (ADR-0007 п. 3):
 * отряд обходится по местам, внутри места команды идут в порядке прихода.
 * Кто именно нажал раньше в пределах тика, на результат не влияет — у двери,
 * предмета и в очереди патронов спорящих решает меньший номер.
 *
 * Адресат — поле playerId: нет поля (undefined) — место 0, сингл. Явный null —
 * не «нет поля», а мусор транспорта: отбрасывается, как и любой адресат вне
 * Отряда — номер не число или вне 0..SQUAD_MAX−1, места нет в этом Рейде,
 * оперативник погиб — без исключения, как slot вне 1..6 (commands.ts): ввод —
 * внешнее событие, один сбойный пакет не должен ронять симуляцию у всех
 * клиентов lockstep. Строгое равенство с номером живого места — вся проверка:
 * '1', 1.5, null и прочее ни одному месту не равны.
 */
function applyCommands(s: SimState, commands: readonly PlayerCommand[]): void {
  for (let seat = 0; seat < s.players.length; seat++) {
    const p = s.players[seat];
    if (p === undefined || p.dead) continue;
    for (const cmd of commands) {
      // Место 0 — только когда поля нет; `?? 0` тащил бы на место 0 и null.
      const addressee = cmd.playerId === undefined ? 0 : cmd.playerId;
      if (addressee === seat) applyCommand(s, p, cmd);
    }
  }
}

/**
 * Граница приращения угла за одну команду angleDelta, рад (SUMWOLF-192):
 * допустимо конечное число с |delta| ≤ ANGLE_DELTA_MAX — включительно.
 *
 * ДУБЛЬ ANGLE_DELTA_MAX из ADR-0007 §7.1 (net/protocol.ts): sim не импортирует
 * net — транспорт над sim, а не под ним (ADR-0004/0006); одно значение в двух
 * слоях — плата за направление зависимости, его сверяют смоуки tests/sim и
 * tests/net. Изменить здесь — изменить и там.
 *
 * Второй рубеж границы. Первый — транспорт (isEncodableCommand кодировщика и
 * декодер пакета), но applyCommand — звено на пути «команда → угол», и при
 * разрыве первого (иной транспорт, ввод мимо codec) Number.MAX_VALUE дважды за
 * тик дали бы angle = Infinity необратимо — Исход Рейда замораживает мир.
 * Сим не доверяет транспорту. Правило общее с slot вне 1..6: недопустимая
 * команда отбрасывается целиком (не clamp — sim не чинит чужие данные, границу
 * держит транспорт), без исключения и без последствий для остальных команд
 * тика.
 */
export const ANGLE_DELTA_MAX = 100;

/**
 * Команда → намерение или разовое действие оперативника `p`. «Не к месту»
 * (Схема не у Оператора, пустой слот, способность не готова) sim не применяет;
 * недопустимые данные (slot вне 1..6 — номер слота Арсенала, delta не конечное
 * число или |delta| > ANGLE_DELTA_MAX) отбрасывает без исключения — ввод внешнее
 * событие, а не данные Рейда (commands.ts); отбраковка одной команды не трогает
 * остальные команды тика.
 *
 * Переключатель исчерпывающий: вид команды без ветки не компилируется (never).
 */
function applyCommand(s: SimState, p: PlayerState, cmd: PlayerCommand): void {
  switch (cmd.kind) {
    case 'move':
      p.moveIntent = cmd.dir;
      break;
    case 'strafe':
      // Движение в стороны (SUMWOLF-312): уровень, как move — присваивание,
      // повтор уровня сим не замечает (шапка commands.ts).
      p.strafeIntent = cmd.dir;
      break;
    case 'turn':
      p.turnIntent = cmd.dir;
      break;
    case 'use':
      useDoor(s, p);
      break;
    case 'switch':
      applySwitch(s, p);
      break;
    case 'select':
      applySelect(s, p, cmd.slot);
      break;
    case 'trigger':
      applyTrigger(s, p, cmd.held === true);
      break;
    case 'fire':
      applyFire(s, p);
      break;
    case 'scheme':
      applyScheme(s, p);
      break;
    case 'angleDelta':
      // Mouse-look складывается с поворотом клавишами на том же тике (player.ts).
      // Граница та же, что в кодировщике и декодере (≤, не <): ±100 проходит.
      if (Number.isFinite(cmd.delta) && Math.abs(cmd.delta) <= ANGLE_DELTA_MAX) p.angleDelta += cmd.delta;
      break;
    case 'pitchDelta':
      // Наклон взгляда (ADR-0010 §Б.1): целые единицы 1/256. Нецелое, NaN,
      // ±Infinity и не-число — отброс без исключения (шапка commands.ts);
      // Number.isInteger покрывает все случаи. Фронт: сумма за тик копится в
      // аккумуляторе и применяется шагом оперативника с зажимом ±192
      // (player.ts, stepPlayer — [К] ПР-2).
      if (Number.isInteger(cmd.delta)) p.pitchDelta += cmd.delta;
      break;
    case 'pitchSet':
      // Абсолютная установка Наклона — сброс в нейтраль Home/LT (ADR-0010
      // §Б.2). Валидация та же; sim зажимает значение в предел сразу
      // (clampPitch/PITCH.maxUnits, player.ts) — команда абсолютная,
      // аккумулятор не трогает.
      if (Number.isInteger(cmd.pitch)) p.pitch = clampPitch(cmd.pitch);
      break;
    case 'special':
      // Способность класса — по classId (abilities.ts).
      applySpecial(s, p);
      break;
    default: {
      // Исчерпывающе: вид команды без ветки не компилируется (never) — так
      // special не «проглатывалась» молча до SUMWOLF-6. А объект без вида
      // контракта, пришедший без типов, — сбойный пакет: отбрасывается без
      // исключения, как slot вне 1..6 (commands.ts) — один пакет не должен
      // ронять симуляцию у всех клиентов lockstep.
      const unhandled: never = cmd;
      return unhandled;
    }
  }
}

/**
 * Тела и цели тика: живые оперативники (по местам) и живые враги. Предметы,
 * убитые и погибшие оперативники не мешают. Тем же проходом по entities —
 * список живых врагов для ИИ (SimState.enemies); все три массива
 * переиспользуются, нового на каждый вопрос ИИ не появляется. Вместе с ними —
 * карта занятия клеток (state.ts, syncOccupancy): по ней враги обходят
 * союзников полем пути (SUMWOLF-47).
 *
 * Для врага каждый живой оперативник — тело (solids), каким был один;
 * оперативники друг для друга не тела — их шаг читает только enemies.
 */
function syncSolids(s: SimState): void {
  const solids = s.solids;
  const enemies = s.enemies;
  const targets = s.targets;
  solids.length = 0;
  enemies.length = 0;
  targets.length = 0;
  for (const p of s.players) {
    if (p.dead) continue;
    solids.push(p);
    targets.push(p);
  }
  for (const e of s.entities) {
    if (!isSolidBody(e)) continue;
    solids.push(e);
    enemies.push(e);
  }
  syncOccupancy(s);
}

export class Sim implements CommandSink {
  /** Сид Рейда (ADR-0002: фиксирован для повторяемости). */
  readonly seed: number;

  private readonly s: SimState;
  private accMs = 0;
  private readonly pending: PlayerCommand[] = [];

  /**
   * Рейд из данных карты — ОБЯЗАТЕЛЬНЫЙ второй аргумент (ADR-0009 п. Б: Sim
   * не знает конкретных карт, единственный их источник — реестр data/raids.ts;
   * точка сборки передаёт карту из него, фикстуры смоуков — createRaidMap()
   * или STUB_RAID из world.ts — той же формы). Третий — класс оперативника
   * места 0 (ADR-0006): входит один раз, при создании Рейда; '' — Рейд без
   * класса. Четвёртый — состав Отряда: классы оперативников мест 1..N−1 по
   * возрастанию места (ADR-0007 п. 3); пуст (по умолчанию) — Отряд из одного,
   * сингл. Пятый — Сложность Рейда (SUMWOLF-260/301): ключ пресета
   * (DifficultyId), по умолчанию DIFFICULTY_DEFAULT = 'depth' — Рейд побайтно
   * прежний. Входит один раз, при создании, как класс и состав Отряда; вызовы
   * сингла и фикстур смоуков с двумя-четырьмя аргументами не меняются. Точка
   * сборки передаёт выбор экрана «Сложность» (ui); сетевой путь протокола v3
   * пятого аргумента не передаёт — все клиенты на дефолте (types.ts,
   * DifficultyId; StartMsg.difficulty — версия 4).
   */
  constructor(
    seed: number,
    raid: RaidMapData,
    classId: string = '',
    squad: readonly string[] = [],
    difficulty: DifficultyId = DIFFICULTY_DEFAULT,
  ) {
    this.seed = seed;
    this.s = createSimState(seed, raid, classId, squad, difficulty);
  }

  /** CommandSink: точка входа команд — с адресатом (playerId) или без него (место 0). Немедленный приём, применение — на тике. */
  apply(cmd: PlayerCommand): void {
    // Рейд закончен: ввод больше ничего не меняет (и не копится в очереди).
    if (this.s.outcome !== undefined) return;
    this.pending.push(cmd);
  }

  /**
   * Продвижение времени: накапливает реальный dt и выполняет целое число
   * тиков по 1/60 с. Детерминизм: одно и то же число тиков + одна и та же
   * очередь команд → одно и то же состояние. Дробный остаток живёт в
   * аккумуляторе, а не выбрасывается и на состояние не влияет.
   */
  update(dtMs: number): void {
    if (this.s.outcome !== undefined) return;
    this.accMs += dtMs;
    while (this.accMs >= TICK_MS) {
      this.accMs -= TICK_MS;
      stepSim(this.s, this.pending);
      this.pending.length = 0;
    }
  }

  /** Свежий иммутабельный снапшот для render/audio/ui (state.ts, snapshotOf). */
  getSnapshot(): Snapshot {
    return snapshotOf(this.s);
  }

  /**
   * Хеш состояния Рейда — 8 hex-цифр (u32) по каноническим полям снапшота и сиду
   * (hash.ts; ADR-0007 п. 7 «Детерминизм между машинами», SUMWOLF-159). Для
   * транспорта lockstep: раз в N тиков (N выбирает транспорт, SUMWOLF-160)
   * клиенты обмениваются отпечатком одного и того же тика — разошлись, Рейд
   * восстанавливается журналом. Детерминизм (ADR-0002) и математика
   * (math.ts) дают равные хеши у всех, кто применил те же команды; события в
   * хеш не входят (hash.ts). Состояния не меняет, время не читает.
   */
  stateHash(): string {
    return stateHashOf(this.s);
  }
}
