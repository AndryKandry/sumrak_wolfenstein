/**
 * ДСП-эмулятор подмножества WebAudio (tests/audio/audio-emulator.mjs):
 * headless-исполнение production-графов в Node — пробник уровней (tmp/audio-380)
 * и браузерный смоук ритм-секции без OfflineAudioContext (в Node 26 его нет —
 * проверено `typeof OfflineAudioContext === 'undefined'`). Production-код
 * (RaidAmbient, renderSpec) собирает свои графы на ЭТОМ контексте, рендер идёт
 * по отсчётам. Периодические волны (reopen 380) считаются по ФОРМУЛЕ СПЕКИ
 * x(φ) = Σ real[k]·cos(2πkφ) + imag[k]·sin(2πkφ) — радикс-2 FFT-таблица на
 * 8192 фаз; это та же математика, что и в браузере (при гармониках ≤ 1.9 кГц
 * Chromium не бандлимитит волну — форма совпадает бит в бит):
 *  - AudioParam: событийная автоматизация (setValueAtTime, linear/exponential
 *    ramp, setTargetAtTime по спеке — апериодическое приближение от значения
 *    на момент вызова) + сумма входов; ОТРИЦАТЕЛЬНЫЙ gain легален (инверсия
 *    фазы) — clamp убран (находка ревью 380: минус-глубина «тока» зажималась
 *    в ноль, слой выпадал из измерений);
 *  - OscillatorNode: sine/square/sawtooth/triangle по фазе (спека WebAudio),
 *    частота — AudioParam (LFO-темп бита интегрируется в фазу);
 *  - BufferSourceNode: луп настоящего createNoiseBuffer со скоростью чтения,
 *    линейной интерполяцией и honor start(when)/stop(when);
 *  - BiquadFilterNode: RBJ-биквад; bandpass — «constant skirt, peak gain = Q»,
 *    как в спеке; частота/Q — AudioParam с LFO-входами;
 *  - GainNode: громкость = значение параметра (автоматизация + LFO-входы).
 * DynamicsCompressorNode НЕ эмулируется: probe.mjs измеряет пик до
 * предохранителя и долю времени выше порога −3 дБ, а для SFX-лимитера делает
 * статическую модель пика (порог/ratio/автоподъём) — этого достаточно для
 * пинов «пики < −2 дБFS на выходе» и «шаг впереди тука».
 * Абсолютные уровни — приближение Chromium (порядка ±0.5 дБ), сравнения
 * «до/после» и «слой против слоя» честные: симулятор один и тот же.
 */

const TAU = Math.PI * 2;

/**
 * AudioParam: событийная автоматизация + сумма входов (LFO и пр.). Прямое
 * присвоение .value (как делает production-код при сборке графа) задаёт
 * начальное значение.
 */
