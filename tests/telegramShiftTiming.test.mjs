import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { restaurantClock } from '../src/lib/reservations/availability.ts';

const source = readFileSync(new URL('../src/lib/notify/shiftTiming.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const exports = {};
runInNewContext(outputText, { exports, require: () => ({ restaurantClock }) });
const { dueShiftReminders } = exports;

const lunch = { id: 'lunch-0', shift: 'lunch', range: 0, open: 660, close: 840 };
const dinner = { id: 'dinner-0', shift: 'dinner', range: 0, open: 960, close: 1260 };
const timezone = 'America/Los_Angeles';

function due(date, now, shifts = [lunch, dinner]) {
  return dueShiftReminders([{ date, shifts }], timezone, new Date(now));
}

test('both shift types become due 30 minutes before the restaurant opens', () => {
  assert.equal(due('2026-12-04', '2026-12-04T18:29:59Z').length, 0);
  const [lunchAlert] = due('2026-12-04', '2026-12-04T18:30:00Z');
  assert.equal(lunchAlert.shift, lunch);
  assert.equal(lunchAlert.minutesUntil, 30);
  const [dinnerAlert] = due('2026-12-04', '2026-12-04T23:36:00Z');
  assert.equal(dinnerAlert.shift, dinner);
  assert.equal(dinnerAlert.minutesUntil, 24);
  assert.equal(due('2026-12-04', '2026-12-05T00:00:00Z').length, 0);
});

test('closures and custom shifts follow the resolved Work board', () => {
  assert.equal(due('2026-12-04', '2026-12-04T18:30:00Z', []).length, 0);
  const secondLunch = { ...lunch, id: 'lunch-1', open: 780 };
  const [alert] = due('2026-12-04', '2026-12-04T20:30:00Z', [lunch, secondLunch]);
  assert.equal(alert.shift.id, 'lunch-1');
});

test('the window follows the restaurant time zone across daylight saving and midnight', () => {
  assert.equal(due('2026-07-10', '2026-07-10T17:30:00Z')[0].minutesUntil, 30);
  const nearMidnight = { ...lunch, open: 10 };
  assert.equal(due('2026-12-05', '2026-12-05T07:40:00Z', [nearMidnight])[0].minutesUntil, 30);
  const afterSpringForward = { ...lunch, open: 190 };
  assert.equal(due('2026-03-08', '2026-03-08T09:40:00Z', [afterSpringForward])[0].minutesUntil, 30);
});
