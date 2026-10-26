/*
 * Gradient-boosted trees (logistic loss) for the 13 window features, plus a
 * tree-walker for models exported from XGBoost by python/train_model.py.
 * Both produce the same JSON shape, so the browser can score with either.
 *
 * model = { type:'gbt', features:[...], scaler:{mean,std}, base:<logit>, trees:[[node,...]], threshold, meta }
 * node  = [featureIndex, threshold, leftIndex, rightIndex]   (internal, goes left when x < threshold)
 *       | [-1, leafValue]                                     (leaf)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BEOSModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const sigmoid = z => 1 / (1 + Math.exp(-z));

  function predictRaw(model, xs) { // xs already standardised
    let z = model.base;
    for (const tree of model.trees) {
      let i = 0;
      for (;;) {
        const n = tree[i];
        if (n[0] < 0) { z += n[1]; break; }
        i = xs[n[0]] < n[1] ? n[2] : n[3];
      }
    }
    return z;
  }
  function predict(model, x) {
    const xs = x.map((v, j) => (v - model.scaler.mean[j]) / (model.scaler.std[j] || 1));
    return sigmoid(predictRaw(model, xs));
  }

  /* ---- training ---- */
  function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function fitScaler(X) {
    const d = X[0].length, mean = new Array(d).fill(0), std = new Array(d).fill(0);
    X.forEach(r => r.forEach((v, j) => mean[j] += v));
    for (let j = 0; j < d; j++) mean[j] /= X.length;
    X.forEach(r => r.forEach((v, j) => std[j] += (v - mean[j]) ** 2));
    for (let j = 0; j < d; j++) { std[j] = Math.sqrt(std[j] / X.length) || 1; }
    return { mean, std };
  }

  function buildTree(Xs, g, h, idx, depth, p, bins) {
    const nodes = [];
    const lam = p.lambda;
    function leaf(ix) {
      let G = 0, H = 0; for (const i of ix) { G += g[i]; H += h[i]; }
      return [-1, -p.lr * G / (H + lam)];
    }
    function grow(ix, d) {
      const at = nodes.length; nodes.push(null);
      if (d >= p.depth || ix.length < 2 * p.minChild) { nodes[at] = leaf(ix); return at; }
      let G = 0, H = 0; for (const i of ix) { G += g[i]; H += h[i]; }
      let best = { gain: p.gamma, f: -1, t: 0 };
      const parent = G * G / (H + lam);
      for (let f = 0; f < Xs[0].length; f++) {
        const edges = bins[f], nb = edges.length + 1;
        const bg = new Float64Array(nb), bh = new Float64Array(nb);
        for (const i of ix) {
          const v = Xs[i][f]; let lo = 0, hi = edges.length;
          while (lo < hi) { const m = (lo + hi) >> 1; if (v < edges[m]) hi = m; else lo = m + 1; }
          bg[lo] += g[i]; bh[lo] += h[i];
        }
        let GL = 0, HL = 0;
        for (let b = 0; b < nb - 1; b++) {
          GL += bg[b]; HL += bh[b];
          const GR = G - GL, HR = H - HL;
          if (HL < p.minChild * 0.25 || HR < p.minChild * 0.25) continue;
          const gain = 0.5 * (GL * GL / (HL + lam) + GR * GR / (HR + lam) - parent);
          if (gain > best.gain) best = { gain, f, t: edges[b] };
        }
      }
      if (best.f < 0) { nodes[at] = leaf(ix); return at; }
      const L = [], R = [];
      for (const i of ix) (Xs[i][best.f] < best.t ? L : R).push(i);
      if (!L.length || !R.length) { nodes[at] = leaf(ix); return at; }
      const li = grow(L, d + 1), ri = grow(R, d + 1);
      nodes[at] = [best.f, best.t, li, ri];
      return at;
    }
    grow(idx, 0);
    return nodes;
  }

  function makeBins(Xs, nBins) {
    const d = Xs[0].length, out = [];
    for (let f = 0; f < d; f++) {
      const col = Xs.map(r => r[f]).sort((a, b) => a - b);
      const uniq = [...new Set(col)];
      if (uniq.length <= nBins) { out.push(uniq.slice(1).map((v, i) => (v + uniq[i]) / 2)); continue; }
      const e = [];
      for (let b = 1; b < nBins; b++) {
        const v = col[Math.floor(b * col.length / nBins)];
        if (!e.length || v > e[e.length - 1]) e.push(v);
      }
      out.push(e);
    }
    return out;
  }

  /** Train on raw feature rows X and 0/1 labels y. Positives are re-weighted like scale_pos_weight in the notebook. */
  function train(X, y, opt, scaler) {
    const p = Object.assign({ rounds: 120, depth: 4, lr: 0.1, lambda: 1, gamma: 0, minChild: 2, bins: 32, balance: true }, opt || {});
    scaler = scaler || fitScaler(X);
    const Xs = X.map(r => r.map((v, j) => (v - scaler.mean[j]) / scaler.std[j]));
    const n = Xs.length, n1 = y.reduce((a, b) => a + b, 0), n0 = n - n1;
    const spw = p.balance && n1 ? n0 / n1 : 1;
    const w = y.map(v => (v === 1 ? spw : 1));
    const sw = w.reduce((a, b) => a + b, 0), sy = y.reduce((a, v, i) => a + v * w[i], 0);
    const pr = Math.min(0.999, Math.max(0.001, sy / sw));
    const base = Math.log(pr / (1 - pr));
    const bins = makeBins(Xs, p.bins);
    const F = new Float64Array(n).fill(base), trees = [];
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let m = 0; m < p.rounds; m++) {
      const g = new Float64Array(n), h = new Float64Array(n);
      for (let i = 0; i < n; i++) { const pi = sigmoid(F[i]); g[i] = w[i] * (pi - y[i]); h[i] = Math.max(1e-6, w[i] * pi * (1 - pi)); }
      const tree = buildTree(Xs, g, h, idx, 0, p, bins);
      trees.push(tree);
      for (let i = 0; i < n; i++) {
        let k = 0; for (;;) { const nd = tree[k]; if (nd[0] < 0) { F[i] += nd[1]; break; } k = Xs[i][nd[0]] < nd[1] ? nd[2] : nd[3]; }
      }
    }
    return { type: 'gbt', base, trees, scaler, threshold: 0.5, params: p };
  }

  function auc(y, s) {
    const idx = s.map((v, i) => i).sort((a, b) => s[a] - s[b]);
    let rank = 1, sumPos = 0, n1 = 0;
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && s[idx[j + 1]] === s[idx[i]]) j++;
      const r = (rank + rank + (j - i)) / 2;
      for (let k = i; k <= j; k++) if (y[idx[k]] === 1) { sumPos += r; n1++; }
      rank += j - i + 1; i = j + 1;
    }
    const n0 = y.length - n1;
    return n1 && n0 ? (sumPos - n1 * (n1 + 1) / 2) / (n1 * n0) : NaN;
  }

  function metricsOf(y, p) {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    y.forEach((t, i) => { const q = p[i] >= 0.5 ? 1 : 0; if (t) q ? tp++ : fn++; else q ? fp++ : tn++; });
    const n = y.length, prec = tp + fp ? tp / (tp + fp) : 0, rec = tp + fn ? tp / (tp + fn) : 0;
    const f1 = (a, b) => (a + b ? 2 * a * b / (a + b) : 0);
    const prec0 = tn + fn ? tn / (tn + fn) : 0, rec0 = tn + fp ? tn / (tn + fp) : 0;
    return { acc: (tp + tn) / n, prec, rec, macroF1: (f1(prec, rec) + f1(prec0, rec0)) / 2,
      FNR: tp + fn ? fn / (tp + fn) : NaN, FPR: fp + tn ? fp / (fp + tn) : NaN, auc: auc(y, p) };
  }

  /** Stratified k-fold CV mirroring the notebook's RepeatedStratifiedKFold(4, 1, seed 42), scaler fit per fold. */
  function crossValidate(X, y, opt, folds, seed, onProgress) {
    folds = folds || 4; const rnd = mulberry(seed || 42);
    const pos = [], neg = [];
    y.forEach((v, i) => (v ? pos : neg).push(i));
    [pos, neg].forEach(a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } });
    const fold = new Array(y.length);
    pos.forEach((i, k) => fold[i] = k % folds); neg.forEach((i, k) => fold[i] = k % folds);
    const acc = [];
    for (let f = 0; f < folds; f++) {
      const tr = [], te = [];
      y.forEach((v, i) => (fold[i] === f ? te : tr).push(i));
      if (!te.length || !tr.length) continue;
      const m = train(tr.map(i => X[i]), tr.map(i => y[i]), opt);
      acc.push(metricsOf(te.map(i => y[i]), te.map(i => predict(m, X[i]))));
      if (onProgress) onProgress((f + 1) / folds);
    }
    const out = {};
    ['acc', 'prec', 'rec', 'macroF1', 'FNR', 'FPR', 'auc'].forEach(k => {
      const v = acc.map(a => a[k]).filter(x => !isNaN(x)); out[k] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
    });
    return out;
  }

  return { predict, predictRaw, train, crossValidate, fitScaler, metricsOf, sigmoid };
});
