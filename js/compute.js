/* Facade over the worker. Falls back to the main thread (e.g. when opened from file://). */
(function () {
  let worker = null, fallback = false, seq = 0;
  const pending = new Map();

  function start() {
    try {
      worker = new Worker('js/worker.js');
      worker.onmessage = e => {
        const m = e.data, p = pending.get(m.id);
        if (!p) return;
        if (m.progress != null) { p.onProgress && p.onProgress(m.progress); return; }
        pending.delete(m.id);
        m.ok ? p.resolve(m) : p.reject(Object.assign(new Error(m.error), { issues: m.issues }));
      };
      worker.onerror = () => { fallback = true; worker = null; };
    } catch (e) { fallback = true; }
  }

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector('script[data-src="' + src + '"]')) return res();
      const s = document.createElement('script'); s.src = src; s.dataset.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  }

  async function local(type, payload, onProgress) {
    if (!window.XLSX && (type === 'parse' || type === 'aoa')) await loadScript('vendor/xlsx.mini.min.js');
    if (type === 'parse') {
      const wb = /\.csv$/i.test(payload.name) ? XLSX.read(new TextDecoder().decode(payload.buffer), { type: 'string' }) : XLSX.read(payload.buffer, { type: 'array' });
      return { rows: XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true }) };
    }
    if (type === 'aoa') {
      const wb = /\.csv$/i.test(payload.name) ? XLSX.read(new TextDecoder().decode(payload.buffer), { type: 'string' }) : XLSX.read(payload.buffer, { type: 'array' });
      return { sheets: wb.SheetNames.map(n => ({ name: n, aoa: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }) })) };
    }
    if (type === 'run') return { res: BEOSEngine.run(payload.rows, payload.options, payload.model) };
    if (type === 'live') return { res: BEOSEngine.runLive(payload.rows, payload.options, payload.model) };
    if (type === 'train') {
      const base = BEOSEngine.run(payload.rows, payload.options, null);
      const w = base.wins.filter(x => x.label);
      const X = w.map(x => BEOSEngine.FEATURES.map(c => x.feats[c])), y = w.map(x => (x.label === 'OCCUPIED' ? 1 : 0));
      if (y.length < 20 || !y.includes(0) || !y.includes(1)) throw new Error('Need at least 20 labelled windows covering both OCCUPIED and EMPTY rooms.');
      const cv = BEOSModel.crossValidate(X, y, payload.params, 4, 42, onProgress);
      const model = BEOSModel.train(X, y, payload.params);
      model.name = 'Trained GBT (' + payload.options.windowMin + '-min, ' + y.length + ' windows)';
      model.features = BEOSEngine.FEATURES; model.window = payload.options.windowMin; model.meta = { cv, windows: y.length };
      return { model, cv, n: y.length };
    }
  }

  window.Compute = {
    call(type, payload, onProgress) {
      if (!worker && !fallback) start();
      if (fallback || !worker) return local(type, payload, onProgress);
      return new Promise((resolve, reject) => {
        const id = ++seq; pending.set(id, { resolve, reject, onProgress });
        const transfer = payload && payload.buffer ? [payload.buffer] : [];
        worker.postMessage(Object.assign({ type, id }, payload), transfer);
      }).catch(err => { if (err && /Worker|importScripts|NetworkError/i.test(err.message)) { fallback = true; return local(type, payload, onProgress); } throw err; });
    },
  };
})();
