import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const root=process.cwd(),baseline=process.env.NOTICE_BASELINE_REF;
const preview=(process.env.PREVIEW_URL||'').replace(/\/$/,'');
const output=process.env.NOTICE_HISTORY_QA_OUTPUT||path.join(os.tmpdir(),'taejang-notice-history');
await fs.mkdir(output,{recursive:true});
const transportSource=preview
 ?await (async()=>{const result=await fetch(preview+'/app/assets/app.js');assert.equal(result.status,200);return result.text()})()
 :await fs.readFile(path.join(root,'app/assets/app.js'),'utf8');
const server=http.createServer(async(req,res)=>{
 try {
  const file=decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,''),absolute=path.resolve(root,file);
  assert.ok(absolute.startsWith(root+path.sep));
  let body=baseline&&/^(app|staff)\//.test(file)
   ?execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'})
   :await fs.readFile(absolute,'utf8');
  if(file.endsWith('.html')&&preview)body=body.replaceAll('src="../../app/assets/',`src="${preview}/app/assets/`)
   .replaceAll('href="../../app/assets/',`href="${preview}/app/assets/`).replaceAll('href="../../staff/assets/',`href="${preview}/staff/assets/`);
  res.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'application/javascript');res.end(body);
 } catch { res.statusCode=404;res.end('Missing test asset'); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
try {
 for(const width of [320,390,1440]) {
  const context=await browser.newContext({viewport:{width,height:1000},isMobile:width===390,hasTouch:width===390});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.goto(base+'/tests/browser/notice-authoring-ux-gate.html?capture');
  await page.waitForFunction(()=>document.getElementById('result').textContent==='NOTICE_CAPTURE_READY');
  await page.addScriptTag({url:(preview||base)+'/app/assets/operations-delete-controls.js'});
  await page.addScriptTag({url:(preview||base)+'/app/assets/ux-followup-polish.js'});
  await page.evaluate(()=>{
   const iso=offset=>new Date(Date.now()+offset).toISOString(),hour=3600000;
   const make=(id,title,extra={})=>({id,title,body_easy:'합성 공지 본문\n둘째 문단',notice_kind:'general',importance:'normal',
    status:'published',target_scope:'company',target_department_id:null,target_work_group_id:null,target_profile_id:null,
    publish_start_at:iso(-hour),publish_end_at:iso(hour*24),published_at:iso(-hour),created_at:iso(-hour*24),updated_at:iso(-hour),
    requires_acknowledgement:false,media:[],version_no:1,created_route:'operations_manager',creator_display_name:'합성 운영총괄',...extra});
   rows.splice(0,rows.length,
    make('pub-b','같은 시각 B'),make('pub-a','같은 시각 A',{importance:'important',requires_acknowledgement:true}),
    make('scheduled','다음 주 교육 안내',{publish_start_at:iso(hour*24),publish_end_at:iso(hour*48)}),
    make('review','안전 안내 검토 대기',{status:'draft',review_state:'submitted'}),
    make('draft','행사 안내 비공개 초안',{status:'draft'}),
    make('expired','지난달 공지 이력',{publish_start_at:iso(-hour*48),publish_end_at:iso(-hour)}),
    make('inactive','사용 중지 공지',{status:'inactive'}),
    make('archived','보관된 교육 안내',{status:'inactive',archived_at:iso(-hour),archive_reason:'합성 보관 검증',archive_previous_status:'published'}));
   rows[1].published_at=rows[0].published_at;
   window.historyFixture={make,failRead:false,loseSave:false,staleRead:false};
   const original=TaejangApp.rpc;
   TaejangApp.rpc=async(name,args={})=>{
    if(name==='get_manageable_notice'){
     calls.push({name,args});if(historyFixture.failRead)throw Error('synthetic read failure');
     const row=rows.find(item=>item.id===args.p_notice_id);if(!row)throw Error('NOTICE_READ_FORBIDDEN');
     const item=structuredClone(row),editable=!row.archived_at&&(role==='operations_manager'||row.created_route===role&&row.review_state!=='submitted');
     return {...item,...(historyFixture.staleRead?{body_easy:'stale body'}:{}),can_edit:editable,can_lead_edit:editable,can_read_ack_summary:role==='operations_manager',can_archive:role==='operations_manager'&&!row.archived_at,can_restore:role==='operations_manager'&&!!row.archived_at};
    }
    if(name==='list_manageable_notices_page'){
     calls.push({name,args});
     const state=row=>row.archived_at?'archived':['inactive','cancelled'].includes(row.status)?row.status:row.review_state==='submitted'?'review':row.status==='draft'?'draft':Date.parse(row.publish_end_at)<=Date.now()?'expired':Date.parse(row.publish_start_at)>Date.now()?'scheduled':'active';
     const rank=row=>args.p_archive?0:state(row)==='active'?0:state(row)==='expired'?2:1;
     const timestamp=row=>Date.parse(args.p_archive?row.archived_at||row.updated_at:state(row)==='expired'?row.publish_end_at:row.published_at||row.publish_start_at||row.created_at);
     const found=rows.filter(row=>(!!row.archived_at||['inactive','cancelled'].includes(row.status))===args.p_archive
      &&(!args.p_search||row.title.includes(args.p_search))&&(!args.p_status||state(row)===args.p_status)
      &&(!args.p_from||Date.parse(row.archived_at||row.published_at||row.publish_start_at)>=Date.parse(args.p_from))
      &&(!args.p_until||Date.parse(row.archived_at||row.published_at||row.publish_start_at)<Date.parse(args.p_until)))
      .sort((a,b)=>rank(a)-rank(b)||timestamp(b)-timestamp(a)||a.id.localeCompare(b.id,'en'));
     return {items:await Promise.all(found.slice(args.p_offset,args.p_offset+args.p_limit).map(row=>TaejangApp.rpc('get_manageable_notice',{p_notice_id:row.id}))),total:found.length,has_more:args.p_offset+args.p_limit<found.length};
    }
    if(name==='get_target_audit_trail')return [];
    if(name==='archive_notice'){
     calls.push({name,args});Object.assign(rows.find(row=>row.id===args.p_notice_id),{archived_at:new Date().toISOString(),status:'inactive',archive_previous_status:'published'});return {ok:true};
    }
    if(name==='restore_notice'){
     calls.push({name,args});Object.assign(rows.find(row=>row.id===args.p_notice_id),{archived_at:null,status:'published'});return {ok:true};
    }
    const result=await original(name,args);
    if(name==='save_notice'&&historyFixture.loseSave){historyFixture.loseSave=false;throw Error('committed response lost');}
    return result;
   };
   TaejangNoticeAdmin.setView('manage');
  });
  const capture=async name=>{
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),name+' fits viewport');
   await page.screenshot({path:path.join(output,`${baseline?'before':'after'}-${name}-${width}.png`),fullPage:true});
  };
  await page.locator('[data-notice-id="pub-a"]').waitFor();
  await capture('manage');
  if(baseline){await context.close();continue;}
  const openEdit=async id=>{
   await page.locator(`[data-notice-id="${id}"]`).getByRole('button',{name:'공지 수정',exact:true}).click();
   await page.waitForFunction(noticeId=>!document.getElementById('notice-editor-page').hidden
    &&document.getElementById('notice-id').value===noticeId,id);
  };
  assert.equal(await page.locator('[data-notice-advanced-settings]').count(),0,'legacy polish cannot rearrange canonical notice controls');
  assert.equal(await page.locator('#notice-publish-end-date').evaluate(node=>!!node.closest('.notice-period')),true,'period remains in canonical period section');
  assert.deepEqual((await page.locator('#notice-admin-list article').evaluateAll(nodes=>nodes.map(node=>node.dataset.noticeId))).slice(0,2),['pub-a','pub-b']);
  assert.equal(await page.locator('#notice-admin-list article').last().getAttribute('data-notice-id'),'expired');
  assert.equal(await page.locator('[data-ops-archive-notice]').count(),0,'no second archive owner');
  await page.locator('#notice-list-search').fill('같은 시각 A');
  await page.locator('#notice-list-status').selectOption('active');
  await page.locator('#notice-list-filters').getByRole('button',{name:'검색',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('notice-list-summary').textContent.includes('1 / 1'));
  await openEdit('pub-a');
  assert.equal(await page.locator('#notice-manage-section').isVisible(),false,'list is hidden on the editor page');
  assert.equal(await page.locator('#notice-admin-title').textContent(),'공지 수정');
  assert.equal(await page.locator('#notice-back-from-editor').isVisible(),true,'top back is visible');
  assert.equal(await page.locator('#notice-editor-bottom-back').isVisible(),true,'bottom back is visible');
  await capture('editor');
  // Declining to discard changes must keep the independent editor open.
  await page.locator('#notice-body').fill('저장하지 않은 변경');
  const blockedUnload=await page.evaluate(()=>{
   const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;
  });
  assert.equal(blockedUnload,true,'browser exit guards unsaved input');
  await page.evaluate(()=>{confirmAnswer=false});
  const blockedNavigation=await page.evaluate(()=>{
   const nav=document.createElement('button');nav.dataset.masterMenuItem='1';nav.dataset.menuKey='task.manage';
   let navigated=false;nav.addEventListener('click',()=>{navigated=true});document.body.append(nav);nav.click();nav.remove();return !navigated;
  });
  assert.equal(blockedNavigation,true,'declining shell navigation preserves editor');
  await page.evaluate(()=>TaejangNoticeAdmin.setView('create'));
  assert.equal(await page.locator('#notice-body').inputValue(),'저장하지 않은 변경','declined new notice preserves input');
  await page.locator('#notice-back-from-editor').click();
  assert.equal(await page.locator('#notice-editor-page').isVisible(),true,'declined exit keeps editor');
  await page.evaluate(()=>{confirmAnswer=true});
  await page.locator('#notice-back-from-editor').click();
  await page.locator('[data-notice-id="pub-a"]').waitFor();
  assert.equal(await page.locator('#notice-editor-page').isVisible(),false,'confirmed exit returns to list');
  assert.equal(await page.locator('#notice-list-search').inputValue(),'같은 시각 A','edit return keeps list search');
  assert.equal(await page.locator('#notice-list-status').inputValue(),'active','edit return keeps status filter');
  await openEdit('pub-a');
  await page.locator('#notice-body').fill('운영총괄 공개 공지 본문 정정');
  await page.locator('#notice-link-url').fill('https://example.com/notice');await page.locator('#notice-link-label').fill('자료 보기');
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 완료'));
  assert.equal(await page.locator('#notice-id').inputValue(),'pub-a');
  assert.deepEqual(await page.evaluate(()=>[rows.filter(r=>r.id==='pub-a').length,rows.find(r=>r.id==='pub-a').status,rows.find(r=>r.id==='pub-a').body_easy]),[1,'published','운영총괄 공개 공지 본문 정정']);
  await capture('published-edit');
  assert.equal(await page.locator('#notice-manage-section').isVisible(),true,'successful save returns to list');
  assert.equal(await page.locator('#notice-editor-page').isVisible(),false,'saved editor does not remain below the list');
  assert.equal(await page.locator('#notice-list-search').inputValue(),'같은 시각 A','successful save preserves search');
  assert.equal(await page.locator('#notice-list-status').inputValue(),'active','successful save preserves status filter');
  assert.equal(await page.locator('[data-notice-id="pub-a"]').getAttribute('data-saved-notice'),'1','saved notice is highlighted');
  await page.locator('#notice-clear-filters').click();
  await page.waitForFunction(()=>document.getElementById('notice-list-summary').textContent.includes('6 / 6'));
  await openEdit('pub-a');
  // Exercise the production shared transport inside real Chrome as well as the
  // UI. Only HTTP/Auth fixtures are synthetic; no alternate transport is copied.
  await page.evaluate(source=>{
   const code=source.slice(source.indexOf('  let sessionRefresh = null;'),source.indexOf('  async function context()'));
   if(!code.includes('retryAuthentication'))throw Error('preview lacks authentication fix');
   const backend=TaejangApp.rpc;
   const state={config:{url:'https://notice-fixture.invalid',publishableKey:'fixture-public'},session:{access_token:'expired',refresh_token:'fixture-refresh',user:{id:'fixture-ops'}}};
   window.noticeTransportMetrics={rejected:0,refreshes:0,acceptedSaves:0};
   const fixtureFetch=async(url,options)=>{
    if(url.includes('/auth/v1/token?')){
     noticeTransportMetrics.refreshes++;
     return new Response(JSON.stringify({access_token:'fresh',refresh_token:'fixture-rotated',user:{id:'fixture-ops'}}),{status:200});
    }
    const name=url.split('/rpc/')[1];
    if(name==='save_notice'&&options.headers.Authorization==='Bearer expired'){
     noticeTransportMetrics.rejected++;return new Response(JSON.stringify({code:'PGRST303',message:'JWT expired'}),{status:401});
    }
    if(name==='save_notice')noticeTransportMetrics.acceptedSaves++;
    return new Response(JSON.stringify(await backend(name,JSON.parse(options.body))),{status:200});
   };
   const make=new Function('state','fetch','storeSession','clearSession',code+';return {rpc};');
   TaejangApp.rpc=make(state,fixtureFetch,session=>{state.session=session},()=>{state.session=null}).rpc;
  },transportSource);
  await page.locator('#notice-body').fill('만료 세션의 공개 공지 정정');await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 완료'));
  assert.deepEqual(await page.evaluate(()=>noticeTransportMetrics),{rejected:1,refreshes:1,acceptedSaves:1});
  assert.equal(await page.locator('#notice-id').inputValue(),'pub-a');await capture('expired-session-edit');
  await openEdit('pub-a');
  // A stale read must not be reported as a confirmed save.
  await page.locator('#notice-body').fill('서버 재조회 대조');await page.evaluate(()=>{historyFixture.staleRead=true});
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 결과 확인이 필요'));
  assert.equal(await page.locator('#notice-body').inputValue(),'서버 재조회 대조');await page.evaluate(()=>{historyFixture.staleRead=false});
  const verifiedRetryWrites=await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length);
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 완료'));
  assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length),verifiedRetryWrites,'readback retry verifies without repeating committed edit');
  await openEdit('pub-a');
  // Lost committed edit response reconciles by exact ID, no duplicate body write.
  await page.locator('#notice-body').fill('응답 유실 정정');await page.evaluate(()=>{historyFixture.loseSave=true});
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 결과 확인이 필요'));
  const writes=await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length);
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 완료'));
  assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length),writes,'reconcile must not resend saved body');
  await page.locator('#archive-notice-admin').click();await page.locator('[data-notice-id="archived"]').waitFor();
  assert.equal(await page.locator('[data-notice-id="expired"]').count(),0,'expiration is not archive');
  await capture('archive');
  await page.locator('[data-notice-id="archived"] h3 a').click();
  await page.waitForFunction(()=>document.getElementById('notice-id').value==='archived');
  assert.equal(await page.locator('#notice-manage-section').isVisible(),false,'archive details use separate readonly page');
  assert.equal(await page.locator('#notice-save-existing').isVisible(),false);
  assert.equal(await page.locator('#notice-body').isDisabled(),true);
  await page.locator('#notice-editor-bottom-back').click();
  await page.locator('[data-notice-id="archived"]').waitFor();
  await page.locator('#back-notice-admin').click();
  await page.locator('[data-notice-id="pub-b"]').waitFor();
  await page.locator('[data-notice-id="pub-b"]').getByRole('button',{name:'삭제',exact:true}).click();
  await page.locator('[data-notice-id="pub-b"]').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='archive_notice').at(-1).args.p_notice_id),'pub-b','archive action uses displayed ID after sorting');
  assert.equal(await page.locator('#archive-notice-admin').innerText(),'휴지통');
  await page.locator('#archive-notice-admin').click();await page.locator('[data-notice-id="pub-b"]').waitFor();
  await page.locator('[data-notice-id="pub-b"]').getByRole('button',{name:'복원',exact:true}).click();
  await page.locator('[data-notice-id="pub-b"]').waitFor({state:'detached'});
  await page.locator('#notice-list-from').fill('2099-01-01');await page.locator('#notice-list-filters').getByRole('button',{name:'검색',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('notice-list-summary').textContent.startsWith('0 / 0'));
  await page.locator('#notice-clear-filters').click();await page.locator('[data-notice-id="archived"]').waitFor();
  await page.locator('#back-notice-admin').click();await page.locator('[data-notice-id="pub-b"]').waitFor();
  assert.equal(await page.evaluate(()=>rows.find(row=>row.id==='pub-b').status),'published','explicit restore preserves previous publication policy');
  await page.locator('#notice-list-status').selectOption('expired');await page.locator('#notice-list-filters').getByRole('button',{name:'검색',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('#notice-admin-list article').length===1);
  assert.equal(await page.locator('#notice-admin-list article').getAttribute('data-notice-id'),'expired');
  await page.locator('#notice-clear-filters').click();await page.locator('[data-notice-id="pub-a"]').waitFor();
  await page.waitForFunction(()=>!document.getElementById('refresh-notice-admin').disabled);
  await page.evaluate(()=>{role='promotion_lead';TaejangNoticeAdmin.setView('manage')});
  await page.locator('[data-notice-id="pub-a"]').getByRole('button',{name:'공지 보기 (검토·게시 이력)',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-title').textContent==='공지 상세');
  assert.equal(await page.locator('#notice-admin-title').textContent(),'공지 상세','read-only role opens detail page');
  assert.equal(await page.locator('[data-notice-id="pub-a"]').getByRole('button',{name:'확인 현황',exact:true}).count(),0,'read permission does not show forbidden acknowledgement controls');
  await page.waitForFunction(()=>document.getElementById('notice-id').value==='pub-a');
  assert.equal(await page.locator('#notice-save-existing').isVisible(),false);
  await capture('lead-readonly');
  await page.locator('#notice-editor-bottom-back').click();
  // Returning starts a real list refresh. Finish that snapshot before adding
  // synthetic backend data; reentry intentionally shares an in-flight query.
  await page.waitForFunction(()=>!document.getElementById('refresh-notice-admin').disabled);
  await page.evaluate(()=>{
   rows.push(historyFixture.make('lead-own','운영팀장 일상 안내',{created_route:'promotion_lead',lead_notice_mode:'routine'}));
   TaejangNoticeAdmin.setView('manage');
  });
  await openEdit('lead-own');
  await page.locator('#notice-body').fill('운영팀장 본인 공지 수정');
  await page.locator('#notice-routine-confirm').check();
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('저장 완료'));
  assert.equal(await page.locator('#notice-editor-page').isVisible(),false,'lead own edit returns to list');
  assert.equal(await page.evaluate(()=>rows.find(row=>row.id==='lead-own').body_easy),'운영팀장 본인 공지 수정');
  assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='save_lead_notice').at(-1).args.p_notice_id),'lead-own','lead uses existing guarded save RPC');
  await capture('lead-saved');
  await page.evaluate(()=>{role='operations_manager';rows.splice(0,rows.length,...Array.from({length:205},(_,i)=>historyFixture.make('page-'+String(i).padStart(3,'0'),'과거 공지 '+String(i).padStart(3,'0'),{status:'draft'})));TaejangNoticeAdmin.setView('manage')});
  await page.waitForFunction(()=>document.getElementById('notice-list-summary').textContent.includes('50 / 205'));
  for(const count of [100,150,200,205]){
   await page.locator('#notice-list-more').click();await page.waitForFunction(count=>document.querySelectorAll('#notice-admin-list article').length===count,count);
  }
  assert.equal(await page.locator('#notice-list-more').isVisible(),false);
  await page.locator('#notice-list-search').fill('과거 공지 204');await page.locator('#notice-list-filters').getByRole('button',{name:'검색',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('#notice-admin-list article').length===1);
  assert.equal(await page.locator('#notice-admin-list article').getAttribute('data-notice-id'),'page-204');
  await page.locator('#new-notice-admin').click();await page.locator('#notice-title-input').fill('최초 응답 유실 합성 공지');
  await page.locator('#notice-body').fill('입력과 사진을 보존하고 중복 생성하지 않습니다.');
  await page.evaluate(()=>{historyFixture.loseSave=true});
  await page.locator('#notice-save-draft').click();
  await page.waitForFunction(()=>document.getElementById('notice-admin-message').textContent.startsWith('새 공지 저장 응답을 확인하지 못했습니다'));
  const createWrites=await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length);
  await page.locator('#notice-save-draft').click();
  assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='save_notice').length),createWrites,'unknown initial ID must never cause duplicate create');
  assert.equal(await page.locator('#notice-title-input').inputValue(),'최초 응답 유실 합성 공지');
  // Exercise the same existing recovery renderer for schedule and guidance with synthetic records.
  await page.evaluate(()=>{
   const original=TaejangApp.rpc;
   window.trashFixtures={schedule_item:{id:'synthetic-schedule',title:'합성 일정',status:'published'},staff_guidance:{id:'synthetic-guidance',title:'합성 안내',status:'published'}};
   for(const [type,prefix] of [['schedule_item','schedule'],['staff_guidance','guidance']]){
    const list=document.createElement('div');list.id=prefix+'-admin-list';document.getElementById('desktop-app-shell').append(list);
    const refresh=document.createElement('button');refresh.id='refresh-'+prefix+'-admin';document.body.append(refresh);
    const redraw=()=>{list.replaceChildren();if(!trashFixtures[type].archived_at){const card=document.createElement('article');card.className='admin-record-card';card.dataset.recordId=trashFixtures[type].id;card.textContent=trashFixtures[type].title;list.append(card);}TaejangOperationsDeleteControls.sync();};
    refresh.addEventListener('click',redraw);
   }
   TaejangApp.rpc=async(name,args={})=>{
    const type=name.includes('schedule')?'schedule_item':name.includes('guidance')?'staff_guidance':args.p_resource_type;
    const item=trashFixtures[type];
    if(item&&['list_manageable_schedules','list_manageable_staff_guidance'].includes(name))return item.archived_at?[]:[item];
    if(item&&name==='get_archived_recovery_items')return item.archived_at?[item]:[];
    if(item&&/^(archive|restore)_(schedule_item|staff_guidance)$/.test(name)){calls.push({name,args});item.archived_at=name.startsWith('archive')?new Date().toISOString():null;return {ok:true};}
    return original(name,args);
   };
   document.getElementById('refresh-schedule-admin').click();
   document.getElementById('refresh-guidance-admin').click();
  });
  for(const [type,prefix] of [['schedule_item','schedule'],['staff_guidance','guidance']]){
   const list=page.locator('#'+prefix+'-admin-list');
   await list.getByRole('button',{name:'삭제',exact:true}).click();
   await list.getByRole('heading',{name:'휴지통 1건'}).waitFor();
   await list.getByRole('button',{name:'복원',exact:true}).click();
   await list.getByRole('button',{name:'삭제',exact:true}).waitFor();
   assert.equal(await page.evaluate(type=>!!trashFixtures[type].archived_at,type),false);
   assert.equal(await page.evaluate(type=>calls.filter(c=>c.name==='restore_'+type).length,type),1);
  }
  assert.ok(await page.evaluate(()=>confirmations.some(text=>text.includes('휴지통')&&text.includes('복원할 수 있습니다'))));
  assert.deepEqual(errors,[]);
  console.log(`NOTICE_HISTORY_BROWSER_PASS:${width}${preview?':PREVIEW':':LOCAL'}`);
  await context.close();
 }
} finally { await browser.close();await new Promise(resolve=>server.close(resolve)); }
