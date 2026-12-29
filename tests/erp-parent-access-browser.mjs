// 볼 사람 지정과 지정된 사람의 메뉴·화면을 실제 Chromium과 격리 PGlite로 검사한다. 합성 자료만 쓴다.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase, LEAD, WORKER } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createCompensationDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-access');
await mkdir(shots, { recursive:true });
await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
  alter table public.profiles add column position_id uuid references public.positions(id);
  insert into public.positions(name) values('가상 이사'),('가상 사원');
  update public.profiles set display_name='김가상',position_id=(select id from public.positions where name='가상 이사') where id='${LEAD}';
  update public.profiles set display_name='김가상',position_id=(select id from public.positions where name='가상 사원') where id='${WORKER}';`);
const client = await db.company('가상 계약사');
await db.agreement(db.terms(client));
const target = uuid();
await db.rpc('erp_sales_parent_save', { p_id:target, p_revision:0, p_data:{ name:'가상 협의사', owner:'담당 가', referrer:'가상 영업자 가',
  reward_candidate:'비공개 대상자', next_action:'견적 회신 확인', next_action_on:'2027-01-05' } });
await db.rpc('erp_sales_parent_record_activity', { p_id:uuid(), p_prospect_id:target, p_data:{ channel:'phone', kind:'reply', outcome:'discussion',
  salesperson:'담당 가', counterpart:'상대 가', note:'인원은 2명부터 가능하다고 함', occurred_at:new Date(Date.now() - 3600000).toISOString(),
  topic_id:uuid(), topic_title:'참여 인원', side:'them' } });
await db.rpc('erp_sales_parent_assign', { p_id:uuid(), p_prospect_id:target, p_data:{ agent_id:db.agents[0].id, role:'sales', starts_on:db.today } });

// 1차 등기만 보낸 회사. 회신이 없어 전화 돌리기에서 이어서 건다.
const cold = [];
for (let i = 1; i <= 8; i++) {
  const p_id = uuid();
  cold.push(p_id);
  await db.rpc('erp_sales_parent_save', { p_id, p_revision:0, p_data:{ name:'가상 미회신사 ' + i, phone:'(055) 000-' + (1000 + i), employee_count:100 + i, info_source:'경남경총 회원사 명단',
    reward_candidate:'비공개 대상자', memo:`[1차 등기우편 발송 완료]\n대표: 김가상${i} / 직위: 대표이사 (명단 기재)\n주소: 가상시 가상로 ${i}` } });
}

const server = await startParentServer(db, { caps:['erp_sales.read','erp_sales.write','erp_sales.confirm','monthly_client_documents.manage'],
  scripts:['menu-authority','capability-ui-gates'].map(name => `<script src="/app/assets/${name}.js"></script>`).join('') });
const browser = await chromium.launch({ headless:true, executablePath:server.executablePath });
const errors = [];
async function open(actor, view = 'crm.parent_pipeline') {
  const page = await browser.newPage({ viewport:{ width:1258, height:700 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.base + `?view=${view}&actor=${actor}`);
  return page;
}
const names = page => page.locator('#app-nav [data-master-menu-item]:visible').evaluateAll(nodes => nodes.map(n => n.dataset.menuKey));
const press = (scope, name) => scope.getByRole('button', { name, exact:true }).click();
try {
  // 지정 전에는 메뉴도 주소도 열리지 않는다.
  let viewer = await open('lead');
  await viewer.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();
  const base = await names(viewer);
  assert.equal(base.includes('crm.parent_pipeline'), false);

  const ops = await open('ops');
  await ops.locator('.ppl-table').waitFor();
  await ops.locator('[data-group=mail]').click();
  await ops.locator('.ppl-pick').filter({ hasText:'가상 미회신사 1' }).click();
  await ops.locator('.ppl-now').getByRole('button', { name:'전화 완료', exact:true }).waitFor();
  await ops.locator('.ppl-everything .ppl-pane-tab').first().waitFor({ state:'attached' });
  await ops.screenshot({ path:path.join(shots, '01-owner-call.png') });
  await ops.locator('.ppl-menu > summary').click();
  await press(ops, '볼 사람 지정');
  const dialog = ops.locator('dialog.ppl-dialog');
  await dialog.getByText('아직 지정한 사람이 없습니다.').waitFor();
  assert.equal(await dialog.getByRole('button', { name:'지정', exact:true }).isDisabled(), true);
  await dialog.getByLabel('이름 검색').fill('없는 이름');
  await dialog.getByText('지정할 수 있는 직원이 없습니다.').waitFor();
  await dialog.getByLabel('이름 검색').fill('김가');
  assert.deepEqual((await dialog.locator('.pac-results label').allTextContents()).sort(), ['김가상 가상 사원','김가상 가상 이사'], '동명이인은 직책으로 구분한다');
  await dialog.locator('.pac-results label').filter({ hasText:'가상 이사' }).click();
  await press(dialog, '지정');
  await dialog.getByText('김가상 · 가상 이사 · 보기만으로 지정했습니다.').waitFor();
  assert.equal(await dialog.locator('.agt-links li').count(), 1);
  assert.equal(await dialog.locator('.pac-results label').count(), 1);
  await ops.screenshot({ path:path.join(shots, '04-assign.png') });

  // 보기만: 이 메뉴 하나만 더 보이고 저장·보상·지정 버튼이 없다.
  await viewer.evaluate(() => window.TaejangMenuAuthority.refresh());
  await viewer.locator('#app-nav [data-menu-key="crm.parent_pipeline"]').waitFor();
  assert.deepEqual((await names(viewer)).filter(key => !base.includes(key)), ['crm.parent_pipeline']);
  await viewer.locator('#app-nav [data-menu-key="crm.parent_pipeline"]').click();
  await viewer.locator('.ppl-table').waitFor();
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 협의사' }).click();
  const panel = viewer.locator('.ppl-panel');
  await panel.locator('.ppl-recent').getByText('인원은 2명부터 가능하다고 함').waitFor();
  const everything = panel.locator('.ppl-everything');
  const expand = async () => { if (await everything.getAttribute('open') === null) await everything.locator('> summary').click(); };
  // 보기만은 번호와 최근 기록만 보이고 바로 기록 칸이 없다.
  await viewer.locator('[data-group=mail]').click();
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 미회신사 1' }).click();
  await panel.getByRole('link', { name:'전화 걸기 (055) 000-1001' }).waitFor();
  await panel.getByText('아직 접촉 안 함').waitFor();
  await panel.locator('.ppl-everything .ppl-pane-tab').first().waitFor({ state:'attached' });
  assert.equal(await panel.locator('.ppl-now').count(), 0);
  await panel.locator('.ppl-reach details > summary').click();
  for (const name of ['회사 정보 수정','정보 수정','기본 정보 수정','번호 저장','번호 고치기','전화 완료','메모 추가','되돌리기','저장']) assert.equal(await panel.getByRole('button', { name, exact:true }).count(), 0, name);
  await viewer.screenshot({ path:path.join(shots, '03-viewer.png') });
  await viewer.locator('[data-group=active]').click();
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 협의사' }).click();
  await panel.getByRole('heading', { name:'가상 협의사' }).waitFor();
  assert.equal(await panel.locator('.ppl-now').count(), 0);
  await expand();
  await panel.locator('.ppl-people summary').first().click();
  const none = ['볼 사람 지정','활동 기록','+ 활동 기록','회사 추가','영업자 연결','변경','일정 지우기','영업자·보상 약정','+ 새 안건','상대 의견','우리 답변','보상','정보 수정','월간 용역 서류에 등재'];
  for (const name of none) assert.equal(await viewer.getByRole('button', { name, exact:true }).count(), 0, name);
  assert.equal(await panel.getByRole('button', { name:/활동 기록/ }).count(), 0);
  await press(panel, '회사 정보');
  assert.equal(await panel.getByRole('button', { name:'기본 정보 수정', exact:true }).count(), 0);
  assert.doesNotMatch(await viewer.locator('.ppl').innerText(), /비공개 대상자|영업비 대상/);
  await panel.locator('[data-tab=materials]').click();
  await panel.locator('.pmt-history').waitFor();
  await viewer.locator('.ppl-menu > summary').click();
  await press(viewer, '영업자 현황');
  await viewer.locator('.agt-row').first().click();
  await viewer.locator('.agt-company').first().waitFor();
  assert.doesNotMatch(await viewer.locator('dialog.ppl-dialog').innerText(), /약정|보상|영업자 수정/);
  await press(viewer.locator('dialog.ppl-dialog'), '닫기');

  // 기록까지: 저장은 되지만 영업비 대상자·거래처·영업자 등록은 보이지 않는다.
  await dialog.getByRole('button', { name:'김가상 · 가상 이사 기록까지로 변경' }).click();
  await dialog.getByText('기록까지로 바꿨습니다.').waitFor();
  await viewer.reload();
  await viewer.locator('.ppl-table').waitFor();
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 협의사' }).click();
  await expand();
  await panel.getByRole('button', { name:'가상 협의사 지난·다른 사람 활동 기록' }).waitFor();
  await panel.locator('.ppl-now').getByRole('button', { name:'전화 기록', exact:true }).waitFor();
  for (const name of ['볼 사람 지정','영업자 연결','보상']) assert.equal(await viewer.getByRole('button', { name, exact:true }).count(), 0, name);
  // 전화 완료 → 저장 → 메모 추가 → 다음 회사. 기록자는 로그인한 본인이다.
  await viewer.locator('[data-group=mail]').click();
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 미회신사 1' }).click();
  await panel.getByRole('heading', { name:'가상 미회신사 1' }).waitFor();
  const box = panel.locator('.ppl-now');
  await box.getByLabel('메모', { exact:true }).fill('소개 자료를 보내 달라고 함');
  await press(box, '전화 완료');
  await box.getByText(/✓ 전화 완료 저장됨/).waitFor();
  await panel.locator('.ppl-recent').getByText('소개 자료를 보내 달라고 함').waitFor();
  await panel.locator('.ppl-everything .ppl-pane-tab').first().waitFor({ state:'attached' });
  for (const name of ['볼 사람 지정','영업자 연결','보상','기존 거래처 연결','월간 용역 서류에 등재']) assert.equal(await viewer.getByRole('button', { name, exact:true }).count(), 0, name);
  assert.doesNotMatch(await viewer.locator('.ppl').innerText(), /비공개 대상자/);
  await viewer.screenshot({ path:path.join(shots, '02-recorder-after.png') });
  await box.getByLabel('메모', { exact:true }).fill('담당자 회의 중');
  await press(box, '다음 회사 →');
  await panel.getByRole('heading', { name:'가상 미회신사 2' }).waitFor();
  const called = await db.rpc('erp_sales_parent_detail', { p_id:cold[0] });
  assert.deepEqual(called.activities.map(a => [a.call_result, a.salesperson, a.note]), [['talked','김가상','소개 자료를 보내 달라고 함\n담당자 회의 중']]);
  assert.deepEqual(await db.query('select recorded_by from private.erp_parent_activities where prospect_id=$1', [cold[0]]), [{ recorded_by:LEAD }]);
  await press(box, '부재중');
  await box.getByText(/✓ 부재중 저장됨/).waitFor();
  await press(box, '되돌리기');
  await box.getByRole('button', { name:'전화 완료', exact:true }).waitFor();
  assert.equal((await db.rpc('erp_sales_parent_detail', { p_id:cold[1] })).activities.length, 0);

  await viewer.locator('[data-group=active]').click();
  await press(viewer, '회사 추가');
  const form = viewer.locator('dialog.ppl-dialog');
  assert.equal(await form.locator('[name=party_id],[name=reward_candidate]').count(), 0);
  await form.locator('[name=name]').fill('가상 추가사');
  await press(form, '저장');
  await viewer.locator('.ppl-pick').filter({ hasText:'가상 추가사' }).waitFor();
  await viewer.locator('.ppl-menu > summary').click();
  await press(viewer, '영업자 현황');
  await form.locator('.agt-row').first().waitFor();
  assert.equal(await form.getByRole('button', { name:'영업자 등록' }).count(), 0);
  await press(form, '닫기');

  // 다른 화면에서 이미 바뀐 지정을 덮지 않고 실제 상태를 다시 보여 준다.
  const { grants:[grant] } = await db.rpc('erp_sales_parent_access');
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:null, p_expected:grant.id });
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:'record', p_expected:null });
  await dialog.getByRole('button', { name:'김가상 · 가상 이사 해제' }).click();
  await dialog.getByRole('alert').filter({ hasText:'다른 화면에서 변경되었습니다' }).waitFor();
  await dialog.getByRole('button', { name:'김가상 · 가상 이사 해제' }).click();
  await dialog.getByText('지정을 해제했습니다.').waitFor();

  // 해제하면 열어 둔 화면도 닫히고 메뉴가 사라진다.
  await viewer.evaluate(() => window.TaejangMenuAuthority.refresh());
  await viewer.getByText('이 메뉴의 접근 권한이 변경되었습니다.').waitFor();
  assert.deepEqual(await names(viewer), base);
  await viewer.close();
  viewer = await open('lead', 'erp_sales.manage');
  await viewer.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();

  await ops.setViewportSize({ width:390, height:760 });
  await server.noOverflow(ops, '390 지정 창');
  await ops.screenshot({ path:path.join(shots, '05-assign-390.png') });
  assert.deepEqual(errors, []);
  console.log('ok - 볼 사람 지정·변경·해제, 지정된 사람의 메뉴 하나와 보기·기록 화면, 충돌과 즉시 회수');
} finally { await browser.close(); server.close(); await db.close(); }
