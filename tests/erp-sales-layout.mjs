import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createERPBrowserServer} from './helpers/erp-sales-browser-server.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const output=process.env.ERP_QA_OUTPUT||'admin-ui-qa-artifacts/erp-sales-layout';
await mkdir(output,{recursive:true});
const party={id:'p1',revision:1,name:'가상나 주식회사',kind:'company',business_number:'1111111111',active:true,relationships:['customer','supplier','sales_contact']};
const item={id:'i1',code:'A101',name:'합성 상품',kind:'product',unit:'개',active:true,base_price:10000,inventory_managed:true};
const sale={id:'s1',party_name:party.name,sales_date:'2026-10-01',status:'confirmed',kind:'product',total_amount:10000,effective_total:10000};
const list=row=>({items:[row],total:1,limit:100});
const state={canWrite:true,canConfirm:true,parties:[party,{...party,id:'p2',name:'긴거래처명'.repeat(8),active:false}],agents:[{id:'a1',name:'합성 영업자',phone:'010-0000-0000',active:true}],assignments:[],items:[item],contracts:[]};
let saves=0;
const fixtureDb={
 stop(){},
 rpc(name,params){
  if(name.endsWith('_ready'))return !name.includes('automation');
  switch(name){
   case 'erp_sales_bootstrap':return state;
   case 'erp_sales_save_master':
    assert.equal(params.p_id,party.id);assert.equal(params.p_revision,party.revision);
    saves++;Object.assign(party,params.p_data);return party;
   case 'erp_sales_list':return list(sale);
   case 'erp_sales_list_receivables':return {...list({...sale,balance:10000,received:0}),total_balance:10000};
   case 'erp_sales_list_pending_payouts':return {...list({...sale,payee_name:'가상 공급처',due_on:'2026-11-01',cash_amount:5000,amount:5000}),total_cash:5000};
   case 'erp_sales_list_pending_adjustments':return list({...sale,requested_on:'2026-10-01',kind:'return_goods',reason:'합성 반품'});
   case 'erp_sales_list_pending_followups':return {total:0,items:[]};
   case 'erp_sales_list_purchases':return {...list({...sale,purchased_on:'2026-10-01',supplier:party.name,purchase_kind:'purchase',method:'transfer',item:item.name}),total_amount:10000};
   case 'erp_sales_get_stock':return {balances:[{...item,quantity:3},{...item,id:'i2',code:'B-SALT',name:'브라우저 소금',unit:'포',quantity:0}],movements:[{...item,moved_on:'2026-10-01',quantity:3,reason:'합성 입고'}]};
   case 'erp_sales_list_gift_dispatches':return [{sent_on:'2026-10-01',recipient:'합성 수령인',lines:[{...item,quantity:1}]}];
   case 'erp_sales_get_month_close':return {events:[],closed:false};
   default:throw Error(name);
  }
 }
};
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
const app=await createERPBrowserServer({fixtureDb});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(5000);
 await page.goto(app.url);
 const ready=()=>page.locator('.erp-sales:not([aria-busy]) .erp-body > *').first().waitFor();
 await ready();
 const tabs=await page.locator('.erp-tabs button').evaluateAll(nodes=>nodes.map(node=>node.id));
 assert.equal(tabs.length,10);
 for(const width of [1440,390,320]){
  await page.setViewportSize({width,height:width===320?640:900});
  await page.reload();await ready();
  await page.evaluate(()=>document.fonts.ready);
  for(const id of tabs){
   await page.locator('#'+id).click();await ready();
   assert.equal(await page.locator('.erp-sales .error:visible').count(),0,id);
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:output+'/'+id+'-'+width+'.png',fullPage:true});
   const overflow=await page.locator('html,.erp-sales,.erp-body,.erp-table-wrap,.erp-body td,.erp-tabs button').evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.tagName,n.className,n.clientWidth,n.scrollWidth]));
   assert.deepEqual(overflow,[],id+' '+width);
   const records=page.locator('.erp-records tbody td:visible');
   for(const cell of await records.all()){
    const value=await cell.evaluate(n=>n.lastChild?.nodeType===Node.TEXT_NODE?n.textContent.trim():'');
    if(value)assert.ok(await cell.and(page.getByRole('cell',{name:value,exact:true})).count(),id+' '+width+' '+value);
   }
   if(id==='erp-tab-stock'){
    const stock=page.getByRole('table').filter({has:page.getByRole('columnheader',{name:'현재고',exact:true})});
    const row=stock.getByRole('row').filter({has:page.getByRole('cell',{name:'B-SALT',exact:true})});
    const quantity=row.getByRole('cell',{name:'0 포',exact:true});
    await quantity.waitFor();
    const label=quantity.locator('.erp-cell-label[aria-hidden=true]');
    assert.equal(await label.evaluate(n=>getComputedStyle(n,'::before').content),width===1440?'none':'"현재고"');
   }
   if(id==='erp-tab-parties'){
    const selected=await page.locator('.erp-tabs [aria-selected=true],.erp-party-views [aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>{
     const style=getComputedStyle(n);
     return [style.backgroundColor,style.color,style.boxShadow];
    }));
    assert.equal(selected.length,2);
    for(const [background,color] of selected){
     assert.equal(background,'rgb(233, 240, 251)');
     assert.equal(color,'rgb(31, 67, 122)');
    }
    assert.match(selected[0][2],/inset/);
    const row=page.locator('.erp-body tbody tr').first();
    assert.deepEqual(await row.locator('td').allTextContents(),[party.name,'기업','고객 · 공급처 · 영업 관계','활성','수정']);
    const edit=row.getByRole('button');
    for(const node of [row.locator('td').first(),edit]){
     const box=await node.boundingBox();
     assert.ok(box.x>=0&&box.x+box.width<=width&&box.y+box.height<=(width===320?640:900),JSON.stringify(box));
    }
    assert.equal(await row.evaluate(n=>getComputedStyle(n).display),width===1440?'table-row':'grid');
   }
  }
 }
 await page.locator('#erp-tab-parties').click();
 const picker=page.getByRole('button',{name:'전체 거래처',exact:true});
 await picker.press('Enter');
 const focused=node=>node.evaluate(n=>n===document.activeElement);
 assert.ok(await focused(picker));
 const edit=page.locator('[data-master-id="p1"]');
 await edit.press('Enter');
 const input=page.locator('dialog [name=name]');
 await input.fill('가상 변경');
 page.once('dialog',d=>d.dismiss());
 await page.keyboard.press('Escape');
 assert.equal(await input.inputValue(),'가상 변경');
 page.once('dialog',d=>d.accept());
 await page.keyboard.press('Escape');
 assert.ok(await focused(edit));assert.equal(saves,0);
 await edit.press('Enter');
 await input.fill('합성 저장');
 await page.evaluate(()=>window.fixtureFailNext=true);
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await page.locator('dialog .message.error').waitFor();
 assert.equal(await input.inputValue(),'합성 저장');assert.equal(saves,0);
 await page.screenshot({path:output+'/party-error-320.png',fullPage:true});
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await page.locator('dialog[open]').waitFor({state:'hidden'});
 assert.equal(saves,1);assert.ok(await focused(edit));
 assert.equal(await page.locator('.erp-body tbody td').first().textContent(),'합성 저장');
 assert.deepEqual(await page.evaluate(()=>window.fixtureErrors),[]);
 state.canWrite=false;
 await page.reload();await ready();
 await page.locator('#erp-tab-parties').click();
 assert.equal(await edit.textContent(),'보기');
 assert.equal(await page.getByRole('button',{name:'고객 등록'}).count(),0);
 await edit.click();
 assert.ok(await input.isDisabled());
 assert.equal(await page.locator('dialog button[type=submit]').count(),0);
 await page.keyboard.press('Escape');
 assert.ok(await focused(edit));
 console.log('PASS: 10 tabs × 3 widths, party fields, keyboard, discard and save');
}finally{await browser.close();await app.close();}
