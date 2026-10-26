"""Score a file with the same pipeline the web app uses.   python python/predict.py data.xlsx --window 5"""
import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import beos_pipeline as bp  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("--window", type=int, default=5, choices=[5, 10])
    ap.add_argument("--model", default=os.path.join(os.path.dirname(__file__), "..", "models", "model.json"))
    ap.add_argument("--out", default="predictions.csv")
    a = ap.parse_args()
    W = bp.make_windows(a.data, a.window)
    X = W[bp.FEAT_COLS_REDUCED].values
    if os.path.exists(a.model):
        m = json.load(open(a.model))
        Xs = (X - np.array(m["scaler"]["mean"])) / np.array(m["scaler"]["std"])
        z = np.full(len(Xs), m["base"])
        for t in m["trees"]:
            for i, x in enumerate(Xs):
                k = 0
                while t[k][0] >= 0:
                    k = t[k][2] if x[t[k][0]] < t[k][1] else t[k][3]
                z[i] += t[k][1]
        W["prob"] = 1 / (1 + np.exp(-z))
    else:
        sys.exit("No model.json found - run train_model.py first.")
    W["pred"] = np.where(W["prob"] >= 0.5, bp.POS, "EMPTY")
    W.to_csv(a.out, index=False)
    print(W[["Room", "Window_Start", "prob", "pred"]].tail(12).to_string(index=False))
    print("wrote", a.out)


if __name__ == "__main__":
    main()
