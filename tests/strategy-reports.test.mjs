import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, monthRange } from '../netlify/functions/strategy-reports.mjs';

const actor = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const space = '33333333-3333-4333-8333-333333333333', reportId = '44444444-4444-4444-8444-444444444444';
const replyId = '55555555-5555-4555-8555-555555555555', sourceId = '66666666-6666-4666-8666-666666666666';
const requestId = '77777777-7777-4777-8777-777777777777';
const env = { SUPABASE_URL: 'https://erpfixture.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'fixture-public', WORKLOG_UNIFIED_READ_ENABLED: 'true',
  TAEJANG_STRATEGY_OWNER_USER_ID: actor };
const report = () => ({ id: reportId, workspace_id: space, created_by_user_id: null, title: '합성 전략보고', content: '합성 매출 123원\n<script>alert(1)</script>',
  action_kind: 'note', institution: '태장', status: 'completed', recorded_at: '2026-11-30T09:05:00Z',
  metadata: { author: { kind: 'chatgpt_automation', automationId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    taejangStrategy: { schema: 'v1', kind: 'report', kstDate: '2026-11-30', slot: 'evening', status: 'partial', observedAt: '2026-11-30T09:00:00Z', notionUrl: 'https://app.notion.com/p/synthetic-page' } } });
const reply = () => ({ ...report(), id: replyId, created_by_user_id: actor, content: '합성 답변',
  updated_at: '2026-12-01T00:01:00Z',
  metadata: { taejangStrategy: { schema: 'v1', kind: 'reply', reportId, processing: 'pending' } } });

function fixture(options = {}) {
  const calls = [], reports = options.reports || [report()], replies = options.replies || [reply()];
  const fixtureErrors = [];
  let saved;
  const fetchImpl = async (input, init) => {
    const u = new URL(input); calls.push({ u, init });
    assert.equal(u.origin, env.SUPABASE_URL); assert.equal(init.headers.Authorization, 'Bearer erp-fixture');
    assert.equal(init.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY); assert.equal(init.cache, 'no-store'); assert.ok(init.signal);
    await options.onRequest?.(u.pathname);
    if (options.network) throw new Error('secret upstream detail');
    if (u.pathname === '/auth/v1/user') return options.expired ? new Response('', { status: 401 }) : Response.json({ id: options.loginId ?? actor, is_anonymous: !!options.anonymous });
    if (u.pathname === '/rest/v1/rpc/get_my_access_context') return Response.json({ id: options.wrongActor ? other : actor,
      account_status: options.inactive ? 'suspended' : 'active', roles: [{ code: options.role || 'operations_manager' }], role_simulation: { active: !!options.simulation } });
    assert.equal(init.headers['Accept-Profile'], 'worklog'); assert.equal(init.headers['Content-Profile'], 'worklog');
    if (options.schemaMissing) return Response.json({ message: 'private detail' }, { status: 406 });
    if (u.pathname.endsWith('/workspaces')) {
      assert.equal(u.searchParams.get('owner_user_id'), 'eq.' + actor); assert.equal(u.searchParams.get('kind'), 'eq.personal');
      assert.match(u.searchParams.get('select'), /workspace_members\(user_id,role\)/);
      assert.equal(u.searchParams.get('workspace_members.user_id'), 'eq.' + actor);
      assert.equal(u.searchParams.get('workspace_members.role'), 'eq.owner');
      const row = { id: space, kind: options.shared ? 'team' : 'personal', owner_user_id: options.foreignOwner ? other : actor,
        workspace_members: options.noMember ? [] : [{ user_id: actor, role: options.member ? 'member' : 'owner' }] };
      return Response.json(options.noSpace ? [] : options.multipleSpaces ? [row, row] : [row]);
    }
    if (u.pathname.endsWith('/rpc/save_my_worklog_with_schedule')) {
      assert.equal(init.method, 'POST'); saved = JSON.parse(init.body);
      if (options.saveFailure) return Response.json({ message: 'private error' }, { status: 500 });
      return Response.json([{ user_id: options.savedForeign ? other : actor, workspace_id: space, work_record_id: replyId, source_ref_id: sourceId, schedule_id: options.schedule ? sourceId : null }]);
    }
    assert.equal(u.pathname, '/rest/v1/work_records'); assert.equal(u.searchParams.get('workspace_id'), 'eq.' + space);
    assert.equal(init.method, undefined);
    if (u.searchParams.has('client_request_id')) {
      assert.equal(u.searchParams.get('metadata->taejangStrategy->>kind'), null, 'collision check includes non-strategy notes');
      assert.equal(u.searchParams.get('created_by_user_id'), null);
      return Response.json(options.previous || []);
    }
    assert.equal(u.searchParams.get('action_kind'), 'eq.note'); assert.equal(u.searchParams.get('institution'), 'eq.태장');
    assert.equal(u.searchParams.get('metadata->taejangStrategy->>schema'), 'eq.v1');
    if (u.searchParams.get('metadata->taejangStrategy->>kind') === 'eq.report') {
      assert.equal(u.searchParams.get('created_by_user_id'), 'is.null'); assert.equal(u.searchParams.get('metadata->author->>kind'), 'eq.chatgpt_automation');
      const slots = u.searchParams.get('metadata->taejangStrategy->>slot');
      if (slots) return Response.json(reports.filter(row => slots.slice(4, -1).split(',').includes(row.metadata.taejangStrategy.slot)));
      return Response.json(reports);
    }
    assert.equal(u.searchParams.get('metadata->taejangStrategy->>kind'), 'eq.reply');
    assert.equal(u.searchParams.get('created_by_user_id'), 'eq.' + actor);
    assert.ok(reports.some(row => u.searchParams.get('metadata->taejangStrategy->>reportId').includes(row.id)));
    return Response.json(replies);
  };
  const handler = createHandler({ env: { ...env,
    ...(options.disabled ? { WORKLOG_UNIFIED_READ_ENABLED: undefined } : {}),
    ...options.env },
    fetchImpl: async (...args) => { try { return await fetchImpl(...args); } catch (error) { if (error.code === 'ERR_ASSERTION') fixtureErrors.push(error.stack); throw error; } },
    now: () => new Date('2026-12-01T00:00:00Z') });
  const run = (body, query = body ? '' : '?month=2026-11', headers = { Authorization: 'Bearer erp-fixture' }, method = body ? 'POST' : 'GET') =>
    handler(new Request('https://erp.example.test/api/strategy-reports' + query, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return { calls, run, fixtureErrors, get saved() { return saved; } };
}
const input = (content = '합성 답변') => ({ reportId, requestId, content });

test('month contract rejects invalid or injected dates and preserves December rollover', () => {
  assert.deepEqual(monthRange('2026-12'), { start: '2026-12-01', end: '2027-01-01' });
  for (const value of ['2026-00', '2026-13', '2026-1', '2026-11&owner=x']) assert.throws(() => monthRange(value));
});
test('read is owner-scoped, system authored and exposes only the report contract', async () => {
  const f = fixture(), res = await f.run(), data = await res.json();
  assert.equal(f.calls.length, 5, 'one combined workspace and owner lookup for a month with reports');
  assert.equal(res.status, 200, f.fixtureErrors.join('\n')); assert.equal(data.today, '2026-12-01'); assert.equal(data.reports[0].slot, 'evening');
  assert.equal(data.personalAccess, true);
  assert.equal(data.replies[0].reportId, reportId); assert.match(data.reports[0].content, /<script>/);
  for (const privateValue of [actor, space, 'fixture-public', 'erp-fixture']) assert.equal(JSON.stringify(data).includes(privateValue), false);
  assert.match(res.headers.get('cache-control'), /no-store/); assert.equal(res.headers.get('vary'), 'Authorization, X-Strategy-Report-Slots');
});
test('only the configured individual can read, search or reply even if another account has the same role', async () => {
  const f = fixture({ loginId: other, role: 'operations_manager' });
  for (const response of [await f.run(), await f.run(null, '?q=매출'), await f.run(input())]) {
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { code: 'STRATEGY_FORBIDDEN' });
  }
  assert.ok(f.calls.every(({ u }) => u.pathname === '/auth/v1/user'));
});
test('an absent or invalid owner setting does not open the report module', async () => {
  for (const value of [undefined, 'invalid owner']) {
    const f = fixture({ env: { TAEJANG_STRATEGY_OWNER_USER_ID: value } });
    const response = await f.run();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 'STRATEGY_OWNER_NOT_CONFIGURED' });
    assert.deepEqual(f.calls.map(({ u }) => u.pathname), ['/auth/v1/user']);
  }
});
test('keyword search can read a matching prior month and returns the canonical text', async () => {
  const f = fixture(), res = await f.run(null, '?' + new URLSearchParams({ q: '매출' }));
  assert.equal(res.status, 200, f.fixtureErrors.join('\n'));
  const { reports } = await res.json();
  assert.equal(reports[0].date, '2026-11-30');
  assert.equal(reports[0].title, report().title);
  assert.equal(reports[0].content, report().content);
  const query = f.calls.find(({ u }) => u.searchParams.has('or')).u.searchParams;
  assert.equal(query.get('and'), null);
  assert.equal(query.get('or'), '(title.imatch."매출",content.imatch."매출")');
});
test('keyword search escapes text delimiters, supports an explicit month and preserves access checks', async () => {
  const f = fixture(), q = ' A.*,("B") 100%_ ';
  const lookup = '?' + new URLSearchParams({ month: '2026-11', q });
  assert.equal((await f.run(null, lookup)).status, 200, f.fixtureErrors.join('\n'));
  const query = f.calls.find(({ u }) => u.searchParams.has('or')).u.searchParams;
  assert.equal(query.get('and'), '(metadata->taejangStrategy->>kstDate.gte.2026-11-01,metadata->taejangStrategy->>kstDate.lt.2026-12-01)');
  const literal = String.raw`"A\\.\\*,\\(\"B\"\\) 100%_"`;
  assert.equal(query.get('or'), `(title.imatch.${literal},content.imatch.${literal})`);
  assert.equal((await fixture({ role: 'department_lead' }).run(null, lookup)).status, 403);
  for (const input of ['?q=', '?q=a&q=b', '?q=a%0Ab', '?q=' + '가'.repeat(81)]) {
    const invalid = fixture();
    assert.equal((await invalid.run(null, input)).status, 400);
    assert.equal(invalid.calls.some(({ u }) => u.pathname.endsWith('/work_records')), false);
  }
});
for (const option of ['expired', 'anonymous', 'inactive', 'wrongActor', 'simulation', 'noSpace', 'shared', 'foreignOwner', 'member', 'noMember', 'multipleSpaces', 'disabled']) {
  test(`rejects ${option} before any report access`, async () => {
    const f = fixture({ [option]: true }); assert.ok((await f.run()).status >= 400);
    assert.equal(f.calls.some(c => c.u.pathname.endsWith('/work_records')), false);
  });
}
test('operational roles and client-provided identities cannot open private strategy data', async () => {
  for (const role of ['promotion_lead', 'promotion_staff', 'department_lead', 'super_admin']) assert.equal((await fixture({ role }).run()).status, 403);
  const f = fixture(); assert.equal((await f.run(null, '?month=2026-11&workspace=' + space)).status, 400);
  assert.equal((await f.run(null, '', {})).status, 401);
  assert.equal((await f.run(null, '', undefined, 'DELETE')).status, 405);
  assert.equal((await f.run(null, '', { Authorization: 'Bearer erp-fixture', 'X-Worklog-Authorization': 'other' })).status, 400);
});
test('foreign/ordinary notes, forged authors and mismatched month fail closed', async () => {
  for (const mutate of [r => { r.workspace_id = other; }, r => { r.created_by_user_id = actor; }, r => { r.institution = '다른 기관'; },
    r => { r.metadata.author.kind = 'user'; }, r => { r.metadata.author.automationId = '<script>'; }, r => { r.metadata.taejangStrategy.kind = 'reply'; },
    r => { r.metadata.taejangStrategy.kstDate = '2026-12-01'; }, r => { r.action_kind = 'task'; }]) {
    const row = report(); mutate(row); const res = await fixture({ reports: [row] }).run();
    assert.equal(res.status, 502); assert.deepEqual(await res.json(), { code: 'STRATEGY_READ_FAILED' });
  }
  const badReply = reply(); badReply.created_by_user_id = other;
  assert.equal((await fixture({ replies: [badReply] }).run()).status, 502);
});
test('unsafe source URLs are dropped without interpreting report text', async () => {
  for (const href of ['javascript:alert(1)', 'https://attacker.test/', 'https://x:pass@notion.so/page', 'https://notion.so.attacker.test/']) {
    const row = report(); row.metadata.taejangStrategy.notionUrl = href;
    assert.equal((await (await fixture({ reports: [row] }).run()).json()).reports[0].notionUrl, null);
  }
});
test('reply RPC preserves original text, uses the owner session and creates only one note', async () => {
  const f = fixture(), res = await f.run(input(' 합성 답변\n두 번째 줄 ')), data = await res.json();
  assert.equal(res.status, 200); assert.equal(data.saved, true); assert.equal(data.duplicate, false);
  assert.equal(f.saved.p_original_text, '합성 답변\n두 번째 줄'); assert.equal(f.saved.p_content, f.saved.p_original_text);
  assert.equal(f.saved.p_source_excerpt, f.saved.p_original_text); assert.equal(f.saved.p_record_type, 'other');
  assert.equal(f.saved.p_metadata.actionEngine.actionKind, 'note'); assert.equal(f.saved.p_metadata.actionEngine.journalDate, '2026-12-01');
  assert.equal(f.saved.p_metadata.fieldProvenance.institution, 'user_confirmed'); assert.equal(f.saved.p_metadata.taejangStrategy.reportId, reportId);
  for (const key of ['p_schedule_title', 'p_schedule_starts_at', 'p_amount', 'p_due_at']) assert.equal(f.saved[key], null);
  assert.equal(f.calls.some(c => /multi_action|notification|announcement/.test(c.u.pathname)), false);
});
test('stable retry returns the same saved reply without resetting processing or calling upsert', async () => {
  const row = reply(); Object.assign(row.metadata.taejangStrategy, { processing: 'processed', processedAt: '2026-12-01T00:01:00Z', processedByReportId: sourceId });
  const f = fixture({ previous: [row] }), res = await f.run(input()), data = await res.json();
  assert.equal(res.status, 200); assert.equal(data.duplicate, true); assert.equal(data.reply.processing, 'processed'); assert.equal(f.saved, undefined);
});
test('same retry ID with edited text receives a distinct key and cannot replace an earlier reply', async () => {
  const a = fixture(), b = fixture(), c = fixture();
  await a.run(input('첫 답변')); await b.run(input('수정된 답변')); await c.run(input('첫 답변'));
  assert.equal(a.saved.p_client_request_id, c.saved.p_client_request_id); assert.notEqual(a.saved.p_client_request_id, b.saved.p_client_request_id);
});
test('request-key collisions with any other note reject without exposing or overwriting it', async () => {
  for (const row of [{ ...reply(), content: '비공개 원본' }, { ...reply(), metadata: {} }, { ...reply(), created_by_user_id: other }]) {
    const f = fixture({ previous: [row] }), res = await f.run(input()); assert.equal(res.status, 409); assert.equal(f.saved, undefined);
    assert.deepEqual(await res.json(), { code: 'REPLY_CONFLICT' });
  }
});
test('invalid, oversized and foreign report replies cannot invoke the writer', async () => {
  for (const body of [input(''), input('x'.repeat(6001)), { ...input(), workspace: space }, { ...input(), reportId: 'x' }, { ...input(), requestId: 'x' }]) {
    const f = fixture(); assert.ok((await f.run(body)).status >= 400); assert.equal(f.saved, undefined);
  }
  assert.equal((await fixture({ reports: [] }).run(input())).status, 404);
  for (const option of ['saveFailure', 'savedForeign', 'schedule']) assert.equal((await fixture({ [option]: true }).run(input())).status, 502);
});
test('November reply processed by a December report remains processed in the November view', async () => {
  const row = reply(); row.metadata.taejangStrategy = { ...row.metadata.taejangStrategy, processing: 'processed', processedAt: '2026-12-01T00:01:00Z', processedByReportId: sourceId };
  const data = await (await fixture({ replies: [row] }).run()).json(); assert.equal(data.replies[0].processing, 'processed');
  delete row.metadata.taejangStrategy.processedByReportId;
  assert.equal((await (await fixture({ replies: [row] }).run()).json()).replies[0].processing, 'pending', 'processing requires a report receipt');
});
test('editing a reply after processing makes the displayed processing receipt stale', async () => {
  const row = reply(); row.updated_at = '2026-12-01T00:02:00Z';
  Object.assign(row.metadata.taejangStrategy, { processing: 'processed', processedAt: '2026-12-01T00:01:00Z', processedByReportId: sourceId });
  assert.equal((await (await fixture({ replies: [row] }).run()).json()).replies[0].processing, 'pending');
});
test('processing receipts preserve PostgreSQL microseconds and require exact revision equality', async () => {
  const row = reply();
  Object.assign(row.metadata.taejangStrategy, { processing: 'processed', processedAt: '2026-12-01T00:01:00.000100+00:00', processedByReportId: sourceId });
  row.updated_at = '2026-12-01T09:01:00.0001+09:00';
  assert.equal((await (await fixture({ replies: [row] }).run()).json()).replies[0].processing, 'processed');
  for (const value of ['2026-12-01T00:01:00.000900Z', '2026-12-01T00:00:59.999999Z']) {
    row.updated_at = value;
    assert.equal((await (await fixture({ replies: [row] }).run()).json()).replies[0].processing, 'pending');
  }
});
test('empty/month-bound and failure states distinguish no data from unavailable data', async () => {
  const empty = fixture({ reports: [] }), data = await (await empty.run()).json(); assert.deepEqual(data.reports, []); assert.deepEqual(data.replies, []);
  for (const options of [{ network: true }, { schemaMissing: true }]) {
    const res = await fixture(options).run(); assert.equal(res.status, 502); assert.equal((await res.text()).includes('private'), false);
  }
});

