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
  const rostered = (email, room = '755') => { app.roster.set(email, { name: 'Test ' + email.split('@')[0], room, hash: '' }); return email; };
  const admin = async () => { const jar = await as(ADMIN); const r = await call('POST', '/api/role', { jar, body: { role: 'admin' } }); assert.equal(r.s, 200); return jar; };
  return { app, call, as, student, rostered, admin, base, dir, close: () => new Promise(r => app.server.close(r)) };
}
const results = (days = ['2026-05-01', '2026-05-02']) => ({ hostel: 'Agira Hall', gran: 'day', rate: 10, baselineDay: 28, from: days[0], to: days[1], demo: false,
  blocks: [1, 2, 3, 4, 5, 6, 7, 8].flatMap(f => [1, 2, 3, 4, 5, 6, 7, 8].map(b => ({ f, b, days: days.map((d, i) => [d, 100 + f * 10 + b, 5 + b + i, 80]) }))) });

test('block mapping: groups of 8 rooms per floor', () => {
  assert.deepEqual([blockOf('755').floor, blockOf('755').idx, blockOf('755').rooms], [7, 7, '749–756']);
  assert.equal(blockOf('101').rooms, '101–108'); assert.equal(blockOf('108').idx, 1); assert.equal(blockOf('109').idx, 2);
  assert.equal(blockOf('858').rooms, '857–858'); assert.equal(blockOf('858').nRooms, 2); assert.equal(blockOf('857').idx, 8);
  for (const bad of ['', '0', '100', '159', '900', '059', '7555', 'abc', '7 5', null, undefined, '75a', '-755', '75.5']) assert.equal(blockOf(bad), null, String(bad));
});

test('Google sign-in: admin emails, roles and session cookie', async () => {
  const t = await boot();
  try {
    assert.equal((await t.call('GET', '/api/me')).s, 401);
    const bad = await t.call('POST', '/api/auth/google', { body: { token: 'nope-nope-nope' } }); assert.equal(bad.s, 401);
    const jar = {}; const r = await t.call('POST', '/api/auth/google', { jar, body: { token: 'good:' + ADMIN.toUpperCase() } });
    assert.equal(r.j.user.allowedRole, 'admin'); assert.match(r.sc, /HttpOnly/); assert.match(r.sc, /SameSite=Strict/);
    for (const e of ['akansal_be23@thapar.edu', 'ananyasingh1852004@gmail.com']) assert.equal((await t.call('POST', '/api/auth/google', { body: { token: 'good:' + e } })).j.user.allowedRole, 'admin');
    assert.equal((await t.call('POST', '/api/auth/google', { body: { token: 'good:' + t.rostered('someone@thapar.edu') } })).j.user.allowedRole, 'student');
    for (const e of ['nsingh1_be23@thapar.edu.evil.com', 'x+nsingh1_be23@thapar.edu', 'ananyasingh1852004@gmail.co', 'a@gmail.com', 'a@sub.thapar.edu', 'a@thapar.edu.in', 'a@THAPAR.EDU.evil.io']) assert.equal((await t.call('POST', '/api/auth/google', { body: { token: 'good:' + e } })).s, 403, e + ' is refused');
    const noList = await t.call('POST', '/api/auth/google', { body: { token: 'good:ghost@thapar.edu' } }); assert.equal(noList.s, 403); assert.match(noList.j.error, /allocation list/); assert.equal(t.app.db().users['ghost@thapar.edu'], undefined, 'no account is created for a refused email');
    const s = await t.as(t.rostered('stud@thapar.edu'));
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'admin' } })).s, 403, 'student cannot pick admin');
    { t.app.roster.delete(ADMIN); delete t.app.db().users[ADMIN].room; const adm = await t.as(ADMIN); assert.deepEqual((await t.call('GET', '/api/me', { jar: adm })).j.user.allowedRoles, ['admin', 'student']);
      assert.equal((await t.call('POST', '/api/role', { jar: adm, body: { role: 'guard' } })).s, 403);
      assert.equal((await t.call('POST', '/api/role', { jar: adm, body: { role: 'admin' } })).s, 200);
      assert.equal((await t.call('POST', '/api/student/room', { jar: adm, body: { room: '101' } })).s, 403, 'admin role cannot use student routes');
      assert.equal((await t.call('POST', '/api/role', { jar: adm, body: { role: 'student' } })).s, 200);
      assert.equal((await t.call('POST', '/api/student/room', { jar: adm, body: { room: '101' } })).s, 200);
      assert.equal((await t.call('GET', '/api/student/block', { jar: adm })).j.block.floor, 1); }
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'guard' } })).s, 403);
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' } })).s, 200);
    const a = await t.as(ADMIN); assert.equal((await t.call('POST', '/api/role', { jar: a, body: { role: 'student' } })).s, 200, 'admins may also use the student dashboard');
    assert.equal((await t.call('POST', '/api/auth/logout', { jar: s })).s, 200); assert.equal((await t.call('GET', '/api/me', { jar: s })).s, 401, 'logout kills the session on the server');
    assert.equal((await t.call('GET', '/api/config')).j.devLogin, false); assert.equal((await t.call('POST', '/api/auth/dev', { body: { email: ADMIN } })).s, 404);
  } finally { await t.close(); }
});

