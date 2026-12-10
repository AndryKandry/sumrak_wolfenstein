// Точка сборки аудио-смоуков (tests/audio/): настоящий AudioEngine и настоящий
// Sim в одном бандле — порядок и тайминги фронта перезарядки проверяются на
// реальной цепочке Sim → Snapshot → AudioEngine (SUMWOLF-201). Ядро sim
// (state/sim/combat) — для сцен Отряда и гибели места (SUMWOLF-154): шаг с
// командами с адресатом (ADR-0007), урон конкретному месту, снапшот ядра.
// Пресеты эмбиента и ключи Рейдов — пины слоёв per-Рейд (SUMWOLF-377):
// покрытие RAID_MAPS настроениями и различимость настроений сверяются на
// ключах из data/raids.ts.
export { AudioEngine } from '../../src/audio/engine';
export { RaidAmbient } from '../../src/audio/ambient';
export {
  MOODS,
  DEFAULT_MOOD_ID,
  STAGE_TRIM,
  DEPTH_OUTSIDE,
  DEPTH_SETUP,
  PELENA,
  COMBAT,
  BEAT,
  raidMoodOf,
  zoneDepthAt,
} from '../../src/audio/mood-presets';
export { OPERATIVE_DOWN, RELOAD_START, RELOAD_END, STEP } from '../../src/audio/derived-sounds';
export { shotSound } from '../../src/audio/weapon-sounds';
export { EVENT_SOUNDS } from '../../src/audio/event-sounds';
export { createNoiseBuffer, VoiceBudget, distanceGain, specTailSec } from '../../src/audio/synth';
export { RAID1_ID, KRAKOW_RAID_ID, RAID3_ID, RAID4_ID, RAID8_ID, RAID9_ID, RAID_META } from '../../src/sim/data/raids';
export { DIFFICULTY } from '../../src/sim/data/stats';
export { Sim, stepSim } from '../../src/sim/sim';
export { createSimState, snapshotOf } from '../../src/sim/state';
export { damagePlayer } from '../../src/sim/combat';
export { createRaidMap } from '../../src/sim/data/raid-map';
