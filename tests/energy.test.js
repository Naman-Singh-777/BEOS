// Savings maths: node --test tests/energy.test.js
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path');
global.window = { Store: {}, icon: () => '', V: { esc: s => String(s) } };
const J = f => require(path.join(__dirname, '..', 'js', f));
J('config.js'); J('energy.js');
const E = window.Energy, C = window.CFG;
const day = '2026-05-04', t0 = Date.parse(day + 'T05:00:00Z') / 1000;
// four 6 hour parts x 3 windows each; rooms 101-108 (one block) in each of two scenarios
const wins = occupiedParts => { const w = []; for (const room of ['101', '102', '103', '104', '105', '106', '107', '108']) for (let p = 0; p < 4; p++) for (let k = 0; k < 3; k++) w.push({ start: t0 + p * 6 * 3600 + k * 300, room, pred: occupiedParts[p] ? 'OCCUPIED' : 'EMPTY' }); return w; };
const run = (parts, units) => E.analyze({ summary: { windowMin: 5 }, wins: wins(parts) }, { daily: { [day]: units }, days: [day], gran: 'day' }, { rate: C.RATE_INR, N: C.HOSTEL_A.rooms, perFloor: 58, floors: 8, blockSize: 8, minMin: 15, ratedMax: C.BASELINE_UNITS });
const own = r => r.entries.find(e => e.own && e.floor === 1);

test('settings are the agreed ones', () => { assert.equal(C.RATE_INR, 10); assert.equal(C.BASELINE_UNITS, undefined); assert.equal(C.HOSTEL_A.rooms, 464); });
test('a block occupied all day wastes nothing', () => { const r = run([1, 1, 1, 1], 4640); assert.equal(own(r).waste, 0); assert.equal(own(r).flag, false); });
test('empty rooms that still draw the full share waste units', () => { const r = run([1, 0, 0, 0], 4640); const e = own(r); assert.ok(e.waste > 0); assert.ok(e.waste <= 8 * (4640 / 464) + 1e-6); assert.ok(Math.abs(e.rupees - e.waste * 10) < 1e-6); });
test('waste never negative and never above what the block used', () => { for (const parts of [[0, 0, 0, 0], [1, 0, 1, 0], [1, 1, 1, 0]]) { const e = own(run(parts, 3000)); assert.ok(e.waste >= 0 && e.waste <= 8 * (3000 / 464) + 1e-6); } });
test('more empty time never means less waste', () => { const a = own(run([1, 1, 1, 0], 4000)).waste, b = own(run([1, 0, 0, 0], 4000)).waste; assert.ok(b >= a); });
test('the baseline is the most a room used in a day in the bill, not a fixed number', () => { const r = run([1, 0, 0, 0], 464 * 40); assert.ok(Math.abs(r.baselineDay - 40) < 1e-9); const q = run([1, 0, 0, 0], 464 * 12); assert.ok(Math.abs(q.baselineDay - 12) < 1e-9); });

/* ---------- behaviour labels (from the block bill) ---------- */
J('offenders.js');
const O = window.Offenders, fs = require('fs'), data = f => fs.readFileSync(path.join(__dirname, '..', 'sample-data', f), 'utf8');
const withOff = () => { const r = JSON.parse(data('demo-hostelA.json')); r.off = E.slim(O.detect(O.parseCsv(data('hostelA_May2026_block_bill_detail.csv')), { log: null })); return E.classify(r); };
const demo = () => E.classify(JSON.parse(data('demo-hostelA.json')));
test('labels from the block bill land on every block: Normal 33, Watch 24, Repeat offender 7', () => {
  const r = withOff(), key = e => `F${e.floor}-B${e.blocks[0]}`;
  assert.deepEqual(r.cat.counts, { repeat: 7, watch: 24, normal: 33 });
  r.entries.forEach(e => { assert.equal(e.blocks.length, 1); assert.equal(e.cat, r.off.byUnit[key(e)].key, key(e)); assert.equal(e.offDays, r.off.byUnit[key(e)].flags_in_window); });
  assert.equal(r.entries.find(e => key(e) === 'F3-B5').cat, 'repeat'); assert.equal(r.entries.find(e => key(e) === 'F1-B8').cat, 'watch');
});
test('a group of several blocks takes the most serious label among them', () => {
  const byUnit = { 'F2-B1': { key: 'normal', flags_in_window: 1 }, 'F2-B2': { key: 'repeat', flags_in_window: 6 }, 'F2-B3': { key: 'watch', flags_in_window: 3 } };
  const r = E.classify({ entries: [{ floor: 2, blocks: [1, 2, 3] }, { floor: 2, blocks: [1] }, { floor: 2, blocks: [9] }], off: { summary: { 'Repeat offender': 1, Watch: 1, Normal: 1, total: 3 }, byUnit } });
  assert.deepEqual(r.entries.map(e => e.cat), ['repeat', 'normal', null]); assert.equal(r.entries[0].offDays, 6);
});
test('without a block bill nothing is labelled', () => {
  const r = demo(); r.entries.forEach(e => assert.equal(e.cat, null)); assert.deepEqual(r.cat.counts, { repeat: 0, watch: 0, normal: 0 });
});
test('the published result carries the label, flag dates, streak, average use and block maximum', () => {
  const r = withOff(), p = E.pubData(r), b = (f, k) => p.blocks.find(x => x.f === f && x.b === k);
  assert.equal(p.blocks.length, 64);
  const x = b(3, 5); assert.equal(x.c, 'repeat'); assert.equal(x.od, 7); assert.equal(x.ks, true); assert.deepEqual(x.fd.map(d => +d.slice(8)), [4, 8, 9, 10, 13, 25, 28]);
  assert.equal(x.cap, +(r.baselineDay * 8).toFixed(1)); assert.equal(b(1, 8).cap, +(r.baselineDay * 2).toFixed(1));
  assert.ok(x.u > 0 && x.u < x.cap, String(x.u)); assert.equal(x.u, +r.off.byUnit['F3-B5'].avg_units_per_day.toFixed(1));
  assert.deepEqual(p.win, { from: '2026-05-02', to: '2026-05-31', days: 30 }); assert.deepEqual(p.fault, []);
  assert.equal(p.occ.date, r.cols.to); assert.ok(Object.keys(p.occ.rooms).length > 400); Object.values(p.occ.rooms).forEach(v => assert.ok(v >= 0 && v <= 100));
  assert.equal(E.pubData(demo()).win, undefined, 'no block bill, no labels');
});
test('room breakdown: billed shares add up and waste goes to the emptiest rooms', () => {
  const r = demo(), e = r.entries.find(x => x.own && x.nRooms === 8 && r.rooms.filter(q => q.floor === x.floor && q.block === x.blocks[0]).length === 8);
  assert.ok(e, 'a fully sampled block exists in the demo'); const rows = E.roomBreakdown(r, e);
  assert.equal(rows.length, 8); const wasted = rows.reduce((s, a) => s + a.waste, 0);
  assert.ok(wasted <= e.waste + 1e-6 && wasted > e.waste * 0.9, `${wasted} vs ${e.waste}`);
  rows.forEach(a => { assert.ok(a.waste >= 0 && a.waste <= a.billed + 1e-9 && a.used >= -1e-9 && a.occH >= 0 && a.occH <= 24 && a.emptyDays <= a.n); assert.ok(Math.abs(a.rupees - a.waste * r.rate) < 1e-6); });
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].waste >= rows[i].waste);
  assert.equal(E.roomBreakdown(r, { own: false, blocks: [1] }), null, 'floors judged from a sample have no room table');
});
