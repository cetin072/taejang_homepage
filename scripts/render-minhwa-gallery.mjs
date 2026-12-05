import { createHash } from 'node:crypto';
import { copyFile, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const data = new URL('./data/', import.meta.url);
const records = new URL('minhwa-works.json', data);
const escape = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const image = work => 'assets/images/minhwa/' + work.id + '.webp';

function caption(work) {
  const details = [work.creator, work.size].filter(Boolean);
  if (work.sale === true) details.push('구매 상담 가능');
  if (work.rental === true) details.push('기간 대여 상담 가능');
  return [
    details.length ? '<p>' + details.map(escape).join(' · ') + '</p>' : '',
    work.note ? '<blockquote>' + escape(work.note) + '</blockquote>' : ''
  ].join('');
}

const slotName = /^minhwa-work-\d{2,}\.webp$/;

// Sources of the live gallery from the 2026-12-03 production deploy (24a0c5c3).
async function keepPublishedPage(outputRoot) {
  await copyFile(new URL('minhwa-published/minhwa-gallery.html', data), path.join(outputRoot, 'minhwa-gallery.html'));
  await copyFile(new URL('minhwa-published/minhwa-gallery.css', data), path.join(outputRoot, 'assets/css/minhwa-gallery.css'));
}

export async function renderMinhwaGallery(outputRoot, env = process.env, list = records) {
  const production = env.CONTEXT === 'production';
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
    ready = ready && works.length >= 3;
    if (ready) {
      for (const file of selected) {
        const bytes = await readFile(path.join(directory, file));
        const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
        if (!webp || knownSamples.has(createHash('sha256').update(bytes).digest('hex'))) {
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
    const card = work => `<details class="mh-artwork" id="${escape(work.id)}">
      <summary id="open-${escape(work.id)}"><img src="${image(work)}" alt="${escape(work.alt || work.title)}" loading="lazy" decoding="async"><h3>${escape(work.title)}</h3></summary>
      <div class="art-meta">${caption(work)}</div>
      <a class="studio-link" href="${image(work)}">원본 크게 보기</a>
      <a class="studio-link" href="#mh-contact" data-home-inquiry-open data-inquiry-topic="원화 구매" data-inquiry-work="${escape(work.title)}">이 작품 문의</a>
    </details>`;
    const grid = group => '<div class="mh-artwork-grid">' + group.map(card).join('') + '</div>';
    const gallery = grid(works.slice(0, 6)) + (works.length > 6
      ? '<details class="mh-more"><summary>전체 작품 <span aria-hidden="true">＋</span></summary>' + grid(works.slice(6)) + '</details>' : '');
    // Only review builds receive the styling photographs. Approved originals can use these same paths.
    const photos = {};
    const labels = { hands: '창가 작업대에 앉아 한지에 꽃을 그리는 모습', craft: '민화 보석함과 펼친 부채', outline: '민화 도안을 그리는 과정', finish: '민화 공예품의 마감 부분' };
    for (const key of Object.keys(labels)) {
      let filename = 'studio-' + key + '.webp';
      if (!production && !files.includes(filename)) {
        const source = new URL('minhwa-studio-preview/' + filename, data);
        filename = 'preview-' + filename;
        await copyFile(source, path.join(directory, filename));
      } else if (!files.includes(filename)) continue;
      photos[key] = '<img src="assets/images/minhwa/' + filename + '" alt="' + labels[key] + '" loading="lazy" decoding="async">';
    }
    const artImage = work => '<img src="' + image(work) + '" alt="' + escape(work.alt || work.title) + '" loading="lazy">';
    photos.space = artImage(cover);
    photos.occasion = artImage(works.find(work => work.id !== cover.id) || cover);
    const html = (await readFile(page, 'utf8'))
      .replace('<!-- minhwa-artworks -->', () => gallery)
      .replace(/<!-- studio:(\w+) -->/g, (_, key) => photos[key] || '')
      .replace('<!-- minhwa-hero-caption -->', () => '<figcaption>' + escape(cover.title) + '<span class="hero-crop-note"> · 부분</span></figcaption>')
      .replace('alt="대표 민화 작품"', () => 'alt="' + escape(cover.alt || cover.title) + '"')
      .replace('<!-- minhwa-work-options -->', () => works.map(w => '<option value="' + escape(w.title) + '"></option>').join(''));
    await writeFile(page, html);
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
