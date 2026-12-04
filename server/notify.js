/* Reminder emails to the students in the published blocks. No dependencies.
 * Who gets what (decided by the block's label and whether the student's room was empty on the latest day):
 *   Repeat offender block, room empty : "turn off the lights and AC" three times a day (9:00, 14:00, 19:00)
 *   Watch block, room empty           : the same message once a day (9:00)
 *   Repeat offender or Watch block, room in use : "PLEASE SAVE ELECTRICITY ..." once a day (14:00)
 *   Normal block                      : how much the block saved each day, and to keep it up, once a day (19:00)
 * Times are India time. Nothing leaves the server unless MAIL_PROVIDER is set up AND the address is in MAIL_ALLOWLIST;
 * everything else is only written to the outbox log. Settings (environment):
 *   RESEND_API_KEY, MAIL_FROM   send through Resend's HTTPS API (Render's free plan blocks SMTP)
 *   MAIL_ALLOWLIST              comma list of addresses that may receive real mail, or * for everyone (default: the administrators)
 *   NOTIFY_TOKEN                lets a scheduler call POST /api/notify/tick (Authorization: Bearer <token>)
 *   NOTIFY_AUTO=1               checks the clock every minute inside the server (needs a host that stays awake) */
'use strict';

const SLOT_HOURS = [9, 14, 19];                                   // India time
const SLOTS_BY_KIND = { repeat_empty: [0, 1, 2], watch_empty: [0], alert_all: [1], normal: [2] };
const EMPTY_BELOW = 10;                                           // a room occupied less than this share (%) of the day counts as unoccupied
const GRACE_MIN = 180;                                            // a slot still runs if the clock check comes this late
const TZ_MIN = 330;                                               // India time is UTC+5:30
const KEEP_DAYS = 14;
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
      `Your block used more electricity per room than the typical block on ${rc.flags} of the last ${w} days, which puts it on the repeat offender list. Switching off when you step out is the quickest way to change that.`];
  } else if (rc.kind === 'watch_empty') {
    subject = 'Please turn off the lights and AC when you leave your room';
    paras = [`Room ${rc.room} was empty on ${day}. Please turn off the lights and AC when you leave the room.`,
      `Your block used more electricity per room than the typical block on ${rc.flags} of the last ${w} days, so it is on the watch list. A few small habits will keep it off the repeat offender list.`];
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

function createNotifier(o) {
  const env = o.env || process.env, sendMail = o.sendMail !== undefined ? o.sendMail : resendSender(env), now = o.now || Date.now, tz = o.tz != null ? o.tz : TZ_MIN, pause = o.pauseMs != null ? o.pauseMs : 120;
  const raw = o.allowlist || (env.MAIL_ALLOWLIST ? env.MAIL_ALLOWLIST.split(',') : o.admins), all = raw.map(s => String(s).trim().toLowerCase()).includes('*'), allow = new Set(raw.map(s => String(s).trim().toLowerCase()).filter(Boolean));
  const log = () => (o.db().mailLog || (o.db().mailLog = {}));
  let running = null;
  const counts = rcs => rcs.reduce((a, r) => { if (r.kind) a[r.kind] = (a[r.kind] || 0) + 1; return a; }, {});

  async function execute(slots, force) {
    const db = o.db(), pub = db.published; if (!pub) return { error: 'Nothing has been published yet.' };
    const t = now(), today = istDate(t, tz), res = { date: today, slots, sent: 0, outbox: 0, held: 0, skipped: 0, failed: 0 }, L = log();
    const rcs = recipients(pub, o.roster().map, o.blockOf).filter(r => r.kind);
    for (const slot of slots) for (const rc of rcs) {
      if (!SLOTS_BY_KIND[rc.kind].includes(slot)) continue;
      const key = `${today}|${slot}|${rc.email}`, prev = L[key];
      if (prev && prev.status !== 'failed' && !force) { res.skipped++; continue; }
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
  const tick = () => run({});
  function status(email) {
    const pub = o.db().published, L = log(), rcs = pub ? recipients(pub, o.roster().map, o.blockOf) : [];
    const recent = Object.values(L).sort((a, b) => b.at - a.at).slice(0, 40).map(e => ({ at: e.at, to: e.to, room: e.room, kind: e.kind, slot: e.slot, status: e.status, error: e.error }));
    const out = { provider: sendMail ? 'resend' : 'outbox only', allowlist: all ? '*' : [...allow], slots: SLOT_HOURS.map(h => `${String(h).padStart(2, '0')}:00`), timezone: 'India time', published: !!pub, occupancyDate: pub && pub.occ ? pub.occ.date : null, students: rcs.length, byKind: counts(rcs), running: !!running, recent };
    if (email) { const rc = rcs.find(r => r.email === String(email).trim().toLowerCase()); out.preview = rc ? Object.assign({ kind: rc.kind, slots: (SLOTS_BY_KIND[rc.kind] || []).map(i => out.slots[i]) }, compose(rc, pub)) : null; }
    return out;
  }
  return { run, tick, status, idle: () => running || Promise.resolve(), dueSlots: t => dueSlots(t == null ? now() : t, tz) };
}

module.exports = { createNotifier, compose, recipients, kindOf, dueSlots, istDate, SLOT_HOURS, SLOTS_BY_KIND, EMPTY_BELOW, SAVE_LINE, resendSender };