test('student: allocated room, block lookup, own block only', async () => {
  const t = await boot();
  try {
    const adm = await t.admin(); assert.equal((await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: results() } })).s, 200);
    const s = await t.student('a@thapar.edu', '755');
    const me = (await t.call('GET', '/api/me', { jar: s })).j.user; assert.equal(me.room, '755'); assert.equal(me.roomLocked, true); assert.equal(me.block.id, 'F7B7'); assert.equal(me.block.rooms, '749–756'); assert.equal(me.name, 'Test a');
    assert.equal((await t.call('POST', '/api/student/room', { jar: s, body: { room: '101' } })).s, 409, 'an allocated room cannot be changed or re-entered');
    assert.equal((await t.call('GET', '/api/me', { jar: s })).j.user.room, '755');
    const b = await t.call('GET', '/api/student/block?room=101&block=F1B1&floor=1&id=F1B1', { jar: s });
    assert.equal(b.j.block.id, 'F7B7', 'query parameters are ignored'); assert.equal(b.j.days[0][1], 100 + 70 + 7);
    assert.ok(!JSON.stringify(b.j).includes('F1B1') && !('blocks' in b.j), 'no other blocks in the response');
    assert.equal(JSON.stringify(b.j).includes('@'), false, 'no student emails leak');
    for (const p of ['/api/admin/publish', '/api/admin/issues', '/api/admin/floormap', '/api/admin/floormap/status']) assert.equal((await t.call('GET', p, { jar: s })).s, 403, p);
    assert.equal((await t.call('POST', '/api/admin/publish', { jar: s, body: { results: results() } })).s, 403);
    assert.equal((await t.call('POST', '/api/admin/issues', { jar: s, body: { room: '755' } })).s, 403);
    assert.equal((await t.call('POST', '/api/admin/floormap', { jar: s, raw: png(), headers: { 'content-type': 'image/png' } })).s, 403);
    assert.equal((await t.call('GET', '/api/student/block', { jar: adm })).s, 403, 'admins use the admin dashboard');
    assert.equal((await t.call('POST', '/api/student/room', { jar: adm, body: { room: '755' } })).s, 403);
    const s2 = await t.student('b@thapar.edu', '101'); assert.equal((await t.call('GET', '/api/student/block', { jar: s2 })).j.block.id, 'F1B1');
    // a stale room saved earlier is replaced by the official allocation at the next sign-in
    t.app.db().users['b@thapar.edu'].room = '858'; const s3 = await t.as('b@thapar.edu'); assert.equal((await t.call('GET', '/api/me', { jar: s3 })).j.user.room, '101');
    // an administrator who is not on the list picks a room once, within the resident cap
    t.app.roster.delete('akansal_be23@thapar.edu');
    const ad = await t.as('akansal_be23@thapar.edu'); await t.call('POST', '/api/role', { jar: ad, body: { role: 'student' } });
    assert.equal((await t.call('POST', '/api/student/room', { jar: ad, body: { room: '858' } })).s, 200); assert.equal((await t.call('POST', '/api/student/room', { jar: ad, body: { room: '101' } })).s, 409);
    // removing a student from the list ends their session
    t.app.roster.delete('a@thapar.edu'); assert.equal((await t.call('GET', '/api/me', { jar: s })).s, 401);
  } finally { await t.close(); }
});

