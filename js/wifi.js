/*
 * "Wi-Fi" tab: occupancy of the hostel rooms from the Wi-Fi data (results come from the Savings tab's analysis).
 *   Monitor  floor by floor occupancy for a chosen day
 *   Live     planned: a live feed from the hostel's Wi-Fi controller, once access to its API is available
 */
window.Wifi = (function () {
  const S = window.Store, I = window.icon;
  let root = null, body = null, view = 'monitor', offStore = null, lastHtml = '';
  const mon = { floor: 1, day: '' };

  function liveHtml() {
    return `<div class="card glass"><h3>${I('radio-tower', 19)}Live Wi-Fi feed · planned</h3>
      <p class="d">Right now Twinergy works from the Wi-Fi occupancy file you add in the Savings tab. A live feed is a future step.</p>
      <p class="note">If the hostel gives us access to its Wi-Fi controller API, room occupancy could update every few minutes and Twinergy could flag a wasting block as it happens, instead of after the fact. Nothing is connected today, and no live readings are being received.</p></div>`;
  }
  function strip() {
    const x = S.get().savings;
    return `<span class="grp"><span class="led"></span>${x ? (x.demo ? 'Sample data' : 'Your data') : 'No data'}</span>${x ? `<span class="grp">${I('wifi', 14)}${x.sampled} rooms · ${x.from} to ${x.to}</span>` : ''}`;
  }
  function paint(force) {
    if (!root) return;
    const st = root.querySelector('#wf-strip'); if (st) { const h = strip(); if (st.dataset.h !== h) { st.dataset.h = h; st.innerHTML = h; } }
    const html = view === 'monitor' ? window.Energy.monitorHtml(mon) : liveHtml();
    if (!force && html === lastHtml) return;
    const sc = root.scrollTop; body.innerHTML = html; lastHtml = html; root.scrollTop = sc;
  }
  function setView(v) { view = v; lastHtml = ''; root.querySelectorAll('#wf-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); paint(true); }
  function onClick(e) { const el = e.target.closest('[data-wf="mfloor"]'); if (el) { mon.floor = +el.dataset.floor; paint(true); } }
  function mount(el) {
    unmount(); root = el;
    el.innerHTML = `<div class="wf-head glass"><div class="strip" id="wf-strip"></div></div>
      <div class="seg wseg" id="wf-seg"><button data-v="monitor">Monitor</button><button data-v="live">Live (coming later)</button></div><div id="wf-body"></div>`;
    body = el.querySelector('#wf-body');
    el.querySelector('#wf-seg').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.v !== view) setView(b.dataset.v); };
    el.onclick = onClick; el.onchange = e => { const t = e.target.closest('[data-wf="mday"]'); if (t) { mon.day = t.value; paint(true); } };
    offStore = S.sub(k => { if (k === 'savings') paint(); });
    setView(view);
  }
  function unmount() { if (offStore) offStore(); offStore = null; if (root) { root.onclick = null; root.onchange = null; } root = null; body = null; lastHtml = ''; }
  function open(v) { if (v === 'monitor' || v === 'live') view = v; }
  return { mount, unmount, open };
})();
