import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { displayTime, timeMinutes } from '../src/lib/reservations/availability.ts';

function load(file, imports) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(outputText, {
    exports, require: name => imports[name],
    process: { env: { NEXT_PUBLIC_BASE_URL: 'https://example.test' } }, URL,
  });
  return exports;
}

const { escapeHtml } = load('../src/lib/formatting/html.ts', {});
const { formatTodayBookings } = load('../src/lib/notify/telegram.ts', {
  'server-only': {}, 'next/server': {},
  '../reservations/availability': { displayTime, timeMinutes },
  '../formatting/html': { escapeHtml },
});

test('the digest sorts by time, labels status, and omits cancelled and no-show bookings', () => {
  const message = formatTodayBookings('2026-12-04', [
    { time: '6:00 PM', name: 'Evening', guests: 3, status: 'pending' },
    { time: '11:30 AM', name: 'A <b> & guest', guests: 2, status: 'confirmed', phone: 'private-number' },
    { time: '12:00 PM', name: 'Cancelled guest', guests: 4, status: 'cancelled' },
    { time: '12:30 PM', name: 'Absent guest', guests: 5, status: 'no-show' },
  ]);
  assert.match(message, /2 bookings · 5 guests/);
  assert.match(message, /11:30 AM · A &lt;b&gt; &amp; guest · 2 · confirmed\n6:00 PM · Evening · 3 · pending/);
  assert.doesNotMatch(message, /Cancelled guest|Absent guest|private-number/);
});

test('an empty or busy day gets a readable digest with a link to the full list', () => {
  assert.match(formatTodayBookings('2026-12-04', []), /No reservations on the books/);
  const bookings = Array.from({ length: 100 }, () => ({ time: '6:00 PM', name: '&'.repeat(120), guests: 2, status: 'confirmed' }));
  const message = formatTodayBookings('2026-12-04', bookings);
  assert.match(message, /100 bookings · 200 guests/);
  assert.match(message, /\+80 more in Bookings/);
  assert.match(message, /https:\/\/example\.test\/admin\/reservation/);
  assert.ok(message.replace(/&amp;/g, '&').length < 4096);
});
