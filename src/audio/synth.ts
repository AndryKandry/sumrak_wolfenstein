/**
 * Примитивы процедурного звука (ADR-0003): осцилляторы, шум, фильтры,
 * огибающие, бюджет голосов. Внешних аудиофайлов и CDN нет — только синтез.
 *
 * КАК УСТРОЕНО: звук — декларативная спецификация (SoundSpec — плоские данные:
 * слои-осцилляторы и слои-шум с ходом частоты и огибающей). Спецификации ЧИСТЫЕ:
 * тот же вход — та же спецификация, детерминизм проверяется в Node без
 * AudioContext (ADR-0003 «генераторы детерминированы»). В браузере спецификацию
 * исполняет renderSpec — единственное место, где рождаются узлы WebAudio.
 *
 * Шум — чистая функция хеша от индекса отсчёта и соли: без Math.random и без
 * состояния, как `noise(x, y, salt)` текстур (ADR-0003). Буфер создаётся один
 * и переиспользуется всеми голосами и эмбиентом.
 *
 * МОУШН (DESIGN §5): огибающие короткие и ступенчатые, без пружин — атака
 * доли миллисекунд, спад экспонентой до нуля.
 */

/** Параметры места звука — считает точка сборки кадра (двигатель) из снапшота. */
export interface SoundParams {
  /** Стерео-панорама −1..1 (влево..вправо), 0 — впереди оперативника. */
  readonly pan: number;
  /** Дистанция до источника, клетки; 0 — сам оперативник. */
  readonly dist: number;
  /** Сила: 1 — норма; больше — громче и плотнее (сумма урона, очередь). */
  readonly intensity: number;
}

/** Без места: то, что звучит «в голове» оперативника (ui, подбор, урон). */
export const NEUTRAL: SoundParams = { pan: 0, dist: 0, intensity: 1 };

/** Один слой звука: тон или шум с ходом частоты, фильтром и огибающей. */
export interface SoundLayer {
  /** 'tone' — осциллятор формы `wave`; 'noise' — буфер шума через фильтр. */
  readonly kind: 'tone' | 'noise';
  /** Длительность слоя, с. */
  readonly dur: number;
  /** Пик громкости слоя 0..1 (до дистанции, панорамы и мастера). */
  readonly gain: number;
  /** Задержка старта, с; слои одной спецификации играют поверх друг друга. */
  readonly delay?: number;
  /** Атака, с (по умолчанию 4 мс); остальная длительность — спад. */
  readonly attack?: number;
  /** Для 'tone': форма волны (по умолчанию 'sine'). */
  readonly wave?: OscillatorType;
  /** Начальная частота, Гц. */
  readonly f0: number;
  /** Конечная частота, Гц; нет — без скольжения. */
  readonly f1?: number;
  /** Расстройка тона, центы (толщина звука). */
  readonly detune?: number;
  /** Скорость чтения буфера шума (по умолчанию 1). */
  readonly rate?: number;
  /** Тип фильтра (по умолчанию у шума 'bandpass', у тона фильтра нет). */
  readonly filterType?: BiquadFilterType;
  /** Частота фильтра, Гц, и её конец для хода. */
  readonly filterF0?: number;
  readonly filterF1?: number;
  /** Добротность фильтра (по умолчанию 1). */
  readonly filterQ?: number;
}

/** Спецификация звука — данные, исполняются одним вызовом renderSpec. */
export type SoundSpec = readonly SoundLayer[];

/**
 * Хвост спецификации, с: конец последнего слоя (delay + dur). Читатель
 * дорожек решает по нему, когда зазвучит СЛЕДУЮЩИЙ звук — например, клик
 * перезарядки, начавшейся тем же тиком sim, что выстрел (SUMWOLF-196).
 * Чистая функция от данных: смоук проверяет детерминизм.
 */
export function specTailSec(spec: SoundSpec): number {
  let tail = 0;
  for (const layer of spec) {
    const end = (layer.delay ?? 0) + layer.dur;
    if (end > tail) tail = end;
  }
  return tail;
}

