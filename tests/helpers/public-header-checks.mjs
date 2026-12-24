import { newPhotoSafeContext } from './photo-safe-browser.mjs';
import {recordBrowserDiagnostics} from '../../scripts/browser-network-diagnostics.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gotoPublicDocument, gotoPublicReady } from './public-page-ready.mjs';

const order = ['about.html','business.html','workplace.html','archive.html','partnership.html','library.html','resources.html'];
const hrefs = nav => [...nav.querySelectorAll(':scope > a')].map(a => a.getAttribute('href'));
const canonicalHref = href => {
  const relative = href.split('#')[0].replace(/^\//,'');
  return relative==='staff/' ? relative : relative.replace(/\.html$/,'')+'.html';
};

async function headerReady(page,url,diagnostics) {
  diagnostics.length=0;
  try {
  const response=await gotoPublicDocument(page,url);
  assert.equal(response.status(),new URL(url).pathname === '/404' ? 404 : 200,'header document');
  await page.waitForFunction(()=>document.documentElement.classList.contains('js-nav-ready') &&
    [...document.querySelectorAll('link[rel="stylesheet"]')].every(l=>l.sheet) &&
    [...document.querySelectorAll('.site-header img')].every(i=>i.complete&&i.naturalWidth>0));
  await page.evaluate(async()=>{await document.fonts.load('700 16px "Taejang UI"','서비스·상품');await document.fonts.ready;});
  assert.ok(await page.locator('.site-header').isVisible());
  } catch(error) {
    console.error('HEADER_ASSET_DIAGNOSTICS:'+url+'\n'+diagnostics.join('\n'));
    throw error;
  }
}

async function exerciseHomePageJumps(page) {
  const jumps = page.getByRole('navigation', { name: '페이지 이동' });
  const down = jumps.getByRole('link', { name: '맨 아래로' });
  const up = jumps.getByRole('link', { name: '맨 위로' });
  for (const link of [up, down]) {
    const box = await link.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, 'page jump has a touch-sized target');
  }
  await down.click();
  await page.waitForFunction(
    () => scrollY > 0 && Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight) <= 2,
    null,
    { polling: 100 }
  );
  const staff = page.locator('footer').getByRole('link', { name: '임직원', exact: true });
  assert.equal(await staff.count(), 1);
  assert.equal(canonicalHref(await staff.getAttribute('href')), 'staff/');
  await staff.click({ trial: true });
  await up.press('Enter');
  await page.waitForFunction(() => scrollY === 0, null, { polling: 100 });
}

