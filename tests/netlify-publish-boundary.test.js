import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const repoRoot = process.cwd();

function runPublishBuild() {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'taejang-netlify-publish-'));
  const outputRoot = path.join(tempRoot, 'dist');
  const result = spawnSync(process.execPath, ['scripts/build-netlify-publish.mjs'], {
    cwd: repoRoot,
    env: { ...process.env, TAEJANG_PUBLISH_DIR: outputRoot },
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, `publish build failed:\n${result.stdout}\n${result.stderr}`);
  return { tempRoot, outputRoot };
}

function assertPresent(root, relativePath) {
  assert.equal(existsSync(path.join(root, relativePath)), true, `${relativePath} must be published`);
}

function assertAbsent(root, relativePath) {
  assert.equal(existsSync(path.join(root, relativePath)), false, `${relativePath} must not be published`);
}

test('Netlify publish build keeps public homepage and internal app entry points', () => {
  const { tempRoot, outputRoot } = runPublishBuild();
  try {
    for (const relativePath of [
      'index.html',
      '404.html',
      'about.html',
      'library.html',
      'joint-investment-consultation.html',
      'visit-request.html',
      'business.html',
      'terrarium.html',
      'promotion.html',
      'workplace.html',
      'employee-app-privacy.html',
      'employee-app.html',
      'account-deletion.html',
      'robots.txt',
      'sitemap.xml',
      'sw.js',
      'assets/css/styles.css',
      'assets/js/site.js',
      'assets/downloads/joint-investment-consultation.docx',
      'assets/downloads/joint-investment-consultation.hwp',
      'assets/downloads/joint-investment-consultation.pdf',
      'assets/downloads/taejang-classes.pdf',
      'assets/downloads/taejang-print.pdf',
      'assets/downloads/taejang-visit-request.docx',
      'images/logo.png',
      'app/index.html',
      'app/assets/app.js',
      'staff/index.html',
      'staff/reset-password.html',
      'staff/manifest.webmanifest'
    ]) assertPresent(outputRoot, relativePath);
    const library = readFileSync(path.join(outputRoot, 'library.html'), 'utf8');
    const home = readFileSync(path.join(outputRoot, 'index.html'), 'utf8');
    assert.doesNotMatch(home, /class="[^"]*home-library|<!-- library-latest -->/);
    assert.match(home, /id="notice-a"[\s\S]*?href="\/joint-investment-consultation">공동출자 상담 신청서 보기 →/);
    assert.match(home, /class="contact-action" href="\/library"><span[^>]*>자료실<\/span><strong>신청서 양식 보기<\/strong>/);
    for (const [detail, files] of [
      ['joint-investment-consultation', ['hwp', 'docx', 'pdf'].map(ext => `joint-investment-consultation.${ext}`)],
      ['visit-request', ['taejang-visit-request.docx']],
    ]) {
      assert.ok(library.includes(`href="/${detail}"`));
      const page = readFileSync(path.join(outputRoot, `${detail}.html`), 'utf8');
      assert.ok(page.includes('<time datetime="2026-12-03">2026.12.03</time>'));
      assert.ok(page.includes('href="/library">목록</a>'));
      assert.deepEqual([...page.matchAll(/href="\/assets\/downloads\/([^"]+)" download=/g)].map(match => match[1]), files);
      for (const file of files) {
        const relative = path.join('assets', 'downloads', file);
        assert.ok(library.includes(`href="/assets/downloads/${file}" download=`));
        assert.deepEqual(readFileSync(path.join(outputRoot, relative)), readFileSync(path.join(repoRoot, relative)));
      }
    }
    // Include generated public article HTML: removing a number only from the homepage
    // must not accidentally leave it in the SEO/static publish output.
    const phonePattern = /tel:|["']telephone["']\s*:|(?<!\d)0(?:1[016789]|2|[3-6]\d|70)[\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/i;
    const publicHtml = readdirSync(outputRoot).filter(file => file.endsWith('.html'))
      .map(file => path.join(outputRoot, file));
    for (const subdir of ['activities', 'workplace']) {
      const directory = path.join(outputRoot, subdir);
      if (existsSync(directory)) {
        publicHtml.push(...readdirSync(directory).filter(file => file.endsWith('.html'))
          .map(file => path.join(directory, file)));
      }
    }
    assert.equal(home.match(/<link rel="stylesheet"/g).length, 2);
    const bundle = home.match(/href="\/(assets\/css\/home-[a-f0-9]{12}\.css)"/);
    assert.ok(bundle, 'home style bundle');
    assertPresent(outputRoot, bundle[1]);
    const menuLinks = (html, type) => {
      const menu = html.match(new RegExp('<nav class="' + type + '-nav"[^>]*>(.*?)</nav>', 's'));
      return [...menu[1].matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    };
    const links = menuLinks(home, 'desktop');
    assert.equal(new Set(links).size, 7);
    for (const link of links) assertPresent(outputRoot, link.slice(1) + '.html');
    for (const file of publicHtml) {
      const html = readFileSync(file, 'utf8');
      for (const type of ['desktop', 'mobile']) assert.deepEqual(menuLinks(html, type), links, file);
      for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) {
        assert.ok(html.includes('id="' + id + '"'), file + ': missing button target ' + id);
      }
      assert.doesNotMatch(html, phonePattern,
        path.relative(outputRoot, file) + ': no public telephone in published HTML');
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Netlify publish build excludes repository internals and legacy development surfaces', () => {
  const { tempRoot, outputRoot } = runPublishBuild();
  try {
    for (const relativePath of [
      'AGENTS.md',
      'PROJECT_CHARTER.md',
      'README.md',
      'package.json',
      'package-lock.json',
      'netlify.toml',
      '.env.example',
      '.env.staging.example',
      '.github',
      'docs',
      'prototypes',
      'scripts',
      'supabase',
      'tests',
      'netlify',
      'admin',
      'promotion-preview',
      'assets/downloads/taejang-company-profile.pdf',
      'images/homepage/README.md'
    ]) assertAbsent(outputRoot, relativePath);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Netlify config publishes dist, keeps Functions separate, and sets low-risk response headers', () => {
  const config = readFileSync(path.join(repoRoot, 'netlify.toml'), 'utf8');
  assert.match(config, /command\s*=\s*"node scripts\/scheduled-netlify-release\.mjs guard deployment\/release-policy\.json && npm run build:netlify"/);
  assert.match(config, /publish\s*=\s*"dist"/);
  assert.match(config, /\[functions\][\s\S]*directory\s*=\s*"netlify\/functions"/);
  assert.match(config, /X-Content-Type-Options\s*=\s*"nosniff"/);
  assert.match(config, /Referrer-Policy\s*=\s*"strict-origin-when-cross-origin"/);
  assert.doesNotMatch(config, /publish\s*=\s*"\."/);
});
