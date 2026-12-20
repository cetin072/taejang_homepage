import { execFileSync } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const ORIGIN = 'https://taejang.co.kr';
const defaultImage = ORIGIN + '/images/og-taejang.png';
export const canonicalPath = (file) => (file === 'index.html' ? '/' : '/' + file.replace(/\.html$/, ''));
export const excluded = new Set([
  '404.html',
  'thanks.html',
  'promotion.html',
  'employee-app-privacy.html',
  'account-deletion.html',
  'worklog.html',
]);
const orgId = ORIGIN + '/#organization';
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
const jsonScript = (value) =>
  '<script type="application/ld+json">' + JSON.stringify(value).replaceAll('<', '\\u003c') + '</script>';

export function searchSource(file) {
  if (file.startsWith('products/')) return 'assets/js/resources-catalog.js';
  return file.includes('/') ? 'assets/js/content.js' : file;
}

export function sourceModified(repoRoot, file) {
  // Git checkout mtimes are reset at deployment. Only use mtime for untracked sources / fixtures.
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI', '--', file], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (iso) return new Date(iso).toISOString();
  } catch {
    /* standalone source export */
  }
  return stat(path.join(repoRoot, file)).then((s) => s.mtime.toISOString());
}

export function organization(config) {
  return {
    '@type': ['Organization', 'LocalBusiness'],
    '@id': orgId,
    name: '농업회사법인 태장 주식회사',
    alternateName: '태장',
    url: ORIGIN + '/',
    logo: ORIGIN + '/images/logo.png',
    image: ORIGIN + '/images/og-taejang.png',
    email: 'taejang2025@naver.com',
    address: {
      '@type': 'PostalAddress',
      streetAddress: '평산로 33, 신화 더 플렉스시티 422·423호',
      addressLocality: '창원시 의창구',
      addressRegion: '경상남도',
      addressCountry: 'KR',
    },
    ...(config.TELEPHONE ? { telephone: config.TELEPHONE } : {}),
    ...(config.SAME_AS.length ? { sameAs: config.SAME_AS } : {}),
  };
}

export function validateKey(key) {
  if (key && !/^[a-zA-Z0-9-]{8,128}$/.test(key)) throw Error('Invalid IndexNow key');
}

