/**
 * Кукловод и куклы (SUMWOLF-10): волны, Щит рабов, канонный альт-килл.
 *
 * Канон — статьи «Кукловоды» (MCP `sumrak`, ст. 1697–1703):
 *  - ст. 1699: Кукловод видит глазами каждой куклы; чем больше разумов под
 *    контролем, тем больше его сила; для порабощения нужен зрительный контакт;
 *  - ст. 1700: куклы лежат и ожидают приказов, но «видящие» куклы опасны;
 *  - ст. 1702: с гибелью Кукловода куклы ОСТАЮТСЯ В СОСТОЯНИИ ОЖИДАНИЯ —
 *    куклы не освобождаются (инвариант глоссария);
 *  - ст. 1703: истребить все без исключения куклы — Кукловод умирает в ту же
 *    секунду; поэтому он держит одну-двух кукол вдали от боёв.
 *
 * Числа — [К] из data/stats.ts: PUPPETEER и PUPPET_WAVES (спека §6.2–6.3).
 *
 * ВОЛНЫ — активация заранее расставленных кукол (новые в бою не появляются):
 *  - ante-room — оперативник на виду у куклы Северной комнаты
 *    («вошёл в Северную комнату»);
 *  - wave-1   — на виду у куклы волны 1 («вошёл в зал») или первый урон
 *    Кукловоду;
 *  - wave-2   — в волне 1 осталось не более 1 живой куклы;
 *  - wave-3   — HP Кукловода не выше PUPPETEER.lastWaveHpPct.
 * Зоны в данных Рейда нет, и логово — одно помещение без дверей внутри, поэтому
 * «вход в зону» читается как «кукла волны увидела оперативника»: это и есть
 * приказ Кукловода, который смотрит её глазами.
 *
 * Подъём — телеграф PUPPETEER.puppetRiseTicks, затем кукла активна.
 * Одновременно активных (в подъёме и действующих) — не больше
 * PUPPETEER.maxActivePuppets: приказанная волна ждёт свободного места.
 * Любая волна получает приказ и уроном её куклы — ранением или гибелью (О-13,
 * В-5c; onEnemyDamaged / onEnemyKilled).
 *
 * ПРИКАЗ КУКЛЕ БЕЗ ЦЕЛИ (В-18, PUPPETEER.orderWithoutGoal). Приказ кукла
 * получала один раз — при подъёме (activatePuppet). Потеряв оперативника, она
 * ищет COMBAT.enemySearchTicks у устаревшей позиции и оставалась без цели
 * стоять кадром простоя, сколько бы Кукловод ни знал, где оперативник: свежий
 * приказ до неё не доходил (SUMWOLF-106 — в кармане логова до 63 с). Канон —
 * ст. 1699: Кукловод «отдавать любые приказы юнитам, которые мгновенно и четко
 * их выполняли»; ст. 1700: видит глазами каждой куклы. Пока Кукловод жив и
 * знает позицию оперативника, активная кукла без цели — любой волны и
 * «страхующая» — в радиусе связи получает её и шагает тем же тиком (stepPuppets
 * идёт до шага врагов). Кукловод не знает позиции или погиб — как прежде:
 * кукла ждёт на месте.
 *
 * «Страхующие» куклы (insurance) в Щит рабов не входят — они далеко от Кукловода,
 * но держат его живым: альт-килл требует истребить и их. Волн у них нет: их
 * урон будит только Кукловода (В-5b).
 *
 * ОТРЯД (ADR-0007 п. 3): целей несколько, и все решения логова — про ту, что
 * видели. Кукла видит любого живого оперативника (ближайшего, при равенстве —
 * меньший номер: nearestVisibleTarget); Кукловод глазами кукол узнаёт позицию
 * ПОСЛЕДНЕЙ увиденной (спека §7А.1, п. 11) и ведёт на неё поводок, удар и
 * приказ кукле без цели (В-18). Волна встаёт, когда её кукла увидела любого;
 * для Разведчика — с половинной дальности (И-10: дальность — свойство цели).
 * От ранения и гибели куклы Кукловод узнаёт того, кто бил (attacker).
 *
 * После гибели Кукловода: приказов волн нет (PUPPETEER.wavesAfterDeath = 0,
 * ст. 1702), активные куклы возвращаются в ожидание и остаются опасными:
 * кукла боеспособна и без приказов (PUPPETEER.riseWithoutOrders, ст. 1700) —
 * поднимается, когда оперативник подходит на PUPPETEER.puppetRiseRadiusCells,
 * и от попадания.
 *
 * ТОЛЧОК СОЮЗНИКА (SUMWOLF-47, nudgePuppet): идущий к цели союзник, подпёрший
 * лежащую куклу, поднимает её одну — без приказа волны и вне потолка активных.
 */
