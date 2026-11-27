/**
 * Данные карточек экрана «Выбор класса» (DESIGN §4.5).
 *
 * Источник значений — src/sim/data/stats.ts [К] (владелец — game-designer):
 * метры, ресурс, стартовая экипировка читаются оттуда напрямую, UI ничего не
 * дублирует и не вычисляет. Локальные строки — только словесные оценки метров
 * (форма представления, DESIGN §4.5), канонические имена стволов (GLOSSARY
 * «Арсенал») и роль/описание класса (GLOSSARY «Классы оперативников»).
 */
import {
  ADRENALINE,
  CLASS_LOADOUT,
  CLASSES,
  INJECTORS,
  SCOUT,
  type ClassId,
  type Meter,
} from '../sim/data/stats';

/** Порядок карточек рейла — ростер глоссария (7 классов). */
const CLASS_ORDER: readonly ClassId[] = [
  'warrior',
  'assault',
  'scout',
  'engineer',
  'operator',
  'templar',
  'medic',
];

/** Словесная оценка метра: индекс = значение 1–5 (DESIGN §4.5). */
const METER_WORDS: readonly string[] = [
  '',
  'очень низкая',
  'низкая',
  'средняя',
  'высокая',
  'очень высокая',
];

/** Ключ CSS-знака класса (стили .sw-sign-*, DESIGN §4.11). */
export type ClassSign =
  | 'shield'
  | 'chevron'
  | 'crosshair'
  | 'gear'
  | 'coil'
  | 'book'
  | 'cross-ring';

const SIGN_BY_CLASS: Readonly<Record<ClassId, ClassSign>> = {
  warrior: 'shield',
  assault: 'chevron',
  scout: 'crosshair',
  engineer: 'gear',
  operator: 'coil',
  templar: 'book',
  medic: 'cross-ring',
};

/** Канонические имена стволов (GLOSSARY «Арсенал», stats.ts WEAPONS). */
const WEAPON_NAMES: Readonly<Record<string, string>> = {
  knife: 'Кинжал',
  'phase-sword': 'Фазовый меч',
  judge: 'Судья',
  shkval: 'Шквал',
  marseleza: 'Марсельеза',
  persival: 'Персиваль',
  rukh: 'Птица Рух',
  suleiman: 'Сулейман',
};

export interface ClassCard {
  readonly id: ClassId;
  readonly sign: ClassSign;
  /** Краткое имя для рейла («Оператор»). */
  readonly shortName: string;
  /** Полное имя для панели деталей. */
  readonly fullName: string;
  /** Строка роли в карточке — не длиннее 34 знаков (DESIGN §3.2). */
  readonly role: string;
  /**
   * Краткая роль карточки — для компакт-вёрстки k ≤ 2 (DS-01, UI-07):
   * колонка текста карточки уже, полная строка переносится. aria-label
   * карточки всегда читает полную роль.
   */
  readonly roleShort: string;
  /** Тег роли в шапке панели. */
  readonly roleTag: string;
  readonly description: string;
  /** Особенность класса — текстом (Щит Сил, Адреналин, Схемы…). */
  readonly feature: string;
  /** Метры карточки: Броня / Скорость / Здоровье, 1–5 (stats.ts [К]). */
  readonly meters: { readonly armor: Meter; readonly speed: Meter; readonly health: Meter };
  /** Стартовое оружие — канонические имена через « · ». */
  readonly weapons: string;
  /** Схемы «Персея» — только у Оператора. */
  readonly schemes: readonly string[] | null;
  readonly schemeActive: number;
}

interface ClassCopy {
  readonly shortName: string;
  readonly fullName: string;
  readonly role: string;
  /** Краткая роль — компакт-вёрстка k ≤ 2 (DS-01/UI-07). */
  readonly roleShort: string;
  readonly roleTag: string;
  readonly description: string;
  readonly feature: string;
}

