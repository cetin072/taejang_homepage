// Real Chromium against the app shell and isolated PGlite. Synthetic companies only.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { applyParentCrm, applyStageSteps, createParentDatabase } from './helpers/erp-parent-pipeline-db.mjs';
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
  await dialog.getByLabel('활동한 사람 (실제 수행자)').fill('영업자 나');
  await dialog.getByLabel('전화').check();
  await dialog.getByLabel('한 줄 메모').fill('가상 전화 메모');
  await dialog.getByLabel('다음 주').check();
  await dialog.locator('details > summary').filter({ hasText:'고급 설정' }).click();
  await dialog.getByLabel('다음 행동').fill('안내 자료 발송');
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
  await dialog.locator('[name=state][value=confirmed]').check();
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
  await dialog.locator('.ppl-event').getByText('가상 면담', { exact:true }).waitFor();
  assert.equal(await dialog.locator('.ppl-event').count(), 1);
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
  await db.rpc('erp_sales_parent_save_materials', { p_id:ids[1], p_revision:0, p_draft:{},
    p_document:{ id:randomUUID(), direction:'received', name:'B사 회신 자료', version:'v1',
      date:today, url:null, notes:'가상 메모', draft:{} } });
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
  await page.setViewportSize({ width:1440, height:900 });
  await page.reload();
  const panel = page.locator('.ppl-panel');
  const tab = key => panel.locator(`.ppl-switch [data-tab="${key}"]`);
  const more = panel.locator('.ppl-more');
  const openMore = async () => {
    if (!await more.evaluate(node => node.open)) await more.locator(':scope > summary').click();
  };
  const events = panel.locator('.ppl-timeline .ppl-event');
  await tab('activity').waitFor();
  assert.deepEqual(await panel.locator('.ppl-switch [data-tab]').allInnerTexts(), ['활동 이력','자료함','회사 정보']);
  assert.equal(await tab('activity').getAttribute('aria-pressed'), 'true');
  assert.equal(await panel.locator('[data-stage]:visible').count(), 0);
  assert.equal(await more.evaluate(node => node.open), false);
  assert.equal(await panel.locator('.ppl-materials').isVisible(), false);
  assert.deepEqual(await page.locator('.ppl-groups b').allTextContents(), ['5','1','1','7']);
  assert.match(await page.locator('.ppl-head').innerText(), /전체 7곳 · 1차 등기 발송 1곳/);
  assert.equal(await page.locator('[data-group="done"]').count(), 0);
  assert.equal(await page.locator('.ppl-filters').isVisible(), false);
  assert.equal(await page.locator('input[name=search]').isVisible(), true);
  assert.equal((await rows.first().innerText()).match(/접촉 기록 없음/g)?.length, 1);
  for (const width of [320,390,900,1200,1440]) {
    await page.setViewportSize({ width,height:900 });
    await noOverflow(width);
    if (width <= 390) assert.equal(await panel.isVisible(), false, 'mobile starts on list');
    else assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth), 'panel fits ' + width);
    await page.screenshot({ path:path.join(shots, `workspace-${width}.png`), fullPage:true });
  }
  assert.ok(await panel.evaluate(n => n.getBoundingClientRect().left >= document.querySelector('.ppl-table').getBoundingClientRect().right));
  const search = page.locator('input[name=search]');
  assert.equal(await page.locator('.ppl-head h2').count(), 0);
  const selectedColors = await page.locator('.ppl-results [aria-pressed=true]').evaluateAll(nodes =>
    nodes.map(n => [getComputedStyle(n).backgroundColor, getComputedStyle(n).color]));
  assert.equal(selectedColors.length, 3);
  assert.equal(await page.locator('.ppl-item.is-selected').count(), 1);
  assert.equal(await page.locator('.ppl-item.is-selected').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(233, 240, 251)');
  assert.equal(await page.locator('.ppl-item.is-selected .ppl-pick').getAttribute('aria-pressed'), 'true');
  for (const colors of selectedColors.filter(([background]) => background !== 'rgba(0, 0, 0, 0)')) assert.deepEqual(colors, ['rgb(233, 240, 251)', 'rgb(31, 67, 122)']);
  assert.doesNotMatch(await page.locator('.ppl-results').innerText(), /false|undefined/);
  assert.match(await page.locator('.ppl-excluded').innerText(), /등재 대기 1곳/);
  // 등재 대기는 협의 진행 안의 조건이고, 검색하면 전체에서 찾는다.
  await page.locator('[data-ready-only]').click();
  assert.deepEqual(await order(), ['E사']);
  assert.ok(await page.locator('[data-ready-only]:focus').count());
  await search.fill('A사');
  assert.deepEqual(await order(), ['A사']);
  await search.fill('');
  assert.equal(await page.locator('[data-ready-only]').count(), 0);
  await page.getByRole('button', { name:'세부 필터' }).click();
  await page.locator('[name=mailing]').selectOption('pending');
  assert.match(await page.locator('.ppl-results > .ppl-hint').innerText(), /직접 접촉/);
  assert.deepEqual(await order(), ['모의회사']);
  await page.locator('.ppl-period.is-unknown').click();
  assert.ok(await page.locator('.ppl-period.is-unknown:focus').count());
  await page.getByRole('button', { name:'초기화' }).click();
  const changed = () => page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges());
  const year = panel.locator('.ppl-materials input[name=year]');
  await page.locator(`[data-company="${ids[0]}"] .ppl-pick`).click();
  await panel.getByRole('heading', { name:'A사', exact:true }).waitFor();
  await panel.getByRole('button', { name:'자료 준비', exact:true }).click();
  await panel.getByText('문서 준비', { exact:true }).waitFor();
  await panel.locator('.pmt-editor:focus').waitFor();
  assert.equal(await tab('materials').getAttribute('aria-pressed'), 'true');
  await year.fill('2025');
  assert.equal(await changed(), true);
  await page.locator(`[data-company="${ids[1]}"] .ppl-pick`).click();
  await panel.getByRole('heading', { name:'B사', exact:true }).waitFor();
  assert.equal(await tab('activity').getAttribute('aria-pressed'), 'true');
  await tab('materials').click();
  assert.equal(await year.inputValue(), '');
  const archive = panel.locator('.pmt-history');
  await archive.getByText(/B사 회신 자료/).first().waitFor();
  assert.ok(await archive.evaluate(node => node.open));
  await panel.getByRole('button', { name:'자료 준비', exact:true }).click();
  await panel.locator('.pmt-editor:focus').waitFor();
  assert.equal(await archive.evaluate(node => node.open), false);
  await tab('materials').click();
  assert.ok(await archive.evaluate(node => node.open));
  assert.equal(await changed(), true);
  await search.fill('A사');
  await panel.getByRole('heading', { name:'A사', exact:true }).waitFor();
  await tab('materials').click();
  assert.equal(await year.inputValue(), '2025');
  await tab('activity').click();
  assert.equal(await changed(), true);
  await tab('materials').click();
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
  await tab('activity').click();
  await panel.getByRole('button', { name:'E사 월간 용역 서류에 등재' }).waitFor();
  await page.locator('input[name=search]').fill('제외회사');
  assert.deepEqual(await order(), []);
  await page.locator('input[name=search]').fill('');
  await page.locator('[data-group="mail"]').click();
  assert.deepEqual(await order(), ['모의회사']);
  await page.locator('input[name=search]').fill('A사');
  assert.deepEqual(await order(), []);
  await page.getByRole('button', { name:'전체에서 찾기' }).click();
  assert.deepEqual(await order(), ['A사']);
  await panel.getByRole('heading', { name:'A사', exact:true }).waitFor();
  await tab('info').click();
  assert.match(await panel.innerText(), /기존 창구/);
  await tab('activity').click();
  await events.getByText('가상 면담', { exact:true }).waitFor();
  await panel.getByText('활동 이력 1건', { exact:true }).waitFor();
  const countHelp = panel.getByRole('button', { name:'활동 건수와 접촉 횟수 차이' });
  const explanation = panel.getByText(/접촉 횟수에서는 소개·보고·인계/);
  assert.equal(await countHelp.getAttribute('aria-expanded'), 'false');
  await countHelp.click();
  await explanation.waitFor();
  assert.equal(await countHelp.getAttribute('aria-expanded'), 'true');
  await countHelp.click();
  assert.equal(await explanation.isVisible(), false);
  assert.equal(await events.count(), 1);
  assert.match(await panel.locator('.ppl-todo').innerText(), /검토 자료 회신 확인/);
  await openMore();
  await more.getByRole('button', { name:'인계 기록' }).waitFor();
  assert.equal(await more.getByRole('button', { name:'정보 수정' }).count(), 0);
  // 새 단계가 없는 서버에서는 산입 칸을 숨기고, 자료 근거는 제안·협의에서 확인한다.
  const phases = page.locator('[data-company="' + ids[0] + '"] .ppl-phase');
  assert.deepEqual(await phases.evaluateAll(nodes => nodes.map(n => n.dataset.stage)), ['contact','review','verbal','contract','payment','register']);
  await phases.nth(1).click();
  assert.equal(await dialog.locator('[name=state]:checked').inputValue(), 'progress');
  assert.match(await dialog.innerText(), /자료 발송 기록.*보냄, 회신 대기/);
  assert.equal(await dialog.locator('[name=step]').count(), 0);
  await dialog.getByRole('button', { name:'닫기' }).click();
  await openMore();
  await more.getByRole('button', { name:'단계별 근거' }).click();
  assert.match(await dialog.innerText(), /자료 발송·수신[\s\S]*보냄, 회신 대기/);
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.getByRole('button', { name:'A사 활동 기록' }).click();
  const memo = dialog.getByLabel('한 줄 메모');
  const person = dialog.getByLabel('활동한 사람 (실제 수행자)');
  const fast = dialog.locator('form.ppl-fast');
  const advanced = fast.locator('details > summary').filter({ hasText:'고급 설정' });
  await fast.waitFor();
  assert.equal(await person.inputValue(), '가상 담당자');
  assert.equal(await dialog.locator('[name=at]').isVisible(), false);
  assert.equal(await fast.getByLabel('유지').isChecked(), true);
  await advanced.click();
  assert.equal(await dialog.locator('[name=at]').isVisible(), true);
  assert.equal(await dialog.locator('[name=channel]:checked').count(), 0);
  assert.equal(await dialog.locator('[name=company] option').count(), 7);
  assert.equal(await dialog.getByLabel('관련 단계').inputValue(), '', '지난 단계를 새 활동에 물려주지 않는다');
  assert.equal(await dialog.getByLabel('상대 창구').inputValue(), '기존 창구');
  assert.equal(await dialog.locator('[name=next_action_on]').inputValue(), today);
  await dialog.getByLabel('활동 유형').selectOption('report');
  assert.equal(await dialog.getByLabel('보고 대상').inputValue(), '');
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), '');
  assert.equal(await dialog.locator('[name=next_action_on]').inputValue(), '');
  await dialog.getByLabel('활동 유형').selectOption('contact');
  assert.equal(await dialog.getByLabel('상대 창구').inputValue(), '기존 창구');
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), '검토 자료 회신 확인');
  await dialog.getByLabel('전화').check();
  await memo.fill('A사 전용');
  await person.fill('가상 수행자');
  await dialog.getByLabel('관련 단계').selectOption('review');
  await dialog.getByLabel('상대 창구').fill('A 창구');
  await dialog.locator('[name=next_action]').fill('A사 다음 일정');
  await advanced.click();
  await dialog.locator('[name=next_action]').waitFor({ state:'hidden' });
  await advanced.click();
  assert.equal(await dialog.locator('[name=next_action]').inputValue(), 'A사 다음 일정');
  await dialog.locator('[name=company]').selectOption(ids[1]);
  await dialog.getByRole('button', { name:'마지막 수행자 영업자 가 선택' }).waitFor();
  assert.equal(await memo.inputValue(), '');
  assert.equal(await person.inputValue(), '');
  assert.equal(await dialog.getByLabel('관련 단계').inputValue(), '');
  assert.notEqual(await dialog.getByLabel('상대 창구').inputValue(), 'A 창구');
  assert.notEqual(await dialog.locator('[name=next_action]').inputValue(), 'A사 다음 일정');
  await dialog.getByRole('button', { name:'마지막 수행자 영업자 가 선택' }).click();
  assert.equal(await person.inputValue(), '영업자 가');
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
  await events.nth(1).waitFor();
  await panel.getByText('활동 이력 2건', { exact:true }).waitFor();
  assert.equal(await events.count(), 2);
  const detailA = () => db.rpc('erp_sales_parent_detail', { p_id:ids[0] });
  // Hold the list request after a committed activity, including one failed reload.
  const addCompany = page.getByRole('button', { name:'회사 추가' });
  for (const status of ['등기 발송','배달','담당자 수신','회신']) {
    await openMore();
    await more.getByRole('button', { name:'등기 상태 기록' }).click();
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
    const postal = events.filter({ has:page.getByText('등기 · ' + status, { exact:true }) });
    await postal.getByText('가상 근거', { exact:true }).waitFor();
    const { prospect, activities } = await detailA();
    assert.equal(activities.filter(a => a.note === `[등기 상태 · ${status}] 가상 근거`).length, 1);
    assert.equal(prospect.contact_count, status === '회신' ? 3 : 2);
    assert.equal(prospect.next_action, '다른 화면 일정');
    assert.equal(prospect.next_action_on, today);
  }
  assert.equal((await detailA()).prospect.kind_counts.reply, 1);
  const todo = panel.locator('.ppl-todo');
  const before = await detailA();
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0,10);
  await todo.getByRole('button', { name:'일정 변경' }).click();
  await dialog.getByLabel('다음 행동').fill('재조회 확인용 일정');
  await dialog.getByRole('button', { name:'내일', exact:true }).click();
  await dialog.getByRole('button', { name:'일정 저장' }).click();
  await todo.locator('.ppl-one').getByText(/재조회 확인용 일정/).waitFor();
  assert.equal((await detailA()).prospect.next_action_on, tomorrow);
  await todo.getByRole('button', { name:'일정 지우기', exact:true }).click();
  await dialog.getByText(/재조회 확인용 일정/).waitFor();
  assert.equal((await detailA()).prospect.next_action, '재조회 확인용 일정');
  await dialog.getByRole('button', { name:'일정 지우기' }).click();
  await todo.getByRole('button', { name:'일정 등록' }).waitFor();
  const after = await detailA();
  assert.ok(!after.prospect.next_action && !after.prospect.next_action_on);
  assert.deepEqual(after.activities, before.activities);
  for (const key of ['contact_count','last_contact_at','stages','kind_counts','owner','counterpart','status']) {
    assert.deepEqual(after.prospect[key], before.prospect[key], key + ' unchanged by schedule edit and completion');
  }

  for (const [method, channel, prefix] of [
    ['카톡','other','[카톡] '], ['전화','phone',''], ['미팅','other','[미팅] '],
    ['메일','mail',''], ['자료 전달','other','[자료 전달] '], ['기타','other','']
  ]) {
    await panel.getByRole('button', { name:'A사 활동 기록' }).click();
    await fast.getByLabel(method, { exact:true }).check();
    const note = method + ' 격리 입력';
    await memo.fill(note);
    assert.equal(await fast.locator('[name=next_action_on]').isVisible(), false);
    if (method === '카톡') {
      await fast.getByLabel('내일', { exact:true }).check();
      assert.equal(await fast.locator('[name=next_action_on]').inputValue(), tomorrow);
      await fast.getByLabel('기존 일정 유지', { exact:true }).check();
      assert.equal(await fast.locator('[name=next_action_on]').inputValue(), '');
      await fast.getByLabel('직접 선택', { exact:true }).check();
      await fast.getByLabel('다음 날짜').fill(tomorrow);
    }
    await fast.getByRole('button', { name:'기록 저장' }).click();
    await events.getByText(note, { exact:true }).waitFor();
    const detail = await detailA();
    const written = detail.activities.filter(a => a.note === prefix + note);
    assert.equal(written.length, 1);
    assert.equal(written[0].channel, channel);
    assert.equal(written[0].salesperson, '가상 담당자');
    if (method === '미팅') assert.equal(written[0].kind, 'meeting');
    assert.equal(written[0].next_action_on, tomorrow, method + ' activity date');
    assert.equal(detail.prospect.next_action_on, tomorrow, method + ' prospect date after completion');
  }
  const performer = panel.locator('.ppl-history-head select[name=performer]');
  await performer.selectOption('가상 담당자');
  assert.equal(await events.count(), 6);
  await performer.selectOption('');
  assert.equal(await events.count(), before.activities.length + 6);

  // A new follow-up date must not inherit a customer's confirmation.
  const lines = '현장 방문 준비\n담당자 동행 확인';
  const confirmedAction = '[고객 약속 확정] ' + lines;
  await todo.getByRole('button', { name:'일정 변경' }).click();
  await dialog.getByLabel('일정 종류').selectOption('confirmed');
  await dialog.getByLabel('다음 행동').fill(lines);
  await dialog.getByLabel('다음 날짜').fill(today);
  await dialog.getByRole('button', { name:'일정 저장' }).click();
  await todo.getByText('고객 약속 확정', { exact:true }).waitFor();
  assert.equal((await detailA()).prospect.next_action, confirmedAction);
  await panel.getByRole('button', { name:'A사 활동 기록' }).click();
  await fast.getByLabel('전화', { exact:true }).check();
  await memo.fill('고객 약속 유지 확인');
  assert.ok(await fast.getByLabel('기존 일정 유지', { exact:true }).isChecked());
  for (const label of ['내일','다음 주','직접 선택']) {
    assert.ok(await fast.getByLabel(label, { exact:true }).isDisabled(), label);
  }
  await fast.getByText(/확정된 약속.*일정 변경/).waitFor();
  await advanced.click();
  const locked = fast.getByLabel('다음 행동');
  assert.equal(await locked.isEditable(), false);
  assert.equal(await locked.inputValue(), confirmedAction);
  await fast.getByRole('button', { name:'기록 저장' }).click();
  await events.getByText('고객 약속 유지 확인', { exact:true }).waitFor();
  const retained = await detailA();
  for (const record of [retained.prospect, retained.activities.find(a => a.note === '고객 약속 유지 확인')]) {
    assert.equal(record.next_action_on, today);
    assert.equal(record.next_action, confirmedAction);
  }
  await todo.getByRole('button', { name:'일정 변경' }).click();
  assert.equal(await dialog.getByLabel('다음 행동').inputValue(), lines);
  assert.equal(await dialog.getByLabel('일정 종류').inputValue(), 'confirmed');
  await dialog.getByRole('button', { name:'닫기' }).click();
  await page.locator('input[name=search]').fill('');
  await page.setViewportSize({ width:320,height:510 });
  const board = page.locator('.ppl-table');
  const lastRow = rows.last().locator('.ppl-pick');
  await lastRow.scrollIntoViewIfNeeded();
  assert.ok(await board.evaluate(node => node.scrollHeight - node.clientHeight <= 1), '좁은 화면 목록 안에는 따로 스크롤이 없다');
  const previousScroll = await page.evaluate(() => scrollY);
  assert.ok(previousScroll > 0, 'exercise a scrolled page');
  await lastRow.click();
  await panel.getByRole('button', { name:'목록으로' }).click();
  assert.equal(await page.evaluate(() => scrollY), previousScroll);
  assert.ok(await lastRow.evaluate(node => node === document.activeElement));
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
  assert.equal(await board.isVisible(), false);
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal(await tab('activity').isVisible(), true);
  await page.screenshot({ path:path.join(shots,'selected-320.png') });
  await panel.getByRole('button', { name:'목록으로' }).click();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await board.isVisible(), true);
  assert.ok(await rows.locator('.ppl-pick').evaluate(n => n === document.activeElement));
  await rows.locator('.ppl-pick').click();
  await tab('materials').click();
  await panel.getByRole('button', { name:'모의회사 활동 기록' }).click();
  assert.equal(await dialog.locator('[name=company]').inputValue(), mailed);
  await advanced.click();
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
  await openMore();
  await more.getByRole('button', { name:'단계별 근거' }).click();
  await dialog.getByText(/^자료 발송·수신 · 발송·준비 기록/).waitFor();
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
  await checkStageFlow(browser);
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
 assert.equal(await dialog.locator('[name=owner]').isVisible(),false,'처음에는 네 칸만 보인다');
 await dialog.locator('.ppl-more-fields > summary').click();
 for(const [key,value] of Object.entries({name:'Sample'+width,owner:'Manager',referrer:'Advisor',reward_candidate:'Advisor'}))
   await dialog.locator('[name='+key+']').fill(value);
 await save.click();
 await dialog.waitFor({state:'detached'});
 const id=(await db.rpc('erp_sales_parent_list')).items.find(i=>i.name==='Sample'+width).id;
 await page.getByText('활동 기록',{exact:true}).first().click();
 await page.locator('[name=company]').selectOption(id);
 await checkWidth();
 await dialog.getByLabel('전화', {exact:true}).check();
 assert.ok(await page.locator('[name=outcome]').isVisible(),'결과는 고급 설정 밖에 있다');
 assert.equal(await page.locator('[name=outcome] option[value=contract_draft]').count(),0,'이전 서버에는 새 결과를 보내지 않는다');
 await dialog.locator('details > summary').filter({hasText:'고급 설정'}).click();
 await page.locator('[name=kind]').selectOption('report');
 assert.ok(await page.locator('[name=outcome]').isDisabled());
 await page.locator('[name=kind]').selectOption('contact');
 await page.locator('[name=outcome]').selectOption('meeting_received');
 await dialog.getByText('진행표 반영 · 자료 수령 후 미팅 약속 → 접촉 확인, 자료 수신 기록, 제안·협의 진행').waitFor();
 await checkWidth();
 await page.locator('[name=salesperson]').fill('Visitor');
 await page.locator('[name=note]').fill('Received, meeting scheduled');
 await page.getByText('기록 저장',{exact:true}).click();
 await page.locator('[name=outcome]').waitFor({state:'detached'});
 const row=page.locator('.ppl-who').filter({hasText:'Sample'+width}).locator('..');
 await row.waitFor();
 assert.equal(await row.locator('.is-confirmed').count(),1);
 assert.equal(await row.locator('.is-progress').count(),1);
 const detail=await db.rpc('erp_sales_parent_detail',{p_id:id});
 assert.equal(detail.activities.length,1);
 assert.equal(detail.prospect.stages.material.state,'confirmed','자료 수신은 근거로 남는다');
 assert.equal(detail.prospect.reward_candidate,'Advisor');

 await row.locator('.ppl-pick').click();
 await page.locator('.ppl-switch [data-tab=info]').click();
 await page.getByText('기본 정보 수정',{exact:true}).click();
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
 await row.locator('.ppl-pick').click();
 await page.locator('.ppl-switch [data-tab=info]').click();
 await page.getByText('기본 정보 수정',{exact:true}).click();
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

