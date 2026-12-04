'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { createApp, blockOf } = require('../server/server.js');

const ADMIN = 'nsingh1_be23@thapar.edu';
function png(n = 3000) { const b = Buffer.alloc(n, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; }
async function boot(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-')), app = createApp(Object.assign({ dataDir: dir, clientId: 'cid', verifyGoogle: async t => { if (!t.startsWith('good:')) throw new Error('bad'); return { email: t.slice(5), name: 'N ' + t.slice(5) }; }, authLimit: 1000 }, opts));
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (method, p, { jar, body, raw, headers = {}, csrf = true } = {}) => {
    const h = Object.assign({}, headers); if (jar && jar.c) h.cookie = jar.c; if (csrf && method !== 'GET') h['x-twinergy'] = '1';
    let data; if (raw) data = raw; else if (body !== undefined && method !== 'GET') { h['content-type'] = 'application/json'; data = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers: h, body: data }), sc = r.headers.get('set-cookie'); if (jar && sc) jar.c = sc.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString()); } catch (e) { /* not json */ }
    return { s: r.status, j, h: r.headers, buf, sc };
  };
  const as = async email => { const jar = {}; const r = await call('POST', '/api/auth/google', { jar, body: { token: 'good:' + email } }); assert.equal(r.s, 200); return jar; };
  const student = async (email, room) => { if (room) app.roster.set(email, { name: 'Test ' + email.split('@')[0], room, hash: '' }); else app.cfg.admins.push(email); const jar = await as(email); const rr = await call('POST', '/api/role', { jar, body: { role: 'student' } }); assert.equal(rr.s, 200); return jar; };   // with a room: an allocated student; without: an administrator-capable account that picks its own room
  const rostered = (email, room = '755') => { app.roster.set(email, { name: 'Test', room, hash: '' }); return email; };
  const admin = async () => { const jar = await as(ADMIN); const r = await call('POST', '/api/role', { jar, body: { role: 'admin' } }); assert.equal(r.s, 200); return jar; };
  return { app, call, as, student, rostered, admin, base, dir, close: () => new Promise(r => app.server.close(r)) };
}
const results = (days = ['2026-05-01', '2026-05-02']) => ({ hostel: 'Agira Hall', gran: 'day', rate: 10, baselineDay: 28, from: days[0], to: days[1], demo: false,
  blocks: [1, 2, 3, 4, 5, 6, 7, 8].flatMap(f => [1, 2, 3, 4, 5, 6, 7, 8].map(b => ({ f, b, days: days.map((d, i) => [d, 100 + f * 10 + b, 5 + b + i, 80]) }))) });


test('static files: no traversal, no server code, no data, no dotfiles', async () => {
  const t = await boot();
  try {
    const bad = ['/../server/server.js', '/%2e%2e/server/server.js', '/..%2fserver%2fserver.js', '/js/../../server/server.js', '/server/server.js', '/tests/server.test.js', '/db.json', '/data/db.json', '/.git/config', '/.env', '/package.json', '/js/%00.js', '/%5c..%5cserver%5cserver.js', '//etc/passwd', '/relay/server.js', '/python/beos_pipeline.py'];
    for (const p of bad) { const r = await t.call('GET', p); assert.ok([400, 403, 404].includes(r.s) || (r.s === 200 && /<html/i.test(r.buf.toString().slice(0, 300)) && !/createApp/.test(r.buf.toString())), p + ' -> ' + r.s); assert.ok(!/createApp|DEFAULT_ADMINS|tw_sid/.test(r.buf.toString().slice(0, 100000)), 'leaks server code at ' + p); }
    const ok = await t.call('GET', '/'); assert.equal(ok.s, 200); assert.ok(ok.h.get('content-security-policy'));
    assert.ok(!ok.h.get('access-control-allow-origin'), 'no CORS'); assert.ok(!/express|node/i.test(ok.h.get('x-powered-by') || ''), 'no tech banner');
  } finally { await t.close(); }
});

