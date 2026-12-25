#!/usr/bin/env python3
"""描画の1コマあたりの時間（ms）を測る。 python3 tools/measure_fps.py [名前] [on|off]   （FLEET_CDP_PORT=9380）
戦いを始めて、実時間で数秒のあいだ requestAnimationFrame を数える。headless Chrome はソフトウェア描画で遅いので、
絶対の値ではなく、同じ場面を変更の前後で比べるために使う。結果は shots/fps_<名前>.json に書く。
第2引数に on/off を渡すと、計測の前に window.__fleet.shadow(true/false) で影の有無を切り替える（影の重さの前後比べ用）。"""
import json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
name = sys.argv[1] if len(sys.argv) > 1 else "now"
shadow_arg = sys.argv[2] if len(sys.argv) > 2 else None
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
COUNT = "new Promise(r=>{let n=0,t0=performance.now();const f=t=>{n++;if(t-t0<6000)requestAnimationFrame(f);else r(JSON.stringify({frames:n,fps:+(n/((t-t0)/1000)).toFixed(2)}))};requestAnimationFrame(f)})"
out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    if shadow_arg in ("on", "off"):
        POOL.ev("window.__fleet.shadow(%s)" % ("true" if shadow_arg == "on" else "false"))
        out["shadow"] = ev("window.__fleet.shadow()")
    for label, n, adv in (("5v5", 5, 40), ("12v12", 12, 40)):
        POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(%d); window.__fleet.cfg.timeScale = 4" % n)
        POOL.ev("window.__fleet.advance(%d)" % adv)
        time.sleep(0.5)
        r = json.loads(POOL.ev(COUNT, ) if False else POOL.call("Runtime.evaluate", {"expression": COUNT, "awaitPromise": True, "returnByValue": True})["result"]["value"])
        r.update(ev("window.__fleet.info()")); r["ms_per_frame"] = ev("window.__fleet.bench(90)")
        out[label] = r
    POOL.ev("window.__fleet.look('mikasa')")
    time.sleep(2.5)
    r = json.loads(POOL.call("Runtime.evaluate", {"expression": COUNT, "awaitPromise": True, "returnByValue": True})["result"]["value"])
    r.update(ev("window.__fleet.info()")); r["ms_per_frame"] = ev("window.__fleet.bench(90)"); out["view_mikasa"] = r
    out["errs"] = ev("window.__fleet.state().errs")
    (PROJ / "shots" / f"fps_{name}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