import type { EntityState } from './entities';
import { alertByPain, createAiState, nearestVisibleTarget, type AiTarget } from './ai';
import type { PlayerState } from './player';
import type { PlayerId } from './types';
import { startDormant, startRise } from './anim';
import { PUPPETEER, PUPPET_WAVES } from './data/stats';
import { killEnemy, type PuppeteerDeathCause } from './combat';
import type { PuppetWaveId } from './entities';
import type { SimState } from './state';

/** Живая кукла — любого состояния, волны или «страхующая». */
export function isLivePuppet(e: EntityState): boolean {
  return e.kind === 'puppet' && !e.dead && !e.removed;
}

/** Живая кукла ЛОГОВА: в Щит рабов входят только они (ст. 1703 — «страхующие» далеко). */
function isLairPuppet(e: EntityState): boolean {
  return isLivePuppet(e) && !e.insurance;
}

/** Кукла активна: в подъёме или действует. */
function isActivePuppet(e: EntityState): boolean {
  return isLivePuppet(e) && e.puppetState !== 'dormant';
}

/** Число активных кукол — занятые места под потолком PUPPETEER.maxActivePuppets. */
export function activePuppetCount(s: SimState): number {
  let count = 0;
  for (const e of s.entities) if (isActivePuppet(e)) count++;
  return count;
}

/**
 * Щит рабов, %: PUPPETEER.shieldPerPuppetPct за каждую живую куклу логова, до
 * PUPPETEER.shieldMaxPct (ст. 1699). Читает combat.ts при уроне Кукловоду.
 */
export function slaveShieldPct(s: SimState): number {
  let alive = 0;
  for (const e of s.entities) if (isLairPuppet(e)) alive++;
  return Math.min(PUPPETEER.shieldMaxPct, PUPPETEER.shieldPerPuppetPct * alive);
}

/**
 * Кукла в радиусе связи PUPPETEER.linkRadiusCells от Кукловода: та же связь,
 * что у глаз (ст. 1700), — и у приказа кукле без цели (В-18).
 */
function inLinkRadius(puppet: EntityState, boss: EntityState): boolean {
  const dx = puppet.x - boss.x;
  const dy = puppet.y - boss.y;
  const link = PUPPETEER.linkRadiusCells;
  return dx * dx + dy * dy <= link * link;
}

/**
 * Кукла этой волны видит оперативника — «оперативник вошёл в зону волны».
 * В Отряде — любого живого (ближайшая видимая цель есть хоть у одной куклы).
 */
function seenByWave(s: SimState, wave: PuppetWaveId): boolean {
  for (const e of s.entities) {
    if (!isLivePuppet(e) || e.wave !== wave) continue;
    if (nearestVisibleTarget(e, s) !== null) return true;
  }
  return false;
}

/** Живых кукол волны (лежащие тоже живы). */
function waveAlive(s: SimState, wave: PuppetWaveId): number {
  let alive = 0;
  for (const e of s.entities) if (isLivePuppet(e) && e.wave === wave) alive++;
  return alive;
}

