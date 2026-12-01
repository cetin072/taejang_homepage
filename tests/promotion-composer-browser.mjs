import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile,writeFile,mkdtemp,mkdir,rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve('.'), preview=process.env.PREVIEW_URL?.replace(/\/$/,'');
if(preview)assert.equal(new URL(preview).protocol,'https:');
const dir=await mkdtemp(path.join(os.tmpdir(),'promotion-composer-'));
const output=process.env.PROMOTION_QA_OUTPUT||path.join(os.tmpdir(),'promotion-composer-qa');await mkdir(output,{recursive:true});
let html=await readFile('tests/browser/promotion-authoring-upload-gate.html','utf8');
html=html.replace('<head>',`<head><base href="${pathToFileURL(path.join(root,'tests/browser/')).href}"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="../../staff/assets/staff.css"><link rel="stylesheet" href="../../app/assets/dashboard-shell.css">`);
if(preview)html=html.replaceAll('src="../../app/assets/',`src="${preview}/app/assets/`).replaceAll('href="../../app/assets/',`href="${preview}/app/assets/`).replaceAll('href="../../staff/assets/',`href="${preview}/staff/assets/`);
await writeFile(path.join(dir,'gate.html'),html);
const browser=await chromium.launch({headless:true,args:['--allow-file-access-from-files'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
try{
 for(const width of [320,390,768,1440]){
  const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://example.test/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="green"/></svg>'}));
  await page.goto(pathToFileURL(path.join(dir,'gate.html')).href);
  await page.waitForFunction(()=>document.querySelector('#result').textContent.includes('_GATE_'),null,{timeout:20000});
  assert.equal(await page.locator('#result').innerText(),'PROMOTION_AUTHORING_UPLOAD_GATE_PASS');
  await page.evaluate(()=>{
   window.testRole='promotion_staff';window.testItems=[];window.testFailSave=false;window.testFailSubmit=false;window.testCalls=[];window.testAlerts=[];
   window.alert=m=>testAlerts.push(m);const original=TaejangApp.rpc;
   TaejangApp.getRoute=()=>testRole;
   TaejangApp.can=c=>c==='promotion.edit_any_unpublished'?testRole==='operations_manager':['promotion.write','promotion.edit_own','promotion.review_lead','promotion.queue_publication'].includes(c);
   TaejangApp.rpc=async(name,args)=>{testCalls.push({name,args:structuredClone(args)});
    if(name==='get_my_promotion_workspace')return {role:testRole,my_items:testItems,review_items:[],publication_items:[]};
    if(name==='save_promotion_draft'||name==='save_operations_promotion_draft'){if(testFailSave)throw Error('SYNTHETIC_SAVE_FAILED');return original('save_promotion_draft',args);}
    if(name==='submit_promotion_revision'){if(testFailSubmit)throw Error('SYNTHETIC_SUBMIT_FAILED');}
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
  await page.locator('.phase-c-photo-card').first().getByRole('button',{name:'뒤로',exact:true}).click();
  assert.equal(await live.locator('.phase-c-photo-grid img').first().getAttribute('alt'),'second');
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
   assert.equal(layout.schedule>=0,role==='operations_manager','operations-only reservation input');
   if(role==='operations_manager')assert.ok(layout.options<layout.schedule&&layout.schedule<layout.link,'schedule grouped with optional settings before links');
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
    assert.equal(await page.locator('.phase-c-schedule-field').count(),0,'lead cannot schedule operations-owned publication');
    assert.equal(await page.locator('.phase-c-composer-options').getByText('작성 명의',{exact:true}).count(),0,'lead cannot choose operations byline');
    assert.equal(await page.getByRole('button',{name:'바로 공개',exact:true}).count(),0,'lead does not get operations publishing control');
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
  assert.deepEqual(errors,[]);
  console.log(`PROMOTION_COMPOSER_PASS:${width}:${preview?'PREVIEW':'LOCAL'}`);await context.close();
 }
}finally{await browser.close();await rm(dir,{recursive:true,force:true});}
