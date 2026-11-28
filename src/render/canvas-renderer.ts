/**
 * Рендер игры на Canvas 2D (ADR-0001): рейкастер из render/engine рисует
 * внутренний кадр 320×200 в ImageData, апскейл до экрана — nearest-neighbor
 * средствами CSS (image-rendering: pixelated в index.html).
 *
 * Контракт sim↔render (SPEC.md): draw(snap) — чистая функция от снапшота.
 * Камера — позиция и угол оперативника, мир — карта, двери, сущности и снаряды
 * из снапшота. Никакого доступа к состоянию sim и ничего создающегося в кадре:
 * горячий цикл движка не аллоцирует ни в каком тире V8 (SUMWOLF-28).
 *
 * Порядок кадра (ADR-0001; DESIGN.md §2.8 «Слои в 3D-виде»): 3D-вид →
 * оружие от первого лица → оверлей (Renderer.setOverlay — HUD и прочее поверх
 * вида) → эффекты кадра → putImageData. Это слои 3D-вида снизу вверх: эффекты
 * идут после оверлея и действуют на кадр поверх HUD. Оружие от первого лица
 * (SUMWOLF-66) — сразу за 3D-видом, до оверлея: оно не блок HUD, каймы
 * попадания и Деградация ложатся и на него («как Деградация», §2.8), а HUD —
 * прицел, подсказка над баром — читается поверх него. Вспышка попадания по
 * врагу (SUMWOLF-100) — в самом 3D-виде, вместе со спрайтом: она раньше и
 * оружия, и HUD, и кайм попадания по оперативнику, и Деградации, как любой враг.
 * ЖИВОЙ МИР (SUMWOLF-116; ревью 111 §6.2, §6.4) — события самого 3D-вида, не
 * слои поверх кадра; их время — тик снапшота, под паузой они замирают:
 *  - пульсация обрастания стен со следом разряда: кадр материала (покой, рост,
 *    спад) выбирается по клетке и тику — тик уходит шестым аргументом
 *    Raycaster.render, раньше каждого слоя;
 *  - разряды аномальных узлов: редкая молния из ядра узла — после стен и
 *    спрайтов (z-буфер готов), до оружия от первого лица;
 *  - фантом-пугало (остаток §6.3): фантом-тени в Рейде — не декорация, а точки
 *    появления: декор скрыт, на его месте редко и ненадолго проявляется тень —
 *    на периферии поля зрения. Рисуется списком спрайтов (подмена вида,
 *    SnapshotWorld.sprites), поэтому это часть самого 3D-вида.
 * Этапы эффекта:
 *  1. кайма попадания по оперативнику (SUMWOLF-79/87, playerHit) — какая,
 *     решает потеря HP удара (hpLost): «Урон» (здоровье пострадало) или
 *     «Щит Сил принимает удар» (удар целиком принял Щит Сил, потери нет).
 *     Обе — поверх оверлея, но не поверх блоков HUD, нарисованных в этом
 *     кадре (SUMWOLF-85; §2.8): «Цель», подпись «Кукловод» с полосой, плашки
 *     сообщений. С темпом вражеской очереди кайма затирала бы первые буквы
 *     плашек и подпись — HUD-текст мигал бы чаще 2,5 Гц (§6). Как оверлей
 *     отчитывается о блоках — контракт HudBlocksSource ниже;
 *  2. вспышка выстрела (playerShot) — у дула оружия от первого лица (точку
 *     называет показанный кадр оружия), поверх каймы, HUD и оружия: у дула она
 *     важнее отклика попадания (§2.8, §4.9.5). Оружия в кадре нет или кадр без
 *     дула — низ по центру вида (§4.9.5: запасная точка, размеры и токены те же);
 *  3. Деградация (полоса Пелены по остатку Таймера необратимости) — последней:
 *     Пелена ложится и на отклик боя, как на весь HUD (§5.3).
 * Эффекты боя — по событиям из окна журнала снапшота; их время — возраст
 * события в тиках, поэтому кадр остаётся чистой функцией снапшота: курсора seq
 * у рендера нет (engine/combat-events.ts). Действуют и на кадре исхода, но
 * игрок его не видит: main.ts в том же кадре накрывает его экраном исхода
 * (ADR-0006 п. 6); показ гибели (§4.10, §5.4) — отдельная задача (SUMWOLF-105).
 * Reduced motion (DESIGN.md §5.5) — один запрос на всё, что движется в кадре:
 * у Деградации полоса статична; вспышки боя (выстрела, попадания, обе каймы
 * попадания) не остывают — возраст зафиксирован на 1, без ядра. Оружию от
 * первого лица (weapon-view.ts) та же настройка: взмах одним кадром весь срок,
 * окно катушки «Персея» без ядра выстрела. Живому миру — тоже: стены показывают
 * кадр покоя, разрядов узлов нет (неподвижное ядро, ревью 111 §6.2), фантом-
 * пугало не появляется (ревью 111 §6.3).
 * Деградация:
 *  - считается от краёв всего кадра и ложится поверх HUD внутри 3D-вида;
 *  - не пишет вне вьюпорта (статусбар — владение оверлея, ADR-0005) и внутри
 *    неприкосновенного прямоугольника §5.3 — центр вида с прицелом; тот же
 *    прямоугольник неприкосновенен и для кайм попадания по оперативнику;
 *  - включается и выключается здесь, в draw(): только пока Рейд идёт — с
 *    исходом (snap.outcome) игра уходит на экран вне Рейда, где Деградации
 *    нет (§5.3 «Выключено»). Отдельного слота в Renderer эффектам не нужно:
 *    от снапшота зависит всё, что им надо.
 *
 * Геометрия кадра (DESIGN.md §4.1, ADR-0005): 3D-вид занимает в кадре
 * прямоугольник VIEW_3D — здесь он единственный раз уходит движку (опция
 * viewport); нижняя полоса кадра — статусбар, её заливает оверлей. Движок
 * проекцию ведёт от ширины кадра — один фокус на обеих осях (DESIGN.md §11.5),
 * вид для него — окно: горизонт — середина вида.
 *
 * Точка сборки движка (ADR-0004): движок не знает палитры, текстур и шрифта —
 * всё это собирается здесь, в единственном модуле, что соединяет движок с
 * src/assets и src/render/palette.ts (а пороги Деградации — справочные [К]
 * из src/sim/data/stats.ts: читать их сборщику разрешено, ADR-0004 п. 13):
 *  - стиль кадра — из токенов «П-32» (DESIGN.md §2.5, §2.7): базовая пара
 *    «вне зон» и таблица пар по зонам заражения A/B/C (ZONE_PLANE_STYLES,
 *    SUMWOLF-116) — исчерпывающая по ZoneId, из токенов §2.5;
 *  - заглушка-ошибка — для ячеек и спрайтов с незаданным id текстуры;
 *  - текстуры стен и дверей, текстуры и таблица спрайтов — генераторы src/assets
 *    (кадры состояний врагов — стадии урона и смерти, SUMWOLF-139 — в записи
 *    вида той же таблицы: кадр по снапшоту выбирает адаптер, сборщик ничего
 *    про состояния не знает);
 *  - шрифт «М-8» и иконки HUD — генератор src/assets/font.ts;
 *  - стиль Деградации — токены материала и канонические числа §5.3; пороги
 *    стадий — [К] из данных баланса (TIMER, src/sim/data/stats.ts);
 *  - стили эффектов боя — токены §2.8 (вспышка выстрела, каймы попадания по
 *    оперативнику: «Урон» и «Щит Сил принимает удар») и числа среза; вспышка
 *    по семейству стволов выбирается по данным Арсенала (WEAPONS.fireMode:
 *    ближнему бою вспышки нет), кайма попадания — по потере HP события
 *    (playerHit.hpLost: 0 — «Щит Сил принимает удар»);
 *  - стиль вспышки попадания — токены §2.8 (строка «Попадание по врагу»),
 *    жизнь в тиках и предел включения 2,5 Гц на врага;
 *  - оружие от первого лица (SUMWOLF-66) — атлас view-моделей src/assets
 *    (weapon-view.ts: createWeaponViews, кадры по PlayerSnapshot.weaponId) и
 *    числа показа из его контракта: отдача и взмах (RECOIL_*, MELEE_TIMING),
 *    покачивание и вентиляция тепла «Персея» (§4.9.5, §4.9.4);
 *  - пульсация обрастания (SUMWOLF-116) — правило из токенов §2.5 (пара
 *    pelena1 / pelena2 и ядро pelena3) и шаг цикла ревью 111 §6.4; кадры
 *    движок собирает из таблицы стен по id материалов (texture-ids.ts);
 *  - разряды узлов (SUMWOLF-116) — вид узла из словаря спрайтов (ключ
 *    item:anomaly-node, размер, ядро по маске светящихся текселов), токены
 *    ступеней и числа ревью 111 §6.2 (пауза 3–7 с, три ступени, один разряд
 *    в поле зрения); кроют разряд ближние спрайты — своими непрозрачными
 *    текселами из таблицы текстур спрайтов;
 *  - фантом-пугало (SUMWOLF-116, остаток) — вид фантом-тени из словаря
 *    спрайтов (ключ item:phantom-shadow: он же называет точки появления в
 *    сущностях снапшота), числа события — пауза, жизнь 6–12 тиков и периферия
 *    поля зрения по ревью 111 §6.3; кадры растворения движок собирает из
 *    текстуры фантом-тени и дописывает в таблицу текстур спрайтов;
 *  - блоки HUD для keep-out каймы — не здесь: их знает оверлей и отдаёт сам
 *    (HudBlocksSource).
 */
