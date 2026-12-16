// DEEP CUTS — normalization, answer splitting, matching and scoring.
// Pure functions: no storage, no network. Used by the API (server side only).

const WORD_NUM = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', ii: '2', iii: '3', iv: '4' };
const DROP = new Set(['the', 'a', 'an', 'vol', 'volume', 'movie', 'film', 'pt']);
const SWAP = { saint: 'st', junior: 'jr', mount: 'mt', ave: 'avenue', av: 'avenue', rr: 'railroad', co: 'company', jnr: 'jr' };

/** Words of a phrase after case, accent, punctuation and spelling-variant normalization. */
export function words(s) {
  let t = String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  t = t.replace(/[’‘`´]/g, "'").replace(/&/g, ' and ').replace(/\+/g, ' and ');
  t = t.replace(/'s\b/g, 's').replace(/'/g, '');           // bug's -> bugs
  t = t.replace(/(\d)(st|nd|rd|th)\b/g, '$1');                // 4th -> 4
  t = t.replace(/[^a-z0-9]+/g, ' ').trim();
  if (!t) return [];
  const out = [];
  for (let w of t.split(' ')) {
    if (WORD_NUM[w]) w = WORD_NUM[w];
    if (SWAP[w]) w = SWAP[w];
    if (DROP.has(w)) continue;
    out.push(w);
  }
  return out;
}
/** Compact comparison key: normalized words with spaces removed ("Monsters, Inc." -> "monstersinc"). */
export function key(s) { return words(s).join(''); }
function digits(k) { return (k.match(/\d+/g) || []).join(','); }

/** Optimal-string-alignment distance (Damerau-Levenshtein with adjacent transpositions), capped. */
export function osa(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (a === b) return 0;
  let p2 = new Array(lb + 1), p1 = new Array(lb + 1), cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) p1[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i; let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let v = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + (ca === cb ? 0 : 1));
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) v = Math.min(v, p2[j - 2] + 1);
      cur[j] = v; if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [p2, p1, cur] = [p1, cur, p2];
  }
  return p1[lb];
}

/** Edits allowed for an automatic match, by key length. Short keys (abbreviations) must be exact. */
export function autoEdits(len) { return len <= 4 ? 0 : len <= 7 ? 1 : len <= 13 ? 2 : 3; }

/**
 * Build a lookup index for one category.
 * cat: { id, answers:[{id,name,aliases[]}], ambiguous:[{term, ids[]}], incorrect:[term] }
 */
export function buildIndex(cat) {
  const exact = new Map();        // key -> Set(answerId)
  const entries = [];             // {k, d, ids:Set, incorrect?}
  const commaKeys = new Set();    // keys of answers whose text contains a comma (for splitting)
  const byId = new Map();
  const add = (text, id) => {
    const k = key(text); if (!k) return;
    if (!exact.has(k)) exact.set(k, new Set());
    exact.get(k).add(id);
    if (String(text).includes(',')) commaKeys.add(k);
  };
  for (const a of cat.answers) {
    byId.set(a.id, a);
    add(a.name, a.id);
    for (const al of a.aliases || []) add(al, a.id);
  }
  for (const amb of cat.ambiguous || []) for (const id of amb.ids) if (byId.has(id)) add(amb.term, id);
  const amb1 = new Set((cat.ambiguous || []).filter(a => a.ids.length === 1).map(a => key(a.term)));
  const incorrect = new Set();
  for (const t of cat.incorrect || []) { const k = key(t); if (k && !exact.has(k)) incorrect.add(k); if (k && String(t).includes(',')) commaKeys.add(k); }
  for (const [k, ids] of exact) entries.push({ k, d: digits(k), ids });
  for (const k of incorrect) entries.push({ k, d: digits(k), ids: null });
  let maxCommaParts = 1;
  for (const t of cat.incorrect || []) maxCommaParts = Math.max(maxCommaParts, String(t).split(',').length);
  for (const a of cat.answers) for (const t of [a.name, ...(a.aliases || [])]) maxCommaParts = Math.max(maxCommaParts, String(t).split(',').length);
  return { cat, exact, entries, incorrect, commaKeys, byId, amb1, maxCommaParts };
}

/**
 * Split one participant's raw text for a category into individual answers.
 * Separators: new lines, semicolons, commas, bullets. Known answers that contain commas
 * ("Monsters, Inc.", "Chicken, Egg & Cheese Biscuit") are recognized before splitting on commas.
 */
export function splitAnswers(raw, idx) {
  const out = [];
  // Every separator (new line, comma, semicolon, bullet) splits; known answers that contain a comma
  // ("Monsters, Inc.") are rejoined afterwards, even when the survey's Add box put the parts on separate lines.
  const parts = String(raw ?? '').replace(/\r/g, '').split(/[\n;|•·,]+/).map(x => x.replace(/^\s*(?:\d{1,2}[.)]|[-*–—>])\s+/, '').trim());
  let i = 0;
  while (i < parts.length) {
    if (!parts[i]) { i++; continue; }
    let taken = 1;
    const maxK = Math.min(parts.length - i, Math.max(2, idx ? idx.maxCommaParts : 1) + 1);
    const joined = k => { const sl = parts.slice(i, i + k); return sl.some(x => !x) ? '' : key(sl.join(',')); };
    if (idx) {
      // exact known comma-titles first (longest wins), then close misspellings (shortest wins)
      for (let k = maxK; k >= 2 && taken === 1; k--) { const jk = joined(k); if (jk && idx.commaKeys.has(jk) && (idx.exact.has(jk) || idx.incorrect.has(jk))) taken = k; }
      for (let k = 2; k <= maxK && taken === 1; k++) { const jk = joined(k); if (jk && nearComma(jk, idx)) taken = k; }
    }
    const piece = parts.slice(i, i + taken).join(', ').trim();
    if (key(piece)) out.push(piece);
    i += taken;
  }
  return (idx && idx.cat.stripQty ? out.map(stripQty).filter(x => key(x)) : out).slice(0, 150);
}
/** Drop sizes and counts: "8 count grilled nuggets" -> "grilled nuggets", "Large waffle fries" -> "waffle fries". */
export function stripQty(t) {
  return String(t).replace(/\b\d+\s*(?:ct|count|cnt|cout|pc|pcs|piece|pieces|pack)?\b\.?/gi, ' ')
    .replace(/\b(?:small|medium|med|large|lg|sm|regular|kids?|gallon|half gallon|tray|order of|an order of)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim() || t;
}
function nearComma(jk, idx) {
  for (const ck of idx.commaKeys) { if (osa(jk, ck, autoEdits(ck.length)) <= autoEdits(ck.length) && digits(jk) === digits(ck)) return true; }
  return false;
}

/**
 * Match one normalized answer against a category.
 * Returns { kind, answerId?, candidates?, confidence, reason }
 *   kind: 'match' (auto-accepted) | 'incorrect' (auto-rejected) | 'review'
 */
export function matchKey(k, idx) {
  if (!k) return { kind: 'incorrect', confidence: 1, reason: 'empty' };
  const hit = idx.exact.get(k);
  if (hit) {
    const ids = [...hit];
    if (ids.length === 1 && !idx.amb1.has(k)) return { kind: 'match', answerId: ids[0], confidence: 1, reason: 'exact' };
    return { kind: 'review', candidates: ids, confidence: ids.length === 1 ? 0.7 : 0.5, reason: ids.length === 1 ? 'needs a look' : 'ambiguous' };
  }
  if (idx.incorrect.has(k)) return { kind: 'incorrect', confidence: 1, reason: 'known incorrect' };

  // Fuzzy: best distance per answer (and to known-incorrect terms), with a sequel/number guard.
  const allowed = autoEdits(k.length);
  const look = allowed + 2;
  const d0 = digits(k);
  const best = new Map(); let bestWrong = 99;
  for (const e of idx.entries) {
    if (e.d !== d0) continue;                      // "Cars 4" never matches "Cars 3"
    const lim = Math.min(look, Math.max(autoEdits(e.k.length), 1) + 2);
    const d = osa(k, e.k, lim);
    if (d > lim) continue;
    if (!e.ids) { bestWrong = Math.min(bestWrong, d); continue; }
    for (const id of e.ids) if (!best.has(id) || best.get(id).d > d) best.set(id, { d, k: e.k, multi: e.ids.size > 1 });
  }
  const ranked = [...best.entries()].sort((a, b) => a[1].d - b[1].d);
  const top = ranked[0];
  const conf = d => Math.max(0, Math.round((1 - d / Math.max(k.length, 4)) * 100) / 100);
  if (top) {
    const [id, t] = top;
    const tied = ranked.filter(r => r[1].d <= t.d).map(r => r[0]);
    const margin = t.d <= 1 ? 1 : 2;   // how much worse the runner-up must be
    const close = ranked.filter(r => r[1].d < t.d + margin).map(r => r[0]);
    const withinAuto = t.d <= Math.min(allowed, autoEdits(t.k.length));
    if (bestWrong < t.d) return { kind: 'incorrect', confidence: conf(bestWrong), reason: 'close to a known incorrect answer' };
    if (withinAuto && tied.length === 1 && close.length === 1 && !t.multi && bestWrong > t.d)
      return { kind: 'match', answerId: id, confidence: conf(t.d), reason: 'spelling' };
    return { kind: 'review', candidates: (tied.length > 1 ? tied : close).slice(0, 5), confidence: Math.min(conf(t.d), 0.79), reason: tied.length > 1 || t.multi ? 'ambiguous' : 'possible misspelling' };
  }
  if (bestWrong <= autoEdits(k.length)) return { kind: 'incorrect', confidence: conf(bestWrong), reason: 'close to a known incorrect answer' };
  // Weak hint for the reviewer: substring overlap with one to three answers.
  return { kind: 'review', candidates: hint(k, idx), confidence: 0, reason: 'unrecognized' };
}
function hint(k, idx) {
  if (k.length < 3) return [];
  const ids = new Set();
  for (const e of idx.entries) if (e.ids && (e.k.includes(k) || (e.k.length >= 4 && k.includes(e.k)))) for (const id of e.ids) ids.add(id);
  return ids.size >= 1 && ids.size <= 3 ? [...ids] : [];
}

/**
 * Break a run-together answer ("Alabama Alaska Arizona") into known answers.
 * Used only when the whole piece is not itself recognized. Returns null when
 * fewer than two known answers can be found in it.
 */
export function segmentPiece(piece, idx, look) {
  const ws = String(piece).trim().split(/\s+/).filter(Boolean);
  if (ws.length < 2 || ws.length > 40) return null;
  // cost of a segment: unknown words are expensive, spelling-corrected matches a little, exact ones almost nothing
  const cost = (i, j) => {
    const k = key(ws.slice(i, j).join(' ')); if (!k) return null;
    const r = look(k);
    if (r.kind === 'match') return r.reason === 'exact' || r.reason === 'approved' ? 0.01 : 1;
    if (r.kind === 'incorrect' && r.reason !== 'empty') return r.reason === 'known incorrect' ? 0.01 : 1;
    return null;
  };
  const best = [{ c: 0 }];
  for (let j = 1; j <= ws.length; j++) {
    let b = { c: best[j - 1].c + 10, prev: j - 1, known: false };
    for (let i = Math.max(0, j - 7); i < j; i++) {
      const sc = cost(i, j); if (sc == null) continue;
      if (best[i].c + sc < b.c) b = { c: best[i].c + sc, prev: i, known: true };
    }
    best[j] = b;
  }
  const parts = [];
  for (let j = ws.length; j > 0; j = best[j].prev) parts.unshift({ text: ws.slice(best[j].prev, j).join(' '), known: best[j].known });
  // merge neighbouring unknown words into one leftover piece
  const out = [];
  for (const p of parts) { const last = out[out.length - 1]; if (!p.known && last && !last.known) last.text += ' ' + p.text; else out.push({ ...p }); }
  const nKnown = out.filter(p => p.known).length;
  return nKnown >= 2 ? out.map(p => p.text) : null;
}

export const GAME_TIERS = ['Obvious', 'Popular', 'Clever', 'Obscure', 'Deep Cut'];
/**
 * Game tiers: rank a category's answers by how many people named them and split them into five
 * roughly equal groups (1 = Obvious ... 5 = Deep Cut). Answers with the same count always share a tier.
 * Returns Map(answerId -> { tier: 1..5, name }).
 */
export function gameTiers(answers) {
  const s = [...answers].sort((a, b) => b.count - a.count);
  const n = s.length, out = new Map();
  let i = 0;
  while (i < n) {
    let j = i; while (j < n && s[j].count === s[i].count) j++;
    // most-named group is always Obvious, least-named group is always Deep Cut
    const t = i === 0 && n > 1 ? 1 : j === n && n > 1 ? 5 : Math.min(5, Math.floor(((i + j - 1) / 2) / n * 5) + 1);
    for (let k = i; k < j; k++) out.set(s[k].id, { tier: t, name: GAME_TIERS[t - 1] });
    i = j;
  }
  return out;
}

/** Map points from a popularity fraction. */
export function points(count, total) {
  if (!total) return { pct: null, points: null, cls: 'Awaiting responses' };
  const pct = (count / total) * 100;
  if (pct > 80) return { pct, points: 1, cls: 'Very Common' };
  if (pct > 60) return { pct, points: 2, cls: 'Common' };
  if (pct > 40) return { pct, points: 3, cls: 'Uncommon' };
  if (pct > 20) return { pct, points: 4, cls: 'Rare' };
  return { pct, points: 5, cls: 'Very Rare' };
}

/**
 * Process all responses for a survey.
 * keys: { categories:[cat] }, decisions: { [catId]: { [key]: {t:'m',a} | {t:'x'} | {t:'u'} } }
 * responses: [{ id, answers:{ [catId]: rawText } }]
 * Returns per-category results, review queue and auto-match audit trail.
 */
export function processAll({ keys, decisions = {}, responses, questions }) {
  const N = responses.length;
  const cats = questions ? questions.map(q => keys.categories.find(c => c.id === q.catId)).filter(Boolean) : keys.categories;
  const out = [];
  for (const cat of cats) {
    const idx = buildIndex(cat);
    const dec = decisions[cat.id] || {};
    const cache = new Map();
    const counts = new Map(cat.answers.map(a => [a.id, new Set()]));
    const groups = new Map(); // key -> {key, samples:Map(text->n), people:Set, result}
    for (const r of responses) {
      const raw = r.answers?.[cat.id] || '';
      const seen = new Set();
      const look = k => { let r = cache.get(k); if (!r) { r = matchKey(k, idx); cache.set(k, r); } return r; };
      const pieces = [];
      for (const piece of splitAnswers(raw, idx)) {
        const pk = key(piece);
        if (dec[pk] || look(pk).kind !== 'review') { pieces.push(piece); continue; }
        const seg = segmentPiece(piece, idx, look);
        if (seg) pieces.push(...seg); else pieces.push(piece);
      }
      for (const piece of pieces) {
        const k = key(piece);
        if (!k || seen.has(k)) continue; seen.add(k);
        let res = cache.get(k);
        if (!res) { res = matchKey(k, idx); cache.set(k, res); }
        const d = dec[k];
        let final = res, source = 'auto';
        if (d) {
          source = 'decision';
          if (d.t === 'm' && counts.has(d.a)) final = { kind: 'match', answerId: d.a, confidence: 1, reason: 'approved' };
          else if (d.t === 'x') final = { kind: 'incorrect', confidence: 1, reason: 'rejected' };
          else final = { ...res, kind: res.kind === 'match' ? 'match' : 'review', reason: d.t === 'u' ? 'left unresolved' : res.reason };
        }
        if (final.kind === 'match') counts.get(final.answerId).add(r.id);
        let g = groups.get(k);
        if (!g) { g = { key: k, samples: new Map(), people: new Set(), auto: res, final, source, decision: d || null }; groups.set(k, g); }
        g.samples.set(piece.trim(), (g.samples.get(piece.trim()) || 0) + 1);
        g.people.add(r.id);
      }
    }
    const answers = cat.answers.map(a => {
      const c = counts.get(a.id).size;
      return { id: a.id, name: a.name, count: c, total: N, ...points(c, N) };
    });
    const entries = [...groups.values()].map(g => ({
      key: g.key,
      text: [...g.samples.entries()].sort((a, b) => b[1] - a[1])[0][0],
      variants: [...g.samples.keys()].slice(0, 6),
      people: g.people.size,
      status: g.final.kind,                 // match | incorrect | review
      answerId: g.final.answerId || null,
      candidates: g.auto.candidates || (g.auto.answerId ? [g.auto.answerId] : []),
      confidence: g.auto.confidence,
      reason: g.final.reason,
      source: g.source,
      decision: g.decision ? g.decision.t : null,
    })).sort((a, b) => b.people - a.people || a.text.localeCompare(b.text));
    out.push({ catId: cat.id, answers, entries });
  }
  return { total: N, categories: out };
}

/** Judge a single answer live (host mode). */
export function judge(cat, text, decisions = {}) {
  const idx = buildIndex(cat);
  const k = key(text);
  const d = (decisions[cat.id] || {})[k];
  if (d?.t === 'm' && idx.byId.has(d.a)) return { kind: 'match', answerId: d.a, confidence: 1, reason: 'approved' };
  if (d?.t === 'x') return { kind: 'incorrect', confidence: 1, reason: 'rejected' };
  return matchKey(k, idx);
}
