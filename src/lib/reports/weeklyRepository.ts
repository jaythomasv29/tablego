import 'server-only';
import { randomUUID } from 'node:crypto';
import { getServerDatabase } from '../serverFirebase';
import { createEmailTransport } from '../notificationTransport';
import { businessTimezone } from '../reservations/policy';
import { serviceReservation } from '../reservations/service';
import { restaurantClock } from '../reservations/availability';
import { restaurantIdentity, type RestaurantIdentity } from '../restaurant/config';
import { buildWeeklyStatement, statementWeek, weekContaining, type WeeklyStatement } from './weeklySummary';
import { renderWeeklyStatementEmail, renderWeeklyStatementText, weeklyStatementSubject } from './weeklyEmail';
import { renderWeeklyStatementPdf, weeklyStatementFilename } from './weeklyPdf';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const port = Number(process.env.SMTP_PORT || 587);
const transport = createEmailTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465, requireTLS: port !== 465,
  connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000, auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS } });

export interface PreparedStatement {
  statement: WeeklyStatement; restaurant: RestaurantIdentity; recipient: string;
  subject: string; html: string; text: string; pdf: Buffer; filename: string;
}

/** Builds the statement for the week containing `week` (YYYY-MM-DD), or the latest completed Mon–Sun week. */
export async function prepareWeeklyStatement(week?: string | null, now = new Date()): Promise<PreparedStatement> {
  const db = getServerDatabase();
  const general = (await db.doc('settings/general').get()).data();
  const timezone = businessTimezone(general), restaurant = restaurantIdentity(general?.restaurant);
  if (week && !DATE.test(week)) throw new Error('week must be YYYY-MM-DD');
  const period = week ? weekContaining(week) : statementWeek(restaurantClock(timezone, now).date);
  // Legacy bookings may store timestamps, so normalize every record like the Today board does.
  const snapshot = await db.collection('reservations').select('date', 'time', 'name', 'phone', 'guests', 'status', 'attendanceStatus', 'isTest').get();
  const bookings = snapshot.docs.flatMap(doc => {
    const record = doc.data();
    if (record.isTest === true) return [];
    const booking = serviceReservation(doc.id, record, timezone);
    if (!booking.date || booking.date < period.weekStart || booking.date > period.weekEnd) return [];
    return [{ id: booking.id, date: booking.date, time: booking.time, name: booking.name, phone: booking.phone, guests: booking.guests, status: booking.status }];
  });
  const statement = buildWeeklyStatement(bookings, period);
  return {
    statement, restaurant, recipient: process.env.WEEKLY_STATEMENT_RECIPIENT || restaurant.email,
    subject: weeklyStatementSubject(statement, restaurant),
    html: renderWeeklyStatementEmail(statement, restaurant), text: renderWeeklyStatementText(statement, restaurant),
    pdf: renderWeeklyStatementPdf(statement, restaurant), filename: weeklyStatementFilename(statement),
  };
}

const CLAIM_TTL_MS = 10 * 60 * 1000;

/**
 * Sends once per week. A transaction claims `weeklyStatements/{weekStart}` before sending, so
 * concurrent cron runs (e.g. two Vercel projects deploying the same repo) cannot both send.
 */
export async function sendWeeklyStatement(prepared: PreparedStatement, options: { resend?: boolean } = {}) {
  const { statement } = prepared;
  const db = getServerDatabase(), ref = db.doc(`weeklyStatements/${statement.weekStart}`);
  const claimId = randomUUID(), now = new Date();
  const blocked = await db.runTransaction(async tx => {
    const existing = (await tx.get(ref)).data();
    if (existing?.state === 'sent' && !options.resend) return { reason: 'already-sent', sentAt: existing.sentAt?.toDate?.()?.toISOString() };
    const startedAt: Date | undefined = existing?.startedAt?.toDate?.();
    if (existing?.state === 'sending' && startedAt && now.getTime() - startedAt.getTime() < CLAIM_TTL_MS) return { reason: 'in-progress' };
    tx.set(ref, { state: 'sending', claimId, statementNumber: statement.statementNumber, weekStart: statement.weekStart, weekEnd: statement.weekEnd, startedAt: now }, { merge: true });
    return null;
  });
  if (blocked) return { sent: false, statementNumber: statement.statementNumber, ...blocked };
  try {
    const result = await transport.sendMail({
      from: `"TableGo Statements" <${process.env.EMAIL_USER}>`, to: prepared.recipient,
      subject: prepared.subject, html: prepared.html, text: prepared.text,
      attachments: [{ filename: prepared.filename, content: prepared.pdf, contentType: 'application/pdf' }],
    });
    await ref.set({ state: 'sent', sentAt: new Date(), recipient: prepared.recipient, messageId: result.messageId || null,
      totals: statement.totals, reservationIds: statement.lines.map(line => line.id) }, { merge: true });
    return { sent: true, statementNumber: statement.statementNumber, recipient: prepared.recipient, totals: statement.totals };
  } catch (error) {
    await ref.set({ state: 'failed', failedAt: new Date() }, { merge: true });
    throw error;
  }
}
