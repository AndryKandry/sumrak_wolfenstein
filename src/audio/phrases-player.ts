/**
 * Плеер Фраз (ADR-0012 §Г, Ф3): исполняет phrase-таблицы ритм-секции —
 * ноты из вендоренных CC0-MIDI (src/audio/phrases/), синтез — наш
 * процедурный WebAudio (ADR-0003).
 *
 * МОДЕЛЬ ИСПОЛНЕНИЯ (ратифицирована владельцем, схема sumrog §22.9): события
 * с УПРЕЖДЕНИЕМ 0,5 с из onSnapshot → trackMood. Позиция в петле — интеграл
 * темпа по кадрам; смена темпа не трогает уже запланированное. Все петли
 * настроения одной длины (4 такта) — партии держат фазу без выравнивания.
 * Планирование без таймеров: tick(now) зовётся из кадрового входа движка,
 * горизонт ≥ 0,5 с; ноты за горизонтом — одноразовые источники через
 * renderSpec (намеренное отступление от «без рестартов», только ритм-секция;
 * дрон/поверхность/«Пелена»/«Враг» — безрестартовые слои ambient.ts).
 *
 * VELOCITY → ГРОМКОСТЬ И ТЕМБР (ревизия II п. 1 «резкость» — главный резерв):
 * velocity Фразы правит гейн ноты и срез фильтра голоса (низкая velocity —
 * темнее и тише, высокая — ярче и громче): динамика исполнения слышна.
 *
 * ГОЛОСА — закрытый набор ADR-0012: ударные kick/snare/hat/openhat/ride/tom/
 * crash (процедурные патчи: шум/тон с огибающими), тональные bass/guitar
 * (saw-партия; гитара — пауэр-аккорд root+квинта+октава). Патчи — данные
 * слоя аудио, внешних файлов нет (ADR-0003).
 *
 * ПАУЗА/ИСХОД (правило ревью волны D): запланированным источникам —
 * stop(now) ВСЕМ (шина фейдится в тишину, обрыв masked), disconnect() —
 * только ещё НЕ звучавшим (atSec > now): размыкание звучащего — щелчок.
 * ГОЛОСОВОЙ БЮДЖЕТ свой (ADR-0012 §Г): при перегрузке пропадает нота, а не
 * выстрел; чистка captures — по atSec + максимальной длительности ноты
 * (протяжные ноты урала звучат дольше пинового окна).
 *
 * БЕЗ АЛЛОКАЦИЙ В ГОРЯЧЕМ ПУТИ (ревью волны D п. 7): setPhrases один раз
 * собирает плоские списки событий (партия/голос/тик/velocity/нота/длительность),
 * tick идёт по индексам без замыканий и Object.entries; setLevels — тремя
 * числами с гейтом по изменению. Без таймеров и слушателей; время — только
 * AudioContext.currentTime.
 */

import { PHRASES } from './phrases';
import { NEUTRAL, renderSpec, VoiceBudget, type ScheduledSpec, type SoundSpec, type SynthEnv } from './synth';

/** Горизонт планирования, с (ратифицировано владельцем: упреждение 0,5 с). */
const HORIZON_SEC = 0.5;
/** Бюджет голосов музыки (ADR-0012 §Г): при перегрузке пропадает нота. */
const MUSIC_VOICES = 12;
/** Партии — закрытый набор (порядок = порядок планирования). */
const PARTIES = ['drums', 'bass', 'guitar'] as const;
type Party = (typeof PARTIES)[number];

/** Плоское событие ударных: голос + тик + velocity (собрано setPhrases). */
interface DrumEvent {
  readonly voice: string;
  readonly tick: number;
  readonly vel: number;
}
/** Плоское событие тональной партии: голос + тик + velocity + нота + длит. */
interface NoteEvent {
  readonly voice: 'bass' | 'guitar';
  readonly tick: number;
  readonly vel: number;
  readonly note: number;
  readonly durTicks: number;
}
/** Плоская партия: события одной Фразы, собранные один раз (tick — без аллокаций). */
interface FlatParty {
  readonly loopTicks: number;
  readonly drums: readonly DrumEvent[];
  readonly notes: readonly NoteEvent[];
}

/** MIDI-нота → частота, Гц (нота 69 = 440 Гц). */
function midiHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

