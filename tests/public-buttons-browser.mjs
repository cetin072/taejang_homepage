import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

async function checkCatalog(page) {
  await page.goto(base + '/resources.html');
  const catalog = page.locator('#catalog-browser');
  const tested = new Set();
  for (const tab of ['classes', 'gifts', 'gallery', 'terrarium', 'minhwa', 'teams']) {
    await catalog.locator(`a[href="#${tab}"]`).first().click();
    await catalog.locator(`a[href="#${tab}"][aria-current="page"]`).first().waitFor();
    const links = await catalog.locator('.grid a[href^="#"]').evaluateAll(nodes => nodes.map(a => a.hash));
    assert.ok(links.length, 'missing cards for ' + tab);
    for (const hash of links) {
      if (tested.has(hash)) continue;
      await catalog.locator(`.grid a[href="${hash}"]`).first().click();
      const dialog = page.locator('.catalog dialog:modal');
      await dialog.waitFor();
      assert.ok((await dialog.locator('#catalog-title').innerText()).trim(), hash);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(hash => location.hash === hash, '#' + tab);
      tested.add(hash);
    }
  }
  assert.ok(tested.size >= 25, 'missing catalog dialogs: ' + tested.size);
  console.log('PASS catalog dialogs', tested.size, page.viewportSize().width);
}

async function checkPageActions(page, name) {
  if (name === 'index') {
    for (const id of ['page-bottom', 'page-top']) {
      await page.locator(`a[href="#${id}"]`).click();
      await page.waitForFunction(id => location.hash === '#' + id, id);
    }
  }
  if (name === 'partnership') {
    const questions = page.locator('[data-faq-button]');
    assert.ok(await questions.count());
    for (const question of await questions.all()) {
      const answer = page.locator('#' + await question.getAttribute('aria-controls'));
      await question.click();
      await answer.waitFor();
      assert.equal(await question.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('[data-faq-button][aria-expanded="true"]').count(), 1);
    }
    await questions.last().click();
    assert.equal(await questions.last().getAttribute('aria-expanded'), 'false');
  }
}

