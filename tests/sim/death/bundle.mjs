/** Сборка src/sim в ESM для смоука смерти врагов (как tests/sim/ai/bundle.mjs). */
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  entities: 'src/sim/entities.ts',
  combat: 'src/sim/combat.ts',
  collision: 'src/sim/collision.ts',
  world: 'src/sim/world.ts',
  stats: 'src/sim/data/stats.ts',
};

export async function bundle(outDir = 'tmp/sim-death-smoke', minify = false) {
  const out = resolve(ROOT, outDir);
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      minify,
      lib: { entry: ENTRIES, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(ENTRIES)) {
    mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  }
  return mod;
}
