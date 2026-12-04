// Reminder emails: node --test tests/notify.test.js
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const N = require('../server/notify.js'), { createApp, blockOf } = require('../server/server.js');

const ist = (day, hh, mm = 0) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const DAY = '2026-06-02';
/* one floor: block 1 repeat offender, block 2 watch, block 3 normal; room 101 and 109 empty, 102 and 110 in use, 105 has no reading */
const pub = () => ({ hostel: 'Agira Hall', gran: 'day', rate: 10, baselineDay: 28, from: '2026-05-01', to: '2026-05-31', win: { from: '2026-05-02', to: '2026-05-31', days: 30 }, fault: [],
  occ: { date: '2026-05-31', rooms: { 101: 0, 102: 80, 109: 4, 110: 77, 117: 60, 118: 9 } },
  blocks: [{ f: 1, b: 1, c: 'repeat', od: 6, ks: true, fd: [], u: 190, cap: 224, days: [] }, { f: 1, b: 2, c: 'watch', od: 3, ks: false, fd: [], u: 170, cap: 224, days: [] }, { f: 1, b: 3, c: 'normal', od: 1, ks: false, fd: [], u: 150.4, cap: 224, days: [] }, { f: 1, b: 4, c: null, od: 0, ks: false, fd: [], u: 0, cap: 224, days: [] }] });
const roster = () => new Map([['a@x.edu', { name: 'asha rao', room: '101' }], ['b@x.edu', { name: 'Bir Singh', room: '102' }], ['c@x.edu', { name: 'Chitra', room: '105' }], ['d@x.edu', { name: 'Dev', room: '109' }], ['e@x.edu', { name: 'Esha', room: '110' }],
  ['f@x.edu', { name: 'Farid', room: '117' }], ['g@x.edu', { name: 'Gia', room: '118' }], ['h@x.edu', { name: 'Hari', room: '125' }]]);
const mk = (over = {}) => {
  const db = { published: pub(), mailLog: {} }, sent = [], clock = { t: ist(DAY, 9, 5) };
  const n = N.createNotifier(Object.assign({ db: () => db, save: () => {}, roster: () => ({ map: roster() }), blockOf, admins: ['admin@x.edu'], env: {}, allowlist: ['*'], pauseMs: 0, now: () => clock.t, sendMail: async m => { sent.push(m); return 'id'; } }, over));
  return { n, db, sent, clock };
};
const kinds = () => Object.fromEntries(N.recipients(pub(), roster(), blockOf).map(r => [r.email[0], r.kind]));

