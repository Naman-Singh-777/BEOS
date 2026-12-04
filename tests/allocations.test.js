// The three administrator test rooms still fit their roles in the sample data: node --test tests/allocations.test.js
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path'), fs = require('fs');
global.window = { Store: {}, icon: () => '', V: { esc: s => String(s) } };
const J = f => require(path.join(__dirname, '..', 'js', f)); J('config.js'); J('offenders.js'); J('energy.js');
const { loadRoster, blockOf, DEFAULT_ADMINS } = require('../server/server.js'), N = require('../server/notify.js');
const data = f => fs.readFileSync(path.join(__dirname, '..', 'sample-data', f), 'utf8');
const roster = loadRoster(fs.readFileSync(path.join(__dirname, '..', 'server', 'roster', 'hostelA-roster.csv'), 'utf8'), DEFAULT_ADMINS);
const r = JSON.parse(data('demo-hostelA.json')); r.off = window.Energy.slim(window.Offenders.detect(window.Offenders.parseCsv(data('hostelA_May2026_block_bill_detail.csv')), { log: null })); window.Energy.classify(r);
const pub = window.Energy.pubData(r), rcs = Object.fromEntries(N.recipients(pub, roster.map, blockOf).map(x => [x.email, x]));

test('akansal_be23: an unoccupied room in a repeat offender block gets the three-a-day reminder', () => {
  const x = rcs['akansal_be23@thapar.edu']; assert.equal(x.room, '334'); assert.equal(x.label, 'repeat'); assert.equal(x.unoccupied, true); assert.equal(x.kind, 'repeat_empty'); assert.deepEqual(N.SLOTS_BY_KIND[x.kind], [0, 1, 2]);
});
test('nsingh1_be23: a room in a block with no action gets the keep-it-up mail', () => {
  const x = rcs['nsingh1_be23@thapar.edu']; assert.equal(x.room, '108'); assert.equal(x.label, 'normal'); assert.equal(x.kind, 'normal');
  const m = N.compose(x, pub); assert.match(m.text, /units a day/); assert.match(m.text, /keep it up/i);
});
test('ananyasingh1852004: an occupied room in a watch block gets the save-electricity mail', () => {
  const x = rcs['ananyasingh1852004@gmail.com']; assert.equal(x.room, '224'); assert.equal(x.label, 'watch'); assert.equal(x.unoccupied, false); assert.ok(x.occPct >= N.EMPTY_BELOW); assert.equal(x.kind, 'alert_all');
  assert.ok(N.compose(x, pub).text.includes(N.SAVE_LINE));
});
test('every student in the sample gets one of the four mails, in the right block', () => {
  const all = N.recipients(pub, roster.map, blockOf); assert.equal(all.length, 928); assert.ok(all.every(x => x.kind));
  const by = {}; all.forEach(x => { by[x.kind] = (by[x.kind] || 0) + 1; }); assert.equal(by.repeat_empty + by.alert_all + by.watch_empty + by.normal, 928);
  assert.ok(by.repeat_empty > 0 && by.watch_empty > 0 && by.alert_all > 0 && by.normal > 0, JSON.stringify(by));
  all.filter(x => x.label === 'repeat').forEach(x => assert.equal(x.kind, x.unoccupied ? 'repeat_empty' : 'alert_all'));
  all.filter(x => x.label === 'watch').forEach(x => assert.equal(x.kind, x.unoccupied ? 'watch_empty' : 'alert_all'));
});
