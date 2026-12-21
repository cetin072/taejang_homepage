import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'tests/browser/sidebar-runtime-gate.html');
const output = path.resolve(process.env.SIDEBAR_DRAG_QA_OUTPUT || 'sidebar-drag-qa-artifacts');
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--allow-file-access-from-files'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const browserErrors = [];
page.on('pageerror',error => browserErrors.push(error.message));
const order = async () => await page.locator('#app-nav > [data-menu-key]').evaluateAll(
  items => items.filter(item=>!item.hidden).map(item=>item.dataset.menuKey)
);
const before = async (first, second) => {
  const keys = await order();
  assert.ok(keys.indexOf(first) >= 0 && keys.indexOf(second) >= 0, 'menu slots must exist: ' + keys);
  assert.ok(keys.indexOf(first) < keys.indexOf(second), first + ' did not move before ' + second + ': ' + keys);
};
// Only actual mouse movement proves the native browser drag path. Calling
// dispatchEvent(new DragEvent(...)) is NOT accepted as a substitute.
const menuRow = (view, key) => view.locator('#app-nav > [data-menu-key="' + key + '"]');
const sectionRow = (view, key) => view.locator('#app-nav > [data-section-key="' + key + '"]');
async function dragSidebarRow(source, target, after = false) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  assert.equal(await source.getAttribute('draggable'),'true','actual menu row must be draggable');
  const from = await source.boundingBox(), to = await target.boundingBox();
  assert.ok(from && to, 'drag endpoints must be on-screen');
  const sx=from.x + from.width - 17, sy=from.y + from.height / 2;
  const hit=await page.evaluate(({x,y})=>{
    const element=document.elementFromPoint(x,y);
    return {x,y,tag:element?.tagName,text:element?.textContent?.slice(0,80),
      nav:Boolean(element?.closest('#app-nav')), menu:element?.closest('[data-menu-key]')?.dataset.menuKey,
      shell:document.getElementById('desktop-app-shell')?.className};
  },{x:sx,y:sy});
  console.log('DRAG_HIT',JSON.stringify({from,to,hit}));
  await page.mouse.move(sx,sy);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width - 30, from.y + from.height / 2 + 9,{steps:5});
  await page.mouse.move(to.x + to.width - 18,to.y + to.height * (after ? .75 : .25),{steps:24});
  await page.mouse.up();
  await page.waitForTimeout(180);
}
try {
  await page.goto(pathToFileURL(fixture).href + '?realMouseDrag');
  try {
    await page.waitForFunction(() => document.getElementById('result')?.textContent === 'SIDEBAR_RUNTIME_DRAG_READY',null,{timeout:12000});
  } catch (error) {
    const status=await page.locator('#result').innerText().catch(()=>'<missing result>');
    throw new Error('drag fixture not ready: '+status+'; browser errors: '+browserErrors.join('; '),{cause:error});
  }
  await page.locator('#app-nav [data-menu-key="erp_sales.contracts"]').waitFor();
  // The small isolated fixture omits the real outer staff-shell wrapper;
  // its legacy negative margin otherwise puts the sidebar at x=-189.
  // Keep the actual application's CSS but make this test shell visible.
  await page.evaluate(() => {
    const root=document.getElementById('desktop-app-shell');
    root.style.margin='0';
    root.style.width='min(100vw - 32px, 1480px)';
  });
  await before('erp_sales.contracts','monthly_client_documents.manage');
  await page.locator('[data-platform-settings-action]').click();
  await page.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).click();
  await page.locator('#app-nav[data-layout-editing="1"]').waitFor();

  await page.evaluate(() => {
    window.__dragEvents = [];
    for (const kind of ['mousedown','pointerdown','dragstart','dragover','drop','dragend','mouseup']) {
      document.getElementById('app-nav').addEventListener(kind, event => {
        if (window.__dragEvents.length > 150) return;
        const target = event.target.closest?.('[data-menu-key]') || event.target;
        window.__dragEvents.push({ kind, menu: target.dataset?.menuKey || null, x: event.clientX, y: event.clientY });
      }, true);
    }
  });
  await dragSidebarRow(menuRow(page,'monthly_client_documents.manage'),menuRow(page,'erp_sales.contracts'));
  const eventEvidence=await page.evaluate(() => window.__dragEvents);
  console.log('ACTUAL_DRAG_EVENTS:',JSON.stringify(eventEvidence.slice(-45)));
  await before('monthly_client_documents.manage','erp_sales.contracts');
  await page.screenshot({path:path.join(output,'mouse-drag-before-save.png')});
  await page.getByRole('button',{name:'메뉴 순서 저장'}).click();
  await page.waitForTimeout(160);
  await page.evaluate(async () => await window.TaejangPlatformUiSettings.refresh());
  await page.waitForTimeout(100);
  await before('monthly_client_documents.manage','erp_sales.contracts');

  // Re-enter edit mode after save; ensure draggable re-enabled and keyboard
  // control still works without introducing a second handler.
  await page.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).click();
  const moved = page.locator('#app-nav > [data-menu-key="monthly_client_documents.manage"]');
  assert.equal(await moved.getAttribute('draggable'),'true','second edit session must be draggable');
  await moved.focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(100);
  await before('erp_sales.contracts','monthly_client_documents.manage');
  await page.getByRole('button',{name:'기본 순서로'}).click();
  await page.waitForTimeout(170);
  await before('erp_sales.contracts','monthly_client_documents.manage');
  await page.screenshot({path:path.join(output,'reset-default.png')});

  await before('daily_work.manage','notice.manage');
  await page.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).click();
  await dragSidebarRow(menuRow(page,'notice.manage'),menuRow(page,'daily_work.manage'));
  await dragSidebarRow(sectionRow(page,'strategy'),sectionRow(page,'sales-settlement'),true);
  await before('erp_sales.quotation','strategy.reports');
  await before('notice.manage','daily_work.manage');
  await page.getByRole('button',{name:'메뉴 순서 저장'}).click();
  await page.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).waitFor();
  await page.evaluate(() => window.TaejangPlatformUiSettings.refresh());
  await before('erp_sales.quotation','strategy.reports');
  await before('notice.manage','daily_work.manage');
  assert.deepEqual(browserErrors,[], 'unexpected JavaScript errors during real drag');
  console.log('REAL_SIDEBAR_MOUSE_DRAG_PASS');

  const mobile = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await mobile.goto(pathToFileURL(fixture).href + '?realMouseDrag');
  await mobile.waitForFunction(() => document.getElementById('result')?.textContent === 'SIDEBAR_RUNTIME_DRAG_READY');
  await mobile.locator('[data-platform-settings-action]').tap();
  await mobile.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).tap();
  await mobile.locator('#sidebar-toggle').tap();
  await mobile.locator('#sidebar-toggle[aria-expanded="true"]').waitFor();
  const sourceHandle = menuRow(mobile,'daily_work.manage').locator('[data-sidebar-drag-handle]');
  const targetRow = menuRow(mobile,'notice.manage');
  await sourceHandle.scrollIntoViewIfNeeded();
  const from = await sourceHandle.boundingBox(), to = await targetRow.boundingBox();
  assert.ok(from && to && from.x >= 0 && to.x >= 0,'touch drag endpoints must be on-screen');
  const cdp = await mobile.context().newCDPSession(mobile);
  const start = {x:from.x+from.width/2,y:from.y+from.height/2};
  const end = {x:to.x+to.width/2,y:to.y+to.height*.75};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  for(let step=1;step<=8;step++) {
    const t=step/8;
    const point={x:start.x+(end.x-start.x)*t,y:start.y+(end.y-start.y)*t};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});
  }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const mobileOrder = () => mobile.locator('#app-nav > [data-nav-section="work-schedule"]').evaluateAll(
    rows=>rows.map(row=>row.dataset.menuKey)
  );
  const reordered = ['erp.updates','notice.manage','daily_work.manage','daily_briefing.manage'];
  assert.deepEqual(await mobileOrder(),reordered,'touch should move daily work after notices while preserving updates');
  await mobile.keyboard.press('Escape');
  await mobile.locator('#sidebar-toggle[aria-expanded="false"]').waitFor({state:'attached'});
  await mobile.getByRole('button',{name:'메뉴 순서 저장'}).tap();
  await mobile.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).waitFor();
  await mobile.evaluate(() => window.TaejangPlatformUiSettings.refresh());
  assert.deepEqual(await mobileOrder(),reordered,'touch order should persist after saving');
  console.log('REAL_SIDEBAR_TOUCH_DRAG_PASS');
} finally {
  await browser.close();
}
