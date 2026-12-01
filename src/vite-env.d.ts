/**
 * Переменные сборки (Vite), которые читает точка сборки. Только те, что
 * объявлены здесь: `import.meta.env` без этой декларации — any.
 *
 * VITE_RELAY_URL — адрес релея, вшитый в сборку (SUMWOLF-160, волна 5): дефолт
 * поля «Адрес релея» сетевого лобби (relay-url.ts), главнее вычисленного по
 * странице. Не задан — дефолт по схеме страницы (https → wss, http → ЛВС).
 */
interface ImportMetaEnv {
  readonly VITE_RELAY_URL?: string | undefined;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
