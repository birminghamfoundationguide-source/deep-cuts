// DEEP CUTS API — platform-neutral request handler.
// handle({ method, path, query, body, headers, ip }, ctx) -> { status, headers, body }
import crypto from 'node:crypto';
import { seedKeys, buildCategory, engineKeys, engineCat, slug, CATEGORY_PREFIX, labelFor } from './keys.mjs';
import { processAll, judge, key as normKey, points, gameTiers } from './engine.mjs';
import { pool } from './store.mjs';
import { CFA_BREAKFAST, CFA_NOT_FOOD, CATEGORIES } from './seed.mjs';

// One-time updates applied to data already saved in the live database.
const MIGRATIONS = [{
  id: 'cfa-no-breakfast',
  run(keys, meta) {
    const seedCfa = CATEGORIES.find(c => c.id === 'chickfila');
    const c = keys.categories.find(x => x.id === 'chickfila'); if (!c) return;
    const drop = new Set(CFA_BREAKFAST.map(l => normKey(l.split('|')[0])));
    const removed = new Set(c.answers.filter(a => drop.has(normKey(a.name))).map(a => a.id));
    c.answers = c.answers.filter(a => !removed.has(a.id));
    c.ambiguous = (c.ambiguous || []).map(x => ({ ...x, ids: x.ids.filter(i => !removed.has(i)) })).filter(x => x.ids.length);
    const inc = new Set((c.incorrect || []).map(normKey)); c.incorrect = c.incorrect || [];
    for (const t of seedCfa.incorrect) if (!inc.has(normKey(t))) { c.incorrect.push(t); inc.add(normKey(t)); }
    c.question = seedCfa.question; c.note = seedCfa.note;
    for (const s of Object.values(meta.surveys)) if (s.status !== 'archived') for (const q of s.questions) if (q.catId === 'chickfila') { q.text = seedCfa.question; q.note = seedCfa.note; }
  },
}, {
  id: 'clue-replaces-disciples',
  run(keys, meta) {
    const i = CATEGORIES.findIndex(c => c.id === 'clue');
    if (!keys.categories.some(c => c.id === 'clue')) {
      const built = buildCategory(CATEGORIES[i], i);
      const at = keys.categories.findIndex(c => c.id === 'disciples');
      keys.categories.splice(at >= 0 ? at + 1 : keys.categories.length, 0, built);
    }
    const clue = keys.categories.find(c => c.id === 'clue');
    for (const s of Object.values(meta.surveys)) if (s.status !== 'archived') s.questions = s.questions.map(q => q.catId === 'disciples' ? { catId: 'clue', text: clue.question, note: '' } : q);
  },
}, {
  id: 'cfa-food-only',
  // No drinks, shakes or seasonal items; every salad is one answer, Icedream cone and cup are one answer.
  run(keys, meta, decisions) {
    const c = keys.categories.find(x => x.id === 'chickfila'); if (!c) return;
    const seedCfa = CATEGORIES.find(x => x.id === 'chickfila');
    const idx = CATEGORIES.indexOf(seedCfa);
    const fresh = buildCategory(seedCfa, idx);
    const names = a => [a.name, ...(a.aliases || [])].map(normKey);
    const remap = new Map();       // old id -> new id
    const used = new Set();
    const finalAnswers = fresh.answers.map(f => {
      const fk = new Set(names(f));
      const matches = c.answers.filter(o => fk.has(normKey(o.name)));
      const keep = matches.find(o => !used.has(o.id));
      const id = keep ? keep.id : f.id;
      used.add(id);
      for (const o of matches) remap.set(o.id, id);
      const extra = keep ? [...(keep.aliases || []), ...(keep.misspellings || [])].filter(t => !fk.has(normKey(t))) : [];
      return { ...f, id, aliases: [...f.aliases, ...extra.filter(t => !CFA_NOT_FOOD.some(l => l.split('|').some(x => normKey(x) === normKey(t))))], misspellings: keep?.misspellings || [] };
    });
    // answers the host added by hand stay, unless they are now ruled out
    const ruledOut = new Set([...CFA_NOT_FOOD, ...CFA_BREAKFAST].flatMap(l => l.split('|')).map(normKey));
    for (const o of c.answers) if (o.added && o.added !== 'seed' && !remap.has(o.id) && !ruledOut.has(normKey(o.name))) { finalAnswers.push(o); remap.set(o.id, o.id); }
    c.answers = finalAnswers;
    c.ambiguous = fresh.ambiguous;
    const inc = new Set((c.incorrect || []).map(normKey));
    for (const t of fresh.incorrect) if (!inc.has(normKey(t)) && !c.answers.some(a => names(a).includes(normKey(t)))) { c.incorrect.push(t); inc.add(normKey(t)); }
    c.incorrect = c.incorrect.filter(t => !c.answers.some(a => names(a).includes(normKey(t))));
    const d = decisions.chickfila || {};
    for (const [k, v] of Object.entries(d)) if (v.t === 'm') { if (remap.has(v.a)) v.a = remap.get(v.a); else d[k] = { t: 'x', at: now() }; }
  },
}, {
  id: 'surnames-series-fixes-1',
  // Presidents by last name, Marvel by movie series, plus alias fixes in Chick-fil-A, Monopoly, Holidays and Clue.
  run(keys, meta, decisions) { for (const id of ['presidents', 'mcu', 'chickfila', 'monopoly', 'holidays', 'clue']) syncCategory(keys, decisions, id); },
}, {
  id: 'mcu-heroes-1',
  // Question became "Name Marvel heroes or teams that have their own MCU movie": accept hero and team names.
  run(keys, meta, decisions) { syncCategory(keys, decisions, 'mcu'); },
}];