/**
 * Патчи ударных (ADR-0003: синтез наш). vel 0..1 — из velocity Фразы:
 * громкость и яркость голоса растут с velocity (ревизия II п. 1 «резкость»).
 * Гейны снижены ≈ −4.5 дБ от первых набросков (ревью волны D HIGH: полный
 * граф «постель + плеер» держит пик < −2 дБFS при громкости 0.8 во всех
 * 12 случаях — 6 настроений × покой/бой).
 */
function drumPatch(voice: string, vel: number): SoundSpec {
  const v = Math.max(0.25, Math.min(1, vel));
  switch (voice) {
    case 'kick':
      return [{ kind: 'tone', f0: 92, f1: 46, dur: 0.16, gain: 0.3 * v, wave: 'sine' }];
    case 'snare':
      return [
        { kind: 'noise', f0: 1800, dur: 0.16, gain: 0.2 * v, filterType: 'bandpass', filterQ: 1 },
        { kind: 'tone', f0: 186, dur: 0.09, gain: 0.1 * v, wave: 'triangle' },
      ];
    case 'hat':
      return [{ kind: 'noise', f0: 7000, dur: 0.045, gain: 0.11 * v, filterType: 'highpass' }];
    case 'openhat':
      return [{ kind: 'noise', f0: 6200, dur: 0.26, gain: 0.09 * v, filterType: 'highpass' }];
    case 'ride':
      return [
        { kind: 'noise', f0: 4800, dur: 0.55, gain: 0.07 * v, filterType: 'bandpass', filterQ: 2.5 },
        { kind: 'tone', f0: 740, dur: 0.35, gain: 0.035 * v, wave: 'sine' },
      ];
    case 'tom':
      return [{ kind: 'tone', f0: 150, f1: 96, dur: 0.22, gain: 0.19 * v, wave: 'sine' }];
    case 'crash':
      return [{ kind: 'noise', f0: 3800, dur: 0.9, gain: 0.13 * v, filterType: 'highpass' }];
    default:
      return [];
  }
}

/** Патч баса: saw-нота, velocity → громкость и срез lowpass (тембр). */
function bassPatch(noteHz: number, durSec: number, vel: number): SoundSpec {
  const v = Math.max(0.25, Math.min(1, vel));
  return [{
    kind: 'tone',
    f0: noteHz,
    dur: durSec,
    gain: 0.18 * (0.45 + 0.55 * v),
    wave: 'sawtooth',
    filterType: 'lowpass',
    filterF0: 240 + 520 * v,
    filterQ: 0.8,
  }];
}

/**
 * Патч гитары: пауэр-аккорд (root + квинта + октава, saw) через lowpass —
 * рок-середина мягкая; velocity → громкость и срез (тембр). durSec — длина
 * ноты из таблицы; bandHz — центр рок-середины пресета.
 */
function guitarPatch(noteHz: number, durSec: number, vel: number, bandHz: number): SoundSpec {
  const v = Math.max(0.25, Math.min(1, vel));
  const g = 0.055 * (0.4 + 0.6 * v);
  const cut = bandHz * (0.8 + 0.8 * v);
  return [
    { kind: 'tone', f0: noteHz, dur: durSec, gain: g, wave: 'sawtooth', filterType: 'lowpass', filterF0: cut, filterQ: 0.7 },
    { kind: 'tone', f0: noteHz * 1.4983, dur: durSec, gain: g * 0.8, wave: 'sawtooth', filterType: 'lowpass', filterF0: cut, filterQ: 0.7 },
    { kind: 'tone', f0: noteHz * 2, dur: durSec, gain: g * 0.7, wave: 'sawtooth', filterType: 'lowpass', filterF0: cut, filterQ: 0.7 },
  ];
}

/** Запланированная нота: spec + время старта + метка + макс. длительность. */
interface ScheduledNote {
  readonly spec: ScheduledSpec;
  readonly atSec: number;
  readonly maxDurSec: number;
  readonly label: string;
}

/**
 * Плеер Фраз — исполняет phrase-таблицы настроения (см. шапку). Собирается
 * один раз на Рейд (вход в Рейд, как граф эмбиента — не в горячем пути);
 * кадровый вход — tick(now) из trackMood. Порядок движка (main.ts):
 * setRaidAudioShown(true) МОЖЕТ прийти до первого onSnapshot — start()
 * применяет активность к мастеру сразу (ревью CRITICAL: иначе ритм молчал
 * весь Рейд до паузы/резюма).
 */
