/**
 * Состояния экранной машины UI (SUMWOLF-7, DESIGN §4.1).
 * 'game' — оверлей скрыт: кадр и HUD в работе, ввод идёт в CommandSink.
 */
export type ScreenState = 'menu' | 'classSelect' | 'briefing' | 'game';
