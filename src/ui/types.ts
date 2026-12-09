import type { DifficultyId, PlayerId } from '../sim/types';

/**
 * Имена пресетов Сложности Рейда — имена собственные (types.ts sim,
 * SUMWOLF-260: «в UI — только ими»): «Окраина», «Глубина», «Глубокая
 * Пелена», «Затмение». Одна запись на сборку — их читают и экран
 * «Сложность» сингл-пути (SUMWOLF-301), и селектор Хоста сетевого лобби
 * (SUMWOLF-300 Ф4); синхронность ключей с DIFFICULTY_ORDER держит тип
 * Record<DifficultyId, string>.
 */
export const DIFFICULTY_NAMES: Readonly<Record<DifficultyId, string>> = {
  edge: 'Окраина',
  depth: 'Глубина',
  deep: 'Глубокая Пелена',
  eclipse: 'Затмение',
};

/**
 * Состояния экранной машины UI (SUMWOLF-7/8, DESIGN §4.1, §4.10).
 * 'raidSelect' — выбор Рейда (ADR-0009 п. Е, SUMWOLF-272): сингл-путь
 * «Одиночная игра» (SUMWOLF-257, канон §4.4) идёт menu → raidSelect →
 * classSelect; список — метаданные RAID_META без фабрик карт (иначе импорт
 * реестра перечёркивает код-сплит, ADR-0009 п. А.4).
 * 'classSelect' — выбор класса (§4.5): сингл-путь «Одиночная игра» ведёт в него
 * из raidSelect. Локальное лобби общего экрана выведено из UI (решение
 * владельца 2026-12-01); кооп — только Сетевой Рейд.
 * 'difficulty' — выбор Сложности Рейда (SUMWOLF-301, дизайн 260 §3.6 РВ-3):
 * отдельный шаг сингл-маршрута classSelect → difficulty → briefing; список —
 * четыре пресета DIFFICULTY (data/stats.ts), строки-имена — в ui. У Сетевого
 * Рейда свой выбор Хоста в лобби (SUMWOLF-300 Ф4, v4 StartMsg.difficulty) —
 * netLobby.difficultyId, общий localStorage у них другой.
 * 'netlobby' — сетевое лобби (SUMWOLF-160): комната по коду, релей, состав
 * удалённых мест; из него точка сборки переводит в 'game' по старту Рейда.
 * 'game' — оверлей скрыт: кадр и HUD в работе, ввод идёт в CommandSink.
 *
 * Исходы Рейда (SUMWOLF-8, DESIGN §4.10) — три конечных DOM-экрана поверх
 * кадра: 'death' (здоровье = 0), 'fail' (Таймер необратимости истёк) и
 * 'summary' (Точка эвакуации достигнута). Их показывает точка сборки по
 * snap.outcome через ScreensHandle.showOutcome — ui исход не выводит сам.
 */
export type ScreenState =
  | 'menu'
  | 'raidSelect'
  | 'classSelect'
  | 'difficulty'
  | 'netlobby'
  | 'briefing'
  | 'game'
  | 'pause'
  | 'death'
  | 'fail'
  | 'summary';

/**
 * Комната сетевого лобби на экран (SUMWOLF-160): код и классы мест по номеру
 * (место 0 — хост), null — место ждёт игрока. Подаёт точка сборки по событиям
 * комнаты; ui состав не собирает.
 */
export interface NetRoomView {
  readonly code: string;
  readonly seats: readonly (string | null)[];
}

/**
 * Одна строка состава отряда к старту Рейда (SUMWOLF-151): место (номер в
 * отряде, он же PlayerId оперативника) и выбранный класс. Подаётся точке
 * сборки слушателем onStartSquad — Sim строит отряд по нему. В сингл-пути
 * (SUMWOLF-257) состав всегда одно место 0; строки мест 1–4 даёт только
 * Сетевой Рейд — через комнату, а не через ui.
 */
export interface SquadEntry {
  readonly seat: number;
  readonly classId: string;
}

/** Кнопки экранов исхода: «Повторить Рейд»/«Новый Рейд» и «В меню». */
export type OutcomeAction = 'retry' | 'menu';

/**
 * Состояние полноэкранного режима для подписи кнопок экранов (SUMWOLF-120,
 * ADR-0006 п. 2 дополнения). Подаёт точка сборки: supported =
 * document.fullscreenEnabled, active — по fullscreenchange. UI сам режим не
 * вызывает — только сигнал о клике (жест игрока остаётся точке сборки).
 */
export interface FullscreenState {
  readonly supported: boolean;
  readonly active: boolean;
}

