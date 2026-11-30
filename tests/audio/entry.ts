// Точка сборки аудио-смоуков (tests/audio/): настоящий AudioEngine и настоящий
// Sim в одном бандле — порядок и тайминги фронта перезарядки проверяются на
// реальной цепочке Sim → Snapshot → AudioEngine (SUMWOLF-201).
export { AudioEngine } from '../../src/audio/engine';
export { RELOAD_START, RELOAD_END } from '../../src/audio/derived-sounds';
export { shotSound } from '../../src/audio/weapon-sounds';
export { EVENT_SOUNDS } from '../../src/audio/event-sounds';
export { specTailSec } from '../../src/audio/synth';
export { Sim } from '../../src/sim/sim';
export { createRaidMap } from '../../src/sim/data/raid-map';
export { WEAPONS, CLASSES, PERSEUS_SCHEMES } from '../../src/sim/data/stats';
