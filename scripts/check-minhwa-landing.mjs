import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderMinhwaGallery } from './render-minhwa-gallery.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'minhwa-'));
const page = 'minhwa-gallery.html';
const art = 'assets/images/minhwa';
try {
  const works = JSON.parse(await readFile('scripts/data/minhwa-works.json', 'utf8'));
  await mkdir(path.join(root, art), { recursive: true });
  await copyFile(page, path.join(root, page));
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
  assert.equal((html.match(/class="mh-artwork"/g) || []).length, 10);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), id);
  for (const work of works) {
    assert.ok(ids.includes(work.id));
    assert.ok(html.includes('data-inquiry-work="' + work.title + '"'));
  }
  assert.deepEqual([...html.matchAll(/<section\b[^>]* id="(mh-[^"]+)"/g)].map(m => m[1]),
    ['mh-gallery', 'mh-artist', 'mh-story', 'mh-goods', 'mh-programs', 'mh-contact']);
  assert.doesNotMatch(html, /교체 예정|콘셉트 이미지|전시 준비 중|사진 필요|자회사형|<blockquote><\/blockquote>/);
  for (const match of html.matchAll(/<img\b[^>]*>/g)) assert.match(match[0], /alt="[^"]+"/);
  // Exercise both sides of the publication guard with temporary fixture copies.
  await copyFile(path.join(art, 'minhwa-concept-tiger-full.webp'), path.join(root, art, works[0].id + '.webp'));
  await assert.rejects(renderMinhwaGallery(root, { CONTEXT: 'production' }), /temporary Minhwa artwork/);
  for (const work of works) {
    await copyFile('assets/images/workplace/minhwa-fish-scale-painting.webp', path.join(root, art, work.id + '.webp'));
  }
  await copyFile(page, path.join(root, page));
  await renderMinhwaGallery(root, { CONTEXT: 'production' });
  const publicHtml = await readFile(path.join(root, page), 'utf8');
  assert.equal((publicHtml.match(/class="mh-artwork"/g) || []).length, 10);
  console.log('PASS Minhwa gallery, image slots, inquiry links, preview sharing and production guard');
} finally {
  await rm(root, { recursive:true, force:true });
}
