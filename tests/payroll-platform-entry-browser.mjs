import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import attendanceWorkbook from '../app/assets/attendance-monthly-xlsx.js';

const DIST_ROOT = join(process.cwd(), 'dist');
const APP_HTML = join(DIST_ROOT, 'app/index.html');
const SESSION_KEY = 'taejang-staff-session-v1';
const STAGE_KEY = 'payroll-platform-entry-stage';
let attendanceRequests = 0;
let draftSaved;
const attendanceFixture = [
  {employee_id:'TJ-SYNTHETIC', name:'가상 직원', staff:true, gross:1300000, deduction:null, basis:'',
    days:[{date:'2026-11-26',label:'근무 기록',minutes:240},{date:'2026-11-27',label:'예정 근무',minutes:240}]},
  {employee_id:'TJ-SYNTHETIC-2', name:'가상 근무자', staff:true, gross:null, deduction:null, basis:'',
    days:[{date:'2026-10-31',label:'확인 필요'},{date:'2026-11-26',label:'확인 필요'}]},
  {employee_id:'TJ-PLAY', name:'[PLAY-REVIEW] Google Play Reviewer', staff:true, gross:null, deduction:null, days:[]},
];
const uploadedLedger = Buffer.from(attendanceWorkbook.buildTableWorkbookXlsx([{
  name:'급여대장',title:'2026년 10월분 급여대장',note:'지급일 : 2026년 10월 31일',
  headers:[null,'사원번호','성명','기본급','직책수당','월차수당','식대','자가운전보조금','야간근로수당','기타수당','국민연금','건강보험','장기요양보험','소득세','지방소득세','미제출비과세'],
  rows:[
    [null,'입사일','직위','보육수당',null,null,null,null,null,null,'고용보험','국민연금 정산',null,null,null,'공제합계'],
    [null,'퇴사일','부서',null,null,null,null,null,null,'지급합계',null,null,null,null,'농특세','차인지급액'],
    [null,'17','가상 직원',1300000,null,null,null,null,null,null,null,35000],
    [null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,35000],
    [null,null,null,null,null,null,null,null,null,1300000,null,null,null,null,null,1265000],
    [null,'18','가상 근무자',1200000],
    [null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,0],
    [null,null,null,null,null,null,null,null,null,1200000,null,null,null,null,null,1200000],
  ],
}]));
const uiPreferences = {
  role_code: 'operations_manager',
  sidebar_collapsed: false,
  collapsed_sections: [],
  sidebar_section_order: [],
  sidebar_menu_order: [],
  dashboard_order: [],
};

if (!existsSync(APP_HTML)) {
  throw new Error('PAYROLL_PLATFORM_ENTRY_REQUIRES_DIST_BUILD');
}

