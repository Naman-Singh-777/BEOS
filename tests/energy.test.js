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

test('settings are the agreed ones', () => { assert.equal(C.RATE_INR, 10); assert.equal(C.BASELINE_UNITS, 28); assert.equal(C.HOSTEL_A.rooms, 464); });
test('a block occupied all day wastes nothing', () => { const r = run([1, 1, 1, 1], 4640); assert.equal(own(r).waste, 0); assert.equal(own(r).flag, false); });
test('empty rooms that still draw the full share waste units', () => { const r = run([1, 0, 0, 0], 4640); const e = own(r); assert.ok(e.waste > 0); assert.ok(e.waste <= 8 * (4640 / 464) + 1e-6); assert.ok(Math.abs(e.rupees - e.waste * 10) < 1e-6); });
test('waste never negative and never above what the block used', () => { for (const parts of [[0, 0, 0, 0], [1, 0, 1, 0], [1, 1, 1, 0]]) { const e = own(run(parts, 3000)); assert.ok(e.waste >= 0 && e.waste <= 8 * (3000 / 464) + 1e-6); } });
test('more empty time never means less waste', () => { const a = own(run([1, 1, 1, 0], 4000)).waste, b = own(run([1, 0, 0, 0], 4000)).waste; assert.ok(b >= a); });
test('baseline is capped at 28 units a room a day', () => { const r = run([1, 0, 0, 0], 464 * 40); assert.ok(r.baselineDay <= 28 + 1e-9); });

/* ---------- behaviour categories ---------- */
const demo = () => E.classify(JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'sample-data', 'demo-hostelA.json'), 'utf8')));
test('every block with data lands in exactly one category and the counts add up', () => {
  const r = demo(), withData = r.entries.filter(e => e.days);
  assert.ok(withData.every(e => ['repeat', 'average', 'good'].includes(e.cat)));
  assert.equal(r.cat.counts.repeat + r.cat.counts.average + r.cat.counts.good, withData.reduce((s, e) => s + e.nBlocks, 0));
  assert.ok(r.cat.counts.repeat > 0 && r.cat.counts.average > 0 && r.cat.counts.good > 0, JSON.stringify(r.cat.counts));
});
test('step 1 compares with the hostel average, step 2 needs 7+ high days', () => {
  const r = demo(), M = r.cat.avgExcess, K = E.CAT; assert.ok(M > 0);
  r.entries.filter(e => e.days).forEach(e => {
    const high = Object.values(e.e).filter(v => v >= K.OFFENCE_FRAC).length, near = e.waste / (e.nRooms * e.days) >= K.NEAR_AVG * M;
    assert.equal(e.cat, !near ? 'good' : high >= K.OFFENCE_DAYS ? 'repeat' : 'average', e.label);
    assert.equal(e.offDays, high);
  });
  assert.deepEqual([E.CAT.NEAR_AVG, E.CAT.OFFENCE_DAYS], [0.9, 7]);
});
test('no waste anywhere means everyone is outstanding, not average', () => {
  const r = E.classify({ entries: [{ days: 5, waste: 0, nRooms: 8, nBlocks: 1, e: { a: 0 } }, { days: 5, waste: 0, nRooms: 8, nBlocks: 1, e: {} }], rate: 10 });
  assert.deepEqual(r.entries.map(e => e.cat), ['good', 'good']);
});
test('a block just under the average is good, just at 90% of it is not', () => {
  const mk = (waste, off) => ({ days: 10, waste, nRooms: 8, nBlocks: 1, e: Object.fromEntries(Array.from({ length: off }, (_, i) => ['d' + i, 0.5])) });
  const r = E.classify({ entries: [mk(80, 0), mk(80, 0), mk(72, 0), mk(71, 0), mk(200, 7), mk(200, 6)], rate: 10 });
  const M = r.cat.avgExcess; assert.ok(M > 0);
  const near = r.entries.map(e => e.waste / 80 >= 0.9 * (r.entries.reduce((s, x) => s + x.waste, 0) / r.entries.length / 80));
  assert.deepEqual(r.entries.map(e => e.cat), r.entries.map((e, i) => (!near[i] ? 'good' : e.offDays >= 7 ? 'repeat' : 'average')));
  assert.equal(r.entries[4].cat, 'repeat'); assert.equal(r.entries[5].cat, 'average'); assert.equal(r.entries[3].cat, 'good');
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
