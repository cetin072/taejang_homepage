// Pipeline registration through a five-company monthly document set, in real Chromium against isolated PGlite.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import JSZip from '../app/assets/vendor/jszip-3.10.1.min.js';
import { prepareMonthlyPdf } from '../scripts/build-monthly-pdf.mjs';
import { createParentDatabase, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

await prepareMonthlyPdf(process.cwd());
const shots = path.resolve(process.env.PPR_SHOTS || 'admin-ui-qa-artifacts/erp-parent-register');
await mkdir(shots, { recursive:true });
const db = await createParentDatabase();
await db.raw(await readFile('supabase/migrations/20261226030000_monthly_document_reconciliation.sql', 'utf8'));
await db.raw(await readFile('supabase/migrations/20261228025500_parent_capacity_drafts.sql','utf8'));
const draftGet = 'monthly_client_documents_equity_get';
const draftSave = 'monthly_client_documents_equity_save';
const emptyPlan = {added:[],changes:{},settings:{}};
assert.equal((await db.rpc(draftGet)).revision,0);
await assert.rejects(db.rpc(draftGet,{}, {actor:LEAD}), /FORBIDDEN/);
await assert.rejects(db.as(OPS,'authenticated','select * from public.parent_capacity_drafts'), /permission denied/);
assert.equal((await db.rpc(draftSave,{p_expected_revision:0,p_doc:emptyPlan})).revision,1);
assert.equal((await db.rpc(draftSave,{p_expected_revision:0,p_doc:{...emptyPlan,settings:{margin:4}}})).conflict,true);
assert.deepEqual((await db.rpc(draftGet)).doc,emptyPlan);
const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const month = offset => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + offset); return d.toISOString().slice(0, 7); };
const [y, m] = [0, 1].map(o => month(o)).map(k => k.split('-').map(Number)).map(([a, b]) => ({ p_year:a, p_month:b }));

// This month is confirmed with four companies; next month is an existing four-company draft.
const four = await db.rpc('monthly_client_documents_company_defaults');
for (const [args, key] of [[y, month(0)], [m, month(1)]]) await db.rpc('monthly_client_documents_save', { ...args, p_expected_revision:0,
  p_payload:{ common:{ year:args.p_year, month:args.p_month, docDate:`${key}-10`, perfDate:`${key}-14`, perfDates:[`${key}-14`], noticeActivity:'지역사회 환경정비',
    noticeTextRevision:1, workDescription:'가상 공원 청소', place:'가상 공원 일원', safety:'outdoor', severe:20, mildF:0, mildM:3, base:1295000, rate:70, note:'', extras:[] },
  companies:four } });
await db.rpc('monthly_client_documents_confirm', { ...y, p_expected_revision:1 });

const parties = { 나:randomUUID(), 다:randomUUID() };
for (const [i, [name, id]] of Object.entries(parties).entries()) await db.raw(`insert into public.erp_sales_parties(id,name,kind,business_number,relationships,created_by,updated_by)
  values('${id}','가상${name} 주식회사','company','000000000${i}',array['customer'],'${OPS}','${OPS}')`);
const [a, b, c] = Array.from({ length:3 }, randomUUID);
for (const [id, data, stages] of [[a, { name:'A사' }, 3], [b, { name:'B사', party_id:parties.나 }, 3], [c, { name:'C사' }, 2]]) {
  let row = await db.rpc('erp_sales_parent_save', { p_id:id, p_revision:0, p_data:{ next_action:'가상 후속', ...data } });
  for (const stage of ['contract', 'payment', 'register'].slice(0, stages)) row = await db.rpc('erp_sales_parent_save_stage',
    { p_id:id, p_revision:row.revision, p_stage:stage, p_state:'confirmed', p_on:today, p_note:'가상 증빙' });
}

const loader = ['vendor/jszip-3.10.1.min.js', 'monthly-client-document-core.js', 'monthly-client-document-docx.js', 'monthly-client-document-email.js', 'monthly-client-documents.js']
  .map(file => `<script src="/app/assets/${file}"></script>`).join('')
  + `<link rel="stylesheet" href="/app/assets/monthly-client-documents.css"><script>window.TaejangMonthlyClientDocumentsLoader=s=>window.MonthlyClientDocuments.open(s);</script>`;
