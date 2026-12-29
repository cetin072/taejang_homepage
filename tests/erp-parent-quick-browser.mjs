// 회사 첫 화면과 전화 돌리기를 실제 Chromium과 격리 PGlite로 검사한다. 합성 회사만 쓴다.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createCompensationDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-quick');
await mkdir(shots, { recursive:true });
const save = async (name, data) => { const p_id = uuid(); await db.rpc('erp_sales_parent_save', { p_id, p_revision:0, p_data:{ name, ...data } }); return p_id; };
const detail = p_id => db.rpc('erp_sales_parent_detail', { p_id });
const cold = [];
for (let i = 1; i <= 12; i++) cold.push(await save('전화사' + String(i).padStart(2,'0'), { phone:i === 12 ? '' : i === 9 ? '010-0000-1009 / 055-0000-2009' : `(055) 000-${1000 + i}`, employee_count:100 + i,
  info_source:'경남경총 회원사 명단', memo:`[1차 등기우편 발송 완료]\n대표: 김가상${i} / 직위: 대표이사 (명단 기재)\n주소: 가상시 가상로 ${i}` }));
const active = await save('협의사', { phone:'055-000-7777', counterpart:'이가상 부장', employee_count:117, next_action:'견적 회신 확인', next_action_on:'2027-03-02' });
const topic_id = uuid();
await db.rpc('erp_sales_parent_record_activity', { p_id:uuid(), p_prospect_id:active, p_data:{ channel:'phone', kind:'reply', salesperson:'담당 가', counterpart:'이가상 부장',
  note:'가상 의견', occurred_at:new Date(Date.now() - 3600000).toISOString(), topic_id, topic_title:'월 용역비', side:'them' } });
await save('협의사 둘', { next_action:'연락' });

