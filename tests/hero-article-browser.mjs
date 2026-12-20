import { newPhotoSafeContext } from './helpers/photo-safe-browser.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(process.env.HERO_QA_ROOT || 'dist');
const output = process.env.HERO_QA_OUTPUT || path.join(os.tmpdir(), 'taejang-hero-qa');
await fs.mkdir(output, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : path.extname(pathname) ? pathname : pathname + '.html'));
    if (!file.startsWith(root + path.sep)) throw new Error('Invalid path');
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(await fs.readFile(file));
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = process.env.HERO_QA_BASE || `http://127.0.0.1:${server.address().port}`;
const articleUrl = 'https://www.gyeongnam.go.kr/gonggam/index.gyeong?menuCd=DOM_000001514000000000&ggSeq=41900&gg_depth1=12&gg_depth2=02&ggVolumeAndNewOldStatus=163%3ANEW#snsClose';
let browser;
try {
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
  for (const width of [320, 390, 1440]) {
    const context = await newPhotoSafeContext(browser, { viewport: { width, height: 1000 } });
    // Verify the external article without depending on third-party transport.
    await context.route('https://www.gyeongnam.go.kr/**', route => route.fulfill({ body: '<title>Article link destination fixture</title>', contentType: 'text/html' }));
    const page = await context.newPage();
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const slider = page.locator('.photo-lead');
    const article = slider.locator('.hero-article-link');
    const photo = article.locator('img');
    const actions = page.locator('.hero-actions .btn');
    assert.deepEqual(await actions.allTextContents(), ['공동출자 알아보기', '상품·용역 의뢰']);
    assert.ok(await actions.evaluateAll(items => items.every(item => item.offsetHeight >= 44 && getComputedStyle(item).borderRadius === '8px')));
    if (width <= 760) {
      const actionBox = await page.locator('.hero-actions').boundingBox();
      assert.ok(actionBox.y + actionBox.height <= (await slider.boundingBox()).y, 'mobile introduction and actions come before the slider');
      const [intro, contact] = await Promise.all([actions.nth(0).boundingBox(), actions.nth(1).boundingBox()]);
      assert.equal(intro.y, contact.y, 'mobile action links fit on the same row');
    }
    assert.equal(await page.locator('[data-hero-video-slider]').count(), 0);
    await photo.evaluate(img => img.decode());
    assert.equal(await article.isVisible(), true);
    assert.equal(await article.getAttribute('href'), articleUrl);
    assert.match(await article.getAttribute('rel'), /noopener/);
    assert.equal(await slider.locator('a a').count(), 0);
    const geometry = await photo.evaluate(img => ({ width: img.width, height: img.height, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight }));
    assert.ok(Math.abs(geometry.width / geometry.height - geometry.naturalWidth / geometry.naturalHeight) < .02, 'photo retains full uncropped aspect ratio');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
    const quick = page.locator('#quick-links a');
    assert.equal(await quick.count(), 4);
    assert.ok(await quick.evaluateAll(links => links.every(a => a.clientWidth >= a.scrollWidth - 1)));
    assert.ok(await page.locator('.business-card-media > img').evaluateAll(images => images.every(img =>
      Math.abs(img.getBoundingClientRect().width - img.parentElement.clientWidth) <= 1
    )), 'business images fill their cards without a blank side strip');
    const collaborationLinks = page.locator('.home-collaboration-grid a');
    assert.equal(await collaborationLinks.count(), 4);
    for (const href of await collaborationLinks.evaluateAll(links => links.map(link => link.getAttribute('href')))) {
      const destination = await context.newPage();
      const response = await destination.goto(new URL(href, base).href, { waitUntil: 'domcontentloaded' });
      assert.equal(response.status(), 200, 'collaboration destination exists');
      if (new URL(destination.url()).hash) assert.equal(await destination.locator(new URL(destination.url()).hash).count(), 1);
      await destination.close();
    }

    const facts = await page.locator('.photo-stats').boundingBox();
    const photoBox = await slider.boundingBox();
    assert.ok(facts.y >= photoBox.y + photoBox.height - 1);
    const caption = article.locator('figcaption');
    assert.equal(await caption.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1), true);
    await article.focus();
    assert.equal(await article.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    await page.screenshot({ path: path.join(output, `hero-${width}.png`), fullPage: false });
    for (const target of [photo, article.locator('strong')]) {
      const opened = context.waitForEvent('page');
      await target.click();
      const popup = await opened;
      await popup.waitForURL(articleUrl, { waitUntil: 'domcontentloaded' });
      await popup.waitForLoadState('domcontentloaded');
      assert.equal(popup.url(), articleUrl);
      await popup.close();
    }
    const more = page.locator('.photo-check');
    await more.locator('summary').click();
    assert.equal(await more.locator('img:visible').count(), 2);
    await more.locator('summary').click();
    assert.ok(await more.locator('img').first().isHidden());
    console.log('PASS ' + width + 'px: photo, navigation, article and packing details');
    await context.close();
  }
  const context = await newPhotoSafeContext(browser, { javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(base + '/', { waitUntil: 'load' });
  assert.equal(await page.locator('.hero-video-toolbar').isVisible(), false, 'inactive controls are hidden without JavaScript');
  assert.equal(await page.locator('.hero-article-link').isVisible(), true, 'article remains usable without JavaScript');
  assert.equal(await page.locator('.hero-article-link').getAttribute('href'), articleUrl);
  await context.close();
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
