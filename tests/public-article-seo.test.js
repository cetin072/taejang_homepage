#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const test = require('node:test');

const repo = path.resolve(__dirname, '..');
const source = { window: {} };
vm.runInNewContext(readFileSync(path.join(repo, 'assets/js/content.js'), 'utf8'), source);
const approved = ['activities', 'workplace'].flatMap(type => source.window.TAEJANG_CONTENT[type]
  .filter(item => item.status === 'published').map(item => ({ type, item })));

test('published activity and workplace stories are crawlable without JS', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'taejang-articles-'));
  const dist = path.join(folder, 'dist');
  try {
    const run = spawnSync(process.execPath, ['scripts/build-netlify-publish.mjs'], {
      cwd: repo,
      env: { ...process.env, TAEJANG_PUBLISH_DIR: dist },
      encoding: 'utf8'
    });
    assert.equal(run.status, 0, run.stdout + '\n' + run.stderr);
    assert.ok(run.stdout.includes(`Generated ${approved.length} search-ready public article pages`));

    const pages = [
      'activities/environment-cleanup-third.html',
      'activities/environment-cleanup-first.html',
      'workplace/minhwa-one-stroke.html',
      'workplace/packing-care.html'
    ];
    for (const route of pages) {
      assert.ok(existsSync(path.join(dist, route)), 'Missing article: ' + route);
      const html = readFileSync(path.join(dist, route), 'utf8');
      assert.match(html, /<base href="\/">/, 'Nested article assets remain site-relative');
      assert.ok(html.includes('href="/' + route.slice(0,-5) + '#main-content"'), 'skip link stays on its article');
      assert.match(html, new RegExp('<link rel="canonical" href="https://taejang.co.kr/' + route.slice(0,-5) + '">'));
      assert.match(html, new RegExp('<meta property="og:url" content="https://taejang.co.kr/' + route.slice(0,-5) + '">'));
      assert.match(html, /<meta property="og:type" content="article">/);
      assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
      assert.match(html, /"@type":"Article"/);
      assert.match(html, /<h1(?: [^>]*)?>[^<]+<\/h1>/);
      if (route === 'workplace/packing-care.html') {
        assert.match(html, /class="article packing-article"/);
        assert.equal((html.match(/<li><span aria-hidden="true">0[1-4]<\/span>/g) || []).length, 4);
        assert.match(html, /포장 작업을 표현한 일러스트/);
        assert.match(html, /href="\/workplace\/packing-care#packing-process"/);
        assert.match(html, /href="\/workplace#workplace-jobs"/);
        for (const section of source.window.TAEJANG_CONTENT.workplace.find(item => item.id === 'packing-care').sections) {
          for (const paragraph of section.paragraphs) assert.ok(html.includes(paragraph), 'packing landing preserves approved content');
        }
      } else assert.match(html, /class="article-body"/);
      assert.doesNotMatch(html, /<script src="assets\/js\/listing.js"/);
      assert.match(html, /<script src="assets\/js\/public-share.js"><\/script>/);
      assert.match(html, /assets\/css\/public-share\.css/);
      assert.doesNotMatch(html, /<h1>요청한 글을 찾을 수 없습니다<\/h1>/);
    }

    const monthOnly = readFileSync(path.join(dist, 'activities/staff-birthday-2026-08.html'), 'utf8');
    assert.doesNotMatch(monthOnly, /"datePublished":"2026-08"/, 'Do not invent a day for month-only stories');

    const cleanup = readFileSync(path.join(dist, pages[0]), 'utf8');
    assert.match(cleanup, /<title>환경정화와 버스킹 공연을 함께한 하루 \| 농업회사법인 태장 주식회사<\/title>/);
    assert.match(cleanup, /<meta property="og:image" content="https:\/\/taejang.co.kr\/assets\/images\/archive\/environment-cleanup-third.webp">/);
    assert.match(cleanup, /2026년 9월 22일 세 번째 지역사회 환경정화 활동을 진행했습니다/);
    assert.match(cleanup, /<time datetime="2026-09-22">2026.09.22<\/time>/);

    const map = readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
    for (const route of pages) {
      assert.ok(map.includes('<loc>https://taejang.co.kr/' + route.slice(0,-5) + '</loc>'));
    }
    const publicPages = readdirSync(dist).filter(file => file.endsWith('.html')
      && !['404.html', 'thanks.html', 'promotion.html','worklog.html','account-deletion.html','employee-app-privacy.html'].includes(file));
    for (const page of publicPages) {
      const url = 'https://taejang.co.kr/' + (page === 'index.html' ? '' : page.slice(0,-5));
      assert.ok(map.includes('<loc>' + url + '</loc>'), 'published page belongs in sitemap: ' + page);
    }
    const { products, productPath } = require('../assets/js/resources-catalog.js');
    const hub = readFileSync(path.join(dist, 'resources.html'), 'utf8');
    assert.ok(products.length >= 17);
    for (const item of products) {
      const route = productPath(item);
      const html = readFileSync(path.join(dist, route + '.html'), 'utf8');
      const url = 'https://taejang.co.kr' + route;
      assert.ok(hub.includes('href="' + route + '"'));
      assert.ok(map.includes('<loc>' + url + '</loc>'));
      assert.ok(html.includes('rel="canonical" href="' + url + '"'));
      assert.ok(html.includes('href="/resources#' + (item.cat === '단체' ? 'teams/' : '') + item.id + '"'));
      assert.equal(html.match(/<h1\b/g)?.length, 1);
      assert.ok(html.includes('data-inquiry="' + item.id + '"') && html.includes('<dialog aria-labelledby="catalog-title">')
        && html.includes('src="/assets/js/resources-catalog.js"'), 'the inquiry form opens on the product page');
      if (item.cat === '클래스') {
        for (const id of ['finish', 'steps', 'included', 'teacher', 'apply', 'place', 'faq', 'compare'])
          assert.ok(html.includes('id="class-' + id + '"'), route + ' explains ' + id);
        for (const other of products.filter(x => x.cat === '클래스' && x !== item))
          assert.ok(html.includes('href="' + productPath(other) + '"'), 'classes can be compared');
        for (const [, file] of html.matchAll(/<img src="(\/[^"]+)"/g)) assert.ok(existsSync(path.join(dist, file)), file);
      }
      const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'];
      const entity = graph.find(node => ['Product', 'Service'].includes(node['@type']));
      assert.equal(entity.url, url);
      assert.ok(existsSync(path.join(dist, new URL(entity.image).pathname)), entity.image);
      if (entity['@type'] === 'Product') {
        assert.equal(entity.offers.price, item.price);
        assert.equal(entity.offers.priceCurrency, 'KRW');
        assert.ok(html.includes(item.price.toLocaleString('ko-KR') + '원'));
      }
    }
    assert.equal((map.match(/<url>/g) || []).length, publicPages.length + approved.length + products.length,
      'Sitemap includes one generated URL for each approved article and catalog detail');
    const redirects = readFileSync(path.join(dist, '_redirects'), 'utf8').trim().split(/\r?\n/);
    assert.equal(redirects.filter(line => line.includes(' id=')).length, approved.length*2);
    for (const { type, item } of approved) {
      const route = `${type}/${item.id}.html`;
      assert.ok(existsSync(path.join(dist, route)), 'Every published article exists as HTML: ' + route);
      assert.ok(map.includes('<loc>https://taejang.co.kr/' + route.slice(0,-5) + '</loc>'));
      assert.ok(redirects.includes(`/${type}.html id=${item.id} /${route.slice(0,-5)} 301!`),
        'Legacy ?id= safely redirects to published canonical URL: ' + route);
    }
    assert.doesNotMatch(map, /blog\.naver\.com|youtube\.com|\/staff\//, 'No external or private URLs');

    const archive = readFileSync(path.join(dist, 'archive.html'), 'utf8');
    const snapshot = JSON.parse(archive.match(/id="archive-snapshot">([\s\S]*?)<\/script>/)[1]);
    assert.ok(snapshot.some(item => item.detailUrl === 'activities/environment-cleanup-third'), 'older approved stories remain available to archive search and pagination');
    assert.equal((archive.match(/data-static-fallback-card/g) || []).length, 12);
    const community = readFileSync(path.join(dist, 'community-esg.html'), 'utf8');
    assert.match(community, /href="\/activities\/environment-cleanup-sixth"/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
