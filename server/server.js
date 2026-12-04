/* Twinergy server: serves the site and a small JSON API (Google sign-in, roles, student blocks, admin tools).
 * No dependencies. Data lives in one JSON file under DATA_DIR (put DATA_DIR on a persistent disk when hosting).
 *   GOOGLE_CLIENT_ID   OAuth client id (public value) used to check Google sign-ins
 *   ADMIN_EMAILS       comma list, defaults to the three administrators
 *   ROSTER_FILE        CSV of the institute's room allocation: name,email,roll_number,room,password_hash (roll_number is only for the office to read) (default server/roster/hostelA-roster.csv)
 *   DATA_DIR           where db.json and the floor map are kept (default server/data)
 *   ALLOWED_ORIGINS    optional comma list of extra site addresses allowed to call the API (a front end that proxies /api here)
 *   NODE_ENV=production turns on Secure cookies and disables the dev login
 *   DEV_LOGIN=1        local testing only: lets you sign in without Google (ignored in production)
 *   Reminder emails: RESEND_API_KEY, MAIL_FROM, MAIL_ALLOWLIST, NOTIFY_TOKEN, NOTIFY_AUTO (see server/notify.js)
 */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { createNotifier, EMPTY_BELOW } = require('./notify.js');

const ROOT = path.join(__dirname, '..');
const DEFAULT_ADMINS = ['nsingh1_be23@thapar.edu', 'akansal_be23@thapar.edu', 'ananyasingh1852004@gmail.com', 'wifi.administrator@gmail.com'];
const ADMIN_NAMES = { 'wifi.administrator@gmail.com': 'Admin' };           // shown at the top left instead of the Google profile name
const FLOORS = 8, PER_FLOOR = 58, BLOCK = 8, BLOCKS = Math.ceil(PER_FLOOR / BLOCK), MAX_PER_ROOM = 4;
const STATIC_OK = new Set(['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'vendor', 'fonts', 'assets', 'models', 'sample-data']);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.csv': 'text/csv; charset=utf-8', '.xlsx': 'application/octet-stream', '.pdf': 'application/pdf' };
const norm = e => String(e || '').trim().toLowerCase();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

/** 755 -> floor 7, number 55, block 7 (rooms 749-756). Returns null for anything that is not a room of Hostel A. */
function blockOf(room) {
  if (typeof room !== 'string' && !Number.isInteger(room)) return null;
  const s = String(room).trim();
  if (!/^[1-9]\d{2}$/.test(s)) return null;
  const floor = +s[0], n = +s.slice(1);
  if (floor < 1 || floor > FLOORS || n < 1 || n > PER_FLOOR) return null;
  const idx = Math.ceil(n / BLOCK), lo = (idx - 1) * BLOCK + 1, hi = Math.min(PER_FLOOR, idx * BLOCK);
  return { room: s, floor, n, idx, id: `F${floor}B${idx}`, rooms: `${floor * 100 + lo}–${floor * 100 + hi}`, nRooms: hi - lo + 1 };
}

async function googleVerify(token, clientId) {
  if (!clientId) throw new Error('not configured');
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('rejected');
  const t = await r.json();
  if ((t.aud !== clientId && t.azp !== clientId) || !t.email || String(t.email_verified) !== 'true' || !/\bemail\b/.test(t.scope || '')) throw new Error('rejected');
  let name = t.email.split('@')[0];
  try { const u = await (await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) })).json(); if (u && typeof u.name === 'string') name = u.name; } catch (e) { /* name is optional */ }
  return { email: norm(t.email), name };
}

/* ---------- roster + passwords ---------- */
const DOMAIN = 'thapar.edu';
const emailDomain = e => { const m = /^[^@\s]+@([^@\s]+)$/.exec(e); return m ? m[1] : ''; };
function parseCsv(text) {                                                                   // quotes, commas and newlines inside quotes
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x.trim())) rows.push(row); return rows;
}
/** email -> { name, room, hash }. Bad rows (wrong domain, bad room, duplicate email) are skipped and counted, never trusted.
 *  Administrators may sit in the roster with any email domain; everyone else needs @thapar.edu. */
