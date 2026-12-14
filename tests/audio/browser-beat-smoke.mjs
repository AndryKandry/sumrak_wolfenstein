/**
 * Браузерный смоук раскладки big beat (reopen SUMWOLF-380, ревью MEDIUM):
 * совпадение кика и баса «на 1 и 3» (бас на φ=0 при темпе f/2) и offbeat-пампа
 * (бас на φ=0.5), плюс отсутствие щелчка на старте удара (огибающая с атакой,
 * не скачок с полного размаха). Проверка меряется настоящим WebAudio —
 * PeriodicWave детерминирована спекой во всех движках, в отличие от встроенной
 * пилы (находка ревью: замер Chromium — кик (k+0.5)/f, бас (2m+1)/f).
 *
 * Режимы:
 *  - `node tests/audio/browser-beat-smoke.mjs` — прогон замера на ДСП-эмуляторе
 *    спеки (tests/audio/audio-emulator.mjs: та же формула PeriodicWave) + сборка
 *    и HTTP-проверка страницы-стенда tmp/audio-380-browser/index.html
 *    (инлайн-бандл одним файлом, внешних fetch нет);
 *  - `node tests/audio/browser-beat-smoke.mjs --serve` — поднять стенд и не
 *    глушить: честный замер OfflineAudioContext в браузере (playwright-cli),
 *    вердикты в #result, title BEAT-OK/BEAT-FAIL (window.onerror → BEAT-FAIL).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EmuCtx } from './audio-emulator.mjs';
import { check, finish, loadBundle } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const SERVE = process.argv.includes('--serve');

// ── 1. Прогон замера на ДСП-эмуляторе спеки (та же формула PeriodicWave) ──
const m = await loadBundle('beat-layout');
const layout = await m.measureBeatLayout(
  (sampleRate) => new EmuCtx(sampleRate),
  (ctx, seconds) => ctx.render(seconds),
);
console.log('\n[beat] раскладка big beat на эмуляторе спеки (PeriodicWave):');
for (const c of layout.cases) {
  console.log(
    `    ${c.id} (${c.onBeat ? 'бас на 1 и 3' : 'бас на слабой доле'}): кик ${c.kickTimes.map((t) => t.toFixed(3)).join(', ')} с; бас ${c.bassTimes.map((t) => t.toFixed(3)).join(', ')} с`,
  );
  console.log(`      фаза/паузы: ${c.phaseOk ? 'ок' : 'ПРОМАХ'}, совпадение с киком: ${c.aligned ? 'ок' : 'ПРОМАХ'}, щелчок: ${c.clickFree ? 'нет' : 'ЕСТЬ'} (скачок сигнала за отсчёт/пик ${c.slopeRatio.toFixed(3)}, пик удара ${c.hitPeak.toFixed(3)})`);
}
check(layout.ok, 'beat.1 big beat по формуле PeriodicWave: кик на долях с паузами, бас на своей фазе («1 и 3»/слабая доля) и в паузах паттерна, щелчка на старте нет');
check(layout.cases.every((c) => c.kickTimes.length >= 4 && c.bassTimes.length >= 2),
  'beat.2 пины сцены: замер поймал удары (кик ≥ 4, бас ≥ 2 за окно) — сцена не пустая');

// ── 2. Страница-стенд: инлайн-бандл одним файлом + HTTP-раздача ──
const outDir = resolve(ROOT, 'tmp', 'audio-380-browser');
mkdirSync(outDir, { recursive: true });
const bundle = readFileSync(resolve(ROOT, 'tmp', 'audio-smoke', 'out-beat-layout', 'bundle.mjs'), 'utf8');
const harness = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>beat layout</title></head>
<body><pre id="result">RUNNING</pre>
<script>
// любая ошибка страницы (в т.ч. в модуле до замера) — честный BEAT-FAIL
window.onerror = function (message) {
  document.title = 'BEAT-FAIL';
  document.getElementById('result').textContent = 'ERROR ' + message;
  return true;
};
</script>
<script type="module">
${bundle}
window.__beatLayout = measureBeatLayout;
(async () => {
  try {
    const layout = await window.__beatLayout(
      (sampleRate, seconds) => new OfflineAudioContext(1, Math.ceil(sampleRate * seconds), sampleRate),
      (ctx, seconds) => ctx.startRendering().then((buf) => buf.getChannelData(0)),
    );
    document.getElementById('result').textContent = JSON.stringify(layout, null, 2);
    document.title = layout.ok ? 'BEAT-OK' : 'BEAT-FAIL';
  } catch (error) {
    document.title = 'BEAT-FAIL';
    document.getElementById('result').textContent = 'ERROR ' + (error?.stack ?? error);
  }
})();
</script></body></html>`;
const harnessPath = resolve(outDir, 'index.html');
writeFileSync(harnessPath, harness);

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(harness);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/index.html`;
// HTTP-проверка стенда: страница отдаётся и содержит точку входа замера
const page = await fetch(url).then((r) => r.text());
check(page.includes('__beatLayout') && page.includes('OfflineAudioContext'),
  `beat.3 стенд по HTTP отдаётся и содержит замер (${url})`);

if (SERVE) {
  console.log(`\n[beat] стенд поднят: ${url} (Ctrl-C — остановить)`);
  console.log('       браузерный прогон: OfflineAudioContext 48 кГц — вердикты в #result, title BEAT-OK/BEAT-FAIL');
} else {
  server.close();
  console.log(`\n[beat] страница-стенд: ${harnessPath}`);
  console.log('       браузерный прогон (честный OfflineAudioContext): поднять стенд надолго —');
  console.log('       node tests/audio/browser-beat-smoke.mjs --serve; вердикты в #result,');
  console.log('       title BEAT-OK/BEAT-FAIL (window.onerror → BEAT-FAIL).');
}
check(m.measureBeatLayout !== undefined, 'beat.4 замер раскладки доступен из бандла (entry exports measureBeatLayout)');

finish();
