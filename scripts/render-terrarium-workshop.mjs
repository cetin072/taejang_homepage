import { readFile, writeFile, stat, mkdir } from 'node:fs/promises';
import path from 'node:path';

const assetRoot = 'assets/images/terrarium/';
const previewContexts = new Set(['deploy-preview', 'branch-deploy', 'preview-server', 'dev']);
const dataFile = new URL('./terrarium/terrarium-products.json', import.meta.url);
const templateFile = new URL('./terrarium/workshop.html', import.meta.url);
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const money = value => new Intl.NumberFormat('ko-KR').format(value) + '원';
const imageUrl = file => assetRoot + file + '.webp';
const validStore = url => /^https:\/\/(?:m\.)?smartstore\.naver\.com\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_/-]+)?\/?$/.test(url ?? '');

function card(p) {
  const staged = p.staged.map(file => ({file, label: '연출'}));
  const photos = staged.concat(p.originals.map(file => ({file, label:'실물 사진'})));
  const [first, second] = staged;
  const photoLinks = photos.map(({file, label}, index) =>
    `<a href="${imageUrl(file)}" data-label="${label}">${label} ${index + 1}</a>`).join(' ');
  return `<details class="card" data-work="${escape(p.id)}" data-care="${escape(p.care)}">
    <summary aria-label="${escape(p.name)} 자세히 보기">
      <div class="ph"><img class="a" src="${imageUrl(first.file)}" alt="${escape(p.name)} 공간 연출" loading="lazy">
      ${second ? `<img class="b" src="${imageUrl(second.file)}" alt="" loading="lazy">` : ''}
      <span class="cnt">사진 ${photos.length}장</span><span class="view">자세히 보기 →</span></div>
      <div class="c-body"><div class="c-top"><h3>${escape(p.name)}</h3><span class="price">${money(p.price)}</span></div>
      <p class="c-desc">${escape(p.summary)}</p><div class="chips"><span class="chip">${escape(p.vessel)}</span><span class="chip">관리 ${escape(p.care)}</span></div>
      <span class="c-more">자세히 보기</span></div>
    </summary>
    <div class="details-copy"><p class="description">${escape(p.description)}</p>
      <dl><dt>용기</dt><dd>${escape(p.vessel)}</dd><dt>관리</dt><dd>${escape(p.care)} · ${p.care === '쉬움' ? '뚜껑이 있어 물 줄 일이 적음' : '흙이 빨리 말라 자주 살핌'}</dd>
      ${p.size ? `<dt>크기</dt><dd>${escape(p.size)}</dd>` : ''}
      <dt>출고</dt><dd>주문 후 7일 안에 출고</dd><dt>배송</dt><dd>택배 · 파손 시 다시 담아 보내거나 전액 환불</dd></dl>
      <p>사진은 견본입니다. 배경과 소품은 연출입니다.</p><div class="photos">${photoLinks}</div>
      <a class="product-action" href="${validStore(p.storeUrl) ? escape(p.storeUrl) : '#ask'}">${validStore(p.storeUrl) ? '지리산아래에서 구매 ↗' : '작품 상담'}</a>
    </div></details>`;
}

export function isTerrariumPreview(env = process.env) {
  return previewContexts.has(env.CONTEXT);
}

export async function renderTerrariumWorkshop(outputRoot, env = process.env, providedData) {
  const preview = isTerrariumPreview(env);
  const data = providedData ?? JSON.parse(await readFile(dataFile, 'utf8'));
  const ready = data.products.filter(p => p.price > 0 && validStore(p.storeUrl));
  if (!preview && (ready.length < 3 || !data.placedInSpaceApproved || !data.processPhotosApproved)) return;
  const products = preview ? data.products : ready;
  const closed = products.filter(p => p.care === '쉬움').length;
  const storeAction = validStore(data.storeUrl) ? `href="${escape(data.storeUrl)}">스토어 ↗` : 'href="#ask" data-kind="그 밖의 상담">구매 상담';
  const fields = {
    robots: preview ? 'noindex,nofollow' : 'index,follow',
    cards: products.map(card).join('\n'), count: products.length, closed, open: products.length - closed,
    extra: Math.max(0, products.length - 6), storeAction, footerStoreAction: storeAction,
    previewForm: preview ? 'data-terrarium-preview' : '', previewDisabled: preview ? 'disabled' : '',
    previewNotice: preview ? '<p class="note">미리보기에서는 상담이 접수되지 않습니다.</p>' : '',
  };
  const template = await readFile(templateFile, 'utf8');
  const html = template.replace(/\{\{(\w+)\}\}/g, (_, name) => fields[name]);
  const files = new Set([...html.matchAll(/(?:src|srcset|href)="(assets\/images\/terrarium\/[^"]+)"/g)].map(m => m[1]));
  for (const file of files) {
    if (!(await stat(path.join(outputRoot, file))).isFile()) throw new Error('Missing photo: ' + file);
  }
  // Use the same local font subsets without importing the site's layout rules.
  const siteCss = await readFile(new URL('../assets/css/styles.css', import.meta.url), 'utf8');
  const fonts = siteCss.match(/@font-face\s*\{[^}]+\}/g);
  await mkdir(path.join(outputRoot, 'assets/css'), { recursive: true });
  await writeFile(path.join(outputRoot, 'assets/css/terrarium-fonts.css'), fonts.join('\n'));
  await writeFile(path.join(outputRoot, 'terrarium.html'), html);
}
