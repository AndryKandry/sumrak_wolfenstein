/**
 * Общие инварианты кадра sim (SUMWOLF-55) — один источник правил для двух
 * смоуков:
 *   - tests/sim/determinism-smoke.mjs — инварианты на снапшотах Sim;
 *   - tests/sim/ai/tools.mjs          — инварианты на состоянии ядра
 *     (createSimState/stepSim, snapshotOf), блоки ai-smoke.
 *
 * Правила — чистые функции над EntitySnapshot: контракт снапшота несёт
 * anim/animPhase/dead/hp/maxHp/alerted/puppetState, его хватает обоим слоям
 * (snapshotOf выдаёт те же EntitySnapshot, что и Sim.getSnapshot). Ассерты,
 * накопители (acc) и формат отчёта остаются у каждого смоука — общими будут
 * сами ПРАВИЛА, которые до этого расходились от копии к копии (восстановление
 * rising-исключения фазы в e2e5c6b делалось вручную).
 *
 * Терминология — docs/GLOSSARY.md: Рейд, Пелена, оперативник, Кукла.
 */

/** Виды анимаций — контракт EntityAnim (src/sim/types.ts). */
export const ANIMS = ['idle', 'walk', 'attack', 'pain', 'death'];
/**
 * Виды врагов — контракт EnemyKind (src/sim/types.ts): field и item — сущности
 * sim, но не враги. Дубль без импорта (смоки без бандла); Проповедник — 302,
 * семь видов R3/R4 — 341, шесть видов R8/R9 — 360. Новый вид — правка EnemyKind
 * и ЭТОГО списка одним коммитом (правило BOSS_KINDS, types.ts).
 */
export const ENEMY_KINDS = [
  'raider', 'soldier', 'puppet', 'puppeteer', 'preacher',
  'highlander', 'highlander-gunner', 'collector',
  'skarlo', 'skarlo-bruiser', 'skarlo-rail', 'skarlo-king',
  'corsair', 'corsair-harpooner', 'corsair-captain',
  'hiroshima-hunter', 'hiroshima-torturer', 'hiroshima-executioner',
];
/** Частота тиков sim (ADR-0002): анимация и скорости считаются в тиках. */
export const TICK_HZ = 60;
/** Допуск сравнений вещественных инвариантов кадра. */
export const EPS = 1e-9;

/** anim входит в набор контракта. */
export const isAnim = (anim) => ANIMS.includes(anim);
/** kind — вид врага (по контракту EntityKind, не «всё, что не предмет»). */
export const isEnemyKind = (kind) => ENEMY_KINDS.includes(kind);

/**
 * dead-правило: живой враг — единственное твёрдое тело sim (entities.ts
 * isSolidBody: живой и не убранный). У сущностей ядра removed тоже снимает
 * твёрдость; в EntitySnapshot removed не выдаётся — поле просто отсутствует.
 */
export const isEnemyBody = (e) => isEnemyKind(e.kind) && !e.dead && !e.removed;

/** id — целые, строго по возрастанию (порядок массива entities — контракт). */
export function idsAscendingOk(entities) {
  const ids = entities.map((e) => e.id);
  return ids.every((id, i) => Number.isInteger(id) && (i === 0 || id > ids[i - 1]));
}

/** Состав и порядок id не меняются от тика к тику (полное равенство списков). */
export function sameIdList(prevEntities, entities) {
  return JSON.stringify(prevEntities.map((e) => e.id)) === JSON.stringify(entities.map((e) => e.id));
}

/**
 * Порядок сохраняется, состав может только УСЫХАТЬ (подбор предмета с пола,
 * SUMWOLF-56): убитые и выброшенные остаются в списке, новых сущностей в тике
 * не появляется — id текущего кадра суть подпоследовательность id прошлого.
 */
export function idsShrunkOnlyOk(prevEntities, entities) {
  const prevIds = prevEntities.map((e) => e.id);
  let j = 0;
  return entities.every((e) => {
    while (j < prevIds.length && prevIds[j] !== e.id) j++;
    return j++ < prevIds.length;
  });
}

/** Разовая анимация (attack/pain/death) — доходит до 1 и замирает. */
export const isOneShotAnim = (anim) => anim !== 'idle' && anim !== 'walk';

/**
 * animPhase: циклические (idle/walk) — строго в [0, 1); разовые и кукла в
 * подъёме (anim.ts startRise: anim остаётся 'idle', фаза — разовый прогресс
 * телеграфа 0..1) — ровно 1 на последнем кадре.
 */
export function animPhaseOk(e) {
  const holdsAtOne = isOneShotAnim(e.anim) || e.puppetState === 'rising';
  return e.animPhase >= 0 && (e.animPhase < 1 || (holdsAtOne && e.animPhase === 1));
}

/** anim 'walk' ⇔ сущность сдвинулась за тик (кадр против факта хода). */
export const walkAnimOk = (anim, moved) => (anim === 'walk') === moved;

/**
 * Линейность фазы проверяем, пока анимация та же и циклическая, кукла не в
 * подъёме (свой темп puppetRiseTicks) и не меняла состояние: прирост фазы за
 * тик = 1/период, а не «какая-то доля».
 */
export function phaseLinearApplies(prev, e) {
  return (
    prev.anim === e.anim &&
    (e.anim === 'walk' || e.anim === 'idle') &&
    e.puppetState !== 'rising' &&
    prev.puppetState === e.puppetState
  );
}

/** Отклонение прироста фазы от 1/период (в долях шага — до заворота цикла). */
export const phaseStep = (prevPhase, phase, period) => phase - prevPhase - 1 / period;
/** Прирост фазы за тик = 1/период с точностью до заворота цикла (± EPS). */
export const phaseStepOk = (delta) => Math.abs(delta - Math.round(delta)) <= EPS;

/** Шаг за тик в пределах нормы: кл/с → кл/тик, плюс EPS. */
export const stepWithinNorm = (step, speedPerSec, eps = EPS) => step <= speedPerSec / TICK_HZ + eps;

/**
 * Видовые поля живого врага по контракту: целая пара hp/maxHp из данных вида
 * (data/stats.ts), 0 < hp ≤ maxHp, рядом alerted. У трупа видовых полей нет —
 * вызывающий проверяет это отдельно (death-smoke, секции A6/E3/G5).
 */
export function enemyVitalsOk(e, kindMaxHp) {
  return (
    Number.isInteger(e.hp) &&
    e.maxHp === kindMaxHp &&
    e.hp > 0 &&
    e.hp <= e.maxHp &&
    typeof e.alerted === 'boolean'
  );
}

/** puppetState выдаётся ровно кукле (ни полю, ни остальным видам, ни трупу). */
export const puppetStateFieldOk = (e) => (e.kind === 'puppet') === (e.puppetState !== undefined);

/**
 * Таймер необратимости (контракт Snapshot): целые мс из номера тика, без
 * накопления — Math.round(max(0, total − тик) × 1000 / TICK_HZ).
 */
export const timerRemainMsAt = (totalTicks, tick) =>
  Math.round(Math.max(0, totalTicks - tick) * 1000 / TICK_HZ);
