// Real shell and RPCs against one disposable PGlite per viewport. No hosted endpoints.
// Set ERP_COMPENSATION_CAPTURE=1 to refresh the local before/after review artifacts.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createCompensationDatabase, WORKER } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const out = process.env.ERP_COMPENSATION_CAPTURE === '1' && path.resolve('../commission-review/after');
const results = [];
if (out) await mkdir(out, { recursive:true });

// The parent fixture normally forwards only CRM calls. Forward ERP sales calls on
// this same loopback origin so navigation between the two screens keeps the DB.
const scripts = `<link rel="stylesheet" href="/app/assets/erp-sales.css">
<script src="/app/assets/erp-sales.js"></script><script>
window.TaejangErpSalesLoader = view => window.TaejangErpSales.open(view);
const app = window.TaejangApp;
app.roleCodes = () => new Set(app.getActualRoles());
const originalRpc = app.rpc;
app.rpc = async (name, params = {}) => {
  if (!name.startsWith('erp_sales_')) return originalRpc(name, params);
  const res = await fetch('/fixture-rpc', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ name, params, actor:window.fixtureActor }) });
  const data = await res.json();
  if (!res.ok) throw Error(data.message);
  return data;
};
</script>`;

async function run(width, height) {
  const db = await createCompensationDatabase();
  let server, browser, page;
  const errors = [];
  try {
    const company = await db.company('가상 새봄산업');
    server = await startParentServer(db, { scripts, caps:['erp_sales.read','erp_sales.write','erp_sales.confirm'] });
    browser = await chromium.launch({ executablePath:server.executablePath });
    const mobile = width < 500;
    page = await browser.newPage({ viewport:{width,height}, locale:'ko-KR', timezoneId:'Asia/Seoul',
      serviceWorkers:'block', hasTouch:mobile, isMobile:mobile });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', res => {
      if (res.status() >= 400) errors.push(res.status() + ' ' +
        (res.request().postDataJSON()?.name || new URL(res.url()).pathname));
    });
    const origin = new URL(server.base).origin;
    await page.context().route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const role = (type, name, root = page) => root.getByRole(type, { name, exact:true });
    const button = (name, root) => role('button', name, root);
    const press = locator => mobile ? locator.tap() : locator.click();
    const shot = async key => {
      await page.evaluate(() => document.fonts.ready);
      await server.noOverflow(page, key);
      for (const box of await page.locator('dialog[open], .pcomp, .erp-parent-settlements').all()) {
        assert.ok(await box.evaluate(e => e.scrollWidth <= e.clientWidth + 1), key + ' horizontal overflow');
      }
      assert.deepEqual(errors, [], key);
      if (!out) return;
      const file = key + '-' + width + '.png';
      await page.screenshot({ path:path.join(out,file), animations:'disabled' });
      results.push({ file,width,height,view:new URL(page.url()).search,errors:[...errors],
        text:await page.locator('body').innerText() });
    };

    const crm = server.base + '?view=crm.parent_pipeline';
    await page.goto(crm);
    await press(page.locator('[data-company="' + company.id + '"] .ppl-pick'));
    const workspace = page.locator('.ppl-panel');
    // 보상은 탭이 아니라 더보기에 있다.
    const compensation = button('영업자·보상 약정',workspace);
    await press(workspace.locator('.ppl-everything > summary'));
    await workspace.locator('.ppl-more > summary').waitFor();
    assert.equal(await workspace.locator('.ppl-switch [data-tab=compensation]').count(),0);
    assert.equal(await compensation.isVisible(),false);
    await shot('company');
    await press(workspace.locator('.ppl-more > summary'));
    await press(button('단계별 근거',workspace));
    const dialog = page.locator('dialog[open]');
    await dialog.getByText(/^산입 시작 · /).waitFor();
    await shot('company-detail');
    await press(button('닫기',dialog));
    await press(compensation);
    const panel = dialog.locator('.pcomp');
    const example = panel.locator('details.pcomp-example');
    await button('새 약정 초안').waitFor();
    assert.equal(await example.evaluate(e => e.open),false);
    await shot('agreement');
    await press(example.locator('summary'));
    assert.equal(await example.evaluate(e => e.open),true);
    const illustration = await example.innerText();
    for (const value of ['가안 전용','90,650원','543,900원','1,087,800원','271,950원']) assert.ok(illustration.includes(value));
    assert.equal(await example.locator('input,select,button').count(), 0);
    await example.scrollIntoViewIfNeeded();
    await shot('simulation');
    await press(button('새 약정 초안'));
    const field = name => panel.getByLabel(name, {exact:true}).or(role('combobox',name,panel));
    const save = () => press(button('초안 저장',panel));
    const confirm = async (locator, expected) => {
      const answer = page.waitForEvent('dialog').then(async d => {
        const message = d.message();
        await d.accept();
        assert.match(message, expected);
      });
      await Promise.all([answer,press(locator)]);
    };
    for (const label of ['약정 비율 또는 정액','익월 정산일 (1~31)','총 상한 (원, 선택)','주기','산정 방식']) {
      assert.equal(await field(label).inputValue(), '', label);
    }
    for (const [label,value] of [
      ['구분','external'],['목적','new'],['연결 법인의 계약',company.contract.id],
      ['산정 방식','percent'],['주기','monthly'],['등록 영업자',db.agents[0].id]
    ]) await field(label).selectOption(value);
    // Deliberately differ from the 5% / 15th illustration.
    for (const [label,value] of [
      ['용역 시작일 (승인 시 필수)','2026-01-01'],['시작 월','2026-01'],['종료 월 (포함)','2026-12'],
      ['약정 비율 또는 정액','4'],['익월 정산일 (1~31)','17'],['단일 배분율 (%)','100'],
      ['약정·변경 근거','가상 합의서 01']
    ]) await field(label).fill(value);
    for (const label of ['소개','성사','제한 대상에 해당하지 않음을 확인했습니다.']) await press(field(label));
    await panel.locator('form').evaluate(e => e.scrollIntoView({block:'start'}));
    await shot('draft');
    await save();
    await press(button('승인 검토',panel));
    await panel.getByText(/승인 전 확인 필요.*법무·세무/).waitFor();
    await panel.getByText(/승인 전 확인 필요.*기여/).waitFor();
    assert.equal(await button('약정 승인',panel).count(),0);
    const read = () => db.read(company);
    const draft = await read();
    assert.equal(draft.agreements[0].status,'draft');
    assert.deepEqual(draft.lines,[]);
    assert.deepEqual(draft.payouts,[]);
    await press(button('약정 목록',panel));
    await press(button('초안 수정',panel));
    await field('기여 근거 (승인 시 필수)').fill('가상 소개 및 계약 성사 기록');
    await field('법무 검토 근거 (승인 시 필수)').fill('가상 법무 02');
    await field('세무 검토 근거 (승인 시 필수)').fill('가상 세무 03');
    await field('약정·변경 근거').fill('가상 검토 기록 추가');
    await save();
    await press(button('승인 검토',panel));
    await field('약정 승인 근거').fill('가상 승인 04');
    await shot('review');
    await confirm(button('약정 승인',panel),/약정 승인/);
    await button('변경 초안',panel).waitFor();
    const approved = (await read()).agreements.find(a => a.status === 'approved');
    assert.equal(Number(approved.value),4);
    assert.equal(approved.cap,null);
    assert.equal(approved.version,3);
    assert.equal(approved.participants[0].contribution,'가상 소개 및 계약 성사 기록');
    const sale = await db.sale(company,'2026-01-01');
    await db.collect(sale,997150,db.today);
    const [line] = (await read()).lines;
    assert.equal(Number(line.net_received),997150);
    assert.equal(Number(line.basis_amount),906500);
    assert.equal(Number(line.available),36260);
    assert.equal(line.due_on,'2026-02-17');
    await press(role('link','회사별 정산 보기',panel));
    const queue = page.locator('.erp-parent-settlements');
    const card = queue.locator('.erp-compensation-card');
    await button('지급 승인',queue).waitFor();
    assert.equal(await role('tab','지급 대기').getAttribute('aria-selected'),'true');
    assert.equal(new URL(page.url()).searchParams.get('compensation'),company.id);
    for (const value of ['2026-01','가상 새봄산업','997,150','906,500','36,260','2026-02-17']) {
      assert.ok((await card.innerText()).includes(value),value);
    }
    await shot('pending');
    const period = queue.locator('[name=service_month]');
    await period.fill('2026-02');
    await queue.getByText(/해당하는 보상 내역이 없습니다/).waitFor();
    await period.fill('2026-01');
    await button('지급 승인',queue).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot('payout-ready');
    await press(button('지급 승인',card));
    const input = name => dialog.locator('[name="' + name + '"]');
    await input('tax_category').fill('사업소득');
    await input('evidence').fill('가상 지급 승인 05');
    await shot('payout-approval');
    await confirm(button('지급 승인 기록',dialog),/지급 승인/);
    const pay = button('실제 지급 확인',card);
    await pay.waitFor();
    assert.equal(await button('지급 승인',card).count(),0);
    const pending = await read();
    assert.equal(pending.payouts.length,1);
    const [payout] = pending.payouts;
    assert.equal(payout.outcome,null);
    assert.equal(Number(pending.lines[0].pending),36260);
    assert.equal(Number(pending.lines[0].paid),0);
    assert.equal((await db.rpc('erp_sales_get_payouts',{p_sale_id:sale.id})).parent_compensation,true);
    assert.equal(Number((await db.rpc('erp_sales_list_pending_payouts')).total),0);
    const repeat = { action:'approve',agreement_id:approved.id,sale_id:sale.id,agent_id:line.agent_id,
      amount:36260,direction:'pay',tax_category:'사업소득',evidence:'가상 중복 승인' };
    await assert.rejects(db.settle(repeat),/ERP_PARENT_SETTLE_RECALCULATE/);
    await press(pay);
    await input('amount').fill('36261');
    assert.equal(await input('amount').evaluate(e => e.checkValidity()),false);
    await input('amount').fill('36260');
    await input('evidence').fill('가상 송금 기록 06');
    const on = await input('on').inputValue();
    await shot('payment');
    await confirm(button('실제 지급 확인 기록',dialog),/실제 지급 확인/);
    await card.getByText(/지급 완료/).first().waitFor();
    await page.reload();
    await card.getByText(/지급 완료/).first().waitFor();
    assert.equal(await pay.count(),0);
    assert.equal(await button('지급 승인',card).count(),0);
    await press(card.locator('summary'));
    await card.getByText(/가상 송금 기록 06/).waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot('paid');
    if (mobile) {
      await card.getByText(/가상 송금 기록 06/).scrollIntoViewIfNeeded();
      await shot('paid-evidence');
    }
    const paid = await read();
    assert.equal(paid.payouts.length,1);
    assert.equal(paid.payouts[0].outcome,'paid');
    assert.equal(paid.payouts[0].outcome_on,on);
    assert.equal(Number(paid.lines[0].paid),36260);
    assert.equal(Number(paid.lines[0].available),0);
    await assert.rejects(db.settle(repeat),/ERP_PARENT_SETTLE_RECALCULATE/);
    await press(role('link','유치 현황·약정 보기',card));
    await button('변경 초안',panel).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('compensation'),company.id);
    const totals = await panel.locator('dl.pcomp-totals').innerText();
    assert.match(totals,/지급\s+36,260원/);
    assert.match(totals,/회수 대기\s+0원/);
    await shot('backlink');

    await page.goto(server.base + '?view=erp_sales.manage');
    await press(role('tab','지급 대기'));
    await card.getByText(/지급 완료/).first().waitFor();
    assert.equal(await card.count(),1);
    await press(role('tab','거래처·영업자'));
    await press(button('영업자·영업 관계'));
    await press(page.locator('.erp-sales summary').filter({hasText:'영업 관계 이력'}));
    await shot('agent');
    await page.goto(server.base + '?view=erp_sales.contracts');
    await page.locator('[name=contract_month]').fill('2026-01');
    await page.getByText('확정',{exact:true}).first().waitFor();
    const generate = button('월 매출 생성');
    await generate.waitFor();
    await shot('contract');
    if (mobile) {
      await generate.scrollIntoViewIfNeeded();
      await shot('contract-actions');
    }
    // Legacy companies are absent from the active board. Find one by name and
    // connect it to an unused customer, retaining the original prospect record.
    const legacy = { id:randomUUID(),name:'가상 한빛 기존사' };
    await db.rpc('erp_sales_parent_save',{ p_id:legacy.id,p_revision:0,
      p_data:{name:legacy.name,status_note:'기존 모회사 미연결'} });
    const party = await db.rpc('erp_sales_save_master',{ p_kind:'party',
      p_data:{name:'가상 한빛산업',kind:'company',business_number:'9000000099',relationships:['customer']} });
    await page.goto(crm);
    await press(page.locator('.ppl-menu > summary'));
    await press(button('영업자 현황'));
    await press(button('약정 찾기',dialog));
    await panel.getByRole('searchbox').fill(legacy.name);
    await press(button(legacy.name + ' · 기존 모회사',panel));
    await press(button('기존 거래처 연결',panel));
    const chooser = role('combobox','기존 거래처 연결',dialog);
    await chooser.selectOption(party.id);
    assert.equal(await chooser.locator('option[value="' + company.party.id + '"]').count(),0);
    await shot('link-party');
    await press(button('연결 저장',dialog));
    await button('새 약정 초안',panel).waitFor();
    assert.match(await panel.innerText(),/가상 한빛산업/);
    assert.equal(await button('기존 거래처 연결',panel).count(),0);
    const linked = (await db.read(legacy)).companies.find(c => c.id === legacy.id);
    assert.equal(linked.party_id,party.id);
    assert.equal(linked.existing,true);
    await shot('linked-agreement');
    await assert.rejects(db.rpc('erp_sales_parent_compensation',{p_prospect_id:company.id},{actor:WORKER}),/ERP_FORBIDDEN/);
    await assert.rejects(db.rpc('erp_sales_parent_settle',{p_data:repeat,p_id:payout.id},{actor:WORKER}),/ERP_FORBIDDEN/);
    await page.goto(crm + '&actor=lead&compensation=' + company.id);
    await page.getByText('로그아웃',{exact:true}).first().waitFor({state:'attached'});
    assert.equal(await page.locator('.pcomp,.erp-parent-settlements').count(),0);
    assert.equal(await compensation.count(),0);
    assert.equal(await button('영업자·보상 약정').count(),0);
    assert.deepEqual(errors, []);
    console.log('PASS parent compensation', width);
  } catch (error) {
    console.error(width, errors, (await page?.locator('body').innerText().catch(() => ''))?.slice(-1100));
    throw error;
  } finally {
    await browser?.close();
    server?.close();
    await db.close();
  }
}

for (const [width,height] of [[1440,900],[390,844]]) await run(width,height);
if (out) await writeFile(path.join(out,'results.json'), JSON.stringify(results,null,2));