import { VIEW_3D, type FrameOverlay, type Renderer } from './renderer';
import {
  Camera,
  DamageFlash,
  Degradation,
  FrameBuffer,
  MuzzleFlash,
  NodeDischarge,
  PhantomStartle,
  Raycaster,
  SnapshotWorld,
  TEX_SIZE,
  VIEW_H,
  VIEW_W,
  NO_EVENT_AGE,
  NO_FLASH_STYLE,
  WallPulse,
  WeaponViewRenderer,
  createCombatAges,
  createTexture,
  drawGlyph,
  drawText,
  measureText,
  scanCombatAges,
  type CombatAges,
  type DamageFlashStyle,
  type DegradationStyle,
  type NodeDischargeNode,
  type NodeDischargeStyle,
  type DrawTextOptions,
  type Glyph,
  type GlyphAtlas,
  type HitFlashStyle,
  type HitRimStyles,
  type MuzzleFlashStyle,
  type PhantomStartleStyle,
  type RenderStyle,
  type Rgb,
  type SpriteTable,
  type TextScaleOptions,
  type Texture,
  type Viewport,
  type WallPulseRule,
  type WeaponViewStyle,
  type ZonePlaneStyle,
} from './engine';
import { createSpriteTextures, createWallTextures } from '../assets/textures';
import { WALL_PELENA_SPARK, WALL_PELENA_SPARK2 } from '../assets/texture-ids';
import { createSpriteTable } from '../assets/sprites';
import { createFontM8, createHudIcons } from '../assets/font';
import { MELEE_TIMING, RECOIL_STEP, RECOIL_TICKS, createWeaponViews } from '../assets/weapon-view';
import { P } from './palette';
import { TICKS_PER_SEC, TIMER, WEAPONS, type WeaponId } from '../sim/data/stats';
import type { Snapshot, ZoneId } from '../sim/types';

/**
 * Базовый стиль кадра (DESIGN.md §2.5, §2.7) — как у зоны A «Рубеж»: пол `g2`,
 * потолок `g1`; dark-near 1.0 клетки, dark-far 18, dark-levels 16,
 * side-shade 0.72.
 *
 * БАЗОВАЯ ПАРА — клетки ВНЕ ЗОН (ADR-0004 п. 22): которым зону не назначили
 * (на карте среза — четыре стыковые двери). Это не ошибка, и рисуются они
 * той же парой, что зона A. Зоны A/B/C меняют только пару «пол / потолок» —
 * таблица ZONE_PLANE_STYLES ниже; затемнение (dark-near, dark-far, dark-levels,
 * side-shade) у всех зон одно — из этого стиля.
 *
 * Объект стабильный и замороженный: движок сравнивает стиль с прошлым кадром
 * по значениям и пересчитывает производные только при реальном изменении, а
 * сборщик не аллоцирует на кадр (ADR-0004). Класс оперативника (Разведчик —
 * dark-far 24) — ещё один такой же объект, передаваемый пятым аргументом
 * Raycaster.render(); в v1 стиль один на Рейд.
 */
const ZONE_RUBEZH_STYLE: RenderStyle = Object.freeze({
  floor: P.G2,
  ceiling: P.G1,
  darkNear: 1,
  darkFar: 18,
  darkLevels: 16,
  darkSideFactor: 0.72,
});

/**
 * Пары «пол / потолок» по зонам заражения (DESIGN.md §2.5; ADR-0004 п. 22) —
 * канонические токены таблицы §2.5: A «Рубеж» — порядок МИСП (`g2` / `g1`),
 * B «Рейдеры» — казармы и склад (`earth1` / `g1`), C «Логово» — Кукловод
 * (`pelena1` / `g0`). Запись — Record по ZoneId: стиль без зоны не
 * компилируется (то же правило, что у реестра видов событий); четвёртая зона —
 * ревизия дизайн-системы.
 *
 * Движок зон не знает: он получает таблицу записей (порядок — как в Record) и
 * индекс пары клетки от мира (SnapshotWorld.zoneAt; буква зоны карты — ключ
 * записи). Таблица уходит и рейкастеру, и адаптеру — одна и та же, заморожена.
 */
const ZONE_FLOOR: Readonly<Record<ZoneId, Readonly<{ floor: Rgb; ceiling: Rgb }>>> = Object.freeze({
  A: Object.freeze({ floor: P.G2, ceiling: P.G1 }),
  B: Object.freeze({ floor: P.EARTH1, ceiling: P.G1 }),
  C: Object.freeze({ floor: P.PELENA1, ceiling: P.G0 }),
});

const ZONE_PLANE_STYLES: readonly ZonePlaneStyle[] = Object.freeze(
  (Object.keys(ZONE_FLOOR) as ZoneId[]).map((zone) => {
    const pair = ZONE_FLOOR[zone];
    return Object.freeze({ zone, floor: pair.floor, ceiling: pair.ceiling });
  }),
);