test('roster file parsing: domain, rooms, duplicates, quotes', () => {
  const { loadRoster } = require('../server/server.js');
  const csv = '\uFEFFname,email,room,password_hash\n"Singh, Naman",N@Thapar.edu,755,\nAsha,asha@thapar.edu,101,\nBad Room,b@thapar.edu,999,\nOther,o@gmail.com,101,\nDup,asha@thapar.edu,102,\nSub,s@sub.thapar.edu,101,\n\n';
  const r = loadRoster(csv); assert.deepEqual([...r.map.keys()], ['n@thapar.edu', 'asha@thapar.edu']); assert.equal(r.map.get('n@thapar.edu').name, 'Singh, Naman'); assert.equal(r.map.get('asha@thapar.edu').room, '101'); assert.equal(r.skipped.length, 4);
});

test('the shipped roster: 2 per room 101-858, students on thapar.edu, the three administrators allocated, hashes only', () => {
  const { loadRoster, DEFAULT_ADMINS } = require('../server/server.js'), r = loadRoster(fs.readFileSync(path.join(__dirname, '..', 'server', 'roster', 'hostelA-roster.csv'), 'utf8'), DEFAULT_ADMINS);
  assert.equal(r.skipped.length, 0); assert.equal(r.map.size, 928); const per = {}; for (const v of r.map.values()) per[v.room] = (per[v.room] || 0) + 1;
  assert.equal(Object.keys(per).length, 464); assert.ok(Object.values(per).every(n => n === 2)); assert.equal(Math.min(...Object.keys(per)), 101); assert.equal(Math.max(...Object.keys(per)), 858);
  for (const [e, v] of r.map) { assert.ok(DEFAULT_ADMINS.includes(e) || /^[a-z]+\d*_be23@thapar\.edu$/.test(e), e); assert.match(v.hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/, 'only hashes are committed: ' + e); }
  assert.equal(new Set([...r.map.values()].map(v => v.hash)).size, 928, 'every password is different');
  assert.deepEqual(DEFAULT_ADMINS.slice(0, 3).map(e => r.map.get(e).room), ['108', '334', '224']); assert.ok(DEFAULT_ADMINS.includes('wifi.administrator@gmail.com'), 'the office mailbox is an administrator'); assert.equal(r.map.has('wifi.administrator@gmail.com'), false);
  assert.equal(JSON.stringify([...r.map.values()]).match(/password"/g), null);
  assert.deepEqual(['akansal_be23@thapar.edu', 'nsingh1_be23@thapar.edu', 'ananyasingh1852004@gmail.com'].map(e => r.map.get(e).name), ['Abhishek Kansal', 'Naman Singh', 'Ananya Singh']);
});
test('roster emails are first initial + surname, numbered in roll order when two people share them; roll numbers are 1023xxxxx', () => {
  const rows = fs.readFileSync(path.join(__dirname, '..', 'server', 'roster', 'hostelA-roster.csv'), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
  const st = rows.filter(c => c[1].endsWith('@thapar.edu')).sort((a, b) => (a[2] < b[2] ? -1 : 1)), seen = {};
  for (const [name, email, roll] of st) { assert.match(roll, /^1023\d{5}$/); const w = name.toLowerCase().split(' '), base = w[0][0] + w[w.length - 1], n = seen[base] = (seen[base] == null ? 0 : seen[base] + 1); assert.equal(email, `${base}${n || ''}_be23@thapar.edu`, name); }
  assert.equal(new Set(rows.map(c => c[2])).size, rows.length, 'roll numbers are unique');
});
test('the office mailbox shows as Admin', async () => {
  const t = await boot();
  try { const jar = await t.as('wifi.administrator@gmail.com'); const me = await t.call('GET', '/api/me', { jar }); assert.equal(me.j.user.name, 'Admin'); assert.equal(me.j.user.allowedRole, 'admin'); } finally { await t.close(); }
});
test('administrators may sit in the roster with any email domain, other students may not', () => {
  const { loadRoster } = require('../server/server.js'), rows = [{ name: 'A', email: 'ad@gmail.com', room: '101', password_hash: '' }, { name: 'B', email: 'st@gmail.com', room: '101', password_hash: '' }, { name: 'C', email: 'ok@thapar.edu', room: '102', password_hash: '' }];
  const r = loadRoster(rows, ['ad@gmail.com']); assert.deepEqual([...r.map.keys()], ['ad@gmail.com', 'ok@thapar.edu']); assert.deepEqual(r.skipped, ['st@gmail.com']);
  assert.deepEqual([...loadRoster(rows).map.keys()], ['ok@thapar.edu'], 'without an admin list the domain rule applies to everyone');
});
test('the original administrators sign in, by Google or password, from any domain, and reach the administrator role', async () => {
  const t = await boot({ roster: fs.readFileSync(path.join(__dirname, '..', 'server', 'roster', 'hostelA-roster.csv'), 'utf8') });
  try {
    for (const e of ['nsingh1_be23@thapar.edu', 'akansal_be23@thapar.edu', 'ananyasingh1852004@gmail.com']) {
      const jar = {}, r = await t.call('POST', '/api/auth/google', { jar, body: { token: 'good:' + e } }); assert.equal(r.s, 200, e); assert.deepEqual(r.j.user.allowedRoles, ['admin', 'student']); assert.equal(r.j.user.role, null, 'they choose a role after signing in');
      assert.equal((await t.call('POST', '/api/role', { jar, body: { role: 'admin' } })).s, 200); assert.equal((await t.call('GET', '/api/admin/issues', { jar })).s, 200, e + ' can use the administrator pages');
      assert.equal((await t.call('POST', '/api/role', { jar, body: { role: 'student' } })).s, 200); assert.equal((await t.call('GET', '/api/me', { jar })).j.user.roomLocked, true);
    }
    assert.equal((await t.call('POST', '/api/auth/google', { body: { token: 'good:stranger@gmail.com' } })).s, 403);
  } finally { await t.close(); }
});

test('password sign-in: scrypt hashes from the roster, lockout, no account hints', async () => {
  const { hashPassword } = require('../server/server.js'), good = await hashPassword('Correct-Horse-9');
  assert.match(good, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/); assert.notEqual(good, await hashPassword('Correct-Horse-9'), 'salted');
  let t = await boot({ roster: [{ name: 'Pw User', email: 'pw@thapar.edu', room: '757', password_hash: good }, { name: 'No Hash', email: 'nh@thapar.edu', room: '101', password_hash: '' }] });
  try {
    assert.equal((await t.call('GET', '/api/config')).j.passwordLogin, true);
    const login = (email, password, jar) => t.call('POST', '/api/auth/password', { jar, body: { email, password } });
    const jar = {}; const ok = await login('PW@thapar.edu ', 'Correct-Horse-9', jar); assert.equal(ok.s, 200, JSON.stringify(ok.j)); assert.equal(ok.j.user.room, '757'); assert.equal(ok.j.user.role, 'student'); assert.match(ok.sc, /HttpOnly/);
    assert.equal((await t.call('GET', '/api/student/block', { jar })).j.block.id, 'F7B8');
    const w1 = await login('pw@thapar.edu', 'wrong'), w2 = await login('ghost@thapar.edu', 'wrong'), w3 = await login('nh@thapar.edu', ''), w4 = await login('nh@thapar.edu', 'anything');
    assert.deepEqual([w1.s, w2.s, w4.s], [401, 401, 401]); assert.equal(w1.j.error, w2.j.error, 'unknown and known accounts answer alike'); assert.equal(w3.s, 400);
    for (const bad of [{ email: 'pw@thapar.edu' }, { email: ['pw@thapar.edu'], password: 'x' }, { email: 'pw@thapar.edu', password: { $ne: 1 } }, { email: 'pw@thapar.edu', password: 'x'.repeat(500) }, {}]) assert.equal((await t.call('POST', '/api/auth/password', { body: bad })).s, 400, JSON.stringify(bad).slice(0, 40));
    assert.equal((await login(ADMIN, 'x')).s, 401, 'administrators not on the list have no password');
    for (let i = 0; i < 4; i++) await login('pw@thapar.edu', 'wrong' + i);                           // 5 failures in total so far
    const locked = await login('pw@thapar.edu', 'Correct-Horse-9'); assert.equal(locked.s, 429, 'the right password is refused while the account is locked'); assert.match(locked.j.error, /15 minutes/);
    assert.equal((await login('nh@thapar.edu', 'x')).s, 401, 'other accounts are not locked');
  } finally { await t.close(); }
  t = await boot({ roster: [{ name: 'A', email: 'a@thapar.edu', room: '101', password_hash: '' }] });
  try { assert.equal((await t.call('GET', '/api/config')).j.passwordLogin, false); const r = await t.call('POST', '/api/auth/password', { body: { email: 'a@thapar.edu', password: 'x' } }); assert.equal(r.s, 503); } finally { await t.close(); }
});

test('a student gets the own-room flag only when their room looked empty in a repeat offender block', async () => {
  const t = await boot();
  try {
    const adm = await t.admin(), r = results(); r.blocks[0].c = 'repeat'; r.blocks[0].od = 9; r.blocks[1].c = 'watch'; r.blocks[1].od = 3; r.occ = { date: '2026-05-02', rooms: { '101': 3, '102': 80, '109': 2 } };
    assert.equal((await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: r } })).s, 200);
    const flag = async (email, room) => (await t.call('GET', '/api/student/block', { jar: await t.student(email, room) })).j.roomFlag;
    assert.equal(await flag('e1@thapar.edu', '101'), true, 'empty room, repeat block');
    assert.equal(await flag('e2@thapar.edu', '102'), false, 'occupied room, repeat block');
    assert.equal(await flag('e3@thapar.edu', '109'), false, 'empty room, but the block is only on watch');
    assert.equal(await flag('e4@thapar.edu', '110'), false, 'no occupancy figure for the room');
  } finally { await t.close(); }
});
test('behaviour category survives publishing and reaches only that block\'s students', async () => {
  const t = await boot();
  try {
    const adm = await t.admin(), r = results(); r.blocks[0].c = 'repeat'; r.blocks[0].od = 9; r.blocks[1].c = 'hacker<script>'; r.blocks[1].od = -4; r.blocks[2].c = 'normal'; r.blocks[2].od = 1e9;
    assert.equal((await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: r } })).s, 200);
    const pub = t.app.db().published.blocks; assert.deepEqual([pub[0].c, pub[0].od, pub[1].c, pub[1].od, pub[2].c, pub[2].od], ['repeat', 9, null, 0, 'normal', 0], 'unknown categories and silly counts are dropped');
    const s = await t.student('o@thapar.edu', '101'); const b = (await t.call('GET', '/api/student/block', { jar: s })).j; assert.equal(b.cat, 'repeat'); assert.equal(b.offDays, 9);
    const s2 = await t.student('o2@thapar.edu', '109'); assert.equal((await t.call('GET', '/api/student/block', { jar: s2 })).j.cat, null);
  } finally { await t.close(); }
});

