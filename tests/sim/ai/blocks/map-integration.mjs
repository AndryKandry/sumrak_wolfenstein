/**
 * Блок «Интеграция карты Рейда»: бот проходит маршрут одними командами
 * (move/turn/use) — замок без пропуска, открытие двери по кадрам, пропуска
 * ярусов 1 и 2, замки открываются, вход в логово. Рядовые заранее сняты
 * (тестовая постановка: бот не умеет воевать, а тела врагов ему мешают).
 */
import { REID } from '../tools.mjs';

export async function runMapIntegration(R, m, T) {
  const { createSimState, createRaidMap, snap, stepSim, step } = T;
  const { lineClear } = m.rays;
  const { PathFields } = m.path;
  const { DOOR_OPEN_TICKS } = m.doors;
  R.section('2. Интеграция карты: двери, замки, пропуска, вход в логово');

  const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
  T.clearRankAndFile(s);

  // Журнал — окно в 60 тиков; для сценария собираем события в длинный список.
  const allEvents = [];
  const seenSeq = new Set();
  const observe = () => {
    const sn = snap(s);
    for (const ev of sn.events) {
      if (seenSeq.has(ev.seq)) continue;
      seenSeq.add(ev.seq);
      allEvents.push(ev);
    }
    return sn;
  };

  /** Ведёт бота к клетке; каждый тик — «бессмертие» и сбор событий. */
  const drive = (target, max = 5000, onStep) => {
    const bot = T.makeBot(s, target, max);
    if (bot.path === null) throw new Error(`бот: нет пути к ${target}`);
    let guard = 0;
    while (!bot.done && guard++ < max) {
      stepSim(s, bot.tickCmds());
      s.players[0].hp = s.players[0].maxHp;
      const sn = observe();
      if (onStep) onStep(sn);
    }
    return bot;
  };
  /** Стоять и жать USE, пока дверь не откроется. */
  const useUntilOpen = (x, y) => {
    let guard = 0;
    while (s.doors.at(x, y).state !== 'open' && guard++ < 300) {
      stepSim(s, [{ kind: 'use' }]);
      observe();
    }
    return guard;
  };
  const door = (x, y) => s.doors.at(x, y);
  const doorSnap = (sn, x, y) => sn.doors.find((d) => d.x === x && d.y === y);
  const lockedEvents = () => allEvents.filter((e) => e.kind === 'doorLocked');

  // ── 1. Замок без пропуска: склад, ярус 1 ──
  let bot = drive([15, 8]);
  R.ok('бот дошёл по Тамбуру и коридору к двери склада (16,8)', bot.done && Math.hypot(s.players[0].x - 15.5, s.players[0].y - 8.5) < 0.35, `(${s.players[0].x.toFixed(2)}, ${s.players[0].y.toFixed(2)}), ${bot.ticks} тиков`);
  const lockedBefore = lockedEvents().length;
  for (let i = 0; i < 5; i++) {
    stepSim(s, [{ kind: 'use' }]);
    observe();
  }
  const locked = lockedEvents().slice(lockedBefore);
  R.ok('USE у запертой двери: событие doorLocked на каждое нажатие (x, y, tier 1, playerId 0)', locked.length === 5 && locked.every((e) => e.x === 16 && e.y === 8 && e.tier === 1 && e.playerId === 0), JSON.stringify(locked[0]));
  R.ok('seq растёт на единицу; tick — тик, когда событие впервые видно', locked.every((e, i) => i === 0 || (e.seq === locked[i - 1].seq + 1 && e.tick === locked[i - 1].tick + 1)), locked.map((e) => `${e.seq}@${e.tick}`).join(' '));
  R.ok('запертая дверь не поддалась: closed, openness 0; пропусков нет', door(16, 8).state === 'closed' && door(16, 8).openTick === 0 && s.players[0].passTiers.length === 0);

  // ── 2. Дверь казарм (9,5): открытие по кадрам ──
  const frames = [];
  bot = drive([12, 12], 5000, (sn) => {
    const d = doorSnap(sn, 9, 5);
    if (d.state !== 'closed') frames.push({ tick: sn.tick, state: d.state, openness: d.openness, solid: s.doors.blocks(9, 5) });
  });
  R.ok('бот открыл дверь казарм USE-ом и зашёл внутрь', bot.done && door(9, 5).state === 'open', `${bot.ticks} тиков`);
  const opening = frames.filter((f) => f.state === 'opening');
  const firstTick = opening.length > 0 ? opening[0].tick : 0;
  R.ok(`анимация: ${DOOR_OPEN_TICKS - 1} кадров opening с прогрессом k/${DOOR_OPEN_TICKS} (чистая функция тика)`, opening.length === DOOR_OPEN_TICKS - 1 && opening.every((f, i) => Math.abs(f.openness - (i + 1) / DOOR_OPEN_TICKS) < 1e-12 && f.tick === firstTick + i), `${opening.length} кадров, первый на тике ${firstTick}`);
  const opened = frames.find((f) => f.state === 'open');
  R.ok(`кадр ${DOOR_OPEN_TICKS}: state open, openness ровно 1; до того ячейка непроходима`, opened !== undefined && opened.openness === 1 && opened.tick - firstTick === DOOR_OPEN_TICKS - 1 && opening.every((f) => f.solid) && !s.doors.blocks(9, 5), opened ? `open на тике ${opened.tick}` : 'нет кадра open');
  R.ok('незапертая дверь открывается без события doorLocked', !lockedEvents().some((e) => e.x === 9 && e.y === 5));

  // ── 3. Пропуск яруса 1 ──
  const passPicked = allEvents.filter((e) => e.kind === 'passPicked');
  R.ok('пропуск яруса 1 поднят проходом: passTiers [1], событие passPicked { tier: 1 }', s.players[0].passTiers.join() === '1' && passPicked.length === 1 && passPicked[0].tier === 1 && passPicked[0].playerId === 0, JSON.stringify(passPicked[0]));
  R.ok('подобранный пропуск исчезает из списка сущностей', !snap(s).entities.some((e) => e.kind === 'item' && e.itemId === 'pass' && e.passTier === 1));

  // ── 4. Склад: замок яруса 1 открыт пропуском ──
  bot = drive([15, 8]);
  const lockedMid = lockedEvents().length;
  let waits = useUntilOpen(16, 8);
  R.ok('с пропуском яруса 1 дверь склада открылась — без doorLocked', door(16, 8).state === 'open' && lockedEvents().length === lockedMid, `${waits} тиков до open`);

  // ── 5. Пропуск яруса 2 и логово ──
  bot = drive([27, 12]);
  R.ok('через склад к пропуску яруса 2: passTiers [1, 2] по возрастанию, без повторов', bot.done && s.players[0].passTiers.join() === '1,2', `[${s.players[0].passTiers}]`);
  // Клетка (15,21) — диагональная соседняя к двери (16,22): USE обязан
  // сработать и от её края (дальность — до полотна, doors.ts).
  bot = drive([15, 21]);
  R.ok('бот встал у двери логова в диагональной соседней клетке', bot.done && Math.floor(s.players[0].x) === 15 && Math.floor(s.players[0].y) === 21, `(${s.players[0].x.toFixed(2)}, ${s.players[0].y.toFixed(2)})`);
  waits = useUntilOpen(16, 22);
  R.ok('дверь логова (16,22), замок яруса 2, открылась', door(16, 22).state === 'open' && !lockedEvents().some((e) => e.x === 16 && e.y === 22), `${waits} тиков до open`);

  const bossCalm = snap(s).entities.find((e) => e.kind === 'puppeteer');
  R.ok('пока оперативник не вошёл — ни одна волна не приказана, Кукловод не насторожен', s.wavesOrdered.size === 0 && bossCalm.alerted === false, `волн: ${[...s.wavesOrdered].join(',') || '—'}`);

  bot = drive([23, 21], 3000);
  const sn = snap(s);
  const wave1 = s.entities.filter((e) => e.wave === 'wave-1');
  const bossSnap = sn.entities.find((e) => e.kind === 'puppeteer');
  R.ok('вход в зал: волна wave-1 приказана — кукла волны увидела оперативника', s.wavesOrdered.has('wave-1') && s.players[0].x > 17, `волн: ${[...s.wavesOrdered].join(',')}, оперативник (${s.players[0].x.toFixed(1)}, ${s.players[0].y.toFixed(1)})`);
  R.ok('куклы wave-1 подняты (rising/active); активных не больше PUPPETEER.maxActivePuppets', wave1.length === 3 && wave1.every((e) => e.puppetState !== 'dormant') && T.activePuppetCount(s) <= T.PUPPETEER.maxActivePuppets, wave1.map((e) => e.puppetState).join(','));
  R.ok('Кукловод насторожен глазами кукол (alerted в снапшоте)', bossSnap.alerted === true);
  R.ok('весь маршрут пройден одними командами; Рейд идёт (исхода нет)', s.outcome === undefined, `тик ${s.tick}, открыто дверей ${sn.doors.filter((d) => d.state === 'open').length}`);

  // ── юнит: закрытая дверь закрывает и путь, и взгляд ──
  {
    const f = createSimState(REID, createRaidMap());
    const paths = new PathFields(f.map, f.doors);
    R.ok('закрытая дверь: взгляда сквозь неё нет, пути через неё нет', lineClear(f.map, f.doors, 9.5, 6.5, 9.5, 3.5) === false && paths.nextStep(9, 6, 9, 3) === -1);
    T.teleport(f, 9.5, 4.5);
    stepSim(f, [{ kind: 'use' }]);
    step(f, DOOR_OPEN_TICKS);
    R.ok('после USE и секунды: взгляд и путь через дверь открыты', lineClear(f.map, f.doors, 9.5, 6.5, 9.5, 3.5) === true && paths.nextStep(9, 6, 9, 3) !== -1, `шаг пути: ${paths.nextStep(9, 6, 9, 3)}`);
  }
}
