#!/usr/bin/env python3
"""5隻対5隻を始めて、両軍の列を横から撮る（艦の形の確認用）。 python3 tools/shots_lines.py"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    POOL.ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click(); document.querySelector('#arcSeg [data-v=\"none\"]').click()")
    time.sleep(0.4)
    POOL.ev("window.__fleet.advance(2)")
    for side in ("jp", "ru"):
        POOL.ev("(()=>{const s=window.__fleet.state().%s,v=window.__fleet.view;const x=(s[0].x+s[4].x)/2,z=(s[0].z+s[4].z)/2;v.lock={x:x,z:z,dist:2500};v.az=0;v.el=0.3;window.__fleet.cfg.timeScale=0.001})()" % side)
        time.sleep(1.0)
        r = POOL.call("Page.captureScreenshot", {"format": "png"})
        (PROJ / "shots" / f"line_{side}.png").write_bytes(base64.b64decode(r["data"]))
    st = json.loads(POOL.ev("JSON.stringify(window.__fleet.state())"))
    print(json.dumps({"errs": st["errs"], "jp": [(x["name"], x["main"], x["sec"], x["guns"], x["turrets"]) for x in st["jp"]], "ru": [(x["name"], x["main"], x["sec"], x["guns"], x["turrets"]) for x in st["ru"]]}, ensure_ascii=False))
finally:
    POOL.shutdown()