export class PhrasePlayer {
  private env: SynthEnv | null = null;
  private master: GainNode | null = null;
  /** Гейны партий (кроссфейд гитары). */
  private readonly partyGains = new Map<Party, GainNode>();
  /** Запланированные ноты горизонта — снимаются на паузе. */
  private readonly captures: ScheduledNote[] = [];
  /** Свой бюджет голосов музыки: перегрузка роняет ноту, не выстрел. */
  private readonly budget = new VoiceBudget(MUSIC_VOICES);

  private flat: Partial<Record<Party, FlatParty>> | null = null;
  private phraseIdsRef: { readonly drums: string; readonly bass: string; readonly guitar?: string } | null = null;
  /** Темп (BPM): позиция в петле — интеграл темпа по кадрам (tick). */
  private bpm = 120;
  /** Позиция исполнения в АБСОЛЮТНЫХ тиках (интеграл темпа, без заворота). */
  private absPos = 0;
  /** До какого абсолютного тика всё запланировано. */
  private scheduledUntil = 0;
  private combat = 0;
  private levels = { guitarIdle: 0, guitarGain: 0.12, guitarBandHz: 1200 };
  private active = false;
  private lastNow = -1;

  /** Текущее значение гейна мастера (пин смоука: порядок движка main.ts). */
  masterGainValue(): number {
    return this.master === null ? -1 : this.master.gain.value;
  }

  /**
   * Метки и времена запланированных нот (тестовый аксессор смоука, ревью NIT:
   * вместо expando-метки на нативном AudioScheduledSourceNode). Только живые
   * captures — отзвучавшие чистятся по atSec + maxDurSec.
   */
  scheduledNotes(): readonly { label: string; atSec: number; spec: ScheduledSpec }[] {
    return this.captures.map((c) => ({ label: c.label, atSec: c.atSec, spec: c.spec }));
  }

  /**
   * Собрать граф плеера (один раз на Рейд) под `dest`. Активность, пришедшая
   * ДО сборки (setRaidAudioShown(true) до первого onSnapshot — порядок
   * main.ts), применяется к мастеру сразу (ревью CRITICAL).
   * Бюджет голосов музыки — свой (ADR-0012 §Г): перегрузка роняет ноту.
   */
  start(env: SynthEnv, dest: AudioNode): void {
    if (this.master !== null) return;
    this.env = env;
    const master = env.ctx.createGain();
    master.gain.value = this.active ? 1 : 0;
    master.connect(dest);
    this.master = master;
    for (const party of PARTIES) {
      const gain = env.ctx.createGain();
      gain.gain.value = party === 'guitar' ? this.levels.guitarIdle + (this.levels.guitarGain - this.levels.guitarIdle) * this.combat : 1;
      gain.connect(master);
      this.partyGains.set(party, gain);
    }
  }

  /** Фразы пресета настроения: id → плоские списки событий (гейт по строке). */
  setPhrases(ids: { readonly drums: string; readonly bass: string; readonly guitar?: string }): void {
    // Гейт по ССЫЛКЕ на phrases-объект пресета (ревью п. 8: конкатенация ключа
    // в горячем пути — аллокация каждый кадр); смена объекта = смена Фраз.
    if (this.phraseIdsRef === ids) return;
    this.phraseIdsRef = ids;
    const drums = PHRASES[ids.drums];
    const bass = PHRASES[ids.bass];
    const guitar = ids.guitar !== undefined ? PHRASES[ids.guitar] : undefined;
    if (drums === undefined || bass === undefined) {
      throw new Error(`PhrasePlayer: Фраза не найдена в реестре — ${ids.drums} / ${ids.bass}`);
    }
    const flat: Partial<Record<Party, FlatParty>> = {};
    // Плоские списки — один раз (ревью волны D п. 7: в tick — только индексы).
    flat.drums = {
      loopTicks: drums.loopTicks,
      drums: Object.entries(drums.drums ?? {}).flatMap(([voice, hits]) =>
        hits.map((h) => ({ voice, tick: h[0], vel: h[1] / 127 }))),
      notes: [],
    };
    flat.bass = {
      loopTicks: bass.loopTicks,
      drums: [],
      notes: Object.entries(bass.notes ?? {}).flatMap(([voice, notes]) =>
        voice === 'bass' ? notes.map((n) => ({ voice: 'bass' as const, tick: n[0], vel: n[1] / 127, note: n[2], durTicks: n[3] })) : []),
    };
    if (guitar !== undefined) {
      flat.guitar = {
        loopTicks: guitar.loopTicks,
        drums: [],
        notes: Object.entries(guitar.notes ?? {}).flatMap(([voice, notes]) =>
          voice === 'guitar' ? notes.map((n) => ({ voice: 'guitar' as const, tick: n[0], vel: n[1] / 127, note: n[2], durTicks: n[3] })) : []),
      };
    }
    this.flat = flat;
    // Петли настроения одной длины — фаза партий сбрасывается вместе.
    this.scheduledUntil = this.absPos;
  }

