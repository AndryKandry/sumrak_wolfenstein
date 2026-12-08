/**
 * Урон, боль, смерть и тревога (SUMWOLF-10 — принимающая сторона боя).
 *
 * Что здесь есть:
 *  - damageEnemy — попадание по врагу: формула спеки §3.3 (броня → Щит рабов
 *    Кукловода), боль (флинч), смерть и тревога от урона рядовому
 *    (ALARM.painAlertsWithoutShout). Вызывает оружие оперативника (SUMWOLF-5,
 *    weapons.ts и perseus.ts): лучи и снаряды приходят сюда с уже
 *    посчитанным уроном.
 *  - damagePlayer — урон оперативнику (спека §3.3, п. 4): Силовое поле
 *    Инженера, затем Сложность Рейда (СЛ-1, SUMWOLF-301), затем Броня класса,
 *    затем Аура Храмовника, затем Щит Сил Воина Ордена, остаток — HP.
 *    Вызывает ИИ врагов (ai.ts).
 *  - healPlayer — лечение (аптечка, инъектор): не выше maxHp.
 *  - targetsAlongRay / firstTargetAlongRay — геометрия попадания по лучу
 *    (спека §3.3, п. 2) по списку врагов: кто стоит по лучу до первой стены.
 *    С высотами (ADR-0008 п. 7–8) луч идёт от глаза стрелка к глазу цели,
 *    прозрачность клеток — по z, попадание — в досягаемости вертикальной
 *    автонаводки [К] ВЫ-4 (rays.ts, rayHitsCircle); на плоской карте глаз
 *    везде 0,5 клетки и результат прежний.
 *  - raiseAlarm / makeNoise — тревога (ALARM, спека баланса §6.5): крик того,
 *    кто впервые увидел оперативника, и шум выстрела (WEAPONS[ствол].
 *    noiseRadiusCells, у «Персея» — PERSEUS.noiseRadiusCells; зовут
 *    weapons.ts и perseus.ts).
 *
 * Числа — [К] из data/stats.ts: ALARM (крик), COMBAT (боль, смерть,
 * минимальный урон, задержка слуха), AURA и SHIELD_OF_POWER (шаги входящего
 * урона). Броню и ресурс класса combat.ts спрашивает у состояния оперативника
 * (player.ts), Щит рабов — у boss.ts, Силовое поле — у fields.ts.
 *
 * ОТРЯД (ADR-0007 п. 3; SQUAD.friendlyFire). Урон, лечение и «Убито» — с
 * оперативником-аргументом: чей выстрел, кого бьют. Огонь по своим выключен
 * построением: цели оружия — только враги (targetsAlongRay /
 * firstTargetAlongRay идут по списку врагов), оперативников в entities нет —
 * «Шар», «Дуга», «Болт» и дробь «Марсельезы» союзника не задевают. Атака
 * врага приходится на его цель (AiContext.hitPlayer), в союзника не переходит.
 * События несут номер того, с кем они случились: enemyHit и playerShot —
 * стрелка, playerHit — жертвы.
 *
 * Гибель одного оперативника — не исход: 'death' наступает, только когда не
 * осталось живых (killOperative).
 *
 * Решения о смерти врага — не здесь: кто погиб (кукла, Кукловод), знает
 * boss.ts. combat.ts лишь сообщает об этом через хуки состояния (state.ts) —
 * иначе получился бы цикл модулей boss.ts ↔ combat.ts.
 *
 * СОБЫТИЯ БОЯ (ADR-0004 п. 19) — здесь единая точка их возникновения: одно
 * применение урона — одно событие, ничего не теряется и не считается дважды.
 *  - enemyHit — в damageEnemy: по событию на каждое применение урона врагу,
 *    смертельное тоже; дробовик даёт до пяти за выстрел (по дробине).
 *  - playerHit — в damagePlayer: одна дошедшая атака — одно событие; несёт
 *    потерю HP (hpLost: 0 — удар принял Щит Сил; SUMWOLF-87) и точку мира
 *    «откуда пришла атака» (fromX, fromY), которую передаёт ИИ врага (ai.ts).
 * Урона нет (цель уже мертва, Рейд закончен; атаку приняло Силовое поле) —
 * события нет. Событие выстрела оперативника (playerShot) — не здесь: его
 * записывает weapons.ts.
 *
 * ЕЩЁ НЕ ПОСТРОЕНО (не выдумывать здесь): боль оперативника — в спеке [К] нет
 * ни шанса, ни длительности.
 */
