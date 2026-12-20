import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { chromium, expect } from 'playwright/test';

const output = process.env.LOGISTICS_STORAGE_OUTPUT || '/tmp/taejang-logistics-storage';
await mkdir(output, { recursive:true });
const executablePath = process.env.CHROME_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const browser = await chromium.launch({ args:['--no-sandbox'], ...(executablePath ? { executablePath } : { channel:'chrome' }) });
const html = `<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/staff/assets/staff.css">
<link rel="stylesheet" href="/app/assets/dashboard-shell.css">
<main id="dashboard-main"></main><script type="module">
import '/app/assets/logistics-core.js';
const core = TaejangLogisticsCore;
const items = new Map();
const applied = new Map();
window.requests = [];
window.missingStorage = true;
window.readFail = false;
window.lostResponse = true;
window.role = 'department_lead';
window.TaejangApp = {
 getAccessContext:()=>({id:'fixture',account_status:'active'}),
 getActualRoles:()=>[role],
 getEffectiveRoles:()=>[role],
 async rpc(name,args) {
  if(name==='get_logistics_workspace')return {
   customers:[{id:'fixture-customer',name:'가상 고객 A',balance:0}],
   settings:{data:core.DEFAULTS,revision:1},entries:[],quotes:[],quoteCount:0,entryCount:0
  };
  if(name==='get_logistics_storage'){
   if(missingStorage)throw Object.assign(Error('missing RPC'),{code:'PGRST202',status:404});
   if(readFail)throw Error('read failed');
   return {items:[...items.values()].filter(item=>Boolean(item.released_at)===args.p_released),more:false};
  }
  if(name!=='mutate_logistics_storage')throw Error('Unexpected RPC: '+name);
  const {p_request_id:request,p_action:action,p_payload:p}=args;
  requests.push({request,action,p});
  if(applied.has(request))return applied.get(request);
  const id=p.id||request;
  const previous=items.get(id);
  const revision=(previous?.revision||0)+1;
  if(action==='storage.save'){
   items.set(id,{id,revision,customer_id:p.customerId,customer_name:'가상 고객 A',item_name:p.itemName,
    quantity:Number(p.quantity),shelf:p.shelf,started_on:p.startedOn,expected_on:p.expectedOn,note:p.note});
  }else if(action==='storage.release'){
   items.set(id,{...previous,revision,released_at:'2026-12-02T05:30:00Z'});
  }else throw Error('Unknown storage action');
  const result={id,revision};
  applied.set(request,result);
  if(lostResponse){window.lostResponse=false;throw Error('response lost after commit');}
  return result;
 }
};
await import('/app/assets/logistics.js');
await TaejangLogistics.open();
</script></html>`;
const assets = new Set([
 '/staff/assets/staff.css','/app/assets/dashboard-shell.css','/app/assets/logistics.js',
 '/app/assets/logistics-site.mjs','/app/assets/erp-pdf.mjs','/app/assets/logistics-core.js','/app/assets/logistics.css'
]);