/** Условие активации волны — словами спеки §6.3, по id из PUPPET_WAVES. */
function waveTriggered(s: SimState, wave: PuppetWaveId): boolean {
  switch (wave) {
    case 'ante-room':
      return seenByWave(s, 'ante-room');
    case 'wave-1':
      return s.bossDamaged || seenByWave(s, 'wave-1');
    case 'wave-2':
      return waveAlive(s, 'wave-1') <= 1;
    case 'wave-3': {
      const boss = s.boss;
      // Целыми: hp × 100 ≤ порог × maxHp, без дробей.
      return boss !== null && !boss.dead && boss.hp * 100 <= PUPPETEER.lastWaveHpPct * boss.maxHp;
    }
  }
}

/**
 * Начать подъём: телеграф, кукла насторожена и знает, куда идти — к позиции
 * цели `targetId` (null — позиция известна, а кто там был, кукла не видела:
 * идёт и смотрит).
 */
function startPuppetRise(s: SimState, e: EntityState, knownX: number, knownY: number, targetId: PlayerId | null): void {
  e.puppetState = 'rising';
  e.alerted = true;
  startRise(e, s.tick, PUPPETEER.puppetRiseTicks);
  if (e.ai !== null) {
    e.ai.knowsPlayer = true;
    e.ai.knownX = knownX;
    e.ai.knownY = knownY;
    e.ai.targetId = targetId;
  }
}

/** Подъём закончился: кукла активна и бежит туда, где видели оперативника. */
function activatePuppet(s: SimState, e: EntityState): void {
  const previous = e.ai;
  const ai = createAiState();
  // Реакция (до первого замаха) отсчитывается с активации.
  ai.alertTick = s.tick;
  const bossAi = s.boss !== null && !s.boss.dead ? s.boss.ai : null;
  if (bossAi !== null && bossAi.knowsPlayer) {
    // Кукловод смотрит глазами кукол — его позиция самая свежая.
    ai.knowsPlayer = true;
    ai.knownX = bossAi.knownX;
    ai.knownY = bossAi.knownY;
    ai.targetId = bossAi.targetId;
  } else if (previous !== null && previous.knowsPlayer) {
    // Кукловода нет (или он ничего не видел): кукла идёт туда, где видела сама.
    ai.knowsPlayer = true;
    ai.knownX = previous.knownX;
    ai.knownY = previous.knownY;
    ai.targetId = previous.targetId;
  }
  ai.mode = ai.knowsPlayer ? 'chase' : 'patrol';
  e.ai = ai;
  e.puppetState = 'active';
}

/** Вернуть куклу в ожидание — канон ст. 1702: куклы остаются ждать приказов. */
function returnToDormant(s: SimState, e: EntityState): void {
  e.puppetState = 'dormant';
  e.alerted = false;
  e.ai = createAiState();
  startDormant(e, s.tick);
}

/**
 * Тик логова. Вызывается до шага врагов: куклы, поднявшиеся на этом тике,
 * действуют сразу, их «глаза» передают Кукловоду позицию оперативника, а приказ
 * кукле без цели приходит до её шага — кукла шагает тем же тиком.
 */
