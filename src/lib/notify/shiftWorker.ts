import 'server-only';
import { randomUUID } from 'node:crypto';
import { getServerDatabase } from '../serverFirebase';
import { restaurantClock } from '../reservations/availability';
import { getWorkBoard } from '../work/repository';
import { dueShiftReminders, shiftReminderMinutes } from './shiftTiming';
import { loadTodayBookings } from './todayBookings';
import { formatShiftAlert, sendAdminAlert, telegramCaptureMode } from './telegram';

export async function processShiftReminders(now: Date, preview: boolean) {
  const { day } = await getWorkBoard();
  const horizon = restaurantClock(day.timezone, new Date(now.getTime() + shiftReminderMinutes * 60_000));
  const days = horizon.date === day.date ? [day] : [day, (await getWorkBoard(horizon.date)).day];
  const reminders = dueShiftReminders(days, day.timezone, now);
  if (preview) return { preview, timezone: day.timezone, schedules: days.map(({ date, shifts }) => ({ date, shifts })), due: reminders };
  if (telegramCaptureMode()) return { disabled: true };

  const db = getServerDatabase();
  const outcomes = [];
  const digests = new Map<string, string>();
  for (const { date, shift, minutesUntil } of reminders) {
    const ref = db.doc(`telegramShiftReminders/${date}-${shift.id}`);
    const previous = (await ref.get()).data();
    if (previous?.sentAt || previous?.leaseUntil > Date.now()) continue;
    let digest = digests.get(date);
    if (!digest) {
      digest = await loadTodayBookings(date, day.timezone);
      digests.set(date, digest);
    }
    const leaseId = randomUUID();
    const leased = await db.runTransaction(async tx => {
      const previous = (await tx.get(ref)).data();
      const time = Date.now();
      if (previous?.sentAt || previous?.leaseUntil > time) return false;
      tx.set(ref, { leaseId, leaseUntil: time + 120_000 });
      return true;
    });
    if (!leased) continue;

    const sent = await sendAdminAlert(`${formatShiftAlert(shift, minutesUntil)}\n\n${digest}`);
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).data()?.leaseId !== leaseId) return;
      if (sent) tx.set(ref, { sentAt: new Date() });
      else tx.delete(ref);
    });
    outcomes.push(sent);
  }
  return { due: reminders.length, sent: outcomes.filter(Boolean).length, failed: outcomes.filter(sent => !sent).length };
}
