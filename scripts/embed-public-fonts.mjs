import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// All public pages share this stylesheet. Deliver their initial glyphs with
// the CSS, so network timing cannot split a word between two font families.
export async function embedPublicFonts(outputRoot) {
  const file = path.join(outputRoot, 'assets/css/styles.css');
  const css = await readFile(file, 'utf8');
  const face = /url\('\.\.\/fonts\/(taejang-(?:ui|serif)-(?:headline|common|titles-v1|public-v1-\d+)\.woff2)'\)/g;
  const sources = new Map();
  for (const [url, name] of css.matchAll(face)) {
    const bytes = await readFile(path.join(outputRoot, 'assets/fonts', name));
    if (bytes.toString('ascii', 0, 4) !== 'wOF2') throw Error('Invalid font: ' + name);
    sources.set(url, "url('data:font/woff2;base64," + bytes.toString('base64') + "')");
  }
  if (!sources.size) throw Error('Missing public font faces');
  await writeFile(file, css.replace(face, url => sources.get(url)));
}
