/*
 * "Academic" tab: classroom HVAC waste monitor driven by the room sensors (each classroom has a CO2 sensor OR a ToF door counter).
 *   Monitor    classrooms grouped as Waste Detected / Under Observation / Clear, then the floor guards and open alerts
 *   Scenarios  scripted situations replayed through the sensor engine
 *   Live       demo stream, HTTP polling, WebSocket (what the ESP32 nodes feed through the relay)
 * The Wi-Fi tab does the same job for hostel rooms with Wi-Fi occupancy.
 */
window.Classroom = (function () {
  const S = window.Store, C = window.CFG, I = window.icon, V = window.V, W = window.Wifi, X = window.Sensors;
  let root = null, body = null, view = 'monitor', selRoom = null, offStore = null, offLive = null, raf = 0, lastHtml = '';
  const scen = { sensor: 'co2', room: 'E-201', id: 'class_ends_hvac_on', out: null };
  const KIND = { co2: 'CO₂ sensor', tof: 'ToF door counter' };
  const fix = W.fix, esc = V.esc, toast = m => window.App && window.App.toast(m);
  const roomsOf = k => C.CLASS_ROOMS.filter(r => r.sensor === k).map(r => r.id);

  /* ---------- evidence: indicators, same shape as the hostel Wi-Fi ones ---------- */
  function indicators(r) {
    const L = (name, weight, score, confidence, details) => ({ name, weight, score, confidence, details }), out = [], m = r.emptyMin || 0;
    if (r.sensor === 'co2') {
      const ex = r.ex || 0, sl = r.slope || 0;
      out.push(L('CO₂ Level', 0.30, ex < 40 ? 95 : ex < 100 ? 80 : ex < 200 ? 55 : ex < 350 ? 30 : 10, 0.7, `${fix(r.ppm)} ppm, ${fix(ex)} above outdoor air`));
      out.push(L('CO₂ Trend', 0.30, sl >= 3 ? 5 : sl >= 1 ? 15 : sl > -1 ? (ex < 100 ? 70 : 30) : sl > -4 ? 80 : 95, 0.65, Math.abs(sl) < 1 ? 'Steady' : `${sl > 0 ? 'Rising' : 'Falling'} ${fix(Math.abs(sl), 1)} ppm/min`));
      out.push(L('Occupancy Model', 0.30, (1 - r.prob) * 100, 0.8, `P(occupied) ${fix(r.prob * 100)}%`));
    } else {
      const n = r.count || 0, since = r.lastCross == null ? null : (r.ts - r.lastCross) / 60, stale = since != null && since > 120;
      out.push(L('People Count', 0.55, n === 0 ? 95 : n === 1 ? 20 : 5, 0.85, n ? `${n} counted inside` : '0 inside, every entry has a matching exit'));
      out.push(L('Last Crossing', 0.20, n === 0 ? (since != null && since < 5 ? 85 : 95) : stale ? 55 : 10, n === 0 ? 0.9 : stale ? 0.4 : 0.6,
        since == null ? 'No crossing since the node started' : `Last crossing ${fix(since)} min ago`));
      out.push(L('Occupancy Model', 0.15, (1 - r.prob) * 100, 0.8, `P(occupied) ${fix(r.prob * 100)}%`));
    }
    out.push(L('Time Empty', 0.10, m >= 30 ? 95 : m >= 10 ? 80 : m >= 5 ? 60 : 30, Math.min(0.95, 0.5 + m / 120), `Empty for ${fix(m)} min`));
    return out;
  }
  function classify(r) {
    if (r.occupied || !r.hvac || r.offline) return 'clear';
    return S.q.active().some(a => a.room === r.id) || (r.streak >= S.get().settings.minStreak && r.emptyMin >= C.CLASS_GRACE_MIN) ? 'waste' : 'watch';
  }
  function metrics(r) {
    const cell = (l, v) => `<div><small>${l}</small><b>${v}</b></div>`, since = r.lastCross == null ? 'none yet' : fix((r.ts - r.lastCross) / 60) + ' min ago';
    return `<div class="wm">${r.sensor === 'co2'
      ? cell('CO₂', fix(r.ppm) + ' ppm') + cell('Trend', (r.slope > 0 ? '+' : '') + fix(r.slope, 1) + '/min') + cell('Temp', r.temp == null ? '–' : fix(r.temp, 1) + ' °C') + cell('P(occupied)', fix(r.prob * 100) + '%')
      : cell('Inside', r.count) + cell('Entered', r.inN) + cell('Exited', r.outN) + cell('Last crossing', since)}</div>`;
  }

  /* ---------- pieces ---------- */
  function roomCard(r, kind) {
    const loc = window.locateRoom(r.id, r.meta, 'class'), list = indicators(r), score = W.confidence(list), w = W.waste(r.emptyMin), open = selRoom === r.id;
    return `<div class="wc glass ${kind}${open ? ' open' : ''}" data-room="${esc(r.id)}">
      <button class="wc-top" data-cl="sel" data-room="${esc(r.id)}" aria-expanded="${open}"><span><b>${esc(r.id)}</b><small>${esc(loc.building)} • ${esc(loc.floor)} • ${KIND[r.sensor]}</small></span>
        <span class="tag ${kind === 'waste' ? 'warn' : 'amb'}">${kind === 'waste' ? I('zap', 12) + 'Waste' : I('clock', 12) + 'Watching'}</span></button>
      <div class="wc-mid"><div class="gw">${W.gauge(score, W.tone(score))}<small>waste odds</small></div>${metrics(r)}</div>
      ${kind === 'waste' ? W.tags(w) : `<p class="note" style="margin:8px 0 0">Empty for ${fix(r.emptyMin, 1)} min with HVAC on. Alerts after ${C.CLASS_GRACE_MIN} min.</p>`}
      ${open ? W.indBlock(list) : ''}
      <div class="btnrow wcb"><button class="btn sm" data-cl="resolve" data-room="${esc(r.id)}">${I('circle-check', 14)}Mark resolved</button><button class="btn ghost sm" data-cl="notify" data-room="${esc(r.id)}">${I('bell', 14)}Notify guard</button>${r.sensor === 'tof' ? `<button class="btn ghost sm" data-cl="zero" data-room="${esc(r.id)}">${I('refresh-cw', 14)}Reset count</button>` : ''}</div></div>`;
  }
  function detail(r) {
    const h = (r.hist || []).slice(-8).reverse(), loc = window.locateRoom(r.id, r.meta, 'class'), co2 = r.sensor === 'co2';
    return `<div class="card glass wdet"><h3>${I('map', 18)}Room ${esc(r.id)} details</h3><p class="d">${esc(loc.building)} • ${esc(loc.floor)} · ${KIND[r.sensor]} · guard ${esc(loc.guard)}</p>
      <p class="note" style="margin:0 0 8px">${esc(window.sensorNote(r))}</p>
      <div class="scroll-x"><table class="tbl"><tr><th>Time</th><th>${co2 ? 'CO₂' : 'Inside'}</th><th>P(occ)</th><th>State</th></tr>${h.length ? h.map(x => `<tr><td>${W.clockOf(x.ts)}</td><td>${co2 ? fix(x.v) + ' ppm' : x.v}</td><td>${fix(x.prob * 100)}%</td><td style="color:var(${x.occ ? '--green' : '--muted'})">${x.occ ? 'Occupied' : 'Empty'}</td></tr>`).join('') : '<tr><td colspan="4">No history yet</td></tr>'}</table></div></div>`;
  }
  function guardsAndAlerts() {
    const g = C.GUARDS[C.ACADEMIC], un = S.q.academic().filter(S.isActive);
    return `<div class="sec"><h2>${I('shield-check', 17)}Guard-to-Floor Mapping</h2></div>
      <div class="map glass"><h3>${C.ACADEMIC}</h3>${Object.keys(g).map(f => `<div class="r"><b style="font-weight:500">${f}</b><span>${I('user', 15)}${g[f]}</span></div>`).join('')}</div>
      <div class="sec"><h2>${I('zap', 17)}HVAC Alerts (${un.length})</h2></div>
      ${un.length ? un.map(a => V.alertCard(a, 'admin')).join('') : `<div class="empty glass">No alerts yet.</div>`}`;
  }

  /* ---------- views ---------- */
  function monitorHtml() {
    const st = S.get(), rooms = Object.values(st.classes).sort((a, b) => (a.id < b.id ? -1 : 1)), L = X;
    if (!rooms.length) return `<div class="empty glass">${I('wind', 20)}<br>No classrooms reporting yet. Start the demo stream or connect the sensor feed from the Live tab.</div>${guardsAndAlerts()}`;
    const g = { waste: [], watch: [], clear: [] }; rooms.forEach(r => g[classify(r)].push(r));
    const n = k => rooms.filter(r => r.sensor === k).length, off = rooms.filter(r => r.offline).length;
    const src = { demo: 'Demo stream', http: 'HTTP feed', ws: 'WebSocket feed', off: 'No live feed' }[L.mode], sel = selRoom && st.classes[selRoom];
    return `<div class="card glass wst"><h3>${I('cpu', 18)}Classroom Sensor Status</h3>
      <div class="er"><span>Rooms monitored</span><b>${rooms.length}</b></div><div class="er"><span>Waste detected</span><b style="color:var(--red)">${g.waste.length}</b></div>
      <div class="er"><span>Under observation</span><b style="color:var(--amber)">${g.watch.length}</b></div><div class="er"><span>Clear</span><b style="color:var(--green)">${g.clear.length}</b></div>
      <div class="er"><span>Sensors</span><b>${n('co2')} CO₂ · ${n('tof')} ToF${off ? ` · ${off} offline` : ''}</b></div><div class="er"><span>Source</span><b>${src}${L.mode !== 'off' ? ` · ${L.stats.evals} checks` : ''}</b></div>
      <div class="btnrow"><button class="btn sm" data-cl="scan">${I('refresh-cw', 14)}Check now</button></div></div>
      ${g.waste.length ? `<div class="sec"><h2 class="hr">${I('zap', 17)}Waste Detected (${g.waste.length})</h2></div>${g.waste.map(r => roomCard(r, 'waste')).join('')}` : ''}
      ${g.watch.length ? `<div class="sec"><h2 class="ha">${I('clock', 17)}Under Observation (${g.watch.length})</h2></div>${g.watch.map(r => roomCard(r, 'watch')).join('')}` : ''}
      <div class="sec"><h2>${I('circle-check', 17)}Clear Rooms (${g.clear.length})</h2></div>
      <div class="chips">${g.clear.map(r => `<button class="chip ${selRoom === r.id ? 'on' : ''}" data-cl="sel" data-room="${esc(r.id)}"><i class="${r.occupied ? 'o' : ''}"></i>${esc(r.id)}</button>`).join('') || '<span class="note">None yet.</span>'}</div>
      ${sel ? detail(sel) : ''}${guardsAndAlerts()}`;
  }

  function scenarioHtml() {
    const sc = X.SCEN.find(x => x.id === scen.id), o = scen.out; let res = '';
    if (o) {
      const last = o.series[o.series.length - 1], bad = o.series.some(x => x.alert), r = Object.assign({ id: scen.room }, last), list = indicators(r), score = W.confidence(list), ww = W.waste(last.emptyMin);
      res = `<div class="res-big ${bad ? '' : 'empty'}" style="${bad ? 'background:var(--red-soft)' : ''}"><span class="p" style="${bad ? 'color:var(--red)' : ''}">${bad ? I('triangle-alert', 28) : I('circle-check', 28)}</span><div><b>${bad ? 'HVAC waste detected' : last.occupied ? 'Room is occupied' : 'No waste'}</b><small>${bad ? `${scen.room} sat empty for ${fix(last.emptyMin)} min with the AC running.` : last.occupied ? (scen.sensor === 'co2' ? 'CO₂ shows people in the room.' : 'The door counter shows people inside.') : 'The AC was off when the room emptied.'}</small></div></div>
        ${bad ? W.tags(ww) : ''}
        <div class="wc-mid" style="margin-top:12px"><div class="gw">${W.gauge(score, W.tone(score))}<small>waste odds</small></div>${metrics(r)}</div>
        <h4>Timeline (every 3 minutes)</h4><div class="tl">${o.series.filter((x, i) => i % 6 === 5).map(x => `<div title="${W.clockOf(x.ts)} · ${fix(x.prob * 100)}% occupied"><i class="${x.occupied ? '' : 'lo'}" style="height:${Math.max(6, Math.round(x.prob * 100))}%"></i><small>${x.hvac ? 'AC' : '—'}</small></div>`).join('')}</div>
        <p class="note">Bars show P(occupied). AC marks readings where the unit was running.</p>${W.indBlock(list)}
        <div class="btnrow"><button class="btn sm" data-cl="send">${I('send', 14)}Send to dashboard</button></div>`;
    }
    return `<div class="card glass"><h3>${I('flask-conical', 18)}Scenario Simulator</h3><p class="d">Pick a classroom sensor and a room, then replay an hour of readings through the sensor engine.</p>
      <div class="chips">${['co2', 'tof'].map(k => `<button class="chip ${scen.sensor === k ? 'on' : ''}" data-cl="sensor" data-k="${k}">${KIND[k]}</button>`).join('')}</div>
      <div class="chips">${roomsOf(scen.sensor).map(id => `<button class="chip ${scen.room === id ? 'on' : ''}" data-cl="room" data-room="${id}">${id}</button>`).join('')}</div>
      <div class="scn">${X.SCEN.map(x => `<button class="${x.id === scen.id ? 'on' : ''}" data-cl="scn" data-id="${x.id}">${I(x.icon, 18)}<span>${x.label}</span></button>`).join('')}</div>
      <p class="note">${sc.d}</p><div class="btnrow"><button class="btn" data-cl="run">${I('play', 15)}Run scenario</button></div><div id="scn-out">${res}</div></div>`;
  }
  const replayOpts = () => ({ assumeHvac: true, minStreak: S.get().settings.minStreak, graceMin: C.CLASS_GRACE_MIN, off: false });
  function runScenario() { scen.out = { series: X.replay(X.scenarioRows(scen.sensor, scen.room, scen.id), replayOpts()) }; paint(true); }
  function sendScenario() {
    const o = scen.out; if (!o) return;
    const last = o.series[o.series.length - 1], bad = o.series.some(x => x.alert);
    S.updateClasses([Object.assign({ room: scen.room, offline: false, hist: [] }, last)], 'scenario');
    const a = bad && S.raise(scen.room, { kind: 'class', alert: { prob: last.prob, source: 'scenario', ev: { kind: last.sensor, text: window.sensorNote(last) } } });
    toast(a ? `Alert raised for ${scen.room}` : bad ? `${scen.room} already has an open alert` : `${scen.room} updated on the dashboard`);
  }

  function liveHtml() {
    const s = S.get().settings;
    return `<div class="card glass"><h3>${I('radio-tower', 19)}Sensor feed <span class="tag emp" id="lv-tag" style="margin-left:auto">idle</span></h3>
      <p class="d">CO₂ sensors and ToF door counters stream readings in. Classrooms that sit empty with the AC on raise alerts for the floor's guard.</p>
      <div class="seg" id="sg-mode"><button data-m="demo">Demo stream</button><button data-m="http">HTTP</button><button data-m="ws">WebSocket</button><button data-m="off">Off</button></div>
      <div id="lv-url" class="hide"><label class="fl" for="lv-u">Endpoint URL</label><input class="field" id="lv-u" inputmode="url" placeholder="https://your-relay/sensors" value="${esc(s.curl)}" autocomplete="off">
        <label class="fl" for="lv-p" id="lv-pl">Poll every (seconds)</label><input class="field" id="lv-p" type="number" min="2" max="300" value="${s.cpoll}"></div>
      <div class="btnrow"><button class="btn" id="b-live">${I('play', 15)}Connect</button><button class="btn danger sm hide" id="b-livex">${I('x', 15)}Disconnect</button></div>
      <div class="status" id="lv-status"></div>
      <details class="dt"><summary>Payload format</summary><pre class="code">[
  { "Timestamp": 1796291024, "Room": "E-201", "Sensor": "co2",
    "CO2_ppm": 812, "Temp_C": 24.6, "RH": 47, "HVAC": 1 },
  { "Timestamp": 1796291024, "Room": "E-202", "Sensor": "tof",
    "In": 31, "Out": 12, "HVAC": 1 }
]</pre><p class="note">One sensor kind per classroom. ToF nodes send running totals since boot (people inside = In − Out), so a repeated or late message never double-counts. Timestamp is epoch seconds or any common date-time. HVAC is optional (1/0, or ON/OFF). HTTP: GET returns that array (or {"rows": [...]}), with <code>?since=&lt;epoch&gt;</code> appended after the first call. The server must allow CORS, and an HTTPS site needs an HTTPS endpoint.</p></details></div>`;
  }
  function refreshLive() {
    if (!root || view !== 'live') return;
    const st = X.stats, s = S.get().settings, run = X.mode !== 'off', sel = run ? X.mode : s.cmode, $ = q => root.querySelector(q);
    if (!$('#sg-mode')) return;
    $('#sg-mode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === sel));
    $('#lv-url').classList.toggle('hide', !(sel === 'http' || sel === 'ws')); $('#lv-pl').classList.toggle('hide', sel !== 'http'); $('#lv-p').classList.toggle('hide', sel !== 'http');
    $('#b-live').classList.toggle('hide', run || sel === 'off'); $('#b-livex').classList.toggle('hide', !run);
    const tag = $('#lv-tag'); tag.textContent = run ? st.status : 'idle'; tag.className = 'tag ' + (st.status === 'live' ? 'occ' : st.status === 'error' ? 'warn' : 'emp'); tag.style.marginLeft = 'auto';
    $('#lv-status').innerHTML = run
      ? `<div><span class="led ${st.status}"></span>${{ demo: 'Demo stream', http: 'HTTP polling', ws: 'WebSocket' }[X.mode]}</div><div><span>readings</span> ${st.polls.toLocaleString()}</div><div><span>evaluations</span> ${st.evals}</div><div><span>rooms</span> ${st.rooms}</div>${st.error ? `<div style="color:var(--red)">${esc(st.error)}</div>` : ''}`
      : '<div><span class="led"></span>Not connected</div>';
  }
  function bindLive() {
    const $ = q => root.querySelector(q), set = patch => S.set({ settings: Object.assign({}, S.get().settings, patch) }, 'settings');
    $('#sg-mode').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m === 'off') { X.stop(); set({ cmode: 'off' }); } else if (b.dataset.m === 'demo') { set({ cmode: 'demo' }); X.start('demo'); }
      else { $('#sg-mode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); $('#lv-url').classList.remove('hide'); $('#lv-pl').classList.toggle('hide', b.dataset.m !== 'http'); $('#lv-p').classList.toggle('hide', b.dataset.m !== 'http'); $('#b-live').classList.remove('hide'); }
      refreshLive();
    };
    $('#b-live').onclick = () => {
      const m = $('#sg-mode .on').dataset.m, url = $('#lv-u').value.trim(), pollSec = +$('#lv-p').value || 10;
      if (!url) { toast('Enter the endpoint URL first'); return; }
      set({ cmode: m, curl: url, cpoll: pollSec }); X.start(m, { url, pollSec });
    };
    $('#b-livex').onclick = () => { X.stop(); refreshLive(); };
  }

  /* ---------- shell ---------- */
  function strip() {
    const rooms = Object.values(S.get().classes), g = { waste: 0, watch: 0 };
    rooms.forEach(r => { const k = classify(r); if (g[k] != null) g[k]++; });
    const live = X.mode !== 'off';
    return `<span class="grp"><span class="led ${live ? 'live' : ''}"></span>${live ? 'Live' : 'Idle'}</span><span class="grp">${I('zap', 14)}${g.waste} waste</span><span class="grp">${I('clock', 14)}${g.watch} watching</span><span class="grp">${rooms.length} classrooms</span>`;
  }
  function paint(force) {
    if (!root) return;
    const st = root.querySelector('#cl-strip'); if (st) { const h = strip(); if (st.dataset.h !== h) { st.dataset.h = h; st.innerHTML = h; } }
    if (view === 'live') { refreshLive(); return; }
    const html = view === 'monitor' ? monitorHtml() : scenarioHtml();
    if (!force && html === lastHtml) return;
    const sc = root.scrollTop; body.innerHTML = html; lastHtml = html; root.scrollTop = sc;
  }
  function schedule() { if (raf) return; raf = setTimeout(() => { raf = 0; paint(); }, 250); }
  function setView(v) {
    view = v; lastHtml = '';
    root.querySelectorAll('#wf-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'live') { body.innerHTML = liveHtml(); bindLive(); refreshLive(); } else paint(true);
  }

  function onClick(e) {
    const el = e.target.closest('[data-cl]'); if (!el) return;
    const a = el.dataset.cl, room = el.dataset.room, st = S.get();
    if (a === 'sel') { selRoom = selRoom === room ? null : room; paint(true); }
    else if (a === 'scan') { if (X.mode === 'off') toast('Start the sensor feed first'); else { X.evaluate(); toast('Checking all classrooms'); } }
    else if (a === 'resolve') {
      const al = S.q.active().find(x => x.room === room);
      if (al) S.resolve(al.id, 'admin');
      else { st.hvacOff[room] = true; st.cooldown[room] = Date.now() + 600000; if (st.classes[room]) st.classes[room].hvac = false; S.save(); S.emit('classes'); }
      toast(`${room} marked resolved, AC off`);
    } else if (a === 'notify') {
      const r = st.classes[room], n = S.raise(room, { kind: 'class', alert: { prob: r ? r.prob : 0, source: 'sensor-monitor', ev: r ? { kind: r.sensor, text: window.sensorNote(r) } : null } });
      toast(n ? `Guard ${n.guard} notified` : `${room} already has an open alert`);
    } else if (a === 'zero') { X.zero(room); toast(`${room} count reset to 0`); }
    else if (a === 'sensor') { scen.sensor = el.dataset.k; scen.room = roomsOf(scen.sensor)[0]; scen.out = null; paint(true); }
    else if (a === 'room') { scen.room = room; scen.out = null; paint(true); }
    else if (a === 'scn') { scen.id = el.dataset.id; scen.out = null; paint(true); }
    else if (a === 'run') runScenario();
    else if (a === 'send') sendScenario();
  }

  function mount(el) {
    unmount(); root = el;
    el.innerHTML = `<div class="wf-head glass"><div class="strip" id="cl-strip"></div></div>
      <div class="seg wseg" id="wf-seg"><button data-v="monitor">Monitor</button><button data-v="scenarios">Scenarios</button><button data-v="live">Live</button></div><div id="wf-body" class="wf-body"></div>`;
    body = el.querySelector('#wf-body');
    el.querySelector('#wf-seg').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.v !== view) setView(b.dataset.v); };
    el.onclick = onClick;
    offStore = S.sub(k => { if (k === 'classes' || k === 'alerts') schedule(); });
    offLive = X.on(() => { if (root) schedule(); });
    if (view === 'data') view = 'monitor';
    setView(view);
  }
  function unmount() {
    if (offStore) offStore(); if (offLive) offLive(); offStore = offLive = null; clearTimeout(raf); raf = 0;
    if (root) root.onclick = null; root = null; body = null; lastHtml = '';
  }
  function open(v) { if (v) view = v; }
  return { mount, unmount, open };
})();
