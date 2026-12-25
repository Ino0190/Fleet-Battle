#!/usr/bin/env python3
"""艦首の白波を確かめる絵。 FLEET_CDP_PORT=9380 python3 tools/shots_bow.py [艦の鍵 ...]
  艦ごとに、直進中と回頭中、艦首を斜め前の上から寄って撮る（shots/bow_<艦>_straight.png, shots/bow_<艦>_turn.png）。
  既定の艦は 三笠（衝角がいちばん長い）、朝日（長い）、オスリャービャ（短い）。縮小した一覧は shots/bow_sheet.png。
  直す前の絵 shots/smoke_near.png があれば、一覧の左上に並べる。
専用の Chrome は 9380 番（音なし）で、終わったら閉じる。"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
ONLY = "--only" in sys.argv          # 撮る艦のほかの航跡を消す（前を行く艦の航跡と区別するため）
keys = [a for a in sys.argv[1:] if a != "--only"] or ["mikasa", "asahi", "oslyabya"]
SUF = "_only" if ONLY else ""
HIDE = "document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,#bridgeBar{display:none!important}</style>')"


def shot(name):
    p = PROJ / "shots" / name
    p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    return p


def bow_cam():
    if ONLY: POOL.ev("(()=>{const me=window.__fleet.view.focus.wake; for (const o of me.parent.children) if (o.material === me.material) o.visible = o === me})()")
    # 艦の向き th の前方は (cos th, sin th)。カメラは (sin az, cos az) の向きにあるので、真正面は az = π/2 - th。そこから 0.55 rad 横へ振る
    # 見る場所は艦首（全長の47%前）に固定し（view.lock）、艦首から全長の0.5倍の距離に寄る
    POOL.ev("(()=>{const v=window.__fleet.view, s=v.focus, L=s.model.length*window.__fleet.cfg.shipScale; v.lock={x:s.x+Math.cos(s.th)*0.47*L, z:s.z+Math.sin(s.th)*0.47*L, dist:0.5*L, y:0}; v.el=0.5; v.az=Math.PI/2 - s.th - 0.7})()")


paths, out = [], {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev(HIDE)
    for k in keys:
        POOL.ev("window.__fleet.view.lock = null; window.__fleet.cfg.timeScale = 4; window.__fleet.look('%s'); window.__fleet.speed(15)" % k)
        time.sleep(2.0)
        POOL.ev("window.__fleet.advance(40)")
        POOL.ev("window.__fleet.cfg.timeScale = 0")
        bow_cam(); time.sleep(1.2)
        paths.append(shot("bow_%s_straight%s.png" % (k, SUF)))
        POOL.ev("window.__fleet.view.lock = null; window.__fleet.cfg.timeScale = 4; window.__fleet.course(200)")
        POOL.ev("window.__fleet.advance(14)")
        POOL.ev("window.__fleet.cfg.timeScale = 0")
        bow_cam(); time.sleep(1.2)
        paths.append(shot("bow_%s_turn%s.png" % (k, SUF)))
    out["errs"] = ev("window.__fleet.state().errs")
    out["shots"] = [str(p) for p in paths]
    try:
        from PIL import Image
        before = PROJ / "shots" / "smoke_near.png"
        ims = ([Image.open(before).convert("RGB")] if before.exists() else []) + [Image.open(p).convert("RGB") for p in paths]
        W = 640; th = [im.resize((W, int(im.height * W / im.width))) for im in ims]; H = max(t.height for t in th)
        cols = 3 if before.exists() else 2
        rows = (len(th) + cols - 1) // cols
        sheet = Image.new("RGB", (W * cols, H * rows), (0, 0, 0))
        for i, t in enumerate(th): sheet.paste(t, ((i % cols) * W, (i // cols) * H))
        sheet.save(PROJ / "shots" / ("bow_sheet%s.png" % SUF)); out["sheet"] = "shots/bow_sheet%s.png" % SUF
    except ImportError:
        pass
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False, indent=1))
