// Точка сборки аудио-смоуков (tests/audio/): настоящий AudioEngine и настоящий
// Sim в одном бандле — порядок и тайминги фронта перезарядки проверяются на
// реальной цепочке Sim → Snapshot → AudioEngine (SUMWOLF-201). Ядро sim
// (state/sim/combat) — для сцен Отряда и гибели места (SUMWOLF-154): шаг с
// командами с адресатом (ADR-0007), урон конкретному месту, снапшот ядра.
// Пресеты эмбиента и ключи Рейдов — пины слоёв per-Рейд (SUMWOLF-377):
// покрытие RAID_MAPS настроениями и различимость настроений сверяются на
// ключах из data/raids.ts. measureBeatLayout — замер раскладки рок-бита
// (reopen 380, РОК-ревизия 382): работает и в браузере (OfflineAudioContext),
// и в Node на ДСП-эмуляторе спеки (audio-emulator.mjs).
import { RaidAmbient } from '../../src/audio/ambient';
export { AudioEngine } from '../../src/audio/engine';
export { RaidAmbient } from '../../src/audio/ambient';
import { BEAT, MOODS } from '../../src/audio/mood-presets';
export {
  MOODS,
  DEFAULT_MOOD_ID,
  STAGE_TRIM,
  DEPTH_OUTSIDE,
  DEPTH_SETUP,
  PELENA,
  COMBAT,
  BEAT,
  raidMoodOf,
  zoneDepthAt,
} from '../../src/audio/mood-presets';
export { OPERATIVE_DOWN, RELOAD_START, RELOAD_END, STEP } from '../../src/audio/derived-sounds';
export { shotSound } from '../../src/audio/weapon-sounds';
export { EVENT_SOUNDS } from '../../src/audio/event-sounds';
import { createNoiseBuffer, VoiceBudget } from '../../src/audio/synth';
export { createNoiseBuffer, VoiceBudget, distanceGain, specTailSec, renderSpec, NEUTRAL } from '../../src/audio/synth';

/** Результат замера раскладки big beat: времена ударов и вердикты фаз. */
export interface BeatLayout {
  readonly ok: boolean;
  readonly cases: readonly {
    readonly id: string;
    readonly onBeat: boolean;
    readonly kickTimes: readonly number[];
    readonly bassTimes: readonly number[];
    readonly aligned: boolean;
    readonly clickFree: boolean;
    readonly phaseOk: boolean;
    readonly slopeRatio: number;
    readonly hitPeak: number;
  }[];
}

/** Допуск совпадения кика и баса, с (окно детекции фазы). */
const ALIGN_TOLERANCE = 0.015;
/** Огибающая удара: порог входа/выхода (гистерезис против нулей синуса кика). */
const ONSET_ON = 0.2;
const ONSET_OFF = 0.15;
/** Постоянная времени follower'а огибающей, с (≥ 100 мс — факс ревью волны B).
 *  100 мс дробили бас-ноту: октавный ход (вторая половина ноты — октавой
 *  вверх) опускал огибающую ниже порога выхода 0.15 и поднимал снова —
 *  детектор давал лишний «удар» внутри ноты. 150 мс держит ноту целой
 *  (провал между сегментами хода не успевает опуститься ниже 0.15);
 *  формульные счётчики browser-beat-smoke пинят это числом нот. */
const BEAT_ENVELOPE_SEC = 0.15;

/** Огибающая (однополюсный follower, BEAT_ENVELOPE_SEC) — удары, а не нули
 * синуса кика и подноты баса. */
function beatEnvelope(data: Float32Array, sampleRate: number): Float32Array {
  const env = new Float32Array(data.length);
  const decay = Math.exp(-1 / (BEAT_ENVELOPE_SEC * sampleRate));
  let e = 0;
  for (let i = 0; i < data.length; i++) {
    e = Math.max(Math.abs(data[i] ?? 0), e * decay);
    env[i] = e;
  }
  return env;
}

/** Времена ударов по огибающей с гистерезисом (вход 0.2, выход 0.15). */
function beatOnsets(env: Float32Array, sampleRate: number, fromSec: number): number[] {
  const hits: number[] = [];
  let inHit = false;
  const start = Math.floor(fromSec * sampleRate);
  for (let i = start; i < env.length; i++) {
    const a = env[i] ?? 0;
    if (!inHit && a > ONSET_ON) {
      hits.push(i / sampleRate);
      inHit = true;
    } else if (inHit && a < ONSET_OFF) {
      inHit = false;
    }
  }
  return hits;
}

