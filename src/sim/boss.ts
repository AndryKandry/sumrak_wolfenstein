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
 *
 * ─── ПРОПОВЕДНИК (SUMWOLF-302; [К]-спека «босс R1 „Пламенный проповедник"») ───
 *
 * Босс R1 — второй босс-вид (`preacher`), НЕ замена Кукловода: raid-1 «Узел
 * МИСП 7-Б» остаётся с Кукловодом и куклами бит в бит (R1-ПР-9). Каркас общий
 * (поводок ai.ts, пост, замах-телеграф, щит при уроне боссу, тревога от боли),
 * зеркала — [К] PREACHER (data/stats.ts):
 *  - Огненная струя — дальняя атака 18, LOS (§2.1): ветки ai.ts, чисел здесь
 *    нет; урон Броню учитывает (ignoresArmor: false, ai.ts).
 *  - Аура жара (§2.2) — зеркало Щита рабов: heatAuraPct считает живых Искр-
 *    охранниц по тегу волны (радиуса нет: «страхующие»-канцелярия не считают),
 *    потолок 50 % минус 10 % за каждый очаг без подпитки (§2.3 «дождь на
 *    базу»). Читает combat.ts при уроне боссу; «Персей» пробивает.
 *  - Чуяние боли своих (§3.3) — урон любой Искре будит Проповедника и даёт
 *    позицию бьющего (alertOnAnySparkHit); приказов и «глаз» у Искр нет.
 *  - Волны dormant на R1 не действуют: охрана — обычные активные враги, теги
 *    волн остаются маркерами групп; мгновенной гибели от «дождя» в v1 НЕТ
 *    (решение владельца, v2 — с тушением очагов).
 *
 * ─── ЩИТ ПО СТРАЖАМ: КОЛЛЕКЦИОНЕР R3 И КОРОЛЬ R4 (SUMWOLF-341; [К]-спека Ф4
 * §6.4–6.5) ───
 *
 * Два новых босс-вида («Горная стоянка Северных горцев», «Уральский бункер
 * Скар’ло Дей») идут по общему каркасу — поводок, пост, запрет кромки, СЛ-2/
 * ОТ-7, тревога от своего ранения — без новых веток: все точки выбора читают
 * isBossKind (BOSS_KINDS, types.ts). Видоспецифичное — одно: защита «щит по
 * стражам» (guardShieldPct ниже) — обобщение Ауры жара: −10 % за живого
 * стража-узла (тег `guard`), до 50 %, «Персей» пробивает; числа — GUARD_SHIELD
 * (stats.ts). Чего у них НЕТ: волн и dormant (охрана активна с первого кадра),
 * «чуяния боли своих» (alertBossOnSparkHit — правило Проповедника; урон
 * стражу будит только его самого, вопрос game-designer — спека §6.5
 * «Guard-call не вводится»), струи и канала fx, альт-килла (не Кукловод:
 * гибель всех стражей щит лишь обнуляет — R4-КР-3).
 */
import type { EntityState } from './entities';
import { alertByPain, createAiState, nearestVisibleTarget, type AiTarget } from './ai';
import type { PlayerState } from './player';
import type { PlayerId } from './types';
import type { FxSnapshot } from './types';
import { startDormant, startRise } from './anim';
import { isSparkKind } from './fire';
import { cos, sin } from './math';
import { FIRE, GUARD_SHIELD, PREACHER, PUPPETEER, PUPPET_WAVES } from './data/stats';
import { killEnemy, type BossDeathCause, killEnemyBody } from './combat';
import { isBossKind, type PuppetWaveId } from './entities';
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

// ─────────────────────────────────────────────────────────────────────────────
// Аура жара и «дождь на базу» — зеркало Щита рабов на Искр (SUMWOLF-302)
// ─────────────────────────────────────────────────────────────────────────────

/** Искра по флагу спавна: рейдер или солдат со `spark` (FIRE.affects). Для
 * живых пользуйтесь isLiveSpark; хук гибели зовёт эту — цель уже dead. */
function isSparkBody(e: EntityState): boolean {
  return e.spark && isSparkKind(e.kind);
}

/** Живая Искра — рейдер или солдат с флагом спавна `spark` (FIRE.affects). */
function isLiveSpark(e: EntityState): boolean {
  return isSparkBody(e) && !e.dead && !e.removed;
}

/**
 * Искра-охранница логова: живая Искра с тегом волны. В Ауру жара входят ТОЛЬКО
 * они — «страхующие»-канцелярия (Искры без тега, секрет «Птица Рух») не
 * считают, как куклы-«страхующие» не входят в Щит рабов. Радиуса у Ауры нет
 * ([К]-спека §2.2): счёт по тегу волны, иначе охрана дальнего крыла кормила бы
 * босса (ближайшая не-охранная Искра — в 9 кл от поста).
 */
function isSparkGuard(e: EntityState): boolean {
  return isLiveSpark(e) && e.wave !== null;
}

/**
 * Очаги без подпитки («дождь на базу», [К]-спека §2.3; ст. 1621 «дождь
 * Великих Сил» потушил огонь, ст. 1772 — потенциал падает): число групп клеток
 * огня (очаг — связная область слоя `fire`, заливка по 4 соседям), в Ауре
 * которых нет ни одной живой Искры. ЧИСТАЯ функция от entities + слоя огня:
 * состояния Рейда не добавляет и ничего не мутирует (R1-ПР-10), восстанов-
 * ления нет — Искры не возрождаются, ослабление монотонно (как Щит рабов).
 *
 * Радиус принадлежности — [К] FIRE.auraRadiusCells по клеткам (dx² + dy² ≤ r²):
 * ТЕ же правило и число, из которых sim строит слой fireAura (fire.ts
 * buildFireAura) — один источник правды с множителями Искр, никакой новой
 * геометрии. На карте без огня — ноль.
 */
export function unpoweredHearths(s: SimState): number {
  const fire = s.map.fire;
  if (fire === undefined) return 0;
  const width = s.map.width;
  const height = s.map.height;
  const total = width * height;
  // Компоненты огня: 0 — не огонь и не посещено, иначе номер компонента с 1.
  const component = new Int32Array(total);
  const sparks = s.entities.filter(isLiveSpark);
  const cellsOf: number[][] = [];
  let hearths = 0;
  for (let start = 0; start < total; start++) {
    if ((fire[start] ?? 0) !== 1 || component[start] !== 0) continue;
    hearths++;
    const cells: number[] = [start];
    cellsOf.push(cells);
    component[start] = hearths;
    // Заливка по 4 соседям: очаги заданы прямоугольниками (compileFireSectors),
    // связность 4 покрывает их целиком и не склеивает отдельные очаги.
    for (let at = 0; at < cells.length; at++) {
      const cell = cells[at]!;
      const cx = cell % width;
      const cy = (cell - cx) / width;
      for (const n of [cy > 0 ? cell - width : -1, cy + 1 < height ? cell + width : -1, cx > 0 ? cell - 1 : -1, cx + 1 < width ? cell + 1 : -1]) {
        if (n < 0 || (fire[n] ?? 0) !== 1 || component[n] !== 0) continue;
        component[n] = hearths;
        cells.push(n);
      }
    }
  }
  const r = FIRE.auraRadiusCells;
  const r2 = r * r;
  // powered[c] — 1, если живая Искра стоит в Ауре очага c (по клетке тела
  // Искры, как у множителей правила огня — fire.ts inFireAura).
  const powered = cellsOf.map(() => 0);
  for (const spark of sparks) {
    const sx = Math.floor(spark.x);
    const sy = Math.floor(spark.y);
    for (let c = 0; c < cellsOf.length; c++) {
      if ((powered[c] ?? 0) !== 0) continue;
      for (const cell of cellsOf[c] ?? []) {
        const cx = cell % width;
        const cy = (cell - cx) / width;
        const dx = cx - sx;
        const dy = cy - sy;
        if (dx * dx + dy * dy <= r2) {
          powered[c] = 1;
          break;
        }
      }
    }
  }
  let unpowered = 0;
  for (const flag of powered) if (flag === 0) unpowered++;
  return unpowered;
}

/**
 * Аура жара, % ([К]-спека §2.2–§2.3): PREACHER.heatAuraPerGuardPct за каждую
 * живую Искру-охранницу (тег волны), потолок heatAuraMaxPct, снижаемый на
 * PREACHER.hearthCapPenaltyPct за каждый очаг без подпитки:
 * cap = max(0, 50 − 10 × погашенные) — при 5 погашенных щита нет вовсе.
 * Зеркало slaveShieldPct; читает combat.ts при уроне Проповеднику, «Персей»
 * пробивает (HitOptions.piercesSlaveShield — тот же флаг, combat.ts).
 */
export function heatAuraPct(s: SimState): number {
  let guards = 0;
  for (const e of s.entities) if (isSparkGuard(e)) guards++;
  const cap = Math.max(0, PREACHER.heatAuraMaxPct - PREACHER.hearthCapPenaltyPct * unpoweredHearths(s));
  return Math.min(cap, PREACHER.heatAuraPerGuardPct * guards);
}

// ─────────────────────────────────────────────────────────────────────────────
// Щит по стражам — обобщение Ауры жара на боссов R3/R4 (SUMWOLF-341, [К]-спека
// Ф4 §6.5; GLOSSARY «Щит по стражам», «Страж-узел»)
// ─────────────────────────────────────────────────────────────────────────────

/** Живой страж-узел: тело с тегом спавна `guard` (EnemySpawn.guard), не погибшее. */
function isLiveGuardNode(e: EntityState): boolean {
  return e.guard && !e.dead && !e.removed;
}

/** Вид босса входит в список GUARD_SHIELD.kinds (stats.ts; дубль ключей без импорта — там же). */
function hasGuardShield(kind: EntityState['kind']): boolean {
  return (GUARD_SHIELD.kinds as readonly string[]).includes(kind);
}

/**
 * Щит по стражам босса Рейда, % входящего урона, — обобщение Ауры жара
 * (SUMWOLF-341): одно правило на всех боссов, чья защита держится на живых
 * стражах логова. Читает combat.ts при уроне боссу (вместо жёсткого выбора
 * «не Кукловод ⇒ heatAuraPct»); «Персей» пробивает (HitOptions.piercesSlaveShield).
 *
 * КТО СЧИТАЕТСЯ СТРАЖЕМ — зависит от вида босса, числа — от его профиля:
 *  - Проповедник R1 — Аура жара: Искры-охранницы с тегом волны, потолок режется
 *    за очаги без подпитки (heatAuraPct выше — та же функция, поведение R1
 *    бит в бит прежнее, R1-ПР-9);
 *  - Долгожитель-коллекционер R3 («Аура трофеев») и Король Скар’ло Дей R4
 *    («щит короны») — виды из GUARD_SHIELD.kinds: живые стражи-узлы с тегом
 *    `guard`, perGuardPct за тело до maxPct, без «дождя» (очагов на R3/R4 нет —
 *    правило Проповедника, не их);
 *  - прочие (Кукловод — Щит рабов по куклам, slaveShieldPct; босса нет) — 0.
 *
 * Радиуса нет: страж считается, где бы ни стоял ([К]-спека 302 §2.2 и Ф4
 * §6.5) — «страхующих»-узлов content вдали от логова не ставит. Счёт — ЧИСТАЯ
 * функция списка сущностей: состояния нет, ослабление монотонно (стражи не
 * возрождаются), rng нет (ADR-0002). Будущий босс со щитом — вид в GUARD_SHIELD.kinds
 * (game-designer), кода ноль.
 */
export function guardShieldPct(s: SimState): number {
  const boss = s.boss;
  if (boss === null) return 0;
  if (boss.kind === 'preacher') return heatAuraPct(s);
  if (!hasGuardShield(boss.kind)) return 0;
  let guards = 0;
  for (const e of s.entities) if (isLiveGuardNode(e)) guards++;
  return Math.min(GUARD_SHIELD.maxPct, GUARD_SHIELD.perGuardPct * guards);
}

// ─────────────────────────────────────────────────────────────────────────────
// Телеграф замаха и луч струи в кадре (SUMWOLF-308): замах струи невидим
// (M2-ревью 302) — sim называет стадию прогрева ключом спрайта в снимке, а
// выстрел отдаёт кадру сегменты луча каналом fx.
// ─────────────────────────────────────────────────────────────────────────────

/** Стадий прогрева замаха: preacher (покой) → preacher:heat1..heat3 → выстрел. */
const JET_HEAT_STAGES = 3;

/** Отступ первого сегмента струи от центра босса («рот»), клетки: за краем его спрайта (0,9 / 2 = 0,45). */
const JET_MOUTH_CELLS = 0.5;

/**
 * Шаг сегментов струи вдоль луча, клетки: сегмент 0,6×0,8 (объявляет
 * src/assets) с рваными краями — соседние перекрываются, пламя сплошное,
 * но без «гладкой стены».
 */
const JET_STEP_CELLS = 0.7;

/** Canonical-ключ сегмента струи — объявляет src/assets (словарь fx, SUMWOLF-308). */
const JET_SPRITE_KEY = 'fx:preacher-jet';

/**
 * Ключ спрайта Проповедника в снимке — телеграф замаха Огненной струи
 * (SUMWOLF-308): покой — 'preacher', замах дальней атаки (ai.ts, AttackState)
 * — 'preacher:heat1..heat3', ровно по трети замаха ([К] windupTicks 48 →
 * 16 тиков на стадию; множитель Ауры Храмовника меняет длину замаха целиком —
 * границы стадий следуют за ней, ключ каждый тик выводится заново). Тик
 * выстрела и восстановление — обратно 'preacher': телеграф никогда не
 * переживает свой выстрел, сброшенный замах (укрытие, цель потеряна) гаснет
 * тем же тиком.
 *
 * Ключ — ПРОИЗВОДНАЯ тика и фазы атаки: состояние не добавляется, rng нет
 * (ADR-0002). Механизм — тот же, что у Точки эвакуации (state.ts: поле
 * сущности не меняется, ключ переименовывает снимок). Читает state.ts
 * (snapshotOf); объявляет ключи src/assets (preacher:heat1..heat3).
 */
export function preacherSpriteKey(boss: EntityState, tick: number): string {
  const attack = boss.ai !== null ? boss.ai.attack : null;
  if (boss.dead || attack === null || attack.phase !== 'windup') return 'preacher';
  const windup = attack.untilTick - attack.startTick;
  if (windup <= 0) return 'preacher';
  // startTick — шаг мира (ctx.tick), tick — метка снимка: она на единицу
  // больше шага, чей мир в ней показан (stepSim инкрементирует счётчик в
  // конце шага). Прогресс замаха — по шагам мира: elapsed 0..windup − 1.
  const elapsed = Math.max(0, tick - 1 - attack.startTick);
  const stage = Math.min(JET_HEAT_STAGES - 1, Math.floor((elapsed * JET_HEAT_STAGES) / windup));
  return `preacher:heat${stage + 1}`;
}

/**
 * Сегменты Огненной струи в канале fx (SUMWOLF-308; контракт — Snapshot.fx,
 * types.ts): от «рта» босса вдоль записанного на тике выстрела луча
 * (JetBeamState — пишет ai.ts, fireShot) шагом JET_STEP_CELLS, последний
 * сегмент не дальше длины луча (до цели, стены/поля или полной дальности).
 * Живёт JET_BEAM_LIFE_TICKS тиков с тика выстрела включительно — урон и пламя
 * одного тика, потом луч гаснет. Мёртвый босс пламени не дышит.
 *
 * Позиция сегмента i — центр босса + (рот + i × шаг) по лучу (умножение, не
 * накопление: нет дрейфа float), z — линия луча в этой точке (наклон к глазу
 * цели, ВЫ-4; на плоской карте 0,5), угол — направление луча. Детерминизм:
 * производная записи и тика, rng нет (ADR-0002). Читает state.ts (snapshotOf);
 * Кукловод и прочие враги канала не пишут (у них jetBeam null).
 *
 * untilTick — окно жизни луча тем же числом, что JetBeamState.untilTick
 * (SUMWOLF-374, контракт — FxSnapshot): снимок заморожен на исходе 'death',
 * и кадр гасит струю в переходе смерти по нему, а не по тику снапшота. Новое
 * состояние не добавляется и в хеш не входит (hash.ts: hashFx) — поток байт
 * прежний.
 */
export function preacherFx(boss: EntityState, tick: number): readonly FxSnapshot[] {
  const beam = boss.jetBeam;
  if (boss.dead || beam === null || tick > beam.untilTick) return [];
  // Целое число сегментов, влезающих между «ртом» и концом луча; последний
  // центр заведомо ≤ len: рот + шаг × floor((len − рот)/шаг) ≤ len.
  const count = Math.floor((beam.len - JET_MOUTH_CELLS) / JET_STEP_CELLS) + 1;
  if (count <= 0) return [];
  const dirX = cos(beam.angle);
  const dirY = sin(beam.angle);
  const untilTick = beam.untilTick;
  const segments: FxSnapshot[] = [];
  for (let i = 0; i < count; i++) {
    const d = JET_MOUTH_CELLS + i * JET_STEP_CELLS;
    segments.push({
      x: beam.x + dirX * d,
      y: beam.y + dirY * d,
      z: beam.z + beam.dz * d,
      angle: beam.angle,
      spriteKey: JET_SPRITE_KEY,
      untilTick,
    });
  }
  return segments;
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
  //    (PUPPETEER.wavesAfterDeath = 0, ст. 1702). Правило кукольное: босс R1
  //    Проповедник волн не приказывает — его охрана активна с первого кадра
  //    (SUMWOLF-302), теги волн у Искр — маркеры групп, не приказы.
  if (!s.bossDead && boss !== null && !boss.dead && boss.kind === 'puppeteer') {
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
 * Чуяние боли своих ([К]-спека 302 §3.3, PREACHER.alertOnAnySparkHit; перенос
 * В-5b/В-5c с кукол): ранение ИЛИ гибель ЛЮБОЙ Искры Рейда — любой причиной,
 * одним выстрелом тоже, Искры с тегом и без («канцелярия» включительно) —
 * будит Проповедника и даёт ему позицию бьющего (`attacker`). Канон — ст. 1833
 * (самоорганизация) и ст. 1622 («рассказывали об этом всем своим
 * соплеменникам»). Без правила дальний отстрел охраны через простенок — чиз,
 * механический слепок alertLairOnPuppetHit. Босс — только Проповедник и пока
 * жив; волны не приказываются (у Искр их нет).
 */
function alertBossOnSparkHit(s: SimState, attacker: PlayerState): void {
  const boss = s.boss;
  if (boss === null || boss.dead || s.bossDead || boss.ai === null) return;
  if (boss.kind !== 'preacher' || !PREACHER.alertOnAnySparkHit) return;
  alertByPain(boss, boss.ai, s.tick, attacker.id, attacker.x, attacker.y);
}

/**
 * Хук combat.ts: враг получил урон и выжил.
 *  - Босс (Кукловод / Проповедник): «первый урон» — тревога и знание, откуда
 *    ударили; у Кукловода это ещё триггер волны 1 (спека §6.3).
 *  - Кукла: ранение — приказ её волне и тревога Кукловода, пока тот жив
 *    (alertLairOnPuppetHit). Встаёт вся волна, а не только раненая, и Кукловод
 *    узнаёт позицию оперативника: кукла остаётся под его контролем, а сила
 *    Кукловода — от числа кукол (ст. 1703). Иначе кукол логова снимали по одной
 *    издалека бесшумно: семь кукол за 2,8 с при нуле активных, альт-килл без
 *    боя с волнами. Урон «страхующей» будит только Кукловода (В-5b).
 *  - Искра (SUMWOLF-302): ранение любой Искры Рейда будит Проповедника
 *    (alertBossOnSparkHit) — охрана активна с первого кадра, поднимать нечего.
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
  if (target.kind !== 'puppet') {
    if (isLiveSpark(target)) alertBossOnSparkHit(s, attacker);
    return;
  }
  if (target.dead) return;
  alertLairOnPuppetHit(s, target, attacker);
  if (target.puppetState === 'dormant') {
    if (activePuppetCount(s) < PUPPETEER.maxActivePuppets) {
      startPuppetRise(s, target, attacker.x, attacker.y, attacker.id);
    }
  }
}

/**
 * Хук combat.ts: враг погиб.
 *  - Босс (Кукловод / Проповедник): цель Рейда выполнена — Точка эвакуации
 *    открыта. Событие bossKilled различает путь — урон или истребление всех
 *    кукол ('allPuppetsDead'; путь только Кукловода — правило ст. 1703, у
 *    Проповедника его нет, SUMWOLF-302). Куклы Кукловода остаются в ожидании
 *    (ст. 1702); охрана Проповедника дерётся как обычные враги — ложиться ей
 *    не с чего, dormant у Искр нет.
 *  - Кукла: гибель — для Кукловода то же, что ранение ([К]
 *    PUPPETEER.orderWaveOnPuppetDeath, В-5c): приказ её волне и тревога
 *    Кукловода — ЛЮБОЙ причиной, одним выстрелом тоже. Иначе однозалповые
 *    стволы («Марсельеза», «Сулейман», «Болт», «Шар») снимали лежащие волны
 *    без приказа. До проверки «последняя кукла»: Кукловод узнаёт об уроне,
 *    даже если этим же ударом погибает.
 *  - Искра (SUMWOLF-302): гибель — тот же «чуй боли» (alertBossOnSparkHit):
 *    Кукловод узнаёт о гибели даже своей же ударом; Искра Проповедника — тем
 *    более (ст. 1622: рассказывают всем своим).
 *  - Последняя кукла: канон ст. 1703 — Кукловод умирает В ТОТ ЖЕ ТИК, если ещё
 *    жив. «Страхующие» считаются: все без исключения. Правило кукольное:
 *    у Проповедника альт-килла нет — «дождь на базу» ослабляет Ауру жара, а
 *    не убивает (решение владельца, v1).
 */
export function onEnemyKilled(s: SimState, target: EntityState, cause: BossDeathCause, killer: PlayerState): void {
  if (isBossKind(target.kind)) {
    bossDeathConsequences(s, cause);
    return;
  }
  if (target.kind === 'puppet' && PUPPETEER.orderWaveOnPuppetDeath) alertLairOnPuppetHit(s, target, killer);
  if (isSparkBody(target)) alertBossOnSparkHit(s, killer);
  if (target.kind !== 'puppet' || !PUPPETEER.diesWhenAllPuppetsDead) return;
  const boss = s.boss;
  if (boss === null || boss.dead || boss.kind !== 'puppeteer') return;
  for (const e of s.entities) if (isLivePuppet(e)) return;
  // «Убито» за Кукловода растёт тому, кто срезал последнюю куклу, — как за неё саму.
  killEnemy(s, killer, boss, 'allPuppetsDead');
}

/**
 * Последствия гибели босса — общие для руки оперативника (onEnemyKilled) и
 * среды (onEnemyKilledByWorld, альт-килл по [К] 789a324): Точка эвакуации
 * открыта (s.bossDead — тот же флаг, что Этап 'evacuate' снапшота), куклы
 * Кукловода возвращаются в ожидание (ст. 1702), событие bossKilled.
 */
function bossDeathConsequences(s: SimState, cause: BossDeathCause): void {
  s.bossDead = true;
  if (s.boss !== null && s.boss.kind === 'puppeteer') {
    for (const e of s.entities) {
      if (isActivePuppet(e)) returnToDormant(s, e);
    }
  }
  s.events.emit(s.tick + 1, { kind: 'bossKilled', cause });
}

/**
 * Хук combat.ts (killEnemyByWorld): враг погиб ОТ СРЕДЫ — FALL-падение
 * (SUMWOLF-315, [К] §3Б.1, вердикт 2026-12-06). Источника-стрелка нет, поэтому
 * от правила onEnemyKilled остаётся только это:
 *  - КУКЛА: гибель для Кукловода — как ранение ([К] В-5c «гибель = как
 *    ранение») — будится по правилу страхующих (В-5b) БЕЗ приказа волн и БЕЗ
 *    позиции бьющего (среда не бьёт; Кукловод видит, ГДЕ погибла его кукла, —
 *    ст. 1700, глазами кукол), цели оперативника не узнаёт;
 *  - ИСКРА: «чуяние боли своих» Проповедника НЕ срабатывает — позиции
 *    бьющего нет ([К]-спека 302 §3.3; осознанное v1-ограничение);
 *  - счёт «Убито» не растёт (стрелка нет — растить некому), альт-килл «все
 *    куклы мертвы» (ст. 1703) — путь оперативника, средой не оценивается.
 * Босс средой не погибает никогда: кромку не покидают ([К] ПАД-4b), guard —
 * damageEnemyByWorld (combat.ts).
 */
export function onEnemyKilledByWorld(s: SimState, target: EntityState): void {
  if (target.kind === 'puppet' && PUPPETEER.orderWaveOnPuppetDeath) alertLairOnPuppetWorldDeath(s, target);
  // Альт-килл «все куклы мертвы» (ст. 1703; [К] 789a324) — БЕЗУСЛОВЕН:
  // оценивается на ЛЮБОМ событии смерти куклы, не только от руки оперативника
  // («истребить все без исключения кукол — хозяин умрёт в ту же секунду» —
  // факт гибели всех, не деяние игрока; чит-фарма нет: спрыгивает кукла по
  // [К] ПАД-4 только к цели ниже в прямой видимости — игрок у кромки в зоне
  // удара, риск-скилл). Кукловод умирает КАК ОТ ИСТРЕБЛЕНИЯ, но среда — не
  // стрелок: «Убито» не растёт (killEnemyBody без killer), последствия
  // гибели босса — те же (bossDeathConsequences, bossKilled 'allPuppetsDead').
  if (target.kind !== 'puppet' || !PUPPETEER.diesWhenAllPuppetsDead) return;
  const boss = s.boss;
  if (boss === null || boss.dead || boss.kind !== 'puppeteer') return;
  for (const e of s.entities) if (isLivePuppet(e)) return;
  killEnemyBody(s, boss);
  bossDeathConsequences(s, 'allPuppetsDead');
}

/**
 * Разбудить Кукловода гибелью куклы от среды: правило страхующих (В-5b —
 * «страхующая» будит только при [К] alertOnAnyPuppetHit), БЕЗ приказа волн
 * (волна среде не приказывается — «будит без приказа волн») и БЕЗ позиции
 * бьющего. Кукловод узнаёт место гибели куклы (известная позиция = точка
 * смерти, ст. 1700) и идёт туда; цели оперативника у него нет — дойдя и не
 * увидев никого, ищет и возвращается к патрулю (ai.ts, search). Кукловод мёртв
 * — реакции нет (ст. 1702), как в alertLairOnPuppetHit.
 */
function alertLairOnPuppetWorldDeath(s: SimState, puppet: EntityState): void {
  const boss = s.boss;
  if (boss === null || boss.dead || s.bossDead || boss.ai === null) return;
  if (puppet.insurance && !PUPPETEER.alertOnAnyPuppetHit) return;
  const ai = boss.ai;
  ai.knownX = puppet.x;
  ai.knownY = puppet.y;
  ai.knowsPlayer = true;
  if (ai.mode === 'patrol') ai.alertTick = s.tick;
  ai.mode = 'chase';
  boss.alerted = true;
}
