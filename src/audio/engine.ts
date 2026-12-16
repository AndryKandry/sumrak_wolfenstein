/**
 * AudioEngine (SUMWOLF-12): владелец AudioContext, мастер-громкости и
 * разбора снапшота. Политики:
 *  - АВТОПЛЕЙ: контекст создаётся и возобновляется по первому user gesture —
 *    одноразовые слушатели жеста, которые движок вешает сам и снимает после
 *    первого срабатывания (висящих listeners нет). До жеста всё — тихий no-op
 *    без ошибок в консоли; в Node (смоук) движок живёт без AudioContext.
 *  - КУРСОР СОБЫТИЙ: seq последнего показанного события (ADR-0004 п. 12) —
 *    презентационное состояние аудио; в первом снапшоте Рейда курсор = seq
 *    последнего события, историю не проигрывают. Курсор ведётся даже без
 *    контекста: включившийся жест не ретранслирует прошлое.
 *  - СЛУШАТЕЛЬ — ВЕДУЩИЙ (ADR-0007 п. 4; SUMWOLF-154): позиция и угол
 *    players[leadPlayerId]. Все звуки мира (двери, сущности, «Шар») и события
 *    ЧУЖИХ оперативников панорамируются и гаснут по дистанции относительно
 *    него; события своего места — «у ушей», как в сингле. Ведущий погиб —
 *    слушатель переходит вместе с кадром: тот же снапшотный путь, своего
 *    состояния «кто слушает» у аудио нет.
 *  - ПРОИЗВОДНЫЕ ЗВУКИ: фронты полей и края списков снапшота (derived-sounds).
 *  - ПОРЯДОК ЗВУКОВ: клик перезарядки, начавшейся тем же тиком sim, что выстрел
 *    (О-19b), планируется за хвостом выстрела/Отказа — AudioContext-время
 *    `start(when)`, без таймеров DOM (SUMWOLF-196). Снятая до старта клика
 *    перезарядка его глушит: пара START/END без призраков.
 *  - ПАРА ПЕРЕЗАРЯДКИ: END — только прозвучавшему старту И завершившейся
 *    перезарядке — ADR-0004 п. 20, SUMWOLF-206. «Завершившаяся» читается с
 *    фронта поля: ствол на фронте вниз тот же (у «Персея» — и Схема) и обойма
 *    выросла (перезарядка начинается всегда с ammo = 0). Снятая сменой ствола
 *    или пересборкой Схемы END не даёт; смена ствола при живом поле — снятие
 *    и старт новой одним тиком sim: клик — новой, END снятому не играется.
 *  - ШИНЫ ГРАФА (SUMWOLF-376): разовые звуки — SFX-шина с лимитером (−12 дБ,
 *    ratio 8) в мастер; эмбиент — прямо в мастер, мимо лимитера. Прежде дрон
 *    жил в общем компрессоре и проседал на каждом шаге (ветер «сбивался» при
 *    ходьбе); теперь шаги и эмбиент — отдельные узлы, а общий пик держит
 *    предохранитель на выходе (−3 дБ). РОК-ревизия звука (SUMWOLF-382, пробник
 *    tmp/audio-382) — МИКС-ДИСЦИПЛИНА: при громкости 0.8 (умолчание) худший
 *    пик эмбиента до предохранителя < −2 дБFS (бой, логово, Пелена в полный
 *    рост) — на дефолтной громкости предохранитель НЕ срабатывает, шаги и
 *    выстрелы впереди (SFX-лимитер своей шины). ПРЕДОХРАНИТЕЛЬ ПРИ 1.0
 *    (худший ползунок): редкие транзиенты кика уходят за порог −3 дБ (~1 %
 *    времени боя) — компрессор держит выход ≈ −3.9 дБFS (порог −3 + over/12 −
 *    компенсация автоподъёма), клиппинга нет; гейн-дисциплина в пресетах, у
 *    шины эмбиента своего лимитера нет.
 *  - ЭМБИЕНТ-СЛОИ (SUMWOLF-377; РОК-ревизия 382; ADR-0012 Ф3): RaidAmbient —
 *    «Рейд» (постель: дрон, поверхность), «Зона» (глубина по
 *    Snapshot.map.zones), «Пелена» (Деградация Таймера), «Враг» (аггро
 *    рядом). Все слои — постоянные узлы с кроссфейдом setTargetAtTime, при
 *    ходьбе не рестартуют; каждый вход гейтирован (клетка, квант
 *    накала/Деградации) — кадр без изменений слоёв не пишет ни параметра.
 *  - ФРАЗЫ (ADR-0012 §Г, Ф3): плеер PhrasePlayer исполняет phrase-таблицы
 *    ритм-секции и гитары (ноты из вендоренных CC0-MIDI через
 *    third_party/midi/), события с упреждением 0,5 с из onSnapshot; шина
 *    Фраз — под stage-тримом (этап evacuate глушит их вместе с постелью);
 *    снятие на паузе/исходе — stop(now) запланированным.
 *  - ПРОИЗВОДИТЕЛЬНОСТЬ: события группируются по стволу и цели за разбор
 *    снапшота (автомат даёт несколько playerShot за кадр, «Марсельеза» —
 *    до пяти enemyHit), бюджет голосов, общий буфер шума; в горячем пути нет
 *    таймеров и слушателей, таблицы наблюдения чистятся за тот же проход.
 */

import type { AudioHandle } from './api';
import { RaidAmbient } from './ambient';
import { PhrasePlayer } from './phrases-player';
import {
  DOOR_OPENING,
  ENEMY_ALERT,
  OPERATIVE_DOWN,
  OUTCOME_SOUNDS,
  PROJECTILE_LAUNCH,
  PUPPETEER_SEEN,
  PUPPET_RISING,
  RELOAD_END,
  RELOAD_START,
  STEP,
  TIMER_WARN,
  timerTick,
} from './derived-sounds';
import { EVENT_SOUNDS } from './event-sounds';
import { COMBAT, raidMoodOf, zoneDepthAt, type RaidMoodId } from './mood-presets';
import { BEAT, DEFAULT_MOOD_ID, MOODS, STAGE_TRIM } from './mood-presets';
import type { RaidStage } from '../sim/types';
import { DIFFICULTY } from '../sim/data/stats';
import { UI_CLICK, UI_CONFIRM, UI_DENY, UI_HOVER } from './ui-sounds';
import { shotSound, shotSoundKey } from './weapon-sounds';
import {
  createNoiseBuffer,
  renderSpec,
  specTailSec,
  VoiceBudget,
  type ScheduledSpec,
  type SoundParams,
  type SoundSpec,
  type SynthEnv,
} from './synth';
import { isBossKind, leadOf, type EntitySnapshot, type PlayerId, type PlayerSnapshot, type RaidOutcome, type SimEvent, type Snapshot } from '../sim/types';