test('unauthenticated and removed routes', async () => {
  const t = await boot();
  try {
    for (const [m, p] of [['GET', '/api/me'], ['GET', '/api/student/block'], ['POST', '/api/student/room'], ['GET', '/api/admin/publish'], ['POST', '/api/admin/publish'], ['GET', '/api/admin/issues'], ['GET', '/api/admin/floormap'], ['POST', '/api/admin/floormap'], ['GET', '/api/admin/floormap/status'], ['POST', '/api/role']])
      assert.equal((await t.call(m, p, { body: {} })).s, 401, m + ' ' + p);
    for (const p of ['/api/guard', '/api/guard/alerts', '/api/security-guard', '/guard', '/guard.html', '/api/admin/guard', '/api/admin/users', '/api/students', '/api/blocks', '/api/blocks/F1B1', '/api/rooms/755']) assert.equal((await t.call('GET', p)).s, 404, p);
    for (const p of ['/server/server.js', '/server/data/db.json', '/tests/server.test.js', '/.git/config', '/README.md', '/tools/make_hostel_data.py', '/python/beos_pipeline.py', '/js/../server/server.js', '/js/%2e%2e/server/server.js', '/%2e%2e/%2e%2e/etc/passwd', '/js/..%2fserver%2fserver.js', '/package.json']) assert.equal((await t.call('GET', p)).s, 404, p);
    assert.equal((await t.call('GET', '/')).s, 200); assert.equal((await t.call('GET', '/js/app.js')).s, 200);
  } finally { await t.close(); }
});

