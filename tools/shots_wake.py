#!/usr/bin/env python3
"""航跡・回頭・空の絵を5枚撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_wake.py [a b c d e]
  a: 直進中の三笠を斜め上から（shots/wake_a_straight.png）
  b: 回頭中の三笠を斜め上から（shots/wake_b_turn.png）
  c: 水面近くから船首の波（shots/wake_c_bow.png）
  d: 艦橋から空と海（shots/wake_d_bridge.png）
  e: 5隻の列を引いて（shots/wake_e_line.png）
  縮小した一覧は shots/wake_sheet.png。
専用の Chrome は 9380 番（音なし）で、終わったら閉じる。"""
import base64, json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
want = set(sys.argv[1:]) or set("abcde")
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"


def shot(name):
    p = PROJ / "shots" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    return p


def cam(zoom, el, az_off, lock=None):
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=%s; v.el=%s; v.az=%s + (v.az0===undefined?(v.az0=v.az):v.az0)})()" % (zoom, el, az_off))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev(HIDE)
    paths = {}
    if want & set("abc"):
        POOL.ev("window.__fleet.look('mikasa'); window.__fleet.speed(15)")
        time.sleep(2.0)
        POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.advance(60)")      # 実時間60秒ぶん（ゲームで4分）直進して航跡を長くする
        if "a" in want:
            cam(4.2, 0.55, 0.5)
            time.sleep(1.2)
            paths["a"] = shot("wake_a_straight.png")
        if "b" in want:
            POOL.ev("window.__fleet.course(%d)" % 200)       # 右へ大きく回頭（艦は東向き=90°。舵の効きは約25秒で上がる）
            POOL.ev("window.__fleet.advance(14)")             # ゲームで約55秒
            POOL.ev("window.__fleet.cfg.timeScale = 0")
            cam(4.2, 0.55, 0.5)
            time.sleep(1.2)
            out["turn"] = ev("(()=>{const s=window.__fleet.state().jp[0];return {course:s.course,kn:s.kn}})()")
            paths["b"] = shot("wake_b_turn.png")
        if "c" in want:
            POOL.ev("window.__fleet.cfg.timeScale = 4")
            cam(0.55, 0.05, 0.9)
            time.sleep(1.0)
            POOL.ev("window.__fleet.cfg.timeScale = 0")
            time.sleep(0.5)
            paths["c"] = shot("wake_c_bow.png")
    if "d" in want:
        POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.look('mikasa')")
        time.sleep(2.0)
        POOL.ev("window.__fleet.viewMode('bridge')")
        time.sleep(2.5)
        POOL.ev("(()=>{const v=window.__fleet.view; v.by=0.0; v.bp=0.07; v.fov=62})()")
        time.sleep(1.0)
        paths["d"] = shot("wake_d_bridge.png")
    if "e" in want:
        POOL.ev("window.__fleet.cfg.timeScale = 4")
        POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5)")
        POOL.ev("window.__fleet.cfg.peace = true; window.__fleet.advance(25)")
        time.sleep(1.5)
        paths["e"] = shot("wake_e_line.png")
    out["errs"] = ev("window.__fleet.state().errs")
    out["shots"] = {k: str(v) for k, v in paths.items()}
    try:
        from PIL import Image
        names = [PROJ / "shots" / n for n in ("wake_a_straight.png", "wake_b_turn.png", "wake_c_bow.png", "wake_d_bridge.png", "wake_e_line.png")]
        ims = [Image.open(n).convert("RGB") for n in names if n.exists()]
        w, h = 640, 390
        sheet = Image.new("RGB", (w * 2, h * ((len(ims) + 1) // 2)), (20, 20, 20))
        for i, im in enumerate(ims):
            sheet.paste(im.resize((w, h)), ((i % 2) * w, (i // 2) * h))
        sheet.save(PROJ / "shots" / "wake_sheet.png")
    except Exception as e:
        out["sheet_err"] = str(e)
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
