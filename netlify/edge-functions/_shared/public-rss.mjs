import '../../../assets/js/public-promotion-content.js';

export const siteOrigin = 'https://taejang.co.kr';
export const rssUrl = siteOrigin + '/rss.xml';
const articleUrl = /^https:\/\/taejang\.co\.kr\/(?:activities|workplace)\/[a-z0-9-]+$/;
const promotionUrl = /^https:\/\/taejang\.co\.kr\/promotion\?id=([0-9a-f-]{36})$/i;
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const xmlText = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/[&<>"']/g, char => entities[char]);
export const decodeText = value => value.replace(/&(amp|lt|gt|quot|apos|#39);/g, entity =>
  ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" })[entity]);
const tag = (xml, name) => decodeText(xml.match(new RegExp('<' + name + '>([^<]*)<\\/' + name + '>'))?.[1] || '');
export const isStaticArticle = address => articleUrl.test(address);

export function readSitemap(xml) {
  if (!/<urlset\b/.test(xml)) throw Error('Expected public URL sitemap');
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, row]) => ({
    url: tag(row, 'loc'),
    modified: tag(row, 'lastmod')
  }));
}

export function promotionEntries(sitemap, records) {
  const byId = new Map(records.map(row => [row.content_id, row]));
  return sitemap.map(({ url, modified }) => {
    const id = promotionUrl.exec(url)?.[1];
    const row = byId.get(id);
    if (!id || !row?.title?.trim()) throw Error('RSS is missing an approved promotion: ' + url);
    return {
      title: row.title.trim(),
      url,
      modified,
      description: globalThis.TAEJANG_PUBLIC_CONTENT.searchMetadata(row).description
    };
  });
}

export function readRss(xml) {
  if (!/<rss\b/.test(xml)) throw Error('Expected RSS output');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    title: tag(item, 'title'),
    url: tag(item, 'link'),
    description: tag(item, 'description'),
    modified: tag(item, 'dcterms:modified')
  }));
}

export function renderRss(entries) {
  const urls = new Set();
  const sorted = entries.map(entry => {
    const { title, url, description, modified } = entry;
    const date = new Date(modified);
    if ((!isStaticArticle(url) && !promotionUrl.test(url)) || !title.trim() || !description.trim()
        || !Number.isFinite(+date) || urls.has(url)) throw Error('Invalid or duplicate RSS entry: ' + url);
    urls.add(url);
    return { ...entry, modified: date.toISOString() };
  }).sort((a, b) => +new Date(b.modified) - +new Date(a.modified) || a.url.localeCompare(b.url));
  const items = sorted.map(({ title, url, description, modified }) => {
    const address = xmlText(url);
    return '  <item><title>' + xmlText(title) + '</title><link>' + address + '</link>' +
      '<guid isPermaLink="true">' + address + '</guid><description>' + xmlText(description) + '</description>' +
      '<pubDate>' + new Date(modified).toUTCString() + '</pubDate><dcterms:modified>' + modified + '</dcterms:modified></item>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/">\n' +
    '<channel><title>태장 소식</title><link>' + siteOrigin + '/</link><language>ko</language>' +
    '<description>태장의 일터와 지역 활동, 홈페이지 소식을 전합니다.</description>' +
    '<atom:link href="' + rssUrl + '" rel="self" type="application/rss+xml" />\n' +
    items.join('\n') + '\n</channel>\n</rss>\n';
}
