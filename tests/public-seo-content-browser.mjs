// Synthetic approved rows only. No production API, account, or content writes.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import edge from '../netlify/edge-functions/public-promotion-seo.mjs';

const root = path.resolve('dist');
const id = '11111111-1111-4111-8111-111111111111';
const row = { content_id: id, content_type: 'homepage_article', title: '합성 환경정비 소개',
  summary: '안전교육을 진행하고 ...', public_body: '안전교육을 진행하고 ...',
  external_url: 'https://blog.naver.com/taejang-official/224451351676',
  link_source_type: 'none', published_date: '2026-10-29', public_media: [] };
globalThis.Netlify = { env: { get: key => key === 'SUPABASE_URL' ? 'https://public-example.supabase.co' : 'public-test-only' } };
globalThis.fetch = async () => Response.json([row]);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    assert.equal(request.method, 'GET');
    if (url.pathname === '/.netlify/functions/public-promotion-feed') {
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ item: row }));
    }
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : path.extname(url.pathname) ? url.pathname : url.pathname + '.html'));
    if (!file.startsWith(root + path.sep)) throw Error('path');
    let body = await readFile(file);
    if (url.pathname === '/promotion' && !url.searchParams.has('client')) {
      const result = await edge(new Request('https://preview.example' + request.url), { next: async () => new Response(body) });
      assert.equal(result.status, 200);
      body = await result.text();
    }
    response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    response.end(body);
  } catch { response.writeHead(404); response.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : process.env.CI ? { channel: 'chrome' } : {}) });
