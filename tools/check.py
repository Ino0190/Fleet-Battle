#!/usr/bin/env python3
"""ゲームを headless Chrome で開いて、動きを数で確かめる。 python3 tools/check.py [1|5]

専用の Chrome を 9378 番で1つだけ立て（音なし）、終わったら閉じる。画面の絵は shots/ に書く。
"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL
N = int(sys.argv[1]) if len(sys.argv) > 1 else 1
AUTO = len(sys.argv) > 2 and sys.argv[2] == "auto"
RINGS = None


def ev(expr):
    return POOL.ev(expr)


def state():
    return json.loads(ev("JSON.stringify(window.__fleet.state())"))


def shot(name):
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))


def click(x, y):
    for t in ("mousePressed", "mouseReleased"):
        POOL.call("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    out["load_errs"] = state()["errs"]
    shot(f"game_start.png")
    # 出撃（画面のボタンを押す）
    if N == 5:
        ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click()")
    ev("document.getElementById('goBtn').click()")
    time.sleep(0.5)
    s0 = state()
    ev("window.__fleet.advance(3)")
    s1 = state()
    out["moved_m"] = s1["jp"][0]["x"] - s0["jp"][0]["x"]
    out["start"] = {"running": s1["running"], "jp0": s1["jp"][0], "ru0": s1["ru"][0]}
    # 射界: 艦首から測った向きごとに、撃てる主砲・副砲の門数（Jane's 1906 の表記は 真正面2+4・真横4+7・真後ろ2+4）
    out["bearing"] = {str(d): json.loads(ev("JSON.stringify(window.__fleet.bearing(%d))" % d)) for d in (0, 2, 15, 29, 31, 45, 61, 90, -90, 119, 121, 149, 151, 165, 178, 180)}
    out["rose_shown"] = {"jp": [x["rose"] for x in s1["jp"]], "ru": [x["rose"] for x in s1["ru"]]}
    out["guns_at_start"] = [s1["jp"][0]["turrets"], s1["jp"][0]["guns"]]
    # 海を押して針路を変える（画面の中央より上＝北寄り）
    w, h = ev("innerWidth"), ev("innerHeight")
    click(int(w * 0.5), int(h * 0.30))
    time.sleep(0.3)
    s2 = state()
    out["order_after_click"] = s2["order"]
    ev("window.__fleet.advance(4)")
    s3 = state()
    out["course_after_4s"] = s3["jp"][0]["course"]
    # 速力のボタン
    ev("document.querySelector('#speedSeg [data-kn=\"99\"]').click()")
    ev("window.__fleet.advance(8)")
    s4 = state()
    out["kn_after_full"] = s4["jp"][0]["kn"]
    time.sleep(0.6)
    shot(f"game_{N}v{N}_a.png")
    # 三笠に寄った絵（艦の形の確認）
    ev("(()=>{const s=window.__fleet.state().jp[0];const v=window.__fleet.view;v.lock={x:s.x,z:s.z,dist:700};v.az=-0.6;v.el=0.42})()")
    time.sleep(0.6); shot(f"game_{N}v{N}_close.png")
    ev("(()=>{const v=window.__fleet.view;v.lock=null;v.az=0;v.el=40*Math.PI/180})()")
    # 決着まで進める（最長で実時間600秒ぶん）。途中の様子を10秒ごとに残す
    log = []
    t = 15
    while t < 600:
        if AUTO:   # 自動の操艦: 敵を真横に見る向きへ（敵の考えと同じ）。1秒ごとに針路を出す
            for _ in range(10):
                ev("(()=>{const s=window.__fleet.state(),lead=(f,l)=>f.find(x=>x.alive&&x.name===l[0])||f.find(x=>x.alive),a=lead(s.jp,s.fleet.jp.line),b=lead(s.ru,s.fleet.ru.line);if(!a||!b)return;const brg=(Math.atan2(b.x-a.x,-(b.z-a.z))*180/Math.PI+360)%360;const c1=(brg+90)%360,c2=(brg+270)%360;const d=(p,q)=>Math.abs(((p-q+540)%360)-180);window.__fleet.course(d(c1,a.course)<d(c2,a.course)?c1:c2);window.__fleet.advance(1)})()")
        else:
            ev("window.__fleet.advance(10)")
        t += 10
        s = state()
        log.append([t, s["clock"], [x["hp"] for x in s["jp"]], [x["hp"] for x in s["ru"]], s["shells"], s["particles"]])
        if t == 45:
            time.sleep(0.6); shot(f"game_{N}v{N}_b.png")
            RINGS = ev("[...document.querySelectorAll('.tag.ring')].map(t=>t.textContent+(t.style.display==='none'?' (画面の外)':'')).join(' / ')")
        if s["ended"]:
            break
    out["timeline"] = log if len(log) <= 12 else log[:4] + [["..."]] + log[-4:]
    out["ended_at_real_s"] = t if s["ended"] else None
    if N > 1:
        out["line"] = [[x["name"], x["x"], x["z"], x["course"], x["kn"]] for x in s4["jp"]]
    time.sleep(7.0); shot(f"game_{N}v{N}_end.png")
    out["result_card"] = ev("document.getElementById('result').hidden ? null : document.getElementById('resultTitle').textContent")
    out["ring_labels_seen"] = RINGS
    out["tags"] = ev("[...document.querySelectorAll('.tag')].filter(t=>t.style.display!=='none').map(t=>t.textContent+'@'+t.style.transform.slice(10,30)).join(' / ')")
    out["final"] = {"jp": [(x["name"], x["hp"], x["alive"]) for x in s["jp"]], "ru": [(x["name"], x["hp"], x["alive"]) for x in s["ru"]]}
    out["errs"] = s["errs"]
    out["hud"] = ev("[document.getElementById('rangeV').textContent,document.getElementById('courseV').textContent,document.getElementById('speedV').textContent,document.querySelector('#ownList .guns').textContent].join(' | ')")
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
