import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import handler, { config } from '../netlify/edge-functions/public-promotion-seo.mjs';
import { readRss, renderRss } from '../netlify/edge-functions/_shared/public-rss.mjs';

const base = readFileSync('promotion.html', 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const full = {
  content_id: id,
  content_type: 'homepage_article',
  title: '태장 <환경> 활동 & 기록',
  summary: '함께하는 태장 & 지역사회',
  published_date: '2026-10-08',
  public_body: '첫 번째 현장을 소개합니다.\n\n두 번째 현장도 기록합니다.',
  byline: '태장 홍보팀',
  public_media: [{ url: 'https://public-example.supabase.co/storage/v1/object/public/promotion-media/approved-photo.webp', alt: '공개 승인된 현장' }],
  link_source_type: 'none',
  external_url: ''
};

function setup({ detail = [full], feed = [full], error = false } = {}) {
  const previous = { netlify: globalThis.Netlify, fetch: globalThis.fetch };
  const rpcNames = [];
  globalThis.Netlify = { env: { get(name) {
    return name === 'SUPABASE_URL' ? 'https://public-example.supabase.co'
      : name === 'SUPABASE_PUBLISHABLE_KEY' ? 'public-anon-only' : undefined;
  } } };
  globalThis.fetch = async (url, request) => {
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } });
    const rpc = new URL(url).pathname.split('/').pop();
    rpcNames.push(rpc);
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.apikey, 'public-anon-only');
    assert.equal(request.headers.Authorization, 'Bearer public-anon-only');
    const status = error ? 503 : 200;
    const rows = rpc === 'get_public_promotion_content' ? detail
      : rpc === 'list_public_promotion_sitemap' ? feed.map(row => ({ content_id: row.content_id, last_modified: '2026-11-28T10:00:00Z' }))
        : feed;
    return new Response(JSON.stringify(rows), { status });
  };
  return {
    rpcNames,
    restore() { globalThis.Netlify = previous.netlify; globalThis.fetch = previous.fetch; }
  };
}

const context = { next: async () => new Response(base, { status: 200, headers: { 'content-type': 'text/html' } }) };

