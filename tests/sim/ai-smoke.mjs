/**
 * ИИ-смоук SUMWOLF-10 (tests/sim/ai-smoke.mjs). Запуск:
 *   npm run test:ai   (или node tests/sim/ai-smoke.mjs)
 *
 * Блоки: детерминизм 1800 тиков на raid-map; кукла rising-телеграф; волна
 * агрится; Щит рабов падает с куклами; альт-килл убивает Кукловода (со
 * страхующими); ИИ врагов; события-журнал; исходы; валидации spawnEntities;
 * интеграция карты (двери, замки, пропуска) ботом; статическая проверка sim;
 * регрессия проб ИИ — тревога, поле зрения, удар в спину, ранение куклы,
 * поводок Кукловода (перенос проб sim-dev, SUMWOLF-44/45/46/49/50/51);
 * огневая дисциплина рядовых и тело врага (SUMWOLF-90).
 */
import { bundle } from './ai/bundle.mjs';
import { makeReporter, makeTools } from './ai/tools.mjs';
import { runDeterminism } from './ai/blocks/determinism.mjs';
import { runMapIntegration } from './ai/blocks/map-integration.mjs';
import { runPuppets } from './ai/blocks/puppets.mjs';
import { runBoss } from './ai/blocks/boss.mjs';
import { runEnemyAi } from './ai/blocks/enemy-ai.mjs';
import { runOutcomes } from './ai/blocks/outcomes.mjs';
import { runStatic } from './ai/blocks/static.mjs';
import { runRegression } from './ai/blocks/regression.mjs';
import { runCombatEvents } from './ai/blocks/combat-events.mjs';
import { runEvacPointProbe } from './ai/blocks/evac-point.mjs';
import { runSlotSwapProbe } from './ai/blocks/slot-swap.mjs';
import { runPuppetWavesProbe } from './ai/blocks/puppet-waves.mjs';

const total = makeReporter('ИИ-смоук SUMWOLF-10');
const m = await bundle();
const T = makeTools(m);

// Порядок важен: runPuppetWaves подменяет PUPPETEER.linkRadiusCells в stats
// (и возвращает значение) — идёт после него только независимые от этого блока.
for (const block of [runDeterminism, runMapIntegration, runPuppets, runBoss, runEnemyAi, runOutcomes, runStatic, runCombatEvents, runEvacPointProbe, runSlotSwapProbe, runPuppetWavesProbe, runRegression]) {
  try {
    await block(total, m, T);
  } catch (err) {
    total.ok(`блок ${block.name} выполнен без исключений`, false, String(err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err));
  }
}

const ok = total.finish();
process.exit(ok ? 0 : 1);
