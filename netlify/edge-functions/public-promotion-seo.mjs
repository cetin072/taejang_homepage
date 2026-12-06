import '../../assets/js/content.js';
import '../../assets/js/promotion-document.js';
import '../../assets/js/public-promotion-content.js';
import '../../assets/js/public-promotion-media.js';
import '../../assets/js/featured-article-layout.js';
import { isStaticArticle, promotionEntries, readRss, renderRss } from './_shared/public-rss.mjs';
const mediaPolicy = globalThis.TAEJANG_PUBLIC_MEDIA;
// Search-readable responses for the EXISTING approved public promotion RPCs.
// No service-role credentials, private tables, or independent publication states.
const ORIGIN = 'https://taejang.co.kr';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_IMAGE = ORIGIN + '/images/og-taejang.png';
const HEADERS = { 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' };

function escapeHtml(input) {
  return String(input ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function fail(status = 404) {
  const message = status === 404 ? '공개된 글을 찾을 수 없습니다.' : '잠시 후 다시 확인해 주세요.';
  return new Response(message, {
    status,
    headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' }
  });
}

// Match the original public promotion renderer's safe linkification.
function linkifyParagraph(value) {
  const text = String(value || '');
  const pattern = /https?:\/\/[^\s<>"']+/gi;
  let cursor = 0;
  let output = '';
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    output += escapeHtml(text.slice(cursor, start));
    const original = match[0];
    let href = original;
    let trailing = '';
    while (/[),.!?;:\]\}，。！？；：]$/.test(href)) {
      trailing = href.slice(-1) + trailing;
      href = href.slice(0, -1);
    }
    let valid = false;
    try {
      const parsed = new URL(href);
      valid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch { /* keep malformed addresses as harmless text */ }
    if (valid) {
      output += '<a class="article-inline-link" href="' + escapeHtml(globalThis.TAEJANG_PUBLIC_CONTENT.canonicalLink(href)) +
        '" target="_blank" rel="noopener noreferrer">' + escapeHtml(href) + '</a>' +
        escapeHtml(trailing);
    } else {
      output += escapeHtml(original);
    }
    cursor = start + original.length;
  }
  return (output + escapeHtml(text.slice(cursor))).replace(/\n/g, '<br>');
}

function publicLink(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

async function approvedRows(name, parameters) {
  const base = globalThis.Netlify?.env?.get('SUPABASE_URL');
  const key = globalThis.Netlify?.env?.get('SUPABASE_PUBLISHABLE_KEY');
  if (!base || !key || !/^https:\/\//.test(base)) throw new Error('PUBLIC_SEO_CONFIG_UNAVAILABLE');
  const url = new URL('/rest/v1/rpc/' + name, base);
  const response = await fetch(url, {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(parameters || {}),
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) {
    if (name === 'list_public_promotion_sitemap' && response.status === 404 && (await response.json()).code === 'PGRST202') return null;
    throw new Error('PUBLIC_SEO_READ_FAILED');
  }
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('PUBLIC_SEO_INVALID_RESPONSE');
  return rows;
}

function metadata(html, field, marker, value) {
  const escaped = escapeHtml(value);
  const tag = '<meta ' + field + '="' + marker + '" content="' + escaped + '">';
  const re = new RegExp('<meta ' + field + '="' + marker + '" content="[^"]*">');
  if (!re.test(html)) throw new Error('Missing public SEO template tag: ' + marker);
  return html.replace(re, tag);
}

function articleHtml(item) {
  const id = item.content_id;
  const canonical = ORIGIN + '/promotion?id=' + encodeURIComponent(id);
  const title = String(item.title || '태장 소식');
  const summary = String(item.summary || title);
  const presentation = globalThis.TAEJANG_PUBLIC_CONTENT.present(item);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(item.published_date || '') ? item.published_date : '';
  const image = item.public_image;
  const media = (item.public_media || []).filter(entry => mediaPolicy.persistent(entry?.url));
  const leadImage = publicLink(image.url);
  const picture = leadImage
    ? '<figure class="article-representative-media"><img src="' + escapeHtml(leadImage) +
      '" data-public-image-candidates="' + escapeHtml(JSON.stringify(image.candidates)) + '" alt="' + escapeHtml(image.alt) + '" loading="eager" decoding="async"></figure>' : '';
  const editorial = globalThis.TAEJANG_ARTICLE_DOCUMENT.render(item) || globalThis.TAEJANG_FEATURED_ARTICLE.render(item);
  const body = String(item.public_body || '').split(/\n\s*\n/).map(text => text.trim()).filter(Boolean)
    .map(text => '<p>' + linkifyParagraph(text) + '</p>').join('\n');
  const gallery = media.filter(entry => entry.url !== leadImage)
    .map(entry => '<figure class="article-gallery-item"><img src="' + escapeHtml(entry.url) +
      '" alt="' + escapeHtml(entry.alt || title) + '" loading="lazy" decoding="async"></figure>').join('');
  const external = publicLink(item.external_url);
  const sourceLabel = item.link_source_type === 'taejang_blog' ? '태장 공식 블로그에서 보기 ↗'
    : item.link_source_type === 'taejang_youtube' ? '태장 공식 유튜브에서 보기 ↗' : '원문 보기 ↗';
  const externalLink = external
    ? '<a class="btn line" href="' + escapeHtml(external) +
      '" target="_blank" rel="noopener noreferrer">' + sourceLabel + '</a>' : '';
  const article = [
    '<article class="article" data-seo-promotion-id="' + escapeHtml(id) + '">',
    '<a class="back-link" href="/archive">← 소식으로</a>',
    '<header class="article-header">',
    '<div class="article-meta">' + (date ? escapeHtml(presentation.dateLabel) + '<time datetime="' + date + '">' + date.replaceAll('-', '.') + '</time>' : '') +
      (item.byline ? '<span>' + escapeHtml(item.byline) + '</span>' : '') + '</div>',
    '<h1>' + escapeHtml(title) + '</h1>',
    presentation.lead ? '<p class="lead">' + escapeHtml(presentation.lead) + '</p>' : '',
    '</header>',
    '<div class="article-body">' + (editorial || picture + (body || '<p>' + escapeHtml(summary) + '</p>')) + '</div>',
    !editorial && gallery ? '<section class="article-gallery" aria-label="첨부 사진">' + gallery + '</section>' : '',
    presentation.notice ? '<p class="article-source-note">' + escapeHtml(presentation.notice) + '</p>' : '',
    presentation.sourceLabel ? '<p>출처: ' + escapeHtml(presentation.sourceLabel) + '</p>' : '',
    presentation.related ? '<p><a class="text-link" href="' + escapeHtml(presentation.related.url) + '">공식 활동 기록: ' + escapeHtml(presentation.related.title) + ' →</a></p><p>활동일: ' + escapeHtml(presentation.related.date) + ' · ' + escapeHtml(presentation.related.summary) + '</p>' : '',
    externalLink,
    '</article>'
  ].join('\n');
  return { id, title, summary, date, image, article, canonical, presentation };
}

function renderPage(template, item) {
  const data = articleHtml(item);
  let html = template.replace(/<link rel="canonical" href="[^"]*">/g, '')
    .replace(/<meta property="og:url" content="[^"]*">/g, '');
  const { title: titleText, description } = globalThis.TAEJANG_PUBLIC_CONTENT.searchMetadata(item);
  html = html.replace(/<title>[^<]*<\/title>/, '<title>' + escapeHtml(titleText) + '</title>');
  html = metadata(html, 'name', 'description', description);
  html = metadata(html, 'property', 'og:title', titleText);
  html = metadata(html, 'property', 'og:description', description);
  html = metadata(html, 'property', 'og:image', data.image.url);
  if (!/<article class="article article-empty">[\s\S]*?<\/article>/.test(html)) {
    throw new Error('Missing promotion detail fallback marker');
  }
  html = html.replace(/<article class="article article-empty">[\s\S]*?<\/article>/, data.article);
  const entry = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: data.canonical,
    headline: data.title,
    description,
    ...(data.date ? { datePublished: data.date } : {}),
    image: data.image.url,
    author: { '@type': 'Organization', '@id': ORIGIN + '/#organization', name: '농업회사법인 태장 주식회사' },
    publisher: { '@type': 'Organization', '@id': ORIGIN + '/#organization', name: '농업회사법인 태장 주식회사', url: ORIGIN + '/' }
  };
  const json = JSON.stringify(entry).replaceAll('<', '\\u003c');
  const externalSource = !data.presentation.allowArticleAttribution;
  const breadcrumbs = {'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:[
    {'@type':'ListItem',position:1,name:'홈',item:ORIGIN+'/'},
    {'@type':'ListItem',position:2,name:'소식',item:ORIGIN+'/archive'},
    {'@type':'ListItem',position:3,name:data.title,item:data.canonical}
  ]};
  // The generic shell has its own breadcrumb. Replace only that node, preserving the organization.
  html = html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (tag, raw) => {
    const structured = JSON.parse(raw);
    if (!Array.isArray(structured['@graph'])) return tag;
    structured['@graph'] = structured['@graph'].filter(n => n['@type'] !== 'BreadcrumbList');
    return '<script type="application/ld+json">'+JSON.stringify(structured).replaceAll('<','\\u003c')+'</script>';
  });
  const extras = [
    '<script type="application/ld+json">'+JSON.stringify(breadcrumbs).replaceAll('<','\\u003c')+'</script>',
    '<link rel="canonical" href="' + escapeHtml(data.canonical) + '">',
    '<meta property="og:url" content="' + escapeHtml(data.canonical) + '">',
    '<meta property="og:image:alt" content="' + escapeHtml(data.image.alt) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + escapeHtml(titleText) + '">',
    '<meta name="twitter:description" content="' + escapeHtml(description) + '">',
    '<meta name="twitter:image" content="' + escapeHtml(data.image.url) + '">',
    externalSource ? '' : '<script type="application/ld+json">' + json + '</script>'
  ].filter(Boolean).join('\n');
  html = html.replace('</head>', extras + '\n</head>');
  return html;
}

function promotionLinks(rows, legacy = false) {
  const links = rows
    .filter(row => row && UUID.test(row.content_id || ''))
    .map(row => {
      const modified = new Date(row.last_modified);
      if (!legacy && (!row.last_modified || !Number.isFinite(+modified))) throw Error('Missing approved modification time');
      return [ORIGIN + '/promotion?id=' + encodeURIComponent(row.content_id), legacy ? null : modified.toISOString()];
    });
  return [...new Map(links).entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([url, modified]) => ({ url, modified }));
}

function sitemapResponse(rows, legacy = false) {
  const links = promotionLinks(rows, legacy);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    links.map(({ url, modified }) => '  <url><loc>' + escapeHtml(url) + '</loc>' + (modified ? '<lastmod>' + modified + '</lastmod>' : '') + '</url>').join('\n') + '\n</urlset>\n';
  return new Response(xml, { status: 200, headers: { ...HEADERS, 'Content-Type': 'application/xml; charset=utf-8' } });
}

export default async function publicPromotionSeo(request, context) {
  if (request.method !== 'GET') return context.next();
  const route = new URL(request.url);
  if (route.pathname === '/rss.xml') {
    try {
      // Keep static article metadata from the build, and read the current
      // approved revisions so posts removed since the build leave the feed.
      const [source, revisions, posts] = await Promise.all([
        context.next(),
        approvedRows('list_public_promotion_sitemap', {}),
        approvedRows('list_public_promotion_feed', {})
      ]);
      if (!source.ok || !revisions) throw Error('Public RSS source unavailable');
      const articles = readRss(await source.text()).filter(entry => isStaticArticle(entry.url));
      const xml = renderRss([...articles, ...promotionEntries(promotionLinks(revisions), posts)]);
      return new Response(xml, { headers: { ...HEADERS, 'Content-Type': 'application/rss+xml; charset=utf-8' } });
    } catch {
      return fail(503);
    }
  }
  if (route.pathname === '/sitemap-promotions.xml') {
    try {
      const revisions = await approvedRows('list_public_promotion_sitemap', {});
      if (revisions !== null) return sitemapResponse(revisions);
      // During a rolling schema upgrade preserve discovery; the old RPC knows
      // publication time only, so do not advertise it as a modification time.
      return sitemapResponse(await approvedRows('list_public_promotion_feed', {}), true);
    } catch {
      return fail(503);
    }
  }
  if (route.pathname !== '/promotion') return context.next();
  const id = route.searchParams.get('id');
  if (!id) return context.next();
  if (!UUID.test(id)) return fail(404);
  try {
    const rows = await approvedRows('get_public_promotion_content', { p_content_id: id });
    if (!rows.length || rows[0]?.content_id !== id) return fail(404);
    const source = await context.next();
    if (!source.ok) return source;
    const item = rows[0];
    const public_image = await mediaPolicy.resolve(item, globalThis.Netlify.env.get('SUPABASE_URL'));
    const html = renderPage(await source.text(), { ...item, public_image });
    const headers = new Headers(source.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store, max-age=0');
    headers.delete('Content-Length');
    return new Response(html, { status: 200, headers });
  } catch {
    return fail(503);
  }
}

export const config = { path: ['/promotion', '/sitemap-promotions.xml', '/rss.xml'], method: 'GET' };