  /** Темп пресета (BPM); смена темпа не трогает уже запланированное. */
  setTempo(bpm: number): void {
    if (this.bpm === bpm) return;
    this.bpm = Math.max(20, Math.min(400, bpm));
  }

  /** Уровни гитарного кроссфейда пресета; пишет узел с гейтом по изменению. */
  setLevels(guitarIdle: number, guitarGain: number, guitarBandHz: number): void {
    const cur = this.levels;
    if (cur.guitarIdle === guitarIdle && cur.guitarGain === guitarGain && cur.guitarBandHz === guitarBandHz) return;
    this.levels = { guitarIdle, guitarGain, guitarBandHz };
    const gain = this.partyGains.get('guitar');
    if (gain !== undefined && this.env !== null) {
      gain.gain.setTargetAtTime(
        this.levels.guitarIdle + (this.levels.guitarGain - this.levels.guitarIdle) * this.combat,
        this.env.ctx.currentTime,
        0.1,
      );
    }
  }

  /** Накал боя: гитара входит кроссфейдом громкости (как гитара-слой 382). */
  setCombat(combat: number): void {
    const value = Math.max(0, Math.min(1, combat));
    if (this.combat === value || this.master === null || this.env === null) return;
    this.combat = value;
    const gain = this.partyGains.get('guitar');
    if (gain !== undefined) {
      gain.gain.setTargetAtTime(
        this.levels.guitarIdle + (this.levels.guitarGain - this.levels.guitarIdle) * value,
        this.env.ctx.currentTime,
        0.1,
      );
    }
  }