/** Общая громкость до mute: по умолчанию, ui меняет ползунком. */
const DEFAULT_VOLUME = 0.8;
/** Предел одновременных голосов: лишние слои молча пропадают. */
const MAX_VOICES = 24;
/** Доля Таймера, ниже которой тикаем и включаем тревогу (DESIGN §4.9.6). */
const TIMER_WARN_RATIO = 0.25;
/** Ниже этой доли тик чаще. */
const TIMER_FAST_RATIO = 0.1;
/** Период тика Таймера, с. */
const TIMER_TICK_SEC = 0.5;
const TIMER_TICK_FAST_SEC = 0.22;
/** Минимальная пауза между шагами, с. */
const STEP_MIN_SEC = 0.26;
/** Длительность общего буфера шума, с. */
const NOISE_SECONDS = 2;
/** Шаг квантования накала боя: меньше шага — таргеты слоя не переписываются. */
const COMBAT_QUANTUM = 0.1;
/** Шаг квантования Деградации: Пелена пишется порогово, не каждый кадр. */
const DEGRADATION_QUANTUM = 0.05;
/**
 * Компенсация автоподъёма предохранителя: DynamicsCompressor при
 * −3 дБ/knee 3/ratio 12 добавляет +1,10 дБ — гасим той же долей (пик
 * общего выхода остаётся ≈ −2,2 дБFS, клиппинга нет).
 */
const SAFETY_MAKEUP = Math.pow(10, -1.1 / 20);

/** Ключи localStorage: mute и громкость переживают страницу (контракт с ui). */
const STORAGE_MUTED = 'sumwolf:audio:muted';
const STORAGE_VOLUME = 'sumwolf:audio:volume';

/** Запись наблюдения за сущностью — обновляется на месте, без аллокаций. */
interface WatchEntry {
  /** Номер снапшота, где сущность была в последний раз: по нему чистится таблица. */
  frame: number;
  puppet: string | undefined;
  alerted: boolean | undefined;
  /** «Уже объявлен» — появление Кукловода считается один раз за Рейд. */
  seen: boolean;
}

/** Запись наблюдения за дверью. */
interface DoorEntry {
  state: string;
  frame: number;
}

/**
 * Группировка выстрелов за разбор снапшота: ствол и Схема → сколько раз.
 * Группы разделяются по месту отряда (SUMWOLF-154): два оперативника с одним
 * стволом в одном тике — два звука в двух местах, а не один посередине.
 */
interface ShotGroup {
  weaponId: string;
  schemeId: string | undefined;
  count: number;
  /** Позиция стрелка в тике снапшота — место звука чужой очереди. */
  x: number;
  y: number;
}

/** Группировка попаданий за разбор: враг → сумма урона и место. */
interface HitGroup {
  damage: number;
  x: number;
  y: number;
}

/** Тот же состав, что SoundParams, но перезаписываемый: объект один на движок. */
interface ParamsBox {
  pan: number;
  dist: number;
  intensity: number;
}

const NEUTRAL_PARAMS: SoundParams = { pan: 0, dist: 0, intensity: 1 };

export class AudioEngine implements AudioHandle {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private env: SynthEnv | null = null;
  /** Эмбиент-микшер: слои «Рейд (постель)/Зона/Пелена/Враг», кроссфейд без рестартов. */
  private readonly ambient = new RaidAmbient();
  /** Плеер Фраз (ADR-0012 §Г): ритм-секция и гитара — ноты из phrase-таблиц. */
  private readonly phrases = new PhrasePlayer();
  /** Трим-шина Фраз (этап Рейда — evacuate глушит их вместе с постелью). */
  private phrasesTrim: GainNode | null = null;
  private phrasesStage: RaidStage = 'hunt';

  /**
   * Слои эмбиента — производные поля снапшота (SUMWOLF-377). Пресет задаётся
   * один раз на Рейд — ключом RAID_MAPS в beginRaid; зона — только на смене
   * клетки; накал боя и Деградация — порогово (квант ниже): кадр без
   * изменений слоёв параметров эмбиента не касается вовсе.
   */
  private moodId: RaidMoodId | null = null;
  private moodCellX = NaN;
  private moodCellY = NaN;
  private moodCombat = -1;
  private moodDegradation = -1;

  private muted = false;
  /** Общая громкость до mute; читается ui через геттер `volume`. */
  private volumeValue = DEFAULT_VOLUME;
  /** Эмбиент и тики Таймера — только пока Рейд идёт (пауза, экран исхода). */
  private raidAudioActive = false;

  /** Курсор событий — seq последнего показанного (ADR-0004 п. 12). */
  private seqCursor: number | null = null;
  /** Номер разбора снапшота: метка свежести записей наблюдения. */
  private frameNo = 0;

  // Слушатель — Ведущий (ADR-0007 п. 4): точка отсчёта панорамы и дистанции.
  private playerX = 0;
  private playerY = 0;
  private playerAngle = 0;
  /** Номер места слушателя: «свои» события узнаются по playerId. */
  private leadId: PlayerId = 0;
  /**
   * Место звука — один переиспользуемый объект (SUMWOLF-154): заполняется на
   * месте, в горячем пути аллокаций нет. renderSpec читает параметры синхронно
   * внутри `play`, хранить ссылку некому; наружу отдаётся как SoundParams —
   * перезапись через тип не видна.
   */
  private readonly params: ParamsBox = { pan: 0, dist: 0, intensity: 1 };
  /** Гибель оперативника — фронт players[].dead по местам (id === индексу). */
  private readonly deadSeen: boolean[] = [];

  // Производные состояния — фронты полей и края списков.
  private timerWarned = false;
  private lastTimerTickSec = -Infinity;
  private reloading = false;
  /**
   * Ключ перезарядки (ствол; у «Персея» — и Схема) и обойма её фронта
   * (SUMWOLF-206): END — только завершившейся, и различает это без событий
   * sim. Ключ держится парой полей, не строкой: живое поле перезарядки
   * сравнивается каждый кадр, конкатенация в горячем пути не нужна.
   * Заполняются ТОЛЬКО на фронте появления reloadProgress (до проверки
   * контекста), чистятся в clearRaidState; между перезарядками держат
   * последний фронт — на фронте вниз их сверяют с снапшотом.
   */
  private reloadWeapon = '';
  private reloadScheme: string | undefined;
  private reloadAmmo = 0;
  /**
   * Клик перезарядки ждёт хвоста выстрела, начавшего её тем же тиком sim
   * (О-19b; находка гейта SUMWOLF-194): событие шага видно с tick + 1, поэтому
   * если в разборе фронта выстрела не оказалось, клик не планируется вовсе —
   * ждёт соседний тик (reloadWaiting). Без выстрела (страховка пустой обоймы
   * без запаса, ящик патронов) клик уходит со следующим тиком как есть.
   * Время — только AudioContext (start(when)), таймеров нет.
   */
  private reloadWaiting = false;
  /** Тик снапшота, где фронт перезарядки ждал события выстрела. */
  private reloadWaitingTick = 0;
  /**
   * Захват запланированного старта перезарядки (synth.ts, ScheduledSpec):
   * переиспользуемый — старт один за перезарядку. Пустой список и время в
   * прошлом означают «старт уже звучал»; время в будущем — старт ещё не играл и
   * может быть заглушен, если перезарядку сняли (смена ствола, ADR-0004 п. 20).
   */
  private readonly reloadStartCapture: ScheduledSpec = { atSec: 0, sources: [] };
  /**
   * Ячейка и последний шаг каждого места (SUMWOLF-154): индекс — номер места
   * (players[i].id === i). undefined — места ещё не было в кадре: первый кадр
   * Рейда — позиция, а не шаг.
   */
  private readonly stepCells: (string | undefined)[] = [];
  private readonly stepSecs: number[] = [];
  private outcomeShown: RaidOutcome | '' = '';
  private readonly entityWatch = new Map<number, WatchEntry>();
  private readonly doorWatch = new Map<string, DoorEntry>();
  private readonly projectileWatch = new Map<number, number>();
  /** Группы за разбор снапшота — переиспользуются, растёт только содержимое. */
  private readonly shotGroups = new Map<number, Map<string, ShotGroup>>();
  /** Выстрел этого разбора были: вход в playShotGroups без обхода пустых карт. */
  private shotsHeard = false;
  private readonly hitGroups = new Map<number, HitGroup>();

