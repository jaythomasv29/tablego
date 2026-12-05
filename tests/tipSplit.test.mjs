import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateTipSplit, parseSplitPercent, readTipSplitRules, tipSplitRulesForCrew } from '../src/lib/closing/tipSplit.ts';

const report = { crew: ['Demo Alex', 'Demo Sam', 'Demo Taylor'], tipsCents: 12001, thirdPartyCents: 2000, serviceChargesCents: 3000 };
const equal = { kitchenBps: 1000, staffBps: [null, null, null], includeThirdParty: true, includeServiceCharges: false };
const shareCents = split => split.shares.map(share => share.cents);

test('the 10% kitchen preset splits the remaining pool evenly to the cent', () => {
  const split = calculateTipSplit(report, equal);
  assert.equal(split.poolCents, 14001);
  assert.equal(split.kitchenCents, 1400);
  assert.deepEqual(shareCents(split), [4201, 4200, 4200]);
  assert.equal(split.kitchenCents + shareCents(split).reduce((sum, cents) => sum + cents, 0), split.poolCents);
});

test('a custom crew percentage uses the balance after kitchen and Auto shares the rest', () => {
  const split = calculateTipSplit(report, { ...equal, kitchenBps: 1250, staffBps: [5000, null, null], includeServiceCharges: true });
  assert.equal(split.poolCents, 17001);
  assert.equal(split.kitchenCents, 2125);
  assert.deepEqual(shareCents(split), [7438, 3719, 3719]);
});

test('an explicit zero share stays zero and a one-cent remainder is deterministic', () => {
  const split = calculateTipSplit({ ...report, tipsCents: 1, thirdPartyCents: 0 }, { ...equal, kitchenBps: 0, staffBps: [0, null, null] });
  assert.deepEqual(shareCents(split), [0, 1, 0]);
  assert.deepEqual(shareCents(calculateTipSplit(report, { ...equal, kitchenBps: 10000, staffBps: [0, 0, 0] })), [0, 0, 0]);
});

test('bad percentages or an unassigned balance cannot be saved', () => {
  assert.equal(parseSplitPercent('12.50'), 1250);
  assert.equal(parseSplitPercent('.25'), 25);
  assert.equal(parseSplitPercent('100.01'), null);
  assert.throws(() => readTipSplitRules({ ...equal, staffBps: [null] }, 3), /percentages/);
  assert.throws(() => calculateTipSplit(report, { ...equal, staffBps: [8000, 5000, null] }), /over 100/);
  assert.throws(() => calculateTipSplit(report, { ...equal, staffBps: [3000, 3000, 0] }), /leave someone on Auto/);
});

test('crew corrections keep assignments by name and put new staff on Auto', () => {
  const original = { ...report, split: { rules: { ...equal, staffBps: [5000, null, 1250] } } };
  const crew = ['Demo Taylor', 'Demo Nina', 'demo alex'];
  const rules = tipSplitRulesForCrew(original, crew);
  assert.deepEqual(rules.staffBps, [1250, null, 5000]);
  const split = calculateTipSplit({ ...report, crew }, rules);
  assert.equal(split.frontCents, split.shares.reduce((sum, share) => sum + share.cents, 0));
});