import type { EntityState } from './entities';
import { isBossKind, isRankAndFile } from './entities';
import { startAnim } from './anim';
import { ALARM, AURA, COMBAT, DIFFICULTY, FALL, GUARD_SHIELD, PREACHER, PUPPETEER, SHIELD_OF_POWER } from './data/stats';
import { alertByPain, scheduleWake } from './ai';
import { absorbAttack } from './fields';
import { lineClear, rayHitsCircle } from './rays';
import type { PlayerState } from './player';
import type { SimState } from './state';

/**
 * Причина гибели босса — та же пара, что у события bossKilled. 'allPuppetsDead'
 * — путь ТОЛЬКО Кукловода (ст. 1703); у Проповедника альт-килла нет
 * (SUMWOLF-302) — его гибель всегда 'damage'.
 */
export type BossDeathCause = 'damage' | 'allPuppetsDead';

/** Что попадание знает о своём снаряде (спека §3.3). */
export interface HitOptions {
  /** Пробитие: снимает показатель брони цели (канон, гл. 3). */
  readonly piercing: number;
  /**
   * Снаряд — пробивающий щит босса (сегодня только «Персей»: 15 пробитий,
   * канон ст. 1096). Намерение снаряда: Щит рабов Кукловода (В-3), Аура жара
   * Проповедника (SUMWOLF-302) и щит по стражам коллекционера/короля
   * (SUMWOLF-341) он пробивает, ЕСЛИ [К]-рычаг ВИДА ЦЕЛИ разрешает —
   * shieldPiercedFor ниже (PUPPETEER.shieldPiercedByPerseus /
   * PREACHER.auraPiercedByPerseus / GUARD_SHIELD.piercedByPerseus). Имя поля
   * оставлено со времён Щита рабов — второй щит появился позже; смена имени —
   * правка контракта, не этой задачи.
   */
  readonly piercesSlaveShield: boolean;
  /** Прибавка к шансу боли цели, процентные пункты (WEAPONS.painBonusPct). */
  readonly painBonusPct: number;
}

/** Живая цель на карте: враг, который ещё стоит — не убит и не убран с карты. Трупы и предметы луч не ловят. */
export function isEnemyTarget(e: EntityState): boolean {
  return e.enemy !== null && !e.dead && !e.removed;
}

/**
 * [К]-рычаг «„Персей“ пробивает щит ЭТОГО босса» — по виду цели, одно чтение
 * на щит (SUMWOLF-341, ревью Ф4-2): Кукловод — Щит рабов
 * (PUPPETEER.shieldPiercedByPerseus, В-3), Проповедник — Аура жара
 * (PREACHER.auraPiercedByPerseus, SUMWOLF-302), виды из GUARD_SHIELD.kinds —
 * щит по стражам (GUARD_SHIELD.piercedByPerseus). Прежде три рычага
 * дизъюнкцией стояли в самом снаряде (perseus.ts) — при false у любого
 * результат оставался true: рычаг был нерабочим. Босс без рычага (вид не из
 * списков) пробитием не пробивается — false.
 */
function shieldPiercedFor(kind: EntityState['kind']): boolean {
  if (kind === 'puppeteer') return PUPPETEER.shieldPiercedByPerseus;
  if (kind === 'preacher') return PREACHER.auraPiercedByPerseus;
  if ((GUARD_SHIELD.kinds as readonly string[]).includes(kind)) return GUARD_SHIELD.piercedByPerseus;
  return false;
}

/**
 * Все цели по лучу до первой стены (спека §3.3, п. 2), по возрастанию
 * дистанции — для прошивающего удара («Болт» Персея). При равной дистанции
 * порядок — по id сущностей. Направление — единичный вектор (разброс уже
 * применён вызывающим кодом).
 *
 * Высота: (x, y) — позиция стрелка, луч выходит из его глаза и ведётся к глазу
 * каждой цели (rays.ts, defaults eyeAt): цель на другом полу — за пределами
 * наклона [К] ВЫ-4 или за гранью — луч не берёт. `centerSlope` — Наклон взгляда
 * стрелка p̂ = pitch / PITCH_UNITS_PER_SLOPE (ADR-0010 §В; оперативник —
 * weapons.ts/perseus.ts): конус ВЫ-4 центрируется наклонным лучом. Умолчание
 * 0 — конус от глаза к глазу цели (прежнее правило, путь врагов побитно тот же).
 */