  /** Слушатель жеста: один на движок, снимается после первого срабатывания. */
  private readonly onGesture = (): void => {
    this.unbindGesture(); // первый жест: слушатели больше не нужны
    this.unlock();
  };
  private gestureBound = false;

  constructor() {
    const storedMuted = readStorage(STORAGE_MUTED);
    if (storedMuted === '1') this.muted = true;
    const storedVolume = readStorage(STORAGE_VOLUME);
    if (storedVolume !== null) {
      const parsed = Number(storedVolume);
      if (Number.isFinite(parsed)) this.volumeValue = clampVolume(parsed);
    }
    this.bindGesture();
  }

  // ── Жизненный цикл ───────────────────────────────────────────────────────

  init(): void {
    this.ensureCtx();
  }

  /** По первому user gesture: создать контекст, если нет, и возобновить. */
  unlock(): void {
    const ctx = this.ensureCtx();
    if (ctx !== null && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  }

  dispose(): void {
    this.unbindGesture();
    this.clearRaidState();
    if (this.ctx !== null) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
    this.env = null;
  }

  /**
   * Контекст, мастер, шум, эмбиент — один раз; без жеста остаётся suspended.
   * WebAudio недоступен (headless, старый браузер) — движок живёт в тишине:
   * null вместо контекста, все звуки — no-op, ошибок в консоли нет.
   */
  private ensureCtx(): AudioContext | null {
    if (this.ctx !== null) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    // Предохранитель на общем выходе: держит пик у клиппинга (эмбиент идёт
    // мимо лимитера SFX), в обычной игре ниже порога — не срабатывает.
    // DynamicsCompressor всегда добавляет автоподъём (+1,10 дБ при −3/3/12;
    // у лимитера SFX +5,11 дБ): после предохранителя — компенсирующий gain.
    const safety = ctx.createDynamicsCompressor();
    safety.threshold.value = -3;
    safety.knee.value = 3;
    safety.ratio.value = 12;
    safety.attack.value = 0.002;
    safety.release.value = 0.25;
    const makeup = ctx.createGain();
    makeup.gain.value = SAFETY_MAKEUP;
    master.connect(safety);
    safety.connect(makeup);
    makeup.connect(ctx.destination);

    // SFX-шина: все разовые звуки — выстрелы, шаги, события, ui. Лимитер стоит
    // ТОЛЬКО здесь (SUMWOLF-376): эмбиент подключён прямо к мастеру, шаг или
    // очередь больше не вдавливают его. Прежде дрон жил в общем компрессоре
    // (порог −12 дБ, ratio 8): постель 0.8 амплитуды держала компрессор
    // нажатым постоянно (~7 дБ), пик шага давал ещё ~3 дБ просадки за 3 мс
    // атаки с release 150 мс — «ветер сбивается при ходьбе».
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 6;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(master);

    this.ctx = ctx;
    this.master = master;
    this.env = {
      ctx,
      dest: limiter,
      noise: createNoiseBuffer(ctx, NOISE_SECONDS),
      voices: new VoiceBudget(MAX_VOICES),
    };
    return ctx;
  }

  /** Слушатели жеста: pointerdown, keydown, touchstart — снимаются первыми же. */
  private bindGesture(): void {
    if (this.gestureBound || typeof window === 'undefined') return;
    window.addEventListener('pointerdown', this.onGesture, { passive: true });
    window.addEventListener('keydown', this.onGesture);
    window.addEventListener('touchstart', this.onGesture, { passive: true });
    this.gestureBound = true;
  }

  private unbindGesture(): void {
    if (!this.gestureBound || typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    window.removeEventListener('touchstart', this.onGesture);
    this.gestureBound = false;
  }

  // ── mute / громкость (контракт с ui) ─────────────────────────────────────

  get isMuted(): boolean {
    return this.muted;
  }

  get volume(): number {
    return this.volumeValue;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    writeStorage(STORAGE_MUTED, muted ? '1' : '0');
    this.applyMasterGain();
  }

  /** Переключить mute; возвращает новое состояние — для кнопки ui. */
  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setVolume(volume: number): void {
    this.volumeValue = clampVolume(volume);
    writeStorage(STORAGE_VOLUME, String(this.volumeValue));
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (this.master === null || this.ctx === null) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volumeValue, this.ctx.currentTime, 0.02);
  }

  // ── Звуки интерфейса (UiAudio) ───────────────────────────────────────────

  uiClick(): void {
    this.play(UI_CLICK);
  }

  uiHover(): void {
    this.play(UI_HOVER);
  }

  uiConfirm(): void {
    this.play(UI_CONFIRM);
  }

  uiDeny(): void {
    this.play(UI_DENY);
  }

  // ── Рейд ─────────────────────────────────────────────────────────────────

  /**
   * Новый Рейд: курсор с нуля, наблюдения чисты, эмбиент соберётся заново.
   * `raidId` — ключ RAID_MAPS (data/raids.ts): по нему эмбиент берёт пресет
   * настроения (SUMWOLF-377). Не подан — DEFAULT_MOOD_ID.
   */
  beginRaid(raidId?: string): void {
    this.clearRaidState();
    this.raidAudioActive = true;
    this.moodId = raidMoodOf(raidId);
  }

  setRaidAudioActive(active: boolean): void {
    this.raidAudioActive = active;
    this.ambient.setActive(active);
    this.phrases.setActive(active); // пауза/исход: запланированные ноты снимаются (ADR-0012 §Г)
  }

  /** Курсор, таблицы наблюдения и производные флаги — чистый Рейд. */
  private clearRaidState(): void {
    this.seqCursor = null;
    this.frameNo = 0;
    this.timerWarned = false;
    this.lastTimerTickSec = -Infinity;
    this.reloading = false;
    this.reloadWeapon = '';
    this.reloadScheme = undefined;
    this.reloadAmmo = 0;
    this.reloadWaiting = false;
    this.cancelPendingReloadStart(); // запланированный старт чужого Рейда не звучит
    this.stepCells.length = 0;
    this.stepSecs.length = 0;
    this.outcomeShown = '';
    this.deadSeen.length = 0;
    this.shotsHeard = false;
    this.moodId = null;
    this.moodCellX = NaN;
    this.moodCellY = NaN;
    this.moodCombat = -1;
    this.moodDegradation = -1;
    this.entityWatch.clear();
    this.doorWatch.clear();
    this.projectileWatch.clear();
    this.shotGroups.clear();
    this.hitGroups.clear();
    this.ambient.dispose();
    this.phrases.dispose();
  }

  /**
   * Разбор снапшота — один вызов на кадр (ADR-0006 п. 6). Без контекста
   * курсор всё равно ведётся: история не проиграется после первого жеста.
   *
   * Слушатель читается ДО всех звуков кадра и только из снапшота: Ведущий
   * погиб — в этом же кадре слушатель уже на следующем живом (ADR-0007 п. 4),
   * и события тика, включая гибель чужого места, позиционируются от него.
   * Своего состояния «кто слушает» аудио не держит.
   */
  onSnapshot(snap: Snapshot): void {
    this.frameNo++;
    // Слушатель — Ведущий, players[leadPlayerId] (по инварианту players[i].id
    // === i, sim/types.ts). Снапшот без Ведущего — ошибка данных снапшота с
    // именем поля, как в render и ui (leadOf); сокращения сингла в контракте
    // больше нет (SUMWOLF-163), фолбека ни на что не осталось.
    const lead = leadOf(snap);
    // Смена Ведущего (гибель места): трекеры, привязанные к слушателю,
    // перебазируются ДО всех звуков кадра — их фронты принадлежали прежнему
    // месту (rebaseTrackerState).
    const leadChanged = this.frameNo > 1 && this.leadId !== lead.id;
    this.leadId = lead.id;
    this.playerX = lead.x;
    this.playerY = lead.y;
    this.playerAngle = lead.angle;
    if (this.seqCursor === null) {
      // Первый снапшот Рейда: курсор = seq последнего события (sim/types.ts,
      // «правила канала») — историю не проигрывают.
      let maxSeq = 0;
      for (const e of snap.events) if (e.seq > maxSeq) maxSeq = e.seq;
      this.seqCursor = maxSeq;
    }
    if (leadChanged) this.rebaseTrackerState(lead);
    this.trackMood(snap);
    this.trackTimer(snap);
    this.trackReload(snap, lead);
    this.trackOperativeDown(snap);
    this.trackSteps(snap);
    this.trackEntities(snap);
    this.trackDoors(snap);
    this.trackProjectiles(snap);
    this.trackOutcome(snap);
    // ДО playEvents: хвост выстрела берётся из событий правее курсора, а курсор
    // двигает playEvents — позже в этом же разборе хвост уже не виден.
    this.settleReload(snap);
    this.playEvents(snap);
  }

  /**
   * Перебазлайн производных трекеров при смене Ведущего (SUMWOLF-154, гейт).
   * Фронты перезарядки принадлежали прежнему месту: без сброса новый слушатель
   * получает фантомный END чужой перезарядки (ключ и обойма перешли от места,
   * которое он не начинал) и поздний START перезарядки, которую он не слышал с
   * фронта вверх. Ключ держится по ТЕКУЩЕМУ стволу нового слушателя: идущая
   * под камерой перезарядка известна (путь «новой без фронта» не срабатывает —
   * позднего START нет), но беззвучна — capture старта пуст, поэтому правило
   * пары «END — только прозвучавшему старту» (ADR-0004 п. 20) END ей не даёт.
   * Пустой ключ вместо этого дал бы ровно поздний START на следующем тике
   * (путь ожидания) — проверено сценой 16. Шаги с SUMWOLF-154 ведутся по
   * местам (trackSteps) и перебазлайна не требуют.
   */
  private rebaseTrackerState(lead: PlayerSnapshot): void {
    this.reloading = lead.reloadProgress !== undefined;
    this.reloadWeapon = lead.weaponId;
    this.reloadScheme = lead.schemeId;
    this.reloadAmmo = lead.ammo;
    this.reloadWaiting = false;
    this.cancelPendingReloadStart(); // незвучавший клик прежнего места не играет
  }

  /**
   * Хвост (с) звуков выстрела и Отказа, которые этот разбор только заводит:
   * события с seq правее курсора (курсор двигает playEvents, поэтому на фронте
   * перезарядки он ещё не двигался) оперативника кадра — по `leadId`
   * (SUMWOLF-154): чужая очередь клик своей перезарядки не сдвигает. Максимум
   * по событиям: у «Персея» выстрел и perseusFailed идут одной парой
   * (sim/weapons.ts). Дорожий путь: зовётся только на фронте перезарядки и на
   * разрешении её ожидания — на обычном кадре скана и аллокаций нет.
   */
  private shotTailOf(snap: Snapshot): number {
    const cursor = this.seqCursor;
    if (cursor === null) return 0;
    let tail = 0;
    for (const event of snap.events) {
      if (event.seq <= cursor) continue;
      if (event.kind === 'playerShot') {
        if (event.playerId !== this.leadId) continue;
        tail = Math.max(tail, specTailSec(shotSound(event.weaponId, event.schemeId)(NEUTRAL_PARAMS)));
      } else if (event.kind === 'perseusFailed') {
        if (event.playerId !== this.leadId) continue;
        tail = Math.max(tail, specTailSec(EVENT_SOUNDS.perseusFailed(NEUTRAL_PARAMS, event)));
      }
    }
    return tail;
  }

  /**
   * Отложенный клик перезарядки (reloadWaiting): в соседнем тике был выстрел —
   * клик уходит за его хвост; выстрела нет (страховка пустой обоймы, ящик
   * патронов) — клик звучит как есть. Пока снапшот на том же тике (кадр без
   * нового тика сима), ждём дальше: событие шага видно с tick + 1, и решать
   * раньше — значит вернуть наложение.
   */
  private settleReload(snap: Snapshot): void {
    if (!this.reloadWaiting) return;
    const tail = this.shotTailOf(snap);
    if (tail <= 0 && snap.tick <= this.reloadWaitingTick) return;
    this.reloadWaiting = false;
    this.playStartOfReload(tail);
  }

  /**
   * Запланировать старт перезарядки со смещением и взять его под захват:
   * снятая раньше старта перезарядка заглушит этот звук (cancelPendingReloadStart).
   */
  private playStartOfReload(offsetSec: number): void {
    this.play(RELOAD_START, NEUTRAL_PARAMS, offsetSec, this.reloadStartCapture);
  }

  /**
   * Заглушить запланированный в будущее старт перезарядки (SUMWOLF-196):
   * перезарядку сняли (смена ствола, арсенал.ts) до того, как клик успел
   * прозвучать. stop() до времени старта не даёт источнику играть,
   * disconnect() размыкает его из цепи — тишина не зависит от трактовки stop()
   * в конкретном браузере. Уже звучащий старт не трогаем. Захват чистится
   * всегда: ссылки на узлы не переживают перезарядку.
   */
  private cancelPendingReloadStart(): boolean {
    const ctx = this.ctx;
    const capture = this.reloadStartCapture;
    const future = ctx !== null && capture.sources.length > 0 && capture.atSec > ctx.currentTime;
    if (future) {
      for (const source of capture.sources) {
        try {
          source.stop(ctx.currentTime);
          source.disconnect();
        } catch {
          // InvalidStateError: узел погашен (уже остановлен) — звук всё равно
          // не идёт. disconnect() под тем же try — страховка, путь недостижим:
          // dispose идёт через clearRaidState до ctx.close().
        }
      }
    }
    capture.sources.length = 0;
    return future;
  }

  /** Старт этой перезарядки уже звучал — пара START/END должна закрыться END. */
  private reloadStartPlayed(): boolean {
    const capture = this.reloadStartCapture;
    return (
      capture.sources.length > 0 &&
      this.ctx !== null &&
      capture.atSec <= this.ctx.currentTime
    );
  }

  // ── Производные: эмбиент, Таймер, оперативник, мир ───────────────────────

  /**
   * Эмбиент-микшер (SUMWOLF-377): пресет по Рейду (raidId из beginRaid),
   * этап (Snapshot.stage), глубина зоны (Snapshot.map.zones по клетке
   * Ведущего), Деградация Таймера и накал боя (аггро рядом). Все слои —
   * постоянные узлы с кроссфейдом: ходьба слои не трогает (SUMWOLF-376), а
   * каждый вход гейтирован — кадр без изменений слоёв не пишет ни параметра.
   */
  private trackMood(snap: Snapshot): void {
    const env = this.env;
    const master = this.master;
    if (this.ctx === null || env === null || master === null) return;
    this.ambient.setRaid(this.moodId);
    this.ambient.start(env, master);
    this.ambient.setActive(this.raidAudioActive && snap.outcome === undefined);
    this.ambient.setStage(snap.stage);
    const cellX = Math.floor(this.playerX);
    const cellY = Math.floor(this.playerY);
    if (cellX !== this.moodCellX || cellY !== this.moodCellY) {
      this.moodCellX = cellX;
      this.moodCellY = cellY;
      this.ambient.setZone(zoneDepthAt(snap.map, this.playerX, this.playerY));
    }
    const degradation = degradationOf(snap);
    if (degradation !== this.moodDegradation) {
      this.moodDegradation = degradation;
      this.ambient.setDegradation(degradation);
    }
    const combat = combatIntensity(snap, this.playerX, this.playerY);
    if (combat !== this.moodCombat) {
      this.moodCombat = combat;
      this.ambient.setCombat(combat);
    }
    // Плеер Фраз (ADR-0012 §Г): сборка один раз на Рейд; кадровые сеттеры
    // гейтированы и читают СВЕЖИЕ значения (combat/деградация выше); тик
    // планирует ноты горизонта 0,5 с. Без этого блока плеер молчит.
    const preset = MOODS[this.moodId ?? DEFAULT_MOOD_ID];
    // Шина Фраз — под stage-тримом (ревью волны D п. 9: evacuate глушит и
    // Фразы, как в 382): трим-узел под master, таргет = gainMul этапа.
    if (this.phrasesTrim === null) {
      this.phrasesTrim = this.ctx.createGain();
      this.phrasesTrim.gain.value = STAGE_TRIM[snap.stage].gainMul;
      this.phrasesTrim.connect(master);
    }
    this.phrases.start(env, this.phrasesTrim);
    this.phrases.setPhrases(preset.phrases); // гейт по ссылке на phrases
    this.phrases.setLevels(preset.guitarIdle, preset.guitarGain, preset.guitarBandHz); // три числа, без литерала
    this.phrases.setCombat(this.moodCombat);
    this.phrases.setActive(this.raidAudioActive && snap.outcome === undefined);
    this.phrases.setTempo(preset.beatRateHz * 60 * (1 + this.moodCombat * BEAT.combatTempo)); // beatRateHz — Гц (BPM/60)
    if (this.phrasesStage !== snap.stage && this.phrasesTrim !== null) {
      this.phrasesStage = snap.stage;
      this.phrasesTrim.gain.setTargetAtTime(STAGE_TRIM[snap.stage].gainMul, this.ctx.currentTime, 0.1);
    }
    this.phrases.tick(this.ctx.currentTime);
  }

  /** Таймер: <25 % — тревога один раз и тик; <10 % — тик чаще. */
  private trackTimer(snap: Snapshot): void {
    const ctx = this.ctx;
    if (ctx === null || snap.outcome !== undefined || snap.timerTotalMs <= 0) return;
    const ratio = snap.timerRemainMs / snap.timerTotalMs;
    if (ratio > TIMER_WARN_RATIO) {
      this.timerWarned = false;
      return;
    }
    if (!this.timerWarned) {
      this.timerWarned = true;
      this.play(TIMER_WARN);
    }
    const now = ctx.currentTime;
    const fast = ratio <= TIMER_FAST_RATIO;
    const period = fast ? TIMER_TICK_FAST_SEC : TIMER_TICK_SEC;
    if (now - this.lastTimerTickSec >= period) {
      this.lastTimerTickSec = now;
      this.play(timerTick(fast));
    }
  }

  /**
   * Перезарядка — по фронту поля reloadProgress (sim/types.ts). О-19b: выстрел,
   * опустошивший обойму, начинает перезарядку тем же тиком sim — событие
   * playerShot (и perseusFailed «Персея») видно в том же снапшоте. Поэтому клик
   * старта либо сразу планируется за хвостом выстрела (`start(when)`, см.
   * shotTailOf), либо ждёт соседний тик (settleReload): наложение «клик поверх
   * выстрела» не собирается. Конец перезарядки с выстрелом не совпадает —
   * стрелять ствол готов со следующего тика (sim/weapons.ts).
   *
   * Пара START/END держится парой с двух сторон (ADR-0004 п. 20, SUMWOLF-206):
   *  - END — только ПРОВУЧАВШЕМУ старту (гейт SUMWOLF-196): запланированный
   *    в будущее клик снятой перезарядки глушится, END не играется;
   *  - END — только ЗАВЕРШИВШЕЙСЯ перезарядке: на фронте вниз поля ствол тот
   *    же (у «Персея» — и Схема), что на её фронте вверх, и обойма ВЫРОСЛА
   *    (startReload начинается всегда с ammo = 0 — sim/weapons.ts,
   *    sim/arsenal.ts). Пробы SUMWOLF-206: смена на полный «Судью» даёт фронт
   *    вниз с ammo 0→5 — по одной обойме это ложный END; пересборка Схемы
   *    «Персея» не меняет weaponId — без Схемы в ключе тоже.
   *
   * Отряд (SUMWOLF-154): поле читается у оперативника кадра — players[leadPlayerId]
   * (ADR-0007 п. 4). Перезарядка чужого места — не ствол в руках под камерой:
   * её фронт звука не даёт.
   *
   * Фронта может не быть вовсе: снятие и старт новой перезарядки одним тиком
   * sim (смена с перезаряжающегося ствола на пустой с запасом) оставляет поле
   * живым, но с другим стволом/Схемой. Это НОВАЯ перезарядка: память
   * перезаписывается, захват старого клика гасится, клик новой уходит путём
   * ожидания — следующим тиком с offset 0, а если в том же разборе был
   * выстрел (сдвоенный тик: смена сразу после опустошения), settleReload
   * уводит его за хвост выстрела; END снятой не играется (фронта вниз у неё
   * не было).
   */
  private trackReload(snap: Snapshot, player: PlayerSnapshot): void {
    const reloading = player.reloadProgress !== undefined;
    if (reloading === this.reloading) {
      if (!reloading) return; // горячий путь: поля нет и не было — ключ не сравнивается
      if (player.weaponId === this.reloadWeapon && player.schemeId === this.reloadScheme) {
        return; // та же перезарядка, тот же кадр-состояние — без конкатенации
      }
      // Новая перезарядка без фронта (снятие + старт одним тиком sim, сцена D).
      this.reloadWeapon = player.weaponId;
      this.reloadScheme = player.schemeId;
      this.reloadAmmo = player.ammo;
      if (this.ctx === null) return;
      this.cancelPendingReloadStart(); // старой перезарядки захват не переживает
      this.reloadWaiting = true; // путь ожидания: settleReload — offset 0 или хвост выстрела
      this.reloadWaitingTick = snap.tick;
      return;
    }
    this.reloading = reloading;
    if (reloading) {
      // Фронт вверх: память о перезарядке — до проверки контекста.
      this.reloadWeapon = player.weaponId;
      this.reloadScheme = player.schemeId;
      this.reloadAmmo = player.ammo;
      if (this.ctx === null) return;
      this.cancelPendingReloadStart(); // прошлой перезарядки захват не переживает
      const tail = this.shotTailOf(snap);
      if (tail > 0) {
        this.playStartOfReload(tail);
        return;
      }
      this.reloadWaiting = true;
      this.reloadWaitingTick = snap.tick;
      return;
    }
    // Фронт вниз: END — только прозвучавшему старту И завершившейся
    // перезарядке (тот же ствол/Схема, обойма выросла).
    this.reloadWaiting = false;
    const finished =
      this.reloadWeapon !== '' &&
      this.reloadWeapon === player.weaponId &&
      this.reloadScheme === player.schemeId &&
      player.ammo > this.reloadAmmo;
    if (this.ctx === null) return;
    const sounded = this.reloadStartPlayed();
    this.cancelPendingReloadStart();
    if (sounded && finished) this.play(RELOAD_END);
  }

  /**
   * Шаги — смена ячейки места (ADR-0007 п. 3): у каждого места своя ячейка и
   * свой лимит частоты, ячейки ведутся по местам, а не у слушателя — смена
   * Ведущего шага не рождает. Слушателя — «у ушей» (звук шагов — потребитель
   * кадра, ADR-0007 п. 4), чужие места — позиционно у их тела; тише — общей
   * кривой дистанции (distanceGain), отдельного множителя шага нет.
   */
  private trackSteps(snap: Snapshot): void {
    const ctx = this.ctx;
    for (const player of snap.players) {
      const cell = `${Math.floor(player.x)},${Math.floor(player.y)}`;
      const seen = this.stepCells[player.id];
      this.stepCells[player.id] = cell;
      if (seen === undefined) continue; // первый кадр Рейда — позиция, не шаг
      if (seen === cell || ctx === null) continue;
      const now = ctx.currentTime;
      const last = this.stepSecs[player.id] ?? -Infinity;
      if (last > -Infinity && now - last < STEP_MIN_SEC) continue;
      this.stepSecs[player.id] = now;
      this.play(STEP, player.id === this.leadId ? this.neutralParams() : this.positionParams(player.x, player.y));
    }
  }

  /**
   * Гибель оперативника — фронт players[].dead: вида события на гибель в
   * канале нет (sim/types.ts: «её показывают dead, anim 'death' и kills»).
   * Место, НЕ являющееся слушателем этого кадра, — позиционный звук у его тела
   * (SUMWOLF-154). Ведущий погиб — слушатель в том же кадре уже следующий
   * живой (ADR-0007 п. 4), поэтому его гибель звучит от новой позиции: тело
   * бывшего Ведущего для нового слушателя — чужое место. Последний ведущий
   * (погибли все) звука гибели не даёт — исход Рейда 'death' звучит
   * OUTCOME_SOUNDS. Флаги мест пишутся до проверки контекста: фронт не
   * теряется и без него.
   */
  private trackOperativeDown(snap: Snapshot): void {
    for (const player of snap.players) {
      const seen = this.deadSeen[player.id];
      this.deadSeen[player.id] = player.dead;
      // Первый кадр Рейда — история, не фронт; дальше только false → true.
      if (seen !== false || !player.dead) continue;
      if (player.id !== this.leadId) {
        this.play(OPERATIVE_DOWN, this.positionParams(player.x, player.y));
      }
    }
  }

  /** Сущности: подъём куклы, крик-тревога, появление босса (BOSS_KINDS: Кукловод, Проповедник, Долгожитель-коллекционер, Король Скар’ло Дей, Капитан Кровавых Корсаров, Главный палач). */
  private trackEntities(snap: Snapshot): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const frame = this.frameNo;
    for (const entity of snap.entities) {
      const entry = this.entityWatch.get(entity.id);
      // Босс логова — вид Рейда (SUMWOLF-302: preacher к raid-1 puppeteer;
      // SUMWOLF-341: коллекционер R3 и король R4; SUMWOLF-360: Капитан R8 и
      // Главный палач R9 — правки audio не потребовали): sting появления один
      // на все виды (появление босса, не особи). Признак — контракт BOSS_KINDS
      // (sim/types.ts isBossKind), не локальная копия списка: с четвёртым
      // боссом копии разошлись бы.
      if (entry === undefined) {
        const boss = isBossKind(entity.kind) && !entity.dead;
        this.entityWatch.set(entity.id, {
          frame,
          puppet: entity.puppetState,
          alerted: entity.alerted,
          seen: boss,
        });
        if (boss) this.play(PUPPETEER_SEEN, this.positionParams(entity.x, entity.y));
        continue;
      }
      entry.frame = frame;
      const rising = entity.puppetState === 'rising' && entry.puppet === 'dormant';
      const alarmed = entity.alerted === true && entry.alerted === false && !entity.dead;
      const boss = isBossKind(entity.kind) && !entity.dead && !entry.seen;
      if (rising) this.play(PUPPET_RISING, this.positionParams(entity.x, entity.y));
      if (alarmed) this.play(ENEMY_ALERT, this.positionParams(entity.x, entity.y));
      if (boss) {
        entry.seen = true;
        this.play(PUPPETEER_SEEN, this.positionParams(entity.x, entity.y));
      }
      entry.puppet = entity.puppetState;
      entry.alerted = entity.alerted;
    }
    // Ушедшие сущности (подобранное, убранное поле) — прочь за тот же проход.
    for (const [id, entry] of this.entityWatch) {
      if (entry.frame !== frame) this.entityWatch.delete(id);
    }
  }

