import { createHash } from 'node:crypto';
import { copyFile, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const data = new URL('./data/', import.meta.url);
const records = new URL('minhwa-works.json', data);
const escape = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const image = work => 'assets/images/minhwa/' + work.id + '.webp';

const artistName = '미담 서정희';

function workCredit(work, brief = false) {
  const roles = [[work.lineArtist, '선'], [work.colorArtist, '색']]
    .filter(([name]) => name?.trim())
    .map(([name, role]) => role + ' ' + name.trim());
  if (roles.length) return roles.join(' · ');
  const creator = work.creator?.trim();
  if (creator === artistName || creator === artistName + ' 작' || creator === '작가 작품') {
    return brief ? artistName : artistName + ' 작';
  }
  return creator || '';
}

function materialOf(work) {
  return work.material?.trim() || work.medium?.trim() || '';
}

function caption(work) {
  const credit = workCredit(work);
  const rows = [work.year, materialOf(work), work.size]
    .map(value => String(value ?? '').trim()).filter(Boolean);
  const availability = [];
  if (work.sale === true) availability.push('구매 상담 가능');
  if (work.rental === true) availability.push('기간 대여 상담 가능');
  return [
    credit ? '<p class="art-credit">' + escape(credit) + '</p>' : '',
    ...rows.map(value => '<p>' + escape(value) + '</p>'),
    availability.length ? '<p class="art-availability">' + availability.join(' · ') + '</p>' : '',
    work.note ? '<blockquote>' + escape(work.note) + '</blockquote>' : ''
  ].join('');
}

// WebP stores the canvas in a VP8X, VP8L or VP8 chunk, depending on its encoding.
function webpDimensions(bytes) {
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const kind = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > bytes.length) break;
    if (kind === 'VP8X' && length >= 10) return [1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3)];
    if (kind === 'VP8L' && length >= 5) {
      const packed = bytes.readUInt32LE(start + 1);
      return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)];
    }
    if (kind === 'VP8 ' && length >= 10) return [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    offset = start + length + length % 2;
  }
  return [];
}

async function sizeImages(html, root) {
  const pattern = /<img src="(assets\/images\/minhwa\/[^"]+\.webp)"/g;
  const sources = new Set([...html.matchAll(pattern)].map(match => match[1]));
  const dimensions = new Map();
  for (const source of sources) {
    const [width, height] = webpDimensions(await readFile(path.join(root, source)));
    if (!width || !height) throw new Error('Invalid gallery image dimensions: ' + source);
    dimensions.set(source, ' width="' + width + '" height="' + height + '"');
  }
  return html.replace(pattern, (tag, source) => tag + dimensions.get(source));
}

function approvedQuote(profile, field) {
  const quote = profile?.quotesApproved === true && profile[field]?.trim();
  return quote ? '<blockquote>“' + escape(quote) + '”</blockquote>' : '';
}

function biography(profile) {
  const years = [...profile.awards].sort((a, b) => b.year.localeCompare(a.year));
  const rankOrder = entry => entry.rank === '대상' ? 0 : entry.name === '대한민국미술대전' ? 1 : 2;
  const highlights = years.flatMap(({ year, entries }) => entries
    .map(award => ({ name: award.name, rank: award.rank.split('·').find(rank => rank === '대상' || rank === '특선') }))
    .filter(award => award.rank)
    .sort((a, b) => rankOrder(a) - rankOrder(b)).slice(0, 2)
    .map(award => ({ year, text: award.name + ' ' + award.rank }))).slice(0, 4);
  const row = (year, text) => '<div><dt>' + escape(year) + '</dt><dd>' + escape(text) + '</dd></div>';
  const history = years.map(({ year, entries }) => row(year, entries.map(entry => entry.name + ' ' + entry.rank).join(', '))).join('');
  const quote = approvedQuote(profile, 'quote');
  let previousYear;
  const featured = highlights.map(({ year, text }) => {
    const newYear = year !== previousYear;
    previousYear = year;
    return '<li><span class="award-year"' + (newYear ? '' : ' aria-hidden="true"') + '>' +
      (newYear ? escape(year) : '') + '</span><span>' + escape(text) + '</span></li>';
  }).join('');
  return '<div class="artist-profile"><h3>작가 약력</h3>' +
    (profile.artistApproved === true ? '' : '<p class="profile-status">작가 확인 전 초안</p>') +
    '<h4>주요 수상</h4><ul class="award-highlights">' + featured + '</ul>' +
    '<details><summary>약력 전체<span class="disclosure-mark" aria-hidden="true"></span></summary><dl>' + history + '</dl></details>' + quote +
    '<p class="studio-today">지금은 창원 태장의 작업대에서, 직원들 곁에서 밑그림을 옮기고 색을 함께 고릅니다.</p></div>';
}