/**
 * Шум — целочисленное перемешивание, без состояния (ADR-0003). Возвращает
 * −1..1. `salt` — константа места вызова: разводит буферы разного назначения.
 */
export function noiseSample(index: number, salt: number): number {
  let x = Math.imul(index | 0, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return ((x >>> 0) / 4294967296) * 2 - 1;
}

/** Соль общего буфера шума: один на движок — голоса, эмбиент, ui. */
const NOISE_SALT = 0x575246; // 'WRF'

/**
 * Общий буфер белого шума, секунды = `seconds`. Один на AudioContext:
 * голоса читают его через свои фильтры и скорости. Хвост сшит с началом
 * коротким кроссфейдом — луп эмбиента без щелчка.
 */
export function createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  fillNoiseBuffer(data, NOISE_SALT);
  const fade = Math.min(2048, length >> 3);
  const tail = length - fade;
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    const head = data[i] ?? 0;
    data[tail + i] = (data[tail + i] ?? 0) * (1 - k) + head * k;
  }
  return buffer;
}

/** Заполнить буфер шумом — чистая функция, детерминизм смоуком. */
export function fillNoiseBuffer(data: Float32Array, salt: number): void {
  for (let i = 0; i < data.length; i++) data[i] = noiseSample(i, salt);
}

/** Громкость по дистанции: 1 в упор, к 0,12 на далёких клетках. */
export function distanceGain(dist: number): number {
  return Math.max(0.12, 1 / (1 + Math.max(0, dist) * 0.35));
}

