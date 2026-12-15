// Точка сборки смоуков view-слоя и зон (tests/render/weapon-smoke.mjs,
// zones-smoke.mjs): настоящая цепочка Sim → CanvasRenderer.draw (движок → HUD →
// planes пола/потолка) плюс view-модель оружия от первого лица.
export { CanvasRenderer, frameText } from '../../src/render/canvas-renderer';
export { createHudOverlay } from '../../src/ui/hud/overlay';
export {
  Camera,
  DistanceShading,
  FrameBuffer,
  GridMap,
  MuzzleFlash,
  NO_EVENT_AGE,
  NO_FLASH_STYLE,
  PlaneRenderer,
  Raycaster,
  SnapshotWorld,
  VIEW_H,
  VIEW_W,
  createCombatAges,
  createTexture,
  pixelToRgb,
  scanCombatAges,
} from '../../src/render/engine';
export * as engine from '../../src/render/engine';
export { VIEW_3D } from '../../src/render/renderer';
export { Sim, stepSim } from '../../src/sim/sim';
// Непрерывная высота пола sim (ADR-0011 §А.1): равенство листов с движковым
// адаптером (SnapshotWorld.floorHeightAtPoint — запись, контракт 383) проверяет
// heights-smoke H18.
export { floorHeightAt as simFloorHeightAt } from '../../src/sim/world';
export { createSimState, snapshotOf } from '../../src/sim/state';
export { killEnemy } from '../../src/sim/combat';
export { createRaidMap } from '../../src/sim/data/raid-map';
export { HEIGHT_UNITS_PER_CELL as SIM_HEIGHT_UNITS_PER_CELL, PITCH_UNITS_PER_SLOPE as SIM_PITCH_UNITS_PER_SLOPE } from '../../src/sim/types';
export { P } from '../../src/render/palette';
export { COMBAT, HEIGHTS, PITCH, PERSEUS, PERSEUS_SCHEMES, TIMER, TICKS_PER_SEC, WEAPONS, CLASSES } from '../../src/sim/data/stats';
export { createSpriteTable, createSpriteTextures } from '../../src/assets/sprites';
// Живой мир (SUMWOLF-116 → SUMWOLF-137): стеновые текстуры и id пульсирующих
// «Пелена»-стен для WallPulse.bake (living-world.mjs).
export { createWallTextures, WALL_PELENA_SPARK, WALL_PELENA_SPARK2 } from '../../src/assets/textures';
// Листы-материалы горизонталей (SUMWOLF-316/313): floor-casting и торцы ступеней
// (heights-smoke.mjs, секции H2A/H17).
export { createHorizontalTextures, FLOOR_KRAKOW_ASPHALT, FLOOR_KRAKOW_DECK, FLOOR_KRAKOW_SOIL, CEILING_KRAKOW_CONCRETE, CEILING_KRAKOW_METAL } from '../../src/assets/horizontals';
export { WALL_STONE, WALL_BARRACKS, WALL_METAL } from '../../src/assets/texture-ids';
// Реестр Рейдов и карта R1 «Краковский пузырь» (SUMWOLF-269): зоны D/E/F на
// настоящей карте и храповик WALL_KRAKOW_* (zones-smoke.mjs, секция K).
export { createKrakowRaidMap } from '../../src/sim/data/krakow-map';
export { RAID1_ID, KRAKOW_RAID_ID, RAID_MAPS } from '../../src/sim/data/raids';
export * as textureIds from '../../src/assets/texture-ids';
export { createWeaponViews, MELEE_TIMING, RECOIL_STEP, RECOIL_TICKS } from '../../src/assets/weapon-view';
