/**
 * Рейкастер (ADR-0001): публичная поверхность движка.
 *
 * Движок не знает палитры (ADR-0004): стиль кадра, заглушка-ошибка и атлас
 * шрифта приходят из точки сборки (src/render/canvas-renderer.ts), а не из
 * src/render/palette.ts. Ни один модуль engine его не импортирует.
 *
 * Данные:      EngineWorld / GridMap / Door (world.ts), Texture (texture.ts),
 *              EngineSprite (sprites.ts), SpriteTable (sprite-table.ts; кадры
 *              состояний врага — стадии урона и смерти — в поле frames записи
 *              вида, SUMWOLF-139),
 *              RenderStyle (style.ts), Glyph / GlyphAtlas (text.ts); пары
 *              плоскостей по зонам заражения — ZonePlaneStyle (style.ts) и
 *              индекс пары клетки — EngineWorld.zoneAt (ADR-0004 п. 22).
 *              Высоты (ADR-0008, SUMWOLF-247; контракты Ф0, реализация — Ф1):
 *              EngineWorld.floorAt / ceilAt (Единицы высоты,
 *              HEIGHT_UNITS_PER_CELL), ZonePlaneStyle.riser / soffit (материалы
 *              граней), Camera.z (высота глаз), EngineSprite.z (низ спрайта).
 *              Непрерывная высота пола — вопрос ЗАПИСЬЮ: FloorPoint и
 *              EngineWorld.floorHeightAtPoint (SUMWOLF-383; ADR-0011 §В.2).
 * Геометрия:   Camera (camera.ts), castRay / traceRay (raycast.ts); пошаговый
 *              обход луча RayWalk → RaySegment (raycast.ts, ADR-0008 п. 12).
 * Кадр:        FrameBuffer (frame.ts), Viewport — прямоугольник 3D-вида в кадре
 *              (frame.ts, ADR-0005), Raycaster (raycaster.ts).
 * Эффекты:     Degradation (degradation.ts) — полоса Пелены от краёв кадра по
 *              остатку Таймера необратимости; накладывается после оверлея.
 *              Оружие от первого лица: WeaponViewRenderer (weapon-view.ts) —
 *              ствол в руках оперативника, кадр поверх 3D-вида (правый нижний
 *              угол): отдача, взмах, смена ствола, покачивание; кадры — атлас
 *              src/assets, зону кадра и числа показа даёт сборщик.
 *              Эффекты боя: MuzzleFlash (muzzle-flash.ts) — вспышка выстрела у
 *              дула оружия, DamageFlash (damage-flash.ts) — кайма попадания по
 *              оперативнику от краёв вида: «Урон» либо «Щит Сил принимает
 *              удар» (стиль — по потере HP события, combat-events.ts); их
 *              время — возраст событий боя из окна журнала снапшота
 *              (combat-events.ts). Накладываются до Деградации.
 *              Переход смерти (death-transition.ts, DESIGN.md §5.4; SUMWOLF-105):
 *              падение камеры — горизонт вида поднимается на 24 px за
 *              `--t-drop` от нуля, без Наклона погибшего (§4.9), и только
 *              когда кайма смертельного удара погасла (стадии подряд);
 *              возраст перехода в тиках ведёт точка сборки (с тика исхода sim
 *              заморожен — ADR-0006 п. 6) и подаёт CanvasRenderer.setDeathAge
 *              до draw(). Время ОТКЛИКОВ БОЯ в переходе — виртуальный тик
 *              «тик снапшота + возраст перехода» (scanCombatAges): кайма
 *              смертельного удара (та же кайма «Урона»), вспышка выстрела и
 *              вспышки попаданий гаснут своими тиками, а не стоят в замороженном
 *              снапшоте.
 *              Вспышка попадания по врагу (hit-flash.ts) — не слой поверх
 *              кадра, а способ рисовать спрайт: SpriteRenderer берёт кадры
 *              вспышки вместо текселов; возраст включённой вспышки (предел
 *              2,5 Гц на врага, §2.8) адаптер снапшота читает из окна журнала
 *              (events enemyHit) и выставляет EngineSprite.flashAge. В 3D-виде —
 *              раньше HUD и эффектов кадра.
 *              Силовое поле Инженера (field-flash.ts, SUMWOLF-81): вспышка удара
 *              — подмена токенов спрайта поля (misp2 → g8, misp1 → g6, 1–2 тика)
 *              по возрасту события fieldHit (EngineSprite.fieldFlashAge);
 *              распад — призрак снятого поля, редеющий дизером по возрасту
 *              события fieldDecay (EngineSprite.fieldDecayAge; седьмой аргумент
 *              SnapshotWorld.sprites — FieldEventAges из combat-events.ts).
 *              Живой мир (SUMWOLF-116): NodeDischarge (node-discharge.ts) —
 *              редкие разряды аномальных узлов, событие мира в 3D-виде по
 *              расписанию hash(тик, id узла); WallPulse (wall-pulse.ts) —
 *              пульсация обрастания: кадры стен по клетке и тику, время кадру
 *              задаёт шестой аргумент Raycaster.render. Кадры пульсации —
 *              внутри 3D-вида, в цикле стен; разряд — слой после 3D-вида, до
 *              оружия от первого лица. Хеш событий — hash.ts. Фантом-пугало
 *              (phantom-startle.ts) — короткое появление фантом-тени на
 *              периферии поля зрения: расписание hash(тик, клетка точки),
 *              одна тень в поле зрения; рисуется списком спрайтов через
 *              подмену вида (SpriteOverride, четвёртый аргумент
 *              SnapshotWorld.sprites).
 * Текст:       drawText / drawGlyph / measureText (text.ts).
 * Снапшот:     SnapshotWorld (snapshot-world.ts) — адаптер снапшота sim:
 *              карта, двери, спрайты сущностей и снарядов по SpriteTable; кадр
 *              врага — по состоянию записи снапшота (dead, animPhase, hp/maxHp).
 * Общий экран: SUMWOLF-153, ADR-0007 п. 4. Камера — глаза Ведущего
 *              (Snapshot.players[leadPlayerId]; задаёт сборщик, движок о
 *              Ведущем не знает). Остальные оперативники Отряда — спрайты в том
 *              же списке (SnapshotWorld.sprites, пятый-шестой аргументы) по
 *              OperativeTable (класс → по местам, sprite-table.ts): кадр — по
 *              dead/anim/animPhase, запись несёт место (EngineSprite.seat).
 *              SpriteRenderer считает силуэты видимых текселов (silhouettes:
 *              обрезка о стены — та же, что у спрайта). SeatBadges
 *              (seat-badges.ts) — бейдж места над видимым силуэтом союзника
 *              (DESIGN §2.10): слой HUD, блок для keep-out кайм и Деградации.
 *              События боя (combat-events.ts) фильтруются по месту Ведущего:
 *              оружие, вспышка у дула и каймы — только оперативника кадра.
 */
