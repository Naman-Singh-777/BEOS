/*
 * Live pipeline. Three sources feed the same engine:
 *   demo  - a scripted Omada-style RSSI stream (one virtual poll per second per room, 30 s of virtual time each)
 *   http  - polls a JSON endpoint every N seconds
 *   ws    - listens on a WebSocket
 * Every 2 s the buffered polls are scored room by room; a room that stays EMPTY with HVAC on for
 * `minStreak` evaluations in a row raises an alert for the floor's guard.
 */
window.Live = (function () {
  const VPOLL = 30;                 // virtual seconds per demo poll
  let mode = 'off', timer = 0, evalTimer = 0, ws = null, busy = false;
  let buf = new Map(), vclock = 0, t0 = 0, tickN = 0, lastSince = 0;
  const streak = {}, emptyFrom = {};
  const stats = { polls: 0, evals: 0, lastEval: 0, rooms: 0, status: 'idle', error: '', mode: 'off' };
  const listeners = new Set();
  const note = () => listeners.forEach(f => f(stats));

  const rnd = (() => { let s = 1234567; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; })();
  const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

  function push(rows) {
    rows.forEach(r => {
      const k = String(r.Room);
      if (!buf.has(k)) buf.set(k, []);
      buf.get(k).push(r);
    });
    stats.polls += rows.length;
  }
  function prune(keepSec) {
    buf.forEach((arr, k) => {
      const last = BEOSEngine.parseTs(arr[arr.length - 1].Timestamp);
      let i = 0; while (i < arr.length && BEOSEngine.parseTs(arr[i].Timestamp) < last - keepSec) i++;
      if (i) arr.splice(0, i);
    });
  }

  /* ---- demo source ---- */
  function demoRows(vt, elapsed) {
    const st = window.Store.get(), out = [];
    window.CFG.DEMO_ROOMS.forEach(room => {
      const gone = window.CFG.DEMO_VACATE[room] != null && elapsed >= window.CFG.DEMO_VACATE[room];
      const hv = st.hvacOff[room] ? 'OFF' : 'ON', ap = 'AP-' + room;
      const n = gone ? 0 : (room.charCodeAt(4) % 3) + 1;
      let seen = false;
      for (let d = 0; d < n; d++) {
        if (rnd() < 0.94) {
          out.push({ Timestamp: vt, Room: room, Hashed_MAC: room + '-dev' + d, RSSI_dBm: +(-50 - d * 2 + gauss() * 3.2).toFixed(1), Connected_AP: ap, HVAC_Status: hv }); seen = true;
        }
      }
      if (!seen) out.push({ Timestamp: vt, Room: room, Hashed_MAC: '', RSSI_dBm: '', Connected_AP: '', HVAC_Status: hv });
    });
    return out;
  }
  function demoTick() {
    tickN++;
    vclock += VPOLL;
    push(demoRows(vclock, (Date.now() - t0) / 1000));
    prune(14 * 60);
  }
  function demoStart(fresh) {
    buf = new Map(); t0 = Date.now(); vclock = Math.floor(Date.now() / 1000) - 12 * VPOLL;
    for (let i = 0; i < 12; i++) { vclock += VPOLL; push(demoRows(vclock, -999)); } // warm history: everyone present
    window.Store.set({ demoStartedAt: t0 }, 'pipeline');
  }

  /* ---- external sources ---- */
  async function httpPoll(url) {
    try {
      const u = new URL(url, location.href);
      if (lastSince) u.searchParams.set('since', String(lastSince));
      const res = await fetch(u.toString(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      ingest(Array.isArray(j) ? j : (j.rows || j.data || []));
      stats.status = 'live'; stats.error = '';
    } catch (e) { stats.status = 'error'; stats.error = e.message || 'fetch failed'; }
    note();
  }
  function ingest(rows) {
    const norm = rows.filter(r => r && (r.Room != null || r.room != null));
    if (!norm.length) return;
    push(norm.map(r => r.Room != null ? r : Object.assign({}, r, { Room: r.room })));
    norm.forEach(r => { const t = BEOSEngine.parseTs(r.Timestamp != null ? r.Timestamp : r.timestamp); if (t > lastSince) lastSince = t; });
    prune(20 * 60);
  }
  function wsOpen(url) {
    try {
      ws = new WebSocket(url);
      ws.onopen = () => { stats.status = 'live'; stats.error = ''; note(); };
      ws.onmessage = e => { try { const j = JSON.parse(e.data); ingest(Array.isArray(j) ? j : j.rows ? j.rows : [j]); } catch (err) { /* ignore malformed frame */ } };
      ws.onerror = () => { stats.status = 'error'; stats.error = 'WebSocket error'; note(); };
      ws.onclose = () => { if (mode === 'ws') { stats.status = 'error'; stats.error = 'connection closed'; note(); } };
    } catch (e) { stats.status = 'error'; stats.error = e.message; note(); }
  }

  /* ---- evaluation ---- */
  async function evaluate() {
    if (busy || !buf.size) return;
    busy = true;
    try {
      const S = window.Store, cfg = S.get().settings;
      const rows = []; buf.forEach(a => a.forEach(r => rows.push(r)));
      const winMin = mode === 'demo' ? 5 : cfg.windowMin;
      const hv = new Set(Object.keys(S.get().hvacOff));
      const { res } = await window.Compute.call('live', {
        rows, options: { windowMin: winMin, smooth: cfg.smooth, assumeHvac: cfg.assumeHvac, iqr: false }, model: S.getModel(),
      });
      const list = res.rooms.map(r => Object.assign(r, { hvac: r.hvac && !hv.has(r.room) }));
      let waste = 0;
      list.forEach(r => {
        const bad = r.state === 'EMPTY' && r.hvac;
        streak[r.room] = bad ? (streak[r.room] || 0) + 1 : 0;
        if (r.state === 'EMPTY') { if (emptyFrom[r.room] == null) emptyFrom[r.room] = r.ts; } else delete emptyFrom[r.room];
        r.streak = streak[r.room]; r.emptyMin = emptyFrom[r.room] == null ? 0 : Math.max(0, (r.ts - emptyFrom[r.room]) / 60);
        if (bad) waste += window.CFG.HVAC_KW * ((mode === 'demo' ? 2 * VPOLL : 2) / 3600);
        if (streak[r.room] >= cfg.minStreak) S.raise(r.room, { kind: 'wifi', alert: { prob: r.prob, source: mode, wifi: window.wifiNote(r.feats, r.prob) } });
      });
      S.updateRooms(list, mode);
      if (waste) S.addWaste(waste);
      stats.evals++; stats.lastEval = Date.now(); stats.rooms = list.length;
    } catch (e) { stats.error = e.message; }
    busy = false; note();
  }

  function stop() {
    clearInterval(timer); clearInterval(evalTimer); timer = evalTimer = 0;
    if (ws) { try { ws.close(); } catch (e) { /* already closed */ } ws = null; }
    mode = 'off'; stats.mode = 'off'; stats.status = 'idle'; note();
  }
  function start(m, opt) {
    stop(); mode = m; stats.mode = m; stats.polls = 0; stats.error = ''; lastSince = 0;
    Object.keys(streak).forEach(k => delete streak[k]); Object.keys(emptyFrom).forEach(k => delete emptyFrom[k]);
    if (m === 'off') return;
    stats.status = m === 'demo' ? 'live' : 'connecting';
    if (m === 'demo') { demoStart(); timer = setInterval(demoTick, 1000); }
    else if (m === 'http') { buf = new Map(); httpPoll(opt.url); timer = setInterval(() => httpPoll(opt.url), Math.max(2, opt.pollSec || 10) * 1000); }
    else if (m === 'ws') { buf = new Map(); wsOpen(opt.url); }
    evalTimer = setInterval(evaluate, 2000);
    note();
  }

  return { start, stop, ingest, stats, on: f => { listeners.add(f); return () => listeners.delete(f); }, get mode() { return mode; }, evaluate };
})();
