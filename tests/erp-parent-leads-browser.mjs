// 발굴 명단 화면을 실제 Chromium과 격리 PGlite로 검사한다. 합성 자료만 쓴다.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase, LEAD } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';
import { readLeads, jobText, regionOf, sourceLabel } from '../app/assets/erp-parent-leads.mjs';

assert.equal(jobText({disabled_count:2,duty_count:null,shortage:null}), '고용 현황 미확인');
assert.equal(regionOf(''), '미확인');
assert.equal(regionOf('경상남도 창원시'), '경남');
assert.match(sourceLabel({publication_date:'2026-12-18',employment_basis_period:'2025-12',levy_paid:100}), /2025년 12월 기준.*과거 부담금 납부/);

// 파일 읽기: 따옴표·쉼표·BOM·0과 빈칸, 줄 번호가 있는 오류.
const parsed = readLeads('\uFEFF회사명,지역,직원수,장애인근로자,주소\r\n"가상 ""A"", 공업",경남,"1,200",0,"가상로 1, 2층"\r\n가상B,부산,300,,\r\n');
assert.deepEqual(parsed, [{ name:'가상 "A", 공업', region:'경남', employee_count:1200, disabled_count:0, address:'가상로 1, 2층' }, { name:'가상B', region:'부산', employee_count:300, disabled_count:null, address:null }]);
assert.deepEqual(readLeads('회사명,지역,구분\n가,경상남도,공공·학교·병원'), [{ name:'가', region:'경남', public_body:true }]);
for (const [text, message] of [['이름\n가', /회사명과 지역/], ['회사명,지역', /올릴 회사/], ['회사명,지역\n가,', /2번째 줄/], ['회사명,지역,직원수\n가,경남,많음', /2번째 줄의 숫자/],
  ['회사명,지역\n\n㈜가,경남\n주식회사 가,경남', /3번째 줄과 4번째 줄이 같은 회사/], ['회사명,지역\n가,"경남\n나,부산', /2번째 줄부터 따옴표/], ['회사명,지역,주소\n가,경남,로 1, 2층', /2번째 줄의 칸이/],
  ['회사명,지역,장애인 수\n가,경남,1', /모르는 칸 이름.*장애인 수/], ['회사명,지역\n가,남쪽', /2번째 줄의 지역/]]) assert.throws(() => readLeads(text), message);

