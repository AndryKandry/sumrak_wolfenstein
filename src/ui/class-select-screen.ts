/**
 * Выбор класса (DESIGN §4.5): слева вертикальный рейл 7 карточек 304×64 —
 * портрет-бюст 24×24 в масштабе 2×, краткое имя (mono 16 капс), строка роли;
 * справа панель деталей 592×496 — полное имя (H2) и тег роли, портрет 24×30
 * в 4× (96×120), описание, метры-сегменты («Броня», «Скорость», «Здоровье»),
 * строка «Стартовое оружие», у Оператора — «Схема Персея» (четыре плитки).
 * Навигация — ↑/↓ (§4.11) и W/S — те же физические клавиши (SUMWOLF-134),
 * Enter — подтвердить, Esc — назад (уровень screens.ts). Клавиатура:
 * roving tabindex, aria-selected, кольцо фокуса §4.11.
 *
 * Экран сингл-пути «Одиночная игра» (SUMWOLF-257, канон §4.4): состав Отряда
 * всегда одно место 0 — строк мест, как в бывшем лобби общего экрана, здесь
 * нет (локальное лобби выведено из UI, кооп — только Сетевой Рейд §4.13).
 */
import { meterWord, type ClassCard } from './class-cards';
import { bustCanvas, busts } from './busts';
import { el } from './dom';
import { attachHoverSounds, type UiSounds } from './sounds';

