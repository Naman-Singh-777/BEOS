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
