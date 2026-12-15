/**
 * Конвертер и валидатор CC0-MIDI → phrase-таблицы (ADR-0012, Ф2).
 *
 * Конвейер: third_party/midi/sources/<источник>/<файл>.mid + manifest.mjs →
 * src/audio/phrases/*.ts (+ types.ts, index.ts). Оффлайн, без зависимостей:
 * свой разбор SMF (MThd/MTrk, VLE delta-time, running status, meta tempo/размер,
 * note-off как velocity 0). Детерминизм: (источник, манифест, версия конвертера)
 * → байты таблицы; времени генерации нет — только sha256 источника.
 *
 * Режимы:
 *  - `node third_party/midi/convert.mjs inspect <файл.mid>` — содержимый осмотр
 *    + вердикт «человечности» исполнения (доля onset вне сетки 1/16, число
 *    значений velocity, ghost-ноты) — Ф1-критерий отбора (ревью reopen HIGH-2);
 *  - `node third_party/midi/convert.mjs region <файл.mid> <startBar> <bars>
 *    <каналы через запятую>` — факты региона: удары по голосам, ноты,
 *    velocity, совпадение каналов (для достоверных комментариев манифеста —
 *    ревью MEDIUM-8);
 *  - `node third_party/midi/convert.mjs` — конвертация по manifest.mjs;
 *  - `node third_party/midi/convert.mjs --check` — ДВУСТОРОННЯЯ сверка
 *    (ревью reopen HIGH-3): рекурсивный обход sources/ — каждый .mid ↔ запись
 *    манифеста ↔ заголовок LICENSES и наоборот; sha256 обязателен и сверяется
 *    с файлом; регионы тактов сверяются с LICENSES; .mid нет в dist/;
 *    пересборка таблиц побайтно.
 *
 * Правила ADR-0012 (твёрдые): нет строки LICENSES — нет файла и таблицы;
 * MIDI известных произведений запрещены всегда (проверка по содержимому);
 * петля 1–4 такта; нота через конец петли обрезается; без квантизации;
 * пустая партия региона — ошибка (в регионе нет событий — ADR-0012 §В).
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(HERE, 'sources');
const OUT_DIR = resolve(HERE, '../../src/audio/phrases');
const DIST_DIR = resolve(HERE, '../../dist');
/** Версия конвертера: входит в шапку таблицы; правка формата → новая версия. */
const CONVERTER_VERSION = 2;
/** Тиков на долю — константа формата (ADR-0012 §А). */
const TICKS_PER_BEAT = 480;
/** Бюджет таблиц: суммарно ≤ 48 kB минифицированного кода (ADR-0012 §А). */
const TABLE_BUDGET_BYTES = 48 * 1024;
/** Голоса — закрытый набор (ADR-0012 §А): только под существующие патчи. */
const DRUM_VOICES = ['kick', 'snare', 'hat', 'openhat', 'ride', 'tom', 'crash'];
const PITCHED_VOICES = ['bass', 'guitar'];
/** GM-ноты канала 10 → DrumVoice (остальные — ошибка без явного drop в манифесте). */
const GM_DRUM_MAP = {
  35: 'kick', 36: 'kick',
  38: 'snare', 40: 'snare',
  42: 'hat', 44: 'hat',
  46: 'openhat',
  51: 'ride', 53: 'ride', 59: 'ride', // ride bell — семейство ride
  41: 'tom', 43: 'tom', 45: 'tom', 47: 'tom', 48: 'tom', 50: 'tom',
  49: 'crash', 52: 'crash', 55: 'crash', 57: 'crash', // chinese/splash — семейство crash
};

// ── Разбор SMF ──────────────────────────────────────────────────────────────

/** Variable-length quantity (delta-time и длины метасобытий); максимум 4 байта. */
function readVle(bytes, at) {
  let value = 0;
  let cursor = at;
  for (let count = 0; ; count += 1) {
    const byte = bytes[cursor];
    if (byte === undefined) throw new Error('VLE за пределами буфера');
    if (count >= 4) throw new Error(`VLE длиннее 4 байт на смещении ${at} — повреждённый поток`);
    value = (value << 7) | (byte & 0x7f);
    cursor += 1;
    if ((byte & 0x80) === 0) break;
  }
  return { value, cursor };
}

/**
 * Разобрать SMF: заголовок, треки, события с абсолютными тиками (в PPQ
 * источника). Note-off учитывается как note-on с velocity 0 (ADR-0012 §В).
 * Running status: по стандарту SMF системные события (0xF0–0xFF) статус не
 * задают и накопленный отменяют (ревью LOW-15).
 */