  /** Двери: state 'closed' → 'opening' — полотно пошло (закрывания в v1 нет). */
  private trackDoors(snap: Snapshot): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const frame = this.frameNo;
    for (const door of snap.doors) {
      const key = `${door.x},${door.y}`;
      const prev = this.doorWatch.get(key);
      if (prev === undefined) {
        this.doorWatch.set(key, { state: door.state, frame });
        continue;
      }
      prev.frame = frame;
      if (prev.state !== 'opening' && door.state === 'opening') {
        this.play(DOOR_OPENING, this.positionParams(door.x + 0.5, door.y + 0.5));
      }
      prev.state = door.state;
    }
    for (const [key, entry] of this.doorWatch) {
      if (entry.frame !== frame) this.doorWatch.delete(key);
    }
  }

  /** «Шар» в полёте: новый id — запуск (взрыв — событием, ADR-0004 п. 18). */
  private trackProjectiles(snap: Snapshot): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const frame = this.frameNo;
    for (const projectile of snap.projectiles) {
      const prev = this.projectileWatch.get(projectile.id);
      if (prev !== undefined) {
        this.projectileWatch.set(projectile.id, frame);
        continue;
      }
      this.projectileWatch.set(projectile.id, frame);
      this.play(PROJECTILE_LAUNCH, this.positionParams(projectile.x, projectile.y));
    }
    for (const [id, seenFrame] of this.projectileWatch) {
      if (seenFrame !== frame) this.projectileWatch.delete(id);
    }
  }

  /** Исход Рейда: финальное поле, звук один раз за Рейд; эмбиент уходит. */
  private trackOutcome(snap: Snapshot): void {
    const outcome = snap.outcome;
    if (outcome === undefined || this.outcomeShown !== '') return;
    this.outcomeShown = outcome;
    if (this.ctx === null) return;
    this.play(OUTCOME_SOUNDS[outcome]);
    this.ambient.setActive(false);
    this.phrases.setActive(false); // исход: запланированные ноты снимаются
  }

  // ── События sim ──────────────────────────────────────────────────────────

  /**
   * События по курсору seq. Частые группируются за разбор снапшота: выстрелы
   * по месту отряда и стволу (автомат даёт несколько за кадр — один звук, сила
   * по счёту), попадания по врагу (дробь «Марсельезы» — один звук на цель,
   * сумма урона).
   */
  private playEvents(snap: Snapshot): void {
    const cursor = this.seqCursor;
    if (cursor === null) return;
    let maxSeq = cursor;
    for (const event of snap.events) {
      if (event.seq <= cursor) continue;
      if (event.seq > maxSeq) maxSeq = event.seq;
      if (event.kind === 'playerShot') {
        this.groupShot(snap, event);
        continue;
      }
      if (event.kind === 'enemyHit') {
        this.groupHit(event, snap);
        continue;
      }
      this.playEvent(snap, event);
    }
    this.seqCursor = maxSeq;
    this.playShotGroups();
    this.playHitGroups();
  }

  /**
   * Таблица событий: exhaustive по SimEventKind (event-sounds.ts).
   *
   * «Боль» (playerHit) — личный отклик оперативника на СВОЁ попадание
   * (SUMWOLF-154, гейт): чужое место беззвучно — удар по нему слышен по звуку
   * атакующей стороны, а не по чужому крику под камерой. Решение гейта 154;
   * приглушённая спецификация для чужого места, если понадобится, — отдельная
   * задача через ratify game-designer.
   */
  private playEvent(snap: Snapshot, event: SimEvent): void {
    if (event.kind === 'playerHit' && event.playerId !== this.leadId) return;
    // Ключ — дискриминанта того же объединения, что и таблица: запись
    // соответствует событию по построению; сужение делает сама таблица.
    const synth = EVENT_SOUNDS[event.kind] as (params: SoundParams, ev: SimEvent) => SoundSpec;
    const params = this.eventParams(snap, event);
    this.play(synth(params, event), params);
  }

  /**
   * Место события (SUMWOLF-154). Своё место отряда — «у ушей», как в сингле
   * (подборы, Схема, Отказ, клики, запертая своим полотном дверь). Чужое —
   * позиционно, звук стоит у того оперативника, с которым случилось.
   * Исключение — событие с точкой мира в себе: doorLocked чужого места стоит у
   * полотна, какое бы место ни дёргало ручку. playerHit сюда не доходит для
   * чужого места вовсе (playEvent: боль — личный отклик), своё стоит у
   * атакующего — направление урона (DESIGN §4.9.6). Событие Рейда
   * (bossKilled) места не имеет — «у ушей».
   */
  private eventParams(snap: Snapshot, event: SimEvent): SoundParams {
    if (event.kind === 'playerHit') return this.positionParams(event.fromX, event.fromY);
    if (event.kind === 'doorLocked') {
      return event.playerId === this.leadId
        ? this.neutralParams()
        : this.positionParams(event.x + 0.5, event.y + 0.5);
    }
    if (!('playerId' in event)) return this.neutralParams();
    if (event.playerId === this.leadId) return this.neutralParams();
    // players[i].id === i и погибший не покидает список (sim/types.ts) —
    // позиция места есть всегда; пропуск — кадр вне контракта, звук «у ушей».
    const other = snap.players[event.playerId];
    return other === undefined ? this.neutralParams() : this.positionParams(other.x, other.y);
  }

  private groupShot(snap: Snapshot, event: Extract<SimEvent, { kind: 'playerShot' }>): void {
    this.shotsHeard = true;
    const key = shotSoundKey(event.weaponId, event.schemeId);
    // Карты мест переиспользуются от кадра к кадру (мест в отряде ≤ SQUAD_MAX):
    // чистит playShotGroups, новые растут только на первом выстреле места.
    let groups = this.shotGroups.get(event.playerId);
    if (groups === undefined) {
      groups = new Map<string, ShotGroup>();
      this.shotGroups.set(event.playerId, groups);
    }
    const group = groups.get(key);
    if (group === undefined) {
      // Погибший не покидает players (sim/types.ts) — позиция стрелка есть;
      // пропуск места — кадр вне контракта: звук от слушателя.
      const shooter = snap.players[event.playerId];
      groups.set(key, {
        weaponId: event.weaponId,
        schemeId: event.schemeId,
        count: 1,
        x: shooter === undefined ? this.playerX : shooter.x,
        y: shooter === undefined ? this.playerY : shooter.y,
      });
      return;
    }
    group.count++;
  }

  private groupHit(event: Extract<SimEvent, { kind: 'enemyHit' }>, snap: Snapshot): void {
    const entity = findEntity(snap, event.entityId);
    if (entity === undefined) return; // враг покинул список — звука места нет
    const group = this.hitGroups.get(event.entityId);
    if (group === undefined) {
      this.hitGroups.set(event.entityId, { damage: event.damage, x: entity.x, y: entity.y });
      return;
    }
    group.damage += event.damage;
  }

  /**
   * Выстрелы за разбор: один звук на ствол и место, сила по числу выстрелов.
   * Своё место — «у ушей» (как в сингле), чужое — позиционно у стрелка.
   * Дорожий путь: зовётся раз за разбор снапшота, вход — по флагу разбора
   * (groupShot), поэтому кадр без выстрелов карт не касается вовсе.
   */
  private playShotGroups(): void {
    if (!this.shotsHeard) return;
    this.shotsHeard = false;
    for (const [playerId, groups] of this.shotGroups) {
      const own = playerId === this.leadId;
      for (const group of groups.values()) {
        const synth = shotSound(group.weaponId, group.schemeId);
        const params = own ? this.neutralParams() : this.positionParams(group.x, group.y);
        params.intensity = Math.min(1.8, 0.8 + 0.2 * (group.count - 1));
        this.play(synth(params), params);
      }
      groups.clear();
    }
  }

  /** Попадания за разбор: один звук на врага, сила по сумме урона. */
  private playHitGroups(): void {
    if (this.hitGroups.size === 0) return;
    for (const group of this.hitGroups.values()) {
      const params = this.positionParams(group.x, group.y);
      params.intensity = Math.min(1.8, 0.7 + group.damage / 40);
      this.play(EVENT_SOUNDS.enemyHit(params, {
        tick: 0,
        seq: 0,
        playerId: 0,
        kind: 'enemyHit',
        entityId: 0,
        damage: group.damage,
      }), params);
    }
    this.hitGroups.clear();
  }

  // ── Место звука ──────────────────────────────────────────────────────────

  /**
   * Панорама и дистанция по точке мира относительно слушателя (Ведущего,
   * ADR-0007 п. 4): угол слушатель→источник минус его взгляд — стереопанорама
   * (StereoPanner, synth.ts), дистанция — общая кривая distanceGain, та же,
   * что у звуков врагов. Объект один, заполняется на месте — в горячем пути
   * кадра аллокаций нет (SUMWOLF-154).
   */
  private positionParams(x: number, y: number): ParamsBox {
    const dx = x - this.playerX;
    const dy = y - this.playerY;
    const rel = Math.atan2(dy, dx) - this.playerAngle;
    const params = this.params;
    params.pan = Math.max(-1, Math.min(1, Math.sin(rel)));
    params.dist = Math.hypot(dx, dy);
    params.intensity = 1;
    return params;
  }

  /**
   * «У ушей» — единственный путь нейтрального места: тот же переиспользуемый
   * объект, панорама и дистанция нулевые. Константа NEUTRAL_PARAMS осталась
   * для мест, где объект места не нужен (хвост клика, умолчание play).
   */
  private neutralParams(): ParamsBox {
    const params = this.params;
    params.pan = 0;
    params.dist = 0;
    params.intensity = 1;
    return params;
  }

  // ── Исполнение ───────────────────────────────────────────────────────────

  /**
   * Спецификация в мастер; без контекста — тишина, без ошибок. `offsetSec` —
   * сдвиг старта от текущего AudioContext-времени (`start(when)`, synth.ts):
   * звук, который обязан прозвучать после другого, планируется в будущее без
   * таймеров DOM. `capture` — захват источников (нужен только отменяемым
   * звукам), обычным звукам не передаётся.
   */
  private play(
    spec: SoundSpec,
    params: SoundParams = NEUTRAL_PARAMS,
    offsetSec = 0,
    capture?: ScheduledSpec,
  ): void {
    const env = this.env;
    if (env === null) return;
    renderSpec(env, spec, params, offsetSec, capture);
  }
}

