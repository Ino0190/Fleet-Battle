#!/usr/bin/env python3
"""練度・疲労・船体の係数を headless Chrome で確かめる。 python3 tools/check_cond.py

出撃の画面の「ロシア艦隊の状態」（長旅のあと／万全）ごとに、次を見る。
  - 艦隊の係数と、各艦の出せる速力
  - スヴォーロフの主砲が撃つ間隔（装填の時間に係数が掛かっているか）
  - 5隻対5隻を、敵を真横に保つ戦い方で決着まで進めた結果（2回ずつ）
専用の Chrome は 9378 番（音なし）で、終わったら閉じる。
"""
import json, os, sys, time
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


def fresh_page():
    ev("location.reload()")
    time.sleep(1.5)
    for _ in range(100):
        try:
            if ev("typeof window.__fleet==='object'"):
                return
        except Exception:
            pass
        time.sleep(0.2)
    raise TimeoutError("ページが開かない")


def go(n, ru):
    """出撃の画面のボタンで始める。"""
    ev("document.getElementById('result').hidden = true; document.getElementById('start').hidden = false")
    ev("document.querySelector('#sizeSeg [data-n=\"%d\"]').click(); document.querySelector('#ruSeg [data-v=\"%s\"]').click(); document.getElementById('goBtn').click()" % (n, ru))
    time.sleep(0.3)


def intervals(side, secs=50):
    """1隻対1隻で、その側の艦の前の主砲塔が撃つ間隔（ゲームの秒）。相手も自分も沈まないように、耐久を戻しながら進める。"""
    fires = []
    for _ in range(secs):
        ev("window.__fleet.hp('jp',0,100); window.__fleet.hp('ru',0,100)")
        ev(BROADSIDE)
        t = state()[side][0]["mainFire"][0]
        if t > 0 and (not fires or fires[-1] != t):
            fires.append(t)
    gaps = [b - a for a, b in zip(fires, fires[1:])]
    return {"n": len(gaps), "mean_s": round(sum(gaps) / len(gaps), 1) if gaps else None}


def battle():
    for t in range(500):
        ev(BROADSIDE)
        st = state()
        if st["ended"]:
            break
    alive = lambda f: sum(1 for x in st[f] if x["alive"])
    return {"real_s": t + 1, "jp_alive": alive("jp"), "ru_alive": alive("ru"), "ended": st["ended"]}


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    for ru in ("voyage", "fresh"):
        fresh_page()
        go(5, ru)
        st = state()
        r = {"crew": st["fleet"]["ru"]["crew"], "k": {a: round(b, 3) for a, b in st["fleet"]["ru"]["k"].items()}, "ru_max_kn": st["fleet"]["ru"]["maxKn"],
             "jp_k": {a: round(b, 3) for a, b in st["fleet"]["jp"]["k"].items()}, "jp_max_kn": st["fleet"]["jp"]["maxKn"],
             "panel": [ev("document.getElementById('ownCond').textContent"), ev("document.getElementById('foeCond').textContent")]}
        go(1, ru)
        r["suvorov_main_interval"] = intervals("ru")
        go(1, ru)                      # 撃ち合いを始め直す（前の計測のあいだに、両艦が射程の外へ離れていることがあるため）
        r["mikasa_main_interval"] = intervals("jp")
        r["battles_5v5"] = []
        for _ in range(2):
            go(5, ru)
            r["battles_5v5"].append(battle())
        r["errs"] = state()["errs"]
        out[ru] = r
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
