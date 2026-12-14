/**
 * Эмбиент-микшер Рейда (ADR-0003, SUMWOLF-377; reopen SUMWOLF-380 «fatboy
 * slim»): постоянные слои — «Рейд» (пресет настроения Рейда по ключу
 * RAID_MAPS: дрон, поверхность — постель), «Ритм» (big beat: кик на сильную
 * долю, бас-грув «доля-пауза-доля», кик-клик; в бою быстрее и громче —
 * накал ведёт движок), «Зона» (глубина местоположения), «Пелена»
 * (Деградация Таймера) и «Враг» (аггро рядом). Параметры слоёв — чистые
 * таблицы mood-presets.ts.
 *
 * БЕЗ РЕСТАРТОВ (SUMWOLF-376/377): источники стартуют один раз в start() и
 * живут весь Рейд; каждый переход — кроссфейд setTargetAtTime (темп бита —
 * ход частоты пилы, тоже без рестарта). Шаги и прочие разовые звуки идут
 * отдельной SFX-шиной (engine.ts) и слоёв не касаются: смена зоны/этапа/
 * накала — фронты полей снапшота, не события шагов. Пресет задаётся ДО
 * start() (beginRaid) и живёт весь Рейд — смена настроения только через
 * dispose() и сборку нового графа на границе Рейда.
 *
 * Без таймеров и слушателей; в горячем пути кадра — только гейтованные
 * setTargetAtTime (движок зовёт сеттеры лишь при изменении), аллокаций нет.
 * Рейд не идёт (пауза, экран исхода) — вся шина уходит в тишину фейдом.
 */

import type { RaidStage } from '../sim/types';
import {
  BEAT,
  COMBAT,
  DEPTH_SETUP,
  DEPTH_OUTSIDE,
  DEFAULT_MOOD_ID,
  MOODS,
  PELENA,
  STAGE_TRIM,
  type MoodPreset,
  type RaidMoodId,
} from './mood-presets';
import type { SynthEnv } from './synth';

/** LFO-пара: осциллятор (его частота — темп) и узел глубины на параметре. */
interface LfoPair {
  readonly osc: OscillatorNode;
  readonly depth: GainNode;
}

/**
 * Кривая ударной огибающей (reopen SUMWOLF-380): вход — фаза цикла φ
 * осциллятора-огибающей ∈ [0, 1) (последняя точка не дублирует φ=0 следующего
 * цикла — i/points), удар на φ = hitAt: атака attackShare цикла (≈3 мс),
 * перкуссионный спад ² степени за decayShare цикла, дальше — тишина до конца
 * цикла. Амплитуда = gain × форма; кривая идёт в ОДПФ (beatSpectrum) →
 * createPeriodicWave.
 */
function hitCurve(points: number, gain: number, attackShare: number, decayShare: number, hitAt: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const xHit = i / points - hitAt; // время от удара, доли цикла
    if (xHit < 0 || xHit >= decayShare) continue; // до удара / после спада — тишина
    const decay = (1 - xHit / decayShare) * (1 - xHit / decayShare);
    curve[i] = gain * decay * Math.min(1, xHit / attackShare);
  }
  return curve;
}

/** Спектр периодической волны: real — косинусы ряда, imag — синусы, real[0] — DC. */
interface BeatWaveSpec {
  readonly real: Float32Array<ArrayBuffer>;
  readonly imag: Float32Array<ArrayBuffer>;
}

/**
 * ОДПФ кривой удара в спектр createPeriodicWave (ревью reopen: PeriodicWave
 * вместо WaveShaper поверх встроенной пилы). real[k] = a_k (косинусы),
 * imag[k] = b_k (синусы), real[0] = среднее (огибающая однополярная — несёт
 * DC). Радикс-2 FFT — сборка графа Рейда не виснет на прямом суммировании
 * гармоник; гармоник n/2−1 (без бина Найквиста): при темпах 1.0–1.9 Гц это
 * ≤ 1.9 кГц контента огибающей — браузер не бандлимитит волну (алиасинга нет).
 * Фаза и уровень совпадают с расчётом в пределах ~1 дБ (атака в браузере чуть
 * глаже — пик кика на 0.5–0.7 дБ ниже, безопасная сторона).
 */
