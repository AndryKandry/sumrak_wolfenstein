/**
 * Общее для аудио-смоуков (tests/audio/reload-order-smoke.mjs): recording-mock
 * AudioContext, сборка бандла (vite lib из entry.ts — настоящий AudioEngine и
 * настоящий Sim, DOM нет) и учёт проверок (SUMWOLF-201). Часы (currentTime)
 * двигает сам смоук: таймеров DOM в движке нет, время — только AudioContext.
 *
 * Источник-запись ведёт ПОЛНУЮ историю: `start` — время старта, `stops` — ВСЕ
 * вызовы stop() (первый плановый: start + dur + 0.04, дальнейшие — отмена
 * запланированного в будущее старта), `disconnected` — число disconnect().
 * По этому и различаются «уже звучит» и «запланирован, но снят» — суть
 * проверки пары START/END.
 *
 * Смоук проверяет ТОЛЬКО фронты, порядок и тайминги (SUMWOLF-201): гварда
 * src/audio здесь нет (SUMWOLF-200).
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { leadOf } from '../lib/lead.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Корень репозитория. */
export const ROOT = resolve(HERE, '../..');
/** Сборка бандла — рабочая папка tmp (в git не коммитится). */
export const OUT = resolve(ROOT, 'tmp', 'audio-smoke');
const ENTRY = resolve(HERE, 'entry.ts');
mkdirSync(OUT, { recursive: true });

/**
 * Собрать бандл точки сборки (entry.ts) и загрузить его. Имя — свой подкаталог
 * tmp/audio-smoke: сборка очищает каталог целиком, общий каталог стирал бы
 * чужие артефакты (см. tests/render/fx/lib.mjs, SUMWOLF-100).
 */
export async function loadBundle(name) {
  const outDir = resolve(OUT, `out-${name}`);
  mkdirSync(outDir, { recursive: true });
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      // Один файл без чанков: карты Рейдов грузятся динамическим import(), и
      // без этой опции бандл распадается на chunk-*.js — инлайн-стенд
      // (браузерный смоук ритм-секции) оставался бы с 404 на импортах.
      rollupOptions: { output: { codeSplitting: false } },
      lib: { entry: ENTRY, formats: ['es'], fileName: () => 'bundle.mjs' },
    },
  });
  return import(pathToFileURL(resolve(outDir, 'bundle.mjs')).href);
}

class Param {
  constructor(v = 0) { this.value = v; this.ev = []; }
  setValueAtTime(v, t) { this.ev.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v, t) { this.ev.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.ev.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, c) { this.ev.push(['tgt', v, t, c]); return this; }
  cancelScheduledValues(t) { this.ev.push(['cancel', t]); return this; }
}
class FNode {
  constructor(ctx) { this.context = ctx; this.disconnected = 0; }
  connect(dst) { return dst; }
  disconnect() { this.disconnected++; }
}

/**
 * Recording-mock AudioContext. Ставится в globalThis ДО создания AudioEngine:
 * движок делает `new AudioContext()` один раз на экземпляр, каждый смоук-сцен
 * получает свой контекст и свою историю источников. `loop`-источники (эмбиент)
 * смоук не читает — фронт перезарядки играется разово.
 *
 * Панорамирование и дистанция (SUMWOLF-154) проверяются по состоянию графа:
 * createStereoPanner держит `pan` (−1..1), createGain — огибающую слоя, чей
 * пик (`linearRampToValueAtTime`) равен layer.gain × distanceGain(dist) ×
 * intensity. На слой приходится ровно один источник, один gain и один panner,
 * все трое — на одном индексе кадра.
 */
