#!/usr/bin/env python3
"""カメラの近くを飛ぶ弾の絵を、上限なし（off）と上限あり（on）で同じコマで撮る。
  FLEET_CDP_PORT=9380 python3 tools/shots_shell_near.py  -> shots/shell_near_off.png / shell_near_on.png
弾は実時間で飛ぶので、timeScale を下げても止まらない。描画の繰り返し（requestAnimationFrame）を止めて自分で1コマずつ進め、
画面の中でカメラから MINAT〜TH の距離に弾が来たコマで止めて撮る（環境変数 TH 既定140、MINAT 既定25）。絵は3Dの画面だけ（HUD は写らない）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
WT = Path(__file__).resolve().parent.parent
OUT = WT / "shots"; TAG = "shell_near"
TH = float(os.environ.get("TH", "140")); MINAT = float(os.environ.get("MINAT", "25"))
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
out = {}
try:
    POOL.open("file://" + str(WT / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.fire('free'); window.__fleet.cfg.timeScale = 20")
    for i in range(200):
        POOL.ev("window.__fleet.advance(1)")
        st = ev("(()=>{const s=window.__fleet.state();return {d: Math.round(Math.hypot(s.jp[0].x-s.ru[0].x, s.jp[0].z-s.ru[0].z)), sh: s.shells}})()")
        if st["d"] < 4300 and st["sh"] > 6: break
    out["at"] = st
    POOL.ev("window.__fleet.cfg.timeScale = 2; window.__fleet.cfg.shellCap = 0; window.__fleet.focus('ru', 0)"); time.sleep(0.5)
    POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=1.6; v.el=0.2})()"); time.sleep(0.5)
    POOL.ev("window.__rafOrig = window.requestAnimationFrame; window.requestAnimationFrame = f => { window.__frame = f; return 0 }"); time.sleep(0.5)
    out["hooked"] = ev("typeof window.__frame")
    POOL.ev("window.__T = performance.now() + 20")
    best = None; seen = {"cam": 1e9}
    for i in range(480):
        if i % 60 == 0:
            POOL.ev("(()=>{const v=window.__fleet.view; v.az=%f; v.el=0.12; v.zoom=1.2; for(let k=0;k<30;k++){window.__T+=33.3; window.__frame(window.__T)}})()" % (0.785 * (i // 60)))
        d = ev("(()=>{let best={cam:1e9}; for(let k=0;k<40;k++){ window.__T+=33.3; window.__frame(window.__T); const c=window.__fleet.shellCam(); if(c<best.cam) best={cam:c}; if(c>%f && c<%f) return {hit:{cam:c, px:window.__fleet.shellPx()}, k}; } return {best}})()" % (MINAT, TH))
        if "hit" in d: best = d["hit"]; break
        if d["best"]["cam"] < seen["cam"]: seen = d["best"]
    out["seen"] = seen; out["evals"] = i; out["az"] = 0.785 * (i // 60); out["st"] = ev("(()=>{const s=window.__fleet.state();return {sh:s.shells}})()"); out["hit"] = best
    def grab(n):
        s = ev("(()=>{window.__T+=0.001; window.__frame(window.__T); return document.querySelector('canvas').toDataURL('image/png')})()")
        (OUT / ("%s_%s.png" % (TAG, n))).write_bytes(base64.b64decode(s.split(",", 1)[1]))
    if best:
        grab("off"); out["off"] = [ev("window.__fleet.shellCam()"), ev("window.__fleet.shellPx()")]
        POOL.ev("window.__fleet.cfg.shellCap = 1; window.__T+=0.001; window.__frame(window.__T)")
        grab("on"); out["on"] = [ev("window.__fleet.shellCam()"), ev("window.__fleet.shellPx()")]
    out["errs"] = ev("window.__fleet.state().errs")
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
