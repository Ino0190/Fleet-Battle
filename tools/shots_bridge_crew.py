#!/usr/bin/env python3
"""艦橋に立つ人が床の範囲（bridge.area）の中にいるかを、艦橋を斜め上から寄って見る絵。 FLEET_CDP_PORT=9380 python3 tools/shots_bridge_crew.py [艦の鍵 ...]
  shots/crew_<艦>_above.png（右舷の斜め前の上から）と shots/crew_<艦>_side.png（右舷の真横、少し上から）。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
keys = sys.argv[1:] or ["mikasa"]
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar,#crew{display:none!important}</style>')"
def cam(el, daz, dist):
    POOL.ev("(()=>{const v=window.__fleet.view, s=v.focus, S=window.__fleet.cfg.shipScale, b=s.model.bridge, c=Math.cos(s.th), n=Math.sin(s.th), bx=b.x+(b.area?(b.area[0]+b.area[1])/2:0);"
            "v.lock={x:s.x+c*bx*S, z:s.z+n*bx*S, dist:%s*S, y:b.y*S}; v.el=%s; v.az=Math.atan2(-n, c)+%s})()" % (dist, el, daz))
def shot(name):
    p = PROJ / "shots" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"])); return p
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5); POOL.ev(HIDE)
    for k in keys:
        POOL.ev("window.__fleet.view.lock=null; window.__fleet.cfg.timeScale = 4; window.__fleet.look('%s'); window.__fleet.speed(0)" % k); time.sleep(2)
        POOL.ev("window.__fleet.viewMode('bridge')"); time.sleep(2); POOL.ev("window.__fleet.viewMode('out')"); time.sleep(0.5)      # 艦橋に立って人を出してから、外へ出る
        POOL.ev("window.__fleet.cfg.timeScale = 0")
        out[k] = ev("window.__fleet.crewPos()")
        cam(0.75, 0.6, 20); time.sleep(1.0); shot("crew_%s_above.png" % k)
        cam(0.25, 0.0, 22); time.sleep(1.0); shot("crew_%s_side.png" % k)
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps({k: (v if k == "errs" else {"n": len(v["pos"]), "dropped": v["dropped"], "overlap": v.get("overlap")}) for k, v in out.items()}, ensure_ascii=False))
