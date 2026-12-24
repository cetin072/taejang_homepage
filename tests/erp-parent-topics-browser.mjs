// 협의 안건과 영업자 현황을 실제 Chromium과 격리 PGlite로 검사한다. 합성 회사만 쓴다.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createCompensationDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-topics');
await mkdir(shots, { recursive:true });
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const save = (p_id, p_data) => db.rpc('erp_sales_parent_save', { p_id, p_revision:0, p_data });
const act = (p_prospect_id, days, data) => db.rpc('erp_sales_parent_record_activity', { p_id:uuid(), p_prospect_id,
  p_data:{ channel:'phone', kind:'followup', salesperson:'담당 가', counterpart:'상대 가', note:'가상 기록', occurred_at:ago(days), ...data } });
const detail = p_id => db.rpc('erp_sales_parent_detail', { p_id });
const [a, b, c] = [uuid(), uuid(), uuid()];
await save(a, { name:'가 회사', owner:'담당 가', referrer:'미등록 소개', next_action:'기존 할 일', next_action_on:'2027-03-02' });
await act(a, 9, { note:'안건 이전 통화', next_action:'기존 할 일', next_action_on:'2027-03-02' });
await save(b, { name:'나 회사', owner:'담당 가' });
await db.rpc('erp_sales_parent_save_stage', { p_id:b, p_revision:1, p_stage:'verbal', p_state:'confirmed', p_on:'2026-12-01', p_note:'가상 근거' });
await save(c, { name:'다 회사', owner:'담당 가' });
const longTopic = uuid();
for (let i = 0; i < 12; i++) await act(c, 20 - i, { topic_id:longTopic, side:i % 2 ? 'us' : 'them', note:`가상 의견 ${i + 1}\n둘째 줄`,
  kind:i % 2 ? 'followup' : 'reply', ...(i === 0 && { topic_title:'월 용역비' }) });
const parent = await db.company('라 기존 모회사');
await db.rpc('erp_sales_assign_agent', { p_party_id:parent.party.id, p_agent_id:db.agents[0].id, p_relationship:'management', p_starts_on:'2026-01-01', p_reason:'가상 관리' });
await db.agreement(db.terms(parent));
await db.raw(`update private.erp_parent_prospects set status='closed',status_note='기존 모회사' where id='${parent.id}'`);