const COPY: Readonly<Record<ClassId, ClassCopy>> = {
  warrior: {
    shortName: 'Воин Ордена',
    fullName: 'Воин Ордена',
    role: 'Защитник: Щит Сил и фазовый меч',
    roleShort: 'Щит Сил и фазовый меч',
    roleTag: 'Защита',
    description:
      'Сумрачный Защитник. Щит Сил принимает удар и восстанавливается сам; в ближнем бою — фазовый меч Ордена.',
    feature: `Щит Сил — ${CLASSES.warrior.resourceMax} ед., восстанавливается сам`,
  },
  assault: {
    shortName: 'Штурмовик',
    fullName: 'Штурмовик МИСП',
    role: 'Ближний бой: Заряды Адреналина',
    roleShort: 'Ближний бой: Адреналин',
    roleTag: 'Штурм',
    description:
      'Штурмовик МИСП. Убийство вблизи даёт Заряд Адреналина; три заряда — всплеск скорости и темпа атаки.',
    feature: `Заряды Адреналина — до ${CLASSES.assault.resourceMax}; ${ADRENALINE.cost} заряда — всплеск темпа`,
  },
  scout: {
    shortName: 'Разведчик',
    fullName: 'Разведчик',
    role: 'Скорость и дальний бой',
    roleShort: 'Скорость и дальний бой',
    roleTag: 'Разведка',
    description:
      'Скаут Разведывательного корпуса. Маскировочный костюм вдвое снижает дальность обнаружения, обзор — дальше всех.',
    feature: `Маскировка — обнаружение ${SCOUT.detectionPct} % от нормы, обзор дальше`,
  },
  engineer: {
    shortName: 'Инженер',
    fullName: 'Инженер Техно-Бригады',
    role: 'Контроль поля: устройства',
    roleShort: 'Контроль: устройства',
    roleTag: 'Техника',
    description:
      'Техно-Бригада. Разворачивает силовые поля: каждое поглощает несколько атак и держит коридор.',
    feature: `Устройства — ${CLASSES.engineer.resourceMax} силовых поля держат коридор`,
  },
  operator: {
    shortName: 'Оператор',
    fullName: 'Оператор экспериментального оружия',
    role: 'Экспериментальная плазма «Персей»',
    roleShort: '«Персей»: четыре Схемы',
    roleTag: 'Плазма',
    description:
      'Техно-Бригада. Модульная плазменная винтовка «Персей»: четыре Схемы огня и риск Перегрева.',
    feature: 'Схемы «Персея»: Поток, Дуга, Болт, Шар; риск Перегрева',
  },
  templar: {
    shortName: 'Храмовник',
    fullName: 'Храмовник',
    role: 'Поддержка: Аура стойкости',
    roleShort: 'Поддержка: Аура',
    roleTag: 'Вера',
    description:
      'Проповедник. Аура стойкости ослабляет урон и замедляет врагов вокруг, пока держится.',
    feature: 'Аура — ослабляет урон и замедляет врагов в радиусе',
  },
  medic: {
    shortName: 'Медик',
    fullName: 'Медик Научного отдела',
    role: 'Поддержка: Инъекторы',
    roleShort: 'Поддержка: Инъекторы',
    roleTag: 'Медицина',
    description:
      'Научный отдел. Инъекторы лечат на ходу, аптечки действуют сильнее.',
    feature: `Инъекторы — ${INJECTORS.heal} HP за инъектор, аптечки на ${INJECTORS.medkitBonus} больше`,
  },
};

/** Словесная оценка метра для aria-label «Броня: средняя, 2 из 5». */
export function meterWord(value: Meter): string {
  return METER_WORDS[value] ?? '';
}

function loadoutText(id: ClassId): string {
  const loadout = CLASS_LOADOUT[id];
  const names = loadout.weapons.map((weapon) => WEAPON_NAMES[weapon] ?? weapon);
  // «Персей» — личное оружие Оператора, вне слотов Арсенала (GLOSSARY).
  if (loadout.perseus) names.unshift('Персей');
  return names.join(' · ');
}

function buildCard(id: ClassId): ClassCard {
  const copy = COPY[id];
  const balance = CLASSES[id];
  const isOperator = id === 'operator';
  return {
    id,
    sign: SIGN_BY_CLASS[id],
    shortName: copy.shortName,
    fullName: copy.fullName,
    role: copy.role,
    roleShort: copy.roleShort,
    roleTag: copy.roleTag,
    description: copy.description,
    feature: copy.feature,
    meters: balance.meters,
    weapons: loadoutText(id),
    schemes: isOperator ? ['Поток', 'Дуга', 'Болт', 'Шар'] : null,
    // «Болт» — базовая конфигурация канона (stats.ts PERSEUS_SCHEMES).
    schemeActive: isOperator ? 2 : -1,
  };
}

export function buildClassCards(): ClassCard[] {
  return CLASS_ORDER.map(buildCard);
}