export async function publishSearch({ repoRoot, outputRoot, files }) {
  const cfg = JSON.parse(await readFile(path.join(repoRoot, 'site-config.json'), 'utf8'));
  validateKey(cfg.INDEXNOW_KEY);
  const routes = new Map(files.map((f) => ['/' + f, canonicalPath(f)]));
  function clean(value) {
    if (!value || value.startsWith('#')) return value;
    let url;
    try {
      url = new URL(value, ORIGIN + '/');
    } catch {
      return value;
    }
    const route = routes.get(url.pathname);
    if (url.origin !== ORIGIN || !route) return value;
    // Old ?id= deep links go directly to the approved detail, including the anchor.
    const detail = url.searchParams.get('id');
    const detailPath = route + '/' + detail;
    const target =
      detail && routes.has(detailPath + '.html') ? detailPath + url.hash : route + url.search + url.hash;
    return (value.startsWith('https://') ? ORIGIN : '') + target;
  }
  const icons =
    '<link rel="icon" sizes="any" href="/favicon.ico">\n<link rel="icon" type="image/svg+xml" href="/images/favicon.svg">\n<link rel="apple-touch-icon" href="/images/favicon.png">';
  const modified = new Map();
  for (const file of files) {
    const location = path.join(outputRoot, file);
    let html = await readFile(location, 'utf8');
    const route = canonicalPath(file),
      url = ORIGIN + route;
    const source = searchSource(file);
    if (!modified.has(source)) modified.set(source, await sourceModified(repoRoot, source));
    const title = html.match(/<title>([^<]+)<\/title>/)[1].split(' | ')[0];
    const graph = [organization(cfg)];
    // Keep existing WebPage, AboutPage, BreadcrumbList and Article semantics.
    function convert(value) {
      if (typeof value === 'string') return value.startsWith(ORIGIN + '/') ? clean(value) : value;
      if (Array.isArray(value)) return value.map(convert);
      if (!value || typeof value !== 'object') return value;
      if (value['@type'] === 'Organization') return { '@id': orgId };
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v)]));
    }
    html = html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (_, raw) => {
      const parsed = JSON.parse(raw);
      for (const node of parsed['@graph'] || [parsed]) {
        if (node['@type'] === 'Organization') continue;
        const out = convert(node);
        delete out['@context'];
        if (out['@type'] === 'Article') out.dateModified = modified.get(source);
        graph.push(out);
      }
      return '';
    });
    if (route !== '/' && !graph.some((n) => n['@type'] === 'BreadcrumbList')) {
      graph.push({
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '홈', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: title, item: url },
        ],
      });
    }
    if (route === '/standard-workplace') {
      const questions = [...html.matchAll(/<details><summary>([^<]+)<\/summary><p>([^<]+)<\/p><\/details>/g)];
      if (questions.length !== 5) throw Error('Expected five visible standard-workplace FAQs');
      graph.push({
        '@type': 'FAQPage',
        mainEntity: questions.map(([, name, text]) => ({
          '@type': 'Question',
          name,
          acceptedAnswer: { '@type': 'Answer', text },
        })),
      });
    }
    html = html
      .replace(/\b(href|action)="([^"]+)"/g, (_, attr, v) => attr + '="' + clean(v) + '"')
      .replace(/(<meta property="og:url" content=")([^"]+)"/g, (_, prefix, v) => prefix + clean(v) + '"')
      .replace(/<link rel="(?:icon|apple-touch-icon)"[^>]*>\s*/g, '')
      .replace(
        '</head>',
        icons + '\n' + jsonScript({ '@context': 'https://schema.org', '@graph': graph }) + '\n</head>',
      );
    if (!/<link rel="canonical"/.test(html)) {
      html = html.replace('</head>', '<link rel="canonical" href="' + url + '">\n</head>');
    }
    if (!/<meta property="og:url"/.test(html)) {
      html = html.replace('</head>', '<meta property="og:url" content="' + url + '">\n</head>');
    }
    if (!excluded.has(file) && !/<meta property="og:image"/.test(html)) {
      html = html.replace('</head>', '<meta property="og:image" content="' + defaultImage + '">\n</head>');
    }
    html = html.replace('</head>',
      '<link rel="alternate" type="application/rss+xml" title="태장 소식" href="' + ORIGIN + '/rss.xml">\n</head>');
    if (file === 'index.html') {
      const meta = [
        ['google-site-verification', cfg.GOOGLE_SITE_VERIFICATION],
        ['msvalidate.01', cfg.BING_SITE_VERIFICATION],
        ...[cfg.NAVER_SITE_VERIFICATION].flat().map(value => ['naver-site-verification', value]),
      ]
        .filter(([, value]) => value)
        .map(([name, value]) => '<meta name="' + name + '" content="' + esc(value) + '">')
        .join('\n');
      html = html.replace('</head>', meta + '\n</head>');
    }
    if (cfg.TELEPHONE) {
      const number = cfg.TELEPHONE.replace(/[^+\d]/g, '');
      html = html.replace(
        /(<footer\b[\s\S]*?mailto:taejang2025@naver\.com">[^<]+<\/a>)/,
        '$1' + ' <a href="tel:' + number + '">' + esc(cfg.TELEPHONE) + '</a>',
      );
    }
    await writeFile(location, html);
  }
  const redirectFile = path.join(outputRoot, '_redirects');
  const rules = files.flatMap((file) => {
    const from = '/' + file,
      to = canonicalPath(file);
    const rules = [from + ' ' + to + ' 301!'];
    if (to !== '/') rules.push(to + ' ' + from + (to === '/404' ? ' 404!' : ' 200!'));
    return rules;
  });
  await writeFile(redirectFile, (await readFile(redirectFile, 'utf8')) + rules.join('\n') + '\n');
  if (cfg.INDEXNOW_KEY) await writeFile(path.join(outputRoot, cfg.INDEXNOW_KEY + '.txt'), cfg.INDEXNOW_KEY);
  if (cfg.DAUM_PIN) {
    if (!/^#DaumWebMasterTool:[^\s:]+:[^\s:]+$/.test(cfg.DAUM_PIN))
      throw Error('Use the issued public DaumWebMasterTool line');
    const robots = path.join(outputRoot, 'robots.txt');
    await writeFile(robots, (await readFile(robots, 'utf8')).trimEnd() + '\n' + cfg.DAUM_PIN + '\n');
  }
  return modified;
}
