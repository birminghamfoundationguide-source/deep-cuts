import assert from 'node:assert/strict';
import { handle } from '../lib/api.mjs';
import { memoryStore } from '../lib/store.mjs';

const store = memoryStore();
const env = { ADMIN_PASSWORD: 'correct horse' };
let jar = '';
async function call(method, path, body, extraHeaders = {}) {
  const [p, q] = path.split('?');
  const r = await handle({ method, path: p, query: Object.fromEntries(new URLSearchParams(q || '')), body, headers: { cookie: jar, 'x-deepcuts': '1', ...extraHeaders }, ip: '1.2.3.4' }, { store, env, secure: true });
  const sc = r.headers['set-cookie']; if (sc) jar = sc.split(';')[0];
  return { status: r.status, data: r.headers['content-type'].includes('json') ? JSON.parse(r.body) : r.body, headers: r.headers };
}
const id = n => ('sub' + n).padEnd(24, 'x');
const dev = n => ('dev' + n).padEnd(24, 'y');

// Public survey: no auth, no answer keys
const s = await call('GET', '/api/survey');
assert.equal(s.status, 200); assert.equal(s.data.questions.length, 11);
assert.ok(!JSON.stringify(s.data).includes('Ratatouille'), 'answer key must not leak');
assert.equal(s.data.questions[5].catId, 'chickfila'); assert.ok(s.data.questions[5].note.includes('Milkshake'));

// Admin endpoints locked
assert.equal((await call('GET', '/api/admin/state')).status, 401);
assert.equal((await call('POST', '/api/admin/login', { password: 'nope' })).status, 401);
assert.equal((await call('GET', '/api/admin/state')).status, 401);
// forged cookie
jar = 'dc_admin=9999999999999.abc'; assert.equal((await call('GET', '/api/admin/state')).status, 401); jar = '';

// Submissions
const sid = s.data.surveyId;
const submit = (n, answers, extra = {}) => call('POST', '/api/submit', { surveyId: sid, submissionId: id(n), deviceToken: dev(n), answers, ...extra });
let r = await submit(1, { pixar: 'Toy Story, Monsters, Inc., Finding Nemo, Cars 4', presidents: 'Bush, Lincoln, Barak Obama', states_a: 'Californa, Arkansas' });
assert.equal(r.status, 200); assert.match(r.data.participantId, /^DC-/);
// same submission retried (network retry) -> idempotent
const again = await submit(1, { pixar: 'different' }); assert.equal(again.data.duplicate, true); assert.equal(again.data.participantId, r.data.participantId);
// same device, new submission -> blocked
const repeat = await call('POST', '/api/submit', { surveyId: sid, submissionId: id(99), deviceToken: dev(1), answers: {} }); assert.equal(repeat.status, 409); assert.equal(repeat.data.code, 'already');
await submit(2, { pixar: 'Toy Story; Ratatouie', presidents: 'Lincoln' });
await submit(3, { pixar: 'toy story', presidents: '<script>alert(1)</script>' });
await submit(4, { pixar: 'Up' }, { test: true });
// bad input
assert.equal((await call('POST', '/api/submit', { surveyId: sid, submissionId: 'short', deviceToken: dev(5), answers: {} })).status, 400);
assert.equal((await call('POST', '/api/submit', { surveyId: 'v9', submissionId: id(6), deviceToken: dev(6), answers: {} })).status, 409);

// Admin
assert.equal((await call('POST', '/api/admin/login', { password: 'correct horse' })).status, 200);
assert.ok(jar.startsWith('dc_admin='));
// POST without the custom header is refused (CSRF guard)
assert.equal((await call('POST', '/api/admin/action', { action: 'setStatus', status: 'closed' }, { 'x-deepcuts': '' })).status, 403);
let st = (await call('GET', '/api/admin/state')).data;
assert.equal(st.responses.length, 4); assert.equal(st.counted, 3, 'test submission excluded from results');
const px = st.results.find(c => c.catId === 'pixar');
const ans = n => px.answers.find(a => a.name === n);
assert.equal(ans('Toy Story').count, 3); assert.equal(ans('Toy Story').points, 1);
assert.equal(ans('Monsters, Inc.').count, 1); assert.equal(ans('Monsters, Inc.').points, 4);
assert.equal(ans('Ratatouille').count, 1); assert.equal(ans('Soul').points, 10); assert.equal(ans('Soul').cls, 'DEEP CUT');
const rv = st.review.map(x => x.catId + ':' + x.text);
assert.ok(rv.includes('pixar:Cars 4')); assert.ok(rv.includes('presidents:Bush'));
assert.ok(!rv.some(x => x.includes('Californa')), 'obvious misspelling auto-matched');
assert.ok(st.audit.some(x => x.text === 'Arkansas' && x.status === 'incorrect'));

