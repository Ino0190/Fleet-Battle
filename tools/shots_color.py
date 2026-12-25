#!/usr/bin/env python3
"""艦の色（日なた・日かげ）を、同じ向きで撮って見比べる。 FLEET_CDP_PORT=9380 python3 tools/shots_color.py [名前の後ろに付ける文字]
  shots/color_mikasa.png / color_suvorov.png  日なた側（右舷の斜め前）。 *_shade.png は日かげ側（左舷）。
  shots/color_sheet.png  4枚を縮小した一覧"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
tag = sys.argv[1] if len(sys.argv) > 1 else ""
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"
names = []
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5); POOL.ev(HIDE)
    for key, zoom in (("mikasa", 0.42), ("suvorov", 0.42)):
        POOL.ev("window.__fleet.look(%s)" % json.dumps(key)); time.sleep(2.0); POOL.ev("window.__fleet.advance(20)")
        for side, nm in ((0, ""), (3.14159, "_shade")):
            POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=%s; v.el=0.2; v.az=Math.PI/2-0.9+0.45+%s})()" % (zoom, side))
            time.sleep(1.0)
            n = f"color_{key}{nm}{tag}.png"
            (PROJ / "shots" / n).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"])); names.append(n)
    from PIL import Image
    sh = Image.new("RGB", (1280, 780))
    for i, n in enumerate(names):
        sh.paste(Image.open(PROJ / "shots" / n).convert("RGB").resize((640, 390)), ((i % 2) * 640, (i // 2) * 390))
    sh.save(PROJ / "shots" / f"color_sheet{tag}.png")
    print(json.dumps({"files": names, "errs": json.loads(POOL.ev("JSON.stringify(window.__fleet.state().errs)"))}))
finally:
    POOL.shutdown()