const server = await startParentServer(db, { caps:['erp_sales.read','erp_sales.write'] });
const browser = await chromium.launch({ headless:true, executablePath:server.executablePath });
const errors = [];
try {
  const context = await browser.newContext({ viewport:{ width:1258, height:700 }, permissions:['clipboard-read','clipboard-write'] });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  const url = server.base + '?view=crm.parent_pipeline';
  const panel = page.locator('.ppl-panel');
  const box = panel.locator('.ppl-now');
  const memo = box.getByLabel('메모', { exact:true });
  const press = (name, scope = box) => scope.getByRole('button', { name, exact:true }).click();
  const heading = name => panel.getByRole('heading', { name, exact:true }).waitFor();
  const line = name => page.locator('.ppl-item').filter({ has:page.getByRole('button', { name, exact:true }) });
  const names = () => page.locator('.ppl-pick b').allTextContents();
  const choose = async name => { await line(name).locator('.ppl-pick').click(); await heading(name); };
  const inView = async (locator, height = 700) => {
    const bottom=await locator.evaluate(node=>node.getBoundingClientRect().bottom);
    if (bottom>height) await page.screenshot({path:path.join(shots,'out-of-view.png')});
    assert.ok(bottom<=height, (await locator.textContent()) + ' bottom=' + bottom + ' height=' + height);
  };
  await page.goto(url);
  await page.locator('.ppl-table').waitFor();

  await page.locator('[data-group=mail]').click();
  const order = await names();
  await choose('전화사02');
  assert.equal(await panel.locator('a.ppl-phone').getAttribute('href'), 'tel:0550001002');
  await press('전화번호 복사', panel);
  await panel.getByText('복사됨').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '(055) 000-1002');
  await panel.getByText('아직 접촉 안 함').waitFor();
  await panel.getByText('1차 등기 보냄').waitFor();
  assert.equal(await panel.locator('.ppl-everything').getAttribute('open'), null, '자세히 보기는 접힌 채로 시작한다');
  assert.equal(await panel.locator('.button:not(.button-quiet):visible').count(), 1, '강조 버튼은 하나다');
  for (const name of ['전화 완료','번호 오류']) await inView(box.getByRole('button', { name, exact:true }));
  await line('전화사02').locator('.ppl-pick').click();
  assert.equal(await page.evaluate(() => document.activeElement.name), 'quick-note', '회사를 누르면 바로 메모를 칠 수 있다');
  // 상단 연락처와 하단 더보기·회사 정보가 함께 열려 있어도 수정 링크의 이름은 구분된다.
  await panel.locator('.ppl-reach details > summary').click();
  await panel.locator('.ppl-everything > summary').click();
  await panel.locator('.ppl-more > summary').click();
  await panel.locator('[data-tab=info]').click();
  for (const [name, count] of [['번호 고치기',1],['정보 수정',0],['기본 정보 수정',1]])
    assert.equal(await panel.getByRole('button', { name, exact:true }).count(), count, name);
  await press('기본 정보 수정', panel);
  const companyDialog = page.locator('dialog.ppl-dialog');
  await companyDialog.getByRole('heading', { name:'전화사02 정보 수정' }).waitFor();
  assert.deepEqual(await companyDialog.locator('[name=status] option').allTextContents(), ['협의 중','보류','종료']);
  await companyDialog.getByRole('button', { name:'닫기', exact:true }).click();
  await companyDialog.waitFor({ state:'detached' });
  // 원래 접힌 첫 화면에서 이후 전화 흐름을 검사한다.
  await page.goto(url);
  await page.locator('[data-group=mail]').click();
  await choose('전화사02');
  await line('전화사02').locator('.ppl-pick').click();
  console.log('ok - 접촉 전 회사의 첫 화면과 수정 링크 구분');

  // 메모를 치다 다른 회사를 봐도 남는다.
  await page.keyboard.type('치던 메모');
  await choose('전화사03');
  assert.equal(await memo.inputValue(), '');
  await choose('전화사02');
  assert.equal(await memo.inputValue(), '치던 메모');
  // 실패해도 메모가 남고, 응답만 놓친 저장은 한 번만 남는다.
  let mode = 'fail';
  await page.route('**/fixture-rpc', async route => {
    if (!mode || !/quick_|memo_save|parent_handoff/.test(route.request().postDataJSON().name)) return route.continue();
    if (mode === 'lost') await route.fetch();
    mode = '';
    await route.fulfill({ status:503, json:{ message:'synthetic failure' } });
  });
  await press('전화 완료');
  await box.getByRole('alert').waitFor();
  assert.equal(await memo.inputValue(), '치던 메모');
  assert.equal((await detail(cold[1])).activities.length, 0);
  mode = 'lost';
  await press('전화 완료');
  await box.getByRole('alert').waitFor();
  await box.getByRole('button', { name:'전화 완료', exact:true }).dblclick();
  await box.getByText(/✓ 전화 완료 저장됨 \d\d:\d\d/).waitFor();
  await heading('전화사02');
  let state = await detail(cold[1]);
  assert.deepEqual([state.activities.length, state.activities[0].note], [1, '치던 메모'], '연타와 재시도에도 한 건이다');
  await panel.locator('.ppl-recent').getByText('치던 메모').waitFor();
  assert.deepEqual(await names(), order, '처리한 행이 자리를 지킨다');
  await line('전화사02').getByText('✓ 전화 완료').waitFor();
  assert.match(await page.locator('.ppl-tally').textContent(), /오늘 1통 · 통화 1 · 부재 0 · 남은 10곳/);
  await inView(box.getByRole('button', { name:'다음 회사 →' }));
  await inView(box.getByRole('button', { name:'메모 추가' }));
  // 저장 뒤 메모는 같은 기록에 붙고, 적다 만 메모는 다음 회사를 눌러도 저장된다.
  await memo.fill('첫 덧붙임');
  await press('메모 추가');
  await box.getByText(/메모 추가됨/).waitFor();
  await memo.fill('둘째 덧붙임');
  mode = 'fail';
  await press('다음 회사 →');
  await box.getByRole('alert').waitFor();
  await heading('전화사02');
  assert.equal(await memo.inputValue(), '둘째 덧붙임', '붙이지 못하면 넘어가지 않는다');
  await press('다음 회사 →');
  await heading('전화사03');
  state = await detail(cold[1]);
  assert.deepEqual([state.activities.length, state.activities[0].note, state.prospect.contact_count], [1, '치던 메모\n첫 덧붙임\n둘째 덧붙임', 1]);
  // 저장 뒤 적다가 목록에서 다른 회사를 눌러도 돌아오면 이어진다.
  await press('부재중');
  // 저장하는 동안에는 화면이 잠겨 사람은 적을 수 없다. 저장이 끝난 뒤에 적는다.
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  await memo.fill('두고 간 메모');
  await choose('전화사05');
  await choose('전화사03');
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  assert.equal(await memo.inputValue(), '두고 간 메모');
  await press('메모 추가');
  await box.getByText(/메모 추가됨/).waitFor();
  console.log('ok - 저장 실패·재시도·연타, 같은 기록에 메모 더하기');

  await memo.fill('두 번째 추가');
  await press('메모 추가');
  await page.waitForFunction(()=>document.querySelector('[name=quick-note]').value==='');
  await memo.fill('입력 중');
  await press('되돌리기');
  await box.getByRole('button', { name:'전화 완료', exact:true }).waitFor();
  assert.equal(await memo.inputValue(),'두고 간 메모\n두 번째 추가\n입력 중');
  assert.equal((await detail(cold[2])).activities.length, 0);
  await panel.getByText('아직 접촉 안 함').waitFor();
  // 다시 전화는 날짜를 골라야 저장된다. 그 안내와 날짜 버튼이 화면 안에 보인다.
  await memo.fill('기'.repeat(490));
  await press('부재중');
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  await memo.fill('추가');
  await press('메모 추가');
  await box.getByText(/메모 추가됨/).waitFor();
  await press('되돌리기');
  await box.getByText(/메모 전체를 복원/).waitFor();
  assert.equal(await memo.inputValue(),'기'.repeat(490)+'\n추가');
  await press('전화 완료');
  assert.equal((await detail(cold[2])).activities.length,0);
  await memo.fill('두고 간 메모');
  await press('다시 전화');
  await box.getByText('아직 저장 전입니다. 다시 전화할 날짜를 골라야 저장됩니다.').waitFor();
  await inView(box.locator('.ppl-now-dates'), 690);
  assert.equal((await detail(cold[2])).activities.length, 0);
  await page.screenshot({ path:path.join(shots, 'later.png') });
  await press('내일');
  await box.getByText(/✓ 다시 전화 저장됨/).waitFor();
  assert.equal((await detail(cold[2])).prospect.next_action, '다시 전화');
  await press('다음 회사 →');
  await heading('전화사04');
  await box.getByLabel('담당자 이름과 직통번호').fill('박가상 055-000-9999');
  await press('관심 있음');
  await box.getByText(/✓ 관심 있음 저장됨/).waitFor();
  await panel.locator('.ppl-steps').waitFor();
  await panel.getByText(/담당 박가상/).waitFor();
  assert.deepEqual(await names(), order, '협의로 넘어간 회사도 오늘은 자리를 지킨다');
  assert.equal(await page.locator('[data-group=active] b').textContent(), '3');
  await press('다음 회사 →');
  await heading('전화사05');
  // 다섯 곳은 회사마다 두 번씩만 누른다.
  let clicks = 0;
  for (let i = 5; i <= 9; i++) {
    await press(i % 2 ? '전화 완료' : '거절'); clicks++;
    await press('다음 회사 →'); clicks++;
    await heading('전화사' + String(i + 1).padStart(2,'0'));
  }
  assert.equal(clicks, 10);
  await page.screenshot({ path:path.join(shots, 'calls-1258.png') });
  await page.locator('[data-call=refused]').click();
  assert.deepEqual(await names(), ['전화사06','전화사08']);
  await page.locator('[data-group=mail]').click();
  const reopened = await names();
  assert.equal(reopened[0], '전화사01');
  assert.deepEqual(reopened.slice(-2), ['전화사06','전화사08'], '거절은 뒤로 간다');
  assert.equal(await page.locator('[data-group=mail] b').textContent(), '11', '전화만 한 회사는 협의 진행으로 넘어가지 않는다');
  await page.getByRole('searchbox', { name:'검색어' }).fill('0550001001');
  assert.deepEqual(await names(), ['전화사01'], '번호로 찾는다');
  assert.equal(await page.locator('[data-group=mail]').getAttribute('aria-pressed'), 'true', '검색해도 전화 돌리기에 머문다');
  assert.equal(await page.locator('.ppl-item.ppl-callrow').count(), 1);
  await page.getByRole('searchbox', { name:'검색어' }).fill('가상로 9');
  assert.deepEqual(await names(), ['전화사09'], '주소로 찾아도 전화 돌리기가 유지된다');
  assert.equal(await page.locator('[data-group=mail]').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name:'초기화' }).click();
  console.log('ok - 되돌리기, 다시 전화, 관심 있음, 다섯 곳 연속 처리와 목록 순서');

  await page.locator('[data-group=active]').click();
  await choose('협의사');
  await inView(box.getByRole('button', { name:'전화 기록', exact:true }));
  assert.equal(await panel.locator('.button:not(.button-quiet):visible').count(), 1);
  assert.equal(await panel.locator('.ppl-steps button').count(), 7);
  await panel.locator('.ppl-turns').getByText('우리 차례 1').click();
  await page.locator('dialog .ntg-main').waitFor();
  await page.keyboard.press('Escape');
  await panel.locator('[data-step=verbal]').click();
  await page.locator('dialog').getByRole('heading', { name:'협의사 · 구두 확정' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await box.locator('[data-method][aria-pressed=true]').textContent(), '전화');
  await press('메일');
  await memo.fill('견적 다시 보냄');
  await press('메일 기록');
  await box.getByText(/✓ 메일 저장됨/).waitFor();
  await panel.locator('.ppl-recent').getByText(/메일.*견적 다시 보냄/).waitFor();
  state = await detail(active);
  assert.deepEqual([state.prospect.contact_count, state.prospect.next_action, state.activities[0].outcome], [1, '견적 회신 확인', 'notice']);
  await panel.getByRole('button', { name:'이력 자세히 보기' }).click();
  await panel.locator('.ppl-event').getByText('견적 다시 보냄').waitFor();
  assert.equal(await panel.locator('.ppl-pane-tab').count(), 4, '기존 기능은 자세히 보기에 남는다');
  await panel.locator('.ppl-people').waitFor();
  await panel.locator('[data-tab=topics]').click();
  await panel.locator('.ntg-card').waitFor();
  console.log('ok - 협의 중 회사의 첫 화면, 단계·협의 바로 열기, 방법 기록과 자세히 보기');

  // 다른 화면에서 바뀐 회사는 덮지 않고 메모를 남긴다.
  await choose('협의사 둘');
  await panel.locator('.ppl-pane-tab').first().waitFor({ state:'attached' });
  const other = (await db.rpc('erp_sales_parent_list')).items.find(item => item.name === '협의사 둘');
  await db.rpc('erp_sales_parent_save', { p_id:other.id, p_revision:other.revision, p_data:{ name:other.name, memo:'다른 화면' } });
  await memo.fill('충돌 메모');
  await press('전화 완료');
  await box.getByText(/다른 화면에서 변경되었습니다/).waitFor();
  await press('새로 조회');
  await page.locator('.ppl-table').waitFor();
  assert.equal(await memo.inputValue(), '충돌 메모');
  await press('전화 완료');
  await box.getByText(/✓ 전화 완료 저장됨/).waitFor();

  for (const [width, height] of [[390,844],[320,700]]) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.locator('[data-group=mail]').click();
    await server.noOverflow(page, 'list ' + width);
    await choose('전화사' + (width === 390 ? '10' : '11'));
    await server.noOverflow(page, 'call ' + width);
    await inView(box.getByRole('button', { name:'번호 오류' }), height);
    await page.screenshot({ path:path.join(shots, `call-${width}.png`) });
    await panel.locator('.ppl-reach details > summary').click();
    await server.noOverflow(page, 'contact detail ' + width);
    await page.screenshot({ path:path.join(shots, `contact-edit-${width}.png`) });
    assert.ok(await panel.locator('.ppl-reach .ppl-phone-form').isVisible());
    await panel.locator('.ppl-everything > summary').click();
    await panel.locator('[data-tab=info]').click();
    await press('기본 정보 수정', panel);
    await page.locator('dialog [name=status]').waitFor({ state:'attached' });
    await server.noOverflow(page, 'edit company ' + width);
    const saveButton = page.locator('dialog .ppl-form-actions button[type=submit]');
    await inView(saveButton,height);
    await page.screenshot({ path:path.join(shots, `contact-edit-dialog-${width}.png`) });
    await page.locator('dialog').getByRole('button', { name:'닫기', exact:true }).click();
    await page.locator('dialog').waitFor({ state:'detached' });
    await panel.locator('.ppl-reach details > summary').click();
    await press('부재중');
    await box.getByRole('button', { name:'다음 회사 →' }).click();
    if (width === 390) await heading('전화사11');
    else assert.notEqual(await panel.locator('.ppl-panel-head h3').textContent(), '전화사12', '번호 없는 회사는 건너뛴다');
    assert.ok(await panel.locator('.ppl-return').isVisible(), '모바일은 상세에 머문다');
  }
  // 번호가 둘이면 따로 걸고, 목록에서도 겹치지 않는다.
  for (const [width, height] of [[1258,700],[1024,700],[820,1180],[390,844]]) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.locator('[data-group=mail]').click();
    const row = line('전화사09');
    const cell = await row.locator('.ppl-tel').evaluate(node => [node.scrollWidth - node.clientWidth, node.textContent]);
    assert.ok(cell[0] <= 0, `목록 번호 ${width}`);
    assert.equal(cell[1], '010-0000-1009\n055-0000-2009');
    await page.screenshot({ path:path.join(shots, `two-list-${width}.png`) });
    await choose('전화사09');
    assert.deepEqual(await panel.locator('a.ppl-phone').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), ['tel:01000001009','tel:05500002009']);
    if (width === 390) {
      const [one, two] = await panel.locator('a.ppl-phone').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return [r.top, r.bottom]; }));
      assert.ok(one[1] - one[0] >= 44 && two[1] - two[0] >= 44 && two[0] - one[1] >= 6, '두 번호를 손가락으로 구분해 누른다');
    }
    await server.noOverflow(page, 'two numbers ' + width);
    await inView(box.getByRole('button', { name:'번호 오류' }), height);
    await page.screenshot({ path:path.join(shots, `two-${width}.png`) });
  }
  await panel.locator('.ppl-return').click();
  await choose('전화사12');
  await panel.getByText('전화번호 없음').waitFor();
  const before = (await detail(cold[11])).prospect;
  await panel.getByLabel('대표 전화번호').fill('055-000-1012');
  await press('번호 저장', panel);
  await panel.locator('a.ppl-phone').waitFor();
  assert.equal(await page.locator('dialog').count(), 0, '창을 열지 않고 저장한다');
  const after = (await detail(cold[11])).prospect;
  assert.equal(after.phone, '055-000-1012');
  for (const key of ['name','status','memo','counterpart','next_action','next_action_on','info_source'])
    assert.deepEqual(after[key], before[key], '번호만 바꾼다: ' + key);

  // 적던 번호는 다른 회사에 다녀와도 남고, 번호를 고쳐도 전화 흐름이 끊기지 않는다.
  await page.setViewportSize({ width:1258, height:700 });
  await page.goto(url);
  await page.locator('[data-group=mail]').click();
  await choose('전화사11');
  const reach = () => panel.locator('.ppl-reach details > summary').click();
  await reach();
  await panel.getByLabel('대표 전화번호').fill('055-111-0000');
  await choose('전화사12');
  await choose('전화사11');
  await reach();
  assert.equal(await panel.getByLabel('대표 전화번호').inputValue(), '055-111-0000');
  await press('부재중');
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  await memo.fill('새 번호 받음');
  await reach();
  await press('번호 고치기', panel);
  await page.locator('.ppl-toast').filter({ hasText:'전화번호를 저장했습니다' }).waitFor();
  assert.equal(await page.locator('[data-group=mail]').getAttribute('aria-pressed'), 'true');
  const moved = await detail(cold[10]);
  assert.equal(moved.prospect.phone, '055-111-0000');
  assert.match(moved.activities[0].note, /새 번호 받음/, '적던 메모는 방금 기록에 붙는다');
  await press('다음 회사 →');
  await panel.getByRole('heading', { name:'전화사11', exact:true }).waitFor({ state:'detached' });
  assert.match(await panel.locator('.ppl-panel-head h3').textContent(), /전화사/);

  // 잠긴 기록: 메모는 칸에 남기고 번호는 저장한다. 저장 중에는 화면이 잠긴다.
  await page.goto(url);
  await page.locator('[data-group=mail]').click();
  await choose('전화사10');
  await press('부재중');
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  await memo.fill('잠긴 뒤 메모');
  const changed = (await detail(cold[9])).prospect;
  // 자정이 지난 것처럼 만들어 기록을 잠근다.
  await db.raw(`update private.erp_parent_quick_records set recorded_at=recorded_at - interval '1 day' where prospect_id='${cold[9]}'`);
  await reach();
  await panel.getByLabel('대표 전화번호').fill('055-222-0000');
  await press('번호 고치기', panel);
  await page.locator('.ppl-toast').filter({ hasText:'메모는 칸에 남겨 두었습니다' }).waitFor();
  assert.equal((await detail(cold[9])).prospect.phone, '055-222-0000');
  assert.equal((await detail(cold[9])).prospect.memo, changed.memo);
  assert.equal(await memo.inputValue(), '잠긴 뒤 메모');

  // 1분 제안 계산: 세 칸을 적으면 네 가지가 나오고, 내부 가정은 접혀 있다.
  await page.goto(url);
  await press('1분 제안 계산', page);
  const estimate = page.locator('dialog.ppl-dialog');
  await estimate.getByLabel('기준 연도').selectOption('2027');
  await estimate.getByLabel('상시근로자').fill('300');
  await estimate.getByLabel('현재 장애인 고용(산정)').fill('2');
  await estimate.getByText('7명 × 939,400원 · VAT 별도').waitFor();
  await estimate.getByLabel('희망 인원').fill('-1');
  await estimate.getByRole('alert').waitFor();
  await estimate.getByLabel('희망 인원').fill('');
  assert.equal(await estimate.getByLabel('태장 산정 인원').isVisible(), false);
  await estimate.locator('summary').click();
  await estimate.getByLabel('태장 산정 인원').fill('40');
  await estimate.getByLabel('지금 자본금(원)').fill('100000000');
  await estimate.getByText('지분 17.5%').waitFor();
  await estimate.getByText('출자금 약 21,213,000원 (증자 기준)').waitFor();
  await server.noOverflow(page, 'estimate 390');
  await page.screenshot({ path:path.join(shots, 'estimate-390.png'), fullPage:true });
  await press('닫기', estimate);
  // 이미 저장한 통화에 후속 방침을 지정해도 횟수와 메모는 그대로다.
  await page.setViewportSize({ width:1258, height:800 });
  await page.goto(url);
  await page.locator('[data-group=mail]').click();
  await choose('전화사05');
  const longNote = '담당자 연결을 요청함. '.repeat(27) + '\n마지막 문장까지 확인';
  await memo.fill(longNote);
  await press('전화 완료');
  await box.getByText(/✓ 전화 완료 저장됨/).waitFor();
  const recent = panel.locator('.ppl-recent p').first();
  await recent.getByText(/마지막 문장까지 확인/).waitFor();
  assert.ok(await recent.evaluate(p => p.scrollHeight <= p.clientHeight + 1 && parseFloat(getComputedStyle(p).fontSize) >= 16));
  await page.screenshot({path:path.join(shots,'follow-memo.png')});
  const beforeFollow = await detail(cold[4]);
  await press('재전화 예약', panel);
  const follow = page.locator('dialog.ppl-dialog');
  await press('내일', follow);
  const retryOn = await follow.locator('input[type=date]').inputValue();
  await press('재전화 날짜 저장', follow);
  await page.locator('[data-call=planned]').click();
  await choose('전화사05');
  assert.equal((await detail(cold[4])).prospect.next_action_on, retryOn);
  await press('전화 중단', panel);
  await press('전화 중단 적용', follow);
  await page.locator('[data-call=stopped]').click();
  assert.ok((await names()).includes('전화사06'));
  await choose('전화사05');
  await panel.getByText(/전화 중단 ·/).waitFor();
  assert.equal(await panel.locator('a.ppl-phone').count(),0);
  const stopped = await detail(cold[4]);
  assert.equal(stopped.prospect.next_action_on,null);
  assert.equal(stopped.prospect.status,beforeFollow.prospect.status);
  assert.deepEqual(stopped.activities,beforeFollow.activities);
  await page.setViewportSize({ width:390, height:844 });
  await choose('전화사05');
  await server.noOverflow(page,'mobile follow-up');
  await page.screenshot({path:path.join(shots,'follow-mobile.png')});
  await press('재전화 재개', panel);
  await press('내일', follow);
  await press('재전화 날짜 저장', follow);
  await follow.waitFor({state:'hidden'});
  assert.deepEqual((await detail(cold[4])).activities,beforeFollow.activities);
  assert.equal((await detail(cold[4])).prospect.next_action_on,retryOn);
  console.log('ok - 최근 메모 전문, 재전화 예약, 중단과 재개, 활동 이력 보존');


  // 번호만 조사·수정한 사례: 전화 완료를 누르지 않고 메모를 저장한다.
  const profile = await save('누적 메모 검수사',{ phone:'055-000-1100', memo:'[1차 등기우편 발송 완료]', status:'hold',
    status_note:'고용 충족 확인', employment_status:'fulfilled', next_action:'고용 충족 여부 재확인', next_action_on:'2027-06-28' });
  const original = (await detail(profile)).prospect;
  await db.rpc('erp_sales_parent_record_activity', { p_id:uuid(), p_prospect_id:profile, p_data:{
    kind:'handoff',channel:'other',salesperson:'가상 이전 담당자',note:'경비실 번호이므로 번호 확인 필요',
    occurred_at:new Date(Date.now()-60000).toISOString(),expected_revision:original.revision } });
  await page.setViewportSize({width:1258,height:800});
  await page.goto(url);
  await page.locator('[data-group=paused]').click();
  await choose('누적 메모 검수사');
  const feed = panel.getByRole('region', {name:'누적 업무 메모'});
  await feed.getByText(/경비실 번호이므로 번호 확인 필요/).waitFor();
  await panel.locator('.ppl-reach details > summary').click();
  await panel.getByLabel('대표 전화번호').fill('055-000-2200');
  await press('번호 고치기',panel);
  await page.locator('.ppl-toast').filter({hasText:'전화번호를 저장했습니다'}).waitFor();
  const snapshot = (await detail(profile)).prospect;
  await memo.fill('새 대표번호 확인 후 수정함');
  mode='lost';
  await press('메모 저장');
  await box.getByRole('alert').waitFor();
  assert.equal(await memo.inputValue(), '새 대표번호 확인 후 수정함');
  await press('메모 저장');
  await feed.getByText(/새 대표번호 확인 후 수정함/).waitFor();
  await feed.getByText(/가상 이전 담당자.*경비실 번호이므로 번호 확인 필요/).waitFor();
  assert.equal((await detail(profile)).activities.length,2);
  assert.deepEqual((await detail(profile)).prospect.calls,snapshot.calls);
  assert.deepEqual((await detail(profile)).prospect.stages,snapshot.stages);
  assert.equal((await detail(profile)).prospect.next_action,snapshot.next_action);
  assert.equal(await memo.inputValue(),'');
  await page.screenshot({path:path.join(shots,'memo-history-1258.png')});
  // 보류 상태에서 직접 분류를 바꾸며 기존 일정과 두 사람 메모를 유지한다.
  await press('분류 변경',panel);
  const groupDialog = page.locator('dialog.ppl-dialog');
  await groupDialog.getByLabel('이동할 분류').selectOption('mail');
  assert.ok(await groupDialog.getByRole('checkbox').isVisible());
  await groupDialog.getByRole('checkbox').check();
  await press('분류 저장',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  await page.locator('[data-group=mail][aria-pressed=true]').waitFor();
  await heading('누적 메모 검수사');
  await feed.getByText(/새 대표번호 확인 후 수정함/).waitFor();
  assert.deepEqual((await detail(profile)).prospect.next_action_on,snapshot.next_action_on);
  await press('분류 변경',panel);
  await groupDialog.getByLabel('이동할 분류').selectOption('active');
  await press('분류 저장',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  await page.locator('[data-group=active][aria-pressed=true]').waitFor();
  await heading('누적 메모 검수사');
  // Record a negotiation-specific exchange without editing the stage evidence.
  await panel.locator('[data-step=review]').click();
  await press('이 단계 피드백 기록',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  assert.equal(await box.getByLabel('메모 관련 단계').inputValue(),'review');
  const beforeStageMemo=await detail(profile);
  await memo.fill('메일 재발송 후 담당자 수신 확인');
  await press('메모 저장');
  await feed.getByText(/제안·협의.*메일 재발송 후 담당자 수신 확인/).waitFor();
  const afterStageMemo=await detail(profile);
  assert.equal(afterStageMemo.activities[0].stage,'review');
  assert.deepEqual(afterStageMemo.prospect.stages,beforeStageMemo.prospect.stages);
  assert.deepEqual(afterStageMemo.prospect.calls,beforeStageMemo.prospect.calls);
  assert.deepEqual(afterStageMemo.activities.slice(1),beforeStageMemo.activities);
  await press('분류 변경',panel);
  await groupDialog.getByLabel('이동할 분류').selectOption('closed');
  await groupDialog.getByLabel('보류·종료 사유').fill('가상 종료 사유');
  await press('분류 저장',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  await page.locator('[data-group=paused][aria-pressed=true]').waitFor();
  await heading('누적 메모 검수사');
  assert.equal((await detail(profile)).prospect.status,'closed');
  await page.setViewportSize({width:390,height:844});
  await choose('누적 메모 검수사');
  await feed.getByText(/경비실 번호이므로 번호 확인 필요/).waitFor();
  await server.noOverflow(page,'memo history mobile');
  await press('분류 변경',panel);
  await server.noOverflow(page,'group editor mobile');
  await page.screenshot({path:path.join(shots,'group-mobile.png')});
  await press('닫기',groupDialog);
  console.log('ok - 누적 메모 독립 저장·실패 재시도·기존 담당자 표시·통화 횟수 보존·분류 직접 이동');

  const followId = await save('후속 일정 검수사', { phone:'055-000-0000' });
  const heldId = await save('추천일 검수사', { status:'hold',status_note:'고용 충족 확인',employment_status:'fulfilled',verified_on:'2026-12-20',next_action:'고용 충족 여부 재확인' });
  await page.goto(url);
  await page.locator('[data-group=active]').click();
  await choose('후속 일정 검수사');
  await press('일정 등록',panel.locator('.ppl-state'));
  await press('제안 메일 수신 확인',groupDialog);
  await press('3일 뒤',groupDialog);
  const expectedDate = await groupDialog.locator('[name=next_action_on]').inputValue();
  await press('일정 저장',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  const booked = await detail(followId);
  assert.deepEqual([booked.prospect.next_action,booked.prospect.next_action_on,booked.activities.length],['제안 메일 수신 확인',expectedDate,0]);
  await page.goto(url);
  await page.locator('[data-group=paused]').click();
  await choose('추천일 검수사');
  await panel.locator('.ppl-state .ppl-todo').getByText(/내부 추천 (2027-03-20|3[.]20)/).first().waitFor();
  await panel.locator('.ppl-state').getByText('날짜 지정').click();
  assert.equal(await groupDialog.locator('[name=next_action_on]').inputValue(),'');
  assert.equal((await detail(heldId)).prospect.next_action_on,null);
  await server.noOverflow(page,'mobile follow-up date');
  await press('닫기',groupDialog);
  console.log('ok - 협의 일정 바로 등록 및 고용 충족 추천일과 실제 일정 구분');

  await page.setViewportSize({width:320,height:810});
  await server.noOverflow(page,'held actions');
  assert.equal(await box.locator('.ppl-review').getAttribute('open'),null);
  await press('담당자 인계',panel);
  await groupDialog.getByLabel('새 실무 담당자').fill('검토 담당');
  await groupDialog.getByLabel('인계 내용').fill('고용 상태 먼저 확인');
  await press('인계 저장',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  await feed.getByText(/검토 담당에게 인계/).waitFor();
  const heldBefore = await detail(heldId);
  assert.equal(heldBefore.prospect.status,'hold');
  assert.equal(heldBefore.prospect.next_action_on,null);
  await page.screenshot({path:path.join(shots,'hold-transfer.png')});
  await press('영업 재개',panel);
  await groupDialog.getByText(/내부 추천 2027-03-20/).waitFor();
  await groupDialog.getByLabel('이동할 분류').selectOption('active');
  await groupDialog.getByRole('checkbox').check();
  await groupDialog.getByLabel('새 실무 담당자').fill('협의 담당');
  await groupDialog.getByLabel('인계 내용').fill('참여 규모 문의');
  await server.noOverflow(page,'resume transfer');
  await page.screenshot({path:path.join(shots,'resume-transfer.png')});
  mode='lost';
  await press('영업 재개',groupDialog);
  await groupDialog.getByRole('alert').waitFor();
  assert.equal(await groupDialog.getByLabel('인계 내용').inputValue(),'참여 규모 문의');
  await press('영업 재개',groupDialog);
  await groupDialog.waitFor({state:'detached'});
  await feed.getByText(/협의 담당에게 인계/).waitFor();
  await panel.getByText('이전 사유 · 고용 충족 확인').waitFor();
  const resumed = await detail(heldId);
  assert.equal(resumed.activities.length,2);
  assert.equal(resumed.prospect.owner,'협의 담당');
  assert.equal(resumed.prospect.work_group,'active');
  for (const key of ['contact_count','counterpart','next_action_on','next_action','calls','stages'])
    assert.deepEqual(resumed.prospect[key],heldBefore.prospect[key],key);
  console.log('ok - 보류 유지 인계, 재개와 인계 동시 저장, 응답 유실 재시도');
  const day = (await db.rpc('erp_sales_parent_list')).today;
  const focusId = await save('ABCDEF영업사',{phone:'055-000-2222',memo:'[1차 등기우편 발송 완료]',next_action:'제안 확인',next_action_on:'2028-01-01'});
  let detailCount = 0;
  page.on('request', request => {
    if (request.url().endsWith('/fixture-rpc') && request.postDataJSON()?.name === 'erp_sales_parent_detail') detailCount++;
  });
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:820});
    await page.goto(url);
    await page.locator('[data-group=work]').click();
    const search = page.locator('input[name=search]');
    await search.fill('ABCDEF');
    await press('전체에서 찾기',page);
    await press('초기화',page);
    await page.locator('[data-group=work]').click();
    await press('초기화',page);
    assert.equal(await page.locator('[data-group=work]').getAttribute('aria-pressed'),'true');
    await page.locator('[data-group=all]').click();
    await page.waitForTimeout(250);
    detailCount = 0;
    await search.pressSequentially('ABCDEF',{delay:30});
    await page.waitForTimeout(400);
    console.log('search details', width, detailCount);
    assert.equal(detailCount,width===390 ? 0 : 1);
    await choose('ABCDEF영업사');
    if (width===390) await panel.locator('.ppl-return').click();
  }
  await page.setViewportSize({width:1366,height:820});
  await choose('ABCDEF영업사');
  await memo.fill('가'.repeat(490));
  await box.locator('[name=quick-contact]').fill('담당자 예시');
  await press('이미 고용을 채운 회사예요',panel);
  assert.equal(await page.locator('dialog[open]').count(),0);
  await press('담당자 저장');
  await page.locator('.ppl-toast').filter({hasText:'담당자를 저장했습니다'}).waitFor();
  const checkContact = await detail(focusId);
  assert.equal(checkContact.prospect.counterpart,'담당자 예시');
  assert.equal(checkContact.prospect.phone,'055-000-2222');
  assert.equal(checkContact.prospect.next_action,'제안 확인');
  assert.equal(checkContact.activities.length,0);
  assert.equal(await memo.inputValue(),'가'.repeat(490));
  await memo.fill('');
  await box.locator('[name=quick-contact]').fill('취소');
  await press('수정 취소');
  assert.equal(await box.locator('[name=quick-contact]').inputValue(),'담당자 예시');
  await box.locator('[name=quick-contact]').fill('내가 입력한 담당자');
  await db.rpc('erp_sales_parent_save',{p_id:focusId,p_revision:checkContact.prospect.revision,
    p_data:{name:'ABCDEF영업사',counterpart:'다른 직원의 수정',memo:'[1차 등기우편 발송 완료]',next_action:'제안 확인',next_action_on:'2028-01-01'}});
  await press('담당자 저장');
  await box.getByRole('alert').waitFor();
  await press('새로 조회');
  await panel.locator('.ppl-reach').getByText(/다른 직원의 수정/).waitFor();
  await press('담당자 저장');
  await box.getByRole('alert').waitFor();
  assert.equal(await box.locator('[name=quick-contact]').inputValue(),'내가 입력한 담당자');
  assert.equal((await detail(focusId)).prospect.counterpart,'다른 직원의 수정');
  await press('수정 취소');
  assert.equal(await box.locator('[name=quick-contact]').inputValue(),'다른 직원의 수정');
  const lateId = await save('기한 경과사',{next_action:'제안서 확인',next_action_on:'2025-01-01'});
  await save('오늘 재검토사',{status:'hold',status_note:'재검토',next_action_on:day,next_action:'고용 인원 확인'});
  await save('제외 종료사',{status:'closed',status_note:'종료',next_action_on:day});
  await save('첫 연락사',{phone:'055-000-3322',info_source:'발굴 명단'});
  for (const width of [1366,390,320]) {
    await page.setViewportSize({width,height:820});
    await page.goto(url);
    await page.locator('[data-group=work]').click();
    const dailyNames = await names();
    assert.equal(dailyNames[0],'기한 경과사');
    assert.ok(dailyNames.includes('오늘 재검토사') && !dailyNames.includes('제외 종료사'));
    assert.ok(dailyNames.indexOf('첫 연락사')>dailyNames.indexOf('오늘 재검토사'));
    assert.equal(new Set(dailyNames).size,dailyNames.length);
    await server.noOverflow(page,'today '+width);
    await page.screenshot({path:path.join(shots,'today-'+width+'.png')});
    await page.locator('.ppl-period.is-today').click();
    assert.ok((await names()).includes('오늘 재검토사') && !(await names()).includes('기한 경과사'));
    await page.locator('.ppl-period.is-late').click();
    await choose('기한 경과사');
    assert.equal(await box.locator('[data-result=talked]').isVisible(),false);
    await box.locator('.ppl-review summary').click();
    assert.ok(await box.locator('[data-result=talked]').isVisible());
    await box.locator('.ppl-review summary').click();
    if (width===1366) {
      await memo.fill('후속 확인 메모');
      await press('메모 저장');
      await feed.getByText(/후속 확인 메모/).waitFor();
      assert.equal((await detail(lateId)).prospect.next_action_on,'2025-01-01');
    } else await panel.locator('.ppl-return').click();
    assert.equal(await page.locator('[data-group=work]').getAttribute('aria-pressed'),'true');
  }
  await page.locator('.ppl-period.is-call').click();
  await choose('첫 연락사');
  await press('전화 완료');
  await box.locator('.ppl-saved').waitFor();
  assert.ok(!(await names()).includes('첫 연락사'));
  console.log('ok - 오늘의 영업 우선순위·중복 방지·필터·메모·모바일 복귀·통화 처리');
  // Large lists keep all candidates searchable before their rows are mounted.
  const large = await context.newPage();
  const ledger = await db.rpc('erp_sales_parent_list');
  const sample = ledger.items.find(i => i.id === active);
  const many = Array.from({length:120},(_,i)=>({...sample,id:uuid(),name:'목록회사'+String(i).padStart(3,'0')}));
  const seed = await detail(active);
  let detailRequests = 0;
  const longHistory = Array.from({length:73},(_,i)=>({...seed.activities[0],id:uuid(),note:'누적 검증 '+i,
    occurred_at:new Date(Date.now()-i*3600000).toISOString()}));
  await large.route('**/fixture-rpc', async route => {
    const {name,params} = route.request().postDataJSON();
    if (name === 'erp_sales_parent_list') return route.fulfill({json:{...ledger,items:many}});
    if (name === 'erp_sales_parent_detail') {
      detailRequests++;
      const prospect = many.find(i=>i.id===params.p_id);
      return route.fulfill({json:{...seed,prospect,activities:prospect===many.at(-1)?longHistory:seed.activities}});
    }
    return route.continue();
  });
  for (const width of [1366,390]) {
    await large.setViewportSize({width,height:820});
    await large.goto(url);
    const rows = large.locator('.ppl-item');
    await rows.first().waitFor();
    assert.ok(await rows.count() < 120);
    assert.equal(await large.locator('[data-group=all] b').textContent(),'120');
    const query = large.locator('input[name=search]');
    await query.fill('목록회사119');
    assert.deepEqual(await large.locator('.ppl-pick b').allTextContents(),['목록회사119']);
    await large.goto(url);
    await rows.first().waitFor();
    for(let n=0;n<4 && await rows.count()<120;n++){
      const count=await rows.count();
      await large.getByRole('button',{name:/회사 더 보기/}).scrollIntoViewIfNeeded();
      await rows.nth(count).waitFor({state:'attached',timeout:3000});
    }
    assert.equal(new Set(await large.locator('.ppl-pick b').allTextContents()).size,120);
    await rows.last().locator('.ppl-pick').click();
    await large.locator('.ppl-panel h3').waitFor();
    const history = large.locator('.ppl-memo-history');
    await history.getByText('업무 메모 73건',{exact:true}).waitFor();
    const loaded = detailRequests;
    assert.equal(await history.locator('.ppl-recent').count(),24);
    assert.equal(await large.locator('.ppl-event').count(),0);
    await history.locator('.ppl-memo-list').evaluate(n=>{n.scrollTop=n.scrollHeight;});
    await history.locator('.ppl-recent').nth(47).waitFor({state:'attached'});
    const more = history.getByRole('button',{name:/이전 메모 더 보기/});
    await more.focus();
    await more.press('Enter');
    await history.locator('.ppl-recent').nth(71).waitFor({state:'attached'});
    if (await more.count()) await more.press('Enter');
    const texts = await history.locator('.ppl-recent').allTextContents();
    assert.deepEqual(texts.map(t=>Number(t.split('누적 검증 ').at(-1))),longHistory.map((_,i)=>i));
    await history.getByText('이력 자세히 보기').click();
    const timeline = large.locator('.ppl-timeline .ppl-event');
    await timeline.first().waitFor();
    assert.equal(await timeline.count(),73);
    assert.equal(detailRequests,loaded);
    await server.noOverflow(large,'긴 메모 '+width);
    if(width===390) await large.locator('.ppl-return').click();
    assert.equal(await rows.last().locator('.ppl-pick').getAttribute('aria-pressed'),'true');
  }
  await large.close();
  if (process.env.PARENT_BENCHMARK === '1') await measureParentPerformance(ledger,seed);
  console.log('ok - 120개사 전체 검색·연속 스크롤·마지막 회사 선택');
  const reader = await context.newPage();
  await reader.route('**/fixture-rpc', async route => {
    const response = await route.fetch();
    const body = await response.json();
    if (route.request().postDataJSON().name === 'erp_sales_parent_list') body.can_write = false;
    await route.fulfill({ response, json:body });
  });
  await reader.goto(url);
  await reader.locator('[data-group=mail]').click();
  await reader.locator('.ppl-reach').waitFor();
  assert.equal(await reader.locator('.ppl-now').count(), 0);
  assert.equal(await reader.locator('.ppl-phone-form').count(), 0);
  assert.equal(await reader.getByRole('button',{name:'담당자 인계',exact:true}).count(),0);
  assert.equal(await reader.getByRole('button',{name:'분류 변경',exact:true}).count(),0);
  console.log('ok - 충돌 안내, 좁은 화면, 번호 넣기, 조회 전용');
  assert.deepEqual(errors, []);
  console.log('parent quick browser checks passed; screenshots in ' + shots);
} finally { await browser.close(); server.close(); await db.close(); }

// Opt in locally so CI verifies functionality without enforcing machine-dependent timings.
async function measureParentPerformance(ledger,detail) {
  for (const [companies,records] of [[120,5],[120,500],[500,5],[500,500]]) {
    const items = Array.from({length:companies},(_,i)=>({...detail.prospect,id:uuid(),name:'영업사'+String(i).padStart(3,'0')}));
    const activities = Array.from({length:records},(_,i)=>({...detail.activities[0],id:uuid(),
      occurred_at:new Date(Date.now()-i*3600000).toISOString(),note:'자료 요청 및 회신 내용 '+i}));
    const calls = {list:0,detail:0};
    const server = await startParentServer({as:db.as,rpc:async (name,p,opt)=>{
      if (name==='erp_sales_parent_list') { calls.list++; return {...ledger,items}; }
      if (name==='erp_sales_parent_detail') {
        calls.detail++;
        return {...detail,activities,prospect:items.find(i=>i.id===p.p_id)};
      }
      return db.rpc(name,p,opt);
    }});
    const page = await browser.newPage({viewport:{width:1366,height:820}});
    try {
      const samples = [];
      for (let i=0;i<6;i++) {
        calls.list = calls.detail = 0;
        await page.goto(server.base+'?view=crm.parent_pipeline');
        const times = await page.evaluate(async()=>{
          const frame = () => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          const ready = async()=>{
            const limit = performance.now()+10000;
            while (!document.querySelector('.ppl-panel .ppl-switch')) {
              if (performance.now()>limit) throw Error('detail timeout');
              await new Promise(r=>requestAnimationFrame(r));
            }
            await frame();
            return performance.now();
          };
          const entry = await ready();
          const rows = document.querySelectorAll('.ppl-pick');
          rows[rows[0].getAttribute('aria-pressed')==='true' ? 1 : 0].click();
          const switched = await ready();
          const mounted = document.querySelectorAll('.ppl-recent').length;
          const edit = (el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
          const memo = document.querySelector('[name=quick-note]');
          edit(memo,'검토 중');
          await frame();
          const typed = performance.now();
          const query = document.querySelector('input[name=search]');
          edit(query,'영업');
          await frame();
          const searched = performance.now();
          return [entry,switched-entry,typed-switched,searched-typed,mounted].map(Math.round);
        });
        await page.waitForTimeout(300);
        assert.equal(calls.list,1);
        assert.equal(calls.detail,3);
        assert.deepEqual(await page.evaluate(()=>window.fixtureErrors),[]);
        if (i) samples.push(times);
      }
      const medians = samples[0].map((_,j)=>samples.map(row=>row[j]).sort((a,b)=>a-b)[2]);
      console.log({companies,records,medians,calls});
    } finally { await page.close();server.close(); }
  }
}
