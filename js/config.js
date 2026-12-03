/* Static campus configuration and the baseline figures the dashboard starts from. */
window.CFG = (function () {
  const FLOORS = ['Ground Floor', 'First Floor', 'Second Floor', 'Third Floor', 'Fourth Floor'];
  const BUILDINGS = [
    { id: 'main', name: 'Main Academic Block', alias: 'Academic Block E', prefix: 'E', rooms: 36, floors: 3,
      base: { occ: 62, energy: 125, waste: 18 },
      trend: [15, 44, 80, 69, 89, 62, 51, 44, 33, 20] },
    { id: 'hostel', name: 'Hostel Block A', alias: 'Hostel Block A', prefix: 'H', rooms: 90, floors: 3,
      base: { occ: 85, energy: 289, waste: 22 },
      trend: [16, 48, 87, 74, 96, 63, 50, 42, 30, 22] },
  ];
  const GUARDS = {
    'Academic Block E': { 'Ground Floor': 'Rajesh Kumar', 'First Floor': 'Amit Singh', 'Second Floor': 'Suresh Patel' },
    'Hostel Block A': { 'Ground Floor': 'Mohan Lal', 'First Floor': 'Vikram Rao', 'Second Floor': 'Deepak Verma' },
  };
  const LEADERBOARD = [
    { floor: 'Ground Floor', b: 'Hostel Block A', score: 89 },
    { floor: 'First Floor', b: 'Hostel Block A', score: 85 },
    { floor: 'Second Floor', b: 'Hostel Block A', score: 82 },
    { floor: 'First Floor', b: 'Main Academic Block', score: 81 },
    { floor: 'Ground Floor', b: 'Main Academic Block', score: 76 },
    { floor: 'Second Floor', b: 'Main Academic Block', score: 59 },
  ];
  const HOURS = ['6AM', '8AM', '10AM', '12PM', '2PM', '4PM', '6PM', '8PM', '10PM', '12AM'];
  return {
    TARIFF: 0.2,            // rupees per kWh, the rate the reference figures were computed at
    HVAC_KW: 1.5,           // assumed draw of one running room unit
    RATE_INR: 8.5,          // rupees per kWh used for per-room waste estimates (as in the original engine)
    CO2_KG: 0.82,           // kg CO2 per kWh
    FLOORS, BUILDINGS, GUARDS, LEADERBOARD, HOURS,
    ACADEMIC: 'Academic Block E',
    USERS: { admin: { name: 'Director Office', role: 'Administrator' }, guard: { name: 'Rajesh Kumar', role: 'Security Guard' },
      student: { name: 'Campus Student', role: 'Student' } },
    BASE: {
      totalKwh: 41350, wastedKwh: 3970,
      periods: [
        { key: 'daily', label: 'DAILY', kwh: 8940, icon: 'calendar-days', tone: 'teal' },
        { key: 'weekly', label: 'WEEKLY', kwh: 62580, icon: 'calendar-days', tone: 'teal' },
        { key: 'monthly', label: 'MONTHLY', kwh: 267800, icon: 'chart-column', tone: 'amber' },
        { key: 'yearly', label: 'YEARLY', kwh: 3120000, icon: 'trending-up', tone: 'green' },
      ],
      avoidableKwh: 35600, savings: 12450,
      co2: { monthly: 10712, avoidable: 1424, saved: 12450 },
    },
    DEMO_ROOMS: ['H-101', 'H-102', 'H-201', 'H-202', 'H-203', 'H-301', 'H-302', 'H-303'],   // hostel rooms (Wi-Fi occupancy)
    // seconds after the stream starts at which each room is vacated (HVAC left running)
    DEMO_VACATE: { 'H-203': 8, 'H-303': 28, 'H-202': 48, 'H-201': 68 },
    // classrooms (Academic Block E): each one has ONE kind of sensor, a CO2 sensor or a time-of-flight door counter
    CLASS_ROOMS: [
      { id: 'E-101', sensor: 'co2' }, { id: 'E-102', sensor: 'tof' }, { id: 'E-201', sensor: 'co2' }, { id: 'E-202', sensor: 'tof' },
      { id: 'E-203', sensor: 'co2' }, { id: 'E-301', sensor: 'tof' }, { id: 'E-302', sensor: 'co2' }, { id: 'E-303', sensor: 'tof' },
    ],
    CLASS_PEOPLE: { 'E-101': 24, 'E-102': 18, 'E-201': 30, 'E-202': 12, 'E-203': 20, 'E-301': 26, 'E-302': 16, 'E-303': 22 },
    CLASS_VACATE: { 'E-203': 8, 'E-303': 28, 'E-202': 48, 'E-201': 68 },   // seconds after the demo starts (30 s of virtual time per second)
    CO2_BASE: 420,          // outdoor CO2, ppm
    CO2_WIN_MIN: 5,         // minutes of readings used for the CO2 trend
    CLASS_GRACE_MIN: 5,     // a classroom must stay empty this long (data time) before it counts as waste
    REPORTS: [
      { id: 'weekly', title: 'Weekly Energy Report', sub: "Full breakdown of this week's consumption and waste", icon: 'chart-column' },
      { id: 'monthly', title: 'Monthly Sustainability Report', sub: 'Trends, rankings, and improvement suggestions', icon: 'trending-up' },
      { id: 'cost', title: 'Cost Analysis Report', sub: 'Cost savings breakdown and projections', icon: 'indian-rupee' },
    ],
  };
})();

