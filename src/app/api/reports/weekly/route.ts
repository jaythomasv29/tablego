import { requireAdmin } from '@/lib/auth/admin';
import { isNotificationWorker } from '@/lib/reservations/worker';
import { privateJson, reservationError } from '@/lib/reservations/http';
import { prepareWeeklyStatement, sendWeeklyStatement } from '@/lib/reports/weeklyRepository';

export const maxDuration = 60;
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };

// Vercel cron (Sunday night, Pacific): send the Mon–Sun statement that just ended.
export async function GET(request: Request) {
  const worker = isNotificationWorker(request);
  if (!worker) { const denied = await requireAdmin(request); if (denied) return denied; }
  try {
    const url = new URL(request.url), preview = url.searchParams.get('preview');
    const prepared = await prepareWeeklyStatement(url.searchParams.get('week'));
    if (preview === 'html') return new Response(prepared.html, { headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
    if (preview === 'pdf') return new Response(new Uint8Array(prepared.pdf), { headers: { ...privateHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${prepared.filename}"` } });
    if (!worker) return privateJson({ error: 'Use POST to send a statement manually' }, 405);
    return privateJson(await sendWeeklyStatement(prepared));
  } catch (error) {
    console.error('Unable to prepare the weekly reservation statement.');
    return reservationError(error);
  }
}

// Manual send by staff: POST /api/reports/weekly?week=2026-12-14[&resend=1]
export async function POST(request: Request) {
  if (!isNotificationWorker(request)) { const denied = await requireAdmin(request); if (denied) return denied; }
  try {
    const url = new URL(request.url);
    const prepared = await prepareWeeklyStatement(url.searchParams.get('week'));
    return privateJson(await sendWeeklyStatement(prepared, { resend: url.searchParams.get('resend') === '1' }));
  } catch (error) {
    console.error('Unable to send the weekly reservation statement.');
    return reservationError(error);
  }
}