/**
 * Одна строка исхода по игроку (SUMWOLF-221, ADR-0007 п. 9): оперативник
 * Отряда — номер, класс, личный счёт и состояние. Снимает точка сборки из
 * PlayerSnapshot последнего тика Рейда; погибший остаётся (ADR-0007: он в
 * Отряде до конца Рейда).
 */
export interface OutcomePlayer {
  /** Номер в Отряде (PlayerSnapshot.id, 0..SQUAD_MAX−1); UI-номер — id + 1. */
  readonly id: PlayerId;
  /** '' — Рейд без класса (фикстуры): строка показывает «—». */
  readonly classId: string;
  /** Личный счёт «Убито» (GLOSSARY «Убито» — растёт тому, кто стрелял). */
  readonly kills: number;
  /** Погиб (PlayerSnapshot.dead): назад не возвращается, до конца Рейда. */
  readonly dead: boolean;
}

/**
 * Данные экранов исхода — из снапшота последнего тика Рейда (снимает точка
 * сборки). classId '' — Рейд без класса (фикстуры): строка «Класс» показывает
 * «—» (контракт снапшота: отсутствие значения переносится).
 *
 * Сингл — частный случай (ADR-0007 п. 9): Отряд из одного → players не
 * передаётся вовсе, экраны показывают прежний вид по классId/kills Ведущего
 * (он же players[0]).
 */
export interface OutcomeData {
  readonly outcome: 'death' | 'fail' | 'evacuation';
  readonly classId: string;
  /** Прошло времени Рейда, мс: timerTotalMs − timerRemainMs последнего тика. */
  readonly elapsedMs: number;
  readonly kills: number;
  readonly secretsFound: number;
  readonly secretsTotal: number;
  /**
   * Собранные ярусы пропусков — на ОТРЯД (ADR-0007 п. 9: исходы по игрокам,
   * общее — на Отряд): объединение личных passTiers оперативников по
   * возрастанию, без повторов. Пропуск личный, но замок двери читает его у
   * носителя — Отряд в целом собрал именно объединённый набор. Числа те же,
   * что PlayerSnapshot.passTiers.
   */
  readonly passTiers: readonly number[];
  /**
   * Строки исхода по игрокам (SUMWOLF-221, ADR-0007 п. 9) — все места Отряда,
   * по возрастанию номера. Необязательное: точка сборки передаёт его, когда
   * Отряд больше одного (кооп, признак как у HUD-ряда §4.12 — players ≥ 2);
   * без поля и в сингле экраны показывают прежний вид без строк игроков.
   * Экраны по нему скрывают общие строки «Класс»/«Убито» (класс и счёт —
   * личные), «Время», «Секреты» и «Пропуска» остаются на Отряд.
   */
  readonly players?: readonly OutcomePlayer[];
  /**
   * Причина гибели оперативника — «от кого/чем» (SUMWOLF-115, экран смерти).
   * КОД причины — поле события playerHit (`cause`, SUMWOLF-320, контракт
   * architect: причина в событии, не в снапшоте — события вне хеша, поле без
   * бампа тега/версии); точка сборки берёт код последнего playerHit Ведущего
   * из окна событий. Строку исхода по коду переводит ui (deathCauseText,
   * outcome-screen). Необязательное: у ударов производителей, ещё не
   * проводящих коды (волна 320), `cause` нет — без поля экран смерти
   * показывает общую строку «Огонь противника».
   */
  readonly deathCause?: string;
  /**
   * Возраст перехода смерти, целые ТИКИ от первого кадра исхода (SUMWOLF-105,
   * DESIGN §5.4/§4.10). ЧАСЫ ОДНИ — в точке сборки (deathStartedAt,
   * DEATH_TICK_MS): с тиком исхода sim заморожен (ADR-0006 п. 6), по
   * Snapshot.tick возраст не посчитать, поэтому цикл кадра ведёт его сам и
   * подаёт с КАЖДЫМ showOutcome исхода 'death', пока машина в 'game' (тем же
   * возрастом питается рендер — renderer.setDeathAge). Шкала ui: 0…8 — кайма
   * смертельного удара (§2.8), 9…44 — падение камеры (--t-drop, §5.1),
   * 45…80 — гашение тремя ступенями по 12 тиков (--t-drop, §5.4), 81 — экран
   * смерти. У 'fail'/'evacuation' поля нет. Не задан — зовущий переход не
   * ведёт: экран смерти появляется сразу (прежний вид вызова, до 105).
   */
  readonly deathAgeTicks?: number;
}
