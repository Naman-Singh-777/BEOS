/* Admin "Floors" tab: Inspect Floor, Report Issue, Routes & Floor Map, the one-time floor map upload and the issue log. */
window.Floors = (function () {
  const I = window.icon, V = window.V, Api = window.Api;
  const esc = V.esc;
  let root = null, map = { status: null, err: '', loading: true, confirm: false, busy: false, file: null }, issues = { list: null, err: '' };
  const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  function mapCard() {
    const m = map; let inner;
    if (m.loading) inner = '<p class="note">Checking the floor map…</p>';
    else if (m.status && m.status.uploaded) inner = `<div class="note okbox">${I('circle-check', 16)}<span>The hostel floor map was uploaded on ${esc(when(m.status.at))}. It is now <b>view-only</b>. It can't be replaced, edited or deleted from this site. Open it from <b>Routes & Floor Map</b>.</span></div>`;
    else if (m.status) inner = `<p class="d">Upload the hostel floor map <b>once</b>. PNG, JPEG or WebP, up to 8 MB. After that it can only be viewed.</p>
      <label class="drop" for="fl-file">${I('upload', 24)}<span>${m.file ? esc(m.file.name) : 'Choose the floor map image'}</span><small>.png · .jpg · .webp</small></label><input type="file" id="fl-file" class="hide" accept="image/png,image/jpeg,image/webp">
      ${m.confirm ? `<div class="note warnbox">${I('triangle-alert', 16)}<span>This can only be done once. The map can't be replaced or deleted afterwards. Upload <b>${esc(m.file.name)}</b>?</span></div>
        <div class="btnrow"><button class="btn" data-fl="upload-yes" ${m.busy ? 'disabled' : ''}>${m.busy ? 'Uploading…' : 'Yes, upload it'}</button><button class="btn ghost" data-fl="upload-no" ${m.busy ? 'disabled' : ''}>Cancel</button></div>`
        : `<div class="btnrow"><button class="btn" data-fl="upload" ${m.file ? '' : 'disabled'}>${I('upload', 15)}Upload (one time only)</button></div>`}`;
    else inner = '';
    return `<div class="card glass"><h3>${I('map', 19)}Hostel floor map</h3>${inner}${m.err ? `<div class="err" role="alert">${esc(m.err)}</div>` : ''}</div>`;
  }
  function issueCard() {
    const l = issues.list;
    return `<div class="card glass"><h3>${I('camera', 19)}Reported issues</h3>${issues.err ? `<div class="err" role="alert">${esc(issues.err)}</div>` : l === null ? '<p class="note">Loading…</p>' : l.length ? l.map(x => `<div class="isu"><b>${esc(x.room)}</b><span>${esc(x.note || V.MSG)}</span><small>${esc(when(x.at))} · ${esc(x.by)}</small></div>`).join('') : '<p class="note">No issues reported yet. Use <b>Report Issue</b> above.</p>'}</div>`;
  }
  function page() {
    return `<div class="qa3"><button data-act="qa" data-q="inspect">${I('eye', 18)}Inspect Floor</button><button data-act="qa" data-q="report">${I('camera', 18)}Report Issue</button><button data-act="qa" data-q="routes">${I('route', 18)}Routes & Floor Map</button></div>${mapCard()}${issueCard()}`;
  }
  function draw() { if (root) root.innerHTML = page(); }
  async function loadAll() {
    map.loading = true; draw();
    try { map.status = await Api.mapStatus(); map.err = ''; } catch (e) { map.err = e.message; }
    map.loading = false; draw();
    try { issues = { list: (await Api.issues()).issues, err: '' }; } catch (e) { issues = { list: null, err: e.message }; } draw();
  }
  function onClick(e) {
    const el = e.target.closest('[data-fl]'); if (!el) return; const a = el.dataset.fl;
    if (a === 'upload' && map.file) { map.confirm = true; draw(); }
    else if (a === 'upload-no') { map.confirm = false; draw(); }
    else if (a === 'upload-yes') upload();
  }
  async function upload() {
    if (!map.file || map.busy) return; map.busy = true; map.err = ''; draw();
    try { await Api.mapUpload(map.file); map.file = null; map.confirm = false; map.status = await Api.mapStatus(); window.App.toast('Floor map uploaded. It is now view-only.'); }
    catch (e) { map.err = e.message; map.confirm = false; if (e.status === 409) { try { map.status = await Api.mapStatus(); } catch (x) { /* keep the message */ } } }
    map.busy = false; draw();
  }
  function onChange(e) {
    if (e.target.id !== 'fl-file') return; const f = e.target.files[0]; map.err = ''; map.confirm = false; map.file = null;
    if (f) { if (!/^image\/(png|jpeg|webp)$/.test(f.type)) map.err = 'Choose a PNG, JPEG or WebP image.'; else if (f.size > 8 * 1024 * 1024) map.err = 'That file is over 8 MB.'; else if (f.size < 1024) map.err = 'That file is too small to be a floor map.'; else map.file = f; }
    draw();
  }

  /* zoomable, view-only map */
  let blobUrl = null;
  async function viewer(el) {
    try {
      const st = await Api.mapStatus();
      if (!st.uploaded) { el.innerHTML = `<p class="note">No floor map has been uploaded yet. Upload it once from the Floors tab.</p>`; return; }
      if (blobUrl) URL.revokeObjectURL(blobUrl); blobUrl = await Api.mapUrl(); let z = 100;
      el.innerHTML = `<div class="zoomb"><button class="btn sm ghost" data-z="-" aria-label="Zoom out">−</button><span id="z-l">100%</span><button class="btn sm ghost" data-z="+" aria-label="Zoom in">+</button><button class="btn sm ghost" data-z="0">Reset</button></div>
        <div class="mapv" tabindex="0" aria-label="Hostel floor map, scroll to pan"><img id="z-img" alt="Hostel floor map" src="${blobUrl}" draggable="false" style="width:100%"></div>`;
      const set = v => { z = Math.min(500, Math.max(50, v)); const im = el.querySelector('#z-img'); im.style.width = z + '%'; el.querySelector('#z-l').textContent = z + '%'; };
      el.querySelector('.zoomb').onclick = e => { const b = e.target.closest('[data-z]'); if (!b) return; set(b.dataset.z === '+' ? z + 25 : b.dataset.z === '-' ? z - 25 : 100); };
    } catch (e) { el.innerHTML = `<div class="err" role="alert">${esc(e.message)}</div>`; }
  }
  function mount(el) { unmount(); root = el; el.onclick = onClick; el.onchange = onChange; map = { status: null, err: '', loading: true, confirm: false, busy: false, file: null }; issues = { list: null, err: '' }; draw(); loadAll(); }
  function unmount() { if (root) { root.onclick = null; root.onchange = null; } root = null; if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; } }
  return { mount, unmount, viewer, refresh: () => { if (root) loadAll(); } };
})();
