/**
 * Кнопка «Звук: вкл/выкл» (хвост SUMWOLF-12): пункт главного меню и паузы в
 * стиле §4.4/§4.10 — тот же .sw-menu-item с курсором ▶/▷ и его состояниями
 * (default/hover/focus), клавиатуре доступна наравне с пунктами.
 *
 * Состояние — только из UiAudio (isMuted/toggleMuted): движок — владелец mute
 * и localStorage (`sumwolf:audio:muted`), ui не хранит ничего сам. Подпись
 * текстом: глифа звука в закрытом наборе §4.11 нет, а новый глиф — ревизия
 * дизайн-системы (§4.11), не «временный» рисунок. Признак состояния кроме
 * цвета — сама подпись («вкл»/«выкл») + aria-pressed. Громкость (слайдер) —
 * отдельный шаг после среза.
 *
 * Кнопка строится, только если аудио передано точкой сборки: без него
 * переключать нечего, а фальшивый тумблер («клик меняет подпись, звук — нет»)
 * врёл бы игроку.
 */
import { el } from './dom';
import type { UiAudio } from '../audio/api';
import type { UiSounds } from './sounds';

/** Кнопка mute: root для списка пунктов, sync — перечитать состояние движка. */
export interface MuteButton {
  readonly root: HTMLButtonElement;
  /** Синхронизировать подпись с UiAudio.isMuted (на show() экрана). */
  sync(): void;
}

/** Подпись по состоянию: muted — «выкл», иначе «вкл». */
function label(muted: boolean): string {
  return muted ? 'Звук: выкл' : 'Звук: вкл';
}

export function buildMuteButton(audio: UiAudio, sounds: UiSounds): MuteButton {
  const text = el('span', 'sw-menu-text', label(audio.isMuted));
  const root = document.createElement('button');
  root.type = 'button';
  root.className = 'sw-menu-item sw-mute';
  root.setAttribute('aria-pressed', String(audio.isMuted));
  root.append(el('span', 'sw-cursor'), text);

  root.addEventListener('click', () => {
    const muted = audio.toggleMuted();
    // Сначала переключение, потом звук: выключение звука само себе отклик
    // (тишина), включение даёт uiClick на новом состоянии.
    sounds.click();
    render(muted);
  });

  function render(muted: boolean): void {
    text.textContent = label(muted);
    root.setAttribute('aria-pressed', String(muted));
  }

  return {
    root,
    sync(): void {
      render(audio.isMuted);
    },
  };
}
