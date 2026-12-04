import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceReportMock, startReportMock } from '../src/lib/closing/reportConversation.ts';

const report = { date: '2026-12-04', shift: 'dinner', period: '2:22 PM–9:13 PM', netSalesCents: 140000,
  tipsCents: 12001, serviceChargesCents: 3000 };

test('a closing mock confirms the report, counts cash, validates crew and saves exact cent totals', () => {
  let result = startReportMock(report, ['Alex', 'Sam', 'Taylor']);
  assert.match(result.text, /right report/);
  for (const answer of ['yes', '20.01', 'y', '100=1 50=1 20=2 10=1 1c=1 .25=4', 'y']) {
    result = advanceReportMock(result.draft, answer);
  }
  assert.match(result.text, /\$2\.00 over/);
  assert.match(result.text, /disagrees/);
  assert.match(result.text, /Service charges shown separately: \$30.00/);
  assert.equal(result.saved, undefined);
  result = advanceReportMock(result.draft, 'y');
  assert.equal(result.saved.poolCents, 14002);
  assert.equal(result.saved.drawerCountCents, 20200);
  assert.deepEqual(result.saved.shares.map(share => share.cents), [4668, 4667, 4667]);
});

test('a rejected report or malformed answer cannot create any record', () => {
  const { draft } = startReportMock(report, []);
  assert.equal(advanceReportMock(draft, 'n').draft, undefined);
  assert.equal(advanceReportMock(draft, 'n').saved, undefined);
  const thirdParty = advanceReportMock(draft, 'y').draft;
  assert.equal(advanceReportMock(thirdParty, 'pending').draft.step, 'third-party');
  const drawer = advanceReportMock(thirdParty, '0').draft;
  const count = advanceReportMock(drawer, 'n').draft;
  assert.equal(advanceReportMock(count, '20=10 20=11').draft.step, 'count');
  const crew = advanceReportMock(count, '20=10').draft;
  assert.equal(advanceReportMock(crew, 'y').draft.step, 'crew');
  assert.equal(advanceReportMock(crew, 'Alex, Sam').draft.step, 'save');
});
