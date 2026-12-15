// СГЕНЕРИРОВАНО — руками не править: convert.mjs --check пересобирает.
// Реестр Фраз (ADR-0012 §А): пресет настроения называет id Фраз своих партий.
import type { Phrase, DrumVoice, PitchedVoice } from './types';
import { misp_drums } from './misp.drums';
import { misp_bass } from './misp.bass';
import { misp_guitar } from './misp.guitar';
import { krakow_drums } from './krakow.drums';
import { krakow_bass } from './krakow.bass';
import { krakow_guitar } from './krakow.guitar';
import { highland_drums } from './highland.drums';
import { highland_bass } from './highland.bass';
import { highland_guitar } from './highland.guitar';
import { ural_drums } from './ural.drums';
import { ural_bass } from './ural.bass';
import { ural_guitar } from './ural.guitar';
import { ship_drums } from './ship.drums';
import { ship_bass } from './ship.bass';
import { ship_guitar } from './ship.guitar';
import { hiroshima_drums } from './hiroshima.drums';
import { hiroshima_bass } from './hiroshima.bass';

/** Реестр Фраз: id → Фраза. Пресет настроения называет id, плеер берёт отсюда. */
export const PHRASES: Readonly<Record<string, Phrase>> = {
  "misp.drums": misp_drums,
  "misp.bass": misp_bass,
  "misp.guitar": misp_guitar,
  "krakow.drums": krakow_drums,
  "krakow.bass": krakow_bass,
  "krakow.guitar": krakow_guitar,
  "highland.drums": highland_drums,
  "highland.bass": highland_bass,
  "highland.guitar": highland_guitar,
  "ural.drums": ural_drums,
  "ural.bass": ural_bass,
  "ural.guitar": ural_guitar,
  "ship.drums": ship_drums,
  "ship.bass": ship_bass,
  "ship.guitar": ship_guitar,
  "hiroshima.drums": hiroshima_drums,
  "hiroshima.bass": hiroshima_bass,
};

/** Голоса ударных — закрытый набор (дубликат контракта types.ts для плеера). */
export const DRUM_VOICES: readonly DrumVoice[] = ["kick","snare","hat","openhat","ride","tom","crash"];
/** Тональные голоса — закрытый набор. */
export const PITCHED_VOICES: readonly PitchedVoice[] = ["bass","guitar"];