test('the schedule is 9:00, 14:00 and 19:00 India time, and a slot stays open for three hours', () => {
  assert.deepEqual(N.SLOT_HOURS, [9, 14, 19]);
  const at = (h, m) => N.dueSlots(ist(DAY, h, m));
  assert.deepEqual(at(8, 59), []); assert.deepEqual(at(9, 0), [0]); assert.deepEqual(at(11, 59), [0]); assert.deepEqual(at(12, 0), []);
  assert.deepEqual(at(14, 30), [1]); assert.deepEqual(at(19, 0), [2]); assert.deepEqual(at(22, 1), []); assert.deepEqual(at(23, 30), []);
  assert.equal(N.istDate(Date.parse('2026-06-02T19:00:00Z')), '2026-06-03', 'after 18:30 UTC it is already the next day in India');
});
test('who gets which email', () => {
  assert.equal(N.kindOf('repeat', true), 'repeat_empty'); assert.equal(N.kindOf('repeat', false), 'alert_all');
  assert.equal(N.kindOf('watch', true), 'watch_empty'); assert.equal(N.kindOf('watch', false), 'alert_all');
  assert.equal(N.kindOf('normal', true), 'normal'); assert.equal(N.kindOf('normal', false), 'normal'); assert.equal(N.kindOf(null, true), null);
  // 101 empty in a repeat block, 102 in use, 105 no reading (counts as in use), 109 empty in a watch block, 110 in use, 117 normal, 118 barely used but in a normal block, 125 unlabelled block
  assert.deepEqual(kinds(), { a: 'repeat_empty', b: 'alert_all', c: 'alert_all', d: 'watch_empty', e: 'alert_all', f: 'normal', g: 'normal' });
  assert.deepEqual(N.SLOTS_BY_KIND, { repeat_empty: [0, 1, 2], watch_empty: [0], alert_all: [1], normal: [2] });
  assert.equal(N.recipients(pub(), roster(), blockOf).some(r => r.email === 'h@x.edu'), false, 'a block without a label gets nothing');
});
test('the messages say what was asked for, in plain words', () => {
  const rc = Object.fromEntries(N.recipients(pub(), roster(), blockOf).map(r => [r.email[0], r])), M = k => N.compose(rc[k], pub());
  assert.match(M('a').text, /Please turn off the lights and AC when you leave the room\./); assert.match(M('a').text, /^Hi Asha,/); assert.match(M('a').text, /Room 101 was empty on 31 May 2026/); assert.ok(!/of the last/.test(M('a').text), 'no day counts'); assert.match(M('a').text, /repeat offender/);
  assert.match(M('d').text, /Please turn off the lights and AC when you leave the room\./); assert.match(M('d').text, /watch list/); assert.ok(!/of the last/.test(M('d').text));
  assert.ok(M('b').text.includes('PLEASE SAVE ELECTRICITY AND SWITCH OFF LIGHTS AND ACS WHEN U LEAVE THE ROOM.')); assert.ok(M('e').text.includes(N.SAVE_LINE));
  const n = M('f').text; assert.match(n, /about 150 units a day/); assert.match(n, /up to 224 units a day/); assert.match(n, /about 74 units \(₹740\) under that every day/); assert.match(n, /keep it up/);
  for (const k of 'abdef') { const m = M(k); assert.ok(m.subject && m.text && m.html); assert.ok(!/estimat/i.test(m.text + m.subject), 'no estimate wording'); assert.ok(!/[—–]/.test(m.text + m.subject + m.html), 'no dashes'); assert.ok(!/<script/i.test(m.html)); }
  assert.equal(N.compose(Object.assign({}, rc.f, { name: '<b>x</b> y' }), pub()).html.includes('<b>x</b>'), false, 'names are escaped in the html');
  const flat = Object.assign({}, rc.f, { avgUnits: 230 }); assert.match(N.compose(flat, pub()).text, /keep it up/i);
});
test('repeat offender in an empty room gets three mails a day, watch once, others once', async () => {
  const { n, sent, clock } = mk(), perDay = {};
  for (const [h, m] of [[9, 5], [14, 5], [19, 5]]) { clock.t = ist(DAY, h, m); const r = await n.tick(); assert.equal(r.failed, 0); }
  sent.forEach(m => { perDay[m.to[0]] = (perDay[m.to[0]] || 0) + 1; });
  assert.deepEqual(perDay, { a: 3, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1 });
  assert.deepEqual(sent.filter(m => m.to === 'a@x.edu').map(m => m.key.split('|')[1]), ['0', '1', '2']);
  assert.deepEqual(sent.filter(m => m.to === 'd@x.edu').map(m => m.key.split('|')[1]), ['0']); assert.deepEqual(sent.filter(m => m.to === 'b@x.edu').map(m => m.key.split('|')[1]), ['1']); assert.deepEqual(sent.filter(m => m.to === 'f@x.edu').map(m => m.key.split('|')[1]), ['2']);
  assert.ok(sent.filter(m => m.to === 'b@x.edu')[0].text.includes(N.SAVE_LINE));
});
test('a slot runs once: a second check, even later in the window, sends nothing new', async () => {
  const { n, sent, clock } = mk(); const a = await n.tick(); assert.equal(a.sent, 2); clock.t = ist(DAY, 10, 40); const b = await n.tick(); assert.equal(b.sent, 0); assert.equal(b.skipped, 2); assert.equal(sent.length, 2);
  clock.t = ist(DAY, 13, 0); assert.deepEqual(await n.tick(), { slots: [], note: 'No reminder time is open right now.' });
  clock.t = ist('2026-06-03', 9, 10); assert.equal((await n.tick()).sent, 2, 'a new day starts again');
  clock.t = ist('2026-06-03', 9, 20); const f = await n.run({ force: true }); assert.equal(f.sent, 2, 'force sends again');
});
test('a failed send is tried again on the next check and is not marked done', async () => {
  let fail = true; const { n, sent, db } = mk({ sendMail: async m => { if (fail) throw new Error('mail service down'); sent.push(m); } });
  const r1 = await n.tick(); assert.equal(r1.failed, 2); assert.equal(sent.length, 0); assert.ok(Object.values(db.mailLog).every(e => e.status === 'failed' && /down/.test(e.error)));
  fail = false; const r2 = await n.tick(); assert.equal(r2.sent, 2); assert.equal(r2.failed, 0);
});
test('only allowlisted addresses get real mail, the rest stay in the log', async () => {
  const { n, sent, db } = mk({ allowlist: ['a@x.edu', 'F@X.EDU '] });
  const r = await n.run({ slots: [0, 1, 2] }); assert.deepEqual(sent.map(m => m.to).sort(), ['a@x.edu', 'a@x.edu', 'a@x.edu', 'f@x.edu']);
  assert.equal(r.sent, 4); assert.equal(r.held, 5, 'every other message is held'); assert.ok(Object.values(db.mailLog).filter(e => e.status === 'held').every(e => !['a@x.edu', 'f@x.edu'].includes(e.to)));
  const none = mk({ sendMail: null, allowlist: ['*'] }); const o = await none.n.run({ slots: [0] }); assert.equal(o.outbox, 2); assert.equal(o.sent, 0); assert.equal(none.n.status().provider, 'outbox only');
});
test('nothing published means nothing sent, and old log lines are dropped', async () => {
  const { n, db, clock } = mk(); db.published = null; assert.match((await n.tick()).error, /published/);
  db.published = pub(); db.mailLog.old = { at: clock.t - 20 * 864e5, status: 'sent' }; await n.tick(); assert.equal(db.mailLog.old, undefined);
});
test('status shows counts, the next times and the recent log, and previews one student', async () => {
  const { n } = mk(); await n.tick(); const s = n.status('A@x.edu');
  assert.deepEqual(s.byKind, { repeat_empty: 1, alert_all: 3, watch_empty: 1, normal: 2 }); assert.deepEqual(s.slots, ['09:00', '14:00', '19:00']); assert.equal(s.students, 7); assert.equal(s.recent.length, 2); assert.equal(s.occupancyDate, '2026-05-31');
  assert.equal(s.preview.kind, 'repeat_empty'); assert.deepEqual(s.preview.slots, ['09:00', '14:00', '19:00']); assert.match(s.preview.text, /turn off the lights and AC/); assert.equal(n.status('nobody@x.edu').preview, null);
});
test('Resend sender needs both settings and posts the documented request', async () => {
  assert.equal(N.resendSender({}), null); assert.equal(N.resendSender({ RESEND_API_KEY: 'k' }), null);
  const real = global.fetch; let seen; global.fetch = async (u, o) => { seen = { u, o }; return { ok: true, json: async () => ({ id: 'abc' }) }; };
  try { const id = await N.resendSender({ RESEND_API_KEY: 're_key', MAIL_FROM: 'Twinergy <onboarding@resend.dev>' })({ to: 'a@x.edu', subject: 'S', text: 'T', html: '<p>T</p>', key: '2026-06-02|0|a@x.edu' });
    assert.equal(id, 'abc'); assert.equal(seen.u, 'https://api.resend.com/emails'); assert.equal(seen.o.method, 'POST'); assert.equal(seen.o.headers.Authorization, 'Bearer re_key'); assert.equal(seen.o.headers['Idempotency-Key'], 'twinergy/2026-06-02|0|a@x.edu');
    assert.deepEqual(JSON.parse(seen.o.body), { from: 'Twinergy <onboarding@resend.dev>', to: ['a@x.edu'], subject: 'S', text: 'T', html: '<p>T</p>' });
    global.fetch = async () => ({ ok: false, status: 422 }); await assert.rejects(N.resendSender({ RESEND_API_KEY: 'k', MAIL_FROM: 'f' })({ to: 'a@x.edu', key: 'k' }), /422/);
  } finally { global.fetch = real; }
});

