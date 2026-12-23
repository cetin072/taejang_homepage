// Real Chromium against the app shell and isolated PGlite. Synthetic companies only.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { applyParentCrm, createParentDatabase } from './helpers/erp-parent-pipeline-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createParentDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-pipeline');
await mkdir(shots, { recursive:true });

const ids = Array.from({ length:5 }, randomUUID);
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const names = ['A사', 'B사', 'C사', 'D사', 'E사'];
for (const [i, id] of ids.entries()) await db.rpc('erp_sales_parent_save', { p_id:id, p_revision:0, p_data:{ name:names[i],
  ...(i === 3 ? { status:'hold', status_note:'가상 보류 사유' } : {}) } });
const act = (company, days, data) => db.rpc('erp_sales_parent_record_activity', { p_id:randomUUID(), p_prospect_id:company,
  p_data:{ channel:'visit', occurred_at:ago(days), salesperson:'영업자 가', note:'가상 면담', ...data } });
await act(ids[0], 2, { next_action:'검토 자료 회신 확인', next_action_on:today });
await act(ids[1], 20, { next_action:'담당자 재연락' });
await act(ids[4], 1, {});
const stage = async (id, key, state, note) => {
  const { prospect } = await db.rpc('erp_sales_parent_detail', { p_id:id });
  await db.rpc('erp_sales_parent_save_stage', { p_id:id, p_revision:prospect.revision, p_stage:key, p_state:state,
    p_on:today, p_note:note });
};
await stage(ids[0], 'contact', 'confirmed', '가상 면담');
await stage(ids[0], 'material', 'progress', '보냄, 회신 대기');
for (const key of ['contact','material','review','verbal','contract','payment','register']) await stage(ids[4], key, 'confirmed', '가상 증빙');

