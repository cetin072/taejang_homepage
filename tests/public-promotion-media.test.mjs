import test from 'node:test';
import assert from 'node:assert/strict';
import '../assets/js/public-promotion-media.js';
import edge from '../netlify/edge-functions/public-promotion-seo.mjs';
import feed from '../netlify/functions/public-promotion-feed.mjs';
import { readFileSync } from 'node:fs';
const policy = globalThis.TAEJANG_PUBLIC_MEDIA;
const origin = 'https://public-example.supabase.co';
const photo = name => origin + '/storage/v1/object/public/promotion-media/' + name + '.jpg';
const id = '11111111-1111-4111-8111-111111111111';
const row = { content_id: id, title: '공개 소식', content_type: 'homepage_article', public_body: '보존할 본문', public_media: [] };

test('archive browser media returns fresh approved records without any blocking image probes', async () => {
  const previous = { fetch: globalThis.fetch, Netlify: globalThis.Netlify };
  const calls = [];
  let published = true;
  globalThis.Netlify = { env: { get: name => name === 'SUPABASE_URL' ? origin : 'public-anon-key' } };
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    assert.equal(options.method, 'POST', 'archive data must never wait on image HEAD requests');
    return Response.json(published ? [{ ...row, editorial_slot: 1, public_media: [
      { url: photo('broken'), alt: '승인된 대표 사진' }, { url: photo('backup') },
      { url: 'https://foreign.supabase.co/storage/v1/object/public/promotion-media/a.jpg' },
      { url: photo('private') + '?token=secret' }
    ] }] : []);
  };
  try {
    const request = () => feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?format=json&media=browser'));
    const response = await request();
    assert.match(response.headers.get('cache-control'), /no-store/);
    const { items } = await response.json();
    assert.equal(items[0].editorialSlot, 1);
    assert.equal(items[0].thumbnail, photo('broken'));
    assert.deepEqual(items[0].thumbnailCandidates, [photo('broken'), photo('backup'), policy.DEFAULT_IMAGE]);
    let onError;
    const image = { src: items[0].thumbnail, getAttribute() { return this.src; }, addEventListener(name, fn) { onError = fn; } };
    policy.bind(image, items[0].thumbnailCandidates);
    onError(); assert.equal(image.src, photo('backup'));
    onError(); assert.equal(image.src, policy.DEFAULT_IMAGE);
    const preview = { ...image, ownerDocument: { location: { origin: 'https://preview.example' } } };
    preview.naturalWidth = 1200;
    policy.bind(preview, [policy.DEFAULT_IMAGE]);
    onError(); assert.equal(preview.src, policy.DEFAULT_IMAGE);
    preview.naturalWidth = 0;
    onError(); assert.equal(preview.src, '/images/og-taejang.png');
    onError(); assert.equal(preview.src, '/images/og-taejang.png');
    published = false;
    assert.deepEqual((await (await request()).json()).items, [], 'a subsequent hidden record must not reappear from cached publication state');
    assert.equal(calls.length, 2, 'one current approval query per visit, no photo probes');
  } finally { Object.assign(globalThis, previous); }
});

