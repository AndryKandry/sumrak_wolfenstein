/**
 * Ячейки «Патроны» (4) и «Оружие / Схемы» (6) статусбара (SUMWOLF-8,
 * DESIGN v1.5.5 §4.9.1, §4.9.2, §4.9.4, §4.9.5).
 *
 * «Патроны»: глиф боеприпаса в строке подписи слева, резерв «/NN» 1× вправо,
 * число в обойме 2× от x + 3. У клинка обоймы нет — в строке значения тире
 * «—» g5 2× («нет величины», §4.9.2 v1.3), а не пустая ячейка, которую читают
 * как отказ индикатора. Бесконечный запас («Судья», «Персей»:
 * ammoReserve = null) — знак ∞ атласа «М-8» 1× g5 по правому краю того же
 * слота резерва (§4.9.1 v1.5.5): одна клетка 6 px, пустого слота нет — пустой
 * читался как отсутствие данных. У клинка ни глифа, ни ∞. Прибор стабилен:
 * ячейки статусбара не реагируют на выстрел — отдача только у оружия от
 * первого лица (§4.9.5 v1.3).
 *
 * Состояние патронов — ammoState (§4.9.2 v1.5.5, четыре значения в порядке
 * строк таблицы): reloading → empty → attention → norm. Нейтральное
 * `reloading` — это и ход перезарядки (reloadProgress), и ноль обоймы при
 * бесконечном запасе без поля хода: в обоих случаях число g5 статично, ▲ нет,
 * pelena4 и мигания нет; полоса amber — только по reloadProgress, фиктивного
 * трека у бесконечного запаса нет. Тревога `empty` (pelena4, мигание числа и
 * ▲ в одной фазе) принадлежит только честному концу конечного запаса — по
 * инварианту О-19b обойма 0 без reloadProgress у такого ствола и значит
 * «запас исчерпан». `attention` при бесконечном запасе относится к обойме,
 * а не к запасу.
 *
 * Перезарядка (reloadProgress — поле есть только на её время, §4.9.2):
 * трек g3 высотой 2 px под числом, заполнение amber слева направо, без
 * мигания; число на время перезарядки — g5, ▲ не показывается: тревога
 * «пусто» снята самим действием, полоса — единственный знак состояния.
 *
 * Ячейка 6: сетка 2×3 глифов оружия 8×8 с шагом 10 px; у Оператора — 2×2
 * Схем «Персея».
 *
 * Аллокации на кадре (SUMWOLF-84, правило движка — SUMWOLF-28): ствол в руках
 * ищется индексным циклом (замыкание .find — объект на кадр), строки чисел и
 * резерва — кэш по значению, ключи глифов Схем — готовая таблица, опции
 * текста — разделяемые (options.ts), списки — индексные циклы вместо for-of.
 */
import type { FrameBuffer } from '../../render/engine/frame';
import type { Rgb } from '../../render/engine/pixel';
import { P } from '../../render/palette';
import { PERSEUS_SCHEMES, WEAPONS, type SchemeId } from '../../sim/data/stats';
import { leadOf, type Snapshot, type WeaponSnapshot } from '../../sim/types';
import type { FrameText } from '../../render/canvas-renderer';
import { BAR_Y, FACE_TOP, LABEL_ROW, VALUE_ROW, cell, fillRect, type CellIndex } from './geometry';
import { blink, numberText } from './values';
import { hudOpts } from './options';

/** Ячейка «Патроны» (§4.9.1 таблица, №4). */
const AMMO_CELL: CellIndex = 3;
/** Ячейка «Оружие / Схемы» (№6). */
const WEAPON_CELL: CellIndex = 5;

/** Глиф боеприпаса в строке подписи (§4.9.1): цвет g5. */
const AMMO_ICON = 'icon:ammo';

/**
 * Знак бесконечного запаса (§4.9.1, §4.11 v1.5.5): атласный ключ ∞ U+221E,
 * одна клетка «М-8», рисуется drawText — не иконка. Цвет задаёт слот (g5).
 */
const INFINITE_SIGN = '∞';

