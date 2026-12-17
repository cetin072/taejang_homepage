import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';

// Synthetic responses only: no production session, report, account, or workspace.
const actor = '11111111-1111-4111-8111-111111111111';
const eveningId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const middayId = '12121212-1212-4212-8212-121212121212';
const morningId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const previousReplyId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const savedReplyId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const unsafeText = '<img src=x onerror="window.fixtureXss=true"><script>window.fixtureXss=true</script>';
const sourceUrl = 'https://www.notion.so/synthetic-report';
const longText = [
  '1. 핵심 요약',
  '□ 계약 확인',
  '○ (상태) 12,000원 확인.',
  '○ (다음) 증빙 검수.',
  '○ (기한) 1월 5일.',
  '○ (신규) 합성 주문 확인.',
  '',
  '[매출 기회·결정]',
  '- 견적 회신',
  '  - 상태 · 금요일 회신 예정.',
  '  - 다음 · 단가표 확정.',
  '',
  '- 첫 발주 수량 확인.',
  '',
  '결정·후속: 행사 자료가 준비되었습니다. 최종 PDF 승인이 남았습니다.',
  '',
  '관측: ' + unsafeText,
  'https://example.test/' + 'long-unbroken-text'.repeat(45),
  '',
  '상세 기록:',
  sourceUrl
].join('\n');
const html = (role, simulation) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/staff/assets/staff.css"><link rel="stylesheet" href="/app/assets/dashboard-shell.css"><link rel="stylesheet" href="/app/assets/dashboard-accent-theme.css"><link rel="stylesheet" href="/app/assets/phase-c-ui-refinements.css">
<style>@media(max-width:900px){.role-simulation-switcher{position:fixed}}</style>
<button id="logout-button" hidden>로그아웃</button>
<div id="desktop-app-shell" class="desktop-app-shell">
  <aside id="app-sidebar" class="app-sidebar"><nav id="app-nav" class="app-nav"></nav></aside>
  <div class="app-workspace">
    <header class="app-topbar">
      <button id="sidebar-toggle" class="icon-button">메뉴</button>
      <div><span id="desktop-role-label"></span><h1 id="desktop-page-title"></h1></div>
      <div class="app-user-actions"><button class="button button-quiet">직원 홈</button><div class="role-simulation-switcher"><button class="button button-quiet">직원 화면 미리보기</button></div><span id="desktop-user-label" class="app-user-label"></span><a class="button button-quiet">설정</a><a class="button button-quiet">홈페이지</a><button id="desktop-logout-button" class="button button-quiet">로그아웃</button></div>
    </header>
    <main id="dashboard-main" class="dashboard-main"></main>
  </div>
