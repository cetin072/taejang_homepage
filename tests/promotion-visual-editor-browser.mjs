import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {chromium} from 'playwright';
const PHOTO_FIXTURE = await readFile('images/og-taejang.png');
const root=process.cwd(), dir=await mkdtemp(path.join(os.tmpdir(),'visual-editor-'));
const output=process.env.PROMOTION_QA_OUTPUT || path.join(os.tmpdir(),'visual-editor-qa');await mkdir(output,{recursive:true});
const base=pathToFileURL(root+'/').href;
const photo='https://fixture.supabase.co/storage/v1/object/public/promotion-media/one.jpg';
const photo2='https://fixture.supabase.co/storage/v1/object/public/promotion-media/two.jpg';
const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base href="${base}"><link rel="stylesheet" href="staff/assets/staff.css"><link rel="stylesheet" href="app/assets/dashboard-shell.css"><link rel="stylesheet" href="assets/css/promotion-document.css"></head><body><h1 id="desktop-page-title"></h1><main id="dashboard-main"></main><script>
window.testRole='operations_manager';window.testItems=[];window.calls=[];window.failSave=false;window.alerts=[];window.alert=m=>alerts.push(m);window.confirm=()=>true;
window.fetch=(original=>(url,...args)=>String(url).includes('public-promotion-feed?id=')
  ? Promise.resolve(Response.json({item:window.publishedItem}))
  : original(url,...args))(window.fetch.bind(window));
