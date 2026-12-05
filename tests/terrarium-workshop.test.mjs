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

test('preview has nine real-photo cards, one per work, and no unconfirmed measurements or prices', async () => {
  await withPublishDirectory(async (dir, html) => {
    const checked = structuredClone(data);
    checked.products[0].size = '20 × 30cm';
    checked.products[0].price = 123456;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'deploy-preview' }, checked);
    const page = await html();
    assert.match(page, /name="robots" content="noindex,nofollow"/);
    assert.equal([...page.matchAll(/data-work="(\d+)"/g)].length, 9);
    assert.equal(new Set([...page.matchAll(/data-work="(\d+)"/g)].map(match => match[1])).size, 9);
    assert.deepEqual([...page.matchAll(/data-work="(\d+)"[\s\S]*?class="tw-card-meta">관리 (쉬움|보통)/g)]
      .map(([, id, care]) => [id, care]),
    ['08', '15', '09', '06', '03', '01', '11', '12', '07'].map((id, index) => [id, index < 5 ? '쉬움' : '보통']));
    assert.doesNotMatch(page, /20 × 30cm|123,456원|<dt>(크기|가격)<\/dt>|styling-|>준비 중<|https:\/\/smartstore\.naver\.com\//);
    assert.match(page, /<dt>출고<\/dt><dd>주문 후 7일 안에 출고<\/dd>/);
    assert.match(page, /data-terrarium-preview/);
    assert.match(page, /<button class="product-inquiry-submit" type="submit" disabled>/);
    const work11 = page.split('data-work="11"')[1].split('data-work="12"')[0];
    const work12 = page.split('data-work="12"')[1].split('data-work="07"')[0];
    assert.doesNotMatch(work11, /source-11-b\.webp/);
    assert.match(work12, /source-11-b\.webp/);
    assert.match(work12, /갈색 타원 수반에 야자 잎과 판다 장식을 배치한 테라리움/);
    for (const [, url, width, height, alt] of page.matchAll(/<img src="([^"]+)" width="([^"]+)" height="([^"]+)" alt="([^"]+)"/g)) {
      const file = await readFile(path.join(dir, url));
      assert.equal(file.toString('ascii', 8, 12), 'WEBP');
      assert.ok(Number(width) > 0 && Number(height) > 0 && alt.length > 0);
    }
  });
});

test('production uses the existing page until product, location and all three process criteria are met', async () => {
  await withPublishDirectory(async (dir, html) => {
    const approved = structuredClone(data);
    const storeUrl = 'https://smartstore.naver.com/testing/products/123';
    const firstThree = approved.products.slice(0, 3);
    for (const product of firstThree) Object.assign(product, { price: 55000, storeUrl });
    approved.hero.placedInSpaceApproved = true;
    for (const step of approved.process.slice(0, 2)) step.approved = true;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    approved.process[2].approved = true;
    firstThree[2].storeUrl = 'https://unverified.example/product';
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    firstThree[2].storeUrl = storeUrl;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    const release = await html();
    assert.equal([...release.matchAll(/data-work="(\d+)"/g)].length, 3);
    assert.match(release, /55,000원/);
    assert.match(release, /name="robots" content="index,follow"/);
    assert.match(release, /스마트스토어에서 구매/);
    assert.doesNotMatch(release, /data-terrarium-preview|<dt>크기<\/dt>/);
  });
});
