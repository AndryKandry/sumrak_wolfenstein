/** Сборка src/sim в ESM для смоука отряда (как tests/sim/death/bundle.mjs). */
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  combat: 'src/sim/combat.ts',
  ai: 'src/sim/ai.ts',
  world: 'src/sim/world.ts',
  raidmap: 'src/sim/data/raid-map.ts',
  stats: 'src/sim/data/stats.ts',
};

export async function bundle(outDir = 'tmp/sim-squad-smoke') {
  const out = resolve(ROOT, outDir);
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: true,
      minify: false,
      lib: { entry: ENTRIES, formats: ['es'], fileName: (_format, name) => `${name}.mjs` },
    },
  });
  const mod = {};
  for (const name of Object.keys(ENTRIES)) {
    mod[name] = await import(pathToFileURL(resolve(out, `${name}.mjs`)).href);
  }
  return mod;
}
