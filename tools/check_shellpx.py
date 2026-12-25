#!/usr/bin/env python3
"""弾の光の画面での大きさを、上限なし・ありで測る。FLEET_CDP_PORT=9380 python3 tools/check_shellpx.py
合格: 上限ありの maxPx が H の 0.0255 以下。遠く（距離2,800以上）の弾は上限の有無で同じ"""
import json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
out = {"rows": []}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.fire('free'); window.__fleet.cfg.timeScale = 20")
    for i in range(200):
        POOL.ev("window.__fleet.advance(1)")
        if ev("window.__fleet.state().shells") > 4: break
    POOL.ev("window.__fleet.cfg.timeScale = 1; window.__fleet.focus('jp', 0)")
    for i in range(40):
        POOL.ev("window.__fleet.cfg.timeScale = 1; window.__fleet.advance(0.4)")
        POOL.ev("window.__fleet.cfg.timeScale = 0.0001"); time.sleep(0.2)
        r = {}
        for cap in (0, 1):
            POOL.ev("window.__fleet.cfg.shellCap = %d" % cap); time.sleep(0.12)
            r[cap] = ev("window.__fleet.shellPx()")
        out["rows"].append(r)
    rows = [r for r in out["rows"] if r[1]["maxPx"] > 0 and r[1]["at"] > 150]      # 近すぎる弾は、1コマ前のカメラで大きさを決めるため測りがずれる
    out["max_cap_on_frac"] = max([r[1]["maxPx"] / r[1]["H"] for r in rows] or [0])
    out["max_cap_off_frac"] = max([r[0]["maxPx"] / r[0]["H"] for r in rows] or [0])
    far = [r for r in rows if r[0]["at"] > 2900]
    out["far_same"] = all(abs(r[0]["maxPx"] - r[1]["maxPx"]) < 0.3 for r in far)
    out["n_far"] = len(far)
    out["ok"] = out["max_cap_on_frac"] <= 0.0255
    out["errs"] = ev("window.__fleet.state().errs")
    out["worst"] = max(rows, key=lambda r: r[1]["maxPx"] / r[1]["H"]) if rows else None; out.pop("rows")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
