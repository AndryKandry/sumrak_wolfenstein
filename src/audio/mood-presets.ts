/**
 * Данные эмбиент-настроения per-Рейд (SUMWOLF-377, ADR-0003): чистые таблицы
 * синтеза — WebAudio и среды здесь нет, тот же вход даёт тот же пресет (пин
 * смоука). Исполняет их RaidAmbient (ambient.ts).
 *
 * КАК АУДИО УЗНАЁТ РЕЙД: точка сборки (main.ts) подаёт ключ RAID_MAPS
 * (data/raids.ts, тот же, что хост называет в `start`) в
 * `AudioHandle.beginRaid(raidId)` — прямое имя Рейда, без косвенности по
 * сущностям. Незнакомый ключ (новый Рейд) и неподанный — DEFAULT_MOOD_ID, как
 * незнакомый id текстуры рисуется заглушкой (sim/types.ts). Покрытие всех
 * шести Рейдов держит пин смоука — ключи берёт из data/raids.ts.
 *
 * НАСТРОЕНИЕ (владелец, 2026-12-09): «тревожно-аркадный, wolfenstein-doom, но
 * с пониманием Пелены и подстройкой под местоположение и врага». РЕВИЗИЯ
 * ЗВУКА (SUMWOLF-380, 2026-12-10: «больше аркадности»), её REOPEN (владелец,
 * 2026-12-14: «хочу аркадный fatboy slim», щётка-непрерывность убита) и РОК-
 * РЕВИЗИЯ (SUMWOLF-382, владелец после плейтеста 380: «музыка более энергичная
 * и качественная, ближе к РОКУ» — драйв, плотность секции, качество атак/микс/
 * спектр). Слои (собирает ambient.ts):
 *  - «Рейд» — дрон (lowpass шума с медленным «дыханием») и поверхность
 *    (узкий bandpass: свист скалы, скрип металла) — MoodPreset, свой на
 *    каждый Рейд; подложка под битом (меньше в миксе);
 *  - «Ритм» — рок-бит: КИК (sine с падением частоты 2×kickHz → kickHz) через
 *    мягкую сатурацию WaveShaper — гуще и жирнее без клиппинга микса; БАС-ГРУВ
 *    «доля-пауза-доля» (sawtooth через сатурацию и открытый lowpass 380–600 Гц,
 *    плотный duty, октавный ход внутри ноты) и КИК-КЛИК; удары дискретны —
 *    между ними тишина (кривая → ОДПФ → createPeriodicWave, без таймеров);
 *  - «Гитара» — новый слой РОК-ревизии: пауэр-аккорд (saw root+квинта+октава)
 *    через сатурацию и bandpass рок-середины 800–2500 Гц, рифф per-Рейд
 *    (фазы ударов в цикле — галоп/синкопа/прямой чаг), громкость умеренная
 *    (под битом); в покое тихо или молчит, с накалом боя входит кроссфейдом
 *    (без рестарта);
 *  - «Зона» — глубина местоположения: DEPTH_SETUP по индексу зоны в
 *    MapSnapshot.zones (первая — Рубеж, последняя — Логово, DESIGN §2.5
 *    «багровое = глубина»); глубже — темнее и гуще;
 *  - «Пелена» — биение расстроенной пары и тьма: PELENA, растут с
 *    Деградацией Таймера (§4.9.6) и отступают на этапе эвакуации; сохранена
 *    как была — тревожность под битом не убирать;
 *  - «Враг» — накал боя: COMBAT, интенсивность задаёт движок по аггро рядом;
 *    темп бита за ним.
 *
 * Все переходы слоёв — кроссфейд setTargetAtTime: ни один слой не рестартует,
 * в том числе при ходьбе (SUMWOLF-376).
 */

import type { MapSnapshot, RaidStage } from '../sim/types';

/** Настроение Рейда — ключ MOODS. */
export type RaidMoodId = 'misp' | 'krakow' | 'highland' | 'ural' | 'ship' | 'hiroshima';