const stubs = {};
const server = await startParentServer(db, { caps:['erp_sales.read', 'erp_sales.write', 'monthly_client_documents.manage'], scripts:loader, stubs });
const browser = await chromium.launch({ executablePath:server.executablePath });
try {
  const page = await browser.newPage({ viewport:{ width:1440, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = (name, options) => page.screenshot({ path:path.join(shots, name + '.png'), ...options });
  const saveFile = async (action, name) => {
    const [download] = await Promise.all([page.waitForEvent('download'), action()]);
    await download.saveAs(path.join(shots, name));
    return { name:download.suggestedFilename(), bytes:await readFile(path.join(shots, name)) };
  };
  await page.goto(server.base + '?view=crm.parent_pipeline');
  // A synthetic seal image; the real seal never leaves the database.
  stubs.monthly_client_documents_pdf_seal = { webp:await page.evaluate(() => { const n = document.createElement('canvas'); n.width = n.height = 64;
    const x = n.getContext('2d'); x.strokeStyle = 'red'; x.lineWidth = 6; x.strokeRect(6, 6, 52, 52); return n.toDataURL('image/webp').split(',')[1]; }) };
  const dialog = page.locator('dialog.ppl-dialog');
  await page.locator('.ppl-item').first().waitFor();
  assert.equal(await page.getByRole('button', { name:/에 등재$/ }).count(), 0, 'unfinished companies have no button');
  await page.getByRole('button', { name:/^완료 2/ }).click();

  // No ledger link yet: point to linking first.
  await page.getByRole('button', { name:'A사 월간 용역 서류에 등재' }).click();
  await dialog.getByText('먼저 거래처 원장의 회사와 연결해 주세요', { exact:false }).waitFor();
  await dialog.getByRole('button', { name:'거래처 연결하기' }).click();
  await dialog.getByLabel('기존 거래처 연결').selectOption(parties.다);
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });

  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height:900 });
    await page.getByRole('button', { name:'가상나 주식회사 월간 용역 서류에 등재' }).click();
    assert.ok(await dialog.evaluate(n => n.scrollWidth <= n.clientWidth), 'register form fits ' + width);
    await server.noOverflow(page, width);
    await shot('register-form-' + width);
    if (width !== 1440) await dialog.getByRole('button', { name:'닫기' }).click();
  }
  assert.equal(await dialog.getByLabel('법인명').inputValue(), '가상나 주식회사');
  assert.equal(await dialog.getByLabel('문서 순번').inputValue(), '5');
  assert.equal(await dialog.getByLabel('시작 월').inputValue(), month(1), 'the confirmed month is skipped');
  await dialog.getByLabel('약칭').fill('B사');
  await dialog.getByLabel('지분').fill('40');
  await dialog.getByLabel('계약 인원 한도').fill('5');
  await dialog.getByLabel('지급일수').fill('10');
  await dialog.getByRole('button', { name:'입력 내용 확인' }).click();
  assert.equal(await dialog.getByRole('button', { name:'등재 확정' }).count(), 0, 'share above the remaining total stays in the form');
  await dialog.getByLabel('지분').fill('10');
  await dialog.getByRole('button', { name:'입력 내용 확인' }).click();
  await dialog.getByRole('button', { name:'등재 확정' }).waitFor();
  assert.match(await dialog.innerText(), new RegExp(`B사[\\s\\S]*10%[\\s\\S]*5명[\\s\\S]*10일[\\s\\S]*${month(1)}`));
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height:900 });
    assert.ok(await dialog.evaluate(n => n.scrollWidth <= n.clientWidth), 'review fits ' + width);
    await shot('register-review-' + width);
  }
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await dialog.getByRole('button', { name:'등재 확정' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await db.query('select count(*)::int n from public.monthly_client_document_company_defaults'))[0].n, 4);
  await dialog.getByRole('button', { name:'입력 고치기' }).click();
  assert.equal(await dialog.getByLabel('지분').inputValue(), '10', 'input survives a failure');
  assert.equal(await page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges()), true);
  await dialog.getByRole('button', { name:'입력 내용 확인' }).click();
  await dialog.getByRole('button', { name:'등재 확정' }).click();
  await dialog.waitFor({ state:'detached' });
  await page.getByText(`등재됨 · ${month(1)}부터`).waitFor();
  assert.equal(await page.getByRole('button', { name:'가상나 주식회사 월간 용역 서류에 등재' }).count(), 0);
  await page.locator(`[data-company="${b}"] [data-stage=payment]`).click();
  assert.deepEqual(await dialog.locator('[name=state]').evaluateAll(nodes => nodes.map(n => n.value)), ['confirmed']);
  await dialog.getByRole('button', { name:'닫기' }).click();
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height:900 });
    await server.noOverflow(page, width);
    await shot('registered-list-' + width, { fullPage:true });
  }

  // The link opens the start month: the old four-company draft gains the client as an unsaved addition.
  await page.getByRole('button', { name:'가상나 주식회사 월간 용역 서류 열기' }).click();
  const tabs = page.getByRole('navigation', { name:'입력 구분' }).getByRole('button');
  const tab = name => page.getByRole('navigation', { name:'입력 구분' }).getByRole('button', { name, exact:true });
  const btn = name => page.getByRole('button', { name, exact:true });
  await page.getByText(/저장 안 됨 · .*B사/).waitFor();
  assert.equal(await page.getByLabel('기준 월').inputValue(), month(1));
  assert.deepEqual(await tabs.allInnerTexts(), ['공통 입력', ...four.map(c => c.key), 'B사']);
  assert.equal(await tab('B사').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.MonthlyClientDocuments.hasUnsavedChanges()), true);
  assert.equal(await btn('확정').isDisabled(), true, 'an unsaved addition cannot be confirmed');
  await tab('공통 입력').click();
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height:900 });
    await server.noOverflow(page, width);
    await shot('monthly-five-unsaved-' + width, { fullPage:true });
  }
  await btn('저장').click();
  await page.getByText('월별 서류를 저장했습니다.').waitFor();
  assert.equal(await page.locator('[data-mcd-added]').count(), 0);
  assert.equal(await page.evaluate(() => window.MonthlyClientDocuments.hasUnsavedChanges()), false);
  const stored = (await db.rpc('monthly_client_documents_get_month', m)).payload.companies;
  assert.equal(stored.length, 5);
  assert.equal('startMonth' in stored[4], false);
  await btn('확정').click();
  await page.getByText('월을 확정했습니다.').waitFor();
  const linkedRow = page.locator('.mcd-dispatch-row', { hasText:'B사' });
  for (const step of [4,5]) {
    await linkedRow.locator('[data-billing$="-'+step+'"]').getByText('계약 확인',{exact:true}).waitFor({state:'attached'});
  }
  assert.equal(await linkedRow.locator('[data-billing]').count(), 2, 'both billing steps follow the linked party');

  page.on('dialog', d => d.accept());
  const all = await saveFile(() => btn('선택 회사 서류 모음').click(), 'five-companies.docx');
  assert.match(all.name, /모회사 5사 전체_공문\+견적서\+결과보고서\.docx$/);
  const xml = await (await JSZip.loadAsync(all.bytes)).file('word/document.xml').async('string');
  for (const text of ['가상나 주식회사', '3,626,000', `${month(1)}-05`]) assert.ok(xml.includes(text), text);
  assert.doesNotMatch(xml, /\{\{\w+\}\}/);
  await tab(four[0].key).click();
  await page.getByLabel('이 회사를 여러 회사 합본에 포함').uncheck();
  const partial = await saveFile(() => btn('선택 회사 서류 모음').click(), 'four-of-five.docx');
  assert.ok(partial.name.includes([...four.slice(1).map(c => c.key), 'B사'].join('·')), partial.name);

  await tab('B사').click();
  await shot('monthly-new-company-1440', { fullPage:true });
  await btn('공문 + 견적서 합본').click();
  const output = page.locator('dialog[open]');
  await output.getByRole('button', { name:'PDF 다운로드' }).and(page.locator(':enabled')).waitFor({ timeout:30000 });
  await shot('new-company-preview-1440');
  const word = await saveFile(() => output.getByRole('button', { name:'Word 받기' }).click(), 'new-company-notice-quote.docx');
  assert.ok((await (await JSZip.loadAsync(word.bytes)).file('word/document.xml').async('string')).includes('가상나 주식회사'));
  const pdf = await saveFile(() => output.getByRole('button', { name:'PDF 다운로드' }).click(), 'new-company-notice-quote.pdf');
  const loaded = await PDFDocument.load(pdf.bytes);
  assert.equal(loaded.getPageCount(), 2);
  assert.equal(loaded.getSubject(), `taejang-monthly/${month(1)}/parent-${b}`);
  await output.getByRole('button', { name:'닫기' }).click();

  // Five existing companies in the planner: 6+7+5+7+4 people at the monthly unit price.
  await page.evaluate(() => window.TaejangMonthlyClientDocumentsLoader({equityOnly:true}));
  const cap = page.locator('.parent-capacity');
  await cap.locator('.pc-co').first().waitFor();
  assert.equal(await cap.locator('.pc-co').count(), 5);
  assert.doesNotMatch(await cap.innerText(), /NaN|undefined/);
  assert.match(await cap.locator('.pc-kpi').nth(0).innerText(), /29명/);
  assert.match(await cap.locator('.pc-kpi').nth(2).innerText(), /2,629만원/);
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({ width, height:900 });
    await server.noOverflow(page, 'capacity ' + width);
  }
  await shot('capacity-five-1440', { fullPage:true });

  // 이번 달 0주인 후보를 다음 달에 채용과 함께 확정한 뒤 다시 조정한다.
  const addCandidate = async (name, need) => {
    await cap.getByRole('tab', { name:'배정' }).click();
    await cap.locator('[data-open=add]').click();
    await cap.locator('.pc-add-form [name=name]').fill(name);
    await cap.locator('.pc-add-form [name=need]').fill(String(need));
    await cap.locator('.pc-add-form button').click();
  };
  const applyPlan = async () => {
    await cap.getByRole('tab', { name:'지분' }).click();
    await cap.locator('[data-act=apply]').click();
  };
  const savedRegister = async () => {
    const save = cap.getByRole('button',{name:'ERP 저장'});
    if(await save.isEnabled()) await save.click();
    await cap.getByText(/내 ERP에 저장됨/).waitFor();
    const latest = await db.rpc('monthly_client_documents_equity_get');
    return latest.doc.changes[month(2)]?.register;
  };
  await addCandidate('가상 후보 갑', 12);
  await cap.locator(`[data-month="${month(2)}"]`).click();
  await cap.locator('.pc-top [data-open=settings]').click();
  await cap.locator('[data-k=credit]').fill('41');
  await cap.locator('[data-act=close]').click();
  await applyPlan();
  const hired = await savedRegister();
  assert.ok(hired.hires > 0 && hired.staff.severe > 20 && hired.credit > 41);
  await addCandidate('가상 후보 을', 1);
  await applyPlan();
  const revised = await savedRegister();
  assert.equal(revised.hires, hired.hires);
  assert.deepEqual(revised.staff, hired.staff);
  assert.equal(revised.credit, hired.credit);
  assert.doesNotMatch(await cap.locator('.pc-alert').innerText(), /채용 필요/);

  await cap.locator(`[data-month="${month(1)}"]`).click();
  await cap.locator('.pc-top [data-open=settings]').click();
  const issuedField = cap.locator('[data-k=issued]');
  await issuedField.press('Control+a');
  await issuedField.press('Backspace');
  await issuedField.press('2');
  await issuedField.press('Tab');
  assert.equal(await issuedField.inputValue(), '10,000');
  await cap.locator('[data-k=others]').fill('3');
  await cap.locator('[data-act=close]').click();
  assert.deepEqual(await savedRegister(), revised, '거절한 총 발행주식 입력은 뒤 달 확정을 지우지 않는다');
  await cap.locator('.pc-top [data-open=settings]').click();
  await cap.locator('input[type=file]').setInputFiles({name:'broken.json', mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({added:[{}],changes:{}}))});
  await cap.getByText('불러올 수 없는 파일입니다').waitFor();
  assert.deepEqual(await savedRegister(), revised, '잘못된 파일은 저장된 지분 계획을 덮어쓰지 않는다');
  await cap.getByRole('tab', { name:'배정' }).click();
  await cap.getByRole('button', { name:'가상 후보 갑 상세' }).click();
  await cap.locator('.pc-dialog summary').click();
  await cap.locator('[data-act=remove]').click();
  assert.equal(await savedRegister(), undefined, '삭제된 후보에게 주식을 준 뒤 달 확정은 해제한다');
  await cap.locator(`[data-month="${month(2)}"]`).click();
  assert.doesNotMatch(await cap.locator('.pc-alert').innerText(), /주주 합계/);
  await cap.locator('.pc-top [data-open=settings]').click();
  await cap.locator('[data-k=issued]').fill('10001');
  await cap.locator('[data-act=close]').click();
  await cap.getByRole('tab', { name:'지분' }).click();
  assert.match(await cap.locator('.pc-alert').innerText(), /주주 합계/);
  assert.equal(await cap.locator('[data-act=apply]:enabled').count(), 0);

  // The confirmed earlier month never shows the new client, even when its tab was selected.
  await page.evaluate(start => window.TaejangMonthlyClientDocumentsLoader({month:start}), month(1));
  await btn('정기 용역').click();
  await page.getByLabel('기준 월').fill(month(0));
  await page.locator('.mcd-month .mcd-status-line').filter({ hasText:/^확정$/ }).waitFor();
  await btn('확정 해제').waitFor();
  await page.waitForFunction(expected => document.querySelector('[aria-label="기준 월"]')?.value === expected, month(0));
  assert.deepEqual(await tabs.allInnerTexts(), ['공통 입력', ...four.map(c => c.key)]);
  assert.equal(await tab('공통 입력').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.MonthlyClientDocuments.hasUnsavedChanges()), false);
  const old = await saveFile(() => btn('선택 회사 서류 모음').click(), 'four-companies.docx');
  assert.match(old.name, /모회사 4사 전체_공문\+견적서\+결과보고서\.docx$/);
  await shot('monthly-previous-month-1440', { fullPage:true });
  // A brand-new later month starts from the five defaults.
  await page.getByLabel('기준 월').fill(month(2));
  await page.getByText(/새 월 · /).waitFor();
  assert.equal(await tabs.count(), 6);
  assert.deepEqual(errors, []);
  console.log('parent register browser checks passed; screenshots in ' + shots);
} catch (error) {
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path:path.join(shots, 'failure.png') }).catch(() => {});
  throw error;
} finally { await browser.close(); server.close(); await db.close(); }