function parseSmf(bytes) {
  if (bytes.length < 14) throw new Error('файл короче заголовка SMF');
  const magic = Buffer.from(bytes.slice(0, 4)).toString('latin1');
  if (magic !== 'MThd') throw new Error('нет MThd — не SMF');
  const headerLen = bytes.readUInt32BE(4);
  const format = bytes.readUInt16BE(8);
  const trackCount = bytes.readUInt16BE(10);
  const division = bytes.readUInt16BE(12);
  if ((division & 0x8000) !== 0) throw new Error('SMPTE-тайминг не поддержан: только метрический PPQ');
  if (division <= 0) throw new Error('PPQ <= 0');

  const tracks = [];
  let at = 8 + headerLen;
  for (let t = 0; t < trackCount; t += 1) {
    if (at + 8 > bytes.length) throw new Error(`трек ${t}: нет заголовка MTrk`);
    const chunkMagic = Buffer.from(bytes.slice(at, at + 4)).toString('latin1');
    if (chunkMagic !== 'MTrk') throw new Error(`трек ${t}: нет MTrk (есть ${chunkMagic})`);
    const chunkLen = bytes.readUInt32BE(at + 4);
    const chunkEnd = at + 8 + chunkLen;
    let cursor = at + 8;
    let tick = 0;
    let runningStatus = 0;
    const events = [];
    const meta = { name: '', tempos: [], timeSig: null, programs: new Set() };
    while (cursor < chunkEnd) {
      const delta = readVle(bytes, cursor);
      tick += delta.value;
      cursor = delta.cursor;
      let status = bytes[cursor];
      if (status === undefined) throw new Error(`трек ${t}: событие за пределами чанка`);
      if ((status & 0x80) !== 0) {
        cursor += 1;
        // Системные события (0xF0–0xFF) running status ОТМЕНЯЮТ (стандарт SMF)
        runningStatus = status >= 0xf0 ? 0 : status;
      } else {
        status = runningStatus; // running status: байт статуса опущен
        if (status === 0) throw new Error(`трек ${t}: данные без статуса`);
      }
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      if (status === 0xff) {
        const metaType = bytes[cursor];
        const len = readVle(bytes, cursor + 1);
        const body = bytes.slice(len.cursor, len.cursor + len.value);
        cursor = len.cursor + len.value;
        if (metaType === 0x03) meta.name = Buffer.from(body).toString('latin1');
        if (metaType === 0x51 && body.length === 3) {
          meta.tempos.push({ tick, usPerBeat: (body[0] << 16) | (body[1] << 8) | body[2] });
        }
        if (metaType === 0x58 && body.length >= 2) {
          meta.timeSig = { num: body[0], denomPow: body[1] };
        }
        if (metaType === 0x2f) break; // конец трека
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVle(bytes, cursor);
        cursor = len.cursor + len.value; // sysex — пропускаем
      } else if (kind === 0x90 || kind === 0x80) {
        const note = bytes[cursor];
        const vel = bytes[cursor + 1];
        cursor += 2;
        if (kind === 0x90 && vel > 0) {
          events.push({ tick, kind: 'on', note, vel, channel });
        } else {
          events.push({ tick, kind: 'off', note, vel: 0, channel });
        }
      } else if (kind === 0xb0) {
        cursor += 2; // control change — пропускаем
      } else if (kind === 0xc0) {
        const program = bytes[cursor];
        cursor += 1;
        meta.programs.add(program);
      } else if (kind === 0xd0) {
        cursor += 1; // channel pressure
      } else if (kind === 0xe0) {
        cursor += 2; // pitch bend
      } else {
        throw new Error(`трек ${t}: неизвестный статус 0x${status.toString(16)}`);
      }
    }
    at = chunkEnd;
    tracks.push({ index: t, name: meta.name, tempos: meta.tempos, timeSig: meta.timeSig, programs: [...meta.programs], events });
  }
  return { format, division, trackCount, tracks };
}

/** Темп файла: ПЕРВЫЙ set-tempo (справочное srcBpm Фразы; последующие
 * изменения темпа внутри источника игнорируются — темп Рейда задаёт пресет). */
function sourceBpm(parsed) {
  for (const track of parsed.tracks) {
    const first = track.tempos[0];
    if (first !== undefined && first.usPerBeat > 0) return Math.round(60_000_000 / first.usPerBeat);
  }
  return 120;
}

/** События канала с абсолютными тиками. */
function channelEvents(parsed, channel) {
  const out = [];
  for (const track of parsed.tracks) {
    for (const e of track.events) {
      if (e.channel === channel && (e.kind === 'on' || e.kind === 'off')) out.push(e);
    }
  }
  return out;
}

// ── Человечность исполнения (Ф1-критерий отбора, ревью reopen HIGH-2) ───────

