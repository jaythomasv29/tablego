import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';

function load(file, imports, env = {}) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(outputText, { exports, require: name => imports[name] || {}, process: { env }, Date });
  return exports;
}
const crew = load('../src/lib/notify/staffCrew.ts', {});
const { staffCommand } = load('../src/lib/notify/staffCommands.ts', { './staffCrew': crew });
const chatId = '-1234';
const date = 1796394000;
function command(text, chat = { id: -1234, type: 'group' }) {
  return staffCommand({ message: { text, chat, from: { is_bot: false }, date, message_id: 42 } }, chatId);
}

test('only supported commands from the configured staff group are handled', () => {
  for (const action of ['today', 'tomorrow', 'catering', 'crew']) {
    assert.equal(command(`/${action}@thaiphoon_restaurant_bot`).action, action);
  }
  assert.equal(command('/today@another_bot'), null);
  assert.equal(command('/today', { id: 1234, type: 'private' }), null);
  assert.equal(command('/today', { id: -1235, type: 'group' }), null);
  assert.equal(command('hello'), null);
});

test('crew input accepts a named crew or explicit schedule confirmation', () => {
  const update = command('/crew lunch Alex S., Sam').update;
  assert.equal(update.shift, 'lunch');
  assert.equal(update.names.join(','), 'Alex S.,Sam');
  assert.equal(update.messageId, 42);
  assert.equal(command('/crew dinner confirm').update.names, 'scheduled');
  assert.equal(command('/crew dinner Alex, alex').action, 'crew-help');
  assert.equal(command('/crew dinner <b>oops</b>').action, 'crew-help');
});

test('the webhook requires Telegram’s secret and never returns staff data to other chats', async () => {
  const secret = 'x'.repeat(64);
  const { POST } = load('../src/app/api/telegram/webhook/route.ts', {
    'node:crypto': { createHash, timingSafeEqual },
    '@/lib/notify/staffCommands': { staffCommand, staffCommandReply: async () => 'sample digest' },
    '@/lib/closing/telegramReport': { reportInput: () => null },
    '@/lib/notify/telegram': { telegramCaptureMode: () => false },
    '@/lib/reservations/http': { privateJson: (body, status = 200) => ({ body, status }) },
  }, { TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_ADMIN_CHAT_ID: chatId });
  const send = (token, id) => POST(new Request('https://example.test', {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': token },
    body: JSON.stringify({ message: { text: '/today', chat: { id, type: 'group' }, from: { is_bot: false } } }),
  }));
  assert.equal((await send('wrong', -1234)).status, 401);
  assert.equal((await send(secret, -9999)).body.text, undefined);
  const { body } = await send(secret, -1234);
  assert.equal(body.method, 'sendMessage');
  assert.equal(body.chat_id, chatId);
  assert.equal(body.text, 'sample digest');
});

test('report and closing share the closing conversation while tips stays a shortcut', () => {
  const { reportInput } = load('../src/lib/closing/telegramReport.ts', {});
  const read = (text, reply_to_message, id = -1234) => reportInput({
    message: { text, from: { id: 1, is_bot: false }, chat: { id, type: 'group' }, date, message_id: 42, reply_to_message },
  }, chatId);
  assert.equal(read('/closing dinner').mode, 'closing');
  assert.deepEqual(JSON.parse(JSON.stringify(read('/report dinner'))), JSON.parse(JSON.stringify(read('/closing dinner'))));
  assert.equal(read('/tips').mode, 'tips');
  assert.equal(read('/report dinner', undefined, -1235), null);
  const reply = read('y', { from: { username: 'thaiphoon_restaurant_bot', is_bot: true }, text: 'Closing report\nConfirm?' });
  assert.equal(reply.mode, 'closing');
  assert.equal(reply.parentPrompt, 'Confirm?');
});