// 2026-12-24 재검수 지적의 재현 순서를 그대로 확인한다.
async function checkFollowups({ page, dialog, panel, item, circle, submit, record, detail, make, setStage, mail, db }) {
  const toast = text => page.locator('.ppl-toast').filter({ hasText:text }).waitFor();
  const closed = () => dialog.waitFor({ state:'detached' });
  const pick = async (id, group = 'all') => {
    if (group === 'pending') await onlyPending(page);
    else { await clearPending(page); await page.locator('[data-group=' + group + ']').click(); }
    await item(id).locator('.ppl-pick').click();
  };
  const confirmStage = async (id, key, step) => {
    await circle(id, key).click();
    await dialog.locator('[name=state][value=confirmed]').check();
    if (step) await dialog.locator('[name=step][value=' + step + ']').check();
    await dialog.getByLabel('근거 메모').fill('가상 ' + key);
  };
  const post = await make('우편가', mail), next = await make('우편나', mail), flow = await make('흐름사'), promise = await make('확약사', { next_action:'[고객 약속 확정] 방문', next_action_on:today });
  await page.reload();
  await page.locator('.ppl-item').first().waitFor();

  // ① 메일은 결과 없이 저장되지 않고, 일반 안내는 접촉과 단계를 바꾸지 않는다.
  await record(post, '');
  await dialog.getByText(/결과를 꼭 골라야 합니다/).waitFor();
  await submit('기록 저장');
  assert.equal(await dialog.count(), 1);
  assert.equal(await dialog.locator('[name=outcome]').evaluate(n => n.validity.valueMissing), true);
  await dialog.getByLabel('전화', { exact:true }).check();
  assert.equal(await dialog.locator('[name=outcome]').evaluate(n => n.required), false);
  await dialog.getByLabel('자료 전달', { exact:true }).check();
  assert.equal(await dialog.locator('[name=outcome]').evaluate(n => n.required), true);
  await dialog.locator('[name=outcome]').selectOption('notice');
  await submit('기록 저장');
  await closed();
  await toast('일반 안내 발송 · 진행표 유지');
  const noticed = await detail(post);
  assert.deepEqual([noticed.contact_count, noticed.stages], [0, {}]);

  // ⑤ 미회신에서 답을 기록하면 목록에서는 빠져도 저장한 회사를 계속 보여 준다.
  await pick(post, 'pending');
  await panel.getByRole('button', { name:'우편가 활동 기록' }).click();
  await dialog.getByLabel('메일', { exact:true }).check();
  await dialog.getByLabel('한 줄 메모').fill('가상 회신');
  await dialog.locator('[name=salesperson]').fill('영업자');
  await dialog.locator('[name=outcome]').selectOption('connected');
  await submit('기록 저장');
  await closed();
  await toast('현재 목록에서는 빠졌습니다');
  assert.equal(await item(post).count(), 0);
  assert.equal(await item(next).count(), 1);
  await panel.getByRole('heading', { name:'우편가' }).waitFor();
  assert.equal(await page.locator('.ppl-item.is-selected').count(), 0);
  assert.match(await page.locator('.ppl-dropped').innerText(), /우편가 · 저장 후 현재 목록 조건에서 빠졌습니다/);
  await item(next).locator('.ppl-pick').click();
  await panel.getByRole('heading', { name:'우편나' }).waitFor();

  // ⑤ 모바일에서도 상세를 유지하고 목록으로 돌아올 수 있다.
  await page.setViewportSize({ width:390, height:844 });
  await onlyPending(page);
  await item(next).locator('.ppl-pick').click();
  await panel.getByRole('button', { name:'우편나 활동 기록' }).click();
  await dialog.getByLabel('전화', { exact:true }).check();
  await dialog.getByLabel('한 줄 메모').fill('가상 통화');
  await dialog.locator('[name=salesperson]').fill('영업자');
  await submit('기록 저장');
  await closed();
  await panel.getByRole('heading', { name:'우편나' }).waitFor();
  assert.ok(await panel.isVisible());
  await page.screenshot({ path:path.join(shots, 'dropped-390.png') });
  await panel.getByRole('button', { name:'목록으로' }).click();
  await page.locator('.ppl-dropped').getByRole('button', { name:'회사 열기' }).click();
  await panel.getByRole('heading', { name:'우편나' }).waitFor();
  await panel.getByRole('button', { name:'목록으로' }).click();
  await page.setViewportSize({ width:1440, height:900 });

  // ⑥ 상태나 구분을 바꾸면 이전 근거를 새 근거로 쓰지 않고, 되돌리면 복원한다.
  await record(flow, 'contract_draft');
  await submit('기록 저장');
  await closed();
  await circle(flow, 'contract').click();
  const memo = dialog.getByLabel('근거 메모');
  assert.match(await memo.inputValue(), /가상 계약서 발송/);
  await dialog.locator('[name=step][value=final]').check();
  assert.equal(await memo.inputValue(), '');
  await dialog.getByText(/이전 근거.*가상 계약서 발송/).waitFor();
  await dialog.locator('[name=step][value=draft]').check();
  assert.match(await memo.inputValue(), /가상 계약서 발송/);
  await dialog.locator('[name=step][value=final]').check();
  await submit('저장');
  await closed();
  assert.deepEqual([(await detail(flow)).stages.contract.step, (await detail(flow)).stages.contract.note], ['final','']);
  // ⑦ 저장 뒤 같은 동그라미로 돌아온다.
  await toast('계약 · 최종안 합의');
  assert.equal(await circle(flow, 'contract').evaluate(n => n === document.activeElement), true);

  // ④ 지난 활동은 저장 전후 모두 유지된 단계를 알린다.
  await record(flow, 'contract_draft');
  await dialog.getByText(/현재 상태가 바뀝니다: 계약 · 최종안 합의 → 초안 발송/).waitFor();
  await dialog.locator('details > summary').filter({ hasText:'고급 설정' }).click();
  await dialog.getByRole('button', { name:'어제 같은 시각' }).click();
  await dialog.getByText(/현재 상태\(계약 · 최종안 합의\)가 앞서 있어 그대로 유지됩니다/).waitFor();
  await submit('기록 저장');
  await toast('단계는 최신 상태(계약 · 최종안 합의) 유지');
  if (await dialog.count()) await dialog.getByRole('button', { name:'닫기' }).click();

  // ③ 확인할 때 할 일을 유지하거나 함께 완료하고, 두 번째 저장 실패를 정확히 알린다.
  assert.equal((await detail(flow)).next_action, '계약서 회신 확인');
  await pick(flow);
  await circle(flow, 'contract').click();
  assert.equal(await dialog.locator('[name=task]').first().isVisible(), false);
  await dialog.getByRole('button', { name:'닫기' }).click();
  await confirmStage(flow, 'contract');
  await dialog.getByText(/저장된 할 일.*계약서 회신 확인/).waitFor();
  assert.ok(await dialog.locator('[name=task][value=keep]').isChecked());
  await dialog.locator('[name=task][value=done]').check();
  await page.screenshot({ path:path.join(shots, 'stage-task-1440.png') });
  await page.evaluate(() => { const real = window.TaejangApp.rpc; window.TaejangApp.rpc = (name, params) => {
    if (name !== 'erp_sales_parent_save') return real(name, params);
    window.TaejangApp.rpc = real; return Promise.reject(new Error('synthetic failure')); }; });
  await submit('저장');
  await dialog.getByText(/계약 단계는 저장했습니다. 할 일 일정은 지우지 못해 그대로 남아 있습니다/).waitFor();
  let row = await detail(flow);
  assert.deepEqual([row.stages.contract.state, row.next_action], ['confirmed','계약서 회신 확인']);
  await dialog.getByRole('button', { name:'닫기' }).click();
  await confirmStage(flow, 'payment', 'first');
  await dialog.locator('[name=task][value=done]').check();
  await submit('저장');
  await closed();
  await toast('출자금 · 1차 입금');
  row = await detail(flow);
  assert.deepEqual([row.stages.payment.step, row.next_action, row.next_action_on], ['first','',null]);
  await pick(promise);
  await confirmStage(promise, 'contract');
  await dialog.getByText(/고객과 확정한 약속이라 그대로 유지합니다/).waitFor();
  assert.equal(await dialog.locator('[name=task]').count(), 0);
  await submit('저장');
  await closed();
  assert.equal((await detail(promise)).next_action, '[고객 약속 확정] 방문');

  // ② 증자분과 등재가 남으면 유치 완료로 보지 않는다.
  await pick(flow, 'active');
  await confirmStage(flow, 'register'); await submit('저장'); await closed();
  await confirmStage(flow, 'inclusion'); await submit('저장'); await closed();
  await panel.getByText('등재 대기', { exact:true }).waitFor();
  await panel.getByText('증자분 남음', { exact:true }).waitFor();
  assert.ok(await panel.locator('.ppl-todo').isVisible());
  assert.equal(await page.getByText(/유치 완료 \d+곳/).count(), 0);
  await page.screenshot({ path:path.join(shots, 'share-left-1440.png') });
  await db.raw("insert into public.monthly_client_document_company_defaults(company_id,company_key,legal_name,equity_share,contract_cap,payment_days,document_sequence,start_month) values('parent-" + flow + "','흐름사','흐름사',1,1,10,6,date '2027-01-01'); update private.erp_parent_prospects set document_company_id='parent-' || id where name='흐름사'");
  await page.reload();
  await pick(flow, 'active');
  await panel.getByText('증자분 남음', { exact:true }).waitFor();
  await confirmStage(flow, 'payment', 'full');
  await submit('저장');
  await closed();
  await page.locator('.ppl-dropped').getByText(/유치가 끝나 목록에서 빠졌습니다/).waitFor();
  await panel.getByRole('heading', { name:'흐름사' }).waitFor();
  console.log('PASS review followups');
}

