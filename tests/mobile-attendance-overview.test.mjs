import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const source = readFileSync(new URL('../mobile/src/features/attendance/overview.ts', import.meta.url), 'utf8');
const api = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: api });
const sample = { day: '2026-12-16', as_of: '2026-12-16T00:04:59Z', next_due_at: '2026-12-16T00:05:00Z', rows: [] };
const row = { name: '직원 가', group: 'morning', state: 'waiting', start: '2026-12-16T00:00:00Z' };
const load = (data, error = null) => api.loadOverview({ rpc: async (...args) => {
  assert.deepEqual(args, ['get_staff_attendance_overview']);
  return { data, error };
} });

test('read only overview uses server timing and status, KST and minimum fields', async () => {
  const result = await load({ ...sample, rows: [{ ...row, note: 'private', employee_uuid: 'not displayed' }] });
  assert.equal(result.refreshMs, 1100);
  assert.equal(result.asOf, '09:04');
  assert.deepEqual(structuredClone(result.rows), [{ name: row.name, state: 'waiting', group: 'morning', times: '출근 예정 09:00' }]);
  const midnight = await load({ ...sample, as_of: '2026-12-15T15:00:01Z', next_due_at: null });
  assert.equal(midnight.asOf, '00:00');
  assert.equal(midnight.refreshMs, 60000);
  assert.equal(midnight.rows.length, 0);
});

test('half-day attendance appears once with both actual events', async () => {
  const result = await load({ ...sample, rows: [{ ...row, state: 'finished', portion: 'first_half', start: null,
    in: '2026-12-16T10:59:00+09:00', out: '2026-12-16T04:01:00Z' }] });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].times, '전반 반차 · 출근 10:59 · 퇴근 13:01');
});

test('denial and unavailable rosters are never reported as zero attendance', async () => {
  assert.equal(await load(sample, { code: '42501' }), null);
  await assert.rejects(load(null, { code: '503' }));
  await assert.rejects(load({ ...sample, day: '2026-12-15' }));
  await assert.rejects(load({ ...sample, rows: null }));
  for (const bad of [{ state: 'constructor' }, { group: 'unknown' }, { name: '' }, { start: 'invalid' }]) {
    await assert.rejects(load({ ...sample, rows: [{ ...row, ...bad }] }));
  }
});