const server = await startParentServer(db);
const { base } = server;
const browser = await chromium.launch({ executablePath:server.executablePath });
try {
  const page = await browser.newPage({ viewport:{ width:1440, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '?view=crm.parent_pipeline');
  const rows = page.locator('.ppl-item');
  const order = () => rows.evaluateAll(list => list.map(n => n.getAttribute('aria-label')));
  await rows.first().waitFor();
  const noOverflow = label => server.noOverflow(page, label);
  assert.deepEqual(await order(), ['C사', 'B사', 'A사'], 'never contacted, then 20 days, then healthy');
  assert.match(await page.locator('[data-company="' + ids[1] + '"]').innerText(), /20일 접촉 없음/);
  assert.equal(await page.locator('[data-company="' + ids[0] + '"] .is-warn').count(), 0);
  await noOverflow(1440);
  assert.match(await page.locator('#app-nav').innerText(), /고객·영업관리/);
  await page.screenshot({ path:path.join(shots, 'list-1440.png'), fullPage:true });
  await page.getByRole('button', { name:/^완료 1/ }).click();
  assert.deepEqual(await order(), ['E사']);
  await page.getByRole('button', { name:/^보류·종료 1/ }).click();
  assert.deepEqual(await order(), ['D사']);
  assert.equal(await page.locator('.ppl-item .is-warn').count(), 0);
  await page.getByRole('button', { name:/^진행 중 3/ }).click();

  // Failed save keeps the input, and the retry stores exactly one record.
  await page.getByRole('button', { name:'C사 활동 기록' }).click();
  const dialog = page.locator('dialog.ppl-dialog');
  await dialog.getByLabel('영업자 이름').fill('영업자 나');
  await dialog.getByLabel('전화').check();
  await dialog.getByLabel('한 줄 메모').fill('가상 전화 메모');
  await dialog.getByLabel('다음 행동').fill('안내 자료 발송');
  await dialog.getByRole('button', { name:'1주 뒤' }).click();
  await page.screenshot({ path:path.join(shots, 'activity-form-1440.png') });
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('한 줄 메모').inputValue(), '가상 전화 메모');
  assert.equal(await page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges()), true);
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.waitFor({ state:'detached' });
  assert.equal(await page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges()), false);
  await page.locator('[data-company="' + ids[2] + '"]').getByText('접촉 1회', { exact:false }).waitFor();

  await page.locator('[data-company="' + ids[2] + '"] [data-stage=payment]').click();
  await dialog.getByLabel('상태').selectOption('confirmed');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  assert.equal(await dialog.count(), 1, 'evidence note is required');
  await dialog.getByLabel('근거 메모').fill('가상 입금 확인');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });
  await page.locator('[data-company="' + ids[2] + '"] [data-stage=payment].is-confirmed').waitFor();

  await page.getByRole('button', { name:'회사 추가' }).click();
  await dialog.getByLabel('회사 이름').fill('F사');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });
  await rows.first().waitFor();
  assert.equal((await order())[0], 'F사');

  await page.getByRole('button', { name:'A사', exact:true }).click();
  await dialog.getByRole('heading', { name:'활동 기록 1건' }).waitFor();
  await dialog.getByRole('button', { name:'닫기' }).click();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height:844 });
    await noOverflow(width);
    assert.ok(await page.locator('.ppl-item').first().evaluate(n => n.getBoundingClientRect().right <= innerWidth), 'card fits ' + width);
    assert.ok(await page.locator('.ppl-stage-name').first().isVisible());
    await page.screenshot({ path:path.join(shots, `list-${width}.png`), fullPage:true });
    await page.getByRole('button', { name:'A사 활동 기록' }).click();
    assert.ok(await dialog.evaluate(n => n.scrollWidth <= n.clientWidth), 'form fits ' + width);
    await page.screenshot({ path:path.join(shots, `activity-form-${width}.png`) });
    await dialog.getByRole('button', { name:'닫기' }).click();
  }

  await applyParentCrm(db);
  await db.raw(await readFile('supabase/migrations/20261222150038_erp_parent_materials.sql', 'utf8'));
  const mailed = randomUUID();
  await db.rpc('erp_sales_parent_save', { p_id:mailed, p_revision:0, p_data:{ name:'모의회사',
    info_source:'경남경총 회원사 명단', memo:'[1차 등기우편 발송 완료] [가상회사 통합 발송]' } });
  await stage(mailed, 'material', 'progress', '가상 발송 근거');
  await db.rpc('erp_sales_parent_save', { p_id:randomUUID(), p_revision:0, p_data:{
    name:'제외회사', status:'closed', status_note:'기존 모회사 · 제외',
    info_source:'경남경총 회원사 명단', memo:'[1차 등기우편 발송 완료]' } });
  await db.rpc('erp_sales_parent_save', { p_id:randomUUID(), p_revision:0, p_data:{ name:'제외회사 등재' } });
  await db.raw(`update private.erp_parent_prospects set owner='가상 담당자', counterpart='기존 창구' where name='A사';
    update private.erp_parent_prospects set document_company_id='beomhan' where name='제외회사 등재'`);
  await page.reload();
  const panel = page.locator('.ppl-panel');
  await panel.getByText('문서 준비', { exact:true }).waitFor();
  assert.deepEqual(await page.locator('.ppl-groups b').allTextContents(), ['7','5','1','1','1','1']);
  assert.match(await page.locator('.ppl-head').innerText(), /전체 7곳 · 1차 등기 발송 1곳/);
  assert.equal(await page.locator('[data-group="done"]').count(), 0);
  assert.equal(await page.locator('.ppl-filters').isVisible(), false);
  assert.equal(await page.locator('input[name=search]').isVisible(), true);
  assert.equal((await rows.first().innerText()).match(/접촉 기록 없음/g)?.length, 1);
  for (const width of [320,390,900,1440]) {
    await page.setViewportSize({ width,height:900 });
    await noOverflow(width);
    assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth), 'panel fits ' + width);
    await page.screenshot({ path:path.join(shots, `workspace-${width}.png`), fullPage:true });
  }
  assert.ok(await panel.evaluate(n => n.getBoundingClientRect().left >= document.querySelector('.ppl-table').getBoundingClientRect().right));
  const search = page.locator('input[name=search]');
  assert.equal(await page.locator('.ppl-head h2').count(), 0);
  const selectedColors = await page.locator('.ppl-results [aria-pressed=true]').evaluateAll(nodes =>
    nodes.map(n => [getComputedStyle(n).backgroundColor, getComputedStyle(n).color]));
  assert.equal(selectedColors.length, 3);
  for (const colors of selectedColors) assert.deepEqual(colors, ['rgb(233, 240, 251)', 'rgb(31, 67, 122)']);
  assert.doesNotMatch(await page.locator('.ppl-results').innerText(), /false|undefined/);
  assert.match(await page.locator('.ppl-excluded').innerText(), /등재 대기 1곳/);
  await page.locator('[data-group="ready"]').click();
  assert.deepEqual(await order(), ['E사']);
  assert.ok(await page.locator('[data-group="ready"]:focus').count());
  await search.fill('A사');
  assert.deepEqual(await order(), []);
  await search.fill('');
  assert.deepEqual(await order(), ['E사']);
  await page.locator('[data-group="pending"]').click();
  assert.match(await page.locator('.ppl-results > .ppl-hint').innerText(), /직접 접촉/);
  assert.deepEqual(await order(), ['모의회사']);
  await page.locator('.ppl-period.is-unknown').click();
  assert.ok(await page.locator('.ppl-period.is-unknown:focus').count());
  await page.locator('[data-group="active"]').click();
  const changed = () => page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges());
  const year = panel.locator('.ppl-materials input[name=year]');
  await page.locator(`[data-company="${ids[0]}"]`).click();
  await year.fill('2025');
  assert.equal(await changed(), true);
  await page.locator(`[data-company="${ids[1]}"]`).click();
  assert.equal(await year.inputValue(), '');
  assert.equal(await changed(), true);
  await search.fill('A사');
  assert.equal(await year.inputValue(), '2025');
  await panel.getByRole('button', { name:'활동', exact:true }).click();
  assert.equal(await changed(), true);
  await panel.getByRole('button', { name:'자료', exact:true }).click();
  assert.equal(await year.inputValue(), '2025');
  page.once('dialog', d => d.accept());
  await panel.getByRole('button', { name:'임시 입력 폐기' }).click();
  assert.equal(await changed(), false);
  await search.fill('');
  await page.locator('[data-group="paused"]').click();
  assert.deepEqual(await order(), ['D사']);
  await page.locator('[data-group="active"]').click();
  await page.getByRole('button', { name:'E사', exact:true }).click();
  await panel.getByText('등재 대기', { exact:true }).waitFor();
  await panel.getByRole('button', { name:'활동', exact:true }).click();
  await panel.getByRole('button', { name:'E사 월간 용역 서류에 등재' }).waitFor();
  await page.locator('input[name=search]').fill('제외회사');
  assert.deepEqual(await order(), []);
  await page.locator('input[name=search]').fill('');
  await page.locator('[data-group="mail"]').click();
  assert.deepEqual(await order(), ['모의회사']);
  await page.locator('input[name=search]').fill('A사');
  assert.deepEqual(await order(), ['A사']);
  await panel.getByRole('heading', { name:'A사', exact:true }).waitFor();
  await panel.getByRole('button', { name:'활동', exact:true }).click();
  await panel.getByText('활동 이력 1건').waitFor();
  await panel.locator('[data-stage=material]').click();
  assert.equal(await dialog.getByLabel('근거 메모').inputValue(), '보냄, 회신 대기');
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.getByRole('button', { name:'A사 활동 기록' }).click();
  const memo = dialog.getByLabel('한 줄 메모');
  const person = dialog.getByLabel('영업자 이름');
  assert.equal(await person.inputValue(), '');
  assert.equal(await dialog.locator('[name=channel]:checked').count(), 0);
  assert.equal(await dialog.locator('[name=company] option').count(), 7);
  assert.equal(await dialog.getByLabel('관련 단계').inputValue(), 'material');
  assert.equal(await dialog.getByLabel('상대 창구').inputValue(), '기존 창구');
  assert.equal(await dialog.locator('[name=next_action_on]').inputValue(), today);
  await dialog.getByLabel('활동 유형').selectOption('report');
  assert.equal(await dialog.getByLabel('보고 대상').inputValue(), '');
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), '');
  assert.equal(await dialog.locator('[name=next_action_on]').inputValue(), '');
  await dialog.getByLabel('활동 유형').selectOption('contact');
  assert.equal(await dialog.getByLabel('상대 창구').inputValue(), '기존 창구');
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), '검토 자료 회신 확인');
  await dialog.getByRole('button', { name:'담당자 가상 담당자 선택' }).click();
  assert.equal(await person.inputValue(), '가상 담당자');
  await dialog.getByLabel('전화').check();
  await memo.fill('A사 전용');
  await person.fill('가상 수행자');
  await dialog.getByLabel('관련 단계').selectOption('review');
  await dialog.getByLabel('상대 창구').fill('A 창구');
  await dialog.locator('[name=next_action]').fill('A사 다음 일정');
  await dialog.locator('[name=company]').selectOption(ids[1]);
  await dialog.getByRole('button', { name:'마지막 영업자 영업자 가 선택' }).waitFor();
  assert.equal(await memo.inputValue(), '');
  assert.equal(await person.inputValue(), '');
  assert.equal(await dialog.getByLabel('관련 단계').inputValue(), '');
  assert.notEqual(await dialog.getByLabel('상대 창구').inputValue(), 'A 창구');
  assert.notEqual(await dialog.locator('[name=next_action]').inputValue(), 'A사 다음 일정');
  await person.fill('B사 초안');
  await memo.fill('B사 작성 중');
  await dialog.getByLabel('전화').check();
  page.once('dialog', d => d.dismiss());
  await memo.press('Control+Enter');
  assert.equal(await memo.inputValue(), 'B사 작성 중');
  await dialog.locator('[name=company]').selectOption(ids[0]);
  assert.equal(await person.inputValue(), '가상 수행자');
  assert.equal(await memo.inputValue(), 'A사 전용');
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), 'A사 다음 일정');
  page.once('dialog', d => d.accept());
  await act(ids[0], 0, { next_action:'다른 화면 일정', next_action_on:today });
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.getByText('다른 화면에서 변경되었습니다.', { exact:false }).waitFor();
  assert.equal(await memo.inputValue(), 'A사 전용');
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.getByText('활동 이력 2건').waitFor();
  const detailA = () => db.rpc('erp_sales_parent_detail', { p_id:ids[0] });
  // Hold the list request after a committed activity, including one failed reload.
  const addCompany = page.getByRole('button', { name:'회사 추가' });
  for (const status of ['등기 발송','배달','담당자 수신','회신']) {
    await panel.getByRole('button', { name:'등기 상태 기록' }).click();
    await dialog.locator('select[name=postal]').selectOption(status);
    assert.equal(await person.inputValue(), '');
    await dialog.getByRole('button', { name:'담당자 가상 담당자 선택' }).click();
    assert.equal(await person.inputValue(), '가상 담당자');
    assert.equal(await dialog.getByLabel('상대 창구').isVisible(), status === '회신');
    if (status === '회신') assert.equal(await dialog.getByLabel('다음 행동').inputValue(), '다른 화면 일정');
    await person.fill('가상 수행자');
    await dialog.getByLabel('확인 근거').fill('가상 근거');
    const delayed = status === '등기 발송' || status === '배달';
    if (delayed) await page.evaluate(fail => {
      const rpc = window.TaejangApp.rpc;
      window.TaejangApp.rpc = async (name, params) => {
        if (name === 'erp_sales_parent_list') {
          window.TaejangApp.rpc = rpc;
          await new Promise(resolve => { window.releaseList = resolve; });
          if (fail) throw new Error('synthetic list failure');
        }
        return rpc(name, params);
      };
    }, status === '배달');
    await dialog.getByRole('button', { name:'기록 저장' }).click();
    await dialog.waitFor({ state:'detached' });
    if (delayed) {
      await page.waitForFunction(() => Boolean(window.releaseList));
      try {
        assert.equal(await addCompany.isVisible(), false, 'cannot start a new edit before the list refresh completes');
        assert.equal(await page.getByText('유치 현황을 불러오는 중…').isVisible(), true);
      } finally {
        await page.evaluate(() => { window.releaseList(); delete window.releaseList; });
      }
      if (status === '배달') {
        await page.getByText('유치 현황을 불러오지 못했습니다.').waitFor();
        await page.getByRole('button', { name:'다시 시도' }).click();
      }
      await addCompany.click();
      await dialog.getByLabel('회사 이름').fill('재조회 후 입력');
      assert.equal(await changed(), true);
      page.once('dialog', d => d.accept());
      await dialog.getByRole('button', { name:'닫기' }).click();
    }
    await panel.locator('.ppl-postal').getByText(`[등기 상태 · ${status}] 가상 근거`).waitFor();
    const { prospect, activities } = await detailA();
    assert.equal(activities.filter(a => a.note === `[등기 상태 · ${status}] 가상 근거`).length, 1);
    assert.equal(prospect.contact_count, status === '회신' ? 3 : 2);
    assert.equal(prospect.next_action, '다른 화면 일정');
    assert.equal(prospect.next_action_on, today);
  }
  assert.equal((await detailA()).prospect.kind_counts.reply, 1);
  await page.locator('input[name=search]').fill('');
  await page.setViewportSize({ width:320,height:844 });
  await page.getByRole('button', { name:'세부 필터' }).click();
  await page.locator('select[name=mailing]').selectOption('pending');
  await page.getByRole('button', { name:'세부 필터 · 1개 적용' }).click();
  assert.equal(await page.locator('.ppl-filters').isVisible(), false);
  assert.deepEqual(await order(), ['모의회사']);
  assert.match(await rows.innerText(), /1차 등기 · 통합 발송 완료/);
  assert.match(await rows.innerText(), /등기 수신·회신 미확인/);
  assert.match(await rows.innerText(), /직접 대화 기록 없음/);
  await noOverflow(320);
  await page.getByRole('button', { name:'모의회사', exact:true }).click();
  await panel.getByRole('heading', { name:'모의회사', exact:true }).waitFor();
  assert.ok(await panel.evaluate(n => n === document.activeElement && n.getBoundingClientRect().top < innerHeight / 2));
  await page.screenshot({ path:path.join(shots,'selected-320.png') });
  await panel.getByRole('button', { name:'목록으로' }).click();
  assert.ok(await rows.evaluate(n => n === document.activeElement));
  await rows.click();
  await panel.getByRole('button', { name:'자료', exact:true }).click();
  await panel.getByRole('button', { name:'모의회사 활동 기록' }).click();
  assert.equal(await dialog.locator('[name=company]').inputValue(), mailed);
  await dialog.getByRole('button', { name:'어제 같은 시각' }).click();
  assert.equal((await dialog.locator('[name=at]').inputValue()).slice(0,10), new Date(Date.parse(today)-86400000).toISOString().slice(0,10));
  await person.fill('가상 수행자');
  await dialog.getByLabel('전화').check();
  await memo.fill('저장 실패 시 유지');
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await noOverflow('quick-activity');
  await dialog.evaluate(n => n.scrollTop = 0);
  assert.ok(await dialog.getByRole('button', { name:'기록 저장' }).evaluate(n => n.getBoundingClientRect().bottom <= innerHeight));
  await page.screenshot({ path:path.join(shots,'quick-activity-320.png') });
  await memo.press('Control+Enter');
  await dialog.locator('.ppl-error:visible').waitFor();
  assert.equal(await memo.inputValue(), '저장 실패 시 유지');
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.getByRole('button', { name:'상세 보기' }).click();
  await dialog.getByText('통합 발송 완료 · 등기 수신·회신 미확인').waitFor();
  assert.match(await dialog.innerText(), /가상 발송 근거/);
  await dialog.getByRole('button', { name:'닫기' }).click();
  await stage(mailed, 'material', 'confirmed', '별도 자료 회신 확인');
  await page.reload();
  await page.getByRole('button', { name:'세부 필터' }).click();
  await page.locator('select[name=mailing]').selectOption('pending');
  assert.deepEqual(await order(), []);
  await page.locator('select[name=mailing]').selectOption('sent');
  assert.match(await rows.innerText(), /자료 단계 확인됨 · 등기 수신 여부 별도 확인/);

  const denied = await browser.newPage();
  await denied.goto(base + '?view=crm.parent_pipeline&actor=lead');
  await denied.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();
  assert.equal(await denied.locator('[data-menu-key="crm.parent_pipeline"]:visible').count(), 0);
  assert.deepEqual(errors, []);
  await checkOutcomeForms(browser);
  console.log('parent pipeline browser checks passed; screenshots in ' + shots);
} finally { await browser.close(); server.close(); await db.close(); }

async function checkOutcomeForms(browser) {
  const db=await createParentDatabase();
  try {
await applyParentCrm(db);
await db.raw(await readFile('supabase/migrations/20261222150038_erp_parent_materials.sql','utf8'));
await db.raw(await readFile('supabase/migrations/20261223053000_erp_parent_activity_results.sql','utf8'));
for(const width of [1366,390,320]){
 const page=await browser.newPage({viewport:{width,height:830}});
 page.setDefaultTimeout(3500);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('invoke',(n,p)=>db.rpc(n,p));
 await page.route('**/*',async r=>{
 const path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><main></main><script type=module>window.TaejangApp={rpc:window.invoke};import {mountParentPipeline} from "/app/assets/erp-parent-pipeline.mjs";await mountParentPipeline(document.querySelector("main"))</script>'});
 if(!/^\/app\/assets\/erp-parent-[a-z-]+\.(mjs|css)$/.test(path))return r.abort();
 return r.fulfill({contentType:path.endsWith('.css')?'text/css':'text/javascript',body:await readFile('.'+path)});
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
  } finally { await db.close(); }
}
