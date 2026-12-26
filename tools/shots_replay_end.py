#!/usr/bin/env python3
"""日本海海戦（再現）の 15:20 より後を、始めの画面のボタンから流して、沈没・拿捕の表示と終わりの画面を撮る。
  FLEET_CDP_PORT=9381 python3 tools/shots_replay_end.py 出力先のフォルダ   -> r27_<名前>.png（長辺1000px以下）"""
import base64, io, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9381")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
from PIL import Image
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else PROJ / "shots"); OUT.mkdir(parents=True, exist_ok=True)
T0 = 13 * 3600 + 39 * 60
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
def snap(n):
    im = Image.open(io.BytesIO(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))).convert("RGB")
    im.thumbnail((1000, 1000)); im.save(OUT / ("r27_%s.png" % n))
def until(day, h, m, s=0):
    target = (day - 27) * 86400 + h * 3600 + m * 60 + s - T0
    for _ in range(20000):
        q = ev("window.__fleet.ts()")
        if q["clock"] >= target or q["over"]: return
        # 場面が飛ぶ手前では、行き過ぎないように小さく進める
        POOL.ev("window.__fleet.advance(%f)" % max(0.04, min(0.5, (target - q["clock"]) / 40.0)))
# 撮る所: (名前, 日, 時, 分, 秒)。出来事の直後（実時間で数秒あと）
CUTS = [("1510_oslyabya", 27, 15, 10, 100), ("1850_day", 27, 18, 30, 0), ("1920_sunk", 27, 19, 20, 120), ("2105_navarin", 27, 21, 5, 100), ("1000_nakhimov", 28, 10, 5, 120),
        ("1035_surrender", 28, 10, 35, 30), ("1054_capture", 28, 10, 54, 0), ("1810_ushakov", 28, 18, 10, 60), ("end", 29, 0, 0, 0)]
out = {}
try:
    for name, (w, h) in {"pc": (1500, 913), "phone": (390, 844)}.items():
        POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
        ev("(document.getElementById('result').hidden || document.getElementById('againBtn').click(), 1)")      # 前の回の結果の欄が残っていたら閉じる
        POOL.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < 500}); time.sleep(1.5)
        ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
        ev("document.querySelector('#timeSeg button[data-v=\"40\"]').click() || 1")
        for tag, d, hh, mm, ss in CUTS:
            if name == "phone" and tag not in ("1920_sunk", "1054_capture", "end"): continue
            until(d, hh, mm, ss)
            POOL.ev("window.__fleet.cfg.timeScale = 0.0001"); time.sleep(1.2)
            out.setdefault(name, {})[tag] = ev("({clock:document.getElementById('tsClock').textContent,ev:document.getElementById('tsEvent').textContent,own:document.getElementById('ownCount').textContent,foe:document.getElementById('foeCount').textContent,result:document.getElementById('result').hidden?null:document.getElementById('resultText').textContent})")
            snap(tag + "_" + name)
            POOL.ev("window.__fleet.cfg.timeScale = 40")
        out[name]["errs"] = ev("window.__fleet.state().errs")
    POOL.call("Emulation.clearDeviceMetricsOverride", {})
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
