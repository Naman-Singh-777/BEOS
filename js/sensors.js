/*
 * Classroom sensors. Every classroom has ONE kind of sensor:
 *   co2  a CO2 sensor (ppm). Occupancy comes from the level above fresh air and from its trend:
 *        people raise it or hold it up, an empty room falls back towards outdoor air.
 *   tof  a time-of-flight door counter. The node counts people crossing the doorway and reports running totals
 *        In and Out since it booted; people inside = In - Out.
 * Both feed the same rule as the hostel Wi-Fi engine: empty + HVAC on for long enough = waste, alert the guard.
 * Sources: demo stream, HTTP polling, WebSocket (same shapes as the ESP32 nodes send).
 */
window.Sensors = (function () {
  const C = window.CFG, S = window.Store;
  const VPOLL = 30, OFFLINE_MS = 5 * 60 * 1000;      // demo: 30 s of virtual time per tick; real feeds: silent this long = offline
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sigmoid = z => 1 / (1 + Math.exp(-z));
  const num = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };

  /* ---------- reading shape ---------- */
  function norm(r) {
    if (!r) return null;
    const m = {}; for (const k in r) m[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = r[k];
    const room = m.room || m.roomid; if (!room) return null;
    const ts = window.BEOSEngine.parseTs(m.timestamp != null ? m.timestamp : m.ts != null ? m.ts : m.time); if (isNaN(ts)) return null;
    const ppm = num(m.co2ppm != null ? m.co2ppm : m.co2), inN = num(m.in != null ? m.in : m.intotal), outN = num(m.out != null ? m.out : m.outtotal);
    let sensor = String(m.sensor || '').toLowerCase();
    if (sensor !== 'co2' && sensor !== 'tof') sensor = ppm != null ? 'co2' : (inN != null && outN != null ? 'tof' : '');
    if (!sensor || (sensor === 'co2' && ppm == null) || (sensor === 'tof' && (inN == null || outN == null))) return null;
    const h = String(m.hvac == null ? '' : m.hvac).toLowerCase();
    return { ts, room: String(room).trim(), sensor, ppm, temp: num(m.tempc != null ? m.tempc : m.temp), rh: num(m.rh != null ? m.rh : m.humidity), inN, outN,
      hvac: /^(1|on|true)$/.test(h) ? 1 : /^(0|off|false)$/.test(h) ? 0 : null };
  }

  /* ---------- per-room tracker ---------- */
  const tracker = () => ({ sensor: null, rows: [], last: null, inN: null, outN: null, floor: 0, lastCross: null, emptyFrom: null, streak: 0, seenAt: 0 });
  function feed(tr, r) {
    tr.sensor = r.sensor; tr.last = r; tr.seenAt = Date.now();
    if (r.sensor === 'co2') {
      tr.rows.push(r); const cut = r.ts - 20 * 60; while (tr.rows.length && tr.rows[0].ts < cut) tr.rows.shift();
      return;
    }
    const net = r.inN - r.outN;
    if (tr.inN != null && (r.inN < tr.inN || r.outN < tr.outN)) tr.floor = Math.min(0, net);      // node rebooted, totals restarted
    else {
      if (tr.inN != null && (r.inN !== tr.inN || r.outN !== tr.outN)) tr.lastCross = r.ts;
      tr.floor = Math.min(tr.floor, net);                                                         // more exits than entries seen: people were already inside at boot
    }
    tr.inN = r.inN; tr.outN = r.outN;
  }
  function slopePerMin(pts) {
    const n = pts.length; if (n < 3) return 0;
    const xm = pts.reduce((a, p) => a + p.ts, 0) / n, ym = pts.reduce((a, p) => a + p.ppm, 0) / n;
    let nu = 0, de = 0; pts.forEach(p => { nu += (p.ts - xm) * (p.ppm - ym); de += (p.ts - xm) * (p.ts - xm); });
    return de ? 60 * nu / de : 0;
  }
  /** Occupancy probability from CO2: level above outdoor air plus trend. Starting values; calibrate per room (see README). */
  function co2Prob(ex, slope) {
    const rise = slope > 0 ? Math.min(1, ex / 80) : 1;          // a rising trend only means people once CO2 is clearly above outdoor air (below that it is noise)
    return sigmoid(-2.4 + 0.014 * Math.min(ex, 600) + 0.35 * clamp(slope, -15, 8) * rise);
  }

  function assess(tr) {
    if (!tr.last) return null;
    if (tr.sensor === 'co2') {
      const rows = tr.rows, lastTs = rows[rows.length - 1].ts;
      const win = rows.filter(x => x.ts >= lastTs - C.CO2_WIN_MIN * 60), tail = rows.slice(-3);
      const ppm = tail.reduce((a, x) => a + x.ppm, 0) / tail.length, slope = slopePerMin(win), ex = Math.max(0, ppm - C.CO2_BASE);
      const prob = co2Prob(ex, slope), l = tr.last;
      return { sensor: 'co2', ppm, slope, ex, prob, occupied: prob >= 0.5, temp: l.temp, rh: l.rh, ts: lastTs, hvac: l.hvac };
    }
    const count = Math.max(0, tr.inN - tr.outN - tr.floor), occ = count > 0;
    return { sensor: 'tof', count, inN: tr.inN, outN: tr.outN, lastCross: tr.lastCross, prob: occ ? 0.97 : 0.03, occupied: occ, ts: tr.last.ts, hvac: tr.last.hvac };
  }
  /** The waste rule: empty + HVAC on, repeatedly, and for at least graceMin minutes of data time. */
  function judge(tr, a, o) {
    const hvac = (a.hvac == null ? o.assumeHvac : !!a.hvac) && !o.off, bad = !a.occupied && hvac;
    tr.streak = bad ? tr.streak + 1 : 0;
    if (a.occupied) tr.emptyFrom = null; else if (tr.emptyFrom == null) tr.emptyFrom = a.ts;
    const emptyMin = tr.emptyFrom == null ? 0 : Math.max(0, (a.ts - tr.emptyFrom) / 60);
    return Object.assign({}, a, { hvac, streak: tr.streak, emptyMin, alert: bad && tr.streak >= o.minStreak && emptyMin >= o.graceMin });
  }

  /* ---------- scripted rooms (demo stream and scenario replay) ---------- */
  const prng = seed => { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; };
  const gaussOf = rnd => () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const G_PPM = 1.1, TAU = 25;      // ppm per minute per person, and how fast an empty room falls back to outdoor air (minutes)

  function simRoom(sensor, N) { return { sensor, N, ppm: C.CO2_BASE + G_PPM * N * TAU, inside: N, inN: N + 6, outN: 6 }; }
  function simRow(s, room, ts, gone, hvac, dtMin, rnd, g) {
    if (s.sensor === 'co2') {
      s.ppm += ((C.CO2_BASE - s.ppm) / TAU + (gone ? 0 : G_PPM * s.N)) * dtMin;      // the room's true level; sensor noise is added to the reading only
      return { Timestamp: ts, Room: room, Sensor: 'co2', CO2_ppm: Math.round(s.ppm + g() * 6), Temp_C: +(24.5 + g() * 0.1).toFixed(1), RH: Math.round(48 + g()), HVAC: hvac };
    }
    if (gone && s.inside > 0) { const k = Math.min(s.inside, 1 + Math.floor(rnd() * 3)); s.inside -= k; s.outN += k; }
    else if (!gone && s.inside > 0 && rnd() < 0.08) { s.inN++; s.outN++; }           // someone steps out and back in
    return { Timestamp: ts, Room: room, Sensor: 'tof', In: s.inN, Out: s.outN, HVAC: hvac };
  }

  const SCEN = [
    { id: 'class_ends_hvac_on', label: 'Class ends, AC stays on', icon: 'wind', d: '20 students for 20 minutes, then everyone leaves. The AC keeps running.', leave: 20, off: null },
    { id: 'class_ends_hvac_off', label: 'Class ends, AC turns off', icon: 'circle-check', d: 'Same exit, but the AC is switched off two minutes later. No waste.', leave: 20, off: 22 },
    { id: 'hvac_fault', label: 'AC left running', icon: 'triangle-alert', d: 'A short 5-minute visit, then nobody for the rest of the hour with the AC still on.', leave: 5, off: null },
    { id: 'in_session', label: 'Lecture in session', icon: 'users', d: 'The class stays in the room for the whole hour with the AC on. No waste.', leave: null, off: null },
  ];
  /** One hour of 30 s readings for a room with the given sensor, ending now. */
  function scenarioRows(sensor, room, id) {
    const sc = SCEN.find(x => x.id === id) || SCEN[0], rnd = prng(11), g = gaussOf(rnd), N = id === 'hvac_fault' ? 6 : 20;
    const s = simRoom(sensor, N), rows = [], t0 = Math.floor(Date.now() / 60000) * 60 - 3600;
    s.ppm = C.CO2_BASE + 30 + g() * 4; s.inside = 0; s.inN = 0; s.outN = 0;                  // starts as an empty, aired room
    for (let i = 0; i < 120; i++) {
      const min = i / 2;
      if (min < 1.5 && s.inside < N) { const k = Math.min(N - s.inside, Math.ceil(N / 3)); s.inside += k; s.inN += k; }   // the class walks in
      const gone = sc.leave != null && min >= sc.leave, hv = sc.off != null && min >= sc.off ? 0 : 1;
      rows.push(simRow(s, room, t0 + i * 30, gone, hv, 0.5, rnd, g));
    }
    return rows;
  }
  function replay(rows, o) {
    const tr = tracker(), out = [];
    rows.forEach(r => { const n = norm(r); if (!n) return; feed(tr, n); out.push(judge(tr, assess(tr), o)); });
    return out;
  }

  /* ---------- live feed ---------- */
  let mode = 'off', timer = 0, evalTimer = 0, ws = null, lastSince = 0, t0 = 0, vclock = 0, tick = 0;
  const T = new Map(), SIM = {}, histOf = {};
  const stats = { polls: 0, evals: 0, lastEval: 0, rooms: 0, status: 'idle', error: '', mode: 'off' };
  const listeners = new Set(), note = () => listeners.forEach(f => f(stats));
  const rnd = prng(987654), g = gaussOf(rnd);

  function ingest(rows) {
    const list = rows.map(norm).filter(Boolean).sort((a, b) => a.ts - b.ts), cnt = {}, cfg = S.get().settings;
    list.forEach(n => { cnt[n.room] = (cnt[n.room] || 0) + 1; });
    list.forEach(n => {
      if (!T.has(n.room)) T.set(n.room, tracker());
      const tr = T.get(n.room); feed(tr, n);
      // a batch of history (first load, or a feed that was catching up): replay it so "empty since" starts when the room really emptied
      if (cnt[n.room] > 1) judge(tr, assess(tr), { assumeHvac: cfg.assumeHvac, minStreak: cfg.minStreak, graceMin: C.CLASS_GRACE_MIN, off: false });
      if (n.ts > lastSince) lastSince = n.ts;
    });
    stats.polls += list.length;
  }
  function demoStart() {
    T.clear(); Object.keys(histOf).forEach(k => delete histOf[k]); lastSince = 0; t0 = Date.now(); tick = 0;
    C.CLASS_ROOMS.forEach(({ id, sensor }) => { SIM[id] = simRoom(sensor, C.CLASS_PEOPLE[id] || 0); });
    vclock = Math.floor(Date.now() / 1000) - 12 * VPOLL;
    for (let i = 0; i < 12; i++) { vclock += VPOLL; ingest(demoRows(vclock, -999)); }            // warm history: everyone present
  }
  function demoRows(vt, elapsed) {
    const off = S.get().hvacOff;
    return C.CLASS_ROOMS.map(({ id }) => simRow(SIM[id], id, vt, C.CLASS_VACATE[id] != null && elapsed >= C.CLASS_VACATE[id], off[id] ? 0 : 1, VPOLL / 60, rnd, g));
  }
  function demoTick() { tick++; vclock += VPOLL; ingest(demoRows(vclock, (Date.now() - t0) / 1000)); }

  async function httpPoll(url) {
    try {
      const u = new URL(url, location.href); if (lastSince) u.searchParams.set('since', String(lastSince));
      const res = await fetch(u.toString(), { cache: 'no-store' }); if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json(); ingest(Array.isArray(j) ? j : (j.rows || j.data || []));
      stats.status = 'live'; stats.error = '';
    } catch (e) { stats.status = 'error'; stats.error = e.message || 'fetch failed'; }
    note();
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

  function evaluate() {
    if (!T.size) return;
    const st = S.get(), cfg = st.settings, list = []; let waste = 0;
    T.forEach((tr, room) => {
      const a = assess(tr); if (!a) return;
      const offline = mode !== 'demo' && Date.now() - tr.seenAt > OFFLINE_MS;
      const j = judge(tr, a, { assumeHvac: cfg.assumeHvac, minStreak: cfg.minStreak, graceMin: C.CLASS_GRACE_MIN, off: !!st.hvacOff[room] });
      if (offline) { tr.streak = 0; j.streak = 0; j.alert = false; }
      const h = histOf[room] || (histOf[room] = []);
      if (!h.length || h[h.length - 1].ts !== j.ts) h.push({ ts: j.ts, v: j.sensor === 'co2' ? j.ppm : j.count, prob: j.prob, occ: j.occupied });
      if (h.length > 10) h.shift();
      if (!offline && !j.occupied && j.hvac) waste += C.HVAC_KW * ((mode === 'demo' ? 2 * VPOLL : 2) / 3600);
      if (j.alert) S.raise(room, { kind: 'class', alert: { prob: j.prob, source: mode, ev: { kind: j.sensor, text: window.sensorNote(j) } } });
      list.push(Object.assign({ room, offline, offlineMin: offline ? (Date.now() - tr.seenAt) / 60000 : 0, hist: h.slice() }, j));
    });
    S.updateClasses(list, mode);
    if (waste) S.addWaste(waste);
    stats.evals++; stats.lastEval = Date.now(); stats.rooms = list.length; note();
  }
  function start(m, opt) {
    stop(); mode = m; stats.mode = m; stats.polls = 0; stats.error = ''; lastSince = 0;
    if (m === 'off') return;
    stats.status = m === 'demo' ? 'live' : 'connecting';
    if (m === 'demo') { demoStart(); timer = setInterval(demoTick, 1000); }
    else if (m === 'http') { T.clear(); httpPoll(opt.url); timer = setInterval(() => httpPoll(opt.url), Math.max(2, opt.pollSec || 10) * 1000); }
    else if (m === 'ws') { T.clear(); wsOpen(opt.url); }
    evalTimer = setInterval(evaluate, 2000); note();
  }
  function stop() {
    clearInterval(timer); clearInterval(evalTimer); timer = evalTimer = 0;
    if (ws) { try { ws.close(); } catch (e) { /* already closed */ } ws = null; }
    mode = 'off'; stats.mode = 'off'; stats.status = 'idle'; note();
  }
  /** Tell a door counter the room is empty right now (fixes drift from missed crossings). */
  function zero(room) { const tr = T.get(room); if (tr && tr.sensor === 'tof') { tr.floor = tr.inN - tr.outN; evaluate(); } }

  return {
    start, stop, ingest, evaluate, zero, stats, norm, tracker, feed, assess, judge, co2Prob, scenarioRows, replay, SCEN,
    on: f => { listeners.add(f); return () => listeners.delete(f); }, get mode() { return mode; },
  };
})();