function json(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

async function requestJson(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

const sessionBootstrap = `<script>
(() => {
  sessionStorage.setItem(${JSON.stringify(SESSION_KEY)}, JSON.stringify({
    access_token: 'platform-entry-access-token',
    refresh_token: 'platform-entry-refresh-token',
    expires_in: 3600,
    token_type: 'bearer'
  }));
})();
</script>`;

const appAutomation = `<script>
(() => {
  const stageKey = ${JSON.stringify(STAGE_KEY)};
  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const waitFor = async (predicate, label, timeout = 9000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const value = predicate();
      if (value) return value;
      await sleep(50);
    }
    throw new Error('TIMEOUT:' + label);
  };
  const mark = (status, message) => {
    let node = document.getElementById('payroll-platform-entry-result');
    if (!node) {
      node = document.createElement('div');
      node.id = 'payroll-platform-entry-result';
      node.hidden = true;
      document.body.append(node);
    }
    node.dataset.status = status;
    node.dataset.message = message;
    node.textContent = status + ':' + message;
  };

  async function run() {
    try {
      await waitFor(() => window.TaejangApp?.getRoute?.() === 'operations_manager', 'operations manager route');
      await waitFor(() => {
        const shell = document.getElementById('desktop-app-shell');
        return shell && !shell.hidden;
      }, 'desktop app shell');

      const link = await waitFor(
        () => document.querySelector('#app-nav a[data-menu-key="payroll.manage"]'),
        'payroll sidebar entry'
      );
      if ((link.textContent || '').trim() !== '급여 관리') throw new Error('PAYROLL_NAV_LABEL_MISMATCH');
      if (new URL(link.href).searchParams.get('view') !== 'payroll.manage') throw new Error('PAYROLL_NAV_HREF_MISMATCH');
      if (link.target === '_blank') throw new Error('PAYROLL_NAV_UNEXPECTED_NEW_TAB');
      await waitFor(
        () => document.querySelector('[data-dashboard-card-key="payroll.manage"]'),
        'payroll dashboard card'
      );

      const persistedLayoutKey = stageKey + ':layout';
      const persistedLayout = sessionStorage.getItem(persistedLayoutKey);
      if (persistedLayout) {
        const expected = JSON.parse(persistedLayout);
        const nav = document.getElementById('app-nav');
        const sectionKeys = () => [...nav.querySelectorAll(':scope > [data-nav-section-toggle="1"]')]
          .map(node => node.dataset.sectionKey);
        const cardKeys = () => [...document.querySelectorAll('#dashboard-main .dashboard-grid > [data-dashboard-card-key]')]
          .map(card => card.dataset.dashboardCardKey);
        await waitFor(
          () => sectionKeys().join('|') === expected.sections.join('|'),
          'sidebar layout after reload'
        );
        await waitFor(
          () => cardKeys().join('|') === expected.cards.join('|'),
          'dashboard layout after reload'
        );
        await waitFor(
          () => document.querySelector('[data-dashboard-card-key="payroll.manage"]'),
          'payroll dashboard card after layout reload'
        );
        sessionStorage.removeItem(persistedLayoutKey);
        link.click();
        await waitFor(() => document.querySelector('.payroll-month-end .pme-body h2')?.textContent === '세무사무실에 보낼 급여대장', 'inline payroll workspace');
        if (new URL(location.href).searchParams.get('view') !== 'payroll.manage') throw new Error('PAYROLL_ROUTE_NOT_REACHED');
        if (document.querySelectorAll('.pme-steps button').length !== 6) throw new Error('PAYROLL_STEPS_MISSING');
        mark('pass', 'operations-manager-platform-to-month-end-payroll');
        return;
      }

      // The payroll card can render before app-ready creates the top-bar action.
      const settings = await waitFor(() => {
        const button = document.querySelector('#desktop-app-shell [data-platform-settings-action]');
        return button && !button.disabled && button.getClientRects().length ? button : null;
      }, 'visible platform settings action');
      settings.click();
      const settingsActions = await waitFor(
        () => [...document.querySelectorAll('#dashboard-main button')]
          .find(button => button.textContent.trim() === '사이드바 메뉴 순서 편집'),
        'settings sidebar layout editor'
      );
      const nav = document.getElementById('app-nav');
      const sectionKeys = () => [...nav.querySelectorAll(':scope > [data-nav-section-toggle="1"]')]
        .map(node => node.dataset.sectionKey);
      const action = (container, label) => [...container.querySelectorAll('button')]
        .find(button => button.textContent.trim() === label);
      const defaultSections = sectionKeys();
      if (defaultSections.length < 2) throw new Error('SIDEBAR_SECTION_TEST_DATA_MISSING');
      settingsActions.click();
      await waitFor(() => nav.dataset.layoutEditing === '1', 'sidebar edit mode');
      const sidebarActions = await waitFor(
        () => document.querySelector('#dashboard-main .quick-links'),
        'settings sidebar edit actions'
      );
      if ([...sidebarActions.querySelectorAll('button')].map(button => button.textContent.trim()).join('|') !== '메뉴 순서 저장|편집 취소|기본 순서로') {
        throw new Error('SIDEBAR_EDITOR_ACTIONS_MISMATCH');
      }
      const sectionHandle = nav.querySelector('[data-sidebar-drag-handle="section"]')?.closest('[data-nav-section-toggle="1"]');
      if (!sectionHandle?.draggable) throw new Error('SIDEBAR_HANDLE_NOT_DRAGGABLE');
      sectionHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const changedSections = await waitFor(() => {
        const order = sectionKeys();
        return order[0] !== defaultSections[0] ? order : null;
      }, 'sidebar keyboard reorder');
      const normalMenu = nav.querySelector('button[data-menu-key]:not([hidden])')
        || nav.querySelector('a[data-menu-key]:not([hidden]):not([target="_blank"])');
      const routeBeforeBlockedClick = window.TaejangApp.getRoute();
      normalMenu?.click();
      if (window.TaejangApp.getRoute() !== routeBeforeBlockedClick) throw new Error('SIDEBAR_EDIT_NAVIGATION_NOT_BLOCKED');
      action(sidebarActions, '편집 취소')?.click();
      await waitFor(() => nav.dataset.layoutEditing !== '1', 'sidebar edit cancel');
      if (sectionKeys().join('|') !== defaultSections.join('|')) throw new Error('SIDEBAR_CANCEL_DID_NOT_RESTORE');

      const restart = await waitFor(
        () => [...document.querySelectorAll('#dashboard-main button')]
          .find(button => button.textContent.trim() === '사이드바 메뉴 순서 편집'),
        'settings sidebar edit restart action'
      );
      restart.click();
      await waitFor(() => nav.dataset.layoutEditing === '1', 'sidebar edit restart');
      nav.querySelector('[data-sidebar-drag-handle="section"]')?.closest('[data-nav-section-toggle="1"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const savedSections = await waitFor(() => {
        const order = sectionKeys();
        return order[0] !== defaultSections[0] ? order : null;
      }, 'sidebar saved reorder');
      const saveSidebar = await waitFor(
        () => [...document.querySelectorAll('#dashboard-main button')]
          .find(button => button.textContent.trim() === '메뉴 순서 저장'),
        'settings sidebar save action'
      );
      saveSidebar.click();
      await waitFor(() => nav.dataset.layoutEditing !== '1', 'sidebar edit save');
      // Saving clears the edit flag before its async settings repaint finishes.
      // Navigate only after the saved settings surface is ready, so its late
      // repaint cannot overwrite the dashboard we just opened.
      await waitFor(
        () => [...document.querySelectorAll('#dashboard-main button')]
          .find(button => button.textContent.trim() === '사이드바 메뉴 순서 편집'),
        'saved sidebar settings ready'
      );
      document.querySelector('#desktop-app-shell .app-logo')?.click();

      const dashboardActions = await waitFor(
        () => {
          const main = document.getElementById('dashboard-main');
          return main?.querySelector('[data-dashboard-card-key="payroll.manage"]')
            && main.querySelector('[data-dashboard-layout-actions]');
        },
        'dashboard layout editor and payroll card after returning'
      );
      action(dashboardActions, '대시보드 편집')?.click();
      const dashboardGrid = await waitFor(
        () => document.querySelector('#dashboard-main .dashboard-grid[data-layout-editing="1"]'),
        'dashboard edit mode'
      );
      const cardKeys = () => [...dashboardGrid.children].map(card => card.dataset.dashboardCardKey);
      if (cardKeys().length < 2) {
        action(dashboardActions, '+ 카드 추가')?.click();
        const addCard = await waitFor(
          () => document.querySelector('[data-dashboard-add-card]'),
          'dashboard card add action'
        );
        addCard.click();
      }
      await waitFor(() => cardKeys().length >= 2, 'dashboard card test data');
      const defaultCards = cardKeys();
      if ([...dashboardGrid.querySelectorAll('.dashboard-card')].some(card => card.draggable)) {
        throw new Error('DASHBOARD_CARD_WHOLE_DRAG_ENABLED');
      }
      const cardHandle = dashboardGrid.querySelector('.dashboard-drag-handle');
      if (!cardHandle?.draggable) throw new Error('DASHBOARD_HANDLE_NOT_DRAGGABLE');
      cardHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const savedCards = await waitFor(() => {
        const order = cardKeys();
        return order[0] !== defaultCards[0] ? order : null;
      }, 'dashboard keyboard reorder');
      action(dashboardActions, '저장')?.click();
      await waitFor(() => dashboardGrid.dataset.layoutEditing !== '1', 'dashboard edit save');
      // Saving an Operations Manager dashboard now also turns the visible cards
      // into an explicit capability-filtered selection. Wait for that sync, then
      // persist the post-save card list as the reload expectation.
      await sleep(300);
      const persistedCards = cardKeys();
      if (!persistedCards.length) throw new Error('DASHBOARD_SAVED_CARD_SELECTION_EMPTY');
      sessionStorage.setItem(persistedLayoutKey, JSON.stringify({ sections: savedSections, cards: persistedCards }));
      window.location.reload();
    } catch (error) {
      mark('fail', String(error && error.message ? error.message : error));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
})();
</script>`;

function appHtmlWithHarness() {
  return readFileSync(APP_HTML, 'utf8')
    .replace('</head>', `${sessionBootstrap}\n</head>`)
    .replace('</body>', `${appAutomation}\n</body>`);
}



const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
});