/** Пресет настроения: параметры синтеза слоя «Рейд». */
export interface MoodPreset {
  readonly id: RaidMoodId;
  /** Название Рейда — для логов смоука и отчёта. */
  readonly title: string;
  /** Дрон — луп шума через lowpass: «воздух» локации. */
  readonly droneHz: number;
  readonly droneQ: number;
  readonly droneGain: number;
  /** «Дыхание» дрона: LFO на частоте фильтра. */
  readonly droneLfoHz: number;
  readonly droneLfoDepthHz: number;
  /** Поверхность — узкий bandpass: свист скалы, скрип металла, шорох бетона. */
  readonly airHz: number;
  readonly airQ: number;
  readonly airGain: number;
  /** Медленный ход поверхности: LFO на частоте фильтра. */
  readonly airLfoHz: number;
  readonly airLfoDepthHz: number;
  /**
   * Ритм-секция (РОК-ревизия SUMWOLF-382 поверх reopen 380, синтез):
   * кривая удара → ОДПФ → createPeriodicWave даёт дискретные удары
   * (атака ~3 мс, спад, тишина до конца цикла — «щётки»-непрерывности нет).
   *  - КИК на сильную долю: sine с падением частоты 2×kickHz → kickHz,
   *    мягкая сатурация (BEAT.kickDrive) — жирнее без клиппинга микса;
   *  - БАС-ГРУВ «доля-пауза-доля»: sawtooth через сатурацию (BEAT.bassDrive)
   *    и открытый lowpass (рок-бас 380–600 Гц), плотный duty, октавный ход
   *    внутри ноты (вторая половина ноты — октавой вверх);
   *  - ГИТАРА: пауэр-аккорд через сатурацию и bandpass рок-середины, рифф
   *    по фазам guitarRiff — см. GUITAR;
   *  - КИК-КЛИК — короткий (5–15 мс) среднечастотный щелчок вместе с киком:
   *    слышимость на ноутбуках/телефонах (решение reopen — пометить на плейтест).
   */
  readonly beatRateHz: number;
  /** Кик: тон (Гц, падает с 2×kickHz) и громкость. */
  readonly kickHz: number;
  readonly kickGain: number;
  /** Бас: форма волны, тон (Гц), громкость, шаг паттерна (1 — каждую долю,
   *  0.5 — через долю), доля цикла со звуком (< 0.5 — пауза!) и lowpass. */
  readonly bassWave: OscillatorType;
  readonly bassHz: number;
  readonly bassGain: number;
  readonly bassRateMul: number;
  readonly bassOffbeat: boolean;
  readonly bassDuty: number;
  readonly bassLpHz: number;
  /**
   * Гитара (слой РОК-ревизии): пауэр-аккорд — три sawtooth (root guitarHz,
   * квинта ×1.5, октава ×2) через сатурацию и bandpass рок-середины
   * 800–2500 Гц; уровень ведёт кроссфейд guitarIdle (покой) → guitarGain
   * (накал 1) — гитара «входит» в бой без рестарта. Рифф — фазы ударов
   * guitarRiff в цикле темпа guitarRateMul (1 — доли, 2 — восьмые): ноты
   * длиной guitarNote доли цикла, линейный спад — чаг/протяжный аккорд.
   * Громкость умеренная: guitarGain < половины кика — гитара под битом,
   * не солист поверх SFX.
   */
  readonly guitarHz: number;
  readonly guitarBandHz: number;
  readonly guitarGain: number;
  readonly guitarIdle: number;
  readonly guitarRateMul: number;
  readonly guitarRiff: readonly number[];
  readonly guitarNote: number;
  /** Кик-клик: тон (150–300 Гц) и громкость короткого щелчка (5–15 мс) —
   * слышимость кика на ноутбуках/телефонах, где суб 40–55 Гц не слышен. */
  readonly clickHz: number;
  readonly clickGain: number;
}

/**
 * Общие константы ритм-секции (РОК-ревизия SUMWOLF-382 поверх reopen 380
 * «fatboy slim»). Удар = кривая огибающей (атака ~3 мс, перкуссионный спад
 * ² степени, тишина до конца цикла), собранная в ПЕРИОДИЧЕСКУЮ ВОЛНУ
 * (ОДПФ кривой → createPeriodicWave с disableNormalization): форма и фаза
 * детерминированы спекой во всех движках — ревью reopen (HIGH-1/2): у
 * встроенной пилы Chromium фаза и полоса свои, WaveShaper поверх неё щёлкал
 * и фазил. Сатурация РОК-ревизии — тоже WaveShaper, но на ГОТОВОЙ партии
 * (кик/бас/гитара) с монотонной НЕЧЁТНОЙ кривой tanh: форма входа не фазит,
 * пик кривой = пик входа (±1) — драйв без прибавки пиков микса.
 * Накал боя (движок, setCombat) ускоряет сетку и поднимает громкости — бит
 * ведёт энергию боя, без внешних файлов и без таймеров.
 */
