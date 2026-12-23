import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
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
} finally {
  await browser.close();
}