test('approved promotion detail provides unique bot-readable head and body', async () => {
  const env = setup();
  try {
    const response = await handler(new Request('https://preview.example/promotion?id=' + id), context);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const html = await response.text();
    assert.match(html, /<title>태장 &lt;환경&gt; 활동 &amp; 기록 \| 농업회사법인 태장 주식회사<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/taejang.co.kr\/promotion\?id=11111111/);
    assert.match(html, /<meta property="og:image" content="https:\/\/public-example.supabase.co\/storage\/v1\/object\/public\/promotion-media\/approved-photo.webp">/);
    assert.match(html, /<meta property="og:url" content="https:\/\/taejang.co.kr\/promotion\?id=/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(html, /"@type":"Article"/);
    assert.match(html, /"datePublished":"2026-10-08"/);
    assert.match(html, /<article class="article" data-seo-promotion-id="/);
    assert.match(html, /<h1>태장 &lt;환경&gt; 활동 &amp; 기록<\/h1>/);
    assert.match(html, /첫 번째 현장을 소개합니다\./);
    assert.match(html, /두 번째 현장도 기록합니다\./);
    assert.doesNotMatch(html, /<h1>글을 불러오고 있습니다<\/h1>/);
    assert.deepEqual(env.rpcNames, ['get_public_promotion_content']);
    const client = readFileSync('assets/js/promotion-detail.js', 'utf8');
    assert.match(client, /data-seo-promotion-id/, 'Keep SSR fallback intact when JS fails');
  } finally { env.restore(); }
});

test('invalid/unpublished promotion URLs are not indexed or revealed', async () => {
  const env = setup({ detail: [] });
  try {
    let response = await handler(new Request('https://preview.example/promotion?id=not-a-uuid'), context);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    assert.equal(env.rpcNames.length, 0, 'invalid ID does not query RPC');
    response = await handler(new Request('https://preview.example/promotion?id=' + id), context);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(env.rpcNames, ['get_public_promotion_content']);
  } finally { env.restore(); }
});

test('unparameterized template preserves original static behavior', async () => {
  const env = setup();
  try {
    const response = await handler(new Request('https://preview.example/promotion'), context);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /글을 불러오고 있습니다/);
    assert.deepEqual(env.rpcNames, []);
  } finally { env.restore(); }
});

test('dynamic sitemap lists approved public promotion URLs, including source introductions', async () => {
  const env = setup({ feed: [
    full,
    { content_id: other, content_type: 'press_release', title: '보도자료' },
    { content_id: '33333333-3333-4333-8333-333333333333', content_type: 'external_content', title: '외부 원문' },
    { content_id: 'bad-id', content_type: 'homepage_article' },
    full
  ] });
  try {
    const response = await handler(new Request('https://preview.example/sitemap-promotions.xml'), context);
    assert.equal(response.status, 200);
    const xml = await response.text();
    assert.match(xml, /<loc>https:\/\/taejang.co.kr\/promotion\?id=11111111/);
    assert.match(xml, /<loc>https:\/\/taejang.co.kr\/promotion\?id=22222222/);
    assert.equal((xml.match(/<url>/g) || []).length, 3);
    assert.equal((xml.match(/<lastmod>2026-11-28T10:00:00.000Z<\/lastmod>/g) || []).length, 3);
    assert.match(xml, /33333333/);
    assert.doesNotMatch(xml, /bad-id|example.org/);
    assert.deepEqual(env.rpcNames, ['list_public_promotion_sitemap']);
    assert.deepEqual(config.path, ['/promotion', '/sitemap-promotions.xml', '/rss.xml']);
    assert.match(readFileSync('robots.txt', 'utf8'), /sitemap-promotions\.xml/);
  } finally { env.restore(); }
});

test('RSS uses current approved promotions and preserves built activity articles', async () => {
  const article = {
    title: '태장 & 환경정화',
    url: 'https://taejang.co.kr/activities/cleanup',
    description: '팔용근린공원 현장 기록',
    modified: '2026-11-11T10:00:00.000Z'
  };
  const withdrawn = { ...article, url: 'https://taejang.co.kr/promotion?id=' + other };
  const env = setup();
  try {
    const response = await handler(new Request('https://preview.example/rss.xml'), {
      next: async () => new Response(renderRss([withdrawn, article]))
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/rss\+xml/);
    const xml = await response.text();
    assert.match(xml, /태장 &amp; 환경정화/);
    const entries = readRss(xml);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].url, 'https://taejang.co.kr/promotion?id=' + id);
    assert.equal(entries[0].modified, '2026-11-28T10:00:00.000Z');
    assert.deepEqual(entries[1], article);
  } finally { env.restore(); }
});

test('approved external introductions are indexable without Taejang Article attribution', async () => {
  const external = { ...full, content_type: 'external_content', external_url: 'https://example.org/source' };
  const env = setup({ detail: [external] });
  try {
    const response = await handler(new Request('https://preview.example/promotion?id=' + id), context);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<meta name="robots" content="index, follow">/);
    assert.doesNotMatch(html, /noindex/);
    assert.doesNotMatch(html, /"@type":"Article"/);
    assert.match(html, /href="https:\/\/example\.org\/source"/);
  } finally { env.restore(); }
});

test('public RPC outage fails closed without disclosing content', async () => {
  const env = setup({ error: true });
  try {
    for (const route of ['/promotion?id=' + id, '/sitemap-promotions.xml', '/rss.xml']) {
      const response = await handler(new Request('https://preview.example' + route), context);
      assert.equal(response.status, 503);
      assert.match(response.headers.get('x-robots-tag'), /noindex/);
    }
  } finally { env.restore(); }
});

test('SSR keeps clickable safe in-body URLs and escapes markup', async () => {
  const text = '관련 소식 https://taejang.co.kr/archive.html?a=1&b=2).\n<script>alert(1)</script>';
  const env = setup({ detail: [{ ...full, public_body: text }] });
  try {
    const response = await handler(new Request('https://preview.example/promotion?id=' + id), context);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<a class="article-inline-link" href="https:\/\/taejang\.co\.kr\/archive\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">/);
    assert.match(html, /<\/a>\)\./);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  } finally { env.restore(); }
});


