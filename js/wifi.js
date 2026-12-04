/*
 * "Wi-Fi" tab: the HVAC waste monitor for HOSTEL rooms, driven by Wi-Fi occupancy (classrooms use CO2 / ToF sensors, see classroom.js).
 *   Monitor    live rooms grouped as Waste Detected / Under Observation / Clear, with the evidence behind each call
 *   Scenarios  scripted hostel-room situations replayed through the same engine
 *   Data       quick RSSI check, Excel/CSV upload, model controls (sim.js)
 *   Live       demo stream, HTTP polling, WebSocket (sim.js)
 */
window.Wifi = (function () {
  const S = window.Store, C = window.CFG, I = window.icon, V = window.V, E = window.BEOSEngine;
  let root = null, body = null, view = 'monitor', selRoom = null, offStore = null, offLive = null, raf = 0, lastHtml = '';
  const scen = { room: '756', id: 'class_ends_hvac_on', out: null, busy: false };

  const fix = (x, d) => (isFinite(x) ? x.toFixed(d == null ? 0 : d) : '–');
  const toast = m => window.App && window.App.toast(m);
  const clockOf = ts => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const SCENARIOS = [
    { id: 'class_ends_hvac_on', label: 'Class ends, AC stays on', icon: 'wifi-off', d: 'Three phones on the room AP for 15 minutes, then the residents leave. The AC keeps running.' },
    { id: 'class_ends_hvac_off', label: 'Class ends, AC turns off', icon: 'circle-check', d: 'Same exit, but the AC is switched off two minutes later. No waste.' },
    { id: 'hvac_fault', label: 'AC fault (stuck on)', icon: 'triangle-alert', d: 'A brief visit, then nobody for the rest of 40 minutes with the unit still running.' },
    { id: 'intermittent', label: 'Intermittent occupancy', icon: 'refresh-cw', d: 'People come and go every 5 minutes and the room is occupied at the end. No waste.' },
  ];

  /* ---------- evidence: Wi-Fi indicators, same shape as the original engine's plug-in list ---------- */
  function indicators(r) {
    const f = r.feats; if (!f) return [];
    const L = (name, weight, score, confidence, details) => ({ name, weight, score, confidence, details });
    const dev = f.n_real ? f.ndist : 0;
    const out = [];
    out.push(L('Device Presence', 0.25, dev === 0 ? 95 : dev === 1 ? 40 : dev === 2 ? 20 : 8, dev === 0 ? 0.9 : 0.65, dev ? `${dev} device${dev === 1 ? '' : 's'} on the room AP` : 'No device on the room AP'));
    out.push(L('Signal Strength', 0.15, !f.n_real ? 90 : f.mean > -55 ? 8 : f.mean > -65 ? 25 : f.mean > -75 ? 55 : 75, !f.n_real ? 0.8 : 0.6, f.n_real ? `Mean ${fix(f.mean, 1)} dBm` : 'No RSSI reading in the window'));
    out.push(L('AP Persistence', 0.1, Math.round((1 - f.persist) * 100), 0.5, f.n_real ? `${Math.round(f.persist * 100)}% of sightings on this room's AP` : 'No sightings to compare'));
    out.push(L('Silent Polls', 0.15, Math.round(f.frac_absent * 100), 0.7, `${Math.round(f.frac_absent * 100)}% of polls saw no device`));
    const t = f.tsl;
    out.push(L('Last Seen', 0.1, t >= 999 ? 95 : t > 240 ? 85 : t > 120 ? 65 : t > 60 ? 40 : 10, 0.6, t >= 999 ? 'No device seen in the window' : `Last device ${Math.round(t)} s before the window ended`));
    out.push(L('Occupancy Model', 0.2, Math.round((1 - r.prob) * 100), 0.9, `P(occupied) = ${fix(r.prob * 100)}%`));
    const m = r.emptyMin || 0;
    out.push(L('Time Empty', 0.05, m >= 30 ? 95 : m >= 10 ? 80 : m >= 5 ? 60 : 30, Math.min(0.95, 0.5 + m / 120), `Empty for ${fix(m)} min`));
    return out;
  }
  function confidence(list) {
    let n = 0, d = 0; list.forEach(x => { n += x.weight * x.score * x.confidence; d += x.weight * x.confidence; });
    return d ? Math.round(Math.max(0, Math.min(100, n / d))) : 0;
  }
  function waste(emptyMin) {
    const kwh = C.HVAC_KW * Math.max(0, emptyMin) / 60;
    return { kwh: Math.round(kwh * 100) / 100, inr: Math.round(kwh * C.RATE_INR), co2: Math.round(kwh * C.CO2_KG * 10) / 10 };
  }
  function classify(r) {
    if (r.occupied || !r.hvac) return 'clear';
    return S.q.active().some(a => a.room === r.id) || r.streak >= S.get().settings.minStreak ? 'waste' : 'watch';
  }

  /* ---------- pieces ---------- */
  function gauge(score, cls) {
    const R = 27, L = 2 * Math.PI * R;
    return `<div class="gauge ${cls}"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="${R}" class="g0"/><circle cx="32" cy="32" r="${R}" class="g1" stroke-dasharray="${(L * score / 100).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 32 32)"/></svg><b>${score}%</b></div>`;
  }
  const tone = s => (s >= 80 ? 'red' : s >= 60 ? 'amber' : 'green');
  function indBlock(list) {
    return `<div class="inds"><h5>Indicator breakdown</h5>${list.map(x => `<div class="ind"><div class="ih"><span>${x.name}</span><b>${Math.round(x.score * x.confidence)}%</b></div><div class="ib"><i class="${tone(x.score)}" style="width:${Math.round(x.score * x.confidence)}%"></i></div><small>${V.esc(x.details)}</small></div>`).join('')}</div>`;
  }
  function metrics(r) {
    const f = r.feats || {};
    return `<div class="wm"><div><small>Devices</small><b>${f.n_real ? f.ndist : 0}</b></div><div><small>Signal</small><b>${f.n_real ? fix(f.mean) + ' dBm' : 'none'}</b></div><div><small>On room AP</small><b>${Math.round((f.persist || 0) * 100)}%</b></div><div><small>P(occupied)</small><b>${fix(r.prob * 100)}%</b></div></div>`;
  }
  function tags(w) { return `<div class="wtags"><span>${I('indian-rupee', 14)}${w.inr}</span><span>${I('leaf', 14)}${w.co2} kg CO₂</span><span>${I('zap', 14)}${w.kwh} kWh</span></div>`; }

  function roomCard(r, kind) {
    const loc = window.locateRoom(r.id, r.meta, 'wifi'), list = indicators(r), score = confidence(list), w = waste(r.emptyMin);
    const open = selRoom === r.id;
    return `<div class="wc glass ${kind}${open ? ' open' : ''}" data-room="${V.esc(r.id)}">
      <button class="wc-top" data-wf="sel" data-room="${V.esc(r.id)}" aria-expanded="${open}"><span><b>${V.esc(r.id)}</b><small>${V.esc(loc.building)} • ${V.esc(loc.floor)}</small></span>
        <span class="tag ${kind === 'waste' ? 'warn' : 'amb'}">${kind === 'waste' ? I('zap', 12) + 'Waste' : I('clock', 12) + 'Watching'}</span></button>
      <div class="wc-mid"><div class="gw">${gauge(score, tone(score))}<small>waste odds</small></div>${metrics(r)}</div>
      ${kind === 'waste' ? tags(w) : `<p class="note" style="margin:8px 0 0">Empty for ${fix(r.emptyMin, 1)} min with HVAC on. Needs ${S.get().settings.minStreak} empty checks in a row to alert.</p>`}
      ${open ? indBlock(list) : ''}
      <div class="btnrow wcb"><button class="btn sm" data-wf="resolve" data-room="${V.esc(r.id)}">${I('circle-check', 14)}Mark resolved</button><button class="btn ghost sm" data-wf="notify" data-room="${V.esc(r.id)}">${I('bell', 14)}Notify guard</button></div></div>`;
  }
  function detail(r) {
    const h = (r.hist || []).slice(-8).reverse();
    const loc = window.locateRoom(r.id, r.meta, 'wifi');
    return `<div class="card glass wdet"><h3>${I('map', 18)}Room ${V.esc(r.id)} details</h3><p class="d">${V.esc(loc.building)} • ${V.esc(loc.floor)} · guard ${V.esc(loc.guard)}</p>
      ${r.feats ? `<p class="note" style="margin:0 0 8px">${V.esc(window.wifiNote(r.feats, r.prob))}</p>` : ''}
      <div class="scroll-x"><table class="tbl"><tr><th>Time</th><th>Devices</th><th>Signal</th><th>P(occ)</th><th>State</th></tr>${h.length ? h.map(x => `<tr><td>${clockOf(x.ts)}</td><td>${x.ndist}</td><td>${x.ndist ? fix(x.mean) + ' dBm' : '–'}</td><td>${fix(x.prob * 100)}%</td><td style="color:var(--${x.occ ? 'green' : 'faint'})">${x.occ ? 'Occupied' : 'Empty'}</td></tr>`).join('') : '<tr><td colspan="5">No history yet</td></tr>'}</table></div></div>`;
  }

  /* ---------- views ---------- */
  const mon = { floor: 1, day: '' };
  function monitorHtml() { return window.Energy.monitorHtml(mon) + (Object.keys(S.get().rooms).length ? `<div class="sec"><h2>${I('radio-tower', 17)}Live feed</h2></div>` + liveHtml() : ''); }
  function liveHtml() {
    const st = S.get(), rooms = Object.values(st.rooms).sort((a, b) => (a.id < b.id ? -1 : 1));
    const L = window.Live;
    if (!rooms.length) return '';
    const g = { waste: [], watch: [], clear: [] }; rooms.forEach(r => g[classify(r)].push(r));
    const m = S.getModel(), src = { demo: 'Demo stream', http: 'HTTP feed', ws: 'WebSocket feed', off: 'No live feed' }[L.mode];
    const sel = selRoom && st.rooms[selRoom];
    return `<div class="card glass wst"><h3>${I('cpu', 18)}Detection Engine Status</h3>
      <div class="er"><span>Rooms monitored</span><b>${rooms.length}</b></div><div class="er"><span>Waste detected</span><b style="color:var(--red)">${g.waste.length}</b></div>
      <div class="er"><span>Under observation</span><b style="color:var(--amber)">${g.watch.length}</b></div><div class="er"><span>Clear</span><b style="color:var(--green)">${g.clear.length}</b></div>
      <div class="er"><span>Source</span><b>${src}${L.mode !== 'off' ? ` · ${L.stats.evals} checks` : ''}</b></div><div class="er"><span>Model</span><b>${m ? 'Trained GBT' : 'Built-in prior'} · ${st.settings.windowMin}-min</b></div>
      <div class="btnrow"><button class="btn sm" data-wf="scan">${I('refresh-cw', 14)}Check now</button></div></div>
      ${g.waste.length ? `<div class="sec"><h2 class="hr">${I('zap', 17)}Waste Detected (${g.waste.length})</h2></div>${g.waste.map(r => roomCard(r, 'waste')).join('')}` : ''}
      ${g.watch.length ? `<div class="sec"><h2 class="ha">${I('clock', 17)}Under Observation (${g.watch.length})</h2></div>${g.watch.map(r => roomCard(r, 'watch')).join('')}` : ''}
      <div class="sec"><h2>${I('circle-check', 17)}Clear Rooms (${g.clear.length})</h2></div>
      <div class="chips">${g.clear.map(r => `<button class="chip ${selRoom === r.id ? 'on' : ''}" data-wf="sel" data-room="${V.esc(r.id)}"><i class="${r.occupied ? 'o' : ''}"></i>${V.esc(r.id)}</button>`).join('') || '<span class="note">None yet.</span>'}</div>
      ${sel ? detail(sel) : ''}`;
  }

  function scenarioHtml() {
    const sc = SCENARIOS.find(x => x.id === scen.id), o = scen.out;
    let res = '';
    if (scen.busy) res = '<p class="note">Running the pipeline…</p>';
    else if (o && o.error) res = `<div class="err">${V.esc(o.error)}</div>`;
    else if (o) {
      const rm = o.res.rooms[0], w = o.res.wins, lastW = w[w.length - 1];
      const r = { id: scen.room, feats: lastW.feats, prob: lastW.prob, emptyMin: rm.emptyStreak * o.windowMin, hvac: lastW.hvac, occupied: lastW.pred === 'OCCUPIED' };
      const list = indicators(r), score = confidence(list), bad = rm.alert, ww = waste(r.emptyMin);
      res = `<div class="res-big ${bad ? '' : 'empty'}" style="${bad ? 'background:var(--red-soft)' : ''}"><span class="p" style="${bad ? 'color:var(--red)' : ''}">${bad ? I('triangle-alert', 28) : I('circle-check', 28)}</span><div><b>${bad ? 'HVAC waste detected' : r.occupied ? 'Room is occupied' : 'No waste'}</b><small>${bad ? `${scen.room} sat empty for ${rm.emptyStreak * o.windowMin} min with the AC running.` : r.occupied ? 'Wi-Fi shows people in the room.' : 'The AC was off when the room emptied.'}</small></div></div>
        ${bad ? tags(ww) : ''}
        <div class="wc-mid" style="margin-top:12px"><div class="gw">${gauge(score, tone(score))}<small>waste odds</small></div>${metrics(r)}</div>
        <h4>Timeline (${o.windowMin}-minute windows)</h4><div class="tl">${w.map(x => `<div title="${clockOf(x.start)} · ${fix(x.prob * 100)}% occupied"><i class="${x.pred === 'OCCUPIED' ? '' : 'lo'}" style="height:${Math.max(6, Math.round(x.prob * 100))}%"></i><small>${x.hvac ? 'AC' : '—'}</small></div>`).join('')}</div>
        <p class="note">Bars show P(occupied) per window. AC marks windows where the unit was running.</p>${indBlock(list)}
        <div class="btnrow"><button class="btn sm" data-wf="send">${I('send', 14)}Send to dashboard</button></div>`;
    }
    return `<div class="card glass"><h3>${I('flask-conical', 18)}Scenario Simulator</h3><p class="d">Pick a hostel room, then replay a situation as Wi-Fi polls through the occupancy engine.</p>
      <div class="chips">${C.DEMO_ROOMS.map(id => `<button class="chip ${scen.room === id ? 'on' : ''}" data-wf="room" data-room="${id}">${id}</button>`).join('')}</div>
      <div class="scn">${SCENARIOS.map(x => `<button class="${x.id === scen.id ? 'on' : ''}" data-wf="scn" data-id="${x.id}">${I(x.icon, 18)}<span>${x.label}</span></button>`).join('')}</div>
      <p class="note">${sc.d}</p><div class="btnrow"><button class="btn" data-wf="run">${I('play', 15)}Run scenario</button></div><div id="scn-out">${res}</div></div>`;
  }

  function genRows(room, id) {
    let s = 7; const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
    const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const t0 = Math.floor(Date.now() / 1000 / 300) * 300 - 2400, ap = 'AP-' + room, rows = [];
    for (let i = 0; i < 80; i++) {
      const t = t0 + i * 30, min = i / 2; let nd = 0, hv = 'ON';
      if (id === 'class_ends_hvac_on') nd = min < 15 ? 3 : 0;
      else if (id === 'class_ends_hvac_off') { nd = min < 15 ? 3 : 0; hv = min < 17 ? 'ON' : 'OFF'; }
      else if (id === 'hvac_fault') nd = min < 5 ? 2 : 0;
      else nd = Math.floor(min / 5) % 2 === 1 ? 2 : 0;
      let seen = 0;
      for (let d = 0; d < nd; d++) if (rnd() < 0.95) { rows.push({ Timestamp: t, Room: room, Hashed_MAC: room + '-d' + d, RSSI_dBm: +(-52 - d * 3 + g() * 3).toFixed(1), Connected_AP: ap, HVAC_Status: hv }); seen++; }
      if (!seen) rows.push({ Timestamp: t, Room: room, Hashed_MAC: '', RSSI_dBm: '', Connected_AP: '', HVAC_Status: hv });
    }
    return rows;
  }
  async function runScenario() {
    const s = S.get().settings; scen.busy = true; scen.out = null; paint(true);
    try {
      const { res } = await window.Compute.call('run', { rows: genRows(scen.room, scen.id), options: { windowMin: s.windowMin, smooth: s.smooth, assumeHvac: true, minStreak: s.minStreak, hvacKw: C.HVAC_KW }, model: S.getModel() });
      scen.out = { res, windowMin: s.windowMin };
    } catch (e) { scen.out = { error: e.message }; }
    scen.busy = false; paint(true);
  }
  function sendScenario() {
    const o = scen.out; if (!o || !o.res) return;
    const rm = o.res.rooms[0];
    S.updateRooms([{ room: scen.room, state: rm.state, prob: rm.prob, hvac: rm.hvac, feats: rm.feats, hist: rm.hist, ts: rm.end, streak: rm.emptyStreak, emptyMin: rm.emptyStreak * o.windowMin }], 'scenario');
    const a = rm.alert && S.raise(scen.room, { kind: 'wifi', alert: { prob: rm.prob, source: 'scenario', wifi: window.wifiNote(rm.feats, rm.prob) } });
    toast(a ? `Alert raised for ${scen.room}` : rm.alert ? `${scen.room} already has an open alert` : `${scen.room} updated on the dashboard`);
  }

  /* ---------- shell ---------- */
  function strip() {
    const x = S.get().savings, live = window.Live.mode !== 'off';
    return `<span class="grp"><span class="led ${live ? 'live' : ''}"></span>${live ? 'Live feed' : x ? (x.demo ? 'Sample data' : 'Your data') : 'No data'}</span>${x ? `<span class="grp">${I('wifi', 14)}${x.sampled} rooms</span><span class="grp">${I('users', 14)}${Math.round(x.occPct)}% occupied</span><span class="grp">${I('zap', 14)}${x.flaggedBlocks} groups flagged</span>` : ''}`;
  }
  function paint(force) {
    if (!root) return;
    const st = root.querySelector('#wf-strip'); if (st) { const h = strip(); if (st.dataset.h !== h) { st.dataset.h = h; st.innerHTML = h; } }
    if (view !== 'monitor' && view !== 'scenarios') return;
    const html = view === 'monitor' ? monitorHtml() : scenarioHtml();
    if (!force && html === lastHtml) return;
    const sc = root.scrollTop;
    body.innerHTML = html; lastHtml = html;
    root.scrollTop = sc;
  }
  function schedule() { if (raf) return; raf = setTimeout(() => { raf = 0; paint(); }, 250); }
  function setView(v) {
    view = v; lastHtml = '';
    root.querySelectorAll('#wf-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    window.Sim.unmount();
    if (v === 'data' || v === 'live') { body.innerHTML = ''; window.Sim.mount(body, v); } else paint(true);
  }

  function onClick(e) {
    const el = e.target.closest('[data-wf]'); if (!el) return;
    const a = el.dataset.wf, room = el.dataset.room, st = S.get();
    if (a === 'mfloor') { mon.floor = +el.dataset.floor; paint(true); }
    else if (a === 'sel') { selRoom = selRoom === room ? null : room; paint(true); }
    else if (a === 'scan') { if (window.Live.mode === 'off') toast('Start a live feed first'); else { window.Live.evaluate(); toast('Checking all rooms'); } }
    else if (a === 'resolve') {
      const al = S.q.active().find(x => x.room === room);
      if (al) S.resolve(al.id, 'admin');
      else { st.hvacOff[room] = true; st.cooldown[room] = Date.now() + 600000; if (st.rooms[room]) st.rooms[room].hvac = false; S.save(); S.emit('rooms'); }
      toast(`${room} marked resolved, AC off`);
    } else if (a === 'notify') {
      const r = st.rooms[room], n = S.raise(room, { kind: 'wifi', meta: r && r.meta, alert: { prob: r ? r.prob : 0, source: 'wifi-monitor', wifi: r ? window.wifiNote(r.feats, r.prob) : '' } });
      toast(n ? `Guard ${n.guard} notified` : `${room} already has an open alert`);
    } else if (a === 'room') { scen.room = room; scen.out = null; paint(true); }
    else if (a === 'scn') { scen.id = el.dataset.id; scen.out = null; paint(true); }
    else if (a === 'run') runScenario();
    else if (a === 'send') sendScenario();
  }

  function mount(el) {
    unmount(); root = el;
    el.innerHTML = `<div class="wf-head glass"><div class="strip" id="wf-strip"></div></div>
      <div class="seg wseg" id="wf-seg"><button data-v="monitor">Monitor</button><button data-v="scenarios">Scenarios</button><button data-v="data">Data</button><button data-v="live">Live</button></div><div id="wf-body" class="wf-body"></div>`;
    body = el.querySelector('#wf-body');
    el.querySelector('#wf-seg').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.v !== view) setView(b.dataset.v); };
    el.onclick = onClick; el.onchange = e => { const t = e.target.closest('[data-wf="mday"]'); if (t) { mon.day = t.value; paint(true); } };
    offStore = S.sub(k => { if (k === 'rooms' || k === 'alerts') schedule(); });
    offLive = window.Live.on(() => { if (root) schedule(); });
    setView(view);
  }
  function unmount() {
    if (offStore) offStore(); if (offLive) offLive(); offStore = offLive = null; clearTimeout(raf); raf = 0;
    window.Sim.unmount(); if (root) { root.onclick = null; root.onchange = null; } root = null; body = null; lastHtml = '';
  }
  function open(v) { if (v) view = v; }
  return { mount, unmount, open, indicators, confidence, waste, gauge, tone, indBlock, tags, fix, clockOf };
})();
