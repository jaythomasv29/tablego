import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTipMoney, tipCrewNames } from '../src/lib/closing/tipReportModel.ts';

test('third-party tip and crew inputs preserve cents and reject invalid entries', () => {
  assert.equal(parseTipMoney('$12.01'), 1201);
  assert.equal(parseTipMoney('0'), 0);
  assert.equal(parseTipMoney('12.019'), null);
  assert.deepEqual(tipCrewNames('Alex S., Éva K.'), ['Alex S.', 'Éva K.']);
  assert.equal(tipCrewNames('Alex, alex'), null);
});

async function tipConversation({ today = '2026-12-04', scheduled = ['lunch', 'dinner'] } = {}) {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const { default: ts } = await import('typescript');
  const model = await import('../src/lib/closing/tipReportModel.ts');
  const records = new Map([
    [`telegramShiftCrew/${today}`, { dinner: { names: ['Alex', 'Sam'] } }],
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
    '../reservations/availability': { restaurantClock: () => ({ date: today }), validDate: () => true },
    '../work/repository': {
      getWorkBoard: async date => {
        assert.equal(date, today);
        return { day: { shifts: scheduled.map(shift => ({ shift })) } };
      },
    },
    '../reservations/policy': { businessTimezone: () => 'America/Los_Angeles' },
    './tipReportRepository': {
      capturedTipRef: (date, shift) => doc(`tipReports/${date}-${shift}`),
      tipReportsForDate: async date => Array.from(records).filter(([path]) => path.startsWith(`tipReports/${date}-`)).map(([, value]) => value),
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

test('staff can enter the entire tip report in Telegram', async () => {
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
  assert.equal(records.has('tipReports/2026-12-04-dinner'), false);
  result = await reply('y', result.text);
  assert.match(result.text, /Saved dinner/);
  const saved = records.get('tipReports/2026-12-04-dinner');
  assert.deepEqual(Array.from(saved.crew), ['Alex', 'Sam']);
  assert.equal(saved.entryMode, 'manual');
  assert.equal(saved.tipsCents, 11935);
  assert.equal(saved.serviceChargesCents, 4405);
  assert.equal(saved.thirdPartyCents, 0);
  assert.equal(saved.period, undefined);
  assert.equal(saved.allocations, undefined);
  assert.match((await reply('dinner', '', true)).text, /already recorded/);
});

test('a dinner-only Sunday goes straight to dinner confirmation', async () => {
  const { reply } = await tipConversation({ today: '2026-12-06', scheduled: ['dinner'] });
  const result = await reply('', '', true);
  assert.match(result.text, /Is this for dinner on 2026-12-06/);
  assert.equal(result.prompt, true);
  assert.match((await reply('y', result.text)).text, /crew from \/crew/);
});

test('a closure offers an explicit shift override', async () => {
  const { reply } = await tipConversation({ scheduled: [] });
  const result = await reply('', '', true);
  assert.match(result.text, /No shift is scheduled/);
  assert.match((await reply('dinner', '', true)).text, /Is this for dinner/);
});

test('saved shifts are skipped so the next scheduled shift is suggested', async () => {
  const { reply, records } = await tipConversation();
  records.set('tipReports/2026-12-04-lunch', { shift: 'lunch' });
  assert.match((await reply('', '', true)).text, /Is this for dinner/);
  records.set('tipReports/2026-12-04-dinner', { shift: 'dinner' });
  assert.match((await reply('', '', true)).text, /All scheduled shifts are already recorded/);
});