export const BEAT = {
  /** Точек в кривой удара (степень двойки — радикс-2 ОДПФ в спектр волны). */
  curvePoints: 2048,
  /** Атака удара, доля цикла (~3 мс при 1.4 Гц; < 10 мс — пунч, не щелчок). */
  attackShare: 0.004,
  /** Спад кика, доля цикла: пресеты 1.17–2.15 Гц → 102–188 мс
   * (hiroshima 102 мс — самый быстрый; прежний «канон 120–200» принадлежал
   * темпам 380 и дальше не держится). */
  kickDecayShare: 0.22,
  /** Падение частоты кика 2×kickHz → kickHz за эту долю цикла (~120 мс при 1.5 Гц). */
  kickDropShare: 0.18,
  /** Атака кик-клика, доля цикла (~2 мс): своя — общая атака 0.004 съедала бы
   * треть короткого окна (ревью reopen: клик терял 46 % громкости). */
  clickAttackShare: 0.001,
  /** Спад кик-клика, доля цикла: 15 мс при 1.0 Гц, 7 мс при 2.15 Гц — щелчок
   * не тянется (ревью reopen: короткий 150–300 Гц клик отдельной партией). */
  clickDecayShare: 0.015,
  /** Lowpass кик-клика: дерево/металл без верхнего шелеста. */
  clickLpHz: 800,
  /** Мягкая сатурация кик-партии (РОК-ревизия, WaveShaper): драйв tanh —
   * нечётные гармоники кика (3-я/5-я в полосе 120–240 Гц) — «жирнее», пик
   * партии не растёт (кривая нормирована к ±1). */
  /* Резкость ревизия II п.1 (SUMWOLF-380, фаза 1): драйв снижен 2.2→1.7 —
   * метрика пробника «доля энергии 1–4 кГц» почти не сдвинулась
   * (гармоники самих волн, не сатурации) — главный резерв velocity→тембр
   * в Ф3 ADR-0012. Пики дали +0.2 дБ запаса. */
  kickDrive: 1.7,
  /** Сатурация баса: sawtooth через tanh — драйв рок-баса, гармоники до
   * bassLpHz (380–600 Гц) срезаются фильтром — жир, а не жужжание. */
  bassDrive: 2.0,
  /** Точек в кривой сатурации (нечётно — центр x=0 попадает в таблицу). */
  shaperPoints: 257,
  /** Насколько бит ускоряется к накалу 1: сетка ×(1 + combat·combatTempo):
   * пресеты 1.17–2.15 Гц (70–129 BPM), в бою до 3.22 Гц (193 BPM) —
   * «боевой ×1.5» (владелец, решение reopen) сохранено. */
  combatTempo: 0.5,
  /** Насколько кик, бас и клик громче к накалу 1: ×(1 + combat·combatGain).
   * Умеренно (0.03): боевая энергия — прежде темп (×1.5) и вход гитары,
   * а не децибелы; микс-дисциплина 382 требует запаса пика и в бою
   * (худший пик до предохранителя < −2 дБFS при громкости 0.8 — замер
   * tmp/audio-382). */
  combatGain: 0.03,
} as const;

