// Repeat-offender detection: node --test tests/offenders.test.js
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path'), fs = require('fs');
global.window = {};
const J = f => require(path.join(__dirname, '..', 'js', f));
J('config.js'); J('offenders.js');
const O = window.Offenders, K = window.CFG.OFFENDER, quiet = { log: null };
const may = fs.readFileSync(path.join(__dirname, '..', 'sample-data', 'hostelA_May2026_block_bill_detail.csv'), 'utf8');
const recs = () => O.parseCsv(may);

/* small builders: a hostel of `n` 8-room blocks, one value per block per day */
const rec = (date, block, units, rooms = 8) => ({ Date: date, Day: '', Floor: String((/^F(\d)/.exec(block) || [])[1] || 1), Block: block, Rooms: '', Room_Count: String(rooms), Units_Consumed_kWh: String(units) });
const dd = n => `${n}-May-2026`;
const grid = (days, perDay) => { const out = []; for (let d = 1; d <= days; d++) Object.entries(perDay(d)).forEach(([b, u]) => out.push(rec(dd(d), b, u))); return out; };
const NAMES = ['F1-B1', 'F1-B2', 'F1-B3', 'F1-B4', 'F1-B5', 'F1-B6', 'F1-B7', 'F1-B8', 'F1-B9', 'F1-B10'];
const flat = (d, hot = {}) => Object.fromEntries(NAMES.map(b => [b, hot[b] != null ? hot[b] : 80]));   // 80 units over 8 rooms = 10 a room

test('settings come from config', () => {
  assert.deepEqual([K.RATIO_THRESHOLD, K.WINDOW_DAYS, K.WATCH_MIN, K.REPEAT_MIN, K.FAULT_SHARE, K.HARD_CAP_PER_ROOM], [1.2, 30, 3, 5, 0.3, 20]);
});