function beatSpectrum(curve: Float32Array<ArrayBuffer>): BeatWaveSpec {
  const n = curve.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(curve);
  fftInPlace(re, im);
  const harmonics = (n >> 1) - 1;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  real[0] = (re[0] ?? 0) / n;
  for (let k = 1; k <= harmonics; k++) {
    real[k] = (2 * (re[k] ?? 0)) / n;
    imag[k] = -(2 * (im[k] ?? 0)) / n;
  }
  return { real, imag };
}

/** Радикс-2 FFT (прямое, e^{−iωt}) на месте; длина — степень двойки. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (bit & j) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = tr;
      const ti = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j;
        const b = a + half;
        const ar = re[a] ?? 0;
        const ai = im[a] ?? 0;
        const vr = (re[b] ?? 0) * cwr - (im[b] ?? 0) * cwi;
        const vi = (re[b] ?? 0) * cwi + (im[b] ?? 0) * cwr;
        re[b] = ar - vr;
        im[b] = ai - vi;
        re[a] = ar + vr;
        im[a] = ai + vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
}

/** Кривая падения частоты кика: 1 на старте удара (φ=0) → 0 за dropShare цикла. */
function dropCurve(points: number, dropShare: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = i / points;
    if (x >= dropShare) continue;
    const k = 1 - x / dropShare;
    curve[i] = k * Math.sqrt(k);
  }
  return curve;
}

/** Постоянная времени кроссфейда слоёв, с. */
const TAU_SEC = 0.6;
/** Фейд всей эмбиент-шины (вход/выход Рейда), с. */
const FADE_SEC = 1.2;
/** Поверхность и тьма читают общий буфер шума медленнее — гуще. */
const AIR_RATE = 0.5;
const DARK_RATE = 0.35;

export class RaidAmbient {
  /** Шина эмбиента: фейд активности, под ней — пять слоёв (Рейд, Ритм, Зона, Пелена, Враг). */
  private master: GainNode | null = null;
  // Слой «Рейд».
  private raidGain: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneLfo: LfoPair | null = null;
  private airFilter: BiquadFilterNode | null = null;
  private airLfo: LfoPair | null = null;
  // Слой «Ритм» (в составе «Рейда», reopen SUMWOLF-380): big beat — кик, бас,
  // кик-клик; периодические осцилляторы-огибающие (их частота — темп,
  // кроссфейд без рестарта) и общий трим накала боя.
  private readonly beatOscs: OscillatorNode[] = [];
  private bassEnvOsc: OscillatorNode | null = null;
  private beatTrim: GainNode | null = null;
  // Слой «Зона».
  private zoneSub: OscillatorNode | null = null;
  private zoneSubAmp: GainNode | null = null;
  private zoneAirFilter: BiquadFilterNode | null = null;
  private zoneAirAmp: GainNode | null = null;
  // Слой «Пелена».
  private pelenaA: OscillatorNode | null = null;
  private pelenaB: OscillatorNode | null = null;
  private pelenaAmp: GainNode | null = null;
  private pelenaDarkFilter: BiquadFilterNode | null = null;
  private pelenaDarkAmp: GainNode | null = null;
  // Слой «Враг».
  private combatOsc: OscillatorNode | null = null;
  private combatAmp: GainNode | null = null;
  private combatTrem: LfoPair | null = null;

  /** Все источники — стартуют один раз, гасятся в dispose. */
  private readonly sources: AudioScheduledSourceNode[] = [];
  /** Все узлы графа — disconnect в dispose, висящих ссылок не остаётся. */
  private readonly nodes: AudioNode[] = [];