function loadRoster(src, admins = []) {
  const map = new Map(), skipped = [];
  const rows = Array.isArray(src) ? src : (() => { const r = parseCsv(String(src || '').replace(/^﻿/, '')); const h = (r.shift() || []).map(x => x.trim().toLowerCase()); return r.map(c => Object.fromEntries(h.map((k, i) => [k, (c[i] || '').trim()]))); })();
  for (const r of rows) {
    const email = norm(r.email), blk = blockOf(r.room);
    if ((emailDomain(email) !== DOMAIN && !admins.includes(email)) || !blk || map.has(email)) { skipped.push(email || '(blank)'); continue; }
    map.set(email, { name: String(r.name || email.split('@')[0]).slice(0, 80), room: blk.room, hash: r.password_hash || '' });
  }
  return { map, skipped };
}
const DUMMY_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(32);
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(String(pw), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));
/** Format: scrypt$<salt hex>$<key hex>. Spends the same work for unknown accounts, so timing does not reveal who exists. */
async function checkPassword(pw, stored) {
  const good = /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(stored || ''), p = (good ? stored : DUMMY_HASH).split('$');
  const key = await scrypt(pw, Buffer.from(p[1], 'hex')), want = Buffer.from(p[2], 'hex');
  return good && crypto.timingSafeEqual(key, want);
}
async function hashPassword(pw) { const salt = crypto.randomBytes(16); return 'scrypt$' + salt.toString('hex') + '$' + (await scrypt(pw, salt)).toString('hex'); }

