// Run against the built site served with Netlify rules (or a Deploy Preview).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

import path from 'node:path';
import { serveSearchPreview } from '../scripts/serve-search-preview.mjs';
const rules = (await readFile('dist/_redirects', 'utf8'))
  .trim()
  .split('\n')
  .map((line) => line.split(/\s+/));
const local = process.argv[2] ? null : await serveSearchPreview(path.resolve('dist'), rules);
const base = new URL(process.argv[2] || 'http://127.0.0.1:' + local.address().port);
const redirects = rules.filter((parts) => parts.at(-1) === '301!');
const paths = new Set();
const pageLinks = new Set();
const observedTitles = new Set();
const observedDescriptions = new Set();
for (const parts of redirects) {
  const [from] = parts,
    target = parts.at(-2);
  const url = new URL(from, base);
  if (parts.length === 4) url.search = parts[1];
  const res = await fetch(url, { redirect: 'manual' });
  assert.equal(res.status, 301, url.href);
  const destination = new URL(res.headers.get('location'), url);
  assert.equal(destination.pathname + destination.search, target, url.href);
  paths.add(target);
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  channel: !process.env.CHROME_PATH && process.env.CI ? 'chrome' : undefined,
  headless: true,
});
try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  for (const route of paths) {
    const response = await page.goto(new URL(route, base).href, { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), route === '/404' ? 404 : 200, route);

    assert.equal(new URL(page.url()).pathname, route);
    const metadata = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content,
      graph: [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((tag) => {
        const json = JSON.parse(tag.textContent);
        return json['@graph'] || [json];
      }),
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      og: document.querySelector('meta[property="og:url"]')?.content,
    }));
    // A host-provided error body can differ from the site's 404 template.
    if (route !== '/404') {
      assert.equal(metadata.lang, 'ko');
      assert.ok(metadata.title.length <= 60 && !observedTitles.has(metadata.title), route);
      assert.ok(metadata.description && !observedDescriptions.has(metadata.description), route);
      observedTitles.add(metadata.title);
      observedDescriptions.add(metadata.description);
      const org = metadata.graph.find(
        (n) => Array.isArray(n['@type']) && n['@type'].includes('LocalBusiness'),
      );
      assert.ok(org?.email && org.address?.streetAddress && org.image && org.logo, route);
      assert.equal(metadata.canonical, 'https://taejang.co.kr' + route);
      assert.equal(metadata.og, metadata.canonical);
      if (route !== '/')
        assert.ok(
          metadata.graph.some((n) => n['@type'] === 'BreadcrumbList'),
          route,
        );
      if (route.startsWith('/activities/')) {
        const article = metadata.graph.find((n) => n['@type'] === 'Article');
        assert.ok(article?.headline && article.description && article.image && article.dateModified, route);
        if (route !== '/activities/staff-birthday-2026-08') assert.ok(article.datePublished, route);
        assert.equal(article.author['@id'], org['@id']);
        assert.equal(article.publisher['@id'], org['@id']);
      }
      if (route === '/standard-workplace')
        assert.equal(metadata.graph.find((n) => n['@type'] === 'FAQPage')?.mainEntity.length, 5);
    }
    for (const width of [320, 360, 390, 600, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const size = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(size <= width, route + ' ' + width + 'px scrollWidth=' + size);
    }
    const old = await page.locator('a[href]').evaluateAll((links) =>
      links
        .map((link) => new URL(link.href))
        .filter(
          (url) =>
            url.origin === location.origin &&
            /\.html$/.test(url.pathname) &&
            !/^\/(staff|app)\//.test(url.pathname),
        )
        .map((url) => url.href),
    );
    assert.deepEqual(old, [], route);
    const hrefs = await page.locator('a[href]').evaluateAll((links) =>
      links
        .map((a) => new URL(a.href))
        .filter((u) => [location.origin, 'https://taejang.co.kr'].includes(u.origin))
        .map((u) => u.pathname + u.search),
    );
    for (const href of hrefs) pageLinks.add(href);
  }
  for (const href of pageLinks) {
    if (href === '/404') continue;
    const res = await fetch(new URL(href, base), { redirect: 'manual' });
    assert.ok(res.status === 200, href + ' returned ' + res.status);
    await res.body?.cancel();
  }
  const sitemap = await (await fetch(new URL('/sitemap.xml', base))).text();
  const entries = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('Invalid sitemap XML');
    return [...doc.querySelectorAll('url')].map((el) => [
      el.querySelector('loc').textContent,
      el.querySelector('lastmod').textContent,
    ]);
  }, sitemap);
  assert.equal(new Set(entries.map(([url]) => url)).size, entries.length);
  for (const [url, date] of entries) {
    assert.ok(paths.has(new URL(url).pathname) && Number.isFinite(Date.parse(date)), url);
  }
  console.log(pageLinks.size + ' direct internal destinations; ' + entries.length + ' sitemap URLs');
} finally {
  await browser.close();
  local?.close();
}
console.log(redirects.length + ' legacy HTTP 301s; ' + paths.size + ' target routes; 7 widths');
