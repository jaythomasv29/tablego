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
  const drawer = await import('../src/lib/closing/cashDrawer.ts');
  const records = new Map([
    [`telegramShiftCrew/${today}`, { dinner: { names: ['Alex', 'Sam'] } }],
  ]);
  const doc = path => ({ path, get: async () => ({ data: () => records.get(path), exists: records.has(path) }) });
  const db = {
    doc,
    runTransaction: fn => fn({
      get: ref => ref.get(),
      set: (ref, value) => records.set(ref.path, value),
      update: (ref, value) => records.set(ref.path, { ...records.get(ref.path), ...value }),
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
    './cashDrawer': drawer,
  };
  const file = readFileSync(new URL('../src/lib/closing/telegramTips.ts', import.meta.url), 'utf8');
  const javascript = ts.transpileModule(file, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  runInNewContext(javascript, { exports, require: name => imports[name] });
  let messageId = 0;
  const startedAt = Math.floor(Date.now() / 1000) - 60;
  const reply = (text, parentPrompt = '', start = false, mode = 'tips') => exports.telegramTipsReply({
    mode, start, text, parentPrompt, actor: '123', messageId: ++messageId, sentAt: startedAt + messageId,
  });

  return { reply, records, startedAt };
}

test('staff can enter the entire tip report in Telegram', async () => {
  const { reply, records, startedAt } = await tipConversation();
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
  assert.equal(saved.telegramAt, new Date((startedAt + 8) * 1000).toISOString());
  assert.equal(saved.crewEntries.length, 2);
  assert.ok(saved.crewEntries.every(entry => entry.source === 'telegram' &&
    entry.addedAt === new Date((startedAt + 4) * 1000).toISOString()));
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

test('closing captures tips and a denomination count in a single confirmed record', async () => {
  const { reply, records } = await tipConversation({ scheduled: ['dinner'] });
  let result = await reply('', '', true, 'closing');
  assert.match(result.text, /Is this for dinner/);
  for (const answer of ['y', 'y', '125.34', '40.00', '15.25']) result = await reply(answer, result.text, false, 'closing');
  assert.match(result.text, /cash drawer at \$200/);
  result = await reply('y', result.text, false, 'closing');
  result = await reply('20=9 10=1 .25=4', result.text, false, 'closing');
  assert.match(result.text, /\$9\.00 short/);
  assert.equal(records.has('tipReports/2026-12-04-dinner'), false);
  result = await reply('y', result.text, false, 'closing');
  assert.match(result.text, /Closing report complete/);
  const saved = records.get('tipReports/2026-12-04-dinner');
  assert.equal(saved.tipsCents, 12534);
  assert.equal(saved.serviceChargesCents, 4000);
  assert.equal(saved.thirdPartyCents, 1525);
  assert.equal(saved.closing.countedCents, 19100);
  assert.match((await reply('dinner', '', true)).text, /already recorded/);
  assert.match((await reply('dinner', '', true, 'closing')).text, /Closing is already recorded/);
});

test('closing can use a saved tip record without duplicating amounts or changing its crew', async () => {
  const { reply, records } = await tipConversation({ scheduled: ['dinner'] });
  const key = 'tipReports/2026-12-04-dinner';
  const prior = { date: '2026-12-04', shift: 'dinner', crew: ['Taylor'], tipsCents: 1020, serviceChargesCents: 300,
    thirdPartyCents: 250, recordedAt: '2026-12-05T04:00:00.000Z', entryMode: 'manual' };
  records.set(key, prior);
  let result = await reply('', '', true, 'closing');
  result = await reply('y', result.text, false, 'closing');
  assert.match(result.text, /Tips are already saved/);
  assert.match(result.text, /Crew: Taylor/);
  for (const answer of ['y', 'y', '100=2', 'y']) result = await reply(answer, result.text, false, 'closing');
  assert.match(result.text, /Closing report complete/);
  const { closing, ...tips } = records.get(key);
  assert.deepEqual(tips, prior);
  assert.equal(closing.countedCents, 20000);
});
