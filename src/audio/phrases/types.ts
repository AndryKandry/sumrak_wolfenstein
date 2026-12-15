// СГЕНЕРИРОВАНО — руками не править: контракт формата — docs/adr/0012-midi-frazy-cc0.md §А.

/** Ударные: [тик, velocity 1..127]. Тики — 480 на долю, константа формата. */
export type DrumHit = readonly [tick: number, vel: number];
/** Тональные: [тик, velocity 1..127, нота MIDI 0..127, длительность в тиках]. */
export type Note = readonly [tick: number, vel: number, note: number, dur: number];
/** Голоса ударных — закрытый набор под патчи синтеза (ADR-0012 §А). */
export type DrumVoice = 'kick' | 'snare' | 'hat' | 'openhat' | 'ride' | 'tom' | 'crash';
/** Тональные голоса — закрытый набор под патчи синтеза. */
export type PitchedVoice = 'bass' | 'guitar';

/** Фраза — нотная петля одной партии ритм-секции: данные, не звук
 * (GLOSSARY «Фраза»; ADR-0012 §А). */
export interface Phrase {
  /** '<настроение>.<партия>', напр. 'krakow.drums'. */
  readonly id: string;
  /** Длина петли, тиков (480 на долю); 1–4 такта. */
  readonly loopTicks: number;
  /** Темп источника — справочно (темп Рейда задаёт пресет). */
  readonly srcBpm: number;
  /** '<файл>.mid#<дорожка>:<такты>' — провенанс, сверяется с LICENSES.md. */
  readonly source: string;
  readonly drums?: Partial<Record<DrumVoice, readonly DrumHit[]>>;
  readonly notes?: Partial<Record<PitchedVoice, readonly Note[]>>;
}
