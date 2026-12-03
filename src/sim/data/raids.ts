/**
 * Реестр карт Рейдов (data-сторона SUMWOLF-160): id Рейда → фабрика карты и
 * метаданные списков UI (SUMWOLF-272, ADR-0009).
 *
 * Потребитель — точка сборки (src/main.ts, SUMWOLF-269): единственный
 * источник карт. id из `start` (StartMsg.raidId) → фабрика → buildRaidSim;
 * локальный путь («Одиночная игра») берёт карту тем же реестром по RAID1_ID;
 * неизвестный id не собирается. Своего реестра в main.ts нет; смоуки данных
 * берут фабрики напрямую (createRaidMap / createKrakowRaidMap).
 *
 * Ключ raid-1 — RAID1_ID: тот же id, что хост называет в `start` и что берёт
 * «Одиночная игра» (main.ts импортирует константу, литерал не дублирует);
 * равенство держит balance-smoke (блок R1). Пополняется задачей content —
 * новая карта Рейда добавляет одну запись и ничего больше.
 *
 * ДАННЫЕ, БЕЗ ЛОГИКИ: только структуры и ссылки на фабрики карт
 * (src/sim/data — raid-map.ts, krakow-map.ts).
 *
 * ADR-0009 (SUMWOLF-272, Ф1 — engine-dev): фабрики становятся ленивыми —
 * `RAID_MAPS: id → () => Promise<RaidMapData>` через dynamic import, реестр
 * перерождается в литерал записей `RaidEntry { meta, load }`, а модули карт
 * уходят из main-чанка в отдельные чанки (main 508,16 → 483,89 kB, замер в
 * ADR-0009). Дефолт `createRaidMap()` в конструкторе Sim и createSimState
 * снимается — иначе сплит неэффективен (INEFFECTIVE_DYNAMIC_IMPORT). До Ф1
 * этот файл уже держит синхронный лёгкий слой: RAID_META читает ui для
 * экрана выбора Рейда БЕЗ импорта фабрик — статических импортов модулей карт
 * здесь нет и после Ф1 не будет (только import type, стирается компилятором).
 */
import { createRaidMap, type RaidMapData } from './raid-map';
import { createKrakowRaidMap } from './krakow-map';

/** id Рейда raid-1 «Узел МИСП 7-Б» — его же называет хост в `start` и берёт «Одиночная игра» (main.ts). */
export const RAID1_ID = 'sumwolf-raid-1';
/** id Рейда R1 «Краковский пузырь — база Искр» ([К]-спека §7Б) [game]. */
export const KRAKOW_RAID_ID = 'krakow-bubble';

/**
 * Метаданные Рейда для списков UI (SUMWOLF-272, ADR-0009 п. А): экран выбора
 * Рейда читает RAID_META синхронно — фабрики карт ему не нужны (иначе
 * код-сплит мёртв). Имена — решение владельца [game]: raid-1 «Узел МИСП 7-Б»,
 * R1 «Краковский пузырь — база Искр»; brief — черновик архитектора до Ф3,
 * канон наполняет content по MCP sumrak и GLOSSARY.
 */
export interface RaidMeta {
  /** id Рейда — ключ RAID_MAPS, тот же, что хост называет в `start`. */
  readonly id: string;
  /** Имя Рейда в UI (без слова «Рейд»: оно в заголовке экрана). */
  readonly name: string;
  /** Порядок в списке выбора по возрастанию: вставка новой карты в середину списка старые не пересортировывает. */
  readonly order: number;
  /** Одна строка-подзаголовок списка (канон — content, Ф3 ADR-0009). */
  readonly brief: string;
}

/**
 * Метаданные всех Рейдов сборки, по возрастанию `order` (ADR-0009 п. А.3).
 * ui сортирует сам от этой же константы — массив может прийти и в другом
 * порядке, экран обязан держать порядок по полю.
 */
export const RAID_META: readonly RaidMeta[] = [
  {
    id: RAID1_ID,
    name: 'Узел МИСП 7-Б',
    order: 1,
    brief: 'Узел сдерживания: казармы, склад оружия, логово Кукловода и Точка эвакуации в Тамбуре',
  },
  {
    id: KRAKOW_RAID_ID,
    name: 'Краковский пузырь — база Искр',
    order: 2,
    brief: 'Сожжённый город: форт-пост, улицы Пепелища и база Искр с Аурой огня',
  },
] as const;

/** id Рейда → фабрика карты (карта собирается и валидируется при старте Рейда). */
export const RAID_MAPS: Readonly<Record<string, () => RaidMapData>> = {
  [RAID1_ID]: createRaidMap,
  [KRAKOW_RAID_ID]: createKrakowRaidMap,
} as const;
