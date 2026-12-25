#!/usr/bin/env python3
"""眺めるモードの要目の欄の「指揮官と幕僚」と、艦橋に立ったときの名札を確かめる。 FLEET_CDP_PORT=9380 python3 tools/check_commanders.py
  三笠（14人）・スヴォーロフ・日進（三須）・磐手（島村）・オスリャービャ（フェルケルザムは海戦の前に死去なので艦橋に立たない）・富士（艦長が要確認）を見る。
  スマホの幅（390×844）で、要目の欄が画面からはみ出さないかも見る。shots/facts_<艦>.png・shots/tags_<艦>.png（三笠・スヴォーロフ・日進）・shots/facts_phone.png"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
def shot(name):
    (PROJ / "shots" / name).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
FACTS = "[...document.querySelectorAll('#factRows .fp')].map(r=>r.firstChild.textContent+' | '+r.lastChild.textContent)"
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    for k in ["mikasa", "suvorov", "nisshin", "iwate", "oslyabya", "fuji"]:
        POOL.ev("window.__fleet.look('%s')" % k); time.sleep(1.5)
        if k in ("mikasa", "suvorov", "nisshin"): shot("facts_%s.png" % k)
        POOL.ev("window.__fleet.viewMode('bridge')"); time.sleep(2.0)
        out[k] = {"facts": ev(FACTS), "tags": ev("window.__fleet.crew()")}
        if k in ("mikasa", "suvorov", "nisshin"): shot("tags_%s.png" % k)
        POOL.ev("window.__fleet.viewMode('out')"); time.sleep(0.5)
    POOL.call("Emulation.setDeviceMetricsOverride", {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True})
    POOL.ev("window.__fleet.look('mikasa')"); time.sleep(2.0)
    out["phone"] = ev("(()=>{const r=document.getElementById('facts').getBoundingClientRect();return {l:Math.round(r.left),r:Math.round(r.right),t:Math.round(r.top),b:Math.round(r.bottom),w:innerWidth,h:innerHeight,scrollH:document.getElementById('facts').scrollHeight}})()")
    out["phone"]["inside"] = out["phone"]["l"] >= 0 and out["phone"]["r"] <= out["phone"]["w"] and out["phone"]["b"] <= out["phone"]["h"]
    shot("facts_phone.png")
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False, indent=1))
