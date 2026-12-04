import { createHash, timingSafeEqual } from 'node:crypto';
import { processShiftReminders } from '@/lib/notify/shiftWorker';
import { loadTodayBookings } from '@/lib/notify/todayBookings';
import { sendAdminAlert, telegramCaptureMode } from '@/lib/notify/telegram';
import { getWorkBoard } from '@/lib/work/repository';
import { privateJson, reservationError } from '@/lib/reservations/http';

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.TELEGRAM_SHIFT_CRON_SECRET;
  const authorization = request.headers.get('authorization') || '';
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return Boolean(secret && secret.length >= 32 && authorization.length <= 1024 &&
    timingSafeEqual(hash(authorization), hash(`Bearer ${secret}`)));
}

export async function GET(request: Request) {
  if (!authorized(request)) return privateJson({ error: 'Scheduler authentication required' }, 401);

  try {
    const preview = new URL(request.url).searchParams.get('preview') === '1';
    const result = await processShiftReminders(new Date(), preview);
    return privateJson(result, result.failed ? 502 : 200);
  } catch (error) {
    console.error('Unable to process Telegram shift reminders.');
    return reservationError(error);
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return privateJson({ error: 'Scheduler authentication required' }, 401);
  if (telegramCaptureMode()) return privateJson({ error: 'Live Telegram delivery is disabled' }, 503);
  try {
    const { today, day } = await getWorkBoard();
    const digest = await loadTodayBookings(today, day.timezone);
    const sent = await sendAdminAlert(`<b>Live preview · No action needed</b>\n\n${digest}`);
    return privateJson({ sent, date: today }, sent ? 200 : 502);
  } catch (error) {
    console.error('Unable to send the Telegram reservation preview.');
    return reservationError(error);
  }
}
