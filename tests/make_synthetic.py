"""Writes a small Omada-style export (same columns as CombinedOmandaFile.xlsx, plus HVAC_Status)."""
import os
import numpy as np
import pandas as pd

rng = np.random.default_rng(7)
ROOMS = {755: "AP-414-755", 756: "AP-424-756", 757: "AP-417-757", 758: "AP-430-758"}
start = pd.Timestamp("2026-03-02 09:00:00")
polls = pd.date_range(start, periods=8 * 120, freq="30s")  # 8 hours, one poll / 30 s
rows = []
for room, ap in ROOMS.items():
    others = [a for r, a in ROOMS.items() if r != room]
    i = 0
    while i < len(polls):
        occupied = rng.random() < 0.5
        block = int(rng.integers(40, 120))  # 20-60 minutes
        n_dev = int(rng.integers(1, 4)) if occupied else 0
        macs = [f"{room}-dev{rng.integers(1000, 9999)}" for _ in range(n_dev)]
        base = {m: rng.normal(-52, 3) for m in macs}
        bleed = (not occupied) and rng.random() < 0.15
        hvac_on = "ON" if (occupied or rng.random() < 0.7) else "OFF"
        for t in polls[i:i + block]:
            gt = "OCCUPIED" if occupied else "EMPTY"
            seen = False
            for m in macs:
                if rng.random() < 0.93:
                    on_ap = rng.random() < 0.92
                    rows.append((t, room, m, round(base[m] + rng.normal(0, 3.5), 1),
                                 ap if on_ap else others[int(rng.integers(0, 3))], gt, 30, hvac_on))
                    seen = True
            if bleed and rng.random() < 0.5:
                rows.append((t, room, f"bleed-{room}", round(rng.normal(-58, 5), 1), ap, gt, 30, hvac_on)); seen = True
            if not seen:
                rows.append((t, room, np.nan, np.nan, np.nan, gt, 30, hvac_on))
        i += block
df = pd.DataFrame(rows, columns=["Timestamp", "Room", "Hashed_MAC", "RSSI_dBm", "Connected_AP",
                                 "GT_Room_Status", "Poll_Interval_S", "HVAC_Status"])
for k in rng.choice(df.index[df.Hashed_MAC.notna()], 4, replace=False):
    df.loc[k, "RSSI_dBm"] = float(rng.choice([-5.0, -125.0]))  # injected outliers for the IQR step
df = df.sort_values("Timestamp", kind="stable").reset_index(drop=True)
out = os.path.join(os.path.dirname(__file__), "..", "sample-data")
os.makedirs(out, exist_ok=True)
df.to_excel(os.path.join(out, "sample_rssi.xlsx"), index=False)
df.assign(Timestamp=df.Timestamp.dt.strftime("%Y-%m-%d %H:%M:%S")).to_json(
    os.path.join(os.path.dirname(__file__), "synthetic.json"), orient="records")
print(len(df), "rows;", df.GT_Room_Status.value_counts().to_dict())
