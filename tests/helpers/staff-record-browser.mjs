import assert from 'node:assert/strict';
import path from 'node:path';

// Real management panels with synthetic records. Keep the archive list independent
// of the active list so the test can reorder records between display and action.
export async function verifyStaffRecords(browser, origin, options, output, width) {
  const page = await browser.newPage({viewport:{width,height:960}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, origin);
    if (url.pathname !== '/app/index.html') return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
    await route.fulfill({response,body});
  });
  try {
    for (const key of ['schedule','guidance']) {
      await page.goto(origin+'/app/index.html');
      await page.evaluate(({key,options}) => {
        const rows = ['first','second'].map(id=>({
          id, title:'직원 안전교육', status:'draft', category:'safety', display_order:1,
          target_scope:'department',target_department_id:'d2',schedule_type:'training',
          starts_at:'2026-12-16T00:00:00Z',updated_at:'2026-12-15T00:00:00Z',
          easy_text:'오전 교육입니다.',summary_easy:'교육 장소',body_easy:'회의실에서 진행합니다.'
        }));
        const type=key==='schedule'?'schedule_item':'staff_guidance';
        const listRpc=key==='schedule'?'list_manageable_schedules':'list_manageable_staff_guidance';
        window.confirm=()=>false;
        window.prompt=()=>'검수용 자료 정리';
        window.alert=()=>{};
        window.fixture={writes:[],loads:0,failRead:false,failWrite:false};
        window.TaejangApp={
          hasCapabilityContract:()=>true, can:code=>[key+'.manage','audit.target_history.read'].includes(code),
          getBoardDate:()=>'2026-12-15',refreshToday:async()=>{},
          async rpc(name,args) {
            if (name==='get_today_board_admin_options') return options;
            if (name===listRpc) {
              if (fixture.failRead) throw Error('OFFLINE');
              fixture.loads++;
              const visible=rows.filter(row=>!row.archived_at);
              return structuredClone(fixture.loads%2?visible:visible.reverse());
            }
            if (name==='list_manageable_schedules') return [];
            if (name==='get_archived_recovery_items') return structuredClone(rows.filter(row=>row.archived_at));
            if (name==='get_target_audit_trail') { fixture.history=args.p_target_id; return []; }
            if (!['save_','archive_','restore_'].some(prefix=>name===prefix+type)) throw Error(name);
            const id=args['p_'+key+'_id'];
            fixture.writes.push({name,id,args});
            await new Promise(resolve=>{fixture.release=resolve;});
            if (fixture.failWrite) return {ok:false,code:'FORBIDDEN'};
            if (fixture.invalid) return null;
            if (fixture.lost) {
              if (!id) rows.push({...rows[0],id:'created',title:args.p_title});
              throw new TypeError('Response lost after commit');
            }
            const row=rows.find(row=>row.id===id);
            if (name.startsWith('archive_')) row.archived_at='2026-12-15T00:00:00Z';
            if (name.startsWith('restore_')) row.archived_at=null;
            return {ok:true,id:id||'created'};
          }
        };
        document.querySelector('#desktop-app-shell').hidden=false;
        document.querySelector('#'+key+'-admin-panel').hidden=false;
      },{key,options});
      for (const file of ['staff-information-ui',key+'-admin','operations-delete-controls']) {
        await page.addScriptTag({url:origin+'/app/assets/'+file+'.js'});
      }
      await page.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready')));
      const list=page.locator('#'+key+'-admin-list'), form=page.locator('#'+key+'-form');
      const status=page.locator('#'+key+'-admin-message');
      const card=list.locator('[data-record-id="first"]');
      const input=page.locator('#'+key+'-title-input');
      const release=()=>page.evaluate(()=>{fixture.release();fixture.release=null;});
      const submitTwice=()=>form.evaluate(node=>{node.requestSubmit();node.requestSubmit();});
      const views=page.locator('#'+key+'-admin-panel .admin-view-switch');
      const browse=views.getByRole('button',{name:/목록$/});
      const write=views.getByRole('button',{name:/작성$|수정$/});
      await card.locator('[data-recovery-action=archive]').waitFor();
      assert.equal(await form.isVisible(),false);
      assert.equal(await browse.getAttribute('aria-pressed'),'true');
      assert.ok(await views.evaluate(v=>v.getBoundingClientRect().right<=innerWidth && [...v.children].every(b=>b.offsetHeight>=44)));
      assert.equal(await page.evaluate(()=>fixture.loads),1,'no second active query to pair cards by position');
      await card.locator('[data-target-audit-action]').click();
      assert.equal(await page.evaluate(()=>fixture.history),'first');
      await card.getByRole('button',{name:/수정$/}).click();
      await input.fill('수정 중인 안전교육');
      await page.locator('#'+key+'-reason').fill('시간 정정');
      await page.locator('#reset-'+key+'-form').click();
      assert.equal(await list.isVisible(),false);
      await browse.click();
      assert.equal(await form.isVisible(),false);
      await list.locator('[data-record-id="second"]').getByRole('button',{name:/수정$/}).click();
      await write.press('Enter');
      assert.equal(await write.getAttribute('aria-pressed'),'true');
      assert.equal(await input.inputValue(),'수정 중인 안전교육','declining discard keeps the draft');
      await page.evaluate(()=>{fixture.failWrite=true;});
      await submitTwice();
      assert.equal(await page.evaluate(()=>fixture.writes.length),1);
      await release();
      await page.getByText(/권한이 없습니다/).waitFor();
      assert.equal(await input.inputValue(),'수정 중인 안전교육');
      assert.equal(await page.locator('#'+key+'-target').inputValue(),'d2');
      await page.evaluate(()=>{fixture.failWrite=false;fixture.failRead=true;});
      await submitTwice();
      await release();
      const retry=status.getByRole('button',{name:'목록 새로고침'});
      await retry.waitFor();
      assert.match(await status.innerText(),/저장했습니다/);
      assert.equal(await list.isVisible(),false,'stale rows must be hidden');
      assert.equal(await input.inputValue(),'');
      await status.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,key+'-accepted-'+width+'.png')});
      await page.evaluate(()=>{fixture.failRead=false;window.confirm=()=>true;});
      await retry.click();
      await list.locator('[data-record-id="second"]:first-child [data-recovery-action=archive]').waitFor();
      assert.deepEqual(await page.evaluate(()=>fixture.writes.map(w=>[w.id,w.args.p_target_department_id])),
        [['first','d2'],['first','d2']],'refresh retries read only');
      const archive=card.locator('[data-recovery-action=archive]');
      await page.evaluate(()=>{window.confirm=()=>false;});
      await archive.click();
      assert.equal(await page.evaluate(()=>fixture.writes.length),2,'cancelling sends no mutation');
      await page.evaluate(()=>{window.confirm=()=>true;fixture.failWrite=true;});
      await archive.click();
      await release();
      await page.waitForFunction(()=>!document.querySelector('[data-record-id="first"] [data-recovery-action=archive]').disabled);
      await page.evaluate(()=>{fixture.failWrite=false;});
      for (const action of ['archive','restore']) {
        const button=action==='archive'?card.locator('[data-recovery-action=archive]'):list.locator('[data-recovery-action=restore]');
        await button.waitFor();
        await button.evaluate(el=>{el.click();el.click();});
        assert.equal(await page.evaluate(()=>fixture.writes.at(-1).id),'first');
        await release();
      }
      await card.locator('[data-recovery-action=archive]').waitFor();
      assert.equal(await page.evaluate(()=>fixture.writes.length),5,'one retry and one restore even on repeated clicks');
      await write.click();
      await input.fill('새 교육 안내');
      await page.locator('#'+key+'-scope').selectOption('company');
      await page.locator('#'+key+'-reason').fill('교육 등록');
      if (key==='schedule') {
        await page.locator('#schedule-easy-text').fill('회의실에서 진행합니다.');
      } else {
        await page.locator('#guidance-summary').fill('교육 장소');
        await page.locator('#guidance-body').fill('회의실에서 진행합니다.');
      }
      await submitTwice();
      assert.deepEqual(await page.evaluate(()=>fixture.writes.slice(5).map(w=>[w.id,w.args.p_title])),
        [[null,'새 교육 안내']],'only one create request');
      await release();
      await status.getByText(/저장했습니다/).waitFor();
      assert.equal(await input.inputValue(),'');

      assert.equal(await list.isVisible(),true);
      await write.click();
      await input.fill('직원 안전교육');
      await page.locator('#'+key+'-scope').selectOption('company');
      await page.locator('#'+key+'-reason').fill('교육 추가');
      for (const field of await form.locator('textarea:required').all()) await field.fill('오전 교육입니다.');
      const submit=form.locator('[type=submit]');
      const resend=form.getByRole('button',{name:'다시 저장',exact:true});
      const feedback=form.locator('[role=status]');
      const writes=()=>page.evaluate(()=>fixture.writes.length);
      const incomplete=page.locator(key==='schedule'?'#schedule-end-date':'#guidance-link-label');
      await incomplete.fill(key==='schedule'?'2026-12-16':'교육 자료');
      await submit.click();
      await feedback.getByText(/함께 입력/).waitFor();
      assert.equal(await writes(),6,'local validation does not start recovery');
      await incomplete.fill('');
      await page.evaluate(()=>{fixture.lost=true;fixture.failRead=true;window.confirm=()=>false;});
      await submitTwice();
      assert.equal(await writes(),7);
      await release();
      await feedback.getByText(/저장 여부/).waitFor();
      assert.equal(await list.isVisible(),false);
      assert.equal(await resend.isVisible(),false);
      assert.equal(await input.inputValue(),'직원 안전교육');
      await feedback.evaluate(el=>el.scrollIntoView({block:'center'}));
      await page.screenshot({path:path.join(output,key+'-offline-'+width+'.png')});
      await page.evaluate(()=>{fixture.failRead=false;});
      await submit.click();
      const created=list.locator('[data-record-id="created"]');
      await created.waitFor();
      assert.equal(await form.isVisible(),false);
      await write.click();
      await resend.waitFor();
      await feedback.evaluate(el=>el.scrollIntoView({block:'center'}));
      await page.screenshot({path:path.join(output,key+'-uncertain-'+width+'.png')});
      await input.fill('새 교육 안내 수정');
      await input.press('Enter');
      await created.waitFor();
      await write.click();
      await resend.click();
      assert.equal(await writes(),7,'recheck, Enter and cancelled retry must never repeat a write');
      assert.equal(await input.inputValue(),'새 교육 안내 수정');
      await page.evaluate(()=>{fixture.lost=false;fixture.invalid=true;window.confirm=()=>true;});
      await browse.click();
      await created.getByRole('button',{name:/수정$/}).click();
      assert.equal(await resend.isVisible(),false);
      await page.locator('#'+key+'-reason').fill('수정 사유');
      await submit.click();
      await release();
      await feedback.getByText(/저장 응답/).waitFor();
      assert.equal(await resend.isVisible(),false,'check the list before offering a retry');
      await submit.click();
      await created.waitFor();
      await write.click();
      await resend.waitFor();
      assert.equal(await page.locator('#'+key+'-target').inputValue(),'d2');
      await page.locator('#refresh-'+key+'-admin').click();
      await page.waitForFunction(key=>!document.getElementById('refresh-'+key+'-admin').disabled,key);
      await page.evaluate(key=>document.dispatchEvent(new CustomEvent('taejang-open-'+key+'-admin')),key);
      await page.waitForFunction(key=>!document.getElementById('refresh-'+key+'-admin').disabled,key);
      await write.click();
      assert.equal(await page.locator('#'+key+'-target').inputValue(),'d2','refresh retains the target');
      await page.evaluate(()=>{fixture.invalid=false;});
      await resend.click();
      await submitTwice();
      assert.deepEqual(await page.evaluate(()=>fixture.writes.slice(7).map(w=>w.id)),
        ['created','created'],'explicit retry keeps the same update ID and submits only once');
      await release();
      await status.getByText(/저장했습니다/).waitFor();
      assert.equal(await input.inputValue(),'');
      console.log('STAFF_RECORD_RECOVERY_PASS:'+key+':'+width);
    }
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}