export interface ClassSelectScreen {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface ClassSelectDeps {
  readonly cards: readonly ClassCard[];
  /** Индекс выбранной карточки (источник — экранная машина). */
  selected(): number;
  select(index: number): void;
  /** «Подтвердить» → брифинг. */
  confirm(): void;
  /** «Назад» → главное меню. */
  back(): void;
  /** Звук выбора карточки и подтверждения (SUMWOLF-12). */
  readonly sounds: UiSounds;
}

export function buildClassSelectScreen(deps: ClassSelectDeps): ClassSelectScreen {
  const root = el('section', 'sw-screen sw-class');
  root.setAttribute('aria-label', 'Выбор класса');
  attachHoverSounds(root, deps.sounds);

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Выбор класса'), el('div', 'sw-ribbon'));
  root.append(head);

  // ── Рейл карточек ───────────────────────────────────────────────────────

  const rail = el('div', 'sw-rail');
  rail.setAttribute('role', 'listbox');
  rail.setAttribute('aria-label', 'Классы оперативников');
  rail.setAttribute('aria-describedby', 'sw-class-desc');

  deps.cards.forEach((card, index) => {
    const cardButton = document.createElement('button');
    cardButton.type = 'button';
    cardButton.className = 'sw-card';
    cardButton.setAttribute('role', 'option');
    cardButton.setAttribute('aria-selected', 'false');
    cardButton.setAttribute('aria-label', `${card.fullName}. ${card.role}`);

    const face = el('span', 'sw-card-face');
    const railBust = bustCanvas(busts.rail(card.id));
    if (railBust !== null) face.append(railBust); // среда без canvas — карточка без растра
    const text = el('span', 'sw-card-text');
    // Полная роль — в канонической вёрстке, краткая — в компакт-вёрстке k ≤ 2
    // (DS-01/UI-07); aria-label читает полную.
    text.append(
      el('span', 'sw-card-name', card.shortName),
      el('span', 'sw-card-role sw-card-role-full', card.role),
      el('span', 'sw-card-role sw-card-role-short', card.roleShort),
    );
    cardButton.append(face, text);
    cardButton.addEventListener('click', () => {
      deps.sounds.click(); // выбор карточки — навигация, не подтверждение
      deps.select(index);
      sync();
    });
    rail.append(cardButton);
  });

  // ↑/↓ (и W/S — те же физические клавиши, SUMWOLF-134) — выбор, Enter —
  // подтверждение, Esc — назад (уровень screens.ts).
  rail.addEventListener('keydown', (event) => {
    const down = event.key === 'ArrowDown' || event.code === 'KeyS';
    const up = event.key === 'ArrowUp' || event.code === 'KeyW';
    if (down || up) {
      event.preventDefault();
      const delta = down ? 1 : -1;
      const next = Math.min(Math.max(deps.selected() + delta, 0), deps.cards.length - 1);
      deps.select(next);
      sync();
      cardAt(next)?.focus({ preventScroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      confirm();
    }
  });

  function cardAt(index: number): HTMLElement | null {
    return rail.children[index] as HTMLElement | null;
  }

  /** roving tabindex + aria-selected по текущему выбору, перерисовка деталей. */
  function sync(): void {
    const selected = deps.selected();
    for (let index = 0; index < rail.children.length; index += 1) {
      const button = cardAt(index);
      if (button === null) continue;
      button.tabIndex = index === selected ? 0 : -1;
      button.setAttribute('aria-selected', index === selected ? 'true' : 'false');
    }
    renderDetail(deps.cards[selected] as ClassCard);
  }

  // ── Панель деталей (§4.5) ───────────────────────────────────────────────

  const panel = el('div', 'sw-detail sw-bevel-out');
  const detailHead = el('div', 'sw-detail-head');
  const detailTitle = el('h2', 'sw-h2 sw-detail-title');
  const detailChip = el('span', 'sw-chip sw-chip-on-head');
  detailHead.append(detailTitle, detailChip);

  const detailBody = el('div', 'sw-detail-body');
  const portrait = el('div', 'sw-portrait');
  const info = el('div', 'sw-detail-info');
  const desc = el('p', 'sw-desc');
  desc.id = 'sw-class-desc';
  const meters = el('div', 'sw-meters');
  const armorMeter = meterRow('Броня');
  const speedMeter = meterRow('Скорость');
  const healthMeter = meterRow('Здоровье');
  meters.append(armorMeter.root, speedMeter.root, healthMeter.root);

  const weaponRow = el('div', 'sw-meta');
  weaponRow.append(el('span', 'sw-tag', 'Стартовое оружие'));
  const weaponValue = el('span', 'sw-body');
  weaponRow.append(weaponValue);

  const schemeRow = el('div', 'sw-meta');
  schemeRow.append(el('span', 'sw-tag', 'Схема Персея'));
  const schemeTiles = el('div', 'sw-schemes');
  const tiles: HTMLElement[] = [];
  for (const name of ['Поток', 'Дуга', 'Болт', 'Шар']) {
    const tile = el('span', 'sw-scheme', name);
    tiles.push(tile);
    schemeTiles.append(tile);
  }
  schemeRow.append(schemeTiles);

  info.append(desc, meters, weaponRow, schemeRow);
  detailBody.append(portrait, info);

  const confirmButton = el('button', 'sw-btn sw-btn-primary', 'Подтвердить');
  confirmButton.type = 'button';
  confirmButton.addEventListener('click', () => confirm());
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  const detailFoot = el('div', 'sw-detail-foot');
  detailFoot.append(confirmButton, backButton);

  panel.append(detailHead, detailBody, el('div', 'sw-sep'), detailFoot);

  // Сборка экрана — после инициализации панели: sync→renderDetail читает её
  // узлы (порядок исполнения важен, см. TDZ).
  const body = el('div', 'sw-class-body');
  body.append(rail, panel);
  root.append(body);
  sync(); // roving tabindex + aria-selected + первичный рендер деталей

  /** Метр-сегмент §4.5: подпись, пять сегментов 40×12, словесная оценка. */
  function meterRow(label: string): { root: HTMLElement; set(value: number): void } {
    const row = el('div', 'sw-meter');
    row.append(el('span', 'sw-tag', label));
    const segs = el('span', 'sw-segs');
    const segNodes: HTMLElement[] = [];
    for (let i = 0; i < 5; i += 1) {
      const seg = el('span', 'sw-seg');
      segNodes.push(seg);
      segs.append(seg);
    }
    const word = el('span', 'sw-meter-word');
    row.append(segs, word);
    return {
      root: row,
      set(value: number): void {
        segNodes.forEach((seg, i) => seg.classList.toggle('on', i < value));
        const said = meterWord(value as 1 | 2 | 3 | 4 | 5);
        word.textContent = said;
        segs.setAttribute('role', 'img');
        segs.setAttribute('aria-label', `${label}: ${said}, ${value} из 5`);
      },
    };
  }

  function renderDetail(card: ClassCard): void {
    detailTitle.textContent = card.fullName;
    detailChip.textContent = card.roleTag;
    portrait.replaceChildren();
    const tallBust = bustCanvas(busts.tall(card.id, 'calm'));
    if (tallBust !== null) portrait.append(tallBust); // среда без canvas — без растра
    desc.textContent = card.description;
    armorMeter.set(card.meters.armor);
    speedMeter.set(card.meters.speed);
    healthMeter.set(card.meters.health);
    weaponValue.textContent = card.weapons;
    // Цвет плазмы в панели деталей получает только Оператор (§4.5).
    schemeRow.hidden = card.schemes === null;
    const names = card.schemes ?? [];
    tiles.forEach((tile, index) => {
      tile.textContent = names[index] ?? '';
      tile.classList.toggle('on', index === card.schemeActive);
    });
  }

  function confirm(): void {
    deps.sounds.confirm();
    deps.confirm();
  }

  function onShow(): void {
    sync();
    cardAt(deps.selected())?.focus({ preventScroll: true });
  }

  return { root, onShow };
}
