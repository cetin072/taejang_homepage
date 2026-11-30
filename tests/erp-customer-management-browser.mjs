import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createERPBrowserServer } from './helpers/erp-sales-browser-server.mjs';
import { OPS, WORKER } from './helpers/erp-sales-isolated-db.mjs';

const fixture = await createERPBrowserServer({ customerManagement: true, productAutomation: true });
const { db } = fixture;
const url = new URL(fixture.url);
url.searchParams.set('view', 'erp_sales.customers');
const directory = process.env.ERP_CRM_QA_OUTPUT || 'admin-ui-qa-artifacts/erp-customer-management';
let browser;

try {
  const newParty = (name, number) => db.rpc('erp_sales_save_master', {
    p_kind: 'party', p_data: { name, kind: 'company', business_number: number, phone: '055-000-1111',
      contact_name: '원장 담당자', relationships: ['customer'], active: true }
  });
  const alpha = newParty('검수용 동백유통', '9000000001');
  const beta = newParty('검수용 솔빛상사', '9000000002');
  const contactId = '10000000-0000-4000-8000-000000000030';
  const contactArgs = {
    p_party_id: beta.id, p_id: contactId, p_revision: 0, p_name: '검수 타사 담당자',
    p_department: '', p_job_title: '', p_phone: '', p_email: '', p_active: true
  };
  db.rpc('erp_sales_customer_save_contact', contactArgs);
  db.rpc('erp_sales_customer_save_contact', contactArgs);
  assert.equal(db.rpc('erp_sales_customer_detail', { p_party_id: beta.id }).contacts.length, 1);

  const activityArgs = {
    p_party_id: alpha.id, p_id: '10000000-0000-4000-8000-000000000031', p_contact_id: contactId,
    p_channel: 'phone', p_occurred_at: '2026-01-01T09:00:00+09:00', p_note: '잘못 연결된 담당자', p_next_contact_on: null
  };
  const raises = (fn, pattern) => assert.throws(fn, error => pattern.test(String(error.stderr || error.message)));
  raises(() => db.rpc('erp_sales_customer_record_activity', activityArgs), /CRM_CONTACT_NOT_FOUND/);
  raises(() => db.rpc('erp_sales_customer_list', {}, { actor: WORKER }), /ERP_FORBIDDEN/);
  raises(() => db.rpc('erp_sales_customer_detail', { p_party_id: alpha.id }, { actor: WORKER }), /ERP_FORBIDDEN/);
  raises(() => db.rpc('erp_sales_customer_save_contact', contactArgs, { actor: WORKER }), /ERP_FORBIDDEN/);
  raises(() => db.sql('select public.erp_sales_customer_list()', { role: 'anon', actor: null }), /permission denied/);
  raises(() => db.sql('select * from private.erp_customer_contacts', { actor: OPS }), /permission denied/);
  raises(() => db.sql('select * from private.erp_customer_activities', { actor: OPS }), /permission denied/);
  db.raw(`insert into public.role_simulation_modes(profile_id,role_code,expires_at)
    values ('${OPS}','general_worker',now()+interval '5 minutes');`);
  raises(() => db.rpc('erp_sales_customer_list'), /ERP_FORBIDDEN/);
  db.raw(`delete from public.role_simulation_modes where profile_id='${OPS}';`);

  await mkdir(directory, { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const search = async term => {
    await page.getByLabel('고객 검색').fill(term);
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.crm-status')?.textContent === '');
  };
  const open = () => page.getByRole('button', { name: '검수용 동백유통', exact: true }).click();
  const dialog = () => page.getByRole('dialog');
  const save = async () => {
    await dialog().getByRole('button', { name: '저장', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    await page.getByText('저장했습니다.', { exact: true }).waitFor();
  };
  const fit = () => page.evaluate(() => ({
    fits: document.documentElement.scrollWidth <= innerWidth,
    dialogFits: !document.querySelector('dialog[open]') || (() => {
      const el = document.querySelector('dialog[open]');
      const b = el.getBoundingClientRect();
      return b.left >= 0 && b.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
    })()
  }));

  await page.goto(url.href);
  await page.getByRole('button', { name: '검수용 솔빛상사', exact: true }).waitFor();
  await page.getByRole('link', { name: '고객관리', exact: true }).waitFor({ state: 'attached' });
  await page.screenshot({ path: path.join(directory, '고객목록-1440.png') });
  await search('원장 담당자');
  assert.equal(await page.getByRole('button', { name: '검수용 솔빛상사', exact: true }).count(), 1);
  await open();
  await page.getByRole('heading', { name: '검수용 동백유통', exact: true }).waitFor();
  await page.getByRole('button', { name: '분류 수정' }).click();
  await dialog().getByLabel('상품 고객').check();
  await dialog().getByLabel('협력기업·기관').check();
  await save();
  for (const contact of ['이검수 구매', '박검수 회계']) {
    await page.getByRole('button', { name: '담당자 추가' }).click();
    await dialog().getByLabel('이름').fill(contact);
    await dialog().getByLabel('부서').fill('검수 부서');
    if (contact.startsWith('이')) {
      await page.evaluate(() => { window.fixtureFailNext = true; });
      await dialog().getByRole('button', { name: '저장', exact: true }).click();
      await dialog().getByRole('alert').getByText(/처리하지 못했습니다/).waitFor();
      assert.equal(await dialog().getByLabel('이름').inputValue(), contact);
    }
    await save();
  }
  for (const [channel, note] of [['phone', '가상 샘플 확인 전화'], ['visit', '가상 공급 상담 방문']]) {
    await page.getByRole('button', { name: '연락 기록 추가' }).click();
    await dialog().getByLabel('연락 수단').selectOption(channel);
    await dialog().getByLabel('연락 담당자').selectOption({ label: '이검수 구매' });
    await dialog().getByLabel('연락 내용').fill(note);
    await dialog().getByLabel('다음 연락일').fill('2099-12-10');
    await save();
  }
  const entryCount = db.rpc('erp_sales_customer_detail', { p_party_id: alpha.id }).activities.length;
  const replayArgs = { ...activityArgs, p_contact_id: null, p_note: '가상 이력 재전송' };
  db.rpc('erp_sales_customer_record_activity', replayArgs);
  db.rpc('erp_sales_customer_record_activity', replayArgs);
  assert.equal(db.rpc('erp_sales_customer_detail', { p_party_id: alpha.id }).activities.length, entryCount + 1);
  raises(() => db.rpc('erp_sales_customer_record_activity', { ...replayArgs, p_note: '다른 내용' }), /CRM_REQUEST_CONFLICT/);
  assert.equal(db.rpc('erp_sales_customer_detail', { p_party_id: alpha.id }).party.next_contact_on, '2099-12-10');

  await page.getByRole('button', { name: '이검수 구매 수정' }).click();
  await dialog().getByLabel('이름').fill('이검수 새 이름');
  const original = db.rpc('erp_sales_customer_detail', { p_party_id: alpha.id }).contacts.find(c => c.name === '이검수 구매');
  db.rpc('erp_sales_customer_save_contact', { ...contactArgs, p_party_id: alpha.id, p_id: original.id,
    p_revision: original.revision, p_name: original.name, p_department: '가상 동시 수정' });
  await dialog().getByRole('button', { name: '저장', exact: true }).click();
  await dialog().getByRole('alert').getByText(/다른 화면에서 수정/).waitFor();
  assert.equal(await dialog().getByLabel('이름').inputValue(), '이검수 새 이름');
  page.once('dialog', popup => popup.dismiss());
  await page.keyboard.press('Escape');
  assert.ok(await dialog().isVisible());
  page.once('dialog', popup => popup.accept());
  await dialog().getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByRole('button', { name: '새로고침', exact: true }).click();
  await page.getByText('가상 동시 수정').waitFor();

  await page.getByRole('button', { name: '이검수 구매 수정' }).click();
  await dialog().getByLabel('이름').fill('검수 변경된 담당자');
  await dialog().getByLabel('활성 담당자').uncheck();
  await save();
  assert.equal(await page.getByText('방문 · 이검수 구매', { exact: true }).count(), 1);
  await page.screenshot({ path: path.join(directory, '고객상세-1440.png'), fullPage: true });

  await page.reload();
  await page.getByRole('button', { name: '검수용 동백유통', exact: true }).waitFor();
  await search('박검수 회계');
  assert.equal(await page.getByRole('button', { name: '검수용 솔빛상사', exact: true }).count(), 0);
  await page.getByLabel('고객 분류').selectOption('follow_up');
  await open();
  await page.getByText('가상 공급 상담 방문', { exact: true }).waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: path.join(directory, '고객상세-' + width + '.png'), fullPage: true });
    await page.getByRole('button', { name: '연락 기록 추가' }).click();
    assert.deepEqual(await fit(), { fits: true, dialogFits: true });
    assert.equal(await dialog().getByLabel('연락 담당자').getByText('검수 변경된 담당자').count(), 0);
    await page.screenshot({ path: path.join(directory, '연락기록-' + width + '.png') });
    await dialog().getByRole('button', { name: '닫기', exact: true }).click();
  }
  await page.getByRole('button', { name: '담당자 추가' }).click();
  await dialog().getByLabel('이름').fill('화면 권한 회수 검수');
  await page.evaluate(() => {
    window.fixtureActor = 'worker';
    document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
  });
  await page.getByText('고객관리 화면에 접근할 권한이 없습니다.').waitFor();
  assert.equal(await page.locator('.crm-workspace input').count(), 0);
  url.searchParams.set('fixtureActor', 'lead');
  await page.goto(url.href);
  await page.getByRole('heading', { name: '이 화면에 접근할 권한이 없습니다.' }).waitFor();
  assert.equal(await page.getByRole('link', { name: '고객관리', exact: true }).count(), 0);
  assert.equal(await page.getByText('검수용 동백유통').count(), 0);
  assert.deepEqual(errors, []);
  assert.equal(db.raw(`select contact_name from public.erp_sales_parties where id='${alpha.id}';`), '원장 담당자');
  console.log('PASS CRM persisted flows, revisions, replay, role and direct RPC guard, 1440/390/320px');
} finally {
  await browser?.close();
  await fixture.close();
}