test('only three-slot clients get the midday report and can read a full 31-day month', async () => {
  const make = (day, slot, i) => {
    const row = report();
    const date = `2026-12-${String(day).padStart(2, '0')}`;
    row.id = `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
    Object.assign(row.metadata.taejangStrategy, { kstDate: date, slot });
    return row;
  };
  const rows = Array.from({ length: 31 }, (_, i) => ['morning', 'evening', 'midday'].map((slot, j) => make(i + 1, slot, i * 3 + j))).flat();
  const f = fixture({ reports: rows, replies: [] });
  const legacy = await f.run(null, '?month=2026-12');
  assert.equal(legacy.status, 200);
  const legacyData = await legacy.json();
  assert.equal(legacyData.reports.length, 62);
  assert.ok(legacyData.reports.every(row => row.slot !== 'midday'));
  const upgraded = await f.run(null, '?month=2026-12', { Authorization: 'Bearer erp-fixture', 'X-Strategy-Report-Slots': '3' });
  assert.equal(upgraded.status, 200);
  const data = await upgraded.json();
  assert.equal(data.reports.length, 93);
  assert.equal(data.limited, false);
  assert.deepEqual(data.reports.slice(0, 3).map(row => row.slot), ['evening', 'midday', 'morning']);
  assert.equal(data.reports[1].content, rows.at(-1).content);
  const limit = f.calls.filter(({ u }) => u.pathname.endsWith('/work_records') && u.searchParams.has('metadata->taejangStrategy->>slot')).map(({ u }) => u.searchParams.get('limit'));
  assert.deepEqual(limit, ['71', '94']);
});

test('midday replies target their own report and use the midday label', async () => {
  const row = report();
  row.metadata.taejangStrategy.slot = 'midday';
  const f = fixture({ reports: [row] });
  const res = await f.run(input());
  assert.equal(res.status, 200);
  assert.equal(f.saved.p_metadata.taejangStrategy.reportId, reportId);
  assert.match(f.saved.p_title, /점심 전략보고 답변/);
});

test('GET overlaps owner metadata but waits for active access before reading records', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let workspaceStarted = false;
  const f = fixture({ inactive: true, onRequest(path) {
    if (path.endsWith('/get_my_access_context')) return pending;
    if (path.endsWith('/workspaces')) workspaceStarted = true;
  } });
  const result = f.run();
  await new Promise(resolve => setImmediate(resolve));
  release();
  assert.equal((await result).status, 403);
  assert.equal(workspaceStarted, true);
  assert.equal(f.calls.some(({ u }) => u.pathname.endsWith('/work_records')), false);
});
