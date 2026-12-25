#!/usr/bin/env python3
"""眺めるモードの「水面から」「艦橋に立つ」を撮って、艦橋の人の名札と、画面のエラーを返す。
python3 tools/shots_modes.py [艦のキー ...]   例: python3 tools/shots_modes.py mikasa suvorov
出力: shots/low_<艦>.png、shots/bridge_<艦>.png、shots/bridge_<艦>_side.png（右舷へ見回した絵）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
keys = sys.argv[1:] or ["mikasa"]


def shot(name):
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))


out = []
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    for key in keys:
        POOL.ev("window.__fleet.look(%s)" % json.dumps(key))
        time.sleep(3.0)
        POOL.ev("document.querySelector('#viewSeg [data-v=\"low\"]').click()")
        time.sleep(1.2)
        shot(f"low_{key}.png")
        POOL.ev("document.querySelector('#viewSeg [data-v=\"bridge\"]').click()")
        time.sleep(1.2)
        shot(f"bridge_{key}.png")
        POOL.ev("(()=>{const v=window.__fleet.view; v.by=1.25; v.bp=-0.2})()")
        time.sleep(0.8)
        shot(f"bridge_{key}_side.png")
        st = json.loads(POOL.ev("JSON.stringify({mode:window.__fleet.view.mode, crew:window.__fleet.crew(), on:document.querySelector('#viewSeg .on').textContent,"
                                "facts:[...document.querySelectorAll('.fr')].map(r=>r.textContent)[0], bar:document.getElementById('viewBar').getBoundingClientRect().toJSON(), e:window.__fleet.state().errs})"))
        out.append({"key": key, "mode": st["mode"], "button": st["on"], "type_row": st["facts"], "crew": st["crew"], "bar": [round(st["bar"][k]) for k in ("left", "top", "width", "height")], "errs": st["e"]})
        POOL.ev("document.querySelector('#viewSeg [data-v=\"out\"]').click()")
    POOL.ev("document.getElementById('viewBack').click()")
    time.sleep(0.5)
    out.append({"back": json.loads(POOL.ev("JSON.stringify({viewing:document.body.classList.contains('viewing'),onbridge:document.body.classList.contains('onbridge'),mode:window.__fleet.view.mode,fov:Math.round(window.__fleet.cfg?35:0)})"))})
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