/**
 * Числовая «человечность» партии (ревью волны C п. 5: принадлежность сетке
 * 1/16 даёт джиттер-инверсию — отклонение в 1 тик засчитывалось как
 * «человеческое»): метрика — ВЕЛИЧИНА отклонения onset от сетки 1/64,
 * медиана и p90 в миллисекундах (темп — первый set-tempo источника). Вердикт
 * по медиане: ≥ 15 мс — живое исполнение; ≤ 11 мс — квантованное (между —
 * «серая зона», решает владелец). Компоненты (доля вне сетки 1/16, значения
 * velocity, ghost-ноты) печатаются, но вердикт не задают.
 */
function humanness(onsets, division, bpm) {
  const grid64 = Math.max(1, Math.round(division / 16)); // сетка 1/64
  const msPerTick = (60 / bpm) * 1000 / division;
  const deviations = [];
  const velocities = new Set();
  let offGrid16 = 0;
  let ghost = 0;
  const grid16 = Math.max(1, Math.round(division / 4));
  for (const e of onsets) {
    const nearest = Math.round(e.tick / grid64) * grid64;
    deviations.push(Math.abs(e.tick - nearest) * msPerTick);
    if (e.tick % grid16 !== 0) offGrid16 += 1;
    velocities.add(e.vel);
    if (e.vel <= 36) ghost += 1;
  }
  deviations.sort((a, b) => a - b);
  const total = onsets.length;
  const median = total > 0 ? (deviations[Math.floor(total / 2)] ?? 0) : 0;
  const p90 = total > 0 ? (deviations[Math.min(total - 1, Math.floor(total * 0.9))] ?? 0) : 0;
  const velDistinct = velocities.size;
  const offGridShare = total > 0 ? offGrid16 / total : 0;
  // Порог ревью: ~15–20 мс (замер волны C: квантованные источники — медиана ≤ 11 мс)
  const human = total >= 20 && median >= 15;
  return { total, median, p90, velDistinct, ghost, offGridShare, human };
}

// ── Преобразование в Фразу ──────────────────────────────────────────────────

const NOTE_OFF_TAIL = 1; // note-off на tick+1: длительность ≥ 1 тик

/**
 * Пары on/off → ноты с длительностью; ноты без off — до конца петли.
 * Возвращает [{tick, vel, note, dur}] в тиках ИСТОЧНИКА.
 */
function pairNotes(events, loopEndTick) {
  const open = new Map();
  const notes = [];
  for (const e of events) {
    if (e.kind === 'on') {
      // Повторный note-on без off (ревью LOW: дрожание клавиш/редрав): прежняя
      // нота закрывается новой атакой — ни одна атака не теряется
      const prev = open.get(e.note);
      if (prev !== undefined) {
        notes.push({ tick: prev.tick, vel: prev.vel, note: prev.note, dur: Math.max(NOTE_OFF_TAIL, e.tick - prev.tick) });
      }
      open.set(e.note, e);
    } else {
      const on = open.get(e.note);
      if (on !== undefined) {
        notes.push({ tick: on.tick, vel: on.vel, note: on.note, dur: Math.max(NOTE_OFF_TAIL, e.tick - on.tick) });
        open.delete(e.note);
      }
    }
  }
  for (const on of open.values()) {
    notes.push({ tick: on.tick, vel: on.vel, note: on.note, dur: Math.max(NOTE_OFF_TAIL, loopEndTick - on.tick) });
  }
  return notes;
}

/**
 * Сведение аккорда к корню (ADR-0012 §А) с ОКНОМ аккорда (ревью MEDIUM-9:
 * на живом исполнении аккордовые ноты расходятся на 10–30 мс — по точному
 * тику не сводится). Правило: нота ВЫШЕ звучащего корня в окне — отброс
 * (аккордовый тон), нота ниже или вне окна — НОВЫЙ КОРЕНЬ (прежний снимается
 * из выдачи — он был аккордовым тоном над новым). При равных тиках корень —
 * самая низкая нота. Порядок выдачи — источник (стабильная сортировка).
 */
