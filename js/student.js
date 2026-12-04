/* Student dashboard: one electrical block (8 rooms on a floor) and nothing else. Data comes from /api/student/block. */
window.Student = (function () {
  const I = window.icon, C = window.CFG;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (n, d) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d });
  const st = { day: '', month: '' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monLabel = k => MON[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4), dm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
  const sum = (a, i) => a.reduce((s, r) => s + r[i], 0);
  const kp = (cls, icon, v, label, sub) => `<div class="kp ${cls}"><div class="kh">${I(icon, 15)}<span>${label}</span></div><b>${v}</b><small>${sub}</small></div>`;

  function chart(days) {
    const W = 640, H = 220, pl = 44, pt = 10, pb = 26, max = Math.max(...days.map(d => d[1]), 1), top = Math.ceil(max / 10) * 10 || 10, bw = (W - pl - 6) / days.length;
    const y = v => H - pb - (H - pt - pb) * v / top, step = Math.ceil(days.length / 8);
    const grid = [0, 1, 2, 3, 4].map(i => { const v = top * i / 4; return `<line x1="${pl}" x2="${W - 6}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${pl - 6}" y="${y(v) + 3.5}" text-anchor="end" class="tx">${nf(v)}</text>`; }).join('');
    const bars = days.map((d, i) => { const x = pl + i * bw + bw * .12, w = Math.max(1, bw * .76), tip = `${d[0]}: ${nf(d[1], 1)} units used, about ${nf(d[2], 1)} wasted`;
      return `<rect x="${x}" y="${y(d[1])}" width="${w}" height="${Math.max(0, H - pb - y(d[1]))}" rx="1.5" class="b1"><title>${tip}</title></rect>${d[2] > 0.05 ? `<rect x="${x}" y="${y(d[2])}" width="${w}" height="${Math.max(0, H - pb - y(d[2]))}" rx="1.5" class="b2"><title>${tip}</title></rect>` : ''}`; }).join('');
    const labs = days.map((d, i) => (i % step === 0 ? `<text x="${pl + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" class="tx">${dm(d[0])}</text>` : '')).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Units used and wasted by your block each day">${grid}${bars}${labs}</svg>`;
  }

  const CATS = {
    repeat: { cls: 'r', icon: 'triangle-alert', t: 'Repeat offender', d: n => `Your block kept electricity running that your rooms' occupancy does not explain, on ${n} days. Switch off lights, fans and chargers when you leave the room.` },
    average: { cls: 'a', icon: 'activity', t: 'Averager', d: () => 'Your block is close to the hostel average. A little more switching off would move it into the outstanding group.' },
    good: { cls: 'g', icon: 'leaf', t: 'Outstanding hosteler', d: () => 'Your block wasted less than the hostel average. Thank you, keep it up.' },
  };
  function html(d) {
    const b = d.block, head = `<div class="card glass stu-head"><div class="kh">${I('building-2', 18)}<span>My block</span></div><h2>Floor ${b.floor} · Block ${b.index}</h2><p class="d">Rooms ${esc(b.rooms)} are wired to the same electricity supply. Your room is ${esc(d.room || '')}.</p></div>`;
    if (!d.published) return head + `<div class="empty glass">${I('clock', 18)}The administrators have not published results yet. Check back soon.</div>`;
    const m = d.meta, days = d.days, rate = m.rate;
    if (!days.length) return head + `<div class="empty glass">${I('info', 18)}No readings were published for your block.</div>`;
    const used = sum(days, 1), waste = sum(days, 2), months = [...new Set(days.map(x => x[0].slice(0, 7)))];
    if (!days.some(x => x[0] === st.day)) st.day = days.reduce((a, x) => (x[2] > a[2] ? x : a), days[0])[0];
    if (!months.includes(st.month)) st.month = months[months.length - 1];
    const dd = days.find(x => x[0] === st.day), mm = days.filter(x => x[0].startsWith(st.month)), mw = sum(mm, 2), max = C.BASELINE_UNITS * b.nRooms;
    return `${head}${m.demo ? `<div class="note demo-note">${I('flask-conical', 15)}<span>These are <b>sample results</b> made from synthetic data, not real meter readings.</span></div>` : ''}
      <div class="kpis">
        ${kp('t', 'zap', nf(used), 'Electricity consumed', `units by your block, ${dm(m.from)} to ${dm(m.to)}`)}
        ${kp('r', 'triangle-alert', nf(waste), 'Electricity wasted', `units, ${nf(used ? 100 * waste / used : 0, 1)}% of what your block used`)}
        ${kp('g', 'indian-rupee', '₹' + nf(waste * rate), 'Potential savings', `${nf(waste)} units × ₹${nf(rate, 2)} if none had been wasted`)}
      </div>
      ${d.cat && CATS[d.cat] ? `<div class="card glass catcard ${CATS[d.cat].cls}"><h3>${I(CATS[d.cat].icon, 19)}${CATS[d.cat].t}</h3><p class="d" style="margin:0">${CATS[d.cat].d(d.offDays)}</p></div>` : ''}
      <div class="card glass"><h3>${I('calendar-days', 19)}Daily wastage</h3><select class="field" id="stu-day" style="max-width:220px" aria-label="Day">${days.map(x => `<option value="${x[0]}" ${x[0] === st.day ? 'selected' : ''}>${x[0]}</option>`).join('')}</select>
        <div class="big2"><b>${nf(dd[2], 1)}</b><span>units wasted on ${dm(dd[0])}</span></div><p class="note">Used ${nf(dd[1], 1)} units that day · rooms occupied about ${dd[3]}% of the time · ₹${nf(dd[2] * rate)} wasted.</p></div>
      <div class="card glass"><h3>${I('chart-column', 19)}Monthly wastage</h3><select class="field" id="stu-mon" style="max-width:220px" aria-label="Month">${months.map(k => `<option value="${k}" ${k === st.month ? 'selected' : ''}>${monLabel(k)}</option>`).join('')}</select>
        <div class="big2"><b>${nf(mw, 1)}</b><span>units wasted in ${monLabel(st.month)}</span></div><p class="note">Your block used ${nf(sum(mm, 1))} units in ${monLabel(st.month)} (${mm.length} day${mm.length === 1 ? '' : 's'}). That wasted electricity cost about ₹${nf(mw * rate)}.</p></div>
      <div class="card glass full"><h3>${I('chart-column', 19)}Your block, day by day</h3><p class="d">Units used by your block each day. The red part is the estimated waste.</p>${chart(days)}<div class="lgd"><span><i class="b1"></i>Units used</span><span><i class="b2"></i>Estimated waste</span></div></div>`;
  }
  return { html, setDay: v => { st.day = v; }, setMonth: v => { st.month = v; } };
})();