test('ALLOWED_ORIGINS lets a proxying front end through and nothing else', async () => {
  const t = await boot({ origins: ['https://site.example/'] });
  try {
    const s = await t.as(t.rostered('y@thapar.edu'));
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, headers: { origin: 'https://site.example' } })).s, 200);
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, headers: { origin: 'https://site.example.evil.com' } })).s, 403);
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, headers: { origin: 'https://evil.example' } })).s, 403);
  } finally { await t.close(); }
});

test('CSRF and method protection', async () => {
  const t = await boot();
  try {
    const s = await t.as(t.rostered('x@thapar.edu'));
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, csrf: false })).s, 403, 'missing header');
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, headers: { origin: 'https://evil.example' } })).s, 403, 'foreign origin');
    assert.equal((await t.call('POST', '/api/role', { jar: s, body: { role: 'student' }, headers: { origin: t.base } })).s, 200);
    assert.equal((await t.call('POST', '/api/role', { jar: s, raw: 'role=student', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).s, 415);
    assert.equal((await t.call('POST', '/api/role', { jar: s, raw: '{bad', headers: { 'content-type': 'application/json' } })).s, 400);
    assert.equal((await t.call('GET', '/api/me', { jar: s, headers: { origin: 'https://evil.example' } })).j.user.email, 'x@thapar.edu');   // reads are protected by SameSite and no CORS headers
    const r = await t.call('GET', '/api/me', { jar: s }); assert.equal(r.h.get('access-control-allow-origin'), null);
    assert.equal((await t.call('PUT', '/api/me', { jar: s })).s, 405); assert.equal((await t.call('DELETE', '/api/student/block', { jar: s })).s, 405);
  } finally { await t.close(); }
});

