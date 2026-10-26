"""
BEOS pipeline: the RSSI notebook (FINALNEW_fixed_v6_clean) as an importable module.

Same steps, same constants, same feature definitions as the notebook:

    Step 0   NaN RSSI -> -72
    Step 1   IQR outlier removal on real (non-sentinel) readings
    Step 3   missing-value substitution (no device -> -72)
    smooth   rolling mean, window 3, per (Room, Hashed_MAC)
    Step 5   non-overlapping 5 / 10 minute windows per room
    Step 7   per-window features, reduced to the 13 kept after Step 12

The browser engine (js/engine.js) is a port of this file; tests/compare_engines.py
checks the two agree feature-for-feature.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import linregress

SENT = -72.0
FLOOR = -85.0
POS = "OCCUPIED"
ROOM_AP = {755: "AP-414-755", 756: "AP-424-756", 757: "AP-417-757", 758: "AP-430-758"}
RSSI_BASE = ["mean", "std", "mn", "mx", "med", "rng", "slope"]
FEAT_AP = ["persist", "switch", "connflag", "ndist", "tsl", "frac_absent"]
FEAT_COLS = RSSI_BASE + FEAT_AP + ["n_real", "n_polls"]
FEAT_COLS_REDUCED = [c for c in FEAT_COLS if c not in ("switch", "connflag")]


def load(path_or_df) -> pd.DataFrame:
    """Read an .xlsx / .csv (or take a DataFrame) and normalise the column set."""
    if isinstance(path_or_df, pd.DataFrame):
        df = path_or_df.copy()
    elif str(path_or_df).lower().endswith(".csv"):
        df = pd.read_csv(path_or_df)
    else:
        df = pd.read_excel(path_or_df)
    df["Timestamp"] = pd.to_datetime(df["Timestamp"])
    if "Connected_AP" not in df.columns:
        df["Connected_AP"] = np.nan
    return df


def fill_missing(df: pd.DataFrame) -> pd.DataFrame:
    """Step 0."""
    d = df.copy()
    d["RSSI_dBm"] = d["RSSI_dBm"].fillna(SENT)
    return d


def remove_outliers_iqr(data, rssi_col="RSSI_dBm", sentinel=SENT, min_real=8):
    """Step 1. Bounds from real readings only; sentinel rows pass through."""
    d = data.copy()
    sentinel_mask = d[rssi_col] == sentinel
    real_vals = d.loc[~sentinel_mask, rssi_col]
    if len(real_vals) < min_real:
        return d, dict(applied=False)
    q1, q3 = real_vals.quantile(0.25), real_vals.quantile(0.75)
    iqr = q3 - q1
    lower, upper = q1 - 1.5 * iqr, q3 + 1.5 * iqr
    outlier = (~sentinel_mask) & ((d[rssi_col] < lower) | (d[rssi_col] > upper))
    return d[~outlier].copy(), dict(applied=True, q1=q1, q3=q3, lower=lower, upper=upper,
                                    removed=int(outlier.sum()))


def assign_sentinel(data, sent=SENT):
    """Step 3."""
    d = data.copy()
    d.loc[d["Hashed_MAC"].isna(), "RSSI_dBm"] = sent
    return d


def smooth(df, window=3):
    """Rolling-mean smoothing per (Room, Hashed_MAC); rows with no MAC are left alone."""
    d = df.sort_values(["Room", "Hashed_MAC", "Timestamp"], kind="stable").copy()
    has = d["Hashed_MAC"].notna()
    sm = (d[has].groupby(["Room", "Hashed_MAC"])["RSSI_dBm"]
          .transform(lambda x: x.rolling(window=window, min_periods=1).mean()))
    d.loc[has, "RSSI_dBm"] = sm
    return d.sort_values("Timestamp", kind="stable")


def _dev_feats(v):
    v = np.asarray(v, float)
    if len(v) == 0:
        return None
    return dict(mean=float(v.mean()), std=float(v.std()) if len(v) > 1 else 0.0,
                mn=float(v.min()), mx=float(v.max()), med=float(np.median(v)),
                rng=float(v.max() - v.min()),
                slope=float(linregress(np.arange(len(v)), v).slope) if len(v) >= 2 else 0.0)


def _reduce(dl):
    if not dl:
        return {c: np.nan for c in RSSI_BASE}
    M = pd.DataFrame(dl)
    return {c: float(M[c].mean()) for c in RSSI_BASE}


def resolve_ap(df: pd.DataFrame, room):
    """Known notebook rooms use ROOM_AP; otherwise the AP named after the room, else the most common AP."""
    try:
        if int(room) in ROOM_AP:
            return ROOM_AP[int(room)]
    except (TypeError, ValueError):
        pass
    aps = df.loc[(df["Room"].astype(str) == str(room)) & df["Connected_AP"].notna(), "Connected_AP"]
    if aps.empty:
        return None
    named = [a for a in aps.unique() if str(a).endswith("-" + str(room))]
    return named[0] if named else aps.value_counts().index[0]


def build_windows_full(df_in: pd.DataFrame, win_min: int) -> pd.DataFrame:
    """Steps 5 + 7."""
    d = df_in.copy()
    d["win"] = d["Timestamp"].dt.floor(f"{win_min}min")
    has_label = "GT_Room_Status" in d.columns
    ap_cache = {}
    rows = []
    for (room, w), g in d.groupby(["Room", "win"]):
        if room not in ap_cache:
            ap_cache[room] = resolve_ap(d, room)
        ap = ap_cache[room]
        dev = g[g["Hashed_MAC"].notna()]
        onap = dev if ap is None else dev[dev["Connected_AP"] == ap]
        real = onap[onap["RSSI_dBm"] > FLOOR]
        dl = [x for x in (_dev_feats(gm["RSSI_dBm"].values) for _, gm in real.groupby("Hashed_MAC")) if x]
        rf = _reduce(dl)
        persist = float(len(onap) / len(dev)) if len(dev) else 0.0
        tsl = (g["Timestamp"].max() - real["Timestamp"].max()).total_seconds() if len(real) else 999.0
        npolls = g["Timestamp"].nunique()
        present = dev["Timestamp"].nunique()
        row = dict(Room=room, Window_Start=w, Window_Size_Min=win_min,
                   persist=persist, ndist=float(real["Hashed_MAC"].nunique()), tsl=float(tsl),
                   frac_absent=float(1.0 - present / max(1, npolls)),
                   n_real=int(len(real)), n_polls=int(npolls))
        if has_label:
            lbl = POS if (g["GT_Room_Status"] == POS).mean() >= 0.5 else "EMPTY"
            row.update(Label=lbl, y=int(lbl == POS))
        row.update(rf)
        rows.append(row)
    W = pd.DataFrame(rows).sort_values(["Room", "Window_Start"]).reset_index(drop=True)
    for c in FEAT_COLS_REDUCED:
        fill = SENT if any(k in c for k in ["mean", "mn", "mx", "med"]) and "rng" not in c else 0.0
        W[c] = W[c].fillna(fill)
    return W


def preprocess(df, do_iqr=True, do_smooth=True):
    d = fill_missing(df)
    info = dict(applied=False)
    if do_iqr:
        d, info = remove_outliers_iqr(d)
    d = assign_sentinel(d)
    if do_smooth:
        d = smooth(d)
    return d, info


def make_windows(path_or_df, win_min=5, do_iqr=True, do_smooth=True) -> pd.DataFrame:
    df = load(path_or_df)
    d, _ = preprocess(df, do_iqr, do_smooth)
    return build_windows_full(d.sort_values("Timestamp", kind="stable"), win_min)
