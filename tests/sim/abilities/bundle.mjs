/** Сборка src/sim (+ assets для словаря спрайтов) для смоука способностей (как tests/sim/ai/bundle.mjs). */
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const ENTRIES = {
  sim: 'src/sim/sim.ts',
  state: 'src/sim/state.ts',
  combat: 'src/sim/combat.ts',
  boss: 'src/sim/boss.ts',
  ai: 'src/sim/ai.ts',
  player: 'src/sim/player.ts',
  abilities: 'src/sim/abilities.ts',
  fields: 'src/sim/fields.ts',
  arsenal: 'src/sim/arsenal.ts',
  perseus: 'src/sim/perseus.ts',
  weapons: 'src/sim/weapons.ts',
  world: 'src/sim/world.ts',
  entities: 'src/sim/entities.ts',
  collision: 'src/sim/collision.ts',
  rng: 'src/sim/rng.ts',
  rays: 'src/sim/rays.ts',
  path: 'src/sim/path.ts',
  doors: 'src/sim/doors.ts',
  events: 'src/sim/events.ts',
  anim: 'src/sim/anim.ts',
  raidmap: 'src/sim/data/raid-map.ts',
  stats: 'src/sim/data/stats.ts',
  assets: 'src/assets/sprites.ts',
};

export async function bundle(outDir = 'tmp/sim-abilities-smoke', minify = false) {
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