function reduceChordToRoot(notes, windowTicks) {
  const indexed = notes.map((n, index) => ({ ...n, index }));
  indexed.sort((a, b) => a.tick - b.tick || a.note - b.note);
  const out = [];
  let root = null; // { note, until, outIndex }
  for (const n of indexed) {
    if (root !== null && n.tick <= root.until && n.note > root.note) continue; // аккордовый тон
    if (root !== null && n.tick <= root.until && n.note <= root.note) {
      // ниже звучащего корня — новый корень: прежний снимается из выдачи
      out.splice(root.outIndex, 1);
      root = { note: n.note, until: n.tick + windowTicks, outIndex: out.length };
      out.push(n);
      continue;
    }
    root = { note: n.note, until: n.tick + windowTicks, outIndex: out.length };
    out.push(n);
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * Собрать партию Фразы из канала источника. Возвращает
 * {drums, pitched} в тиках формата (480/долю); `drop` — GM-ноты канала 10,
 * которые явно пропускаются (манифест, ревью LOW-14); `isDrums` — канал 10
 * с GM-картой.
 */
function extractChannel(parsed, entry, loopStartTick, loopEndTick, isDrums) {
  const scale = TICKS_PER_BEAT / parsed.division;
  const drop = new Set(entry.drop ?? []);
  const raw = channelEvents(parsed, entry.channel)
    .filter((e) => {
      if (e.tick < loopStartTick || e.tick >= loopEndTick) return false;
      if (isDrums && drop.has(e.note)) return false; // явный drop из манифеста
      return true;
    });
  const notes = pairNotes(raw, loopEndTick)
    .map((n) => ({
      tick: Math.round((n.tick - loopStartTick) * scale),
      vel: n.vel,
      note: n.note,
      dur: Math.max(1, Math.round(n.dur * scale)),
    }))
    .sort((a, b) => a.tick - b.tick); // при равных тиках — порядок источника (LOW-13)
  const drums = {};
  const pitched = {};
  for (const n of notes) {
    if (isDrums) {
      const voice = GM_DRUM_MAP[n.note];
      if (voice === undefined) throw new Error(`канал ${entry.channel}: GM-нота ${n.note} вне голосов — добавьте в drop манифеста или в GM-карту`);
      (drums[voice] ??= []).push([n.tick, n.vel]);
    } else {
      (pitched.unknown ??= []).push(n);
    }
  }
  return { drums, pitched };
}

// ── Манифест и сборка ───────────────────────────────────────────────────────

let manifestCache = null;

/** Манифест (мемоизируется: один процесс — один import с cache-buster). */
function readManifest() {
  const path = join(HERE, 'manifest.mjs');
  if (!existsSync(path)) throw new Error('нет manifest.mjs — что конвертировать?');
  manifestCache ??= import(`${pathToFileURL(path).href}?t=${Date.now()}`);
  return manifestCache;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Лицензионный текст (правило 2: нет LICENSES — нет файла и таблицы). */
function licenseText() {
  const path = join(HERE, 'LICENSES.md');
  if (!existsSync(path)) throw new Error('нет LICENSES.md — правило 2 ADR-0012');
  return readFileSync(path, 'utf8');
}

/**
 * Сгенерировать текст таблицы Фразы: шапка с провенансом (СГЕНЕРИРОВАНО,
 * источник с именем файла .mid и тактами с 1, sha256, версия конвертера,
 * LICENSES) + типизированный литерал (ревью LOW-12: source содержит имя .mid).
 */
function phraseTable(entry, phrase, sourceSha) {
  const constName = entry.id.replace('.', '_');
  const region = `такты ${entry.startBar + 1}–${entry.startBar + entry.bars}`;
  const drumLines = Object.entries(phrase.drums)
    .map(([voice, hits]) => `    ${voice}: [${hits.map((h) => `[${h[0]}, ${h[1]}]`).join(', ')}],`)
    .join('\n');
  const noteLines = Object.entries(phrase.notes)
    .map(([voice, notes]) => `    ${voice}: [${notes.map((n) => `[${n[0]}, ${n[1]}, ${n[2]}, ${n[3]}]`).join(', ')}],`)
    .join('\n');
  const parts = [];
  if (drumLines.length > 0) parts.push(`  drums: {\n${drumLines}\n  },`);
  if (noteLines.length > 0) parts.push(`  notes: {\n${noteLines}\n  },`);
  const fields = parts.join('\n');
  return `// СГЕНЕРИРОВАНО — руками не править: convert.mjs --check пересобирает и сравнивает побайтно.
// Источник: ${entry.file}#${entry.trackRef} (${region})
// sha256 источника: ${sourceSha}
// Конвертер: v${CONVERTER_VERSION} (ADR-0012). Лицензия: ${entry.license} — third_party/midi/LICENSES.md
import type { Phrase } from './types';

/** ${entry.comment} */
export const ${constName}: Phrase = {
  id: '${phrase.id}',
  loopTicks: ${phrase.loopTicks},
  srcBpm: ${phrase.srcBpm},
  source: '${entry.file}#${entry.trackRef}:${region}',
${fields}
};
`;
}

/** Сконвертировать одну запись манифеста → {entry, text, phrase}. */
function convertEntry(entry, licenseAll) {
  const file = join(SRC_DIR, entry.source, entry.file);
  if (!existsSync(file)) throw new Error(`${entry.id}: файла нет — ${file} (правило 2: нет файла — нет таблицы)`);
  if (typeof entry.sha256 !== 'string' || entry.sha256.length !== 64) {
    throw new Error(`${entry.id}: sha256 обязателен в манифесте (правило 2 ADR-0012)`);
  }
  if (!licenseAll.includes(entry.file)) throw new Error(`${entry.id}: в LICENSES.md нет строки для ${entry.file}`);
  if (!licenseAll.includes(entry.sha256)) throw new Error(`${entry.id}: в LICENSES.md нет sha256 для ${entry.file}`);
  const sha = sha256File(file);
  if (sha !== entry.sha256) throw new Error(`${entry.id}: sha256 файла не совпал с манифестом (${sha})`);
  if (!Number.isInteger(entry.bars) || entry.bars < 1 || entry.bars > 4) {
    throw new Error(`${entry.id}: bars ${entry.bars} — петля 1–4 такта (ADR-0012 §А)`);
  }
  if (!Number.isInteger(entry.startBar) || entry.startBar < 0) {
    throw new Error(`${entry.id}: startBar ${entry.startBar} — целое ≥ 0`);
  }
  const bytes = readFileSync(file);
  const parsed = parseSmf(bytes);
  const loopTicks = entry.bars * 4 * TICKS_PER_BEAT;
  const loopStart = entry.startBar * 4 * parsed.division;
  const loopEnd = loopStart + entry.bars * 4 * parsed.division;
  for (const track of parsed.tracks) {
    if (track.timeSig !== null && (track.timeSig.num !== 4 || track.timeSig.denomPow !== 2)) {
      throw new Error(`${entry.id}: размер ${track.timeSig.num}/${2 ** track.timeSig.denomPow} ≠ 4/4 — Фразы v1 только 4/4`);
    }
  }
  const isDrums = entry.channel === 9;
  const parts = extractChannel(parsed, entry, loopStart, loopEnd, isDrums);
  const phraseDrums = parts.drums;
  const phraseNotes = {};
  const voiceCount = Object.values(phraseDrums).reduce((s, hits) => s + hits.length, 0)
    + Object.values(parts.pitched).reduce((s, list) => s + list.length, 0);
  // Пустая партия региона — ошибка (ADR-0012 §В «в регионе нет событий»;
  // ревью reopen HIGH-1: «Уральский бункер» без баса и гитары)
  if (voiceCount === 0) {
    throw new Error(`${entry.id}: в регионе (такты ${entry.startBar + 1}–${entry.startBar + entry.bars}) нет событий на канале ${entry.channel} — выберите регион, где партия играет`);
  }
  const rawNotes = parts.pitched.unknown ?? [];
  if (rawNotes.length > 0) {
    if (entry.voice === undefined) throw new Error(`${entry.id}: тональные ноты без голоса — укажите voice в манифесте`);
    if (!PITCHED_VOICES.includes(entry.voice)) throw new Error(`${entry.id}: голос ${entry.voice} вне набора`);
    const windowTicks = entry.chordWindowTicks ?? 0;
    const reduced = entry.reduceChord === true
      ? reduceChordToRoot(rawNotes, windowTicks)
      : rawNotes;
    phraseNotes[entry.voice] = reduced.map((n) => [n.tick, n.vel, n.note, n.dur]);
  }
  const phrase = {
    id: entry.id,
    loopTicks,
    srcBpm: sourceBpm(parsed),
    drums: phraseDrums,
    notes: phraseNotes,
  };
  const text = phraseTable(entry, phrase, sha);
  return { entry, text, phrase };
}

/** Ядро конвертации: записи манифеста → файлы таблиц + types + index. */
async function buildAll() {
  const manifest = await readManifest();
  const entries = manifest.entries;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('манифест пуст');
  const licenseAll = licenseText();
  const files = [];
  const ids = new Set();
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error(`манифест: дубликат id ${entry.id}`);
    // Формат id — '<настроение>.<партия>' (ADR-0012 §А): латиница/цифры/подчёркивание
    if (!/^[a-z0-9_]+\.(drums|bass|guitar)$/.test(entry.id)) {
      throw new Error(`манифест: id «${entry.id}» вне формата <настроение>.<партия> (drums|bass|guitar)`);
    }
    ids.add(entry.id);
    const built = convertEntry(entry, licenseAll);
    files.push({ name: `${entry.id}.ts`, text: built.text, phrase: built.phrase });
  }
  const typesText = `// СГЕНЕРИРОВАНО — руками не править: контракт формата — docs/adr/0012-midi-frazy-cc0.md §А.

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
`;
  const registry = files
    .map((f) => `  ${JSON.stringify(f.phrase.id)}: ${f.phrase.id.replace('.', '_')},`)
    .join('\n');
  const imports = files
    .map((f) => `import { ${f.phrase.id.replace('.', '_')} } from './${f.name.replace('.ts', '')}';`)
    .join('\n');
  const indexText = `// СГЕНЕРИРОВАНО — руками не править: convert.mjs --check пересобирает.
// Реестр Фраз (ADR-0012 §А): пресет настроения называет id Фраз своих партий.
import type { Phrase, DrumVoice, PitchedVoice } from './types';
${imports}

/** Реестр Фраз: id → Фраза. Пресет настроения называет id, плеер берёт отсюда. */
export const PHRASES: Readonly<Record<string, Phrase>> = {
${registry}
};

/** Голоса ударных — закрытый набор (дубликат контракта types.ts для плеера). */
export const DRUM_VOICES: readonly DrumVoice[] = ${JSON.stringify(DRUM_VOICES)};
/** Тональные голоса — закрытый набор. */
export const PITCHED_VOICES: readonly PitchedVoice[] = ${JSON.stringify(PITCHED_VOICES)};
`;
  // Бюджет: UTF-8 байты МИНИФИЦИРОВАННОГО кода — таблицы + types + index
  // (комментарии и отступы сняты — приближение минификатора; ревью LOW-16;
  // точный пин — Ф4).
  const minifiedTs = (text) => Buffer.byteLength(
    text.split('\n').filter((line) => !line.trimStart().startsWith('//')).map((l) => l.trim()).join(''),
    'utf8',
  );
  const totalBytes = files.reduce((sum, f) => sum + minifiedTs(f.text), 0)
    + minifiedTs(typesText) + minifiedTs(indexText);
  if (totalBytes > TABLE_BUDGET_BYTES) {
    throw new Error(`бюджет таблиц превышен: ${totalBytes} > ${TABLE_BUDGET_BYTES} байт (ADR-0012 §А)`);
  }
  return { files, typesText, indexText, totalBytes, entries };
}

// ── Двусторонняя сверка (--check, ревью reopen HIGH-3) ──────────────────────

/** Рекурсивный обход каталога: все .mid с путями относительно корня конвейера. */
function walkMids(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkMids(p));
    else if (name.endsWith('.mid')) out.push(p);
  }
  return out;
}

