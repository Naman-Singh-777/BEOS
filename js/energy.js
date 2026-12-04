/* "Savings" tab: maps a hostel's electricity bill onto its Wi-Fi occupancy results and shows the units and rupees wasted.
 * Method (unitary): units billed on a day / rooms in the hostel = what one room draws that day. A room that sits empty with
 * its AC on for the whole day is wasting that share; empty hours on days it was used are counted separately.        */
window.Energy = (function () {
  const S = window.Store, C = window.CFG, I = window.icon, V = window.V;
  const esc = V.esc;
  const st = { wifi: null, wifiName: '', bill: null, billName: '', pick: {}, res: null, busy: '', err: '' };
  let root = null, scroller = null;

  /* ---------- value parsing ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => (y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  function toISO(v, serialOk) {
    if (v === '' || v == null) return null;
    if (typeof v === 'number') {
      if (!serialOk || v < 30000 || v > 70000) return null;
      const d = new Date(Math.round((v - 25569) * 864e5)); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    const s = String(v).trim(); let m;
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);   // day first, as bills are issued in India
    const t = Date.parse(s + (/\d{4}/.test(s) ? '' : ''));
    if (!isNaN(t)) { const d = new Date(t); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
    return null;
  }
  const toNum = v => { if (typeof v === 'number') return isFinite(v) ? v : null; if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(/[,₹\s]|rs\.?|inr/gi, '')); return isFinite(n) && /\d/.test(String(v)) ? n : null; };
  const dayMs = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const addDays = (s, n) => { const d = new Date(dayMs(s) + n * 864e5); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const diffDays = (a, b) => Math.round((dayMs(b) - dayMs(a)) / 864e5);
  const nm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

  /* ---------- bill reader ---------- */
  /** Pick the sheet that looks like a table, find its header row, and keep the text above it as metadata. */
  function tableFromSheets(sheets) {
    let best = null;
    sheets.forEach(sh => {
      const a = sh.aoa, numeric = a.reduce((n, r) => n + r.filter(c => typeof c === 'number').length, 0);
      if (a.length > 1 && (!best || numeric > best.numeric)) best = { sh, numeric };
    });
    if (!best) throw new Error('No readable table in that file.');
    const a = best.sh.aoa, filled = r => r.filter(c => c !== '' && c != null).length;
    let h = 0;
    for (let i = 0; i < Math.min(a.length - 1, 30); i++) {
      const r = a[i], nx = a[i + 1];
      if (filled(r) >= 2 && r.filter(c => typeof c === 'string' && c.trim()).length >= Math.max(2, filled(r) * 0.6) && filled(nx) >= 2) { h = i; break; }
    }
    const heads = a[h].map((c, i) => (String(c).trim() || 'Column ' + (i + 1)));
    const rows = a.slice(h + 1).filter(r => filled(r) >= 2).map(r => Object.fromEntries(heads.map((k, i) => [k, r[i] === undefined ? '' : r[i]])));
    const meta = a.slice(0, h).filter(r => filled(r)).map(r => r.filter(c => c !== '' && c != null).join(' : '));
    return { rows, heads, meta, sheet: best.sh.name, sheets: sheets.length };
  }

  /** Turn the bill rows into units per calendar day. Handles daily units, cumulative meter readings and period totals. */
  function readBill(t, pick) {
    pick = pick || {};
    const { rows, heads } = t;
    if (!rows.length) throw new Error('The bill table has no rows.');
    const find = re => heads.filter(h => re.test(nm(h)));
    const numCol = h => rows.filter(r => toNum(r[h]) != null).length / rows.length;
    const dateHeads = find(/date|day|period|from|start|^to|end|month|reading.?on|billing/);
    const dateOK = h => rows.filter(r => toISO(r[h], true)).length / rows.length >= 0.6;
    const cols = {};
    cols.from = pick.from || dateHeads.find(h => /from|start|begin/.test(nm(h)) && dateOK(h));
    cols.to = pick.to || dateHeads.find(h => /(to$|^to|upto|end|till)/.test(nm(h)) && dateOK(h));
    cols.date = pick.date || (cols.from && cols.to ? null : dateHeads.find(dateOK) || heads.find(h => rows.filter(r => typeof r[h] === 'string' && toISO(r[h])).length / rows.length >= 0.6));
    const used = [cols.from, cols.to, cols.date];
    cols.units = pick.units || find(/unit|kwh|kvah|consum|energy|reading/).find(h => !used.includes(h) && numCol(h) >= 0.6)
      || heads.filter(h => !used.includes(h) && numCol(h) >= 0.8).sort((a, b) => rows.reduce((s, r) => s + (toNum(r[b]) || 0), 0) - rows.reduce((s, r) => s + (toNum(r[a]) || 0), 0))[0];
    cols.amount = pick.amount === '' ? null : pick.amount || find(/amount|cost|charge|payable|rupee|rs$|inr|billamount|totalbill/).find(h => !used.includes(h) && h !== cols.units && numCol(h) >= 0.6);
    if (!cols.units) throw new Error('Could not find a units / kWh column in the bill.');
    if (!cols.date && !(cols.from && cols.to)) throw new Error('Could not find a date column in the bill.');
    const daily = {}, notes = []; let type = pick.type;
    const add = (d, u) => { daily[d] = (daily[d] || 0) + u; };
    if (cols.from && cols.to && !pick.date) {
      type = 'period';
      rows.forEach(r => { const a = toISO(r[cols.from], true), b = toISO(r[cols.to], true), u = toNum(r[cols.units]); if (!a || !b || u == null || b < a) return; const n = diffDays(a, b) + 1; for (let i = 0; i < n; i++) add(addDays(a, i), u / n); });
      notes.push('Each billing period is spread evenly over its days, so daily values are averages.');
    } else {
      const pts = rows.map(r => ({ d: toISO(r[cols.date], true), u: toNum(r[cols.units]) })).filter(p => p.d && p.u != null).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
      if (!pts.length) throw new Error('No row had both a readable date and a units value.');
      const inc = pts.length >= 5 && pts.every((p, i) => !i || p.u >= pts[i - 1].u && p.d !== pts[i - 1].d);
      const looksCum = inc && /reading|cumul|meter|total/.test(nm(cols.units));
      if (inc && !looksCum) notes.push('The values rise every day. If these are meter readings rather than daily units, set Type to cumulative.');
      if (!type) type = looksCum ? 'cumulative' : 'daily';
      if (type === 'cumulative') {
        for (let i = 1; i < pts.length; i++) { const gap = diffDays(pts[i - 1].d, pts[i].d), u = pts[i].u - pts[i - 1].u; if (gap < 1 || u < 0) continue; for (let k = 1; k <= gap; k++) add(addDays(pts[i - 1].d, k), u / gap); }
        notes.push('Meter readings were differenced to get units per day.');
      } else pts.forEach(p => add(p.d, p.u));
    }
    const days = Object.keys(daily).sort();
    if (!days.length) throw new Error('Could not turn the bill into daily units.');
    let rate = null;
    if (cols.amount) { const u = rows.reduce((s, r) => s + (toNum(r[cols.units]) || 0), 0), a = rows.reduce((s, r) => s + (toNum(r[cols.amount]) || 0), 0); if (u > 0 && a > 0 && type !== 'cumulative') rate = a / u; }
    return { daily, days, cols, type, notes, rate, total: days.reduce((s, d) => s + daily[d], 0) };
  }

  /* ---------- analysis ---------- */
  const dayOf = ts => new Date(ts * 1000).toISOString().slice(0, 10);
  function analyze(res, bill, o) {
    const wm = res.summary.windowMin, wins = res.wins;
    const occOf = w => ((o.useLabel && w.label) ? w.label : w.pred) === 'OCCUPIED';
    const byDay = new Map();                                                 // day -> room -> {n, occ, idle}
    wins.forEach(w => {
      const d = dayOf(w.start); let rm = byDay.get(d); if (!rm) byDay.set(d, rm = new Map());
      let x = rm.get(w.room); if (!x) rm.set(w.room, x = { n: 0, occ: 0, idle: 0 });
      x.n++; if (occOf(w)) x.occ++; else if (w.hvac) x.idle++;
    });
    const roomSet = new Set(wins.map(w => w.room)), rooms = [...roomSet].sort();
    const N = o.roomsTotal > 0 ? o.roomsTotal : rooms.length;
    const minWin = Math.max(1, Math.round(o.minHours * 60 / wm));
    const rm = new Map(rooms.map(r => [r, { room: r, floor: window.locateRoom(r).floor, flaggedDays: 0, fullUnits: 0, idleUnits: 0, daysSeen: 0, cells: {} }]));
    const days = [], wifiDays = [...byDay.keys()].sort();
    let alwaysOcc = 0;
    wifiDays.forEach(d => {
      const U = bill.daily[d]; if (U == null) return;
      const share = U / N, obs = byDay.get(d);
      let flagged = 0, fullU = 0, idleU = 0, occSum = 0, nSum = 0, seen = 0;
      obs.forEach((x, room) => {
        const r = rm.get(room); r.daysSeen++; occSum += x.occ; nSum += x.n;
        if (x.n < minWin) { r.cells[d] = 0; return; }
        seen++;
        if (x.occ === 0 && x.idle === x.n) { flagged++; fullU += share; r.flaggedDays++; r.fullUnits += share; r.cells[d] = 3; }
        else {
          const u = share * x.idle / x.n; idleU += u; r.idleUnits += u; r.cells[d] = x.occ ? 1 : 2;
          if (x.occ === x.n) alwaysOcc++;
        }
      });
      days.push({ date: d, units: U, share, rooms: obs.size, seen, flagged, full: fullU, idle: idleU, waste: fullU + idleU, occFrac: nSum ? occSum / nSum : 0 });
    });
    if (!days.length) {
      const a = wifiDays.length ? `${wifiDays[0]} to ${wifiDays[wifiDays.length - 1]}` : 'none', b = bill.days[0] + ' to ' + bill.days[bill.days.length - 1];
      throw new Error(`The Wi-Fi data (${a}) and the bill (${b}) share no dates, so there is nothing to map.`);
    }
    const sum = (a, k) => a.reduce((s, x) => s + x[k], 0), rate = o.tariff;
    const full = sum(days, 'full'), idle = sum(days, 'idle'), billU = sum(days, 'units');
    const baseline = Math.max(...days.map(d => d.share));
    // simple fit of daily units against how occupied the hostel was, to show how much of the load does not follow occupancy
    let reg = null;
    if (days.length >= 5) {
      const n = days.length, mx = sum(days, 'occFrac') / n, my = billU / n;
      let sxx = 0, sxy = 0, syy = 0; days.forEach(d => { sxx += (d.occFrac - mx) ** 2; sxy += (d.occFrac - mx) * (d.units - my); syy += (d.units - my) ** 2; });
      if (sxx > 1e-9) { const b = sxy / sxx, a = my - b * mx; reg = { a, b, r2: syy ? (sxy * sxy) / (sxx * syy) : 0, pts: days.map(d => [d.occFrac, d.units]) }; }
    }
    const roomList = [...rm.values()].map(r => Object.assign(r, { units: r.fullUnits + r.idleUnits, rupees: (r.fullUnits + r.idleUnits) * rate })).sort((a, b) => b.units - a.units);
    const floors = {}; roomList.forEach(r => { floors[r.floor] = (floors[r.floor] || 0) + r.units; });
    return {
      hostel: o.hostel, wm, N, rooms: rooms.length, rate, baseline, alwaysOcc, reg, days, roomList, floors,
      cols: { from: days[0].date, to: days[days.length - 1].date },
      t: { billAll: bill.total, billU, full, idle, waste: full + idle, rupees: (full + idle) * rate, fullRupees: full * rate, pct: billU ? 100 * (full + idle) / billU : 0,
        flaggedRoomDays: sum(days, 'flagged'), flaggedRooms: roomList.filter(r => r.flaggedDays).length, co2: (full + idle) * C.CO2_KG, nDays: days.length, wifiDays: wifiDays.length, billDays: bill.days.length },
    };
  }

  /* ---------- charts (inline SVG, colours come from the app theme) ---------- */
  const nf = (n, d) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d });
  const short = n => (Math.abs(n) >= 1e5 ? nf(n / 1e5, 1) + 'L' : Math.abs(n) >= 1e3 ? nf(n / 1e3, 1) + 'k' : nf(n, n < 10 ? 1 : 0));
  const md = d => d.slice(8, 10) + '/' + d.slice(5, 7);
  function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  const axisY = (W, H, pl, pt, pb, max, fmt) => [0, 1, 2, 3, 4].map(i => { const y = pt + (H - pt - pb) * (1 - i / 4); return `<line x1="${pl}" x2="${W - 6}" y1="${y}" y2="${y}" class="gl"/><text x="${pl - 6}" y="${y + 3.5}" text-anchor="end" class="tx">${fmt(max * i / 4)}</text>`; }).join('');

  const CW = () => Math.max(300, Math.min(640, ((root && root.clientWidth) || 676) - 36));
  function dailyChart(r, bill) {
    const W = CW(), H = 230, pl = 44, pt = 12, pb = 26, all = bill.days.filter(d => d >= r.cols.from && d <= r.cols.to);
    const by = Object.fromEntries(r.days.map(d => [d.date, d])), max = niceMax(Math.max(...all.map(d => bill.daily[d]))), bw = (W - pl - 6) / all.length;
    const bars = all.map((d, i) => {
      const u = bill.daily[d], x = pl + i * bw, h = (H - pt - pb) * u / max, y = H - pb - h, a = by[d], w = a ? (H - pt - pb) * a.waste / max : 0;
      return `<rect x="${x + bw * .12}" y="${y}" width="${Math.max(1, bw * .76)}" height="${h}" rx="1.5" class="${a ? 'b1' : 'b0'}"><title>${d}: ${nf(u, 1)} units${a ? `, ${nf(a.waste, 1)} wasted` : ' (no Wi-Fi data)'}</title></rect>${w > 0.5 ? `<rect x="${x + bw * .12}" y="${H - pb - w}" width="${Math.max(1, bw * .76)}" height="${w}" rx="1.5" class="b2"/>` : ''}`;
    }).join('');
    const step = Math.ceil(all.length / Math.max(3, Math.floor(W / 70))), lab = all.map((d, i) => (i % step === 0 ? `<text x="${pl + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" class="tx">${md(d)}</text>` : '')).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Units billed per day with the wasted part">${axisY(W, H, pl, pt, pb, max, short)}${bars}${lab}</svg>
      <div class="lgd"><span><i class="b1"></i>Units billed</span><span><i class="b2"></i>Wasted (empty room, AC on)</span><span><i class="b0"></i>Day without Wi-Fi data</span></div>`;
  }
  function cumChart(r) {
    const W = CW(), H = 200, pl = 44, pt = 12, pb = 26; let c = 0; const pts = r.days.map(d => (c += d.waste * r.rate)), max = niceMax(c || 1), n = r.days.length;
    const X = i => pl + (n < 2 ? 0 : (W - pl - 10) * i / (n - 1)), Y = v => H - pb - (H - pt - pb) * v / max;
    const line = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const step = Math.ceil(n / Math.max(3, Math.floor(W / 70))), lab = r.days.map((d, i) => (i % step === 0 ? `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" class="tx">${md(d.date)}</text>` : '')).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Cumulative rupees wasted">${axisY(W, H, pl, pt, pb, max, v => '₹' + short(v))}<path d="${line}L${X(n - 1)},${Y(0)}L${X(0)},${Y(0)}Z" class="ar"/><path d="${line}" class="ln"/>${lab}</svg>`;
  }
  function hbars(items, fmt) {
    const max = Math.max(...items.map(i => i.v), 1e-9);
    return `<div class="hb">${items.map(i => `<div class="hr"><span class="hl">${esc(i.l)}</span><div class="ht"><i style="width:${Math.max(1.5, 100 * i.v / max)}%"></i></div><b>${fmt(i.v)}</b></div>`).join('')}</div>`;
  }
  function heat(r) {
    const rooms = r.roomList.slice(0, 40), days = r.days.map(d => d.date), cw = Math.min(14, Math.max(4, 560 / days.length)), ch = 11, pl = 54, W = pl + days.length * cw + 4, H = rooms.length * ch + 22;
    const cells = rooms.map((rm, y) => days.map((d, x) => { const c = rm.cells[d]; return c == null ? '' : `<rect x="${pl + x * cw}" y="${y * ch + 14}" width="${cw - 1}" height="${ch - 1}" rx="2" class="hc${c}"><title>${rm.room} · ${d}: ${['not enough data', 'occupied', 'empty, AC off', 'EMPTY ALL DAY, AC ON'][c]}</title></rect>`; }).join('')).join('');
    const names = rooms.map((rm, y) => `<text x="${pl - 5}" y="${y * ch + 22.5}" text-anchor="end" class="tx sm">${esc(rm.room)}</text>`).join('');
    const step = Math.ceil(days.length / 8), lab = days.map((d, x) => (x % step === 0 ? `<text x="${pl + x * cw}" y="9" class="tx sm">${md(d)}</text>` : '')).join('');
    return `<div class="hscroll"><svg viewBox="0 0 ${W} ${H}" style="width:${W}px;max-width:none" class="chart-svg" role="img" aria-label="Room by day occupancy map">${lab}${names}${cells}</svg></div>
      <div class="lgd"><span><i class="hc1"></i>Occupied</span><span><i class="hc2"></i>Empty, AC off</span><span><i class="hc3"></i>Empty all day, AC on</span><span><i class="hc0"></i>Not enough data</span></div>${r.roomList.length > 40 ? `<p class="note">Showing the 40 rooms with the most waste of ${r.roomList.length}.</p>` : ''}`;
  }
  function scatter(r) {
    const g = r.reg, W = CW(), H = 220, pl = 44, pt = 10, pb = 28, xs = g.pts.map(p => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs) || 1, ys = g.pts.map(p => p[1]);
    const ymax = niceMax(Math.max(...ys)), ymin = Math.min(...ys) * .85, X = v => pl + (W - pl - 12) * (x1 === x0 ? .5 : (v - x0) / (x1 - x0)), Y = v => H - pb - (H - pt - pb) * (v - ymin) / (ymax - ymin);
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Daily units against occupancy">${[0, 1, 2, 3].map(i => { const v = ymin + (ymax - ymin) * i / 3, y = Y(v); return `<line x1="${pl}" x2="${W - 8}" y1="${y}" y2="${y}" class="gl"/><text x="${pl - 6}" y="${y + 3.5}" text-anchor="end" class="tx">${short(v)}</text>`; }).join('')}
      ${g.pts.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.6" class="dot"/>`).join('')}<line x1="${X(x0)}" y1="${Y(g.a + g.b * x0)}" x2="${X(x1)}" y2="${Y(g.a + g.b * x1)}" class="ln2"/>
      <text x="${(pl + W) / 2}" y="${H - 6}" text-anchor="middle" class="tx">share of room-windows occupied that day →</text></svg>`;
  }

  /* ---------- rendering ---------- */
  const opts = () => { const s = S.get().settings; return { tariff: +s.tariff || C.RATE_INR, roomsTotal: +s.roomsTotal || 0, minHours: +s.minHours || 6, useLabel: !!s.useLabel, hostel: s.hostel }; };
  const wifiOpts = () => { const s = S.get().settings; return { windowMin: s.windowMin, smooth: s.smooth, assumeHvac: s.assumeHvac, minStreak: s.minStreak, hvacKw: C.HVAC_KW }; };

  function controls() {
    const s = S.get().settings;
    return `<div class="card glass"><h3>${I('building-2', 19)}Hostel &amp; rates</h3>
      <p class="d">Pick the hostel the data comes from and the price of one unit. Changes recalculate straight away.</p>
      <label class="fl" for="en-h">Hostel</label><select class="field" id="en-h"><option value="">Select a hostel</option>${['Boys', 'Girls'].map(w => `<optgroup label="${w} hostels">${C.HOSTELS.filter(h => h.wing === w).map(h => `<option value="${esc(h.name)}" ${s.hostel === h.name ? 'selected' : ''}>${esc(h.name)}${h.alias ? ' (' + esc(h.alias) + ')' : ''}</option>`).join('')}</optgroup>`).join('')}</select>
      <div class="en2"><div><label class="fl" for="en-t">Price per unit (₹)</label><input class="field" id="en-t" type="number" min="0" step="0.1" value="${s.tariff}"></div>
      <div><label class="fl" for="en-n">Rooms in hostel</label><input class="field" id="en-n" type="number" min="0" step="1" value="${s.roomsTotal || ''}" placeholder="auto"></div>
      <div><label class="fl" for="en-m">Min. hours of data / day</label><input class="field" id="en-m" type="number" min="1" max="24" step="1" value="${s.minHours}"></div></div>
      <div class="srow" style="margin-top:8px"><span>Use ground truth where the file has it<small>Otherwise the model's prediction decides occupied or empty</small></span><button class="sw ${s.useLabel ? 'on' : ''}" id="en-l" role="switch" aria-checked="${!!s.useLabel}" aria-label="Use ground truth"></button></div></div>`;
  }
  function dropCard(id, icon, title, sub, name, extra) {
    return `<div class="card glass"><h3>${I(icon, 19)}${title}</h3><p class="d">${sub}</p>
      <label class="drop" id="dr-${id}" for="f-${id}">${I('upload', 24)}<span>${name ? esc(name) : 'Drop a file or tap to browse'}</span><small>.xlsx · .xls · .csv — read on this device, nothing is uploaded</small></label>
      <input type="file" id="f-${id}" accept=".xlsx,.xls,.csv,text/csv" class="hide">${extra || ''}</div>`;
  }
  function billInfo() {
    if (!st.bill) return '';
    const b = st.bill.parsed, t = st.bill.table, heads = t.heads, sel = (k, v, none) => `<select class="field" data-pk="${k}">${none ? '<option value="">none</option>' : ''}${heads.map(h => `<option ${h === v ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`;
    return `<div class="note" style="margin-top:12px"><b>${b.days.length} days</b> read (${b.days[0]} to ${b.days[b.days.length - 1]}), ${nf(b.total)} units in total · bill type: <b>${b.type}</b>${b.rate ? ` · bill rate ₹${nf(b.rate, 2)}/unit` : ''}</div>
      ${t.meta.length ? `<details class="dt"><summary>Bill details found above the table</summary><p class="note">${t.meta.map(esc).join('<br>')}</p></details>` : ''}
      <details class="dt"><summary>Columns used</summary><div class="en2"><div><label class="fl">${b.cols.from ? 'From date' : 'Date'}</label>${sel(b.cols.from ? 'from' : 'date', b.cols.from || b.cols.date)}</div>${b.cols.to ? `<div><label class="fl">To date</label>${sel('to', b.cols.to)}</div>` : ''}
      <div><label class="fl">Units</label>${sel('units', b.cols.units)}</div><div><label class="fl">Type</label><select class="field" data-pk="type">${['daily', 'cumulative', 'period'].map(x => `<option ${x === b.type ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      ${b.notes.map(n => `<p class="note">${esc(n)}</p>`).join('')}</details>`;
  }

  function kpi(cls, icon, v, label, sub) { return `<div class="kp ${cls}"><div class="kh">${I(icon, 15)}<span>${label}</span></div><b>${v}</b><small>${sub}</small></div>`; }
  function results() {
    const r = st.res; if (!r) return '';
    const t = r.t, rm = r.roomList.filter(x => x.units > 0).slice(0, 10), fl = Object.entries(r.floors).filter(e => e[1] > 0).map(([l, v]) => ({ l, v }));
    return `<div class="rhd"><h2 class="h2 sm">${I('indian-rupee', 20)}Savings report</h2><span class="tag occ">${esc(r.hostel || 'Hostel not selected')} · ${md(r.cols.from)} to ${md(r.cols.to)}</span></div>
      <div class="kpis">${kpi('g', 'indian-rupee', '₹' + nf(t.rupees), 'Could have been saved', `${nf(t.pct, 1)}% of the units billed on these days`)}
        ${kpi('r', 'zap', nf(t.waste, 1), 'Units wasted', `${nf(t.full, 1)} whole-day + ${nf(t.idle, 1)} idle-hours`)}
        ${kpi('a', 'door-open', t.flaggedRooms, 'Rooms flagged', `${t.flaggedRoomDays} room-days empty with AC on`)}
        ${kpi('t', 'calendar-days', t.nDays, 'Days mapped', `${t.billDays} in the bill · ${t.wifiDays} with Wi-Fi data`)}
        ${kpi('t', 'leaf', nf(t.co2), 'kg CO₂ avoidable', `at ${C.CO2_KG} kg per unit`)}
        ${kpi('t', 'gauge', nf(r.baseline, 2), 'Max units / room / day', `bill ÷ ${r.N} rooms, busiest day`)}</div>
      <div class="rgrid"><div class="card glass full"><h3>${I('chart-column', 19)}Units per day</h3><p class="d">Each bar is what the hostel was billed that day; the red part is the electricity spent on empty rooms with the AC on.</p>${dailyChart(r, st.bill.parsed)}</div>
      <div class="card glass"><h3>${I('trending-up', 19)}Rupees saved if switched off</h3><p class="d">Running total at ₹${nf(r.rate, 2)} per unit.</p>${cumChart(r)}</div>
      ${rm.length ? `<div class="card glass"><h3>${I('triangle-alert', 19)}Rooms wasting the most</h3><p class="d">Units wasted over the whole period.</p>${hbars(rm.map(x => ({ l: x.room, v: x.units })), v => nf(v, 1) + ' u · ₹' + nf(v * r.rate))}</div>` : ''}
      ${fl.length ? `<div class="card glass"><h3>${I('layers', 19)}Waste by floor</h3>${hbars(fl, v => nf(v, 1) + ' u · ₹' + nf(v * r.rate))}</div>` : ''}
      <div class="card glass full"><h3>${I('calendar-days', 19)}When each room was occupied</h3><p class="d">One row per room, one column per day with both Wi-Fi data and a bill.</p>${heat(r)}</div>
      ${r.reg ? `<div class="card glass"><h3>${I('activity', 19)}Does the bill follow occupancy?</h3><p class="d">Daily units against how occupied the hostel was: <b>units ≈ ${nf(r.reg.a)} + ${nf(r.reg.b)} × occupancy</b> (R² ${nf(r.reg.r2, 2)}). ${r.reg.r2 < 0.3 ? 'The bill barely moves with occupancy on these days, so treat the per-room figures as estimates.' : 'The bill does track occupancy, so the unit-per-room split is a reasonable approximation.'}</p>${scatter(r)}</div>` : ''}
      <div class="card glass full"><h3>${I('clipboard-list', 19)}How this was worked out</h3>
        <p class="note" style="margin-top:0">1. For each day in both files, <b>units billed ÷ ${r.N} rooms</b> is what one room is assumed to draw that day. The highest of those, <b>${nf(r.baseline, 2)} units</b>, is the most a room used all day can draw${r.alwaysOcc ? ` (${nf(r.alwaysOcc)} room-days were occupied the whole time)` : ''}.<br>
        ${S.get().settings.roomsTotal ? '' : `<span style="color:var(--amber)"><b>Rooms in hostel</b> is on auto, so ${r.N} is only the rooms seen in the Wi-Fi file. Enter the hostel's real room count for a true per-room share.</span><br>`}2. A room with enough data (at least ${S.get().settings.minHours} h) that was <b>never occupied and had its AC on</b> all day is flagged and charged that day's share.<br>
        3. On days a room was used, the fraction of its windows spent empty with the AC on is charged as idle-hours waste.<br>
        4. Units × ₹${nf(r.rate, 2)} gives the rupees. The AC is assumed on whenever the file has no HVAC column. Day totals come from the whole hostel, so per-room figures are estimates, not meter readings.</p>
        <div class="btnrow"><button class="btn" id="en-x">${I('download', 15)}Export room-day CSV</button></div></div></div>`;
  }

  function page() {
    const hint = st.err ? `<div class="err">${esc(st.err)}</div>` : st.busy ? `<p class="note">${esc(st.busy)}</p>` : '';
    return `<div class="intro glass"><b>${I('indian-rupee', 18)}Electricity savings</b><span>Upload the hostel's Wi-Fi occupancy data and its electricity bill. Twinergy works out which rooms were empty with the AC on, and the units and rupees that were wasted.</span></div>
      ${controls()}
      ${dropCard('wifi', 'wifi', '1 · Wi-Fi occupancy data', 'The same file the Wi-Fi tab reads (Timestamp, Room, RSSI…).', st.wifi ? `${st.wifiName} · ${st.wifi.summary.rooms} rooms · ${st.wifi.summary.windows.toLocaleString()} windows` : '')}
      ${dropCard('bill', 'file-spreadsheet', '2 · Electricity bill', 'Daily units, meter readings or monthly bills, for the same dates (e.g. April and May).', st.bill ? `${st.billName} · ${st.bill.parsed.days.length} days` : '', billInfo())}
      ${hint}<div id="en-out">${results()}</div>`;
  }

  /* ---------- flow ---------- */
  const toast = m => window.App && window.App.toast(m);
  function recompute() {
    st.err = '';
    if (st.wifi && st.bill) {
      try {
        st.res = analyze(st.wifi, st.bill.parsed, opts());
        const r = st.res, t = r.t;
        S.setSavings({ hostel: r.hostel || '', from: r.cols.from, to: r.cols.to, units: t.billU, waste: t.waste, full: t.full, idle: t.idle, rupees: t.rupees, pct: t.pct, rooms: r.rooms, flaggedRooms: t.flaggedRooms, co2: t.co2, rate: r.rate,
          top: r.roomList.filter(x => x.units > 0).slice(0, 5).map(x => ({ room: x.room, units: x.units, rupees: x.rupees })) });
      } catch (e) { st.res = null; st.err = e.message; }
    } else st.res = null;
  }
  function draw() { if (!root) return; const y = scroller.scrollTop; root.innerHTML = page(); bind(); scroller.scrollTop = y; }
  async function loadWifi(file) {
    if (!file) return; st.busy = 'Reading ' + file.name + '…'; st.err = ''; draw();
    try {
      const buffer = await file.arrayBuffer(), { rows } = await window.Compute.call('parse', { buffer, name: file.name });
      if (!rows.length) throw new Error('The first sheet has no rows.');
      st.busy = 'Scoring occupancy…'; draw();
      const { res } = await window.Compute.call('run', { rows, options: wifiOpts(), model: S.getModel() });
      st.wifi = res; st.wifiName = file.name; st.busy = ''; recompute();
    } catch (e) { st.busy = ''; st.err = 'Could not read the Wi-Fi file: ' + e.message; }
    draw();
  }
  async function loadBill(file) {
    if (!file) return; st.busy = 'Reading ' + file.name + '…'; st.err = ''; draw();
    try {
      const buffer = await file.arrayBuffer(), { sheets } = await window.Compute.call('aoa', { buffer, name: file.name });
      const table = tableFromSheets(sheets); st.pick = {};
      st.bill = { table, parsed: readBill(table, st.pick) }; st.billName = file.name; st.busy = ''; recompute();
    } catch (e) { st.busy = ''; st.bill = null; st.res = null; st.err = 'Could not read the bill: ' + e.message; }
    draw();
  }
  function repick(k, v) {
    st.pick = Object.assign({}, st.pick, { [k]: v });
    try { st.bill.parsed = readBill(st.bill.table, st.pick); recompute(); } catch (e) { st.err = e.message; }
    draw();
  }
  function exportCsv() {
    const r = st.res; if (!r) return;
    const L = [['Room', 'Floor', 'Date', 'State', 'Units_share_that_day', 'Wasted_units', 'Wasted_rupees']];
    const st4 = ['not enough data', 'occupied', 'empty, AC off', 'empty all day, AC on'], by = Object.fromEntries(r.days.map(d => [d.date, d]));
    r.roomList.forEach(x => Object.keys(x.cells).sort().forEach(d => { const c = x.cells[d], u = c === 3 ? by[d].share : 0; L.push([x.room, x.floor, d, st4[c], by[d].share.toFixed(3), u.toFixed(3), (u * r.rate).toFixed(2)]); }));
    const csv = L.map(row => row.join(',')).join('\n'), a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'hostel_savings_by_room_day.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function setS(k, v) { S.set({ settings: Object.assign({}, S.get().settings, { [k]: v }) }, 'settings'); recompute(); const o = root && root.querySelector('#en-out'); if (o) o.innerHTML = results(); const e = root && root.querySelector('.err'); if (e && !st.err) e.remove(); }
  function bind() {
    const $ = s => root.querySelector(s);
    const drop = (id, fn) => { const d = $('#dr-' + id); $('#f-' + id).onchange = e => { fn(e.target.files[0]); e.target.value = ''; };
      ['dragenter', 'dragover'].forEach(n => d.addEventListener(n, e => { e.preventDefault(); d.classList.add('over'); })); ['dragleave', 'drop'].forEach(n => d.addEventListener(n, e => { e.preventDefault(); d.classList.remove('over'); })); d.addEventListener('drop', e => fn(e.dataTransfer.files[0])); };
    drop('wifi', loadWifi); drop('bill', loadBill);
    $('#en-h').onchange = e => { S.set({ settings: Object.assign({}, S.get().settings, { hostel: e.target.value }) }, 'settings'); recompute(); draw(); };
    $('#en-t').oninput = e => setS('tariff', Math.max(0, +e.target.value || 0));
    $('#en-n').oninput = e => setS('roomsTotal', Math.max(0, +e.target.value || 0));
    $('#en-m').oninput = e => setS('minHours', Math.min(24, Math.max(1, +e.target.value || 6)));
    $('#en-l').onclick = e => { const on = !e.currentTarget.classList.contains('on'); e.currentTarget.classList.toggle('on', on); setS('useLabel', on); };
    root.querySelectorAll('[data-pk]').forEach(el => { el.onchange = () => repick(el.dataset.pk, el.value); });
    const x = $('#en-x'); if (x) x.onclick = exportCsv;
  }
  function mount(el) { scroller = el; el.innerHTML = '<div class="enw"></div>'; root = el.firstChild; draw(); }
  function unmount() { root = scroller = null; }
  return { mount, unmount, analyze, readBill, tableFromSheets, toISO, st };
})();