/**
 * Замер раскладки big beat (reopen 380, ревью MEDIUM): кик и бас на настоящем
 * графе RaidAmbient — «на 1 и 3» (бас на φ=0 при темпе f/2) и offbeat-памп
 * (бас на φ=0.5), плюс отсутствие щелчка на старте удара (огибающая с атакой,
 * не с полного размаха). `makeCtx(sampleRate, seconds)` — контекст
 * (браузер: OfflineAudioContext; Node: ДСП-эмулятор спеки
 * tests/audio/audio-emulator.mjs), `renderFn` — рендер в моно-отсчёты.
 */
export async function measureBeatLayout(
  makeCtx: (sampleRate: number, seconds: number) => unknown,
  renderFn: (ctx: unknown, seconds: number) => Promise<Float32Array> | Float32Array,
): Promise<BeatLayout> {
  const sampleRate = 48000;
  const seconds = 5;
  const cases = [
    { id: 'krakow', onBeat: true }, // бас на 1 и 3 (rateMul 0.5, φ=0)
    { id: 'misp', onBeat: false }, // бас на слабой доле (rateMul 1, φ=0.5)
  ];
  const out: { id: string; onBeat: boolean; kickTimes: number[]; bassTimes: number[]; aligned: boolean; clickFree: boolean; phaseOk: boolean; slopeRatio: number; hitPeak: number }[] = [];
  for (const c of cases) {
    const orig = { ...MOODS[c.id as keyof typeof MOODS] };
    const post = { ...orig };
    MOODS[c.id as keyof typeof MOODS] = post;
    try {
      // только кик (бас, клик и гитара заглушены) и только бас (кик, клик и
      // гитара заглушены): времена ударов каждого слоя без смешивания.
      // Гитара молчит и в solo-рендере: её рифф восьмыми давал бы ложные
      // удары в огибающей кика (слой РОК-ревизии 382).
      post.droneGain = 0;
      post.airGain = 0;
      const kickData = await renderIsolated(makeCtx, renderFn, sampleRate, seconds, post, { bassGain: 0, clickGain: 0, guitarGain: 0, guitarIdle: 0 });
      const bassData = await renderIsolated(makeCtx, renderFn, sampleRate, seconds, post, { kickGain: 0, clickGain: 0, guitarGain: 0, guitarIdle: 0 });
      const kickEnv = beatEnvelope(kickData, sampleRate);
      const bassEnv = beatEnvelope(bassData, sampleRate);
      const kickTimes = beatOnsets(kickEnv, sampleRate, 0.6);
      const bassTimes = beatOnsets(bassEnv, sampleRate, 0.6);
      const period = 1 / post.beatRateHz;
      const bassPeriod = period / post.bassRateMul;
      const bassOffset = post.bassOffbeat ? period / 2 : 0;
      const noteLen = post.bassDuty * bassPeriod;
      // Формульная раскладка (фаза детерминирована спекой PeriodicWave): кик —
      // на k×period, тишина на середине между ударами; бас — на своей сетке
      // (сдвиг bassOffset), пауза паттерна после конца ноты (noteLen).
      const envMax = (env: Float32Array, t0: number, t1: number): number => {
        let m = 0;
        for (let i = Math.max(0, Math.floor(t0 * sampleRate)); i < Math.min(env.length, Math.ceil(t1 * sampleRate)); i++) {
          m = Math.max(m, env[i] ?? 0);
        }
        return m;
      };
      let kickOk = true;
      for (let k = 1; k * period < seconds - 0.5; k++) {
        if (envMax(kickEnv, k * period, k * period + 0.05) < 0.22) kickOk = false; // удар на доле
        if (envMax(kickEnv, (k + 0.5) * period - 0.04, (k + 0.5) * period + 0.04) > 0.18) kickOk = false; // пауза между
      }
      let bassOk = true;
      for (let m2 = 0; m2 * bassPeriod + bassOffset < seconds - 0.5; m2++) {
        const t = m2 * bassPeriod + bassOffset;
        if (t < 0.6) continue;
        if (envMax(bassEnv, t, t + 0.05) < 0.22) bassOk = false; // удар баса на своей фазе
        const gapStart = t + noteLen + 0.1;
        const gapEnd = Math.min(t + bassPeriod, seconds - 0.5);
        if (gapEnd > gapStart + 0.05 && envMax(bassEnv, gapStart, gapEnd) > 0.18) bassOk = false; // пауза паттерна
      }
      // совпадение с киком: onBeat — бас на кике («1 и 3»); offbeat — бас между
      // киками (на кике тишина)
      let aligned = true;
      for (let m2 = 0; m2 * bassPeriod + bassOffset < seconds - 0.5; m2++) {
        const t = m2 * bassPeriod + bassOffset;
        if (t < 0.6) continue;
        const kickAt = envMax(kickEnv, t, t + 0.04);
        if (c.onBeat && kickAt < 0.25) aligned = false;
        if (!c.onBeat && kickAt > 0.15) aligned = false;
      }
      // щелчок на старте удара: максимальный СКАЧОК сигнала за соседние отсчёты
      // на СЕТКЕ кика k/f (окно [−5 мс; конец спада] — ВСЕ удары, не первый),
      // отнесённый к пику (ревью reopen HIGH-2: всплеск 0.404 на 1–4 отсчёта =
      // щелчок). Атака-рампа с формулы PeriodicWave даёт ~0.03 пика, клик с
      // полного размаха — ~1. Окно — именно от сетки, а не от детектора 0.2:
      // гистерезис срабатывает ПОЗЖЕ старта атаки (первые мс атаки огибающая
      // ещё ниже порога) — привязка к детектору начинала бы окно через ~5 мс
      // после старта и не ловила бы скачок ниже 0.2; −5 мс от сетки накрывает
      // начало атаки во всех фазах (фаза детерминирована спекой PeriodicWave).
      const decayLen = BEAT.kickDecayShare * period;
      let hitPeak = 0;
      let slopeMax = 0;
      for (let k = 1; k * period < seconds - 0.5; k++) {
        const gridIdx = Math.floor(k * period * sampleRate); // сетка k/f, не детектор
        const windowEnd = gridIdx + Math.floor(decayLen * sampleRate);
        for (let i = gridIdx; i < windowEnd && i < kickEnv.length; i++) {
          hitPeak = Math.max(hitPeak, kickEnv[i] ?? 0);
        }
        const slopeStart = gridIdx - Math.floor(0.005 * sampleRate);
        const slopeEnd = gridIdx + Math.floor(decayLen * sampleRate);
        for (let i = Math.max(1, slopeStart); i < slopeEnd && i < kickData.length; i++) {
          slopeMax = Math.max(slopeMax, Math.abs((kickData[i] ?? 0) - (kickData[i - 1] ?? 0)));
        }
      }
      const slopeRatio = hitPeak > 0 ? slopeMax / hitPeak : 1;
      const clickFree = hitPeak > 0 && slopeRatio < 0.15;
      const phaseOk = kickOk && bassOk && aligned;
      out.push({ id: c.id, onBeat: c.onBeat, kickTimes, bassTimes, aligned, clickFree, phaseOk, slopeRatio, hitPeak });
    } finally {
      MOODS[c.id as keyof typeof MOODS] = orig;
    }
  }
  return { ok: out.every((c) => c.aligned && c.clickFree && c.phaseOk), cases: out };
}