/** Регион записи в единой нумерации с 1: «такты N–M» (ревью MEDIUM-4). */
function regionLabel(entry) {
  return `такты ${entry.startBar + 1}–${entry.startBar + entry.bars}`;
}

/**
 * ДВУСТОРОННЯЯ сверка (ADR-0012 §В: «LICENSES ↔ sources ↔ манифест ↔ шапки
 * таблиц» и наоборот; ревью HIGH-3 — был только односторонний проход):
 *  1. каждый .mid в sources/ — есть запись манифеста и заголовок LICENSES,
 *     sha256 файла = sha256 в манифесте = sha256 в LICENSES;
 *  2. каждая запись манифеста — файл существует, LICENSES содержит файл,
 *     sha256 и регион тактов записи (нумерация с 1);
 *  3. каждая ссылка sources/…mid в LICENSES — файл существует и есть в
 *     манифесте (и наоборот — ghost-записи ловятся);
 *  4. .mid нет в dist/ (правило 6);
 *  5. таблицы на диске = пересборка побайтно.
 */
async function checkAll(built) {
  const manifest = await readManifest();
  const entries = manifest.entries;
  const byPath = new Map(); // 'sources/<источник>/<файл>#<дорожка>:<регион>' → entry
  const byFile = new Map(); // 'sources/<источник>/<файл>' → количество записей
  for (const entry of entries) {
    const path = `sources/${entry.source}/${entry.file}`;
    const key = `${path}#${entry.trackRef}:${regionLabel(entry)}`;
    if (byPath.has(key)) throw new Error(`--check: дубликат записи в манифесте — ${key}`);
    byPath.set(key, entry);
    byFile.set(path, (byFile.get(path) ?? 0) + 1);
  }
  const licenseAll = licenseText();

  // Секции LICENSES по заголовкам «### sources/…» (ревью MEDIUM: глобальная
  // подстрока пропускала обмен между секциями — режем по заголовкам и
  // проверяем ВНУТРИ секции файла).
  const sections = new Map(); // 'sources/<источник>/<файл>' → текст секции
  let current = null;
  for (const line of licenseAll.split('\n')) {
    const m = line.match(/^###\s+`?(sources\/[A-Za-z0-9_\-/.]+\.mid)`?\s*$/);
    if (m !== null) {
      current = m[1];
      sections.set(current, []);
      continue;
    }
    if (current !== null) sections.get(current).push(line);
  }
  const sectionText = (rel) => (sections.get(rel) ?? []).join('\n');

  // 1-2. Каждый файл sources/ ↔ манифест ↔ своя секция LICENSES (sha256,
  // регион тактов, id таблиц — внутри секции, не глобальной подстрокой).
  const seen = new Set();
  for (const filePath of walkMids(SRC_DIR)) {
    const rel = relative(HERE, filePath).split('\\').join('/');
    seen.add(rel);
    const entry = byFile.get(rel) ?? 0;
    if (entry === 0) throw new Error(`--check: ${rel} есть в sources/, но нет записи в manifest.mjs (лишний файл — удалить или внести с доказательством)`);
    const sha = sha256File(filePath);
    const section = sectionText(rel);
    if (section === '') throw new Error(`--check: LICENSES.md не содержит секцию «### ${rel}» (нет доказательства — правило 2)`);
    if (!section.includes(sha)) throw new Error(`--check: секция LICENSES для ${rel} не содержит sha256 файла (${sha})`);
    for (const [key, e] of byPath) {
      if (!key.startsWith(`${rel}#`)) continue;
      if (e.sha256 !== sha) throw new Error(`--check: sha256 файла ${rel} ≠ манифесту (${sha} ≠ ${e.sha256}) — подмена источника`);
      if (!section.includes(regionLabel(e))) {
        throw new Error(`--check: секция LICENSES для ${rel} не содержит регион ${regionLabel(e)} (нумерация с 1)`);
      }
      if (!section.includes(`\`${e.id}\``)) {
        throw new Error(`--check: секция LICENSES для ${rel} не перечисляет таблицу ${e.id}`);
      }
    }
  }
  if (seen.size === 0) throw new Error('--check: в sources/ нет ни одного .mid — вендоринг не выполнен');
  if (seen.size !== byFile.size) {
    for (const path of byFile.keys()) {
      if (!seen.has(path)) throw new Error(`--check: манифест ссылается на отсутствующий файл — ${path}`);
    }
  }
  // Обратная сверка секций: каждая «### sources/…» — файл есть и в манифесте
  for (const rel of sections.keys()) {
    if (!seen.has(rel)) throw new Error(`--check: секция LICENSES ссылается на отсутствующий файл — ${rel}`);
    if (!byFile.has(rel)) throw new Error(`--check: секция LICENSES ссылается на файл вне манифеста — ${rel}`);
  }

  // 4. .mid в сборке запрещены (правило 6).
  checkDistNoMid();

  // 5. Всё содержимое phrases/ = пересборка побайтно: таблицы, types, index;
  // любой .ts вне сбора — ошибка (ревью MEDIUM: правка index.ts/types.ts и
  // лишние файлы проходили).
  const expected = new Set([...built.files.map((f) => f.name), 'types.ts', 'index.ts']);
  const present = new Set(readdirSync(OUT_DIR).filter((n) => n.endsWith('.ts')));
  for (const f of built.files) {
    const onDisk = readFileSync(join(OUT_DIR, f.name), 'utf8');
    if (onDisk !== f.text) throw new Error(`--check: таблица ${f.name} отличается от пересборки — правка руками запрещена (ADR-0012 §В)`);
  }
  const typesOnDisk = readFileSync(join(OUT_DIR, 'types.ts'), 'utf8');
  const indexOnDisk = readFileSync(join(OUT_DIR, 'index.ts'), 'utf8');
  if (typesOnDisk !== built.typesText) throw new Error('--check: types.ts отличается от пересборки — правка руками запрещена (ADR-0012 §В)');
  if (indexOnDisk !== built.indexText) throw new Error('--check: index.ts отличается от пересборки — правка руками запрещена (ADR-0012 §В)');
  for (const name of present) {
    if (!expected.has(name)) throw new Error(`--check: лишний файл в src/audio/phrases/ — ${name} (не из сбора; удалить или внести в манифест)`);
  }
}

function checkDistNoMid() {
  if (!existsSync(DIST_DIR)) return; // сборки ещё не было — проверять нечего
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.mid')) throw new Error(`.mid в сборке: ${p} — правило 6 ADR-0012`);
    }
  };
  walk(DIST_DIR);
}

