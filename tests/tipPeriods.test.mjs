import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterTipReports, payPeriodFor, shiftTipDate, sumTipReports, tipDates, tipReportIsMissing, tipStaffKey, tipWeekday } from '../src/lib/closing/tipPeriods.ts';
import { defaultWorkHours } from '../src/lib/work/model.ts';

test('semi-monthly periods stop on the 15th or the actual end of the month', () => {
  assert.deepEqual(payPeriodFor('2026-12-05'), { start: '2026-12-01', end: '2026-12-15' });
  assert.deepEqual(payPeriodFor('2026-12-05', 'second'), { start: '2026-12-16', end: '2026-12-31' });
  assert.deepEqual(payPeriodFor('2028-02-16'), { start: '2028-02-16', end: '2028-02-29' });
  assert.deepEqual(payPeriodFor(shiftTipDate('2026-01-01', -1)), { start: '2025-12-16', end: '2025-12-31' });
});

test('weekday and staff filters count a matching shift once and preserve the three accounting categories', () => {
  const reports = [
    { date: '2026-12-06', shift: 'dinner', crew: ['Alex S.', 'Sam'], tipsCents: 1200, serviceChargesCents: 415, thirdPartyCents: 12 },
    { date: '2026-12-07', shift: 'dinner', crew: ['Alex S.'], tipsCents: 100, serviceChargesCents: 5, thirdPartyCents: 0 },
    { date: '2026-12-13', shift: 'dinner', crew: ['Taylor'], tipsCents: 1400, serviceChargesCents: 100, thirdPartyCents: 12 },
  ];
  const filtered = filterTipReports(reports, tipStaffKey(' ALEX  S. '), 'Sunday');
  assert.deepEqual(filtered, [reports[0]]);
  assert.deepEqual(sumTipReports(filtered), { tipsCents: 1200, serviceChargesCents: 415, thirdPartyCents: 12 });
});

test('the calendar contains dates without any saved report', () => {
  const range = { start: '2026-12-05', end: '2026-12-07' };
  assert.deepEqual(tipDates(range), ['2026-12-05', '2026-12-06', '2026-12-07']);
  assert.deepEqual(tipDates(range, 1, 2).map(tipWeekday), ['Sunday', 'Monday']);
});

test('a missing report is due only after the last scheduled closing', () => {
  const date = '2026-12-04';
  const schedule = { businessHours: defaultWorkHours(), specialDates: [], savedDays: {} };
  schedule.businessHours.friday.lunch.customRanges = [{ start: '11:00', end: '13:00' }, { start: '14:00', end: '15:00' }];
  assert.equal(tipReportIsMissing(date, 'lunch', schedule, date, 14 * 60), false);
  assert.equal(tipReportIsMissing(date, 'lunch', schedule, date, 15 * 60), true);
  assert.equal(tipReportIsMissing(date, 'dinner', schedule, date, 15 * 60), false);
  assert.equal(tipReportIsMissing(date, 'dinner', schedule, '2026-12-05', 0), true);
  assert.equal(tipReportIsMissing('2026-12-06', 'dinner', schedule, date, 23 * 60), false);
});

test('the ledger follows dinner-only days, closures, and previously saved shift hours', () => {
  const date = '2026-12-06';
  const today = '2026-12-07';
  const schedule = { businessHours: defaultWorkHours(), specialDates: [], savedDays: {} };
  assert.equal(tipReportIsMissing(date, 'lunch', schedule, today, 0), false);
  assert.equal(tipReportIsMissing(date, 'dinner', schedule, today, 0), true);
  schedule.specialDates = [{ date, closureType: 'dinner' }];
  assert.equal(tipReportIsMissing(date, 'dinner', schedule, today, 0), false);
  schedule.savedDays[date] = [{ id: 'lunch-0', shift: 'lunch', range: 0, open: 11 * 60, close: 14 * 60 }];
  assert.equal(tipReportIsMissing(date, 'lunch', schedule, date, 14 * 60), true);
  assert.equal(tipReportIsMissing(date, 'dinner', schedule, today, 0), false);
});
