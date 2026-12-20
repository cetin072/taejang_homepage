import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Generates SQL only. This module has no database client, token or network call.
// Executing the output belongs to the explicitly approved automation operator.
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const stamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const requireValue = (valid, field) => { if (!valid) throw new Error(`Invalid strategy report ${field}`); };

export function createStrategyReportStatements(input) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), 'payload');
  const allowed = ['workspaceId', 'ownerUserId', 'automationId', 'date', 'slot', 'title', 'content', 'generatedAt', 'observedAt', 'status', 'notionUrl', 'replies'];
  requireValue(Object.keys(input).every(key => allowed.includes(key)), 'field');
  for (const key of ['workspaceId', 'ownerUserId']) requireValue(uuid(input[key]), key);
  requireValue(typeof input.automationId === 'string' && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(input.automationId), 'automationId');
  requireValue(/^20\d{2}-\d{2}-\d{2}$/.test(input.date || '') && Number.isFinite(Date.parse(input.date)) && new Date(input.date).toISOString().slice(0, 10) === input.date, 'date');
  requireValue(['morning', 'midday', 'evening'].includes(input.slot), 'slot');
  requireValue(typeof input.title === 'string' && input.title.trim().length >= 1 && input.title.length <= 200, 'title');
  requireValue(typeof input.content === 'string' && input.content.trim().length >= 1 && input.content.length <= 50000, 'content');
  requireValue(stamp(input.generatedAt) && (input.observedAt === null || stamp(input.observedAt)), 'timestamps');
  requireValue(!input.observedAt || Date.parse(input.observedAt) <= Date.parse(input.generatedAt), 'observedAt');
  requireValue(['ok', 'partial', 'failed'].includes(input.status), 'status');
  let notion;
  try { notion = new URL(input.notionUrl); } catch { /* validated below */ }
  requireValue(notion?.protocol === 'https:' && ['app.notion.com', 'www.notion.so', 'notion.so'].includes(notion.hostname) && !notion.username && !notion.password, 'notionUrl');
  const replies = input.replies || [];
  requireValue(Array.isArray(replies) && replies.length <= 200 && new Set(replies.map(row => row.id)).size === replies.length
    && replies.every(row => row && Object.keys(row).every(key => ['id', 'updatedAt'].includes(key)) && uuid(row.id) && stamp(row.updatedAt)), 'replies');
  const requestId = `taejang-strategy:v1:${input.date}:${input.slot}`;
  const payload = { ...input, title: input.title.trim(), notionUrl: notion.href, replies, requestId };
  requireValue(!JSON.stringify(payload).includes('\\u0000'), 'NUL character');
  // A base64 literal prevents quotes, backslashes or dollar delimiters in report
  // text from becoming SQL syntax. It is encoding, not encryption.
  const p = `select convert_from(decode('${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}', 'base64'), 'UTF8')::jsonb as j`;
  const identity = alias => `${alias}.workspace_id = (p.j->>'workspaceId')::uuid
    and ${alias}.created_by_user_id is null and ${alias}.action_kind = 'note' and ${alias}.institution = '태장'
    and ${alias}.metadata->'taejangStrategy'->>'schema' = 'v1'
    and ${alias}.metadata->'taejangStrategy'->>'kind' = 'report'
    and ${alias}.metadata->'author'->>'kind' = 'chatgpt_automation'
    and ${alias}.metadata->'author'->>'automationId' = p.j->>'automationId'`;
  const owner = `exists (
    select 1 from worklog.workspaces w
    join worklog.workspace_members m on m.workspace_id = w.id and m.user_id = w.owner_user_id and m.role = 'owner'
    join public.profiles a on a.id = w.owner_user_id and a.account_status = 'active'
    where w.id = (p.j->>'workspaceId')::uuid and w.kind = 'personal' and w.owner_user_id = (p.j->>'ownerUserId')::uuid
      and (select count(*) from worklog.workspaces x where x.kind = 'personal' and x.owner_user_id = w.owner_user_id) = 1
      and exists (select 1 from public.profile_roles pr join public.roles r on r.id = pr.role_id and r.active
        where pr.profile_id = a.id and pr.revoked_at is null and r.code = 'operations_manager')
  )`;
  const reportSql = `with p as (${p}), written as (
  insert into worklog.work_records as existing (
    workspace_id, created_by_user_id, title, content, original_text, record_type, status, institution,
    recorded_at, action_kind, journal_date, client_request_id, metadata
  ) select (p.j->>'workspaceId')::uuid, null, p.j->>'title', p.j->>'content', p.j->>'content', 'other', 'completed', '태장',
    (p.j->>'generatedAt')::timestamptz, 'note', (p.j->>'date')::date, p.j->>'requestId',
    jsonb_build_object(
      'author', jsonb_build_object('kind', 'chatgpt_automation', 'automationId', p.j->>'automationId'),
      'fieldProvenance', jsonb_build_object('institution', 'user_confirmed'),
      'actionEngine', jsonb_build_object('actionKind', 'note', 'journalDate', p.j->>'date'),
      'taejangStrategy', jsonb_build_object('schema', 'v1', 'kind', 'report', 'kstDate', p.j->>'date', 'slot', p.j->>'slot',
        'status', case when jsonb_array_length(p.j->'replies') > 0 and p.j->>'status' <> 'failed' then 'partial' else p.j->>'status' end,
        'observedAt', p.j->'observedAt', 'generatedAt', p.j->>'generatedAt', 'notionUrl', p.j->>'notionUrl',
        'processedReplyIds', '[]'::jsonb, 'remainingReplyIds', (select coalesce(jsonb_agg(v->>'id'), '[]'::jsonb) from jsonb_array_elements(p.j->'replies') v))
    ) from p where ${owner}
  on conflict on constraint work_records_workspace_client_request_id_key do update
    set title = excluded.title, content = excluded.content, original_text = excluded.original_text,
        status = excluded.status, recorded_at = excluded.recorded_at,
        metadata = jsonb_set(excluded.metadata, '{taejangStrategy,processedReplyIds}', coalesce(existing.metadata#>'{taejangStrategy,processedReplyIds}', '[]'::jsonb))
    where existing.created_by_user_id is null and existing.action_kind = 'note' and existing.institution = '태장' and existing.status <> 'cancelled'
      and existing.metadata#>>'{taejangStrategy,schema}' = 'v1' and existing.metadata#>>'{taejangStrategy,kind}' = 'report'
      and existing.metadata#>>'{taejangStrategy,kstDate}' = excluded.metadata#>>'{taejangStrategy,kstDate}'
      and existing.metadata#>>'{taejangStrategy,slot}' = excluded.metadata#>>'{taejangStrategy,slot}'
      and existing.metadata#>>'{author,kind}' = 'chatgpt_automation'
      and existing.metadata#>>'{author,automationId}' = excluded.metadata#>>'{author,automationId}'
      and coalesce((existing.metadata#>>'{taejangStrategy,generatedAt}')::timestamptz, existing.recorded_at) <= excluded.recorded_at
  returning id
)
select count(*) = 1 as saved, (select id from written limit 1) as report_id from written;`;

  const processRepliesSql = `with p as (${p}), target as materialized (
  select r.id, r.workspace_id, r.metadata from worklog.work_records r cross join p
  where ${identity('r')} and ${owner}
    and r.client_request_id = p.j->>'requestId' and r.status = 'completed'
    and r.metadata#>>'{taejangStrategy,kstDate}' = p.j->>'date' and r.metadata#>>'{taejangStrategy,slot}' = p.j->>'slot'
    and r.metadata#>>'{taejangStrategy,generatedAt}' = p.j->>'generatedAt' and r.original_text = p.j->>'content'
  for update of r
), requested as (
  select (v->>'id')::uuid as id, (v->>'updatedAt')::timestamptz as observed_updated_at
  from p cross join lateral jsonb_array_elements(p.j->'replies') v
), locked as materialized (
  select q.id, q.updated_at, q.metadata from worklog.work_records q
  join requested wanted on wanted.id = q.id cross join p cross join target
  where q.workspace_id = target.workspace_id and q.created_by_user_id = (p.j->>'ownerUserId')::uuid
    and q.action_kind = 'note' and q.institution = '태장' and q.status <> 'cancelled'
    and q.metadata#>>'{taejangStrategy,schema}' = 'v1' and q.metadata#>>'{taejangStrategy,kind}' = 'reply'
    and exists (select 1 from worklog.work_records source where ${identity('source')}
      and source.status <> 'cancelled' and source.id::text = q.metadata#>>'{taejangStrategy,reportId}')
  for update of q
), processed as (
  update worklog.work_records q
    set metadata = jsonb_set(q.metadata, '{taejangStrategy}', (q.metadata->'taejangStrategy') || jsonb_build_object(
      'processing', 'processed', 'processedAt', now(), 'processedByReportId', target.id::text))
    from locked, requested, target
    where q.id = locked.id and requested.id = q.id and q.updated_at = requested.observed_updated_at
      and (coalesce(q.metadata#>>'{taejangStrategy,processing}', 'pending') <> 'processed'
        or q.updated_at is distinct from (q.metadata#>>'{taejangStrategy,processedAt}')::timestamptz)
    returning q.id
), done as (
  select id from processed
  union select locked.id from locked cross join target
    where locked.metadata#>>'{taejangStrategy,processing}' = 'processed'
      and locked.metadata#>>'{taejangStrategy,processedByReportId}' = target.id::text
      and locked.updated_at = (locked.metadata#>>'{taejangStrategy,processedAt}')::timestamptz
), remaining as (
  select id from requested where not exists (select 1 from done where done.id = requested.id)
), receipt as (
  update worklog.work_records r set metadata = jsonb_set(r.metadata, '{taejangStrategy}', (r.metadata->'taejangStrategy') || jsonb_build_object(
    'processedReplyIds', (select coalesce(jsonb_agg(distinct value), '[]'::jsonb) from (
      select jsonb_array_elements_text(coalesce(target.metadata#>'{taejangStrategy,processedReplyIds}', '[]'::jsonb)) as value
      union select id::text from done) proofs),
    'remainingReplyIds', (select coalesce(jsonb_agg(id::text), '[]'::jsonb) from remaining),
    'status', case when exists(select 1 from remaining) and p.j->>'status' <> 'failed' then 'partial' else p.j->>'status' end
  )) from target cross join p where r.id = target.id returning r.id
)
select exists(select 1 from receipt) as processed, (select id from receipt limit 1) as report_id,
  (select coalesce(jsonb_agg(id::text), '[]'::jsonb) from done) as processed_reply_ids,
  (select coalesce(jsonb_agg(id::text), '[]'::jsonb) from remaining) as remaining_reply_ids;`;
  return { requestId, reportSql, processRepliesSql, batchSql: `begin;\nset local statement_timeout = '15s';\n${reportSql}\n${processRepliesSql}\ncommit;\n` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(createStrategyReportStatements(JSON.parse(readFileSync(0, 'utf8'))).batchSql);
}