/** Ограничить панораму и силу — границы контракта SoundParams. */
export function clampUnit(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** Слой × место: что реально пойдёт в мастер. */
function layerGain(layer: SoundLayer, params: SoundParams): number {
  const intensity = clampUnit(params.intensity, 0.25, 1.8);
  return layer.gain * distanceGain(params.dist) * intensity;
}

/** Бюджет одновременных голосов (SUMWOLF-12): без выделения памяти и таймеров. */
export class VoiceBudget {
  private readonly deadlines: Float64Array;
  private head = 0;
  private count = 0;

  constructor(readonly max: number) {
    this.deadlines = new Float64Array(max);
  }

  /** Занять голос до `untilSec`; свободных нет — снять самый старый (steal). */
  tryTake(untilSec: number): boolean {
    if (this.count >= this.max) {
      this.head = (this.head + 1) % this.max;
      this.count--;
    }
    const slot = (this.head + this.count) % this.max;
    this.deadlines[slot] = untilSec;
    this.count++;
    return true;
  }

  /** Отпустить голоса, чей срок вышел; зовётся перед каждой спецификацией. */
  reclaim(nowSec: number): void {
    while (this.count > 0 && this.deadlines[this.head]! <= nowSec) {
      this.head = (this.head + 1) % this.max;
      this.count--;
    }
  }

  /** Сколько голосов занято — для смоука и диагностики. */
  get used(): number {
    return this.count;
  }
}

/** Всё, что нужно renderSpec: контекст, мастер, общий шум, бюджет голосов. */
export interface SynthEnv {
  readonly ctx: AudioContext;
  readonly dest: AudioNode;
  readonly noise: AudioBuffer;
  readonly voices: VoiceBudget;
}

/**
 * Захват исполненной спецификации — для отмены запланированного в будущее
 * старта (SUMWOLF-196: снятая раньше старта перезарядка не должна звучать).
 * Объект переиспользуется: renderSpec пишет в него поверх, аллокаций на звук
 * нет. Пустой список — источников спецификация не создала (все слои мимо
 * бюджета) либо захвата не было.
 */
export interface ScheduledSpec {
  /** Абсолютное AudioContext-время начала спецификации (now + offsetSec), с; слои с delay стартуют позже. */
  atSec: number;
  /**
   * Источники спецификации. stop() ДО времени старта не даёт источнику
   * прозвучать, disconnect() размыкает его из цепи — уже звучащий источник
   * так гасить нельзя.
   */
  sources: AudioScheduledSourceNode[];
  /**
   * Метка назначения (опционально; плеер Фраз помечает голос/партию для пинов
   * смоука — вместо expando-поля на нативном AudioScheduledSourceNode,
   * ревью волны D NIT).
   */
  tag?: string;
}

/**
 * Исполнить спецификацию: слои в узлы WebAudio. Единственный место аллокаций
 * узлов — по одному набору на слой, без пула: WebAudio не позволяет
 * переигрывать узел, экономия — в общем буфере шума и отсутствии таймеров.
 * Перегруз по голосам не роняет ничего: лишний слой молча пропадает.
 *
 * `offsetSec` — сдвиг старта всей спецификации от текущего AudioContext-времени
 * (`start(when)`): звук, который обязан прозвучать ПОСЛЕ другого (клик
 * перезарядки за хвостом выстрела, SUMWOLF-196), планируется в будущее сразу,
 * без таймеров DOM. Часы — только AudioContext.
 *
 * `capture` — куда записать источники (обычно не передаётся: захват нужен
 * только звуку, который можно отменить до старта).
 */
export function renderSpec(
  env: SynthEnv,
  spec: SoundSpec,
  params: SoundParams,
  offsetSec = 0,
  capture?: ScheduledSpec,
): void {
  const now = env.ctx.currentTime;
  env.voices.reclaim(now);
  const at = now + Math.max(0, offsetSec);
  if (capture !== undefined) {
    capture.atSec = at;
    capture.sources.length = 0;
  }
  for (const layer of spec) {
    if (layer.dur <= 0 || layer.gain <= 0) continue;
    const start = at + Math.max(0, layer.delay ?? 0);
    const peak = layerGain(layer, params);
    if (!env.voices.tryTake(start + layer.dur + 0.05)) continue;

    const source = layer.kind === 'tone' ? env.ctx.createOscillator() : env.ctx.createBufferSource();
    if (layer.kind === 'tone') {
      const osc = source as OscillatorNode;
      osc.type = layer.wave ?? 'sine';
      osc.frequency.setValueAtTime(Math.max(1, layer.f0), start);
      if (layer.f1 !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, layer.f1), start + layer.dur);
      }
      if (layer.detune !== undefined) osc.detune.setValueAtTime(layer.detune, start);
    } else {
      const src = source as AudioBufferSourceNode;
      src.buffer = env.noise;
      src.playbackRate.value = layer.rate ?? 1;
    }

    let node: AudioNode = source;
    const filterType = layer.filterType ?? (layer.kind === 'noise' ? 'bandpass' : undefined);
    if (filterType !== undefined) {
      const filter = env.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = layer.filterQ ?? 1;
      const f0 = Math.max(10, layer.filterF0 ?? layer.f0);
      filter.frequency.setValueAtTime(f0, start);
      if (layer.filterF1 !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(10, layer.filterF1), start + layer.dur);
      }
      node.connect(filter);
      node = filter;
    }

    const amp = env.ctx.createGain();
    amp.gain.value = 0.0001;
    const attack = Math.min(layer.attack ?? 0.004, layer.dur * 0.5);
    amp.gain.linearRampToValueAtTime(peak, start + attack);
    amp.gain.exponentialRampToValueAtTime(0.0008, start + layer.dur);
    amp.gain.linearRampToValueAtTime(0, start + layer.dur + 0.02);
    node.connect(amp);

    const out = routePanned(env.ctx, amp, clampUnit(params.pan, -1, 1));
    out.connect(env.dest);

    if (capture !== undefined) capture.sources.push(source);
    source.start(start);
    source.stop(start + layer.dur + 0.04);
    source.onended = () => {
      out.disconnect();
      amp.disconnect();
      node.disconnect();
    };
  }
}

/** Панорама: StereoPanner, где есть; иначе тихий фолбэк без исключений. */
function routePanned(ctx: AudioContext, input: AudioNode, pan: number): AudioNode {
  if (typeof ctx.createStereoPanner !== 'function') return input;
  const panner = ctx.createStereoPanner();
  panner.pan.value = pan;
  input.connect(panner);
  return panner;
}