test('authorization: forged cookies, role tampering, mass assignment, BOLA', async () => {
  const t = await boot();
  try {
    for (const c of ['tw_sid=' + 'a'.repeat(43), 'tw_sid=admin', 'tw_sid=../../x', 'tw_sid=' + 'b'.repeat(5000), 'tw_sid=%00', 'tw_sid=a; tw_sid=b']) { const r = await t.call('GET', '/api/me', { headers: { cookie: c } }); assert.equal(r.s, 401, c.slice(0, 20)); }
    const s = await t.student('victim@thapar.edu', '755');
    // role tampering by a student
    for (const body of [{ role: 'admin' }, { role: 'ADMIN' }, { role: ['admin'] }, { role: { $ne: 1 } }, { role: 'guard' }, { role: 'student', allowedRole: 'admin' }, { role: 'student', email: ADMIN }]) { const r = await t.call('POST', '/api/role', { jar: s, body }); const me = await t.call('GET', '/api/me', { jar: s }); assert.equal(me.j.user.allowedRole, 'student', JSON.stringify(body)); assert.notEqual(me.j.user.role, 'admin'); if (body.role === 'admin' || body.role === 'guard') assert.ok(r.s >= 400, JSON.stringify(body)); }
    for (const p of ['/api/admin/publish', '/api/admin/issues', '/api/admin/floormap', '/api/admin/floormap/status']) { const r = await t.call(p.endsWith('publish') ? 'POST' : 'GET', p, { jar: s, body: {} }); assert.ok([401, 403].includes(r.s), p + ' ' + r.s); }
    // BOLA: another student cannot see this block by guessing params, headers or ids
    const adm = await t.admin(); const pr = await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: results() } }); assert.equal(pr.s, 200, JSON.stringify(pr.j));
    const other = await t.student('other@thapar.edu', '101');
    for (const q of ['?room=755', '?block=F7B7', '?floor=7&block=7', '?email=victim@thapar.edu', '?f=7&b=7']) { const r = await t.call('GET', '/api/student/block' + q, { jar: other }); assert.equal(r.s, 200); assert.equal(r.j.block.floor, 1, q); assert.equal(r.j.block.index, 1, q); }
    const r = await t.call('GET', '/api/student/block', { jar: other, headers: { 'x-room': '755', 'x-forwarded-for': '1.2.3.4', 'x-original-url': '/api/admin/floormap' } }); assert.equal(r.j.block.floor, 1);
    // a student cannot claim a second room through any body field
    for (const body of [{ room: '755' }, { room: 755 }, { room: '755', force: true }, { rooms: ['755'] }]) { const x = await t.call('POST', '/api/student/room', { jar: other, body }); assert.ok(x.s >= 400, JSON.stringify(body)); }
    assert.equal((await t.call('GET', '/api/student/block', { jar: other })).j.block.floor, 1);
    // after logout the old cookie is dead
    const old = other.c; await t.call('POST', '/api/auth/logout', { jar: other }); assert.equal((await t.call('GET', '/api/me', { headers: { cookie: old } })).s, 401);
  } finally { await t.close(); }
});

test('the roster and server code are never served', async () => {
  const t = await boot();
  try { for (const u of ['/server/roster/hostelA-roster.csv', '/roster/hostelA-roster.csv', '/server/server.js', '/sample-data/hostelA-roster.csv', '/%2e%2e/server/roster/hostelA-roster.csv', '/sample-data/../server/roster/hostelA-roster.csv', '/tools/hash_password.js']) { const r = await t.call('GET', u); assert.ok(r.s === 404 || r.s === 400 || r.s === 403, u + ' -> ' + r.s); assert.ok(!r.buf.toString().includes('@thapar.edu') || r.buf.toString().startsWith('<!'), u); } } finally { await t.close(); }
});