// ── Режим inspect: содержимый осмотр + человечность (Ф1, правило 3) ─────────

function inspect(file) {
  const bytes = readFileSync(file);
  const parsed = parseSmf(bytes);
  const bpm = sourceBpm(parsed);
  console.log(`файл: ${file}`);
  console.log(`sha256: ${createHash('sha256').update(bytes).digest('hex')}`);
  console.log(`формат: ${parsed.format}, PPQ: ${parsed.division}, темп: ${bpm} BPM, треков: ${parsed.trackCount}`);
  for (const track of parsed.tracks) {
    const ons = track.events.filter((e) => e.kind === 'on');
    const byChannel = new Map();
    for (const e of ons) {
      const list = byChannel.get(e.channel) ?? [];
      list.push(e);
      byChannel.set(e.channel, list);
    }
    const parts = [...byChannel.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ch, list]) => {
        if (ch === 9) {
          const drums = {};
          for (const e of list) {
            const voice = GM_DRUM_MAP[e.note] ?? `gm${e.note}`;
            drums[voice] = (drums[voice] ?? 0) + 1;
          }
          const h = humanness(list, parsed.division, bpm);
          return `ch9 ударные: ${JSON.stringify(drums)} — ${h.total} ударов, вне сетки 1/16 ${(h.offGridShare * 100).toFixed(0)} %, velocity ${h.velDistinct} знач., ghost ${h.ghost}, откл. от 1/64: медиана ${h.median.toFixed(1)} мс / p90 ${h.p90.toFixed(1)} мс → ${h.human ? 'ЧЕЛОВЕЧНОЕ' : 'КВАНТОВАННОЕ'}`;
        }
        const h = humanness(list, parsed.division, bpm);
        const uniq = [...new Set(list.map((e) => e.note))].sort((a, b) => a - b);
        const range = uniq.length > 0 ? `${uniq[0]}–${uniq[uniq.length - 1]}` : '—';
        const progs = [...track.programs].join(',');
        return `ch${ch}: ${list.length} нот, диапазон ${range}, программы ${progs} — вне сетки 1/16 ${(h.offGridShare * 100).toFixed(0)} %, velocity ${h.velDistinct} знач., ghost ${h.ghost}, откл. от 1/64: медиана ${h.median.toFixed(1)} мс / p90 ${h.p90.toFixed(1)} мс → ${h.human ? 'ЧЕЛОВЕЧНОЕ' : 'КВАНТОВАННОЕ'}`;
      });
    console.log(`  трек ${track.index} «${track.name}»: ${ons.length} нот`);
    for (const part of parts) console.log(`    ${part}`);
  }
  const lastTick = parsed.tracks
    .map((t) => t.events.reduce((max, e) => Math.max(max, e.tick), 0))
    .reduce((max, v) => Math.max(max, v), 0);
  console.log(`  длина: ${(lastTick / parsed.division).toFixed(2)} долей (${(lastTick / parsed.division / 4).toFixed(2)} такта 4/4)`);
}

