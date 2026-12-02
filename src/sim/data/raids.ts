/**
 * Реестр карт Рейдов (data-сторона SUMWOLF-160): id Рейда → фабрика карты.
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
 */
import { createRaidMap } from './raid-map';
import { createKrakowRaidMap } from './krakow-map';

/** id Рейда raid-1 «Узел МИСП 7-Б» — его же называет хост в `start` и берёт «Одиночная игра» (main.ts). */
export const RAID1_ID = 'sumwolf-raid-1';
/** id Рейда R1 «Краковский пузырь — база Искр» ([К]-спека §7Б) [game]. */
export const KRAKOW_RAID_ID = 'krakow-bubble';

/** id Рейда → фабрика карты (карта собирается и валидируется при старте Рейда). */
export const RAID_MAPS: Readonly<Record<string, () => import('./raid-map').RaidMapData>> = {
  [RAID1_ID]: createRaidMap,
  [KRAKOW_RAID_ID]: createKrakowRaidMap,
} as const;
