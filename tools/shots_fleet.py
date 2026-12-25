#!/usr/bin/env python3
"""眺めるモード（日本海海戦の主力24隻が隊列の順に並ぶ）の絵を3枚撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_fleet.py
  shots/view_fleet_out.png    三笠を外から。後ろに敷島以下の味方が続く
  shots/view_fleet_bridge.png 三笠の艦橋から後ろを向き、続く味方を見る
  shots/view_fleet_bino.png   三笠の艦橋から双眼鏡で、並んで進む相手（ロシア）の列を見る
  shots/view_fleet_sheet.png  縮小した一覧
専用の Chrome は 9380 番（音なし）で、終わったら閉じる。"""
import base64, json, math, os, sys, time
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
    return str(p)


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("window.__fleet.look('mikasa')")
    time.sleep(2.5)
    POOL.ev("window.__fleet.advance(15)")
    POOL.ev(HIDE)
    # 1. 外から: 船首の斜め前から、後ろに続く艦を見る
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=2.3; v.el=0.09; v.az=0.95})()")
    time.sleep(1.2)
    out["out"] = shot("view_fleet_out.png")
    out["detail_out"] = ev("window.__fleet.detail()")
    # 2. 艦橋から後ろを見る。煙突の半幅は2.39mなので、右舷の端（横3.0m）に立つと、煙突の横から真後ろに続く艦が見える
    POOL.ev("window.__fleet.viewMode('bridge')")
    time.sleep(2.5)
    POOL.ev("(()=>{const v=window.__fleet.view; v.by=Math.PI-0.075; v.bp=0.0; v.fov=34; v.px=4.25; v.pz=3.05})()")
    time.sleep(1.2)
    out["bridge"] = shot("view_fleet_bridge.png")
    # 3. 双眼鏡で相手の列（ロシア。三笠の左舷＝北側を、同じ向きに進む）
    POOL.ev("window.__fleet.aim('ru', 2); window.__fleet.walkTo(1.6, -2.6); window.__fleet.bino(true)")
    time.sleep(1.2)
    out["bino"] = shot("view_fleet_bino.png")
    out["bino_state"] = ev("({on:window.__fleet.view.bino, range:document.getElementById('range').textContent})")
    out["errs"] = ev("window.__fleet.state().errs")
    try:
        from PIL import Image
        ims = [Image.open(PROJ / "shots" / n).convert("RGB") for n in ("view_fleet_out.png", "view_fleet_bridge.png", "view_fleet_bino.png")]
        w, h = 640, 390
        sheet = Image.new("RGB", (w * 2, h * 2), (20, 20, 20))
        for i, im in enumerate(ims):
            sheet.paste(im.resize((w, h)), ((i % 2) * w, (i // 2) * h))
        sheet.save(PROJ / "shots" / "view_fleet_sheet.png")
    except Exception as e:
        out["sheet_err"] = str(e)
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
