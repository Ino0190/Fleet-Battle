#!/usr/bin/env python3
"""再現モードの 14:05・14:12・14:20・14:57 の画面を撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_replay.py  -> shots/replay_<時刻>.png と、スマホ縦 shots/replay_phone_1450.png"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
T0 = 13 * 3600 + 39 * 60
def snap(n): (PROJ / "shots" / n).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 20")
    for hh, mm in ((14, 50), (15, 0), (15, 14)):
        target = hh * 3600 + mm * 60 - T0
        for i in range(6000):
            t = ev("window.__fleet.ts().clock")
            if t >= target: break
            POOL.ev("window.__fleet.advance(%f)" % max(0.05, min(3.0, (target - t) / 20.0)))
        POOL.ev("window.__fleet.cfg.timeScale = 0.0001"); time.sleep(0.8)
        snap("replay_%02d%02d.png" % (hh, mm))
        if (hh, mm) == (14, 50):
            POOL.call("Emulation.setDeviceMetricsOverride", {"width": 390, "height": 844, "deviceScaleFactor": 1, "mobile": True}); time.sleep(0.8)
            snap("replay_phone_1450.png"); POOL.call("Emulation.clearDeviceMetricsOverride", {}); time.sleep(0.5)
        POOL.ev("window.__fleet.cfg.timeScale = 20")
    print(json.dumps({"errs": ev("window.__fleet.state().errs")}))
finally:
    POOL.shutdown()
