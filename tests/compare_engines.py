"""Run the Python pipeline and the JS engine on the same file and compare features window by window."""
import json, os, subprocess, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "python"))
import beos_pipeline as bp
import pandas as pd

here = os.path.dirname(__file__)
raw = json.load(open(os.path.join(here, "synthetic.json")))
df = pd.DataFrame(raw)
ok = True
for smooth in (False, True):
    for win in (5, 10):
        W = bp.make_windows(df, win, do_smooth=smooth)
        out = subprocess.check_output(["node", os.path.join(here, "dump_js.js"), str(win), str(int(smooth))], text=True)
        J = pd.DataFrame(json.loads(out))
        J["Room"] = J["room"].astype(int)
        J["Window_Start"] = pd.to_datetime(J["start"], unit="s")
        M = W.merge(J, on=["Room", "Window_Start"], suffixes=("_py", "_js"))
        assert len(M) == len(W) == len(J), (len(M), len(W), len(J))
        worst = 0.0
        for c in bp.FEAT_COLS_REDUCED:
            d = np.abs(M[c + "_py"] - M[c + "_js"]).max()
            worst = max(worst, d)
            if d > 1e-6:
                ok = False
                print(f"  MISMATCH {c}: {d}")
        print(f"smooth={smooth} window={win}: {len(M)} windows, worst abs diff {worst:.2e}")
sys.exit(0 if ok else 1)