/** weaponId → глиф слота (глоссарий «Арсенал»: категории — глифы §4.11). */
const WEAPON_ICON: Readonly<Record<string, string>> = {
  knife: 'icon:weapon:knife',
  'phase-sword': 'icon:weapon:knife',
  judge: 'icon:weapon:pistol',
  shkval: 'icon:weapon:smg',
  marseleza: 'icon:weapon:shotgun',
  persival: 'icon:weapon:rifle',
  rukh: 'icon:weapon:rifle',
  suleiman: 'icon:weapon:heavy',
};

/** Порядок Схем — словарь Схем (stats.ts: stream, arc, bolt, ball). */
const SCHEME_ORDER: readonly SchemeId[] = ['stream', 'arc', 'bolt', 'ball'];

/** Схема → ключ глифа (§4.9.4): готовая таблица вместо строки-шаблона на кадре. */
const SCHEME_ICON: Readonly<Record<string, string>> = {
  stream: 'icon:scheme:stream',
  arc: 'icon:scheme:arc',
  bolt: 'icon:scheme:bolt',
  ball: 'icon:scheme:ball',
};

/** Кэш строк чисел: обойма и резерв строятся только при смене значения. */
const ammoStr = numberText();

/** Резерв «/NN» в строке подписи (§4.9.1): строка — кэш по значению (SUMWOLF-84). */
function reserveText(): (reserve: number) => string {
  let value = Number.NaN;
  let text = '';
  return (next) => {
    if (next !== value) {
      value = next;
      text = `/${next}`;
    }
    return text;
  };
}
const reserveStr = reserveText();

/**
 * Ячейка «Патроны». Стабильна: на выстрел не реагирует (§4.9.5 v1.3).
 * tick (SUMWOLF-375) — тик HUD-откликов кадра: мигание «пусто» §4.9.2 стареет
 * по нему (в переходе смерти — виртуальный тик hudTickOf, overlay.ts); не
 * задан — snap.tick (прежний вид вызова).
 */
export function drawAmmoCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot, tick?: number): void {
  const blinkTick = tick ?? snap.tick;
  const c = cell(AMMO_CELL);
  const p = leadOf(snap);
  // Ствол в руках — индексный цикл: замыкание .find аллоцировало бы на кадре.
  const weapons = p.weapons;
  let active: WeaponSnapshot | undefined;
  for (let i = 0; i < weapons.length; i++) {
    const weapon = weapons[i]!;
    if (weapon.weaponId === p.weaponId) {
      active = weapon;
      break;
    }
  }
  const labelY = BAR_Y + LABEL_ROW;
  const valueY = BAR_Y + VALUE_ROW;

  // Ближний бой: у ствола нет ammo (контракт WeaponSnapshot). Обоймы нет —
  // тире «—» g5 2× в строке значения: «нет величины», а не пустая ячейка,
  // которую читают как отказ индикатора (§4.9.2 v1.3). Глифа боеприпаса нет:
  // клинок его не носит. Ни глифа, ни ∞ (§4.9.1 v1.5.5).
  if (active !== undefined && active.ammo === undefined) {
    ft.draw(frame, '—', c.x + 3, valueY, hudOpts(P.G5, 2));
    return;
  }

  // Подпись: глиф боеприпаса слева, резерв вправо (1×, g5) по правому краю
  // слота: «/NN» при конечном запасе, знак ∞ при бесконечном (ammoReserve =
  // null) — одна клетка 6 px, той же правой гранью, что «/150» (§4.9.1 v1.5.5).
  const icon = ft.icons.get(AMMO_ICON);
  if (icon !== undefined) ft.drawGlyph(frame, icon, c.x + 4, labelY, hudOpts(P.G5));
  const infinite = p.ammoReserve === null;
  const reserve = infinite ? INFINITE_SIGN : reserveStr(p.ammoReserve);
  ft.draw(frame, reserve, c.faceR - 2 - ft.measure(reserve), labelY, hudOpts(P.G5));

  // Обойма: доля от объёма ствола; «Персей» — обойма активной Схемы.
  const magazine = magazineOf(p.weaponId, p.schemeId);
  const reloading = p.reloadProgress !== undefined;
  const state = ammoState(p.ammo, magazine, infinite, reloading);
  // Число: reloading — g5 статично; норма/внимание — цвет состояния; «пусто»
  // мигает фазой blink() — чётная фаза, значение видно, как у Таймера и
  // Здоровья.
  const color = ammoColor(state);
  if (state !== 'empty' || blink(blinkTick)) {
    ft.draw(frame, ammoStr(p.ammo), c.x + 3, valueY, hudOpts(color, 2));
  }

  // ▲ (строка значения — глиф и резерв занимают подпись, §4.9.1): мало
  // (≤ 25 % обоймы) — amber постоянный; пусто — pelena4, мигает в той же фазе,
  // что число. reloading и норма — без ▲ (§4.9.2 v1.5.5).
  if (state === 'attention') {
    drawWarnMark(frame, ft, warnSlotX(c.faceR), valueY, P.AMBER);
  } else if (state === 'empty' && blink(blinkTick)) {
    drawWarnMark(frame, ft, warnSlotX(c.faceR), valueY, P.PELENA4);
  }

  // Перезарядка (§4.9.2): трек + заполнение под числом — только при наличии
  // reloadProgress; у нуля бесконечного запаса без поля хода трека нет.
  if (reloading) {
    const trackL = c.faceL + 2;
    const trackR = c.faceR - 2;
    const trackW = trackR - trackL + 1;
    fillRect(frame, P.G3, trackL, BAR_Y + 33, trackW, 2);
    const fill = Math.min(trackW, Math.round((p.reloadProgress ?? 0) * trackW));
    if (fill > 0) fillRect(frame, P.AMBER, trackL, BAR_Y + 33, fill, 2);
  }
}

