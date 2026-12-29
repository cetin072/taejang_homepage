// In-process PostgreSQL (PGlite) with only synthetic local data; no hosted project.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
export const OPS='10000000-0000-4000-8000-000000000001';
export const LEAD='10000000-0000-4000-8000-000000000003';
export const REGISTER_MIGRATION='supabase/migrations/20261222080000_erp_parent_register_client.sql';
export const MIGRATION='supabase/migrations/20261222074000_erp_parent_pipeline.sql';
export async function applyParentCrm(db) {
  await db.raw(readFileSync('supabase/migrations/20261222083201_erp_parent_crm_v2.sql', 'utf8'));
  await db.raw(readFileSync('supabase/migrations/20261222150546_erp_parent_activity_expected_revision.sql', 'utf8'));
}
export const STAGE_MIGRATIONS=['supabase/migrations/20261223053000_erp_parent_activity_results.sql',
  'supabase/migrations/20261224030000_erp_parent_stage_steps.sql'];
export const TOPIC_MIGRATION='supabase/migrations/20261224120000_erp_parent_topics_agents.sql';
export const ACCESS_MIGRATION='supabase/migrations/20261224180000_erp_parent_access.sql';
export const SCRIPT_MIGRATION='supabase/migrations/20261224210000_erp_parent_scripts.sql';
export const SCRIPT_CONFLICT_MIGRATION='supabase/migrations/20261224220000_erp_parent_script_conflict.sql';
export const LEADS_MIGRATION='supabase/migrations/20261225030000_erp_parent_leads.sql';
export const LEAD_PHONE_MIGRATION='supabase/migrations/20261226050000_erp_parent_lead_phone.sql';
export const LEAD_REPRESENTATIVE_MIGRATION='supabase/migrations/20261228044000_erp_parent_lead_representative.sql';
export const HANDOFF_MIGRATION='supabase/migrations/20261229154000_erp_parent_handoff.sql';
export const MEMO_GROUP_MIGRATION='supabase/migrations/20261229130000_erp_parent_memo_group.sql';
export const QUICK_MIGRATION='supabase/migrations/20261224150000_erp_parent_quick_records.sql';
// topics:false, quick:false or access:false keeps the previous server so old and new contracts can be compared.
export async function applyStageSteps(db, { topics = true, quick = topics, access = quick, representative = true } = {}) {
  for (const file of [...STAGE_MIGRATIONS, ...(topics ? [TOPIC_MIGRATION] : []), ...(quick ? [QUICK_MIGRATION] : []), ...(access ? [ACCESS_MIGRATION, SCRIPT_MIGRATION, SCRIPT_CONFLICT_MIGRATION, LEADS_MIGRATION, LEAD_PHONE_MIGRATION, ...(representative ? [LEAD_REPRESENTATIVE_MIGRATION] : []), MEMO_GROUP_MIGRATION, HANDOFF_MIGRATION] : [])]) await db.raw(readFileSync(file, 'utf8'));
}
// register:false stops before the monthly-register migration for before/after comparison.
export async function createParentDatabase({ register = true } = {}) {
  const db = new PGlite();
  const base = readFileSync('supabase/migrations/20260723000100_phase1a_security_foundation.sql','utf8');
  const fn = n => base.match(new RegExp('create or replace function public\\.'+n+'\\([\\s\\S]*?\\$\\$;'))[0];
  await db.exec(`create role anon;create role authenticated;create schema auth;create schema private;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    ${base.match(/create type public\.account_status as enum \([\s\S]*?\);/)[0]}
    create table public.profiles(id uuid primary key,display_name text,account_status public.account_status);
    create table public.roles(id uuid primary key default gen_random_uuid(),code text,name text,active boolean default true);
    create table public.profile_roles(profile_id uuid,role_id uuid,revoked_at timestamptz);
    create table public.role_simulation_modes(profile_id uuid,role_code text,expires_at timestamptz,updated_at timestamptz default now());
    ${base.match(/create table public\.audit_logs \([\s\S]*?\);/)[0]}
    ${fn('current_profile_is_active')}${fn('current_user_has_role')}${fn('private_append_audit')}
    insert into public.roles(code,name) values('operations_manager','Synthetic Ops'),('promotion_lead','Synthetic Lead');
    insert into public.profiles values('${OPS}','Synthetic Ops','active'),('${LEAD}','Synthetic Lead','active');
    insert into public.profile_roles select '${OPS}',id,null from public.roles where code='operations_manager';
    insert into public.profile_roles select '${LEAD}',id,null from public.roles where code='promotion_lead';
    create schema storage;create table storage.buckets(id text primary key,name text,public boolean);
    create table storage.objects(bucket_id text,name text,metadata jsonb);alter table storage.objects enable row level security;
    grant select,insert on storage.objects to authenticated;
    grant usage on schema public,auth,storage,private to authenticated,anon;`);
  for (const file of ['20260909150000_issue_148_capability_foundation.sql','20261001100000_monthly_client_documents.sql',
    '20261026050441_monthly_document_performance_v2.sql','20261028033019_personal_menu_authority_contract.sql','20261105122517_erp_sales_v1.sql',
    '20261120060000_monthly_document_stages.sql','20261217045000_monthly_dispatch_receipts.sql','20261218041000_monthly_report_parts.sql'])
    await db.exec(readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec(readFileSync(MIGRATION,'utf8'));
  if (register) await db.exec(readFileSync(REGISTER_MIGRATION,'utf8'));
  // One connection: serialize so role/actor settings never leak between calls.
  let queue = Promise.resolve();
  const exclusive = work => (queue = queue.then(work, work));
  const as = (actor, role, statement, params=[]) => exclusive(async () => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor||'']);
    await db.exec(`set role ${role}`);
    try { return (await db.query(statement,params)).rows; }
    finally { await db.exec('reset role'); }
  });
  const rpc = async (name, params={}, {actor=OPS, role='authenticated'}={}) => {
    if (!/^(erp_sales_(parent_[a-z_]+|bootstrap)|monthly_(client_documents|dispatch)_[a-z_]+|monthly_document_sales_status)$/.test(name)) throw new Error('fixture RPC outside pipeline');
    const keys = Object.keys(params);
    if (keys.some(k => !/^p_[a-z_]+$/.test(k))) throw new Error('invalid param');
    const args = keys.map((k,i) => `${k} => $${i+1}`).join(',');
    const rows = await as(actor, role, `select public.${name}(${args}) as result`,
      keys.map(k => params[k] !== null && typeof params[k]==='object' ? JSON.stringify(params[k]) : params[k]));
    return rows[0].result;
  };
  return { raw: sql => exclusive(() => db.exec(sql)), query: (sql,p) => exclusive(async () => (await db.query(sql,p)).rows), as, rpc, close: () => db.close() };
}