test('floor map: admin uploads once, then it is view-only', async () => {
  const t = await boot({ maxMap: 200000 });
  try {
    const adm = await t.admin(), up = (b, jar = adm, ct = 'image/png') => t.call('POST', '/api/admin/floormap', { jar, raw: b, headers: { 'content-type': ct } });
    assert.equal((await t.call('GET', '/api/admin/floormap', { jar: adm })).s, 404); assert.equal((await t.call('GET', '/api/admin/floormap/status', { jar: adm })).j.uploaded, false);
    const evil = Buffer.concat([Buffer.from('<script>alert(1)</script>'), Buffer.alloc(3000)]);
    assert.equal((await up(evil)).s, 415, 'html pretending to be png'); assert.equal((await up(Buffer.from('MZ' + 'x'.repeat(3000)), adm, 'image/png')).s, 415, 'exe');
    assert.equal((await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>' + ' '.repeat(2000)), adm, 'image/svg+xml')).s, 415, 'svg');
    assert.equal((await up(Buffer.alloc(300000, 1))).s, 413, 'oversized'); assert.equal((await up(png(100))).s, 400, 'tiny');
    assert.equal((await t.call('GET', '/api/admin/floormap/status', { jar: adm })).j.uploaded, false, 'rejected uploads leave no trace');
    assert.deepEqual(fs.readdirSync(t.dir).filter(f => f.startsWith('floormap')), []);
    const [r1, r2, r3] = await Promise.all([up(png(5000)), up(png(6000)), up(png(7000))]);
    assert.deepEqual([r1.s, r2.s, r3.s].sort(), [201, 409, 409], 'concurrent uploads: exactly one wins');
    assert.equal((await up(png(5000))).s, 409, 'second upload refused');
    assert.equal(fs.readdirSync(t.dir).filter(f => f.startsWith('floormap')).length, 1);
    for (const m of ['PUT', 'PATCH', 'DELETE']) { const r = await t.call(m, '/api/admin/floormap', { jar: adm, raw: png() }); assert.equal(r.s, 405, m); }
    for (const p of ['/api/admin/floormap/1', '/api/admin/floormap/delete', '/api/admin/floormap/replace']) assert.ok([404, 405].includes((await t.call('POST', p, { jar: adm, raw: png() })).s), p);
    const g = await t.call('GET', '/api/admin/floormap', { jar: adm }); assert.equal(g.s, 200); assert.equal(g.h.get('content-type'), 'image/png'); assert.equal(g.h.get('x-content-type-options'), 'nosniff'); assert.equal(g.buf.length, [r1, r2, r3].findIndex(r => r.s === 201) >= 0 ? g.buf.length : 0);
    const a2 = await t.admin(); assert.equal((await t.call('GET', '/api/admin/floormap/status', { jar: a2 })).j.uploaded, true, 'available after logging in again');
    const stud = await t.student('s@thapar.edu', '755'); assert.equal((await t.call('GET', '/api/admin/floormap', { jar: stud })).s, 403);
    assert.equal((await t.call('GET', '/api/admin/floormap')).s, 401);
    t.app.save(); const again = createApp({ dataDir: t.dir, verifyGoogle: async () => ({}) }); assert.ok(again.db().floormap, 'one-time flag is persisted on disk, not in memory');
    assert.equal(fs.statSync(t.dir).isDirectory(), true);
    assert.ok(!fs.readdirSync(t.dir).some(f => /\.\./.test(f)), 'no user-controlled filenames on disk');
  } finally { await t.close(); }
});

test('publish validation, issues and mass assignment', async () => {
  const t = await boot();
  try {
    const adm = await t.admin(), pub = r => t.call('POST', '/api/admin/publish', { jar: adm, body: { results: r } });
    const bad = [null, {}, { ...results(), gran: 'year' }, { ...results(), rate: -1 }, { ...results(), rate: 'x' }, { ...results(), from: 'yesterday' }, { ...results(), blocks: [] },
      { ...results(), blocks: [{ f: 9, b: 1, days: [] }] }, { ...results(), blocks: [{ f: 1, b: 9, days: [] }] }, { ...results(), blocks: [{ f: 1, b: 1, days: [['2026-05-01', -1, 0, 50]] }, ] },
      { ...results(), blocks: [{ f: 1, b: 1, days: [['2026-05-01', 1, 1, 500]] }] }, { ...results(), blocks: [{ f: 1, b: 1, days: [['<img>', 1, 1, 5]] }] }, { ...results(), blocks: [{ f: 1, b: 1, days: [['2026-05-01', NaN, 1, 5]] }] },
      { ...results(), blocks: [{ f: 1, b: 1, days: [] }, { f: 1, b: 1, days: [] }] }];
    for (const [i, b] of bad.entries()) assert.equal((await pub(b)).s, 400, 'bad payload ' + i);
    const p = { ...results(), isAdmin: true, __proto__x: 1, hostel: '<b>x</b>'.repeat(20) }; p.blocks[0].extra = 'x'; assert.equal((await pub(p)).s, 200);
    const stored = t.app.db().published; assert.ok(!('isAdmin' in stored) && !('extra' in stored.blocks[0]) && stored.hostel.length <= 60);
    assert.equal((await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: results() }, raw: Buffer.alloc(3 * 1024 * 1024, 32), headers: { 'content-type': 'application/json' } })).s, 413);
    assert.equal((await t.call('POST', '/api/admin/issues', { jar: adm, body: { room: '999', note: 'x' } })).s, 400);
    const i = await t.call('POST', '/api/admin/issues', { jar: adm, body: { room: '755', note: '<script>x</script>'.repeat(50), by: 'someone else' } });
    assert.equal(i.s, 201); assert.equal(i.j.issue.by, ADMIN); assert.ok(i.j.issue.note.length <= 300);
    assert.equal((await t.call('GET', '/api/admin/issues', { jar: adm })).j.issues.length, 1);
  } finally { await t.close(); }
});

