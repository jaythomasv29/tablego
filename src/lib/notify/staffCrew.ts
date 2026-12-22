import 'server-only';
import { getServerDatabase } from '../serverFirebase';
import { escapeHtml } from '../formatting/html';
import { savedWeeklySchedule } from '../schedule/repository';
import type { ScheduleDay } from '../schedule/model';

type Shift = 'lunch' | 'dinner';
export type CrewUpdate = { shift: Shift; names: string[] | 'scheduled'; messageId: number; date: Date };

function scheduledCrew(weekday: string) {
  try {
    const schedule = JSON.parse(process.env.TELEGRAM_FRONT_SCHEDULE || '{}');
    const day = schedule.week?.[weekday];
    const names = (shift: Shift): string[] => Array.isArray(day?.[shift]) ?
      day[shift].filter((name: unknown) => typeof name === 'string' && validName(name)).slice(0, 12) : [];
    return { lunch: names('lunch'), dinner: names('dinner'),
      updated: typeof schedule.updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(schedule.updated) ? schedule.updated : '' };
  } catch {
    console.error('Unable to read the Telegram front-of-house schedule.');
    return { lunch: [], dinner: [], updated: '' };
  }
}

const namePattern = new RegExp(String.raw`^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,39}$`, 'u');
const validName = (name: string) => namePattern.test(name);

export function parseCrewUpdate(value: string, messageId: unknown, sentAt: unknown): CrewUpdate | null {
  const match = /^(lunch|dinner)\s+(.+)$/i.exec(value);
  if (!match || typeof messageId !== 'number' || !Number.isSafeInteger(messageId) || messageId < 1) return null;
  if (typeof sentAt !== 'number' || !Number.isSafeInteger(sentAt) || sentAt < 1 || sentAt > 8_640_000_000_000) return null;
  const date = new Date(sentAt * 1000);
  const shift = match[1].toLowerCase() as Shift;
  if (match[2].trim().toLowerCase() === 'confirm') return { shift, names: 'scheduled', messageId, date };
  const names = match[2].split(',').map(name => name.trim().replace(/\s+/g, ' '));
  if (names.length > 12 || names.some(name => !validName(name)) ||
      new Set(names.map(name => name.toLowerCase())).size !== names.length) return null;
  return { shift, names, messageId, date };
}

export async function staffCrewReply(date: string, update?: CrewUpdate): Promise<string> {
  const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const dayKey = weekday.slice(0, 3).toLowerCase() as ScheduleDay;
  const saved = await savedWeeklySchedule();
  const planned = saved?.week[dayKey];
  const scheduled = saved && planned ?
    { lunch: planned.lunch ?? [], dinner: planned.dinner ?? [], updated: saved.updatedAt.slice(0, 10) } : scheduledCrew(dayKey);
  const db = getServerDatabase();
  const day = db.doc(`telegramShiftCrew/${date}`);
  if (update) {
    const names = update.names === 'scheduled' ? scheduled[update.shift] : update.names;
    if (!names.length) return 'No front-of-house crew is scheduled for that shift. Enter the names directly, for example <code>/crew lunch Alex, Sam</code>.';
    await db.runTransaction(async tx => {
      const entry = (await tx.get(day)).data()?.[update.shift];
      if (entry?.messageId >= update.messageId) return;
      const crew = { names, messageId: update.messageId, recordedAt: new Date() };
      tx.set(day, { [update.shift]: crew }, { merge: true });
      tx.create(day.collection('entries').doc(String(update.messageId)), { ...crew, shift: update.shift });
    });
  }
  const roster = (await day.get()).data();
  const list = (shift: 'lunch' | 'dinner') => {
    const names = roster?.[shift]?.names;
    return Array.isArray(names) && names.length ? names.map(escapeHtml).join(', ') : 'Nobody recorded yet';
  };
  return [
    `<b>Who worked today? · ${weekday}, ${date}</b>`,
    `Lunch planned: ${scheduled.lunch.map(escapeHtml).join(', ') || 'None on the schedule'}`,
    `Lunch recorded: ${list('lunch')}`,
    `Dinner planned: ${scheduled.dinner.map(escapeHtml).join(', ') || 'None on the schedule'}`,
    `Dinner recorded: ${list('dinner')}`,
    scheduled.updated && `Weekly schedule updated ${scheduled.updated}.`,
    '',
    'If the planned crew worked, enter <code>/crew lunch confirm</code> or <code>/crew dinner confirm</code>.',
    'If it changed, enter the full crew:',
    '<code>/crew lunch Alex, Sam</code>',
    '<code>/crew dinner Alex, Taylor</code>',
  ].filter(Boolean).join('\n');
}
