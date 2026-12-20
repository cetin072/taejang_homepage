import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  decodeText, isStaticArticle, promotionEntries, readRss, readSitemap, renderRss, rssUrl, siteOrigin
} from '../netlify/edge-functions/_shared/public-rss.mjs';

async function publicResponse(request, url) {
  // These are read-only requests. Never publish a partial feed on failure.
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await request(url, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw Error('RSS source HTTP ' + response.status + ': ' + url);
      return response;
    } catch (error) {
      const transient = error.name === 'TimeoutError' ||
        ['EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET'].includes(error.cause?.code);
      if (!transient || attempt >= 2) throw error;
      await delay(500 * (attempt + 1));
    }
  }
}

function metadata(html) {
  const head = html.match(/<head\b[^>]*>[\s\S]*?<\/head>/i)?.[0] || '';
  return {
    title: decodeText(head.match(/<title>([^<]+)<\/title>/i)?.[1] || '').trim(),
    description: decodeText(head.match(/<meta name="description" content="([^"]+)"/i)?.[1] || '').trim(),
    image: head.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] || '',
    rss: head.includes('rel="alternate" type="application/rss+xml"') && head.includes('href="' + rssUrl + '"')
  };
}

export async function buildPublicRss({ outputRoot, request = fetch }) {
  const staticSitemap = readSitemap(await readFile(path.join(outputRoot, 'sitemap.xml'), 'utf8'));
  const items = [];
  const descriptions = new Set();
  for (const row of staticSitemap) {
    const route = new URL(row.url).pathname;
    const file = route === '/' ? 'index.html' : route.slice(1) + '.html';
    const { title, description, image, rss } = metadata(await readFile(path.join(outputRoot, file), 'utf8'));
    if (description.length < 80 || description.length > 140 || descriptions.has(description)) {
      throw Error('Expected a unique SEO description of 80–140 characters: ' + file + ' (' + description.length + ')');
    }
    if (!rss || !/^https:\/\//.test(image)) throw Error('Missing RSS link or absolute OG image: ' + file);
    descriptions.add(description);
    if (isStaticArticle(row.url)) {
      items.push({ ...row, title: title.split(' | 농업회사법인 태장 주식회사')[0], description });
    }
  }

  const [sitemapSource, feedSource] = await Promise.all([
    publicResponse(request, siteOrigin + '/sitemap-promotions.xml'),
    publicResponse(request, siteOrigin + '/.netlify/functions/public-promotion-feed?format=json&media=browser')
  ]);
  const sitemap = readSitemap(await sitemapSource.text());
  const payload = await feedSource.json();
  if (!Array.isArray(payload.items)) throw Error('Expected approved public promotion feed');
  const records = payload.items.filter(item => item?.id?.startsWith('promotion-'))
    .map(item => ({ ...item, content_id: item.id.slice('promotion-'.length), external_url: item.externalUrl }));
  const ids = new Set(records.map(row => row.content_id));
  // Some approved source links have a different card ID in the archive.
  // Read only these individual public sitemap pages to fill their feed metadata.
  const details = await Promise.all(sitemap.filter(row => !ids.has(new URL(row.url).searchParams.get('id')))
    .map(async ({ url }) => {
      const target = new URL(url);
      const id = target.searchParams.get('id');
      if (target.origin !== siteOrigin || target.pathname !== '/promotion' || !/^[0-9a-f-]{36}$/i.test(id || '')) {
        throw Error('Unexpected promotion sitemap URL: ' + url);
      }
      const { title, description } = metadata(await (await publicResponse(request, url)).text());
      return { content_id: id, title: title.split(' | ')[0], summary: description };
    }));
  const entries = [...items, ...promotionEntries(sitemap, [...records, ...details])];
  const filename = path.join(outputRoot, 'rss.xml');
  await writeFile(filename, renderRss(entries), 'utf8');
  const rssItems = readRss(await readFile(filename, 'utf8'));
  const actual = new Set(rssItems.map(row => row.url));
  const expected = [...staticSitemap.filter(row => isStaticArticle(row.url)), ...sitemap];
  if (rssItems.length !== expected.length || actual.size !== expected.length
      || expected.some(row => !actual.has(row.url))) {
    throw Error('RSS URLs must match the article URLs in both public sitemaps');
  }
  return rssItems.length;
}
