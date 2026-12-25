#!/usr/bin/env python3
"""戦闘中の絵（水柱・砲火・煙を見る）。 FLEET_CDP_PORT=9380 python3 tools/shots_battle.py
  12隻対12隻を始めて敵に近づけ、主砲が撃ち合っている所を、三笠の斜め後ろの上から撮る（shots/battle_check.png）。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
TS = float(sys.argv[1]) if len(sys.argv) > 1 else 20
NAME = sys.argv[2] if len(sys.argv) > 2 else "battle_ts.png"
WAIT = float(sys.argv[3]) if len(sys.argv) > 3 else 12
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(12); window.__fleet.fire('free'); window.__fleet.cfg.timeScale = 20")
    for i in range(60):
        POOL.ev("window.__fleet.advance(1)")
        st = ev("(()=>{const s=window.__fleet.state();return {shells: window.__fleet.shellStarts().length, d: Math.round(Math.hypot(s.jp[0].x-s.ru[0].x, s.jp[0].z-s.ru[0].z))}})()")
        if st["shells"] > 8: break
    out["at"] = st
    out["particles_20x"] = ev("window.__fleet.info()")
    POOL.ev("window.__fleet.cfg.timeScale = %s; window.__fleet.focus('jp', 0)" % TS); time.sleep(0.4)
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=2.2; v.el=0.32})()"); time.sleep(WAIT); out["particles"] = ev("window.__fleet.info()")
    POOL.ev("window.__fleet.cfg.timeScale = 0"); time.sleep(0.6)
    (PROJ / "shots" / NAME).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
