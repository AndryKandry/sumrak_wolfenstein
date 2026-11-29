/**
 * Способности классов оперативников (SUMWOLF-6): состояние класса, SpecialCmd,
 * тик способностей и хуки боя.
 *
 * ОТРЯД (ADR-0007; SQUAD.abilitiesSelfOnly). Способность и лечение — только на
 * своего оперативника: каждая функция получает его аргументом, тик обходит
 * Отряд по возрастанию номера (sim.ts зовёт stepAbilities один раз на тик).
 * Областью на врагов Аура Храмовника остаётся и в Отряде (inAura — от любого
 * живого Храмовника с включённой Аурой), Силовое поле Инженера прозрачно всем
 * оперативникам. Союзного лечения и Ауры на союзников нет (О-24, v0.4+).
 *
 * Класс входит в sim один раз — при создании Рейда (ADR-0006), поэтому и
 * способность одну выбирает classId: одна команда special, семь прочтений.
 * Числа — [К] из data/stats.ts (спека баланса §5.3), канон — Книга игрока
 * (MCP `sumrak`), статьи — у словарей в stats.ts.
 *
 * ЧТО ЗДЕСЬ ПО КЛАССАМ (ResourceKind — ячейка ресурса HUD, resource/resourceMax):
 *  - ВОИН ОРДЕНА — Щит Сил (ст. 7): поглощает урон первым, регенерирует через
 *    SHIELD_OF_POWER.regenDelayTicks без урона, по единице за regenIntervalTicks.
 *    Пассивен: SpecialCmd ничего не делает. Шаги урона — combat.ts damagePlayer.
 *  - ШТУРМОВИК — Заряд Адреналина (ст. 14): килл в радиусе ADRENALINE.killRadiusCells
 *    даёт заряд; SpecialCmd тратит ADRENALINE.cost зарядов на всплеск
 *    ADRENALINE.durationTicks — темп стволов ×4/3 (weapons.ts) и скорость ×4/3
 *    (player.ts). Канон даёт «+1 Действие», поэтому всплеск, а не рывок.
 *  - РАЗВЕДЧИК — пассивен: скорость и половинная дальность обнаружения
 *    (player.ts, ai.ts). Активной способности в срезе нет.
 *  - ИНЖЕНЕР — Силовое поле (ст. 1489): SpecialCmd ставит устройство перед
 *    собой (fields.ts). Ресурс — число устройств.
 *  - ОПЕРАТОР — «Персей» (perseus.ts, SUMWOLF-5): ресурс — Перегрев, Схемы
 *    переключает SchemeCmd. SpecialCmd не к месту.
 *  - ХРАМОВНИК — Аура (ст. 33, «Сплочённость отряда»; в одиночном Рейде отряда
 *    нет — игровое прочтение присутствия Проповедника): SpecialCmd включает и
 *    выключает. Активная расходует ресурс (AURA.drainIntervalTicks), снижает
 *    входящий урон (combat.ts) и замедляет врагов в радиусе AURA.radiusCells
 *    вместе с их замахом (ai.ts). В покое ресурс восстанавливается.
 *  - МЕДИК — Инъекторы (талант «Полевой медик», ст. 371; решение О-3 — ресурс
 *    «Инъекторы», активные): SpecialCmd вводит INJECTORS.heal HP за время,
 *    не чаще раза в INJECTORS.cooldownTicks. Аптечка лечит его сильнее
 *    (player.ts).
 *
 * ПОРЯДОК ТИКА. Способности идут сразу после команд и до шага оперативника:
 * включённая в этом тике Аура уже замедляет врагов и держит удар; регенерация
 * Щита считается до ударов этого тика — как в модели game-designer (balance-smoke,
 * И-4): первый шаг регенерации приходится ровно на regenDelayTicks после удара.
 *
 * «НЕ К МЕСТУ» (зарядов нет, идёт всплеск, устройство некуда ставить, Аура
 * пуста, инъектор на кулдауне или HP полное) — команда не применяется и ресурс
 * не тратится (commands.ts).
 *
 * СОБЫТИЯ. Способность — состояние, а не разовый факт: HUD читает resource и
 * список сущностей (поля). Единственное событие — injectorUsed: плашка
 * «Инъектор +30» (контракт SimEvent).
 *
 * Ресурс Перегрева ведёт perseus.ts, ресурс Устройств — fields.ts: у каждого
 * числа один писатель.
 */
import { healPlayer } from './combat';
import { ADRENALINE, AURA, CLASSES, INJECTORS, SHIELD_OF_POWER, type ClassBalance, type ClassId, type ResourceKind } from './data/stats';
import type { EntityState } from './entities';
import { placeField, stepFields } from './fields';
import type { PlayerState } from './player';
import type { SimState } from './state';