export function stepPuppets(s: SimState): void {
  const boss = s.boss;
  const bossAi = boss !== null && !boss.dead ? boss.ai : null;

  // 1. Глаза кукол (ст. 1699): Кукловод видит оперативника, если его видит любая
  //    кукла в радиусе связи PUPPETEER.linkRadiusCells. Сам Кукловод добавляет
  //    свой взгляд в своём шаге ИИ (ai.ts, linkedSight).
  if (bossAi !== null && boss !== null && boss.enemy !== null) {
    bossAi.linkedSight = false;
    for (const e of s.entities) {
      if (!isLivePuppet(e) || !inLinkRadius(e, boss)) continue;
      const seen = nearestVisibleTarget(e, s);
      if (seen === null) continue;
      // Увидел — значит, знает, где оперативник: приказ волны пойдёт уже с
      // этой позицией, не дожидаясь собственного шага ИИ Кукловода. Целей
      // несколько — берётся последняя увиденная (спека §7А.1, п. 11): куклы
      // идут по id, каждое новое свидетельство сильнее прежнего.
      bossAi.linkedSight = true;
      bossAi.knowsPlayer = true;
      bossAi.targetId = seen.id;
      bossAi.knownX = seen.x;
      bossAi.knownY = seen.y;
    }
  }

  // 2. Приказ кукле без цели (В-18, PUPPETEER.orderWithoutGoal). Пока Кукловод
  //    жив и знает позицию оперативника (узнал в п. 1 — и приказывает в том же
  //    тике), активная кукла без цели (patrol: собственный поиск истёк или цели
  //    не было с подъёма) получает её и шагает тем же тиком: логово идёт до
  //    шага врагов. Приказ получает любая — волны и «страхующая», — но лишь в
  //    радиусе связи: та же связь, что у глаз. Кукловод не знает позиции или
  //    погиб — ничего: кукла ждёт на месте (О-23). Реакцию не перезапускает
  //    (alertTick: кукла уже в бою), поиск, атаку и боль не трогает; в поиск
  //    кукла вернётся сама, когда потеряет оперативника (ai.ts).
  //    «Насторожена» — тем же тиком: в боли шаг ИИ куклы стоит, и флаг она сама
  //    не выставит (контракт снапшота: насторожен = chase или search).
  if (PUPPETEER.orderWithoutGoal && !s.bossDead && boss !== null && bossAi !== null && bossAi.knowsPlayer) {
    for (const e of s.entities) {
      if (!isLivePuppet(e) || e.puppetState !== 'active' || !inLinkRadius(e, boss)) continue;
      const ai = e.ai;
      if (ai === null || ai.mode !== 'patrol') continue;
      ai.knowsPlayer = true;
      ai.knownX = bossAi.knownX;
      ai.knownY = bossAi.knownY;
      // Приказ идёт с той целью, которую видели (известная позиция — её).
      ai.targetId = bossAi.targetId;
      ai.mode = 'chase';
      e.alerted = true;
    }
  }

  // 3. Подъём завершился — кукла активна.
  for (const e of s.entities) {
    if (!isLivePuppet(e) || e.puppetState !== 'rising') continue;
    if (s.tick - e.animTick < PUPPETEER.puppetRiseTicks) continue;
    activatePuppet(s, e);
  }

  // 4. Волны — только пока Кукловод жив: после гибели приказов нет
  //    (PUPPETEER.wavesAfterDeath = 0, ст. 1702).
  if (!s.bossDead && boss !== null && !boss.dead) {
    for (const wave of PUPPET_WAVES) {
      if (!s.wavesOrdered.has(wave.id) && waveTriggered(s, wave.id)) s.wavesOrdered.add(wave.id);
    }
    // Приказанная волна поднимает кукол по порядку id, пока есть места.
    // Куда вести куклу — знает Кукловод (он смотрит глазами кукол); если позиция
    // оперативника ему неизвестна, куклы собираются у него.
    const orders = boss.ai;
    const orderX = orders !== null && orders.knowsPlayer ? orders.knownX : boss.x;
    const orderY = orders !== null && orders.knowsPlayer ? orders.knownY : boss.y;
    const orderTarget = orders !== null && orders.knowsPlayer ? orders.targetId : null;
    for (const wave of PUPPET_WAVES) {
      if (!s.wavesOrdered.has(wave.id)) continue;
      for (const e of s.entities) {
        if (!isLivePuppet(e) || e.wave !== wave.id || e.puppetState !== 'dormant') continue;
        if (activePuppetCount(s) >= PUPPETEER.maxActivePuppets) break;
        startPuppetRise(s, e, orderX, orderY, orderTarget);
      }
    }
  }

  // 5. Оперативник подошёл близко (DESIGN §8.4): встаёт любая кукла, и
  //    «страхующая», и после гибели Кукловода — кукла опасна и без приказов
  //    (PUPPETEER.riseWithoutOrders, ст. 1700).
  const near = PUPPETEER.puppetRiseRadiusCells;
  const near2 = near * near;
  for (const e of s.entities) {
    if (!isLivePuppet(e) || e.puppetState !== 'dormant') continue;
    // Ближайший живой оперативник в радиусе, которого кукла видит; при
    // равенстве — меньший номер. Кукла встаёт и идёт к НЕМУ.
    let seen: AiTarget | null = null;
    let bestDist = near2;
    for (const target of s.targets) {
      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const dist = dx * dx + dy * dy;
      if (dist > near2 || !s.lineOfSightToTarget(target, e.x, e.y)) continue;
      if (seen !== null && dist >= bestDist) continue;
      seen = target;
      bestDist = dist;
    }
    if (seen === null) continue;
    if (activePuppetCount(s) >= PUPPETEER.maxActivePuppets) break;
    startPuppetRise(s, e, seen.x, seen.y, seen.id);
  }
}

