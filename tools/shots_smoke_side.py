#!/usr/bin/env python3
"""煙の上がり方を真横から見る絵。 FLEET_CDP_PORT=9380 python3 tools/shots_smoke_side.py
  三笠を真横から、艦の後ろが全長の3倍ほど入る広さで撮る。18ノット（shots/smoke_side_18kn.png）と、止めたとき（shots/smoke_side_stop.png）。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"
# 見る場所: 艦の中心から全長の1.0倍後ろ、高さは全長の0.2倍。カメラは艦の右舷側の真横（向き th の右 = (sin th, -cos th) … az は (sin az, cos az) がカメラの向き）
# 煙突に寄った絵: 艦の中心を、全長の1.0倍の距離から、少し見上げる高さで
CLOSE = "(()=>{const v=window.__fleet.view, s=v.focus, L=s.model.length*window.__fleet.cfg.shipScale; v.lock={x:s.x-Math.cos(s.th)*0.25*L, z:s.z-Math.sin(s.th)*0.25*L, dist:1.0*L, y:0.25*L}; v.el=0.10; v.az=Math.atan2(-Math.sin(s.th), Math.cos(s.th))})()"
CAM = "(()=>{const v=window.__fleet.view, s=v.focus, L=s.model.length*window.__fleet.cfg.shipScale, b=1.0*L; v.lock={x:s.x-Math.cos(s.th)*b, z:s.z-Math.sin(s.th)*b, dist:3.2*L, y:0.22*L}; v.el=0.05; v.az=Math.atan2(-Math.sin(s.th), Math.cos(s.th))})()"
def shot(name):
    p = PROJ / "shots" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"])); return p
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5); POOL.ev(HIDE)
    POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.look('mikasa'); window.__fleet.speed(18)"); time.sleep(2)
    POOL.ev("window.__fleet.advance(60)")
    POOL.ev(CAM); time.sleep(1.0)
    out["18kn"] = ev("window.__fleet.state().jp[0].kn"); shot("smoke_side_18kn.png")
    POOL.ev(CLOSE); time.sleep(0.8); shot("smoke_close_18kn.png")
    # 回頭中: 右へ大きく回して、帯が航跡に沿って曲がるかを、斜め上から見る（shots/smoke_turn_18kn.png）
    POOL.ev("window.__fleet.view.lock=null; window.__fleet.course(200)"); POOL.ev("window.__fleet.advance(16)")
    POOL.ev("(()=>{const v=window.__fleet.view, s=v.focus, L=s.model.length*window.__fleet.cfg.shipScale; v.lock={x:s.x-Math.cos(s.th)*1.2*L, z:s.z-Math.sin(s.th)*1.2*L, dist:4.0*L, y:0.2*L}; v.el=0.9; v.az=Math.atan2(-Math.sin(s.th), Math.cos(s.th))})()")
    time.sleep(1.0); shot("smoke_turn_18kn.png")
    POOL.ev("window.__fleet.view.lock=null; window.__fleet.speed(0)")
    POOL.ev("window.__fleet.advance(150)")
    POOL.ev(CAM); time.sleep(1.0)
    out["stop"] = ev("window.__fleet.state().jp[0].kn"); shot("smoke_side_stop.png")
    POOL.ev(CLOSE); time.sleep(0.8); shot("smoke_close_stop.png")
    # 煙突が3本の艦（敷島）にも寄って、それぞれの口から出ているかを見る
    POOL.ev("window.__fleet.view.lock=null; window.__fleet.look('shikishima'); window.__fleet.speed(18)"); time.sleep(2)
    POOL.ev("window.__fleet.advance(60)")
    POOL.ev(CLOSE); time.sleep(0.8); shot("smoke_close_shikishima_18kn.png")
    out["shikishima_funnels"] = ev("window.__fleet.view.focus.model.funnels.length")
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
