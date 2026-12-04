/* Admin "Floors" tab: Inspect Floor, Report Issue, Routes & Floor Map, the hostel layout and the issue log. */
window.Floors = (function () {
  const I = window.icon, V = window.V, Api = window.Api;
  const esc = V.esc;
  let root = null, zoom = 100, issues = { list: null, err: '' };
  const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  const LAYOUT = 'assets/hostel_floor_layout_sharp.png';
  const mapHtml = z => `<div class="zoomb"><button class="btn sm ghost" data-z="-" aria-label="Zoom out">−</button><span class="z-l">${z}%</span><button class="btn sm ghost" data-z="+" aria-label="Zoom in">+</button><button class="btn sm ghost" data-z="0">Reset</button></div>
    <div class="mapv" tabindex="0" aria-label="Hostel layout, scroll to pan"><img class="z-img" alt="Hostel layout" src="${LAYOUT}" draggable="false" style="width:${z}%"></div>`;
  const zoomTo = (z, d) => Math.min(500, Math.max(50, d === '+' ? z + 25 : d === '-' ? z - 25 : 100));
  function mapCard() { return `<div class="card glass"><h3>${I('map', 19)}Hostel layout</h3><p class="d">The hostel floor layout. Use the buttons to zoom and scroll to move around.</p>${mapHtml(zoom)}</div>`; }
  function issueCard() {
    const l = issues.list;
    return `<div class="card glass"><h3>${I('camera', 19)}Reported issues</h3>${issues.err ? `<div class="err" role="alert">${esc(issues.err)}</div>` : l === null ? '<p class="note">Loading…</p>' : l.length ? l.map(x => `<div class="isu"><b>${esc(x.room)}</b><span>${esc(x.note || V.MSG)}</span><small>${esc(when(x.at))} · ${esc(x.by)}</small></div>`).join('') : '<p class="note">No issues reported yet. Use <b>Report Issue</b> above.</p>'}</div>`;
  }
  function page() {
    return `<div class="qa3"><button data-act="qa" data-q="inspect">${I('eye', 18)}Inspect Floor</button><button data-act="qa" data-q="report">${I('camera', 18)}Report Issue</button><button data-act="qa" data-q="routes">${I('route', 18)}Routes & Floor Map</button></div>${mapCard()}${issueCard()}`;
  }
  function draw() { if (root) root.innerHTML = page(); }
  async function loadAll() {
    draw();
    try { issues = { list: (await Api.issues()).issues, err: '' }; } catch (e) { issues = { list: null, err: e.message }; } draw();
  }
  function onClick(e) {
    const z = e.target.closest('[data-z]'); if (z) { zoom = zoomTo(zoom, z.dataset.z); draw(); }
  }

  /* zoomable, view-only layout inside the Routes sheet */
  function viewer(el) {
    let z = 100; el.innerHTML = mapHtml(z);
    el.onclick = e => { const b = e.target.closest('[data-z]'); if (!b) return; z = zoomTo(z, b.dataset.z); el.querySelector('.z-img').style.width = z + '%'; el.querySelector('.z-l').textContent = z + '%'; };
  }
  function mount(el) { unmount(); el.innerHTML = '<div class="flw"></div>'; root = el.firstChild; root.onclick = onClick; zoom = 100; issues = { list: null, err: '' }; draw(); loadAll(); }
  function unmount() { if (root) root.onclick = null; root = null; }
  return { mount, unmount, viewer, refresh: () => { if (root) loadAll(); } };
})();
