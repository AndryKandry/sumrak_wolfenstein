/**
 * Блок «Статика и контракт данных»: в src/sim нет запрещённых вызовов (ADR-0002),
 * частота тика не дублирована (исключение — литерал высоты floorH/ceilH в
 * карте-данных, SUMWOLF-360), spawnEntities бракует неверные данные, фикстура
 * world.ts жива и на ней собирается Sim; команды боёвки SUMWOLF-5 применяются,
 * special (SUMWOLF-6) применяется классам со способностью, а без класса — no-op
 * по решению: шаг не ломает; граница angleDelta в applyCommand — второй рубеж
 * за транспортом (SUMWOLF-192): недопустимое приращение отбрасывается.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../bundle.mjs';
import { REID } from '../tools.mjs';
import { leadOf } from '../../../lib/lead.mjs';

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.ts')) out.push(full);
  }
  return out;
}

export async function runStatic(R, m, T) {
  const { Sim, createSimState, createRaidMap, snap, stepSim, step, SIM_TICK_MS } = T;
  const { spawnEntities, isSolidBody, ENEMY_WALK_SPEED } = m.entities;
  const { makeRng } = m.rng;
  const { STUB_MAP, MAP_W, MAP_H, PLAYER_SPAWN, STUB_SPAWNS, STUB_RAID } = m.world;
  const { ENEMIES } = T;
  R.section('7. Статика sim и валидация данных');

  // ── 1. Запрещённое в src/sim (ADR-0002) ──
  {
    const files = walk(join(ROOT, 'src/sim'));
    const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    // [метка, регулярное выражение по коду без комментариев]. Имена DOM-глобалей —
    // словом целиком, как в tests/sim/determinism-smoke.mjs: метод window(...)
    // в sim тоже нарушение, даже если это не глобальный объект.
    const banned = [
      ['Math.random', /Math\.random\s*\(/],
      ['Date.now', /Date\.now\s*\(/],
      ['new Date', /new\s+Date\s*\(/],
      ['performance.now', /performance\.now\s*\(/],
      ['requestAnimationFrame', /requestAnimationFrame\s*\(/],
      ['setTimeout', /setTimeout\s*\(/],
      ['setInterval', /setInterval\s*\(/],
      ['window', /\bwindow\b/],
      ['document', /\bdocument\b/],
      ['localStorage', /\blocalStorage\b/],
      ['navigator', /\bnavigator\b/],
    ];
    const hits = [];
    // Частота тика — одно место (tick.ts); «60» вторым разом в коде sim не
    // пишется. SUMWOLF-360: второе исключение — только ЛИТЕРАЛ ВЫСОТЫ
    // (floorH: 60 / ceilH: 60) в карте-данных src/sim/data/*-map.ts (R8
    // «Корабль Кровавых Корсаров» — марш мачты полуюта floorH: 60,
    // corsair-ship-map.ts); запретить его — ломать данные карты. Файл целиком
    // из-под гварда НЕ выводится: raid-map.ts — логика компилятора/валидации,
    // любой другой 60 в карте (и рядом с полем высоты) ловится — из кода
    // вычитаются поля высот и ищется остаток. См. инлайн-проверку ниже.
    const flagsSixty = (rel, code) => {
      if (!/\b60\b/.test(code)) return false;
      // Частота: tick.ts (TICK_HZ) и data/stats.ts (TICKS_PER_SEC) — исключения.
      if (rel.endsWith('/tick.ts') || rel.endsWith('/data/stats.ts')) return false;
      // Карта-данные: легитимен только литерал высоты — из кода вычитаются
      // поля высот, любой другой 60 в карте ловится.
      if (!(rel.startsWith('src/sim/data/') && rel.endsWith('-map.ts'))) return true;
      return /\b60\b/.test(code.replace(/\b(floorH|ceilH)\s*:\s*60\b/g, ''));
    };
    const sixties = [];
    for (const file of files) {
      const rel = file.slice(ROOT.length + 1);
      const code = strip(readFileSync(file, 'utf8'));
      for (const [label, re] of banned) {
        if (re.test(code)) hits.push(`${rel}: ${label}`);
      }
      if (flagsSixty(rel, code)) sixties.push(rel);
    }
    R.ok(`в ${files.length} файлах src/sim нет Math.random, Date, performance.now, таймеров и DOM (вне комментариев)`, hits.length === 0, hits.join('; '));
    R.ok('частота 60 не дублируется вне tick.ts/stats.ts и литералов высот (floorH/ceilH) карт данных: литерал 60 в остальном коде src/sim — нарушение', sixties.length === 0, sixties.join(', '));
    // Гвард живой (сужение SUMWOLF-360 не ослабило правило): тот же механизм
    // (strip + flagsSixty, без моков) на синтетике — настоящий дубль 60 в
    // sim-коде ловится; комментарий, tick.ts, stats.ts и поле высоты карты — нет.
    const probe = (rel, text) => flagsSixty(rel, strip(text));
    const guardCases = [
      ['код sim с дублем 60 — ловится', probe('src/sim/ai.ts', 'const WALK_TICKS = 60;\nconst other = 599;\n') === true],
      ['60 в комментарии — не ловится (поиск идёт вне комментариев)', probe('src/sim/ai.ts', 'const other = 599;\n// 60 в комментарии не считается\n/* и 60 в блоке */\n') === false],
      ['tick.ts — исключение (частота)', probe('src/sim/tick.ts', 'export const TICK_HZ = 60;\n') === false],
      ['data/stats.ts — исключение', probe('src/sim/data/stats.ts', 'export const TICKS_PER_SEC = 60;\n') === false],
      ['карта-данные, поле высоты floorH: 60 — исключение', probe('src/sim/data/corsair-ship-map.ts', 'floorH: 60, ceilH: OPEN_SKY,\n') === false],
      ['карта-данные, поле высоты ceilH: 60 — исключение', probe('src/sim/data/hiroshima-map.ts', 'ceilH: 60, rects: []\n') === false],
      ['raid-map.ts (компилятор, 60 вне поля высоты) — ловится', probe('src/sim/data/raid-map.ts', 'const STEP = 60;\n') === true],
      ['карта: посторонний 60 рядом с floorH: 60 — ловится', probe('src/sim/data/corsair-ship-map.ts', 'floorH: 60,\nconst x = 60;\n') === true],
      ['data, но не карта (raids.ts) — правило действует', probe('src/sim/data/raids.ts', 'const x = 60;\n') === true],
    ];
    R.ok('гвард живой: дубль 60 в sim-коде ловится, комментарий и исключения (tick.ts, stats.ts, поле высоты floorH/ceilH в *-map.ts) — нет',
      guardCases.every(([, ok]) => ok),
      guardCases.filter(([, ok]) => !ok).map(([label]) => label).join('; ') || `${guardCases.length} кейсов`,
    );
    // Исключения не вакуумные: на живых файлах (не моках) tick.ts и карта R8
    // реально содержат 60 — иначе сужение лишь спрятало бы правило.
    const tickSrc = readFileSync(join(ROOT, 'src/sim/tick.ts'), 'utf8');
    const corsairSrc = readFileSync(join(ROOT, 'src/sim/data/corsair-ship-map.ts'), 'utf8');
    R.ok('исключения не вакуумные: tick.ts содержит TICK_HZ = 60, corsair-ship-map.ts содержит floorH: 60 (марш мачты полуюта R8)',
      /TICK_HZ\s*=\s*60\b/.test(tickSrc) && /floorH:\s*60\b/.test(corsairSrc),
      `tick.ts ${/TICK_HZ\s*=\s*60\b/.test(tickSrc)}, corsair-ship-map.ts ${/floorH:\s*60\b/.test(corsairSrc)}`,
    );
  }

  // ── 2. Валидация спавнов (контракт EnemySpawn / ItemSpawn) ──
  {
    const open = { x: 8.5, y: 4.5 };
    // solids — новый список на вызов: spawnEntities дописывает в него тела.
    const run = (spawns, doors = null, map = STUB_MAP) => spawnEntities(spawns, map, [], makeRng(1), doors);
    const bad = (label, spawns, includes) => R.throws(label, () => run(spawns), includes);
    bad('кукла без wave и без insurance — ошибка данных', [{ kind: 'puppet', ...open }], 'РОВНО ОДНО');
    bad('кукла с wave И insurance — ошибка данных', [{ kind: 'puppet', ...open, wave: 'wave-1', insurance: true }], 'РОВНО ОДНО');
    bad('тег волны не из PUPPET_WAVES', [{ kind: 'puppet', ...open, wave: 'wave-9' }], 'не из PUPPET_WAVES');
    bad('рейдер с тегом волны без spark — тег только у куклы или Искры-охранницы', [{ kind: 'raider', ...open, wave: 'wave-1' }], 'тег волны бывает у куклы или Искры-охранницы');
    bad('солдат с insurance — поле куклы', [{ kind: 'soldier', ...open, insurance: true }], 'это поле куклы');
    // SUMWOLF-302: Искра-охранница босса R1 — raider/soldier со spark несёт тег волны законно.
    const guard = run([{ kind: 'raider', ...open, wave: 'wave-1', spark: true }, { kind: 'soldier', x: 9.5, y: 4.5, wave: 'wave-2', spark: true }]);
    R.ok('Искры-охранницы (raider/soldier со spark + тег волны) — валидный спавн', guard.length === 2 && guard.every((e) => e.wave !== null && e.spark));
    bad("предмет 'pass' без passTier", [{ kind: 'item', ...open, spriteKey: 'item:pass', itemId: 'pass' }], 'только вместе');
    bad('passTier без itemId pass', [{ kind: 'item', ...open, spriteKey: 'item:medkit', itemId: 'medkit', passTier: 1 }], 'только вместе');
    bad('passTier = 0', [{ kind: 'item', ...open, spriteKey: 'item:pass', itemId: 'pass', passTier: 0 }], 'целое число');
    bad('passTier дробный', [{ kind: 'item', ...open, spriteKey: 'item:pass', itemId: 'pass', passTier: 1.5 }], 'целое число');
    bad('неизвестный itemId', [{ kind: 'item', ...open, spriteKey: 'item:medkit', itemId: 'bazooka' }], 'неизвестный itemId');
    bad('враг с payload предмета (данные пришли JSON-ом)', [{ kind: 'raider', ...open, itemId: 'medkit' }], 'это поля предмета');
    bad('предмет без ключа вида item:имя', [{ kind: 'item', ...open, spriteKey: 'medkit' }], 'spriteKey должен быть');
    bad('спавн в стене', [{ kind: 'raider', x: 7.5, y: 1.5 }], 'в занятом месте');
    bad('два тела в одной точке', [{ kind: 'raider', ...open }, { kind: 'soldier', ...open }], 'в занятом месте');

    // Закрытая дверь — занято; открытая — свободно.
    const s = createSimState(REID, createRaidMap()); // raid-1 — бывший дефолт sim, теперь явный (ADR-0009 п. Б)
    R.throws('спавн в ячейке закрытой двери', () => run([{ kind: 'raider', x: 9.5, y: 5.5 }], s.doors, s.map), 'в занятом месте');
    s.doors.open(s.doors.at(9, 5), s.tick);
    step(s, 60);
    const onDoor = run([{ kind: 'raider', x: 9.5, y: 5.5 }], s.doors, s.map);
    R.ok('та же ячейка после открытия двери свободна', onDoor.length === 1 && onDoor[0].x === 9.5);

    // Верные данные: поля сущности — по контракту.
    const ok = run([
      { kind: 'puppet', ...open, wave: 'wave-2' },
      { kind: 'puppet', x: 9.5, y: 4.5, insurance: true },
      { kind: 'raider', x: 10.5, y: 4.5, angle: 1 },
      { kind: 'puppeteer', x: 11.5, y: 4.5 },
      { kind: 'item', x: 12.5, y: 4.5, spriteKey: 'item:pass-2', itemId: 'pass', passTier: 2 },
      { kind: 'item', x: 6.5, y: 13.5, spriteKey: 'item:entry' },
    ]);
    const [wave, ins, raider, chief, pass, scene] = ok;
    R.ok('id с единицы по возрастанию; у врага hp/maxHp и скорость вида, у предмета 0', ok.every((e, i) => e.id === i + 1) && raider.hp === ENEMIES.raider.hp && raider.maxHp === ENEMIES.raider.hp && raider.speed === ENEMIES.raider.speedPerSec && raider.hitRadius === ENEMIES.raider.hitRadius && chief.hp === 1200 && pass.hp === 0 && pass.speed === 0);
    R.ok('кукла: dormant, тег волны или insurance (ровно одно), у прочих врагов — null/false', wave.puppetState === 'dormant' && wave.wave === 'wave-2' && wave.insurance === false && ins.puppetState === 'dormant' && ins.wave === null && ins.insurance === true && raider.puppetState === null && raider.wave === null);
    R.ok('предмет: itemId/passTier из записи; у врага их нет; ИИ есть только у врага', pass.itemId === 'pass' && pass.passTier === 2 && raider.itemId === null && raider.passTier === null && scene.itemId === null && raider.ai !== null && pass.ai === null);
    R.ok('твёрдые — живые враги; предмет нет; убитый и убранный — нет', ok.slice(0, 4).every((e) => isSolidBody(e)) && !isSolidBody(pass) && (() => { raider.dead = true; const a = !isSolidBody(raider); raider.dead = false; raider.removed = true; return a && !isSolidBody(raider); })());
    R.ok('угол спавна: у врага из записи (по умолчанию 0), у предмета 0', raider.angle === 1 && chief.angle === 0 && pass.angle === 0);
    R.ok('ENEMY_WALK_SPEED — максимум по словарю (Кукла 3,3), не заглушка «3 для всех»', ENEMY_WALK_SPEED === ENEMIES.puppet.speedPerSec && ENEMY_WALK_SPEED === 3.3);
  }

  // ── 3. Фикстура world.ts и Sim на ней ──
  {
    R.ok('STUB_MAP 16×16, MAP_W/MAP_H, PLAYER_SPAWN, 9 спавнов — на месте для смоуков движка', MAP_W === 16 && MAP_H === 16 && STUB_MAP.cells.length === 256 && STUB_MAP.width === 16 && JSON.stringify(PLAYER_SPAWN) === JSON.stringify({ x: 1.5, y: 1.5, angle: 0 }) && STUB_SPAWNS.length === 9);
    R.ok('фикстура задаёт evacPos — Точку эвакуации ставит sim сущностью', STUB_RAID.evacPos !== undefined && STUB_RAID.evacPos.x === 2.5 && STUB_RAID.evacPos.y === 1.5, JSON.stringify(STUB_RAID.evacPos));
    R.ok('у кукол фикстуры ровно одно из wave/insurance (иначе Sim на ней не стартует)', STUB_SPAWNS.filter((e) => e.kind === 'puppet').every((e) => (e.wave !== undefined) !== (e.insurance === true)));
    const sim = new Sim(REID, STUB_RAID);
    const s0 = sim.getSnapshot();
    R.ok('new Sim(seed, STUB_RAID): карта — та же ссылка, что world.STUB_MAP; дверей нет; 10 сущностей (9 спавнов + Точка эвакуации)',
      s0.map === STUB_MAP && s0.doors.length === 0 && s0.entities.length === 10 && leadOf(s0).x === 1.5 && leadOf(s0).y === 1.5 && leadOf(s0).angle === 0,
      `${s0.entities.length} сущностей`);
    const evac = s0.entities[s0.entities.length - 1];
    R.ok('Точка эвакуации — последняя сущность: id 10, ключ закрытого состояния, evacPos (2.5; 1.5)',
      evac.id === 10 && evac.spriteKey === 'item:evac-closed' && evac.x === 2.5 && evac.y === 1.5, `#${evac.id} ${evac.spriteKey} (${evac.x}; ${evac.y})`);
    R.ok('слоты Арсенала 1..6: кинжал в слоте 1, «Судья» в слоте 2 — стартовый', JSON.stringify(leadOf(s0).weapons.map((w) => `${w.weaponId}@${w.slot}`)) === '["knife@1","judge@2"]' && leadOf(s0).weaponSlot === 2, JSON.stringify(leadOf(s0).weapons));
    // Боёвка SUMWOLF-5 активна: команды применяются. Special (SUMWOLF-6)
    // применяется классам со способностью; у пассивных (Воин Ордена, Разведчик),
    // Оператора и Рейда без класса — no-op по решению: ресурса нет, команда не
    // применяется и ресурс не тратится (abilities.ts, «НЕ К МЕСТУ»). Здесь Sim
    // без класса: шаг не должен ломаться, состояние — побайтно как без команды.
    // Полные прогоны по всем классам — tests/sim/abilities-smoke.mjs.
    const ref = new Sim(REID, STUB_RAID);
    const noop = new Sim(REID, STUB_RAID);
    noop.apply({ kind: 'special' });
    for (let i = 0; i < 300; i++) {
      noop.update(1000 / 60);
      ref.update(1000 / 60);
    }
    R.ok('special без класса — no-op по решению (SUMWOLF-6): шаг не ломает и побайтно совпадает с прогоном без команд', JSON.stringify(noop.getSnapshot()) === JSON.stringify(ref.getSnapshot()), `тик ${noop.getSnapshot().tick}, исход ${noop.getSnapshot().outcome}`);

    // select: слот со стволом выбирает его, пустой слот ничего не меняет.
    // Команда применяется на границе тика, поэтому после apply — один шаг.
    // Слоты 1..6 (SUMWOLF-41): слот 1 — кинжал; слот 0 не существует — команда
    // отбрасывается; пустой слот 3 ничего не меняет.
    R.ok('select: слот 1 берёт кинжал, слот 0 отбрасывается («Судья» остаётся), пустой слот 3 ничего не меняет', (() => {
      const k = new Sim(REID, STUB_RAID);
      k.apply({ kind: 'select', slot: 1 });
      k.update(1000 / 60);
      const zero = new Sim(REID, STUB_RAID);
      zero.apply({ kind: 'select', slot: 0 });
      zero.update(1000 / 60);
      const e = new Sim(REID, STUB_RAID);
      e.apply({ kind: 'select', slot: 3 });
      e.update(1000 / 60);
      return leadOf(k.getSnapshot()).weaponId === 'knife' && leadOf(k.getSnapshot()).weaponSlot === 1
        && leadOf(zero.getSnapshot()).weaponId === 'judge' && leadOf(zero.getSnapshot()).weaponSlot === 2
        && leadOf(e.getSnapshot()).weaponId === 'judge' && leadOf(e.getSnapshot()).weaponSlot === 2;
    })());

    sim.apply({ kind: 'trigger', held: true });
    sim.apply({ kind: 'select', slot: 3 });
    sim.apply({ kind: 'scheme' });
    sim.apply({ kind: 'angleDelta', delta: 0.1 });
    sim.apply({ kind: 'fire' });
    for (let i = 0; i < 300; i++) sim.update(1000 / 60);
    const after = sim.getSnapshot();
    // angleDelta 0.1 доворачивает оперативника на первом тике (player.ts);
    // дальше оба прогона (с командами и ref без них) шагают одинаково, поэтому
    // расхождение угла остаётся ровно 0.1 — состояние отличимо, шаг не сломан.
    R.ok('команды боёвки SUMWOLF-5 (trigger/fire/angleDelta; scheme без Персея и select пустого слота — нет) применяются: шаг не ломает, состояние отличимо от прогона без команд', after.tick > 200 && after.outcome === undefined && JSON.stringify(after) !== JSON.stringify(ref.getSnapshot()) && Math.abs(leadOf(after).angle - leadOf(ref.getSnapshot()).angle - 0.1) < 1e-9, `тик ${after.tick}, исход ${after.outcome}, Δугла ${(leadOf(after).angle - leadOf(ref.getSnapshot()).angle).toFixed(6)}`);
  }

  // ── 4. Граница angleDelta в applyCommand — второй рубеж (SUMWOLF-192) ──
  // Транспорт отвергает NaN/±Inf/|delta| > ANGLE_DELTA_MAX на входе (codec.ts,
  // ADR-0007 §7.1), но sim не доверяет транспорту: applyCommand держит ту же
  // границу сам (sim.ts ANGLE_DELTA_MAX — дубль константы net, sim её не
  // импортирует). Отбрасывается, а не clamp: прогон с недопустимой командой
  // побайтно равен прогону без неё — угол не изменился, остальные команды того
  // же тика применились. Постановка — публичный API Sim на STUB_RAID; каждый
  // прогон — новый экземпляр, так что сверка с опорным прогоном — ещё и
  // детерминизм отбраковки.
  {
    const { ANGLE_DELTA_MAX } = m.sim;
    const run = (cmds) => {
      const sim = new Sim(REID, STUB_RAID);
      for (const c of cmds) sim.apply(c);
      sim.update(SIM_TICK_MS);
      return sim.getSnapshot();
    };
    R.ok('ANGLE_DELTA_MAX в sim = 100 рад/тик — та же величина, что net/protocol.ts (ADR-0007 §7.1; tests/net/lockstep-smoke.mjs C9 держит 100 с той стороны): оба уровня границы согласованы', ANGLE_DELTA_MAX === 100, String(ANGLE_DELTA_MAX));

    // Остальные команды тика: шаг вперёд и выстрел «Судьёй» (обойма 5 → 4).
    const OTHERS = [{ kind: 'move', dir: 1 }, { kind: 'fire' }];
    const refSnap = run(OTHERS);
    const ref = JSON.stringify(refSnap);
    R.ok('постановка: без angleDelta остальные команды тика применяются (шаг, выстрел), угол 0', leadOf(refSnap).x > 1.5 && leadOf(refSnap).ammo === 4 && leadOf(refSnap).angle === 0, `x ${leadOf(refSnap).x.toFixed(3)}, обойма ${leadOf(refSnap).ammo}, угол ${leadOf(refSnap).angle}`);

    // 1e300 — конечное: прежняя проверка (только isFinite) его пропускала, угол
    // улетал; Number.MAX_VALUE дважды за тик — сценарий ADR-0007 §7.1 (Infinity
    // навсегда). Не число — данные без типов из транспорта.
    const BAD = [
      ['1e300', 1e300],
      ['−1e300', -1e300],
      ['Number.MAX_VALUE', Number.MAX_VALUE],
      ['−Number.MAX_VALUE', -Number.MAX_VALUE],
      ['100 + 1e-12 (первое за границей)', ANGLE_DELTA_MAX + 1e-12],
      ['−100 − 1e-12', -ANGLE_DELTA_MAX - 1e-12],
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['−Infinity', -Infinity],
      ["'0.5' (строка)", '0.5'],
      ['null', null],
      ['undefined (поля нет)', undefined],
      ['{} (объект)', {}],
    ];
    const spoiled = [];
    const threw = [];
    for (const [label, delta] of BAD) {
      // До и после остальных команд тика: отбраковка не трогает соседей.
      for (const cmds of [[{ kind: 'angleDelta', delta }, ...OTHERS], [...OTHERS, { kind: 'angleDelta', delta }]]) {
        try {
          const got = JSON.stringify(run(cmds));
          if (got !== ref) spoiled.push(`${label}: угол ${leadOf(JSON.parse(got)).angle}`);
        } catch (err) {
          threw.push(`${label}: ${err && err.message}`);
        }
      }
    }
    R.ok(`${BAD.length} недопустимых delta × 2 положения в тике (до и после остальных команд): без исключения, снапшот побайтно равен прогону без angleDelta — угол не изменился, шаг и выстрел применены`, spoiled.length === 0 && threw.length === 0, spoiled.concat(threw).join('; ') || `${BAD.length * 2} прогонов`);
    const twice = run([{ kind: 'angleDelta', delta: Number.MAX_VALUE }, { kind: 'angleDelta', delta: Number.MAX_VALUE }]);
    R.ok('сценарий ADR-0007 §7.1: Number.MAX_VALUE дважды за тик — угол остаётся конечным нулём (без границы — Infinity необратимо)', Number.isFinite(leadOf(twice).angle) && leadOf(twice).angle === 0, String(leadOf(twice).angle));

    // Граница включительно (≤, как в кодировщике и декодере). Старт: угол 0,
    // поворота клавишами нет → угол = delta точно; −0 в сумме даёт +0.
    const GOOD = [ANGLE_DELTA_MAX, -ANGLE_DELTA_MAX, ANGLE_DELTA_MAX - 1e-12, 0, -0, 5e-324, 0.0031];
    const missed = [];
    for (const delta of GOOD) {
      const angle = leadOf(run([{ kind: 'angleDelta', delta }])).angle;
      if (!(angle === (delta === 0 ? 0 : delta) && Number.isFinite(angle))) missed.push(`${delta} → ${angle}`);
    }
    R.ok('граница включительно: ±100 и 100 − 1e-12 применяются; 0, −0, денормал 5e-324 и типичное приращение мыши 0.0031 — точно (угол = delta), сингл не меняется', missed.length === 0, missed.join('; ') || GOOD.map(String).join(' '));
  }
}
