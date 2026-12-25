#!/usr/bin/env python3
"""遊ぶ人と同じ道筋（始めの画面で「日本海海戦（再現）」を押す）で再現モードを流し、操作の見え方を調べて絵を撮る。
  FLEET_CDP_PORT=9380 python3 tools/shots_replay_ui.py [タグ]   -> shots/replay_ui_<タグ>_<時刻>_<pc|phone>.png と、操作の見え方（JSON）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
TAG = sys.argv[1] if len(sys.argv) > 1 else "x"
T0 = 13 * 3600 + 39 * 60
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
def snap(n): (PROJ / "shots" / n).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
PROBE = '''(()=>{const vis=id=>{const e=document.getElementById(id);if(!e)return null;const b=e.getBoundingClientRect(),cs=getComputedStyle(e);return {shown:!e.hidden&&cs.display!=='none'&&cs.visibility!=='hidden'&&b.width>0,disabled:!!e.disabled||e.classList.contains('off'),op:cs.opacity,pe:cs.pointerEvents}};
 const o={};for(const id of ['helm','speedSeg','turnSeg','fireSeg','tune','timeSeg','scaleSeg','arcSeg','shadowSeg','soundBtn','cmd','viewSeg','bridgeBtn','tsClock','result','start'])o[id]=vis(id);
 o.chips=[...document.querySelectorAll('.chip')].filter(c=>!c.hidden).map(c=>c.textContent);o.courseV=document.getElementById('courseV').textContent;return o})()'''
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    ev("document.querySelector('#timeSeg button[data-v=\"40\"]').click() || 1")
    for hh, mm in ((14, 30), (15, 0), (15, 22)):
        target = hh * 3600 + mm * 60 - T0
        for i in range(8000):
            if ev("window.__fleet.ts().clock") >= target - 0.5: break
            POOL.ev("window.__fleet.advance(%f)" % max(0.05, min(3.0, (target - ev("window.__fleet.ts().clock")) / 40.0)))
        POOL.ev("window.__fleet.cfg.timeScale = 0.0001"); time.sleep(0.6)
        out["%02d%02d" % (hh, mm)] = {"pc": ev(PROBE)}
        snap("replay_ui_%s_%02d%02d_pc.png" % (TAG, hh, mm))
        POOL.call("Emulation.setDeviceMetricsOverride", {"width": 390, "height": 844, "deviceScaleFactor": 1, "mobile": True}); time.sleep(0.8)
        out["%02d%02d" % (hh, mm)]["phone"] = ev(PROBE)
        snap("replay_ui_%s_%02d%02d_phone.png" % (TAG, hh, mm))
        POOL.call("Emulation.clearDeviceMetricsOverride", {}); time.sleep(0.5)
        POOL.ev("window.__fleet.cfg.timeScale = 40")
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