  private preset: MoodPreset = MOODS[DEFAULT_MOOD_ID];
  private stage: RaidStage = 'hunt';
  /** Глубина зоны: индекс в MapSnapshot.zones, −1 — вне зон. */
  private depth = -1;
  /** Накал боя 0..1 (аггро рядом, engine). */
  private combat = 0;
  /** Деградация Таймера 0..1 (engine). */
  private degradation = 0;
  private active = false;

  /**
   * Пресет по Рейду (ключ RAID_MAPS — raidMoodOf у движка в beginRaid). Зовётся
   * ДО start(): граф строится по пресету. После сборки пресет не меняется —
   * движок фиксирует его на весь Рейд; новое настроение — dispose() и сборка
   * на границе Рейда.
   */
  setRaid(mood: RaidMoodId | null): void {
    if (this.master !== null) return; // граф собран: пресет живёт весь Рейд
    this.preset = mood === null ? MOODS[DEFAULT_MOOD_ID] : MOODS[mood];
  }

  /** Собрать граф (один раз на Рейд) и повесить его под `dest`. */
  start(env: SynthEnv, dest: AudioNode): void {
    if (this.master !== null) return;
    const ctx = env.ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(dest);
    this.master = master;
    this.nodes.push(master);

    // Шина слоя «Рейд»: этап глушит/осветляет весь слой одним множителем.
    const raidGain = ctx.createGain();
    raidGain.gain.value = 1;
    raidGain.connect(master);
    this.raidGain = raidGain;
    this.nodes.push(raidGain);

    this.buildRaid(ctx, env.noise);
    this.buildBeat(ctx);
    this.buildZone(ctx, env.noise);
    this.buildPelena(ctx, env.noise);
    this.buildCombat(ctx);

    const now = ctx.currentTime;
    for (const source of this.sources) source.start(now);
    this.apply();
  }

  /** Слой «Рейд»: дрон с дыханием, поверхность со slow-ходом и трим ритм-секции. */
  private buildRaid(ctx: AudioContext, noise: AudioBuffer): void {
    const p = this.preset;
    const dest = this.raidGain!;

    const drone = this.noiseSource(ctx, noise, 1);
    const droneFilter = this.biquadNode(ctx, 'lowpass', p.droneHz, p.droneQ);
    const droneAmp = this.gainNode(ctx, p.droneGain, dest);
    drone.connect(droneFilter);
    droneFilter.connect(droneAmp);
    this.droneFilter = droneFilter;
    this.droneLfo = this.lfoOn(ctx, droneFilter.frequency, p.droneLfoHz, p.droneLfoDepthHz);

    const air = this.noiseSource(ctx, noise, AIR_RATE);
    const airFilter = this.biquadNode(ctx, 'bandpass', p.airHz, p.airQ);
    const airAmp = this.gainNode(ctx, p.airGain, dest);
    air.connect(airFilter);
    airFilter.connect(airAmp);
    this.airFilter = airFilter;
    this.airLfo = this.lfoOn(ctx, airFilter.frequency, p.airLfoHz, p.airLfoDepthHz);

    this.beatTrim = this.gainNode(ctx, 1, dest);
  }