test('inputs: room strings, prototype pollution, JSON abuse, injection strings', async () => {
  const t = await boot();
  try {
    const rooms = ['', ' ', '0', '000', '100', '159', '859', '900', '999', '1001', '75', '7555', '-755', '755.0', '7e2', '0x2f3', '\u0667\u0665\u0665', '٧٥٥', '75 5', '755\u0000', "755'; DROP TABLE users;--", '<img src=x onerror=alert(1)>', '../755', 'NaN', 'Infinity', 'null', 'true', '1'.repeat(10000)];
    for (const rm of rooms) { const s = await t.student('r' + Math.random().toString(36).slice(2) + '@thapar.edu'); const r = await t.call('POST', '/api/student/room', { jar: s, body: { room: rm } }); assert.ok(r.s === 400 || r.s === 422, JSON.stringify(rm).slice(0, 30) + ' -> ' + r.s); }
    for (const rm of [null, true, 7.55, [755], { a: 1 }, undefined, 0, -1, 1e21]) { const s = await t.student('t' + Math.random().toString(36).slice(2) + '@thapar.edu'); const r = await t.call('POST', '/api/student/room', { jar: s, body: { room: rm } }); assert.ok(r.s === 400 || r.s === 422, String(rm) + ' -> ' + r.s); }
    const s = await t.student('p@thapar.edu', '757');
    for (const raw of ['{"__proto__":{"admin":true},"room":"755"}', '{"constructor":{"prototype":{"admin":true}},"room":"755"}']) await t.call('POST', '/api/student/room', { jar: s, raw: Buffer.from(raw), headers: { 'content-type': 'application/json' } });
    assert.equal({}.admin, undefined, 'prototype not polluted'); assert.equal((await t.call('GET', '/api/me', { jar: s })).j.user.allowedRole, 'student');
    for (const raw of ['{', '[', 'null', '"x"', '123', '{"room":', '\u0000\u0000', '{"room":"755"}{"room":"101"}']) { const r = await t.call('POST', '/api/student/room', { jar: await t.student('j' + Math.random().toString(36).slice(2) + '@thapar.edu'), raw: Buffer.from(raw), headers: { 'content-type': 'application/json' } }); assert.ok(r.s >= 400 && r.s < 500, raw + ' -> ' + r.s); }
    const big = await t.call('POST', '/api/student/room', { jar: await t.student('big@thapar.edu'), raw: Buffer.alloc(3 * 1024 * 1024, 0x20), headers: { 'content-type': 'application/json' } }); assert.ok([400, 413].includes(big.s), 'big json -> ' + big.s);
    const wrongCt = await t.call('POST', '/api/student/room', { jar: await t.student('ct@thapar.edu'), raw: Buffer.from('room=755'), headers: { 'content-type': 'application/x-www-form-urlencoded' } }); assert.ok(wrongCt.s >= 400, 'form-encoded body refused');
    // the same room claimed by one account at once: a single save
    const j = await t.student('race@thapar.edu'); const rs = await Promise.all([755, 101, 202, 303].map(n => t.call('POST', '/api/student/room', { jar: j, body: { room: String(n) } }))); assert.equal(rs.filter(x => x.s === 200 || x.s === 201).length, 1, 'only one room can win a race');
  } finally { await t.close(); }
});

test('http surface: methods, headers, errors do not leak', async () => {
  const t = await boot();
  try {
    for (const m of ['TRACE', 'CONNECT', 'PROPFIND']) { try { const r = await t.call(m, '/'); assert.ok([400, 404, 405, 501].includes(r.s), m + ' ' + r.s); } catch (e) { /* refused by the client */ } }
    const o = await t.call('OPTIONS', '/api/me'); assert.ok(!o.h.get('access-control-allow-origin'), 'no CORS on preflight');
    const e = await t.call('GET', '/api/does-not-exist'); assert.ok(e.s === 404 || e.s === 401); assert.ok(!/at .*\.js:\d+|node_modules|\/home\/|\/tmp\//.test(e.buf.toString()), 'no stack traces');
    const h = (await t.call('GET', '/')).h; for (const k of ['x-content-type-options', 'referrer-policy', 'content-security-policy', 'permissions-policy']) assert.ok(h.get(k), k + ' missing');
    assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/); assert.doesNotMatch(h.get('content-security-policy'), /unsafe-eval/); assert.doesNotMatch(h.get('content-security-policy').split(';').find(x => /script-src/.test(x)), /unsafe-inline/);
    const api = await t.call('GET', '/api/config'); assert.match(api.h.get('cache-control') || '', /no-store|no-cache|private/);
    const ck = (await t.call('POST', '/api/auth/google', { body: { token: 'good:' + t.rostered('sec@thapar.edu') } })).sc; assert.match(ck, /HttpOnly/i); assert.match(ck, /SameSite=Strict/i);
  } finally { await t.close(); }
});