/** Словарь классов для поиска по строковому id (classId приходит строкой). */
const CLASSES_BY_ID: Readonly<Record<string, ClassBalance | undefined>> = CLASSES;

/** Ресурс класса — форма ячейки HUD; без класса ('') и у неизвестного — 'none'. */
export function classResource(classId: string): ResourceKind {
  return CLASSES_BY_ID[classId]?.resource ?? 'none';
}

/** Способности оперативника — внутреннее состояние. Мутирует только sim. */
export interface AbilityState {
  /**
   * Воин Ордена: тик, от которого Щит Сил регенерирует по единице за
   * SHIELD_OF_POWER.regenIntervalTicks. Каждый дошедший удар отодвигает его
   * на regenDelayTicks (combat.ts). Пока Щит полон — не читается.
   */
  shieldRegenTick: number;
  /**
   * Штурмовик: тик конца всплеска Адреналина. Всплеск активен, пока тик Рейда
   * меньше; до первого всплеска — 0 (никогда не активен).
   */
  adrenalineUntilTick: number;
  /** Храмовник: Аура включена (расходуется и действует). */
  auraActive: boolean;
  /** Храмовник: тик ближайшего шага шкалы Ауры — расход активной либо восстановление в покое. */
  auraTick: number;
  /** Медик: тик готовности следующего инъектора (INJECTORS.cooldownTicks с начала ввода). */
  injectorReadyTick: number;
  /** Медик: осталось ввести HP текущим инъектором; 0 — ввода нет. */
  infuseLeft: number;
  /** Медик: тик следующей точки ввода (INJECTORS.healIntervalTicks). */
  infuseTick: number;
}

/** Способности на старте Рейда: у всех классов пассивны, активных нет. */
export function createAbilities(): AbilityState {
  return {
    shieldRegenTick: 0,
    adrenalineUntilTick: 0,
    auraActive: false,
    auraTick: 0,
    injectorReadyTick: 0,
    infuseLeft: 0,
    infuseTick: 0,
  };
}

/** Идёт ли всплеск Адреналина Штурмовика на тике `tick`. */
export function adrenalineBurstActive(p: PlayerState, tick: number): boolean {
  return p.resourceKind === 'adrenaline' && tick < p.abilities.adrenalineUntilTick;
}

/**
 * Точка (x, y) — в Ауре Храмовника: Аура включена и точка не дальше
 * AURA.radiusCells от оперативника. Спрашивает ИИ врагов (state.ts).
 */
export function inAura(s: SimState, x: number, y: number): boolean {
  const radius = AURA.radiusCells;
  // Погибший не действует: труп не цель и не тело.
  for (const p of s.players) {
    if (p.dead || !p.abilities.auraActive) continue;
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy <= radius * radius) return true;
  }
  return false;
}

/**
 * SpecialCmd — способность класса. Одна команда для всех: какая способность,
 * решает classId. Переключатель исчерпывающий: класс без ветки не компилируется,
 * а строка вне словаря падает исключением — как неизвестный класс в createPlayer
 * (ошибка данных, а не «не к месту»).
 */
export function applySpecial(s: SimState, p: PlayerState): void {
  // createPlayer уже отбраковал неизвестный id; '' — Рейд без класса (фикстуры смоуков).
  const classId = p.classId as ClassId | '';
  switch (classId) {
    case '':
      return;
    case 'warrior':
      // Щит Сил пассивен: поглощает урон и регенерирует сам (combat.ts, stepAbilities).
      return;
    case 'assault':
      startAdrenalineBurst(s, p);
      return;
    case 'scout':
      // SUMWOLF-6-followup: активной способности Разведчика в срезе нет — скорость и
      // маскировка (половинная дальность обнаружения) пассивны.
      return;
    case 'engineer':
      placeField(s, p);
      return;
    case 'operator':
      // «Персей» пересобирается командой scheme (SchemeCmd); Особой способности нет.
      return;
    case 'templar':
      toggleAura(s, p);
      return;
    case 'medic':
      useInjector(s, p);
      return;
    default: {
      const unhandled: never = classId;
      throw new Error(`Неизвестный класс оперативника «${String(unhandled)}»: способности нет в CLASSES (data/stats.ts)`);
    }
  }
}

/**
 * Всплеск Адреналина: ADRENALINE.cost зарядов → ADRENALINE.durationTicks темпа.
 * Пока всплеск идёт, новый не начинается и заряды не тратятся: запас в 6 зарядов
 * — это ровно два всплеска (И-5), продлевать один и тот же нечем.
 */
function startAdrenalineBurst(s: SimState, p: PlayerState): void {
  const ab = p.abilities;
  if (s.tick < ab.adrenalineUntilTick || p.resource < ADRENALINE.cost) return;
  p.resource -= ADRENALINE.cost;
  ab.adrenalineUntilTick = s.tick + ADRENALINE.durationTicks;
}

