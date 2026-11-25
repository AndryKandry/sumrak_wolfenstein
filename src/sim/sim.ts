/**
 * Детерминированная симуляция (ADR-0002): fixed timestep 60 Гц, независимая
 * от rAF. В src/sim ЗАПРЕЩЕНЫ Math.random(), Date.now(), обращение к DOM —
 * случайность только через makeRng(сид) из ./rng (ИИ и разброс урона появятся
 * в SUMWOLF-3+; сид рейда хранится с первого дня).
 *
 * Команды входят через интерфейс CommandSink (контракт net): Sim — терминальное
 * звено, apply() кладёт команду в очередь, применение — на границе тика в
 * порядке прибытия. Это гранулярность детерминизма: в коопе время прихода
 * команды по сети не влияет на результат — важен только тик.
 */
import type { Command, IntentDir } from './commands';
import type { CommandSink } from '../net/sink';
import { PLAYER_SPAWN, STUB_MAP } from './world';
import type { Snapshot } from './types';

/** Частота тиков симуляции. */
export const TICK_HZ = 60;
/** Длительность тика, мс (float — аккумулятор компенсирует дробную часть). */
export const TICK_MS = 1000 / TICK_HZ;
/** Длительность тика, сек — единица для скоростей «в секунду». */
const TICK_SEC = 1 / TICK_HZ;

const MOVE_SPEED = 3; // клетки/сек
const TURN_SPEED = Math.PI * 1.5; // рад/сек
const PLAYER_RADIUS = 0.2; // в клетках, для коллизий со стенами

interface PlayerState {
  x: number;
  y: number;
  angle: number;
  moveIntent: IntentDir;
  turnIntent: IntentDir;
  weaponSlot: number;
}

export class Sim implements CommandSink {
  /** Сид рейда (ADR-0002: фиксирован для повторяемости). */
  readonly seed: number;

  private tick = 0;
  private accMs = 0;
  private readonly pending: Command[] = [];
  private readonly map = STUB_MAP;
  private readonly player: PlayerState;

  constructor(seed: number) {
    this.seed = seed;
    this.player = {
      x: PLAYER_SPAWN.x,
      y: PLAYER_SPAWN.y,
      angle: PLAYER_SPAWN.angle,
      moveIntent: 0,
      turnIntent: 0,
      weaponSlot: 1, // стартовый пистолет (слот 2 арсенала [game])
    };
  }

  /** CommandSink: точка входа команд. Немедленный приём, применение — на тике. */
  apply(cmd: Command): void {
    this.pending.push(cmd);
  }

  /**
   * Продвижение времени: накапливает реальный dt и выполняет целое число
   * тиков по 1/60 с. Детерминизм: одно и то же число тиков + одна и та же
   * очередь команд → одно и то же состояние. Дробный остаток живёт в
   * аккумуляторе, а не выбрасывается.
   */
  update(dtMs: number): void {
    this.accMs += dtMs;
    while (this.accMs >= TICK_MS) {
      this.accMs -= TICK_MS;
      this.step();
    }
  }

  /** Свежий иммутабельный снапшот для render/audio. */
  getSnapshot(): Snapshot {
    const p = this.player;
    return {
      tick: this.tick,
      map: this.map,
      player: { x: p.x, y: p.y, angle: p.angle, weaponSlot: p.weaponSlot },
    };
  }

  private step(): void {
    for (const cmd of this.pending) this.handleCommand(cmd);
    this.pending.length = 0;

    const p = this.player;
    p.angle += p.turnIntent * TURN_SPEED * TICK_SEC;
    if (p.moveIntent !== 0) {
      const dist = p.moveIntent * MOVE_SPEED * TICK_SEC;
      this.tryMove(p.x + Math.cos(p.angle) * dist, p.y + Math.sin(p.angle) * dist);
    }

    this.tick++;
  }

  private handleCommand(cmd: Command): void {
    switch (cmd.kind) {
      case 'move':
        this.player.moveIntent = cmd.dir;
        break;
      case 'turn':
        this.player.turnIntent = cmd.dir;
        break;
      case 'use':
        this.use();
        break;
      case 'fire':
        this.fire();
        break;
      case 'switch':
        this.switchWeapon();
        break;
    }
  }

  /** Заглушки SUMWOLF-3+ (двери/подбор, урон, арсенал) — фиксируют точки роста. */
  private use(): void {}

  private fire(): void {}

  private switchWeapon(): void {
    const slots = 6; // арсенал [game]: 6+ слотов (GLOSSARY)
    this.player.weaponSlot = (this.player.weaponSlot + 1) % slots;
  }

  /** Скольжение вдоль стен: оси применяются независимо. */
  private tryMove(nx: number, ny: number): void {
    const p = this.player;
    if (!this.blocked(nx, p.y)) p.x = nx;
    if (!this.blocked(p.x, ny)) p.y = ny;
  }

  /** Свободна ли позиция целиком с учётом радиуса игрока. */
  private blocked(x: number, y: number): boolean {
    const r = PLAYER_RADIUS;
    return (
      this.isWall(x - r, y - r) ||
      this.isWall(x + r, y - r) ||
      this.isWall(x - r, y + r) ||
      this.isWall(x + r, y + r)
    );
  }

  private isWall(x: number, y: number): boolean {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= this.map.width || cy >= this.map.height) return true;
    return (this.map.cells[cy * this.map.width + cx] ?? 1) !== 0;
  }
}
