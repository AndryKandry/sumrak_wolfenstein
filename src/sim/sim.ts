/**
 * Детерминированная симуляция (ADR-0002): fixed timestep 60 Гц, независимая
 * от rAF. В src/sim ЗАПРЕЩЕНЫ Math.random(), Date.now(), обращение к DOM —
 * случайность только через makeRng(сид) из ./rng: сид Рейда задаёт сдвиги фаз
 * анимаций, патруль, разброс врагов и оперативника и боль.
 *
 * Команды входят через интерфейс CommandSink (контракт net): Sim — терминальное
 * звено, apply() кладёт команду в очередь, применение — на границе тика в
 * порядке прибытия. Это гранулярность детерминизма: в коопе время прихода
 * команды по сети не влияет на результат — важен только тик.
 *
 * Порядок тика фиксирован, от него зависит детерминизм (stepSim):
 *  1. команды → намерения и разовые действия оперативника, в том числе
 *     способность класса (special, abilities.ts);
 *  2. способности: распад Силовых полей, регенерация Щита Сил, расход и
 *     восстановление Ауры, ввод инъектора (abilities.ts) — до шага и до
 *     ударов этого тика: включённая Аура уже действует на врагов;
 *  3. оперативник: поворот, шаг, подборы, Точка эвакуации;
 *  4. оружие: выстрел и начало перезарядки, завершение перезарядки, снаряды
 *     (weapons.ts) — луч уходит из позиции и под углом этого тика, раньше
 *     шага врагов;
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
 * необратимости на экране итогов не уходит.
 *
 * Наружу — только getSnapshot(): свежие объекты без ссылок на состояние sim.
 */
import type { Command } from './commands';
import type { CommandSink } from '../net/sink';
import type { Snapshot } from './types';
import { TICK_HZ } from './tick';
import { createRaidMap, type RaidMapData } from './data/raid-map';
import { TIMER } from './data/stats';
import { isSolidBody } from './entities';
import { stepEnemy } from './ai';
import { stepPuppets } from './boss';
import { applySpecial, stepAbilities } from './abilities';
import { stepPlayer, useDoor } from './player';
import { applyFire, applyScheme, applySelect, applySwitch, applyTrigger, stepWeapons } from './weapons';
import { createSimState, snapshotOf, syncOccupancy, type SimState } from './state';

/** Частота тиков симуляции — из листового модуля tick.ts (A-7); здесь только переэкспорт. */
export { TICK_HZ } from './tick';
/** Длительность тика, мс (float — аккумулятор компенсирует дробную часть). */
export const TICK_MS = 1000 / TICK_HZ;

/**
 * Один тик Рейда: применить команды и продвинуть мир. Сердце симуляции —
 * функция, а не метод: смоуки зовут её на состоянии из createSimState().
 *
 * Рейд с наступившим исходом не шагает — мир замер.
 */
export function stepSim(s: SimState, commands: readonly Command[]): void {
  if (s.outcome !== undefined) return;

  for (const cmd of commands) applyCommand(s, cmd);

  stepAbilities(s);
  syncSolids(s);
  stepPlayer(s);
  stepWeapons(s);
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
  if (s.outcome === undefined && s.tick >= TIMER.totalTicks) s.outcome = 'fail';
}

/**
 * Команда → намерение или разовое действие. «Не к месту» (Схема не у
 * Оператора, пустой слот, способность не готова) sim не применяет;
 * недопустимые данные (slot вне 1..6 — номер слота Арсенала, delta не конечное
 * число) отбрасывает без исключения — ввод внешнее событие, а не данные Рейда
 * (commands.ts).
 *
 * Переключатель исчерпывающий: вид команды без ветки не компилируется (never).
 */
function applyCommand(s: SimState, cmd: Command): void {
  switch (cmd.kind) {
    case 'move':
      s.player.moveIntent = cmd.dir;
      break;
    case 'turn':
      s.player.turnIntent = cmd.dir;
      break;
    case 'use':
      useDoor(s);
      break;
    case 'switch':
      applySwitch(s);
      break;
    case 'select':
      applySelect(s, cmd.slot);
      break;
    case 'trigger':
      applyTrigger(s, cmd.held === true);
      break;
    case 'fire':
      applyFire(s);
      break;
    case 'scheme':
      applyScheme(s);
      break;
    case 'angleDelta':
      // Mouse-look складывается с поворотом клавишами на том же тике (player.ts).
      if (Number.isFinite(cmd.delta)) s.player.angleDelta += cmd.delta;
      break;
    case 'special':
      // Способность класса — по classId (abilities.ts).
      applySpecial(s);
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
 * Твёрдые тела тика: оперативник и живые враги. Предметы и убитые не мешают.
 * Тем же проходом по entities — список живых врагов для ИИ (SimState.enemies):
 * оба массива переиспользуются, нового на каждый вопрос ИИ не появляется.
 * Вместе с ними — карта занятия клеток (state.ts, syncOccupancy): по ней враги
 * обходят союзников полем пути (SUMWOLF-47).
 */
function syncSolids(s: SimState): void {
  const solids = s.solids;
  const enemies = s.enemies;
  solids.length = 0;
  enemies.length = 0;
  solids.push(s.player);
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
  private readonly pending: Command[] = [];

  /**
   * Рейд из данных карты (createRaidMap — авторская карта среза). Вторым
   * аргументом передаётся иной Рейд той же формы — фикстура смоуков
   * (world.ts, STUB_RAID). Третий — класс оперативника (ADR-0006): входит
   * один раз, при создании Рейда; '' — Рейд без класса.
   */
  constructor(seed: number, raid: RaidMapData = createRaidMap(), classId: string = '') {
    this.seed = seed;
    this.s = createSimState(seed, raid, classId);
  }

  /** CommandSink: точка входа команд. Немедленный приём, применение — на тике. */
  apply(cmd: Command): void {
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
}
