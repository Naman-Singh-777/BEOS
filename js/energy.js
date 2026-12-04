/* "Savings" tab: maps a hostel's electricity bill onto its Wi-Fi occupancy results and shows the units and rupees wasted.
 * Hostel A only. Units billed on a day / rooms in the hostel = one room's share; the sampled rooms are scaled up to every room. */
window.Energy = (function () {
  const S = window.Store, C = window.CFG, I = window.icon, V = window.V;
  const esc = V.esc;
  const st = { rem: null, remEmail: '', remBusy: false, blk: null, blkName: '', off: null, cap: null, wifi: null, wifiName: '', bill: null, billName: '', pick: {}, res: null, busy: '', err: '', paste: '', pasteOpen: false, day: '', mapFloor: 1, pub: { busy: false, msg: '', err: '' } };
  let root = null, scroller = null;

  /* ---------- value parsing ---------- */
  const pad = n => String(n).padStart(2, '0');
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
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
    if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[-\s/.,]+([A-Za-z]{3,9})\.?[-\s/.,]+(\d{2,4})/)) && MON.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
    if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/)) && MON.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return iso(+m[3], MON.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
    if ((m = s.match(/^([A-Za-z]{3,9})\.?[-\s/,]+(\d{4})$/)) && MON.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return iso(+m[2], MON.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, 1);   // "May 2026"
    const t = Date.parse(s);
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
    let h = 0; const maxF = Math.max(...a.slice(0, 40).map(filled));          // the header is as wide as the table, unlike the notes above it
    for (let i = 0; i < Math.min(a.length - 1, 40); i++) {
      const r = a[i], nx = a[i + 1];
      if (filled(r) >= Math.max(2, maxF * 0.7) && r.filter(c => typeof c === 'string' && c.trim()).length >= Math.max(2, filled(r) * 0.6) && filled(nx) >= 2) { h = i; break; }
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
    cols.amount = pick.amount === '' ? null : pick.amount || [...find(/total|payable|net|billamount/), ...find(/amount|cost|charge|rupee|rs$|inr/)].find(h => !used.includes(h) && h !== cols.units && numCol(h) >= 0.6);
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
    // monthly bills (billing periods or readings about a month apart) are reported per month, daily ones per day
    let gaps = [];
    if (type === 'period') gaps = rows.map(r => { const a = toISO(r[cols.from], true), b = toISO(r[cols.to], true); return a && b && b >= a ? diffDays(a, b) + 1 : null; }).filter(Boolean);
    else { const ds = [...new Set(rows.map(r => toISO(r[cols.date], true)).filter(Boolean))].sort(); gaps = ds.slice(1).map((d, i) => diffDays(ds[i], d)); }
    gaps.sort((a, b) => a - b); const gran = gaps.length && gaps[Math.floor(gaps.length / 2)] >= 25 ? 'month' : 'day';
    if (gran === 'month' && type === 'daily') {                              // one value per month: spread it over that month's days
      Object.keys(daily).forEach(k => delete daily[k]);
      rows.forEach(r => { const d = toISO(r[cols.date], true), u = toNum(r[cols.units]); if (!d || u == null) return; const y = +d.slice(0, 4), mo = +d.slice(5, 7), n = new Date(Date.UTC(y, mo, 0)).getUTCDate(); for (let i = 1; i <= n; i++) add(`${y}-${pad(mo)}-${pad(i)}`, u / n); });
      notes.push('Each monthly value is spread evenly over the days of its month.'); days.length = 0; Object.keys(daily).sort().forEach(k => days.push(k));
    }
    return { daily, days, cols, type, notes, rate, gran, total: days.reduce((s, d) => s + daily[d], 0) };
  }

  /* ---------- text and PDF bills ---------- */
  /** Typed or pasted lines such as "1-May-2026<TAB>4260" become a small table (date, units, optional amount). */
  function tableFromText(txt) {
    const rows = [];
    String(txt).split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => {
      let p = l.split(/\t+|\s*;\s*|\s*\|\s*/).map(x => x.trim()).filter(Boolean);
      if (p.length === 1) p = /\s/.test(l) ? l.split(/\s+/) : l.split(',').map(x => x.trim());
      let d = toISO(p[0], false), k = 1;
      if (!d && p.length > 2) { d = toISO(p.slice(0, 3).join(' '), false); k = 3; }
      const nums = p.slice(k).map(toNum).filter(n => n != null);
      if (d && nums.length) rows.push({ Date: d, Units: nums[0], Amount: nums.length > 1 ? nums[1] : '' });
    });
    if (!rows.length) throw new Error('No lines with a date followed by a number. Use one day per line, like 1-May-2026 4260.');
    const heads = ['Date', 'Units'].concat(rows.some(r => r.Amount !== '') ? ['Amount'] : []);
    return { rows: rows.map(r => Object.fromEntries(heads.map(h => [h, r[h]]))), heads, meta: [], sheet: 'typed', sheets: 1 };
  }
  const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load the PDF reader.')); document.head.appendChild(s); });
  /** Read a text PDF bill with pdf.js (loaded only when a PDF is chosen): lines rebuilt from positions, cells split on the gaps. */
  async function pdfAoa(buffer) {
    if (!window.pdfjsLib) await loadScript('vendor/pdfjs/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise, aoa = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const items = (await (await doc.getPage(p)).getTextContent()).items.filter(i => i.str.trim()), lines = [];
      items.forEach(i => { const y = i.transform[5]; let l = lines.find(l => Math.abs(l.y - y) < 3); if (!l) lines.push(l = { y, c: [] }); l.c.push({ x: i.transform[4], t: i.str.trim() }); });
      lines.sort((a, b) => b.y - a.y).forEach(l => {
        let cells = l.c.sort((a, b) => a.x - b.x).map(c => c.t);
        if (cells.length === 1 && /\s/.test(cells[0])) { const m = cells[0].match(/^(\d{1,2}[-\s/][A-Za-z]{3,9}[-\s/]\d{2,4}|\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})\s+(.*)$/); cells = m ? [m[1]].concat(m[2].split(/\s+/)) : cells; }
        aoa.push(cells.map(c => (/^[₹]?\s*-?[\d,]+(\.\d+)?$/.test(c) ? toNum(c) : c)));
      });
    }
    if (!aoa.length) throw new Error('No text found in the PDF. Scanned bills need to be typed in or exported as CSV.');
    return [{ name: 'PDF', aoa }];
  }

  /* ---------- analysis ---------- */
  const PERIODS = ['Morning', 'Afternoon', 'Evening', 'Night'], PHRS = ['5 am – 11 am', '11 am – 5 pm', '5 pm – 11 pm', '11 pm – 5 am'];
  const dayOf = ts => new Date(ts * 1000).toISOString().slice(0, 10);
  const perOf = ts => { const d = new Date(ts * 1000); return Math.floor(((d.getUTCHours() + d.getUTCMinutes() / 60 + 19) % 24) / 6); };   // day parts start at 5 am
  const roomInfo = id => { const m = String(id).match(/(\d)(\d{2})$/); return m ? { floor: +m[1], idx: +m[2] } : { floor: 0, idx: 0 }; };
  const rng = (f, a, b) => `${f * 100 + a}–${f * 100 + b}`;
  const monLabel = k => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4);
  /** Maps the hostel's bill onto blocks of electrically connected rooms (8 per block, 58 rooms a floor => 7 blocks of 8 and one of 2).
   *  Only the sampled rooms have Wi-Fi data, so a block uses its own sampled rooms when it has any and the floor's sampled rooms otherwise.
   *  Per day: share = units billed / rooms; baseline B = highest share, the most a room used all day can draw (never above the rated max).
   *  People present for a fraction o of the day can explain about B x o units per room; whatever the share is above that is counted as waste. */
  function analyze(res, bill, o) {
    const wm = res.summary.windowMin, per = o.perFloor || 58, bs = o.blockSize || 8, nFl = o.floors || 8, N = o.N > 0 ? o.N : per * nFl;
    const pc = new Map();                                                  // day -> room -> [[occ, n] x 4 periods]
    res.wins.forEach(w => {
      const d = dayOf(w.start); let m = pc.get(d); if (!m) pc.set(d, m = new Map());
      let a = m.get(w.room); if (!a) m.set(w.room, a = [[0, 0], [0, 0], [0, 0], [0, 0]]);
      const c = a[perOf(w.start)]; c[1]++; if (w.pred === 'OCCUPIED') c[0]++;
    });
    const rooms = [...new Set(res.wins.map(w => w.room))].sort((a, b) => (roomInfo(a).floor - roomInfo(b).floor) || (roomInfo(a).idx - roomInfo(b).idx) || (a < b ? -1 : 1));
    const nBlk = Math.ceil(per / bs), blkSize = b => Math.min(bs, per - (b - 1) * bs), blkOf = idx => Math.min(nBlk, Math.max(1, Math.ceil(idx / bs)));
    // entries: a sampled block on its own, or all the unsampled blocks of a floor together
    const entries = [];
    for (let f = 1; f <= nFl; f++) {
      const fr = rooms.filter(r => roomInfo(r).floor === f); if (!fr.length) continue;
      const own = new Set(fr.map(r => blkOf(roomInfo(r).idx)));
      const plain = []; for (let b = 1; b <= nBlk; b++) if (!own.has(b)) plain.push(b);
      const mk = (blocks, src, isOwn) => ({ id: `F${f}-${blocks[0]}${blocks.length > 1 ? 'x' + blocks.length : ''}`, floor: f, blocks, src, own: isOwn, nBlocks: blocks.length, nRooms: blocks.reduce((s, b) => s + blkSize(b), 0), o: {}, w: {}, e: {} });
      if (plain.length) entries.push(mk(plain, fr, false));
      [...own].sort((a, b) => a - b).forEach(b => entries.push(mk([b], fr.filter(r => blkOf(roomInfo(r).idx) === b), true)));
    }
    entries.forEach(e => { const b0 = e.blocks[0], b1 = e.blocks[e.blocks.length - 1], consecutive = e.blocks.length === 1 || b1 - b0 === e.blocks.length - 1;
      const a = (b0 - 1) * bs + 1, z = Math.min(per, b1 * bs); e.rooms = consecutive ? rng(e.floor, a, z) : `${e.floor}01–${e.floor}${String(per).padStart(2, '0')}, except sampled blocks`; e.first = e.floor * 100 + a;
      e.label = e.own ? `Floor ${e.floor} · rooms ${e.rooms}` : `Floor ${e.floor} · rooms ${e.rooms} (${e.nBlocks} group${e.nBlocks > 1 ? 's' : ''})`; });
    const minWin = Math.max(1, Math.ceil(o.minMin / wm)), wifiDays = [...pc.keys()].sort();
    const days = wifiDays.filter(d => bill.daily[d] != null);
    if (!days.length) {
      const a = wifiDays.length ? `${wifiDays[0]} to ${wifiDays[wifiDays.length - 1]}` : 'none', b = bill.days[0] + ' to ' + bill.days[bill.days.length - 1];
      throw new Error(`The Wi-Fi data (${a}) and the bill (${b}) share no dates, so there is nothing to map.`);
    }
    const rated = o.ratedMax || Infinity, B = Math.min(rated, Math.max(...days.map(d => bill.daily[d] / N)));
    const dayRows = [], occTotals = { s: 0, n: 0 };
    days.forEach(d => {
      const U = bill.daily[d], share = U / N, m = pc.get(d); let waste = 0, os = 0, on = 0;
      entries.forEach(e => {
        const fr = [0, 0, 0, 0].map((_, p) => { let a = 0, n = 0; e.src.forEach(r => { const c = m.get(r); if (c) { a += c[p][0]; n += c[p][1]; } }); return [a, n]; });
        const have = fr.filter(x => x[1]), tot = have.reduce((s, x) => s + x[1], 0);
        if (!tot || tot < minWin) return;
        const occ = have.reduce((s, x) => s + x[0] / x[1], 0) / have.length, ex = Math.max(0, share - B * occ), w = e.nRooms * ex;
        e.o[d] = +occ.toFixed(3); e.w[d] = +w.toFixed(2); e.e[d] = +(ex / B).toFixed(3); waste += w; os += occ * e.nRooms; on += e.nRooms;
      });
      dayRows.push({ date: d, units: U, share, waste, occ: on ? os / on : 0 }); occTotals.s += os; occTotals.n += on;
    });
    const gran = bill.gran === 'month' ? 'month' : 'day', rate = o.rate, nDays = days.length;
    const key = d => (gran === 'month' ? d.slice(0, 7) : d), bmap = new Map();
    dayRows.forEach(d => { let b = bmap.get(key(d.date)); if (!b) bmap.set(key(d.date), b = { key: key(d.date), label: gran === 'month' ? monLabel(key(d.date)) : d.date, units: 0, waste: 0, occ: 0, days: 0 }); b.units += d.units; b.waste += d.waste; b.occ += d.occ; b.days++; });
    const buckets = [...bmap.values()].map(b => Object.assign(b, { occ: b.occ / b.days, rupees: b.waste * rate }));
    const sum = (a, k) => a.reduce((s, x) => s + x[k], 0), nB = buckets.length, avgDays = nDays / nB;
    const billU = sum(dayRows, 'units'), waste = sum(dayRows, 'waste');
    const top = dayRows.reduce((a, d) => (d.share > a.share ? d : a), dayRows[0]), worst = dayRows.reduce((a, d) => (d.waste > a.waste ? d : a), dayRows[0]);
    entries.forEach(e => { const ds = Object.keys(e.w); e.days = ds.length; e.waste = sum(ds.map(d => ({ v: e.w[d] })), 'v'); e.rupees = e.waste * rate; e.meanOcc = ds.length ? sum(ds.map(d => ({ v: e.o[d] })), 'v') / ds.length : 0; e.emptyH = 24 * (1 - e.meanOcc);
      e.flagDays = ds.filter(d => e.e[d] >= 0.05).length; e.flag = ds.length > 0 && e.flagDays / ds.length >= 0.25; });
    { const cand = entries.filter(e => e.flag), pr = e => e.waste / Math.max(1, e.nRooms), mw = cand.length ? cand.reduce((s, e) => s + pr(e), 0) / cand.length : 0; entries.forEach(e => { if (e.flag && pr(e) < 1.1 * mw) e.flag = false; }); } // keep only groups clearly above the typical waste
    const floors = []; for (let f = 1; f <= nFl; f++) { const es = entries.filter(e => e.floor === f); if (!es.length) { floors.push({ floor: f, none: true, waste: 0, rupees: 0, occ: 0 }); continue; }
      const w = sum(es, 'waste'), r = sum(es, 'nRooms'); floors.push({ floor: f, waste: w, rupees: w * rate, occ: es.reduce((s, e) => s + e.meanOcc * e.nRooms, 0) / r, used: billU * r / N, flagged: es.filter(e => e.flag).reduce((s, e) => s + e.nBlocks, 0) }); }
    const roomRows = rooms.map(r => { const i = roomInfo(r), p = {}; days.forEach(d => { const c = pc.get(d).get(r); if (c && c.reduce((s, x) => s + x[1], 0) >= minWin) p[d] = c.map(x => (x[1] ? Math.round(100 * x[0] / x[1]) : -1)); }); return { room: r, floor: i.floor, block: blkOf(i.idx), p }; });
    const ordered = dayRows.slice().sort((a, b) => a.occ - b.occ), q = Math.max(1, Math.floor(ordered.length / 4)), avg = (a, k) => sum(a, k) / a.length;
    return classify({
      v: 2, hostel: C.HOSTEL_A.name, gran, wm, N, perFloor: per, floorsN: nFl, blockSize: bs, blocksPerFloor: nBlk, totalBlocks: nBlk * nFl, sampled: rooms.length, rate,
      baseline: B * avgDays, baselineDay: B, topDay: top.date, rated: (o.ratedMax || 0) * avgDays, ratedDay: o.ratedMax || 0, avgDays, worstDay: worst.date,
      cols: { from: days[0], to: days[nDays - 1] }, days: dayRows, buckets, entries, floors, rooms: roomRows,
      link: { quiet: { occ: avg(ordered.slice(0, q), 'occ'), units: avg(ordered.slice(0, q), 'units') }, busy: { occ: avg(ordered.slice(-q), 'occ'), units: avg(ordered.slice(-q), 'units') } },
      t: { billU, waste, rupees: waste * rate, pct: billU ? 100 * waste / billU : 0, nDays, nBuckets: nB, billDays: bill.days.length, wifiDays: wifiDays.length, usedPer: billU / nB, wastePer: waste / nB, rupeesPer: waste * rate / nB,
        co2: waste * C.CO2_KG, occPct: occTotals.n ? 100 * occTotals.s / occTotals.n : 0, emptyH: occTotals.n ? 24 * (1 - occTotals.s / occTotals.n) : 0, flaggedBlocks: entries.filter(e => e.flag).reduce((s, e) => s + e.nBlocks, 0), peakUnits: top.units },
    });
  }

  /* ---------- behaviour labels ----------
   * They come from js/offenders.js, which reads the block-level bill. A block is flagged on a day when its units per room are more than
   * 1.2 times the median block's that day. The flags in the last 30 days give Normal (0 to 2), Watch (3 or 4) or Repeat offender (5 or more). */
  const CATS = {
    repeat: { name: 'Repeat offenders', one: 'Repeat offender', cls: 'r', icon: 'triangle-alert' },
    watch: { name: 'Watch', one: 'Watch', cls: 'a', icon: 'eye' },
    normal: { name: 'Normal', one: 'Normal', cls: 'g', icon: 'leaf' },
  };
  const RANK = { normal: 0, watch: 1, repeat: 2 }, blockKey = (f, b) => `F${f}-B${b}`;
  /** the detector's result without the duplicate list, so it stays small inside a saved result */
  const slim = o => ({ unit: o.unit, config: o.config, window: o.window, summary: o.summary, fault_dates: o.fault_dates, max_flagged_share: o.max_flagged_share, byUnit: o.byUnit });
  /** Put the labels onto the Wi-Fi groups. A group that holds several blocks takes the most serious label among them. */
  function classify(r) {
    const off = r.off, counts = off ? { repeat: off.summary['Repeat offender'], watch: off.summary.Watch, normal: off.summary.Normal } : { repeat: 0, watch: 0, normal: 0 };
    r.entries.forEach(e => {
      const rows = off ? e.blocks.map(b => off.byUnit[blockKey(e.floor, b)]).filter(Boolean) : [];
      if (!rows.length) { e.cat = null; e.offDays = 0; return; }
      e.cat = rows.reduce((a, x) => (RANK[x.key] > RANK[a] ? x.key : a), 'normal'); e.offDays = Math.max(...rows.map(x => x.flags_in_window));
    });
    r.cat = { counts, total: off ? off.summary.total : 0 };
    return r;
  }
  /** Why the block has its label, in plain words. */
  function catWhy(r, e) {
    const o = r.off, K = o.config, x = e.blocks.length === 1 ? o.byUnit[blockKey(e.floor, e.blocks[0])] : null;
    if (!x) return `The blocks in this group were flagged on up to ${e.offDays} of the last ${K.WINDOW_DAYS} days.`;
    const n = x.flags_in_window, dates = x.flagged_dates.map(md).join(', ');
    return `Used more than ${K.RATIO_THRESHOLD} times the median block's units per room on ${n} of the last ${K.WINDOW_DAYS} days${n ? ' (' + dates + ')' : ''}.${x.consecutive_flag_streak ? ` That includes ${x.longest_streak} days in a row.` : ''}`;
  }
  /** Room by room inside one sampled block: who was in, who was not, and how the block's bill splits between the two.
   *  Each room carries an equal share of the bill. The block's wasted units on a day are handed to its sampled rooms in proportion to how empty each was. */
  function roomBreakdown(r, e) {
    if (!e.own || e.blocks.length !== 1) return null;
    const rs = r.rooms.filter(x => x.floor === e.floor && x.block === e.blocks[0]), share = new Map(r.days.map(d => [d.date, d.share]));
    const acc = new Map(rs.map(x => [x.room, { room: x.room, n: 0, occ: 0, emptyDays: 0, billed: 0, waste: 0 }]));
    Object.keys(e.w).forEach(d => {
      const live = rs.map(x => { const p = x.p[d], v = p ? p.filter(a => a >= 0) : []; return v.length ? { x, o: v.reduce((s, a) => s + a, 0) / v.length / 100 } : null; }).filter(Boolean);
      if (!live.length) return;
      const wts = live.map(l => 1 - l.o + 0.001), tw = wts.reduce((s, v) => s + v, 0), pool = e.w[d] * live.length / e.nRooms;
      live.forEach((l, i) => { const a = acc.get(l.x.room); a.n++; a.occ += l.o; if (l.o < 0.1) a.emptyDays++; a.billed += share.get(d) || 0; a.waste += pool * wts[i] / tw; });
    });
    return [...acc.values()].filter(a => a.n).map(a => Object.assign(a, { occH: 24 * a.occ / a.n, emptyH: 24 * (1 - a.occ / a.n), waste: Math.min(a.waste, a.billed), flag: a.emptyDays / a.n >= 0.5 }))
      .map(a => Object.assign(a, { used: a.billed - a.waste, rupees: a.waste * r.rate })).sort((a, b) => b.waste - a.waste);
  }

  /* ---------- charts (inline SVG, colours come from the app theme) ---------- */
  const nf = (n, d) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d });
  const short = n => (Math.abs(n) >= 1e5 ? nf(n / 1e5, 1) + 'L' : Math.abs(n) >= 1e3 ? nf(n / 1e3, 1) + 'k' : nf(n, n < 10 ? 1 : 0));
  const md = d => d.slice(8, 10) + '/' + d.slice(5, 7), unit = r => (r.gran === 'month' ? 'month' : 'day'), Unit = r => (r.gran === 'month' ? 'Month' : 'Day');
  function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  const axisY = (W, H, pl, pt, pb, max, fmt) => [0, 1, 2, 3, 4].map(i => { const y = pt + (H - pt - pb) * (1 - i / 4); return `<line x1="${pl}" x2="${W - 6}" y1="${y}" y2="${y}" class="gl"/><text x="${pl - 6}" y="${y + 3.5}" text-anchor="end" class="tx">${fmt(max * i / 4)}</text>`; }).join('');
  const CW = () => Math.max(300, Math.min(640, ((root && root.clientWidth) || 676) - 36));
  const blab = (r, b) => (r.gran === 'month' ? b.label.slice(0, 3) : md(b.key));
  /** bars per day (or month); with `two` the wasted part is drawn on top of the used part */
  function bars(r, two) {
    const W = CW(), H = 230, pl = 46, pt = 12, pb = 26, bk = r.buckets, max = niceMax(Math.max(...bk.map(b => (two ? b.units : b.rupees)))), bw = (W - pl - 6) / bk.length;
    const body = bk.map((b, i) => {
      const x = pl + i * bw, v = two ? b.units : b.rupees, h = (H - pt - pb) * v / max, w = two ? (H - pt - pb) * b.waste / max : 0, bx = x + bw * .12, ww = Math.max(1, bw * .76);
      const tip = `${r.gran === 'month' ? b.label : b.key}: ${nf(b.units)} units used, about ${nf(b.waste)} wasted (₹${nf(b.rupees)})`;
      return two ? `<rect x="${bx}" y="${H - pb - h}" width="${ww}" height="${h}" rx="1.5" class="b1"><title>${tip}</title></rect>${w > .5 ? `<rect x="${bx}" y="${H - pb - w}" width="${ww}" height="${w}" rx="1.5" class="b2"><title>${tip}</title></rect>` : ''}`
        : `<rect x="${bx}" y="${H - pb - h}" width="${ww}" height="${Math.max(0, h)}" rx="1.5" class="b3"><title>${tip}</title></rect>`;
    }).join('');
    const step = Math.ceil(bk.length / Math.max(3, Math.floor(W / 70))), lab = bk.map((b, i) => (i % step === 0 ? `<text x="${pl + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" class="tx">${blab(r, b)}</text>` : '')).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="${two ? 'Units used and wasted' : 'Rupees saved'} per ${unit(r)}">${axisY(W, H, pl, pt, pb, max, two ? short : v => '₹' + short(v))}${body}${lab}</svg>`;
  }
  function hbars(items, fmt, mx, wide) {
    const max = mx || Math.max(...items.map(i => i.v), 1e-9);
    return `<div class="hb${wide ? ' wide' : ''}">${items.map(i => `<div class="hr"><span class="hl" title="${esc(i.l)}">${esc(i.l)}</span><div class="ht ${i.c || ''}"><i style="width:${i.v > 0 ? Math.max(1.5, 100 * i.v / max) : 0}%"></i></div><b>${fmt(i.v, i)}</b></div>`).join('')}</div>`;
  }
  const oBin = v => (v < 0 ? 'hc0' : v >= .85 ? 'o4' : v >= .6 ? 'o3' : v >= .35 ? 'o2' : v >= .1 ? 'o1' : 'o0');
  const eBin = v => (v == null ? 'hc0' : v < .05 ? 'e0' : v < .15 ? 'e1' : v < .3 ? 'e2' : v < .5 ? 'e3' : 'e4');
  /** rows in sequence, grouped under floor headings; cell(row, date) gives the colour class and tooltip */
  function heat(rows, days, cell) {
    const cw = Math.min(24, Math.max(4, 700 / days.length)), ch = 14, pl = 62, gh = 16, W = pl + days.length * cw + 4;
    let y = 14, last = null, out = '', names = '';
    rows.forEach(rw => {
      if (rw.group && rw.group !== last) { last = rw.group; y += gh - 4; names += `<text x="0" y="${y - 1}" class="tx sm fl">${esc(rw.group)}</text>`; y += 3; }
      names += `<text x="${pl - 5}" y="${y + 9}" text-anchor="end" class="tx sm">${esc(rw.label)}</text>`;
      days.forEach((d, x) => { const c = cell(rw, d); out += `<rect x="${pl + x * cw}" y="${y}" width="${cw - 1}" height="${ch - 1}" rx="2" class="${c[0]}"><title>${esc(rw.label)} · ${d}: ${c[1]}</title></rect>`; });
      y += ch;
    });
    const step = Math.ceil(days.length / 8), lab = days.map((d, x) => (x % step === 0 ? `<text x="${pl + x * cw}" y="9" class="tx sm">${md(d)}</text>` : '')).join('');
    return `<div class="hscroll"><svg viewBox="0 0 ${W} ${y + 4}" style="width:${W}px;max-width:none" class="chart-svg" role="img" aria-label="Map by day">${lab}${names}${out}</svg></div>`;
  }
  /** one floor at a time: each wired group with its sampled rooms (own Wi-Fi data) and a row for the group's bill against occupancy */
  function floorMap(r, f) {
    const days = r.days.map(d => d.date), per = r.perFloor, bs = r.blockSize, n = r.days.length;
    const cell = (rw, d) => {
      if (rw.kind === 'room') { const p = rw.p[d]; if (!p) return ['hc0', 'not enough Wi-Fi data']; const v = p.filter(a => a >= 0), o = v.reduce((s, a) => s + a, 0) / v.length / 100; return [oBin(o), `occupied about ${nf(100 * o)}% of the day, empty about ${nf(24 * (1 - o), 1)} h`]; }
      return rw.e[d] == null ? ['hc0', 'no data'] : [eBin(rw.e[d]), `${nf(100 * rw.o[d])}% occupied, about ${nf(rw.w[d], 1)} units wasted`];
    };
    let html = '';
    for (let g = 1; g <= r.blocksPerFloor; g++) {
      const a = (g - 1) * bs + 1, z = Math.min(per, g * bs), e = r.entries.find(e => e.floor === f && e.blocks.includes(g)), rows = [];
      r.rooms.filter(x => x.floor === f && x.block === g).forEach(x => rows.push({ label: x.room, kind: 'room', p: x.p }));
      if (e) rows.push({ label: 'group', kind: 'grp', e: e.e, o: e.o, w: e.w });
      html += `<details class="grp"><summary><span class="gt">Group ${g} · rooms ${f * 100 + a}–${f * 100 + z}</span><span class="gs">${e && e.cat ? `<i class="chip ${CATS[e.cat].cls}">${CATS[e.cat].one}</i>` : ''}${e ? `${nf(e.waste / n, 1)} u wasted per ${unit(r)} · ${nf(100 * e.meanOcc)}% occupied` : 'no data'}</span></summary>
        <div class="gb">${e && e.cat ? behaviour(r, e) : ''}<h4 class="gh">Room by room, day by day</h4>${heat(rows, days, cell)}${e ? `<h4 class="gh">Units used and wasted per ${unit(r)} by this group</h4>${gbars(r, e)}<div class="lgd"><span><i class="b1"></i>Units used</span><span><i class="b2"></i>Waste</span></div>` : ''}</div></details>`;
    }
    return html + `<div class="lgd"><b>Rooms:</b><span><i class="o4"></i>Occupied almost all day</span><span><i class="o3"></i>Mostly</span><span><i class="o2"></i>About half</span><span><i class="o1"></i>Mostly empty</span><span><i class="o0"></i>Empty</span><span><i class="hc0"></i>No data</span></div>
      <div class="lgd"><b>Group row:</b><span><i class="e0"></i>Bill matches occupancy</span><span><i class="e1"></i>Slightly high</span><span><i class="e2"></i>High</span><span><i class="e3"></i>Very high</span><span><i class="e4"></i>Mostly unexplained</span></div>
      <p class="note">${r.sampled < r.N ? 'Only rooms with Wi-Fi data appear as rows. ' : 'Every room has its own row. '}The “group” row stands for all ${bs} rooms wired together${r.sampled < r.N ? ', and a star means it is judged from the sampled rooms on the floor' : ''}. Tap a group to open it.</p>`;
  }
  /** category, the reason, and the room table for one group */
  function behaviour(r, e) {
    const rows = roomBreakdown(r, e), c = CATS[e.cat], u = unit(r);
    const table = rows ? `<h4 class="gh">Who was in, and what each room added to the group's bill</h4>
      <div class="rt rt-h"><b>Room</b><span>In room</span><span>Empty days</span><span>Billed</span><span>Wasted</span></div>${rows.map(a => `<div class="rt ${a.flag ? 'bad' : ''}"><b>${esc(a.room)}</b><span>${nf(a.occH, 1)} h a day</span><span>${a.emptyDays} of ${a.n}</span><span>${nf(a.billed)} u</span><span>${nf(a.waste, 1)} u · ₹${nf(a.rupees)}</span></div>`).join('')}
      <p class="note">${rows.some(a => a.flag) ? `Rooms in red were empty for half the days or more while still carrying a share of the group's bill: ${rows.filter(a => a.flag).map(a => esc(a.room)).join(', ')}. ` : 'No room was empty for most of the period. '}“Billed” is the room's equal share of the hostel bill; “Wasted” is the part occupancy does not explain, handed to the emptier rooms first. The rest of the billed units (${nf(rows.reduce((s, a) => s + a.used, 0))} u across these rooms) matches time people spent in the room.</p>` : `<p class="note">${e.own ? '' : 'No room in this group has its own Wi-Fi data, so it is judged from the sampled rooms on the floor and room-level figures are not available.'}</p>`;
    return `<div class="catbox ${c.cls}"><b>${I(c.icon, 15)}${c.one}</b><span>${catWhy(r, e)}</span></div>${table}`;
  }
  /** units used and wasted by one wired group, per day (or month) */
  function gbars(r, e) {
    const W = CW(), H = 150, pl = 40, pt = 8, pb = 22, key = d => (r.gran === 'month' ? d.slice(0, 7) : d), m = new Map();
    r.days.forEach(d => { const k = key(d.date); let b = m.get(k); if (!b) m.set(k, b = { k, used: 0, waste: 0 }); b.used += d.units / r.N * e.nRooms; b.waste += e.w[d.date] || 0; });
    const bk = [...m.values()], max = niceMax(Math.max(...bk.map(b => b.used), 1)), bw = (W - pl - 6) / bk.length, step = Math.ceil(bk.length / Math.max(3, Math.floor(W / 70)));
    const body = bk.map((b, i) => { const x = pl + i * bw + bw * .12, w = Math.max(1, bw * .76), h = (H - pt - pb) * b.used / max, hw = (H - pt - pb) * b.waste / max, tip = `${r.gran === 'month' ? monLabel(b.k) : b.k}: ${nf(b.used, 1)} units used, about ${nf(b.waste, 1)} wasted`;
      return `<rect x="${x}" y="${H - pb - h}" width="${w}" height="${h}" rx="1.5" class="b1"><title>${tip}</title></rect>${hw > .4 ? `<rect x="${x}" y="${H - pb - hw}" width="${w}" height="${hw}" rx="1.5" class="b2"><title>${tip}</title></rect>` : ''}${i % step === 0 ? `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle" class="tx">${r.gran === 'month' ? b.k.slice(5) : md(b.k)}</text>` : ''}`; }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Units used and wasted by this group">${axisY(W, H, pl, pt, pb, max, short)}${body}</svg>`;
  }
  const pager = (r, f) => `<div class="pg"><button class="btn sm ghost" data-mf="${f - 1}" ${f <= 1 ? 'disabled' : ''} aria-label="Previous floor">‹</button><div class="seg">${Array.from({ length: r.floorsN }, (_, i) => `<button data-mf="${i + 1}" class="${i + 1 === f ? 'on' : ''}">Floor ${i + 1}</button>`).join('')}</div><button class="btn sm ghost" data-mf="${f + 1}" ${f >= r.floorsN ? 'disabled' : ''} aria-label="Next floor">›</button></div>`;
  function scatter(r) {
    const pts = r.days.map(d => [100 * d.occ, d.units]), W = CW(), H = 220, pl = 46, pt = 10, pb = 30, xs = pts.map(p => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs) || 1, ys = pts.map(p => p[1]);
    const ymax = niceMax(Math.max(...ys)), X = v => pl + (W - pl - 12) * (x1 === x0 ? .5 : (v - x0) / (x1 - x0)), Y = v => H - pb - (H - pt - pb) * v / ymax;
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Units billed against how occupied the rooms were">${[0, 1, 2, 3, 4].map(i => { const y = Y(ymax * i / 4); return `<line x1="${pl}" x2="${W - 8}" y1="${y}" y2="${y}" class="gl"/><text x="${pl - 6}" y="${y + 3.5}" text-anchor="end" class="tx">${short(ymax * i / 4)}</text>`; }).join('')}
      ${pts.map((p, i) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.6" class="dot"><title>${r.days[i].date}: ${nf(p[0])}% occupied, ${nf(p[1])} units</title></circle>`).join('')}
      <text x="${(pl + W) / 2}" y="${H - 6}" text-anchor="middle" class="tx">% of rooms occupied that day →</text></svg>`;
  }
  /** one day, floor by floor: each sampled room across the four parts of the day */
  function dayDetail(r, d, f, open) {
    const bs = r.blockSize || 8, groups = new Map(); r.rooms.filter(x => !f || x.floor === f).forEach(x => { const k = x.floor + '-' + x.block; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    const head = `<div class="dg dg-h"><b></b>${PERIODS.map((p, i) => `<span title="${PHRS[i]}">${p}</span>`).join('')}<small></small></div>`;
    const avg = p => { const v = p.filter(a => a >= 0); return v.length ? v.reduce((s, a) => s + a, 0) / v.length : null; };
    return [...groups.values()].map(list => {
      const x0 = list[0], a = (x0.block - 1) * bs + 1, z = Math.min(r.perFloor || 58, x0.block * bs), av = list.map(x => (x.p[d] ? avg(x.p[d]) : null)).filter(v => v != null), g = av.length ? av.reduce((s, v) => s + v, 0) / av.length : null;
      const rows = list.map(x => { const p = x.p[d];
        return `<div class="dg"><b>${esc(x.room)}</b>${[0, 1, 2, 3].map(i => `<i class="${p && p[i] >= 0 ? oBin(p[i] / 100) : 'hc0'}" title="${PERIODS[i]} ${PHRS[i]}: ${p && p[i] >= 0 ? p[i] + '% occupied' : 'no data'}"></i>`).join('')}<small>${p ? 'empty ≈ ' + nf(24 * (1 - avg(p) / 100), 1) + ' h' : 'no data'}</small></div>`; }).join('');
      return `<details class="grp" ${open ? 'open' : ''}><summary><span class="gt">Floor ${x0.floor} · group ${x0.block} · rooms ${x0.floor * 100 + a}–${x0.floor * 100 + z}</span><span class="gs">${g == null ? 'no data' : nf(g) + '% occupied'}</span></summary><div class="gb">${head}${rows}</div></details>`;
    }).join('');
  }

  /* ---------- rendering ---------- */
  const opts = () => ({ rate: C.RATE_INR, N: C.HOSTEL_A.rooms, perFloor: C.HOSTEL_A.perFloor, floors: C.HOSTEL_A.floors, blockSize: 8, minMin: 15, ratedMax: C.BASELINE_UNITS });   // fixed for Hostel A
  const wifiOpts = () => { const s = S.get().settings; return { windowMin: s.windowMin, smooth: s.smooth, assumeHvac: s.assumeHvac, minStreak: s.minStreak, hvacKw: C.HVAC_KW }; };

  function controls() {
    const H = C.HOSTEL_A, ro = (l, v) => `<div class="ro"><span class="fl">${l}</span><b>${v}</b></div>`;
    return `<div class="card glass"><h3>${I('building-2', 19)}${esc(H.name)} <small style="font-weight:500;color:var(--muted)">(${esc(H.alias)})</small></h3>
      <p class="d">${H.floors} floors × ${H.perFloor} rooms. Rooms are wired in groups, so electricity can only be read for a whole group, never for one room. A floor has ${Math.ceil(H.perFloor / 8)} groups (the last one is smaller).</p>
      <div class="en2">${ro('Price per unit', '₹' + C.RATE_INR)}${ro('Rooms in hostel', H.rooms)}${ro('Rooms wired together', 8)}${ro('Room baseline', C.BASELINE_UNITS + ' units a day')}${ro('Block max baseline', C.BASELINE_UNITS * 8 + ' units a day')}</div>
      <p class="note">The room baseline is the most one room can use in a day (${C.BASELINE_UNITS} units). A block of 8 rooms can therefore use at most ${C.BASELINE_UNITS} × 8 = <b>${C.BASELINE_UNITS * 8} units a day</b>; the last block on each floor has ${H.perFloor % 8} rooms, so ${C.BASELINE_UNITS} × ${H.perFloor % 8} = ${C.BASELINE_UNITS * (H.perFloor % 8)}. Each floor has ${H.perFloor} rooms: ${Math.floor(H.perFloor / 8)} blocks of 8 and one of ${H.perFloor % 8}.</p></div>`;
  }
  function dropCard(id, icon, title, sub, name, extra, acc) {
    return `<div class="card glass"><h3>${I(icon, 19)}${title}</h3><p class="d">${sub}</p>
      <label class="drop" id="dr-${id}" for="f-${id}">${I('upload', 24)}<span>${name ? esc(name) : 'Drop a file or tap to browse'}</span><small>${acc[1]} — read on this device, nothing is uploaded</small></label>
      <input type="file" id="f-${id}" accept="${acc[0]}" class="hide">${extra || ''}</div>`;
  }
  function billInfo() {
    const paste = `<details class="dt" ${st.pasteOpen ? 'open' : ''}><summary>Or type / paste the units</summary><p class="note">One line per day (or per month): the date, then the units. A third number is read as the amount in ₹.</p>
      <textarea class="field" id="en-paste" rows="6" spellcheck="false" placeholder="1-May-2026\t4260&#10;2-May-2026\t4500&#10;3-May-2026\t4820">${esc(st.paste)}</textarea>
      <div class="btnrow"><button class="btn" id="en-pu">${I('circle-check', 15)}Use these numbers</button><button class="btn ghost" id="en-sm">${I('file-spreadsheet', 15)}Try the sample bill</button></div></details>`;
    if (!st.bill) return paste;
    const b = st.bill.parsed, t = st.bill.table, heads = t.heads, sel = (k, v) => `<select class="field" data-pk="${k}">${heads.map(h => `<option ${h === v ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`;
    return `<div class="note" style="margin-top:12px"><b>${b.days.length} days</b> read (${b.days[0]} to ${b.days[b.days.length - 1]}), ${nf(b.total)} units in total · the bill is <b>${b.gran === 'month' ? 'monthly' : 'daily'}</b>${b.rate ? ` · bill rate ₹${nf(b.rate, 2)}/unit` : ''}</div>
      ${t.meta.length ? `<details class="dt"><summary>Bill details found above the table</summary><p class="note">${t.meta.map(esc).join('<br>')}</p></details>` : ''}
      <details class="dt"><summary>Columns used</summary><div class="en2"><div><label class="fl">${b.cols.from ? 'From date' : 'Date'}</label>${sel(b.cols.from ? 'from' : 'date', b.cols.from || b.cols.date)}</div>${b.cols.to ? `<div><label class="fl">To date</label>${sel('to', b.cols.to)}</div>` : ''}
      <div><label class="fl">Units</label>${sel('units', b.cols.units)}</div><div><label class="fl">Type</label><select class="field" data-pk="type">${['daily', 'cumulative', 'period'].map(x => `<option ${x === b.type ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      ${b.notes.map(n => `<p class="note">${esc(n)}</p>`).join('')}</details>${paste}`;
  }

  function kpi(cls, icon, v, label, sub) { return `<div class="kp ${cls}"><div class="kh">${I(icon, 15)}<span>${label}</span></div><b>${v}</b><small>${sub}</small></div>`; }
  /** what students may see: for each wired group, per day, units used, units wasted and % occupied */
  /** how occupied each room was on the latest day (percent). The server keeps it for the reminders and never shows a student another room. */
  function latestOcc(r) {
    const d = r.cols.to, rooms = {};
    r.rooms.forEach(x => { const p = x.p[d], v = p ? p.filter(a => a >= 0) : []; if (v.length) rooms[x.room] = Math.round(v.reduce((s, a) => s + a, 0) / v.length); });
    return { date: d, rooms };
  }
  function pubData(r) {
    const N = r.N, per = r.perFloor, bs = r.blockSize, blocks = [], off = r.off;
    r.entries.forEach(e => e.blocks.forEach(b => {
      const nR = Math.min(bs, per - (b - 1) * bs), x = off && off.byUnit[blockKey(e.floor, b)];
      blocks.push({ f: e.floor, b, c: x ? x.key : null, od: x ? x.flags_in_window : 0, ks: !!(x && x.consecutive_flag_streak), fd: x ? x.flagged_dates : [], u: x ? +x.avg_units_per_day.toFixed(1) : 0, cap: C.BASELINE_UNITS * nR,
        days: r.days.filter(d => e.o[d.date] != null).map(d => [d.date, +(d.units / N * nR).toFixed(2), +((e.w[d.date] || 0) * nR / e.nRooms).toFixed(2), Math.round(100 * e.o[d.date])]) });
    }));
    const out = { hostel: r.hostel, gran: r.gran, rate: r.rate, baselineDay: C.BASELINE_UNITS, from: r.cols.from, to: r.cols.to, demo: !!r.demo, blocks, occ: latestOcc(r) };
    if (off) Object.assign(out, { win: { from: off.window.start, to: off.window.end, days: off.config.WINDOW_DAYS }, fault: off.fault_dates });
    return out;
  }
  const pubBar = () => `<div class="pubbar glass"><div><b>${I('send', 16)}Publish to students</b><small>Students see only their own group of 8 rooms.</small></div><button class="btn" id="en-pub" ${st.pub.busy ? 'disabled' : ''}>${st.pub.busy ? 'Publishing…' : 'Publish to students'}</button><div id="en-pubmsg" class="pm" role="status">${st.pub.err ? `<span class="err">${esc(st.pub.err)}</span>` : esc(st.pub.msg)}</div></div>`;
  async function publishToStudents() {
    if (!st.res || st.pub.busy) return; st.pub = { busy: true, msg: '', err: '' }; paintPub();
    try { const r = await window.Api.publish(pubData(st.res)); st.pub = { busy: false, msg: 'Published ' + new Date(r.publishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' + r.blocks + ' groups. Students see it on their next visit.', err: '' }; }
    catch (e) { st.pub = { busy: false, msg: '', err: e.message }; }
    paintPub();
  }
  function paintPub() { const b = root && root.querySelector('.pubbar'); if (b) b.outerHTML = pubBar(); const x = root && root.querySelector('#en-pub'); if (x) x.onclick = publishToStudents; }
  function results() {
    const r = st.res; if (!r) return '';
    const t = r.t, u = unit(r), blocks = r.entries.filter(e => e.waste > 0).sort((a, b) => b.waste - a.waste).slice(0, 10), fmax = Math.max(...r.floors.map(f => f.waste), 1);
    const mf = Math.min(r.floorsN, Math.max(1, st.mapFloor || 1)), day = d => r.days.find(x => x.date === d) || r.days[0], sd = st.day && r.days.some(x => x.date === st.day) ? st.day : r.worstDay;
    const demoTag = '';
    return `${demoTag}<div class="rhd"><h2 class="h2 sm">${I('indian-rupee', 20)}Savings report</h2><span class="tag occ">${esc(r.hostel)} · ${md(r.cols.from)} to ${md(r.cols.to)} · ${r.gran === 'month' ? 'monthly' : 'daily'} bill</span></div>
      ${pubBar()}
      <div class="kpis">${kpi('g', 'indian-rupee', '₹' + nf(t.rupeesPer), `Could be saved per ${u}`, `₹${nf(t.rupees)} over ${t.nDays} days · ${nf(t.pct, 1)}% of the bill`)}
        ${kpi('r', 'zap', nf(t.wastePer), `Units wasted per ${u}`, `${nf(t.waste)} units in total`)}
        ${kpi('t', 'activity', nf(t.usedPer), `Units used per ${u}`, `${nf(t.billU)} units billed · peak ${nf(t.peakUnits)} in a day`)}
        ${kpi('a', 'building-2', `${t.flaggedBlocks} of ${r.totalBlocks}`, 'Room groups flagged', `groups of ${r.blockSize} rooms whose bill stayed high while mostly empty, on 1 day in 4 or more`)}
        ${kpi('t', 'users', nf(t.occPct) + '%', 'Rooms occupied', `on average · empty about ${nf(t.emptyH, 1)} h a day`)}
        ${kpi('t', 'leaf', nf(t.co2), 'kg CO₂ avoidable', `at ${C.CO2_KG} kg per unit`)}</div>
      <p class="note" style="margin-top:0">${r.sampled < r.N ? `Only ${r.sampled} of the ${r.N} rooms have Wi-Fi data, so each group of ${r.blockSize} rooms is judged from the sampled rooms on its floor.` : `All ${r.N} rooms have Wi-Fi data; each group of ${r.blockSize} rooms is judged from its own rooms.`}</p>
      <div class="rgrid"><div class="card glass full"><h3>${I('chart-column', 19)}Units used and wasted per ${u}</h3><p class="d">Each bar is what the whole hostel was billed in a ${u}. The red part is the electricity used by rooms that were empty.</p>${bars(r, true)}<div class="lgd"><span><i class="b1"></i>Units used</span><span><i class="b2"></i>Waste</span></div></div>
      <div class="card glass full"><h3>${I('indian-rupee', 19)}Rupees that could be saved per ${u}</h3><p class="d">Wasted units × ₹${nf(r.rate, 2)} per unit. If the empty rooms had been switched off, this is what each ${u} would have saved.</p>${bars(r, false)}</div>
      <div class="card glass"><h3>${I('activity', 19)}How much can one room use?</h3><p class="d">Units one room can use in a ${u}.</p>${hbars([{ l: 'Busiest ' + u + ' (baseline)', v: C.BASELINE_UNITS * r.avgDays }, { l: 'Average room', v: t.usedPer / r.N }], v => nf(v, 1) + ' u', C.BASELINE_UNITS * r.avgDays, true)}
        <p class="note">The baseline is the most one room can use: ${C.BASELINE_UNITS} units a ${u} if it is occupied all ${u}. A group of ${r.blockSize} rooms can use at most ${nf(C.BASELINE_UNITS * r.blockSize * r.avgDays)} units a ${u}. The average room is your bill ÷ ${r.N} rooms. Your busiest ${u} (${r.gran === 'month' ? monLabel(r.topDay) : md(r.topDay)}) came to ${nf(r.baselineDay * r.avgDays, 1)} units per room, so waste is measured against that ${u}.</p></div>
      <div class="card glass"><h3>${I('layers', 19)}Waste by floor, per ${u}</h3><p class="d">Units wasted on each floor in an average ${u}. Added up over all ${t.nDays} ${u}s the hostel total is ${nf(t.waste)} units.</p>${hbars(r.floors.map(f => ({ l: 'Floor ' + f.floor, v: f.waste / t.nDays })), (v, i) => (r.floors.find(f => 'Floor ' + f.floor === i.l).none ? 'no Wi-Fi data' : nf(v, 1) + ' u per ' + u + ' · ₹' + nf(v * r.rate)), fmax / t.nDays, true)}</div>
      ${blocks.length ? `<div class="card glass full"><h3>${I('triangle-alert', 19)}Room groups wasting the most, per ${u}</h3><p class="d">Each line is a group of ${r.blockSize} rooms wired together, with the units it wasted in an average ${u} (period total in brackets).${r.sampled < r.N ? ' “Other” lines stand for all the groups on that floor without a sampled room.' : ''}</p>${hbars(blocks.map(e => ({ l: e.label, v: e.waste / t.nDays, tot: e.waste })), (v, i) => nf(v, 1) + ' u per ' + u + ' · ₹' + nf(v * r.rate) + ' (' + nf(i.tot) + ' u in all)', 0, true)}
        <p class="note">At the top, rooms in a group were empty for about ${nf(blocks[0].emptyH, 1)} h a ${u === 'day' ? 'day' : 'month'} while the hostel's bill stayed high.</p></div>` : ''}
      <div class="card glass full"><h3>${I('clock', 19)}A closer look at one day</h3><p class="d">When each sampled room was occupied, in four parts of the day. Pick a day and a floor.</p>
        <select class="field" id="en-day" style="max-width:260px">${r.days.map(d => `<option value="${d.date}" ${d.date === sd ? 'selected' : ''}>${d.date} · ${nf(d.units)} units billed</option>`).join('')}</select>
        <div class="pgw" style="margin-top:12px">${pager(r, mf)}</div>
        <div id="en-dd" style="margin-top:12px">${dayDetail(r, sd, mf)}</div><div class="lgd"><span><i class="o4"></i>Occupied</span><span><i class="o2"></i>About half</span><span><i class="o0"></i>Empty</span><span><i class="hc0"></i>No data</span></div>
        <p class="note">Waste that day, whole hostel: <b>${nf(day(sd).waste)} units</b> (₹${nf(day(sd).waste * r.rate)}) out of ${nf(day(sd).units)} billed.</p></div>
      <div class="card glass full"><h3>${I('calendar-days', 19)}Floor by floor, day by day</h3><p class="d">Use the floor buttons to page through the building. Each square is a day. Rooms: green means occupied most of the day, red means empty most of the day. The group row shows days when the hostel's bill stayed high although the group's rooms were mostly empty.</p>
        <div class="pgw">${pager(r, mf)}</div><div id="en-fm" style="margin-top:8px">${floorMap(r, mf)}</div></div>
      <div class="card glass"><h3>${I('activity', 19)}Does the bill follow the rooms being used?</h3><p class="d">Each dot is one day. Further right means more rooms were occupied; higher means a bigger bill.</p>${scatter(r)}
        <p class="note">On the quietest days (about ${nf(100 * r.link.quiet.occ)}% occupied) the hostel was billed about <b>${nf(r.link.quiet.units)} units</b>; on the busiest days (about ${nf(100 * r.link.busy.occ)}% occupied) about <b>${nf(r.link.busy.units)} units</b>. The bill rises when people are in, so a day with a high bill but few people in is where waste is likely to hide.</p></div>
      <div class="card glass full"><h3>${I('download', 19)}Download</h3><p class="d">Every group, every day, as a spreadsheet.</p><div class="btnrow"><button class="btn" id="en-x">${I('download', 15)}Download the day-by-day CSV</button></div></div></div>`;
  }

  /** the block-bill result: how many blocks per label, who they are, system-fault dates and the 20 units a room check */
  function offCard() {
    const o = st.off; if (!o) return '';
    const K = o.config, w = o.window, S = o.summary, byFlags = (a, b) => b.flags_in_window - a.flags_in_window || 0;
    const row = b => `<div class="cr"><span>${esc(b.unit)} · rooms ${esc(b.rooms)}</span><small>${b.flags_in_window} flag${b.flags_in_window === 1 ? '' : 's'}${b.flagged_dates.length ? ' · ' + b.flagged_dates.map(md).join(', ') : ''}${b.consecutive_flag_streak ? ` · ${b.longest_streak} days in a row` : ''}</small></div>`;
    const groups = ['repeat', 'watch', 'normal'].map(k => { const c = CATS[k], list = o.blocks.filter(b => b.key === k).sort(byFlags);
      return `<details class="catc ${c.cls}" ${k === 'repeat' ? 'open' : ''}><summary><span class="ct">${I(c.icon, 16)}${c.name}</span><span class="cn"><b>${list.length}</b> block${list.length === 1 ? '' : 's'}</span></summary>${list.length ? list.map(row).join('') : '<p class="note">None.</p>'}</details>`; }).join('');
    const cap = st.cap || [], capRows = cap.slice(0, 12).map(x => `<div class="cr"><span>${esc(x.unit)} · ${md(x.date)}</span><small>${nf(x.units)} units over ${x.room_count} rooms · ${nf(x.units_per_room, 1)} a room · limit ${nf(x.limit)}</small></div>`).join('');
    return `<div class="card glass full"><h3>${I('users', 19)}Repeat offender check</h3>
      <p class="d">${esc(st.blkName || 'Block bill')} · ${o.rows ? nf(S.total) + ' blocks' : ''} · flags counted from ${md(w.start)} to ${md(w.end)} (${K.WINDOW_DAYS} days). On every day each block's units per room are compared with the median block. More than ${K.RATIO_THRESHOLD} times the median is a flag.</p>
      <div class="cats">${groups}</div>
      <p class="note">${K.WATCH_MIN > 1 ? `0 to ${K.WATCH_MIN - 1} flags is Normal, ${K.WATCH_MIN} to ${K.REPEAT_MIN - 1} is Watch, ${K.REPEAT_MIN} or more is Repeat offender.` : ''} ${o.fault_dates.length ? `Left out as system faults (more than ${nf(100 * K.FAULT_SHARE)}% of blocks flagged): ${o.fault_dates.map(md).join(', ')}.` : `No day had more than ${nf(100 * K.FAULT_SHARE)}% of blocks flagged, so no day was left out (busiest day ${nf(100 * o.max_flagged_share, 1)}%).`} The bill is by block, so this says nothing about any one room.</p>
      <h4 class="gh">Units per room above ${K.HARD_CAP_PER_ROOM} in a day</h4>
      ${cap.length ? `<p class="note">${cap.length} block day${cap.length === 1 ? '' : 's'} went over (limit ${K.HARD_CAP_PER_ROOM * 8} units for 8 rooms, ${K.HARD_CAP_PER_ROOM * 2} for 2). This check does not depend on the labels.</p><div class="cats"><details class="catc r"><summary><span class="ct">${I('triangle-alert', 16)}Over the limit</span><span class="cn"><b>${cap.length}</b></span></summary>${capRows}${cap.length > 12 ? `<p class="note">and ${cap.length - 12} more in the CSV</p>` : ''}</details></div>` : `<p class="note">No block went over ${K.HARD_CAP_PER_ROOM} units per room in a day.</p>`}
      <div class="btnrow"><button class="btn" id="en-offcsv">${I('download', 15)}Download the block table</button><button class="btn ghost" id="en-capcsv">${I('download', 15)}Download the over-limit days</button></div></div>`;
  }

  /** reminder emails: who gets what, when, and what has gone out */
  const KIND = { repeat_empty: 'Repeat offender block, room empty · 3 a day', watch_empty: 'Watch block, room empty · once a day', alert_all: 'Watch or repeat offender block, room in use · once a day', normal: 'Normal block, saved electricity · once a day' };
  const STAT = { sent: 'sent', outbox: 'saved in the outbox', held: 'held, not on the allowed list', failed: 'failed' };
  function remCard() {
    const m = st.rem; if (!m) return `<div class="card glass full"><h3>${I('send', 19)}Reminder emails</h3><p class="d">Loading…</p></div>`;
    if (m.error) return `<div class="card glass full"><h3>${I('send', 19)}Reminder emails</h3><p class="note">${esc(m.error)}</p></div>`;
    const kinds = Object.keys(KIND).map(k => `<div class="er"><span>${KIND[k]}</span><b>${nf(m.byKind[k] || 0)} students</b></div>`).join('');
    const rows = m.recent.slice(0, 12).map(e => `<div class="cr"><span>${esc(e.to)} · room ${esc(e.room)}</span><small>${m.slots[e.slot]} · ${new Date(e.at).toLocaleDateString([], { day: 'numeric', month: 'short' })} · ${STAT[e.status] || e.status}${e.error ? ' (' + esc(e.error) + ')' : ''}</small></div>`).join('');
    const prev = m.preview ? `<div class="note" style="white-space:pre-wrap"><b>${esc(m.preview.subject)}</b>\n${esc(m.preview.text)}</div>` : '';
    return `<div class="card glass full"><h3>${I('send', 19)}Reminder emails</h3>
      <p class="d">Sent at ${m.slots.join(', ')} (${esc(m.timezone)}) to the students in the published blocks. Real mail goes only to ${m.provider === 'outbox only' ? 'no one yet (no mail service is set up), so messages are saved in the outbox' : m.allowlist === '*' ? 'every address' : esc(m.allowlist.join(', '))}.</p>
      ${m.published ? kinds : '<p class="note">Publish the results first.</p>'}
      <label class="fl" style="margin-top:12px">See one student's email</label><div class="btnrow"><input class="field" id="rem-email" style="max-width:320px" placeholder="student@thapar.edu" value="${esc(st.remEmail)}"><button class="btn ghost" id="rem-prev">${I('eye', 15)}Preview</button><button class="btn" id="rem-run" ${st.remBusy || !m.published ? 'disabled' : ''}>${I('send', 15)}Run the open time slot now</button></div>${prev}
      ${rows ? `<h4 class="gh">Latest messages</h4><div class="cats"><details class="catc g" open><summary><span class="ct">${I('send', 16)}Outbox</span><span class="cn"><b>${m.recent.length}</b> shown</span></summary>${rows}</details></div>` : ''}</div>`;
  }
  async function loadRem(email) {
    try { st.rem = await window.Api.notify(email); } catch (e) { st.rem = { error: e.message || 'Could not load the reminders.' }; }
    const el = root && root.querySelector('#en-rem'); if (el) { el.innerHTML = remCard(); bindRem(); }
  }
  function bindRem() {
    const $ = s => root && root.querySelector(s); if (!root) return;
    const em = $('#rem-email'); if (em) em.oninput = () => { st.remEmail = em.value; };
    const pv = $('#rem-prev'); if (pv) pv.onclick = () => loadRem(st.remEmail.trim());
    const rn = $('#rem-run'); if (rn) rn.onclick = async () => { st.remBusy = true; rn.disabled = true; try { await window.Api.notifyRun('due'); await new Promise(r => setTimeout(r, 1500)); } catch (e) { st.rem = { error: e.message }; } st.remBusy = false; loadRem(st.remEmail.trim()); };
  }

  function page() {
    const hint = st.err ? `<div class="err">${esc(st.err)}</div>` : st.busy ? `<p class="note">${esc(st.busy)}</p>` : '';
    return `<div class="intro glass"><b>${I('indian-rupee', 18)}Electricity savings · Hostel A</b><span>Add the Wi-Fi occupancy file and the hostel's electricity bill (daily or monthly). Twinergy shows how much electricity went to empty rooms, and what it cost.</span></div>
      ${controls()}
      ${dropCard('wifi', 'wifi', '1 · Wi-Fi occupancy data', 'Raw polls (Timestamp, Room, RSSI…) or a window-features file with one row per room per 5-minute window.', st.wifi ? `${st.wifiName} · ${st.wifi.summary.rooms} rooms · ${st.wifi.summary.windows.toLocaleString()} windows` : '', '', ['.xlsx,.xls,.csv,text/csv', '.xlsx · .xls · .csv'])}
      ${dropCard('bill', 'file-spreadsheet', '2 · Electricity bill', 'Units for the whole hostel, per day or per month, from a CSV, Excel or PDF bill, or typed in below.', st.bill ? `${st.billName} · ${st.bill.parsed.days.length} days` : '', billInfo(), ['.xlsx,.xls,.csv,.pdf,text/csv,application/pdf', '.csv · .xlsx · .xls · .pdf'])}
      ${dropCard('blk', 'building-2', '3 · Block-level bill', 'One row per block per day (Date, Block, Room_Count, Units_Consumed_kWh…). It sets the Normal, Watch and Repeat offender labels.', st.blk ? `${st.blkName} · ${st.off ? st.off.summary.total : 0} blocks` : '', '', ['.csv,text/csv', '.csv'])}
      ${hint}${offCard()}<div id="en-rem">${remCard()}</div><div id="en-out">${results()}</div>`;
  }

  /* ---------- summary for the other tabs ---------- */
  function summary(r) {
    const t = r.t;
    return { demo: !!r.demo, hostel: r.hostel, gran: r.gran, from: r.cols.from, to: r.cols.to, units: t.billU, waste: t.waste, rupees: t.rupees, pct: t.pct, rate: r.rate, usedPer: t.usedPer, wastePer: t.wastePer, rupeesPer: t.rupeesPer, nDays: t.nDays,
      flaggedBlocks: t.flaggedBlocks, totalBlocks: r.totalBlocks, blockSize: r.blockSize, co2: t.co2, occPct: t.occPct, emptyH: t.emptyH, sampled: r.sampled,
      top: r.entries.filter(e => e.waste > 0).sort((a, b) => b.waste - a.waste).slice(0, 10).map(e => ({ label: e.label, floor: e.floor, units: e.waste, rupees: e.rupees, occ: e.meanOcc, emptyH: e.emptyH, first: e.first, flag: e.flag, flagDays: e.flagDays, days: e.days })),
      floors: r.floors.map(f => ({ floor: f.floor, units: f.waste, rupees: f.rupees, occ: f.occ })) };
  }
  function publish(r) {
    const x = summary(r); S.setSavings(x);
    const L = window.locateRoom, list = r.entries.filter(e => e.flag).sort((a, b) => b.waste - a.waste).slice(0, 16).map(e0 => { const e = { label: e0.label, first: e0.first, flagDays: e0.flagDays, days: e0.days, emptyH: e0.emptyH, units: e0.waste, rupees: e0.rupees, occ: e0.meanOcc }, loc = L(String(e.first));
      return { id: 'sv-' + e.label, room: e.label.replace(/^Floor \d · /, ''), building: C.HOSTEL_A.name, floor: loc.floor, status: 'pending', createdAt: Date.now(), source: 'savings',
        msg: `On ${e.flagDays} of ${e.days} days the hostel's bill stayed high while these rooms were mostly empty (about ${nf(e.emptyH, 1)} h a day on average). About ${nf(e.units)} units (₹${nf(e.rupees)}) cannot be explained by anyone being in the rooms.`, wifi: `${nf(100 * e.occ)}% occupied on average · ${x.from} to ${x.to}` }; });
    S.setSavingsAlerts(list);
  }
  async function ensureDemo() {
    if (st.res) return;
    try {
      const r = await (await fetch('sample-data/demo-hostelA.json')).json(); if (st.res || r.v !== 2) return;
      r.demo = true; st.res = classify(r);
      if (!st.off) { try { useBlockBill(await (await fetch('sample-data/hostelA_May2026_block_bill_detail.csv')).text(), 'hostelA_May2026_block_bill_detail.csv'); } catch (e) { /* labels need the block bill */ } }
      applyOff(st.res); const cur = S.get().savings; if (!cur || cur.demo) publish(r);
    } catch (e) { /* demo is optional */ }
    if (root) draw();
  }

  /* ---------- Wi-Fi tab: the same results, floor by floor ---------- */
  function monitorHtml(m) {
    const r = st.res; if (!r) return `<div class="empty glass">${I('wifi-off', 20)}<br>No data yet. Upload a Wi-Fi file in the Savings tab.</div>`;
    const fl = Math.min(r.floorsN, Math.max(1, m.floor || 1)), d = r.days.some(x => x.date === m.day) ? m.day : r.worstDay, es = r.entries.filter(e => e.floor === fl).sort((a, b) => a.first - b.first), rooms = r.rooms.filter(x => x.floor === fl), dd = r.days.find(x => x.date === d);
    return `<div class="card glass wst"><h3>${I('cpu', 18)}Occupancy detection${r.demo ? ' · sample data' : ''}</h3>
      <div class="er"><span>Rooms with Wi-Fi data</span><b>${r.sampled} of ${r.N}</b></div><div class="er"><span>Rooms occupied (average)</span><b>${nf(r.t.occPct)}%</b></div>
      <div class="er"><span>Empty on average</span><b>${nf(r.t.emptyH, 1)} h a day</b></div><div class="er"><span>Room groups flagged</span><b style="color:var(--red)">${r.t.flaggedBlocks} of ${r.totalBlocks}</b></div>
      <div class="er"><span>Period</span><b>${md(r.cols.from)} to ${md(r.cols.to)}</b></div></div>
      <div class="seg" id="mf-seg">${Array.from({ length: r.floorsN }, (_, i) => `<button data-wf="mfloor" data-floor="${i + 1}" class="${i + 1 === fl ? 'on' : ''}">Floor ${i + 1}</button>`).join('')}</div>
      <div class="card glass" style="margin-top:12px"><h3>${I('clock', 19)}Floor ${fl} · ${d}</h3><select class="field" data-wf="mday" style="max-width:260px">${r.days.map(x => `<option value="${x.date}" ${x.date === d ? 'selected' : ''}>${x.date}</option>`).join('')}</select>
        <div style="margin-top:12px">${rooms.length ? dayDetail({ rooms, blockSize: r.blockSize, perFloor: r.perFloor }, d, 0, true) : '<p class="note">No sampled rooms on this floor.</p>'}</div></div>
      <div class="card glass wst"><h3>${I('layers', 19)}Room groups on floor ${fl}</h3><p class="d">How much of each group was occupied on ${d}.</p>
        ${es.map(e => { const o = e.o[d]; return `<div class="er"><span>${esc(e.label.replace(/^Floor \d · /, ''))}</span><b>${o == null ? 'no data' : nf(100 * o) + '% occupied'}</b></div>`; }).join('')}</div>`;
  }

  /* ---------- exports ---------- */
  const q = c => '"' + String(c).replace(/"/g, '""') + '"';
  function dayCsv() {
    const r = st.res; if (!r) return '';
    const L = [['Room_group', 'Floor', 'Date', 'Occupied_share_of_day', 'Empty_hours', 'Bill_share_per_room_units', 'Waste_units', 'Waste_rupees']], sh = Object.fromEntries(r.days.map(d => [d.date, d.share]));
    r.entries.slice().sort((a, b) => a.floor - b.floor || a.first - b.first).forEach(e => Object.keys(e.w).sort().forEach(d => L.push([e.label, e.floor, d, e.o[d], (24 * (1 - e.o[d])).toFixed(1), sh[d].toFixed(3), e.w[d], (e.w[d] * r.rate).toFixed(2)])));
    return L.map(row => row.map(q).join(',')).join('\n');
  }
  function summaryCsv() {
    const r = st.res; if (!r) return '';
    const t = r.t, u = unit(r), L = [['Twinergy savings summary'], ['Hostel', r.hostel], ['Bill', r.gran === 'month' ? 'monthly' : 'daily'], ['Period', r.cols.from + ' to ' + r.cols.to], ['Price per unit (INR)', r.rate.toFixed(2)], [],
      [`Units used per ${u} (average)`, t.usedPer.toFixed(1)], [`Units wasted per ${u} (average)`, t.wastePer.toFixed(1)], [`Rupees that could be saved per ${u} (average)`, Math.round(t.rupeesPer)], ['Units used in total', t.billU.toFixed(0)], ['Units wasted in total', t.waste.toFixed(0)],
      ['Rupees that could be saved in total', Math.round(t.rupees)], ['Share of the bill (%)', t.pct.toFixed(1)], [`Baseline: most one room can use per ${u}`, r.baseline.toFixed(2)], ['Room groups flagged', t.flaggedBlocks + ' of ' + r.totalBlocks], [], [Unit(r), 'Units used', 'Units wasted', 'Rupees']];
    r.buckets.forEach(b => L.push([b.key, b.units.toFixed(0), b.waste.toFixed(1), Math.round(b.rupees)]));
    L.push([], ['Floor', 'Units wasted', 'Rupees']); r.floors.forEach(f => L.push(['Floor ' + f.floor, f.waste.toFixed(0), Math.round(f.rupees)]));
    L.push([], ['Room group', 'Units wasted', 'Rupees', 'Occupied (%)', 'Empty hours a day']); r.entries.slice().sort((a, b) => b.waste - a.waste).forEach(e => L.push([e.label, e.waste.toFixed(0), Math.round(e.rupees), Math.round(100 * e.meanOcc), e.emptyH.toFixed(1)]));
    return L.map(row => row.map(q).join(',')).join('\n');
  }
  function download(name, csv) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

  /* ---------- flow ---------- */
  function recompute() {
    st.err = '';
    if (st.wifi && st.bill) {
      try { st.res = analyze(st.wifi, st.bill.parsed, opts()); st.res.demo = false; applyOff(st.res); publish(st.res); } catch (e) { st.err = e.message; }
    } else if (st.wifi || st.bill) { /* wait for the other file; sample results stay on screen */ }
  }
  function draw() { if (!root) return; const y = scroller.scrollTop; root.innerHTML = page(); bind(); scroller.scrollTop = y; }
  const tick = () => new Promise(r => setTimeout(r, 30));
  async function loadWifi(file) {
    if (!file) return; st.busy = 'Reading ' + file.name + '…'; st.err = ''; draw(); await tick();
    try {
      const buffer = await file.arrayBuffer(), { rows } = await window.Compute.call('parse', { buffer, name: file.name });
      if (!rows.length) throw new Error('The first sheet has no rows.');
      st.busy = `Scoring occupancy for ${rows.length.toLocaleString()} rows…`; draw();
      const { res } = await window.Compute.call('run', { rows, options: wifiOpts(), model: S.getModel() });
      st.wifi = res; st.wifiName = file.name; st.busy = ''; recompute();
    } catch (e) { st.busy = ''; st.err = 'Could not read the Wi-Fi file: ' + e.message; }
    draw();
  }
  /** read the block-level bill, run the repeat-offender rules and put the labels on the results */
  function useBlockBill(text, name) {
    const O = window.Offenders, recs = O.parseCsv(text), off = O.detect(recs, { log: null });
    if (!off.blocks.length) throw new Error(off.skipped.length ? `Every row was skipped (first reason: ${off.skipped[0].reason}).` : 'No rows with a date, block, Room_Count and units.');
    st.blk = recs; st.blkName = name; st.off = off; st.cap = O.hardCapCheck(recs, { log: null });
    if (st.res) applyOff(st.res);
  }
  function applyOff(r) { if (st.off) { r.off = slim(st.off); classify(r); } return r; }
  async function loadBlk(file) {
    if (!file) return; st.err = '';
    try { useBlockBill(await file.text(), file.name); } catch (e) { st.err = 'Could not read the block bill: ' + e.message; }
    draw();
  }
  function setBill(table, name) { st.pick = {}; st.bill = { table, parsed: readBill(table, st.pick) }; st.billName = name; st.busy = ''; recompute(); }
  async function loadBill(file) {
    if (!file) return; st.busy = 'Reading ' + file.name + '…'; st.err = ''; draw();
    try {
      const buffer = await file.arrayBuffer();
      const sheets = /\.pdf$/i.test(file.name) ? await pdfAoa(buffer) : (await window.Compute.call('aoa', { buffer, name: file.name })).sheets;
      setBill(tableFromSheets(sheets), file.name);
    } catch (e) { st.busy = ''; st.bill = null; st.err = 'Could not read the bill: ' + e.message; }
    draw();
  }
  function useText(txt, name) {
    st.paste = txt; st.pasteOpen = true; st.err = '';
    try { setBill(tableFromText(txt), name || 'Typed units'); } catch (e) { st.bill = null; st.err = e.message; }
    draw();
  }
  function repick(k, v) {
    st.pick = Object.assign({}, st.pick, { [k]: v });
    try { st.bill.parsed = readBill(st.bill.table, st.pick); recompute(); } catch (e) { st.err = e.message; }
    draw();
  }
  function setS(k, v) { S.set({ settings: Object.assign({}, S.get().settings, { [k]: v }) }, 'settings'); recompute(); const o = root && root.querySelector('#en-out'); if (o) o.innerHTML = results(); const e = root && root.querySelector('.err'); if (e && !st.err) e.remove(); bindOut(); }
  function bindOut() {
    const $ = s => root && root.querySelector(s); if (!root) return;
    const pb = $('#en-pub'); if (pb) pb.onclick = publishToStudents;
    const x = $('#en-x'); if (x) x.onclick = () => download('hostelA_savings_by_day.csv', dayCsv());
    const oc = $('#en-offcsv'); if (oc) oc.onclick = () => download('hostelA_block_labels.csv', window.Offenders.toCsv(st.off));
    const cc = $('#en-capcsv'); if (cc) cc.onclick = () => download('hostelA_over_limit_days.csv', window.Offenders.capCsv(st.cap));
    const day = () => (st.day && st.res.days.some(x => x.date === st.day) ? st.day : st.res.worstDay);
    const dsel = $('#en-day'); if (dsel) dsel.onchange = () => { st.day = dsel.value; $('#en-dd').innerHTML = dayDetail(st.res, day(), st.mapFloor); };
    root.querySelectorAll('.pgw').forEach(w => { w.onclick = e => { const b = e.target.closest('[data-mf]'); if (!b || b.disabled) return; st.mapFloor = +b.dataset.mf; root.querySelectorAll('.pgw').forEach(x => { x.innerHTML = pager(st.res, st.mapFloor); }); $('#en-fm').innerHTML = floorMap(st.res, st.mapFloor); $('#en-dd').innerHTML = dayDetail(st.res, day(), st.mapFloor); }; });
  }
  function bind() {
    const $ = s => root.querySelector(s);
    const drop = (id, fn) => { const d = $('#dr-' + id); $('#f-' + id).onchange = e => { fn(e.target.files[0]); e.target.value = ''; };
      ['dragenter', 'dragover'].forEach(n => d.addEventListener(n, e => { e.preventDefault(); d.classList.add('over'); })); ['dragleave', 'drop'].forEach(n => d.addEventListener(n, e => { e.preventDefault(); d.classList.remove('over'); })); d.addEventListener('drop', e => fn(e.dataTransfer.files[0])); };
    drop('wifi', loadWifi); drop('bill', loadBill); drop('blk', loadBlk);
    root.querySelectorAll('[data-pk]').forEach(el => { el.onchange = () => repick(el.dataset.pk, el.value); });
    const pt = $('#en-paste'); if (pt) { pt.oninput = () => { st.paste = pt.value; }; $('#en-pu').onclick = () => useText(pt.value); }
    const sm = $('#en-sm'); if (sm) sm.onclick = async () => { try { const t = await (await fetch('sample-data/hostelA_electricity_bill_May2026.csv')).text(); const sheets = (await window.Compute.call('aoa', { buffer: new TextEncoder().encode(t).buffer, name: 'sample.csv' })).sheets; setBill(tableFromSheets(sheets), 'hostelA_electricity_bill_May2026.csv'); } catch (e) { st.err = 'Could not load the sample bill: ' + e.message; } draw(); };
    bindOut(); bindRem();
  }
  function mount(el) { scroller = el; el.innerHTML = '<div class="enw"></div>'; root = el.firstChild; draw(); ensureDemo(); loadRem(); }
  function unmount() { root = scroller = null; }
  return { pdfAoa, mount, unmount, analyze, classify, roomBreakdown, pubData, CATS, slim, useBlockBill, readBill, tableFromSheets, tableFromText, toISO, st, ensureDemo, monitorHtml, summaryCsv, dayCsv, result: () => st.res };
})();