/** Replace a category's key with the seed's, keeping existing answer ids where names line up and remapping review decisions. */
function syncCategory(keys, decisions, catId) {
  const c = keys.categories.find(x => x.id === catId); if (!c) return;
  const seedCat = CATEGORIES.find(x => x.id === catId);
  const fresh = buildCategory(seedCat, CATEGORIES.indexOf(seedCat));
  const names = a => [a.name, ...(a.aliases || [])].map(normKey);
  const remap = new Map(), used = new Set();
  const finalAnswers = fresh.answers.map(f => {
    const fk = new Set(names(f));
    const matches = c.answers.filter(o => fk.has(normKey(o.name)));
    const keep = matches.find(o => !used.has(o.id));
    const id = keep ? keep.id : f.id;
    used.add(id);
    for (const o of matches) remap.set(o.id, id);
    const extra = matches.flatMap(o => [...(o.aliases || []), ...(o.misspellings || [])]).filter(t => !fk.has(normKey(t)));
    const ms = [...new Set(matches.flatMap(o => o.misspellings || []))];
    return { ...f, id, aliases: [...new Set([...f.aliases, ...extra.filter(t => !ms.includes(t))])], misspellings: ms };
  });
  const inc0 = new Set((fresh.incorrect || []).map(normKey));
  for (const o of c.answers) if (o.added && o.added !== 'seed' && !remap.has(o.id) && !inc0.has(normKey(o.name))) { finalAnswers.push(o); remap.set(o.id, o.id); }
  const all = new Set(finalAnswers.flatMap(names));
  c.answers = finalAnswers;
  c.question = c.question || fresh.question;
  if (fresh.stripQty) c.stripQty = true;
  c.ambiguous = fresh.ambiguous;
  const inc = new Set(); const merged = [];
  for (const t of [...fresh.incorrect, ...(c.incorrect || [])]) { const k = normKey(t); if (k && !inc.has(k) && !all.has(k)) { inc.add(k); merged.push(t); } }
  c.incorrect = merged;
  const d = decisions[catId] || {};
  for (const [k, v] of Object.entries(d)) if (v.t === 'm') { if (remap.has(v.a)) v.a = remap.get(v.a); else d[k] = { t: 'x', at: now() }; }
}