test('public adapter carries editorial order and explicit unpin without promoting external links', async () => {
  const previous={fetch:globalThis.fetch,Netlify:globalThis.Netlify};let current;
  globalThis.Netlify={env:{get:name=>name==='SUPABASE_URL'?origin:'public-anon-key'}};
  globalThis.fetch=async()=>Response.json([current]);
  const read=async()=>(await(await feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?format=json'))).json()).items[0];
  try {
    current={...row,editorial_slot:3};assert.equal((await read()).editorialSlot,3);
    current={...row,editorial_slot:null};assert.equal((await read()).editorialSlot,null);
    current={...row,editorial_slot:5};assert.equal((await read()).editorialSlot,null);
    current={...row,editorial_slot:1,external_url:'https://blog.naver.com/taejang-official/123456789'};
    assert.equal((await read()).editorialSlot,null);
    current={...row};assert.equal(Object.hasOwn(await read(),'editorialSlot'),false,'old database remains compatible until migration');
  } finally {Object.assign(globalThis,previous);}
});

test('staff-written Naver blog cards open the source independently of article type or legacy source label', async () => {
  const previous = { fetch: globalThis.fetch, Netlify: globalThis.Netlify };
  let current;
  globalThis.Netlify = { env: { get: name => name === 'SUPABASE_URL' ? origin : 'public-anon-key' } };
  globalThis.fetch = async () => Response.json([current]);
  const list = async () => (await (await feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?format=json'))).json()).items[0];
  try {
    for (const external_url of [
      'https://blog.naver.com/taejang-official/224451317599',
      'https://m.blog.naver.com/taejang-official/224451317599?tracking=1',
      'https://blog.naver.com/PostView.naver?blogId=taejang-official&logNo=224451317599',
      'https://blog.naver.com/gnfeel/224377487487'
    ]) {
      for (const link_source_type of ['taejang_blog', 'none', 'external']) {
        current = { ...row, external_url, link_source_type };
        const before = JSON.stringify(current);
        const item = await list();
        assert.equal(item.type, 'external');
        assert.equal(item.source, 'naver-blog');
        assert.equal(item.externalLabel, '네이버 블로그에서 보기');
        assert.equal(item.externalUrl, external_url);
        assert.equal(item.category, '회사소식');
        assert.equal(item.thumbnail, policy.DEFAULT_IMAGE);
        assert.equal(item.detailUrl, undefined);
        const detail = await (await feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?id=' + id))).json();
        assert.equal(detail.item.public_body, row.public_body, 'existing detail remains available');
        assert.equal(JSON.stringify(current), before, 'published data must not be rewritten');
      }
    }
    for (const external_url of [undefined, '', 'not a URL', 'javascript:alert(1)',
      'http://blog.naver.com/taejang-official/123',
      'https://blog.naver.com.evil.test/taejang-official/123',
      'https://blog.naver.com/taejang-official',
      'https://user:pass@blog.naver.com/taejang-official/123',
      'https://blog.naver.com:444/taejang-official/123',
      'https://example.org/reference']) {
      current = { ...row, external_url, link_source_type: 'taejang_blog' };
      const item = await list();
      assert.equal(item.type, 'internal', String(external_url));
      assert.equal(item.detailUrl, 'promotion?id=' + id);
    }
    current = { ...row, content_type: 'external_content', external_url: 'https://example.org/article', link_source_type: 'external' };
    assert.equal((await list()).externalUrl, current.external_url, 'existing external cards remain direct');
  } finally { Object.assign(globalThis, previous); }
});

test('unselected imported heroes, including mislabeled none, signed and foreign URLs never become public images', () => {
  for (const link_source_type of ['none', 'external', 'taejang_blog']) {
    assert.deepEqual(policy.candidates({ ...row, link_source_type, hero_image_url: 'https://blogthumb.pstatic.net/imported.jpg' }), [policy.DEFAULT_IMAGE]);
  }
  assert.deepEqual(policy.candidates({ ...row, hero_image_url: photo('not-selected') }), [policy.DEFAULT_IMAGE]);
  for (const url of [photo('one') + '?token=secret', 'http://taejang.co.kr/images/test.jpg', 'https://public-example.supabase.co.evil.test/storage/v1/object/public/promotion-media/a.jpg']) assert.equal(policy.persistent(url), false);
});

test('selected hero precedes other approved attachments, with exactly one final default', () => {
  const item = { ...row, hero_image_url: photo('two'), public_media: [{url:photo('one')}, {url:photo('two'),alt:'대표'}, {url:photo('one')}] };
  assert.deepEqual(policy.candidates(item), [photo('two'),photo('one'),policy.DEFAULT_IMAGE]);
  assert.equal(policy.alt(item,photo('two')),'대표');
});

test('runtime fallback handles already failed SSR images, tries attachments once, and stops at default failure', () => {
  let listener;
  const image = {src:photo('broken'),complete:true,naturalWidth:0,getAttribute(){return this.src;},addEventListener(name,fn){assert.equal(name,'error');listener=fn;}};
  policy.bind(image,[photo('broken'),photo('next')]);
  assert.equal(image.src,photo('next'));
  listener(); assert.equal(image.src,policy.DEFAULT_IMAGE);
  for(let i=0;i<5;i++) listener();
  assert.equal(image.src,policy.DEFAULT_IMAGE);
});

test('media resolution stops at a healthy hero, shares in-flight probes per response, and rechecks on the next response', async () => {
  const previous = globalThis.fetch;
  const calls = [];
  let deleted = false;
  globalThis.fetch = async (url, options) => {
    calls.push(String(url));
    assert.equal(options.method, 'HEAD');
    assert.equal(options.headers, undefined);
    return new Response(null, { status: deleted && url === photo('shared-hero') ? 404 : 200,
      headers: { 'content-type': 'image/jpeg' } });
  };
  const item = { ...row, hero_image_url: photo('shared-hero'), public_media: [
    { url: photo('shared-hero') }, { url: photo('backup') },
    { url: 'https://foreign.supabase.co/storage/v1/object/public/promotion-media/foreign.jpg' }
  ] };
  try {
    const probes = new Map();
    const results = await Promise.all(Array.from({ length: 20 }, () => policy.resolve(item, origin, probes)));
    assert.deepEqual(calls, [photo('shared-hero')], 'one HEAD, no eager download/probe of backup photos');
    assert.ok(results.every(result => result.url === photo('shared-hero')));
    assert.deepEqual(results[0].candidates, [photo('shared-hero'), photo('backup'), policy.DEFAULT_IMAGE]);
    deleted = true;
    const next = await policy.resolve(item, origin, new Map());
    assert.equal(next.url, photo('backup'), 'no persistent stale success after a photo is deleted');
    assert.deepEqual(calls, [photo('shared-hero'), photo('shared-hero'), photo('backup')]);
  } finally { globalThis.fetch = previous; }
});

test('feed, SSR body and crawler metadata agree on broken/photo-free/external cases without changing approved data', async () => {
  const previous = { fetch:globalThis.fetch, Netlify:globalThis.Netlify };
  let current;
  const probes=[];
  globalThis.Netlify={env:{get:name=>name==='SUPABASE_URL'?origin:'public-anon-key'}};
  globalThis.fetch=async (url, options)=>{
    if(options.method==='HEAD') {
      probes.push(String(url));
      assert.equal(options.redirect,'error');
      assert.equal(options.headers,undefined,'probe must not send auth');
      return new Response(null,{status:String(url).includes('broken')?404:200,headers:{'content-type':String(url).includes('html')?'text/html':'image/jpeg'}});
    }
    return Response.json([current]);
  };
  try {
    for (const fixture of [
      {...row,hero_image_url:'https://blogthumb.pstatic.net/imported.jpg',link_source_type:'none'},
      {...row,hero_image_url:'https://cdn.gnen.net/missing.jpg',link_source_type:'external'},
      {...row,public_media:[{url:photo('broken')},{url:photo('next')}]},
      {...row,public_media:[{url:photo('html')}]},
      row
    ]) {
      current=fixture;
      const before=JSON.stringify(current);
      const expected=fixture.public_media.length===2?photo('next'):policy.DEFAULT_IMAGE;
      const list=await (await feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?format=json'))).json();
      assert.equal(list.items[0].thumbnail,expected);
      const detail=await (await feed(new Request('https://preview.example/.netlify/functions/public-promotion-feed?id='+id))).json();
      assert.equal(detail.item.public_image.url,expected);
      const response=await edge(new Request('https://preview.example/promotion?id='+id),{next:async()=>new Response(readFileSync('promotion.html','utf8'))});
      assert.equal(response.status,200);
      const html=await response.text();
      assert.ok(html.includes('<meta property="og:image" content="'+expected+'">'));
      assert.ok(html.includes('<img src="'+expected+'" data-public-image-candidates='));
      assert.ok(html.includes('<meta name="twitter:image" content="'+expected+'">'));
      assert.equal(JSON.stringify(current),before,'approved revision must not be modified');
    }
    assert.ok(probes.every(url=>url.startsWith(origin)),'never fetch imported remote OG');
    current={...row,public_media:[{url:'https://foreign.supabase.co/storage/v1/object/public/promotion-media/a.jpg'}]};
    const image=await policy.resolve(current,origin);assert.equal(image.url,policy.DEFAULT_IMAGE);
  } finally {Object.assign(globalThis,previous);}
});
