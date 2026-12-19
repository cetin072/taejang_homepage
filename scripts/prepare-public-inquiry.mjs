import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

export async function preparePublicInquiry(outputRoot, preview) {
  const home = path.join(outputRoot, 'index.html');
  const partnership = path.join(outputRoot, 'partnership.html');
  const config = JSON.parse(await readFile(path.join(outputRoot, 'assets/data/home-spotlight.json'), 'utf8'));
  const index = await readFile(home, 'utf8');
  // The participation section already provides both investment links.
  const choices = (preview ? Object.entries(config.variants) : [[config.active, config.variants[config.active]]])
    .filter(([key]) => key !== 'a' || !index.includes('id="notice-a"'));
  const banner = config.enabled && choices.length ? `<section class="home-spotlight" aria-label="안내">${choices.map(([key, item]) =>
    `<div class="container home-spotlight-row" id="notice-${escape(key)}"${preview && key !== config.active ? ' data-spotlight-alternate' : ''}>
      <div><span class="home-spotlight-label">${escape(item.label)}</span><h2>${escape(item.title)}</h2></div>
      <div class="btns">${item.links.map(link => `<a class="btn line" href="${escape(link.href)}">${escape(link.label)}</a>`).join('')}</div>
    </div>`
  ).join('')}</section>` : '';
  await writeFile(home, index.replace('<!-- home-spotlight -->', banner));
  if (preview) {
    const page = await readFile(partnership, 'utf8');
    await writeFile(partnership, page.replace('data-inquiry-submit>', 'data-inquiry-submit disabled>')
      .replace('name="taejang-inquiry" method="POST"', 'name="taejang-inquiry" data-inquiry-preview method="POST"'));
  }
}
