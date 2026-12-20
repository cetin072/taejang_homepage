import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { ORIGIN, validateKey } from '../scripts/public-search.mjs';

export function sitemapEntries(xml) {
  if (!/<urlset\b/.test(xml) || !/<\/urlset>/.test(xml)) throw Error('Expected a sitemap urlset');
  const entries = new Map();
  for (const [block] of xml.matchAll(/<url>[\s\S]*?<\/url>/g)) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.replaceAll('&amp;', '&');
    const date = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
    const url = new URL(loc);
    if (
      url.origin !== ORIGIN ||
      url.username ||
      url.password ||
      url.hash ||
      /\.html$/.test(url.pathname) ||
      !Number.isFinite(Date.parse(date))
    )
      throw Error('Unexpected sitemap entry');
    entries.set(url.href, date);
  }
  return entries;
}

export function changedUrls(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].filter(
    (url) => before.get(url) !== after.get(url),
  );
}

async function fetchText(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('Failed to read ' + url + ' (' + response.status + ')');
  return response.text();
}

async function main() {
  const { INDEXNOW_KEY: key } = JSON.parse(
    await readFile(new URL('../site-config.json', import.meta.url), 'utf8'),
  );
  if (!key) {
    console.log('IndexNow key is empty; skipped.');
    return;
  }
  validateKey(key);
  const [previousPublic, previousPromotions] = process.argv.slice(2);
  if (!previousPublic || !previousPromotions)
    throw Error('Pass both sitemap snapshots saved before deployment.');
  const before = new Map(),
    after = new Map();
  for (const [file, route] of [
    [previousPublic, '/sitemap.xml'],
    [previousPromotions, '/sitemap-promotions.xml'],
  ]) {
    for (const row of sitemapEntries(await readFile(file, 'utf8'))) before.set(...row);
    for (const row of sitemapEntries(await fetchText(ORIGIN + route))) after.set(...row);
  }
  const urls = changedUrls(before, after);
  if (!urls.length) {
    console.log('No changed public URLs.');
    return;
  }
  const keyLocation = ORIGIN + '/' + key + '.txt';
  if ((await fetchText(keyLocation)).trim() !== key) throw Error('Production ownership file does not match');
  for (let offset = 0; offset < urls.length; offset += 10000) {
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        host: new URL(ORIGIN).host,
        key,
        keyLocation,
        urlList: urls.slice(offset, offset + 10000),
      }),
    });
    if (![200, 202].includes(res.status)) throw Error('IndexNow returned ' + res.status);
  }
  console.log('Submitted ' + urls.length + ' changed URLs.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
