#!/usr/bin/env python3
"""ゲームの画面で、艦を横から寄って撮る（船首・船尾の形の確認用）。 python3 tools/shots_hull.py [jp|ru] [何番艦 0〜4]"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
side = sys.argv[1] if len(sys.argv) > 1 else "jp"
idx = int(sys.argv[2]) if len(sys.argv) > 2 else 0
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    POOL.ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click(); document.querySelector('#arcSeg [data-v=\"none\"]').click()")
    time.sleep(0.4)
    POOL.ev("window.__fleet.advance(2)")
    POOL.ev("(()=>{const s=window.__fleet.state().%s[%d],v=window.__fleet.view;v.lock={x:s.x,z:s.z,dist:900};v.az=%s;v.el=0.16;window.__fleet.cfg.timeScale=0.001})()" % (side, idx, "0" if side == "jp" else "Math.PI"))
    time.sleep(1.2)
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    out = PROJ / "shots" / f"hull_{side}{idx}.png"
    out.write_bytes(base64.b64decode(r["data"]))
    st = json.loads(POOL.ev("JSON.stringify(window.__fleet.state())"))
    print(json.dumps({"shot": str(out), "ship": st[side][idx]["name"], "errs": st["errs"]}, ensure_ascii=False))
finally:
    POOL.shutdown()
