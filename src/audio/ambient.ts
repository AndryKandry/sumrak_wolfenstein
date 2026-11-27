/**
 * Эмбиент Пелены (ADR-0003, DESIGN §2.7): дрон из фильтрованного шума.
 * Два слоя — низкий гул (lowpass) и «шёпот» (bandpass с медленным LFO на
 * частоте). Интенсивность по этапу Рейда (Snapshot.stage): 'hunt' — темнее,
 * 'evacuate' — чуть светлее и тише (Кукловод погиб, Пелена отступает).
 *
 * Без таймеров и слушателей: громкость ведёт setTargetAtTime — плавно и
 * дёшево. Узлы собираются один раз на Рейд; dispose гасит и отсоединяет.
 */

import type { RaidStage } from '../sim/types';
import type { SynthEnv } from './synth';

interface StageSetup {
  /** Частота lowpass гула, Гц. */
  readonly lowHz: number;
  /** Центр bandpass шёпота, Гц. */
  readonly bandHz: number;
  /** Глубина LFO шёпота, Гц. */
  readonly bandDepthHz: number;
  /** Громкость гула. */
  readonly lowGain: number;
  /** Громкость шёпота. */
  readonly bandGain: number;
}

/** 'hunt' — темнее (ниже частоты, гул громче); 'evacuate' — чуть светлее. */
const STAGE_SETUP: Record<RaidStage, StageSetup> = {
  hunt: { lowHz: 150, bandHz: 520, bandDepthHz: 220, lowGain: 0.5, bandGain: 0.3 },
  evacuate: { lowHz: 320, bandHz: 900, bandDepthHz: 380, lowGain: 0.3, bandGain: 0.2 },
};

/** Время выхода/входа громкости, с. */
const FADE_SEC = 1.2;

export class PelenaAmbient {
  private gain: GainNode | null = null;
  private lowFilter: BiquadFilterNode | null = null;
  private bandFilter: BiquadFilterNode | null = null;
  private lfoDepth: GainNode | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private stage: RaidStage = 'hunt';
  private active = false;

  /** Собрать граф (один раз на Рейд) и повесить его под `dest`. */
  start(env: SynthEnv, dest: AudioNode): void {
    if (this.gain !== null) return;
    const ctx = env.ctx;
    const now = ctx.currentTime;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(dest);
    this.gain = master;

    // Гул: луп шума через lowpass.
    const lowSrc = ctx.createBufferSource();
    lowSrc.buffer = env.noise;
    lowSrc.loop = true;
    const lowFilter = ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    lowFilter.frequency.value = STAGE_SETUP[this.stage].lowHz;
    lowFilter.Q.value = 0.8;
    const lowAmp = ctx.createGain();
    lowAmp.gain.value = STAGE_SETUP[this.stage].lowGain;
    lowSrc.connect(lowFilter);
    lowFilter.connect(lowAmp);
    lowAmp.connect(master);
    this.lowFilter = lowFilter;
    this.sources.push(lowSrc);

    // Шёпот: луп шума через bandpass с медленным LFO на частоте.
    const bandSrc = ctx.createBufferSource();
    bandSrc.buffer = env.noise;
    bandSrc.loop = true;
    bandSrc.playbackRate.value = 0.5; // гуще: тот же буфер вдвое медленнее
    const bandFilter = ctx.createBiquadFilter();
    bandFilter.type = 'bandpass';
    bandFilter.frequency.value = STAGE_SETUP[this.stage].bandHz;
    bandFilter.Q.value = 6;
    const bandAmp = ctx.createGain();
    bandAmp.gain.value = STAGE_SETUP[this.stage].bandGain;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = STAGE_SETUP[this.stage].bandDepthHz;
    lfo.connect(lfoDepth);
    lfoDepth.connect(bandFilter.frequency);
    bandSrc.connect(bandFilter);
    bandFilter.connect(bandAmp);
    bandAmp.connect(master);
    this.bandFilter = bandFilter;
    this.lfoDepth = lfoDepth;
    this.sources.push(bandSrc, lfo);

    for (const source of this.sources) source.start(now);
    this.apply();
  }

  /** Этап Рейда: 'hunt' темнее, 'evacuate' чуть светлее (Snapshot.stage). */
  setStage(stage: RaidStage): void {
    if (this.stage === stage) return;
    this.stage = stage;
    this.apply();
  }

  /** Рейд идёт — эмбиент слышен; пауза, экран исхода — уходит в тишину. */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.apply();
  }

  /** Применить этап и активность: без таймеров, одним setTargetAtTime. */
  private apply(): void {
    const setup = STAGE_SETUP[this.stage];
    if (this.lowFilter !== null) this.lowFilter.frequency.value = setup.lowHz;
    if (this.bandFilter !== null) this.bandFilter.frequency.value = setup.bandHz;
    if (this.lfoDepth !== null) this.lfoDepth.gain.value = setup.bandDepthHz;
    const ctx = this.gain?.context;
    if (this.gain !== null && ctx !== undefined) {
      const target = this.active ? setup.lowGain + setup.bandGain : 0;
      this.gain.gain.setTargetAtTime(target, ctx.currentTime, FADE_SEC / 3);
    }
  }

  /** Погасить и разобрать граф — новый Рейд собирает заново. */
  dispose(): void {
    const ctx = this.gain?.context;
    if (this.gain !== null && ctx !== undefined) {
      this.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
    }
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // не запущен — не ошибка
      }
    }
    for (const node of [this.gain, this.lowFilter, this.bandFilter, this.lfoDepth]) {
      node?.disconnect();
    }
    this.sources = [];
    this.gain = null;
    this.lowFilter = null;
    this.bandFilter = null;
    this.lfoDepth = null;
    this.active = false;
  }
}