class EmuParam {
  constructor(v) {
    this.value0 = v; // начальное значение (до событий)
    this._value = v; // кэш последнего вычисленного — для eff() между шагами
    this.events = [];
    this.inputs = [];
  }
  get value() { return this._value; }
  set value(v) { this.value0 = v; this._value = v; }
  setValueAtTime(v, t) { this.events.push({ t, type: 'set', v }); return this; }
  linearRampToValueAtTime(v, t) { this.events.push({ t, type: 'lin', v }); return this; }
  exponentialRampToValueAtTime(v, t) { this.events.push({ t, type: 'exp', v }); return this; }
  setTargetAtTime(v, t, tau) { this.events.push({ t, type: 'tgt', v, tau: Math.max(1e-4, tau) }); return this; }
  cancelScheduledValues(t) { this.events = this.events.filter((e) => e.t < t); return this; }
  /** Шаг: значение автоматизации на времени t (без учёта входов). */
  step(t) { this._value = this.valueAt(t); }
  /** Эффективное значение: автоматизация + сумма выходов подключённых узлов. */
  eff() {
    let v = this._value;
    for (let i = 0; i < this.inputs.length; i++) v += this.inputs[i].out;
    return v;
  }
  /**
   * Ход параметра на времени t по списку событий (по возрастанию). Сегмент
   * события — от его t до следующего события (или t): set/lin/exp дают значение
   * на своём моменте, tgt продолжает приближаться к цели ПОСЛЕ своего старта.
   */
  valueAt(t) {
    let v = this.value0;
    let tLast = -1e9; // время, на которое актуально v (точка старта рампы)
    const n = this.events.length;
    for (let i = 0; i < n; i++) {
      const e = this.events[i];
      const nextT = i + 1 < n ? this.events[i + 1].t : Infinity;
      const segEnd = Math.min(t, nextT); // до какого времени действует этот сегмент
      if (e.t >= t) {
        // Событие в будущем (или на границе): до e.t действует текущее значение;
        // lin/exp к нему — рампа, частично прошедшая от tLast до t.
        if (e.type === 'lin') return v + (e.v - v) * Math.min(1, (t - tLast) / Math.max(1e-9, e.t - tLast));
        if (e.type === 'exp') {
          if (v <= 1e-9) return e.v;
          return v * Math.pow(e.v / v, Math.min(1, (t - tLast) / Math.max(1e-9, e.t - tLast)));
        }
        return v; // set/tgt: прежнее значение до наступления события
      }
      // Событие наступило: значение на его моменте.
      let vAtE;
      if (e.type === 'set') vAtE = e.v;
      else if (e.type === 'lin') vAtE = v + (e.v - v) * Math.min(1, (e.t - tLast) / Math.max(1e-9, e.t - tLast));
      else if (e.type === 'exp') {
        vAtE = v <= 1e-9 ? e.v : v * Math.pow(e.v / v, Math.min(1, (e.t - tLast) / Math.max(1e-9, e.t - tLast)));
      } else {
        vAtE = v; // tgt на собственном старте — значение ещё прежнее
      }
      // tgt тянется после старта: интегрируем от e.t до конца сегмента.
      if (e.type === 'tgt' && segEnd > e.t) {
        vAtE = e.v + (vAtE - e.v) * Math.exp(-(segEnd - e.t) / e.tau);
      }
      v = vAtE;
      tLast = e.type === 'tgt' ? Math.min(segEnd, t) : e.t;
    }
    return v;
  }
}

/** Базовый узел: сигнальные входы, AudioParam'ы, выход, honor start/stop. */
class EmuNode {
  constructor(ctx) {
    this.ctx = ctx;
    this.context = ctx; // как у настоящих узлов: RaidAmbient.apply читает master.context
    this.inputs = [];
    this.params = [];
    this.out = 0;
    this.targets = [];
    this.disconnected = 0;
    this.started = false;
    this.startAt = Infinity;
    this.stopAt = Infinity;
    this.stops = 0;
    this.loop = false;
    this.type = 'sine';
    this.kind = '';
    this.detune = ctx.newParam(0);
    this.playbackRate = ctx.newParam(1);
    this.frequency = ctx.newParam(440);
    this.gain = ctx.newParam(1);
    this.Q = ctx.newParam(1);
    // Регистрация параметров узла: по ним идёт шаг автоматизации (ctx.render)
    // и обход топологического порядка (входы LFO в параметры — зависимости).
    this.params.push(this.detune, this.playbackRate, this.frequency, this.gain, this.Q);
    // Состояние биквада и кэш коэффициентов (у статичных фильтров частота/Q
    // не меняются — коэффициенты считаются один раз).
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.cf = -1; this.cq = -1; this.c0 = 1; this.c1 = 0; this.c2 = 0; this.c3 = 0; this.c4 = 0;
    this.phase = 0;
    this.pos = 0;
    this.data = null;
  }
  connect(dst) {
    if (dst instanceof EmuParam) { dst.inputs.push(this); this.targets.push({ p: dst }); }
    else { dst.inputs.push(this); this.targets.push({ n: dst }); }
    return dst;
  }
  disconnect() {
    this.disconnected++;
    for (const t of this.targets) {
      const list = t.p !== undefined ? t.p.inputs : t.n.inputs;
      const k = list.indexOf(this);
      if (k >= 0) list.splice(k, 1);
    }
    this.targets.length = 0;
  }
  signal() {
    let s = 0;
    for (let i = 0; i < this.inputs.length; i++) s += this.inputs[i].out;
    return s;
  }
  start(when = 0) {
    this.started = true;
    this.startAt = Math.min(this.startAt, when);
  }
  stop(when = 0) { this.stops++; this.stopAt = Math.min(this.stopAt, when); }
  /** Узел активен на времени t: старт наступил, stop ещё нет. */
  active(t) { return this.started && t >= this.startAt && t < this.stopAt; }
  render() { this.out = 0; }
}

/** Терминальный узел: сумма входов (аналог ctx.destination). */
class Sink extends EmuNode {
  render() { this.out = this.signal(); }
}

