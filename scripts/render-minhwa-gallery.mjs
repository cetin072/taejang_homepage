import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const records = new URL('./data/minhwa-works.json', import.meta.url);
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

export async function renderMinhwaGallery(outputRoot, env = process.env) {
  const works = JSON.parse(await readFile(records, 'utf8'));
  const temporary = new Set(works.map(work => work.previewSha256));
  if (works.length !== 10 || works.some((work, i) => work.id !== 'minhwa-work-' + String(i + 1).padStart(2, '0'))) {
    throw Error('Expected ten stable Minhwa artwork slots, numbered 01 through 10.');
  }
  for (const work of works) {
    const bytes = await readFile(path.join(outputRoot, image(work)));
    if (env.CONTEXT === 'production' && temporary.has(createHash('sha256').update(bytes).digest('hex'))) {
      throw Error('Replace the temporary Minhwa artwork before production: ' + work.id);
    }
  }
  const page = path.join(outputRoot, 'minhwa-gallery.html');
  const cards = works.map(work => `<figure class="mh-artwork" id="${work.id}">
    <a class="mh-image-link" href="${image(work)}" aria-label="${escape(work.title)} 크게 보기">
      <img src="${image(work)}" alt="${escape(work.alt || work.title)}" loading="lazy" decoding="async">
    </a>
    <figcaption><h3>${escape(work.title)}</h3>${caption(work)}
      <a class="mh-text-link" href="#mh-contact" data-home-inquiry-open data-inquiry-topic="원화 구매" data-inquiry-work="${escape(work.title)}" aria-haspopup="dialog" aria-controls="home-inquiry-dialog">이 작품으로 문의</a>
    </figcaption>
  </figure>`).join('\n');
  let html = (await readFile(page, 'utf8'))
    .replace('<!-- minhwa-artworks -->', () => cards)
    .replace('<!-- minhwa-hero-caption -->', () => '<figcaption>' + escape(works[0].title) + caption(works[0]) + '</figcaption>')
    .replace('alt="대표 민화 작품"', () => 'alt="' + escape(works[0].alt || works[0].title) + '"')
    .replace('<!-- minhwa-work-options -->', () => works.map(w => '<option value="' + escape(w.title) + '"></option>').join(''));
  if (['branch-deploy', 'deploy-preview'].includes(env.CONTEXT) && env.DEPLOY_PRIME_URL) {
    const origin = new URL(env.DEPLOY_PRIME_URL).origin;
    html = html.replace(/(<meta (?:property="og:(?:url|image)"|name="twitter:image") content=")https:\/\/taejang\.co\.kr/g, '$1' + origin);
  }
  await writeFile(page, html);
}