  /**
   * Слой «Ритм» (reopen SUMWOLF-380, «аркадный fatboy slim»): big beat без
   * внешних файлов и без таймеров. Огибающие ударов — ПЕРИОДИЧЕСКИЕ волны:
   * кривая удара (атака ~3 мс, перкуссионный спад, тишина до конца цикла)
   * через ОДПФ превращается в real/imag спектры createPeriodicWave — форма и
   * фаза детерминированы спекой во всех движках (ревью reopen HIGH-1/2:
   * у встроенной пилы Chromium фаза и полоса свои, WaveShaper поверх неё
   * щёлкал на каждом ударе и сдвигал фазу баса между киками):
   *  - КИК (сильная доля, φ=0): sine + огибающая (спад kickDecayShare) и
   *    падение частоты 2×kickHz → kickHz (punch);
   *  - БАС (грув «доля-пауза-доля»): saw/square через lowpass, огибающая с
   *    bassDuty < 0.5 (пауза), удар на φ=0 (при темпе f/2 — доли 1 и 3) или
   *    на φ=0.5 (слабая доля — памп);
   *  - КИК-КЛИК: короткий среднечастотный щелчок (5–15 мс, своя атака
   *    clickAttackShare — общая атака съедала бы треть короткого окна) вместе
   *    с киком — слышимость на ноутбуках/телефонах.
   * Все — через beatTrim (накал боя ×heat), под raidGain (этап глушит вместе
   * со слоем «Рейда»). Живут весь Рейд; темп — кроссфейд частот осцилляторов,
   * без рестарта.
   */
  private buildBeat(ctx: AudioContext): void {
    const p = this.preset;

    // КИК: sine + периодическая огибающая (громкость запечена в спектре) и
    // периодическое падение частоты (масштаб ×kickHz → 2×kickHz на старте).
    const kick = ctx.createOscillator();
    kick.type = 'sine';
    kick.frequency.value = p.kickHz;
    const kickEnvOsc = this.beatOsc(ctx, hitCurve(BEAT.curvePoints, p.kickGain, BEAT.attackShare, BEAT.kickDecayShare, 0), p.beatRateHz);
    this.beatOscs.push(kickEnvOsc);
    const kickAmp = this.gainNode(ctx, 0, this.beatTrim!);
    kickEnvOsc.connect(kickAmp.gain);
    kick.connect(kickAmp);
    const kickPitchOsc = this.beatOsc(ctx, dropCurve(BEAT.curvePoints, BEAT.kickDropShare), p.beatRateHz);
    this.beatOscs.push(kickPitchOsc);
    const kickDropScale = ctx.createGain();
    kickDropScale.gain.value = p.kickHz; // падение в герцах: +kickHz → 2×kickHz на старте удара
    kickPitchOsc.connect(kickDropScale);
    kickDropScale.connect(kick.frequency);
    this.sources.push(kick);
    this.nodes.push(kick, kickDropScale);

    // БАС-ГРУВ: огибающая с ударом на φ=0 («1 и 3» при темпе f/2) или на
    // φ=0.5 (слабая доля, памп). Бас — вне общего цикла beatOscs: его шаг
    // ×bassRateMul (иначе лишняя запись била бы его темпом без множителя).
    const bassEnvOsc = this.beatOsc(ctx, hitCurve(BEAT.curvePoints, p.bassGain, BEAT.attackShare, p.bassDuty, p.bassOffbeat ? 0.5 : 0), p.beatRateHz * p.bassRateMul);
    this.bassEnvOsc = bassEnvOsc;
    const bass = ctx.createOscillator();
    bass.type = p.bassWave;
    bass.frequency.value = p.bassHz;
    const bassLp = this.biquadNode(ctx, 'lowpass', p.bassLpHz, 1);
    const bassAmp = this.gainNode(ctx, 0, this.beatTrim!);
    bassEnvOsc.connect(bassAmp.gain);
    bass.connect(bassLp);
    bassLp.connect(bassAmp);
    this.sources.push(bass);
    this.nodes.push(bass);

    // КИК-КЛИК: короткий щелчок (спад clickDecayShare — 5–15 мс, своя атака
    // clickAttackShare — общая атака съедала бы треть короткого окна) вместе с
    // киком; слышимость кика на ноутбуках/телефонах (ревью reopen п. 7).
    const clickOsc = this.beatOsc(ctx, hitCurve(BEAT.curvePoints, p.clickGain, BEAT.clickAttackShare, BEAT.clickDecayShare, 0), p.beatRateHz);
    this.beatOscs.push(clickOsc);
    const clickAmp = this.gainNode(ctx, 0, this.beatTrim!);
    clickOsc.connect(clickAmp.gain);
    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.value = p.clickHz;
    const clickLp = this.biquadNode(ctx, 'lowpass', BEAT.clickLpHz, 1);
    click.connect(clickLp);
    clickLp.connect(clickAmp);
    this.sources.push(click);
    this.nodes.push(click);
  }