function createApp(opts = {}) {
  const env = process.env, prod = env.NODE_ENV === 'production';
  const cfg = {
    dataDir: opts.dataDir || env.DATA_DIR || path.join(__dirname, 'data'),
    clientId: opts.clientId != null ? opts.clientId : env.GOOGLE_CLIENT_ID || '',
    admins: (opts.admins || (env.ADMIN_EMAILS ? env.ADMIN_EMAILS.split(',') : DEFAULT_ADMINS)).map(norm).filter(Boolean),
    devLogin: !prod && (opts.devLogin != null ? opts.devLogin : env.DEV_LOGIN === '1'),
    secure: opts.secure != null ? opts.secure : prod,
    trustProxy: opts.trustProxy != null ? opts.trustProxy : env.TRUST_PROXY === '1',
    origins: (opts.origins || (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',') : [])).map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),   // extra site addresses allowed to call the API (e.g. a front end that proxies /api here)
    rosterFile: opts.rosterFile || env.ROSTER_FILE || path.join(__dirname, 'roster', 'hostelA-roster.csv'),
    verify: opts.verifyGoogle || googleVerify,
    idleMs: opts.idleMs || 2 * 3600e3, absMs: opts.absMs || 12 * 3600e3,
    maxMap: opts.maxMap || 8 * 1024 * 1024, authLimit: opts.authLimit || 10, apiLimit: opts.apiLimit || 300,
  };
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const dbFile = path.join(cfg.dataDir, 'db.json');
  let db = { users: {}, sessions: {}, published: null, issues: [], floormap: null, mailLog: {} };
  try { db = Object.assign(db, JSON.parse(fs.readFileSync(dbFile, 'utf8'))); } catch (e) { /* first run */ }
  function save() { const tmp = dbFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, dbFile); }
  const ISSUE_TO = ['nsingh1_be23@thapar.edu', 'wifi.administrator@gmail.com'];
  const isAdmin = email => cfg.admins.includes(norm(email));
  let roster = { map: new Map(), skipped: [] };
  try { roster = loadRoster(opts.roster || fs.readFileSync(cfg.rosterFile, 'utf8'), cfg.admins); } catch (e) { console.error('Roster not loaded (' + e.message + '): only administrators can sign in.'); }
  if (roster.skipped.length) console.error(`Roster: ${roster.skipped.length} row(s) skipped (wrong domain, bad room or duplicate email).`);
  const passwordLogin = [...roster.map.values()].some(r => r.hash);
  /** Who may use the site: the administrators, and students whose official @thapar.edu address is on the room allocation list. */
  const eligible = email => isAdmin(email) || (emailDomain(norm(email)) === DOMAIN && roster.map.has(norm(email)));
  const notifier = createNotifier({ db: () => db, save, roster: () => roster, blockOf, admins: cfg.admins, env: opts.env || env, sendMail: opts.sendMail, now: opts.now, allowlist: opts.mailAllowlist, pauseMs: opts.mailPauseMs });
  const tickToken = opts.notifyToken !== undefined ? opts.notifyToken : env.NOTIFY_TOKEN || '';

  /* ---------- helpers ---------- */
  class HttpErr extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra; } }
  const hits = new Map();
  function limit(key, max, windowMs, msg, peek) {                                              // peek: check only, record nothing (used for failed-login counting)
    const now = Date.now(); let a = hits.get(key); if (!a) hits.set(key, a = []);
    while (a.length && now - a[0] > windowMs) a.shift();
    if (a.length >= max) throw new HttpErr(429, msg || 'Too many requests. Please wait a moment and try again.');
    if (!peek) a.push(now);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
  }
  const ipOf = req => (cfg.trustProxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || '?';
  const isHttps = req => cfg.secure || (cfg.trustProxy && req.headers['x-forwarded-proto'] === 'https');
  function cookieOf(req, name) { const m = String(req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '=')); return m ? m.slice(name.length + 1) : ''; }
  function headers(res, extra) {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com; frame-src https://accounts.google.com; img-src 'self' data: blob: https://*.googleusercontent.com; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; font-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if (extra) for (const k in extra) res.setHeader(k, extra[k]);
  }
  function send(req, res, code, obj, extra) {
    const body = JSON.stringify(obj); headers(res, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra));
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    res.writeHead(code); res.end(req.method === 'HEAD' ? undefined : body);
  }
  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0, dead = false;
      req.on('data', c => { if (dead) return; n += c.length; if (n > max) { dead = true; reject(new HttpErr(413, 'File or request too large.')); req.resume(); } else chunks.push(c); });
      req.on('end', () => { if (!dead) resolve(Buffer.concat(chunks)); });
      req.on('error', () => { if (!dead) reject(new HttpErr(400, 'Bad request.')); });
    });
  }
  async function readJson(req, max = 256 * 1024) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { req.resume(); throw new HttpErr(415, 'Send JSON.'); }
    const b = await readBody(req, max); if (!b.length) return {};
    try { const o = JSON.parse(b.toString('utf8')); if (o === null || typeof o !== 'object' || Array.isArray(o)) throw 0; return o; } catch (e) { throw new HttpErr(400, 'Invalid JSON.'); }
  }

  /* ---------- sessions ---------- */
  /* The cookie carries a signed copy of the login (who, when, role), so a restart that wipes the data folder does not sign anyone out. */
  const SECRET = Buffer.from((opts.env || env).SESSION_SECRET || crypto.randomBytes(32).toString('hex'));
  const sign = body => crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const makeToken = (id, email, created, role) => { const body = [id, created, role || '-', Buffer.from(email).toString('base64url')].join('.'); return body + '.' + sign(body); };
  function readToken(raw) {
    const a = String(raw || '').split('.'); if (a.length !== 5) return null;
    const body = a.slice(0, 4).join('.'), want = Buffer.from(sign(body)), got = Buffer.from(a[4]);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    const created = +a[1]; if (!Number.isFinite(created)) return null;
    return { id: a[0], created, role: a[2] === '-' ? null : a[2], email: Buffer.from(a[3], 'base64url').toString() };
  }
  function setSessionCookie(req, res, token) {
    const parts = [`tw_sid=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${Math.floor(cfg.absMs / 1000)}`]; if (isHttps(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }
  function newSession(req, res, email, role) {
    const old = readToken(cookieOf(req, 'tw_sid')); if (old) delete db.sessions[sha(old.id)];  // never reuse an id across a login
    const id = crypto.randomBytes(24).toString('base64url'), now = Date.now();
    db.sessions[sha(id)] = { email, created: now, last: now };
    setSessionCookie(req, res, makeToken(id, email, now, role)); save();
  }
  function clearCookie(req, res) { res.setHeader('Set-Cookie', `tw_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isHttps(req) ? '; Secure' : ''}`); }
  function session(req) {
    const t = readToken(cookieOf(req, 'tw_sid')); if (!t) return null;
    const k = sha(t.id), now = Date.now(); let s = db.sessions[k];
    if (db.revoked && db.revoked[k]) return null;
    if (now - t.created > cfg.absMs) { delete db.sessions[k]; return null; }
    if (!s) {                                                                                   // the server restarted: rebuild this login from the signed cookie
      if (!eligible(t.email)) return null;
      s = db.sessions[k] = { email: t.email, created: t.created, last: now };
    }
    if (now - s.last > cfg.idleMs) { delete db.sessions[k]; (db.revoked || (db.revoked = {}))[k] = now + cfg.absMs; save(); return null; }
    if (now - s.last > 60e3) { s.last = now; save(); }
    if (!eligible(s.email)) return null;
    let user = db.users[s.email];
    if (!user) {
      const r = roster.map.get(s.email), admin = isAdmin(s.email);
      user = db.users[s.email] = { email: s.email, name: String(ADMIN_NAMES[s.email] || (r ? r.name : s.email.split('@')[0])).slice(0, 80), created: now, room: r ? r.room : undefined, role: admin ? (t.role === 'admin' || t.role === 'student' ? t.role : null) : 'student' };
      save();
    }
    return { key: k, user, token: t };
  }
  function need(req) { const s = session(req); if (!s) throw new HttpErr(401, 'Please sign in.'); return s; }
  function needAdmin(req) { const s = need(req); if (!isAdmin(s.user.email)) throw new HttpErr(403, 'Administrators only.'); return s; }
  function needStudent(req) { const s = need(req); if (s.user.role !== 'student') throw new HttpErr(403, 'Switch to the Student role first.'); return s; }
  function userView(u) {
    const admin = isAdmin(u.email), b = u.room ? blockOf(u.room) : null;
    return { email: u.email, name: u.name, allowedRole: admin ? 'admin' : 'student', allowedRoles: admin ? ['admin', 'student'] : ['student'], role: u.role || null, room: u.room || null, roomLocked: roster.map.has(u.email), block: b ? { id: b.id, floor: b.floor, index: b.idx, rooms: b.rooms } : null };
  }
  function login(req, res, email, name) {
    email = norm(email); if (!/^[^@\s]{1,64}@[^@\s]{1,255}$/.test(email) || email.length > 254) throw new HttpErr(400, 'Invalid email.');
    if (!eligible(email)) throw new HttpErr(403, emailDomain(email) === DOMAIN ? 'Your email is not on the hostel room allocation list. Contact the hostel office.' : 'Only @thapar.edu accounts can sign in.');
    const r = roster.map.get(email), u = db.users[email] || (db.users[email] = { email, name: '', created: Date.now() });
    u.name = String(ADMIN_NAMES[email] || (r ? r.name : name || u.name || email.split('@')[0])).slice(0, 80); u.lastLogin = Date.now();
    if (r) u.room = r.room;                                                                    // the official allocation always wins over anything stored earlier
    if (isAdmin(email)) u.role = u.role === 'admin' ? 'admin' : null; else u.role = 'student';
    newSession(req, res, email, u.role); return u;
  }

  /* ---------- publish validation ---------- */
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  function cleanPublish(p) {
    const bad = m => { throw new HttpErr(400, 'Invalid results: ' + m); };
    if (!p || typeof p !== 'object') bad('missing');
    if (!['day', 'month'].includes(p.gran)) bad('gran');
    if (!num(p.rate, 0, 1000) || !num(p.baselineDay, 0, 1000) || !isDate(p.from) || !isDate(p.to)) bad('meta');
    if (!Array.isArray(p.blocks) || !p.blocks.length || p.blocks.length > FLOORS * BLOCKS) bad('blocks');
    const seen = new Set(), blocks = p.blocks.map(b => {
      if (!b || !Number.isInteger(b.f) || !Number.isInteger(b.b) || b.f < 1 || b.f > FLOORS || b.b < 1 || b.b > BLOCKS) bad('block id');
      const k = b.f + '-' + b.b; if (seen.has(k)) bad('duplicate block'); seen.add(k);
      if (!Array.isArray(b.days) || b.days.length > 400) bad('days');
      const cat = ['repeat', 'watch', 'normal'].includes(b.c) ? b.c : null, od = Number.isInteger(b.od) && b.od >= 0 && b.od <= 400 ? b.od : 0;
      const fd = Array.isArray(b.fd) ? b.fd.filter(isDate).slice(0, 62) : [], u = num(b.u, 0, 1e5) ? +b.u.toFixed(1) : 0, cap = num(b.cap, 0, 1e5) ? +b.cap.toFixed(1) : 0;
      return { f: b.f, b: b.b, c: cat, od, ks: b.ks === true, fd, u, cap, days: b.days.map(d => { if (!Array.isArray(d) || !isDate(d[0]) || !num(d[1], 0, 1e6) || !num(d[2], 0, 1e6) || !num(d[3], 0, 100)) bad('day row'); return [d[0], +d[1].toFixed(2), +d[2].toFixed(2), Math.round(d[3])]; }) };
    });
    const out = { hostel: String(p.hostel || 'Agira Hall').slice(0, 60), gran: p.gran, rate: p.rate, baselineDay: p.baselineDay, from: p.from, to: p.to, demo: !!p.demo, blocks };
    if (p.win && isDate(p.win.from) && isDate(p.win.to) && Number.isInteger(p.win.days) && p.win.days > 0 && p.win.days <= 366) out.win = { from: p.win.from, to: p.win.to, days: p.win.days };
    if (Array.isArray(p.fault)) out.fault = p.fault.filter(isDate).slice(0, 62);
    if (p.occ && isDate(p.occ.date) && p.occ.rooms && typeof p.occ.rooms === 'object') {                     // how occupied each room was on the latest day, kept for the reminders only
      const rooms = {}; for (const [k, v] of Object.entries(p.occ.rooms)) { if (blockOf(k) && num(v, 0, 100)) rooms[k] = Math.round(v); }
      out.occ = { date: p.occ.date, rooms };
    }
    return out;
  }
  function sniff(b) {
    if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['image/jpeg', 'jpg'];
    if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return ['image/webp', 'webp'];
    return null;
  }

  /* ---------- routes ---------- */
  async function api(req, res, url) {
    const p = url.pathname.replace(/\/+$/, ''), m = req.method;
    if (m !== 'GET' && m !== 'HEAD') {                                                         // CSRF: same-origin requests only
      if (req.headers['x-twinergy'] !== '1') throw new HttpErr(403, 'Blocked.');
      const o = req.headers.origin; if (o && o !== `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}` && !cfg.origins.includes(o)) throw new HttpErr(403, 'Blocked.');
    }
    limit('api:' + ipOf(req), cfg.apiLimit, 60e3);
    const only = (...ms) => { if (!ms.includes(m)) throw new HttpErr(405, 'Method not allowed.', { allow: ms.join(', ') }); };

    if (p === '/api/config') { only('GET'); return send(req, res, 200, { googleClientId: cfg.clientId || null, devLogin: cfg.devLogin, passwordLogin, domain: '@' + DOMAIN }); }
    if (p === '/api/auth/google') {
      only('POST'); limit('auth:' + ipOf(req), cfg.authLimit, 15 * 60e3);
      const b = await readJson(req); if (typeof b.token !== 'string' || b.token.length < 10 || b.token.length > 4096) throw new HttpErr(400, 'Missing token.');
      let who; try { who = await cfg.verify(b.token, cfg.clientId); } catch (e) { throw new HttpErr(401, 'Google sign-in could not be verified.'); }
      return send(req, res, 200, { user: userView(login(req, res, who.email, who.name)) });
    }
    if (p === '/api/auth/password') {
      only('POST'); limit('auth:' + ipOf(req), cfg.authLimit, 15 * 60e3);
      const b = await readJson(req); if (typeof b.email !== 'string' || typeof b.password !== 'string' || b.email.length > 254 || b.password.length < 1 || b.password.length > 200) throw new HttpErr(400, 'Enter your email and password.');
      if (!passwordLogin) throw new HttpErr(503, 'Password sign-in is not switched on yet. Use Continue with Google.');
      const email = norm(b.email), r = roster.map.get(email), lockKey = 'pw:' + email, lockMsg = 'Too many wrong passwords for this account. Try again in 15 minutes.';
      if (r) limit(lockKey, 5, 15 * 60e3, lockMsg, true);                                      // per-account lockout, counts failures only
      const ok = await checkPassword(b.password, r && r.hash);
      if (!ok || !r) { if (r) limit(lockKey, 5, 15 * 60e3, lockMsg); throw new HttpErr(401, 'Email or password is incorrect.'); }
      return send(req, res, 200, { user: userView(login(req, res, email, r.name)) });
    }
    if (p === '/api/auth/dev') {
      if (!cfg.devLogin) throw new HttpErr(404, 'Not found.');
      only('POST'); limit('authdev:' + ipOf(req), cfg.authLimit * 10, 15 * 60e3); const b = await readJson(req);
      return send(req, res, 200, { user: userView(login(req, res, b.email, b.name)) });
    }
    if (p === '/api/auth/logout') {
      only('POST'); const t = readToken(cookieOf(req, 'tw_sid')); if (t) { delete db.sessions[sha(t.id)]; (db.revoked || (db.revoked = {}))[sha(t.id)] = Date.now() + cfg.absMs; for (const k of Object.keys(db.revoked)) if (db.revoked[k] < Date.now()) delete db.revoked[k]; save(); } clearCookie(req, res); return send(req, res, 200, { ok: true });
    }
    if (p === '/api/me') { only('GET'); return send(req, res, 200, { user: userView(need(req).user) }); }
    if (p === '/api/role') {
      only('POST'); const s = need(req), b = await readJson(req);
      if (!(isAdmin(s.user.email) ? ['admin', 'student'] : ['student']).includes(b.role)) throw new HttpErr(403, 'That role is not available for this account.');
      s.user.role = b.role; save(); setSessionCookie(req, res, makeToken(s.token.id, s.user.email, s.token.created, b.role)); return send(req, res, 200, { user: userView(s.user) });
    }
    if (p === '/api/student/room') {
      only('POST'); const s = needStudent(req), b = await readJson(req), blk = blockOf(b.room);
      if (!blk) throw new HttpErr(400, 'That room number does not exist in Hostel A. Use a number like 755 (floors 1 to 8, rooms 01 to 58).');
      if (roster.map.has(s.user.email)) throw new HttpErr(409, 'Your room comes from the official hostel allocation and cannot be changed here.');
      if (s.user.room) throw new HttpErr(409, 'Your room is already saved and cannot be changed here. Ask an administrator.');
      limit('room:' + s.user.email, 10, 3600e3);
      if (Object.values(db.users).filter(u => u.room === blk.room).length >= MAX_PER_ROOM) throw new HttpErr(409, 'That room already has the maximum number of residents registered.');
      s.user.room = blk.room; save(); return send(req, res, 200, { user: userView(s.user) });
    }
    if (p === '/api/student/block') {
      only('GET'); const s = needStudent(req); if (!s.user.room) throw new HttpErr(409, 'Enter your room number first.');
      const blk = blockOf(s.user.room), pub = db.published;                                   // the block always comes from the session, never from the request
      const out = { block: { id: blk.id, floor: blk.floor, index: blk.idx, rooms: blk.rooms, nRooms: blk.nRooms }, published: !!pub };
      if (pub) { const e = pub.blocks.find(x => x.f === blk.floor && x.b === blk.idx); Object.assign(out, { meta: { hostel: pub.hostel, gran: pub.gran, rate: pub.rate, baselineDay: pub.baselineDay, from: pub.from, to: pub.to, demo: pub.demo, publishedAt: pub.publishedAt }, days: e ? e.days : [], cat: e ? e.c || null : null, offDays: e ? e.od || 0 : 0, streak: !!(e && e.ks), winDays: pub.win ? pub.win.days : 30 });
        const pct = pub.occ && pub.occ.rooms ? pub.occ.rooms[s.user.room] : undefined;
        out.roomFlag = !!(e && e.c === 'repeat' && pct != null && pct < EMPTY_BELOW);          // this student's own room looked empty in the occupancy results while the block is a repeat offender
      }
      return send(req, res, 200, out);
    }
    if (p === '/api/admin/publish') {
      const s = needAdmin(req);
      if (m === 'GET') return send(req, res, 200, { published: db.published ? { publishedAt: db.published.publishedAt, by: db.published.by, from: db.published.from, to: db.published.to, demo: db.published.demo, blocks: db.published.blocks.length } : null });
      only('POST'); const b = await readJson(req, 2 * 1024 * 1024), clean = cleanPublish(b.results);
      db.published = Object.assign(clean, { publishedAt: Date.now(), by: s.user.email }); save();
      notifier.onPublish().catch(e => console.error('reminders:', e && e.message));                 // the first messages go out now
      return send(req, res, 200, { ok: true, publishedAt: db.published.publishedAt, blocks: clean.blocks.length });
    }
    if (p === '/api/admin/issues') {
      const s = needAdmin(req);
      if (m === 'GET') return send(req, res, 200, { issues: db.issues.slice(-100).reverse() });
      only('POST'); const b = await readJson(req), room = typeof b.room === 'string' ? b.room.trim().toUpperCase() : '', note = String(b.note || '').trim().slice(0, 300);
      if (!blockOf(room)) throw new HttpErr(400, 'Enter a room number from Hostel A, like 755.');
      if (db.issues.length >= 5000) db.issues.shift();
      const it = { id: crypto.randomBytes(6).toString('hex'), room, note, by: s.user.email, at: Date.now() }; db.issues.push(it); save();
      notifier.mailIssue(it, `${s.user.name} (${s.user.email})`, ISSUE_TO).catch(e => console.error('issue mail:', e && e.message));
      return send(req, res, 201, { issue: it });
    }
    if (p === '/api/admin/floormap/status') { needAdmin(req); only('GET'); const f = db.floormap; return send(req, res, 200, { uploaded: !!f, at: f && f.at, by: f && f.by, size: f && f.size, mime: f && f.mime }); }
    if (p === '/api/admin/floormap') {
      const s = needAdmin(req);
      if (m === 'GET' || m === 'HEAD') {
        const f = db.floormap; if (!f) throw new HttpErr(404, 'No floor map has been uploaded yet.');
        let data; try { data = fs.readFileSync(path.join(cfg.dataDir, f.file)); } catch (e) { throw new HttpErr(404, 'The floor map file is missing on the server.'); }
        headers(res, { 'Content-Type': f.mime, 'Content-Length': data.length, 'Cache-Control': 'private, no-store', 'Content-Disposition': `inline; filename="floor-map.${f.file.split('.').pop()}"`, 'Content-Security-Policy': "default-src 'none'; sandbox" });
        res.writeHead(200); return res.end(m === 'HEAD' ? undefined : data);
      }
      only('POST');                                                                          // no PUT, PATCH or DELETE exist
      if (db.floormap) { req.resume(); throw new HttpErr(409, 'The floor map has already been uploaded and cannot be replaced.'); }
      const buf = await readBody(req, cfg.maxMap), kind = sniff(buf);
      if (buf.length < 1024) throw new HttpErr(400, 'That file is too small to be a floor map.');
      if (!kind) throw new HttpErr(415, 'Upload a PNG, JPEG or WebP image.');
      if (db.floormap) throw new HttpErr(409, 'The floor map has already been uploaded and cannot be replaced.');   // another upload finished while this one was arriving
      const file = `floormap-${crypto.randomBytes(8).toString('hex')}.${kind[1]}`;
      fs.writeFileSync(path.join(cfg.dataDir, file), buf, { flag: 'wx', mode: 0o600 });
      db.floormap = { file, mime: kind[0], size: buf.length, at: Date.now(), by: s.user.email }; save();
      return send(req, res, 201, { ok: true, size: buf.length, at: db.floormap.at });
    }
    if (p === '/api/admin/notify') {
      needAdmin(req); only('GET'); return send(req, res, 200, notifier.status(url.searchParams.get('email')));
    }
    if (p === '/api/admin/notify/run') {
      const s = needAdmin(req); only('POST'); const b = await readJson(req); limit('notify:' + s.user.email, 12, 3600e3, 'Too many reminder runs. Try again later.');
      const slots = b.slot === 'due' || b.slot == null ? undefined : Number.isInteger(b.slot) && b.slot >= 0 && b.slot <= 2 ? [b.slot] : null;
      if (slots === null) throw new HttpErr(400, 'slot must be 0, 1, 2 or "due".');
      if (!db.published) throw new HttpErr(409, 'Publish the results first.');
      notifier.run({ slots, force: b.force === true }).catch(e => console.error('reminders:', e && e.message));
      return send(req, res, 202, { started: true });
    }
    if (p === '/api/notify/tick') {                                                         // for a scheduler: Authorization: Bearer <NOTIFY_TOKEN>
      only('POST'); if (!tickToken || tickToken.length < 16) throw new HttpErr(404, 'Not found.');
      limit('tick:' + ipOf(req), 30, 3600e3, 'Too many requests.');
      const given = Buffer.from(sha(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''))), want = Buffer.from(sha(tickToken));
      if (!crypto.timingSafeEqual(given, want)) throw new HttpErr(401, 'Not allowed.');
      if (!db.published) return send(req, res, 200, { slots: [], note: 'Nothing published yet.' });
      const slots = notifier.dueSlots(); notifier.run({}).catch(e => console.error('reminders:', e && e.message));
      return send(req, res, 202, { started: slots.length > 0, slots });
    }
    throw new HttpErr(404, 'Not found.');
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { headers(res, { Allow: 'GET, HEAD' }); res.writeHead(405); return res.end(); }
    let rel; try { rel = decodeURIComponent(url.pathname); } catch (e) { rel = ''; }
    if (rel === '/' || rel === '') rel = '/index.html';
    const parts = rel.split('/').filter(Boolean);
    if (!parts.length || rel.includes('\0') || parts.some(x => x.startsWith('.') || x === '..') || !STATIC_OK.has(parts[0])) { headers(res); res.writeHead(404); return res.end('Not found'); }
    const file = path.resolve(ROOT, ...parts);
    if (!file.startsWith(ROOT + path.sep)) { headers(res); res.writeHead(404); return res.end('Not found'); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { headers(res); res.writeHead(404); return res.end('Not found'); }
      headers(res, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
      if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
      res.writeHead(200); if (req.method === 'HEAD') return res.end(); fs.createReadStream(file).pipe(res);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (!req.url || req.url.length > 2048) throw new HttpErr(414, 'URL too long.');
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') await api(req, res, url); else serveStatic(req, res, url);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpErr) return send(req, res, e.code, { error: e.message }, e.extra && e.extra.allow ? { Allow: e.extra.allow } : undefined);
      console.error('server error:', e && e.message); send(req, res, 500, { error: 'Something went wrong on the server.' });
    }
  });
  server.requestTimeout = 30e3; server.headersTimeout = 10e3; server.maxHeadersCount = 50;
  return { server, cfg, db: () => db, save, roster: roster.map, notify: notifier };
}

module.exports = { createApp, blockOf, DEFAULT_ADMINS, hashPassword, loadRoster, parseCsv };
if (require.main === module) {
  const app = createApp(), port = +process.env.PORT || 8080;
  if (process.env.NOTIFY_AUTO !== '0') setInterval(() => app.notify.tick().catch(e => console.error('reminders:', e && e.message)), 60e3).unref();
  app.server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Twinergy on http://localhost:${port}` + (app.cfg.clientId ? '' : ' (GOOGLE_CLIENT_ID not set: Google sign-in is off)') + (app.cfg.devLogin ? ' [DEV LOGIN ON]' : '')));
}