const db = await createCompensationDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-leads');
await mkdir(shots, { recursive:true });
await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
  alter table public.profiles add column position_id uuid references public.positions(id);`);
const save = (name, extra = {}) => db.rpc('erp_sales_parent_save', { p_id:uuid(), p_revision:0, p_data:{ name, ...extra } });
await save('가상 태양정공', { employee_count:300 });
await save('가상 채운회사', { employment_status:'fulfilled' });
const server = await startParentServer(db, { caps:['erp_sales.read','erp_sales.write','erp_sales.confirm','monthly_client_documents.manage'],
  scripts:['menu-authority','capability-ui-gates'].map(name => `<script src="/app/assets/${name}.js"></script>`).join('') });
const browser = await chromium.launch({ headless:true, executablePath:server.executablePath });
const errors = [];
const open = async (viewport = { width:1440, height:900 }, actor = 'ops') => {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.base + `?view=crm.parent_pipeline&actor=${actor}`);
  await page.locator('[data-view=leads]').click();
  return page;
};
const press = (scope, name) => scope.getByRole('button', { name, exact:true }).click();
const csv = ['회사명,지역,시군구,업종,직원수,인원기준,의무인원,장애인근로자,연속공표,부담금납부액,출처,주소,전화번호,대표자명,대표자확인',
  '가상 바다중공업,경남,창원시,제조업,1200,상시근로자,,,,300000000,가상 납부,가상로 1,051-000-1111,가상김대표,공개자료', '가상 태양정공 산업,경남,김해시,제조업,280,상시근로자,,,,90000000,가상 납부,,,,',
  '가상 채운회사,경남,창원시,제조업,500,상시근로자,,,,80000000,가상 납부,,,,', '가상 영도물류,부산,남구,운수·창고,400,상시근로자,12,0,10,,고용노동부 2026.12.18 공표(2025.12 기준),,02-000-2222,가상박대표,재확인 필요',
  '가상 서울상사,서울,중구,도소매업,900,상시근로자,27,3,3,,가상 공표,,,,', '가상 모름공업,경남,창원시,제조업,2000,국민연금,,,,,가상 연금,,,,',
  ...Array.from({ length:120 }, (_, i) => `가상 울산${i + 1}호,울산,북구,제조업,${100 + i},국민연금,,,,,가상 연금,,,,`)].join('\n');
try {
  const page = await open();
  await page.getByText('아직 올린 명단이 없습니다.').waitFor();
  const dialog = page.locator('dialog.ppl-dialog');
  await press(page, '명단 올리기');
  await dialog.locator('input[type=file]').setInputFiles({ name:'a.csv', mimeType:'text/csv', buffer:Buffer.from('회사명\n가') });
  await dialog.getByText('첫 줄에 회사명과 지역 칸이 있어야 합니다.').waitFor();
  assert.equal(await dialog.getByRole('button', { name:'올리기', exact:true }).isDisabled(), true);
  await dialog.locator('input[type=file]').setInputFiles({ name:'b.csv', mimeType:'text/csv', buffer:Buffer.from(csv) });
  await dialog.locator('input[type=file]').evaluate(node => node.dispatchEvent(new Event('cancel', { bubbles:true })));
  await dialog.getByText('126곳을 읽었습니다.').waitFor();
  await press(dialog, '올리기');
  await page.getByText('새로 126곳, 갱신 0곳을 올렸습니다').waitFor();

  // 기본은 경남·부산·울산의 새로 볼 곳이며 부담금 → 지역 순이다.
  const lines = page.locator('.pld-line');
  const names = () => lines.locator('.pld-name > div > strong').allTextContents();
  assert.deepEqual((await names()).slice(0, 4), ['가상 바다중공업','가상 태양정공 산업','가상 영도물류','가상 모름공업']);
  assert.match(await lines.nth(0).innerText(), /1순위[\s\S]*의무고용[\s\S]*미확인[\s\S]*과거 부담금 납부 · 귀속연도 미확인/);
  assert.doesNotMatch(await lines.nth(0).innerText(), /3억원/);
  assert.match(await lines.nth(2).innerText(), /2순위[\s\S]*의무고용[\s\S]*12명[\s\S]*고용산입[\s\S]*0명[\s\S]*미고용[\s\S]*12명[\s\S]*2025년 12월 기준/);
  assert.equal(await lines.nth(0).locator('a[href^="tel:"]').getAttribute('href'), 'tel:0510001111');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await press(lines.nth(0),'전화번호 복사');
  await lines.nth(0).getByText('복사됨').waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'051-000-1111');
  assert.equal(await lines.nth(0).getByText('번호 찾기').count(), 0);
  assert.equal(await lines.nth(1).getByText('번호 찾기').count(), 1);
  assert.equal(await page.locator('[data-place=fulfilled] b').innerText(), '1', '고용 충족 후보와 같은 이름');
  assert.match(await lines.nth(0).innerText(), /대표자명: 가상김대표 · 공개자료/);
  assert.match(await lines.nth(0).innerText(), /051-000-1111/);
  await press(page, '가상 바다중공업 자세히');
  assert.equal(await dialog.getByLabel('대표자명', {exact:true}).inputValue(), '가상김대표');
  await dialog.getByLabel('대표자명', {exact:true}).fill('가상이대표');
  await dialog.getByLabel('대표자 확인', {exact:true}).selectOption('confirmed');
  await page.screenshot({path:path.join(shots,'01c-representative.png')});
  await press(dialog,'대표자명 저장');
  await page.getByText('가상 바다중공업 · 대표자명을 저장했습니다').waitFor();
  await page.getByText('대표자명: 가상이대표 · 직접 확인').waitFor();
  await press(page, '가상 바다중공업 자세히');
  await press(dialog, '전화번호·확인 정보 수정');
  await dialog.locator('select[name=phone_kind]').selectOption('main');
  await dialog.locator('select[name=phone_status]').selectOption('confirmed');
  await press(dialog, '전화번호 저장');
  await dialog.getByText('직접 확인은 확인일과 근거를 입력해 주세요.').waitFor();
  await dialog.locator('input[name=phone_checked_on]').fill(db.today);
  await dialog.locator('input[name=phone_source]').fill('가상 인사팀 전화 확인');
  await page.screenshot({path:path.join(shots,'01d-phone.png')});
  await press(dialog, '전화번호 저장');
  await lines.nth(0).getByText(/대표전화 · 직접 확인/).waitFor();
  await page.locator('.ppl-toast').waitFor({state:'detached', timeout:15000});
  await page.screenshot({ path:path.join(shots, '01-leads.png') });
  const firstMobile = await open({width:390,height:844});
  await firstMobile.getByText('대표자명: 가상이대표 · 직접 확인').waitFor();
  await server.noOverflow(firstMobile,'initial mobile');
  await firstMobile.locator('.pld-line').first().scrollIntoViewIfNeeded();
  await firstMobile.screenshot({path:path.join(shots,'01e-mobile.png')});
  await firstMobile.close();
  await server.noOverflow(page, 'desktop');
  assert.equal(await page.locator('.pld-results').getByText('false', { exact:true }).count(), 0);
  await press(page, '다음');
  await page.getByText('2 / 3쪽').waitFor();
  await page.locator('[data-grade="1"]').click();
  await page.getByText('새로 볼 곳 · 1순위 · 2곳').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.grade), '1', '누른 버튼에 초점이 남는다');
  assert.doesNotMatch(await page.locator('.pld-results').innerText(), /false/);
  await page.locator('[data-grade="1"]').click();
  await page.locator('select[name=region]').selectOption('');
  await page.locator('[data-grade="3"]').click();
  await page.getByText('새로 볼 곳 · 3순위 · 1곳').waitFor();
  await press(page, '초기화');
  await press(page, '세부 필터');
  await page.locator('select[name=job]').selectOption('zero');
  await page.getByText('새로 볼 곳 · 1곳').waitFor();
  // 엑셀 받기: 지금 조건과 전체(여러 쪽)를 실제 파일로 받는다.
  const excel = async (label) => {
    await press(page, '엑셀 받기');
    await dialog.getByText('발굴 명단 원본으로 받기').click();
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name:label }).click()]);
    const zip = await page.evaluate(async bytes => {
      const file = await window.JSZip.loadAsync(Uint8Array.from(bytes));
      const sheet = new DOMParser().parseFromString(await file.file('xl/worksheets/sheet1.xml').async('string'), 'application/xml');
      return { broken:Boolean(sheet.querySelector('parsererror')), rows:[...sheet.getElementsByTagName('row')].map(row =>
        Object.fromEntries([...row.getElementsByTagName('c')].map(c => [c.getAttribute('r').replace(/[0-9]/g, ''), c.textContent]))) };
    }, [...await readFile(await download.path())]);
    assert.equal(zip.broken, false);
    await download.saveAs(path.join(shots, download.suggestedFilename()));
    return { name:download.suggestedFilename(), rows:zip.rows };
  };
  const shown = await excel(/지금 조건 1곳/);
  assert.match(shown.name, /^태장_발굴명단_\d{8}_1곳\.xlsx$/);
  assert.deepEqual([shown.rows.length, shown.rows[1].B, shown.rows[1].C, shown.rows[1].D, shown.rows[1].E, shown.rows[1].N], [2, '가상 영도물류', '가상박대표','재확인 필요','02-000-2222','0'], '장애인 0명은 빈칸이 아니다');
  const all = await excel(/전체 126곳/);
  assert.equal(all.rows.length, 127);
  assert.equal(new Set(all.rows.slice(1).map(row => row.B)).size, 126);
  assert.equal(all.rows.find(row => row.B === '가상 모름공업').N, undefined, '모르는 값은 빈칸');

  // 인쇄용 영업 명단은 한 번에 받는다. 두 탭의 줄 수와 모든 조각의 XML을 확인한다.
  await press(page, '엑셀 받기');
  await page.screenshot({ path:path.join(shots, '01b-excel.png') });
  const [printed] = await Promise.all([page.waitForEvent('download'), press(dialog, '영업 명단 (인쇄용)')]);
  assert.match(printed.suggestedFilename(), /^태장_모회사_영업명단_\d{8}\.xlsx$/);
  const book = await page.evaluate(async bytes => {
    const file = await window.JSZip.loadAsync(Uint8Array.from(bytes)), result = { broken:[], sheets:{} };
    for (const name of Object.keys(file.files).filter(n => !file.files[n].dir)) {
      const doc = new DOMParser().parseFromString(await file.file(name).async('string'), 'application/xml');
      if (doc.querySelector('parsererror')) result.broken.push(name);
      if (name.includes('worksheets/')) result.sheets[name.slice(-10, -4)] = { filter:doc.querySelector('autoFilter')?.getAttribute('ref'), rows:[...doc.querySelectorAll('row')].slice(3).map(row => [...row.querySelectorAll('c')].map(c => c.textContent)) };
    }
    return result;
  }, [...await readFile(await printed.path())]);
  assert.deepEqual(book.broken, []);
  assert.deepEqual(book.sheets.sheet1.rows.map(row => [row[1], row[3], row[4],row[5]]), [['가상 바다중공업','051-000-1111','37',''],['가상 태양정공 산업','','8','']], '고용을 채운 회사는 영업 탭에 없고 과거 납부액으로 미고용을 추정하지 않는다');
  // 명단 126곳 + 아직 잇지 않은 후보 1곳.
  assert.equal(book.sheets.sheet2.rows.length, 127);
  assert.equal(book.sheets.sheet2.filter, 'A3:Y130');
  await printed.saveAs(path.join(shots, 'print.xlsx'));

  // 후보 관리에 다녀와도 조건이 남는다.
  await page.locator('[data-view=prospects]').click();
  await page.locator('.ppl-table').waitFor();
  await page.locator('[data-view=leads]').click();
  await page.getByText('새로 볼 곳 · 1곳').waitFor();
  assert.equal(await page.locator('select[name=job]').inputValue(), 'zero');
  await press(page, '초기화');

  // 비슷한 이름이 있으면 고르게 하고, 실패하면 창을 그대로 둔다.
  await press(page, '가상 태양정공 산업 후보로 등록');
  await dialog.getByText('이름이 비슷한 후보가 있습니다').waitFor();
  await page.screenshot({ path:path.join(shots, '02-similar.png') });
  // 번호 저장이 실패해도 연결은 남고, 적은 번호는 후보의 번호 칸에 남는다.
  await dialog.getByLabel('대표 전화번호 (선택)').fill('055-777-6666');
  await page.evaluate(() => { const rpc = TaejangApp.rpc; window.TaejangApp.rpc = (name, params) => { if (name.endsWith('_parent_save')) { TaejangApp.rpc = rpc; return Promise.reject(new Error('끊김')); } return rpc(name, params); }; });
  await dialog.getByRole('button', { name:'가상 태양정공 후보에 연결' }).click();
  await page.getByText('가상 태양정공 후보에 연결했습니다 · 번호 055-777-6666는 저장하지 않았으니').waitFor();
  await page.locator('.ppl-toast').getByRole('button', { name:'후보 보기' }).click();
  const kept = page.locator('.ppl-panel .ppl-phone-form input');
  await kept.waitFor({ state:'attached' });
  assert.equal(await kept.inputValue(), '055-777-6666');
  await kept.evaluate(input => { input.value = ''; input.dispatchEvent(new Event('input')); });
  await page.locator('[data-view=leads]').click();
  await page.getByRole('button', { name:'가상 바다중공업 후보 등록 후 전화' }).waitFor();
  await press(page, '가상 바다중공업 후보 등록 후 전화');
  await page.evaluate(() => { const rpc = TaejangApp.rpc; window.TaejangApp.rpc = (name, params) => { if (name.endsWith('_register')) { TaejangApp.rpc = rpc; return Promise.reject(new Error('끊김')); } return rpc(name, params); }; });
  await press(dialog, '후보로 등록');
  await dialog.getByText('저장하지 못했습니다.').waitFor();
  // 등록하면서 번호를 함께 적는다. 명단에 있던 번호가 먼저 들어 있다.
  assert.equal(await dialog.getByLabel('대표 전화번호 (선택)').inputValue(), '051-000-1111');
  await dialog.getByLabel('대표 전화번호 (선택)').fill('051-000-7777');
  await press(dialog, '등록 후 전화');
  await page.locator('.ppl-panel h3').filter({hasText:'가상 바다중공업'}).waitFor();
  assert.equal(await page.locator('[data-group=mail]').getAttribute('aria-pressed'),'true');
  await page.screenshot({path:path.join(shots,'06-call-before.png')});
  await page.locator('.ppl-panel .ppl-now textarea[name=quick-note]').fill('가상 인사팀과 통화 · 내일 다시 문의');
  await press(page.locator('.ppl-panel .ppl-now'),'다시 전화');
  await press(page.locator('.ppl-panel .ppl-now'),'내일');
  await page.locator('.ppl-panel .ppl-now').getByText(/✓ 다시 전화 저장됨/).waitFor();
  await page.screenshot({path:path.join(shots,'06-call-saved.png')});
  const added = (await db.rpc('erp_sales_parent_list')).items.find(item => item.name === '가상 바다중공업');
  assert.equal(added.calls.count,1,'발굴 후보 등록 후 전화 기록 한 건 저장');
  assert.ok(added.next_action_on > db.today);
  assert.deepEqual([added.phone, added.info_source, added.memo], ['051-000-7777','발굴 명단','주소: 가상로 1\n대표: 가상이대표 / 직위: 대표자·기관장 (발굴 명단 · 직접 확인, 접촉 상대 아님)']);

  // 고용 충족과 제외, 되돌리기.
  await page.locator('[data-view=leads]').click();
  await press(page, '가상 영도물류 고용 충족');
  await dialog.locator('input[name=note]').fill('12/28 총무팀 통화 · 의무 12명, 고용산입 12명');
  await page.screenshot({ path:path.join(shots, '03-fulfilled.png') });
  // 적던 내용과 저장 중인 창은 확인 없이 사라지지 않는다.
  page.once('dialog', box => box.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await dialog.locator('input[name=note]').inputValue(), '12/28 총무팀 통화 · 의무 12명, 고용산입 12명');
  await press(dialog, '1년 뒤');
  await press(dialog, '고용 충족으로 정리');
  await page.locator('.ppl-toast').getByRole('button', { name:'되돌리기' }).waitFor();
  await page.locator('[data-place=fulfilled]').click();
  await page.getByText(/12\/28 총무팀 통화/).waitFor();
  await press(page, '가상 영도물류 다시 볼 곳으로');
  await page.getByText('고용 충족 · 1곳').waitFor();
  await press(page, '초기화');
  await press(page, '가상 모름공업 제외');
  await press(dialog, '제외');
  assert.equal(await dialog.isVisible(), true, '사유 없이 제외되지 않는다');
  await press(dialog, '거리가 멂');
  await press(dialog, '제외');
  await page.getByText('가상 모름공업 · 제외했습니다').waitFor();

  // 등록한 후보로 바로 가고, 후보 목록에도 중요도가 보인다. 고용 충족 후보에는 붙이지 않는다.
  await page.locator('[data-place=linked]').click();
  await press(page, '가상 바다중공업 후보 보기');
  await page.locator('.ppl-panel h3').filter({ hasText:'가상 바다중공업' }).waitFor();
  assert.equal(await page.locator('[data-group=mail]').getAttribute('aria-pressed'), 'true', '발굴에서 등록한 회사는 전화 돌리기에 있다');
  await page.locator('[data-group=all]').click();
  assert.equal(await page.locator('[data-company]').filter({ hasText:'가상 바다중공업' }).locator('.pld-mark').innerText(), '1순위 · 3억원');
  assert.equal(await page.locator('[data-company]').filter({ hasText:'가상 채운회사' }).locator('.pld-mark').innerText(), '고용 충족');
  await page.screenshot({ path:path.join(shots, '04-prospects.png') });
  await press(page, '세부 필터');
  await page.locator('select[name=grade]').selectOption('1');
  assert.deepEqual((await page.locator('.ppl-pick b').allTextContents()).sort(), ['가상 바다중공업','가상 태양정공']);

  // 통화해 보니 이미 채운 후보는 한 번에 보류로 옮기고, 명단에서도 순위가 빠진다.
  await page.locator('[data-company]').filter({ hasText:'가상 바다중공업' }).locator('.ppl-pick').click();
  await press(page, '이미 고용을 채운 회사예요');
  await dialog.locator('input[name=counterpart]').fill('총무팀');
  await dialog.locator('input[name=duty_count]').fill('20');
  await dialog.locator('input[name=disabled_count]').fill('20');
  await dialog.locator('input[name=note]').fill('의무 20명 모두 채움');
  await press(dialog, '고용 충족으로 정리');
  await page.getByText(/가상 바다중공업 · 통화 기록 및 고용 충족을 저장하고 보류로/).waitFor();
  const full = (await db.rpc('erp_sales_parent_list')).items.find(item => item.name === '가상 바다중공업');
  assert.deepEqual([full.status, full.employment_status], ['hold','fulfilled']);
  assert.match(full.status_note,/고용 충족/);
  assert.match(full.status_note,/총무팀/);
  assert.match(full.status_note,/20명/);
  assert.match(full.memo,/주소: 가상로 1/);
  assert.match(full.memo,/접촉 상대 아님/);
  const finalRecord = await db.rpc('erp_sales_parent_detail',{p_id:full.id});
  assert.equal(finalRecord.activities.length,2,'기존 재전화 및 고용충족 통화 기록 보존');
  assert.ok(full.next_action_on > db.today);
  await page.screenshot({ path:path.join(shots, '04b-fulfilled-prospect.png') });
  await page.locator('[data-view=leads]').click();
  await page.locator('[data-place=fulfilled]').click();
  await page.getByText('고용 충족 · 2곳').waitFor();
  // 잘못 이은 후보를 푼다.
  await page.locator('[data-place=linked]').click();
  page.once('dialog', box => box.accept());
  await press(page, '가상 태양정공 산업 연결 해제');
  await page.getByText('가상 태양정공 산업 · 연결을 풀었습니다').waitFor();

  // 휴대폰.
  const phone = await open({ width:390, height:844 });
  await phone.locator('.pld-line').first().waitFor();
  await server.noOverflow(phone, 'mobile');
  await phone.screenshot({ path:path.join(shots, '05-mobile.png') });

  // 보기만 지정한 사람은 조회만 한다.
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:'view', p_expected:null });
  assert.equal((await db.rpc('erp_sales_parent_leads', { p_filter:{} }, { actor:LEAD })).can_write, false);
  const viewer = await open({ width:1258, height:900 }, 'lead');
  // 주소까지 있는 회사만 보인다.
  await viewer.locator('[data-place=all]').click();
  await viewer.locator('.pld-line').first().waitFor();
  assert.deepEqual(await viewer.locator('.pld-line .pld-name > div > strong').allTextContents(), ['가상 바다중공업']);
  const text = await viewer.locator('.pld').innerText();
  assert.doesNotMatch(text, /납부|상시근로자\)|\(국민연금\)/);
  assert.equal(await viewer.getByRole('button', { name:/후보로 등록|명단 올리기|연결 해제|엑셀 받기/ }).count(), 0);
  assert.match(text, /가상이대표/);
  assert.equal(await viewer.locator('.pld-line a[href^="tel:"]').count(),0);
  await press(viewer,'가상 바다중공업 자세히');
  assert.equal(await viewer.getByRole('button',{name:'대표자명 저장'}).count(),0);
  assert.deepEqual(errors, []);
  console.log('ok - 발굴 명단 올리기·중요도·필터·등록·고용 충족·제외·휴대폰 화면');
} finally { await browser.close(); server.close(); await db.close(); }
