import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrategyReportStatements } from '../scripts/strategy-report-sql.mjs';
const input = () => ({ workspaceId: '33333333-3333-4333-8333-333333333333', ownerUserId: '11111111-1111-4111-8111-111111111111',
  automationId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', date: '2026-12-01', slot: 'morning', title: '합성 전략보고',
  content: "합성 자료 123원. '); delete from worklog.work_records; --\n$tag$ \\ 한글",
  generatedAt: '2026-11-30T23:05:00Z', observedAt: '2026-11-30T23:00:00Z', status: 'ok', notionUrl: 'https://app.notion.com/p/synthetic-page',
  replies: [{ id: '55555555-5555-4555-8555-555555555555', updatedAt: '2026-11-30T09:30:00Z' }] });

test('the same date and slot produce one stable key; morning, midday and evening remain separate', () => {
  const a = createStrategyReportStatements(input());
  assert.equal(a.requestId, 'taejang-strategy:v1:2026-12-01:morning');
  assert.equal(createStrategyReportStatements({ ...input(), content: '재검수한 합성 본문' }).requestId, a.requestId);
  const midday = createStrategyReportStatements({ ...input(), slot: 'midday' });
  assert.equal(midday.requestId, 'taejang-strategy:v1:2026-12-01:midday');
  assert.equal(createStrategyReportStatements({ ...input(), slot: 'midday', content: '갱신' }).requestId, midday.requestId);
  assert.equal(new Set([a.requestId, midday.requestId, createStrategyReportStatements({ ...input(), slot: 'evening' }).requestId]).size, 3);
  assert.ok(a.batchSql.startsWith('begin;')); assert.ok(a.batchSql.endsWith('commit;\n'));
});
test('hostile report text remains an encoded data literal in both independent SQL statements', () => {
  const payload = input(), result = createStrategyReportStatements(payload);
  for (const sql of [result.reportSql, result.processRepliesSql]) {
    assert.equal(sql.includes(payload.content), false);
    const encoded = /decode\('([A-Za-z0-9+/=]+)', 'base64'\)/.exec(sql)[1];
    assert.equal(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')).content, payload.content);
    assert.match(sql, /created_by_user_id is null/); assert.match(sql, /account_status = 'active'/); assert.match(sql, /revoked_at is null/);
  }
  assert.match(result.reportSql, /on conflict on constraint work_records_workspace_client_request_id_key/);
  assert.match(result.reportSql, /existing\.metadata#>>'\{author,automationId\}' = excluded\.metadata/);
  assert.doesNotMatch(result.batchSql, /set_config|service_role|create (?:table|function|policy)|disable trigger|delete from/i);
});
test('reply processing checks the observed revision and changes metadata only', () => {
  const { processRepliesSql } = createStrategyReportStatements(input());
  assert.match(processRepliesSql, /q\.updated_at = requested\.observed_updated_at/);
  assert.match(processRepliesSql, /for update of q/);
  assert.match(processRepliesSql, /remaining_reply_ids/); assert.match(processRepliesSql, /then 'partial'/);
  assert.match(processRepliesSql, /processedByReportId/);
  assert.doesNotMatch(processRepliesSql, /set\s+(content|original_text|created_by_user_id)\s*=/i);
  assert.doesNotMatch(processRepliesSql, /journal_date\s*[<>=]/, 'previous-month replies remain eligible');
});
test('invalid identities, dates, source URLs, content and concurrency receipts fail before SQL generation', () => {
  for (const patch of [
    { workspaceId: 'not-an-id' }, { ownerUserId: 'x' }, { automationId: 'x' }, { date: '2026-02-30' }, { slot: 'afternoon' },
    { title: ' ' }, { title: 'x'.repeat(201) }, { content: '' }, { content: '\u0000' }, { content: 'x'.repeat(50001) },
    { generatedAt: '2026-12-01' }, { observedAt: '2026-12-02T00:00:00Z' }, { status: 'delivered' },
    { notionUrl: 'javascript:alert(1)' }, { notionUrl: 'https://user:pass@notion.so/x' }, { unknown: 'unexpected' },
    { replies: [{ id: '55555555-5555-4555-8555-555555555555', updatedAt: 'bad' }] },
    { replies: [input().replies[0], input().replies[0]] }
  ]) assert.throws(() => createStrategyReportStatements({ ...input(), ...patch }));
  assert.doesNotThrow(() => createStrategyReportStatements({ ...input(), observedAt: null, status: 'failed' }));
});
