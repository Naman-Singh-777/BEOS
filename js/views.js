/* Screen renderers. Each returns an HTML string; app.js owns the DOM and events. */
window.V = (function () {
  const C = window.CFG, S = window.Store, I = window.icon;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = n => Math.round(n).toLocaleString('en-US');
  const clock = t => new Date(t).toLocaleTimeString('en-US');
  const MSG = 'HVAC is detected to be running in an unoccupied room.';

  /* ---------- login ---------- */
  const ROLES = [
    { id: 'student', name: 'Student', sub: 'View floor energy, savings & rankings', icon: 'graduation-cap', label: 'Student' },
    { id: 'guard', name: 'Security Guard', sub: 'Receive & resolve HVAC waste alerts', icon: 'shield-check', label: 'Security Guard' },
    { id: 'admin', name: 'Administrator', sub: 'Full system overview & control', icon: 'settings', label: 'Administrator' },
  ];
  function login(sel, signing, dark) {
    const r = ROLES.find(x => x.id === sel);
    return `<div class="login">
      <div class="brand"><img class="logo" src="assets/logo.png" alt="CoE DSAI logo"><div><h1>Twinergy</h1><div class="coe">CoE | DSAI</div><div class="tagline">Smart Energy for Smart Campuses</div></div></div>
      <div class="hero glass">${I('leaf', 15)}<h2>Occupancy-Aware Energy Optimization</h2><p>Detect energy waste, reduce costs, and minimize carbon footprint across your campus.</p></div>
      <button class="google" data-act="google" ${signing ? 'disabled' : ''}>${I('eye', 20)}<span>${signing ? 'Signing in...' : 'Continue with Google'}</span></button>
      <div class="or"><span>or</span></div>
      <div class="lbl">Select Role</div>
      <div class="roles">${ROLES.map(x => `<button class="role ${sel === x.id ? 'sel' : ''}" data-act="role" data-role="${x.id}" aria-pressed="${sel === x.id}">${I(x.icon, 26, 'lead')}<span class="t"><b>${x.name}</b><small>${x.sub}</small></span><span class="radio"></span></button>`).join('')}</div>
      <button class="cta" data-act="cta" ${sel ? '' : 'disabled'}>${r ? 'Continue as ' + r.label : 'Select a role to continue'}</button>
      <button class="themebtn" data-act="theme">${I(dark ? 'sun' : 'moon', 18)}<span>${dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span></button>
      <div class="foot">v1.0.0 • Made with ${I('leaf', 14)} for Thapar Institute</div>
    </div>`;
  }

  /* ---------- chrome ---------- */
  function header(role, dark) {
    const u = C.USERS[role], pend = S.q.pending().length;
    const bell = role === 'admin' ? `<button class="iconbtn ${pend ? '' : 'dim'}" data-act="bell" aria-label="Alerts">${I('bell', 22)}${pend ? `<span class="badge">${pend}</span>` : ''}</button>` : '';
    const sub = role === 'admin'
      ? `${I('users', 17)}<span>${Object.values(C.GUARDS).reduce((n, g) => n + Object.keys(g).length, 0)} users</span><span class="dot">•</span>${I('house', 17)}<span>${C.BUILDINGS.length} buildings</span>`
      : role === 'guard' ? `${I('shield-check', 15)}<span>Assigned: ${C.ACADEMIC}</span>` : `${I('graduation-cap', 16)}<span>Student • Thapar Institute</span>`;
    return `<header class="hdr"><div class="who"><img class="logo" src="assets/logo.png" alt=""><div style="min-width:0"><div class="coe">CoE | DSAI</div><h1>${esc(u.name)}</h1></div></div>
      <div class="acts">${bell}<button class="iconbtn" data-act="theme" aria-label="Toggle theme">${I(dark ? 'sun' : 'moon', 22)}</button><button class="iconbtn dim" data-act="logout" aria-label="Log out">${I('log-out', 21)}</button></div>
      <div class="sub">${sub}</div></header>`;
  }
  function tabs(active) {
    const p = S.q.pending().length;
    const list = [['overview', 'Overview', 'chart-column'], ['wifi', 'Wi-Fi', 'wifi'], ['academic', 'Academic', 'building-2'], ['alerts', 'Alerts' + (p ? ` (${p})` : ''), 'bell'], ['reports', 'Reports', 'file-text']];
    return `<nav class="tabs" role="tablist">${list.map(([id, l, ic]) => `<button class="tab ${active === id ? 'on' : ''}" role="tab" aria-selected="${active === id}" data-act="tab" data-tab="${id}"><span class="tic">${I(ic, 20)}</span>${l}</button>`).join('')}</nav>`;
  }

  /* ---------- shared blocks ---------- */
  function meter(label, val, pct, cls) {
    return `<div class="meter"><div class="l"><span>${label}</span><b>${typeof val === 'number' ? num(val) : val}</b></div><div class="tr"><div class="fi ${cls || ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div></div>`;
  }
  function leaderboard(me) {
    return S.derived.leaderboard().map((l, i) => `<div class="lb glass ${me && me.floor === l.floor && me.b === l.b ? 'me' : ''}"><span class="rk ${i < 3 ? 'top' : ''}">${i + 1}</span><div class="nm"><b>${l.floor}</b><small>${l.b}</small></div><span class="sc">${l.score}</span></div>`).join('');
  }
  function trend() {
    return C.BUILDINGS.map(b => `<div class="chart glass"><h3>${b.name}</h3><div class="bars">${b.trend.map(v => `<div class="b"><i style="height:${v}%"></i></div>`).join('')}</div><div class="axis">${C.HOURS.map(h => `<span>${h}</span>`).join('')}</div></div>`).join('');
  }

  /* ---------- admin ---------- */
  function summaryCard(act, icon, title, rooms, live, doing, idle) {
    const n = { occ: 0, emp: 0, waste: 0 };
    rooms.forEach(r => { if (r.occupied) n.occ++; else { n.emp++; if (r.hvac) n.waste++; } });
    return `<button class="wfc glass" data-act="${act}"><div class="wh"><span>${I(icon, 18)}${title}</span><span class="tag ${live ? 'occ' : 'emp'}">${live ? 'live' : 'idle'}</span></div>
      <div class="wn"><div><b class="teal">${n.occ}</b><small>Occupied</small></div><div><b>${n.emp}</b><small>Empty</small></div><div><b class="red">${n.waste}</b><small>AC on, empty</small></div></div>
      <div class="wl">${rooms.length ? doing(rooms.length) : live ? 'Waiting for the first reading' : idle}${I('chevron-right', 16)}</div></button>`;
  }
  function sensorCards() {
    const S2 = S.get();
    return `<div class="wfrow">${summaryCard('open-class', 'wind', 'Classroom Sensors', Object.values(S2.classes), window.Sensors.mode !== 'off', n => `Reading ${n} classrooms from CO\u2082 sensors and door counters`, 'No sensor feed connected')}
      ${summaryCard('open-wifi', 'wifi', 'Hostel Wi-Fi Occupancy', Object.values(S2.rooms), window.Live.mode !== 'off', n => `Scoring ${n} hostel rooms from access-point RSSI`, 'No feed connected')}</div>`;
  }
  function overview() {
    const t = S.derived.totals();
    return `<div class="row2">
        <div class="tile glass"><div class="k">${I('house', 16)}<span>Total<br>Buildings</span></div><div class="big">${C.BUILDINGS.length}</div></div>
        <div class="tile glass energy"><h3>Energy Overview</h3><div class="cols">
          <div class="c"><div class="n teal">${num(t.total)}</div><small>Total kWh</small></div>
          <div class="c"><div class="n red">${num(t.wasted)}</div><small>Wasted kWh</small></div>
          <div class="c"><div class="n amber">₹${num(t.cost)}</div><small>Waste Cost</small></div></div></div></div>
      ${sensorCards()}
      <h2 class="h2">Buildings</h2>
      ${C.BUILDINGS.map(b => { const d = S.derived.building(b); return `<div class="bld glass"><h3>${b.name}</h3>${meter('Occupancy', d.occ, d.occ)}${meter('Energy Consumption', d.energy, d.energy / 3)}${meter('Waste', d.waste, d.waste * 2)}<div class="meta"><span>${I('house', 16)}${b.rooms} rooms</span><span>${b.floors} floors</span></div></div>`; }).join('')}
      <div class="periods">${C.BASE.periods.map(p => { const kwh = p.kwh; return `<div class="per glass ${p.tone}"><div class="k">${I(p.icon, 14)}<span>${p.label}</span></div><div class="v">${num(kwh)}</div><div class="u">kWh</div><div class="cost"><b>₹${num(kwh * C.TARIFF)}</b>cost</div></div>`; }).join('')}</div>
      <h2 class="h2 sm">${I('trophy', 20)}Floor Leaderboard</h2>${leaderboard()}
      <h2 class="h2 sm">Hourly Occupancy Trend</h2>${trend()}`;
  }

  function alertCard(a, mode) {
    const guardView = mode === 'guard';
    const loc = guardView ? `${a.floor} • ${a.building}` : `${a.building} • ${a.floor}`;
    const btns = guardView && a.status !== 'resolved'
      ? `<div class="btns">${a.status === 'pending' ? `<button class="abtn ack" data-act="ack" data-id="${a.id}">${I('eye', 15)}Acknowledge</button>` : ''}<button class="abtn res" data-act="resolve" data-id="${a.id}">${I('circle-check', 15)}Resolve</button></div>` : '';
    return `<div class="al glass ${a.status}${guardView ? ' g' : ''}" data-id="${a.id}"><div class="top"><h3>${esc(a.room)}</h3><span class="st ${a.status}">${a.status}</span></div>
      <div class="loc">${esc(loc)}</div>${guardView ? '' : `<div class="by">Guard: ${esc(a.guard)} • ${clock(a.createdAt)}</div>`}
      <div class="msg">${esc(a.msg || MSG)}</div>${a.ev ? `<div class="wf">${I(a.ev.kind === 'tof' ? 'scan-line' : 'wind', 13)}<span>${esc(a.ev.text)}</span></div>` : a.wifi ? `<div class="wf">${I('wifi', 13)}<span>${esc(a.wifi)}</span></div>` : ''}${guardView ? `<div class="foot2"><time>${clock(a.createdAt)}</time>${btns}</div>` : ''}</div>`;
  }

  function alerts() {
    const all = S.get().alerts, p = S.q.pending().length;
    return `<div class="sec"><h2>HVAC Alerts (${all.length})</h2>${p ? `<span class="pill">${p} pending</span>` : ''}</div>
      ${all.length ? all.map(a => alertCard(a, 'admin')).join('') : `<div class="empty glass">No alerts yet.</div>`}`;
  }

  function reports(sel) {
    const B = C.BASE, live = S.get().liveWasteKwh, st = S.derived.totals();
    const avoid = B.avoidableKwh + live, co2 = B.co2;
    return `<div class="rep glass"><h3>${I('clipboard-list', 20)}Available Reports</h3>
      ${C.REPORTS.map(r => `<button class="ri ${sel === r.id ? 'sel' : ''}" data-act="report" data-id="${r.id}">${I(r.icon, 20)}<span class="t"><b>${r.title}</b><small>${r.sub}</small></span><span class="radio"></span></button>`).join('')}</div>
      <div class="two"><div class="kpi glass"><div class="k"><span style="color:var(--red)">${I('triangle-alert', 17)}</span>Avoidable Waste</div><div class="v" style="color:var(--red)">${num(avoid)}<small>kWh</small></div><div class="s">This month</div></div>
      <div class="kpi glass"><div class="k"><span style="color:var(--green)">${I('indian-rupee', 17)}</span>Total Savings</div><div class="v" style="color:var(--green)">₹${num(B.savings)}</div><div class="s">This month</div></div></div>
      <div class="co2 glass"><h3>CO₂ Impact</h3>${meter('Monthly CO₂', String(co2.monthly), co2.monthly / 150, 'emerald')}${meter('Avoidable CO₂', String(co2.avoidable), co2.avoidable / 30, 'red')}${meter('Saved CO₂', String(co2.saved), 100, 'green')}</div>
      <button class="det" data-act="open-class">${I('wind', 22)}<span><b>Classroom HVAC Waste Detection</b><small>CO\u2082 sensors and door counters monitoring ${C.CLASS_ROOMS.length} classrooms in real-time</small></span><span class="radio"></span></button>
      <button class="det" data-act="open-wifi">${I('thermometer', 22)}<span><b>Hostel HVAC Waste Detection</b><small>Wi-Fi occupancy engine monitoring hostel rooms in real-time</small></span><span class="radio"></span></button>`;
  }

  /* ---------- guard ---------- */
  function guard() {
    const list = S.q.active(), pend = S.q.pending().length;
    return `<div class="stats3">
        <div class="stat glass amber"><div class="k">${I('clipboard-list', 15)}<span>Pending<br>Tasks</span></div><div class="v">${pend}</div></div>
        <div class="stat glass red"><div class="k">${I('thermometer', 15)}<span>HVAC Alerts</span></div><div class="v">${list.length}</div></div>
        <div class="stat glass green"><div class="k">${I('circle-check', 15)}<span>Completed<br>Today</span></div><div class="v">${S.q.completedToday()}</div></div></div>
      <div class="h3g">${I('zap', 16)}HVAC Alerts${pend ? ` <span class="n">(${pend})</span>` : ''}</div>
      ${list.length ? list.map(a => alertCard(a, 'guard')).join('') : `<div class="empty glass">${I('circle-check', 18)}No HVAC alerts. All rooms clear.</div>`}
      <div class="h3g" style="margin-top:24px">Quick Actions</div>
      <div class="qa"><button data-act="qa" data-q="inspect">${I('eye', 18)}Inspect Floor</button><button data-act="qa" data-q="report">${I('camera', 18)}Report Issue</button><button data-act="qa" data-q="routes">${I('route', 18)}View Routes</button><button data-act="qa" data-q="map">${I('map', 18)}Floor Map</button></div>`;
  }

  /* ---------- student ---------- */
  function student() {
    const me = { floor: 'First Floor', b: 'Main Academic Block' };
    const lb = S.derived.leaderboard(), rank = lb.findIndex(l => l.floor === me.floor && l.b === me.b) + 1, mine = lb[rank - 1];
    const b = C.BUILDINGS[0], d = S.derived.building(b);
    const saved = Math.max(0, (C.BASE.savings / 6) - S.get().liveWasteKwh * C.TARIFF);
    return `<div class="stats3">
        <div class="stat glass green"><div class="k">${I('trophy', 15)}<span>Floor<br>Rank</span></div><div class="v">#${rank}</div></div>
        <div class="stat glass amber"><div class="k">${I('zap', 15)}<span>Floor<br>Score</span></div><div class="v">${mine.score}</div></div>
        <div class="stat glass red"><div class="k">${I('indian-rupee', 15)}<span>Savings<br>Today</span></div><div class="v" style="font-size:24px">₹${num(saved / 30)}</div></div></div>
      <h2 class="h2 sm">Your Floor</h2>
      <div class="bld glass"><h3>${me.floor} • ${me.b}</h3>${meter('Occupancy', d.occ, d.occ)}${meter('Energy Consumption', d.energy, d.energy / 3)}${meter('Waste', d.waste, d.waste * 2)}</div>
      <h2 class="h2 sm">${I('trophy', 20)}Floor Leaderboard</h2>${leaderboard(me)}
      <h2 class="h2 sm">Hourly Occupancy Trend</h2>${trend()}`;
  }

  return { login, header, tabs, overview, alerts, reports, guard, student, alertCard, esc, num, clock, MSG, ROLES };
})();
