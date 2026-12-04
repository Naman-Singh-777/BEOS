/*
 * BEOS occupancy engine.
 * A line-for-line JavaScript port of the preprocessing + feature pipeline in the
 * RSSI notebook (FINALNEW_fixed_v6_clean):
 *   Step 0  NaN RSSI -> -72
 *   Step 1  IQR outlier removal on real readings (sentinel rows bypass)
 *   Step 3  missing-value substitution (no device seen -> -72)
 *   smooth  rolling mean, window 3, per (Room, MAC)
 *   Step 5  non-overlapping 5 / 10 minute windows per room
 *   Step 7  per-window features, reduced to the 13 kept after Step 12
 * then scores each window with a model (trained GBT, or the built-in prior).
 * Works in the browser, in a Web Worker and in Node (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BEOSEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SENT = -72;
  const FLOOR = -85;
  const POS = 'OCCUPIED';
  const ROOM_AP = { '755': 'AP-414-755', '756': 'AP-424-756', '757': 'AP-417-757', '758': 'AP-430-758' };
  const RSSI_BASE = ['mean', 'std', 'mn', 'mx', 'med', 'rng', 'slope'];
  const FEATURES = ['mean', 'std', 'mn', 'mx', 'med', 'rng', 'slope',
    'persist', 'ndist', 'tsl', 'frac_absent', 'n_real', 'n_polls'];

  /* ---------- small numeric helpers ---------- */
  const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const mean = a => (a.length ? sum(a) / a.length : NaN);
  function median(a) {
    if (!a.length) return NaN;
    const s = Float64Array.from(a).sort();
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(sortedArr, q) { // pandas "linear"
    const n = sortedArr.length;
    if (!n) return NaN;
    const pos = (n - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
  }
  function popStd(a) {
    if (a.length < 2) return 0;
    const m = mean(a); let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / a.length);
  }
  function sampleStd(a) {
    if (a.length < 2) return NaN;
    const m = mean(a); let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function slope(v) { // scipy.stats.linregress(arange(n), v).slope
    const n = v.length;
    if (n < 2) return 0;
    const xm = (n - 1) / 2, ym = mean(v);
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (i - xm) * (v[i] - ym); den += (i - xm) * (i - xm); }
    return den ? num / den : 0;
  }

  /* ---------- input normalisation ---------- */
  const ALIASES = {
    ts: ['timestamp', 'time', 'datetime', 'date', 'ts', 'polled_at'],
    room: ['room', 'room_id', 'roomid', 'room_no', 'room_number', 'location'],
    mac: ['hashed_mac', 'mac', 'device', 'device_id', 'client', 'client_mac'],
    rssi: ['rssi_dbm', 'rssi', 'signal', 'dbm', 'signal_strength'],
    ap: ['connected_ap', 'ap', 'ap_name', 'access_point'],
    gt: ['gt_room_status', 'room_status', 'status', 'label', 'occupancy', 'ground_truth'],
    poll: ['poll_interval_s', 'poll_interval', 'interval'],
    hvac: ['hvac', 'hvac_status', 'hvac_on', 'ac', 'ac_status'],
    bld: ['building', 'block', 'building_name'],
    flr: ['floor', 'floor_name', 'level'],
  };
  function pickKey(keys, names) {
    const norm = keys.map(k => [k, String(k).trim().toLowerCase().replace(/[\s-]+/g, '_')]);
    for (const n of names) { const hit = norm.find(x => x[1] === n); if (hit) return hit[0]; }
    return null;
  }
  function parseTs(v) {
    if (v == null || v === '') return NaN;
    if (v instanceof Date) return v.getTime() / 1000;
    if (typeof v === 'number') {
      if (v > 1e11) return v / 1000;
      if (v > 1e9) return v;
      if (v > 20000 && v < 80000) return Math.round((v - 25569) * 86400 * 1000) / 1000; // Excel serial
      return NaN;
    }
    let s = String(v).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return parseTs(Number(s));
    let m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (m) { // day-first, the way the Omada export is written
      let h = +m[4]; if (m[7]) { h = h % 12; if (/pm/i.test(m[7])) h += 12; }
      return Date.UTC(+m[3], +m[2] - 1, +m[1], h, +m[5], +(m[6] || 0)) / 1000;
    }
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s) && /^\d{4}-\d{2}-\d{2}/.test(s)) s = s.replace(' ', 'T') + 'Z';
    const t = Date.parse(s);
    return isNaN(t) ? NaN : t / 1000;
  }
  const truthy = v => ['on', '1', 'true', 'yes', 'running', 'y'].includes(String(v).trim().toLowerCase());

  /** Turn arbitrary JSON rows (Excel, API feed, manual entry) into canonical poll records. */
  function normalizeRows(raw) {
    const out = [], issues = { badTimestamp: 0, noRoom: 0 };
    if (!raw || !raw.length) return { rows: out, issues, hasLabels: false, hasHvac: false };
    const keys = Object.keys(raw[0]);
    const k = {}; for (const f in ALIASES) k[f] = pickKey(keys, ALIASES[f]);
    let hasLabels = false, hasHvac = false;
    raw.forEach((r, idx) => {
      const ts = k.ts ? parseTs(r[k.ts]) : NaN;
      if (isNaN(ts)) { issues.badTimestamp++; return; }
      const room = k.room ? r[k.room] : null;
      if (room == null || room === '') { issues.noRoom++; return; }
      let rssi = k.rssi ? r[k.rssi] : null;
      rssi = (rssi === '' || rssi == null) ? NaN : Number(rssi);
      let mac = k.mac ? r[k.mac] : null; if (mac === '' || mac === undefined) mac = null;
      let gt = null;
      if (k.gt && r[k.gt] != null && r[k.gt] !== '') {
        const g = String(r[k.gt]).trim().toUpperCase();
        gt = (g === 'OCCUPIED' || g === '1' || g === 'TRUE' || g === 'YES') ? POS : 'EMPTY'; hasLabels = true;
      }
      let hv = null;
      if (k.hvac && r[k.hvac] != null && r[k.hvac] !== '') { hv = truthy(r[k.hvac]); hasHvac = true; }
      out.push({
        i: idx, ts, room: String(room).trim(), mac: mac == null ? null : String(mac),
        rssi, ap: k.ap && r[k.ap] ? String(r[k.ap]) : null, gt, hvac: hv,
        poll: k.poll ? Number(r[k.poll]) : NaN,
        bld: k.bld && r[k.bld] ? String(r[k.bld]) : null, flr: k.flr && r[k.flr] ? String(r[k.flr]) : null,
      });
    });
    out.sort((a, b) => a.ts - b.ts || a.i - b.i); // stable, chronological
    return { rows: out, issues, hasLabels, hasHvac };
  }

  /* ---------- Steps 0-3 + smoothing ---------- */
  function preprocess(rows, opt) {
    const o = Object.assign({ iqr: true, smooth: true, smoothWindow: 3, minRealForIqr: 8 }, opt || {});
    const log = { rawRows: rows.length };
    let d = rows.map(r => Object.assign({}, r));

    // Step 0
    let nMissing = 0;
    d.forEach(r => { if (isNaN(r.rssi)) { r.rssi = SENT; nMissing++; } });
    log.missingFilled = nMissing;

    // Step 1: IQR on real (non-sentinel) readings only
    log.iqr = { applied: false };
    if (o.iqr) {
      const real = d.filter(r => r.rssi !== SENT).map(r => r.rssi).sort((a, b) => a - b);
      if (real.length >= o.minRealForIqr) {
        const q1 = quantile(real, 0.25), q3 = quantile(real, 0.75), iqr = q3 - q1;
        const lo = q1 - 1.5 * iqr, hi = q3 + 1.5 * iqr;
        const before = d.length;
        d = d.filter(r => r.rssi === SENT || (r.rssi >= lo && r.rssi <= hi));
        log.iqr = { applied: true, q1, q3, lower: lo, upper: hi, removed: before - d.length };
      } else log.iqr = { applied: false, reason: `only ${real.length} real readings (need ${o.minRealForIqr})` };
    }

    // Step 3: no device seen -> SENT
    let changed = 0;
    d.forEach(r => { if (r.mac == null && r.rssi !== SENT) { r.rssi = SENT; changed++; } });
    log.sentinelReassigned = changed;

    // RSSI smoothing: rolling mean per (room, mac)
    log.smoothing = { applied: false };
    if (o.smooth) {
      const groups = new Map();
      d.forEach(r => {
        if (r.mac == null) return;
        const key = r.room + '\u0001' + r.mac;
        (groups.get(key) || groups.set(key, []).get(key)).push(r);
      });
      groups.forEach(g => {
        const orig = g.map(r => r.rssi);
        for (let i = 0; i < g.length; i++) {
          const s = Math.max(0, i - o.smoothWindow + 1);
          let t = 0; for (let j = s; j <= i; j++) t += orig[j];
          g[i].rssi = t / (i - s + 1);
        }
      });
      log.smoothing = { applied: true, window: o.smoothWindow };
    }
    return { rows: d, log };
  }

  /* ---------- AP resolution ---------- */
  function makeApResolver(rows, override) {
    const cache = new Map();
    const byRoom = new Map();
    rows.forEach(r => {
      if (!r.ap) return;
      let m = byRoom.get(r.room); if (!m) byRoom.set(r.room, m = new Map());
      m.set(r.ap, (m.get(r.ap) || 0) + 1);
    });
    return function (room) {
      if (override && override[room]) return override[room];
      if (ROOM_AP[room]) return ROOM_AP[room];
      if (cache.has(room)) return cache.get(room);
      let ap = null;
      const m = byRoom.get(room);
      if (m) {
        const named = [...m.keys()].find(a => a.endsWith('-' + room));
        ap = named || [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }
      cache.set(room, ap);
      return ap;
    };
  }

  /* ---------- Step 7: features for one window ---------- */
  function devFeats(v) {
    return {
      mean: mean(v), std: v.length > 1 ? popStd(v) : 0,
      mn: Math.min(...v), mx: Math.max(...v), med: median(v),
      rng: Math.max(...v) - Math.min(...v), slope: v.length >= 2 ? slope(v) : 0,
    };
  }
  function windowFeatures(g, ap) {
    const dev = g.filter(r => r.mac != null);
    const onap = dev.filter(r => ap == null || r.ap === ap);
    const real = onap.filter(r => r.rssi > FLOOR);
    const byMac = new Map();
    real.forEach(r => (byMac.get(r.mac) || byMac.set(r.mac, []).get(r.mac)).push(r.rssi));
    const dl = [...byMac.values()].map(devFeats);
    const f = {};
    RSSI_BASE.forEach(c => {
      if (dl.length) f[c] = mean(dl.map(x => x[c]));
      else f[c] = (c === 'std' || c === 'rng' || c === 'slope') ? 0 : SENT;
    });
    const polls = new Set(g.map(r => r.ts)), present = new Set(dev.map(r => r.ts));
    const gMax = g.reduce((m, r) => Math.max(m, r.ts), -Infinity);
    f.persist = dev.length ? onap.length / dev.length : 0;
    f.ndist = byMac.size;
    f.tsl = real.length ? gMax - real.reduce((m, r) => Math.max(m, r.ts), -Infinity) : 999;
    f.frac_absent = 1 - present.size / Math.max(1, polls.size);
    f.n_real = real.length;
    f.n_polls = polls.size;
    return f;
  }

  /* ---------- Step 5: windows ---------- */
  function buildWindows(rows, winMin, apOf, opt) {
    const o = Object.assign({ hvacKw: 1.5, assumeHvac: true }, opt || {});
    const W = winMin * 60;
    const groups = new Map();
    rows.forEach(r => {
      const start = Math.floor(r.ts / W) * W;
      const key = r.room + '\u0001' + start;
      let g = groups.get(key); if (!g) groups.set(key, g = { room: r.room, start, rows: [] });
      g.rows.push(r);
    });
    const out = [];
    groups.forEach(g => {
      const feats = windowFeatures(g.rows, apOf(g.room));
      const labelled = g.rows.filter(r => r.gt);
      let label = null;
      if (labelled.length) label = (g.rows.filter(r => r.gt === POS).length / g.rows.length) >= 0.5 ? POS : 'EMPTY';
      const hv = g.rows.filter(r => r.hvac != null);
      const hvac = hv.length ? hv.filter(r => r.hvac).length / hv.length >= 0.5 : o.assumeHvac;
      out.push({ room: g.room, start: g.start, end: g.start + W, label, hvac, feats, nRows: g.rows.length });
    });
    out.sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.start - b.start));
    return out;
  }

  /* ---------- scoring ---------- */
  const sigmoid = z => 1 / (1 + Math.exp(-z));
  /** Built-in prior used until a trained model is loaded (see python/train_model.py). */
  function priorProb(f) {
    if (f.n_real === 0) return sigmoid(-4 + 0.5 * f.persist);
    const z = -0.4 + 3.2 * f.persist + 0.9 * Math.min(f.ndist, 4) + 0.045 * (f.mean - SENT)
      - 2.4 * f.frac_absent - 0.004 * Math.min(f.tsl, 300);
    return sigmoid(z);
  }
  function score(win, model) {
    const x = FEATURES.map(c => win.feats[c]);
    if (model && model.type === 'gbt') {
      const M = typeof BEOSModel !== 'undefined' ? BEOSModel : (typeof require === 'function' ? require('./model.js') : null);
      if (M) return M.predict(model, x);
    }
    return priorProb(win.feats);
  }

  /* ---------- batch run ---------- */
  /** A table that already holds one row per room per window (the 13 features), as written by tools/make_hostel_data.py. */
  function isWindowTable(raw) {
    if (!raw || !raw.length) return false;
    const keys = Object.keys(raw[0]);
    return ['persist', 'n_polls', 'frac_absent', 'ndist', 'tsl'].every(f => pickKey(keys, [f])) && !!pickKey(keys, ['window_start']);
  }
  function runWindows(raw, options, model) {
    const o = Object.assign({ windowMin: 5, hvacKw: 1.5, assumeHvac: true, minStreak: 2, threshold: 0.5 }, options || {});
    const t0 = Date.now(), keys = Object.keys(raw[0]);
    const kRoom = pickKey(keys, ['room']), kTs = pickKey(keys, ['window_start']), kHv = pickKey(keys, ['hvac_status', 'hvac']);
    const kF = {}; FEATURES.forEach(f => { kF[f] = pickKey(keys, [f]); });
    const missing = FEATURES.filter(f => !kF[f]);
    if (!kRoom || missing.length) { const e = new Error('The window file is missing: ' + (kRoom ? missing.join(', ') : 'Room')); e.issues = {}; throw e; }
    const W = o.windowMin * 60, wins = []; let hasHvac = false;
    raw.forEach(r => {
      const ts = parseTs(r[kTs]); if (isNaN(ts) || r[kRoom] === '' || r[kRoom] == null) return;
      const feats = {}; FEATURES.forEach(f => { feats[f] = Number(r[kF[f]]); });
      let hvac = o.assumeHvac; if (kHv && r[kHv] !== '' && r[kHv] != null) { hvac = truthy(r[kHv]); hasHvac = true; }
      wins.push({ room: String(r[kRoom]).trim(), start: ts, end: ts + W, label: null, hvac, feats, nRows: feats.n_polls });
    });
    if (!wins.length) { const e = new Error('No usable rows in the window file.'); e.issues = {}; throw e; }
    wins.sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.start - b.start));
    wins.forEach(w => {
      w.prob = score(w, model); w.pred = w.prob >= o.threshold ? POS : 'EMPTY';
      w.waste = w.pred === 'EMPTY' && w.hvac; w.wasteKwh = w.waste ? o.hvacKw * o.windowMin / 60 : 0;
    });
    const res = summarize(wins, { rows: wins, hasLabels: false, hasHvac, issues: {} }, { rows: [], log: [] }, o, model, Date.now() - t0);
    return { wins, ...res };
  }

  function run(rawRows, options, model) {
    if (isWindowTable(rawRows)) return runWindows(rawRows, options, model);
    const o = Object.assign({ windowMin: 5, hvacKw: 1.5, assumeHvac: true, minStreak: 2, threshold: 0.5 }, options || {});
    const t0 = Date.now();
    const norm = normalizeRows(rawRows);
    if (!norm.rows.length) {
      const e = new Error('No usable rows. Need at least Timestamp, Room and RSSI_dBm columns.');
      e.issues = norm.issues; throw e;
    }
    const pre = preprocess(norm.rows, o);
    const apOf = makeApResolver(pre.rows, o.apMap);
    const wins = buildWindows(pre.rows, o.windowMin, apOf, o);
    wins.forEach(w => {
      w.prob = score(w, model);
      w.pred = w.prob >= o.threshold ? POS : 'EMPTY';
      w.waste = w.pred === 'EMPTY' && w.hvac;
      w.wasteKwh = w.waste ? o.hvacKw * o.windowMin / 60 : 0;
    });
    const res = summarize(wins, norm, pre, o, model, Date.now() - t0);
    const meta = {};
    norm.rows.forEach(r => { if (!meta[r.room]) meta[r.room] = {}; if (r.bld) meta[r.room].bld = r.bld; if (r.flr) meta[r.room].flr = r.flr; });
    res.rooms.forEach(r => Object.assign(r, meta[r.room] || {}));
    return { wins, ...res };
  }

  function confusion(wins) {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    wins.forEach(w => {
      if (!w.label) return;
      if (w.label === POS) w.pred === POS ? tp++ : fn++; else w.pred === POS ? fp++ : tn++;
    });
    const n = tp + fp + tn + fn;
    if (!n) return null;
    const prec = tp + fp ? tp / (tp + fp) : 0, rec = tp + fn ? tp / (tp + fn) : 0;
    const f1p = prec + rec ? 2 * prec * rec / (prec + rec) : 0;
    const prec0 = tn + fn ? tn / (tn + fn) : 0, rec0 = tn + fp ? tn / (tn + fp) : 0;
    const f1n = prec0 + rec0 ? 2 * prec0 * rec0 / (prec0 + rec0) : 0;
    return { tp, fp, tn, fn, n, acc: (tp + tn) / n, prec, rec, macroF1: (f1p + f1n) / 2,
      FNR: tp + fn ? fn / (tp + fn) : NaN, FPR: fp + tn ? fp / (fp + tn) : NaN };
  }

  function rssiStats(rows) { // the notebook's print_stats, per class
    const st = a => a.length ? { count: a.length, min: Math.min(...a), max: Math.max(...a), mean: mean(a),
      median: median(a), std: sampleStd(a) } : null;
    const all = rows.map(r => r.rssi);
    return {
      whole: st(all),
      occupied: st(rows.filter(r => r.gt === POS).map(r => r.rssi)),
      empty: st(rows.filter(r => r.gt === 'EMPTY').map(r => r.rssi)),
    };
  }

  function roomStates(wins, minStreak) {
    const byRoom = new Map();
    wins.forEach(w => (byRoom.get(w.room) || byRoom.set(w.room, []).get(w.room)).push(w));
    const out = [];
    byRoom.forEach((ws, room) => {
      const last = ws[ws.length - 1];
      let streak = 0;
      for (let i = ws.length - 1; i >= 0 && ws[i].pred === 'EMPTY' && ws[i].hvac; i--) streak++;
      const occ = ws.filter(w => w.pred === POS).length;
      out.push({
        room, state: last.pred, prob: last.prob, hvac: last.hvac, windows: ws.length,
        occupiedShare: occ / ws.length, emptyStreak: streak, alert: streak >= minStreak,
        lastStart: last.start, wasteKwh: ws.reduce((s, w) => s + w.wasteKwh, 0), feats: last.feats, end: last.end,
        hist: ws.slice(-8).map(w => ({ ts: w.start, prob: w.prob, ndist: w.feats.ndist, mean: w.feats.mean, occ: w.pred === POS })),
      });
    });
    out.sort((a, b) => (a.room < b.room ? -1 : 1));
    return out;
  }

  function summarize(wins, norm, pre, o, model, ms) {
    const rooms = roomStates(wins, o.minStreak);
    const nOcc = wins.filter(w => w.pred === POS).length;
    const wasteKwh = wins.reduce((s, w) => s + w.wasteKwh, 0);
    return {
      rooms,
      metrics: confusion(wins),
      stats: norm.hasLabels ? rssiStats(pre.rows) : null,
      summary: {
        rows: norm.rows.length, rooms: rooms.length, windows: wins.length, occupiedWindows: nOcc,
        emptyWindows: wins.length - nOcc, wasteKwh, hasLabels: norm.hasLabels, hasHvac: norm.hasHvac,
        alerts: rooms.filter(r => r.alert).length, windowMin: o.windowMin,
        model: model ? (model.name || 'trained GBT') : 'built-in prior', ms,
      },
      log: pre.log, issues: norm.issues,
    };
  }

  /* ---------- live: one trailing window per room ---------- */
  function runLive(rawRows, options, model) {
    const o = Object.assign({ windowMin: 5, hvacKw: 1.5, assumeHvac: true, threshold: 0.5, smooth: true, iqr: false }, options || {});
    const norm = normalizeRows(rawRows);
    if (!norm.rows.length) return { rooms: [] };
    const pre = preprocess(norm.rows, o);
    const apOf = makeApResolver(pre.rows, o.apMap);
    const rooms = new Map();
    pre.rows.forEach(r => (rooms.get(r.room) || rooms.set(r.room, []).get(r.room)).push(r));
    const W = o.windowMin * 60, out = [];
    rooms.forEach((rs, room) => {
      const end = rs[rs.length - 1].ts, from = end - W;
      const g = rs.filter(r => r.ts > from);
      const feats = windowFeatures(g, apOf(room));
      const hv = g.filter(r => r.hvac != null);
      const hvac = hv.length ? hv.filter(r => r.hvac).length / hv.length >= 0.5 : o.assumeHvac;
      const w = { room, feats };
      const prob = score(w, model);
      out.push({ room, prob, state: prob >= o.threshold ? POS : 'EMPTY', hvac, feats, ts: end });
    });
    out.sort((a, b) => (a.room < b.room ? -1 : 1));
    return { rooms: out };
  }

  /** Quick path for typed-in RSSI values: "-52, -55, , -60". Blank = no device on that poll. */
  function rowsFromManual(room, values, opt) {
    const o = Object.assign({ pollSec: 30, hvac: true, t0: Date.UTC(2026, 0, 1, 9, 0, 0) / 1000 }, opt || {});
    const ap = ROOM_AP[room] || 'AP-' + room;
    return values.map((v, i) => {
      const blank = v === '' || v == null || isNaN(Number(v));
      return { Timestamp: o.t0 + i * o.pollSec, Room: room, Hashed_MAC: blank ? '' : 'MANUAL-DEVICE',
        RSSI_dBm: blank ? '' : Number(v), Connected_AP: blank ? '' : ap, HVAC_Status: o.hvac ? 'ON' : 'OFF',
        Poll_Interval_S: o.pollSec };
    });
  }

  return { SENT, FLOOR, POS, ROOM_AP, FEATURES, isWindowTable, runWindows, normalizeRows, preprocess, makeApResolver, buildWindows,
    windowFeatures, priorProb, score, run, runLive, rowsFromManual, confusion, rssiStats, roomStates,
    quantile, parseTs, sigmoid };
});
