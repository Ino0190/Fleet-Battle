#!/usr/bin/env python3
"""艦首の手前の舷側の下に出る四角い半透明の物を、部品を1つずつ消して突き止める（確かめ用）。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"
CAM = "(()=>{const v=window.__fleet.view, s=v.focus, L=s.model.length*window.__fleet.cfg.shipScale; v.lock={x:s.x+Math.cos(s.th)*0.47*L, z:s.z+Math.sin(s.th)*0.47*L, dist:0.5*L, y:0}; v.el=0.5; v.az=Math.PI/2 - s.th - 0.7})()"
VARS = [("base", ""), ("nowake", "window.__fleet.dbgHide(1)"), ("noparticle", "window.__fleet.dbgHide(4)"),
        ("noshadow", "window.__fleet.shadow(false)"), ("noropes", "window.__fleet.view.focus.ropes.visible=false"),
        ("noblob", "window.__fleet.view.focus.shadowBlob.material.uniforms.uOp.value=0; window.__fleet.view.focus.shadowBlob.scale.set(0.001,0.001,1)")]
def shot(name):
    p = PROJ / "shots" / "probe" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"])); return p
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5); POOL.ev(HIDE)
    POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.look('mikasa'); window.__fleet.speed(15)"); time.sleep(2.0)
    POOL.ev("window.__fleet.advance(40)"); POOL.ev("window.__fleet.cfg.timeScale = 0")
    POOL.ev(CAM); time.sleep(1.2)
    for name, js in VARS:
        POOL.ev("window.__fleet.dbgHide(0); window.__fleet.shadow(true); window.__fleet.view.focus.ropes.visible=true")
        if js: POOL.ev(js)
        time.sleep(0.8); shot(name + ".png")
    print(json.dumps({"errs": json.loads(POOL.ev("JSON.stringify(window.__fleet.state().errs)"))}))
finally:
    POOL.shutdown()
