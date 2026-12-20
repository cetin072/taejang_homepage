import { embedPublicFonts } from './embed-public-fonts.mjs';
import { prepareMonthlyPdf } from './build-monthly-pdf.mjs';
import './build-promotion-editor.mjs';
import { generateCatalog } from './generate-catalog.mjs';
import { publishSearch } from './public-search.mjs';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { generatePublicArticles, buildPublicSitemap } from './generate-public-articles.mjs';
import { buildPublicRss } from './build-public-rss.mjs';
import { localizeOfficialThumbnails } from './localize-official-thumbnails.mjs';
import { generateArchiveSnapshot } from './generate-archive-snapshot.mjs';
import { renderPublicLibrary } from './render-public-library.mjs';
import { bundleHomeStyles } from './bundle-home-styles.mjs';
import { syncPublicShell } from './public-shell.mjs';
import { inlinePublicNavigation } from './inline-public-navigation.mjs';

const repoRoot = process.cwd();
import { preparePublicInquiry } from './prepare-public-inquiry.mjs';

const outputRoot = path.resolve(process.env.TAEJANG_PUBLISH_DIR || path.join(repoRoot, 'dist'));

if (outputRoot === repoRoot) {
  throw new Error('Refusing to use the repository root as the Netlify publish directory.');
}

const PUBLIC_ROOT_FILES = Object.freeze([
  '404.html',
  'standard-workplace.html',
  'favicon.ico',
  'llms.txt',
  'about.html',
  'activities.html',
  'archive.html',
  'business.html',
  'terrarium.html',
  'minhwa-gallery.html',
  'community-esg.html',
  'community-esg-records.html',
  'greeting.html',
  'farm.html',
  'certifications.html',
  'history.html',
  'index.html',
  'location.html',
  'partnership.html',
  'privacy.html',
  'employee-app-privacy.html',
  'employee-app.html',
  'worklog.html',
  'account-deletion.html',
  'promotion.html',
  'resources.html',
  'library.html',
  'joint-investment-consultation.html',
  'visit-request.html',
  'new-zealand-salt.html',
  'robots.txt',
  'sw.js',
  'terms.html',
  'thanks.html',
  'why-minhwa.html',
  'workplace.html'
]);

const PUBLIC_DIRECTORIES = Object.freeze(['assets', 'images', 'app', 'staff']);
const REQUIRED_BINARY_FILES = Object.freeze([
  'app/assets/monthly-client-document-package.zip',
  'assets/downloads/joint-investment-consultation.docx',
  'assets/downloads/joint-investment-consultation.hwp',
  'assets/downloads/joint-investment-consultation.pdf',
  'assets/downloads/taejang-classes.pdf',
  'assets/downloads/taejang-print.pdf',
  'assets/downloads/taejang-visit-request.docx'
]);
const ALLOWED_STATIC_EXTENSIONS = new Set([
  '.html', '.css', '.js', '.mjs', '.json', '.webmanifest',
  '.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.ico', '.avif',
  '.woff', '.woff2', '.mp4', '.webm'
]);

async function exists(source) {
  try {
    await stat(source);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

async function copyRequiredFile(relativePath) {
  const source = path.join(repoRoot, relativePath);
  if (!(await exists(source))) {
    throw new Error(`Required public file is missing: ${relativePath}`);
  }
  const destination = path.join(outputRoot, relativePath);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination);
}

function staticAssetFilter(source) {
  const relative = path.relative(repoRoot, source);
  if (!relative || relative.startsWith('..')) return false;
  const extension = path.extname(source).toLowerCase();
  if (!extension) return true;
  return ALLOWED_STATIC_EXTENSIONS.has(extension);
}

async function copyRequiredDirectory(relativePath) {
  const source = path.join(repoRoot, relativePath);
  if (!(await exists(source))) {
    throw new Error(`Required public directory is missing: ${relativePath}`);
  }
  await cp(source, path.join(outputRoot, relativePath), {
    recursive: true,
    filter: staticAssetFilter
  });
}

await syncPublicShell(repoRoot);
await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });

for (const file of PUBLIC_ROOT_FILES) await copyRequiredFile(file);
for (const directory of PUBLIC_DIRECTORIES) await copyRequiredDirectory(directory);
for (const file of REQUIRED_BINARY_FILES) await copyRequiredFile(file);
await prepareMonthlyPdf(outputRoot);

await renderPublicLibrary(outputRoot);
const generated = await generatePublicArticles({ repoRoot, outputRoot });
const navigationPages = await inlinePublicNavigation(outputRoot);
await bundleHomeStyles(outputRoot);
await embedPublicFonts(outputRoot);
await preparePublicInquiry(outputRoot, ['deploy-preview', 'branch-deploy'].includes(process.env.CONTEXT));
await localizeOfficialThumbnails({ outputRoot });
const archive = await generateArchiveSnapshot({ outputRoot });
const products = await generateCatalog(outputRoot);
const files = [...PUBLIC_ROOT_FILES.filter(file => file.endsWith('.html')), ...generated.urls, ...products];
const modified = await publishSearch({ repoRoot, outputRoot, files });
await buildPublicSitemap({ repoRoot, outputRoot, publicFiles:PUBLIC_ROOT_FILES, articleFiles:generated.urls, productFiles:products, modified });
const rssItems = await buildPublicRss({ outputRoot });
console.log(`Generated RSS with ${rssItems} public article URLs verified against both sitemaps`);
console.log(`Generated archive snapshot with ${archive.length} approved records`);
console.log(`Inlined public navigation in ${navigationPages} public pages`);
console.log(`Generated ${generated.pages} search-ready public article pages`);
console.log(`Netlify publish bundle created at ${outputRoot}`);
