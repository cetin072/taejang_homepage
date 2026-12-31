import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCompensationDatabase, WORKER } from './helpers/erp-parent-compensation-db.mjs';

const db = await createCompensationDatabase();
const list = (p_filter = {}, options) => db.rpc('erp_sales_parent_national',{ p_filter },options);
const add = (p_ref,options) => db.rpc('erp_sales_parent_national_add',{ p_ref },options);
try {
  for (const file of ['20261228091400_erp_parent_address_search.sql','20261228104500_erp_parent_lead_sources.sql',
    '20261231131500_erp_parent_national.sql','20261231131600_erp_parent_national_search.sql']) {
    await db.raw(readFileSync('supabase/migrations/'+file,'utf8'));
  }
  await db.raw(`insert into private.erp_parent_national
    (ref,name,insured,pension,region,city,industry,review,representative,phone,postal,address,source_address,history,caution,participation,employment,verification,old_no,insurance_no,national_no,batch,round_no)
    values ('E1','가상가공',130,110,'경남','창원시','제조업','','','','','','','','','','','','','1','','신규',''),
    ('P2','가상유통',null,120,'서울','','','','','','','','','','','','','','','','2','','')`);
  await assert.rejects(list({}, {actor:WORKER}), /ERP_FORBIDDEN/);
  await assert.rejects(add('E1',{actor:WORKER}), /ERP_FORBIDDEN/);
  assert.equal((await list()).total,2);
  assert.equal((await list({region:'near',batch:'mail',q:'창원'})).total,1);
  assert.equal((await list({source:'P'})).items[0].ref,'P2');
  assert.equal(await add('E1'),'added');
  assert.equal(await add('E1'),'match');
  assert.equal((await list({state:'match'})).total,1);
  assert.equal(await add('P2'),'added');
  assert.equal((await list({state:'open'})).total,0);
  console.log('ok - 전국 사업장 대조·권한·중복 등록 차단');
} finally { await db.close(); }