try{
 for(const width of [1440,390,320]){
  const page=await browser.newPage({viewport:{width,height:900}});
  let confirmRelease=false;
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>confirmRelease?dialog.accept():dialog.dismiss());
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='https://fixture.test')return route.abort();
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
   if(!assets.has(url.pathname))return route.abort();
   return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:readFileSync('.'+url.pathname,'utf8')});
  });
  await page.goto('https://fixture.test/');
  const tab=page.getByRole('tab',{name:'보관 관리'});
  const status=page.getByRole('status');
  await expect(page.getByRole('heading',{name:'물류 견적서'})).toBeVisible();
  await tab.click();
  await expect(status).toContainText('물류 데이터 준비 전');
  await page.getByRole('tab',{name:'견적 작성'}).click();
  await expect(page.getByRole('heading',{name:'물류 견적서'})).toBeVisible();
  await page.evaluate(()=>missingStorage=false);
  await tab.click();
  await expect(page.getByText('보관 중인 물품이 없습니다.')).toBeVisible();
  await page.getByRole('button',{name:'+ 보관 등록',exact:true}).click();
  await expect(page.getByRole('button',{name:'보관 중',exact:true})).toHaveCount(0);
  const customer=page.getByLabel('고객',{exact:true});
  const itemName=page.getByLabel('상품명',{exact:true});
  const start=page.getByLabel('보관 시작일',{exact:true});
  const expected=page.getByLabel('보관 종료 예정일 (선택)',{exact:true});
  await expect(customer).toBeFocused();
  await expect(start).toHaveValue(await page.evaluate(()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date())));
  await expect(expected).toHaveValue('');
  await customer.selectOption('fixture-customer');
  await itemName.fill('테스트 운반 가방');
  await page.getByLabel('수량',{exact:true}).fill('2');
  await page.getByLabel('선반 위치',{exact:true}).fill('A-02');
  await expect.poll(()=>page.evaluate(()=>TaejangLogistics.hasUnsavedChanges())).toBe(true);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await expect(itemName).toHaveValue('테스트 운반 가방');
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await expect(status).toContainText('입력은 보존했습니다.');
  await expect(itemName).toHaveValue('테스트 운반 가방');
  await expect(itemName).toBeDisabled();
  await page.getByRole('button',{name:'저장 결과 확인 / 같은 요청 재시도'}).click();
  await expect(status).toHaveText('저장했습니다.');
  const card=page.getByRole('article').filter({hasText:'테스트 운반 가방'});
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('가상 고객 A · 2개');
  await expect(card).toContainText('선반 위치 · A-02');
  const writes=await page.evaluate(()=>requests);
  assert.equal(writes.length,2);
  assert.equal(writes[0].request,writes[1].request);
  assert.equal(writes[0].p.expectedOn,'');
  await card.getByRole('button',{name:'수정',exact:true}).click();
  await expect(card).toHaveCount(0);
  await page.getByLabel('선반 위치',{exact:true}).fill('미저장');
  await page.getByRole('button',{name:'취소',exact:true}).click();
  await expect(page.getByLabel('선반 위치',{exact:true})).toHaveValue('미저장');
  confirmRelease=true;
  await page.getByRole('button',{name:'취소',exact:true}).click();
  confirmRelease=false;
  await expect(card).toContainText('선반 위치 · A-02');
  await expect(itemName).toHaveCount(0);
  await card.getByRole('button',{name:'수정',exact:true}).click();
  await page.getByLabel('선반 위치',{exact:true}).fill('B-03');
  const planned=await start.inputValue();
  await expected.fill(planned);
  await page.getByLabel('메모 (선택)',{exact:true}).fill('출고 전 담당자 확인');
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await expect(card).toContainText('선반 위치 · B-03');
  await expect(card).toContainText('보관 종료 예정일 · '+planned);
  await expect(card).toContainText('출고 전 담당자 확인');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'storage stays within viewport');
  await page.screenshot({path:`${output}/storage-${width}.png`,fullPage:true});
  await page.evaluate(()=>readFail=true);
  await page.getByRole('button',{name:'출고 완료',exact:true}).click();
  await expect(status).toContainText('처리 결과를 확인하지 못했습니다.');
  await expect(card).toBeVisible();
  await page.evaluate(()=>readFail=false);
  await card.getByRole('button',{name:'출고 처리'}).click();
  await expect(card).toBeVisible();
  confirmRelease=true;
  await card.getByRole('button',{name:'출고 처리'}).click();
  await expect(status).toHaveText('출고를 완료했습니다.');
  await expect(page.getByText('보관 중인 물품이 없습니다.')).toBeVisible();
  await page.getByRole('button',{name:'출고 완료',exact:true}).click();
  await expect(card).toContainText('출고일');
  await expect(card.getByRole('button',{name:'출고 처리'})).toHaveCount(0);
  assert.deepEqual(await page.evaluate(()=>requests.map(request=>request.action)),['storage.save','storage.save','storage.save','storage.release']);
  await page.evaluate(()=>{role='general_worker';document.dispatchEvent(new Event('taejang-capabilities-changed'));});
  await expect(page.getByText('이 메뉴를 사용할 권한이 없습니다.')).toBeVisible();
  await expect(card).toHaveCount(0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(`PASS ${width}px storage: registration, preserved input, retry, edit, release, read failure, role loss`);
 }
}finally{await browser.close();}
