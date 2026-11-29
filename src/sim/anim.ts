/**
 * Анимация сущностей: вход в состояние и фаза на тике.
 *
 * Анимация считается в тиках sim, а не по времени кадра (ADR-0002): одна и та
 * же история тиков даёт те же фазы при любой частоте кадров. Какие кадры
 * соответствуют ключу и фазе, решает рендер по данным src/assets (ADR-0004).
 *
 * Модуль листовой (без импортов, кроме типов): его импортируют и entities.ts,
 * и ai.ts — решения ИИ запускают анимации, а состояние сущности описано
 * в entities.ts (тип AnimState ниже, чтобы цикла не было).
 */
import type { EntityAnim, PuppetState } from './types';

/**
 * Период циклической анимации, тики. ЗАГЛУШКА таймингов: число кадров зададут
 * src/assets; период остаётся в тиках sim.
 */
export const IDLE_PERIOD_TICKS = 90;
export const WALK_PERIOD_TICKS = 20;

/**
 * Ядро состояния анимации — то, что пишет вход в анимацию и что читает фаза.
 * Расширяют его EntityState (entities.ts; AnimState) и оперативник
 * (PlayerState, player.ts): кадр оперативника считается той же конвенцией,
 * что у сущностей (контракт PlayerSnapshot.anim/animPhase, ADR-0007).
 */
export interface AnimCore {
  anim: EntityAnim;
  /** Тик входа в текущую анимацию. */
  animTick: number;
  /** Длительность разовой анимации (attack/pain/death), тиков. */
  animTicks: number;
}

/**
 * Часть состояния сущности, по которой считается анимация. EntityState
 * (entities.ts) расширяет её.
 */
export interface AnimState extends AnimCore {
  /** Сдвиг циклической анимации 0..1 из сида Рейда: сущности не двигаются в ногу. */
  readonly phaseOffset: number;
  /** Состояние куклы (GLOSSARY «Кукла»); null — не кукла. */
  puppetState: PuppetState | null;
}

/**
 * Войти в анимацию. Циклическая (idle/walk) не перезапускается, пока идёт, —
 * фаза непрерывна от тика к тику. Разовая (attack/pain/death) начинается
 * заново с каждым вызовом: повторный удар перезапускает боль.
 *
 * `durationTicks` — длительность разовой анимации; задаёт система, которая её
 * запускает: у врага — замах атаки, COMBAT.painTicks и COMBAT.deathTicks
 * (data/stats.ts); у оперативника — тот же COMBAT.deathTicks и один тик
 * кадра атаки (weapons.ts).
 */
export function startAnim(e: AnimCore, anim: EntityAnim, tick: number, durationTicks = 0): void {
  const looping = anim === 'idle' || anim === 'walk';
  if (looping && e.anim === anim) return;
  e.anim = anim;
  e.animTick = tick;
  e.animTicks = durationTicks;
}

/**
 * Подъём куклы (puppetState 'rising'): боевых кадров ещё нет, anim остаётся
 * 'idle', но фаза — разовый прогресс телеграфа 0..1 за `riseTicks`. Цикл
 * простоя перезапускается с тика подъёма, поэтому поля ставятся напрямую:
 * startAnim циклическую анимацию не перезапускает.
 */
export function startRise(e: AnimCore, tick: number, riseTicks: number): void {
  e.anim = 'idle';
  e.animTick = tick;
  e.animTicks = riseTicks;
}

/** Возврат в ожидание (puppetState 'dormant'): цикл простоя начинается заново. */
export function startDormant(e: AnimCore, tick: number): void {
  e.anim = 'idle';
  e.animTick = tick;
  e.animTicks = 0;
}

/** Фаза циклической анимации 0..1: прошло `ticks` с её начала. */
function loopPhase(ticks: number, period: number, offset: number): number {
  return (ticks / period + offset) % 1;
}

/**
 * Фаза без исключения куклы: циклические идут по кругу со сдвигом `offset`,
 * разовая доходит до 1 и замирает, пока тело не выйдет из состояния.
 */
function corePhase(e: AnimCore, tick: number, offset: number): number {
  const t = tick - e.animTick;
  if (e.anim === 'idle') return loopPhase(t, IDLE_PERIOD_TICKS, offset);
  if (e.anim === 'walk') return loopPhase(t, WALK_PERIOD_TICKS, offset);
  return e.animTicks > 0 ? Math.min(1, t / e.animTicks) : 1;
}

/**
 * Прогресс анимации 0..1 на тике sim. Циклические идут по кругу с периодом;
 * разовая доходит до 1 и замирает, пока сущность не выйдет из состояния.
 *
 * Смерть (SUMWOLF-139) — разовая на COMBAT.deathTicks, из которой сущность
 * уже не выходит: фаза идёт от тика гибели и замирает на 1 — это труп.
 * Считается общей веткой разовых; снимок убитого её не подменяет
 * (entities.ts, toEntitySnapshot).
 *
 * Исключение — подъём куклы (puppetState 'rising'): боевых кадров у неё ещё
 * нет, anim = 'idle', а фаза — разовый прогресс подъёма 0..1 за телеграф
 * (контракт EntitySnapshot.puppetState). В ожидании ('dormant') фаза idle
 * циклическая, как у всех.
 */
export function animPhaseAt(e: AnimState, tick: number): number {
  if (e.anim === 'idle' && e.puppetState === 'rising' && e.animTicks > 0) {
    return Math.min(1, (tick - e.animTick) / e.animTicks);
  }
  return corePhase(e, tick, e.phaseOffset);
}

/**
 * Прогресс кадра оперативника 0..1 (PlayerSnapshot.animPhase): та же конвенция,
 * что у сущностей, без состояния куклы. Сдвиг фазы 0: оперативники не читают
 * rng при сборке Рейда — случайная последовательность остаётся
 * последовательностью данных (ОТ-0). Кто чем занят (шаг, выстрел, гибель)
 * выставляет player.ts и weapons.ts.
 */
export function animPhaseCore(e: AnimCore, tick: number): number {
  return corePhase(e, tick, 0);
}