export class RecordingCtx {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.state = 'running';
    this.destination = new FNode();
    /** Все источники по порядку создания, включая loop. */
    this.sources = [];
    /**
     * Gain- и StereoPanner-узлы в порядке создания (SUMWOLF-154): место звука
     * (панорама и дистанция) проверяется по состоянию графа — у слоя спецификации
     * источник, gain-огибающая и panner стоят на одном индексе кадра.
     */
    this.gains = [];
    this.panners = [];
    /** Фильтры в порядке создания — пины слоёв эмбиента (SUMWOLF-377). */
    this.filters = [];
    /**
     * Сатурации партий в порядке создания (SUMWOLF-382): пин «шейперы на
     * партиях ритм-секции, dispose размыкает» читает кривую (.curve) и счёт.
     */
    this.shapers = [];
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createGain() { const n = new FNode(this); n.gain = new Param(1); this.gains.push(n); return n; }
  createDynamicsCompressor() {
    const n = new FNode(this);
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param();
    return n;
  }
  createBiquadFilter() {
    const n = new FNode(this);
    n.type = 'lowpass';
    n.Q = new Param(1);
    n.frequency = new Param(350);
    this.filters.push(n);
    return n;
  }
  /** WaveShaper сатурации партий (SUMWOLF-382): кривая записывается — пин
   * «мягкая сатурация на кике/басе/гитаре» читает её из состояния графа. */
  createWaveShaper() {
    const n = new FNode(this);
    n.curve = null;
    this.shapers.push(n);
    return n;
  }
  /** PeriodicWave ритм-секции: real/imag записываются — пины фаз читают спектр. */
  createPeriodicWave(real, imag, options) {
    return { real, imag, disableNormalization: options?.disableNormalization === true };
  }
  createStereoPanner() { const n = new FNode(this); n.pan = new Param(0); this.panners.push(n); return n; }
  createBuffer(ch, len, rate) {
    const d = new Float32Array(len);
    return { getChannelData: () => d, length: len, duration: len / rate, sampleRate: rate };
  }
  mk(kind) {
    const rec = { kind, wave: 'sine', f0: null, start: null, stop: null, stops: [], disconnected: 0, loop: false, periodicWave: null };
    const p = new Param(440);
    p.setValueAtTime = (v) => { if (rec.f0 === null) rec.f0 = v; return p; };
    const detune = new Param(0);
    const rate = new Param(1);
    // Ссылки на AudioParam и в записи-истории (SUMWOLF-377): пины слоёв эмбиента
    // читают ход частот/скоростей по тем же объектам, что sigOf — добавка,
    // прежние смоуки формы rec не касаются.
    rec.frequency = p;
    rec.detune = detune;
    rec.playbackRate = rate;
    class Src extends FNode {
      constructor() {
        super();
        this.frequency = p;
        this.detune = detune;
        this.playbackRate = rate;
        this.buffer = null;
        this.onended = null;
      }
      get type() { return rec.wave; }
      set type(v) { rec.wave = v; }
      get loop() { return rec.loop; }
      set loop(v) { rec.loop = v; }
      setPeriodicWave(w) { rec.periodicWave = w; }
      start(when = 0) { rec.start = when; }
      stop(when = 0) { rec.stop = when; rec.stops.push(when); }
      disconnect() { rec.disconnected++; }
    }
    this.sources.push(rec);
    return new Src();
  }
  createOscillator() { return this.mk('osc'); }
  createBufferSource() { return this.mk('noise'); }
}

/** Аудио-контекст движка без браузера. Вызвать до первого new AudioEngine(). */
export function installRecordingCtx() {
  globalThis.AudioContext = RecordingCtx;
}

/** Шаг сима, мс: снапшот движку уходит раз в тик. */
export const DT = 1000 / 60;
/** Нейтральное место: параметры, с которыми движок играет спецификации. */
export const PARAMS = { pan: 0, dist: 0, intensity: 1 };

export const r3 = (x) => Math.round(x * 1000) / 1000;

/** Ведущий снапшота — общий хелпер смоуков (players[leadPlayerId], ADR-0007 п. 4). */
export { leadOf };

/** Сигнатура источника-записи: вид/волна, длительность по плановому stop(), f0. */
export const sigOf = (s) =>
  `${s.kind}${s.wave !== 'sine' ? '/' + s.wave : ''}:${r3((s.stops[0] ?? s.stop) - s.start - 0.04)}${s.kind === 'osc' && s.f0 !== null ? '@' + s.f0 : ''}`;

