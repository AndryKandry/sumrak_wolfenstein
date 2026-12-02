/**
 * Реестр карт Рейдов (data-сторона SUMWOLF-160): id Рейда → фабрика карты.
 *
 * Потребитель — точка сборки (src/main.ts, `RAIDS`): id из `start`
 * (StartMsg.raidId) → фабрика → buildRaidSim; неизвестный id не собирается.
 * До подключения реестра в main.ts сингл и смоуки продолжают брать
 * createRaidMap() напрямую — raid-1 не меняется.
 *
 * Ключ — литерал той же строки, что RAID_ID в main.ts ('sumwolf-raid-1'):
 * равенство литералов держит balance-smoke (сверка ключей реестра с RAID_ID
 * точки сборки, блок R1). Пополняется задачей content — новая карта Рейда
 * добавляет одну запись и ничего больше.
 *
 * ДАННЫЕ, БЕЗ ЛОГИКИ: только структуры и ссылки на фабрики карт
 * (src/sim/data — raid-map.ts, krakow-map.ts).
 */
import { createRaidMap } from './raid-map';
import { createKrakowRaidMap } from './krakow-map';

/** id Рейда raid-1 «Узел МИСП 7-Б» — тот же литерал, что RAID_ID в main.ts. */
export const RAID1_ID = 'sumwolf-raid-1';
/** id Рейда R1 «Краковский пузырь — база Искр» ([К]-спека §7Б) [game]. */
export const KRAKOW_RAID_ID = 'krakow-bubble';

/** id Рейда → фабрика карты (карта собирается и валидируется при старте Рейда). */
export const RAID_MAPS: Readonly<Record<string, () => import('./raid-map').RaidMapData>> = {
  [RAID1_ID]: createRaidMap,
  [KRAKOW_RAID_ID]: createKrakowRaidMap,
} as const;
