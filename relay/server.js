/* Twinergy relay: ESP32 nodes POST Wi-Fi readings here, the web app polls them back out.
 * No dependencies. Run:  INGEST_KEY=secret node server.js
 *   POST /ingest             ESP32 -> relay   (header x-api-key: INGEST_KEY). One body may mix kinds:
 *                              classroom sensors: {Room, Sensor:"co2", CO2_ppm, Temp_C, RH, HVAC}
 *                                                 {Room, Sensor:"tof", In, Out, HVAC}      (running totals since boot)
 *                              hostel Wi-Fi rows: {Room, MAC, RSSI, AP, HVAC}
 *   GET  /sensors?since=<s>  app <- relay: classroom readings   (optional ?key=READ_KEY)
 *   GET  /feed?since=<s>     app <- relay: hostel Wi-Fi rows
 *   GET  /nodes              when each room last reported
 */
const http = require('http');
const PORT = process.env.PORT || 8787;
const INGEST_KEY = process.env.INGEST_KEY || '';
const READ_KEY = process.env.READ_KEY || '';
const KEEP_S = 30 * 60, MAX_BODY = 256 * 1024;
let rows = [], sensors = [];
const nodes = {};

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-api-key');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');   // lets an https page reach a LAN/localhost relay
  res.setHeader('Cache-Control', 'no-store');
}
function send(res, code, obj) { cors(res); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function cleanSensor(r, now) {
  if (!r || typeof r.Room !== 'string' || !r.Room || r.Room.length > 32) return null;
  const kind = String(r.Sensor || '').toLowerCase(), ts = Number(r.Timestamp);
  const out = { Timestamp: ts > 1e9 && ts < now + 86400 ? ts : now, Room: r.Room.trim(), Sensor: kind, HVAC: r.HVAC == null || r.HVAC === '' ? '' : (Number(r.HVAC) ? 1 : 0) };
  if (kind === 'co2') {
    const ppm = Number(r.CO2_ppm); if (!(ppm >= 0 && ppm <= 40000)) return null;
    out.CO2_ppm = ppm;
    if (r.Temp_C != null && Math.abs(Number(r.Temp_C)) < 100) out.Temp_C = Number(r.Temp_C);
    if (r.RH != null && Number(r.RH) >= 0 && Number(r.RH) <= 100) out.RH = Number(r.RH);
    return out;
  }
  if (kind === 'tof') {
    const i = Number(r.In), o = Number(r.Out); if (!(i >= 0 && o >= 0 && i < 1e9 && o < 1e9)) return null;
    out.In = Math.floor(i); out.Out = Math.floor(o); return out;
  }
  return null;
}
function clean(r, now) {
  if (!r || typeof r.Room !== 'string' || !r.Room || r.Room.length > 32) return null;
  const rssi = r.RSSI == null || r.RSSI === '' ? null : Number(r.RSSI);
  if (rssi !== null && !(rssi >= -120 && rssi <= 0)) return null;
  const ts = Number(r.Timestamp);
  return {
    Timestamp: ts > 1e9 && ts < now + 86400 ? ts : now,
    Room: r.Room.trim(),
    MAC: rssi === null || !r.MAC ? '' : String(r.MAC).slice(0, 64),   // blank MAC + blank RSSI = "nobody seen this poll"
    RSSI: rssi,
    AP: r.AP ? String(r.AP).slice(0, 64) : '',
    HVAC: r.HVAC == null ? '' : (Number(r.HVAC) ? 1 : 0),
  };
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }

  if (req.method === 'POST' && url.pathname === '/ingest') {
    if (INGEST_KEY && req.headers['x-api-key'] !== INGEST_KEY) return send(res, 401, { error: 'bad key' });
    let body = '', big = false;
    req.on('data', c => { body += c; if (body.length > MAX_BODY) { big = true; req.destroy(); } });
    req.on('end', () => {
      if (big) return;
      let j; try { j = JSON.parse(body); } catch (e) { return send(res, 400, { error: 'bad json' }); }
      const list = Array.isArray(j) ? j : j.rows || [j];
      const now = Date.now() / 1000;
      const isSensor = r => r && r.Sensor != null;
      const okS = list.filter(isSensor).map(r => cleanSensor(r, now)).filter(Boolean);
      const okW = list.filter(r => !isSensor(r)).map(r => clean(r, now)).filter(Boolean);
      sensors.push(...okS); rows.push(...okW);
      okS.concat(okW).forEach(r => { nodes[r.Room] = r.Timestamp; });
      sensors = sensors.filter(r => r.Timestamp > now - KEEP_S); rows = rows.filter(r => r.Timestamp > now - KEEP_S);
      send(res, 200, { accepted: okS.length + okW.length, rejected: list.length - okS.length - okW.length });
    });
    return;
  }
  if (req.method === 'GET' && (url.pathname === '/feed' || url.pathname === '/sensors')) {
    if (READ_KEY && url.searchParams.get('key') !== READ_KEY) return send(res, 401, { error: 'bad key' });
    const since = Number(url.searchParams.get('since')) || 0;
    return send(res, 200, (url.pathname === '/feed' ? rows : sensors).filter(r => r.Timestamp > since));
  }
  if (req.method === 'GET' && url.pathname === '/nodes') {
    const now = Date.now() / 1000;
    return send(res, 200, Object.entries(nodes).map(([room, t]) => ({ room, lastSeenSecondsAgo: Math.round(now - t) })));
  }
  send(res, 200, { ok: true, sensorReadings: sensors.length, wifiRows: rows.length, nodes: Object.keys(nodes).length });
}).listen(PORT, () => console.log('Twinergy relay on :' + PORT));
