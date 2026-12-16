// Точка сборки аудио-смоуков (tests/audio/): настоящий AudioEngine и настоящий
// Sim в одном бандле — порядок и тайминги фронта перезарядки проверяются на
// реальной цепочке Sim → Snapshot → AudioEngine (SUMWOLF-201). Ядро sim
// (state/sim/combat) — для сцен Отряда и гибели места (SUMWOLF-154): шаг с
// командами с адресатом (ADR-0007), урон конкретному месту, снапшот ядра.
// Фразы MIDI CC0 (ADR-0012 Ф3-Ф4): плеер и реестр фраз — пины Фраз ведёт
// tests/audio/phrases-smoke.mjs; эмбиент и его пресеты — reload-order-smoke.
// Шапка — ТОЛЬКО ре-экспорты `export … from` (ревью волны D: не смешивать
// import и export; файл ничего не использует внутри — импортов нет).
export { AudioEngine, type AudioHandle } from '../../src/audio/engine';
export { RaidAmbient } from '../../src/audio/ambient';
export { PhrasePlayer } from '../../src/audio/phrases-player';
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
export { PHRASES } from '../../src/audio/phrases';
export { createNoiseBuffer, VoiceBudget, distanceGain, specTailSec, renderSpec, NEUTRAL } from '../../src/audio/synth';
export { OPERATIVE_DOWN, RELOAD_START, RELOAD_END, STEP } from '../../src/audio/derived-sounds';
export { shotSound } from '../../src/audio/weapon-sounds';
export { EVENT_SOUNDS } from '../../src/audio/event-sounds';
export { createSimState, snapshotOf } from '../../src/sim/state';
export { Sim, stepSim } from '../../src/sim/sim';
export { damagePlayer } from '../../src/sim/combat';
export { createRaidMap } from '../../src/sim/data/raid-map';
export { RAID1_ID, KRAKOW_RAID_ID, RAID3_ID, RAID4_ID, RAID8_ID, RAID9_ID, RAID_META } from '../../src/sim/data/raids';
export { DIFFICULTY } from '../../src/sim/data/stats';