/* ---------- through the server ---------- */
async function boot(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-n-')), sent = [], clock = { t: ist(DAY, 9, 5) };
  const app = createApp(Object.assign({ dataDir: dir, clientId: 'cid', verifyGoogle: async t => ({ email: t.slice(5), name: 'N' }), authLimit: 1000, roster: [{ name: 'Asha Rao', email: 'asha@thapar.edu', room: '101', password_hash: '' }, { name: 'Bir', email: 'bir@thapar.edu', room: '102', password_hash: '' }],
    sendMail: async m => { sent.push(m); }, mailAllowlist: ['*'], mailPauseMs: 0, now: () => clock.t, notifyToken: 'a-long-enough-token-value' }, opts));
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (method, p, { jar, body, headers = {} } = {}) => { const h = Object.assign({}, headers); if (jar && jar.c) h.cookie = jar.c; if (method !== 'GET') h['x-twinergy'] = '1'; let data; if (body !== undefined && method !== 'GET') { h['content-type'] = 'application/json'; data = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers: h, body: data }), sc = r.headers.get('set-cookie'); if (jar && sc) jar.c = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch (e) { /* none */ } return { s: r.status, j }; };
  const as = async (email, role) => { const jar = {}; await call('POST', '/api/auth/google', { jar, body: { token: 'good:' + email } }); if (role) await call('POST', '/api/role', { jar, body: { role } }); return jar; };
  return { app, call, as, sent, clock, close: () => new Promise(r => app.server.close(r)) };
}
const fullPub = () => { const p = pub(); p.blocks = []; for (let f = 1; f <= 8; f++) for (let b = 1; b <= 8; b++) p.blocks.push({ f, b, c: f === 1 && b === 1 ? 'repeat' : 'normal', od: 5, ks: false, fd: ['2026-05-04'], u: 100, cap: 224, days: [['2026-05-31', 100, 5, 80]] }); return p; };