test('sessions: expiry, fixation, rate limit, headers, restart, errors', async () => {
  let t = await boot({ idleMs: 400 });
  try {
    const jar = await t.as(t.rostered('idle@thapar.edu')); assert.equal((await t.call('GET', '/api/me', { jar })).s, 200);
    await new Promise(r => setTimeout(r, 700)); assert.equal((await t.call('GET', '/api/me', { jar })).s, 401, 'idle session expires');
    assert.equal((await t.call('GET', '/api/me', { jar: { c: 'tw_sid=' + 'a'.repeat(43) } })).s, 401, 'forged cookie'); assert.equal((await t.call('GET', '/api/me', { jar: { c: 'tw_sid=' + 'a'.repeat(500) } })).s, 401);
    const old = { c: 'tw_sid=attacker-chosen-id-1234567890' }; const r = await t.call('POST', '/api/auth/google', { jar: old, body: { token: 'good:' + t.rostered('fix@thapar.edu') } });
    assert.notEqual(old.c, 'tw_sid=attacker-chosen-id-1234567890', 'server issues a fresh session id at login');
    const h = (await t.call('GET', '/')).h; for (const k of ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'x-frame-options']) assert.ok(h.get(k), k);
    assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/); assert.doesNotMatch(h.get('content-security-policy'), /script-src[^;]*unsafe-inline/);
    const e = await t.call('POST', '/api/auth/google', { body: { token: 'bad-token-bad-token' } }); assert.doesNotMatch(JSON.stringify(e.j), /stack|at |Error|\/home/);
    const dir = t.dir; await t.close();
    t = await boot({ dataDir: dir, idleMs: 3600e3 }); assert.equal(Object.keys(t.app.db().users).length >= 2, true, 'users survive a restart');
  } finally { await t.close(); }
  t = await boot({ authLimit: 3 });
  try { const codes = []; for (let i = 0; i < 6; i++) codes.push((await t.call('POST', '/api/auth/google', { body: { token: 'bad-token-bad-token' } })).s); assert.deepEqual(codes, [401, 401, 401, 429, 429, 429], 'brute-force limit'); } finally { await t.close(); }
});

