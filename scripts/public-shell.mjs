// Maintain the public shell here. npm run sync:public updates the standalone
// pages. Article pages inherit the same header and footer from their template.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const menu = {
  about: '태장 소개', business: '하는 일', workplace: '우리의 일터', archive: '소식',
  partnership: '협력·문의', library: '자료실', resources: '서비스·상품'
};
const sections = {
  greeting: 'about', history: 'about', certifications: 'about', 'standard-workplace': 'about',
  terrarium: 'business', farm: 'business', 'community-esg': 'business', 'community-esg-records': 'business',
  activities: 'archive', promotion: 'archive',
  'visit-request': 'library', 'joint-investment-consultation': 'library',
  'minhwa-gallery': 'resources', 'new-zealand-salt': 'resources', 'why-minhwa': 'resources',
  'employee-app': 'resources', worklog: 'resources'
};
const compact = ['resources', 'minhwa-gallery', 'new-zealand-salt'];
const noFooter = ['404', 'account-deletion', 'employee-app-privacy', 'privacy', 'terms', 'thanks'];
const company = '농업회사법인 태장 주식회사';
const email = 'taejang2025@naver.com';

function links(page, footer = false) {
  const current = sections[page] || page;
  const entries = footer ? { ...menu, location: '오시는 길' } : menu;
  return Object.entries(entries).map(([id, label]) => {
    const href = !footer && ['partnership', 'library'].includes(id) ? '/' + id : id + '.html';
    const style = !footer && id === 'resources' ? ' class="resources-nav"' : '';
    const active = id === current ? ' aria-current="page"' : '';
    return `<a${style} href="${href}"${active}>${label}</a>`;
  }).join('');
}

function header(page) {
  const items = links(page);
  return `<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="index.html" aria-label="태장 홈페이지"><img src="images/logo.webp" alt="${company}"><span class="brand-mark">泰張</span></a>
    <nav class="desktop-nav" aria-label="주요 메뉴">${items}</nav>
    <button class="menu-btn" type="button" data-menu-button aria-expanded="false" aria-controls="mobile-nav" aria-label="메뉴 열기">☰</button>
  </div>
  <nav class="mobile-nav" id="mobile-nav" data-mobile-nav aria-label="모바일 메뉴">${items}</nav>
</header>`;
}

function footer(page) {
  const small = compact.includes(page);
  const catalog = page === 'resources';
  const top = small
    ? `<nav class="footer-return" aria-label="관련 페이지"><a href="${catalog ? '#resources-title' : 'resources.html'}">${menu.resources}</a><a href="library.html"${catalog ? ' id="company-documents"' : ''}>${menu.library}</a><a href="partnership.html">${menu.partnership}</a></nav>`
    : `<div class="footer-top">
      <div><img src="images/logo-white.webp" alt="${company}"><p>장애인과 함께 오래 일할 기회를 만드는 자회사형 장애인 표준사업장입니다.</p></div>
      <div class="footer-shortcuts"><h3>바로가기</h3>${links(page, true)}</div>
      <div><h3>연락처</h3><a href="mailto:${email}">${email}</a><p>경남 창원시 의창구 평산로 33<br>신화 더 플렉스시티 422·423호</p></div>
      <div data-footer-official-channels><h3>공식 채널</h3><a href="https://youtube.com/@taejangofficial" target="_blank" rel="noopener noreferrer">태장 공식 유튜브</a><a href="https://blog.naver.com/taejang-official" target="_blank" rel="noopener noreferrer">태장 공식 블로그</a></div>
    </div>`;
  const jump = page === 'index' ? ' id="page-bottom" tabindex="-1"' : '';
  const registration = small ? '' : '사업자등록번호 157-86-03535<br>';
  return `<footer class="footer">
  <div class="container">
    ${top}
    <div class="footer-bottom"${jump}>
      <div>${company} · 대표이사 이영희<br>${registration}© <span data-current-year></span> 태장</div>
      <div><a href="privacy.html">개인정보처리방침</a> · <a href="terms.html">이용약관</a> · <a href="staff/" data-footer-staff-login aria-label="임직원">임직원</a></div>
    </div>
  </div>
</footer>`;
}

export function renderPublicShell(file, html) {
  const page = path.basename(file, '.html');
  const headers = html.match(/<header class="site-header">[\s\S]*?<\/header>/g) || [];
  const footers = html.match(/<footer class="footer">[\s\S]*?<\/footer>/g) || [];
  if (headers.length !== 1 || footers.length !== (noFooter.includes(page) ? 0 : 1)) {
    throw new Error(file + ': unexpected public header or footer count');
  }
  const result = html.replace(headers[0], header(page));
  return footers.length ? result.replace(footers[0], footer(page)) : result;
}

export async function syncPublicShell(root, write = false) {
  const stale = [];
  for (const file of (await readdir(root)).filter(name => name.endsWith('.html'))) {
    const location = path.join(root, file);
    const source = await readFile(location, 'utf8');
    const html = renderPublicShell(file, source);
    if (html === source) continue;
    stale.push(file);
    if (write) await writeFile(location, html);
  }
  if (stale.length && !write) throw Error('Run npm run sync:public for ' + stale.join(', '));
  return stale.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Updated public pages:', await syncPublicShell(process.cwd(), true));
}
