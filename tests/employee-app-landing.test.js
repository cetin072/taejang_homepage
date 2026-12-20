#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const page = read('employee-app.html');
const main = page.match(/<main\b[\s\S]*?<\/main>/)?.[0] || '';
const css = read('assets/css/employee-app.css');

test('landing is static, reachable, and retains shared public navigation', () => {
  const home = read('index.html');
  const build = read('scripts/build-netlify-publish.mjs');
  const sitemap = read('sitemap.xml');
  const testManifest = read('scripts/test-manifest.mjs');
  assert.match(home, /<footer class="footer">[\s\S]*?<a href="resources\.html">서비스·상품<\/a>/);
  assert.match(read('resources.html'), /href="employee-app\.html"/, "resource hub retains the app entry");
  assert.equal((home.match(/class="resources-nav"/g) || []).length, 2);
  assert.match(build, /'employee-app\.html'/);
  assert.match(sitemap, /<loc>https:\/\/taejang\.co\.kr\/employee-app<\/loc>/);
  assert.match(testManifest, /'tests\/employee-app-landing\.test\.js'/);
  for (const target of ['about.html', 'business.html', 'workplace.html', 'archive.html', 'partnership.html']) {
    assert.ok(page.includes('href="' + target + '"'), 'public navigation is missing ' + target);
  }
  assert.match(page, /href="assets\/css\/styles\.css"/);
  assert.match(page, /href="assets\/css\/employee-app\.css"/);
  assert.match(page, /src="assets\/js\/site\.js"/);
  const mobile = page.match(/<nav class="mobile-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0] || '';
  assert.match(mobile, /href="resources\.html"/, 'mobile menu has the resource library');
  assert.doesNotMatch(mobile, /href="staff\/"/, 'mobile menu omits staff sign-in');
  assert.match(page, /class="skip-link" href="#main-content"/);
  assert.match(page, /<main id="main-content">/);
  assert.equal((page.match(/<h1\b/g) || []).length, 1);
  assert.equal((page.match(/<main\b/g) || []).length, 1);
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'all page ids must be unique');
});

test('content shows working features and feedback records without unreleased claims', () => {
  for (const title of ['출퇴근 기록', '연차 신청', '공지 확인']) {
    assert.ok(page.includes('<h3>' + title + '</h3>'), title + ' feature card is missing');
  }
  for (const label of ['글자를 키우거나 화면을 읽는 환경', '직원 의견으로 바뀐 점', '완료 표시를 분명하게 바꿨습니다.', '새 공지 표시만 먼저 보이게 바꿨습니다.']) {
    assert.ok(page.includes(label), 'accessibility or status content is missing: ' + label);
  }
  assert.match(page, /datetime="2026-10-14"[\s\S]*?출근 기록 여부가 헷갈린다는 의견에 따라/);
  assert.match(page, /datetime="2026-09-22"[\s\S]*?공지 제목을 찾기 어렵다는 의견에 따라/);
  assert.doesNotMatch(main, /업무 플랫폼|개선 검토 중|개발·검수 중|계속 개선할 방향|정식 공개 다운로드|준비 중/, 'app content stays distinct from the shared platform login navigation');
  assert.doesNotMatch(page, /중증장애인우선기업|WCAG (?:AA|AAA) 인증/);
  assert.doesNotMatch(page, /href="[^"]*\.apk"|https:\/\/play\.google\.com\/apps\/(?:internaltest|testing)/);
  assert.match(page, /class="employee-app-store-badge" href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.cetin072\.taejang\.staff&amp;hl=ko&amp;gl=KR"/);
  assert.equal((page.match(/class="employee-app-store-badge"/g) || []).length, 1);
  assert.match(page, /<img src="assets\/images\/google-play-badge-ko\.png" alt="Google Play에서 태장 앱 다운로드" width="646" height="250"/);
  assert.ok(fs.statSync(path.join(root, 'assets/images/google-play-badge-ko.png')).size > 0);
  assert.doesNotMatch(page, /(?:주민등록번호|장애 유형|실명 공개):/);
});

test('metadata and layout support sharing and mobile/reduced-motion friendly reading', () => {
  assert.match(page, /<link rel="canonical" href="https:\/\/taejang\.co\.kr\/employee-app\.html">/);
  assert.match(page, /<meta property="og:url" content="https:\/\/taejang\.co\.kr\/employee-app\.html">/);
  assert.match(page, /<meta property="og:image" content="https:\/\/taejang\.co\.kr\/images\/og-taejang\.png">/);
  assert.match(page, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(page, /<script type="application\/ld\+json">[\s\S]*?"@type":"BreadcrumbList"/);
  assert.match(page, /<section class="section employee-app-notes" id="developer-notes"/);
  assert.match(page, /aria-labelledby="developer-notes-title"/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.doesNotMatch(main, /업무 플랫폼/);
  assert.match(page, /<figcaption>출근앱 홈 화면 예시<\/figcaption>/);
  assert.equal((page.match(/class="employee-app-screen-preview /g) || []).length, 3);
  assert.match(page, /class="btn line employee-app-hero-link page-link" href="#app-features"/);
  assert.doesNotMatch(page, /개발자 노트|data-hero-motion/);
  assert.equal((page.match(/<li id="note-(attendance|notice)">/g) || []).length, 2);
  assert.doesNotMatch(page, /이 기록 링크|employee-app-note-link/, 'no misleading self-link on notes');
  assert.doesNotMatch(css, /\.employee-app-note-link\b/, 'remove now unused self-link style');
  assert.doesNotMatch(page, /data-card-replay|data-card-compare|data-comparison/);
  assert.match(page, /<ul class="employee-app-timeline">[\s\S]*?<time datetime="2026-10-14">2026.10<\/time>[\s\S]*?<time datetime="2026-09-22">2026.09<\/time>/);
  assert.match(read('assets/css/styles.css'), /@media \(prefers-reduced-motion:reduce\)/);

  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /infinite/);
  assert.doesNotMatch(page, /<video|<canvas|<iframe/);
  assert.deepEqual([...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]), ['assets/js/public-navigation.js', 'assets/js/site.js'], 'static notes need no motion controller or external runtime');
});
