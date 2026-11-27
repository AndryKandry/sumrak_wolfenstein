/**
 * Выбор класса (DESIGN §4.5): вертикальный рейл 7 строк (304×64) + панель
 * деталей (роль, метры-сегменты, особенность, стартовое оружие, Схемы
 * «Персея» у Оператора). Класс в карточке — бюст 24×24 (масштаб 2×, компакт
 * 1×), в панели деталей — бюст 24×30 (масштаб 4×): один ассет класса на обе
 * поверхности (SUMWOLF-114, UI-04; §2.6). Навигация — ↑/↓, Enter —
 * подтвердить, Esc — назад. Клавиатура: roving tabindex, aria-selected,
 * кольцо фокуса §4.11.
 */
import { meterWord, type ClassCard } from './class-cards';
import { el } from './dom';
import { bustCanvas, busts } from './busts';
import { attachHoverSounds, type UiSounds } from './sounds';

export interface ClassSelectScreen {
  readonly root: HTMLElement;
  onShow(): void;
}

export interface ClassSelectDeps {
  readonly cards: readonly ClassCard[];
  /** Индекс выбранной карточки. */
  selected(): number;
  select(index: number): void;
  /** Подтверждение → брифинг. */
  confirm(): void;
  back(): void;
  /** Звук кнопок и карточек (SUMWOLF-12). */
  sounds: UiSounds;
}

export function buildClassSelectScreen(deps: ClassSelectDeps): ClassSelectScreen {
  const root = el('section', 'sw-screen sw-class');
  root.setAttribute('aria-label', 'Выбор класса');

  const head = el('div', 'sw-class-head');
  head.append(el('h1', 'sw-h1', 'Выбор класса'), el('div', 'sw-ribbon'));
  root.append(head);
  attachHoverSounds(root, deps.sounds);

  // ── Рейл ────────────────────────────────────────────────────────────────

  /** Наполняет рейл карточками; первичный рендер деталей — в buildDetail(). */
  function buildRailInto(): void {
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
      // Роль в двух формах (DS-01/UI-07): полная и краткая — какую показывать,
      // решает CSS по .sumwolf-ui--compact; aria-label всегда читает полную.
      text.append(
        el('span', 'sw-card-name', card.shortName),
        el('span', 'sw-card-role sw-card-role-full', card.role),
        el('span', 'sw-card-role sw-card-role-short', card.roleShort),
      );
      cardButton.append(face, text);
      cardButton.addEventListener('click', () => {
        deps.sounds.click(); // выбор карточки — навигация, не подтверждение
        deps.select(index);
        syncRail();
      });
      rail.append(cardButton);
    });

    // ↑/↓ — выбор, Enter — подтверждение, Esc — назад (уровень screens.ts).
    rail.addEventListener('keydown', (event) => {
      const current = deps.selected();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const next = Math.min(Math.max(current + delta, 0), deps.cards.length - 1);
        deps.select(next);
        syncRail();
        cardAt(next)?.focus({ preventScroll: true });
      } else if (event.key === 'Enter') {
        event.preventDefault();
        deps.confirm();
      }
    });
  }

  /** roving tabindex + aria-selected по текущему выбору. */
  function syncRail(): void {
    const selected = deps.selected();
    const buttons = railButtons();
    buttons.forEach((button, index) => {
      button.tabIndex = index === selected ? 0 : -1;
      button.setAttribute('aria-selected', index === selected ? 'true' : 'false');
    });
    renderDetail(deps.cards[selected] as ClassCard);
  }

  function railButtons(): readonly HTMLElement[] {
    return Array.from(deps.cards, (_, index) => cardAt(index)).filter(
      (button): button is HTMLElement => button !== null,
    );
  }

  function cardAt(index: number): HTMLElement | null {
    return rail.children[index] as HTMLElement | null;
  }

  // ── Панель деталей ──────────────────────────────────────────────────────

  const panel = el('div', 'sw-detail sw-bevel-out');
  const detailHead = el('div', 'sw-detail-head');
  const detailTitle = el('h2', 'sw-h2 sw-detail-title');
  const detailChip = el('span', 'sw-chip sw-chip-on-head');
  detailHead.append(detailTitle, detailChip);

  const detailBody = el('div', 'sw-detail-body');
  const portrait = el('div', 'sw-portrait');
  const setPortraitBust = (classId: string): void => {
    const bust = bustCanvas(busts.tall(classId, 'calm'));
    if (bust !== null) portrait.replaceChildren(bust); // среда без canvas — рамка пустая
  };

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

  const featureRow = el('div', 'sw-meta');
  featureRow.append(el('span', 'sw-tag', 'Особенность'));
  const featureValue = el('span', 'sw-body');
  featureRow.append(featureValue);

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

  info.append(desc, meters, featureRow, weaponRow, schemeRow);
  detailBody.append(portrait, info);

  const confirmButton = el('button', 'sw-btn sw-btn-primary', 'Подтвердить');
  confirmButton.type = 'button';
  confirmButton.addEventListener('click', () => {
    deps.sounds.confirm(); // «Подтвердить» — подтверждение действия (§ audio/api)
    deps.confirm();
  });
  const backButton = el('button', 'sw-btn sw-btn-secondary', 'Назад');
  backButton.type = 'button';
  backButton.addEventListener('click', () => {
    deps.sounds.click();
    deps.back();
  });
  const detailFoot = el('div', 'sw-detail-foot');
  detailFoot.append(confirmButton, backButton);

  panel.append(detailHead, detailBody, el('div', 'sw-sep'), detailFoot);

  // Сборка экрана — после инициализации панели: syncRail→renderDetail читает
  // её узлы (порядок исполнения важен, см. TDZ).
  const body = el('div', 'sw-class-body');
  const rail = el('div', 'sw-rail');
  buildRailInto();
  body.append(rail, panel);
  root.append(body);
  syncRail(); // roving tabindex + aria-selected + первичный рендер деталей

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
        word.textContent = meterWord(value as 1 | 2 | 3 | 4 | 5);
        segs.setAttribute('role', 'img');
        segs.setAttribute('aria-label', `${label}: ${meterWord(value as 1 | 2 | 3 | 4 | 5)}, ${value} из 5`);
      },
    };
  }

  function renderDetail(card: ClassCard): void {
    detailTitle.textContent = card.fullName;
    detailChip.textContent = card.roleTag;
    setPortraitBust(card.id);
    desc.textContent = card.description;
    armorMeter.set(card.meters.armor);
    speedMeter.set(card.meters.speed);
    healthMeter.set(card.meters.health);
    featureValue.textContent = card.feature;
    weaponValue.textContent = card.weapons;
    // Цвет плазмы в панели деталей получает только Оператор (§4.5).
    schemeRow.hidden = card.schemes === null;
    const names = card.schemes ?? [];
    tiles.forEach((tile, index) => {
      tile.textContent = names[index] ?? '';
      tile.classList.toggle('on', index === card.schemeActive);
    });
  }

  function onShow(): void {
    syncRail();
    cardAt(deps.selected())?.focus({ preventScroll: true });
  }

  // Возврат — в конце: сборка экрана (рейл, панель, syncRail) выше должна
  // исполниться целиком, иначе onShow читает узлы в TDZ (дефект UI-2).
  return { root, onShow };
}
