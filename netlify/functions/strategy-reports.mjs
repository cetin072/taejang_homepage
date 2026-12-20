import { createHash } from 'node:crypto';

// Reuses personal-worklog's verified ERP session and owner workspace contract.
// Never accepts a user/workspace/role, and never uses a service-role credential.
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Authorization, X-Strategy-Report-Slots' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const bearer = value => /^Bearer ([^\s]{1,16000})$/i.exec(value || '')?.[1];
const kstDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const strategySlots = ['morning', 'midday', 'evening'];
const strategy = row => row?.metadata?.taejangStrategy;
const automationId = value => typeof value === 'string' && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value);
const iso = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
function timestampMicros(value) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value || '');
  if (!match || !Number.isFinite(Date.parse(match[1] + match[3]))) return null;
  return BigInt(Date.parse(match[1] + match[3])) * 1000n + BigInt((match[2] || '').padEnd(6, '0'));
}

export function monthRange(month) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month || '')) throw fail(400, 'INVALID_MONTH');
  const [year, m] = month.split('-').map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10) };
}
function literalReportFilter(value) {
  // imatch treats %, * and _ literally after regex escaping. The quoted
  // PostgREST operand then needs its own escaping for quotes and backslashes.
  const regex = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const operand = '"' + regex.replace(/["\\]/g, '\\$&') + '"';
  return `(title.imatch.${operand},content.imatch.${operand})`;
}
function notionLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['app.notion.com', 'www.notion.so', 'notion.so'].includes(url.hostname)
      && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function isNote(row, workspace, creator) {
  return uuid(row?.id) && row.workspace_id === workspace && row.created_by_user_id === creator
    && row.action_kind === 'note' && row.institution === '태장' && row.status !== 'cancelled'
    && typeof row.content === 'string' && strategy(row)?.schema === 'v1';
}
function isReport(row, workspace) {
  const meta = strategy(row);
  return isNote(row, workspace, null) && row.metadata?.author?.kind === 'chatgpt_automation' && automationId(row.metadata.author.automationId)
    && meta.kind === 'report' && /^20\d{2}-\d{2}-\d{2}$/.test(meta.kstDate || '')
    && strategySlots.includes(meta.slot);
}
function reportPayload(row) {
  const meta = strategy(row);
  return { id: row.id, title: row.title, content: row.content || '', date: meta.kstDate, slot: meta.slot,
    status: ['ok', 'partial', 'failed'].includes(meta.status) ? meta.status : 'unknown',
    observedAt: iso(meta.observedAt), recordedAt: iso(row.recorded_at), notionUrl: notionLink(meta.notionUrl) };
}
function replyPayload(row) {
  const meta = strategy(row);
  return { id: row.id, reportId: meta.reportId, content: row.content || '', recordedAt: iso(row.recorded_at),
    processing: meta.processing === 'processed' && uuid(meta.processedByReportId) && iso(meta.processedAt)
      && timestampMicros(row.updated_at) !== null && timestampMicros(row.updated_at) === timestampMicros(meta.processedAt) ? 'processed' : 'pending',
    processedAt: iso(meta.processedAt) };
}

export function createHandler({ env = process.env, fetchImpl = fetch, now = () => new Date() } = {}) {
  return async req => {
    if (!['GET', 'POST'].includes(req.method)) return json(405, { code: 'METHOD_NOT_ALLOWED' });
    const token = bearer(req.headers.get('authorization'));
    if (!token) return json(401, { code: 'ERP_AUTH_REQUIRED' });
    const base = env.SUPABASE_URL?.replace(/\/$/, '');
    const key = env.SUPABASE_PUBLISHABLE_KEY;
    if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base || '') || !key) return json(503, { code: 'ERP_CONNECTION_NOT_READY' });
    async function request(path, code, options = {}, schema = false) {
      const response = await fetchImpl(base + path, { ...options, headers: { apikey: key, Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json', ...(schema ? { 'Accept-Profile': 'worklog', 'Content-Profile': 'worklog' } : {}), ...(options.headers || {}) },
        cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw fail(response.status === 401 || response.status === 403 ? 401 : 502, code);
      return response.json();
    }
    try {
      const actor = await request('/auth/v1/user', 'ERP_AUTH_REQUIRED');
      if (!uuid(actor?.id) || actor.is_anonymous) throw fail(401, 'ERP_AUTH_REQUIRED');
      const ownerId = env.TAEJANG_STRATEGY_OWNER_USER_ID?.trim().toLowerCase();
      if (!uuid(ownerId)) throw fail(503, 'STRATEGY_OWNER_NOT_CONFIGURED');
      if (actor.id.toLowerCase() !== ownerId) throw fail(403, 'STRATEGY_FORBIDDEN');
      const query = (table, values) => request(`/rest/v1/${table}?${new URLSearchParams(values)}`, 'STRATEGY_READ_FAILED', {}, true);
      const readWorkspace = () => query('workspaces', { select: 'id,kind,owner_user_id,workspace_members(user_id,role)',
        kind: 'eq.personal', owner_user_id: `eq.${actor.id}`, limit: '2',
        'workspace_members.user_id': `eq.${actor.id}`, 'workspace_members.role': 'eq.owner', 'workspace_members.limit': '2' });
      // Only overlap owner-scoped metadata reads. Never start a report read before both checks pass.
      const access = request('/rest/v1/rpc/get_my_access_context', 'ERP_ACCESS_UNAVAILABLE', { method: 'POST', body: '{}' });
      const parallel = req.method === 'GET' && env.WORKLOG_UNIFIED_READ_ENABLED === 'true';
      const [account, personal] = await Promise.allSettled([access, parallel ? readWorkspace() : null]);
      if (account.status === 'rejected') throw account.reason;
      const context = account.value;
      if (context?.id !== actor.id || context.account_status !== 'active') throw fail(403, 'ERP_ACCOUNT_INACTIVE');
      if (context.role_simulation?.active === true) throw fail(403, 'STRATEGY_FORBIDDEN');
      if (!context.roles?.some(role => role.code === 'operations_manager')) throw fail(403, 'STRATEGY_FORBIDDEN');
      if (req.headers.has('x-worklog-authorization')) throw fail(400, 'UNSUPPORTED_PARAMETER');
      if (env.WORKLOG_UNIFIED_READ_ENABLED !== 'true') throw fail(503, 'WORKLOG_MIGRATION_PENDING');
      const params = new URL(req.url).searchParams;
      if ([...params.keys()].some(k => !['month', 'q'].includes(k))
        || (req.method === 'POST' && params.size) || params.getAll('q').length > 1) throw fail(400, 'UNSUPPORTED_PARAMETER');
      const search = params.get('q')?.trim() || '';
      if (params.has('q') && (!search || search.length > 80 || /[\x00-\x1f\x7f]/.test(search))) throw fail(400, 'INVALID_SEARCH');
      const current = now();
      const month = params.get('month') || kstDay(current).slice(0, 7);
      const range = monthRange(month);
      const searchAll = search && !params.has('month');
      if (personal.status === 'rejected') throw personal.reason;
      const spaces = parallel ? personal.value : await readWorkspace();
      if (!Array.isArray(spaces) || spaces.length !== 1 || !uuid(spaces[0].id) || spaces[0].kind !== 'personal' || spaces[0].owner_user_id !== actor.id) throw fail(403, 'PERSONAL_WORKSPACE_UNAVAILABLE');
      const workspace = spaces[0].id;
      const members = spaces[0].workspace_members;
      if (!Array.isArray(members) || members.length !== 1 || members[0].user_id !== actor.id || members[0].role !== 'owner') throw fail(403, 'PERSONAL_WORKSPACE_UNAVAILABLE');
      const scope = { workspace_id: `eq.${workspace}`, action_kind: 'eq.note', institution: 'eq.태장', status: 'neq.cancelled', 'metadata->taejangStrategy->>schema': 'eq.v1' };
      const reportScope = { ...scope, created_by_user_id: 'is.null', 'metadata->taejangStrategy->>kind': 'eq.report', 'metadata->author->>kind': 'eq.chatgpt_automation' };
      const replyScope = { ...scope, created_by_user_id: `eq.${actor.id}`, 'metadata->taejangStrategy->>kind': 'eq.reply' };
      const fields = 'id,workspace_id,created_by_user_id,title,content,action_kind,institution,status,recorded_at,updated_at,metadata';

      if (req.method === 'POST') {
        if (Number(req.headers.get('content-length') || 0) > 28000) throw fail(413, 'REPLY_TOO_LONG');
        const raw = await req.text();
        if (raw.length > 28000) throw fail(413, 'REPLY_TOO_LONG');
        let body;
        try { body = JSON.parse(raw); } catch { throw fail(400, 'INVALID_REPLY'); }
        if (!body || Array.isArray(body) || Object.keys(body).some(k => !['reportId', 'requestId', 'content'].includes(k))
          || !uuid(body.reportId) || !uuid(body.requestId) || typeof body.content !== 'string' || !body.content.trim()) throw fail(400, 'INVALID_REPLY');
        if (body.content.length > 6000) throw fail(413, 'REPLY_TOO_LONG');
        const content = body.content.trim();
        const reports = await query('work_records', { ...reportScope, select: fields, id: `eq.${body.reportId}`, limit: '2' });
        if (!Array.isArray(reports) || reports.length !== 1 || !isReport(reports[0], workspace)) throw fail(404, 'STRATEGY_REPORT_NOT_FOUND');
        // Bind retries to both the immutable report and exact text. Editing a failed
        // reply cannot overwrite an earlier request whose response was lost.
        const digest = createHash('sha256').update(body.reportId + '\n' + content).digest('hex').slice(0, 16);
        const requestId = `strategy-reply-${body.requestId}-${digest}`;
        // The RPC upserts by workspace/request ID. Check that complete keyspace,
        // including non-strategy notes, so a collision cannot replace an original.
        const previous = await query('work_records', { workspace_id: `eq.${workspace}`, select: fields, client_request_id: `eq.${requestId}`, limit: '2' });
        if (!Array.isArray(previous) || previous.length > 1) throw fail(502, 'STRATEGY_READ_FAILED');
        if (previous.length) {
          if (!isNote(previous[0], workspace, actor.id) || strategy(previous[0])?.kind !== 'reply'
            || strategy(previous[0])?.reportId !== body.reportId || previous[0].content !== content) throw fail(409, 'REPLY_CONFLICT');
          return json(200, { reply: replyPayload(previous[0]), saved: true, duplicate: true });
        }
        const report = reportPayload(reports[0]);
        const stamp = current.toISOString();
        const metadata = { fieldProvenance: { institution: 'user_confirmed' },
          actionEngine: { actionKind: 'note', journalDate: kstDay(current) },
          taejangStrategy: { schema: 'v1', kind: 'reply', reportId: report.id, processing: 'pending' } };
        const saved = await request('/rest/v1/rpc/save_my_worklog_with_schedule', 'STRATEGY_SAVE_FAILED', { method: 'POST', body: JSON.stringify({
          p_client_request_id: requestId, p_title: `${report.date} ${{ morning: '오전', midday: '점심', evening: '오후' }[report.slot]} 전략보고 답변`,
          p_content: content, p_original_text: content, p_record_type: 'other', p_status: 'in_progress', p_institution: '태장',
          p_amount: null, p_follow_up: null, p_recorded_at: stamp, p_due_at: null, p_metadata: metadata, p_source_excerpt: content,
          p_schedule_title: null, p_schedule_starts_at: null
        }) }, true);
        const record = Array.isArray(saved) ? saved[0] : saved;
        if (record?.user_id !== actor.id || record.workspace_id !== workspace || !uuid(record.work_record_id) || !uuid(record.source_ref_id) || record.schedule_id) throw fail(502, 'STRATEGY_SAVE_FAILED');
        return json(200, { saved: true, duplicate: false, reply: { id: record.work_record_id, reportId: report.id, content, recordedAt: stamp, processing: 'pending', processedAt: null } });
      }

      const dateFilter = searchAll ? {} : {
        and: `(metadata->taejangStrategy->>kstDate.gte.${range.start},metadata->taejangStrategy->>kstDate.lt.${range.end})`
      };
      // Opt in so installed two-slot clients do not reject a whole month.
      const slots = req.headers.get('x-strategy-report-slots') === '3' ? strategySlots : ['morning', 'evening'];
      const limit = slots.length === 3 ? 93 : 70;
      const rows = await query('work_records', { ...reportScope, ...dateFilter, select: fields,
        'metadata->taejangStrategy->>slot': `in.(${slots.join(',')})`,
        ...(search ? { or: literalReportFilter(search) } : {}),
        order: 'recorded_at.desc,id.desc', limit: String(limit + 1) });
      if (!Array.isArray(rows) || rows.some(row => !isReport(row, workspace) || !slots.includes(strategy(row).slot)
        || (!searchAll && (strategy(row).kstDate < range.start || strategy(row).kstDate >= range.end)))) throw fail(502, 'STRATEGY_READ_FAILED');
      const reports = rows.slice(0, limit).map(reportPayload).sort((a, b) => b.date.localeCompare(a.date)
        || strategySlots.indexOf(b.slot) - strategySlots.indexOf(a.slot) || (b.recordedAt || '').localeCompare(a.recordedAt || ''));
      let replies = [];
      let repliesLimited = false;
      if (reports.length) {
        const replyRows = await query('work_records', { ...replyScope, select: fields,
          'metadata->taejangStrategy->>reportId': `in.(${reports.map(row => row.id).join(',')})`, order: 'recorded_at.asc,id.asc', limit: '301' });
        if (!Array.isArray(replyRows) || replyRows.some(row => !isNote(row, workspace, actor.id) || strategy(row)?.kind !== 'reply'
          || !reports.some(report => report.id === strategy(row)?.reportId))) throw fail(502, 'STRATEGY_READ_FAILED');
        repliesLimited = replyRows.length > 300;
        replies = replyRows.slice(0, 300).map(replyPayload);
      }
      return json(200, { personalAccess: true, month, today: kstDay(current), fetchedAt: current.toISOString(), reports, replies, limited: rows.length > limit || repliesLimited });
    } catch (error) {
      return json(error.status || 502, { code: error.code || 'STRATEGY_UNAVAILABLE' });
    }
  };
}
export default createHandler();
export const config = { path: '/api/strategy-reports', method: ['GET', 'POST'] };
