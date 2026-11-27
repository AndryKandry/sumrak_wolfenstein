/**
 * Аудио «Сумрака: Рейда» (SUMWOLF-12, ADR-0003): только WebAudio-синтез —
 * осцилляторы, шумовые буферы, фильтры, огибающие. Внешних аудиофайлов и CDN
 * нет. Точка сборки — main.ts: `new AudioEngine()` (жест автоплея движок вешает
 * сам), `beginRaid()` на «Вход в пузырь», `onSnapshot(snap)` раз в кадр,
 * `setRaidAudioActive(false)` вне 'game'. ui получает `UiAudio` (import type).
 */

export { AudioEngine } from './engine';
export type { AudioControl, AudioHandle, UiAudio } from './api';
export { EVENT_SOUNDS, type EventSynth } from './event-sounds';
export { SHOT_SOUNDS, shotSound, shotSoundKey, type ShotSynth } from './weapon-sounds';