/**
 * Заглушка-ошибка (DESIGN.md §2.8, ADR-0004 п. 11): шахматка `pelena4` / `g8`,
 * клетка 16×16 текселов, — для стен, дверей и спрайтов с незаданным id.
 *
 * Незаданный id обязан быть виден сразу и не имеет права замаскироваться под
 * игру. Шахматка, а не сплошная заливка: узор — признак кроме цвета, и он
 * переживает колормапы кадра. Пара токенов — та, которой нет на стенах ни в
 * одной зоне: `pelena4` на стене — исключение именно для заглушки (§2.5).
 * Сплошной `pelena3` не годится: в зоне C «Логово» это легальная стена, и
 * ошибка растворится в логове, а в зонах A и B сымитирует «игрок глубоко».
 *
 * Для движка это обычная текстура без маски: она затемняется по дистанции
 * вместе со всем кадром (ADR-0004 п. 11).
 */
function createMissingTexture(): Texture {
  return createTexture(TEX_SIZE, TEX_SIZE, (x, y) => (((x >> 4) + (y >> 4)) & 1) === 0 ? P.PELENA4 : P.G8);
}

/** Шаг шума Деградации, мс: --noise-tick (DESIGN.md §5.1). */
const NOISE_TICK_MS = 100;

/** Миллисекунды канона — в тики симуляции (60 за секунду, DESIGN.md §5.1): тот же пересчёт, что у шума Деградации. */
function msToTicks(ms: number): number {
  return Math.round((ms * TICKS_PER_SEC) / 1000);
}

/** Запрос reduced motion (DESIGN.md §5.5): один на все эффекты — Деградация статична, вспышки боя не остывают. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Эффект, который слушает reduced motion (DESIGN.md §5.5): одна настройка на все. */
interface ReducedMotionAware {
  setReducedMotion(reduced: boolean): void;
}

/**
 * Неприкосновенный прямоугольник §5.3 — центр вида с прицелом: x 48–271,
 * y 24–127 (224×104 px). Общий для эффектов кадра: его не пишут ни Деградация,
 * ни каймы попадания по оперативнику. Статусбар неприкосновенен отдельно:
 * эффекты пишут только внутри 3D-вида (VIEW_3D). Блоки HUD сюда не входят —
 * они меняются от кадра
 * к кадру, см. HudBlocksSource.
 */
const KEEP_OUT_CENTER: Readonly<Viewport> = Object.freeze({ x: 48, y: 24, width: 224, height: 104 });

/**
 * Стиль Деградации (DESIGN.md §5.3) — канонические числа и токены, которые
 * движок сам не знает (ADR-0004). Заморожен: сборщик не аллоцирует на кадр.
 *
 * Шкала — четыре точки таблицы стадий §5.3; остаток — доля Таймера:
 *  - «Шёпот», остаток < 25 % → 15 %: полоса 8 → 16 px, плотность 0 → 30 %.
 *    На пороге плотность нуль: видимой полосы ещё нет, она нарастает;
 *  - «Давление», 15 % → 7 %: полоса 16 → 28 px, плотность 30 → 60 %;
 *  - «Необратимость», 7 % → 0: полоса 28 → 44 px, плотность 60 → 85 %.
 * Пороги стадий — [К] Т-4 (TIMER): те же числа, что включает «Критично» в
 * ячейке Таймера HUD, — сборщик читает их из данных баланса и сам не
 * придумывает (ADR-0004 п. 13).
 *
 * Материал — только `g0`, `pelena1`, `pelena2`, доля точек 55 / 33 / 12 %;
 * `pelena3` и `pelena4` в Деградации запрещены (§5.3). «Языки» — до +8 px.
 * Неприкосновенный прямоугольник — KEEP_OUT_CENTER (§5.3).
 *
 * Сдвиг строки и сбой подписей стадий «Давление» и «Необратимость» в §5.3
 * отмечены «после среза» — здесь их нет.
 */
const DEGRADATION_STYLE: DegradationStyle = Object.freeze({
  material: Object.freeze([P.G0, P.PELENA1, P.PELENA2]),
  materialShare: Object.freeze([0.55, 0.33, 0.12]),
  stages: Object.freeze([
    Object.freeze({ remain: TIMER.degradeStartPct / 100, bandPx: 8, density: 0 }),
    Object.freeze({ remain: TIMER.degradePressurePct / 100, bandPx: 16, density: 0.3 }),
    Object.freeze({ remain: TIMER.degradeIrreversiblePct / 100, bandPx: 28, density: 0.6 }),
    Object.freeze({ remain: 0, bandPx: 44, density: 0.85 }),
  ]),
  tonguePx: 8,
  keepOut: Object.freeze([KEEP_OUT_CENTER]),
  noiseTick: Math.round((NOISE_TICK_MS * TICKS_PER_SEC) / 1000),
});

/** «Персей» в руках — то же значение weaponId, что в контракте снапшота (ADR-0004 п. 17). */
const PERSEUS_WEAPON_ID = 'perseus';

/**
 * Ключ аномального узла — canonical-ключ словаря спрайтов (объявляет
 * src/assets/sprites.ts): им запись узла стоит в данных карты, им же рендер
 * узнаёт узел в списке сущностей снапшота (NodeDischarge). Не предмет и не
 * враг: лор-декор Пелены на полу.
 */
const ANOMALY_NODE_KEY = 'item:anomaly-node';

/**
 * Разряды аномальных узлов (SUMWOLF-116; ревью 111 §6.2) — токены и числа
 * канона ревью. Заморожен: сборщик не аллоцирует на кадр.
 *
 * Расписание — событие раз в 3–7 с на узел, свой сдвиг у каждого: в кадре
 * одновременно виден один разряд (бюджет поля зрения). Три жёсткие ступени по
 * 3 тика: молния выходит целиком и умирает от кончиков к ядру; токены канала —
 * `pelena3` → `pelena3` → `pelena2`, ветви и второй пиксель ствола — `pelena2`.
 * На стенах и вокруг узла — только `pelena1`–`pelena3` (§2.5): `pelena4`
 * остаётся у живого ядра узла, разряд его не перекрашывает и не светится сам
 * (§2.7) — затемняется по дистанции со всем кадром.
 *
 * Дальность — 1,6 высоты узла на экране, в пределах 6–60 px: вблизи разряд не
 * заливает вид, вдали линии не рвутся.
 */
const NODE_DISCHARGE_STYLE: NodeDischargeStyle = Object.freeze({
  steps: Object.freeze([P.PELENA3, P.PELENA3, P.PELENA2]),
  branch: P.PELENA2,
  stepTicks: 3,
  gapTicks: Object.freeze([msToTicks(3000), msToTicks(7000)] as const),
  reach: 1.6,
  reachPx: Object.freeze([6, 60] as const),
});

/**
 * Пульсация обрастания стен со следом разряда (SUMWOLF-116; ревью 111 §6.4) —
 * правило из токенов §2.5. Заморожено: сборщик не аллоцирует на кадр.
 *
 * Меняется только распределение пары обрастания: в кадре «рост» 45 % тёмных
 * текселей (`pelena1`) становятся светлыми (`pelena2`), в кадре «спад» 70 %
 * светлых — тёмными. Ядро застывшего разряда (`pelena3`) — редко и локально:
 * в кадре «рост» десятая часть светлых текселей ВПЛОТНУЮ к ядру становится
 * ядром — один-два участка края канала, не весь; в кадре «спад» ядро не
 * трогается. `pelena4` в правиле нет — на стенах его не бывает (§2.5, §6).
 * Цикл — четыре шага туда-обратно по 750 мс (3 с; канон ревью 2–4 с), фаза у
 * каждой клетки своя.
 */