test('legacy press introductions retain correct source attribution and are discoverable', async () => {
  const item = { ...full, summary: '경남형 업무협약을 소개합니다.', public_body: '경남형 업무협약을 소개합니다.', external_url: 'https://www.gnen.net/news/articleView.html?idxno=141330', link_source_type: 'external' };
  const saved = JSON.stringify(item);
  const env = setup({ detail: [item], feed: [item] });
  try {
    const html = await (await handler(new Request('https://preview.example/promotion?id=' + id), context)).text();
    assert.match(html, /index, follow/);
    assert.doesNotMatch(html, /"@type":"Article"/);
    assert.equal((html.match(/경남형 업무협약을 소개합니다\.<\/p>/g) || []).length, 1);
    assert.match(html, /홈페이지 등록일:/);
    assert.match(html, /출처: www.gnen.net/);
    assert.match(html, /원문 미리보기입니다/);
    const xml = await (await handler(new Request('https://preview.example/sitemap-promotions.xml'), context)).text();
    assert.match(xml, new RegExp(id));
    assert.equal(JSON.stringify(item), saved);
  } finally { env.restore(); }
});

test('blog snippets link to the approved complete activity record and survive missing feed bodies', async () => {
  const item = { ...full, summary: '안전교육과 ...', public_body: '안전교육과 ...', external_url: 'https://blog.naver.com/taejang-official/224451351676', link_source_type: 'none' };
  const { public_body, ...listRow } = item;
  const env = setup({ detail: [item], feed: [listRow] });
  try {
    const html = await (await handler(new Request('https://preview.example/promotion?id=' + id), context)).text();
    assert.match(html, /index, follow/);
    assert.match(html, /https:\/\/taejang.co.kr\/activities\/environment-cleanup-fifth/);
    assert.match(html, /활동일: 2026.10.23/);
    assert.equal((html.match(/안전교육과 \.\.\.<\/p>/g) || []).length, 1);
    const xml = await (await handler(new Request('https://preview.example/sitemap-promotions.xml'), context)).text();
    assert.match(xml, new RegExp(id));
  } finally { env.restore(); }
});

test('distinct complete video descriptions stay indexable and link the activity without canonicalizing away the video', async () => {
  const item = { ...full, external_url: 'https://www.youtube.com/watch?v=6igM9R9rE-I', link_source_type: 'taejang_youtube' };
  const { public_body, ...listRow } = item;
  const env = setup({ detail: [item], feed: [listRow] });
  try {
    const html = await (await handler(new Request('https://preview.example/promotion?id=' + id), context)).text();
    assert.match(html, /"@type":"Article"/);
    assert.match(html, /공식 활동 기록:/);
    assert.match(html, new RegExp('rel="canonical" href="https://taejang.co.kr/promotion\\?id=' + id));
    const xml = await (await handler(new Request('https://preview.example/sitemap-promotions.xml'), context)).text();
    assert.match(xml, new RegExp(id));
  } finally { env.restore(); }
});

test('spoofed official sources never become official related records', () => {
  const policy = globalThis.TAEJANG_PUBLIC_CONTENT;
  for (const external_url of ['https://blog.naver.com.evil.test/taejang-official/224451351676', 'https://user:pass@blog.naver.com/taejang-official/224451351676', 'javascript:alert(1)']) {
    const result = policy.present({ ...full, external_url, link_source_type: 'taejang_blog' });
    assert.equal(result.related, null);
    assert.notEqual(result.sourceLabel, '태장 공식 블로그');
  }
});

test('a source with summary only shows its preview once without inventing body text', async () => {
  const item = { ...full, summary: '원문에서 제공한 미리보기입니다.', public_body: '', external_url: 'https://www.gnen.net/news/articleView.html?idxno=141330' };
  const env = setup({ detail: [item] });
  try {
    const html = await (await handler(new Request('https://preview.example/promotion?id=' + id), context)).text();
    assert.equal((html.match(/원문에서 제공한 미리보기입니다\.<\/p>/g) || []).length, 1);
    assert.match(html, /원문 미리보기입니다/);
    assert.doesNotMatch(html, /class="lead"/);
  } finally { env.restore(); }
});