/** Состояния патронов (§4.9.2 v1.5.5): четыре, в порядке строк таблицы. */
export type AmmoState = 'reloading' | 'empty' | 'attention' | 'norm';

/**
 * Состояние патронов — ОТДЕЛЬНАЯ шкала (§4.9.2, ревью SUMWOLF-8): у патронов
 * нет «критично»-фазы общей шкалы. Порядок — строки таблицы:
 *  - `reloading` — есть reloadProgress; либо бесконечный запас и обойма 0:
 *    ноль без поля хода у такого ствола не означает конец боеприпасов;
 *  - `empty` — обойма 0 при конечном запасе без reloadProgress: по инварианту
 *    О-19b это и есть исчерпанный запас — честная тревога;
 *  - `attention` — обойма > 0 и ≤ 25 % объёма (при бесконечном запасе — к
 *    обойме, не к запасу);
 *  - `norm` — остальные случаи. Неизвестный объём (0) — норма.
 */
export function ammoState(ammo: number, magazine: number, infinite: boolean, reloading: boolean): AmmoState {
  if (reloading) return 'reloading';
  if (ammo <= 0) return infinite ? 'reloading' : 'empty';
  if (magazine > 0 && ammo / magazine <= 0.25) return 'attention';
  return 'norm';
}

/** Цвет числа обоймы по состоянию (§4.9.2 v1.5.5): reloading g5, пусто pelena4. */
function ammoColor(state: AmmoState): Rgb {
  switch (state) {
    case 'norm':
      return P.G8;
    case 'attention':
      return P.AMBER;
    case 'empty':
      return P.PELENA4;
    case 'reloading':
      return P.G5;
  }
}

/** Объём обоймы активного ствола: словарь Арсенала либо Схема «Персея». */
function magazineOf(weaponId: string, schemeId: string | undefined): number {
  if (weaponId === 'perseus') {
    return schemeId !== undefined && schemeId in PERSEUS_SCHEMES
      ? PERSEUS_SCHEMES[schemeId as SchemeId].magazine
      : 0;
  }
  return weaponId in WEAPONS ? (WEAPONS[weaponId as keyof typeof WEAPONS].magazine ?? 0) : 0;
}

/** Ячейка «Оружие / Схемы»: у Оператора — 2×2 Схем, иначе 2×3 глифов оружия. */
export function drawWeaponCell(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const p = leadOf(snap);
  if (p.classId === 'operator' && p.schemeId !== undefined) {
    drawSchemes(frame, ft, p.schemeId, p.schemeProgress);
  } else {
    drawWeaponsGrid(frame, ft, snap);
  }
}

