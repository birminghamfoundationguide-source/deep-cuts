// Local development server: serves /public and routes /api/* to the same handler as production.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handle } from '../lib/api.mjs';
import { fileStore } from '../lib/store.mjs';

const root = path.resolve('public');
const store = fileStore(path.resolve(process.env.DATA_DIR || '.data'));
const env = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'letmein' };
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const rewrites = { '/admin': '/admin.html', '/host': '/host.html', '/stage': '/stage.html', '/': '/index.html' };
let failNext = Number(process.env.FAIL_SUBMITS || 0);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    let raw = ''; for await (const c of req) raw += c;
    if (url.pathname === '/api/submit' && failNext > 0) { failNext--; res.writeHead(500); return res.end('{"ok":false,"error":"simulated outage"}'); }
    if (url.pathname === '/__fail') {}
    const r = await handle({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: raw ? JSON.parse(raw) : {}, headers: req.headers, ip: req.socket.remoteAddress }, { store, env, secure: false });
    res.writeHead(r.status, r.headers); return res.end(r.body);
  }
  if (url.pathname === '/__failnext') { failNext = Number(url.searchParams.get('n') || 1); res.writeHead(200); return res.end('ok'); }
  const file = path.join(root, rewrites[url.pathname] || url.pathname);
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  try { const data = await fs.readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(data); }
  catch { res.writeHead(404); res.end('Not found'); }
}).listen(process.env.PORT || 8888, () => console.log('DEEP CUTS dev server on http://localhost:' + (process.env.PORT || 8888)));
