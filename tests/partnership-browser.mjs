import { newPhotoSafeContext } from './helpers/photo-safe-browser.mjs';
// Run after npm run build:netlify. Optional PREVIEW_URL repeats on actual PR Preview.
// Native POST is intercepted; this never creates a real inquiry or email.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { chromium } from 'playwright';

const root = path.resolve('dist');
const output = process.env.PARTNERSHIP_QA_OUTPUT || path.join(os.tmpdir(), 'taejang-partnership-qa');
await fs.mkdir(output, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    let requested = new URL(req.url, 'http://localhost').pathname;
    if (!path.extname(requested)) requested += requested.endsWith('/') ? 'index.html' : '.html';
    const file = path.resolve(root, '.' + requested);
    if (!file.startsWith(root + path.sep)) throw Error('path');
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(await fs.readFile(file));
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = process.env.PREVIEW_URL || `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.env.CI ? { channel: 'chrome' } : {}) });
const results = [];
const field = (page, name) => page.locator(`form [name="${name}"]`);
async function layout(page, label) {
  const metrics = await page.evaluate(() => ({
    width: innerWidth, document: document.documentElement.scrollWidth,
    offscreen: [...document.querySelectorAll('main *')].filter(el => {
      const b = el.getBoundingClientRect(); return !el.closest('.form-honeypot') && b.width && (b.right > innerWidth + 1 || b.left < -1);
    }).map(el => el.tagName + '.' + el.className),
    clipped: [...document.querySelectorAll('main h1, main h2, main h3, main p, main label > span')].filter(el => {
      return !el.closest('.form-honeypot') && el.clientWidth && el.scrollWidth > el.clientWidth + 1;
    }).map(el => el.tagName + ':' + el.textContent.slice(0, 40))
  }));
  assert.ok(metrics.document <= metrics.width + 1, label + JSON.stringify(metrics));
  assert.deepEqual(metrics.offscreen, [], label + ' offscreen');
  assert.deepEqual(metrics.clipped, [], label + ' clipped');
  return metrics;
}
async function ready(page) {
  const response = await page.goto(base + '/partnership.html', { waitUntil: 'load' });
  assert.equal(response.status(), 200);
  await page.evaluate(() => document.fonts.ready);
  for (const img of await page.locator('main img').all()) {
    await img.scrollIntoViewIfNeeded();
    await page.waitForFunction(image => image.currentSrc && image.complete, await img.elementHandle(), {timeout: 8000});
    await img.evaluate(el => el.decode());
    // HTMLImageElement.width/height round to integers, which skews short, wide logos.
    // Check the rendered subpixel box against the natural ratio instead.
    const dims = await img.evaluate(el => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const inset = (...names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
      return {
        width: box.width - inset('borderLeftWidth', 'borderRightWidth', 'paddingLeft', 'paddingRight'),
        height: box.height - inset('borderTopWidth', 'borderBottomWidth', 'paddingTop', 'paddingBottom'),
        source: el.naturalWidth / el.naturalHeight,
        src: el.getAttribute('src')
      };
    });
    assert.ok(Math.abs(dims.height - dims.width / dims.source) < 0.1, 'image aspect ratio: ' + JSON.stringify(dims));
  }
  await page.evaluate(() => scrollTo(0, 0));
}
async function checkHomepageInquiryLinks(page) {
  for (const selector of ['.hero-secondary', '.home-inquiry-trigger']) {
    await page.goto(base + '/');
    await page.locator(selector).click();
    await page.waitForURL(url => url.pathname === '/partnership' && url.hash === '#inquiry', { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const landing = await page.evaluate(() => ({
      headerBottom: document.querySelector('.site-header').getBoundingClientRect().bottom,
      lastFaqBottom: document.querySelector('.faq-item:last-child').getBoundingClientRect().bottom,
      sectionTop: document.querySelector('.partnership-contact').getBoundingClientRect().top,
      titleBottom: document.querySelector('#partnership-contact-title').getBoundingClientRect().bottom,
      viewportHeight: innerHeight
    }));
    const label = selector + ' inquiry landing: ' + JSON.stringify(landing);
    assert.ok(landing.lastFaqBottom <= landing.headerBottom, label);
    assert.ok(landing.sectionTop >= landing.headerBottom && landing.sectionTop <= landing.headerBottom + 16, label);
    assert.ok(landing.titleBottom <= landing.viewportHeight, label);
  }
}
try {
  for (const width of [360, 390, 768, 1280]) {
    const context = await newPhotoSafeContext(browser, { viewport: { width, height: width < 600 ? 844 : 1000 }, reducedMotion: 'reduce' });
    let post = null;
    let responseCode = 503;
    const blockedWrites = [];
    // Fail closed from the first request, including Netlify's clean-URL form action.
    // No non-read request from this context is ever sent to the network.
    await context.route('**/*', async route => {
      const request = route.request();
      // Exclude the Netlify Preview toolbar before it can start its analytics iframe.
      if (process.env.PREVIEW_URL && request.method() === 'GET' && request.url() === base + '/.netlify/scripts/cdp') return route.abort();
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.fallback();
      if (request.method() === 'POST' && !process.env.PREVIEW_URL && request.url() === base + '/') {
        post = request.postData();
        return route.fulfill({ status: responseCode, contentType: 'text/plain', body: 'Local test response' });
      }
      blockedWrites.push({ method: request.method(), url: request.url() });
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await checkHomepageInquiryLinks(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await ready(page);
    assert.equal(await page.locator('main > section').count(), 6);
    assert.equal(await page.locator('.partner-company-list li').count(), 4);
    assert.equal(await page.locator('.partner-company-list a').count(), 0);
    assert.equal(await page.locator('.partner-company-list img').count(), 4);
    assert.match(await page.locator('#partnership-title').innerText(), /태장과 함께하는 두 가지 방법/);
    assert.equal(await page.locator('.partner-company-section').getByRole('link', { name: '공동출자기업 현판 보기', exact: true }).count(), 1);
    assert.equal(await page.locator('#partnership-faq-title').textContent(), '참여 안내');
    const metric = await layout(page, String(width));
    const boxes = () => page.locator('header, main > section, footer').evaluateAll(els => els.map(el => {
      const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height];
    }));
    const before = await boxes(); await page.waitForTimeout(600); assert.deepEqual(await boxes(), before, 'stable layout');
    await page.screenshot({ path: path.join(output, `partnership-${width}.png`), fullPage: true });
    await page.screenshot({ path: path.join(output, `partnership-${width}-hero.png`) });
    const form = page.locator('form[name="taejang-inquiry"]');
    const send = form.getByRole('button', { name: '문의 보내기' });
    const radio = field(page, 'inquiry-type');
    const summary = page.locator('.inquiry-summary');
    assert.equal(await summary.getAttribute('open') !== null, width >= 1024);
    const names = await form.ariaSnapshot();
    for (const label of ['문의 유형', '공동출자', '상품·용역', '사업·농장', '방문·기타', '이름', '이메일', '문의 내용']) {
      assert.ok(names.includes(label), 'accessible form label: ' + label);
    }
    assert.equal(await form.evaluate(el => el.checkValidity()), false);
    assert.equal(await page.locator('.inquiry-error:visible').count(), 0);
    await send.focus();
    await page.keyboard.press('Enter');
    assert.equal(await radio.first().evaluate(el => el === document.activeElement), true, 'first invalid field focused');
    assert.ok(await page.locator('#inquiry-type-error').isVisible());
    await page.keyboard.press('Space');
    assert.equal(await radio.first().isChecked(), true);
    assert.equal(await page.locator('#inquiry-type-error').isVisible(), false);
    assert.ok(await radio.first().locator('..').locator('.inquiry-check').isVisible());
    await page.keyboard.press('ArrowRight');
    assert.equal(await radio.nth(1).isChecked(), true);
    assert.match(await field(page, 'message').getAttribute('placeholder'), /상품이나 용역/);
    await page.keyboard.press('Tab');
    assert.equal(await field(page, 'name').evaluate(el => el === document.activeElement), true);
    await page.keyboard.insertText('개발 검수용');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.insertText('invalid-email');
    await page.keyboard.press('Tab');
    assert.equal(await field(page, 'email').getAttribute('aria-invalid'), 'true');
    assert.equal(await field(page, 'email').getAttribute('aria-describedby'), 'inquiry-email-error');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('qa@example.invalid');
    assert.equal(await page.locator('#inquiry-email-error').isVisible(), false);
    await page.keyboard.press('Tab');
    assert.equal(await field(page, 'phone').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Tab');
    await page.keyboard.insertText('개발 검수용 합성 문의입니다.');
    await page.keyboard.press('Tab');
    assert.equal(await field(page, 'privacy-consent').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Space');
    assert.equal(await form.evaluate(el => el.checkValidity()), true);
    assert.deepEqual(await page.locator('[data-step-status]').allTextContents(), ['완료', '완료', '완료']);
    assert.equal(await page.locator('[data-topic-link]').getAttribute('href'), '#environment-service');
    await page.getByRole('link', { name: '공동출자를 상담하고 싶어요', exact: true }).click();
    assert.equal(await radio.first().isChecked(), true);
    assert.equal(await field(page, 'name').inputValue(), '개발 검수용');
    await form.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `partnership-${width}-inquiry.png`) });
    await page.locator('.faq-q[aria-controls="partnership-faq-answer-1"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.faq-q[aria-controls="partnership-faq-answer-1"]').getAttribute('aria-expanded'), 'true');
    assert.ok(await page.locator('#partnership-faq-answer-1').isVisible());
    await page.locator('.faq-q[aria-controls="partnership-faq-answer-2"]').focus(); await page.keyboard.press('Space');
    assert.equal(await page.locator('.faq-q[aria-controls="partnership-faq-answer-1"]').getAttribute('aria-expanded'), 'false');
    assert.ok(await page.locator('#partnership-faq-answer-2').isVisible());
    const outline = await page.locator('.faq-q[aria-controls="partnership-faq-answer-2"]').evaluate(el => getComputedStyle(el).outlineWidth);
    assert.notEqual(outline, '0px', 'keyboard focus visible');
    const preview = await form.getAttribute('data-inquiry-preview') !== null || !!process.env.PREVIEW_URL;
    await send.click();
    const status = form.locator('[role="status"]');
    await status.waitFor();
    if (preview) {
      assert.match(await status.innerText(), /실제 문의는 전송되지 않았습니다/);
      assert.equal(post, null);
      await field(page, 'message').fill('개발 검수용 수정 문의입니다.');
      assert.equal(await status.isVisible(), false, 'editing clears the previous preview result');
    } else {
      await page.waitForFunction(() => document.querySelector('.inquiry-submit-status').textContent.includes('다시 시도'));
      assert.equal(await field(page, 'name').inputValue(), '개발 검수용');
      const posted = new URLSearchParams(post);
      assert.equal(posted.get('form-name'), 'taejang-inquiry');
      assert.equal(posted.get('email'), 'qa@example.invalid');
      assert.equal(posted.get('inquiry-type'), '모회사·고용 연계');
      assert.equal(posted.get('phone'), '');
      assert.equal(posted.get('privacy-consent'), '동의함');
    }
    if (width === 390) {
      await page.evaluate(() => {
        const els = [...document.querySelectorAll('main h1, main h2, main h3, main p, main a, main button, main label, main input, main textarea, main select, main strong, main span, main figcaption')];
        const sizes = els.map(el => parseFloat(getComputedStyle(el).fontSize));
        els.forEach((el, i) => { el.style.fontSize = `${sizes[i] * 2}px`; });
      });
      await layout(page, '200% text');
      await page.screenshot({ path: path.join(output, 'partnership-390-text-200.png'), fullPage: true });
    }
    if (!preview) {
      responseCode = 200;
      await send.click();
      await page.getByRole('heading', { name: '문의가 접수됐어요.' }).waitFor();
      assert.match(await page.locator('.inquiry-receipt').innerText(), /qa@example.invalid/);
      assert.equal(await page.locator('#inquiry-receipt-title').evaluate(el => el === document.activeElement), true);
    }
    assert.deepEqual(blockedWrites, []);
    assert.deepEqual(errors, [], 'page runtime errors');
    results.push({ width, metric, blockedWrites, faq: true, nativeValidation: true, preview, interceptedPost: !preview, actualSubmit: false });
    await context.close();
  }
  const context = await newPhotoSafeContext(browser, { javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage(); await page.goto(base + '/partnership.html');
  assert.ok(await page.locator('#partnership-faq-answer-1').isVisible(), 'JS off FAQ');
  assert.equal(await field(page, 'inquiry-type').count(), 4);
  await field(page, 'inquiry-type').last().focus();
  await page.keyboard.press('Space');
  assert.equal(await field(page, 'inquiry-type').last().isChecked(), true);
  if (process.env.PREVIEW_URL) assert.equal(await page.locator('[data-inquiry-submit]').isDisabled(), true);
  await layout(page, 'JS off');
  await page.screenshot({ path: path.join(output, 'partnership-390-no-js.png'), fullPage: true });
  // Changed page's own links must resolve in the built bundle / hosted Preview.
  const internal = await page.locator('main a[href]').evaluateAll(els => [...new Set(els.map(el => el.getAttribute('href')).filter(h => !h.startsWith('#') && !h.startsWith('http') && !h.startsWith('mailto:')))]);
  for (const href of internal) {
    const res = await context.request.get(new URL(href, base).href);
    assert.equal(res.status(), 200, 'internal link ' + href);
  }
  // Both pages must load the corrected image file, without another display filter.
  for (const route of ['/partnership.html', '/activities/environment-cleanup-first.html']) {
    await page.goto(base + route, { waitUntil: 'load' });
    const photo = page.locator('main img[src$="/environment-cleanup-first-bright-v2.webp"]').first();
    await photo.scrollIntoViewIfNeeded();
    await photo.evaluate(el => el.decode());
    assert.equal(await photo.evaluate(el => getComputedStyle(el).filter), 'none', route + ' corrected file without double exposure');
    await photo.screenshot({ path: path.join(output, route.includes('/activities/') ? 'cleanup-article-photo.png' : 'cleanup-partnership-photo.png') });
  }
  results.push({ noJavaScript: true, internalLinks: internal, realSubmit: false, actualReceipt: 'UNVERIFIED', notification: 'UNVERIFIED' });
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ base, results }, null, 2));
  console.log(JSON.stringify({ base, output, widths: [360, 390, 768, 1280], status: 'PASS', realSubmit: false }));
} finally { await browser.close(); server.close(); }