class GainEmu extends EmuNode {
  constructor(ctx) { super(ctx); this.kind = 'gain'; }
  render() {
    // Отрицательный gain легален (инверсия фазы) — без clamp: минус-глубина
    // LFO «тока» живёт именно на нём.
    this.out = this.signal() * this.gain.eff();
  }
}

class OscEmu extends EmuNode {
  constructor(ctx) {
    super(ctx);
    this.kind = 'osc';
    this.periodic = null;
    this.table = null;
  }
  /** createPeriodicWave: спектр запоминается, таблица формы строится лениво. */
  setPeriodicWave(spec) {
    this.periodic = spec;
    this.table = null;
  }
  /**
   * Таблица формы: x[n] = Σ real[k]·cos(2πkn/M) + imag[k]·sin(2πkn/M) —
   * формула спеки PeriodicWave в M=8192 фаз. Через FFT: Re(FFT(real + i·imag))
   * даёт ровно эту сумму (вывод — прямое преобразование конъюгированной пары).
   */
  buildTable() {
    const M = 8192;
    const spec = this.periodic;
    const re = new Float64Array(M);
    const im = new Float64Array(M);
    const kMax = Math.min(spec.real.length, spec.imag.length, M);
    for (let k = 0; k < kMax; k++) {
      re[k] = spec.real[k] ?? 0;
      im[k] = spec.imag[k] ?? 0;
    }
    fftInPlace(re, im, -1);
    const table = new Float32Array(M);
    for (let n = 0; n < M; n++) table[n] = re[n];
    return table;
  }
  render(sr, dt, t) {
    if (!this.active(t)) { this.out = 0; return; }
    const f = Math.max(0, this.frequency.eff());
    this.phase = (this.phase + f * dt) % 1;
    const p = this.phase;
    if (this.periodic !== null) {
      const table = this.table ?? (this.table = this.buildTable());
      const pos = p * table.length;
      const i0 = Math.floor(pos);
      const fr = pos - i0;
      const a = table[i0] ?? 0;
      const b = table[i0 + 1 >= table.length ? 0 : i0 + 1] ?? 0;
      this.out = a + (b - a) * fr;
      return;
    }
    const w = this.type;
    this.out = w === 'sine' ? Math.sin(p * TAU)
      : w === 'square' ? (p < 0.5 ? 1 : -1)
      : w === 'sawtooth' ? (2 * p - 1)
      : 4 * Math.abs(p - 0.5) - 1; // triangle
  }
}

class BufferEmu extends EmuNode {
  constructor(ctx) { super(ctx); this.kind = 'noise'; }
  render(sr, dt, t) {
    const buf = this.buffer;
    // Ревью волны D: буфер у производственных источников назначается при сборке
    // графа (ambient.ts:245, synth.ts:250) — до первого render; guard также
    // держит undefined (источник без buffer не уронит рендер, даст тишину).
    if (!buf || !this.active(t)) { this.out = 0; return; }
    const data = this.data ?? (this.data = buf.getChannelData(0));
    const rate = Math.max(0, this.playbackRate.eff());
    this.pos += rate * sr * dt;
    const len = buf.length;
    let i = this.pos % len;
    if (i < 0) i += len;
    const i0 = Math.floor(i);
    const fr = i - i0;
    const a = data[i0] ?? 0;
    const b = data[i0 + 1 >= len ? 0 : i0 + 1] ?? 0;
    this.out = a + (b - a) * fr;
  }
}

/**
 * WaveShaper ритм-секции: кривая — таблица значений, вход ∈ [−1, 1] мапится в
 * неё с линейной интерполяцией (спека); без кривой — копия входа.
 */
class ShaperEmu extends EmuNode {
  constructor(ctx) { super(ctx); this.kind = 'shaper'; }
  render() {
    const c = this.curve;
    const x = this.signal();
    if (c === null || c === undefined || c.length === 0) { this.out = x; return; }
    const u = Math.max(-1, Math.min(1, x));
    const pos = (u + 1) * 0.5 * (c.length - 1);
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const a = c[i0] ?? 0;
    const b = c[i0 + 1] ?? a;
    this.out = a + (b - a) * fr;
  }
}

