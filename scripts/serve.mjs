#!/usr/bin/env node
// Local preview: serves web/ at / and the scraper output (./data) at /data.
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5173);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png' };

createServer(async (req, res) => {
  try {
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return res.writeHead(403).end();
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const data = /^\/data\/(?:jobs|desc\/[\w-]+)\.json$/.test(path);
    if (!data && !/^\/(?:index\.html|robots\.txt|styles\.css|favicon\.png|logo\.png|logos\.(?:css|webp)|js\/[\w-]+\.js)?$/.test(path)) return res.writeHead(404).end();
    const base = join(ROOT, data ? 'data' : 'web');
    const target = await realpath(join(base, data ? path.slice(6) : path.slice(1) || 'index.html'));
    if (!target.startsWith(base + sep)) return res.writeHead(403).end();
    res.writeHead(200, { 'content-type': TYPES[extname(target)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(await readFile(target));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`early. running at http://127.0.0.1:${PORT}`));
