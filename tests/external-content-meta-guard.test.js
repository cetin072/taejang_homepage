import dns from 'node:dns/promises';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const source = readFileSync('netlify/functions/external-content-meta.mjs', 'utf8');
const metaModule = await import('../netlify/functions/external-content-meta.mjs');

test('external metadata function uses capability-backed durable quota instead of legacy role list', () => {
  assert.match(source, /rpc\/consume_external_content_meta_quota/);
  assert.doesNotMatch(source, /rpc\/get_my_access_context/);
  assert.doesNotMatch(source, /promotion_staff['"],\s*['"]promotion_lead/);
});

test('external metadata function fails closed and distinguishes forbidden from rate limiting', () => {
  assert.match(source, /AUTHORIZATION_UNAVAILABLE/);
  assert.match(source, /status:\s*503/);
  assert.match(source, /typeof quota\.allowed !== ['"]boolean['"]/);
  assert.match(source, /Number\.isFinite\(retryAfterSeconds\)/);
  assert.match(source, /RATE_LIMITED/);
  assert.match(source, /status:\s*429/);
  assert.match(source, /retry_after_seconds/);
  assert.match(source, /FORBIDDEN/);
});

test('existing SSRF and response-size defenses remain in place', () => {
  assert.match(source, /dns\.lookup/);
  assert.match(source, /BLOCKED_HOST/);
  assert.match(source, /redirect:\s*['"]manual['"]/);
  assert.match(source, /redirectCount\s*<=\s*3/);
  assert.match(source, /7000/);
  assert.match(source, /1_000_000/);
  assert.match(source, /text\/html/);
});

test('external metadata function remains syntactically valid', () => {
  const result = spawnSync(process.execPath, ['--check', 'netlify/functions/external-content-meta.mjs'], {
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});


test('Naver blog URLs normalize to mobile fetch targets while keeping canonical desktop identity', () => {
  const direct = metaModule.normalizeNaverBlogTarget('https://blog.naver.com/taejang-official/224367547159');
  assert.deepEqual(direct, {
    blogId: 'taejang-official',
    logNo: '224367547159',
    fetchUrl: 'https://m.blog.naver.com/taejang-official/224367547159',
    canonicalUrl: 'https://blog.naver.com/taejang-official/224367547159'
  });

  const postView = metaModule.normalizeNaverBlogTarget('https://blog.naver.com/PostView.naver?blogId=taejang-official&logNo=224367547159');
  assert.equal(postView?.fetchUrl, 'https://m.blog.naver.com/taejang-official/224367547159');
  assert.equal(postView?.canonicalUrl, 'https://blog.naver.com/taejang-official/224367547159');
  assert.equal(metaModule.normalizeNaverBlogTarget('https://news.example.com/article/1'), null);
});

test('Naver blog and ordinary news body extraction both remain supported', () => {
  const naverHtml = `
    <html><head><meta property="og:title" content="태장 블로그 테스트"></head><body>
      <div class="se-main-container">
        <p>태장 네이버 블로그 본문입니다. 첫 번째 문단에는 현장 소식과 사진 이야기가 들어갑니다.</p>
        <p>두 번째 문단에는 직원과 지역사회 활동에 대한 충분한 설명이 이어집니다.</p>
      </div>
      <div class="post_footer">footer</div>
    </body></html>`;
  assert.match(metaModule.extractNaverBlogText(naverHtml) || '', /태장 네이버 블로그 본문/);

  const newsHtml = `
    <html><body><article>
      <h1>일반 인터넷 뉴스</h1>
      <p>일반 뉴스 기사 본문이 충분히 길게 들어갑니다. 외부 언론사 페이지의 article 요소를 기존 방식으로 계속 읽을 수 있어야 합니다.</p>
      <p>두 번째 문단도 포함하여 최소 길이 조건을 넘기고 기존 기사 파서 회귀를 방지합니다. 링크 메타 기능은 네이버 전용 처리 후에도 일반 뉴스에 영향을 주면 안 됩니다.</p>
    </article></body></html>`;
  assert.match(metaModule.extractArticleText(newsHtml) || '', /일반 뉴스 기사 본문/);
});


test('YouTube public videos and Shorts are normalized to a trusted oEmbed request', () => {
  const id = 'dVMKJtBjCQA';
  const expected = 'https://www.youtube.com/watch?v=' + id;
  for (const url of [
    'https://www.youtube.com/watch?v=' + id + '&feature=share',
    'https://youtube.com/shorts/' + id + '?si=test',
    'https://m.youtube.com/watch?v=' + id,
    'https://youtu.be/' + id + '?si=test',
    'https://youtube.com/live/' + id,
    'https://youtube.com/embed/' + id,
  ]) {
    const target = metaModule.normalizeYouTubeVideoTarget(url);
    assert.equal(target?.videoId, id, url);
    assert.equal(new URL(target.oembedUrl).origin, 'https://www.youtube.com');
    assert.equal(new URL(target.oembedUrl).searchParams.get('url'), expected);
    assert.equal(new URL(target.oembedUrl).searchParams.get('format'), 'json');
    assert.ok(target.canonicalUrl.startsWith('https://www.youtube.com/'));
  }
  assert.equal(metaModule.normalizeYouTubeVideoTarget('https://youtube.com/shorts/' + id)?.canonicalUrl,
    'https://www.youtube.com/shorts/' + id);
});

test('YouTube normalization denies spoofed hosts, insecure URLs and malformed video IDs', () => {
  const invalid = [
    'http://www.youtube.com/watch?v=dVMKJtBjCQA',
    'https://youtube.com.attacker.example/watch?v=dVMKJtBjCQA',
    'https://www.youtube.com.evil.example/watch?v=dVMKJtBjCQA',
    'https://www.youtube.com:444/watch?v=dVMKJtBjCQA',
    'https://user:pass@www.youtube.com/watch?v=dVMKJtBjCQA',
    'https://youtu.be/dVMKJtBjCQA/other',
    'https://youtu.be/dVMKJtBjCQ',
    'https://www.youtube.com/watch?v=not-a-video-id',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/@taejangofficial',
    'https://www.youtube.com/redirect?url=https://evil.example'
  ];
  for (const url of invalid) assert.equal(metaModule.normalizeYouTubeVideoTarget(url), null, url);
});

test('YouTube oEmbed uses explicit public metadata and validated channel and thumbnail URLs', () => {
  const target = metaModule.normalizeYouTubeVideoTarget('https://www.youtube.com/shorts/dVMKJtBjCQA');
  const good = metaModule.parseYouTubeOEmbed(target, {
    title: '  태장 영상  ',
    thumbnail_url: 'https://i.ytimg.com/vi/dVMKJtBjCQA/hqdefault.jpg',
    author_name: '태장',
    author_url: 'https://www.youtube.com/@taejangofficial'
  });
  assert.deepEqual(good, {
    url: 'https://www.youtube.com/shorts/dVMKJtBjCQA',
    title: '태장 영상',
    description: null,
    image: 'https://i.ytimg.com/vi/dVMKJtBjCQA/hqdefault.jpg',
    site_name: 'YouTube',
    article_text: null,
    channel_url: 'https://www.youtube.com/@taejangofficial'
  });
  const untrusted = metaModule.parseYouTubeOEmbed(target, {
    title: '외부 링크',
    thumbnail_url: 'https://i.ytimg.com.evil.example/poster.jpg',
    author_url: 'https://www.youtube.com.evil.example/@taejangofficial'
  });
  assert.equal(untrusted.image, null);
  assert.equal(untrusted.channel_url, null);
  assert.throws(() => metaModule.parseYouTubeOEmbed(target, { title: '' }), /YOUTUBE_METADATA_UNAVAILABLE/);
  assert.throws(() => metaModule.parseYouTubeOEmbed(target, null), /YOUTUBE_METADATA_UNAVAILABLE/);
});

test('YouTube oEmbed fetch retains authentication, DNS/SSRF, 7s timeout, 128KB and safe error UI', () => {
  assert.match(source, /const youtubeTarget = normalizeYouTubeVideoTarget\(rawUrl\)/);
  assert.match(source, /if \(youtubeTarget\) return json\(200, await fetchYouTubeOEmbed\(youtubeTarget\)\)/);
  assert.match(source, /fetchMetadata\(target\.oembedUrl, \{ youtube: true \}\)/);
  assert.match(source, /assertPublicHttps\(current\)/);
  assert.match(source, /readLimited\(response, 128_000\)/);
  assert.match(source, /redirect: 'manual'/);
  assert.match(source, /7000/);
  assert.match(source, /YOUTUBE_METADATA_UNAVAILABLE/);
  assert.match(source, /유튜브 영상 정보를 가져오지 못했습니다/);
  assert.match(source, /consume_external_content_meta_quota/);
  assert.match(source, /normalizeNaverBlogTarget/);
});

const articleUrl = 'https://m.sisakoreanews.kr/126201';

function metadataRequest(t, respond, lookup = () => [{ address: '203.0.113.7' }], input = articleUrl, endpoint = articleUrl) {
  const oldEnv = process.env;
  process.env = { ...oldEnv, SUPABASE_URL: 'https://quota.invalid', SUPABASE_PUBLISHABLE_KEY: 'test' };
  t.after(() => { process.env = oldEnv; });
  const dnsMock = t.mock.method(dns, 'lookup', lookup);
  let attempts = 0;
  let quotas = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url) === 'https://quota.invalid/rest/v1/rpc/consume_external_content_meta_quota') {
      quotas++;
      return Response.json({ allowed: true });
    }
    assert.equal(String(url), endpoint);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, undefined);
    return respond(++attempts, options.signal);
  });
  return metaModule.default(new Request('https://app.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer test' }, body: JSON.stringify({ url: input })
  })).then(async response => {
    assert.equal(quotas, 1);
    return { status: response.status, payload: await response.json(), attempts, lookups: dnsMock.mock.callCount() };
  });
}

test('a transient article timeout retries once and parses mobile news around embedded photos', async t => {
  const story = '지역 활동 소식입니다. '.repeat(12);
  const result = await metadataRequest(t, attempt => {
    if (attempt === 1) throw new DOMException('Timeout', 'AbortError');
    return new Response(`<meta property="og:title" content="봉사 활동">
      <div id="MRead_b"><div id="textinput"><div id="mov"></div>
      <div class="thumb_box"><div><img src="/photo"></div></div>
      <p>${story}</p></div><div class="btn_like_area"></div>관련 기사</div>`,
      { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
  });
  assert.equal(result.status, 200);
  assert.equal(result.attempts, 2);
  assert.equal(result.lookups, 2);
  assert.equal(result.payload.title, '봉사 활동');
  assert.equal(result.payload.article_text, story.trim());
  assert.equal(result.payload.url, articleUrl);
});

function fastForwardTimeouts(t) {
  let now = 0;
  const delays = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    delays.push(delay);
    now += delay;
    setImmediate(callback);
  });
  return delays;
}

test('a repeated article timeout remains bounded and returns the existing error', async t => {
  const delays = fastForwardTimeouts(t);
  const result = await metadataRequest(t, (_, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  assert.deepEqual(delays, [7000, 5000]);
  assert.equal(result.status, 422);
  assert.equal(result.attempts, 2);
  assert.equal(result.payload.error, 'FETCH_TIMEOUT');
});

test('a private DNS result on retry is never fetched', async t => {
  let lookups = 0;
  const result = await metadataRequest(t, () => { throw new DOMException('Timeout', 'AbortError'); },
    () => [{ address: ++lookups === 1 ? '203.0.113.7' : '127.0.0.1' }]);
  assert.equal(result.attempts, 1);
  assert.equal(result.payload.error, 'BLOCKED_HOST');
});

test('article redirect destinations are checked before fetching', async t => {
  const result = await metadataRequest(t, () => Response.redirect('https://localhost/'));
  assert.equal(result.attempts, 1);
  assert.equal(result.payload.error, 'BLOCKED_HOST');
});

test('a stalled HTML body is aborted without repeating the download', async t => {
  t.mock.method(globalThis, 'setTimeout', callback => { setImmediate(callback); });
  const result = await metadataRequest(t, (_, signal) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason));
    }
  }), { headers: { 'Content-Type': 'text/html' } }));
  assert.equal(result.attempts, 1);
  assert.equal(result.payload.error, 'FETCH_TIMEOUT');
});