window.TaejangApp={getRoute:()=>testRole,hasCapabilityContract:()=>false,friendlyError:e=>e.message,rpc:async(name,args)=>{
 calls.push({name,args});
 if(name==='get_my_promotion_workspace')return {role:testRole,my_items:testItems,review_items:[],publication_items:[]};
 if(name==='get_promotion_publication_admin')return {items:[window.publishedItem]};
 if(name==='get_operations_public_promotion_edit')return window.publishedItem;
 if(name.startsWith('save_')){if(failSave)throw Error('저장 실패 테스트');window.saved=args;return {content_id:'11111111-1111-4111-8111-111111111111',revision_id:'22222222-2222-4222-8222-222222222222'};}
 if(name==='lead_update_recent_promotion_content' && failSave)throw Error('저장 실패 테스트');
 return [];
}};
</script><script src="assets/js/public-promotion-media.js"></script><script src="assets/js/promotion-document.js"></script><script src="assets/js/featured-article-layout.js"></script><script src="app/assets/promotion-visual-editor.js"></script><script src="app/assets/phase-c-workspace-v2.js"></script><script src="app/assets/phase-c-publication-admin.js"></script></body></html>`;
await writeFile(path.join(dir,'index.html'),html);
const browser=await chromium.launch({headless:true,args:['--allow-file-access-from-files'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
let activePage;
try {
for(const width of [320,390,768,1440]){
 const page=await browser.newPage({viewport:{width,height:1000}}),errors=[];activePage=page;page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.request().resourceType()==='image' ? route.fulfill({contentType:'image/png',body:PHOTO_FIXTURE}) : route.continue());
 await page.goto(pathToFileURL(path.join(dir,'index.html')).href);
 for(const role of ['operations_manager','promotion_lead','promotion_staff']){
  await page.evaluate(async({role,photo,photo2})=>{testRole=role;testItems=[{content_id:'11111111-1111-4111-8111-111111111111',title:'함께 만드는 태장의 일터',public_body:'원래 본문',content_type:'homepage_article',lifecycle:'draft',public_media:[{url:photo,alt:'함께하는 작업'},{url:photo2,alt:'완성한 작품'}],hero_image_url:photo2}];await TaejangPromotionWorkspaceV2Api.openPromotion('write');},{role,photo,photo2});
  await page.getByRole('button',{name:'열어 수정',exact:true}).click();
  const field=page.getByRole('textbox',{name:'기사 본문',exact:true});await field.waitFor();
  assert.equal(await page.locator('textarea.app-form-body').inputValue(),'원래 본문','opening legacy preserves original');
  assert.equal(await page.getByRole('combobox',{name:'목록 대표사진',exact:true}).inputValue(),photo2,'existing cover survives');
  await field.click();await field.press('ControlOrMeta+a');await field.press('Backspace');await field.pressSequentially('직원이 직접 쓴 제목');await page.getByRole('combobox',{name:'문단 스타일'}).selectOption('2');
  await field.press('End');await field.press('Enter');await page.getByRole('combobox',{name:'문단 스타일'}).selectOption('p');await field.pressSequentially('첫 문단입니다.');
  await field.press('Enter');await page.getByRole('combobox',{name:'본문에 넣을 사진'}).selectOption(photo);
  await page.getByRole('button',{name:'본문에 사진 넣기',exact:true}).click();
  await field.getByRole('textbox',{name:'사진 캡션'}).fill('문단 사이 사진 설명');
  await field.locator('img').click();
  await page.getByRole('button',{name:'문단·사진 위로',exact:true}).click();await page.getByRole('button',{name:'실행 취소',exact:true}).click();
  // New trailing paragraph using the real editor command exercises schema/serialization.
  await page.evaluate(()=>{const api=document.querySelector('textarea.app-form-body')._articleEditor;api.editor.commands.insertContentAt(api.editor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'마지막 문단'}]});});
  await page.getByRole('button',{name:'모바일 미리보기',exact:true}).click();
  const preview = page.locator('.article-editor-preview');
  const coverPicker = page.getByRole('combobox', { name: '목록 대표사진', exact: true });
  assert.match(await preview.innerText(), /문단 사이 사진 설명/);
  assert.equal(await preview.locator('img').count(), 2, 'preview shows the selected cover and the positioned photo');
  assert.equal(await preview.locator('[data-article-cover] img').getAttribute('src'), photo2);
  await coverPicker.selectOption(photo);
  assert.equal(await preview.locator('img').count(), 1, 'an inline cover appears only at its chosen position');
  assert.equal(await preview.locator('[data-article-cover]').count(), 0);
  await coverPicker.selectOption(photo2);
  assert.equal(await preview.locator('[data-article-cover] img').getAttribute('src'), photo2);
  const before=await page.locator('textarea.app-form-body').inputValue();
  await page.evaluate(()=>failSave=true);await page.getByRole('button',{name:'수정본 저장',exact:true}).click();
  assert.equal(await page.locator('textarea.app-form-body').inputValue(),before,'failed save preserves full document');
  await page.evaluate(()=>failSave=false);await page.getByRole('button',{name:'수정본 저장',exact:true}).click();
  const saved=await page.evaluate(()=>window.saved);assert.equal(saved.p_public_body,before);assert.equal(saved.p_hero_image_url,photo2);assert.doesNotMatch(saved.p_summary,/TAEJANG_ARTICLE|"type"/);
  await page.evaluate(async({saved,role})=>{testItems=[{content_id:saved.p_content_id,title:saved.p_title,public_body:saved.p_public_body,public_media:saved.p_public_media,hero_image_url:saved.p_hero_image_url,content_type:'homepage_article',lifecycle:'draft'}];await TaejangPromotionWorkspaceV2Api.openPromotion('write');},{saved,role});
  await page.getByRole('button',{name:'열어 수정',exact:true}).click();
  assert.equal(await page.locator('textarea.app-form-body').inputValue(),before,'reopen is lossless');
  assert.equal(await field.locator('h2').innerText(),'직원이 직접 쓴 제목');assert.equal(await field.locator('img').getAttribute('alt'),'문단 사이 사진 설명');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal page overflow');
  await page.waitForFunction(()=>[...document.querySelectorAll('.article-editor-surface img,.phase-c-photo-grid img')].every(img=>img.complete&&img.naturalWidth>0));
  if(role==='operations_manager'){await page.getByRole('button',{name:'모바일 미리보기',exact:true}).click();await page.screenshot({path:path.join(output,`visual-editor-${width}.png`),fullPage:true});}
  const submitName=role==='operations_manager'?'운영팀장 검토 요청':role==='promotion_lead'?'저장 후 운영총괄 재승인 요청':'저장 후 다시 승인 요청';
  await page.getByRole('button',{name:submitName,exact:true}).click();
  const submitted=await page.evaluate(()=>calls.filter(c=>c.name.startsWith('submit_')).at(-1));
  assert.equal(submitted.name,role==='operations_manager'?'submit_operations_promotion_revision':'submit_promotion_revision');
 }
 if(width===390 || width===1440){
   const prefix='TAEJANG_ARTICLE_V1\n';
   const image=(src,alt)=>({type:'image',attrs:{src,alt,title:null,width:null,height:null}});
   const doc={type:'doc',content:[
     {type:'paragraph',content:[{type:'text',text:'기존 본문',marks:[{type:'bold'}]}]},
     image(photo,'첫 사진 설명'),image(photo2,'업로드_파일명'),
     {type:'paragraph',content:[{type:'text',text:'기존 마무리 문단'}]}
   ]};
   for(const [role,age,open,save,rpc,key] of [
     ['promotion_lead',1,'수정','수정 반영','lead_update_recent_promotion_content','p_public_body'],
     ['promotion_lead',25,'수정 요청','운영총괄에게 수정 요청','create_public_content_change_request','p_proposed_body'],
     ['operations_manager',25,'게시글 수정','수정 반영','operations_update_public_promotion_text','p_public_body']
   ]){
     await page.evaluate(async({role,age,prefix,doc,photo,photo2})=>{
       testRole=role;calls.length=0;
       window.publishedItem={
         content_id:'11111111-1111-4111-8111-111111111111',revision_id:'revision-current',title:'기존 기획기사',
         lifecycle:role==='operations_manager'?'hidden':'published',content_type:'homepage_article',
         published_at:new Date(Date.now()-age*3600000).toISOString(),can_operations_edit_text:true,
         public_body:prefix+JSON.stringify(doc),public_media:[{url:photo},{url:photo2}],hero_image_url:photo
       };
       await TaejangPublicationAdmin.openPublicationAdmin();
     },{role,age,prefix,doc,photo,photo2});
     await page.getByRole('button',{name:open,exact:true}).click();
     const captions=page.getByRole('textbox',{name:'사진 캡션'});
     await captions.nth(1).waitFor();
     assert.deepEqual(await captions.evaluateAll(inputs=>inputs.map(input=>input.value)),['첫 사진 설명','업로드_파일명']);
     await captions.nth(1).fill('두 번째 사진의 현장 모습');
     await page.getByRole('button',{name:'모바일 미리보기',exact:true}).click();
     assert.deepEqual(await page.locator('.article-editor-preview figcaption').allTextContents(),['첫 사진 설명','두 번째 사진의 현장 모습']);
     await page.getByRole('textbox',{name:'수정 사유'}).fill('사진에 맞게 캡션 정정');
     if(role==='promotion_lead' && age<24){
       await page.evaluate(()=>failSave=true);
       await page.getByRole('button',{name:save,exact:true}).click();
       assert.equal(await captions.nth(1).inputValue(),'두 번째 사진의 현장 모습','failed publication edit keeps the caption');
       await page.evaluate(()=>failSave=false);
     }
     const expected=structuredClone(doc);
     expected.content[2].attrs.alt='두 번째 사진의 현장 모습';
     await page.getByRole('button',{name:save,exact:true}).click();
     await page.waitForFunction(name=>calls.some(call=>call.name===name),rpc);
     const args=await page.evaluate(name=>calls.filter(call=>call.name===name).at(-1).args,rpc);
     assert.deepEqual(JSON.parse(args[key].slice(prefix.length)),expected,'saving a caption preserves body structure, other captions and photo URLs');
     assert.ok(!Object.hasOwn(args,'p_public_media'),'publication editing keeps archived attachment metadata');
     if(role==='operations_manager')assert.equal(args.p_expected_revision_id,'revision-current');
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   }
 }
 if(width===390){
   const original=JSON.parse(await readFile('tests/fixtures/featured-article.json','utf8'));
   await page.evaluate(async item=>{testRole='operations_manager';testItems=[{...item,lifecycle:'draft'}];await TaejangPromotionWorkspaceV2Api.openPromotion('write');},original);
   await page.getByRole('button',{name:'열어 수정',exact:true}).click();
   assert.equal(await page.locator('textarea.app-form-body').inputValue(),original.public_body);
   assert.equal(await page.locator('.article-editor-surface h2').count(),4);
   assert.equal(await page.locator('.article-editor-surface img').count(),6);

   const id = '11111111-1111-4111-8111-111111111111';
   await page.addInitScript(({ id, photo, photo2 }) => {
     const fetchOriginal = window.fetch;
     window.fetch = (url, ...args) => String(url).startsWith('/.netlify/functions/public-promotion-feed?id=')
       ? Promise.resolve(Response.json({ item: {
         content_id: id, title: '기존 공개 홍보글', content_type: 'homepage_article',
         public_body: 'TAEJANG_ARTICLE_V1\n' + JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '현장 활동 내용' }] }] }),
         public_media: [{ url: photo }, { url: photo2 }], hero_image_url: photo,
         public_image: { url: photo, alt: '현장 사진', candidates: [photo, photo2] }
       } }))
       : fetchOriginal(url, ...args);
   }, { id, photo, photo2 });
   await page.route(photo, route => route.abort());
   await page.goto(pathToFileURL(path.join(root, 'promotion.html')).href + '?id=' + id);
   const publicCover = page.locator('.article-body [data-article-cover] img');
   await publicCover.waitFor();
   await page.waitForFunction(url => {
     const image = document.querySelector('.article-body [data-article-cover] img');
     return image?.src === url && image.complete && image.naturalWidth > 0;
   }, photo2);
   assert.equal(await page.locator('.article-body img').count(), 1, 'client detail recovers the body cover without adding an extra image');
 }
 assert.deepEqual(errors,[]);await page.close();
}
console.log('Visual editor: 3 roles × 4 viewports; inline photo captions and published edit/request flows PASS');
} catch(error) {if(activePage&&!activePage.isClosed())console.log('Image diagnostics',await activePage.locator('img').evaluateAll(images=>images.map(img=>({src:img.src,complete:img.complete,width:img.naturalWidth}))));if(activePage&&!activePage.isClosed())await activePage.screenshot({path:path.join(output,'failure.png'),fullPage:true});throw error;} finally {await browser.close();}
