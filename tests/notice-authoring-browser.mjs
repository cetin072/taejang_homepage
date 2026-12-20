import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve('.');
const fixture = path.join(root, 'tests/browser/notice-authoring-ux-gate.html');
const output = process.env.NOTICE_QA_OUTPUT || path.join(os.tmpdir(), 'taejang-notice-444-qa');
const preview = process.env.PREVIEW_URL?.replace(/\/$/, '');
if (preview) assert.equal(new URL(preview).protocol, 'https:');
const temp = await mkdtemp(path.join(os.tmpdir(), 'taejang-notice-fixture-'));
let html = await readFile(fixture, 'utf8');
html = html.replace('<head>', `<head><base href="${pathToFileURL(path.dirname(fixture) + path.sep).href}">`);
if (preview) {
  html = html.replaceAll('src="../../app/assets/', `src="${preview}/app/assets/`)
    .replaceAll('href="../../app/assets/', `href="${preview}/app/assets/`)
    .replaceAll('href="../../staff/assets/', `href="${preview}/staff/assets/`);
}
const target = path.join(temp, 'notice.html');
await writeFile(target, html);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--allow-file-access-from-files'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });

async function verifyPortraitPhoto(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 1080;
    const paint = canvas.getContext('2d');
    paint.fillStyle = '#146342';
    paint.fillRect(0, 0, 360, 1080);
    paint.fillStyle = '#dfc859';
    paint.fillRect(0, 960, 360, 120);
    return canvas.toDataURL('image/png');
  });
  await page.locator('#notice-photo-input').setInputFiles({ name: '세로 포스터.png', mimeType: 'image/png',
    buffer: Buffer.from(dataUrl.split(',')[1], 'base64') });
  const preview = page.locator('#notice-preview');
  const button = preview.getByRole('button', { name: '공지 사진 크게 보기' });
  const thumbnail = button.locator('img');
  await thumbnail.scrollIntoViewIfNeeded();
  await thumbnail.evaluate(image => image.decode());
  assert.deepEqual(await preview.locator('h3 ~ div').evaluateAll(elements =>
    elements.map(element => element.className)), ['notice-photo-gallery', 'notice-body']);
  const dimensions = image => {
    const { width, height, bottom, right } = image.getBoundingClientRect();
    return { width, height, bottom, right, url: image.currentSrc };
  };
  const before = await thumbnail.evaluate(dimensions);
  assert.ok(Math.abs(before.height - before.width * 3) < 2, 'portrait preview keeps its full proportions');
  await button.press('Enter');
  const dialog = page.getByRole('dialog', { name: '공지 사진 크게 보기' });
  const expanded = dialog.locator('img');
  await expanded.evaluate(image => image.decode());
  const after = await expanded.evaluate(dimensions);
  assert.equal(after.url, before.url);
  assert.ok(Math.abs(after.height - after.width * 3) < 2, 'expanded portrait keeps its full proportions');
  assert.ok(after.bottom <= page.viewportSize().height && after.right <= page.viewportSize().width);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}