test('unresponsive DNS consumes the same 12s budget and sends no HTTP request', async t => {
  const delays = fastForwardTimeouts(t);
  const result = await metadataRequest(t, () => assert.fail('unexpected fetch'), () => new Promise(() => {}));
  assert.deepEqual(delays, [7000, 5000]);
  assert.equal(result.lookups, 2);
  assert.equal(result.attempts, 0);
  assert.equal(result.payload.error, 'FETCH_TIMEOUT');
});

const youtubeInput = 'https://youtu.be/dVMKJtBjCQA';
const youtubeEndpoint = metaModule.normalizeYouTubeVideoTarget(youtubeInput).oembedUrl;
for (const [name, input, endpoint, success] of [
  ['Naver', 'https://blog.naver.com/taejang-official/224367547159',
    'https://m.blog.naver.com/taejang-official/224367547159',
    () => new Response('<title>Story</title>', { headers: { 'Content-Type': 'text/html' } })],
  ['YouTube', youtubeInput, youtubeEndpoint, () => Response.json({ title: 'Story' })]
]) {
  test(name + ' retries a stalled header once with the same validated endpoint', async t => {
    const delays = fastForwardTimeouts(t);
    const result = await metadataRequest(t, (attempt, signal) => {
      if (attempt === 2) return success();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }, undefined, input, endpoint);
    assert.deepEqual(delays, [7000, 5000]);
    assert.equal(result.lookups, 2);
    assert.equal(result.attempts, 2);
    assert.equal(result.status, 200);
    assert.equal(result.payload.title, 'Story');
  });
}

test('YouTube does not retry or follow an oEmbed redirect', async t => {
  const result = await metadataRequest(t, () => Response.redirect('https://example.org/'),
    undefined, youtubeInput, youtubeEndpoint);
  assert.equal(result.attempts, 1);
  assert.equal(result.lookups, 1);
  assert.equal(result.payload.error, 'YOUTUBE_METADATA_UNAVAILABLE');
});