// Approve Bush -> George W. Bush; recalculation is immediate and remembered
const bushId = st.keys.categories.find(c => c.id === 'presidents').answers.find(a => a.name === 'George W. Bush').id;
await call('POST', '/api/admin/action', { action: 'decide', catId: 'presidents', key: 'Bush', t: 'm', a: bushId });
await call('POST', '/api/admin/action', { action: 'decide', catId: 'pixar', key: 'Cars 4', t: 'x' });
st = (await call('GET', '/api/admin/state')).data;
assert.equal(st.results.find(c => c.catId === 'presidents').answers.find(a => a.id === bushId).count, 1);
assert.ok(!st.review.some(x => x.text === 'Cars 4'), 'rejected answer does not reappear');
await submit(7, { presidents: 'bush', pixar: 'cars 4' });
st = (await call('GET', '/api/admin/state')).data;
assert.equal(st.results.find(c => c.catId === 'presidents').answers.find(a => a.id === bushId).count, 2, 'decision applied to future submissions');
assert.ok(!st.review.some(x => x.catId === 'pixar' && x.text.toLowerCase() === 'cars 4'));

// Add a brand-new answer from review
const add = await call('POST', '/api/admin/action', { action: 'addAnswer', catId: 'holidays', name: 'Ramadan', fromKey: 'ramadan' });
assert.equal(add.status, 200);
st = (await call('GET', '/api/admin/state')).data;
assert.equal(st.keys.categories.find(c => c.id === 'holidays').answers.length, 46);

// Export
const csvR = await call('GET', '/api/admin/export?type=results');
assert.ok(csvR.data.includes('Toy Story')); assert.match(csvR.headers['content-disposition'], /attachment/);
const gk = await call('GET', '/api/admin/export?type=gamekey'); assert.ok(gk.data.startsWith('﻿Round'));
const rcsv = await call('GET', '/api/admin/export?type=responses'); assert.ok(rcsv.data.includes("<script>"), 'raw preserved');
const bk = await call('GET', '/api/admin/export?type=backup'); assert.ok(bk.data.keys.categories.length === 11 && bk.headers["content-disposition"].includes("backup"));

// Delete test submissions
await call('POST', '/api/admin/action', { action: 'deleteTests' });
st = (await call('GET', '/api/admin/state')).data; assert.equal(st.responses.length, 4);

// Freeze -> new submissions blocked, scores stay fixed
await call('POST', '/api/admin/action', { action: 'freeze' });
r = await submit(8, { pixar: 'Soul' }); assert.equal(r.status, 403);
await call('POST', '/api/admin/action', { action: 'decide', catId: 'pixar', key: 'Cars 4', t: 'clear' });
st = (await call('GET', '/api/admin/state')).data; assert.ok(st.frozenAt); assert.equal(st.results.find(c => c.catId === 'pixar').answers.find(a => a.name === 'Toy Story').count, 3);

// Judge (host mode)
const j = await call('POST', '/api/admin/judge', { catId: 'pixar', text: 'ratatooie' }); assert.equal(j.data.name, 'Ratatouille');

// Versioning: substantive change creates a new version, old responses kept separately
await call('POST', '/api/admin/action', { action: 'unfreeze' });
const nv = await call('POST', '/api/admin/action', { action: 'editQuestions', mode: 'new', confirm: 'NEW', questions: [{ catId: 'pixar', text: 'Name Pixar movies released before 2010.' }] });
assert.equal(nv.data.surveyId, 'v2');
const s2 = await call('GET', '/api/survey'); assert.equal(s2.data.surveyId, 'v2'); assert.equal(s2.data.status, 'closed');
r = await call('POST', '/api/submit', { surveyId: 'v1', submissionId: id(9), deviceToken: dev(9), answers: {} }); assert.equal(r.status, 409);
st = (await call('GET', '/api/admin/state?survey=v1')).data; assert.equal(st.responses.length, 4);
st = (await call('GET', '/api/admin/state')).data; assert.equal(st.responses.length, 0); assert.equal(st.results[0].answers[0].points, null, 'no points before any participant');

// Reset requires confirmation
assert.equal((await call('POST', '/api/admin/action', { action: 'reset' })).status, 400);
// Logout
await call('POST', '/api/admin/logout'); assert.equal((await call('GET', '/api/admin/state')).status, 401);
console.log('API tests passed');