await mkdir('seo-qa-artifacts', { recursive: true });
try {
  for (const width of [320, 390, 786, 1440]) {
    for (const javaScriptEnabled of [false, true]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled, reducedMotion: 'reduce' });
      await context.route('**/*', route => route.request().url().startsWith(base + '/') && route.request().method() === 'GET' ? route.continue() : route.abort());
      const page = await context.newPage();
      for (const file of ['about.html', 'business.html', 'workplace.html', 'location.html', 'partnership.html', 'farm.html', 'certifications.html']) {
        const result = await page.goto(base + '/' + file, { waitUntil: 'load' });
        assert.equal(result.status(), 200);
        assert.equal(await page.locator('main h1').count(), 1);
        assert.ok(await page.title());
        if (file === 'workplace.html') {
          assert.equal(await page.locator('main [data-filters]').count(), 0);
          const jobs = page.locator('.workplace-job');
          assert.equal(await jobs.count(), 4, 'all four jobs survive JS initialization');
          assert.deepEqual(await jobs.locator('h3').allTextContents(), ['민화 작업', '테라리움 작업', '지역 환경정화', '포장·검수와 수작업']);
          assert.equal(await page.locator('.workplace-steps').count(), 0, 'packing process belongs only to detail');
          for (const image of await jobs.locator('img').all()) {
            await image.scrollIntoViewIfNeeded();
            await image.evaluate(element => element.decode());
            assert.ok(await image.evaluate(element => Math.abs(element.naturalWidth / element.naturalHeight - element.width / element.height) < .02));
          }
          await page.getByRole('link', { name: '일하는 모습 보기', exact: true }).click();
          assert.ok(page.url().endsWith('#workplace-jobs'));
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({ path: `seo-qa-artifacts/workplace-${width}-${javaScriptEnabled}.png`, fullPage: true });
          for (const [name, destination] of [
            ['민화 자세히 보기', '/minhwa-gallery'],
            ['테라리움 자세히 보기', '/terrarium'],
            ['환경정화 활동 기록 보기', '/community-esg-records'],
            ['작업환경 살펴보기', '/workplace/work-together'],
            ['진전면 농장 이야기 보기', '/farm']
          ]) {
            await page.getByRole('link', { name, exact: true }).click();
            assert.ok(page.url().endsWith(destination));
            assert.equal(await page.locator('main h1').count(), 1);
            await page.goto(base + '/workplace');
          }
          const packingLink = page.getByRole('link', { name: '포장·검수 과정 보기', exact: true });
          await packingLink.focus();
          assert.ok(await packingLink.evaluate(element => getComputedStyle(element).outlineStyle !== 'none'));
          await packingLink.click();
          assert.ok(page.url().endsWith('/workplace/packing-care'));
          assert.ok(await page.getByRole('heading', { level: 1, name: '정확한 순서로 진행하는 포장과 검수' }).isVisible());
          assert.equal(await page.locator('.workplace-steps li').count(), 4);
          const photo = page.locator('.workplace-photo img');
          await photo.evaluate(image => image.decode());
          assert.ok(await photo.evaluate(image => Math.abs(image.naturalWidth / image.naturalHeight - image.width / image.height) < .02));
          for (const button of await page.locator('.packing-page .btn').all()) {
            const box = await button.boundingBox();
            assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width);
          }
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          await page.getByRole('link', { name: '포장·검수 과정 보기', exact: true }).click();
          assert.ok(page.url().endsWith('/workplace/packing-care#packing-process'));
          assert.ok(await page.locator('#packing-process').isVisible());
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({ path: `seo-qa-artifacts/packing-${width}-${javaScriptEnabled}.png`, fullPage: true });
          await page.getByRole('link', { name: '우리의 일터로 돌아가기', exact: true }).click();
          assert.ok(page.url().endsWith('/workplace#workplace-jobs'));
          await page.waitForLoadState('load');
          assert.equal(await page.locator('.workplace-job').count(), 4);
          const layout = await page.locator('.workplace-job-grid').boundingBox();
          await page.waitForTimeout(350);
          assert.deepEqual(await page.locator('.workplace-job-grid').boundingBox(), layout, 'workplace index stays stable after returning');
        }
        if (file === 'business.html') {
          assert.equal(await page.locator('.business-card h2').first().textContent(), '기업·기관용 문화 굿즈');
          const cards = page.locator('.business-card');
          assert.equal(await cards.count(), 4);
          assert.deepEqual(await cards.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))), [
            '/minhwa-gallery#mh-gallery', '/community-esg', '/workplace/packing-care', '/terrarium'
          ]);
          for (const image of await cards.locator('img').all()) {
            await image.scrollIntoViewIfNeeded();
            await image.evaluate(element => element.decode());
            assert.ok(await image.evaluate(element => {
              const box = element.getBoundingClientRect();
              return element.naturalWidth > 0 && Math.abs(element.naturalWidth / element.naturalHeight - box.width / box.height) < .02;
            }), 'business photos keep their original proportions');
          }
          for (const link of await page.locator('.business-page .btn').all()) {
            const box = await link.boundingBox();
            assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width, 'business action fits the viewport');
          }
          const contact = page.getByRole('link', { name: '협력 문의하기', exact: true });
          await contact.focus();
          assert.ok(await contact.evaluate(element => getComputedStyle(element).outlineStyle !== 'none'), 'business link has a keyboard focus outline');
          await page.screenshot({ path: `seo-qa-artifacts/business-${width}-${javaScriptEnabled}.png`, fullPage: true });
          await contact.click();
          assert.ok(page.url().endsWith('/partnership#inquiry'));
          assert.ok(await page.locator('form[name="taejang-inquiry"]').isVisible());
          await page.goto(base + '/business');
          await page.getByRole('link', { name: '기업 물품 포장·검수' }).click();
          assert.ok(page.url().endsWith('/workplace/packing-care'));
          assert.ok(await page.getByRole('heading', { level: 1 }).isVisible());
          await page.goto(base + '/business');
        }
        if (file === 'partnership.html') {
          const question = page.getByRole('button', { name: '태장에 어떤 업무를 맡기거나 협력할 수 있나요?' });
          if (javaScriptEnabled) await question.click();
          assert.ok(await page.locator('#partnership-faq-answer-7').isVisible());
          const form = page.locator('form[name="taejang-inquiry"]');
          assert.equal(await form.count(), 1);
          assert.equal(await form.isVisible(), true, 'collaboration form is inline');
          if (javaScriptEnabled) {
            await page.getByRole('link', { name: '공동출자를 상담하고 싶어요' }).click();
            assert.equal(await form.locator('[name="inquiry-type"]:checked').inputValue(), '모회사·고용 연계');
            await form.locator('[name="name"]').fill('검증용');
            await page.getByRole('link', { name: '상품·용역을 의뢰하고 싶어요' }).click();
            assert.equal(await form.locator('[name="inquiry-type"]:checked').inputValue(), '기업 업무·건별 프로젝트');
            assert.equal(await form.locator('[name="name"]').inputValue(), '검증용');
          }
        }
        if (['about.html', 'business.html', 'location.html'].includes(file)) {
          assert.ok(await page.locator('main a[href="/farm"]').count() > 0, file + ' links to farm');
        }
        if (['about.html', 'partnership.html'].includes(file)) {
          assert.ok(await page.locator('main a[href="/certifications"]').count() > 0, file + ' links to credentials');
        }
        if (file === 'certifications.html') {
          assert.equal(await page.locator('main figure img').count(), 4);
          assert.equal(await page.locator('.certification-companies img').count(), 4);
          assert.match(await page.locator('main').textContent(), /제2026-049호/);
          assert.match(await page.locator('main').textContent(), /현판 사진/);
          for (const img of await page.locator('main figure img').all()) {
            await img.scrollIntoViewIfNeeded();
            await img.evaluate(el => el.decode());
            const dimensions = await img.evaluate(el => ({ natural: el.naturalWidth / el.naturalHeight, shown: el.getBoundingClientRect().width / el.getBoundingClientRect().height, fit: getComputedStyle(el).objectFit }));
            assert.ok(Math.abs(dimensions.natural - dimensions.shown) < 0.02, 'evidence image is uncropped');
          }
          await page.getByRole('link', { name: '표준사업장 인증', exact: true }).click();
          assert.ok(page.url().endsWith('#standard-workplace'));
          await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
          await page.waitForTimeout(200);
          await page.screenshot({ path: `seo-qa-artifacts/certifications-${width}-${javaScriptEnabled}.png`, fullPage: true });
          await page.getByRole('link', { name: '인증 당시 회사 소식 보기', exact: true }).click();
          assert.ok(page.url().endsWith('/activities/standard-workplace-certification'));
          assert.equal(await page.locator('.article-gallery img').count(), 3);
          for (const img of await page.locator('.article-body img').all()) {
            await img.scrollIntoViewIfNeeded();
            await img.evaluate(el => el.decode());
            assert.ok(await img.evaluate(el => Math.abs(el.naturalWidth / el.naturalHeight - el.getBoundingClientRect().width / el.getBoundingClientRect().height) < 0.02), 'news evidence image is uncropped');
          }
          await page.goto(base + '/certifications');
          await page.getByRole('link', { name: '장애인 표준사업장 인증서 원본 크게 보기', exact: true }).click();
          if (javaScriptEnabled) {
            assert.equal(await page.locator('.certification-viewer').isVisible(), true);
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('.certification-viewer').isVisible(), false);
          } else assert.ok(page.url().endsWith('/standard-workplace-certificate-2026-049.png'));
        }
        if (file === 'farm.html') {
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'farm overflow');
          assert.equal(await page.locator('main iframe, main form').count(), 0, 'no invented maps or booking');
          const landscape = page.locator('.farm-landscape img');
          assert.equal(await page.locator('main img').count(), 1, 'one approved concept landscape');
          assert.equal(await landscape.getAttribute('src'), 'assets/images/location/farm-landscape-concept.webp');
          await landscape.evaluate(e => e.decode());
          assert.ok(await landscape.evaluate(e => Math.abs(e.clientWidth / e.clientHeight - e.naturalWidth / e.naturalHeight) < .03), 'landscape is not cropped');
          assert.equal(await page.locator('.farm-landscape figcaption').textContent(), '농장 풍경 일러스트');
          assert.equal(await page.locator('.farm-landscape .staged-photo-label').innerText(), '연출');
          assert.match(await page.locator('.farm-area').textContent(), /1만 평/);
          for (const action of await page.locator('main a.btn').all()) {
            assert.ok((await action.boundingBox()).height >= 48, 'farm actions retain touch targets');
            assert.equal(await action.evaluate(e => getComputedStyle(e).borderRadius), '8px');
          }
          assert.match(await page.locator('main').textContent(), /2년 연속 호박 재배 완료/);
          assert.match(await page.locator('main').textContent(), /야생다래 덕장 시설/);
          await page.screenshot({ path: `seo-qa-artifacts/farm-${width}-${javaScriptEnabled}.png`, fullPage: true });
          await page.getByRole('link', { name: '농장 이야기 살펴보기', exact: true }).click();
          assert.ok((await page.url()).endsWith('#farm-story'));
          const current = await page.locator('#farm-story').boundingBox();
          await page.waitForTimeout(400);
          assert.deepEqual(await page.locator('#farm-story').boundingBox(), current, 'farm layout stable');
          await page.getByRole('link', { name: '농장 관련 협력 문의', exact: true }).click();
          assert.ok((await page.url()).endsWith('/partnership#inquiry'));
          await page.waitForLoadState('load');
          assert.equal(await page.locator('form[name="taejang-inquiry"]').count(), 1);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'farm inquiry destination overflow');
          await page.goto(base + '/farm', { waitUntil: 'load' });
        }
        // Link checks above may navigate to a different page. Measure its
        // layout after its styles/images load, not at navigation commit.
        await page.waitForLoadState('load');
        const overflow = await page.evaluate(() => ({
          width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          elements: [...document.querySelectorAll('body *')].filter(element => {
            const rect = element.getBoundingClientRect(); return rect.right > innerWidth + 1;
          }).slice(0, 8).map(element => ({ tag: element.tagName, class: element.className, right: element.getBoundingClientRect().right }))
        }));
        assert.ok(overflow.scrollWidth <= overflow.width + 1, `${file} overflow at ${width}px JS=${javaScriptEnabled}: ${JSON.stringify(overflow)}`);
        if (file === 'about.html') await page.screenshot({ path: `seo-qa-artifacts/about-${width}-${javaScriptEnabled}.png`, fullPage: true });
      }
      await page.goto(base + '/', { waitUntil: 'load' });
      const partners = page.locator('.home-partners');
      const partnerNames = ['범한메카텍', '삼현', '청우비제이', '현대비앤지스틸'];
      assert.deepEqual(await partners.locator('li > span').allTextContents(), partnerNames);
      assert.doesNotMatch(await partners.textContent(), /사업·농업·지역 협력|경상남도|미담농원|류진농원|아름다운학교|미래진흥원|학사모/);
      assert.deepEqual(await partners.locator('h3').allTextContents(), ['공동출자기업']);
      assert.equal(await partners.getByRole('link', { name: '인증과 공동출자기업 소개 보기' }).getAttribute('href'), '/certifications');
      await partners.scrollIntoViewIfNeeded();
      const partnerLogos = partners.locator('.home-partner-logo img');
      assert.equal(await partnerLogos.count(), 4, 'each jointly investing company has a logo');
      for (const logo of await partnerLogos.all()) {
        await page.waitForFunction(image => image.currentSrc && image.complete, await logo.elementHandle(), {timeout: 8000});
        await logo.evaluate(image => image.decode());
        assert.ok(await logo.evaluate(image => image.naturalWidth > 0 && image.naturalHeight > 0), 'partner logo loads');
      }
      await page.screenshot({ path: `seo-qa-artifacts/home-partners-${width}-${javaScriptEnabled}.png`, fullPage: false });

      const contact = page.locator('#contact');
      const cards = contact.locator('.contact-direct .contact-action');
      assert.deepEqual(await cards.locator('.contact-action-label').allTextContents(), ['이메일 문의', '오시는 길', '자료실']);
      assert.equal(await cards.last().getAttribute('href'), '/library');
      assert.equal(await contact.locator('form').count(), 0, 'the home call to action links to the form');
      await contact.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `seo-qa-artifacts/home-contact-${width}-${javaScriptEnabled}.png`, fullPage: false });
      const trigger = contact.locator('.home-contact-cta a[href$="#inquiry"]');
      assert.equal(await trigger.count(), 1);
      assert.equal(await trigger.getAttribute('href'), '/partnership#inquiry');
      const leftBox = await contact.locator('.contact-actions').boundingBox();
      const buttonBox = await trigger.boundingBox();
      const ctaBox = await contact.locator('.home-contact-cta').boundingBox();
      const illustrationBox = await contact.locator('.home-contact-illustration').boundingBox();
      if (width > 760) {
        assert.ok(buttonBox.x >= leftBox.x + leftBox.width, 'inquiry button is to the right of the original contact block');
        assert.ok(Math.abs((ctaBox.y + ctaBox.height / 2) - (leftBox.y + leftBox.height / 2)) < 2, 'inquiry button and illustration form a centered group beside the cards');
      } else {
        assert.ok(buttonBox.y + buttonBox.height <= leftBox.y, 'mobile inquiry button precedes secondary links');
        await trigger.focus();
        await page.keyboard.press('Tab');
        assert.ok(await cards.first().evaluate(link => link === document.activeElement), 'Tab moves from inquiry to email');
      }
      assert.ok(illustrationBox.y >= buttonBox.y + buttonBox.height, 'illustration is below the button without covering it');
      const contactBox = await contact.boundingBox();
      assert.ok(illustrationBox.y + illustrationBox.height <= contactBox.y + contactBox.height, 'illustration stays inside the contact section');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'homepage contact and partners do not overflow');
      assert.equal(await page.locator('#home-inquiry-dialog').count(), 0);
      await trigger.click();
      assert.ok(page.url().endsWith('/partnership#inquiry'));
      assert.ok(await page.locator('#inquiry form[name="taejang-inquiry"]').isVisible());
      for (const client of javaScriptEnabled ? [false, true] : [false]) {
        await page.goto(base + '/promotion?id=' + id + (client ? '&client=1' : ''), { waitUntil: 'load' });
        await page.locator('h1').filter({ hasText: row.title }).waitFor();
        assert.equal(await page.locator('.article-body').textContent(), row.public_body);
        assert.equal(await page.locator('.article-header .lead').count(), 0);
        assert.match(await page.locator('meta[name="robots"]').getAttribute('content'), /^index/);
        assert.equal(await page.getByRole('link', { name: /공식 활동 기록:/ }).count(), 1);
        assert.match(await page.locator('.article-meta').textContent(), /홈페이지 등록일:/);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const before = await page.locator('.article').boundingBox();
        await page.waitForTimeout(300);
        assert.deepEqual(await page.locator('.article').boundingBox(), before);
      }
      await context.close();
    }
  }
  console.log('Public SEO: 320/390/786/1440px, JS on/off, SSR and browser fallback PASS');
} finally { await browser.close(); server.close(); }
