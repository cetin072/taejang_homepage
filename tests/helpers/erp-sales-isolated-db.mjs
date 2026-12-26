// Reuses the repository's isolated PostgreSQL pattern; only synthetic local data.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
export const OPS='10000000-0000-4000-8000-000000000001';
export const WORKER='10000000-0000-4000-8000-000000000002';
let created=0;
export function docker(args, options={}) {
 const wsl=process.env.ERP_DOCKER_WSL==='1';
 return execFileSync(wsl?'wsl.exe':'docker',wsl?['-e','docker','-H','unix:///var/run/erp-v1-docker.sock',...args]:args,{encoding:'utf8',stdio:['pipe','pipe','pipe'],...options}).trim();
}
export async function createERPDatabase({amountAdjustments=true,productAutomation=process.env.ERP_TEST_PRODUCT_AUTOMATION==='1'}={}) {
 // 한 프로세스가 두 번 만들 때 --rm 컨테이너 삭제가 끝나기 전에 같은 이름을 다시 쓰지 않는다.
 const name=`taejang-erp-sales-test-${process.pid}-${++created}`;
 docker(['run','--detach','--rm','--network','none','--name',name,'-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17-alpine']);
 const raw=statement=>docker(['exec','-i',name,'psql','-XqAt','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],{input:statement});
 try {
  let ready=false;
  for(let i=0;i<100;i++){try{docker(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres']);ready=true;break}catch{}await setTimeout(100)}
  if(!ready)throw new Error('isolated PG17 not ready');
  const base=readFileSync('supabase/migrations/20260723000100_phase1a_security_foundation.sql','utf8');
  const fn=n=>base.match(new RegExp('create or replace function public\\.'+n+'\\([\\s\\S]*?\\$\\$;'))[0];
  raw(`create role anon;create role authenticated;create schema auth;create schema private;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   ${base.match(/create type public\.account_status as enum \([\s\S]*?\);/)[0]}
   create table public.profiles(id uuid primary key,display_name text,account_status public.account_status);
   create table public.roles(id uuid primary key default gen_random_uuid(),code text,name text,active boolean default true);
   create table public.profile_roles(profile_id uuid,role_id uuid,revoked_at timestamptz);
   create table public.role_simulation_modes(profile_id uuid,role_code text,expires_at timestamptz,updated_at timestamptz default now());
   ${base.match(/create table public\.audit_logs \([\s\S]*?\);/)[0]}
   ${fn('current_profile_is_active')}${fn('current_user_has_role')}${fn('private_append_audit')}
   insert into public.roles(code,name) values('operations_manager','Synthetic Ops'),('general_worker','Synthetic Worker'),('promotion_lead','Synthetic Lead');
   insert into public.profiles values('${OPS}','Synthetic Ops','active'),('${WORKER}','Synthetic Worker','active');
   insert into public.profile_roles select '${OPS}',id,null from public.roles where code='operations_manager';
   insert into public.profile_roles select '${WORKER}',id,null from public.roles where code='general_worker';`);
  for(const file of ['20260909150000_issue_148_capability_foundation.sql','20261001100000_monthly_client_documents.sql','20261028033019_personal_menu_authority_contract.sql','20261105122517_erp_sales_v1.sql','20261106160001_erp_sales_receipts_v1.sql','20261106160015_erp_sales_payouts_v1.sql','20261106162542_erp_sales_purchasing_v1.sql','20261106165111_erp_sales_adjustments_v1.sql','20261107082659_erp_retire_tax_invoice_management.sql','20261107113146_erp_sales_payout_queue.sql','20261108032653_erp_sales_contract_month_lookup.sql','20261108083923_erp_sales_adjustment_queue.sql','20261108092226_erp_sales_adjustment_followups.sql']) raw(readFileSync('supabase/migrations/'+file,'utf8'));
  raw(readFileSync('supabase/migrations/20261116145027_erp_correct_assignment_start_date.sql','utf8'));
  if(amountAdjustments){
   raw(readFileSync('supabase/migrations/20261108115308_erp_sales_apply_amount_adjustments.sql','utf8'));
   raw(readFileSync('supabase/migrations/20261108225909_erp_sales_list_effective_amounts.sql','utf8'));
  }
  if(productAutomation){
   raw(readFileSync('supabase/migrations/20261110094640_erp_product_sale_automation.sql','utf8'));
   raw(readFileSync('supabase/migrations/20261116143337_erp_item_auto_code_on_edit.sql','utf8'));
   raw(readFileSync('supabase/migrations/20261116145500_erp_preserve_legacy_sale_price_basis.sql','utf8'));
   raw(readFileSync('supabase/migrations/20261116152000_erp_commission_and_supplier_due_dates.sql','utf8'));
   raw(readFileSync('supabase/migrations/20261123150001_erp_preserve_existing_document_link.sql','utf8'));
  }
  raw(readFileSync('supabase/migrations/20261124024026_erp_service_workspace.sql','utf8'));
  raw(readFileSync('supabase/migrations/20261218060000_erp_sale_tracking.sql','utf8'));
  const payrollSchema=readFileSync('supabase/migrations/20260911070045_payroll_shadow_mvp_schema.sql','utf8');
  const rollover=readFileSync('supabase/migrations/20261225104000_erp_2027_holidays_and_minimum_wage.sql','utf8');
  raw(payrollSchema.match(/create table if not exists public\.payroll_holidays \([\s\S]*?\);/)[0]);
  for(const holidays of rollover.match(/insert into public\.payroll_holidays[\s\S]*?;/g)) raw(holidays);
  raw(readFileSync('supabase/migrations/20261225120000_erp_sales_bill_document_month.sql','utf8'));
  raw(readFileSync('supabase/migrations/20261225130000_erp_service_optional_contract.sql','utf8'));
  const sql=(statement,{actor=OPS,role='authenticated'}={})=>raw(`set role ${role};select set_config('request.jwt.claim.sub','${actor||''}',false);${statement}`).split(/\r?\n/).filter(s=>s!==actor).join('\n');
  const rpc=(fn,params={},{actor=OPS}={})=>{
   if(!/^erp_sales_[a-z0-9_]+$/.test(fn))throw new Error('fixture RPC outside ERP');
   const args=Object.entries(params).map(([k,v])=>{if(!/^p_[a-z_]+$/.test(k))throw new Error('invalid param');return k+' => '+(v===null?'null':typeof v==='object'?"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb":typeof v==='number'?String(v):"'"+String(v).replaceAll("'","''")+"'")}).join(',');
   return JSON.parse(sql(`select coalesce(to_jsonb(public.${fn}(${args})), 'null'::jsonb);`,{actor}));
  };
  return {name,raw,sql,rpc,stop:()=>docker(['stop',name])};
 }catch(error){docker(['stop',name]);throw error}
}
