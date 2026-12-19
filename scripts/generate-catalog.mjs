import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import catalog from '../assets/js/resources-catalog.js';
import { ORIGIN } from './public-search.mjs';

const { products, productPath, src } = catalog;
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const schema = node => '<script type="application/ld+json">' +
  JSON.stringify(node).replaceAll('<', '\\u003c') + '</script>';
const names = {
  team: '테라리움 단체 체험·출강', group: '민화 단체 출강', kit: '테라리움 이끼 정원 DIY 키트',
};
function label(x) {
  if (x.cat === '완성품') return '테라리움 ' + x.name;
  return names[x.id] || x.name + (x.name.endsWith('원데이') ? ' 클래스' : '');
}

function metadata(title, description, image, alt) {
  return `<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${image}">
<meta property="og:image:alt" content="${esc(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${image}">`;
}

function detail(template, x) {
  const name = label(x);
  const url = ORIGIN + productPath(x);
  const image = new URL(src(x.detail || x.pic), ORIGIN).href;
  const service = ['클래스', '단체'].includes(x.cat);
  const title = (service ? '창원 ' : '') + name + ' | ' + x.meta + ' | 태장';
  const price = x.price ? x.price.toLocaleString('ko-KR') + '원 / ' + x.unit :
    x.cat === '클래스' ? '수강료 문의' : '견적 문의';
  const description = name + ' · ' + price + '. ' + x.line + ' ' + x.info[0].join(' · ') +
    (service ? '. 희망 일정과 인원을 태장에 알려 주세요.' :
      x.id === 'craft' ? '. 도안과 크기에 따른 제작 견적을 문의하세요.' : '');
  const art = ['art', 'group', 'flower', 'craft'].includes(x.id);
  const guide = x.cat === '단체' ? '참여 인원, 희망 날짜와 장소를 함께 알려 주세요.'
    : x.cat === '클래스' ? '참여 인원과 희망 날짜, 처음 배우는 분이 있는지 알려 주세요.'
    : x.id === 'kit' ? '필요한 키트 수량과 사용할 날짜를 알려 주세요.'
    : art ? '원하는 도안과 크기, 선물할 수량을 알려 주세요.'
    : '놓을 공간의 가로·세로 길이와 원하는 수령 방법을 알려 주세요.';
  const inquiry = '/resources#' + (x.cat === '단체' ? 'teams/' : '') + x.id;
  const entity = {
    '@type': service || !x.price ? 'Service' : 'Product', name, url, image, description,
    ...(service || !x.price ? { provider: { '@id': ORIGIN + '/#organization' } } : {
      offers: { '@type': 'Offer', price: x.price, priceCurrency: 'KRW', url },
    }),
  };
  const crumbs = { '@type': 'BreadcrumbList', itemListElement:
    [['홈', ORIGIN + '/'], ['서비스·상품', ORIGIN + '/resources'], [name, url]]
      .map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) };
  const main = `<main id="main-content" class="resources-page">
  <div class="container">
    <nav class="resources-jumps" aria-label="상위 메뉴"><a href="/resources">← 서비스·상품</a></nav>
    <div class="catalog catalog-product">
      <figure><img src="${new URL(image).pathname}" alt="${esc(name)}" fetchpriority="high"><figcaption>${esc(x.cap || '')}</figcaption></figure>
      <article>
        <div class="meta">${esc(x.meta)}</div>
        <h1>${esc(name)}</h1>
        <strong class="money">${esc(price)}</strong>
        <p>${esc(x.text)}</p>
        <dl>${x.info.map(([k,v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('')}</dl>
        <p>${service ? '일정은 상담 후 확정됩니다.' : '제작·수령 가능일과 운송비는 주문 전에 확인해 주세요.'}</p>
        <p>${guide} <a href="${art ? '/minhwa-gallery' : '/terrarium#th-care'}">${art ? '민화 작품 보기' : '테라리움 관리 방법'} →</a></p>
        <div class="actions"><a class="solid" href="${inquiry}">${service ? '일정·비용 문의' : '주문 문의'}</a>
        <a class="ghost" href="mailto:taejang2025@naver.com?subject=${encodeURIComponent(name + ' 문의')}">이메일 문의</a></div>
      </article>
    </div>
  </div>
</main>`;
  return template.replace(/<main\b[\s\S]*?<\/main>/, () => main)
    .replace(/<title>.*?<\/title>/, () => '<title>' + esc(title) + '</title>')
    .replace(/<meta name="description"[^>]*>/, () => '<meta name="description" content="' + esc(description) + '">')
    .replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + url + '">')
    .replace('</head>', () => metadata(title, description, image, name) + schema({ '@graph': [entity, crumbs] }) + '</head>')
    .replace('<script src="assets/js/resources-catalog.js"></script>', '')
    .replace('href="#resources-title"', 'href="/resources"')
    .replace(/(src|href)="(assets|images|staff)\//g, '$1="/$2/');
}

export async function generateCatalog(root) {
  const file = path.join(root, 'resources.html');
  const template = await readFile(file, 'utf8');
  if (!template.includes('<!-- catalog-links -->')) throw Error('Missing catalog navigation');
  await mkdir(path.join(root, 'products'), { recursive: true });
  const files = [];
  const links = [];
  for (const x of products) {
    if (!/^[a-z0-9-]+$/.test(x.id)) throw Error('Invalid product slug');
    const target = productPath(x).slice(1) + '.html';
    if (files.includes(target)) throw Error('Duplicate product: ' + target);
    await writeFile(path.join(root, target), detail(template, x));
    files.push(target);
    links.push(`<a href="${productPath(x)}">${esc(label(x))}</a>`);
  }
  const list = { '@type': 'ItemList', itemListElement: products.map((x, i) => ({
    '@type': 'ListItem', position: i + 1, name: label(x), url: ORIGIN + productPath(x),
  })) };
  const index = `<details class="catalog-index"><summary>수업·키트·작품 상세 안내 (${files.length})</summary>
    <nav aria-label="상품별 상세 안내">${links.join('\n')}</nav></details>`;
  const title = template.match(/<title>(.*?)<\/title>/)[1];
  const description = template.match(/<meta name="description" content="([^"]+)"/)[1];
  const meta = metadata(title, description, ORIGIN + '/assets/images/terrarium/terrarium-display.webp', '태장 테라리움 작품');
  await writeFile(file, template.replace('<!-- catalog-links -->', () => index)
    .replace('</head>', () => meta + schema(list) + '</head>'));
  return files;
}
