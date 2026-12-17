import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { newPhotoSafeContext } from './helpers/photo-safe-browser.mjs';

const root = path.resolve('dist');
const output = path.resolve(process.env.MINHWA_QA_OUTPUT || 'minhwa-qa/local');
await fs.mkdir(output, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const resource = pathname.endsWith('/') ? pathname + 'index.html'
      : path.extname(pathname) ? pathname : pathname + '.html';
    const target = path.resolve(root, '.' + resource);
    if (!target.startsWith(root + path.sep)) throw new Error('Invalid path');
    res.setHeader('Content-Type', types[path.extname(target)] || 'application/octet-stream');
    res.end(await fs.readFile(target));
  } catch { res.statusCode = 404; res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = (process.env.MINHWA_QA_BASE || 'http://127.0.0.1:' + server.address().port).replace(/\/$/, '');
const results = [];
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
  for (const [width, javaScriptEnabled] of [[1440,true],[1001,true],[768,true],[390,true],[320,true],[1440,false],[390,false]]) {
    const context = await newPhotoSafeContext(browser, { viewport: { width, height: 960 }, javaScriptEnabled, reducedMotion: 'reduce' });
    // Explicit fallback scenario, not a claim that blocked Google Fonts loaded.
    // Normal JS-on viewports below continue to fetch and render the real fonts.
    if (!javaScriptEnabled) await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort('blockedbyclient'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(base + '/minhwa-gallery.html', { waitUntil: 'load', timeout: 90000 });
    assert.equal(response.status(), 200);
    try {
      await page.waitForFunction(allowFontFallback => [...document.querySelectorAll('link[rel="stylesheet"]')]
        .filter(link => !allowFontFallback || new URL(link.href).origin === location.origin)
        .every(link => link.sheet), !javaScriptEnabled, { polling: 100, timeout: 30000 });
    } catch (error) {
      await fs.writeFile(path.join(output, `css-failure-${width}-${javaScriptEnabled}.json`), JSON.stringify(await page.locator('link[rel="stylesheet"]').evaluateAll(links => links.map(link => ({ href: link.href, loaded: !!link.sheet }))), null, 2));
      throw error;
    }
    await page.evaluate(() => document.fonts.ready);
    for (const image of await page.locator('main img').all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(img => new Promise((resolve, reject) => {
        if (img.complete) return img.naturalWidth > 0 ? resolve() : reject(new Error('Broken image: ' + img.src));
        const timer = setTimeout(() => reject(new Error('Image load timeout: ' + img.src)), 20000);
        img.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
        img.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Image failed: ' + img.src)); }, { once: true });
      }));
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, `minhwa-${width}-${javaScriptEnabled ? 'js' : 'nojs'}-full.png`), fullPage: true });
    await page.screenshot({ path: path.join(output, `minhwa-${width}-${javaScriptEnabled ? 'js' : 'nojs'}-top.png`) });
    const metrics = await page.evaluate(() => ({
      viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      clipped: [...document.querySelectorAll('main h1,main h2,main h3,main p,main a')]
        .filter(el => el.clientWidth > 0 && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 2)
        .map(el => ({ selector: el.className, text: el.textContent.slice(0, 60), width: el.clientWidth, content: el.scrollWidth })),
      images: [...document.querySelectorAll('main img')].map(img => ({ src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 })),
      ids: [...document.querySelectorAll('[id]')].map(el => el.id)
    }));
    await fs.writeFile(path.join(output, `metrics-${width}-${javaScriptEnabled}.json`), JSON.stringify(metrics, null, 2));
    assert.ok(metrics.scrollWidth <= metrics.viewport + 1, 'Horizontal overflow: ' + JSON.stringify(metrics));
    assert.deepEqual(metrics.clipped, [], 'Text must not clip: ' + JSON.stringify(metrics.clipped));
    assert.ok(metrics.images.every(img => img.loaded));
    assert.equal(new Set(metrics.ids).size, metrics.ids.length);
    assert.equal(await page.locator('h1').innerText(), '태장 민화');
    const hero = page.locator('.mh-hero');
    if (width <= 860) {
      const copyBounds = await hero.locator('.mh-hero-copy').boundingBox();
      const photoBounds = await hero.locator('.mh-hero-image').boundingBox();
      assert.ok(copyBounds.y + copyBounds.height <= photoBounds.y + 1, 'Hero title and actions appear above the photo on mobile');
    }
    await hero.getByRole('link', { name: '작품 둘러보기', exact: true }).click();
    await page.waitForURL(url => url.hash === '#mh-gallery');
    const gallery = page.locator('#mh-gallery');
    assert.ok(await gallery.locator('.mh-exhibition-view img').isVisible());
    const artworkImages = gallery.locator('.mh-artwork-grid img');
    assert.equal(await artworkImages.count(), 10);
    for (const image of await artworkImages.all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(img => img.decode());
      const artwork = await image.evaluate(element => ({
        width: element.naturalWidth,
        height: element.naturalHeight,
        fit: getComputedStyle(element).objectFit
      }));
      assert.equal(artwork.fit, 'contain');
      assert.ok(artwork.width > 0 && artwork.height > 0);
      const original = await image.evaluate(async element => {
        const full = new Image();
        full.src = element.closest('a').href;
        await full.decode();
        return [full.naturalWidth, full.naturalHeight];
      });
      assert.deepEqual(original, [artwork.width, artwork.height]);
    }
    assert.equal(await gallery.locator('.mh-artwork-grid').evaluate(grid =>
      getComputedStyle(grid).gridTemplateColumns.split(' ').length
    ), width <= 640 ? 1 : 2);
    const artworkLink = gallery.getByRole('link', { name: '까치와 호랑이 크게 보기', exact: true });
    await artworkLink.press('Enter');
    await page.waitForURL(url => url.pathname.endsWith('/minhwa-work-01.webp'));
    await page.goBack();
    for (const id of ['mh-artist','mh-gallery','mh-programs','mh-goods']) {
      const link = page.locator(`.mh-paths a[href="#${id}"]`);
      await link.focus(); await link.press('Enter');
      await page.waitForURL(url => url.hash === '#' + id);
      assert.ok(await page.locator('#' + id).isVisible());
    }
    if (width <= 1000) {
      if (javaScriptEnabled) {
        await page.locator('[data-menu-button]').click();
        assert.equal(await page.locator('[data-menu-button]').getAttribute('aria-expanded'), 'true');
        assert.ok(await page.locator('[data-mobile-nav]').isVisible());
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('[data-menu-button]').getAttribute('aria-expanded'), 'false');
      } else {
        assert.ok(await page.locator('[data-mobile-nav]').isVisible(), 'Static mobile links survive no JS');
      }
    }
    // Netlify may rewrite authored .html hrefs to pretty paths. Check the exact
    // destination and use the accessible link instead of a raw-href selector.
    const storyLink = page.locator('#mh-story').getByRole('link', { name: '태장 민화의 시작 이야기', exact: true });
    assert.match(new URL(await storyLink.getAttribute('href'), page.url()).pathname, /^\/why-minhwa(?:\.html)?$/);
    const storyResponse = page.waitForResponse(response => response.request().isNavigationRequest() && /\/why-minhwa(?:\.html)?$/.test(new URL(response.url()).pathname) && response.status() === 200);
    await storyLink.focus(); await storyLink.press('Enter');
    await page.waitForURL(url => /\/why-minhwa(?:\.html)?$/.test(url.pathname));
    assert.equal((await storyResponse).status(), 200);
    await page.goBack();
    assert.match(new URL(page.url()).pathname, /\/minhwa-gallery(?:\.html)?$/);
    const contactLink = page.getByRole('link', { name: '작가 협업 문의', exact: true });
    const dialog = page.locator('#home-inquiry-dialog');
    const form = dialog.locator('form[name="taejang-minhwa-inquiry"]');
    assert.equal(await dialog.isVisible(), !javaScriptEnabled);
    await contactLink.press('Enter');
    assert.ok(await form.isVisible());
    assert.equal(await form.evaluate(element => element.checkValidity()), false);
    if (javaScriptEnabled) {
      assert.equal(await dialog.evaluate(element => element.matches(':modal')), true);
      assert.notEqual(new URL(page.url()).hash, '#mh-contact');
      const message = form.locator('textarea');
      await message.fill('민화 문의 팝업 검수');
      await message.press('Escape');
      assert.equal(await dialog.isVisible(), false);
      assert.equal(await contactLink.evaluate(element => document.activeElement === element), true);
      await page.getByRole('link', { name: '민화 문의하기', exact: true }).click();
      assert.equal(await message.inputValue(), '민화 문의 팝업 검수');
      await dialog.getByRole('button', { name: '문의창 닫기' }).click();
      for (const name of ['민화 문의', '기업 맞춤 민화 문의', '기관·단체 출강 문의', '굿즈·주문제작 문의', '초급반 신청 문의']) {
        const trigger = page.getByRole('link', { name, exact: true });
        await trigger.click();
        assert.equal(await dialog.evaluate(element => element.matches(':modal')), true);
        const topic = form.getByRole('combobox', { name:'문의 종류' });
        const session = form.locator('[name="preferred-session"]');
        if (name === '초급반 신청 문의') {
          assert.equal(await topic.inputValue(), '초급반');
          assert.deepEqual((await session.locator('option').allTextContents()).slice(1), ['수요일 오전 9~12시','수요일 오후 1~4시','금요일 오전 9~12시','금요일 오후 1~4시']);
          await session.selectOption({ label:'금요일 오후 1~4시' });
          assert.equal(await form.evaluate(f=>new FormData(f).get('preferred-session')), '금요일 오후 1~4시');
          await topic.selectOption('굿즈·주문제작');
          assert.equal(await session.isVisible(), false);
          assert.equal(await form.evaluate(f=>new FormData(f).has('preferred-session')), false);
        } else {
          assert.equal(await session.isVisible(), false);
        }
        await page.keyboard.press('Escape');
        assert.equal(await dialog.isVisible(), false);
        assert.equal(await trigger.evaluate(element => document.activeElement === element), true);
      }
    } else {
      await page.waitForURL(url => url.hash === '#mh-contact');
    }

    await page.goto(base + '/terrarium.html', { waitUntil: 'domcontentloaded' });
    const works = page.locator('.th-work summary');
    const viewer = page.locator('#th-viewer:modal');
    for (const n of [0, 1]) {
      const work = works.nth(n);
      await work.locator('img').click();
      if (!javaScriptEnabled) {
        assert.ok(await page.locator('.th-work-original a').nth(n).isVisible());
        continue;
      }
      await viewer.waitFor();
      assert.equal(await page.locator('.th-work[open]').count(), 0);
      assert.equal(await viewer.locator('h2').textContent(), await work.locator('.th-work-title').textContent());
      const photo = viewer.locator('.th-viewer-stage img');
      assert.equal(await photo.evaluate(img => img.src), await work.locator('img').evaluate(img => img.src));
      await viewer.getByLabel('다음 사진').click();
      assert.equal(await viewer.locator('.th-viewer-strip button').nth(1).getAttribute('aria-current'), 'true');
      if (n === 0) await page.keyboard.press('Escape');
      else await viewer.getByLabel('사진 닫기').click();
      await page.waitForFunction(() => document.activeElement.matches('.th-work summary'));
      assert.ok(await work.evaluate(el => el === document.activeElement));
    }
    await page.getByRole('link', { name:'DIY 키트 문의', exact:true }).click();
    const kitForm = page.locator('form[name="taejang-terrarium-inquiry"]');
    assert.ok(await kitForm.isVisible());
    const kitTopic = kitForm.getByRole('combobox', { name:'문의 종류' });
    if (javaScriptEnabled) {
      assert.equal(await kitTopic.inputValue(), 'DIY 키트');
      await page.keyboard.press('Escape');
      await page.getByRole('link', { name:'체험·클래스 문의', exact:true }).click();
      assert.equal(await kitTopic.inputValue(), '원데이·정규 클래스');
      await page.keyboard.press('Escape');
    } else {
      await kitTopic.selectOption('DIY 키트');
      assert.equal(await kitTopic.inputValue(), 'DIY 키트');
    }
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const homeCard = page.locator('#business .business-card-link').filter({
      has: page.getByRole('heading', { name: '태장 민화', exact: true })
    });
    await homeCard.press('Enter');
    await page.waitForURL(url => /\/minhwa-gallery(?:\.html)?$/.test(url.pathname));

    await page.goto(base + '/resources.html', { waitUntil: 'load' });
    const card = page.locator('[aria-labelledby~="resource-minhwa-title"]');
    assert.equal(await card.locator('.resource-status').innerText(), '초급반 상시 모집');
    const galleryResponse = page.waitForResponse(response => response.request().isNavigationRequest() && /\/minhwa-gallery(?:\.html)?$/.test(new URL(response.url()).pathname) && response.status() === 200);
    await card.focus(); await card.press('Enter');
    await page.waitForURL(url => /\/minhwa-gallery(?:\.html)?$/.test(url.pathname));
    assert.equal((await galleryResponse).status(), 200);
    assert.deepEqual(errors, [], 'Uncaught page errors');
    results.push({ width, javaScriptEnabled, externalFontFallback: !javaScriptEnabled, overflow: false, clipped: false, images: metrics.images.length, navigation: 'pass', formsSubmitted: false });
    await context.close();
  }
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ base, results, writes: false }, null, 2));
  console.log('PASS minhwa visual QA: ' + JSON.stringify({ base, results }));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