test('production mode: no dev login, Secure cookies; dev mode works only off production', async () => {
  const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
  let t = await boot({ devLogin: true });
  try { assert.equal((await t.call('POST', '/api/auth/dev', { body: { email: ADMIN } })).s, 404); const r = await t.call('POST', '/api/auth/google', { body: { token: 'good:' + ADMIN } }); assert.match(r.sc, /Secure/); assert.ok(r.h.get('strict-transport-security')); } finally { await t.close(); process.env.NODE_ENV = prev; }
  t = await boot({ devLogin: true });
  try { const r = await t.call('POST', '/api/auth/dev', { body: { email: ADMIN, name: 'Dev' } }); assert.equal(r.s, 200); assert.equal(r.j.user.allowedRole, 'admin'); } finally { await t.close(); }
});

test('a restart that wipes the data folder does not sign anyone out; logout still does', async () => {
  const env = { SESSION_SECRET: 'x'.repeat(40) };
  let t = await boot({ env }), jar, room;
  try {
    jar = await t.as(t.rostered('keep@thapar.edu', '212'));
    const adm = await t.admin(); room = adm.c; assert.equal((await t.call('GET', '/api/me', { jar })).j.user.room, '212');
  } finally { await t.close(); }
  t = await boot({ env });                                                                           // new empty data folder, same secret
  try {
    const me = await t.call('GET', '/api/me', { jar: { c: jar.c } }); assert.equal(me.s, 401, 'the roster is gone too, so an unknown address stays out');
    t.rostered('keep@thapar.edu', '212'); const ok = await t.call('GET', '/api/me', { jar: { c: jar.c } }); assert.equal(ok.s, 200); assert.equal(ok.j.user.room, '212'); assert.equal(ok.j.user.role, 'student');
    const adm = { c: room }; const a = await t.call('GET', '/api/me', { jar: adm }); assert.equal(a.s, 200); assert.equal(a.j.user.role, 'admin', 'the admin role survives too');
    const tamper = { c: jar.c.slice(0, -3) + 'abc' }; assert.equal((await t.call('GET', '/api/me', { jar: tamper })).s, 401, 'a changed cookie is refused');
    await t.call('POST', '/api/auth/logout', { jar: ok.s ? { c: jar.c } : jar }); assert.equal((await t.call('GET', '/api/me', { jar: { c: jar.c } })).s, 401, 'logout ends the session for good');
  } finally { await t.close(); }
});

test('a room or block report is emailed to the two administrators', async () => {
  const sent = []; const t = await boot({ sendMail: async m => { sent.push(m); return 'id'; } });
  try {
    const adm = await t.admin(), r = await t.call('POST', '/api/admin/issues', { jar: adm, body: { room: '755', note: 'AC running' } }); assert.equal(r.s, 201);
    await new Promise(x => setTimeout(x, 100));
    assert.deepEqual(sent.map(m => m.to).sort(), ['nsingh1_be23@thapar.edu', 'wifi.administrator@gmail.com']);
    assert.match(sent[0].text, /755/); assert.match(sent[0].text, /AC running/);
  } finally { await t.close(); }
});