export { FOV_DEG, CAMERA_PLANE, projectionFocal, Camera } from './camera';
export { VIEW_W, VIEW_H, FrameBuffer } from './frame';
export type { Viewport } from './frame';
export { shadePixel, shadeInt32, darkenRgb, ditherRgb, bayer4, toPixel, pixelToRgb } from './pixel';
export { DistanceShading } from './shading';
export type { DistanceSample } from './shading';
export type { Pixel, Rgb } from './pixel';
export { castRay, createRay, createRayHit, createRayWalk, traceRay } from './raycast';
export type { Ray, RayHit, RaySegment, RayWalk } from './raycast';
export { onFloor, SpriteRenderer, SILHOUETTE_HIDDEN, SILHOUETTE_STRIDE } from './sprites';
export type { EngineSprite } from './sprites';
export { SeatBadges, SEAT_BADGE_HEIGHT, SEAT_BADGE_WIDTH } from './seat-badges';
export type { SeatBadgeOptions, SeatBadgeStyle } from './seat-badges';
export { NEUTRAL_STYLE, sameStyle } from './style';
export type { RenderStyle, ZonePlaneStyle } from './style';
export { TEX_SIZE, createTexture } from './texture';
export type { FullbrightMask, Texture, TexturePainter } from './texture';
export { HEIGHT_UNITS_PER_CELL, PITCH_UNITS_PER_SLOPE, WALL_HEIGHT, GridMap } from './world';
export type { Door, DoorAxis, DoorState, EngineWorld, FloorPoint } from './world';
export {
  HEIGHT_APPROACH_PER_TICK,
  HEIGHT_FALL_APPROACH_PER_TICK,
  HEIGHT_FALL_DROP_CELLS,
  HEIGHT_SETTLE_CELLS,
  HEIGHT_WARP_TICKS,
  approachHeight,
} from './height-curve';
export { PlaneRenderer } from './planes';
export { WallRenderer } from './walls';
export { Raycaster } from './raycaster';
export type { RaycasterOptions } from './raycaster';
export { Degradation } from './degradation';
export type { DegradationOptions, DegradationStage, DegradationStyle } from './degradation';
export { MuzzleFlash } from './muzzle-flash';
export type { MuzzleFlashOptions, MuzzleFlashStyle } from './muzzle-flash';
export { WeaponViewRenderer } from './weapon-view';
export type {
  WeaponViewAtlasSource,
  WeaponViewFrameName,
  WeaponViewFrameSource,
  WeaponViewLayerSource,
  WeaponViewOptions,
  WeaponViewStyle,
  WeaponViewSource,
} from './weapon-view';
export { DamageFlash } from './damage-flash';
export type { DamageFlashOptions, DamageFlashStyle } from './damage-flash';
export { DeathTransition, NO_DEATH_AGE } from './death-transition';
export type { DeathTransitionOptions, DeathTransitionStyle } from './death-transition';
export { NO_EVENT_AGE, NO_FLASH_STYLE, EnemyHitIndex, FieldDecayList, createCombatAges, scanCombatAges } from './combat-events';
export type { CombatAges, EnemyHitAges, FieldDecayGhost, FieldEventAges, HitRimStyles } from './combat-events';
export { bakeHitFlash } from './hit-flash';
export type { HitFlash, HitFlashFrames, HitFlashStyle } from './hit-flash';
export { bakeFieldFlash } from './field-flash';
export type { FieldFlash, FieldFlashStyle } from './field-flash';
export { NodeDischarge } from './node-discharge';
export type { NodeDischargeNode, NodeDischargeOptions, NodeDischargeStyle } from './node-discharge';
export { NO_FRAME_TICK, WallPulse } from './wall-pulse';
export type { WallPulseRule } from './wall-pulse';
export { NO_STARTLE_ENTITY, PhantomStartle } from './phantom-startle';
export type { PhantomStartleStyle } from './phantom-startle';
export { SnapshotWorld } from './snapshot-world';
export type { SpriteOverride } from './snapshot-world';
export type { OperativeAssetSource, OperativeTable, SpriteAsset, SpriteFrameAsset, SpriteFrames, SpriteTable } from './sprite-table';
export { drawGlyph, drawText, measureText } from './text';
export type { DrawTextOptions, Glyph, GlyphAtlas, TextScaleOptions } from './text';
