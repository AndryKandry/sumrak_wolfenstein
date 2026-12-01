import type { PlayerId } from '../sim/types';

/**
 * Состояния экранной машины UI (SUMWOLF-7/8, DESIGN §4.1, §4.10).
 * 'lobby' — Лобби: места отряда и выбор класса каждым местом (SUMWOLF-151).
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
  | 'lobby'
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
 * Действие пада в Лобби (SUMWOLF-151): D-крест ↑/↓ — шаг по классам, A —
 * подтвердить класс места. Тот же набор литералов объявлен в
 * input/gamepad.ts (LobbyPadAction): input и ui не импортируют друг друга,
 * совместимость — структурная.
 */
export type LobbyPadAction = 'up' | 'down' | 'confirm';

/**
 * Источник состояния геймпадов для Лобби (SUMWOLF-150/151). Подаёт точка
 * сборки (экземпляр GamepadController из input/gamepad.ts — сигнатуры
 * совпадают структурно); без него места 1–4 просто ждут пад («нажми A»).
 */
export interface LobbyPadSource {
  /** Индекс пада, привязанного к месту 1..4; null — место свободно. */
  seatPad(seat: number): number | null;
  /** Подписка: привязка мест сменилась (пад занял или освободил место). */
  onSeatsChanged(listener: () => void): void;
  /** Подписка: ввод пада места в Лобби (D-крест и A). */
  onLobbyInput(listener: (seat: number, action: LobbyPadAction) => void): void;
}

/**
 * Одна строка состава отряда к старту Рейда (SUMWOLF-151): место (номер в
 * отряде, он же PlayerId оперативника) и выбранный класс. Подаётся точке
 * сборки слушателем onStartSquad — Sim строит отряд по нему.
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
   * Снапшот пока причины не содержит (outcome есть, причина — нет): точка
   * сборки заполнит поле, когда снапшот её отдаст — запрос architect. Без
   * поля экран смерти показывает общую строку «Огонь противника».
   */
  readonly deathCause?: string;
}
