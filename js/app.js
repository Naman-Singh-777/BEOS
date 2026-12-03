/* App shell: routing, events, sheets, theme. */
window.App = (function () {
  const S = window.Store, C = window.CFG, V = window.V, I = window.icon;
  const $ = id => document.getElementById(id);
  const screen = $('screen'), phone = $('phone'), sheet = $('sheet'), scrim = $('scrim');
  let sel = null, signing = false, reportSel = null, seen = new Set(), last = { hdr: '', tabs: '', body: '', key: '' };
  let toastT = 0;

  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2400); }
  function applyTheme() { document.documentElement.dataset.theme = S.get().theme; document.querySelector('meta[name=theme-color]').content = S.get().theme === 'dark' ? '#0b1220' : '#e8f7f7'; }
  $('phone').querySelector('.fab').innerHTML = I('settings', 22);

  /* ---------- render ---------- */
  function bodyHtml(role, tab) {
    if (role === 'guard') return V.guard();
    if (role === 'student') return V.student();
    return { overview: V.overview, alerts: V.alerts, reports: () => V.reports(reportSel) }[tab]();
  }
  function unmountTabs() { window.Wifi.unmount(); window.Classroom.unmount(); }
  function render(force) {
    const st = S.get(), dark = st.theme === 'dark';
    screen.classList.toggle('app', !!st.session);
    if (!st.session) {
      const key = 'login|' + sel + signing + dark;
      if (last.key === key && !force) return;
      last = { hdr: '', tabs: '', body: '', key };
      unmountTabs(); screen.innerHTML = V.login(sel, signing, dark); return;
    }
    const role = st.session.role, tab = role === 'admin' ? (st.tab === 'sim' ? 'wifi' : st.tab) : 'main';
    const key = 'app|' + role;
    if (last.key !== key || force) {
      last = { hdr: '', tabs: '', body: '', key };
      screen.innerHTML = '<div id="hdr"></div>' + (role === 'admin' ? '<div id="tabs"></div>' : '') + '<div class="body" id="body"></div>';
    }
    const hdr = V.header(role, dark);
    if (hdr !== last.hdr) { $('hdr').innerHTML = hdr; last.hdr = hdr; }
    if (role === 'admin') { const t = V.tabs(tab); if (t !== last.tabs) { $('tabs').innerHTML = t; last.tabs = t; const on = $('tabs').querySelector('.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' }); } }
    const body = $('body');
    const live = { wifi: window.Wifi, academic: window.Classroom }[tab];       // tabs that run their own live view
    if (live) { if (last.body !== tab) { unmountTabs(); live.mount(body); last.body = tab; body.scrollTop = 0; } return; }
    unmountTabs();
    const html = bodyHtml(role, tab), id = role + tab;
    if (html !== last.body || last.id !== id) {
      const keep = last.id === id ? body.scrollTop : 0;
      body.innerHTML = html; last.body = html; last.id = id; body.scrollTop = keep;
      body.querySelectorAll('.al').forEach(el => { if (!seen.has(el.dataset.id)) { el.classList.add('fresh'); } });
      body.querySelectorAll('.al').forEach(el => seen.add(el.dataset.id));
    }
  }
  function setTab(t) { S.set({ tab: t }); last.body = ''; last.id = ''; render(); }

  /* ---------- sheets ---------- */
  function openSheet(html) { sheet.innerHTML = '<div class="grab"></div>' + html; sheet.scrollTop = 0; sheet.classList.add('on'); scrim.classList.add('on'); }
  function closeSheet() { sheet.classList.remove('on'); scrim.classList.remove('on'); }
  scrim.onclick = closeSheet;

  function roomTile(id) {
    const r = S.get().classes[id], act = S.q.active().some(a => a.room === id);
    if (!r) return `<div class="rm nofeed">${id}</div>`;
    if (act || (!r.occupied && r.hvac)) return `<div class="rm waste" title="HVAC running, room empty">${id}</div>`;
    return `<div class="rm ${r.occupied ? '' : 'empty'}">${id}</div>`;
  }
  function floorGrid(fi) { return `<div class="fmap">${Array.from({ length: 12 }, (_, n) => roomTile(`E-${fi + 1}${String(n + 1).padStart(2, '0')}`)).join('')}</div>`; }
  const legend = '<div class="legend"><span><i style="background:var(--teal-soft);border:1px solid var(--teal)"></i>Occupied</span><span><i style="background:rgba(100,116,139,.3)"></i>Empty</span><span><i style="background:var(--red-soft);border:1px solid var(--red)"></i>HVAC waste</span><span><i style="border:1.5px dashed var(--faint)"></i>No feed</span></div>';

  function sheetFor(q) {
    if (q === 'inspect') {
      const rooms = Object.values(S.get().classes);
      const occ = rooms.filter(r => r.occupied).length, waste = rooms.filter(r => !r.occupied && r.hvac).length;
      openSheet(`<h2>${I('eye', 21)}Inspect Floor</h2><p class="lead">Live classroom status from the CO₂ and door-counter sensors. ${rooms.length} room${rooms.length === 1 ? '' : 's'} reporting: ${occ} occupied, ${waste} with HVAC running empty.</p>${legend}
        <div class="seg" id="fl-seg">${C.FLOORS.slice(0, 3).map((f, i) => `<button data-f="${i}" class="${i === 0 ? 'on' : ''}">${f}</button>`).join('')}</div><div id="fl-grid" style="margin-top:14px">${floorGrid(0)}</div>`);
      $('fl-seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('fl-seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); $('fl-grid').innerHTML = floorGrid(+b.dataset.f); };
    } else if (q === 'map') {
      openSheet(`<h2>${I('map', 21)}Floor Map</h2><p class="lead">${C.ACADEMIC}, all floors.</p>${legend}${C.FLOORS.slice(0, 3).map((f, i) => `<div class="lbl" style="font-size:15px;margin:10px 0 6px">${f}</div>${floorGrid(i)}`).join('')}`);
    } else if (q === 'routes') {
      const act = S.q.academic().filter(S.isActive).sort((a, b) => C.FLOORS.indexOf(a.floor) - C.FLOORS.indexOf(b.floor) || (a.room < b.room ? -1 : 1));
      openSheet(`<h2>${I('route', 21)}Inspection Route</h2><p class="lead">${act.length ? 'Stops ordered from the ground floor up, so you only climb once.' : 'No stops. All rooms clear.'}</p>${act.map((a, i) => `<div class="stepn"><span class="no">${i + 1}</span><div><b style="color:var(--ink)">${V.esc(a.room)}</b><div style="color:var(--muted);font-size:13px">${a.floor} · ${a.status}</div></div></div>`).join('')}`);
    } else if (q === 'report') {
      openSheet(`<h2>${I('camera', 21)}Report Issue</h2><p class="lead">Flag a room where HVAC is running with nobody inside. It reaches the director's Alerts tab.</p>
        <label class="fl" for="ri-room">Room</label><input class="field" id="ri-room" placeholder="E-203" autocapitalize="characters" autocomplete="off">
        <label class="fl" for="ri-note">Note (optional)</label><textarea class="field" id="ri-note" placeholder="AC running, lights off, door locked"></textarea>
        <div class="btnrow"><button class="btn block" id="ri-go">${I('send', 16)}Submit report</button></div>`);
      $('ri-go').onclick = () => {
        const room = $('ri-room').value.trim().toUpperCase(); if (!room) { $('ri-room').focus(); return; }
        const a = S.raise(room, { alert: { msg: $('ri-note').value.trim() || V.MSG, source: 'guard-report' } });
        closeSheet(); toast(a ? 'Report sent for ' + room : room + ' already has an open alert');
      };
    }
  }
  function settingsSheet() {
    const st = S.get(), dark = st.theme === 'dark', m = window.Live.mode;
    openSheet(`<h2>${I('settings', 21)}Settings</h2><p class="lead">Twinergy v1.0.0</p>
      <div class="srow"><span>Dark mode<small>Easier on the eyes at night</small></span><button class="sw ${dark ? 'on' : ''}" data-act="theme" role="switch" aria-checked="${dark}" aria-label="Dark mode"></button></div>
      ${st.session && st.session.role === 'admin' ? `<div class="srow"><span>Hostel Wi-Fi source<small>${{ demo: 'Demo stream (simulated Wi-Fi polls)', http: 'HTTP endpoint', ws: 'WebSocket', off: 'Paused' }[m]}</small></span><button class="btn ghost sm" data-act="to-sim">Configure</button></div>
      <div class="srow"><span>Classroom sensors source<small>${{ demo: 'Demo stream (simulated CO\u2082 and door counters)', http: 'HTTP endpoint', ws: 'WebSocket', off: 'Paused' }[window.Sensors.mode]}</small></span><button class="btn ghost sm" data-act="to-class">Configure</button></div>` : ''}
      ${installEv ? `<div class="srow"><span>Install app<small>Open Twinergy in its own window and use it offline</small></span><button class="btn ghost sm" data-act="install">Install</button></div>` : ''}
      <div class="srow"><span>Reset demo data<small>Clears alerts and restarts the stream</small></span><button class="btn danger sm" data-act="reset">Reset</button></div>
      <p class="note" style="margin-top:14px">Made with care for Thapar Institute.</p>`);
  }

  /* ---------- reports ---------- */
  function downloadReport(id) {
    const r = C.REPORTS.find(x => x.id === id), t = S.derived.totals(), B = C.BASE, now = new Date();
    const L = [['Twinergy', r.title], ['Generated', now.toISOString()], []];
    L.push(['Building', 'Occupancy', 'Energy', 'Waste']);
    C.BUILDINGS.forEach(b => { const d = S.derived.building(b); L.push([b.name, d.occ, d.energy, d.waste]); });
    L.push([], ['Total kWh', Math.round(t.total)], ['Wasted kWh', Math.round(t.wasted)], ['Waste cost (INR)', Math.round(t.cost)], ['Tariff (INR/kWh)', C.TARIFF]);
    if (id === 'monthly') { L.push([], ['Rank', 'Floor', 'Building', 'Score']); S.derived.leaderboard().forEach((l, i) => L.push([i + 1, l.floor, l.b, l.score])); L.push([], ['CO2 monthly', B.co2.monthly], ['CO2 avoidable', B.co2.avoidable], ['CO2 saved', B.co2.saved]); }
    if (id === 'cost') L.push([], ['Avoidable waste kWh', B.avoidableKwh + S.get().liveWasteKwh], ['Total savings (INR)', B.savings]);
    L.push([], ['Room', 'Floor', 'Status', 'Raised', 'Guard']); S.get().alerts.forEach(a => L.push([a.room, a.floor, a.status, new Date(a.createdAt).toISOString(), a.guard]));
    const csv = L.map(row => row.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = id + '_report.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(r.title + ' downloaded');
  }

  /* ---------- events ---------- */
  function signIn() {
    if (!sel) { const c = screen.querySelector('.cta'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); toast('Select a role first'); return; }
    if (signing) return;
    signing = true; render();
    setTimeout(() => { signing = false; const role = sel; S.set({ session: { role, name: C.USERS[role].name }, tab: 'overview' }); last.key = ''; render(); }, 900);
  }
  phone.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'role') { sel = el.dataset.role; render(); }
    else if (act === 'cta' || act === 'google') signIn();
    else if (act === 'theme') { S.set({ theme: S.get().theme === 'dark' ? 'light' : 'dark' }); applyTheme(); last.key = last.key + ' '; render(true); if (sheet.classList.contains('on')) settingsSheet(); }
    else if (act === 'logout') { sel = null; S.set({ session: null }); last.key = ''; render(); }
    else if (act === 'tab') { if (el.dataset.tab !== S.get().tab) setTab(el.dataset.tab); closeSheet(); }
    else if (act === 'open-wifi') { window.Wifi.open('monitor'); setTab('wifi'); }
    else if (act === 'open-class') { window.Classroom.open('monitor'); setTab('academic'); }
    else if (act === 'bell') setTab('alerts');
    else if (act === 'ack') S.ack(el.dataset.id);
    else if (act === 'resolve') S.resolve(el.dataset.id, S.get().session && S.get().session.name);
    else if (act === 'report') { reportSel = el.dataset.id; last.body = ''; render(); downloadReport(reportSel); }
    else if (act === 'qa') sheetFor(el.dataset.q);
    else if (act === 'settings') settingsSheet();
    else if (act === 'install') { if (installEv) { installEv.prompt(); installEv = null; closeSheet(); } }
    else if (act === 'to-sim') { closeSheet(); window.Wifi.open('live'); setTab('wifi'); }
    else if (act === 'to-class') { closeSheet(); window.Classroom.open('live'); setTab('academic'); }
    else if (act === 'reset') { S.reset(); seen = new Set(); window.Live.start('demo'); window.Sensors.start('demo'); last.body = ''; last.hdr = ''; last.tabs = ''; render(); closeSheet(); toast('Demo data reset'); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSheet();
    if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
    const st = S.get(); if (!st.session || st.session.role !== 'admin') return;
    const t = ['overview', 'wifi', 'academic', 'alerts', 'reports'][+e.key - 1];
    if (t) { if (t !== st.tab) setTab(t); closeSheet(); }
  });
  let installEv = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; });
  window.addEventListener('appinstalled', () => { installEv = null; toast('Twinergy installed'); closeSheet(); });

  S.sub(kind => { if (kind === 'alerts' || kind === 'rooms' || kind === 'classes' || kind === 'state') { if (kind === 'state') return; render(); } });

  /* ---------- boot ---------- */
  applyTheme(); render();
  if (/[?&]open=wifi/.test(location.search) && S.get().session && S.get().session.role === 'admin') setTab('wifi');
  const s = S.get().settings;
  if (s.mode === 'off') window.Live.start('off');
  else if ((s.mode === 'http' || s.mode === 'ws') && s.url) window.Live.start(s.mode, { url: s.url, pollSec: s.pollSec });
  else window.Live.start('demo');
  if (s.cmode === 'off') window.Sensors.start('off');
  else if ((s.cmode === 'http' || s.cmode === 'ws') && s.curl) window.Sensors.start(s.cmode, { url: s.curl, pollSec: s.cpoll });
  else window.Sensors.start('demo');
  if (!S.getModel()) fetch('models/model.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).then(m => { if (m && m.type === 'gbt') S.setModel(m, false); }).catch(() => {});

  return { toast, render };
})();
