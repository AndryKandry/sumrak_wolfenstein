/**
 * Урон, боль, смерть и тревога (SUMWOLF-10 — принимающая сторона боя).
 *
 * Что здесь есть:
 *  - damageEnemy — попадание по врагу: формула спеки §3.3 (броня → Щит рабов
 *    Кукловода), боль (флинч) и смерть. Вызывает weapon-система оперативника
 *    (SUMWOLF-5): лучи и снаряды приходят сюда с уже посчитанным уроном.
 *  - damagePlayer — урон оперативнику: Броня класса, затем HP; психический
 *    удар Кукловода Броню пропускает. Вызывает ИИ врагов (ai.ts).
 *  - raiseAlarm / makeNoise — тревога: крик насторожившегося врага и шум
 *    выстрела (WEAPONS.noiseRadiusCells; вызовет SUMWOLF-5).
 *
 * Числа — [К] из data/stats.ts: COMBAT (боль, смерть, минимальный урон,
 * задержка слуха). Броню класса и Щит рабов combat.ts спрашивает у состояния
 * (player.ts и boss.ts).
 *
 * Решения о смерти — не здесь: кто погиб (кукла, Кукловод), знает boss.ts.
 * combat.ts лишь сообщает об этом через хуки состояния (state.ts) — иначе
 * получился бы цикл модулей boss.ts ↔ combat.ts.
 *
 * ЕЩЁ НЕ ПОСТРОЕНО (не выдумывать здесь): Аура Храмовника и Щит Сил Воина
 * Ордена как шаги входящего урона, боль оперативника — SUMWOLF-5/6.
 */
import type { EntityState } from './entities';
import { startAnim } from './anim';
import { COMBAT } from './data/stats';
import { scheduleWake } from './ai';
import type { SimState } from './state';

/** Причина гибели Кукловода — та же пара, что у события puppeteerKilled. */
export type PuppeteerDeathCause = 'damage' | 'allPuppetsDead';

/** Что попадание знает о своём снаряде (спека §3.3). */
export interface HitOptions {
  /** Пробитие: снимает показатель брони цели (канон, гл. 3). */
  readonly piercing: number;
  /** Пробивает Щит рабов Кукловода («Персей»: 15 пробитий, канон ст. 1096). */
  readonly piercesSlaveShield: boolean;
  /** Прибавка к шансу боли цели, процентные пункты (WEAPONS.painBonusPct). */
  readonly painBonusPct: number;
}

/**
 * Урон врагу. Возвращает снятые HP (0 — попадание не было: цель уже мертва или
 * Рейд закончен).
 *
 * Спека §3.3: dmg − max(0, armor − piercing), не менее 1; Кукловоду затем
 * × (100 − Щит рабов) / 100, кроме «Персея». Все доли — целые проценты, урон —
 * целые числа: никакого float-накопления в состоянии (ADR-0002).
 *
 * Порядок при смертельном ударе: сначала смерть (killEnemy и её хук
 * onEnemyKilled), хук onEnemyDamaged — только выжившему.
 */
export function damageEnemy(s: SimState, target: EntityState, damage: number, hit: HitOptions): number {
  if (target.enemy === null || target.dead || target.removed || s.outcome !== undefined) return 0;
  const armor = Math.max(0, target.enemy.armor - hit.piercing);
  let applied = Math.max(COMBAT.minDamage, damage - armor);
  if (target.kind === 'puppeteer' && !hit.piercesSlaveShield) {
    // Щит рабов: +10 % за каждую живую куклу логова, до 50 % (ст. 1699).
    applied = Math.max(COMBAT.minDamage, Math.floor((applied * (100 - s.slaveShieldPct())) / 100));
  }
  target.hp -= applied;
  if (target.hp <= 0) {
    // Смертельный удар хук «получил урон и выжил» не вызывает: лежащую куклу
    // не будят перед смертью, Кукловода не настораживают.
    killEnemy(s, target, 'damage');
    return applied;
  }
  s.onEnemyDamaged(target);
  // Боль: с шансом painChancePct + painBonusPct враг замирает, замах сброшен.
  // Кукла в ожидании и в подъёме не флинчит: у неё нет замаха, а боль сбрасывала
  // бы телеграф подъёма — очередь «Шквала» держала бы встающую куклу вечно.
  const canFlinch = target.puppetState === null || target.puppetState === 'active';
  const painChance = target.enemy.painChancePct + hit.painBonusPct;
  if (canFlinch && painChance > 0 && s.rng() * 100 < painChance) inflictPain(s, target);
  return applied;
}

