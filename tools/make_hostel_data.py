"""Builds the demo files for Hostel A (Agira Hall): the daily electricity bill and a Wi-Fi occupancy file for all 464 rooms.

    python tools/make_hostel_data.py CombinedOmandaFile.xlsx outdir [--raw]

Wi-Fi file (hostelA_wifi_windows_May2026.csv): one row per room per 5-minute recording window, May 2026 only, four windows
a day for each of the 58 x 8 rooms. Rooms 755-758 keep their recorded polls for 1 - 5 May. Every other room-day is generated
as 15-second polls (2-9 devices when someone is in, weak or no devices when the room is empty) and then pushed through the
same notebook pipeline as the real data (python/beos_pipeline.py): smoothing, 5-minute windows, the 13 features.
That is why the file holds window features and not raw polls: 464 rooms of raw polls would be about 3.4 million rows.

Every room is empty for part of every day (classes, meals, friends), 1 to 3 of the 4 windows, and some rooms go out more often
than others (rates taken from the real rooms). The real file only shows 4 rooms for 5 days, so this is an assumption about hostel life. With --raw, the 66 sampled rooms are also written as raw polls (hostelA_wifi_raw_sample.csv).
"""
import csv, datetime as dt, math, os, random, sys
import numpy as np, pandas as pd

BILL = """1-May-2026 4260|2-May-2026 4500|3-May-2026 4820|4-May-2026 3600|5-May-2026 3750|6-May-2026 2930|7-May-2026 3760|8-May-2026 3500|9-May-2026 3940|10-May-2026 4700|11-May-2026 5190|12-May-2026 5430|13-May-2026 5550|14-May-2026 5520|15-May-2026 5330|16-May-2026 5420|17-May-2026 5740|18-May-2026 6600|19-May-2026 6790|20-May-2026 7330|21-May-2026 7590|22-May-2026 7670|23-May-2026 6940|24-May-2026 6000|25-May-2026 5560|26-May-2026 4510|27-May-2026 2790|28-May-2026 2780|29-May-2026 2580|30-May-2026 2180|31-May-2026 1310|1-Jun-2026 1220|2-Jun-2026 1400|3-Jun-2026 1570|4-Jun-2026 1460|5-Jun-2026 1430|6-Jun-2026 890|7-Jun-2026 300|8-Jun-2026 220|9-Jun-2026 370|10-Jun-2026 380|11-Jun-2026 430|12-Jun-2026 350|13-Jun-2026 380|14-Jun-2026 520|15-Jun-2026 520|16-Jun-2026 540|17-Jun-2026 510|18-Jun-2026 370|19-Jun-2026 440|20-Jun-2026 120|21-Jun-2026 110|22-Jun-2026 110|23-Jun-2026 100|24-Jun-2026 100|25-Jun-2026 120|26-Jun-2026 110|27-Jun-2026 100|28-Jun-2026 90|29-Jun-2026 120|30-Jun-2026 100"""
ENERGY_RATE, DUTY = 7.35, 0.10          # Rs/kWh inside the published Punjab non-residential band; duty is an assumption
N_ROOMS = 58 * 8
rng = random.Random(2026); nrng = np.random.default_rng(2026)

def bill():
    out = []
    for item in BILL.split('|'):
        d, u = item.split(); out.append((dt.datetime.strptime(d, '%d-%b-%Y').date(), int(u)))
    return [x for x in out if x[0] <= dt.date(2026, 5, 31)]          # May only

def write_bill(path, B):
    with open(path, 'w', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['Consumer', 'Thapar Institute of Engineering & Technology - Hostel A (Agira Hall)'])
        w.writerow(['Utility', 'Punjab State Power Corporation Ltd (PSPCL), Patiala'])
        w.writerow(['Supply category', 'Non-residential supply, institutional hostel block'])
        w.writerow(['Meter', 'HA-MTR-01 (smart meter, daily reading)'])
        w.writerow(['Billing period', '01-May-2026 to 31-May-2026'])
        w.writerow(['Rooms served', '464 (8 floors x 58 rooms)'])
        w.writerow(['Energy charge (Rs/kWh)', ENERGY_RATE]); w.writerow(['Electricity duty', '10% of energy charge (assumed)']); w.writerow([])
        w.writerow(['Date', 'Day', 'Units_Consumed_kWh', 'Energy_Charge_INR', 'Electricity_Duty_INR', 'Total_Amount_INR'])
        for d, u in B:
            e = round(u * ENERGY_RATE, 2); t = round(e * DUTY, 2)
            w.writerow([f'{d.day}-{d.strftime("%b-%Y")}', d.strftime('%a'), u, e, t, round(e + t, 2)])

