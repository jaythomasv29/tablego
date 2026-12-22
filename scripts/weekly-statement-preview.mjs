// Renders the weekly statement email (HTML) and PDF attachment to artifacts/weekly-statement/ for review.
//   node --experimental-strip-types scripts/weekly-statement-preview.mjs [weekStart=2026-12-14]
// With GOOGLE_APPLICATION_CREDENTIALS pointing at a service-account key it reads live reservations;
// without one it renders the built-in sample week so the layout can be reviewed offline. Nothing is sent.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildWeeklyStatement, weekContaining } from '../src/lib/reports/weeklySummary.ts';
import { renderWeeklyStatementEmail, weeklyStatementSubject } from '../src/lib/reports/weeklyEmail.ts';
import { renderWeeklyStatementPdf, weeklyStatementFilename } from '../src/lib/reports/weeklyPdf.ts';
import { defaultRestaurant } from '../src/lib/restaurant/config.ts';

const week = weekContaining(process.argv[2] || '2026-12-14');
const sample = [
  ['2026-12-14', '5:30 PM', 'Daniel Okafor', '6505550142', 2, 'completed'],
  ['2026-12-14', '6:45 PM', 'Priya Raman', '4085550187', 4, 'completed'],
  ['2026-12-14', '7:30 PM', 'Marcus Lee', '6505550119', 2, 'cancelled'],
  ['2026-12-15', '12:00 PM', 'Elena Vasquez', '6505550163', 3, 'completed'],
  ['2026-12-15', '6:00 PM', 'Tom Nguyen', '6505550128', 2, 'completed'],
  ['2026-12-15', '7:15 PM', 'Rachel Kim', '4155550174', 5, 'completed'],
  ['2026-12-16', '12:30 PM', 'Stanford GSB Lunch', '6505550101', 8, 'completed'],
  ['2026-12-16', '6:30 PM', 'Hannah Brooks', '6505550156', 2, 'completed'],
  ['2026-12-16', '8:00 PM', 'Kevin Chou', '6505550133', 3, 'no-show'],
  ['2026-12-17', '5:45 PM', 'Aisha Patel', '6505550190', 4, 'completed'],
  ['2026-12-17', '6:30 PM', 'Jordan Ellis', '6505550111', 2, 'completed'],
  ['2026-12-17', '7:45 PM', 'Mei Lin Chen', '4085550145', 6, 'completed'],
  ['2026-12-18', '12:15 PM', 'Samuel Ortiz', '6505550177', 2, 'completed'],
  ['2026-12-18', '6:00 PM', 'Lauren Whitfield', '6505550122', 4, 'completed'],
  ['2026-12-18', '7:00 PM', 'Holiday Party · Ramirez', '6505550168', 10, 'completed'],
  ['2026-12-18', '8:15 PM', 'Chris Delgado', '6505550136', 2, 'completed'],
  ['2026-12-19', '12:30 PM', 'Naomi Feldman', '6505550184', 3, 'completed'],
  ['2026-12-19', '5:30 PM', 'Ben Hartley', '6505550109', 4, 'completed'],
  ['2026-12-19', '6:15 PM', 'Sofia Rossi', '4155550152', 2, 'cancelled'],
  ['2026-12-19', '7:00 PM', 'Arjun Mehta', '6505550195', 6, 'completed'],
  ['2026-12-19', '8:00 PM', 'Grace Wu', '6505550117', 2, 'completed'],
  ['2026-12-20', '12:00 PM', 'Olivia Grant', '6505550140', 4, 'completed'],
  ['2026-12-20', '5:45 PM', 'David Park', '6505550126', 3, 'completed'],
  ['2026-12-20', '6:30 PM', 'Emily Sato', '6505550161', 5, 'completed'],
].map(([date, time, name, phone, guests, status], index) => ({ id: `sample-${index}`, date, time, name, phone, guests, status }));

async function liveBookings() {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) return null;
  const { cert, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const key = JSON.parse(await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  const db = getFirestore(initializeApp({ credential: cert(key), projectId: key.project_id }));
  const general = (await db.doc('settings/general').get()).data() || {};
  const snapshot = await db.collection('reservations').where('date', '>=', week.weekStart).where('date', '<=', week.weekEnd).get();
  const status = record => {
    const value = String(record.status || 'pending').toLowerCase();
    if (value === 'canceled') return 'cancelled';
    return record.attendanceStatus === 'no-show' ? 'no-show' : value;
  };
  return {
    restaurant: { ...defaultRestaurant, ...(general.restaurant || {}) },
    bookings: snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(r => r.isTest !== true && Number.isInteger(r.guests))
      .map(r => ({ id: r.id, date: r.date, time: String(r.time || ''), name: String(r.name || 'Guest'), phone: String(r.phone || ''), guests: r.guests, status: status(r) })),
  };
}

const live = await liveBookings();
const restaurant = live?.restaurant || defaultRestaurant;
const statement = buildWeeklyStatement(live?.bookings || sample, week);
const directory = 'artifacts/weekly-statement';
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/email-${week.weekStart}.html`, renderWeeklyStatementEmail(statement, restaurant));
await writeFile(`${directory}/${weeklyStatementFilename(statement)}`, renderWeeklyStatementPdf(statement, restaurant));
console.log(JSON.stringify({ source: live ? 'live Firestore' : 'sample week', subject: weeklyStatementSubject(statement, restaurant),
  directory, totals: statement.totals, excluded: statement.excluded }, null, 2));