export function targetsAlongRay(
  s: SimState,
  x: number,
  y: number,
  dx: number,
  dy: number,
  range: number,
  centerSlope: number = 0,
): EntityState[] {
  const hits: { readonly target: EntityState; readonly along: number }[] = [];
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const along = rayHitsCircle(s.map, s.doors, x, y, dx, dy, range, e.x, e.y, e.hitRadius, undefined, undefined, centerSlope);
    if (along >= 0) hits.push({ target: e, along });
  }
  hits.sort((a, b) => a.along - b.along);
  return hits.map((hit) => hit.target);
}

/**
 * Ближайшая по лучу цель до первой стены (спека §3.3, п. 2); null — луч никого
 * не задел. `centerSlope` — Наклон взгляда стрелка (targetsAlongRay выше;
 * ADR-0010 §В), умолчание 0 — прежнее правило.
 */
export function firstTargetAlongRay(
  s: SimState,
  x: number,
  y: number,
  dx: number,
  dy: number,
  range: number,
  centerSlope: number = 0,
): EntityState | null {
  let best: EntityState | null = null;
  let bestAlong = Infinity;
  for (const e of s.entities) {
    if (!isEnemyTarget(e)) continue;
    const along = rayHitsCircle(s.map, s.doors, x, y, dx, dy, range, e.x, e.y, e.hitRadius, undefined, undefined, centerSlope);
    if (along >= 0 && along < bestAlong) {
      best = e;
      bestAlong = along;
    }
  }
  return best;
}

/**
 * Armor-шаг входящего урона — единый источник формулы для damagePlayer и
 * FALL-конвейера (SUMWOLF-315): floor(dmg × (100 − Броня) / 100), не менее 1
 * ([К] §3.3, п. 4 — «Броня не даёт иммунитета»). Целые проценты и целые числа,
 * никакого float-накопления (ADR-0002).
 */
function armorReduce(damage: number, armorPct: number): number {
  return Math.max(COMBAT.minDamage, Math.floor((damage * (100 - armorPct)) / 100));
}

/**
 * FALL-урон по шкале [К] ПАД-2 (SUMWOLF-315): floor((перепад − ПАД-1) ×
 * damagePerTwoUnits / 2) HP — целочисленно, без трансцендентных функций
 * (ADR-0007 п. 7). Единственный расчётчик шкалы: FALL-конвейер оперативника
 * (damagePlayerByWorld) и врага (damageEnemyByWorld) дают ему перепад пола.
 */
function fallDamageOf(drop: number): number {
  return Math.floor(((drop - FALL.damageThresholdUnits) * FALL.damagePerTwoUnits) / 2);
}

/**
 * FALL-урон оперативнику `p` от приземления с перепадом `drop` Единиц высоты
 * (SUMWOLF-315; architect-развилка 2026-12-06, [К] §3Б.1/§2А.3). ПРЯМОЙ
 * HP-съём по прецеденту Отказа «Персея» (failPerseus, perseus.ts): среда —
 * не враг, конвейер damagePlayer (его ось — ×СЛ-1 enemyDamagePct) не
 * применяется — FALL одинаков на всех сложностях ([К] вердикт 2026-12-06:
 * «Затмение» не наказывает за прыжок, «Глубина» не делает высоты
 * бесплатными). Порядок: шкала [К] ПАД-2 (fallDamageOf), затем armor-шаг
 * damagePlayer (armorReduce, Броня класса — [К] ПАД-3: Воин Ордена
 * floor(54 × 0,70) = 37, [К]-пример посчитан без Щита Сил — Щит и Аура здесь
 * не расходуются: конвейер атаки — не среды). Дальше — штатный конвейер
 * исходов: HP = 0 — killOperative, исход 'death' как от любого урона.
 *
 * Событие playerHit — от точки приземления (атакующего нет; направление
 * вспышки кадру безразлично, звук боли нужен) — с кодом причины 'fall'
 * (SUMWOLF-320, контракт architect: события не хешируются — поле без бампа
 * тега/версии). Возвращает снятые HP; 0 — Рейд закончен или оперативник
 * погиб.
 */