  /**
   * Периодический осциллятор-огибающая ритма: кривая удара → спектр
   * (beatSpectrum) → createPeriodicWave с disableNormalization (амплитуда
   * запечена в коэффициентах, форма не перекалибруется). Частота = темп —
   * её кроссфейд ведёт apply (без рестарта).
   */
  private beatOsc(ctx: AudioContext, curve: Float32Array<ArrayBuffer>, rateHz: number): OscillatorNode {
    const osc = ctx.createOscillator();
    const spec = beatSpectrum(curve);
    const wave = ctx.createPeriodicWave(spec.real, spec.imag, { disableNormalization: true });
    osc.setPeriodicWave(wave);
    osc.frequency.value = rateHz;
    this.sources.push(osc);
    this.nodes.push(osc);
    return osc;
  }

  /** Слой «Зона»: под-тон «дна» и шорох — стартуют с таргетов текущей глубины. */
  private buildZone(ctx: AudioContext, noise: AudioBuffer): void {
    const dest = this.master!;
    const zone = this.zoneTargets();

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = zone.subHz;
    const subAmp = this.gainNode(ctx, zone.subGain, dest);
    this.sources.push(sub);
    this.nodes.push(sub);
    this.zoneSub = sub;
    this.zoneSubAmp = subAmp;

    const air = this.noiseSource(ctx, noise, AIR_RATE);
    const airFilter = this.biquadNode(ctx, 'bandpass', zone.airHz, 4);
    const airAmp = this.gainNode(ctx, zone.airGain, dest);
    air.connect(airFilter);
    airFilter.connect(airAmp);
    this.zoneAirFilter = airFilter;
    this.zoneAirAmp = airAmp;
  }

  /** Целевые параметры слоя «Зона» по текущей глубине: −1 и глубже логова зажаты. */
  private zoneTargets(): { subHz: number; subGain: number; airHz: number; airGain: number } {
    if (this.depth < 0) return DEPTH_OUTSIDE;
    const di = Math.min(this.depth, DEPTH_SETUP.length - 1);
    return DEPTH_SETUP[di] ?? DEPTH_OUTSIDE;
  }

  /** Слой «Пелена»: биение расстроенной пары + тьма из шума. */
  private buildPelena(ctx: AudioContext, noise: AudioBuffer): void {
    const dest = this.master!;

    const a = ctx.createOscillator();
    a.type = 'sine';
    a.frequency.value = PELENA.beatHz;
    const b = ctx.createOscillator();
    b.type = 'sine';
    b.frequency.value = PELENA.beatHz + PELENA.beatDiffHz;
    const amp = this.gainNode(ctx, PELENA.baseGain, dest);
    a.connect(amp);
    b.connect(amp);
    this.sources.push(a, b);
    this.nodes.push(a, b);
    this.pelenaA = a;
    this.pelenaB = b;
    this.pelenaAmp = amp;

    const dark = this.noiseSource(ctx, noise, DARK_RATE);
    const darkFilter = this.biquadNode(ctx, 'lowpass', PELENA.darkHz, 1);
    const darkAmp = this.gainNode(ctx, PELENA.darkGain, dest);
    dark.connect(darkFilter);
    darkFilter.connect(darkAmp);
    this.pelenaDarkFilter = darkFilter;
    this.pelenaDarkAmp = darkAmp;
  }

