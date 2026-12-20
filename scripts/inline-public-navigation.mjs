import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Only combine adjacent sheets in their original order. Pages with a different
// cascade keep their individual links. Relative URLs stay in assets/css.
async function sharedStyles(outputRoot) {
  const css = path.join(outputRoot, 'assets/css');
  const link = name => `<link rel="stylesheet" href="assets/css/${name}.css">`;
  const pairs = [
    ['public-layout', 'site-polish', 'mobile-layout-fixes'],
    ['public-details', 'photo-mode', 'engagement-polish']
  ];
  return Promise.all(pairs.map(async ([bundle, ...names]) => {
    const sources = await Promise.all(names.map(name => readFile(path.join(css, name + '.css'), 'utf8')));
    await writeFile(path.join(css, bundle + '.css'), sources.join('\n'));
    return [names.map(link).join('\n'), link(bundle)];
  }));
}

// Keep one maintained source while avoiding a parser-blocking network request
// for this small, first-paint-critical controller in published HTML.
export async function inlinePublicNavigation(outputRoot) {
  const tag = '<script src="assets/js/public-navigation.js"></script>';
  const source = await readFile(path.join(outputRoot, 'assets/js/public-navigation.js'), 'utf8');
  const inline = '<script data-public-navigation>\n' + source.replace(/<\/script/gi, '<\\/script') + '</script>';
  const styles = await sharedStyles(outputRoot);
  const files = [];
  for (const dir of ['', 'activities', 'workplace']) {
    const entries = await readdir(path.join(outputRoot, dir), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    files.push(...entries.filter(entry => entry.isFile() && entry.name.endsWith('.html'))
      .map(entry => path.join(outputRoot, dir, entry.name)));
  }
  let count = 0;
  for (const file of files) {
    const html = await readFile(file, 'utf8');
    const parts = html.split(tag);
    if (parts.length === 1) continue;
    if (parts.length !== 2) throw new Error('Duplicate public navigation controller: ' + file);
    let head = parts[1];
    for (const [original, bundled] of styles) head = head.replace(original, bundled);
    await writeFile(file, parts[0] + inline + head);
    count++;
  }
  return count;
}
