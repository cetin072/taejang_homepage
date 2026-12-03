#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const publicPages = [
  'index.html',
  'about.html',
  'greeting.html',
  'why-minhwa.html',
  'minhwa-gallery.html',
  'workplace.html',
  'activities.html',
  'community-esg.html',
  'employee-app.html',
  'archive.html',
  'partnership.html',
  'resources.html',
  'library.html',
  'joint-investment-consultation.html',
  'visit-request.html',
  'business.html',
  'location.html'
];

const headerHrefs = ['about.html', 'business.html', 'workplace.html', 'archive.html', 'partnership.html#inquiry', '/library', 'resources.html', 'staff/'];
const footerHrefs = ['about.html', 'business.html', 'workplace.html', 'archive.html', 'partnership.html', 'resources.html', 'library.html', 'location.html'];
const compactFooterPages = new Set(['resources.html', 'minhwa-gallery.html']);

function assertHrefOrder(fragment, hrefs, message) {
  let previous = -1;
  for (const href of hrefs) {
    const index = fragment.indexOf(`href="${href}"`);
    assert.ok(index > previous, `${message}: ${href} 순서가 올바르지 않습니다`);
    previous = index;
  }
}

for (const filename of publicPages) {
  const html = read(filename);
  assert.doesNotMatch(
    html,
    /<a href="activities\.html"(?: aria-current="page")?>태장의 활동<\/a>/,
    `${filename} 공개 메뉴에는 태장의 활동을 별도 항목으로 두지 않습니다`
  );
  assert.doesNotMatch(
    html,
    />사업과 역량<|>기업 협력</,
    `${filename} 공개 메뉴에 이전 명칭을 남기지 않습니다`
  );
  assert.doesNotMatch(
    html,
    /<div class="announcement"[^>]*>[\s\S]*?2026\.08\.12[\s\S]*?태장 신규 사업장 개소식|taejang-news01\.netlify\.app/,
    `${filename} 원본에는 종료된 개소식 안내가 남아 있으면 안 됩니다`
  );

  const desktopNav = html.match(/<nav class="desktop-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0] || '';
  const mobileNav = html.match(/<nav class="mobile-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0] || '';
  assert.ok(desktopNav, `${filename} 데스크톱 주요 메뉴가 있어야 합니다`);
  assert.ok(mobileNav, `${filename} 모바일 주요 메뉴가 HTML 원본에 있어야 합니다`);
  assertHrefOrder(desktopNav, headerHrefs, `${filename} 데스크톱 메뉴`);
  assertHrefOrder(mobileNav, headerHrefs, `${filename} 모바일 메뉴`);
  for (const [surface, fragment] of [['desktop', desktopNav], ['mobile', mobileNav]]) {
    assert.equal((fragment.match(/href="\/library"/g) || []).length, 1, filename + ' ' + surface);
    assert.equal(fragment.includes('href="/library" aria-current="page"'), ['library.html', 'joint-investment-consultation.html', 'visit-request.html'].includes(filename));
    assert.equal((fragment.match(/class="resources-nav"/g) || []).length, 1,
      `${filename} ${surface} must have exactly one visible resources menu entry`);
    assert.match(fragment, /<a class="resources-nav" href="resources\.html"(?: aria-current="page")?>서비스·상품<\/a>/,
      `${filename} ${surface} uses its authored accessible label`);
  }
  if (filename === 'resources.html') {
    assert.equal((html.match(/class="resources-nav" href="resources\.html" aria-current="page"/g) || []).length, 2,
      'the resources page marks its desktop/mobile current link before JavaScript');
  }
  {
    assert.match(desktopNav, /<a class="staff-nav" href="staff\/">임직원 로그인<\/a>/, `${filename} 데스크톱 임직원 메뉴는 첫 페인트부터 정적으로 있어야 합니다`);
    assert.match(mobileNav, /<a class="staff-nav" href="staff\/">임직원 로그인<\/a>/, `${filename} 모바일 임직원 로그인 메뉴는 첫 페인트부터 정적으로 있어야 합니다`);
    assert.ok(desktopNav.indexOf('href="resources.html"') < desktopNav.indexOf('href="staff/"'), `${filename} 데스크톱 서비스·상품은 임직원 앞에 둡니다`);
    assert.ok(mobileNav.indexOf('href="staff/"') > mobileNav.indexOf('href="partnership.html#inquiry"'), `${filename} 모바일 직원용 메뉴는 공개 메뉴 아래에 분리합니다`);
    assert.ok(mobileNav.indexOf('href="resources.html"') < mobileNav.indexOf('href="staff/"'), `${filename} 모바일 서비스·상품은 임직원 로그인 위에 둡니다`);
  }

  assert.match(
    html,
    /<a href="about\.html"(?: aria-current="page")?>태장 소개<\/a>/,
    `${filename} 태장 소개는 HTML 원본에 정적으로 존재해야 합니다`
  );
  assert.match(
    html,
    /<a href="business\.html"(?: aria-current="page")?>하는 일<\/a>/,
    `${filename} 하는 일은 HTML 원본에 정적으로 존재해야 합니다`
  );
  assert.match(
    html,
    /<a href="workplace\.html"(?: aria-current="page")?>우리의 일터<\/a>/,
    `${filename} 우리의 일터는 HTML 원본에 정적으로 존재해야 합니다`
  );
  assert.match(
    html,
    /<a href="archive\.html"(?: aria-current="page")?>소식·기록<\/a>/,
    `${filename} 소식·기록은 HTML 원본에 정적으로 존재해야 합니다`
  );
  assert.match(
    html,
    /<a(?: class="nav-cta")? href="partnership\.html#inquiry"(?: aria-current="page")?>협력·문의<\/a>/,
    `${filename} 협력·문의는 HTML 원본에 정적으로 존재해야 합니다`
  );

  const footerStart = html.indexOf('<footer class="footer">');
  assert.ok(footerStart >= 0, `${filename} 정적 푸터가 있어야 합니다`);
  const footer = html.slice(footerStart);
  if (compactFooterPages.has(filename)) {
    assert.doesNotMatch(footer, /class="footer-top"/, `${filename}는 서비스·상품 최소 푸터를 유지합니다`);
  } else {
    assert.match(footer, /class="footer-top"/, `${filename} 표준 푸터 상단 영역이 있어야 합니다`);
    assert.match(footer, /class="footer-shortcuts"/);
    assert.doesNotMatch(footer, />직원앱 소개<\/a>/);
    assertHrefOrder(footer, footerHrefs, `${filename} 푸터 바로가기`);
    assert.doesNotMatch(footer, /href="tel:|055[\s.-]?293[\s.-]?8626/, `${filename} 푸터에는 공개 전화번호·전화 링크가 없어야 합니다`);
    assert.match(footer, /href="mailto:taejang2025@naver\.com">taejang2025@naver\.com<\/a>/, `${filename} 푸터 이메일을 동일하게 유지합니다`);
    assert.match(footer, /경남 창원시 의창구 평산로 33<br>신화 더 플렉스시티 422·423호/, `${filename} 푸터 주소를 동일하게 유지합니다`);
  }
}

// Promotion detail shares the public header but retains its compact employee entry.
const promotion = read('promotion.html');
for (const selector of [/\<nav class="desktop-nav"[^>]*>[\s\S]*?<\/nav>/, /\<nav class="mobile-nav"[^>]*>[\s\S]*?<\/nav>/]) {
  const nav = promotion.match(selector)?.[0] || '';
  assertHrefOrder(nav, headerHrefs, 'promotion detail resources link');
  assert.equal((nav.match(/class="resources-nav"/g) || []).length, 1);
}

const index = read('index.html');
assert.match(index, /class="business-card-link" href="community-esg\.html"[^>]*>[\s\S]*?활동과 협력 이야기/);
assert.doesNotMatch(index, /href="activities\.html">태장의 활동 보기/);
assert.match(index, /data-recent-activities[\s\S]*id="partnership-title"/);
assert.match(index, /태장과 협력할 수 있는 분야[\s\S]*?협력 방식 자세히 보기/);
assert.match(index, /<h2 class="title" id="contact-title">태장에 문의하기<\/h2>/);
assert.match(index, /href="\/partnership#inquiry"/);
assert.match(index, /지역사회공헌·ESG 협력/);

for (const href of [
  'assets/css/site-polish.css',
  'assets/css/mobile-layout-fixes.css',
  'assets/css/photo-mode.css'
]) {
  assert.match(index, new RegExp(`<link rel="stylesheet" href="${href.replaceAll('.', '\\.')}"`), `${href}는 메인에서 JS 없이 정적으로 로드합니다`);
}

const staticPhotoExpectations = [
  ['02', 'images/homepage/photo-02.webp'],
  ['04', 'assets/images/workplace/packing-preparation.webp'],
  ['05', 'assets/images/workplace/packing-sealing.webp'],
  ['06', 'assets/images/workplace/packing-completion-check.webp']
];
for (const [slot, src] of staticPhotoExpectations) {
  const pattern = new RegExp(`data-photo-slot="${slot}"[^>]*>[\\s\\S]*?<img src="${src.replaceAll('.', '\\.')}"`);
  assert.match(index, pattern, `PHOTO ${slot}는 JS 없이 실제 정적 이미지를 제공합니다`);
}

const activities = read('activities.html');
assert.match(activities, /href="archive\.html" aria-current="page">소식·기록<\/a>/);
assert.match(activities, /소식·기록 전체 보기/);

const styles = read('assets/css/styles.css');
assert.match(styles, /\.desktop-nav \.resources-nav\{[^}]*border:0;[^}]*background:transparent;color:var\(--green-deep\)/,
  'desktop resources navigation is a plain link, not a beige button');
assert.match(styles, /\.mobile-nav a\[href\*="partnership"\][\s\S]*?background:var\(--green\);color:#fff/, 'contact retains primary mobile CTA on clean URLs');
assert.match(styles, /\.mobile-nav \.resources-nav\{[\s\S]*?background:transparent/, 'resources has no filled mobile button');
assert.match(styles, /\.mobile-nav \.resources-nav\[aria-current="page"\]\{[\s\S]*?background:transparent/, 'current resources menu stays understated');
const mobileLayout = read('assets/css/mobile-layout-fixes.css');
assert.match(
  styles,
  /@media \(max-width:1000px\)\{[\s\S]*?\.desktop-nav\{display:none\}[\s\S]*?\.mobile-nav\{display:grid\}[\s\S]*?\.menu-btn\{display:none\}[\s\S]*?\.js-nav-ready \.menu-btn\{display:block\}[\s\S]*?\.js-nav-ready \.mobile-nav\{display:none\}[\s\S]*?\.js-nav-ready \.mobile-nav\.open\{display:grid\}/,
  '모바일에서는 JS가 없어도 정적 메뉴가 보이고, JS가 준비된 뒤에만 접힘 상태를 사용합니다'
);
assert.match(
  mobileLayout,
  /@media \(max-width: 760px\)[\s\S]*?\.mobile-nav\s*\{[\s\S]*?display:\s*none;[\s\S]*?\.mobile-nav\.open\s*\{[\s\S]*?display:\s*grid;/,
  '실제 모바일 첫 페인트에서는 메뉴가 닫힌 상태로 시작해 사이드바 깜빡임이 없어야 합니다'
);

const site = read('assets/js/site.js');
assert.doesNotMatch(site, /PUBLIC_NAV_LINKS/, '핵심 공개 메뉴를 JS 배열로 다시 생성하지 않습니다');
assert.doesNotMatch(site, /FOOTER_LINKS/, '핵심 푸터 바로가기를 JS 배열로 다시 생성하지 않습니다');
assert.doesNotMatch(site, /nav\.replaceChildren\(\)/, '공개 헤더를 JS에서 비우고 재생성하지 않습니다');
assert.doesNotMatch(site, /shortcuts\.querySelectorAll\('a'\)\.forEach\(link => link\.remove\(\)\)/, '푸터 바로가기를 삭제 후 재생성하지 않습니다');
assert.match(site, /\['resources\.html', '서비스·상품'\]/, 'the public static menu contract includes resources');
assert.match(site, /function markCurrentNavigation\(\)/, 'JS는 기존 정적 메뉴에 현재 페이지 상태만 보강합니다');
assert.match(site, /function enhanceFooter\(\)/, 'JS는 기존 정적 푸터를 비파괴적으로 보강합니다');
assert.match(site, /page === 'activities\.html' && targetPage === 'archive\.html'/);
const navigation = read('assets/js/public-navigation.js');
assert.doesNotMatch(site, /js-nav-ready|function setMenu/, '공통 메뉴의 상태 소유자는 초기 navigation 코드 하나입니다');
assert.ok(navigation.indexOf("document.addEventListener('click'") < navigation.indexOf("classList.add('js-nav-ready')"));
for (const filename of [...publicPages, 'promotion.html']) {
  const head = read(filename).split('</head>')[0];
  assert.match(head, /<script src="assets\/js\/public-navigation\.js"><\/script>/, filename + ': 첫 페인트 전에 동기 navigation 핸들러를 준비합니다');
  assert.ok(head.indexOf('public-navigation.js') < head.indexOf('rel="stylesheet"'), filename + ': 스타일보다 먼저 준비합니다');
}
assert.doesNotMatch(site, /function getSeoulDateKey|document\.querySelector\('\.announcement'\)|announcement\.hidden/, '종료 공지를 날짜 기준 JS로 숨기는 구형 동작을 남기지 않습니다');

const photoSlots = read('assets/js/photo-slots.js');
assert.match(photoSlots, /const existingImage = slot\.querySelector\(':scope > img'\);[\s\S]*?if \(existingImage\)/, 'photo-slots는 정적 이미지가 있으면 중복 생성하지 않습니다');

const liveOverrides = read('assets/js/homepage-live-overrides.js');
assert.match(liveOverrides, /Static homepage remains the fallback/, '관리자 live override 실패 시 정적 홈페이지를 파괴하지 않습니다');
assert.match(liveOverrides, /catch \{[\s\S]*?Static homepage remains the fallback/, 'live override 네트워크 실패는 정적 홈페이지를 파괴하지 않습니다');

const content = read('assets/js/content.js');
assert.match(read('assets/js/content-hub.js'), /detailUrl: `activities\/\$\{encodeURIComponent\(activity\.id\)\}`/);
assert.equal(fs.existsSync(path.join(root, 'activities.html')), true);
assert.equal(fs.existsSync(path.join(root, 'thanks.html')), true);

const services = read('resources.html');
assert.match(services, /<h3 id="resource-staff-title">태장 출근앱<\/h3>/);
assert.equal((services.match(/class="resource-card /g) || []).length, 5);
const minhwa = services.match(/<a class="resource-card resource-card--link" href="minhwa-gallery.html"[\s\S]*?<\/a>/)?.[0] || '';
assert.match(minhwa, /<h3 id="resource-minhwa-title">태장 민화<\/h3>/);
assert.match(minhwa, /<p class="resource-status" id="resource-minhwa-status">초급반 상시 모집<\/p>/);
assert.match(minhwa, /미담 서정희/);
assert.ok(fs.existsSync(path.join(root, 'minhwa-gallery.html')), 'minhwa card links to its authored hub');
const minhwaHub = read('minhwa-gallery.html');
assert.match(minhwaHub, /<h1 id="mh-title">태장 민화<\/h1>/);
assert.match(minhwaHub, /미담 서정희/);
assert.doesNotMatch(minhwaHub, /작가 실명·사진·수상|공개 동의에 따라 순차 반영|확보 후 교체|작가 전용 페이지 구성 예시|등록 원화 목록이나 판매 작품이 아닙니다/,
  'internal editorial instructions do not appear in public copy');
assert.doesNotMatch(minhwaHub, /ADHD|손 떨림|치료 효과|전국 공모전|대상 수상/,
  'no unverified medical, award or credential claims');
for (const id of ['mh-artist', 'mh-gallery', 'mh-story', 'mh-programs', 'mh-goods', 'mh-contact']) {
  assert.match(minhwaHub, new RegExp(`id="${id}"`), `${id} is a section of the single hub`);
  assert.match(minhwaHub, new RegExp(`href="#${id}"`), `${id} has a working same-page entry`);
}
const minhwaIds = [...minhwaHub.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(minhwaIds).size, minhwaIds.length, 'minhwa hub has no duplicate ids');
for (const match of minhwaHub.matchAll(/href="#([^"]+)"/g)) {
  assert.ok(minhwaIds.includes(match[1]), `anchor ${match[1]} resolves`);
}
for (const match of minhwaHub.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/g)) {
  assert.ok(fs.existsSync(path.join(root, match[1])), `minhwa image ${match[1]} exists`);
  assert.match(match[0], /\balt="[^"]+"/, 'minhwa images have meaningful alt text');
}
assert.match(minhwaHub, /콘셉트 이미지/, 'concept visuals are not misrepresented as artist originals');
const minhwaContent = minhwaHub.replace(/<section[^>]+id="mh-contact"[\s\S]*?<\/section>/, '');
assert.doesNotMatch(minhwaContent, /<form\b|type="submit"|구매하기|결제하기|신청 완료/, 'hub does not invent an active checkout or enrollment');
assert.match(read('scripts/build-netlify-publish.mjs'), /'minhwa-gallery\.html'/, 'hub stays in the publish allowlist');

const salt = services.match(/<a class="resource-card resource-card--link" href="new-zealand-salt.html"[\s\S]*?<\/a>/)?.[0] || '';
assert.match(salt, /뉴질랜드 천일염/);
assert.match(salt, /판매 중/);
assert.match(salt, /5kg·10kg·25kg/);
assert.doesNotMatch(salt, /준비 중|준비하고/);
assert.ok(fs.existsSync(path.join(root, 'new-zealand-salt.html')), 'available salt card points to an existing landing');
const terrariumLink = services.match(/<a class="resource-card resource-card--link" href="terrarium.html"[\s\S]*?<\/a>/)?.[0] || '';
assert.match(terrariumLink, /태장 테라리움/);
assert.match(terrariumLink, /활동 소개/);
assert.ok(fs.existsSync(path.join(root, 'terrarium.html')), 'terrarium resource card leads to published hub');
const worklog = services.match(/<a class="resource-card resource-card--link" href="worklog.html"[\s\S]*?<\/a>/)?.[0] || '';
assert.match(worklog, /태장 업무수첩/);
assert.match(worklog, /비공개 테스트 중/);
assert.doesNotMatch(terrariumLink, /주문제작 서비스 공개|판매 중/);
assert.doesNotMatch(services, /href="terrarium-custom\.html"/);
assert.ok(fs.existsSync(path.join(root, 'worklog.html')), 'worklog introduction exists');

console.log('public-navigation-consolidation tests: all cases passed');
