import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { newPhotoSafeContext } from './helpers/photo-safe-browser.mjs';

const root = path.resolve(process.env.TAEJANG_PUBLISH_DIR || 'dist');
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
const works = JSON.parse(await fs.readFile('scripts/data/minhwa-works.json', 'utf8'));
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
    if (process.env.MINHWA_QA_BASE && new URL(base).hostname.endsWith('.netlify.app')) {
      assert.match(response.headers()['x-robots-tag'] || '', /noindex/i);
      assert.match(await page.locator('meta[name="robots"]').getAttribute('content'), /noindex/);
    }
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
    assert.equal(await page.locator('h1').innerText(), '미담 서정희의 민화 작업실');
    const hero = page.locator('.mh-hero');
    if (width <= 860) {
      const copyBounds = await hero.locator('.mh-hero-copy').boundingBox();
      const photoBounds = await hero.locator('.mh-hero-image').boundingBox();
      assert.ok(copyBounds.y + copyBounds.height <= photoBounds.y + 1, 'Hero title and actions appear above the photo on mobile');
    }
    const intro = page.locator('.mh-artist-intro');
    assert.equal(await intro.isVisible(), width <= 860);
    if (width <= 860) {
      assert.ok((await intro.boundingBox()).y < (await page.locator('#mh-gallery').boundingBox()).y);
    }
    await hero.getByRole('link', { name: '작품 보기', exact: true }).click();
    await page.waitForURL(url => url.hash === '#mh-gallery');
    const gallery = page.locator('#mh-gallery');
    const artworkImages = gallery.locator('.mh-artwork-grid img');
    assert.equal(await artworkImages.count(), works.length);
    for (const img of await artworkImages.all()) {
      assert.ok(await img.evaluate(el => el.complete && el.naturalWidth > 0 && getComputedStyle(el).objectFit === 'contain'));
    }
    assert.equal(await gallery.locator('.mh-artwork-grid').evaluate(grid =>
      getComputedStyle(grid).gridTemplateColumns.split(' ').length
    ), width <= 640 ? 1 : 2);
    await gallery.locator('.mh-image-link').first().press('Enter');
    await page.waitForURL(url => url.pathname.endsWith('/' + works[0].id + '.webp'));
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
    const contactLink = page.locator('#mh-artist').getByRole('link', { name: '전시·작가 초청 문의', exact: true });
    const dialog = page.locator('#home-inquiry-dialog');
    const form = dialog.locator('form[name="taejang-minhwa-inquiry"]');
    assert.equal(await dialog.isVisible(), !javaScriptEnabled);
    await contactLink.press('Enter');
    assert.ok(await form.isVisible());
    assert.equal(await form.evaluate(element => element.checkValidity()), false);
    if (javaScriptEnabled) {
      assert.equal(await form.locator('[name="inquiry-topic"]').inputValue(), '전시·작가 초청');
      assert.equal(await dialog.evaluate(element => element.matches(':modal')), true);
      assert.notEqual(new URL(page.url()).hash, '#mh-contact');
      const message = form.locator('textarea');
      await message.fill('민화 문의 팝업 검수');
      await message.press('Escape');
      assert.equal(await dialog.isVisible(), false);
      assert.equal(await contactLink.evaluate(element => document.activeElement === element), true);
      await page.getByRole('link', { name: '민화 간편 문의', exact: true }).click();
      assert.equal(await message.inputValue(), '민화 문의 팝업 검수');
      await dialog.getByRole('button', { name: '문의창 닫기' }).click();
      const topic = form.locator('[name="inquiry-topic"]');
      const values = () => form.evaluate(f => Object.fromEntries(new FormData(f)));
      const qrWork = works[1];
      await page.goto(base + '/minhwa-gallery.html?from=전시회&work=' + qrWork.id + '#mh-contact');
      assert.ok(await form.isVisible());
      assert.equal(await topic.inputValue(), '원화 구매');
      assert.equal((await values()).artwork, qrWork.title);
      assert.equal((await values())['exhibition-source'], '전시회');
      await topic.selectOption('전시·작가 초청');
      assert.equal((await values()).artwork, qrWork.title);
      await page.keyboard.press('Escape');
      const selectedWork = works.at(-1);
      await page.locator('#' + selectedWork.id + ' [data-home-inquiry-open]').click();
      assert.equal((await values()).artwork, selectedWork.title);
      const organization = form.locator('[name="organization"]');
      const reply = form.locator('[name="contact"]');
      await form.locator('[name="purpose"]').selectOption('전시');
      await form.locator('[name="privacy-consent"]').check();
      const valid = () => form.evaluate(f => f.checkValidity());
      assert.equal(await valid(), false);
      await reply.fill('010-0000-0000');
      assert.equal(await valid(), true);
      assert.equal((await values()).email, '');
      await topic.selectOption('원화 기간 대여');
      assert.equal(await valid(), true);
      await topic.selectOption('기업 맞춤 민화');
      assert.equal(await valid(), false);
      await organization.fill('견적 검수');
      assert.equal(await valid(), true);
      await reply.fill('sample@example.org');
      assert.equal(await valid(), true);
      assert.equal((await values()).email, 'sample@example.org');
      await reply.fill('연락처 미입력');
      assert.equal(await valid(), false);
      for (const option of await topic.locator('option').allTextContents()) {
        if (option === '무엇이 궁금하신가요?') continue;
        await topic.selectOption({ label: option });
        assert.equal((await values()).artwork, selectedWork.title);
      }
      await topic.selectOption('보석함·부채 주문');
      assert.equal((await values()).organization, undefined);
      await form.locator('[name="gift-item"]').selectOption('둘 다');
      await form.locator('[name="quantity"]').fill('30');
      assert.equal((await values()).quantity, '30');
      await topic.selectOption('초급반');
      assert.equal((await values()).quantity, undefined);
      await form.locator('[name="preferred-session"]').selectOption('금요일 오후 1~4시');
      assert.equal((await values())['preferred-session'], '금요일 오후 1~4시');
      await topic.selectOption('임직원 클래스·기관 출강');
      assert.equal((await values())['preferred-session'], undefined);
      await page.keyboard.press('Escape');
    } else {
      await page.waitForURL(url => url.hash === '#mh-contact');
      const reply = form.locator('[name="contact"]');
      await reply.fill('sample@example.org');
      assert.ok(await reply.evaluate(el => el.checkValidity()));
      await reply.fill('010-0000-0000');
      assert.ok(await reply.evaluate(el => el.checkValidity()));
      await reply.fill('');
      assert.ok(!await reply.evaluate(el => el.checkValidity()));
    }

    await page.goto(base + '/terrarium.html', { waitUntil: 'domcontentloaded' });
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
