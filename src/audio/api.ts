/**
 * Контракт аудио для точек сборки (SUMWOLF-12). Типы без реализации: main.ts
 * создаёт AudioEngine, ui получает только `UiAudio` (`import type` — стирается,
 * связи времени выполнения нет, как в ADR-0006 п. 1).
 *
 * ПОЛИТИКА АВТОПЛЕЯ: AudioContext создаётся и возобновляется по первому
 * user gesture. Двигатель сам вешает одноразовые слушатели жеста на window
 * (снимает их после первого срабатывания — висящих listeners нет); до жеста
 * все вызовы — тихие no-op без ошибок в консоли. Явный `unlock()` из ui —
 * тот же вход: клик по кнопке экрана тоже жест.
 *
 * ПРЕДМЕТЫ ВНЕ КОНТРАКТА: «Убито» беззвучно (DESIGN §4.9.6 — счётчик, а не
 * разовый показ); перезарядка — по фронту reloadProgress (sim/types.ts),
 * отказ «Персея» — событием perseusFailed; «Шар» в полёте — по spawn id.
 */

import type { Snapshot } from '../sim/types';

/** Громкость и mute — состояние, которое ui рисует (кнопка/ползунок). */
export interface AudioControl {
  /** true — звук выключен (master gain 0); состояние переживает страницу. */
  readonly isMuted: boolean;
  /** Общая громкость 0..1 (до mute). */
  readonly volume: number;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  /** Переключить mute; возвращает новое состояние — для кнопки ui. */
  toggleMuted(): boolean;
}

/** Дефолт громкости (до настройки) — движок и фасад main.ts сеются им. */
export const AUDIO_DEFAULT_VOLUME = 0.8;

const STORAGE_MUTED = 'sumwolf:audio:muted';
const STORAGE_VOLUME = 'sumwolf:audio:volume';

/** localStorage без исключений: приватный режим, недоступное хранилище, node-смоуки. */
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

/**
 * Настройки звука из storage (переживают страницу; хранилище недоступно —
 * дефолты): muted — только '1'; volume — конечное число в границах 0..1,
 * иное — дефолт. Читают движок (конструктор) и фасад main.ts (сеет зеркала
 * до загрузки чанка — персистентность не зависит от того, успел ли собраться
 * движок; ADR-0009 п. Е.13, фикс шторма/персистентности SUMWOLF-321).
 */
export function readAudioSettings(): { readonly muted: boolean; readonly volume: number } {
  const muted = readStorage(STORAGE_MUTED) === '1';
  const raw = readStorage(STORAGE_VOLUME);
  const parsed = raw === null ? Number.NaN : Number(raw);
  const volume = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : AUDIO_DEFAULT_VOLUME;
  return { muted, volume };
}

/** Персистентность настроек (setMuted/setVolume движка): частичная запись. */
export function writeAudioSettings(settings: { readonly muted?: boolean; readonly volume?: number }): void {
  if (settings.muted !== undefined) writeStorage(STORAGE_MUTED, settings.muted ? '1' : '0');
  if (settings.volume !== undefined) writeStorage(STORAGE_VOLUME, String(settings.volume));
}

/** Звуки интерфейса + управление громкостью: то, что нужно ui. */
export interface UiAudio extends AudioControl {
  /** Кнопка нажата. */
  uiClick(): void;
  /** Наведение на интерактивный элемент. */
  uiHover(): void;
  /** Действие подтверждено (старт Рейда, «Продолжить»). */
  uiConfirm(): void;
  /** Действие отклонено (заперто, нельзя). */
  uiDeny(): void;
}

/**
 * Полный движок — владелец main.ts. `Snapshot` читается, не мутируется
 * (sim/types.ts): курсор seq — презентационное состояние аудио (ADR-0004 п. 12).
 */
export interface AudioHandle extends UiAudio {
  /**
   * Создать граф, применить сохранённые mute/volume. Не жест: контекст может
   * остаться suspended до первого unlock() — это не ошибка.
   */
  init(): void;
  /** По первому user gesture: создать контекст, если нет, и возобновить. */
  unlock(): void;
  /**
   * Один снапшот на кадр (ADR-0006 п. 6): события по курсору seq + производные
   * звуки из полей (этап, Таймер, перезарядка, куклы, двери, шаги). Слушатель —
   * Ведущий: players[leadPlayerId] задаёт точку и угол панорамы (ADR-0007 п. 4);
   * события своего места звучат «у ушей», чужих — позиционно. Двигатель
   * не владеет sim: повторный вызов на том же тике — просто тишина по seq.
   */
  onSnapshot(snap: Snapshot): void;
  /**
   * Эмбиент Пелены и тики Таймера — только пока Рейд идёт: пауза и экраны
   * исхода глушат их, клики ui звучат. main.ts зовёт false вне 'game'.
   */
  setRaidAudioActive(active: boolean): void;
  /** Новый Рейд: курсор seq с нуля, история не проигрывается, память чиста. */
  beginRaid(): void;
  /** Снять слушатели жеста, погасить эмбиент, закрыть контекст. */
  dispose(): void;
}
