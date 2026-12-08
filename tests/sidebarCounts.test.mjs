import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as catering from '../src/lib/catering/admin.ts';
import * as availability from '../src/lib/reservations/availability.ts';
import * as reservations from '../src/lib/reservations/domain.ts';
import * as dates from '../src/utils/dateUtils.ts';

function sidebarCounts(denied = null) {
  const records = {
    reservations: [
      ['one', { date: '2026-12-07', status: 'pending' }],
      ['two', { date: '2026-12-07', status: 'completed' }],
      ['three', { date: new Date('2026-12-08T06:15:00Z'), status: 'confirmed' }],
      ['four', { date: new Date('2026-12-08T09:00:00Z'), status: 'confirmed' }],
      ['five', { date: '2026-12-07', status: 'canceled' }],
      ['six', { date: '2026-12-07', attendanceStatus: 'no-show' }],
      ['seven', { date: '2026-12-08', status: 'confirmed' }],
    ],
    catering: [
      ['a', { status: 'pending' }],
      ['b', { status: 'pending' }],
      ['c', { status: 'completed' }],
      ['d', { status: 'legacy-unknown' }],
    ],
    cateringStaff: [['b', { workflowStage: 'declined' }], ['c', { workflowStage: 'confirmed' }], ['orphan', { workflowStage: 'pending' }]],
  };
  const doc = ([id, data]) => ({ id, data: () => data });
  const query = rows => ({
    select: () => query(rows),
    where: (_field, comparison, cutoff) => query(rows.filter(([, record]) =>
      typeof record.date === typeof cutoff && (comparison === '>=' ? record.date >= cutoff : record.date < cutoff))),
    get: async () => ({ docs: rows.map(doc) }),
  });
  const imports = {
    '@/lib/auth/admin': { requireAdmin: async () => denied },
    '@/lib/catering/admin': catering,
    '@/lib/reservations/availability': { restaurantClock: timezone => availability.restaurantClock(timezone, new Date('2026-12-08T06:00:00Z')) },
    '@/lib/reservations/domain': reservations,
    '@/lib/reservations/http': { privateJson: response => response, reservationError: error => { throw error; } },
    '@/lib/reservations/policy': { businessTimezone: () => 'America/Los_Angeles' },
    '@/lib/serverFirebase': { getServerDatabase: () => {
      assert.equal(denied, null);
      return { doc: () => ({ get: async () => ({ data: () => ({}) }) }), collection: name => query(records[name]) };
    } },
    '@/utils/dateUtils': dates,
  };
  const source = readFileSync(new URL('../src/app/api/staff/sidebar-counts/route.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  runInNewContext(outputText, { exports, require: name => imports[name], Date });
  return exports.GET(new Request('https://example.test/api/staff/sidebar-counts'));
}

test('sidebar counts include mixed reservation date formats and match active inquiry stages', async () => {
  const counts = await sidebarCounts();
  assert.deepEqual({ ...counts }, { reservationsToday: 3, activeCatering: 2 });
});

test('sidebar totals are private', async () => {
  const denied = { status: 401 };
  assert.equal(await sidebarCounts(denied), denied);
});
