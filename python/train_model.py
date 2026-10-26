"""
Fit the XGBoost model from the notebook on a labelled export and write models/model.json,
which the web app loads directly (Sim tab -> Load model, or drop it at models/model.json).

    python python/train_model.py CombinedOmandaFile.xlsx --window 5

The recipe follows the notebook: 13 features, StandardScaler, XGBoost with the notebook's
hyper-parameters and scale_pos_weight, 4-fold stratified CV for the headline metrics.
"""
import argparse
import json
import os
import sys

import numpy as np
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score, precision_score,
                             recall_score, roc_auc_score)
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

sys.path.insert(0, os.path.dirname(__file__))
import beos_pipeline as bp  # noqa: E402

SEED = 42
PARAMS = dict(n_estimators=300, learning_rate=0.1, max_depth=5, gamma=0, min_child_weight=1,
              subsample=0.9, colsample_bytree=0.9)


def metrics(y, yp, proba):
    tn, fp, fn, tp = confusion_matrix(y, yp, labels=[0, 1]).ravel()
    return dict(acc=accuracy_score(y, yp), prec=precision_score(y, yp, zero_division=0),
                rec=recall_score(y, yp, zero_division=0),
                macroF1=f1_score(y, yp, average="macro", zero_division=0),
                FNR=fn / (fn + tp) if fn + tp else np.nan, FPR=fp / (fp + tn) if fp + tn else np.nan,
                auc=roc_auc_score(y, proba) if len(np.unique(y)) > 1 else np.nan)


def make_model(spw):
    return XGBClassifier(random_state=SEED, n_jobs=-1, eval_metric="logloss",
                         scale_pos_weight=spw, verbosity=0, **PARAMS)


def convert_tree(node, out):
    """XGBoost JSON dump -> [feature, threshold, left, right] / [-1, leaf] list."""
    idx = len(out)
    out.append(None)
    if "leaf" in node:
        out[idx] = [-1, node["leaf"]]
        return idx
    f = int(node["split"][1:]) if node["split"].startswith("f") and node["split"][1:].isdigit() \
        else bp.FEAT_COLS_REDUCED.index(node["split"])
    kids = {c["nodeid"]: c for c in node["children"]}
    left = convert_tree(kids[node["yes"]], out)
    right = convert_tree(kids[node["no"]], out)
    out[idx] = [f, node["split_condition"], left, right]
    return idx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data", help="labelled .xlsx/.csv with GT_Room_Status")
    ap.add_argument("--window", type=int, default=5, choices=[5, 10])
    ap.add_argument("--no-smooth", action="store_true")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "models", "model.json"))
    a = ap.parse_args()

    W = bp.make_windows(a.data, a.window, do_smooth=not a.no_smooth)
    if "y" not in W:
        sys.exit("The file needs a GT_Room_Status column to train on.")
    X, y = W[bp.FEAT_COLS_REDUCED].values, W["y"].values
    print(f"{len(W)} windows, {int(y.sum())} occupied / {int((1 - y).sum())} empty")

    res = []
    for tr, te in StratifiedKFold(4, shuffle=True, random_state=SEED).split(X, y):
        sc = StandardScaler().fit(X[tr])
        spw = (y[tr] == 0).sum() / max(1, (y[tr] == 1).sum())
        m = make_model(spw).fit(sc.transform(X[tr]), y[tr])
        p = m.predict_proba(sc.transform(X[te]))[:, 1]
        res.append(metrics(y[te], (p >= 0.5).astype(int), p))
    cv = {k: float(np.nanmean([r[k] for r in res])) for k in res[0]}
    print("4-fold CV:", {k: round(v, 4) for k, v in cv.items()})

    sc = StandardScaler().fit(X)
    spw = (y == 0).sum() / max(1, (y == 1).sum())
    m = make_model(spw).fit(sc.transform(X), y)
    booster = m.get_booster()
    cfg = json.loads(booster.save_config())
    base = float(cfg["learner"]["learner_model_param"]["base_score"].strip("[]"))
    base = min(max(base, 1e-6), 1 - 1e-6)
    trees = []
    for t in booster.get_dump(dump_format="json"):
        nodes = []
        convert_tree(json.loads(t), nodes)
        trees.append(nodes)
    model = dict(type="gbt", name=f"XGBoost ({a.window}-min)", features=bp.FEAT_COLS_REDUCED,
                 scaler=dict(mean=sc.mean_.tolist(), std=sc.scale_.tolist()),
                 base=float(np.log(base / (1 - base))), trees=trees, threshold=0.5,
                 window=a.window, smooth=not a.no_smooth, meta=dict(cv=cv, windows=len(W)))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w") as f:
        json.dump(model, f, separators=(",", ":"))
    print("wrote", os.path.abspath(a.out))


if __name__ == "__main__":
    main()
