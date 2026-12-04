/* App shell: sign-in flow, routing, events, sheets, theme. */
window.App = (function () {
  const S = window.Store, C = window.CFG, V = window.V, I = window.icon, Api = window.Api;
  const $ = id => document.getElementById(id);
  const screen = $('screen'), phone = $('phone'), sheet = $('sheet'), scrim = $('scrim');
  const auth = { state: 'loading', user: null, cfg: null, err: '', busy: false, sel: null, draft: '', mode: 'google' };
  let stu = { data: null, err: '', busy: false };
  let seen = new Set(), last = { hdr: '', tabs: '', body: '', key: '' }, toastT = 0, tokenClient = null, gisReady = false;
  const TABS = ['overview', 'wifi', 'savings', 'floors', 'alerts', 'reports'];

  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2400); }
  function applyTheme() { document.documentElement.dataset.theme = S.get().theme; document.querySelector('meta[name=theme-color]').content = S.get().theme === 'dark' ? '#0b1220' : '#e8f7f7'; }
  $('phone').querySelector('.fab').innerHTML = I('settings', 22);

  /* ---------- render ---------- */
  function bodyHtml(role, tab) {
    if (role === 'student') {
      if (stu.busy && !stu.data) return `<p class="note" style="text-align:center">Loading your block…</p>`;
      if (stu.err) return `<div class="err" role="alert">${V.esc(stu.err)}</div><div class="btnrow"><button class="btn" data-act="stu-reload">Try again</button></div>`;
      return stu.data ? window.Student.html(stu.data) : '';
    }
    return { overview: V.overview, alerts: V.alerts, reports: V.reports }[tab]();
  }
  const ensureFoot = b => { if (b && !b.querySelector(':scope > .sitefoot')) b.insertAdjacentHTML('beforeend', V.sitefoot()); };
  function unmountTabs() { window.Wifi.unmount(); window.Energy.unmount(); window.Floors.unmount(); }
  function render(force) {
    const st = S.get(), dark = st.theme === 'dark';
    screen.classList.toggle('app', !!st.session);
    if (!st.session) {
      const key = ['login', auth.state, auth.err, auth.busy, auth.sel, auth.mode, dark, auth.cfg && auth.cfg.googleClientId, auth.cfg && auth.cfg.devLogin, auth.cfg && auth.cfg.passwordLogin, auth.user && auth.user.email].join('|');
      if (last.key === key && !force) return;
      last = { hdr: '', tabs: '', body: '', key };
      unmountTabs(); screen.innerHTML = V.login(Object.assign({}, auth, { draft: auth.draft }), dark) + V.sitefoot();
      const rm = $('rm-in'); if (rm) { rm.value = auth.draft; if (!auth.busy) rm.focus(); }
      const pe = $('pw-email'); if (pe) { pe.value = auth.pwEmail || ''; if (!auth.busy) ($('pw-pass') && pe.value ? $('pw-pass') : pe).focus(); }
      return;
    }
    const role = st.session.role, tab = role === 'admin' ? (TABS.includes(st.tab) ? st.tab : 'overview') : 'main';
    const key = 'app|' + role;
    if (last.key !== key || force) {
      last = { hdr: '', tabs: '', body: '', key };
      screen.innerHTML = '<div id="hdr"></div>' + (role === 'admin' ? '<div id="tabs"></div>' : '') + '<div class="body" id="body"></div>';
    }
    const hdr = V.header(role, dark, st.session);
    if (hdr !== last.hdr) { $('hdr').innerHTML = hdr; last.hdr = hdr; }
    if (role === 'admin') { const t = V.tabs(tab); if (t !== last.tabs) { $('tabs').innerHTML = t; last.tabs = t; const on = $('tabs').querySelector('.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); } }
    const body = $('body');
    const live = { wifi: window.Wifi, savings: window.Energy, floors: window.Floors }[tab];       // tabs that run their own live view
    if (live) { if (last.body !== tab) { unmountTabs(); live.mount(body); last.body = tab; body.scrollTop = 0; } ensureFoot(body); return; }
    unmountTabs();
    const html = bodyHtml(role, tab), id = role + tab;
    if (html !== last.body || last.id !== id) {
      const keep = last.id === id ? body.scrollTop : 0;
      body.innerHTML = html; last.body = html; last.id = id; body.scrollTop = keep;
      body.querySelectorAll('.al').forEach(el => { if (!seen.has(el.dataset.id)) { el.classList.add('fresh'); } });
      body.querySelectorAll('.al').forEach(el => seen.add(el.dataset.id));
    }
    ensureFoot(body);
  }
  function setTab(t) { S.set({ tab: t }); last.body = ''; last.id = ''; render(); }

  /* ---------- sign-in flow ---------- */
  function setAuth(p) { Object.assign(auth, p); render(); }
  function leave(msg) { S.set({ session: null }); stu = { data: null, err: '', busy: false }; unmountTabs(); setAuth({ state: 'out', user: null, sel: null, err: msg || '', busy: false, draft: '' }); last.key = ''; render(true); }
  async function loadStudent() {
    stu = { data: null, err: '', busy: true }; render();
    try { stu.data = Object.assign(await Api.block(), { room: auth.user.room }); stu.err = ''; } catch (e) { if (e.status === 401) return leave('Your session ended. Please sign in again.'); stu.err = e.message; }
    stu.busy = false; last.body = ''; render();
  }
  function enter(user) {
    auth.user = user; auth.err = ''; auth.busy = false;
    if (user.role === 'student' && !user.room) return setAuth({ state: 'room' });
    S.set({ session: { role: user.role, name: user.name, email: user.email, block: user.block, room: user.room }, tab: S.get().tab && TABS.includes(S.get().tab) ? S.get().tab : 'overview' });
    last.key = ''; render(true); if (user.role === 'student') loadStudent();
  }
  function applyUser(user, fresh) {
    if (!user) return setAuth({ state: 'out', user: null });
    auth.user = user;
    if (user.role && (user.allowedRoles || [user.allowedRole]).includes(user.role) && !(fresh && (user.allowedRoles || []).length > 1)) return enter(user);   // a fresh sign-in always shows the role menu to people who have more than one role
    setAuth({ state: 'pick', sel: null, err: '', busy: false });
  }
  function loadGis() {
    if (gisReady || document.querySelector('script[data-gis]')) return;
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.dataset.gis = '1';
    s.onload = () => { gisReady = true; }; s.onerror = () => { auth.err = 'Could not load Google sign-in. Check your connection and reload.'; render(); }; document.head.appendChild(s);
  }
  function googleSignIn() {
    if (auth.busy) return;
    if (!gisReady || !window.google || !google.accounts || !google.accounts.oauth2) { setAuth({ err: 'Google sign-in is still loading. Try again in a moment.' }); loadGis(); return; }
    if (!tokenClient) tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: auth.cfg.googleClientId, scope: 'openid email profile',
      callback: async resp => {
        if (!resp || !resp.access_token) return setAuth({ busy: false, err: 'Google sign-in was cancelled.' });
        try { applyUser((await Api.google(resp.access_token)).user, true); } catch (e) { setAuth({ busy: false, err: e.message }); }
      },
      error_callback: () => setAuth({ busy: false, err: 'Google sign-in was cancelled.' }),
    });
    setAuth({ busy: true, err: '' }); tokenClient.requestAccessToken({ prompt: 'select_account' });
  }
  async function passwordSignIn() {
    const em = $('pw-email'), pw = $('pw-pass'); if (auth.busy || !em || !pw) return;
    if (!em.value.trim() || !pw.value) return setAuth({ err: 'Enter your email and password.' });
    const email = em.value.trim(), pass = pw.value; pw.value = ''; auth.pwEmail = email;
    setAuth({ busy: true, err: '' });
    try { applyUser((await Api.password(email, pass)).user, true); } catch (e) { setAuth({ busy: false, err: e.message }); }
  }
  async function init() {
    try {
      auth.cfg = await Api.config();
      if (auth.cfg.googleClientId) loadGis();
      try { applyUser((await Api.me()).user); } catch (e) { if (e.status && e.status !== 401) throw e; if (!e.status) throw e; setAuth({ state: 'out' }); }
    } catch (e) { auth.cfg = auth.cfg || {}; setAuth({ state: 'out', err: e.message }); }
  }

  /* ---------- sheets ---------- */
  function openSheet(html) { sheet.innerHTML = '<div class="grab"></div>' + html; sheet.scrollTop = 0; sheet.classList.add('on'); scrim.classList.add('on'); }
  function closeSheet() { sheet.classList.remove('on'); scrim.classList.remove('on'); }
  scrim.onclick = closeSheet;

  const PER = ['Morning (5 am – 11 am)', 'Afternoon (11 am – 5 pm)', 'Evening (5 pm – 11 pm)', 'Night (11 pm – 5 am)'];
  const legend = '<div class="legend"><span><i style="background:var(--teal-soft);border:1px solid var(--teal)"></i>Occupied</span><span><i style="background:rgba(100,116,139,.3)"></i>Empty</span><span><i style="border:1.5px dashed var(--faint)"></i>No Wi-Fi data</span></div>';
  function inspectGrid(r, f, d, p) {
    const by = new Map(r.rooms.filter(x => x.floor === f).map(x => [+x.room, x]));
    return `<div class="fmap">${Array.from({ length: C.HOSTEL_A.perFloor }, (_, n) => { const id = f * 100 + n + 1, x = by.get(id), v = x && x.p[d] ? x.p[d][p] : -1;
      return v < 0 ? `<div class="rm nofeed">${id}</div>` : `<div class="rm ${v >= 50 ? '' : 'empty'}" title="${id}: ${v}% occupied">${id}</div>`; }).join('')}</div>`;
  }
  function inspectSheet() {
    const r = window.Energy.result();
    if (!r) { openSheet(`<h2>${I('eye', 21)}Inspect Floor</h2><p class="lead">Open the Savings tab first. Room status comes from the Wi-Fi occupancy results.</p>`); return; }
    let f = 1, d = r.days[r.days.length - 1].date, p = 0;
    const draw = () => {
      $('fl-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', +x.dataset.f === f));
      $('fl-grid').innerHTML = inspectGrid(r, f, d, p);
    };
    openSheet(`<h2>${I('eye', 21)}Inspect Floor</h2><p class="lead">Which rooms the Wi-Fi data says were occupied. Pick a day and part of the day. ${r.demo ? 'These are sample results.' : ''}</p>
      <div class="en2"><div><label class="fl" for="fl-day">Day</label><select class="field" id="fl-day">${r.days.map(x => `<option value="${x.date}" ${x.date === d ? 'selected' : ''}>${x.date}</option>`).join('')}</select></div>
      <div><label class="fl" for="fl-per">Time of day</label><select class="field" id="fl-per">${PER.map((x, i) => `<option value="${i}">${x}</option>`).join('')}</select></div></div>${legend}
      <div class="seg" id="fl-seg">${C.FLOORS.map((x, i) => `<button data-f="${i + 1}" class="${i === 0 ? 'on' : ''}">${x}</button>`).join('')}</div><div id="fl-grid" style="margin-top:14px">${inspectGrid(r, 1, d, 0)}</div>`);
    $('fl-seg').onclick = e => { const b = e.target.closest('button'); if (b) { f = +b.dataset.f; draw(); } };
    $('fl-day').onchange = e => { d = e.target.value; draw(); }; $('fl-per').onchange = e => { p = +e.target.value; draw(); };
  }
  function reportSheet() {
    openSheet(`<h2>${I('camera', 21)}Report Issue</h2><p class="lead">Flag a room where lights, fans or an AC are running with nobody inside. It is saved on the server and appears in Alerts.</p>
      <label class="fl" for="ri-room">Room</label><input class="field" id="ri-room" inputmode="numeric" maxlength="3" placeholder="755" autocomplete="off">
      <label class="fl" for="ri-note">Note (optional)</label><textarea class="field" id="ri-note" maxlength="300" placeholder="AC running, lights off, door locked"></textarea>
      <div id="ri-err"></div><div class="btnrow"><button class="btn block" id="ri-go">${I('send', 16)}Submit report</button></div>`);
    $('ri-go').onclick = async () => {
      const room = $('ri-room').value.trim(), note = $('ri-note').value.trim(); if (!room) { $('ri-room').focus(); return; }
      const b = $('ri-go'); b.disabled = true;
      try {
        const { issue } = await Api.report(room, note);
        const a = S.raise(issue.room, { alert: { msg: note || V.MSG, source: 'report' } }); window.Floors.refresh();
        closeSheet(); toast(a ? 'Report sent for ' + issue.room : issue.room + ' already has an open alert');
      } catch (e) { $('ri-err').innerHTML = `<div class="err" role="alert">${V.esc(e.message)}</div>`; b.disabled = false; }
    };
  }
  function routesSheet() {
    const act = S.q.active().slice().sort((a, b) => C.FLOORS.indexOf(a.floor) - C.FLOORS.indexOf(b.floor) || (a.room < b.room ? -1 : 1));
    openSheet(`<h2>${I('route', 21)}Routes & Floor Map</h2><p class="lead">${act.length ? 'Stops ordered from the ground floor up, so you only climb once.' : 'No stops. All rooms clear.'}</p>
      ${act.map((a, i) => `<div class="stepn"><span class="no">${i + 1}</span><span><b>${V.esc(a.room)}</b><small>${V.esc(a.floor)}</small></span></div>`).join('')}
      <div class="lbl" style="font-size:15px;margin:14px 0 6px">Hostel floor map</div><div id="mapv">${I('map', 18)} Loading the map…</div>`);
    window.Floors.viewer($('mapv'));
  }
  function sheetFor(q) { ({ inspect: inspectSheet, report: reportSheet, routes: routesSheet })[q](); }
  function settingsSheet() {
    const st = S.get(), dark = st.theme === 'dark';
    openSheet(`<h2>${I('settings', 21)}Settings</h2><p class="lead">Twinergy v1.0.0</p>
      <div class="srow"><span>Dark mode<small>Easier on the eyes at night</small></span><button class="sw ${dark ? 'on' : ''}" data-act="theme" role="switch" aria-checked="${dark}" aria-label="Dark mode"></button></div>
      ${auth.user && (auth.user.allowedRoles || []).length > 1 ? `<div class="srow"><span>Switch role<small>Signed in as ${V.esc(st.session ? st.session.role : '')}. You can use Administrator or Student.</small></span><button class="btn ghost sm" data-act="switch">Switch</button></div>` : ''}
      <div class="srow inst"><span>Install app<small>Open Twinergy in its own window</small></span><button class="btn ghost sm" data-act="install">Install</button></div>
      <div class="srow"><span>Report an issue<small>Write to wifi.administrator@gmail.com in Gmail</small></span><a class="btn ghost sm" href="${V.ISSUE_URL}" target="_blank" rel="noopener noreferrer">Report</a></div>
      ${st.session && st.session.role === 'admin' ? `<div class="srow"><span>Reset demo data<small>Clears alerts on this device</small></span><button class="btn danger sm" data-act="reset">Reset</button></div>` : ''}
      <p class="note" style="margin-top:14px">Made with care for Thapar Institute.</p>`);
  }

  /* ---------- reports ---------- */
  function downloadReport() {
    const csv = window.Energy.summaryCsv(); if (!csv) { toast('Open the Savings tab first'); return; }
    const al = S.get().alerts.map(a => [a.room, a.floor, a.status, new Date(a.createdAt).toISOString()].map(c => '"' + String(c).replace(/"/g, '""') + '"').join(','));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv + '\n\n"Alert","Floor","Status","Raised"\n' + al.join('\n')], { type: 'text/csv' })); a.download = 'hostelA_savings_summary.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Savings summary downloaded');
  }

  /* ---------- events ---------- */
  phone.addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'role') { auth.sel = el.dataset.role; render(); }
    else if (act === 'cta') {
      if (!auth.sel || auth.busy) return;
      setAuth({ busy: true, err: '' });
      try { enter((await Api.role(auth.sel)).user); } catch (er) { setAuth({ busy: false, err: er.message }); }
    }
    else if (act === 'switch') { closeSheet(); S.set({ session: null }); unmountTabs(); last.key = ''; setAuth({ state: 'pick', sel: null, err: '', busy: false }); }
    else if (act === 'google') googleSignIn();
    else if (act === 'mode') setAuth({ mode: el.dataset.mode === 'password' ? 'password' : 'google', err: '' });
    else if (act === 'pwlogin') passwordSignIn();
    else if (act === 'devlogin') { const em = $('dev-email').value.trim(); if (!em) return; setAuth({ busy: true, err: '' }); try { applyUser((await Api.dev(em, '')).user, true); } catch (er) { setAuth({ busy: false, err: er.message }); } }
    else if (act === 'room-go') {
      const v = $('rm-in').value.trim(); auth.draft = v; if (auth.busy) return;
      if (!/^\d{3}$/.test(v)) return setAuth({ err: 'Enter your 3-digit room number, like 755.' });
      setAuth({ busy: true, err: '' });
      try { enter((await Api.room(v)).user); } catch (er) { setAuth({ busy: false, err: er.message }); }
    }
    else if (act === 'stu-reload') loadStudent();
    else if (act === 'theme') { S.set({ theme: S.get().theme === 'dark' ? 'light' : 'dark' }); applyTheme(); last.key = last.key + ' '; render(true); if (sheet.classList.contains('on')) settingsSheet(); }
    else if (act === 'logout') { try { await Api.logout(); } catch (er) { /* the cookie may already be gone */ } closeSheet(); leave(''); }
    else if (act === 'tab') { if (el.dataset.tab !== S.get().tab) setTab(el.dataset.tab); closeSheet(); }
    else if (act === 'open-wifi') { window.Wifi.open('monitor'); setTab('wifi'); }
    else if (act === 'open-savings') setTab('savings');
    else if (act === 'bell') setTab('alerts');
    else if (act === 'ack') S.ack(el.dataset.id);
    else if (act === 'resolve') S.resolve(el.dataset.id, S.get().session && S.get().session.email);
    else if (act === 'report') downloadReport();
    else if (act === 'qa') sheetFor(el.dataset.q);
    else if (act === 'settings') settingsSheet();
    else if (act === 'install') { if (installEv) { installEv.prompt(); installEv = null; closeSheet(); } else toast(/iphone|ipad|ipod/i.test(navigator.userAgent) ? 'Tap Share, then Add to Home Screen' : 'Open your browser menu and choose Install app'); }
    else if (act === 'reset') { S.reset(); seen = new Set(); last.body = ''; last.hdr = ''; last.tabs = ''; render(); closeSheet(); toast('Demo data reset'); }
  });
  phone.addEventListener('input', e => { if (e.target.id === 'pw-email') auth.pwEmail = e.target.value; });
  phone.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.id === 'rm-in' || e.target.id === 'pw-pass' || e.target.id === 'pw-email')) { e.preventDefault(); const b = screen.querySelector(e.target.id === 'rm-in' ? '[data-act=room-go]' : '[data-act=pwlogin]'); if (b) b.click(); } });
  phone.addEventListener('change', e => {
    if (e.target.id === 'stu-day') { window.Student.setDay(e.target.value); last.body = ''; render(); }
    else if (e.target.id === 'stu-mon') { window.Student.setMonth(e.target.value); last.body = ''; render(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSheet();
    if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
    const st = S.get(); if (!st.session || st.session.role !== 'admin') return;
    const t = TABS[+e.key - 1];
    if (t) { if (t !== st.tab) setTab(t); closeSheet(); }
  });
  window.addEventListener('tw:expired', () => { if (S.get().session) leave('Your session ended. Please sign in again.'); });
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) document.documentElement.classList.add('standalone');
  let installEv = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; });
  window.addEventListener('appinstalled', () => { installEv = null; toast('Twinergy installed'); closeSheet(); });

  S.sub(kind => { if (kind === 'alerts' || kind === 'rooms' || kind === 'savings' || kind === 'state') { if (kind === 'state') return; render(); } });

  /* ---------- boot ---------- */
  applyTheme(); render(); init();
  if (S.get().session) S.set({ session: null });
  window.Energy.ensureDemo();
  if (!S.getModel()) fetch('models/model.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).then(m => { if (m && m.type === 'gbt') S.setModel(m, false); }).catch(() => {});

  return { toast, render, sheetFor };
})();
