import { defineConfig } from 'vite';

// Статика без бэкенда (SPEC.md «Технологии»). base './' — сборка открывается
// с любого пути; прод для валидации — `vite preview`.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
  },
});
