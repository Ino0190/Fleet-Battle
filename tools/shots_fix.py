#!/usr/bin/env python3
"""船体の筋・水際の白い塊・海面のタイル模様を直したか、同じ向きで撮って見比べる。 FLEET_CDP_PORT=9380 python3 tools/shots_fix.py
  shots/fix_bow_close.png         三笠の艦首を斜め前から寄って
  shots/fix_bow_close_suvorov.png スヴォーロフを同じ向きで
  shots/fix_sea_top.png           三笠を斜め上から（海面の格子模様・白波の並び）
  shots/fix_bino_sea.png          艦橋の双眼鏡で遠くの海（横縞）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"


def shot(name):
    (PROJ / "shots" / name).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))


try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev(HIDE)
    for key, name in (("mikasa", "fix_bow_close.png"), ("suvorov", "fix_bow_close_suvorov.png")):
        POOL.ev("window.__fleet.look(%s)" % json.dumps(key)); time.sleep(2.0)
        POOL.ev("window.__fleet.advance(20)")
        POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=0.20; v.el=0.17; v.az=%s})()" % ("Math.PI/2-0.9+0.62"))
        time.sleep(1.2); shot(name)
    POOL.ev("window.__fleet.look('mikasa')"); time.sleep(1.5); POOL.ev("window.__fleet.advance(30)")
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=4.2; v.el=0.55; v.az=Math.PI/2-0.9+0.5})()")
    time.sleep(1.2); shot("fix_sea_top.png")
    POOL.ev("window.__fleet.viewMode('bridge')"); time.sleep(2.0)
    POOL.ev("(()=>{const v=window.__fleet.view; v.by=-1.45; v.bp=-0.01; v.px=1.6; v.pz=-2.6})()")
    POOL.ev("window.__fleet.bino(true)"); time.sleep(1.2); shot("fix_bino_sea.png")
    print(POOL.ev("JSON.stringify(window.__fleet.state().errs)"))
    from PIL import Image
    ims = [Image.open(PROJ / "shots" / n).convert("RGB") for n in ("fix_bow_close.png", "fix_bow_close_suvorov.png", "fix_sea_top.png", "fix_bino_sea.png")]
    sh = Image.new("RGB", (1280, 780))
    for i, im in enumerate(ims):
        sh.paste(im.resize((640, 390)), ((i % 2) * 640, (i // 2) * 390))
    sh.save(PROJ / "shots" / "fix_sheet.png")
finally:
    POOL.shutdown()