/** Рендер одного варианта: только ритм-секция (постель заглушена в пресете). */
async function renderIsolated(
  makeCtx: (sampleRate: number, seconds: number) => unknown,
  renderFn: (ctx: unknown, seconds: number) => Promise<Float32Array> | Float32Array,
  sampleRate: number,
  seconds: number,
  preset: Record<string, number | boolean | string>,
  mute: Record<string, number>,
): Promise<Float32Array> {
  const id = String(preset.id);
  const orig = { ...MOODS[id as keyof typeof MOODS] };
  MOODS[id as keyof typeof MOODS] = { ...orig, ...preset, ...mute } as typeof MOODS[keyof typeof MOODS];
  try {
    const ctx = makeCtx(sampleRate, seconds) as never;
    const vol = (ctx as { createGain: () => unknown }).createGain() as { gain: { value: number }; connect: (d: unknown) => void };
    vol.gain.value = 1.0;
    vol.connect((ctx as { destination: unknown }).destination);
    const amb = new RaidAmbient();
    amb.setRaid(id as never);
    amb.start(
      { ctx, dest: vol, noise: createNoiseBuffer(ctx as never, 2), voices: new VoiceBudget(24) } as never,
      vol as never,
    );
    amb.setActive(true);
    amb.setStage('hunt');
    amb.setZone(-1);
    amb.setDegradation(0);
    amb.setCombat(0);
    return await renderFn(ctx, seconds);
  } finally {
    MOODS[id as keyof typeof MOODS] = orig;
  }
}
export { RAID1_ID, KRAKOW_RAID_ID, RAID3_ID, RAID4_ID, RAID8_ID, RAID9_ID, RAID_META } from '../../src/sim/data/raids';
export { DIFFICULTY } from '../../src/sim/data/stats';
export { Sim, stepSim } from '../../src/sim/sim';
export { createSimState, snapshotOf } from '../../src/sim/state';
export { damagePlayer } from '../../src/sim/combat';
export { createRaidMap } from '../../src/sim/data/raid-map';