/**
 * Слой «Гитара» (РОК-ревизия SUMWOLF-382): синтетическая рок-гитара —
 * пауэр-аккорд (saw root + квинта + октава) через мягкую сатурацию и bandpass
 * рок-середины; рифф per-Рейд задают пресеты (guitarRiff/guitarNote/
 * guitarRateMul), уровень — кроссфейд guitarIdle → guitarGain по накалу боя.
 * Пер-Рейд характер (владелец 2026-12-14): Краков тревожный-рок (синкопа),
 * Корабль — морской драйв (прямой чаг шестнадцатыми), Хиросима —
 * плотнее-мрачнее (паника шестнадцатыми), Урал — слоуди (протяжный аккорд),
 * Горная стоянка — разреженный (гитара только в бою), МИСП — стальной марш
 * (прямой чаг). РЕШЕНИЕ ОРКЕСТРАТОРА (факс ревью 382, ратифицирует владелец
 * на плейтесте): guitarRateMul = 1 во всех пресетах — при 4 фазах риффа
 * rateMul 2 давал 8 ударов на долю (1/32: ship 14.8 уд/с при ноте 30 мс —
 * нечитаемо); «галоп» владелец вернёт rateMul 2, если захочет.
 * Ноты 46–307 мс — читаемые. Замер (пробник tmp/audio-382): доля гитары
 * 2.9–5.2 % мощности микса в бою — слышимая середина ПОД битом (кик/бас —
 * суб и низ, гитара одна занимает рок-середину), пик партии ≈ −18 дБFS —
 * ниже кика.
 */
export const GUITAR = {
  /** Сатурация гитары: драйв tanh выше баса — хруст; сумма трёх saw
   * упирается в кривую (clamped ±1 по спеке WaveShaper) — плотный аккорд. */
  drive: 2.4,
  /** Атака ноты риффа, доля цикла (~8 мс при темпе 1.7 × rateMul 1): мягче
   * медиатора — транзиент ниже при том же сустейне (пик-фактор партии). */
  attackShare: 0.016,
  /** Добротность bandpass рок-середины: широкая полоса — аккорд, не писк;
   * шире полоса — плотнее сумма частичных тонов (ниже пик-фактор партии). */
  bandQ: 0.7,
  /** Подъём после bandpass (спека bandpass — peak gain = Q, середина режет
   * низ аккорда; makeup возвращает уровень до трима). */
  makeup: 2,
  /** Сустейн чага: доля ноты на плато (палм-мьют держит уровень, спад — на
   * хвосте ноты): RMS выше при том же пике — микс-эффективность гитары. */
  sustainShare: 0.7,
} as const;

/**
 * Шесть настроений — raid-1 и пять Рейдов владельца (2026-12-09), ключи —
 * RAID_MAPS из data/raids.ts. РОК-ревизия (SUMWOLF-382, владелец после
 * плейтеста 380: «более энергично и качественно, ближе к РОКУ»): темп
 * 70–129 BPM (боевой ×1.5), кик с сатурацией, бас saw с драйвом и открытым
 * lowpass, октавный ход в басу, гитара-слой с риффом per-Рейд; постель
 * (дрон/поверхность) под битом, её громкости срезаны вниз микс-дисциплиной
 * «пик < −2 дБFS при громкости 0.8». Слои «Пелена» и «Враг» на месте
 * (структура та же), но их громкости ужаты тем же пином: Деградация Таймера
 * тище на ~2.7 дБ (spanGain 0.1 → 0.06), пульс тревоги 0.2 → 0.13 и без
 * резонанса lowpass — слышимость Деградации под рок-секцией — пункт
 * плейтеста владельца.
 */