# ---------- Wi-Fi ----------
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'python'))
import beos_pipeline as bp

def mac(): return ''.join(rng.choice('0123456789abcdef') for _ in range(16))
NAMES = ['Watch', 'ABHISHEK', 'OnePlus-13R', 'iPhone', 'Galaxy-S24', 'Redmi-Note-13', 'Bradley', 'Pixel-8', 'realme-GT', 'Vivo-V30']
def devname(kind):
    if kind == 0: return 'LAPTOP-' + ''.join(rng.choice('ABCDEFGHJKLMNPQRSTUVWXYZ0123456789') for _ in range(7))
    if kind == 1: return rng.choice(NAMES)
    return '-'.join(''.join(rng.choice('0123456789ABCDEF') for _ in range(2)) for _ in range(6))

REAL_AP = {755: 'AP-414-755', 756: 'AP-424-756', 757: 'AP-417-757', 758: 'AP-430-758'}
REAL_Q = {755: .07, 756: .50, 757: .36, 758: .21}            # share of days each real room had an empty spell (from the file, 6 days each)
EMPTY_SHARE = [.13, .40, .675, .65, .87, .35]                  # share of an affected day's recorded windows that were empty in the file
PART_EMPTY = [.30, .35, .25, .10]                              # when people are out: morning classes, lunch hours, evening, late night (5-11, 11-17, 17-23, 23-5)

class Room:
    def __init__(self, num):
        self.num = num; self.ap = REAL_AP.get(num) or f'AP-{rng.randint(401, 439)}-{num}'
        self.care = rng.random(); self.u = rng.random()
        self.q = REAL_Q.get(num) or min(.9, nrng.beta(1.2, 3.0))        # how often this room has an empty spell on a day
        self.pool = [(mac(), devname(0 if i == 0 else rng.choice([1, 1, 2])), rng.gauss(-50, 5)) for i in range(rng.randint(4, 9))]
        self.stat = [(mac(), devname(rng.choice([0, 2])), rng.gauss(-63, 6)) for _ in range(2)]
        self.k = max(2.0, rng.gauss(4, 0.9)); self.ghost = 0

class Cols:
    def __init__(s): s.ts, s.dev, s.name, s.room, s.ap, s.rssi, s.hvac = [], [], [], [], [], [], []
    def add(s, ts, m, n, room, ap, r, h):
        s.ts.append(ts); s.dev.append(m); s.name.append(n); s.room.append(room); s.ap.append(ap); s.rssi.append(r); s.hvac.append(h)

def poll_rows(room, start, occupied, cols):
    for i in range(20):
        ts = start + dt.timedelta(seconds=15 * i); got = 0
        if occupied:
            k = int(min(len(room.pool), max(1, round(rng.gauss(room.k, 1.3)))))
            for m, n, b in room.pool[:k]:
                if rng.random() < 0.86:
                    r = round(b + rng.gauss(0, 3)); r = r if rng.random() > 0.004 else rng.randint(-127, -90)
                    cols.add(ts, m, n, room.num, room.ap, r, ''); got += 1
        elif room.ghost:
            for m, n, b in room.stat[:room.ghost]:
                if rng.random() < 0.8:
                    cols.add(ts, m, n, room.num, room.ap, round(b + rng.gauss(0, 7)), ''); got += 1
        if not got: cols.add(ts, None, None, room.num, None, None, '')

SLOTS = [(8, 30), (13, 30), (18, 30), (23, 30)]
def empty_slots(room):
    """Which of the day's 4 windows a student who is around is out of the room (class, meals, friends). Never zero:
    in a hostel everyone leaves the room at some point in the day. One contiguous stretch, 1 to 3 windows."""
    n = 1 + (rng.random() < room.q + .15) + (rng.random() < room.q * .4)
    n = min(3, int(n))
    starts = list(range(0, 5 - n)); w = [sum(PART_EMPTY[i:i + n]) for i in starts]
    a = rng.choices(starts, weights=w)[0]
    return set(range(a, a + n))

