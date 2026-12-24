import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import catalog from '../assets/js/resources-catalog.js';
import { ORIGIN } from './public-search.mjs';

const { products, productPath, src, classes } = catalog;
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

const picture = value => new URL(src(value), ORIGIN).pathname;
const link = ([href, text], className = 'class-link') => `<a class="${className}" href="${href}">${esc(text)} →</a>`;
const bullets = values => '<ul>' + values.map(value => '<li>' + esc(value) + '</li>').join('') + '</ul>';
const priceText = x => x.price ? x.price.toLocaleString('ko-KR') + '원' : '수강료 문의';

// The class page answers what, how, who, where and how much before asking for a date.
function classMain(x, name, inquiry) {
  const g = x.guide;
  const regular = ['art', 'series'].includes(x.id);
  const action = x.id === 'art' ? '희망 반 고르고 신청하기' : '희망일 고르고 신청하기';
  const apply = (text, className = 'solid') => `<a class="${className}" href="${inquiry}" data-inquiry="${x.id}">${text}</a>`;
  const section = (id, title, body) => `<section aria-labelledby="class-${id}"><h2 id="class-${id}">${title}</h2>${body}</section>`;
  const photos = g.photos.map(([file, caption, alt], i) =>
    `<figure><img src="${picture(file)}" alt="${esc(alt)}"${i ? '' : ' fetchpriority="high"'}><figcaption>${esc(caption)}</figcaption></figure>`).join('');
  const body = [
    section('finish', '이 수업에서 완성하는 것', `<p class="class-lead">${esc(g.finish[0])}</p><p>${esc(g.finish[1])}</p>`),
    section('steps', g.stepsTitle || '수업은 이렇게 진행돼요', '<ol class="class-steps">' + g.steps.map(([title, text], i) =>
      `<li><span>${i + 1}${g.stepUnit || ''}</span><div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></li>`).join('') + '</ol>'),
    section('included', '포함 사항과 안내', `<div class="class-included"><div><h3>${g.includedTitle || '수강료에 포함돼요'}</h3>${bullets(g.included)}</div>
      <div><h3>신청 후 안내해 드려요</h3>${bullets(g.ask)}</div></div>`),
    section('teacher', '함께하는 ' + (g.teacher.name.endsWith('작가') ? '작가' : '강사'), `<p class="class-lead">${esc(g.teacher.name)}</p><p>${esc(g.teacher.text)}</p>
      <div class="class-works">${g.teacher.works.map(([file, title]) => `<figure><img src="${picture(file)}" alt="${esc(title)}" loading="lazy"><figcaption>${esc(title)} · ${esc(g.teacher.credit)}</figcaption></figure>`).join('')}</div>${link(g.teacher.link)}`),
    section('apply', '신청 방법', `<ol class="class-apply"><li><h3>${x.id === 'art' ? '희망 반과 인원 고르기' : '희망일과 인원 고르기'}</h3><p>신청 버튼을 눌러 내용을 적고 메일로 보내 주세요.</p></li>
      <li><h3>태장의 회신 받기</h3><p>${x.price ? '가능한 일정을' : '가능한 일정과 장소, 수강료를'} 확인해 알려 드립니다.</p></li><li><h3>일정 확정하기</h3><p>안내를 확인하고 협의를 마치면 예약이 확정됩니다.</p></li></ol>`),
    section('place', '수업 장소', `<p class="class-lead">${esc(g.place.name)}</p><p>${esc(g.place.text)}</p>${g.place.link ? link(g.place.link) : ''}`),
    section('faq', '자주 묻는 질문', '<div class="class-faq">' + g.faq.map(([question, answer, more]) =>
      `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p>${more ? link(more) : ''}</details>`).join('') + '</div>'),
  ].join('\n');
  const compare = section('compare', '다른 클래스와 비교해 보세요', `<div class="class-compare">${[x, ...classes.filter(item => item !== x)].map(item => {
    const inner = `<img src="${picture(item.pic)}" alt="" loading="lazy"><h3>${esc(item.name)}</h3><dl><dt>완성작</dt><dd>${esc(item.guide.take)}</dd><dt>시간</dt><dd>${esc(item.guide.time)}</dd><dt>수강료</dt><dd>${priceText(item)}${item.price ? ' / ' + esc(item.unit) : ''}</dd></dl>`;
    return item === x ? `<div class="is-current">${inner}<b>지금 보는 수업</b></div>` : `<a href="${productPath(item)}">${inner}<b>수업 내용 보기 →</b></a>`;
  }).join('')}</div>`);
  return `<main id="main-content" class="resources-page class-detail">
  <div class="container">
    <nav class="class-crumbs" aria-label="현재 위치"><a href="/resources">서비스·상품</a><span aria-hidden="true">›</span><a href="/resources#classes">클래스</a><span aria-hidden="true">›</span><span aria-current="page">${esc(x.name)}</span></nav>
    <div class="catalog class-page">
      <div class="class-photos">${photos}</div>
      <div class="class-side"><div class="class-booking">
        <span class="class-tag${regular ? ' rust' : ''}">${regular ? '정규 클래스' : '원데이 클래스'}</span>
        <h1>${esc(name)}</h1>
        <p class="class-result">${esc(x.result)}</p>
        <strong class="money">${priceText(x)}${x.price ? ' <small>/ ' + esc(x.unit) + '</small>' : ''}</strong>
        <dl>${g.facts.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('')}</dl>
        <div class="actions">${apply(action)}<a class="ghost" href="mailto:taejang2025@naver.com?subject=${encodeURIComponent(name + ' 문의')}">이메일로 질문하기</a></div>
        <p class="class-note">지금 결제하지 않습니다. 태장이 회신한 뒤 협의를 거쳐 일정이 확정됩니다.</p>
      </div></div>
      <div class="class-body">${body}</div>
    </div>
    <div class="catalog class-more">${compare}
      <div class="class-closing"><div><h2>${esc(x.result)}, 함께해 보세요</h2><p>${x.id === 'art' ? '희망 반과 인원을' : '희망일과 인원을'} 알려 주시면 가능한 일정을 회신해 드립니다.</p></div>${apply(action)}</div>
    </div>
  </div>
  <div class="catalog class-bar"><div><span>${esc(x.name)}</span><strong>${priceText(x)}${x.price ? ' <small>/ ' + esc(x.unit) + '</small>' : ''}</strong></div>${apply('신청하기')}</div>
${dialog}
</main>`;
}

const dialog = `<div class="catalog"><dialog aria-labelledby="catalog-title">
  <button class="close" type="button" aria-label="닫기">×</button>
  <div id="detail"></div>
</dialog></div>`;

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
  const main = x.guide ? classMain(x, name, inquiry) : `<main id="main-content" class="resources-page">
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
        <div class="actions"><a class="solid" href="${inquiry}" data-inquiry="${x.id}">${service ? '일정·비용 문의' : '주문 문의'}</a>
        <a class="ghost" href="mailto:taejang2025@naver.com?subject=${encodeURIComponent(name + ' 문의')}">이메일 문의</a></div>
      </article>
    </div>
  </div>
${dialog}
</main>`;
  return template.replace(/<main\b[\s\S]*?<\/main>/, () => main)
    .replace(/<title>.*?<\/title>/, () => '<title>' + esc(title) + '</title>')
    .replace(/<meta name="description"[^>]*>/, () => '<meta name="description" content="' + esc(description) + '">')
    .replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + url + '">')
    .replace('</head>', () => metadata(title, description, image, name) + schema({ '@graph': [entity, crumbs] }) + '</head>')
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