/** Сетка 2×2 Схем «Персея» (§4.9.4): активная plasma2 на plasma1 с рамкой g8. */
function drawSchemes(
  frame: FrameBuffer,
  ft: FrameText,
  schemeId: string,
  schemeProgress: number | undefined,
): void {
  const c = cell(WEAPON_CELL);
  const origin = gridOrigin(c.faceL, c.faceR, 2);
  for (let i = 0; i < SCHEME_ORDER.length; i++) {
    const id = SCHEME_ORDER[i]!;
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = origin.x + col * 10;
    const y = origin.y + row * 10;
    const active = id === schemeId;
    // Глиф Схемы — из готовой таблицы; незнакомая Схема рисует плитку без
    // глифа (drawIcon молча пропускает незнакомый ключ), как прежде.
    const icon = SCHEME_ICON[id] ?? '';
    if (!active) {
      fillRect(frame, P.G2, x, y, 8, 8); // неактивная: плитка g2
      drawIcon(frame, ft, icon, x, y, P.G4);
      continue;
    }
    // Активная: рамка 1 px g8 вокруг плитки, плитка plasma1, глиф plasma2.
    fillRect(frame, P.G8, x - 1, y - 1, 10, 10);
    fillRect(frame, P.PLASMA1, x, y, 8, 8);
    // Пересборка: плитка цели заполняется plasma2 слева направо четырьмя
    // ступенями — ЗАЛИВКА ПОД глифом, иначе она его закрашивает (ревью).
    if (schemeProgress !== undefined) {
      const steps = Math.max(0, Math.min(4, Math.ceil(schemeProgress * 4)));
      if (steps > 0) fillRect(frame, P.PLASMA2, x, y, steps * 2, 8);
    }
    drawIcon(frame, ft, icon, x, y, P.PLASMA2);
  }
}

/** Сетка 2×3 глифов оружия по слотам Арсенала (§4.9.5). */
function drawWeaponsGrid(frame: FrameBuffer, ft: FrameText, snap: Snapshot): void {
  const c = cell(WEAPON_CELL);
  const origin = gridOrigin(c.faceL, c.faceR, 3);
  const p = leadOf(snap);
  const weapons = p.weapons;
  const activeId = p.weaponId;
  for (let i = 0; i < weapons.length; i++) {
    const weapon = weapons[i]!;
    const key = WEAPON_ICON[weapon.weaponId];
    if (key === undefined) continue; // незнакомый ствол — глифа в наборе нет
    const col = (weapon.slot - 1) % 2;
    const row = Math.floor((weapon.slot - 1) / 2);
    const x = origin.x + col * 10;
    const y = origin.y + row * 10;
    if (weapon.weaponId === activeId) {
      // Активный: глиф g8 на плитке g1, рамка 1 px amber.
      fillRect(frame, P.AMBER, x - 1, y - 1, 10, 10);
      fillRect(frame, P.G1, x, y, 8, 8);
      drawIcon(frame, ft, key, x, y, P.G8);
    } else {
      drawIcon(frame, ft, key, x, y, P.G5); // доступный
    }
  } // пустой слот — плитки нет (§4.9.5)
}

/** Начало сетки глифов 8×8 с шагом 10: по центру лица, сверху лица + 2. */
function gridOrigin(faceL: number, faceR: number, rows: number): { x: number; y: number } {
  const width = 2 * 10 - 2; // два столбца с шагом 10
  const height = rows * 10 - 2;
  return { x: faceL + Math.floor((faceR - faceL + 1 - width) / 2), y: BAR_Y + FACE_TOP + Math.floor((32 - height) / 2) };
}

/** Иконка 8×8 из атласа HUD; незнакомый ключ молча пропускается (заглушек нет). */
function drawIcon(
  frame: FrameBuffer,
  ft: FrameText,
  key: string,
  x: number,
  y: number,
  color: Rgb,
): void {
  const glyph = ft.icons.get(key);
  if (glyph !== undefined) ft.drawGlyph(frame, glyph, x, y, hudOpts(color));
}

/**
 * Знак ▲ атласа «М-8» в слоте 8×8 (§4.9.1, §4.11): слот у правого края лица
 * с отступом 2 px, знак в слоте сдвинут на +1 по x — глиф в 6-px клетке.
 */
export function warnSlotX(faceR: number): number {
  return faceR - 10; // слот faceR-9..faceR-2, глиф со сдвигом +1
}

export function drawWarnMark(
  frame: FrameBuffer,
  ft: FrameText,
  slotX: number,
  y: number,
  color: Rgb,
): void {
  const glyph = ft.atlas.glyphs.get('▲');
  if (glyph !== undefined) ft.drawGlyph(frame, glyph, slotX + 1, y, hudOpts(color));
}
