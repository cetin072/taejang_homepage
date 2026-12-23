import {chromium} from 'playwright';
import {createParentDatabase,applyParentCrm} from './helpers/erp-parent-pipeline-db.mjs';
import {readFileSync as read} from 'node:fs';

import assert from 'node:assert/strict';
const db=await createParentDatabase();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
await applyParentCrm(db);
await db.raw(read('supabase/migrations/20261222150038_erp_parent_materials.sql','utf8'));
await db.raw(read('supabase/migrations/20261223053000_erp_parent_activity_results.sql','utf8'));
for(const width of [1366,390,320]){
 const page=await browser.newPage({viewport:{width,height:830}});
 page.setDefaultTimeout(3500);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('invoke',(n,p)=>db.rpc(n,p));
 await page.route('**/*',r=>{
 const path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><main></main><script type=module>window.TaejangApp={rpc:window.invoke};import {mountParentPipeline} from "/app/assets/erp-parent-pipeline.mjs";await mountParentPipeline(document.querySelector("main"))</script>'});
 if(!/^\/app\/assets\/erp-parent-[a-z-]+\.(mjs|css)$/.test(path))return r.abort();
 return r.fulfill({contentType:path.endsWith('.css')?'text/css':'text/javascript',body:read('.'+path)});
 });
 await page.goto('http://localhost/');
 const dialog=page.locator('dialog');
 const checkWidth=async()=>assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().width<=innerWidth));
 await page.getByText('회사 추가',{exact:true}).click();
 await checkWidth();
 const save=dialog.locator('button[type=submit]');
 await save.click();
 assert.equal(await dialog.locator('[name=name]').evaluate(el=>el.validity.valueMissing),true);
 for(const [key,value] of Object.entries({name:'Sample'+width,owner:'Manager',referrer:'Advisor',reward_candidate:'Advisor'}))
   await dialog.locator('[name='+key+']').fill(value);
 await save.click();
 await dialog.waitFor({state:'detached'});
 const id=(await db.rpc('erp_sales_parent_list')).items.find(i=>i.name==='Sample'+width).id;
 await page.getByText('활동 기록',{exact:true}).first().click();
 await page.locator('[name=company]').selectOption(id);
 await checkWidth();
 await page.locator('[name=kind]').selectOption('report');
 assert.ok(await page.locator('[name=outcome]').isDisabled());
 await page.locator('[name=kind]').selectOption('contact');
 await page.locator('[name=outcome]').selectOption('meeting_received');
 await dialog.getByText('진행표 · 접촉·자료 확인, 협의 진행').waitFor();
 await checkWidth();
 await page.locator('[name=salesperson]').fill('Visitor');
 await page.locator('[name=note]').fill('Received, meeting scheduled');
 await page.locator('[name=channel][value=phone]').check({force:true});
 await page.getByText('기록 저장',{exact:true}).click();
 await page.locator('[name=outcome]').waitFor({state:'detached'});
 const row=page.locator('.ppl-who').filter({hasText:'Sample'+width}).locator('..');
 await row.waitFor();
 assert.equal(await row.locator('.is-confirmed').count(),2);
 assert.equal(await row.locator('.is-progress').count(),1);
 const detail=await db.rpc('erp_sales_parent_detail',{p_id:id});
 assert.equal(detail.activities.length,1);
 assert.equal(detail.prospect.reward_candidate,'Advisor');

 await page.locator('.ppl-pane-tab').filter({hasText:'활동'}).click();
 await page.getByText('정보 수정',{exact:true}).first().click();
 await checkWidth();
 await page.locator('[name=reward_candidate]').fill('Another');
 page.once('dialog',d=>d.dismiss());
 await dialog.getByText('닫기').click();
 assert.equal(await dialog.locator('[name=reward_candidate]').inputValue(),'Another');
 await page.locator('.ppl-form-actions button[type=submit]').click();
 await page.locator('[name=reward_candidate]').waitFor({state:'detached'});
 const edited=await db.rpc('erp_sales_parent_detail',{p_id:id});
 assert.equal(edited.prospect.reward_candidate,'Another');
 assert.equal(edited.prospect.owner,'Manager');
 assert.equal(edited.prospect.referrer,'Advisor');
 assert.equal(edited.activities[0].salesperson,'Visitor');
 await page.reload();
 await row.click();
 await page.locator('.ppl-pane-tab').filter({hasText:'활동'}).click();
 await page.getByText('정보 수정',{exact:true}).first().click();
 assert.equal(await dialog.locator('[name=reward_candidate]').inputValue(),'Another');
 await dialog.locator('[name=owner]').fill('Discard');
 page.once('dialog',d=>d.accept());
 await dialog.getByText('닫기').click();
 await dialog.waitFor({state:'detached'});
 assert.equal((await db.rpc('erp_sales_parent_detail',{p_id:id})).prospect.owner,'Manager');
 assert.deepEqual(errors,[]);
 console.log('PASS',width);
 await page.close();
}
}finally{await browser.close();await db.close()}