test('featured article search description starts with the actual article introduction', async () => {
  const item = JSON.parse(readFileSync('tests/fixtures/featured-article.json', 'utf8'));
  const env = setup({ detail: [{ ...full, ...item, content_id: id, summary: '연재 기획기사 1편 글의 순서 1 네 기업...' }] });
  try {
    const html = await (await handler(new Request('https://preview.example/promotion?id=' + id), context)).text();
    assert.match(html, /<meta name="description" content="경남 창원시 팔용동에 있는 농업회사법인 태장/);
    assert.doesNotMatch(html, /<meta name="description" content="연재 기획기사/);
  } finally { env.restore(); }
});

test('visual article body and positioned captions are readable without JavaScript', async () => {
  const f = globalThis.TAEJANG_ARTICLE_DOCUMENT;
  const doc = {type:'doc',content:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'새 소제목'}]},{type:'paragraph',content:[{type:'text',text:'사진 앞 문단'}]},{type:'image',attrs:{src:full.public_media[0].url,alt:'직접 작성한 사진 설명'}},{type:'paragraph',content:[{type:'text',text:'사진 뒤 문단'}]}]};
  const item = {...full,public_body:f.PREFIX+JSON.stringify(doc)};
  const env = setup({detail:[item]});
  try {
    const response=await handler(new Request('https://preview.example/promotion?id='+id),context);
    const html=await response.text();
    assert.match(html,/<h2>새 소제목<\/h2>/);
    assert.match(html,/<figcaption>직접 작성한 사진 설명<\/figcaption>/);
    assert.ok(html.indexOf('사진 앞 문단')<html.indexOf('<figcaption>')&&html.indexOf('<figcaption>')<html.indexOf('사진 뒤 문단'));
    assert.doesNotMatch(html,/TAEJANG_ARTICLE_V1|article-gallery-item|data-article-cover/);
  } finally {env.restore();}
});

test('a published rich article renders the list cover above its body without JavaScript', async () => {
  const format = globalThis.TAEJANG_ARTICLE_DOCUMENT;
  const item = { ...full, hero_image_url: full.public_media[0].url, public_body: format.PREFIX + JSON.stringify(format.fromPlain(full.public_body)) };
  const env = setup({ detail: [item] });
  try {
    const response = await handler(new Request('https://preview.example/promotion?id=' + id), context);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<div class="article-body"><div class="taejang-article"><figure data-article-cover><img src="[^"]+\/approved-photo\.webp" alt="공개 승인된 현장"/);
    assert.ok(html.indexOf('data-article-cover') < html.indexOf('첫 번째 현장을 소개합니다.'));
    assert.equal((html.match(/<img src="[^"]+\/approved-photo\.webp"/g) || []).length, 1);
  } finally { env.restore(); }
});

test('old database contract preserves discovery without inventing a modification date', async () => {
  const env = setup();
  const mock = globalThis.fetch;
  globalThis.fetch = (url, init) => String(url).endsWith('/list_public_promotion_sitemap')
    ? Response.json({code:'PGRST202'}, {status:404}) : mock(url,init);
  try {
    const response=await handler(new Request('https://preview.example/sitemap-promotions.xml'),context);
    assert.equal(response.status,200);
    const xml=await response.text();
    assert.ok(xml.includes('/promotion?id='+id));
    assert.doesNotMatch(xml,/<lastmod>/);
  } finally {env.restore();}
});

test('imported blog previews with the same greeting retain distinct search snippets', () => {
  const blog = { external_url: 'https://blog.naver.com/taejang-official/123456', summary: '안녕하세요. 함께 만드는 지속 가능한 일터, 태장입니다...' };
  const make = (title) => globalThis.TAEJANG_PUBLIC_CONTENT.searchMetadata({ ...blog, title });
  const first = make('작은 정원에서 함께 시작한 테라리움 수업 - 장애인 표준사업장 태장');
  const second = make('포장에서 검수까지 한 단계씩 익혀가는 창원 작업장의 하루 - 장애인 표준사업장 태장');
  assert.notEqual(first.description, second.description);
  assert.match(first.description, /테라리움/);
  assert.ok(first.description.length >= 80 && first.description.length <= 140);
  assert.ok(make('태장의 현장을 사진으로 담은 기록 '.repeat(6)).title.length <= 60);
});
