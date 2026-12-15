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
// Формульные счётчики (факс ревью волны B): «ударов» огибающей — ровно столько,
// сколько нот даёт сетка пресета, а не «сколько-то поймалось» (прежний пин
// «кик ≥ 4, бас ≥ 2» пропускал лишние удары внутри бас-ноты). Кик — целое
// число периодов в окне детекции [0.6; 5 − 0.05), бас — ноты своей фазы
// (offset слабой доли) в том же окне. follower огибающей 150 мс
// (entry.BEAT_ENVELOPE_SEC ≥ 100 мс) держит бас-ноту целой: бас krakow —
// ровно 3 ноты «1 и 3»; короткий follower дробил её октавным ходом.
const seconds = 5;
const expected = layout.cases.map((c) => {
  const preset = m.MOODS[c.id];
  const period = 1 / preset.beatRateHz;
  const kickExpected = Math.floor((seconds - 0.05) / period);
  const bassPeriod = period / preset.bassRateMul;
  const bassOffset = preset.bassOffbeat ? period / 2 : 0;
  let bassExpected = 0;
  for (let n = 0; n * bassPeriod + bassOffset < seconds - 0.05; n++) {
    if (n * bassPeriod + bassOffset >= 0.6) bassExpected++;
  }
  return { id: c.id, kick: [c.kickTimes.length, kickExpected], bass: [c.bassTimes.length, bassExpected] };
});
check(expected.every((e) => e.kick[0] === e.kick[1] && e.bass[0] === e.bass[1]),
  `beat.2 формульные счётчики ударов (окно детекции 0.6–4.95 с): кик и бас — ровно ноты сетки пресета (${expected.map((e) => `${e.id}: кик ${e.kick[0]}/${e.kick[1]}, бас ${e.bass[0]}/${e.bass[1]}`).join('; ')}); follower 150 мс бас-ноту не дробит — krakow ровно 3 ноты «1 и 3»`);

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