export function damagePlayerByWorld(s: SimState, p: PlayerState, drop: number): number {
  if (s.outcome !== undefined || p.dead) return 0;
  if (drop <= FALL.damageThresholdUnits) return 0;
  const applied = armorReduce(fallDamageOf(drop), p.armorPct);
  p.hp = Math.max(0, p.hp - applied);
  s.events.emit(s.tick + 1, { kind: 'playerHit', playerId: p.id, damage: applied, hpLost: applied, fromX: p.x, fromY: p.y, cause: 'fall' });
  if (p.hp === 0) killOperative(s, p);
  return applied;
}

/**
 * FALL-урон врагу `target` от приземления с перепадом `drop` ([К] §3Б.1,
 * вердикт 2026-12-06: симметрия с оперативником — «по тем же числам»).
 * Шкала ПАД-2 без вычета брони вида: броня врага противостоит ПРОБИТИЮ
 * оружия (§3.3), у среды пробития нет; Боссы вне конвейера — кромку не
 * покидают ([К] ПАД-4b bossDescendForbidden, guard от будущих механик).
 * Выживший может сгорбиться от боли — обычный pain-стейт (шанс вида, как у
 * любого урона; кукла в ожидании и в подъёме не флинчит — как в damageEnemy).
 *
 * Смерть — конвейер с «источником = среда» ([К] вердикт, killEnemyByWorld):
 * счёт «Убито» не растёт, «чуяние боли своих» Проповедника не срабатывает
 * (позиции бьющего нет — v1-ограничение), смерть куклы будит Кукловода по
 * правилу страхующих без приказа волн (boss.ts, onEnemyKilledByWorld).
 */
export function damageEnemyByWorld(s: SimState, target: EntityState, drop: number): number {
  if (target.enemy === null || target.dead || target.removed || s.outcome !== undefined) return 0;
  if (isBossKind(target.kind)) return 0;
  if (drop <= FALL.damageThresholdUnits) return 0;
  const applied = Math.max(COMBAT.minDamage, fallDamageOf(drop));
  target.hp -= applied;
  if (target.hp <= 0) {
    killEnemyByWorld(s, target);
    return applied;
  }
  const canFlinch = target.puppetState === null || target.puppetState === 'active';
  if (canFlinch && target.enemy.painChancePct > 0 && s.rng() * 100 < target.enemy.painChancePct) inflictPain(s, target);
  return applied;
}

/**
 * Урон врагу от выстрела оперативника `shooter`. Возвращает снятые HP
 * (0 — попадание не было: цель уже мертва или Рейд закончен).
 *
 * Спека §3.3: dmg − max(0, armor − piercing), не менее 1; боссу затем
 * × (100 − щит) / 100, кроме «Персея» — Щит рабов Кукловода (ст. 1699),
 * Аура жара Проповедника (SUMWOLF-302, зеркало) или щит по стражам
 * коллекционера и короля (SUMWOLF-341, то же обобщение). Пробитие «Персея»
 * действует только при [К]-рычаге вида цели (shieldPiercedFor). Все доли —
 * целые проценты, урон — целые числа: никакого float-накопления в состоянии
 * (ADR-0002).
 *
 * Порядок при смертельном ударе: сначала смерть (killEnemy и её хук
 * onEnemyKilled), хук onEnemyDamaged — только выжившему.
 *
 * Событие enemyHit записывается сразу после снятия HP — до смерти и её
 * последствий (для босса это bossKilled): попадание произошло раньше.
 */
