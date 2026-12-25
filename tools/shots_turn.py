#!/usr/bin/env python3
"""回頭中の三笠を真上と斜め後ろから撮る（shots/turn_<タグ>_top.png・_stern.png）。もとは航跡・回頭・空の絵を5枚撮る。 FLEET_CDP_PORT=9380 python3 tools/shots_wake.py [a b c d e]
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


tag = sys.argv[1] if len(sys.argv) > 1 else "now"
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev(HIDE)
    POOL.ev("window.__fleet.look('mikasa'); window.__fleet.speed(15)"); time.sleep(2.0)
    POOL.ev("window.__fleet.cfg.timeScale = 4; window.__fleet.advance(40)")
    POOL.ev("window.__fleet.course(200)"); POOL.ev("window.__fleet.advance(16)")
    POOL.ev("window.__fleet.cfg.timeScale = 1"); time.sleep(3.0)
    POOL.ev("window.__fleet.cfg.timeScale = 0")
    out["turn"] = ev("(()=>{const s=window.__fleet.state().jp[0];return {course:s.course,kn:s.kn}})()")
    for name, (z, el, az) in [("top", (6.0, 1.35, 0.5)), ("stern", (3.6, 0.42, 3.4))]:
        cam(z, el, az); time.sleep(1.2); shot("turn_%s_%s.png" % (tag, name))
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