export const MOODS: Readonly<Record<RaidMoodId, MoodPreset>> = {
  /** raid-1 «Узел МИСП 7-Б»: сталь и тревога узла, стальной марш-рок (102 BPM,
   * прямой чаг восьмыми, бас B). */
  misp: {
    id: 'misp',
    title: 'Узел МИСП 7-Б',
    droneHz: 130, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.06, droneLfoDepthHz: 45,
    airHz: 620, airQ: 5, airGain: 0.04, airLfoHz: 0.045, airLfoDepthHz: 180,
    beatRateHz: 1.7,
    kickHz: 46, kickGain: 0.36,
    bassWave: 'sawtooth', bassHz: 62, bassGain: 0.31, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.45, bassLpHz: 480,
    guitarHz: 123.5, guitarBandHz: 1200, guitarGain: 0.12, guitarIdle: 0.05, guitarRateMul: 1, guitarRiff: [0, 0.5], guitarNote: 0.2,
    clickHz: 210, clickGain: 0.12,
  },
  /** R1 Краков: тревожный-рок городского пузыря (90 BPM, синкопа риффа,
   * бас на 1 и 3 с октавным ходом; тримы пика — худший worst-case микса). */
  krakow: {
    id: 'krakow',
    title: 'Краковский пузырь',
    droneHz: 150, droneQ: 0.8, droneGain: 0.08, droneLfoHz: 0.07, droneLfoDepthHz: 50,
    airHz: 760, airQ: 4, airGain: 0.045, airLfoHz: 0.05, airLfoDepthHz: 220,
    beatRateHz: 1.5,
    kickHz: 42, kickGain: 0.32,
    bassWave: 'sawtooth', bassHz: 55, bassGain: 0.27, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.42, bassLpHz: 460,
    guitarHz: 110, guitarBandHz: 1100, guitarGain: 0.1, guitarIdle: 0.03, guitarRateMul: 1, guitarRiff: [0, 0.375, 0.5, 0.875], guitarNote: 0.12,
    clickHz: 190, clickGain: 0.1,
  },
  /** R3 Горная стоянка: открытая скала — самый разреженный рок (75 BPM,
   * гитара молчит в покое, входит только боем). */
  highland: {
    id: 'highland',
    title: 'Горная стоянка',
    droneHz: 110, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.05, droneLfoDepthHz: 60,
    airHz: 980, airQ: 7, airGain: 0.05, airLfoHz: 0.03, airLfoDepthHz: 380,
    beatRateHz: 1.25,
    kickHz: 48, kickGain: 0.32,
    bassWave: 'sawtooth', bassHz: 55, bassGain: 0.26, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.4, bassLpHz: 460,
    guitarHz: 110, guitarBandHz: 900, guitarGain: 0.08, guitarIdle: 0, guitarRateMul: 1, guitarRiff: [0, 0.5], guitarNote: 0.26,
    clickHz: 170, clickGain: 0.09,
  },
  /** R4 Уральский бункер: бетон глухой — мрачный слоуди-рок, самый медленный
   * (70 BPM, протяжный низкий аккорд). */
  ural: {
    id: 'ural',
    title: 'Уральский бункер',
    droneHz: 85, droneQ: 1, droneGain: 0.12, droneLfoHz: 0.04, droneLfoDepthHz: 30,
    airHz: 420, airQ: 3, airGain: 0.032, airLfoHz: 0.03, airLfoDepthHz: 140,
    beatRateHz: 1.17,
    kickHz: 40, kickGain: 0.37,
    bassWave: 'sawtooth', bassHz: 55, bassGain: 0.3, bassRateMul: 0.5, bassOffbeat: false, bassDuty: 0.4, bassLpHz: 380,
    guitarHz: 110, guitarBandHz: 800, guitarGain: 0.1, guitarIdle: 0.03, guitarRateMul: 1, guitarRiff: [0], guitarNote: 0.36,
    clickHz: 150, clickGain: 0.1,
  },
  /** R8 Корабль Кровавых Корсаров: морской драйв (111 BPM, прямой чаг
   * шестнадцатыми, памп баса на слабую долю). */
  ship: {
    id: 'ship',
    title: 'Корабль Кровавых Корсаров',
    droneHz: 120, droneQ: 0.9, droneGain: 0.1, droneLfoHz: 0.08, droneLfoDepthHz: 70,
    airHz: 520, airQ: 9, airGain: 0.045, airLfoHz: 0.025, airLfoDepthHz: 240,
    beatRateHz: 1.85,
    kickHz: 46, kickGain: 0.38,
    bassWave: 'sawtooth', bassHz: 65, bassGain: 0.31, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.46, bassLpHz: 540,
    guitarHz: 130.8, guitarBandHz: 1400, guitarGain: 0.15, guitarIdle: 0.05, guitarRateMul: 1, guitarRiff: [0, 0.25, 0.5, 0.75], guitarNote: 0.11,
    clickHz: 240, clickGain: 0.13,
  },
  /** R9 Подземелья Хиросимы: самый тревожный и плотный — паника шестнадцатыми
   * (129 BPM, бас E2, самая яркая рок-середина). */
  hiroshima: {
    id: 'hiroshima',
    title: 'Подземелья Хиросимы',
    droneHz: 95, droneQ: 1, droneGain: 0.13, droneLfoHz: 0.09, droneLfoDepthHz: 80,
    airHz: 340, airQ: 6, airGain: 0.04, airLfoHz: 0.06, airLfoDepthHz: 200,
    beatRateHz: 2.15,
    kickHz: 44, kickGain: 0.38,
    bassWave: 'sawtooth', bassHz: 82, bassGain: 0.32, bassRateMul: 1, bassOffbeat: true, bassDuty: 0.48, bassLpHz: 600,
    guitarHz: 164.8, guitarBandHz: 1600, guitarGain: 0.14, guitarIdle: 0.06, guitarRateMul: 1, guitarRiff: [0, 0.375, 0.5, 0.875], guitarNote: 0.1,
    clickHz: 260, clickGain: 0.13,
  },
};