try {
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(target).href);
    await page.waitForFunction(() => /NOTICE_AUTHORING_UX_GATE_(PASS|FAIL)/.test(document.getElementById('result').textContent), null, { timeout: 20000 });
    const result = await page.locator('#result').innerText();
    assert.equal(result, 'NOTICE_AUTHORING_UX_GATE_PASS:' + width, result + '\n' + errors.join('\n'));
    assert.deepEqual(errors, []);
    console.log(result + (preview ? ':PREVIEW' : ':LOCAL'));
    if (width === 390) {
      await page.goto(pathToFileURL(target).href + '?missing-final');
      await page.waitForFunction(() => /NOTICE_AUTHORING_UX_GATE_(PASS|FAIL)/.test(document.getElementById('result').textContent), null, { timeout: 20000 });
      assert.equal(await page.locator('#result').innerText(), 'NOTICE_AUTHORING_UX_GATE_PASS:' + width);
      console.log('NOTICE_FINAL_RPC_MISSING_PASS:390');
    }
    await page.goto(pathToFileURL(target).href + '?capture');
    await page.waitForFunction(() => document.getElementById('result').textContent === 'NOTICE_CAPTURE_READY');
    assert.equal(await page.evaluate(() => document.documentElement.clientWidth), width);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 2), 'capture fits exact viewport');
    await page.screenshot({ path: path.join(output, `notice-${width}.png`), fullPage: true });
    await verifyPortraitPhoto(page);
    console.log(`NOTICE_PORTRAIT_PHOTO_PASS:${width}`);
    await context.close();
  }
  const page = await browser.newPage();
  const file = name => pathToFileURL(path.resolve(name)).href;
  await page.goto(pathToFileURL(target).href+'?capture');
  await page.waitForFunction(() => document.querySelector('#result').textContent === 'NOTICE_CAPTURE_READY');
  await page.addScriptTag({url:file('assets/js/promotion-document.js')});
  await page.addScriptTag({url:file('app/assets/promotion-visual-editor.js')});
  await page.evaluate(() => {
    const original = TaejangApp.rpc;
    TaejangApp.rpc = (name, args) => original(name === 'save_formatted_notice' ? 'save_notice' : name, args);
    TaejangNoticeMedia.upload = async (id, file, key) => ({storage_path:id+'/123-'+key+'.png',mime_type:file.type});
    window.confirm = () => true;
    TaejangNoticeAdmin.setView('create');
  });
  const body = page.getByRole('textbox',{name:'공지 내용',exact:true});
  await page.locator('#notice-title-input').fill('사진과 링크');
  await body.fill('교육 안내');
  await body.press('End');
  await body.press('Enter');
  await page.locator('#notice-photo-input').setInputFiles({name:'a_clean_bold_poster.png',mimeType:'image/png',buffer:Buffer.from('photo')});
  const picker = page.getByLabel('본문에 넣을 사진');
  await picker.locator('option').nth(1).waitFor({state:'attached'});
  await picker.selectOption({index:1});
  await page.getByRole('button',{name:'본문에 사진 넣기',exact:true}).click();
  const caption = body.getByLabel('사진 캡션 (선택)');
  assert.equal(await caption.inputValue(), '');
  const previewCaption = page.locator('#notice-preview figcaption');
  assert.equal(await previewCaption.count(), 0);
  assert.ok(!(await page.locator('#notice-body').inputValue()).includes('a_clean_bold_poster'));
  await caption.fill('첫 설명');
  await previewCaption.waitFor();
  assert.equal(await previewCaption.innerText(), '첫 설명');
  await caption.fill('');
  await previewCaption.waitFor({state:'detached'});
  await caption.fill('현장 <교육> & 안내');
  // End alone targets the current line, which can precede the image after caption editing.
  await body.press('Control+End');
  await body.press('Enter');
  await page.evaluate(() => { window.prompt = () => 'https://example.org/class'; });
  await page.getByRole('button',{name:'링크',exact:true}).click();
  await page.locator('#notice-publish').click();
  await page.waitForFunction(() => rows.some(row => row.status === 'published'));
  const result = await page.evaluate(async () => {
    const item = await TaejangApp.rpc('get_my_notice_detail',{p_notice_id:rows.at(-1).id});
    const detail = TaejangNoticeMedia.detailBody(item);
    await new Promise(resolve => setTimeout(resolve,20));
    const link = detail.querySelector('a');
    const img = detail.querySelector('img');
    const old = TaejangNoticeMedia.detailBody({body_easy:'기존 안내 https://example.org/old.'});
    return {caption:detail.querySelector('figcaption')?.textContent,href:link?.href,ordered:!!(img?.compareDocumentPosition(link)&Node.DOCUMENT_POSITION_FOLLOWING),
      inlineButton:img?.closest('button')?.getAttribute('aria-label'),
      photos:detail.querySelectorAll('img').length, old:old.querySelector('a')?.href,
      serialized:item.body_document,plain:item.body_easy};
  });
  assert.equal(result.caption,'현장 <교육> & 안내');
  assert.ok(!result.serialized.includes('a_clean_bold_poster'));
  assert.equal(result.href,'https://example.org/class');
  assert.equal(result.old,'https://example.org/old');
  assert.equal(result.photos,1);
  assert.ok(result.ordered);
  assert.match(result.inlineButton, /크게 보기/);
  assert.ok(!result.serialized.includes('blob:') && !result.serialized.includes('token='));
  assert.match(result.plain,/교육 안내/);
  await page.locator('#notice-admin-list').getByRole('button',{name:'공지 수정',exact:true}).first().click();
  await caption.waitFor();
  assert.equal(await caption.inputValue(),'현장 <교육> & 안내');
  await caption.fill('   ');
  await previewCaption.waitFor({state:'detached'});
  await page.locator('#notice-save-existing').click();
  await page.waitForFunction(() => !rows.at(-1).body_document.includes('현장'));
  const cleared = await page.evaluate(async () => {
    const detail = TaejangNoticeMedia.detailBody(rows.at(-1));
    await new Promise(resolve => setTimeout(resolve,20));
    return [detail.querySelectorAll('img').length,detail.querySelectorAll('figcaption').length,rows.at(-1).media[0].alt_text];
  });
  assert.deepEqual(cleared,[1,0,'공지 사진']);
  console.log('NOTICE_VISUAL_AUTHORING_PASS');
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
console.log('NOTICE_AUTHORING_BROWSER_PASS');
