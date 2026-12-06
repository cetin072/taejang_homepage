import { readFile, writeFile, open } from 'node:fs/promises';
import path from 'node:path';

const assetRoot = 'assets/images/terrarium/';
const previewContexts = new Set(['deploy-preview', 'branch-deploy', 'preview-server', 'dev']);
const dataFile = new URL('./terrarium/terrarium-products.json', import.meta.url);
const templateFile = new URL('./terrarium/workshop.html', import.meta.url);
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const imageUrl = file => assetRoot + file + '.webp';
const validStore = url => /^https:\/\/(?:m\.)?smartstore\.naver\.com\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_/-]+)?\/?$/.test(url ?? '');

// Read only the WebP header so declared sizes follow the exported assets.
async function photoSize(file) {
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(30);
    await handle.read(header, 0, header.length, 0);
    switch (header.toString('ascii', 12, 16)) {
      case 'VP8 ': return [header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff];
      case 'VP8X': return [1 + header.readUIntLE(24, 3), 1 + header.readUIntLE(27, 3)];
      case 'VP8L': {
        const bits = header.readUInt32LE(21);
        return [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
      }
      default: throw new Error('Unknown WebP format: ' + file);
    }
  } finally {
    await handle.close();
  }
}

function card(p, officialStoreUrl) {
  const storeUrl = validStore(p.storeUrl) ? p.storeUrl : officialStoreUrl;
  const staged = p.staged.map(file => ({file, label: '연출'}));
  const photos = staged.concat(p.originals.map(file => ({file, label:'실물 사진'})));
  const coverIndex = photos.findIndex(photo => photo.file === p.cover);
  if (coverIndex > 0) photos.unshift(...photos.splice(coverIndex, 1));
  const first = photos[0];
  const second = coverIndex > 0 ? staged[0] : staged[1];
  const photoLinks = photos.map(({file, label}, index) =>
    `<a href="${imageUrl(file)}" data-label="${label}">${label} ${index + 1}</a>`).join(' ');
  return `<details class="card" data-work="${escape(p.id)}" data-care="${escape(p.care)}">
    <summary aria-label="${escape(p.name)} 자세히 보기">
      <div class="ph"><img class="a" src="${imageUrl(first.file)}" alt="${escape(p.name)} · ${first.label}" loading="lazy">
      ${second ? `<img class="b" src="${imageUrl(second.file)}" alt="" loading="lazy">` : ''}
      <span class="cnt">사진 ${photos.length}장</span></div>
      <div class="c-body"><h3>${escape(p.name)}</h3>
      <p class="c-desc">${escape(p.summary)}</p><div class="chips"><span class="chip">${escape(p.vessel)}</span><span class="chip">관리 ${escape(p.care)}</span></div>
      <span class="c-more">자세히 보기 →</span></div>
    </summary>
    <div class="details-copy"><p class="description">${escape(p.description)}</p>
      <dl><dt>용기</dt><dd>${escape(p.vessel)}</dd><dt>관리</dt><dd>${escape(p.care)} · ${p.care === '쉬움' ? '뚜껑이 있어 물 줄 일이 적음' : '흙이 빨리 말라 자주 살핌'}</dd>
      ${p.size ? `<dt>크기</dt><dd>${escape(p.size)}</dd>` : ''}
      ${p.weight ? `<dt>무게</dt><dd>${escape(p.weight)}</dd>` : ''}
      </dl>
      <p>사진은 견본입니다. 배경과 소품은 연출입니다.</p><div class="photos">${photoLinks}</div>
      ${storeUrl ? `<a class="product-store" href="${escape(storeUrl)}" target="_blank" rel="noopener">공식 판매처 ↗</a>` : ''}
    </div></details>`;
}

export function isTerrariumPreview(env = process.env) {
  return previewContexts.has(env.CONTEXT);
}

export async function renderTerrariumWorkshop(outputRoot, env = process.env, providedData) {
  const preview = isTerrariumPreview(env);
  const data = providedData ?? JSON.parse(await readFile(dataFile, 'utf8'));
  const ready = data.products.filter(p => p.price > 0 && validStore(p.storeUrl));
  if (!preview && (ready.length < 3 || !data.placedInSpaceApproved || !data.processPhotosApproved || !data.galleryPhotosApproved)) return;
  const products = preview ? data.products : ready;
  const closed = products.filter(p => p.care === '쉬움').length;
  const officialStoreUrl = validStore(data.storeUrl) ? data.storeUrl : '';
  const storeAttributes = officialStoreUrl
    ? `href="${escape(officialStoreUrl)}" target="_blank" rel="noopener"`
    : 'aria-disabled="true"';
  const fields = {
    robots: preview ? 'noindex,nofollow' : 'index,follow',
    cards: products.map(product => card(product, officialStoreUrl)).join('\n'),
    count: products.length, closed, open: products.length - closed,
    extra: Math.max(0, products.length - 6), storeAttributes,
    storeArrow: officialStoreUrl ? ' ↗' : '',
    previewForm: preview ? 'data-terrarium-preview' : '', previewDisabled: preview ? 'disabled' : '',
    previewNotice: preview ? '<p class="note">미리보기에서는 상담이 접수되지 않습니다.</p>' : '',
  };
  const template = await readFile(templateFile, 'utf8');
  const html = template.replace(/\{\{(\w+)\}\}/g, (_, name) => fields[name]);
  const files = new Set([...html.matchAll(/(?:src|srcset|href)="(assets\/images\/terrarium\/[^"]+)"/g)].map(m => m[1]));
  const dimensions = new Map(await Promise.all([...files].map(async file =>
    [file, await photoSize(path.join(outputRoot, file))])));
  const sizedHtml = html.replace(/<(img|source|a)\b([^>]*?) (src|srcset|href)="(assets\/images\/terrarium\/[^"]+)"/g,
    (tag, element, _attributes, _urlAttribute, file) => {
      const [width, height] = dimensions.get(file);
      const prefix = element === 'a' ? 'data-' : '';
      return tag + ` ${prefix}width="${width}" ${prefix}height="${height}"`;
    });
  await writeFile(path.join(outputRoot, 'terrarium.html'), sizedHtml);
}
