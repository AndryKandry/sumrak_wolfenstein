/**
 * Состояния экранной машины UI (SUMWOLF-7/8, DESIGN §4.1, §4.10).
 * 'game' — оверлей скрыт: кадр и HUD в работе, ввод идёт в CommandSink.
 *
 * Исходы Рейда (SUMWOLF-8, DESIGN §4.10) — три конечных DOM-экрана поверх
 * кадра: 'death' (здоровье = 0), 'fail' (Таймер необратимости истёк) и
 * 'summary' (Точка эвакуации достигнута). Их показывает точка сборки по
 * snap.outcome через ScreensHandle.showOutcome — ui исход не выводит сам.
 */
export type ScreenState =
  | 'menu'
  | 'classSelect'
  | 'briefing'
  | 'game'
  | 'pause'
  | 'death'
  | 'fail'
  | 'summary';

/** Кнопки экранов исхода: «Повторить Рейд»/«Новый Рейд» и «В меню». */
export type OutcomeAction = 'retry' | 'menu';

/**
 * Данные экранов исхода — из снапшота последнего тика Рейда (снимает точка
 * сборки). classId '' — Рейд без класса (фикстуры): строка «Класс» показывает
 * «—» (контракт снапшота: отсутствие значения переносится).
 */
export interface OutcomeData {
  readonly outcome: 'death' | 'fail' | 'evacuation';
  readonly classId: string;
  /** Прошло времени Рейда, мс: timerTotalMs − timerRemainMs последнего тика. */
  readonly elapsedMs: number;
  readonly kills: number;
  readonly secretsFound: number;
  readonly secretsTotal: number;
  /** Собранные ярусы пропусков — те же числа, что PlayerSnapshot.passTiers. */
  readonly passTiers: readonly number[];
}
