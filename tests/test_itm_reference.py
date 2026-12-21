"""Check the compiled engine against NTIA's published p2p.csv reference results."""
import csv, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))
from propmap import engine

ITM = os.path.join(os.path.dirname(__file__), "..", "third_party", "itm")
rows = list(csv.DictReader(open(os.path.join(ITM, "p2p.csv"))))
pfls = [list(map(float, l.strip().split(","))) for l in open(os.path.join(ITM, "pfls.csv")) if l.strip()]
worst = 0
for r, pfl in zip(rows, pfls):
    n = int(pfl[0]) + 1
    elev = np.array(pfl[2:2 + n])
    p = engine.ItmParams(float(r["f__mhz"]), int(r["climate"]), float(r["N_0"]), int(r["pol"]),
                         float(r["epsilon"]), float(r["sigma"]), int(r["mdvar"]), float(r["time"]),
                         float(r["location"]), float(r["situation"]))
    res = engine.p2p(p, float(r["h_tx__meter"]), float(r["h_rx__meter"]), elev, pfl[0] * pfl[1])
    worst = max(worst, abs(res["loss_db"] - float(r["A__db"])))
print(f"{len(rows)} reference paths, worst deviation {worst:.3f} dB")
assert worst < 0.01