/**
 * Лежащую куклу будит союзник, подпёрший её суммарно PUPPETEER.wakeByNudgeTicks тиков
 * (ai.ts, onBodyBlock; SUMWOLF-47): кукла в ожидании — тело, и в проходе
 * шириной в клетку ([К] В-16) запирает его наглухо. Четверо преследователей
 * стояли за ней 1380 тиков, видя оперативника в 4,5 кл.
 *
 * Подъём ОДНОЙ куклы — тот же телеграф, что у подъёма по близости (п. 5
 * stepPuppets): без приказа волны (соседки лежат дальше — «Волна кукол» не
 * агрится целиком) и без тревоги Кукловода (удара по кукле не было, В-5c —
 * о другом). Вне потолка PUPPETEER.maxActivePuppets: потолок и держал куклу
 * лежащей — все места были заняты теми, кто теперь заперт. Идёт кукла туда,
 * куда шёл подпиравший (knownX, knownY), — и освобождает проход первой.
 *
 * После гибели Кукловода — только пока кукла боеспособна без приказов
 * (PUPPETEER.riseWithoutOrders, ст. 1700), как подъём по близости и урону.
 */
export function nudgePuppet(
  s: SimState,
  puppet: EntityState,
  knownX: number,
  knownY: number,
  targetId: PlayerId | null,
): void {
  if (!isLivePuppet(puppet) || puppet.puppetState !== 'dormant') return;
  if (s.bossDead && !PUPPETEER.riseWithoutOrders) return;
  startPuppetRise(s, puppet, knownX, knownY, targetId);
}

/**
 * Реакция логова на урон кукле — ранение ИЛИ гибель: приказ её волне и тревога
 * Кукловода (О-13, анти-чиз «тихий отстрел»). Одна на оба события — [К]
 * PUPPETEER.orderWaveOnPuppetDeath (В-5c): гибель куклы для Кукловода то же,
 * что ранение, сила Кукловода — от числа кукол (ст. 1703). Зовут onEnemyDamaged
 * и onEnemyKilled — тем же вызовом, без шага симуляции: это следствие урона,
 * а не зрения кукол.
 *
 * Приказ — только куклам волны: у «страхующей» волны нет, её урон будит только
 * Кукловода, и то лишь по [К] PUPPETEER.alertOnAnyPuppetHit (В-5b, ст. 1700:
 * Кукловод видит глазами каждой куклы — без ограничения расстояния). Кукловод
 * узнаёт позицию оперативника — того, кто бил (`attacker`), и ведёт на него.
 *
 * Кукловод мёртв — реакции нет: приказов волн после его гибели не бывает
 * (ст. 1702).
 */
