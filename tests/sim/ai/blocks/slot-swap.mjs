/**
 * Регрессия SUMWOLF-56 (Э-10b/Э-10c): обмен в занятом слоте — прежний ствол на
 * пол НА МЕСТО нового, с патронами обоймы; автосмена на вошедший ствол;
 * защита от цикла подбора; обратный обмен после выхода из радиуса; патроны не
 * рождаются; кого не подбираем; детерминизм. (Перенос пробы sim-dev
 * tmp/simdev-60-56-64/probe-56.mjs без изменений проверок.)
 */
export function runSlotSwapProbe(R, m) {
  const { createSimState, snapshotOf } = m.state;
  /** Ведущий снапшота — оперативник кадра, players[leadPlayerId] (ADR-0007 п. 4); поля player в снапшоте нет (SUMWOLF-163). */
  const leadOf = (sn) => sn.players[sn.leadPlayerId];
  const { createRaidMap } = m.raidmap;
  const { stepSim } = m.sim;
  const { killEnemy } = m.combat;
  const { WEAPONS, COMBAT, WEAPON_PICKUP, PLAYER } = m.stats;
  const raidMap = createRaidMap();

  const item = (itemId, x, y) => ({ kind: 'item', x, y, spriteKey: `item:${itemId}`, itemId });
  // Спавны 5 стволов на полу (SUMWOLF-67/5, авторская карта) из базы убраны:
  // пробе нужен контролируемый пол — находки задаёт фикстура EXTRA, а поиск
  // предмета по itemId (onFloor/floorWeapons) берёт ПЕРВУЮ сущность в списке.
  const baseSpawns = raidMap.spawns.filter(
    (sp) => !(sp.kind === 'item' && typeof sp.itemId === 'string' && WEAPONS[sp.itemId] !== undefined),
  );
  // Тамбур авторской карты: коридор y = 1 и проход x = 9..13 при y = 2..4. Клетки
  // через одну — в 1,0 кл, дальше радиуса подбора 0,6; (12,5; 4,2) — вне радиуса.
  const P = { persival: [10.5, 2.5], rukh: [12.5, 2.5], away: [12.5, 4.2], knife: [9.5, 1.5], east: [12.5, 1.5] };
  const EXTRA = [item('persival', ...P.persival), item('rukh', ...P.rukh)];
  const raidWith = (spawns) => ({ ...raidMap, spawns: [...baseSpawns, ...spawns] });

  /** Рейд без рядовых: куклы и Кукловод живы, но далеко (логово) — исход не наступает. */
  const fresh = (cls = 'scout', spawns = EXTRA, seed = 7) => {
    const s = createSimState(seed, raidWith(spawns), cls);
    for (const e of s.entities) if (e.kind === 'raider' || e.kind === 'soldier') killEnemy(s, s.players[0], e, 'damage');
    return s;
  };
  const teleport = (s, [x, y]) => {
    s.players[0].x = x;
    s.players[0].y = y;
    s.players[0].angle = 0;
  };
  const weapon = (s, id) => s.players[0].arsenal.weapons.find((w) => w.weaponId === id);
  const onFloor = (s, id) => s.entities.find((e) => e.kind === 'item' && e.itemId === id && !e.removed);
  const inHands = (s) => leadOf(snapshotOf(s)).weaponId;
  const liveIds = (s) => s.entities.filter((e) => !e.removed).map((e) => e.id).join(',');
  /** Стволы на полу: живые предметы, чей itemId — ключ WEAPONS (находка или вытесненный обменом). */
  const floorWeapons = (s) => s.entities.filter((e) => e.kind === 'item' && !e.removed && e.itemId !== null && WEAPONS[e.itemId] !== undefined);
  /** Все винтовочные патроны Рейда: запас + обоймы в Арсенале + обоймы стволов на полу. */
  const rifleTotal = (s) => s.players[0].arsenal.reserve.rifle
    + s.players[0].arsenal.weapons.filter((w) => w.balance.ammo === 'rifle').reduce((a, w) => a + (w.ammo ?? 0), 0)
    + floorWeapons(s).filter((e) => WEAPONS[e.itemId].ammo === 'rifle').reduce((a, e) => a + (e.itemAmmo ?? 0), 0);

  /**
   * Журнал событий, впервые увиденных ПОСЛЕ метки (окно журнала — 60 тиков, поэтому
   * собираем на каждом тике; события старше метки в счёт не идут).
   */
  function makeJournal() {
    const seen = new Set();
    const picked = [];
    let shots = 0;
    return {
      picked,
      get shots() {
        return shots;
      },
      collect(s, sinceTick = -1) {
        for (const ev of s.events.inWindow(s.tick)) {
          if (seen.has(ev.seq) || ev.tick <= sinceTick) continue;
          seen.add(ev.seq);
          if (ev.kind === 'weaponPicked') picked.push(`${ev.tick - 1}:${ev.weaponId}`);
          if (ev.kind === 'playerShot') shots++;
        }
      },
    };
  }
  /** Шагать с зажатым курком, пока не прогремит n выстрелов. */
  const fire = (s, n) => {
    const j = makeJournal();
    const since = s.tick;
    while (j.shots < n && s.tick - since < 60 * 60) {
      stepSim(s, [{ kind: 'trigger', held: true }]);
      j.collect(s, since);
    }
    stepSim(s, [{ kind: 'trigger', held: false }]);
    j.collect(s, since);
    return j.shots;
  };

  R.section('SUMWOLF-56/1: свежая находка в свободный слот — полная обойма сверх запаса, автосмена (Э-10, Э-10b)');
  {
    const s = fresh();
    const count = s.entities.length;
    const ids = liveIds(s);
    const persivalItem = onFloor(s, 'persival');
    const j = makeJournal();
    teleport(s, P.persival);
    stepSim(s, []);
    j.collect(s);
    const w = weapon(s, 'persival');
    R.ok('«Персиваль» вошёл в слот 5: обойма полная (36), запас rifle не списан (0)',
      w !== undefined && w.balance.slot === 5 && w.ammo === WEAPONS.persival.magazine && s.players[0].arsenal.reserve.rifle === 0,
      `обойма ${w ? w.ammo : '—'}, запас ${s.players[0].arsenal.reserve.rifle}`);
    const idsWithout = ids.split(',').filter((id) => Number(id) !== persivalItem.id).join(',');
    R.ok('предмет ушёл с пола (removed), новых сущностей и id нет, порядок живых id сохранился',
      persivalItem.removed && s.entities.length === count && liveIds(s) === idsWithout);
    R.ok('в руках вошедший: weaponId persival, слот 5', inHands(s) === 'persival' && leadOf(snapshotOf(s)).weaponSlot === 5, inHands(s));
    R.ok('событие weaponPicked (weaponId persival) в тике подбора (0)', j.picked.join(',') === '0:persival', j.picked.join(','));
    const ready = s.players[0].arsenal.readyTick;
    R.ok(`задержка смены — О-8: со «Судьи» свободно, ${COMBAT.weaponSwitchPistolTicks} тиков`, ready === COMBAT.weaponSwitchPistolTicks, `readyTick ${ready}, тик ${s.tick}`);
    const mag0 = weapon(s, 'persival').ammo;
    let firstShot = -1;
    for (let t = 0; t < 40 && firstShot < 0; t++) {
      stepSim(s, [{ kind: 'trigger', held: true }]);
      if (weapon(s, 'persival').ammo < mag0) firstShot = s.tick - 1;
    }
    R.ok(`первый выстрел — на тике readyTick (подбор в тике 0 → выстрел в тике ${COMBAT.weaponSwitchPistolTicks})`,
      firstShot === COMBAT.weaponSwitchPistolTicks, `первый выстрел тик ${firstShot}`);
  }

  R.section('SUMWOLF-56/2: занятый слот — обмен (Э-10c): прежний ствол на пол НА МЕСТО нового, с патронами обоймы');
  {
    const s = fresh();
    teleport(s, P.persival);
    stepSim(s, []);
    fire(s, 24);
    const before = weapon(s, 'persival');
    R.ok('в обойме «Персиваля» осталось 12 (24 выстрела), запас 0', before ? before.ammo === 12 && s.players[0].arsenal.reserve.rifle === 0 : false,
      `обойма ${before ? before.ammo : '—'}, запас ${s.players[0].arsenal.reserve.rifle}`);
    const rukhItem = onFloor(s, 'rukh');
    const idBefore = liveIds(s);
    const countBefore = s.entities.length;
    const j = makeJournal();
    const ref = rukhItem; // ссылка на объект сущности: обмен меняет её ПО МЕСТУ
    teleport(s, P.rukh);
    stepSim(s, []);
    j.collect(s);
    const dropped = onFloor(s, 'persival');
    const rukh = weapon(s, 'rukh');
    R.ok('«Птица Рух» заняла слот 5, «Персиваля» в Арсенале нет: в слоте один ствол',
      rukh !== undefined && weapon(s, 'persival') === undefined && s.players[0].arsenal.weapons.filter((x) => x.balance.slot === 5).length === 1);
    R.ok('свежий ствол — с полной обоймой (33)', rukh ? rukh.ammo === WEAPONS.rukh.magazine : false, `обойма ${rukh ? rukh.ammo : '—'}`);
    R.ok('прежний ствол — на полу НА МЕСТО нового: тот же объект и id, та же позиция',
      dropped === ref && dropped !== undefined && dropped.id === rukhItem.id && !dropped.removed && dropped.x === P.rukh[0] && dropped.y === P.rukh[1],
      dropped ? `#${dropped.id} (${dropped.x}; ${dropped.y})` : 'нет');
    R.ok('полезная нагрузка и вид сменились: itemId persival, ключ item:persival, обойма на полу 12',
      dropped !== undefined && dropped.itemId === 'persival' && dropped.spriteKey === 'item:persival' && dropped.itemAmmo === 12,
      `${dropped ? dropped.spriteKey : '—'} / обойма ${dropped ? dropped.itemAmmo : '—'}`);
    R.ok('новых id и сущностей нет; порядок в entities не изменился', s.entities.length === countBefore && liveIds(s) === idBefore);
    R.ok('подбор выброшенного закрыт (pickupLocked)', dropped !== undefined && dropped.pickupLocked === true);
    R.ok('в руках вошедший: rukh, слот 5; событие weaponPicked (rukh) тем же тиком',
      inHands(s) === 'rukh' && leadOf(snapshotOf(s)).weaponSlot === 5 && j.picked.join(',') === `${s.tick - 1}:rukh`, j.picked.join(','));
    R.ok('задержка смены — 18 тиков (ствол → ствол, О-8)', s.players[0].arsenal.readyTick === s.tick - 1 + COMBAT.weaponSwitchTicks,
      `readyTick ${s.players[0].arsenal.readyTick}, тик подбора ${s.tick - 1}`);
    const se = snapshotOf(s).entities.find((e) => e.id === rukhItem.id);
    R.ok('в снапшоте предмет на том же id: kind item, ключ item:persival, dead = false',
      se !== undefined && se.kind === 'item' && se.spriteKey === 'item:persival' && se.dead === false && se.x === P.rukh[0] && se.y === P.rukh[1]);
    const w5 = leadOf(snapshotOf(s)).weapons.filter((w) => w.slot === 5);
    R.ok('в списке weapons снапшота слот 5 — один элемент (rukh, 33 / 0)',
      w5.length === 1 && w5[0].weaponId === 'rukh' && w5[0].ammo === 33 && w5[0].ammoReserve === 0, JSON.stringify(w5));
  }

  R.section('SUMWOLF-56/3: защита от цикла — стоим на месте, обмена нет');
  {
    const s = fresh();
    teleport(s, P.persival);
    stepSim(s, []);
    teleport(s, P.rukh);
    stepSim(s, []);
    const total = rifleTotal(s);
    const j = makeJournal();
    const since = s.tick; // событие обмена уже в окне журнала: считаем только новые
    let changes = 0;
    let last = inHands(s);
    let ids = liveIds(s);
    let stableIds = true;
    for (let t = 0; t < 600; t++) {
      stepSim(s, []);
      j.collect(s, since);
      if (inHands(s) !== last) {
        changes++;
        last = inHands(s);
      }
      if (liveIds(s) !== ids) {
        stableIds = false;
        ids = liveIds(s);
      }
    }
    R.ok('600 тиков на месте: ствол в руках не менялся (0 обменов), выброшенный закрыт',
      changes === 0 && last === 'rukh' && onFloor(s, 'persival') !== undefined && onFloor(s, 'persival').pickupLocked === true,
      `смен ${changes}, в руках ${last}`);
    R.ok('за 600 тиков подборов нет, сущности те же, патроны те же',
      j.picked.length === 0 && stableIds && rifleTotal(s) === total, `${total} → ${rifleTotal(s)}`);
  }

  R.section('SUMWOLF-56/4: обратный подбор — только после выхода из радиуса; патроны возвращаются');
  {
    const s = fresh();
    teleport(s, P.persival);
    stepSim(s, []);
    fire(s, 24);
    teleport(s, P.rukh);
    stepSim(s, []); // обмен: rukh в руках, persival (12) на полу закрыт
    fire(s, 13); // из «Птицы Рух»: 33 − 13 = 20
    R.ok('из «Птицы Рух» сделано 13 выстрелов: в обойме 20', weapon(s, 'rukh') ? weapon(s, 'rukh').ammo === 20 : false,
      `обойма ${weapon(s, 'rukh') ? weapon(s, 'rukh').ammo : '—'}`);
    const floor = onFloor(s, 'persival');
    teleport(s, [P.rukh[0], P.rukh[1] + PLAYER.pickupRadius - 0.01]);
    stepSim(s, []);
    R.ok(`в 0,59 кл (ещё внутри радиуса ${PLAYER.pickupRadius}) предмет закрыт — обмена нет`,
      floor !== undefined && floor.pickupLocked === true && inHands(s) === 'rukh',
      `locked ${floor ? floor.pickupLocked : '—'}, в руках ${inHands(s)}`);
    teleport(s, [P.rukh[0], P.rukh[1] + PLAYER.pickupRadius + 0.01]);
    stepSim(s, []);
    R.ok('в 0,61 кл (вышел из радиуса) — подбор открыт, ствол в руках прежний',
      floor !== undefined && floor.pickupLocked === false && inHands(s) === 'rukh',
      `locked ${floor ? floor.pickupLocked : '—'}, в руках ${inHands(s)}`);
    teleport(s, P.rukh);
    stepSim(s, []);
    R.ok('вернулся — обратный обмен: «Персиваль» в руках С ТЕМ, ЧТО ОСТАЛОСЬ (12, не 36)',
      inHands(s) === 'persival' && weapon(s, 'persival') ? weapon(s, 'persival').ammo === 12 : false,
      `обойма ${weapon(s, 'persival') ? weapon(s, 'persival').ammo : '—'}`);
    const rukhFloor = onFloor(s, 'rukh');
    R.ok('«Птица Рух» — на полу в той же клетке, с её обоймой (20), закрыта',
      rukhFloor !== undefined && rukhFloor.x === P.rukh[0] && rukhFloor.y === P.rukh[1] && rukhFloor.itemAmmo === 20 && rukhFloor.pickupLocked === true,
      `(${rukhFloor ? rukhFloor.x : '—'}; ${rukhFloor ? rukhFloor.y : '—'}) обойма ${rukhFloor ? rukhFloor.itemAmmo : '—'}`);
    R.ok('события подбора за секцию: persival, rukh, persival — по одному на каждый вход',
      s.events.inWindow(s.tick).filter((e) => e.kind === 'weaponPicked').map((e) => e.weaponId).join(',') === 'persival',
      s.events.inWindow(s.tick).filter((e) => e.kind === 'weaponPicked').map((e) => e.weaponId).join(','));
  }

  R.section('SUMWOLF-56/5: свежий ствол входит с полной обоймой, возвращённый — с остатком; 200 обменов');
  {
    const s = fresh();
    teleport(s, P.persival);
    stepSim(s, []);
    fire(s, 24);
    const before = rifleTotal(s);
    teleport(s, P.rukh);
    stepSim(s, []);
    const after = rifleTotal(s);
    R.ok(`обмен на СВЕЖИЙ ствол: входит полная обойма (Э-10) — винтовочных было ${before}, стало ${after} (+33)`,
      before === 12 && after === 45, `${before} → ${after}`);
    for (let i = 0; i < 200; i++) {
      teleport(s, P.away);
      stepSim(s, []); // вне радиуса: предмет открывается
      teleport(s, P.rukh);
      stepSim(s, []); // обмен
    }
    R.ok(`200 обменов без стрельбы: патроны не рождаются и не теряются — ${after} → ${rifleTotal(s)}`, rifleTotal(s) === after, `${after} → ${rifleTotal(s)}`);
    const persivalFloor = onFloor(s, 'persival');
    R.ok('в слоте 5 один ствол, он же в руках; на полу ровно один ствол — другой, с обоймой 12, закрыт',
      s.players[0].arsenal.weapons.filter((w) => w.balance.slot === 5).length === 1 && inHands(s) === 'rukh'
        && floorWeapons(s).length === 1 && persivalFloor !== undefined && persivalFloor.itemAmmo === 12 && persivalFloor.pickupLocked === true,
      `в руках ${inHands(s)}, на полу ${floorWeapons(s).map((e) => `${e.itemId}/${e.itemAmmo}`).join(' ')}`);
  }

  R.section('SUMWOLF-56/6: кого не подбираем; ближний бой');
  {
    const op = fresh('operator');
    teleport(op, P.persival);
    stepSim(op, []);
    R.ok('Оператор не подбирает чужие стволы (GLOSSARY «Персей»): предмет на месте, в руках «Персей»',
      onFloor(op, 'persival') !== undefined && inHands(op) === 'perseus');
    const dup = fresh('scout', [item('shkval', ...P.persival)]);
    const ammo0 = weapon(dup, 'shkval') ? weapon(dup, 'shkval').ammo : null;
    teleport(dup, P.persival);
    stepSim(dup, []);
    R.ok('ствол уже в Арсенале («Шквал» у Разведчика) — предмет остаётся на полу, обойма не меняется',
      onFloor(dup, 'shkval') !== undefined && weapon(dup, 'shkval') ? weapon(dup, 'shkval').ammo === ammo0 && !onFloor(dup, 'shkval').pickupLocked : false);
    const war = fresh('warrior', [item('knife', ...P.knife)]);
    teleport(war, P.knife);
    stepSim(war, []);
    const sword = onFloor(war, 'phase-sword');
    R.ok('Воин Ордена: кинжал с пола меняется местами с фазовым мечом (слот 1); у меча на полу боеприпаса нет (null)',
      inHands(war) === 'knife' && sword !== undefined && sword.itemId === 'phase-sword' && sword.itemAmmo === null
        && sword.spriteKey === 'item:phase-sword' && sword.pickupLocked === true,
      sword ? `${sword.spriteKey}, обойма ${sword.itemAmmo}` : 'нет');
    teleport(war, P.east);
    stepSim(war, []);
    teleport(war, P.knife);
    stepSim(war, []);
    R.ok('отошёл и вернулся — меч снова в руках, кинжал на полу (обмен работает и для ближнего боя)',
      inHands(war) === 'phase-sword' && onFloor(war, 'knife') !== undefined && onFloor(war, 'knife').itemId === 'knife' && onFloor(war, 'phase-sword') === undefined);
  }

  R.section('SUMWOLF-56/7: детерминизм — тот же сид и команды → тот же прогон');
  {
    const play = (seed) => {
      const s = fresh('scout', EXTRA, seed);
      const out = [];
      const path = [P.persival, P.away, P.rukh, P.rukh, [12.0, 2.5], P.away, P.persival, P.east, P.rukh];
      let i = 0;
      for (let t = 0; t < 900; t++) {
        if (t % 70 === 0 && i < path.length) teleport(s, path[i++]);
        const cmds = [];
        if (t % 9 === 0 && t > 100) cmds.push({ kind: 'trigger', held: true });
        else if (t % 9 === 4) cmds.push({ kind: 'trigger', held: false });
        if (t === 500) cmds.push({ kind: 'select', slot: 2 });
        if (t === 640) cmds.push({ kind: 'switch' });
        stepSim(s, cmds);
        out.push(JSON.stringify(snapshotOf(s)));
      }
      return out.join('\n');
    };
    const a = play(11);
    R.ok('два прогона одного сида и команд идентичны; другой сид — другой', a === play(11) && a !== play(12));
    R.ok('сценарий содержал и обмены (на полу появлялся item:persival — только через обмен), и выстрелы',
      a.includes('item:persival') && a.includes('playerShot'));
    R.ok('флаги [К] читаются sim: swapOnOccupiedSlot, autoSwitch',
      WEAPON_PICKUP.swapOnOccupiedSlot === true && WEAPON_PICKUP.autoSwitch === true);
  }
}
