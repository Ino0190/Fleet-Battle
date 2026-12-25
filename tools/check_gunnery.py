#!/usr/bin/env python3
"""撃ち方（斉射・各砲ごと）と照準を headless Chrome で確かめる。 python3 tools/check_gunnery.py

1隻対1隻で、敵を真横に保って撃ち合わせ、撃ち方ごとに次の2つを見る。
  - 前後の主砲塔が同じ時刻に撃っているか（斉射なら同時、各砲ごとならずれる）
  - 照準の合い具合が、時間とともにどう上がるか
5隻対5隻では、画面のボタンで撃ち方が切り替わること、指揮が途切れているあいだは切り替わらないことを見る。
専用の Chrome は 9378 番（音なし）で、終わったら閉じる。
"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL
BROADSIDE = "(()=>{const s=window.__fleet.state(),lead=(f,l)=>f.find(x=>x.alive&&x.name===l[0])||f.find(x=>x.alive),a=lead(s.jp,s.fleet.jp.line),b=lead(s.ru,s.fleet.ru.line);if(!a||!b)return;const brg=(Math.atan2(b.x-a.x,-(b.z-a.z))*180/Math.PI+360)%360;const c1=(brg+90)%360,c2=(brg+270)%360;const d=(p,q)=>Math.abs(((p-q+540)%360)-180);window.__fleet.course(d(c1,a.course)<d(c2,a.course)?c1:c2);window.__fleet.advance(1)})()"


def ev(expr):
    return POOL.ev(expr)


def state():
    return json.loads(ev("JSON.stringify(window.__fleet.state())"))


def duel(mode, secs=45):
    """1隻対1隻を secs 秒（実時間）進める。戻り: 主砲塔2基が同時に撃った割合と、照準の移り変わり。"""
    ev("document.getElementById('result').hidden = true; window.__fleet.start(1); window.__fleet.fire('%s')" % mode)
    pairs, sols, shots = set(), [], 0
    for i in range(secs):
        ev(BROADSIDE)
        st = state()
        me = st["jp"][0]
        if not me["alive"] or not st["ru"][0]["alive"]:
            break
        if me["turrets"] == 2 and min(me["mainFire"]) > 0:
            pairs.add(tuple(me["mainFire"]))
        if i % 5 == 4:
            sols.append(me["sol"])
    same = sum(1 for a, b in pairs if abs(a - b) <= 1)
    return {"fire_mode": state()["fleet"]["jp"]["fire"], "main_volleys_seen": len(pairs), "both_turrets_together": same, "sol_every_5s": sols,
            "enemy_sol_every_end": state()["ru"][0]["sol"]}


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    out["load_errs"] = state()["errs"]
    out["salvo"] = duel("salvo")
    out["free"] = duel("free")

    # 射程（主砲・副砲）は艦ごと。富士は、砲塔の中の18発を撃ち尽くすと、前後へ向け直して装填するので、撃つ間隔が延びる
    ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.fire('salvo')")
    st = state()
    out["ranges_main_sec"] = {x["name"]: x["ranges"] for x in st["jp"] + st["ru"]}
    fires, rounds = [], []
    for i in range(80):
        ev(BROADSIDE)
        fu = [x for x in state()["jp"] if x["name"] == "富士"][0]
        if not fu["alive"] or fu["turrets"] < 2:
            break
        if fu["mainFire"][0] > 0 and (not fires or fires[-1] != fu["mainFire"][0]):
            fires.append(fu["mainFire"][0]); rounds.append(fu["mainRounds"][0])
    out["fuji_fore_turret"] = {"intervals_s": [b - a for a, b in zip(fires, fires[1:])], "rounds_left_after_each": rounds}

    # 画面のボタンと、指揮が途切れているあいだの扱い（5隻対5隻・砲撃なし）
    ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.cfg.peace = true")
    ev("document.querySelector('#fireSeg [data-v=\"salvo\"]').click()")
    a = state()["fleet"]["jp"]["fire"]
    ev("document.querySelector('#fireSeg [data-v=\"free\"]').click()")
    b = state()["fleet"]["jp"]["fire"]
    ev("window.__fleet.sink('jp', 0); window.__fleet.advance(0.5); document.querySelector('#fireSeg [data-v=\"salvo\"]').click()")
    c = state()["fleet"]
    out["buttons"] = {"after_salvo_click": a, "after_free_click": b, "click_during_gap": c["jp"]["fire"], "gap_s": c["jp"]["gap"], "ru": c["ru"]["fire"],
                      "button_on": ev("document.querySelector('#fireSeg .on').textContent")}
    out["row"] = ev("document.querySelector('#ownList .ship:nth-child(2) .guns').textContent")
    time.sleep(0.5)
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / "gunnery_ui.png").write_bytes(base64.b64decode(r["data"]))
    # 幅の狭い画面（スマホの縦持ち相当）で、下の操作が画面に収まっているか
    POOL.call("Emulation.setDeviceMetricsOverride", {"width": 390, "height": 800, "deviceScaleFactor": 2, "mobile": True})
    time.sleep(0.8)
    out["narrow"] = json.loads(ev("JSON.stringify((()=>{const q=id=>{const r=document.getElementById(id).getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.right),Math.round(r.bottom)]};return {w:innerWidth,h:innerHeight,helm:q('helm'),range:q('range'),sound:q('soundBtn'),own:q('own'),foe:q('foe')}})())"))
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / "gunnery_ui_narrow.png").write_bytes(base64.b64decode(r["data"]))
    POOL.call("Emulation.clearDeviceMetricsOverride", {})
    out["errs"] = state()["errs"]
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