/** Work out which building / floor / guard a room id belongs to. */
window.locateRoom = function (room, meta, kind) {
  const C = window.CFG, id = String(room).trim();
  // kind: 'wifi' = hostel rooms, 'class' = classrooms (CO2 / ToF). Without it the room prefix decides.
  let building = kind === 'wifi' ? 'Hostel Block A' : C.ACADEMIC, fl = 1;
  const m = id.match(/^([A-Za-z]+)[-_ ]?(\d)(\d{2})$/);
  if (m) { if (!kind && m[1].toUpperCase() === 'H') building = 'Hostel Block A'; fl = Math.max(0, +m[2] - 1); }
  else { const n = id.match(/(\d+)/); if (n) fl = Math.floor(+n[1] / 100) % 3; }
  let floor = C.FLOORS[fl] || 'Ground Floor';
  if (meta && meta.bld) building = /hostel/i.test(meta.bld) ? 'Hostel Block A' : C.ACADEMIC;
  if (meta && meta.flr) {
    const f = String(meta.flr).toLowerCase();
    floor = /ground|^g$|^0$/.test(f) ? 'Ground Floor' : /first|^1$/.test(f) ? 'First Floor' : /second|^2$/.test(f) ? 'Second Floor' : floor;
  }
  if (!C.GUARDS[building][floor]) floor = 'Ground Floor';
  return { building, floor, guard: C.GUARDS[building][floor] };
};

/** One-line Wi-Fi evidence for an alert or room card. */
window.wifiNote = function (f, prob) {
  const p = Math.round(prob * 100) + '% occupied';
  if (!f || !f.n_real) return 'No device seen on the room\u2019s access point \u00b7 ' + p;
  return f.ndist + ' device' + (f.ndist === 1 ? '' : 's') + ' on the room AP \u00b7 mean ' + f.mean.toFixed(0) + ' dBm \u00b7 ' + p;
};

/** One-line sensor evidence for a classroom alert or card. */
window.sensorNote = function (r) {
  const p = Math.round((r.prob || 0) * 100) + '% occupied';
  if (r.sensor === 'tof') {
    const lc = r.lastCross == null ? 'no crossing seen yet' : 'last crossing ' + Math.max(0, Math.round((r.ts - r.lastCross) / 60)) + ' min ago';
    return 'Door counter: ' + r.count + ' inside (' + r.inN + ' in, ' + r.outN + ' out) \u00b7 ' + lc + ' \u00b7 ' + p;
  }
  const sl = r.slope || 0, tr = Math.abs(sl) < 1 ? 'steady' : (sl > 0 ? 'rising ' : 'falling ') + Math.abs(sl).toFixed(0) + ' ppm/min';
  return 'CO\u2082 ' + Math.round(r.ppm).toLocaleString('en-US') + ' ppm, ' + tr + ' \u00b7 ' + p;
};
