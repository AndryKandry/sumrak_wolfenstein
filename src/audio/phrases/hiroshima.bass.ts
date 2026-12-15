// СГЕНЕРИРОВАНО — руками не править: convert.mjs --check пересобирает и сравнивает побайтно.
// Источник: frantic-boss-battle.mid#ch3 (program 34) (такты 1–4)
// sha256 источника: 5bd77d5e7f759829aa3c27437019542d3d808da0866c2d9ec0ea08dc6201c15d
// Конвертер: v2 (ADR-0012). Лицензия: CC0-1.0 — third_party/midi/LICENSES.md
import type { Phrase } from './types';

/** факт региона: 6 нот одной высоты 40, velocity 60, длит. 240 тиков формата (восьмыми) — панический пульс */
export const hiroshima_bass: Phrase = {
  id: 'hiroshima.bass',
  loopTicks: 7680,
  srcBpm: 160,
  source: 'frantic-boss-battle.mid#ch3 (program 34):такты 1–4',
  notes: {
    bass: [[2160, 60, 40, 240], [2880, 60, 40, 240], [4320, 60, 40, 240], [5040, 60, 40, 240], [6240, 60, 40, 240], [6960, 60, 40, 240]],
  },
};
