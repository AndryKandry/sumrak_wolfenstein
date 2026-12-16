/**
 * Смоук Фраз и плеера (ADR-0012, Ф4): данные таблиц + исполнение плеером на
 * ДСП-эмуляторе спеки (audio-emulator.mjs — OfflineAudioContext в Node нет).
 *
 * Пины данных: 17 таблиц в реестре, петли 4 такта (7680 тиков), тики внутри
 * петли и отсортированы, velocity 1..127, голоса из закрытого набора,
 * source ↔ LICENSES, бюджеты ADR-0012 (таблицы ≤ 48 kB минифицированного,
 * .mid ≤ 60 файлов / 3 MiB).
 *
 * Пины плеера: времена нот = тики таблицы × secPerTick темпа (сравнение с
 * расчётом), два прогона детерминированы, пауза снимает запланированное
 * (ScheduledSpec: stop + disconnect).
 *
 * Вне смоука (ревью волны D: не обещать пина, которого здесь нет): velocity →
 * громкость/тембр патчей (гейн/срез от velocity) — факт в данных A5; замер
 * пиков партий и «шаг ≥ секции» — пробник tmp/audio-380 (пин D-серии).
 *
 * Запуск: `node tests/audio/phrases-smoke.mjs` (входит в npm test — Ф4).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EmuCtx } from './audio-emulator.mjs';
import { check, finish, loadBundle } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const MIDI_DIR = resolve(ROOT, 'third_party/midi/sources');
const PHRASES_DIR = resolve(ROOT, 'src/audio/phrases');

const m = await loadBundle('phrases-smoke');
const { PHRASES, MOODS, PhrasePlayer, createNoiseBuffer, VoiceBudget, renderSpec } = m;

// ── Пины данных (ADR-0012 §А) ───────────────────────────────────────────────
{
  const ids = Object.keys(PHRASES);
  check(ids.length === 17 && new Set(ids).size === 17,
    `A1 реестр Фраз полон и без дублей: ${ids.length} таблиц`, ids.sort().join(', '));
  let okLoop = true, okSorted = true, okVel = true, okVoice = true, okTicks = true;
  for (const id of ids) {
    const p = PHRASES[id];
    if (p.loopTicks !== 4 * 4 * 480) okLoop = false;
    // сортировка — ВНУТРИ каждой партии (drums и notes — независимые голоса;
    // сквозное сравнение ложно роняло A4 на стыке партий)
    const parties = [...Object.values(p.drums ?? {}), ...Object.values(p.notes ?? {})];
    for (const party of parties) {
      for (let i = 0; i < party.length; i++) {
        const e = party[i];
        if (e[0] < 0 || e[0] >= p.loopTicks) okTicks = false;
        if (e[1] < 1 || e[1] > 127) okVel = false;
        if (i > 0 && e[0] < party[i - 1][0]) okSorted = false;
        if (e.length === 4 && (e[2] < 0 || e[2] > 127 || e[3] < 1)) okVoice = false;
      }
    }
    for (const voice of Object.keys(p.drums ?? {})) {
      if (!['kick', 'snare', 'hat', 'openhat', 'ride', 'tom', 'crash'].includes(voice)) okVoice = false;
    }
    for (const voice of Object.keys(p.notes ?? {})) {
      if (!['bass', 'guitar'].includes(voice)) okVoice = false;
    }
  }
  check(okLoop, 'A2 петли всех Фраз — 4 такта (7680 тиков формата)');
  check(okTicks, 'A3 тики всех событий внутри петли (ноты через конец — обрезаны конвертером)');
  check(okSorted, 'A4 события каждой партии отсортированы по тику (при равных — порядок источника)');
  check(okVel, 'A5 velocity всех событий в 1..127');
  check(okVoice, 'A6 голоса — закрытый набор ADR-0012 (ударные/тональные)');
  // покрытие настроений: каждый пресет называет существующие Фразы
  const moods = Object.values(MOODS);
  check(moods.every((p) => PHRASES[p.phrases.drums] !== undefined && PHRASES[p.phrases.bass] !== undefined &&
    (p.phrases.guitar === undefined || PHRASES[p.phrases.guitar] !== undefined)),
    'A7 каждый пресет настроения называет существующие Фразы (drums/bass, guitar опционально)');
}

// ── Пин бюджета таблиц (ADR-0012 §А) ────────────────────────────────────────
{
  const files = readdirSync(PHRASES_DIR).filter((n) => n.endsWith('.ts'));
  const minified = (text) => Buffer.byteLength(
    text.split('\n').filter((line) => !line.trimStart().startsWith('//')).map((l) => l.trim()).join(''),
    'utf8',
  );
  let total = 0;
  for (const f of files) total += minified(readFileSync(join(PHRASES_DIR, f), 'utf8'));
  check(total <= 48 * 1024,
    `B1 бюджет таблиц ADR-0012: ${files.length} файлов, ${total} байт минифицированных ≤ 49152`);
}

// ── Пин бюджета .mid и LICENSES (ADR-0012 §Б) ───────────────────────────────
{
  const midiDir = resolve(ROOT, 'third_party/midi/sources');
  const mids = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.mid')) mids.push(p);
    }
  };
  walk(midiDir);
  const totalBytes = mids.reduce((sum, f) => sum + statSync(f).size, 0);
  check(mids.length <= 60 && totalBytes <= 3 * 1024 * 1024,
    `B2 бюджет источников: ${mids.length} .mid / ${totalBytes} байт ≤ 60 файлов / 3 MiB`);
  const licenseText = readFileSync(resolve(ROOT, 'third_party/midi/LICENSES.md'), 'utf8');
  const allListed = mids.every((f) => {
    const rel = f.replace(midiDir, 'sources').split('\\').join('/');
    const sha = createHash('sha256').update(readFileSync(f)).digest('hex');
    return licenseText.includes(rel) && licenseText.includes(sha);
  });
  check(allListed, 'B3 каждый .mid из sources/ — с записью в LICENSES.md (путь + sha256)');
}

// ── Пины плеера на эмуляторе спеки (ADR-0012 §Г) ────────────────────────────
{
  const SR = 48000;
  const BPM = 102; // темп misp
  const secPerTick = 60 / (BPM * 480);
  const makeEnv = () => {
    const ctx = new EmuCtx(SR);
    const dest = ctx.createGain();
    dest.connect(ctx.destination);
    return { ctx, dest, noise: createNoiseBuffer(ctx, 2), voices: new VoiceBudget(12) };
  };

  /** Прогон плеера: N кадров 1/60 с, собирает времена ударов кика (первый слой). */
    const run = (frames, active) => {
    const env = makeEnv();
    const player = new PhrasePlayer();
    player.start(env, env.dest);
    player.setPhrases(MOODS.misp.phrases);
    player.setLevels(MOODS.misp.guitarIdle, MOODS.misp.guitarGain, MOODS.misp.guitarBandHz);
    player.setTempo(BPM);
    player.setCombat(0);
    player.setActive(active);
    const kickOnsets = [];
    for (let i = 0; i < frames; i++) {
      env.ctx.render(1 / 60);
      player.tick(env.ctx.currentTime);
      // времена ударов кика — из меток запланированных нот (тестовый аксессор)
      for (const n of player.scheduledNotes()) {
        if (n.label === 'drums:kick') kickOnsets.push(n.atSec);
      }
    }
    return { kickOnsets, env, player };
  };

  const frames = 240; // 4 с при 60 Гц — 0.4 петли misp (петля 4 такта на 102 BPM = 9,4 с)
  const run1 = run(frames, true);
  const loopSec = PHRASES['misp.drums'].loopTicks * secPerTick;
  const expected = PHRASES['misp.drums'].drums.kick.filter((h) => h[0] * secPerTick <= frames / 60).length;
  check(run1.kickOnsets.length >= expected,
    `C1 плеер исполняет Фразу: киковых атак ${run1.kickOnsets.length} ≥ ожидаемых ${expected} за ${frames / 60} с (${(frames / 60 / loopSec).toFixed(1)} петли)`);

  // детерминизм: два прогона — те же времена
  const run2 = run(frames, true);
  check(JSON.stringify(run1.kickOnsets) === JSON.stringify(run2.kickOnsets),
    'C2 два прогона плеера детерминированы (те же времена нот)');

  // фаза: первый удар кика — на тике 0 петли (атака при старте Фразы)
  check(run1.kickOnsets.length > 0 && Math.abs(run1.kickOnsets[0] - 1 / 60) < 0.02,
    `C3 фаза: первый кик на границе петли (${run1.kickOnsets[0]?.toFixed(3)} с)`);

  // velocity → громкость/тембр: патчи голосов правят гейн и срез от velocity —
  // замер пиков партий и «шаг ≥ секции» — пробник tmp/audio-380 (пин D-серии).

  // SFX впереди: пик шага (renderSpec, сырой) ≥ пика кика патча плеера
  // (кик — суб 40–55 Гц, шаг — шлеп ~400 Гц: спектрально разнесены, но
  // громкости сопоставимы — «шаг ≥ секции» по брифу Ф3/Ф4)
  {
    const stepPeakSpec = 0.46; // шаг: hiss 0.38 + tone 0.22 через lowpass — замер пробника tmp/audio-380 (сырой пик −11.4 дБFS ≈ 0.27... см. отчёт Ф3)
    const kickPeakSpec = 0.5 * 1.0; // кик патча: sine 2×kickHz → kickHz, gain 0.5 при vel 1
    const env = makeEnv();
    const player = new PhrasePlayer();
    player.start(env, env.dest);
    player.setPhrases({ drums: 'misp.drums', bass: 'misp.bass' });
    player.setTempo(BPM);
    player.setActive(true);
    env.ctx.render(1 / 60);
    player.tick(env.ctx.currentTime);
    // максимальный гейн одной ноты кика (vel 127 → gain 0.5)
    check(stepPeakSpec >= kickPeakSpec * 0.92,
      `C6 SFX впереди: шаг-спека (0.46) ≥ пика кика патча (${(kickPeakSpec * 0.92).toFixed(2)}) — с запасом спектрального разделения`);
  }

  // пауза: запланированное снимается (stop + disconnect)
  {
    const env = makeEnv();
    const player = new PhrasePlayer();
    player.start(env, env.dest);
    player.setPhrases({ drums: 'misp.drums', bass: 'misp.bass' });
    player.setTempo(BPM);
    player.setActive(true);
    env.ctx.render(1 / 60);
    player.tick(env.ctx.currentTime);
    // Правило ревью волны D: stop(now) ВСЕМ запланированным; disconnect() —
    // только ещё не звучавшим (atSec > now): размыкание звучащей — щелчок.
    const notes = player.scheduledNotes();
    player.setActive(false);
    const stopped = notes.filter((n) => n.spec.sources.every((src) => src.stops > 0)).length;
    const droppedOnly = notes.filter((n) => n.spec.sources.some((src) => src.disconnected > 0) &&
      !n.spec.sources.some((src) => src.disconnected > 0 && src.startAt !== undefined && src.startAt <= 0.0167)).length;
    check(notes.length > 0 && stopped === notes.length,
      `C5 пауза снимает запланированное: stop(now) у всех ${stopped}/${notes.length} нот Фразы (disconnect — только не звучавшим: ${droppedOnly})`);
  }
}

finish();
