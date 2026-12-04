import 'server-only';
import { after } from 'next/server';
import { displayTime, timeMinutes } from '../reservations/availability';
import type { ServiceReservation } from '../reservations/service';
import type { WorkShift } from '../work/model';
import { escapeHtml } from '../formatting/html';
import type { cateringInput } from '../catering/input';
import type { BookingInput } from '../reservations/input';

type ReservationAlert = Pick<BookingInput, 'name' | 'phone' | 'guests' | 'date' | 'time' | 'comments'> & { reservationId?: string; timezone?: string };
type CateringAlert = Pick<ReturnType<typeof cateringInput>, 'name' | 'phone' | 'partySize' | 'date' | 'time' | 'specialRequests'> & { cateringId?: string };

export function adminLink(path: string): string {
  const base = process.env.NEXT_PUBLIC_BASE_URL;
  if (!base) return '';
  try {
    const url = new URL(path, base);
    if (url.protocol === 'https:' || url.protocol === 'http:') return `\n<a href="${escapeHtml(url.href)}">Open staff dashboard</a>`;
  } catch {
    // The alert can still be read without a configured site URL.
  }
  return '';
}

export function formatReservationAlert(reservation: ReservationAlert): string {
  const when = [reservation.date, reservation.time, reservation.timezone].filter(Boolean).join(' ');
  return [
    '🍽 <b>New reservation</b>',
    `Guest: ${escapeHtml(reservation.name)}`,
    `Phone: ${escapeHtml(reservation.phone)}`,
    `Party size: ${escapeHtml(reservation.guests)}`,
    `When: ${escapeHtml(when)}`,
    `Notes: ${escapeHtml(reservation.comments || 'None')}`,
    reservation.reservationId && `Reference: ${escapeHtml(reservation.reservationId)}`,
  ].filter(Boolean).join('\n') + adminLink('/admin/reservation');
}

export function formatCateringAlert(request: CateringAlert): string {
  return [
    '🥡 <b>New catering request</b>',
    `Guest: ${escapeHtml(request.name)}`,
    `Phone: ${escapeHtml(request.phone)}`,
    `Headcount: ${escapeHtml(request.partySize)}`,
    `When: ${escapeHtml(request.date)} at ${escapeHtml(request.time || 'time not specified')}`,
    `Notes: ${escapeHtml(request.specialRequests || 'None')}`,
    request.cateringId && `Reference: ${escapeHtml(request.cateringId)}`,
  ].filter(Boolean).join('\n') + adminLink('/admin/cater');
}

export function formatShiftAlert(shift: Pick<WorkShift, 'shift' | 'open'>, minutesUntil: number): string {
  const name = shift.shift === 'lunch' ? 'Lunch' : 'Dinner';
  return [
    `⏰ <b>${name} shift reminder</b>`,
    `Hey team! ${name} starts at ${displayTime(shift.open)} (in ${minutesUntil} min).`,
    'Please check the Work board and get your station ready.',
  ].join('\n') + adminLink('/admin/work');
}

type DigestBooking = Pick<ServiceReservation, 'time' | 'name' | 'guests' | 'status'>;

export function formatTodayBookings(date: string, bookings: DigestBooking[], heading = 'Today’s reservations'): string {
  const booked = bookings.filter(({ status }) => status !== 'cancelled' && status !== 'no-show')
    .sort((a, b) => (timeMinutes(a.time) ?? 1440) - (timeMinutes(b.time) ?? 1440) || a.name.localeCompare(b.name));
  const title = `<b>${escapeHtml(heading)} · ${escapeHtml(date)}</b>`;
  const link = adminLink('/admin/reservation');
  if (!booked.length) return [title, 'No reservations on the books.'].join('\n') + link;

  const covers = booked.reduce((sum, booking) => sum + booking.guests, 0);
  const listed = booked.slice(0, 20);
  const rows = listed.map(({ time, name, guests, status }) => {
    const minutes = timeMinutes(time);
    const label = status === 'needs-review' ? 'needs review' : status;
    return `${minutes === null ? 'Time needs review' : displayTime(minutes)} · ${escapeHtml(name.replace(/\s+/g, ' ').slice(0, 100))} · ${guests || '—'} · ${escapeHtml(label)}`;
  });
  return [title, `${booked.length} bookings · ${covers} guests`, ...rows,
    booked.length > listed.length && `+${booked.length - listed.length} more in Bookings`,
  ].filter(Boolean).join('\n') + link;
}

let warnedMissingConfig = false;

export async function sendAdminAlert(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!token || !chatId) {
    if (!warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn('Telegram staff alerts need TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID.');
    }
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }),
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error('Telegram staff alert was rejected', { status: response.status });
      await response.body?.cancel();
      return false;
    }
    const result = await response.json();
    if (result?.ok === true) return true;
    console.error('Telegram staff alert was rejected.');
    return false;
  } catch {
    // Fetch errors can contain the token-bearing URL.
    console.error(controller.signal.aborted ? 'Telegram staff alert timed out.' : 'Telegram staff alert failed.');
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function notifyAdmin(text: string): Promise<void> {
  await sendAdminAlert(text);
}

export function telegramCaptureMode(): boolean {
  return process.env.TABLEGO_ENVIRONMENT === 'staging' ||
    ['capture', 'provider-test'].includes(process.env.TABLEGO_NOTIFICATION_MODE || '');
}

export function scheduleAdminAlert(format: () => string): void {
  if (telegramCaptureMode()) return;
  try {
    after(async () => {
      try { await notifyAdmin(format()); }
      catch { console.error('Telegram staff alert could not be prepared.'); }
    });
  } catch {
    console.error('Telegram staff alert could not be scheduled.');
  }
}
