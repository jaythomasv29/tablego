import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as model from '../src/lib/schedule/model.ts';

function load(file, imports) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(outputText, { exports, require: name => imports[name] ?? {} });
  return exports;
}

test('the weekly starter matches the front-of-house PDF and keeps weekend lunches closed', async () => {
  const { getWeeklySchedule } = load('../src/lib/schedule/repository.ts', {
    './model': model,
    '../serverFirebase': { getServerDatabase: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => ({ crew: [] }) }) }) }) },
  });
  const { schedule } = await getWeeklySchedule();
  const weeklyCoverage = model.scheduleDays.map(([day]) => [schedule.week[day].lunch?.length ?? null, schedule.week[day].dinner.length]);
  assert.deepEqual(weeklyCoverage, [[2, 3], [2, 3], [2, 3], [2, 3], [2, 5], [null, 5], [null, 4]]);
  assert.ok(schedule.week.sat.dinner.includes('James V.'));
  assert.ok(!schedule.staff.includes('Tom V.'));
  assert.equal(model.readWeeklySchedule(schedule).staff.length, 9);
});

test('schedule edits require distinct roster names and preserve explicit empty or closed shifts', () => {
  const staff = ['Alex S.', 'Sam'];
  const week = Object.fromEntries(model.scheduleDays.map(([day]) => [day, {
    lunch: ['alex s.'], dinner: ['Sam'],
  }]));
  week.sat.lunch = null;
  week.sun.dinner = [];
  const saved = model.readWeeklySchedule({ version: 2, staff, week });
  assert.deepEqual(saved.week.mon.lunch, ['Alex S.']);
  assert.equal(saved.week.sat.lunch, null);
  assert.deepEqual(saved.week.sun.dinner, []);
  assert.throws(() => model.readWeeklySchedule({ version: 2, staff: [...staff, ' sam '], week }), /only once/);
  assert.throws(() => model.readWeeklySchedule({ version: 2, staff: ['Sam'], week }), /from the roster/);
});

test('Telegram can confirm the saved plan without changing the planned assignments', async () => {
  const records = new Map();
  const doc = path => ({ path, get: async () => ({ data: () => records.get(path) }),
    collection: collection => ({ doc: id => doc(`${path}/${collection}/${id}`) }) });
  const db = {
    doc,
    runTransaction: fn => fn({
      get: ref => ref.get(),
      set: (ref, value) => records.set(ref.path, { ...records.get(ref.path), ...value }),
      create: (ref, value) => records.set(ref.path, value),
    }),
  };
  const week = { sun: { lunch: null, dinner: ['Demo Sam'] } };
  const { staffCrewReply } = load('../src/lib/notify/staffCrew.ts', {
    '../schedule/repository': { savedWeeklySchedule: async () => ({ week, updatedAt: '2026-12-06T20:00:00Z' }) },
    '../serverFirebase': { getServerDatabase: () => db },
    '../formatting/html': { escapeHtml: text => text },
  });
  const date = '2026-12-06';
  assert.match(await staffCrewReply(date), /Dinner planned: Demo Sam/);
  assert.match(await staffCrewReply(date, { shift: 'lunch', names: 'scheduled', messageId: 1 }), /No front-of-house crew is scheduled/);
  assert.match(await staffCrewReply(date, { shift: 'dinner', names: 'scheduled', messageId: 2 }), /Dinner recorded: Demo Sam/);
  assert.deepEqual(week.sun.dinner, ['Demo Sam']);
});
