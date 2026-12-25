#!/usr/bin/env python3
"""時間の速さ（等倍・10倍・20倍・40倍）ごとに、三笠の煙突の上の煙の柱を数で測り、同じ向きで撮って並べる。
  FLEET_CDP_PORT=9380 python3 tools/shots_smoke_ts.py [タグ]
数: __fleet.smokeCol('jp', 0)（煙突の口から上へ0〜30m・横に半径6m にある粒の数と不透明度の和、柱を出した回数・捨てた回数）を0.5秒おきに6回読み、平均する。
絵: shots/smoke_ts_<速さ>[_タグ].png と、4枚を縮めて並べた shots/smoke_ts_sheet[_タグ].png"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
TAG = ("_" + sys.argv[1]) if len(sys.argv) > 1 else ""
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
FPS = "new Promise(r=>{let n=0,t0=performance.now();const f=t=>{n++;if(t-t0<1500)requestAnimationFrame(f);else r(JSON.stringify(+(n/((t-t0)/1000)).toFixed(1)))};requestAnimationFrame(f)})"
out, files = {}, []
try:
    for ts in (1, 10, 20, 40):
        POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
        time.sleep(1.5)
        POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.fire('hold'); window.__fleet.cfg.timeScale = 1; window.__fleet.advance(3)")
        # どの速さでも、ゲームの時間で150秒分を先に進めてから測る（煙の帯が後ろへ伸びきった所で比べる）
        POOL.ev("window.__fleet.cfg.timeScale = %d; window.__fleet.advance(%f)" % (ts, 150.0 / ts))
        POOL.ev("window.__fleet.focus('jp', 0)"); time.sleep(0.3)
        # 右舷の斜め後ろ（真横から艦尾の側へ35°）から、煙突の上と後ろへたなびく帯が入るように見る
        POOL.ev("(()=>{const v=window.__fleet.view, s=v.focus; clearInterval(window.__stT); const go=()=>{v.zoom=1.6; v.el=0.12; v.az=Math.atan2(Math.cos(s.th), -Math.sin(s.th)) + 35*Math.PI/180}; go(); window.__stT=setInterval(go,16)})()")
        time.sleep(2.0)
        ev("window.__fleet.smokeCol('jp', 0)")
        rows = []
        for k in range(6):
            time.sleep(0.5); rows.append(ev("window.__fleet.smokeCol('jp', 0)"))
        fps = json.loads(POOL.call("Runtime.evaluate", {"expression": FPS, "awaitPromise": True, "returnByValue": True})["result"]["value"])
        nf = len(rows[0]["funnels"])
        out[ts] = {"fps": fps, "n": [round(sum(r["funnels"][f]["n"] for r in rows) / len(rows), 1) for f in range(nf)],
                   "a": [round(sum(r["funnels"][f]["a"] for r in rows) / len(rows), 2) for f in range(nf)],
                   "puff_per_s": round(sum(r["puff"] for r in rows) / 3.0, 1), "drop_per_s": round(sum(r["drop"] for r in rows) / 3.0, 1),
                   "band_per_s": round(sum(r.get("band", 0) for r in rows) / 3.0, 1), "band_lost_per_s": round(sum(r.get("bandLost", 0) for r in rows) / 3.0, 1),
                   "particles": rows[-1]["particles"]}
        p = PROJ / "shots" / ("smoke_ts_%d%s.png" % (ts, TAG))
        p.write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
        files.append((ts, p))
        out[ts]["errs"] = ev("window.__fleet.state().errs")
    from PIL import Image, ImageDraw
    W, H = 750, 456
    sheet = Image.new("RGB", (W * 2, H * 2), "white"); dr = ImageDraw.Draw(sheet)
    for i, (ts, p) in enumerate(files):
        im = Image.open(p).convert("RGB").resize((W, H))
        sheet.paste(im, ((i % 2) * W, (i // 2) * H)); dr.text(((i % 2) * W + 8, (i // 2) * H + H - 20), "x%d" % ts, fill="white")
    sp = PROJ / "shots" / ("smoke_ts_sheet%s.png" % TAG); sheet.save(sp)
    out["sheet"] = str(sp)
    out["errs"] = sum((out[t]["errs"] for t in (1, 10, 20, 40)), [])
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
