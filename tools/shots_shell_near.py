#!/usr/bin/env python3
"""カメラの近くを飛ぶ弾の絵を、上限なし（before）と上限あり（after）で同じ瞬間に撮る。
  FLEET_CDP_PORT=9380 python3 tools/shots_shell_near.py [弾の光の大きさの下限px 上限px]  -> shots/shell_near_before.png / _after.png"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
LO, HI = (float(sys.argv[1]), float(sys.argv[2])) if len(sys.argv) > 2 else (60, 400)
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
def snap(name): (PROJ / "shots" / name).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.fire('free'); window.__fleet.cfg.timeScale = 20")
    for i in range(200):
        POOL.ev("window.__fleet.advance(1)")
        st = ev("(()=>{const s=window.__fleet.state();return {d: Math.round(Math.hypot(s.jp[0].x-s.ru[0].x, s.jp[0].z-s.ru[0].z)), sh: s.shells}})()")
        if st["d"] < 4300 and st["sh"] > 4: break
    POOL.ev("window.__fleet.cfg.timeScale = 1; window.__fleet.focus('jp', 0)"); time.sleep(0.3)
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=1.6; v.el=0.2})()")
    found = None
    for i in range(6000):
        POOL.ev("window.__fleet.advance(0.02)")
        POOL.ev("window.__fleet.cfg.shellCap = 0"); time.sleep(0.05)
        d = ev("window.__fleet.shellPx()")      # 上限なしのとき、画面で最も大きい弾の光（px）。LO〜HI px のとき撮る
        if LO < d["maxPx"] < HI and d["at"] > 60: found = d; break
    out["found_d"] = found
    if found:
        POOL.ev("window.__fleet.cfg.timeScale = 0.0001"); time.sleep(0.4)
        POOL.ev("window.__fleet.cfg.shellCap = 0"); time.sleep(0.4); snap("shell_near_before.png")
        POOL.ev("window.__fleet.cfg.shellCap = 1"); time.sleep(0.4); snap("shell_near_after.png")
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
