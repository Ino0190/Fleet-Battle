#!/usr/bin/env python3
"""三笠の艦橋で、海図の前にいた航海士（枝原百合一）が、つぶれずに普通の背の高さで立っているかを撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_crew.py
出力: shots/bridge_mikasa_crew.png（左舷側の航海士と、そばの人を並べて見る）。名札の高さも出力する"""
import base64, json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("window.__fleet.look('mikasa')")
    time.sleep(2.5)
    POOL.ev("window.__fleet.viewMode('bridge')")
    time.sleep(2.5)
    POOL.ev("(()=>{const v=window.__fleet.view; v.px=1.0; v.pz=0.9; v.by=-1.37; v.bp=-0.12; v.fov=62})()")
    time.sleep(1.2)
    (PROJ / "shots" / "bridge_mikasa_crew.png").write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    print(POOL.ev("JSON.stringify({errs:window.__fleet.state().errs, crew:window.__fleet.crew().length})"))
finally:
    POOL.shutdown()