/** Факты региона (ревью MEDIUM-8: комментарии манифеста — по факту региона). */
function inspectRegion(file, startBar, bars, channels) {
  const bytes = readFileSync(file);
  const parsed = parseSmf(bytes);
  const loopStart = startBar * 4 * parsed.division;
  const loopEnd = loopStart + bars * 4 * parsed.division;
  const scale = TICKS_PER_BEAT / parsed.division;
  console.log(`регион ${file}: такты ${startBar + 1}–${startBar + bars}`);
  for (const ch of channels) {
    const events = channelEvents(parsed, ch)
      .filter((e) => e.tick >= loopStart && e.tick < loopEnd);
    const onsets = events.filter((e) => e.kind === 'on');
    if (onsets.length === 0) {
      console.log(`  ch${ch}: ПУСТО (нет событий в регионе)`);
      continue;
    }
    if (ch === 9) {
      const drums = {};
      for (const e of onsets) {
        const voice = GM_DRUM_MAP[e.note] ?? `gm${e.note}`;
        drums[voice] = (drums[voice] ?? 0) + 1;
      }
      console.log(`  ch9: ${onsets.length} ударов — ${JSON.stringify(drums)}`);
      continue;
    }
    const notes = pairNotes(events, loopEnd).map((n) => ({
      ...n,
      tick: Math.round((n.tick - loopStart) * scale),
      dur: Math.max(1, Math.round(n.dur * scale)), // тики ФОРМАТА (480/долю)
    }));
    const uniq = [...new Set(notes.map((n) => n.note))].sort((a, b) => a - b);
    const vels = [...new Set(notes.map((n) => n.vel))].sort((a, b) => a - b);
    console.log(`  ch${ch}: ${notes.length} нот (аккордов-групп ≈ ${new Set(notes.map((n) => n.tick)).size}), диапазон ${uniq[0]}–${uniq.at(-1)}, velocity знач. ${vels.length} (${vels.join(',')}), ср. длит. ${Math.round(notes.reduce((s2, n) => s2 + n.dur, 0) / notes.length)} тиков формата`);
  }
}