test('publishing keeps the label data and drops anything malformed', async () => {
  const t = await boot();
  try {
    const adm = await t.as('nsingh1_be23@thapar.edu', 'admin'), p = fullPub();
    p.blocks[0].fd = ['2026-05-04', 'nope', '2026-13-45']; p.blocks[0].u = -5; p.blocks[0].cap = 'x'; p.blocks[0].ks = 'yes'; p.blocks[1].c = 'average';
    p.occ = { date: '2026-05-31', rooms: { 101: 4, 999: 5, abc: 1, 102: 150, 103: 55.4 } }; p.win = { from: '2026-05-02', to: '2026-05-31', days: 30 }; p.fault = ['2026-05-03', 'x'];
    assert.equal((await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: p } })).s, 200);
    const d = t.app.db().published; assert.deepEqual(d.blocks[0].fd, ['2026-05-04']); assert.equal(d.blocks[0].u, 0); assert.equal(d.blocks[0].cap, 0); assert.equal(d.blocks[0].ks, false); assert.equal(d.blocks[1].c, null, 'old category names are not accepted');
    assert.deepEqual(d.occ, { date: '2026-05-31', rooms: { 101: 4, 103: 55 } }); assert.deepEqual(d.win, { from: '2026-05-02', to: '2026-05-31', days: 30 }); assert.deepEqual(d.fault, ['2026-05-03']);
    const stu = await t.as('asha@thapar.edu'), b = await t.call('GET', '/api/student/block', { jar: stu });
    assert.equal(b.j.cat, 'repeat'); assert.equal(b.j.winDays, 30); assert.equal(JSON.stringify(b.j).includes('"rooms":{'), false, 'students never receive room occupancy');
  } finally { await t.close(); }
});
test('only administrators can see or run reminders', async () => {
  const t = await boot();
  try {
    const adm = await t.as('nsingh1_be23@thapar.edu', 'admin'), stu = await t.as('asha@thapar.edu');
    assert.equal((await t.call('GET', '/api/admin/notify')).s, 401); assert.equal((await t.call('GET', '/api/admin/notify', { jar: stu })).s, 403); assert.equal((await t.call('POST', '/api/admin/notify/run', { jar: stu, body: {} })).s, 403);
    assert.equal((await t.call('POST', '/api/admin/notify/run', { jar: adm, body: {} })).s, 409, 'nothing published yet');
    await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: fullPub() } }); await t.app.notify.idle();
    const first = t.sent.length; assert.ok(t.sent.some(m => m.to === 'asha@thapar.edu') && first >= 1, 'the first message goes out as soon as results are published');
    assert.equal((await t.call('POST', '/api/admin/notify/run', { jar: adm, body: { slot: 7 } })).s, 400); t.clock.t += 600000;
    const r = await t.call('POST', '/api/admin/notify/run', { jar: adm, body: { slot: 'due' } }); assert.equal(r.s, 202); await t.app.notify.idle();
    const st = (await t.call('GET', '/api/admin/notify?email=asha@thapar.edu', { jar: adm })).j; assert.equal(st.published, true); assert.ok(st.recent.length >= 1); assert.equal(st.preview.kind, 'repeat_empty');
    assert.equal(t.sent.length, first, 'a student is not mailed twice within minutes');
  } finally { await t.close(); }
});
test('the scheduler endpoint needs the token and runs only the slot that is open', async () => {
  const t = await boot();
  try {
    const adm = await t.as('nsingh1_be23@thapar.edu', 'admin'); t.clock.t = ist(DAY, 4, 0); await t.call('POST', '/api/admin/publish', { jar: adm, body: { results: fullPub() } }); await t.app.notify.idle(); const base = t.sent.length;
    assert.equal((await t.call('POST', '/api/notify/tick')).s, 401); assert.equal((await t.call('POST', '/api/notify/tick', { headers: { authorization: 'Bearer wrong-wrong-wrong-wrong' } })).s, 401);
    const ok = { authorization: 'Bearer a-long-enough-token-value' };
    t.clock.t = ist(DAY, 13, 0); const closed = await t.call('POST', '/api/notify/tick', { headers: ok }); assert.equal(closed.s, 202); assert.equal(closed.j.started, false); await t.app.notify.idle(); assert.equal(t.sent.length, base);
    t.clock.t = ist(DAY, 9, 30); const open = await t.call('POST', '/api/notify/tick', { headers: ok }); assert.deepEqual(open.j, { started: true, slots: [0] }); await t.app.notify.idle(); assert.deepEqual(t.sent.slice(base).map(m => m.to), ['asha@thapar.edu']);
  } finally { await t.close(); }
  const off = await boot({ notifyToken: '' }); try { assert.equal((await off.call('POST', '/api/notify/tick', { headers: { authorization: 'Bearer x' } })).s, 404, 'no token set, no endpoint'); } finally { await off.close(); }
});