/** Боль (флинч): COMBAT.painTicks враг стоит; замах сбрасывается. */
export function inflictPain(s: SimState, target: EntityState): void {
  if (target.ai === null || target.dead) return;
  target.ai.attack = null;
  target.ai.painUntilTick = s.tick + COMBAT.painTicks;
  startAnim(target, 'pain', s.tick, COMBAT.painTicks);
}

/**
 * Убить врага. Смерть — сразу, на этом тике: тройка по контракту (dead,
 * anim 'death'), тело перестаёт быть твёрдым, «Убито» растёт. Последствия
 * по виду (куклы, Кукловод) — хук boss.ts.
 */
export function killEnemy(s: SimState, target: EntityState, cause: PuppeteerDeathCause): void {
  if (target.enemy === null || target.dead || target.removed) return;
  target.hp = 0;
  target.dead = true;
  target.alerted = false;
  if (target.ai !== null) target.ai.attack = null;
  startAnim(target, 'death', s.tick, COMBAT.deathTicks);
  s.player.kills++;
  s.onEnemyKilled(target, cause);
}

/**
 * Урон оперативнику. Возвращает снятые HP; 0 — Рейд уже закончен.
 *
 * Спека §3.3: floor(dmg × (100 − Броня) / 100), не менее 1. Психический удар
 * пропускает шаг Брони (ст. 1467). HP = 0 — исход Рейда 'death'.
 */
export function damagePlayer(s: SimState, damage: number, ignoresArmor: boolean): number {
  const p = s.player;
  if (s.outcome !== undefined || p.hp <= 0) return 0;
  const armorPct = ignoresArmor ? 0 : p.armorPct;
  const applied = Math.max(COMBAT.minDamage, Math.floor((damage * (100 - armorPct)) / 100));
  p.hp = Math.max(0, p.hp - applied);
  if (p.hp === 0) s.outcome = 'death';
  return applied;
}

/** Слышит ли враг тревогу и шум: живой рейдер, солдат или Кукловод. */
function canHear(e: EntityState): boolean {
  return e.enemy !== null && e.ai !== null && !e.dead && !e.removed && e.kind !== 'puppet';
}

/**
 * Крик: враг насторожился — союзники в радиусе его alertRadiusCells услышат
 * через COMBAT.hearingDelayTicks и пойдут к позиции, которую он видел.
 *
 * Кукловод НЕ кричит рейдерам и солдатам: его alertRadiusCells (40) — радиус
 * связи с куклами, которыми он видит (boss.ts), а не тревога на всю карту —
 * иначе первый контакт в логове поднимал бы все крылья Рейда.
 */
export function raiseAlarm(s: SimState, source: EntityState): void {
  if (source.enemy === null || source.ai === null || source.kind === 'puppeteer') return;
  const radius = source.enemy.alertRadiusCells;
  if (radius <= 0) return;
  const x = source.ai.knownX;
  const y = source.ai.knownY;
  for (const e of s.entities) {
    if (e === source || !canHear(e)) continue;
    const dx = e.x - source.x;
    const dy = e.y - source.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    const ai = e.ai;
    if (ai !== null) scheduleWake(ai, s.tick + COMBAT.hearingDelayTicks, x, y);
  }
}

/**
 * Шум (выстрел оперативника): враги в радиусе настороживаются через
 * COMBAT.hearingDelayTicks и идут к источнику. Кукол шум не поднимает — те
 * встают только по приказу волны или когда оперативник подходит близко.
 * Вызывает weapon-система (SUMWOLF-5) с WEAPONS[ствол].noiseRadiusCells.
 */
export function makeNoise(s: SimState, x: number, y: number, radiusCells: number): void {
  if (radiusCells <= 0 || s.outcome !== undefined) return;
  for (const e of s.entities) {
    if (!canHear(e)) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    if (dx * dx + dy * dy > radiusCells * radiusCells) continue;
    const ai = e.ai;
    if (ai !== null) scheduleWake(ai, s.tick + COMBAT.hearingDelayTicks, x, y);
  }
}