</div>
<script>window.actor=${JSON.stringify(actor)};window.role=${JSON.stringify(role)};window.simulation=${JSON.stringify(simulation)};window.fixtureXss=false;
window.TaejangApp={getSession:()=>actor?({user:{id:actor},access_token:'synthetic-erp-session'}):null,getRoute:()=>role,getContext:()=>({display_name:'합성 사용자',role_simulation:{active:simulation}}),rpc:async()=>[]};
document.getElementById('logout-button').addEventListener('click',()=>{actor=null;});
</script><script src="/app/assets/platform-navigation-registry.js"></script><script src="/app/assets/dashboard-shell.js"></script><script>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role,label:'합성 역할'}}));</script></html>`;

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
async function fixture(width, { role = 'operations_manager', simulation = false, initialGetMode = 'success' } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2027-01-02T10:30:00Z'));
  const state = { gets: [], posts: [], errors: [], getMode: initialGetMode, postMode: 'success', held: [], stored: new Map(), unsafeUrl: false };
  page.on('pageerror', error => state.errors.push(error.message));
  function payload(month) {
    const eveningReportId = month === '2026-12' ? 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' : eveningId;
    const morningReportId = month === '2026-12' ? 'ffffffff-ffff-4fff-8fff-ffffffffffff' : morningId;
    return { month, today: '2027-01-02', fetchedAt: '2027-01-02T10:30:00Z', limited: false,
      reports: [
        { id: eveningReportId, title: `${month}-01 오후 보고${month === '2026-12' ? ' · 납품 점검' : ''}`, date: `${month}-01`, slot: 'evening', content: longText + (month === '2026-12' ? '\n\n지난달 보관 키워드' : ''), status: 'partial', observedAt: `${month}-01T08:50:00Z`, recordedAt: `${month}-01T09:00:00Z`, notionUrl: state.unsafeUrl ? 'javascript:window.fixtureXss=true' : sourceUrl },
        ...(month === '2027-01' ? [{ id: middayId, title: `${month}-01 점심 보고`, date: `${month}-01`, slot: 'midday', content: '합성 점심 보고. 오후 일정 확인.', status: 'ok', observedAt: null, recordedAt: `${month}-01T04:00:00Z`, notionUrl: null }] : []),
        { id: morningReportId, title: `${month}-01 오전 보고`, date: `${month}-01`, slot: 'morning', content: '합성 오전 보고. 자료 확인 실패를 확인 중입니다.', status: 'failed', observedAt: null, recordedAt: new Date(`${month}-01T08:00:00+09:00`).toISOString(), notionUrl: null }
      ], replies: [
        { id: previousReplyId, reportId: morningReportId, content: '확인된 합성 회신 ' + unsafeText, recordedAt: month === '2026-12' ? '2026-12-31T10:00:00Z' : '2027-01-01T01:00:00Z', processing: 'processed', processedAt: '2027-01-01T23:00:00Z', processedByReportId: eveningId },
        ...[...state.stored.values()].filter(reply => [eveningReportId, morningReportId].includes(reply.reportId))
      ] };
  }
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    assert.equal(url.origin, 'https://fixture.test', 'browser fixture never opens an external service');
    if (url.pathname.startsWith('/app/assets/') || url.pathname === '/staff/assets/staff.css') {
      return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: await fs.readFile(new URL('..' + url.pathname, import.meta.url), 'utf8') });
    }
    if (url.pathname === '/api/strategy-reports') {
      assert.equal(request.headers().authorization, 'Bearer synthetic-erp-session');
      assert.equal(request.headers()['x-worklog-authorization'], undefined);
      if (request.method() === 'GET') {
        assert.equal(request.headers()['x-strategy-report-slots'], '3');
        const month = url.searchParams.get('month');
        const search = url.searchParams.get('q');
        state.gets.push(search ? { search, month } : month);
        const mode = state.getMode;
        if (mode === 'hold') await new Promise(resolve => state.held.push(resolve));
        if (mode === 'failure') return route.fulfill({ status: 502, json: { code: 'STRATEGY_READ_FAILED' } });
        const result = payload(month || '2027-01');
        if (search) {
          result.reports.push(...payload('2026-12').reports);
          result.reports = result.reports.filter(report => [report.title, report.content].some(value => value.includes(search)));
          result.replies = result.replies.filter(reply => result.reports.some(report => report.id === reply.reportId));
        }
        if (mode === 'missing-midday') {
          result.reports = result.reports.filter(report => report.slot !== 'midday')
            .map(report => ({ ...report, date: result.today }));
        }
        if (mode === 'empty') { result.reports = []; result.replies = []; }
        return route.fulfill({ json: result });
      }
      assert.equal(request.method(), 'POST');
      const body = request.postDataJSON(); state.posts.push(body);
      assert.deepEqual(Object.keys(body).sort(), ['content', 'reportId', 'requestId']);
      const mode = state.postMode;
      if (mode === 'hold' || mode === 'hold-failure') await new Promise(resolve => state.held.push(resolve));
      if (mode === 'failure' || mode === 'hold-failure') return route.fulfill({ status: 502, json: { code: 'STRATEGY_SAVE_FAILED' } });
      const reply = { id: savedReplyId, reportId: body.reportId, content: body.content.trim(), recordedAt: '2027-01-02T10:30:00Z', processing: 'pending', processedAt: null };
      const duplicate = state.stored.has(body.requestId); state.stored.set(body.requestId, reply);
      if (mode === 'lost') return route.abort('failed');
      return route.fulfill({ json: { saved: true, duplicate, reply } });
    }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html(role, simulation) });
    return route.fulfill({ status: 404, body: 'Synthetic fixture has no other routes.' });
  });
  await page.goto('https://fixture.test/?view=strategy.reports');
  const choose = async slot => {
    const month = await page.getByLabel('보고 기준월', { exact: true }).inputValue();
    const label = `${month}-01 ${{ morning: '오전 보고', midday: '점심 보고', evening: '오후 보고' }[slot]}`;
    await page.getByRole('combobox', { name: '보고 이력' }).selectOption({ label });
  };
  const refresh = () => page.getByRole('button', { name: '새로고침', exact: true }).click();
  const input = () => page.getByRole('textbox', { name: '답변·추가 상황' });
  const submit = () => page.getByRole('button', { name: '답변 남기기', exact: true }).click();
  const release = async () => {
    await assertEventually(() => state.held.length > 0, 'request should reach its deferred response');
    state.held.shift()();
  };
  return { page, state, choose, refresh, input, submit, release };
}
async function assertEventually(check, message) {
  const deadline = Date.now() + 6000;
  while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check(), message);
}
async function noOverflow(page, label) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, label);
}

try {
  await fs.mkdir('strategy-report-qa-artifacts', { recursive: true });
  for (const width of [1440, 980, 390, 320]) {
    const f = await fixture(width); const { page, state, input, choose, submit, refresh } = f;
    await page.getByText('일부 자료 확인 필요', { exact: true }).waitFor();
    assert.equal(await page.locator('#app-nav [data-menu-key="strategy.reports"]').count(), 1, 'one private report entry in the real shell');
    assert.equal(state.gets.length, 1);
    assert.equal(await page.locator('.strategy-reports').getByRole('heading', { name: '내 전략보고', exact: true }).count(), 1);
    assert.equal(await page.locator('.strategy-report-body img,.strategy-report-body script').count(), 0, 'report HTML stays plain text');
    assert.equal(await page.evaluate(() => fixtureXss), false);
    assert.ok((await page.locator('.strategy-detail > .strategy-report-body').textContent()).includes(unsafeText));
    await page.getByText(/이전 날짜의 보고/).waitFor();
    assert.match(await page.locator('.strategy-status').textContent(), /화면 조회/, 'screen fetch time is separate from report verification and storage time');
    assert.match(await page.locator('.strategy-detail > .strategy-meta').first().textContent(), /자료 확인.*보고 저장/);
    assert.equal(await page.getByRole('link', { name: '노션에서 상세 기록 보기' }).getAttribute('rel'), 'noopener noreferrer');
    const reportBody = page.locator('.strategy-detail > .strategy-report-body');
    assert.deepEqual(await reportBody.getByRole('heading').allTextContents(), ['1 핵심 요약', '매출 기회·결정', '결정·후속', '관측']);
    assert.equal(await reportBody.getByRole('heading', { name: '핵심 요약', exact: true }).count(), 1);
    assert.deepEqual(await reportBody.locator('.strategy-report-subject .strategy-report-item-title').allTextContents(), ['계약 확인']);
    assert.deepEqual(await reportBody.locator('.strategy-report-field strong').allTextContents(), ['상태', '다음', '기한', '상태', '다음']);
    assert.deepEqual(await reportBody.locator('.strategy-report-field span').allTextContents(), ['12,000원 확인.', '증빙 검수.', '1월 5일.', '금요일 회신 예정.', '단가표 확정.']);
    assert.deepEqual(await reportBody.locator('section').filter({ has: page.getByRole('heading', { name: '결정·후속', exact: true }) }).getByRole('listitem').allTextContents(),
      ['행사 자료가 준비되었습니다.', '최종 PDF 승인이 남았습니다.']);
    assert.ok(!(await reportBody.textContent()).includes(sourceUrl), 'one canonical link is shown outside the body');
    const items = reportBody.locator('.strategy-report-numbered .strategy-report-item-title');
    assert.deepEqual(await items.allTextContents(), ['계약 확인', '(신규) 합성 주문 확인.']);
    assert.equal(await items.evaluateAll(nodes => new Set(nodes.map(el => {
      const style = getComputedStyle(el);
      return [style.fontFamily, style.fontWeight, style.fontSize, style.lineHeight, el.offsetLeft].join('|');
    })).size), 1);
    const historyBox = await page.getByRole('combobox', { name: '보고 이력' }).boundingBox();
    const detailBox = await page.locator('.strategy-detail').boundingBox();
    const sectionBox = await page.locator('.strategy-reports').boundingBox();
    assert.ok(historyBox.y + historyBox.height <= detailBox.y, 'history is above the report at every width');
    assert.ok(Math.abs(detailBox.width - sectionBox.width) <= 1, 'body uses the full report width');
    const keyword = page.getByRole('searchbox', { name: '보고서 검색' });
    const searchToggle = page.getByRole('button', { name: '보고서 검색', exact: true });
    if (sectionBox.width > 780) {
      assert.equal(await searchToggle.isVisible(), false);
      assert.ok(Math.abs((await keyword.boundingBox()).y - historyBox.y) <= 1, 'desktop search shares the history row');
    } else {
      assert.equal(await keyword.isVisible(), false, 'compact search starts collapsed');
      await searchToggle.click();
      assert.equal(await searchToggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await keyword.evaluate(el => el === document.activeElement), true);
      await noOverflow(page, 'expanded search fits narrow screen');
      await searchToggle.click();
      assert.equal(await keyword.isVisible(), false);
    }
    assert.equal(await reportBody.locator('.strategy-report-subject').first().evaluate(item => {
      const heading = item.closest('.strategy-report-numbered').querySelector('h4');
      const inset = Number.parseFloat(getComputedStyle(item, '::before').insetInlineStart);
      return item.getBoundingClientRect().left + inset >= heading.getBoundingClientRect().left;
    }), true, 'subject marker sits inside the section heading edge');
    if (width < 900) {
      const switcher = page.locator('.role-simulation-switcher');
      assert.equal(await switcher.evaluate(node => getComputedStyle(node).position), 'static', 'staff preview stays in the toolbar');
      const switcherBox = await switcher.boundingBox();
      assert.ok(switcherBox.y + switcherBox.height <= detailBox.y, 'staff preview cannot cover the report');
    }
    await noOverflow(page, `long report stays inside ${width}px viewport`);
    await page.locator('.strategy-reports').screenshot({ path: `strategy-report-qa-artifacts/reports-${width}.png` });

    await input().fill('저녁 보고에만 남길 합성 회신');
    await choose('midday');
    await page.getByText('합성 점심 보고. 오후 일정 확인.', { exact: true }).waitFor();
    await choose('morning');
    assert.equal(await input().inputValue(), '');
    await page.getByText('자료 확인 실패', { exact: true }).waitFor();
    await page.getByText('합성 오전 보고. 자료 확인 실패를 확인 중입니다.', { exact: true }).waitFor();
    await input().fill('아침 보고에만 남길 합성 회신');
    await choose('evening');
    assert.equal(await input().inputValue(), '저녁 보고에만 남길 합성 회신', 'switching reports preserves each draft');
    assert.equal(await page.evaluate(() => TaejangStrategyReports.strategyReportsDirty()), true);

    state.postMode = 'failure'; await submit();
    await page.getByText(/입력한 내용은 유지됩니다/).waitFor();
    assert.equal(await input().inputValue(), '저녁 보고에만 남길 합성 회신');
    const failed = state.posts.at(-1);
    state.postMode = 'lost'; await submit();
    await page.getByText(/입력한 내용은 유지됩니다/).waitFor();
    assert.equal(await input().inputValue(), failed.content, 'lost response preserves text for retry');
    state.postMode = 'success'; await submit();
    await page.getByText(/답변을 저장했습니다/).waitFor();
    assert.deepEqual(state.posts.slice(-3).map(post => post.requestId), [failed.requestId, failed.requestId, failed.requestId], 'same text uses stable request ID on both kinds of failure');
    assert.equal(state.stored.size, 1, 'retry does not create a second synthetic record');
    assert.equal(await input().inputValue(), '');
    assert.equal(await page.locator('.strategy-reply').count(), 1);
    assert.match(await page.locator('.strategy-reply').textContent(), /반영 대기/, 'save does not claim processing or delivery completion');

    await choose('morning');
    assert.equal(await input().inputValue(), '아침 보고에만 남길 합성 회신');
    assert.match(await page.locator('.strategy-reply').textContent(), /보고에 반영됨/);
    const month = page.getByLabel('보고 기준월', { exact: true });
    await month.fill('2026-12'); await month.dispatchEvent('change');
    await page.getByRole('heading', { name: '2026-12-01 오후 보고 · 납품 점검', exact: true }).waitFor();
    await choose('morning');
    await page.getByRole('heading', { name: '2026-12-01 오전 보고', exact: true }).waitFor();
    assert.match(await page.locator('.strategy-reply').textContent(), /보고에 반영됨/, 'December reply processed in January stays processed when viewing December');
    assert.equal(await input().inputValue(), '', 'a different month has different report IDs and never inherits another draft');
    await month.fill('2027-01'); await month.dispatchEvent('change');
    await page.getByRole('heading', { name: '2027-01-01 오후 보고', exact: true }).waitFor();
    await choose('morning');
    assert.equal(await input().inputValue(), '아침 보고에만 남길 합성 회신', 'returning to the original month restores its report draft');
    await input().fill('');

    if (await searchToggle.isVisible()) await searchToggle.click();
    const search = async value => { await keyword.fill(value); await keyword.press('Enter'); };
    await search('지난달 보관 키워드');
    await page.getByText('전체 기간 ‘지난달 보관 키워드’ · 1건', { exact: true }).waitFor();
    await page.getByRole('heading', { name: '2026-12-01 오후 보고 · 납품 점검', exact: true }).waitFor();
    assert.deepEqual(state.gets.at(-1), { search: '지난달 보관 키워드', month: null });
    assert.equal(await month.inputValue(), '2027-01', 'search spans months without changing the date filter');
    await search('납품 점검');
    await page.getByText('전체 기간 ‘납품 점검’ · 1건', { exact: true }).waitFor();
    await search('일치하는 항목 없음');
    await page.getByText('검색어와 일치하는 보고서가 없습니다.', { exact: true }).waitFor();
    await page.getByRole('button', { name: '검색 지우기' }).click();
    await page.getByRole('heading', { name: '2027-01-01 오후 보고', exact: true }).waitFor();
    await choose('morning');

    state.getMode = 'failure'; await refresh();
    await page.getByText(/최신 조회에 실패했습니다/).waitFor();
    await page.getByRole('heading', { name: '2027-01-01 오전 보고', exact: true }).waitFor();
    await page.getByRole('button', { name: '다시 불러오기' }).click();
    await page.getByRole('button', { name: '다시 불러오기' }).waitFor();
    await search('재시도 검수');
    await page.getByRole('button', { name: '다시 불러오기' }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 1);
    await page.getByText(/오전 8시 · 오후 1시 · 오후 6시 보고/).waitFor();
    state.getMode = 'missing-midday'; await refresh();
    await page.getByText(/오늘 오후 1시 보고는 아직 저장되지 않았습니다/).waitFor();
    assert.doesNotMatch(await page.locator('.strategy-status').textContent(), /오전 8시|오후 6시/);

    state.getMode = 'empty'; await refresh();
    await page.getByText(/이 달에 저장된 전략보고가 없습니다/).waitFor();
    await page.getByText(/오늘 오전 8시·오후 1시·오후 6시 보고는 아직 저장되지 않았습니다/).waitFor();
    assert.equal(await page.getByRole('combobox', { name: '보고 이력' }).isDisabled(), true);
    assert.equal(await page.getByRole('textbox', { name: '답변·추가 상황' }).count(), 0);
    state.getMode = 'success'; state.unsafeUrl = true; await refresh();
    await page.getByText('일부 자료 확인 필요', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: '노션에서 상세 기록 보기' }).count(), 0, 'unsafe Notion URL never becomes a clickable link');
    assert.ok((await reportBody.textContent()).includes(sourceUrl), 'body URL is preserved as plain text when the metadata link cannot be shown');
    await noOverflow(page, `error recovery remains inside ${width}px viewport`);

    state.getMode = 'hold'; await refresh();
    await assertEventually(() => state.held.length > 0, 'GET should be waiting');
    assert.equal(await page.getByRole('button', { name: '답변 남기기', exact: true }).isDisabled(), true, 'refresh cannot race a reply and hide its saved result');
    await page.evaluate(() => document.getElementById('logout-button').click());
    await f.release();
    await page.waitForTimeout(50);
    assert.equal(await page.locator('.strategy-reports').innerText(), '', 'late GET cannot restore private report after logout');
    assert.deepEqual(state.errors, []);
    console.log(JSON.stringify({ width, synthetic: true, shell: true, reportItems: true, dateHistory: true, keywordSearch: true, plainText: true, overflow: false, draftPreservation: true, lostResponseRetry: true, crossMonthProcessing: true, errorEmptyStale: true, lateLogoutGet: true }));
    await page.close();
  }

  // A slow first report must not serialize later menu clicks behind its fetch.
  {
    const f = await fixture(980, { initialGetMode: 'hold' });
    await assertEventually(() => f.state.held.length === 1, 'first GET is waiting');
    await f.page.locator('#app-nav [data-menu-key="dashboard"]').click();
    await f.page.waitForFunction(() => document.querySelector('.strategy-reports') === null);
    await f.release();
    await f.page.waitForTimeout(50);
    assert.equal(await f.page.locator('.strategy-report-body').count(), 0);
    assert.deepEqual(f.state.errors, []);
    await f.page.close();
  }

  // A reply in flight can outlive its form: switching history must keep both
  // drafts and surface failure again on the originating report.
  {
    const f = await fixture(390); const { page, state, input, choose, submit } = f;
    await input().waitFor(); await input().fill('지연 저장 실패에도 남아야 하는 합성 답변');
    state.postMode = 'hold-failure'; await submit();
    await assertEventually(() => state.held.length > 0, 'POST should be waiting');
    assert.equal(await page.getByLabel('보고 기준월').isDisabled(), true, 'month label cannot move while its load is deferred by a reply');
    assert.equal(await page.getByRole('button', { name: '새로고침', exact: true }).isDisabled(), true);
    await choose('morning'); await input().fill('다른 보고의 별도 초안');
    await f.release();
    await choose('evening');
    assert.equal(await input().inputValue(), '지연 저장 실패에도 남아야 하는 합성 답변');
    await page.getByText(/입력한 내용은 유지됩니다/).waitFor();
    assert.equal(await page.getByRole('button', { name: '답변 남기기', exact: true }).isEnabled(), true);
    assert.equal(await page.getByLabel('보고 기준월').isEnabled(), true);
    await input().fill(''); await choose('morning'); await input().fill('');
    assert.deepEqual(state.errors, []); await page.close();
  }
  {
    const f = await fixture(320); const { page, state, input, submit } = f;
    await input().waitFor(); await input().fill('로그아웃 전에 남긴 합성 회신');
    state.postMode = 'hold'; await submit();
    await assertEventually(() => state.held.length > 0, 'POST should be waiting before logout');
    await page.evaluate(() => document.getElementById('desktop-logout-button').click());
    await f.release(); await page.waitForTimeout(50);
    assert.equal(await page.locator('.strategy-reports').innerText(), '', 'late POST cannot restore content or success notice after logout');
    assert.equal(await page.evaluate(() => TaejangStrategyReports.strategyReportsDirty()), false);
    assert.deepEqual(state.errors, []); await page.close();
  }
  for (const options of [{ role: 'promotion_lead' }, { role: 'general_worker' }, { role: 'operations_manager', simulation: true }]) {
    const { page, state } = await fixture(390, options);
    if (options.role === 'general_worker') {
      await page.evaluate(async () => (await import('/app/assets/strategy-reports.mjs')).mountStrategyReports(document.getElementById('dashboard-main')));
    }
    await page.getByText(options.simulation || options.role === 'general_worker' ? /운영총괄 본인 계정에서만/ : /이 화면에 접근할 권한이 없습니다/).waitFor();
    assert.equal(state.gets.length + state.posts.length, 0, 'non-owner role or simulation never requests strategy data');
    if (!options.simulation) assert.equal(await page.locator('#app-nav [data-menu-key="strategy.reports"]').count(), 0);
    assert.deepEqual(state.errors, []); await page.close();
  }
  console.log(JSON.stringify({ switchedPendingFailure: true, lateLogoutPost: true, roleDenied: true, synthetic: true }));
} finally { await browser.close(); }