const root = path.resolve('dist');
const output = process.env.BUTTONS_QA_OUTPUT || '/tmp/public-buttons-qa';
await fs.mkdir(output, { recursive: true });
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    let pathname = new URL(req.url, 'http://localhost').pathname;
    if (!path.extname(pathname)) pathname += '.html';
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep)) throw Error('path');
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(await fs.readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const pages = [];
for (const name of await fs.readdir(root)) {
  if (name.endsWith('.html') && (await fs.readFile(path.join(root, name), 'utf8')).includes('page-link')) pages.push(name);
}
pages.push('workplace/packing-care.html', 'workplace/work-together.html', 'activities/environment-cleanup-first.html');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
try {
  for (const width of [320, 390, 768, 1440]) {
    // Navigation remains usable even if the optional page scripts fail.
    const context = await browser.newContext({ javaScriptEnabled: false, reducedMotion: 'reduce', viewport: { width, height: 900 } });
    await context.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const name of pages) {
      await page.goto(`${base}/${name}`, { waitUntil: 'load' });
      const links = await page.locator('main a.page-link').evaluateAll(es => es.map(e => {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return { text: e.textContent.trim(), href: e.getAttribute('href'), x: r.x, right: r.right, height: r.height, width: r.width, border: s.borderTopWidth, radius: s.borderRadius, color: s.color, bg: s.backgroundColor, overflow: e.scrollWidth > e.clientWidth + 1 };
      }));
      assert.ok(links.length, `${name}: explicit navigation exists`);
      for (const link of links.filter(l => l.width)) {
        assert.ok(link.height >= 47.5 && link.height < 120, `${name} ${width}: touch height ${JSON.stringify(link)}`);
        assert.ok(link.x >= -1 && link.right <= width + 1 && !link.overflow, `${name} ${width}: unclipped ${JSON.stringify(link)}`);
        assert.equal(link.border, '1px', `${name}: border`);
        assert.equal(link.radius, '8px', `${name}: radius`);
        assert.equal(link.color, 'rgb(45, 106, 79)', `${name}: green text`);
        assert.equal(link.bg, 'rgb(255, 255, 255)', `${name}: white surface`);
        assert.ok(link.href && !link.href.startsWith('javascript:'), `${name}: actual href`);
      }
      assert.equal(await page.locator('header .page-link, footer .page-link, a.card-link .page-link, a.resource-card .page-link').count(), 0, `${name}: no boxed menus or nested actions`);

    }
    await page.goto(`${base}/workplace.html`);
    const link = page.getByRole('link', { name: '포장·검수 과정 보기' });
    await link.focus();
    assert.equal(await link.evaluate(e => getComputedStyle(e).outlineStyle), 'solid');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/workplace/packing-care');
    console.log(`PASS ${width}px: ${pages.length} pages, compact targets, contrast, no clipping, focus and JS-off navigation`);
    await context.close();
  }
  // Late font responses must not repaint the text a visitor is already reading.
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    try {
      for (const file of ['index.html', 'partnership.html']) {
        const page = await context.newPage();
        let releaseFonts;
        const holdFonts = new Promise(resolve => { releaseFonts = resolve; });
        try {
          await page.route('**/*', async route => {
            const url = route.request().url();
            if (!url.startsWith(base)) return route.abort();
            if (url.endsWith('.woff2')) await holdFonts;
            return route.continue();
          });
          await page.goto(`${base}/${file}`, { waitUntil: 'domcontentloaded' });
          if (width === 390) await page.locator('[data-menu-button]').click();
          const selectors = [width === 390 ? '.mobile-nav a' : '.desktop-nav a', 'main h1', '.footer h3', '.footer-shortcuts a'];
          const client = await context.newCDPSession(page);
          await client.send('DOM.enable');
          await client.send('CSS.enable');
          const { root: { nodeId: documentId } } = await client.send('DOM.getDocument');
          const textFonts = async () => Promise.all(selectors.map(async selector => {
            const { nodeId } = await client.send('DOM.querySelector', { nodeId: documentId, selector });
            const { fonts } = await client.send('CSS.getPlatformFontsForNode', { nodeId });
            return fonts;
          }));
          await page.waitForTimeout(250);
          const firstPaint = await textFonts();
          const expected = ['Taejang UI', 'Taejang Serif', 'Taejang Serif', 'Taejang UI'];
          firstPaint.forEach((fonts, i) => assert.ok(fonts.length && fonts.every(font =>
            font.isCustomFont && font.familyName === expected[i]), file + ' ' + selectors[i] + ': web font on first paint'));
          // Exercise the external path even when every visible glyph is embedded.
          const probe = page.evaluate(() => document.fonts.load('400 16px "Taejang UI"', '갇'));
          const lateFont = page.waitForResponse(response => response.url().endsWith('.woff2') && response.ok());
          releaseFonts();
          await Promise.all([lateFont, probe]);
          await page.evaluate(() => document.fonts.ready);
          assert.deepEqual(await textFonts(), firstPaint, `${file} ${width}px: text keeps its first-paint fonts`);
        } finally {
          releaseFonts();
          await page.close();
        }
      }
    } finally { await context.close(); }
  }
  console.log('PASS delayed fonts: heading, desktop/mobile menu and footer keep their first-paint typography');
  // Serve an isolated ERP preview with local pages and synthetic read-only data.
  const context = await browser.newContext({ viewport: { width: 390, height: 850 } });
  await context.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  const preview = await context.newPage();
  const photo = { slot_key: 'home.photo.03', slot_kind: 'image', public_path: 'index.html', registered: true };
  const intro = { ...photo, slot_key: 'home.business.intro', slot_kind: 'text' };
  const replacement = '/images/homepage/photo-02.webp';
  const imageSelector = '[data-erp-slot="home.photo.03"]';
  let broken = false;
  await preview.route('**/.netlify/functions/public-homepage-overrides', route => route.fulfill({
    json: { items: [
      { slot_kind: 'link', slot_key: 'home.hero.primary_link', link_url: 'https://[', link_label: '오류' },
      { ...intro, selector: '#hero-title', text_value: '사업 소개' },
      { ...photo, image_url: broken ? '/unavailable.webp' : replacement, image_alt: '새 사진' }
    ] }
  }));
  for (broken of [false, true]) {
    await preview.goto(base + '/index.html');
    const img = preview.locator(imageSelector);
    await img.scrollIntoViewIfNeeded();
    await preview.waitForFunction(({ selector, broken, replacement }) => {
      const img = document.querySelector(selector);
      return img.dataset.homepageLiveSlot && img.complete && img.naturalWidth &&
        (broken ? img.currentSrc.includes('environment-cleanup-group') : img.currentSrc.endsWith(replacement));
    }, { selector: imageSelector, broken, replacement }, { timeout: 5000 });
    assert.equal(await img.evaluate(i => Boolean(i.srcset && i.sizes)), broken);
    assert.equal(await preview.locator('[data-erp-slot="home.business.intro"]').innerText(), '사업 소개');
    assert.notEqual(await preview.locator('#hero-title').innerText(), '사업 소개');
  }
  await preview.route('**/app/local-preview.html', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<main id="dashboard-main"></main><script src="assets/issue-146-end-to-end.js"></script>'
  }));
  await preview.route('**/.netlify/functions/public-homepage-overrides', route => route.fulfill({ json: { items: [] } }));
  await preview.goto(base + '/app/local-preview.html');
  await preview.evaluate(async slots => {
    window.TaejangApp = {
      getRoute: () => 'operations_manager',
      rpc: async name => {
        if (name === 'get_homepage_content_slots') return slots;
        if (name === 'get_homepage_change_requests') return [];
        throw new Error('Unexpected write');
      }
    };
    await window.TaejangIssue146.openHomepageSlots();
  }, [{ ...intro, live_value: '사업 소개' }, { ...intro, slot_key: 'home.contact.intro' }, photo, { ...intro, slot_key: 'home.missing' }].map(slot => ({ ...slot, label: slot.slot_key, page_key: 'home' })));
  const draft = preview.locator('.issue146-form textarea').first();
  await preview.frameLocator('.issue146-preview').locator('[data-erp-preview]').waitFor({ state: 'attached' });
  assert.equal(await draft.inputValue(), '사업 소개');
  await draft.fill('초안 문구');
  const frame = preview.frameLocator('.issue146-preview');
  assert.equal(await frame.locator('[data-erp-slot="home.business.intro"]').innerText(), '초안 문구');
  const select = preview.locator('.issue146-form select').last();
  await select.selectOption('home.contact.intro');
  await frame.locator('[data-erp-slot="home.contact.intro"][data-erp-preview]').waitFor({ state: 'attached' });
  assert.equal(await draft.inputValue(), '');
  await draft.fill('새로운 문의 안내');
  assert.equal(await frame.locator('[data-erp-slot="home.contact.intro"]').innerText(), '새로운 문의 안내');
  await select.selectOption('home.missing');
  await preview.getByText('대상 요소를 찾지 못했습니다.', { exact: false }).waitFor({ timeout: 5000 });
  assert.ok(await draft.isHidden());
  assert.equal(await draft.inputValue(), '');
  await preview.close();
  await context.close();
  console.log('PASS public live photo, fallback, isolated text, ERP preview and missing target');
  // Capture the normal JS-enabled page, including lazy photos and the collapsed mobile menu.
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height: 900 } });
    await context.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const name of ['index', 'workplace', 'certifications', 'business', 'terrarium', 'minhwa-gallery', 'partnership']) {
      await page.goto(`${base}/${name}.html`, { waitUntil: 'load' });
      await page.evaluate(async () => {
        const images = [...document.images];
        images.forEach(img => { img.loading = 'eager'; });
        await Promise.all(images.map(img => img.decode().catch(() => {})));
      });
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage: true });
      await checkPageActions(page, name);
      if (name === 'terrarium') {
        const nav = page.locator('.th-jumpnav .container');
        assert.equal(await nav.locator('a').count(), 7);
        assert.ok(await nav.evaluate(n => n.scrollWidth <= n.clientWidth));
      }
    }
    await checkCatalog(page);
    await context.close();
  }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
