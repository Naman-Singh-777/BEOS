/* Synthetic sample data for Hostel A. It is random on every load, so the Savings tab has something to show before real files are added.
 * Wi-Fi: 12 sampled windows a day for each of the 464 rooms. Bill: one row per block per day, like the real block bill. */
window.Synth = (function () {
  const FLOORS = 8, PER = 58, BS = 8, DAYS = 31;
  const rnd = (a, b) => a + Math.random() * (b - a), pick = a => a[Math.floor(Math.random() * a.length)];
  const iso = ms => new Date(ms).toISOString().slice(0, 10);

  function make() {
    const t = new Date(), end = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - 864e5, days = [];
    for (let i = DAYS - 1; i >= 0; i--) days.push(end - i * 864e5);
    // how hot or busy each day was: a warming trend with some wobble, so the bill swings between quiet and peak days
    let w = rnd(0.55, 0.75); const dayF = days.map(ms => { w = Math.min(1.3, Math.max(0.5, w + rnd(-0.06, 0.1))); const wd = new Date(ms).getUTCDay(); return w * (wd === 0 || wd === 6 ? 0.96 : 1); });
    const nBlk = Math.ceil(PER / BS), blocks = [];
    for (let f = 1; f <= FLOORS; f++) for (let b = 1; b <= nBlk; b++) {
      const leaky = Math.random() < 0.16, size = Math.min(BS, PER - (b - 1) * BS);
      blocks.push({ f, b, size, habit: leaky ? rnd(0.15, 0.85) : 0.02, extra: rnd(3, 6), over: Math.random() < 0.06 ? 2 + Math.floor(Math.random() * 2) : 0 });
    }
    const wins = [], occ = new Map(), rows = [];
    const pPer = [0.8, 0.68, 0.88, 0.97];                                  // morning, afternoon, evening, night
    const overDays = new Map();
    blocks.forEach(bk => { if (bk.over) { const s = new Set(); while (s.size < bk.over) s.add(Math.floor(Math.random() * DAYS)); overDays.set(bk, s); } });
    blocks.forEach(bk => {
      const rooms = []; for (let k = 0; k < bk.size; k++) rooms.push(bk.f * 100 + (bk.b - 1) * BS + 1 + k);
      const pres = rooms.map(() => rnd(0.78, 1));
      days.forEach((ms, di) => {
        let on = 0, n = 0;
        rooms.forEach((room, ri) => {
          const away = Math.random() < 0.05, day = Math.floor(ms / 1000);
          let sum = 0;
          for (let p = 0; p < 4; p++) {
            const pr = away ? 0.02 : Math.min(0.99, pPer[p] * pres[ri] * rnd(0.85, 1.15));
            for (let k = 0; k < 3; k++) {
              const hours = p === 3 ? [23, 0, 1, 2, 3, 4] : [5 + p * 6, 6 + p * 6, 7 + p * 6, 8 + p * 6, 9 + p * 6, 10 + p * 6];
              const hh = hours[Math.floor(Math.random() * hours.length)], mm = Math.floor(Math.random() * 12) * 5, occd = Math.random() < pr;
              wins.push({ start: day + hh * 3600 + mm * 60, room: String(room), pred: occd ? 'OCCUPIED' : 'EMPTY' }); if (occd) sum++;
            }
          }
          on += sum / 12; n++;
        });
        const o = on / n, left = Math.random() < bk.habit, over = overDays.get(bk) && overDays.get(bk).has(di);
        let per = (4.5 + 9 * o + (left ? bk.extra * (1.1 - o) : 0)) * dayF[di] * rnd(0.93, 1.07);
        if (over) per = rnd(20.5, 25);
        rows.push({ Date: iso(ms), Floor: bk.f, Block: `F${bk.f}-B${bk.b}`, Rooms: `${rooms[0]}-${rooms[rooms.length - 1]}`, Room_Count: bk.size, Units_Consumed_kWh: +(per * bk.size).toFixed(1) });
      });
    });
    const heads = ['Date', 'Floor', 'Block', 'Rooms', 'Room_Count', 'Units_Consumed_kWh'];
    return { wifi: { summary: { windowMin: 5, rooms: FLOORS * PER, windows: wins.length }, wins }, table: { rows, heads, meta: [], sheet: 'synthetic', sheets: 1 } };
  }
  return { make };
})();
