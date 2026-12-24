import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { publishSearch, validateKey } from '../scripts/public-search.mjs';
import { changedUrls, sitemapEntries } from '../tools/indexnow.mjs';
import legacy from '../netlify/edge-functions/legacy-article-url.mjs';

test('configured search tags, public Daum token, IndexNow proof and phone are emitted only when present', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'taejang-index-'));
  const out = path.join(root, 'dist');
  const markup =
    '<html lang="ko"><head><title>태장</title></head><body><footer><a href="mailto:taejang2025@naver.com">메일</a></footer></body></html>';
  try {
    await mkdir(out);
    await writeFile(path.join(root, 'index.html'), markup);
    for (const naver of ['', 'abc12345', ['abc12345', 'second-verification']]) {
      const value = [naver].flat()[0];
      const config = {
        GOOGLE_SITE_VERIFICATION: value,
        BING_SITE_VERIFICATION: value,
        NAVER_SITE_VERIFICATION: naver,
        INDEXNOW_KEY: value,
        DAUM_PIN: value ? '#DaumWebMasterTool:public:proof' : '',
        TELEPHONE: value ? '055-000-0000' : '',
        SAME_AS: [],
      };
      await writeFile(path.join(root, 'site-config.json'), JSON.stringify(config));
      await writeFile(path.join(out, 'index.html'), markup);
      await writeFile(path.join(out, 'robots.txt'), 'User-agent: *\n');
      await writeFile(path.join(out, '_redirects'), '');
      await publishSearch({ repoRoot: root, outputRoot: out, files: ['index.html'] });
      const page = await readFile(path.join(out, 'index.html'), 'utf8');
      for (const name of [
        'google-site-verification',
        'msvalidate.01',
        'naver-site-verification',
        'tel:',
        '"telephone"',
      ])
        assert.equal(page.includes(name), !!value, name);
      assert.deepEqual(page.match(/<meta name="naver-site-verification"[^>]*>/g) || [],
        [naver].flat().filter(Boolean).map(token => `<meta name="naver-site-verification" content="${token}">`));
      assert.equal((page.match(/<meta name="google-site-verification"[^>]*>/g) || []).length, Number(Boolean(value)));
      assert.equal(page.includes('"sameAs"'), false);
      assert.equal(
        (await readFile(path.join(out, 'robots.txt'), 'utf8')).includes('#DaumWebMasterTool:'),
        !!value,
      );
      if (value) assert.equal(await readFile(path.join(out, value + '.txt'), 'utf8'), value);
      else await assert.rejects(access(path.join(out, '.txt')));
    }
    assert.throws(() => validateKey('../bad-key'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('IndexNow compares added, revised and removed public pages', () => {
  const after = sitemapEntries(
    '<urlset><url><loc>https://taejang.co.kr/about</loc><lastmod>2026-12-01</lastmod></url></urlset>',
  );
  const before = new Map([
    ['https://taejang.co.kr/about', '2026-11-01'],
    ['https://taejang.co.kr/old', '2026-10-01'],
  ]);
  assert.deepEqual(changedUrls(before, after), [...before.keys()]);
  assert.deepEqual(changedUrls(after, after), []);
  assert.deepEqual(changedUrls(new Map(), after), [...after.keys()]);
});

test('published legacy article drops only its consumed id and unapproved IDs use the existing handler', () => {
  const next = { next: () => null };
  const res = legacy(
    new Request('https://preview.example/activities.html?id=new-workplace-opening&utm_source=link'),
    next,
  );
  assert.equal(res.status, 301);
  assert.equal(
    res.headers.get('location'),
    'https://preview.example/activities/new-workplace-opening?utm_source=link',
  );
  assert.equal(legacy(new Request('https://preview.example/workplace?id=unknown'), next), null);
});

test('search notification runs only after a confirmed live publication and cannot fail a release', async () => {
  const yaml = (await readFile(new URL('../.github/workflows/production-release.yml', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const steps = yaml.split('\n      - ').slice(1);
  const at = name => steps.findIndex(step => step.startsWith('name: ' + name));
  const save = at('Save the public sitemaps before release');
  const release = at('Check main and request');
  const notify = at('Notify search engines');
  assert.ok(save >= 0 && save < release && release < notify);
  for (const step of [steps[save], steps[notify]]) {
    assert.match(step, /\n        continue-on-error: true\n/);
    assert.match(step, /\n        timeout-minutes: [12]\n/);
    assert.doesNotMatch(step, /secrets\./);
  }
  assert.doesNotMatch(steps[release], /continue-on-error/);
  assert.match(steps[notify], /if: success\(\) && \(github\.event_name == 'schedule' \|\| inputs\.action == 'deploy-now'\)/);
  assert.ok(steps[notify].indexOf('!= PUBLISHED') < steps[notify].indexOf('node tools/indexnow.mjs'));
  assert.match(steps[notify], /!= PUBLISHED \]; then\n[^\n]*\n\s+exit 0\n/);
  for (const file of ['package.json', 'netlify.toml', 'scripts/build-netlify-publish.mjs'])
    assert.doesNotMatch(await readFile(new URL('../' + file, import.meta.url), 'utf8'), /indexnow\.mjs/, 'previews never submit: ' + file);
  const { INDEXNOW_KEY } = JSON.parse(await readFile(new URL('../site-config.json', import.meta.url), 'utf8'));
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/);
});