/** Враг снапшота по id — попадание приходит id, место берём из сущности. */
function findEntity(snap: Snapshot, id: number): EntitySnapshot | undefined {
  for (const entity of snap.entities) if (entity.id === id) return entity;
  return undefined;
}

/**
 * Деградация Таймера 0..1 для слоя «Пелены» (SUMWOLF-377): 0 — выше канонного
 * порога пресета сложности DIFFICULTY[d].degradeStartPct (data/stats.ts:
 * 20/25/30/40 %), 1 — на нуле; без Таймера Пелена спит. Квант
 * DEGRADATION_QUANTUM гейтирует запись таргетов: Пелена поднимается ступенями,
 * не каждый кадр.
 */
function degradationOf(snap: Snapshot): number {
  if (snap.timerTotalMs <= 0) return 0;
  const start = (DIFFICULTY[snap.difficulty]?.degradeStartPct ?? DIFFICULTY.depth.degradeStartPct) / 100;
  const ratio = snap.timerRemainMs / snap.timerTotalMs;
  const raw = ratio >= start ? 0 : (start - ratio) / start;
  return Math.round(raw / DEGRADATION_QUANTUM) * DEGRADATION_QUANTUM;
}

/**
 * Накал боя 0..1 для слоя «Врага» (SUMWOLF-377): ближний агрессивный враг —
 * максимум по кривой COMBAT.radiusCells (dead и предметы мимо — у них alerted
 * нет). Квант COMBAT_QUANTUM гейтирует запись таргетов слоя.
 */
function combatIntensity(snap: Snapshot, x: number, y: number): number {
  let best = 0;
  for (const entity of snap.entities) {
    if (entity.dead || entity.alerted !== true) continue;
    const near = 1 - Math.hypot(entity.x - x, entity.y - y) / COMBAT.radiusCells;
    if (near > best) best = near;
  }
  const clamped = Math.max(0, Math.min(1, best));
  return Math.round(clamped / COMBAT_QUANTUM) * COMBAT_QUANTUM;
}

/** Громкость в границах контракта AudioControl. */
function clampVolume(volume: number): number {
  if (Number.isNaN(volume)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, volume));
}

/** localStorage без исключений: приватный режим, недоступное хранилище. */
function readStorage(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // хранилище недоступно — состояние живёт до перезагрузки, не ошибка
  }
}
