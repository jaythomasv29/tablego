import { requireAdmin } from '@/lib/auth/admin';
import { importSquareTipReport, tipReportsForDate } from '@/lib/closing/tipReportRepository';
import { restaurantClock, validDate } from '@/lib/reservations/availability';
import { privateJson, ReservationError, reservationError } from '@/lib/reservations/http';
import { businessTimezone } from '@/lib/reservations/policy';
import { getServerDatabase } from '@/lib/serverFirebase';

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const settings = await getServerDatabase().doc('settings/general').get();
    const { date: today } = restaurantClock(businessTimezone(settings.data()));
    const date = new URL(request.url).searchParams.get('date') || today;
    if (!validDate(date)) throw new ReservationError('Choose a valid date.');
    return privateJson({ date, today, ...await tipReportsForDate(date) });
  } catch (error) {
    return reservationError(error);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const { text } = await request.json();
    const { date, shift } = await importSquareTipReport(text);
    return privateJson({ date, shift });
  } catch (error) {
    return reservationError(error);
  }
}
