#!/usr/bin/env python3
"""戦いの最中に、注目した艦の艦橋に立てるかを確かめる。 python3 tools/check_bridge.py
5隻対5隻を始めて少し進め、三笠に注目して「艦橋に立つ」を押し、歩く・双眼鏡で敵の先頭艦を見る・降りる、を順に試す。
出力: shots/bridge_battle.png（後ろの味方を見る）、shots/bridge_bino.png（双眼鏡で敵を見る）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))


def shot(name):
    (PROJ / "shots" / name).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click()")
    time.sleep(0.5)
    POOL.ev("window.__fleet.advance(8); window.__fleet.cfg.timeScale = 4")
    POOL.ev("window.__fleet.focus('jp', 0)"); time.sleep(0.3)
    POOL.ev("document.getElementById('bridgeBtn').click()"); time.sleep(3.0)
    cp = ev("window.__fleet.crewPos()")
    px, pz = cp["pos"][0]
    POOL.ev("(()=>{const v=window.__fleet.view; v.by=0; v.bp=-0.12; window.__fleet.walkTo(%s, %s)})()" % (px - 1.6, pz + 0.4)); time.sleep(2.0)
    POOL.ev("window.__fleet.cfg.timeScale = 0"); time.sleep(0.5)
    (PROJ / "shots" / "crew_bino_walk.png").write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    out["errs"] = ev("window.__fleet.state().errs"); out["at"] = [px, pz]
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
