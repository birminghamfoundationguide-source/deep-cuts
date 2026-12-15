import { handle } from '../../lib/api.mjs';
import { blobStore } from '../../lib/store.mjs';

let storeP;
export default async (request, context) => {
  storeP = storeP || blobStore();
  const url = new URL(request.url);
  let body = null;
  if (request.method === 'POST') {
    const text = await request.text();
    if (text.length > 300_000) return new Response(JSON.stringify({ ok: false, error: 'Too large' }), { status: 413 });
    try { body = text ? JSON.parse(text) : {}; } catch { return new Response(JSON.stringify({ ok: false, error: 'Bad JSON' }), { status: 400 }); }
  }
  const headers = Object.fromEntries(request.headers);
  const res = await handle(
    { method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers, ip: context.ip },
    { store: await storeP, env: { ADMIN_PASSWORD: Netlify.env.get('ADMIN_PASSWORD'), SESSION_SECRET: Netlify.env.get('SESSION_SECRET') }, secure: true },
  );
  return new Response(res.body, { status: res.status, headers: res.headers });
};

export const config = { path: '/api/*' };
