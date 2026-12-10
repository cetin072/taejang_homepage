import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { transform } from 'esbuild';

// Keep the shared base sheet reusable on internal pages. Bundle only the
// contiguous, unconditional home styles, preserving their cascade and URL base.
export async function bundleHomeStyles(outputRoot) {
  const page = path.join(outputRoot, 'index.html');
  const html = await readFile(page, 'utf8');
  const block = /<!-- home style bundle -->([\s\S]*?)<!-- end home style bundle -->/.exec(html);
  if (!block) throw new Error('Homepage style group is missing');
  const files = block[1].trim().split(/\s*\n\s*/).map(line => {
    const link = /^<link rel="stylesheet" href="\/?assets\/css\/([\w-]+\.css)">$/.exec(line);
    if (!link) throw new Error('Unexpected markup in homepage style group: ' + line);
    return link[1];
  });
  const sources = await Promise.all(files.map(file => readFile(path.join(outputRoot, 'assets/css', file), 'utf8')));
  const { code } = await transform(sources.join('\n'), { loader: 'css', minifyWhitespace: true });
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 12);
  const href = '/assets/css/home-' + hash + '.css';
  await writeFile(path.join(outputRoot, href), code);
  await writeFile(page, html.replace(block[0], `<link rel="stylesheet" href="${href}" data-style-files="${files.join(' ')}">`));
}
