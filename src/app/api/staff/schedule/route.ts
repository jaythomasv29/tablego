import { adminSession, requireAdmin } from '@/lib/auth/admin';
import { privateJson, ReservationError, reservationError } from '@/lib/reservations/http';
import { getWeeklySchedule, saveWeeklySchedule } from '@/lib/schedule/repository';

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return privateJson(await getWeeklySchedule());
  } catch (error) {
    return reservationError(error);
  }
}

export async function PUT(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const session = await adminSession(request);
    if (!session) throw new ReservationError('Staff sign-in required.', 401);
    return privateJson({ schedule: await saveWeeklySchedule(await request.json(), session.id) });
  } catch (error) {
    return reservationError(error);
  }
}