  /** Слой «Враг»: пульс тревоги с тремором громкости — накал ведёт движок. */
  private buildCombat(ctx: AudioContext): void {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = COMBAT.hz;
    const lp = this.biquadNode(ctx, 'lowpass', COMBAT.lpHz, 1);
    const amp = this.gainNode(ctx, 0, this.master!);
    osc.connect(lp);
    lp.connect(amp);
    this.sources.push(osc);
    this.nodes.push(osc);
    this.combatOsc = osc;
    this.combatAmp = amp;
    // Тремор поверх громкости: LFO в AudioParam громкости, глубина — с накалом.
    this.combatTrem = this.lfoOn(ctx, amp.gain, COMBAT.tremHz, 0);
  }

  /** Фильтр с настройками — в реестр узлов: dispose размыкает весь граф. */
  private biquadNode(ctx: AudioContext, type: BiquadFilterType, hz: number, q: number): BiquadFilterNode {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = hz;
    node.Q.value = q;
    this.nodes.push(node);
    return node;
  }

  /** Луп шума из общего буфера — новые узлы читают его со своей скоростью. */
  private noiseSource(ctx: AudioContext, noise: AudioBuffer, rate: number): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    src.playbackRate.value = rate;
    this.sources.push(src);
    this.nodes.push(src);
    return src;
  }

  /** Gain-узел с начальным значением, подключённый к `dest`. */
  private gainNode(ctx: AudioContext, value: number, dest: AudioNode): GainNode {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(dest);
    this.nodes.push(node);
    return node;
  }

  /**
   * LFO на параметр: осциллятор + узел глубины; возвращает пару (осц, глубина).
   * Осциллятор нужен и для темпа: ход его частоты — это кроссфейд темпа бита
   * (SUMWOLF-380), рестарта источника нет.
   */
  private lfoOn(ctx: AudioContext, param: AudioParam, hz: number, depth: number): LfoPair {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = hz;
    const gain = ctx.createGain();
    gain.gain.value = depth;
    lfo.connect(gain);
    gain.connect(param);
    this.sources.push(lfo);
    this.nodes.push(lfo, gain);
    return { osc: lfo, depth: gain };
  }

  /** Этап Рейда: 'hunt' — норма, 'evacuate' — светлее и тише (Snapshot.stage). */
  setStage(stage: RaidStage): void {
    if (this.stage === stage) return;
    this.stage = stage;
    this.apply();
  }

  /** Глубина местоположения (zoneDepthAt у движка, только на смене клетки). */
  setZone(depth: number): void {
    if (this.depth === depth) return;
    this.depth = depth;
    this.apply();
  }

  /** Накал боя 0..1 — движок гейтирует по порогу, перф-путь без событий. */
  setCombat(intensity: number): void {
    const value = Math.max(0, Math.min(1, intensity));
    if (this.combat === value) return;
    this.combat = value;
    this.apply();
  }

  /** Деградация Таймера 0..1 — Пелена поднимается во весь рост. */
  setDegradation(value: number): void {
    const v = Math.max(0, Math.min(1, value));
    if (this.degradation === v) return;
    this.degradation = v;
    this.apply();
  }

  /** Рейд идёт — эмбиент слышен; пауза, экран исхода — уходит в тишину. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.apply();
  }

  /**
   * Таргеты всех слоёв одним проходом setTargetAtTime — кроссфейд без
   * рестартов. Зовётся только из сеттеров (каждый гейтован по изменению):
   * кадр без событий слоёв параметров не трогает вовсе.
   */
  private apply(): void {
    const ctx = this.master?.context;
    if (this.master === null || ctx === undefined) return;
    const now = ctx.currentTime;
    const p = this.preset;
    const st = STAGE_TRIM[this.stage];
    const tgt = (param: AudioParam, value: number, tau = TAU_SEC): void => {
      param.setTargetAtTime(value, now, tau);
    };

    tgt(this.master.gain, this.active ? 1 : 0, FADE_SEC / 3);

    // «Рейд»: громкость и ход фильтров по этапу.
    tgt(this.raidGain!.gain, st.gainMul);
    tgt(this.droneFilter!.frequency, p.droneHz * st.freqMul);
    tgt(this.droneLfo!.depth.gain, p.droneLfoDepthHz * st.freqMul);
    tgt(this.airFilter!.frequency, p.airHz * st.freqMul);
    tgt(this.airLfo!.depth.gain, p.airLfoDepthHz * st.freqMul);
    // «Ритм» (reopen SUMWOLF-380, big beat): громкости кик/баса/клика запечены
    // в спектрах периодических волн, поэтому накал боя ведёт их через общий
    // beatTrim (×heat), а темп — ходом частот осцилляторов-огибающих
    // (кроссфейд, без рестарта). Этап (gainMul) глушит ритм вместе со слоем
    // «Рейда» через raidGain.
    const tempo = 1 + this.combat * BEAT.combatTempo;
    const heat = 1 + this.combat * BEAT.combatGain;
    tgt(this.beatTrim!.gain, heat);
    for (const osc of this.beatOscs) tgt(osc.frequency, p.beatRateHz * tempo);
    tgt(this.bassEnvOsc!.frequency, p.beatRateHz * p.bassRateMul * tempo);

    // «Зона»: глубже — дно ниже и гуще, шорох глуше.
    const zone = this.zoneTargets();
    tgt(this.zoneSub!.frequency, zone.subHz);
    tgt(this.zoneSubAmp!.gain, zone.subGain);
    tgt(this.zoneAirFilter!.frequency, zone.airHz);
    tgt(this.zoneAirAmp!.gain, zone.airGain);

    // «Пелена»: биение шире и громче с Деградацией, тьма темнее; на
    // эвакуации Пелена отступает (STAGE_TRIM.pelenaMul).
    tgt(this.pelenaAmp!.gain, st.pelenaMul * (PELENA.baseGain + PELENA.spanGain * this.degradation));
    tgt(this.pelenaA!.frequency, PELENA.beatHz * st.freqMul);
    tgt(this.pelenaB!.frequency, (PELENA.beatHz + PELENA.beatDiffHz * (1 + this.degradation * PELENA.beatWidening)) * st.freqMul);
    tgt(this.pelenaDarkFilter!.frequency, PELENA.darkHz * (1 - this.degradation * 0.3));
    tgt(this.pelenaDarkAmp!.gain, PELENA.darkGain * st.pelenaMul);

    // «Враг»: накал — громкость пульса тревоги, тремор и частота за ним.
    const hot = COMBAT.gain * this.combat * st.combatMul;
    tgt(this.combatAmp!.gain, hot);
    tgt(this.combatTrem!.depth.gain, hot * COMBAT.tremShare);
    tgt(this.combatOsc!.frequency, COMBAT.hz * (1 + this.combat * 0.25));
  }

  /** Погасить и разобрать граф — новый Рейд собирает заново по своему пресету. */
  dispose(): void {
    const ctx = this.master?.context;
    if (this.master !== null && ctx !== undefined) {
      this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
    }
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // не запущен — не ошибка
      }
    }
    for (const node of this.nodes) node.disconnect();
    this.sources.length = 0;
    this.nodes.length = 0;
    this.master = null;
    this.raidGain = null;
    this.droneFilter = null;
    this.droneLfo = null;
    this.airFilter = null;
    this.airLfo = null;
    this.beatOscs.length = 0;
    this.bassEnvOsc = null;
    this.beatTrim = null;
    this.zoneSub = null;
    this.zoneSubAmp = null;
    this.zoneAirFilter = null;
    this.zoneAirAmp = null;
    this.pelenaA = null;
    this.pelenaB = null;
    this.pelenaAmp = null;
    this.pelenaDarkFilter = null;
    this.pelenaDarkAmp = null;
    this.combatOsc = null;
    this.combatAmp = null;
    this.combatTrem = null;
    this.active = false;
  }
}