// Real local + exact-head hosted gate. Public navigation only; no login submission,
// credentials, hosted mutations or employee data. Static checks alone cannot prove this.
export async function exercisePublicHeaders(browser, base, root, output) {
  const pages = [];
  for (const name of await fs.readdir(root)) {
    if (name.endsWith('.html') && (await fs.readFile(path.join(root,name),'utf8')).includes('class="desktop-nav"')) pages.push(name);
  }
  const generated = [];
  for (const dir of ['activities','workplace']) for (const name of await fs.readdir(path.join(root,dir))) {
    if (name.endsWith('.html')) generated.push(dir+'/'+name);
  }
  const results = [];
  const externalBodyImageWarnings = [];
  for (const width of [1440,390]) {
    const context = await newPhotoSafeContext(browser, {viewport:{width,height:1000},reducedMotion:'reduce'});
    const page = await context.newPage();
    const diagnostics=recordBrowserDiagnostics(page);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>{
      if(r.resourceType()==='image' && new URL(r.url()).origin!==new URL(base).origin)
        externalBodyImageWarnings.push({page:page.url(),url:r.url(),error:r.failure()?.errorText});
    });
    // Snapshot before site.js runs, not only the final DOM. Intercept the script
    // download without blocking CSS/fonts or the Preview toolbar.
    await page.route('**/assets/js/site.js',async route=>{
      await page.waitForFunction(()=>document.querySelectorAll('.desktop-nav,[data-mobile-nav]').length===2);
      await page.waitForFunction(()=>[...document.querySelectorAll('link[rel="stylesheet"]')].every(link=>link.sheet));
      await page.evaluate(()=>{
        const navs=[...document.querySelectorAll('.desktop-nav,[data-mobile-nav]')];
        window.__menuBeforeSite = {
          ready: document.documentElement.classList.contains('js-nav-ready'),
          visible: getComputedStyle(navs[1]).display !== 'none'
        };
        window.__headerBefore=navs.map(n=>[...n.children].map(a=>a.getAttribute('href')));
        window.__headerMutations=[];
        navs.forEach(n=>new MutationObserver(records=>window.__headerMutations.push(...records.map(r=>r.type))).observe(n,{childList:true,subtree:true,characterData:true}));
      });
      await route.continue();
    });
    // Playwright routing disables HTTP caching. Space hosted page visits so the
    // same Preview does not receive dozens of uncached page loads in a burst.
    const pacePreview = () => base.startsWith('https://')
      ? new Promise(resolve => setTimeout(resolve, 2500)) : Promise.resolve();
    for (const file of [...pages,...generated]) {
      await pacePreview();
      // This new gate measures shared headers, not the unrelated live archive
      // feed. Keep the existing whole-landing readiness gate unchanged below.
      const route=file==='index.html' ? '/' : '/'+file.replace(/\.html$/, '');
      await headerReady(page,base+route,diagnostics);
      const first = await page.evaluate(()=>window.__headerBefore);
      assert.deepEqual(await page.evaluate(()=>window.__menuBeforeSite),
        {ready:true,visible:false},file+': menu is closed before later site.js enhancement, without a first-paint flash');
      assert.deepEqual(first.map(links=>links.map(canonicalHref)),[order,order],file+': first authored order on both surfaces, including Netlify pretty URLs');
      assert.ok(first.every(links => links.includes('/partnership')), file + ': authored contact links open the page top');
      for (const selector of ['.desktop-nav','[data-mobile-nav]']) assert.deepEqual((await page.locator(selector).evaluate(hrefs)).map(canonicalHref),order,file+': runtime order');
      await page.waitForTimeout(120);
      assert.deepEqual(await page.evaluate(()=>window.__headerMutations),[],file+': no runtime header insertion/removal/reorder');
      if(width===390) {
        await page.locator('[data-menu-button]').click();
        const metrics=await page.locator('[data-mobile-nav]').evaluate(nav=>({
          links:[...nav.children].map(a=>({h:a.getBoundingClientRect().height,left:a.getBoundingClientRect().left})),
          app:nav.querySelector('.resources-nav').innerText,
          border:getComputedStyle(nav.querySelector('.resources-nav')).borderLeftWidth,
          indent:getComputedStyle(nav.querySelector('.resources-nav')).paddingLeft,
          contact:getComputedStyle(nav.querySelector('a[href="/partnership"]')).backgroundColor
        }));
        assert.ok(metrics.links.every(l=>l.h>=44),file+': mobile touch areas');
        assert.equal(metrics.links.at(-1).left,metrics.links.at(-2).left);
        assert.equal(metrics.border,'0px');assert.equal(metrics.indent,'0px');
        assert.equal(await page.locator('[data-mobile-nav] a[href="/partnership"]').count(),1);
        assert.equal(metrics.app,'서비스·상품');
        assert.equal(metrics.contact,'rgba(0, 0, 0, 0)',file+': contact is a normal navigation link');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('[data-mobile-nav]').isVisible(),false,file+': Escape closes menu');
        assert.equal(await page.locator('[data-menu-button]').getAttribute('aria-expanded'),'false');
      } else {
        const header=await page.locator('.header-inner').evaluate(el=>({height:el.getBoundingClientRect().height,links:[...el.querySelectorAll('nav>a')].map(a=>({top:a.getBoundingClientRect().top,bottom:a.getBoundingClientRect().bottom,left:a.getBoundingClientRect().left,right:a.getBoundingClientRect().right}))}));
        assert.equal(header.height,80,file+': desktop header height');
        assert.ok(header.links.every((b,i)=>!i||b.left>=header.links[i-1].right),file+': no overlap');
        assert.ok(header.links.every(b=>Math.abs((b.top+b.bottom)-(header.links[0].top+header.links[0].bottom))<4),file+': single row');
      }
      results.push({file,width,firstPaintOrder:true,noRuntimeReorder:true});
    }
    // First-paint sampling is complete. Follow the real menu across pages and
    // verify each actual navigation response without reloading the homepage.
    await page.unroute('**/assets/js/site.js');
    const home = new URL('/', base);
    // Hide Netlify's review drawer so the real bottom controls can be clicked.
    if (base.startsWith('https://')) home.searchParams.set('ntl-drawer-state', 'hidden');
    await gotoPublicReady(page, home.href, output);
    await exerciseHomePageJumps(page);
    for (const target of order) {
      await pacePreview();
      if(width===390)await page.locator('[data-menu-button]').click();
      const selector=width===390?'[data-mobile-nav]':'.desktop-nav';
      const [response]=await Promise.all([
        page.waitForNavigation({waitUntil:'load'}),
        page.locator(selector+' > a').nth(order.indexOf(target)).click()
      ]);
      const pathname=new URL(page.url()).pathname;
      assert.ok(pathname==='/'+target || pathname==='/'+target.replace(/\.html$/,''), target+': correct destination');
      assert.equal(response?.status(),200,target+': destination HTTP200');
    }
    const footerLogin = page.locator('footer').getByRole('link', { name: '임직원', exact: true });
    const [loginResponse] = await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      footerLogin.click()
    ]);
    assert.equal(loginResponse?.status(), 200, 'footer login destination');
    assert.match(new URL(page.url()).pathname, /^\/staff\/?$/, 'footer opens the staff login');
    assert.equal(await page.locator('#login-title').textContent(), '임직원 로그인');
    // Actual menu under enlarged text, including utility subtitles and scroll reachability.
    await gotoPublicReady(page,base+'/',output);
    if(width===390){
      await page.locator('[data-menu-button]').click();
      await page.locator('.site-header .brand').click();
      await page.waitForURL(url=>/^\/(?:index(?:\.html)?)?$/.test(url.pathname));
      await page.waitForFunction(()=>document.documentElement.classList.contains('js-nav-ready'));
      assert.equal(await page.locator('[data-mobile-nav]').isVisible(),false,'logo navigates home without opening the menu');
      await page.locator('[data-menu-button]').click();
      await page.setViewportSize({width:1440,height:1000});
      await page.waitForFunction(()=>!document.body.classList.contains('nav-open'));
      await page.setViewportSize({width:390,height:1000});
      assert.equal(await page.locator('[data-mobile-nav]').isVisible(),false,'resize resets open state and scroll lock');
      await page.locator('[data-menu-button]').click();
      await page.screenshot({path:path.join(output,'header-mobile-390.png')});
      await page.addStyleTag({content:'.mobile-nav a{font-size:200%!important}'});
      const app=page.locator('.mobile-nav .resources-nav');
      await app.scrollIntoViewIfNeeded();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok((await app.boundingBox()).height>=44);
      await page.screenshot({path:path.join(output,'header-mobile-text200.png')});
    } else await page.screenshot({path:path.join(output,'header-pc-1440.png')});
    assert.deepEqual(errors,[],width+': no product script errors');
    await context.close();
  }
  for(const width of[1440,390]){
    const context=await newPhotoSafeContext(browser, {viewport:{width,height:900},javaScriptEnabled:false,reducedMotion:'reduce'});
    const page=await context.newPage();await page.goto(base+'/index.html');
    for(const selector of['.desktop-nav','[data-mobile-nav]'])assert.deepEqual((await page.locator(selector).evaluate(hrefs)).map(canonicalHref),order,'no-JS authored order including pretty URLs');
    assert.ok(await page.locator(width===390?'[data-mobile-nav]':'.desktop-nav').isVisible(),'no-JS navigation remains visible');
    if(width===390)assert.equal(await page.locator('[data-menu-button]').isVisible(),false,'no-JS fallback has no inactive toggle');
    await exerciseHomePageJumps(page);
    await context.close();
  }
  // The resource hub is authored HTML: pending materials are not dead links,
  // and the available card makes the round trip without a runtime data fetch.
  for (const javaScriptEnabled of [true, false]) for (const width of [1440, 390, 320]) {
    const context = await newPhotoSafeContext(browser, {viewport:{width,height:900},javaScriptEnabled,reducedMotion:'reduce'});
    const page = await context.newPage();
    await page.goto(base+'/resources.html');
    await page.waitForFunction(()=>[...document.querySelectorAll('link[rel="stylesheet"]')].every(link=>link.sheet));
    assert.equal(await page.locator('h1').innerText(),'서비스·상품');
    assert.equal(await page.locator('.resource-card').count(),5);
    const minhwaCard = page.locator('.resource-card--link[aria-labelledby~="resource-minhwa-title"]');
    assert.equal(await minhwaCard.count(),1,'the catalog introduces the Minhwa hub');
    assert.equal(await minhwaCard.locator('.resource-status').innerText(),'초급반 상시 모집');
    assert.equal(await minhwaCard.locator('h3').innerText(),'태장 민화');
    assert.equal(canonicalHref(await minhwaCard.getAttribute('href')),'minhwa-gallery.html');
    assert.equal(await page.getByText('회사소개서', { exact: false }).count(), 0, 'only approved materials are listed');
    assert.equal(await page.locator('.resource-card--pending').count(),0);
    assert.equal(await page.locator('#resource-salt-title').innerText(),'뉴질랜드 천일염');
    assert.equal(await page.getByText('태장 업무수첩', {exact:true}).count(),1);
    assert.equal(await page.locator('.resource-card--pending a, .resource-card--pending button, .resource-card--pending [tabindex]').count(),0,'unpublished cards are not interactive');
    assert.equal(await page.locator('a[href="#"]').count(), 0);
    assert.deepEqual(await page.locator('main a[download]').evaluateAll(links => links.map(a => a.getAttribute('href'))),
      ['/assets/downloads/taejang-classes.pdf', '/assets/downloads/taejang-print.pdf']);
    if (javaScriptEnabled) {
      const catalog = page.locator('.catalog');
      assert.equal(await catalog.locator('.course-card').count(), 4);
      for (const [name, id] of [['테라리움 원데이','forest'],['민화 원데이','flower'],['테라리움 정규반','series'],['민화 정규반','art']])
        assert.equal(await catalog.getByRole('link', {name, exact:true}).getAttribute('href'), '/products/'+id, 'the card leads to the class page');
      await catalog.getByRole('link', {name:'테라리움 원데이 바로 신청'}).click();
      const dialog = catalog.getByRole('dialog');
      await dialog.waitFor();
      await dialog.getByLabel('인원').fill('2');
      assert.match(await dialog.locator('.total').innerText(), /146,000원/);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '테라리움 원데이 바로 신청', 'focus returns to the opener');
      await catalog.getByRole('link', {name:'기업·기관 상담'}).click();
      await catalog.getByRole('link', {name:/규격·견적 신청/}).click();
      await dialog.getByRole('heading', {name:'뉴질랜드 천일염',exact:true}).waitFor({state:'visible'});
      await dialog.getByRole('button', {name:'닫기'}).click();
      await catalog.getByRole('link', {name:'클래스', exact:true}).click();
      await catalog.locator('.course-card').first().click({position:{x:40,y:80}});
      await page.waitForURL(url => url.pathname.startsWith('/products/forest'));
      assert.equal(await page.locator('h1').innerText(), '테라리움 원데이 클래스');
      const apply = page.locator('a[data-inquiry]:visible').first();
      await apply.click();
      await page.getByRole('dialog').getByLabel('인원').fill('2');
      assert.match(await page.getByRole('dialog').locator('.total').innerText(), /146,000원/);
      assert.ok(new URL(page.url()).pathname.startsWith('/products/forest'), 'the form opens without leaving the class page');
      // Nothing leaves this machine: the POST is answered here and its payload inspected.
      const sent = [];
      await page.route('**/thanks', route => { sent.push(new URLSearchParams(route.request().postData())); return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:'<h1>받음</h1>'}); });
      const applied = page.getByRole('dialog');
      await applied.getByRole('button', {name:'수강 신청 보내기'}).click();
      assert.match(await applied.getByRole('alert').innerText(), /신청하시는 분, 연락처, 개인정보 동의/);
      assert.equal(sent.length, 0, 'an incomplete form is not sent');
      assert.deepEqual(await applied.locator('a[href^="tel:"]').evaluateAll(links => links.map(a => a.getAttribute('href'))), ['tel:01040153567','tel:0552223777']);
      await applied.getByLabel('신청하시는 분').fill('시험');
      await applied.getByLabel('연락처').fill('010-0000-0000');
      await applied.getByRole('checkbox').check();
      await applied.getByRole('button', {name:'수강 신청 보내기'}).click();
      await page.getByRole('heading', {name:'받음'}).waitFor();
      assert.equal(sent.length, 1);
      for (const [key, value] of Object.entries({'form-name':'taejang-product-apply',product:'테라리움 원데이',quantity:'2',name:'시험',contact:'010-0000-0000',email:'','privacy-consent':'동의함'}))
        assert.equal(sent[0].get(key), value, 'submitted ' + key);
      await page.unroute('**/thanks');
      await page.goBack();
      await page.locator('a[data-inquiry]:visible').first().click();
      await page.getByRole('dialog').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.ok(await apply.evaluate(el => el === document.activeElement));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'class page fits viewport');
      await page.goto(base+'/resources.html');
    }
    await page.locator('footer').getByRole('link', {name:'자료실', exact:true}).click();
    assert.equal(await page.locator('h1').innerText(), '자료실');
    assert.equal(await page.getByText('회사소개서', {exact:false}).count(), 0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(await page.locator('a[download]').evaluateAll(links => links.map(a => a.download)),
      ['태장_공동출자_참여_상담_신청서.hwp', '태장_공동출자_참여_상담_신청서.docx', '태장_공동출자_참여_상담_신청서.pdf', '태장_방문상담_요청서.docx']);
    for (const link of await page.locator('a[download]').all()) {
      const downloaded = page.waitForEvent('download');
      await link.click();
      const file = await downloaded;
      assert.equal(file.suggestedFilename(), await link.getAttribute('download'));
      const contents = await fs.readFile(await file.path());
      const source = await fs.readFile(path.join(root, new URL(await link.getAttribute('href'), page.url()).pathname));
      assert.ok(contents.equals(source), 'downloaded document matches the build');
    }
    await page.getByRole('link', {name:'온라인으로 신청'}).click();
    const visitType = page.locator('input[name="inquiry-type"][value="일반 문의"]');
    await visitType.waitFor({state: 'attached'});
    if (javaScriptEnabled) await page.waitForFunction(() => document.querySelector('input[name="inquiry-type"][value="일반 문의"]').checked);
    else await page.locator('label.inquiry-option').filter({ has: visitType }).click();
    assert.equal(await visitType.isChecked(), true);
    await page.locator('#inquiry').getByRole('link', {name:/자료실/}).click();
    assert.equal(await page.locator('h1').innerText(), '자료실');
    await page.goto(base+'/resources.html');
    assert.equal(await page.locator('.desktop-nav .resources-nav').getAttribute('aria-current'),'page');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'resource cards fit viewport');
    assert.equal(await page.locator('.resources-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),width >= 1040 ? 3 : width >= 700 ? 2 : 1);
    const actions = page.locator('.resource-action');
    assert.equal(await actions.count(), 5);
    assert.ok(await actions.evaluateAll(items => items.every(item => {
      const style = getComputedStyle(item);
      return item.getBoundingClientRect().height >= 48 && style.borderRadius === '8px';
    })), 'consistent rounded actions and sufficient touch height');
    const images = page.locator('.resource-media img');
    assert.equal(await images.count(), 3);
    assert.ok(await images.evaluateAll(items => items.every(image => image.complete && image.naturalWidth > 0)), 'real resource images loaded');
    const card=page.locator('.resource-card--link[aria-labelledby~="resource-staff-title"]');
    await card.focus();
    assert.equal(await card.evaluate(el=>document.activeElement===el),true);
    assert.ok(await card.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'), 'keyboard focus visibly outlines the full card');
    if(javaScriptEnabled) await page.screenshot({path:path.join(output,'resources-'+width+'.png'),fullPage:true});
    await page.keyboard.press('Enter');
    await page.waitForURL(url=>/\/employee-app(?:\.html)?$/.test(url.pathname));
    await page.locator('.resources-breadcrumb a').click();
    await page.waitForURL(url=>/\/resources(?:\.html)?$/.test(url.pathname));
    const saltCard=page.locator('.resource-card--link[aria-labelledby~="resource-salt-title"]');
    assert.equal(await saltCard.locator('.resource-status').innerText(),'판매 중');
    const worklogCard=page.locator('.resource-card--link[aria-labelledby~="resource-worklog-title"]');
    assert.equal(await worklogCard.locator('.resource-status').innerText(),'비공개 테스트 중');
    assert.equal(canonicalHref(await worklogCard.getAttribute('href')),'worklog.html');
    await worklogCard.press('Enter');
    await page.waitForURL(url=>/\/worklog(?:\.html)?$/.test(url.pathname));
    assert.equal(await page.locator('h1').innerText(),'해야 할 일,\n말로 남기세요.');
    assert.ok(await page.locator('.wl-voice-art').evaluate(img=>img.complete && img.naturalWidth>0));
    if(javaScriptEnabled){
      await page.locator('[data-home-inquiry-open]').press('Enter');
      assert.ok(await page.locator('#home-inquiry-dialog').evaluate(el=>el.matches(':modal')));
      assert.equal(await page.locator('.wl-test-steps section').count(),3);
      await page.locator('#worklog-google-email').fill('example@gmail.com');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#home-inquiry-dialog').isVisible(),false);
      assert.ok(await page.locator('[data-home-inquiry-open]').evaluate(el=>el===document.activeElement));
      await page.locator('[data-home-inquiry-open]').press('Enter');
      assert.equal(await page.locator('#worklog-google-email').inputValue(),'example@gmail.com');
      await page.locator('[data-home-inquiry-close]').click();
    }else{assert.ok(await page.locator('#home-inquiry-dialog').isVisible());}
    await page.goBack();
    await page.waitForURL(url=>/\/resources(?:\.html)?$/.test(url.pathname));
    assert.equal(await page.locator('.resource-card--link[aria-labelledby~="resource-terrarium-title"]').count(),1);
    await saltCard.focus();
    assert.equal(await saltCard.evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('Enter');
    await page.waitForURL(url=>/\/new-zealand-salt(?:\.html)?$/.test(url.pathname));
    assert.equal((await page.request.get(page.url())).status(),200,'salt landing responds');
    const inquiry=page.locator('.salt-sticky');
    const inquiryAction=await inquiry.isVisible() ? inquiry : page.locator('.salt-hero a[href="#salt-contact"]');
    // Local pointer coverage is retained. Netlify's review-only drawer can
    // overlap the mobile CTA, so hosted QA verifies native keyboard activation.
    if(process.env.EMPLOYEE_APP_QA_REQUIRE_HOSTED==='1') await inquiryAction.press('Enter');
    else await inquiryAction.click();
    await page.waitForURL(url=>url.hash==='#salt-contact');
    assert.ok(await page.locator('#salt-contact').isVisible(),'product inquiry is reachable without submitting personal data');
    await page.goBack();
    await page.goBack();
    await page.waitForURL(url=>/\/resources(?:\.html)?$/.test(url.pathname));
    assert.equal(await page.locator('.resource-card').count(),5,'Back preserves hub cards');
    await context.close();
  }
  // Network failure boundaries: later enhancements cannot disable the menu;
  // The head controller is inlined at build time and must not depend on a
  // network request. JavaScript-disabled fallback is checked above.
  for (const failed of ['site.js','public-navigation.js']) {
    const context=await newPhotoSafeContext(browser, {viewport:{width:390,height:1000}});
    let requests=0;
    await context.route('**/assets/js/'+failed,route=>{requests++;return route.abort();});
    const page=await context.newPage();
    await page.goto(base+'/about.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>[...document.querySelectorAll('link[rel="stylesheet"]')].every(link=>link.sheet));
    if(failed==='public-navigation.js')assert.equal(requests,0,'published header requires no controller download');
    assert.equal(await page.locator('[data-mobile-nav]').isVisible(),false);
    await page.locator('[data-menu-button]').click();
    assert.equal(await page.locator('[data-mobile-nav]').isVisible(),true,failed+': core navigation remains usable');
    await context.close();
  }
  await fs.writeFile(path.join(output,'public-header-results.json'),JSON.stringify({scope:'shared header only; whole-landing checks run separately',results,clickRoutes:order,credentialsSubmitted:false,externalBodyImageWarnings},null,2));
  console.log('PASS public headers: '+results.length+' real pages, first paint/order/stability, all menu clicks, mobile text zoom');
}