const requiredPhotos = ['hands', 'craft', 'outline', 'color', 'finish', 'space'].map(key => 'studio-' + key + '.webp');
const slotName = /^minhwa-work-\d{2,}\.webp$/;

// Sources of the live gallery from the 2026-12-03 production deploy (24a0c5c3).
async function keepPublishedPage(outputRoot) {
  await copyFile(new URL('minhwa-published/minhwa-gallery.html', data), path.join(outputRoot, 'minhwa-gallery.html'));
  await copyFile(new URL('minhwa-published/minhwa-gallery.css', data), path.join(outputRoot, 'assets/css/minhwa-gallery.css'));
}

export async function renderMinhwaGallery(outputRoot, env = process.env, list = records, profileFile = new URL('minhwa-profile.json', data)) {
  const production = env.CONTEXT === 'production';
  let profile;
  try {
    const candidate = JSON.parse(await readFile(profileFile, 'utf8'));
    const validYear = row => typeof row?.year === 'string' && Array.isArray(row.entries) && row.entries.length &&
      row.entries.every(award => typeof award?.name === 'string' && typeof award.rank === 'string');
    if (Array.isArray(candidate?.awards) && candidate.awards.length && candidate.awards.every(validYear) &&
      ['quote', 'craftQuote'].every(key => candidate[key] == null || typeof candidate[key] === 'string')) profile = candidate;
  } catch (error) {
    if (!production || !(error instanceof SyntaxError || error.code === 'ENOENT')) throw error;
  }
  let works = [];
  try {
    const catalog = JSON.parse(await readFile(list, 'utf8'));
    if (Array.isArray(catalog) && catalog.every(work => work && typeof work.title === 'string' && work.title.trim())) {
      works = catalog;
    }
  } catch (error) {
    if (!production || !(error instanceof SyntaxError || error.code === 'ENOENT')) throw error;
    console.warn('Minhwa: artwork list unavailable; using the published page.');
  }
  const page = path.join(outputRoot, 'minhwa-gallery.html');
  const directory = path.join(outputRoot, 'assets/images/minhwa');
  const files = await readdir(directory);
  if (production) {
    for (const name of files.filter(name => name.startsWith('preview-studio-'))) await unlink(path.join(directory, name));
  }
  const slots = files.filter(name => slotName.test(name));
  const selected = new Set(works.map(work => work.id + '.webp'));
  // 01 is the artist's selected cover; other IDs remain stable even when a work is excluded.
  const cover = works.find(work => work.id === 'minhwa-work-01');
  let ready = Boolean(cover) && selected.size === works.length &&
    [...selected].every(name => slots.includes(name));
  if (production) {
    const previews = JSON.parse(await readFile(new URL('minhwa-preview-images.json', data), 'utf8'));
    const knownSamples = new Set(previews.map(item => item.sha256));
    const sampleDirectory = new URL('minhwa-studio-preview/', data);
    for (const file of await readdir(sampleDirectory)) {
      knownSamples.add(createHash('sha256').update(await readFile(new URL(file, sampleDirectory))).digest('hex'));
    }
    ready = ready && works.length >= 3 && profile?.artistApproved === true && requiredPhotos.every(name => files.includes(name));
    if (ready) {
      for (const file of [...selected, ...requiredPhotos]) {
        const bytes = await readFile(path.join(directory, file));
        const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
        const [width, height] = webpDimensions(bytes);
        if (!webp || !width || !height || knownSamples.has(createHash('sha256').update(bytes).digest('hex'))) {
          ready = false;
          break;
        }
      }
    }
  }
  // Excluded works must not be reachable by direct URLs, including on a review deployment.
  for (const file of slots) {
    if (!ready || !selected.has(file)) await unlink(path.join(directory, file));
  }
  if (!ready) {
    await keepPublishedPage(outputRoot);
    console.info('Minhwa: keeping the published gallery and its stylesheet.');
  } else {
    // Only the review cover supplied for layout has an illustrative author label.
    // A replacement photograph takes its credit exclusively from the artwork record.
    if (!production && !workCredit(cover)) {
      const samples = JSON.parse(await readFile(new URL('minhwa-preview-images.json', data), 'utf8'));
      const digest = createHash('sha256').update(await readFile(path.join(directory, cover.id + '.webp'))).digest('hex');
      if (samples.some(sample => sample.id === cover.id && sample.sha256 === digest)) cover.creator = artistName;
    }
    const heroLabel = [cover.title, workCredit(cover, true)].filter(Boolean).map(escape).join(' · ');
    const card = work => {
      const year = String(work.year ?? '').trim();
      const material = materialOf(work);
      const yearLabel = year ? '<span class="art-year"> · ' + escape(year) + '</span>' : '';
      return `<details class="mh-artwork" id="${escape(work.id)}">
      <summary id="open-${escape(work.id)}">
        <img src="${image(work)}" alt="${escape(work.alt || work.title)}" loading="lazy" decoding="async">
        <h3><span class="art-title">${escape(work.title)}</span>${yearLabel}</h3>
        ${material ? '<span class="art-material">' + escape(material) + '</span>' : ''}
      </summary>
      <div class="art-meta">${caption(work)}</div>
      <a class="studio-link" href="${image(work)}">원본 크게 보기</a>
      <a class="studio-link" href="#mh-contact" data-home-inquiry-open data-inquiry-topic="원화 구매" data-inquiry-work="${escape(work.title)}">이 그림 걸어두기 상담</a>
    </details>`;
    };
    const grid = group => '<div class="mh-artwork-grid">' + group.map(card).join('') + '</div>';
    const gallery = grid(works.slice(0, 6)) + (works.length > 6
      ? '<details class="mh-more"><summary>전체 작품 <span class="disclosure-mark" aria-hidden="true"></span></summary>' + grid(works.slice(6)) + '</details>' : '');
    // Only review builds receive the styling photographs. Approved originals can use these same paths.
    const photos = {};
    const labels = { gift: '부채에 그린 꽃과 새', hands: '한 작업대에 나란히 놓인 두 사람의 손과 채색 중인 민화', craft: '민화 보석함과 펼친 부채', outline: '민화 도안을 그리는 과정', finish: '민화 공예품의 마감 부분' };
    for (const key of Object.keys(labels)) {
      let filename = 'studio-' + key + '.webp';
      if (!production && !files.includes(filename)) {
        const source = new URL('minhwa-studio-preview/' + filename, data);
        filename = 'preview-' + filename;
        await copyFile(source, path.join(directory, filename));
      } else if (!files.includes(filename)) continue;
      if (production && key === 'gift') {
        // This optional photograph falls back to the required finishing shot.
        const [width, height] = webpDimensions(await readFile(path.join(directory, filename)));
        if (!width || !height) continue;
      }
      photos[key] = '<img src="assets/images/minhwa/' + filename + '" alt="' + labels[key] + '" loading="lazy" decoding="async">';
    }
    const artImage = work => '<img src="' + image(work) + '" alt="' + escape(work.alt || work.title) + '" loading="lazy">';
    const others = works.filter(work => work.id !== cover.id);
    photos.space = files.includes('studio-space.webp')
      ? '<img src="assets/images/minhwa/studio-space.webp" alt="밝은 벽에 민화가 걸린 공간" loading="lazy">'
      : artImage(others[0] || cover);
    photos.detail = artImage(others[2] || others[0] || cover);
    photos.occasion = artImage(others[1] || others[0] || cover);
    photos.gift ||= photos.finish;
    const html = (await readFile(page, 'utf8'))
      .replace('<!-- minhwa-artworks -->', () => gallery)
      .replace('<!-- minhwa-craft-quote -->', () => approvedQuote(profile, 'craftQuote'))
      .replace('<!-- minhwa-profile -->', () => profile ? biography(profile) : '')
      .replace(/<!-- studio:(\w+) -->/g, (_, key) => photos[key] || '')
      .replace('<!-- minhwa-hero-caption -->', () => '<figcaption>' + heroLabel + '<span class="hero-crop-note"> · 부분</span></figcaption>')
      .replace('alt="대표 민화 작품"', () => 'alt="' + escape(cover.alt || cover.title) + '"')
      .replace('<!-- minhwa-work-options -->', () => works.map(w => '<option value="' + escape(w.title) + '"></option>').join(''));
    await writeFile(page, await sizeImages(html, outputRoot));
  }
  if (['branch-deploy', 'deploy-preview'].includes(env.CONTEXT)) {
    let html = (await readFile(page, 'utf8'))
      .replace('<meta name="robots" content="index, follow">', '<meta name="robots" content="noindex, nofollow">');
    if (env.DEPLOY_PRIME_URL) {
      const origin = new URL(env.DEPLOY_PRIME_URL).origin;
      html = html.replace(/(<meta (?:property="og:(?:url|image)"|name="twitter:image") content=")https:\/\/taejang\.co\.kr/g, '$1' + origin);
    }
    await writeFile(page, html);
  }
}