const accessContext = Object.freeze({
  account_status: 'active',
  display_name: '운영총괄 브라우저검수',
  profile: Object.freeze({ id: '00000000-0000-4000-8000-000000000111', display_name: '운영총괄 브라우저검수' }),
  roles: Object.freeze([{ code: 'operations_manager', name: '운영총괄' }]),
  capabilities: Object.freeze(['payroll.manage', 'notice.manage', 'platform.navigation.manage']),
});

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  try {
    if (url.pathname === '/.netlify/functions/staff-config') {
      const origin = `http://${request.headers.host}`;
      return json(response, 200, {
        url: origin,
        publishableKey: 'platform-entry-publishable-key',
        environmentLabel: 'CI 비운영 검수환경',
      });
    }

    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/can_view_employee_org_chart') return json(response, 200, true);
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_my_access_context') {
      return json(response, 200, accessContext);
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_my_access_context_v2') {
      return json(response, 200, { ...accessContext, access_contract_version: 2 });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_my_menu_authority') {
      return json(response, 200, { version: 1, can_manage: true, decisions: [] });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_my_ui_preferences') {
      return json(response, 200, uiPreferences);
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_platform_navigation_settings') {
      return json(response, 200, {
        roles: [{ code: 'operations_manager', name: '운영총괄' }],
        visibility: [],
      });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/save_my_ui_preferences') {
      const payload = await requestJson(request);
      if (Array.isArray(payload.p_dashboard_order)) uiPreferences.dashboard_order = payload.p_dashboard_order;
      if (Array.isArray(payload.p_sidebar_section_order)) uiPreferences.sidebar_section_order = payload.p_sidebar_section_order;
      if (Array.isArray(payload.p_sidebar_menu_order)) uiPreferences.sidebar_menu_order = payload.p_sidebar_menu_order;
      return json(response, 200, { ...uiPreferences, ok: true });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/get_today_board_admin_options') {
      return json(response, 200, {
        company_allowed: true,
        departments: [],
        work_groups: [],
        profiles: [],
        work_guides: [],
      });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/list_manageable_today_records') {
      return json(response, 200, { tasks: [], information: [] });
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/payroll_month_end') {
      const payload = await requestJson(request);
      if (payload.p_action === 'read' && payload.p_month === '2026-09-01') {
        const rows = attendanceFixture.slice(0,2).map((r,i)=>({...r,tax_id:String(i+1),net:55000,gross:60000,deduction:5000}));
        return json(response,200,{latest:{id:'final',revision:2,confirmed_at:'2026-09-30',draft:{cutoff:'2026-09-26',rows},review:{reply:rows}},
          publication:{id:'final',revision:2,slips:rows,issued:{[rows[0].employee_id]:'2026-09-30T00:00:00Z'}}});
      }
      if (payload.p_action === 'read' && payload.p_month === '2026-10-01') {
        return json(response, 200, {latest:{confirmed_at:'2026-10-31T10:00:00Z',
          draft:{rows:[{employee_id:'TJ-SYNTHETIC',name:'가상 직원',tax_id:'17'}]},
          review:{reply:[{name:'가상 직원',tax_id:'17',gross:1250000,deduction:34000}]}}});
      }
      if (payload.p_action === 'read') return json(response, 200, { latest:null, publication:null });
      if (payload.p_action === 'save_draft') {
        draftSaved = payload;
        const rows = payload.p_data.rows.map(row => ({...attendanceFixture.find(source=>source.employee_id===row.employee_id),...row}));
        return json(response, 200, {id:'synthetic-1',revision:1,draft:{cutoff:payload.p_data.cutoff,rows}});
      }
      if (payload.p_action !== 'attendance' || payload.p_month !== '2026-11-01' || payload.p_data?.cutoff !== '2026-11-26') {
        return json(response, 400, { message:'PAYROLL_FIXTURE_REQUEST_MISMATCH' });
      }
      attendanceRequests++;
      if (attendanceRequests === 1) {
        return json(response, 500, { code:'57014', message:'canceling statement due to statement timeout' });
      }
      return json(response, 200, { rows:attendanceFixture });
    }
    if (request.method === 'POST' && url.pathname.startsWith('/rest/v1/rpc/')) {
      return json(response, 200, []);
    }
    if (request.method === 'POST' && url.pathname.startsWith('/auth/v1/token')) {
      return json(response, 200, {
        access_token: 'platform-entry-access-token-refreshed',
        refresh_token: 'platform-entry-refresh-token',
        expires_in: 3600,
      });
    }

    if (url.pathname === '/app/' || url.pathname === '/app/index.html') {
      const body = appHtmlWithHarness();
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(body);
      return;
    }
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    const filePath = join(DIST_ROOT, relative || 'index.html');
    if (!filePath.startsWith(DIST_ROOT) || !existsSync(filePath)) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    const body = readFileSync(filePath);
    response.writeHead(200, {
      'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(body);
  } catch (error) {
    json(response, 500, { message: error?.message || 'PLATFORM_ENTRY_SERVER_ERROR' });
  }
});

function chromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find(candidate => existsSync(candidate));
  if (!found) throw new Error(`CHROME_NOT_FOUND:${candidates.join(',')}`);
  return found;
}

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});

const port = server.address().port;
const target = `http://127.0.0.1:${port}/app/`;
const chrome = chromeBinary();
// Use the existing Playwright runtime and real time. Chrome --dump-dom virtual
// time can expire the in-page wait while asynchronous feature scripts settle.
const browser = await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page = await browser.newPage({viewport:{width:1440,height:1000}});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(target);
  await page.waitForFunction(() => document.querySelector('#payroll-platform-entry-result')?.dataset.status, null, {timeout:45000});
  const result = await page.locator('#payroll-platform-entry-result').evaluate(node => ({status:node.dataset.status,message:node.dataset.message}));
  if (result.status !== 'pass') {
    const state = await page.evaluate(() => ({
      route:window.TaejangApp?.getRoute?.(),
      heading:document.querySelector('.dashboard-intro h2')?.textContent,
      cards:[...document.querySelectorAll('[data-dashboard-card-key]')].map(node=>({key:node.dataset.dashboardCardKey,title:node.querySelector('h3')?.textContent})),
      failedFeatures:window.TaejangFeatureHealth?.failedKeys?.()
    }));
    throw new Error(`PAYROLL_PLATFORM_ENTRY_FAILED:${result.status}:${result.message}\n${JSON.stringify(state)}\n${errors.join('\n')}`);
  }
  const payroll = page.locator('.payroll-month-end');
  const month = payroll.getByLabel('급여월');
  const cutoff = payroll.getByLabel('근태 기준일');
  const loadAttendance = payroll.getByRole('button', {name:'출근부 불러오기', exact:true});
  const notice = payroll.getByRole('status');
  await month.fill('2026-11');
  await payroll.getByRole('button', {name:'조회', exact:true}).click();
  // The previous month's file input stays visible but disabled until the read completes.
  const initialUpload = payroll.getByLabel('이전 급여대장 엑셀').and(page.locator('input:enabled'));
  await initialUpload.waitFor({state:'visible'});
  await initialUpload.setInputFiles({name:'broken.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('invalid')});
  await notice.getByText(/엑셀을 읽지 못했습니다/).waitFor();
  assert.equal(await initialUpload.inputValue(),'');
  await cutoff.fill('2026-11-26');
  assert.equal(await payroll.getByText('근태 기준일이 바뀌었습니다. 출근부를 다시 불러와 주세요.').isVisible(), false);

  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:900});
    const pairs = await payroll.locator('.pme-period-actions').evaluateAll(groups => groups.map(group => {
      const picker = group.querySelector('input').getBoundingClientRect();
      const button = group.querySelector('button').getBoundingClientRect();
      return {picker:picker.toJSON(), button:button.toJSON()};
    }));
    for (const {picker, button} of pairs) {
      assert.ok(Math.abs(picker.top - button.top) <= 1, width + ': date and button tops align');
      assert.ok(Math.abs(picker.bottom - button.bottom) <= 1, width + ': date and button bottoms align');
      assert.ok(button.height >= 44 && button.right <= width, width + ': action fits the viewport');
    }
  }

  await loadAttendance.click();
  await notice.getByText('요청 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.').waitFor();
  assert.equal(await cutoff.inputValue(), '2026-11-26');
  await loadAttendance.click();
  await notice.getByText(/2명 근태를 불러왔습니다/).waitFor();
  const staffRow = payroll.getByRole('row').filter({has:page.getByText('TJ-SYNTHETIC',{exact:true})});
  await staffRow.getByText('2026년 10월 금액 참고',{exact:true}).waitFor();
  assert.equal(attendanceRequests, 2);
  const all = payroll.getByRole('checkbox',{name:'전체 선택'});
  const editor = name => payroll.getByRole('textbox',{name,exact:true});
  assert.equal(await all.evaluate(node => node.indeterminate),true);
  await all.check();
  await payroll.getByText('지급 대상 2/2명 선택 · 입력 확인 1명').waitFor();
  assert.equal(await payroll.getByRole('checkbox',{name:/Google Play Reviewer/}).count(),0);
  assert.doesNotMatch(await payroll.locator('.pme-draft').textContent(),/PLAY-REVIEW|Google Play Reviewer|TJ-PLAY|심사 계정/);
  const reviewHint = payroll.getByText(/선택한 직원 중 1명의 근태 확인/);
  await reviewHint.waitFor();
  const pending = payroll.getByText('당월 확인 필요 1일 · 전월 확인 필요 1일',{exact:true});
  await pending.click();
  const draft = payroll.locator('.pme-draft');
  assert.ok(await draft.getByText('전월 10-31 확인 필요',{exact:true}).isVisible());
  assert.ok(await draft.getByText('11-26 확인 필요',{exact:true}).isVisible());
  for (const width of [320,390,1440]) {
    await page.setViewportSize({width,height:900});
    if (width<=390) assert.ok(await draft.evaluate(el=>el.scrollWidth<=el.clientWidth+1), 'employee and dates fit without scrolling sideways');
  }
  await page.setViewportSize({width:390,height:900});
  await pending.click();
  await all.uncheck();
  assert.equal(await reviewHint.isVisible(),false);
  await payroll.getByText('지급 대상 0/2명 선택 · 입력 확인 0명').waitFor();
  await all.check();
  assert.equal(await editor('가상 직원 세무 사번').inputValue(),'17');
  assert.equal(await editor('가상 직원 지급합계').inputValue(),'1300000');
  assert.equal(await editor('가상 직원 공제합계').inputValue(),'34000');
  assert.match(await editor('가상 직원 산출 근거').inputValue(),/10 세무대장 공제합계 참고/);
  assert.ok(await editor('가상 직원 산출 근거').evaluate(el => el.tagName === 'TEXTAREA' && el.scrollWidth <= el.clientWidth + 1));
  await editor('가상 직원 공제합계').fill('36000');
  const upload = payroll.getByLabel('이전 급여대장 엑셀');
  await upload.setInputFiles({name:'invalid.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('invalid')});
  await notice.getByText(/엑셀을 읽지 못했습니다/).waitFor();
  assert.equal(await editor('가상 직원 공제합계').inputValue(),'36000');
  await upload.setInputFiles({name:'synthetic-previous.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:uploadedLedger});
  await notice.getByText(/2026년 10월 세무대장으로 1명의 빈 항목/).waitFor();
  assert.equal(await editor('가상 근무자 세무 사번').inputValue(),'18');
  assert.equal(await editor('가상 근무자 지급합계').inputValue(),'1200000');
  assert.equal(await editor('가상 근무자 공제합계').inputValue(),'0');
  assert.equal(await editor('가상 직원 공제합계').inputValue(),'36000');
  await payroll.getByText('지급 대상 2/2명 선택 · 입력 확인 0명').waitFor();
  const overview = payroll.locator('.pme-overview');
  await overview.getByText('2,464,000원',{exact:true}).waitFor();
  await overview.locator('summary').click();
  await overview.getByText('48,000원',{exact:true}).waitFor();
  await overview.getByText('당월만',{exact:true}).waitFor();
  await overview.locator('summary').click();
  const downloadPending = page.waitForEvent('download');
  await payroll.getByRole('button',{name:'초안 저장·엑셀 다운로드'}).click();
  const downloaded = await downloadPending;
  assert.match(downloaded.suggestedFilename(),/2026-11_초안_v1\.xlsx$/);
  assert.deepEqual(draftSaved.p_data.rows.map(row=>[row.employee_id,row.gross,row.deduction]),
    [['TJ-SYNTHETIC',1300000,36000],['TJ-SYNTHETIC-2',1200000,0]]);
  const steps=payroll.locator('.pme-steps button');
  await payroll.getByText('세무사 전달 자료',{exact:true}).waitFor();
  await steps.nth(2).click();
  await payroll.getByText('세무사 전달 자료',{exact:true}).waitFor();
  await month.fill('2026-09');
  await payroll.getByRole('button',{name:'조회',exact:true}).click();
  await overview.getByText(/명세서 미교부 1명/).waitFor();
  await overview.getByText('110,000원',{exact:true}).waitFor();
  await steps.nth(5).getByText('1/2명 교부').waitFor();
  for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:900});
    assert.ok(await overview.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    assert.ok(await payroll.locator('.pme-steps').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  }
  await steps.nth(4).click();
  await payroll.getByText(/실지급 합계 110,000원/).waitFor();
  await steps.nth(5).click();
  assert.equal(await payroll.locator('.pme-issue-row').count(),2);
  if (errors.length) throw new Error('PAYROLL_PLATFORM_ENTRY_PAGE_ERRORS:'+errors.join('\n'));
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
console.log('Payroll platform entry PASS: embedded payroll, attendance retry, bulk selection, previous ledger autofill, failed import recovery and draft download.');