/**
 * Аура: включить при непустом ресурсе либо выключить досрочно — остаток
 * сохраняется и сразу начинает восстанавливаться.
 */
function toggleAura(s: SimState, p: PlayerState): void {
  const ab = p.abilities;
  if (ab.auraActive) {
    ab.auraActive = false;
    ab.auraTick = s.tick + AURA.regenIntervalTicks;
    return;
  }
  if (p.resource <= 0) return;
  ab.auraActive = true;
  ab.auraTick = s.tick + AURA.drainIntervalTicks;
}

/**
 * Инъектор: ввод INJECTORS.heal HP — по единице за INJECTORS.healIntervalTicks
 * (stepInfusion); кулдаун отсчитывается с начала ввода. Событие injectorUsed
 * идёт в момент нажатия с тем лечением, которое будет введено: запас до
 * максимума HP известен сразу, а плашка «Инъектор +30» не ждёт секунду.
 */
function useInjector(s: SimState, p: PlayerState): void {
  const ab = p.abilities;
  if (p.resource <= 0 || s.tick < ab.injectorReadyTick || p.hp >= p.maxHp) return;
  const heal = Math.min(INJECTORS.heal, p.maxHp - p.hp);
  p.resource -= 1;
  ab.injectorReadyTick = s.tick + INJECTORS.cooldownTicks;
  ab.infuseLeft = heal;
  ab.infuseTick = s.tick + INJECTORS.healIntervalTicks;
  s.events.emit(s.tick + 1, { kind: 'injectorUsed', playerId: p.id, heal });
}

/**
 * Тик способностей — после команд и до шага оперативника (порядок — sim.ts):
 * поля Отряда распадаются, затем ресурс класса шагает у каждого живого по
 * возрастанию номера.
 */
export function stepAbilities(s: SimState): void {
  stepFields(s);
  for (const p of s.players) {
    if (!p.dead) stepClassResource(s, p);
  }
}

/** Ресурс класса одного оперативника за тик: Щит Сил, Аура, ввод инъектора. */
function stepClassResource(s: SimState, p: PlayerState): void {
  const ab = p.abilities;
  const tick = s.tick;
  switch (p.resourceKind) {
    case 'shield':
      // Регенерация: через regenDelayTicks после последнего удара, затем по единице
      // за regenIntervalTicks. Момент шага — производная от тика, без накопления.
      if (
        p.resource < p.resourceMax &&
        tick >= ab.shieldRegenTick &&
        (tick - ab.shieldRegenTick) % SHIELD_OF_POWER.regenIntervalTicks === 0
      ) {
        p.resource += 1;
      }
      break;
    case 'aura': {
      if (tick < ab.auraTick) break;
      if (ab.auraActive) {
        p.resource -= 1;
        ab.auraTick += AURA.drainIntervalTicks;
        if (p.resource <= 0) {
          // Истощена: Аура гаснет, шкала приходит в себя лишь в покое.
          p.resource = 0;
          ab.auraActive = false;
          ab.auraTick = tick + AURA.regenIntervalTicks;
        }
      } else if (p.resource < p.resourceMax) {
        p.resource += 1;
        ab.auraTick += AURA.regenIntervalTicks;
      }
      break;
    }
    case 'injectors': {
      // Ввод: по единице HP за healIntervalTicks, не выше maxHp (healPlayer).
      if (ab.infuseLeft > 0 && tick >= ab.infuseTick) {
        if (healPlayer(s, p, 1) <= 0) {
          ab.infuseLeft = 0;
        } else {
          ab.infuseLeft -= 1;
          ab.infuseTick += INJECTORS.healIntervalTicks;
        }
      }
      break;
    }
    case 'adrenaline':
      // Всплеск — производная от тика (adrenalineBurstActive); шага нет.
      break;
    case 'devices':
      // Устройства — поля; их распад — stepFields выше.
      break;
    case 'heat':
      // Перегрев ведёт perseus.ts.
      break;
    case 'none':
      break;
    default: {
      const unhandled: never = p.resourceKind;
      throw new Error(`Неизвестный ресурс класса «${String(unhandled)}» (ResourceKind, data/stats.ts)`);
    }
  }
}

/**
 * Хук combat.ts (через state.ts): враг погиб — Заряд Адреналина за килл вблизи
 * (ст. 14: «на расстоянии 5 метров или меньше»), в пределах CLASSES.resourceMax.
 */
export function gainAdrenalineOnKill(p: PlayerState, target: EntityState): void {
  if (p.resourceKind !== 'adrenaline' || p.resource >= p.resourceMax) return;
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const radius = ADRENALINE.killRadiusCells;
  if (dx * dx + dy * dy > radius * radius) return;
  p.resource += 1;
}
