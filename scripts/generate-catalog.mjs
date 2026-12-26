import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import catalog from '../assets/js/resources-catalog.js';
import { ORIGIN } from './public-search.mjs';

const { products, productPath, src, classes, applyPanel, applyLabel, phoneLinks } = catalog;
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
const priceText = x => x.price ? x.price.toLocaleString('ko-KR') + '원' : x.cat === '클래스' ? '수강료 문의' : '견적 문의';
const short = x => x.cat === '클래스' ? '신청하기' : applyLabel(x);
const money = x => priceText(x) + (x.price ? ' <small>/ ' + esc(x.unit) + '</small>' : '');

const section = (id, title, body) => `<section aria-labelledby="class-${id}"><h2 id="class-${id}">${esc(title)}</h2>${body}</section>`;
const lead = (title, text) => (title ? '<p class="class-lead">' + esc(title) + '</p>' : '') + (text ? '<p>' + esc(text) + '</p>' : '');
const stepList = (steps, unit = '') => '<ol class="class-steps">' + steps.map(([title, text], i) =>
  `<li><span>${i + 1}${unit}</span><div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></li>`).join('') + '</ol>';
const flowList = steps => '<ol class="class-apply">' + steps.map(([title, text]) =>
  `<li><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join('') + '</ol>';
const boxes = values => '<div class="class-included">' + values.map(([title, items]) =>
  `<div><h3>${esc(title)}</h3>${bullets(items)}</div>`).join('') + '</div>';
const faqList = faq => section('faq', '자주 묻는 질문', '<div class="class-faq">' + faq.map(([question, answer, more]) =>
  `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p>${more ? link(more) : ''}</details>`).join('') + '</div>');
const compareCard = (item, rows, action) => `<a href="${productPath(item)}"><img src="${picture(item.pic)}" alt="" loading="lazy"><h3>${esc(item.name)}</h3>${rows}<b>${action} →</b></a>`;
const rowList = rows => '<dl>' + rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>';
const fullPrice = x => priceText(x) + (x.price ? ' / ' + x.unit : '');

// One page frame for classes and products: photos, a buying panel, the story, then what else to look at.
function frame(x, name, { crumb, tag, rust, result, photos, evenPhotos, facts, action, note, body, more, closing }) {
  const apply = (text, className = 'solid') => `<a class="${className}" href="#apply" data-inquiry="${x.id}">${text}</a>`;
  const figures = photos.map(([file, caption, alt], i) =>
    `<figure><img src="${picture(file)}" alt="${esc(alt)}"${i ? '' : ' fetchpriority="high"'}><figcaption>${esc(caption)}</figcaption></figure>`).join('');
  return `<main id="main-content" class="resources-page class-detail">
  <div class="container">
    <nav class="class-crumbs" aria-label="현재 위치"><a href="/resources">서비스·상품</a><span aria-hidden="true">›</span><a href="/resources#${crumb[0]}">${crumb[1]}</a><span aria-hidden="true">›</span><span aria-current="page">${esc(x.name)}</span></nav>
    <div class="catalog class-page">
      <div class="class-photos${evenPhotos ? ' is-even' : ''}">${figures}</div>
      <div class="class-side"><div class="class-booking">
        <span class="class-tag${rust ? ' rust' : ''}">${tag}</span>
        <h1>${esc(name)}</h1>
        <p class="class-result">${esc(result)}</p>
        <strong class="money">${money(x)}</strong>
        ${rowList(facts)}
        <div class="actions">${apply(action)}</div>
        <p class="class-note">${esc(note)}</p>
        <div class="class-phone"><strong>전화로 신청하기</strong><div class="actions">${phoneLinks}</div></div>
      </div></div>
      <div class="class-body">${body.join('\n')}</div>
    </div>
    <div class="catalog class-more">${more}
      <div class="class-closing"><div><h2>${esc(closing[0])}</h2><p>${esc(closing[1])}</p></div>${apply(action)}</div>
    </div>
  </div>
  <div class="catalog class-bar"><div><span>${esc(x.name)}</span><strong>${money(x)}</strong></div>${apply(short(x))}</div>
${dialog(x)}
</main>`;
}

// The class page answers what, how, who, where and how much before asking for a date.
function classMain(x, name) {
  const g = x.guide;
  const regular = ['art', 'series'].includes(x.id);
  const choice = x.id === 'art' ? '희망 반과 인원' : '희망일과 인원';
  const body = [
    section('finish', '이 수업에서 완성하는 것', lead(...g.finish)),
    section('steps', g.stepsTitle || '수업은 이렇게 진행돼요', stepList(g.steps, g.stepUnit)),
    section('scene', '수업 모습', '<p>태장 작업장에서 태장 직원들이 만드는 모습입니다.</p><div class="class-scenes">' + g.scenes.map(([file, alt, width, height]) =>
      `<img src="${picture(file)}" alt="${esc(alt)}" width="${width}" height="${height}" loading="lazy" decoding="async">`).join('') +
      '</div><a class="class-link" href="https://blog.naver.com/taejang-official" target="_blank" rel="noopener noreferrer">태장 공식 블로그에서 더 보기 ↗</a>'),
    section('included', '포함 사항과 안내', boxes([[g.includedTitle || '수강료에 포함돼요', g.included], ['신청 후 안내해 드려요', g.ask]])),
    section('teacher', '함께하는 ' + (g.teacher.name.endsWith('작가') ? '작가' : '강사'), lead(g.teacher.name, g.teacher.text) +
      `<div class="class-works">${g.teacher.works.map(([file, title]) => `<figure><img src="${picture(file)}" alt="${esc(title)}" loading="lazy"><figcaption>${esc(title)} · ${esc(g.teacher.credit)}</figcaption></figure>`).join('')}</div>` + link(g.teacher.link)),
    section('apply', '신청 방법', flowList([[choice + ' 고르기', '신청 버튼을 눌러 신청서를 보내거나 전화로 신청해 주세요.'],
      ['태장의 전화 받기', (x.price ? '가능한 일정을' : '가능한 일정과 수강료를') + ' 확인해 알려 드립니다.'],
      ['일정 확정하기', '안내를 확인하고 협의를 마치면 예약이 확정됩니다.']])),
    section('place', '수업 장소', lead(g.place.name, g.place.text) + (g.place.link ? link(g.place.link) : '')),
    faqList(g.faq),
  ];
  const rows = item => rowList([['완성작', item.guide.take], ['시간', item.guide.time], ['수강료', item.price ? fullPrice(item) : '문의']]);
  const more = section('compare', '다른 클래스와 비교해 보세요', '<div class="class-compare">' + [x, ...classes.filter(item => item !== x)].map(item =>
    item === x ? `<div class="is-current"><img src="${picture(x.pic)}" alt="" loading="lazy"><h3>${esc(x.name)}</h3>${rows(x)}<b>지금 보는 수업</b></div>`
      : compareCard(item, rows(item), '수업 내용 보기')).join('') + '</div>');
  return frame(x, name, {
    crumb: ['classes', '클래스'], tag: regular ? '정규 클래스' : '원데이 클래스', rust: regular, result: x.result, photos: g.photos, facts: g.facts,
    action: x.id === 'art' ? '희망 반 고르고 신청하기' : '희망일 고르고 신청하기',
    note: '지금 결제하지 않습니다. 태장 직원이 전화드려 일정을 확인한 뒤 예약이 확정됩니다.', body, more,
    closing: [x.result + ', 함께해 보세요', choice + '을 알려 주시면 가능한 일정을 안내해 드립니다.'],
  });
}

const crumbs = { 완성품: ['terrarium', '작품 구매'], DIY: ['gifts', '선물·소품'], 선물: ['gifts', '선물·소품'], 단체: ['teams', '기업·기관 상담'] };
const tags = { 완성품: '주문 제작 작품', DIY: 'DIY 키트', 선물: '맞춤 제작', 단체: '단체 출강' };
function productMain(x, name) {
  const s = x.story;
  const body = s.sections.map(item => section(item.id, item.title, lead(item.lead, item.text) +
    (item.list ? '<ul class="class-points">' + item.list.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>' : '') +
    (item.steps ? stepList(item.steps) : '') + (item.flow ? flowList(item.flow) : '') +
    (item.boxes ? boxes(item.boxes) : '') + (item.link ? link(item.link) : '')));
  const related = s.related.map(id => products.find(item => item.id === id));
  const more = section('related', '함께 살펴보세요', '<div class="class-compare">' + related.map(item => compareCard(item,
    rowList([['특징', (item.guide || item.story).take], [item.cat === '클래스' ? '수강료' : '가격', item.price ? fullPrice(item) : item.cat === '클래스' ? '문의' : '견적 후 안내']]), '자세히 보기')).join('') + '</div>');
  return frame(x, name, { crumb: crumbs[x.cat], tag: tags[x.cat], result: s.result || s.take, photos: s.photos, evenPhotos: s.evenPhotos, facts: s.facts,
    action: s.action, note: s.note, body: [...body, faqList(s.faq)], more, closing: s.closing });
}

// The home page shows the classes from the same data, so times and prices never drift.
const homeClasses = () => `<section class="section home-classes" aria-labelledby="home-classes-title">
    <div class="container">
      <div class="section-head section-head--simple"><div><h2 class="title" id="home-classes-title">창원에서 배우는 테라리움·민화 클래스</h2></div><a class="text-link page-link" href="/resources">서비스·상품 전체 보기 <span class="page-link-arrow" aria-hidden="true">→</span></a></div>
      <ul class="home-class-grid">${classes.map(x => `
        <li><a href="${productPath(x)}"><img src="${picture(x.pic)}" alt="" width="960" height="640" loading="lazy" decoding="async">
          <span class="home-class-type">${['art', 'series'].includes(x.id) ? '정규 클래스' : '원데이 클래스'}</span><h3>${esc(x.name)}</h3><p>${esc(x.guide.take)}</p><p class="home-class-time">${esc(x.guide.time)}</p><strong>${money(x)}</strong></a></li>`).join('')}
      </ul>
    </div>
  </section>`;

// Open in the source so the application also works, and is registered by Netlify, without JS.
const dialog = x => `<div class="catalog"><dialog id="apply" aria-labelledby="catalog-title" open>
  <button class="close" type="button" aria-label="닫기">×</button>
  <div id="detail">${applyPanel(x)}</div>
</dialog></div>`;

function detail(template, x) {
  const name = label(x);
  const url = ORIGIN + productPath(x);
  const image = new URL(src(x.detail || x.pic), ORIGIN).href;
  const service = ['클래스', '단체'].includes(x.cat);
  const title = (service ? '창원 ' : '') + name + ' | ' + (x.story ? x.story.tail : x.meta) + ' | 태장';
  const description = x.guide ? x.summary : x.story.summary;
  const entity = {
    '@type': service || !x.price ? 'Service' : 'Product', name, url, image, description,
    ...(service || !x.price ? { provider: { '@id': ORIGIN + '/#organization' } } : {}),
    ...(x.price ? { offers: { '@type': 'Offer', price: x.price, priceCurrency: 'KRW', url } } : {}),
  };
  const trail = { '@type': 'BreadcrumbList', itemListElement:
    [['홈', ORIGIN + '/'], ['서비스·상품', ORIGIN + '/resources'], [name, url]]
      .map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) };
  const main = (x.guide ? classMain : productMain)(x, name);
  return template.replace(/<main\b[\s\S]*?<\/main>/, () => main)
    .replace(/<title>.*?<\/title>/, () => '<title>' + esc(title) + '</title>')
    .replace(/<meta name="description"[^>]*>/, () => '<meta name="description" content="' + esc(description) + '">')
    .replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + url + '">')
    .replace('</head>', () => metadata(title, description, image, name) + schema({ '@graph': [entity, trail] }) + '</head>')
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
  const index = `<details class="catalog-index"><summary>모든 수업·상품 목록 보기</summary>
    <nav aria-label="상품별 상세 안내">${links.join('\n')}</nav></details>`;
  const title = template.match(/<title>(.*?)<\/title>/)[1];
  const description = template.match(/<meta name="description" content="([^"]+)"/)[1];
  const meta = metadata(title, description, ORIGIN + '/assets/images/terrarium/terrarium-display.webp', '태장 테라리움 작품');
  await writeFile(file, template.replace('<!-- catalog-links -->', () => index)
    .replace('</head>', () => meta + schema(list) + '</head>'));
  const home = path.join(root, 'index.html');
  const page = await readFile(home, 'utf8');
  if (!page.includes('<!-- home-classes -->')) throw Error('Missing home class placeholder');
  await writeFile(home, page.replace('<!-- home-classes -->', homeClasses));
  return files;
}
