// Точка сборки смоуков эффектов боя (tests/render/fx/): настоящая цепочка
// Sim → CanvasRenderer.draw (движок → HUD → эффекты кадра).
export { CanvasRenderer, frameText } from '../../../src/render/canvas-renderer';
export { createHudOverlay } from '../../../src/ui/hud/overlay';
export {
  DamageFlash,
  EnemyHitIndex,
  FieldDecayList,
  MuzzleFlash,
  NO_EVENT_AGE,
  NO_FLASH_STYLE,
  bakeFieldFlash,
  bakeHitFlash,
  createCombatAges,
  createTexture,
  scanCombatAges,
  Degradation,
  FrameBuffer,
  SnapshotWorld,
  SpriteRenderer,
  VIEW_W,
  VIEW_H,
  pixelToRgb,
  toPixel,
} from '../../../src/render/engine';
export { VIEW_3D } from '../../../src/render/renderer';
export { Sim, stepSim } from '../../../src/sim/sim';
export { createSimState, snapshotOf } from '../../../src/sim/state';
export { killEnemy } from '../../../src/sim/combat';
export { createRaidMap } from '../../../src/sim/data/raid-map';
export { P } from '../../../src/render/palette';
export { TIMER, PERSEUS_SCHEMES, WEAPONS, CLASSES } from '../../../src/sim/data/stats';
export { createSpriteTable, createSpriteTextures } from '../../../src/assets/sprites';