/* ---------- the May 2026 file ---------- */
test('May 2026: 64 blocks, Normal 33, Watch 24, Repeat offender 7, window 2 to 31 May', () => {
  const r = O.detect(recs(), quiet);
  assert.equal(r.blocks.length, 64);
  assert.deepEqual(r.summary, { Normal: 33, Watch: 24, 'Repeat offender': 7, total: 64 });
  assert.deepEqual([r.window.start, r.window.end], ['2026-05-02', '2026-05-31']);
  assert.equal(r.skipped.length, 0);
});
test('May 2026: no system-fault dates, busiest day flags 21.9% of blocks', () => {
  const r = O.detect(recs(), quiet);
  assert.deepEqual(r.fault_dates, []);
  assert.ok(Math.abs(r.max_flagged_share - 14 / 64) < 1e-12, r.max_flagged_share);
});
test('May 2026: repeat offenders, their flag counts and dates', () => {
  const r = O.detect(recs(), quiet), rep = r.blocks.filter(b => b.key === 'repeat'), m = Object.fromEntries(rep.map(b => [b.unit, b.flags_in_window]));
  assert.deepEqual(m, { 'F2-B7': 5, 'F3-B4': 5, 'F3-B5': 7, 'F4-B5': 5, 'F5-B3': 5, 'F5-B5': 6, 'F7-B4': 5 });
  const days = id => r.byUnit[id].flagged_dates.map(d => +d.slice(8));
  assert.deepEqual(days('F3-B5'), [4, 8, 9, 10, 13, 25, 28]);
  assert.deepEqual(days('F5-B5'), [3, 9, 16, 19, 21, 22]);
});
test('May 2026: Watch blocks with 4 flags', () => {
  const r = O.detect(recs(), quiet);
  assert.deepEqual(r.blocks.filter(b => b.flags_in_window === 4).map(b => b.unit).sort(), ['F1-B8', 'F2-B3', 'F3-B3', 'F3-B7', 'F4-B6', 'F5-B7', 'F6-B3', 'F6-B6', 'F8-B6']);
  assert.ok(r.blocks.filter(b => b.key === 'watch').every(b => b.flags_in_window === 3 || b.flags_in_window === 4));
  assert.ok(r.blocks.filter(b => b.key === 'normal').every(b => b.flags_in_window <= 2));
});
test('May 2026: consecutive streak is its own flag (F3-B5 flagged 8, 9, 10 May)', () => {
  const r = O.detect(recs(), quiet);
  assert.equal(r.byUnit['F3-B5'].consecutive_flag_streak, true); assert.equal(r.byUnit['F3-B5'].longest_streak, 3);
  assert.equal(r.byUnit['F5-B5'].consecutive_flag_streak, false);   // 21 and 22 May is only two in a row
  r.blocks.forEach(b => { assert.equal(typeof b.consecutive_flag_streak, 'boolean'); assert.equal(b.consecutive_flag_streak, b.longest_streak >= 3); });
});
test('May 2026: hard cap of 20 units a room is a separate check', () => {
  const list = O.hardCapCheck(recs(), quiet);
  assert.equal(list.length, 14);
  const top = list.reduce((a, b) => (b.units_per_room > a.units_per_room ? b : a));
  assert.deepEqual([top.unit, top.units, top.room_count, top.date], ['F8-B5', 173, 8, '2026-05-22']); assert.equal(+top.units_per_room.toFixed(1), 21.6);
  assert.equal(list.filter(x => x.date === '2026-05-22').length, 12);
  assert.deepEqual(list.filter(x => x.date !== '2026-05-22').map(x => x.unit + x.date).sort(), ['F1-B72026-05-21', 'F4-B32026-05-21']);   // the file has two more on 21 May
  list.forEach(x => assert.equal(x.limit, 20 * x.room_count));
  assert.equal(list.find(x => x.unit === 'F3-B8').limit, 40);
  // independent of the labels: the check gives the same rows whatever the detector says
  O.detect(recs(), Object.assign({ config: { RATIO_THRESHOLD: 5 } }, quiet)); assert.equal(O.hardCapCheck(recs(), quiet).length, 14);
});
test('May 2026: the table, summary and CSV export agree', () => {
  const r = O.detect(recs(), quiet), lines = O.toCsv(r).trim().split('\n');
  assert.equal(lines[0], 'Block,Floor,Rooms,flags_in_window,label,flagged_dates,consecutive_flag_streak'); assert.equal(lines.length, 65);
  assert.ok(lines.includes('F3-B5,3,333-340,7,Repeat offender,4 May 2026 (Mon); 8 May 2026 (Fri); 9 May 2026 (Sat); 10 May 2026 (Sun); 13 May 2026 (Wed); 25 May 2026 (Mon); 28 May 2026 (Thu),True'), 'dates are text with the weekday, so Excel does not turn them into numbers');
  assert.equal(O.pretty('2026-05-22'), '22 May 2026 (Fri)'); const cap = O.capCsv(O.hardCapCheck(recs(), quiet)).split('\n'); assert.equal(cap[0], 'Date,Block,Floor,Rooms,Room_Count,Units,Units_per_room,Limit_units'); assert.ok(cap.some(l => l.startsWith('21 May 2026 (Thu),F1-B7,1,')));
  assert.ok(lines.includes('F1-B1,1,0,Normal,,False') || lines.some(l => l.startsWith('F1-B1,1,')));
  assert.ok(O.capCsv(O.hardCapCheck(recs(), quiet)).split('\n')[0].startsWith('Date,Block'));
});

