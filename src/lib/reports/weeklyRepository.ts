import 'server-only';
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

/** Sends once per week: a `weeklyStatements/{weekStart}` record blocks duplicate cron or manual sends. */
export async function sendWeeklyStatement(prepared: PreparedStatement, options: { resend?: boolean } = {}) {
  const { statement } = prepared;
  const ref = getServerDatabase().doc(`weeklyStatements/${statement.weekStart}`);
  const existing = await ref.get();
  if (existing.exists && existing.data()?.state === 'sent' && !options.resend) {
    return { sent: false, reason: 'already-sent', statementNumber: statement.statementNumber, sentAt: existing.data()?.sentAt?.toDate?.()?.toISOString() };
  }
  await ref.set({ state: 'sending', statementNumber: statement.statementNumber, weekStart: statement.weekStart, weekEnd: statement.weekEnd, startedAt: new Date() }, { merge: true });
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