class BiquadEmu extends EmuNode {
  constructor(ctx) { super(ctx); this.kind = 'filter'; }
  render(sr) {
    const f = Math.max(10, this.frequency.eff());
    const q = Math.max(1e-3, this.Q.eff());
    if (f !== this.cf || q !== this.cq) {
      const w = (TAU * f) / sr;
      const cw = Math.cos(w);
      const sw = Math.sin(w);
      const al = sw / (2 * q);
      let b0, b1, b2, a0, a1, a2;
      if (this.type === 'lowpass') {
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al;
      } else if (this.type === 'bandpass') {
        // Спека WebAudio: bandpass — constant skirt gain, peak gain = Q.
        b0 = sw / 2; b1 = 0; b2 = -sw / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al;
      } else if (this.type === 'highpass') {
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al;
      } else {
        b0 = 1; b1 = 0; b2 = 0; a0 = 1; a1 = 0; a2 = 0;
      }
      this.c0 = b0 / a0; this.c1 = b1 / a0; this.c2 = b2 / a0;
      this.c3 = a1 / a0; this.c4 = a2 / a0;
      this.cf = f; this.cq = q;
    }
    const x = this.signal();
    const y = this.c0 * x + this.c1 * this.x1 + this.c2 * this.x2 - this.c3 * this.y1 - this.c4 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    this.out = y;
  }
}

/**
 * Контекст-эмулятор: те же фабрики, что у AudioContext, и поотсчётный рендер
 * всего графа (топологический порядок от destination; графы эмбиента и SFX
 * ацикличны).
 */
export class EmuCtx {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.currentTime = 0;
    this.destination = new Sink(this);
    this.created = [];
    this._dt = 1 / sampleRate;
  }
  newParam(v) {
    const p = new EmuParam(v);
    p.sr = this.sampleRate;
    return p;
  }
  createGain() { const n = new GainEmu(this); this.created.push(n); return n; }
  createOscillator() { const n = new OscEmu(this); this.created.push(n); return n; }
  createBufferSource() { const n = new BufferEmu(this); this.created.push(n); return n; }
  createBiquadFilter() { const n = new BiquadEmu(this); this.created.push(n); return n; }
  /** createPeriodicWave: форма детерминирована спекой (disableNormalization — как зовёт production). */
  createPeriodicWave(real, imag, options) {
    return { real, imag, disableNormalization: options?.disableNormalization === true };
  }
  createWaveShaper() { const n = new ShaperEmu(this); this.created.push(n); return n; }
  /** Аналог ctx.createBuffer: данные живут в замыкании getChannelData. */
  createBuffer(ch, len, rate) {
    const datas = [];
    for (let c = 0; c < ch; c++) datas.push(new Float32Array(len));
    return { length: len, sampleRate: rate, getChannelData: (c) => datas[c] };
  }
  /**
   * Рендер `seconds` секунд, моно (StereoPanner в эмбиент-графе нет; renderSpec
   * сам фолбэчится на моно, когда createStereoPanner нет). Возвращает Float32Array.
   */
  render(seconds) {
    // Продолжение от this.currentTime (не сброс в 0): плеер Фраз и смоуки
    // кадрового входа зовут render пофреймово — время должно течь монотонно.
    const order = topo(this.destination);
    const dt = this._dt;
    const t0 = this.currentTime;
    const N = Math.round(seconds * this.sampleRate);
    const out = new Float32Array(N);
    for (let n = 0; n < N; n++) {
      const t = t0 + n * dt;
      for (let k = 0; k < order.length; k++) {
        const node = order[k];
        const ps = node.params;
        for (let j = 0; j < ps.length; j++) ps[j].step(t);
        node.render(this.sampleRate, dt, t);
      }
      out[n] = this.destination.out;
      this.currentTime = t + dt;
    }
    return out;
  }
}

/**
 * Радикс-2 FFT на месте; sign = −1 — прямое (e^{−i}), +1 — обратное
 * (e^{+i}). Длина — степень двойки. Для таблицы периодической волны хватает
 * прямого с парой (real, imag) как комплексным сигналом: Re(FFT) даёт
 * Σ real·cos + imag·sin при любом знаке экспоненты — см. buildTable.
 */
function fftInPlace(re, im, sign) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (bit & j) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const vr = re[b] * cwr - im[b] * cwi;
        const vi = re[b] * cwi + im[b] * cwr;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
}

/** Топологический порядок: зависимости — сигнальные входы и входы параметров. */
function topo(sink) {
  const order = [];
  const seen = new Set();
  const visit = (node) => {
    if (seen.has(node)) return;
    seen.add(node);
    for (let i = 0; i < node.inputs.length; i++) visit(node.inputs[i]);
    for (const p of node.params) {
      for (let i = 0; i < p.inputs.length; i++) visit(p.inputs[i]);
    }
    order.push(node);
  };
  visit(sink);
  return order;
}