/* ---------- the rules, on small inputs ---------- */
test('a block above 1.2 times the median is flagged, one at exactly 1.2 is not', () => {
  // median of 10 blocks is 10 a room; 96/8 = 12 a room is exactly 1.2 times and 97/8 is above
  const r = O.detect(grid(1, () => flat(1, { 'F1-B1': 96, 'F1-B2': 97 })), quiet);
  assert.equal(r.byUnit['F1-B1'].flags_in_window, 0, 'ties are not flagged'); assert.equal(r.byUnit['F1-B2'].flags_in_window, 1);
});
test('units per room, not units, so a two-room block is comparable', () => {
  const rows = []; for (const b of NAMES) rows.push(rec(dd(1), b, 80));
  rows.push(rec(dd(1), 'F1-B11', 25, 2));            // 12.5 a room against a median of 10: flagged
  rows.push(rec(dd(1), 'F1-B12', 20, 2));            // 10 a room: not flagged although it is far below 80 units
  const r = O.detect(rows, quiet); assert.equal(r.byUnit['F1-B11'].flags_in_window, 1); assert.equal(r.byUnit['F1-B12'].flags_in_window, 0);
});
test('labels switch at 3 and 5 flags and follow the config', () => {
  const mk = n => grid(n, d => flat(d, { 'F1-B1': 120 }));            // B1 flagged on every day
  [[2, 'Normal'], [3, 'Watch'], [4, 'Watch'], [5, 'Repeat offender'], [6, 'Repeat offender']].forEach(([n, l]) => assert.equal(O.detect(mk(n), quiet).byUnit['F1-B1'].label, l, n + ' flags'));
  assert.equal(O.detect(mk(2), Object.assign({ config: { WATCH_MIN: 2 } }, quiet)).byUnit['F1-B1'].label, 'Watch');
  assert.equal(O.detect(mk(4), Object.assign({ config: { REPEAT_MIN: 4 } }, quiet)).byUnit['F1-B1'].label, 'Repeat offender');
});
test('the window is the last 30 days and includes the latest day', () => {
  const rows = grid(31, d => flat(d, { 'F1-B1': d === 1 ? 120 : 80 }));   // flagged on 1 May only
  assert.equal(O.detect(rows, quiet).byUnit['F1-B1'].flags_in_window, 0, '1 May is outside 2 to 31 May');
  const rows2 = grid(31, d => flat(d, { 'F1-B1': d === 2 || d === 31 ? 120 : 80 }));
  const r = O.detect(rows2, quiet); assert.equal(r.byUnit['F1-B1'].flags_in_window, 2); assert.deepEqual(r.byUnit['F1-B1'].flagged_dates, ['2026-05-02', '2026-05-31']);
  assert.equal(O.detect(rows2, Object.assign({ config: { WINDOW_DAYS: 7 } }, quiet)).byUnit['F1-B1'].flags_in_window, 1);
});
test('three flagged days in a row set the streak, a gap does not', () => {
  const run = days => O.detect(grid(10, d => flat(d, { 'F1-B1': days.includes(d) ? 120 : 80 })), quiet).byUnit['F1-B1'];
  assert.equal(run([3, 4, 5]).consecutive_flag_streak, true); assert.equal(run([3, 4, 6]).consecutive_flag_streak, false);
  assert.equal(run([3, 4, 5, 6]).longest_streak, 4);
});
test('system-fault guard: a date with more than 30% flagged is excluded and listed', () => {
  // on day 3, 4 of 10 blocks (40%) are high; on the other days one block is high
  const rows = grid(6, d => { const hot = {}; if (d === 3) ['F1-B1', 'F1-B2', 'F1-B3', 'F1-B4'].forEach(b => (hot[b] = 120)); else if (d !== 3) hot['F1-B1'] = 120; return flat(d, hot); });
  const r = O.detect(rows, quiet);
  assert.deepEqual(r.fault_dates, ['2026-05-03']);
  assert.equal(r.byUnit['F1-B2'].flags_in_window, 0, 'its only flag was on the fault date'); assert.equal(r.byUnit['F1-B1'].flags_in_window, 5, 'B1 loses the fault day only');
  assert.ok(r.log.some(m => m.includes('2026-05-03')));
  // exactly 30% is not a fault
  const r30 = O.detect(grid(1, d => flat(d, { 'F1-B1': 120, 'F1-B2': 120, 'F1-B3': 120 })), quiet); assert.deepEqual(r30.fault_dates, []);
});

