/* Repeat-offender detection from the block-level bill (one row per block per day).
 * A block is flagged on a day when its units per room are more than RATIO_THRESHOLD times the median of all blocks that day.
 * The flags in the last WINDOW_DAYS days give a label: Normal, Watch or Repeat offender. The data is at block level only, so
 * nothing here can point at a room or a student. The thing being compared (block or room) is the `unit` option, so the same
 * rules can run on room-level readings later. Settings live in js/config.js (CFG.OFFENDER). */
window.Offenders = (function () {
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), EPS = 1e-9;
  const LABELS = { normal: 'Normal', watch: 'Watch', repeat: 'Repeat offender' };
  /** what a "unit" is: the id column, the column that groups units on a floor, and the column with how many rooms it holds */
  const UNITS = {
    block: { id: 'block', name: 'Block', floor: 'floor', size: 'room_count', rooms: 'rooms' },
    room: { id: 'room', name: 'Room', floor: 'floor', size: null, rooms: null },
  };
  const conf = o => Object.assign({}, window.CFG.OFFENDER, o || {});
  const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');
  const pad = n => String(n).padStart(2, '0');
  const dayNo = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
  const isoOf = n => { const d = new Date(n * 864e5); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /** "1-May-2026" (day-month-year with a month name) or "2026-05-01" to "2026-05-01"; null when it is neither */
  function parseDate(v) {
    const s = String(v == null ? '' : v).trim(); let m;
    if ((m = s.match(/^(\d{1,2})-([A-Za-z]{3,9})-(\d{4})$/))) { const mo = MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, d = +m[1]; return mo && d >= 1 && d <= 31 ? check(+m[3], mo, d) : null; }
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return check(+m[1], +m[2], +m[3]);
    return null;
  }
  const check = (y, mo, d) => { const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null; };

  /** CSV text to records keyed by the header names. Handles quotes, a leading BOM, CRLF and blank lines. */
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false, s = String(text || '').replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
      else cell += c;
    }
    row.push(cell); if (row.some(x => x.trim() !== '')) rows.push(row);
    if (!rows.length) return [];
    const heads = rows[0].map(h => h.trim());
    return rows.slice(1).map(r => Object.fromEntries(heads.map((h, i) => [h, (r[i] == null ? '' : r[i]).trim()])));
  }

  /** Records with the bill's column names to clean rows. Rows that cannot be used are skipped and logged, never guessed. */
  function normalise(records, U, log, skipped, peerBy) {
    const out = [];
    (records || []).forEach((rec, i) => {
      const k = {}; Object.keys(rec).forEach(h => { k[norm(h)] = rec[h]; });
      const line = i + 2, skip = why => { skipped.push({ line, reason: why }); log(`Row ${line} skipped: ${why}`); };
      const date = parseDate(k.date), id = String(k[U.id] == null ? '' : k[U.id]).trim(), units = Number(String(k.unitsconsumedkwh == null ? k.units : k.unitsconsumedkwh).replace(/,/g, ''));
      const sk = U.size && norm(U.size), size = U.size ? Number(k[sk]) : 1;
      if (!date) return skip('the date is missing or not like 1-May-2026');
      if (!id) return skip(`the ${U.id} is missing`);
      if (!isFinite(units) || String(k.unitsconsumedkwh == null ? k.units : k.unitsconsumedkwh).trim() === '') return skip('the units are missing or not a number');
      if (U.size && !(size > 0)) return skip(`${U.size} is ${k[sk] === '' || k[sk] == null ? 'missing' : k[sk]}, so units per room cannot be worked out`);
      if (units < 0) return skip('the units are negative');
      const fl = Number(k[U.floor]) || (/^F(\d+)/i.exec(id) || [])[1] || null;
      out.push({ date, unit: id, floor: fl == null ? null : +fl, rooms: U.rooms && k[U.rooms] ? k[U.rooms] : '', size, units, per: units / size, peer: peerBy ? String(k[norm(peerBy)] == null ? '' : k[norm(peerBy)]) : '' });
    });
    return out;
  }

  /** the main routine: flags per day, counts over the window, labels, streaks and the system-fault guard */
  function detect(records, opts) {
    const o = opts || {}, c = conf(o.config), U = UNITS[o.unit || 'block'];
    if (!U) throw new Error(`Unknown unit "${o.unit}". Use "block" or "room".`);
    const log = o.log === undefined ? m => console.warn('Offenders: ' + m) : (o.log || (() => {})), logs = [], skipped = [];
    const say = m => { logs.push(m); log(m); };
    const rows = normalise(records, U, say, skipped, o.peerBy);       // peerBy: compare each unit with the others sharing this column (e.g. each room with its block); default is the whole hostel
    const res = { unit: o.unit || 'block', config: c, window: null, blocks: [], units: [], byUnit: {}, summary: { Normal: 0, Watch: 0, 'Repeat offender': 0, total: 0 }, fault_dates: [], flagged_share_by_date: {}, max_flagged_share: 0, skipped, log: logs, rows: rows.length };
    res.units = res.blocks;
    if (!rows.length) { if ((records || []).length === 0) say('No rows to check.'); return res; }

    const byDate = new Map(); rows.forEach(r => { let a = byDate.get(r.date); if (!a) byDate.set(r.date, a = []); a.push(r); });
    const dates = [...byDate.keys()].sort(), latest = dates[dates.length - 1], start = isoOf(dayNo(latest) - (c.WINDOW_DAYS - 1));
    const flags = new Map();                                              // unit -> flagged dates (all days)
    dates.forEach(d => {
      const rs = byDate.get(d), peers = new Map(); let n = 0;
      rs.forEach(r => { let a = peers.get(r.peer); if (!a) peers.set(r.peer, a = []); a.push(r.per); });
      const meds = new Map([...peers].map(([k, v]) => [k, median(v)]));
      rs.forEach(r => {
        const med = meds.get(r.peer); r.ratio = med > 0 ? r.per / med : 0; r.flag = med > 0 && r.ratio - c.RATIO_THRESHOLD > EPS;
        if (r.flag) { n++; let a = flags.get(r.unit); if (!a) flags.set(r.unit, a = []); a.push(d); }
      });
      res.flagged_share_by_date[d] = n / rs.length;
    });
    res.max_flagged_share = Math.max(...Object.values(res.flagged_share_by_date));
    res.fault_dates = dates.filter(d => res.flagged_share_by_date[d] - c.FAULT_SHARE > EPS);
    res.fault_dates.forEach(d => say(`${d}: ${Math.round(1000 * res.flagged_share_by_date[d]) / 10}% of ${U.id}s were flagged, so the date is treated as a system fault and left out.`));
    const fault = new Set(res.fault_dates), inWin = d => d >= start && d <= latest && !fault.has(d);
    res.window = { start, end: latest, days: c.WINDOW_DAYS, dates_in_data: dates.length, covers_full_window: dates[0] <= start };

    const sums = new Map(); rows.forEach(r => { if (inWin(r.date)) { const a = sums.get(r.unit) || { u: 0, n: 0 }; a.u += r.units; a.n++; sums.set(r.unit, a); } });
    const info = new Map(); rows.forEach(r => { if (!info.has(r.unit)) info.set(r.unit, r); });
    const seen = new Map(); rows.forEach(r => seen.set(r.unit, (seen.get(r.unit) || 0) + 1));
    const nat = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    [...info.keys()].sort((a, b) => ((info.get(a).floor || 0) - (info.get(b).floor || 0)) || nat(a, b)).forEach(id => {
      const r = info.get(id), fd = (flags.get(id) || []).filter(inWin).sort(), n = fd.length;
      let run = 0, best = 0, prev = null; fd.forEach(d => { run = prev != null && dayNo(d) - dayNo(prev) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = d; });
      const key = n >= c.REPEAT_MIN ? 'repeat' : n >= c.WATCH_MIN ? 'watch' : 'normal';
      const row = { unit: id, [U.id]: id, floor: r.floor, rooms: r.rooms, room_count: r.size, flags_in_window: n, label: LABELS[key], key, flagged_dates: fd, consecutive_flag_streak: best >= c.STREAK_MIN, longest_streak: best, days_seen: seen.get(id),
        days_in_window: (sums.get(id) || { n: 0 }).n, units_in_window: (sums.get(id) || { u: 0 }).u, avg_units_per_day: sums.has(id) ? sums.get(id).u / sums.get(id).n : 0 };
      res.blocks.push(row); res.byUnit[id] = row; res.summary[row.label]++; res.summary.total++;
    });
    return res;
  }

  /** The separate hard-cap check: every row above HARD_CAP_PER_ROOM units per room, whatever the labels say. */
  function hardCapCheck(records, opts) {
    const o = opts || {}, c = conf(o.config), U = UNITS[o.unit || 'block'], cap = o.cap != null ? o.cap : c.HARD_CAP_PER_ROOM;
    const log = o.log === undefined ? m => console.warn('Offenders: ' + m) : (o.log || (() => {})), skipped = [];
    return normalise(records, U, log, skipped, null).filter(r => r.per - cap > EPS)
      .map(r => ({ date: r.date, unit: r.unit, [U.id]: r.unit, floor: r.floor, rooms: r.rooms, units: r.units, room_count: r.size, units_per_room: r.per, limit: cap * r.size, over_by: r.units - cap * r.size }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.units_per_room - a.units_per_room));
  }

  const csvCell = v => { const s = String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /** "2026-05-22" as "22 May 2026 (Fri)". A bare ISO date is turned into a number by Excel and shows as ##### in a narrow column; this stays text. */
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const pretty = iso => { const n = dayNo(iso), d = new Date(n * 864e5); return `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1][0].toUpperCase() + MON[+iso.slice(5, 7) - 1].slice(1)} ${iso.slice(0, 4)} (${DOW[d.getUTCDay()]})`; };
  /** per-block table as CSV: Block, Floor, Rooms, flags_in_window, label, flagged_dates, consecutive_flag_streak */
  function toCsv(res) {
    const name = UNITS[res.unit || 'block'].name, head = [name, 'Floor', 'Rooms', 'flags_in_window', 'label', 'flagged_dates', 'consecutive_flag_streak'];
    return [head.join(',')].concat(res.blocks.map(b => [b.unit, b.floor == null ? '' : b.floor, b.rooms || '', b.flags_in_window, b.label, b.flagged_dates.map(pretty).join('; '), b.consecutive_flag_streak ? 'True' : 'False'].map(csvCell).join(','))).join('\n') + '\n';
  }
  function capCsv(list, unit) {
    const name = UNITS[unit || 'block'].name;
    return [[ 'Date', name, 'Floor', 'Rooms', 'Room_Count', 'Units', 'Units_per_room', 'Limit_units' ].join(',')].concat(list.map(x => [pretty(x.date), x.unit, x.floor == null ? '' : x.floor, x.rooms || '', x.room_count, x.units, +x.units_per_room.toFixed(2), x.limit].map(csvCell).join(','))).join('\n') + '\n';
  }
  const run = (text, opts) => detect(parseCsv(text), opts);
  return { detect, hardCapCheck, parseCsv, parseDate, toCsv, capCsv, pretty, run, LABELS, UNITS };
})();
