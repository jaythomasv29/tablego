import { requireAdmin } from '@/lib/auth/admin';
import { cateringStatus, closedCatering } from '@/lib/catering/admin';
import { restaurantClock } from '@/lib/reservations/availability';
import { bookingState } from '@/lib/reservations/domain';
import { privateJson, reservationError } from '@/lib/reservations/http';
import { businessTimezone } from '@/lib/reservations/policy';
import { getServerDatabase } from '@/lib/serverFirebase';
import { getLocalDateString } from '@/utils/dateUtils';

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const db = getServerDatabase();
    const [settings, inquiries, staff] = await Promise.all([
      db.doc('settings/general').get(),
      db.collection('catering').select('status').get(),
      db.collection('cateringStaff').select('workflowStage').get(),
    ]);
    const timezone = businessTimezone(settings.data());
    const { date } = restaurantClock(timezone);

    // Both date strings and older Timestamp values exist. Bound the reads on either side
    // of the business date, then normalize each candidate to the restaurant's timezone.
    const lower = new Date(`${date}T00:00:00Z`);
    const upper = new Date(lower);
    lower.setUTCDate(lower.getUTCDate() - 2);
    upper.setUTCDate(upper.getUTCDate() + 3);
    const dateFields = db.collection('reservations').select('date', 'status', 'attendanceStatus');
    const [strings, timestamps] = await Promise.all([
      dateFields.where('date', '>=', lower.toISOString().slice(0, 10)).where('date', '<', upper.toISOString().slice(0, 10)).get(),
      dateFields.where('date', '>=', lower).where('date', '<', upper).get(),
    ]);
    const reservationsToday = [...strings.docs, ...timestamps.docs].filter(doc => {
      const record = doc.data();
      const state = bookingState(record);
      if (state === 'cancelled' || state === 'no-show') return false;
      try { return getLocalDateString(record.date, timezone) === date; }
      catch { return false; }
    }).length;
    const stages = new Map(staff.docs.map(doc => [doc.id, doc.data().workflowStage]));
    const activeCatering = inquiries.docs.filter(doc =>
      !closedCatering(cateringStatus({ status: doc.data().status, workflowStage: stages.get(doc.id) }))).length;
    return privateJson({ reservationsToday, activeCatering });
  } catch (error) {
    return reservationError(error);
  }
}
