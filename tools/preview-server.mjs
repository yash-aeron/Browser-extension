// Dev-only preview server: serves the project over http://127.0.0.1:8123 so
// the ES-module pages can be opened outside the extension sandbox
// (file:// blocks module imports). The extension itself never uses this.
//
// /proxy/* endpoints exist ONLY for the preview: outside the extension
// sandbox, browsers may block cross-origin API calls (the real extension's
// host_permissions make this moot). chrome-stub.js rewrites the three API
// hosts onto these endpoints.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 8123;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const PROXY_TARGETS = {
  anilist: 'https://graphql.anilist.co',
  codeforces: 'https://codeforces.com',
  leetcode: 'https://leetcode.com',
  gfg: 'https://practiceapi.geeksforgeeks.org',
};

async function handleProxy(req, res, url) {
  const [, , name, ...rest] = url.pathname.split('/');
  const target = PROXY_TARGETS[name];
  if (!target) {
    res.writeHead(404).end('unknown proxy target');
    return;
  }
  const upstream = target + '/' + rest.join('/') + url.search;
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const upstreamRes = await fetch(upstream, {
      method: req.method,
      headers: { 'Content-Type': req.headers['content-type'] || 'application/json' },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    const payload = Buffer.from(await upstreamRes.arrayBuffer());
    res.writeHead(upstreamRes.status, {
      'Content-Type': upstreamRes.headers.get('content-type') || 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(payload);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `proxy: ${err.message}` }));
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname.startsWith('/proxy/')) {
    await handleProxy(req, res, url);
    return;
  }
  try {
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!path || path.endsWith('/')) path += 'index.html';
    const file = join(ROOT, path);
    if (!file.startsWith(ROOT)) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache', // dev server: always revalidate
    });
    res.end(body);
  } catch (err) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(`not found: ${err.message}`);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`preview server → http://127.0.0.1:${PORT}/preview/`));
