/**
 * Эмбиент-микшер Рейда (ADR-0003, SUMWOLF-377; ревизия звука SUMWOLF-380):
 * постоянные слои — «Рейд» (пресет настроения Рейда по ключу RAID_MAPS: дрон,
 * поверхность, аркадный «тук»), «Ритм» (бит: «ток» слабой доли и «тик»
 * восьмыми на сетке тука; в бою ускоряется и громче — накал ведёт движок),
 * «Зона» (глубина местоположения), «Пелена» (Деградация Таймера) и «Враг»
 * (аггро рядом). Параметры слоёв — чистые таблицы mood-presets.ts.
 *
 * БЕЗ РЕСТАРТОВ (SUMWOLF-376/377): источники стартуют один раз в start() и
 * живут весь Рейд; каждый переход — кроссфейд setTargetAtTime (темп бита —
 * ход частоты LFO, тоже без рестарта). Шаги и прочие разовые звуки идут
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
  private pulseAmp: GainNode | null = null;
  private pulseLfo: LfoPair | null = null;
  // Слой «Ритм» (в составе «Рейда», SUMWOLF-380): «ток» слабой доли, «тик»
  // восьмыми; темп — ход частот их LFO (кроссфейд, без рестарта).
  private beatKnockAmp: GainNode | null = null;
  private beatKnockLfo: LfoPair | null = null;
  private beatTickAmp: GainNode | null = null;
  private beatTickLfo: LfoPair | null = null;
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
    this.buildBeat(ctx, env.noise);
    this.buildZone(ctx, env.noise);
    this.buildPelena(ctx, env.noise);
    this.buildCombat(ctx);

    const now = ctx.currentTime;
    for (const source of this.sources) source.start(now);
    this.apply();
  }

  /** Слой «Рейд»: дрон с дыханием, поверхность со slow-ходом, аркадный пульс. */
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

    const pulse = ctx.createOscillator();
    pulse.type = p.pulseWave;
    pulse.frequency.value = p.pulseHz;
    const pulseLp = this.biquadNode(ctx, 'lowpass', p.pulseLpHz, 1);
    const pulseAmp = this.gainNode(ctx, p.pulseGain, dest);
    pulse.connect(pulseLp);
    pulseLp.connect(pulseAmp);
    this.sources.push(pulse);
    this.nodes.push(pulse);
    this.pulseAmp = pulseAmp;
    // «Тук»: LFO гейтирует громкость пульса — дискретный удар на сильную долю
    // (глубина ≈ громкости), его частота — сетка ритм-слоя.
    this.pulseLfo = this.lfoOn(ctx, pulseAmp.gain, p.pulseRateHz, p.pulseDepth);
  }

  /**
   * Слой «Ритм» (SUMWOLF-380): бит под сетку тука, без внешних файлов —
   * «ток» (среднечастотный стук) на слабую долю и «тик» (шум через узкий
   * bandpass — аркадный хай-хэт) восьмыми. Оба под raidGain: этап глушит их
   * вместе со слоем «Рейда», накал боя ускоряет сетку и поднимает громкости
   * (apply). Живут весь Рейд, переходы — кроссфейд, как у всех слоёв.
   */
  private buildBeat(ctx: AudioContext, noise: AudioBuffer): void {
    const p = this.preset;
    const dest = this.raidGain!;

    // «Ток»: минус-глубина LFO переворачивает фазу огибающей — на сильной
    // доле (туке) он молчит, пик попадает на слабую. Push ритма без сдвига
    // фаз и без планирования.
    const knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.value = p.beatKnockHz;
    const knockLp = this.biquadNode(ctx, 'lowpass', BEAT.knockLpHz, 1);
    const knockAmp = this.gainNode(ctx, p.beatKnockGain, dest);
    knock.connect(knockLp);
    knockLp.connect(knockAmp);
    this.sources.push(knock);
    this.nodes.push(knock);
    this.beatKnockAmp = knockAmp;
    this.beatKnockLfo = this.lfoOn(ctx, knockAmp.gain, p.pulseRateHz, -p.beatKnockGain * BEAT.knockDepthShare);

    // «Тик»: луп общего шума через узкий bandpass, восьмыми — щёлк поверх
    // тука, собирать отдельный буфер не нужно (общий шум движка).
    const tick = this.noiseSource(ctx, noise, BEAT.tickRate);
    const tickBp = this.biquadNode(ctx, 'bandpass', p.beatTickHz, BEAT.tickQ);
    const tickAmp = this.gainNode(ctx, p.beatTickGain, dest);
    tick.connect(tickBp);
    tickBp.connect(tickAmp);
    this.beatTickAmp = tickAmp;
    this.beatTickLfo = this.lfoOn(ctx, tickAmp.gain, p.pulseRateHz * BEAT.tickRateMul, p.beatTickGain * BEAT.tickDepthShare);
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
    // «Тук»: громче в бою (накал поднимает ритм-секцию), сетка — темп его LFO.
    // Глубина гейта масштабируется тем же heat: форма удара (отношение
    // глубины к громкости) не мельчает к накалу 1.
    const tempo = 1 + this.combat * BEAT.combatTempo;
    const heat = 1 + this.combat * BEAT.combatGain;
    tgt(this.pulseAmp!.gain, p.pulseGain * st.gainMul * heat);
    tgt(this.pulseLfo!.depth.gain, p.pulseDepth * st.gainMul * heat);
    tgt(this.pulseLfo!.osc.frequency, p.pulseRateHz * tempo);

    // «Ритм» (SUMWOLF-380): «ток» слабой доли и «тик» восьмыми на сетке тука;
    // в бою сетка ускоряется (×1.5 к накалу 1) и бит громче — аркадный драйв
    // ведёт накал боя. Глубины гейта — с тем же heat; переходы — кроссфейд
    // частот LFO, без рестарта.
    tgt(this.beatKnockAmp!.gain, p.beatKnockGain * st.gainMul * heat);
    tgt(this.beatKnockLfo!.depth.gain, -p.beatKnockGain * BEAT.knockDepthShare * st.gainMul * heat);
    tgt(this.beatKnockLfo!.osc.frequency, p.pulseRateHz * tempo);
    tgt(this.beatTickAmp!.gain, p.beatTickGain * st.gainMul * heat);
    tgt(this.beatTickLfo!.depth.gain, p.beatTickGain * BEAT.tickDepthShare * st.gainMul * heat);
    tgt(this.beatTickLfo!.osc.frequency, p.pulseRateHz * BEAT.tickRateMul * tempo);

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
    this.pulseAmp = null;
    this.pulseLfo = null;
    this.beatKnockAmp = null;
    this.beatKnockLfo = null;
    this.beatTickAmp = null;
    this.beatTickLfo = null;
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
