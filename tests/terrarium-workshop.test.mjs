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

test('v2 preview shows the photos and sales links without publishing prices or store names', async () => {
  await withPublishDirectory(async (dir, html) => {
    await renderTerrariumWorkshop(dir, { CONTEXT: 'deploy-preview' }, data);
    const page = await html();
    assert.match(page, /name="robots" content="noindex,nofollow"/);
    assert.doesNotMatch(page, /(?:[0-9][0-9,]*원|class="price"|dPrice|지리산아래|다같이산다|파손 걱정|전액 환불)/);
    assert.match(page, /class="product-store" href="https:\/\/smartstore\.naver\.com\/kimkoonfarm"[^>]*>공식 판매처 ↗/);
    assert.equal(new Set([...page.matchAll(/data-work="(\d+)"/g)].map(match => match[1])).size, 9);
    assert.doesNotMatch(page, /예시|약 2시간|4회 과정|<dt>무게|<dt>크기|data-store|href="#"/);
    assert.match(page, /data-terrarium-preview/);
    assert.match(page, /type="submit" disabled/);
    const panda = page.split('data-work="12"')[1].split('data-work="07"')[0];
    assert.match(panda, /gallery-11-b.webp/);
    assert.match(panda, /source-11-b.webp/);
    assert.equal([...page.matchAll(/source-11-b.webp/g)].length, 1);
    assert.equal((page.match(/class="c-more">자세히 보기 →/g) ?? []).length, 9);
    assert.match(page, /href="https:\/\/smartstore\.naver\.com\/kimkoonfarm"[^>]*>스토어 ↗/);
    assert.doesNotMatch(page, /작품 상담|키트 상담|구매 상담|상담 신청|class="view"|창원 태장 작업실에서 손으로 담는/);
    assert.match(page, /id="productAction" data-kind="작품 주문">주문 상담/);
    assert.match(page, /계좌이체로 결제합니다/);
    assert.match(page, /세금계산서 또는 현금영수증/);
    assert.match(page, /판매처에서 제공하는 결제 수단/);
    assert.match(page, /name="inquiry-topic" value="작품 주문"/);
    assert.match(page, /hero-mobile.webp/);
    assert.match(page, /strip-08.webp/);
  });
});

test('production uses the existing page until product, location, process and gallery photo criteria are met', async () => {
  await withPublishDirectory(async (dir, html) => {
    const approved = structuredClone(data);
    const storeUrl = 'https://smartstore.naver.com/testing/products/123';
    const firstThree = approved.products.slice(0, 3);
    for (const product of firstThree) Object.assign(product, { price: 55000, storeUrl });
    approved.placedInSpaceApproved = true;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    approved.processPhotosApproved = true;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    approved.galleryPhotosApproved = true;
    firstThree[2].storeUrl = 'https://unverified.example/product';
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    assert.equal(await html(), 'published terrarium');
    firstThree[2].storeUrl = storeUrl;
    await renderTerrariumWorkshop(dir, { CONTEXT: 'production' }, approved);
    const release = await html();
    assert.equal([...release.matchAll(/data-work="(\d+)"/g)].length, 3);
    assert.doesNotMatch(release, /55,?000원|class="price"|dPrice/);
    assert.match(release, /name="robots" content="index,follow"/);
    assert.match(release, /class="product-store" href="https:\/\/smartstore\.naver\.com\/testing\/products\/123"[^>]*>공식 판매처 ↗/);
    assert.doesNotMatch(release, /미리보기에서는 상담이 접수되지 않습니다|type="submit" disabled|data-terrarium-preview|<dt>크기<\/dt>/);
  });
});

test('product dimensions appear independently when measurements are supplied', async () => {
  await withPublishDirectory(async (dir, html) => {
    const measured = structuredClone(data);
    measured.products[0].size = '가로 30cm';
    measured.products[1].weight = '2.4kg';
    await renderTerrariumWorkshop(dir, { CONTEXT: 'deploy-preview' }, measured);
    const page = await html();
    assert.deepEqual(page.match(/<dt>(크기|무게)<\/dt><dd>[^<]*<\/dd>/g),
      ['<dt>크기</dt><dd>가로 30cm</dd>', '<dt>무게</dt><dd>2.4kg</dd>']);
    for (const [image] of page.matchAll(/<img [^>]*src="[^"]+"[^>]*>/g)) {
      assert.match(image, /width="[1-9]\d*" height="[1-9]\d*"/);
    }
  });
});
