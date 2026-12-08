import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const root = new URL('../.build/', import.meta.url);
const media = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export async function startServer(port = 4173, requests) {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const allowed = new Set(Object.keys(manifest.files));
  allowed.add('manifest.json');
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    const key = path === '/' ? 'index.html' : path.slice(1);
    const method = req.method;
    if (!['GET', 'HEAD'].includes(method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (!allowed.has(key)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(new URL(key, root));
      requests?.push({ method, path, bytes: data.byteLength, at: Date.now() });
      const suffix = key.slice(key.lastIndexOf('.'));
      res.writeHead(200, { 'Content-Type': media[suffix], 'Content-Length': data.byteLength, 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : data);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { server, manifest, url: 'http://127.0.0.1:' + server.address().port };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.WORKERCURVE_PORT ?? '4173');
  const { url } = await startServer(port);
  console.log('WorkerCurve ' + url);
}
