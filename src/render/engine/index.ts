/**
 * Рейкастер (ADR-0001): публичная поверхность движка.
 *
 * Данные:      EngineWorld / GridMap / Door (world.ts), Texture (texture.ts),
 *              EngineSprite (sprites.ts), RenderStyle (style.ts).
 * Геометрия:   Camera (camera.ts), castRay (raycast.ts).
 * Кадр:        FrameBuffer (frame.ts), Raycaster (raycaster.ts).
 */
export { FOV_DEG, CAMERA_PLANE, Camera } from './camera';
export { VIEW_W, VIEW_H, FrameBuffer } from './frame';
export { shadePixel, darkenRgb, ditherRgb, toPixel, pixelToRgb } from './pixel';
export { DistanceShading } from './shading';
export type { Pixel, Rgb } from './pixel';
export { castRay, createRayHit } from './raycast';
export type { RayHit } from './raycast';
export { onFloor, SpriteRenderer } from './sprites';
export type { EngineSprite } from './sprites';
export { createDefaultStyle } from './style';
export type { RenderStyle } from './style';
export { TEX_SIZE, createTexture } from './texture';
export type { Texture, TexturePainter } from './texture';
export { WALL_HEIGHT, GridMap } from './world';
export type { Door, DoorAxis, DoorState, EngineWorld } from './world';
export { PlaneRenderer } from './planes';
export { WallRenderer } from './walls';
export { Raycaster } from './raycaster';
export type { RaycasterOptions } from './raycaster';
export { SnapshotWorld } from './snapshot-world';
