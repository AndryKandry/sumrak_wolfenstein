// СГЕНЕРИРОВАНО — руками не править: convert.mjs --check пересобирает и сравнивает побайтно.
// Источник: movin-on.mid#ch3 (program 34) (такты 4–7)
// sha256 источника: 55c84b39d637e93da1bdaaeb909735e7d2354ee98cc9669d0bcadd37ec7bd869
// Конвертер: v2 (ADR-0012). Лицензия: CC0-1.0 — third_party/midi/LICENSES.md
import type { Phrase } from './types';

/** факт региона: 9 нот одной высоты 43 (педаль), velocity 112, длит. 1280 тиков */
export const highland_bass: Phrase = {
  id: 'highland.bass',
  loopTicks: 7680,
  srcBpm: 140,
  source: 'movin-on.mid#ch3 (program 34):такты 4–7',
  notes: {
    bass: [[1920, 112, 43, 960], [2880, 112, 43, 240], [3120, 112, 43, 720], [3840, 112, 43, 960], [4800, 112, 43, 240], [5040, 112, 43, 720], [5760, 112, 43, 960], [6720, 112, 43, 240], [6960, 112, 43, 720]],
  },
};