/* ---------- edge cases ---------- */
test('empty file gives an empty result and no crash', () => {
  for (const input of ['', '\n', 'Date,Day,Floor,Block,Rooms,Room_Count,Units_Consumed_kWh\n']) {
    const r = O.run(input, quiet); assert.equal(r.blocks.length, 0); assert.deepEqual(r.summary, { Normal: 0, Watch: 0, 'Repeat offender': 0, total: 0 }); assert.deepEqual(r.fault_dates, []); assert.equal(r.window, null);
  }
  assert.equal(O.hardCapCheck([], quiet).length, 0); assert.equal(O.toCsv(O.detect([], quiet)).trim(), 'Block,Floor,Rooms,flags_in_window,label,flagged_dates,consecutive_flag_streak');
});
test('a block missing on some dates is judged on the dates it has', () => {
  const rows = grid(6, d => { const o = flat(d, { 'F1-B1': 120 }); if (d % 2 === 0) delete o['F1-B1']; return o; });   // present on 1, 3, 5
  const r = O.detect(rows, quiet); assert.equal(r.byUnit['F1-B1'].flags_in_window, 3); assert.equal(r.byUnit['F1-B1'].days_seen, 3); assert.equal(r.byUnit['F1-B1'].label, 'Watch');
  assert.equal(r.byUnit['F1-B2'].days_seen, 6);
  const gone = O.detect(grid(31, d => { const o = flat(d, { 'F1-B1': 120 }); if (d > 1) delete o['F1-B1']; return o; }), quiet);   // last seen long before the window: still listed, no flags
  assert.equal(gone.byUnit['F1-B1'].flags_in_window, 0); assert.equal(gone.blocks.length, 10);
});
test('fewer days than the window still works', () => {
  const r = O.detect(grid(4, d => flat(d, { 'F1-B1': 120 })), quiet);
  assert.equal(r.byUnit['F1-B1'].flags_in_window, 4); assert.equal(r.byUnit['F1-B1'].label, 'Watch'); assert.equal(r.window.covers_full_window, false); assert.equal(r.window.dates_in_data, 4);
  assert.equal(O.detect(grid(1, () => flat(1)), quiet).summary.Normal, 10);
});
test('Room_Count of 0 skips the row and logs it', () => {
  const lines = []; const rows = grid(3, d => flat(d)); rows.push(rec(dd(2), 'F1-B20', 50, 0)); rows.push(Object.assign(rec(dd(3), 'F1-B21', 50), { Room_Count: '' }));
  const r = O.detect(rows, { log: m => lines.push(m) });
  assert.equal(r.skipped.length, 2); assert.equal(r.blocks.length, 10); assert.ok(!r.byUnit['F1-B20']);
  assert.ok(lines.some(m => /skipped/.test(m) && /Room_Count|room_count/.test(m)), lines.join('|')); assert.deepEqual(r.log, lines);
  assert.equal(O.hardCapCheck([rec(dd(1), 'F1-B1', 500, 0)], quiet).length, 0, 'no division by zero in the cap check');
});
test('bad rows are skipped, not guessed', () => {
  const rows = grid(2, d => flat(d)); rows.push(Object.assign(rec(dd(1), 'F1-B1', 80), { Date: '31-Feb-2026' }), Object.assign(rec(dd(1), 'F1-B2', 80), { Units_Consumed_kWh: 'abc' }), Object.assign(rec(dd(1), 'F1-B3', 80), { Block: '' }));
  const r = O.detect(rows, quiet); assert.equal(r.skipped.length, 3); assert.equal(r.blocks.length, 10);
});
test('dates read like 1-May-2026 and 2026-05-01 only', () => {
  assert.equal(O.parseDate('1-May-2026'), '2026-05-01'); assert.equal(O.parseDate('31-May-2026'), '2026-05-31'); assert.equal(O.parseDate('2026-05-01'), '2026-05-01');
  assert.equal(O.parseDate('31-Foo-2026'), null); assert.equal(O.parseDate('30-Feb-2026'), null); assert.equal(O.parseDate(''), null);
});
test('CSV reader copes with BOM, CRLF, quotes and blank lines', () => {
  const t = O.parseCsv('﻿Date,Block,Note\r\n1-May-2026,F1-B1,"a, b"\r\n\r\n2-May-2026,F1-B2,"say ""hi"""\r\n');
  assert.deepEqual(t, [{ Date: '1-May-2026', Block: 'F1-B1', Note: 'a, b' }, { Date: '2-May-2026', Block: 'F1-B2', Note: 'say "hi"' }]);
});

/* ---------- the unit is a parameter ---------- */
test('room-level readings use the same rules, each room against the median room', () => {
  const rows = []; for (let d = 1; d <= 5; d++) for (let i = 1; i <= 10; i++) rows.push({ Date: dd(d), Floor: '1', Room: '1' + String(i).padStart(2, '0'), Block: 'F1-B1', Units_Consumed_kWh: i === 1 ? '15' : '10' });
  const r = O.detect(rows, Object.assign({ unit: 'room' }, quiet));
  assert.equal(r.unit, 'room'); assert.equal(r.byUnit['101'].flags_in_window, 5); assert.equal(r.byUnit['101'].label, 'Repeat offender'); assert.equal(r.byUnit['102'].label, 'Normal');
  assert.ok(O.toCsv(r).startsWith('Room,Floor,'));
  assert.throws(() => O.detect([], { unit: 'student' }), /Unknown unit/);
  // against its own block: a room that is high for its block is flagged even if the hostel median is higher
  const mix = []; for (let d = 1; d <= 3; d++) { ['A', 'B'].forEach((blk, bi) => { for (let i = 1; i <= 4; i++) mix.push({ Date: dd(d), Room: blk + i, Block: blk, Floor: '1', Units_Consumed_kWh: String((bi ? 20 : 5) * (blk + i === 'A1' ? 1.5 : 1)) }); }); }
  assert.equal(O.detect(mix, Object.assign({ unit: 'room' }, quiet)).byUnit.A1.flags_in_window, 0, 'hostel-wide median hides it');
  assert.equal(O.detect(mix, Object.assign({ unit: 'room', peerBy: 'Block' }, quiet)).byUnit.A1.flags_in_window, 3, 'block median shows it');
});
