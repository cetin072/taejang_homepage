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
    for (const image of await page.locator('main img:visible').all()) {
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
      images: [...document.querySelectorAll('main img')].filter(img => img.checkVisibility()).map(img => ({ src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 })),
      ids: [...document.querySelectorAll('[id]')].map(el => el.id)
    }));
    await fs.writeFile(path.join(output, `metrics-${width}-${javaScriptEnabled}.json`), JSON.stringify(metrics, null, 2));
    assert.ok(metrics.scrollWidth <= metrics.viewport + 1, 'Horizontal overflow: ' + JSON.stringify(metrics));
    assert.deepEqual(metrics.clipped, [], 'Text must not clip: ' + JSON.stringify(metrics.clipped));
    for (const img of await page.locator('main img:visible').all()) {
      assert.ok(await img.evaluate(el => Number(el.getAttribute('width')) === el.naturalWidth &&
        Number(el.getAttribute('height')) === el.naturalHeight));
    }
    assert.ok(metrics.images.every(img => img.loaded));
    assert.equal(new Set(metrics.ids).size, metrics.ids.length);
    assert.equal(await page.locator('h1').innerText(), '미담 서정희');
    if (width === 1440 || width === 390) {
      const lines = await page.locator('h1').evaluate(el => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getClientRects().length;
      });
      assert.equal(lines, 1, 'Artist name fits on one line');
    }
    const hero = page.locator('.mh-hero');
    const paintedHeight = await hero.locator('.mh-hero-image img').evaluate(img => {
      const rect = img.getBoundingClientRect();
      return getComputedStyle(img).objectFit === 'contain'
        ? Math.min(rect.height, rect.width * img.naturalHeight / img.naturalWidth) : rect.height;
    });
    assert.ok(paintedHeight >= 960 * (width <= 680 ? .5 : .7), 'The painting occupies the specified share of the viewport');
    const labelEdges = await hero.locator('figure').evaluate(figure => {
      const img = figure.querySelector('img');
      const range = document.createRange();
      range.selectNodeContents(figure.querySelector('figcaption'));
      return {
        photo: img.getBoundingClientRect().right,
        caption: range.getBoundingClientRect().right,
        content: document.querySelector('.studio-header .studio-wrap').getBoundingClientRect().right,
        objectPosition: getComputedStyle(img).objectPosition,
        objectFit: getComputedStyle(img).objectFit
      };
    });
    assert.ok(Math.abs(labelEdges.content - labelEdges.photo) <= 1);
    assert.ok(Math.abs(labelEdges.caption - labelEdges.photo) <= 1);
    if (labelEdges.objectFit === 'contain') assert.equal(labelEdges.objectPosition, '100% 100%');
    const colorSource = await page.locator('.studio-process li:nth-child(2) img').getAttribute('src');
    assert.equal(await page.locator('.commission-grid label:nth-of-type(2) img').getAttribute('src'), colorSource);
    assert.ok((await page.locator('#mh-artist').boundingBox()).y < (await page.locator('#mh-gallery').boundingBox()).y);
    for (const id of ['mh-gallery','mh-artist','mh-story','mh-goods']) {
      await page.locator('.studio-header a[href="#' + id + '"]').press('Enter');
      await page.waitForURL(url => url.hash === '#' + id);
    }
    const bio = page.locator('.artist-profile');
    assert.match(await bio.locator('details + blockquote').innerText(), /선생님, 다 했어요/);
    assert.equal(await page.locator('#mh-story blockquote').innerText(), '“선은 제가 긋지만, 색은 곁에 앉은 사람들이 채워요.”');
    assert.equal((await hero.locator('.studio-action').boundingBox()).height, 52);
    const highlights = bio.locator('.award-highlights');
    assert.equal(await highlights.locator('li').count(), 4);
    assert.match(await highlights.innerText(), /대한민국미술대전 특선/);
    assert.doesNotMatch(await highlights.innerText(), /입선/);
    await bio.locator('summary').click();
    assert.ok(await bio.locator('details dl').isVisible());
    assert.equal(await bio.locator('details dt').allTextContents().then(years => new Set(years).size === years.length), true);
    assert.match(await bio.locator('details dl').innerText(), /입선/);
    await bio.locator('summary').click();
    if (javaScriptEnabled) {
      const topic = page.locator('#mh-inquiry-topic');
      await page.getByRole('link', {name:'걸어둘 그림 상담'}).click();
      assert.equal(await topic.inputValue(), '원화 구매');
      // The dialog restores focus on its native close event, after Escape is dispatched.
      await Promise.all([
        page.evaluate(() => new Promise(resolve => {
          document.getElementById('home-inquiry-dialog').addEventListener('close', () => resolve(), { once: true });
        })),
        page.keyboard.press('Escape')
      ]);
      const radios = page.locator('input[name="participation"]');
      await radios.first().press('ArrowRight');
      assert.equal(await radios.nth(1).isChecked(), true);
      for (const radio of await radios.all()) {
        await radio.locator('..').click();
        assert.equal(await radio.isChecked(), true);
        await page.locator('#participate-inquiry').click();
        assert.equal(await topic.inputValue(), await radio.inputValue());
        await page.keyboard.press('Escape');
      }
    }
    await hero.getByRole('link', { name: '작품 보기', exact: true }).click();
    const gallery = page.locator('#mh-gallery');
    assert.equal(await gallery.locator('.mh-artwork:visible').count(), Math.min(6,works.length));
    if (works.length > 6) await gallery.locator('.mh-more > summary').press('Enter');
    assert.equal(await gallery.locator('.mh-artwork:visible').count(), works.length);
    const first = gallery.locator('.mh-artwork').first();
    await first.locator('summary').press('Enter');
    if (javaScriptEnabled) {
      assert.equal(await page.locator('#work-dialog-title').innerText(), works[0].title);
      await page.keyboard.press('Escape');
    } else {
      const fullLink = first.getByRole('link', { name:'원본 크게 보기' });
      await fullLink.press('Enter');
      await page.waitForURL(url => url.pathname.endsWith(works[0].id + '.webp'));
      await page.goBack();
    }
    await page.locator('.studio-footer').getByRole('link', { name:'민화 수업 안내' }).click();
    assert.equal(await page.locator('h1').innerText(), '민화 수업 안내');
    await page.getByRole('link', { name:'기관 출강 상담' }).click();
    const schoolDialog = page.locator('#home-inquiry-dialog');
    await page.waitForURL(url => url.searchParams.get('topic') === '임직원 함께 그리기·출강' && url.hash === '#mh-contact');
    if (javaScriptEnabled) {
      // The static fallback is visible before the controller initializes the modal.
      await page.locator('#home-inquiry-dialog:modal').waitFor();
      assert.equal(await schoolDialog.locator('[name="inquiry-topic"]').inputValue(), '임직원 함께 그리기·출강');
      await page.keyboard.press('Escape');
    } else {
      assert.ok(await schoolDialog.isVisible());
    }
    await page.goto(base + '/minhwa-gallery.html');
    const contactLink = page.locator('#mh-artist').getByRole('link', { name: '전시·작가 초청 상담', exact: true });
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
      await page.getByRole('link', { name: '민화 상담', exact: true }).click();
      assert.equal(await message.inputValue(), '민화 문의 팝업 검수');
      await dialog.getByRole('button', { name: '상담창 닫기' }).click();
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
      if (works.length > 6) await gallery.locator('.mh-more > summary').click();
      await page.locator('#' + selectedWork.id + ' summary').click();
      await page.locator('#mh-work-dialog [data-home-inquiry-open]').click();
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
      await topic.selectOption('임직원 함께 그리기·출강');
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
