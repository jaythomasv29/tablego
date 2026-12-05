import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSquareSalesReport } from '../src/lib/closing/squareReport.ts';
import { parseTipMoney, recognizeSquareShift, squareBusinessDate, tipCrewNames } from '../src/lib/closing/tipReportModel.ts';

const shifts = [
  { shift: 'lunch', open: 660, close: 870 },
  { shift: 'dinner', open: 960, close: 1260 },
];
function square(from, to) {
  return parseSquareSalesReport(`Sales Report
Reported on Dec 04, 2026 9:14 PM PST
Dec 04, 2026 ${from} - ${to}
SALES
Gross Sales $1,010.00
Service Charges $30.00
Net Sales $1,000.00
Tips $120.01
Total $1,200.00`);
}

test('recognizes lunch and dinner from the sales period rather than the sent time', () => {
  assert.equal(recognizeSquareShift(square('12:00 AM', '2:39 PM'), shifts), 'lunch');
  assert.equal(recognizeSquareShift(square('2:22 PM', '9:13 PM'), shifts), 'dinner');
  assert.equal(squareBusinessDate('Dec 04, 2026'), '2026-12-04');
  assert.equal(squareBusinessDate('Feb 30, 2026'), null);
});

test('refuses to apply an all-day report or one outside service hours to a shift', () => {
  assert.equal(recognizeSquareShift(square('12:00 AM', '9:13 PM'), shifts), null);
  assert.equal(recognizeSquareShift(square('3:00 PM', '3:15 PM'), shifts), null);
  assert.equal(recognizeSquareShift(square('12:00 AM', '2:39 PM'), [shifts[1]]), null);
});

test('third-party tip and crew inputs preserve cents and reject invalid entries', () => {
  assert.equal(parseTipMoney('$12.01'), 1201);
  assert.equal(parseTipMoney('0'), 0);
  assert.equal(parseTipMoney('12.019'), null);
  assert.deepEqual(tipCrewNames('Alex S., Éva K.'), ['Alex S.', 'Éva K.']);
  assert.equal(tipCrewNames('Alex, alex'), null);
});

async function tipConversation(source) {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const { default: ts } = await import('typescript');
  const model = await import('../src/lib/closing/tipReportModel.ts');
  const records = new Map([
    ['square', source],
    ['telegramShiftCrew/2026-12-04', { dinner: { names: ['Alex', 'Sam'] } }],
  ]);
  const doc = path => ({ path, get: async () => ({ data: () => records.get(path), exists: records.has(path) }) });
  const db = {
    doc,
    runTransaction: fn => fn({
      get: ref => ref.get(),
      set: (ref, value) => records.set(ref.path, value),
      create: (ref, value) => {
        assert.equal(records.has(ref.path), false);
        records.set(ref.path, value);
      },
    }),
  };
  const imports = {
    'server-only': {},
    '../serverFirebase': { getServerDatabase: () => db },
    '../reservations/availability': { restaurantClock: () => ({ date: '2026-12-04' }), validDate: () => true },
    '../reservations/policy': { businessTimezone: () => 'America/Los_Angeles' },
    './tipReportRepository': {
      squareSourceRef: () => doc('square'),
      capturedTipRef: () => doc('saved'),
      tipReportsForDate: async () => ({ sources: source ? [source] : [], reports: records.has('saved') ? [records.get('saved')] : [] }),
      tipShifts: ['lunch', 'dinner'],
    },
    './tipReportModel': model,
  };
  const file = readFileSync(new URL('../src/lib/closing/telegramTips.ts', import.meta.url), 'utf8');
  const javascript = ts.transpileModule(file, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  runInNewContext(javascript, { exports, require: name => imports[name] });
  let messageId = 0;
  const reply = (text, parentPrompt = '', start = false) => exports.telegramTipsReply({
    start, text, parentPrompt, actor: '123', messageId: ++messageId, sentAt: Math.floor(Date.now() / 1000),
  });

  return { reply, records };
}

test('an imported tip report only saves after confirmation and keeps allocations unset', async () => {
  const source = { ...square('2:22 PM', '9:13 PM'), date: '2026-12-04', shift: 'dinner', version: 'v1' };
  const { reply, records } = await tipConversation(source);
  let result = await reply('', '', true);
  assert.match(result.text, /Recognized dinner/);
  result = await reply('y', result.text);
  assert.match(result.text, /Alex, Sam/);
  result = await reply('Alex, Taylor', result.text);
  assert.match(result.text, /Service charges: \$30\.00/);
  result = await reply('y', result.text);
  result = await reply('12.01', result.text);
  assert.match(result.text, /Third-party tips: \$12\.01/);
  assert.equal(records.has('saved'), false);
  result = await reply('y', result.text);
  assert.match(result.text, /Saved dinner/);
  const saved = records.get('saved');
  assert.deepEqual(Array.from(saved.crew), ['Alex', 'Taylor']);
  assert.equal(saved.thirdPartyCents, 1201);
  assert.equal(saved.serviceChargesCents, 3000);
  assert.equal(saved.allocations, undefined);
});

test('staff can enter the entire tip report in Telegram without an imported Square report', async () => {
  const { reply, records } = await tipConversation();
  let result = await reply('', '', true);
  assert.match(result.text, /2026-12-04.*Which shift/);
  result = await reply('dinner', result.text);
  assert.match(result.text, /dinner on 2026-12-04/);
  result = await reply('y', result.text);
  assert.match(result.text, /Alex, Sam/);
  result = await reply('y', result.text);
  assert.match(result.text, /Square show for tips/);
  result = await reply('119.35', result.text);
  assert.match(result.text, /service charges/);
  result = await reply('44.05', result.text);
  assert.match(result.text, /third-party tips/);
  result = await reply('0', result.text);
  assert.match(result.text, /Square tips: \$119\.35/);
  assert.equal(records.has('saved'), false);
  result = await reply('y', result.text);
  assert.match(result.text, /Saved dinner/);
  const saved = records.get('saved');
  assert.deepEqual(Array.from(saved.crew), ['Alex', 'Sam']);
  assert.equal(saved.entryMode, 'manual');
  assert.equal(saved.tipsCents, 11935);
  assert.equal(saved.serviceChargesCents, 4405);
  assert.equal(saved.thirdPartyCents, 0);
  assert.equal(saved.period, undefined);
  assert.equal(saved.allocations, undefined);
  assert.match((await reply('dinner', '', true)).text, /already recorded/);
});
