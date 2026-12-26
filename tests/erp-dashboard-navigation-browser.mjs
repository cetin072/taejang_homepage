import assert from 'node:assert/strict';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {chromium} from 'playwright';

const browser = await chromium.launch(process.env.CHROME_PATH
  ? {executablePath:process.env.CHROME_PATH}
  : existsSync(chromium.executablePath()) ? {} : {channel:'chrome'});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const html = readFileSync('app/index.html','utf8');
  const shell = html.slice(html.indexOf('<section id="desktop-app-shell"'), html.indexOf('<section id="loading-panel"'));
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/app/') return route.fulfill({contentType:'text/html', body:shell});
    if (/^\/app\/assets\/[\w-]+\.mjs$/.test(path)) return route.fulfill({contentType:'text/javascript',path:path.slice(1)});
    return route.abort();
  });
  await page.goto('https://fixture.invalid/app/?view=erp_sales.quotation');
  await page.evaluate(() => {
    window.prompts = 0;
    window.confirm = () => { window.prompts++; return window.leave; };
    window.TaejangApp = {
      getRoute:()=> 'operations_manager', getContext:()=>({}), getSession:()=>({user:{id:'fixture'}}),
      hasCapabilityContract:()=>true, can:()=>!window.denied,
      rpc:async name=>{
        if (name==='save_role_navigation_visibility' && window.fail) throw Error('failed');
        return {roles:[{code:'staff',name:'A'},{code:'lead',name:'B'}]};
      }
    };
    const items = ['attendance.view','erp_sales.quotation','erp_sales.manage'].map(key=>({key,label:key,section:'ERP'}));
    window.TaejangPlatformNavigationRegistry = {
      availableToAccount:Boolean, roleAllows:Boolean, items:()=>items, byKey:key=>items.find(item=>item.key===key)
    };
    window.TaejangAttendanceAdmin = {openAttendance:()=>{
      document.querySelector('main').innerHTML = '<div class="attendance-toolbar"><input type="search"><input type="checkbox"><select><option>A</option><option>B</option></select></div><form><input type="date"><button type="reset">reset</button></form>';
    }};
    window.TaejangErpSalesLoader = () => { document.querySelector('main').innerHTML = '<input>'; };
    window.TaejangErpSales = {hasUnsavedChanges:()=>window.dirty};
  });
  await page.addScriptTag({path:'app/assets/dashboard-shell.js'});
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:'operations_manager'}})));
  await page.addScriptTag({path:'app/assets/platform-ui-settings.js'});
  const dirty = () => page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  const open = key => page.evaluate(key=>TaejangDashboard.openMenu(key),key);
  const focus = () => page.evaluate(()=>document.activeElement.id);
  const prompts = () => page.evaluate(()=>window.prompts);
  await page.getByRole('tab',{name:'거래처 목록'}).click();
  await page.locator('[name=customerSearch]').fill('test');
  assert.equal(await dirty(),false);
  for (const action of ['닫기','저장']) {
    await page.getByRole('button',{name:'거래처 등록'}).click();
    await page.fill('dialog input[name=customer]','sample');
    assert.equal(await dirty(),true);
    await page.locator('dialog').getByRole('button',{name:action,exact:true}).click();
    assert.equal(await dirty(),false);
  }
  await page.getByRole('tab',{name:'견적서 작성'}).click();
  await page.locator('[name=subject]').fill('draft');
  await open('attendance.view');
  assert.equal(await prompts(),1);
  assert.equal(await dirty(),true);
  await page.locator('[name=subject]').fill('');
  await open('attendance.view');
  assert.equal(await focus(),'desktop-page-title');
  await page.locator('#sidebar-toggle').evaluate(node=>node.hidden=true);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.menuKey),'attendance.view');
  await page.fill('main input[type=search]','lookup');
  await page.check('main input[type=checkbox]');
  await page.selectOption('main select','B');
  assert.equal(await dirty(),false);
  await page.fill('main input[type=date]','2026-10-01');
  assert.equal(await dirty(),true);
  await page.click('button[type=reset]');
  assert.equal(await dirty(),false);
  await page.evaluate(()=>{
    window.TaejangMenuAuthority={beforeOpen:()=>new Promise(resolve=>window.finishCheck=resolve)};
    void TaejangDashboard.openMenu('erp_sales.manage');
  });
  await page.fill('main input[type=date]','2026-11-02');
  await page.evaluate(()=>{ window.finishCheck(true); delete window.TaejangMenuAuthority; });
  assert.equal(await prompts(),2);
  await page.click('button[type=reset]');
  await page.click('[data-platform-settings-action]');
  await page.selectOption('main select:first-of-type','lead');
  assert.equal(await dirty(),false);
  const checkbox = page.locator('.platform-settings-check input').first();
  await checkbox.uncheck();
  assert.equal(await dirty(),true);
  await page.selectOption('main select:first-of-type','staff');
  assert.equal(await page.inputValue('main select:first-of-type'),'lead');
  await page.goBack();
  await page.waitForFunction(()=>window.prompts===4);
  assert.match(page.url(),/view=settings/);
  assert.equal(await checkbox.isChecked(),false);
  await page.evaluate(()=>window.fail=true);
  const save = page.getByText('메뉴 설정 저장',{exact:true});
  await save.click();
  assert.equal(await dirty(),true);
  await page.evaluate(()=>window.fail=false);
  await save.click();
  assert.equal(await dirty(),false);
  await page.goBack();
  await page.waitForSelector('.attendance-toolbar');
  await page.goForward();
  await checkbox.waitFor();
  await open('erp_sales.manage');
  await page.evaluate(()=>window.dirty=false);
  await page.fill('main input','module owns this edit');
  assert.equal(await dirty(),false);
  await page.evaluate(()=>window.dirty=true);
  assert.equal(await dirty(),true);
  await page.evaluate(()=>{window.denied=true;window.leave=true;});
  await open('settings');
  assert.equal(await page.locator('.platform-settings-shell').count(),0);
  const link = '?view=erp_sales.manage&compensation=dfae1e90-2742-428b-8857-9acecb2f5b9a';
  await page.evaluate(search => {
    window.dirty = window.denied = false;
    history.pushState({taejangMenuView:true}, '', search);
    dispatchEvent(new PopStateEvent('popstate', {state:history.state}));
  }, link);
  await page.waitForSelector('main input');
  await open('attendance.view');
  assert.equal(new URL(page.url()).search, '?view=attendance.view');
  await page.goBack();
  await page.waitForSelector('main input');
  assert.equal(new URL(page.url()).search, link);
  await open('erp_sales.manage');
  assert.equal(new URL(page.url()).search, '?view=erp_sales.manage');
  await page.evaluate(()=>window.TaejangMenuAuthority={beforeOpen:async()=>false});
  await page.goBack();
  await page.waitForFunction(()=>location.search==='?view=erp_sales.manage' && !document.querySelector('main input'));
  assert.deepEqual(errors,[]);
  console.log('Dashboard navigation, edit protection, settings and focus passed');
  await checkManual(html);
} finally {
  await browser.close();
}

