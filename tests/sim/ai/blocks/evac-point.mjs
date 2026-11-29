/**
 * Регрессия SUMWOLF-60: Точка эвакуации — сущность из обязательного evacPos,
 * переходного статуса нет. Id Точки на авторской карте и в фикстуре; ошибки
 * старта (нет поля, стена, ячейка двери, тело, оперативник, NaN); запись сцены
 * с ключом Точки целью не служит. (Перенос пробы sim-dev
 * tmp/simdev-60-56-64/probe-60.mjs; id и числа сущностей — по составу карты
 * Рейда, SUMWOLF-176: +12 ящиков патронов на маршрутах.)
 */
export function runEvacPointProbe(R, m) {
  const { createSimState, snapshotOf } = m.state;
  const { createRaidMap } = m.raidmap;
  const { STUB_RAID } = m.world;
  const raid = createRaidMap();

  const evacOf = (s) => snapshotOf(s).entities.find((e) => String(e.spriteKey).startsWith('item:evac'));
  const starts = (data, cls = '') => {
    try {
      return { s: createSimState(1, data, cls) };
    } catch (err) {
      return { err: String(err.message) };
    }
  };

  R.section('SUMWOLF-60: Точка — сущность из evacPos');
  {
    const s = createSimState(1, raid);
    const evac = evacOf(s);
    const spawns = raid.spawns.length;
    R.ok(`авторская карта: Точка — #${evac ? evac.id : '?'} из ${s.entities.length}, последняя в entities, id = записям спавна + 1`,
      evac !== undefined && evac.id === 78 && s.entities.length === 78
        && s.entities[s.entities.length - 1] === s.evacPoint && spawns === 77,
      `записей спавна ${spawns}, сущностей ${s.entities.length}`);
    R.ok('авторская карта: позиция Точки = evacPos (12,5; 3,5), ключ закрытый, без itemId',
      evac !== undefined && evac.x === raid.evacPos.x && evac.y === raid.evacPos.y
        && evac.spriteKey === 'item:evac-closed' && s.evacPoint.itemId === null,
      evac ? `(${evac.x}; ${evac.y}) ${evac.spriteKey}` : 'нет');
    R.ok('в данных Рейда нет записи с ключом Точки (только поле evacPos)',
      !raid.spawns.some((sp) => sp.kind === 'item' && String(sp.spriteKey).startsWith('item:evac')));
    const t = createSimState(1, STUB_RAID);
    const te = evacOf(t);
    R.ok(`фикстура STUB_RAID: Точка #${te ? te.id : '?'} из ${t.entities.length}`, te ? te.id === 10 && t.entities.length === 10 : false);
  }

  R.section('SUMWOLF-60: ошибки старта — как у прочих спавнов');
  {
    const noField = { ...raid };
    delete noField.evacPos;
    R.throws('нет поля evacPos — старт падает с ошибкой данных (не TypeError)', () => createSimState(1, noField), 'нет Точки эвакуации');
    R.throws('evacPos в стене', () => createSimState(1, { ...raid, evacPos: { x: 0.5, y: 0.5 } }), 'в занятом месте');
    R.throws('evacPos вне карты', () => createSimState(1, { ...raid, evacPos: { x: 99.5, y: 1.5 } }), 'в занятом месте');
    R.throws('evacPos в ячейке двери (16,22) — замок яруса 2 закрыт', () => createSimState(1, { ...raid, evacPos: { x: 16.5, y: 22.5 } }), 'в занятом месте');
    R.throws('evacPos в ячейке двери (9,5) — без замка, но закрыта', () => createSimState(1, { ...raid, evacPos: { x: 9.5, y: 5.5 } }), 'в занятом месте');
    R.throws('evacPos на теле врага', () => createSimState(1, { ...raid, evacPos: { x: 4.5, y: 7.5 } }), 'в занятом месте');
    R.throws('evacPos на оперативнике (Точка входа)', () => createSimState(1, { ...raid, evacPos: { x: raid.playerSpawns[0].x, y: raid.playerSpawns[0].y } }), 'в занятом месте');
    R.throws('evacPos с испорченной координатой (NaN)', () => createSimState(1, { ...raid, evacPos: { x: NaN, y: 3.5 } }), 'в занятом месте');
  }

  R.section('SUMWOLF-60: поиск по ключу вышел — запись сцены с ключом Точки не цель');
  {
    // В данных контрактом такая запись не предусмотрена (ADR-0004 п. 14); если она
    // придёт — sim её целью не считает: Точка одна, из evacPos (id = записи + 1).
    const { s } = starts({ ...raid, spawns: [...raid.spawns, { kind: 'item', x: 11.5, y: 2.5, spriteKey: 'item:evac' }] });
    const snap = snapshotOf(s);
    const keys = snap.entities.filter((e) => String(e.spriteKey).startsWith('item:evac')).map((e) => `${e.id}:${e.spriteKey}`);
    R.ok('цель — только сущность из evacPos (#79 = записи + 1): запись сцены стала обычным предметом (#78)',
      s.evacPoint.id === 79 && keys.join(' ') === '78:item:evac 79:item:evac-closed' && s.entities.length === 79,
      keys.join(' '));
    s.bossDead = true;
    s.players[0].x = raid.evacPos.x;
    s.players[0].y = raid.evacPos.y;
    m.player.stepPlayer(s, s.players[0]);
    m.player.checkEvacuation(s, s.players[0]);
    R.ok('эвакуация считается по позиции сущности evacPos', s.outcome === 'evacuation', String(s.outcome));
  }
}
