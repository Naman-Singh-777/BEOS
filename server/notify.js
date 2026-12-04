/* Reminder emails to the students in the published blocks. No dependencies.
 * Who gets what (decided by the block's label and whether the student's room was empty on the latest day):
 *   Repeat offender block, room empty : "turn off the lights and AC" three times a day (9:00, 14:00, 19:00)
 *   Watch block, room empty           : the same message once a day (9:00)
 *   Repeat offender or Watch block, room in use : "PLEASE SAVE ELECTRICITY ..." once a day (14:00)
 *   Normal block                      : how much the block saved each day, and to keep it up, once a day (19:00)
 * Times are India time. Nothing leaves the server unless MAIL_PROVIDER is set up AND the address is in MAIL_ALLOWLIST;
 * everything else is only written to the outbox log. Settings (environment):
 *   GMAIL_CLIENT_ID (or GOOGLE_CLIENT_ID), GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_USER
 *                               send from a Gmail account through the Gmail API over HTTPS (default sender wifi.administrator@gmail.com)
 *   RESEND_API_KEY, MAIL_FROM   or send through Resend's HTTPS API (Render's free plan blocks SMTP, so both use HTTPS)
 *   MAIL_ALLOWLIST              comma list of addresses that may receive real mail, or * for everyone (default: the administrators)
 *   NOTIFY_TOKEN                lets a scheduler call POST /api/notify/tick (Authorization: Bearer <token>)
 *   NOTIFY_AUTO=0               turns off the clock check that runs every minute inside the server (on by default)
 * When results are published, every student in a labelled block gets a first message straight away. The time slots follow. */
'use strict';

const SLOT_HOURS = [9, 14, 19];                                   // India time
const SLOTS_BY_KIND = { repeat_empty: [0, 1, 2], watch_empty: [0], alert_all: [1], normal: [2] };
const EMPTY_BELOW = 10;                                           // a room occupied less than this share (%) of the day counts as unoccupied
const GRACE_MIN = 180;                                            // a slot still runs if the clock check comes this late
const TZ_MIN = 330;                                               // India time is UTC+5:30
const KEEP_DAYS = 14;
const GAP_MIN = 150;                                              // one student never gets two messages closer than this
const SIGN = 'Twinergy\nCoE | DSAI, Thapar Institute';
const SAVE_LINE = 'PLEASE SAVE ELECTRICITY AND SWITCH OFF LIGHTS AND ACS WHEN U LEAVE THE ROOM.';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const local = (ms, tz = TZ_MIN) => new Date(ms + tz * 60000);
const istDate = (ms, tz) => local(ms, tz).toISOString().slice(0, 10);
const nice = iso => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nf = (n, d = 0) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: d });
const first = name => { const w = String(name || '').trim().split(/\s+/)[0] || 'there'; return w[0].toUpperCase() + w.slice(1).toLowerCase(); };

/** which slots (0, 1, 2) are open at this moment */
function dueSlots(ms, tz = TZ_MIN, grace = GRACE_MIN) {
  const d = local(ms, tz), min = d.getUTCHours() * 60 + d.getUTCMinutes();
  return SLOT_HOURS.map((h, i) => (min >= h * 60 && min < h * 60 + grace ? i : -1)).filter(i => i >= 0);
}
function kindOf(label, unoccupied) {
  if (label === 'repeat') return unoccupied ? 'repeat_empty' : 'alert_all';
  if (label === 'watch') return unoccupied ? 'watch_empty' : 'alert_all';
  if (label === 'normal') return 'normal';
  return null;
}
/** everyone on the roster whose block has a label in the published results */
function recipients(pub, rosterMap, blockOf) {
  const blocks = new Map(pub.blocks.map(b => [b.f + '-' + b.b, b])), out = [];
  for (const [email, r] of rosterMap) {
    const blk = blockOf(r.room), b = blk && blocks.get(blk.floor + '-' + blk.idx); if (!b || !b.c) continue;
    const pct = pub.occ && pub.occ.rooms ? pub.occ.rooms[r.room] : undefined, unoccupied = pct != null && pct < EMPTY_BELOW;
    out.push({ email, name: r.name, room: r.room, floor: blk.floor, block: blk.idx, nRooms: blk.nRooms, label: b.c, flags: b.od || 0, avgUnits: b.u || 0, capUnits: b.cap || 0, unoccupied, occPct: pct == null ? null : pct, kind: kindOf(b.c, unoccupied) });
  }
  return out;
}
/** subject, plain text and html for one student */
function compose(rc, pub) {
  const w = pub.win ? pub.win.days : 30, hi = `Hi ${first(rc.name)},`, day = pub.occ && pub.occ.date ? nice(pub.occ.date) : 'the last day we checked';
  let subject, paras;
  if (rc.kind === 'repeat_empty') {
    subject = 'Please turn off the lights and AC when you leave your room';
    paras = [`Room ${rc.room} was empty on ${day}. Please turn off the lights and AC when you leave the room.`,
      `Your block has used more electricity per room than the typical block on too many days lately, which puts it on the repeat offender list. Switching off when you step out is the quickest way to change that.`];
  } else if (rc.kind === 'watch_empty') {
    subject = 'Please turn off the lights and AC when you leave your room';
    paras = [`Room ${rc.room} was empty on ${day}. Please turn off the lights and AC when you leave the room.`,
      `Your block has used more electricity per room than the typical block on several days lately, so it is on the watch list. A few small habits will keep it off the repeat offender list.`];
  } else if (rc.kind === 'alert_all') {
    subject = 'Please save electricity'; paras = [SAVE_LINE];
  } else {
    const saved = Math.round(Math.max(0, rc.capUnits - rc.avgUnits)), rupees = saved * (pub.rate || 0);
    subject = 'Your block is saving electricity';
    paras = saved > 0
      ? [`Your block used about ${nf(rc.avgUnits)} units a day over the last ${w} days. A block of ${rc.nRooms} rooms can use up to ${nf(rc.capUnits)} units a day, so it stayed about ${nf(saved)} units (₹${nf(rupees)}) under that every day. Please keep it up.`]
      : [`Your block was not flagged on any day that stood out in the last ${w} days. Please keep it up.`];
  }
  const text = [hi, ...paras, `Thanks,\n${SIGN}`].join('\n\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b2430"><p>${esc(hi)}</p>${paras.map(p => `<p>${esc(p)}</p>`).join('')}<p>Thanks,<br>${SIGN.split('\n').map(esc).join('<br>')}</p></div>`;
  return { subject, text, html };
}

/** Resend's HTTPS API: POST /emails with a Bearer key and an Idempotency-Key header */
function resendSender(env) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return null;
  return async m => {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'twinergy/' + m.key },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html }) });
    if (!r.ok) throw new Error('The mail service answered ' + r.status);
    return (await r.json()).id;
  };
}