const server = await startParentServer(db, { caps:['erp_sales.read','erp_sales.write'] });
const browser = await chromium.launch({ headless:true, executablePath:server.executablePath });
const errors = [];
try {
  const page = await browser.newPage({ viewport:{ width:1440, height:900 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  const url = server.base + '?view=crm.parent_pipeline';
  const dialog = page.locator('dialog.ppl-dialog');
  const panel = page.locator('.ppl-panel');
  const press = (name, scope = page) => scope.getByRole('button', { name, exact:true }).click();
  const tab = () => panel.locator('.ppl-pane-tab[aria-pressed=true]').textContent();
  const card = title => panel.locator('.ntg-card').filter({ hasText:title });
  const gone = () => dialog.waitFor({ state:'detached' }).catch(async error => {
    throw new Error(error.message + (await dialog.getByRole('alert').allTextContents()).join(' '));
  });
  async function choose(name) {
    await page.locator('.ppl-pick').filter({ hasText:name }).click();
    await panel.getByRole('heading', { name }).waitFor();
    await panel.locator('.ppl-pane-tab[aria-pressed=true]').waitFor();
  }
  await page.goto(url);
  await page.locator('.ppl-table').waitFor();
  assert.equal(await page.getByText('후보 찾기').count(), 0);
  await press('세부 필터');
  await page.getByLabel('직원 수').selectOption('large');
  await press('초기화');

  await choose('나 회사');
  assert.equal(await tab(), '활동 이력', '구두 확정 뒤 열린 안건이 없으면 활동 이력');
  await choose('다 회사');
  assert.equal(await tab(), '협의');
  await panel.getByText('답 기다림 · 9일째').waitFor();
  assert.equal(await panel.locator('.ntg-say').count(), 5);
  await press('이전 기록 7건 보기', panel);
  assert.equal(await panel.locator('.ntg-say').count(), 12);
  assert.equal(await panel.locator('.ntg-say p').first().textContent(), '가상 의견 1\n둘째 줄');
  const x = side => panel.locator('.ntg-say.is-' + side).first().boundingBox().then(box => box.x);
  assert.ok(await x('them') < await x('us'), '상대는 왼쪽, 우리는 오른쪽');
  await choose('가 회사');
  assert.equal(await tab(), '협의', '구두 확정 전에는 협의');
  console.log('ok - 후보 찾기 제거, 기본 탭과 시간순 대화 기록');

  await press('+ 새 안건', panel);
  await dialog.getByLabel('참여 인원').check();
  await dialog.locator('[name=method][value=phone]').check();
  await dialog.getByLabel('내용').fill('첫 의견\n두 번째 줄');
  // 서버는 저장했지만 응답을 놓친 경우에도 같은 요청으로 한 번만 남는다.
  let lost = false;
  await page.route('**/fixture-rpc', async route => {
    if (lost || route.request().postDataJSON().name !== 'erp_sales_parent_record_activity') return route.continue();
    lost = true;
    await route.fetch();
    await route.fulfill({ status:503, json:{ message:'synthetic lost response' } });
  });
  await press('기록 저장', dialog);
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('내용').inputValue(), '첫 의견\n두 번째 줄');
  await press('기록 저장', dialog);
  await gone();
  await card('참여 인원').getByText('우리 차례').waitFor();
  let state = await detail(a);
  assert.equal(state.topics.length, 1);
  assert.equal(state.activities.length, 2, '협의 기록은 활동 한 건이다');
  assert.equal(state.prospect.next_action, '기존 할 일');
  assert.equal(state.prospect.stages.review.state, 'progress');
  const contacts = state.prospect.contact_count;

  await press('우리 답변 기록', card('참여 인원'));
  assert.equal(await dialog.locator('[name=side]:checked').inputValue(), 'us');
  await dialog.locator('[name=method][value=mail]').check();
  await dialog.getByLabel('내용').fill('답변 발송');
  await dialog.getByLabel('현재 결론 한 줄', { exact:false }).fill('2명 제안');
  await press('기록 저장', dialog);
  await gone();
  await card('참여 인원').getByText('답 기다림 · 오늘 보냄').waitFor();
  state = await detail(a);
  assert.equal(state.prospect.contact_count, contacts, '보내기만 한 답변은 접촉이 아니다');
  assert.equal(state.topics[0].conclusion, '2명 제안');
  console.log('ok - 새 안건 원자 저장, 실패 시 입력 보존, 차례 전환과 결론');

  await press('활동 기록');
  await dialog.locator('[name=channel][value=phone]').check();
  await dialog.getByLabel('한 줄 메모').fill('일반 기록에서 연결');
  await dialog.getByLabel('협의 안건 연결 (선택)').selectOption({ index:1 });
  await dialog.getByLabel('방향').selectOption('them');
  await press('기록 저장', dialog);
  await gone();
  await card('참여 인원').getByText('우리 차례').waitFor();
  await panel.locator('[data-tab=activity]').click();
  await press('안건 연결', panel.locator('.ppl-event').filter({ hasText:'안건 이전 통화' }));
  await dialog.locator('[name=topic]').selectOption('new');
  await dialog.getByLabel('새 안건 이름').fill('시작 시기');
  assert.equal(await dialog.locator('[name=side]:checked').count(), 0, '방향을 추측하지 않는다');
  await dialog.locator('[name=side][value=them]').check();
  await press('연결 저장', dialog);
  await gone();
  await panel.getByRole('button', { name:/안건 · 시작 시기 · 상대 → 우리/ }).waitFor();
  console.log('ok - 일반 활동과 지난 활동의 안건 연결');

  await panel.locator('[data-tab=topics]').click();
  await press('크게 보기', panel);
  await dialog.locator('.ntg-main').waitFor();
  await page.screenshot({ path:path.join(shots, 'wide-1440.png') });
  await dialog.locator('.ntg-list').getByText('참여 인원').click();
  await press('합의로 정리', dialog);
  await press('닫기', dialog);
  await dialog.locator('.ntg-main').waitFor();
  for (const [title, text] of [['참여 인원','2명 참여'], ['시작 시기','1월 시작']]) {
    await dialog.locator('.ntg-list').getByText(title, { exact:true }).click();
    await press('합의로 정리', dialog);
    await dialog.getByLabel('현재 결론 한 줄').fill('');
    await press('저장', dialog);
    assert.equal(await dialog.locator('.ntg-main').count(), 0, '결론 없이는 합의로 저장하지 않는다');
    await dialog.getByLabel('현재 결론 한 줄').fill(text);
    await press('저장', dialog);
    await dialog.locator('.ntg-agreed').getByText(text).waitFor();
  }
  await press('단계 확인하기', dialog);
  assert.match(await dialog.getByLabel('근거 메모').inputValue(), /참여 인원: 2명 참여/);
  assert.equal(await dialog.locator('[name=state]:checked').inputValue(), 'confirmed');
  assert.equal((await detail(a)).prospect.stages.review.state, 'progress', '제안만 하고 자동으로 확인하지 않는다');
  await press('저장', dialog);
  await gone();
  assert.equal((await detail(a)).prospect.stages.review.state, 'confirmed');
  console.log('ok - 크게 보기에서 합의 정리, 돌아오기와 단계 확인 제안');

  await press('영업자 연결', panel);
  await press('등록 후 연결', dialog);
  assert.equal(await dialog.getByLabel('새 영업자 이름').inputValue(), '미등록 소개');
  await press('연결 저장', dialog);
  await gone();
  await panel.locator('.ppl-people').getByText('미등록 소개', { exact:true }).waitFor();
  assert.equal((await db.query("select count(*)::int n from public.erp_sales_agents where name='미등록 소개'"))[0].n, 1);
  await press('영업자 연결', panel);
  await dialog.getByLabel('등록 영업자').selectOption({ label:'가상 영업자 가' });
  await press('연결 저장', dialog);
  await gone();
  await press('영업자 연결', panel);
  await dialog.getByLabel('등록 영업자').selectOption({ label:'가상 영업자 가' });
  await press('연결 저장', dialog);
  await dialog.getByText('이미 같은 역할로 연결된 영업자입니다.').waitFor();
  page.once('dialog', event => event.accept());
  await press('닫기', dialog);

  await press('영업자 현황');
  const row = dialog.locator('.agt-row').filter({ hasText:'가상 영업자 가' });
  assert.match(await row.textContent(), /유치 중 1곳.*모회사 관리 1곳/);
  await row.click();
  await dialog.getByRole('button', { name:/라 기존 모회사.*거래처 원장.*기존 모회사.*약정 초안/ }).click();
  await dialog.getByRole('heading', { name:'라 기존 모회사' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name:'활동 기록' }).count(), 0);
  await press('영업자 연결', dialog);
  await dialog.locator('form').waitFor();
  assert.equal(await dialog.locator('[name=role]:checked').inputValue(), 'management');
  await dialog.getByLabel('등록 영업자').selectOption({ label:'가상 영업자 나' });
  await press('연결 저장', dialog);
  await dialog.getByText('가상 영업자 나, 가상 영업자 가 (거래처 원장)').waitFor();
  await press('닫기', dialog);
  await choose('나 회사');
  await press('영업자 현황');
  await row.click();
  await dialog.locator('.agt-company').filter({ hasText:'가 회사' }).click();
  await gone();
  await panel.getByRole('heading', { name:'가 회사' }).waitFor();
  await press('영업자 연결', panel);
  await press('가상 영업자 가 유치 종료', dialog);
  await press('종료 저장', dialog);
  await gone();
  const links = (await detail(a)).assignments;
  assert.equal(links.filter(link => link.ends_on).length, 1);
  assert.equal(links.length, 2);
  await press('영업자 현황');
  await press('약정 찾기', dialog);
  await dialog.getByRole('searchbox').waitFor();
  await press('닫기', dialog);
  console.log('ok - 등록 후 연결, 중복 안내, 종료, 기존 모회사 포함 영업자 현황과 약정 찾기');

  for (const [width, height] of [[1258,700],[390,844],[320,700]]) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await choose('다 회사');
    await panel.locator('.ntg-card').first().waitFor();
    await server.noOverflow(page, 'negotiation ' + width);
    await page.screenshot({ path:path.join(shots, `negotiation-${width}.png`) });
    await press('상대 의견 기록', panel);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'dialog ' + width);
    await press('닫기', dialog);
    assert.equal(await panel.getByRole('button', { name:'크게 보기' }).isVisible(), width > 700);
  }

  const reader = await browser.newPage({ viewport:{ width:1440, height:900 } });
  reader.on('pageerror', error => errors.push(error.message));
  await reader.route('**/fixture-rpc', async route => {
    const response = await route.fetch();
    const body = await response.json();
    if (route.request().postDataJSON().name === 'erp_sales_parent_list') body.can_write = false;
    await route.fulfill({ response, json:body });
  });
  await reader.goto(url);
  await reader.locator('.ppl-pick').filter({ hasText:'다 회사' }).click();
  await reader.locator('.ntg-say').first().waitFor();
  for (const name of ['상대 의견 기록','합의로 정리','+ 새 안건','영업자 연결']) assert.equal(await reader.getByRole('button', { name }).count(), 0, name);
  assert.equal(await reader.getByRole('button', { name:'영업자 현황' }).count(), 1);
  console.log('ok - 좁은 화면과 조회 전용 화면');
  assert.deepEqual(errors, []);
  console.log('parent topics browser checks passed; screenshots in ' + shots);
} finally { await browser.close(); server.close(); await db.close(); }
