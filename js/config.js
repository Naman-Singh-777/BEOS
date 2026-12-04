/* Static campus configuration and the hostel list. */
window.CFG = (function () {
  const FLOORS = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor'];
  // Hostels of Thapar Institute (names as listed on the institute's hostel pages)
  const HOSTELS = [
    ['Agira Hall', 'Hostel-A', 'Boys'], ['Amritam Hall', 'Hostel-B', 'Boys'], ['Prithvi Hall', 'Hostel-C', 'Boys'], ['Neeram Hall', 'Hostel-D', 'Boys'],
    ['Vyan Hall', 'Hostel-H', 'Boys'], ['Tejas Hall', 'Hostel-J', 'Boys'], ['Ambaram Hall', 'Hostel-K', 'Boys'], ['Viyat Hall', 'Hostel-L', 'Boys'],
    ['Anantam Hall', 'Hostel-M', 'Boys'], ['Vyom Hall', 'Hostel-O', 'Boys'], ['Hostel-FRF/G', '', 'Boys'],
    ['Vasudha Hall - Block E', 'Hostel-E', 'Girls'], ['Vasudha Hall - Block G', 'Hostel-G', 'Girls'], ['Ira Hall', 'Hostel-I', 'Girls'],
    ['Ananta Hall', 'Hostel-N', 'Girls'], ['Dhriti Hall', 'Hostel-PG', 'Girls'], ['Vahni Hall', 'Hostel-Q', 'Girls'], ['Pavani Hall', 'PG-2', 'Girls'],
  ].map(([name, alias, wing]) => ({ name, alias, wing }));
  // floor guards (the same crew covers whichever hostel is being monitored)
  const GUARDS = { 'Ground Floor': 'Mohan Lal', 'First Floor': 'Vikram Rao', 'Second Floor': 'Deepak Verma' };
  const HOURS = ['6AM', '8AM', '10AM', '12PM', '2PM', '4PM', '6PM', '8PM', '10PM', '12AM'];
  return {
    TARIFF: 0.2,            // rupees per kWh, the rate the reference figures were computed at
    HVAC_KW: 1.5,           // assumed draw of one running room unit
    RATE_INR: 8.5,          // rupees per kWh used for per-room waste estimates (as in the original engine)
    CO2_KG: 0.82,           // kg CO2 per kWh
    FLOORS, HOSTELS, GUARDS, HOURS,
    USERS: { admin: { name: 'Director Office', role: 'Administrator' }, guard: { name: 'Rajesh Kumar', role: 'Security Guard' },
      student: { name: 'Campus Student', role: 'Student' } },
    DEMO_ROOMS: ['H-101', 'H-102', 'H-201', 'H-202', 'H-203', 'H-301', 'H-302', 'H-303'],   // hostel rooms (Wi-Fi occupancy)
    // seconds after the stream starts at which each room is vacated (HVAC left running)
    DEMO_VACATE: { 'H-203': 8, 'H-303': 28, 'H-202': 48, 'H-201': 68 },
  };
})();

/** Work out which hostel / floor / guard a room id belongs to (the hostel is the one chosen in the Savings tab). */
window.locateRoom = function (room, meta) {
  const C = window.CFG, id = String(room).trim();
  let fl = 1;
  const m = id.match(/^([A-Za-z]+)[-_ ]?(\d)(\d{2})$/);
  if (m) fl = Math.max(0, +m[2] - 1); else { const n = id.match(/(\d+)/); if (n) fl = Math.floor(+n[1] / 100) % 3; }
  let floor = C.FLOORS[fl] || 'Ground Floor';
  if (meta && meta.flr) {
    const f = String(meta.flr).toLowerCase();
    floor = /ground|^g$|^0$/.test(f) ? 'Ground Floor' : /first|^1$/.test(f) ? 'First Floor' : /second|^2$/.test(f) ? 'Second Floor' : floor;
  }
  if (!C.GUARDS[floor]) floor = 'Ground Floor';
  return { building: window.hostelName(), floor, guard: C.GUARDS[floor] };
};
window.hostelName = function () { const s = window.Store && window.Store.get().settings.hostel; return s || 'Hostel (not selected)'; };

/** One-line Wi-Fi evidence for an alert or room card. */
window.wifiNote = function (f, prob) {
  const p = Math.round(prob * 100) + '% occupied';
  if (!f || !f.n_real) return 'No device seen on the room\u2019s access point \u00b7 ' + p;
  return f.ndist + ' device' + (f.ndist === 1 ? '' : 's') + ' on the room AP \u00b7 mean ' + f.mean.toFixed(0) + ' dBm \u00b7 ' + p;
};
