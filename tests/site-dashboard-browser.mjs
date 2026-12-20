import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
try{
 for(const width of [360,1280]){
  const page=await browser.newPage({viewport:{width,height:850}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  const names=['바로계산','바로대비','바로물류','BoothFig','초코팡팡'];
  const now=new Date().toISOString();
  const data={checkedAt:now,owner:true,canRefresh:true,reviews:[],sites:names.map((name,i)=>({
    id:['barogyesan','barodaebi','baromulryu','boothfig','tistory'][i],name,home:'https://example.test/',
    repo:i<4?'fixture':null,sourceAt:i<4?now:null,health:{status:'정상',ms:274,detail:'HTTP 200'},sitemap:{status:'정상',count:12},ads:{txt:'일치',tag:true,enabled:false,script:false},
    run:{status:'완료',at:now},latest:{title:['여행 경비 정산 방법','정전 시 손전등 준비','쇼핑몰 포장비 계산','Craft fair inventory','휴일 택배 확인'][i],url:'https://example.test/guide/',at:now.slice(0,10)},
    next:i<3?{title:'예약 원고',at:now}:null,stock:i===4?null:4,
    alerts:i===2?['발행 지연']:[],publication:{status:i===2?'발행 지연':'완료',detail:'테스트 기록'}
  }))};
  await page.route('**/*',async r=>{
    const p=new URL(r.request().url()).pathname;
    if(p==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><main></main></html>'});
    if(p==='/functions/v1/site-dashboard'){
      const action=r.request().postDataJSON().action;
      if(action==='refresh'){
        data.sites[0].health={status:'실패',ms:873,detail:'HTTP 503'};
        data.sites[0].healthAt=new Date(Date.now()+60000).toISOString();
        return r.fulfill({json:{saved:true}});
      }
      return r.fulfill({json:action==='history'?{history:[data]}:data});
    }
    if(['/site-dashboard.mjs','/site-dashboard.css','/platform-navigation-registry.js'].includes(p))
      return r.fulfill({contentType:p.endsWith('css')?'text/css':'text/javascript',body:await readFile(new URL('../app/assets'+p,import.meta.url))});
    return r.abort();
  });
  await page.goto('https://example.test/');
  await page.addScriptTag({url:'/platform-navigation-registry.js'});
  await page.evaluate(async()=>{
    const registry=window.TaejangPlatformNavigationRegistry;
    const app=window.TaejangApp={getContext:()=>({can_view_sites:true}),getSession:()=>({user:{id:'fixture'},access_token:'test'}),
      getConfig:()=>({url:location.origin,publishableKey:'fixture'}),
      rpc:async(_,args)=>({owner:true,reviews:[{site:args.p_site,kind:args.p_action,value:args.p_value,checked_at:new Date().toISOString(),reviewer_name:'확인 담당'}]})};
    if(registry.availableToAccount(registry.byKey('strategy.sites'),{})||!registry.availableToAccount(registry.byKey('strategy.sites'),app))throw Error('access');
    const mod=await import('/site-dashboard.mjs');
    await mod.mount(document.querySelector('main'),app);
  });
  const btn=name=>page.getByRole('button',{name,exact:true});
  assert.equal(await page.locator('.sw-row').count(),5);
  await page.locator('.sw-tasks button').filter({hasText:'바로물류'}).click();
  assert.equal(await page.locator('.sw-row[open]').getAttribute('data-site'),'baromulryu');
  await btn('확인 필요만 보기').click();assert.equal(await page.locator('.sw-row').count(),2);
  await btn('전체 보기').click();
  await page.locator('.sw-tasks button').filter({hasText:'초코팡팡'}).click();
  assert.equal(await page.getByRole('link',{name:/티스토리 글 관리/}).getAttribute('href'),'https://chocoff.tistory.com/manage/posts/');
  assert.equal(await page.getByRole('link',{name:/정기 점검 실행 내역/}).count(),1);
  assert.equal(await page.locator('a[href$="scheduled-publish.yml"]').count(),3);
  await btn('접속 상태 점검').click();
  await page.getByText(/접속 상태 갱신 완료/).waitFor();
  await page.getByText(/실패 · 873ms · /).waitFor();
  await page.locator('.sw-row>summary').first().click();
  await page.locator('.sw-row[open] select').first().selectOption('승인');
  await page.locator('.sw-row[open] button').first().click();
  await page.getByText(/저장했습니다/).waitFor();
  await btn('이전 점검 이력').click();await page.locator('.sw-row').nth(5).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.SITE_QA_DIR)await page.screenshot({path:process.env.SITE_QA_DIR+'/'+width+'.png',fullPage:true});
  data.owner=false;
  await btn('저장값 다시 보기').click();
  await btn('접속 상태 점검').waitFor({state:'hidden'});
  assert.equal(await btn('확인 기록 저장').count(),0);
  assert.equal(await page.locator('a[href*="manage/posts"],a[href*="actions/workflows/"],a[href*="knowledge-drafts"]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS',width);
  await page.close();
 }
}finally{await browser.close()}
