#!/usr/bin/env python3
"""音が鳴る仕組みを headless Chrome で確かめる。 python3 tools/check_sound.py [1|5]

専用の Chrome（9378番）は --mute-audio で立つので、スピーカーからは音が出ない。
確かめるのは、音が実際に作られているか（出力の大きさの実測）と、鳴った回数、エラーの有無。
耳で聞いた音色は、この検査では分からない。
"""
import json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL
N = int(sys.argv[1]) if len(sys.argv) > 1 else 1


def ev(expr):
    return POOL.ev(expr)


def snd():
    return json.loads(ev("JSON.stringify(window.__fleet.sound())"))


def click(x, y):                      # 本物のマウス操作（音を出す許可は、本物の操作でしか下りない）
    for t in ("mousePressed", "mouseReleased"):
        POOL.call("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})


def center(sel):
    r = json.loads(ev("(()=>{const r=document.querySelector(%s).getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()" % json.dumps(sel)))
    return int(r[0]), int(r[1])


def listen(sec):
    """sec 秒のあいだ、出力の大きさを 0.1 秒ごとに測って、最大と平均を返す。"""
    vals = []
    for _ in range(int(sec * 10)):
        vals.append(snd()["level"]); time.sleep(0.1)
    return {"max": round(max(vals), 4), "mean": round(sum(vals) / len(vals), 4)}


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(0.8)
    out["before_start"] = snd()
    if N == 5:
        click(*center('#sizeSeg [data-n="5"]'))
    click(*center("#goBtn"))
    time.sleep(0.5)
    out["after_start"] = {k: snd()[k] for k in ("on", "ctx", "ambient")}
    out["level_sea_only"] = listen(2)                  # 砲戦が始まる前（波と機関だけ）
    w, h = ev("innerWidth"), ev("innerHeight")
    click(int(w * 0.5), int(h * 0.30))                 # 針路の指示 → 鐘
    time.sleep(0.4)
    click(*center('#speedSeg [data-kn="99"]'))         # 速力の指示 → 鐘2回
    out["level_battle"] = listen(14)                   # 砲戦（実時間のまま進める）
    s = snd()
    out["after_battle"] = {"voices": s["voices"], "stats": s["stats"]}
    click(*center("#soundBtn"))                        # 音を切る
    time.sleep(0.6)
    a = snd(); lv = listen(3); b = snd()
    out["muted"] = {"on": b["on"], "label": ev("document.getElementById('soundBtn').textContent"), "level": lv,
                    "new_sounds": sum(b["stats"][k] - a["stats"][k] for k in ("main", "sec", "hit", "splash"))}
    click(*center("#soundBtn"))                        # 入れ直す
    time.sleep(0.6)
    out["unmuted"] = {"on": snd()["on"], "label": ev("document.getElementById('soundBtn').textContent"), "level": listen(3)}
    total = lambda st: sum(st["stats"][k] for k in ("main", "sec", "hit", "splash", "skipped"))
    c = snd()
    ev("window.__fleet.advance(30)")                   # 早送りの間は音を鳴らさない
    out["fast_forward_new_sounds"] = total(snd()) - total(c)
    out["errs"] = json.loads(ev("JSON.stringify(window.__fleet.state().errs)"))
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
