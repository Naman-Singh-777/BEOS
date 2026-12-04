/* Static campus configuration and the hostel list. */
window.CFG = (function () {
  const FLOORS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => 'Floor ' + n);   // Hostel A: 8 floors, 58 rooms each, rooms numbered 101-158 ... 801-858
  // Hostels of Thapar Institute (names as listed on the institute's hostel pages)
  const HOSTELS = [
    ['Agira Hall', 'Hostel-A', 'Boys'], ['Amritam Hall', 'Hostel-B', 'Boys'], ['Prithvi Hall', 'Hostel-C', 'Boys'], ['Neeram Hall', 'Hostel-D', 'Boys'],
    ['Vyan Hall', 'Hostel-H', 'Boys'], ['Tejas Hall', 'Hostel-J', 'Boys'], ['Ambaram Hall', 'Hostel-K', 'Boys'], ['Viyat Hall', 'Hostel-L', 'Boys'],
    ['Anantam Hall', 'Hostel-M', 'Boys'], ['Vyom Hall', 'Hostel-O', 'Boys'], ['Hostel-FRF/G', '', 'Boys'],
    ['Vasudha Hall - Block E', 'Hostel-E', 'Girls'], ['Vasudha Hall - Block G', 'Hostel-G', 'Girls'], ['Ira Hall', 'Hostel-I', 'Girls'],
    ['Ananta Hall', 'Hostel-N', 'Girls'], ['Dhriti Hall', 'Hostel-PG', 'Girls'], ['Vahni Hall', 'Hostel-Q', 'Girls'], ['Pavani Hall', 'PG-2', 'Girls'],
  ].map(([name, alias, wing]) => ({ name, alias, wing, active: name === 'Agira Hall' }));   // only Hostel A (Agira Hall) has Wi-Fi data so far
  // everything a fully loaded room could run for 24 h: 2-ton AC, 20 L geyser, fan, exhaust fan, 2 tubelights, 5 small lights, 2 laptop chargers (kW)
  const RATED = (() => { const kw = { ac: 2.2, geyser: 2.0, fan: 0.075, exhaust: 0.035, tubes: 2 * 0.05, smallLights: 5 * 0.018, laptops: 2 * 0.065 }; const total = Object.values(kw).reduce((a, b) => a + b, 0); return { kw, total, units: total * 24 }; })();
  const HOSTEL_A = { name: 'Agira Hall', alias: 'Hostel-A', floors: 8, perFloor: 58, rooms: 464 };
  // floor guards (the same crew covers whichever hostel is being monitored)
  const GUARDS = { 'Floor 1': 'Mohan Lal', 'Floor 2': 'Mohan Lal', 'Floor 3': 'Vikram Rao', 'Floor 4': 'Vikram Rao', 'Floor 5': 'Deepak Verma', 'Floor 6': 'Deepak Verma', 'Floor 7': 'Suresh Patel', 'Floor 8': 'Suresh Patel' };
  const HOURS = ['6AM', '8AM', '10AM', '12PM', '2PM', '4PM', '6PM', '8PM', '10PM', '12AM'];
  return {
    TARIFF: 0.2,            // rupees per kWh, the rate the reference figures were computed at
    RATED,
    HVAC_KW: 1.5,           // assumed draw of one running room unit
    RATE_INR: 8.1,          // rupees per kWh when the bill has no amount column (Punjab non-residential energy charge plus duty)
    CO2_KG: 0.82,           // kg CO2 per kWh
    FLOORS, HOSTELS, HOSTEL_A, GUARDS, HOURS,
    USERS: { admin: { name: 'Director Office', role: 'Administrator' }, guard: { name: 'Rajesh Kumar', role: 'Security Guard' },
      student: { name: 'Campus Student', role: 'Student' } },
    DEMO_ROOMS: ['755', '756', '757', '758', '655', '656', '657', '658'],   // hostel rooms (Wi-Fi occupancy)
    // seconds after the stream starts at which each room is vacated (HVAC left running)
    DEMO_VACATE: { '658': 8, '757': 28, '756': 48, '655': 68 },
  };
})();

/** Work out which hostel / floor / guard a room id belongs to (the hostel is the one chosen in the Savings tab). */
window.locateRoom = function (room, meta) {
  const C = window.CFG, id = String(room).trim();
  let fl = 1;                                                          // floor = hundreds digit of the room number (755 -> floor 7)
  const m = id.match(/(\d)(\d{2})$/);
  if (m) fl = Math.min(8, Math.max(1, +m[1]));
  let floor = 'Floor ' + fl;
  if (meta && meta.flr) { const n = String(meta.flr).match(/\d+/); if (n && +n[0] >= 1 && +n[0] <= 8) floor = 'Floor ' + +n[0]; }
  return { building: window.hostelName(), floor, guard: C.GUARDS[floor] || C.GUARDS['Floor 1'] };
};
window.hostelName = function () { return window.CFG.HOSTEL_A.name; };

/** One-line Wi-Fi evidence for an alert or room card. */
window.wifiNote = function (f, prob) {
  const p = Math.round(prob * 100) + '% occupied';
  if (!f || !f.n_real) return 'No device seen on the room\u2019s access point \u00b7 ' + p;
  return f.ndist + ' device' + (f.ndist === 1 ? '' : 's') + ' on the room AP \u00b7 mean ' + f.mean.toFixed(0) + ' dBm \u00b7 ' + p;
};