def main(xlsx, outdir, raw=False):
    os.makedirs(outdir, exist_ok=True); B = bill(); write_bill(os.path.join(outdir, 'hostelA_electricity_bill_May2026.csv'), B)
    real = pd.read_excel(xlsx).drop(columns=['GT_Room_Status'])
    real = real[pd.to_datetime(real['Timestamp']).dt.date >= dt.date(2026, 5, 1)]
    real_rooms = {755, 756, 757, 758}; real_end = dt.date(2026, 5, 5)
    rooms = [Room(fl * 100 + n) for fl in range(1, 9) for n in range(1, 59)]
    cols = Cols(); truth = []
    for d, U in B:
        pres = 1.0 if d <= dt.date(2026, 5, 25) else min(1.0, U / 5500)       # students leave at the end of May, as the bill falls
        here_of = {r.num: (r.u < pres) for r in rooms}
        absent_n = sum(1 for r in rooms if not here_of[r.num])
        L = min(0.12 * absent_n, U / 25); left_frac = L / max(absent_n, 1)
        ac_today = min(.95, max(.12, U / (N_ROOMS * 12)))
        for r in rooms:
            if r.num in real_rooms and d <= real_end: continue
            here = here_of[r.num]; uses_ac = here and rng.random() < ac_today
            emp = empty_slots(r) if here else {0, 1, 2, 3}
            r.ghost = rng.choice([0, 1, 1, 2]) if (not here or emp) else 0
            left_on = (not here) and r.care < left_frac
            for si, (h, m) in enumerate(SLOTS):
                occ = si not in emp
                if occ: hv = 'ON' if uses_ac else 'OFF'
                elif here: hv = 'ON' if (uses_ac and r.care < .3 and rng.random() < .6) else 'OFF'
                else: hv = 'ON' if left_on else 'OFF'
                start = dt.datetime(d.year, d.month, d.day, h, m, 0)
                n0 = len(cols.ts); poll_rows(r, start, occ, cols)
                for j in range(n0, len(cols.ts)): cols.hvac[j] = hv
                truth.append((r.num, str(d), h, occ, hv))
    syn = pd.DataFrame({'Timestamp': pd.to_datetime(cols.ts), 'Poll_Interval_S': 15, 'Hashed_MAC': cols.dev, 'Device_Name': cols.name,
                        'Room': cols.room, 'Connected_AP': cols.ap, 'RSSI_dBm': cols.rssi, 'HVAC_Status': cols.hvac})
    real = real.copy(); real['HVAC_Status'] = ''
    if raw:
        keep = {fl * 100 + n for fl in range(1, 9) for n in ((4, 12, 20, 28, 36, 44, 55, 57) + ((56, 58) if fl == 7 else ()))}
        sm = pd.concat([real[real['Room'].isin(keep)], syn[syn['Room'].isin(keep)]]).sort_values(['Timestamp', 'Room'])
        sm.to_csv(os.path.join(outdir, 'hostelA_wifi_raw_sample.csv'), index=False, lineterminator='\n')
    allr = pd.concat([real, syn], ignore_index=True)
    print(len(allr), 'raw polls ->', 'windows', flush=True)
    d, _ = bp.preprocess(bp.load(allr))
    W = bp.build_windows_full(d.sort_values('Timestamp', kind='stable'), 5)
    hv = {(t[0], dt.datetime(int(t[1][:4]), int(t[1][5:7]), int(t[1][8:10]), t[2], 30)): t[4] for t in truth}
    W['HVAC_Status'] = [hv.get((int(r), pd.Timestamp(s).to_pydatetime()), '') for r, s in zip(W['Room'], W['Window_Start'])]
    cols_out = ['Room', 'Window_Start', 'HVAC_Status'] + bp.FEAT_COLS_REDUCED
    out = W[cols_out].copy(); out['Window_Start'] = pd.to_datetime(out['Window_Start']).dt.strftime('%Y-%m-%dT%H:%M:%S')
    out[bp.FEAT_COLS_REDUCED] = out[bp.FEAT_COLS_REDUCED].round(4)
    out.to_csv(os.path.join(outdir, 'hostelA_wifi_windows_May2026.csv'), index=False, lineterminator='\n')
    pd.DataFrame(truth, columns=['room', 'day', 'hour', 'occupied', 'hvac']).to_csv(os.path.join(outdir, 'truth_for_checking.csv'), index=False)
    t = pd.DataFrame(truth, columns=['room', 'day', 'hour', 'occupied', 'hvac'])
    print(len(out), 'windows;', 'synthetic occupied share', round(t.occupied.mean(), 3), flush=True)

if __name__ == '__main__': main(sys.argv[1], sys.argv[2], '--raw' in sys.argv)
