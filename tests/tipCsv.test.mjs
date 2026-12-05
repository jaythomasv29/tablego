import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shiftTipsCsv, staffTipsCsv } from '../src/lib/closing/tipCsv.ts';
import { filterTipReports } from '../src/lib/closing/tipPeriods.ts';

const timezone = 'America/Los_Angeles';
const paid = {
  date: '2026-12-02', shift: 'dinner', crew: ['Alex "A"', '=Name'], recordedAt: '2026-12-03T05:10:00Z',
  telegramAt: '2026-12-03T05:10:00Z', tipsCents: 10000, thirdPartyCents: 2000, serviceChargesCents: 3000,
  crewEntries: [
    { name: 'Alex "A"', source: 'telegram', addedAt: '2026-12-03T05:05:00Z' },
    { name: '=Name', source: 'admin', addedAt: '2026-12-03T05:11:00Z' },
  ],
  split: {
    poolCents: 12000, kitchenCents: 1200, frontCents: 10800, savedAt: '2026-12-03T06:00:00Z', rules: { kitchenBps: 1000 },
    shares: [{ name: 'Alex "A"', cents: 5400 }, { name: '=Name', cents: 5400 }],
  },
};
const pending = { ...paid, date: '2026-12-03', crew: ['Alex "A"'], split: undefined, crewEntries: undefined, telegramAt: undefined };
const lines = csv => csv.trimEnd().split('\r\n');

test('shift export keeps totals numeric and writes one line per shift', () => {
  const csv = shiftTipsCsv([paid, pending], timezone);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(lines(csv).length, 3);
  assert.match(lines(csv)[1], /"dinner","Alex ""A"", =Name",100,30,20,120,120,10,12,108,/);
  assert.match(lines(csv)[2], /,100,30,20,120,"","","","","",/);
});

test('staff export limits output to matching crew and leaves unsplit pay blank', () => {
  const staff = 'alex "a"';
  const csv = staffTipsCsv(filterTipReports([paid, pending], staff, ''), timezone, staff);
  const [, saved, unsplit] = lines(csv);
  assert.match(saved, /"Alex ""A""",54,"Telegram","Dec 2, 2026, 9:05 PM PST"/);
  assert.match(unsplit, /"Alex ""A""","","Original report"/);
  assert.doesNotMatch(csv, /=Name/);
  assert.match(staffTipsCsv([paid], timezone), /"'=Name",54,"Admin"/);
});
