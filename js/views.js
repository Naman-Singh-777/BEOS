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
      ? `${I('users', 17)}<span>${Object.keys(C.GUARDS).length} users</span><span class="dot">•</span>${I('house', 17)}<span>Hostel A</span>`
      : role === 'guard' ? `${I('shield-check', 15)}<span>Assigned: ${esc(window.hostelName())}</span>` : `${I('graduation-cap', 16)}<span>Student • Thapar Institute</span>`;
    return `<header class="hdr"><div class="who"><img class="logo" src="assets/logo.png" alt=""><div style="min-width:0"><div class="coe">CoE | DSAI</div><h1>${esc(u.name)}</h1></div></div>
      <div class="acts">${bell}<button class="iconbtn" data-act="theme" aria-label="Toggle theme">${I(dark ? 'sun' : 'moon', 22)}</button><button class="iconbtn dim" data-act="logout" aria-label="Log out">${I('log-out', 21)}</button></div>
      <div class="sub">${sub}</div></header>`;
  }
  function tabs(active) {
    const p = S.q.pending().length;
    const list = [['overview', 'Overview', 'chart-column'], ['wifi', 'Wi-Fi', 'wifi'], ['savings', 'Savings', 'indian-rupee'], ['alerts', 'Alerts' + (p ? ` (${p})` : ''), 'bell'], ['reports', 'Reports', 'file-text']];
    return `<nav class="tabs" role="tablist">${list.map(([id, l, ic]) => `<button class="tab ${active === id ? 'on' : ''}" role="tab" aria-selected="${active === id}" data-act="tab" data-tab="${id}"><span class="tic">${I(ic, 20)}</span>${l}</button>`).join('')}</nav>`;
  }

  /* ---------- shared blocks ---------- */
  function meter(label, val, pct, cls) {
    return `<div class="meter"><div class="l"><span>${label}</span><b>${typeof val === 'number' ? num(val) : val}</b></div><div class="tr"><div class="fi ${cls || ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div></div>`;
  }
  const rs = () => Object.values(S.get().rooms);
  function hostels() {
    const x = S.get().savings;
    return `<div class="hostels">${C.HOSTELS.map(h => { const on = !!h.active, tag = `<span class="tag ${h.wing === 'Girls' ? 'amb' : 'occ'}">${h.wing}</span>`, nm = `<div class="nm"><b>${esc(h.name)}</b><small>${h.alias ? esc(h.alias) : 'Hostel'}</small></div>`;
      if (!on) return `<div class="hst glass off">${tag}${nm}<div class="st">–<small>no Wi-Fi data yet</small></div></div>`;
      return `<button class="hst glass on" data-act="open-savings" aria-label="Open the savings report for ${esc(h.name)}">${tag}${nm}<div class="st">${x ? `₹${num(x.rupees)}<small>${x.demo ? 'sample' : 'saved'}</small>` : 'Hostel A<small>open savings</small>'}</div></button>`; }).join('')}</div>`;
  }
  function savingsCard() {
    const x = S.get().savings;
    if (!x) return `<button class="svc glass" data-act="open-savings"><div class="wh"><span>${I('indian-rupee', 18)}Electricity savings</span><span class="tag emp">no data</span></div>
      <div class="wl" style="margin-top:10px"><span>Open Hostel A to see the units and rupees wasted</span>${I('chevron-right', 16)}</div></button>`;
    const u = x.gran === 'month' ? 'month' : 'day';
    return `<button class="svc glass" data-act="open-savings"><div class="wh"><span>${I('indian-rupee', 18)}Electricity savings · ${esc(x.hostel)}</span><span class="tag ${x.demo ? 'emp' : 'occ'}">${x.demo ? 'sample' : 'your data'}</span></div>
      <div class="wn"><div><b class="g">₹${num(x.rupeesPer)}</b><small>Saved per ${u}</small></div><div><b class="r">${num(x.wastePer)}</b><small>Units wasted per ${u}</small></div><div><b>${x.flaggedBlocks}</b><small>Room groups flagged</small></div></div>
      <div class="wl"><span>${x.from} to ${x.to} · ${(x.pct || 0).toFixed(1)}% of units billed</span>${I('chevron-right', 16)}</div></button>`;
  }
  function wifiCard() {
    const x = S.get().savings;
    return `<button class="wfc glass" data-act="open-wifi" style="margin-top:14px"><div class="wh"><span>${I('wifi', 18)}Hostel Wi-Fi Occupancy</span><span class="tag ${x && !x.demo ? 'occ' : 'emp'}">${x ? (x.demo ? 'sample' : 'your data') : 'no data'}</span></div>
      <div class="wn"><div><b class="teal">${x ? num(x.occPct) + '%' : '–'}</b><small>Rooms occupied</small></div><div><b>${x ? x.emptyH.toFixed(1) : '–'}</b><small>Empty hours a day</small></div><div><b class="red">${x ? x.flaggedBlocks : '–'}</b><small>Groups flagged</small></div></div>
      <div class="wl">${x ? `Occupancy scored for ${x.sampled} sampled rooms across 8 floors` : 'No Wi-Fi data yet'}${I('chevron-right', 16)}</div></button>`;
  }

  /* ---------- admin ---------- */
  function energyTile() {
    const x = S.get().savings, f = v => (x ? num(v) : '–'), u = x && x.gran === 'month' ? 'month' : 'day';
    return `<div class="tile glass energy"><h3>Energy Overview <span style="font-weight:400;color:var(--muted);font-size:12px">units per ${u}</span></h3><div class="cols">
          <div class="c"><div class="n teal">${f(x && x.usedPer)}</div><small>Used</small></div>
          <div class="c"><div class="n red">${f(x && x.wastePer)}</div><small>Wasted</small></div>
          <div class="c"><div class="n amber">${x ? '₹' + num(x.rupeesPer) : '–'}</div><small>Saved</small></div></div></div>`;
  }
  function overview() {
    return `<div class="row2">
        <div class="tile glass"><div class="k">${I('house', 16)}<span>Total<br>Hostels</span></div><div class="big">${C.HOSTELS.length}</div><small style="color:var(--muted);font-size:11px">1 with data</small></div>${energyTile()}</div>
      ${savingsCard()}${wifiCard()}
      <h2 class="h2">Hostels</h2>${hostels()}`;
  }

  function alertCard(a, mode) {
    const guardView = mode === 'guard';
    const loc = guardView ? `${a.floor} • ${a.building}` : `${a.building} • ${a.floor}`;
    const btns = guardView && a.status !== 'resolved'
      ? `<div class="btns">${a.status === 'pending' ? `<button class="abtn ack" data-act="ack" data-id="${a.id}">${I('eye', 15)}Acknowledge</button>` : ''}<button class="abtn res" data-act="resolve" data-id="${a.id}">${I('circle-check', 15)}Resolve</button></div>` : '';
    return `<div class="al glass ${a.status}${guardView ? ' g' : ''}" data-id="${a.id}"><div class="top"><h3>${esc(a.room)}</h3><span class="st ${a.status}">${a.status}</span></div>
      <div class="loc">${esc(loc)}</div>${guardView ? '' : `<div class="by">Guard: ${esc(a.guard)} • ${clock(a.createdAt)}</div>`}
      <div class="msg">${esc(a.msg || MSG)}</div>${a.wifi ? `<div class="wf">${I('wifi', 13)}<span>${esc(a.wifi)}</span></div>` : ''}${guardView ? `<div class="foot2"><time>${clock(a.createdAt)}</time>${btns}</div>` : ''}</div>`;
  }

  function alerts() {
    const all = S.get().alerts, p = S.q.pending().length;
    return `<div class="sec"><h2>Alerts (${all.length})</h2>${p ? `<span class="pill">${p} pending</span>` : ''}</div>
      ${all.length ? all.map(a => alertCard(a, 'admin')).join('') : `<div class="empty glass">No alerts yet. They appear when the savings report finds rooms using more electricity than occupancy explains.</div>`}`;
  }

  function reports() {
    const x = S.get().savings, co2 = x ? x.co2 : null;
    return `<div class="two"><div class="kpi glass"><div class="k"><span style="color:var(--red)">${I('triangle-alert', 17)}</span>Avoidable Waste</div><div class="v" style="color:var(--red)">${x ? num(x.waste) : '–'}<small>units</small></div><div class="s">${x ? x.from + ' to ' + x.to + (x.demo ? ' · sample' : '') : 'Open Savings'}</div></div>
      <div class="kpi glass"><div class="k"><span style="color:var(--green)">${I('indian-rupee', 17)}</span>Could Be Saved</div><div class="v" style="color:var(--green)">${x ? '₹' + num(x.rupees) : '–'}</div><div class="s">${x ? 'about ₹' + num(x.rupeesPer) + ' per ' + (x.gran === 'month' ? 'month' : 'day') + ' at ₹' + x.rate.toFixed(2) + ' a unit' : 'Open Savings'}</div></div></div>
      ${x ? `<div class="co2 glass"><h3>Impact</h3>${meter('Units billed', num(x.units), 100)}${meter('Units wasted', num(x.waste), x.units ? 100 * x.waste / x.units * 3 : 0, 'red')}${meter('CO₂ avoidable (kg)', num(co2), x.units ? 100 * x.waste / x.units * 3 : 0, 'emerald')}</div>` : ''}
      <button class="det" data-act="report">${I('download', 22)}<span><b>Download savings summary</b><small>${x ? 'Totals and the rooms wasting the most, as CSV' : 'Available once Savings has results'}</small></span><span class="radio"></span></button>
      <button class="det" data-act="open-savings">${I('indian-rupee', 22)}<span><b>Savings report</b><small>Graphs, floors and room groups, and the rupees wasted in Hostel A</small></span><span class="radio"></span></button>
      <button class="det" data-act="open-wifi">${I('thermometer', 22)}<span><b>Wi-Fi occupancy</b><small>Floor-by-floor occupancy from the Wi-Fi data</small></span><span class="radio"></span></button>`;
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
    const x = S.get().savings;
    return `<div class="stats3">
        <div class="stat glass green"><div class="k">${I('indian-rupee', 15)}<span>Could Be<br>Saved</span></div><div class="v" style="font-size:min(22px,4.7vw)">${x ? '₹' + num(x.rupees) : '–'}</div></div>
        <div class="stat glass red"><div class="k">${I('zap', 15)}<span>Units<br>Wasted</span></div><div class="v">${x ? num(x.waste) : '–'}</div></div>
        <div class="stat glass amber"><div class="k">${I('door-open', 15)}<span>Groups<br>Flagged</span></div><div class="v">${x ? x.flaggedBlocks : '–'}</div></div></div>
      <h2 class="h2 sm">Hostels</h2>${hostels()}`;
  }

  return { login, header, tabs, overview, alerts, reports, guard, student, alertCard, esc, num, clock, MSG, ROLES, hostels };
})();
