#!/usr/bin/env python3
"""眺めるモードで、艦に寄って撮る（舷側の凹みなど、細部の確認用）。
python3 tools/shots_view.py <艦のキー> [...]     例: python3 tools/shots_view.py mikasa asahi
環境変数: SHOT_ZOOM（既定 0.34）、SHOT_EL（見下ろす角度。既定 0.22）、SHOT_AZ（船首の斜め前からの回し。既定 0.25）、SHOT_TAG（ファイル名の後ろに付ける）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
keys = sys.argv[1:] or ["mikasa"]
zoom, el, daz, tag = float(os.environ.get("SHOT_ZOOM", 0.34)), float(os.environ.get("SHOT_EL", 0.22)), float(os.environ.get("SHOT_AZ", 0.25)), os.environ.get("SHOT_TAG", "")
out = []
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack{display:none!important}</style>')")
    for key in keys:
        POOL.ev("window.__fleet.look(%s)" % json.dumps(key))
        time.sleep(2.5)
        POOL.ev("(()=>{const v=window.__fleet.view; v.zoom=%s; v.el=%s; v.az+=%s})()" % (zoom, el, daz))
        time.sleep(1.2)
        r = POOL.call("Page.captureScreenshot", {"format": "png"})
        p = PROJ / "shots" / f"near_{key}{tag}.png"
        p.write_bytes(base64.b64decode(r["data"]))
        st = json.loads(POOL.ev("JSON.stringify({d:window.__fleet.detail(),e:window.__fleet.state().errs})"))
        out.append({"key": key, "shot": str(p), "detailed": st["d"]["detailed"], "errs": st["e"]})
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