  /** Рейд идёт / пауза-исход: пауза снимает запланированное (ADR-0012 §Г). */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (this.master === null || this.env === null) return;
    const now = this.env.ctx.currentTime;
    this.master.gain.setTargetAtTime(active ? 1 : 0, now, 0.1);
    if (!active) {
      // Правило ревью волны D: stop(now) ВСЕМ запланированным (шина фейдится —
      // обрыв masked); disconnect() только ещё НЕ звучавшим (atSec > now) —
      // размыкание уже звучащего источника даёт щелчок.
      for (const capture of this.captures) {
        const notStarted = capture.atSec > now;
        for (const source of capture.spec.sources) {
          try {
            source.stop(now);
            if (notStarted) source.disconnect();
          } catch {
            // не запущен — не ошибка
          }
        }
      }
      this.captures.length = 0;
      this.scheduledUntil = this.absPos;
      this.lastNow = now;
    }
  }

  /** Кадровый вход: продвинуть позицию и запланировать ноты горизонта. */
  tick(now: number): void {
    if (this.env === null || this.master === null || this.flat === null || !this.active) {
      this.lastNow = now;
      return;
    }
    const dt = this.lastNow < 0 ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    const ticksPerSec = this.bpm / 60 * 480;
    this.absPos += dt * ticksPerSec;
    const horizonAbs = this.absPos + HORIZON_SEC * ticksPerSec;

    for (const party of PARTIES) {
      const flat = this.flat[party];
      const gain = this.partyGains.get(party);
      if (flat === undefined || gain === undefined) continue;
      for (const e of flat.drums) {
        this.scheduleDrum(e, flat.loopTicks, ticksPerSec, now, this.absPos, this.scheduledUntil, party, gain);
      }
      for (const e of flat.notes) {
        this.scheduleNote(e, flat.loopTicks, ticksPerSec, now, this.absPos, this.scheduledUntil, party, gain, this.levels.guitarBandHz);
      }
    }
    this.scheduledUntil = horizonAbs;
    // Чистка captures: нота живёт до atSec + maxDurSec (+ хвост 0.1 с) —
    // протяжные ноты урала не чистятся раньше конца звучания (ревью LOW).
    for (let i = this.captures.length - 1; i >= 0; i--) {
      const c = this.captures[i]!;
      if (c.atSec + c.maxDurSec + 0.1 < now) this.captures.splice(i, 1);
    }
  }

  /** Ударные: патч по голосу — без замыканий (плоский список, ревью п. 7). */
  private scheduleDrum(
    e: DrumEvent,
    loopTicks: number,
    ticksPerSec: number,
    now: number,
    absPos: number,
    prevHorizon: number,
    party: Party,
    gain: GainNode,
  ): void {
    const hitAbs = this.firstOccurrence(e.tick, loopTicks, prevHorizon, ticksPerSec, absPos);
    if (hitAbs === null) return;
    const when = now + Math.max(0, hitAbs - absPos) * (60 / (this.bpm * 480));
    const spec = drumPatch(e.voice, e.vel);
    let maxDurSec = 0;
    for (const layer of spec) maxDurSec = Math.max(maxDurSec, layer.dur);
    this.emit(spec, when, maxDurSec, `${party}:${e.voice}`, gain);
  }

  /** Тональные: патч по ноте и длительности из таблицы. */
  private scheduleNote(
    e: NoteEvent,
    loopTicks: number,
    ticksPerSec: number,
    now: number,
    absPos: number,
    prevHorizon: number,
    party: Party,
    gain: GainNode,
    bandHz: number,
  ): void {
    const hitAbs = this.firstOccurrence(e.tick, loopTicks, prevHorizon, ticksPerSec, absPos);
    if (hitAbs === null) return;
    const when = now + Math.max(0, hitAbs - absPos) * (60 / (this.bpm * 480));
    const hz = midiHz(e.note);
    const durSec = Math.max(0.03, e.durTicks * (60 / (this.bpm * 480)));
    const spec = e.voice === 'bass'
      ? bassPatch(hz, durSec, e.vel)
      : guitarPatch(hz, durSec, e.vel, bandHz);
    let maxDurSec = 0;
    for (const layer of spec) maxDurSec = Math.max(maxDurSec, layer.dur);
    this.emit(spec, when, maxDurSec, `${party}:${e.voice}`, gain);
  }

  /**
   * Первое вхождение ноты в окне планирования (prevHorizon, horizonAbs];
   * null — за горизонтом или далеко в прошлом (не догоняем). Окно
   * (prevHorizon, horizon] — нота, вошедшая в горизонт между кадрами,
   * планируется СЕЙЧАС (ceil от scheduledUntil перескакивал её — ревью-баг
   * «кик раз в 4 с»); ушедшие дальше absPos − 40 мс — пропуск.
   */
  private firstOccurrence(
    tick: number,
    loopTicks: number,
    prevHorizon: number,
    ticksPerSec: number,
    absPos: number,
  ): number | null {
    const lateTolTicks = 0.04 * ticksPerSec; // ~40 мс — старт/резюм без дыры
    let k = prevHorizon > 0 ? Math.floor((prevHorizon - tick) / loopTicks) + 1 : 0;
    if (k < 0) k = 0;
    let hitAbs = tick + k * loopTicks;
    if (prevHorizon > 0 && hitAbs <= prevHorizon) hitAbs += loopTicks;
    const horizonAbs = absPos + HORIZON_SEC * ticksPerSec;
    if (hitAbs > horizonAbs) return null;
    if (hitAbs < absPos - lateTolTicks) return null; // далеко в прошлом
    return hitAbs;
  }

  /**
   * Исполнить ноту: renderSpec в гейн СВОЕЙ партии — env с подменённым dest
   * и СВОИМ бюджетом голосов (вся цепь спецификации сохраняется: осц →
   * фильтр → огибающая → партия; перегрузка роняет ноту, не выстрел).
   */
  private emit(spec: SoundSpec, when: number, maxDurSec: number, label: string, gain: GainNode): void {
    const env = this.env;
    if (env === null) return;
    const capture: ScheduledSpec = { atSec: when, sources: [] };
    renderSpec({ ctx: env.ctx, noise: env.noise, voices: this.budget, dest: gain }, spec, NEUTRAL, when - env.ctx.currentTime, capture);
    // Метка голоса — в capture.tag (типизированное поле ScheduledSpec; ревью
    // NIT: expando на нативном AudioScheduledSourceNode запрещён)
    capture.tag = label;
    this.captures.push({ spec: capture, atSec: when, maxDurSec, label });
  }

  /** Погасить плеер: снять запланированное и разобрать граф. */
  dispose(): void {
    this.setActive(false);
    for (const gain of this.partyGains.values()) gain.disconnect();
    this.partyGains.clear();
    if (this.master !== null) this.master.disconnect();
    this.master = null;
    this.env = null;
    this.flat = null;
    this.phraseIdsRef = null;
    this.absPos = 0;
    this.scheduledUntil = 0;
    this.combat = 0;
    this.lastNow = -1;
  }
}