async function migrate(store) {
  const keys = await store.get('keys'); if (!keys) return;
  const meta = await store.get('meta'); if (!meta) return;
  keys.migrations = keys.migrations || [];
  const todo = MIGRATIONS.filter(m => !keys.migrations.includes(m.id));
  if (!todo.length) return;
  const decisions = (await store.get('decisions')) || {};
  for (const m of todo) { m.run(keys, meta, decisions); keys.migrations.push(m.id); }
  keys.version = (keys.version || 1) + 1; keys.updatedAt = now();
  await store.set('meta', meta); await store.set('decisions', decisions); await store.set('keys', keys);
}
let migrated = false;

const json = (status, data, extra = {}) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }, body: JSON.stringify(data) });
const fail = (status, error, code) => json(status, { ok: false, error, code });
const now = () => new Date().toISOString();
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_ANSWER = 4000;

// ---------- auth ----------
function secret(env) { return env.SESSION_SECRET || crypto.createHash('sha256').update('deepcuts-session:' + (env.ADMIN_PASSWORD || '')).digest('hex'); }
function sign(env, exp) { return crypto.createHmac('sha256', secret(env)).update(String(exp)).digest('base64url'); }
function makeToken(env) { const exp = Date.now() + 7 * 864e5; return `${exp}.${sign(env, exp)}`; }
function cookies(h) { const out = {}; for (const p of String(h.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } return out; }
function isAdmin(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const t = cookies(req.headers).dc_admin; if (!t) return false;
  const [exp, mac] = t.split('.'); if (!exp || !mac || Number(exp) < Date.now()) return false;
  const good = sign(env, exp);
  return good.length === mac.length && crypto.timingSafeEqual(Buffer.from(good), Buffer.from(mac));
}
function cookie(name, val, maxAge, secure) { return `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`; }
const hash = s => crypto.createHash('sha256').update(String(s)).digest('base64url').slice(0, 16);

// ---------- state ----------
async function getKeys(store) {
  let k = await store.get('keys');
  if (!k) { k = seedKeys(); await store.set('keys', k); }
  return k;
}
function questionsFrom(keys) { return keys.categories.map(c => ({ catId: c.id, text: c.question, note: c.note || '' })); }
async function getMeta(store) {
  let m = await store.get('meta');
  if (!m) {
    const keys = await getKeys(store);
    m = { current: 'v1', surveys: { v1: { id: 'v1', version: 1, label: 'Survey 1', createdAt: now(), status: 'open', openedAt: now(), questions: questionsFrom(keys), frozen: null } } };
    await store.set('meta', m);
  }
  return m;
}
async function getDecisions(store) { return (await store.get('decisions')) || {}; }

const respCache = new Map();
async function loadResponses(store, sid) {
  const listed = await store.list(`resp/${sid}/`);
  const keys = listed.map(x => (typeof x === 'string' ? { key: x, etag: null } : x));
  const rows = await pool(keys, 16, async ({ key, etag }) => {
    const c = respCache.get(key);
    if (c && etag && c.etag === etag) return c.v;
    const v = await store.get(key);
    if (v && etag) respCache.set(key, { etag, v });
    return v;
  });
  return rows.filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function compute(keys, decisions, survey, responses) {
  const counted = responses.filter(r => !r.test);
  return processAll({ keys: engineKeys(keys), decisions, responses: counted, questions: survey.questions });
}

function resultsView(keys, processed, survey) {
  return processed.categories.map(c => {
    const kc = keys.categories.find(k => k.id === c.catId);
    const gt = processed.total ? gameTiers(c.answers) : new Map();
    return { catId: c.catId, label: kc?.label || c.catId, question: survey.questions.find(q => q.catId === c.catId)?.text, answers: c.answers.map(a => ({ id: a.id, name: a.name, count: a.count, total: a.total, pct: a.pct, points: a.points, cls: a.cls, gameTier: gt.get(a.id)?.tier ?? null, gameName: gt.get(a.id)?.name ?? null })) };
  });
}

// ---------- validation ----------
function cleanText(s, max) { return String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max); }
function cleanList(a, max = 40) { return (Array.isArray(a) ? a : String(a || '').split(/[\n|]/)).map(x => cleanText(x, 120).trim()).filter(Boolean).slice(0, max); }

// ---------- CSV ----------
const csvCell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const download = (name, type, body) => ({ status: 200, headers: { 'content-type': type, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' }, body });

// =====================================================================
export async function handle(req, ctx) {
  const { store, env } = ctx;
  const p = req.path.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
  const m = req.method;
  try {
    if (!migrated) { await migrate(store); migrated = true; }
    // ----- public -----
    if (p === '/survey' && m === 'GET') {
      const meta = await getMeta(store);
      const s = meta.surveys[meta.current];
      return json(200, { ok: true, surveyId: s.id, status: s.status, questions: s.questions.map((q, i) => ({ n: i + 1, catId: q.catId, text: q.text, note: q.note || '' })) });
    }
    if (p === '/submit' && m === 'POST') return await submit(req, ctx);
    if (p === '/health') return json(200, { ok: true, admin: !!env.ADMIN_PASSWORD });

    // ----- auth -----
    if (p === '/admin/login' && m === 'POST') {
      if (!env.ADMIN_PASSWORD) return fail(503, 'The admin password has not been set on the server yet (ADMIN_PASSWORD).', 'nopass');
      const pw = String(req.body?.password || '');
      const a = crypto.createHash('sha256').update(pw).digest(), b = crypto.createHash('sha256').update(env.ADMIN_PASSWORD).digest();
      if (!crypto.timingSafeEqual(a, b)) { await new Promise(r => setTimeout(r, 700)); return fail(401, 'That password is not right.'); }
      return json(200, { ok: true }, { 'set-cookie': cookie('dc_admin', makeToken(env), 7 * 86400, ctx.secure) });
    }
    if (p === '/admin/logout' && m === 'POST') return json(200, { ok: true }, { 'set-cookie': cookie('dc_admin', '', 0, ctx.secure) });

    if (p.startsWith('/admin/')) {
      if (!isAdmin(req, env)) return fail(401, 'Please sign in.', 'auth');
      if (m === 'POST' && req.headers['x-deepcuts'] !== '1') return fail(403, 'Blocked request.');
      if (p === '/admin/me') return json(200, { ok: true });
      if (p === '/admin/state' && m === 'GET') return await adminState(req, ctx);
      if (p === '/admin/action' && m === 'POST') return await adminAction(req, ctx);
      if (p === '/admin/judge' && m === 'POST') return await adminJudge(req, ctx);
      if (p === '/admin/export' && m === 'GET') return await adminExport(req, ctx);
    }
    return fail(404, 'Not found');
  } catch (e) {
    console.error('[api]', req.method, p, e && e.stack || e);
    return json(500, { ok: false, error: 'Something went wrong on the server. Please try again.', detail: String(e && e.message || e).slice(0, 300) });
  }
}

// ---------- submit ----------
async function submit(req, { store }) {
  const b = req.body || {};
  if (b.website) return json(200, { ok: true, participantId: 'DC-' + hash(b.submissionId || 'x').slice(0, 5).toUpperCase() }); // honeypot
  if (!ID_RE.test(String(b.submissionId || '')) || !ID_RE.test(String(b.deviceToken || ''))) return fail(400, 'Invalid submission.');
  const meta = await getMeta(store);
  const s = meta.surveys[b.surveyId];
  if (!s || b.surveyId !== meta.current) return fail(409, 'This survey has been replaced by a newer version. Please reload the page.', 'stale');
  const rk = `resp/${s.id}/${b.submissionId}`;
  const existing = await store.get(rk);
  if (existing) return json(200, { ok: true, participantId: existing.pid, duplicate: true });
  if (s.status !== 'open') return fail(403, 'The survey is closed. Thank you for your interest!', 'closed');
  const dk = `dev/${s.id}/${hash(b.deviceToken)}`;
  const prior = await store.get(dk);
  if (prior && prior.submissionId !== b.submissionId) return fail(409, 'It looks like this device has already completed the survey. Thank you!', 'already');
  const answers = {};
  const ids = new Set(s.questions.map(q => q.catId));
  for (const [k, v] of Object.entries(b.answers || {})) if (ids.has(k)) answers[k] = cleanText(v, MAX_ANSWER);
  const pid = 'DC-' + hash(b.submissionId).replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase();
  const ip = req.ip || '';
  const rec = {
    id: b.submissionId, pid, surveyId: s.id, createdAt: now(), answers,
    test: !!b.test, started: cleanText(b.startedAt, 40), ua: cleanText(req.headers['user-agent'], 200),
    net: hash('net:' + ip), dev: hash(b.deviceToken), timings: Array.isArray(b.timings) ? b.timings.slice(0, 20).map(n => Math.max(0, Math.min(999, Number(n) || 0))) : [],
  };
  await store.set(rk, rec);
  await store.set(dk, { submissionId: b.submissionId, at: rec.createdAt });
  return json(200, { ok: true, participantId: pid });
}

// ---------- admin state ----------
async function adminState(req, { store }) {
  const meta = await getMeta(store);
  const sid = req.query.survey && meta.surveys[req.query.survey] ? req.query.survey : meta.current;
  const survey = meta.surveys[sid];
  const [keys, decisions, responses] = await Promise.all([getKeys(store), getDecisions(store), loadResponses(store, sid)]);
  const processed = compute(keys, decisions, survey, responses);
  const frozen = survey.frozen ? await store.get(`frozen/${sid}`) : null;
  // flag possible repeats: same network + same browser string
  const seen = new Map();
  for (const r of responses) { const f = r.net + '|' + r.ua; seen.set(f, (seen.get(f) || 0) + 1); }
  const review = [], audit = [];
  for (const c of processed.categories) for (const e of c.entries) {
    const row = { catId: c.catId, ...e };
    if (e.status === 'review') review.push(row);
    else audit.push(row);
  }
  return json(200, {
    ok: true, surveyId: sid, current: meta.current,
    surveys: Object.values(meta.surveys).map(s => ({ id: s.id, version: s.version, label: s.label, status: s.status, createdAt: s.createdAt, frozen: s.frozen })),
    survey, keys, decisions,
    responses: responses.map(r => ({ id: r.id, pid: r.pid, createdAt: r.createdAt, test: !!r.test, answers: r.answers, repeat: seen.get(r.net + '|' + r.ua) > 1, timings: r.timings })),
    counted: processed.total,
    results: frozen ? frozen.results : resultsView(keys, processed, survey),
    liveResults: frozen ? resultsView(keys, processed, survey) : null,
    frozenAt: frozen ? frozen.at : null,
    review, audit,
  });
}

// ---------- admin actions ----------
async function adminAction(req, { store }) {
  const b = req.body || {};
  const meta = await getMeta(store);
  const keys = await getKeys(store);
  const cat = id => keys.categories.find(c => c.id === id);
  const saveKeys = async () => { keys.version = (keys.version || 1) + 1; keys.updatedAt = now(); await store.set('keys', keys); };
  const cur = meta.surveys[meta.current];

  switch (b.action) {
    case 'decide':
    case 'decideMany': {
      const items = b.action === 'decide' ? [b] : (Array.isArray(b.items) ? b.items.slice(0, 500) : []);
      const d = await getDecisions(store);
      for (const it of items) {
        const c = cat(it.catId); if (!c) continue;
        const k = normKey(it.key); if (!k) continue;
        d[c.id] = d[c.id] || {};
        if (it.t === 'clear') delete d[c.id][k];
        else if (it.t === 'm' && c.answers.some(a => a.id === it.a)) d[c.id][k] = { t: 'm', a: it.a, at: now() };
        else if (it.t === 'x') d[c.id][k] = { t: 'x', at: now() };
        else if (it.t === 'u') d[c.id][k] = { t: 'u', at: now() };
      }
      await store.set('decisions', d);
      return json(200, { ok: true });
    }
    case 'addAnswer': {
      const c = cat(b.catId); if (!c) return fail(400, 'Unknown category');
      const name = cleanText(b.name, 120).trim(); if (!name) return fail(400, 'Enter the answer.');
      if (c.answers.some(a => normKey(a.name) === normKey(name))) return fail(409, 'That answer is already in the key.');
      let id = `${CATEGORY_PREFIX[c.id] || c.id.toUpperCase()}-${slug(name)}`; let n = 2;
      while (c.answers.some(a => a.id === id)) id = `${CATEGORY_PREFIX[c.id]}-${slug(name)}${n++}`;
      c.answers.push({ id, name, aliases: cleanList(b.aliases), misspellings: cleanList(b.misspellings), added: now() });
      await saveKeys();
      if (b.fromKey) { const d = await getDecisions(store); d[c.id] = d[c.id] || {}; d[c.id][normKey(b.fromKey)] = { t: 'm', a: id, at: now() }; await store.set('decisions', d); }
      return json(200, { ok: true, id });
    }
    case 'editAnswer': {
      const c = cat(b.catId); const a = c?.answers.find(x => x.id === b.id); if (!a) return fail(404, 'Answer not found');
      if (b.name != null) { const nm = cleanText(b.name, 120).trim(); if (nm) a.name = nm; }
      if (b.aliases != null) a.aliases = cleanList(b.aliases);
      if (b.misspellings != null) a.misspellings = cleanList(b.misspellings);
      await saveKeys(); return json(200, { ok: true });
    }
    case 'addAlias': {
      const c = cat(b.catId); const a = c?.answers.find(x => x.id === b.id); if (!a) return fail(404, 'Answer not found');
      const t = cleanText(b.alias, 120).trim(); if (!t) return fail(400, 'Empty');
      const list = b.kind === 'misspelling' ? (a.misspellings = a.misspellings || []) : (a.aliases = a.aliases || []);
      if (!list.includes(t)) list.push(t);
      await saveKeys(); return json(200, { ok: true });
    }
    case 'removeAnswer': {
      const c = cat(b.catId); if (!c) return fail(400, 'Unknown category');
      const before = c.answers.length; c.answers = c.answers.filter(a => a.id !== b.id);
      if (c.answers.length === before) return fail(404, 'Answer not found');
      c.ambiguous = (c.ambiguous || []).map(x => ({ ...x, ids: x.ids.filter(i => i !== b.id) })).filter(x => x.ids.length);
      await saveKeys(); return json(200, { ok: true });
    }
    case 'setIncorrectTerms': {
      const c = cat(b.catId); if (!c) return fail(400, 'Unknown category');
      c.incorrect = cleanList(b.terms, 500); await saveKeys(); return json(200, { ok: true });
    }
    case 'deleteResponse':
    case 'deleteResponses': {
      const sid = meta.surveys[b.surveyId] ? b.surveyId : meta.current;
      const ids = (b.action === 'deleteResponse' ? [b.id] : b.ids || []).filter(x => ID_RE.test(String(x))).slice(0, 1000);
      for (const id of ids) {
        const r = await store.get(`resp/${sid}/${id}`);
        await store.del(`resp/${sid}/${id}`);
        if (r?.dev) await store.del(`dev/${sid}/${r.dev}`);
      }
      return json(200, { ok: true, deleted: ids.length });
    }
    case 'markTest': {
      const sid = meta.surveys[b.surveyId] ? b.surveyId : meta.current;
      const r = await store.get(`resp/${sid}/${b.id}`); if (!r) return fail(404, 'Response not found');
      r.test = !!b.test; await store.set(`resp/${sid}/${b.id}`, r); return json(200, { ok: true });
    }
    case 'deleteTests': {
      const rs = await loadResponses(store, meta.current);
      const tests = rs.filter(r => r.test);
      for (const r of tests) { await store.del(`resp/${meta.current}/${r.id}`); await store.del(`dev/${meta.current}/${r.dev}`); }
      return json(200, { ok: true, deleted: tests.length });
    }
    case 'setStatus': {
      if (!['open', 'closed'].includes(b.status)) return fail(400, 'Bad status');
      cur.status = b.status; cur[b.status === 'open' ? 'openedAt' : 'closedAt'] = now();
      await store.set('meta', meta); return json(200, { ok: true });
    }
    case 'freeze': {
      const responses = await loadResponses(store, meta.current);
      const processed = compute(keys, await getDecisions(store), cur, responses);
      const snap = { at: now(), total: processed.total, results: resultsView(keys, processed, cur) };
      await store.set(`frozen/${cur.id}`, snap);
      cur.frozen = snap.at; cur.status = 'closed'; cur.closedAt = cur.closedAt || now();
      await store.set('meta', meta); return json(200, { ok: true });
    }
    case 'unfreeze': {
      cur.frozen = null; await store.del(`frozen/${cur.id}`); await store.set('meta', meta); return json(200, { ok: true });
    }
    case 'reset': {
      if (b.confirm !== 'RESET') return fail(400, 'Type RESET to confirm.');
      const rk = await store.list(`resp/${cur.id}/`), dk = await store.list(`dev/${cur.id}/`);
      for (const x of [...rk, ...dk]) await store.del(typeof x === 'string' ? x : x.key);
      if (!b.keepDecisions) await store.set('decisions', {});
      cur.frozen = null; await store.del(`frozen/${cur.id}`); await store.set('meta', meta);
      return json(200, { ok: true, deleted: rk.length });
    }
    case 'editQuestions': {
      const qs = Array.isArray(b.questions) ? b.questions : [];
      const clean = cur.questions.map(q => { const n = qs.find(x => x.catId === q.catId) || q; return { catId: q.catId, text: cleanText(n.text, 300).trim() || q.text, note: cleanText(n.note, 400).trim() }; });
      if (b.mode === 'minor') { cur.questions = clean; await store.set('meta', meta); return json(200, { ok: true }); }
      // substantive change -> new survey version; previous one is archived with its responses
      if (b.confirm !== 'NEW') return fail(400, 'Type NEW to confirm.');
      return json(200, await newVersion(store, meta, clean, b.label));
    }
    case 'newSurvey': {
      if (b.confirm !== 'NEW') return fail(400, 'Type NEW to confirm.');
      if (!b.keepDecisions) await store.set('decisions', {});
      return json(200, await newVersion(store, meta, cur.questions, b.label));
    }
    default: return fail(400, 'Unknown action');
  }
}

async function newVersion(store, meta, questions, label) {
  const old = meta.surveys[meta.current];
  if (old.status !== 'archived') { old.status = 'archived'; old.archivedAt = now(); }
  const v = Math.max(...Object.values(meta.surveys).map(s => s.version)) + 1;
  const id = 'v' + v;
  meta.surveys[id] = { id, version: v, label: cleanText(label, 60).trim() || `Survey ${v}`, createdAt: now(), status: 'closed', questions, frozen: null };
  meta.current = id;
  await store.set('meta', meta);
  return { ok: true, surveyId: id };
}

// ---------- host judging ----------
async function adminJudge(req, { store }) {
  const b = req.body || {};
  const meta = await getMeta(store);
  const keys = await getKeys(store);
  const c = keys.categories.find(x => x.id === b.catId); if (!c) return fail(400, 'Unknown category');
  const r = judge(engineCat(c), cleanText(b.text, 200), await getDecisions(store));
  const name = id => c.answers.find(a => a.id === id)?.name;
  return json(200, { ok: true, kind: r.kind, answerId: r.answerId || null, name: r.answerId ? name(r.answerId) : null, candidates: (r.candidates || []).map(id => ({ id, name: name(id) })), confidence: r.confidence, reason: r.reason });
}

// ---------- exports ----------
async function adminExport(req, { store }) {
  const meta = await getMeta(store);
  const sid = meta.surveys[req.query.survey] ? req.query.survey : meta.current;
  const survey = meta.surveys[sid];
  const [keys, decisions, responses] = await Promise.all([getKeys(store), getDecisions(store), loadResponses(store, sid)]);
  const frozen = survey.frozen ? await store.get(`frozen/${sid}`) : null;
  const results = frozen ? frozen.results : resultsView(keys, compute(keys, decisions, survey, responses), survey);
  const stamp = new Date().toISOString().slice(0, 10);
  const t = req.query.type;
  if (t === 'results' || t === 'gamekey') {
    const rows = [t === 'results' ? ['Category', 'Answer ID', 'Answer', 'Responses', 'Participants', 'Popularity %', 'Points', 'Classification'] : ['Round', 'Category', 'Question', 'Answer', 'Points', 'Popularity %', 'Classification', 'Accepted alternate names']];
    results.forEach((c, i) => {
      const kc = keys.categories.find(k => k.id === c.catId);
      const sorted = t === 'gamekey' ? [...c.answers].sort((a, b) => (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name)) : c.answers;
      for (const a of sorted) {
        const pct = a.pct == null ? '' : a.pct.toFixed(1);
        if (t === 'results') rows.push([c.label, a.id, a.name, a.count, a.total, pct, a.points ?? '', a.cls]);
        else rows.push([i + 1, c.label, c.question, a.name, a.points ?? '', pct, a.cls, (kc?.answers.find(x => x.id === a.id)?.aliases || []).join('; ')]);
      }
    });
    return download(`deep-cuts-${t === 'results' ? 'results' : 'game-answer-key'}-${sid}-${stamp}.csv`, 'text/csv; charset=utf-8', '﻿' + csv(rows));
  }
  if (t === 'video') {
    // Game tiers: Obvious (1) ... Deep Cut (5), ranked within each category
    const rows = [['Round', 'Category', 'Question', 'Points', 'Tier', 'Answer', 'Popularity %', 'People who said it', 'Participants']];
    results.forEach((c, i) => {
      const gt = c.answers.some(a => a.gameTier != null) ? null : gameTiers(c.answers);
      const tierOf = a => a.gameTier ?? gt?.get(a.id)?.tier ?? '';
      const nameOf = a => a.gameName ?? gt?.get(a.id)?.name ?? '';
      const sorted = [...c.answers].sort((a, b) => (tierOf(a) || 99) - (tierOf(b) || 99) || b.count - a.count || a.name.localeCompare(b.name));
      for (const a of sorted) rows.push([i + 1, c.label, c.question, a.total ? tierOf(a) : '', a.total ? nameOf(a) : '', a.name, a.pct == null ? '' : a.pct.toFixed(1), a.count, a.total]);
    });
    return download(`deep-cuts-video-rounds-${sid}-${stamp}.csv`, 'text/csv; charset=utf-8', '\ufeff' + csv(rows));
  }
  if (t === 'responses') {
    const rows = [['Participant', 'Submitted', 'Test', ...survey.questions.map(q => keys.categories.find(c => c.id === q.catId)?.label || q.catId)]];
    for (const r of responses) rows.push([r.pid, r.createdAt, r.test ? 'yes' : '', ...survey.questions.map(q => r.answers[q.catId] || '')]);
    return download(`deep-cuts-responses-${sid}-${stamp}.csv`, 'text/csv; charset=utf-8', '﻿' + csv(rows));
  }
  if (t === 'backup') {
    const all = {};
    for (const s of Object.keys(meta.surveys)) all[s] = await loadResponses(store, s);
    const frozenAll = {};
    for (const s of Object.values(meta.surveys)) if (s.frozen) frozenAll[s.id] = await store.get(`frozen/${s.id}`);
    return download(`deep-cuts-backup-${stamp}.json`, 'application/json', JSON.stringify({ exportedAt: now(), meta, keys, decisions, responses: all, frozen: frozenAll }, null, 1));
  }
  return fail(400, 'Unknown export');
}
