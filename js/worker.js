/* Runs parsing, scoring and training off the main thread so large Excel files never freeze the UI. */
importScripts('../vendor/xlsx.mini.min.js', 'engine.js', 'model.js');

function parseFile(buf, name) {
  const wb = /\.csv$/i.test(name)
    ? XLSX.read(new TextDecoder().decode(buf), { type: 'string' })
    : XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
}

function parseAoa(buf, name) {
  const wb = /\.csv$/i.test(name) ? XLSX.read(new TextDecoder().decode(buf), { type: 'string' }) : XLSX.read(buf, { type: 'array' });
  return wb.SheetNames.map(n => ({ name: n, aoa: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: true }) }));
}

function labelled(res) {
  const wins = res.wins.filter(w => w.label);
  return { X: wins.map(w => BEOSEngine.FEATURES.map(c => w.feats[c])), y: wins.map(w => (w.label === 'OCCUPIED' ? 1 : 0)) };
}

onmessage = function (e) {
  const m = e.data;
  try {
    if (m.type === 'parse') {
      const rows = parseFile(m.buffer, m.name);
      postMessage({ id: m.id, ok: true, rows });
    } else if (m.type === 'aoa') {
      postMessage({ id: m.id, ok: true, sheets: parseAoa(m.buffer, m.name) });
    } else if (m.type === 'run') {
      const res = BEOSEngine.run(m.rows, m.options, m.model);
      postMessage({ id: m.id, ok: true, res });
    } else if (m.type === 'live') {
      postMessage({ id: m.id, ok: true, res: BEOSEngine.runLive(m.rows, m.options, m.model) });
    } else if (m.type === 'train') {
      const base = BEOSEngine.run(m.rows, m.options, null);
      const { X, y } = labelled(base);
      if (y.length < 20 || !y.includes(0) || !y.includes(1)) throw new Error('Need at least 20 labelled windows covering both OCCUPIED and EMPTY rooms.');
      const cv = BEOSModel.crossValidate(X, y, m.params, 4, 42, p => postMessage({ id: m.id, progress: p * 0.7 }));
      const model = BEOSModel.train(X, y, m.params);
      model.name = 'Trained GBT (' + m.options.windowMin + '-min, ' + y.length + ' windows)';
      model.features = BEOSEngine.FEATURES; model.window = m.options.windowMin;
      model.meta = { cv, windows: y.length };
      postMessage({ id: m.id, ok: true, model, cv, n: y.length });
    }
  } catch (err) {
    postMessage({ id: m.id, ok: false, error: err.message, issues: err.issues });
  }
};
