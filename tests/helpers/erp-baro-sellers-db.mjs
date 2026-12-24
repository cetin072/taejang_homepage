// Extends the parent CRM PGlite fixture with the real logistics-seat check. Synthetic data only.
import { readFileSync } from 'node:fs';
import { applyParentCrm, applyStageSteps, createParentDatabase, OPS, LEAD } from './erp-parent-pipeline-db.mjs';

export const SHIPPING = '10000000-0000-4000-8000-000000000011';
export const OTHER_LEAD = '10000000-0000-4000-8000-000000000012';
export const STAFF = '10000000-0000-4000-8000-000000000013';
export const CEO = '10000000-0000-4000-8000-000000000014';
export { OPS, LEAD };
export const BARO_MIGRATION = 'supabase/migrations/20261224070000_baro_sellers.sql';

// Take reviewed definitions from their migrations instead of copying the authorization rules here.
const cut = (file, start, end) => {
  const sql = readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r\n', '\n');
  const from = sql.indexOf(start), to = sql.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error('fixture source moved: ' + start);
  return sql.slice(from, to + end.length);
};

export async function createBaroDatabase({ clock } = {}) {
  const db = await createParentDatabase();
  await applyParentCrm(db);
  await db.raw(readFileSync('supabase/migrations/20261222150038_erp_parent_materials.sql', 'utf8'));
  await applyStageSteps(db);
  await db.raw(`create schema team_desk;
    create table public.people(id uuid primary key);
    create table public.employees(person_id uuid,archived_at timestamptz,employment_status text,hired_on date);
    create table public.account_person_links(profile_id uuid,person_id uuid,revoked_at timestamptz);
    insert into public.roles(code,name) values('department_lead','Synthetic Team Lead'),('promotion_staff','Synthetic Staff'),('ceo','Synthetic CEO');
    insert into public.profiles values('${SHIPPING}','가상 물류팀장','active'),('${OTHER_LEAD}','가상 다른 팀장','active'),
      ('${STAFF}','가상 홍보직원','active'),('${CEO}','가상 대표이사 역할','active');
    insert into public.profile_roles select a.id::uuid,r.id,null from (values('${SHIPPING}','department_lead'),
      ('${OTHER_LEAD}','department_lead'),('${STAFF}','promotion_staff'),('${CEO}','ceo')) a(id,code) join public.roles r on r.code=a.code;
    insert into public.account_person_links select id,id,null from public.profiles;
    insert into public.employees select id,null,'active','2020-01-01' from public.profiles;
    ${cut('20261215040000_team_desk.sql', 'create table team_desk.seats(', "('director'),('office'),('shipping'),('field');")}
    ${cut('20261215040000_team_desk.sql', 'create function team_desk.staffed(', '$$;')}
    ${cut('20261216043500_team_notification_push.sql', 'create function team_desk.can_receive(', '$$;')}
    update team_desk.seats set account='${SHIPPING}' where seat='shipping';
    update team_desk.seats set account='${OTHER_LEAD}' where seat='field';`);
  let migration = readFileSync(BARO_MIGRATION, 'utf8');
  if (clock) {
    await db.raw(`create function public.test_now() returns timestamptz language sql stable as $$select '${clock}'::timestamptz$$;`);
    migration = migration.replaceAll("now() at time zone 'Asia/Seoul'", "public.test_now() at time zone 'Asia/Seoul'");
  }
  await db.raw(migration);
  const rpc = async (name, params = {}, { actor = OPS, role = 'authenticated' } = {}) => {
    if (!/^(baro_seller_[a-z_]+|erp_sales_parent_[a-z_]+)$/.test(name)) throw new Error('fixture RPC outside sellers');
    const keys = Object.keys(params);
    if (keys.some(key => !/^p_[a-z_]+$/.test(key))) throw new Error('invalid param');
    const rows = await db.as(actor, role, `select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) as result`,
      keys.map(key => params[key] !== null && typeof params[key] === 'object' ? JSON.stringify(params[key]) : params[key]));
    return rows[0].result;
  };
  return { ...db, rpc };
}

export const seller = (name, slug, extra = {}) => ({ name, kind:'preorder', priority:'B',
  store_url:slug ? 'https://smartstore.naver.com/' + slug : '', products:'가상 문구', fit_reason:'가상 예약 판매',
  evidence_urls:['https://example.com/evidence'], inquiry_label:'가상 문의 게시판', inquiry_url:'https://example.com/contact',
  pitch:'예약 마감분 일괄 발송', verified:true, verified_on:'2026-01-02', next_on:null, opt_out:false, memo:'', ...extra });
