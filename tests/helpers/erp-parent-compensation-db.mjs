// In-memory PGlite only. No environment variables, HTTP clients or hosted database.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { applyStageSteps, createParentDatabase, OPS, LEAD } from './erp-parent-pipeline-db.mjs';

export { OPS, LEAD };
export const WORKER = '10000000-0000-4000-8000-000000000002';
export const EXTERNAL = '10000000-0000-4000-8000-000000000004';

export async function createCompensationDatabase({ compensation = true, topics = true, quick = topics, representative = true, callQuality = representative } = {}) {
  const db = await createParentDatabase();
  try {
    const dir = 'supabase/migrations/';
    const apply = file => db.raw(readFileSync(dir + file, 'utf8'));
    for (const file of readdirSync(dir).sort()) {
      if (file.includes('_erp_') && ((file >= '20261106' && file < '20261219') ||
          (file >= '20261222083201' && file < '20261223'))) await apply(file);
    }
    if (compensation) {
      const sql = readFileSync(dir + '20261223023654_erp_parent_compensation.sql','utf8');
      if (!/commit;\s*$/i.test(sql)) throw Error('Parent compensation migration incomplete');
      await db.raw(sql);
      const serviceRefund = '20261223023655_erp_service_refund.sql';
      if (existsSync(dir + serviceRefund)) await apply(serviceRefund);
      await applyStageSteps(db, { topics, quick, representative, callQuality });
    }
    await db.raw(`
      insert into public.roles(code,name) values ('general_worker','Synthetic Worker');
      insert into public.profiles values ('${WORKER}','Synthetic Worker','active'), ('${EXTERNAL}','Synthetic External','active');
      insert into public.profile_roles select '${WORKER}',id,null from public.roles where code='general_worker';
    `);
    const rpc = async (name, params = {}, options = {}) => {
      if (!/^erp_sales_[a-z0-9_]+$/.test(name)) return db.rpc(name, params, options);
      const { actor = OPS, role = 'authenticated' } = options;
      const keys = Object.keys(params);
      if (keys.some(k => !/^p_[a-z_]+$/.test(k)) || !['authenticated','anon'].includes(role)) throw Error('invalid fixture RPC');
      const args = keys.map((k,i) => k + ' => $' + (i+1)).join(',');
      const values = Object.values(params).map(v => v && typeof v === 'object' ? JSON.stringify(v) : v);
      return (await db.as(actor, role, `select public.${name}(${args}) as result`, values))[0].result;
    };
    const [{today}] = await db.query("select (now() at time zone 'Asia/Seoul')::date::text today");
    const save = (p_kind,p_data) => rpc('erp_sales_save_master',{p_kind,p_data});
    const agents = await Promise.all(['가','나'].map(s => save('agent',{name:'가상 영업자 '+s})));
    const item = await save('item',{code:'PARENT-SVC',name:'가상 용역',kind:'service',unit:'월',tax_class:'taxable'});
    let number = 9000000000;
    async function company(name, {existing=false, stages=true}={}) {
      const party = await save('party',{name,kind:'company',business_number:String(++number),relationships:['customer']});
      const contractData = {party_id:party.id,item_id:item.id,title:name+' 용역 계약',starts_on:'2026-01-01',
        ends_on:'2027-12-31',monthly_supply:1813000,monthly_tax:181300,tax_class:'taxable',billing_basis:'매월',status:'active'};
      const addPriorContract = () => save('contract',{...contractData,title:name+' 이전 계약',
        starts_on:'2025-01-01',ends_on:'2025-12-31'});
      const prior = existing ? await addPriorContract() : null;
      const id = randomUUID();
      let row = await rpc('erp_sales_parent_save',{p_id:id,p_revision:0,p_data:{name,party_id:party.id}});
      if (stages) for (const p_stage of ['contract','payment','register']) {
        row = await rpc('erp_sales_parent_save_stage',{p_id:id,p_revision:row.revision,p_stage,
          p_state:'confirmed',p_on:'2025-12-30',p_note:'가상 증빙 '+p_stage});
      }
      const contract = await save('contract',contractData);
      return {id,party,contract,prior,addPriorContract};
    }
    async function sale(c,p_month='2026-01-01') {
      const {id,revision} = await rpc('erp_sales_generate_month',{p_contract_id:c.contract.id,p_month});
      return rpc('erp_sales_confirm',{p_id:id,p_revision:revision});
    }
    const collect = (s,p_amount,p_recorded_on='2026-02-10') => rpc('erp_sales_record_receipt',
      {p_sale_id:s.id,p_request_id:randomUUID(),p_amount,p_recorded_on});
    async function adjust(s,amount,refund_plan=0) {
      const id = randomUUID();
      await rpc('erp_sales_request_adjustment',{p_sale_id:s.id,p_request_id:id,p_kind:'service_change',
        p_reason:'가상 용역 감액',p_detail:{amount,refund_plan}});
      await rpc('erp_sales_approve_amount_adjustment',{p_sale_id:s.id,p_adjustment_id:id,p_request_id:randomUUID(),
        p_on:today,p_note:'가상 감액 승인'});
      return id;
    }
    const refund = (s,p_adjustment_id,p_amount,p_request_id=randomUUID(),options) =>
      rpc('erp_sales_record_adjustment_event',{p_sale_id:s.id,p_adjustment_id,p_request_id,
        p_action:'refund',p_on:today,p_note:'가상 용역 환불',p_amount},options);
    const terms = c => ({action:'draft',prospect_id:c.id,contract_id:c.contract.id,group_type:'external',purpose:'new',
      participants:[{agent_id:agents[0].id,roles:['referral','sales'],share:100,restricted:false,contribution:'가상 성사 근거'}],
      method:'percent',value:5,cycle:'monthly',cap:2000000,settlement_day:15,start_month:'2026-01-01',
      end_month:'2026-12-01',service_start_on:'2026-01-01',legal_evidence:'가상 법무 검토',tax_evidence:'가상 세무 검토',reason:'가상 합의'});
    const read = c => rpc('erp_sales_parent_compensation',{p_prospect_id:c?.id ?? null});
    const agreement = (p_data,p_id=randomUUID()) => rpc('erp_sales_parent_agreement',{p_id,p_data});
    const settle = (p_data,p_id=randomUUID()) => rpc('erp_sales_parent_settle',{p_id,p_data});
    return {...db,rpc,today,agents,company,sale,collect,adjust,refund,terms,read,agreement,settle};
  } catch (error) {
    await db.close();
    throw error;
  }
}
