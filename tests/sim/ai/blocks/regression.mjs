/**
 * Регрессионный блок проб ИИ (перенос из tmp/sim-dev-ai, SUMWOLF-44/45/46/49/50/51):
 * тревога (крик/шум), поле зрения настороженного, удар в спину, ранение куклы,
 * поводок Кукловода; огневая дисциплина рядовых и тело врага (SUMWOLF-90);
 * приказ Кукловода кукле без цели (SUMWOLF-141).
 * Работает с ядром sim напрямую — как пробы sim-dev.
 */
import { makeLib } from '../probes/lib.mjs';
import { runAlarmProbe } from '../probes/alarm.mjs';
import { runFovProbe } from '../probes/fov.mjs';
import { runPainProbe } from '../probes/pain.mjs';
import { runPuppetHitProbe } from '../probes/puppet-hit.mjs';
import { runBossLeashProbe } from '../probes/boss-leash.mjs';
import { runFireDisciplineProbe } from '../probes/fire-discipline.mjs';
import { runPuppetOrderProbe } from '../probes/puppet-order.mjs';

export async function runRegression(R, m /* , T — утилиты смоука пробам не нужны */) {
  const L = makeLib(m);
  runAlarmProbe(R, L);
  runFovProbe(R, L);
  runPainProbe(R, L);
  runPuppetHitProbe(R, L);
  runBossLeashProbe(R, L);
  runFireDisciplineProbe(R, L);
  runPuppetOrderProbe(R, L, m);
}