const WALL_PULSE_RULE: WallPulseRule = Object.freeze({
  dark: P.PELENA1,
  light: P.PELENA2,
  core: P.PELENA3,
  riseShare: 0.45,
  ebbShare: 0.7,
  coreShare: 0.1,
  stepTicks: msToTicks(750),
});

/**
 * Материалы с пульсацией — стены со следом разряда Пелены, зона C «Логово»:
 * id из словаря src/assets (texture-ids.ts), кадры собираются из таблицы стен.
 */
const WALL_PULSE_TEXTURES: readonly number[] = Object.freeze([WALL_PELENA_SPARK, WALL_PELENA_SPARK2]);

/**
 * Ключ фантом-тени — canonical-ключ словаря спрайтов (объявляет
 * src/assets/sprites.ts): им запись декора стоит в данных карты (content) и им
 * же рендер узнаёт ТОЧКИ ПОЯВЛЕНИЯ фантома-пугала в сущностях снапшота
 * (PhantomStartle). Ключа нет в словаре — эффекта нет, записи рисуются как
 * прежде (заглушкой-ошибкой).
 */
const PHANTOM_SHADOW_KEY = 'item:phantom-shadow';

/**
 * Фантом-пугало (SUMWOLF-116, остаток; ревью 111 §6.3) — числа события.
 * Заморожен: сборщик не аллоцирует на кадр.
 *
 *  - ЖИЗНЬ 6–12 тиков (100–200 мс) — канон ревью («6–12 тиков видимости»),
 *    своя у каждого появления: проявление двумя ступенями, стойка целым
 *    силуэтом (1–7 тиков), растворение тремя — «исчезновение тексельным
 *    дизером». Доли — пороги Байера 1/4 и 1/2 (проявление), 1/2, 1/4 и 1/16
 *    (растворение): в кадре это около 36 и 73 % пикселей тени, затем 73,
 *    36 и 9 %. Не трети: вуаль фантом-тени занимает нижние восемь уровней той
 *    же решётки (§2.4 п. 5), и порог 5/16 держал бы 45 % текселей, а 11/16 —
 *    85 % (замер: tmp/engine-116-tail/dissolve-curve.mjs). Порядок тот, каким
 *    тает тень: рвётся чёрный контур, остаётся багровая вуаль, редкая решётка;
 *  - ПАУЗА 12–22 с на точку появления, свои у каждой: событие редкое, с
 *    долгой тишиной — постоянный фантом не пугает (ревью §6.3);
 *  - ПЕРИФЕРИЯ — от 15° до края обзора 33°: тень видна краем глаза, в центре
 *    взгляда не появляется; ближе 2 клеток — тоже (вплотную это не периферия).
 * Числа, кроме жизни, — решение среза на приёмку арт-директору: канон §2.9
 * задаёт событие («хеш от тика, бюджет поля зрения, reduced-motion»), но не
 * его числа.
 */
const PHANTOM_STARTLE_STYLE: PhantomStartleStyle = Object.freeze({
  appear: Object.freeze([4 / 16, 8 / 16]),
  dissolve: Object.freeze([8 / 16, 4 / 16, 1 / 16]),
  gapTicks: Object.freeze([msToTicks(12000), msToTicks(22000)] as const),
  lifeTicks: Object.freeze([6, 12] as const),
  peripheryDeg: 15,
  minDist: 2,
});

/** Покачивание оружия при ходьбе — предел сдвига по горизонтали, px (DESIGN.md §4.9.5). */
const WEAPON_BOB_MAX_X = 2;
/** Покачивание оружия при ходьбе — предел сдвига по вертикали, px (DESIGN.md §4.9.5). */
const WEAPON_BOB_MAX_Y = 3;
/** Вентиляция тепла «Персея»: решётка греется (amber) от этой доли Перегрева (DESIGN.md §4.9.4). */
const PERSEUS_VENT_WARM = 0.5;
/** Вентиляция тепла «Персея»: решётка показывает риск Отказа (pelena3) от этой доли Перегрева (DESIGN.md §4.9.4). */
const PERSEUS_VENT_HOT = 0.8;

/**
 * Числа показа оружия от первого лица (SUMWOLF-66) — движок их не придумывает
 * (ADR-0004 п. 1). Заморожены: сборщик не аллоцирует на кадр.
 *
 * Отдача и взмах — из контракта src/assets/weapon-view.ts: 80 мс двумя
 * ступенями (RECOIL_TICKS, RECOIL_STEP), удар и возврат клинка по возрасту
 * playerShot (MELEE_TIMING). Покачивание — пределы §4.9.5 (≤ 3 px по вертикали,
 * ≤ 2 px по горизонтали). Вентиляция тепла — пороги Перегрева §4.9.4 (< 50 %,
 * 50–80 %, ≥ 80 %): Перегрев Оператора — ресурс класса (resource / resourceMax).
 */
const WEAPON_VIEW_STYLE: WeaponViewStyle = Object.freeze({
  recoilTicks: RECOIL_TICKS,
  recoilStep: RECOIL_STEP,
  swing: MELEE_TIMING,
  bobMaxX: WEAPON_BOB_MAX_X,
  bobMaxY: WEAPON_BOB_MAX_Y,
  ventWarmAt: PERSEUS_VENT_WARM,
  ventHotAt: PERSEUS_VENT_HOT,
});

/** Индекс стиля вспышки: порох — стволы Арсенала. */
const FLASH_POWDER = 0;
/** Индекс стиля вспышки: «Персей» — плазма. */
const FLASH_PLASMA = 1;

/**
 * Стили вспышки выстрела (DESIGN.md §2.8) — по одному на семейство стволов.
 * Токены — канон: порох `g8` → `amber-hi` → `amber`, «Персей» `plasma3` →
 * `plasma2` → `plasma1`. Три токена — три тика жизни (2–3 тика по решению
 * среза): каждый тик вспышка остывает на токен, кромка гаснет первой.
 *
 * Размер — ПРЕДЛОЖЕНИЕ среза (DESIGN размер засветки не задаёт): вспышка
 * стоит у дула оружия от первого лица (SUMWOLF-66; точку называет кадр
 * оружия, weapon-view.ts) и «лёгкая» — 56 px из 320, 17 % вида, уже ручного
 * ствола (25 % вида). «Персей» громоздче (§4.9.4) — засветка шире и выше.
 * Оружия в кадре нет — та же звезда у низа по центру вида (§4.9.5: запасная
 * точка, пока оружие не рисуется). Форма по Схеме («схема задаёт форму, не
 * цвет») — после среза.
 */
const MUZZLE_STYLES: readonly MuzzleFlashStyle[] = Object.freeze([
  Object.freeze({ tokens: Object.freeze([P.G8, P.AMBER_HI, P.AMBER]), width: 56, height: 24 }),
  Object.freeze({ tokens: Object.freeze([P.PLASMA3, P.PLASMA2, P.PLASMA1]), width: 72, height: 30 }),
]);

/**
 * Ствол → индекс стиля вспышки, по событию playerShot (weaponId). Стволы
 * Арсенала — из данных баланса (WEAPONS: ближнему бою вспышки нет — взмах
 * клинка не вспыхивает); «Персей» — плазма. Незнакомый ствол вспышки не
 * получает. Собирается один раз: на кадр — только выбор по ключу.
 */
