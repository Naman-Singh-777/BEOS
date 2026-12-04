"""Builds the two demo files for Hostel A (Agira Hall): the daily electricity bill and an extended Wi-Fi file.

    python tools/make_hostel_data.py CombinedOmandaFile.xlsx outdir

Wi-Fi file: the real rooms 755-758 (floor 7) keep their recorded polls for 1 - 5 May. Every other day, and every
other sampled room (one in each of the 8 wired groups on every floor; floor 7 adds the real rooms 755-758), is generated from the statistics of those real rooms:
15-second polls, 2-6 devices per poll when someone is in, weak or no devices when the room is empty. Four 5-minute
recording windows are written per room per day, for May 2026 only. The site scales the 66 sampled rooms up to the 58 x 8 = 464 rooms.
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
def mac(): return ''.join(rng.choice('0123456789abcdef') for _ in range(16))
NAMES = ['Watch', 'ABHISHEK', 'OnePlus-13R', 'iPhone', 'Galaxy-S24', 'Redmi-Note-13', 'Bradley', 'Pixel-8', 'realme-GT', 'Vivo-V30']
def devname(kind):
    if kind == 0: return 'LAPTOP-' + ''.join(rng.choice('ABCDEFGHJKLMNPQRSTUVWXYZ0123456789') for _ in range(7))
    if kind == 1: return rng.choice(NAMES)
    return '-'.join(''.join(rng.choice('0123456789ABCDEF') for _ in range(2)) for _ in range(6))

REAL_AP = {755: 'AP-414-755', 756: 'AP-424-756', 757: 'AP-417-757', 758: 'AP-430-758'}

class Room:
    def __init__(self, num):
        self.num = num; self.ap = REAL_AP.get(num) or f'AP-{rng.randint(401, 439)}-{num}'   # real rooms keep their recorded access point
        self.u = rng.random(); self.care = rng.random()              # leave order, carelessness rank (persistent)
        self.pool = [(mac(), devname(0 if i == 0 else rng.choice([1, 1, 2])), rng.gauss(-50, 5)) for i in range(rng.randint(4, 9))]
        self.stat = [(mac(), devname(rng.choice([0, 2])), rng.gauss(-63, 6)) for _ in range(2)]   # devices left in the room
        self.spells = [(rng.randint(1, 55), rng.randint(1, 4)) for _ in range(rng.randint(1, 3))]  # days at home in May/June
        self.k = max(2.0, rng.gauss(4, 0.9))

def rows_window(room, start, occupied, hvac):
    out = []
    for i in range(20):
        t = start + dt.timedelta(seconds=15 * i); ts = t.strftime('%Y-%m-%dT%H:%M:%S'); got = 0
        if occupied:
            k = int(min(len(room.pool), max(1, round(rng.gauss(room.k, 1.3)))))
            pool = room.pool[:k] if k < len(room.pool) else room.pool
            for m, n, b in pool:
                if rng.random() < 0.86:
                    r = round(b + rng.gauss(0, 3)); r = r if rng.random() > 0.004 else rng.randint(-127, -90)
                    out.append([ts, 15, m, n, room.num, room.ap, r, hvac]); got += 1
        elif room.ghost:
            for m, n, b in room.stat[:room.ghost]:
                if rng.random() < 0.8:
                    out.append([ts, 15, m, n, room.num, room.ap, round(b + rng.gauss(0, 7)), hvac]); got += 1
        if not got: out.append([ts, 15, '', '', room.num, '', '', hvac])
    return out

def present(room, d, p):
    for s, ln in room.spells:                                           # short stays at home
        a = dt.date(2026, 5, 1) + dt.timedelta(days=s)
        if a <= d < a + dt.timedelta(days=ln) and d <= dt.date(2026, 5, 25): return False
    if d <= dt.date(2026, 5, 25): return True
    return room.u < p

SLOTS = [(8, 30, .90), (13, 30, .74), (18, 30, .82), (23, 30, .97)]    # chance a present student is in the room at that time

def main(xlsx, outdir):
    os.makedirs(outdir, exist_ok=True); B = bill(); write_bill(os.path.join(outdir, 'hostelA_electricity_bill_May2026.csv'), B)
    real = pd.read_excel(xlsx).drop(columns=['GT_Room_Status']); real['HVAC_Status'] = ''
    real = real[pd.to_datetime(real['Timestamp']).dt.date >= dt.date(2026, 5, 1)]          # May only
    real_rooms = {755, 756, 757, 758}; real_end = dt.date(2026, 5, 5)
    rooms = []
    for fl in range(1, 9):
        for n in ((4, 12, 20, 28, 36, 44, 55, 56, 57, 58) if fl == 7 else (4, 12, 20, 28, 36, 44, 55, 57)): rooms.append(Room(fl * 100 + n))   # one room in each wired group of 8; floor 7 adds the real rooms 755-758
    for r in rooms: r.ghost = 0
    rows = real.values.tolist(); truth = []                              # truth: (room, day, slot) -> occupied
    for d, U in B:
        pres = min(0.93, U / 5500) if d > dt.date(2026, 5, 25) else 0.93
        absent_n = sum(1 for r in rooms if not present(r, d, pres)) / len(rooms) * N_ROOMS
        L = min(0.12 * absent_n, U / 25); left_frac = L / max(absent_n, 1)
        ac_today = min(.95, max(.12, U / (N_ROOMS * 12)))
        for r in rooms:
            if r.num in real_rooms and d <= real_end: continue
            here = present(r, d, pres); uses_ac = here and rng.random() < ac_today
            r.ghost = rng.choice([0, 1, 1, 2]) if not here or rng.random() < .3 else 0
            left_on = (not here) and r.care < left_frac
            for h, m, pin in SLOTS:
                occ = here and rng.random() < pin
                if occ: hv = 'ON' if uses_ac else 'OFF'
                elif here: hv = 'ON' if (uses_ac and r.care < .3 and rng.random() < .6) else 'OFF'
                else: hv = 'ON' if left_on else 'OFF'
                start = dt.datetime(d.year, d.month, d.day, h, m, 0)
                rows += rows_window(r, start, occ, hv); truth.append((r.num, str(d), h, occ, hv))
    rows.sort(key=lambda x: (x[0], x[4]))
    with open(os.path.join(outdir, 'hostelA_wifi_8floors.csv'), 'w', newline='') as f:
        w = csv.writer(f, lineterminator='\n'); w.writerow(['Timestamp', 'Poll_Interval_S', 'Hashed_MAC', 'Device_Name', 'Room', 'Connected_AP', 'RSSI_dBm', 'HVAC_Status'])
        for x in rows:
            x = [('' if (isinstance(v, float) and math.isnan(v)) else v) for v in x]
            if isinstance(x[6], float): x[6] = int(x[6])
            w.writerow(x)
    pd.DataFrame(truth, columns=['room', 'day', 'hour', 'occupied', 'hvac']).to_csv(os.path.join(outdir, 'truth_for_checking.csv'), index=False)
    print(len(rows), 'rows', len(truth), 'synthetic windows')

if __name__ == '__main__': main(sys.argv[1], sys.argv[2])