function alertLairOnPuppetHit(s: SimState, target: EntityState, attacker: PlayerState): void {
  const boss = s.boss;
  if (boss === null || boss.dead || s.bossDead || boss.ai === null) return;
  if (target.insurance && !PUPPETEER.alertOnAnyPuppetHit) return;
  if (target.wave !== null) s.wavesOrdered.add(target.wave);
  alertByPain(boss, boss.ai, s.tick, attacker.id, attacker.x, attacker.y);
}

/**
 * Хук combat.ts: враг получил урон и выжил.
 *  - Кукловод: «первый урон» — триггер волны 1 (спека §6.3); он настораживается
 *    и знает, откуда ударили.
 *  - Кукла: ранение — приказ её волне и тревога Кукловода, пока тот жив
 *    (alertLairOnPuppetHit). Встаёт вся волна, а не только раненая, и Кукловод
 *    узнаёт позицию оперативника: кукла остаётся под его контролем, а сила
 *    Кукловода — от числа кукол (ст. 1703). Иначе кукол логова снимали по одной
 *    издалека бесшумно: семь кукол за 2,8 с при нуле активных, альт-килл без
 *    боя с волнами. Урон «страхующей» будит только Кукловода (В-5b).
 *  - Кукла в ожидании, в которую попали, поднимается — если есть свободное место.
 *    Без приказов тоже: кукла боеспособна и после гибели Кукловода
 *    (PUPPETEER.riseWithoutOrders, ст. 1700) — тогда только она одна, без волны.
 */
export function onEnemyDamaged(s: SimState, target: EntityState, attacker: PlayerState): void {
  if (target === s.boss) {
    s.bossDamaged = true;
    const ai = target.ai;
    if (ai !== null) alertByPain(target, ai, s.tick, attacker.id, attacker.x, attacker.y);
    return;
  }
  if (target.kind !== 'puppet' || target.dead) return;
  alertLairOnPuppetHit(s, target, attacker);
  if (target.puppetState === 'dormant') {
    if (activePuppetCount(s) < PUPPETEER.maxActivePuppets) {
      startPuppetRise(s, target, attacker.x, attacker.y, attacker.id);
    }
  }
}

/**
 * Хук combat.ts: враг погиб.
 *  - Кукловод: цель Рейда выполнена — Точка эвакуации открыта; куклы остаются
 *    в ожидании (ст. 1702). Событие puppeteerKilled различает путь — урон или
 *    истребление всех кукол.
 *  - Кукла: гибель — для Кукловода то же, что ранение ([К]
 *    PUPPETEER.orderWaveOnPuppetDeath, В-5c): приказ её волне и тревога
 *    Кукловода — ЛЮБОЙ причиной, одним выстрелом тоже. Иначе однозалповые
 *    стволы («Марсельеза», «Сулейман», «Болт», «Шар») снимали лежащие волны
 *    без приказа. До проверки «последняя кукла»: Кукловод узнаёт об уроне,
 *    даже если этим же ударом погибает.
 *  - Последняя кукла: канон ст. 1703 — Кукловод умирает В ТОТ ЖЕ ТИК, если ещё
 *    жив. «Страхующие» считаются: все без исключения.
 */
export function onEnemyKilled(s: SimState, target: EntityState, cause: PuppeteerDeathCause, killer: PlayerState): void {
  if (target.kind === 'puppeteer') {
    s.bossDead = true;
    for (const e of s.entities) {
      if (isActivePuppet(e)) returnToDormant(s, e);
    }
    s.events.emit(s.tick + 1, { kind: 'puppeteerKilled', cause });
    return;
  }
  if (target.kind === 'puppet' && PUPPETEER.orderWaveOnPuppetDeath) alertLairOnPuppetHit(s, target, killer);
  if (target.kind !== 'puppet' || !PUPPETEER.diesWhenAllPuppetsDead) return;
  const boss = s.boss;
  if (boss === null || boss.dead) return;
  for (const e of s.entities) if (isLivePuppet(e)) return;
  // «Убито» за Кукловода растёт тому, кто срезал последнюю куклу, — как за неё саму.
  killEnemy(s, killer, boss, 'allPuppetsDead');
}
