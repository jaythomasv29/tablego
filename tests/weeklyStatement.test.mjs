import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildWeeklyStatement, lineEstimate, statementWeek, weekContaining, formatPeriod, formatPhone } from '../src/lib/reports/weeklySummary.ts';
import { renderWeeklyStatementEmail } from '../src/lib/reports/weeklyEmail.ts';
import { renderWeeklyStatementPdf } from '../src/lib/reports/weeklyPdf.ts';
import { defaultRestaurant } from '../src/lib/restaurant/config.ts';

const week = { weekStart: '2026-12-14', weekEnd: '2026-12-20' };
const booking = (date, time, guests, status = 'confirmed', name = 'Guest') => ({ id: `${date}-${time}-${name}`, date, time, name, phone: '6505550100', guests, status });

test('a guest is estimated at $32 + 9.75% Palo Alto tax + 18% gratuity', () => {
  assert.deepEqual(lineEstimate(1), { subtotalCents: 3200, taxCents: 312, gratuityCents: 576, totalCents: 4088 });
  assert.deepEqual(lineEstimate(4), { subtotalCents: 12800, taxCents: 1248, gratuityCents: 2304, totalCents: 16352 });
});

test('the Sunday cron reports the Mon–Sun week ending that Sunday', () => {
  assert.deepEqual(statementWeek('2026-12-20'), week);
  assert.deepEqual(statementWeek('2026-12-22'), week);
  assert.deepEqual(weekContaining('2026-12-14'), week);
  assert.deepEqual(weekContaining('2026-12-20'), week);
  assert.deepEqual(statementWeek('2027-01-03'), { weekStart: '2026-12-28', weekEnd: '2027-01-03' });
});

test('cancelled, no-show and out-of-week bookings are excluded; rows sort by day and time', () => {
  const statement = buildWeeklyStatement([
    booking('2026-12-15', '7:00 PM', 2), booking('2026-12-15', '12:00 PM', 3, 'completed'),
    booking('2026-12-16', '6:00 PM', 4, 'cancelled'), booking('2026-12-17', '6:00 PM', 2, 'no-show'),
    booking('2026-12-21', '6:00 PM', 6), booking('2026-12-13', '6:00 PM', 6),
  ], week);
  assert.deepEqual(statement.lines.map(line => line.time), ['12:00 PM', '7:00 PM']);
  assert.deepEqual(statement.excluded, { cancelled: 1, cancelledGuests: 4, noShow: 1 });
  assert.equal(statement.totals.guests, 5);
  assert.equal(statement.totals.totalCents, 5 * 4088);
  assert.equal(statement.totals.commissionCents, 800); // 5% of $160.00
  assert.equal(statement.statementNumber, 'TG-THAI-20261220');
  assert.equal(statement.dueOn, '2027-01-03');
  assert.equal(statement.days.length, 7);
});

test('email escapes guest data and PDF output is a well-formed document', () => {
  const statement = buildWeeklyStatement([booking('2026-12-18', '7:00 PM', 2, 'confirmed', '<script>x</script>')], week);
  const html = renderWeeklyStatementEmail(statement, defaultRestaurant);
  assert.ok(!html.includes('<script>x'));
  assert.ok(html.includes('&lt;script&gt;'));
  const pdf = renderWeeklyStatementPdf(statement, defaultRestaurant).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
});

test('long weeks paginate the PDF', () => {
  const many = Array.from({ length: 80 }, (_, i) => booking('2026-12-18', '6:00 PM', 2, 'confirmed', `Guest ${i}`));
  const pdf = renderWeeklyStatementPdf(buildWeeklyStatement(many, week), defaultRestaurant).toString('latin1');
  assert.ok(Number(pdf.match(/\/Count (\d+)/)[1]) >= 3);
});

test('formatting helpers', () => {
  assert.equal(formatPeriod('2026-12-14', '2026-12-20'), 'Dec 14 – 20, 2026');
  assert.equal(formatPeriod('2026-12-28', '2027-01-03'), 'Dec 28, 2026 – Jan 3, 2027');
  assert.equal(formatPhone('+16503237700'), '(650) 323-7700');
});