function createShotFlashStyles(): ReadonlyMap<string, number> {
  const styles = new Map<string, number>();
  for (const id of Object.keys(WEAPONS) as WeaponId[]) {
    if (WEAPONS[id].fireMode !== 'melee') styles.set(id, FLASH_POWDER);
  }
  styles.set(PERSEUS_WEAPON_ID, FLASH_PLASMA);
  return styles;
}

const SHOT_FLASH_STYLES: ReadonlyMap<string, number> = createShotFlashStyles();

/**
 * Геометрия каймы попадания по оперативнику — общая для обоих стилей (§2.8:
 * кольцо 12–27 px от краёв 3D-вида): один приём, два материала. Кайма — полоса
 * дизера от краёв вида, общая по всем краям: сторона попадания — индикатор
 * направления урона HUD (§4.9.6), кромку вида кайма оставляет ему.
 */
const HIT_RIM_INSET_PX = 12;
const HIT_RIM_BAND_PX = 16;

/**
 * Keep-out кайм попадания — только постоянный: центр вида (§5.3). Блоки HUD
 * («Цель», подпись «Кукловод» с полосой, плашки сообщений) в стиль не входят:
 * кайма обходит лишь нарисованные в этом кадре, а какие они — знает оверлей
 * (HudBlocksSource). Постоянные прямоугольники отклонены каноном v1.4: без
 * блока в кадре они оставляли в кольце дыры.
 */
const HIT_RIM_KEEP_OUT: readonly Viewport[] = Object.freeze([KEEP_OUT_CENTER]);

/**
 * Доли материала каймы — 75 / 25 % клеток Байера, одинаковы для обоих стилей:
 * тело и искра. Искра — последний токен в `material`: его клетки зажигаются
 * только при плотности выше 3/4, то есть в четырёх сплошных рядах у внешней
 * границы кольца.
 */
const HIT_RIM_SHARE: readonly number[] = Object.freeze([0.75, 0.25]);

/**
 * Стиль каймы «Урона» (DESIGN.md §2.8) — токены семейства «Урон» и числа
 * среза. Заморожен: сборщик не аллоцирует на кадр.
 *
 * Когда зажигается: попадание по оперативнику, которым здоровье пострадало —
 * hpLost 1 и больше (SUMWOLF-87). Удар, целиком принятый Щитом Сил (hpLost 0),
 * зажигает SHIELD_FLASH_STYLE: прежде и он читался этой багровой каймой, и
 * Воин Ордена не отличал «Щит держит» от потери здоровья.
 *
 * Материал — `pelena3` с искрой `pelena4`: ярко-багровый — живая опасность
 * (§1.2), светлее полосы Деградации (`g0`–`pelena2`), чтобы отклик боя не
 * читался как Пелена.
 *
 * Числа и вид — решение среза (SUMWOLF-79: кайма по краям, затухание 7–12
 * тиков), принято каноном v1.4 по дампам движка (§2.8; прежде задавал «весь
 * кадр, 2 кадра»). Жизнь 9 тиков (150 мс), три ступени по 3 тика — уровень
 * 100 → 67 → 33 %, затем гаснет.
 */
const DAMAGE_FLASH_STYLE: DamageFlashStyle = Object.freeze({
  material: Object.freeze([P.PELENA3, P.PELENA4]),
  materialShare: HIT_RIM_SHARE,
  insetPx: HIT_RIM_INSET_PX,
  bandPx: HIT_RIM_BAND_PX,
  ticks: 9,
  steps: 3,
  keepOut: HIT_RIM_KEEP_OUT,
});

/**
 * Стиль каймы «Щит Сил принимает удар» (DESIGN.md §2.8, SUMWOLF-87) — отклик на
 * попадание, которое целиком принял Щит Сил Воина Ордена: потери HP нет
 * (hpLost 0). Заморожен: сборщик не аллоцирует на кадр.
 *
 * Токены — канон строки, только они: `g8` и `g6`. Белый `g8` — цвет самого
 * Щита Сил в статусбаре (шкала «Щит Сил», src/ui/hud/resource.ts), по §2.1 —
 * ядро вспышки; `g6` — блик металла. Ни одного `pelena*`: принятый Щитом удар
 * не читается как «Урон». На стенах, полу и потолке ни одной зоны `g8` нет
 * (§2.5) — белый читается в любом окружении.
 *
 * Геометрия — та же, что у каймы «Урона» (HIT_RIM_*): один приём, игрок учит
 * одну форму, а отклики различает материалом и временем. Точки обеих кайм
 * совпадают.
 *
 * ВРЕМЯ И МАТЕРИАЛ — решение среза, на приёмку арт-директору: канон задаёт
 * «1–2 кадра» и токены, ширину и жизнь не задаёт (дампы — tmp/engine-87/):
 *  - 3 тика (50 мс), одна ступень: кайма стоит и гаснет целиком, без редения —
 *    Щит держит, а не рассыпается. «1–2 кадра» в тиках и есть 2–3: кадр может
 *    накрыть несколько тиков (§5.1), короче — кайма пропадала бы на медленном
 *    кадре целиком; 3 тика — жизнь вспышки выстрела, тот же минимум. Втрое
 *    короче каймы «Урона»: короткий светлый отклик — Щит принял удар, долгий
 *    багровый — здоровье уходит. Под очередью солдата (3 удара через 6 тиков)
 *    кайма мигает с темпом ударов — по вспышке на каждый принятый, как вспышка
 *    выстрела на каждый выстрел;
 *  - материал — `g6` с искрой `g8` (75 / 25 % клеток Байера), как у каймы
 *    «Урона»: искра — белый `g8` в четырёх сплошных рядах у внешней границы
 *    (566 px из 6802), тело — сталь `g6` (6236 px). Белый телом дал бы 6236 px
 *    чистого `g8` — ярче любого отклика кадра; так белый остаётся ядром, как у
 *    вспышки выстрела. Яркость и так выше «Урона» — средняя luminance точки
 *    0,48 против 0,08: у светлых токенов выше светлота, поэтому кайма и втрое
 *    короче.
 * Замер по 280 видам Рейда: 0,3 % точек кольца сливаются с кадром (ΔL* < 10).
 */
const SHIELD_FLASH_STYLE: DamageFlashStyle = Object.freeze({
  material: Object.freeze([P.G6, P.G8]),
  materialShare: HIT_RIM_SHARE,
  insetPx: HIT_RIM_INSET_PX,
  bandPx: HIT_RIM_BAND_PX,
  ticks: 3,
  steps: 1,
  keepOut: HIT_RIM_KEEP_OUT,
});

/** Индекс стиля каймы попадания по оперативнику: «Урон». */
const HIT_RIM_DAMAGE = 0;
/** Индекс стиля каймы попадания по оперативнику: «Щит Сил принимает удар». */
const HIT_RIM_SHIELD = 1;

/**
 * Какой стиль каймы зажечь — по потере HP события playerHit (ADR-0004 п. 19):
 * hpLost 0 — «Щит Сил принимает удар», 1 и больше — «Урон». Индекс — метка
 * стиля в сборщике: по нему draw() выбирает экземпляр (damageFlash либо
 * shieldFlash). Заморожена: на кадр — только чтение.
 */
const HIT_RIM_STYLES: HitRimStyles = Object.freeze({ damage: HIT_RIM_DAMAGE, shield: HIT_RIM_SHIELD });