test('the Gmail sender gets a token, then posts a base64url MIME message from the configured account', async () => {
  const calls = [], fetchImpl = async (u, i) => { calls.push([u, i]); return u.includes('oauth2') ? { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } : { ok: true, json: async () => ({ id: 'm1' }) }; };
  assert.equal(N.gmailSender({}, fetchImpl), null, 'no credentials, no sender');
  const send = N.gmailSender({ GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'sec', GMAIL_REFRESH_TOKEN: 'ref' }, fetchImpl);
  assert.equal(send.from, 'wifi.administrator@gmail.com');
  assert.equal(await send({ to: 'x@thapar.edu', subject: 'Please save electricity \u20b9', text: 'Hello there', html: '<p>Hello there</p>' }), 'm1'); await send({ to: 'y@thapar.edu', subject: 's', text: 't', html: 'h' });
  assert.equal(calls.filter(c => c[0].includes('oauth2')).length, 1, 'the access token is reused');
  const tokenBody = new URLSearchParams(calls[0][1].body); assert.equal(tokenBody.get('grant_type'), 'refresh_token'); assert.equal(tokenBody.get('refresh_token'), 'ref');
  const post = calls[1]; assert.match(post[0], /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/send$/); assert.equal(post[1].headers.Authorization, 'Bearer tok');
  const raw = JSON.parse(post[1].body).raw; assert.ok(!/[+/=]/.test(raw), 'base64url'); const mime = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(mime, /^From: Twinergy <wifi\.administrator@gmail\.com>/); assert.match(mime, /\r\nTo: x@thapar\.edu\r\n/); assert.match(mime, /Subject: =\?UTF-8\?B\?/); assert.match(mime, /multipart\/alternative/);
  const parts = mime.split(/--twinergy_\w+/).filter(p => p.includes('base64')); assert.equal(Buffer.from(parts[0].split('\r\n\r\n')[1].replace(/\s+/g, ''), 'base64').toString(), 'Hello there');
  const bad = N.gmailSender({ GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'sec', GMAIL_REFRESH_TOKEN: 'ref' }, async () => ({ ok: false, status: 400 })); await assert.rejects(bad({ to: 'a@b.c', subject: 's', text: 't', html: 'h' }), /refused/);
});
test('publishing mails the repeat offenders at once, and the next slot does not repeat it', async () => {
  const { n, sent, clock } = mk(); clock.t = ist(DAY, 8, 0);
  const r = await n.onPublish(); assert.equal(r.failed, 0); assert.equal(sent.length, 3, 'only the students in the repeat offender block'); assert.deepEqual(sent.map(m => m.to).sort(), ['a@x.edu', 'b@x.edu', 'c@x.edu']);
  clock.t = ist(DAY, 9, 5); await n.tick(); assert.equal(sent.length, 4, 'the 9:00 slot adds only the empty room in the watch block; the repeat offenders are not mailed again within the gap');
  clock.t = ist(DAY, 14, 5); await n.tick(); assert.ok(sent.length > 3, 'later slots carry on'); await n.onPublish(); const after = sent.length; await n.onPublish(); assert.equal(sent.length, after, 'publishing twice in a day does not mail twice');
});
