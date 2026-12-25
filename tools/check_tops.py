#!/usr/bin/env python3
"""眺めるモードで、見張り所（形のファイルの tops）に立たせた見張りが、桶の中（壁から余白0.25m内側）にいて、上り口の穴を避け、床の高さに立っているかを確かめる。
python3 tools/check_tops.py [艦のキー ...]（既定 mikasa）。tops の無い艦は人数0で通る。"""
import json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
keys = sys.argv[1:] or ["mikasa"]
W, D, M = 0.5, 0.35, 0.25
out, errs = {}, []
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    for k in keys:
        POOL.ev("window.__fleet.look('%s')" % k); time.sleep(2.5)
        tw = ev("window.__fleet.topWatch()") or []
        bad = []
        for w in tw:
            far = math.hypot(w["d"] + D / 2, W / 2)
            if far > w["r"] - w.get("mg", M) + 0.01: bad.append(("壁に近い", w))
            if w["hole"] is not None and w["hole"] < 0.35 + w.get("mg", M): bad.append(("穴に近い", w))
            if abs(w["y"] - w["topY"]) > 1e-3: bad.append(("床の高さでない", w))
        out[k] = {"n": len(tw), "bad": bad}
    errs = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps({"tops": out, "errs": errs, "ok": not errs and all(not v["bad"] for v in out.values())}, ensure_ascii=False))
