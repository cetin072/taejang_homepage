import dns from 'node:dns/promises';
import net from 'node:net';
import { verifiedNaverThumbnail, verifiedNaverBodyPhoto, fetchImage } from '../../scripts/localize-official-thumbnails.mjs';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};
const ARTICLE_TEXT_MAX = 8000;

function json(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function isBlockedIp(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    return a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a >= 224);
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    return normalized === '::1' || normalized === '::' ||
      normalized.startsWith('fc') || normalized.startsWith('fd') ||
      /^fe[89ab]/.test(normalized) || normalized.startsWith('ff');
  }
  return true;
}

async function assertPublicHttps(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('INVALID_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('INVALID_URL');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local')) throw new Error('BLOCKED_HOST');
  if (net.isIP(host) && isBlockedIp(host)) throw new Error('BLOCKED_HOST');
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(record => isBlockedIp(record.address))) throw new Error('BLOCKED_HOST');
  return url;
}

export function normalizeNaverBlogTarget(raw) {
  let parsed;
  try { parsed = new URL(String(raw || '').trim()); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (!['blog.naver.com', 'm.blog.naver.com'].includes(host)) return null;

  let blogId = '';
  let logNo = '';
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (/^PostView\.naver$/i.test(segments[0] || '')) {
    blogId = String(parsed.searchParams.get('blogId') || '').trim();
    logNo = String(parsed.searchParams.get('logNo') || '').trim();
  } else if (segments.length >= 2) {
    blogId = segments[0];
    logNo = segments[1];
  }

  if (!/^[A-Za-z0-9_.-]+$/.test(blogId) || !/^\d+$/.test(logNo)) return null;
  return {
    blogId,
    logNo,
    fetchUrl: 'https://m.blog.naver.com/' + encodeURIComponent(blogId) + '/' + encodeURIComponent(logNo),
    canonicalUrl: 'https://blog.naver.com/' + encodeURIComponent(blogId) + '/' + encodeURIComponent(logNo)
  };
}


export function normalizeYouTubeVideoTarget(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let id = '';
  let form = 'watch';
  if (host === 'youtu.be') {
    if (parts.length !== 1) return null;
    id = parts[0];
  } else if (parts.length === 1 && parts[0] === 'watch') {
    id = url.searchParams.get('v') || '';
  } else if (parts.length === 2 && ['shorts', 'live', 'embed'].includes(parts[0])) {
    form = parts[0];
    id = parts[1];
  } else {
    return null;
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const watchUrl = 'https://www.youtube.com/watch?v=' + id;
  const canonicalUrl = ['shorts', 'live'].includes(form)
    ? 'https://www.youtube.com/' + form + '/' + id
    : watchUrl;
  return {
    videoId: id,
    canonicalUrl,
    oembedUrl: 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(watchUrl)
  };
}

function decodeHtml(value = '') {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}

function meta(html, key, attr = 'property') {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+${attr}=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${escaped}["'][^>]*>`, 'i')
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeHtml(match[1]);
  }
  return '';
}

function titleTag(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeHtml(match[1].replace(/\s+/g, ' ')) : '';
}

function stripArticleNoise(fragment = '') {
  return fragment
    .replace(/<(script|style|noscript|svg|canvas|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(div|section|ul)\b[^>]*(?:id|class)=["'][^"']*(?:^|[-_\s])(ad|ads|advert|advertisement|menu|nav|footer|header|related|recommend|comment|reply|share|social|privacy|cookie|banner|subscribe|promo)(?:[-_\s]|$)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

function cleanArticleText(fragment = '') {
  const stripped = stripArticleNoise(fragment)
    .replace(/<(br|p|div|section|article|h1|h2|h3|h4|h5|h6|li|blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtml(stripped)
    .replace(/[\t\r ]+/g, ' ')
    .replace(/\n[ ]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findArticleBody(value) {
  if (!value) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findArticleBody(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  if (typeof value.articleBody === 'string' && value.articleBody.trim().length >= 120) return value.articleBody;
  if (value['@graph']) {
    const found = findArticleBody(value['@graph']);
    if (found) return found;
  }
  for (const child of Object.values(value)) {
    const found = findArticleBody(child);
    if (found) return found;
  }
  return null;
}

function extractJsonLdArticleBody(html) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const articleBody = findArticleBody(parsed);
      if (articleBody) return articleBody;
    } catch {
      // Invalid JSON-LD should not block the normal HTML fallback.
    }
  }
  return null;
}

export function extractArticleText(html) {
  const structured = extractJsonLdArticleBody(html);
  if (structured) {
    const text = cleanArticleText(structured);
    if (text.length >= 120) return text.slice(0, ARTICLE_TEXT_MAX);
  }

  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
  const commonBody = html.match(/<(?:div|section)\b[^>]*(?:id|class)=["'][^"']*(?:article[-_ ]?(?:body|content)|newsct_article|news[-_ ]content|post[-_ ]content|entry[-_ ]content|view[-_ ]content|content[-_ ]body)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section)>/i)?.[1];
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  // Mobile news layouts nest photo tables inside the story, before the like controls.
  const mobileStory = html.match(/<div\s+id=["']MRead_b["'][^>]*>\s*<div\s+id=["']textinput["'][^>]*>([\s\S]*?)<\/div>\s*<div\s+class=["']btn_like_area["']/i)?.[1];
  const candidate = article || commonBody || mobileStory || main || '';
  if (!candidate) return null;
  const text = cleanArticleText(candidate);
  if (text.length < 120) return null;
  return text.slice(0, ARTICLE_TEXT_MAX);
}

export function extractNaverBlogText(html) {
  const patterns = [
    /class=["'][^"']*se-main-container[^"']*["'][^>]*>([\s\S]*?)(?=<[^>]+(?:id=["']ad-bottom-portal["']|class=["'][^"']*post_footer))/i,
    /id=["']postViewArea["'][^>]*>([\s\S]*?)(?=<[^>]+class=["'][^"']*post_footer)/i,
    /class=["'][^"']*se3_view[^"']*["'][^>]*>([\s\S]*?)(?=<[^>]+class=["'][^"']*post_footer)/i
  ];
  for (const pattern of patterns) {
    const fragment = html.match(pattern)?.[1] || '';
    if (!fragment) continue;
    const text = cleanArticleText(fragment);
    if (text.length >= 40) return text.slice(0, ARTICLE_TEXT_MAX);
  }
  return null;
}

function firstNaverBodyPhoto(html) {
  const markup = html.replace(/<!--[^]*?-->|<(script|style|noscript|template)\b[^>]*>[^]*?<\/\1>/gi, '');
  let depth = 0;
  for (const [, tag, rawAttributes] of markup.matchAll(/<(\/?div|img)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    const name = tag.toLowerCase();
    if (name === '/div') {
      if (depth && --depth === 0) break;
      continue;
    }
    if (name === 'div' && depth) {
      depth += 1;
      continue;
    }
    const attributes = Object.fromEntries(Array.from(
      rawAttributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      ([, key, doubleQuoted, singleQuoted]) => [key.toLowerCase(), doubleQuoted ?? singleQuoted]
    ));
    const classes = (attributes.class || '').split(/\s+/);
    if (name === 'div' && classes.includes('se-main-container')) depth = 1;
    if (name === 'img' && depth && classes.includes('se-image-resource')) {
      for (const source of [attributes['data-lazy-src'], attributes['data-src'], attributes.src]) {
        const photo = source && verifiedNaverBodyPhoto(decodeHtml(source));
        if (photo) return photo;
      }
    }
  }
  return '';
}

function decodeEmbeddedUrl(value = '') {
  return decodeHtml(value)
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .trim();
}

function extractYouTubeChannelUrl(html, finalUrl) {
  let parsed;
  try { parsed = new URL(finalUrl); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) return null;

  const patterns = [
    /"ownerProfileUrl"\s*:\s*"([^"]+)"/i,
    /"vanityChannelUrl"\s*:\s*"([^"]+)"/i,
    /"canonicalBaseUrl"\s*:\s*"(\/@[^"]+)"/i,
    /<link\b[^>]*itemprop=["']url["'][^>]*href=["']([^"']*\/@[^"']+)["'][^>]*>/i,
    /<link\b[^>]*href=["']([^"']*\/@[^"']+)["'][^>]*itemprop=["']url["'][^>]*>/i
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (!match?.[1]) continue;
    const raw = decodeEmbeddedUrl(match[1]);
    try {
      const channel = new URL(raw, finalUrl);
      if (!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(channel.hostname.toLowerCase())) continue;
      if (!channel.pathname.toLowerCase().includes('/@')) continue;
      return channel.toString();
    } catch {
      // Try the next known YouTube identity shape.
    }
  }
  return null;
}


export function parseYouTubeOEmbed(target, payload) {
  if (!target || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('YOUTUBE_METADATA_UNAVAILABLE');
  }
  const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 300) : '';
  if (!title) throw new Error('YOUTUBE_METADATA_UNAVAILABLE');
  let image = null;
  if (typeof payload.thumbnail_url === 'string') {
    try {
      const thumbnail = new URL(payload.thumbnail_url);
      const hostname = thumbnail.hostname.toLowerCase();
      if (thumbnail.protocol === 'https:' && !thumbnail.username && !thumbnail.password &&
          (hostname === 'i.ytimg.com' || /^i[0-9]+[.]ytimg[.]com$/.test(hostname))) {
        image = thumbnail.toString();
      }
    } catch { /* An invalid image is not authoritative metadata. */ }
  }
  let channelUrl = null;
  if (typeof payload.author_url === 'string') {
    try {
      const channel = new URL(payload.author_url);
      if (channel.protocol === 'https:' && !channel.username && !channel.password && !channel.port &&
          ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(channel.hostname.toLowerCase())) {
        channelUrl = channel.toString();
      }
    } catch { /* Do not forward untrusted channel identity. */ }
  }
  return {
    url: target.canonicalUrl,
    title,
    description: null,
    image,
    site_name: 'YouTube',
    article_text: null,
    channel_url: channelUrl
  };
}

async function readLimited(response, maxBytes = 1_000_000) {
  const length = Number(response.headers.get('content-length') || 0);
  if (length && length > maxBytes) throw new Error('PAGE_TOO_LARGE');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) throw new Error('PAGE_TOO_LARGE');
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

async function authorizePromotionRequest(request) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const auth = request.headers.get('authorization') || '';
  if (!supabaseUrl || !key || !auth.startsWith('Bearer ')) {
    return { allowed: false, status: 403, error: 'FORBIDDEN' };
  }

  let response;
  try {
    response = await fetch(`${supabaseUrl}/rest/v1/rpc/consume_external_content_meta_quota`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: auth,
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
  } catch {
    return { allowed: false, status: 503, error: 'AUTHORIZATION_UNAVAILABLE' };
  }

  if (response.status === 401 || response.status === 403) {
    return { allowed: false, status: 403, error: 'FORBIDDEN' };
  }
  if (!response.ok) {
    return { allowed: false, status: 503, error: 'AUTHORIZATION_UNAVAILABLE' };
  }

  const quota = await response.json().catch(() => null);
  if (!quota || typeof quota !== 'object' || typeof quota.allowed !== 'boolean') {
    return { allowed: false, status: 503, error: 'AUTHORIZATION_UNAVAILABLE' };
  }
  if (quota.allowed === false) {
    const retryAfterSeconds = Number(quota.retry_after_seconds);
    if (!Number.isFinite(retryAfterSeconds) || retryAfterSeconds < 0) {
      return { allowed: false, status: 503, error: 'AUTHORIZATION_UNAVAILABLE' };
    }
    return {
      allowed: false,
      status: 429,
      error: 'RATE_LIMITED',
      retry_after_seconds: retryAfterSeconds
    };
  }

  return { allowed: true, status: 200 };
}


async function fetchYouTubeOEmbed(target) {
  // Canonical, allowlisted YouTube URL only; never fetch an arbitrary oEmbed endpoint.
  const { text } = await fetchMetadata(target.oembedUrl, { youtube: true });
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error('YOUTUBE_METADATA_UNAVAILABLE'); }
  return parseYouTubeOEmbed(target, payload);
}

async function fetchHtml(initialUrl) {
  const naverTarget = normalizeNaverBlogTarget(initialUrl);
  const { text, url } = await fetchMetadata(naverTarget?.fetchUrl || initialUrl, { naver: !!naverTarget });
  return {
    html: text,
    finalUrl: naverTarget ? new URL(naverTarget.canonicalUrl) : url,
    fetchedUrl: url,
    naverTarget
  };
}

async function fetchMetadata(current, { youtube, naver }) {
  const headers = youtube ? {
    'User-Agent': 'Mozilla/5.0 (compatible; TaejangMetadataPreview/1.0)',
    Accept: 'application/json'
  } : {
    'User-Agent': naver
      ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36'
      : 'Mozilla/5.0 (compatible; TaejangMetadataPreview/1.0; +https://taejang.co.kr)',
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8'
  };
  let retried = false;
  const deadline = Date.now() + 12_000;
  for (let redirectCount = 0; redirectCount <= 3;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DOMException('Timeout', 'AbortError');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(7000, remaining));
    let response;
    try {
      // dns.lookup has no cancellation API. Late results must never start a fetch.
      const { signal } = controller;
      current = await Promise.race([
        assertPublicHttps(current),
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      ]);
      signal.throwIfAborted();
      response = await fetch(current, { redirect: 'manual', signal, headers });
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (youtube) {
        // Never follow oEmbed redirects, even to another public endpoint.
        if (!response.ok || !contentType.includes('application/json')) throw new Error('YOUTUBE_METADATA_UNAVAILABLE');
        return { text: await readLimited(response, 128_000), url: current };
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location || redirectCount === 3) throw new Error('TOO_MANY_REDIRECTS');
        current = new URL(location, current);
        redirectCount += 1;
        continue;
      }
      if (!response.ok) throw new Error('FETCH_FAILED');
      if (!contentType.includes('text/html')) throw new Error('NOT_HTML');
      return { text: await readLimited(response), url: current };
    } catch (error) {
      // Share one pre-header retry across DNS, connections and all redirect hops.
      if (retried || response || error?.name !== 'AbortError') throw error;
      retried = true;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
  throw new Error('FETCH_FAILED');
}

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });

  const authorization = await authorizePromotionRequest(request);
  if (!authorization.allowed) {
    return json(authorization.status, {
      error: authorization.error,
      ...(authorization.status === 429 ? { retry_after_seconds: authorization.retry_after_seconds } : {})
    });
  }

  let body;
  try { body = await request.json(); } catch { return json(400, { error: 'INVALID_JSON' }); }
  const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!rawUrl) return json(400, { error: 'URL_REQUIRED' });

  const officialImage = body?.include_official_image === true;
  const officialTarget = normalizeNaverBlogTarget(rawUrl);
  let parsed;
  try { parsed = new URL(rawUrl); } catch {}
  if (officialImage && (!officialTarget || officialTarget.blogId !== 'taejang-official'
      || parsed?.protocol !== 'https:' || parsed.username || parsed.password || parsed.port
      || parsed.pathname.split('/').filter(Boolean).length !== 2 && !/\/PostView\.naver$/i.test(parsed.pathname))) {
    return json(400, { error: 'OFFICIAL_BLOG_REQUIRED' });
  }
  const youtubeTarget = normalizeYouTubeVideoTarget(rawUrl);
  try {
    if (youtubeTarget) return json(200, await fetchYouTubeOEmbed(youtubeTarget));
    const { html, finalUrl, fetchedUrl, naverTarget } = await fetchHtml(rawUrl);
    const title = meta(html, 'og:title') || meta(html, 'twitter:title', 'name') || titleTag(html);
    const description = meta(html, 'og:description') || meta(html, 'description', 'name') || meta(html, 'twitter:description', 'name');
    const imageRaw = meta(html, 'og:image') || meta(html, 'twitter:image', 'name');
    const siteName = meta(html, 'og:site_name');
    const image = imageRaw ? new URL(imageRaw, fetchedUrl || finalUrl).toString() : null;
    const articleText = naverTarget
      ? (extractNaverBlogText(html) || extractArticleText(html))
      : extractArticleText(html);
    const channelUrl = extractYouTubeChannelUrl(html, finalUrl);
    let importedImage = null;
    let imageError = null;
    if (officialImage) {
      try {
        // Only the verified official post can supply an attachable photo.
        if (!naverTarget || naverTarget.blogId !== 'taejang-official'
            || !normalizeNaverBlogTarget(fetchedUrl.toString())
            || normalizeNaverBlogTarget(fetchedUrl.toString()).canonicalUrl !== naverTarget.canonicalUrl) throw new Error('OFFICIAL_PAGE_MISMATCH');
        const safeImage = firstNaverBodyPhoto(html) || verifiedNaverThumbnail(image);
        if (!safeImage) throw new Error('UNSUPPORTED_OFFICIAL_IMAGE');
        await assertPublicHttps(safeImage);
        const { data, ext } = await fetchImage(safeImage);
        importedImage = { base64: data.toString('base64'), type: ({ jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })[ext] };
      } catch (error) {
        imageError = error?.name === 'TimeoutError' ? 'IMAGE_TIMEOUT' : 'IMAGE_UNAVAILABLE';
      }
    }
    return json(200, {
      ...(officialImage ? { imported_image: importedImage, image_error: imageError } : {}),
      url: finalUrl.toString(),
      title: title || null,
      description: description || null,
      image,
      site_name: siteName || null,
      article_text: articleText,
      channel_url: channelUrl
    });
  } catch (error) {
    if (youtubeTarget) {
      return json(422, {
        error: error?.name === 'AbortError' ? 'FETCH_TIMEOUT' : 'YOUTUBE_METADATA_UNAVAILABLE',
        message: '유튜브 영상 정보를 가져오지 못했습니다. 공개 영상인지 확인하거나 제목과 사진을 직접 입력해 주세요.'
      });
    }
    const code = error?.name === 'AbortError' ? 'FETCH_TIMEOUT' : (error?.message || 'FETCH_FAILED');
    return json(422, { error: code });
  }
};
