import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { renderTerrariumWorkshop } from '../scripts/render-terrarium-workshop.mjs';

const data = JSON.parse(await readFile(new URL('../scripts/terrarium/terrarium-products.json', import.meta.url), 'utf8'));

async function withPublishDirectory(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'terrarium-workshop-'));
  try {
    await cp('assets/images/terrarium', path.join(dir, 'assets/images/terrarium'), { recursive: true });
    await writeFile(path.join(dir, 'terrarium.html'), 'published terrarium');
    await run(dir, () => readFile(path.join(dir, 'terrarium.html'), 'utf8'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('v2 preview displays confirmed prices, correct photos and working consultation targets', async () => {
  await withPublishDirectory(async (dir, html) => {
    await renderTerrariumWorkshop(dir, { CONTEXT: 'deploy-preview' }, data);
    const page = await html();
    assert.match(page, /name="robots" content="noindex,nofollow"/);
    const prices = [...page.matchAll(/class="price">([0-9,]+원)</g)].map(match => match[1]);
    assert.deepEqual(prices, ['129,000원','119,000원','109,000원','89,000원','79,000원','69,000원','59,000원','59,000원','49,000원']);
    assert.equal(new Set([...page.matchAll(/data-work="(\d+)"/g)].map(match => match[1])).size, 9);
    assert.doesNotMatch(page, /예시|약 2시간|4회 과정|<dt>크기|data-store|href="#"/);
    assert.match(page, /data-terrarium-preview/);
    assert.match(page, /type="submit" disabled/);
    const panda = page.split('data-work="12"')[1].split('data-work="07"')[0];
    assert.match(panda, /styling-11-b.webp/);
    assert.match(panda, /source-11-b.webp/);
    assert.equal([...page.matchAll(/source-11-b.webp/g)].length, 1);
    assert.equal((page.match(/class="c-more">자세히 보기 →/g) ?? []).length, 9);
    assert.match(page, /href="https:\/\/smartstore\.naver\.com\/kimkoonfarm"[^>]*>스토어 ↗/);
    assert.doesNotMatch(page, /작품 상담|키트 상담|구매 상담|상담 신청|class="view"|창원 태장 작업실에서 손으로 담는/);
    assert.match(page, /id="productAction">상담/);
    assert.match(page, /hero-mobile.webp/);
    assert.match(page, /strip-08.webp/);
  });
});

test('production uses the existing page until product, location and all three process criteria are met', async () => {
  await withPublishDirectory(async (dir, html) => {
    const approved = structuredClone(data);
    const storeUrl = 'https://smartstore.naver.com/testing/products/123';
    const firstThree = approved.products.slice(0, 3);
    for (const product of firstThree) Object.assign(product, { price: 55000, storeUrl });
    approved.placedInSpaceApproved = true;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    approved.processPhotosApproved = true;
    firstThree[2].storeUrl = 'https://unverified.example/product';
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    firstThree[2].storeUrl = storeUrl;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    const release = await html();
    assert.equal([...release.matchAll(/data-work="(\d+)"/g)].length, 3);
    assert.match(release, /55,000원/);
    assert.match(release, /name="robots" content="index,follow"/);
    assert.match(release, /class="product-store"[^>]+>스토어 ↗/);
    assert.doesNotMatch(release, /미리보기에서는 상담이 접수되지 않습니다|type="submit" disabled|data-terrarium-preview|<dt>크기<\/dt>/);
  });
});
