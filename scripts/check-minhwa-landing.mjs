import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, copyFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderMinhwaGallery } from './render-minhwa-gallery.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'minhwa-'));
const page = 'minhwa-gallery.html';
const art = 'assets/images/minhwa';
try {
  const works = JSON.parse(await readFile('scripts/data/minhwa-works.json', 'utf8'));
  await mkdir(path.join(root, art), { recursive: true });
  await mkdir(path.join(root, 'assets/css'), { recursive: true });
  await copyFile(page, path.join(root, page));
  await copyFile(path.join(art, 'studio-color.webp'), path.join(root, art, 'studio-color.webp'));
  for (const work of works) {
    const name = path.join(art, work.id + '.webp');
    await copyFile(name, path.join(root, name));
    const bytes = await readFile(name);
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
    assert.ok(bytes.length < 260_000, name);
  }
  await renderMinhwaGallery(root, { CONTEXT: 'deploy-preview', DEPLOY_PRIME_URL: 'https://preview.example' });
  const html = await readFile(path.join(root, page), 'utf8');
  assert.match(html, /og:image" content="https:\/\/preview.example\/assets\/images\/minhwa\/minhwa-work-01.webp"/);
  assert.match(html, /<title>미담 서정희의 민화 작업실 \| 태장<\/title>/);
  assert.equal((html.match(/class="mh-artwork"/g) || []).length, works.length);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), id);
  for (const work of works) {
    assert.ok(ids.includes(work.id));
    assert.ok(html.includes('data-inquiry-work="' + work.title + '"'));
  }
  assert.deepEqual([...html.matchAll(/<section\b[^>]* id="(mh-[^"]+)"/g)].map(m => m[1]),
    ['mh-artist', 'mh-gallery', 'mh-goods', 'mh-story', 'mh-contact']);
  assert.doesNotMatch(html, /교체 예정|콘셉트 이미지|전시 준비 중|사진 필요|자회사형|<blockquote><\/blockquote>/);
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    assert.match(tag, /alt="[^"]+"/);
    assert.match(tag, /width="[1-9]\d*" height="[1-9]\d*"/);
  }
  // Use independent copies so later photography and catalog edits don't change the release tests.
  const list = path.join(root, 'test-works.json');
  const photo = 'assets/images/workplace/main-workspace.webp';
  const sample = path.join(art, 'minhwa-concept-tiger-full.webp');
  const legacyHtml = await readFile('scripts/data/minhwa-published/minhwa-gallery.html', 'utf8');
  const legacyCss = await readFile('scripts/data/minhwa-published/minhwa-gallery.css', 'utf8');
  const seven = [1, 2, 4, 5, 7, 9, 10].map(i => ({
    id: 'minhwa-work-' + String(i).padStart(2, '0'),
    title: '확인 작품 ' + i, creator: i === 4 ? '작가·직원 공동 제작' : '미담 서정희'
  }));
  Object.assign(seven[0], { year: 2025, medium: '한지에 채색 & 먹', size: '60 × 90 cm' });
  seven[1].material = '장지에 채색';
  seven.find(work => work.id === 'minhwa-work-04').lineArtist = '미담 서정희';
  seven.find(work => work.id === 'minhwa-work-04').colorArtist = '태장 직원';
  const unlisted = 'minhwa-work-03.webp';
  async function production(selected, { sampleAt, missingAt, publish = false } = {}) {
    await copyFile(page, path.join(root, page));
    await copyFile('assets/css/minhwa-gallery.css', path.join(root, 'assets/css/minhwa-gallery.css'));
    await copyFile(photo, path.join(root, art, unlisted));
    for (const [i, work] of selected.entries()) {
      const file = path.join(root, art, work.id + '.webp');
      if (i === missingAt) await rm(file, { force: true });
      else await copyFile(i === sampleAt ? sample : photo, file);
    }
    await writeFile(list, JSON.stringify(selected));
    await renderMinhwaGallery(root, { CONTEXT: 'production' }, list, profileFile);
    const output = await readFile(path.join(root, page), 'utf8');
    const style = await readFile(path.join(root, 'assets/css/minhwa-gallery.css'), 'utf8');
    const assets = (await readdir(path.join(root, art))).filter(f => /^minhwa-work-/.test(f)).sort();
    assert.match(output, /name="robots" content="index, follow"/);
    if (!publish) {
      assert.equal(output, legacyHtml);
      assert.equal(style, legacyCss);
      assert.deepEqual(assets, []);
      return;
    }
    assert.deepEqual(assets, selected.map(w => w.id + '.webp').sort());
    assert.equal((output.match(/class="mh-artwork"/g) || []).length, selected.length);
    assert.ok(!output.includes(unlisted));
    const coverFixture = selected.find(work => work.id === 'minhwa-work-01');
    const credit = coverFixture.colorArtist ? '선 미담 서정희 · 색 태장 직원' : '미담 서정희';
    assert.ok(output.includes('<figcaption>확인 작품 1 · ' + credit + '<span'));
    const coverCard = output.split('class="mh-artwork" id="minhwa-work-01"')[1].split('</details>')[0];
    assert.match(coverCard, /확인 작품 1<\/span><span class="art-year"> · 2025<\/span><\/h3>/);
    assert.match(coverCard.split('</summary>')[0], /class="art-material">한지에 채색 &amp; 먹</);
    assert.doesNotMatch(coverCard.split('</summary>')[0], /미담|60 ×/);
    assert.ok(coverCard.includes('<p class="art-credit">' + (coverFixture.colorArtist ? credit : credit + ' 작') + '</p><p>2025</p><p>한지에 채색 &amp; 먹</p><p>60 × 90 cm</p>'));
    assert.match(output, /class="art-material">장지에 채색</);
    const jointCard = output.split('class="mh-artwork" id="minhwa-work-04"')[1].split('</details>')[0];
    assert.match(jointCard, /<p class="art-credit">선 미담 서정희 · 색 태장 직원<\/p>/);
    assert.doesNotMatch(jointCard, /art-year|<p><\/p>|작가·직원 공동 제작/);
    assert.match(output, /<blockquote>“인용 검수”<\/blockquote>/);
    assert.match(output, /<blockquote>“공예 &amp; 인용”<\/blockquote>/);
    assert.notEqual(style, legacyCss);
    assert.ok(output.includes('src="assets/images/minhwa/studio-space.webp"'));
    assert.ok(!output.includes('작가 확인 전 초안'));
    assert.equal(output.includes('preview-studio-'), false);
    assert.equal(output.includes('class="mh-more"'), selected.length > 6);
  }
  const photoKeys = ['hands', 'craft', 'outline', 'color', 'finish', 'space'];
  const portrait = path.join(root, art, 'studio-hands.webp');
  for (const key of photoKeys) await copyFile(photo, path.join(root, art, 'studio-' + key + '.webp'));
  const profileFile = path.join(root, 'profile.json');
  const profile = JSON.parse(await readFile('scripts/data/minhwa-profile.json', 'utf8'));
  await writeFile(profileFile, JSON.stringify({ ...profile, quotesApproved: false, quote: '미승인 약력 인용', craftQuote: '미승인 공예 인용' }));
  await copyFile(page, path.join(root, page));
  await renderMinhwaGallery(root, { CONTEXT: 'deploy-preview' }, undefined, profileFile);
  assert.doesNotMatch(await readFile(path.join(root, page), 'utf8'), /미승인|<blockquote>“”/);
  await writeFile(profileFile, JSON.stringify({ ...profile, artistApproved: false }));
  await production(seven);
  await writeFile(profileFile, JSON.stringify({ ...profile, artistApproved: true, quotesApproved: true, quote: '인용 검수', craftQuote: '공예 & 인용' }));
  await rm(portrait);
  await production(seven);
  await copyFile('scripts/data/minhwa-studio-preview/studio-hands.webp', portrait);
  await production(seven);
  await copyFile(photo, portrait);
  const wall = path.join(root, art, 'studio-space.webp');
  await rm(wall);
  await production(seven);
  await copyFile(photo, wall);
  const craft = path.join(root, art, 'studio-craft.webp');
  await rm(craft);
  await production(seven);
  await copyFile(photo, craft);
  const coloring = path.join(root, art, 'studio-color.webp');
  await rm(coloring);
  await production(seven);
  await copyFile('assets/images/workplace/minhwa-fish-scale-painting.webp', coloring);
  await production(seven);
  await copyFile(photo, coloring);
  await production(seven, { publish: true });
  await production([]);
  await production(seven.slice(0, 2));
  await production(seven, { sampleAt: 6 });
  await production(seven, { missingAt: 2 });
  await production(seven.slice(1));
  await writeFile(path.join(root, art, 'studio-gift.webp'), 'invalid optional photo');
  await production(seven.slice(0, 3), { publish: true });
  await production([...seven.slice(1), seven[0]], { publish: true });
  await production([{ ...seven[0], lineArtist: '미담 서정희', colorArtist: '태장 직원' }, ...seven.slice(1)], { publish: true });
  console.log('PASS Minhwa gallery, image slots, inquiry links, preview sharing and production guard');
} finally {
  await rm(root, { recursive:true, force:true });
}
