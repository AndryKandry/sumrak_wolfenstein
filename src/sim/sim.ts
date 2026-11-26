/**
 * Детерминированная симуляция (ADR-0002): fixed timestep 60 Гц, независимая
 * от rAF. В src/sim ЗАПРЕЩЕНЫ Math.random(), Date.now(), обращение к DOM —
 * случайность только через makeRng(сид) из ./rng: сид Рейда задаёт сдвиги фаз
 * анимаций, патруль и разброс врагов.
 *
 * Команды входят через интерфейс CommandSink (контракт net): Sim — терминальное
 * звено, apply() кладёт команду в очередь, применение — на границе тика в
 * порядке прибытия. Это гранулярность детерминизма: в коопе время прихода
 * команды по сети не влияет на результат — важен только тик.
 *
 * Порядок тика фиксирован, от него зависит детерминизм (stepSim):
 *  1. команды → намерения и разовые действия оперативника;
 *  2. оперативник: поворот, шаг, пропуска, Точка эвакуации;
 *  3. двери, логово (куклы и Кукловод — boss.ts);
 *  4. сущности по возрастанию id: решение ИИ (ai.ts), шаг, атака, анимация;
 *  5. счёт тика, окно событий, исход Рейда.
 *
 * СТРОЕНИЕ. Ядро — функциональное: состояние (state.ts, SimState) и системы над
 * ним (ai.ts, boss.ts, combat.ts, player.ts, arsenal.ts). Класс Sim — оболочка: очередь команд, аккумулятор времени,
 * снапшот. Смоуки работают с ядром напрямую.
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
import { createRaidMap } from './data/raid-map';
import type { RaidDataWithEvacPos } from './world';
import { TIMER } from './data/stats';
import { isSolidBody } from './entities';
import { stepEnemy } from './ai';
import { stepPuppets } from './boss';
import { stepPlayer, useDoor } from './player';
import { cycleWeapon, selectSlot } from './arsenal';
import { createSimState, snapshotOf, type SimState } from './state';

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

  syncSolids(s);
  stepPlayer(s);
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
 * Оператора, пустой слот) sim не применяет; недопустимые данные (slot вне
 * 0..5, delta не конечное число) отбрасывает без исключения — ввод внешнее
 * событие, а не данные Рейда (commands.ts).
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
      cycleWeapon(s.player.arsenal, s.tick);
      break;
    case 'select':
      selectSlot(s.player.arsenal, cmd.slot, s.tick);
      break;
    default:
      // trigger, fire, scheme, special, angleDelta — системы SUMWOLF-5/6.
      break;
  }
}

/** Твёрдые тела тика: оперативник и живые враги. Предметы и убитые не мешают. */
function syncSolids(s: SimState): void {
  const solids = s.solids;
  solids.length = 0;
  solids.push(s.player);
  for (const e of s.entities) {
    if (isSolidBody(e)) solids.push(e);
  }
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
  constructor(seed: number, raid: RaidDataWithEvacPos = createRaidMap(), classId: string = '') {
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
