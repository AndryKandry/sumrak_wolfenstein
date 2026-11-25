/**
 * Камера оперативника: позиция, направление и плоскость камеры (как в
 * классических туториалах по рейкастингу).
 *
 * Система координат — карта sim: x — на восток, y — на юг, угол 0 — вдоль +x,
 * рост угла — по часовой (поворот вправо). Правая рука оперативника — вектор
 * (-sin a, cos a); плоскость камеры направлена именно туда, поэтому то, что
 * справа в мире, оказывается справа на экране (без зеркальности).
 */

/** Горизонтальный угол обзора, градусы. */
export const FOV_DEG = 66;

/**
 * Полудлина плоскости камеры в единицах длины направления: tan(FOV / 2).
 * Луч столбца: dir + plane * cameraX, где cameraX пробегает -1..1.
 */
export const CAMERA_PLANE = Math.tan(((FOV_DEG * Math.PI) / 180) / 2);

export class Camera {
  x = 0;
  y = 0;
  /** Угол взгляда, радианы (тот же, что в PlayerSnapshot). */
  angle = 0;
  /** Направление взгляда (единичный вектор). */
  dirX = 1;
  dirY = 0;
  /** Плоскость камеры: перпендикуляр к взгляду, длиной CAMERA_PLANE. */
  planeX = 0;
  planeY = CAMERA_PLANE;

  set(x: number, y: number, angle: number): void {
    this.x = x;
    this.y = y;
    this.angle = angle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.dirX = cos;
    this.dirY = sin;
    // Правый вектор (−sin, cos) — поворот взгляда на 90° по часовой стрелке.
    this.planeX = -sin * CAMERA_PLANE;
    this.planeY = cos * CAMERA_PLANE;
  }
}
