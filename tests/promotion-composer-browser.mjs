import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile,writeFile,mkdtemp,mkdir,rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve('.'), preview=process.env.PREVIEW_URL?.replace(/\/$/,'');
const photoFixture=await readFile('images/og-taejang.png');
const mediaBase='https://promotion-fixture.supabase.co/storage/v1/object/public/promotion-media';
if(preview)assert.equal(new URL(preview).protocol,'https:');
const dir=await mkdtemp(path.join(os.tmpdir(),'promotion-composer-'));
const output=process.env.PROMOTION_QA_OUTPUT||path.join(os.tmpdir(),'promotion-composer-qa');await mkdir(output,{recursive:true});
let html=await readFile('tests/browser/promotion-authoring-upload-gate.html','utf8');
html=html.replace('<head>',`<head><base href="${pathToFileURL(path.join(root,'tests/browser/')).href}"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="../../staff/assets/staff.css"><link rel="stylesheet" href="../../app/assets/dashboard-shell.css"><link rel="stylesheet" href="../../assets/css/promotion-document.css">`);
if(preview)html=html.replaceAll('src="../../app/assets/',`src="${preview}/app/assets/`).replaceAll('href="../../app/assets/',`href="${preview}/app/assets/`).replaceAll('href="../../staff/assets/',`href="${preview}/staff/assets/`).replaceAll('href="../../assets/css/',`href="${preview}/assets/css/`);
await writeFile(path.join(dir,'gate.html'),html);
const browser=await chromium.launch({headless:true,args:['--allow-file-access-from-files'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
try{
 for(const width of [320,390,768,1440]){
  const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(origin=>{window.promotionFixtureStorageUrl=origin;},new URL(mediaBase).origin);
  await page.route('https://example.test/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="green"/></svg>'}));
  await page.route('https://promotion-fixture.supabase.co/**',r=>r.fulfill({contentType:'image/png',body:photoFixture}));
  await page.goto(pathToFileURL(path.join(dir,'gate.html')).href);
  await page.waitForFunction(()=>document.querySelector('#result').textContent.includes('_GATE_'),null,{timeout:20000});
  assert.equal(await page.locator('#result').innerText(),'PROMOTION_AUTHORING_UPLOAD_GATE_PASS');
  await page.evaluate(()=>{
   window.testRole='promotion_staff';window.testItems=[];window.testFailSave=false;window.testFailSubmit=false;window.testCalls=[];window.testAlerts=[];
   window.alert=m=>testAlerts.push(m);const original=TaejangApp.rpc;
   TaejangApp.getRoute=()=>testRole;
   TaejangApp.getActualRoles=()=>[testRole];
   TaejangApp.can=c=>c==='promotion.edit_any_unpublished'?testRole==='operations_manager':['promotion.write','promotion.edit_own','promotion.review_lead','promotion.queue_publication'].includes(c);
   TaejangApp.rpc=async(name,args)=>{testCalls.push({name,args:structuredClone(args)});
    if(name==='get_my_promotion_workspace')return {role:testRole,my_items:testItems,review_items:window.testReviewItem?[window.testReviewItem]:[],publication_items:[]};
    if(name==='get_promotion_review_detail' && window.testReviewItem)return structuredClone(testReviewItem);
    if(name==='get_promotion_review_handoff')return {comment:'사진을 보충해 주세요.'};
    if(name==='lead_replace_promotion_revision'){
     if(window.testFailReviewSave)throw Error('수정본 저장 실패 검사');
     testItems=[{...testReviewItem,summary:args.p_summary,public_body:args.p_public_body,public_media:args.p_public_media,hero_image_url:args.p_hero_image_url}];
     window.testReviewItem=null;
     return {ok:true,next_stage:'operations'};
    }
    if(name==='save_promotion_draft'||name==='save_operations_promotion_draft'){if(testFailSave)throw Error('SYNTHETIC_SAVE_FAILED');return original('save_promotion_draft',args);}
    if(name==='submit_promotion_revision'){if(testFailSubmit)throw Error('SYNTHETIC_SUBMIT_FAILED');}
    if(name==='publish_promotion_lead_owned_draft')return {ok:true,lifecycle:args.p_scheduled_for?'scheduled':'published'};
    if(name==='publish_official_blog_link'){
     if(window.testFailBlogPublication)throw Error('PROMOTION_BLOG_DUPLICATE');
     return {ok:true,lifecycle:'published'};
    }
    return original(name,args);
   };state.externalUnauthorizedOnce=false;state.uploadFailureStatus=null;
  });
  for(const name of ['official-channel-config.js','issue-181-promotion-live-ux.js','issue-187-promotion-live-qa.js'])await page.addScriptTag({url:preview?`${preview}/app/assets/${name}`:pathToFileURL(path.join(root,'app/assets',name)).href});
  await page.evaluate(async()=>{await TaejangPromotionWorkspaceV2Api.openPromotion('write');document.dispatchEvent(new Event('taejang-app-ready'));});
  await page.waitForTimeout(300);
  const title=page.locator('.phase-c-board-form label').filter({has:page.locator('span',{hasText:/^제목$/})}).locator('input').first();
  const body=page.locator('.phase-c-board-form textarea');
  await title.fill('<img src=x onerror=alert(1)> 환경정비 활동');await body.fill('첫 문단\n둘째 문단 <script>alert(1)</script>');
  const live=page.locator('[data-composer-preview]');
  assert.match(await live.innerText(),/둘째 문단 <script>/);assert.equal(await live.locator('script').count(),0);
  assert.equal(await page.evaluate(()=>testCalls.filter(c=>c.name.startsWith('save_')).length),0,'preview never saves');
  assert.equal(await page.locator('.phase-c-composer-options select').first().isVisible(),false,'staff kind hidden');
  const order=await page.evaluate(()=>{const f=document.querySelector('.phase-c-board-form'),a=[...f.children];return a.map(n=>n.textContent.slice(0,20));});
  assert.ok(order[0].startsWith('제목')&&order[1].startsWith('본문'),'title and body adjacent');
  const file=page.locator('.phase-c-editor-toolbar input[type=file]');
  await file.setInputFiles([{name:'first.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGNkaGDACpiwCw9WCQBqCACQJ5at+QAAAABJRU5ErkJggg==', 'base64')},{name:'second.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGNkaGDACpiwCw9WCQBqCACQJ5at+QAAAABJRU5ErkJggg==', 'base64')}]);
  await page.waitForFunction(()=>document.querySelectorAll('.phase-c-photo-card').length===2);
  const secondPhotoUrl=await page.locator('.phase-c-photo-card img').nth(1).getAttribute('src');
  await page.locator('.phase-c-photo-card').first().getByRole('button',{name:'뒤로',exact:true}).click();
  const firstPreviewPhoto=live.locator('.phase-c-photo-grid img').first();
  assert.equal(await firstPreviewPhoto.getAttribute('src'),secondPhotoUrl,'preview follows photo order');
  assert.equal(await firstPreviewPhoto.getAttribute('alt'),'본문 사진 1','preview uses a readable label without the upload filename');
  await page.locator('.phase-c-photo-card').first().getByRole('button',{name:'사진 빼기',exact:true}).click();
  assert.equal(await live.locator('.phase-c-photo-grid img').count(),1);
  const link=page.locator('.phase-c-link-tools input[type=url]');await link.fill('https://www.youtube.com/watch?v=fixture');
  await page.locator('[data-issue181-link-source]').selectOption('taejang_youtube');
  const importLink=page.getByRole('button',{name:'링크 정보 가져오기',exact:true});
  // Exercise keyboard activation so scrolling during focus cannot interrupt a pointer click.
  await importLink.press('Enter');
  await page.locator('.phase-c-link-tools [data-metadata-result="success"]').waitFor();
  assert.equal(await title.inputValue(),'<img src=x onerror=alert(1)> 환경정비 활동','typed text survives import');
  assert.equal(await live.locator('h2').innerText(),await title.inputValue(),'preview reflects post-import guard');
  await link.fill('https://www.sisakoreanews.kr/124037');
  await page.locator('[data-issue181-link-source]').selectOption('external');
  await page.evaluate(()=>state.externalMetadataTimeout=true);
  await importLink.press('Enter');
  await page.getByText(/원문 응답 시간이 초과되었습니다.*직접 입력/).waitFor();
  assert.equal(await link.inputValue(),'https://www.sisakoreanews.kr/124037','editor retains the original address after timeout');
  assert.match(await body.inputValue(),/둘째 문단/,'editor preserves the typed introduction after timeout');
  await page.evaluate(()=>state.externalMetadataTimeout=false);
  if(width===390){
   const originalTitle=await title.inputValue(),originalBody=await body.inputValue();
   await page.evaluate(()=>{
    const previous=window.fetch, schedule=window.setTimeout;
    window.pendingImports=[];
    window.fetch=(url,options)=>String(url).includes('/external-content-meta')
     ?new Promise(resolve=>pendingImports.push({resolve,signal:options.signal})):previous(url,options);
    window.setTimeout=(fn,ms,...args)=>{
     if(ms===20000)window.expireImport=fn;
     if(ms===16000)window.expireLegacyGuard=fn;
     return schedule(fn,ms,...args);
    };
    window.restoreImport=()=>{window.fetch=previous;window.setTimeout=schedule;};
   });
   const start=async (url,n)=>{
    await link.fill(url);await page.locator('[data-issue181-link-source]').selectOption('external');
    await importLink.press('Enter');await page.waitForFunction(n=>pendingImports.length===n,n);
   };
   const article='https://m.sisakoreanews.kr/126201';
   await body.fill('');await start(article,1);
   await title.fill('조회 중 수정한 제목');await body.fill('조회 중 입력한 본문');
   await page.evaluate(()=>window.expireLegacyGuard?.());
   assert.equal(await body.inputValue(),'조회 중 입력한 본문');
   await page.evaluate(()=>expireImport());
   await page.getByText(/원문 응답 시간이 초과되었습니다.*직접 입력/).waitFor();
   assert.equal(await title.inputValue(),'조회 중 수정한 제목');
   assert.equal(await body.inputValue(),'조회 중 입력한 본문');
   assert.equal(await page.evaluate(()=>pendingImports[0].signal.aborted),true);
   await start(article,2);await body.fill('새 주소 입력 전 작성');
   await start(article+'?new',3);
   await page.evaluate(()=>{pendingImports[0].resolve(Response.json({title:'시간 초과'}));pendingImports[1].resolve(Response.json({title:'이전 주소'}));});
   assert.equal(await importLink.isDisabled(),true);
   assert.equal(await body.inputValue(),'새 주소 입력 전 작성');
   await title.fill('');
   await page.evaluate(()=>pendingImports[2].resolve(Response.json({title:'새 기사',article_text:'기사 본문'})));
   await page.locator('.phase-c-link-tools [data-metadata-result="success"]').waitFor();
   assert.equal(await title.inputValue(),'','intentional deletion survives import');
   assert.equal(await body.inputValue(),'새 주소 입력 전 작성');
   await body.fill('');await start(article,4);await body.fill('실패 중 새 본문');
   await page.evaluate(()=>pendingImports[3].resolve(Response.json({error:'FETCH_TIMEOUT'},{status:422})));
   await page.locator('.phase-c-link-tools [data-metadata-result="error"]').waitFor();
   assert.equal(await body.inputValue(),'실패 중 새 본문');
   await page.evaluate(()=>restoreImport());await title.fill(originalTitle);await body.fill(originalBody);
  }
  await link.fill('javascript:alert(1)');assert.equal(await live.locator('a[href^="javascript:"]').count(),0);
  await link.fill('https://blog.naver.com/example/1');
  await page.locator('.phase-c-composer-options input[type=date]').fill('2026-10-23');
  await page.locator('.phase-c-composer-options select').nth(1).selectOption('yes');
  await page.evaluate(()=>testFailSave=true);await page.getByRole('button',{name:'임시저장',exact:true}).click();
  assert.equal(await title.inputValue(),'<img src=x onerror=alert(1)> 환경정비 활동');assert.equal(await live.locator('.phase-c-photo-grid img').count(),1);
  await page.evaluate(()=>{testFailSave=false;testFailSubmit=true});await page.getByRole('button',{name:'저장 후 승인 요청',exact:true}).click();await page.waitForTimeout(80);
  const saved=await page.evaluate(()=>testCalls.filter(c=>c.name==='save_promotion_draft').at(-1).args);assert.equal(saved.p_number_or_amount,'yes');assert.equal(saved.p_requested_publish_date,'2026-10-23');
  await page.evaluate(()=>testFailSubmit=false);await page.getByRole('button',{name:'저장 후 승인 요청',exact:true}).click();await page.waitForTimeout(80);
  assert.equal(await page.evaluate(()=>testCalls.filter(c=>c.name==='save_promotion_draft').at(-1).args.p_content_id),'11111111-1111-4111-8111-111111111111','submit retry reuses saved ID');
  // Reuse existing stored draft / returned-revision entry and RPC, not a new editor.
  for(const lifecycle of ['draft','needs_revision']){
   await page.evaluate(async lifecycle=>{testItems=[{content_id:'11111111-1111-4111-8111-111111111111',title:'기존 원고',public_body:'기존 본문',content_type:'homepage_article',lifecycle,public_media:[],requested_publish_date:'2026-10-23'}];await TaejangPromotionWorkspaceV2Api.openPromotion(lifecycle==='draft'?'write':'revision');},lifecycle);
   if(lifecycle==='draft'){await page.getByRole('button',{name:'미리보기',exact:true}).click();assert.equal(await live.locator('.promotion-preview-live').count(),1,'saved preview must not remove live preview');await page.getByRole('button',{name:'미리보기 닫기',exact:true}).click();}
   await page.getByRole('button',{name:lifecycle==='draft'?'열어 수정':'보완해서 새 수정본 만들기',exact:true}).click();await page.waitForTimeout(60);
   assert.match(await live.innerText(),/기존 본문/);assert.equal(await body.inputValue(),'기존 본문');
  }
  // Operations is the reference composer; lead and staff are restricted views.
  // Verify runtime DOM order, live preview and controls rather than only JS markers.
  for(const role of ['operations_manager','promotion_lead']){
   await page.evaluate(async r=>{testRole=r;await TaejangPromotionWorkspaceV2Api.openPromotion('write');document.dispatchEvent(new CustomEvent('taejang-open-promotion-workspace',{detail:{mode:'write'}}));},role);await page.waitForTimeout(300);
   assert.equal(await page.locator('[data-promotion-composer="v2"]').count(),1,'one composer for '+role);
   assert.equal(await page.getByRole('heading',{name:'새 홍보자료 작성',exact:true}).count(),1);
   const layout=await page.evaluate(()=>{
    const composer=document.querySelector('.phase-c-board-composer');
    const children=[...composer.querySelector('.phase-c-board-form').children];
    const labelIndex=name=>children.findIndex(n=>n.tagName==='LABEL'&&n.querySelector(':scope > span')?.textContent===name);
    const classIndex=name=>children.findIndex(n=>n.classList.contains(name));
    return {mode:composer.dataset.composerLayout,title:labelIndex('제목'),body:labelIndex('본문'),
     photo:classIndex('phase-c-editor-shell'),preview:classIndex('phase-c-composer-preview'),
     options:classIndex('phase-c-composer-options'),schedule:classIndex('phase-c-schedule-field'),
     link:classIndex('phase-c-link-tools'),actions:classIndex('quick-links')};
   });
   assert.equal(layout.mode,'writing-first','project operations layout for '+role);
   const sharedOrder=[layout.title,layout.body,layout.photo,layout.preview,layout.options,layout.link,layout.actions];
   assert.ok(sharedOrder.every((index,i)=>index>=0&&(i===0||index>sharedOrder[i-1])),'same title/body/photo/preview/options/link/actions order for '+role);
   if(role==='promotion_lead'){
    assert.equal(await page.locator('.phase-c-reserve .phase-c-schedule-field').count(),1);
    assert.equal(await page.locator('.phase-c-reserve').getByRole('button',{name:'예약 공개'}).count(),1);
   }else assert.ok(layout.options<layout.schedule&&layout.schedule<layout.link,'operations schedule stays grouped with optional settings');
   const beforeWrites=await page.evaluate(()=>testCalls.filter(call=>call.name.startsWith('save_')).length);
   await title.fill(role+' 홍보 글쓰기');await body.fill(role+' 작성 미리보기 확인\n둘째 줄');
   assert.match(await live.innerText(),new RegExp(role+' 작성 미리보기 확인'));
   assert.equal(await page.evaluate(()=>testCalls.filter(call=>call.name.startsWith('save_')).length),beforeWrites,'preview never writes for '+role);
   for(const kind of ['homepage_article','external_content','press_release']){
    await page.locator('.phase-c-composer-options select').first().selectOption(kind);
    assert.ok(await link.isVisible(),'linked source stays available for '+role+': '+kind);
   }
   assert.ok(await page.getByRole('button',{name:role==='promotion_lead'?'저장 후 운영총괄 승인 요청':'운영팀장 검토 요청',exact:true}).isVisible());
   if(role==='promotion_lead'){
    assert.ok(await page.getByRole('region',{name:'유튜브 영상 게시'}).isVisible(),'lead can find YouTube posting above the article composer');
    assert.equal(await page.locator('.phase-c-composer-options').getByText('작성 명의',{exact:true}).count(),0,'lead cannot choose operations byline');
    const publish = page.getByRole('button',{name:'바로 공개',exact:true});
    const schedule = page.getByRole('button',{name:'예약 공개',exact:true});
    assert.equal(await publish.isVisible(),false,'press releases still require review');
    await page.locator('.phase-c-composer-options select').first().selectOption('homepage_article');
    const amounts = page.locator('.phase-c-composer-options select').nth(1);
    await amounts.selectOption('yes');
    assert.equal(await schedule.isVisible(),false,'material amounts still require review');
    await amounts.selectOption('no');
    assert.ok(await publish.isVisible());
    assert.ok(await schedule.isDisabled(),'date required before scheduling');
    await page.locator('.phase-c-schedule-field input').fill('2020-01-01');
    assert.ok(await schedule.isDisabled(),'past date is not schedulable');
    const future = new Date(Date.now()+86400000*30).toISOString().slice(0,10);
    await page.locator('.phase-c-schedule-field input').fill(future);
    const refreshAccess = enabled => page.evaluate(enabled=>{
     window.initialCan ??= TaejangApp.can;
     TaejangApp.can=key=>key==='promotion.queue_publication'?enabled:initialCan(key);
     document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
    },enabled);
    await page.evaluate(()=>{window.oldPublish=[...document.querySelectorAll('.phase-c-board-form button')].find(b=>b.textContent==='바로 공개');});
    await refreshAccess(false);
    assert.equal(await page.getByRole('region',{name:'유튜브 영상 게시'}).isVisible(),false);
    assert.equal(await publish.isVisible(),false,'revoked publication must disappear on an open composer');
    assert.equal(await schedule.isVisible(),false);
    assert.equal(await page.locator('.phase-c-schedule-field').isVisible(),false);
    const writes=await page.evaluate(()=>testCalls.length);
    await page.evaluate(()=>oldPublish.click());
    assert.equal(await page.evaluate(()=>testCalls.length),writes,'stale button cannot send or save the draft');
    assert.ok(await page.getByRole('button',{name:'저장 후 운영총괄 승인 요청'}).isVisible());
    await refreshAccess(true);
    assert.ok(await publish.isVisible(),'restoring permission updates the same composer');
    assert.equal(await title.inputValue(),role+' 홍보 글쓰기');
    assert.equal(await page.locator('.phase-c-schedule-field input').inputValue(),future);
    await page.evaluate(()=>{
     TaejangApp.getActualRoles=()=>['operations_manager'];
     document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
    });
    assert.equal(await schedule.isVisible(),false,'role preview cannot keep an active publish button');
    await page.evaluate(()=>{
     TaejangApp.getActualRoles=()=>[testRole];
     document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
    });
    assert.match(await page.locator('.phase-c-schedule-field small').innerText(),/0시 공개/);
    await page.locator('.phase-c-publish').evaluate(n=>n.scrollIntoView({block:'center'}));
    await page.screenshot({path:path.join(output,'publish-actions-'+width+'.png')});
    await schedule.press('Enter');
    const call = await page.evaluate(()=>testCalls.findLast(entry=>entry.name==='publish_promotion_lead_owned_draft'));
    assert.equal(new Date(call.args.p_scheduled_for).toISOString(),new Date(future+'T00:00:00+09:00').toISOString());
    assert.equal(call.args.p_draft.p_title,role+' 홍보 글쓰기');
    await page.evaluate(async()=>{TaejangApp.getActualRoles=()=>['operations_manager'];await TaejangPromotionWorkspaceV2Api.openPromotion('write');});
    assert.equal(await publish.isVisible(),false,'simulated promotion lead cannot publish an own draft');
    await page.evaluate(async()=>{TaejangApp.getActualRoles=()=>[testRole];await TaejangPromotionWorkspaceV2Api.openPromotion('write');});
    await title.fill('바로 공개 검사'); await body.fill('홈페이지에 직접 작성한 소식');
    const beforeOverview = await page.evaluate(()=>{
     window.TaejangMenuAuthority={allowed:key=>key!=='promotion.publication'};
     return testCalls.filter(c=>c.name==='get_promotion_publication_overview').length;
    });
    await publish.press('Enter');
    await page.getByText('홈페이지에 공개했습니다.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>{
     delete window.TaejangMenuAuthority;
     return testCalls.filter(c=>c.name==='get_promotion_publication_overview').length;
    }),beforeOverview,'a hidden overview must not open after publishing');
    assert.equal(await page.evaluate(()=>testCalls.findLast(entry=>entry.name==='publish_promotion_lead_owned_draft').args.p_scheduled_for),null);
   }else{
    assert.equal(await page.getByRole('region',{name:'유튜브 영상 게시'}).count(),0,'operations role has no direct YouTube panel');
    const byline=page.locator('.phase-c-composer-options select').nth(2);
    assert.ok(await page.locator('.phase-c-schedule-field').isVisible(),'operations schedule input available');
    assert.ok(await page.getByRole('button',{name:'바로 공개',exact:true}).isVisible(),'operations original direct publishing action retained');
    await byline.selectOption('ceo');
    assert.ok(await page.getByRole('button',{name:'대표이사 승인 요청',exact:true}).isVisible(),'CEO review retained');
    assert.equal(await page.getByRole('button',{name:'바로 공개',exact:true}).isVisible(),false,'CEO gate blocks direct publishing');
    assert.equal(await page.locator('.phase-c-schedule-field').isVisible(),false,'CEO schedule input hidden');
    await byline.selectOption('company');
    assert.ok(await page.locator('.phase-c-schedule-field').isVisible(),'ordinary schedule input restored');
    await page.locator('.phase-c-schedule-field input[type=date]').fill('2026-11-02');
    assert.ok(await page.getByRole('button',{name:'예약 공개',exact:true}).isVisible(),'original reservation action preserved');
   }
   assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+2),'no horizontal overflow for '+role+' at '+width);
   await page.screenshot({path:path.join(output,`promotion-${role}-${width}.png`),fullPage:true});
  }
  await page.evaluate(async()=>{testRole='promotion_staff';testItems=[];await TaejangPromotionWorkspaceV2Api.openPromotion('write')});
  const staffLayout=await page.evaluate(()=>{const form=document.querySelector('.phase-c-board-form');return [...form.children].map(n=>n.classList.contains('phase-c-composer-options')?'options':n.classList.contains('phase-c-composer-preview')?'preview':n.classList.contains('phase-c-link-tools')?'link':n.classList.contains('quick-links')?'actions':n.textContent?.trim()?.slice(0,2))});
  assert.equal(await page.locator('.phase-c-board-composer').getAttribute('data-composer-layout'),'writing-first','staff uses shared operations composer');
  assert.equal(await page.locator('.phase-c-composer-options > label').filter({hasText:'글 종류'}).isVisible(),false,'staff cannot select operations content type');
  assert.equal(await page.getByRole('button',{name:'바로 공개',exact:true}).count(),0,'staff cannot bypass operations publishing');
  assert.equal(await page.getByRole('region',{name:'유튜브 영상 게시'}).count(),0,'staff has no direct YouTube panel');
  assert.ok(staffLayout.indexOf('preview')<staffLayout.indexOf('options')&&staffLayout.indexOf('options')<staffLayout.indexOf('link')&&staffLayout.indexOf('link')<staffLayout.indexOf('actions'),'staff follows operations authoring sequence');
  await title.fill('환경정비활동 안내');await body.fill('함께 활동한 내용을 작성합니다.\n사진과 자료를 확인해주세요.');
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+2),'viewport fits');
  await page.screenshot({path:path.join(output,`promotion-${width}.png`),fullPage:true});
  await page.evaluate(async()=>{testRole='promotion_lead';await TaejangPromotionWorkspaceV2Api.openPromotion('write');});
  await page.evaluate(()=>{
   window.testYouTubeCalls=[];
   const original=window.fetch;
   window.fetch=(url,options)=>{
    if(!String(url).endsWith('/functions/v1/official-youtube-publication'))return original(url,options);
    const input=JSON.parse(options.body);
    testYouTubeCalls.push(input);
    const card={title:'태장 공식 영상',thumbnail:'https://example.test/thumbnail.svg',thumbnailAlt:'태장 공식 영상 썸네일',publishedAt:'2026-11-26'};
    return Promise.resolve(Response.json(input.action==='preview'
     ? {code:'VIDEO_PREVIEW',card,version:'a'.repeat(64)}
     : {code:'VIDEO_PUBLISHED',card}));
   };
  });
  const videos=page.getByRole('region',{name:'유튜브 영상 게시'});
  const videoLink=videos.getByLabel('유튜브 영상 링크');
  const videoPreview=videos.getByRole('button',{name:'영상 미리보기',exact:true});
  const videoPublish=videos.getByRole('button',{name:'홈페이지에 게시',exact:true});
  assert.equal(await videoPublish.isVisible(),false);
  await videoLink.fill('https://youtu.be/testVideo01');
  await videoPreview.click();
  await videos.getByText('태장 공식 영상',{exact:true}).waitFor();
  assert.equal(await videos.locator('time').getAttribute('datetime'),'2026-11-26');
  assert.ok(await videos.getByRole('img',{name:'태장 공식 영상 썸네일'}).isVisible());
  assert.ok(await videoPublish.isVisible());
  await videoLink.fill('https://www.youtube.com/shorts/testVideo01');
  assert.equal(await videoPublish.isVisible(),false,'editing clears the confirmation and stale preview');
  await videoPreview.click();
  await videoPublish.waitFor();
  await page.screenshot({path:path.join(output,`promotion-official-youtube-${width}.png`),fullPage:true});
  await videoPublish.click();
  await videos.getByRole('status').filter({hasText:'홈페이지 소식·기록에 게시했습니다.'}).waitFor();
  assert.equal(await videos.getByRole('link',{name:'소식·기록 보기'}).getAttribute('href'),'/archive');
  assert.deepEqual(await page.evaluate(()=>testYouTubeCalls.map(c=>c.action)),['preview','preview','publish']);
  assert.equal(await page.evaluate(()=>testYouTubeCalls[2].version),'a'.repeat(64));
  await title.fill('promotion_lead 홍보 글쓰기');
  const directBlog=page.getByRole('button',{name:'블로그 링크 즉시 게시',exact:true});
  const kind=page.locator('.phase-c-composer-options select').first();
  assert.equal(await directBlog.isVisible(),false,'homepage article starts with approval only');
  await body.fill('');
  await kind.selectOption('homepage_article');
  await link.fill('https://blog.naver.com/third-party/224420000001');
  assert.equal(await directBlog.isVisible(),false,'external blog has no direct action');
  await link.fill('https://m.blog.naver.com/PostView.naver?logNo=224420000001&blogId=taejang-official');
  await page.getByText(/사진 가져오기 실패|대표사진이 없거나/).waitFor();
  assert.ok(await directBlog.isVisible(),'official link exposes immediate publication despite missing cover');
  assert.equal(await page.getByRole('button',{name:'바로 공개',exact:true}).isVisible(),false,'only one instant action for a link-only post');
  await page.evaluate(()=>{TaejangApp.getActualRoles=()=>['operations_manager'];});
  await link.dispatchEvent('change');
  assert.equal(await directBlog.isVisible(),false,'switching the displayed role does not grant publication');
  await page.evaluate(()=>{TaejangApp.getActualRoles=()=>['promotion_lead'];});
  await link.dispatchEvent('change');
  const approval=page.getByRole('button',{name:'저장 후 운영총괄 승인 요청',exact:true});
  assert.ok(await approval.isVisible(),'approval still available for the official blog link');
  await body.fill('홈페이지에 새로 작성한 본문');
  assert.equal(await directBlog.isVisible(),false,'custom homepage body requires approval even with an official link');
  await body.fill('');
  await kind.selectOption('press_release');
  assert.equal(await directBlog.isVisible(),false,'press release requires approval');
  await kind.selectOption('homepage_article');
  const important=page.locator('.phase-c-composer-options select').nth(1);
  await important.selectOption('yes');
  assert.equal(await directBlog.isVisible(),false,'important amount requires approval');
  await important.selectOption('no');
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+2),'official blog actions fit the viewport');
  await page.screenshot({path:path.join(output,`promotion-official-blog-${width}.png`),fullPage:true});
  await page.evaluate(()=>{window.testFailBlogPublication=true;window.blogWritesStart=testCalls.length;});
  await directBlog.click();
  await page.waitForFunction(()=>testAlerts.some(message=>message.includes('이미 등록된 블로그 링크')));
  assert.equal(await link.inputValue(),'https://m.blog.naver.com/PostView.naver?logNo=224420000001&blogId=taejang-official');
  assert.equal(await title.inputValue(),'promotion_lead 홍보 글쓰기','publication failure preserves input');
  await page.evaluate(()=>window.testFailBlogPublication=false);
  await directBlog.click();
  await page.getByRole('status').filter({hasText:'블로그 링크를 홈페이지에 게시했습니다.'}).waitFor();
  const blogWrites=await page.evaluate(()=>testCalls.slice(blogWritesStart).filter(item=>/^(publish_|save_|submit_)/.test(item.name)));
  assert.deepEqual(blogWrites.map(item=>item.name),['publish_official_blog_link','publish_official_blog_link']);
  assert.equal(blogWrites[1].args.p_blog_post_id,'224420000001');
  assert.equal('p_public_body' in blogWrites[1].args,false,'official source body is not submitted as a homepage article');
  await page.evaluate(async()=>{testRole='promotion_staff';await TaejangPromotionWorkspaceV2Api.openPromotion('write');});
  await link.fill('https://blog.naver.com/taejang-official/224420000001');
  assert.equal(await directBlog.count(),0,'ordinary promotion staff have no direct action');
  for(const script of ['assets/js/public-promotion-media.js','assets/js/promotion-document.js','app/assets/promotion-visual-editor.js','app/assets/issue-207-promotion-information-ux.js']){
   await page.addScriptTag({url:preview?`${preview}/${script}`:pathToFileURL(path.join(root,script)).href});
  }
  const originalCover=`${mediaBase}/old-cover.png`, originalSecond=`${mediaBase}/old-second.png`;
  await page.evaluate(async({originalCover,originalSecond})=>{
   testRole='promotion_lead';
   const richBody=TAEJANG_ARTICLE_DOCUMENT.PREFIX+JSON.stringify({type:'doc',content:[
    {type:'paragraph',content:[{type:'text',text:'반송 글의 읽을 수 있는 본문'}]},
    {type:'image',attrs:{src:originalCover,alt:'지정된 본문 위치와 설명'}},
    {type:'image',attrs:{src:originalSecond,alt:'삭제 대상'}}]});
   window.testReviewItem={content_id:'31111111-1111-4111-8111-111111111111',revision_id:'32222222-2222-4222-8222-222222222222',
    title:'반송 기사',lifecycle:'review_pending',is_owner:true,stage:'lead',content_type:'homepage_article',
    summary:'TAEJANG_ARTICLE_V1 {"type":"doc","truncated":',public_body:richBody,hero_image_url:originalCover,
    public_media:[{url:originalCover,alt:'기존 대표사진'},{url:originalSecond,alt:'삭제할 사진'}]};
   testItems=[testReviewItem];
   await TaejangIssue207Ux.openSent();
  },{originalCover,originalSecond});
  const sentCard=page.locator('.dashboard-card').filter({hasText:'반송 기사'});
  assert.match(await sentCard.innerText(),/반송 글의 읽을 수 있는 본문/);
  assert.doesNotMatch(await sentCard.innerText(),/TAEJANG_ARTICLE_V1|truncated/);
  await page.evaluate(()=>TaejangPromotionWorkspaceV2Api.openPromotion('review'));
  await page.getByRole('button',{name:'직접 수정',exact:true}).click();
  await page.getByRole('heading',{name:'홍보자료 직접 수정',level:2,exact:true}).waitFor();
  assert.match(await page.locator('.phase-c-review-note').innerText(),/사진을 보충해 주세요/);
  const cover=page.getByRole('combobox',{name:'목록 대표사진'});
  const photoCards=page.locator('.phase-c-photo-card');
  const add=page.getByRole('button',{name:'사진 추가',exact:true});
  const editor=page.getByRole('textbox',{name:'기사 본문',exact:true});
  async function selectPhoto(control, name) {
   const [chooser]=await Promise.all([page.waitForEvent('filechooser'),control.click()]);
   await chooser.setFiles({name,mimeType:'image/png',buffer:photoFixture});
  }
  assert.equal(await cover.inputValue(),originalCover);
  await page.evaluate(()=>{state.uploadFailureStatus=403;});
  await selectPhoto(photoCards.first().getByRole('button',{name:'사진 교체'}),'replacement.png');
  const retryPhoto=page.getByRole('button',{name:'실패한 사진 다시 시도'});
  await retryPhoto.waitFor();
  assert.equal(await cover.inputValue(),originalCover,'failed replacement leaves cover and attachment intact');
  await page.evaluate(()=>{state.uploadFailureStatus=null;});
  await retryPhoto.click();
  await page.waitForFunction(original=>document.querySelector('.article-cover-select')?.value!==original,originalCover);
  const replacement=await cover.inputValue();
  assert.equal(await editor.locator('img').first().getAttribute('src'),replacement);
  assert.equal(await editor.locator('img').first().getAttribute('alt'),'지정된 본문 위치와 설명');
  await photoCards.nth(1).getByRole('button',{name:'사진 빼기'}).click();
  await selectPhoto(add,'added.png');
  await page.waitForFunction(()=>document.querySelectorAll('.phase-c-photo-card').length===2);
  assert.equal(await editor.locator('img').count(),1,'removed attachment is removed from body too');
  assert.equal(await cover.inputValue(),replacement);
  const added=await cover.locator('option').nth(1).getAttribute('value');
  assert.notEqual(added,originalSecond);
  await page.getByRole('combobox',{name:'본문에 넣을 사진'}).selectOption(added);
  await page.getByRole('button',{name:'본문에 사진 넣기',exact:true}).click();
  await page.getByRole('button',{name:'모바일 미리보기',exact:true}).click();
  assert.equal(await page.locator('.article-editor-preview img').count(),2);
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+2),'review media controls and preview fit the viewport');
  const resubmit=page.getByRole('button',{name:'수정본 저장·운영총괄 재상신'});
  await page.evaluate(()=>{window.testFailReviewSave=true;});
  await resubmit.click();
  await page.waitForFunction(()=>testAlerts.includes('수정본 저장 실패 검사'));
  assert.equal(await photoCards.count(),2,'resubmission error keeps the selected attachments');
  await page.evaluate(()=>{window.testFailReviewSave=false;});
  await resubmit.click();
  await page.getByRole('heading',{name:'보낸 글',level:2,exact:true}).waitFor();
  const sentArgs=await page.evaluate(()=>testCalls.filter(call=>call.name==='lead_replace_promotion_revision').at(-1).args);
  assert.deepEqual(sentArgs.p_public_media.map(entry=>entry.url),[replacement,added]);
  assert.equal(sentArgs.p_hero_image_url,replacement);
  assert.equal(sentArgs.p_expected_revision_id,'32222222-2222-4222-8222-222222222222');
  assert.match(sentArgs.p_summary,/반송 글의 읽을 수 있는 본문/);
  assert.doesNotMatch(sentArgs.p_summary,/TAEJANG_ARTICLE_V1/);
  // Identical titles must not let a second, reordered snapshot retarget actions.
  await page.evaluate(async()=>{
    const rows=['first','second'].map(content_id=>({
      content_id,revision_id:'revision-'+content_id,stage:'lead',required_stage:'operations',
      title:'환경정비 활동',content_type:'homepage_article'
    }));
    window.reviewReads={list:0,details:[],handoffs:[],submitters:[],archives:[]};
    const original=TaejangApp.rpc;
    window.confirm=()=>true;
    window.prompt=()=>'합성 자료 정리';
    TaejangApp.rpc=async(name,args)=>{
      const id=args?.p_content_id;
      if(name==='get_my_promotion_workspace'){
        return {role:'promotion_lead',review_items:++reviewReads.list===1?rows:[...rows].reverse().filter(row=>!reviewReads.archives.includes(row.content_id))};
      }
      if(name==='get_promotion_review_detail'){
        reviewReads.details.push(id);
        return rows.find(row=>row.content_id===id);
      }
      if(name==='get_promotion_review_handoff'){
        reviewReads.handoffs.push(id);
        return id==='first'?{comment:'활동 장소를 확인해 주세요.'}:null;
      }
      if(name==='get_promotion_review_submitter'){
        reviewReads.submitters.push(id);
        return {owner_name:id==='first'?'작성 직원 A':'작성 직원 B'};
      }
      if(name==='archive_unpublished_promotion_content'){
        reviewReads.archives.push(id);
        return {ok:true};
      }
      return original(name,args);
    };
    document.getElementById('result').hidden=true;
    await TaejangPromotionWorkspaceV2Api.openPromotion('review');
    for(let index=0;index<3;index++)TaejangIssue181PromotionLiveUx.sync();
  });
  const reviewCards=page.locator('.phase-c-v2-grid .phase-c-v2-card');
  await reviewCards.first().getByText(/작성 직원 A/).waitFor();
  await reviewCards.last().getByText(/작성 직원 B/).waitFor();
  assert.equal(await reviewCards.locator('[data-issue181-review-delete]').count(),2);
  assert.match(await reviewCards.first().innerText(),/활동 장소를 확인/);
  if(width<=400){
    const separated=await reviewCards.locator('[data-issue181-review-delete]').evaluateAll(nodes=>nodes.every(node=>{
      const remove=node.getBoundingClientRect(),previous=node.previousElementSibling.getBoundingClientRect();
      return remove.top-previous.bottom>=18 && remove.width<previous.width && remove.right<=innerWidth;
    }));
    assert.ok(separated,'mobile delete stays separate from approval and feedback');
  }
  await page.screenshot({path:path.join(output,'review-'+width+'.png'),fullPage:true});
  const ids=['first','second'];
  assert.deepEqual(await page.evaluate(()=>reviewReads),{list:1,details:ids,handoffs:ids,submitters:ids,archives:[]});
  await reviewCards.first().locator('[data-issue181-review-delete]').evaluate(el=>{el.click();el.click();});
  await reviewCards.first().getByText(/작성 직원 B/).waitFor();
  assert.equal(await reviewCards.count(),1);
  assert.deepEqual(await page.evaluate(()=>reviewReads.archives),['first']);
  assert.equal(await page.evaluate(()=>reviewReads.list),2,'exactly one fresh list after successful archive');
  console.log('REVIEW_READ_REUSE_PASS:'+width);
  // A slow decision locks this card. A late success must not reopen it.
  await page.evaluate(()=>{
    const original=TaejangApp.rpc;
    window.decisions=[];
    window.alertsBeforeDecision=testAlerts.length;
    TaejangApp.rpc=(name,args)=>{
      if(name!=='review_promotion_revision')return original(name,args);
      decisions.push([args.p_content_id,args.p_action]);
      return new Promise(resolve=>{window.finishDecision=resolve;});
    };
  });
  const approve=reviewCards.getByRole('button',{name:'승인·운영총괄 검토',exact:true});
  await approve.evaluate(button=>{button.click();button.click();});
  assert.equal(await reviewCards.locator('button:enabled').count(),0);
  await page.evaluate(()=>finishDecision({ok:false}));
  assert.equal(await approve.isEnabled(),true);
  assert.equal(await page.evaluate(()=>testAlerts.length-alertsBeforeDecision),1);
  assert.equal(await page.evaluate(()=>reviewReads.list),2);
  await approve.click();
  await page.evaluate(()=>{
    document.getElementById('dashboard-main').textContent='다른 메뉴';
    finishDecision({ok:true});
  });
  assert.equal(await page.locator('#dashboard-main').innerText(),'다른 메뉴');
  assert.deepEqual(await page.evaluate(()=>decisions),[['second','approve'],['second','approve']]);
  assert.equal(await page.evaluate(()=>reviewReads.list),2);
  console.log('REVIEW_DECISION_GUARD_PASS:'+width);
  // Control completion order without timing assertions or a live backend.
  await page.evaluate(()=>{
    const rows=Array.from({length:5},(_,i)=>({
      content_id:String(i),revision_id:'revision-'+i,stage:'lead',required_stage:'operations',
      title:'홍보 활동 '+(i+1),content_type:'homepage_article'
    }));
    const pending=new Map();
    const queue=window.reviewQueue={peak:0,calls:[]};
    queue.release=(kind,i)=>{
      const key=kind+i;
      pending.get(key)();
      pending.delete(key);
    };
    TaejangApp.rpc=async(name,args)=>{
      if(name==='get_my_promotion_workspace')return {role:'promotion_lead',review_items:rows};
      const kind=name.replace('get_promotion_review_',''),id=args.p_content_id;
      queue.calls.push(kind+id);
      await new Promise(resolve=>{
        pending.set(kind+id,resolve);
        queue.peak=Math.max(queue.peak,pending.size);
      });
      if(kind==='detail')return rows[id];
      if(kind==='handoff')return id==='0'?{comment:'첫 글 보완 의견'}:null;
      if(id==='2')throw Error('optional name unavailable');
      return {owner_name:'작성 직원 '+(Number(id)+1)};
    };
    queue.open=()=>TaejangPromotionWorkspaceV2Api.openPromotion('review');
    queue.finishCard=i=>{queue.release('handoff',i);queue.release('detail',i);};
    queue.render=queue.open();
  });
  const waitRead=key=>page.waitForFunction(k=>reviewQueue.calls.includes(k),key,{timeout:3000});
  await waitRead('handoff1');
  await page.evaluate(()=>reviewQueue.finishCard(1));
  assert.equal(await reviewCards.count(),0,'second response cannot take the first position');
  await page.evaluate(()=>reviewQueue.finishCard(0));
  await waitRead('submitter1');
  await waitRead('handoff3');
  assert.equal(await reviewCards.count(),2,'first two cards are usable before the rest arrive');
  await page.evaluate(()=>{reviewQueue.finishCard(3);reviewQueue.finishCard(2);});
  await waitRead('handoff4');
  await page.evaluate(()=>{reviewQueue.finishCard(4);return reviewQueue.render;});
  assert.deepEqual(await reviewCards.locator('h3').allTextContents(),[1,2,3,4,5].map(i=>'홍보 활동 '+i));
  assert.match(await reviewCards.first().innerText(),/첫 글 보완 의견/);
  assert.equal(await page.evaluate(()=>reviewQueue.calls.filter(k=>k.startsWith('submitter')).length),2);
  const actionPositions=()=>reviewCards.locator('.quick-links').evaluateAll(rows=>rows.map(row=>row.getBoundingClientRect().top));
  const pendingPositions=await actionPositions();
  assert.equal(await reviewCards.getByText('상신 직원 확인 중…',{exact:true}).count(),5);
  for(const i of [1,0,3,2,4]){
    await waitRead('submitter'+i);
    await page.evaluate(index=>reviewQueue.release('submitter',index),i);
  }
  await reviewCards.last().getByText(/작성 직원 5/).waitFor();
  assert.deepEqual(await reviewCards.locator('[data-issue207-submitter]').allTextContents(),
    ['상신 직원: 작성 직원 1','상신 직원: 작성 직원 2','상신 직원 이름 조회 실패',
      '상신 직원: 작성 직원 4','상신 직원: 작성 직원 5']);
  assert.deepEqual(await actionPositions(),pendingPositions,'loading one-line names must not move the action buttons');
  assert.equal(await page.evaluate(()=>reviewQueue.peak),6,'four card reads plus at most two names');
  assert.equal(await page.evaluate(()=>reviewQueue.calls.length),15);
  // Navigate away with cards and names pending. Later batches must never start.
  await page.evaluate(()=>{reviewQueue.calls=[];reviewQueue.render=reviewQueue.open();});
  await waitRead('handoff1');
  await page.evaluate(()=>{reviewQueue.finishCard(0);reviewQueue.finishCard(1);});
  await waitRead('submitter1');
  await waitRead('handoff3');
  await page.evaluate(async()=>{
    document.getElementById('dashboard-main').textContent='다른 메뉴';
    reviewQueue.finishCard(2);reviewQueue.finishCard(3);
    reviewQueue.release('submitter',0);reviewQueue.release('submitter',1);
    await reviewQueue.render;
  });
  assert.equal(await page.locator('#dashboard-main').innerText(),'다른 메뉴');
  assert.equal(await page.evaluate(()=>reviewQueue.calls.length),10);
  console.log('REVIEW_BATCH_ORDER_PASS:'+width);
  assert.deepEqual(errors,[]);
  console.log(`PROMOTION_COMPOSER_PASS:${width}:${preview?'PREVIEW':'LOCAL'}`);await context.close();
 }
}finally{await browser.close();await rm(dir,{recursive:true,force:true});}