/** Пресет по умолчанию: Рейд без ключа в MOOD_BY_RAID (фикстуры, новый Рейд). */
export const DEFAULT_MOOD_ID: RaidMoodId = 'krakow';

/**
 * Ключ RAID_MAPS → настроение Рейда. Ключи — константы data/raids.ts (те же,
 * что хост называет в `start` и что берёт «Одиночная игра»); полноту покрытия
 * держит пин смоука — он итерирует RAID_META и сверяет с этой таблицей.
 */
const MOOD_BY_RAID: Readonly<Record<string, RaidMoodId>> = {
  'sumwolf-raid-1': 'misp', // RAID1_ID — raid-1 «Узел МИСП 7-Б»
  'krakow-bubble': 'krakow', // KRAKOW_RAID_ID — R1 «Краковский пузырь»
  'sumwolf-raid-3': 'highland', // RAID3_ID — R3 «Горная стоянка»
  'sumwolf-raid-4': 'ural', // RAID4_ID — R4 «Уральский бункер»
  'sumwolf-raid-8': 'ship', // RAID8_ID — R8 «Корабль Кровавых Корсаров»
  'sumwolf-raid-9': 'hiroshima', // RAID9_ID — R9 «Подземелья Хиросимы»
};

/**
 * Настроение Рейда по ключу RAID_MAPS (AudioHandle.beginRaid). null — ключ не
 * подан или незнаком: движок живёт на DEFAULT_MOOD_ID. Свои свойства объекта —
 * только через Object.hasOwn: 'constructor'/'toString' не должны попадать в
 * унаследованные члены прототипа.
 */
export function raidMoodOf(raidId: string | null | undefined): RaidMoodId | null {
  if (raidId === null || raidId === undefined) return null;
  return Object.hasOwn(MOOD_BY_RAID, raidId) ? MOOD_BY_RAID[raidId]! : null;
}

/** Подстройка слоя «Рейд» по этапу (Snapshot.stage): эвакуация — светлее и тише. */
export interface StageTrim {
  /** Множитель громкостей слоя. */
  readonly gainMul: number;
  /** Множитель частот фильтров и биения: эвакуация — вверх (светлее). */
  readonly freqMul: number;
  /** Множитель слоя «Враг»: гибель босса кукол не освобождает (GLOSSARY) —
   * накал остаётся, враги опасны и на этапе эвакуации. */
  readonly combatMul: number;
  /** Множитель слоя «Пелена»: Пелена отступает. */
  readonly pelenaMul: number;
}

/** 'hunt' — норма; 'evacuate' — светлее и тише, враги не слабее (DESIGN §4.9.6). */
export const STAGE_TRIM: Readonly<Record<RaidStage, StageTrim>> = {
  hunt: { gainMul: 1, freqMul: 1, combatMul: 1, pelenaMul: 1 },
  evacuate: { gainMul: 0.7, freqMul: 1.3, combatMul: 1, pelenaMul: 0.4 },
};

/** Целевые параметры слоя «Зона» — по глубине местоположения. */
interface ZoneDepth {
  /** Частота под-тона «дна» и его громкость: глубже — ниже и гуще. */
  readonly subHz: number;
  readonly subGain: number;
  /** Частота «шороха» зоны и его громкость: глубже — глуше. */
  readonly airHz: number;
  readonly airGain: number;
}

