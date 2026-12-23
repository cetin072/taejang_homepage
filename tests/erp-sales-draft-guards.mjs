// Local UI regression tests. The fixture records writes in memory only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createERPBrowserServer} from './helpers/erp-sales-browser-server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');

const party={id:'p1',name:'합성 거래처',relationships:['customer','supplier'],active:true};
const item={id:'i1',name:'합성 상품',unit:'개',kind:'product',active:true,tax_class:'taxable',base_price:10000};
const sale={id:'s1',kind:'product',status:'draft',party_id:party.id,party_name:party.name,supplier_id:party.id,
 sales_date:'2026-10-01',shipping_status:'preparing',total_amount:11000,revision:1,
 lines:[{item_id:item.id,unit_price:10000,quantity:1,tax_class:'taxable',tax_amount:1000}]};
const state={canWrite:true,canConfirm:true,parties:[party],items:[item],agents:[],assignments:[],contracts:[]};
const writes=[];
let automation=false;
const fixtureDb={
 stop(){},
 rpc(name,params){
  if(name.endsWith('_ready'))return automation&&name==='erp_sales_product_automation_ready';
  switch(name){
   case 'erp_sales_bootstrap':return state;
   case 'erp_sales_list':return {items:[sale],total:1,limit:100};
   case 'erp_sales_get':return sale;
   case 'erp_sales_shipping':
    writes.push(params.p_status);
    sale.shippingCurrent=params.p_status;
    return sale;
   case 'erp_sales_suggest_item_code':return 'SYN-001';
   case 'erp_sales_quote_price':return {supply:10000,tax:1000,total:11000};
   case 'erp_sales_save_master':{
    writes.push(params.p_kind);
    const saved={id:'new-'+params.p_kind,...params.p_data};
    if(params.p_kind==='party')state.parties.push(saved);
    return saved;
   }
   default:throw Error(name);
  }
 }
};
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
const app=await createERPBrowserServer({fixtureDb});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(4000);
 const field=name=>page.locator('.erp-editor [name="'+name+'"]');
 const click=async name=>{
  await page.getByRole('button',{name,exact:true}).click();
  await page.locator('.erp-sales:not([aria-busy])').waitFor();
 };
 const dirty=()=>page.evaluate(()=>window.TaejangErpSales.hasUnsavedChanges());
 const unloadBlocked=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
 const accept=()=>page.once('dialog',d=>d.accept());
 const dismiss=()=>page.once('dialog',d=>d.dismiss());
 await page.goto(app.url);
 await click('상세');
 await field('unit_price_1').fill('12345');
 await field('next_shipping').selectOption('shipped');
 await click('배송 상태 저장');
 assert.deepEqual(writes,[]);
 assert.equal(await field('unit_price_1').inputValue(),'12345');
 assert.equal(await dirty(),true);
 assert.match(await page.locator('dialog .message.error').innerText(),/매출.*먼저 저장/);
 assert.equal(await field('next_shipping').inputValue(),'shipped');
 dismiss();await page.keyboard.press('Escape');
 assert.equal(await field('unit_price_1').inputValue(),'12345');
 accept();await page.keyboard.press('Escape');
 await click('상세');
 await field('next_shipping').selectOption('shipped');
 await click('배송 상태 저장');
 assert.deepEqual(writes,['shipped']);
 assert.equal(await field('next_shipping').inputValue(),'shipped');
 assert.equal(await dirty(),false);
 await page.keyboard.press('Escape');
 automation=true;
 await page.reload();
 await page.locator('#erp-tab-items').click();
 await click('품목·서비스 등록');
 accept();await click('공급처 신규 등록');
 assert.equal(await dirty(),false);
 await page.keyboard.press('Escape');
 assert.equal(await dirty(),false);
 await field('name').fill('보관 상품');
 await field('unit').selectOption('개');
 await field('base_price').fill('10000');
 await field('tax_class').selectOption('taxable');
 await field('purchase_price').fill('7000');
 accept();await click('공급처 신규 등록');
 assert.equal(await dirty(),true);
 assert.equal(await unloadBlocked(),true);
 const backPrompt=page.waitForEvent('dialog');
 await page.evaluate(()=>{
  const current=location.href;
  history.replaceState({},'','?view=dashboard');
  history.pushState({},'',current);
  history.back();
 });
 const prompt=await backPrompt;
 assert.match(prompt.message(),/저장하지 않은/);
 await prompt.dismiss();
 await page.waitForURL(app.url);
 assert.equal(await field('name').inputValue(),'');
 await page.keyboard.press('Escape');
 assert.equal(await field('name').inputValue(),'보관 상품');
 assert.equal(await dirty(),true);
 accept();await click('공급처 신규 등록');
 await field('name').fill('임시 공급처');
 dismiss();await click('상품 입력으로 돌아가기');
 assert.equal(await field('name').inputValue(),'임시 공급처');
 accept();await click('상품 입력으로 돌아가기');
 assert.equal(await field('purchase_price').inputValue(),'7000');
 accept();await click('공급처 신규 등록');
 await field('name').fill('합성 공급처');
 await field('business_number').fill('1231231231');
 await page.evaluate(()=>window.fixtureFailNext=true);
 await click('저장');
 await page.locator('dialog .message.error').waitFor();
 assert.equal(await field('name').inputValue(),'합성 공급처');
 assert.equal(await unloadBlocked(),true);
 await click('저장');
 assert.equal(await field('name').inputValue(),'보관 상품');
 assert.equal(await field('default_supplier_id').inputValue(),'new-party');
 assert.equal(await dirty(),true);
 await click('저장');
 assert.equal(await dirty(),false);
 assert.equal(await unloadBlocked(),false);
 assert.deepEqual(writes,['shipped','party','item']);
 assert.deepEqual(await page.evaluate(()=>window.fixtureErrors),[]);
 console.log('PASS: draft shipping guard, retained product navigation, cancel, supplier and item saves');
}finally{await browser.close();await app.close();}