// ── main ────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
if (argv[0] === 'inspect' && argv[1] !== undefined) {
  inspect(resolve(process.cwd(), argv[1]));
} else if (argv[0] === 'region' && argv.length >= 5) {
  inspectRegion(resolve(process.cwd(), argv[1]), Number(argv[2]), Number(argv[3]), argv[4].split(',').map(Number));
} else if (argv.includes('--check')) {
  const built = await buildAll();
  await checkAll(built);
  console.log(`--check: ${built.files.length} таблиц, ${built.totalBytes} байт минифицированных (бюджет ${TABLE_BUDGET_BYTES}) — двусторонняя сверка sources ↔ манифест ↔ LICENSES ↔ шапки сошлась, .mid в dist/ нет`);
} else {
  const built = await buildAll();
  mkdirSync(OUT_DIR, { recursive: true });
  for (const f of built.files) writeFileSync(join(OUT_DIR, f.name), f.text);
  writeFileSync(join(OUT_DIR, 'types.ts'), built.typesText);
  writeFileSync(join(OUT_DIR, 'index.ts'), built.indexText);
  console.log(`сконвертировано: ${built.files.length} таблиц, ${built.totalBytes} байт минифицированных (бюджет ${TABLE_BUDGET_BYTES}) → src/audio/phrases/`);
}
