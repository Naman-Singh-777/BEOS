/* Screen renderers. Each returns an HTML string; app.js owns the DOM and events. */
window.V = (function () {
  const C = window.CFG, S = window.Store, I = window.icon;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = n => Math.round(n).toLocaleString('en-US');
  const clock = t => new Date(t).toLocaleTimeString('en-US');
  const MSG = 'Appliances look to be running in an unoccupied room.';

  /* ---------- login ---------- */
  const ROLES = [
    { id: 'student', name: 'Student', sub: 'See your own block\u2019s electricity use and waste', icon: 'graduation-cap', label: 'Student' },
    { id: 'admin', name: 'Administrator', sub: 'Full system overview & control', icon: 'settings', label: 'Administrator' },
  ];
  const brand = () => `<div class="brand"><img class="logo" src="assets/logo.png" alt="CoE DSAI logo"><div><h1>Twinergy</h1><div class="coe">CoE | DSAI</div><div class="tagline">Smart Energy for Smart Campuses</div></div></div>
      <div class="hero glass">${I('leaf', 15)}<h2>Behavioural Energy Optimization System</h2><p>Detect energy waste, reduce costs, and minimize carbon footprint across your campus.</p></div>`;
  const ISSUE_URL = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent('wifi.administrator@gmail.com') + '&su=' + encodeURIComponent('Twinergy issue') + '&body=' + encodeURIComponent('Hello,\n\nI would like to report this issue with Twinergy:\n\n');
  const installBtn = `<button class="inst" data-act="install">${I('download', 16)}Install app</button>`;
  const sitefoot = withInstall => `<div class="sitefoot"><a href="${ISSUE_URL}" target="_blank" rel="noopener noreferrer">${I('mail', 16)}Report an issue</a>${withInstall ? installBtn : ''}</div>`;
  const installCorner = () => `<div class="sitefoot corner">${installBtn}</div>`;
  const foot = dark => `<button class="themebtn" data-act="theme">${I(dark ? 'sun' : 'moon', 18)}<span>${dark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span></button>
      <div class="foot">v1.0.0 • Made with ${I('leaf', 14)} for Thapar Institute</div>${sitefoot(true)}`;
  function login(a, dark) {
    const err = a.err ? `<div class="err" role="alert">${esc(a.err)}</div>` : '';
    if (a.state === 'loading') return `<div class="login">${brand()}<p class="note" style="text-align:center">Checking your session…</p>${foot(dark)}</div>`;
    if (a.state === 'out') {
      const cfg = a.cfg || {}, ready = !!cfg.googleClientId;
      const pw = a.mode === 'password', dom = cfg.domain || '@thapar.edu';
      const google = `<button class="google" data-act="google" ${a.busy || !ready ? 'disabled' : ''}>${I('eye', 20)}<span>${a.busy && !pw ? 'Signing in...' : 'Continue with Google'}</span></button>
      <p class="note" style="text-align:center">Use your official <b>${esc(dom)}</b> Google account. Your room comes from the hostel allocation.</p>`;
      const pass = `<div class="pwbox"><label class="fl" for="pw-email">Institute email</label><input class="field" id="pw-email" type="email" inputmode="email" autocomplete="username" maxlength="254" placeholder="name${esc(dom)}">
        <label class="fl" for="pw-pass">Password</label><input class="field" id="pw-pass" type="password" autocomplete="current-password" maxlength="200">
        ${cfg.passwordLogin ? '' : `<p class="note">Password sign-in will switch on once the institute shares its credentials. Until then, use Google.</p>`}
        <button class="cta" data-act="pwlogin" ${a.busy || !cfg.passwordLogin ? 'disabled' : ''}>${a.busy ? 'Signing in...' : 'Sign in'}</button></div>`;
      return `<div class="login">${brand()}<div class="lbl mid">Sign in</div>${pw ? pass : google}
      <button class="linkbtn alt" data-act="mode" data-mode="${pw ? 'google' : 'password'}">${pw ? 'Use Google instead' : 'Use institute email and password'}</button>
      ${!ready && !cfg.devLogin && !pw ? `<div class="err">Google sign-in is not set up on this server yet.</div>` : ''}${err}
      ${cfg.devLogin ? `<div class="devbox"><b>Local testing only</b><input class="field" id="dev-email" type="email" placeholder="email" autocomplete="off"><button class="btn sm" data-act="devlogin">Sign in without Google</button></div>` : ''}
      ${foot(dark)}</div>`;
    }
    const u = a.user, allowed = ROLES.filter(x => (u.allowedRoles || [u.allowedRole]).includes(x.id)).sort((x, y) => (x.id === 'admin' ? -1 : 1) - (y.id === 'admin' ? -1 : 1)), r = allowed.find(x => x.id === a.sel) || null;
    if (a.state === 'room') return `<div class="login">${brand()}<div class="lbl">Your room</div>
      <div class="card glass roomcard"><p class="d">Enter your hostel room number once, for example <b>755</b>. We use it to find the block of rooms that share your electricity supply. You can\u2019t change it afterwards.</p>
      <label class="fl" for="rm-in">Room number</label><input class="field" id="rm-in" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="755" aria-describedby="rm-err">
      <div id="rm-err">${err}</div><button class="cta" data-act="room-go" ${a.busy ? 'disabled' : ''}>${a.busy ? 'Checking...' : 'Show my block'}</button></div>
      ${(u.allowedRoles || []).length > 1 ? `<button class="themebtn" data-act="switch">${I('user', 18)}<span>Switch role</span></button>` : ''}
      <button class="themebtn" data-act="logout">${I('log-out', 18)}<span>Sign out</span></button>${foot(dark)}</div>`;
    return `<div class="login">${brand()}<div class="signed">${I('user', 16)}<span>Signed in as <b>${esc(u.email)}</b></span><button class="linkbtn" data-act="logout">Change account</button></div>
      <div class="lbl">Select Role</div>
      <div class="roles">${allowed.map(role => `<button class="role ${a.sel === role.id ? 'sel' : ''}" data-act="role" data-role="${role.id}" aria-pressed="${a.sel === role.id}">${I(role.icon, 26, 'lead')}<span class="t"><b>${role.name}</b><small>${role.sub}</small></span><span class="radio"></span></button>`).join('')}</div>
      ${err}<button class="cta" data-act="cta" ${a.sel && !a.busy ? '' : 'disabled'}>${a.busy ? 'Please wait...' : r ? 'Continue as ' + r.label : 'Select a role to continue'}</button>${foot(dark)}</div>`;
  }

  /* ---------- chrome ---------- */
  function header(role, dark, who) {
    who = who || {}; const pend = S.q.pending().length;
    const bell = role === 'admin' ? `<button class="iconbtn ${pend ? '' : 'dim'}" data-act="bell" aria-label="Alerts">${I('bell', 22)}${pend ? `<span class="badge">${pend}</span>` : ''}</button>` : '';
    const sub = role === 'admin'
      ? `${I('user', 17)}<span>${esc(who.email || 'Administrator')}</span><span class="dot">•</span>${I('house', 17)}<span>Hostel A</span>`
      : `${I('graduation-cap', 16)}<span>Student${who.block ? ' • Floor ' + who.block.floor + ' · Block ' + who.block.index : ''}</span>`;
    return `<header class="hdr"><div class="who"><img class="logo" src="assets/logo.png" alt=""><div style="min-width:0"><div class="coe">CoE | DSAI</div><h1>${esc(who.name || (role === 'admin' ? 'Administrator' : 'Student'))}</h1></div></div>
      <div class="acts">${bell}<button class="iconbtn" data-act="theme" aria-label="Toggle theme">${I(dark ? 'sun' : 'moon', 22)}</button><button class="iconbtn dim" data-act="logout" aria-label="Log out">${I('log-out', 21)}</button></div>
      <div class="sub">${sub}</div></header>`;
  }
  function tabs(active) {
    const p = S.q.pending().length;
    const list = [['overview', 'Overview', 'chart-column'], ['wifi', 'Wi-Fi', 'wifi'], ['savings', 'Savings', 'indian-rupee'], ['floors', 'Floors', 'layers'], ['alerts', 'Alerts' + (p ? ` (${p})` : ''), 'bell'], ['reports', 'Reports', 'file-text']];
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
      return `<button class="hst glass on" data-act="open-savings" aria-label="Open the savings report for ${esc(h.name)}">${tag}${nm}<div class="st">${x ? `₹${num(x.rupees)}<small>potential savings</small>` : 'Hostel A<small>open savings</small>'}</div></button>`; }).join('')}</div>`;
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

  function alertCard(a) {
    const btns = a.status !== 'resolved'
      ? `<div class="btns">${a.status === 'pending' ? `<button class="abtn ack" data-act="ack" data-id="${a.id}">${I('eye', 15)}Acknowledge</button>` : ''}<button class="abtn res" data-act="resolve" data-id="${a.id}">${I('circle-check', 15)}Resolve</button></div>` : '';
    return `<div class="al glass ${a.status}" data-id="${a.id}"><div class="top"><h3>${esc(a.room)}</h3><span class="st ${a.status}">${a.status}</span></div>
      <div class="loc">${esc(a.building)} • ${esc(a.floor)}</div>
      <div class="msg">${esc(a.msg || MSG)}</div>${a.wifi ? `<div class="wf">${I('wifi', 13)}<span>${esc(a.wifi)}</span></div>` : ''}<div class="foot2"><time>${clock(a.createdAt)}</time>${btns}</div></div>`;
  }

  function alerts() {
    const all = S.get().alerts, p = S.q.pending().length;
    return `<div class="sec"><h2>Alerts (${all.length})</h2>${p ? `<span class="pill">${p} pending</span>` : ''}</div>
      ${all.length ? all.map(alertCard).join('') : `<div class="empty glass">No alerts yet. They appear when the savings report finds rooms using more electricity than occupancy explains.</div>`}`;
  }

  function reports() {
    const x = S.get().savings, co2 = x ? x.co2 : null;
    return `<div class="two"><div class="kpi glass"><div class="k"><span style="color:var(--red)">${I('triangle-alert', 17)}</span>Avoidable Waste</div><div class="v" style="color:var(--red)">${x ? num(x.waste) : '–'}<small>units</small></div><div class="s">${x ? x.from + ' to ' + x.to + (x.demo ? ' · sample' : '') : 'Open Savings'}</div></div>
      <div class="kpi glass"><div class="k"><span style="color:var(--green)">${I('indian-rupee', 17)}</span>Potential Savings</div><div class="v" style="color:var(--green)">${x ? '₹' + num(x.rupees) : '–'}</div><div class="s">${x ? 'about ₹' + num(x.rupeesPer) + ' per ' + (x.gran === 'month' ? 'month' : 'day') + ' at ₹' + x.rate.toFixed(2) + ' a unit' : 'Open Savings'}</div></div></div>
      ${x ? `<div class="co2 glass"><h3>Impact</h3>${meter('Units billed', num(x.units), 100)}${meter('Units wasted', num(x.waste), x.units ? 100 * x.waste / x.units * 3 : 0, 'red')}${meter('CO₂ avoidable (kg)', num(co2), x.units ? 100 * x.waste / x.units * 3 : 0, 'emerald')}</div>` : ''}
      <button class="det" data-act="report">${I('download', 22)}<span><b>Download savings summary</b><small>${x ? 'Totals and the rooms wasting the most, as CSV' : 'Available once Savings has results'}</small></span><span class="radio"></span></button>
      <button class="det" data-act="open-savings">${I('indian-rupee', 22)}<span><b>Savings report</b><small>Graphs, floors and room groups, and the rupees wasted in Hostel A</small></span><span class="radio"></span></button>
      <button class="det" data-act="open-wifi">${I('thermometer', 22)}<span><b>Wi-Fi occupancy</b><small>Floor-by-floor occupancy from the Wi-Fi data</small></span><span class="radio"></span></button>`;
  }

  return { login, header, tabs, overview, alerts, reports, alertCard, esc, num, clock, MSG, ROLES, hostels, sitefoot, installCorner, ISSUE_URL };
})();
