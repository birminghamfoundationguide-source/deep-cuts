// Storage adapters. All values are JSON. Keys are slash-separated strings.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Netlify Blobs (production). */
export async function blobStore() {
  const { getStore } = await import('@netlify/blobs');
  const s = getStore({ name: 'deepcuts', consistency: 'strong' });
  return {
    get: k => s.get(k, { type: 'json' }),
    set: (k, v) => s.setJSON(k, v),
    del: k => s.delete(k),
    async list(prefix) {
      const keys = [];
      for await (const page of s.list({ prefix, paginate: true })) for (const b of page.blobs) keys.push({ key: b.key, etag: b.etag });
      return keys;
    },
  };
}

/** Local files (development and tests). */
export function fileStore(dir) {
  const f = k => path.join(dir, encodeURIComponent(k) + '.json');
  return {
    async get(k) { try { return JSON.parse(await fs.readFile(f(k), 'utf8')); } catch { return null; } },
    async set(k, v) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(f(k), JSON.stringify(v)); },
    async del(k) { try { await fs.unlink(f(k)); } catch {} },
    async list(prefix) {
      try { return (await fs.readdir(dir)).filter(n => n.endsWith('.json')).map(n => decodeURIComponent(n.slice(0, -5))).filter(k => k.startsWith(prefix)); } catch { return []; }
    },
  };
}

/** In-memory (unit tests). */
export function memoryStore() {
  const m = new Map();
  return {
    get: async k => (m.has(k) ? JSON.parse(m.get(k)) : null),
    set: async (k, v) => { m.set(k, JSON.stringify(v)); },
    del: async k => { m.delete(k); },
    list: async p => [...m.keys()].filter(k => k.startsWith(p)),
    _map: m,
  };
}

/** Run promises with limited concurrency. */
export async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const j = i++; out[j] = await fn(items[j], j); } }));
  return out;
}
