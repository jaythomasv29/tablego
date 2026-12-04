import 'server-only';
import { getServerDatabase } from '../serverFirebase';
import { serviceReservation } from '../reservations/service';
import { formatTodayBookings } from './telegram';

export async function loadTodayBookings(date: string, timezone: string, heading?: string): Promise<string> {
  // Match the Today board's date normalization for older timestamp-based bookings.
  const snapshot = await getServerDatabase().collection('reservations')
    .select('date', 'time', 'name', 'guests', 'status', 'attendanceStatus', 'isTest').get();
  const bookings = snapshot.docs.flatMap(doc => {
    const record = doc.data();
    if (record.isTest === true) return [];
    const booking = serviceReservation(doc.id, record, timezone);
    return booking.date === date ? [booking] : [];
  });
  return formatTodayBookings(date, bookings, heading);
}