/**
 * Стиль вспышки попадания (DESIGN.md §2.8, строка «Попадание по врагу») —
 * канон и число задачи. Заморожен: сборщик не аллоцирует на кадр.
 *
 * Канон: `pelena4` — 1 кадр, затем колормап-вспышка у врага. Первый тик —
 * сплошной силуэт `pelena4`: его нет на стенах ни в одной зоне (§2.5), поэтому
 * вспышка читается и в казармах, и в багровом логове. Затем — колормап
 * «Урон» (`g0`, `pelena1`–`pelena4`; строка «Урон оперативнику»): враг на
 * несколько тиков становится багровым монохромом, рисунок читается. Спад —
 * дизером Байера к своим токенам.
 *
 * Жизнь — 4 тика (SUMWOLF-100): один сплошной силуэт, три — колормап со спадом.
 * Вспышка — не светящееся ядро (§2.7): вдали она затемняется вместе со спрайтом
 * и не выдаёт врага, который уже растворился в черноте.
 */
const HIT_FLASH_STYLE: HitFlashStyle = Object.freeze({
  solid: P.PELENA4,
  family: Object.freeze([P.G0, P.PELENA1, P.PELENA2, P.PELENA3, P.PELENA4]),
  ticks: 4,
});

/**
 * Предел включения вспышки попадания на одном враге (DESIGN.md §2.8, v1.4):
 * включиться она может не раньше чем через 24 тика после начала предыдущей
 * — не больше 2,5 раза в секунду, тот же предел, что у мигания HUD (§6).
 * Дело в площади: в упор силуэт рейдера — 12 239 px, 19 % кадра, и весь он
 * прыгает в `pelena4`; при темпе автомата это большая вспышка до 12 раз в
 * секунду — за пределом «три вспышки» (WCAG 2.3.1). Попадание раньше вспышку
 * не начинает; смертельный удар вспыхивает всегда (combat-events.ts).
 */
const HIT_FLASH_REPEAT_TICKS = 24;

/** Текст и глифы кадра — собранный шрифт «М-8», иконки HUD и операции движка. */
export interface FrameText {
  /** Атлас шрифта «М-8»: знаки по одному символу, метрики клетки 6×8. */
  readonly atlas: GlyphAtlas;
  /** Иконки HUD 8×8 по ключам `icon:<имя>` (src/assets/font.ts). */
  readonly icons: ReadonlyMap<string, Glyph>;
  /** Ширина строки в px кадра (measureText движка). */
  measure(text: string, options?: TextScaleOptions): number;
  /** Строка шрифтом «М-8»; возвращает ширину строки в px кадра. */
  draw(frame: FrameBuffer, text: string, x: number, y: number, options: DrawTextOptions): number;
  /** Один глиф — знак атласа или иконка HUD; true — хотя бы один пиксель попал в кадр. */
  drawGlyph(frame: FrameBuffer, glyph: Glyph, x: number, y: number, options: DrawTextOptions): boolean;
}

function assembleFrameText(): FrameText {
  const atlas = createFontM8();
  const icons = createHudIcons();
  return Object.freeze({
    atlas,
    icons,
    measure: (text: string, options?: TextScaleOptions): number => measureText(atlas, text, options),
    draw: (frame: FrameBuffer, text: string, x: number, y: number, options: DrawTextOptions): number =>
      drawText(frame, atlas, text, x, y, options),
    drawGlyph,
  });
}

/**
 * Текст кадра для сборщика HUD (SUMWOLF-8).
 *
 * Доступ к тексту — отдельно от интерфейса Renderer: тот знает только слот
 * оверлея (FrameOverlay) и не знает ни шрифта, ни HUD. Сборщик HUD получает
 * кадр движка (FrameBuffer) от рендера — в вызове оверлея — и рисует в него
 * этими операциями; сам объект состояния не держит. Цвет — токен палитры, его
 * задаёт вызывающий: у текста кадра нет ни своих токенов, ни затемнения по
 * дистанции.
 */
export const frameText: FrameText = assembleFrameText();

/**
 * Оверлей, который отчитывается о блоках HUD, нарисованных в последнем кадре,
 * — необязательная способность оверлея кадра (FrameOverlay, renderer.ts).
 *
 * Зачем: каймы попадания по оперативнику идут после оверлея и не пишут там, где
 * лежит информация
 * (DESIGN.md §2.8): «Цель», подпись «Кукловод» с полосой, плашки сообщений.
 * Блоки — только нарисованные в ЭТОМ кадре: постоянного «окна» под плашку или
 * подпись в кольце нет, без них кольцо цело. Прямоугольники HUD знает лишь
 * оверлей (src/ui/hud), а список «что нарисовал оверлей» в контракте Renderer
 * не объявлен (ADR-0001) и здесь не расширяется: связь внутренняя для этой
 * точки сборки — оверлей и эффекты оба собираются в CanvasRenderer.
 *
 * Контракт:
 *  - getHudBlocks() вызывается после отрисовки кадра и возвращает блоки именно
 *    этого кадра, px кадра (та же запись, что вьюпорт); пусто — блоков нет;
 *  - список и записи в нём действительны до следующего вызова оверлея: оверлей
 *    их перезаписывает (пул без аллокаций, SUMWOLF-84), читатель использует
 *    их сразу и не хранит;
 *  - кадр остаётся функцией снапшота: список — производная снапшота и
 *    презентационного состояния оверлея (очередь плашек), как сам HUD.
 * Оверлей без этой способности кайму не корректирует — кольцо без дыр.
 */
export interface HudBlocksSource {
  /** Блоки HUD, нарисованные последним вызовом оверлея, px кадра; пусто — блоков нет. */
  getHudBlocks(): readonly Viewport[];
}

/** Блоков нет: оверлей без способности HudBlocksSource. */
const NO_HUD_BLOCKS: readonly Viewport[] = Object.freeze([]);

/** Блоки HUD, нарисованные оверлеем в последнем кадре; оверлей без способности — пусто. */
function hudBlocksOf(overlay: FrameOverlay): readonly Viewport[] {
  const source = overlay as FrameOverlay & Partial<HudBlocksSource>;
  return typeof source.getHudBlocks === 'function' ? source.getHudBlocks() : NO_HUD_BLOCKS;
}

/**
 * Вид аномального узла для разрядов — из словаря спрайтов и таблицы текстур
 * (src/assets): ключ, размер и сдвиг спрайта, ядро — по маске его текстуры.
 * Ключа нет в словаре — undefined, разрядов нет: сам узел в кадре уже показан
 * заглушкой-ошибкой (незнакомый ключ), и запуск игры от декора не зависит.
 * А вот текстура узла без светящегося ядра — ошибка художника: эффект
 * собирается с ней и бросает при создании (node-discharge.ts), а не молчит.
 */
function anomalyNodeSource(table: SpriteTable, textures: readonly Texture[]): NodeDischargeNode | undefined {
  const asset = table.get(ANOMALY_NODE_KEY);
  const texture = asset === undefined ? undefined : textures[asset.texture];
  if (asset === undefined || texture === undefined) return undefined;
  return { key: ANOMALY_NODE_KEY, width: asset.width, height: asset.height, vMove: asset.vMove, texture };
}

