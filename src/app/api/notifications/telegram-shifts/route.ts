import { createHash, timingSafeEqual } from 'node:crypto';
import { processShiftReminders } from '@/lib/notify/shiftWorker';
import { privateJson, reservationError } from '@/lib/reservations/http';

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.TELEGRAM_SHIFT_CRON_SECRET;
  const authorization = request.headers.get('authorization') || '';
  const hash = (value: string) => createHash('sha256').update(value).digest();
  if (!secret || secret.length < 32 || authorization.length > 1024 ||
      !timingSafeEqual(hash(authorization), hash(`Bearer ${secret}`))) {
    return privateJson({ error: 'Scheduler authentication required' }, 401);
  }

  try {
    const preview = new URL(request.url).searchParams.get('preview') === '1';
    const result = await processShiftReminders(new Date(), preview);
    return privateJson(result, result.failed ? 502 : 200);
  } catch (error) {
    console.error('Unable to process Telegram shift reminders.');
    return reservationError(error);
  }
}