/** Gmail API over HTTPS: a refresh token gives an access token, then users.messages.send takes the raw message (base64url). */
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encWord = t => (/^[\x20-\x7e]*$/.test(t) ? t : '=?UTF-8?B?' + Buffer.from(t, 'utf8').toString('base64') + '?=');
const wrap64 = t => Buffer.from(t, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
function mimeMessage(from, m) {
  const bd = 'twinergy_' + Math.random().toString(36).slice(2, 12);
  return [`From: ${encWord('Twinergy')} <${from}>`, `To: ${m.to}`, `Subject: ${encWord(m.subject)}`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${bd}"`, '',
    `--${bd}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap64(m.text), `--${bd}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap64(m.html), `--${bd}--`, ''].join('\r\n');
}
function gmailSender(env, fetchImpl) {
  const id = env.GMAIL_CLIENT_ID || env.GOOGLE_CLIENT_ID, secret = env.GMAIL_CLIENT_SECRET, refresh = env.GMAIL_REFRESH_TOKEN, user = env.GMAIL_USER || 'wifi.administrator@gmail.com';
  if (!id || !secret || !refresh) return null;
  const f = fetchImpl || ((u, i) => fetch(u, i)); let tok = null, exp = 0;
  const token = async () => {
    if (tok && Date.now() < exp - 60000) return tok;
    const r = await f('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }).toString() });
    if (!r.ok) throw new Error('Google refused the mail sign-in (' + r.status + ')');
    const j = await r.json(); tok = j.access_token; exp = Date.now() + (j.expires_in || 3600) * 1000; return tok;
  };
  const send = async m => {
    const r = await f('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: b64url(mimeMessage(user, m)) }) });
    if (r.status === 401) tok = null;
    if (!r.ok) throw new Error('Gmail answered ' + r.status);
    return (await r.json()).id;
  };
  send.from = user; return send;
}

function createNotifier(o) {
  const env = o.env || process.env, sendMail = o.sendMail !== undefined ? o.sendMail : gmailSender(env, o.fetch) || resendSender(env), now = o.now || Date.now, tz = o.tz != null ? o.tz : TZ_MIN, pause = o.pauseMs != null ? o.pauseMs : 120;
  const raw = o.allowlist || (env.MAIL_ALLOWLIST ? env.MAIL_ALLOWLIST.split(',') : o.admins), all = raw.map(s => String(s).trim().toLowerCase()).includes('*'), allow = new Set(raw.map(s => String(s).trim().toLowerCase()).filter(Boolean));
  const log = () => (o.db().mailLog || (o.db().mailLog = {}));
  let running = null;
  const counts = rcs => rcs.reduce((a, r) => { if (r.kind) a[r.kind] = (a[r.kind] || 0) + 1; return a; }, {});

  async function execute(slots, force, first) {
    const db = o.db(), pub = db.published; if (!pub) return { error: 'Nothing has been published yet.' };
    const t = now(), today = istDate(t, tz), res = { date: today, slots, sent: 0, outbox: 0, held: 0, skipped: 0, failed: 0 }, L = log();
    const adm = new Set((o.admins || []).map(a => String(a).toLowerCase()));
    let rcs = recipients(pub, o.roster().map, o.blockOf).filter(r => r.kind);
    if (first) rcs = rcs.filter(r => r.label === 'repeat');                                      // right after publishing only the repeat offenders are mailed; watch and normal blocks wait for their time slots
    rcs.sort((a, b) => (adm.has(b.email) ? 1 : 0) - (adm.has(a.email) ? 1 : 0));                 // administrators first, so a long run reaches them at once
    const lastMail = new Map(); for (const k of Object.keys(L)) { const e = L[k]; if (e.status !== 'failed' && (lastMail.get(e.to) || 0) < e.at) lastMail.set(e.to, e.at); }
    for (const slot of first ? [-1] : slots) for (const rc of rcs) {
      if (!first && !SLOTS_BY_KIND[rc.kind].includes(slot)) continue;
      const key = `${today}|${first ? 'P' : slot}|${rc.email}`, prev = L[key];
      if (prev && prev.status !== 'failed' && !force) { res.skipped++; continue; }
      if (!force && (lastMail.get(rc.email) || 0) && t - lastMail.get(rc.email) < GAP_MIN * 60000 && t > lastMail.get(rc.email)) { res.skipped++; continue; }
      const m = compose(rc, pub), entry = { at: t, slot, to: rc.email, room: rc.room, kind: rc.kind, subject: m.subject, status: 'outbox' };
      if (!all && !allow.has(rc.email)) entry.status = 'held';
      else if (sendMail) {
        try { await sendMail({ to: rc.email, subject: m.subject, text: m.text, html: m.html, key }); entry.status = 'sent'; }
        catch (e) { entry.status = 'failed'; entry.error = String(e.message || e).slice(0, 120); }
        if (pause) await new Promise(r => setTimeout(r, pause));
      }
      L[key] = entry; res[entry.status]++;
    }
    const cut = t - KEEP_DAYS * 864e5; for (const k of Object.keys(L)) if (L[k].at < cut) delete L[k];
    o.save(); return res;
  }
  /** one run at a time; a second call while one is running returns the same promise */
  function run(opts) {
    const slots = (opts && opts.slots) || dueSlots(now(), tz); if (!slots.length) return Promise.resolve({ slots: [], note: 'No reminder time is open right now.' });
    if (running) return running;
    running = execute(slots, !!(opts && opts.force)).finally(() => { running = null; });
    return running;
  }
  /** right after results are published: everyone in a labelled block gets their message once now, the time slots carry on from there */
  function onPublish() {
    const prior = running || Promise.resolve();
    running = prior.catch(() => {}).then(() => execute([], false, true)).finally(() => { running = null; });
    return running;
  }
  /** a room or block report from the Floors page goes to the people who handle it; one message each, never held back by the student allowlist */
  async function mailIssue(it, by, to) {
    if (!sendMail) return { sent: 0 };
    const when = `${nice(istDate(it.at, tz))}, ${String(local(it.at, tz).getUTCHours()).padStart(2, '0')}:${String(local(it.at, tz).getUTCMinutes()).padStart(2, '0')}`;
    const lines = [`Room or block: ${it.room}`, `Note: ${it.note || 'No note added.'}`, `Reported by: ${by}`, `Time: ${when} India time`];
    const subject = `Twinergy: report for ${it.room}`, text = lines.join('\n') + '\n\n' + SIGN, html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937">${lines.map(l => `<p style="margin:0 0 6px">${esc(l)}</p>`).join('')}<p style="margin:14px 0 0;color:#6b7280">Twinergy<br>CoE | DSAI, Thapar Institute</p></div>`;
    let sent = 0; for (const addr of [...new Set(to.map(a => a.toLowerCase()))]) { try { await sendMail({ to: addr, subject, text, html, key: 'issue|' + it.id + '|' + addr }); sent++; } catch (e) { console.error('issue mail:', e && e.message); } }
    return { sent };
  }
  const tick = () => run({});
  function status(email) {
    const pub = o.db().published, L = log(), rcs = pub ? recipients(pub, o.roster().map, o.blockOf) : [];
    const recent = Object.values(L).sort((a, b) => b.at - a.at).slice(0, 40).map(e => ({ at: e.at, to: e.to, room: e.room, kind: e.kind, slot: e.slot, status: e.status, error: e.error }));
    const out = { provider: sendMail ? 'resend' : 'outbox only', allowlist: all ? '*' : [...allow], slots: SLOT_HOURS.map(h => `${String(h).padStart(2, '0')}:00`), timezone: 'India time', published: !!pub, occupancyDate: pub && pub.occ ? pub.occ.date : null, students: rcs.length, byKind: counts(rcs), running: !!running, recent };
    if (email) { const rc = rcs.find(r => r.email === String(email).trim().toLowerCase()); out.preview = rc ? Object.assign({ kind: rc.kind, slots: (SLOTS_BY_KIND[rc.kind] || []).map(i => out.slots[i]) }, compose(rc, pub)) : null; }
    return out;
  }
  return { run, tick, onPublish, mailIssue, status, idle: () => running || Promise.resolve(), dueSlots: t => dueSlots(t == null ? now() : t, tz) };
}

module.exports = { createNotifier, compose, recipients, kindOf, dueSlots, istDate, SLOT_HOURS, SLOTS_BY_KIND, EMPTY_BELOW, SAVE_LINE, resendSender, gmailSender, mimeMessage };