export function damageEnemy(s: SimState, shooter: PlayerState, target: EntityState, damage: number, hit: HitOptions): number {
  if (target.enemy === null || target.dead || target.removed || s.outcome !== undefined) return 0;
  const armor = Math.max(0, target.enemy.armor - hit.piercing);
  let applied = Math.max(COMBAT.minDamage, damage - armor);
  if (isBossKind(target.kind) && !(hit.piercesSlaveShield && shieldPiercedFor(target.kind))) {
    // Щит босса: Щит рабов (куклы логова, ст. 1699) либо щит по стражам
    // (boss.ts guardShieldPct): Аура жара Проповедника — Искры-охранницы
    // и «дождь на базу» (SUMWOLF-302); «Аура трофеев» коллекционера и «щит
    // короны» короля — стражи-узлы с тегом guard (SUMWOLF-341). Все по 10 %
    // за тело до 50 %.
    const shieldPct = target.kind === 'puppeteer' ? s.slaveShieldPct() : s.guardShieldPct();
    applied = Math.max(COMBAT.minDamage, Math.floor((applied * (100 - shieldPct)) / 100));
  }
  target.hp -= applied;
  s.events.emit(s.tick + 1, { kind: 'enemyHit', playerId: shooter.id, entityId: target.id, damage: applied });
  if (target.hp <= 0) {
    // Смертельный удар хук «получил урон и выжил» не вызывает: последствия
    // гибели — хук onEnemyKilled (boss.ts; для куклы — приказ волне и тревога
    // Кукловода, В-5c), лежащую куклу перед смертью не поднимают.
    killEnemy(s, shooter, target, 'damage');
    return applied;
  }
  s.onEnemyDamaged(target, shooter);
  // Урон настораживает раненого рядового — без крика (крик только по зрению):
  // иначе любое бесшумное оружие бьёт патрульного в спину безответно.
  if (ALARM.painAlertsWithoutShout) painAlert(s, target, shooter);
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
 * Тревога от урона (ALARM.painAlertsWithoutShout, спека §6.5, п. 3): рядовой
 * (рейдер, солдат), получивший урон и выживший, узнаёт позицию оперативника и
 * вступает в бой — крика нет. Стрелявший и есть его цель (AiState.targetId).
 * Куклы и Кукловод — не здесь: их тревожит boss.ts (хуки onEnemyDamaged /
 * onEnemyKilled) — от своего ранения и от урона кукле, ранения или гибели.
 */
function painAlert(s: SimState, target: EntityState, shooter: PlayerState): void {
  const ai = target.ai;
  if (ai === null || !isRankAndFile(target)) return;
  alertByPain(target, ai, s.tick, shooter.id, shooter.x, shooter.y);
}

/**
 * Тело смерти врага — общее для killEnemy (от руки), killEnemyByWorld
 * (от среды) и альт-килла среды (boss.ts): dead + anim 'death' по контракту,
 * тело перестаёт быть твёрдым. Сущность остаётся в entities трупом до конца
 * Рейда (кадр рисует её из снимка), а анимация смерти идёт от этого тика:
 * снимок отдаёт её прогресс 0..1 за COMBAT.deathTicks (SUMWOLF-139).
 */
export function killEnemyBody(s: SimState, target: EntityState): void {
  target.hp = 0;
  target.dead = true;
  // Список живых врагов для ИИ (SimState.enemies) пересобирается раз в тик, а не
  // на каждый вопрос: погибший выходит из него здесь же — состав всегда тот же,
  // что у живой выборки entities.
  const at = s.enemies.indexOf(target);
  if (at >= 0) s.enemies.splice(at, 1);
  target.alerted = false;
  if (target.ai !== null) target.ai.attack = null;
  startAnim(target, 'death', s.tick, COMBAT.deathTicks);
}

/**
 * Убить врага от руки оперативника `killer`. Смерть — сразу, на этом тике:
 * «Убито» растёт стрелку; последствия по виду (куклы, Кукловод) — хук boss.ts.
 */
export function killEnemy(s: SimState, killer: PlayerState, target: EntityState, cause: BossDeathCause): void {
  if (target.enemy === null || target.dead || target.removed) return;
  killEnemyBody(s, target);
  killer.kills++;
  s.onEnemyKilled(target, cause, killer);
}

/**
 * Смерть врага ОТ СРЕДЫ (FALL, SUMWOLF-315, [К] §3Б.1, вердикт 2026-12-06):
 * тело смерти то же (killEnemyBody), но источника-стрелка нет, поэтому:
 *  - счёт «Убито» оперативника НЕ растёт;
 *  - «чуяние боли своих» Проповедника НЕ срабатывает (позиции бьющего нет —
 *    осознанное v1-ограничение; позиции среды тоже не передаётся);
 *  - смерть куклы будит Кукловода по правилу страхующих БЕЗ приказа волн
 *    (существующий вердикт В-5c «гибель = как ранение»; boss.ts,
 *    onEnemyKilledByWorld);
 *  - альт-килл «все куклы мертвы» (ст. 1703) оценивается — безусловен
 *    ([К] 789a324: факт гибели всех, не деяние игрока); boss.ts,
 *    onEnemyKilledByWorld; снапшот и сеть не меняются: враг просто dead.
 */
export function killEnemyByWorld(s: SimState, target: EntityState): void {
  if (target.enemy === null || target.dead || target.removed) return;
  killEnemyBody(s, target);
  s.onEnemyKilledByWorld(target);
}

/**
 * Урон оперативнику `p`. Возвращает снятые HP; 0 — Рейд уже закончен, оперативник
 * погиб либо атаку приняло Силовое поле или Щит Сил, до HP ничего не дошло.
 *
 * Спека §3.3, п. 4 — шаги по порядку, все доли целые проценты, урон целые:
 *  1. Силовое поле Инженера на пути атаки поглощает её целиком (fields.ts).
 *  2. Сложность Рейда ([К] СЛ-1, SUMWOLF-301): round(dmg ×
 *     DIFFICULTY[s.difficulty].enemyDamagePct / 100) — урон ВСЕХ атак врагов,
 *     какие сюда приходят (hitPlayer из ai.ts). На «Глубине» (100 %) шаг
 *     пропущен — результат бит в бит прежний (инвариант СЛ-0).
 *  3. Броня класса: floor(dmg × (100 − Броня) / 100), не менее 1. Психический
 *     удар Кукловода пропускает этот шаг (ст. 1467: «без учёта стойкости и
 *     брони») — но не шаг Сложности: психический удар — атака врага (СЛ-1).
 *     Огненная струя Проповедника — физический жар: Броню УЧИТЫВАЕТ
 *     (SUMWOLF-302 §2.1, PREACHER.beamIgnoresArmor: false).
 *  4. Аура Храмовника, если активна: × AURA.damageTakenPct / 100 (от босса —
 *     психоудар Кукловода и струя Проповедника —
 *     × AURA.bossAttackDamageTakenPct / 100), тоже не менее 1: Аура, как
 *     Броня, не даёт иммунитета.
 *  5. Щит Сил Воина Ордена поглощает первым, остаток снимается с HP. Удар
 *     отодвигает регенерацию Щита на SHIELD_OF_POWER.regenDelayTicks.
 * HP = 0 — оперативник погиб (killOperative); исход 'death' — когда погибли все.
 *
 * (fromX, fromY) — центр атакующего на тике удара: событие playerHit несёт
 * точку мира, откуда пришла атака (ADR-0004 п. 19), а не угол экрана. Одна
 * дошедшая атака — одно событие, смертельная — тоже; урон Отказа «Персея» —
 * не здесь (врага-источника нет, его показывает perseusFailed) — и Сложностью
 * не масштабируется: СЛ-1 умножает только атаки врагов.
 *
 * `damage` события — урон атаки после Брони и Ауры (шаги 3–4), не потеря HP:
 * удар, который целиком принял Щит, всё равно дошёл до оперативника, и отклик
 * на него (направление, звук) должен быть.
 *
 * `hpLost` события (SUMWOLF-87) — потеря HP этой атакой, то же число, что
 * возвращает функция: после Брони, Ауры и Щита Сил, целое, не меньше 0, по
 * оставшемуся здоровью не обрезано. 0 — до HP ничего не дошло: удар целиком
 * принял Щит Сил. По двум числам кадр выбирает колормап (ADR-0004 п. 19):
 * hpLost ≥ 1 — «Урон оперативнику», 0 — «Щит Сил принимает удар». Ни одно из
 * них не выводится из другого и из полей снапшота: за кадр бывает несколько
 * попаданий, а щитового удара HP не меняет вовсе.
 *
 * `bossAttack` — атака босса (SUMWOLF-302: переименование `psychic` — семантика
 * шире вида): психический удар Кукловода raid-1 и Огненная струя Проповедника
 * R1. Отличие от рядовых одно — Аура Храмовника режет такую атаку до
 * AURA.bossAttackDamageTakenPct (50 %); пропуск Брони решает не этот флаг, а
 * `ignoresArmor`, который ai.ts ставит отдельно (ст. 1467 — только психоудар).
 */
export function damagePlayer(
  s: SimState,
  p: PlayerState,
  damage: number,
  ignoresArmor: boolean,
  fromX: number,
  fromY: number,
  bossAttack: boolean = false,
): number {
  if (s.outcome !== undefined || p.dead) return 0;
  if (absorbAttack(s, p, fromX, fromY)) return 0;
  // Сложность Рейда ([К] СЛ-1, SUMWOLF-301): урон ВСЕХ атак врагов —
  // ближний и дальний бой рядовых и кукол, психический удар Кукловода и струя
  // Проповедника (bossAttack идёт сюда же), — умножает пресет
  // DIFFICULTY[s.difficulty].enemyDamagePct:
  // round(урон × % / 100), целые (75/100/125/150 → рейдер 8/10/13/15, солдат
  // 7/9/11/14, кукла 6/8/10/12, Кукловод 14/18/23/27). Одна точка входа: сюда
  // приходит любой дошедший удар ИИ (hitPlayer, state.ts), включая Искру в
  // Ауре огня — её ступень (база × melee %, floor, fire.ts) уже посчитана, и
  // числа §7Б.4 10/13/16/20 выходят по порядку «(база × melee %) floor →
  // × СЛ-1 % round». На «Глубине» (100 %) шаг пропущен — Рейд побайтно прежний
  // (инвариант СЛ-0). Урон Отказа «Персея» сюда не входит: он не атака врага
  // (perseus.ts снимает HP напрямую) и масштабируется НЕ должен.
  const dmgPct = DIFFICULTY[s.difficulty].enemyDamagePct;
  const scaled = dmgPct === 100 ? damage : Math.round((damage * dmgPct) / 100);
  let applied = armorReduce(scaled, ignoresArmor ? 0 : p.armorPct);
  if (p.abilities.auraActive) {
    const takenPct = bossAttack ? AURA.bossAttackDamageTakenPct : AURA.damageTakenPct;
    applied = Math.max(COMBAT.minDamage, Math.floor((applied * takenPct) / 100));
  }
  let lost = applied;
  if (p.resourceKind === 'shield') {
    const absorbed = Math.min(p.resource, applied);
    p.resource -= absorbed;
    lost = applied - absorbed;
    p.abilities.shieldRegenTick = s.tick + SHIELD_OF_POWER.regenDelayTicks;
  }
  if (lost > 0) p.hp = Math.max(0, p.hp - lost);
  s.events.emit(s.tick + 1, { kind: 'playerHit', playerId: p.id, damage: applied, hpLost: lost, fromX, fromY });
  if (p.hp === 0) killOperative(s, p);
  return lost;
}

/**
 * Гибель оперативника (ADR-0007 п. 3): dead с этого тика и навсегда —
 * лечения мёртвого нет; кадр 'death' идёт от тика гибели (контракт
 * PlayerSnapshot.dead/anim: та же пара, что у убитого врага, прогресс за
 * COMBAT.deathTicks). Для самого оперативника всё кончилось сразу: команд не
 * принимает, его шаг, способности и оружие не идут.
 *
 * Труп не цель и не тело — СО СЛЕДУЮЩЕГО тика. Тела и цели врагов (solids,
 * targets) — состояние тика, собираемое в начале (sim.ts, syncSolids): враги,
 * шагающие позже в тике гибели, дострагивают начатое по нему, а удар по
 * трупу ничего не делает (damagePlayer выше). В сингле так и было — Отряд из
 * одного (ОТ-0). Иначе списки чистятся сразу же, у врага (killEnemy): мёртвый
 * до конца тика закрывал бы союзникам линию огня и держал место в очереди.
 *
 * Исход Рейда один на Отряд: 'death' — когда живых не осталось; в сингле
 * Отряд из одного, его гибель — исход тем же тиком.
 */
function killOperative(s: SimState, p: PlayerState): void {
  p.dead = true;
  p.deathTick = s.tick;
  startAnim(p, 'death', s.tick, COMBAT.deathTicks);
  if (s.players.every((mate) => mate.dead)) s.outcome = 'death';
}

/**
 * Лечение оперативника (аптечка — PICKUPS.medkit; инъектор Медика вводит ему
 * по единице — abilities.ts): не выше maxHp. Возвращает восстановленные HP;
 * 0 — здоровья не прибавилось, оперативник погиб или Рейд уже закончен.
 */
export function healPlayer(s: SimState, p: PlayerState, amount: number): number {
  if (s.outcome !== undefined || p.dead) return 0;
  const healed = Math.min(amount, p.maxHp - p.hp);
  if (healed > 0) p.hp += healed;
  return healed;
}

// Рядовой — entities.ts isRankAndFile (SUMWOLF-341: класс «не босс и не кукла»,
// а не список `'raider' || 'soldier'`): только рядовые кричат и слышат крик.
// Куклы глухи, боссы не кричат. Для пяти прежних видов множество то же.

/** Слышит ли враг шум и крик: живой враг, кроме куклы (куклы глухи — их ведёт Кукловод). */
function canHear(e: EntityState): boolean {
  return e.enemy !== null && e.ai !== null && !e.dead && !e.removed && e.kind !== 'puppet';
}

/**
 * Крик (спека §6.5, п. 1): рядовой, впервые увидевший оперативника своими
 * глазами, окликает соседей — те через COMBAT.hearingDelayTicks услышат
 * позицию, которую он видел.
 *
 * КТО кричит, решает ai.ts (переход из патруля в погоню зрением): услышавший
 * и раненый не передают тревогу дальше — каскада нет. Здесь — физика крика:
 * слышат рядовые не дальше ALARM.shoutRadiusCells от кричащего и на прямой
 * видимости от него (стена и закрытая дверь глушат, открытая — пропускает).
 * Два канала разведены по физике источника: окрик — ближний, по прямой;
 * выстрел — дальний, сквозь стены (makeNoise).
 *
 * Кукловод не кричит: его связь с куклами — PUPPETEER.linkRadiusCells
 * (boss.ts), а не тревога на карту; иначе первый контакт в логове поднимал бы
 * все крылья Рейда.
 */
export function raiseAlarm(s: SimState, source: EntityState): void {
  const sourceAi = source.ai;
  if (sourceAi === null || !isRankAndFile(source)) return;
  const radius = ALARM.shoutRadiusCells;
  if (radius <= 0) return;
  const x = sourceAi.knownX;
  const y = sourceAi.knownY;
  for (const e of s.entities) {
    if (e === source || !isRankAndFile(e) || !canHear(e)) continue;
    const dx = e.x - source.x;
    const dy = e.y - source.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (ALARM.shoutNeedsLineOfSight && !lineClear(s.map, s.doors, source.x, source.y, e.x, e.y)) continue;
    const ai = e.ai;
    if (ai !== null) scheduleWake(ai, s.tick + COMBAT.hearingDelayTicks, x, y);
  }
}

/**
 * Шум (выстрел оперативника): враги в радиусе настороживаются через
 * COMBAT.hearingDelayTicks и идут к источнику. Шум проходит сквозь стены и
 * закрытые двери (ALARM.noisePassesWalls): выстрел собирает крыло и часть
 * соседнего. Кукол шум не поднимает — те встают только по приказу волны или
 * когда оперативник подходит близко.
 * Вызывает оружие оперативника (SUMWOLF-5): weapons.ts — с
 * WEAPONS[ствол].noiseRadiusCells, perseus.ts — с PERSEUS.noiseRadiusCells.
 */
export function makeNoise(s: SimState, x: number, y: number, radiusCells: number): void {
  if (radiusCells <= 0 || s.outcome !== undefined) return;
  for (const e of s.entities) {
    if (!canHear(e)) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    if (dx * dx + dy * dy > radiusCells * radiusCells) continue;
    if (!ALARM.noisePassesWalls && !lineClear(s.map, s.doors, x, y, e.x, e.y)) continue;
    const ai = e.ai;
    if (ai !== null) scheduleWake(ai, s.tick + COMBAT.hearingDelayTicks, x, y);
  }
}
