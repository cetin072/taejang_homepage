// Extends the parent CRM PGlite fixture with the real logistics-seat check. Synthetic data only.
import { readFileSync } from 'node:fs';
import { applyParentCrm, applyStageSteps, createParentDatabase, OPS, LEAD } from './erp-parent-pipeline-db.mjs';

export const SHIPPING = '10000000-0000-4000-8000-000000000021';
export const OTHER_LEAD = '10000000-0000-4000-8000-000000000022';
export const STAFF = '10000000-0000-4000-8000-000000000023';
export const CEO = '10000000-0000-4000-8000-000000000024';
export { OPS, LEAD };

// Take reviewed definitions from their migrations instead of copying the authorization rules here.
const cut = (file, start, end) => {
  const sql = readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r\n', '\n');
  const from = sql.indexOf(start), to = sql.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error('fixture source moved: ' + start);
  return sql.slice(from, to + end.length);
};

export async function createShopDatabase() {
  const db = await createParentDatabase();
  await applyParentCrm(db);
  await db.raw(readFileSync('supabase/migrations/20261222150038_erp_parent_materials.sql', 'utf8'));
  // Shop prices use only the shared permission checks, not the later parent CRM tables.
  await applyStageSteps(db, { topics: false });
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
  await db.raw(readFileSync('supabase/migrations/20261224190000_shop_price.sql', 'utf8'));
  const rpc = async (name, params = {}, { actor = OPS, role = 'authenticated' } = {}) => {
    if (!/^(shop_price_[a-z_]+|erp_sales_parent_[a-z_]+)$/.test(name)) throw new Error('fixture RPC outside shop prices');
    const keys = Object.keys(params);
    if (keys.some(key => !/^p_[a-z_]+$/.test(key))) throw new Error('invalid param');
    const rows = await db.as(actor, role, `select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) as result`,
      keys.map(key => params[key] !== null && typeof params[key] === 'object' ? JSON.stringify(params[key]) : params[key]));
    return rows[0].result;
  };
  return { ...db, rpc };
}

export const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
export const shift = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
export const product = (product_no, name, extra = {}) => ({ product_no, name, brand:'가상브랜드', sale_status:'판매중', display_status:'전시중',
  list_price:12000, price:10000, shipping_type:'유료', shipping_fee:3000, has_options:false, ...extra });
export const settings = extra => ({ cost:null, cost_source:'', cost_on:null, extra_cost:0, fee_rate:5728, shipping_check:false, search_query:'', memo:'', ...extra });
export const rival = (extra = {}) => ({ store_name:'가상 경쟁점', url:'https://smartstore.naver.com/virtual-shop/products/1000', price:9500,
  shipping_fee:3000, same_pack:true, checked_at:new Date().toISOString(), memo:'', ...extra });

// Preview, then commit exactly what was previewed.
export async function importRows(db, name, rows, options) {
  const preview = await db.rpc(name, { p_rows:rows }, options);
  return db.rpc(name, { p_rows:rows, p_token:preview.token }, options);
}

const COLUMNS = ['그룹상품번호','상품번호(스마트스토어)','상품명','판매상태','전시상태','판매가','할인가','옵션','기준시간','배송비유형','기본배송비','제조사명','브랜드명'];
// The downloaded list quotes every cell, starts with a BOM, and keeps line breaks inside one column.
export const csv = rows => '﻿' + [COLUMNS, ...rows.map(row => ['', row.product_no, row.name, row.sale_status, row.display_status, row.list_price,
  row.price, row.has_options ? 'Y' : 'N', '평일 15시까지\r\n\r\n', row.shipping_type, row.shipping_fee ?? '', '', row.brand])]
  .map(cells => cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n';
