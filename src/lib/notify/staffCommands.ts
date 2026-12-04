import 'server-only';
import { cateringLead, cateringRecord, cateringStatusLabels, filterCatering } from '../catering/admin';
import { escapeHtml } from '../formatting/html';
import { restaurantClock } from '../reservations/availability';
import { businessTimezone } from '../reservations/policy';
import { getServerDatabase } from '../serverFirebase';
import { parseCrewUpdate, staffCrewReply, type CrewUpdate } from './staffCrew';
import { adminLink } from './telegram';
import { loadTodayBookings } from './todayBookings';

type StaffCommand = { action: 'today' | 'tomorrow' | 'catering' | 'crew' | 'crew-help'; update?: CrewUpdate };

export function staffCommand(update: unknown, chatId: string): StaffCommand | null {
  const message = (update as { message?: {
    message_id?: number;
    date?: number;
    chat?: { id?: number; type?: string };
    from?: { is_bot?: boolean };
    text?: unknown;
  } } | null)?.message;
  if (!message?.chat || !['group', 'supergroup'].includes(message.chat.type || '') ||
      String(message.chat.id) !== chatId || !message.from || message.from.is_bot ||
      typeof message.text !== 'string') return null;

  const match = /^\/(today|tomorrow|catering|crew)(?:@thaiphoon_restaurant_bot)?(?:[ \t]+(.*))?$/i.exec(message.text.trim());
  if (!match) return null;
  const action = match[1].toLowerCase() as StaffCommand['action'];
  if (!match[2]) return { action };
  if (action !== 'crew') return null;
  const crewUpdate = parseCrewUpdate(match[2], message.message_id, message.date);
  return crewUpdate ? { action, update: crewUpdate } : { action: 'crew-help' };
}

export async function staffCommandReply(command: StaffCommand, now = new Date()): Promise<string> {
  const db = getServerDatabase();
  const timezone = businessTimezone((await db.doc('settings/general').get()).data());
  const { date } = restaurantClock(timezone, now);

  if (command.action === 'crew-help') return 'Use <code>/crew lunch Alex, Sam</code> or <code>/crew dinner Alex, Taylor</code>. Enter the full crew, separated by commas.';
  if (command.action === 'crew') return staffCrewReply(command.update ? restaurantClock(timezone, command.update.date).date : date, command.update);
  if (command.action === 'today') return loadTodayBookings(date, timezone);
  if (command.action === 'tomorrow') {
    const next = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return loadTodayBookings(next, timezone, 'Tomorrow’s reservations');
  }

  const [records, staffRecords] = await Promise.all([
    db.collection('catering').select('date', 'time', 'name', 'partySize', 'guests', 'status', 'createdAt', 'isTest').get(),
    db.collection('cateringStaff').select('workflowStage', 'updatedAt').get(),
  ]);
  const staff = new Map(staffRecords.docs.map(doc => [doc.id, doc.data()]));
  const leads = records.docs.flatMap(doc => {
    const record = doc.data();
    return record.isTest === true ? [] : [cateringLead(doc.id, cateringRecord(record, staff.get(doc.id)), timezone)];
  });
  const active = filterCatering(leads, { filter: 'active', search: '', dueOnly: false, sort: 'event' }, timezone, now);
  const title = '<b>Active catering requests</b>';
  if (!active.length) return `${title}\nNo open catering requests.${adminLink('/admin/cater')}`;
  const listed = active.slice(0, 15);
  const rows = listed.map(lead => {
    const field = (value: string, max: number) => escapeHtml(value.replace(/\s+/g, ' ').trim().slice(0, max));
    const dateAndTime = [lead.date, field(lead.time, 25)].filter(Boolean).join(' ') || 'Date needs review';
    return `${dateAndTime} · ${field(lead.name, 90)} · ${field(lead.partySize, 20) || '—'} guests · ${cateringStatusLabels[lead.status]}`;
  });
  return [title, `${active.length} open`, ...rows, active.length > listed.length && `+${active.length - listed.length} more in Catering`]
    .filter(Boolean).join('\n') + adminLink('/admin/cater');
}
