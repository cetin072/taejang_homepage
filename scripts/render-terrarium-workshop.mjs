import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const assetRoot = 'assets/images/terrarium/';
const previewContexts = new Set(['deploy-preview', 'branch-deploy', 'preview-server', 'dev']);
const dataFile = new URL('./terrarium/terrarium-products.json', import.meta.url);
const templateFile = new URL('./terrarium/workshop.html', import.meta.url);
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const image = ([file, width, height, alt], priority = false) =>
  `<img src="${assetRoot}${escape(file)}" width="${width}" height="${height}" alt="${escape(alt)}" decoding="async" ${priority ? 'fetchpriority="high"' : 'loading="lazy"'}>`;

function isStoreUrl(value) {
  return /^https:\/\/(?:m\.)?smartstore\.naver\.com\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_/-]+)?\/?$/.test(value ?? '');
}

function storeLink(url, label, className = 'tw-link') {
  return isStoreUrl(url) ? `<a class="${className}" href="${escape(url)}">${label} <span aria-hidden="true">↗</span></a>` : '';
}

function productCard(product, data, preview) {
  const { id, name, care, description, vessel, plants, size, price, madeBy } = product;
  const urls = [product.image, ...product.views];
  const specs = [
    ['용기', vessel], ['관리', care], ['식물', plants], ['담은 손', madeBy],
    ['크기', preview ? null : size], ['출고', data.shipping],
    ['가격', preview || !price ? null : `${new Intl.NumberFormat('ko-KR').format(price)}원`],
  ];
  const images = urls.map((photo, index) =>
    `<figure><a href="${assetRoot}${escape(photo[0])}">${image(photo)}</a><figcaption>${escape(photo[4] ?? (index === 0 ? '견본 전경' : '실물 사진'))}</figcaption></figure>`);
  return `<article class="tw-card" data-work="${id}">
    <details class="tw-product">
      <summary>
        <div class="tw-frame">${image(product.image)}</div>
        <h3>${escape(name)}</h3>
        <p class="tw-card-meta">${!preview && size ? `${escape(size)} · ` : ''}관리 ${escape(care)}</p>
        ${!preview && price ? `<p class="tw-price">${new Intl.NumberFormat('ko-KR').format(price)}원</p>` : ''}
      </summary>
      <div class="tw-product-detail">
        <div class="tw-detail-images">${images.join('')}</div>
        <div class="tw-detail-copy">
          <h2>${escape(name)}</h2><p>${escape(description)}</p>
          <dl>${specs.filter(([, value]) => value).map(([key, value]) =>
            `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
          <p class="tw-sample">${escape(data.sampleNote)}</p>
          <p class="tw-caption">${escape(data.storeNotice)}</p>
          ${storeLink(product.storeUrl, '스마트스토어에서 구매', 'tw-action')}
        </div>
      </div>
    </details>
  </article>`;
}

export function isTerrariumPreview(env = process.env) {
  return previewContexts.has(env.CONTEXT);
}

export async function renderTerrariumWorkshop(outputRoot, env = process.env, providedData) {
  const preview = isTerrariumPreview(env);
  const data = providedData ?? JSON.parse(await readFile(dataFile, 'utf8'));
  const readyProducts = data.products.filter(product => product.price > 0 && isStoreUrl(product.storeUrl));
  const ready = readyProducts.length >= 3 && data.hero.placedInSpaceApproved === true
    && data.process.length === 3 && data.process.every(step => step.approved === true);
  if (!preview && !ready) {
    console.info('Terrarium: using the published page until the release conditions are met.');
    return;
  }

  const { desktop, mobile } = data.hero;
  const products = preview ? data.products : readyProducts;
  const cards = products.map(product => productCard(product, data, preview));
  const services = data.services.map(service => `<li>
    <h3>${escape(service.name)}</h3><p>${escape(service.description)}</p>
    ${service.id === 'group' ? '<p class="tw-caption">상생구매 상담</p>' : ''}
    ${storeLink(service.storeUrl, '구매') || (service.topic ?
      `<a class="tw-link" href="#th-contact" data-home-inquiry-open data-inquiry-topic="${escape(service.topic)}" aria-haspopup="dialog" aria-controls="home-inquiry-dialog">상담</a>` : '')}
  </li>`);
  const fields = {
    robots: preview ? 'noindex,nofollow' : 'index,follow',
    hero: `<picture><source media="(max-width: 760px)" srcset="${assetRoot}${escape(mobile[0])}" width="${mobile[1]}" height="${mobile[2]}">${image(desktop, true)}</picture>`,
    heroCaption: escape(data.products[0].name),
    texture: image(data.texture),
    process: data.process.map(step => `<li><div class="tw-step-photo">${image(step.image)}</div><h3>${escape(step.title)}</h3><p>${escape(step.text)}</p></li>`).join(''),
    gallery: `<div class="tw-grid">${cards.slice(0, 6).join('')}</div>` +
      (cards.length > 6 ? `<details class="tw-more"><summary><span>전체</span></summary><div class="tw-grid">${cards.slice(6).join('')}</div></details>` : ''),
    services: services.join(''),
    sampleNote: escape(data.sampleNote),
    shipping: escape(data.shipping),
    storeNotice: escape(data.storeNotice),
    storeLink: storeLink(data.storeUrl, '지리산아래'),
    previewForm: preview ? 'data-terrarium-preview' : '',
    previewDisabled: preview ? 'disabled' : '',
    previewNotice: preview ? '<p class="tw-caption">미리보기에서는 상담이 접수되지 않습니다.</p>' : '',
  };

  const files = new Set([desktop, mobile, data.texture, ...data.process.map(step => step.image),
    ...products.flatMap(product => [product.image, ...product.views])].map(photo => photo[0]));
  for (const file of files) {
    if (!/^[a-z0-9-]+\.webp$/.test(file) || !(await stat(path.join(outputRoot, assetRoot, file))).isFile()) {
      throw new Error(`Missing terrarium photo: ${file}`);
    }
  }
  const template = await readFile(templateFile, 'utf8');
  await writeFile(path.join(outputRoot, 'terrarium.html'),
    template.replace(/\{\{(\w+)\}\}/g, (_, name) => fields[name] ?? ''));
}
