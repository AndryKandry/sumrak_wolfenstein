/**
 * Сборка бандла relay для смоуков (tests/net/relay-smoke.mjs, ws-link-smoke.mjs,
 * ws-room-smoke.mjs, раздел D protocol-v2-smoke.mjs; SUMWOLF-160): тот же
 * конфиг, что `npm run build:relay` — vite.relay.config.ts через
 * loadConfigFromFile, без копии опций; outDir — tmp/relay-smoke (gitignore).
 * ws и node:* внешние: в тестах ws берётся из node_modules, как в деплое.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, loadConfigFromFile } from 'vite';
import { ROOT } from './lib.mjs';

/** Папка бандла relay для смоуков. */
export const RELAY_OUT = resolve(ROOT, 'tmp', 'relay-smoke');

/** Собрать relay тем же конфигом, что build:relay, и загрузить модуль. */
export async function bundleRelay() {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, resolve(ROOT, 'vite.relay.config.ts'), ROOT);
  if (loaded === null) throw new Error('vite.relay.config.ts не загрузился');
  await build({
    ...loaded.config,
    configFile: false,
    logLevel: 'warn',
    build: { ...loaded.config.build, outDir: RELAY_OUT, emptyOutDir: true },
  });
  return import(pathToFileURL(resolve(RELAY_OUT, 'relay.mjs')).href);
}