/** Сигнатура слоя спецификации — тот же формат, что у источника. */
export const sigOfLayer = (l) =>
  `${l.kind === 'tone' ? 'osc' : 'noise'}${l.wave && l.wave !== 'sine' ? '/' + l.wave : ''}:${r3(l.dur)}${l.kind === 'tone' ? '@' + l.f0 : ''}`;

/** Сигнатура спецификации — список сигнатур слоёв. */
export const specSig = (spec) => spec.map(sigOfLayer);

/**
 * Вхождения спецификации в потоке источников: подряд идущие слои с теми же
 * сигнатурами. Возвращает группу (ссылки на записи), время старта группы
 * (минимальный start) и конец (плановый stop − 0.04 у последнего слоя).
 */
export function findSpec(srcs, sig) {
  const out = [];
  for (let i = 0; i + sig.length <= srcs.length; i++) {
    let ok = true;
    for (let k = 0; k < sig.length; k++) {
      if (sigOf(srcs[i + k]) !== sig[k]) { ok = false; break; }
    }
    if (!ok) continue;
    const group = srcs.slice(i, i + sig.length);
    out.push({ at: Math.min(...group.map((s) => s.start)), end: Math.max(...group.map((s) => (s.stops[0] ?? s.stop) - 0.04)), group });
    i += sig.length - 1;
  }
  return out;
}

/**
 * Прогон сцены: настоящий Sim + настоящий AudioEngine на recording-mock.
 * `script(sim, i, snapBefore, st)` зовётся каждый тик ДО sim.update; каждый
 * снапшот уходит в engine.onSnapshot, часы двигаются на тик (i + 1) / 60.
 * `repeatFrames` — тот же снапшот в движок дважды (повторный разбор тика).
 * Возвращает по тику: время, боеприпас, ствол, Схема, фронт перезарядки,
 * события тика и НОВЫЕ разовые источники этого разбора.
 */
export function run(m, classId, script, maxTicks = 900, repeatFrames = false) {
  const engine = new m.AudioEngine();
  engine.init();
  engine.beginRaid();
  const ctx = engine.ctx;
  const sim = new m.Sim(20261126, m.createRaidMap(), classId);
  const log = [];
  const st = {};
  for (let i = 0; i < maxTicks; i++) {
    script(sim, i, sim.getSnapshot(), st);
    sim.update(DT);
    const snap = sim.getSnapshot();
    ctx.currentTime = (i + 1) / 60;
    const before = ctx.sources.length;
    engine.onSnapshot(snap);
    if (repeatFrames) engine.onSnapshot(snap); // тот же тик разобран дважды
    log.push({
      i,
      tick: snap.tick,
      now: ctx.currentTime,
      ammo: leadOf(snap).ammo,
      heat: leadOf(snap).resource,
      weapon: leadOf(snap).weaponId,
      scheme: leadOf(snap).schemeId,
      rp: leadOf(snap).reloadProgress,
      jam: leadOf(snap).perseusJammed,
      events: snap.events.filter((e) => e.tick === snap.tick).map((e) => e.kind),
      srcs: ctx.sources.slice(before).filter((s) => !s.loop),
    });
  }
  engine.dispose();
  return log;
}

/** Все вхождения спецификации по прогону: тик, время старта, offset от now. */
export const collect = (log, sig) =>
  log.flatMap((rec) => findSpec(rec.srcs, sig).map((h) => ({ i: rec.i, now: rec.now, at: h.at, end: h.end, events: rec.events, group: h.group })));

const results = [];
export function check(ok, label, detail = '') {
  results.push({ ok, label });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
}
export const finish = () => {
  const failed = results.filter((r) => !r.ok);
  console.log(`Итог: ${results.length - failed.length}/${results.length} проверок пройдено.`);
  for (const f of failed) console.log(`  ПРОВАЛЕНО: ${f.label}`);
  process.exitCode = failed.length ? 1 : 0;
};
