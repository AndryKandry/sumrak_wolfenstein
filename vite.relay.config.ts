import { defineConfig } from 'vite';

// Сборка relay (SUMWOLF-160): один ESM-бандл server/relay/index.ts →
// server/relay/dist/relay.mjs для Node ≥ 22 (ADR-0007 п. 7: relay — труба без игровой
// логики; sim в браузере, на сервер её нет). Внешние — ws и node:*: платформа
// их даёт, бандлить нечего. Смоуки (tests/net/relay-lib.mjs) собирают этот же
// конфиг в tmp/, чтобы тестировался тот же код, что уезжает в деплой; путь
// server/relay/dist/ — тот же, что в package.json (start:relay) и server/deploy/
// (systemd unit, README).
// Код комнаты и протокол — из src/net (общий источник, без копий).
export default defineConfig({
  base: './',
  build: {
    outDir: 'server/relay/dist',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    lib: {
      entry: 'server/relay/index.ts',
      formats: ['es'],
      fileName: () => 'relay.mjs',
    },
    rollupOptions: {
      external: (id: string) => id === 'ws' || id.startsWith('node:'),
    },
  },
});
