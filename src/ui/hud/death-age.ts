/**
 * Возраст перехода смерти для HUD-откликов (SUMWOLF-375; SUMWOLF-105,
 * ADR-0006 п. 6, DESIGN §5.4): тик, по которому HUD старит свои отклики во
 * времени — индикатор направления урона (§4.9.6), мигание ячеек §4.9.2 и
 * старение плашек §4.12.2.
 *
 * С тиком исхода 'death' sim заморожен (ADR-0006 п. 6): Snapshot.tick больше
 * не растёт, и по нему отклики в переходе стоят на месте — свежий удар
 * подсвечивает кромку, пока экран смерти не сменёт кадр. Движок это уже решил
 * виртуальным тиком «тик снапшота + возраст» (scanCombatAges,
 * canvas-renderer.ts: `deathAge < 0 ? snap.tick : snap.tick + deathAge`);
 * HUD-часть — здесь, тот же класс дефекта и та же формула (hudTickOf).
 *
 * ЧАСЫ ОДНИ — в точке сборки (deathStartedAt, DEATH_TICK_MS, main.ts): своих
 * часов и rAF-отсчёта у ui нет. Возраст приходит с каждым showOutcome исхода
 * 'death' (OutcomeData.deathAgeTicks, ADR-0006 дополнение о переходе) — его
 * публикует screens.ts (showOutcome), читает оверлей HUD в своём кадре.
 * Хранитель — состояние уровня модуля, как reduced motion (overlay.ts): один
 * на процесс, сброс — на входе в 'game' (новый Рейд или продолжение из паузы,
 * screens.ts show()), чтобы возраст не тек из прошлого Рейда.
 *
 * ЛАГ ОДНОГО КАДРА: цикл точки сборки зовёт draw() РАНЬШЕ showOutcome
 * (main.ts, frame) — HUD читает возраст, поданный в прошлом кадре, то есть на
 * тик позже рендера (renderer.setDeathAge ставится ДО draw). Для откликов
 * перехода (индикатор 7 тиков, мигание 12, переход 81) один тик не виден;
 * раньше — только правкой цикла точки сборки, вне ui.
 */

/** Возраст перехода смерти, тиков; undefined — перехода нет (HUD старит по Snapshot.tick). */
let deathAgeTicks: number | undefined;

/**
 * Опубликовать возраст перехода (screens.ts showOutcome). Undefined — у исхода
 * перехода нет ('fail'/'evacuation') или Рейд начался заново: HUD старит по
 * тику снапшота, как до перехода.
 */
export function noteDeathAge(ticks: number | undefined): void {
  deathAgeTicks = ticks;
}

/** Возраст перехода на текущем кадре; undefined — перехода нет. */
export function deathAgeOf(): number | undefined {
  return deathAgeTicks;
}

/**
 * Тик HUD-откликов кадра. В переходе — виртуальный тик «тик снапшота +
 * возраст», тот же, что питает мировые отклики движка (scanCombatAges); без
 * перехода — тик снапшота бит в бит (hudTickOf(snap.tick) === snap.tick).
 */
export function hudTickOf(snapTick: number): number {
  return deathAgeTicks === undefined ? snapTick : snapTick + deathAgeTicks;
}