// 미회신은 그룹이 아니라 세부 필터의 조건이다.
async function onlyPending(page, on = true) {
  const control = page.locator('[name=mailing]');
  if (!await control.isVisible()) await page.getByRole('button', { name:/^세부 필터/ }).click();
  await control.selectOption(on ? 'pending' : '');
}

async function clearPending(page) {
  const control = page.locator('[name=mailing]');
  if (await control.isVisible()) await control.selectOption('');
}

async function checkStageFlow(browser) {
  const db = await createParentDatabase();
  try {
    await applyParentCrm(db);
    await db.raw(await readFile('supabase/migrations/20261222150038_erp_parent_materials.sql', 'utf8'));
    // 안건이 없는 이전 서버에서 새 화면을 검사한다. 새 서버는 erp-parent-topics-browser가 맡는다.
    await applyStageSteps(db, { topics:false });
    const make = async (name, data = {}) => { const id = randomUUID();
      await db.rpc('erp_sales_parent_save', { p_id:id, p_revision:0, p_data:{ name, ...data } }); return id; };
    const mail = { info_source:'경남경총 회원사 명단', memo:'[1차 등기우편 발송 완료]' };
    const draft = await make('계약사', mail);
    const busy = await make('일정사', { next_action:'기존 할 일', next_action_on:today });
    const promised = await make('약속사', { next_action:'[고객 약속 확정] 방문', next_action_on:today });
    const verbal = await make('구두사', mail);
    const silent = await make('무응답사', mail);
    const joined = await make('등재사', { next_action:'공단 등록 확인', next_action_on:today });
    const setStage = async (id, key, state) => { const { prospect } = await db.rpc('erp_sales_parent_detail', { p_id:id });
      return db.rpc('erp_sales_parent_save_stage', { p_id:id, p_revision:prospect.revision, p_stage:key, p_state:state, p_on:today, p_note:'가상 근거' }); };
    await setStage(verbal, 'verbal', 'progress');
    for (const key of ['contract','payment','register']) await setStage(joined, key, 'confirmed');
    await db.raw(`insert into public.monthly_client_document_company_defaults(company_id,company_key,legal_name,equity_share,contract_cap,payment_days,document_sequence,start_month)
      values('parent-${joined}','등재사','등재사',1,1,10,5,date '2027-01-01');
      update private.erp_parent_prospects set document_company_id='parent-' || id where name='등재사'`);
    for (let i = 0; i < 25; i++) await make('목록사' + String(i).padStart(2,'0'));
    const detail = async id => (await db.rpc('erp_sales_parent_detail', { p_id:id })).prospect;

    const page = await browser.newPage({ viewport:{ width:1440, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
    page.setDefaultTimeout(5000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const calls = [];
    let writable = true;
    await page.exposeFunction('invoke', async (name, params) => {
      calls.push([name, params]);
      const result = await db.rpc(name, params);
      return name === 'erp_sales_parent_list' ? { ...result, can_write:writable } : result;
    });
    await page.route('**/*', async route => {
      const file = new URL(route.request().url()).pathname;
      if (file === '/') return route.fulfill({ contentType:'text/html', body:'<meta name="viewport" content="width=device-width"><main></main><script type=module>window.TaejangApp={rpc:window.invoke};import {mountParentPipeline} from "/app/assets/erp-parent-pipeline.mjs";await mountParentPipeline(document.querySelector("main"))</script>' });
      if (!/^\/app\/assets\/erp-parent-[a-z-]+\.(mjs|css)$/.test(file)) return route.abort();
      return route.fulfill({ contentType:file.endsWith('.css') ? 'text/css' : 'text/javascript', body:await readFile('.' + file) });
    });
    await page.goto('http://localhost/');
    const dialog = page.locator('dialog');
    const panel = page.locator('.ppl-panel');
    const item = id => page.locator('[data-company="' + id + '"]');
    const circle = (id, key) => item(id).locator('[data-stage=' + key + ']');
    const submit = name => dialog.getByRole('button', { name, exact:true }).click();
    await page.locator('.ppl-item').first().waitFor();
    assert.deepEqual(await page.locator('.ppl-labels span').allInnerTexts(), ['회사명','접촉','제안·협의','구두 확정','계약','출자금','주주명부','산입 시작','다음 일정']);
    assert.equal(await page.locator('button button').count(), 0, '버튼 안에 버튼을 두지 않는다');

    // 미회신은 접촉이나 구두 확정 이후 진행이 없는 회사만 남긴다.
    await onlyPending(page);
    assert.deepEqual((await page.locator('.ppl-item').evaluateAll(n => n.map(x => x.getAttribute('aria-label')))).sort(), ['계약사','무응답사']);
    await onlyPending(page, false);
    await page.locator('[data-group=active]').click();
    assert.doesNotMatch(await item(verbal).innerText(), /미확인/);

    // 동그라미 클릭과 키보드로 바로 바꾸고, 선택·탭·스크롤을 유지한다.
    const target = page.locator('.ppl-item').last();
    const targetId = await target.getAttribute('data-company');
    await item(targetId).locator('.ppl-pick').click();
    await panel.locator('[data-tab=info]').click();
    await page.locator('.ppl-table').evaluate(n => { n.scrollTop = n.scrollHeight; });
    const top = await page.locator('.ppl-table').evaluate(n => n.scrollTop);
    assert.ok(top > 0);
    assert.match(await circle(targetId, 'contract').getAttribute('aria-label'), /계약 · 시작 전 · 단계 변경/);
    await circle(targetId, 'contract').focus();
    await page.keyboard.press('Enter');
    assert.equal(await dialog.locator('[name=step]').first().isVisible(), false);
    await dialog.locator('[name=state][value=progress]').check();
    await dialog.locator('[name=step][value=negotiating]').check();
    assert.equal(await dialog.locator('[name=on]').inputValue(), today);
    await submit('저장');
    await dialog.waitFor({ state:'detached' });
    await page.locator('.ppl-toast').filter({ hasText:/계약 · 문구 조율/ }).waitFor();
    assert.equal(calls.filter(([name]) => name === 'erp_sales_parent_save_stage').at(-1)[1].p_step, 'negotiating');
    assert.ok(await item(targetId).evaluate(n => n.classList.contains('is-selected')));
    assert.equal(await panel.locator('[data-tab=info]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.ppl-table').evaluate(n => n.scrollTop), top);
    await panel.getByText('계약 · 문구 조율', { exact:true }).waitFor();

    // 진행 메모는 날인 근거로 그대로 저장되지 않는다.
    await circle(targetId, 'contract').click();
    await dialog.getByLabel('근거 메모').fill('조율 메모');
    await submit('저장');
    await dialog.waitFor({ state:'detached' });
    await circle(targetId, 'contract').click();
    await dialog.locator('[name=state][value=confirmed]').check();
    assert.equal(await dialog.getByLabel('근거 메모').inputValue(), '');
    await dialog.getByText(/이전 근거.*조율 메모/).waitFor();
    await dialog.getByLabel('근거 메모').fill('가상 날인본');
    await submit('저장');
    await dialog.waitFor({ state:'detached' });
    await circle(targetId, 'payment').click();
    await dialog.locator('[name=state][value=confirmed]').check();
    await submit('저장');
    assert.equal(await dialog.count(), 1, '1차·전액 구분과 근거가 필요하다');
    await dialog.locator('[name=step][value=first]').check();
    await dialog.getByLabel('근거 메모').fill('가상 1차 입금');
    await submit('저장');
    await dialog.waitFor({ state:'detached' });
    assert.equal((await detail(targetId)).stages.payment.step, 'first');

    // 계약서 발송 → 계약 진행, 접촉 집계 유지, 회신 확인 일정 제안.
    const record = async (id, outcome) => {
      await clearPending(page);
      await page.locator('[data-group=all]').click();
      await item(id).locator('.ppl-pick').click();
      await panel.getByRole('button', { name:(await item(id).getAttribute('aria-label')) + ' 활동 기록' }).click();
      await dialog.getByLabel('메일', { exact:true }).check();
      await dialog.getByLabel('한 줄 메모').fill('가상 계약서 발송');
      await dialog.locator('[name=salesperson]').fill('영업자');
      if (outcome) await dialog.locator('[name=outcome]').selectOption(outcome);
    };
    await record(draft, 'contract_draft');
    await dialog.getByText('진행표 반영 · 계약서 초안 발송 → 계약 진행 · 초안 발송').waitFor();
    const reply = new Date(Date.parse(today) + 3 * 86400000);
    if ([0,6].includes(reply.getUTCDay())) reply.setUTCDate(reply.getUTCDate() + (reply.getUTCDay() ? 2 : 1));
    assert.equal(await dialog.locator('[name=next_action_on]').inputValue(), reply.toISOString().slice(0,10));
    assert.equal(await dialog.locator('[name=next_action]').inputValue(), '계약서 회신 확인');
    assert.ok(await dialog.locator('[name=next_action]').isVisible());
    await dialog.locator('[name=outcome]').selectOption('');
    assert.equal(await dialog.locator('[name=next_action]').inputValue(), '', '제안은 결과를 바꾸면 거둔다');
    await dialog.locator('[name=outcome]').selectOption('contract_draft');
    await dialog.locator('[name=next_action]').fill('계약서 회신 확인 전화');
    await submit('기록 저장');
    await dialog.waitFor({ state:'detached' });
    const sent = await detail(draft);
    assert.deepEqual([sent.stages.contract.state, sent.stages.contract.step, sent.contact_count], ['progress','draft',0]);
    assert.equal(sent.next_action, '계약서 회신 확인 전화');
    assert.equal(sent.next_action_on, reply.toISOString().slice(0,10));
    await panel.getByText('계약 · 초안 발송', { exact:true }).waitFor();
    assert.equal(await circle(draft, 'contract').locator('.is-progress').count(), 1);
    for (const [id, action] of [[busy,'기존 할 일'],[promised,'[고객 약속 확정] 방문']]) {
      await record(id, 'contract_draft');
      assert.ok(await dialog.locator('[name=plan][value=keep]').isChecked());
      await submit('기록 저장');
      await dialog.waitFor({ state:'detached' });
      const kept = await detail(id);
      assert.deepEqual([kept.next_action, kept.next_action_on, kept.stages.contract.step], [action, today, 'draft']);
    }
    await onlyPending(page);
    assert.deepEqual(await page.locator('.ppl-item').evaluateAll(n => n.map(x => x.getAttribute('aria-label'))), ['무응답사']);
    await onlyPending(page, false);

    // 등재 뒤에도 일정과 함께 남고, 산입을 확인하면 빠진다.
    await page.locator('[data-group=active]').click();
    assert.equal(await page.locator('[data-ready-only]').count(), 0, '등재한 회사는 등재 대기가 아니다');
    await item(joined).locator('.ppl-pick').click();
    await panel.getByText('산입 대기', { exact:true }).waitFor();
    assert.match(await panel.locator('.ppl-todo').innerText(), /공단 등록 확인/);
    await circle(joined, 'inclusion').click();
    await dialog.locator('[name=state][value=confirmed]').check();
    await dialog.getByLabel('근거 메모').fill('가상 첫 산입월');
    await submit('저장');
    await dialog.waitFor({ state:'detached' });
    await page.locator('.ppl-toast').filter({ hasText:'목록에서는 빠졌습니다' }).waitFor();
    assert.equal(await item(joined).count(), 0);
    await panel.getByRole('heading', { name:'등재사' }).waitFor();
    assert.equal(await panel.getByRole('button', { name:/활동 기록/ }).count(), 0, '유치가 끝난 회사에는 활동을 더하지 않는다');

    await checkFollowups({ page, dialog, panel, item, circle, submit, record, detail, make, setStage, mail, db });

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height:844 });
      await circle(silent, 'contact').scrollIntoViewIfNeeded().catch(() => {});
      const back = panel.getByRole('button', { name:'목록으로' });
      if (await back.isVisible()) await back.click();
      await page.locator('[data-group=all]').click();
      assert.equal(await item(draft).locator('.ppl-phase:visible').count(), 0, '좁은 화면 목록은 현재 단계 하나만 보여 준다');
      assert.ok(await item(draft).locator('.ppl-stage-now').isVisible());
      await item(draft).locator('.ppl-pick').click();
      const folded = panel.locator('.ppl-cold-steps');
      await folded.waitFor();
      if (!await folded.evaluate(n => n.open)) await folded.locator('> summary').click();
      const steps = panel.locator('.ppl-cold-steps .ppl-steps button');
      const sizes = await steps.evaluateAll(nodes => nodes.map(n => { const b = n.getBoundingClientRect(); return [b.width,b.height,b.right]; }));
      assert.equal(sizes.length, 7);
      for (const [w,h,right] of sizes) assert.ok(w >= 24 && h >= 24 && right <= width, '누를 수 있는 크기 ' + [width,w,h,right]);
      await panel.locator('.ppl-cold-steps [data-step=contract]').click();
      assert.ok(await dialog.evaluate(n => n.scrollWidth <= n.clientWidth));
      await dialog.getByRole('button', { name:'닫기' }).click();
    }
    await page.setViewportSize({ width:1440, height:900 });
    writable = false;
    await page.reload();
    await page.locator('[data-group=all]').click();
    await circle(draft, 'contract').click();
    assert.match(await dialog.innerText(), /초안 발송/);
    assert.equal(await dialog.locator('input,textarea,select,button[type=submit]').count(), 0, '조회 전용');
    assert.deepEqual(errors, []);
    console.log('PASS stage flow');
    await page.close();
  } finally { await db.close(); }
}