async function checkManual(html) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Keep the real shell, CSS and quotation form. No remote assets or authenticated network calls.
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/app/') return route.fulfill({contentType:'text/html', body:html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace('<body>','<body class="desktop-app-mode">')
      .replace('id="loading-panel"', 'id="loading-panel" hidden')});
    if (/^\/(app|staff)\/assets\/[\w-]+\.(css|m?js)$/.test(path))
      return route.fulfill({contentType:path.endsWith('.css')?'text/css':'text/javascript',path:path.slice(1)});
    return route.abort();
  });
  await page.goto('https://fixture.invalid/app/?view=erp_sales.quotation');
  await page.evaluate(() => {
    window.prompts = 0;
    window.confirm = () => { window.prompts++; return false; };
    window.TaejangApp = {
      getRoute:()=> 'operations_manager', getContext:()=>({display_name:'가상 사용자'}),
      getAccessContext:()=>({id:'fixture',account_status:'active',actual_roles:['operations_manager']}),
      getSession:()=>({user:{id:'fixture'}}), hasCapabilityContract:()=>true, can:()=>true
    };
    window.TaejangMenuAuthority = {
      allowed:(key,base)=>key!=='payroll.manage' && key!==window.revoked && base, delegated:()=>false,
      beforeOpen:async(key,base)=>TaejangMenuAuthority.allowed(key,base)
    };
    window.TaejangAttendanceAdmin = {openAttendance:()=>{window.attendanceOpened=true;}};
  });
  await page.addScriptTag({url:'/app/assets/platform-navigation-registry.js'});
  await page.addScriptTag({url:'/app/assets/dashboard-shell.js'});
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:'operations_manager',label:'운영총괄'}})));
  await page.getByRole('tab',{name:'견적서 작성'}).click();
  const subject = page.locator('[name=subject]');
  await subject.fill('방문 견적 초안');
  const trigger = page.locator('#erp-manual-open'), dialog = page.locator('#erp-manual');
  const search = dialog.locator('#erp-manual-search'), topics = dialog.locator('details[data-manual-key]');
  const output = process.env.ERP_MANUAL_QA_OUTPUT;
  if (output) mkdirSync(output,{recursive:true});
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    assert.ok(await trigger.evaluate(el => {
      const box=el.getBoundingClientRect();
      return box.width>0 && box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight;
    }), 'manual entry visible at '+width);
    if (output) await page.screenshot({path:output+'/entry-'+width+'.png'});
    await trigger.click();
    await topics.first().waitFor();
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    assert.equal(await topics.first().getAttribute('data-manual-key'),'erp_sales.quotation');
    assert.equal(await dialog.locator('[data-manual-key="payroll.manage"]').count(),0);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
    if (output) await page.screenshot({path:output+'/manual-'+width+'.png'});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(await trigger.evaluate(el=>el===document.activeElement));
    assert.equal(await subject.inputValue(),'방문 견적 초안');
  }
  await trigger.click();
  await search.fill('월급');
  assert.equal(await dialog.locator('[data-manual-key="payroll.manage"]').count(),0);
  await search.fill('결과가없는질문');
  assert.equal(await topics.count(),0);
  await search.fill('휴 가');
  await dialog.locator('[data-manual-key="leave.manage"]').waitFor();
  await search.fill('출 퇴 근');
  const go = dialog.locator('[data-manual-go="attendance.view"]');
  await go.click();
  assert.equal(await page.evaluate(()=>window.prompts),1);
  assert.equal(await subject.inputValue(),'방문 견적 초안');
  assert.match(page.url(),/view=erp_sales.quotation/);
  await subject.fill('');
  await trigger.click();
  await search.fill('출 퇴 근');
  await go.click();
  await page.waitForFunction(()=>window.attendanceOpened);
  assert.match(page.url(),/view=attendance.view/);
  await trigger.click();
  await dialog.locator('[data-manual-key="leave.manage"]').waitFor({state:'attached'});
  await page.evaluate(()=>{
    window.revoked='leave.manage';
    document.dispatchEvent(new Event('taejang-menu-authority-changed'));
  });
  await dialog.waitFor({state:'hidden'});
  await trigger.click();
  await topics.first().waitFor();
  assert.equal(await topics.first().getAttribute('data-manual-key'),'attendance.view');
  assert.equal(await dialog.locator('[data-manual-key="leave.manage"]').count(),0);
  await dialog.getByRole('button',{name:'닫기',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await trigger.click();
  await topics.first().waitFor();
  await page.goBack();
  await dialog.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'견적서 작성'}).waitFor();
  await trigger.click();
  await topics.first().waitFor();
  assert.equal(await topics.first().getAttribute('data-manual-key'),'erp_sales.quotation');
  await page.keyboard.press('Escape');
  // Reopen help while a permission check is pending, before the view commits.
  await page.evaluate(()=>{
    window.TaejangMenuAuthority.beforeOpen = () => new Promise(resolve=>{ window.finishOpen = resolve; });
    history.forward();
  });
  await page.waitForFunction(()=>!!window.finishOpen);
  await trigger.click();
  await topics.first().waitFor();
  await page.evaluate(()=>window.finishOpen(true));
  await dialog.waitFor({state:'hidden'});
  await trigger.click();
  await topics.first().waitFor();
  assert.equal(await topics.first().getAttribute('data-manual-key'),'attendance.view');
  assert.deepEqual(errors,[]);
  console.log('ERP manual: in-context help, permitted search, draft preservation and navigation passed');
}
