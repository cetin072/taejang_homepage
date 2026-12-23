import {createParentDatabase,applyParentCrm,LEAD} from './helpers/erp-parent-pipeline-db.mjs';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const db=await createParentDatabase();
try {
 await applyParentCrm(db);
 await db.raw(readFileSync('supabase/migrations/20261223053000_erp_parent_activity_results.sql','utf8'));
 const id=randomUUID();
 const company={name:'Sample',owner:'Manager',referrer:'Advisor',reward_candidate:'Advisor'};
 const save=await db.rpc('erp_sales_parent_save',{p_id:id,p_revision:0,p_data:company});
 assert.equal(save.reward_candidate,'Advisor');
 const request=(kind,outcome)=>({p_id:randomUUID(),p_prospect_id:id,p_data:{kind,outcome,channel:'phone',salesperson:'Visitor',note:'Evidence',occurred_at:new Date().toISOString()}});
 const log=(args,opts)=>db.rpc('erp_sales_parent_record_activity',args,opts);
 const get=()=>db.rpc('erp_sales_parent_detail',{p_id:id});
 await assert.rejects(log(request('report','meeting_received')),/ERP_INVALID_INPUT/);
 await assert.rejects(log(request('contact','connected'),{actor:LEAD}));
 const attempt=await log(request('contact','attempt'));
 assert.equal(attempt.contact_count,0);
 assert.equal(attempt.stages.contact.state,'progress');
 assert.equal((await log(request('report','sent'))).stages.material.state,'progress');
 const call=request('contact','meeting_received');
 call.p_data.expected_revision=(await get()).prospect.revision;
 const row=await log(call);
 assert.equal(row.contact_count,1);
 assert.equal(row.stages.contact.state,'confirmed');
 assert.equal(row.stages.material.state,'confirmed');
 assert.equal(row.stages.review.state,'progress');
 assert.equal((await log(call)).revision,row.revision);
 await assert.rejects(log({...call,p_id:randomUUID()}),/REVISION_CONFLICT/);
 await assert.rejects(log({...call,p_data:{...call.p_data,outcome:'attempt'}}),/REQUEST_REUSE/);
 const again=await log(request('followup','attempt'));
 assert.deepEqual(again.stages,row.stages);
 assert.equal(again.owner,'Manager');
 assert.equal(again.last_salesperson,'Visitor');
 assert.equal(again.reward_candidate,'Advisor');
 assert.equal(again.referrer,'Advisor');
 assert.equal((await get()).activities.length,4);
 assert.equal((await db.rpc('erp_sales_parent_list')).activity_results,true);
 for(const [kind,outcome,expected] of [['report','received',{material:'confirmed'}],['first_material','sent',{material:'progress'}],['contact','connected',{contact:'confirmed'}],['reply','connected_received',{contact:'confirmed',material:'confirmed'}],['meeting','discussion',{contact:'confirmed',review:'progress'}],['report','',{}],['introduction','',{}],['handoff','',{}]]) {
   const p_id=randomUUID();
   await db.rpc('erp_sales_parent_save',{p_id,p_revision:0,p_data:{name:p_id}});
   const a=await log({...request(kind,outcome),p_prospect_id:p_id});
   assert.deepEqual(Object.fromEntries(Object.entries(a.stages).map(([k,v])=>[k,v.state])),expected);
 }
 console.log('PASS activity, retry, roles, permission, stages');
} finally {await db.close()}
