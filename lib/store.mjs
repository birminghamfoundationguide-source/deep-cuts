// Storage adapters. All values are JSON. Keys are slash-separated strings.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Netlify Blobs (production). */
export async function blobStore() {
  const { getStore } = await import('@netlify/blobs');
  const strong = getStore({ name: 'deepcuts', consistency: 'strong' });
  const plain = getStore({ name: 'deepcuts' });
  // Retry brief failures; if strongly consistent reads keep failing, fall back to a normal read.
  const retry = async (label, fn, fallback) => {
    let last;
    for (let i = 0; i < 3; i++) {
      try { return await fn(); } catch (e) { last = e; console.error(`[blobs] ${label} attempt ${i + 1} failed:`, e && e.message); await new Promise(r => setTimeout(r, 150 * (i + 1))); }
    }
    if (fallback) { try { return await fallback(); } catch (e) { console.error(`[blobs] ${label} fallback failed:`, e && e.message); } }
    throw last;
  };
  return {
    get: k => retry('get ' + k, () => strong.get(k, { type: 'json' }), () => plain.get(k, { type: 'json' })),
    set: (k, v) => retry('set ' + k, () => strong.setJSON(k, v)),
    del: k => retry('delete ' + k, () => strong.delete(k)),
    list: prefix => retry('list ' + prefix, async () => {
      const keys = [];
      for await (const page of strong.list({ prefix, paginate: true })) for (const b of page.blobs) keys.push({ key: b.key, etag: b.etag });
      return keys;
    }, async () => {
      const keys = [];
      for await (const page of plain.list({ prefix, paginate: true })) for (const b of page.blobs) keys.push({ key: b.key, etag: b.etag });
      return keys;
    }),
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