/**
 * Глубина зоны — индекс записи в MapSnapshot.zones (types.ts: клетка
 * принадлежит первой по порядку записи; данные пишут от Рубежа вглубь —
 * A/B/C у raid-1, D/E/F у Кракова, DESIGN §2.5.4). Клетка вне всех
 * прямоугольников — вне зон: DEPTH_OUTSIDE, как «базовый стиль» у render.
 */
export const DEPTH_OUTSIDE: ZoneDepth = { subHz: 55, subGain: 0.025, airHz: 500, airGain: 0.018 };

export const DEPTH_SETUP: readonly ZoneDepth[] = [
  DEPTH_OUTSIDE, // рубеж (0): нейтрально
  { subHz: 48, subGain: 0.07, airHz: 350, airGain: 0.036 }, // средняя зона (1)
  { subHz: 41, subGain: 0.09, airHz: 250, airGain: 0.042 }, // логово (2): темнее и гуще
];

/**
 * Зона клетки мира: индекс первой зоны, чей прямоугольник накрывает её, или
 * −1 — вне зон. Чистая функция от карты (ссылка стабильна весь Рейд — кэш
 * ведёт вызывающий), без аллокаций: движок зовёт только на смене клетки.
 */
export function zoneDepthAt(map: MapSnapshot, x: number, y: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const zones = map.zones;
  for (let i = 0; i < zones.length; i++) {
    const rects = zones[i]!.rects;
    for (let j = 0; j < rects.length; j++) {
      const r = rects[j]!;
      if (cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return i;
    }
  }
  return -1;
}

/** Параметры слоя «Пелена» (DESIGN §2.5, §4.9.6): биение и тьма. */
export const PELENA = {
  /** Пара расстроенных тонов: минорная секунда — «фиолетовое» гнетущее биение. */
  beatHz: 78,
  beatDiffHz: 6.5,
  /** Тьма: луп шума через lowpass. */
  darkHz: 220,
  darkGain: 0.04,
  /** Громкость биения: base — покой, span добавляет Деградация Таймера.
   * Биение в полный рост (0.05 + 0.06 = 0.11 на осциллятор) громче покоя
   * на +6.8 дБ; надбавка 380 (0.1) ужата микс-дисциплиной 382 — worst-case
   * складывается в бою с полной Деградацией (пробник tmp/audio-382);
   * слышимость Деградации под рок-секцией — пункт плейтеста владельца. */
  baseGain: 0.05,
  spanGain: 0.06,
  /**
   * Насколько биение ускоряется к полному истечению. Начало роста Пелены —
   * канонный порог Деградации пресета сложности (DIFFICULTY[d].degradeStartPct,
   * data/stats.ts: 20/25/30/40 %), читает движок (engine.ts).
   */
  beatWidening: 1.5,
} as const;

/**
 * Параметры слоя «Враг» — накал боя задаёт движок по аггро рядом. Ревизия
 * SUMWOLF-380: громче (0.16 → 0.2), ярче (lowpass 320 → 460 Гц), дрожание
 * чаще и глубже — накал слышен сразу, а не на фоне. Темп бита при этом
 * ускоряет BEAT (ambient.ts) — бой слышен и пульсом, и тревогой.
 */
export const COMBAT = {
  /** Пульс тревоги: осциллятор через lowpass. */
  hz: 82,
  /** Lowpass пульса: срез ниже (460 → 380 ревизии 380) и добротность 0.8 —
   * резонансный lowpass на квадрате звенел на срезе каждым краем волны
   * (пин-пик worst-case боя: слой «Враг» давал ~2/3 пика микса, пробник
   * tmp/audio-382 diag7); 380 Гц без звона — пульс читается тремором. */
  lpHz: 380,
  lpQ: 0.8,
  /** Громкость при накале 1 (до множителя этапа). 0.13 — заметный накал
   * (380 поднимала до 0.2; микс-дисциплина 382 держит worst-case боя
   * «< −2 дБFS при громкости 0.8» — пробник tmp/audio-382), пульс с тремором
   * слышен и без надбавки. */
  gain: 0.13,
  /** Тревожное дрожание громкости: частота (Гц) и доля от целевой громкости. */
  tremHz: 11,
  tremShare: 0.55,
  /** Радиус аггро, клетки: ближе — горячее. */
  radiusCells: 9,
} as const;
