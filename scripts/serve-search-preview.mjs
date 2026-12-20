// Local HTTP fixture for the emitted _redirects, without contacting a host or a database.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function serveSearchPreview(root, rules) {
  const mime = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.mjs': 'application/javascript',
    '.woff2': 'font/woff2',
    '.ico': 'image/x-icon',
    '.css': 'text/css',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.xml': 'application/xml',
    '.json': 'application/json',
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const rule = rules.find(
        (parts) =>
          parts[0] === url.pathname &&
          (parts.length === 3 || parts[1] === 'id=' + url.searchParams.get('id')),
      );
      const status = rule?.at(-1);
      if (status === '301!') {
        res.writeHead(301, { location: rule.at(-2) + (rule.length === 3 ? url.search : '') }).end();
        return;
      }
      const local = path.resolve(
        root,
        '.' + (rule?.at(-2) || (url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname)),
      );
      if (!local.startsWith(root + path.sep)) throw Error('Invalid test path');
      const data = await readFile(local);
      res
        .writeHead(status === '404!' ? 404 : 200, {
          'content-type': mime[path.extname(local)] || 'application/octet-stream',
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