/**
 * Фантом-пугало — из словаря спрайтов и таблицы текстур спрайтов (src/assets):
 * эффект для текстуры фантом-тени; его кадры растворения дописаны за таблицей
 * и названы id (тот же экземпляр таблицы обязан уйти и рейкастеру, и разрядам
 * узлов — возвращается вместе с эффектом). Ключа нет в словаре — undefined,
 * появления нет: такой ключ в сущностях и так рисуется заглушкой-ошибкой.
 */
function phantomStartleOf(
  table: SpriteTable,
  baseTextures: readonly Texture[],
): { readonly startle: PhantomStartle; readonly textures: readonly Texture[] } | undefined {
  const asset = table.get(PHANTOM_SHADOW_KEY);
  const texture = asset === undefined ? undefined : baseTextures[asset.texture];
  if (asset === undefined || texture === undefined) return undefined;
  const startle = PhantomStartle.bake(texture, PHANTOM_STARTLE_STYLE, PHANTOM_SHADOW_KEY);
  startle.attach(asset.texture, baseTextures.length);
  return { startle, textures: [...baseTextures, ...startle.frames] };
}

export class CanvasRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly frame: FrameBuffer;
  private readonly camera = new Camera();
  /** Адаптер снапшота: карта с индексом зон и таблица спрайтов — те же, что у рейкастера и разрядов узлов. */
  private readonly world: SnapshotWorld;
  private readonly raycaster: Raycaster;
  /**
   * Разряды аномальных узлов (SUMWOLF-116; ревью 111 §6.2): редкая молния из
   * ядра узла — событие мира по расписанию hash(тик, id узла), один разряд в
   * поле зрения. Этап — сразу за 3D-видом, до оружия от первого лица.
   */
  private readonly nodeDischarge: NodeDischarge;
  /**
   * Фантом-пугало (SUMWOLF-116, остаток; ревью 111 §6.3): фантом-тени в Рейде
   * — точки появления, не декорация: декор скрыт, на его месте редко и на
   * 6–12 тиков проявляется тень на периферии поля зрения. Решает показ до
   * сборки спрайтов кадра (подмена вида) — рисует её обычный цикл спрайтов.
   * null — ключа фантом-тени нет в словаре, появления нет.
   */
  private readonly phantom: PhantomStartle | null;
  /**
   * Деградация (DESIGN.md §5.3): полоса Пелены от краёв кадра — после оверлея.
   * Пишет только внутри 3D-вида: тот же прямоугольник VIEW_3D, что у движка.
   */
  private readonly degradation: Degradation;
  /**
   * Кайма «Урона» (DESIGN.md §2.8): багровая кайма от краёв 3D-вида — после
   * оверлея, вне блоков HUD этого кадра (SUMWOLF-85). Зажигается попаданием с
   * потерей HP (hpLost 1 и больше).
   */
  private readonly damageFlash: DamageFlash;
  /**
   * Кайма «Щит Сил принимает удар» (DESIGN.md §2.8, SUMWOLF-87): тот же приём,
   * белый со сталью — на попадание без потери HP (hpLost 0). Та же очередь
   * кадра и тот же keep-out, что у каймы «Урона»; за кадр рисуется одна из
   * двух.
   */
  private readonly shieldFlash: DamageFlash;
  /** Вспышка выстрела (DESIGN.md §2.8): засветка у дула оружия — после кайм и HUD, до Деградации. */
  private readonly muzzleFlash: MuzzleFlash;
  /**
   * Оружие от первого лица (DESIGN.md §4.9.5, SUMWOLF-66): ствол в руках —
   * этап сразу за 3D-видом, до оверлея HUD. Кадры — атлас src/assets по id
   * ствола из снапшота; выбор кадра, отдача, покачивание — движок.
   */
  private readonly weaponView: WeaponViewRenderer;
  /**
   * События боя текущего кадра — возраст и стиль свежих playerShot и playerHit
   * и включений вспышки попадания по врагам (enemyHit; предел 2,5 Гц —
   * HIT_FLASH_REPEAT_TICKS); запись переиспользуется.
   */
  private readonly combat: CombatAges = createCombatAges(HIT_FLASH_REPEAT_TICKS);
  /** Оверлей кадра (Renderer.setOverlay): рисуется поверх 3D-вида до putImageData. */
  private overlay: FrameOverlay | null = null;
  /** Reduced motion — подписка на смену настройки; в node и без matchMedia её нет. */
  private readonly motionQuery: MediaQueryList | null;
  /**
   * Слушатели reduced motion (DESIGN.md §5.5): Деградация, обе каймы попадания,
   * вспышка выстрела, оружие от первого лица, вспышка попадания и пульсация
   * обрастания (обе — через Raycaster), разряды узлов и фантом-пугало —
   * настройка одна.
   */
  private readonly motionAware: readonly ReducedMotionAware[];
  /** Обработчик подписки — одно замыкание на рендер: снять его в dispose(). */
  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    for (const effect of this.motionAware) effect.setReducedMotion(event.matches);
  };

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D-контекст недоступен');
    this.ctx = ctx;
    this.image = ctx.createImageData(VIEW_W, VIEW_H);
    this.frame = FrameBuffer.fromImageData(this.image);
    // Ассеты — по одному экземпляру на рендер: словарь спрайтов уходит и
    // адаптеру, и разрядам узлов; таблицы текстур — рейкастеру.
    const spriteTable = createSpriteTable();
    const wallTextures = createWallTextures();
    const baseSpriteTextures = createSpriteTextures();
    // Таблица спрайтов — одна на рендер: за ней дописаны кадры растворения
    // фантом-пугала (та же таблица уходит и адаптеру, и рейкастеру, и разрядам).
    const phantom = phantomStartleOf(spriteTable, baseSpriteTextures);
    const spriteTextures = phantom?.textures ?? baseSpriteTextures;
    this.phantom = phantom?.startle ?? null;
    this.world = new SnapshotWorld(spriteTable, ZONE_PLANE_STYLES);
    this.raycaster = new Raycaster({
      width: VIEW_W,
      height: VIEW_H,
      // 3D-вид — окно в кадре (ADR-0005): проекция остаётся от кадра, горизонт —
      // середина вида; полосу статусбара под видом заливает оверлей.
      viewport: VIEW_3D,
      style: ZONE_RUBEZH_STYLE,
      // Зоны заражения: пары по клетке (ADR-0004 п. 22) — та же таблица, что у адаптера.
      zoneStyles: ZONE_PLANE_STYLES,
      missingTexture: createMissingTexture(),
      textures: wallTextures,
      spriteTextures,
      hitFlash: HIT_FLASH_STYLE,
    });
    // Пульсация обрастания: кадры — из той же таблицы стен, что у рейкастера.
    this.raycaster.setWallPulse(WallPulse.bake(wallTextures, WALL_PULSE_TEXTURES, WALL_PULSE_RULE));
    // Разряды узлов: та же проекция, что у спрайтов (фокус и вид рейкастера), и
    // та же таблица текстур спрайтов: ближний спрайт закрывает разряд только
    // непрозрачным текселом своего кадра — труп лежит, а не стоит коробом.
    this.nodeDischarge = new NodeDischarge({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      focal: this.raycaster.focal,
      node: anomalyNodeSource(spriteTable, spriteTextures),
      spriteTextures,
      style: NODE_DISCHARGE_STYLE,
    });
    this.degradation = new Degradation({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      style: DEGRADATION_STYLE,
    });
    // Эффекты боя — тот же вид, что у движка и Деградации: пишут только внутри
    // 3D-вида, статусбар остаётся за оверлеем (ADR-0005). Каймы попадания —
    // по экземпляру на стиль: зажигается та, что выбрана по потере HP удара.
    this.damageFlash = new DamageFlash({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      style: DAMAGE_FLASH_STYLE,
    });
    this.shieldFlash = new DamageFlash({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      style: SHIELD_FLASH_STYLE,
    });
    this.muzzleFlash = new MuzzleFlash({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      styles: MUZZLE_STYLES,
    });
    // Среда, не игра: настройка движения пользователя читается один раз и
    // дальше приходит событием — на кадре нет ни запроса, ни аллокации.
    this.motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(REDUCED_MOTION_QUERY)
        : null;
    // Оружие от первого лица: атлас view-моделей собирается здесь, один раз на рендер.
    this.weaponView = new WeaponViewRenderer({
      width: VIEW_W,
      height: VIEW_H,
      viewport: VIEW_3D,
      perseusId: PERSEUS_WEAPON_ID,
      atlas: createWeaponViews(),
      style: WEAPON_VIEW_STYLE,
    });
    this.motionAware = [
      this.degradation,
      this.damageFlash,
      this.shieldFlash,
      this.muzzleFlash,
      this.weaponView,
      this.raycaster,
      this.nodeDischarge,
      ...(this.phantom === null ? [] : [this.phantom]),
    ];
    const reduced = this.motionQuery?.matches ?? false;
    for (const effect of this.motionAware) effect.setReducedMotion(reduced);
    this.motionQuery?.addEventListener('change', this.onMotionChange);
  }

  /** Слот оверлея: null или не задан — кадр только с 3D-видом. */
  setOverlay(overlay?: FrameOverlay | null): void {
    this.overlay = overlay ?? null;
  }

  draw(snap: Snapshot): void {
    this.world.setMap(snap.map);
    this.world.setDoors(snap.doors);
    this.camera.set(snap.player.x, snap.player.y, snap.player.angle);
    // События боя — по окну журнала снапшота: возраст и стиль свежего выстрела,
    // свежего попадания по оперативнику и включений вспышки попадания по
    // каждому врагу (предел 2,5 Гц), в тиках. Без курсора seq: кадр — функция
    // снапшота (engine/combat-events.ts).
    const combat = this.combat;
    scanCombatAges(snap.events, snap.tick, SHOT_FLASH_STYLES, combat, HIT_RIM_STYLES);
    // Фантом-пугало (SUMWOLF-116, остаток): событие мира решает показ до
    // сборки спрайтов — в периферии поля зрения и не за стеной (карта и двери
    // уже подставлены), не больше одной тени. Решение — подмена вида: декор
    // скрыт, показанная запись рисуется кадром растворения по возрасту.
    const phantom = this.phantom;
    if (phantom !== null) phantom.select(snap.entities, this.camera, this.world, snap.tick);
    // Сущности и снаряды («Шар» Персея) — один список спрайтов: общие сортировка
    // по глубине и обрезка о стены (Snapshot.projectiles, ADR-0004 п. 18).
    // Кадр врага — по состоянию записи снапшота: стадии урона живого, падение и
    // труп убитого (SUMWOLF-139); врагу с включённой вспышкой моложе её жизни
    // адаптер выставляет flashAge — спрайт рисуется вспышкой попадания
    // (SUMWOLF-100), в том числе кадром смерти в тик смертельного удара.
    const sprites = this.world.sprites(snap.entities, snap.projectiles, combat.enemyHits, phantom?.override);
    // Время кадра — тик снапшота: пульсация обрастания стен выбирает кадр
    // материала по клетке и тику. Стиль — тот, что применён (в v1 один на Рейд).
    this.raycaster.render(this.frame, this.world, this.camera, sprites, this.raycaster.style, snap.tick);
    // Разряд аномального узла — событие мира в самом 3D-виде: после стен и
    // спрайтов (z-буфер готов), до оружия и HUD; не больше одного в поле
    // зрения. Спрайты кадра — кроющие: разряд не рисуется поверх ближнего врага.
    this.nodeDischarge.draw(
      this.frame,
      snap.entities,
      this.camera,
      this.raycaster.zBuffer,
      this.raycaster.shading,
      sprites,
      snap.tick,
    );
    // Оружие от первого лица — сразу за 3D-видом, до оверлея (§2.8): оно не
    // блок HUD, каймы попадания и Деградация ложатся и на него, а HUD читается
    // поверх. Анимируется только выстрел СТВОЛА В РУКАХ: после смены выстрел
    // прежнего ствола (ещё в окне журнала) нового оружия не касается.
    const player = snap.player;
    this.weaponView.draw(
      this.frame,
      player,
      snap.tick,
      combat.shotWeapon === player.weaponId ? combat.shotAge : NO_EVENT_AGE,
    );
    // Оверлей — до эффектов кадра. Слот читается один раз: смена оверлея
    // изнутри оверлея действует со следующего кадра. Оверлей, умеющий
    // отчитаться о блоках HUD (HudBlocksSource), отдаёт блоки этого кадра.
    const overlay = this.overlay;
    let hudBlocks = NO_HUD_BLOCKS;
    if (overlay !== null) {
      overlay(this.frame, snap);
      hudBlocks = hudBlocksOf(overlay);
    }
    // Сначала кайма попадания по оперативнику — та, что выбрана по потере HP
    // свежего удара: «Щит Сил принимает удар» (hpLost 0) или «Урон» (1 и
    // больше). Попадания в окне нет — обе молчат: возраст вне жизни. Кайма
    // лежит поверх HUD, но вне его блоков этого кадра (§2.8, SUMWOLF-85);
    // поверх — вспышка выстрела: у дула она важнее отклика попадания.
    if (combat.hitStyle === HIT_RIM_SHIELD) this.shieldFlash.draw(this.frame, combat.hitAge, hudBlocks);
    else if (combat.hitStyle === HIT_RIM_DAMAGE) this.damageFlash.draw(this.frame, combat.hitAge, hudBlocks);
    // Вспышка выстрела — у дула показанного кадра оружия (§4.9.5); кадр без
    // дула — дуло кадра покоя стрелявшего ствола; нет и его (оружия в кадре
    // нет) — низ по центру вида. Незнакомый ствол и ближний бой — вспышки нет.
    if (combat.shotStyle !== NO_FLASH_STYLE && this.weaponView.flashAnchor(combat.shotWeapon)) {
      this.muzzleFlash.draw(this.frame, combat.shotStyle, combat.shotAge, this.weaponView.flashX, this.weaponView.flashY);
    } else {
      this.muzzleFlash.draw(this.frame, combat.shotStyle, combat.shotAge);
    }
    // Деградация — только пока Рейд идёт: поле исхода появляется в снапшоте
    // последнего тика Рейда, и тот кадр рисуется уже без неё (DESIGN.md §5.3).
    // Эффекты боя на кадре исхода остаются, но кадр игроку не виден: main.ts
    // накрывает его экраном исхода в том же кадре (ADR-0006 п. 6); показ
    // гибели (§4.10, §5.4) — отдельная задача (SUMWOLF-105).
    if (snap.outcome === undefined) {
      this.degradation.draw(this.frame, snap.timerRemainMs, snap.timerTotalMs, snap.tick);
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Слушатель reduced motion снимается; WebGL-контекстов нет. */
  dispose(): void {
    this.motionQuery?.removeEventListener('change', this.onMotionChange);
  }
}
