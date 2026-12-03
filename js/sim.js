/* "Sim" tab: quick RSSI check, Excel/CSV upload, model controls and the live pipeline. */
window.Sim = (function () {
  const S = window.Store, C = window.CFG, I = window.icon, V = window.V;
  const E = window.BEOSEngine;
  let root = null, part = 'data', rows = null, fileName = '', last = null, busy = false, offLive = null, offStore = null;
  const mem = { room: 'H-201', rssi: '-52, -55, -51, -58, -54, -53, -56, -52, -55, -57', hvac: true, quick: null };

  const pct = x => (x * 100).toFixed(1) + '%';
  const fix = (x, d) => (isFinite(x) ? x.toFixed(d == null ? 1 : d) : '–');
  const opts = () => { const s = S.get().settings; return { windowMin: s.windowMin, smooth: s.smooth, assumeHvac: s.assumeHvac, minStreak: s.minStreak, hvacKw: C.HVAC_KW }; };
  const toast = m => window.App && window.App.toast(m);

  function explain(f) {
    if (!f.n_real) return 'No device was seen on this room’s access point in the window.';
    const parts = [`${f.ndist} device${f.ndist === 1 ? '' : 's'} on the room AP`, `mean ${fix(f.mean)} dBm`];
    if (f.frac_absent > 0.01) parts.push(`${Math.round(f.frac_absent * 100)}% of polls saw no device`);
    if (f.tsl > 0) parts.push(`last seen ${Math.round(f.tsl)} s before window end`);
    return parts.join(' · ');
  }

  /* ---------- template ---------- */
  function template() {
    const s = S.get().settings;
    return `
    <div class="card glass"><h3>${I('cpu', 19)}RSSI Occupancy Engine</h3>
      <p class="d">Your notebook pipeline, running here: missing → −72, IQR outliers, smoothing, ${'5 / 10'}-minute windows, 13 features, then the model.</p>
      <div class="seg" id="sg-win"><button data-w="5" class="${s.windowMin === 5 ? 'on' : ''}">5-min windows</button><button data-w="10" class="${s.windowMin === 10 ? 'on' : ''}">10-min windows</button></div>
      <div class="opts"><span class="opt"><button class="sw ${s.smooth ? 'on' : ''}" id="sw-smooth" role="switch" aria-checked="${s.smooth}" aria-label="Smoothing"></button>RSSI smoothing (rolling mean, 3)</span>
        <span class="opt"><button class="sw ${s.assumeHvac ? 'on' : ''}" id="sw-hvac" role="switch" aria-checked="${s.assumeHvac}" aria-label="Assume HVAC"></button>Assume HVAC is on if file has no HVAC column</span></div>
      <div class="mline"><span id="mname">Model: <b>built-in prior</b></span></div>
      <div class="btnrow"><button class="btn ghost sm" id="b-loadm">${I('upload', 15)}Load model.json</button><button class="btn ghost sm" id="b-train" disabled>${I('flask-conical', 15)}Train on upload</button><button class="btn ghost sm hide" id="b-clearm">${I('x', 15)}Use built-in</button></div>
      <input type="file" id="f-model" accept=".json,application/json" class="hide">
      <div class="prog hide" id="train-prog"><i></i></div><div id="train-out"></div></div>

    <div class="card glass"><h3>${I('activity', 19)}Quick RSSI check</h3>
      <p class="d">Type readings for one room. Leave a slot blank for a poll where no device was seen.</p>
      <label class="fl" for="q-room">Room</label><input class="field" id="q-room" value="${V.esc(mem.room)}" autocomplete="off" autocapitalize="characters">
      <label class="fl" for="q-rssi">RSSI values (dBm), one per 30 s poll</label><textarea class="field" id="q-rssi" spellcheck="false">${V.esc(mem.rssi)}</textarea>
      <div class="opts"><span class="opt"><button class="sw ${mem.hvac ? 'on' : ''}" id="sw-qhvac" role="switch" aria-checked="${mem.hvac}" aria-label="HVAC running"></button>HVAC is running</span></div>
      <div class="btnrow"><button class="btn" id="b-quick">${I('scan-line', 16)}Check occupancy</button></div><div id="quick-out"></div></div>

    <div class="card glass"><h3>${I('file-spreadsheet', 19)}Upload Excel / CSV</h3>
      <p class="d">Columns: <b>Timestamp, Room, Hashed_MAC, RSSI_dBm, Connected_AP</b>. Optional: GT_Room_Status (to score accuracy and train), HVAC_Status, Building, Floor.</p>
      <label class="drop" id="drop" for="f-data">${I('upload', 24)}<span>Drop a file or tap to browse</span><small>.xlsx · .xls · .csv — processed on this device, nothing is uploaded</small></label>
      <input type="file" id="f-data" accept=".xlsx,.xls,.csv,text/csv" class="hide">
      <div class="btnrow"><a class="btn ghost sm" href="sample-data/sample_rssi.xlsx" download>${I('download', 15)}Sample file</a></div>
      <div id="up-out"></div></div>

<!--LIVE-->
    <div class="card glass"><h3>${I('radio-tower', 19)}Live pipeline <span class="tag emp" id="lv-tag" style="margin-left:auto">idle</span></h3>
      <p class="d">Stream polls into the same engine. Rooms that sit empty with HVAC on raise alerts for the floor's guard.</p>
      <div class="seg" id="sg-mode"><button data-m="demo">Demo stream</button><button data-m="http">HTTP</button><button data-m="ws">WebSocket</button><button data-m="off">Off</button></div>
      <div id="lv-url" class="hide"><label class="fl" for="lv-u">Endpoint URL</label><input class="field" id="lv-u" inputmode="url" placeholder="https://your-host/api/polls" value="${V.esc(s.url)}" autocomplete="off">
        <label class="fl" for="lv-p" id="lv-pl">Poll every (seconds)</label><input class="field" id="lv-p" type="number" min="2" max="300" value="${s.pollSec}"></div>
      <div class="btnrow"><button class="btn" id="b-live">${I('play', 15)}Connect</button><button class="btn danger sm hide" id="b-livex">${I('x', 15)}Disconnect</button></div>
      <div class="status" id="lv-status"></div><div id="lv-rooms"></div>
      <details class="dt"><summary>Payload format</summary><pre class="code">[
  { "Timestamp": "2026-03-02 09:00:30", "Room": "H-201",
    "Hashed_MAC": "a1b2c3", "RSSI_dBm": -53,
    "Connected_AP": "AP-H-201", "HVAC_Status": "ON" },
  { "Timestamp": "2026-03-02 09:00:30", "Room": "H-202",
    "Hashed_MAC": "", "RSSI_dBm": "" }   // no device on this poll
]</pre><p class="note">HTTP: GET returns that array (or {"rows": [...]}), with <code>?since=&lt;epoch&gt;</code> appended after the first call. WebSocket: each message is one row or an array. A https page needs https/wss; the server must allow CORS.</p></details></div>`;
  }

  /* ---------- results ---------- */
  function roomList(list) {
    return list.map(r => `<div class="rr"><b>${V.esc(r.room)}</b><div class="m"><div class="pbar"><i class="${r.state === 'OCCUPIED' ? '' : 'lo'}" style="width:${Math.round(r.prob * 100)}%"></i></div><small>${fix(r.prob * 100, 0)}% occupied${r.occupiedShare != null ? ` · ${Math.round(r.occupiedShare * 100)}% of ${r.windows} windows` : ''}</small></div>
      <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end"><span class="tag ${r.state === 'OCCUPIED' ? 'occ' : 'emp'}">${r.state}</span>${r.alert || (r.state === 'EMPTY' && r.hvac && r.alert == null) ? `<span class="tag warn">HVAC WASTE</span>` : ''}</div></div>`).join('');
  }
  function stepLog(res) {
    const l = res.log, s = res.summary, o = [];
    const row = (t, d) => `<div>${I('circle-check', 14)}<span>${t} <em>${d}</em></span></div>`;
    o.push(row('Missing RSSI → −72', `${l.missingFilled} of ${l.rawRows} rows`));
    o.push(row('IQR outliers', l.iqr.applied ? `kept ${fix(l.iqr.lower)} … ${fix(l.iqr.upper)} dBm, removed ${l.iqr.removed}` : `skipped (${l.iqr.reason || 'off'})`));
    o.push(row('Smoothing', l.smoothing.applied ? `rolling mean, window ${l.smoothing.window}` : 'off'));
    o.push(row('Windows', `${s.windows} × ${s.windowMin}-min across ${s.rooms} room${s.rooms === 1 ? '' : 's'}`));
    o.push(row('Features', '13 per window (switch and connflag dropped)'));
    o.push(row('Model', s.model + ` · ${s.ms} ms`));
    return `<div class="log">${o.join('')}</div>`;
  }
  function metricsBlock(m, st) {
    if (!m) return '';
    return `<h4>Against your GT_Room_Status</h4><div class="kv"><div><b>${pct(m.acc)}</b><small>Accuracy</small></div><div><b>${fix(m.macroF1, 3)}</b><small>Macro-F1</small></div><div><b>${pct(m.FNR)}</b><small>FNR</small></div><div><b>${pct(m.FPR)}</b><small>FPR</small></div></div>
      <p class="note">TP ${m.tp} · FP ${m.fp} · TN ${m.tn} · FN ${m.fn} windows.${st && st.occupied && st.empty ? ` Mean RSSI: occupied ${fix(st.occupied.mean)} dBm, empty ${fix(st.empty.mean)} dBm.` : ''}</p>`;
  }
  function winTable(wins) {
    const hasL = wins.some(w => w.label);
    const body = wins.slice(0, 60).map(w => `<tr><td>${V.esc(w.room)}</td><td>${new Date(w.start * 1000).toISOString().slice(5, 16).replace('T', ' ')}</td><td>${fix(w.prob, 2)}</td><td>${w.pred === 'OCCUPIED' ? 'OCC' : 'EMP'}</td>${hasL ? `<td>${w.label === 'OCCUPIED' ? 'OCC' : 'EMP'}</td>` : ''}<td>${w.hvac ? 'ON' : 'off'}</td></tr>`).join('');
    return `<details class="dt"><summary>Window table (${Math.min(60, wins.length)} of ${wins.length})</summary><div class="scroll-x"><table class="tbl"><tr><th>Room</th><th>Start (UTC)</th><th>P(occ)</th><th>Pred</th>${hasL ? '<th>Truth</th>' : ''}<th>HVAC</th></tr>${body}</table></div></details>`;
  }
  function renderUpload() {
    const out = root && root.querySelector('#up-out'); if (!out) return;
    if (!rows) { out.innerHTML = ''; return; }
    const head = `<div class="mline" style="margin-top:14px"><span>${I('file-spreadsheet', 15)} <b>${V.esc(fileName)}</b> · ${rows.length.toLocaleString()} rows</span><button class="btn ghost sm" id="b-clear">${I('trash-2', 14)}</button></div>`;
    if (busy) { out.innerHTML = head + '<p class="note">Running the pipeline…</p>'; return; }
    if (!last) { out.innerHTML = head; return; }
    if (last.error) { out.innerHTML = head + `<div class="err">${V.esc(last.error)}</div>`; return; }
    const s = last.summary, issues = last.issues.badTimestamp + last.issues.noRoom;
    out.innerHTML = head + `<div class="res"><div class="kv"><div><b>${s.rooms}</b><small>Rooms</small></div><div><b>${s.windows}</b><small>Windows</small></div><div><b>${s.windows ? Math.round(100 * s.occupiedWindows / s.windows) : 0}%</b><small>Occupied</small></div><div><b>${fix(s.wasteKwh)}</b><small>Waste kWh</small></div></div>
      ${issues ? `<p class="note">${issues} row(s) skipped (unreadable timestamp or missing room).</p>` : ''}
      <h4>Pipeline</h4>${stepLog(last)}${metricsBlock(last.metrics, last.stats)}
      <h4>Rooms — ${last.rooms.filter(r => r.alert).length} with HVAC running empty</h4>${roomList(last.rooms)}
      <div class="btnrow"><button class="btn" id="b-apply">${I('send', 15)}Apply to dashboard</button><button class="btn ghost" id="b-export">${I('download', 15)}Export CSV</button></div>
      ${winTable(last.wins)}</div>`;
    root.querySelector('#b-train').disabled = !s.hasLabels;
  }

  async function analyze() {
    if (!rows) return;
    busy = true; last = null; renderUpload();
    try { const { res } = await window.Compute.call('run', { rows, options: opts(), model: S.getModel() }); last = res; }
    catch (e) { last = { error: e.message }; }
    busy = false; renderUpload();
  }

  async function loadFile(file) {
    if (!file) return;
    const out = root.querySelector('#up-out'); out.innerHTML = `<p class="note">Reading ${V.esc(file.name)}…</p>`;
    try {
      const buffer = await file.arrayBuffer();
      const { rows: r } = await window.Compute.call('parse', { buffer, name: file.name });
      if (!r.length) throw new Error('The first sheet has no rows.');
      rows = r; fileName = file.name; await analyze();
    } catch (e) { rows = null; last = null; out.innerHTML = `<div class="err">Could not read that file: ${V.esc(e.message)}</div>`; }
  }

  function exportCsv() {
    if (!last || !last.wins) return;
    const head = ['Room', 'Window_Start_UTC', 'Window_Min', 'P_occupied', 'Prediction', 'HVAC_on', 'HVAC_waste', ...(last.summary.hasLabels ? ['GT_Room_Status'] : []), ...E.FEATURES];
    const lines = [head.join(',')].concat(last.wins.map(w => [w.room, new Date(w.start * 1000).toISOString(), last.summary.windowMin, w.prob.toFixed(4), w.pred, w.hvac ? 1 : 0, w.waste ? 1 : 0, ...(last.summary.hasLabels ? [w.label || ''] : []), ...E.FEATURES.map(c => +w.feats[c].toFixed(4))].join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'occupancy_predictions.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function apply() {
    if (!last || !last.rooms) return;
    const wm = last.summary.windowMin; const list = last.rooms.map(r => ({ room: r.room, state: r.state, prob: r.prob, hvac: r.hvac, meta: { bld: r.bld, flr: r.flr }, feats: r.feats, hist: r.hist, ts: r.end, streak: r.emptyStreak, emptyMin: r.emptyStreak * wm }));
    S.updateRooms(list, 'upload');
    let n = 0; last.rooms.forEach(r => { if (r.alert && S.raise(r.room, { kind: 'wifi', meta: { bld: r.bld, flr: r.flr }, alert: { prob: r.prob, source: 'upload', wifi: window.wifiNote(r.feats, r.prob) } })) n++; });
    if (last.summary.wasteKwh) S.addWaste(last.summary.wasteKwh);
    toast(`Applied ${list.length} rooms · ${n} new alert${n === 1 ? '' : 's'}`);
  }

  /* ---------- quick check ---------- */
  async function quick() {
    const out = root.querySelector('#quick-out');
    mem.room = root.querySelector('#q-room').value.trim() || 'H-201'; mem.rssi = root.querySelector('#q-rssi').value;
    const vals = mem.rssi.replace(/[−–—]/g, '-').split(/[,;\n]+/).map(t => t.trim());
    while (vals.length && vals[vals.length - 1] === '') vals.pop();
    if (!vals.length) { out.innerHTML = '<div class="err">Enter at least one RSSI value.</div>'; return; }
    const bad = vals.find(v => v !== '' && isNaN(Number(v)));
    if (bad) { out.innerHTML = `<div class="err">“${V.esc(bad)}” is not a number. Use dBm values like -54.</div>`; return; }
    const o = Object.assign(opts(), { iqr: true });
    try {
      const { res } = await window.Compute.call('run', { rows: E.rowsFromManual(mem.room, vals, { hvac: mem.hvac }), options: o, model: S.getModel() });
      const w = res.wins[res.wins.length - 1], occ = w.pred === 'OCCUPIED';
      out.innerHTML = `<div class="res-big ${occ ? '' : 'empty'}"><span class="p">${Math.round(w.prob * 100)}%</span><div><b>${V.esc(mem.room)} is ${occ ? 'OCCUPIED' : 'EMPTY'}</b><small>${V.esc(explain(w.feats))}</small></div></div>
        ${w.waste ? `<div class="res-big" style="background:var(--red-soft);margin-top:8px"><span style="color:var(--red)">${I('triangle-alert', 26)}</span><div><b>HVAC waste</b><small>Unit is running with nobody in the room.</small></div></div>` : ''}
        <details class="dt"><summary>13 features${res.wins.length > 1 ? ` (latest of ${res.wins.length} windows)` : ''}</summary><div class="ftab">${E.FEATURES.map(c => `<div>${c}<b>${fix(w.feats[c], c === 'n_real' || c === 'n_polls' || c === 'ndist' ? 0 : 2)}</b></div>`).join('')}</div></details>`;
      mem.quick = true;
    } catch (e) { out.innerHTML = `<div class="err">${V.esc(e.message)}</div>`; }
  }

  /* ---------- model ---------- */
  function refreshModel() {
    if (!root) return;
    const m = S.getModel();
    root.querySelector('#mname').innerHTML = `Model: <b>${m ? V.esc(m.name || 'trained GBT') : 'built-in prior'}</b>${m && m.meta && m.meta.cv ? ` · macro-F1 ${fix(m.meta.cv.macroF1, 3)}` : ''}`;
    root.querySelector('#b-clearm').classList.toggle('hide', !m);
  }
  async function train() {
    if (!rows) return;
    const prog = root.querySelector('#train-prog'), bar = prog.firstElementChild, out = root.querySelector('#train-out'), btn = root.querySelector('#b-train');
    prog.classList.remove('hide'); bar.style.width = '4%'; btn.disabled = true; out.innerHTML = '';
    try {
      const r = await window.Compute.call('train', { rows, options: opts(), params: { rounds: 120, depth: 4, lr: 0.1 } }, p => { bar.style.width = Math.round(p * 100) + '%'; });
      bar.style.width = '100%'; S.setModel(r.model);
      const c = r.cv;
      out.innerHTML = `<div class="kv"><div><b>${pct(c.acc)}</b><small>CV accuracy</small></div><div><b>${fix(c.macroF1, 3)}</b><small>Macro-F1</small></div><div><b>${pct(c.FNR)}</b><small>FNR</small></div><div><b>${pct(c.FPR)}</b><small>FPR</small></div></div><p class="note">4-fold stratified CV on ${r.n} labelled windows. The fitted model is now used everywhere in the app.</p>`;
      toast('Model trained and loaded'); analyze();
    } catch (e) { out.innerHTML = `<div class="err">${V.esc(e.message)}</div>`; }
    setTimeout(() => prog.classList.add('hide'), 600); btn.disabled = !(last && last.summary && last.summary.hasLabels);
  }
  async function loadModel(file) {
    if (!file) return;
    try {
      const m = JSON.parse(await file.text());
      if (m.type !== 'gbt' || !Array.isArray(m.trees) || !m.scaler) throw new Error('Not a model exported by train_model.py or trained here.');
      if (m.features && m.features.join() !== E.FEATURES.join()) throw new Error('Feature list does not match the 13 features this app computes.');
      S.setModel(m); toast('Model loaded: ' + (m.name || file.name)); if (rows) analyze();
    } catch (e) { root.querySelector('#train-out').innerHTML = `<div class="err">${V.esc(e.message)}</div>`; }
  }

  /* ---------- live ---------- */
  function refreshLive() {
    if (!root) return;
    const L = window.Live, st = L.stats, s = S.get().settings, m = L.mode === 'off' && st.mode === 'off' ? s.mode : L.mode;
    root.querySelectorAll('#sg-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === (L.mode !== 'off' ? L.mode : s.mode)));
    const sel = L.mode !== 'off' ? L.mode : s.mode;
    root.querySelector('#lv-url').classList.toggle('hide', !(sel === 'http' || sel === 'ws'));
    root.querySelector('#lv-pl').classList.toggle('hide', sel !== 'http'); root.querySelector('#lv-p').classList.toggle('hide', sel !== 'http');
    const running = L.mode !== 'off';
    root.querySelector('#b-live').classList.toggle('hide', running || sel === 'off');
    root.querySelector('#b-livex').classList.toggle('hide', !running);
    const tag = root.querySelector('#lv-tag'); tag.textContent = running ? st.status : 'idle'; tag.className = 'tag ' + (st.status === 'live' ? 'occ' : st.status === 'error' ? 'warn' : 'emp'); tag.style.marginLeft = 'auto';
    root.querySelector('#lv-status').innerHTML = running
      ? `<div><span class="led ${st.status}"></span>${{ demo: 'Demo stream', http: 'HTTP polling', ws: 'WebSocket' }[L.mode]}</div><div><span>polls</span> ${st.polls.toLocaleString()}</div><div><span>evaluations</span> ${st.evals}</div><div><span>rooms</span> ${st.rooms}</div>${st.error ? `<div style="color:var(--red)">${V.esc(st.error)}</div>` : ''}`
      : '<div><span class="led"></span>Not connected</div>';
    const live = Object.values(S.get().rooms).filter(r => r.source === 'demo' || r.source === 'http' || r.source === 'ws').sort((a, b) => (a.id < b.id ? -1 : 1));
    root.querySelector('#lv-rooms').innerHTML = running && live.length ? '<h4 style="margin:16px 0 4px;font-size:13px;letter-spacing:.4px;text-transform:uppercase;color:var(--muted)">Live rooms</h4>' + roomList(live.map(r => ({ room: r.id, state: r.occupied ? 'OCCUPIED' : 'EMPTY', prob: r.prob, hvac: r.hvac, alert: null }))) : '';
  }
  function goLive() {
    const sel = root.querySelector('#sg-mode .on').dataset.m;
    const url = root.querySelector('#lv-u').value.trim(), pollSec = +root.querySelector('#lv-p').value || 10;
    if ((sel === 'http' || sel === 'ws') && !url) { toast('Enter the endpoint URL first'); return; }
    S.set({ settings: Object.assign({}, S.get().settings, { mode: sel, url, pollSec }) });
    window.Live.start(sel, { url, pollSec });
  }

  /* ---------- wiring ---------- */
  function setSetting(k, v) { S.set({ settings: Object.assign({}, S.get().settings, { [k]: v }) }, 'settings'); if (rows) analyze(); }
  function bind() {
    const $ = s => root.querySelector(s);
    if (part === 'data') {
    $('#sg-win').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#sg-win').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); setSetting('windowMin', +b.dataset.w); };
    const sw = (id, key) => { $(id).onclick = e => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-checked', on); setSetting(key, on); }; };
    sw('#sw-smooth', 'smooth'); sw('#sw-hvac', 'assumeHvac');
    $('#sw-qhvac').onclick = e => { mem.hvac = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', mem.hvac); e.currentTarget.setAttribute('aria-checked', mem.hvac); };
    $('#b-quick').onclick = quick;
    $('#q-room').oninput = e => { mem.room = e.target.value; }; $('#q-rssi').oninput = e => { mem.rssi = e.target.value; };
    $('#f-data').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => loadFile(e.dataTransfer.files[0]));
    $('#up-out').onclick = e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.id === 'b-apply') apply(); else if (t.id === 'b-export') exportCsv(); else if (t.id === 'b-clear') { rows = null; last = null; renderUpload(); $('#b-train').disabled = true; }
    };
    $('#b-train').onclick = train; $('#b-loadm').onclick = () => $('#f-model').click(); $('#f-model').onchange = e => { loadModel(e.target.files[0]); e.target.value = ''; };
    $('#b-clearm').onclick = () => { S.setModel(null); if (rows) analyze(); toast('Using the built-in model'); };
    }
    if (part === 'live') {
    $('#sg-mode').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.m === 'off') { window.Live.stop(); } else if (b.dataset.m === 'demo') { S.set({ settings: Object.assign({}, S.get().settings, { mode: 'demo' }) }); window.Live.start('demo'); return refreshLive(); } if (window.Live.mode !== 'off') window.Live.stop(); $('#sg-mode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); S.set({ settings: Object.assign({}, S.get().settings, { mode: b.dataset.m }) }); refreshLive(); };
    $('#b-live').onclick = goLive; $('#b-livex').onclick = () => { window.Live.stop(); refreshLive(); };
    }
  }

  function mount(el, which) {
    unmount(); root = el; part = which || 'data';
    const html = template(), at = html.indexOf('<!--LIVE-->');
    el.innerHTML = part === 'live' ? html.slice(at + 11) : html.slice(0, at);
    bind();
    if (part === 'data') { refreshModel(); renderUpload(); const b = root.querySelector('#b-train'); if (last && last.summary) b.disabled = !last.summary.hasLabels; offStore = S.sub(k => { if (root && part === 'data' && k === 'model') refreshModel(); }); }
    else { refreshLive(); offLive = window.Live.on(() => { if (root && part === 'live') refreshLive(); }); }
  }
  function unmount() { if (offLive) offLive(); if (offStore) offStore(); offLive = offStore = null; root = null; }
  return { mount, unmount, refreshLive };
})();
