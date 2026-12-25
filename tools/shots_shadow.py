#!/usr/bin/env python3
"""影の確かめ用に3枚撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_shadow.py
  shadow_off.png: 三笠を斜め上から寄って、影 なし
  shadow_on.png : 同じ向きで、影 あり
  shadow_bridge.png: 艦橋に立って、影 あり
専用の Chrome は 9380 番（音なし）で、終わったら閉じる。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"


def shot(name):
    p = PROJ / "shots" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    return p


def cam(zoom, el, az_off):
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=%s; v.el=%s; v.az=v.th0+%s})()" % (zoom, el, az_off))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev(HIDE)
    POOL.ev("window.__fleet.look('mikasa'); window.__fleet.speed(15)")
    time.sleep(2.0)
    POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.advance(20)")
    POOL.ev("window.__fleet.cfg.timeScale = 0")
    POOL.ev("(()=>{const v=window.__fleet.view; v.th0=v.az; v.zoom=4.0; v.el=0.5; v.az=v.az+0.5})()")
    time.sleep(1.0)
    paths = {}
    POOL.ev("window.__fleet.shadow(false)")
    time.sleep(0.6)
    out["shadow_off_state"] = ev("window.__fleet.shadow()")
    paths["off"] = shot("shadow_off.png")
    POOL.ev("window.__fleet.shadow(true)")
    time.sleep(0.6)
    out["shadow_on_state"] = ev("window.__fleet.shadow()")
    paths["on"] = shot("shadow_on.png")
    POOL.ev("window.__fleet.viewMode('bridge')")
    time.sleep(2.5)
    POOL.ev("(()=>{const v=window.__fleet.view; v.by=0.0; v.bp=0.05; v.fov=62})()")
    time.sleep(1.0)
    paths["bridge"] = shot("shadow_bridge.png")
    out["errs"] = ev("window.__fleet.state().errs")
    out["shots"] = {k: str(v) for k, v in paths.items()}
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
