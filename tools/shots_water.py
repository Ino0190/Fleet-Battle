#!/usr/bin/env python3
"""進んでいる艦を近くから撮る（波・船首のしぶき・船首の波の筋・水面の赤い帯・砲郭の確認用）。 python3 tools/shots_water.py [jp|ru] [何番艦]"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
side = sys.argv[1] if len(sys.argv) > 1 else "jp"
idx = int(sys.argv[2]) if len(sys.argv) > 2 else 0
lst = "ownList" if side == "jp" else "foeList"
def shot(name):
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("window.__fleet.start(5); window.__fleet.cfg.peace = true; document.querySelector('#arcSeg [data-v=\"none\"]').click()")
    POOL.ev("window.__fleet.advance(3)")
    POOL.ev("document.querySelectorAll('#%s .ship')[%d].click()" % (lst, idx))
    POOL.ev("(()=>{const v=window.__fleet.view; v.el=0.34; v.zoom=1.15})()")
    time.sleep(2.5)
    shot(f"water_close_{side}{idx}.png")
    POOL.ev("(()=>{const v=window.__fleet.view; v.el=1.25; v.zoom=3})()")
    time.sleep(2.0)
    shot(f"water_top_{side}{idx}.png")
    st = json.loads(POOL.ev("JSON.stringify(window.__fleet.state())"))
    print(json.dumps({"errs": st["errs"], "particles": st["particles"], "kn": st[side][idx]["kn"]}, ensure_ascii=False))
finally:
    POOL.shutdown()
